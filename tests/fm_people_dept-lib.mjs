// Shared helpers for the people department tests (fm_people_dept): structural invariants and a headless career loop.
import * as G from '../js/mgr/game.js';
import * as P from '../js/mgr/people.js';
import * as carMod from '../js/mgr/car.js';
import * as commercialMod from '../js/mgr/commercial.js';

export function invariants(state, where, problem) {
  const seen = new Map();
  const put = (id, what) => { if (seen.has(id)) problem(`${where}: ${id} is ${seen.get(id)} and ${what}`); seen.set(id, what); };
  for (const [tid, t] of Object.entries(state.teams)) {
    if (!Array.isArray(t.drivers) || t.drivers.length !== 2 || !t.drivers[0] || !t.drivers[1] || t.drivers[0] === t.drivers[1]) problem(`${where}: ${tid} drivers ${JSON.stringify(t.drivers)}`);
    for (const id of t.drivers) {
      if (!id) continue; put(id, `race ${tid}`); const d = state.drivers[id];
      if (!d || d.role !== 'race' || d.team !== tid || !d.contract || d.contract.team !== tid) problem(`${where}: ${tid} race driver ${id} inconsistent ${d && d.role} ${d && d.team}`);
      if (d && !d.sl) problem(`${where}: ${id} races without a super licence`);
      if (d && (d.num == null || !d.code)) problem(`${where}: ${id} has no number or code`);
    }
    if (t.reserve) { put(t.reserve, `reserve ${tid}`); const d = state.drivers[t.reserve]; if (!d || d.role !== 'reserve' || d.team !== tid) problem(`${where}: ${tid} reserve ${t.reserve} inconsistent`); }
    for (const id of t.academy || []) { put(id, `academy ${tid}`); const d = state.drivers[id]; if (!d || d.role !== 'academy' || d.team !== tid) problem(`${where}: ${tid} academy ${id} inconsistent`); }
    const s = t.staff, ai = tid !== state.teamId;
    // Update 15: a chief executive is optional (ceo), and the player's team has a principal exactly when his post is 'ceo'
    for (const [role, id] of [['td', s.td], ['aero', s.aero], ['re0', s.re[0]], ['re1', s.re[1]], ['sd', s.sd], ['tp', s.tp], ...('ceo' in s ? [['ceo', s.ceo]] : [])]) {
      if (!id) { if (ai || role === 'ceo') problem(`${where}: ${tid} has no ${role}`); continue; }
      put('staff:' + id, `${role} ${tid}`); const p = state.staff[id]; if (!p || p.team !== tid || p.st !== 'active') problem(`${where}: ${tid} ${role} ${id} inconsistent`);
      if (p && (role === 'tp' || role === 'ceo') && p.role !== role) problem(`${where}: ${tid} ${role} ${id} has the role ${p.role}`);
    }
    if (!ai && s.ceo) problem(`${where}: the player's team has a chief executive other than the player`);
    if (!ai && !!s.tp !== ((state.manager.post || 'both') === 'ceo')) problem(`${where}: the player's post is ${state.manager.post || 'both'} but the principal of his team is ${s.tp || 'nobody'}`);
  }
  const nums = new Map(), codes = new Map();
  for (const d of Object.values(state.drivers)) {
    if (d.role === 'race') {
      if (nums.has(d.num)) problem(`${where}: number ${d.num} used by ${nums.get(d.num)} and ${d.id}`); nums.set(d.num, d.id);
      if (codes.has(d.code)) problem(`${where}: code ${d.code} used by ${codes.get(d.code)} and ${d.id}`); codes.set(d.code, d.id);
    }
    if ((d.role === 'race' || d.role === 'reserve' || d.role === 'academy') && !seen.has(d.id)) problem(`${where}: ${d.id} says ${d.role} at ${d.team} but the team does not list him`);
    if (d.role === 'free' && (d.team || d.contract)) problem(`${where}: free agent ${d.id} has a team or contract`);
    if (d.role !== 'retired') for (const k of ['overall', 'pace', 'racecraft', 'consistency', 'tyre', 'wet']) if (!Number.isFinite(d.rating[k]) || d.rating[k] < 20 || d.rating[k] > 99.5) problem(`${where}: ${d.id} rating.${k} is ${d.rating[k]}`);
    if (d.gen && P.juniorById && P.juniorById[d.id]) problem(`${where}: generated driver ${d.id} shares an id with a real one`);
  }
  for (const p of Object.values(state.staff)) if (p.st === 'active' && !seen.has('staff:' + p.id)) problem(`${where}: staff ${p.id} active at ${p.team} but not in a slot`);
  // career totals: the real figures at the end of 2025 plus what game.js recorded in this career (the Hall of fame adds up the same way)
  const rec = (state.records && state.records.drivers) || {};
  for (const d of Object.values(state.drivers)) {
    const b = P.careerBase(d.id), r = rec[d.id] || {};
    for (const [k, rk] of [['titles', 't'], ['wins', 'w'], ['podiums', 'p'], ['poles', 'pl'], ['starts', 's']]) {
      if ((d.stats[k] || 0) !== b[k] + (r[rk] || 0)) problem(`${where}: ${d.id} ${k} ${d.stats[k]} but the end of 2025 figure ${b[k]} plus this career ${r[rk] || 0} is ${b[k] + (r[rk] || 0)}`);
    }
  }
}

// Plays `seasons` full seasons. onGrid(state, info) is called at new game and after every rollover.
export function runCareer({ team = 'haas', seasons = 3, seed = 26, bg = 'racer', handsOff = false, onGrid = null, onSeasonEnd = null } = {}) {
  const state = G.newGame({ manager: { name: 'Headless Run', cc: 'gb', background: bg }, teamId: team, seed });
  const problems = [], first = state.season;
  const problem = (m) => { problems.push(`${state.season} ${state.date}: ${m}`); };
  const manage = () => { if (handsOff) return; for (const m of [carMod, P, commercialMod]) if (typeof m.autoManage === 'function') m.autoManage(state); };
  const check = (where) => invariants(state, where, problem);
  const grids = [];
  let prev = Object.fromEntries(Object.entries(state.teams).map(([id, t]) => [id, t.drivers.slice()]));
  const grid = () => {
    const g = { season: state.season, teams: {}, changes: 0, ages: [], overall: [] };
    for (const [id, t] of Object.entries(state.teams)) {
      g.teams[id] = { drivers: t.drivers.slice(), reserve: t.reserve, academy: (t.academy || []).slice(), fresh: t.drivers.filter((d) => !prev[id].includes(d)) };
      g.changes += g.teams[id].fresh.length;
      for (const d of t.drivers) { const x = state.drivers[d]; g.ages.push(P.age(state, x)); g.overall.push(x.rating.overall); }
    }
    prev = Object.fromEntries(Object.entries(state.teams).map(([id, t]) => [id, t.drivers.slice()]));
    grids.push(g); if (onGrid) onGrid(state, g);
  };
  check('new game'); grid();
  let guard = 0, since = 0;
  try {
    manage();
    for (;;) {
      if (guard++ > 400 * seasons + 2000) { problem('stuck'); break; }
      const r = G.advance(state, { maxDays: 7 }); since += r.days || 0;
      if (since >= 7 || r.stop) { manage(); since = 0; }
      if (!r.stop) continue;
      for (const m of state.inbox) m.read = true;
      if (r.stop === 'decision') { if (r.dismissed) { const o = G.jobOffers(state); if (!o.length) { problem('dismissed, no offers'); break; } G.acceptOffer(state, o[0].teamId); check('team change'); } continue; }
      if (r.stop === 'weekend') { const w = G.weekend(state); for (const s of w.sessions) if (s.status !== 'done') G.simSession(state, s.id, { engine: 'fast' }); G.finishWeekend(state); if (state.round % 4 === 0) check(`round ${state.round}`); continue; }
      if (r.stop === 'seasonEnd') { G.endSeason(state); check('season end'); if (onSeasonEnd) onSeasonEnd(state); if (state.season >= first + seasons - 1) break; continue; }
      if (r.stop === 'newSeason') { G.startNextSeason(state); check('rollover'); manage(); check('new season'); grid(); continue; }
    }
  } catch (e) { problems.push(`crash in ${state.season} on ${state.date}: ${e && e.stack}`); }
  return { state, grids, problems, bytes: G.serialize(state).length };
}
