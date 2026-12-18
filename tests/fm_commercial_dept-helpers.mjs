// Shared helpers for the commercial department tests (fm_commercial_dept).
import * as G from '../js/mgr/game.js';
import * as S from '../js/mgr/services.js';
import * as C from '../js/mgr/commercial.js';
export { G, S, C };

export const M = (n) => (n / 1e6).toFixed(1);
// The statistical weekend engine keeps a 25-season run to seconds. FM_ENGINE=model runs the full race model instead.
const ENGINE = process.env.FM_ENGINE || 'fast';
let failed = 0;
export function ok(cond, msg) { if (cond) console.log('  ok   ' + msg); else { failed++; console.log('  FAIL ' + msg); } }
export function done() { if (failed) { console.log(`\n${failed} FAILED`); process.exit(1); } console.log('\nall passed'); }

export function newGame(opts = {}) { G.setStrict(true); return G.newGame({ teamId: 'williams', seed: 11, ...opts }); }

/** Runs the game forward until `until(state)` is true. Race weekends are simulated; inbox decisions are read. */
export function run(state, until, { auto = false, onStop = null, maxStops = 5000 } = {}) {
  for (let i = 0; i < maxStops; i++) {
    if (until(state)) return true;
    const r = G.advance(state, { maxDays: 7 });
    if (auto) C.autoManage(state);
    if (onStop) onStop(state, r);
    if (!r.stop) continue;
    if (r.dismissed) { const o = G.jobOffers(state); if (!o.length) return false; const x = G.acceptOffer(state, o[0].teamId); if (!x.ok) throw new Error(x.reason); continue; }
    if (r.stop === 'decision') { S.markRead(state, r.message.id); continue; }
    if (r.stop === 'weekend') { G.simRestOfWeekend(state, { engine: ENGINE }); G.finishWeekend(state); continue; }
    if (r.stop === 'seasonEnd') { G.endSeason(state); continue; }
    if (r.stop === 'newSeason') { const x = G.startNextSeason(state); if (!x.ok) throw new Error(x.reason); continue; }
  }
  throw new Error('run: too many stops');
}
export const toPhase = (state, phase, opts) => run(state, s => s.phase === phase, opts);
export const toSeason = (state, season, opts) => run(state, s => s.season >= season, opts);
