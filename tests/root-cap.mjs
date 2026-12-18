// Update 6: one-off cost cap allowance for one career, and the 35 percent price cut on car projects for every team.
// node tests/root-cap.mjs
import assert from 'node:assert/strict';
import * as G from '../js/mgr/game.js';
import * as S from '../js/mgr/services.js';
import * as DEV from '../js/mgr/car/dev.js';
import * as BOARD from '../js/mgr/board.js';

const M = 1e6; let n = 0; const ok = (label) => { n++; console.log(`ok ${String(n).padStart(2)}  ${label}`); };
const fresh = (teamId, seed = 5) => G.newGame({ manager: { name: 'Test', background: 'engineer' }, teamId, seed });
const reload = (st) => G.deserialize(G.serialize(st));
const fin = (st, id = st.teamId) => st.teams[id].finance;
const SPECS = [{ kind: 'upgrade', part: 'floor', intensity: 'normal', testing: 'standard' }, { kind: 'upgrade', part: 'frontWing', intensity: 'rush', testing: 'light' },
  { kind: 'reliability', part: 'suspension', intensity: 'normal' }, { kind: 'research', part: 'sidepods', intensity: 'careful', testing: 'standard' }];
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} against ${b}`);
// play to a date with nothing decided by hand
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

{
  const a = fresh('haas');
  assert.deepEqual(a.grants, { financier20: true, amBudget: true, cap75: true, dev35: true });
  assert.equal(a.capBonus, undefined); assert.equal(S.capLimit(a, 'haas'), S.costCap(2026)); assert.equal(S.capBonus(a, 'haas'), 0);
  for (const id of S.teamIds(a)) assert.equal(S.devCostK(a, id), 0.65, `${id} pays 35% less`);
  for (let i = 0; i < 40; i++) G.advance(a, { maxDays: 1 });      // into the season, so research is open
  // the list price: the same career, the same day, with a cost cap allowance in force (which keeps the list price for the whole grid)
  const b = JSON.parse(JSON.stringify(a)); b.capBonus = { season: b.season, teamId: 'haas', amount: 1 };
  for (const id of S.teamIds(b)) assert.equal(S.devCostK(b, id), 1);
  for (const id of ['haas', 'ferrari', 'cadillac']) for (const spec of SPECS) {
    const cut = DEV.forecast(a, id, spec), list = DEV.forecast(b, id, spec);
    near(cut.designCost, list.designCost * 0.65, 1e4, `${id} ${spec.kind} ${spec.part}: design is 35% cheaper`);
    near(cut.buildCost, list.buildCost * 0.65, 1e4, `${id} ${spec.kind} ${spec.part}: build is 35% cheaper`);
    near(cut.listCost, list.cost, 2e4, 'the list price is on the forecast');
    assert.equal(cut.costK, 0.65); assert.equal(list.costK, 1); assert.equal(list.listCost, list.cost);
    assert.equal(cut.designDays, list.designDays); assert.equal(cut.failChance, list.failChance);
  }
  // the player and a rival pay the same for the same work on the same part
  { const st = fresh('haas'); const mine = DEV.forecast(st, 'haas', SPECS[2]), theirs = DEV.forecast(st, 'ferrari', SPECS[2]); assert.equal(mine.cost, theirs.cost); }
  assert.ok(!a.inbox.some((m) => /cost 35 percent less|Cost cap raised/.test(m.title)), 'a new career gets no note');
  ok('new career: every team, the player and the rivals, pays 35% less for upgrades, reliability work and research');
}
{
  // rivals use the cut: they start more projects in a season than at list prices
  const count = (list) => { const st = fresh('haas', 12); if (list) st.capBonus = { season: 2026, teamId: 'haas', amount: 1 }; let n = 0; const seen = new Set();
    runTo(st, (s) => { for (const id of S.teamIds(s)) if (id !== s.teamId) for (const p of s.teams[id].car.projects) { const k = id + p.id; if (!seen.has(k)) { seen.add(k); n++; } } return s.round >= s.calendar.length && !s.weekend; });
    return n; };
  const cut = count(false), list = count(true);
  assert.ok(cut > list * 1.2, `rivals started ${cut} projects against ${list} at list prices`);
  ok(`rivals started ${cut} projects in 2026 against ${list} at list prices`);
}
{
  // money paid, money saved, and the refund when a project is cancelled
  const st = fresh('haas'); const car = st.teams.haas.car; const cash0 = fin(st).cash, cap0 = fin(st).season.capSpend, spent0 = car.spent || 0;
  const r = DEV.startProject(st, 'haas', SPECS[0]); assert.ok(r.ok, r.reason);
  const f = r.forecast;
  assert.equal(cash0 - fin(st).cash, f.cost); assert.equal(fin(st).season.capSpend - cap0, f.cost, 'the cap counts what was paid');
  assert.equal((car.spent || 0) - spent0, f.cost); near(car.saved, f.listCost - f.cost, 2e4, 'the saving is on record');
  assert.equal(r.project.k, 0.65);
  const q = DEV.cancelQuote(st, 'haas', r.project.id); DEV.cancelProject(st, 'haas', r.project.id);
  assert.equal(fin(st).cash, cash0 - f.cost + q.refund); near(car.saved, (f.listCost - f.cost) - (q.refund / 0.65 - q.refund), 2e4, 'the saving comes back in step with the refund');
  ok(`a ${S.fmtMoney(f.listCost)} floor upgrade costs ${S.fmtMoney(f.cost)}; cash, cap spend and refund all use the price paid`);
}
{
  // an older career of any other owner: one note, no money, the price cut applies from the next load
  const st = fresh('williams'); delete st.grants.cap75; delete st.grants.dev35;
  const cash0 = fin(st).cash; const back = reload(st);
  assert.equal(fin(back).cash, cash0); assert.equal(back.capBonus, undefined); assert.equal(S.capLimit(back), S.costCap(2026));
  assert.equal(back.inbox.filter((m) => m.title === 'Car projects now cost 35 percent less').length, 1);
  assert.ok(!back.inbox.some((m) => /Cost cap raised/.test(m.title)));
  assert.equal(S.devCostK(back, 'williams'), 0.65);
  const again = reload(back); assert.equal(again.inbox.length, back.inbox.length, 'the note is sent once');
  ok('older career: one note about the price cut, no allowance');
}
{
  // the one career with the allowance, in 2026
  const st = fresh('astonmartin', 9); st.meta.id = 'local-fixture'; delete st.grants.cap75; delete st.grants.dev35;
  runTo(st, (s) => s.round >= 8 && !s.weekend);
  const room0 = S.capRoom(st), cash0 = fin(st).cash, spend0 = S.capSpend(st);
  const back = reload(st); const id = back.teamId;
  assert.deepEqual(back.capBonus, { season: 2026, teamId: 'astonmartin', amount: 75 * M });
  assert.equal(S.capLimit(back), 290 * M); assert.equal(S.capRoom(back) - room0, 75 * M); assert.equal(fin(back).cash, cash0); assert.equal(S.capSpend(back), spend0);
  assert.equal(S.capLimit(back, 'ferrari'), 215 * M, 'rivals keep the published cap');
  for (const t of S.teamIds(back)) assert.equal(S.devCostK(back, t), 1, 'this season keeps the list price for the whole grid');
  assert.equal(back.inbox.filter((m) => m.title === 'Cost cap raised by $75M for 2026').length, 1);
  assert.ok(!back.inbox.some((m) => m.title === 'Car projects now cost 35 percent less'));
  assert.equal(G.financeForecast(back).cap, 290 * M); assert.equal(G.financeForecast(back).capBonus, 75 * M);
  assert.equal(BOARD.objectives(back).find((o) => o.kind === 'cap').target, 290 * M);
  assert.equal(reload(back).inbox.length, back.inbox.length, 'granted once');
  // spend into the allowance: $40M over the published cap by the end of the year
  runTo(back, (s) => s.round >= s.calendar.length && !s.weekend);
  const need = 255 * M - S.capSpend(back); assert.ok(need > 0);
  S.charge(back, id, need, { cat: 'development', label: 'test spend', capped: true, force: true });
  runTo(back, (s) => s.phase === 'offseason');
  assert.ok(S.capSpend(back) > 215 * M && S.capSpend(back) <= 290 * M, `ended the year on ${S.fmtMoney(S.capSpend(back))}`);
  { const fines = fin(back).ledger.filter((l) => l.cat === 'fines'); assert.ok(!fines.some((l) => /Cost cap/.test(l.label)), 'no cost cap fine inside the allowance: ' + JSON.stringify(fines)); }
  assert.ok(!back.inbox.some((m) => m.title === 'Cost cap breach'), 'no breach');
  assert.notEqual(BOARD.objectives(back).find((o) => o.kind === 'cap').status, 'failed');
  assert.equal(G.seasonSummary(back).finance.cap, 290 * M);
  // 2027: the published cap again, and the price cut
  runTo(back, (s) => s.season === 2027 && s.phase !== 'offseason');
  const id27 = back.teamId;
  assert.equal(S.capBonus(back, id27), 0); assert.equal(S.capLimit(back, id27), S.costCap(2027)); for (const t of S.teamIds(back)) assert.equal(S.devCostK(back, t), 0.65);
  assert.equal(BOARD.objectives(back).find((o) => o.kind === 'cap').target, S.costCap(2027));
  ok('the named career: $290M cap in 2026 with no fine inside it, then the normal cap and 35% cheaper projects for every team from 2027');
}
{
  // over the allowance is still a breach
  const st = fresh('astonmartin', 9); st.meta.id = 'local-fixture'; delete st.grants.cap75;
  const back = reload(st); const id = back.teamId;
  runTo(back, (s) => s.round >= s.calendar.length && !s.weekend);
  S.charge(back, id, 300 * M - S.capSpend(back), { cat: 'development', label: 'test spend', capped: true, force: true });
  runTo(back, (s) => s.phase === 'offseason');
  const msg = back.inbox.find((m) => m.title === 'Cost cap breach'); assert.ok(msg, 'breach reported'); assert.match(msg.body, /\$290M cost cap/);
  ok('spending above $290M is still a breach, measured from $290M');
}
{
  // the same career in a later season, or another career in 2026: nothing
  const a = fresh('astonmartin', 9); a.meta.id = 'someoneelse'; delete a.grants.cap75; assert.equal(reload(a).capBonus, undefined);
  ok('other careers get no allowance');
}
console.log(`\n${n} checks passed`);
