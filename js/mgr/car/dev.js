// Car department: development. Design projects, aero testing allowance, manufacturing and fitting, next year's car,
// the winter rebuild, regulation resets and the rival teams' development policy.
// Pure logic, Node safe. Owner: fm_car_dept.
import { RULES_FIN, atrAllowance, TEAM_PROFILE } from '../../data/paddock.js';
import * as S from '../services.js';
import * as people from '../people.js';
import { PARTS, partById, DEV_PARTS, W, PACE_PER, STATS, LAP_PCT_PER_PACE, clamp, r1, r2, frontier, carPerf, carPerfRaw, gridPerf, gridExcess, chassisName, chassisRating, rebaseGrid,
  buildEntryCar, settleEntryCar, entryGapNow, ENTRY_MIN_GAP, CAR_REV, SPREAD, spreadGrid, UNIT, PACE, chassisGrid, conceptOf, CHASSIS_PT, UNIT_PACE, puPower, enginePerfFor, hash01 } from './model.js';
import { facilityEffect, facilityLevel, costK } from './facilities.js';
import { engineOutlook } from './engine.js';

const staff = (state, teamId, key, opts) => { try { const v = people.staffEffect ? (opts ? people.staffEffect(state, teamId, key, opts) : people.staffEffect(state, teamId, key)) : 1; return typeof v === 'number' && isFinite(v) && v > 0 ? v : 1; } catch (e) { return 1; } };
// Update 16: two further things the technical leadership can move, both 1.00 unless the people department says otherwise.
//   devGain   the expected gain of every design project and of the winter step (above 1 is better)
//   devRisk   the chance that an upgrade, a new chassis concept or a B specification fails, and the reliability a newly fitted
//             part costs (below 1 is better)
const HOOK = [0.6, 1.5];
const hook = (state, teamId, key, opts) => clamp(staff(state, teamId, key, opts), HOOK[0], HOOK[1]);

export const INTENSITY = {
  careful: { id: 'careful', label: 'Measured', text: 'Slower and cheaper, with fewer surprises.', cost: 0.85, days: 1.25, sd: 0.8, gain: 1, build: 1, buildDays: 1, relHit: 0.4 },
  normal: { id: 'normal', label: 'Standard', text: 'The normal pace of the design office.', cost: 1, days: 1, sd: 1, gain: 1, build: 1, buildDays: 1, relHit: 0.8 },
  rush: { id: 'rush', label: 'Rush', text: 'Overtime and express manufacturing. Faster, dearer, riskier.', cost: 1.4, days: 0.7, sd: 1.25, gain: 0.95, build: 1.3, buildDays: 0.7, relHit: 1.6 },
};
// Aero testing a project is given. Runs and CFD items are for a part with test = 1 and scale with the part.
export const TESTING = {
  light: { id: 'light', label: 'Light', runs: 40, cfd: 250, gain: 0.84, sd: 1.25 },
  standard: { id: 'standard', label: 'Standard', runs: 70, cfd: 440, gain: 1, sd: 1 },
  heavy: { id: 'heavy', label: 'Heavy', runs: 110, cfd: 700, gain: 1.12, sd: 0.8 },
};
export const KINDS = {
  upgrade: { id: 'upgrade', label: 'Upgrade', text: 'A new version of the part for this season\'s car.' },
  research: { id: 'research', label: 'Next year', text: 'Design work banked for next season\'s car. Nothing to build now, and half as much again found for the same effort.' },
  reliability: { id: 'reliability', label: 'Reliability', text: 'Make the part last. No performance gain.' },
  chassis: { id: 'chassis', label: 'Next chassis', text: 'The chassis of next year\'s car. One programme a season.' },
  bspec: { id: 'bspec', label: 'B specification', text: 'A reworked chassis for this car. Once a season at most.' },
};
// Work on the chassis (update 13). Gains are pace points for a team of average quality whose chassis is level with the grid's
// best on the returns curve at 1; cost is at 2026 prices. The chassis has two levers:
//   next year's chassis, decided every season: carry over (nothing spent, nothing found), an evolution (a sure step) or a new
//   concept (the big step, which can go wrong). It is a design project that is banked for the winter like research.
//   a B specification of this year's chassis, once a season at most: dear, slow, and one in five brings little.
export const CHASSIS_WORK = {
  carry: { id: 'carry', kind: 'chassis', label: 'Carry over', text: 'Keep this chassis for next year. Nothing spent, nothing found: rivals who develop theirs move ahead.', cost: 0, days: 0, runs: 0, cfd: 0, gain: 0, sd: 0, fail: 0 },
  evolution: { id: 'evolution', kind: 'chassis', label: 'Evolution', text: 'Develop this chassis for next year: lighter, stiffer, tidier. A sure step.', cost: 8000000, days: 90, runs: 60, cfd: 380, gain: 1.5, sd: 0.22, fail: 0.02 },
  concept: { id: 'concept', kind: 'chassis', label: 'New concept', text: 'A new chassis around a different layout. The big step when the idea is right, and a year lost when it is not.', cost: 16000000, days: 150, runs: 120, cfd: 750, gain: 3.0, sd: 0.45, fail: 0.12 },
  bspec: { id: 'bspec', kind: 'bspec', label: 'B specification', text: 'A reworked chassis, cooling layout and bodywork for this car.', cost: 10000000, build: 4000000, days: 75, buildDays: 20, runs: 140, cfd: 900, gain: 2.2, sd: 0.4, fail: 0.2, rel: 3 },
};
const RESET_CONCEPT = 1.6;         // new rules: a new concept is worth this much more
const RESET_CARRY = -1.5;          // new rules: pace points lost by a chassis that was only adapted
const WINTER_KEEP = 0.9;          // share of a chassis advantage or deficit that survives a winter: rivals copy what works
const RESET_KEEP = 0.5;            // and a rules reset
const BSPEC_MIN_ROUNDS = 4;        // a B specification must be able to race this many rounds
// Mean of the outcome of a project relative to its nominal gain (see draw): the forecast shows the true expectation.
const FAIL_MEAN = 0.175, CONCEPT_FAIL = [-0.4, 0.3];
const meanDraw = (fail, kind) => 1 - (fail || 0) * (1 - (kind === 'chassis' ? (CONCEPT_FAIL[0] + CONCEPT_FAIL[1]) / 2 : FAIL_MEAN));
const RESEARCH_GAIN = 1.5, RESEARCH_COST = 0.9, REL_COST = 0.7, REL_GAIN = 5, BASE_SD = 0.28;
// FATIGUE: each further step on the same part in a season is worth less. DEV_SCALE: one factor on every development gain, fitted
// with WINTER_STEP and RETURNS on 20 rival careers of six seasons (dev/fm_car_dept-u13-stats.mjs; targets in CONTRACT.md, update 13).
const FATIGUE = 0.8, DEV_SCALE = 0.8;
const CRASH_RESERVE = 300000;      // cap room a rival keeps per race still to run, for repair bills
const SLOTS = [2, 2, 3, 3, 4];
const DEV_SHARE = 0.17;            // share of the cost cap a healthy rival puts into development and manufacturing
const COMPRESS = 0.75;             // how much of a car's advantage or deficit survives a rules reset

export const designSlots = (state, teamId) => SLOTS[clamp(facilityLevel(state, teamId, 'design') || 3, 1, 5) - 1];

// The multipliers that facilities and staff give this team's development.
// opts.without = a person id: the same team with that person out of his post (the people department answers; for display only).
export function devQuality(state, teamId, opts) {
  const o = opts && opts.without ? { without: opts.without } : undefined;
  return {
    designSpeed: facilityEffect(state, teamId, 'designSpeed') * staff(state, teamId, 'designSpeed', o),
    buildSpeed: facilityEffect(state, teamId, 'buildSpeed'),
    aeroGain: facilityEffect(state, teamId, 'aeroGain') * staff(state, teamId, 'aeroGain', o),
    correlation: facilityEffect(state, teamId, 'correlation') * staff(state, teamId, 'correlation', o),
    reliability: facilityEffect(state, teamId, 'reliability') * staff(state, teamId, 'reliability', o),
    gain: hook(state, teamId, 'devGain', o),
    risk: hook(state, teamId, 'devRisk', o),
  };
}

// What the head of the technical office adds to the car work (update 16): the team as it is against the same team with him out of
// his post. The person and both answers come from the people department (techLead, staffEffect with { without }); the figures
// are ratios of the same formulas the forecasts use, for a standard upgrade with standard testing.
// -> null | { id, name, post, title, rows: [{ key, label, pct, text }], example, est: true }
const WINTER_REL = (q) => clamp(88 * q.reliability, 70, 97);
const stdFail = (q) => clamp(0.05 / q.correlation * (q.risk || 1), 0.01, 0.15);
export function techImpact(state, teamId) {
  let lead = null; try { lead = people.techLead ? people.techLead(state, teamId) : null; } catch (e) { lead = null; }
  if (!lead || !lead.id || !state.teams[teamId] || !state.teams[teamId].car) return null;
  const q1 = devQuality(state, teamId), q0 = devQuality(state, teamId, { without: lead.id });
  const pctOf = (a, b) => Math.round((a / b - 1) * 100);
  const f1 = stdFail(q1), f0 = stdFail(q0);
  const gA = pctOf(gainQuality(q1, 'aero') * meanDraw(f1), gainQuality(q0, 'aero') * meanDraw(f0));
  const gO = pctOf(gainQuality(q1, 'power') * meanDraw(f1), gainQuality(q0, 'power') * meanDraw(f0));
  const time = pctOf(q0.designSpeed, q1.designSpeed), fail = pctOf(f1, f0), relWork = pctOf(q1.reliability, q0.reliability);
  const hit = pctOf(q1.risk || 1, q0.risk || 1), target = r1(WINTER_REL(q1) - WINTER_REL(q0));
  const more = (v, up, down) => `${Math.abs(v)}% ${v > 0 ? up : down}`;
  const rows = [];
  if (time) rows.push({ key: 'time', label: 'Design time', pct: time, good: time < 0, text: more(time, 'longer', 'shorter'), short: `design ${more(time, 'slower', 'faster')}` });
  if (gA || gO) { const g = Math.min(gA, gO); rows.push({ key: 'gain', label: 'Expected gain', pct: g, good: g > 0, short: `gains ${more(g, 'larger', 'smaller')}`,
    text: gA === gO || gA * gO <= 0 ? more(g, 'larger', 'smaller') : `${Math.min(Math.abs(gA), Math.abs(gO))}% to ${more(Math.abs(gA) > Math.abs(gO) ? gA : gO, 'larger', 'smaller')}` }); }
  if (fail) rows.push({ key: 'fail', label: 'Failed upgrades', pct: fail, good: fail < 0, short: `failures ${more(fail, 'likelier', 'rarer')}`,
    text: `${more(fail, 'likelier', 'rarer')}, ${(f1 * 100).toFixed(1)}% against ${(f0 * 100).toFixed(1)}%` });
  if (relWork) rows.push({ key: 'rel', label: 'Reliability projects', pct: relWork, good: relWork > 0, short: `reliability work ${more(relWork, 'better', 'worse')}`, text: `find ${more(relWork, 'more', 'less')}` });
  if (hit) rows.push({ key: 'hit', label: 'Reliability lost to new parts', pct: hit, good: hit < 0, text: more(hit, 'more', 'less') });
  if (Math.abs(target) >= 0.05) rows.push({ key: 'target', label: 'Reliability the office builds to', pct: Math.round(target), good: target > 0, text: `${r1(WINTER_REL(q1))} against ${r1(WINTER_REL(q0))}` });
  // one worked example in days: the floor, the longest job in the office
  let example = null;
  try {
    const spec = { kind: 'upgrade', part: 'floor', focus: 'downforce', intensity: 'normal', testing: 'standard' };
    const a = forecast(state, teamId, spec, { q: q1 }), b = forecast(state, teamId, spec, { q: q0 });
    if (a.designDays !== b.designDays) example = `A floor upgrade takes ${a.designDays} days of design instead of ${b.designDays}.`;
  } catch (e) { example = null; }
  const sh = rows.filter((r) => r.short && r.good).map((r) => r.short);
  return { id: lead.id, name: lead.name, post: lead.post || null, title: lead.title || null, gift: !!lead.gift, rows, example, est: true,
    summary: sh.length ? `${sh.join(', ').replace(/^./, (c) => c.toUpperCase())}.` : null };
}

// ---------- aero testing allowance ----------
const atrPeriod = (date) => clamp(Math.floor(S.daysBetween(`${S.yearOf(date)}-01-01`, date) / 61), 0, 5);
function atrBasis(state, teamId, period, snap) {
  const real = RULES_FIN.atr && RULES_FIN.atr.h1_2026;
  const year = S.yearOf(state.date);
  if (year === 2026 && period < 3 && real && real[teamId]) return { pct: real[teamId], pos: null };
  const isNew = year === 2026 && TEAM_PROFILE[teamId] && TEAM_PROFILE[teamId].constructors2025 == null;
  // a founded team (update 12) has no standing to be measured by until the mid-season reset of its first season: the new team allowance
  const en = state.teams[teamId].car && state.teams[teamId].car.entry; const founded = !!en && (en.season > year || (en.season === year && period < 3));
  const pos = (period < 3 ? S.constructorsPos(state, teamId, year - 1) : (snap != null ? snap : S.constructorsPos(state, teamId))) || 11;
  let pct = atrAllowance(pos, isNew || founded).pct; let penalty = false;
  const br = state.teams[teamId].form && state.teams[teamId].form.capBreach;
  if (br && br.season === year - 1) { pct = Math.round(pct * 0.9); penalty = true; }      // a cost cap breach costs a tenth of the next year's testing
  return founded ? { pct, pos: null, penalty, founded } : { pct, pos, penalty };
}
export function atrStatus(state, teamId) {
  const car = state.teams[teamId].car; const period = atrPeriod(state.date); const year = S.yearOf(state.date);
  const a = car.atr && car.atr.y === year && car.atr.p === period ? car.atr : null;
  const basis = atrBasis(state, teamId, period, a ? a.pos : null);
  const b = RULES_FIN.atr.baseline; const runs = Math.round(b.runs * basis.pct / 100), cfd = Math.round(b.cfdItems * basis.pct / 100);
  const start = S.addDays(`${year}-01-01`, period * 61); const end = period === 5 ? `${year}-12-31` : S.addDays(start, 60);
  return { period: period + 1, periods: 6, pct: basis.pct, pos: basis.pos, runs, cfd, runsUsed: a ? a.runs : 0, cfdUsed: a ? a.cfd : 0,
    runsLeft: runs - (a ? a.runs : 0), cfdLeft: cfd - (a ? a.cfd : 0), start, end, daysLeft: S.daysBetween(state.date, end) + 1,
    basis: basis.founded ? 'A new team gets the largest allowance until the reset on 30 June.' : basis.pos == null ? 'Set from the final 2025 standings.' : (period < 3 ? `Set from ${S.ordinal(basis.pos)} place last season.` : `Reset on 30 June from ${S.ordinal(basis.pos)} place.`) + (basis.penalty ? ' Cut by a tenth for last season\'s cost cap breach.' : '') };
}
function atrRoll(state, teamId) {
  const car = state.teams[teamId].car; const period = atrPeriod(state.date); const year = S.yearOf(state.date);
  if (car.atr && car.atr.y === year && car.atr.p === period) return car.atr;
  const prev = car.atr;
  const pos = period < 3 ? null : (prev && prev.y === year && prev.p >= 3 && prev.pos != null ? prev.pos : S.constructorsPos(state, teamId));
  car.atr = { y: year, p: period, pos, runs: 0, cfd: 0 };
  return car.atr;
}

// ---------- forecast ----------
// Returns are measured against the grid, never against a fixed number (update 13). `gap` is how far a part is behind the best
// part of its kind on the grid today. At the front a standard project finds 0.55 of the standard gain; every point behind adds
// 0.03, up to 1.6: what the best cars already do can be seen, measured and copied, and what nobody has done yet is hard.
// Tyre care also has a ceiling in the rules (99.5): close to it there is little left whoever is ahead.
export const RETURNS = { front: 0.55, per: 0.03, max: 1.6, chassis: 0.008, chassisFront: 0.7 };
// A part shows SPREAD of the deficit between two cars (the chassis carries the rest), so a point of a part's gap counts for
// 1 / SPREAD points: a car gets the return it got when the part ratings showed the whole deficit. The chassis rating runs over
// a wider range (the best to the worst is about 50 points on day one of 2026), so a point of it counts for RETURNS.chassis.
const isChassis = (what) => what === 'concept' || what === 'chassis';
export const returnsPer = (what) => (isChassis(what) ? RETURNS.chassis : RETURNS.per / SPREAD);
const returnsFront = (what) => (isChassis(what) ? RETURNS.chassisFront : RETURNS.front);
export const rateAt = (gap, what) => clamp(returnsFront(what) + returnsPer(what) * Math.max(0, gap), returnsFront(what), RETURNS.max);
export function returnsAt(front, cur, stat) {
  let m = rateAt(front - cur, stat);
  if (stat === 'tyre') m = Math.min(m, clamp((99.5 - cur) / 10, 0.05, RETURNS.max));
  return m;
}
// Work on a part far behind is cheaper too: known solutions need fewer dead ends. Down to 70 percent where the return is 1.3.
export const catchUpCost = (gap, what = 'part') => clamp(1 - 0.4 * returnsPer(what) * Math.max(0, gap), 0.7, 1);
const statMult = (state, teamId, partId, stat, cur) => returnsAt(frontier(state, partId, stat), cur, stat);
// The label under a forecast. It states the fact the multiplier comes from. -> { tier, text }
export const rateText = (m) => `${Number(m).toFixed(2).replace(/0$/, '')}x`;
export function returnsInfo(gap, what, { ceiling = false, stat = null, rate = null } = {}) {
  const g = Math.max(0, gap); const n = g >= 9.95 ? String(Math.round(g)) : g.toFixed(1); const of = stat ? `${stat} ` : '';
  const m = rate == null ? rateAt(g, what === 'chassis' ? 'chassis' : 'part') : rate; const x = rateText(m);
  if (ceiling) return { tier: 'small', rate: m, text: `Low return (${x}): tyre care is close to the ceiling of these rules.` };
  if (g < 0.05) return m < 0.625 ? { tier: 'small', rate: m, text: `Low return (${x}): the best ${what} on the grid.` } : { tier: 'normal', rate: m, text: `Fair return (${x}): the best ${what} on the grid.` };
  if (m < 0.625) return { tier: 'small', rate: m, text: `Low return (${x}): among the best on the grid, ${of}${n} behind the best ${what}.` };
  if (m < 0.76) return { tier: 'normal', rate: m, text: `Fair return (${x}): ${of}${n} behind the best ${what} on the grid.` };
  if (m < 1) return { tier: 'good', rate: m, text: `Good return (${x}): ${of}${n} behind the best ${what} on the grid.` };
  return { tier: 'large', rate: m, text: `High return (${x}): ${of}${n} behind the best ${what} on the grid.` };
}
const lower = (name) => name.toLowerCase();
const paceSec = (pace) => pace * LAP_PCT_PER_PACE / 100 * 90;      // seconds on a 90 second lap

// How much of a gain a team's people and buildings turn into lap time (update 13). The old model used the plain product; it now
// counts twice (squared, against a grid average of about 1.06), so a top technical team with the best facilities finds about half
// as much again as a weak one from the same project, and a poor operation closes a gap slowly however large the gap is.
const QUAL_REF = 1.06;
export const gainQuality = (q, stat) => (stat === 'aero' ? Math.pow(q.aeroGain, 2) / QUAL_REF : q.aeroGain) * (q.gain || 1);
// The chassis is the whole technical team's work: design office and technical director, aerodynamics, and the factory that builds it.
export const chassisQuality = (q) => Math.pow(q.aeroGain, 0.8) * Math.pow(q.designSpeed, 0.6) * Math.pow(q.buildSpeed, 0.6) / QUAL_REF * (q.gain || 1);

// What a project would cost, take and deliver. spec = { kind, part, focus, intensity, testing }.
// kind 'chassis' (focus 'evolution' or 'concept') and kind 'bspec' are the two chassis levers: see chassisForecast.
// opts.q (optional) is a devQuality to use instead of the team's own: the screens compare a team with and without a person.
export function forecast(state, teamId, spec, opts) {
  if (spec && (spec.kind === 'chassis' || spec.kind === 'bspec')) return chassisForecast(state, teamId, spec, opts);
  const t = state.teams[teamId]; const car = t.car; const P = partById[spec.part];
  const kind = KINDS[spec.kind] ? spec.kind : 'upgrade'; const I = INTENSITY[spec.intensity] || INTENSITY.normal;
  const out = { ok: true, reasons: [], kind, part: spec.part, intensity: I.id };
  if (!P) return { ok: false, reasons: ['Unknown part.'] };
  const part = car.parts[P.id]; const q = (opts && opts.q) || devQuality(state, teamId); const dk = S.devCostK(state, teamId); const k = costK(state) * dk;
  const F = kind === 'reliability' ? null : (P.focus.find(f => f.id === spec.focus) || P.focus[0]);
  if (kind !== 'reliability' && (P.fixed || !F)) return { ok: false, reasons: [`The ${P.name.toLowerCase()} is built once a year. Its performance moves with next year's chassis or a B specification.`] };
  out.focus = F ? F.id : null;
  const tested = kind !== 'reliability' && P.test > 0; const T = tested ? (TESTING[spec.testing] || TESTING.standard) : null;
  out.testing = T ? T.id : null;
  // gains, against the grid
  const gains = {}; let multSum = 0, multN = 0, gapSum = 0, lead = null;
  if (kind === 'reliability') {
    const m = clamp((100 - part.rel) / 18, 0.12, 1.5);
    gains.rel = REL_GAIN * m * q.reliability * I.gain; multSum = m; multN = 1;
  } else {
    const bank = kind === 'research' ? car.next[P.id] : null; const n = kind === 'research' ? (bank.n || 0) : (part.n || 0);
    for (const stat in F.split) {
      const cur = part[stat] + (bank ? (bank[stat] || 0) : 0); const front = frontier(state, P.id, stat);
      const m = returnsAt(front, cur, stat); const gap = Math.max(0, front - cur);
      gains[stat] = P.gain * DEV_SCALE * F.split[stat] * m * Math.pow(FATIGUE, n) * gainQuality(q, stat) * I.gain * (T ? T.gain : 1) * (kind === 'research' ? RESEARCH_GAIN : 1);
      multSum += m * F.split[stat]; multN += F.split[stat]; gapSum += gap * F.split[stat];
      const worth = F.split[stat] * (W[stat === 'tyre' ? 'tyre' : stat][P.id] || 0) * PACE_PER[stat === 'tyre' ? 'tyreWear' : stat];
      if (!lead || worth > lead.worth) lead = { stat, worth, gap, m, ceiling: stat === 'tyre' && m < RETURNS.front + returnsPer(stat) * gap - 1e-9 && m < 0.7 };
    }
    out.fatigue = n;
  }
  out.returns = multN ? multSum / multN : 1; out.gap = multN && kind !== 'reliability' ? r1(gapSum / multN) : 0;
  if (kind === 'reliability') { out.returnsTier = out.returns < 0.5 ? 'small' : out.returns > 1.1 ? 'large' : 'normal'; out.returnsText = out.returns < 0.5 ? `Low return (${rateText(out.returns)}): this part is already reliable.` : out.returns > 1.1 ? `High return (${rateText(out.returns)}): this part fails too often.` : `Fair return (${rateText(out.returns)}).`; }
  else { const info = returnsInfo(lead.gap, lower(P.name), { ceiling: lead.ceiling, stat: Object.keys(F.split).length > 1 ? lower(STATS[lead.stat].label) : null, rate: lead.m }); out.returnsTier = info.tier; out.returnsText = info.text; out.lead = lead.stat; out.leadGap = r1(lead.gap); }
  // cost and time: catching up is cheaper than leading
  const cu = kind === 'reliability' ? 1 : catchUpCost(out.gap); out.catchUp = r2(cu);
  const designCost = P.cost * k * I.cost * cu * (kind === 'research' ? RESEARCH_COST : kind === 'reliability' ? REL_COST : 1);
  const buildCost = kind === 'research' ? 0 : P.build * k * I.build * (kind === 'reliability' ? 0.8 : 1);
  out.designCost = Math.round(designCost / 1e4) * 1e4; out.buildCost = Math.round(buildCost / 1e4) * 1e4; out.cost = out.designCost + out.buildCost;
  out.costK = dk; out.listCost = dk === 1 ? out.cost : Math.round(out.cost / dk / 1e4) * 1e4;      // list price: what a rival pays for the same work
  out.designDays = Math.max(5, Math.ceil(P.days * I.days * (kind === 'reliability' ? 0.8 : 1) / q.designSpeed));
  out.buildDays = kind === 'research' ? 0 : Math.max(3, Math.ceil(P.buildDays * I.buildDays / q.buildSpeed));
  out.days = out.designDays + out.buildDays; out.ready = S.addDays(state.date, out.days);
  // aero testing
  const atr = atrStatus(state, teamId);
  out.atr = T ? { runs: Math.round(T.runs * P.test), cfd: Math.round(T.cfd * P.test), runsLeft: atr.runsLeft, cfdLeft: atr.cfdLeft } : null;
  // spread, and the gain as it will be on average once the chance of a miss is counted
  out.sd = kind === 'reliability' ? 0.18 : clamp(BASE_SD / q.correlation * I.sd * (T ? T.sd : 0.9), 0.08, 0.6) * (kind === 'research' ? 0.6 : 1);
  out.failChance = kind === 'upgrade' ? clamp(0.05 * out.sd / BASE_SD * (q.risk || 1), 0.01, 0.15) : 0;
  const mean = meanDraw(out.failChance); for (const s in gains) gains[s] *= mean;
  out.gains = {}; const lo = Math.max(0, 1 - 1.3 * out.sd), hi = 1 + 1.3 * out.sd;
  for (const s in gains) out.gains[s] = { stat: s, label: STATS[s].label, exp: r2(gains[s]), lo: r2(gains[s] * lo), hi: r2(gains[s] * hi), from: r1(part[s] + (kind === 'research' ? (car.next[P.id][s] || 0) : 0)) };
  // effect on the car
  const d = { aero: (gains.aero || 0) * (W.aero[P.id] || 0), power: (gains.power || 0) * (W.power[P.id] || 0), tyreWear: (gains.tyre || 0) * (W.tyre[P.id] || 0), reliability: (gains.rel || 0) * (W.rel[P.id] || 0) };
  d.pace = d.aero * PACE_PER.aero + d.power * PACE_PER.power + d.tyreWear * PACE_PER.tyreWear;
  out.car = { pace: r2(d.pace), aero: r2(d.aero), power: r2(d.power), tyreWear: r2(d.tyreWear), reliability: r2(d.reliability) };
  out.lapGain = { exp: r2(paceSec(d.pace)), lo: r2(paceSec(d.pace * lo)), hi: r2(paceSec(d.pace * hi)) };
  out.when = kind === 'research' ? `Banked for the ${state.season + 1} car` : `On the car from ${S.fmtDate(out.ready, { year: false })}`;
  // can it start?
  const used = car.projects.filter(p => p.stage === 'design').length; const slots = designSlots(state, teamId);
  out.slots = { used, total: slots };
  if (used >= slots) out.reasons.push(`All ${slots} design teams are busy.`);
  if (car.projects.some(p => p.part === P.id && p.kind === kind && p.stage === 'design')) out.reasons.push(`The design office is already working on this for the ${P.name.toLowerCase()}.`);
  const seasonOver = state.phase === 'offseason' || (state.phase === 'season' && S.roundsLeft(state) === 0);
  if (kind !== 'research' && seasonOver) out.reasons.push('The season is over. Put the work into next year\'s car.');
  if (kind !== 'research' && state.phase === 'season' && S.nextRound(state) && S.daysBetween(out.ready, state.calendar[state.calendar.length - 1].date) < 0) out.reasons.push('It would not be ready before the last race.');
  if (kind === 'research' && state.phase === 'preseason') out.reasons.push('Next year\'s programme opens once the season has started.');
  aeroShort(out, atr);
  const chk = S.chargeCheck(state, teamId, out.cost, { capped: true });
  if (!chk.ok) out.reasons.push(chk.reason === 'cap' ? `Over the cost cap by ${S.fmtMoney(chk.short)}.` : `Not enough cash: ${S.fmtMoney(chk.short)} short.`);
  out.ok = out.reasons.length === 0;
  return out;
}

// The two chassis levers. spec = { kind: 'chassis', focus: 'evolution' | 'concept' } or { kind: 'bspec' }.
// The gain is in pace points (out.car.pace) and as chassis rating points (out.gains.concept).
export function chassisForecast(state, teamId, spec, opts) {
  const t = state.teams[teamId]; const car = t.car; const P = partById.chassis; const bspec = spec.kind === 'bspec';
  const Wk = bspec ? CHASSIS_WORK.bspec : (CHASSIS_WORK[spec.focus] && CHASSIS_WORK[spec.focus].kind === 'chassis' ? CHASSIS_WORK[spec.focus] : CHASSIS_WORK.evolution);
  const q = (opts && opts.q) || devQuality(state, teamId); const dk = S.devCostK(state, teamId); const k = costK(state) * dk;
  const fail = Wk.fail ? clamp(Wk.fail * (q.risk || 1), 0.005, 0.5) : 0;
  const grid = chassisGrid(state); const g = grid.by[teamId]; const next = car.next.chassis || null;
  const reset = !bspec && !!(state.regs && state.regs.next === state.season + 1);
  const out = { ok: true, reasons: [], kind: bspec ? 'bspec' : 'chassis', part: 'chassis', focus: bspec ? null : Wk.id, intensity: 'normal', testing: null, chassis: true, label: Wk.label, text: Wk.text, reset };
  const m = returnsAt(grid.best, grid.best - g.gapPace / CHASSIS_PT, 'concept'); out.returns = m; out.gap = g.gap; out.rank = g.rank; out.of = grid.n;
  const info = returnsInfo(g.gap, 'chassis'); out.returnsTier = info.tier; out.returnsText = info.text;
  const cu = catchUpCost(g.gap, 'chassis'); out.catchUp = r2(cu);
  out.designCost = Math.round(Wk.cost * k * cu / 1e4) * 1e4; out.buildCost = Math.round((Wk.build || 0) * k / 1e4) * 1e4; out.cost = out.designCost + out.buildCost;
  out.costK = dk; out.listCost = dk === 1 ? out.cost : Math.round(out.cost / dk / 1e4) * 1e4;
  out.designDays = Wk.days ? Math.max(20, Math.ceil(Wk.days / q.designSpeed)) : 0; out.buildDays = Wk.buildDays ? Math.max(8, Math.ceil(Wk.buildDays / q.buildSpeed)) : 0;
  out.days = out.designDays + out.buildDays; out.ready = S.addDays(state.date, out.days);
  const atr = atrStatus(state, teamId);
  out.atr = Wk.runs ? { runs: Wk.runs, cfd: Wk.cfd, runsLeft: atr.runsLeft, cfdLeft: atr.cfdLeft } : null;
  out.sd = Wk.sd ? clamp(Wk.sd / q.correlation, 0.1, 0.7) : 0; out.failChance = fail;
  const nominal = Wk.gain * m * chassisQuality(q) * (reset && Wk.id === 'concept' ? RESET_CONCEPT : 1);
  const pace = nominal * meanDraw(fail, out.kind); const lo = Math.max(Wk.id === 'concept' ? -0.4 : 0, 1 - 1.3 * out.sd), hi = 1 + 1.3 * out.sd;
  out.nominal = r2(nominal);
  out.gains = { concept: { stat: 'concept', label: 'Chassis', exp: r2(pace / CHASSIS_PT), lo: r2(pace * lo / CHASSIS_PT), hi: r2(pace * hi / CHASSIS_PT), from: g.rating } };
  out.car = { pace: r2(pace), aero: 0, power: 0, tyreWear: 0, reliability: bspec ? -r2(Wk.rel * (q.risk || 1) * (W.rel.chassis || 0)) : 0 };
  out.lapGain = { exp: r2(paceSec(pace)), lo: r2(paceSec(pace * lo)), hi: r2(paceSec(pace * hi)) };
  out.risk = bspec ? `About one in ${Math.round(1 / fail)} brings little or nothing, and new parts cost some reliability at first.` : Wk.id === 'concept' ? `About one in ${Math.round(1 / fail)} new concepts does not work and costs time instead.` : 'Little can go wrong.';
  out.when = bspec ? `On the car from ${S.fmtDate(out.ready, { year: false })}` : `Built into the ${state.season + 1} car`;
  const used = car.projects.filter(p => p.stage === 'design').length; const slots = designSlots(state, teamId);
  out.slots = { used, total: slots };
  const seasonOver = state.phase === 'offseason' || (state.phase === 'season' && S.roundsLeft(state) === 0);
  if (bspec) {
    if (car.bspec === state.season) out.reasons.push(car.projects.some(p => p.kind === 'bspec') ? 'The B specification is already under way.' : 'This car has had its B specification. One major package a season.');
    else if (seasonOver) out.reasons.push('The season is over. Put the work into next year\'s chassis.');
    else {
      const cal = state.calendar || []; const racing = cal.filter(r => S.daysBetween(out.ready, r.date) >= 0).length;
      if (racing < BSPEC_MIN_ROUNDS) out.reasons.push(`It would be ready with ${racing === 0 ? 'no races' : racing === 1 ? 'one race' : racing + ' races'} left. A B specification needs at least ${BSPEC_MIN_ROUNDS}.`);
    }
  } else {
    if (next && next.kind && next.kind !== 'carry') out.reasons.push(`The ${state.season + 1} chassis programme is done: ${lower(CHASSIS_WORK[next.kind].label)}.`);
    else if (car.projects.some(p => p.kind === 'chassis')) out.reasons.push(`The ${state.season + 1} chassis is already in design. Cancel it to change the programme.`);
    if (state.phase === 'preseason') out.reasons.push('Next year\'s programme opens once the season has started.');
  }
  if (used >= slots) out.reasons.push(`All ${slots} design teams are busy.`);
  aeroShort(out, atr);
  const chk = S.chargeCheck(state, teamId, out.cost, { capped: true });
  if (!chk.ok) out.reasons.push(chk.reason === 'cap' ? `Over the cost cap by ${S.fmtMoney(chk.short)}.` : `Not enough cash: ${S.fmtMoney(chk.short)} short.`);
  out.ok = out.reasons.length === 0;
  return out;
}

export function startProject(state, teamId, spec) {
  const f = forecast(state, teamId, spec);
  if (!f.ok) return { ok: false, reason: f.reasons[0], forecast: f };
  const car = state.teams[teamId].car; const P = partById[f.part];
  const tag = f.kind === 'chassis' ? `${state.season + 1} chassis, ${lower(f.label)}` : f.kind === 'bspec' ? 'B specification' : f.kind === 'research' ? `${P.name}, ${state.season + 1} car` : f.kind === 'reliability' ? `${P.name} reliability` : `${P.name} upgrade`;
  S.charge(state, teamId, f.designCost, { cat: 'development', label: tag, capped: true, force: true });
  if (f.buildCost) S.charge(state, teamId, f.buildCost, { cat: 'manufacturing', label: tag, capped: true, force: true });
  if (f.atr) { const a = atrRoll(state, teamId); a.runs += f.atr.runs; a.cfd += f.atr.cfd; }
  const exp = {}; for (const s in f.gains) exp[s] = f.gains[s].exp;
  if (f.chassis) { exp.concept = f.car.pace; if (f.kind === 'bspec') car.bspec = state.season; }      // chassis work is kept in pace points
  const p = { id: S.uid(state, 'prj'), kind: f.kind, part: f.part, focus: f.focus, intensity: f.intensity, testing: f.testing, stage: 'design',
    days: f.designDays, left: f.designDays, bdays: f.buildDays, cost: f.designCost, bcost: f.buildCost, exp, sd: r2(f.sd), fail: r2(f.failChance), pace: f.car.pace, start: state.date };
  if (f.costK !== 1) p.k = f.costK;
  // car.spent is the money paid. car.saved is what the discount took off the list price: together they measure the work done,
  // which is what rates how well resourced the programme was (see resource)
  car.projects.push(p); car.spent = (car.spent || 0) + f.cost; if (f.costK !== 1) car.saved = (car.saved || 0) + f.cost / f.costK - f.cost;
  return { ok: true, project: p, forecast: f };
}

export function cancelQuote(state, teamId, projectId) {
  const car = state.teams[teamId].car; const p = car.projects.find(x => x.id === projectId);
  if (!p) return { ok: false, refund: 0 };
  const dev = p.stage === 'design' ? Math.round(p.cost * 0.7 * (p.left / p.days) / 1e4) * 1e4 : 0;
  const build = p.stage === 'design' ? p.bcost : 0;
  return { ok: true, refund: dev + build, dev, build };
}
export function cancelProject(state, teamId, projectId) {
  const q = cancelQuote(state, teamId, projectId); if (!q.ok) return { ok: false, reason: 'No such project.' };
  const car = state.teams[teamId].car; const p = car.projects.find(x => x.id === projectId); const P = partById[p.part];
  const what = p.kind === 'bspec' ? 'B specification' : P.name;
  if (q.dev) S.refund(state, teamId, q.dev, { cat: 'development', label: `${what} project cancelled`, capped: true });
  if (q.build) S.refund(state, teamId, q.build, { cat: 'manufacturing', label: `${what} build cancelled`, capped: true });
  car.spent = Math.max(0, (car.spent || 0) - q.refund); if (p.k) car.saved = Math.max(0, (car.saved || 0) - (q.refund / p.k - q.refund));
  if (p.kind === 'bspec' && p.stage === 'design') delete car.bspec;      // a package dropped on the drawing board has not been used
  car.projects = car.projects.filter(x => x.id !== projectId);
  return { ok: true, refund: q.refund };
}

// ---------- progress ----------
// How a project turns out against its forecast. p.exp is the true expectation (see meanDraw), so the outcome averages 1.
function draw(state, p) {
  const mean = meanDraw(p.fail, p.kind);
  if (p.fail && S.chance(state, 'car.dev', p.fail)) return (p.kind === 'chassis' ? S.randRange(state, 'car.dev', CONCEPT_FAIL[0], CONCEPT_FAIL[1]) : S.randRange(state, 'car.dev', 0, 2 * FAIL_MEAN)) / mean;
  return clamp(1 + p.sd * S.randGauss(state, 'car.dev', 0, 1), 0.3, 1.8) / mean;
}
const paceOf = (partId, g) => ((g.aero || 0) * (W.aero[partId] || 0)) * PACE_PER.aero + ((g.power || 0) * (W.power[partId] || 0)) * PACE_PER.power + ((g.tyre || 0) * (W.tyre[partId] || 0)) * PACE_PER.tyreWear;

// The B specification goes on the car: the chassis gains what the package found and its new parts cost some reliability.
function fitBspec(state, teamId, p, quiet) {
  const car = state.teams[teamId].car; const f = draw(state, p); const got = r2(p.exp.concept * f);
  car.trim.pace = r2((car.trim.pace || 0) + got);
  const hit = CHASSIS_WORK.bspec.rel * hook(state, teamId, 'devRisk') * S.randRange(state, 'car.dev', 0.5, 1.5); const ch = car.parts.chassis; ch.rel = r2(Math.max(25, ch.rel - hit)); ch.mk = (ch.mk || 1) + 1;
  if (quiet) return;
  car.log.push({ date: state.date, part: 'chassis', kind: 'bspec', mk: ch.mk, exp: r2(p.exp.concept), act: got, f: r2(f) }); if (car.log.length > 10) car.log.splice(0, car.log.length - 10);
  if (S.isPlayer(state, teamId)) {
    const verdict = f < 0.4 ? 'It has not worked on track. The car is no quicker for it.' : f < 0.85 ? 'It delivers less than the tunnel promised.' : f > 1.15 ? 'It works better than forecast.' : 'It does what the tunnel said it would.';
    S.inbox(state, { from: 'Technical office', cat: 'car', title: `The B specification ${car.name} is on both cars`, link: { screen: 'development' },
      body: `${verdict} About ${paceSec(got).toFixed(2)} seconds a lap found (forecast ${paceSec(p.exp.concept).toFixed(2)}). The new parts are less proven: chassis reliability is down ${hit.toFixed(1)}.` });
  }
}
function fit(state, teamId, p) {
  if (p.kind === 'bspec') return fitBspec(state, teamId, p, false);
  const car = state.teams[teamId].car; const part = car.parts[p.part]; const P = partById[p.part];
  const f = draw(state, p); const got = {};
  for (const s in p.exp) { got[s] = r2(p.exp[s] * f); part[s] = r2(Math.min(s === 'rel' || s === 'tyre' ? 99.5 : 1e9, part[s] + got[s])); }
  if (p.kind === 'upgrade') {
    part.mk = (part.mk || 1) + 1; part.n = (part.n || 0) + 1;
    const hit = (INTENSITY[p.intensity] || INTENSITY.normal).relHit * hook(state, teamId, 'devRisk') * S.randRange(state, 'car.dev', 0.5, 1.5);
    part.rel = r2(Math.max(25, part.rel - hit));
  }
  const entry = { date: state.date, part: p.part, kind: p.kind, mk: part.mk, exp: r2(p.pace), act: r2(paceOf(p.part, got)), f: r2(f) };
  if (p.kind === 'reliability') { entry.exp = r2(p.exp.rel); entry.act = got.rel; }
  car.log.push(entry); if (car.log.length > 10) car.log.splice(0, car.log.length - 10);
  if (S.isPlayer(state, teamId)) {
    const lines = Object.keys(got).map(s => `${STATS[s].label} ${got[s] >= 0 ? '+' : ''}${got[s].toFixed(1)} (forecast +${p.exp[s].toFixed(1)})`).join(', ');
    const verdict = p.kind === 'reliability' ? 'The revised parts are on both cars.' : f < 0.4 ? 'It has not worked on track. The numbers from the tunnel did not carry over.' : f < 0.85 ? 'It delivers less than the tunnel promised.' : f > 1.15 ? 'It works better than forecast.' : 'It does what the tunnel said it would.';
    const pace = p.kind === 'reliability' ? '' : ` Car pace ${entry.act >= 0 ? '+' : ''}${entry.act.toFixed(2)} (forecast +${entry.exp.toFixed(2)}).`;
    S.inbox(state, { from: 'Technical office', cat: 'car', title: p.kind === 'reliability' ? `${P.name} reliability parts fitted` : `${P.name} Mk${part.mk} fitted to both cars`, body: `${verdict}${pace} ${lines}.`, link: { screen: 'development' } });
  }
}
function bank(state, teamId, p, frac = 1) {
  const car = state.teams[teamId].car;
  if (p.kind === 'chassis') {
    // next year's chassis: the outcome is drawn now and built into the car in the winter
    const f = draw(state, p) * frac;
    car.next.chassis = { kind: p.focus, concept: r2(p.exp.concept * f), exp: r2(p.exp.concept), n: frac >= 1 ? 1 : 0 };
    return;
  }
  const b = car.next[p.part] || (car.next[p.part] = { n: 0 });
  const f = draw(state, { sd: p.kind === 'research' ? p.sd : p.sd * 0.6, fail: 0 }) * frac;
  for (const s in p.exp) b[s] = r2((b[s] || 0) + p.exp[s] * f);
  if (frac >= 1) b.n = (b.n || 0) + 1;
}

export function devDay(state, teamId) {
  const car = state.teams[teamId].car; if (!car) return;
  atrRoll(state, teamId);
  if (!car.projects.length) return;
  const keep = [];
  for (const p of car.projects) {
    if (p.stage === 'design' || p.stage === 'build') p.left -= 1;
    if (p.stage === 'design' && p.left <= 0) {
      if (p.kind === 'chassis') {
        bank(state, teamId, p);
        if (S.isPlayer(state, teamId)) S.inbox(state, { from: 'Technical office', cat: 'car', title: `The ${state.season + 1} chassis is signed off`, body: `The ${lower(CHASSIS_WORK[p.focus].label)} is finished and goes into the ${chassisName(teamId, state.season + 1)}. What it is worth shows when the car runs.`, link: { screen: 'development', params: { tab: 'next' } } });
        continue;
      }
      if (p.kind === 'research') {
        bank(state, teamId, p);
        if (S.isPlayer(state, teamId)) S.inbox(state, { from: 'Technical office', cat: 'car', title: `${partById[p.part].name} work banked for ${state.season + 1}`, body: `The ${partById[p.part].name.toLowerCase()} study for next year's car is finished and goes into the ${chassisName(teamId, state.season + 1)}.`, link: { screen: 'development', params: { tab: 'next' } } });
        continue;
      }
      p.stage = 'build'; p.left = p.bdays;
    }
    if (p.stage === 'build' && p.left <= 0) p.stage = 'ready';
    if (p.stage === 'ready') {
      if (state.weekend) { keep.push(p); continue; }     // parts go on between events, not during a weekend
      fit(state, teamId, p); continue;
    }
    keep.push(p);
  }
  car.projects = keep;
}

// ---------- rival development policy (also run for the player's team by autoManage in headless tools) ----------
const planDev = (state, teamId) => { const p = state.teams[teamId].finance && state.teams[teamId].finance.plan; return (p && p.dev) || S.costCap(state.season) * 0.3; };
// How well resourced last year's programme was, from what was actually spent on the car.
const resource = (state, teamId) => clamp(0.55 + 0.5 * (((state.teams[teamId].car.spent || 0) + (state.teams[teamId].car.saved || 0)) / (0.30 * S.costCap(Math.max(2026, state.season - 1)))), 0.6, 1.05);
const yearFrac = (state) => clamp(S.daysBetween(`${S.yearOf(state.date)}-01-01`, state.date) / 365, 0, 1);

export function autoDevelop(state, teamId) {
  const t = state.teams[teamId]; const car = t.car; if (!car) return;
  const slots = designSlots(state, teamId); let used = car.projects.filter(p => p.stage === 'design').length;
  if (used >= slots) return;
  // pace the year's car budget: never ahead of the calendar by more than a few weeks
  const plan = planDev(state, teamId); const left = S.devBudgetLeft(state, teamId) - CRASH_RESERVE * (state.phase === 'offseason' ? 0 : S.roundsLeft(state)); const yf = yearFrac(state);
  if (left < 1.5e6 || (plan - left) / plan > yf + 0.12) return;
  const seasonOver = state.phase === 'offseason' || (state.phase === 'season' && S.roundsLeft(state) === 0);
  const prog = state.phase === 'preseason' ? 0 : S.seasonProgress(state);
  const resetNext = state.regs && state.regs.next === state.season + 1;
  let pr = seasonOver ? 1 : state.phase === 'preseason' ? 0 : prog < 0.3 ? 0.12 : prog < 0.55 ? 0.3 : prog < 0.75 ? 0.6 : 0.92;
  if (resetNext && state.phase !== 'preseason') pr = Math.min(1, pr + 0.3);
  // the chassis (update 13): one decision a season on next year's, and now and then a B specification
  const ask = car.ask || (car.ask = {});
  if (state.phase !== 'offseason' && !seasonOver && ask.bspec !== state.season && prog < 0.3) {
    ask.bspec = state.season;
    const g = chassisGrid(state).by[teamId]; const f = chassisForecast(state, teamId, { kind: 'bspec' });
    if (f.ok && g.gap >= 12 && f.cost < left * 0.4 && S.chance(state, 'car.ai', g.gap >= 28 ? 0.5 : 0.25)) { if (startProject(state, teamId, { kind: 'bspec' }).ok) return true; }
  }
  if (state.phase === 'season' && !seasonOver && prog >= 0.2 && ask.chassis !== state.season && !(car.next.chassis && car.next.chassis.kind) && !car.projects.some(p => p.kind === 'chassis')) {
    const choice = chassisChoice(state, teamId, left, plan);
    if (choice === 'carry') { ask.chassis = state.season; car.next.chassis = { kind: 'carry', n: 0 }; }
    else if (startProject(state, teamId, { kind: 'chassis', focus: choice }).ok) { ask.chassis = state.season; return true; }
    else if (prog > 0.55) { ask.chassis = state.season; car.next.chassis = { kind: 'carry', n: 0 }; }      // it never fitted in: the chassis is carried over
  }
  const kind = S.chance(state, 'car.ai', pr) ? 'research' : 'upgrade';
  // reliability first when the car keeps breaking
  if (kind === 'upgrade' && !seasonOver) {
    const rel = carPerfRaw(state, teamId).reliability;
    if (rel < 90 && S.chance(state, 'car.ai', clamp((90 - rel) / 22, 0.08, 0.6))) {
      const ids = PARTS.map(p => p.id).filter(id => !car.projects.some(p => p.part === id && p.kind === 'reliability'));
      const pick = S.pickWeighted(state, 'car.ai', ids, id => (W.rel[id] || 0) * Math.max(1, 100 - car.parts[id].rel));
      if (pick) { const r = startProject(state, teamId, { kind: 'reliability', part: pick, intensity: 'normal' }); if (r.ok) return true; }
    }
  }
  const atr = atrStatus(state, teamId); const opts = [];
  for (const id of DEV_PARTS) {
    const P = partById[id];
    for (const F of P.focus) {
      const testing = !P.test ? null : (atr.runsLeft - TESTING.heavy.runs * P.test > atr.runs * 0.35 ? 'heavy' : atr.runsLeft >= TESTING.standard.runs * P.test ? 'standard' : 'light');
      const f = forecast(state, teamId, { kind, part: id, focus: F.id, intensity: 'normal', testing });
      if (!f.ok || f.cost > left) continue;
      const value = (f.car.pace + 0.25 * f.car.tyreWear) / (f.cost / 1e6);
      opts.push({ spec: { kind, part: id, focus: F.id, intensity: 'normal', testing }, value });
    }
  }
  if (!opts.length) return;
  const o = S.pickWeighted(state, 'car.ai', opts, x => Math.pow(Math.max(0.001, x.value), 3));
  return !!(o && startProject(state, teamId, o.spec).ok);
}

// A rival's choice for next year's chassis. New rules call for a new concept; a chassis well behind the best is worth a gamble;
// a team near the front evolves what it has; a team that cannot spare the money carries its chassis over.
function chassisChoice(state, teamId, left, plan) {
  const g = chassisGrid(state).by[teamId]; const resetNext = !!(state.regs && state.regs.next === state.season + 1);
  const fe = chassisForecast(state, teamId, { kind: 'chassis', focus: 'evolution' }); const fc = chassisForecast(state, teamId, { kind: 'chassis', focus: 'concept' });
  const canE = fe.cost <= left * 0.5, canC = fc.cost <= left * 0.5;
  if (!canE) return 'carry';
  if (resetNext) return canC ? 'concept' : 'evolution';
  if (canC && S.chance(state, 'car.ai', g.gap >= 25 ? 0.65 : g.gap >= 10 ? 0.35 : 0.1)) return 'concept';
  if (S.chance(state, 'car.ai', plan < 0.22 * S.costCap(state.season) ? 0.35 : g.gap < 3 ? 0.15 : 0.05)) return 'carry';
  return 'evolution';
}

// ---------- regulations ----------
export function regulations(state) {
  const r = state.regs || { next: 2030, kind: 'full', last: 2026 };
  const left = r.next - state.season;
  return { next: r.next, kind: r.kind, last: r.last, seasonsLeft: left,
    label: r.kind === 'full' ? 'New chassis and power unit rules' : 'New aerodynamic rules',
    text: left <= 0 ? 'New rules are in force this season.' : left === 1
      ? `The ${r.next} rules reset the order. Most of this car's advantage or deficit is wiped out, and work banked for next year carries in full.`
      : `The next rules reset is ${r.next}. Until then the cars evolve and the field slowly closes up.` };
}

// ---------- winter: build next year's car ----------
// One team's new car, from this year's car, the work banked for it and the winter in the factory. Changes `car` only, so the same
// routine builds the real cars (rnd draws from the career's random stream) and the outlook for next year (rnd gives averages, or
// draws from a throwaway stream). env = { Y, id, reset, front, mean, cmean, q, res, wind }.
//   parts: each stat gains a winter step that depends on how far it is behind the grid's best (returnsAt), on the quality of the
//          technical team and its buildings (gainQuality), on last year's car budget (res) and on the wind tunnel allowance (wind),
//          plus everything banked for it;
//   chassis: a sixth of its advantage or deficit against the grid fades (rivals copy what works; half at a rules reset), then it
//          gets what next year's chassis programme found. A chassis carried over gets nothing, and loses RESET_CARRY at a reset.
function winterCar(car, env, rnd) {
  const { reset, front, mean, q, res, wind } = env; const banked = {};
  for (const P of PARTS) {
    const part = car.parts[P.id]; const b = car.next[P.id] || {};
    for (const s of P.stats) {
      let v = part[s];
      if (reset) v = mean[P.id + s] + COMPRESS * (v - mean[P.id + s]);
      if (!P.fixed) {
        const m = returnsAt(front[P.id + s], part[s], s);
        const noise = clamp(1 + rnd.gauss(reset ? 0.5 : 0.3), 0.2, 2);
        v += P.gain * DEV_SCALE * WINTER_STEP * (reset ? 1.9 : 1.5) * m * gainQuality(q, s) * res * wind * noise;
        v += (b[s] || 0) + rnd.gauss(reset ? 2.2 : 0.8);      // every new car has its own character
        banked[s] = (banked[s] || 0) + (b[s] || 0) * (W[s === 'tyre' ? 'tyre' : s][P.id] || 0);
      }
      part[s] = r2(s === 'tyre' ? Math.min(99.5, v) : v);
    }
    const target = clamp(88 * q.reliability, 70, 97);
    part.rel = r2(clamp(part.rel + 0.3 * (target - part.rel) - rnd.range(0, reset ? 5 : 2.5) + (b.rel || 0), 25, 99));
    part.mk = 1; part.n = 0;
  }
  const bankPace = (banked.aero || 0) * PACE_PER.aero + (banked.power || 0) * PACE_PER.power + (banked.tyre || 0) * PACE_PER.tyreWear;
  // the chassis
  const prog = car.next.chassis || null; const done = prog && prog.kind && prog.kind !== 'carry';
  const found = done ? (prog.concept || 0) : reset ? RESET_CARRY : 0;
  const luck = rnd.gauss(reset ? 1.5 : 0.5);
  const c0 = (car.trim.pace || 0) + (car.owed || 0);      // what a migrated career still owes the chassis is settled first
  car.trim.pace = r2(env.cmean + (reset ? RESET_KEEP : WINTER_KEEP) * (c0 - env.cmean) + found + luck);
  delete car.owed;
  // What the chassis carries for the parts stays with the car (devNewSeason splits it again once every car is built); a rules
  // reset shrinks it like the parts it belongs to.
  if (reset) for (const k of ['aero', 'power', 'tyreWear']) car.trim[k] = Math.round((car.trim[k] || 0) * COMPRESS * 1e4) / 1e4 + 0;
  car.trim.reliability = r2((car.trim.reliability || 0) * 0.5) + 0;
  car.next = {}; for (const pid of DEV_PARTS) car.next[pid] = { n: 0 };
  car.season = env.Y; car.name = chassisName(env.id, env.Y); car.spent = 0; car.saved = 0; car.atr = null; car.log = []; delete car.bspec; delete car.ask;
  return { bankPace: r2(bankPace), luck: r2(luck + (done ? (prog.concept || 0) - (prog.exp || 0) : 0)), chassis: done ? prog.kind : 'carry', chassisPace: r2(found) };
}
const WINTER_STEP = 0.6;
const realRnd = (state) => ({ gauss: (sd) => S.randGauss(state, 'car.winter', 0, sd), range: (a, b) => S.randRange(state, 'car.winter', a, b) });
const meanRnd = { gauss: () => 0, range: (a, b) => (a + b) / 2 };
// What the winter step reads from the grid before anyone moves: the best and the mean of every part stat, and the mean chassis.
function winterGrid(state, ids) {
  const front = {}, mean = {};
  for (const P of PARTS) for (const s of [...P.stats]) {
    front[P.id + s] = frontier(state, P.id, s);
    mean[P.id + s] = ids.reduce((a, id) => a + state.teams[id].car.parts[P.id][s], 0) / Math.max(1, ids.length);
  }
  const cmean = ids.reduce((a, id) => a + (state.teams[id].car.trim.pace || 0) + (state.teams[id].car.owed || 0), 0) / Math.max(1, ids.length);
  return { front, mean, cmean };
}
// The sliding scale: the champions design the new car with the least testing.
const windOf = (state, id) => Math.pow(atrBasis(state, id, 0, null).pct / 100, 0.6);

// Called at the start of a season, after the engine deals have moved on. Returns per-team notes for the launch message.
export function devNewSeason(state) {
  const Y = state.season; const regs = state.regs; const reset = !!(regs && regs.next === Y);
  const all = Object.keys(state.teams).filter(id => state.teams[id].car);
  // a team founded last winter builds its first car now (update 12): it takes no part in the grid means or the normal winter step
  const entering = all.filter(id => { const en = state.teams[id].car.entry; return en && en.season === Y; });
  const ids = entering.length ? all.filter(id => !entering.includes(id)) : all;
  const before = gridPerf(state); const notes = {};
  // 1. close out open projects
  for (const id of all) {
    const car = state.teams[id].car;
    for (const p of car.projects) {
      if (p.kind === 'bspec') { if (p.stage !== 'design') fitBspec(state, id, p, true); continue; }      // a package still on the drawing board is lost with the old car
      if (p.stage !== 'design') { fitQuiet(state, id, p); continue; }
      const frac = clamp(1 - p.left / p.days, 0, 1);
      if (p.kind === 'research' || p.kind === 'chassis') bank(state, id, p, frac * 0.9);
      else if (p.kind === 'upgrade') bank(state, id, { ...p, exp: Object.fromEntries(Object.entries(p.exp).filter(([s]) => s !== 'rel')) }, frac * 0.8);
    }
    car.projects = [];
  }
  // 2. frontier and grid means before anyone moves
  const grid = winterGrid(state, ids); const rnd = realRnd(state);
  // 3. each team's new car
  for (const id of ids) {
    const car = state.teams[id].car;
    notes[id] = winterCar(car, { Y, id, reset, ...grid, q: devQuality(state, id), res: resource(state, id), wind: windOf(state, id) }, rnd);
    car.rev = CAR_REV;
  }
  // 3b. the first car of a founded team: placed against the new cars, plus whatever it banked before its first season
  for (const id of entering) {
    const t = state.teams[id]; const old = t.car; const b0 = old.next || {};
    const car = buildEntryCar(state, id, Y);
    let bankPace = b0.chassis && b0.chassis.concept > 0 ? b0.chassis.concept : 0;
    for (const P of PARTS) {
      const b = b0[P.id] || {}; const part = car.parts[P.id];
      for (const s of P.stats) if (!P.fixed && b[s]) { part[s] = r2(s === 'tyre' ? Math.min(99.5, part[s] + b[s]) : part[s] + b[s]); bankPace += b[s] * (W[s === 'tyre' ? 'tyre' : s][P.id] || 0) * PACE_PER[s === 'tyre' ? 'tyreWear' : s]; }
      if (b.rel) part.rel = r2(clamp(part.rel + b.rel, 25, 99));
    }
    t.car = car;
    // banked work closes the gap, but the first car is still the slowest on the grid
    const gap = Math.max(ENTRY_MIN_GAP, car.entry.gap - bankPace);
    settleEntryCar(state, id, car, gap);
    notes[id] = { bankPace: r2(bankPace), luck: 0, entry: true, gap: r2(gap), behind: car.entry.behind };
  }
  // 4. each new chassis is built around the year's parts: parts and chassis share every car's deficit again (no lap time moves)
  spreadGrid(state, all);
  // 5. the best car is 100 again
  rebaseGrid(state);
  for (const id of entering) { const car = state.teams[id].car; car.trim.pace = r2(car.trim.pace); car.entry.gap = r2(entryGapNow(state, id)); notes[id].gap = car.entry.gap; }
  const after = gridPerf(state);
  const rank = (perf, id) => 1 + Object.keys(perf).filter(x => perf[x].pace > perf[id].pace).length;
  for (const id of all) { notes[id].before = before[id]; notes[id].after = after[id]; notes[id].rankBefore = rank(before, id); notes[id].rankAfter = rank(after, id); }
  // 6. rules calendar
  if (reset) { regs.last = Y; regs.next = Y + 4 + S.randInt(state, 'car.regs', 0, 1); regs.kind = regs.kind === 'full' ? 'aero' : 'full'; }
  return { reset, notes };
}
// Fit a finished part without a message (used at the season rollover).
function fitQuiet(state, teamId, p) {
  const part = state.teams[teamId].car.parts[p.part]; const f = draw(state, p);
  for (const s in p.exp) part[s] = r2(Math.min(s === 'rel' || s === 'tyre' ? 99.5 : 1e9, part[s] + p.exp[s] * f));
}

// ---------- where the time is (update 13) ----------
// The pace of a car, item by item, in pace points. The seven items add up to the car's pace (less a constant that is the same for
// every car), so the differences between two cars add up to the gap between them exactly.
// Not enough aero testing left for a project: said as what it needs against what is left. Sets out.atr.short and the reason.
function aeroShort(out, atr) {
  if (!out.atr) return;
  const need = [];
  if (out.atr.runs > atr.runsLeft) need.push(`${out.atr.runs} wind tunnel runs, ${atr.runsLeft} left`);
  if (out.atr.cfd > atr.cfdLeft) need.push(`${out.atr.cfd} CFD items, ${atr.cfdLeft} left`);
  out.atr.resets = S.addDays(atr.end, 1);
  if (!need.length) return;
  out.atr.short = `Needs ${need.join(' and ')} this period.`;
  out.reasons.push(`${out.atr.short} Aero testing resets on ${S.fmtDate(out.atr.resets, { year: false })}.`);
}

export const TIME_ITEMS = [
  { id: 'pu', name: 'Power unit' }, { id: 'floor', name: 'Floor' }, { id: 'frontWing', name: 'Front wing' }, { id: 'rearWing', name: 'Rear wing' },
  { id: 'sidepods', name: 'Sidepods and bodywork' }, { id: 'suspension', name: 'Suspension' }, { id: 'chassis', name: 'Chassis' },
];
const unitPaceOf = (e) => UNIT_PACE * puPower(e) + PACE_PER.tyreWear * W.tyre.pu * e.drivability;
// Every maker's unit in seconds a lap against the best unit racing this season, on the same scale as the Development screen.
// -> { best, spread, by: { [engineId]: { sec, rank } } } (sec is time lost to the best unit, 0 for the best)
export function unitLap(state) {
  const live = Object.keys(state.engines || {}).filter(id => state.engines[id].status === 'supplier' && state.engines[id].perf);
  const pace = {}; for (const id of live) pace[id] = unitPaceOf(state.engines[id].perf);
  const top = Math.max(...live.map(id => pace[id])); const low = Math.min(...live.map(id => pace[id])); const by = {};
  for (const id of live) by[id] = { sec: r2(paceSec(top - pace[id])) + 0, rank: 1 + live.filter(x => pace[x] > pace[id] + 1e-9).length };
  return { best: live.find(id => pace[id] === top) || null, spread: r2(paceSec(top - low)), of: live.length, by };
}
export function paceItems(state, teamId) {
  const car = state.teams[teamId].car; const e = enginePerfFor(state, teamId); const out = {};
  out.pu = unitPaceOf(e);
  for (const P of PARTS) {
    const p = car.parts[P.id];
    out[P.id] = PACE_PER.aero * (W.aero[P.id] || 0) * (p.aero || 0) + PACE_PER.power * (W.power[P.id] || 0) * (p.power || 0) + PACE_PER.tyreWear * (W.tyre[P.id] || 0) * (p.tyre || 0);
  }
  out.chassis += conceptOf(car);
  return out;
}
// The share of those pace points that is tyre use (tyre care of the parts and the drivability of the unit), summed over the car.
export function tyrePace(state, teamId) {
  const car = state.teams[teamId].car; const e = enginePerfFor(state, teamId);
  let v = PACE_PER.tyreWear * (W.tyre.pu * e.drivability + ((car.trim || {}).tyreWear || 0));
  for (const P of PARTS) v += PACE_PER.tyreWear * (W.tyre[P.id] || 0) * (car.parts[P.id].tyre || 0);
  return v;
}
// Mechanical retirements a season for both cars, from the race model's rule (js/sim.js MODEL.MECH_BASE and MECH_K).
const MECH = { base: 0.004, k: 0.45 };
export const retirementsASeason = (reliability, rounds = 24) => r1(2 * rounds * clamp(MECH.base + (1 - clamp(reliability, 0, 100) / 100) * MECH.k, 0.003, 0.5));

// Seconds a lap to the fastest car and to the car ahead, item by item, with the lever that moves each item and what it costs.
// `tyre` is the part of the two totals that is tyre use (already inside the rows, shown as an "of which" line).
// -> { rank, of, best, ahead, toBest, toAhead, rows: [{ id, name, toBest, toAhead, toItemBest, itemRank, lever }], tyre: { toBest, toAhead }, reliability: { value, rank, of, dnf, bestDnf, lever } }
export function timeBreakdown(state, teamId) {
  const ids = Object.keys(state.teams).filter(id => state.teams[id].car);
  const raw = {}, items = {}; for (const id of ids) { raw[id] = carPerfRaw(state, id); items[id] = paceItems(state, id); }
  const order = [...ids].sort((a, b) => raw[b].pace - raw[a].pace); const pos = order.indexOf(teamId);
  const best = order[0]; const ahead = pos > 0 ? order[pos - 1] : null; const me = items[teamId];
  const car = state.teams[teamId].car; const seasonOver = state.phase === 'offseason' || (state.phase === 'season' && S.roundsLeft(state) === 0);
  const eg = state.teams[teamId].engine || {};
  // mid-season re-rating, second half still to come: the chassis row shows the chassis as it is rated (owed included) and one more
  // row carries what is still to land, so the rows still add up to the gap on track today
  const staged = ids.some(id => Math.abs(state.teams[id].car.owed || 0) >= 0.005);
  if (staged) for (const id of ids) { const o = state.teams[id].car.owed || 0; items[id].chassis += o; items[id].rerate = -o; }
  const LIST = staged ? [...TIME_ITEMS, { id: 'rerate', name: 'Re-rating to come' }] : TIME_ITEMS;
  const rows = LIST.map(it => {
    const top = Math.max(...ids.map(id => items[id][it.id]));
    const row = { id: it.id, name: it.name, toBest: r2(paceSec(items[best][it.id] - me[it.id])), toAhead: ahead ? r2(paceSec(items[ahead][it.id] - me[it.id])) : 0,
      toItemBest: r2(paceSec(top - me[it.id])), itemRank: 1 + ids.filter(id => items[id][it.id] > me[it.id] + 1e-9).length, lever: null };
    if (it.id === 'rerate') { row.itemRank = null; row.toItemBest = 0; row.lever = { kind: 'rerate', sec: r2(paceSec(car.owed || 0)) }; }
    else if (it.id === 'pu') {
      const ul = unitLap(state); const mk = ul.by[eg.supplier] || null;
      row.lever = { kind: 'engine', supplier: eg.supplier, works: !!eg.works, end: eg.end == null ? null : eg.end, next: eg.next ? eg.next.supplier : null,
        maker: mk ? { rank: mk.rank, of: ul.of, sec: mk.sec } : null };
    } else if (it.id === 'chassis') {
      const prog = car.projects.find(p => p.kind === 'chassis'); const b = car.projects.find(p => p.kind === 'bspec');
      const fe = chassisForecast(state, teamId, { kind: 'chassis', focus: 'evolution' }); const fb = chassisForecast(state, teamId, { kind: 'bspec' }); const fcn = chassisForecast(state, teamId, { kind: 'chassis', focus: 'concept' });
      row.itemRank = chassisGrid(state).by[teamId].rank;      // the place the chassis rating shows everywhere else
      row.lever = { kind: 'chassis', tier: fe.returnsTier, text: fe.returnsText, season: state.season + 1,
        next: { state: prog ? 'running' : car.next.chassis && car.next.chassis.kind && car.next.chassis.kind !== 'carry' ? 'done' : 'open', choice: prog ? prog.focus : car.next.chassis && car.next.chassis.kind ? car.next.chassis.kind : 'carry', sec: fe.lapGain.exp, cost: fe.cost, days: fe.days, ok: fe.ok, reason: fe.reasons[0] || null, concept: { sec: fcn.lapGain.exp, cost: fcn.cost, ok: fcn.ok } },
        bspec: { state: b ? 'running' : car.bspec === state.season ? 'done' : 'open', sec: fb.lapGain.exp, cost: fb.cost, days: fb.days, ok: fb.ok, reason: fb.reasons[0] || null } };
    } else {
      const kind = seasonOver ? 'research' : 'upgrade'; let bestF = null;
      for (const F of partById[it.id].focus) {
        const f = forecast(state, teamId, { kind, part: it.id, focus: F.id, intensity: 'normal', testing: partById[it.id].test ? 'standard' : null });
        if (!bestF || f.car.pace > bestF.car.pace) bestF = f;
      }
      row.lever = { kind, part: it.id, focus: bestF.focus, sec: bestF.lapGain.exp, cost: bestF.cost, days: bestF.days, tier: bestF.returnsTier, text: bestF.returnsText, gap: bestF.leadGap, ok: bestF.ok, reason: bestF.reasons[0] || null,
        running: car.projects.filter(p => p.part === it.id && p.kind !== 'reliability').length };
    }
    return row;
  });
  // the rows as shown add up to the totals as shown, to the hundredth
  const toBest = r2(paceSec(raw[best].pace - raw[teamId].pace)), toAhead = ahead ? r2(paceSec(raw[ahead].pace - raw[teamId].pace)) : 0;
  const fitSum = (key, other, total) => {
    const exact = LIST.map(it => paceSec(items[other][it.id] - me[it.id])); const cents = exact.map(v => Math.round(v * 100));
    let diff = Math.round(total * 100) - cents.reduce((a, b) => a + b, 0);
    const order = exact.map((v, i) => ({ i, e: v * 100 - cents[i] })).sort((a, b) => diff > 0 ? b.e - a.e : a.e - b.e);
    for (let k = 0; diff !== 0 && k < order.length; k++) { cents[order[k].i] += Math.sign(diff); diff -= Math.sign(diff); }
    rows.forEach((r, i) => { r[key] = cents[i] / 100 + 0; });
  };
  fitSum('toBest', best, toBest); if (ahead) fitSum('toAhead', ahead, toAhead);
  const perf = gridPerf(state); const rel = perf[teamId].reliability; const rounds = (state.calendar || []).length || 24;
  let relLever = null;
  if (!seasonOver) for (const P of PARTS) {
    const f = forecast(state, teamId, { kind: 'reliability', part: P.id, intensity: 'normal' });
    const v = f.car.reliability / Math.max(1, f.cost);
    if (!relLever || v > relLever.v) relLever = { v, kind: 'reliability', part: P.id, name: P.name, gain: f.car.reliability, cost: f.cost, days: f.days, ok: f.ok, reason: f.reasons[0] || null, dnf: r1(retirementsASeason(rel, rounds) - retirementsASeason(rel + f.car.reliability, rounds)) };
  }
  if (relLever) delete relLever.v;
  const relBest = Math.max(...ids.map(id => perf[id].reliability));
  return { rank: pos + 1, of: ids.length, best, ahead, toBest, toAhead, rows,
    tyre: { toBest: r2(paceSec(tyrePace(state, best) - tyrePace(state, teamId))), toAhead: ahead ? r2(paceSec(tyrePace(state, ahead) - tyrePace(state, teamId))) : 0 },
    reliability: { value: rel, rank: 1 + ids.filter(id => perf[id].reliability > rel + 1e-9).length, of: ids.length, dnf: retirementsASeason(rel, rounds), bestDnf: retirementsASeason(relBest, rounds), lever: relLever } };
}

// ---------- the chassis on screen ----------
// -> { rating, rank, of, gap, sec, best, keep, next: { season, state, choice, banked, options: [forecast] }, bspec: { state, forecast } }
export function chassisView(state, teamId) {
  const car = state.teams[teamId].car; const grid = chassisGrid(state); const g = grid.by[teamId];
  const bestId = Object.keys(grid.by).find(id => grid.by[id].rank === 1);
  const prog = car.projects.find(p => p.kind === 'chassis'); const b = car.projects.find(p => p.kind === 'bspec'); const nx = car.next.chassis || null;
  const done = !!(nx && nx.kind && nx.kind !== 'carry');
  const options = ['carry', 'evolution', 'concept'].map(id => (id === 'carry'
    ? { id, label: CHASSIS_WORK.carry.label, text: CHASSIS_WORK.carry.text, cost: 0, days: 0, lapGain: { exp: 0, lo: 0, hi: 0 }, ok: true, reasons: [], risk: state.regs && state.regs.next === state.season + 1 ? `Under the ${state.regs.next} rules an adapted chassis loses about ${paceSec(-RESET_CARRY).toFixed(2)} seconds a lap.` : 'Nothing can go wrong, and nothing is gained.' }
    : { id, ...chassisForecast(state, teamId, { kind: 'chassis', focus: id }) }));
  return { rating: g.rating, rank: g.rank, of: grid.n, gap: g.gap, sec: r2(paceSec(g.gapPace)), best: bestId, tyre: car.parts.chassis.tyre, rel: car.parts.chassis.rel,
    info: returnsInfo(g.gap, 'chassis'),
    keep: `Rivals copy what works: about ${Math.round((1 - WINTER_KEEP) * 100)} percent of a chassis advantage or deficit fades every winter, and half at a rules reset.`,
    next: { season: state.season + 1, name: chassisName(teamId, state.season + 1), state: prog ? 'running' : done ? 'done' : 'open', choice: prog ? prog.focus : nx && nx.kind ? nx.kind : 'carry', project: prog ? prog.id : null, options },
    bspec: { state: b ? 'running' : car.bspec === state.season ? 'done' : 'open', project: b ? b.id : null, forecast: chassisForecast(state, teamId, { kind: 'bspec' }) } };
}

// ---------- next year's car: the outlook ----------
// What a team is still expected to find this year from work it has not started: the car budget it has left, at the pace per dollar
// its best research options give today. REST_K is fitted on rival careers (see dev/fm_car_dept-u13-stats.mjs): fatigue, the mix of
// upgrades and research and money left unspent take the rest.
const REST_K = 0.2;
function researchOptions(state, teamId) {
  const out = [];
  for (const id of DEV_PARTS) {
    let best = null;
    for (const F of partById[id].focus) { const f = forecast(state, teamId, { kind: 'research', part: id, focus: F.id, intensity: 'normal', testing: partById[id].test ? 'standard' : null }); if (!best || f.car.pace / f.cost > best.car.pace / best.cost) best = f; }
    out.push({ part: id, name: partById[id].name, pace: best.car.pace, cost: best.cost, per: best.car.pace / Math.max(1, best.cost) });
  }
  return out.sort((a, b) => b.per - a.per);
}
function restWork(state, teamId) {
  if (state.phase === 'offseason') return { pace: 0, budget: 0 };
  const budget = Math.max(0, S.devBudgetLeft(state, teamId) - CRASH_RESERVE * S.roundsLeft(state));
  const opts = researchOptions(state, teamId); const per = opts.reduce((a, o) => a + o.per, 0) / Math.max(1, opts.length);
  return { pace: REST_K * budget * per, budget };
}
// What money put into next year's car buys today: the three best research options. -> { parts: [name], cost, sec, secPer10M }
export function researchValue(state, teamId) {
  const top = researchOptions(state, teamId).slice(0, 3); const cost = top.reduce((a, o) => a + o.cost, 0); const pace = top.reduce((a, o) => a + o.pace, 0);
  return { parts: top.map(o => o.name), ids: top.map(o => o.part), cost, pace: r2(pace), sec: r2(paceSec(pace)), secPer10M: r2(paceSec(pace) * 1e7 / Math.max(1, cost)) };
}
function mulberry(seed) { let a = seed >>> 0; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const gaussOf = (u) => () => { let a = 0; while (a === 0) a = u(); return Math.sqrt(-2 * Math.log(a)) * Math.cos(2 * Math.PI * u()); };
const outlookMemo = new Map();

// Where next year's car is expected to stand, as a range of grid places. It runs the winter routine the game runs on 1 January
// (winterCar) on a copy of every car with all draws at their mean, and then many times with draws from a throwaway stream for the
// spread. Nothing in `state` changes and the career's random stream is not touched.
//   what counts for every team: the car as it is, work banked, projects in progress, next year's power unit as expected today;
//   rivals also get the work they are expected to do with the budget they have left, and an evolution of their chassis if they
//   have not decided yet;
//   for `teamId` that depends on opts.rest: 'none' (only what is banked or in progress, the default) or 'typical' (as a rival);
//   opts.chassis ('carry' | 'evolution' | 'concept') tries a programme that has not been started; opts.extra adds pace points.
// -> { season, name, expected, lo, hi, of, gapSec, now, reset, gain: { banked, chassis, winter, rest, total, grid }, order }
export function nextCarOutlook(state, teamId, opts = {}) {
  const rest = opts.rest === 'typical' ? 'typical' : 'none'; const car0 = state.teams[teamId].car;
  const key = JSON.stringify([state.meta && state.meta.id, state.date, state.round, state.phase, teamId, rest, opts.chassis || '', opts.extra || 0, car0.next, car0.projects.map(p => p.id + p.stage), car0.spent, car0.owed || 0, S.devBudgetLeft(state, teamId), devQuality(state, teamId)]);
  if (outlookMemo.has(key)) return outlookMemo.get(key);
  const Y = state.season + 1; const reset = !!(state.regs && state.regs.next === Y);
  const all = Object.keys(state.teams).filter(id => state.teams[id].car);
  const entering = all.filter(id => { const en = state.teams[id].car.entry; return en && en.season === Y; });
  const ids = all.filter(id => !entering.includes(id));
  const eo = engineOutlook(state);
  const sim = { season: state.season, date: state.date, regs: state.regs, engines: eo.engines, teams: {} };
  const yearEnd = `${S.yearOf(state.date)}-12-31`; const toEnd = Math.max(0, S.daysBetween(state.date, yearEnd));
  const extra = {}, bankedPace = {}, chassisPace = {};
  for (const id of all) {
    const car = JSON.parse(JSON.stringify(state.teams[id].car)); const mine = id === teamId;
    sim.teams[id] = { car, engine: { supplier: eo.supplier[id] || (state.teams[id].engine || {}).supplier, fit: null } };
    // work in progress, at its expectation
    for (const p of car.projects) {
      const left = p.stage === 'design' ? p.left : 0; const done = left <= toEnd; const frac = done ? 1 : clamp(1 - (left - toEnd) / Math.max(1, p.days), 0, 1) * 0.9;
      if (p.kind === 'chassis') { car.next.chassis = { kind: p.focus, concept: p.exp.concept * frac, exp: p.exp.concept * frac }; continue; }
      if (p.kind === 'bspec') { if (done) car.trim.pace = (car.trim.pace || 0) + p.exp.concept; continue; }
      if (p.kind === 'research') { const b = car.next[p.part] || (car.next[p.part] = { n: 0 }); for (const s in p.exp) b[s] = (b[s] || 0) + p.exp[s] * frac; continue; }
      const part = car.parts[p.part]; for (const s in p.exp) part[s] += p.exp[s] * (done ? 1 : frac * (s === 'rel' ? 0 : 0.8));
    }
    car.projects = [];
    extra[id] = 0;
    const typical = !mine || rest === 'typical';
    if (typical && !entering.includes(id)) {
      extra[id] += restWork(state, id).pace;
      const undecided = !(car.next.chassis && car.next.chassis.kind) && state.phase !== 'offseason';
      if (undecided && !(mine && opts.chassis)) car.next.chassis = { kind: 'evolution', concept: 0.8 * chassisForecast(state, id, { kind: 'chassis', focus: 'evolution' }).car.pace };
    }
    if (mine && opts.chassis && !(car.next.chassis && car.next.chassis.kind && car.next.chassis.kind !== 'carry')) {
      car.next.chassis = opts.chassis === 'carry' ? { kind: 'carry' } : { kind: opts.chassis, concept: chassisForecast(state, id, { kind: 'chassis', focus: opts.chassis }).car.pace };
    }
    if (mine && opts.extra) extra[id] += opts.extra;
    bankedPace[id] = DEV_PARTS.reduce((a, pid) => a + paceOf(pid, car.next[pid] || {}), 0);
    chassisPace[id] = car.next.chassis && car.next.chassis.kind && car.next.chassis.kind !== 'carry' ? (car.next.chassis.concept || 0) : reset ? RESET_CARRY : 0;
  }
  const now = {}; for (const id of all) now[id] = carPerfRaw(state, id).pace;
  const grid = winterGrid(sim, ids); const envOf = (id) => ({ Y, id, reset, ...grid, q: devQuality(state, id), res: resource(state, id), wind: windOf(state, id) });
  const env = {}; for (const id of ids) env[id] = envOf(id);
  // every option on one day is judged against the same sampled winters, so a better choice never reads as a worse range
  const seedKey = JSON.stringify([state.meta && state.meta.id, state.date, state.round, state.phase, teamId]);
  const u = mulberry(Math.floor(hash01(seedKey) * 4294967296)); const gs = gaussOf(u);
  const rnd = { gauss: (sd) => gs() * sd, range: (a, b) => a + (b - a) * u() };
  const before = {}; for (const id of ids) before[id] = JSON.stringify(sim.teams[id].car);
  // the spread of one winter, team by team
  const sd = {}; const N = 24;
  for (const id of ids) {
    let s1 = 0, s2 = 0;
    for (let i = 0; i < N; i++) { sim.teams[id].car = JSON.parse(before[id]); winterCar(sim.teams[id].car, env[id], rnd); const v = carPerfRaw(sim, id).pace; s1 += v; s2 += v * v; }
    sd[id] = Math.sqrt(Math.max(0, s2 / N - (s1 / N) * (s1 / N)));
  }
  // the expectation
  const exp = {};
  for (const id of ids) { sim.teams[id].car = JSON.parse(before[id]); winterCar(sim.teams[id].car, env[id], meanRnd); exp[id] = carPerfRaw(sim, id).pace + extra[id]; }
  const placeEntering = (v) => { for (const id of entering) { let slow = 1e9; for (const x of ids) slow = Math.min(slow, v[x]); v[id] = slow - Math.max(ENTRY_MIN_GAP, (state.teams[id].car.entry.gap || ENTRY_MIN_GAP)); } };
  placeEntering(exp);
  const rankIn = (v) => 1 + all.filter(x => v[x] > v[teamId] + 1e-9).length;
  // many winters
  const ranks = []; const M = 500; const makers = [...new Set(Object.values(eo.supplier))];
  for (let i = 0; i < M; i++) {
    const unit = {}; for (const m of makers) unit[m] = gs() * 0.8 * UNIT_PACE;      // next year's units are not known to the point either
    const v = {}; for (const id of ids) v[id] = exp[id] + gs() * Math.sqrt(sd[id] * sd[id] + 0.2 * extra[id] * extra[id]) + (unit[eo.supplier[id]] || 0);
    placeEntering(v); ranks.push(rankIn(v));
  }
  ranks.sort((a, b) => a - b);
  const top = Math.max(...all.map(id => exp[id])); const meanGain = ids.reduce((a, id) => a + exp[id] - now[id], 0) / Math.max(1, ids.length);
  const mineIn = ids.includes(teamId); const total = mineIn ? exp[teamId] - now[teamId] : 0;
  const out = { season: Y, name: chassisName(teamId, Y), expected: rankIn(exp), lo: ranks[Math.floor(M * 0.1)], hi: ranks[Math.floor(M * 0.9)], of: all.length, gapSec: r2(paceSec(top - exp[teamId])), reset, rest,
    nowRank: 1 + all.filter(x => now[x] > now[teamId] + 1e-9).length,
    gain: { banked: r2(paceSec(bankedPace[teamId] || 0)), chassis: r2(paceSec(chassisPace[teamId] || 0)), rest: r2(paceSec(extra[teamId] || 0)), total: r2(paceSec(total)), grid: r2(paceSec(meanGain)),
      winter: r2(paceSec(total - (bankedPace[teamId] || 0) - (chassisPace[teamId] || 0) - (extra[teamId] || 0))) },
    order: [...all].sort((a, b) => exp[b] - exp[a]).map(id => ({ id, gapSec: r2(paceSec(top - exp[id])) })) };
  if (outlookMemo.size > 24) outlookMemo.clear();
  outlookMemo.set(key, out);
  return out;
}

// "How do I make this car a lot faster?" The levers a team has, each as the lap time it is expected to buy, largest first.
// All from the forecasts above, nothing invented for the screen:
//   chassis: next year's programme (the larger of evolution and new concept, or the one chosen), on next year's car
//   bspec:   this season's B specification, on this car
//   parts:   the rest of this year's development budget put into parts the way a rival would (restWork)
//   unit:    how far the power unit is behind the best one racing (what a better supply would be worth at most)
// -> [{ id, sec, cost, season, state, focus }]
export function bigLevers(state, teamId) {
  const car = state.teams[teamId].car; const out = []; const seasonOver = state.phase === 'offseason' || (state.phase === 'season' && S.roundsLeft(state) === 0);
  const prog = car.projects.find(p => p.kind === 'chassis'); const nx = car.next.chassis || null; const done = !!(nx && nx.kind && nx.kind !== 'carry');
  if (prog) out.push({ id: 'chassis', focus: prog.focus, state: 'running', season: state.season + 1, sec: r2(paceSec((prog.exp && prog.exp.concept) || 0)), cost: 0 });
  else if (done) out.push({ id: 'chassis', focus: nx.kind, state: 'done', season: state.season + 1, sec: r2(paceSec(nx.exp != null ? nx.exp : nx.concept || 0)), cost: 0 });
  else {
    const fe = chassisForecast(state, teamId, { kind: 'chassis', focus: 'evolution' }); const fc = chassisForecast(state, teamId, { kind: 'chassis', focus: 'concept' });
    const f = fc.lapGain.exp > fe.lapGain.exp ? fc : fe;
    out.push({ id: 'chassis', focus: f.focus, state: 'open', season: state.season + 1, sec: f.lapGain.exp, cost: f.cost });
  }
  const b = car.projects.find(p => p.kind === 'bspec');
  if (b) out.push({ id: 'bspec', state: 'running', season: state.season, sec: r2(paceSec((b.exp && b.exp.concept) || 0)), cost: 0 });
  else if (car.bspec !== state.season && !seasonOver) { const fb = chassisForecast(state, teamId, { kind: 'bspec' }); if (fb.ok || !fb.reasons.some(x => /races? left|no races/.test(x))) out.push({ id: 'bspec', state: 'open', season: state.season, sec: fb.lapGain.exp, cost: fb.cost }); }
  const rw = restWork(state, teamId);
  if (rw.budget > 0) out.push({ id: 'parts', state: 'open', season: state.season, sec: r2(paceSec(rw.pace)), cost: Math.round(rw.budget / 1e5) * 1e5 });
  const ul = unitLap(state); const mk = ul.by[(state.teams[teamId].engine || {}).supplier];
  if (mk) out.push({ id: 'unit', state: mk.sec < 0.005 ? 'best' : 'open', season: state.season, sec: mk.sec, cost: 0 });
  return out.sort((x, y) => y.sec - x.sec);
}

// ---------- screen view ----------
export function devOverview(state, teamId) {
  const t = state.teams[teamId]; const car = t.car; const ids = Object.keys(state.teams).filter(id => state.teams[id].car);
  const perf = gridPerf(state); const me = perf[teamId];
  const rankOf = (key) => 1 + ids.filter(id => perf[id][key] > me[key] + 1e-9).length;
  const attrs = ['pace', 'aero', 'power', 'tyreWear', 'reliability'].map(k => ({ key: k, value: me[k], rank: rankOf(k), best: Math.max(...ids.map(id => perf[id][k])), avg: ids.reduce((a, id) => a + perf[id][k], 0) / ids.length }));
  const cg = chassisGrid(state);
  const parts = PARTS.map(P => {
    const part = car.parts[P.id];
    const stats = [...P.stats, 'rel'].map(s => {
      const vals = ids.map(id => state.teams[id].car.parts[P.id][s]); const top = Math.max(...vals); const shift = top - clamp(top, 90, 100);   // shown against the grid: the best part of its kind reads 90 to 100, whatever the raw numbers have drifted to
      const v = part[s];
      return { stat: s, label: STATS[s].label, value: r1(v - shift), rank: 1 + vals.filter(x => x > v + 1e-9).length, best: r1(Math.max(...vals) - shift), avg: r1(vals.reduce((a, b) => a + b, 0) / vals.length - shift), worst: r1(Math.min(...vals) - shift) };
    });
    return { id: P.id, name: P.name, blurb: P.blurb, fixed: !!P.fixed, mk: part.mk || 1, upgrades: part.n || 0, stats, focus: P.focus, test: P.test,
      rating: P.fixed ? cg.by[teamId].rating : r1(stats.filter(x => x.stat !== 'rel').reduce((a, x) => a + x.value, 0) / Math.max(1, P.stats.length)),
      rank: P.fixed ? cg.by[teamId].rank : 1 + ids.filter(id => DEV_RATE(state.teams[id].car.parts[P.id], P) > DEV_RATE(part, P) + 1e-9).length, of: ids.length,
      busy: car.projects.filter(p => p.part === P.id).map(p => p.kind), banked: car.next[P.id] || null };
  });
  const projects = car.projects.map(p => projectView(state, teamId, p));
  const nextPace = DEV_PARTS.reduce((a, id) => a + paceOf(id, car.next[id] || {}), 0);
  const order = ids.map(id => ({ id, pace: perf[id].pace })).sort((a, b) => b.pace - a.pace);
  const gapPct = (order[0].pace - me.pace) * LAP_PCT_PER_PACE;
  return { car: { name: car.name, season: car.season, perf: me, attrs, gapPct: r2(gapPct), gapSec: r2(gapPct / 100 * 90), chassis: cg.by[teamId].rating }, parts, projects,
    time: timeBreakdown(state, teamId), chassis: chassisView(state, teamId),
    slots: { used: car.projects.filter(p => p.stage === 'design').length, total: designSlots(state, teamId),
      thisCar: car.projects.filter(p => p.stage === 'design' && p.kind !== 'research' && p.kind !== 'chassis').length, nextCar: car.projects.filter(p => p.stage === 'design' && (p.kind === 'research' || p.kind === 'chassis')).length },
    levers: bigLevers(state, teamId), atr: atrStatus(state, teamId), quality: devQuality(state, teamId),
    spent: car.spent || 0, capRoom: S.capRoom(state, teamId), next: { season: state.season + 1, name: chassisName(teamId, state.season + 1), pace: r2(nextPace), chassis: car.next.chassis || null, parts: DEV_PARTS.map(id => ({ id, name: partById[id].name, ...(car.next[id] || {}) })) },
    regs: regulations(state), log: [...car.log].reverse(), order };
}
const DEV_RATE = (part, P) => P.stats.reduce((a, s) => a + (part[s] || 0), 0);
export function projectView(state, teamId, p) {
  const P = partById[p.part]; const total = p.days + p.bdays; const done = p.stage === 'design' ? p.days - p.left : p.stage === 'build' ? p.days + (p.bdays - p.left) : total;
  const left = p.stage === 'design' ? p.left + p.bdays : p.stage === 'build' ? p.left : 0;
  const F = P.focus.find(f => f.id === p.focus); const ch = p.kind === 'chassis' || p.kind === 'bspec';
  return { ...p, name: p.kind === 'chassis' ? `${state.season + 1} chassis` : p.kind === 'bspec' ? 'Chassis' : P.name, kindLabel: KINDS[p.kind].label, focusLabel: p.kind === 'chassis' ? CHASSIS_WORK[p.focus].label : p.kind === 'bspec' ? 'Major package' : F ? F.label : 'Reliability',
    lapGain: ch ? r2(paceSec(p.exp.concept)) : r2(paceSec(p.pace || 0)), progress: total ? done / total : 1, designShare: total ? p.days / total : 1,
    daysLeft: left, ready: S.addDays(state.date, left), stageLabel: p.stage === 'design' ? 'In design' : p.stage === 'build' ? 'In manufacturing' : 'Waiting to be fitted after the weekend',
    refund: cancelQuote(state, teamId, p.id).refund };
}
export { carPerf };
