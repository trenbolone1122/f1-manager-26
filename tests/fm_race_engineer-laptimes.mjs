// F1 Manager 26: lap times of the race model against the circuit targets and sim.lapTime. Run: node tests/fm_race_engineer-laptimes.mjs
import assert from 'node:assert/strict';
import { SIM, createRace, simulateSession, config, entries, mean, fmt } from './fm_race_engineer-helpers.mjs';

let n = 0; const ok = (name, f) => { f(); n++; console.log('ok  ' + name); };
const CIRCUITS = ['monza', 'monaco', 'silverstone'];
const es = entries();

for (const id of CIRCUITS) {
  const info = SIM.circuitInfo(id);
  ok(`${id}: pole lap within 0.6% of the circuit target, qualifying laps agree with sim.lapTime`, () => {
    const q = simulateSession(config({ type: 'quali', circuitId: id, seed: 5 }));
    const pole = q.classification[0];
    assert.equal(q.classification.length, 22);
    assert.ok(pole.time > 0, 'pole has a time');
    const off = pole.time / info.lap - 1;
    assert.ok(Math.abs(off) < 0.006, `${id} pole ${fmt(pole.time)} vs target ${fmt(info.lap)}: ${(off * 100).toFixed(2)}%`);
    const diffs = q.classification.filter(r => r.best).map(r => r.best / SIM.lapTime(info, es.find(e => e.driverId === r.driverId), { compound: 'S', mode: 'quali' }) - 1);
    assert.ok(diffs.length >= 20);
    // the ten in Q3 get clean laps; further back a lap can be lost to traffic or a mistake, which only ever makes it slower
    const top = diffs.slice(0, 10), far = diffs.filter(x => Math.abs(x) > 0.012);
    assert.ok(Math.max(...top.map(Math.abs)) < 0.006, `worst Q3 car off sim.lapTime by ${(Math.max(...top.map(Math.abs)) * 100).toFixed(2)}%`);
    assert.ok(Math.min(...diffs) > -0.006, 'nobody beats the model by more than 0.6%');
    assert.ok(far.length <= 3 && Math.max(...diffs) < 0.035, `${far.length} cars more than 1.2% off, worst ${(Math.max(...diffs) * 100).toFixed(2)}%`);
    assert.ok(Math.abs(mean(diffs)) < 0.005, `field mean off by ${(mean(diffs) * 100).toFixed(2)}%`);
    console.log(`      pole ${fmt(pole.time)} (target ${fmt(info.lap)}, ${(off * 100).toFixed(2)}%), field mean vs sim ${(mean(diffs) * 100).toFixed(2)}%`);
  });

  ok(`${id}: clear-air race laps agree with sim.lapTime for the same tyre, age and fuel`, () => {
    // one team alone on the track, so no traffic: compare each green flying lap with the instant model's number
    const cfg = config({ circuitId: id, seed: 4 }); cfg.entries = cfg.entries.filter(e => e.teamId === 'ferrari');
    const race = createRace({ ...cfg, autoPlayer: true }); const R = race.R, c = R.cars[0], N = race.totalLaps;
    const rows = []; let prev = c.lapsDone, st = null;
    while (!race.done) {
      race.step(0.5);
      if (c.lapsDone !== prev) {
        if (st && !st.pit && R.flag === 'green' && prev >= 1 && st.age >= 2) rows.push({ lap: c.lastLap, ref: SIM.lapTime(info, c.e, { compound: st.compound, mode: 'race', tyreAge: st.age, fuel: 1 - (prev + 0.5) / N }) });
        prev = c.lapsDone; st = { compound: c.tyre.compound, age: Math.round(c.tyre.age), pit: false };
      }
      if (st && c.inPit) st.pit = true;
    }
    assert.ok(rows.length > N * 0.6, `${rows.length} clean laps`);
    const d = rows.map(r => r.lap / r.ref - 1), m = mean(d);
    assert.ok(Math.abs(m) < 0.012, `${id} mean race lap off sim.lapTime by ${(m * 100).toFixed(2)}%`);
    assert.ok(d.filter(x => Math.abs(x) < 0.025).length >= d.length * 0.9, 'nine laps in ten within 2.5%');
    console.log(`      ${rows.length} clean laps, mean ${(m * 100).toFixed(2)}% vs sim.lapTime`);
  });

  ok(`${id}: a pit stop costs about the circuit's pit loss`, () => {
    const cfg = config({ circuitId: id, seed: 4 }); cfg.entries = cfg.entries.filter(e => e.teamId === 'ferrari');
    const race = createRace({ ...cfg, autoPlayer: true }); const R = race.R, c = R.cars[0];
    const laps = []; let prev = c.lapsDone, pit = false, t0 = 0;
    while (!race.done) { race.step(0.5); if (c.inPit) pit = true; if (c.lapsDone !== prev) { if (prev >= 1) laps.push({ t: c.lastLap, pit, flag: R.flag }); prev = c.lapsDone; pit = false; } }
    const res = race.result(), stop = res.stops.find(s => s.driverId === c.driverId);
    assert.ok(stop, 'the car stopped');
    // the stop spans the in-lap and the out-lap: compare both with the clean laps around them
    const i = laps.findIndex(l => l.pit), clean = laps.filter(l => !l.pit).map(l => l.t).sort((a, b) => a - b), med = clean[clean.length >> 1];
    const j = laps[i + 1] && laps[i + 1].pit ? i + 1 : i;
    const loss = laps[i].t + (j > i ? laps[j].t : 0) + (laps[j + 1] ? laps[j + 1].t : med) - (j > i ? 3 : 2) * med - (stop.time - 2.5);
    assert.ok(Math.abs(loss - info.pitLoss) < 3.5, `${id} pit loss ${loss.toFixed(1)} s vs ${info.pitLoss} s`);
    assert.ok(stop.time > 1.8 && stop.time < 6, `stop ${stop.time}s`);
    console.log(`      pit loss ${loss.toFixed(1)} s (circuit ${info.pitLoss} s), stationary ${stop.time} s`);
  });
}

{
  const { circuitById } = await import('../js/circuits/index.js');
  const { getTrack } = await import('../js/race/tracks.js');
  for (const id of Object.keys(circuitById)) {
    const info = SIM.circuitInfo(id), t = getTrack(id);
    assert.ok(Math.abs(info.lap / t.T0 - 1) < 0.006, `${id}: sim lap ${info.lap} vs line ${t.T0.toFixed(2)}`);
    assert.ok(Math.abs(info.lengthM - t.L) < 40, `${id}: length ${info.lengthM} vs ${t.L.toFixed(0)}`);
    assert.ok(t.pitLim.b !== t.pitLim.a && info.pitLoss > 14 && info.pitLoss < 30);
  }
  n++; console.log(`ok  all ${Object.keys(circuitById).length} circuits: the track model and the instant sim agree on the lap and the length`);
}
console.log(`\n${n} lap time checks passed`);
