// Update 16 (fm_shell_builder): the "Drivers" step in the twelfth team builder, the track fit chip, and the practice summary (section 9).
// The step is a screen, so what is checked here is what it sends to the game and what it reads back: the order of the steps,
// the form with and without picks, and the founding. The chip is checked through the two readers in js/ui/parts.js.
// Checks that need the people department's entryDrivers / entryLineup or the car department's trackFit say "skip" without them.
// Run: node tests/fm_shell_builder-u16.mjs      (no browser)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as parts from '../js/ui/parts.js';
import * as G from '../js/mgr/game.js';
import * as P from '../js/mgr/people.js';
import * as CAR from '../js/mgr/car.js';

const root = fileURLToPath(new URL('..', import.meta.url));
let n = 0, skipped = 0; const ok = (name, fn) => { fn(); n++; console.log('ok', name); };
const skip = (name, why) => { skipped++; console.log('skip', name, '(' + why + ')'); };
const read = (p) => fs.readFileSync(root + p, 'utf8');
const entry = () => G.deserialize(read('dev/fixtures/fm_core_engineer-u14-entry.json'));   // winter of 2027, the entry window open
const src = read('js/ui/screens/newteam.js');
const copyOK = (text, what) => assert.ok(!/[\u2014\u2013!]|\p{Extended_Pictographic}/u.test(text), `${what}: ${text}`);
const form = (st, extra = {}) => { const o = G.teamEntryOptions(st, { manage: true }); const e = o.engines.find((x) => x.ok && x.kind === 'works');
  return { name: `${e.name} F1 Team`, short: e.name, code: e.name.slice(0, 3).toUpperCase(), identity: e.id, engine: e.id, title: null, manage: true, livery: { mode: 'auto', follow: 'engine' }, ...extra }; };
const hasList = typeof P.entryDrivers === 'function' && typeof P.entryLineup === 'function';
const hasFit = typeof CAR.trackFit === 'function' && typeof CAR.trackFits === 'function';

ok('the builder asks for the drivers after "Who runs it" and before the confirmation', () => {
  const m = src.match(/const STEPS = \[([\s\S]*?)\];/); assert.ok(m, 'STEPS is declared');
  const ids = [...m[1].matchAll(/\[\s*'([a-z]+)'/g)].map((x) => x[1]);
  assert.deepEqual(ids, ['engine', 'title', 'name', 'livery', 'run', 'drivers', 'confirm']);
});

ok('the step starts on "Let the game decide" and sends no picks until the player asks to pick', () => {
  assert.match(src, /pick: false, drv: \{ race: \[\], reserve: null, years: \{\} \}/, 'a new form picks nothing');
  assert.match(src, /const driversForm = \(\) => \{ if \(!picking\(\)\) return null;/, 'no picks are sent while the game decides');
  assert.match(src, /drivers: driversForm\(\)/, 'the form carries the picks');
  for (const line of ['Let the game decide', 'Pick the drivers', 'Pick two race drivers, or let the game decide.']) assert.ok(src.includes(line), line);
});

ok('the copy of the step has no dashes, emojis or exclamation points', () => {
  const a = src.indexOf('function stepDrivers()'); const b = src.indexOf('function stepConfirm()'); assert.ok(a > 0 && b > a);
  for (const m of src.slice(a, b).matchAll(/'([A-Z][^'\n]{12,})'|`([A-Z][^`\n]{12,})`/g)) copyOK(m[1] || m[2], 'drivers step');
});

ok('without picks the game decides, as before: the preview has no line-up and no driver error', () => {
  const st = entry(); const pv = G.previewTeam(st, form(st)); assert.equal(pv.ok, true, pv.reason);
  assert.ok(!pv.errors.drivers); assert.equal(pv.lineup || null, null);
  const pv2 = G.previewTeam(st, form(st, { drivers: null })); assert.equal(pv2.ok, true, pv2.reason); assert.equal(pv2.lineup || null, null);
  const r = G.foundTeam(st, form(st)); assert.equal(r.ok, true, r.reason);
  const mine = Object.values(st.drivers).filter((d) => d.team === st.teamId);
  assert.equal(mine.filter((d) => d.role === 'race').length, 2, 'two race drivers signed by the game');
});

if (!hasList) { skip('the driver list has the fields the step draws', 'people.entryDrivers is not in yet'); skip('two race picks and a reserve reach the confirmation and are signed on founding', 'people.entryLineup is not in yet'); skip('picks the game refuses stop the step with its reason', 'people.entryLineup is not in yet'); }
else {
  const pickable = (D) => { const race = D.rows.filter((r) => r.ok !== false && r.race !== false && r.joins !== false); const res = D.rows.find((r) => r.ok !== false && r.reserve !== false && !race.slice(0, 2).includes(r)); return { race: race.slice(0, 2), res }; };

  ok('the driver list has the fields the step draws', () => {
    for (const manage of [true, false]) {
      const st = entry(); const D = G.teamEntryOptions(st, { manage }).drivers; assert.ok(D && Array.isArray(D.rows) && D.rows.length, 'a list for this entry');
      assert.ok(Array.isArray(D.lengths)); if (!manage) assert.equal(D.lengths.length, 0, 'a rival-run entry has no length to choose');
      for (const r of D.rows) { assert.equal(typeof r.id, 'string'); assert.ok(r.name, 'a name'); assert.equal(typeof r.ok, 'boolean');
        if (r.ok === false) { assert.ok(r.reason, `${r.name}: a reason he cannot be picked`); copyOK(r.reason, r.name); }
        for (const k of ['raceNote', 'reserveNote', 'joinNote', 'from']) if (r[k]) copyOK(String(r[k]), `${r.name} ${k}`); }
      const firstOff = D.rows.findIndex((r) => r.ok === false); if (firstOff >= 0) assert.ok(D.rows.slice(firstOff).every((r) => r.ok === false), 'the drivers who can be picked come first');
      const p = pickable(D); assert.equal(p.race.length, 2, 'at least two drivers can take a race seat'); if (D.note) copyOK(D.note, 'note');
    }
  });

  ok('two race picks and a reserve reach the confirmation and are signed on founding', () => {
    for (const manage of [true, false]) {
      const st = entry(); const D = G.teamEntryOptions(st, { manage }).drivers; const p = pickable(D); const L = manage ? D.lengths : [];
      const years = {}; if (L.length) { years[p.race[0].id] = L[L.length - 1]; years[p.race[1].id] = L[0]; }
      const drivers = { race: p.race.map((r) => r.id), reserve: p.res ? p.res.id : null, years };
      const f = form(st, { manage, drivers }); const pv = G.previewTeam(st, f); assert.equal(pv.ok, true, pv.reason); assert.ok(!pv.errors.drivers, pv.errors.drivers);
      assert.ok(Array.isArray(pv.lineup), 'the preview lists the line-up');
      for (const id of drivers.race) { const x = pv.lineup.find((l) => l.id === id); assert.ok(x && x.role === 'race', `${id} is a race driver in the preview`); if (manage && L.length) assert.equal(x.years, years[id], 'the chosen length'); }
      if (p.res) assert.ok(pv.lineup.find((l) => l.id === p.res.id && l.role === 'reserve'), 'the reserve is in the preview');
      if (manage) assert.ok(pv.lineupPay > 0, 'the pay of the picks is totalled');
      const here = st.teamId; const before = Object.keys(st.teams); const r = G.foundTeam(st, f); assert.equal(r.ok, true, r.reason);
      const id = Object.keys(st.teams).find((t) => !before.includes(t)); assert.ok(id, 'a twelfth team'); assert.equal(st.teamId, manage ? id : here);
      for (const d of drivers.race) { assert.equal(st.drivers[d].team, id, `${d} drives for the new team`); assert.equal(st.drivers[d].role, 'race'); }
      if (p.res) assert.equal(st.drivers[p.res.id].team, id, 'the reserve is signed');
      if (manage && L.length) for (const d of drivers.race) assert.equal(st.drivers[d].contract.end, pv.season + years[d] - 1, 'the contract runs for the chosen seasons');
    }
  });

  ok('picks the game refuses stop the step with its reason', () => {
    const st = entry(); const D = G.teamEntryOptions(st, { manage: true }).drivers; const off = D.rows.find((r) => r.ok === false); const p = pickable(D);
    const bad = [{ race: [p.race[0].id], reserve: null, years: {} }, { race: [p.race[0].id, p.race[0].id], reserve: null, years: {} }, ...(off ? [{ race: [p.race[0].id, off.id], reserve: null, years: {} }] : [])];
    for (const drivers of bad) { const pv = G.previewTeam(st, form(st, { drivers })); assert.equal(pv.ok, false); assert.ok(pv.errors.drivers, 'a reason for the step'); copyOK(pv.errors.drivers, 'refusal'); }
  });
}

ok('the fit readers are safe without a state, a round or the car department function', () => {
  assert.equal(parts.trackFit(null, 1), null); assert.deepEqual(parts.trackFits(null), {});
  const st = entry(); const one = parts.trackFit(st, 'no-such-circuit'); assert.ok(one === null || typeof one === 'object');
  assert.equal(typeof parts.trackFits(st), 'object');
  if (!hasFit) { assert.equal(parts.trackFit(st, 1), null); assert.deepEqual(parts.trackFits(st), {}); }
});

if (!hasFit) skip('every round of the calendar has a fit the chip can draw', 'car.trackFit is not in yet');
else ok('every round of the calendar has a fit the chip can draw', () => {
  for (const path of ['dev/fixtures/fm_core_engineer-u14-entry.json', ...(fs.existsSync('/tmp/cur6.json') ? ['/tmp/cur6.json'] : [])]) {
    const st = G.deserialize(path.startsWith('/') ? fs.readFileSync(path, 'utf8') : read(path)); const all = parts.trackFits(st); const ids = Object.keys(all);
    assert.ok(ids.length >= 20, `${path}: a fit for the circuits of the season (${ids.length})`);
    for (const id of ids) { const f = all[id]; assert.ok(['strong', 'level', 'weak'].includes(f.level), `${id} level`); assert.ok(['Strong', 'Level', 'Weak'].includes(f.label));
      assert.ok(['pos', 'neutral', 'neg'].includes(f.tone)); assert.ok(f.reason && f.reason.length < 40 && !/\.$/.test(f.reason), `${id} reason: ${f.reason}`); copyOK(f.reason, id); copyOK(f.deltaText, id);
      assert.equal(f.est, true, 'marked as an estimate'); assert.ok(f.nav && f.nav.screen, 'somewhere to open');
      const again = parts.trackFit(st, f.round != null ? f.round : id); assert.ok(again && again.level === f.level, `${id}: the single reader agrees`); }
    assert.deepEqual(parts.trackFits(st, st.teamId), all, 'the team defaults to the player');
  }
});

// ---------------------------------------------------------------- section 9: the practice summary on the weekend screen
ok('the practice reader shows what the result recorded and nothing else', () => {
  assert.equal(parts.practiceFound(null, null, 'x'), null); assert.equal(parts.practiceFound({}, { prep: {} }, 'x'), null);
  const res = { prep: { a: { setup: 0.784, knowledge: 0.71, tyreData: 0.655 }, b: { setup: 1.4, knowledge: -1, tyreData: 0.5 } } };
  const a = parts.practiceFound(null, res, 'a');
  assert.deepEqual(a.bars.map((x) => [x.id, x.label, x.pct, x.fromPct]), [['setup', 'Setup', 78, null], ['knowledge', 'Track', 71, null], ['tyreData', 'Tyre data', 66, null]]);
  assert.equal(a.text, 'Setup 78%, Track 71%, Tyre data 66%'); assert.equal(a.why, null); assert.equal(a.startText, null);
  assert.deepEqual(parts.practiceFound(null, res, 'b').bars.map((x) => x.pct), [100, 0, 50], 'values stay between 0 and 100');
  res.prepInfo = { a: { start: { setup: 0.46, knowledge: 0.36, tyreData: 0.33 }, why: ['Chris Cronin 88', 'simulator level 3.'] }, b: { why: 'Peter Bonnington 93' } };
  const a2 = parts.practiceFound(null, res, 'a'); assert.equal(a2.why, 'Chris Cronin 88, simulator level 3'); assert.equal(a2.startText, 'Setup started at 46%');
  assert.deepEqual(a2.bars.map((x) => x.fromPct), [46, 36, 33]);
  const b2 = parts.practiceFound(null, res, 'b'); assert.equal(b2.why, 'Peter Bonnington 93'); assert.equal(b2.startText, null);
  // a result without bars falls back to the weekend's own record
  assert.equal(parts.practiceFound({ weekend: { prep: { a: { setup: 0.5, knowledge: 0.5, tyreData: 0.5 } } } }, { type: 'practice' }, 'a').text, 'Setup 50%, Track 50%, Tyre data 50%');
});

if (!fs.existsSync('/tmp/cur7.json')) skip('his open weekend keeps the practice it has: bars, no reason', '/tmp/cur7.json is not here');
else ok('his open weekend keeps the practice it has: bars for both cars, no reason invented', () => {
  const text = fs.readFileSync('/tmp/cur7.json', 'utf8'); const st = G.deserialize(text); const wk = G.weekend(st);
  const pr = wk.sessions.find((x) => x.id === 'practice'); assert.equal(pr.status, 'done');
  for (const id of wk.playerDrivers) { const f = parts.practiceFound(st, pr.result, id); assert.ok(f && f.bars.length === 3, `${id} has three bars`);
    const rec = st.weekend.prep[id]; assert.deepEqual(f.bars.map((x) => x.value), [rec.setup, rec.knowledge, rec.tyreData], 'the recorded values, untouched');
    if (!(pr.result.prepInfo && pr.result.prepInfo[id])) { assert.equal(f.why, null); assert.equal(f.startText, null); } }
});

ok('a simulated practice records the bars, and the staff line when the model writes one', () => {
  const st = G.deserialize(read('dev/fixtures/fm_core_engineer-u14-porsche-weekend.json')); const wk0 = G.weekend(st); assert.equal(wk0.next, 'practice');
  const r = G.simSession(st, 'practice'); assert.ok(r && r.prep, 'the result carries the bars');
  const kept = G.weekend(st).sessions.find((x) => x.id === 'practice').result;
  for (const id of wk0.playerDrivers) { const f = parts.practiceFound(st, kept, id); assert.ok(f && f.bars.length === 3, `${id}: three bars on the stored result`); copyOK(f.text, id);
    assert.equal(parts.practiceFound(st, r, id).text, f.text, 'the toast and the card say the same');
    if (r.prepInfo && r.prepInfo[id]) { assert.ok(f.why && f.why.length < 90, `${id} reason: ${f.why}`); copyOK(f.why, id); assert.match(f.startText, /^Setup started at \d+%$/);
      for (const b of f.bars) assert.ok(b.fromPct != null && b.fromPct <= b.pct + 1, `${id} ${b.id}: started at ${b.fromPct}, reached ${b.pct}`); }
    else assert.equal(f.why, null); }
  if (!r.prepInfo) console.log('   note: this result has no prepInfo yet, so only the bars were checked');
});

console.log(`${n} checks passed${skipped ? `, ${skipped} skipped` : ''}`);
