// Car department: power units. Current deals, customer supply for next season, works pitches to makers outside F1,
// yearly evolution of every maker, entries and exits over a long career.
// Pure logic, Node safe. Owner: fm_car_dept.
import { teamById } from '../../data/season.js';
import { ENGINES, engineById, engineIdForPu, RULES_FIN, TEAM_PROFILE } from '../../data/paddock.js';
import { brandById } from '../../data/sponsors.js';
import { backgroundById } from '../../data/world.js';
import * as S from '../services.js';
import * as commercial from '../commercial.js';
import { clamp, r1, r2, puPower, carPerf, enginePerfFor } from './model.js';
import { costK, facilityLevel, NEW_OPERATION } from './facilities.js';

const M = 1e6;
export const RETRY_DAYS = 14;         // wait after a first failed pitch; the team may then come back once
export const LONG_WAIT_DAYS = 180;    // wait after the second failure (26 weeks); when it is over the cycle starts again
export const ENGINE_STATE_V = 4;      // version of the car department's state, kept in state.regs.v (see migrateEngines)
const APPETITE_MIN = 80;              // every maker outside Formula 1 wants in (update 5): its appetite never drifts below this
const APPETITE_BACK = 88;             // a maker that raced, left, and has no prospect entry in the data
const BEST_2026 = { power: 97, energy: 95 };           // the 2026 benchmark that the prospects' projected numbers are measured against
export const engineRating = (perf) => r1(0.45 * perf.power + 0.25 * perf.energy + 0.2 * perf.reliability + 0.1 * perf.drivability);

// Teams whose power unit is not theirs to choose.
// owner: the team and the engine maker are one company. sister: owned by the maker's parent. programme: its owner is building its own unit.
const TIED = {
  mercedes: { engine: 'mercedes', kind: 'owner', why: 'Mercedes builds its own power unit at Brixworth.' },
  ferrari: { engine: 'ferrari', kind: 'owner', why: 'Ferrari builds its own power unit at Maranello.' },
  audi: { engine: 'audi', kind: 'owner', why: 'Audi builds its own power unit at Neuburg.' },
  redbull: { engine: 'redbullford', kind: 'owner', why: 'Red Bull builds its own power unit with Ford at Milton Keynes.' },
  racingbulls: { engine: 'redbullford', kind: 'sister', why: 'Racing Bulls is owned by Red Bull and runs the Red Bull Ford power unit.' },
  cadillac: { engine: 'gm', kind: 'programme', why: 'General Motors is building Cadillac its own power unit.' },
};
// Update 14 (the user's call): "Starting in 2028, make Cadillac its own engine maker (no longer Ferrari)". In real life the General
// Motors unit is approved from 2029 and planned for 2030 (programme.targetYear in the data); the game races it from programme.gameYear.
export const gmSeason = () => { const p = engineById.gm && engineById.gm.programme; return (p && (p.gameYear || p.targetYear)) || 2030; };
export function tieOf(state, teamId) {
  const t = TIED[teamId]; if (!t) return null;
  if (t.kind === 'programme') {
    const eg = state.teams[teamId].engine;
    const own = eg.supplier === t.engine;
    return { ...t, locked: own, target: gmSeason(), why: own ? 'Cadillac builds its own power unit with General Motors in North Carolina.' : `${t.why} It races from ${Math.max(gmSeason(), state.season + 1)}.` };
  }
  return { ...t, locked: true };
}

// What a maker outside F1 brings as a works partner. The prospects in the data carry it there. A maker that raced and then left
// (Honda, say) gets a plain block, so that it can be asked back like the others.
function pro(state, E) {
  if (!E) return null; if (E.prospect) return E.prospect;
  const e = state.engines[E.id]; if (!e || e.status !== 'prospect') return null;
  return { interest: APPETITE_BACK, readiness: 70, worksFunding: 100 * M, basis: `Built Formula 1 power units${e.left ? ` until ${e.left}` : ' before'}. It left with a working engine department.` };
}
const wantsIn = (state, E) => { const P = pro(state, E); return !!P && !P.committed; };

// FIA price cap for a customer supply in a season.
export function supplyPriceCap(season) {
  const by = RULES_FIN.puSupplyPriceBySeason || {};
  if (by[season]) return by[season];
  const ys = Object.keys(by).map(Number).sort((a, b) => a - b); const last = ys[ys.length - 1];
  if (!last) return Math.round((RULES_FIN.puSupplyPrice || 23.8 * M));
  if (season < ys[0]) return by[ys[0]];
  return Math.round(by[last] * S.costCap(season) / S.costCap(last) / 1e4) * 1e4;
}
const supplyFee = (engineId, season) => Math.round(supplyPriceCap(season) * Math.min(1, (engineById[engineId].customerFee || 23.8 * M) / (RULES_FIN.puSupplyPrice || 23.8 * M)) / 1e4) * 1e4;

// ---------- new game ----------
export function initEngines(state) {
  state.engines = {};
  for (const E of ENGINES) {
    state.engines[E.id] = {
      id: E.id, status: E.status === 'supplier' ? 'supplier' : 'prospect', perf: { ...E.perf }, cap: 0,
      interest: E.prospect ? E.prospect.interest : null, readiness: E.prospect ? E.prospect.readiness : null,
      since: E.since || null, entry: null, exit: null, talks: null, behind: 0,
    };
  }
  // update 8: the note about Honda's 2027 unit goes out on the first day (a save made before update 8 has no such field and is told on load)
  if (state.engines[HONDA_2027.engine]) state.engines[HONDA_2027.engine].told = false;
  for (const tid of Object.keys(state.teams)) {
    const t = state.teams[tid]; const T = teamById[tid] || { id: tid };
    const id = engineIdForPu(T.pu) || 'mercedes'; const E = engineById[id];
    const works = E.works === T.id; const tie = TIED[T.id];
    const owner = !!(tie && tie.kind === 'owner');
    t.engine = {
      supplier: id, works, end: owner ? null : ((E.contracts && E.contracts[T.id]) || (works ? 2030 : 2028)),
      fee: works || (tie && tie.kind === 'sister') ? 0 : supplyFee(id, state.season || 2026), funding: 0, support: 0, fit: null, next: null,
    };
    if (tie && tie.kind === 'sister') t.engine.end = (E.contracts && E.contracts[T.id]) || 2030;
  }
  if (!state.regs) state.regs = { next: firstReset(), kind: 'full', last: 2026 };
  state.regs.v = ENGINE_STATE_V;
}
const firstReset = () => (RULES_FIN.future2030 && RULES_FIN.future2030.season) || 2030;      // the next set of power unit rules

// ---------- queries ----------
export function engineOf(state, teamId) {
  const t = state.teams[teamId]; const eg = (t && t.engine) || null;
  if (!eg) { const T = teamById[teamId]; const id = engineIdForPu(T && T.pu) || 'mercedes'; const E = engineById[id]; return { id, name: E.name, maker: E.maker, brand: E.brand, works: E.works === teamId, power: E.perf.power, energy: E.perf.energy, reliability: E.perf.reliability, drivability: E.perf.drivability, rating: engineRating(E.perf), end: null, fee: 0, funding: 0, next: null }; }
  const E = engineById[eg.supplier]; const perf = enginePerfFor(state, teamId);
  return { id: eg.supplier, name: E.name, maker: E.maker, brand: E.brand, cc: E.cc, base: E.base, works: !!eg.works, tied: tieOf(state, teamId),
    power: r1(perf.power), energy: r1(perf.energy), reliability: r1(perf.reliability), drivability: r1(perf.drivability), rating: engineRating(perf),
    end: eg.end, fee: eg.fee || 0, funding: eg.funding || 0, support: eg.support || 0, fit: eg.fit || null, next: eg.next || null };
}

// Which engine a team runs in a given season as things stand (this season or next).
function supplierIn(state, teamId, season) {
  const eg = state.teams[teamId].engine; if (!eg) return null;
  if (eg.next && eg.next.start <= season) return eg.next.supplier;
  if (eg.from && eg.from > season) return null;      // a founded team that has not raced yet (update 12)
  return eg.supplier;
}
export function engineTeams(state, engineId, season = state.season) {
  return Object.keys(state.teams).filter(id => supplierIn(state, id, season) === engineId);
}
const activeNext = (state, e) => (e.status === 'supplier' && !(e.exit && e.exit <= state.season)) || (e.entry && e.entry.season === state.season + 1);

// Every maker for the screen: static facts plus live numbers.
export function engineList(state) {
  return ENGINES.map(E => {
    const e = state.engines[E.id];
    const teams = engineTeams(state, E.id); const nextTeams = engineTeams(state, E.id, state.season + 1);
    return { id: E.id, name: E.name, maker: E.maker, brand: E.brand, cc: E.cc, base: E.base, status: e.status, perf: { ...e.perf }, rating: engineRating(e.perf),
      teams, nextTeams, capacity: E.capacity, free: Math.max(0, E.capacity - nextTeams.length), works: teams.find(id => state.teams[id].engine.works) || null,
      since: e.since, entry: e.entry, exit: e.exit, interest: e.interest, readiness: e.readiness, basis: pro(state, E) ? pro(state, E).basis : (E.notes || ''),
      committed: (E.prospect && E.prospect.committed) || null, fee: supplyFee(E.id, state.season + 1) };
  });
}

// ---------- customer supply ----------
function integrationPenalty(state) {
  const m = S.monthOf(state.date);
  if (state.phase === 'preseason' || m <= 7) return null;
  if (m <= 10) return { power: 0.6, rel: 1.5 };
  return { power: 1.4, rel: 3 };
}
function breakFee(state, teamId) {
  const eg = state.teams[teamId].engine; if (eg.end == null || eg.end <= state.season) return 0;
  const years = eg.end - state.season;
  if (eg.works) return Math.round(30 * M * costK(state) * Math.min(1.5, 0.5 * years) / 1e5) * 1e5;
  return Math.round((eg.fee || supplyFee(eg.supplier, state.season)) * Math.min(1.5, 0.4 * years) / 1e5) * 1e5;
}

// A founded team whose maker enters Formula 1 with it (update 14b): until that first season is under way the entry stands.
function firstWorks(state, teamId) {
  const eg = state.teams[teamId].engine; if (!eg || !eg.works || !eg.from || eg.from <= state.season) return null;
  const e = state.engines[eg.supplier]; if (!e || !e.entry || e.entry.team !== teamId) return null;
  return `${engineById[eg.supplier].name} enters Formula 1 with this team in ${eg.from}. The team races its first season with that unit.`;
}

export function supplyQuote(state, teamId, engineId, years = 3) {
  const t = state.teams[teamId]; const eg = t.engine; const E = engineById[engineId]; const e = state.engines[engineId];
  years = clamp(Math.round(years) || 3, 1, 5);
  const start = state.season + 1; const same = eg.supplier === engineId;
  const q = { engine: engineId, years, start, end: start + years - 1, fee: supplyFee(engineId, start), breakFee: 0, fit: null, renew: same, ok: true, reasons: [] };
  const tie = tieOf(state, teamId);
  if (tie && tie.locked) q.reasons.push(tie.why);
  else if (tie && tie.kind === 'sister') q.reasons.push(tie.why);
  if (!E || !e) { q.ok = false; q.reasons.push('Unknown power unit.'); return q; }
  const fw = firstWorks(state, teamId); if (fw && !same) q.reasons.push(fw);
  if (!activeNext(state, e)) q.reasons.push(e.status === 'supplier' ? `${E.name} leaves Formula 1 after ${e.exit}.` : `${E.name} does not build an F1 power unit.`);
  else if (e.status !== 'supplier') q.reasons.push(`${E.name} will not sell to customers before its unit has raced.`);
  if (eg.next) q.reasons.push(`A deal for ${eg.next.start} is already signed with ${engineById[eg.next.supplier].name}. Cancel it first.`);
  if (same) {
    if (eg.end == null) q.reasons.push('In-house power unit. There is nothing to renew.');
    else { q.start = Math.max(start, eg.end + 1); q.end = q.start + years - 1; q.fee = eg.works ? 0 : supplyFee(engineId, q.start); if (eg.end > state.season + 1) q.reasons.push(`The current contract already runs to ${eg.end}.`); }
  } else {
    const taken = engineTeams(state, engineId, start).length;
    if (taken >= E.capacity) q.reasons.push(`${E.name} is at capacity (${E.capacity} teams).`);
    q.breakFee = breakFee(state, teamId);
    q.fit = integrationPenalty(state);
  }
  if (q.breakFee && !S.canAfford(state, teamId, q.breakFee)) q.reasons.push(`Not enough cash for the ${S.fmtMoney(q.breakFee)} break fee.`);
  q.ok = q.reasons.length === 0;
  return q;
}

export function signSupply(state, teamId, engineId, years = 3) {
  const q = supplyQuote(state, teamId, engineId, years);
  if (!q.ok) return { ok: false, reason: q.reasons[0] };
  const t = state.teams[teamId]; const eg = t.engine; const E = engineById[engineId];
  if (q.breakFee) S.charge(state, teamId, q.breakFee, { cat: 'engine', label: `Break fee, ${engineById[eg.supplier].name} contract`, capped: false, force: true });
  if (q.renew) {
    eg.end = q.end;
    if (S.isPlayer(state, teamId)) S.inbox(state, { from: E.maker, cat: 'car', title: `${E.name} supply extended to ${q.end}`, body: eg.works ? `The works agreement now runs to the end of ${q.end}.` : `Customer supply continues at ${S.fmtMoney(q.fee)} a season from ${q.start}.`, link: { screen: 'engine' } });
    return { ok: true, quote: q };
  }
  eg.next = { supplier: engineId, works: false, start: q.start, end: q.end, fee: q.fee, funding: 0, naming: 0, support: 0, fit: q.fit, signed: state.date };
  if (eg.works && eg.end != null && commercial.endNaming) { try { commercial.endNaming(state, { teamId, brand: engineById[eg.supplier].brand, source: 'engine' }); } catch (err) { /* naming is optional */ } }
  const who = t.short || t.name;
  if (S.isPlayer(state, teamId)) S.inbox(state, { from: E.maker, cat: 'car', title: `${E.name} power from ${q.start}`, body: `Customer supply agreed for ${q.start} to ${q.end} at ${S.fmtMoney(q.fee)} a season.${q.fit ? ' The late switch will cost a little performance and reliability in the first season while the installation is sorted.' : ''}`, link: { screen: 'engine' } });
  S.log(state, `${who} to switch to ${E.name} power in ${q.start}`);
  return { ok: true, quote: q };
}

// Drop a signed deal for next season.
export function cancelNextQuote(state, teamId) {
  const eg = state.teams[teamId].engine; if (!eg.next) return { ok: false, cost: 0, reason: 'No deal to cancel.' };
  const tie = TIED[teamId]; if (tie && tie.kind === 'programme' && eg.next.supplier === tie.engine) return { ok: false, cost: 0, reason: 'The owner has decided this one. The team races its own power unit.' };
  const cost = eg.next.works ? Math.round(12 * M * costK(state)) : Math.round(eg.next.fee * 0.25 / 1e5) * 1e5;
  return { ok: S.canAfford(state, teamId, cost), cost, reason: S.canAfford(state, teamId, cost) ? null : 'Not enough cash for the cancellation fee.' };
}
export function cancelNext(state, teamId) {
  const q = cancelNextQuote(state, teamId); if (!q.ok) return q;
  const eg = state.teams[teamId].engine; const n = eg.next; const E = engineById[n.supplier]; const e = state.engines[n.supplier];
  S.charge(state, teamId, q.cost, { cat: 'engine', label: `Cancelled ${E.name} deal`, capped: false, force: true });
  if (n.works && e.entry && e.entry.team === teamId) {
    e.entry = null;      // the maker still wants in (its appetite does not drop), but not with this team for a while
    e.talks = { team: teamId, round: 0, until: S.addDays(state.date, LONG_WAIT_DAYS), last: null, agreed: null, counter: null, fails: 0 };
    if (commercial.endNaming) { try { commercial.endNaming(state, { teamId, brand: E.brand, source: 'engine' }); } catch (err) { /* optional */ } }
    S.log(state, `${E.name} shelves its Formula 1 entry after its deal with ${state.teams[teamId].short || teamId} falls through`);
  }
  eg.next = null;
  return { ok: true, cost: q.cost };
}

// ---------- a founded team (update 12, every maker since update 14b) ----------
export const ENTRY_YEARS = 3;
export const ENTRY_WORKS_YEARS = 5;
// A maker that starts from nothing with a new team spends more on its own unit: the works funding of a founded entry is this
// share of the figure a works pitch quotes, the same share a maker brings to a rival team (update 14b).
export const ENTRY_WORKS_SHARE = 0.8;
const perfOf = (pj) => ({ power: pj.power.mid, energy: pj.energy.mid, reliability: r1(clamp(pj.reliability.mid, 40, 98)), drivability: r1(clamp(pj.drivability.mid, 50, 98)) });
// The first unit of a maker that is not racing yet, as projected for `season` and the team it is built for. The entry was prepared
// with the maker, so there is no late-signing penalty. A team that does not exist yet counts with the dyno of a new operation.
function firstUnit(state, engineId, season, forTeam, { support = 0, signed = null } = {}) {
  const t = state.teams[forTeam]; const own = !!(t && t.facilities && t.facilities.dyno);
  return projectedPerf({ ...state, season: season - 1 }, forTeam, engineId, { support, signed: signed || `${season - 2}-01-01`, dyno: own ? null : NEW_OPERATION.dyno });
}
// Every maker in the data for a new team that first races in `season` (user request, update 14b: "allow all engine manufacturers
// to be available when selecting the 12th team engine"). Selectable rows first, the best unit first.
//   a maker in Formula 1    customer supply. At capacity it can still be chosen: the FIA approves one team over its normal number.
//                           A maker that is leaving stays blocked.
//   a maker outside         the new team is its works team and the maker enters with it in `season`: no fee, works funding, the
//                           first unit at its projected numbers.
//   General Motors          a customer of Cadillac's maker from the season its unit races (gmSeason()); blocked before.
// Row: { id, name, maker, brand, cc, ok, reason, note, kind 'customer' | 'works', tag, tags, beyond, first, obliged, fee, funding,
//        power, energy, reliability, drivability, rating, projected, teams, capacity, years, start, end }
//   first      the unit has not raced: the plain numbers are the projected mids and `projected` carries the ranges
//   funding    works money a year (0 for a customer); fee is the supply fee a season (0 for a works team)
export function entryEngines(state, season = state.season + 1, teamId = null) {
  const rows = ENGINES.map(E => {
    const e = state.engines[E.id]; const teams = engineTeams(state, E.id, season).filter(id => id !== teamId);
    const racing = e.status === 'supplier';
    const row = { id: E.id, name: E.name, maker: E.maker, brand: E.brand, cc: E.cc, ok: true, reason: null, note: '', kind: 'customer', tag: '', tags: [], beyond: false, first: false, obliged: false,
      fee: supplyFee(E.id, season), funding: 0, power: r1(e.perf.power), energy: r1(e.perf.energy), reliability: r1(e.perf.reliability), drivability: r1(e.perf.drivability), rating: engineRating(e.perf),
      projected: null, teams, capacity: E.capacity, years: ENTRY_YEARS, start: season, end: season + ENTRY_YEARS - 1, racing };
    const project = (forTeam, opts) => {
      const pj = firstUnit(state, E.id, season, forTeam, opts); const mid = perfOf(pj);
      row.first = true; row.projected = { power: pj.power, energy: pj.energy, reliability: pj.reliability, drivability: pj.drivability, rating: pj.rating };
      row.power = mid.power; row.energy = mid.energy; row.reliability = mid.reliability; row.drivability = mid.drivability; row.rating = pj.rating.mid;
    };
    const P = pro(state, E); const own = P && P.committed && state.teams[P.committed] ? P.committed : null;      // a unit built for one team (General Motors for Cadillac)
    const other = !racing && e.entry && e.entry.team !== teamId ? e.entry : null;                                // its entry is signed with another team
    if (racing) {
      if (e.exit) row.reason = `${E.name} leaves Formula 1 after ${e.exit}.`;
      else if (teams.length > E.capacity) row.reason = `${E.name} already supplies one team more than its normal ${E.capacity}.`;
      else if (teams.length === E.capacity) { row.beyond = true; row.tags.push('FIA approval'); row.note = `${E.name} normally supplies ${E.capacity === 1 ? 'one team' : `${E.capacity} teams`}. The FIA approves one more for a new entry.`; }
      else row.note = `Customer supply for ${ENTRY_YEARS} seasons.`;
    } else if (own && own !== teamId) {
      const y = Math.max(gmSeason(), e.entry ? e.entry.season : 0);
      if (season < gmSeason() || !e.entry || e.entry.season > season) row.reason = `The ${E.maker} unit is being built for ${teamName(state, own)} and first races in ${y}. It is not on offer before that.`;
      else {
        project(own, { support: e.entry.support || 0, signed: e.entry.signed });
        row.tags.push('First unit'); row.note = `Customer supply for ${ENTRY_YEARS} seasons. The unit races for the first time in ${season}, so the numbers are a projection.`;
      }
    } else if (other) {
      row.reason = `${E.name} has signed its entry for ${other.season} with ${teamName(state, other.team)}.`;
    } else if (!P) {
      row.reason = `${E.name} does not build an F1 power unit.`;
    } else if (e.talks && e.talks.left && e.talks.until && S.daysBetween(state.date, e.talks.until) > 0) {
      row.reason = `${E.name} has just left Formula 1 and takes a season out.`;
    } else {
      row.kind = 'works'; row.fee = 0; row.funding = roundM(P.worksFunding * costK(state) * ENTRY_WORKS_SHARE); row.years = ENTRY_WORKS_YEARS; row.end = season + ENTRY_WORKS_YEARS - 1;
      project(teamId, {});
      row.tags.push('Works team', 'First unit');
      row.note = `${E.name} enters Formula 1 in ${season} with this team as its works team. No supply fee. The numbers of its first unit are a projection.`;
    }
    row.ok = !row.reason; row.tag = row.tags[0] || '';
    return row;
  });
  if (!rows.some(r => r.ok && r.kind === 'customer')) {
    const full = rows.filter(r => r.racing && !r.ok && !state.engines[r.id].exit).sort((a, b) => a.teams.length - b.teams.length || b.rating - a.rating)[0];
    if (full) { full.ok = true; full.obliged = true; full.beyond = true; full.tags = ['FIA approval']; full.tag = 'FIA approval'; full.reason = `Every maker is at capacity, so the rules oblige ${full.name} to supply.`; full.note = full.reason; }
  }
  rows.sort((a, b) => (b.ok ? 1 : 0) - (a.ok ? 1 : 0) || (a.ok ? 0 : (b.racing ? 1 : 0) - (a.racing ? 1 : 0)) || b.rating - a.rating);
  for (const r of rows) delete r.racing;
  return rows;
}
// The engine deal of a founded team: the chosen maker if it can be chosen, otherwise the best customer supply. Nothing is paid
// before the team races, and no random number is drawn.
//   customer   ENTRY_YEARS seasons from the entry season at the customer price of that season
//   works      the maker's entry is booked for `season` with this team (engineNewSeason brings it in and draws its first numbers);
//              in pre-season the unit is in the car at once, at its projected numbers. No fee, works funding from the entry season.
// A second call for the same team replaces the first booking. -> the entryEngines row used, or null
export function entryDeal(state, teamId, engineId, season) {
  const rows = entryEngines(state, season, teamId).filter(r => r.ok);
  const row = rows.find(r => r.id === engineId) || rows.find(r => r.kind === 'customer' && !r.first && !r.beyond) || rows.find(r => r.kind === 'customer') || rows[0]; if (!row) return null;
  for (const e of Object.values(state.engines)) if (e.status === 'prospect' && e.entry && e.entry.team === teamId && e.id !== row.id) e.entry = null;
  const eg = { supplier: row.id, works: row.kind === 'works', end: row.end, fee: row.fee, funding: row.funding, support: 0, fit: null, next: null };
  if (season > state.season) eg.from = season;
  const mid = row.first ? { power: row.power, energy: row.energy, reliability: row.reliability, drivability: row.drivability } : null;
  if (row.kind === 'works') {
    const E = engineById[row.id]; const e = state.engines[row.id]; const booked = !!(e.entry && e.entry.team === teamId && e.entry.season === season);
    e.talks = null;
    if (season > state.season) { e.entry = { season, team: teamId, signed: `${season - 2}-01-01`, support: 0, founded: true }; eg.first = mid; }
    else { e.perf = mid; e.status = 'supplier'; e.since = season; e.entry = null; e.cap = 0; e.behind = 0; e.exit = null; }
    if (!booked) S.log(state, `${E.name} to enter Formula 1 in ${season} with its own works team`);
  } else if (mid) eg.first = mid;
  state.teams[teamId].engine = eg;
  return row;
}

// ---------- works pitch ----------
export const NAMING = [
  { id: 'none', label: 'No naming', text: 'The maker gets no place in the team name.' },
  { id: 'badge', label: 'Engine badge', text: 'The power unit carries its name, as in Red Bull Ford.' },
  { id: 'title', label: 'Team name', text: 'Its name goes in the team name, as BMW did with Williams from 2000 to 2005.' },
];
export const SUPPORT = [0, 10 * M, 20 * M, 30 * M];
const NAMING_SHARE = 0.25;       // share of the works money that is paid as the naming fee through the commercial department
const NEED = 60;

function related(state, teamId, E) {
  const b = brandById[E.brand]; const grp = b && b.group;
  const deals = (state.teams[teamId].sponsors || []).filter(d => (d.start == null || d.start <= state.season) && (d.end == null || d.end >= state.season));
  return deals.find(d => d.brand === E.brand || (grp && brandById[d.brand] && brandById[d.brand].group === grp)) || null;
}
// A car maker already in the team name (title or naming deal) that is not this maker or its group. Rival makers do not join such a team: no Toyota Haas BMW.
export function otherMakerInName(state, teamId, E) {
  const b = brandById[E.brand]; const grp = b && b.group;
  return (state.teams[teamId].sponsors || []).some(d => (d.start == null || d.start <= state.season) && (d.end == null || d.end >= state.season + 1) && (d.naming || d.tier === 'title')
    && brandById[d.brand] && brandById[d.brand].auto && d.brand !== E.brand && !(grp && brandById[d.brand].group === grp));
}
function resultsScore(state, teamId) {
  const done = S.roundsDone(state);
  const live = done >= 4;
  // a founded team (update 12) with no season behind it: none at all before its first, and not yet four rounds into it
  const en = state.teams[teamId].car && state.teams[teamId].car.entry; const fresh = !!en && (en.season > state.season || (en.season === state.season && !live));
  const pos = fresh ? S.teamIds(state).length : live ? S.constructorsPos(state, teamId) : S.constructorsPos(state, teamId, state.season - 1);
  return { pos, score: S.posScore(pos), live: live && !fresh, fresh, waiting: fresh && en.season > state.season, season: live ? state.season : state.season - 1, rounds: done };
}
export const pitchEntrySeason = (state) => state.season + 1;

// The visible factors of a works pitch. Each has points and a maximum; their sum is the maker's interest in this team.
export function pitchFactors(state, teamId, engineId) {
  const E = engineById[engineId]; const e = state.engines[engineId]; const t = state.teams[teamId];
  const f = [];
  f.push({ key: 'appetite', label: `${E.name}'s appetite for F1`, pts: (e.interest || 0) * 0.30, max: 30, note: pro(state, E) ? pro(state, E).basis : '' });
  const pr = S.prestige(state, teamId);
  f.push({ key: 'prestige', label: 'Team stature', pts: pr * 0.18, max: 18, note: `Prestige ${pr} of 100.` });
  const rs = resultsScore(state, teamId);
  if (rs.fresh) f.push({ key: 'results', label: 'Results', pts: rs.score * 0.10, max: 10, note: rs.waiting ? 'A new team with no results yet.' : 'A new team with no results yet. This season counts from the fourth round.' });
  else f.push({ key: 'results', label: 'Results', pts: rs.score * 0.10, max: 10, note: rs.live ? `${S.ordinal(rs.pos)} in the constructors' championship after ${rs.rounds} rounds.` : `${S.ordinal(rs.pos)} in the ${rs.season} constructors' championship. This season counts from the fourth round.` });
  const facIds = ['factory', 'design', 'windTunnel', 'simulator', 'dyno']; const avg = facIds.reduce((a, id) => a + facilityLevel(state, teamId, id), 0) / facIds.length;
  f.push({ key: 'facilities', label: 'Facilities', pts: clamp((avg - 1) / 4, 0, 1) * 14, max: 14, note: `Factory, design office, wind tunnel, simulator and test rigs average level ${r1(avg)}.` });
  const aero = carPerf(state, teamId).aero;
  f.push({ key: 'chassis', label: 'Chassis quality', pts: clamp((aero - 50) / 50, 0, 1) * 8, max: 8, note: `Aero rating ${Math.round(aero)}. A maker wants a chassis that shows off its engine.` });
  const rel = related(state, teamId, E); const partner = E.prospect && E.prospect.partner === teamId;
  f.push({ key: 'relationship', label: 'Existing relationship', pts: (rel ? 8 : 0) + (partner ? 6 : 0), max: 14,
    note: rel ? `${(brandById[rel.brand] && brandById[rel.brand].name) || rel.brand} is already a partner of the team.` : (partner ? 'Already a technical partner.' : 'No partnership with this brand yet. A sponsorship first would help.') });
  let mg = 0; let mgNote = 'No effect from your background.';
  if (S.isPlayer(state, teamId)) {
    const bg = backgroundById((state.manager && state.manager.background) || ''); const k = (bg && bg.effects && bg.effects.engineTalks) || 1;
    mg = clamp((k - 1) * 50, 0, 5); if (mg > 0) mgNote = `Your ${bg.name.toLowerCase()} background carries weight with manufacturers.`;
  }
  f.push({ key: 'manager', label: 'Chief executive', pts: mg, max: 5, note: mgNote });
  const regs = state.regs || {}; const entry = pitchEntrySeason(state); let tm = 0; let tmNote = 'No rule change near the entry year.';
  if (regs.kind === 'full' && regs.next === entry) { tm = 6; tmNote = `New power unit rules in ${entry}: everyone starts again, the best time to come in.`; }
  else if (regs.kind === 'full' && regs.next === entry + 1) { tm = -5; tmNote = `New power unit rules arrive in ${regs.next}, a year after entry. The first unit would race for one season only.`; }
  else if (regs.kind === 'full' && regs.next === entry + 2) { tm = -2; tmNote = `New power unit rules arrive in ${regs.next}.`; }
  f.push({ key: 'timing', label: 'Rule cycle', pts: tm, max: 6, note: tmNote });
  for (const x of f) x.pts = r1(x.pts);
  return f;
}

function termPoints(state, engineId, offer) {
  const E = engineById[engineId]; const base = pro(state, E).worksFunding * costK(state);
  const years = clamp(Math.round(offer.years) || 4, 3, 6);
  const naming = offer.naming === 'title' ? 8 : offer.naming === 'badge' ? 3 : 0;
  const support = clamp((offer.support || 0) / (10 * M), 0, 3) * 2;
  const ask = Math.max(0, offer.funding || 0);
  const funding = ask <= base ? Math.min(8, 16 * (1 - ask / base)) : -30 * (ask / base - 1);
  return { years: (years - 3) * 1.5, naming, support, funding, base };
}
const sumPts = (arr) => arr.reduce((a, x) => a + x.pts, 0);
const roundM = (x) => Math.round(x / M) * M;

// Where failed talks stand for a team: null, or { kind, until, text }.
//   retry    first failure: the team may come back once when the short wait is over
//   long     second failure: the long wait, after which the cycle starts again
//   left     the maker has just left Formula 1 and takes a season out
//   shelved  the team cancelled a signed works deal
// `until` is the first day talks are possible again; the text names the last blocked day, so "after 22 Mar" is literally true.
function waitOf(state, teamId, engineId) {
  const E = engineById[engineId]; const tk = state.engines[engineId].talks;
  if (!tk || !tk.until || !(tk.team === teamId || tk.team == null) || S.daysBetween(state.date, tk.until) <= 0) return null;
  const day = S.fmtDate(S.addDays(tk.until, -1));
  if (tk.left) return { kind: 'left', until: tk.until, text: `${E.name} has just left Formula 1. It will listen again after ${day}.` };
  if (tk.fails === 1) return { kind: 'retry', until: tk.until, text: `Talks broke down. You can come back once more after ${day}.` };
  if (tk.fails >= 2) return { kind: 'long', until: tk.until, text: `Talks broke down twice. ${E.name} will listen again after ${day}.` };
  return { kind: 'shelved', until: tk.until, text: `${E.name} shelved its entry when the signed deal was cancelled. It will listen again after ${day}.` };
}
// The second and last attempt is open: one failure on record and the short wait is over.
const secondAttempt = (state, teamId, e) => !!(e.talks && e.talks.team === teamId && e.talks.fails === 1 && !(e.talks.until && S.daysBetween(state.date, e.talks.until) > 0));

function blockersFor(state, teamId, engineId) {
  const E = engineById[engineId]; const e = state.engines[engineId]; const eg = state.teams[teamId].engine; const out = [];
  const P = pro(state, E);
  const tie = tieOf(state, teamId);
  if (tie) out.push(tie.why + ' A works deal with another maker is not on the table.');
  if (!E || !P || e.status !== 'prospect') out.push(`${E ? E.name : 'This maker'} is already in Formula 1.`);
  if (P && P.committed && P.committed !== teamId) out.push(`${E.maker || E.name} is building this unit for the ${state.teams[P.committed].short || P.committed} team alone.`);
  if (e.entry && e.entry.team !== teamId) { const w = state.teams[e.entry.team].short || e.entry.team; out.push(w === E.name ? `${E.name} enters Formula 1 with its own team in ${e.entry.season}.` : `${E.name} has signed with ${w} for ${e.entry.season}.`); }
  if (e.entry && e.entry.team === teamId) out.push(`Signed: ${E.name} arrives in ${e.entry.season}.`);
  const fw = firstWorks(state, teamId); if (fw && !(e.entry && e.entry.team === teamId)) out.push(fw);
  if (eg.next && !(e.entry && e.entry.team === teamId)) out.push(`A deal for ${eg.next.start} is already signed with ${engineById[eg.next.supplier].name}. Cancel it first.`);
  const w = waitOf(state, teamId, engineId); if (w) out.push(w.text);
  return out;
}

// Projected first-season numbers of a prospect's power unit for a team, with the range of uncertainty.
export function projectedPerf(state, teamId, engineId, { support = 0, signed = state.date, dyno: dynoLevel = null } = {}) {
  const E = engineById[engineId]; const e = state.engines[engineId]; const entry = pitchEntrySeason(state);
  const lead = S.daysBetween(signed, `${entry}-01-01`); const late = clamp((240 - lead) / 240, 0, 1);
  const sup = clamp(support / (10 * M), 0, 3); const dyno = ((dynoLevel != null ? dynoLevel : facilityLevel(state, teamId, 'dyno')) - 3) * 0.5;
  let bestP = 0, bestE = 0; for (const id in state.engines) { const x = state.engines[id]; if (x.status === 'supplier') { bestP = Math.max(bestP, x.perf.power); bestE = Math.max(bestE, x.perf.energy); } }
  const reset = state.regs && state.regs.kind === 'full' && state.regs.next === entry;
  const gapK = reset ? 0.5 : 1;     // new rules halve a newcomer's deficit
  const u = 7 - 4.5 * (e.readiness || 0) / 100;
  const mid = {
    power: bestP - (BEST_2026.power - E.perf.power) * gapK - 4 * late + sup + dyno,
    energy: bestE - (BEST_2026.energy - E.perf.energy) * gapK - 3 * late + sup + dyno,
    reliability: Math.min(97, E.perf.reliability - 6 * late + 1.5 * sup + dyno),
    drivability: Math.min(97, E.perf.drivability - 2 * late + 0.5 * sup),
  };
  const range = (v, w, cap = 1e9) => ({ mid: r1(v), lo: r1(v - w), hi: r1(Math.min(cap, v + w)) });
  return { power: range(mid.power, u), energy: range(mid.energy, u), reliability: range(mid.reliability, u * 1.4, 98), drivability: range(mid.drivability, u, 98),
    rating: { mid: engineRating(mid), lo: engineRating({ power: mid.power - u, energy: mid.energy - u, reliability: mid.reliability - u * 1.4, drivability: mid.drivability - u }), hi: engineRating({ power: mid.power + u, energy: mid.energy + u, reliability: Math.min(98, mid.reliability + u * 1.4), drivability: Math.min(98, mid.drivability + u) }) },
    late, lead, u, entry };
}

// Everything the pitch dialog shows for one maker and (optionally) a draft offer.
export function pitchView(state, teamId, engineId, offer = null) {
  const E = engineById[engineId]; const e = state.engines[engineId];
  const factors = pitchFactors(state, teamId, engineId); const baseScore = sumPts(factors);
  const P = pro(state, E); const base = P ? roundM(P.worksFunding * costK(state)) : 0;
  const o = normOffer(state, engineId, offer || defaultOffer(state, engineId));
  const tp = P ? termPoints(state, engineId, o) : { years: 0, naming: 0, support: 0, funding: 0, base: 0 };
  const terms = [
    { key: 'years', label: `${o.years} year commitment`, pts: r1(tp.years), max: 4.5 },
    { key: 'naming', label: NAMING.find(n => n.id === o.naming).label, pts: tp.naming, max: 8 },
    { key: 'support', label: o.support ? `${S.fmtMoney(o.support)} a year into the programme` : 'No co-investment', pts: tp.support, max: 6 },
    { key: 'funding', label: `Asking ${S.fmtMoney(o.funding)} a year`, pts: r1(tp.funding), max: 8 },
  ];
  const talks = e.talks && e.talks.team === teamId ? e.talks : null;
  const counter = talks && !talks.agreed && talks.counter ? talks.counter : null;
  const meetsCounter = !!counter && generous(o, counter);
  // a maker gives a little ground to a team that takes its terms as asked (the same ground proposeWorks gives)
  const asked = counter || (talks && talks.agreed) || null; const raw = baseScore + sumPts(terms);
  if (asked && generous(o, asked) && raw < NEED) terms.push({ key: 'accord', label: 'Taking their terms as asked', pts: r1(Math.min(SLACK, NEED - raw)), max: SLACK });
  const score = r1(baseScore + sumPts(terms));
  const blockers = blockersFor(state, teamId, engineId);
  const best = baseScore + 4.5 + 8 + 6 + 8;
  const sameAsLast = !!(talks && talks.round > 0 && talks.last && sameOffer(o, talks.last.offer));
  // The mood is the maker's view of this team on these terms. A maker that wants into Formula 1 is never lukewarm about it:
  // when the case falls short it is still interested, and the factor list shows what is missing. The two low moods are left
  // for a maker whose own appetite is low.
  const keen = (e.interest || 0) >= 70;
  const mood = score >= NEED + 6 ? 'Keen' : score >= NEED ? 'Ready to sign' : score >= NEED - 8 || keen ? 'Interested' : score >= NEED - 18 ? 'Lukewarm' : 'Cold';
  const wait = waitOf(state, teamId, engineId); const second = secondAttempt(state, teamId, e);
  return {
    engine: engineId, name: E.name, maker: E.maker, brand: E.brand, factors, terms, baseScore: r1(baseScore), score, need: NEED, best: r1(best),
    counter, meetsCounter, sameAsLast,
    mood, wait, fails: talks ? talks.fails || 0 : 0, failedOn: talks ? talks.failedOn || null : null,
    secondAttempt: second, attemptNote: second ? `Second and last attempt. ${E.name} remembers where the talks ended.` : null, longWaitWeeks: Math.round(LONG_WAIT_DAYS / 7),
    offer: o, indicative: base, namingValue: o.naming === 'title' ? roundM(o.funding * NAMING_SHARE) : 0,
    projected: P ? projectedPerf(state, teamId, engineId, { support: o.support }) : null, entry: pitchEntrySeason(state),
    breakFee: breakFee(state, teamId), blockers, canTalk: blockers.length === 0,
    round: talks ? talks.round : 0, roundsLeft: 3 - (talks ? talks.round : 0), last: talks ? talks.last : null, agreed: talks ? talks.agreed || null : null,
  };
}
export function defaultOffer(state, engineId) {
  const E = engineById[engineId]; const P = pro(state, E); const base = P ? roundM(P.worksFunding * costK(state)) : 0;
  return { years: 5, funding: base, naming: 'title', support: 0 };
}
function normOffer(state, engineId, o) {
  const d = defaultOffer(state, engineId);
  return { years: clamp(Math.round(o.years == null ? d.years : o.years), 3, 6), funding: Math.max(0, roundM(o.funding == null ? d.funding : o.funding)),
    naming: NAMING.some(n => n.id === o.naming) ? o.naming : d.naming, support: SUPPORT.includes(o.support) ? o.support : 0 };
}

// What the maker will pay at most, given how much it wants this team (hidden from the player).
function reserve(state, teamId, engineId, scoreNoFunding) {
  const E = engineById[engineId]; const base = pro(state, E).worksFunding * costK(state);
  const mood = (S.seedFor(state, 'pitch', engineId, teamId, state.season) % 1000) / 1000;     // 0..1, fixed for a season
  return roundM(base * clamp(0.6 + (scoreNoFunding - 48) / 45 + (mood - 0.5) * 0.12, 0.5, 1.3));
}
const SLACK = 2;      // points a maker gives up for a team that accepts its counter-offer as asked
const sameOffer = (a, b) => !!a && !!b && a.funding === b.funding && a.years === b.years && a.naming === b.naming && (a.support || 0) === (b.support || 0);
const generous = (a, b) => a.funding <= b.funding && a.years >= b.years && a.support >= b.support && (a.naming === b.naming || a.naming === 'title' || (a.naming === 'badge' && b.naming === 'none'));

// Talks have broken down. The first time the maker steps back for RETRY_DAYS and the team may come back once: a fresh set of
// rounds, with the maker's last counter-offer still standing (it is neither softer nor harsher). A second failure brings the long
// wait, and when that is over the cycle starts again.
function breakDown(state, teamId, engineId, status, o, detail) {
  const E = engineById[engineId]; const e = state.engines[engineId]; const prev = e.talks || {};
  const first = !prev.fails; const until = S.addDays(state.date, first ? RETRY_DAYS : LONG_WAIT_DAYS);
  e.talks = { team: teamId, round: 0, until, last: { offer: o, status, reason: '', counter: null }, agreed: null,
    counter: first ? prev.counter || null : null, fails: first ? 1 : 2, failedOn: state.date, noted: !first };
  const reason = `${detail ? detail + ' ' : ''}${waitOf(state, teamId, engineId).text}`;
  e.talks.last.reason = reason;
  void E;
  return { status, reason, fails: e.talks.fails, until };
}

// Put an offer to the maker. Up to three rounds, then the talks break down (see breakDown).
export function proposeWorks(state, teamId, engineId, offer) {
  const E = engineById[engineId]; const e = state.engines[engineId];
  const blockers = blockersFor(state, teamId, engineId);
  if (blockers.length) return { status: 'blocked', reason: blockers[0] };
  const o = normOffer(state, engineId, offer);
  if (!e.talks || e.talks.team !== teamId) e.talks = { team: teamId, round: 0, until: null, last: null, agreed: null, counter: null, fails: 0 };
  const talks = e.talks;
  // the long wait is over (the blockers above let the offer through): the cycle starts again, nothing is held over
  if (talks.fails >= 2 || (!talks.fails && talks.until)) { talks.fails = 0; talks.failedOn = null; talks.until = null; talks.counter = null; talks.last = null; talks.round = 0; }
  // the same terms twice is not a new offer: no round is used
  if (talks.round > 0 && talks.last && talks.last.status === 'counter' && sameOffer(o, talks.last.offer)) return { status: 'same', reason: `${E.name} has answered these terms. Change them, or accept the counter-offer.` };
  talks.round += 1; talks.agreed = null;
  const factors = pitchFactors(state, teamId, engineId); const baseScore = sumPts(factors);
  const tp = termPoints(state, engineId, o); const noFunding = baseScore + tp.years + tp.naming + tp.support; const total = noFunding + tp.funding;
  const maxPay = reserve(state, teamId, engineId, noFunding);
  const done = (res) => { talks.last = { offer: o, status: res.status, reason: res.reason, counter: res.counter || null }; talks.counter = res.counter || null; return res; };
  // an earlier counter-offer from the maker stands: meeting it closes the deal
  if (talks.counter && generous(o, talks.counter)) { talks.agreed = o; return done({ status: 'accepted', reason: `${E.name} accepts.`, offer: o }); }
  if (total >= NEED && o.funding <= maxPay) { talks.agreed = o; return done({ status: 'accepted', reason: `${E.name} accepts these terms.`, offer: o }); }
  // can any package get there?
  const bestTerms = { years: 6, naming: 'title', support: 20 * M, funding: roundM(tp.base * 0.5) };
  const bt = termPoints(state, engineId, bestTerms);
  if (baseScore + bt.years + bt.naming + bt.support + bt.funding < NEED - SLACK) {
    const weak = factors.filter(x => x.max >= 8).sort((a, b) => a.pts / a.max - b.pts / b.max).slice(0, 2).map(x => x.label.toLowerCase());
    return breakDown(state, teamId, engineId, 'rejected', o, `${E.name} is not convinced by this team yet. Weakest points: ${weak.join(' and ')}.`);
  }
  if (talks.round >= 3) return breakDown(state, teamId, engineId, 'walked', o, '');
  // build a counter: first the commitments it wants, then the money it will pay for them
  const c = { ...o }; let why = [];
  const score = (x) => { const p = termPoints(state, engineId, x); return { noF: baseScore + p.years + p.naming + p.support, tot: baseScore + p.years + p.naming + p.support + p.funding }; };
  if (score(c).tot < NEED && c.naming !== 'title') { c.naming = 'title'; why.push('its name in the team name'); }
  while (score(c).tot < NEED && c.years < 6) { c.years += 1; if (!why.includes('a longer term')) why.push('a longer term'); }
  let guard = 0;
  while ((score(c).tot < NEED || c.funding > reserve(state, teamId, engineId, score(c).noF)) && guard++ < 200) {
    const cap = reserve(state, teamId, engineId, score(c).noF);
    if (c.funding > cap) { c.funding = cap; if (!why.includes('a lower contribution')) why.push('a lower contribution'); continue; }
    if (c.funding > roundM(tp.base * 0.5)) { c.funding = Math.max(roundM(tp.base * 0.5), c.funding - 5 * M); if (!why.includes('a lower contribution')) why.push('a lower contribution'); continue; }
    if (c.support < 20 * M) { c.support += 10 * M; if (!why.includes('the team investing in the programme')) why.push('the team investing in the programme'); continue; }
    break;
  }
  const reason = `${E.name} wants ${why.length ? why.join(', ') : 'better terms'}.`;
  return done({ status: 'counter', reason, counter: c });
}

// Close an agreed pitch. The maker enters next season as the team's works partner.
export function signWorks(state, teamId, engineId) {
  const E = engineById[engineId]; const e = state.engines[engineId]; const t = state.teams[teamId]; const eg = t.engine;
  if (!e.talks || e.talks.team !== teamId || !e.talks.agreed) return { ok: false, reason: 'Nothing has been agreed yet.' };
  const o = e.talks.agreed; const fee = breakFee(state, teamId);
  if (fee && !S.canAfford(state, teamId, fee)) return { ok: false, reason: `Not enough cash for the ${S.fmtMoney(fee)} break fee on the current contract.` };
  if (fee) S.charge(state, teamId, fee, { cat: 'engine', label: `Break fee, ${engineById[eg.supplier].name} contract`, capped: false, force: true });
  const start = pitchEntrySeason(state); const namingValue = o.naming === 'title' ? roundM(o.funding * NAMING_SHARE) : 0;
  eg.next = { supplier: engineId, works: true, start, end: start + o.years - 1, fee: 0, funding: o.funding - namingValue, naming: namingValue, namingKind: o.naming, support: o.support, fit: null, signed: state.date };
  e.entry = { season: start, team: teamId, signed: state.date, support: o.support };
  e.talks = null;
  if (namingValue && commercial.offerNaming) { try { commercial.offerNaming(state, { teamId, brand: E.brand, source: 'engine', value: namingValue, years: o.years, start }); } catch (err) { /* the engine deal stands without it */ } }
  const who = t.short || t.name;
  if (S.isPlayer(state, teamId)) {
    S.inbox(state, { from: E.maker, cat: 'car', title: `${E.name} signs as works partner from ${start}`,
      body: `${E.name} will build a power unit for the team for ${start} to ${start + o.years - 1}. Free supply, ${S.fmtMoney(o.funding - namingValue)} a year in works funding${namingValue ? ` and ${S.fmtMoney(namingValue)} a year for naming rights, handled by the commercial department` : ''}. First-season performance is uncertain and will grow with investment.`,
      link: { screen: 'engine' } });
  }
  S.log(state, `${E.name} to enter Formula 1 in ${start} as works partner of ${who}`);
  return { ok: true, start, end: start + o.years - 1, funding: o.funding - namingValue, naming: namingValue };
}

// Works teams can put their own money into the power unit programme (outside the team cost cap).
export function setSupport(state, teamId, amount) {
  const eg = state.teams[teamId].engine; if (!eg.works) return { ok: false, reason: 'Only a works team can invest in the power unit.' };
  if (!SUPPORT.includes(amount)) return { ok: false, reason: 'Unknown level.' };
  eg.support = amount; return { ok: true };
}

// ---------- time ----------
// Every day: the note that the short wait after a first failed pitch is over. Once per failure, and only if the maker can still be asked.
export function engineDay(state) {
  hondaOutlook(state);
  for (const id in state.engines) {
    const e = state.engines[id]; const tk = e.talks;
    if (!tk || tk.fails !== 1 || tk.noted || tk.team !== state.teamId || !tk.until || S.daysBetween(state.date, tk.until) > 0) continue;
    tk.noted = true;
    const E = engineById[id];
    if (e.status !== 'prospect' || e.entry || !pro(state, E) || tieOf(state, tk.team)) continue;
    S.inbox(state, { from: E.maker || E.name, cat: 'car', title: `${E.name} will talk again`, link: { screen: 'engine' },
      body: `Talks with ${E.name} broke down on ${S.fmtDate(tk.failedOn || S.addDays(tk.until, -RETRY_DAYS))}. You can sit down once more. If these talks fail too, ${E.name} will not listen again for ${Math.round(LONG_WAIT_DAYS / 7)} weeks.` });
  }
}

// Saves made before update 5 (state.regs.v below 2), applied once on load:
//   every maker in the data exists in state.engines (Rivian is new);
//   makers outside Formula 1 get the high appetite the data now gives them;
//   a maker that is cooling off after failed talks is treated as a first failure: the wait is cut to RETRY_DAYS from the day the
//   talks broke down, or ends today if that has passed, and one more attempt is open;
//   a maker sitting out after leaving Formula 1 waits one season, not three.
// Signed deals, entries and talks that are still open are not touched.
export function migrateEngines(state) {
  if (!state.engines) return;
  for (const E of ENGINES) if (!state.engines[E.id]) {
    state.engines[E.id] = { id: E.id, status: 'prospect', perf: { ...E.perf }, cap: 0, interest: E.prospect ? E.prospect.interest : APPETITE_BACK, readiness: E.prospect ? E.prospect.readiness : 20, since: null, entry: null, exit: null, talks: null, behind: 0 };
  }
  const regs = state.regs; if (!regs || (regs.v || 1) >= ENGINE_STATE_V) return;
  if ((regs.v || 1) < 2) for (const E of ENGINES) {
    const e = state.engines[E.id]; if (e.status !== 'prospect') continue;
    if (!(E.prospect && E.prospect.committed)) e.interest = Math.round(clamp(Math.max(e.interest || 0, E.prospect ? E.prospect.interest : APPETITE_BACK), APPETITE_MIN, 98));
    const tk = e.talks; if (!tk || !tk.until || tk.fails != null) continue;
    const waiting = S.daysBetween(state.date, tk.until) > 0;
    if (tk.team == null) {                                   // sat out after leaving the sport
      if (waiting) { const y = `${state.season + 1}-01-01`; if (S.daysBetween(y, tk.until) > 0) tk.until = y; tk.left = tk.left || state.season - 1; }
      continue;
    }
    const st = tk.last && tk.last.status;
    if (st !== 'rejected' && st !== 'walked') { tk.fails = 0; if (waiting && S.daysBetween(state.date, tk.until) > LONG_WAIT_DAYS) tk.until = S.addDays(state.date, LONG_WAIT_DAYS); continue; }   // a cancelled deal
    if (!waiting) { tk.fails = 0; continue; }                // the old long wait is already over: a clean start
    const broke = S.addDays(tk.until, st === 'rejected' ? -120 : -180); const back = S.addDays(broke, RETRY_DAYS);
    tk.fails = 1; tk.failedOn = broke; tk.until = S.daysBetween(state.date, back) > 0 ? back : state.date; tk.noted = false;
    if (tk.counter === undefined) tk.counter = null;
  }
  // update 14: a career that is already past the day Cadillac's own unit would have been confirmed gets it now (see gmOnLoad)
  if ((regs.v || 1) < 3) gmOnLoad(state);
  // update 14b (user request: "make the ratings better for those not in F1, esp Porsche, Toyota tho still a good gap from the existing
  // f1 makers"): a maker that has never raced in this career takes the new numbers of the data. A maker that raced and left keeps its own.
  if ((regs.v || 1) < 4) for (const E of ENGINES) {
    const e = state.engines[E.id]; if (E.status === 'supplier' || e.status !== 'prospect' || e.since || e.left) continue;
    e.perf = { ...E.perf };
  }
  regs.v = ENGINE_STATE_V;
}

export function engineMonth(state) {
  for (const id in state.teams) {
    const eg = state.teams[id].engine; if (!eg) continue; const E = engineById[eg.supplier];
    if (eg.from && eg.from > state.season) continue;      // supply to a founded team is paid from its first season
    if (!eg.works && eg.fee) S.charge(state, id, eg.fee / 12, { cat: 'engine', label: `${E.name} power unit supply`, capped: false, force: true });
    if (eg.funding) S.income(state, id, eg.funding / 12, { cat: 'engine', label: `${E.name} works funding` });
    if (eg.works && eg.support) S.charge(state, id, eg.support / 12, { cat: 'engine', label: 'Power unit programme', capped: false, force: true });
    if (eg.next && eg.next.works && eg.next.support) S.charge(state, id, eg.next.support / 12, { cat: 'engine', label: `${engineById[eg.next.supplier].name} programme`, capped: false, force: true });
  }
}

// The catch-up rule: after rounds 6, 12 and 18 makers well down on the best get extra upgrades.
export function engineRoundEnd(state, roundNo) {
  if (![6, 12, 18].includes(roundNo)) return;
  let best = 0; const act = Object.values(state.engines).filter(e => e.status === 'supplier');
  for (const e of act) best = Math.max(best, puPower(e.perf));
  const got = [];
  for (const e of act) {
    const gap = best - puPower(e.perf); if (gap < 2) continue;
    const step = 0.07 * gap; e.perf.power = r2(e.perf.power + step); e.perf.energy = r2(e.perf.energy + step);
    if (e.perf.reliability < 86) e.perf.reliability = r2(e.perf.reliability + 1.5);
    got.push(engineById[e.id].name);
  }
  if (got.length) S.log(state, `Power unit catch-up: ${got.join(', ')} cleared for extra upgrades`, 'Makers two percent or more down on the best power unit get additional development under the 2026 rules.');
}

const teamName = (state, id) => state.teams[id].short || state.teams[id].name || id;

// End of the season: rivals settle next year's supply, the player is warned if nothing is signed.
export function engineSeasonEnd(state) {
  const next = state.season + 1;
  for (const id in state.teams) {
    const t = state.teams[id]; const eg = t.engine; if (!eg || eg.next) continue;
    const e = state.engines[eg.supplier]; const leaving = e.exit && e.exit <= state.season;
    const expiring = eg.end != null && eg.end <= state.season;
    if (!leaving && !expiring) continue;
    if (S.isPlayer(state, id)) {
      S.inbox(state, { from: 'Technical office', cat: 'car', decision: true, title: `No power unit signed for ${next}`,
        body: leaving ? `${engineById[eg.supplier].name} leaves Formula 1 after this season. Choose a new supplier before the new year, or the FIA will assign one.` : `The ${engineById[eg.supplier].name} contract ends with this season. Renew it or sign elsewhere before the new year, or it rolls over for one season.`,
        link: { screen: 'engine' } });
      continue;
    }
    aiSettle(state, id, leaving);
  }
}
function bestAvailable(state, teamId, season, exclude) {
  const opts = ENGINES.filter(E => { const e = state.engines[E.id]; return E.id !== exclude && e.status === 'supplier' && !(e.exit && e.exit < season) && engineTeams(state, E.id, season).filter(x => x !== teamId).length < E.capacity; });
  opts.sort((a, b) => engineRating(state.engines[b.id].perf) - engineRating(state.engines[a.id].perf));
  if (opts.length) return opts[0].id;
  // everyone is full: the rules oblige the maker with the fewest customers to supply
  const all = ENGINES.filter(E => { const e = state.engines[E.id]; return E.id !== exclude && e.status === 'supplier' && !(e.exit && e.exit < season); });
  all.sort((a, b) => engineTeams(state, a.id, season).length - engineTeams(state, b.id, season).length);
  return all.length ? all[0].id : null;
}
// The routine decision for one team with nothing signed for next season (used for the player by headless tools).
export function engineAuto(state, teamId) {
  const eg = state.teams[teamId].engine; if (!eg || eg.next) return false;
  const e = state.engines[eg.supplier]; const leaving = !!(e.exit && e.exit <= state.season); const expiring = eg.end != null && eg.end <= state.season;
  if (!leaving && !expiring) return false;
  aiSettle(state, teamId, leaving); return true;
}
function aiSettle(state, teamId, leaving) {
  const t = state.teams[teamId]; const eg = t.engine; const next = state.season + 1;
  const years = 3 + S.randInt(state, 'car.eng', 0, 2);
  if (!leaving) {
    // stay unless a clearly better unit has room
    const cur = engineRating(state.engines[eg.supplier].perf); const alt = eg.works ? null : bestAvailable(state, teamId, next, eg.supplier);
    if (alt && engineRating(state.engines[alt].perf) > cur + 4 && S.chance(state, 'car.eng', 0.6)) {
      eg.next = { supplier: alt, works: false, start: next, end: next + years - 1, fee: supplyFee(alt, next), funding: 0, naming: 0, support: 0, fit: null, signed: state.date };
      S.log(state, `${teamName(state, teamId)} to switch to ${engineById[alt].name} power in ${next}`);
    } else { eg.end = next + years - 1; }
    return;
  }
  const alt = bestAvailable(state, teamId, next, eg.supplier);
  if (alt) { eg.next = { supplier: alt, works: false, start: next, end: next + years - 1, fee: supplyFee(alt, next), funding: 0, naming: 0, support: 0, fit: null, signed: state.date }; S.log(state, `${teamName(state, teamId)} to run ${engineById[alt].name} power in ${next}`); }
}

// Honda in 2027 (user requests, update 8 and its follow-up): "From 2027 in my current save and all future ones, assume Honda catches
// up on engine attributes", then "Honda should be ahead of Audi and Red Bull on any number in addition to overall". At the start of
// the 2027 season, after the winter's development of every unit, each Honda number (power, energy, reliability, drivability) is
// lifted to one point above the better of the Audi's and the Red Bull Ford's. Its overall rating is then above both as well. Honda
// never loses anything it already has. No random draw is used, so every other maker develops exactly as it would have.
// Honda in 2028 (second follow-up): "And by / for 2028, on par w Ferrari and Mercedes". At the start of the 2028 season, after the
// winter's development, each Honda number is lifted to the midpoint of the Ferrari's and the Mercedes', and stays one point above
// the better of the Audi's and the Red Bull Ford's. Again nothing is taken away and no random draw is used. From 2029 Honda
// develops like the others.
export const HONDA_2027 = { season: 2027, engine: 'honda', over: ['audi', 'redbullford'], margin: 1 };
export const HONDA_2028 = { season: 2028, engine: 'honda', level: ['ferrari', 'mercedes'] };
const PERF_KEYS = ['power', 'energy', 'reliability', 'drivability'];
const levelNames = () => HONDA_2028.level.map(id => engineById[id].name);
const overNames = () => HONDA_2027.over.map(id => engineById[id].name);
/** Honda's numbers for 2027 given where Audi and Red Bull Ford stand: { power, energy, reliability, drivability }. */
export function hondaTarget(state) {
  const h = state.engines[HONDA_2027.engine]; const over = HONDA_2027.over.map(id => state.engines[id]);
  if (!h || over.some(e => !e)) return null;
  const out = {};
  // power and energy are open ended until the winter rebase; the other makers' reliability and drivability stop at 98.5, so 99.5 is always ahead
  for (const k of PERF_KEYS) out[k] = r2(Math.min(Math.max(h.perf[k], Math.max(...over.map(e => e.perf[k])) + HONDA_2027.margin), k === 'power' || k === 'energy' ? 1e9 : 99.5));
  return out;
}
function hondaCatchUp(state) {
  const e = state.engines[HONDA_2027.engine]; if (!e || e.status !== 'supplier' || e.caught) return null;
  const to = hondaTarget(state); if (!to) return null;
  const from = { ...e.perf };
  e.perf = { ...e.perf, ...to }; e.cap = Math.max(0, e.cap || 0); e.behind = 0; e.caught = HONDA_2027.season; e.ahead = true;
  return { id: e.id, from, to: { ...e.perf } };
}
/** Honda's numbers for 2028: level with the Ferrari and the Mercedes (the midpoint of the two), still ahead of the Audi and the Red Bull Ford. */
export function hondaParTarget(state) {
  const h = state.engines[HONDA_2028.engine]; if (!h) return null;
  const lv = HONDA_2028.level.map(id => state.engines[id]).filter(e => e && e.status === 'supplier');
  const base = hondaTarget(state) || { ...h.perf };
  const out = {};
  for (const k of PERF_KEYS) out[k] = r2(Math.max(base[k], lv.length ? lv.reduce((a, e) => a + e.perf[k], 0) / lv.length : 0));
  return out;
}
function hondaPar(state) {
  const e = state.engines[HONDA_2028.engine]; if (!e || e.status !== 'supplier' || e.par) return null;
  const to = hondaParTarget(state); if (!to) return null;
  const from = { ...e.perf };
  e.perf = { ...e.perf, ...to }; e.cap = Math.max(0, e.cap || 0); e.behind = 0; e.par = HONDA_2028.season;
  return { id: e.id, from, to: { ...e.perf } };
}
/** A career that started 2028 before this rule existed: on load, while that season runs, Honda is brought level. Once. -> true when it changed something */
export function hondaLevel(state) {
  const e = state.engines && state.engines[HONDA_2028.engine];
  if (!e || e.par || e.status !== 'supplier' || state.season !== HONDA_2028.season) return false;
  const c = hondaPar(state); if (!c || PERF_KEYS.every(k => c.from[k] === c.to[k])) return false;
  const eg = state.teams[state.teamId] && state.teams[state.teamId].engine; const [a, b] = levelNames();
  if (eg && eg.supplier === e.id) S.inbox(state, { from: engineById[e.id].maker, cat: 'car', title: `Honda finds more for ${HONDA_2028.season}`, link: { screen: 'engine' },
    body: `The ${HONDA_2028.season} unit is now level with the ${a} and the ${b} in power, energy recovery, reliability and drivability.` });
  return true;
}
/**
 * A career that started 2027 under the first version of the rule (Honda just under the Red Bull Ford): on load, while that season
 * runs, Honda is lifted above both. Once. -> true when it changed something
 */
export function hondaAhead(state) {
  const e = state.engines && state.engines[HONDA_2027.engine];
  if (!e || !e.caught || e.ahead) return false;
  e.ahead = true;
  if (e.status !== 'supplier' || state.season !== HONDA_2027.season) return false;
  const to = hondaTarget(state); if (!to || PERF_KEYS.every(k => to[k] === e.perf[k])) return false;
  e.perf = { ...e.perf, ...to };
  const eg = state.teams[state.teamId] && state.teams[state.teamId].engine; const [a, b] = overNames();
  if (eg && eg.supplier === e.id) S.inbox(state, { from: engineById[e.id].maker, cat: 'car', title: `Honda finds more for ${HONDA_2027.season}`, link: { screen: 'engine' },
    body: `The ${HONDA_2027.season} unit is now ahead of the ${a} and the ${b} in power, energy recovery, reliability and drivability.` });
  return true;
}
/**
 * The word from Sakura during 2026, once per career: on load for a career saved before update 8, on the first day for a new one.
 * -> true when the note was sent
 */
export function hondaOutlook(state, { onLoad = false } = {}) {
  const e = state.engines && state.engines[HONDA_2027.engine];
  if (!e || e.told || e.caught || e.status !== 'supplier' || state.season >= HONDA_2027.season) return false;
  if (onLoad && e.told === false) return false;      // a career started on this build: its first day sends the note, loading changes nothing
  e.told = true;
  const eg = state.teams[state.teamId] && state.teams[state.teamId].engine; const mine = !!eg && eg.supplier === e.id;
  const E = engineById[e.id]; const [a, b] = overNames();
  S.inbox(state, { from: mine ? E.maker : 'Paddock', cat: 'car', title: `Honda expects to close the gap in ${HONDA_2027.season}`, link: { screen: 'engine' },
    body: `Honda's power unit for ${HONDA_2027.season} is a new design. On the test bench it is a little ahead of the ${a} and the ${b} units in power, energy recovery, reliability and drivability. Sakura expects to be level with the ${levelNames()[0]} and the ${levelNames()[1]} a year after that. This year's unit stays as it is apart from the catch-up upgrades the rules allow.${mine ? ' Our car for next year can be planned around an engine that is no longer the weakest on the grid.' : ''}` });
  return true;
}

// Start of a season (state.season already moved on): deals take effect, makers enter and leave, every unit develops.
// Returns notes for the season message: { reset, entered: [...], left: [...] }.
export function engineNewSeason(state) {
  const Y = state.season; const regs = state.regs; const reset = regs && regs.next === Y && regs.kind === 'full';
  const notes = { entered: [], left: [], switched: [] };
  let bestP = 0, bestE = 0, bestD = 0;
  for (const e of Object.values(state.engines)) if (e.status === 'supplier') { bestP = Math.max(bestP, e.perf.power); bestE = Math.max(bestE, e.perf.energy); bestD = Math.max(bestD, e.perf.drivability); }

  // 1. makers that leave
  for (const e of Object.values(state.engines)) {
    if (e.status === 'supplier' && e.exit && e.exit < Y) {
      // out for one season, then it wants back in like every maker outside the sport
      const home = engineById[e.id].prospect ? engineById[e.id].prospect.interest : APPETITE_BACK;
      e.status = 'prospect'; e.exit = null; e.left = Y - 1; e.interest = clamp(home - S.randInt(state, 'car.eng', 0, 5), APPETITE_MIN, 98); e.readiness = 70; e.since = null; e.behind = 0;
      e.talks = { team: null, round: 0, until: `${Y + 1}-01-01`, last: null, left: Y - 1 };
      notes.left.push(e.id);
    }
  }
  // 2. makers that enter: draw the real first-season numbers
  for (const e of Object.values(state.engines)) {
    if (e.status !== 'prospect' || !e.entry || e.entry.season !== Y) continue;
    const E = engineById[e.id]; const team = e.entry.team;
    const pj = projectedPerf({ ...state, season: Y - 1 }, team, e.id, { support: e.entry.support || 0, signed: e.entry.signed || `${Y - 1}-06-01` });
    const z = clamp(S.randGauss(state, 'car.eng', 0, 0.5), -1, 1); const z2 = clamp(S.randGauss(state, 'car.eng', 0, 0.5), -1, 1);
    e.perf = { power: r1(pj.power.mid + z * pj.u), energy: r1(pj.energy.mid + (0.6 * z + 0.4 * z2) * pj.u), reliability: r1(clamp(pj.reliability.mid + z2 * pj.u * 1.4, 40, 98)), drivability: r1(clamp(pj.drivability.mid + z2 * pj.u, 50, 98)) };
    e.status = 'supplier'; e.since = Y; e.entry = null; e.cap = 0; e.behind = 0; e.exit = null; e.fresh = true;
    notes.entered.push({ id: e.id, team });
    void E;
  }
  // 3. team deals take effect
  for (const id in state.teams) {
    const t = state.teams[id]; const eg = t.engine; if (!eg) continue;
    eg.fit = null;
    if (eg.first && state.engines[eg.supplier].status === 'supplier') delete eg.first;      // the first unit now has its real numbers
    if (eg.next && eg.next.start <= Y) {
      const n = eg.next; const was = eg.supplier;
      t.engine = { supplier: n.supplier, works: !!n.works, end: n.end, fee: n.fee || 0, funding: n.funding || 0, support: n.support || 0, fit: n.fit || null, next: null };
      if (was !== n.supplier) notes.switched.push({ team: id, from: was, to: n.supplier });
      continue;
    }
    const e = state.engines[eg.supplier];
    if (e.status !== 'supplier') {
      // the maker has gone and nothing was signed: the FIA assigns a supplier
      const alt = bestAvailable(state, id, Y, eg.supplier) || 'mercedes';
      t.engine = { supplier: alt, works: false, end: Y, fee: supplyFee(alt, Y), funding: 0, support: 0, fit: { power: 1.4, rel: 3 }, next: null };
      notes.switched.push({ team: id, from: eg.supplier, to: alt, forced: true });
      if (S.isPlayer(state, id)) S.inbox(state, { from: 'FIA', cat: 'car', title: `${engineById[alt].name} assigned as power unit supplier`, body: `No deal was signed, so the FIA has obliged ${engineById[alt].name} to supply the team for ${Y}. The late installation costs some performance this season.`, link: { screen: 'engine' } });
    } else if (eg.end != null && eg.end < Y) {
      // contract ran out with nothing signed: one season rollover on the standing terms
      eg.end = Y; if (!eg.works) eg.fee = supplyFee(eg.supplier, Y);
      if (S.isPlayer(state, id)) S.inbox(state, { from: engineById[eg.supplier].maker, cat: 'car', title: `${engineById[eg.supplier].name} supply rolled over for ${Y}`, body: 'No new deal was signed, so the contract continues for one more season on the same terms.', link: { screen: 'engine' } });
    } else if (!eg.works && eg.fee) { eg.fee = Math.min(eg.fee, supplyFee(eg.supplier, Y)) || eg.fee; }
  }
  // 4. development of every unit that was already racing
  const act = Object.values(state.engines).filter(e => e.status === 'supplier');
  const meanP = act.reduce((a, e) => a + e.perf.power, 0) / Math.max(1, act.length); const meanE = act.reduce((a, e) => a + e.perf.energy, 0) / Math.max(1, act.length);
  for (const e of act) {
    if (e.fresh) { delete e.fresh; continue; }
    const E = engineById[e.id];
    e.cap = r2(clamp(0.72 * (e.cap || 0) + S.randGauss(state, 'car.eng', 0, 0.42), -1, 1));
    let sup = 0; for (const id of engineTeams(state, e.id)) { const eg = state.teams[id].engine; if (eg.works && eg.support) sup += eg.support / (10 * M) * 0.5; }
    sup = Math.min(1.5, sup);
    if (reset) {
      // new power unit rules: the order is squeezed and reshuffled
      const luck = S.randGauss(state, 'car.eng', 0, 1.8);
      e.perf.power = r2(meanP + 0.6 * (e.perf.power - meanP) + 2.2 * e.cap + luck + sup);
      e.perf.energy = r2(meanE + 0.6 * (e.perf.energy - meanE) + 2.2 * e.cap + 0.6 * luck + S.randGauss(state, 'car.eng', 0, 1.2) + sup);
      e.perf.reliability = r2(clamp(e.perf.reliability - Math.abs(S.randGauss(state, 'car.eng', 5, 2)) + sup, 45, 98));
    } else {
      e.perf.power = r2(e.perf.power + 0.8 + 0.30 * (bestP - e.perf.power) + 1.3 * e.cap + S.randGauss(state, 'car.eng', 0, 0.5) + sup);
      e.perf.energy = r2(e.perf.energy + 0.8 + 0.30 * (bestE - e.perf.energy) + 1.1 * e.cap + S.randGauss(state, 'car.eng', 0, 0.6) + sup);
      e.perf.reliability = r2(clamp(e.perf.reliability + 0.35 * (93.5 - e.perf.reliability) + 0.8 * e.cap + S.randGauss(state, 'car.eng', 0, 1.5) + sup, 45, 98.5));
    }
    e.perf.drivability = r2(clamp(e.perf.drivability + 0.3 * (91 + 2 * e.cap - e.perf.drivability) + S.randGauss(state, 'car.eng', 0, 0.8), 50, 98));
    void E;
  }
  // 4b. Honda's second unit under these rules (update 8, see HONDA_2027)
  if (Y === HONDA_2027.season) { const c = hondaCatchUp(state); if (c) notes.caught = c; }
  if (Y === HONDA_2028.season) { const c = hondaPar(state); if (c) notes.level = c; }
  // 5. track who is far behind; a struggling maker without a team of its own may pull out a season ahead
  let best = 0; for (const e of act) best = Math.max(best, puPower(e.perf));
  for (const e of act) {
    e.behind = best - puPower(e.perf) > 6 ? (e.behind || 0) + 1 : 0;
    const ownsTeam = Object.values(TIED).some(x => x.engine === e.id && x.kind === 'owner') || (e.id === 'gm');
    if (ownsTeam || e.exit || Y - (e.since || Y) < 4 || act.length <= 4) continue;
    // boards lose patience: a unit that is off the pace, a works team stuck at the back, or nobody to supply
    const worksTeam = engineTeams(state, e.id).find(id => state.teams[id].engine.works);
    const poor = worksTeam && S.constructorsPos(state, worksTeam, Y - 1) >= 8;
    const p = 0.04 + (e.behind >= 2 ? 0.12 : 0) + (poor ? 0.06 : 0) + (engineTeams(state, e.id).length === 0 ? 0.25 : 0) + (act.length >= 8 ? 0.04 : 0);
    if (S.chance(state, 'car.eng', p)) {
      e.exit = Y;
      S.log(state, `${engineById[e.id].name} to leave Formula 1 at the end of ${Y}`, 'Its teams need a new power unit supplier for next season.');
      for (const id of engineTeams(state, e.id)) {
        if (S.isPlayer(state, id)) S.inbox(state, { from: engineById[e.id].maker, cat: 'car', decision: true, title: `${engineById[e.id].name} will leave at the end of ${Y}`, body: 'The board has ended the Formula 1 programme. The team needs a new power unit deal for next season.', link: { screen: 'engine' } });
        if (state.teams[id].engine.works && commercial.endNaming) { try { commercial.endNaming(state, { teamId: id, brand: engineById[e.id].brand, source: 'engine' }); } catch (err) { /* optional */ } }
      }
    }
  }
  // 6. the mood of makers outside F1 drifts; new power unit rules pull them in
  for (const e of Object.values(state.engines)) {
    if (e.status !== 'prospect' || e.entry) continue;
    const E = engineById[e.id]; if (E.prospect && E.prospect.committed) continue;
    const pull = regs && regs.kind === 'full' && regs.next - Y >= 1 && regs.next - Y <= 2 ? 3 : 0;
    const home = (E.prospect ? E.prospect.interest : APPETITE_BACK);
    // appetite moves a little from year to year and stays high: a maker outside the sport does not go cold on it
    e.interest = Math.round(clamp((e.interest || home) + 0.3 * (home - (e.interest || home)) + pull + S.randGauss(state, 'car.eng', 0, 2), APPETITE_MIN, 98));
    e.readiness = Math.round(clamp((e.readiness || 40) + S.randGauss(state, 'car.eng', 0.5, 3), 15, 90));
  }
  // 7. programmes with a fixed date, and the odd maker that joins a rival
  scheduleProgrammes(state, notes);
  maybeRivalEntry(state);
  return notes;
}

// Next season's power units as they are expected today (update 13, for the outlook on next year's car): the same steps as
// engineNewSeason with every random draw at its mean, on a copy. Nothing in `state` changes and no random number is drawn.
// -> { engines: { [id]: { status, perf } }, supplier: { [teamId]: engineId } }
export function engineOutlook(state) {
  const Y = state.season + 1; const regs = state.regs; const reset = !!(regs && regs.next === Y && regs.kind === 'full');
  const engines = {}; for (const id in state.engines) { const e = state.engines[id]; engines[id] = { id, status: e.status, cap: e.cap || 0, caught: e.caught, par: e.par, perf: { ...e.perf } }; }
  let bestP = 0, bestE = 0;
  for (const e of Object.values(state.engines)) if (e.status === 'supplier') { bestP = Math.max(bestP, e.perf.power); bestE = Math.max(bestE, e.perf.energy); }
  const fresh = {};
  for (const e of Object.values(state.engines)) {
    if (e.status === 'supplier' && e.exit && e.exit < Y) engines[e.id].status = 'prospect';
    if (e.status === 'prospect' && e.entry && e.entry.season === Y) {
      const pj = projectedPerf(state, e.entry.team, e.id, { support: e.entry.support || 0, signed: e.entry.signed || `${Y - 1}-06-01` });
      engines[e.id].perf = { power: pj.power.mid, energy: pj.energy.mid, reliability: pj.reliability.mid, drivability: pj.drivability.mid }; engines[e.id].status = 'supplier'; fresh[e.id] = true;
    }
  }
  const act = Object.values(engines).filter(e => e.status === 'supplier' && !fresh[e.id]);
  const meanP = act.reduce((a, e) => a + e.perf.power, 0) / Math.max(1, act.length); const meanE = act.reduce((a, e) => a + e.perf.energy, 0) / Math.max(1, act.length);
  for (const e of act) {
    const cap = 0.72 * e.cap; let sup = 0;
    for (const id of engineTeams(state, e.id)) { const eg = state.teams[id].engine; if (eg.works && eg.support) sup += eg.support / (10 * M) * 0.5; }
    sup = Math.min(1.5, sup);
    if (reset) {
      e.perf.power = meanP + 0.6 * (e.perf.power - meanP) + 2.2 * cap + sup; e.perf.energy = meanE + 0.6 * (e.perf.energy - meanE) + 2.2 * cap + sup;
      e.perf.reliability = clamp(e.perf.reliability - 5 + sup, 45, 98);
    } else {
      e.perf.power = e.perf.power + 0.8 + 0.30 * (bestP - e.perf.power) + 1.3 * cap + sup; e.perf.energy = e.perf.energy + 0.8 + 0.30 * (bestE - e.perf.energy) + 1.1 * cap + sup;
      e.perf.reliability = clamp(e.perf.reliability + 0.35 * (93.5 - e.perf.reliability) + 0.8 * cap + sup, 45, 98.5);
    }
    e.perf.drivability = clamp(e.perf.drivability + 0.3 * (91 + 2 * cap - e.perf.drivability), 50, 98);
  }
  const h = engines[HONDA_2027.engine];
  if (h && h.status === 'supplier') {
    const to = Y === HONDA_2027.season && !h.caught ? hondaTarget({ engines }) : Y === HONDA_2028.season && !h.par ? hondaParTarget({ engines }) : null;
    if (to) h.perf = { ...h.perf, ...to };
  }
  const supplier = {};
  for (const id in state.teams) {
    const eg = state.teams[id].engine; if (!eg) continue;
    const want = eg.next && eg.next.start <= Y ? eg.next.supplier : eg.supplier;
    supplier[id] = engines[want] && engines[want].status === 'supplier' ? want : (bestAvailable(state, id, Y, want) || eg.supplier);
  }
  return { engines, supplier };
}

// General Motors: Cadillac's own unit races from gmSeason(). It is confirmed at the start of the season before (or, in a career that
// is already past that day, at the start of the next season): the customer supply ends with this season and the works unit follows.
function scheduleProgrammes(state) {
  const G = engineById.gm; const e = state.engines.gm; const Y = state.season;
  if (!G || !G.programme || !e || e.status !== 'prospect' || e.entry) return false;
  const team = G.programme.team; const t = state.teams[team]; if (!t || !t.engine) return false;
  if (Y + 1 < gmSeason()) return false;
  if (t.engine.next) return false;
  const was = engineById[t.engine.supplier] ? engineById[t.engine.supplier].name : 'customer';
  t.engine.next = { supplier: 'gm', works: true, start: Y + 1, end: null, fee: 0, funding: 0, naming: 0, support: 0, fit: null, signed: state.date };
  if (t.engine.end == null || t.engine.end > Y) t.engine.end = Y;
  e.entry = { season: Y + 1, team, signed: `${Y - 2}-01-01`, support: 20 * M };
  if (S.isPlayer(state, team)) S.log(state, `Cadillac confirms its own General Motors power unit for ${Y + 1}`);
  if (S.isPlayer(state, team)) S.inbox(state, { from: G.maker, cat: 'car', title: `The Cadillac power unit races in ${Y + 1}`, body: `The ${was} supply ends with this season. From next year the team runs its own General Motors power unit as a works team.`, link: { screen: 'engine' } });
  else S.inbox(state, { from: 'Paddock', cat: 'car', title: `Cadillac will race its own power unit in ${Y + 1}`, body: `General Motors has confirmed that its first Formula 1 power unit, built in North Carolina, goes into the Cadillac cars in ${Y + 1}. The ${was} supply ends with this season. A first unit usually starts some way behind the established makers.`, link: { screen: 'engine' } });
  return true;
}
// On load of a career made before update 14 (once, no random number is drawn).
//   season before gmSeason() - 1: nothing, the unit is confirmed at the start of that season as in a new career.
//   a season with a race already run, or the season before the first one: confirmed today for next season.
//   gmSeason() or later with no race run yet this year: the unit is in the car from the first race, at its projected numbers.
function gmOnLoad(state) {
  const G = engineById.gm; const e = state.engines.gm; const Y = state.season;
  if (!G || !G.programme || !e || e.status !== 'prospect' || e.entry) return false;
  const team = G.programme.team; const t = state.teams[team]; if (!t || !t.engine || t.engine.next) return false;
  if (Y + 1 < gmSeason()) return false;
  const raced = (state.round || 0) > 0 || ((state.results && state.results[Y]) || []).some(r => r && r.sessions && r.sessions.race);
  if (Y < gmSeason() || raced) return scheduleProgrammes(state);
  const was = engineById[t.engine.supplier] ? engineById[t.engine.supplier].name : 'customer';
  const pj = projectedPerf({ ...state, season: Y - 1 }, team, 'gm', { support: 20 * M, signed: `${Y - 3}-01-01` });
  e.perf = { power: pj.power.mid, energy: pj.energy.mid, reliability: r1(clamp(pj.reliability.mid, 40, 98)), drivability: r1(clamp(pj.drivability.mid, 50, 98)) };
  e.status = 'supplier'; e.since = Y; e.entry = null; e.cap = 0; e.behind = 0; e.exit = null;
  t.engine = { supplier: 'gm', works: true, end: null, fee: 0, funding: 0, support: 0, fit: null, next: null };
  if (S.isPlayer(state, team)) S.inbox(state, { from: G.maker, cat: 'car', title: `The Cadillac power unit races in ${Y}`, body: `The ${was} supply has ended. The team runs its own General Motors power unit as a works team from the first race.`, link: { screen: 'engine' } });
  else S.inbox(state, { from: 'Paddock', cat: 'car', title: `Cadillac races its own power unit in ${Y}`, body: `General Motors' first Formula 1 power unit, built in North Carolina, is in the Cadillac cars from the first race. The ${was} supply has ended. A first unit usually starts some way behind the established makers.`, link: { screen: 'engine' } });
  return true;
}

// A maker outside F1 signs with a rival team for the season after this one.
function maybeRivalEntry(state) {
  const Y = state.season; const regs = state.regs || {};
  if (Object.values(state.engines).some(e => e.entry && e.id !== 'gm')) return;
  if (Object.values(state.engines).filter(e => e.status === 'supplier' && !e.exit).length >= 8) return;      // the grid cannot feed more makers
  const p = regs.kind === 'full' && regs.next === Y + 1 ? 0.4 : 0.07;
  if (!S.chance(state, 'car.eng', p)) return;
  const pros = ENGINES.filter(E => { const e = state.engines[E.id]; return wantsIn(state, E) && e.status === 'prospect' && !e.entry && (e.interest || 0) >= 30 && !(e.talks && e.talks.team === state.teamId && (e.talks.round > 0 || (e.talks.fails === 1 && S.daysBetween(e.talks.failedOn || state.date, state.date) <= 60))) && !(e.talks && e.talks.until && S.daysBetween(state.date, e.talks.until) > 0 && e.talks.team == null); });
  if (!pros.length) return;
  const E = S.pickWeighted(state, 'car.eng', pros, x => state.engines[x.id].interest * (state.engines[x.id].readiness + 30));
  if (!E) return;
  // a founded team that has not finished a season is nobody's works partner yet (update 12)
  const unraced = (id) => { const c = state.teams[id].car; return !!(c && c.entry && c.entry.season >= Y); };
  const teams = Object.keys(state.teams).filter(id => !S.isPlayer(state, id) && !TIED[id] && !unraced(id) && !state.teams[id].engine.works && !state.teams[id].engine.next && !otherMakerInName(state, id, E));
  if (!teams.length) return;
  const P = pro(state, E);
  const team = S.pickWeighted(state, 'car.eng', teams, id => (P.partner === id || related(state, id, E) ? 6 : 1) * (0.4 + S.prestige(state, id) / 100));
  if (!team) return;
  const base = roundM(P.worksFunding * costK(state) * ENTRY_WORKS_SHARE); const naming = roundM(base * NAMING_SHARE);
  state.teams[team].engine.next = { supplier: E.id, works: true, start: Y + 1, end: Y + 5, fee: 0, funding: base - naming, naming, namingKind: 'title', support: 0, fit: null, signed: state.date };
  state.engines[E.id].entry = { season: Y + 1, team, signed: state.date, support: 0 };
  if (commercial.offerNaming) { try { commercial.offerNaming(state, { teamId: team, brand: E.brand, source: 'engine', value: naming, years: 5, start: Y + 1 }); } catch (err) { /* optional */ } }
  S.log(state, `${E.name} to enter Formula 1 in ${Y + 1} as works partner of ${teamName(state, team)}`);
}

// ---------- screen view ----------
export function engineMarket(state, teamId) {
  const me = engineOf(state, teamId); const list = engineList(state); const eg = state.teams[teamId].engine;
  const suppliers = list.filter(x => x.status === 'supplier').map(x => ({ ...x, quote: supplyQuote(state, teamId, x.id, 3), mine: x.id === me.id }))
    .sort((a, b) => b.rating - a.rating);
  const prospects = list.filter(x => x.status === 'prospect').map(x => {
    const E = engineById[x.id]; const v = pro(state, E) ? pitchView(state, teamId, x.id) : null;
    return { ...x, pitch: v, indicative: v ? v.indicative : 0 };
  }).sort((a, b) => (b.pitch ? b.pitch.baseScore : 0) - (a.pitch ? a.pitch.baseScore : 0));
  return { me, contract: { from: eg.from && eg.from > state.season ? eg.from : null, end: eg.end, fee: eg.fee, works: eg.works, funding: eg.funding, support: eg.support, breakFee: breakFee(state, teamId), expiring: eg.end != null && eg.end <= state.season && !eg.next },
    next: eg.next ? { ...eg.next, name: engineById[eg.next.supplier].name, projected: state.engines[eg.next.supplier].status === 'prospect' ? projectedPerf(state, teamId, eg.next.supplier, { support: eg.next.support, signed: eg.next.signed }) : null } : null,
    suppliers, prospects, tie: tieOf(state, teamId), regs: state.regs, nextSeason: state.season + 1, late: integrationPenalty(state), priceCap: supplyPriceCap(state.season + 1) };
}
export { TEAM_PROFILE };
