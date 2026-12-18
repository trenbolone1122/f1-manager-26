// F1 Manager 26: rain, a drying track and mixed tyres. Run: node tests/fm_race_engineer-weather.mjs
import assert from 'node:assert/strict';
import { SIM, createRace, simulateSession, config, wx, mean, car, row } from './fm_race_engineer-helpers.mjs';
import * as WX from '../js/race/weather.js';
import { wetSkillOf } from '../js/race/model.js';

let n = 0; const ok = (name, f) => { f(); n++; console.log('ok  ' + name); };
const toLap = (race, id, lap) => { const c = car(race, id); while (!race.done && c.lapsDone < lap && !c.out) race.step(0.25); return c; };
const lapOf = (res, id, to) => { const s = res.stops.find(x => x.driverId === id && to.includes(x.to)); return s ? s.lap : null; };

ok('the crossover: slicks to inters at 0.17 of track water, inters to wets at 0.77', () => {
  assert.equal(WX.CROSSOVER.slickInter, 0.17); assert.equal(WX.CROSSOVER.interWet, 0.77);
  for (const w of [0, 0.05, 0.1, 0.15]) for (const s of ['S', 'M', 'H']) assert.ok(WX.wetLoss(s, w) < WX.wetLoss('I', w) && WX.wetLoss('I', w) < WX.wetLoss('W', w), `at ${w} a slick is the quickest tyre`);
  for (const w of [0.2, 0.3, 0.5, 0.7, 0.75]) assert.ok(WX.wetLoss('I', w) < WX.wetLoss('M', w) && WX.wetLoss('I', w) < WX.wetLoss('W', w), `at ${w} the intermediate is the quickest tyre`);
  for (const w of [0.8, 0.9, 1]) assert.ok(WX.wetLoss('W', w) < WX.wetLoss('I', w) && WX.wetLoss('I', w) < WX.wetLoss('M', w), `at ${w} the full wet is the quickest tyre`);
  assert.equal(WX.bestClass(0.1), 'slick'); assert.equal(WX.bestClass(0.4), 'I'); assert.equal(WX.bestClass(0.9), 'W');
  assert.ok(WX.wetLoss('M', 0.5) > 0.06, 'slicks on a wet track lose more than six percent of a lap');
  assert.ok(WX.wetRisk('M', 0.5) > WX.wetRisk('I', 0.5) * 2, 'and are far more likely to go off');
  assert.ok(WX.wetWear('I', 0.02) > WX.wetWear('I', 0.4) * 1.5, 'inters overheat on a dry track');
});

ok('rain arrives: the car left on slicks loses heavily, the field moves to intermediates', () => {
  const rain = wx([[-0.3, 0], [0.3, 0], [0.4, 0.55], [1.5, 0.5]]);
  let lost = 0, dnf = 0, races = 0;
  for (const seed of [2, 3, 4]) {
    const race = createRace(config({ circuitId: 'silverstone', pct: 50, seed, weather: rain }));
    assert.equal(race.command({ type: 'auto', driverId: 'leclerc', on: true }), true);          // Leclerc gets the engineer, Hamilton is left out on slicks
    const snaps = [];
    while (!race.done) { race.step(0.5); const h = car(race, 'hamilton'); if (h.box && !WX.isSlick(h.box.compound)) race.command({ type: 'cancelBox', driverId: 'hamilton' }); if (snaps.length < 400 && Math.round(race.t) % 60 === 0) snaps.push(race.snapshot().weather.rain); }
    const res = race.result(), l = row(res, 'leclerc'), h = row(res, 'hamilton');
    assert.equal(res.completed, true); assert.equal(res.conditions, 'mixed');
    assert.ok(Math.max(...snaps) > 0.4 && Math.min(...snaps) === 0, 'the snapshot reports the rain');
    assert.ok(res.events.some(e => e.type === 'weather'), 'race control and the forecast speak up');
    assert.ok(h.tyres.every(WX.isSlick), `hamilton stayed on slicks (${h.tyres.join('')})`);
    const fin = res.classification.filter(r => r.status === 'FIN' && r.driverId !== 'hamilton');
    assert.ok(fin.length >= 12 && fin.every(r => r.tyres.includes('I') || r.tyres.includes('W')), 'every other finisher fitted rain tyres');
    assert.ok(fin.every(r => r.penalty === 0 || r.penalty < 30) && !res.classification.some(r => r.status === 'DSQ'), 'nobody is disqualified');
    races++;
    if (h.status !== 'FIN') dnf++;
    else { assert.ok(h.laps < l.laps || (l.status === 'FIN' && h.time - l.time > 45) || l.status !== 'FIN', `seed ${seed}: hamilton on slicks finished ${h.status === 'FIN' && l.status === 'FIN' ? (h.time - l.time).toFixed(0) + ' s' : '?'} behind leclerc`); lost += l.status === 'FIN' ? (h.laps < l.laps ? 90 : h.time - l.time) : 0; assert.ok(h.pos >= 15, `hamilton finished P${h.pos}`); }
    // rival pit walls do not all react on the same lap
    const laps = fin.map(r => lapOf(res, r.driverId, ['I', 'W'])).filter(x => x != null);
    assert.ok(new Set(laps).size >= 2, `stops for inters on laps ${[...new Set(laps)].sort((a, b) => a - b).join(', ')}`);
  }
  console.log(`      ${races} races: hamilton on slicks retired in ${dnf}, otherwise lost ${(lost / Math.max(1, races - dnf)).toFixed(0)} s or more to leclerc`);
});

ok('a drying track: slicks at the crossover beat both the early gamble and the late call', () => {
  const drying = wx([[-0.3, 0.5], [0.12, 0.45], [0.22, 0], [1.5, 0]]);
  const out = { early: [], late: [] }, earlyBy = [];
  let aiFirst = 0, aiSpread = 0, aiRaces = 0;
  // At the pit decision point the driver still has to reach the box and rejoin.
  // Waiting for the water under the car to cross .17 can miss the last pit entry
  // before the line dries. Use the engineer's live radar, not a preset stop lap.
  function slicksQuickerOnOutlap(R, c) {
    const { tauOfS, pitLoss } = R.trk;
    const roadTime = (tauOfS(R.P.exitS) - tauOfS(c.s) + R.T0) % R.T0;
    const rejoin = roadTime * c.k + pitLoss, lap = R.T0 * c.k;
    // Average the predicted penalty, not the water level: slicks lose time
    // nonlinearly in the wet. Both alternatives face the same forecast.
    let gain = 0;
    for (let i = 0; i < 8; i++) {
      const water = R.wx.lineIn(rejoin + lap * (i + 0.5) / 8);
      gain += WX.wetLoss(c.tyre.compound, water) - WX.wetLoss('M', water);
    }
    return gain > 0;
  }
  // Use the first 16 green triples in seed order. Keep all traffic, slow service
  // and release holds. Only the late call is a fixed offset from the actual stop.
  const triples = 16;
  for (let seed = 2; seed < 100 && out.late.length < triples; seed++) {
    const t = {}; let mark = null, bad = false, initial = null;
    for (const mode of ['right', 'early', 'late']) {
      const race = createRace(config({ circuitId: 'silverstone', pct: 50, seed, weather: drying })), R = race.R, c = car(race, 'leclerc'), mate = car(race, 'hamilton');
      const start = c.tyre.compound, target = mode === 'late' ? t.right.lap + 3 : null;
      const label = `seed ${seed} ${mode}`;
      assert.equal(R.cars.length, 22); assert.ok(!WX.isSlick(start), 'a wet start is on rain tyres');
      const setup = [R.seed, start, ...R.ranking];
      initial ??= setup;
      assert.deepEqual(setup, initial, `${label}: same race seed, tyres and starting grid`);
      const approach = R.fwd(R.sDecide, R.P.entryS);
      let called = false, checkedLap = -1;
      while (!race.done && (mark == null || c.lapsDone < mark)) {
        race.step(0.25);
        if (c.out || R.neutralId || (c.inPit && R.flag !== 'green')) { bad = true; break; }
        if (c.box && !c.box.manual) race.command({ type: 'cancelBox', driverId: 'leclerc' });
        if (mate.box && !mate.box.manual) race.command({ type: 'cancelBox', driverId: 'hamilton' });          // the other car stays out, so no run is spoiled by queueing behind it in the pit box
        if (!called && c.lapsDone >= 1) {
          let go = mode === 'late' || (mode === 'early' && R.wx.line < 0.42 && R.wx.rain < 0.05);
          if (mode === 'right' && checkedLap !== c.lapsDone && R.fwd(c.s, R.P.entryS) <= approach) {
            checkedLap = c.lapsDone;
            go = slicksQuickerOnOutlap(R, c);
          }
          if (go) {
            assert.equal(race.command({ type: 'box', driverId: c.driverId, compound: 'M', when: target ?? 'now' }), true, label);
            called = true;
          }
        }
        if (mark == null && c.stops) mark = R.stops.find(s => s.driverId === c.driverId).lap + 8;
      }
      if (bad) break;
      const stops = R.stops.filter(s => s.driverId === c.driverId);
      assert.deepEqual(stops.map(s => [s.from, s.to, s.why]), [[start, 'M', 'call']], `${label}: one commanded change to mediums`);
      const [stop] = stops;
      if (mode === 'early') assert.ok(stop.lap < t.right.lap, `${label}: gamble on lap ${stop.lap} must precede crossover lap ${t.right.lap}`);
      if (target != null) assert.equal(stop.lap, target, `${label}: actual pit-entry lap`);
      assert.equal(c.stops, 1); assert.equal(c.tyre.compound, 'M');
      assert.equal(c.lapsDone, mark, `${label}: same finish line eight laps after the crossover stop`);
      assert.ok(Number.isFinite(c.lapStartT) && c.lapStartT > R.tGo, label);
      t[mode] = { lap: stop.lap, time: c.lapStartT - R.tGo };
      if (mode === 'right' && aiRaces < 4) {
        // the same race, left to the pit walls: who moved first, and did it pay
        const res = simulateSession(config({ circuitId: 'silverstone', pct: 50, seed, weather: drying, players: [] }));
        const sw = res.classification.filter(r => r.status === 'FIN').map(r => ({ r, lap: lapOf(res, r.driverId, ['S', 'M', 'H']) })).filter(x => x.lap != null);
        assert.ok(sw.length >= 14, `${sw.length} finishers went to slicks`);
        assert.ok(res.classification.filter(r => r.status === 'FIN').every(r => WX.isSlick(r.tyres[r.tyres.length - 1])), 'everyone finishes on slicks');
        assert.equal(res.conditions, 'mixed'); assert.ok(!res.classification.some(r => r.status === 'DSQ'), 'no two-compound penalty in a wet race');
        const ls = sw.map(x => x.lap); aiSpread += Math.max(...ls) - Math.min(...ls); aiFirst += Math.min(...ls); aiRaces++;
      }
    }
    if (bad) continue;
    earlyBy.push(t.right.lap - t.early.lap);
    out.early.push(t.early.time - t.right.time); out.late.push(t.late.time - t.right.time);
  }
  assert.equal(out.late.length, triples, '16 green same-seed comparisons');
  assert.equal(aiRaces, 4, 'four full-field races left to the pit walls');
  const se = (a) => { const m = mean(a); return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / (a.length - 1) / a.length); };
  const e = mean(out.early), l = mean(out.late);
  assert.ok(l > 3 && l > 2 * se(out.late), `calling it three laps late costs ${l.toFixed(1)} s (SE ${se(out.late).toFixed(1)})`);
  assert.ok(e > 1.5 && e > 2 * se(out.early), `gambling early costs ${e.toFixed(1)} s (SE ${se(out.early).toFixed(1)})`);
  assert.ok(l > e, 'the late call costs more than the early gamble');
  assert.ok(aiSpread / aiRaces >= 1, 'rival pit walls spread their calls over more than one lap');
  console.log(`      slicks at the crossover, ${out.late.length} same-seed triples: ${e.toFixed(1)} s (SE ${se(out.early).toFixed(1)}) better than the gamble (${mean(earlyBy).toFixed(1)} laps early), ${l.toFixed(1)} s (SE ${se(out.late).toFixed(1)}) better than three laps late; rivals moved from lap ${(aiFirst / aiRaces).toFixed(1)} over ${(aiSpread / aiRaces).toFixed(1)} laps`);
});

ok('a fully wet race: finished on wets or inters, no second dry compound needed, nobody penalised for it', () => {
  for (const [id, keys, seed] of [['spa', [[-0.3, 0.5], [0.5, 0.6], [1.5, 0.45]], 3], ['interlagos', [[-0.3, 0.8], [0.4, 0.86], [0.7, 0.6], [1.5, 0.7]], 4]]) {
    const res = simulateSession(config({ circuitId: id, pct: 50, seed, weather: wx(keys) }));
    assert.equal(res.completed, true); assert.equal(res.conditions, 'wet'); assert.equal(res.weather.declaredWet, true);
    const fin = res.classification.filter(r => r.status === 'FIN');
    assert.ok(fin.length >= 12, `${fin.length} finishers`);
    for (const r of fin) { assert.ok(r.tyres.every(t => t === 'I' || t === 'W'), `${r.driverId} used ${r.tyres.join('')}`); assert.ok('IW'.includes(r.tyres[r.tyres.length - 1])); }
    assert.ok(!res.classification.some(r => r.status === 'DSQ' || /compound/i.test(r.reason || '')), 'no two-compound penalty');
    assert.ok(!res.events.some(e => e.type === 'penalty' && /compound/i.test(e.text)));
    const one = fin.filter(r => new Set(r.tyres).size === 1).length;
    console.log(`      ${id}: ${fin.length} finishers, ${fin.filter(r => r.tyres.includes('W')).length} used full wets, ${one} ran a single compound, ${res.safetyCars} safety cars, winner ${res.classification[0].driverId} on ${res.classification[0].tyres.join('')}`);
  }
});

ok('wet skill matters: the best wet-weather drivers lose less pace in the rain', () => {
  const es = config().entries, by = Object.fromEntries(es.map(e => [e.driverId, e]));
  const ids = es.map(e => e.driverId).sort((a, b) => wetSkillOf(by[b]) - wetSkillOf(by[a])), top = ids.slice(0, 5), low = ids.slice(-5);
  assert.ok(wetSkillOf(by[top[0]]) - wetSkillOf(by[low[4]]) > 0.1, 'the grid has a spread of wet skill');
  // the pace factor (lap time over the ideal lap) of each car, wet against dry, same tyre age and fuel
  const kOf = (weather) => { const race = createRace({ ...config({ circuitId: 'spa', pct: 50, seed: 5, weather, players: [] }) }); while (race.R.lap < 2 && !race.done) race.step(0.5); return Object.fromEntries(race.R.cars.map(c => [c.driverId, c.kBase != null && c.kBase > 0 ? c.kBase : c.k])); };
  const dry = kOf(undefined), wet = kOf(wx([[-0.3, 0.5], [1.5, 0.5]]));
  const cost = (set) => mean(set.map(id => wet[id] / dry[id] - 1));
  assert.ok(cost(low) > cost(top) + 0.002, `rain costs the five best ${(cost(top) * 100).toFixed(2)}% and the five weakest ${(cost(low) * 100).toFixed(2)}%`);
  console.log(`      rain costs the five best wet drivers ${(cost(top) * 100).toFixed(2)}% of a lap and the five weakest ${(cost(low) * 100).toFixed(2)}%`);
});

ok('the radio is honest about the weather, and a planned stop never fits a tyre for the wrong weather', () => {
  // rain from about lap 4 of 10; the player gives no orders, so both cars only make their planned stop
  const race = createRace(config({ circuitId: 'spa', laps: 10, seed: 3, weather: wx([[-0.3, 0], [0.28, 0], [0.4, 0.55], [1.5, 0.55]]) })), R = race.R;
  let early = null, late = null;
  while (!race.done) {
    race.step(0.25);
    for (const c of R.cars) if (c.isPlayer && c.advice && c.advice.cross === 'I' && R.wx.line < WX.CROSSOVER.slickInter && !c.out) { if (!c.advice.soon || /now/.test(c.advice.text)) early = `${c.driverId}: "${c.advice.text}" with the track at ${R.wx.line.toFixed(2)}`; else late = c.advice.text; }
  }
  assert.equal(early, null, 'no "intermediates now" while the track is still dry');
  assert.ok(late && /within a lap/.test(late), 'the engineer warns a lap ahead instead');
  const res = race.result(), mine = res.stops.filter(x => x.driverId === 'hamilton' || x.driverId === 'leclerc');
  assert.ok(mine.length >= 2 && mine.every(x => x.to === 'I' || x.to === 'W'), `planned stops went to rain tyres (${mine.map(x => x.driverId + ' lap ' + x.lap + ' ' + x.from + ' to ' + x.to).join(', ')})`);
  console.log(`      ${mine.map(x => x.driverId + ' lap ' + x.lap + ' ' + x.from + ' to ' + x.to).join(', ')}; advice a lap ahead: "${late}"`);
});

// a race that starts on a wet track and dries: rain until about a fifth of the distance
const CLEARING = [[-0.3, 0.24], [0.16, 0.24], [0.21, 0], [1.5, 0]];
function watchRace(race, each) {
  const R = race.R, log = { radio: [], pitLine: {}, advice: {} }; let nR = 0;
  while (!race.done) {
    race.step(0.25);
    for (const r of R.radio.filter(r => r.id > nR).reverse()) { nR = Math.max(nR, r.id); log.radio.push({ lap: R.lap, driverId: r.driverId, text: r.text }); if (each) each(r); }
    for (const c of R.cars) if (c.isPlayer) {
      if (c.inPit && !c.wasIn) (log.pitLine[c.driverId] = log.pitLine[c.driverId] || []).push({ lap: c.lapsDone + 1, line: R.wx.line });
      c.wasIn = c.inPit;
      if (c.advice && c.advice.cross === 'slick' && !log.advice[c.driverId]) log.advice[c.driverId] = { lap: c.lapsDone + 1, left: R.N - (c.lapsDone + 1), fit: c.advice.crossCompound, text: c.advice.text, rate: c.rate };
    }
  }
  return log;
}
const aiSwitch = (res) => { const laps = res.stops.filter(x => !['leclerc', 'hamilton'].includes(x.driverId) && x.from === 'I' && WX.isSlick(x.to)).map(x => x.lap).sort((a, b) => a - b); return laps[laps.length >> 1]; };

ok('a car the pit wall ignores is brought in as a last resort, and the crossover advice names the slick that reaches the flag', () => {
  // the plan is intermediates to the flag, and after that the player gives no orders at all
  const oneSet = (r) => { for (const id of ['leclerc', 'hamilton']) { assert.equal(r.command({ type: 'plan', driverId: id, stints: [{ compound: 'I', laps: 11 }] }), true); assert.equal(car(r, id).plan.length, 1, 'no stop in the plan'); } return r; };
  const race = oneSet(createRace(config({ circuitId: 'spa', laps: 11, seed: 3, weather: wx(CLEARING) })));
  const log = watchRace(race), res = race.result(), ai = aiSwitch(res);
  for (const id of ['leclerc', 'hamilton']) {
    const a = log.advice[id]; assert.ok(a, `${id}: the engineer called the crossover`);
    assert.ok(WX.isSlick(a.fit), `the advice names a slick: ${a.fit}`);
    assert.ok(a.left * a.rate <= SIM.tyreModel[a.fit].life * 1.06, `${a.fit} reaches the flag from lap ${a.lap}`);
    assert.ok(a.text.includes(SIM.tyreModel[a.fit].name || '') && !/slicks/.test(a.text), `the hint says which: "${a.text}"`);
    const r = row(res, id); if (r.status !== 'FIN') continue;
    const stop = res.stops.find(x => x.driverId === id);
    assert.ok(stop && WX.isSlick(stop.to), `${id} was brought in for slicks`);
    assert.ok(stop.lap >= ai && stop.lap <= ai + 2, `${id} stopped on lap ${stop.lap}, the field on lap ${ai}: late, not lost`);
    assert.ok(log.radio.some(x => x.driverId === id && /^No call from the pit wall\. Boxing this lap for \w+s\. Cancel the stop to stay out\.$/.test(x.text)), 'the radio says what the crew is doing');
    assert.ok(log.radio.filter(x => x.driverId === id && /Your call/.test(x.text)).length <= 4, 'the call is repeated once a lap, not twice');
    assert.ok(r.pos <= 16, `${id} finished P${r.pos}`);
  }
  console.log(`      field to slicks on lap ${ai}; ${['leclerc', 'hamilton'].map(id => { const st = res.stops.find(x => x.driverId === id); return st ? `${id} lap ${st.lap} to ${st.to}, P${row(res, id).pos}` : id + ' no stop'; }).join('; ')}; hint "${log.advice.leclerc.text}"`);

  // the stop can be cancelled, and the crew does not ask twice in the same stint
  const again = oneSet(createRace(config({ circuitId: 'spa', laps: 11, seed: 3, weather: wx(CLEARING) }))); let cancelled = 0;
  const log2 = watchRace(again, (r) => { if (r.driverId === 'leclerc' && /^No call from the pit wall/.test(r.text)) { assert.equal(again.command({ type: 'cancelBox', driverId: 'leclerc' }), true); cancelled++; } });
  assert.equal(cancelled, 1, 'asked once'); assert.equal(again.result().stops.filter(x => x.driverId === 'leclerc').length, 0, 'the car stayed out as ordered');
  assert.ok(log2.radio.length > 0);

  // a dry race: tyres run far past their life with no stop planned
  const dry = createRace(config({ circuitId: 'sakhir', pct: 50, seed: 5 })), c = toLap(dry, 'leclerc', 1);
  assert.equal(dry.command({ type: 'plan', driverId: 'leclerc', stints: [{ compound: c.tyre.compound, laps: 99 }] }), true); assert.equal(c.plan.length, 1);
  const log3 = watchRace(dry), r3 = row(dry.result(), 'leclerc');
  if (r3.status === 'FIN') { assert.ok(r3.pits >= 1, 'brought in when the tyres were finished'); assert.ok(log3.radio.some(x => x.driverId === 'leclerc' && /^No call from the pit wall/.test(x.text))); }
});

ok("the player's default plan follows the forecast on a wet start, and a stop planned for the weather waits for the weather", () => {
  const forecast = (dryFrom) => [{ t0: 0, t1: 1000 * dryFrom, rain: 0.22, chance: 0.9 }, { t0: 1000 * dryFrom, t1: 1000, rain: 0, chance: 0.1 }];
  // the forecast is right
  const good = createRace(config({ circuitId: 'spa', laps: 11, seed: 3, weather: { dur: 1000, forecast: forecast(0.2), actual: { keys: CLEARING } } }));
  for (const id of ['leclerc', 'hamilton']) {
    const p = car(good, id).plan; assert.equal(p.length, 2, `${id}: ${JSON.stringify(p)}`); assert.equal(p[0].compound, 'I'); assert.ok(WX.isSlick(p[1].compound));
    assert.ok(p[0].laps >= 2 && p[0].laps <= 5, `stop planned for lap ${p[0].laps}`);
  }
  const lg = watchRace(good), rg = good.result(), ai = aiSwitch(rg);
  for (const id of ['leclerc', 'hamilton']) {
    if (row(rg, id).status !== 'FIN') continue;
    const st = rg.stops.filter(x => x.driverId === id); assert.equal(st.length, 1); assert.ok(WX.isSlick(st[0].to));
    assert.ok(Math.abs(st[0].lap - ai) <= 1, `${id} stopped on lap ${st[0].lap} with no order, the field on lap ${ai}`);
    assert.ok(lg.pitLine[id][0].line < WX.CROSSOVER.slickInter + 0.04, `track at the stop: ${lg.pitLine[id][0].line.toFixed(2)}`);
    assert.ok(!lg.radio.some(x => x.driverId === id && /^No call from the pit wall/.test(x.text)), 'no last resort needed');
  }
  // the forecast is wrong: it promised a dry track from a fifth of the distance, the rain stays until half distance
  const late = createRace(config({ circuitId: 'spa', laps: 11, seed: 3, weather: { dur: 1000, forecast: forecast(0.2), actual: { keys: [[-0.3, 0.3], [0.5, 0.3], [0.55, 0], [1.5, 0]] } } }));
  const planned = car(late, 'leclerc').plan[0].laps, ll = watchRace(late), rl = late.result();
  for (const id of ['leclerc', 'hamilton']) {
    if (row(rl, id).status !== 'FIN') continue;
    const st = rl.stops.filter(x => x.driverId === id && WX.isSlick(x.to)); assert.equal(st.length, 1, `${id}: one stop for slicks`);
    assert.ok(st[0].lap > planned + 1, `the stop moved from lap ${planned} to lap ${st[0].lap}`);
    for (const pl of ll.pitLine[id]) assert.ok(pl.line < WX.CROSSOVER.slickInter + 0.04, `no slicks on a wet track: ${pl.line.toFixed(2)} on lap ${pl.lap}`);
    assert.ok(ll.radio.some(x => x.driverId === id && /the track is not ready\. We stay out until it is\./.test(x.text)), 'the engineer says why');
    assert.equal(ll.radio.filter(x => x.driverId === id && /the track is not ready/.test(x.text)).length, 1, 'and says it once, not every lap');
    assert.ok(ll.radio.some(x => x.driverId === id && /^The track is ready\. Box this lap for /.test(x.text)), 'and calls the stop when the track is there');
  }
  { const a = rl.stops.find(x => x.driverId === 'leclerc' && WX.isSlick(x.to)), b = rl.stops.find(x => x.driverId === 'hamilton' && WX.isSlick(x.to));
    if (a && b) { assert.equal(Math.abs(a.lap - b.lap), 1, `the two cars stop a lap apart (laps ${a.lap} and ${b.lap})`); assert.ok(ll.radio.some(x => /is in the box this lap\. We stop next lap, no queue\./.test(x.text))); } }
  // the forecast is badly wrong: the dry track never comes. The stop keeps waiting and is dropped at the end; no late stop for the same tyre
  const never = createRace(config({ circuitId: 'spa', laps: 11, seed: 3, weather: { dur: 1000, forecast: forecast(0.2), actual: { keys: [[-0.3, 0.5], [1.5, 0.5]] } } }));
  const ln = watchRace(never), rn = never.result(); assert.equal(rn.conditions, 'wet');
  for (const id of ['leclerc', 'hamilton']) {
    if (row(rn, id).status !== 'FIN') continue;
    assert.equal(rn.stops.filter(x => x.driverId === id).length, 0, `${id}: no stop`); assert.deepEqual(row(rn, id).tyres, ['I']);
    assert.ok(ln.radio.some(x => x.driverId === id && x.text === 'The track never came to us. No stop: we finish on these Intermediates.'));
    assert.ok(row(rn, id).pos <= 10, `${id} P${row(rn, id).pos}`);
  }
  console.log(`      forecast right: plan ${JSON.stringify(car(good, 'leclerc').plan.map(x => x.compound + x.laps))}, field on lap ${ai}; forecast wrong: stop moved from lap ${planned} to lap ${rl.stops.filter(x => x.driverId === 'leclerc').map(x => x.lap).join(', ')}`);
});

ok('rain all the way: one set nursed to the flag by default, a fresh set at half distance only when one cannot last', () => {
  const rain = wx([[-0.3, 0.55], [1.5, 0.55]]), life = (c) => SIM.tyreModel[c.tyre.compound].life;
  let races = 0, places = 0, worst = 0;
  // seeds with one safety car or more, as most wet races here have: with none the set ends past its life and that is still quicker than a stop
  for (const seed of [1, 12]) {
    const race = createRace(config({ circuitId: 'montreal', pct: 25, seed, weather: rain })), N = race.R.N;
    for (const id of ['leclerc', 'hamilton']) { const c = car(race, id); assert.deepEqual(c.plan.map(x => x.compound + x.laps), ['I' + N], 'one set, like the rest of the field'); assert.equal(c.pace, 'conserve', 'nursed from the start'); }
    const log = watchRace(race, () => { for (const id of ['leclerc', 'hamilton']) { const c = car(race, id); if (!c.out && !c.finished) worst = Math.max(worst, c.tyre.eff / life(c)); } });
    const res = race.result(); assert.equal(res.conditions, 'wet');
    for (const id of ['leclerc', 'hamilton']) {
      assert.ok(log.radio.some(x => x.driverId === id && x.text === 'The plan is one set of Intermediates to the flag. Pace is on Conserve to make them last.'), 'the engineer says why the pace is on Conserve');
      const r = row(res, id); if (r.status !== 'FIN') continue;
      races++; places += r.pos; assert.deepEqual(r.tyres, ['I']); assert.ok(r.pos <= 10, `${id} with no orders finished P${r.pos}`);
      assert.ok(!log.radio.some(x => x.driverId === id && /^No call from the pit wall/.test(x.text)), 'no last resort needed');
    }
  }
  assert.ok(worst < 1.2, `the sets lasted (${worst.toFixed(2)} of their life at worst)`); assert.ok(races >= 2 && places / races <= 6.5, `average finish P${(places / races).toFixed(1)}`);
  // the player's own pace order stands, and a stop ends the nursing
  const own = createRace(config({ circuitId: 'montreal', pct: 25, seed: 4, weather: rain })), c = car(own, 'leclerc');
  assert.equal(own.command({ type: 'pace', driverId: 'leclerc', mode: 'push' }), true); toLap(own, 'leclerc', 2); assert.equal(c.pace, 'push');
  const h = car(own, 'hamilton'); assert.equal(own.command({ type: 'box', driverId: 'hamilton', compound: 'I', when: 'now' }), true);
  while (!own.done && h.stops < 1 && !h.out) own.step(0.25);
  if (!h.out) assert.equal(h.pace, 'balanced', 'fresh tyres: back to the normal pace');
  // lighter rain wears the intermediate faster: one set cannot last even nursed, so the plan has a second set and the two cars stop a lap apart
  const light = createRace(config({ circuitId: 'montreal', pct: 25, seed: 4, weather: wx([[-0.3, 0.22], [1.5, 0.22]]) })), N = light.R.N;
  const plans = ['leclerc', 'hamilton'].map(id => car(light, id).plan);
  for (const p of plans) { assert.equal(p.length, 2, JSON.stringify(p)); assert.ok(p.every(x => x.compound === 'I')); assert.equal(p[0].laps + p[1].laps, N); assert.ok(Math.abs(p[0].laps - N / 2) <= 1.5); }
  assert.equal(Math.abs(plans[0][0].laps - plans[1][0].laps), 1, 'a lap apart, no double stack'); assert.equal(car(light, 'leclerc').pace, 'balanced');
  // the sprint is a third of the distance: one set at the normal pace
  const sprint = createRace(config({ type: 'sprint', circuitId: 'montreal', laps: 23, seed: 4, weather: rain }));
  assert.equal(car(sprint, 'leclerc').plan.length, 1); assert.equal(car(sprint, 'leclerc').pace, 'balanced');
  console.log(`      no orders at Montreal in the rain: one set, Conserve, average finish P${(places / races).toFixed(1)} from the second row, tyres at ${Math.round(worst * 100)}% of their life at worst; light rain plan ${plans.map(p => p.map(x => x.compound + x.laps).join(' ')).join(' and ')}`);
});

console.log(`\n${n} weather checks passed`);
