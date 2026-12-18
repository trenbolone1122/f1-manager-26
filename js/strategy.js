// F1 26 race strategy (f1_strategy_engineer).
// Pure logic: no DOM, no Three.js. Runs in the browser and under Node.
//
// It turns the real pit-strategy data in js/data/strategy.js into advice for THIS race at THIS length:
//   buildRaceStrategy()  two to four named options, each rated with the game's own tyre model, one recommended
//   aiPlan()             a plan for an AI driver, drawn from the same real data
//   createPitWall()      follows the player's plan during the race: window, best lap, reminders, quiet re-planning
//
// Lap numbers: "box on lap L" always means the car enters the pits at the end of lap L.
// Real lap numbers are scaled to the race being run (lap * raceLaps / realLaps); the best lap inside a real window is
// then chosen with sim.tyreModel, at the same wear scaling the race itself uses.

import * as SIM from './sim.js';
import { strategyData } from './data/strategy.js';

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const r1 = (x) => Math.round(x * 10) / 10;
const DRY = ['S', 'M', 'H'];
export const COMPOUND = { S: 'Soft', M: 'Medium', H: 'Hard', I: 'Intermediate', W: 'Wet' };
export const compoundName = (c) => COMPOUND[c] || c;
const plural = (c) => compoundName(c) + 's';
const COUNT = ['No', 'One', 'Two', 'Three', 'Four'];
// A Grand Prix shorter than this share of the real distance is a "short race": by default nobody has to stop (see session.js).
export const SHORT_RACE_SHARE = 0.24;
// A real plan this close (seconds over the race) to the tyre model's own optimum counts as the best: about 0.07 s a lap.
export const strategyTolerance = (laps) => Math.max(1.5, 0.07 * laps);

// ---------------------------------------------------------------- tyre life on the driven car
// The driven car (js/physics.js) loses grip fast once a tyre is past its cliff: about a tenth of the lap time on a
// worn-out tyre. sim.tyreModel has a softer curve for whole simulated races, so plans for a driven race are rated
// here instead: wear is followed through each lap, and a lap past the tyre's life costs what it costs on track.
// A plan never asks a stint to run more than OVER_OK laps past the tyre's life.
const WEAR_END = 1.3;                     // a tyre is worn out at 1.3 lives (js/sim.js)
const DEAD_COST = 0.11;                   // share of the lap time lost on a worn-out tyre (measured on track: 0.09 to 0.12)
export const DRIVE_WEAR = 1.06;           // wear of a driven car against the plain model (measured: 0.92 to 1.08)
export const OVER_OK = 0.3;               // laps a planned stint may run past the tyre's life
const MODEL_OK = 0;                       // the game's own plans keep every stint inside the tyre's life
const MODEL_KEEP = 0.93;                  // and, when offered to the player, use at most this share of it (a messy lap or two must not ask for one more stop)
const lifeOf = (c) => (SIM.tyreModel[c] || SIM.tyreModel.M).life;
/** Laps of tyre life the driven car uses per race lap. wearScale: the session's wear scale, wearK: the driver's own factor. */
export const wearRate = (circuit, wearScale = 1, wearK = 1) => wearScale * (SIM.circuitInfo(circuit).tyre || 1) * (wearK || 1) * DRIVE_WEAR;
/** Seconds lost to the tyres on one lap that starts with `age` laps on the set. */
export function planLapCost(circuit, compound, age, rate) {
  const info = SIM.circuitInfo(circuit); const tm = SIM.tyreModel[compound] || SIM.tyreModel.M;
  let k = tm.pace + tm.deg * (age + 0.5) * rate;
  if ((age + 1) * rate > tm.life) {
    const ramp = (WEAR_END - 1) * tm.life; let pen = 0;
    for (let i = 0; i < 6; i++) { const f = ((age + (i + 0.5) / 6) * rate - tm.life) / ramp; if (f > 0) pen += Math.pow(Math.min(1, f), 1.5); }
    k += DEAD_COST * pen / 6;
  }
  return k * info.lap;
}
/** Laps the worst stint of a plan runs past its tyre's life (0 or less: every stint lasts). */
export function planOverLaps(seq, stops, laps, rate) {
  let worst = -Infinity, from = 0;
  for (let i = 0; i < seq.length; i++) { const to = i < stops.length ? stops[i] : laps; worst = Math.max(worst, (to - from) - lifeOf(seq[i]) / rate); from = to; }
  return worst;
}
/** Cost in seconds of one plan on the driven car: tyres plus pit stops. */
export function planCost(circuit, laps, seq, stops, rate) {
  const info = SIM.circuitInfo(circuit); let cost = stops.length * info.pitLoss, from = 0;
  for (let i = 0; i < seq.length; i++) { const to = i < stops.length ? stops[i] : laps; for (let j = 0; j < to - from; j++) cost += planLapCost(info, seq[i], j, rate); from = to; }
  return Math.round(cost * 1000) / 1000;
}

// Tyre cost table: pre[c][n] = seconds lost over the first n laps of a fresh set.
function tables(info, N, rate, compounds = DRY) {
  const pre = {};
  for (const c of compounds) { const a = new Float64Array(N + 1); for (let j = 0; j < N; j++) a[j + 1] = a[j] + planLapCost(info, c, j, rate); pre[c] = a; }
  return pre;
}
// Every one-stop and two-stop compound sequence with its best stop laps, cheapest first: [{ seq, stops, cost, over }].
// The stop laps are the cheapest that keep every stint inside its tyre's life; if there are none, the cheapest of all.
const modelCache = new Map();
function modelPlans(info, N, rate, compounds = DRY, maxStops = 2, keep = 1) {
  const key = `${info.id}|${info.lap}|${info.pitLoss}|${N}|${rate.toFixed(4)}|${compounds.join('')}|${maxStops}|${keep}`;
  if (modelCache.has(key)) return modelCache.get(key);
  const pre = tables(info, N, rate, compounds); const pit = info.pitLoss; const out = [];
  const fresh = {}; for (const c of compounds) fresh[c] = keep * lifeOf(c) / rate + MODEL_OK;      // laps a new set may run
  if (N >= 2) for (const a of compounds) for (const b of compounds) {
    if (a === b) continue;
    let best = Infinity, bl = 0, any = Infinity, al = 1;
    for (let l = 1; l < N; l++) {
      const c = pre[a][l] + pre[b][N - l];
      if (c < any) { any = c; al = l; }
      if (c < best && l <= fresh[a] && N - l <= fresh[b]) { best = c; bl = l; }
    }
    out.push(bl ? { seq: [a, b], stops: [bl], cost: best + pit, fit: true } : { seq: [a, b], stops: [al], cost: any + pit, fit: false });
  }
  if (N >= 3 && maxStops >= 2) {
    const step = N > 40 ? 2 : 1;
    for (const a of compounds) for (const b of compounds) for (const c of compounds) {
      if (a === b && b === c) continue;
      let best = Infinity, b1 = 0, b2 = 0, any = Infinity, a1 = 1, a2 = 2;
      for (let l1 = 1; l1 < N - 1; l1 += step) for (let l2 = l1 + 1; l2 < N; l2 += step) {
        const v = pre[a][l1] + pre[b][l2 - l1] + pre[c][N - l2];
        if (v < any) { any = v; a1 = l1; a2 = l2; }
        if (v < best && l1 <= fresh[a] && l2 - l1 <= fresh[b] && N - l2 <= fresh[c]) { best = v; b1 = l1; b2 = l2; }
      }
      out.push(b1 ? { seq: [a, b, c], stops: [b1, b2], cost: best + 2 * pit, fit: true } : { seq: [a, b, c], stops: [a1, a2], cost: any + 2 * pit, fit: false });
    }
  }
  for (const p of out) { p.cost = Math.round(p.cost * 1000) / 1000; p.over = planOverLaps(p.seq, p.stops, N, rate); }
  out.sort((x, y) => x.cost - y.cost);
  if (modelCache.size > 600) modelCache.clear();
  modelCache.set(key, out);
  return out;
}
// The highest wear rate at which some plan with at most `maxStops` stops still has every stint inside its tyre's life.
function rateLimit(N, compounds, maxStops) {
  let best = 0; const L = (c) => lifeOf(c);
  for (const a of compounds) for (const b of compounds) {
    if (a === b) continue;
    for (let l = 1; l < N; l++) best = Math.max(best, Math.min(L(a) / l, L(b) / (N - l)));
    if (maxStops >= 2) for (const c of compounds) for (let l1 = 1; l1 < N - 1; l1++) for (let l2 = l1 + 1; l2 < N; l2++) best = Math.max(best, Math.min(L(a) / l1, L(b) / (l2 - l1), L(c) / (N - l2)));
  }
  return best;
}
// The cheapest stop laps for a compound sequence with each stop inside its window. Returns { stops, cost } or null.
function bestStops(info, N, seq, wins, rate) {
  const m = seq.length - 1; if (m < 0 || N < seq.length || wins.length !== m) return null;
  const pre = tables(info, N, rate, [...new Set(seq)]);
  let best = Infinity, out = null; const cur = [];
  const walk = (i, prev, acc) => {
    if (i === m) { const c = acc + pre[seq[m]][N - prev]; if (c < best) { best = c; out = cur.slice(); } return; }
    const lo = Math.max(prev + 1, wins[i].open), hi = Math.min(wins[i].close, N - (m - i));
    for (let l = lo; l <= hi; l++) { cur[i] = l; walk(i + 1, l, acc + pre[seq[i]][l - prev]); }
  };
  walk(0, 0, 0);
  return out ? { stops: out, cost: Math.round((best + m * info.pitLoss) * 1000) / 1000, over: planOverLaps(seq, out, N, rate) } : null;
}

// A real plan scaled to an N-lap race: each window keeps its share of the distance, and the cheapest stop laps in it
// are taken. If no lap in the window lets the tyres last, a lap or two either side is tried.
// Returns { stops, cost, over, wins } or null.
function fitReal(info, N, data, p, rate) {
  const m = p.seq.length - 1; let out = null;
  for (let wide = 0; wide <= 2; wide++) {
    const wins = []; let prev = 0, ok = true;
    for (let i = 0; i < m; i++) {
      const open = clamp(Math.max(prev + 1, Math.round(p.windows[i][0] * N / data.laps) - wide), 1, N - (m - i));
      const close = clamp(Math.round(p.windows[i][1] * N / data.laps) + wide, open, N - (m - i));
      if (open <= prev || open > N - (m - i)) { ok = false; break; }
      wins.push({ open, close }); prev = open;
    }
    if (!ok) break;
    const x = bestStops(info, N, p.seq, wins, rate); if (!x) break;
    if (!out || x.over < out.over - 1e-9) { out = x; out.wins = wins; }
    if (out.over <= OVER_OK) break;
  }
  return out;
}

// ---------------------------------------------------------------- wear calibration
// The game has one Soft, one Medium and one Hard for every circuit, while Pirelli brings different compounds to each
// place. So each circuit gets one wear factor, chosen so that the strategy the real field ran (the first plan in the
// data) lasts on the game's tyres with a little in hand and comes out as close as possible to the quickest plan.
// 1 = the game's standard wear.
const factorCache = new WeakMap();        // keyed by the sim info object, so a circuit module and its id never mix
/** Every candidate wear factor for a circuit with its score (lowest wins). For the calibration notes and tests. */
export function wearFactorTable(circuit) {
  const info = SIM.circuitInfo(circuit); const data = strategyData(info.id); const rows = [];
  if (!data || !data.plans || !data.plans.length) return rows;
  const N = info.laps; const main = data.plans[0], second = data.plans[1];
  for (let i = 0; i <= 26; i++) {
    const k = Math.round(30 + i * 5) / 100;                           // 0.30, 0.35 ... 1.60
    const rate = wearRate(info, k, 1);
    const fit = modelPlans(info, N, rate).filter(p => p.over <= MODEL_OK);
    const a = fitReal(info, N, data, main, rate);
    if (!a || !fit.length) continue;
    const top = fit[0];
    const b = second ? fitReal(info, N, data, second, rate) : null;
    // The main real plan must last, also for a driver who is hard on tyres (6 percent more wear). Its gap to the
    // quickest plan counts most, the second real plan a little, and the standard wear wins a close call.
    const hard = planOverLaps(main.seq, a.stops, N, rate * 1.06) - OVER_OK;
    // The number of stops the real field made should also be the quickest in the game at every length and for every
    // driver (their own wear runs from about 0.95 to 1.06).
    let off = 0; const want = Math.min(2, main.seq.length - 1);
    for (const len of ['medium', 'long', 'full']) for (const wk of [0.95, 1.06]) {
      const n = SIM.raceLaps(info, len); if (n < 2 * want + 1) continue;
      const t = modelPlans(info, n, wearRate(info, SIM.wearScaleFor(info, n, false) * k, wk)).find(p => p.over <= MODEL_OK);
      if (!t || t.stops.length !== want) off++;
    }
    const score = (a.cost - top.cost) + (b ? 0.3 * Math.min(30, Math.max(0, b.cost - top.cost) + (b.over > OVER_OK ? 10 : 0)) : 0) + 3 * Math.abs(k - 1) + (a.over > OVER_OK ? 60 + 40 * a.over : 0) + (hard > 0 ? 15 * hard : 0) + 8 * off;
    rows.push({ k, score: r1(score), off, main: main.seq.join('-') + ' ' + a.stops.join('/'), gap: r1(a.cost - top.cost), over: r1(a.over), top: top.seq.join('-') + ' ' + top.stops.join('/') });
  }
  return rows;
}
// Sepang: the briefing's dry plan opens with 14 laps on Softs, which no setting of the game's tyres allows together
// with a second stop. The factor is set by hand so that two stops are needed, as the briefing expected.
const WEAR_SET = { sepang: 1.05 };
export function wearFactor(circuit) {
  const info = SIM.circuitInfo(circuit);
  if (factorCache.has(info)) return factorCache.get(info);
  let best = 1, bestScore = Infinity;
  if (WEAR_SET[info.id]) { factorCache.set(info, WEAR_SET[info.id]); return WEAR_SET[info.id]; }
  for (const r of wearFactorTable(info)) if (r.score < bestScore - 1e-9) { bestScore = r.score; best = r.k; }
  factorCache.set(info, best);
  return best;
}

function stintsOf(seq, stops, N) {
  const out = []; let from = 0;
  for (let i = 0; i < seq.length; i++) { const to = i < stops.length ? stops[i] : N; out.push({ compound: seq[i], from: from + 1, to, laps: to - from }); from = to; }
  return out;
}
function titleOf(seq) {
  const n = seq.length - 1;
  if (n === 0) return `No stop: ${plural(seq[0])} to the flag`;
  return `${COUNT[n] || n} stop${n > 1 ? 's' : ''}: ${seq.map(compoundName).join(', ')}`;
}
function planLine(o) {
  if (!o.stops.length) return 'No pit stop.';
  return o.stops.map((l, i) => {
    const w = o.windows[i]; const win = w.open === w.close ? '' : ` (window laps ${w.open} to ${w.close})`;
    return `${i === 0 ? 'Box' : 'then'} on lap ${l} for ${plural(o.seq[i + 1])}${win}`;
  }).join(', ') + '.';
}
function realLine(p, data) {
  if (!p || !p.windows || !p.windows.length) return '';
  const w = p.windows.map(x => (x[0] === x[1] ? `lap ${x[0]}` : `laps ${x[0]} to ${x[1]}`)).join(' and ');
  const src = p.basis === 'pirelli' ? 'Pirelli window' : p.basis === 'race' ? `${data.year} race` : p.basis === 'rule' && data.maxStint ? `From the ${data.maxStint}-lap limit` : 'Pre-race forecast';
  return `${src}: ${w} of ${data.laps}${p.estimated ? ' (estimated)' : ''}`;
}
const SPRINT_WHY = {
  S: 'The most grip, as long as the wear holds to the flag.',
  M: 'The safe choice: quick enough and it lasts the distance.',
  H: 'Slow to warm up, steady to the end.',
};

/**
 * buildRaceStrategy(circuit, laps, { sprint, compounds })
 * circuit: id, circuit module or sim info. laps: laps of the race being run.
 * Returns {
 *   circuitId, gp, laps, realLaps, sprint, shortRace, data (the real data entry or null), wearFactor, wearScale,
 *   options: [{ id, name, seq, stops, windows:[{open,best,close}], stints, cost, delta, why, plan, real, source,
 *               estimated, recommended, fullRules, noStop }],   two to four, the recommended one first
 *   recommended: option id,
 *   field: every real plan that fits this race (used for the AI) }
 * fullRules: the option needs the normal Grand Prix rules (wear scaled to the real race, two compounds, so a stop).
 * In a short race these are offered next to a "No stop" option that keeps the short-race rules.
 */
export function buildRaceStrategy(circuit, laps, { sprint = false, compounds = DRY, wearK = 1 } = {}) {
  const info = SIM.circuitInfo(circuit); const N = Math.max(1, laps | 0);
  const data = strategyData(info.id);
  const shortRace = !sprint && N < SHORT_RACE_SHARE * (info.laps || 50);
  const out = { circuitId: info.id, gp: (data && data.gp) || '', laps: N, realLaps: (data && data.laps) || info.laps, sprint, shortRace, data, wearFactor: 1, wearScale: 1, wearK: wearK || 1, eased: false, options: [], recommended: null, field: [] };
  const can = (seq) => seq.every(c => compounds.includes(c));
  const dry = DRY.filter(c => compounds.includes(c));
  // one set to the flag, cheapest first, with the laps it would run past its life
  const noStops = (rate) => dry.map(c => ({ seq: [c], stops: [], cost: planCost(info, N, [c], [], rate), over: planOverLaps([c], [], N, rate) })).sort((a, b) => a.cost - b.cost);
  const lasts = (list) => { const fit = list.filter(p => p.over <= OVER_OK); return fit.length >= Math.min(2, list.length) ? fit : list.slice().sort((a, b) => a.over - b.over).slice(0, 2).sort((a, b) => a.cost - b.cost); };

  if (sprint || N < 2) {
    const ws = SIM.wearScaleFor(info, N, true); out.wearScale = ws;
    const sp = data && data.sprint;
    const list = lasts(noStops(wearRate(info, ws, wearK)));       // a tyre that gives up before the flag is not offered
    const best = list.length ? list[0].cost : 0;
    out.options = list.map(p => ({
      id: 'sprint-' + p.seq[0], name: `${plural(p.seq[0])} to the flag`, seq: p.seq.slice(), stops: [], windows: [], stints: stintsOf(p.seq, [], N),
      cost: p.cost, delta: r1(p.cost - best), over: p.over, source: sp && sp.start === p.seq[0] ? 'race' : 'model', estimated: !!(sp && sp.estimated),
      why: sp && sp.start === p.seq[0] ? sp.note : SPRINT_WHY[p.seq[0]], plan: 'No pit stop: a sprint has no mandatory stop.', real: '', recommended: false, fullRules: false, noStop: true,
    }));
    // the real sprint tyre wins a close call
    let rec = out.options.find(o => o.over <= OVER_OK) || out.options[0];
    const realOpt = sp && out.options.find(o => o.seq[0] === sp.start);
    if (realOpt && realOpt.over <= OVER_OK && realOpt.cost - rec.cost <= Math.max(1, 0.05 * Math.abs(best))) rec = realOpt;
    if (rec) { rec.recommended = true; out.recommended = rec.id; for (const o of out.options) o.delta = r1(o.cost - rec.cost); out.options.sort((a, b) => (b.recommended - a.recommended) || (a.cost - b.cost)); }
    return out;
  }

  const k = wearFactor(info); let ws = SIM.wearScaleFor(info, N, false) * k;
  const maxStops = Math.max(1, Math.floor((N - 1) / 2));
  // Stops a plan may need at this length: one in a short race, two otherwise. Where the real wear would ask for more
  // (a two-stop circuit run over five laps, a driver who is very hard on tyres), wear is eased until such a plan lasts.
  const allowed = shortRace ? 1 : Math.min(2, maxStops);
  const unit = wearRate(info, 1, wearK);
  const limit = 0.97 * MODEL_KEEP * rateLimit(N, dry, allowed);
  if (limit > 0 && ws * unit > limit) { ws = limit / unit; out.eased = true; }
  const rate = ws * unit;
  out.wearFactor = k; out.wearScale = ws;
  const real = [];
  if (data) {
    data.plans.forEach((p, idx) => {
      const m = p.seq.length - 1;
      if (!can(p.seq) || m > maxStops || m < 1 || N < p.seq.length) return;
      const b = fitReal(info, N, data, p, rate); const wins = b && b.wins;
      if (!b) return;
      const id = p.seq.join('-') + (p.id ? '-' + p.id : '');
      if (real.some(o => o.seq.join() === p.seq.join() && o.stops.join() === b.stops.join())) return;      // two real plans that scale to the same thing
      const o = { id, name: titleOf(p.seq), seq: p.seq.slice(), stops: b.stops, windows: wins.map((w, i) => ({ open: w.open, best: b.stops[i], close: w.close })), stints: stintsOf(p.seq, b.stops, N),
        cost: b.cost, delta: 0, over: b.over, source: p.basis || 'race', estimated: !!p.estimated, why: p.why, plan: '', real: realLine(p, data), rank: idx, recommended: false, fullRules: true, noStop: false };
      o.plan = planLine(o); real.push(o);
    });
  }
  // Only plans whose tyres last are offered (to the player and to the AI). The game tyre model's own best plan joins
  // the list when no real plan lasts at this length, when every real plan is clearly slower (a second stop does not
  // pay in a short race, for one), or when there is no data for the circuit.
  const tol = strategyTolerance(N);
  let model = modelPlans(info, N, rate, dry, Math.min(2, maxStops), MODEL_KEEP).filter(p => p.fit);
  if (!model.length) model = modelPlans(info, N, rate, dry, Math.min(2, maxStops)).filter(p => p.over <= MODEL_OK);
  let options = real.filter(o => o.over <= OVER_OK).sort((a, b) => a.cost - b.cost);
  out.field = options.slice();
  const addModel = (p, why) => {
    const h = Math.max(0, Math.round(3 * N / (info.laps || 50)));
    let prev = 0;
    const windows = p.stops.map((l, i) => {
      // the window stays inside the laps on which both stints still last
      let open = Math.max(prev + 1, l - h), close = Math.min(N - (p.stops.length - i), l + h);
      const next = i + 1 < p.stops.length ? p.stops[i + 1] : N;
      while (open < l && (next - open) - lifeOf(p.seq[i + 1]) / rate > OVER_OK) open++;
      while (close > l && (close - prev) - lifeOf(p.seq[i]) / rate > OVER_OK) close--;
      prev = l; return { open, best: l, close };
    });
    const o = { id: 'model-' + p.seq.join('-'), name: titleOf(p.seq), seq: p.seq.slice(), stops: p.stops.slice(), windows, stints: stintsOf(p.seq, p.stops, N), cost: p.cost, delta: 0, over: p.over,
      source: 'model', estimated: false, why, plan: '', real: '', rank: 9, recommended: false, fullRules: true, noStop: false };
    o.plan = planLine(o); return o;
  };
  const same = (p) => options.some(o => o.seq.join() === p.seq.join());
  if (model.length) {
    const top = model[0];
    if (!options.length) {
      const why = !data ? 'No real data for this circuit: rated by the game tyre model.'
        : real.length ? `The real plans ask more of the tyres than they can give over ${N} laps. Quickest by the game tyre model.`
          : `The real plans do not fit into ${N} laps. Quickest by the game tyre model.`;
      const seen = new Set();
      for (const p of model) { const key = p.seq.slice().sort().join(); if (seen.has(key)) continue; seen.add(key); options.push(addModel(p, why)); if (options.length >= 3) break; }
      out.field = options.slice();
    } else if (top.cost < options[0].cost - tol && !same(top)) {
      const fewer = top.stops.length < options[0].stops.length;
      options.unshift(addModel(top, fewer
        ? `Over ${N} laps an extra stop costs more in the pit lane than fresh tyres give back. Quickest by the game tyre model.`
        : `Not one of the real plans: the game tyre model rates it quickest over ${N} laps.`));
      // The AI races what is quick on these tyres too: this plan and up to two more like it, next to the real ones.
      const seen = new Set([top.seq.join()]); const alt = [];
      for (const p of model) { if (alt.length >= 2 || p.cost > top.cost + tol) break; if (seen.has(p.seq.join()) || same(p)) continue; seen.add(p.seq.join()); alt.push(addModel(p, '')); }
      out.field = [options[0], ...alt, ...out.field];
    }
    // always at least two plans to choose from
    for (const strict of [true, false]) for (const p of model) {
      if (options.length >= 2) break;
      if (same(p) || (strict && options.some(o => o.seq.slice().sort().join() === p.seq.slice().sort().join()))) continue;
      options.push(addModel(p, 'Another plan the tyres can do, rated by the game tyre model.'));
    }
  }
  options.sort((a, b) => a.cost - b.cost);
  const best = options.length ? options[0].cost : 0;
  for (const o of options) o.delta = r1(o.cost - best);
  // drop real plans that are hopeless at this length, keep two to four
  const far = Math.max(8, 0.4 * N);
  options = options.filter((o, i) => i < 2 || o.delta <= far).slice(0, shortRace ? 3 : 4);
  // Recommended: the quickest plan whose tyres last. In a close call the plan the real field favoured wins.
  const near = options.filter(o => o.source !== 'model' && o.cost <= best + tol);                    // real plans beat the game's own in a close call
  const main = near.filter(o => o.cost <= near[0].cost + Math.max(1.5, 0.04 * N)).sort((a, b) => (a.rank - b.rank) || (a.cost - b.cost));      // and the real favourite beats the other real plans
  const rec = main[0] || options[0];
  if (shortRace) {
    const wsShort = SIM.wearScaleFor(info, N, true);
    const all = noStops(wearRate(info, wsShort, wearK));
    const ns = all.find(p => p.over <= OVER_OK) || all.slice().sort((a, b) => a.over - b.over)[0];      // the quickest set that lasts
    if (ns) options.push({ id: 'no-stop', name: 'No stop', seq: ns.seq.slice(), stops: [], windows: [], stints: stintsOf(ns.seq, [], N), cost: ns.cost, delta: null, over: ns.over, source: 'short', estimated: false,
      why: `Short race rules: tyre wear is eased so one set of ${plural(ns.seq[0])} lasts, and nobody has to stop.`, plan: 'No pit stop for you or the field.', real: '', rank: 99, recommended: false, fullRules: false, noStop: true });
  }
  if (rec) { rec.recommended = true; out.recommended = rec.id; for (const o of options) if (o.delta != null) o.delta = r1(o.cost - rec.cost); }      // seconds against the recommended plan
  options.sort((a, b) => (b.recommended - a.recommended) || ((a.noStop ? 1 : 0) - (b.noStop ? 1 : 0)) || (a.cost - b.cost));
  out.options = options;
  return out;
}
export const optionById = (strategy, id) => (strategy && strategy.options.find(o => o.id === id)) || null;

// One line per fact for the strategy screen, straight from the real data.
export function dataSummary(strategy) {
  const d = strategy && strategy.data; if (!d) return null;
  const lv = (x) => (x ? x.level.charAt(0).toUpperCase() + x.level.slice(1) : '');
  const last = d.races && d.races.find(r => r.dry !== false && r.winner) || (d.races && d.races[0]);
  let race = '';
  if (last) {
    const seq = last.seq ? last.seq.map(compoundName).join(', ') : '';
    race = `${last.winner ? `In ${last.year} ${last.winner} won${seq ? ' on ' + seq : ''}. ` : `${last.year}: `}${last.note || ''}`.trim();
  }
  return {
    gp: d.gp, year: d.year, realLaps: d.laps,
    compounds: ['H', 'M', 'S'].map(c => ({ compound: c, name: compoundName(c), pirelli: d.compounds[c] })),
    pitLoss: d.pitLoss ? { seconds: d.pitLoss.green, estimated: !!d.pitLoss.estimated, neutral: d.pitLoss.neutral || null, neutralKind: d.pitLoss.neutralKind || '' } : null,
    undercut: d.undercut ? { level: lv(d.undercut), note: d.undercut.note || '', estimated: !!d.undercut.estimated } : null,
    safetyCar: d.safetyCar ? { level: lv(d.safetyCar), note: d.safetyCar.note || '', estimated: !!d.safetyCar.estimated } : null,
    tyres: d.tyres || '', summary: d.summary || '', race, maxStint: d.maxStint || 0, sources: (d.sources || []).slice(),
  };
}

// ---------------------------------------------------------------- AI plans
// A plan for one AI driver from the same real data: the main real line most often, the alternatives now and then,
// with the stop lap spread across the real window. rng: a function returning 0..1 (with .gauss() if available).
export function aiPlan(strategy, rng) {
  const list = strategy && strategy.field; if (!list || !list.length) return null;
  const best = Math.min(...list.map(o => o.cost)); const tau = Math.max(2, 0.04 * best);
  const share = [1, 0.5, 0.3, 0.2];
  const w = list.map(o => (share[Math.min(o.rank == null ? 3 : o.rank, 3)]) * Math.exp(-(o.cost - best) / tau));
  let x = rng() * w.reduce((a, b) => a + b, 0), i = 0;
  for (; i < w.length - 1; i++) { x -= w[i]; if (x <= 0) break; }
  const o = list[i]; let prev = 0; const m = o.stops.length;
  const stops = o.windows.map((win, j) => {
    const span = win.close - win.open;
    const g = rng.gauss ? rng.gauss() : (rng() + rng() + rng() - 1.5) * 1.4;
    // two stops are never on consecutive laps where the race leaves room (the second call would come while the car is still in the pit lane)
    const last = strategy.laps - (m - j); const gap = j > 0 && prev + 2 <= last ? 2 : 1;
    const l = clamp(Math.round(win.best + g * Math.max(0.45, span / 3.2)), Math.max(prev + gap, win.open), Math.max(prev + gap, Math.min(win.close, last)));
    prev = l; return l;
  });
  return { seq: o.seq.slice(), stops, id: o.id };
}

// ---------------------------------------------------------------- the pit wall: the player's plan during the race
/**
 * createPitWall({ circuit, laps, option, wearScale, wearK, twoCompound, compounds, undercut })
 * option: one option from buildRaceStrategy (or any { seq, stops, windows }). wearK: the driver's own wear factor.
 * Methods
 *   lapStart(lap, ctx) -> [{ kind, title, text }]   call when the player starts lap `lap` (1 = the first lap).
 *       ctx: { compound, age (laps on this set), wear (0..1), pastCliff, pitRequested,
 *              rival: name of a car close ahead or behind that has just stopped (or null),
 *              traffic: true when a stop now would rejoin among other cars }
 *   pitted(lap, compound)   the player came in at the end of lap `lap` and left on `compound`
 *   plan()                  { seq, stops } as it stands now, for the autopilot and the pit menu
 *   view(lap)               state for the HUD strip. view.must ('amber' | 'red') with view.lapsLeft: the stop is overdue
 * Reminders come once per stop: window open (with the best lap), the lap before the best lap, the best lap, and the
 * last lap of the window. A stop that is ignored is re-planned quietly: one more call on the new best lap, then silence.
 * The wall also watches the wear measured on the car: when the tyres will not reach the planned lap (or the flag), the
 * stop is brought forward, or one more stop is added, and the driver is told once.
 * Where the race needs two compounds and a window closes with no stop made, the stop is overdue: one 'must' call at once,
 * one more half way to the flag, and view().must is set until the second compound is on the car.
 */
export function createPitWall({ circuit, laps, option, wearScale = 1, wearK = 1, twoCompound = true, compounds = DRY, undercut = 'medium' }) {
  const info = SIM.circuitInfo(circuit); const N = Math.max(1, laps | 0);
  let seq = (option && option.seq ? option.seq : ['M']).slice();
  let wins = (option && option.windows ? option.windows : []).map((w, i) => ({ open: w.open, best: (option.stops && option.stops[i]) || w.best, close: w.close }));
  const used = [seq[0]]; const done = [];                  // done: laps of the stops made
  let stint = 0, ignored = 0, said = {}, note = '', lastLap = 1;
  // The overdue stop: a planned window has closed with no stop made while the race still needs a second compound.
  // must: the lap on which that happened (0: not overdue). mustAgain: the lap of the second reminder, half way to the flag.
  let must = 0, mustAgain = 0;
  const needStop = () => twoCompound && new Set(used).size < 2;
  const mustCall = (lap) => { const n = N - lap + 1; return { kind: 'must', title: 'Stop still required', text: `You must use two compounds or you will be disqualified. ${n} lap${n === 1 ? '' : 's'} left. Press B.` }; };
  const span = Math.max(0, Math.round(3 * N / (info.laps || 50)));
  // Wear: the planned rate (laps of tyre life per race lap) times what the car has shown so far.
  const rate0 = wearRate(info, wearScale, wearK); let live = 1;
  const rate = () => rate0 * live;
  const FLAG_OK = 1;                                         // laps past the tyre's life that are accepted on the run to the flag
  // Tyre life used on the current set. With a wear reading from the car the live rate follows it.
  function measure(compound, age, wear) {
    if (wear == null || !isFinite(wear)) return age * rate();
    const life = lifeOf(compound) * wear * WEAR_END;
    if (age >= 1) { const m = clamp(life / age / rate0, 0.8, 1.8); live = age >= 2 ? m : (live + m) / 2; }
    return life;
  }

  // Best way home from the start of `lap` on `compound` with `life` laps of tyre life used on it.
  // Returns { seq: [next...], stops: [...], cost, over } (over: laps the worst stint runs past its tyre's life).
  function solve(lap, compound, life, wantStops) {
    const Rm = N - lap + 1; if (Rm < 1) return { seq: [], stops: [], cost: 0, over: 0 };
    const need = twoCompound && new Set(used).size < 2;
    const r = rate(), age0 = life / r, left = (lifeOf(compound) - life) / r, pit = info.pitLoss;
    const own = new Float64Array(Rm + 1); for (let j = 0; j < Rm; j++) own[j + 1] = own[j] + planLapCost(info, compound, age0 + j, r);
    const pre = tables(info, Rm, r, compounds); const fresh = {}; for (const c of compounds) fresh[c] = lifeOf(c) / r;
    const planned = seq[stint + 1];
    const pen = (over, ok) => (over > ok ? 200 + 100 * (over - ok) : 0);      // a stint that runs too far past its life is a last resort
    let best = Infinity, out = { seq: [], stops: [], over: 0 };
    if (!need) { const o = Rm - left; best = own[Rm] + pen(o, FLAG_OK); out.over = o; }
    if (wantStops >= 1 || need) for (let l = lap; l <= N - 1; l++) for (const b of compounds) {
      if (need && b === compound) continue;
      const o1 = (l - lap + 1) - left, o2 = (N - l) - fresh[b];
      const c = own[l - lap + 1] + pit + pre[b][N - l] - (b === planned ? 0.3 : 0) + pen(o1, OVER_OK) + pen(o2, OVER_OK);
      if (c < best) { best = c; out = { seq: [b], stops: [l], over: Math.max(o1, o2) }; }
    }
    if (wantStops >= 2 && Rm >= 5) {
      const step = Rm > 40 ? 2 : 1;
      for (let l1 = lap; l1 <= N - 2; l1 += step) for (let l2 = l1 + 1; l2 <= N - 1; l2 += step) for (const b1 of compounds) for (const b2 of compounds) {
        if (need && b1 === compound && b2 === compound) continue;
        const o1 = (l1 - lap + 1) - left, o2 = (l2 - l1) - fresh[b1], o3 = (N - l2) - fresh[b2];
        const c = own[l1 - lap + 1] + pre[b1][l2 - l1] + pre[b2][N - l2] + 2 * pit + pen(o1, OVER_OK) + pen(o2, OVER_OK) + pen(o3, OVER_OK);
        if (c < best) { best = c; out = { seq: [b1, b2], stops: [l1, l2], over: Math.max(o1, o2, o3) }; }
      }
    }
    out.cost = best; return out;
  }
  // The same, with one more stop when the tyres cannot do it in `want` stops.
  function replan(lap, compound, life, want) {
    let sol = solve(lap, compound, life, want);
    if (sol.over > OVER_OK + 0.2 && want < 2 && N - lap >= 2 * (want + 1)) { const more = solve(lap, compound, life, want + 1); if (more.over < sol.over - 0.2) sol = more; }
    return sol;
  }
  // Laps past the tyre's life in what is left of the plan: this set to its stop (or the flag), then each later stint.
  function planOver(lap, left) {
    const r = rate(); let from = lap - 1, worst = -Infinity;
    for (let i = stint; i < seq.length; i++) {
      const to = wins[i] ? wins[i].best : N;
      worst = Math.max(worst, (to - from) - (i === stint ? left : lifeOf(seq[i]) / r));
      from = to;
    }
    return worst;
  }
  function install(lap, sol) {
    seq = seq.slice(0, stint + 1).concat(sol.seq);
    let prev = lap - 1;
    const fresh = sol.stops.map((l, i) => { const w = { open: Math.max(prev + 1, lap, l - span), best: l, close: Math.min(N - (sol.stops.length - i), l + span) }; prev = l; return w; });
    wins = wins.slice(0, stint).concat(fresh);
  }
  const nextName = () => plural(seq[stint + 1] || 'M');

  function lapStart(lap, ctx = {}) {
    lastLap = lap; const out = [];
    if (lap >= N || ctx.pitRequested) return out;            // the last lap, or the stop is already called
    let w = wins[stint];
    const compound = ctx.compound || seq[stint]; const age = ctx.age || 0;
    const life = measure(compound, age, ctx.wear);
    // an ignored stop: plan again from here, quietly
    if (w && lap > w.close) {
      ignored++; note = 'Plan updated';
      install(lap, replan(lap, compound, life, wins.length - stint));
      w = wins[stint]; said = { quiet: true };
      if (needStop() && !must) {
        // the driver is told at once, and again half way to the flag (the last two laps have their own warning in js/session.js)
        must = lap; mustAgain = lap + Math.round((N - lap + 1) / 2);
        if (w && w.best === lap) said['s' + stint + ':box'] = true;      // one card on this lap, not two
        if (ignored >= 2) said.mute = true;
        out.push(mustCall(lap));
        return out;
      }
      if (!w) return out;
      if (ignored >= 2) said.mute = true;
    }
    if (must && lap === mustAgain && lap > must && lap <= N - 2 && needStop()) {
      mustAgain = 0;
      if (w && w.best === lap) said['s' + stint + ':box'] = true;
      out.push(mustCall(lap));
      return out;
    }
    const left = (lifeOf(compound) - life) / rate();          // laps before this set reaches the end of its life
    const stopName = (x) => (x.best === lap ? `Box this lap for ${nextName()}` : `Box on lap ${x.best} for ${nextName()}`);
    if (!w) {
      // no stop planned, but the tyres will not make it
      if (!said.gone && N - lap >= 2 && (ctx.pastCliff || (N - lap + 1) - left > OVER_OK + 0.5)) {
        const sol = replan(lap, compound, life, 1);
        said.gone = true;
        if (sol.stops.length) {
          install(lap, sol); w = wins[stint]; w.open = Math.min(w.open, lap); note = 'Extra stop';
          if (!said.mute) {
            const k = 's' + stint + ':'; said[k + 'wear'] = said[k + 'open'] = true; if (w.best === lap) said[k + 'box'] = true; else if (w.best === lap + 1) said[k + 'next'] = true;
            out.push({ kind: 'wear', title: stopName(w), text: 'These tyres will not last to the flag.' });
            return out;
          }
        }
      }
      if (!w) return out;
    } else if (!said['s' + stint + ':box'] && lap <= w.best) {
      // the plan against the wear measured so far: stop earlier, or once more, if the tyres will not do it
      const k = 's' + stint + ':';
      if (planOver(lap, left) > OVER_OK + (said[k + 'wear'] ? 0.5 : 0.1)) {
        const was = w.best, stops = wins.length - stint;
        const sol = replan(lap, compound, life, Math.min(2, stops));
        if (sol.stops.length && (sol.stops[0] < was || sol.stops.length > stops || sol.over < planOver(lap, left) - 0.2)) {
          const extra = sol.stops.length > stops;
          install(lap, sol); w = wins[stint]; w.open = Math.min(w.open, lap); note = extra ? 'Extra stop' : w.best < was ? 'Stopping early' : 'Plan updated';
          if (!said.mute && !said[k + 'wear'] && (w.best < was || extra)) {
            said[k + 'wear'] = said[k + 'open'] = true; if (w.best === lap) said[k + 'box'] = true; else if (w.best === lap + 1) said[k + 'next'] = true;
            out.push({ kind: 'wear', title: stopName(w), text: extra ? 'Tyre wear is higher than planned. We need one more stop.' : 'Tyre wear is higher than planned. Stopping early.' });
            return out;
          }
        }
      }
    }
    const key = 's' + stint + ':';
    if (said.mute) return out;
    // live calls, at most one of each per stop
    if (!said[key + 'box']) {
      if ((ctx.pastCliff || ctx.wear >= 0.82) && lap < w.best && !said[key + 'cliff']) {
        said[key + 'cliff'] = said[key + 'wear'] = said[key + 'box'] = true; w.best = lap; w.open = Math.min(w.open, lap); note = 'Tyres finished';
        out.push({ kind: 'wear', title: `Box this lap for ${nextName()}`, text: 'These tyres are finished. Stopping early.' });
        return out;
      }
      if (ctx.rival && undercut !== 'weak' && lap >= w.open && lap < w.best && !said[key + 'rival']) {
        said[key + 'rival'] = said[key + 'box'] = true; w.best = lap; note = 'Covering ' + ctx.rival;
        out.push({ kind: 'rival', title: `Box this lap for ${nextName()}`, text: `${ctx.rival} has stopped. We cover the undercut.` });
        return out;
      }
      if (ctx.traffic && lap === w.best && lap < w.close && !said[key + 'traffic']) {
        said[key + 'traffic'] = true; w.best = lap + 1; note = 'Avoiding traffic';
        out.push({ kind: 'traffic', title: 'Stay out one more lap', text: `Traffic at the pit exit. Box on lap ${w.best} instead.` });
        return out;
      }
    }
    if (lap === w.best) {
      if (!said[key + 'box']) {
        said[key + 'box'] = true;
        const first = lap === w.open && !said[key + 'open'] && !said.quiet; said[key + 'open'] = true;
        out.push({ kind: 'box', title: `Box this lap for ${nextName()}`, text: first ? 'Pit window open. This is the best lap to stop.' : 'This is the best lap to stop.' });
      }
    } else if (!said.quiet) {
      if (lap === w.open && !said[key + 'open']) {
        said[key + 'open'] = true;
        out.push({ kind: 'window', title: 'Pit window open', text: `Best lap to box: lap ${w.best}.` });
      } else if (lap === w.best - 1 && !said[key + 'next']) {
        said[key + 'next'] = true;
        out.push({ kind: 'next', title: 'Box next lap', text: `Lap ${w.best} is the best lap to stop for ${nextName()}.` });
      } else if (lap === w.close && lap > w.best && !said[key + 'close']) {
        said[key + 'close'] = true;
        out.push({ kind: 'closing', title: 'Pit window closing', text: `Last good lap to box for ${nextName()}.` });
      }
    }
    return out;
  }

  function pitted(lap, compound) {
    const w = wins[stint]; const planned = seq[stint + 1];
    const onPlan = !!w && compound === planned && lap >= w.open && lap <= w.close;
    done.push(lap); used.push(compound);
    wins[stint] = { open: lap, best: lap, close: lap, done: true };
    seq = seq.slice(0, stint + 1).concat([compound], onPlan ? seq.slice(stint + 2) : []);
    if (!w) wins.length = stint + 1;
    stint++; said = {}; note = '';
    if (!onPlan) {
      // off the plan (another lap, another tyre, or an extra stop): work out the rest again, without a word
      if (lap < N) install(lap + 1, replan(lap + 1, compound, 0, Math.min(2, Math.max(0, wins.length - stint))));
      else wins.length = stint;
      note = wins[stint] ? 'Plan updated' : '';
    } else {
      // keep the later windows after this stop
      for (let i = stint, prev = lap; i < wins.length; i++) { const x = wins[i]; x.open = Math.max(x.open, prev + 1); x.best = Math.max(x.best, x.open); x.close = Math.max(x.close, x.best); prev = x.best; }
    }
  }

  const plan = () => ({ seq: seq.slice(), stops: wins.map(w => w.best) });
  function view(lap = lastLap) {
    const w = wins[stint]; const total = seq.length;
    const v = { stint: stint + 1, stints: total, compound: seq[stint], next: seq[stint + 1] || null, open: 0, best: 0, close: 0, lapsToWindow: 0, lapsToBest: 0,
      phase: 'none', inWindow: false, boxNow: false, text: 'To the flag', short: 'To flag', note, lap, laps: N, ignored, seq: seq.slice(), stops: wins.map(x => x.best), wear: live };
    // overdue: the strip warns until the second compound is on the car, amber first and red in the final third of the race
    if (must && needStop()) { v.must = lap - 1 >= 2 * N / 3 || N - lap + 1 <= 2 ? 'red' : 'amber'; v.lapsLeft = N - lap + 1; }
    if (!w || w.done) return v;
    v.open = w.open; v.best = w.best; v.close = w.close; v.lapsToWindow = Math.max(0, w.open - lap); v.lapsToBest = w.best - lap;
    v.inWindow = lap >= w.open && lap <= w.close; v.boxNow = lap === w.best;
    if (lap < w.open) { v.phase = 'before'; const n = w.open - lap; v.text = `Window in ${n} lap${n > 1 ? 's' : ''}`; v.short = `Box L${w.best}`; }
    else if (lap === w.best) { v.phase = 'best'; v.text = 'Box this lap'; v.short = 'Box now'; }
    else if (lap < w.best) { v.phase = 'open'; v.text = `Window open, best lap ${w.best}`; v.short = `Box L${w.best}`; }
    else if (lap <= w.close) { v.phase = 'closing'; v.text = lap === w.close ? 'Window closing' : 'Window open'; v.short = 'Box now'; }
    else { v.phase = 'late'; v.text = 'Window passed'; v.short = 'Late'; }
    return v;
  }
  return { lapStart, pitted, plan, view, get stint() { return stint; }, get ignored() { return ignored; } };
}
