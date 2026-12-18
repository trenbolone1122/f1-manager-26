// Profiles read the same classifications, championship table and driver records used by the season.
import { S, juniorById } from './base.js';
import { D } from './drivers.js';
import { TIES, tieOf } from './ties.js';

export function driverRecord(state, id) {
  const d = D(state, id);
  if (!d) return null;
  const s = state.standings?.drivers?.[id] || {}, races = [];
  for (const round of state.results?.[state.season] || []) {
    const race = round.sessions?.race;
    const row = race?.classification?.find((x) => x.driverId === id);
    if (!row) continue;
    const track = state.calendar?.find((c) => c.round === round.round);
    races.push({ round: round.round, name: track?.name || round.id, team: row.teamId, position: row.pos,
      grid: row.grid, status: row.status || 'FIN', points: row.points || 0, fastest: race.fastestLap?.driverId === id });
  }
  const starts = races.length ? races.filter((r) => r.status !== 'DNS').length : s.starts || 0;
  const current = {
    position: starts || s.points ? S.driversPos(state, id) : null, starts, wins: s.wins || 0, podiums: s.podiums || 0,
    poles: s.poles || 0, points: s.points || 0, best: s.best || null,
    dnfs: races.length ? races.filter((r) => r.status === 'DNF').length : s.dnfs || 0,
    fastest: races.filter((r) => r.fastest).length,
  };
  const history = (state.history || []).filter((h) => h.season < state.season).flatMap((h) => {
    const row = h.table?.drivers?.find((r) => r.id === id);
    return row ? [{ season: h.season, position: row.pos, wins: row.wins, points: row.points }] : [];
  }).reverse();
  return { career: { ...d.stats }, current, races: races.reverse(), history };
}

// A team record is not automatically a live claim. Only current agreements and the live
// ties store can be labelled current; previous links keep only dates actually on file.
export function driverAffiliations(state, id) {
  const d = D(state, id);
  if (!d) return [];
  const rows = [], tie = tieOf(state, id), junior = juniorById[id];
  const add = (team, kind, current, since = null, until = null) => {
    if (!team || !state.teams[team]) return;
    if (kind === 'maker') kind = 'manufacturer';
    const academy = (k) => k === 'academy' || k === 'graduate';
    const old = rows.find((r) => r.team === team && (r.kind === kind || (academy(r.kind) && academy(kind))));
    if (old) {
      if (!old.since && since && (current === old.current || !until)) old.since = since;
      if (!old.current && until && (!old.until || until > old.until)) old.until = until;
      return;
    }
    rows.push({ team, kind, since, until, current });
  };
  if (d.role === 'academy' || (d.role === 'reserve' && d.acad)) add(d.team, 'academy', true);
  if (d.role === 'reserve') add(d.team, 'reserve', true);
  if (tie && d.role !== 'retired' && !(tie.sold && !d.next) && !(tie.at === 'home' && !d.team)) add(tie.team, tie.kind, true, tie.since);
  for (const row of d.programmes || []) add(row.team, row.kind, false, row.since, row.until);
  if (!d.gen) {
    for (const r of TIES) if (r.driver === id) add(r.team, r.kind, false, r.since, r.until);
    if (junior?.academy) add(junior.academy, 'academy', false);
    if (junior?.reserve) add(junior.reserve, 'reserve', false);
  }
  return rows;
}
