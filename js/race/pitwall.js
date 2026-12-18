// F1 Manager 26: the pit wall of every car in a race (fm_race_engineer). Pure, runs under Node.
// Used by js/race/model.js. R is the race state, c a car.
//   initPlan     the starting tyres and the stint plan (real strategy data through js/strategy.js)
//   decide       the call a few hundred metres before the pit entry, every lap: rivals and "auto" cars decide for
//                themselves (weather crossover, safety car, undercut, cover, worn tyres, the two-compound rule);
//                the player's cars follow their plan and the player's calls
//   drive        twice a second: pace and energy modes for rivals and auto cars, radio and advice for the player
//   predictPlan  stint times for the strategy editor, wet-aware
import * as SIM from '../sim.js';
import * as STRAT from '../strategy.js';
import * as WX from './weather.js';
import { tyreK, PACE } from './model.js';

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const SLICKS = ['S', 'M', 'H'];
const lifeOf = (c) => (SIM.tyreModel[c] || SIM.tyreModel.M).life;
const name = (c) => STRAT.compoundName(c);
const stratCache = new Map();
function strategyFor(R, c) {
  const wk = Math.round((c.e.wearK || 1) * 50) / 50, key = `${R.info.id}|${R.N}|${R.sprint}|${wk}`;
  if (!stratCache.has(key)) { if (stratCache.size > 300) stratCache.clear(); stratCache.set(key, STRAT.buildRaceStrategy(R.info, R.N, { sprint: R.sprint, wearK: wk })); }
  return stratCache.get(key);
}
const stints = (seq, stops, N) => seq.map((cmp, i) => ({ compound: cmp, laps: (i < stops.length ? stops[i] : N) - (i ? stops[i - 1] : 0) }));
/** The lap at whose end the car is planned to box next, or null. */
export const stopLap = (c) => (c.stint < c.plan.length - 1 ? c.stintStart + c.plan[c.stint].laps : null);
const ruleOpen = (R, c) => !R.sprint && !R.declaredWet && !R.usedRain && new Set(c.used.filter(WX.isSlick)).size < 2;
const rainClass = (w) => (w >= WX.CROSSOVER.interWet ? 'W' : 'I');

// The lap at whose end the forecast expects a track for slicks (rain over, one more lap to dry), or null when it stays wet.
function dryLap(R) {
  const f = R.wx.forecast || [], N = R.N, lapT = R.T0 * 1.08; if (!f.length) return null;
  const wetAt = (lap) => { const t = lap * lapT, b = f.find(q => t >= q.t0 && t < q.t1) || f[f.length - 1]; return b.chance >= 0.4 && b.rain > 0.03; };
  let last = -1; for (let lap = 0; lap < N; lap++) if (wetAt(lap)) last = lap;
  if (last >= N - 3) return null;
  return clamp(last + 1, 1, N - 2);          // early is safe: the stop waits a lap at a time until the track is ready
}
export function initPlan(R, c, wet) {
  const N = R.N;
  if (wet) {
    const cmp = rainClass(Math.max(R.wx.line, R.wx.lineIn(R.T0 * 2))); c.plan = [{ compound: cmp, laps: N }];
    // the player's cars start with the plan the forecast suggests: rain tyres until the track should be dry, then the slick that reaches the flag.
    // (The other pit walls decide lap by lap.) The stop waits for the track: see decide().
    if (c.isPlayer) {
      const L = dryLap(R); c.rate = c.rate || STRAT.wearRate(R.info, R.ws, c.e.wearK || 1);
      if (L != null && N - L >= 2) c.plan = [{ compound: cmp, laps: L }, { compound: pickSlick(R, c, N - L), laps: N - L }];
      // rain all the way: one set to the flag, as the rest of the field plans it. If the set only lasts when it is nursed, the car
      // starts on Conserve (the player can change it); if it cannot last even then, a fresh set at half distance
      else if (L == null && N >= 6) {
        const use = N * c.rate * WX.wetWear(cmp, (R.wx.line + R.wx.lineIn(R.T0 * 6)) / 2), life = lifeOf(cmp);
        if (use * PACE.conserve.wear > life * 1.25) { const h = Math.ceil(N / 2); c.plan = [{ compound: cmp, laps: h }, { compound: cmp, laps: N - h }]; }
        else if (use > life * 1.05) { c.pace = 'conserve'; c.nurse = true; }
      }
    }
  }
  else {
    const st = strategyFor(R, c); let p = null;
    if (c.isPlayer) { const o = st.options.find(x => x.recommended) || st.options[0]; if (o) p = { seq: o.seq, stops: o.stops }; }
    else p = STRAT.aiPlan(st, c.rng);
    if (!p || !p.seq || !p.seq.length) { const q = SIM.planStrategies(R.info, N, { sprint: R.sprint, wearScale: R.ws })[0]; p = { seq: q.seq, stops: q.stops }; }
    c.plan = stints(p.seq, p.stops, N);
  }
  c.stint = 0; c.stintStart = 0; R.setTyres(c, c.plan[0].compound);
  if (c.isPlayer) c.st.wearHistory = [0];
  c.tyre.temp = 0.8;
}

// Returning a car to the manager restores their calls, not the engineer's last
// temporary attack or harvest mode. The pit plan and any committed stop stay intact.
export function control(c, auto, pace) {
  if (typeof pace === 'string' && Object.hasOwn(PACE, pace)) { c.pace = pace; c.manualPace = true; }
  if (auto && (!c.auto || pace)) c.st.managerModes = { pace: c.pace, energy: c.st.managerModes?.energy ?? c.energy };
  if (!auto && c.auto && c.st.managerModes) {
    if (!pace) c.pace = c.st.managerModes.pace;
    c.energy = c.st.managerModes.energy;
    c.st.managerModes = null;
  }
  c.auto = auto;
}

// Project from the actual effective wear, not the number of laps printed on the
// tyre. A shortened race, preparation, the racing line and instructions all
// affect wear. The grip cliff occurs before the condition meter reaches zero.
export function projectStint({ compound, rate, pace, start = 0, end, total, eff = 0, line = 0, wetAt, instr, defending, neutral, lapTime = 0 }) {
  const tm = SIM.tyreModel[compound] || SIM.tyreModel.M, mode = PACE[pace] || PACE.balanced;
  const base = rate * mode.wear * (instr?.kerbs === false ? 0.94 : 1) * (instr?.liftCoast ? 0.93 : 1) * (defending ? 1.06 : 1);
  const perLap = base * WX.wetWear(compound, line) * tm.wear;
  let limit = eff >= tm.life ? start : null, cost = 0, lastRate = base;
  for (let at = start; at < end; ) {
    const lap = Math.floor(at) + 1, span = Math.min(end, lap) - at, w = wetAt ? wetAt(lap) : line;
    // Only assume reduced safety car wear for the rest of the current lap.
    lastRate = base * WX.wetWear(compound, w) * (neutral && at === start ? 0.3 : 1);
    const use = span * lastRate;
    if (limit == null && eff + use >= tm.life) limit = at + (tm.life - eff) / lastRate;
    if (lapTime) cost += span * lapTime * (mode.k + tyreK(compound, eff + use * 0.5) + WX.wetLoss(compound, w));
    eff += use; at += span;
  }
  if (limit == null) limit = end + (tm.life - eff) / lastRate;
  const lap = Math.min(total, Math.floor(start) + 1), cliff = Math.max(lap, Math.floor(limit));
  const span = Math.max(1, Math.round(total * 0.06)), best = Math.max(lap, Math.min(end, cliff));
  const window = lap < total && (end < total || eff > tm.life)
    ? { open: Math.max(lap, best - span), best, close: Math.min(total - 1, cliff, best + span) } : null;
  return {
    end, cost, perLap, window, cliff, over: eff > tm.life, endWear: clamp(eff * tm.wear, 0, 1),
    delta: lapTime * mode.k, wearDelta: Math.round(100 * (mode.wear - 1)),
  };
}

// Seconds the tyres cost over `laps` laps on `compound` from effective age `eff0`, dry.
function stintCost(R, c, compound, laps, eff0 = 0) { let s = 0; for (let i = 0; i < laps; i++) s += tyreK(compound, eff0 + (i + 0.5) * c.rate); return s * R.T0; }
/** A stop for worn-out tyres has to win back more than it costs over the laps that are left. */
function freshPays(R, c, compound, left, loss) {
  const rate = c.tyre.age > 3 ? Math.min(c.rate, c.tyre.eff / c.tyre.age) : c.rate;          // the wear this set has really shown
  let stay = 0; for (let i = 0; i < left; i++) stay += tyreK(c.tyre.compound, c.tyre.eff + (i + 0.5) * rate);
  return stay * R.T0 - stintCost(R, c, compound, left, 0) > loss * 1.25 + 3;          // the margin is for the places a late stop gives away
}
/** The slick (or rain tyre) to fit now for `lapsLeft` laps. */
export function pickCompound(R, c, lapsLeft) {
  const w = Math.max(R.wx.line, Math.min(R.wx.lineIn(R.T0 * 1.5), R.wx.line + 0.25));
  if (w >= WX.CROSSOVER.slickInter) return rainClass(w);
  return pickSlick(R, c, lapsLeft);
}
/** The dry tyre that does `lapsLeft` laps best: the quickest one that reaches the flag. */
export function pickSlick(R, c, lapsLeft) {
  const left = lapsLeft == null ? R.N - (c.lapsDone + 1) : lapsLeft; const open = ruleOpen(R, c), only = c.used.filter(WX.isSlick)[0];
  let best = 'M', bc = Infinity;
  for (const cmp of SLICKS) {
    if (open && cmp === only && WX.isSlick(c.tyre.compound)) continue;
    const over = left * c.rate - lifeOf(cmp) * 1.04;
    const cost = stintCost(R, c, cmp, left) + (over > 0 ? over / c.rate * 2.5 + R.trk.pitLoss * 0.6 : 0);
    if (cost < bc) { bc = cost; best = cmp; }
  }
  return best;
}
// The rest of the race after fitting `compound` with `left` laps to go: one stint, or two when the tyre cannot last.
function restPlan(R, c, compound, left) {
  if (left <= 0) return [];
  if (!WX.isSlick(compound)) return [{ compound, laps: left }];
  const open = ruleOpen(R, c) && new Set(c.used.filter(WX.isSlick).concat(compound)).size < 2;
  let best = null, bc = Infinity;
  if (!open && left * c.rate <= lifeOf(compound) * 1.06) { best = [{ compound, laps: left }]; bc = stintCost(R, c, compound, left); }
  if (left >= 2) for (const x of SLICKS) {
    if (open && x === compound) continue;
    for (let j = 1; j < left; j++) {
      if (j * c.rate > lifeOf(compound) * 1.06 || (left - j) * c.rate > lifeOf(x) * 1.06) continue;
      const cost = stintCost(R, c, compound, j) + stintCost(R, c, x, left - j) + R.trk.pitLoss;
      if (cost < bc) { bc = cost; best = [{ compound, laps: j }, { compound: x, laps: left - j }]; }
    }
  }
  return best || [{ compound, laps: left }];
}

// The best tyre to fit now with `left` laps to go, and what the race from here then costs (tyre time plus later stops).
function bestNow(R, c, left) {
  let best = null;
  for (const x of SLICKS) {
    const p = restPlan(R, c, x, left); if (!p.length) continue;
    let cost = (p.length - 1) * R.trk.pitLoss; for (const st of p) cost += stintCost(R, c, st.compound, st.laps);
    if (ruleOpen(R, c) && new Set(c.used.filter(WX.isSlick).concat(p.map(st => st.compound))).size < 2) cost += 60;
    if (!best || cost < best.cost) best = { compound: x, plan: p, cost };
  }
  return best || { compound: pickCompound(R, c, left), plan: [], cost: 0 };
}

/** After a stop at the end of lap `lap` onto `compound`: the plan from here. */
export function pitted(R, c, lap, compound) {
  const done = c.plan.slice(0, c.stint).concat([{ compound: c.plan[c.stint] ? c.plan[c.stint].compound : c.used[c.used.length - 2] || compound, laps: Math.max(1, lap - c.stintStart) }]);
  const left = R.N - lap; let rest;
  const next = c.plan[c.stint + 1];
  if (next && next.compound === compound && (WX.isSlick(compound) || !c.auto) && !(c.auto && c.st.why === 'sc')) {      // the player's plan also goes on after a planned stop for rain tyres
    // the plan goes on: the stint just started takes up the laps the stop came early or late
    rest = c.plan.slice(c.stint + 1).map(s => ({ ...s })); rest[0].laps += left - rest.reduce((a, s) => a + s.laps, 0);
    while (rest.length > 1 && rest[0].laps < 1) { const x = rest.shift(); rest[0].laps += x.laps; }
    if (c.auto && rest[0].laps * c.rate > lifeOf(compound) * 1.15) rest = restPlan(R, c, compound, left);
  } else rest = c.auto ? restPlan(R, c, compound, left) : [{ compound, laps: left }];
  c.plan = done.concat(rest); c.stint = done.length; c.stintStart = lap; c.st.pushLap = lap + 1; c.st.lastStop = lap;
  if (c.isPlayer) c.st.wearHistory = [0];
  // the cars racing this one hear about it
  for (const o of R.cars) { const d = (o.prog - c.prog) * c.k; if (o !== c && !o.out && o.teamId !== c.teamId && d > -5 && d < 8) o.st.rivalPit = { lap, id: c.driverId, compound, t: R.t, ahead: d <= 0 }; }
}

/** Before the start of a race: the car stands on the grid and has not turned a wheel. */
export const onGrid = (R, c) => !R.timed && R.tGo == null && c.stops === 0 && !c.inPit && !c.out;
export function setPlan(R, c, list) {
  if (!Array.isArray(list) || !list.length || R.timed) return false;
  const N = R.N, cur = c.stint, run = c.plan.slice(0, cur).map(s => ({ ...s }));
  const fut = list.slice(cur).filter(s => s && SIM.tyreModel[s.compound]).map(s => ({ compound: s.compound, laps: Math.max(1, Math.round(s.laps || 1)) }));
  if (!fut.length) fut.push({ compound: c.tyre.compound, laps: 1 });
  // On the grid, before the lights go out, the car can still be refitted: the first stint is the player's choice too.
  // After that the stint being run is on the tyre that is on the car.
  if (onGrid(R, c) && cur === 0) {
    if (fut[0].compound !== c.tyre.compound) {
      c.used.length = 0; R.setTyres(c, fut[0].compound); c.tyre.temp = 0.8;
      R.usedRain = R.cars.some(o => o.used.some(x => !WX.isSlick(x)));
    }
    // the pace the pit wall chose for its own one-set rain plan goes with that plan
    if (c.nurse) { c.nurse = false; if (!c.manualPace && c.pace === 'conserve') c.pace = 'balanced'; }
  } else fut[0].compound = c.tyre.compound;
  // the current stint cannot end before the lap the car is on
  const minEnd = c.lapsDone + 1 + (R.fwd(c.s, R.P.entryS) < 60 || c.inPit ? 1 : 0);
  if (fut.length > 1 && c.stintStart + fut[0].laps < minEnd) fut[0].laps = Math.max(1, minEnd - c.stintStart);
  let left = N - c.stintStart;
  for (let i = 0; i < fut.length; i++) { const need = fut.length - 1 - i; if (fut[i].laps > left - need) fut[i].laps = Math.max(1, left - need); left -= fut[i].laps; if (left <= 0) { fut.length = i + 1; break; } }
  if (left > 0) fut[fut.length - 1].laps += left;
  c.plan = run.concat(fut); if (c.box && c.box.planned) c.box = null;
  c.ownPlan = true;          // the player set this plan: the crew does not shorten a stint of it for worn tyres (decide)
  return true;
}

// ------------------------------------------------------------------ weather: change the kind of tyre?
// One judgement for every pit wall and for the advice the player gets. sk: strategy skill, lag: how slow this pit wall is to
// believe the sky, read: how much of the radar it uses. Returns null when the tyre on the car is the right kind, else
// { want: 'slick'|'I'|'W', compound, go, sure }. go: the change pays. sure: staying out is not an option.
export function weatherCall(R, c, left, loss, sk, lag, read) {
  const wx = R.wx, T0 = R.T0, cmp = c.tyre.compound;
  const w0 = wx.line, w1 = wx.lineIn(T0 * 1.2), w2 = wx.lineIn(T0 * 3);
  const wAvg = (1 - read) * w0 + read * (0.3 * w0 + 0.45 * w1 + 0.25 * w2);
  const cur = WX.classOf(cmp), want = WX.bestClass(wAvg);
  if (want === cur) return null;
  if (cur !== 'slick' && want !== 'slick') {
    // intermediates against full wets. Near the boundary they are worth the same lap time, so the change has to repay
    // the stop over the laps that are left, on the track the radar shows for those laps
    // (the radar reaches six laps; beyond that the track is taken to stay as the radar last shows it)
    let total = 0;
    for (let i = 0; i < left; i++) { const w = (1 - read) * w0 + read * wx.lineIn(T0 * (Math.min(i, 5) + 0.5)); total += (WX.wetLoss(cmp, w) - WX.wetLoss(want, w)) * T0; }
    const sure = cur === 'I' && w0 > 0.93 && w1 > 0.9;          // aquaplaning: no lap time argument left
    // back from full wets to intermediates: never straight after the stop for wets, and only on a track that has really dried
    // (under the crossover with a margin now, not getting wetter, and still under it three laps on)
    const X = WX.CROSSOVER.interWet;
    if (cur === 'W' && (c.tyre.age < 3 || w0 > X - 0.04 || w1 > w0 + 0.02 || w2 > X - 0.04)) return { want, compound: want, go: false, sure: false };
    return { want, compound: want, go: sure || total > loss * (1.15 + (1 - sk) * 0.8 + lag * 0.4), sure };
  }
  const alt = want === 'slick' ? 'M' : want;
  const gain = (WX.wetLoss(cmp, wAvg) - WX.wetLoss(alt, wAvg)) * T0;
  const horizon = Math.min(left, 6), wFar = wx.lineIn(T0 * 6);
  // when the change is here to stay the stop has to happen anyway and only its timing is in question;
  // a passing shower has to pay for the stop. Slow strategists wait for more proof.
  const lasting = want === 'slick' ? wFar < WX.CROSSOVER.slickInter : wFar >= WX.CROSSOVER.slickInter;
  const need = lasting ? 0.25 + (1 - sk) * 1.6 + lag * 1.2
    : loss * (0.55 + (1 - sk) * 0.9 + lag * 0.45) / Math.max(1, horizon) + (want === 'slick' ? (1 - sk) * 0.8 : 0);
  const sure = cur === 'slick' && w0 > 0.3;
  const compound = want === 'slick' ? pickSlick(R, c, left) : rainClass(Math.max(wAvg, w1));
  return { want: want === 'slick' ? 'slick' : compound, compound, go: sure || gain > need, sure };
}

// ------------------------------------------------------------------ the call before the pit entry
export function decide(R, c) {
  if (c.finished || c.out || R.chequered || c.inPit) return;
  const N = R.N, lap = c.lapsDone + 1, left = N - lap, wx = R.wx, T0 = R.T0;
  if (left < 1) return;
  if (c.box && c.box.manual) return;
  if (c.st.skipLap === c.lapsDone) return;
  const planned = stopLap(c), nextC = planned != null ? c.plan[c.stint + 1].compound : null;
  const call = (compound, why) => {
    // no double stack by choice: a routine stop waits a lap when the team-mate just ahead is using the box
    const m = (why === 'plan' || why === 'cover' || why === 'undercut') && c.auto && R.flag === 'green' && c.plan[c.stint + 1] && c.plan[c.stint + 1].laps > 1 && c.st.stackLap !== c.lapsDone - 1
      ? R.cars.find(o => o !== c && o.teamId === c.teamId && !o.out && (o.inPit || (o.box && o.box.when === 'now')) && o.prog >= c.prog && (o.prog - c.prog) * c.k < 16) : null;
    if (m && c.tyre.eff < lifeOf(c.tyre.compound) * 1.2) {
      c.st.stackLap = c.lapsDone;
      if (why === 'plan' || stopLap(c) === c.lapsDone + 1) { c.plan[c.stint].laps++; c.plan[c.stint + 1].laps--; }
      return;
    }
    // the engineer never fits a tyre for the wrong weather, whatever the plan said before the clouds moved
    if (c.auto && why !== 'weather' && compound) { const now = pickCompound(R, c, left); if (WX.classOf(now) !== WX.classOf(compound)) compound = now; }
    c.box = { compound, when: 'now', auto: c.auto, planned: why === 'plan' }; c.st.why = why;
  };
  if (!c.auto) {
    // the player's plan runs by itself, but the crew does not bolt on a tyre for the wrong weather: they fit the right kind and say so
    const now = pickCompound(R, c, left), cur = WX.classOf(c.tyre.compound), w0 = wx.line;
    if (planned === lap) {
      let fit = nextC;
      if (WX.classOf(now) !== WX.classOf(nextC)) {
        const same = WX.classOf(now) === cur;          // the weather this stop was planned for has not come
        const worn = same && c.tyre.eff > lifeOf(c.tyre.compound) * 1.15 && left >= 3 && freshPays(R, c, now, left, R.trk.pitLoss);
        if (WX.classOf(nextC) !== cur && left >= 2 && !worn) {
          // a stop planned for a change of weather waits for the weather
          c.plan[c.stint].laps++; c.plan[c.stint + 1].laps--; if (c.plan[c.stint + 1].laps < 1) c.plan.splice(c.stint + 1, 1);
          if (c.st.waitStint !== c.stint) R.say(c, 'planwait', `The plan said ${name(nextC)}s this lap, but the track is not ready. We stay out until it is.`, 'warn', 30);
          c.st.waitStint = c.stint;
          // the forecast was wrong and this set may have to go much further than planned: nurse it if that is what gets it to the flag
          if (same && cur !== 'slick' && !c.nurse && !c.manualPace && c.pace === 'balanced' && wx.lineIn(R.T0 * 3) >= WX.CROSSOVER.slickInter) {
            const more = left * c.rate * WX.wetWear(c.tyre.compound, w0), life = lifeOf(c.tyre.compound);
            if (c.tyre.eff + more > life * 1.05 && c.tyre.eff + more * PACE.conserve.wear <= life * 1.4) {
              c.pace = 'conserve'; c.nurse = true;
              R.say(c, 'nurse', `No sign of a dry track. Pace is on Conserve so these ${name(c.tyre.compound)}s can reach the flag.`, 'info', 999);
            }
          }
          return;
        }
        if (same && !worn) {
          // it never came, and a stop for the same kind of tyre this late gives places away for nothing
          c.plan[c.stint].laps += c.plan[c.stint + 1].laps; c.plan.splice(c.stint + 1, 1);
          R.say(c, 'planoff', `The track never came to us. No stop: we finish on these ${name(c.tyre.compound)}s.`, 'info', 60);
          return;
        }
        fit = now; R.say(c, 'planwx', `The plan said ${name(nextC)}s, but ${WX.isSlick(now) ? 'the track is dry' : WX.isSlick(nextC) ? 'the track is wet' : now === 'W' ? 'there is too much water for them' : 'there is not enough water for them'}. We are fitting ${name(now)}s.`, 'warn', 60);
      }
      // no double stack by choice: when the team-mate just ahead takes the box this lap, a stop that can wait a lap does (not one for rain tyres)
      const mate = (WX.isSlick(fit) || WX.classOf(fit) === cur) && R.flag === 'green' && left >= 3 && c.st.stackLap !== c.lapsDone - 1 && c.tyre.eff < lifeOf(c.tyre.compound) * 1.2
        ? R.cars.find(o => o !== c && o.teamId === c.teamId && !o.out && (o.inPit || (o.box && o.box.when === 'now')) && o.prog >= c.prog && (o.prog - c.prog) * c.k < 16) : null;
      if (mate) {
        c.st.stackLap = c.lapsDone; c.plan[c.stint].laps++; c.plan[c.stint + 1].laps--;
        R.say(c, 'stack', `${mate.name} is in the box this lap. We stop next lap, no queue.`, 'info', 30);
        return;
      }
      if (fit === nextC && c.st.waitStint === c.stint) R.say(c, 'planready', `The track is ready. Box this lap for ${name(nextC)}s.`, 'urgent', 5);
      call(fit, 'plan'); return;
    }
    // Last resort. The pit wall has said nothing and the car is on a tyre that cannot go on: the crew brings it in, once a stint,
    // and the player can still cancel the stop.
    if (c.st.rescued === c.stint || left < 2 || c.tyre.age < 1.2) return;
    const lossNow = R.trk.pitLoss * (R.flag === 'sc' ? 0.5 : R.flag === 'vsc' ? 0.62 : 1);
    // the judgement a sharp pit wall would make. A rain tyre the player asked for stays on while the track wants the other rain tyre:
    // which of the two is the player's call, and the engineer only advises
    const wc = weatherCall(R, c, left, lossNow, 0.9, 0, 0.9), own = cur !== 'slick' && c.st.chose === cur && wc && wc.want !== 'slick', wrong = !!(wc && wc.go && !own);
    c.st.wrongLaps = wrong ? (c.st.wrongLaps | 0) + 1 : 0;
    const life = lifeOf(c.tyre.compound), dead = c.tyre.eff > life * 1.15 && left >= 3 && (planned == null || (planned - lap > 2 && !c.ownPlan)) && freshPays(R, c, now, left, lossNow);
    const urgent = wrong && (wc.sure || (cur !== 'slick' && wc.want === 'slick' && c.tyre.eff > life));
    if ((wrong && (c.st.wrongLaps >= 2 || urgent)) || (!wrong && dead)) {
      const fit = wrong ? wc.compound : now;
      // A drying-track rescue can otherwise trap both cars behind the same
      // train of pit traffic. Stagger once if the inter can do one more lap.
      // Manual orders returned above. Never postpone a change onto rain tyres.
      if (wrong && cur === 'I' && WX.isSlick(fit) && R.flag === 'green' && left >= 3 &&
          c.st.stackLap !== c.lapsDone - 1 && wx.lineIn(T0) < WX.CROSSOVER.slickInter &&
          c.tyre.eff + c.rate * c.prepWear * PACE[c.pace].wear * WX.wetWear('I', wx.lineIn(T0)) <= life * 1.18) {
        const ahead = R.cars.find(o => o !== c && o.teamId === c.teamId && !o.out && !o.finished &&
          (o.inPit || o.box?.when === 'now') && o.prog >= c.prog && (o.prog - c.prog) * c.k < 4);
        if (ahead) {
          c.st.stackLap = c.lapsDone;
          R.say(c, 'stack', `${ahead.name} has the box. One more lap on intermediates, then we reassess for slicks.`, 'info', 30);
          return;
        }
      }
      c.st.rescued = c.stint; call(fit, wrong ? 'weather' : 'worn');
      R.say(c, 'rescue', `No call from the pit wall. Boxing this lap for ${name(fit)}s. Cancel the stop to stay out.`, 'urgent', 5);
    }
    return;
  }
  const cmp = c.tyre.compound, eff = c.tyre.eff, life = lifeOf(cmp), sk = c.stratSkill, rng = c.rng;
  const neutral = R.flag === 'sc' || R.flag === 'vsc';
  // stopping now instead of on the planned lap: can the next set still do its stint?
  const early = planned != null && (c.plan[c.stint + 1].laps + planned - lap) * c.rate <= lifeOf(nextC) * 1.12;
  const loss = R.trk.pitLoss * (R.flag === 'sc' ? 0.5 : R.flag === 'vsc' ? 0.62 : 1);
  // 1. weather: is another kind of tyre quicker by enough, for long enough?
  // a sharp strategist reads the radar; a slow one believes the track only when it is wet (or dry) under the car
  const read = clamp(0.25 + 0.75 * sk - 0.4 * c.st.wetLag, 0, 1);
  const wc = weatherCall(R, c, left, loss, sk, c.st.wetLag, read);
  if (wc && !(c.tyre.age < 1.2 && !neutral)) {
    if (!wc.sure && wc.go && rng() < (1 - read) * 0.45) c.st.skipLap = c.lapsDone;      // one more lap to be sure
    else if (wc.go) { call(wc.compound, 'weather'); return; }
  }
  // Pit entry is before the timing line: a planned two-lap set is still less
  // than two laps old at the decision point. Only defer discretionary stops.
  const due = planned != null && planned <= lap;
  if (!due && c.tyre.age < 2 && !neutral && !(left === 1 && ruleOpen(R, c))) return;
  // 2. damage
  if (c.damage > 0.45 && left >= 4) { call(nextC || pickCompound(R, c, left), 'damage'); return; }
  // 3. a cheap stop under the safety car
  const nid = R.neutralId | 0;
  if (neutral && c.tyre.age >= 2 && !(R.vsc && R.vsc.ending) && !(R.sc && R.sc.ending) && c.st.scTried !== nid + '|' + lap) {
    c.st.scTried = nid + '|' + lap;
    // every pit wall weighs track position against the cheap stop a little differently
    if (c.st.scSeen !== nid) { c.st.scSeen = nid; c.st.scMargin = (1 - sk) * 5 + rng() * 10; }
    if (planned != null && c.st.scStop !== nid) {
      // take it when the race from here is quicker that way, on whatever tyre gets to the flag best
      const now = bestNow(R, c, left), fut = c.plan.slice(c.stint + 1);
      const stay = stintCost(R, c, cmp, planned - lap, eff + c.rate) + fut.reduce((a, x) => a + stintCost(R, c, x.compound, x.laps), 0) + fut.length * R.trk.pitLoss;
      if (now.cost + loss < stay - c.st.scMargin || eff > life * 0.8) { c.st.scStop = nid; call(now.compound, 'sc'); return; }
    }
    if (planned == null && ruleOpen(R, c) && left >= 2) { c.st.scStop = nid; call(pickCompound(R, c, left), 'sc'); return; }
    if (planned == null && WX.isSlick(cmp) && left >= 3 && c.tyre.age >= 4) {
      // a free set of tyres: only when it pays for the stop and the places it costs
      const nc = pickCompound(R, c, left), gain = stintCost(R, c, cmp, left, eff) - stintCost(R, c, nc, left, 0);
      if (c.st.scStop !== nid && gain > loss + 5 + (1 - sk) * 4 && rng() < 0.45 + 0.4 * sk) { c.st.scStop = nid; call(nc, 'sc'); return; }
    }
  }
  // 4. the plan
  if (due) { call(nextC, 'plan'); return; }
  if (!neutral && planned != null && planned > lap && planned - lap <= Math.max(1, Math.round(N * 0.055)) && eff > life * 0.4 && early) {
    const lv = R.trk.strategy && R.trk.strategy.undercut ? ({ strong: 1, high: 1, medium: 0.7, low: 0.35, weak: 0.35 })[R.trk.strategy.undercut.level] || 0.6 : 0.6;
    // cover a rival who has just stopped behind, or try the undercut on the car ahead
    const rp = c.st.rivalPit;
    if (rp && !rp.ahead && R.t - rp.t < T0 * 1.4 && c.st.covered !== rp.id && rng() < (0.35 + 0.5 * sk) * lv) { c.st.covered = rp.id; call(nextC, 'cover'); return; }
    const a = c.carAhead;
    if (a && a.teamId !== c.teamId && !a.inPit && c.interval < 1.6 && a.lapsDone === c.lapsDone && rng() < 0.4 * sk * lv) { call(nextC, 'undercut'); return; }
  }
  // 5. tyres finished
  if (eff > life * (WX.isSlick(cmp) ? 1.1 : 1.15) && left >= 3 && (!WX.isSlick(cmp) || planned == null || planned - lap > 2)) {
    const nc = WX.isSlick(cmp) && nextC ? nextC : pickCompound(R, c, left);
    if (freshPays(R, c, nc, left, loss)) { call(nc, 'worn'); return; }
  }
  // 6. the two-compound rule, at the last chance
  if (ruleOpen(R, c) && planned == null && left <= 2) { call(pickCompound(R, c, left), 'rule'); return; }
}

export function boxCalled(R, c) {
  const m = R.cars.find(o => o !== c && o.teamId === c.teamId && !o.out && o.box && (o.box.when === 'now' || o.box.when === c.box.when) && Math.abs(o.prog - c.prog) < 14);
  R.say(c, null, `Copy. Box ${c.box.when === 'now' ? 'this lap' : 'on lap ' + c.box.when} for ${name(c.box.compound)}s.${m ? ' That is a double stack: the second car will wait.' : ''}`, m ? 'warn' : 'info');
}
export function neutralised(R, kind) {
  for (const c of R.cars) {
    if (!c.isPlayer || c.out || c.auto) continue;
    const p = stopLap(c), save = Math.round(R.trk.pitLoss * (kind === 'sc' ? 0.5 : 0.38));
    if (p != null || ruleOpen(R, c)) R.say(c, 'scpit', `${kind === 'sc' ? 'Safety car' : 'Virtual safety car'}. A stop now costs about ${save} seconds less. Your call.`, 'urgent', 20);
  }
}

// ------------------------------------------------------------------ the start of each lap
export function lapStart(R, c) {
  if (!c.isPlayer || c.out) return;
  if (c.lapsDone > c.stintStart && c.st.wearHistory) c.st.wearHistory.push(clamp(c.tyre.eff * SIM.tyreModel[c.tyre.compound].wear, 0, 1));
  const lap = c.lapsDone + 1, N = R.N, p = stopLap(c);
  const swap = p != null && WX.classOf(c.plan[c.stint + 1].compound) !== WX.classOf(c.tyre.compound);
  if (lap === 1 && c.nurse && !c.auto && !c.manualPace) R.say(c, 'nurse', `The plan is one set of ${name(c.tyre.compound)}s to the flag. Pace is on Conserve to make them last.`, 'info', 999);
  if (p === lap && !c.box && swap && !c.auto) { if (!c.st || c.st.waitStint !== c.stint) R.say(c, 'box' + lap, `The plan is ${name(c.plan[c.stint + 1].compound)}s at the end of this lap, if the track is ready.`, 'warn', 5); }
  else if (p === lap && !c.box) R.say(c, 'box' + lap, `Box this lap for ${name(c.plan[c.stint + 1].compound)}s.${c.auto ? '' : ' The plan calls it.'}`, 'urgent', 5);
  else if (p != null && p - lap === 2) R.say(c, 'win' + p, `Pit window. Plan is ${name(c.plan[c.stint + 1].compound)}s at the end of lap ${p}.`, 'info', 5);
  if (ruleOpen(R, c) && p == null && lap === Math.max(2, Math.round(N * 0.6))) R.say(c, 'rule', 'Reminder: we still have to run a second dry compound.', 'warn', 999);
  if (lap === N - 4 && N > 8) R.say(c, 'five', 'Five laps to go.', 'info', 999);
}

// ------------------------------------------------------------------ twice a second
export function drive(R, c, dt) {
  const N = R.N, cmp = c.tyre.compound, life = lifeOf(cmp), racing = R.flag === 'green' || R.flag === 'yellow';
  const end = stopLap(c) == null ? N : stopLap(c), lapsToGo = Math.max(0, end - (c.lapsDone + R.fwd(0, c.s) / R.L));
  const proj = (mode) => c.tyre.eff + lapsToGo * c.rate * PACE[mode].wear * WX.wetWear(cmp, R.wx.line);
  const a = c.carAhead, b = c.carBehind, gA = a && a.lapsDone === c.lapsDone ? c.interval : 99, gB = b && b.lapsDone === c.lapsDone ? b.interval : 99;
  if (c.auto) {
    let pace = 'balanced';
    if (!racing) pace = 'conserve';
    else if (proj('balanced') > life * 1.03) pace = 'conserve';
    else if (c.st.pushLap != null && c.lapsDone <= c.st.pushLap && proj('push') < life) pace = 'push';
    else if (c.box && c.box.when === 'now') pace = 'push';
    else if (gA < 1.2 && proj('attack') < life * 0.98 && N - c.lapsDone <= 4) pace = 'attack';
    else if ((gA < 1.3 || gB < 1.0) && proj('push') < life * 0.97) pace = 'push';
    else if (gA > 8 && gB > 8 && c.lapsDone > N * 0.6) pace = 'conserve';
    c.pace = pace;
    let en = c.energy;
    if (c.battery < 0.12) en = 'harvest'; else if (en === 'harvest' && c.battery < 0.5) en = 'harvest';
    else if (R.flag === 'green' && c.pass?.contest && c.battery > 0.16) en = 'overtake';
    else if (racing && (gA < 1.0 || gB < 0.8) && c.battery > 0.22) en = 'overtake'; else en = 'balanced';
    c.energy = en;
    // AI defends a place worth having
    if (!c.isPlayer) c.instr.defend = racing && gB < 0.9 && (c.pos <= 10 || N - c.lapsDone < 6) && c.e.racecraft > 0.8;
  }
  if (!c.isPlayer) return;
  c.st.advT = (c.st.advT || 0) + dt; if (c.st.advT < 1.5 && c.advice) return; c.st.advT = 0;
  advise(R, c, { gA, gB, life, lapsToGo, racing });
}

function advise(R, c, x) {
  const N = R.N, lap = c.lapsDone + 1, wx = R.wx, cmp = c.tyre.compound, p = stopLap(c), a = c.carAhead, b = c.carBehind;
  const adv = c.advice || (c.advice = { window: null, undercut: null, rejoin: null, stack: false, cross: null, text: '' });
  // pit window for the next planned stop
  if (p != null) {
    adv.window = projectStint({ compound: cmp, rate: c.rate * c.prepWear, pace: c.pace, start: Math.max(0, c.lapsDone + c.s / R.L),
      end: p, total: N, eff: c.tyre.eff, line: wx.line, instr: c.instr, defending: c.instr.defend && c.gapBehind < 70, neutral: !x.racing }).window;
  } else adv.window = null;
  // where a stop now would bring the car out
  const dTau = R.trk.pitLoss * (R.flag === 'sc' ? 0.5 : R.flag === 'vsc' ? 0.62 : 1) / c.k; let pos = 1, near = null, ng = 1e9, behind = 1e9;
  for (const o of R.cars) { if (o === c || o.out) continue; const dp = o.prog - (c.prog - dTau); if (dp > 0) { pos++; if (dp < ng) { ng = dp; near = o; } } else if (-dp < behind) behind = -dp; }
  adv.rejoin = pos; adv.rejoinBehind = near ? near.driverId : null; adv.rejoinGap = near ? Math.round(ng * c.k * 10) / 10 : null; adv.traffic = ng * c.k < 2.5 || behind * c.k < 1.2;
  // undercut threat
  const rp = c.st.rivalPit; adv.undercut = null;
  if (rp && !rp.ahead && R.t - rp.t < R.T0 * 2 && p != null) adv.undercut = { by: rp.id, risk: 'high' };
  else if (x.racing && c.lapsDone >= 1 && b && x.gB < 2.5 && p != null && p - lap <= Math.max(2, Math.round(N * 0.07)) && stopLap(b) != null) adv.undercut = { by: b.driverId, risk: x.gB < 1.2 ? 'med' : 'low' };
  const m = R.cars.find(o => o !== c && o.teamId === c.teamId && !o.out);
  adv.stack = !!(m && ((m.box && c.box) || (stopLap(m) != null && stopLap(m) === p && p - lap <= 2)) && Math.abs(m.prog - c.prog) * c.k < 12);
  // crossover
  // the same judgement the other pit walls make, as a sharp strategist with the radar would make it
  const w0 = wx.line, w1 = wx.lineIn(R.T0 * 1.2), cur = WX.classOf(cmp);
  if (c.st.fitLine == null) c.st.fitLine = w0;          // the track this set started on
  const lossNow = R.trk.pitLoss * (R.flag === 'sc' ? 0.5 : R.flag === 'vsc' ? 0.62 : 1);
  const wc = N - lap >= 1 ? weatherCall(R, c, N - lap, lossNow, 0.9, 0, 0.9) : null;
  // hold a call for a lap once made, so it cannot flicker on and off around the threshold
  if (wc && wc.go) { c.st.advWant = wc.want; c.st.advT = R.t; }
  const held = wc && !wc.go && c.st.advWant === wc.want && R.t - (c.st.advT || -1e9) < R.T0;
  // between slicks and rain tyres the engineer also warns a lap ahead, off the radar
  const lead = WX.bestClass(0.4 * w0 + 0.6 * w1);
  const want = wc && (wc.go || held) ? wc.want : lead !== cur && (cur === 'slick' || lead === 'slick') ? lead : cur;
  adv.cross = want !== cur ? want : null;
  // the tyre to fit at the crossover: for slicks, the one that reaches the flag
  const fit = adv.cross == null ? null : adv.cross === 'slick' ? pickSlick(R, c, Math.max(1, N - lap)) : adv.cross;
  adv.crossCompound = fit;
  // "now" only when the track under the car says so already; otherwise the change is a lap away on the radar
  const soon = adv.cross != null && WX.bestClass(w0) !== want;
  adv.soon = soon;
  adv.text = adv.cross ? (adv.cross === 'slick' ? (soon ? `Drying: ${name(fit)}s within a lap` : `Dry line: ${name(fit)}s are quicker`) : adv.cross === 'I' ? (soon ? (cur === 'slick' ? 'Rain arriving: intermediates within a lap' : 'Easing: intermediates within a lap') : 'Intermediates are the tyre now') : (soon ? 'Heavier rain coming: full wets within a lap' : 'Full wets are quicker'))
    : c.tyre.eff > x.life && p != null ? 'Tyres finished: box' : '';
  // ---- radio
  const say = (key, text, kind, cool) => R.say(c, key, text, kind, cool);
  const once = Math.max(60, R.T0 * 0.95);          // each call once a lap, not twice
  const onPlan = p === lap && WX.classOf(c.plan[c.stint + 1].compound) === adv.cross;          // the plan is already making this change
  if (adv.cross && !c.auto && !c.box && !onPlan) {
    if (adv.cross === 'I') {
      if (cur !== 'slick') say('xI', `${c.st.fitLine - w0 > 0.04 ? 'Less standing water now. Intermediates are quicker' : 'Not enough water for Wets. Intermediates are quicker here'} and repay the stop. Box when you want them.`, 'urgent', once);
      else if (soon) say('xIs', 'Rain is almost here. It will be an intermediate track within a lap. Box when you want them.', 'urgent', once);
      else say('xI', 'It is too wet for slicks. Intermediates are quicker now. Box when you want them.', 'urgent', once);
    } else if (adv.cross === 'W') say('xW', soon ? 'Heavier rain is coming. Full wets will be the tyre within a lap.' : 'Too much standing water for inters. Full wets are quicker.', 'urgent', once);
    else if (soon) say('xSs', `The line is nearly dry. Slicks will be quicker within a lap. ${name(fit)}s reach the flag. Your call.`, 'urgent', once);
    else say('xS', `Dry line is there. Slicks are the quicker tyre now. ${name(fit)}s reach the flag. Your call.`, 'urgent', once);
  }
  if (wx.trend === 'worsening' && wx.rain < 0.05 && wx.line < 0.1) {
    const f = wx.forecast.find(q => q.rain > 0.08); if (f) say('rain', `Rain expected in about ${Math.max(1, Math.round((f.t0 - wx.t) / 60))} ${Math.round((f.t0 - wx.t) / 60) > 1 ? 'minutes' : 'minute'}.`, 'warn', 150);
  } else if (wx.trend === 'easing' && wx.rain < 0.04 && wx.line > 0.2) say('ease', 'Rain has stopped. The line will dry from here.', 'info', 200);
  if (!x.racing) return;
  const wear = c.tyre.eff / x.life;
  if (wear > 1.0) say('dead', `${name(cmp)}s are finished. We are losing a lot of time.`, 'urgent', Math.max(90, R.T0 * 1.9));
  else if (wear > 0.85 && x.lapsToGo > 2) { const n = Math.max(1, Math.floor((x.life - c.tyre.eff) / c.rate)); say('worn', `Tyres are near the end. ${n} ${n === 1 ? 'lap' : 'laps'} left in them at this pace.`, 'warn', 400); }
  if (rp && !rp.ahead && R.t - rp.t < 8 && p != null) { const o = R.byId[rp.id]; say('uc' + rp.id + rp.lap, `${o.name} behind has pitted for ${name(rp.compound)}s. Undercut threat. Box to cover?`, 'urgent', 120); }
  if (rp && rp.ahead && R.t - rp.t < 8 && p != null) { const o = R.byId[rp.id]; say('oc' + rp.id + rp.lap, `${o.name} ahead has pitted. Push now, clear air.`, 'info', 120); }
  if (c.lapsDone < 1) return;
  if (b && x.gB < 0.9 && b.om) say('om', `${b.name} is ${x.gB.toFixed(1)} behind with Overtake Mode.`, 'warn', 75);
  else if (a && x.gA < 1.0 && c.battery > 0.3 && c.energy !== 'overtake') say('att', `${a.name} is ${x.gA.toFixed(1)} ahead. You have Overtake Mode if you want it.`, 'info', 90);
  if (c.battery < 0.06 && c.energy === 'overtake') say('batt', 'Battery is empty. Overtake Mode is doing nothing.', 'warn', 120);
}

// ------------------------------------------------------------------ for the strategy editor
/**
 * predictPlan({ circuitId, laps, stints: [{ compound, laps }], entry?, wearScale?, fromLap?, age?, forecast?, t?, pitLoss? })
 * -> { time, stops, stints: [{ compound, laps, time, wear, over }], twoCompounds }
 * time: seconds over the plan against a no-wear dry race (tyres, rain and pit stops). wear: 0..1 at the end of the stint.
 * over: laps past the tyre's life. forecast: snapshot.weather.forecast (rain per block), read as the wetness to expect.
 */
export function predictPlan({ circuitId, laps, stints: list, entry, wearScale, sprint = false, fromLap = 0, age = 0, forecast, t = 0, pitLoss }) {
  const info = SIM.circuitInfo(circuitId), N = laps, ws = wearScale == null ? SIM.wearScaleFor(info, N, sprint) : wearScale;
  const rate = STRAT.wearRate(info, ws, (entry && entry.wearK) || 1), lapT = info.lap * 1.03;
  const wetAt = (lap) => { if (!forecast || !forecast.length) return 0; const tt = t + (lap - fromLap) * lapT; const f = forecast.find(q => tt >= q.t0 && tt < q.t1) || (tt >= forecast[forecast.length - 1].t1 ? forecast[forecast.length - 1] : null); return f && f.chance >= 0.4 && f.rain > 0.03 ? clamp(0.15 + f.rain, 0, 1) : 0; };
  let lap = 0, total = 0, stops = 0; const out = [];
  list.forEach((s, i) => {
    let eff = i === 0 && fromLap > 0 ? age * rate : 0, time = 0; const tm = SIM.tyreModel[s.compound] || SIM.tyreModel.M;
    for (let j = 0; j < s.laps; j++, lap++) {
      if (lap < fromLap) continue;
      const w = wetAt(lap); time += (tyreK(s.compound, eff + 0.5 * rate) + (w > 0 || !WX.isSlick(s.compound) ? WX.wetLoss(s.compound, w) : 0)) * info.lap; eff += rate * WX.wetWear(s.compound, w);
    }
    if (i > 0 && lap > fromLap) { stops++; time += pitLoss == null ? info.pitLoss : pitLoss; }
    total += time; out.push({ compound: s.compound, laps: s.laps, time: Math.round(time * 10) / 10, wear: clamp(eff * tm.wear, 0, 1), over: Math.max(0, Math.round((eff - tm.life) / rate * 10) / 10) });
  });
  return { time: Math.round(total * 10) / 10, stops, stints: out, twoCompounds: new Set(list.map(s => s.compound).filter(WX.isSlick)).size >= 2 };
}
