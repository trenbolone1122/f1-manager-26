// F1 Manager 26: full wets against intermediates. The engineer only suggests going back to intermediates when it repays the stop.
// Run: node tests/fm_race_engineer-wets.mjs
import assert from 'node:assert/strict';
import { createRace, config, wx, car, row } from './fm_race_engineer-helpers.mjs';
import * as WX from '../js/race/weather.js';

let n = 0; const ok = (name, f) => { f(); n++; console.log('ok  ' + name); };
const INTER_CALL = /^(Less standing water now\. Intermediates are quicker|Not enough water for Wets\. Intermediates are quicker here) and repay the stop\. Box when you want them\.$/;
// steps the race; each(radio lines new since the last step)
function watch(race, each, until) {
  const seen = new Set();
  while (!race.done && !(until && until())) {
    race.step(0.25);
    const fresh = []; for (const r of race.snapshot().radio) { const k = `${r.driverId}|${r.lap}|${r.text}`; if (!seen.has(k)) { seen.add(k); fresh.push(r); } }
    each(fresh);
  }
}

ok('wets fitted by the player on an intermediate track: no call for intermediates straight after the stop', () => {
  // steady rain, an intermediate track (about two thirds wet). The player wants Wets on Hamilton anyway.
  const race = createRace(config({ circuitId: 'montreal', pct: 25, seed: 4, weather: wx([[-0.3, 0.47], [1.5, 0.47]]) })), R = race.R, h = car(race, 'hamilton');
  while (!race.done && h.lapsDone < 1) race.step(0.25);
  assert.equal(WX.bestClass(R.wx.line), 'I', `track ${R.wx.line.toFixed(2)}`);
  assert.equal(race.command({ type: 'box', driverId: 'hamilton', compound: 'W', when: 'now' }), true);
  while (!race.done && h.tyre.compound !== 'W' && !h.out) race.step(0.25);
  assert.equal(h.tyre.compound, 'W'); let early = 0, later = false, stops = h.stops;
  watch(race, (fresh) => {
    if (h.out || h.tyre.compound !== 'W') return;
    const called = fresh.some(r => r.driverId === 'hamilton' && (INTER_CALL.test(r.text) || /inters\?|No call from the pit wall/.test(r.text))) || (h.advice && h.advice.cross === 'I') || !!(h.box && h.box.compound === 'I');
    if (called && h.tyre.age < 3) early++; else if (called) later = true;
  }, () => h.out || h.tyre.age > 6 || h.tyre.compound !== 'W');
  assert.equal(early, 0, 'nothing about intermediates in the first three laps on the Wets');
  if (!h.out) assert.ok(later, 'after that the engineer says what the lap times say');
  // which rain tyre is the player's call: the crew does not undo it by itself
  let auto = false; watch(race, (fresh) => { if (fresh.some(r => r.driverId === 'hamilton' && /^No call from the pit wall/.test(r.text))) auto = true; }, () => h.out || h.lapsDone >= R.N - 3);
  assert.equal(auto, false, 'no automatic stop to undo the choice'); if (!h.out) { assert.equal(h.tyre.compound, 'W'); assert.equal(h.stops, stops); }
  console.log(`      wets on at ${Math.round(R.wx.line * 100)}% water: silent for three laps${later ? ', then advice for intermediates, no automatic stop' : ''}`);
});

ok('heavy rain that eases: the call for intermediates comes when the track is under the crossover with a margin, and the field makes the same switch', () => {
  const race = createRace(config({ circuitId: 'montreal', pct: 40, seed: 4, weather: wx([[-0.3, 0.95], [0.08, 0.95], [0.18, 0.35], [1.5, 0.35]]) })), R = race.R;
  for (const id of ['leclerc', 'hamilton']) assert.equal(car(race, id).tyre.compound, 'W');
  const first = {}; let wrong = 0;
  watch(race, (fresh) => {
    for (const id of ['leclerc', 'hamilton']) {
      const c = car(race, id); if (c.out || c.tyre.compound !== 'W') continue;
      const said = fresh.some(r => r.driverId === id && INTER_CALL.test(r.text)), hint = c.advice && c.advice.cross === 'I';
      if ((said || hint) && R.wx.line > WX.CROSSOVER.interWet - 0.03) wrong++;
      if (said && !first[id]) first[id] = { said: fresh.find(r => r.driverId === id && INTER_CALL.test(r.text)).text, lap: c.lapsDone + 1, line: R.wx.line, text: c.advice && c.advice.text, fit: c.advice && c.advice.crossCompound };
    }
  });
  const res = race.result(); assert.equal(res.conditions, 'wet'); assert.equal(wrong, 0, 'no call while the track is still at the crossover');
  const ai = res.stops.filter(s => s.to === 'I' && s.from === 'W' && s.driverId !== 'leclerc' && s.driverId !== 'hamilton').map(s => s.lap).sort((a, b) => a - b);
  assert.ok(ai.length >= 14, `${ai.length} rivals went from Wets to Intermediates`); const mid = ai[ai.length >> 1];
  for (const id of ['leclerc', 'hamilton']) {
    if (row(res, id).status !== 'FIN' && !first[id]) continue;
    assert.ok(first[id], `${id} was told`); assert.ok(Math.abs(first[id].lap - mid) <= 1, `${id} told on lap ${first[id].lap}, the field moved on lap ${mid}`);
    assert.equal(first[id].fit, 'I'); assert.equal(first[id].text, 'Intermediates are the tyre now'); assert.match(first[id].said, /^Less standing water now/);
  }
  console.log(`      call on lap ${Object.values(first).map(f => f.lap).join(' and ')} at ${Object.values(first).map(f => Math.round(f.line * 100) + '%').join(' and ')} water; the field switched on lap ${mid} (${ai.length} cars)`);
});

console.log(`\n${n} wet tyre checks passed`);
