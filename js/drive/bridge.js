// Pure career <-> drive session bridge (no DOM, no Three.js; runs in Node and the browser).
// Maps manager SessionConfig -> drive createWorld options, converts finished/aborted drive
// snapshots -> manager SessionResult, and simulates remainders for mid-session handoff or DNF.
import * as SIM from '../sim.js';
import * as STRAT from '../strategy.js';
import * as WX from '../race/weather.js';
import { PROGRAMMES, practiceStart, practiceExpect } from '../race/weekend.js';

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const lerp = (a, b, t) => a + (b - a) * t;
const r3 = (x) => Math.round(x * 1000) / 1000;
const r4 = (x) => Math.round(x * 10000) / 10000;

export const PRACTICE_DURATION = 600;   // 10:00 real-time driving (1:6 scale of 60-minute watched practice)
export const PRACTICE_NEW_SETS = { S: 2, M: 2, H: 1, I: 2, W: 2 };
export const DRIVEN_PREP_SCALE = 2.6;   // ~6 clean driven laps mirror ~18 simulated laps across a 60-minute practice

const PREP_KEYS = ['setup', 'knowledge', 'tyreData'];
const DRIVABLE_TYPES = new Set(['race', 'sprint', 'quali', 'sprintQuali', 'practice']);

/**
 * Apply one clean driven practice lap to a car's weekend preparation bars (setup, knowledge, tyreData).
 * Mirrors js/race/timed.js diminishing accrual scaled for a 10-minute driven session, factoring in
 * programme choice, fuel load, wet/dry tyre class, and new-compound coverage.
 */
export function practicePrepStep(prep, staffYield, {
  programme = 'setup',
  compound = 'M',
  fuelLaps = 8,
  isNewCompound = false,
  scale = DRIVEN_PREP_SCALE,
} = {}) {
  const pr = PROGRAMMES[programme] || PROGRAMMES.setup;
  const wetMul = WX.isSlick(compound) ? 1 : 0.5;
  const y = staffYield || {};
  const next = {
    setup: clamp(Number(prep && prep.setup) || 0, 0, 1),
    knowledge: clamp(Number(prep && prep.knowledge) || 0, 0, 1),
    tyreData: clamp(Number(prep && prep.tyreData) || 0, 0, 1),
  };
  const fuel = Math.max(1, Number(fuelLaps) || 8);
  const baseAdd = {
    setup: (pr.yield && pr.yield.setup) || 0,
    knowledge: Math.max((pr.yield && pr.yield.knowledge) || 0, 0.008),
    tyreData: Math.max((pr.yield && pr.yield.tyreData) || 0, 0.005),
  };
  if (fuel <= 4) baseAdd.knowledge += 0.010;
  else if (fuel >= 12) baseAdd.tyreData += 0.012;
  else baseAdd.setup += 0.008;

  for (const k of PREP_KEYS) {
    const v = next[k];
    const mult = Number.isFinite(y[k]) ? y[k] : 1;
    let delta = baseAdd[k] * scale * wetMul * mult * clamp(1.25 - v, 0.2, 1);
    if (k === 'tyreData' && isNewCompound) delta += 0.035 * wetMul * mult * clamp(1.25 - v, 0.2, 1);
    next[k] = r4(clamp(v + delta, 0, 1));
  }
  return next;
}

export function canDriveSessionType(type) {
  return DRIVABLE_TYPES.has(type);
}

/**
 * Resolve the player driver ID for a driven session.
 * Prefers explicit driverId if in entries, then first playerDrivers seat, then first entry.
 */
export function resolveDriverId(config, driverId) {
  const entries = (config && Array.isArray(config.entries)) ? config.entries : [];
  if (driverId && entries.some(e => e.driverId === driverId)) return driverId;
  const own = (config && Array.isArray(config.playerDrivers)) ? config.playerDrivers : [];
  for (const id of own) if (entries.some(e => e.driverId === id)) return id;
  return entries[0] ? entries[0].driverId : null;
}

/**
 * Resolve starting grid order (array of driverIds) covering every entry once.
 */
export function resolveGrid(config) {
  const entries = (config && Array.isArray(config.entries)) ? config.entries : [];
  const byId = new Map(entries.map(e => [e.driverId, e]));
  const out = [];
  const seen = new Set();
  if (Array.isArray(config && config.grid)) {
    for (const item of config.grid) {
      const id = typeof item === 'string' ? item : item && item.driverId;
      if (id && byId.has(id) && !seen.has(id)) { seen.add(id); out.push(id); }
    }
  }
  const rest = entries.slice().sort((a, b) => (a.paceQ || 0) - (b.paceQ || 0));
  for (const e of rest) {
    if (!seen.has(e.driverId)) { seen.add(e.driverId); out.push(e.driverId); }
  }
  return out;
}

/**
 * Normalize a stint plan [{ compound, laps }] into { stints, seq, stops, label, source }.
 */
export function normalizePlan(stints, totalLaps, label = 'Team plan', source = 'team') {
  const N = Math.max(1, totalLaps | 0);
  const clean = [];
  if (Array.isArray(stints)) {
    for (const s of stints) {
      if (!s || !s.compound) continue;
      const l = Math.max(1, Math.round(s.laps || 1));
      clean.push({ compound: s.compound, laps: l });
    }
  }
  if (!clean.length) return { stints: [{ compound: 'M', laps: N }], seq: ['M'], stops: [], label, source };
  let sum = clean.reduce((a, s) => a + s.laps, 0);
  if (sum !== N) {
    clean[clean.length - 1].laps = Math.max(1, clean[clean.length - 1].laps + (N - sum));
    while (clean.length > 1 && clean.reduce((a, s) => a + s.laps, 0) > N) {
      const last = clean[clean.length - 1];
      if (last.laps > 1) last.laps--;
      else clean.pop();
    }
  }
  const seq = clean.map(s => s.compound);
  const stops = [];
  let acc = 0;
  for (let i = 0; i < clean.length - 1; i++) {
    acc += clean[i].laps;
    if (acc < N) stops.push(acc);
  }
  return { stints: clean, seq, stops, label, source };
}

/**
 * Build recommended and planned race strategy guidance for the player car.
 */
export function resolvePlayerStrategy(config, playerDriverId, initialLineWet = 0) {
  const info = SIM.circuitInfo(config.circuitId);
  const isQuali = config.type === 'quali' || config.type === 'sprintQuali';
  const isSprint = config.type === 'sprint' || config.type === 'sprintQuali';
  if (isQuali) {
    const startWet = WX.bestClass(initialLineWet);
    const defaultComp = startWet === 'slick' ? (isSprint ? 'M' : 'S') : startWet;
    return {
      stints: [{ compound: defaultComp, laps: 1 }],
      seq: [defaultComp],
      stops: [],
      label: isSprint ? 'Sprint qualifying' : 'Qualifying',
      why: isSprint && startWet === 'slick' ? 'Medium tyres are mandatory in SQ1 and SQ2, Soft in SQ3.' : 'Set your fastest clean flying lap to advance.',
      twoCompoundRequired: false,
      source: 'quali',
    };
  }
  const N = Math.max(1, Math.round(config.laps || SIM.raceLaps(info, 'medium', { sprint: isSprint })));
  const entry = (config.entries || []).find(e => e.driverId === playerDriverId) || { wearK: 1 };
  const saved = config.plans && config.plans[playerDriverId];
  const wetCls = WX.bestClass(initialLineWet);

  if (Array.isArray(saved) && saved.length) {
    const p = normalizePlan(saved, N, 'Planned strategy', 'saved');
    return {
      ...p,
      why: p.stops.length ? `Planned stop on lap ${p.stops.join(', ')}.` : 'No scheduled pit stop.',
      twoCompoundRequired: !isSprint && wetCls === 'slick',
    };
  }

  if (wetCls !== 'slick') {
    const stints = [{ compound: wetCls, laps: N }];
    return {
      ...normalizePlan(stints, N, wetCls === 'W' ? 'Wet track plan' : 'Intermediate plan', 'weather'),
      why: wetCls === 'W' ? 'Heavy standing water at lights out. Start on full Wets.' : 'Damp circuit at lights out. Start on Intermediates.',
      twoCompoundRequired: false,
    };
  }

  const strat = STRAT.buildRaceStrategy(info, N, { sprint: isSprint, wearK: entry.wearK || 1 });
  const rec = STRAT.optionById(strat, strat.recommended) || strat.options[0];
  if (rec && rec.stints && rec.stints.length) {
    const p = normalizePlan(rec.stints, N, rec.name || 'Recommended', 'recommended');
    return {
      ...p,
      why: rec.plan || rec.why || '',
      twoCompoundRequired: !isSprint && !rec.noStop,
    };
  }
  const fallback = isSprint || N < 2 ? [{ compound: 'M', laps: N }] : [{ compound: 'M', laps: Math.max(1, Math.round(N * 0.45)) }, { compound: 'H', laps: Math.max(1, N - Math.round(N * 0.45)) }];
  return {
    ...normalizePlan(fallback, N, 'Standard plan', 'fallback'),
    why: '',
    twoCompoundRequired: !isSprint && N >= 2,
  };
}

/**
 * Compute player physics perf multipliers from the manager's car ratings, track fit, and practice prep.
 * Kept tightly bounded so every team's car feels genuinely distinct without breaking physics stability.
 */
export function computePlayerPerfScale(config, playerEntry) {
  const info = SIM.circuitInfo(config.circuitId);
  const drv = config.drivers && config.drivers[playerEntry.driverId];
  const drvPace = (drv && drv.rating && (drv.rating.pace ?? drv.rating.overall)) ?? 85;
  const fit = SIM.fitK(info, playerEntry);
  const prep = (config.prep && config.prep[playerEntry.driverId]) || {};
  const setup = prep.setup != null ? clamp(prep.setup, 0, 1) : 0.5;
  const knowledge = prep.knowledge != null ? clamp(prep.knowledge, 0, 1) : 0.5;
  const tyreData = prep.tyreData != null ? clamp(prep.tyreData, 0, 1) : 0.5;
  const prepTyreMul = r4(clamp(1 - (tyreData - 0.5) * 0.08, 0.94, 1.06));
  const reliability = r4(clamp(playerEntry.reliability != null ? playerEntry.reliability : 0.85, 0.30, 1.0));
  const pitSkill = r4(clamp(playerEntry.pit != null ? playerEntry.pit : 0.60, 0.15, 1.0));
  // Matches js/race/model.js stationary stop target (2.05s elite .. 3.33s backmarker).
  const pitStopSec = r3(2.05 + (1 - pitSkill) * 1.5);

  const meta = config.carMeta && config.carMeta[playerEntry.teamId];
  if (meta && Number.isFinite(meta.rawAero)) {
    // Decoupled physical channel mapping from uncapped car/PU/chassis ratings:
    // - Leading-team upgrades above 100 pace keep improving without ceiling or cross-channel inversion
    // - Bodywork efficiency (rearWing/sidepods) directly lowers drag; aero parts directly raise df
    // - PU power drives engine output; PU energy drives ERS electrical efficiency; chassis concept sets mass
    const excess = Math.max(0, config.gridExcessPace || 0);
    const rawCarGap = (playerEntry.paceQ || 0) - (100 - drvPace) * SIM.MODEL.DRV_Q - excess * SIM.MODEL.CAR_K;
    const expectedBaseGap = (100 - (meta.rawPace ?? 85)) * SIM.MODEL.CAR_K;
    const formShift = clamp(expectedBaseGap - rawCarGap, -0.006, 0.006);

    const engP = meta.engPower ?? meta.rawPower ?? 85;
    const engE = meta.engEnergy ?? meta.rawPower ?? 85;
    const puDelta = 0.70 * (engP - 97) + 0.30 * (engE - 95);
    const aeroDelta = meta.rawAero - 97;
    const effDelta = (meta.aeroEff ?? meta.rawPower ?? 85) - 98;
    const conceptDelta = Number.isFinite(meta.chassisConcept) ? meta.chassisConcept : 0;

    return {
      power: r4(clamp(1 + puDelta * 0.0026 + conceptDelta * 0.0005 + (knowledge - 0.5) * 0.008 + formShift * 0.85, 0.91, 1.09)),
      df: r4(clamp(1 + aeroDelta * 0.0018 + conceptDelta * 0.0006 + (setup - 0.5) * 0.008 + (knowledge - 0.5) * 0.006 + formShift * 0.70, 0.89, 1.10)),
      mu: r4(clamp(1 + aeroDelta * 0.00018 + conceptDelta * 0.0005 + (setup - 0.5) * 0.014 + (knowledge - 0.5) * 0.004 + formShift * 0.45, 0.94, 1.06)),
      drag: r4(clamp(1 - effDelta * 0.0022 - conceptDelta * 0.0003 - formShift * 0.40, 0.92, 1.07)),
      massMul: r4(clamp(1 - conceptDelta * 0.0009, 0.975, 1.025)),
      ersEff: r4(clamp(1 + (engE - 93) * 0.006, 0.85, 1.15)),
      reliability,
      pitSkill,
      pitStopSec,
      prepTyreMul,
    };
  }

  // Fallback for synthetic/minimal configs without carMeta.
  const rawCarGap = (playerEntry.paceQ || 0) - (100 - drvPace) * SIM.MODEL.DRV_Q;
  const carGap = clamp(rawCarGap, -0.020, 0.035);
  const prepPace = (setup - 0.5) * 0.006 + (knowledge - 0.5) * 0.004;
  // Positive paceShift = quicker than reference car; negative = slower.
  const paceShift = clamp(-carGap + fit + prepPace, -0.032, 0.025);
  const bias = clamp(playerEntry.bias || 0, -1, 1);

  return {
    power: r4(clamp(1 + paceShift * 1.35 + bias * 0.016, 0.92, 1.07)),
    df: r4(clamp(1 + paceShift * 1.10 - bias * 0.014, 0.92, 1.07)),
    mu: r4(clamp(1 + paceShift * 0.65 + (setup - 0.5) * 0.010, 0.95, 1.045)),
    drag: r4(clamp(1 - paceShift * 0.45 - bias * 0.010, 0.94, 1.05)),
    massMul: 1,
    ersEff: 1,
    reliability,
    pitSkill,
    pitStopSec,
    prepTyreMul,
  };
}

/**
 * Compute wear multiplier for the driven physics car matching js/race/model.js + js/strategy.js scaling.
 */
export function computeWearMul(config, playerEntry, laps) {
  const info = SIM.circuitInfo(config.circuitId);
  const isQuali = config.type === 'quali' || config.type === 'sprintQuali';
  const isSprint = config.type === 'sprint' || config.type === 'sprintQuali';
  if (isQuali) return r3(clamp((info.tyre || 1) * (playerEntry.wearK || 1), 0.5, 1.6));
  const N = Math.max(1, Math.round(laps || config.laps || SIM.raceLaps(info, 'medium', { sprint: isSprint })));
  const ws = SIM.wearScaleFor(info, N, isSprint);
  const wf = STRAT.wearFactor(info);
  const prep = (config.prep && config.prep[playerEntry.driverId]) || {};
  const tyreData = prep.tyreData != null ? clamp(prep.tyreData, 0, 1) : 0.5;
  const prepTyreMul = clamp(1 - (tyreData - 0.5) * 0.08, 0.94, 1.06);
  // Keep full-wear scaling proportional to model.js across 25/50/100% lengths, capped for drivability on very short sprints.
  const raw = ws * wf * (info.tyre || 1) * (playerEntry.wearK || 1) * prepTyreMul;
  return r3(clamp(raw, 0.4, 8.0));
}

/**
 * Build qualifying segment specifications matching SIM (22 -> 16 -> 10, 24 -> 17 -> 10).
 */
export function qualiSpecs(nCars, sprint = false) {
  const p = sprint ? 'SQ' : 'Q';
  if (nCars <= 10) {
    return [{ name: sprint ? 'SQ' : 'Q', key: 'q1', index: 0, evo: 0, compound: 'S', mandatoryCompound: null, cars: nCars, advance: 0, through: 0, out: 0, duration: 150 }];
  }
  const cut1 = Math.ceil((nCars - 10) / 2);
  const through1 = nCars - cut1;
  const cut2 = Math.max(0, through1 - 10);
  return [
    { name: p + '1', key: 'q1', index: 0, evo: SIM.MODEL.Q_EVO[0], compound: sprint ? 'M' : 'S', mandatoryCompound: sprint ? 'M' : null, cars: nCars, advance: through1, through: through1, out: cut1, duration: sprint ? 140 : 180 },
    { name: p + '2', key: 'q2', index: 1, evo: SIM.MODEL.Q_EVO[1], compound: sprint ? 'M' : 'S', mandatoryCompound: sprint ? 'M' : null, cars: through1, advance: 10, through: 10, out: cut2, duration: sprint ? 120 : 150 },
    { name: p + '3', key: 'q3', index: 2, evo: SIM.MODEL.Q_EVO[2], compound: 'S', mandatoryCompound: sprint ? 'S' : null, cars: 10, advance: 0, through: 0, out: 0, duration: sprint ? 105 : 135 },
  ];
}

/**
 * Simulate AI qualifying times for one segment, applying live weather wetness loss so AI times
 * match the conditions the player is actually driving on.
 */
export function buildQualiSegmentTargets({ config, activeEntries, segIndex, totalCars, weatherLine = 0, fixed = null, difficulty = 50 }) {
  const info = SIM.circuitInfo(config.circuitId);
  const isSprint = config.type === 'sprintQuali';
  const specs = qualiSpecs(totalCars, isSprint);
  const spec = specs[segIndex];
  const aiOffset = SIM.aiPaceOffset(difficulty) * 0.72;
  const wetCls = WX.bestClass(weatherLine);
  const wetComp = wetCls === 'slick' ? spec.compound : wetCls;
  const wetExtra = weatherLine > 0.005 ? WX.wetLoss(wetComp, weatherLine) : 0;

  const baseSeg = SIM.simulateQualiSegment({
    circuit: info,
    entries: activeEntries,
    index: segIndex,
    total: totalCars,
    sprint: isSprint,
    fixed: fixed || undefined,
    seed: config.seed,
    aiOffset,
  });

  const times = baseSeg.times.map(t => {
    if (fixed && Object.prototype.hasOwnProperty.call(fixed, t.driverId)) return { ...t };
    if (t.time == null) return { ...t };
    return { driverId: t.driverId, time: r3(t.time * (1 + wetExtra)) };
  });
  times.sort((a, b) => (a.time === null) - (b.time === null) || (a.time === null ? 0 : a.time - b.time));
  const eliminated = spec.advance > 0 ? times.slice(spec.advance).map(t => t.driverId) : [];
  return { name: spec.name, key: spec.key, times, eliminated, compound: wetComp };
}

/**
 * Map a manager SessionConfig + driverId into createWorld options plus session metadata.
 * Pure: no DOM, no Three.js, safe under Node tests.
 */
export function buildDriveConfig(config, { driverId, assists, waitForStart = false } = {}) {
  if (!config || !config.circuitId) throw new Error('Drive session requires a valid SessionConfig.');
  if (!canDriveSessionType(config.type)) throw new Error(`Session type ${config.type} cannot be driven.`);

  const info = SIM.circuitInfo(config.circuitId);
  const isQuali = config.type === 'quali' || config.type === 'sprintQuali';
  const isPractice = config.type === 'practice';
  const isTimed = isQuali || isPractice;
  const isSprint = config.type === 'sprint' || config.type === 'sprintQuali';
  const entries = Array.isArray(config.entries) ? config.entries : [];
  if (!entries.length) throw new Error('Drive session requires at least one entry.');

  const playerDriverId = resolveDriverId(config, driverId);
  const playerEntry = entries.find(e => e.driverId === playerDriverId) || entries[0];
  const laps = isTimed ? Infinity : Math.max(1, Math.round(config.laps || SIM.raceLaps(info, 'medium', { sprint: isSprint })));
  const difficulty = clamp(config.settings && config.settings.difficulty != null ? config.settings.difficulty : 50, 0, 100);
  const seed = config.seed != null ? config.seed : SIM.hashSeed(config.weekendSeed || 2026, config.sessionId || config.type);
  const rng = SIM.makeRng(seed);

  // Weather timeline duration and time compression matching js/race/model.js
  const realLaps = isSprint ? Math.max(1, Math.round(info.laps * 0.34)) : Math.max(1, info.laps);
  const wxCompress = isQuali ? 1 : isPractice ? 6 : clamp(realLaps / Math.max(1, laps), 1, 8);
  const estDur = isQuali
    ? qualiSpecs(entries.length, isSprint).reduce((a, s) => a + s.duration, 0)
    : isPractice
      ? PRACTICE_DURATION
      : Math.max(180, laps * info.lap * 1.05);
  const wxPreview = WX.createWeather(config.weather || { kind: 'dry' }, { dur: estDur, compress: wxCompress });
  const initWet = wxPreview.wetness;
  const initLine = wxPreview.line;
  const initRain = wxPreview.rain;
  const wetCls0 = WX.bestClass(initLine);

  const playerStrategy = resolvePlayerStrategy(config, playerDriverId, initLine);
  const startCompound = wetCls0 !== 'slick' ? wetCls0 : (isPractice ? 'M' : (playerStrategy.seq[0] || (isSprint ? 'M' : 'S')));
  const wearScale = isTimed ? 1 : SIM.wearScaleFor(info, laps, isSprint);
  const wearMul = computeWearMul(config, playerEntry, laps);
  const playerPerfScale = computePlayerPerfScale(config, playerEntry);
  const gridIds = resolveGrid(config);
  const byId = new Map(entries.map(e => [e.driverId, e]));

  // Relative AI speeds anchored to SIM.lapTime so car + driver ratings, form, and track fit drive on-track pace.
  const refTimes = new Map();
  let fastestRef = Infinity;
  for (const e of entries) {
    const t = SIM.lapTime(info, e, { compound: isPractice ? 'M' : 'S', mode: isQuali ? 'quali' : 'race', fuel: isQuali ? 0 : isPractice ? 0.25 : 0.5 });
    refTimes.set(e.driverId, t);
    if (t < fastestRef) fastestRef = t;
  }
  const baseAiSpeed = lerp(0.905, 0.990, difficulty / 100);
  const raceStrat = isTimed ? null : STRAT.buildRaceStrategy(info, laps, { sprint: isSprint, wearK: 1 });
  const twoCompoundRule = !isTimed && !isSprint;

  const roster = gridIds.map((id, idx) => {
    const e = byId.get(id);
    const isPlayer = id === playerDriverId;
    const isTeammate = !isPlayer && e.teamId === config.playerTeamId;
    const drvObj = (config.drivers && config.drivers[id]) || {};
    const teamObj = (config.teams && config.teams[e.teamId]) || {};
    const relSpeed = clamp(fastestRef / (refTimes.get(id) || fastestRef), 0.93, 1.03);
    const paceF = r3(baseAiSpeed * relSpeed);

    let plan = null;
    if (!isTimed) {
      if (isPlayer) {
        plan = { seq: playerStrategy.seq.slice(), stops: playerStrategy.stops.slice() };
      } else if (isTeammate && config.plans && Array.isArray(config.plans[id]) && config.plans[id].length) {
        const np = normalizePlan(config.plans[id], laps);
        plan = { seq: np.seq, stops: np.stops };
      } else if (wetCls0 !== 'slick') {
        plan = { seq: [wetCls0], stops: [] };
      } else if (isTeammate) {
        // Default teammate to recommended strategy, shifted by +1 lap if it collides with player's stop lap
        const mateStrat = resolvePlayerStrategy(config, id, initLine);
        const stops = mateStrat.stops.slice();
        if (stops.length && playerStrategy.stops.length && stops[0] === playerStrategy.stops[0] && stops[0] + 1 < laps) {
          stops[0]++;
        }
        plan = { seq: mateStrat.seq.slice(), stops };
      } else {
        const ap = raceStrat ? STRAT.aiPlan(raceStrat, rng) : null;
        if (ap && ap.seq && ap.seq.length) {
          plan = { seq: ap.seq.slice(), stops: ap.stops.slice() };
        } else {
          const simPlans = SIM.planStrategies(info, laps, { sprint: isSprint, wearScale });
          const pick = simPlans[Math.min(simPlans.length - 1, Math.floor(rng() * Math.min(3, simPlans.length)))];
          plan = { seq: pick.seq.slice(), stops: pick.stops.slice() };
        }
      }
    }

    // Seeded AI mechanical / incident retirement probability per race (scaled by race length & reliability)
    let dnfLap = null;
    let dnfReason = '';
    if (!isPlayer && !isTimed) {
      const distScale = isSprint ? 0.35 : clamp(laps / Math.max(1, info.laps), 0.25, 1);
      const pMech = clamp(SIM.MODEL.MECH_BASE + (1 - (e.reliability ?? 0.85)) * SIM.MODEL.MECH_K, 0.003, 0.35) * distScale;
      const pCrash = clamp(SIM.MODEL.CRASH_BASE + (1 - (e.consistency ?? 0.85)) * 0.06, 0.006, 0.14) * info.crash * distScale;
      const roll = rng();
      if (roll < pMech + pCrash && laps >= 2) {
        dnfLap = clamp(1 + Math.floor(rng() * laps), 1, laps);
        dnfReason = roll < pMech ? 'Mechanical' : 'Accident';
      }
    }

    const startComp = isTimed
      ? startCompound
      : (wetCls0 !== 'slick' ? wetCls0 : (plan && plan.seq[0]) || 'M');

    return {
      driverId: id,
      teamId: e.teamId,
      code: e.code || drvObj.code || String(id).slice(0, 3).toUpperCase(),
      name: e.name || `${drvObj.first || ''} ${drvObj.last || id}`.trim(),
      num: e.num != null ? e.num : (drvObj.num || 0),
      color: teamObj.color || e.color || '#888888',
      teamShort: teamObj.short || teamObj.name || e.teamId,
      isPlayer,
      isTeammate,
      gridPos: idx + 1,
      entry: e,
      paceF,
      wearK: e.wearK || 1,
      compound: startComp,
      plan,
      dnfLap,
      dnfReason,
    };
  });

  const playerSlot = roster.find(r => r.isPlayer);
  const playerReliability = playerPerfScale.reliability;
  const playerPitSkill = playerPerfScale.pitSkill;
  const playerPitStopSec = playerPerfScale.pitStopSec;
  const playerDistScale = isTimed ? 0 : (isSprint ? 0.35 : clamp(laps / Math.max(1, info.laps), 0.25, 1));
  const playerMechRisk = isTimed
    ? 0
    : r4(clamp(SIM.MODEL.MECH_BASE + (1 - playerReliability) * SIM.MODEL.MECH_K, 0.003, 0.35) * playerDistScale);
  // Dedicated RNG stream so AI strategy/DNF rolls above stay deterministic and bit-identical.
  const playerRelRng = SIM.makeRng(SIM.hashSeed(seed, 'player-mech'));
  let playerDnfLap = null;
  let playerDnfReason = '';
  if (!isTimed && laps >= 2 && playerRelRng() < playerMechRisk) {
    playerDnfLap = clamp(1 + Math.floor(playerRelRng() * laps), 1, laps);
    playerDnfReason = 'Mechanical';
  }
  return {
    type: config.type,
    sessionId: config.sessionId || config.type,
    circuitId: config.circuitId,
    info,
    isQuali,
    isPractice,
    isSprint,
    laps,
    difficulty,
    seed,
    wearScale,
    wearMul,
    twoCompoundRule,
    playerDriverId,
    playerTeamId: playerEntry.teamId,
    playerGridPos: playerSlot ? playerSlot.gridPos : 1,
    playerPerfScale,
    playerReliability,
    playerMechRisk,
    playerDnfLap,
    playerDnfReason,
    playerPitSkill,
    playerPitStopSec,
    playerStrategy,
    startCompound,
    weatherPlan: config.weather || { kind: 'dry' },
    weatherDuration: estDur,
    initialWeather: { rain: initRain, wet: initWet, line: initLine, summary: (config.weather && config.weather.summary) || '' },
    roster,
    qualiSpecs: isQuali ? qualiSpecs(entries.length, isSprint) : null,
    practiceDuration: isPractice ? PRACTICE_DURATION : null,
    worldOpts: {
      circuitId: config.circuitId,
      mode: isQuali ? 'quali' : isPractice ? 'practice' : 'race',
      laps: isTimed ? Infinity : laps,
      driverId: playerDriverId,
      gridPos: playerSlot ? playerSlot.gridPos : 1,
      difficulty,
      compound: startCompound,
      wearMul,
      wearScale,
      playerPerfScale,
      playerReliability,
      playerMechRisk,
      playerDnfLap,
      playerDnfReason,
      playerPitSkill,
      playerPitStopSec,
      sprint: isSprint,
      seed,
      weather: { rain: initRain, wet: initWet },
      weatherPlan: config.weather || null,
      weatherDuration: estDur,
      weatherCompress: wxCompress,
      roster,
      teams: config.teams || null,
      drivers: config.drivers || null,
      assists: assists || undefined,
      qualiSpecs: isQuali ? qualiSpecs(entries.length, isSprint) : null,
      practiceDuration: isPractice ? PRACTICE_DURATION : null,
      practiceFx: isPractice ? (config.practiceFx || null) : null,
      setupFx: isPractice ? (config.setupFx || null) : null,
      practice: isPractice ? (config.practice || null) : null,
      waitForStart: !isTimed && !!waitForStart,
    },
  };
}

/**
 * Convert a live or finished drive world snapshot into a manager SessionResult for race or sprint.
 * Enforces F1 lapped classification, dry two-compound rule (DSQ), DNF reasons, points, stops, events.
 */
export function buildRaceResult(snapshot, config, { completed = true } = {}) {
  const info = SIM.circuitInfo(config.circuitId);
  const isSprint = config.type === 'sprint';
  const N = Math.max(1, Math.round(snapshot.totalLaps || config.laps || SIM.raceLaps(info, 'medium', { sprint: isSprint })));
  const L = Math.max(1, snapshot.trackLength || info.lengthM || 5000);
  const declaredWet = !!snapshot.declaredWet;
  const usedRain = !!snapshot.usedRain;
  const everDry = snapshot.everDry !== undefined ? !!snapshot.everDry : !declaredWet;
  const twoRule = !isSprint && !declaredWet && !usedRain;
  const raceTime = Math.max(0, snapshot.raceTime || 0);
  const byEntry = new Map((config.entries || []).map(e => [e.driverId, e]));

  const rawCars = Array.isArray(snapshot.cars) ? snapshot.cars : [];
  // Ensure every entry from config.entries exists in output even if snapshot omitted someone.
  const seen = new Set(rawCars.map(c => c.driverId || c.id));
  const allCars = rawCars.map(c => ({ ...c, driverId: c.driverId || c.id }));
  for (const e of (config.entries || [])) {
    if (!seen.has(e.driverId)) {
      allCars.push({
        driverId: e.driverId, teamId: e.teamId, grid: allCars.length + 1,
        lapsDone: 0, dist: 0, finishT: null, bestLap: null, stops: 0,
        used: ['M'], out: true, outLap: 0, outT: 0, reason: 'Mechanical', penalty: 0,
      });
    }
  }

  // Reference lap time for projecting unfinished cars smoothly to the flag
  const avgLapOf = (c) => {
    const e = byEntry.get(c.driverId);
    if (c.bestLap && isFinite(c.bestLap) && c.bestLap > 20) return c.bestLap * 1.015;
    if (e) return SIM.lapTime(info, e, { compound: c.compound || 'M', mode: 'race', fuel: 0.3 });
    return info.lap * 1.03;
  };

  // Determine leader time/distance for lapped and gap calculations
  const active = allCars.filter(c => !c.out);
  active.sort((a, b) => {
    const af = a.finishT != null ? 1 : 0;
    const bf = b.finishT != null ? 1 : 0;
    if (af !== bf) return bf - af;
    if (af && bf) return (a.finishT + (a.penalty || 0)) - (b.finishT + (b.penalty || 0));
    return (b.dist || 0) - (a.dist || 0);
  });
  const leader = active[0] || allCars[0];
  const leaderFinishT = leader && leader.finishT != null
    ? leader.finishT
    : (leader ? raceTime + Math.max(0, (N * L - Math.max(0, leader.dist || 0)) / L) * avgLapOf(leader) : raceTime);

  const fin = [];
  const dnf = [];
  const dsq = [];

  for (const c of allCars) {
    const e = byEntry.get(c.driverId);
    const teamId = c.teamId || (e && e.teamId) || '';
    const used = Array.isArray(c.used) && c.used.length ? c.used.slice() : [c.compound || 'M'];
    const pits = Math.max(0, c.stops | 0);
    const penalty = Math.max(0, Number(c.penalty) || 0);
    const best = c.bestLap != null && isFinite(c.bestLap) && c.bestLap > 0 ? r3(c.bestLap) : null;

    if (c.out) {
      dnf.push({
        driverId: c.driverId,
        teamId,
        pos: 0,
        grid: c.grid || 1,
        laps: clamp(c.outLap != null ? c.outLap : (c.lapsDone || 0), 0, N),
        time: r3(Math.max(0, c.outT != null ? c.outT : raceTime)),
        gap: 'DNF',
        best,
        pits,
        tyres: used,
        status: 'DNF',
        penalty,
        points: 0,
        reason: c.reason || 'Retired',
      });
      continue;
    }

    let lapsDone = clamp(c.lapsDone != null ? c.lapsDone : Math.floor(Math.max(0, c.dist || 0) / L), 0, N);
    let finT = c.finishT;
    if (completed) {
      if (finT != null) {
        lapsDone = N;
      } else {
        // Compute laps completed at leader's flag crossing
        const distBehind = Math.max(0, (leader ? Math.max(N * L, leader.dist || 0) : N * L) - Math.max(0, c.dist || 0));
        const lapsBehind = Math.floor(distBehind / L);
        if (lapsBehind >= 1) {
          lapsDone = clamp(N - lapsBehind, 1, N - 1);
          const fracRem = (distBehind % L) / L;
          finT = leaderFinishT + fracRem * avgLapOf(c);
        } else {
          lapsDone = N;
          finT = leaderFinishT + (distBehind / L) * avgLapOf(c);
        }
      }
    } else {
      finT = raceTime;
    }

    const row = {
      driverId: c.driverId,
      teamId,
      pos: 0,
      grid: c.grid || 1,
      laps: lapsDone,
      time: r3(Math.max(0, (finT || 0) + penalty)),
      gap: 0,
      best,
      pits,
      tyres: used,
      status: 'FIN',
      penalty,
      points: 0,
    };

    const usedSlicks = new Set(used.filter(WX.isSlick));
    if (completed && twoRule && usedSlicks.size < 2) {
      row.status = 'DSQ';
      row.reason = 'Disqualified';
      row.gap = 'DSQ';
      dsq.push(row);
    } else {
      fin.push(row);
    }
  }

  fin.sort((a, b) => b.laps - a.laps || a.time - b.time);
  dnf.sort((a, b) => b.laps - a.laps || a.time - b.time);
  dsq.sort((a, b) => b.laps - a.laps || a.time - b.time);

  const pts = isSprint ? SIM.POINTS.sprint : SIM.POINTS.race;
  const leadRow = fin[0];
  fin.forEach((r, i) => {
    r.pos = i + 1;
    r.points = completed ? (pts[i] || 0) : 0;
    if (i === 0) r.gap = 0;
    else if (r.laps === leadRow.laps) r.gap = r3(Math.max(0, r.time - leadRow.time));
    else {
      const dl = leadRow.laps - r.laps;
      r.gap = `+${dl} LAP${dl > 1 ? 'S' : ''}`;
    }
  });
  dnf.forEach((r, i) => { r.pos = fin.length + i + 1; });
  dsq.forEach((r, i) => { r.pos = fin.length + dnf.length + i + 1; });

  const classification = fin.concat(dnf, dsq);

  // Fastest lap from snapshot or best across classification
  let fastestLap = snapshot.fastestLap && snapshot.fastestLap.time != null
    ? { driverId: snapshot.fastestLap.driverId, time: r3(snapshot.fastestLap.time), lap: snapshot.fastestLap.lap || 1 }
    : null;
  for (const r of classification) {
    if (r.best != null && (!fastestLap || r.best < fastestLap.time)) {
      fastestLap = { driverId: r.driverId, time: r.best, lap: Math.max(1, r.laps) };
    }
  }

  const wetEver = declaredWet || usedRain;
  const conditions = !wetEver ? 'dry' : everDry ? 'mixed' : 'wet';
  const summary = (snapshot.weatherSummary != null ? snapshot.weatherSummary : (config.weather && config.weather.summary)) || '';
  const events = Array.isArray(snapshot.events) ? snapshot.events.map(ev => ({ ...ev })) : [];
  const stops = Array.isArray(snapshot.stops) ? snapshot.stops.map(s => ({ ...s })) : [];

  const res = {
    type: isSprint ? 'sprint' : 'race',
    circuitId: info.id,
    completed: !!completed,
    laps: N,
    classification,
    fastestLap,
    events,
    stops,
    overtakes: Math.max(0, snapshot.overtakes | 0),
    safetyCars: Math.max(0, snapshot.safetyCars | 0),
    conditions,
    weather: { summary, declaredWet },
  };
  if (snapshot.playerDriverId) {
    const pr = classification.find(r => r.driverId === snapshot.playerDriverId);
    if (pr) res.player = { driverId: pr.driverId, pos: pr.pos, best: pr.best };
  }
  return res;
}

/**
 * Convert finished/partial qualifying segments into a manager SessionResult matching js/race/timed.js.
 */
export function buildQualiResult(qualiState, config, { completed = true } = {}) {
  const info = SIM.circuitInfo(config.circuitId);
  const isSprint = config.type === 'sprintQuali';
  const entries = Array.isArray(config.entries) ? config.entries : [];
  const segments = Array.isArray(qualiState.segments) ? qualiState.segments.slice() : [];
  if (!segments.length) {
    const specs = qualiSpecs(entries.length, isSprint);
    segments.push({
      name: specs[0].name,
      key: specs[0].key,
      times: entries.map(e => ({ driverId: e.driverId, time: null })),
      eliminated: [],
    });
  }
  const assembled = SIM.assembleQualifying({
    circuit: info,
    entries,
    segments,
    sprint: isSprint,
    completed: !!completed,
    playerDriverId: qualiState.playerDriverId,
  });

  // Annotate actual player laps and tyres used
  const playerLaps = qualiState.playerLaps || {};
  const playerTyres = qualiState.playerTyres || {};
  for (const r of assembled.classification) {
    if (playerLaps[r.driverId] != null) r.laps = Math.max(r.laps, playerLaps[r.driverId]);
    if (Array.isArray(playerTyres[r.driverId]) && playerTyres[r.driverId].length) {
      r.tyres = [...new Set(playerTyres[r.driverId])];
    }
  }

  const usedRain = !!qualiState.usedRain;
  const usedSlick = qualiState.usedSlick !== undefined ? !!qualiState.usedSlick : !usedRain;
  const conditions = !usedRain ? 'dry' : usedSlick ? 'mixed' : 'wet';
  const summary = (qualiState.weatherSummary != null ? qualiState.weatherSummary : (config.weather && config.weather.summary)) || '';

  return {
    ...assembled,
    events: Array.isArray(qualiState.events) ? qualiState.events.map(e => ({ ...e })) : [],
    stops: [],
    overtakes: 0,
    safetyCars: 0,
    conditions,
    weather: { summary, declaredWet: usedRain },
  };
}

/**
 * Sound mid-session hand-back to the simulation (used both for "Hand to Pit Wall" and for finishing
 * the field after a player retirement). Advances every still-running car from its exact live lap,
 * elapsed race time, compound, tyre wear, used compounds, pit stops, and weather timeline to the flag.
 */
export function simulateRaceRemainder(snapshot, config, { playerRetired = null } = {}) {
  const info = SIM.circuitInfo(config.circuitId);
  const isSprint = config.type === 'sprint';
  const N = Math.max(1, Math.round(snapshot.totalLaps || config.laps || SIM.raceLaps(info, 'medium', { sprint: isSprint })));
  const L = Math.max(1, snapshot.trackLength || info.lengthM || 5000);
  const ws = SIM.wearScaleFor(info, N, isSprint);
  const rng = SIM.makeRng(SIM.hashSeed(config.seed || 2026, 'handback', Math.round((snapshot.raceTime || 0) * 10)));
  const byEntry = new Map((config.entries || []).map(e => [e.driverId, e]));
  const estDur = Math.max(180, N * info.lap * 1.05);
  const realLaps = isSprint ? Math.max(1, Math.round(info.laps * 0.34)) : Math.max(1, info.laps);
  const wxCompress = clamp(realLaps / Math.max(1, N), 1, 8);
  const wx = WX.createWeather(config.weather || { kind: 'dry' }, { dur: estDur, compress: wxCompress });
  const advanceWxTo = (targetT) => {
    while (wx.t + 1e-6 < targetT) wx.step(Math.min(15, targetT - wx.t));
  };
  let declaredWet = !!snapshot.declaredWet;
  let usedRain = !!snapshot.usedRain;
  let everDry = snapshot.everDry !== undefined ? !!snapshot.everDry : !declaredWet;

  const events = Array.isArray(snapshot.events) ? snapshot.events.map(e => ({ ...e })) : [];
  const stops = Array.isArray(snapshot.stops) ? snapshot.stops.map(s => ({ ...s })) : [];
  let overtakes = Math.max(0, snapshot.overtakes | 0);
  let safetyCars = Math.max(0, snapshot.safetyCars | 0);
  let fastest = snapshot.fastestLap && snapshot.fastestLap.time != null ? { ...snapshot.fastestLap } : null;

  const rawCars = Array.isArray(snapshot.cars) ? snapshot.cars : [];
  const raceTime = Math.max(0, snapshot.raceTime || 0);

  // Hydrate each car from exact live state
  const cars = rawCars.map((c) => {
    const id = c.driverId || c.id;
    const e = byEntry.get(id) || {
      driverId: id, teamId: c.teamId || '', paceQ: 0.01, paceR: 0.01,
      tyre: 0.85, consistency: 0.85, racecraft: 0.85, reliability: 0.9, wearK: 1, bias: 0, care: 0,
    };
    const isPlayer = id === snapshot.playerDriverId;
    const retiredNow = isPlayer && playerRetired;
    const out = !!(c.out || retiredNow);
    const lapNow = clamp(Math.floor(Math.max(0, c.dist || 0) / L), 0, N);
    const fracLap = clamp((Math.max(0, c.dist || 0) % L) / L, 0, 0.999);
    const compound = c.compound || 'M';
    const used = Array.isArray(c.used) && c.used.length ? c.used.slice() : [compound];
    if (!used.includes(compound)) used.push(compound);
    const tm = SIM.tyreModel[compound] || SIM.tyreModel.M;
    const wear = clamp(c.wear != null ? c.wear : 0, 0, 1);
    const effAgeFromWear = wear / Math.max(1e-4, tm.wear);
    const ageLaps = effAgeFromWear / Math.max(0.1, ws * info.tyre * (e.wearK || 1));

    // Remaining plan stops strictly after current lap
    const planSeq = c.plan && Array.isArray(c.plan.seq) && c.plan.seq.length ? c.plan.seq.slice() : [compound];
    const planStops = c.plan && Array.isArray(c.plan.stops) ? c.plan.stops.filter(l => l > lapNow && l < N) : [];
    const nextCompounds = planSeq.slice(Math.min(planSeq.length - 1, Math.max(1, (c.stops || 0) + 1)));

    return {
      driverId: id,
      teamId: c.teamId || e.teamId,
      e,
      grid: c.grid || 1,
      isPlayer,
      lapDone: out ? (retiredNow ? lapNow : clamp(c.outLap != null ? c.outLap : lapNow, 0, N)) : lapNow,
      fracLap,
      t: out ? (retiredNow ? raceTime : (c.outT != null ? c.outT : raceTime)) : raceTime,
      finishT: c.finishT != null ? c.finishT : null,
      compound,
      age: ageLaps,
      used,
      stops: Math.max(0, c.stops | 0),
      planStops,
      nextCompounds,
      damage: clamp(c.damage || 0, 0, 1),
      penalty: Math.max(0, Number(c.penalty) || 0),
      bestLap: c.bestLap != null && isFinite(c.bestLap) ? c.bestLap : null,
      out,
      outLap: out ? (retiredNow ? lapNow : clamp(c.outLap != null ? c.outLap : lapNow, 0, N)) : 0,
      outT: out ? (retiredNow ? raceTime : (c.outT != null ? c.outT : raceTime)) : 0,
      reason: retiredNow ? (playerRetired.reason || 'Retired') : (c.reason || ''),
      pm: clamp(SIM.MODEL.MECH_BASE + (1 - (e.reliability ?? 0.85)) * SIM.MODEL.MECH_K, 0.003, 0.45) * (isSprint ? 0.35 : 1),
      pc: clamp(SIM.MODEL.CRASH_BASE + (1 - (e.consistency ?? 0.85)) * 0.06, 0.006, 0.14) * info.crash * (isSprint ? 0.35 : 1),
    };
  });

  if (playerRetired) {
    const pc = cars.find(c => c.isPlayer);
    if (pc && !events.some(ev => ev.type === 'DNF' && ev.driverId === pc.driverId)) {
      events.push({ lap: Math.max(1, pc.outLap + 1), type: 'DNF', driverId: pc.driverId, text: pc.reason });
    }
  }

  // Advance every active car lap-by-lap until it crosses lap N
  const minStartLap = cars.reduce((m, c) => (!c.out && c.finishT == null ? Math.min(m, c.lapDone) : m), N);

  const pickDryOther = (used, lapsLeft, wearK) => {
    const need = lapsLeft * ws * info.tyre * wearK;
    const pref = need <= SIM.tyreModel.S.life * 1.05 ? ['S', 'M', 'H']
      : need <= SIM.tyreModel.M.life * 1.1 ? ['M', 'H', 'S']
      : ['H', 'M', 'S'];
    const slicksUsed = new Set(used.filter(WX.isSlick));
    for (const c of pref) if (!slicksUsed.has(c)) return c;
    return pref[0];
  };

  for (let targetLap = minStartLap + 1; targetLap <= N; targetLap++) {
    const active = cars.filter(c => !c.out && c.finishT == null && c.lapDone < targetLap);
    if (!active.length) break;

    const leadT = Math.min(...active.map(c => c.t));
    advanceWxTo(leadT);
    if (wx.line >= WX.CROSSOVER.slickInter && !declaredWet) {
      declaredWet = true;
      events.push({ lap: targetLap, type: 'weather', text: 'Race control: wet track. No mandatory second compound.' });
    }
    if (wx.line < 0.04) everDry = true;

    const fuel = clamp(1 - (targetLap - 0.5) / N, 0, 1);
    const lapsLeft = N - targetLap;
    const twoRuleNow = !isSprint && !declaredWet && !usedRain;
    const wantWetCls = WX.bestClass(wx.line);

    active.sort((a, b) => a.t - b.t);
    const prevOrder = active.map(c => c.driverId);

    for (const c of active) {
      // Partial lap remaining if this is the car's very first simulated lap after handoff
      const frac = c.fracLap > 0 ? (1 - c.fracLap) : 1;
      c.fracLap = 0;

      // Check mechanical / crash retirement (scaled by remaining lap fraction)
      const pMech = (c.pm / N) * frac;
      const pCrash = (c.pc / N) * frac;
      const roll = rng();
      if (roll < pMech + pCrash) {
        c.out = true;
        c.outLap = c.lapDone;
        c.outT = r3(c.t + info.lap * 0.4 * frac);
        c.reason = roll < pMech ? 'Mechanical' : 'Accident';
        events.push({ lap: targetLap, type: 'DNF', driverId: c.driverId, text: c.reason });
        continue;
      }

      const base = SIM.lapTime(info, c.e, {
        compound: c.compound,
        tyreAge: c.age,
        fuel,
        mode: 'race',
        wearScale: ws,
      });
      const wetPen = (wx.line > 0.005 || !WX.isSlick(c.compound)) ? WX.wetLoss(c.compound, wx.line) : 0;
      const dmgPen = c.damage > 0.05 ? c.damage * 0.045 : 0;
      const noise = 1 + rng.gauss() * (0.0014 + (1 - (c.e.consistency ?? 0.85)) * 0.005);
      let lt = base * (1 + wetPen + dmgPen) * noise * frac;

      // Pit stop decision at end of this lap
      let pitTo = null;
      let pitWhy = 'plan';
      if (lapsLeft >= 1) {
        const curCls = WX.classOf(c.compound);
        if (wantWetCls !== curCls && (wantWetCls !== 'slick' || wx.line < WX.CROSSOVER.slickInter - 0.04)) {
          pitTo = wantWetCls === 'slick' ? pickDryOther(c.used, lapsLeft, c.e.wearK || 1) : wantWetCls;
          pitWhy = 'weather';
        } else if (c.planStops.length && c.planStops[0] <= targetLap) {
          c.planStops.shift();
          pitTo = c.nextCompounds.shift() || pickDryOther(c.used, lapsLeft, c.e.wearK || 1);
          pitWhy = 'plan';
        } else if (twoRuleNow && new Set(c.used.filter(WX.isSlick)).size < 2 && lapsLeft === 1) {
          // Mandatory two-compound rule on penultimate lap
          pitTo = pickDryOther(c.used, 1, c.e.wearK || 1);
          pitWhy = 'mandatory';
        } else {
          const ts = SIM.tyreState(c.compound, c.age, { circuit: info, wearScale: ws, entry: c.e });
          if (ts.wear > 0.88 && lapsLeft >= 2) {
            pitTo = wantWetCls === 'slick' ? pickDryOther(c.used, lapsLeft, c.e.wearK || 1) : wantWetCls;
            pitWhy = 'wear';
          }
        }
      }

      if (pitTo) {
        const stopDur = r3(clamp(2.4 + rng.gauss() * 0.35, 1.9, 4.5));
        lt += info.pitLoss + (stopDur - 2.4);
        const fromComp = c.compound;
        c.compound = pitTo;
        c.age = 0;
        c.stops++;
        c.used.push(pitTo);
        if (c.damage > 0.1) c.damage = 0;
        if (!WX.isSlick(pitTo)) usedRain = true;
        stops.push({ driverId: c.driverId, lap: targetLap, time: stopDur, from: fromComp, to: pitTo, why: pitWhy, held: 0, note: '' });
      } else {
        c.age += frac;
      }

      c.t += lt;
      c.lapDone = targetLap;
      if (frac > 0.99 && !pitTo) {
        if (c.bestLap == null || lt < c.bestLap) c.bestLap = r3(lt);
        if (!fastest || lt < fastest.time) fastest = { driverId: c.driverId, time: r3(lt), lap: targetLap };
      }
      if (targetLap >= N) c.finishT = c.t;
    }

    // Track position swaps as overtakes (excluding pitters)
    const after = active.filter(c => !c.out).sort((a, b) => a.t - b.t);
    for (let i = 0; i < after.length; i++) {
      const oldIdx = prevOrder.indexOf(after[i].driverId);
      if (oldIdx > i) overtakes += (oldIdx - i);
    }
  }

  const finalSnap = {
    totalLaps: N,
    trackLength: L,
    raceTime: Math.max(raceTime, ...cars.map(c => c.finishT || c.t || 0)),
    declaredWet,
    usedRain,
    everDry,
    weatherSummary: snapshot.weatherSummary || (config.weather && config.weather.summary) || '',
    playerDriverId: snapshot.playerDriverId,
    fastestLap: fastest,
    events,
    stops,
    overtakes,
    safetyCars,
    cars: cars.map(c => ({
      driverId: c.driverId,
      teamId: c.teamId,
      grid: c.grid,
      lapsDone: c.lapDone,
      dist: c.lapDone * L,
      finishT: c.finishT,
      bestLap: c.bestLap,
      stops: c.stops,
      used: c.used,
      compound: c.compound,
      out: c.out,
      outLap: c.outLap,
      outT: c.outT,
      reason: c.reason,
      penalty: c.penalty,
    })),
  };

  return buildRaceResult(finalSnap, config, { completed: true });
}

/**
 * Simulate remaining qualifying segments after hand-back to pit wall or player elimination.
 */
export function simulateQualiRemainder(qualiState, config, { weatherLine = 0, difficulty = 50 } = {}) {
  const entries = Array.isArray(config.entries) ? config.entries : [];
  const byId = new Map(entries.map(e => [e.driverId, e]));
  const isSprint = config.type === 'sprintQuali';
  const specs = qualiSpecs(entries.length, isSprint);
  const segments = Array.isArray(qualiState.segments) ? qualiState.segments.slice() : [];

  let activeIds;
  if (!segments.length) {
    activeIds = entries.map(e => e.driverId);
  } else {
    const last = segments[segments.length - 1];
    const elim = new Set(last.eliminated || []);
    activeIds = last.times.filter(t => !elim.has(t.driverId)).map(t => t.driverId);
  }

  for (let i = segments.length; i < specs.length; i++) {
    const activeEntries = activeIds.map(id => byId.get(id)).filter(Boolean);
    if (!activeEntries.length) break;
    // Preserve player's current segment lap if already banked on the in-progress segment
    let fixed = null;
    if (i === segments.length && qualiState.currentPlayerBest != null && qualiState.playerDriverId && activeIds.includes(qualiState.playerDriverId)) {
      fixed = { [qualiState.playerDriverId]: qualiState.currentPlayerBest };
    }
    const seg = buildQualiSegmentTargets({
      config,
      activeEntries,
      segIndex: i,
      totalCars: entries.length,
      weatherLine,
      fixed,
      difficulty,
    });
    segments.push({ name: seg.name, key: seg.key, times: seg.times, eliminated: seg.eliminated });
    const elim = new Set(seg.eliminated);
    activeIds = seg.times.filter(t => !elim.has(t.driverId)).map(t => t.driverId);
  }

  return buildQualiResult({
    ...qualiState,
    segments,
    usedRain: !!(qualiState.usedRain || weatherLine >= WX.CROSSOVER.slickInter),
  }, config, { completed: true });
}

/**
 * Build a manager SessionResult for a driven Practice session matching js/race/timed.js result() shape.
 * Every car's prep (setup, knowledge, tyreData) and prepInfo (start, yield, why, whyBy) reflect what
 * was actually gathered in the session; rookie outings count rookies with at least 3 completed laps.
 */
export function buildPracticeResult(practiceState, config, { completed = true } = {}) {
  const entries = Array.isArray(config.entries) ? config.entries : [];
  const stateCars = new Map();
  if (practiceState && Array.isArray(practiceState.cars)) {
    for (const c of practiceState.cars) if (c && (c.driverId || c.id)) stateCars.set(c.driverId || c.id, c);
  } else if (practiceState && practiceState.cars instanceof Map) {
    for (const [id, c] of practiceState.cars.entries()) stateCars.set(id, c);
  }

  const prep = {};
  const prepInfo = {};
  const rows = [];
  const lines = (x) => (Array.isArray(x) ? x.map(String) : []);

  for (const e of entries) {
    const id = e.driverId;
    const sc = stateCars.get(id) || null;
    const base = practiceStart(config, id, e.teamId);
    const startObj = (sc && sc.prepStart) || base.start;
    const yieldObj = (sc && sc.prepYield) || base.yield;
    const curPrep = (sc && sc.prep) || startObj;
    prep[id] = {
      setup: r3(clamp(Number(curPrep.setup) || 0, 0, 1)),
      tyreData: r3(clamp(Number(curPrep.tyreData) || 0, 0, 1)),
      knowledge: r3(clamp(Number(curPrep.knowledge) || 0, 0, 1)),
    };
    prepInfo[id] = {
      start: Object.fromEntries(PREP_KEYS.map((k) => [k, r3(clamp(Number(startObj[k]) || 0, 0, 1))])),
      yield: Object.fromEntries(PREP_KEYS.map((k) => [k, r3(Number.isFinite(yieldObj[k]) ? yieldObj[k] : 1)])),
      why: lines((sc && sc.prepWhy) || base.why),
      whyBy: Object.fromEntries(PREP_KEYS.map((k) => [k, lines((sc && sc.prepWhyBy && sc.prepWhyBy[k]) || (base.whyBy && base.whyBy[k]))])),
    };
    const best = sc && Number.isFinite(sc.best) && sc.best > 0 ? r3(sc.best) : null;
    const laps = sc ? Math.max(0, sc.laps | 0) : 0;
    const used = sc && Array.isArray(sc.used) && sc.used.length ? sc.used.slice() : [];
    const out = !!(sc && sc.out);
    rows.push({
      driverId: id,
      teamId: e.teamId,
      best,
      laps,
      tyres: used.length ? used : ['M'],
      status: out ? 'DNF' : 'FIN',
      reason: out ? (sc.reason || 'Retired') : undefined,
    });
  }

  rows.sort((a, b) => (a.best === null) - (b.best === null) || (a.best === null ? 0 : a.best - b.best));
  const leadBest = rows[0] && rows[0].best != null ? rows[0].best : null;
  const classification = rows.map((r, i) => {
    const row = {
      driverId: r.driverId,
      teamId: r.teamId,
      pos: i + 1,
      grid: i + 1,
      laps: r.laps,
      time: r.best,
      gap: r.best != null && leadBest != null ? (i ? r3(r.best - leadBest) : 0) : null,
      best: r.best,
      pits: 0,
      tyres: r.tyres,
      status: r.status,
      penalty: 0,
      points: 0,
    };
    if (r.reason) row.reason = r.reason;
    return row;
  });

  const fastestLap = leadBest != null ? { driverId: rows[0].driverId, time: leadBest, lap: 0 } : null;
  const rookiesCfg = (config.practice && Array.isArray(config.practice.rookies)) ? config.practice.rookies : [];
  const lapsBy = new Map(rows.map((r) => [r.driverId, r.laps]));
  const rookie = rookiesCfg.filter((id) => (lapsBy.get(id) || 0) >= 3);

  const declaredWet = !!(practiceState && practiceState.declaredWet);
  const usedRain = !!(practiceState && practiceState.usedRain);
  const everDry = practiceState && practiceState.everDry !== undefined ? !!practiceState.everDry : !declaredWet;
  const conditions = declaredWet || usedRain ? (everDry ? 'mixed' : 'wet') : 'dry';

  return {
    type: 'practice',
    circuitId: config.circuitId,
    completed: !!completed,
    laps: 0,
    fastestLap,
    prep,
    prepInfo,
    rookie,
    events: Array.isArray(practiceState && practiceState.events) ? practiceState.events.slice() : [],
    stops: [],
    overtakes: 0,
    safetyCars: 0,
    conditions,
    weather: {
      summary: (practiceState && practiceState.weatherSummary) || (config.weather && config.weather.summary) || (conditions === 'dry' ? 'Dry' : 'Rain'),
      declaredWet,
    },
    classification,
  };
}

/**
 * Project remaining AI runs when a driven practice ends early or the player retires.
 * Always preserves the player's actual driven laps and earned prep (never fabricates player prep).
 */
export function simulatePracticeRemainder(practiceState, config, { weatherLine = 0, difficulty = 50, playerRetired = false, retireReason = 'Retired' } = {}) {
  const info = SIM.circuitInfo(config.circuitId);
  const entries = Array.isArray(config.entries) ? config.entries : [];
  const seed = config.seed != null ? config.seed : SIM.hashSeed(config.weekendSeed || 2026, config.sessionId || 'practice');
  const rng = SIM.makeRng(SIM.hashSeed(seed, 'practice-rem'));
  const wetCls = WX.bestClass(weatherLine);
  const wet = wetCls !== 'slick';
  const wetComp = wet ? wetCls : 'S';
  const wetExtra = weatherLine > 0.005 ? WX.wetLoss(wetComp, weatherLine) : 0;
  const aiOffset = SIM.aiPaceOffset(difficulty) * 0.72;
  const totalLen = Math.max(60, Number(practiceState && practiceState.length) || PRACTICE_DURATION);
  const clockLeft = clamp(Number(practiceState && practiceState.clock) || 0, 0, totalLen);
  const remFrac = clamp(clockLeft / totalLen, 0, 1);

  const byState = new Map();
  if (practiceState && Array.isArray(practiceState.cars)) {
    for (const c of practiceState.cars) if (c && (c.driverId || c.id)) byState.set(c.driverId || c.id, { ...c });
  } else if (practiceState && practiceState.cars instanceof Map) {
    for (const [id, c] of practiceState.cars.entries()) byState.set(id, { ...c });
  }
  const playerId = (practiceState && practiceState.playerDriverId) || resolveDriverId(config);

  const outCars = [];
  for (const e of entries) {
    const id = e.driverId;
    const base = practiceStart(config, id, e.teamId);
    const prev = byState.get(id) || {};
    const startObj = prev.prepStart || base.start;
    const yieldObj = prev.prepYield || base.yield;
    const curPrep = prev.prep ? { ...prev.prep } : { ...startObj };
    const isPlayer = id === playerId;
    let best = Number.isFinite(prev.best) && prev.best > 0 ? prev.best : null;
    let laps = Math.max(0, prev.laps | 0);
    const used = Array.isArray(prev.used) && prev.used.length ? prev.used.slice() : [wet ? wetComp : 'M'];
    let out = !!prev.out;
    let reason = prev.reason || '';

    if (isPlayer) {
      if (playerRetired) {
        out = true;
        reason = retireReason || 'Retired';
      }
      // Keep the player's actual driven laps and prep untouched.
    } else if (!out) {
      // Advance rival / teammate through remaining practice hour toward practiceExpect.
      const target = practiceExpect({ start: startObj, yield: yieldObj }, { wet });
      const spread = (rng() - 0.5) * 0.04;
      for (const k of PREP_KEYS) {
        const goal = clamp((target[k] != null ? target[k] : curPrep[k]) + spread, startObj[k], 1);
        curPrep[k] = r4(clamp(Math.max(curPrep[k], lerp(curPrep[k], goal, clamp(remFrac * 0.92 + 0.08, 0, 1))), 0, 1));
      }
      const addLaps = Math.max(laps === 0 ? 6 : 0, Math.round(remFrac * (12 + rng() * 10)));
      laps += addLaps;
      const simBest = r3(SIM.lapTime(info, e, { compound: wet ? wetComp : 'S', mode: 'quali' }) * (1 + wetExtra + aiOffset * 0.01) * (1.004 + Math.abs(rng.gauss()) * 0.004));
      if (best == null || (remFrac > 0.15 && simBest < best)) best = simBest;
      if (!used.includes(wet ? wetComp : 'S')) used.push(wet ? wetComp : 'S');
    }

    outCars.push({
      driverId: id,
      teamId: e.teamId,
      best,
      laps,
      cleanLaps: prev.cleanLaps || 0,
      used,
      prep: curPrep,
      prepStart: startObj,
      prepYield: yieldObj,
      prepWhy: prev.prepWhy || base.why,
      prepWhyBy: prev.prepWhyBy || base.whyBy,
      out,
      reason,
    });
  }

  return buildPracticeResult({
    ...practiceState,
    cars: outCars,
    usedRain: !!(practiceState && practiceState.usedRain) || wet,
  }, config, { completed: true });
}

/**
 * Hydrate a freshly created live watched race model (js/race/model.js createRace({ ...config, live: true }))
 * from an active driven world so handing the car back to the pit wall continues live in the watched 3D
 * broadcast HUD with zero reload, preserving positions, laps, tyres, wear, damage, penalties, plans, and commands.
 */
export function hydrateWatchedRace(race, world, config = {}) {
  if (!race || !race.R || !world) return race;
  const R = race.R;
  const snap = typeof world.getCareerSnapshot === 'function' ? world.getCareerSnapshot() : null;
  if (!snap) return race;

  const isTimed = !!R.timed;
  const L = R.L || snap.trackLength || 5000;
  const safeS = (s) => ((Number(s) || 0) % L + L) % L;

  // Step weather to current session time
  const tNow = Math.max(0, Number(snap.raceTime) || 0);
  if (tNow > 0 && R.wx && typeof R.wx.step === 'function') {
    const steps = Math.max(1, Math.min(120, Math.ceil(tNow / 15)));
    const dt = tNow / steps;
    for (let i = 0; i < steps; i++) R.wx.step(dt);
  }

  R.t = tNow;
  R.declaredWet = !!snap.declaredWet;
  R.usedRain = !!snap.usedRain;
  R.overtakes = snap.overtakes || 0;
  R.safetyCars = snap.safetyCars || 0;
  R.order = snap.teamOrder || 'free';
  if (snap.fastestLap) R.fastest = { ...snap.fastestLap };
  if (Array.isArray(snap.stops) && snap.stops.length) R.stops = snap.stops.map(s => ({ ...s }));
  if (Array.isArray(snap.events) && snap.events.length) {
    R.allEvents = snap.events.map((e, i) => ({ id: i + 1, ...e }));
    R.events = R.allEvents.slice(-30).reverse();
    R.evId = Math.max(R.evId || 0, R.allEvents.length + 1);
  }
  if (world.career && Array.isArray(world.career.radio) && world.career.radio.length) {
    R.radio = world.career.radio.slice(0, 30).map(r => ({ ...r }));
  }

  if (isTimed && world.quali) {
    const qs = world.quali;
    const spec = qs.specs[qs.segIndex] || qs.specs[0];
    if (R.session && spec) {
      R.session.index = qs.segIndex;
      R.session.segment = spec.name;
      R.session.clock = Math.max(5, qs.clock || 60);
      R.session.length = qs.length || R.session.length;
      R.session.advance = spec.advance || 0;
      R.session.between = !!qs.between;
      R.session.compound = spec.mandatoryCompound || spec.compound || null;
    }
    for (const c of R.cars) {
      const wq = qs.cars.get(c.driverId);
      if (!wq || !c.q) continue;
      c.q.elim = !!wq.elim;
      c.q.best = wq.best != null ? wq.best : null;
      c.q.laps = wq.laps || 0;
      c.q.pub.eliminated = !!wq.elim;
      c.q.pub.best = c.q.best;
      c.q.pub.laps = wq.laps || 0;
      c.q.pub.runs = wq.runs || 0;
      if (wq.sets) c.q.pub.sets = { ...wq.sets };
      c.bestLap = c.q.best;
    }
    R.tickAcc = 0.45;
    race.step(0.05);
    return race;
  }

  if (isTimed && world.practice) {
    const ps = world.practice;
    const fullLen = (R.session && R.session.length) || 3600;
    const driveLen = Math.max(60, ps.length || PRACTICE_DURATION);
    const fracElapsed = clamp(1 - (Math.max(0, ps.clock || 0) / driveLen), 0, 1);
    const watchedElapsed = fullLen * fracElapsed;
    if (watchedElapsed > tNow && R.wx && typeof R.wx.step === 'function') {
      const extra = watchedElapsed - tNow;
      const steps = Math.max(1, Math.min(120, Math.ceil(extra / 30)));
      const dt = extra / steps;
      for (let i = 0; i < steps; i++) R.wx.step(dt);
    }
    if (R.session) {
      R.session.index = 0;
      R.session.segment = 'Practice';
      R.session.length = fullLen;
      R.session.clock = Math.max(10, Math.round(fullLen * (1 - fracElapsed)));
      R.session.advance = 0;
      R.session.between = false;
      R.session.compound = null;
    }
    for (const c of R.cars) {
      const wp = ps.cars.get(c.driverId);
      if (!wp || !c.q) continue;
      c.q.best = wp.best != null ? wp.best : null;
      c.q.laps = wp.laps || 0;
      c.q.pub.best = c.q.best;
      c.q.pub.laps = wp.laps || 0;
      c.q.pub.runs = wp.runs || 0;
      if (wp.sets) c.q.pub.sets = { ...wp.sets };
      if (wp.prep) {
        c.q.prep = { setup: wp.prep.setup || 0, knowledge: wp.prep.knowledge || 0, tyreData: wp.prep.tyreData || 0 };
        c.q.pub.prep = { ...c.q.prep };
      }
      if (wp.used && wp.used.length) c.used = wp.used.slice();
      c.bestLap = c.q.best;
      if (c.q.laps > 0 || c.q.best != null) c.ran = true;
    }
    R.tickAcc = 0.45;
    race.step(0.05);
    return race;
  }

  // Race / Sprint hydration
  const started = world.phase === 'racing' || world.phase === 'finished' || tNow > 0.5;
  if (started) {
    R.tGo = 0;
    R.phase = 'racing';
    R.lights = null;
    R.flag = 'green';
  }

  const bySnap = new Map(snap.cars.map(sc => [sc.driverId, sc]));
  const activeRing = [];
  let maxLap = 1;

  for (const c of R.cars) {
    const sc = bySnap.get(c.driverId);
    if (!sc) continue;
    const sClean = safeS(sc.inPit && R.P ? R.P.exitS : sc.s);
    const hw = R.trk && R.trk.halfW ? R.trk.halfW(sClean) : 6;
    const lim = Math.max(0.5, hw - 1.15);
    c.s = sClean;
    c.d = clamp(Number(sc.d) || 0, -lim, lim);
    c.v = sc.out ? 0 : Math.max(12, Number(sc.v) || 35);
    c.tau = R.trk && R.trk.tauOfS ? R.trk.tauOfS(sClean) : 0;
    c.lapsDone = Math.max(0, sc.lapsDone | 0);
    c.prog = c.lapsDone * R.T0 + c.tau;
    c.dist = sc.dist || (c.lapsDone * L + sClean);
    if (c.lapsDone + 1 > maxLap) maxLap = c.lapsDone + 1;

    c.tyre.compound = sc.compound || c.tyre.compound;
    c.tyre.age = Math.max(0, sc.tyreAge || 0);
    c.tyre.eff = Math.max(0, sc.tyreEff != null ? sc.tyreEff : (sc.wear || 0) * Math.max(1, c.rate ? 1 / c.rate : 12));
    c.tyre.temp = 0.82;
    c.tyre.fresh = c.tyre.age === 0;
    c.used = Array.isArray(sc.used) && sc.used.length ? sc.used.slice() : [c.tyre.compound];
    if (Array.isArray(sc.planStints) && sc.planStints.length) {
      c.plan = sc.planStints.map(x => ({ compound: x.compound, laps: x.laps }));
    }
    c.stint = sc.stint || 0;
    c.stintStart = sc.stintStart || 0;
    c.stops = sc.stops || 0;
    c.pace = sc.pace || 'balanced';
    c.energy = sc.energy || 'balanced';
    c.battery = sc.battery != null ? clamp(sc.battery, 0, 1) : 0.85;
    c.fuel = sc.fuel != null ? clamp(sc.fuel, 0.01, 1) : 1;
    c.auto = !!sc.auto;
    if (sc.instr) {
      c.instr.defend = !!sc.instr.defend;
      c.instr.noFight = !!sc.instr.noFight;
      c.instr.kerbs = sc.instr.kerbs !== false;
      c.instr.liftCoast = !!sc.instr.liftCoast;
    }
    c.box = sc.box ? { ...sc.box } : null;
    c.inPit = false;
    c.pit = null;
    c.damage = clamp(sc.damage || 0, 0, 1);
    c.penalty = sc.penalty || 0;
    c.penTotal = sc.penTotal || 0;
    c.strikes = sc.strikes || 0;
    c.bestLap = sc.bestLap != null ? sc.bestLap : null;
    c.lastLap = sc.lastLap != null ? sc.lastLap : null;
    c.lapStartT = Math.max(0, tNow - c.tau);

    if (sc.out) {
      c.out = true;
      c.hidden = true;
      c.ghost = true;
      c.reason = sc.reason || 'Retired';
      c.outLap = sc.outLap || c.lapsDone;
      c.outT = sc.outT || tNow;
      c.outProg = c.prog;
    } else {
      c.out = false;
      c.hidden = false;
      c.ghost = false;
      if (sc.finishT != null) { c.finished = true; c.finishT = sc.finishT; }
      activeRing.push(c);
    }
  }

  R.lap = Math.min(R.N || maxLap, Math.max(1, maxLap));
  activeRing.sort((a, b) => a.s - b.s);
  R.ring.length = 0;
  for (let i = 0; i < activeRing.length; i++) {
    activeRing[i].ri = i;
    R.ring.push(activeRing[i]);
  }

  // Re-deploy active SC / VSC cleanly if the player handed back under neutralised conditions
  if (started && snap.flag === 'sc' && typeof R.deploySC === 'function') {
    R.deploySC('Safety car continues');
  } else if (started && snap.flag === 'vsc' && typeof R.deployVSC === 'function') {
    R.deployVSC('Virtual safety car continues');
  }

  race.step(0.05);
  return race;
}
