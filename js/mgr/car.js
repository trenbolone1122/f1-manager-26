// Car department: the technical side of the team. Car development, facilities and power units.
// Pure logic, Node safe. Owner: fm_car_dept. Screens import from here; the pieces live in ./car/*.js.
//
// State this department owns:
//   state.teams[id].car         { season, name, parts, trim, projects, next, atr, log, spent, rev }   (./car/model.js, ./car/dev.js)
//                               update 13: trim.pace is the chassis in pace points; rev is the car model version (13); next.chassis is
//                               next year's chassis programme { kind, concept, exp, n }; bspec is the season a B specification was
//                               used; owed is what a career migrated in mid-season still owes the chassis; ask is the routine
//                               manager's note of what it has decided this season
//                               a founded team's car also carries entry: { season, gap, behind }: its first season, how many pace points
//                               it was placed behind the slowest other car, and which car that was
//   state.teams[id].facilities  { [facilityId]: { level, condition, project } }                  (./car/facilities.js)
//   state.teams[id].engine      { supplier, works, end, fee, funding, support, fit, next }       (./car/engine.js)
//                               a founded team's first deal also carries from: the season it starts, while that is still ahead
//   state.engines[id]           { status, perf, interest, readiness, entry, exit, talks, ... }
//   state.regs                  { next, kind, last, v }   the next technical rules reset; v is the version of this department's state
import * as S from './services.js';
import { engineById, engineIdForPu } from '../data/paddock.js';
import { CUSTOM_TEAM_ID, teamById } from '../data/season.js';
import * as model from './car/model.js';
import * as fac from './car/facilities.js';
import * as eng from './car/engine.js';
import * as dev from './car/dev.js';

export { STATS, PARTS, partById, DEV_PARTS, PART_IDS, carPerf, carPerfRaw, gridPerf, gridExcess, enginePerfFor, conceptOf, chassisName, chassisRating, chassisGrid, LAP_PCT_PER_PACE, ENTRY_GAP, ENTRY_MIN_GAP, UNIT, UNIT_PACE, CAR_REV } from './car/model.js';
export { NEW_OPERATION } from './car/facilities.js';
export { ENTRY_YEARS } from './car/engine.js';
export { MAX_LEVEL, facilityLevel, facilityEffect, facilityQuote, startFacilityProject, cancelFacilityProject, facilityList, EFFECT_LABEL, pct as effectPct } from './car/facilities.js';
export { engineOf, engineRating, engineTeams, engineList, engineMarket, tieOf, supplyPriceCap, supplyQuote, signSupply, cancelNextQuote, cancelNext,
  NAMING, SUPPORT, RETRY_DAYS, LONG_WAIT_DAYS, pitchEntrySeason, pitchFactors, projectedPerf, pitchView, defaultOffer, proposeWorks, signWorks, setSupport } from './car/engine.js';
export { unitLap, bigLevers, rateText, INTENSITY, TESTING, KINDS, CHASSIS_WORK, RETURNS, designSlots, devQuality, atrStatus, forecast, chassisForecast, returnsAt, returnsInfo, startProject, cancelQuote, cancelProject, regulations, devOverview, projectView,
  timeBreakdown, paceItems, chassisView, nextCarOutlook, researchValue, retirementsASeason, techImpact } from './car/dev.js';

export { trackFit, trackFits, fitView, projectFit, FIT_BAND } from './car/fit.js';

const ids = (state) => Object.keys(state.teams);
const short = (state, id) => state.teams[id].short || state.teams[id].name || id;
const hashDay = (id) => { let h = 0; for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0; return h % 7; };

function init(state) {
  eng.initEngines(state);
  for (const id of ids(state)) state.teams[id].facilities = fac.initFacilities(state, id);
  for (const id of ids(state)) state.teams[id].car = model.buildCar(state, id);
  model.spreadGrid(state);       // parts and chassis share each car's deficit (update 13)
}

function onDay(state) {
  const dom = S.dayOf(state.date); const dayNo = S.daysBetween('2026-01-01', state.date);
  if (dom === 1) eng.engineMonth(state);
  eng.engineDay(state);
  for (const id of ids(state)) {
    if (!state.teams[id].car) continue;
    dev.devDay(state, id);
    fac.facilitiesDay(state, id);
    if (S.isPlayer(state, id)) continue;
    if ((dayNo + hashDay(id)) % 7 === 0) dev.autoDevelop(state, id);
    if (dom === 3) fac.facilitiesAI(state, id);
  }
}

function onRoundEnd(state, rec) {
  eng.engineRoundEnd(state, (rec && rec.round) || state.round);
  // a career migrated in mid-season (update 13) took half of its re-rating on loading; the other half lands here, one round on
  for (const id of ids(state)) {
    const car = state.teams[id].car; if (!car || !car.owed) continue;
    car.trim.pace = model.r2((car.trim.pace || 0) + car.owed); delete car.owed;
  }
}

// ---------- update 13: careers saved under the old car model ----------
// Until update 13 the power unit counted in lap time only through top speed, a third of what it is worth under the 2026 rules, and
// the rest sat unseen in the chassis number. A car without car.rev was built under that model. It is rebuilt once:
//   the chassis gets UNIT.k x (benchmark unit - the unit the team's 2026 car was built around). That is exactly what a new career
//   gives the same team on day one, carried forward: a team whose unit has improved since then (Honda) now shows it in lap time,
//   a team that still runs the unit it started with stands where it stood. Parts, money, staff, facilities, projects, banked
//   work and the power units themselves are not touched.
//   Nothing raced yet this season (pre-season, round 0 with no session run, the off-season): the grid is recomputed at once and
//   the best car is 100 again.
//   A season under way: the change comes in over two rounds, so the order moves in two steps and not in one. Half of every
//   team's difference applies on loading (the very next session shows it) and the other half (car.owed, pace points) after the
//   following round, or at the winter if the season ends first. In 2026 the difference is next to nothing (the upgrades a maker
//   has brought since round 1): the units are the ones the cars were built around.
//   A founded team stays as far behind the slowest other car as it was.
// The marker makes a second load a no-op. One inbox note tells the player what happened, with the car's pace and place before,
// now and once the second half is in.
function migrateCars(state) {
  const all = ids(state).filter(id => state.teams[id].car);
  const stale = all.filter(id => !(state.teams[id].car.rev >= model.CAR_REV));
  if (!stale.length) return null;
  // rev 13 cars (the first build of update 13) have the pace model already: only the split between parts and chassis is new
  const old = stale.filter(id => !(state.teams[id].car.rev >= 13));
  if (!old.length) {
    model.spreadGrid(state, stale); for (const id of stale) state.teams[id].car.rev = model.CAR_REV;
    if (state.teamId && stale.includes(state.teamId)) S.inbox(state, { from: 'Technical office', cat: 'car', title: 'Part ratings rescaled', link: { screen: 'development' },
      body: 'Part ratings on every car have been rescaled, and the chassis rating now carries the difference: how good a car is as a whole shows in its chassis, not only in its parts. No lap time has moved. Every car is exactly as fast as it was, and nothing this team has developed is lost.' });
    return { spread: true, teams: stale };
  }
  const unitNow = (id) => model.puPower(model.enginePerfFor(state, id));
  const unit2026 = (id) => { const T = teamById[id]; const E = T && !T.custom ? engineById[engineIdForPu(T.pu)] : null; return E ? model.puPower(E.perf) : null; };
  const was = {}; for (const id of all) was[id] = model.carPerfRaw(state, id).pace - model.unitTerm(model.enginePerfFor(state, id));      // pace under the old model
  const rankOf = (v, id) => 1 + all.filter(x => v[x] > v[id] + 1e-9).length;
  const wk = state.weekend; const untouched = !wk || !(wk.sessions || []).some(x => x.status === 'done');
  const raced = state.phase === 'season' && ((state.round || 0) > 0 || !untouched);
  const founded = old.filter(id => teamById[id] && teamById[id].custom);
  for (const id of old) {
    const car = state.teams[id].car; if (!car.trim) car.trim = { pace: 0, aero: 0, power: 0, tyreWear: 0, reliability: 0 };
    for (const k in car.trim) if (car.trim[k] === 0) car.trim[k] = 0;      // no negative zero
    car.rev = model.CAR_REV;
    if (founded.includes(id)) continue;
    const u0 = unit2026(id); const credit = model.UNIT.k * (model.UNIT.ref - (u0 == null ? unitNow(id) : u0));
    if (raced) {
      const now = -model.unitTerm(model.enginePerfFor(state, id));
      car.trim.pace = model.r2((car.trim.pace || 0) + now);
      const diff = credit - now; const half = model.r2(diff / 2); const owed = model.r2(diff - half);
      car.trim.pace = model.r2(car.trim.pace + half); if (Math.abs(owed) >= 0.005) car.owed = owed;
    } else car.trim.pace = model.r2((car.trim.pace || 0) + credit);
  }
  for (const id of founded) {
    const car = state.teams[id].car; let slowWas = 1e9, slow = 1e9;
    for (const x of all) if (x !== id) { slowWas = Math.min(slowWas, was[x]); slow = Math.min(slow, model.carPerfRaw(state, x).pace); }
    if (slow < 1e9) car.trim.pace = model.r2((car.trim.pace || 0) + (slow - (slowWas - was[id])) - model.carPerfRaw(state, id).pace);
    // and it stays there when the others take their second half
    if (slow < 1e9 && raced) {
      let slowFull = 1e9; for (const x of all) if (x !== id) slowFull = Math.min(slowFull, model.carPerfRaw(state, x).pace + (state.teams[x].car.owed || 0));
      const owed = model.r2(slowFull - (slowWas - was[id]) - model.carPerfRaw(state, id).pace); if (Math.abs(owed) >= 0.005) car.owed = owed;
    }
  }
  // parts and chassis share each car's deficit: part ratings move towards the best of their kind, the chassis takes the rest
  model.spreadGrid(state, stale); for (const id of stale) state.teams[id].car.rev = model.CAR_REV;
  if (!raced) {
    let top = -1e9; for (const id of all) top = Math.max(top, model.carPerfRaw(state, id).pace);
    for (const id of all) { const tr = state.teams[id].car.trim; tr.pace = model.r2((tr.pace || 0) - (top - 100)); }
  }
  const now = {}, full = {}; for (const id of all) { now[id] = model.carPerfRaw(state, id).pace; full[id] = now[id] + (state.teams[id].car.owed || 0); }
  // on the scale the screens show: the best car reads 100 once it has developed past the old mark
  const shown = (v) => { const top = Math.max(...all.map(id => v[id])); const ex = Math.max(0, top - 100); return Object.fromEntries(all.map(id => [id, model.r1(model.r2(model.clamp(v[id] - ex, 0, 100)))])); };      // rounded the way carPerf and the car card round
  const gapOf = (v, id) => Math.max(...all.map(x => v[x])) - v[id];
  const me = state.teamId; const staged = raced && all.some(id => state.teams[id].car.owed);
  const out = { raced, staged, teams: old, pace: { before: shown(was), now: shown(now), full: shown(full) },
    before: Object.fromEntries(all.map(id => [id, rankOf(was, id)])), after: Object.fromEntries(all.map(id => [id, rankOf(now, id)])), full: Object.fromEntries(all.map(id => [id, rankOf(full, id)])) };
  if (me && old.includes(me)) {
    const car = state.teams[me].car; const sec = (p) => (Math.abs(p) * model.LAP_PCT_PER_PACE / 100 * 90).toFixed(2);
    const u0 = founded.includes(me) ? null : unit2026(me); const dUnit = u0 == null ? 0 : (unitNow(me) - u0) * model.UNIT_PACE; const E = engineById[(state.teams[me].engine || {}).supplier];
    const unit = Math.abs(dUnit) < 0.3 ? '' : ` The ${E ? E.name : 'power'} unit in the ${car.name} is worth ${sec(dUnit)} seconds a lap ${dUnit > 0 ? 'more' : 'less'} than the one this team began 2026 with, and that now shows.`;
    const at = (v, rank) => { const g = gapOf(v, me); return `pace ${shown(v)[me].toFixed(1)}, ${S.ordinal(rank[me])} fastest of ${all.length}${g < 0.005 ? '' : `, ${sec(g)} seconds a lap off the fastest car`}`; };
    const grid = (r) => `${S.ordinal(2 * r - 1)} and ${S.ordinal(2 * r)}`;
    const end = staged ? out.full : out.after;
    const steps = staged
      ? ` The change comes in over two rounds so the order does not jump: half applies from the next session, the rest after the coming round. Before: ${at(was, out.before)}. Now: ${at(now, out.after)}. After the coming round: ${at(full, out.full)}.`
      : ` Before: ${at(was, out.before)}. Now: ${at(now, out.after)}.`;
    S.inbox(state, { from: 'Technical office', cat: 'car', title: 'Cars re-rated: the power unit counts in full', link: { screen: 'development' },
      body: `Every car on the grid has been re-rated so that the power unit counts for what it should. Under these rules half the power is electric, and a unit that harvests and deploys more of it gains on every straight. Until now most of that was missing from the lap time.${unit}${steps} On car pace alone that is ${grid(end[me])} on the grid${staged ? ' once it is all in' : ''}, before the drivers and the set-up make their difference. Part ratings were rescaled in the same step and the chassis rating now carries the difference: how good a car is as a whole shows in its chassis, not only in its parts. Nothing this team has developed is lost in lap time. Money, staff and facilities are as they were. The Development screen shows where the rest of the time is, item by item, and what moves each one.` });
  }
  return out;
}

function onSeasonEnd(state) {
  eng.engineSeasonEnd(state);
}

function onNewSeason(state) {
  const Y = state.season; const me = state.teamId;
  const engNotes = eng.engineNewSeason(state);
  const res = dev.devNewSeason(state);
  fac.facilitiesNewSeason(state);
  // the paddock's view of the new cars
  const n = res.notes[me];
  if (n && n.entry) {
    // the first car of a team the player founded and runs
    const sec = (n.gap * model.LAP_PCT_PER_PACE / 100 * 90).toFixed(2); const of = ids(state).filter(id => state.teams[id].car).length;
    const banked = n.bankPace > 0.05 ? ` The work done before the first race is worth about ${(n.bankPace * model.LAP_PCT_PER_PACE / 100 * 90).toFixed(2)} seconds a lap of that.` : '';
    S.inbox(state, { from: 'Technical office', cat: 'car', title: `The ${state.teams[me].car.name} is built`, link: { screen: 'development' },
      body: `Our first car. On the early numbers it is ${S.ordinal(n.rankAfter)} of ${of}, about ${sec} seconds a lap slower than the ${short(state, n.behind)}.${banked} Two good upgrades would put us in that fight.` });
  } else if (n) {
    const moved = n.rankBefore - n.rankAfter;
    const verdict = moved > 0 ? `The winter has moved us up from ${S.ordinal(n.rankBefore)} to ${S.ordinal(n.rankAfter)} fastest on the early numbers.` : moved < 0 ? `Others found more over the winter. The early numbers put us ${S.ordinal(n.rankAfter)} fastest, down from ${S.ordinal(n.rankBefore)}.` : `The early numbers put us ${S.ordinal(n.rankAfter)} fastest, where we finished last year.`;
    const banked = n.bankPace > 0.05 ? ` The work banked last season is worth about ${(n.bankPace * model.LAP_PCT_PER_PACE / 100 * 90).toFixed(2)} seconds a lap.` : ' No work was banked for this car last season.';
    const sec = (v) => (Math.abs(v) * model.LAP_PCT_PER_PACE / 100 * 90).toFixed(2);
    const chassisNote = n.chassis === 'carry' ? (res.reset ? ' The chassis was adapted to the new rules, not designed for them.' : ' The chassis was carried over.')
      : n.chassis === 'concept' ? (n.chassisPace > 0.05 ? ` The new chassis concept found about ${sec(n.chassisPace)} seconds a lap.` : n.chassisPace < -0.05 ? ` The new chassis concept did not work and costs about ${sec(n.chassisPace)} seconds a lap.` : ' The new chassis concept found nothing.')
      : n.chassis === 'evolution' ? (n.chassisPace > 0.05 ? ` The chassis evolution found about ${sec(n.chassisPace)} seconds a lap.` : ' The chassis evolution found little.') : '';
    const concept = chassisNote + (n.luck > 0.8 ? ' The car as a whole has come out better than the tunnel suggested.' : n.luck < -0.8 ? ' The car as a whole has not come together as hoped.' : '');
    S.inbox(state, { from: 'Technical office', cat: 'car', title: `The ${state.teams[me].car.name} is built`, body: `${res.reset ? 'New rules, new car. ' : ''}${verdict}${banked}${concept}`, link: { screen: 'development' } });
  }
  if (engNotes.caught) {
    // the numbers as they stand after the winter rebase, next to the two units Honda was measured against
    const c = engNotes.caught; const E = engineById[c.id]; const eg = state.teams[me].engine;
    const line = (id) => { const p = state.engines[id].perf; return `power ${p.power.toFixed(1)}, energy ${p.energy.toFixed(1)}, reliability ${p.reliability.toFixed(1)}, drivability ${p.drivability.toFixed(1)}`; };
    const [a, b] = eng.HONDA_2027.over.map(id => engineById[id]);
    S.log(state, `${E.name}'s ${Y} power unit closes the gap`, `The new unit is ahead of the ${a.name} and the ${b.name} on every measure.`);
    if (eg && eg.supplier === c.id) S.inbox(state, { from: E.maker, cat: 'car', title: `The ${Y} ${E.name} power unit has caught up`, link: { screen: 'engine' },
      body: `The new unit is ahead of the ${a.name} and the ${b.name} on every measure. ${E.name}: ${line(c.id)}. ${b.name}: ${line(b.id)}. ${a.name}: ${line(a.id)}. Sakura expects to be level with the ${eng.HONDA_2028.level.map(id => engineById[id].name).join(' and the ')} for ${eng.HONDA_2028.season}.` });
  }
  if (engNotes.level) {
    const c = engNotes.level; const E = engineById[c.id]; const eg = state.teams[me].engine;
    const line = (id) => { const p = state.engines[id].perf; return `power ${p.power.toFixed(1)}, energy ${p.energy.toFixed(1)}, reliability ${p.reliability.toFixed(1)}, drivability ${p.drivability.toFixed(1)}`; };
    const [a, b] = eng.HONDA_2028.level.map(id => engineById[id]);
    S.log(state, `${E.name}'s ${Y} power unit matches the front runners`, `The new unit is level with the ${a.name} and the ${b.name}.`);
    if (eg && eg.supplier === c.id) S.inbox(state, { from: E.maker, cat: 'car', title: `The ${Y} ${E.name} power unit is level with the best`, link: { screen: 'engine' },
      body: `The new unit is level with the ${a.name} and the ${b.name}. ${E.name}: ${line(c.id)}. ${b.name}: ${line(b.id)}. ${a.name}: ${line(a.id)}.` });
  }
  for (const x of engNotes.entered) {
    const own = engineById[x.id].prospect && engineById[x.id].prospect.committed === x.team;      // a unit built by the team's owner (General Motors for Cadillac)
    S.log(state, own ? `${short(state, x.team)} races its own ${engineById[x.id].maker} power unit for the first time` : `${engineById[x.id].name} joins Formula 1 with ${short(state, x.team)}`);
  }
  for (const id of engNotes.left) S.log(state, `${engineById[id].name} has left Formula 1`);
  // announce a rules reset one season ahead
  const regs = state.regs;
  if (regs && regs.next === Y + 1) {
    const v = dev.regulations(state);
    S.inbox(state, { from: 'FIA', cat: 'car', title: `${v.label} confirmed for ${regs.next}`, link: { screen: 'development', params: { tab: 'next' } },
      body: `${regs.kind === 'full' ? 'The cars and the power units' : 'The aerodynamic rules'} change for ${regs.next}. Most of the advantage in this year's car will not carry over. Work put into next year's programme this season carries in full, so the teams that start early usually gain most.` });
  }
}

function migrate(state) {
  if (!state.engines || !Object.keys(state.engines).length) eng.initEngines(state);
  if (!state.regs) state.regs = { next: Math.max(2030, state.season + 2), kind: 'full', last: 2026 };
  eng.migrateEngines(state);     // makers added to the data since the save was made, and the one-time update 5 changes
  eng.hondaOutlook(state, { onLoad: true });       // update 8: the note about Honda's 2027 unit, once
  eng.hondaAhead(state);         // a career that began 2027 under the first version of that rule
  eng.hondaLevel(state);         // a career that began 2028 before Honda's 2028 step existed
  for (const id of ids(state)) {
    const t = state.teams[id];
    const founded = !!(teamById[id] && teamById[id].custom);      // update 12: a founded team that somehow lacks its technical side gets the entry set-up, not a real team's
    if (founded && !t.engine) eng.entryDeal(state, id, null, entrySeason(state));
    if (!t.facilities) t.facilities = fac.initFacilities(state, id);
    if (!t.car) t.car = founded && t.engine ? model.buildEntryCar(state, id, entrySeason(state)) : model.spreadCar(model.buildCar(state, id), model.partsFront(state, id));
    const c = t.car; if (!c.projects) c.projects = []; if (!c.next) c.next = {}; if (!c.log) c.log = []; if (!c.trim) c.trim = { pace: 0, aero: 0, power: 0, tyreWear: 0, reliability: 0 };
    for (const pid of model.DEV_PARTS) if (!c.next[pid]) c.next[pid] = { n: 0 };
  }
  migrateCars(state);            // update 13: cars built under the old car model, once
}

// ---------- a founded team (update 12) ----------
// The season a team founded today first races in: next season in the off-season, this one in pre-season.
const entrySeason = (state) => (state.phase === 'offseason' ? state.season + 1 : state.season);

// Where the first car of a new team would stand with a given power unit, on the cars as they are today. No state change.
// In the off-season the grid has not built its new cars yet, so this is an estimate: the car is placed again, by the same rule,
// when the new cars are built on 1 January.
// -> { season, engine, pace, gapPace, gapSec, gapPct, behind, behindName, rank, of, estimate } or null
export function entryOutlook(state, season = entrySeason(state), engineId = null, rows = null) {
  const list = rows || eng.entryEngines(state, season, CUSTOM_TEAM_ID);
  const row = list.find(r => r.id === engineId && r.ok) || list.find(r => r.ok && r.kind === 'customer') || list.find(r => r.ok); if (!row) return null;
  // the numbers the car would get: the unit as it races today, or the projected first unit of a maker that has not raced (update 14b)
  const unit = row.first ? { power: row.power, energy: row.energy, reliability: row.reliability, drivability: row.drivability } : state.engines[row.id].perf;
  const est = model.entryEstimate(state, CUSTOM_TEAM_ID, unit); if (!est) return null;
  const pct = est.gap * model.LAP_PCT_PER_PACE;
  return { season, engine: row.id, pace: est.simPace, gapPace: model.r2(est.gap), gapPct: model.r2(pct), gapSec: model.r2(pct / 100 * 90), behind: est.ref, behindName: short(state, est.ref),
    rank: est.rank, of: est.of, estimate: season > state.season || !!row.first };
}

// Makers for the team builder: every maker, those that can be chosen first (see engine.js entryEngines for the row). Each row that
// is ok also says where the first car would stand with that unit (car: see entryOutlook).
export function entryEngines(state, season = entrySeason(state)) {
  const rows = eng.entryEngines(state, season, CUSTOM_TEAM_ID);
  return rows.map(r => ({ ...r, car: r.ok ? entryOutlook(state, season, r.id, rows) : null }));
}

// Called by foundTeam once state.teams[teamId] exists (and the definition is registered). Writes the technical side of the new team:
// the engine deal with form.engine (a customer supply, or the works entry of a maker outside Formula 1; the best customer supply if
// that maker cannot be chosen), the facilities of a new operation, and its first car. No money moves and no random number is drawn.
// -> { ok, reason, engine, changed, kind, beyond, first, fee, funding, end, car: { name, pace, gapPace, gapSec, behind, rank, of } }
export function onTeamAdded(state, teamId, { season = null, form = null } = {}) {
  const t = state.teams && state.teams[teamId]; if (!t) return { ok: false, reason: 'No such team.' };
  const Y = season || entrySeason(state);
  const want = (form && form.engine) || null;
  t.facilities = fac.entryFacilities();      // first: the projected first unit of a works maker counts the team's own dyno
  const row = eng.entryDeal(state, teamId, want, Y);
  if (!row) return { ok: false, reason: 'No power unit maker can supply a new team.' };
  t.car = model.buildEntryCar(state, teamId, Y);
  const perf = model.carPerf(state, teamId); const gap = t.car.entry.gap; const n = ids(state).filter(id => state.teams[id].car).length;
  return { ok: true, reason: null, engine: row.id, changed: !!want && want !== row.id, kind: row.kind, beyond: row.beyond, first: row.first, fee: row.fee, funding: row.funding, end: row.end,
    car: { name: t.car.name, pace: perf.pace, gapPace: model.r2(gap), gapSec: model.r2(gap * model.LAP_PCT_PER_PACE / 100 * 90), behind: t.car.entry.behind,
      rank: 1 + ids(state).filter(id => id !== teamId && state.teams[id].car && model.carPerfRaw(state, id).pace > model.carPerfRaw(state, teamId).pace).length, of: n } };
}

// Routine decisions for the player's team, the way a rival's would be taken. Only for headless tools and tests.
export function autoManage(state) {
  const id = state.teamId; const t = state.teams[id]; if (!t || !t.car) return;
  for (let i = 0; i < 4; i++) if (!dev.autoDevelop(state, id)) break;
  const key = state.date.slice(0, 7);
  if (t.car.auto !== key) { t.car.auto = key; fac.facilitiesAI(state, id); }
  eng.engineAuto(state, id);
}

export default { id: 'car', init, onDay, onRoundEnd, onSeasonEnd, onNewSeason, migrate, onTeamAdded, entryEngines, entryOutlook };
