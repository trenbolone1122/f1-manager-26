// Run: node tests/manager-race-strategy.mjs
import assert from 'node:assert/strict';
import { TEAMS } from '../js/data/season.js';
import * as G from '../js/mgr/game.js';
import { createSaveStore } from '../js/save-store.js';
import { raceStints } from '../js/sim.js';
import { createRace } from '../js/race/model.js';
import { gridPreview, gridCall } from '../js/race/session.js';
import { projectStint, decide } from '../js/race/pitwall.js';
import { conditionTrend, outlookFor } from '../js/race/ui/stint.js';

G.setStrict(true);
const state = G.newGame({ teamId: TEAMS[0].id, seed: 7, settings: { raceLength: 25 } });
G.startWeekend(state);
assert.ok(G.setWeekendWeather(state, 'dry').ok);
const [a, b] = G.weekend(state).playerDrivers;
const first = [{ compound: 'S', laps: 3 }, { compound: 'H', laps: 12 }];
const second = [{ compound: 'H', laps: 9 }, { compound: 'M', laps: 6 }];
const config = s => G.sessionConfig(s, 'race');
assert.equal(config(state).laps, 15);
assert.ok(G.setSessionStrategy(state, 'race', a, { stints: first, pace: 'conserve', auto: false }));
assert.equal(config(state).plans[b], undefined);
assert.ok(G.setSessionStrategy(state, 'race', b, { stints: second, pace: 'balanced', auto: true }));
assert.equal(G.setSessionStrategy(state, 'quali', a, { auto: true }), false);
assert.equal(G.setSessionStrategy(state, 'race', 'other', { stints: first }), false);
assert.equal(G.setSessionStrategy(state, 'race', a, { stints: [{ compound: 'bad', laps: 15 }], auto: true }), false);
assert.equal(G.setSessionStrategy(state, 'race', a, { pace: 'invalid' }), false);
assert.deepEqual(raceStints(first, 30).map(x => x.laps), [6, 24]);
assert.equal(raceStints([{ compound: 'M', laps: 0 }], 15), null);

// A new store instance should reopen both drafts, including independent control.
const values = new Map();
const area = { getItem: k => values.get(k) ?? null, setItem: (k, v) => values.set(k, String(v)), removeItem: k => values.delete(k) };
await createSaveStore({ area }).put(state.meta.id, {}, G.serialize(state));
const saved = await createSaveStore({ area }).get(state.meta.id);
const st = G.deserialize(saved.data);
assert.deepEqual(config(st).plans, { [a]: first, [b]: second });
assert.deepEqual(config(st).raceControls, { [a]: { pace: 'conserve', auto: false }, [b]: { pace: 'balanced', auto: true } });
const old = G.deserialize(saved.data);
delete old.weekend.raceControls;
assert.deepEqual(config(old).plans[a], first);
for (const session of ['practice', 'quali']) G.simSession(st, session, { engine: 'fast' });
const car = (snap, id) => snap.cars.find(c => c.driverId === id);
const preview = gridPreview(config(st)).snapshot;
assert.deepEqual([a, b].map(id => car(preview, id).auto), [false, true]);
assert.deepEqual([a, b].map(id => car(preview, id).tyre.compound), ['S', 'H']);
assert.deepEqual(car(preview, a).plan, first);
assert.equal(car(preview, a).pace, 'conserve');

const watch = createRace({ ...config(st), live: true });
// A two-lap set is not quite two laps old at pit entry. Never miss the planned
// stop because of the minimum age for an unscheduled tyre change.
const base = watch.R.byId[a];
const short = { ...base, auto: true, lapsDone: 1, st: { ...base.st }, tyre: { ...base.tyre, age: 1.86 },
  plan: [{ compound: 'S', laps: 2 }, { compound: 'M', laps: 5 }, { compound: 'H', laps: 8 }] };
decide(watch.R, short);
assert.equal(short.box?.compound, 'M');
assert.ok(short.box.planned);
const command = cmd => { assert.equal(watch.command(cmd), true); return gridCall(watch, cmd); };
assert.deepEqual(command({ type: 'auto', driverId: a, on: true }), { auto: true, pace: 'conserve' });
watch.R.byId[a].pace = 'attack'; // temporary engineer call
assert.deepEqual(command({ type: 'auto', driverId: a, on: false }), { auto: false, pace: 'conserve' });
assert.equal(car(watch.snapshot(), a).pace, 'conserve');
assert.equal(car(watch.snapshot(), b).auto, true);
assert.ok(G.setSessionStrategy(st, 'race', b, command({ type: 'auto', driverId: b, on: false })));
assert.deepEqual(config(st).plans, { [a]: first, [b]: second });
const lap = { compound: 'M', start: 1.5, eff: 1.5, end: 8, total: 15, rate: 1, lapTime: 90 };
const [push, normal, save] = ['push', 'balanced', 'conserve'].map(pace => projectStint({ ...lap, pace }));
assert.ok(push.endWear > normal.endWear && normal.endWear > save.endWear);
assert.ok(push.delta < 0 && save.delta > 0 && normal.delta === 0);
assert.equal(save.window.best, 8);
watch.step(130);
assert.equal(command({ type: 'pace', driverId: a, mode: 'push' }), null, 'live calls must not replace the starting plan');
const snap = watch.snapshot(), tyre = car(snap, a).tyre;
assert.ok(conditionTrend(tyre.history).average > 0);
assert.ok(outlookFor(car(snap, a), snap).endWear > tyre.wear);
assert.equal(config(st).raceControls[a].pace, 'conserve');

const checkGrid = result => assert.deepEqual([a, b].map(id => result.classification.find(x => x.driverId === id).tyres[0]), ['S', 'H']);
checkGrid(G.fastSession(config(st)));
const result = G.simSession(st, 'race');
assert.equal(result.engine, 'model');
checkGrid(result);
for (const [id, plan] of [[a, first], [b, second]]) {
  assert.deepEqual(result.stops.filter(x => x.driverId === id).map(x => [x.lap, x.from, x.to]), [[plan[0].laps, plan[0].compound, plan[1].compound]]);
}
assert.equal(G.setSessionStrategy(st, 'race', a, { auto: true }), false);
console.log('Manager race: local save, independent AI, grid, live tyre outlook and Sim plans passed.');
