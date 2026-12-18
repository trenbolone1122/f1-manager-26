// fm_car_dept: shared headless career driver for the balance tests. Plays seasons with every department's routine decisions.
import * as G from '../js/mgr/game.js';
import * as S from '../js/mgr/services.js';
import * as C from '../js/mgr/car.js';
import * as P from '../js/mgr/people.js';
import * as K from '../js/mgr/commercial.js';

// `from` is a loaded career (G.deserialize) to play on instead of a new one; `carPolicy(state)` runs before the routine car decisions.
export function career({ teamId = 'haas', seasons = 3, seed = 26, engine = 'fast', handsOff = false, onSeason = null, onWeek = null, bg = 'engineer', from = null, carPolicy = null } = {}) {
  const state = from || G.newGame({ manager: { name: 'Team Principal', cc: 'gb', background: bg }, teamId, seed });
  const last = state.season + seasons - 1; const out = { state, seasons: [], dismissals: 0 };
  const manage = () => { if (handsOff) return; if (carPolicy) carPolicy(state); for (const m of [C, P, K]) if (typeof m.autoManage === 'function') m.autoManage(state); };
  const read = () => { for (const m of state.inbox) m.read = true; };
  let guard = 0, since = 0;
  manage();
  for (;;) {
    if (guard++ > 400 * seasons + 2000) throw new Error('career run stuck');
    const r = G.advance(state, { maxDays: 7 });
    since += r.days || 0;
    if (since >= 7 || r.stop) { manage(); since = 0; if (onWeek) onWeek(state); }
    if (!r.stop) continue;
    if (r.stop === 'decision') {
      if (r.dismissed) { const offers = G.jobOffers(state); if (!offers.length) throw new Error('dismissed with no offers'); G.acceptOffer(state, offers[0].teamId); out.dismissals++; }
      read(); continue;
    }
    if (r.stop === 'weekend') {
      const w = G.weekend(state);
      for (const s of w.sessions) if (s.status !== 'done') G.simSession(state, s.id, { engine });
      G.finishWeekend(state); read(); continue;
    }
    if (r.stop === 'seasonEnd') {
      const sum = G.endSeason(state);
      const row = { season: state.season, sum, perf: C.gridPerf(state), order: sum.table.constructors.map(x => x.id), bytes: G.serialize(state).length };
      out.seasons.push(row); if (onSeason) onSeason(state, row);
      read(); if (state.season >= last) break; continue;
    }
    if (r.stop === 'newSeason') { G.startNextSeason(state); manage(); if (onSeason) onSeason(state, null); read(); continue; }
  }
  return out;
}
