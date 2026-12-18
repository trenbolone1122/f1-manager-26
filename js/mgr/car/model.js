// Car department: the car model. Parts with stats that roll up into the five numbers the race sim uses.
// Pure logic, Node safe. Owner: fm_car_dept.
//
// A car is six parts the team builds (front wing, rear wing, floor, sidepods and bodywork, suspension, chassis) plus the power unit
// it gets from its engine deal. Each part carries up to three stats on the season.js 0..100 scale:
//   aero   downforce the part makes                       -> car aero
//   power  how little drag and cooling loss it costs      -> car power (with the power unit)
//   tyre   how kind it is to the tyres                    -> car tyreWear (with power unit drivability)
//   rel    how reliable the part is                       -> car reliability (with the power unit)
// Car pace (update 13) is the sum of four named things, and nothing else:
//   downforce, efficiency and tyre care of the parts (the fixed blend below),
//   the power unit's top speed (through the car's power number),
//   the power unit's energy deployment over the lap (UNIT, a pace term of its own),
//   the chassis: weight, stiffness, packaging and cooling layout, the platform the aero hangs on (car.trim.pace, in pace points;
//   shown as a rating with a grid rank, see chassisGrid).
// At a new game the stats are solved so that carPerf equals TEAMS[].perf exactly: the chassis is what is left of the calibrated
// pace once the parts and the unit are counted.
import { TEAMS, teamById } from '../../data/season.js';
import { engineById } from '../../data/paddock.js';

export const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
export const r1 = (x) => Math.round(x * 10) / 10;
export const r2 = (x) => Math.round(x * 100) / 100;

// Stats a part can carry, with the label the UI uses.
export const STATS = {
  aero: { id: 'aero', label: 'Downforce', attr: 'aero' },
  power: { id: 'power', label: 'Efficiency', attr: 'power' },
  tyre: { id: 'tyre', label: 'Tyre care', attr: 'tyreWear' },
  rel: { id: 'rel', label: 'Reliability', attr: 'reliability' },
};

// The parts. cost and days are for a design project at 2026 prices; build is manufacturing for two cars plus spares.
// gain is the stat gain of a standard project with no diminishing returns. test scales the aero testing a project needs.
export const PARTS = [
  { id: 'frontWing', name: 'Front wing', stats: ['aero', 'tyre'], cost: 2000000, days: 24, build: 700000, buildDays: 7, gain: 2.6, test: 0.8,
    blurb: 'Sets the airflow for the whole car and the balance the drivers feel.',
    focus: [{ id: 'downforce', label: 'Downforce', split: { aero: 1 } }, { id: 'balance', label: 'Balance', split: { aero: 0.5, tyre: 1.4 } }] },
  { id: 'rearWing', name: 'Rear wing', stats: ['aero', 'power'], cost: 1900000, days: 22, build: 700000, buildDays: 7, gain: 2.8, test: 0.8,
    blurb: 'Rear downforce against drag. Its Straight Mode decides top speed.',
    focus: [{ id: 'downforce', label: 'Downforce', split: { aero: 1 } }, { id: 'efficiency', label: 'Low drag', split: { aero: 0.2, power: 1.5 } }] },
  { id: 'floor', name: 'Floor', stats: ['aero', 'tyre'], cost: 3600000, days: 34, build: 1400000, buildDays: 10, gain: 2.3, test: 1.4,
    blurb: 'The biggest source of downforce on the car.',
    focus: [{ id: 'downforce', label: 'Downforce', split: { aero: 1 } }, { id: 'stability', label: 'Stability', split: { aero: 0.55, tyre: 1.5 } }] },
  { id: 'sidepods', name: 'Sidepods and bodywork', stats: ['aero', 'power'], cost: 2600000, days: 30, build: 1100000, buildDays: 10, gain: 2.8, test: 1.0,
    blurb: 'Cooling, drag and the air that feeds the rear of the car.',
    focus: [{ id: 'downforce', label: 'Downforce', split: { aero: 1 } }, { id: 'efficiency', label: 'Cooling and drag', split: { aero: 0.2, power: 1.5 } }] },
  { id: 'suspension', name: 'Suspension', stats: ['aero', 'tyre'], cost: 2400000, days: 28, build: 1000000, buildDays: 9, gain: 2.4, test: 0,
    blurb: 'Keeps the floor at its best ride height and looks after the tyres.',
    focus: [{ id: 'tyres', label: 'Tyre care', split: { tyre: 1.6 } }, { id: 'platform', label: 'Aero platform', split: { aero: 1, tyre: 0.4 } }] },
  { id: 'chassis', name: 'Chassis', stats: ['tyre'], fixed: true, cost: 1800000, days: 26, build: 800000, buildDays: 8, gain: 0, test: 0,
    blurb: 'Monocoque, gearbox and systems. It changes with next year\'s car or a B specification.', focus: [] },
];
export const partById = Object.fromEntries(PARTS.map(p => [p.id, p]));
export const DEV_PARTS = PARTS.filter(p => !p.fixed).map(p => p.id);
export const PART_IDS = PARTS.map(p => p.id);

// How part stats and the power unit roll up into the car. Each row sums to 1.
export const W = {
  aero: { frontWing: 0.20, rearWing: 0.15, floor: 0.40, sidepods: 0.15, suspension: 0.10 },
  power: { pu: 0.70, rearWing: 0.16, sidepods: 0.14 },
  tyre: { pu: 0.10, frontWing: 0.15, floor: 0.15, suspension: 0.45, chassis: 0.15 },
  rel: { pu: 0.40, frontWing: 0.04, rearWing: 0.04, floor: 0.05, sidepods: 0.12, suspension: 0.12, chassis: 0.23 },
};
// Pace from the other numbers: pace = SLOPE * (0.6 aero + 0.25 power + 0.15 tyreWear) + ICPT + chassis concept.
export const PACE = { slope: 1.5, icpt: -44, aero: 0.6, power: 0.25, tyre: 0.15 };
// Pace points per point of each car attribute (1 pace point = 0.06 percent of lap time).
export const PACE_PER = { aero: PACE.slope * PACE.aero, power: PACE.slope * PACE.power, tyreWear: PACE.slope * PACE.tyre };
export const LAP_PCT_PER_PACE = 0.06;

// Power unit numbers the car uses.
export const puPower = (perf) => 0.7 * perf.power + 0.3 * perf.energy;

// Energy deployment (update 13). Under the 2026 rules half the power is electric and the lap is decided by how much of it a unit
// can harvest and deploy: a weak unit runs out on every straight. That is lap time on top of the top speed the car's power number
// already carries, so the unit gets a pace term of its own: UNIT.k pace points per unit point against the 2026 benchmark unit.
// Together with the 0.2625 that comes through power (0.375 x 0.7) a unit point is worth 0.75 pace points, 0.04 s on a 90 second
// lap. On day one of 2026 that puts Ferrari and Red Bull Ford 0.15 to 0.17 s behind Mercedes, Audi 0.45 s and Honda 0.80 s: the
// "several tenths" between the best and the worst unit, with Honda the outlier it was. The race model's inputs are unchanged.
export const UNIT = { ref: 96.4, k: 0.4875 };
export const unitTerm = (perf) => UNIT.k * (puPower(perf) - UNIT.ref);
// Pace points per unit point, all told, and per point of drivability.
export const UNIT_PACE = PACE.slope * PACE.power * 0.70 + UNIT.k;
// Version of the car model a car was built or rebuilt under (car.rev). Cars without it are migrated once (see car.js).
export const CAR_REV = 14;
// How much of a part's deficit to the best part of its kind sits in the part itself (update 13): half. The other half is the
// chassis the part is bolted to: the same floor works better on a stiffer, lighter, better packaged car. Without it the part
// ratings carried the whole difference between two cars and the chassis was the remainder of a fit, upside down against the grid
// (rank correlation with pace -0.5). With half: +0.94 on day one of 2026, the four top teams in the chassis top five, Cadillac
// and a founded team at the bottom.
export const SPREAD = 0.5;
const SPREAD_STATS = { aero: ['aero', 'aero'], power: ['power', 'power'], tyre: ['tyre', 'tyreWear'] };      // part stat -> [weights, car attribute]

// ---------- engine perf as fitted to one team ----------
// state.engines[id].perf plus the team's integration penalty for a late switch (team.engine.fit, first season only).
export function enginePerfFor(state, teamId) {
  const t = state.teams[teamId]; const eg = t.engine || {};
  const e = (state.engines && state.engines[eg.supplier]) || null;
  // update 14b: a founded team whose maker has not raced yet runs on the projected numbers of that first unit until it enters
  const base = (eg.first && e && e.status !== 'supplier' ? eg.first : null) || (e && e.perf) || (engineById[eg.supplier] && engineById[eg.supplier].perf) || { power: 85, energy: 85, reliability: 85, drivability: 85 };
  const fit = eg.fit || null;
  if (!fit) return base;
  return { power: base.power - (fit.power || 0), energy: base.energy - (fit.power || 0), reliability: base.reliability - (fit.rel || 0), drivability: base.drivability };
}

// ---------- roll-up ----------
const sumW = (weights, parts, stat) => { let s = 0; for (const k in weights) if (k !== 'pu') s += weights[k] * ((parts[k] && parts[k][stat]) || 0); return s; };

// Absolute numbers, before the grid is rebased so that the best car is 100.
export function carPerfRaw(state, teamId) {
  const car = state.teams[teamId].car; const p = car.parts; const tr = car.trim || {};
  const e = enginePerfFor(state, teamId);
  const aero = sumW(W.aero, p, 'aero') + (tr.aero || 0);
  const power = W.power.pu * puPower(e) + sumW(W.power, p, 'power') + (tr.power || 0);
  const tyreWear = W.tyre.pu * e.drivability + sumW(W.tyre, p, 'tyre') + (tr.tyreWear || 0);
  const reliability = W.rel.pu * e.reliability + sumW(W.rel, p, 'rel') + (tr.reliability || 0);
  const pace = PACE.slope * (PACE.aero * aero + PACE.power * power + PACE.tyre * tyreWear) + PACE.icpt + unitTerm(e) + (tr.pace || 0);
  return { pace, power, aero, tyreWear, reliability };
}

// How far the best car is above 100 on each open-ended number. Subtracted from everyone, so differences are kept.
export function gridExcess(state) {
  const ex = { pace: 0, power: 0, aero: 0 };
  for (const id in state.teams) {
    if (!state.teams[id].car) continue;
    const r = carPerfRaw(state, id);
    if (r.pace - 100 > ex.pace) ex.pace = r.pace - 100;
    if (r.power - 100 > ex.power) ex.power = r.power - 100;
    if (r.aero - 100 > ex.aero) ex.aero = r.aero - 100;
  }
  return ex;
}

// The contract query: sim scale, 100 = the best car on the grid when the leader has developed past the old mark.
export function carPerf(state, teamId, excess) {
  const t = state.teams[teamId];
  if (!t || !t.car) { const b = (teamById[teamId] && teamById[teamId].perf) || { pace: 80, power: 85, aero: 80, tyreWear: 82, reliability: 85 }; return { pace: b.pace, power: b.power, aero: b.aero, tyreWear: b.tyreWear, reliability: b.reliability }; }
  const ex = excess || gridExcess(state); const r = carPerfRaw(state, teamId);
  return {
    pace: r2(clamp(r.pace - ex.pace, 0, 100)), power: r2(clamp(r.power - ex.power, 0, 100)), aero: r2(clamp(r.aero - ex.aero, 0, 100)),
    tyreWear: r2(clamp(r.tyreWear, 0, 100)), reliability: r2(clamp(r.reliability, 0, 100)),
  };
}

// All teams at once (one pass for the excess): { [teamId]: perf }.
export function gridPerf(state) {
  const ex = gridExcess(state); const out = {};
  for (const id in state.teams) out[id] = carPerf(state, id, ex);
  return out;
}

// Best value of one part stat on the grid: the frontier that diminishing returns are measured against.
export function frontier(state, partId, stat) {
  let best = 0;
  for (const id in state.teams) { const c = state.teams[id].car; const v = c && c.parts[partId] ? c.parts[partId][stat] : 0; if (v > best) best = v; }
  return best;
}

// ---------- new game ----------
function hash01(s) { let h = 2166136261 >>> 0; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12; return ((h >>> 0) % 100000) / 100000; }
export { hash01 };

// Split a target over parts: a common level with a small, stable per-team character (some teams have a better floor than wings).
function solve(target, fixed, weights, key, lo = 30, hi = 99) {
  const ids = Object.keys(weights).filter(k => k !== 'pu');
  const wsum = ids.reduce((a, k) => a + weights[k], 0);
  const v = (target - fixed) / wsum;
  let offs = ids.map(k => (hash01(key + ':' + k) * 2 - 1) * 3);
  const mean = ids.reduce((a, k, i) => a + weights[k] * offs[i], 0) / wsum;
  offs = offs.map(o => o - mean);
  const room = Math.max(0, Math.min(hi - v, v - lo)); const big = Math.max(1e-6, ...offs.map(Math.abs));
  const scale = Math.min(1, room / big);
  const out = {}; let got = fixed;
  ids.forEach((k, i) => { out[k] = r1(clamp(v + offs[i] * scale, lo, hi)); got += weights[k] * out[k]; });
  return { values: out, residual: target - got };
}

// Next chassis name: the trailing number of the real 2026 name moves on one per season (FW48 -> FW49, SF-26 -> SF-27).
// A founded team (update 12) counts from its first season. With no chassis name in its definition the car is "<code>-<yy>".
export function chassisName(teamId, season) {
  const T = teamById[teamId]; const custom = !!(T && T.custom);
  if (custom && !T.chassis) return T.code ? `${T.code}-${String(season).slice(2)}` : 'Car';
  const base = (T && T.chassis) || 'Car';
  const m = base.match(/^(.*?)(\d+)$/); if (!m) return base;
  const n = String(+m[2] + (custom ? Math.max(0, season - (T.since || season)) : season - 2026)); return m[1] + (n.length < m[2].length ? n.padStart(m[2].length, '0') : n);
}

export function buildCar(state, teamId) {
  const T = teamById[teamId]; const perf = (T && T.perf) || { pace: 80, power: 85, aero: 80, tyreWear: 82, reliability: 85 };
  const e = enginePerfFor(state, teamId);
  const A = solve(perf.aero, 0, W.aero, teamId + ':aero');
  const P = solve(perf.power, W.power.pu * puPower(e), W.power, teamId + ':power');
  const Ty = solve(perf.tyreWear, W.tyre.pu * e.drivability, W.tyre, teamId + ':tyre');
  const R = solve(perf.reliability, W.rel.pu * e.reliability, W.rel, teamId + ':rel', 25, 99);
  const parts = {};
  for (const p of PARTS) {
    const o = { mk: 1, n: 0 };
    if (A.values[p.id] != null) o.aero = A.values[p.id];
    if (P.values[p.id] != null) o.power = P.values[p.id];
    if (Ty.values[p.id] != null) o.tyre = Ty.values[p.id];
    o.rel = R.values[p.id];
    parts[p.id] = o;
  }
  const raw = PACE.slope * (PACE.aero * perf.aero + PACE.power * perf.power + PACE.tyre * perf.tyreWear) + PACE.icpt;
  const next = {}; for (const id of DEV_PARTS) next[id] = { n: 0 };
  return {
    season: state.season || 2026, name: chassisName(teamId, state.season || 2026), parts,
    trim: { pace: perf.pace - raw - unitTerm(e), aero: A.residual, power: P.residual, tyreWear: Ty.residual, reliability: R.residual },
    projects: [], next, atr: null, log: [], spent: 0, rev: CAR_REV,
  };
}

// ---------- the chassis (update 13) ----------
// What the chassis is worth in pace points: car.trim.pace plus the small remainders left when the parts were solved.
export const conceptOf = (car) => { const tr = car.trim || {}; return (tr.pace || 0) + PACE_PER.aero * (tr.aero || 0) + PACE_PER.power * (tr.power || 0) + PACE_PER.tyreWear * (tr.tyreWear || 0); };
// One rating point of chassis is CHASSIS_PT pace points (a point of floor downforce is 0.36). The best chassis on the grid reads
// CHASSIS_TOP; everyone else reads how far behind it they are, so the number means the same thing every season.
export const CHASSIS_PT = 0.4, CHASSIS_TOP = 95;
// -> { best, mean, n, by: { [teamId]: { concept, rating, rank, gap (rating points behind the best), gapPace } } }
// A career brought over in mid-season is rated with what it is still owed (car.owed) already in: the chassis reads the same before
// and after the second step, so a decision taken in between is taken on the true number.
export function chassisGrid(state) {
  const ids = Object.keys(state.teams).filter(id => state.teams[id].car); const by = {}; let best = -1e9, sum = 0;
  for (const id of ids) { const c = conceptOf(state.teams[id].car) + (state.teams[id].car.owed || 0); by[id] = { concept: c }; if (c > best) best = c; sum += c; }
  for (const id of ids) {
    const o = by[id]; o.gapPace = best - o.concept; o.gap = r1(o.gapPace / CHASSIS_PT); o.rating = r1(clamp(CHASSIS_TOP - o.gapPace / CHASSIS_PT, 30, 99));
    o.rank = 1 + ids.filter(x => by[x].concept > o.concept + 1e-9).length;
  }
  return { best, mean: ids.length ? sum / ids.length : 0, n: ids.length, by };
}
export const chassisRating = (state, teamId) => { const g = chassisGrid(state).by[teamId]; return g ? g.rating : CHASSIS_TOP; };

// ---------- parts and chassis share the gap (update 13) ----------
// On each of downforce, straight line and tyre care a car has a deficit to the best parts of their kind on the grid. The parts
// show SPREAD of it and the chassis carries the rest (car.trim.aero, power, tyreWear): every part stat is pulled towards the best
// of its kind, which stays where it is, and the chassis takes what was removed. Downforce, straight line, tyre care and pace of
// the car are exactly what they were: only the split between the parts and the chassis changes. Done at a new game, when an old
// career is loaded, when a team is founded and every winter (the new chassis is built around the year's parts, so half of what
// the parts gained or lost on the grid is in the chassis of the next car). A car that is already split is left as it is.
// front = { [part + stat]: best value }.
export function partsFront(state, skip = null) {
  const front = {};
  for (const P of PARTS) if (!P.fixed) for (const st of P.stats) {
    let best = -1e9; for (const id in state.teams) { const c = state.teams[id].car; if (id !== skip && c && c.parts[P.id] && c.parts[P.id][st] > best) best = c.parts[P.id][st]; }
    front[P.id + st] = best;
  }
  return front;
}
export function spreadCar(car, front) {
  const tr = car.trim || (car.trim = { pace: 0, aero: 0, power: 0, tyreWear: 0, reliability: 0 });
  for (const st in SPREAD_STATS) {
    const [wk, attr] = SPREAD_STATS[st]; const ps = PARTS.filter(P => !P.fixed && P.stats.includes(st) && front[P.id + st] > -1e9);
    let held = 0, wsum = 0; for (const P of ps) { held += W[wk][P.id] * Math.max(0, front[P.id + st] - car.parts[P.id][st]); wsum += W[wk][P.id]; }
    const all = held - (tr[attr] || 0);                 // the whole deficit on this attribute: parts and chassis
    if (!(all > 0) || !wsum) continue;
    const want = SPREAD * all; if (Math.abs(want - held) < 0.004) continue;
    let moved = 0;
    for (const P of ps) {
      const part = car.parts[P.id]; const best = front[P.id + st]; const v = part[st];
      const nv = r2(held > 0.05 ? (v >= best ? v : best - (want / held) * (best - v)) : v - (want - held) / wsum);
      moved += W[wk][P.id] * (v - nv); part[st] = nv;
    }
    tr[attr] = Math.round(((tr[attr] || 0) + moved) * 1e4) / 1e4;
  }
  return car;
}
export function spreadGrid(state, ids = Object.keys(state.teams).filter(id => state.teams[id].car)) {
  const front = partsFront(state); for (const id of ids) spreadCar(state.teams[id].car, front);
}

// ---------- winter rebase ----------
// Development never stops, so the raw numbers only go up. At the start of a season every team is shifted by the same amount so that
// the best car is back on the 2026 scale: power units against the 2026 benchmark, then bodywork efficiency, downforce and tyre care,
// and last the pace itself (best car = 100). Differences between teams are untouched.
const TOP = { pu: 96.4, power: 98, aero: 98, tyre: 92 };
export function rebaseGrid(state) {
  const ids = Object.keys(state.teams).filter(id => state.teams[id].car);
  if (!ids.length) return;
  const topOf = (key) => { let top = -1e9; for (const id of ids) top = Math.max(top, carPerfRaw(state, id)[key]); return top; };
  const shift = (stat, weights, d, lo, hi) => { if (Math.abs(d) < 1e-9) return; for (const id of ids) { const p = state.teams[id].car.parts; for (const k in weights) if (k !== 'pu') p[k][stat] = r2(clamp(p[k][stat] - d, lo, hi)); } };
  // power units that race
  const act = Object.values(state.engines || {}).filter(e => e.status === 'supplier');
  if (act.length) {
    const d = Math.max(...act.map(e => puPower(e.perf))) - TOP.pu;
    if (Math.abs(d) > 1e-9) for (const e of act) { e.perf.power = r2(e.perf.power - d); e.perf.energy = r2(e.perf.energy - d); }
  }
  shift('power', W.power, (topOf('power') - TOP.power) / (1 - W.power.pu), 20, 1e9);
  shift('aero', W.aero, topOf('aero') - TOP.aero, 20, 1e9);
  shift('tyre', W.tyre, (topOf('tyreWear') - TOP.tyre) / (1 - W.tyre.pu), 30, 99);
  const d = topOf('pace') - 100;
  if (Math.abs(d) > 1e-9) for (const id of ids) { const tr = state.teams[id].car.trim; tr.pace = r2((tr.pace || 0) - d); }
}

// The teams of a career (11, or 12 once a team has been founded). Without a state: the real teams of 2026.
export const allTeamIds = (state) => (state && state.teams ? Object.keys(state.teams) : TEAMS.map(t => t.id));

// ---------- the first car of a founded team (update 12) ----------
// "A car a little slower than the slowest car on the grid." With the weakest power unit racing, the new car is ENTRY_GAP pace
// points behind the slowest car: 0.15 percent of a lap, about 0.14 s on a 90 second lap. That is what two ordinary upgrades or one
// good floor are worth to a team at the back, so the new team is last on day one and can reach the car ahead within its first
// season if it develops well. A better power unit is worth what it is worth (0.75 pace points a unit point since update 13, so
// any unit two points up on the weakest takes the gap to its floor), but the first car is never closer than ENTRY_MIN_GAP: the
// chassis of a new operation gives the rest away.
export const ENTRY_GAP = 2.5;
export const ENTRY_MIN_GAP = 1.0;
const ENTRY_TRIM = -1;                 // a plain first chassis: mid-table among the chassis ratings of the 2026 grid
const ENTRY_REL = { lo: 72, hi: 84 };  // how reliable the team's own parts are: like the least reliable car's, but never a car that cannot finish

const nonPu = (weights) => 1 - weights.pu;
// The weakest power unit that races: the yardstick the gap is set with.
function weakestUnit(state) {
  let w = null;
  for (const e of Object.values(state.engines || {})) if (e.status === 'supplier' && (!w || puPower(e.perf) < puPower(w))) w = e.perf;
  return w;
}
// What a unit is worth in pace over another, through power and tyre care.
const unitPace = (a, b) => PACE.slope * (PACE.power * W.power.pu * (puPower(a) - puPower(b)) + PACE.tyre * W.tyre.pu * (a.drivability - b.drivability)) + UNIT.k * (puPower(a) - puPower(b));

// Where a new car would stand against the cars in `state` with a given power unit. No state change.
// -> { ref, refRaw, gap, pace (raw), simPace (0..100 scale of carPerf), rank, of } or null when there is no other car
export function entryEstimate(state, teamId, perf, gap = ENTRY_GAP) {
  const ids = Object.keys(state.teams).filter(id => id !== teamId && state.teams[id].car);
  if (!ids.length) return null;
  let ref = null, refRaw = null;
  for (const id of ids) { const r = carPerfRaw(state, id); if (!refRaw || r.pace < refRaw.pace) { ref = id; refRaw = r; } }
  const wk = weakestUnit(state) || perf;
  const g = clamp(gap - unitPace(perf, wk), Math.min(ENTRY_MIN_GAP, gap), gap);
  let top = -1e9; for (const id of ids) top = Math.max(top, carPerfRaw(state, id).pace);
  return { ref, refRaw, weakest: wk, gap: g, pace: refRaw.pace - g, simPace: r2(clamp(refRaw.pace - g - Math.max(0, top - 100), 0, 100)), rank: ids.length + 1, of: ids.length + 1 };
}

// Build that car for a team whose engine deal is already in state.teams[id].engine. The team's own side (downforce, bodywork,
// tyre care, the reliability of its parts) is the same whichever unit it bought; the unit adds its power, drivability and reliability.
export function buildEntryCar(state, teamId, season, gap = ENTRY_GAP) {
  const e = enginePerfFor(state, teamId);
  const tg = entryEstimate(state, teamId, e, gap);
  if (!tg) return buildCar(state, teamId);
  const refCar = state.teams[tg.ref].car; const refEng = enginePerfFor(state, tg.ref); const rt = refCar.trim || {}; const wk = tg.weakest;
  // bodywork a point below the slowest car's, tyre care half a point below
  // (on the scale of the car's numbers: the slowest car's own split between parts and chassis is applied to the new car below)
  const body = Math.max(22, (tg.refRaw.power - W.power.pu * puPower(refEng)) / nonPu(W.power) - 1);
  const tyre = clamp((tg.refRaw.tyreWear - W.tyre.pu * refEng.drivability) / nonPu(W.tyre) - 0.5, 32, 97);
  // downforce is what is left to find for the target lap time with the weakest unit; kept within sight of the slowest car's,
  // the chassis concept takes whatever remains
  const need = ((tg.refRaw.pace - gap - PACE.icpt - ENTRY_TRIM - unitTerm(wk)) / PACE.slope - PACE.power * (W.power.pu * puPower(wk) + nonPu(W.power) * body) - PACE.tyre * (W.tyre.pu * wk.drivability + nonPu(W.tyre) * tyre)) / PACE.aero;
  const aero = clamp(need, Math.max(25, tg.refRaw.aero - 10), tg.refRaw.aero + 2);
  // parts as reliable as the least reliable car's
  let rel = 1e9;
  for (const id in state.teams) {
    if (id === teamId || !state.teams[id].car) continue;
    rel = Math.min(rel, (carPerfRaw(state, id).reliability - ((state.teams[id].car.trim || {}).reliability || 0) - W.rel.pu * enginePerfFor(state, id).reliability) / nonPu(W.rel));
  }
  rel = clamp(rel, ENTRY_REL.lo, ENTRY_REL.hi);
  const key = teamId + ':' + season;
  const A = solve(aero, 0, W.aero, key + ':aero', 20, 1e9);
  const P = solve(nonPu(W.power) * body, 0, W.power, key + ':power', 20, 1e9);
  const Ty = solve(nonPu(W.tyre) * tyre, 0, W.tyre, key + ':tyre');
  const R = solve(nonPu(W.rel) * rel, 0, W.rel, key + ':rel', 25, 99);
  const parts = {};
  for (const p of PARTS) {
    const o = { mk: 1, n: 0 };
    if (A.values[p.id] != null) o.aero = A.values[p.id];
    if (P.values[p.id] != null) o.power = P.values[p.id];
    if (Ty.values[p.id] != null) o.tyre = Ty.values[p.id];
    o.rel = R.values[p.id];
    parts[p.id] = o;
  }
  const next = {}; for (const id of DEV_PARTS) next[id] = { n: 0 };
  const car = { season, name: chassisName(teamId, season), parts, trim: { pace: ENTRY_TRIM, aero: A.residual, power: P.residual, tyreWear: Ty.residual, reliability: R.residual },
    projects: [], next, atr: null, log: [], spent: 0, rev: CAR_REV, entry: { season, gap: tg.gap, behind: tg.ref } };
  spreadCar(car, partsFront(state, teamId));      // parts and chassis share the deficit, as on every other car
  settleEntryCar(state, teamId, car, tg.gap);
  return car;
}
// The chassis closes the sum: the car ends exactly `gap` behind the slowest other car. -> the gap
export function settleEntryCar(state, teamId, car, gap) {
  const t = state.teams[teamId]; const prev = t.car; t.car = car;
  let slow = 1e9; for (const id in state.teams) if (id !== teamId && state.teams[id].car) slow = Math.min(slow, carPerfRaw(state, id).pace);
  if (slow < 1e9) car.trim.pace = (car.trim.pace || 0) + (slow - gap) - carPerfRaw(state, teamId).pace;
  t.car = prev;
  if (car.entry) car.entry.gap = gap;
  return gap;
}
// How far a new car is behind the slowest other car right now (raw pace points; negative when it is no longer last).
export function entryGapNow(state, teamId) {
  let slow = 1e9; for (const id in state.teams) if (id !== teamId && state.teams[id].car) slow = Math.min(slow, carPerfRaw(state, id).pace);
  return slow < 1e9 ? slow - carPerfRaw(state, teamId).pace : 0;
}
