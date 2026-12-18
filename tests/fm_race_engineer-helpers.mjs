// fm_race_engineer: shared pieces for the race model tests (no tests in this file).
import * as SIM from '../js/sim.js';
import { createRace, simulateSession } from '../js/race/model.js';

export { SIM, createRace, simulateSession };
export const DRY = { actual: { keys: [[-0.3, 0], [1.5, 0]] } };
/** A forced weather timeline: keys are [fraction of the session, rain 0..1]. */
export const wx = (keys) => ({ actual: { keys } });
export const PLAYERS = ['leclerc', 'hamilton'];
export const entries = (formSeed = 11) => SIM.applyForm(SIM.buildEntries(), formSeed).map((e) => ({ ...e, pit: 0.6, strategy: 0.6 }));
export function lapsFor(circuitId, pct) { return Math.max(5, Math.round(SIM.circuitInfo(circuitId).laps * pct / 100)); }
export function config({ type = 'race', circuitId = 'monza', pct = 100, laps, seed = 1, weather = DRY, players = PLAYERS, ...extra } = {}) {
  return { type, circuitId, entries: entries(), laps: laps || lapsFor(circuitId, pct), seed, playerTeamId: 'ferrari', playerDrivers: players, weather, ...extra };
}
/** Steps a live race to time t (seconds) or until fn(race) says stop. */
export function runTo(race, t, fn, dt = 1) { while (!race.done && race.t < t) { race.step(dt); if (fn && fn(race) === true) break; } return race; }
export const car = (race, id) => race.R.byId[id];
export const row = (res, id) => res.classification.find((r) => r.driverId === id);
export const mean = (a) => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);
export const fmt = (t) => (t == null ? 'none' : `${Math.floor(t / 60)}:${(t % 60).toFixed(3).padStart(6, '0')}`);
