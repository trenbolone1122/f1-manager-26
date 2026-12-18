// F1 26 statistical model of a race weekend (career_engineer).
// Pure logic: no DOM, no Three.js. Runs in the browser and under Node (node --experimental-default-type=module).
// Shared by the career (simmed sessions) and the on-track game (AI pace, AI qualifying times, tyre model).
import * as DATA from './data/season.js';

const TEAMS = DATA.TEAMS || [];
const DRIVERS = DATA.DRIVERS || [];
const CALENDAR = DATA.CALENDAR || [];
const POINTS = DATA.POINTS || { race: [25, 18, 15, 12, 10, 8, 6, 4, 2, 1], sprint: [8, 7, 6, 5, 4, 3, 2, 1] };
const teamOf = DATA.teamById || Object.fromEntries(TEAMS.map(t => [t.id, t]));      // live: it also answers for a team founded in a career, once registered
const driverOf = Object.fromEntries(DRIVERS.map(d => [d.id, d]));

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const r3 = (x) => Math.round(x * 1000) / 1000;

// ---------- seeded random numbers ----------
export function hashSeed(...parts) {
  const s = parts.join('|');
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  h ^= h >>> 15; h = Math.imul(h, 2246822507); h ^= h >>> 13; h = Math.imul(h, 3266489909); h ^= h >>> 16;
  return h >>> 0;
}
export function makeRng(seed) {
  let a = (typeof seed === 'number' && isFinite(seed) ? seed : seed == null ? Math.floor(Math.random() * 4294967296) : hashSeed(String(seed))) >>> 0;
  const r = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  let spare = null;
  r.gauss = () => {
    if (spare !== null) { const s = spare; spare = null; return s; }
    let u = 0, v = 0, q = 0;
    do { u = r() * 2 - 1; v = r() * 2 - 1; q = u * u + v * v; } while (q >= 1 || q === 0);
    const m = Math.sqrt(-2 * Math.log(q) / q); spare = v * m; return u * m;
  };
  r.range = (lo, hi) => lo + (hi - lo) * r();
  r.int = (lo, hi) => lo + Math.floor(r() * (hi - lo + 1));
  r.chance = (p) => r() < p;
  r.pick = (arr) => arr[Math.floor(r() * arr.length)];
  return r;
}

// ---------- model constants ----------
export const MODEL = {
  CAR_K: 0.0006,        // lap-time fraction per point of team perf.pace (the scale documented in js/data/season.js)
  DRV_Q: 0.00022,       // lap-time fraction per point of driver pace rating over one lap (20 points = 0.44 %)
  DRV_R: 0.00020,       // same over a race stint (pace, racecraft and tyre rating blended)
  QUALI_REF: -0.0005,   // calibration so that the simulated pole lap averages circuit.targetLap
  RACE_TRIM: 0.018,     // race engine modes, energy saving and tyre management versus a qualifying lap
  FUEL: 0.028,          // full race fuel load versus empty
  Q_EVO: [0.0040, 0.0015, 0],   // Q1 and Q2 are slower than Q3 (track evolution)
  FORM_TEAM: 0.0033,    // weekend-to-weekend spread of a car's pace (1 sigma, capped at 2 sigma): set-up and the day
  FORM_DRIVER: 0.0016,  // weekend-to-weekend spread of a driver's pace (1 sigma, capped at 2 sigma)
  BIAS: 0.0040,          // a car's power-against-downforce character on a power or downforce circuit (track fit, see fitK)
  TYRE_FIT: 0.0015,     // a car's tyre care on a circuit that is hard or easy on tyres (track fit, see fitK)
  GAP_MIN: 0.3,         // closest a following car runs behind another, seconds
  START_SLOT: 0.42,     // seconds between grid slots after the first lap settles
  START_LOSS: 4.0,      // standing start
  SC_PACE: 1.45, SC_CATCH: 1.12, SC_PIT: 0.55,
  RACE_DAY: 0.0022,     // how well a car and driver get the race together on the day (1 sigma, lap-time fraction)
  OFF_DAY: 0.12,        // chance of a compromised race (damage, wrong set-up, a problem carried to the flag)
  MECH_BASE: 0.004, MECH_K: 0.45,   // chance of a mechanical retirement per Grand Prix = MECH_BASE + (1 - reliability) * MECH_K
  CRASH_BASE: 0.016,    // chance of crashing out of a Grand Prix for a perfectly consistent driver, before the circuit factor
  CONTACT: 0.07,        // chance per Grand Prix of contact a car survives with a time loss
};

// Pirelli dry compounds, shared with the on-track game. I and W are kept for colors and later use.
//   pace   lap-time fraction versus a new Soft
//   deg    lap-time fraction lost per lap of age (linear part)
//   life   laps, at full race distance on an average circuit, before the cliff
//   cliffK extra lap-time fraction per (lap past life) squared
//   wear   share of the tyre used per lap (0..1 scale: 1 = worn out), = 1 / (life * WEAR_END)
//   cliff  wear share where the grip falls off (= 1 / WEAR_END)
const WEAR_END = 1.3;
const T = (id, name, color, pace, deg, life, cliffK) => ({ id, name, color, pace, deg, life, cliffK, wear: 1 / (life * WEAR_END), cliff: 1 / WEAR_END });
export const tyreModel = {
  S: T('S', 'Soft', '#E10600', 0, 0.00160, 12, 0.00050),
  M: T('M', 'Medium', '#FFD400', 0.0055, 0.00060, 26, 0.00040),
  H: T('H', 'Hard', '#F2F2F2', 0.0100, 0.00030, 42, 0.00035),
  I: T('I', 'Intermediate', '#43B02A', 0.12, 0.0006, 30, 0.0004),
  W: T('W', 'Wet', '#0067AD', 0.20, 0.0004, 40, 0.0004),
};
const DRY = ['S', 'M', 'H'];
const degK = (tm, age) => { const over = age - tm.life; return tm.deg * age + (over > 0 ? tm.cliffK * over * over : 0); };

// ---------- circuits ----------
// Fallback sim parameters per circuit id: [lengthM, laps, pole lap estimate (s), pit loss (s), overtaking ease 0..1, tyre stress,
// safety car likelihood after a crash 0..1, power sensitivity -1 (downforce) .. +1 (power), crash factor].
// A circuit module's own targetLap / laps / lengthM win over this table, then CALENDAR[].real.poleTime, then the table.
const CIRCUIT_SIM = {
  'albert-park':   [5278, 58, 78.5, 19.0, 0.45, 0.90, 0.60, 0.1, 1.15],
  'shanghai':      [5451, 56, 92.1, 23.0, 0.70, 1.05, 0.40, 0.2, 1.0],
  'suzuka':        [5807, 53, 88.8, 22.5, 0.30, 1.15, 0.40, -0.4, 1.0],
  'miami':         [5412, 57, 87.9, 20.0, 0.55, 0.90, 0.50, 0.2, 1.1],
  'montreal':      [4361, 70, 72.3, 18.5, 0.65, 0.85, 0.70, 0.5, 1.25],
  'monaco':        [3337, 78, 71.3, 20.0, 0.02, 0.60, 0.60, -1.0, 1.35],
  'barcelona':     [4657, 66, 73.0, 22.0, 0.40, 1.15, 0.30, -0.4, 0.9],
  'red-bull-ring': [4326, 71, 65.2, 20.0, 0.75, 0.95, 0.40, 0.5, 1.0],
  'silverstone':   [5891, 52, 86.6, 20.5, 0.60, 1.15, 0.50, -0.2, 1.0],
  'spa':           [7004, 44, 102.5, 18.5, 0.85, 1.10, 0.50, 0.7, 1.05],
  'hungaroring':   [4381, 70, 76.9, 20.5, 0.25, 1.00, 0.25, -0.8, 0.9],
  'zandvoort':     [4259, 72, 70.0, 20.0, 0.25, 1.05, 0.50, -0.6, 1.05],
  'monza':         [5793, 53, 80.3, 24.0, 0.85, 0.80, 0.45, 1.0, 1.0],
  'madring':       [5416, 57, 92.0, 21.0, 0.50, 1.00, 0.50, 0.0, 1.15],
  'baku':          [6003, 51, 103.1, 20.5, 0.80, 0.80, 0.70, 0.7, 1.3],
  'sepang':        [5543, 56, 91.5, 23.0, 0.70, 1.15, 0.40, 0.2, 1.0],
  'sakhir':        [5412, 57, 92.1, 23.0, 0.75, 1.25, 0.35, 0.3, 0.9],
  'jeddah':        [6174, 50, 89.5, 20.0, 0.55, 0.85, 0.75, 0.6, 1.3],
  'marina-bay':    [4927, 62, 90.9, 26.0, 0.20, 0.95, 0.85, -0.7, 1.3],
  'cota':          [5513, 56, 94.3, 20.5, 0.65, 1.10, 0.40, 0.0, 1.0],
  'mexico-city':   [4304, 71, 77.1, 22.0, 0.55, 0.85, 0.40, 0.3, 1.0],
  'interlagos':    [4309, 71, 70.9, 20.5, 0.80, 1.00, 0.65, 0.2, 1.1],
  'las-vegas':     [6201, 50, 94.1, 21.0, 0.85, 0.80, 0.60, 0.9, 1.2],
  'lusail':        [5419, 57, 81.0, 26.0, 0.40, 1.25, 0.40, -0.3, 0.95],
  'yas-marina':    [5281, 58, 83.8, 21.5, 0.55, 0.90, 0.30, 0.1, 0.9],
};
const DEFAULT_SIM = [5300, 57, 85, 21, 0.5, 1, 0.45, 0, 1];
function parseLap(v) {
  if (typeof v === 'number' && isFinite(v) && v > 0) return v;
  if (typeof v === 'string') { const m = v.trim().match(/^(?:(\d+):)?(\d+(?:\.\d+)?)$/); if (m) return (+m[1] || 0) * 60 + +m[2]; }
  return null;
}
// The real 2026 dry pole lap of a round, when the calendar has one.
function realPole(cal) {
  if (!cal) return null;
  if (cal.real && !cal.real.poleWet) { const t = parseLap(cal.real.poleTime); if (t) return t; }
  if (cal.quali && !cal.quali.wet) { const t = parseLap(cal.quali.fastestTime) || parseLap(cal.quali.poleTime); if (t) return t; }
  return null;
}
// Calendar averages of the two circuit features a car is fitted against.
const FIT0 = (() => { const rows = CALENDAR.map(r => CIRCUIT_SIM[r.circuit] || DEFAULT_SIM); const m = (i) => rows.reduce((a, r) => a + r[i], 0) / (rows.length || 1); return { power: m(7), tyre: m(5) }; })();
const infoCache = new Map(); const infoWeak = new WeakMap();
// Accepts a circuit id, a circuit module object, a CALENDAR entry, or an info object. Returns the numbers the sim needs.
export function circuitInfo(circuit) {
  if (circuit && circuit.__sim) return circuit;
  const isObj = circuit && typeof circuit === 'object';
  if (isObj && infoWeak.has(circuit)) return infoWeak.get(circuit);
  const id = isObj ? (typeof circuit.circuit === 'string' ? circuit.circuit : circuit.id) : String(circuit || '');
  if (!isObj && infoCache.has(id)) return infoCache.get(id);
  const row = CIRCUIT_SIM[id] || DEFAULT_SIM;
  const cal = CALENDAR.find(r => r.circuit === id);
  const obj = isObj && typeof circuit.circuit !== 'string' ? circuit : null; // a real circuit module
  const info = {
    __sim: true, id,
    lengthM: (obj && obj.lengthM) || row[0],
    laps: (obj && obj.laps) || (cal && cal.laps) || row[1],
    lap: (obj && parseLap(obj.targetLap)) || realPole(cal) || row[2],
    sprintLaps: (cal && cal.sprintLaps) || 0,
    pitLoss: (obj && obj.sim && obj.sim.pitLoss) || row[3],
    overtake: row[4], tyre: row[5], sc: row[6], power: row[7], crash: row[8],
    fitP: row[7] - FIT0.power, fitT: (row[5] - FIT0.tyre) / 0.25,   // against the calendar average, so a car's fit sums to zero over a season
  };
  if (isObj) infoWeak.set(circuit, info); else infoCache.set(id, info);
  return info;
}

// Lets the app hand over a loaded circuit module so sims by circuit id use its targetLap, laps and length.
export function registerCircuit(circuit) {
  if (!circuit || !circuit.id) return;
  infoCache.delete(circuit.id);
  const base = circuitInfo(circuit.id);
  infoCache.set(circuit.id, { ...base, lengthM: circuit.lengthM || base.lengthM, laps: circuit.laps || base.laps, lap: parseLap(circuit.targetLap) || base.lap });
}

// ---------- entries ----------
// grid: [{ driverId, teamId }] or [driverId]; default is the real 2026 line-up (TEAMS[].drivers).
// overrides: { teams: { [teamId]: { pace, reliability, power, aero, tyreWear } }   absolute perf values replacing TEAMS[].perf fields
//              drivers: { [driverId]: partial or complete driver object }           merged over DRIVERS (a custom driver is a complete object) }
export function buildEntries({ grid, overrides } = {}) {
  const o = overrides || {};
  const seats = (grid && grid.length ? grid : TEAMS.flatMap(t => t.drivers.map(d => ({ driverId: d, teamId: t.id }))))
    .map(g => (typeof g === 'string' ? { driverId: g, teamId: ((o.drivers && o.drivers[g] && o.drivers[g].team) || (driverOf[g] && driverOf[g].team)) } : g));
  const perfOf = (teamId) => ({ pace: 80, reliability: 80, ...((teamOf[teamId] && teamOf[teamId].perf) || {}), ...((o.teams && o.teams[teamId]) || {}) });
  const perfs = {}; for (const s of seats) if (!perfs[s.teamId]) perfs[s.teamId] = perfOf(s.teamId);
  const top = Math.max(100, ...Object.values(perfs).map(p => p.pace)); const ref = gridRef(perfs);
  return seats.map(({ driverId, teamId }) => {
    const base = driverOf[driverId] || {}; const od = (o.drivers && o.drivers[driverId]) || {};
    const d = { ...base, ...od, rating: { ...(base.rating || {}), ...(od.rating || {}) } };
    const team = teamOf[teamId] || {}; const perf = perfs[teamId];
    const ov = d.rating.overall == null ? 80 : d.rating.overall;
    const rt = { pace: d.rating.pace == null ? ov : d.rating.pace, racecraft: d.rating.racecraft == null ? ov : d.rating.racecraft, consistency: d.rating.consistency == null ? ov : d.rating.consistency, tyre: d.rating.tyre == null ? ov : d.rating.tyre };
    const car = (top - perf.pace) * MODEL.CAR_K;
    return {
      driverId, teamId,
      code: d.code || String(driverId).slice(0, 3).toUpperCase(), num: d.num == null ? 0 : d.num, color: team.color || '#888888',
      first: d.first || '', last: d.last || String(driverId), name: `${d.first || ''} ${d.last || driverId}`.trim(),
      paceQ: r3m(car + (100 - rt.pace) * MODEL.DRV_Q),
      paceR: r3m(car + (100 - (0.55 * rt.pace + 0.25 * rt.racecraft + 0.20 * rt.tyre)) * MODEL.DRV_R),
      tyre: rt.tyre / 100, consistency: rt.consistency / 100, racecraft: rt.racecraft / 100,
      reliability: clamp(perf.reliability, 0, 100) / 100,
      // extras used by the model
      ...carTraits(perf, rt.tyre, ref),
    };
  });
}
const r3m = (x) => Math.round(x * 1e6) / 1e6;
// What the race model takes from a car besides its pace.
//   wearK  how fast it wears its tyres (1 = the reference car), with the driver's tyre rating (88 is a driver who changes nothing)
//   bias   power against downforce, -1..+1, measured against the average car of the grid (20 points of power minus aero = 1)
//   care   tyre care, -1..+1, against the average car of the grid (10 points of tyreWear = 1)
// bias and care are relative on purpose: every car has a character, and at any circuit what one car gains the rest of the grid
// loses. buildEntries and trackFit both read the traits from here, so the fit shown to the player cannot drift from the race.
const FIT_SPAN = { bias: 20, care: 10 };
const paOf = (p) => (p && p.power != null && p.aero != null ? p.power - p.aero : null);
const twOf = (p) => (p && p.tyreWear != null ? p.tyreWear : null);
/** The grid a car is measured against: { pa, tw } averages, and { db, dc } so the clamped traits still average zero. perfs: { [teamId]: perf } or [perf]. */
export function gridRef(perfs) {
  const list = (!perfs ? [] : Array.isArray(perfs) ? perfs : Object.values(perfs)).filter(Boolean);
  const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
  const pas = list.map(paOf).filter(v => v != null), tws = list.map(twOf).filter(v => v != null);
  const ref = { pa: pas.length ? mean(pas) : null, tw: tws.length ? mean(tws) : null, db: 0, dc: 0 };
  ref.db = mean(pas.map(v => clamp((v - ref.pa) / FIT_SPAN.bias, -1, 1))); ref.dc = mean(tws.map(v => clamp((v - ref.tw) / FIT_SPAN.care, -1, 1)));
  return ref;
}
export function carTraits(perf, driverTyre = 88, ref = null) {
  const p = perf || {}; const tyreWear = p.tyreWear == null ? 85 : p.tyreWear; const pa = paOf(p), tw = twOf(p);
  return {
    wearK: r3(clamp(1 + (85 - tyreWear) * 0.004 + (88 - driverTyre) * 0.004, 0.8, 1.25)),
    bias: ref && pa != null && ref.pa != null ? r3m(clamp((pa - ref.pa) / FIT_SPAN.bias, -1, 1) - ref.db) : 0,
    care: ref && tw != null && ref.tw != null ? r3m(clamp((tw - ref.tw) / FIT_SPAN.care, -1, 1) - ref.dc) : 0,
  };
}
/** Lap-time fraction a car gains at a circuit from its character: the one place the race model's track fit is computed. */
export const fitK = (info, e) => (e.bias || 0) * info.fitP * MODEL.BIAS + (e.care || 0) * info.fitT * MODEL.TYRE_FIT;
// A weekend's form: the same seed gives the same small pace offsets, so qualifying, the race and the on-track AI agree with each other.
// The car part of a weekend's form for one team, as a lap-time fraction (positive = slower): set-up and the day, the same for
// both cars and for every session of the weekend. Known once the weekend's seed is; times the reference lap it is seconds a lap.
export const teamForm = (seed, teamId, team = MODEL.FORM_TEAM) => clamp(makeRng(hashSeed(seed, 'team', teamId)).gauss(), -2, 2) * team;
export function applyForm(entries, seed, { team = MODEL.FORM_TEAM, driver = MODEL.FORM_DRIVER } = {}) {
  const tf = {};
  return entries.map((e) => {
    if (tf[e.teamId] == null) tf[e.teamId] = teamForm(seed, e.teamId, team);
    const df = clamp(makeRng(hashSeed(seed, 'drv', e.driverId)).gauss(), -2, 2) * driver;
    const f = tf[e.teamId] + df;
    return { ...e, paceQ: r3m(e.paceQ + f), paceR: r3m(e.paceR + f), form: r3m(f) };
  });
}

// AI lap-time handicap for the on-track game: fraction added to AI lap times. 100 = full pace, 50 = about 3 % slower, 0 = about 9 % slower.
export function aiPaceOffset(difficulty = 100) {
  const x = 1 - clamp(difficulty, 0, 100) / 100;
  return r3m(0.045 * x + 0.045 * x * x);
}

// ---------- lap time ----------
function lapFactor(info, e, compound, effAge, fuel, race) {
  const tm = tyreModel[compound] || tyreModel.M;
  let k = 1 + (race ? e.paceR + MODEL.RACE_TRIM : e.paceQ - MODEL.QUALI_REF) + tm.pace + degK(tm, effAge) + fuel * MODEL.FUEL;
  k -= fitK(info, e);
  return k;
}
// Expected lap time in seconds, without random noise.
// compound 'S'|'M'|'H', tyreAge in laps on this set, fuel 0..1 (share of a full race fuel load; default 0 in quali, 0.5 in race)
// or fuelLaps (laps of fuel on board, converted with the real race distance), wearScale multiplies tyre age for shortened races
// (see wearScaleFor), difficulty (optional) applies aiPaceOffset.
export function lapTime(circuit, entry, { compound = 'S', tyreAge = 0, fuel, fuelLaps, mode = 'quali', wearScale = 1, difficulty } = {}) {
  const info = circuitInfo(circuit); const race = mode === 'race';
  const f = fuel != null ? clamp(fuel, 0, 1) : fuelLaps != null ? clamp(fuelLaps / info.laps, 0, 1) : (race ? 0.5 : 0);
  const t = info.lap * lapFactor(info, entry, compound, tyreAge * wearScale * info.tyre * (entry.wearK || 1), f, race);
  return difficulty == null ? t : t * (1 + aiPaceOffset(difficulty));
}

// Tyre condition for the on-track game and the HUD: wear 0 (new) .. 1 (gone), delta = lap-time fraction lost to age (compound offset not included).
export function tyreState(compound, tyreAge, { circuit, wearScale = 1, entry } = {}) {
  const tm = tyreModel[compound] || tyreModel.M;
  const age = tyreAge * wearScale * (circuit ? circuitInfo(circuit).tyre : 1) * ((entry && entry.wearK) || 1);
  return { wear: clamp(age * tm.wear, 0, 1), delta: degK(tm, age), pace: tm.pace, pastCliff: age > tm.life, age };
}

// Race distance in laps for a career race-length setting. Sprint = a third of that, at least 3 laps.
export function raceLaps(circuit, raceLength = 'full', { sprint = false } = {}) {
  const info = circuitInfo(circuit); const real = info.laps;
  const gp = raceLength === 'short' ? 5 : raceLength === 'medium' ? Math.max(5, Math.round(real * 0.25)) : raceLength === 'long' ? Math.max(5, Math.round(real * 0.5)) : real;
  if (sprint && gp === real && info.sprintLaps) return info.sprintLaps; // the real 100 km sprint distance
  return sprint ? Math.max(3, Math.round(gp / 3)) : gp;
}
// How many real laps of tyre wear one lap of a shortened race stands for, so a 5-lap race still asks for the real strategy.
export function wearScaleFor(circuit, laps, sprint = false) {
  const info = circuitInfo(circuit); const real = sprint ? (info.sprintLaps || info.laps / 3) : info.laps;
  return clamp(real / Math.max(1, laps), 1, 16);
}

// ---------- strategy ----------
const planCache = new Map();
// Ranked pit strategies for a race: [{ seq:['M','H'], stops:[22], cost }] with cost in seconds versus an ideal no-wear race.
// A Grand Prix must use two different dry compounds (so at least one stop); a sprint has no mandatory stop.
export function planStrategies(circuit, laps, { sprint = false, wearScale } = {}) {
  const info = circuitInfo(circuit); const N = Math.max(1, laps | 0);
  const ws = wearScale == null ? wearScaleFor(info, N, sprint) : wearScale;
  const key = `${info.id}|${info.lap}|${info.pitLoss}|${N}|${ws}|${sprint}`;
  if (planCache.has(key)) return planCache.get(key);
  const P = {};
  for (const c of DRY) { const tm = tyreModel[c]; const a = new Float64Array(N + 1); for (let j = 0; j < N; j++) a[j + 1] = a[j] + tm.pace + degK(tm, j * ws * info.tyre); P[c] = a; }
  const pit = info.pitLoss / info.lap; const out = [];
  if (sprint || N < 2) for (const a of DRY) out.push({ seq: [a], stops: [], cost: P[a][N] });
  if (N >= 2) {
    for (const a of DRY) for (const b of DRY) {
      if (a === b && !sprint) continue;
      let best = Infinity, bl = 1;
      for (let l = 1; l < N; l++) { const c = P[a][l] + P[b][N - l]; if (c < best) { best = c; bl = l; } }
      out.push({ seq: [a, b], stops: [bl], cost: best + pit });
    }
  }
  if (N >= 3) {
    const step = N > 40 ? 2 : 1;
    for (const a of DRY) for (const b of DRY) for (const c of DRY) {
      if (a === b && b === c && !sprint) continue;
      let best = Infinity, b1 = 1, b2 = 2;
      for (let l1 = 1; l1 < N - 1; l1 += step) for (let l2 = l1 + 1; l2 < N; l2 += step) {
        const v = P[a][l1] + P[b][l2 - l1] + P[c][N - l2]; if (v < best) { best = v; b1 = l1; b2 = l2; }
      }
      out.push({ seq: [a, b, c], stops: [b1, b2], cost: best + 2 * pit });
    }
  }
  for (const s of out) s.cost = r3(s.cost * info.lap);
  out.sort((x, y) => x.cost - y.cost);
  const res = out.slice(0, 10);
  if (planCache.size > 400) planCache.clear();
  planCache.set(key, res);
  return res;
}
// Seconds lost to the tyres on one lap: compound offset plus wear, for a set that has `age` laps on it (race laps, scaled by wearScale).
// Used by js/strategy.js to rate real-world plans and to re-plan during a race.
export function tyreLapCost(circuit, compound, age, wearScale = 1) {
  const info = circuitInfo(circuit); const tm = tyreModel[compound] || tyreModel.M;
  return (tm.pace + degK(tm, Math.max(0, age) * wearScale * info.tyre)) * info.lap;
}
// Cost in seconds of one given strategy, in the same units as planStrategies: seq = compounds in order,
// stops = the laps at whose end the car boxes (one fewer than seq).
export function strategyCost(circuit, laps, seq, stops = [], { wearScale } = {}) {
  const info = circuitInfo(circuit); const N = Math.max(1, laps | 0);
  const ws = wearScale == null ? wearScaleFor(info, N, false) : wearScale;
  let cost = 0, from = 0;
  for (let i = 0; i < seq.length; i++) {
    const to = i < stops.length ? stops[i] : N; const tm = tyreModel[seq[i]] || tyreModel.M;
    for (let j = 0; j < to - from; j++) cost += tm.pace + degK(tm, j * ws * info.tyre);
    from = to;
  }
  return r3(cost * info.lap + Math.min(stops.length, seq.length - 1) * info.pitLoss);
}

// ---------- track fit ----------
// Why a car is quicker at one circuit than at another: the systematic car-against-circuit terms of the race model, in seconds a
// lap, by cause. Nothing here is random and nothing is drawn: set-up, the drivers and the day come on top (FORM_TEAM, RACE_DAY).
//   straights  the car's power-against-downforce character (bias) against the circuit's power sensitivity. The same in
//              qualifying and in the race (fitK, used by lapFactor here and paceK in js/race/model.js).
//   tyres      the car's tyre care against the circuit's tyre stress. Two parts: a car that is kind to its tyres keeps them alive
//              where they are worked hard and is slow to warm them where they are not (care, in fitK, qualifying and race); and
//              over a stint it wears them more slowly (wearK), the average over a Grand Prix on the best plan for that wear rate
//              against the best plan of the reference car (race only).
// Both traits are measured against the average car of the grid and both circuit features against the calendar average, so at
// any circuit the grid's fits add up to zero, and so do one car's fits over a season (the stint wear part aside, a few thousandths).
export const FIT_TERMS = [
  { id: 'straights', label: 'Straights against corners', session: 'both' },
  { id: 'tyres', label: 'Tyre care against tyre stress', session: 'both' },
];
const r4 = (x) => Math.round(x * 1e4) / 1e4;
const stintCost = (info, wearK) => planStrategies(info, info.laps, { wearScale: wearK })[0].cost;
// The terms of one car at one circuit, unrounded, seconds a lap gained.
function fitRaw(info, tr) {
  const straights = tr.bias * info.fitP * MODEL.BIAS * info.lap, care = tr.care * info.fitT * MODEL.TYRE_FIT * info.lap;
  return { straights: { quali: straights, race: straights }, tyres: { quali: care, race: care + (stintCost(info, 1) - stintCost(info, tr.wearK)) / info.laps } };
}
const perfList = (grid) => (!grid ? [] : Array.isArray(grid) ? grid : Object.values(grid)).filter(Boolean);
/** What a circuit asks of a car, in plain numbers: power -1 (downforce circuit) .. +1 (power circuit), tyre stress (1 = average), overtaking ease 0..1. */
export function circuitCharacter(circuit) {
  const info = circuitInfo(circuit);
  return { id: info.id, lap: info.lap, laps: info.laps, power: info.power, tyre: info.tyre, overtake: info.overtake, powerRel: r4(info.fitP), tyreRel: r4(info.fitT * 0.25) };
}
/**
 * Seconds a lap a car gains (+) or loses (-) at a circuit against the average car of the grid, by cause. Pure.
 *   perf     { power, aero, tyreWear } as handed to buildEntries (pace and reliability are not circuit dependent and are ignored)
 *   circuit  id, CALENDAR entry, circuit module or circuitInfo
 *   grid     { [teamId]: perf } or [perf]: the grid the car races in. Needed: a car's character is what it has against the others.
 *   driverTyre  a driver's tyre rating, to include him in the wear rate; the default is a driver who changes nothing
 * Returns { circuit, lap, laps, character, car: { bias, care, wearK }, against: 'grid'|'reference',
 *           terms: [{ id, label, session, quali, race, gain }], by: { [id]: gain }, quali, race, total }.
 * gain and total are race pace (the average lap of a Grand Prix); quali is one lap in qualifying.
 */
export function trackFit(perf, circuit, { grid, driverTyre } = {}) {
  const info = circuitInfo(circuit); const list = perfList(grid); const ref = list.length ? gridRef(list) : null;
  const tr = carTraits(perf, driverTyre == null ? 88 : driverTyre, ref);
  const raw = fitRaw(info, tr); const mean = {};
  for (const t of FIT_TERMS) mean[t.id] = { quali: 0, race: 0 };
  for (const p of list) { const g = fitRaw(info, carTraits(p, 88, ref)); for (const t of FIT_TERMS) { mean[t.id].quali += g[t.id].quali / list.length; mean[t.id].race += g[t.id].race / list.length; } }
  const terms = FIT_TERMS.map(t => { const q = r4(raw[t.id].quali - mean[t.id].quali), r = r4(raw[t.id].race - mean[t.id].race); return { id: t.id, label: t.label, session: t.session, quali: q, race: r, gain: r }; });
  const by = {}; for (const t of terms) by[t.id] = t.gain;
  const race = r4(terms.reduce((a, t) => a + t.race, 0));
  return {
    circuit: info.id, lap: info.lap, laps: info.laps, character: circuitCharacter(info), car: tr, against: list.length ? 'grid' : 'reference',
    terms, by, quali: r4(terms.reduce((a, t) => a + t.quali, 0)), race, total: race,
  };
}
/**
 * Every car of a grid at one circuit, quickest first: [{ teamId, pace, fit, quali, by, gap, rank }].
 *   pace  seconds a lap behind the best car of the grid from car pace alone (the same at every circuit, in percent)
 *   fit   trackFit(...).total against this grid; quali the same for one lap; by the split
 *   gap   seconds a lap behind the quickest car at this circuit, pace and fit together (race pace); rank from it
 */
export function trackFitGrid(grid, circuit) {
  const info = circuitInfo(circuit); const ids = Object.keys(grid || {});
  const top = Math.max(100, ...ids.map(id => (grid[id].pace == null ? 80 : grid[id].pace)));
  const rows = ids.map((teamId) => {
    const f = trackFit(grid[teamId], info, { grid });
    return { teamId, pace: r4((top - (grid[teamId].pace == null ? 80 : grid[teamId].pace)) * MODEL.CAR_K * info.lap), fit: f.total, quali: f.quali, by: f.by };
  });
  const best = Math.min(...rows.map(r => r.pace - r.fit));
  for (const r of rows) r.gap = r4(r.pace - r.fit - best);
  rows.sort((a, b) => a.gap - b.gap || (a.teamId < b.teamId ? -1 : 1));
  rows.forEach((r, i) => { r.rank = i + 1; });
  return rows;
}
/**
 * One car over a list of circuits: { rows: [{ circuit, total, quali, by, rel }], mean, best, worst, spread }.
 * rel is the fit against the car's own average over these circuits; spread is best minus worst, seconds a lap.
 */
export function trackFitSeason(perf, circuits, opts = {}) {
  const rows = (circuits || []).map((c) => { const f = trackFit(perf, c, opts); return { circuit: f.circuit, total: f.total, quali: f.quali, by: f.by }; });
  const mean = rows.length ? r4(rows.reduce((a, r) => a + r.total, 0) / rows.length) : 0;
  for (const r of rows) r.rel = r4(r.total - mean);
  const sorted = rows.slice().sort((a, b) => b.total - a.total);
  return { rows, mean, best: sorted[0] || null, worst: sorted[sorted.length - 1] || null, spread: rows.length ? r4(sorted[0].total - sorted[sorted.length - 1].total) : 0 };
}
function pickStrategy(list, rng, N) {
  const best = list[0].cost; const tau = 2.5;
  // starting a Grand Prix on the Hard gives away grip off the line: the alternative strategy, picked less often
  const w = list.map(s => (s.cost - best > 12 ? 0 : Math.exp(-(s.cost - best) / tau) * (s.seq[0] === 'H' && s.seq.length > 1 ? 0.45 : 1)));
  let x = rng() * w.reduce((a, b) => a + b, 0), i = 0;
  for (; i < w.length - 1; i++) { x -= w[i]; if (x <= 0) break; }
  const s = list[i]; const j = Math.max(0.6, N * 0.035);
  let prev = 0;
  const stops = s.stops.map((l, k) => { const v = clamp(Math.round(l + rng.gauss() * j), prev + 1, N - (s.stops.length - k)); prev = v; return v; });
  return { seq: s.seq.slice(), stops };
}
function compoundFor(info, ws, lapsLeft, wearK) {
  const need = lapsLeft * ws * info.tyre * wearK;
  return need <= tyreModel.S.life * 1.05 ? 'S' : need <= tyreModel.M.life * 1.1 ? 'M' : 'H';
}

// ---------- qualifying ----------
function qualiSpec(n, format, sprint) {
  const p = sprint ? 'SQ' : 'Q';
  if (format === 'oneShot' || n <= 10) return [{ name: sprint ? 'SQ' : 'Q', key: 'q1', evo: 0, runs: 1, compound: 'S', advance: 0 }];
  const cut = Math.ceil((n - 10) / 2);
  return [
    { name: p + '1', key: 'q1', evo: MODEL.Q_EVO[0], runs: 2, compound: sprint ? 'M' : 'S', advance: n - cut },
    { name: p + '2', key: 'q2', evo: MODEL.Q_EVO[1], runs: 2, compound: sprint ? 'M' : 'S', advance: 10 },
    { name: p + '3', key: 'q3', evo: MODEL.Q_EVO[2], runs: sprint ? 1 : 2, compound: 'S', advance: 0 },
  ];
}
function fixedFor(fixed, driverId, spec) {
  if (!fixed || !(driverId in fixed)) return undefined;
  const v = fixed[driverId];
  if (v && typeof v === 'object') {
    for (const k of [spec.name, spec.name.toLowerCase(), spec.key, spec.key.toUpperCase()]) if (k in v) return v[k];
    return undefined;
  }
  return v; // number or null for every segment this driver takes part in
}
// Every driver's laps in a segment come from their own seeded stream, so the same seed gives the same AI times however often it is called
// and whatever the player's own laps were.
function runSegment(info, list, spec, seed, fixed, aiOffset) {
  const times = list.map((e) => {
    const fx = fixedFor(fixed, e.driverId, spec);
    if (fx !== undefined) return { driverId: e.driverId, time: typeof fx === 'number' && isFinite(fx) && fx > 0 ? r3(fx) : null, fixed: true, k: e.paceQ };
    const rng = makeRng(hashSeed(seed, spec.name, e.driverId));
    const base = info.lap * (lapFactor(info, e, spec.compound, 0, 0, false) + spec.evo) * (1 + (aiOffset || 0));
    const sigma = 0.0009 + (1 - e.consistency) * 0.006;
    let best = null;
    for (let i = 0; i < spec.runs; i++) {
      if (rng() < 0.03) continue; // traffic, a yellow flag or a lock-up: no time on this run
      let err = Math.abs(rng.gauss()) * sigma;
      if (rng() < 0.05) err += rng() * 0.006; // a scrappy lap
      const t = base * (1 + err) * (i === 0 && spec.runs > 1 ? 1.0012 : 1);
      if (best === null || t < best) best = t;
    }
    if (best === null && rng() < 0.9) best = base * (1 + 0.004 + Math.abs(rng.gauss()) * sigma * 2); // a banker lap from earlier in the segment
    return { driverId: e.driverId, time: best === null ? null : r3(best), k: e.paceQ };
  });
  times.sort((a, b) => (a.time === null) - (b.time === null) || (a.time === null ? (a.fixed ? 1 : 0) - (b.fixed ? 1 : 0) || a.k - b.k : a.time - b.time));
  const eliminated = spec.advance > 0 ? times.slice(spec.advance).map(t => t.driverId) : [];
  return { name: spec.name, key: spec.key, times: times.map(t => ({ driverId: t.driverId, time: t.time })), eliminated };
}

// One qualifying segment, for the on-track game: who is in it, their times, who goes out.
// index 0|1|2 (Q1|Q2|Q3). entries = the cars taking part in this segment. total = number of cars in the session (default entries.length when index is 0).
export function simulateQualiSegment({ circuit, entries, index = 0, total, format = 'full', sprint = false, fixed, seed, aiOffset }) {
  const spec = qualiSpec(total || (index === 0 ? entries.length : 22), format, sprint)[index];
  if (!spec) throw new Error('No such qualifying segment.');
  return runSegment(circuitInfo(circuit), entries, spec, seed == null ? Math.floor(Math.random() * 4294967296) : seed, fixed, aiOffset);
}

// Builds the QualiResult from finished segments (in order). Used by simulateQualifying and by the on-track game after a played session.
export function assembleQualifying({ circuit, entries, segments, sprint = false, completed = true, playerDriverId }) {
  const info = circuitInfo(circuit); const byId = new Map(entries.map(e => [e.driverId, e]));
  const rows = new Map(entries.map(e => [e.driverId, { driverId: e.driverId, teamId: e.teamId, pos: 0, grid: 0, laps: 0, time: null, gap: null, best: null, q1: null, q2: null, q3: null, pits: 0, tyres: ['S'], status: 'FIN', penalty: 0, points: 0 }]));
  const order = []; const placed = new Set();
  segments.forEach((seg, i) => {
    for (const t of seg.times) { const r = rows.get(t.driverId); if (!r) continue; r['q' + (i + 1)] = t.time; if (t.time != null) { r.laps++; r.time = t.time; if (r.best === null || t.time < r.best) r.best = t.time; } else r.time = null; }
  });
  for (let i = segments.length - 1; i >= 0; i--) {
    const seg = segments[i];
    const ids = i === segments.length - 1 ? seg.times.map(t => t.driverId) : seg.eliminated;
    for (const id of ids) if (rows.has(id) && !placed.has(id)) { placed.add(id); order.push(id); }
  }
  for (const e of entries) if (!placed.has(e.driverId)) order.push(e.driverId);
  const classification = order.map((id, i) => { const r = rows.get(id); r.pos = r.grid = i + 1; return r; });
  const pole = classification[0] && classification[0].time;
  for (const r of classification) r.gap = r.time != null && pole != null ? r3(r.time - pole) : null;
  let fl = null; for (const r of classification) if (r.best != null && (!fl || r.best < fl.time)) fl = { driverId: r.driverId, time: r.best, lap: 0 };
  const res = { type: sprint ? 'sprintQuali' : 'quali', circuitId: info.id, completed, laps: 0, classification, fastestLap: fl, segments: segments.map(s => ({ name: s.name, times: s.times, eliminated: s.eliminated })) };
  if (playerDriverId && byId.has(playerDriverId)) { const r = rows.get(playerDriverId); res.player = { driverId: playerDriverId, pos: r.pos, best: r.best }; }
  return res;
}

// 2026 format with 22 cars: Q1 22 to 16, Q2 16 to 10, Q3 for the top 10; with a twelfth team 24 to 17 to 10 (SQ1/SQ2/SQ3 for a sprint). format 'oneShot' = one lap each.
// fixed: { driverId: seconds | null } or { driverId: { Q1: s, Q2: s|null, Q3: s } } for laps the player actually drove.
// A fixed driver without a time in a segment is classified last of that segment. aiOffset: fraction added to every simulated lap.
export function simulateQualifying({ circuit, entries, format = 'full', sprint = false, fixed, seed, aiOffset, playerDriverId }) {
  const info = circuitInfo(circuit); const sd = seed == null ? Math.floor(Math.random() * 4294967296) : seed;
  const specs = qualiSpec(entries.length, format, sprint);
  const byId = new Map(entries.map(e => [e.driverId, e]));
  let list = entries.slice(); const segments = [];
  for (const spec of specs) {
    const seg = runSegment(info, list, spec, sd, fixed, aiOffset);
    segments.push(seg);
    const out = new Set(seg.eliminated);
    list = seg.times.filter(t => !out.has(t.driverId)).map(t => byId.get(t.driverId));
  }
  return assembleQualifying({ circuit: info, entries, segments, sprint, playerDriverId });
}

// ---------- race ----------
function passProb(delta, ease, att, def) {
  const x = ease * (0.10 + 0.85 * Math.min(delta, 2.5)) * clamp(1 + 2.5 * (att.racecraft - def.racecraft), 0.5, 1.6);
  return 1 - Math.exp(-Math.max(0.004, x));
}

// Saved stints belong to a single car. Keep the same stop fractions if the manager changed
// race distance after planning, without mutating the saved laps or dropping the final stint.
export function raceStints(list, laps) {
  if (!Array.isArray(list) || !list.length || list.length > Math.min(6, laps) ||
      !list.every(s => s && typeof s.compound === 'string' && Object.hasOwn(tyreModel, s.compound) && Number.isInteger(s.laps) && s.laps > 0 && s.laps <= 1000)) return null;
  const total = list.reduce((a, s) => a + s.laps, 0);
  let done = 0, from = 0;
  return list.map((s, i) => {
    done += s.laps;
    const end = clamp(Math.round(done * laps / total), from + 1, laps - list.length + i + 1);
    const stint = { compound: s.compound, laps: end - from };
    from = end; return stint;
  });
}

// Lap-by-lap race. grid: [driverId] in starting order (default: by paceQ). laps: race distance (default real distance, or a third for a sprint).
// Returns the SessionResult of the contract, plus events (DNFs, safety cars, penalties), overtakes and safetyCars counts.
export function simulateRace({ circuit, entries, grid, laps, sprint = false, seed, wearScale, playerDriverId, plans: savedPlans }) {
  const info = circuitInfo(circuit); const rng = makeRng(seed);
  const N = Math.max(1, Math.round(laps || (sprint ? (info.sprintLaps || Math.max(3, Math.round(info.laps / 3))) : info.laps)));
  const ws = wearScale == null ? wearScaleFor(info, N, sprint) : wearScale;
  const byId = new Map(entries.map(e => [e.driverId, e]));
  const order0 = []; const seen = new Set();
  for (const id of grid || []) if (byId.has(id) && !seen.has(id)) { seen.add(id); order0.push(id); }
  for (const e of entries.slice().sort((a, b) => a.paceQ - b.paceQ)) if (!seen.has(e.driverId)) { seen.add(e.driverId); order0.push(e.driverId); }
  const plans = planStrategies(info, N, { sprint, wearScale: ws });
  const dist = sprint ? 0.4 : 1; // a sprint is a third of the distance: fewer failures and incidents
  const events = []; let overtakes = 0, safetyCars = 0;

  const cars = order0.map((id, i) => {
    const e = byId.get(id); const plan = pickStrategy(plans, rng, N);
    const saved = savedPlans && raceStints(savedPlans[id], N);
    if (saved) {
      let end = 0;
      plan.seq = saved.map(s => s.compound);
      plan.stops = saved.slice(0, -1).map(s => (end += s.laps));
    }
    return {
      e, id, grid: i + 1, t: i * MODEL.START_SLOT + rng.gauss() * (0.25 + (1 - e.racecraft) * 1.5), cum: new Float64Array(N + 1),
      compound: plan.seq[0], age: 0, plan, stint: 0, pitLaps: [], tyres: [plan.seq[0]], out: false, outLap: 0, why: '', penalty: 0, best: Infinity,
      pm: clamp(MODEL.MECH_BASE + (1 - e.reliability) * MODEL.MECH_K, 0.003, 0.5) * dist,
      pc: clamp(MODEL.CRASH_BASE + (1 - e.consistency) * 0.08 + (1 - e.racecraft) * 0.04, 0.008, 0.2) * info.crash * dist,
      day: clamp(rng.gauss(), -2, 2) * MODEL.RACE_DAY + (rng() < MODEL.OFF_DAY * (sprint ? 0.5 : 1) ? rng.range(0.002, 0.008) : 0),
      sigma: 0.0014 + (1 - e.consistency) * 0.006, pMistake: 0.003 + (1 - e.consistency) * 0.03,
      lt: 0, end: 0, pitNow: false, free: false,
    };
  });
  const minT = Math.min(...cars.map(c => c.t)); for (const c of cars) { c.t -= minT; c.cum[0] = c.t; }

  let sc = 0, scPending = 0, scJustOut = false; let fastest = null;
  const scLen = clamp(Math.round(N * 0.07), 1, 4);
  for (let lap = 1; lap <= N; lap++) {
    const running = cars.filter(c => !c.out).sort((a, b) => a.t - b.t);
    if (!running.length) break;
    if (scPending > 0 && sc === 0) { sc = scPending; scPending = 0; scJustOut = true; safetyCars++; events.push({ lap, type: 'SC' }); } else scJustOut = false;
    const underSC = sc > 0; const fuel = 1 - (lap - 0.5) / N; const left = N - lap;
    // 1. retirements, raw lap times, pit decisions
    for (let i = 0; i < running.length; i++) {
      const c = running[i]; const e = c.e; c.free = false; c.pitNow = false;
      const pMech = c.pm / N; const pCrash = underSC ? 0 : (N === 1 ? c.pc : lap === 1 ? c.pc * 0.25 : c.pc * 0.75 / (N - 1));
      const x = rng();
      if (x < pMech + pCrash) {
        const crash = x >= pMech;
        c.out = true; c.outLap = lap - 1; c.why = crash ? 'Accident' : 'Mechanical';
        events.push({ lap, type: 'DNF', driverId: c.id, text: c.why });
        if (crash && rng() < 0.22) { // someone else is caught up in it
          const o = running[i + (i > 0 && rng() < 0.5 ? -1 : 1)] || running[i - 1];
          if (o && !o.out) {
            if (rng() < 0.25) { o.out = true; o.outLap = lap - 1; o.why = 'Collision'; events.push({ lap, type: 'DNF', driverId: o.id, text: o.why }); }
            else o.damage = (o.damage || 0) + rng.range(4, 22);
          }
        }
        if (sc === 0 && scPending === 0 && left >= 2 && safetyCars < 2 && rng() < (crash ? info.sc : info.sc * 0.3)) scPending = scLen;
        continue;
      }
      const eff = c.age * ws * info.tyre * e.wearK;
      const base = info.lap * (lapFactor(info, e, c.compound, eff, fuel, true) + c.day);
      let lt = base * (1 + rng.gauss() * c.sigma);
      if (rng() < c.pMistake) lt += 0.7 + rng() * rng() * 5;
      if (lap === 1) lt += MODEL.START_LOSS;
      if (c.damage) { lt += c.damage; c.damage = 0; c.free = true; }
      if (!underSC && !sprint && rng() < MODEL.CONTACT * info.crash / N) { // contact that both cars survive
        const o = running[i - 1] || running[i + 1]; lt += rng() < 0.35 ? rng.range(8, 30) : rng.range(1, 5); c.free = true;
        if (o && !o.out) o.damage = (o.damage || 0) + rng.range(1, 5);
        if (rng() < 0.3) { const p = rng() < 0.2 ? 10 : 5; c.penalty += p; events.push({ lap, type: 'PEN', driverId: c.id, text: `${p} s, causing a collision` }); }
      }
      if (!underSC && rng() < 0.012 * dist / N) { c.penalty += 5; events.push({ lap, type: 'PEN', driverId: c.id, text: '5 s, track limits' }); }
      // pit at the end of this lap?
      const tm = tyreModel[c.compound]; const nextStop = c.plan.stops[c.stint];
      if (left >= 1) {
        if (nextStop === lap) c.pitNow = true;
        else if (scJustOut && nextStop != null && (nextStop - lap <= Math.max(2, N * 0.3) || eff > tm.life * 0.45)) c.pitNow = true;
        else if (scJustOut && nextStop == null && left >= Math.max(3, N * 0.25) && eff > tm.life * 0.5 && rng() < 0.45) { c.pitNow = true; c.plan.seq.push(compoundFor(info, ws, left, e.wearK)); c.plan.stops.push(lap); }
        else if (!underSC && eff > tm.life * 1.2 && left >= 3 && (nextStop == null || nextStop - lap > 2)) {
          c.pitNow = true;
          if (nextStop == null) { c.plan.seq.push(compoundFor(info, ws, left, e.wearK)); c.plan.stops.push(lap); }
        }
      }
      c.raw = lt; c.base = base;
    }
    const live = running.filter(c => !c.out);
    if (!live.length) break;
    // 2. resolve the lap on track
    if (underSC) {
      const lead = live[0]; const catchLap = lead.base * MODEL.SC_CATCH;
      for (const c of live) c.end = c.t + catchLap + (c.pitNow ? info.pitLoss * MODEL.SC_PIT + Math.abs(rng.gauss()) * 0.5 : 0);
      const q = live.slice().sort((a, b) => a.end - b.end);
      let prev = lead.t + lead.base * MODEL.SC_PACE - 0.75;
      for (const c of q) { c.end = Math.max(c.end, prev + 0.6 + rng() * 0.3); prev = c.end; }
    } else {
      const done = [];
      for (const c of live) {
        let end = c.t + c.raw;
        if (c.pitNow) { end += info.pitLoss + rng.gauss() * 0.35 + (rng() < 0.04 ? rng.range(2, 8) : 0); c.free = true; }
        let at = done.length; // index where c goes in `done` (sorted by end, ascending)
        if (lap > 1 && !c.free) {
          for (let i = done.length - 1; i >= 0; i--) {
            const a = done[i];
            if (a.end + MODEL.GAP_MIN <= end) break;
            if (a.free) { if (a.end > end) at = i; continue; }
            const delta = a.end + MODEL.GAP_MIN - end;
            if (rng() < passProb(delta, info.overtake, c.e, a.e)) {
              overtakes++; end += 0.15; at = i;
              if (end > a.end - 0.2) { a.end = end + 0.25; for (let j = i + 1; j < done.length; j++) if (done[j].end < done[j - 1].end + 0.2) done[j].end = done[j - 1].end + 0.2; }
            } else {
              end = a.end + 0.3 + rng() * 0.4; c.age += 0.12; at = i + 1;
              let p = end; for (let j = i + 1; j < done.length; j++) { if (done[j].end < p + 0.2) done[j].end = p + 0.2; p = done[j].end; }
              break;
            }
          }
        } else { while (at > 0 && done[at - 1].end > end) at--; }
        c.end = end; done.splice(at, 0, c);
      }
    }
    // 3. commit
    for (const c of live) {
      const lt = c.end - c.t; c.t = c.end; c.cum[lap] = c.t;
      if (!underSC && lap > 1 && !c.pitNow && lt < c.best) c.best = lt;
      if (!underSC && lap > 1 && !c.pitNow && (!fastest || lt < fastest.time)) fastest = { driverId: c.id, time: lt, lap };
      c.age += underSC ? 0.35 : 1;
      if (c.pitNow) {
        const nextStop = c.plan.stops[c.stint];
        if (nextStop !== lap) { if (nextStop != null) c.plan.stops[c.stint] = lap; }
        c.stint++; c.compound = c.plan.seq[c.stint] || compoundFor(info, ws, left, c.e.wearK); c.age = 0;
        c.pitLaps.push(lap); c.tyres.push(c.compound);
      }
    }
    if (sc > 0) sc--;
  }

  // classification: the race ends for everyone at the first line crossing after the winner's
  const fin = cars.filter(c => !c.out);
  const tLead = fin.length ? Math.min(...fin.map(c => c.cum[N])) : 0;
  for (const c of fin) {
    let done = N; for (let i = 1; i <= N; i++) if (c.cum[i] >= tLead) { done = i; break; }
    c.laps = done; c.time = c.cum[done];
  }
  // in a Grand Prix a finisher who never used a second compound cannot happen with these plans, but keep the rule explicit
  fin.sort((a, b) => b.laps - a.laps || (a.time + a.penalty) - (b.time + b.penalty));
  const outs = cars.filter(c => c.out).sort((a, b) => b.outLap - a.outLap || a.cum[a.outLap] - b.cum[b.outLap]);
  const pts = sprint ? POINTS.sprint : POINTS.race;
  const lead = fin[0];
  const classification = [];
  fin.forEach((c, i) => {
    const pits = c.pitLaps.filter(l => l <= c.laps).length;
    classification.push({
      driverId: c.id, teamId: c.e.teamId, pos: i + 1, grid: c.grid, laps: c.laps, time: r3(c.time + c.penalty),
      gap: i === 0 ? 0 : c.laps === lead.laps ? r3(c.time + c.penalty - lead.time - lead.penalty) : `+${lead.laps - c.laps} LAP${lead.laps - c.laps > 1 ? 'S' : ''}`,
      best: isFinite(c.best) ? r3(c.best) : null, pits, tyres: c.tyres.slice(0, pits + 1), status: 'FIN', penalty: c.penalty, points: pts[i] || 0,
    });
  });
  outs.forEach((c, i) => {
    const pits = c.pitLaps.filter(l => l <= c.outLap).length;
    classification.push({
      driverId: c.id, teamId: c.e.teamId, pos: fin.length + i + 1, grid: c.grid, laps: c.outLap, time: r3(c.cum[c.outLap]), gap: 'DNF',
      best: isFinite(c.best) ? r3(c.best) : null, pits, tyres: c.tyres.slice(0, pits + 1), status: 'DNF', penalty: c.penalty, points: 0, reason: c.why,
    });
  });
  const res = {
    type: sprint ? 'sprint' : 'race', circuitId: info.id, completed: true, laps: N, classification,
    fastestLap: fastest ? { driverId: fastest.driverId, time: r3(fastest.time), lap: fastest.lap } : null,
    events, overtakes, safetyCars,
  };
  if (playerDriverId && byId.has(playerDriverId)) { const r = classification.find(x => x.driverId === playerDriverId); res.player = { driverId: playerDriverId, pos: r.pos, best: r.best }; }
  return res;
}

export { POINTS };
