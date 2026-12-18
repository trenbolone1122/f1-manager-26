// Car department: facilities. Catalogue from js/data/paddock.js, upgrade and refurbish projects, condition, effects.
// Pure logic, Node safe. Owner: fm_car_dept.
import { FACILITIES, facilityById, TEAM_PROFILE } from '../../data/paddock.js';
import { teamById } from '../../data/season.js';
import * as S from '../services.js';
import { clamp, hash01, r1 } from './model.js';

export const MAX_LEVEL = 5;
const DECAY_PER_DAY = 0.022;          // about 8 points of condition a year
const WORN = 70;                      // below this a facility starts to lose effect
export const costK = (state) => S.costCap(state.season) / S.costCap(2026);   // prices move with the cost cap

const levelRow = (id, level) => { const f = facilityById[id]; return f ? f.levels[clamp(level, 1, f.levels.length) - 1] : null; };

// A founded team (update 12) starts as a new operation: a leased base fitted out for its first season. Every building is new
// (condition 100) and small. One level below the smallest real operation (Haas) where Haas buys in more than a new team can:
// wind tunnel time. No junior programme to speak of yet.
export const NEW_OPERATION = { factory: 2, design: 2, windTunnel: 2, simulator: 2, dyno: 2, pitCrew: 2, academy: 1, hospitality: 2 };
export function entryFacilities() {
  const out = {};
  for (const f of FACILITIES) out[f.id] = { level: clamp(NEW_OPERATION[f.id] || 2, 1, MAX_LEVEL), condition: 100, project: null };
  return out;
}

export function initFacilities(state, teamId) {
  if (!TEAM_PROFILE[teamId] && teamById[teamId] && teamById[teamId].custom) return entryFacilities();
  const prof = TEAM_PROFILE[teamId]; const out = {};
  for (const f of FACILITIES) {
    const lv = clamp((prof && prof.facilities && prof.facilities[f.id] && prof.facilities[f.id].level) || 3, 1, MAX_LEVEL);
    out[f.id] = { level: lv, condition: Math.round(80 + hash01(teamId + ':cond:' + f.id) * 16), project: null };
  }
  return out;
}

export function facilityLevel(state, teamId, facilityId) {
  const t = state.teams[teamId]; const f = t && t.facilities && t.facilities[facilityId];
  return f ? f.level : 0;
}

// Level after wear: a tired facility works like one that is up to a level lower.
function effectiveLevel(f) {
  const worn = f.condition >= WORN ? 0 : clamp((WORN - f.condition) / 50, 0, 1);
  return Math.max(1, f.level - worn);
}
function multAt(def, key, lvl) {
  const lo = Math.floor(lvl), hi = Math.min(def.levels.length, lo + 1), k = lvl - lo;
  const a = def.levels[lo - 1].mult[key], b = def.levels[hi - 1].mult[key];
  return a + (b - a) * k;
}

// Multiplier around 1 for an effect key: the product over every facility that drives it.
export function facilityEffect(state, teamId, key) {
  const t = state.teams[teamId]; if (!t || !t.facilities) return 1;
  let m = 1;
  for (const def of FACILITIES) {
    if (!def.effects.includes(key)) continue;
    const f = t.facilities[def.id]; if (!f) continue;
    m *= multAt(def, key, effectiveLevel(f));
  }
  return m;
}

// What an upgrade or refurbishment would cost right now.
export function facilityQuote(state, teamId, facilityId, kind = 'upgrade') {
  const t = state.teams[teamId]; const f = t.facilities[facilityId]; const def = facilityById[facilityId];
  if (!f || !def) return { ok: false, reason: 'Unknown facility.' };
  const k = costK(state);
  if (kind === 'refurbish') {
    const row = levelRow(facilityId, f.level); const wear = (100 - f.condition) / 100;
    const cost = Math.round(row.cost * k * 0.45 * wear / 1e5) * 1e5; const days = Math.max(10, Math.round(row.days * 0.3 * wear + 8));
    const capped = Math.round(cost * (def.capShare || 0));
    const q = { kind, facility: facilityId, cost, capped, days, toLevel: f.level, ok: true, reason: null };
    if (f.project) { q.ok = false; q.reason = 'Work is already under way here.'; }
    else if (f.condition >= 95) { q.ok = false; q.reason = 'In good condition. Nothing to refurbish yet.'; }
    return check(state, teamId, q);
  }
  if (f.level >= MAX_LEVEL) return { kind, facility: facilityId, ok: false, reason: 'Already at the top level.', cost: 0, capped: 0, days: 0, toLevel: f.level };
  const row = levelRow(facilityId, f.level + 1);
  const cost = Math.round(row.cost * k / 1e5) * 1e5; const capped = Math.round(cost * (def.capShare || 0));
  const q = { kind, facility: facilityId, cost, capped, days: row.days, toLevel: f.level + 1, ok: true, reason: null, upkeep: Math.round(row.upkeep * k) };
  if (f.project) { q.ok = false; q.reason = 'Work is already under way here.'; }
  return check(state, teamId, q);
}
function check(state, teamId, q) {
  if (!q.ok) return q;
  if (q.capped > S.capRoom(state, teamId)) { q.ok = false; q.reason = `Not enough room under the cost cap (${S.fmtMoney(q.capped)} of this counts).`; }
  else if (!S.canAfford(state, teamId, q.cost)) { q.ok = false; q.reason = `Not enough cash (${S.fmtMoney(q.cost)} needed).`; }
  return q;
}

export function startFacilityProject(state, teamId, facilityId, kind = 'upgrade') {
  const q = facilityQuote(state, teamId, facilityId, kind);
  if (!q.ok) return { ok: false, reason: q.reason };
  const def = facilityById[facilityId]; const f = state.teams[teamId].facilities[facilityId];
  const label = kind === 'upgrade' ? `${def.name} to level ${q.toLevel}` : `${def.name} refurbishment`;
  if (q.capped) S.charge(state, teamId, q.capped, { cat: 'facilities', label: label + ' (equipment)', capped: true, force: true });
  S.charge(state, teamId, q.cost - q.capped, { cat: 'facilities', label, capped: false, force: true });
  f.project = { kind, toLevel: q.toLevel, cost: q.cost, days: q.days, left: q.days, start: state.date };
  return { ok: true, project: f.project };
}

export function cancelFacilityProject(state, teamId, facilityId) {
  const f = state.teams[teamId].facilities[facilityId]; if (!f || !f.project) return { ok: false, reason: 'Nothing to cancel.' };
  const def = facilityById[facilityId]; const p = f.project;
  const back = Math.round(p.cost * 0.6 * (p.left / p.days) / 1e4) * 1e4;   // contractors keep 40 percent of the unbuilt share
  const capBack = Math.round(back * (def.capShare || 0));
  if (capBack) S.refund(state, teamId, capBack, { cat: 'facilities', label: `${def.name} work cancelled (equipment)`, capped: true });
  if (back - capBack) S.refund(state, teamId, back - capBack, { cat: 'facilities', label: `${def.name} work cancelled`, capped: false });
  f.project = null;
  return { ok: true, refund: back };
}

// One day: wear, and progress on building work.
export function facilitiesDay(state, teamId) {
  const t = state.teams[teamId]; if (!t.facilities) return;
  for (const id in t.facilities) {
    const f = t.facilities[id];
    f.condition = Math.max(20, r1(f.condition - DECAY_PER_DAY * (1 + 0.08 * (f.level - 3))));
    const p = f.project; if (!p) continue;
    p.left -= 1;
    if (p.left > 0) continue;
    const def = facilityById[id];
    const was = f.level;
    if (p.kind === 'upgrade') f.level = Math.min(MAX_LEVEL, p.toLevel);
    f.condition = 100; f.project = null;
    if (S.isPlayer(state, teamId)) {
      S.inbox(state, { from: 'Operations', cat: 'car', title: p.kind === 'upgrade' ? `${def.name} now at level ${f.level}` : `${def.name} refurbished`,
        body: p.kind === 'upgrade' ? `The work is finished and the new ${def.name.toLowerCase()} is in use. ${effectLine(state, teamId, id, was)}` : `The ${def.name.toLowerCase()} is back to full condition.`,
        link: { screen: 'facilities', params: { id } } });
    } else if (p.kind === 'upgrade' && f.level >= 4) {
      S.log(state, `${teamLabel(state, teamId)} opens an upgraded ${def.name.toLowerCase()}`);
    }
  }
}
// Start of a season: the state of the art moves on. Now and then a facility that was not being rebuilt is worth one level less.
const OBSOLETE = [0, 0, 0.04, 0.06, 0.08, 0.10];
export function facilitiesNewSeason(state) {
  for (const teamId in state.teams) {
    const t = state.teams[teamId]; if (!t.facilities) continue;
    for (const id in t.facilities) {
      const f = t.facilities[id]; if (f.project && f.project.kind === 'upgrade') continue;
      if (f.level < 2 || !S.chance(state, 'car.fac', OBSOLETE[f.level] || 0)) continue;
      f.level -= 1;
      if (S.isPlayer(state, teamId)) {
        const def = facilityById[id];
        S.inbox(state, { from: 'Operations', cat: 'car', title: `${def.name} has fallen behind`, link: { screen: 'facilities', params: { id } },
          body: `Rivals have newer equipment and ours no longer counts as level ${f.level + 1}. It is now rated level ${f.level}. ${effectLine(state, teamId, id)}` });
      }
    }
  }
}
const teamLabel = (state, teamId) => state.teams[teamId].short || state.teams[teamId].name || teamId;

export const EFFECT_LABEL = {
  designSpeed: 'Design speed', buildSpeed: 'Build speed', aeroGain: 'Aero gain per project', correlation: 'Track correlation', pitStop: 'Pit stops',
  setup: 'Car set-up', driverDev: 'Driver development', scouting: 'Scouting accuracy', sponsorAppeal: 'Partner appeal', reliability: 'Reliability work',
};
// "Aero gain per project from -3% to 0%": what the new level changes, against the level before.
function effectLine(state, teamId, id, was = null) {
  const def = facilityById[id]; const f = state.teams[teamId].facilities[id]; const row = levelRow(id, f.level);
  const old = was != null && was !== f.level ? levelRow(id, was) : null;
  return def.effects.map(k => `${EFFECT_LABEL[k] || k} ${old ? `from ${pct(old.mult[k])} to ` : ''}${pct(row.mult[k])}`).join(', ') + '.';
}
export const pct = (m) => { const v = Math.round((m - 1) * 100); return `${v > 0 ? '+' : ''}${v}%`; };

// View for the screen: one row per facility with everything a card needs.
export function facilityList(state, teamId) {
  const t = state.teams[teamId]; const prof = TEAM_PROFILE[teamId];
  return FACILITIES.map(def => {
    const f = t.facilities[def.id]; const row = levelRow(def.id, f.level); const next = f.level < MAX_LEVEL ? levelRow(def.id, f.level + 1) : null;
    const eff = effectiveLevel(f);
    let rank = 1; let best = 0; let sum = 0, n = 0;
    for (const id in state.teams) { const o = state.teams[id].facilities && state.teams[id].facilities[def.id]; if (!o) continue; if (o.level > f.level) rank++; best = Math.max(best, o.level); sum += o.level; n++; }
    return {
      id: def.id, name: def.name, blurb: def.blurb, level: f.level, maxLevel: MAX_LEVEL, condition: Math.round(f.condition), worn: f.condition < WORN,
      effects: def.effects.map(k => ({ key: k, label: EFFECT_LABEL[k] || k, now: multAt(def, k, eff), atLevel: row.mult[k], next: next ? next.mult[k] : null })),
      basis: f.level === ((prof && prof.facilities[def.id] && prof.facilities[def.id].level) || -1) ? prof.facilities[def.id].basis : null,
      project: f.project ? { ...f.project, done: S.addDays(state.date, f.project.left), progress: 1 - f.project.left / f.project.days } : null,
      upgrade: facilityQuote(state, teamId, def.id, 'upgrade'), refurbish: facilityQuote(state, teamId, def.id, 'refurbish'),
      rank, gridBest: best, gridAvg: n ? sum / n : f.level, image: `./assets/img/facilities/${def.id}.jpg`, capShare: def.capShare || 0,
    };
  });
}

// Rival teams: once a month, put spare cash into the weakest important facility; refurbish what is worn.
const AI_PRIORITY = { windTunnel: 1.3, design: 1.25, factory: 1.1, simulator: 1.0, dyno: 0.9, pitCrew: 0.8, academy: 0.5, hospitality: 0.6 };
export function facilitiesAI(state, teamId) {
  const t = state.teams[teamId]; if (!t.facilities) return;
  const busy = Object.values(t.facilities).filter(f => f.project).length;
  for (const id in t.facilities) {
    const f = t.facilities[id];
    if (!f.project && f.condition < 62) { const q = facilityQuote(state, teamId, id, 'refurbish'); if (q.ok && S.cash(state, teamId) > q.cost + 5e6) startFacilityProject(state, teamId, id, 'refurbish'); }
  }
  if (busy >= 1) return;
  if (!S.chance(state, 'car.fac', 0.22)) return;
  const cashNow = S.cash(state, teamId);
  const options = FACILITIES.map(def => ({ def, f: t.facilities[def.id], q: facilityQuote(state, teamId, def.id, 'upgrade') }))
    .filter(o => o.q.ok && !o.f.project && cashNow > o.q.cost * 1.5 + 15e6);
  if (!options.length) return;
  const o = S.pickWeighted(state, 'car.fac', options, x => (AI_PRIORITY[x.def.id] || 0.6) * Math.pow(MAX_LEVEL + 1 - x.f.level, 2));
  if (o) startFacilityProject(state, teamId, o.def.id, 'upgrade');
}
