// F1 Manager 26: qualifying, sprint qualifying and practice on the race model (fm_race_engineer). Pure, runs under Node.
// Used by js/race/model.js. R is the session state, c a car. Cars wait in the garage (two spots in front of the team's
// pit box), are sent out for a run (out lap, flying laps, in lap) and come back through the real pit lane.
//   quali        Q1 18 min, Q2 15 min, Q3 12 min; 22 cars: six out in Q1, six in Q2, ten fight for pole (24 cars: seven and seven)
//   sprintQuali  SQ1 12 min and SQ2 10 min on the Medium, SQ3 8 min on the Soft (rain tyres when it is wet)
//   practice     one hour; programmes build the weekend's prep (setup, knowledge, tyre data)
// A lap counts when it was started before the chequered flag. The track gets quicker through each segment. Rivals time
// their runs themselves; the player's cars wait for sendOut unless the AI engineer is on.
import * as SIM from '../sim.js';
import * as STRAT from '../strategy.js';
import * as WX from './weather.js';
import { tyreK } from './model.js';
import * as PM from '../pitmotion.js';

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const r3 = (x) => Math.round(x * 1000) / 1000;
const MINUTES = { quali: [18, 15, 12], sprintQuali: [12, 10, 8], practice: [60] };
const OUT_CAP = 0.8, IN_CAP = 0.72, EVO = 0.003;
const QUALI_TRIM = 0.0045;      // a one-lap tyre is never quite at temperature and never quite new: keeps a clean Q3 lap level with sim.lapTime
const NEW_SETS = { quali: { S: 5, M: 1, H: 0, I: 3, W: 2 }, sprintQuali: { S: 1, M: 2, H: 0, I: 3, W: 2 }, practice: { S: 2, M: 2, H: 1, I: 2, W: 2 } };

/** Practice programmes. laps: flying laps of a run; yield: prep gained per completed lap (0..1 scales, 0.5 is neutral in the race). */
export const PROGRAMMES = {
  setup:    { id: 'setup', name: 'Setup work', text: 'Short runs with set-up changes in between. Builds the setup.', laps: 4, compound: 'M', fuel: 0.25, k: 0.006, race: false, yield: { setup: 0.036, knowledge: 0.008 } },
  qualiSim: { id: 'qualiSim', name: 'Qualifying simulation', text: 'Low fuel, new Softs. Builds track knowledge and shows one-lap pace.', laps: 2, compound: 'S', fuel: 0, k: 0.0025, race: false, yield: { knowledge: 0.045, setup: 0.012 } },
  raceSim:  { id: 'raceSim', name: 'Race simulation', text: 'A long run on race fuel. Builds tyre data and race pace knowledge.', laps: 8, compound: 'M', fuel: 0.6, k: 0, race: true, yield: { tyreData: 0.022, knowledge: 0.014, setup: 0.006 } },
  tyreData: { id: 'tyreData', name: 'Tyre data', text: 'A steady run to measure wear. Builds tyre data.', laps: 6, compound: 'H', fuel: 0.45, k: 0, race: true, yield: { tyreData: 0.04, knowledge: 0.006 } },
};
const PREP0 = 0.34;
const PREP_KEYS = ['setup', 'knowledge', 'tyreData'];
/**
 * Where a car's practice starts and what a lap is worth to it (Update 16, section 9). config.practiceFx[driverId] comes from
 * the people department through the game: { start: { setup, knowledge, tyreData }, yield: { the same }, why: [..], whyBy: {..} }.
 * start is the opening value of each bar, yield the whole multiplier on what a programme lap adds to it (1 is the grid average).
 * Without an entry the car opens at PREP0 and only the Setup yield follows config.setupFx[teamId], as before the update.
 */
export function practiceStart(config, driverId, teamId) {
  const fx = config && config.practiceFx && config.practiceFx[driverId], team = (config && config.setupFx && config.setupFx[teamId]) || 1;
  const start = {}, gain = {}, whyBy = {};
  for (const k of PREP_KEYS) {
    const v = fx && fx.start ? fx.start[k] : null, y = fx && fx.yield ? fx.yield[k] : null, w = fx && fx.whyBy ? fx.whyBy[k] : null;
    start[k] = Number.isFinite(v) ? r3(clamp(v, 0, 0.8)) : PREP0;
    gain[k] = Number.isFinite(y) ? clamp(y, 0.5, 1.5) : k === 'setup' ? team : 1;
    whyBy[k] = Array.isArray(w) ? w.map(String) : [];
  }
  const why = fx && Array.isArray(fx.why) ? fx.why.map(String) : whyBy.setup.slice();
  return { start, yield: gain, why, whyBy };
}

// What the AI engineer's hour (planRuns: setup work, then setup work or a tyre run, a qualifying simulation, a race simulation)
// leaves on the bars on average. DONE is the share of the planned gain that is really banked: a red flag, a spin or the
// chequered flag cuts some runs short (measured on the model, checked in tests/fm_race_engineer-practice.mjs).
const AI_PLAN = [[['setup', 1]], [['setup', 0.5], ['tyreData', 0.5]], [['qualiSim', 1]], [['raceSim', 1]]];
const DONE = { setup: 0.97, knowledge: 0.935, tyreData: 0.92 };
/**
 * Mean end-of-practice bars of a simulated hour for one car. staff: { start, yield } as in config.practiceFx[driverId]
 * (missing parts count as the grid average). Pure, no draws: the fast path uses it so that both engines agree on average.
 */
export function practiceExpect(staff = null, { wet = false } = {}) {
  const ps = practiceStart({ practiceFx: { x: staff || {} } }, 'x', null), out = { setup: 0, knowledge: 0, tyreData: 0 };
  const walk = (i, v, w) => {
    if (i === AI_PLAN.length) { for (const k of PREP_KEYS) out[k] += w * v[k]; return; }
    for (const [id, share] of AI_PLAN[i]) {
      const pr = PROGRAMMES[id], n = { ...v };
      for (let lap = 0; lap < pr.laps; lap++) for (const k in pr.yield) n[k] = clamp(n[k] + pr.yield[k] * (wet ? 0.5 : 1) * ps.yield[k] * clamp(1.25 - n[k], 0.2, 1), 0, 1);
      walk(i + 1, n, w * share);
    }
  };
  walk(0, { ...ps.start }, 1);
  for (const k of PREP_KEYS) out[k] = r3(ps.start[k] + (out[k] - ps.start[k]) * DONE[k]);
  return out;
}

export const sessionLength = (type) => { const m = MINUTES[type] || MINUTES.quali; return m.reduce((a, b) => a + b, 0) * 60 + (m.length - 1) * 60; };
const onTrackState = (q) => q.state === 'out' || q.state === 'flying' || q.state === 'in';
const mandated = (R) => (R.q.sq && R.wx.line < WX.CROSSOVER.slickInter ? R.q.specs[R.session.index].compound : null);

// A car's garage door is 4.3 m either side of the middle of its team's bay. It stands on the apron far enough past the
// door to be rolled back in on its rear wheels, and drives out of the door in one arc (js/pitmotion.js, js/race/view.js).
function apronStop(R, sDoor, d) {
  const k = R.path.at(R.path.wrap(sDoor), {}).k || 0;
  return { s: R.path.wrap(sDoor + PM.GARAGE_AHEAD / Math.max(0.5, 1 - d * k)), d };
}
function park(R, c) {
  const q = c.q, b = q.box;
  if (c.pass) { if (c.pass.o.yieldTo === c) c.pass.o.yieldTo = null; c.pass = null; }
  c.yieldTo = null; c.inPit = true; c.s = b.s; c.d = b.d; c.v = 0; c.tau = R.trk.tauOfS(c.s); c.lane = null; c.laneForPit = false; c.off = 0; c.box = null; c.cap = 1; c.ghost = !c.out || c.ghost; c.lapValid = false;
  c.pit = { phase: 'stop', box: b, real: b, stopT: 1e9, hold: true, t: 0, lim: R.trk.pitLim, outS: b.s, to: null, dur: 0, queue: false, tIn: R.t, lap: 0, timedIn: true, leaving: false };
  q.state = q.pub.state = 'garage'; q.slow = false; q.tIn = R.t; q.usedEff[c.tyre.compound] = c.tyre.eff; c.battery = 1;      // a car in the garage is on charge: every run starts with a full battery
  q.inAt = R.t;
}

export function init(R) {
  const sq = R.type === 'sprintQuali', prac = R.type === 'practice';
  const specs = prac ? [{ name: 'FP', key: 'fp', evo: 0.004, runs: 0, compound: null, advance: 0 }] : SIM.qualiSpec ? SIM.qualiSpec(R.cars.length, 'full', sq) : specOf(R.cars.length, sq);
  R.q = { specs, mins: MINUTES[R.type], segs: [], flagged: false, red: 0, ffSeg: -1, prac, sq, tFlag: 0, pending: -1, slick: false, reds: {} };
  const seen = {};
  const order = R.cars.slice().sort((a, b) => a.e.paceQ - b.e.paceQ);
  for (const c of R.cars) {
    const b = R.P.box(c.teamIdx), n = seen[c.teamId] = (seen[c.teamId] || 0) + 1;
    const ps = prac ? practiceStart(R.config, c.driverId, c.teamId) : null;
    c.q = {
      state: 'garage', box: apronStop(R, b.s + (n === 1 ? 4.3 : -4.3), b.d),
      base: SIM.lapTime(R.info, c.e, { compound: 'S', mode: 'quali' }) / R.info.lap - SIM.tyreModel.S.pace - QUALI_TRIM,
      baseR: SIM.lapTime(R.info, c.e, { compound: 'S', mode: 'race', fuel: 0 }) / R.info.lap - SIM.tyreModel.S.pace,
      lapsLeft: 0, err: 0, best: null, laps: 0, runs: [], next: 0, prog: null, crashAt: null, deleted: false, slow: false, side: 1, elim: false, ord: order.indexOf(c), place: 0, tIn: -99, block: 0, usedEff: {}, ran: false,
      prep: ps ? { ...ps.start } : { setup: PREP0, knowledge: PREP0, tyreData: PREP0 }, staff: ps,
      pub: { state: 'garage', best: null, lapsOnTyre: 0, eliminated: false, runs: 0, laps: 0, sets: { ...NEW_SETS[R.type] }, programme: null, prep: ps ? { ...ps.start } : null },
    };
    if (ps) { c.q.pub.prepStart = { ...ps.start }; c.q.pub.prepWhy = ps.why.slice(); }      // the panel shows where the car started and why
    c.lapsDone = 0; c.gap = null; c.interval = null; c.pos = c.q.ord + 1;
    R.ring.push(c); park(R, c);
  }
  R.boxOf = (c) => c.q.box;
  R.lights = null;
  startSegment(R, 0);
}
// 22 cars: Q1 to 16, Q2 to 10; 24 cars: Q1 to 17, Q2 to 10 (js/sim.js keeps the same numbers; this is the fallback when it does not export them)
function specOf(n, sq) { const p = sq ? 'SQ' : 'Q', cut = Math.ceil((n - 10) / 2); return [{ name: p + '1', key: 'q1', evo: 0.004, runs: 2, compound: sq ? 'M' : 'S', advance: n - cut }, { name: p + '2', key: 'q2', evo: 0.0015, runs: 2, compound: sq ? 'M' : 'S', advance: 10 }, { name: p + '3', key: 'q3', evo: 0, runs: sq ? 1 : 2, compound: 'S', advance: 0 }]; }

function startSegment(R, i) {
  const Q = R.q, S = R.session, spec = Q.specs[i], len = Q.mins[i] * 60;
  S.index = i; S.segment = spec.name; S.clock = len; S.length = len; S.advance = spec.advance; S.between = false; S.segments = Q.specs.length;
  Q.flagged = false; Q.red = 0; Q.pending = -1; R.flag = 'green'; R.phase = 'racing';
  S.compound = mandated(R);
  for (const c of R.cars) {
    const q = c.q;
    if (!c.out && (q.state !== 'garage' || c.pit.leaving)) park(R, c);
    if (q.elim) continue;
    q.best = null; q.pub.best = null; c.bestLap = null; c.lastLap = null; c.gap = null; c.interval = null;
    for (let k = 0; k < 3; k++) { c.sectors[k] = null; c.secState[k] = 0; c.secBest[k] = null; }
    if (c.out) continue;
    planRuns(R, c, spec, len);
  }
  R.event('session', `${spec.name === 'FP' ? 'Practice' : spec.name} is under way${spec.name === 'FP' ? '' : `: ${Q.mins[i]} minutes`}`);
}
const outLapT = (R) => R.T0 / OUT_CAP + 30;
function planRuns(R, c, spec, len) {
  const q = c.q, r = c.rng, runs = [];
  if (R.q.prac) {
    runs.push({ at: r.range(10, 300), programme: 'setup' }, { at: 900 + r.range(0, 300), programme: r() < 0.5 ? 'setup' : 'tyreData' },
      { at: 1800 + r.range(0, 300), programme: 'qualiSim' }, { at: 2500 + r.range(0, 200), programme: 'raceSim' });
  } else {
    const outT = outLapT(R);
    const margin = 18 + r() * 75 + (1 - c.stratSkill) * r() * 30, two = spec.runs >= 2 && len > 2 * (outT + R.T0 * 2.25) + 90;
    // Stagger the first departures within one lap. On short tracks a later release sends
    // the last cars into the first group's slow in-laps just as their flying laps start.
    if (two) runs.push({ at: r.range(4, Math.min(R.T0, len * 0.22, len - 2 * (outT + R.T0 * 2.25) - 60)), laps: 1 });
    // a short segment on a long lap: one run, two flying laps
    if (!two && spec.runs >= 2) runs.push({ at: Math.max(5, len - outT - R.T0 * 1.06 - margin), laps: 2, last: true });
    else runs.push({ at: Math.max(two ? runs[0].at + outT + R.T0 * 1.9 + 70 : 5, len - outT - margin), laps: 1, last: true });
  }
  q.runs = runs; q.next = 0;
}

// ------------------------------------------------------------------ pace
export function paceK(R, c) {
  const q = c.q, S = R.session, cmp = c.tyre.compound, w = R.wx.line, pr = q.prog ? PROGRAMMES[q.prog] : null;
  let k = pr && pr.race ? q.baseR + pr.fuel * SIM.MODEL.FUEL : q.base + (pr ? pr.k + pr.fuel * SIM.MODEL.FUEL : c.prepK);
  k += tyreK(cmp, c.tyre.eff) + (1 - c.tyre.temp) * 0.012 + R.q.specs[S.index].evo + EVO * (S.length ? S.clock / S.length : 0);
  if (w > 0.002 || !WX.isSlick(cmp)) k += WX.wetLoss(cmp, w) * (1 + (0.88 - c.wetSkill) * 1.3);
  return k + q.err + c.damage * 0.012;
}
// Crash odds of one flying lap against a dry lap. On the right tyre for the track a wet lap is only a little riskier
// than a dry one (drivers leave a margin, and a wet session has three times the laps); the wrong tyre is what bites.
const rightTyre = (R, c) => WX.wetRisk(c.tyre.compound, R.wx.line) / WX.wetRisk(WX.bestClass(R.wx.line) === 'slick' ? 'S' : WX.bestClass(R.wx.line), R.wx.line) < 1.25;
function crashK(R, c) {
  const w = R.wx.line, best = WX.bestClass(w), base = WX.wetRisk(best === 'slick' ? 'S' : best, w), ratio = Math.max(1, WX.wetRisk(c.tyre.compound, w) / base);
  const skill = w > 0.05 ? 0.4 + 0.7 * c.wetSkill : 1;
  return clamp((best === 'slick' ? 1 + 0.5 * (base - 1) : 0.65) * Math.pow(ratio, 1.5) / skill, 0.6, 12);
}
function newLap(R, c) {
  const q = c.q, r = c.rng, e = c.e, pr = q.prog && PROGRAMMES[q.prog];
  const wet = clamp(WX.wetRisk(c.tyre.compound, R.wx.line) / (0.4 + 0.7 * c.wetSkill), 0.8, 12);
  let err = Math.abs(r.gauss()) * (0.0009 + (1 - e.consistency) * 0.006) * (pr && pr.race ? 0.8 : 1);
  if (r() < 0.05) err += r() * 0.006;
  if (wet > 1.15) err += Math.abs(r.gauss()) * 0.004 * Math.min(4, wet - 1);
  q.traffic = false; q.block = 0;
  q.err = err; c.lapValid = true; c.cap = 1; c.pace = 'balanced';
  q.crashAt = r() < 0.0035 * R.info.crash * crashK(R, c) * (R.q.prac ? 0.4 : 1) ? r.range(0.08, 0.95) : null;
  q.deleted = !R.q.prac && r() < 0.012 * (2 - e.consistency);
}
function goIn(R, c) {
  const q = c.q;
  if (c.inPit && c.pit && c.pit.phase === 'stop') { c.pit.leaving = false; c.pit.stopT = 1e9; c.pit.hold = true; c.ghost = true; c.battery = 1; q.state = q.pub.state = 'garage'; return; }
  q.state = q.pub.state = 'in'; q.lapsLeft = 0; q.err = 0; c.box = { compound: null, when: 'now' }; c.cap = IN_CAP; c.lapValid = false; c.pace = 'conserve';
}

// ------------------------------------------------------------------ the line, the pit lane
export function onLine(R, c, tc) {
  const q = c.q, Q = R.q, S = R.session;
  if (c.inPit || c.out) return;
  if (q.state === 'flying') {
    const lt = tc - c.lapStartT;
    if (R.setSector) R.setSector(c, 2, tc - c.secT[1]);
    c.lastLap = r3(lt); q.laps++; q.pub.laps = q.laps; q.ran = true;
    if (c.lapValid && q.deleted) { R.event('penalty', `${c.name}: lap time deleted, track limits`, c.driverId); R.say(c, null, 'That lap is deleted. Track limits.', 'warn'); }
    else if (c.lapValid) record(R, c, lt);
    if (Q.prac && q.prog) credit(R, c);
    q.lapsLeft--;
    if (q.lapsLeft > 0 && !Q.flagged && !Q.red && !S.between) newLap(R, c); else goIn(R, c);
  } else if (q.state === 'out') {
    if (Q.flagged || Q.red || S.between) { goIn(R, c); return; }
    q.state = q.pub.state = 'flying'; newLap(R, c);
  }
}
function record(R, c, lt) {
  const q = c.q, Q = R.q, t = r3(lt);
  if (WX.isSlick(c.tyre.compound)) Q.slick = true;
  const better = q.best == null || t < q.best;
  if (better) { q.bestTraffic = q.traffic; q.best = t; q.pub.best = t; c.bestLap = t; q.bestOn = c.tyre.compound; }
  let pos = 1, top = null; for (const o of R.cars) { if (o === c || o.q.elim || o.q.best == null) continue; if (o.q.best < q.best) pos++; if (top == null || o.q.best < top) top = o.q.best; }
  if (!R.fastest || t < R.fastest.time) R.fastest = { driverId: c.driverId, time: t, lap: 0 };
  if (better && pos === 1 && top != null && !Q.prac) R.event('fastest', `${c.name} goes fastest: ${R.fmtLap(t)}`, c.driverId);
  if (c.isPlayer) {
    const adv = R.session.advance;
    const board = R.cars.filter(o => !o.q.elim && o.q.best != null).length, field = R.cars.filter(o => !o.q.elim && !o.out).length;
    R.say(c, null, `${R.fmtLap(t)}. ${better ? `P${pos}${board < field - 2 ? ` of ${board} so far` : ''}` : 'No improvement'}${better && adv > 0 ? (pos <= adv ? '' : ', in the drop zone') : ''}.`, better && adv > 0 && pos > adv ? 'warn' : 'info');
  }
}
function credit(R, c) {
  const q = c.q, pr = PROGRAMMES[q.prog], wet = WX.isSlick(c.tyre.compound) ? 1 : 0.5, fx = q.staff.yield;
  for (const key in pr.yield) { const v = q.prep[key]; q.prep[key] = clamp(v + pr.yield[key] * wet * fx[key] * clamp(1.25 - v, 0.2, 1), 0, 1); q.pub.prep[key] = r3(q.prep[key]); }
}
export function decide(R, c) {
  // on a rain tyre while the track has come to the slick (or the other way round): finish this lap, then box
  const q = c.q;
  if (!c.auto || q.state !== 'flying' || q.lapsLeft <= 1) return;
  const want = WX.bestClass(R.wx.lineIn(outLapT(R)));
  if (want !== WX.classOf(c.tyre.compound) && R.session.clock > outLapT(R) + R.T0 * 1.4) q.lapsLeft = 1;
}
export const pitHold = (R, c) => c.q.state === 'garage' && !c.pit.leaving;
export function inGarage(R, c) {
  const pit = c.pit, q = c.q;
  pit.stopT = 1e9; pit.hold = true; pit.leaving = false; pit.t = 0; c.box = null; c.cap = 1; c.ghost = true; c.v = 0;
  q.state = q.pub.state = 'garage'; q.slow = false; q.tIn = R.t; q.usedEff[c.tyre.compound] = c.tyre.eff; q.prog = null; q.pub.programme = null; c.battery = 1;
  q.inAt = R.t + PM.PUSH_TIME + 1.5;      // it is in its garage once it has been rolled back
}
export function onTrack(R, c) {
  const q = c.q; c.lapValid = false;
  if (q.state === 'in') { c.cap = IN_CAP; return; }
  q.state = q.pub.state = 'out'; c.cap = OUT_CAP; c.pace = 'conserve';
}

// ------------------------------------------------------------------ commands
function pick(R, c, prog) {
  const w = 0.4 * R.wx.line + 0.6 * R.wx.lineIn(outLapT(R) + R.T0 * 0.5) + (c.isPlayer ? 0 : (c.st.wetLag - 0.5) * 0.12 * (1 - c.stratSkill));
  const cls = WX.bestClass(clamp(w, 0, 1));
  if (cls !== 'slick') return cls;
  return prog ? PROGRAMMES[prog].compound : (R.q.prac ? 'M' : R.q.specs[R.session.index].compound || 'S');
}
/** { compound?, laps?, programme? }. Qualifying: laps = flying laps on the set (1..3). Practice: a programme, or laps 1 = qualifying simulation, 2 or more = race simulation. */
export function sendOut(R, c, cmd = {}, ai = false) {
  const q = c.q, S = R.session, Q = R.q;
  if (!q || c.out || q.elim || q.state !== 'garage' || c.pit.leaving || S.between || Q.flagged || Q.red || R.done) return false;
  const prog = Q.prac ? (PROGRAMMES[cmd.programme] ? cmd.programme : (cmd.laps >= 2 ? 'raceSim' : 'qualiSim')) : null;
  let cmp = SIM.tyreModel[cmd.compound] ? cmd.compound : pick(R, c, prog);
  const must = mandated(R); S.compound = must;
  if (must && WX.isSlick(cmp) && cmp !== must) { cmp = must; R.say(c, 'must', `${STRAT.compoundName(must)}s are mandatory in ${S.segment}.`, 'info', 30); }
  const sets = q.pub.sets; let used = 0;
  if (sets[cmp] > 0) sets[cmp]--; else used = q.usedEff[cmp] == null ? 3 : q.usedEff[cmp];
  R.setTyres(c, cmp, used); if (c.used.length > 12) c.used.splice(0, c.used.length - 12);
  q.lapsLeft = Q.prac ? clamp(Math.round(PROGRAMMES[cmd.programme] && cmd.laps ? cmd.laps : PROGRAMMES[prog].laps), 1, 15) : clamp(Math.round(cmd.laps || 1), 1, 4);
  q.prog = prog; q.pub.programme = prog; q.pub.runs++; q.pub.lapsOnTyre = 0; q.state = q.pub.state = 'out'; q.err = 0;
  for (let k = 0; k < 3; k++) { c.sectors[k] = null; c.secState[k] = 0; }      // the panel shows sectors of a timed lap only
  // out of the garage: it moves off its marks when the car that is shown has come out of the door, gently until it is in the lane
  c.pit.stopT = Math.max(0, (q.inAt || 0) - R.t) + PM.LEAVE_HOLD; c.pit.aCap = PM.LEAVE_ACC; c.pit.vCap = PM.LEAVE_V;
  c.pit.t = 0; c.pit.leaving = true; c.pit.hold = false; c.ghost = false; c.cap = OUT_CAP; c.lapValid = false; c.pace = 'conserve'; c.battery = 1;
  if (!ai) R.say(c, null, `Copy. ${STRAT.compoundName(cmp)}s${used ? ', used set' : ''}, ${prog ? PROGRAMMES[prog].name.toLowerCase() + ', ' : ''}${q.lapsLeft} flying lap${q.lapsLeft > 1 ? 's' : ''}.`, 'info');
  return true;
}
export const programme = (R, c, cmd) => sendOut(R, c, cmd);
export function callIn(R, c) {
  const q = c.q; if (!q || c.out || (q.state !== 'out' && q.state !== 'flying')) return false;
  if (c.inPit && c.pit.phase !== 'stop') { q.lapsLeft = 0; q.state = q.pub.state = 'in'; c.box = { compound: null, when: 'now' }; return true; }
  goIn(R, c); R.say(c, null, 'Copy. Box this lap.', 'info'); return true;
}
/** Between segments: starts the next one. During a segment: runs it to the flag at once. */
export function nextSegment(R) {
  const S = R.session, Q = R.q; if (R.done) return false;
  if (S.between) { if (Q.pending < 0) return false; startSegment(R, Q.pending); return true; }
  Q.ffSeg = S.index; R.ff = true; return true;
}
export const fastForwarding = (R) => R.q.ffSeg === R.session.index && !R.session.between && !R.done;

// ------------------------------------------------------------------ clock, order, engineers
export function clock(R, h) {
  const S = R.session, Q = R.q;
  if (S.between || R.done || Q.red || Q.flagged) return;
  S.clock -= h;
  if (S.clock <= 0) {
    S.clock = 0; Q.flagged = true; Q.tFlag = R.t; R.flag = 'chequered'; R.event('flag', `Chequered flag${Q.prac ? '' : ': ' + S.segment + ' is over'}`);
    for (const c of R.cars) if (!c.out && c.q.state === 'out') goIn(R, c);
  }
}
export function incident(R, c) {
  const Q = R.q, S = R.session; if (Q.flagged || S.between || Q.red || R.done) return;
  Q.red = R.t; Q.reds[S.index] = (Q.reds[S.index] | 0) + 1; R.flag = 'red'; R.phase = 'red'; R.event('red', `Red flag: ${c.name} has stopped on track`);
  for (const o of R.cars) if (!o.out && (o.q.state === 'out' || o.q.state === 'flying')) { goIn(R, o); R.say(o, 'red', 'Red flag. Back to the pit lane.', 'urgent', 5); }
}
export function rank(R, sorted) {
  sorted.sort((a, b) => (a.q.elim ? 1 : 0) - (b.q.elim ? 1 : 0) || (a.q.elim ? a.q.place - b.q.place : (a.q.best == null) - (b.q.best == null) || (a.q.best == null ? a.q.ord - b.q.ord : a.q.best - b.q.best || a.q.ord - b.q.ord)));
  let top = null, prev = null;
  for (const c of sorted) {
    const b = c.q.best; c.lapsDown = 0;
    if (c.q.elim) { continue; }
    if (b == null) { c.gap = null; c.interval = null; continue; }
    if (top == null) top = b;
    c.gap = r3(b - top); c.interval = prev == null ? 0 : r3(b - prev); prev = b;
  }
}
export function tick(R, dt) {
  const Q = R.q, S = R.session, wx = R.wx, T0 = R.T0, trk = R.trk;
  if (R.done) return;
  for (const c of R.cars) c.q.pub.lapsOnTyre = Math.floor(c.tyre.age + 0.02);
  weatherWatch(R);
  if (S.between) return;
  const spec = Q.specs[S.index], el = S.length - S.clock, outT = outLapT(R);
  // red flag: wait until the track is clear, then go again
  if (Q.red) {
    if (R.t - Q.red > 45 && !R.cars.some(c => !c.out && onTrackState(c.q) || c.out && !c.hidden)) { Q.red = 0; R.flag = 'green'; R.phase = 'racing'; R.event('flag', 'Green light at the end of the pit lane. The session resumes.'); }
    return;
  }
  if (Q.flagged) { if (!R.cars.some(c => !c.out && c.q.state === 'flying') || R.t - Q.tFlag > T0 * 2.6) endSegment(R); return; }
  const must = mandated(R); if (S.compound !== must) S.compound = must;
  const wetMode = wx.line >= 0.08 || wx.rain > 0.03;
  // Bank a dry practice lap before the rain starts, not just before water accumulates.
  // Budget the release delay, out-lap and programme, within the seven-minute live radar.
  const releaseDelay = 80, dryUntil = wx.t + Math.min(420, releaseDelay + outT + PROGRAMMES.qualiSim.laps * T0);
  const coming = !wetMode && (wx.lineIn(300) >= 0.12 ||
    (Q.prac && wx.forecast.some(b => b.t1 > wx.t && b.t0 < dryUntil && b.rain > 0.03)));
  if (Q.prac) {
    // Practice follows the weather too. When a wet track comes to the slick, every car wants a lap time on it; when rain is close, the one-lap run comes first.
    const dry = (Q.wxCls || WX.bestClass(wx.line)) === 'slick';
    if (!dry) Q.pracWet = true;
    else if (Q.pracWet) {
      Q.pracWet = false;
      for (const c of R.cars) {
        const q = c.q; if (c.out || !c.auto || (q.dryRuns | 0) >= 2) continue;
        q.dryRuns = (q.dryRuns | 0) + 1;
        q.runs.splice(q.next, 0, { at: el + c.rng.range(10, 150) + (1 - c.stratSkill) * 90, programme: 'qualiSim', dryRun: true });
      }
    }
    if (!coming) { if (wetMode) Q.pracRush = false; }
    else if (!Q.pracRush) {
      Q.pracRush = true;
      for (const c of R.cars) { const q = c.q; if (c.out || !c.auto) continue; const i = q.runs.findIndex((r, k) => k >= q.next && r.programme === 'qualiSim'); if (i < 0) continue; const [run] = q.runs.splice(i, 1); run.at = el + c.rng.range(5, releaseDelay); q.runs.splice(q.next, 0, run); }
    }
  }
  // the time to beat for a place in the next segment
  let cutT = null; if (spec.advance > 0) { const ts = []; for (const c of R.cars) if (!c.q.elim && c.q.best != null) ts.push(c.q.best); if (ts.length > spec.advance) { ts.sort((a, b) => a - b); cutT = ts[spec.advance]; } }
  for (const c of R.cars) {
    const q = c.q; if (c.out || q.elim) continue;
    if (c.isPlayer && !Q.flagged) weatherRadio(R, c);
    if (q.state === 'out' && !c.inPit && c.cap < 1 && q.lapsLeft > 0 && trk.L - c.s < 520) c.cap = 1;      // on the power out of the last corner
    if (c.pit && c.pit.vCap != null && (!c.inPit || (c.pit.phase === 'out' && R.path.delta(q.box.s, c.s) > PM.LEAVE_SLOW))) { c.pit.vCap = null; c.pit.aCap = null; }
    if (q.state === 'garage') {
      // a car that has not run yet waits on the tyre the track wants
      if (!q.pub.runs && !c.pit.leaving) { const cls = WX.bestClass(wx.line), cur = c.tyre.compound; if (q.tyre0 == null) q.tyre0 = WX.isSlick(cur) ? (Q.prac ? cur : must || spec.compound || cur) : 'M'; const fit = cls === 'slick' ? q.tyre0 : cls; if (cur !== fit) c.tyre.compound = fit; }
      if (!c.auto || c.pit.leaving) { if (c.isPlayer && !c.auto) advise(R, c, el, outT, cutT); continue; }
      const run = q.runs[q.next];
      if (Q.prac) {
        if (run && el >= run.at && S.clock > outT + T0 * 2) {
          // The field changes to slicks together. Allow one extra flying lap for traffic and a drying line.
          const laps = run.dryRun && S.clock > outT + 3 * T0 ? 3 : undefined;
          if (sendOut(R, c, { programme: run.programme, laps, compound: wetMode ? pick(R, c, run.programme) : undefined }, true)) q.next++;
        }
      } else if (wetMode || coming) {
        if (S.clock > outT * 0.93 && R.t - q.tIn > 15 + c.st.wetLag * 45 * (1.3 - c.stratSkill)) sendOut(R, c, { laps: clamp(Math.floor((S.clock - outT) / (T0 * 1.12)) + 1, 1, wetMode ? 4 : 2) }, true);
      } else if (run && el >= run.at) {
        if (S.clock < outT * 0.93) { q.next = q.runs.length; continue; }
        // Save a set only on a clean lap. A traffic-slowed cutoff can fall quickly on the last runs.
        if (run.last && !q.bestTraffic && q.best != null && cutT != null && spec.advance > 0 && c.pos <= spec.advance - 6 && (cutT - q.best) / T0 > 0.006) { q.next++; continue; }
        if (sendOut(R, c, { laps: run.laps }, true)) q.next++;
      }
      continue;
    }
    if (c.inPit) continue;
    if (q.state === 'flying') {
      if (q.crashAt != null && R.fwd(0, c.s) / R.L > q.crashAt) {
        q.crashAt = null;
        // one stoppage a segment is a story, three are a broken session: after the first, only a car on the wrong tyre goes off
        const reds = Q.reds[S.index] | 0;
        if (reds >= 2 || (reds >= 1 && rightTyre(R, c))) q.err += 0.012;          // a big moment instead: the lap is gone, the car is not
        else {
          R.retire(c, 'Accident', c.rng.pick(wx.line > 0.3 ? ['Aquaplaned into the barrier.', 'Lost it on the standing water and hit the wall.', 'Slid off on a wet kerb and into the barrier.'] : ['Into the barrier.', 'Lost the rear and hit the wall.', 'Off into the gravel and stuck.']));
          incident(R, c); continue;
        }
      }
      // traffic: go round a car on a slow lap
      const o = c.ahead;
      if (o && !o.inPit && !c.pass && c.gapAhead < Math.max(28, 1.1 * c.v) && (o.rn < c.rw * 0.97 || o.q && o.q.state !== 'flying')) {
        q.block += dt;
        if (q.block > 0.4) { q.traffic = true; R.startPass(c, o, 'free'); }
      } else q.block = 0;
      q.slow = false; if (c.off) c.off = 0;
    } else {
      // out lap or in lap: off the racing line while a quick car is coming
      let quick = false; const ring = R.ring, n = ring.length;
      for (let j = 1; j < n; j++) { const o = ring[(c.ri - j + n) % n]; if (o === c) break; const gap = R.fwd(o.s, c.s); if (gap > 260) break; if (o.q && o.q.state === 'flying' && !o.inPit && !o.out) { quick = true; break; } }
      q.slow = quick;
      if (quick) { const ld = trk.lineD(c.s); if (ld > 0.8) q.side = -1; else if (ld < -0.8) q.side = 1; c.off = q.side * 3.1; } else c.off = 0;
      // tyres are wrong for the track now: straight back in
      if (c.auto && q.state === 'out' && WX.classOf(c.tyre.compound) !== WX.bestClass(wx.line) && Math.abs(wx.line - WX.CROSSOVER.slickInter) > 0.07 && WX.classOf(c.tyre.compound) === 'slick') goIn(R, c);
    }
  }
}
function advise(R, c, el, outT, cutT) {
  const S = R.session, q = c.q, Q = R.q;
  if (Q.prac) { if (S.clock < 600 && S.clock > 420) R.say(c, 'fp10', 'Ten minutes of practice left. Time for one more run.', 'info', 9999); return; }
  const last = outT + 25;
  if (S.clock < last + 45 && S.clock > last && (q.best == null || (S.advance > 0 && c.pos > S.advance))) R.say(c, 'go' + S.index, `${q.best == null ? 'We have no time on the board' : `P${c.pos}, in the drop zone`}. We must go now to start a lap before the flag.`, 'urgent', 9999);
  else if (S.clock < last + 150 && S.clock > last + 100) R.say(c, 'last' + S.index, `Last chance for a run in ${S.segment} is coming up. ${q.best == null ? 'No time yet.' : `We are P${c.pos}.`}`, 'warn', 9999);
}

// ------------------------------------------------------------------ weather: race control and the engineers, as in the race
const tyreWord = (cls) => (cls === 'slick' ? 'slicks' : cls === 'I' ? 'Intermediates' : 'full Wets');
/** Seconds until the track changes side of the slick crossover (looking up to ten minutes ahead), or null. */
function crossIn(R, toWet) { const X = WX.CROSSOVER.slickInter; for (let t = 30; t <= 600; t += 30) { const w = R.wx.lineIn(t); if (toWet ? w >= X : w < X) return t; } return null; }
const minutes = (t) => { const m = Math.max(1, Math.round(t / 60)); return `${m} ${m > 1 ? 'minutes' : 'minute'}`; };

function weatherWatch(R) {
  const Q = R.q, wx = R.wx;
  // the class of tyre the track wants, with a little slack so a track sitting on the crossover does not flip the message
  const lo = WX.bestClass(Math.max(0, wx.line - 0.02)), hi = WX.bestClass(wx.line + 0.02), cls = lo === hi ? lo : (Q.wxCls || lo);
  if (Q.wxTrend !== wx.trend) {
    if (wx.trend === 'worsening' && wx.rain < 0.05) R.event('weather', 'Rain is reaching the circuit');
    else if (wx.trend === 'easing' && wx.rain < 0.04 && wx.wetness > 0.1) R.event('weather', 'The rain has stopped. The track is drying.');
    Q.wxTrend = wx.trend;
  }
  if (Q.wxCls !== cls) {
    if (Q.wxCls == null) { if (cls !== 'slick') R.event('weather', cls === 'I' ? 'Wet track: intermediate conditions' : 'Heavy rain: full wet conditions'); }
    else R.event('weather', cls === 'slick' ? 'The track is dry enough for slicks' : cls === 'W' ? 'Heavy rain: full wet conditions' : Q.wxCls === 'slick' ? 'The track is wet: intermediate conditions' : 'Less standing water: intermediate conditions');
    Q.wxCls = cls;
  }
}

function weatherRadio(R, c) {
  const q = c.q, Q = R.q, wx = R.wx, cls = Q.wxCls || WX.bestClass(wx.line), cur = WX.classOf(c.tyre.compound), on = onTrackState(q) && !c.inPit;
  const say = (key, text, kind, cool) => R.say(c, key, text, kind, cool);
  // the track has changed under us
  if (cls !== q.advCls) {
    if (q.advCls || cls !== 'slick') {
      const box = on && cur !== cls ? ' Box and we change.' : '';
      say(null, cls === 'slick' ? `The track is ready for slicks.${box}` : cls === 'W' ? `Too much standing water for Intermediates. It is full Wet conditions now.${box}`
        : q.advCls === 'W' ? `The standing water is going. Intermediates are quicker now.${box}` : `The track is wet now. Intermediates are the tyre.${box}`, 'urgent');
    }
    q.advCls = cls; c.said.wrongT = R.t; return;
  }
  // out there on the wrong tyre
  const X = WX.CROSSOVER, edge = Math.min(Math.abs(wx.line - X.slickInter), Math.abs(wx.line - X.interWet));
  if (on && q.state !== 'in' && cur !== cls && edge > 0.04) {
    // not when the track is about to come back to the tyre that is on the car
    const back = cur === 'slick' ? crossIn(R, false) : cls === 'slick' ? crossIn(R, true) : null;
    if (back == null || back > 240) say('wrongT', `${STRAT.compoundName(c.tyre.compound)}s are the wrong tyre for this track. Box this lap for ${tyreWord(cls)}.`, 'urgent', 300);
  }
  // what the radar shows
  if (cls === 'slick') {
    const t = crossIn(R, true);
    if (t != null) say('rainq', `Rain is coming. Too wet for slicks in about ${minutes(t)}.${Q.prac ? '' : ' A lap now will be worth more than a lap later.'}`, 'urgent', 400);
  } else if (wx.rain < 0.04) {
    const t = crossIn(R, false);
    if (t != null) say('dryq', `The rain has stopped and the line is drying. Slicks in about ${minutes(t)}.`, 'warn', 240);
    else say('ease', 'The rain has stopped. The track will dry from here, slowly.', 'info', 900);
  }
}

function endSegment(R) {
  const Q = R.q, S = R.session, spec = Q.specs[S.index];
  const act = R.cars.filter(c => !c.q.elim);
  const times = act.map(c => ({ c, driverId: c.driverId, time: c.q.best })).sort((a, b) => (a.time === null) - (b.time === null) || (a.time === null ? a.c.q.ord - b.c.q.ord : a.time - b.time || a.c.q.ord - b.c.q.ord));
  times.forEach((t, i) => { t.c.q.ord = i; });
  const out = spec.advance > 0 ? times.slice(spec.advance) : [];
  out.forEach((t, i) => { const q = t.c.q; q.elim = true; q.pub.eliminated = true; q.place = spec.advance + i; });
  Q.segs.push({ name: spec.name, key: spec.key, times: times.map(t => ({ driverId: t.driverId, time: t.time })), eliminated: out.map(t => t.driverId) });
  if (out.length) R.event('session', `Out in ${spec.name}: ${out.map(t => t.c.name).join(', ')}`);
  for (const t of out) R.say(t.c, null, `That is P${t.c.q.place + 1}. We are out in ${spec.name}.`, 'warn');
  if (S.index >= Q.specs.length - 1) {
    const p = times[0];
    if (!Q.prac && p && p.time != null) R.event('finish', `${p.c.name} takes ${Q.sq ? 'sprint pole' : 'pole position'}: ${R.fmtLap(p.time)}`, p.driverId);
    R.done = true; R.phase = 'finished'; R.flag = 'chequered'; S.between = false; R.final = result(R, true); return;
  }
  S.between = true; Q.pending = S.index + 1; Q.ffSeg = -1;
  if (!R.live) startSegment(R, Q.pending);
}

// ------------------------------------------------------------------ result
export function result(R, completed) {
  const Q = R.q, cfg = R.config, events = R.allEvents.map(e => ({ ...e }));
  const conditions = !R.usedRain ? 'dry' : Q.slick ? 'mixed' : 'wet';
  const extra = { events, stops: [], overtakes: 0, safetyCars: 0, conditions, weather: { summary: R.weather.summary || '', declaredWet: R.usedRain } };
  if (Q.prac) {
    const rows = R.cars.slice().sort((a, b) => (a.q.best == null) - (b.q.best == null) || (a.q.best == null ? a.q.ord - b.q.ord : a.q.best - b.q.best));
    const top = rows[0] && rows[0].q.best, prep = {}, prepInfo = {};
    for (const c of R.cars) {                                    // a car that set no lap keeps the bars it started with (they are not better than a car that ran)
      prep[c.driverId] = { setup: r3(c.q.prep.setup), tyreData: r3(c.q.prep.tyreData), knowledge: r3(c.q.prep.knowledge) };
      const st = c.q.staff, y = {}; for (const k of PREP_KEYS) y[k] = r3(st.yield[k]);
      prepInfo[c.driverId] = { start: { ...st.start }, yield: y, why: st.why.slice(), whyBy: { setup: st.whyBy.setup.slice(), knowledge: st.whyBy.knowledge.slice(), tyreData: st.whyBy.tyreData.slice() } };
    }
    const rk = cfg.practice && Array.isArray(cfg.practice.rookies) ? cfg.practice.rookies.filter(id => R.byId[id] && R.byId[id].q.laps >= 3) : [];
    return {
      type: 'practice', circuitId: R.info.id, completed: !!completed, laps: 0, fastestLap: R.fastest ? { ...R.fastest } : null, prep, prepInfo, rookie: rk, ...extra,
      classification: rows.map((c, i) => ({ driverId: c.driverId, teamId: c.teamId, pos: i + 1, grid: i + 1, laps: c.q.laps, time: c.q.best, gap: c.q.best != null && top != null ? r3(c.q.best - top) : null, best: c.q.best, pits: c.q.pub.runs, tyres: [...new Set(c.used)], status: 'FIN', penalty: 0, points: 0 })),
    };
  }
  const segs = Q.segs.slice();
  if (!R.done && segs.length <= R.session.index) {       // left before the flag: what is on the board now
    const times = R.cars.filter(c => !c.q.elim).map(c => ({ driverId: c.driverId, time: c.q.best, o: c.q.ord })).sort((a, b) => (a.time === null) - (b.time === null) || (a.time === null ? a.o - b.o : a.time - b.time));
    const spec = Q.specs[R.session.index];
    segs.push({ name: spec.name, key: spec.key, times: times.map(t => ({ driverId: t.driverId, time: t.time })), eliminated: [] });
  }
  const res = SIM.assembleQualifying({ circuit: R.info, entries: cfg.entries, segments: segs, sprint: Q.sq, completed: !!completed });
  for (const r of res.classification) { const c = R.byId[r.driverId]; if (c) { r.laps = c.q.laps; r.pits = c.q.pub.runs; const u = [...new Set(c.used)]; if (u.length) r.tyres = u; } }
  return { ...res, ...extra };
}
