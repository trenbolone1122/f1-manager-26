// F1 Manager 26 weather (fm_race_engineer). Pure, runs under Node.
//   CLIMATE              days with rain per month at each circuit (climate normals for the nearest city, rounded)
//   rainChance()         chance that the race at that circuit in that month is affected by rain
//   seasonRain()         which races of a season see rain: drawn from the climate, with at least two a season and one wet start
//   weekendWeather()     small JSON for state.weekend.weather: the weekend's seed and whether it is an unsettled weekend
//   sessionWeather()     config.weather for one session: the forecast shown to the player plus the hidden actual timeline
//   WEATHER_PICKS        the weather the player can ask for at a race weekend instead of the one drawn for it (ww.pick)
//   createWeather()      the running weather of a session: rain, track wetness with lag, the drying line, trend, live forecast
//   wetLoss/wetWear/wetRisk/bestClass   how each tyre copes with a wet track. Crossover points are explicit (CROSSOVER).
import * as SIM from '../sim.js';

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const r2 = (x) => Math.round(x * 100) / 100;

// Days with at least 1 mm of rain, January to December. Approximate climate normals (est).
export const CLIMATE = {
  'albert-park':   [8, 7, 9, 11, 13, 13, 14, 15, 14, 13, 11, 10],
  'shanghai':      [10, 10, 13, 12, 11, 13, 12, 12, 10, 7, 8, 8],
  'suzuka':        [6, 7, 10, 10, 11, 12, 12, 9, 12, 10, 7, 6],
  'miami':         [6, 6, 6, 6, 10, 15, 16, 18, 17, 13, 8, 6],
  'montreal':      [15, 12, 12, 12, 13, 13, 12, 11, 11, 13, 14, 15],
  'monaco':        [6, 5, 6, 8, 6, 4, 2, 3, 5, 7, 8, 6],
  'barcelona':     [4, 4, 5, 6, 5, 4, 2, 5, 6, 7, 5, 5],
  'red-bull-ring': [6, 6, 8, 10, 13, 14, 14, 12, 9, 8, 8, 7],
  'silverstone':   [11, 9, 9, 9, 9, 8, 8, 9, 8, 10, 11, 11],
  'spa':           [14, 12, 13, 11, 12, 12, 12, 11, 11, 12, 14, 15],
  'hungaroring':   [7, 6, 7, 7, 9, 9, 7, 7, 6, 6, 8, 8],
  'zandvoort':     [12, 10, 11, 9, 9, 9, 10, 11, 11, 12, 13, 13],
  'monza':         [6, 5, 6, 8, 9, 8, 6, 7, 6, 7, 8, 6],
  'madring':       [6, 5, 5, 7, 7, 3, 1, 2, 3, 7, 7, 7],
  'baku':          [5, 5, 5, 4, 3, 2, 1, 1, 2, 5, 6, 5],
  'sepang':        [11, 12, 15, 17, 15, 10, 11, 12, 14, 18, 20, 16],
  'marina-bay':    [13, 8, 13, 14, 14, 12, 13, 14, 13, 15, 18, 18],
  'cota':          [7, 7, 8, 7, 9, 8, 5, 5, 7, 7, 7, 7],
  'mexico-city':   [2, 2, 3, 7, 13, 19, 23, 22, 19, 10, 3, 2],
  'interlagos':    [15, 14, 11, 7, 6, 5, 5, 5, 7, 10, 12, 14],
  'las-vegas':     [3, 4, 3, 2, 1, 1, 3, 3, 2, 2, 2, 3],
  'lusail':        [2, 2, 2, 1, 0, 0, 0, 0, 0, 0, 1, 2],
  'yas-marina':    [2, 3, 3, 1, 0, 0, 0, 0, 0, 0, 1, 2],
  'sakhir':        [2, 2, 2, 1, 0, 0, 0, 0, 0, 0, 1, 2],
  'jeddah':        [1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 2, 1],
};
const DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const SESSION_SHARE = 0.72;      // a rainy day does not always reach the two hours of a race
// Rain days alone undersell the circuits where the weather turns within minutes (hills, forest, coast) and oversell the
// desert, where a rain day is a passing shower in the evening.
const RACE_BIAS = { 'spa': 1.5, 'silverstone': 1.5, 'suzuka': 1.4, 'interlagos': 1.4, 'montreal': 1.3, 'zandvoort': 1.3, 'albert-park': 1.3,
  'las-vegas': 0.5, 'lusail': 0.5, 'yas-marina': 0.5, 'sakhir': 0.5, 'jeddah': 0.5 };
/** Chance that the race at that circuit in that month is affected by rain. month 1..12. */
export function rainChance(circuitId, month) {
  const row = CLIMATE[circuitId]; const m = clamp((month | 0) || 6, 1, 12) - 1;
  return row ? r2(clamp(row[m] / DAYS[m] * SESSION_SHARE * (RACE_BIAS[circuitId] || 1), 0.005, 0.6)) : 0.15;
}
const monthOf = (date) => { const m = /^\d{4}-(\d{2})/.exec(String(date || '')); return m ? +m[1] : 6; };

// ---------------------------------------------------------------- tyres on a wet track
// Lap-time fraction lost at track wetness w (0 dry .. 1 standing water), on top of the dry model.
export const CROSSOVER = { slickInter: 0.17, interWet: 0.77 };
const slickF = (w) => 0.12 * w + 1.1 * w * w;
const interShape = (w) => 0.10 * w + 0.9 * Math.max(0, w - 0.6) ** 2;
const INTER_BASE = slickF(CROSSOVER.slickInter) - interShape(CROSSOVER.slickInter);
const WET_BASE = INTER_BASE + interShape(CROSSOVER.interWet) - 0.07 * CROSSOVER.interWet;
export const isSlick = (c) => c === 'S' || c === 'M' || c === 'H';
export function wetLoss(compound, w) {
  w = clamp(w, 0, 1);
  if (compound === 'I') return INTER_BASE + interShape(w);
  if (compound === 'W') return WET_BASE + 0.07 * w;
  return slickF(w) * (compound === 'S' ? 0.96 : compound === 'H' ? 1.06 : 1);      // a soft keeps a little more heat in the damp
}
/** Wear multiplier: rain tyres overheat on a dry line, slicks slide on a wet one. */
export function wetWear(compound, w) {
  w = clamp(w, 0, 1);
  if (compound === 'I') return w < 0.2 ? 1 + 3.2 * (0.2 - w) / 0.2 : Math.max(0.6, 1 - 0.5 * (w - 0.2));
  if (compound === 'W') return w < 0.5 ? 1 + 4 * (0.5 - w) / 0.5 : 0.8;
  return 1 + 1.5 * w;
}
/** Mistake and crash multiplier at wetness w on this tyre. */
export function wetRisk(compound, w) {
  w = clamp(w, 0, 1);
  if (compound === 'I') return 1 + 2.5 * w + 12 * Math.max(0, w - CROSSOVER.interWet);
  if (compound === 'W') return 1 + 2.2 * w;
  return 1 + 30 * w * w + 6 * w;
}
export const bestClass = (w) => (w < CROSSOVER.slickInter ? 'slick' : w < CROSSOVER.interWet ? 'I' : 'W');
export const classOf = (c) => (isSlick(c) ? 'slick' : c);

// ---------------------------------------------------------------- timelines
const DUR = { practice: 3600, quali: 3000, sprintQuali: 2100 };
function sessionDur(circuitId, s) {
  if (s.dur) return s.dur;
  if (DUR[s.type]) return DUR[s.type];
  const info = SIM.circuitInfo(circuitId);
  const laps = s.laps || (s.type === 'sprint' ? (info.sprintLaps || Math.round(info.laps / 3)) : info.laps);
  return Math.round(laps * info.lap * 1.07 + 60);
}
// ---------------------------------------------------------------- the season's rain
// Which races of a season see rain, and what kind. Each race is drawn from its circuit's climate; on top of that every
// season has at least two rain-affected races and at least one that starts on a wet track, and never more than eight.
const RACE_KINDS = [['wet', 0.26], ['clearing', 0.23], ['arriving', 0.24], ['showers', 0.27]];
const raceKind = (u) => { let a = 0; for (const [k, p] of RACE_KINDS) { a += p; if (u < a) return k; } return 'showers'; };
const startsWet = (k) => k === 'wet' || k === 'clearing';
const planCache = new Map();
/** rounds: [{ round, circuitId (or circuit), date }]. Returns { [round]: 'dry'|'wet'|'clearing'|'arriving'|'showers' }. */
export function seasonRain(seed, rounds) {
  const list = (rounds || []).map(r => ({ round: r.round, circuitId: r.circuitId || r.circuit, month: monthOf(r.date) }));
  const id = (seed == null ? 1 : seed) + '|' + list.map(r => r.round + ':' + r.circuitId + ':' + r.month).join(',');
  if (planCache.has(id)) return planCache.get(id);
  const picks = list.map(r => {
    const rng = SIM.makeRng(SIM.hashSeed(seed == null ? 1 : seed, 'race-rain', r.round)); const p = rainChance(r.circuitId, r.month);
    const hit = rng() < p, kind = raceKind(rng());
    return { round: r.round, p, kind: hit ? kind : 'dry', spare: kind };
  });
  const rng = SIM.makeRng(SIM.hashSeed(seed == null ? 1 : seed, 'season-rain'));
  const weighted = (arr) => { let t = 0; for (const x of arr) t += x.p; let u = rng() * t; for (const x of arr) { u -= x.p; if (u <= 0) return x; } return arr[arr.length - 1]; };
  const wetOnes = () => picks.filter(x => x.kind !== 'dry');
  while (wetOnes().length < Math.min(2, picks.length)) { const x = weighted(picks.filter(q => q.kind === 'dry')); x.kind = x.spare; }
  while (wetOnes().length > 8) { const w = wetOnes(); w.reduce((m, x) => (x.p < m.p ? x : m), w[0]).kind = 'dry'; }
  if (picks.length && !picks.some(x => startsWet(x.kind))) weighted(wetOnes()).kind = rng() < 0.55 ? 'wet' : 'clearing';
  const out = Object.fromEntries(picks.map(x => [x.round, x.kind]));
  if (planCache.size > 40) planCache.clear();
  planCache.set(id, out);
  return out;
}

/** state.weekend.weather: { v, key, circuitId, month, chance, unsettled, race, sessions: { [id]: { type, dur } } }. sessions: [{ id, type, laps? }].
 *  season (optional): { seed, round, rounds: [{ round, circuitId or circuit, date }] }: the season plan decides this race's rain (seasonRain). */
export function weekendWeather({ circuitId, date, seed, sessions = [], season = null }) {
  const month = monthOf(date); const chance = rainChance(circuitId, month);
  const key = SIM.hashSeed(seed == null ? 1 : seed, 'weather', circuitId);
  const rng = SIM.makeRng(SIM.hashSeed(key, 'weekend'));
  let race = null;
  if (season && season.rounds && season.round != null) race = seasonRain(season.seed, season.rounds)[season.round] || null;
  const u0 = rng(), u1 = rng(), u2 = rng();
  if (!race) race = u0 < chance ? raceKind(u1) : 'dry';
  // rain on Sunday usually means a changeable weekend; a dry Sunday can still follow a wet Friday or Saturday
  const pAny = Math.min(0.95, chance * 1.5);
  const unsettled = race !== 'dry' || u2 < (pAny - chance) / Math.max(0.05, 1 - chance);
  const out = { v: 2, key, circuitId, month, chance, unsettled, race, sessions: {} };
  for (const s of sessions) out.sessions[s.id] = { type: s.type, dur: sessionDur(circuitId, s) };
  return out;
}
// The weather the player can ask for at a race weekend. 'auto' is the weekend as the season drew it; every other choice
// holds for each session of the weekend that has not been run yet, and its forecast is exact: the player ordered it.
export const WEATHER_PICKS = [
  { id: 'auto', label: 'As forecast', text: 'The weather this weekend was given by the season and the circuit\'s climate.' },
  { id: 'dry', label: 'Dry', text: 'Dry track and no rain in every session.' },
  { id: 'light', label: 'Light rain', text: 'Steady light rain in every session: an intermediate tyre track.' },
  { id: 'heavy', label: 'Heavy rain', text: 'Heavy rain in every session: full wets, and the race starts behind the safety car.' },
  { id: 'drying', label: 'Wet start, drying', text: 'Every session starts on a wet track in the rain, then it stops and a dry line appears.' },
  { id: 'arriving', label: 'Rain arriving', text: 'Every session starts dry and the rain comes part of the way through.' },
  { id: 'showers', label: 'Showers', text: 'Showers that come and go in every session.' },
];
const PICK_IDS = new Set(WEATHER_PICKS.map(p => p.id));
/** The player's choice stored on a weekend's weather ('auto' when none, or when it is not one of WEATHER_PICKS). */
export const pickOf = (ww) => (ww && PICK_IDS.has(ww.pick) ? ww.pick : 'auto');
const picked = (ww) => pickOf(ww) !== 'auto';
// Heavy rain stays below the level at which race control sends the safety car out again and again (0.85) or stops the
// race (0.96, js/race/model.js), and at or above the level of a start behind the safety car (0.8).
function pickedKeys(ww, sessionId) {
  const pick = pickOf(ww), rng = SIM.makeRng(SIM.hashSeed(ww.key, 'pick', pick, sessionId));
  const steady = (base, lo, hi, amp) => { const keys = [[-0.3, base]]; for (let x = 0; x <= 1.21; x += 0.2) keys.push([r2(x), r2(clamp(base + rng.gauss() * amp, lo, hi))]); return keys; };
  if (pick === 'light') return { kind: 'wet', keys: steady(0.34, 0.26, 0.44, 0.04) };
  if (pick === 'heavy') return { kind: 'wet', keys: steady(0.82, 0.8, 0.84, 0.012) };
  if (pick === 'drying') { const x0 = rng.range(0.2, 0.3), r = rng.range(0.36, 0.5); return { kind: 'clearing', keys: [[-0.3, r2(r)], [r2(x0), r2(r)], [r2(x0 + 0.08), 0], [1.5, 0]] }; }
  if (pick === 'arriving') { const x0 = rng.range(0.28, 0.4), r = rng.range(0.4, 0.6); return { kind: 'arriving', keys: [[-0.3, 0], [r2(x0), 0], [r2(x0 + 0.08), r2(r)], [r2(x0 + 0.33), r2(clamp(r + rng.gauss() * 0.06, 0.3, 0.7))], [1.5, r2(r)]] }; }
  if (pick === 'showers') {          // two showers, the track dry at the start and at the end
    const x0 = rng.range(0.13, 0.19), l0 = rng.range(0.14, 0.2), x1 = x0 + l0 + rng.range(0.18, 0.24), l1 = rng.range(0.12, 0.17), r0 = rng.range(0.34, 0.5), r1 = rng.range(0.3, 0.46);
    return { kind: 'showers', keys: [[-0.3, 0], [r2(x0), 0], [r2(x0 + 0.04), r2(r0)], [r2(x0 + l0), r2(r0 * 0.8)], [r2(x0 + l0 + 0.05), 0], [r2(x1), 0], [r2(x1 + 0.04), r2(r1)], [r2(x1 + l1), r2(r1 * 0.8)], [r2(x1 + l1 + 0.05), 0], [1.5, 0]] };
  }
  return { kind: 'dry', keys: [[-0.3, 0], [1.5, 0]] };
}
const TIMED_WET = 0.45;          // chance that a practice, qualifying or sprint session of an unsettled weekend sees rain
// The actual rain of one session as keyframes [x, rain]: x = share of the session (may start below 0), rain 0..1.
function actualKeys(ww, sessionId) {
  if (picked(ww)) return pickedKeys(ww, sessionId);
  const rng = SIM.makeRng(SIM.hashSeed(ww.key, 'session', sessionId));
  const meta = (ww.sessions && ww.sessions[sessionId]) || {};
  const isRace = ww.v >= 2 && (meta.type === 'race' || sessionId === 'race') && ww.race;
  // weekends drawn before the season plan existed (no v) keep the weather they were given
  const pWet = isRace ? (ww.race === 'dry' ? 0 : 1) : ww.v >= 2 ? (ww.unsettled ? TIMED_WET : 0) : ww.unsettled ? ww.chance / Math.min(1, ww.chance * 1.8) : 0;
  if (!(rng() < pWet)) return { kind: 'dry', keys: [[-0.3, 0], [1.5, 0]] };
  const u = rng(); const lvl = () => (rng() < 0.12 ? rng.range(0.75, 0.95) : rng.range(0.22, 0.65));
  const kind = isRace ? ww.race : u < 0.2 ? 'wet' : u < 0.45 ? 'arriving' : u < 0.7 ? 'clearing' : 'showers';
  if (kind === 'wet') {            // wet throughout
    const base = lvl(); const keys = [[-0.3, base]];
    for (let x = 0; x <= 1.21; x += 0.2) keys.push([r2(x), r2(clamp(base + rng.gauss() * 0.12, 0.12, 1))]);
    return { kind: 'wet', keys };
  }
  if (kind === 'arriving') {           // rain arriving
    const x0 = rng.range(0.12, isRace ? 0.68 : 0.75), ramp = rng.range(0.04, 0.12), r = lvl();
    return { kind: 'arriving', keys: [[-0.3, 0], [r2(x0), 0], [r2(x0 + ramp), r2(r)], [r2(x0 + ramp + 0.25), r2(clamp(r + rng.gauss() * 0.12, 0.12, 1))], [1.5, r2(clamp(r + rng.gauss() * 0.15, 0.1, 1))]] };
  }
  if (kind === 'clearing') {            // rain clearing: the session starts on a wet track
    const x0 = rng.range(isRace ? 0.04 : -0.08, isRace ? 0.5 : 0.45), ramp = rng.range(0.04, 0.1), r = lvl();
    return { kind: 'clearing', keys: [[-0.3, r2(r)], [r2(x0), r2(r)], [r2(x0 + ramp), 0], [1.5, 0]] };
  }
  const keys = [[-0.3, 0]]; let x = rng.range(0.02, 0.4);       // showers that come and go
  const n = rng() < 0.45 ? 2 : 1;
  for (let i = 0; i < n && x < 1.05; i++) {
    // in a race a shower is long and hard enough to need rain tyres; in practice and qualifying it can be a passing one
    const len = rng.range(isRace ? 0.13 : 0.08, isRace ? 0.26 : 0.22), r = isRace ? Math.max(0.27, lvl() * 0.85) : lvl() * 0.85;
    keys.push([r2(x), 0], [r2(x + 0.04), r2(r)], [r2(x + len), r2(r * rng.range(0.6, 1))], [r2(x + len + 0.05), 0]);
    x += len + rng.range(0.2, 0.45);
  }
  keys.push([1.5, 0]);
  return { kind: 'showers', keys };
}
export function rainAtKeys(keys, x) {
  if (!keys || !keys.length) return 0;
  if (x <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) if (x <= keys[i][0]) { const a = keys[i - 1], b = keys[i]; return a[1] + (b[1] - a[1]) * (b[0] > a[0] ? (x - a[0]) / (b[0] - a[0]) : 1); }
  return keys[keys.length - 1][1];
}
const BLOCKS = 8;
const LABEL = (r) => (r < 0.04 ? 'Dry' : r < 0.2 ? 'Drizzle' : r < 0.5 ? 'Light rain' : r < 0.78 ? 'Rain' : 'Heavy rain');
// The forecast is the actual timeline seen through an imperfect radar: shifted in time, scaled, and never certain.
function forecastOf(ww, sessionId, actual, dur) {
  const rng = SIM.makeRng(SIM.hashSeed(ww.key, 'forecast', sessionId));
  const shift = clamp(rng.gauss() * 0.07, -0.16, 0.16), scale = clamp(1 + rng.gauss() * 0.22, 0.55, 1.5);
  const miss = actual.kind !== 'dry' && rng() < 0.12;          // the radar misses the rain almost completely
  const phantom = actual.kind === 'dry' && ww.unsettled ? rng.range(0.1, 0.4) : actual.kind === 'dry' ? (ww.chance > 0.1 && rng() < 0.3 ? rng.range(0.05, 0.15) : 0) : 0;
  const px = rng.range(0.1, 0.9);
  const out = [];
  if (picked(ww)) {          // weather the player chose: the forecast is what will happen
    for (let b = 0; b < BLOCKS; b++) {
      const x0 = b / BLOCKS, x1 = (b + 1) / BLOCKS; let rain = 0;
      for (let q = 0; q < 5; q++) rain += rainAtKeys(actual.keys, x0 + (x1 - x0) * (q + 0.5) / 5) / 5;
      // the rain is straight lines between its keys: the most that falls in this block falls at one of its ends or at a key inside it
      let top = Math.max(rainAtKeys(actual.keys, x0), rainAtKeys(actual.keys, x1));
      for (const k of actual.keys) if (k[0] > x0 && k[0] < x1 && k[1] > top) top = k[1];
      const wet = top > 0.03;
      out.push({ t0: Math.round(x0 * dur), t1: Math.round(x1 * dur), rain: wet ? r2(clamp(Math.max(rain, 0.04), 0, 1)) : 0, chance: wet ? 0.95 : 0 });
    }
    return out;
  }
  for (let b = 0; b < BLOCKS; b++) {
    const x0 = b / BLOCKS, x1 = (b + 1) / BLOCKS; let rain = 0, near = 0;
    for (let q = 0; q < 5; q++) rain += rainAtKeys(actual.keys, x0 + (x1 - x0) * (q + 0.5) / 5 + shift) / 5;
    for (let q = -2; q <= 6; q++) near = Math.max(near, rainAtKeys(actual.keys, x0 + (x1 - x0) * q / 4 + shift));
    rain *= scale; let chance = near > 0.03 ? clamp(0.55 + 0.4 * Math.min(1, near * 2) + rng.gauss() * 0.08, 0.3, 0.95) : 0.03;
    if (miss) { chance = clamp(chance * 0.35, 0.05, 0.4); rain *= 0.4; }
    // the forecast can be wrong about what is coming, never about the rain that is falling as the session starts
    if (b === 0) { const now = rainAtKeys(actual.keys, 0); if (now > 0.03) { chance = Math.max(chance, 0.9); rain = Math.max(rain, now * 0.8); } }
    if (phantom) { const dx = Math.abs((x0 + x1) / 2 - px); const c = phantom * Math.max(0.35, 1 - dx * 2); if (c > chance) { chance = c; rain = Math.max(rain, 0.18); } }
    out.push({ t0: Math.round(x0 * dur), t1: Math.round(x1 * dur), rain: r2(clamp(rain, 0, 1)), chance: r2(chance) });
  }
  return out;
}
/** config.weather for one session. { key, sessionId, dur, chance, summary, forecast: [{ t0, t1, rain, chance }], actual: { kind, keys } } */
export function sessionWeather(ww, sessionId, opts = {}) {
  if (!ww) return null;
  const meta = (ww.sessions && ww.sessions[sessionId]) || {};
  const dur = opts.dur || meta.dur || 5400;
  const actual = actualKeys(ww, sessionId);
  const forecast = forecastOf(ww, sessionId, actual, dur);
  const top = forecast.reduce((m, b) => Math.max(m, b.chance), 0), wetBlocks = forecast.filter(b => b.chance >= 0.5).length;
  const peak = forecast.reduce((m, b) => (b.chance >= 0.3 ? Math.max(m, b.rain) : m), 0);
  const summary = top < 0.08 ? 'Dry' : top < 0.3 ? 'Dry, small chance of a shower' : wetBlocks === 0 ? 'Showers possible'
    : wetBlocks >= BLOCKS - 1 ? `${LABEL(peak)} throughout` : forecast[0].chance >= 0.5 && forecast[BLOCKS - 1].chance < 0.5 ? 'Wet start, drying later'
      : forecast[0].chance < 0.5 && forecast[BLOCKS - 1].chance >= 0.5 ? `${LABEL(peak)} expected later` : 'Showers expected';
  // rain that stopped just before the start leaves a wet track: say so, whatever the radar thinks of the next hour
  const damp = rainAtKeys(actual.keys, 0) <= 0.03 && rainAtKeys(actual.keys, -0.04) > 0.03;
  const label = !damp || /^Wet start|throughout$/.test(summary) ? summary : top < 0.3 ? 'Wet track at the start, drying' : `Wet track at the start. ${summary}`;
  const out = { key: ww.key, sessionId, dur, chance: r2(top), summary: label, forecast, actual };
  if (picked(ww)) out.pick = pickOf(ww);
  return out;
}
export const rainLabel = LABEL;

// ---------------------------------------------------------------- running weather of a session
// weather: config.weather (may be null = dry). dur: real length of this session in seconds. compress: how many real
// laps one lap of a shortened race stands for (the track wets and dries that much faster).
export function createWeather(weather, { dur = 5400, compress = 1, hot = 1 } = {}) {
  const keys = weather && weather.actual && weather.actual.keys ? weather.actual.keys : [[-0.3, 0], [1.5, 0]];
  const base = (weather && weather.forecast) || [];
  const fdur = (weather && weather.dur) || dur;
  const rainAt = (t) => rainAtKeys(keys, t / dur);
  const W = { t: 0, rain: 0, wetness: 0, line: 0, trend: 'steady', declaredWet: false, everWet: false, everDry: false, forecast: [] };
  const TAU_WET = 110, DRY = 1 / 3200, DRY_LINE = 1 / 1500;
  const target = (r) => (r > 0.03 ? clamp(0.15 + r, 0, 1) : 0);
  function advance(dt) {
    const r = W.rain, tg = target(r), c = compress;
    for (const k of ['wetness', 'line']) {
      let w = W[k];
      if (tg > w) w += (tg - w) * Math.min(1, dt * c * (0.5 + 2 * r) / TAU_WET);
      else w = Math.max(tg, w - dt * c * hot * (k === 'line' ? DRY_LINE : DRY) * (1 - 0.8 * Math.min(1, r * 4)));
      W[k] = w;
    }
    if (W.line > W.wetness) W.line = W.wetness;
  }
  // the track before the session: half an hour (in session terms: from x = -0.3) of whatever fell
  { const steps = 60; for (let i = 0; i < steps; i++) { W.rain = rainAt(-0.3 * dur + (i + 0.5) * 0.3 * dur / steps); advance(0.3 * dur / steps / Math.max(1, compress) * Math.min(compress, 1800 / (0.3 * dur) * compress)); } }
  W.rain = rainAt(0);
  let fT = -1e9;
  function step(dt) {
    W.t += dt; W.rain = rainAt(W.t); advance(dt);
    if (W.line >= CROSSOVER.slickInter) W.everWet = true; else if (W.line < 0.05) W.everDry = true;
    if (W.t - fT >= 5) {
      fT = W.t;
      const ahead = rainAt(W.t + 150 / compress), d = ahead - W.rain;
      W.trend = d > 0.06 ? 'worsening' : d < -0.06 ? 'easing' : W.rain < 0.03 && W.wetness > 0.05 ? 'easing' : 'steady';
      // live forecast: the next minutes are read off the radar (close to the truth), the rest is the pre-session forecast
      const out = [], horizon = 420 / compress, blk = Math.max(30, fdur / BLOCKS / 2);
      for (let t0 = W.t; t0 < W.t + horizon; t0 += blk) {
        let rr = 0; for (let q = 0; q < 4; q++) rr += rainAt(t0 + blk * (q + 0.5) / 4) / 4;
        out.push({ t0: Math.round(t0), t1: Math.round(t0 + blk), rain: r2(rr), chance: rr > 0.03 ? 0.9 : 0.05 });
      }
      const from = W.t + horizon;
      for (const b of base) { const s = fdur ? dur / fdur : 1; const t0 = b.t0 * s, t1 = b.t1 * s; if (t1 > from) out.push({ t0: Math.round(Math.max(from, t0)), t1: Math.round(t1), rain: b.rain, chance: b.chance }); }
      W.forecast = out;
    }
  }
  step(0);
  W.step = step; W.rainAt = rainAt;
  /** Expected line wetness `ahead` seconds from now if the radar is right (used by race engineers). */
  W.lineIn = (ahead) => {
    let w = W.line; const n = 8, h = ahead / n;
    for (let i = 0; i < n; i++) { const r = rainAt(W.t + (i + 0.5) * h), tg = target(r); if (tg > w) w += (tg - w) * Math.min(1, h * compress * (0.5 + 2 * r) / TAU_WET); else w = Math.max(tg, w - h * compress * hot * DRY_LINE * (1 - 0.8 * Math.min(1, r * 4))); }
    return w;
  };
  return W;
}
