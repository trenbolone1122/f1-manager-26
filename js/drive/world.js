// F1 Drive: one driving session. The player's rigid body, the AI field, the lights, the timing, the weather that
// the grip follows, and full career pit-wall mechanics (team-mate commands, team orders, strategy, SC/VSC, penalties,
// qualifying). Pure logic: no DOM, no Three.js, runs under Node (tests/drive-world.mjs, tests/drive-bridge.mjs).
//
// createWorld({ circuitId, mode: 'race' | 'trial' | 'quali', laps, driverId, gridPos, difficulty 0..100, compound,
//               assists, weather: { rain 0..1, wet 0..1 }, seed, roster, ... }) -> world
// world.step(dtReal, ctl)   ctl: { steer -1..1 (+ left), throttle, brake, overtake, gearUp, gearDown, aeroToggle }
// world.command(cmd)        manager command: pace, energy, instruction, auto, box, cancelBox, plan, order, sendOut, nextSegment
// world.snapshot()          zero-allocation live RaceSnapshot matching js/race/model.js for js/race/ui.js
// world.drain()             events since the last call: lights, go, lap, sector, hit, shift, aero, finish, reset
import { getTrack, boxIndexOf } from '../race/tracks.js';
import { CAR, clamp } from '../physics.js';
// [physics_engineer] Four-wheel player dynamics + Rapier WASM rigid-body/solid-world solver
import {
  createPlayerCar, initRapier, getRapier, isRapierReady,
  createSolidsRegistry, buildTrackSolids, buildPitFrontClosureSolids, createRapierWorld,
} from './physics/index.js';
import * as AI from '../ai.js';
import * as SIM from '../sim.js';
import * as STRAT from '../strategy.js';
import * as WX from '../race/weather.js';
import { PROGRAMMES, practiceStart } from '../race/weekend.js';
import { PRACTICE_DURATION, PRACTICE_NEW_SETS, practicePrepStep } from './bridge.js';
import { TEAMS, DRIVERS, driverById, teamById } from '../data/season.js';
import { createPitController } from './pit.js';

export { initRapier, isRapierReady };
const EMPTY_DEBRIS = Object.freeze([]);
const r3 = x => Math.round(x * 1000) / 1000;

export const STEP = 1 / 120;                // physics rate; the rigid body takes two substeps inside each
const PIT_LIMIT = 80 / 3.6;
const TRACE_DS = 5;                         // metres between samples of the lap trace the delta is read from

// Manager physics/strategy constants matching js/race/model.js
const PACE = {
  attack:   { k: -0.0045, wear: 1.45, risk: 1.5, rel: 1.25 },
  push:     { k: -0.0022, wear: 1.20, risk: 1.2, rel: 1.10 },
  balanced: { k:  0.0000, wear: 1.00, risk: 1.0, rel: 1.00 },
  conserve: { k:  0.0040, wear: 0.72, risk: 0.7, rel: 0.85 },
};
const ENERGY = {
  overtake: { k: -0.0030, rate: -0.26 },
  balanced: { k:  0.0000, rate:  0.04 },
  harvest:  { k:  0.0045, rate:  0.22 },
};
const SC_RATE = 0.66;
const SC_DELTA = 0.80;
const VSC_RATE = 0.65;

const smooth = t => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;

// Grip on a wet road relative to a dry slick, per compound.
const BASE = { S: 1, M: 1, H: 1, I: 1 / (1 + 2.1 * 0.08), W: 1 / (1 + 2.1 * 0.14) };
export function wetGrip(compound, wet) {
  wet = clamp(wet, 0, 1);
  if (compound === 'I') return (wet <= 0.5 ? lerp(BASE.I, 0.90, smooth(wet / 0.3)) : lerp(0.90, 0.70, (wet - 0.5) / 0.5)) / BASE.I;
  if (compound === 'W') return (wet <= 0.5 ? lerp(BASE.W, 0.80, wet / 0.5) : lerp(0.80, 0.83, (wet - 0.5) / 0.5)) / BASE.W;
  return 1 - 0.55 * smooth(wet);
}
/** Compound a team would fit for this much water. */
export function tyreFor(wet) { return wet > 0.62 ? 'W' : wet > 0.27 ? 'I' : null; }

function planToStints(plan, totalLaps, fallbackComp = 'M') {
  const N = Number.isFinite(totalLaps) ? Math.max(1, totalLaps | 0) : 1;
  if (Array.isArray(plan) && plan.length && plan[0] && plan[0].compound) {
    return plan.map(s => ({ compound: s.compound, laps: Math.max(1, Math.round(s.laps || 1)) }));
  }
  if (plan && Array.isArray(plan.seq) && plan.seq.length) {
    const out = [];
    const stops = Array.isArray(plan.stops) ? plan.stops : [];
    let prev = 0;
    for (let i = 0; i < plan.seq.length; i++) {
      const end = i < stops.length ? stops[i] : N;
      out.push({ compound: plan.seq[i], laps: Math.max(1, end - prev) });
      prev = end;
    }
    return out;
  }
  return [{ compound: fallbackComp || 'M', laps: N }];
}

function stintsToSeqStops(stints, totalLaps) {
  const N = Number.isFinite(totalLaps) ? Math.max(1, totalLaps | 0) : 1;
  const seq = [];
  const stops = [];
  let acc = 0;
  for (let i = 0; i < stints.length; i++) {
    const s = stints[i];
    seq.push(s.compound);
    acc += Math.max(1, Math.round(s.laps || 1));
    if (i < stints.length - 1 && acc < N) stops.push(acc);
  }
  return { seq, stops };
}

function normalizeStints(stints, totalLaps, fallbackComp = 'M') {
  const N = Number.isFinite(totalLaps) ? Math.max(1, totalLaps | 0) : 1;
  const clean = [];
  if (Array.isArray(stints)) {
    for (const s of stints) {
      if (!s || !s.compound) continue;
      clean.push({ compound: s.compound, laps: Math.max(1, Math.round(s.laps || 1)) });
    }
  }
  if (!clean.length) return [{ compound: fallbackComp, laps: N }];
  let sum = 0;
  for (let i = 0; i < clean.length; i++) sum += clean[i].laps;
  if (sum !== N) {
    clean[clean.length - 1].laps = Math.max(1, clean[clean.length - 1].laps + (N - sum));
    while (clean.length > 1) {
      let tot = 0;
      for (let i = 0; i < clean.length; i++) tot += clean[i].laps;
      if (tot <= N) break;
      const last = clean[clean.length - 1];
      if (last.laps > 1) last.laps--;
      else clean.pop();
    }
  }
  return clean;
}

export function createWorld(opts = {}) {
  const T = getTrack(opts.circuitId || 'spa');
  const { path, line, profile, zones } = T, L = path.length;
  const mode = opts.mode === 'trial' ? 'trial' : opts.mode === 'quali' ? 'quali' : opts.mode === 'practice' ? 'practice' : 'race';
  const isCareer = Array.isArray(opts.roster) && opts.roster.length > 0;
  const isSprint = !!opts.sprint;
  const totalLaps = (mode === 'trial' || mode === 'quali' || mode === 'practice') ? Infinity : Math.max(1, opts.laps | 0 || 3);
  const rng = AI.makeRng(opts.seed == null ? 20260308 : opts.seed);
  const difficulty = clamp(opts.difficulty == null ? 50 : opts.difficulty, 0, 100);
  const info = SIM.circuitInfo(opts.circuitId || 'spa');
  const wearScale = opts.wearScale != null ? opts.wearScale : (mode === 'race' ? SIM.wearScaleFor(info, totalLaps, isSprint) : 1);
  const events = [];
  const emit = (type, data) => { events.push(Object.assign({ type }, data)); };

  // Career race telemetry, radio, events & rule bookkeeping
  let evSeq = 0;
  let radioSeq = 0;
  const raceEvents = [];      // newest-first up to 30 for HUD feed
  const allRaceEvents = [];   // chronological full log for SessionResult
  const radioLog = [];        // newest-first up to 30 for HUD engineer radio
  const stopsLog = [];
  let fastestLap = null;
  let overtakes = 0;
  let safetyCars = 0;
  let prevPlayerPos = null;
  let terminalTriggered = false;
  let mechFailT = 0;
  let mechFailReason = '';
  let practiceExit = null;
  let teamOrder = 'free';     // 'free' | 'hold' | 'swap'
  let waitingForStart = !!(isCareer && mode === 'race' && opts.waitForStart);

  // Flags & Safety Car / VSC state (world.sc is read directly by js/drive/view.js & js/race/ui/map.js)
  const scState = { type: 'sc', out: false, s: 0, d: 0, v: 0, waiting: false, ending: false, lapsLeft: 0 };
  let activeFlag = 'green';
  let flagTimer = 0;
  let flagElapsed = 0;
  let scCarActive = false;
  let scDeployCool = 0;
  let scDeltaSec = 0;
  let scOverSpeedT = 0;
  let scWarned = false;
  let scPrevAheadIds = new Set();
  const scDeltaInfo = { active: false, flag: 'green', delta: 0, targetKmh: 0, limitKmh: 0, warn: false };

  function pushEvent(type, text, driverId = null) {
    const lap = (mode === 'quali' || mode === 'practice') ? 1 : Math.max(1, timing ? timing.lap : 1);
    const ev = { id: ++evSeq, t: r3(world.raceTime), lap, type, text, driverId };
    raceEvents.unshift(ev);
    if (raceEvents.length > 30) raceEvents.length = 30;
    allRaceEvents.push(ev);
    return ev;
  }

  function pushRadio(driverId, text, kind = 'info') {
    const lap = (mode === 'quali' || mode === 'practice') ? 1 : Math.max(1, timing ? timing.lap : 1);
    const r = { id: ++radioSeq, t: r3(world.raceTime), lap, driverId, text, kind };
    radioLog.unshift(r);
    if (radioLog.length > 30) radioLog.length = 30;
    return r;
  }

  // ------------------------------------------------------------------ weather
  const wxModel = opts.weatherPlan ? WX.createWeather(opts.weatherPlan, { dur: opts.weatherDuration || 900, compress: Number(opts.weatherCompress) || 1 }) : null;
  const weather = {
    rain: wxModel ? wxModel.rain : clamp((opts.weather && opts.weather.rain) || 0, 0, 1),
    wet: 0,
    line: 0,
    trend: wxModel ? wxModel.trend : 'steady',
    summary: (opts.weatherPlan && opts.weatherPlan.summary) || '',
  };
  weather.wet = wxModel
    ? wxModel.wetness
    : clamp(opts.weather && opts.weather.wet != null ? opts.weather.wet : weather.rain > 0.05 ? 0.35 + 0.6 * weather.rain : 0, 0, 1);
  weather.line = wxModel ? wxModel.line : weather.wet;
  let declaredWet = weather.line >= WX.CROSSOVER.slickInter;
  let usedRain = declaredWet;
  let everDry = !declaredWet;
  let prevRainBand = weather.rain < 0.03 ? 0 : weather.rain < 0.25 ? 1 : weather.rain < 0.6 ? 2 : 3;
  let wxOverride = false;
  function stepWeather(dt) {
    if (wxModel && !wxOverride) {
      if (world.phase === 'racing' || mode === 'quali' || mode === 'practice') wxModel.step(dt);
      weather.rain = wxModel.rain;
      weather.wet = wxModel.wetness;
      weather.line = wxModel.line;
      weather.trend = wxModel.trend;
      if (weather.line < 0.04) everDry = true;
      if (!declaredWet && weather.line >= WX.CROSSOVER.slickInter && (world.phase === 'racing' || mode === 'quali' || mode === 'practice')) {
        declaredWet = true;
        pushEvent('weather', 'Race control: wet track. No mandatory second compound.');
        emit('weather', { declaredWet: true, text: 'Wet track declared' });
      }
      const band = weather.rain < 0.03 ? 0 : weather.rain < 0.25 ? 1 : weather.rain < 0.6 ? 2 : 3;
      if (band !== prevRainBand && (world.phase === 'racing' || mode === 'quali' || mode === 'practice')) {
        if (band > 0 && prevRainBand === 0) pushEvent('weather', `${WX.rainLabel(weather.rain)} falling at the circuit`);
        else if (band === 0 && prevRainBand > 0) pushEvent('weather', 'Rain has stopped');
        else if (band === 3 && prevRainBand < 3) {
          pushEvent('weather', 'Heavy rain on track');
          if (isCareer && mode === 'race' && activeFlag === 'green' && scDeployCool <= 0 && timing.lap >= 1 && totalLaps - timing.lap >= 2) {
            triggerFlag('sc', 'Safety car deployed: heavy rain');
          }
        }
        prevRainBand = band;
      }
      return;
    }
    weather.wet = clamp(weather.wet + (weather.rain > 0.02 ? weather.rain * 0.012 : -0.0035) * dt, 0, 1);
    const lineT = weather.rain > 0.05 ? weather.wet : weather.wet * 0.55;
    weather.line += (lineT - weather.line) * Math.min(1, dt * 0.05);
  }

  // [physics_engineer] Solid-world collider registry & optional Rapier WASM rigid-body solver
  const solids = createSolidsRegistry();
  solids.add(buildTrackSolids(path), { tag: 'track' });
  const pitFrontSolids = buildPitFrontClosureSolids(path);
  if (pitFrontSolids.length) solids.add(pitFrontSolids, { tag: 'track-pit-front' });
  if (opts.solids && opts.solids.length) solids.add(opts.solids, { tag: 'opts' });
  const RAPIER = opts.useRapier === false ? null : getRapier();
  const rapierWorld = RAPIER ? createRapierWorld(RAPIER, { solids, path, dt: STEP }) : null;
  const contactListeners = [];

  // ------------------------------------------------------------------ the player
  const rosterPlayer = isCareer ? opts.roster.find(r => r.isPlayer || r.driverId === opts.driverId) : null;
  const driver = (opts.drivers && opts.drivers[opts.driverId])
    || driverById[opts.driverId]
    || (rosterPlayer ? { id: rosterPlayer.driverId, code: rosterPlayer.code, team: rosterPlayer.teamId, first: '', last: rosterPlayer.name || rosterPlayer.driverId, num: rosterPlayer.num || 0 } : null)
    || (opts.teamId && (DRIVERS.find(d => d.team === opts.teamId && d.role === 'race') || DRIVERS.find(d => d.team === opts.teamId)))
    || DRIVERS.find(d => d.role === 'race')
    || DRIVERS[0];
  const playerTeamId = (rosterPlayer && rosterPlayer.teamId) || opts.teamId || driver.team;
  const startCompound = opts.compound || tyreFor(weather.line) || 'S';
  if (!WX.isSlick(startCompound)) usedRain = true;

  // Apply team car performance scale cleanly onto calibrated T.perf for career mode
  const ps = opts.playerPerfScale || null;
  const playerPerf = ps ? Object.assign({}, T.perf, {
    power: (T.perf.power ?? 1) * (ps.power ?? 1),
    df: (T.perf.df ?? 1) * (ps.df ?? 1),
    mu: (T.perf.mu ?? 1.72) * (ps.mu ?? 1),
    drag: (T.perf.drag ?? 1) * (ps.drag ?? 1),
    mass: (T.perf.mass ?? 778) * (ps.massMul ?? 1),
    ersEff: ps.ersEff ?? 1,
    reliability: ps.reliability ?? (opts.playerReliability ?? 1),
  }) : T.perf;

  const body = createPlayerCar({
    path, perf: playerPerf, compound: startCompound,
    fuelLaps: (mode === 'trial' || mode === 'quali') ? 3 : mode === 'practice' ? 8 : totalLaps + 1,
    wearMul: opts.wearMul != null ? opts.wearMul : 1,
    assists: Object.assign({ steering: 1, braking: 1, traction: 2, gears: 'auto', aero: 'auto' }, opts.assists || {}),
    weather, line, // [physics_engineer] per-wheel water depth, drying line & aquaplaning
    rapierWorld, carId: driver.id,
  });

  function makeAdvice() {
    return { text: '', cross: null, crossCompound: null, stack: false, undercut: null, window: null, rejoin: null };
  }

  const playerPlanStints = planToStints(rosterPlayer && rosterPlayer.plan, totalLaps, startCompound);
  Object.assign(body, {
    id: driver.id, code: (rosterPlayer && rosterPlayer.code) || driver.code, teamId: playerTeamId,
    isPlayer: true, isTeamPlayer: true, status: 'RUN', v: 0, dist: 0, dRate: 0, lap: 0, pit: null, otArmed: false,
    used: [startCompound], stops: 0, lapsDone: 0, bestLap: null, lastLap: null, finishT: null,
    out: false, outLap: 0, outT: 0, reason: '', penalty: 0, penTotal: 0, strikes: 0, hidden: false, inPit: false,
    plan: stintsToSeqStops(playerPlanStints, totalLaps),
    planStints: playerPlanStints, stint: 0, stintStart: 0,
    pace: 'balanced', energy: 'balanced', battery: 0.85, fuel: 1, auto: false,
    instr: { defend: false, noFight: false, kerbs: true, liftCoast: false },
    box: null, advice: makeAdvice(), said: {},
    sectors: [null, null, null], secState: [0, 0, 0],
    tyreLaps: 0, tyreEff: 0,
  });

  function applyGrip() {
    body.setWeather(weather);
  }

  // ------------------------------------------------------------------ the field
  const ai = AI.createAI({ path, line, profile, perf: T.perf, zones, rng, difficulty });
  const pitLim = (isCareer && mode === 'race' && path.pit) ? AI.pitLimitZone(path, profile, T.perf, info.pitLoss, 2.5) : null;
  const teamBoxIndex = new Map();
  if (isCareer) {
    for (const r of opts.roster) {
      if (!teamBoxIndex.has(r.teamId)) teamBoxIndex.set(r.teamId, boxIndexOf(r.teamId));
    }
  }
  const cars = [];
  let teammate = null;
  const carById = new Map();

  if (mode === 'race' && isCareer) {
    for (let i = 0; i < opts.roster.length; i++) {
      const r = opts.roster[i];
      const g = path.gridSlot(i, {});
      if (r.isPlayer || r.driverId === driver.id) {
        body.place(g.s, g.d, 0); body.dist = g.s - L; body.grid = i + 1;
        cars.push(body);
        carById.set(body.id, body);
        continue;
      }
      const cComp = r.compound || startCompound;
      if (!WX.isSlick(cComp)) usedRain = true;
      const isMate = !!(r.isTeammate || r.teamId === playerTeamId);
      const stints = planToStints(r.plan, totalLaps, cComp);
      const car = ai.initCar({
        id: r.driverId, code: r.code, teamId: r.teamId, isPlayer: false, isTeamPlayer: isMate, status: 'RUN',
        s: g.s, d: g.d, v: 0, dist: g.s - L, dRate: 0, lap: 0, grid: i + 1,
        entry: {
          racecraft: (r.entry && r.entry.racecraft != null ? r.entry.racecraft * 100 : 85),
          consistency: (r.entry && r.entry.consistency != null ? r.entry.consistency * 100 : 85),
          reliability: (r.entry && r.entry.reliability != null ? r.entry.reliability : 0.88),
          pit: (r.entry && r.entry.pit != null ? r.entry.pit : 0.8),
          strategy: (r.entry && r.entry.strategy != null ? r.entry.strategy : 0.7),
          wetSkill: (r.entry && r.entry.wetSkill != null ? r.entry.wetSkill : 0.8),
        },
        paceF: r.paceF, speedF: 1,
        pit: null, otArmed: false, throttle: 0, brake: 1, lockup: 0, aero: 'corner', gear: 1, rpm: 0.2,
        x: 0, y: 0, z: 0, h: 0, pitch: 0, roll: 0, steerAngle: 0, vx: 0, vz: 0,
        compound: cComp, damage: 0, wearK: r.wearK || 1,
        used: [cComp], stops: 0, tyreAge: 0, tyreEff: 0, tyreTemp: 0.82,
        lapsDone: 0, lapT0: null, bestLap: null, lastLap: null, finishT: null,
        out: false, outLap: 0, outT: 0, reason: '', penalty: 0, penTotal: 0, strikes: 0, hidden: false, inPit: false,
        plan: stintsToSeqStops(stints, totalLaps), planStints: stints, stint: 0, stintStart: 0,
        wantPit: null, pitWhy: 'plan', dnfLap: r.dnfLap || null, dnfReason: r.dnfReason || '',
        pace: 'balanced', energy: 'balanced', battery: 0.85, fuel: 1, auto: !isMate,
        instr: { defend: false, noFight: false, kerbs: true, liftCoast: false },
        box: null, advice: makeAdvice(), said: {},
        sectors: [null, null, null], secState: [0, 0, 0],
        secT0: 0, curSec: 0,
        st: { pushLap: -1, lastStop: -9, rivalPit: null, skipLap: -9 },
      });
      ai.poseCar(car, 0);
      if (rapierWorld) rapierWorld.createAiBody(car);
      cars.push(car);
      carById.set(car.id, car);
      if (isMate && !teammate) teammate = car;
    }
  } else if (mode === 'race') {
    const field = DRIVERS.filter(d => d.role === 'race' && teamById[d.team] && d.id !== driver.id)
      .map(d => ({ d, q: d.rating.pace * 0.5 + teamById[d.team].perf.pace * 0.5 + (rng() - 0.5) * 2.5 }))
      .sort((a, b) => b.q - a.q);
    const n = field.length + 1, slot = clamp(opts.gridPos == null ? Math.ceil(n / 2) : opts.gridPos, 1, n) - 1;
    const base = lerp(0.900, 0.985, difficulty / 100);
    let k = 0;
    for (let i = 0; i < n; i++) {
      const g = path.gridSlot(i, {});
      if (i === slot) { body.place(g.s, g.d, 0); body.dist = g.s - L; body.grid = i + 1; cars.push(body); carById.set(body.id, body); continue; }
      const f = field[k++], d = f.d;
      const car = ai.initCar({
        id: d.id, code: d.code, teamId: d.team, isPlayer: false, isTeamPlayer: d.team === playerTeamId, status: 'RUN', s: g.s, d: g.d, v: 0, dist: g.s - L, dRate: 0, lap: 0, grid: i + 1,
        entry: { racecraft: d.rating.racecraft, consistency: d.rating.consistency }, paceF: base + (f.q - 88) * 0.0012, speedF: 1,
        pit: null, otArmed: false, throttle: 0, brake: 1, lockup: 0, aero: 'corner', gear: 1, rpm: 0.2,
        x: 0, y: 0, z: 0, h: 0, pitch: 0, roll: 0, steerAngle: 0, vx: 0, vz: 0, compound: startCompound, damage: 0,
        used: [startCompound], stops: 0, tyreAge: 0, tyreEff: 0, tyreTemp: 0.82, lapsDone: 0, bestLap: null, lastLap: null,
        out: false, penalty: 0, penTotal: 0, strikes: 0, pace: 'balanced', energy: 'balanced', battery: 0.85, fuel: 1, auto: true,
        instr: { defend: false, noFight: false, kerbs: true, liftCoast: false }, box: null, advice: makeAdvice(), said: {},
        sectors: [null, null, null], secState: [0, 0, 0], planStints: [{ compound: startCompound, laps: totalLaps }],
      });
      ai.poseCar(car, 0);
      if (rapierWorld) rapierWorld.createAiBody(car);
      cars.push(car);
      carById.set(car.id, car);
      if (d.team === playerTeamId && !teammate) teammate = car;
    }
  } else if (mode === 'quali' || mode === 'practice') {
    const s0 = path.wrap(L - 420);
    if (opts.standingStart) {
      const g = path.gridSlot(0, {});
      body.place(g.s, g.d, 0); body.dist = g.s - L;
    } else {
      const v0 = Math.min(58, (profile.at(s0) || 58) * 0.88);
      body.place(s0, line.at(s0, 'd'), v0); body.dist = s0 - L;
    }
    body.grid = 1;
    cars.push(body);
    carById.set(body.id, body);
    if (isCareer) {
      // Track ALL career entries in quali/practice so the unified HUD tower & team-mate panel see the entire grid!
      // Only up to 5 non-player cars render physically on track at once (including team-mate when out).
      const others = opts.roster.filter(r => !r.isPlayer && r.driverId !== driver.id);
      let visIdx = 0;
      for (let i = 0; i < others.length; i++) {
        const r = others[i];
        const isMate = !!(r.isTeammate || r.teamId === playerTeamId);
        const onTrackNow = (mode === 'practice' && isMate) ? false : (isMate || visIdx < 5);
        if (onTrackNow) visIdx++;
        const frac = (visIdx) / 7;
        const sAi = path.wrap(s0 + Math.max(650, frac * (L - 700)));
        const vAi = onTrackNow ? Math.min(60, (profile.at(sAi) || 60) * 0.86) : 0;
        const car = ai.initCar({
          id: r.driverId, code: r.code, teamId: r.teamId, isPlayer: false, isTeamPlayer: isMate,
          status: onTrackNow ? 'RUN' : 'GARAGE',
          s: sAi, d: line.at(sAi, 'd'), v: vAi, dist: sAi, dRate: 0, lap: 0, grid: i + 2,
          entry: r.entry || { racecraft: 85, consistency: 88 }, paceF: r.paceF, speedF: 1,
          pit: null, otArmed: false, throttle: onTrackNow ? 0.6 : 0, brake: 0, lockup: 0, aero: 'corner', gear: 4, rpm: 0.65,
          x: 0, y: 0, z: 0, h: 0, pitch: 0, roll: 0, steerAngle: 0, vx: 0, vz: 0,
          compound: startCompound, damage: 0, hidden: !onTrackNow, inPit: false, out: false,
          used: [startCompound], stops: 0, tyreAge: 0, tyreEff: 0, tyreTemp: 0.82, lapsDone: 0, bestLap: null, lastLap: null,
          penalty: 0, penTotal: 0, strikes: 0, pace: 'balanced', energy: 'balanced', battery: 1, fuel: mode === 'practice' ? 0.4 : 0.15, auto: !isMate,
          instr: { defend: false, noFight: false, kerbs: true, liftCoast: false }, box: null, advice: makeAdvice(), said: {},
          sectors: [null, null, null], secState: [0, 0, 0], planStints: [{ compound: startCompound, laps: 1 }],
        });
        ai.poseCar(car, 0);
        if (rapierWorld && onTrackNow) rapierWorld.createAiBody(car);
        cars.push(car);
        carById.set(car.id, car);
        if (isMate && !teammate) teammate = car;
      }
    }
  } else {
    if (opts.standingStart) {
      const g = path.gridSlot(0, {});
      body.place(g.s, g.d, 0); body.dist = g.s - L;
    } else {
      const s0 = L - 320;
      const v0 = Math.min(62, (profile.at(s0) || 62) * 0.92);
      body.place(s0, line.at(s0, 'd'), v0); body.dist = s0 - L;
    }
    body.grid = 1;
    cars.push(body);
    carById.set(body.id, body);
  }

  // ------------------------------------------------------------------ timing & sectors
  const sectors = [T.sectors[0], T.sectors[1], L];
  const bestSectorAll = [Infinity, Infinity, Infinity];
  const timing = {
    lap: 0, totalLaps, cur: 0, last: null, best: null, delta: null, valid: true, sector: 0, split: [null, null, null], bestSplit: [null, null, null],
    pos: body.grid, cars: cars.length, running: mode === 'race', finished: false, result: null,
  };
  const nTrace = Math.ceil(L / TRACE_DS) + 1;
  let trace = new Float32Array(nTrace), traceD = new Float32Array(nTrace);
  let bestTrace = null, bestTraceD = null, lapT0 = null, splitT0 = 0;
  const ghost = { active: false, s: 0, d: 0, x: 0, y: 0, z: 0, h: 0, pitch: 0, roll: 0 };
  const ghostTmp = {};

  function normalizeTrace(arr, arrD, lapTime) {
    // Ensure monotonic time samples without interior zero gaps for clean ghost interpolation
    const n = arr.length;
    arr[0] = 0;
    if (arr[n - 1] <= 0) arr[n - 1] = lapTime;
    let lastIdx = 0;
    for (let i = 1; i < n; i++) {
      if (arr[i] > arr[lastIdx]) {
        if (i > lastIdx + 1) {
          const span = i - lastIdx;
          const t0 = arr[lastIdx], t1 = arr[i];
          const d0 = arrD ? arrD[lastIdx] : 0, d1 = arrD ? arrD[i] : 0;
          for (let j = lastIdx + 1; j < i; j++) {
            const f = (j - lastIdx) / span;
            arr[j] = t0 + (t1 - t0) * f;
            if (arrD) arrD[j] = d0 + (d1 - d0) * f;
          }
        }
        lastIdx = i;
      }
    }
    if (lastIdx < n - 1) {
      const span = (n - 1) - lastIdx;
      const t0 = arr[lastIdx], t1 = Math.max(t0 + 0.01, lapTime);
      const d0 = arrD ? arrD[lastIdx] : 0;
      for (let j = lastIdx + 1; j < n; j++) {
        const f = (j - lastIdx) / span;
        arr[j] = t0 + (t1 - t0) * f;
        if (arrD) arrD[j] = d0;
      }
    }
  }

  function updateGhost() {
    if (mode !== 'trial' || !bestTrace || !timing.running || lapT0 == null || !Number.isFinite(timing.best) || timing.best <= 0) {
      ghost.active = false;
      return;
    }
    const tNow = timing.cur;
    if (tNow <= 0.02 || tNow >= timing.best) {
      ghost.active = false;
      return;
    }
    let lo = 0, hi = nTrace - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (bestTrace[mid] <= tNow) lo = mid; else hi = mid;
    }
    const t0 = bestTrace[lo], t1 = bestTrace[hi];
    const frac = t1 > t0 + 1e-6 ? clamp((tNow - t0) / (t1 - t0), 0, 1) : 0;
    const sG = ((lo + frac) * TRACE_DS) % L;
    const dG = bestTraceD
      ? (bestTraceD[lo] + (bestTraceD[hi] - bestTraceD[lo]) * frac)
      : line.at(sG, 'd');
    const a = path.at(sG, ghostTmp);
    ghost.s = sG;
    ghost.d = dG;
    ghost.x = a.x + a.nx * dG;
    ghost.y = a.y;
    ghost.z = a.z + a.nz * dG;
    ghost.h = a.h;
    ghost.pitch = a.pitch || 0;
    ghost.roll = a.roll || 0;
    ghost.active = true;
  }

  // Seed saved personal best & ghost trace for time trial if supplied
  if (mode === 'trial' && opts.savedBest && Number.isFinite(opts.savedBest.time) && opts.savedBest.time > 0) {
    timing.best = opts.savedBest.time;
    body.bestLap = r3(opts.savedBest.time);
    const savedT = opts.savedBest.trace;
    if (Array.isArray(savedT) && savedT.length >= 2) {
      bestTrace = new Float32Array(nTrace);
      const stepSamples = 5; // saved trace sampled every 25 m (5 * TRACE_DS)
      for (let i = 0; i < nTrace; i++) {
        const u = i / stepSamples;
        const k0 = Math.min(savedT.length - 1, Math.floor(u));
        const k1 = Math.min(savedT.length - 1, k0 + 1);
        const f = u - k0;
        const v0 = Number(savedT[k0]) || 0;
        const v1 = Number(savedT[k1]) || v0;
        bestTrace[i] = (v0 + (v1 - v0) * f) * 0.001;
      }
      const savedD = opts.savedBest.traceD;
      if (Array.isArray(savedD) && savedD.length >= 2) {
        bestTraceD = new Float32Array(nTrace);
        for (let i = 0; i < nTrace; i++) {
          const u = i / stepSamples;
          const k0 = Math.min(savedD.length - 1, Math.floor(u));
          const k1 = Math.min(savedD.length - 1, k0 + 1);
          const f = u - k0;
          const d0 = Number(savedD[k0]) || 0;
          const d1 = Number(savedD[k1]) || d0;
          bestTraceD[i] = (d0 + (d1 - d0) * f) * 0.1;
        }
      }
      normalizeTrace(bestTrace, bestTraceD, timing.best);
    }
  }

  // Qualifying session state (Q1/Q2/Q3 or SQ1/SQ2/SQ3) synced with js/race/ui.js
  const qualiMeta = (mode === 'quali' && Array.isArray(opts.qualiSpecs) && opts.qualiSpecs.length) ? opts.qualiSpecs : null;
  const qualiState = qualiMeta ? {
    specs: qualiMeta,
    segIndex: 0,
    clock: qualiMeta[0].duration || 180,
    length: qualiMeta[0].duration || 180,
    between: false,
    done: false,
    completedSegments: [],
    cars: new Map(), // driverId -> { elim, best, state, lapsLeft, compound, sets, laps, runs, targetTime, runTimer }
  } : null;
  if (qualiState) {
    const setsBase = () => ({ S: isSprint ? 2 : 6, M: isSprint ? 4 : 3, H: 2, I: 4, W: 3 });
    for (const c of cars) {
      qualiState.cars.set(c.id, {
        elim: false,
        best: null,
        state: c.isPlayer ? 'flying' : (c.hidden ? 'garage' : 'out'),
        lapsLeft: c.isPlayer ? 2 : 0,
        compound: c.compound || startCompound,
        sets: setsBase(),
        laps: 0,
        runs: c.isPlayer ? 1 : 0,
        targetTime: null,
        runTimer: c.isPlayer ? 0 : (12 + rng() * 55),
        runDoneAt: null,
        q1: null, q2: null, q3: null,
      });
    }
  }

  // Practice session state synced with js/race/ui.js and js/drive/bridge.js
  const practiceLen = Math.max(60, Number(opts.practiceDuration) || PRACTICE_DURATION);
  const practiceState = mode === 'practice' ? {
    clock: practiceLen,
    length: practiceLen,
    done: false,
    cars: new Map(), // driverId -> { best, state, compound, sets, laps, cleanLaps, runs, programme, fuelLaps, lapsOnTyre, used, cleanCompounds, prep, prepStart, prepYield, prepWhy, prepWhyBy, runTimer, runDoneAt, aiPlanIdx, aiRuns }
  } : null;
  if (practiceState) {
    const pCfg = { practiceFx: opts.practiceFx || null, setupFx: opts.setupFx || null };
    for (const c of cars) {
      const ps0 = practiceStart(pCfg, c.id, c.teamId);
      const isHidden = !c.isPlayer && !!c.hidden;
      const aiRuns = ['setup', rng() < 0.5 ? 'setup' : 'tyreData', 'qualiSim', 'raceSim'];
      practiceState.cars.set(c.id, {
        best: null,
        state: c.isPlayer ? 'garage' : (isHidden ? 'garage' : 'out'),
        compound: c.compound || startCompound,
        sets: { ...PRACTICE_NEW_SETS },
        laps: 0,
        cleanLaps: 0,
        runs: c.isPlayer ? 0 : (isHidden ? 0 : 1),
        programme: 'setup',
        fuelLaps: 8,
        lapsOnTyre: 0,
        used: c.isPlayer ? [] : [c.compound || startCompound],
        cleanCompounds: new Set(),
        prep: { ...ps0.start },
        prepStart: { ...ps0.start },
        prepYield: { ...ps0.yield },
        prepWhy: Array.isArray(ps0.why) ? ps0.why.slice() : [],
        prepWhyBy: ps0.whyBy || {},
        runTimer: c.isPlayer ? 0 : (14 + rng() * 38),
        runDoneAt: (!c.isPlayer && !isHidden) ? (22 + rng() * 24) : null,
        aiPlanIdx: 0,
        aiRuns,
      });
    }
  }

  let playerPitFrom = startCompound;
  let playerPitSpeedChecked = false;
  let playerUnsafeChecked = false;
  const pitEmit = (type, data) => {
    if (type === 'pit' && data) {
      if (mode === 'practice' && practiceState) {
        const pq = practiceState.cars.get(body.id);
        if (data.state === 'requested' && pq && pq.state !== 'garage') {
          pq.state = 'in';
          emit(type, data);
          return;
        }
        if (data.state === 'cancelled' && pq && pq.state === 'in') {
          pq.state = lapT0 != null ? 'flying' : 'out';
          emit(type, data);
          return;
        }
        if (data.state === 'stop') {
          parkPlayerInGarage({ reopenPitWall: true });
          emit(type, data);
          return;
        }
      }
      if (data.state === 'enter') {
        playerPitSpeedChecked = false;
        playerUnsafeChecked = false;
        // Check pit-lane entry speeding (+8 km/h grace above pit limit).
        // Never penalise pre-entry track capture ('approach' fires up to 130 m before entryS/limitStartS).
        if (isCareer && mode === 'race' && data.phase !== 'approach' && !body.out) {
          const toLim = (path && path.pit && path.pit.limitStartS != null) ? Math.max(0, path.delta(body.s, path.pit.limitStartS)) : 0;
          const vAllow = toLim > 0 ? Math.sqrt(pit.limit * pit.limit + 2 * 38 * toLim) : pit.limit;
          if (body.speed > vAllow + 2.2) {
            applyPenalty(body, 5, 'Speeding in the pit lane');
            playerPitSpeedChecked = true;
          }
        }
      } else if (data.state === 'stop') {
        playerPitFrom = (body.tyres && body.tyres.compound) || body.compound || playerPitFrom;
        if (body.penalty > 0 && typeof pit.setPenalty === 'function') {
          pit.setPenalty(body.penalty);
        }
      } else if (data.state === 'penaltyServed') {
        if (body.penalty > 0) {
          pushEvent('penalty', `${body.code} served ${body.penalty} s penalty in pit stop`, body.id);
          body.penalty = 0;
        }
      } else if (data.state === 'tyres' && data.compound) {
        body.stops = (body.stops || 0) + 1;
        body.used.push(data.compound);
        body.stint = (body.stint || 0) + 1;
        body.stintStart = Math.max(0, timing.lap);
        body.tyreLaps = 0;
        body.tyreEff = 0;
        body.box = null;
        if (!WX.isSlick(data.compound)) usedRain = true;
        if (body.penalty > 0 && typeof pit.setPenalty !== 'function') {
          pushEvent('penalty', `${body.code} served ${body.penalty} s penalty in pit stop`, body.id);
          body.penalty = 0;
        }
      } else if (data.state === 'release' && data.compound) {
        if (isCareer && mode === 'race' && !playerUnsafeChecked && data.unsafeRelease) {
          playerUnsafeChecked = true;
          applyPenalty(body, 5, 'Unsafe release in pit lane');
        }
        stopsLog.push({
          driverId: body.id,
          lap: Math.max(1, timing.lap),
          time: r3(data.stopTime || 2.5),
          from: playerPitFrom,
          to: data.compound,
          why: 'call',
          held: 0,
          note: '',
        });
        pushEvent('pit', `${body.code} pits for ${compoundWord(data.compound)}`, body.id);
        pushRadio(body.id, `Box complete, ${compoundWord(data.compound)} tyres fitted.`, 'good');
      }
    }
    emit(type, data);
  };
  const pit = createPitController({ path, line, body, cars, weather, mode: mode === 'quali' ? 'trial' : mode === 'practice' ? 'race' : mode, teamId: playerTeamId, profile, perf: playerPerf, timing, emit: pitEmit, stopSec: opts.playerPitStopSec });

  function compoundWord(c) {
    return c === 'S' ? 'Soft' : c === 'M' ? 'Medium' : c === 'H' ? 'Hard' : c === 'I' ? 'Inter' : c === 'W' ? 'Wet' : String(c || 'Medium');
  }

  function applyPenalty(car, sec, reason) {
    car.penalty = (car.penalty || 0) + sec;
    car.penTotal = (car.penTotal || 0) + sec;
    pushEvent('penalty', `${car.code}: +${sec} s penalty (${reason})`, car.id);
    if (car.isTeamPlayer) pushRadio(car.id, `${sec} second penalty: ${reason}.`, 'warn');
    emit('penalty', { driverId: car.id, seconds: sec, reason });
  }

  // ------------------------------------------------------------------ Safety Car / VSC
  function triggerFlag(kind, text) {
    if (mode !== 'race') return false;
    if (kind === 'green') {
      activeFlag = 'green';
      flagTimer = 0;
      scCarActive = false;
      scState.out = false;
      scState.ending = false;
      scState.waiting = false;
      scState.lapsLeft = 0;
      scDeltaInfo.active = false;
      scDeltaInfo.flag = 'green';
      scDeltaInfo.delta = 0;
      scDeltaInfo.warn = false;
      scDeltaSec = 0;
      scOverSpeedT = 0;
      scWarned = false;
      pushEvent('flag', text || 'Green flag: racing resumes');
      return true;
    }
    if (kind === 'yellow') {
      if (activeFlag === 'sc' || activeFlag === 'vsc') return false;
      activeFlag = 'yellow';
      flagTimer = 8;
      flagElapsed = 0;
      pushEvent('flag', text || 'Yellow flag');
      return true;
    }
    if (kind === 'vsc') {
      activeFlag = 'vsc';
      flagTimer = 28 + rng() * 12;
      flagElapsed = 0;
      scCarActive = false;
      scState.type = 'vsc';
      scState.out = true;
      scState.ending = false;
      scState.waiting = false;
      scState.lapsLeft = 0;
      scDeployCool = 45;
      scDeltaSec = 0.6;
      scDeltaInfo.active = true;
      scDeltaInfo.flag = 'vsc';
      scDeltaInfo.delta = scDeltaSec;
      scDeltaInfo.warn = false;
      scOverSpeedT = 0;
      scWarned = false;
      recordCarsAheadOfPlayer();
      pushEvent('vsc', text || 'Virtual safety car deployed');
      pushRadio(body.id, 'Virtual safety car deployed. Keep your delta positive.', 'warn');
      return true;
    }
    if (kind === 'sc') {
      activeFlag = 'sc';
      safetyCars++;
      flagTimer = 0;
      flagElapsed = 0;
      scCarActive = true;
      const leader = getLeader();
      const sStart = leader ? path.wrap(leader.s + 120) : (path.pit ? path.pit.exitS : 120);
      scState.type = 'sc';
      scState.out = true;
      scState.s = sStart;
      scState.d = line.at(sStart, 'd');
      scState.v = Math.min(52, (profile.at(sStart) || 45) * SC_RATE);
      scState.waiting = true;
      scState.ending = false;
      scState.lapsLeft = Math.min(2, Math.max(1, Number.isFinite(totalLaps) ? totalLaps - Math.max(1, timing.lap) - 1 : 2));
      scDeployCool = 60;
      scDeltaSec = 0.8;
      scDeltaInfo.active = true;
      scDeltaInfo.flag = 'sc';
      scDeltaInfo.delta = scDeltaSec;
      scDeltaInfo.warn = false;
      scOverSpeedT = 0;
      scWarned = false;
      recordCarsAheadOfPlayer();
      pushEvent('sc', text || 'Safety car deployed');
      pushRadio(body.id, 'Safety car deployed. Hold delta and do not overtake.', 'warn');
      return true;
    }
    return false;
  }

  function recordCarsAheadOfPlayer() {
    scPrevAheadIds.clear();
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      if (c !== body && !c.out && !c.inPit && c.dist > body.dist) scPrevAheadIds.add(c.id);
    }
  }

  function getLeader() {
    let best = null;
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      if (c.out) continue;
      if (!best || c.dist > best.dist) best = c;
    }
    return best;
  }

  function stepFlags(dt) {
    if (scDeployCool > 0) scDeployCool = Math.max(0, scDeployCool - dt);
    if (activeFlag === 'green' || activeFlag === 'chequered' || world.phase !== 'racing') {
      scDeltaInfo.active = false;
      scDeltaInfo.flag = activeFlag;
      return;
    }
    flagElapsed += dt;
    if (activeFlag === 'yellow') {
      flagTimer -= dt;
      if (flagTimer <= 0) triggerFlag('green', 'Track clear');
      return;
    }
    if (activeFlag === 'vsc') {
      flagTimer -= dt;
      if (flagTimer <= 8 && !scState.ending) {
        scState.ending = true;
        pushEvent('vsc', 'Virtual safety car ending');
      }
      if (flagTimer <= 0) {
        triggerFlag('green', 'Green flag: racing resumes');
        return;
      }
    } else if (activeFlag === 'sc' && scCarActive) {
      const sPrev = scState.s;
      const leader = getLeader();
      const gapToLeader = leader ? path.delta(leader.s, scState.s) : 60;
      const paceMul = scState.waiting && gapToLeader > 90 ? 0.50 : SC_RATE;
      const vTarget = clamp((profile.at(scState.s) || 45) * paceMul, 18, 62);
      scState.v += clamp(vTarget - scState.v, -14 * dt, 10 * dt);
      scState.s = path.wrap(scState.s + scState.v * dt);
      scState.d = line.at(scState.s, 'd');
      if (scState.waiting && gapToLeader >= 0 && gapToLeader < 45) scState.waiting = false;
      if (scState.s < sPrev - L * 0.5) {
        if (scState.ending) {
          triggerFlag('green', 'Green flag: racing resumes');
          return;
        }
        scState.lapsLeft = Math.max(0, scState.lapsLeft - 1);
        if (scState.lapsLeft <= 0) {
          scState.ending = true;
          pushEvent('sc', 'Safety car in this lap');
          pushRadio(body.id, 'Safety car in this lap. Get ready for the restart.', 'info');
        }
      }
    }

    // Player SC / VSC speed delta & overtake enforcement
    if (!body.out && !body.inPit) {
      const rate = activeFlag === 'sc' ? SC_DELTA : VSC_RATE;
      const vRef = Math.max(15, (profile.at(body.s) || 45) * rate);
      const speedRatio = (vRef - body.speed) / Math.max(20, vRef);
      scDeltaSec = clamp(scDeltaSec + speedRatio * dt * 1.4, -5, 5);
      scDeltaInfo.active = true;
      scDeltaInfo.flag = activeFlag;
      scDeltaInfo.delta = r3(scDeltaSec);
      scDeltaInfo.targetKmh = Math.round(vRef * 3.6);
      scDeltaInfo.limitKmh = Math.round(vRef * 3.6);
      scDeltaInfo.warn = scDeltaSec < -0.25;
      if (scDeltaSec < -1.2) {
        scOverSpeedT += dt;
        if (!scWarned && scOverSpeedT > 1.2) {
          scWarned = true;
          pushRadio(body.id, `Slow down, negative ${activeFlag.toUpperCase()} delta.`, 'warn');
        }
        if (scOverSpeedT > 4.5) {
          applyPenalty(body, 5, activeFlag === 'sc' ? 'Safety car delta infringement' : 'Virtual safety car delta infringement');
          scOverSpeedT = 0;
          scDeltaSec = 0.4;
          scWarned = false;
        }
      } else {
        scOverSpeedT = Math.max(0, scOverSpeedT - dt * 0.6);
      }
      // Check illegal overtake under SC/VSC (ignore pitting or stopped cars)
      if (flagElapsed > 2.5) {
        for (let i = 0; i < cars.length; i++) {
          const c = cars[i];
          if (c === body || c.out || c.inPit || c.v < 6) continue;
          if (scPrevAheadIds.has(c.id) && body.dist > c.dist + 8) {
            scPrevAheadIds.delete(c.id);
            applyPenalty(body, 5, activeFlag === 'sc' ? 'Overtaking under safety car' : 'Overtaking under VSC');
          }
        }
      }
    } else {
      scDeltaInfo.active = false;
    }
  }

  // ------------------------------------------------------------------ Manager commands
  function command(cmd) {
    if (!cmd || typeof cmd !== 'object') return { ok: false };
    if (cmd.type === 'order') {
      const k = cmd.kind;
      if (k === 'free' || k === 'hold' || k === 'swap') {
        const prev = teamOrder;
        teamOrder = k;
        if (k !== prev) {
          if (k === 'hold') pushRadio(teammate ? teammate.id : body.id, 'Team order: hold positions.', 'info');
          else if (k === 'swap') {
            if (teammate && !teammate.out && !body.out) {
              if (body.dist > teammate.dist) {
                pushRadio(body.id, `Swap positions: let ${teammate.code} through.`, 'warn');
              } else {
                pushRadio(teammate.id, `Swap positions: letting ${body.code} through.`, 'info');
              }
            }
          } else {
            pushRadio(teammate ? teammate.id : body.id, 'Team order cleared: free to race.', 'info');
          }
        }
        return { ok: true, order: teamOrder };
      }
      return { ok: false };
    }

    if (cmd.type === 'nextSegment' && qualiState && qualiState.between) {
      advanceQualiSegment();
      return { ok: true };
    }
    if (cmd.type === 'nextSegment' && mode === 'practice' && practiceState && !practiceState.done) {
      finishPracticeSession();
      return { ok: true };
    }

    const car = carById.get(cmd.driverId);
    if (!car || !car.isTeamPlayer) return { ok: false };

    if (cmd.type === 'pace') {
      if (!PACE[cmd.mode]) return { ok: false };
      car.pace = cmd.mode;
      return { ok: true };
    }
    if (cmd.type === 'energy') {
      if (!ENERGY[cmd.mode]) return { ok: false };
      car.energy = cmd.mode;
      return { ok: true };
    }
    if (cmd.type === 'instruction') {
      if (car.instr && Object.prototype.hasOwnProperty.call(car.instr, cmd.kind)) {
        car.instr[cmd.kind] = !!cmd.on;
        return { ok: true };
      }
      return { ok: false };
    }
    if (cmd.type === 'auto') {
      if (car.isPlayer) return { ok: false };
      car.auto = !!cmd.on;
      pushRadio(car.id, car.auto ? 'Race engineer taking over calls on this car.' : 'Manual pit-wall control on this car.', 'info');
      return { ok: true };
    }
    if (cmd.type === 'setFuel' && mode === 'practice' && practiceState && car.isPlayer) {
      const pq = practiceState.cars.get(car.id);
      if (!pq) return { ok: false };
      const fl = clamp(Math.round(Number(cmd.fuelLaps) || 8), 2, 30);
      pq.fuelLaps = fl;
      if (pq.state === 'garage') {
        body.fuelKg = fl * 1.25;
        body.fuel = clamp(fl / 20, 0.08, 1);
      }
      return { ok: true, fuelLaps: fl };
    }
    if (cmd.type === 'garage' && mode === 'practice' && practiceState && car.isPlayer) {
      parkPlayerInGarage({ reopenPitWall: true });
      return { ok: true };
    }
    if (cmd.type === 'box') {
      if (mode === 'quali') {
        if (car.isPlayer) {
          pit.setRequest(true);
          if (cmd.compound) pit.selectCompound(cmd.compound);
          pit.confirmSelection();
        } else if (qualiState) {
          const qs = qualiState.cars.get(car.id);
          if (qs) { qs.state = 'in'; qs.lapsLeft = 0; }
        }
        return { ok: true };
      }
      if (mode === 'practice' && practiceState) {
        const pq = practiceState.cars.get(car.id);
        if (!pq || pq.state === 'garage') return { ok: false };
        if (car.isPlayer) {
          if (practiceExit) {
            parkPlayerInGarage({ reopenPitWall: true });
            return { ok: true };
          }
          pq.state = 'in';
          pit.setRequest(true);
          if (cmd.compound) pit.selectCompound(cmd.compound);
          pit.confirmSelection();
          pushRadio(car.id, 'Copy, box this lap back to the garage.', 'info');
        } else {
          pq.state = 'in';
          pq.runDoneAt = Math.min(pq.runDoneAt != null ? pq.runDoneAt : world.raceTime + 4, world.raceTime + 4);
          pushRadio(car.id, 'Copy, returning to the garage.', 'info');
        }
        return { ok: true };
      }
      const comp = cmd.compound || tyreFor(weather.line) || (car.compound === 'M' ? 'H' : 'M');
      const when = cmd.when == null ? 'now' : cmd.when;
      car.box = { compound: comp, when, manual: true };
      if (car.isPlayer) {
        pit.selectCompound(comp);
        if (when === 'now' || (typeof when === 'number' && when <= Math.max(1, timing.lap))) {
          pit.setRequest(true);
          pit.confirmSelection();
        } else {
          pit.setRequest(false);
        }
        pushRadio(car.id, when === 'now' ? `Box this lap for ${compoundWord(comp)}.` : `Box queued for ${when === 'next' ? 'next lap' : 'lap ' + when} (${compoundWord(comp)}).`, 'info');
      } else {
        const curLap = Math.max(1, car.lapsDone + 1);
        if (when === 'now' || (typeof when === 'number' && when <= curLap)) {
          car.wantPit = comp;
          car.pitWhy = 'call';
        }
        pushRadio(car.id, when === 'now' ? `Copy, boxing this lap for ${compoundWord(comp)}.` : `Copy, boxing ${when === 'next' ? 'next lap' : 'lap ' + when} for ${compoundWord(comp)}.`, 'info');
      }
      return { ok: true };
    }
    if (cmd.type === 'cancelBox') {
      car.box = null;
      if (car.isPlayer) {
        if (!pit.inLane) pit.setRequest(false);
        if (mode === 'practice' && practiceState) {
          const pq = practiceState.cars.get(car.id);
          if (pq && pq.state === 'in') pq.state = lapT0 != null ? 'flying' : 'out';
        }
      } else if (!car.pit) {
        car.wantPit = null;
      }
      pushRadio(car.id, 'Stay out, pit call cancelled.', 'info');
      return { ok: true };
    }
    if (cmd.type === 'plan') {
      const clean = normalizeStints(cmd.stints || cmd.plan, totalLaps, car.compound || startCompound);
      car.planStints = clean;
      car.plan = stintsToSeqStops(clean, totalLaps);
      // On grid before lights out, immediately fit the chosen starting tyre!
      if (world.phase === 'grid' && clean[0] && clean[0].compound) {
        const sc0 = clean[0].compound;
        if (car.isPlayer) {
          body.setCompound(sc0);
          body.compound = sc0;
          body.used = [sc0];
        } else {
          car.compound = sc0;
          car.used = [sc0];
        }
        if (!WX.isSlick(sc0)) usedRain = true;
      }
      return { ok: true, plan: clean };
    }
    if (cmd.type === 'sendOut' && mode === 'practice' && practiceState) {
      const pq = practiceState.cars.get(car.id);
      if (!pq || practiceState.done) return { ok: false };
      if (car.isPlayer) {
        return sendPlayerOutPractice({ compound: cmd.compound, programme: cmd.programme, fuelLaps: cmd.fuelLaps });
      }
      const prog = PROGRAMMES[cmd.programme] ? cmd.programme : 'setup';
      const pr = PROGRAMMES[prog];
      const wetCls = WX.bestClass(weather.line);
      const comp = cmd.compound || (wetCls === 'slick' ? (pr.compound || 'M') : wetCls);
      if (pq.sets && pq.sets[comp] != null && pq.sets[comp] > 0) pq.sets[comp]--;
      pq.compound = comp;
      pq.programme = prog;
      pq.state = 'out';
      pq.runs = (pq.runs || 0) + 1;
      pq.runTimer = 0;
      pq.runDoneAt = world.raceTime + Math.min(45, Math.max(18, (info.lap || 85) * 0.34));
      if (!pq.used.includes(comp)) pq.used.push(comp);
      if (!car.used.includes(comp)) car.used.push(comp);
      car.compound = comp;
      car.status = 'RUN';
      car.hidden = false;
      car.v = Math.min(58, (profile.at(car.s) || 58) * 0.85);
      pushRadio(car.id, `Heading out on ${compoundWord(comp)} tyres (${pr.name}).`, 'info');
      return { ok: true };
    }
    if (cmd.type === 'sendOut' && mode === 'quali' && qualiState) {
      const qs = qualiState.cars.get(car.id);
      if (!qs || qs.elim || qualiState.between || qualiState.done) return { ok: false };
      const spec = qualiState.specs[qualiState.segIndex];
      const comp = cmd.compound || (WX.bestClass(weather.line) === 'slick' ? (spec.mandatoryCompound || spec.compound || 'S') : WX.bestClass(weather.line));
      const lapsReq = clamp(cmd.laps || 1, 1, 2);
      if (qs.sets && qs.sets[comp] != null && qs.sets[comp] > 0) qs.sets[comp]--;
      qs.compound = comp;
      qs.lapsLeft = lapsReq;
      qs.runs = (qs.runs || 0) + 1;
      if (car.isPlayer) {
        qs.state = 'flying';
        restartQualiRun({ compound: comp });
      } else {
        qs.state = 'out';
        qs.runTimer = 0;
        qs.runDoneAt = world.raceTime + Math.min(35, Math.max(16, (info.lap || 85) * 0.28));
        car.compound = comp;
        car.status = 'RUN';
        car.hidden = false;
        car.v = Math.min(58, (profile.at(car.s) || 58) * 0.85);
      }
      pushRadio(car.id, `Heading out on ${compoundWord(comp)} tyres (${lapsReq} flying lap${lapsReq > 1 ? 's' : ''}).`, 'info');
      return { ok: true };
    }
    return { ok: false };
  }

  function startRace() {
    if (!waitingForStart) return false;
    waitingForStart = false;
    phaseT = 2; // immediately move into 5-lights sequence
    return true;
  }

  // ------------------------------------------------------------------ AI Pitwall & Team-mate Auto Engineer
  function autoManageCar(car, dt, lapCrossed) {
    if (car.isPlayer || car.out || car.pit) return;
    const curLap = Math.max(1, car.lapsDone + 1);
    const lapsLeft = Number.isFinite(totalLaps) ? Math.max(0, totalLaps - car.lapsDone) : 10;
    const ts = SIM.tyreState(car.compound || 'M', car.tyreEff || car.tyreAge || 0, { circuit: info, wearScale, entry: { wearK: car.wearK || 1 } });

    // Energy SoC evolution for AI cars (scaled per lap time)
    const lapSec = Math.max(45, info.lap || 85);
    const eSpec = ENERGY[car.energy] || ENERGY.balanced;
    let battRate = eSpec.rate / lapSec;
    if (car.instr && car.instr.liftCoast) battRate += 0.05 / lapSec;
    if (activeFlag === 'sc' || activeFlag === 'vsc') battRate += 0.10 / lapSec;
    car.battery = clamp(car.battery + battRate * dt, 0, 1);
    if (car.energy === 'overtake' && car.battery <= 0.02 && car.auto) car.energy = 'balanced';
    car.otArmed = (car.energy === 'overtake' && car.battery > 0.03);

    // Fuel consumption
    if (Number.isFinite(totalLaps) && totalLaps > 0) {
      car.fuel = clamp(1 - (car.lapsDone + car.s / Math.max(1, L)) / totalLaps, 0.01, 1);
    }

    // Track tyre effective wear continuously according to PACE + instructions
    const pSpec = PACE[car.pace] || PACE.balanced;
    let wMul = pSpec.wear;
    if (car.instr) {
      if (!car.instr.kerbs) wMul *= 0.94;
      if (car.instr.liftCoast) wMul *= 0.93;
      if (car.instr.defend) wMul *= 1.06;
    }
    if (activeFlag === 'sc' || activeFlag === 'vsc') wMul *= 0.30;
    const distFrac = (car.v * dt) / Math.max(1, L);
    car.tyreEff = (car.tyreEff || 0) + distFrac * wMul;
    car.tyreTemp = clamp(0.76 + (pSpec.wear - 1) * 0.22 + (activeFlag === 'sc' ? -0.14 : 0) - weather.line * 0.12, 0.35, 1.05);

    // Manual box call check (applies even when car.auto is false!)
    if (car.box && !car.wantPit) {
      const due = car.box.when === 'now'
        || (car.box.when === 'next' && lapCrossed)
        || (typeof car.box.when === 'number' && curLap >= car.box.when);
      if (car.box.when === 'next' && lapCrossed) car.box.when = 'now';
      if (due) {
        car.wantPit = car.box.compound;
        car.pitWhy = 'call';
      }
    }

    // Auto pit-wall logic (rivals always; team-mate when car.auto === true)
    if (!car.auto || !lapCrossed || car.wantPit || lapsLeft < 1) return;

    const wantWetCls = WX.bestClass(weather.line);
    const curCls = WX.classOf(car.compound || 'M');
    const twoRuleNow = !isSprint && !declaredWet && !usedRain;

    // 1. Weather crossover stop
    if (wantWetCls !== curCls && (wantWetCls !== 'slick' || weather.line < WX.CROSSOVER.slickInter - 0.04)) {
      const usedSlicks = new Set((car.used || []).filter(WX.isSlick));
      car.wantPit = wantWetCls === 'slick' ? (usedSlicks.has('M') ? 'H' : 'M') : wantWetCls;
      car.pitWhy = 'weather';
      return;
    }
    // 2. Opportunistic Safety Car / VSC stop when tyres are past 40% or near scheduled stop
    if ((activeFlag === 'sc' || activeFlag === 'vsc') && lapsLeft >= 2) {
      const nextStopLap = car.plan && car.plan.stops && car.stint < car.plan.stops.length ? car.plan.stops[car.stint] : null;
      const nearPlan = nextStopLap != null && (nextStopLap - car.lapsDone) <= 5;
      if ((ts.wear > 0.42 || nearPlan) && car.lapsDone - (car.stintStart || 0) >= 2) {
        const toComp = (car.plan && car.plan.seq && car.plan.seq[car.stint + 1]) || (car.compound === 'M' ? 'H' : 'M');
        car.stint++;
        car.wantPit = toComp;
        car.pitWhy = activeFlag;
        return;
      }
    }
    // 3. Scheduled stint plan stop
    if (car.plan && car.plan.stops && car.stint < car.plan.stops.length && car.lapsDone >= car.plan.stops[car.stint]) {
      car.stint++;
      car.wantPit = (car.plan.seq && car.plan.seq[car.stint]) || (car.compound === 'M' ? 'H' : 'M');
      car.pitWhy = 'plan';
      return;
    }
    // 4. Severe wear emergency stop
    if (ts.wear >= 0.88 && lapsLeft >= 2) {
      car.wantPit = wantWetCls !== 'slick' ? wantWetCls : (car.compound === 'H' ? 'M' : 'H');
      car.pitWhy = 'wear';
      return;
    }
    // 5. Mandatory 2-compound rule before final lap in dry races
    if (twoRuleNow && lapsLeft === 1 && new Set((car.used || []).filter(WX.isSlick)).size < 2) {
      car.wantPit = car.compound === 'M' ? 'H' : 'M';
      car.pitWhy = 'mandatory';
      return;
    }
    // 6. Auto pace/energy/kerbs management on auto-managed cars
    if (car.strikes >= 3 && car.instr.kerbs) {
      car.instr.kerbs = false;
      if (car.isTeamPlayer) pushRadio(car.id, 'Black and white flag: staying off the kerbs.', 'warn');
    }
    if (ts.wear > 0.72) car.pace = 'conserve';
    else if (lapsLeft <= 3 && ts.wear < 0.55) car.pace = 'push';
    else car.pace = 'balanced';
    if (car.battery > 0.75 && lapsLeft <= 3) car.energy = 'overtake';
    else if (car.battery < 0.25) car.energy = 'harvest';
    else car.energy = 'balanced';
  }

  // Compute pit-wall advice hints at 2 Hz for player + team-mate (zero-alloc mutation in place)
  let adviceAccum = 0;
  function updateAdvice(dt) {
    if (!isCareer || mode !== 'race') return;
    adviceAccum += dt;
    if (adviceAccum < 0.5) return;
    adviceAccum = 0;

    const wantWet = WX.bestClass(weather.line);
    const playerBoxingSoon = !!(body.box && (body.box.when === 'now' || body.box.when === Math.max(1, timing.lap))) || pit.requested || pit.inLane;
    const mateBoxingSoon = !!(teammate && !teammate.out && ((teammate.box && (teammate.box.when === 'now' || teammate.box.when === Math.max(1, teammate.lapsDone + 1))) || teammate.wantPit || teammate.pit));
    const stackRisk = playerBoxingSoon && mateBoxingSoon && Math.abs(body.dist - teammate.dist) < 550;

    const ownCars = teammate ? [body, teammate] : [body];
    for (let k = 0; k < ownCars.length; k++) {
      const c = ownCars[k];
      const adv = c.advice;
      const comp = c.isPlayer ? ((c.tyres && c.tyres.compound) || c.compound || startCompound) : (c.compound || startCompound);
      const curCls = WX.classOf(comp);
      adv.cross = null;
      adv.crossCompound = null;
      adv.stack = stackRisk;
      adv.undercut = null;
      adv.window = null;
      adv.rejoin = null;
      adv.text = '';

      if (c.out) continue;
      if (wantWet !== curCls) {
        adv.cross = wantWet === 'slick' ? 'Track drying: switch to slicks' : (wantWet === 'W' ? 'Heavy water: switch to full Wets' : 'Track wet: switch to Intermediates');
        adv.crossCompound = wantWet === 'slick' ? 'M' : wantWet;
        if (!c.said['cross_' + wantWet]) {
          c.said['cross_' + wantWet] = true;
          pushRadio(c.id, adv.cross + '.', 'warn');
        }
      }
      // Pit window from current stint plan
      if (c.plan && c.plan.stops && c.stint < c.plan.stops.length) {
        const tgt = c.plan.stops[c.stint];
        const curL = c.isPlayer ? Math.max(1, timing.lap) : Math.max(1, c.lapsDone + 1);
        if (curL >= tgt - 2 && curL <= tgt + 2) {
          adv.window = { open: Math.max(1, tgt - 2), close: Math.min(totalLaps, tgt + 2), best: tgt };
        }
      }
      // Team order Swap reminder when player is ahead of team-mate
      if (c.isPlayer && teamOrder === 'swap' && teammate && !teammate.out && body.dist > teammate.dist) {
        adv.text = `Swap positions: let ${teammate.code} through`;
      }
    }
  }

  // ------------------------------------------------------------------ Qualifying tick
  function advanceQualiSegment() {
    if (!qualiState || qualiState.done) return;
    if (qualiState.segIndex + 1 >= qualiState.specs.length) {
      qualiState.done = true;
      qualiState.between = false;
      timing.finished = true;
      timing.running = false;
      world.phase = 'finished';
      emit('finish', { pos: timing.pos, result: standings() });
      return;
    }
    qualiState.segIndex++;
    const spec = qualiState.specs[qualiState.segIndex];
    qualiState.clock = spec.duration || 150;
    qualiState.length = spec.duration || 150;
    qualiState.between = false;
    // Reset per-segment bests for surviving cars
    for (const c of cars) {
      const qs = qualiState.cars.get(c.id);
      if (!qs || qs.elim) { c.hidden = true; c.status = 'GARAGE'; continue; }
      qs.best = null;
      c.bestLap = null;
      c.sectors[0] = c.sectors[1] = c.sectors[2] = null;
      c.secState[0] = c.secState[1] = c.secState[2] = 0;
      if (!c.isPlayer) {
        qs.state = 'garage';
        qs.runTimer = 10 + rng() * 45;
        qs.runDoneAt = null;
      }
    }
    const playerQ = qualiState.cars.get(body.id);
    if (playerQ && !playerQ.elim) {
      const defComp = WX.bestClass(weather.line) === 'slick' ? (spec.mandatoryCompound || spec.compound || 'S') : WX.bestClass(weather.line);
      restartQualiRun({ compound: defComp, activeIds: cars.filter(c => !(qualiState.cars.get(c.id) || {}).elim).map(c => c.id) });
      playerQ.state = 'flying';
      playerQ.lapsLeft = 2;
      playerQ.compound = defComp;
    } else {
      // Player already eliminated: fast-finish remaining AI segment cleanly
      completeCurrentQualiSegment();
    }
    pushEvent('info', `${spec.name} green flag`);
  }

  function completeCurrentQualiSegment() {
    if (!qualiState) return;
    const spec = qualiState.specs[qualiState.segIndex];
    const segKey = spec.key || ('q' + (qualiState.segIndex + 1));
    // Ensure every active AI car has a realistic time if it didn't finish a timed run yet
    const wetExtra = weather.line > 0.005 ? WX.wetLoss(WX.bestClass(weather.line) === 'slick' ? spec.compound : WX.bestClass(weather.line), weather.line) : 0;
    const active = [];
    for (const c of cars) {
      const qs = qualiState.cars.get(c.id);
      if (!qs || qs.elim) continue;
      if (!c.isPlayer && qs.best == null) {
        const baseT = (info.lap || 85) * (1 / Math.max(0.85, c.paceF || 0.95)) * (1 + wetExtra) * (0.992 + rng() * 0.016);
        qs.best = r3(baseT);
        c.bestLap = qs.best;
      }
      qs[segKey] = qs.best;
      active.push({ c, qs });
    }
    active.sort((a, b) => (a.qs.best == null ? 1 : 0) - (b.qs.best == null ? 1 : 0) || (a.qs.best || 1e9) - (b.qs.best || 1e9));
    const elimIds = [];
    if (spec.advance > 0) {
      for (let i = spec.advance; i < active.length; i++) {
        active[i].qs.elim = true;
        active[i].qs.state = 'garage';
        active[i].c.hidden = true;
        active[i].c.status = 'GARAGE';
        elimIds.push(active[i].c.id);
      }
    }
    qualiState.completedSegments.push({
      name: spec.name,
      key: segKey,
      times: active.map((x) => ({ driverId: x.c.id, time: x.qs.best })),
      eliminated: elimIds,
    });
    if (qualiState.segIndex + 1 >= qualiState.specs.length) {
      qualiState.done = true;
      qualiState.between = false;
      timing.finished = true;
      timing.running = false;
      world.phase = 'finished';
      pushEvent('finish', `${spec.name} chequered flag`);
      emit('finish', { pos: timing.pos, result: standings() });
    } else {
      qualiState.between = true;
      pushEvent('flag', `${spec.name} complete`);
    }
  }

  function stepQuali(dt) {
    if (!qualiState || qualiState.between || qualiState.done) return;
    qualiState.clock = Math.max(0, qualiState.clock - dt);
    const spec = qualiState.specs[qualiState.segIndex];
    const wetExtra = weather.line > 0.005 ? WX.wetLoss(WX.bestClass(weather.line) === 'slick' ? spec.compound : WX.bestClass(weather.line), weather.line) : 0;

    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      if (c.isPlayer) continue;
      const qs = qualiState.cars.get(c.id);
      if (!qs || qs.elim) continue;
      if (qs.state === 'garage' && c.auto && qualiState.clock > 22) {
        qs.runTimer -= dt;
        if (qs.runTimer <= 0) {
          qs.state = 'out';
          qs.runs++;
          qs.runDoneAt = world.raceTime + 18 + rng() * 16;
          qs.runTimer = 55 + rng() * 45;
          if (!c.hidden) { c.status = 'RUN'; c.v = Math.min(58, (profile.at(c.s) || 58) * 0.85); }
        }
      } else if ((qs.state === 'out' || qs.state === 'flying') && qs.runDoneAt != null && world.raceTime >= qs.runDoneAt) {
        // Record AI flying lap time
        const rawT = (info.lap || 85) * (1 / Math.max(0.85, c.paceF || 0.95)) * (1 + wetExtra) * (0.990 + rng() * 0.018);
        const lt = r3(rawT);
        qs.laps++;
        c.lastLap = lt;
        if (qs.best == null || lt < qs.best) {
          qs.best = lt;
          c.bestLap = lt;
          if (!fastestLap || lt < fastestLap.time) fastestLap = { driverId: c.id, time: lt, lap: qs.laps };
        }
        qs.state = 'garage';
        qs.runDoneAt = null;
      }
    }

    if (qualiState.clock <= 0) {
      completeCurrentQualiSegment();
    }
  }

  const tmpPitEdge = {};
  const smooth01 = (t) => { const x = clamp(t, 0, 1); return x * x * (3 - 2 * x); };

  function parkPlayerInGarage({ reopenPitWall = false, silent = false } = {}) {
    if (mode !== 'practice' || !practiceState) return false;
    pit.onReset();
    practiceExit = null;
    body.box = null;
    const pq = practiceState.cars.get(body.id);
    if (pq) pq.state = 'garage';
    body.inPit = true;
    body.inPitLane = true;
    body.limiter = false;
    body.offTrack = false;
    body.damage = 0;
    body.ers = 1;
    body.battery = 1;
    body.status = 'GARAGE';
    body.hidden = false;
    body.out = false;
    const fl = pq ? pq.fuelLaps : 8;
    body.fuelKg = fl * 1.25;
    body.fuel = clamp(fl / 20, 0.08, 1);
    resetFrameInput();
    offT = 0;
    lapT0 = null;
    splitT0 = world.time;
    timing.cur = 0;
    timing.delta = null;
    timing.valid = true;
    timing.sector = 0;
    timing.split[0] = timing.split[1] = timing.split[2] = null;
    body.sectors[0] = body.sectors[1] = body.sectors[2] = null;
    body.secState[0] = body.secState[1] = body.secState[2] = 0;
    trace.fill(0);

    if (pit.available && pit.box) {
      const bx = pit.box;
      const a = path.at(bx.s, tmpAt);
      const x = a.x + a.nx * bx.d;
      const z = a.z + a.nz * bx.d;
      if (typeof body.setKinematicPose === 'function') {
        body.setKinematicPose({
          s: bx.s, d: bx.d, x, y: a.y, z, h: a.h,
          pitch: Math.atan(a.slope || 0), roll: a.bank || 0,
          speed: 0, vx: 0, vz: 0, yOffset: 0, inPitLane: true,
          steerAngle: 0, throttle: 0, brake: 1, limiter: false, gear: 1, rpm: 0.22,
        }, STEP);
      } else {
        body.place(bx.s, bx.d, 0);
        body.inPitLane = true;
      }
      body.dist = bx.s - L;
      prevD = body.d;
    }
    syncPrevPoses();
    if (!silent) {
      pushRadio(body.id, 'Back in the garage. Adjust tyres, fuel load, and programme when ready.', 'info');
      emit('garage', { driverId: body.id, reopenPitWall: !!reopenPitWall, prep: pq ? { ...pq.prep } : null });
    }
    return true;
  }

  function sendPlayerOutPractice({ compound, programme, fuelLaps } = {}) {
    if (mode !== 'practice' || !practiceState || practiceState.done) return { ok: false };
    const pq = practiceState.cars.get(body.id);
    if (!pq) return { ok: false };
    const prog = PROGRAMMES[programme] ? programme : (pq.programme || 'setup');
    const pr = PROGRAMMES[prog];
    const wetCls = WX.bestClass(weather.line);
    const validComps = ['S', 'M', 'H', 'I', 'W'];
    const comp = validComps.includes(compound) ? compound : (wetCls === 'slick' ? (pr.compound || 'M') : wetCls);
    const defaultFuel = prog === 'qualiSim' ? 3 : prog === 'raceSim' ? 15 : prog === 'tyreData' ? 10 : 8;
    const fl = clamp(Math.round(Number(fuelLaps) || defaultFuel), 2, 30);

    if (pq.sets && pq.sets[comp] != null && pq.sets[comp] > 0) pq.sets[comp]--;
    pq.compound = comp;
    pq.programme = prog;
    pq.fuelLaps = fl;
    pq.lapsOnTyre = 0;
    pq.runs = (pq.runs || 0) + 1;
    pq.state = 'out';
    if (!pq.used.includes(comp)) pq.used.push(comp);

    pit.onReset();
    if (rapierWorld) rapierWorld.clearDebris();
    if (typeof body.pitStop === 'function') body.pitStop(comp, true);
    else body.setCompound(comp);
    body.compound = comp;
    if (!WX.isSlick(comp)) usedRain = true;
    if (!body.used.includes(comp)) body.used.push(comp);
    body.fuelKg = fl * 1.25;
    body.fuel = clamp(fl / 20, 0.08, 1);
    body.tyreLaps = 0;
    body.ers = 1;
    body.battery = 1;
    body.damage = 0;
    body.out = false;
    body.hidden = false;
    body.status = 'RUN';
    body.box = null;
    lapT0 = null;
    splitT0 = world.time;
    timing.cur = 0;
    timing.delta = null;
    timing.valid = true;
    timing.sector = 0;
    timing.split[0] = timing.split[1] = timing.split[2] = null;
    body.sectors[0] = body.sectors[1] = body.sectors[2] = null;
    body.secState[0] = body.secState[1] = body.secState[2] = 0;
    trace.fill(0);
    offT = 0;

    if (pit.available && path.pit && pit.box) {
      practiceExit = {
        s: pit.box.s,
        d: pit.box.d,
        v: 0,
        boxS: pit.box.s,
        boxD: pit.box.d,
      };
      body.inPit = true;
      body.inPitLane = true;
      body.limiter = true;
    } else {
      const s0 = path.wrap(L - 420);
      const v0 = Math.min(58, (profile.at(s0) || 58) * 0.88);
      body.place(s0, line.at(s0, 'd'), v0);
      body.inPit = false;
      body.inPitLane = false;
      body.dist = s0 - L;
      prevD = body.d;
    }
    syncPrevPoses();
    pushRadio(body.id, `Leaving the pit lane on ${compoundWord(comp)} tyres (${fl} laps fuel, ${pr.name}).`, 'info');
    emit('sendOut', { driverId: body.id, compound: comp, programme: prog, fuelLaps: fl });
    return { ok: true, compound: comp, programme: prog, fuelLaps: fl };
  }

  // The start of a practice run: the pit controller drives the car out of its box and down the pit lane (the same
  // path, corridor and heading as the way out after a race stop), then hands it to the driver at the pit exit.
  function stepPracticePitExit(dt) {
    if (!practiceExit) return;
    if (!practiceExit.started) {
      practiceExit.started = true;
      if (!pit.leaveBox()) { practiceExit = null; body.inPit = false; body.inPitLane = false; body.limiter = false; return; }
    }
    pit.step(dt);
    if (pit.active) { body.inPit = true; body.inPitLane = true; return; }
    practiceExit = null;
    body.inPit = false;
    body.inPitLane = false;
    body.limiter = false;
    body.offTrack = false;
    body.status = 'RUN';
    if (rapierWorld && typeof rapierWorld.syncSpatialWindow === 'function') rapierWorld.syncSpatialWindow(body.x, body.z, true);
    pushRadio(body.id, 'Pit exit clear. Warm the tyres on your out lap.', 'info');
  }

  function finishPracticeSession() {
    if (!practiceState || practiceState.done) return;
    practiceState.done = true;
    practiceState.clock = 0;
    practiceExit = null;
    timing.finished = true;
    timing.running = false;
    world.phase = 'finished';
    activeFlag = 'chequered';
    for (let i = 0; i < cars.length; i++) if (!cars[i].out) cars[i].status = 'FIN';
    pushEvent('finish', 'Practice complete');
    emit('practiceEnd', getPracticeBridgeState());
    emit('finish', { pos: timing.pos, result: standings() });
  }

  function stepPractice(dt) {
    if (!practiceState || practiceState.done || world.phase === 'finished') return;
    practiceState.clock = Math.max(0, practiceState.clock - dt);
    const wetCls = WX.bestClass(weather.line);
    const aiOffset = SIM.aiPaceOffset(difficulty) * 0.72;

    let visibleRivals = 0;
    for (let i = 0; i < cars.length; i++) {
      if (!cars[i].isPlayer && !cars[i].hidden && cars[i].status === 'RUN') visibleRivals++;
    }

    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      if (c.isPlayer || c.out) continue;
      const pq = practiceState.cars.get(c.id);
      if (!pq) continue;

      if (pq.state === 'garage') {
        if (c.isTeamPlayer && !c.auto) continue;
        if (pq.aiPlanIdx >= pq.aiRuns.length || practiceState.clock <= 28) continue;
        pq.runTimer -= dt;
        if (pq.runTimer <= 0) {
          const prog = pq.aiRuns[pq.aiPlanIdx] || 'setup';
          const pr = PROGRAMMES[prog] || PROGRAMMES.setup;
          const comp = wetCls === 'slick' ? (pr.compound || 'M') : wetCls;
          if (pq.sets && pq.sets[comp] != null && pq.sets[comp] > 0) pq.sets[comp]--;
          pq.programme = prog;
          pq.compound = comp;
          pq.state = 'out';
          pq.runs = (pq.runs || 0) + 1;
          pq.runDoneAt = world.raceTime + 22 + rng() * 26;
          if (!pq.used.includes(comp)) pq.used.push(comp);
          if (!c.used.includes(comp)) c.used.push(comp);
          c.compound = comp;
          if (visibleRivals < 5 || c.isTeamPlayer) {
            visibleRivals++;
            c.status = 'RUN';
            c.hidden = false;
            c.v = Math.min(58, (profile.at(c.s) || 58) * 0.86);
          }
        }
      } else if ((pq.state === 'out' || pq.state === 'flying' || pq.state === 'in') && pq.runDoneAt != null && world.raceTime >= pq.runDoneAt) {
        const prog = pq.programme || 'setup';
        const pr = PROGRAMMES[prog] || PROGRAMMES.setup;
        const runLaps = pq.state === 'in' ? Math.max(1, Math.floor((pr.laps || 4) / 2)) : (pr.laps || 4);
        const comp = pq.compound || 'M';
        const wetExtra = weather.line > 0.005 ? WX.wetLoss(comp, weather.line) : 0;
        const fuelEst = pr.fuel >= 0.5 ? 15 : pr.fuel <= 0.05 ? 3 : 8;
        for (let k = 0; k < runLaps; k++) {
          const isNew = !pq.cleanCompounds.has(comp);
          pq.prep = practicePrepStep(pq.prep, pq.prepYield, {
            programme: prog, compound: comp, fuelLaps: fuelEst, isNewCompound: isNew, scale: 1.0,
          });
          pq.cleanCompounds.add(comp);
        }
        pq.laps += runLaps;
        pq.cleanLaps += runLaps;
        c.lapsDone = pq.laps;
        const simBase = (c.entry && c.entry.paceQ)
          ? SIM.lapTime(info, c.entry, { compound: comp, mode: prog === 'qualiSim' ? 'quali' : 'race', fuel: pr.fuel })
          : (info.lap || 85) * (1 / Math.max(0.85, c.paceF || 0.95));
        const lt = r3(simBase * (1 + wetExtra + aiOffset * 0.01) * (1.002 + Math.abs(rng.gauss()) * 0.004));
        c.lastLap = lt;
        if (pq.best == null || lt < pq.best) {
          pq.best = lt;
          c.bestLap = lt;
          if (!fastestLap || lt < fastestLap.time) fastestLap = { driverId: c.id, time: lt, lap: pq.laps };
        }
        pq.aiPlanIdx++;
        pq.state = 'garage';
        pq.runDoneAt = null;
        pq.runTimer = 20 + rng() * 35;
        if (!c.isTeamPlayer && !c.hidden) {
          c.status = 'GARAGE';
          c.hidden = true;
          c.v = 0;
          visibleRivals = Math.max(0, visibleRivals - 1);
        } else if (c.isTeamPlayer) {
          c.status = 'GARAGE';
          c.hidden = true;
          c.v = 0;
        }
      }
    }

    if (practiceState.clock <= 0) {
      finishPracticeSession();
    }
  }

  // ------------------------------------------------------------------ world object
  const world = {
    track: T, path, line, mode, body, cars, ai, weather, timing, driver, pit,
    solids, rapier: rapierWorld, rapierActive: !!rapierWorld, // [physics_engineer]
    phase: mode === 'race' ? 'grid' : 'racing', lights: 0, time: 0, raceTime: 0,
    get flag() { return activeFlag; },
    get sc() { return scState.out ? scState : null; },
    get scDelta() { return scDeltaInfo; },
    get teamOrder() { return teamOrder; },
    get waiting() { return waitingForStart; },
    get teammate() { return teammate; },
    get quali() { return qualiState; },
    get practice() { return practiceState; },
    get practiceExitActive() { return !!practiceExit; },
    get ghost() { return ghost; },
    step, drain, resetPlayer, autoControls, standings, command, startRace, triggerFlag, snapshot,
    retirePlayer, restartQualiRun, getCareerSnapshot, getQualiBridgeState, getPracticeBridgeState, exportBestTrace, exportBestTraceD,
    finishQualiSegment: completeCurrentQualiSegment, finishPracticeSession, parkPlayerInGarage,
    get career() {
      return { isCareer, declaredWet, usedRain, everDry, stops: stopsLog, events: allRaceEvents, radio: radioLog, fastestLap, overtakes, safetyCars, wxModel, teamOrder };
    },
    onContact(fn) {
      if (typeof fn !== 'function') return () => {};
      contactListeners.push(fn);
      return () => { const idx = contactListeners.indexOf(fn); if (idx >= 0) contactListeners.splice(idx, 1); };
    },
    dispose() { if (rapierWorld) rapierWorld.dispose(); },
    get debris() { return rapierWorld ? rapierWorld.debris : EMPTY_DEBRIS; },
    get physicsStats() { return rapierWorld ? rapierWorld.stats : null; },
    setWeather(o) { wxOverride = true; if (o.rain != null) weather.rain = clamp(o.rain, 0, 1); if (o.wet != null) { weather.wet = clamp(o.wet, 0, 1); weather.line = weather.wet; } body.setWeather(weather); },
    setCompound(c) { body.setCompound(c); body.compound = c; if (!WX.isSlick(c)) usedRain = true; },
    /** Fraction of a physics step that has passed since the last tick (the view draws poses that far ahead). */
    get alpha() { return acc / STEP; },
  };

  // lights: two seconds on the grid (after startRace if waitingForStart), five reds a second apart, random hold, then go
  let phaseT = 0, hold = 0.4 + rng() * 1.4;
  function stepPhase(dt) {
    if (world.phase === 'grid') {
      if (waitingForStart) return;
      phaseT += dt;
      if (phaseT >= 2) { world.phase = 'lights'; phaseT = 0; }
    } else if (world.phase === 'lights') {
      phaseT += dt;
      const n = Math.min(5, 1 + Math.floor(phaseT));
      if (n !== world.lights) { world.lights = n; emit('lights', { n }); }
      if (phaseT >= 5 + hold) {
        world.phase = 'racing'; world.lights = 0; world.raceTime = 0;
        pushEvent('start', 'Lights out and away we go');
        emit('go', {});
      }
    }
  }

  const tmpAt = {};
  const traffic = { ss: 0, lead: null, gap: 1e9 };
  function scanAhead() {
    let ss = 0, armed = false, lead = null, leadGap = 1e9;
    for (let i = 0; i < cars.length; i++) {
      const o = cars[i];
      if (o === body || o.status !== 'RUN' || o.out) continue;
      const dsg = path.delta(body.s, o.s);
      if (dsg < -1 || dsg > 116) continue;
      const dd = o.d - body.d, ad = Math.abs(dd);
      let physDsg = dsg;
      if (dsg > 0 && dsg < 28 && Number.isFinite(o.x) && Number.isFinite(body.x)) {
        const dxW = o.x - body.x, dzW = o.z - body.z;
        const longW = Math.sqrt(Math.max(0, dxW * dxW + dzW * dzW - dd * dd));
        physDsg = Math.min(dsg, Math.max(dsg * 0.40, longW));
      }
      const gap = physDsg - CAR.length;
      if (gap < -1 || gap > 110) continue;
      if (gap < 70 && ad < 2.6) ss = Math.max(ss, (1 - gap / 70) * (ad < 1.4 ? 1 : 0.55));
      if (gap < Math.max(12, body.speed * 1.0)) armed = true;
      if (ad < 2.0 && gap < leadGap) { lead = o; leadGap = gap; }
    }
    body.otArmed = armed; traffic.ss = ss; traffic.lead = lead; traffic.gap = leadGap;
    return traffic;
  }
  function followSpeed() {
    const o = traffic.lead; if (!o) return null;
    const room = traffic.gap - (2.5 + 0.1 * body.speed);
    return room > 0 ? Math.sqrt(o.v * o.v + 2 * 22 * room) : Math.max(0, o.v + room * 2);
  }

  // Snapshot previous physics pose of every car (zero allocations) so view.js interpolates
  // smoothly between the previous and current 120 Hz physics ticks by world.alpha.
  function syncPrevPoses() {
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      let p = c._prevPose;
      if (!p) {
        p = { x: 0, y: 0, z: 0, h: 0, pitch: 0, roll: 0, qx: 0, qy: 0, qz: 0, qw: 1, hasQuat: false };
        c._prevPose = p;
      }
      p.x = c.x; p.y = c.y; p.z = c.z;
      p.h = c.h; p.pitch = c.pitch || 0; p.roll = c.roll || 0;
      if (c.quat) {
        p.qx = c.quat[0]; p.qy = c.quat[1]; p.qz = c.quat[2]; p.qw = c.quat[3];
        p.hasQuat = true;
      } else {
        p.hasQuat = false;
      }
    }
  }

  let acc = 0, prevD = 0, offT = 0, strikeCool = 0;
  let shiftUp = false, shiftDown = false, toggleAero = false;
  function resetFrameInput() {
    acc = 0;
    shiftUp = shiftDown = toggleAero = false;
  }
  function step(dtReal, ctl) {
    acc += Math.min(0.08, Math.max(0, dtReal || 0));
    // A high refresh display can sample an edge between two physics ticks.
    // Keep only the buttons, not an old steering or pedal sample.
    if (dtReal > 0 && ctl) {
      shiftUp ||= !!ctl.gearUp;
      shiftDown ||= !!ctl.gearDown;
      toggleAero ||= !!ctl.aeroToggle;
    }
    let n = 0;
    while (acc >= STEP && n < 8) {
      syncPrevPoses();
      tick(STEP, ctl, n === 0);
      acc -= STEP;
      n++;
    }
    if (n) shiftUp = shiftDown = toggleAero = false;
    if (acc >= STEP) acc = STEP - 1e-6;
    return n;
  }

  const tmpAhead = {}, tmpCtl = {}, tmpEnv = {}, tmpAiEnv = {}, emptyCtl = {};
  const pitCars = []; // reused every tick: zero allocations
  function tick(dt, ctl, first) {
    world.time += dt;
    stepPhase(dt);
    stepWeather(dt);
    const racing = world.phase === 'racing' || world.phase === 'finished';
    if (racing) world.raceTime += dt;
    if (mode === 'race') stepFlags(dt);
    if (mode === 'quali') stepQuali(dt);
    if (mode === 'practice') stepPractice(dt);
    if (strikeCool > 0) strikeCool = Math.max(0, strikeCool - dt);

    // Sync pit-box double-stack hold for player if team-mate is physically occupying or just clearing the team box
    if (typeof pit.setBoxHold === 'function') {
      let mateInBox = false;
      if (teammate && teammate.pit) {
        if (teammate.pit.phase === 'stop') {
          mateInBox = true;
        } else if (teammate.pit.phase === 'out' && teammate.pit.box) {
          const cleared = path.delta(teammate.pit.box.s, teammate.s);
          if (cleared >= -1.0 && cleared < 7.5) mateInBox = true;
        }
      }
      pit.setBoxHold(mateInBox);
    }

    // ---- the player
    applyGrip();
    const s0 = body.s;
    const pqPlayer = (mode === 'practice' && practiceState) ? practiceState.cars.get(body.id) : null;
    const inPracticeGarage = !!(pqPlayer && pqPlayer.state === 'garage');
    let pitControlled = false;
    body.shifted = 0; body.aeroChanged = null;
    if (inPracticeGarage) {
      // Hold car cleanly parked in team garage / pit box (zero velocity, zero jitter)
      body.speed = 0; body.vx = 0; body.vz = 0; body.throttle = 0; body.brake = 1;
      body.inPit = true; body.inPitLane = true; body.limiter = false;
    } else if (practiceExit) {
      stepPracticePitExit(dt);
    } else {
      pitControlled = pit.preStep(dt, world.phase);
      if (pitControlled) {
        pit.step(dt);
      } else {
        // Reuse tmpCtl cleanly to apply energy mode & non-first substep edge-trigger clearing
        tmpCtl.steer = ctl ? (ctl.steer || 0) : 0;
        tmpCtl.throttle = ctl ? (ctl.throttle || 0) : 0;
        tmpCtl.brake = ctl ? (ctl.brake || 0) : 0;
        tmpCtl.overtake = ctl ? !!ctl.overtake : false;
        tmpCtl.gearUp = first && shiftUp;
        tmpCtl.gearDown = first && shiftDown;
        tmpCtl.aeroToggle = first && toggleAero;

        // Seeded mechanical failure coast-down: car loses drive and slows down naturally before retiring
        if (mechFailT > 0) {
          tmpCtl.throttle = 0;
          tmpCtl.overtake = false;
          tmpCtl.brake = Math.max(tmpCtl.brake, body.speed > 20 ? 0.22 : 0.45);
        }

        // Pass manager Energy mode cleanly to native drivetrain physics (env.energyMode)
        const pa = path.at(body.s, tmpAt), ahead = path.at(body.s + 12, tmpAhead);
        const tr = scanAhead(), vFollow = followSpeed();
        tmpEnv.straightZone = zones.inZone(body.s);
        tmpEnv.overtakeArmed = body.otArmed;
        tmpEnv.slipstream = tr.ss;
        tmpEnv.limiter = body.inPitLane ? (path.pit ? path.pit.limit : PIT_LIMIT) : 0;
        tmpEnv.launchHold = !racing;
        tmpEnv.noReverse = !racing;
        tmpEnv.vcurv = (ahead.slope - pa.slope) / 12;
        tmpEnv.trafficV = vFollow == null ? undefined : vFollow;
        tmpEnv.trafficBrake = tr.lead && tr.gap < 14 ? tr.lead.brake || 0 : 0;
        tmpEnv.energyMode = body.energy; // [physics_engineer] native drivetrain energy mode ('overtake' | 'balanced' | 'harvest')
        tmpEnv.deferRapierStep = !!rapierWorld;
        // Driving aids set to High read the racing line: braking brakes for the corner ahead (the driver still chooses
        // when to get back on the power), steering leans the wheel towards the line unless the driver steers against it.
        const aidBrake = racing && body.assists.braking >= 2, aidSteer = racing && body.assists.steering >= 2;
        if ((aidBrake || aidSteer) && !body.inPitLane && body.speed > 6) {
          const ap = assistLine();
          tmpEnv.brakeAssistV = aidBrake ? ap.vTarget : undefined;
          tmpEnv.brakeAssistCap = aidBrake ? ap.brakeCap : undefined;
          const against = tmpCtl.steer * ap.steerAngle < -1e-4 && Math.abs(tmpCtl.steer) > 0.2;
          tmpEnv.lineSteer = aidSteer && !against && !body.offTrack ? ap.steerAngle : undefined;
          tmpEnv.lineSteerWeight = Math.abs(tmpCtl.steer) > 0.05 ? 0.35 : 0.5;
        } else {
          tmpEnv.brakeAssistV = undefined; tmpEnv.brakeAssistCap = undefined; tmpEnv.lineSteer = undefined;
        }
        body.step(dt, tmpCtl, tmpEnv);
      }
    }
    body.battery = body.ers != null ? clamp(body.ers, 0, 1) : body.battery;
    if (Number.isFinite(totalLaps) && totalLaps > 0) {
      body.fuel = clamp(1 - (Math.max(0, timing.lap - 1) + body.s / Math.max(1, L)) / totalLaps, 0.01, 1);
    } else if (mode === 'practice' && body.fuelKg != null) {
      body.fuel = clamp(body.fuelKg / (20 * 1.25), 0.02, 1);
    }

    // ---- the field
    if (cars.length > 1) {
      const aiWet = Math.sqrt(Math.max(wetGrip('S', weather.line), wetGrip('I', weather.line) * BASE.I, wetGrip('W', weather.line) * BASE.W));
      const P = path.pit;
      pitCars.length = 0;
      for (let ci = 0; ci < cars.length; ci++) {
        const car = cars[ci];
        if (car.isPlayer) continue;
        car._s0 = car.s;
        if (car.out || car.status === 'DNF' || car.status === 'GARAGE' || car.hidden) continue;
        if (car.pit) { pitCars.push(car); continue; }

        if (isCareer && mode === 'race') {
          autoManageCar(car, dt, false);
          const ts = SIM.tyreState(car.compound || 'M', car.tyreEff || car.tyreAge || 0, { circuit: info, wearScale, entry: { wearK: car.wearK || 1 } });
          const pSpec = PACE[car.pace] || PACE.balanced;
          const eSpec = ENERGY[car.energy] || ENERGY.balanced;
          let extraK = pSpec.k + eSpec.k;
          if (car.instr) {
            if (!car.instr.kerbs) extraK += 0.0012;
            if (car.instr.liftCoast) extraK += 0.0022;
            if (car.instr.defend && car.ai && car.ai.defendT > 0) extraK += 0.0012;
          }
          if (car.damage > 0) extraK += car.damage * 0.035;
          const tyreF = 1 / Math.max(0.82, 1 + (ts.pace || 0) + (ts.delta || 0) * 0.85 + extraK);
          const gripF = Math.sqrt(clamp(wetGrip(car.compound || 'M', weather.line) * (BASE[car.compound] || 1), 0.25, 1.05));
          let sf = car.paceF * tyreF * gripF;

          // Flag pace caps (SC / VSC) & no overtaking under SC/VSC/yellow
          if (activeFlag === 'sc') {
            sf = Math.min(sf, SC_DELTA);
            const toSc = path.delta(car.s, scState.s);
            if (scCarActive && toSc > 0 && toSc < 90) sf = Math.min(sf, SC_RATE * clamp(toSc / 28, 0.55, 1.0));
            if (car.ai) car.ai.pass = null;
          } else if (activeFlag === 'vsc') {
            sf = Math.min(sf, VSC_RATE);
            if (car.ai) car.ai.pass = null;
          } else if (activeFlag === 'yellow') {
            sf = Math.min(sf, 0.90);
            if (car.ai) car.ai.pass = null;
          }

          // Instructions: Defend & Do not fight
          if (car.ai && car.instr && racing && activeFlag === 'green') {
            // Find closest rival directly behind within 24 m
            let closestB = null, bGap = 24;
            for (let oi = 0; oi < cars.length; oi++) {
              const o = cars[oi];
              if (o === car || o.out || o.hidden || o.inPit) continue;
              const dg = path.delta(o.s, car.s);
              if (dg > 0 && dg < bGap && Math.abs(o.d - car.d) < 3.5) { bGap = dg; closestB = o; }
            }
            if (car.instr.defend && closestB && !car.ai.pass) {
              car.ai.defendT = Math.max(car.ai.defendT || 0, 1.6);
              const sideSign = closestB.d > car.d ? -1 : 1;
              car.ai.defOff = clamp(sideSign * 1.8, -3.0, 3.0);
            } else if (car.instr.noFight && closestB && closestB.v >= car.v - 0.8) {
              car.ai.blueT = Math.max(car.ai.blueT || 0, 1.0);
              sf *= 0.955;
            }
          }

          // Team orders (Hold / Swap) between team-mate and player
          if (car === teammate && !body.out && racing && activeFlag === 'green') {
            const dDist = body.dist - car.dist; // > 0 means player is ahead
            if (teamOrder === 'hold' && dDist > -4 && dDist < 55) {
              if (car.ai && car.ai.pass && car.ai.pass.car === body) car.ai.pass = null;
              // Match speed smoothly so team-mate stays neatly behind player without attempting a pass
              if (dDist < 22) sf = Math.min(sf, clamp((body.speed / Math.max(12, profile.at(car.s) || 50)) * 0.96, 0.35, sf));
            } else if (teamOrder === 'swap') {
              if (dDist < 0 && -dDist < 180) {
                // Team-mate is ahead of player -> yield off-line and lift until player passes
                if (car.ai) {
                  car.ai.pass = null;
                  car.ai.blueT = Math.max(car.ai.blueT || 0, 1.8);
                }
                sf *= 0.72;
              } else if (dDist > 8 && car._wasAheadForSwap) {
                car._wasAheadForSwap = false;
                teamOrder = 'free';
                pushEvent('info', `${car.code} lets ${body.code} through`, car.id);
                pushRadio(body.id, `${car.code} let you past. Team order complete.`, 'good');
              } else if (dDist < -8 && car._wasBehindForSwap) {
                car._wasBehindForSwap = false;
                teamOrder = 'free';
                pushEvent('info', `${body.code} lets ${car.code} through`, body.id);
                pushRadio(body.id, `Swap complete with ${car.code}. Free to race.`, 'good');
              }
              if (dDist < -2) car._wasAheadForSwap = true;
              if (dDist > 2) car._wasBehindForSwap = true;
            } else {
              car._wasAheadForSwap = false;
              car._wasBehindForSwap = false;
            }
          }

          car.speedF = sf;
        } else {
          car.speedF = car.paceF * aiWet;
        }

        // Trigger AI pit entry when approaching pit entry with a pending pit call
        if (isCareer && mode === 'race' && P && car.wantPit && racing) {
          const toEntry = path.delta(car.s, P.entryS);
          if (toEntry >= 0 && toEntry <= 55) {
            const boxIdx = teamBoxIndex.has(car.teamId) ? teamBoxIndex.get(car.teamId) : boxIndexOf(car.teamId);
            const box = P.box ? P.box(boxIdx) : { s: P.entryS + 80, d: P.laneD(P.entryS) || 0 };
            const baseStop = clamp(2.3 + rng() * 0.9, 1.9, 4.2);
            const penServe = car.penalty > 0 ? car.penalty : 0;
            car.pit = {
              phase: 'in',
              box: { s: box.s, d: box.d },
              stopT: baseStop + penServe,
              penServed: penServe,
              hold: false,
              t: 0,
              lim: pitLim,
              onTrack: false,
              to: car.wantPit,
              why: car.pitWhy || 'plan',
              lap: Math.max(1, car.lapsDone + 1),
              swapped: false,
            };
            car.inPit = true;
            pitCars.push(car);
          }
        }
      }

      // Advance pitting AI cars through pit lane via AI.pitStep (with double-stack box hold!)
      if (pitCars.length && P) {
        const pitOthers = pit.inLane
          ? pitCars.concat([{ s: body.s, d: body.d, v: body.speed, teamId: playerTeamId, pit: { phase: pit.phase || 'in', box: pit.box || null } }])
          : pitCars;
        for (let pi = 0; pi < pitCars.length; pi++) {
          const car = pitCars[pi];
          // Double-stack hold: if team-mate or player from same team is currently in 'stop' phase, hold!
          let boxBusy = false;
          if (car === teammate && pit.inLane && pit.phase === 'stop') boxBusy = true;
          else {
            for (let pj = 0; pj < pitCars.length; pj++) {
              const o = pitCars[pj];
              if (o !== car && o.teamId === car.teamId && o.pit && o.pit.phase === 'stop' && o.pit.t > car.pit.t) {
                boxBusy = true; break;
              }
            }
          }
          // Safe release: hold while another car is coming down the fast lane or turning into a nearby box
          let holdTraffic = false;
          if (!boxBusy && car.pit && car.pit.phase === 'stop' && car.pit.t >= (car.pit.stopT || 2.4) - 0.25) {
            for (let oj = 0; oj < pitOthers.length; oj++) {
              const o = pitOthers[oj];
              if (!o || o === car || !o.pit || o.pit.phase === 'stop' || o.pit.phase === 'creep') continue;
              const behind = path.delta(o.s, car.s);
              const ahead = path.delta(car.s, o.s);
              // Ignore a same-team car or stopped car queuing behind us in the working lane (not fast-lane traffic)
              if (o.pit.phase === 'in' && behind > 0 && (o.teamId === car.teamId || ((o.v || 0) < 1.5 && Math.abs(o.d - car.d) < 2.4))) continue;
              if (o.pit.phase === 'in' && o.pit.box) {
                const toOBox = path.delta(o.s, o.pit.box.s);
                if (toOBox >= 0 && toOBox < behind - 3) continue;
                const boxAhead = path.delta(car.s, o.pit.box.s);
                if (boxAhead >= 0 && boxAhead < 26 && toOBox >= 0 && toOBox < 70) {
                  holdTraffic = true; break;
                }
              }
              if ((behind >= -1 && behind < 11 + (o.v || 0) * 1.3) || (ahead >= 0 && ahead < 12)) {
                holdTraffic = true; break;
              }
            }
            if (holdTraffic) {
              car.pit.heldT = (car.pit.heldT || 0) + dt;
              if (car.pit.heldT > 8.0) holdTraffic = false;
            }
          }
          car.pit.hold = boxBusy || holdTraffic;
          const ph = AI.pitStep(car, dt, path, pitOthers);
          ai.poseCar(car, dt);
          if (ph === 'out' && !car.pit.swapped) {
            car.pit.swapped = true;
            const fromComp = car.compound;
            const toComp = car.pit.to || 'M';
            car.compound = toComp;
            car.tyreAge = 0;
            car.tyreEff = 0;
            car.stintStart = Math.max(0, car.lapsDone);
            car.stops = (car.stops || 0) + 1;
            car.box = null;
            if (!car.used) car.used = [fromComp];
            car.used.push(toComp);
            if (!WX.isSlick(toComp)) usedRain = true;
            if (car.pit.penServed > 0) {
              car.penalty = Math.max(0, car.penalty - car.pit.penServed);
              pushEvent('penalty', `${car.code} served ${car.pit.penServed} s penalty`, car.id);
            }
            stopsLog.push({
              driverId: car.id,
              lap: Math.max(1, car.pit.lap || car.lapsDone),
              time: r3(car.pit.stopT || 2.5),
              from: fromComp,
              to: toComp,
              why: car.pit.why || 'plan',
              held: boxBusy ? 1 : 0,
              note: '',
            });
            if (car.isTeamPlayer) {
              pushEvent('pit', `${car.code} pits for ${compoundWord(toComp)}`, car.id);
              pushRadio(car.id, `Stop complete, back out on ${compoundWord(toComp)}.`, 'good');
            }
          } else if (ph === 'done') {
            car.pit = null;
            car.inPit = false;
            car.wantPit = null;
          }
        }
      }

      tmpAiEnv.player = body;
      tmpAiEnv.phase = world.phase === 'finished' ? 'racing' : world.phase;
      tmpAiEnv.raceTime = world.raceTime;
      tmpAiEnv.firstLapCaution = world.raceTime < 30;
      ai.step(dt, cars, tmpAiEnv);
    }

    // [physics_engineer] Unified Rapier WASM rigid-body & contact step
    if (rapierWorld) {
      if (cars.length > 1) rapierWorld.syncAiBeforeStep(cars, body, dt);
      rapierWorld.step(dt);
      if (!pitControlled && !inPracticeGarage && !practiceExit) body.syncFromRapier(path, dt);
      if (cars.length > 1) rapierWorld.readAiAfterStep(cars, path);
      for (let i = 0; i < rapierWorld.contacts.length; i++) {
        const ev = rapierWorld.contacts[i];
        emit('contact', ev);
        for (let j = 0; j < contactListeners.length; j++) contactListeners[j](ev);
        if ((ev.carA === body.id || ev.carB === body.id) && !ev.scraping && ev.impulse > 550 && ev.speed > 1.5) {
          emit('hit', {
            kind: ev.kind === 'car' ? 'car' : 'wall',
            strength: ev.speed,
            x: ev.point[0], y: ev.point[1], z: ev.point[2],
            other: ev.kind === 'car' ? (ev.carA === body.id ? ev.carB : ev.carA) : undefined,
            contact: ev,
          });
        }
      }
      if (rapierWorld.breakaways) { for (let i = 0; i < rapierWorld.breakaways.length; i++) emit('breakaway', rapierWorld.breakaways[i]); }
    }

    const moved = path.delta(s0, body.s);
    body.dist += moved; body.v = body.speed; body.dRate = (body.d - prevD) / dt; prevD = body.d;
    body.inPit = !!(body.pit || body.inPitLane || pit.inLane);
    if (body.shifted) emit('shift', { dir: body.shifted, gear: body.gear });
    if (body.aeroChanged) emit('aero', { mode: body.aeroChanged });
    if (!rapierWorld && body.wallHit > 1.5) emit('hit', { kind: 'wall', strength: body.wallHit, x: body.x, y: body.y, z: body.z });

    // Check player terminal crash damage in career sessions
    if (isCareer && !body.out && !terminalTriggered && racing) {
      const wheelGone = body.damageState && body.damageState.detached && Array.isArray(body.damageState.detached.wheels) && body.damageState.detached.wheels.some(Boolean);
      if (body.damage >= 0.98 || wheelGone) {
        terminalTriggered = true;
        retirePlayer('Accident');
        emit('terminalDamage', { reason: 'Accident', damage: body.damage });
      }
    }

    // Seeded mechanical retirement in race mode only (never in practice or qualifying):
    // car loses drive and coasts down naturally for ~3.5 s with radio warning before retiring.
    if (isCareer && mode === 'race' && !body.out && !terminalTriggered && racing) {
      if (mechFailT > 0) {
        mechFailT -= dt;
        if (mechFailT <= 0 || body.speed < 4) {
          mechFailT = 0;
          terminalTriggered = true;
          retirePlayer(mechFailReason || 'Mechanical');
          emit('terminalDamage', { reason: mechFailReason || 'Mechanical', damage: body.damage });
        }
      } else if (opts.playerDnfLap && !body.inPit
        && Math.max(0, timing.lap - 1) === opts.playerDnfLap - 1 && body.s > L * 0.35 && body.s < L * 0.72) {
        mechFailT = 3.5;
        mechFailReason = opts.playerDnfReason || 'Mechanical';
        body.mechHealth = 0;
        pushRadio(body.id, 'Loss of power. Mechanical failure, retire the car.', 'warn');
        pushEvent('retire', `${body.code} slowing with mechanical failure`, body.id);
      }
    }

    if (cars.length > 1) {
      for (let ci = 0; ci < cars.length; ci++) {
        const car = cars[ci];
        if (car.isPlayer || car.out || car.status === 'DNF' || car.status === 'GARAGE' || car.hidden) continue;

        // Track AI sector crossings for live sector badges
        if (isCareer && mode === 'race' && racing && car.curSec < 2 && car._s0 < sectors[car.curSec] && car.s >= sectors[car.curSec]) {
          const st = r3(world.raceTime - (car.secT0 || car.lapT0 || 0));
          if (st > 5) {
            car.sectors[car.curSec] = st;
            if (st < bestSectorAll[car.curSec]) { bestSectorAll[car.curSec] = st; car.secState[car.curSec] = 2; }
            else car.secState[car.curSec] = 1;
          }
          car.secT0 = world.raceTime;
          car.curSec++;
        }

        if (car.s < car._s0 - L / 2) {
          car.lap++;
          if (isCareer && mode === 'race') {
            if (car.lapT0 != null) {
              car.lapsDone = (car.lapsDone || 0) + 1;
              const lt = world.raceTime - car.lapT0;
              if (lt > 20 && !car.pit) {
                car.lastLap = r3(lt);
                if (car.bestLap == null || lt < car.bestLap) car.bestLap = r3(lt);
                if (!fastestLap || lt < fastestLap.time) {
                  fastestLap = { driverId: car.id, time: r3(lt), lap: car.lapsDone };
                  if (car.lapsDone >= 2) pushEvent('fastest', `Fastest lap: ${car.code}`, car.id);
                }
              }
              car.tyreAge = (car.tyreAge || 0) + 1;
              car.curSec = 0;
              car.secT0 = world.raceTime;
              // AI track-limits probability (scaled by kerbs instruction & pace)
              if (activeFlag === 'green') {
                const pStrike = 0.015 * (PACE[car.pace] ? PACE[car.pace].risk : 1) * (car.instr && !car.instr.kerbs ? 0.2 : 1);
                if (rng() < pStrike) {
                  car.strikes = (car.strikes || 0) + 1;
                  if (car.strikes === 3) {
                    pushEvent('flag', `Black and white flag: ${car.code} (track limits)`, car.id);
                    if (car.isTeamPlayer) pushRadio(car.id, 'Track limits warning, three strikes. One more is a penalty.', 'warn');
                  } else if (car.strikes >= 4) {
                    applyPenalty(car, 5, 'Track limits');
                    car.strikes = 2;
                  }
                }
              }
              if (car.lapsDone >= totalLaps && car.finishT == null) {
                car.finishT = world.raceTime;
              } else {
                autoManageCar(car, 0, true);
              }
            }
            car.lapT0 = world.raceTime;
            car.secT0 = world.raceTime;
          }
        }

        // Trigger seeded AI DNF cleanly mid-lap (+ possible SC / VSC / Yellow)
        if (isCareer && mode === 'race' && racing && car.dnfLap && !car.pit && car.lapsDone === car.dnfLap - 1 && car.s > L * 0.35 && car.s < L * 0.72) {
          car.status = 'DNF';
          car.out = true;
          car.hidden = true;
          car.v = 0;
          car.outLap = car.lapsDone;
          car.outT = world.raceTime;
          car.reason = car.dnfReason || 'Mechanical';
          pushEvent('retire', `${car.code} retired: ${car.reason}`, car.id);
          emit('dnf', { driverId: car.id, code: car.code, reason: car.reason, lap: car.lapsDone + 1 });
          if (activeFlag === 'green' && scDeployCool <= 0 && totalLaps - Math.max(1, timing.lap) >= 2) {
            const roll = rng();
            if (car.reason === 'Accident' && roll < 0.45) triggerFlag('sc', `Safety car: ${car.code} stopped on track`);
            else if (roll < 0.72) triggerFlag('vsc', `Virtual safety car: ${car.code} stopped`);
            else triggerFlag('yellow', `Yellow flag: ${car.code} stopped`);
          }
          continue;
        }
        if (!rapierWorld) {
          const hit = ai.collidePlayer(body, car, body.perf.mass + body.fuelKg);
          if (hit > 1) {
            emit('hit', { kind: 'car', strength: hit, x: (body.x + car.x) / 2, y: body.y, z: (body.z + car.z) / 2, other: car.id });
            if (hit > 4) { body.damage = Math.min(1, body.damage + (hit - 4) * 0.012); car.damage = Math.min(1, car.damage + (hit - 4) * 0.012); }
          }
        }
      }
      let pos = 1;
      for (let ci = 0; ci < cars.length; ci++) {
        const car = cars[ci];
        if (car !== body && !car.out && car.dist > body.dist) pos++;
      }
      if (isCareer && mode === 'race' && racing && world.raceTime > 5 && !body.inPit && prevPlayerPos != null && pos < prevPlayerPos) {
        overtakes += (prevPlayerPos - pos);
      }
      prevPlayerPos = pos;
      timing.pos = pos;
    }

    // ---- laps, sectors, delta & player track limits
    if (body.offTrack && !pit.isInPitSafeZone() && body.speed > 12) {
      offT += dt;
      if (offT > 0.35) {
        timing.valid = false;
        if (isCareer && mode === 'race' && racing && strikeCool <= 0 && activeFlag === 'green') {
          strikeCool = 4.5;
          body.strikes = (body.strikes || 0) + 1;
          if (body.strikes === 3) {
            pushEvent('flag', `Black and white flag: ${body.code} (track limits)`, body.id);
            pushRadio(body.id, 'Black and white flag for track limits. One more gives five seconds.', 'warn');
          } else if (body.strikes >= 4) {
            applyPenalty(body, 5, 'Track limits');
            body.strikes = 2;
          }
        }
      }
    } else offT = 0;

    if (lapT0 != null) {
      timing.cur = world.time - lapT0;
      const i = Math.min(nTrace - 1, Math.floor(body.s / TRACE_DS));
      if (moved > 0) { trace[i] = timing.cur; traceD[i] = body.d; }
      timing.delta = bestTrace && bestTrace[i] > 0 ? timing.cur - bestTrace[i] : null;
      const sEnd = sectors[timing.sector];
      if (timing.sector < 2 && s0 < sEnd && body.s >= sEnd) closeSector((sEnd - s0) / Math.max(moved, 1e-6) * dt - dt);
    }
    if (mode === 'trial') updateGhost();
    const skipLapCross = inPracticeGarage || !!practiceExit || (mode === 'practice' && (body.inPitLane || pit.inLane));
    if (!skipLapCross && moved > 0 && body.s < s0 - L / 2) {
      const back = body.s / Math.max(moved, 1e-6) * dt;
      if (lapT0 != null) {
        closeSector(-back);
        const t = world.time - back - lapT0, valid = timing.valid;
        timing.last = t;
        body.lastLap = r3(t);
        body.lapsDone = Math.max(body.lapsDone || 0, timing.lap);
        body.tyreLaps = (body.tyreLaps || 0) + 1;
        const isBest = valid && (timing.best == null || t < timing.best);
        if (isBest) {
          timing.best = t; body.bestLap = r3(t);
          normalizeTrace(trace, traceD, t);
          bestTrace = trace; bestTraceD = traceD;
          trace = new Float32Array(nTrace); traceD = new Float32Array(nTrace);
        }
        if (valid && (!fastestLap || t < fastestLap.time)) {
          fastestLap = { driverId: body.id, time: r3(t), lap: Math.max(1, timing.lap) };
          if (timing.lap >= 2 && mode === 'race') pushEvent('fastest', `Fastest lap: ${body.code}`, body.id);
        }
        // Record qualifying timed lap for player
        if (mode === 'quali' && qualiState && !qualiState.between && !qualiState.done) {
          const pq = qualiState.cars.get(body.id);
          if (pq && !pq.elim) {
            pq.laps++;
            if (valid && (pq.best == null || t < pq.best)) pq.best = r3(t);
          }
        }
        // Record practice timed lap & accrue weekend prep from clean laps driven
        if (mode === 'practice' && practiceState && !practiceState.done) {
          const pq = practiceState.cars.get(body.id);
          if (pq && pq.state !== 'garage') {
            pq.laps++;
            pq.lapsOnTyre = (pq.lapsOnTyre || 0) + 1;
            const compNow = (body.tyres && body.tyres.compound) || body.compound || pq.compound || 'M';
            if (!pq.used.includes(compNow)) pq.used.push(compNow);
            if (valid) {
              pq.cleanLaps++;
              if (pq.best == null || t < pq.best) pq.best = r3(t);
              const isNewComp = !pq.cleanCompounds.has(compNow);
              pq.prep = practicePrepStep(pq.prep, pq.prepYield, {
                programme: pq.programme || 'setup',
                compound: compNow,
                fuelLaps: pq.fuelLaps || 8,
                isNewCompound: isNewComp,
              });
              pq.cleanCompounds.add(compNow);
            } else {
              pushRadio(body.id, 'Lap invalidated for track limits. Keep it clean to gather data.', 'warn');
            }
          }
        }
        emit('lap', { time: t, valid, best: isBest, lap: timing.lap });
      } else if (mode === 'practice' && practiceState) {
        const pq = practiceState.cars.get(body.id);
        if (pq && pq.state === 'out') pq.state = 'flying';
      }
      timing.lap++; body.lap = timing.lap; lapT0 = world.time - back; splitT0 = lapT0; timing.sector = 0; timing.valid = true;
      timing.split[0] = timing.split[1] = timing.split[2] = null;
      body.sectors[0] = body.sectors[1] = body.sectors[2] = null;
      body.secState[0] = body.secState[1] = body.secState[2] = 0;
      trace.fill(0); traceD.fill(0);

      // Activate queued player pit call ('next' or target lap number) when entering that lap
      if (body.box && !pit.requested && !pit.inLane) {
        if (body.box.when === 'next') {
          body.box.when = 'now';
          pit.selectCompound(body.box.compound);
          pit.setRequest(true);
          pit.confirmSelection();
          pushRadio(body.id, `Box this lap for ${compoundWord(body.box.compound)}.`, 'info');
        } else if (typeof body.box.when === 'number' && timing.lap >= body.box.when) {
          body.box.when = 'now';
          pit.selectCompound(body.box.compound);
          pit.setRequest(true);
          pit.confirmSelection();
          pushRadio(body.id, `Box this lap for ${compoundWord(body.box.compound)}.`, 'info');
        }
      }

      if (timing.lap > totalLaps && !timing.finished) {
        body.finishT = Math.max(0, world.raceTime - back);
        finish();
      }
    }

    updateAdvice(dt);
  }

  function closeSector(dtBack) {
    const now = world.time + dtBack, t = now - splitT0, i = timing.sector;
    timing.split[i] = t; splitT0 = now;
    body.sectors[i] = r3(t);
    const best = timing.valid && (timing.bestSplit[i] == null || t < timing.bestSplit[i]);
    if (best) timing.bestSplit[i] = t;
    if (timing.valid && t < bestSectorAll[i]) { bestSectorAll[i] = t; body.secState[i] = 2; }
    else if (best) body.secState[i] = 1;
    else body.secState[i] = 0;
    emit('sector', { index: i, time: t, best });
    timing.sector = Math.min(2, i + 1);
  }

  function finish() {
    timing.finished = true; timing.running = false; world.phase = 'finished'; activeFlag = 'chequered';
    timing.result = standings();
    for (let i = 0; i < cars.length; i++) if (!cars[i].out) cars[i].status = 'FIN';
    pushEvent('finish', 'Chequered flag');
    emit('finish', { pos: timing.pos, result: timing.result });
  }

  function retirePlayer(reason = 'Retired') {
    if (body.out) return;
    body.out = true;
    body.status = 'DNF';
    body.reason = reason;
    body.outLap = Math.max(0, body.lapsDone || Math.max(0, timing.lap - 1));
    body.outT = world.raceTime;
    timing.running = false;
    timing.finished = true;
    world.phase = 'finished';
    pushEvent('retire', `${body.code} retired: ${reason}`, body.id);
    emit('retire', { reason, lap: body.outLap + 1 });
  }

  function restartQualiRun({ compound, activeIds } = {}) {
    pit.onReset();
    if (rapierWorld) rapierWorld.clearDebris();
    const s0 = path.wrap(L - 420);
    const v0 = Math.min(58, (profile.at(s0) || 58) * 0.88);
    if (compound && typeof body.pitStop === 'function') {
      body.pitStop(compound, true);
      body.compound = compound;
      if (!WX.isSlick(compound)) usedRain = true;
      if (!body.used.includes(compound)) body.used.push(compound);
    } else if (compound) {
      body.setCompound(compound);
      body.compound = compound;
      if (!WX.isSlick(compound)) usedRain = true;
      if (!body.used.includes(compound)) body.used.push(compound);
    }
    body.damage = 0;
    body.out = false;
    body.status = 'RUN';
    body.hidden = false;
    body.place(s0, line.at(s0, 'd'), v0);
    body.vy = 0; body.airborne = false; body.offTrack = false; body.inPitLane = false;
    body.dist = s0 - L;
    resetFrameInput(); prevD = body.d; offT = 0;
    lapT0 = null; splitT0 = world.time;
    timing.lap = 0; timing.cur = 0; timing.last = null; timing.best = null; timing.delta = null;
    timing.valid = true; timing.sector = 0; timing.split[0] = timing.split[1] = timing.split[2] = null;
    timing.bestSplit[0] = timing.bestSplit[1] = timing.bestSplit[2] = null;
    timing.finished = false; timing.running = true; world.phase = 'racing';
    bestTrace = null; bestTraceD = null; trace.fill(0); traceD.fill(0); ghost.active = false;
    const activeSet = Array.isArray(activeIds) ? new Set(activeIds) : null;
    let visIdx = 0;
    for (let ci = 0; ci < cars.length; ci++) {
      const car = cars[ci];
      if (car.isPlayer) continue;
      if (activeSet && !activeSet.has(car.id)) {
        car.status = 'GARAGE'; car.hidden = true; car.v = 0;
        continue;
      }
      if (visIdx >= 5 && car !== teammate) {
        car.status = 'GARAGE'; car.hidden = true; car.v = 0;
        continue;
      }
      visIdx++;
      const frac = visIdx / 7;
      const sAi = path.wrap(s0 + Math.max(650, frac * (L - 700)));
      car.status = 'RUN'; car.hidden = false; car.out = false;
      car.s = sAi; car.d = line.at(sAi, 'd'); car.v = Math.min(60, (profile.at(sAi) || 60) * 0.86);
      car.dist = sAi;
      if (compound) car.compound = compound;
      ai.poseCar(car, 0);
    }
    if (rapierWorld) {
      rapierWorld.syncSpatialWindow(body.x, body.z, true);
      rapierWorld.startPlayerResetGhost(0.8);
      if (rapierWorld.onPlayerReset) rapierWorld.onPlayerReset(cars, body);
    }
    syncPrevPoses();
  }

  // ------------------------------------------------------------------ Zero-allocation RaceSnapshot for js/race/ui.js
  const snapCars = cars.map((c, idx) => ({
    driverId: c.id,
    teamId: c.teamId,
    isPlayer: !!c.isTeamPlayer, // true for BOTH player cars (driven + team-mate) so js/race/ui.js highlights both!
    isDriven: !!c.isPlayer,
    pos: idx + 1,
    grid: c.grid || (idx + 1),
    s: c.s || 0,
    d: c.d || 0,
    v: c.v || 0,
    lapsDone: 0,
    lap: 1,
    gap: 0,
    interval: 0,
    lapsDown: 0,
    inPit: false,
    out: false,
    reason: '',
    hidden: false,
    finished: false,
    stops: 0,
    used: c.used || [startCompound],
    plan: c.planStints || [{ compound: startCompound, laps: 1 }],
    stint: 0,
    pace: c.pace || 'balanced',
    energy: c.energy || 'balanced',
    battery: c.battery != null ? c.battery : 0.85,
    fuel: c.fuel != null ? c.fuel : 1,
    om: false,
    auto: !!c.auto,
    damage: 0,
    penalty: 0,
    penTotal: 0,
    strikes: 0,
    bestLap: null,
    lastLap: null,
    sectors: c.sectors || [null, null, null],
    secState: c.secState || [0, 0, 0],
    instr: c.instr || { defend: false, noFight: false, kerbs: true, liftCoast: false },
    tyre: { compound: c.compound || startCompound, age: 0, wear: 0, temp: 0.82 },
    box: null,
    pit: null,
    pitPhase: null,
    advice: c.advice || makeAdvice(),
    q: qualiState
      ? { state: 'garage', best: null, eliminated: false, compound: startCompound, laps: 0, runs: 0, sets: null }
      : practiceState
        ? { state: 'garage', best: null, eliminated: false, compound: startCompound, laps: 0, cleanLaps: 0, runs: 0, sets: null, programme: 'setup', fuelLaps: 8, lapsOnTyre: 0, prep: null, prepStart: null, prepWhy: null }
        : null,
  }));
  const snapCarById = new Map(snapCars.map(sc => [sc.driverId, sc]));
  const snapOrder = cars.slice(); // reused scratch sort array
  const snapWeather = { rain: weather.rain, wetness: weather.wet, line: weather.line, trend: weather.trend, declaredWet, forecast: wxModel ? wxModel.forecast : [] };
  const snapSession = qualiState ? {
    segment: qualiState.specs[0].name, index: 0, clock: qualiState.clock, length: qualiState.length,
    advance: qualiState.specs[0].advance, between: false, compound: qualiState.specs[0].mandatoryCompound || qualiState.specs[0].compound,
  } : practiceState ? {
    segment: 'Practice', index: 0, clock: practiceState.clock, length: practiceState.length,
    advance: 0, between: false, compound: null,
  } : null;
  const snapObj = {
    t: 0,
    phase: 'grid',
    waiting: waitingForStart,
    lights: null,
    flag: 'green',
    lap: 1,
    totalLaps: Number.isFinite(totalLaps) ? totalLaps : 0,
    order: 'free',
    sc: null,
    weather: snapWeather,
    cars: snapCars,
    events: raceEvents,
    radio: radioLog,
    fastest: null,
    session: snapSession,
    drivenDriverId: body.id,
  };

  function snapshot() {
    // 1. Sort cars by live race order (or qualifying / practice best time) without allocating a new array
    if (mode === 'quali' && qualiState) {
      snapOrder.sort((a, b) => {
        const qa = qualiState.cars.get(a.id), qb = qualiState.cars.get(b.id);
        const ea = qa && qa.elim ? 1 : 0, eb = qb && qb.elim ? 1 : 0;
        if (ea !== eb) return ea - eb;
        const ta = qa && qa.best != null ? qa.best : 1e9;
        const tb = qb && qb.best != null ? qb.best : 1e9;
        if (ta !== tb) return ta - tb;
        return (a.grid || 0) - (b.grid || 0);
      });
    } else if (mode === 'practice' && practiceState) {
      snapOrder.sort((a, b) => {
        const pa = practiceState.cars.get(a.id), pb = practiceState.cars.get(b.id);
        const ta = pa && pa.best != null ? pa.best : 1e9;
        const tb = pb && pb.best != null ? pb.best : 1e9;
        if (ta !== tb) return ta - tb;
        return (a.grid || 0) - (b.grid || 0);
      });
    } else {
      snapOrder.sort((a, b) => (a.out ? 1 : 0) - (b.out ? 1 : 0) || b.dist - a.dist);
    }

    const avgV = Math.max(25, L / Math.max(40, info.lap || 85));
    const lead = snapOrder[0];
    const leadQBest = (mode === 'quali' && qualiState && lead)
      ? (qualiState.cars.get(lead.id) || {}).best
      : (mode === 'practice' && practiceState && lead)
        ? (practiceState.cars.get(lead.id) || {}).best
        : null;

    for (let i = 0; i < snapOrder.length; i++) {
      const c = snapOrder[i];
      const sc = snapCarById.get(c.id);
      snapCars[i] = sc; // keep snapObj.cars ordered P1..PN in place!
      const prev = i > 0 ? snapOrder[i - 1] : null;
      sc.pos = i + 1;
      sc.s = c.s || 0;
      sc.d = c.d || 0;
      sc.v = c.isPlayer ? (c.speed || 0) : (c.v || 0);
      sc.lapsDone = c.isPlayer ? Math.max(c.lapsDone || 0, Math.max(0, timing.lap - 1)) : (c.lapsDone || 0);
      sc.lap = Math.max(1, sc.lapsDone + 1);
      sc.inPit = !!c.inPit;
      sc.pitPhase = c.isPlayer ? (pit.active ? pit.phase : null) : (c.pit ? c.pit.phase : null);
      sc.out = !!c.out;
      sc.reason = c.reason || '';
      sc.hidden = !!c.hidden;
      sc.finished = c.finishT != null || world.phase === 'finished';
      sc.stops = c.stops || 0;
      sc.used = c.used;
      sc.plan = c.planStints;
      sc.stint = c.stint || 0;
      sc.pace = c.pace || 'balanced';
      sc.energy = c.energy || 'balanced';
      sc.battery = c.isPlayer ? (c.ers != null ? c.ers : c.battery) : (c.battery != null ? c.battery : 0.85);
      sc.fuel = c.fuel != null ? c.fuel : 1;
      sc.om = c.isPlayer ? !!(c.overtakeActive || c.energy === 'overtake') : !!c.otArmed;
      sc.auto = !!c.auto;
      sc.damage = c.damage || 0;
      sc.penalty = c.penalty || 0;
      sc.penTotal = c.penTotal || 0;
      sc.strikes = c.strikes || 0;
      sc.bestLap = c.isPlayer ? (timing.best != null ? r3(timing.best) : c.bestLap) : c.bestLap;
      sc.lastLap = c.isPlayer ? (timing.last != null ? r3(timing.last) : c.lastLap) : c.lastLap;

      // Sync player box indicator with physical pit controller
      if (c.isPlayer && pit.requested && !c.box) {
        c.box = { compound: pit.selected || startCompound, when: 'now', manual: true };
      } else if (c.isPlayer && !pit.requested && !pit.inLane && c.box && c.box.when === 'now') {
        c.box = null;
      }
      sc.box = c.box;

      // Tyre state
      if (c.isPlayer) {
        sc.tyre.compound = (c.tyres && c.tyres.compound) || c.compound || startCompound;
        sc.tyre.age = c.tyreLaps || 0;
        sc.tyre.wear = c.tyreWear || 0;
        sc.tyre.temp = c.tyreTemp != null ? clamp((c.tyreTemp - 30) / 95, 0.1, 1.2) : 0.8;
      } else {
        const ts = SIM.tyreState(c.compound || 'M', c.tyreEff || c.tyreAge || 0, { circuit: info, wearScale, entry: { wearK: c.wearK || 1 } });
        sc.tyre.compound = c.compound || startCompound;
        sc.tyre.age = c.tyreAge || 0;
        sc.tyre.wear = ts.wear || 0;
        sc.tyre.temp = c.tyreTemp != null ? c.tyreTemp : 0.82;
      }

      // Gaps & intervals
      if (mode === 'quali' && qualiState) {
        const qc = qualiState.cars.get(c.id);
        if (qc && sc.q) {
          sc.q.state = qc.state;
          sc.q.best = qc.best;
          sc.q.eliminated = qc.elim;
          sc.q.compound = qc.compound;
          sc.q.laps = qc.laps;
          sc.q.runs = qc.runs;
          sc.q.sets = qc.sets;
        }
        sc.gap = (qc && qc.best != null && leadQBest != null && i > 0) ? r3(qc.best - leadQBest) : 0;
        sc.interval = sc.gap;
        sc.lapsDown = 0;
      } else if (mode === 'practice' && practiceState) {
        const pc = practiceState.cars.get(c.id);
        if (pc && sc.q) {
          sc.q.state = pc.state;
          sc.q.best = pc.best;
          sc.q.eliminated = false;
          sc.q.compound = pc.compound;
          sc.q.laps = pc.laps;
          sc.q.cleanLaps = pc.cleanLaps;
          sc.q.runs = pc.runs;
          sc.q.sets = pc.sets;
          sc.q.programme = pc.programme;
          sc.q.fuelLaps = pc.fuelLaps;
          sc.q.lapsOnTyre = pc.lapsOnTyre;
          sc.q.prep = pc.prep;
          sc.q.prepStart = pc.prepStart;
          sc.q.prepWhy = pc.prepWhy;
        }
        sc.gap = (pc && pc.best != null && leadQBest != null && i > 0) ? r3(pc.best - leadQBest) : 0;
        sc.interval = sc.gap;
        sc.lapsDown = 0;
      } else {
        const dLead = lead ? Math.max(0, lead.dist - c.dist) : 0;
        const dPrev = prev ? Math.max(0, prev.dist - c.dist) : 0;
        sc.lapsDown = i === 0 || c.out ? 0 : Math.floor(dLead / Math.max(1, L));
        sc.gap = i === 0 || c.out ? 0 : r3(dLead / avgV);
        sc.interval = i === 0 || c.out ? 0 : r3(dPrev / avgV);
      }
    }

    snapWeather.rain = weather.rain;
    snapWeather.wetness = weather.wet;
    snapWeather.line = weather.line;
    snapWeather.trend = weather.trend;
    snapWeather.declaredWet = declaredWet;
    snapWeather.forecast = wxModel ? wxModel.forecast : snapWeather.forecast;

    if (snapSession && qualiState) {
      const spec = qualiState.specs[qualiState.segIndex];
      snapSession.segment = spec.name;
      snapSession.index = qualiState.segIndex;
      snapSession.clock = qualiState.clock;
      snapSession.length = qualiState.length;
      snapSession.advance = spec.advance;
      snapSession.between = qualiState.between;
      snapSession.compound = spec.mandatoryCompound || spec.compound;
    } else if (snapSession && practiceState) {
      snapSession.segment = 'Practice';
      snapSession.index = 0;
      snapSession.clock = practiceState.clock;
      snapSession.length = practiceState.length;
      snapSession.advance = 0;
      snapSession.between = false;
      snapSession.compound = null;
    }

    const leadLap = lead ? Math.max(1, (lead.isPlayer ? Math.max(1, timing.lap) : (lead.lapsDone || 0) + 1)) : 1;
    snapObj.t = world.raceTime;
    snapObj.phase = world.phase === 'lights' ? 'grid' : world.phase;
    snapObj.waiting = waitingForStart;
    snapObj.lights = world.phase === 'lights' ? world.lights : null;
    snapObj.flag = activeFlag;
    snapObj.lap = Number.isFinite(totalLaps) ? Math.min(totalLaps, leadLap) : leadLap;
    snapObj.order = teamOrder;
    snapObj.teamOrder = teamOrder;
    snapObj.sc = scState.out ? scState : null;
    snapObj.fastest = fastestLap;
    return snapObj;
  }

  function getQualiBridgeState() {
    if (!qualiState) return null;
    const playerLaps = {};
    const playerTyres = {};
    const activeIds = [];
    for (const c of cars) {
      const qs = qualiState.cars.get(c.id);
      if (!qs) continue;
      if (!qs.elim) activeIds.push(c.id);
      if (c.isTeamPlayer) {
        playerLaps[c.id] = qs.laps || 0;
        playerTyres[c.id] = Array.isArray(c.used) && c.used.length ? c.used.slice() : [qs.compound || startCompound];
      }
    }
    const pq = qualiState.cars.get(body.id);
    return {
      segments: qualiState.completedSegments.map((seg) => ({
        name: seg.name,
        key: seg.key,
        times: seg.times.map((t) => ({ driverId: t.driverId, time: t.time })),
        eliminated: seg.eliminated.slice(),
      })),
      activeIds,
      currentPlayerBest: pq ? pq.best : null,
      playerDriverId: body.id,
      playerLaps,
      playerTyres,
      usedRain,
      usedSlick: everDry,
      weatherSummary: weather.summary || '',
      events: allRaceEvents.map((e) => ({ ...e })),
    };
  }

  function getPracticeBridgeState() {
    if (!practiceState) return null;
    const carsList = [];
    for (const c of cars) {
      const pc = practiceState.cars.get(c.id);
      if (!pc) continue;
      carsList.push({
        driverId: c.id,
        teamId: c.teamId,
        best: pc.best,
        laps: pc.laps,
        cleanLaps: pc.cleanLaps || 0,
        runs: pc.runs || 0,
        compound: pc.compound,
        programme: pc.programme || 'setup',
        fuelLaps: pc.fuelLaps || 8,
        used: Array.isArray(pc.used) ? pc.used.slice() : [pc.compound],
        sets: pc.sets ? { ...pc.sets } : null,
        prep: pc.prep ? { ...pc.prep } : null,
        prepStart: pc.prepStart ? { ...pc.prepStart } : null,
        prepYield: pc.prepYield ? { ...pc.prepYield } : null,
        state: pc.state,
      });
    }
    return {
      cars: carsList,
      clock: practiceState.clock,
      length: practiceState.length,
      done: !!practiceState.done,
      playerDriverId: body.id,
      declaredWet,
      usedRain,
      everDry,
      weatherSummary: weather.summary || '',
      events: allRaceEvents.map((e) => ({ ...e })),
    };
  }

  function exportBestTrace() {
    if (!bestTrace || !bestTrace.length) return null;
    const stepSamples = 5; // 25 m intervals (compact for device storage)
    const out = [];
    for (let i = 0; i < bestTrace.length; i += stepSamples) {
      out.push(Math.round((bestTrace[i] || 0) * 1000));
    }
    return out;
  }

  function exportBestTraceD() {
    if (!bestTraceD || !bestTraceD.length) return null;
    const stepSamples = 5; // 25 m intervals in decimetres
    const out = [];
    for (let i = 0; i < bestTraceD.length; i += stepSamples) {
      out.push(Math.round((bestTraceD[i] || 0) * 10));
    }
    return out;
  }

  function getCareerSnapshot() {
    return {
      totalLaps: Number.isFinite(totalLaps) ? totalLaps : 0,
      trackLength: L,
      raceTime: world.raceTime,
      declaredWet,
      usedRain,
      everDry,
      weatherSummary: weather.summary || '',
      playerDriverId: body.id,
      fastestLap: fastestLap ? { ...fastestLap } : null,
      events: allRaceEvents.map(e => ({ ...e })),
      stops: stopsLog.map(s => ({ ...s })),
      overtakes,
      safetyCars,
      flag: activeFlag,
      teamOrder,
      cars: cars.map(c => ({
        driverId: c.id,
        teamId: c.teamId,
        grid: c.grid || 1,
        lapsDone: c.isPlayer ? Math.max(c.lapsDone || 0, Math.max(0, timing.lap - 1)) : (c.lapsDone || 0),
        dist: c.dist || 0,
        s: c.s || 0,
        d: c.d || 0,
        v: c.isPlayer ? (c.speed || 0) : (c.v || 0),
        finishT: c.finishT != null ? c.finishT : null,
        bestLap: c.isPlayer ? (timing.best != null ? r3(timing.best) : c.bestLap) : c.bestLap,
        lastLap: c.isPlayer ? (timing.last != null ? r3(timing.last) : c.lastLap) : c.lastLap,
        stops: c.stops || 0,
        used: Array.isArray(c.used) && c.used.length ? c.used.slice() : [c.compound || startCompound],
        compound: c.isPlayer ? ((c.tyres && c.tyres.compound) || c.compound || startCompound) : (c.compound || startCompound),
        wear: c.isPlayer ? (c.tyreWear || 0) : SIM.tyreState(c.compound || 'M', c.tyreEff || c.tyreAge || 0, { circuit: info, wearScale, entry: { wearK: c.wearK || 1 } }).wear,
        tyreAge: c.isPlayer ? (c.tyreLaps || 0) : (c.tyreAge || 0),
        tyreEff: c.tyreEff || 0,
        damage: c.damage || 0,
        out: !!c.out,
        outLap: c.outLap || 0,
        outT: c.outT || 0,
        reason: c.reason || '',
        penalty: c.penalty || 0,
        penTotal: c.penTotal || 0,
        strikes: c.strikes || 0,
        pace: c.pace || 'balanced',
        energy: c.energy || 'balanced',
        battery: c.isPlayer ? (c.ers != null ? c.ers : c.battery) : (c.battery != null ? c.battery : 0.85),
        fuel: c.fuel != null ? c.fuel : 1,
        auto: !!c.auto,
        instr: c.instr ? { ...c.instr } : { defend: false, noFight: false, kerbs: true, liftCoast: false },
        box: c.box ? { ...c.box } : null,
        plan: c.plan || null,
        planStints: c.planStints ? c.planStints.map(s => ({ ...s })) : null,
        stint: c.stint || 0,
        stintStart: c.stintStart || 0,
        inPit: !!c.inPit,
      })),
    };
  }

  function standings() {
    return cars.slice()
      .sort((a, b) => (a.out ? 1 : 0) - (b.out ? 1 : 0) || b.dist - a.dist)
      .map((c, i) => ({ pos: i + 1, id: c.id, code: c.code, teamId: c.teamId, isPlayer: !!c.isPlayer, gap: i === 0 ? 0 : null, dist: c.dist, out: !!c.out, inPit: !!c.inPit }));
  }

  /** Puts the car cleanly back on the road, upright, aligned with the track, at rest, clear of all walls & rivals. */
  function resetPlayer() {
    if (mode === 'practice' && practiceState) {
      const pq = practiceState.cars.get(body.id);
      if ((pq && pq.state === 'garage') || practiceExit) {
        parkPlayerInGarage({ silent: true });
        return;
      }
    }
    pit.onReset();
    if (rapierWorld) rapierWorld.clearDebris();
    const d0 = body.dist;
    const baseS = Number.isFinite(body.s) ? path.wrap(body.s) : 0;
    const clearAt = (s, d) => {
      let ahead = 1e9;
      for (const o of cars) {
        if (o === body || (o.status !== 'RUN' && o.status !== 'FIN')) continue;
        if (o.pit && !o.pit.onTrack) continue;
        const gap = path.delta(s, o.s), ad = Math.abs(o.d - d);
        if (Math.abs(gap) < 10.5 && ad < 3.1) return -1;
        if (gap < 0 && -gap < 16 + (o.v || 0) * 0.50 && ad < 2.8) return -1;
        if (gap > 0 && gap < 14 && ad < 2.6) return -1;
        if (gap > 0 && ad < 2.4 && gap < ahead) ahead = gap;
      }
      return ahead;
    };
    const safeRange = (s) => {
      const e = path.edge(s);
      const barL = (e.pitWallD != null && e.pitWallD > 0) ? e.pitWallD : e.wallL;
      const barR = (e.pitWallD != null && e.pitWallD < 0) ? -e.pitWallD : e.wallR;
      const wallLimL = Math.max(0.2, barL - 1.35);
      const wallLimR = Math.max(0.2, barR - 1.35);
      const limL = Math.max(0.2, Math.min((e.halfW || 6) - 1.3, wallLimL));
      const limR = Math.max(0.2, Math.min((e.halfW || 6) - 1.3, wallLimR));
      return { limL, limR, wallLimL, wallLimR };
    };
    let back = 8;
    const sr0 = safeRange(path.wrap(baseS - 8));
    let d = clamp(line.at(path.wrap(baseS - 8), 'd'), -sr0.wallLimR, sr0.wallLimL);
    let ahead = -1;
    search: for (const b of [8, 20, 35, 55, 80, 110, 150, 210, 290]) {
      const s = path.wrap(baseS - b), dl = line.at(s, 'd');
      const sr = safeRange(s);
      for (const off of [0, 3.2, -3.2, 5.5, -5.5]) {
        const dd = off ? clamp(dl + off, -sr.limR, sr.limL) : clamp(dl, -sr.wallLimR, sr.wallLimL);
        const a = clearAt(s, dd);
        if (a > 30) { back = b; d = dd; ahead = a; break search; }
        if (a > ahead) { back = b; d = dd; ahead = a; }
      }
    }
    const s = path.wrap(baseS - back);
    body.place(s, d, 0, 0);
    body.vy = 0; body.airborne = false; body.offTrack = false; body.inPitLane = false;
    resetFrameInput();
    if (rapierWorld) {
      rapierWorld.syncSpatialWindow(body.x, body.z, true);
      rapierWorld.startPlayerResetGhost(0.8);
      if (rapierWorld.onPlayerReset) rapierWorld.onPlayerReset(cars, body);
      body.resetGhost = true;
    }
    body.dist = d0 - back; prevD = body.d; offT = 0; body.offTrack = false; timing.valid = false; body.status = 'RUN';
    syncPrevPoses();
    emit('reset', {});
  }

  // A driver that follows the racing line: the tests, an attract lap and the steering assist read it.
  const pilot = AI.createAutopilot({ path, line, profile, perf: playerPerf });
  function autoControls(speedF = 0.985) {
    const c = body.tyres.compound;
    const wEff = Math.max(weather.line, weather.wet * 0.85);
    let muRel = wetGrip(c, wEff) * (BASE[c] || 1);
    if (wEff > 0.55 && (c === 'I' || c === 'W')) muRel *= 1 - 0.06 * (wEff - 0.55);
    if (body.damage > 0) muRel *= Math.max(0.55, 1 - 0.24 * body.damage);

    let minD = -1e9, maxD = 1e9, vTraffic = null;
    if (wEff > 0.25) {
      const sWet = body.s + clamp(6 + body.speed * 0.22, 6, 24);
      const eWet = path.edge(sWet);
      const wBuf = 1.25 + 0.50 * clamp(wEff, 0, 1);
      const wBarL = (eWet.pitWallD != null && eWet.pitWallD > 0) ? eWet.pitWallD : eWet.wallL;
      const wBarR = (eWet.pitWallD != null && eWet.pitWallD < 0) ? -eWet.pitWallD : eWet.wallR;
      minD = -Math.max(0.5, wBarR - wBuf);
      maxD = Math.max(0.5, wBarL - wBuf);
    }
    if (cars.length > 1) {
      const eHere = path.edge(body.s);
      const barL = (eHere.pitWallD != null && eHere.pitWallD > 0) ? eHere.pitWallD : eHere.wallL;
      const barR = (eHere.pitWallD != null && eHere.pitWallD < 0) ? -eHere.pitWallD : eHere.wallR;
      minD = Math.max(minD, -Math.max(0.5, Math.min(eHere.halfW - 0.9, barR - 1.25)));
      maxD = Math.min(maxD, Math.max(0.5, Math.min(eHere.halfW - 0.9, barL - 1.25)));
      const early = world.raceTime < 30;
      const dTarget = line.at(body.s + clamp(6 + body.speed * 0.2, 6, 20), 'd');
      for (let oi = 0; oi < cars.length; oi++) {
        const o = cars[oi];
        if (o === body || (o.status !== 'RUN' && o.status !== 'FIN')) continue;
        if (o.pit && !o.pit.onTrack) continue;
        const dsg = path.delta(body.s, o.s);
        if (dsg < -(CAR.length * 2.4 + 2.5) || dsg > 85) continue;
        const dd = o.d - body.d;
        let physDsg = dsg;
        const absDsg = Math.abs(dsg);
        if (absDsg < 28 && Number.isFinite(o.x) && Number.isFinite(body.x)) {
          const dxW = o.x - body.x, dzW = o.z - body.z;
          const longW = Math.sqrt(Math.max(0, dxW * dxW + dzW * dzW - dd * dd));
          const physAbs = Math.min(absDsg, Math.max(absDsg * 0.40, longW));
          physDsg = dsg >= 0 ? physAbs : -physAbs;
        }
        if (physDsg > -(CAR.length + 1.4) && physDsg < CAR.length + 2.4) {
          if (dd > 0) maxD = Math.min(maxD, o.d - (CAR.width + 0.55));
          else minD = Math.max(minD, o.d + (CAR.width + 0.55));
        }
        if (dsg > 0) {
          const gap = physDsg - CAR.length;
          const adNow = Math.abs(dd);
          const adLineO = Math.abs(o.d - line.at(o.s, 'd'));
          const adTgt = Math.min(Math.abs(o.d - dTarget), adLineO);
          const corridor = early ? 2.45 : 2.15;
          if ((adNow < corridor || (gap < 48 && adTgt < 2.15)) && gap > -1.5) {
            const minRoom = (early ? 4.2 : 2.8) + (early ? 0.16 : 0.11) * body.speed;
            const dec = 16 * Math.min(1, muRel);
            const room = gap - minRoom;
            const va = room > 0 ? Math.sqrt(o.v * o.v + 2 * dec * room) : Math.max(0, o.v + room * 2.4);
            if (vTraffic == null || va < vTraffic) vTraffic = va;
          }
        }
      }
      if (minD > maxD) { const mid = (minD + maxD) * 0.5; minD = maxD = mid; }
    }

    const scCap = activeFlag === 'sc' ? SC_DELTA : activeFlag === 'vsc' ? VSC_RATE : 1;
    const a = pilot.drive(body, speedF * scCap * Math.sqrt(Math.max(0.18, muRel)), minD, maxD);
    const lim = body.steerLimit(body.speed, body.assists.steering);
    const vF = followSpeed();
    let vPit = null;
    if (pit && pit.requested && !pit.active && path.pit && path.pit.zoneLen > 0) {
      const toEntry = path.delta(body.s, path.pit.entryS);
      if (toEntry >= -25 && toEntry < 340) {
        const limitV = Math.max(12, (pit.limit || path.pit.limit || (80 / 3.6)) - 1.2);
        const decPit = 16 * clamp(muRel, 0.35, 1.0);
        const room = toEntry - 24;
        vPit = room > 0 ? Math.sqrt(limitV * limitV + 2 * decPit * room) : limitV;
      }
    }
    let vCap = vTraffic != null && vF != null ? Math.min(vTraffic, vF) : (vTraffic != null ? vTraffic : vF);
    if (vPit != null) vCap = vCap != null ? Math.min(vCap, vPit) : vPit;
    if (vCap != null && body.speed > vCap) {
      a.throttle = 0;
      a.brake = Math.max(a.brake, clamp((body.speed - vCap) / 2.4, 0.18, 1));
    }
    const brakingForPit = vPit != null && body.speed > vPit - 4;
    return { steer: clamp(a.steerAngle / Math.max(lim, 1e-3), -1, 1), throttle: a.throttle, brake: a.brake, overtake: !brakingForPit && body.energy !== 'harvest' };
  }

  // What the High driving aids read: the line's steering angle and the speed the corner ahead allows, at a pace a
  // little inside the limit so the aid leaves margin instead of driving the car for the player.
  const assistOut = { steerAngle: 0, vTarget: 1e9, brakeCap: 1 };
  function assistLine() {
    const c = body.tyres.compound;
    const wEff = Math.max(weather.line, weather.wet * 0.85);
    let muRel = wetGrip(c, wEff) * (BASE[c] || 1);
    if (body.damage > 0) muRel *= Math.max(0.55, 1 - 0.24 * body.damage);
    const scCap = activeFlag === 'sc' ? SC_DELTA : activeFlag === 'vsc' ? VSC_RATE : 1;
    const a = pilot.drive(body, 0.91 * scCap * Math.sqrt(Math.max(0.18, muRel)));
    assistOut.steerAngle = a.steerAngle;
    assistOut.vTarget = a.vTarget;
    // no more brake than the pilot itself would use here (it eases off while the car is loaded up sideways)
    assistOut.brakeCap = a.brake > 0 ? Math.max(0.25, a.brake) : 1;
    return assistOut;
  }

  function drain() { const e = events.slice(); events.length = 0; return e; }

  if (mode === 'trial' || mode === 'quali' || mode === 'practice') { timing.running = true; }
  if (mode === 'practice') { parkPlayerInGarage({ silent: true }); }
  syncPrevPoses();
  return world;
}
