// Update 8: Honda's 2027 power unit catches up. Ahead of the Audi and the Red Bull Ford on every number, and overall.
// For 2028 it is level with the Ferrari and the Mercedes.
// node tests/root-honda.mjs
import assert from 'node:assert/strict';
import * as G from '../js/mgr/game.js';
import * as ENG from '../js/mgr/car/engine.js';
import * as CAR from '../js/mgr/car.js';
import { puPower } from '../js/mgr/car/model.js';

let n = 0; const ok = (label) => { n++; console.log(`ok ${String(n).padStart(2)}  ${label}`); };
const fresh = (teamId, seed = 5) => G.newGame({ manager: { name: 'Test', background: 'engineer' }, teamId, seed });
const KEYS = ['power', 'energy', 'reliability', 'drivability'];
const outlook = (st) => st.inbox.filter((m) => /Honda expects to close the gap in 2027/.test(m.title));
function runTo(st, stopAt) {
  for (let g = 0; g < 4000; g++) {
    for (const m of st.inbox) m.read = true;
    if (stopAt(st)) return;
    const r = G.advance(st, { maxDays: 7 });
    if (r.stop === 'weekend') { const w = G.weekend(st); for (const s of w.sessions) if (s.status !== 'done') G.simSession(st, s.id, { engine: 'fast' }); G.finishWeekend(st); }
    else if (r.stop === 'seasonEnd') { G.endSeason(st); if (stopAt(st)) return; }
    else if (r.stop === 'newSeason') G.startNextSeason(st);
    else if (r.stop === 'decision' && r.dismissed) { const o = G.jobOffers(st); G.acceptOffer(st, o[0].teamId); }
  }
  throw new Error('runTo did not stop');
}

// the rule itself, on made-up numbers
{
  const mk = (h, a, r) => ({ engines: { honda: { perf: h }, audi: { perf: a }, redbullford: { perf: r } } });
  const P = (x) => ({ power: x, energy: x, reliability: x, drivability: x });
  assert.deepEqual(ENG.hondaTarget(mk(P(70), P(86), P(92))), P(93), 'one point above the Red Bull Ford when that is the better of the two');
  assert.deepEqual(ENG.hondaTarget(mk(P(70), P(93), P(90))), P(94), 'one point above the Audi when that is the better of the two');
  assert.deepEqual(ENG.hondaTarget(mk(P(70), { power: 95, energy: 80, reliability: 91, drivability: 80 }, { power: 90, energy: 93, reliability: 90, drivability: 92 })), { power: 96, energy: 94, reliability: 92, drivability: 93 }, 'number by number');
  assert.deepEqual(ENG.hondaTarget(mk(P(97), P(86), P(92))), P(97), 'Honda never loses what it has');
  assert.deepEqual(ENG.hondaTarget(mk(P(70), P(98.5), P(101))), { power: 102, energy: 102, reliability: 99.5, drivability: 99.5 });
  ok('the 2027 numbers follow the rule in every case');
}

const line28 = [];
for (const [team, seed] of [['astonmartin', 5], ['haas', 9], ['williams', 21]]) {
  const st = fresh(team, seed);
  const day1 = { ...st.engines.honda.perf };
  runTo(st, (x) => x.date > '2026-02-20');
  assert.equal(outlook(st).length, 1, 'the note about 2027 arrives once');
  assert.equal(outlook(st)[0].from, team === 'astonmartin' ? 'Honda Racing Corporation' : 'Paddock');
  runTo(st, (s) => s.phase === 'offseason');
  const end26 = { ...st.engines.honda.perf };
  for (const k of ['power', 'energy']) assert.ok(end26[k] < st.engines.audi.perf[k] - 3, `2026 is untouched: Honda ${k} ${end26[k]} still well behind Audi ${st.engines.audi.perf[k]}`);
  assert.ok(day1.power <= end26.power);
  // the same winter without the rule: every other maker must come out identical
  const twin = G.deserialize(G.serialize(st)); twin.engines.honda.caught = 2027;
  runTo(st, (s) => s.season === 2027 && s.phase === 'season'); runTo(twin, (s) => s.season === 2027 && s.phase === 'season');
  const h = { ...st.engines.honda.perf }, a = { ...st.engines.audi.perf }, r = { ...st.engines.redbullford.perf };
  for (const k of KEYS) {
    const top = Math.max(a[k], r[k]);
    assert.ok(h[k] >= top + 0.98 && h[k] <= top + 1.011, `${k}: Honda ${h[k]} is one point above the better of Audi ${a[k]} and Red Bull Ford ${r[k]}`);
    assert.ok(h[k] > a[k] && h[k] > r[k]);
  }
  assert.ok(puPower(h) > puPower(a) && puPower(h) > puPower(r)); assert.ok(ENG.engineRating(h) > ENG.engineRating(a) && ENG.engineRating(h) > ENG.engineRating(r), 'ahead overall as well');
  for (const id of Object.keys(st.engines)) if (id !== 'honda') assert.deepEqual(st.engines[id].perf, twin.engines[id].perf, `${id} develops exactly as it would have`);
  assert.ok(twin.engines.honda.perf.power < h.power - 3, 'without the rule Honda would still be behind');
  assert.equal(st.engines.honda.caught, 2027); assert.equal(outlook(st).length, 1);
  const mine = st.teams[st.teamId].engine.supplier === 'honda';
  assert.equal(st.inbox.some((m) => /The 2027 Honda power unit has caught up/.test(m.title)), mine, 'the team that runs the Honda is told what it got');
  // a save and a load change nothing
  const again = G.deserialize(G.serialize(st)); assert.deepEqual(again.engines.honda, st.engines.honda); assert.equal(outlook(again).length, 1);
  runTo(st, (s) => s.season === 2028 && s.phase === 'season');
  // 2028: level with the Ferrari and the Mercedes (the midpoint of the two on every number), still ahead of the Audi and the Red Bull Ford
  const h28 = st.engines.honda.perf, a28 = st.engines.audi.perf, r28 = st.engines.redbullford.perf, f28 = st.engines.ferrari.perf, m28 = st.engines.mercedes.perf;
  for (const k of KEYS) {
    assert.ok(h28[k] >= (f28[k] + m28[k]) / 2 - 0.011, `2028 ${k}: Honda ${h28[k]} is level with Ferrari ${f28[k]} and Mercedes ${m28[k]}`);
    assert.ok(h28[k] > a28[k] && h28[k] > r28[k], `2028 ${k}: Honda ${h28[k]} stays ahead of Audi ${a28[k]} and Red Bull Ford ${r28[k]}`);
  }
  const R = ENG.engineRating; assert.ok(R(h28) >= (R(f28) + R(m28)) / 2 - 0.02 && R(h28) > R(a28) && R(h28) > R(r28), 'overall as well');
  assert.equal(st.engines.honda.par, 2028);
  assert.equal(st.inbox.some((m) => /The 2028 Honda power unit is level with the best/.test(m.title)), st.teams[st.teamId].engine.supplier === 'honda');
  const again28 = G.deserialize(G.serialize(st)); assert.equal(G.serialize(again28), G.serialize(st), 'a load in 2028 changes nothing');
  line28.push(`${team} ${seed}: 2028 Honda ${KEYS.map((k) => h28[k]).join('/')}, Ferrari ${KEYS.map((k) => f28[k]).join('/')}, Mercedes ${KEYS.map((k) => m28[k]).join('/')}, Red Bull Ford ${KEYS.map((k) => r28[k]).join('/')}`);
  // 2029: nothing more is given
  const flags = JSON.stringify([st.engines.honda.caught, st.engines.honda.ahead, st.engines.honda.par]);
  runTo(st, (s) => s.season === 2029 && s.phase === 'season');
  assert.equal(JSON.stringify([st.engines.honda.caught, st.engines.honda.ahead, st.engines.honda.par]), flags);
  assert.ok(!st.inbox.some((m) => /The 2029 Honda/.test(m.title)));
  ok(`${team} ${seed}: 2026 end ${KEYS.map((k) => end26[k]).join('/')}; 2027 Honda ${KEYS.map((k) => h[k]).join('/')}, Audi ${KEYS.map((k) => a[k]).join('/')}, Red Bull Ford ${KEYS.map((k) => r[k]).join('/')}; others unchanged`);
}

// a career already under way gets the note on load, once
{
  const st = fresh('astonmartin', 3); runTo(st, (x) => x.date > '2026-03-20');
  delete st.engines.honda.told; st.inbox = st.inbox.filter((m) => !/Honda expects/.test(m.title));
  const a = G.deserialize(G.serialize(st)); assert.equal(outlook(a).length, 1);
  const b = G.deserialize(G.serialize(a)); assert.equal(outlook(b).length, 1);
  ok('an older career is told on load, once');
}
// a career that began 2027 under the first version of the rule (Honda just under the Red Bull Ford) is lifted on load, once
{
  const st = fresh('astonmartin', 5); runTo(st, (s) => s.season === 2027 && s.phase === 'season');
  const e = st.engines.honda; const r = st.engines.redbullford.perf;
  for (const k of KEYS) e.perf[k] = Math.round((r[k] - 1) * 100) / 100;
  delete e.ahead; st.inbox = st.inbox.filter((m) => !/Honda finds more/.test(m.title));
  const a = G.deserialize(G.serialize(st));
  for (const k of KEYS) assert.ok(a.engines.honda.perf[k] > a.engines.redbullford.perf[k] && a.engines.honda.perf[k] > a.engines.audi.perf[k], `${k} is ahead after the load`);
  assert.equal(a.inbox.filter((m) => /Honda finds more for 2027/.test(m.title)).length, 1); assert.equal(a.engines.honda.ahead, true);
  for (const id of Object.keys(st.engines)) if (id !== 'honda') assert.deepEqual(a.engines[id], st.engines[id]);
  const b = G.deserialize(G.serialize(a)); assert.equal(G.serialize(b), G.serialize(a), 'a second load changes nothing');
  ok('a career already in 2027 under the first version is lifted on load, once');
}
ok(line28.join('\n       '));
// the 2028 rule on made-up numbers, and a career that began 2028 before it existed
{
  const P = (x) => ({ power: x, energy: x, reliability: x, drivability: x }); const sup = (p) => ({ status: 'supplier', perf: p });
  const mk = (h, f, m, a = P(80), r = P(80)) => ({ engines: { honda: sup(h), ferrari: sup(f), mercedes: sup(m), audi: sup(a), redbullford: sup(r) } });
  assert.deepEqual(ENG.hondaParTarget(mk(P(90), P(94), P(97))), P(95.5), 'the midpoint of the two');
  assert.deepEqual(ENG.hondaParTarget(mk(P(98), P(94), P(97))), P(98), 'Honda never loses what it has');
  assert.deepEqual(ENG.hondaParTarget(mk(P(90), P(94), P(97), P(80), P(96))), P(97), 'still a point ahead of the Red Bull Ford');
  const st = fresh('astonmartin', 5); runTo(st, (s) => s.season === 2028 && s.phase === 'season');
  const e = st.engines.honda; for (const k of KEYS) e.perf[k] = Math.round((e.perf[k] - 4) * 100) / 100;
  delete e.par; st.inbox = st.inbox.filter((m) => !/Honda/.test(m.title));
  const a = G.deserialize(G.serialize(st));
  for (const k of KEYS) assert.ok(a.engines.honda.perf[k] >= (a.engines.ferrari.perf[k] + a.engines.mercedes.perf[k]) / 2 - 0.011, `${k} is level after the load`);
  assert.equal(a.inbox.filter((m) => /Honda finds more for 2028/.test(m.title)).length, 1); assert.equal(a.engines.honda.par, 2028);
  for (const id of Object.keys(st.engines)) if (id !== 'honda') assert.deepEqual(a.engines[id], st.engines[id]);
  const b = G.deserialize(G.serialize(a)); assert.equal(G.serialize(b), G.serialize(a), 'a second load changes nothing');
  ok('2028 rule on made-up numbers; a career already in 2028 is brought level on load, once');
}
console.log('all passed');
void CAR;
