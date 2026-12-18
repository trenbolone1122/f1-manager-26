// F1 Manager 26: practice, qualifying, sprint qualifying and the sprint. Run: node tests/fm_race_engineer-weekend.mjs
import assert from 'node:assert/strict';
import { SIM, createRace, simulateSession, config, wx, car } from './fm_race_engineer-helpers.mjs';
import * as WK from '../js/race/weekend.js';
import * as WX from '../js/race/weather.js';

let n = 0; const ok = (name, f) => { f(); n++; console.log('ok  ' + name); };
const timed = (type, o = {}) => { const c = config({ type, circuitId: 'silverstone', seed: 4, ...o }); delete c.laps; return c; };
const ids = (seg) => seg.times.map(x => x.driverId);

function checkKnockout(res, names) {
  assert.equal(res.completed, true); assert.equal(res.classification.length, 22);
  assert.deepEqual(res.segments.map(s => s.name), names);
  const [s1, s2, s3] = res.segments, cl = res.classification;
  assert.equal(s1.times.length, 22); assert.equal(s2.times.length, 16); assert.equal(s3.times.length, 10);
  for (const s of res.segments) { const t = s.times.map(x => x.time).filter(x => x != null); assert.deepEqual(t, [...t].sort((a, b) => a - b), `${s.name} is sorted by time`); }
  // the six slowest of each segment go no further and keep their places
  assert.deepEqual(ids(s1).slice(16), cl.slice(16).map(r => r.driverId), 'P17 to P22 are the cars out in the first segment');
  assert.deepEqual(ids(s2).slice(10), cl.slice(10, 16).map(r => r.driverId), 'P11 to P16 are the cars out in the second');
  assert.deepEqual(ids(s3), cl.slice(0, 10).map(r => r.driverId), 'the top ten is the order of the last segment');
  assert.ok(ids(s2).every(id => ids(s1).slice(0, 16).includes(id)) && ids(s3).every(id => ids(s2).slice(0, 10).includes(id)));
  cl.forEach((r, i) => { assert.equal(r.pos, i + 1); assert.equal(r.q3 != null, i < 10 && r.q3 != null); if (i >= 10) assert.equal(r.q3, null); if (i >= 16) assert.equal(r.q2, null); });
  assert.equal(res.fastestLap.time, Math.min(...cl.map(r => r.best).filter(Boolean)));
  for (const txt of ['Out in', 'under way', 'Chequered']) assert.ok(res.events.some(e => e.text.includes(txt)), `an event says "${txt}"`);
}

ok('qualifying: Q1, Q2 and Q3 knock out six, six and set the top ten; quick cars at the front', () => {
  const t0 = Date.now(), res = simulateSession(timed('quali')), ms = Date.now() - t0;
  checkKnockout(res, ['Q1', 'Q2', 'Q3']);
  assert.ok(ms < 5000, `qualifying simulated in ${ms} ms`);
  const info = SIM.circuitInfo('silverstone'), pole = res.classification[0];
  assert.ok(Math.abs(pole.best / info.lap - 1) < 0.012, `pole ${pole.best} against a target of ${info.lap}`);
  assert.ok(res.classification[21].best / pole.best < 1.045, 'the back of the grid is within 4.5 percent');
  assert.ok(res.classification.filter(r => r.q1 != null).length >= 20, 'nearly everyone sets a time');
  // pace order: the mean grid place of the three quickest cars beats that of the three slowest
  const es = config().entries, ref = Object.fromEntries(es.map(e => [e.driverId, WK.referenceLap('silverstone', e)]));
  const order = es.map(e => e.driverId).sort((a, b) => ref[a] - ref[b]), pos = (id) => res.classification.find(r => r.driverId === id).pos;
  const front = order.slice(0, 4).reduce((a, id) => a + pos(id), 0) / 4, back = order.slice(-4).reduce((a, id) => a + pos(id), 0) / 4;
  assert.ok(front < 7 && back > 15, `the four quickest cars average P${front}, the four slowest P${back}`);
  assert.ok(res.classification.slice(0, 10).every(r => r.tyres.includes('S')), 'the top ten ran Softs');
  // the same seed gives the same grid, another seed a different one
  assert.deepEqual(simulateSession(timed('quali')).classification.map(r => [r.driverId, r.best]), res.classification.map(r => [r.driverId, r.best]));
  assert.notDeepEqual(simulateSession(timed('quali', { seed: 5 })).classification.map(r => r.best), res.classification.map(r => r.best));
  console.log(`      ${ms} ms: pole ${pole.driverId} ${pole.best.toFixed(3)}, P10 +${res.classification[9].gap}, P22 +${res.classification[21].gap}`);
});

ok('sprint qualifying: Mediums in SQ1 and SQ2, Softs in SQ3', () => {
  const res = simulateSession(timed('sprintQuali'));
  checkKnockout(res, ['SQ1', 'SQ2', 'SQ3']);
  assert.ok(res.classification.slice(10).every(r => r.tyres.every(t => t === 'M')), 'cars out before SQ3 only ran Mediums');
  assert.ok(res.classification.slice(0, 10).every(r => r.tyres.includes('M') && r.tyres.includes('S') && !r.tyres.includes('H')), 'the top ten ran Mediums then Softs');
  assert.deepEqual(WK.qualifyingFormat(22, true).map(s => s.compound), ['M', 'M', 'S']);
  assert.deepEqual(WK.qualifyingFormat(22).map(s => [s.name, s.cars, s.through, s.out]), [['Q1', 22, 16, 6], ['Q2', 16, 10, 6], ['Q3', 10, 0, 0]]);
});

ok('track evolution: a lap at the end of Q1 beats the same lap at the start; a wet session is slower and on rain tyres', () => {
  const first = [], last = [];
  for (const seed of [11, 12, 13, 14, 15, 16]) for (const late of [false, true]) {
    const race = createRace(timed('quali', { seed })), R = race.R, c = car(race, 'leclerc');
    let sent = false, best = null;
    while (!race.done) {
      race.step(0.5); const s = race.snapshot().session;
      if (s.index > 0 || s.between) break;
      if (c.q.pub.best != null) best = c.q.pub.best;
      if (!sent && (late ? s.clock < 250 : s.clock < s.length - 5)) sent = race.command({ type: 'sendOut', driverId: 'leclerc', compound: 'S', laps: 1 });
    }
    assert.ok(sent, 'the send-out was accepted');
    if (best != null) (late ? last : first).push(best);
  }
  const m = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  assert.ok(first.length >= 4 && last.length >= 4, 'laps were set early and late');
  assert.ok(m(last) < m(first) - 0.05, `first run ${m(first).toFixed(3)}, last-minute run ${m(last).toFixed(3)}`);
  const snap = createRace(timed('quali', { seed: 6 })).snapshot();
  assert.ok(snap.session && snap.session.segments === 3 && snap.session.segment === 'Q1' && snap.session.length === 18 * 60, 'the snapshot carries the session clock');
  assert.ok(snap.cars.every(c => c.q && c.q.sets && c.q.state === 'garage'), 'each car reports its state and tyre sets');
  const dry = simulateSession(timed('quali', { seed: 7 })), wet = simulateSession(timed('quali', { seed: 7, weather: wx([[-0.3, 0.5], [1.5, 0.5]]) }));
  assert.equal(wet.conditions, 'wet');
  assert.ok(wet.classification[0].best > dry.classification[0].best * 1.06, `wet pole ${wet.classification[0].best} against dry ${dry.classification[0].best}`);
  assert.ok(wet.classification.filter(r => r.best).every(r => r.tyres.every(t => t === 'I' || t === 'W')), 'nobody runs slicks in the rain');
  console.log(`      the track is worth ${(m(first) - m(last)).toFixed(3)} s between the first and the last minute of Q1; wet pole is ${(100 * (wet.classification[0].best / dry.classification[0].best - 1)).toFixed(1)}% slower than dry`);
});

ok('qualifying commands: send a car out on a chosen tyre, call it in, the lap counts', () => {
  const race = createRace(timed('quali', { seed: 8 })), R = race.R, c = car(race, 'leclerc');
  race.step(5);
  assert.equal(race.command({ type: 'sendOut', driverId: 'leclerc', compound: 'S', laps: 1 }), true);
  let left = false, timeSet = null;
  while (!race.done && R.t < 420) { race.step(0.5); if (!c.inPit) left = true; if (c.q.pub.best != null && timeSet == null) timeSet = R.t; }
  assert.ok(left, 'the car left the garage'); assert.ok(timeSet != null, 'and set a time');
  const q = race.snapshot().cars.find(x => x.driverId === 'leclerc').q;
  assert.ok(q.best > SIM.circuitInfo('silverstone').lap * 0.985 && q.best < SIM.circuitInfo('silverstone').lap * 1.05, `leclerc's lap: ${q.best}`);
  assert.ok(q.laps >= 1 && q.sets && q.sets.S != null);
  const res = race.finish();
  assert.equal(res.completed, true); assert.ok(res.classification.find(r => r.driverId === 'leclerc').q1 != null);
});

ok('practice: programmes build setup, tyre data and track knowledge, and that prep is worth lap time and tyre life', () => {
  const t0 = Date.now(), res = simulateSession(timed('practice')), ms = Date.now() - t0;
  assert.equal(res.completed, true); assert.ok(ms < 5000);
  const prep = res.prep;
  assert.equal(Object.keys(prep).length, 22);
  for (const id in prep) for (const k of ['setup', 'tyreData', 'knowledge']) assert.ok(prep[id][k] >= 0 && prep[id][k] <= 1, `${id} ${k} ${prep[id][k]}`);
  assert.ok(Object.values(prep).every(p => p.setup > 0.3 && p.knowledge > 0.3), 'an hour of running leaves every car prepared');
  assert.ok(res.classification.every(r => r.laps >= 8 && r.laps <= 45), 'sensible lap counts');
  assert.ok(Array.isArray(res.rookie));
  // programmes: an all-setup hour gives more setup than a race-sim hour, which gives more tyre data
  const run = (programme) => {
    const race = createRace(timed('practice', { seed: 9 })), c = car(race, 'leclerc'); let sent = 0;
    while (!race.done && race.t < 2400) { race.step(1); if (c.q.pub.state === 'garage' && race.command({ type: 'programme', driverId: 'leclerc', programme })) sent++; }
    assert.ok(sent >= 2, `${programme}: the car went out ${sent} times`);
    return race.snapshot().cars.find(x => x.driverId === 'leclerc').q;
  };
  const a = run('setup'), b = run('raceSim');
  assert.ok(a.prep && b.prep, 'the snapshot shows prep building');
  assert.ok(a.prep.setup > b.prep.setup && b.prep.tyreData > a.prep.tyreData, `setup run ${JSON.stringify(a.prep)}, race sim ${JSON.stringify(b.prep)}`);
  // what it is worth
  const good = WK.prepEffect({ setup: 1, knowledge: 1, tyreData: 1 }), bad = WK.prepEffect({ setup: 0, knowledge: 0, tyreData: 0 }), none = WK.prepEffect(null);
  assert.ok(good.pace < 0 && bad.pace > 0 && none.pace === 0 && good.wear < 1 && bad.wear > 1 && none.wear === 1);
  const lap = (p) => { const c = config({ type: 'quali', circuitId: 'monza', seed: 3 }); delete c.laps; c.prep = { leclerc: p }; return simulateSession(c).classification.find(r => r.driverId === 'leclerc'); };
  const fast = [lap({ setup: 1, knowledge: 1, tyreData: 1 }).q1], slow = lap({ setup: 0, knowledge: 0, tyreData: 0 }).q1;
  assert.ok(fast[0] < slow, `with full prep ${fast[0]}, with none ${slow}`);
  assert.deepEqual(WK.practicePlan().map(p => p.id), ['setup', 'raceSim', 'qualiSim', 'tyreData']);
  console.log(`      ${ms} ms; full prep is worth ${(slow - fast[0]).toFixed(3)} s a lap at Monza in Q1`);
});

ok('the sprint: a third distance, no mandatory stop, points to eight', () => {
  const info = SIM.circuitInfo('silverstone'), laps = info.sprintLaps || Math.round(info.laps / 3);
  const res = simulateSession(config({ type: 'sprint', circuitId: 'silverstone', seed: 4, laps }));
  assert.equal(res.type, 'sprint'); assert.equal(res.laps, laps); assert.equal(res.completed, true);
  const fin = res.classification.filter(r => r.status === 'FIN');
  assert.deepEqual(fin.slice(0, 9).map(r => r.points), [8, 7, 6, 5, 4, 3, 2, 1, 0]);
  assert.ok(fin.filter(r => r.pits === 0).length >= fin.length - 4, 'almost nobody stops in a sprint');
  assert.ok(!res.classification.some(r => r.status === 'DSQ'), 'one compound is legal in a sprint');
  const grid = ['hamilton', 'leclerc'];
  const res2 = simulateSession(config({ type: 'sprint', circuitId: 'silverstone', seed: 4, laps, grid }));
  assert.equal(res2.classification.find(r => r.driverId === 'hamilton').grid, 1); assert.equal(res2.classification.find(r => r.driverId === 'leclerc').grid, 2);
});

ok('weekend helpers: allocation, send-out advice, the weekend forecast feeds every session', () => {
  assert.deepEqual(WK.tyreAllocation('quali'), { S: 5, M: 1, H: 0, I: 3, W: 2 });
  const late = WK.runAdvice({ clock: 130, lapTime: 88, sets: { S: 2 }, wetness: 0, segment: 2 }), early = WK.runAdvice({ clock: 900, lapTime: 88, sets: { S: 2 }, wetness: 0, segment: 0 });
  assert.equal(late.compound, 'S'); assert.equal(typeof late.text, 'string'); assert.ok(late.text.length > 0 && !/[!\u2014]/.test(late.text + early.text));
  assert.equal(WK.runAdvice({ clock: 600, wetness: 0.4, sets: { I: 2 } }).compound, 'I'); assert.equal(WK.runAdvice({ clock: 600, wetness: 0.9, sets: { W: 2 } }).compound, 'W');
  assert.equal(WK.runAdvice({ clock: 600, sprint: true, segment: 0, sets: { M: 2 } }).compound, 'M');
  const ww = WK.weekendWeather({ circuitId: 'spa', date: '2026-07-19', seed: 12, sessions: ['practice', 'quali', 'race'] });
  for (const id of ['practice', 'quali', 'race']) {
    const w = WK.sessionWeather(ww, id);
    assert.ok(w && Array.isArray(w.forecast) && w.forecast.length >= 3 && typeof w.summary === 'string' && w.summary.length > 0, `${id}: forecast and summary`);
    for (const f of w.forecast) assert.ok(f.t1 > f.t0 && f.rain >= 0 && f.rain <= 1 && f.chance >= 0 && f.chance <= 1);
    assert.ok(w.actual && Array.isArray(w.actual.keys));
  }
  assert.deepEqual(WK.weekendWeather({ circuitId: 'spa', date: '2026-07-19', seed: 12, sessions: ['race'] }), WK.weekendWeather({ circuitId: 'spa', date: '2026-07-19', seed: 12, sessions: ['race'] }));
  assert.ok(WK.rainChance('spa', 7) > WK.rainChance('sakhir', 4), 'Spa in July is wetter than Sakhir in April');
  const res = simulateSession({ ...config({ circuitId: 'spa', pct: 25, seed: 12 }), weather: WK.sessionWeather(ww, 'race') });
  assert.equal(res.completed, true); assert.ok(['dry', 'mixed', 'wet'].includes(res.conditions));
  assert.throws(() => simulateSession(config({ type: 'qualifying' })), /unknown session type/);
});

// two rain spells in an hour: dry, rain from 20%, dry again from 45%, rain again from 72%
const SPELLS = [[-0.3, 0], [0.2, 0], [0.24, 0.42], [0.4, 0.42], [0.45, 0], [0.72, 0], [0.76, 0.5], [1.5, 0.5]];
function watch(type, runs, until = 3700) {
  const c0 = timed(type, { circuitId: 'albert-park', weather: wx(SPELLS) });
  const race = createRace(c0), R = race.R, me = car(race, 'leclerc');
  const out = { events: [], radio: [], bad: [], outLaps: 0 }; let nE = 0, nR = 0, sent = 0;
  while (!race.done && R.t < until) {
    race.step(0.5); const s = race.snapshot(), pc = s.cars.find(x => x.driverId === 'leclerc');
    const run = runs[sent];
    if (run && pc.q.state === 'garage' && !s.session.between && R.t >= run.at && race.command({ type: 'sendOut', driverId: 'leclerc', compound: run.compound, laps: 3 })) sent++;
    if (pc.q.state === 'out') { out.outLaps++; if (pc.sectors.some(v => v != null)) out.bad.push([R.t, 'out lap', pc.sectors.join('/')]); }
    if (pc.sectors.some(v => v != null && (v > 60 || v < 10))) out.bad.push([R.t, pc.q.state, pc.sectors.join('/')]);
    for (const e of R.allEvents.slice(nE)) if (e.type === 'weather') out.events.push({ t: R.t, text: e.text, line: R.wx.line }); nE = R.allEvents.length;
    for (const r of s.radio.filter(r => r.id > nR && r.driverId === 'leclerc').reverse()) { out.radio.push({ t: R.t, text: r.text, state: me.q.pub.state, tyre: me.tyre.compound, line: R.wx.line }); nR = Math.max(nR, r.id); }
  }
  out.sent = sent; return out;
}
const has = (list, re) => list.find(x => re.test(x.text));

ok('timed sessions: no sector times on an out lap, and never a time that includes the garage', () => {
  // the reported case: a run on Softs, ten minutes in the garage, then out again on Intermediates
  const w = watch('practice', [{ at: 0, compound: 'S' }, { at: 700, compound: 'S' }, { at: 1500, compound: 'I' }]);
  assert.equal(w.sent, 3, 'three runs were sent'); assert.ok(w.outLaps > 200, 'the car spent real time on out laps');
  assert.deepEqual(w.bad, [], 'sectors are blank until a flying lap starts and are always real sector times');
  const q = watch('quali', [{ at: 0, compound: 'S' }, { at: 700, compound: 'S' }, { at: 1500, compound: 'I' }]);
  assert.ok(q.sent >= 2 && q.outLaps > 100); assert.deepEqual(q.bad, []);
});

ok('timed sessions: race control and the engineer report rain arriving, the crossover and the track drying', () => {
  for (const type of ['practice', 'quali']) {
    const w = watch(type, [{ at: 0, compound: 'S' }, { at: 700, compound: 'S' }, { at: 1500, compound: 'I' }]);
    const arrive = has(w.events, /Rain is reaching the circuit/), wet = has(w.events, /intermediate conditions/), stop = has(w.events, /rain has stopped/), dry = has(w.events, /dry enough for slicks/);
    assert.ok(arrive && wet && stop && dry, `${type}: race control covers rain, wet track, rain stopping and slicks again`);
    assert.ok(arrive.t < wet.t && wet.t < stop.t && stop.t < dry.t, 'in that order');
    assert.ok(arrive.line < 0.05 && wet.line > 0.15 && dry.line < 0.2, 'each message matches the track at that moment');
    const coming = has(w.radio, /Rain is coming\. Too wet for slicks in about \d+ minutes?/), now = has(w.radio, /The track is wet now\. Intermediates are the tyre/);
    const drying = has(w.radio, /line is drying\. Slicks in about \d+ minutes?/), slicks = has(w.radio, /ready for slicks/);
    assert.ok(coming && now && drying && slicks, `${type}: the engineer covers the same story for the player's car`);
    assert.ok(coming.t < arrive.t, 'the warning comes before the rain'); assert.ok(coming.line < 0.05 && now.line > 0.15);
    if (type === 'quali') assert.match(coming.text, /A lap now will be worth more than a lap later/);
    // a car sent out on Softs on a wet track is told so, and only while it is on the wrong tyre
    const wrong = w.radio.filter(r => /wrong tyre/.test(r.text));
    if (type === 'practice') assert.ok(wrong.length >= 1 && wrong.length <= 4, `wrong tyre calls: ${wrong.length}`);
    for (const r of wrong) { assert.equal(r.tyre, 'S'); assert.ok(r.line > 0.2, 'only on a track that is wet'); assert.match(r.text, /Box this lap for Intermediates/); }
    for (let i = 1; i < wrong.length; i++) assert.ok(wrong[i].t - wrong[i - 1].t >= 240, 'not nagging');
    for (const r of w.radio) assert.ok(!/[\u2014!]/.test(r.text), r.text);
  }
  // a dry session says nothing about weather
  const d = createRace(timed('practice', { circuitId: 'albert-park' })); while (!d.done && d.R.t < 1500) d.step(0.5);
  assert.equal(d.R.allEvents.filter(e => e.type === 'weather').length, 0);
});

ok('forecast label: a session that starts in the rain or on a wet track is never called dry', () => {
  let wetStarts = 0;
  for (const circuitId of ['spa', 'silverstone', 'interlagos']) for (let seed = 1; seed <= 150; seed++) {
    const ww = WX.weekendWeather({ circuitId, date: '2026-07-19', seed, sessions: [{ id: 'quali', type: 'quali' }, { id: 'race', type: 'race' }] });
    for (const id of ['quali', 'race']) {
      const w = WX.sessionWeather(ww, id), now = WX.rainAtKeys(w.actual.keys, 0), before = WX.rainAtKeys(w.actual.keys, -0.04);
      if (now <= 0.03 && before <= 0.03) continue;
      wetStarts++; assert.ok(!/^Dry/.test(w.summary), `${circuitId} ${seed} ${id}: ${w.summary}`);
      if (now > 0.03) assert.ok(w.forecast[0].chance >= 0.9 && w.forecast[0].rain > 0, 'the first forecast slot shows the rain that is falling');
    }
  }
  assert.ok(wetStarts > 40, `enough wet starts in the sample: ${wetStarts}`);
});

ok('wet qualifying is not a red flag festival: on the right tyre crashes are rare, one stoppage a segment at most', () => {
  const WET = wx([[-0.3, 0.9], [1.5, 0.9]]); let reds = 0, sessions = 0, worstSeg = 0, lateLaps = 0, radio = 0;
  for (const circuitId of ['albert-park', 'monaco']) for (let seed = 1; seed <= 5; seed++) {
    const race = createRace(timed('quali', { circuitId, seed, weather: WET, autoPlayer: true })), R = race.R; let nE = 0, nR = 0; const seg = [0, 0, 0], gone = {};
    while (!race.done) {
      race.step(0.5);
      for (const e of R.allEvents.slice(nE)) if (e.type === 'red') seg[R.session.index]++; nE = R.allEvents.length;
      // a car that has crashed sets no more laps in that segment
      for (const c of R.cars) { if (!c.out) continue; const g = gone[c.driverId] || (gone[c.driverId] = { seg: R.session.index, laps: c.q.laps, best: c.q.best }); if (g.seg === R.session.index && (c.q.laps !== g.laps || c.q.best !== g.best)) lateLaps++; }
      // the position on the radio is the position on the tower
      for (const r of R.radio.filter(r => r.id > nR)) { nR = Math.max(nR, r.id); const m = /^\d:\d\d\.\d+\. P(\d+)( of (\d+) so far)?/.exec(r.text); if (!m) continue;
        const me = R.byId[r.driverId]; if (me.q.best == null || !r.text.startsWith(R.fmtLap(me.q.best))) continue;          // the segment ended in the same half second
        radio++; const ahead = R.cars.filter(o => !o.q.elim && o.q.best != null && o.q.best < me.q.best).length, board = R.cars.filter(o => !o.q.elim && o.q.best != null).length;
        // (other cars can cross the line in the same half second: they can only push the car down and add to the board)
        const later = ahead + 1 - +m[1]; assert.ok(later >= 0 && later <= 3, `${r.text} against P${ahead + 1}`);
        if (m[3]) assert.ok(board >= +m[3] && board - +m[3] <= 4 && board - +m[3] >= later, r.text); else assert.ok(board >= R.cars.filter(o => !o.q.elim && !o.out).length - 2, r.text); }
    }
    sessions++; reds += seg[0] + seg[1] + seg[2]; worstSeg = Math.max(worstSeg, ...seg);
    assert.ok(R.cars.every(c => c.out || WX.classOf(c.tyre.compound) !== 'slick'), 'nobody is on slicks in heavy rain');
  }
  console.log(`      ${(reds / sessions).toFixed(1)} red flags a wet qualifying, at most ${worstSeg} in one segment; ${radio} lap calls checked`);
  assert.ok(reds / sessions <= 1.6, `${(reds / sessions).toFixed(1)} red flags a session`); assert.ok(worstSeg <= 2, `${worstSeg} red flags in one segment`);
  assert.equal(lateLaps, 0, 'no lap after a crash'); assert.ok(radio > 20);
});

console.log(`\n${n} weekend checks passed`);
