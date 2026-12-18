// F1 Manager 26: the weather the player asks for at a race weekend. Run: node tests/weekend-weather-pick.mjs
// The choice is kept on the weekend (state.weekend.weather.pick), holds for every session still to run, reaches the watched
// race, the simulation and the driven session through config.weather, and 'As forecast' gives back the weekend the season drew.
import assert from 'node:assert/strict';
import * as G from '../js/mgr/game.js';
import * as WX from '../js/race/weather.js';
import { createRace, simulateSession } from '../js/race/model.js';
import { buildDriveConfig } from '../js/drive/bridge.js';

let n = 0; const ok = (name, f) => { f(); n++; console.log('ok  ' + name); };
const IDS = WX.WEATHER_PICKS.map((p) => p.id);
const fresh = (teamId = 'ferrari', seed = 7) => { const st = G.newGame({ manager: { name: 'Test', background: 'engineer' }, teamId, seed }); if (!st.weekend) G.startWeekend(st); return st; };
const rainAt = (w, x) => WX.rainAtKeys(w.actual.keys, x);
const xs = Array.from({ length: 41 }, (_, i) => i / 40);
const copy = (o) => JSON.parse(JSON.stringify(o));
// a weekend at the given round (0 = first race), every earlier weekend simulated quickly
function weekendAt(round, seed = 7) {
  const st = fresh('ferrari', seed);
  for (let g = 0; g < 4000 && st.round < round; g++) {
    if (st.weekend) { G.simRestOfWeekend(st, { engine: 'fast' }); G.finishWeekend(st); continue; }
    const r = G.advance(st, { maxDays: 30 });
    if (r && r.stop === 'decision') for (const m of st.inbox) m.read = true;
  }
  if (!st.weekend) G.startWeekend(st);
  return st;
}

ok('seven choices, the first is the forecast; a weekend without a choice is "auto"', () => {
  assert.deepEqual(IDS, ['auto', 'dry', 'light', 'heavy', 'drying', 'arriving', 'showers']);
  for (const p of WX.WEATHER_PICKS) assert.ok(p.label && p.text, `${p.id} has a label and a line of text`);
  assert.equal(WX.pickOf(null), 'auto'); assert.equal(WX.pickOf({}), 'auto'); assert.equal(WX.pickOf({ pick: 'monsoon' }), 'auto'); assert.equal(WX.pickOf({ pick: 'heavy' }), 'heavy');
});

ok('each choice gives that weather in every session of a standard and a sprint weekend, with an exact forecast', () => {
  let checked = 0;
  for (const [circuitId, date, seed] of [['spa', '2026-07-19', 3], ['sakhir', '2026-04-12', 9], ['monaco', '2026-06-07', 21], ['marina-bay', '2026-10-11', 5], ['interlagos', '2026-11-08', 14]]) {
    for (const ids of [['practice', 'quali', 'race'], ['practice', 'sprintQuali', 'sprint', 'quali', 'race']]) {
      const ww = WX.weekendWeather({ circuitId, date, seed, sessions: ids.map((id) => ({ id, type: id })) });
      for (const id of ids) {
        const base = WX.sessionWeather(ww, id);
        assert.deepEqual(WX.sessionWeather({ ...ww, pick: 'auto' }, id), base, 'auto is the weekend as drawn');
        assert.equal(base.pick, undefined);
        for (const pick of IDS.slice(1)) {
          const w = WX.sessionWeather({ ...ww, pick }, id), r = xs.map((x) => rainAt(w, x)), lo = Math.min(...r), hi = Math.max(...r), tag = `${circuitId} ${id} ${pick}`;
          assert.equal(w.pick, pick);
          if (pick === 'dry') { assert.equal(hi, 0, tag); assert.equal(w.summary, 'Dry', tag); assert.equal(w.actual.kind, 'dry'); }
          if (pick === 'light') { assert.ok(lo >= 0.26 && hi <= 0.44, `${tag}: ${lo} to ${hi}`); assert.equal(w.summary, 'Light rain throughout', tag); }
          if (pick === 'heavy') { assert.ok(lo >= 0.8 && hi <= 0.84, `${tag}: ${lo} to ${hi}`); assert.equal(w.summary, 'Heavy rain throughout', tag); }
          if (pick === 'drying') { assert.ok(r[0] >= 0.36 && r[xs.length - 1] === 0 && rainAt(w, 0.45) === 0, tag); assert.equal(w.summary, 'Wet start, drying later', tag); }
          if (pick === 'arriving') { assert.ok(r[0] === 0 && rainAt(w, 0.25) === 0 && rainAt(w, 0.55) >= 0.3 && r[xs.length - 1] >= 0.3, tag); assert.match(w.summary, /expected later$/, tag); }
          if (pick === 'showers') { assert.ok(r[0] === 0 && r[xs.length - 1] === 0 && hi >= 0.3, tag); assert.equal(w.summary, 'Showers expected', tag); }
          // the forecast says rain exactly where rain falls
          for (let i = 0; i < w.forecast.length; i++) {
            const b = w.forecast[i], x0 = i / w.forecast.length, x1 = (i + 1) / w.forecast.length;
            let top = 0; for (let q = 0; q <= 400; q++) top = Math.max(top, rainAt(w, x0 + (x1 - x0) * q / 400));
            const wet = top > 0.03;
            assert.equal(b.chance >= 0.9, wet, `${tag}: forecast block ${b.t0}`); if (!wet) assert.equal(b.rain, 0, tag);
          }
          assert.deepEqual(WX.sessionWeather({ ...ww, pick }, id), w, 'the same choice gives the same weather again');
          checked++;
        }
      }
    }
  }
  console.log(`      ${checked} session forecasts checked`);
});

ok('career: the choice is stored on the weekend, reaches every session config, and "As forecast" restores the drawn weekend exactly', () => {
  const st = fresh();
  const ids = st.weekend.sessions.map((s) => s.id), before = Object.fromEntries(ids.map((id) => [id, copy(G.sessionConfig(st, id).weather)]));
  assert.equal(G.weekendWeatherPick(st), 'auto');
  assert.deepEqual(G.setWeekendWeather(st, 'monsoon'), { ok: false, reason: 'Unknown weather.' });
  for (const pick of IDS.slice(1)) {
    assert.deepEqual(G.setWeekendWeather(st, pick), { ok: true, pick });
    assert.equal(G.weekendWeatherPick(st), pick); assert.equal(st.weekend.weather.pick, pick);
    for (const id of ids) assert.equal(G.sessionConfig(st, id).weather.pick, pick, `${id} is ${pick}`);
  }
  assert.deepEqual(G.setWeekendWeather(st, 'auto'), { ok: true, pick: 'auto' });
  assert.equal('pick' in st.weekend.weather, false);
  for (const id of ids) assert.deepEqual(copy(G.sessionConfig(st, id).weather), before[id], `${id} is back to the drawn weather`);
  const none = G.newGame({ manager: { name: 'Test', background: 'engineer' }, teamId: 'ferrari', seed: 7 }); none.weekend = null;
  assert.equal(G.setWeekendWeather(none, 'dry').ok, false, 'no weekend open: refused');
});

ok('career: the choice survives a save and a load', () => {
  const st = fresh('williams', 12); G.setWeekendWeather(st, 'heavy');
  const back = G.deserialize(JSON.parse(JSON.stringify(st)));
  const st2 = back && back.state ? back.state : back;
  assert.equal(G.weekendWeatherPick(st2), 'heavy');
  assert.equal(G.sessionConfig(st2, 'race').weather.summary, 'Heavy rain throughout');
});

ok('career: a wet weekend by choice is run wet, a session that is done keeps its weather, the rest follow a new choice', () => {
  const st = fresh('ferrari', 7); const ids = st.weekend.sessions.map((s) => s.id);
  assert.equal(G.sessionConfig(st, 'race').weather.actual.kind, 'dry', 'this weekend was drawn dry, so the choice is what makes it wet');
  G.setWeekendWeather(st, 'light');
  const first = G.simSession(st, ids[0]);
  assert.equal(first.conditions, 'wet', `${ids[0]} in light rain: ${first.conditions}`);
  G.setWeekendWeather(st, 'dry');
  assert.equal(st.weekend.sessions[0].result.conditions, 'wet', 'the session already run is untouched');
  for (const id of ids.slice(1, -1)) assert.equal(G.simSession(st, id).conditions, 'dry', `${id} dry`);
  G.setWeekendWeather(st, 'heavy');
  const race = G.simSession(st, 'race');
  assert.equal(race.conditions, 'wet'); assert.equal(race.completed, true);
  assert.ok(race.classification.filter((r) => r.status === 'FIN').length >= 12, 'the race in heavy rain runs to the flag');
});

ok('every race weekend of the season offers the choice (first, a sprint weekend, the last)', () => {
  const st = fresh('ferrari', 7); const cal = st.calendar, sprintAt = cal.findIndex((e) => e.sprint);
  for (const round of [0, sprintAt, cal.length - 1].filter((r) => r >= 0)) {
    const s = weekendAt(round, 7);
    assert.equal(s.round, round); assert.ok(s.weekend && s.weekend.weather, `round ${round + 1} has weather`);
    assert.deepEqual(G.setWeekendWeather(s, 'showers'), { ok: true, pick: 'showers' });
    for (const ses of s.weekend.sessions) assert.equal(G.sessionConfig(s, ses.id).weather.summary, 'Showers expected', `round ${round + 1} ${ses.id}`);
  }
});

ok('watched race: heavy rain starts behind the safety car on wets, light rain on intermediates, dry on slicks; none is stopped', () => {
  const st = fresh('ferrari', 7);
  for (const [pick, cls, rolling] of [['heavy', 'W', true], ['light', 'I', false], ['dry', 'slick', false]]) {
    G.setWeekendWeather(st, pick);
    const cfg = { ...G.sessionConfig(st, 'race'), grid: null, laps: 8 }, race = createRace(cfg), R = race.R;
    while (!race.done && !(R.tGo != null && R.t - R.tGo > 20)) race.step(0.25);
    const on = R.cars.filter((c) => !c.out).map((c) => WX.classOf(c.tyre.compound));
    assert.ok(on.every((x) => x === cls), `${pick}: the field is on ${[...new Set(on)].join('/')}, expected ${cls}`);
    assert.equal(!!R.rolling, rolling, `${pick}: rolling start ${!!R.rolling}`);
    while (!race.done) race.step(0.25);
    assert.equal(R.red, false, `${pick}: not red-flagged`);
    assert.equal(race.result().completed, true);
    assert.equal(race.result().conditions, pick === 'dry' ? 'dry' : 'wet', pick);
  }
});

ok('watched race: rain arriving moves the field off slicks, a drying track moves it on to them', () => {
  const st = fresh('ferrari', 7);
  for (const [pick, a, b] of [['arriving', 'S', 'rain'], ['drying', 'rain', 'S']]) {
    G.setWeekendWeather(st, pick);
    const cfg = { ...G.sessionConfig(st, 'race'), grid: null }, race = createRace(cfg), R = race.R;
    while (!race.done && !(R.tGo != null && R.t - R.tGo > 15)) race.step(0.25);
    const kind = () => { const on = R.cars.filter((c) => !c.out && !c.inPit).map((c) => (WX.isSlick(c.tyre.compound) ? 'S' : 'rain')); return on.filter((x) => x === 'S').length > on.length / 2 ? 'S' : 'rain'; };
    assert.equal(kind(), a, `${pick}: at the start`);
    while (!race.done && R.lap < R.N - 1) race.step(0.25);
    assert.equal(kind(), b, `${pick}: near the end`);
    while (!race.done) race.step(0.25);
    assert.equal(race.result().conditions, 'mixed', pick);
  }
});

ok('driven session: the car is put on a wet road in the rain when rain was chosen, on a dry road when not', () => {
  const st = fresh('ferrari', 7);
  for (const [pick, rainLo, rainHi, wetLo] of [['heavy', 0.8, 0.84, 0.6], ['light', 0.26, 0.44, 0.2], ['drying', 0.36, 0.5, 0.2], ['dry', 0, 0, 0], ['arriving', 0, 0, 0]]) {
    G.setWeekendWeather(st, pick);
    for (const id of ['practice', 'quali', 'race']) {
      const cfg = G.sessionConfig(st, id), d = buildDriveConfig({ ...cfg, driverId: cfg.playerDrivers[0] });
      const w0 = d.initialWeather || (d.world && d.world.weather) || {};
      assert.ok(w0.rain >= rainLo - 1e-6 && w0.rain <= rainHi + 1e-6, `${pick} ${id}: rain at the start ${w0.rain}`);
      if (wetLo > 0) assert.ok(w0.wet >= wetLo, `${pick} ${id}: track water at the start ${w0.wet}`); else assert.ok(!(w0.wet > 0.02), `${pick} ${id}: dry road, got ${w0.wet}`);
      assert.deepEqual(d.weatherPlan.actual.keys, cfg.weather.actual.keys, `${pick} ${id}: the same rain timeline as the watched session`);
    }
  }
});

ok('the quick simulation of a whole weekend follows the choice', () => {
  const wet = fresh('mclaren', 31); G.setWeekendWeather(wet, 'light');
  for (const r of G.simRestOfWeekend(wet)) assert.equal(r.conditions, 'wet', `${r.type} in light rain`);
  const dry = fresh('mclaren', 31); G.setWeekendWeather(dry, 'dry');
  for (const r of G.simRestOfWeekend(dry)) assert.equal(r.conditions, 'dry', `${r.type} dry`);
});

console.log(`${n} weekend weather checks passed`);
