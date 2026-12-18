// F1 Manager 26: safety car, virtual safety car and the "22 cars never overlap" check. Run: node tests/fm_race_engineer-safety.mjs
import assert from 'node:assert/strict';
import { createRace, config, mean } from './fm_race_engineer-helpers.mjs';

let n = 0; const ok = (name, f) => { f(); n++; console.log('ok  ' + name); };
const CAR_L = 5.3, CAR_W = 1.9;

/** Any two cars on the road whose bodies intersect (same place along the track and across it). */
function overlaps(R) {
  const out = [], cs = R.cars.filter(c => !c.out && !c.ghost && !c.hidden);
  if (R.sc && !R.sc.wait) cs.push(R.sc);
  for (let i = 0; i < cs.length; i++) for (let j = i + 1; j < cs.length; j++) {
    const a = cs[i], b = cs[j], ds = Math.abs(R.path.delta(a.s, b.s)), dd = Math.abs(a.d - b.d);
    if (ds < CAR_L - 0.5 && dd < CAR_W - 0.35) out.push(`${a.driverId || 'safety car'} and ${b.driverId || 'safety car'} at t ${R.t.toFixed(1)}: ${ds.toFixed(2)} m along, ${dd.toFixed(2)} m across${a.inPit || b.inPit ? ' (pit lane)' : ''}`);
  }
  return out;
}
const running = (R) => R.cars.filter(c => !c.out && !c.finished);
const orderOf = (R) => running(R).sort((a, b) => a.pos - b.pos).map(c => c.driverId);

ok('safety car: launch ahead of a leader leaving the pits even when the track is empty', () => {
  // Isolate the pit-exit approach without depending on a full field choosing to stop together.
  const cfg = config({ circuitId: 'silverstone', seed: 6, laps: 8, live: true });
  cfg.entries = cfg.entries.filter(e => e.driverId === cfg.playerDrivers[0]);
  const race = createRace(cfg), R = race.R, c = R.cars[0];
  assert.equal(race.command({ type: 'box', driverId: c.driverId, compound: 'H' }), true);
  while (!race.done && R.t < 200 && c.pit?.phase !== 'stop') race.step(0.1);
  assert.equal(c.pit?.phase, 'stop');
  R.deploySC();
  const sc = R.sc;
  race.step(0.5);
  assert.ok(sc.wait && !R.roadLead, 'stay parked while the leader is being serviced');
  while (c.inPit && sc.wait && R.t < 240) race.step(0.1);
  assert.ok(!sc.wait && c.pit?.phase === 'out' && R.fwd(c.s, sc.s) > 150, 'pull out before the leader reaches the merge');
  assert.equal(sc.picked, false, 'leaving the box is not a pickup');
  while (!race.done && !sc.picked && R.t < 325) race.step(0.1);
  assert.ok(sc.picked && R.roadLead === c && R.fwd(c.s, sc.s) < 120, 'pick up the leader on track');
});

ok('safety car: waits at the pit exit, picks up the leader, bunches the field, nobody overtakes, then a green restart', () => {
  for (const [id, seed] of [['silverstone', 5], ['monza', 6]]) {
    // a race that has run green to lap 9, so the field is spread out when the safety car is called
    let race, R;
    for (let sd = seed; sd < seed + 12; sd++) {
      race = createRace({ ...config({ circuitId: id, pct: 50, seed: sd }), autoPlayer: true }); R = race.R;
      while (!race.done && !(R.lap >= 9 && R.flag === 'green' && !R.sc && !R.vsc)) race.step(0.25);
      if (R.neutralId === undefined && R.lap === 9) break;
    }
    assert.ok(!R.neutralId, 'found a race with a green first eight laps');
    for (let i = 0; i < 400; i++) race.step(0.1);          // the leader is now half way round the lap
    const victim = running(R).sort((a, b) => b.pos - a.pos)[0], t0 = R.t, stops0 = R.stops.length, sc0 = R.safetyCars;
    R.retire(victim, 'Accident', 'Lost the rear and hit the wall.'); R.deploySC('Safety car deployed');
    assert.equal(R.flag, 'sc'); assert.equal(R.safetyCars, sc0 + 1);
    assert.ok(R.sc && R.sc.wait && R.sc.v === 0, 'the safety car waits at the pit exit first');
    assert.ok(race.snapshot().sc && race.snapshot().sc.waiting === true, 'snapshot.sc.waiting');
    let joined = null, bunchedAt = null, passedSC = 0, maxV = 0, greenAt = null, spread = null, bad = [], lastOrder = null, swaps = 0, endAnnounced = false;
    while (!race.done && R.t < t0 + 900) {
      race.step(0.1);
      const sc = R.sc;
      bad.push(...overlaps(R));
      if (R.flag === 'green') { greenAt = R.t; break; }
      assert.equal(R.flag, 'sc');
      if (!sc) continue;          // safety car in the pit lane, the leader controls the pace to the line
      if (!sc.wait && joined == null) joined = R.t;
      if (sc.ending) endAnnounced = true;
      if (!sc.wait && sc.picked) {
        const lead = R.roadLead;
        if (lead && R.fwd(sc.s, lead.s) < R.path.length / 2 && R.fwd(sc.s, lead.s) > 3) passedSC++;
        if (sc.bunched && bunchedAt == null) { bunchedAt = R.t; lastOrder = null; }
        if (bunchedAt != null) {
          // once the queue has formed the order on the road is frozen
          const o = running(R).filter(c => !c.inPit && !c.box).sort((a, b) => a.pos - b.pos).map(c => c.driverId).join(',');          // a car peeling off into the pit lane may be passed
          if (lastOrder && o !== lastOrder && o.split(',').length === lastOrder.split(',').length) { swaps++; if (process.env.FM_DEBUG) console.log(R.t.toFixed(1), lastOrder, '\n', o, running(R).filter(c => c.pass || c.slowT > 0 || c.damage > 0.3).map(c => `${c.driverId} pass:${c.pass ? c.pass.o.driverId : ''} slow:${c.slowT} v${c.v | 0} dmg${c.damage}`)); }
          lastOrder = o;
          if (!sc.ending && lead) spread = Math.max(...running(R).filter(c => !c.inPit).map(c => R.fwd(c.s, lead.s)));
        }
      }
      for (const c of running(R)) if (!c.inPit) maxV = Math.max(maxV, c.v);
    }
    assert.ok(joined != null && joined - t0 > 5 && joined - t0 < 150, `${id}: the safety car joined after ${joined == null ? 'never' : (joined - t0).toFixed(0)} s`);
    assert.ok(bunchedAt != null, `${id}: the field bunched up`);
    assert.equal(passedSC, 0, `${id}: the leader never passes the safety car`);
    assert.ok(spread != null && spread < 60 * running(R).length, `${id}: the queue is ${spread && spread.toFixed(0)} m long`);
    assert.equal(swaps, 0, `${id}: no changes of order in the queue`);
    assert.ok(endAnnounced && greenAt != null, `${id}: the safety car came in`);
    assert.ok(greenAt - t0 > 120 && greenAt - t0 < 800, `${id}: safety car period ${(greenAt - t0).toFixed(0)} s`);
    assert.equal(R.flag, 'green');
    const ld = R.leader, L = race.track.L, past = Math.min(ld.s, L - ld.s);
    assert.ok(past < 150, `${id}: the green flag comes as the leader crosses the line, not at the pit entry (leader ${past.toFixed(0)} m from the line)`);
    assert.equal(bad.length, 0, bad.slice(0, 4).join('; '));
    const scStops = R.stops.slice(stops0).filter(s => s.why === 'sc');
    assert.ok(scStops.length >= 3, `${id}: ${scStops.length} cars took the cheap stop`);
    const per = {}; for (const s of R.stops.slice(stops0)) per[s.driverId] = (per[s.driverId] || 0) + 1;
    assert.ok(Object.values(per).every(x => x === 1), `${id}: nobody stops twice under one safety car`);
    // racing resumes: speeds come back and the race reaches the flag
    const before = R.overtakes; while (!race.done && R.t < greenAt + 240) { race.step(0.1); bad.push(...overlaps(R)); }
    assert.equal(bad.length, 0, bad.slice(0, 4).join('; '));
    assert.ok(R.overtakes >= before, 'overtaking is open again');
    while (!race.done) race.step(0.5);
    const res = race.result();
    assert.equal(res.completed, true); assert.equal(res.safetyCars >= 1, true);
    assert.ok(res.events.some(e => e.type === 'sc' && /deployed/.test(e.text)) && res.events.some(e => /in this lap/.test(e.text)));
    console.log(`      ${id}: joined after ${(joined - t0).toFixed(0)} s, bunched after ${(bunchedAt - t0).toFixed(0)} s, queue ${spread.toFixed(0)} m, ${scStops.length} cheap stops, green after ${(greenAt - t0).toFixed(0)} s`);
  }
});

ok('a safety car on the last laps: no restart on the final lap, the field takes the flag in order behind it', () => {
  const c = config({ type: 'race', circuitId: 'monza', pct: 25, seed: 3, autoPlayer: true }), race = createRace(c), R = race.R;
  while (!race.done && !(R.lap >= R.N - 1 && R.leader && R.leader.s > 1500 && R.leader.s < 3000)) race.step(0.25);
  if (R.sc || R.vsc) { console.log('      (race already neutralised, skipped)'); return; }
  const tDeploy = R.t;                                   // this deployment, not an earlier safety car of the same race
  R.deploySC('Safety car deployed');
  let order = null, swaps = 0;
  while (!race.done) {
    race.step(0.25);
    if (R.sc && R.sc.bunched) { const now = R.cars.filter(x => !x.out && !x.inPit && !x.finished).sort((a, b) => a.pos - b.pos).map(x => x.driverId).join(); if (order && now !== order && now.split(',').length === order.split(',').length) swaps++; order = now; }
  }
  const texts = R.allEvents.map(e => e.text), res = race.result();
  assert.ok(texts.includes('The race will finish behind the safety car'), 'race control says so');
  assert.ok(!R.allEvents.some(e => /^Green flag: racing resumes/.test(e.text) && e.t > tDeploy), 'no restart');
  assert.ok(texts.includes('Safety car in the pit lane'), 'the safety car peels off before the line');
  assert.equal(swaps, 0, 'the order behind the safety car did not change');
  const fin = res.classification.filter(r => r.status === 'FIN' && r.laps === res.laps);
  assert.ok(fin.length >= 12 && +fin[5].gap < 8, `the field finished bunched (P6 +${(+fin[5].gap).toFixed(1)} s)`);
  console.log(`      monza: ${fin.length} cars on the lead lap, P2 +${(+fin[1].gap).toFixed(2)}, P6 +${(+fin[5].gap).toFixed(2)}`);
});

ok('virtual safety car: everyone slows to the delta, gaps hold, no overtaking, then green', () => {
  const race = createRace({ ...config({ circuitId: 'spa', pct: 50, seed: 4 }), autoPlayer: true }), R = race.R;
  while (!race.done && !(R.lap >= 8 && R.flag === 'green' && !R.sc && !R.vsc)) race.step(0.25);
  const ot0 = R.overtakes, t0 = R.t, order0 = orderOf(R), stops0 = R.stops.length;
  const lapBefore = mean(running(R).slice(0, 10).map(c => c.lastLap).filter(Boolean));
  R.deployVSC();
  assert.equal(R.flag, 'vsc'); assert.ok(R.vsc);
  const gap0 = {}; for (const c of running(R)) gap0[c.driverId] = c.prog;          // position in seconds of racing-pace lap time
  let greenAt = null, drift = 0, vSum = 0, vN = 0;
  race.step(8);
  const prog0 = {}; for (const c of running(R)) prog0[c.driverId] = c.prog;
  const tA = R.t;
  while (!race.done && R.t < t0 + 400) {
    race.step(0.1);
    if (!R.vsc) { greenAt = R.t; break; }
  }
  assert.ok(greenAt != null && greenAt - t0 > 25 && greenAt - t0 < 200, `virtual safety car lasted ${greenAt && (greenAt - t0).toFixed(0)} s`);
  const pitted = (id) => R.stops.slice(stops0).some(s => s.driverId === id) || R.byId[id].inPit || !!R.byId[id].box;
  // progress under the delta is about 60 to 85 percent of racing speed
  const rates = running(R).filter(c => !c.inPit && prog0[c.driverId] != null && !pitted(c.driverId)).map(c => (c.prog - prog0[c.driverId]) / (greenAt - tA));
  const rate = mean(rates);
  assert.ok(rate > 0.55 && rate < 0.9, `pace under the virtual safety car is ${(rate * 100).toFixed(0)}% of racing pace`);
  assert.ok(Math.max(...rates) - Math.min(...rates) < 0.12, 'every car runs to the same delta');
  assert.equal(R.overtakes, ot0, 'no overtakes under the virtual safety car');
  const stay = orderOf(R).filter(id => !pitted(id));
  assert.deepEqual(stay, order0.filter(id => stay.includes(id)), 'the order of the cars that stayed out is unchanged');
  const ref = R.byId[stay[0]];          // gaps measured to the first car that stayed out
  for (const c of running(R)) if (stay.includes(c.driverId)) drift = Math.max(drift, Math.abs((ref.prog - c.prog) - (gap0[ref.driverId] - gap0[c.driverId])));
  assert.ok(drift < 4, `gaps on the road moved by up to ${drift.toFixed(1)} s`);
  assert.equal(R.flag, 'green');
  console.log(`      spa: ${(greenAt - t0).toFixed(0)} s at ${(rate * 100).toFixed(0)}% pace, gaps moved by at most ${drift.toFixed(1)} s (racing lap before: ${lapBefore.toFixed(1)} s)`);
});

ok('22 cars never overlap: standing start, first lap, pit stops, a safety car and the restart', () => {
  let steps = 0;
  for (const [id, seed, laps] of [['monza', 2, 10], ['monaco', 3, 9], ['silverstone', 4, 10]]) {
    const race = createRace({ ...config({ circuitId: id, laps, seed }), autoPlayer: true }), R = race.R;
    const bad = []; let sc = false;
    while (!race.done) {
      race.step(0.1); steps++;
      bad.push(...overlaps(R));
      if (!sc && R.lap >= 4 && R.flag === 'green') { sc = true; R.deploySC('Safety car deployed'); }
      if (bad.length > 20) break;
    }
    assert.equal(bad.length, 0, `${id}: ${bad.length} overlaps, first: ${bad.slice(0, 5).join('; ')}`);
    assert.ok(!R.pitKnots, `${id}: no pit lane knots that needed a car waved through`);
    assert.equal(race.result().completed, true);
  }
  console.log(`      ${steps} steps of 0.1 s checked across three circuits`);
});

ok('heavy rain: a rolling start behind the safety car', () => {
  const race = createRace({ ...config({ circuitId: 'spa', pct: 25, seed: 9, weather: { actual: { keys: [[-0.3, 0.95], [0.25, 0.9], [0.6, 0.5], [1.5, 0.4]] } } }), autoPlayer: true }), R = race.R;
  let sawSC = false, passed = 0;
  while (!race.done && R.t < 900) {
    race.step(0.2);
    if (R.sc) { sawSC = true; const lead = R.roadLead; if (lead && !R.sc.wait && R.sc.picked && R.fwd(R.sc.s, lead.s) < 2000 && R.fwd(R.sc.s, lead.s) > 3) passed++; }
  }
  assert.ok(sawSC, 'the race starts behind the safety car');
  assert.equal(passed, 0, 'nobody passes it');
  while (!race.done) race.step(0.5);
  const res = race.result();
  assert.equal(res.completed, true);
  assert.ok(res.classification.filter(r => r.status === 'FIN').every(r => r.tyres.some(t => t === 'W' || t === 'I')), 'everyone used wet weather tyres');
  console.log(`      spa: ${res.safetyCars} safety car period(s), ${res.classification.filter(r => r.status === 'FIN').length} finishers`);
});

console.log(`\n${n} safety checks passed`);
