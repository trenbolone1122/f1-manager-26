// People department: what a car's people are worth in practice (Update 16, section 9). Owner: fm_people_dept.
// Pure and read only: no draws, nothing stored, the same answer on every call for the same state. Node 20 and browser.
//
// Each of the three practice bars (setup, knowledge = Track, tyreData) has a score in rating points made of the people on that
// car. The score is measured against the grid: the mean over the drivers who hold a race seat is the grid average, where a bar
// opens at PRACTICE.base and a lap of a programme adds what it always did (yield 1). Each point above or below moves the opening
// value and the yield by a fixed slope, so one person is worth the same wherever he works. After the hard limits the values are
// shifted so that the grid mean is still exactly base and 1.
//
//   setup      the driver's own race engineer (setup skill, less while the pairing is new), the technical lead (design), the
//              simulator (the car department's facility effect), and the two terms the old per-team factor already had: the
//              principal's leadership (0.2% of yield a point, as before) and the player's background
//   knowledge  the driver (race starts, consistency: the game has no separate feedback rating for a driver) and his engineer's
//              communication
//   tyreData   his engineer's feedback and the sporting director (operations and regulations)
import { S, clamp, facilityEffect, facilityLevel, perk, isPlayerTeam } from './base.js';
import { P, DEPUTY, LEADERSHIP, techLead, techLeadSkill, bonded } from './staff.js';

export const PRACTICE_BARS = ['setup', 'knowledge', 'tyreData'];
export const PRACTICE = {
  base: 0.34,                                                    // opening value of a grid-average car (timed.js PREP0)
  start: { setup: 0.0105, knowledge: 0.004, tyreData: 0.0055 },  // opening value per point of score
  gain: { setup: 0.009, knowledge: 0.008, tyreData: 0.012 },     // yield per point of score
  startLim: [0.15, 0.60], yieldLim: [0.80, 1.20],
  rapport: 5,                                                    // points a brand new pairing lacks; gone after ten races together
  point: 0.006,                                                  // one rating point as a multiplier (staff.js), to turn a facility effect into points
  w: { re: 1, lead: 0.35, sim: 0.5, tp: 0.22, perk: 1,           // setup (tp: a leadership point is 0.2% of setup yield, as the Staff screen says)
    exp: 1, driver: 0.5, comm: 0.6,                              // knowledge
    fb: 1, sd: 0.6 },                                            // tyreData
  exp: { pts: 20, starts: 60 },                                  // experience: pts x (1 - e^(-starts / starts)), so 60 starts is about two thirds of it
};
const BAR_KEYS = { setup: ['re', 'rap', 'lead', 'sim', 'tp', 'perk'], knowledge: ['exp', 'driver', 'comm', 'rap'], tyreData: ['fb', 'rap', 'sd'] };

const rate = (p, k) => (p && p.st === 'active' ? (p.rating[k] == null ? p.rating.overall : p.rating[k]) : DEPUTY);
const seatOf = (state, driverId) => {
  if (!driverId) return null;
  const d = state.drivers && state.drivers[driverId], t = d && d.team && state.teams[d.team];
  if (t && (t.drivers || []).indexOf(driverId) >= 0) return { teamId: d.team, slot: t.drivers.indexOf(driverId) };
  for (const tid of Object.keys(state.teams || {})) { const i = (state.teams[tid].drivers || []).indexOf(driverId); if (i >= 0) return { teamId: tid, slot: i }; }
  return null;
};

// The raw terms of one car: per bar a list of { key, pts (already weighted), text (the short reason) }.
function terms(state, driverId, seatDriver) {
  const W = PRACTICE.w, d = (state.drivers && state.drivers[driverId]) || null;
  const seat = seatOf(state, seatDriver || driverId), teamId = seat ? seat.teamId : (d && d.team && state.teams[d.team] ? d.team : null);
  const team = teamId ? state.teams[teamId] : null, s = (team && team.staff) || {};
  const re = seat ? P(state, (s.re || [])[seat.slot]) : null, on = !!(re && re.st === 'active');
  const own = seat && team.drivers[seat.slot] === driverId;
  const rapport = !on ? 1 : bonded(re.id, driverId) ? 1 : own ? Math.min(1, (((s.rap || [])[seat.slot]) || 0) / 10) : 0;
  const races = !on || rapport >= 1 ? null : own ? (((s.rap || [])[seat.slot]) || 0) : 0;
  const rapPts = -PRACTICE.rapport * (1 - rapport);
  const rapText = races == null ? null : races === 0 ? 'new pairing' : `${races} ${races === 1 ? 'race' : 'races'} together`;
  const who = on ? re.name : 'no race engineer';
  const rnd = Math.round;

  // setup
  const reSetup = rate(re, 'setup'), lead = teamId ? techLead(state, teamId) : null, leadSkill = teamId ? techLeadSkill(state, teamId, 'design') : DEPUTY;
  const fac = teamId ? facilityEffect(state, teamId, 'setup') : 1, simLevel = teamId ? facilityLevel(state, teamId, 'simulator') : 0;
  const tp = P(state, s.tp), tpOn = !!(tp && tp.st === 'active' && LEADERSHIP.k), tpLead = tpOn ? rnd(tp.rating.leadership == null ? tp.rating.overall : tp.rating.leadership) : 80;
  const tpCap = LEADERSHIP.k ? LEADERSHIP.cap / LEADERSHIP.k : 0, tpPts = tpOn ? clamp(tpLead - 80, -tpCap, tpCap) : 0;   // leadership points from 80, capped as in staff.js
  const same = !!(tpOn && lead && lead.id === tp.id);          // a principal who heads the technical office is one line, not two
  const pk = teamId && isPlayerTeam(state, teamId) ? perk(state, 'setup') : 1;
  const setup = [
    { key: 're', pts: W.re * reSetup, text: on ? `${re.name} ${rnd(reSetup)}` : who },
    { key: 'rap', pts: W.re * rapPts, text: rapText },
    { key: 'lead', pts: W.lead * leadSkill + (same ? W.tp * tpPts : 0), text: lead ? `${lead.name} ${rnd(leadSkill)}` : 'no technical director' },
    { key: 'sim', pts: W.sim * (fac - 1) / PRACTICE.point, text: simLevel ? `simulator level ${simLevel}` : null },
    { key: 'tp', pts: same ? 0 : W.tp * tpPts, text: tpOn && !same ? `${tp.name} ${tpLead}` : null },
    { key: 'perk', pts: W.perk * (pk - 1) / PRACTICE.point, text: pk !== 1 ? 'your pit wall background' : null },
  ];

  // knowledge (Track)
  const starts = (d && d.stats && d.stats.starts) || 0, cons = d && d.rating ? (d.rating.consistency == null ? d.rating.overall : d.rating.consistency) : 80;
  const comm = rate(re, 'communication');
  const knowledge = [
    { key: 'exp', pts: W.exp * PRACTICE.exp.pts * (1 - Math.exp(-starts / PRACTICE.exp.starts)), text: starts === 0 ? 'no race starts' : `${starts} ${starts === 1 ? 'start' : 'starts'}` },
    { key: 'driver', pts: W.driver * cons, text: `consistency ${rnd(cons)}` },
    { key: 'comm', pts: W.comm * comm, text: on ? `${re.name}, communication ${rnd(comm)}` : who },
    { key: 'rap', pts: W.comm * rapPts, text: rapText },
  ];

  // tyre data
  const fb = rate(re, 'feedback'), sd = P(state, s.sd), sdOn = !!(sd && sd.st === 'active'), sdSkill = (rate(sd, 'operations') + rate(sd, 'regulations')) / 2;
  const tyreData = [
    { key: 'fb', pts: W.fb * fb, text: on ? `${re.name}, feedback ${rnd(fb)}` : who },
    { key: 'rap', pts: W.fb * rapPts, text: rapText },
    { key: 'sd', pts: W.sd * sdSkill, text: sdOn ? `${sd.name} ${rnd(sdSkill)}` : 'no sporting director' },
  ];
  return { driverId, teamId, slot: seat ? seat.slot : null, engineer: on ? re.id : null, rapport, bars: { setup, knowledge, tyreData } };
}
const total = (list) => list.reduce((a, t) => a + t.pts, 0);

// Shift that puts the mean of the clamped values back on `base` (0 when nothing is clamped).
function shiftFor(raw, base, lo, hi) {
  if (!raw.length) return 0;
  const mean = (k) => raw.reduce((a, v) => a + clamp(v + k, lo, hi), 0) / raw.length;
  if (raw.every((v) => v >= lo && v <= hi)) return 0;
  let a = lo - hi, b = hi - lo;
  for (let i = 0; i < 60; i++) { const m = (a + b) / 2; if (mean(m) < base) a = m; else b = m; }
  return (a + b) / 2;
}

// The grid: the terms of every car with a race driver, the mean of each term and of each score, and the shifts after the limits.
function gridOf(state) {
  const cars = [];
  for (const tid of S.teamIds(state)) for (const id of (state.teams[tid] && state.teams[tid].drivers) || []) if (id) cars.push(terms(state, id, null));
  const g = { cars, mean: {}, part: {}, shift: { start: {}, gain: {} } };
  for (const bar of PRACTICE_BARS) {
    const n = cars.length || 1;
    g.mean[bar] = cars.reduce((a, c) => a + total(c.bars[bar]), 0) / n;
    g.part[bar] = {};
    for (const k of BAR_KEYS[bar]) g.part[bar][k] = cars.reduce((a, c) => a + c.bars[bar].find((t) => t.key === k).pts, 0) / n;
    const dev = cars.map((c) => total(c.bars[bar]) - g.mean[bar]);
    g.shift.start[bar] = shiftFor(dev.map((x) => PRACTICE.base + PRACTICE.start[bar] * x), PRACTICE.base, PRACTICE.startLim[0], PRACTICE.startLim[1]);
    g.shift.gain[bar] = shiftFor(dev.map((x) => 1 + PRACTICE.gain[bar] * x), 1, PRACTICE.yieldLim[0], PRACTICE.yieldLim[1]);
  }
  return g;
}

function answer(g, car) {
  const out = { driverId: car.driverId, teamId: car.teamId, engineer: car.engineer, rapport: car.rapport, start: {}, yield: {}, why: [], whyBy: {}, parts: {} };
  for (const bar of PRACTICE_BARS) {
    const list = car.bars[bar], dev = total(list) - g.mean[bar];
    out.start[bar] = clamp(PRACTICE.base + PRACTICE.start[bar] * dev + g.shift.start[bar], PRACTICE.startLim[0], PRACTICE.startLim[1]);
    out.yield[bar] = clamp(1 + PRACTICE.gain[bar] * dev + g.shift.gain[bar], PRACTICE.yieldLim[0], PRACTICE.yieldLim[1]);
    // each term against the grid average of the same term, strongest first
    const rows = list.map((t) => ({ key: t.key, text: t.text, pts: t.pts - g.part[bar][t.key] }));
    rows.sort((a, b) => Math.abs(b.pts) - Math.abs(a.pts) || BAR_KEYS[bar].indexOf(a.key) - BAR_KEYS[bar].indexOf(b.key));
    out.parts[bar] = rows.map((t) => ({ key: t.key, text: t.text, pts: Math.round(t.pts * 100) / 100, start: PRACTICE.start[bar] * t.pts, yield: PRACTICE.gain[bar] * t.pts }));
    out.whyBy[bar] = rows.filter((t) => t.text).slice(0, 3).map((t) => t.text);
  }
  out.why = out.whyBy.setup.slice();
  return out;
}

/**
 * What the people on a driver's car are worth in practice.
 * opts.seat: the regular driver whose car this driver takes (a rookie in first practice): that car's engineer, as a new pairing,
 *   with the driver's own starts and consistency. Without it, the driver's own car. A driver with no car gets a deputy engineer.
 * -> { driverId, teamId, engineer (staff id | null), rapport 0..1,
 *      start: { setup, knowledge, tyreData }   opening value of each bar, 0..1 (grid mean PRACTICE.base)
 *      yield: { setup, knowledge, tyreData }   multiplier on what a lap of a programme adds, staff and facility together (grid mean 1)
 *      why: [string]                           up to three short reasons for the Setup start, strongest first
 *      whyBy: { setup, knowledge, tyreData }   the same for each bar (why is whyBy.setup)
 *      parts: { bar: [{ key, text, pts, start, yield }] }   every term against the grid average of that term }
 */
export function practiceStaff(state, driverId, opts = null) {
  const g = (opts && opts.grid) || gridOf(state);
  const seat = opts && opts.seat && opts.seat !== driverId ? opts.seat : null;
  const car = (!seat && g.cars.find((c) => c.driverId === driverId)) || terms(state, driverId, seat);
  return answer(g, car);
}

/** The same for every race driver of the grid in one pass. -> { [driverId]: practiceStaff } */
export function practiceGrid(state) {
  const g = gridOf(state), out = {};
  for (const car of g.cars) out[car.driverId] = answer(g, car);
  return out;
}

/**
 * What a race engineer is worth in practice, for the Staff screen: his car's figures and the part of them that is his, measured
 * against the average race engineer of the grid (his three skills and the rapport with his driver; the rest of the car as it is).
 * -> null (not a race engineer with a driver) | { id, driverId, rapport, start, yield, why, base (the grid average start),
 *      own: { start: { setup, knowledge, tyreData }, yield: { ... } }   his share: opening value in bar units, yield as a difference }
 */
const OWN_KEYS = { setup: ['re', 'rap'], knowledge: ['comm', 'rap'], tyreData: ['fb', 'rap'] };
export function engineerPractice(state, staffId) {
  const p = P(state, staffId); if (!p || p.role !== 're' || p.st !== 'active' || !p.team) return null;
  const team = state.teams[p.team], slot = team && team.staff ? (team.staff.re || []).indexOf(staffId) : -1;
  const driverId = slot >= 0 ? (team.drivers || [])[slot] : null; if (!driverId) return null;
  const a = practiceStaff(state, driverId), own = { start: {}, yield: {} };
  for (const bar of PRACTICE_BARS) {
    const mine = a.parts[bar].filter((t) => OWN_KEYS[bar].includes(t.key));
    own.start[bar] = mine.reduce((x, t) => x + t.start, 0); own.yield[bar] = mine.reduce((x, t) => x + t.yield, 0);
  }
  return { id: staffId, driverId, rapport: a.rapport, start: a.start, yield: a.yield, why: a.why, base: PRACTICE.base, own };
}
