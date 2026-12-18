// Update 14: Cadillac races its own General Motors power unit from 2028 (the user's call; the real plan is 2030).
// node tests/root-gm2028.mjs [save.json]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as G from '../js/mgr/game.js';
import * as ENG from '../js/mgr/car/engine.js';
import { engineById } from '../js/data/paddock.js';

let n = 0; const ok = (label) => { n++; console.log(`ok ${String(n).padStart(2)}  ${label}`); };
const fresh = (teamId, seed = 5) => G.newGame({ manager: { name: 'Test', background: 'engineer' }, teamId, seed });
const strip = (s) => { const o = JSON.parse(s); delete o.meta; return JSON.stringify(o); };
const notes = (st) => st.inbox.filter((m) => /Cadillac (will race|races) its own power unit|The Cadillac power unit races/.test(m.title));
function runTo(st, stopAt) {
  for (let g = 0; g < 6000; g++) {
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
const racedIn = (st) => st.round || 0;
const perfLine = (p) => `power ${p.power}, energy ${p.energy}, reliability ${p.reliability}, drivability ${p.drivability}`;
// what a save made by the build before update 14 looks like at this point: nothing confirmed, state version 2
function asOld(st, end = 2029) {
  const t = st.teams.cadillac; t.engine.next = null; t.engine.end = end; st.engines.gm.entry = null; st.regs.v = 2;
  st.inbox = st.inbox.filter((m) => !notes({ inbox: [m] }).length);
  return st;
}

// data
assert.equal(ENG.gmSeason(), 2028); assert.equal(engineById.gm.programme.targetYear, 2030, 'the real date stays in the data');
assert.equal(engineById.ferrari.contracts.cadillac, 2027);
ok('data: game year 2028, real plan 2030 kept, Ferrari supplies Cadillac to the end of 2027');

// 1. a new career with another team
let pre28 = null, mid28 = null;
{
  const st = fresh('astonmartin', 5);
  assert.equal(st.teams.cadillac.engine.supplier, 'ferrari'); assert.equal(st.teams.cadillac.engine.end, 2027); assert.equal(st.engines.gm.status, 'prospect');
  assert.equal(st.regs.next, 2030, 'the next engine rules are still 2030'); assert.equal(st.regs.v, ENG.ENGINE_STATE_V);
  const s0 = G.serialize(st); assert.equal(strip(G.serialize(G.deserialize(s0))), strip(s0), 'a new career loads unchanged');
  runTo(st, (s) => s.phase === 'offseason');
  assert.equal(st.teams.cadillac.engine.next, null, 'nothing is confirmed during 2026'); assert.equal(notes(st).length, 0);
  runTo(st, (s) => s.season === 2027 && s.phase === 'season');
  const eg = st.teams.cadillac.engine;
  assert.equal(eg.supplier, 'ferrari'); assert.equal(eg.next.supplier, 'gm'); assert.equal(eg.next.start, 2028); assert.equal(eg.next.works, true); assert.equal(eg.end, 2027);
  assert.deepEqual({ season: st.engines.gm.entry.season, team: st.engines.gm.entry.team }, { season: 2028, team: 'cadillac' });
  assert.equal(notes(st).length, 1); assert.equal(notes(st)[0].from, 'Paddock');
  const out = ENG.engineOutlook(st); assert.equal(out.supplier.cadillac, 'gm'); assert.equal(out.engines.gm.status, 'supplier');
  assert.ok(!ENG.engineTeams(st, 'ferrari', 2028).includes('cadillac'));
  assert.match(ENG.pitchView(st, 'williams', 'gm').blockers.join(' '), /for the Cadillac team alone/);
  ok('new career: confirmed at the start of 2027 for 2028, one paddock note, outlook shows it');
  runTo(st, (s) => s.phase === 'offseason');
  assert.equal(notes(st).length, 1, 'still one note');
  const best27 = Math.max(...Object.values(st.engines).filter((e) => e.status === 'supplier').map((e) => e.perf.power));
  runTo(st, (s) => s.season === 2028);
  pre28 = G.serialize(st); assert.equal(racedIn(st), 0);
  const gm = st.engines.gm; const c = st.teams.cadillac.engine;
  assert.deepEqual({ supplier: c.supplier, works: c.works, fee: c.fee, next: c.next, end: c.end }, { supplier: 'gm', works: true, fee: 0, next: null, end: null });
  assert.equal(gm.status, 'supplier'); assert.equal(gm.since, 2028); assert.equal(gm.entry, null);
  assert.ok(gm.perf.power > 78 && gm.perf.power < best27, `a first unit starts behind the best: ${perfLine(gm.perf)}, best power of 2027 ${best27}`);
  assert.ok(gm.perf.reliability >= 70 && gm.perf.reliability <= 98);
  assert.deepEqual(ENG.engineTeams(st, 'gm'), ['cadillac']); assert.ok(!ENG.engineTeams(st, 'ferrari').includes('cadillac')); assert.ok(ENG.engineTeams(st, 'ferrari').includes('ferrari'));
  assert.equal(ENG.engineOf(st, 'cadillac').name, 'Cadillac'); assert.equal(ENG.tieOf(st, 'cadillac').locked, true);
  const first = { ...gm.perf };
  console.log(`      2028 Cadillac unit: ${perfLine(first)}; Ferrari: ${perfLine(st.engines.ferrari.perf)}`);
  ok('2028: Cadillac is a works team on its own unit and no longer a Ferrari customer');
  runTo(st, (s) => racedIn(s) >= 1); mid28 = G.serialize(st);
  runTo(st, (s) => s.season === 2029 && s.phase === 'season');
  assert.equal(st.teams.cadillac.engine.supplier, 'gm'); assert.ok(st.engines.gm.perf.power > first.power, 'it develops like the others from its second season');
  assert.equal(st.regs.next, 2030);
  ok('2029: still its own unit and it has developed');
}

// 2. the player runs Cadillac
{
  const st = fresh('cadillac', 9);
  runTo(st, (s) => s.season === 2027 && s.phase === 'season');
  assert.equal(notes(st).length, 1); assert.equal(notes(st)[0].from, 'GM Performance Power Units'); assert.match(notes(st)[0].body, /Ferrari supply ends/);
  const q = ENG.cancelNextQuote(st, 'cadillac'); assert.equal(q.ok, false); assert.equal(ENG.cancelNext(st, 'cadillac').ok, false); assert.equal(st.teams.cadillac.engine.next.supplier, 'gm');
  const m = ENG.engineMarket(st, 'cadillac'); assert.equal(m.next.name, 'Cadillac'); assert.ok(m.next.projected && m.next.projected.power.mid > 70); assert.equal(m.contract.expiring, false);
  runTo(st, (s) => s.season === 2028 && s.phase === 'season');
  assert.equal(st.teams.cadillac.engine.supplier, 'gm'); assert.equal(ENG.engineMarket(st, 'cadillac').me.works, true);
  ok('player at Cadillac: told by General Motors, cannot cancel, races the unit in 2028');
}

// 3. saves made before update 14
{
  // 2027, mid season: confirmed on load for 2028
  const a = fresh('williams', 21); runTo(a, (s) => s.season === 2027 && racedIn(s) >= 2); asOld(a);
  const rngBefore = JSON.stringify(a.rng.n);
  const b = G.deserialize(G.serialize(a));
  assert.equal(b.teams.cadillac.engine.next.supplier, 'gm'); assert.equal(b.teams.cadillac.engine.next.start, 2028); assert.equal(b.teams.cadillac.engine.end, 2027); assert.equal(notes(b).length, 1);
  assert.equal(JSON.stringify(b.rng.n), rngBefore, 'no random number is drawn on load');
  const again = G.serialize(b); assert.equal(strip(G.serialize(G.deserialize(again))), strip(again), 'the second load changes nothing');
  runTo(b, (s) => s.season === 2028 && s.phase === 'season'); assert.equal(b.teams.cadillac.engine.supplier, 'gm');
  ok('old save in 2027: confirmed on load, switch at the 2028 rollover');
  // 2028 before the first race: in the car at once
  const c = asOld(G.deserialize(pre28)); c.teams.cadillac.engine = { supplier: 'ferrari', works: false, end: 2029, fee: 22450000, funding: 0, support: 0, fit: null, next: null }; c.engines.gm = { id: 'gm', status: 'prospect', perf: { ...engineById.gm.perf }, cap: 0, interest: 100, readiness: 55, since: null, entry: null, exit: null, talks: null, behind: 0 };
  assert.equal(racedIn(c), 0);
  const rng2 = JSON.stringify(c.rng.n); const d = G.deserialize(G.serialize(c));
  assert.equal(d.teams.cadillac.engine.supplier, 'gm'); assert.equal(d.teams.cadillac.engine.works, true); assert.equal(d.engines.gm.status, 'supplier'); assert.equal(d.engines.gm.since, 2028);
  assert.equal(notes(d).length, 1); assert.equal(JSON.stringify(d.rng.n), rng2);
  for (const id of Object.keys(d.engines)) if (id !== 'gm') assert.deepEqual(d.engines[id], c.engines[id], `${id} untouched`);
  const best = Math.max(...Object.values(d.engines).filter((e) => e.status === 'supplier' && e.id !== 'gm').map((e) => e.perf.power)); assert.ok(d.engines.gm.perf.power < best && d.engines.gm.perf.power > 78, perfLine(d.engines.gm.perf));
  const s2 = G.serialize(d); assert.equal(strip(G.serialize(G.deserialize(s2))), strip(s2));
  runTo(d, (s) => racedIn(s) >= 2); assert.equal(d.teams.cadillac.engine.supplier, 'gm'); assert.ok(!/NaN|Infinity/.test(G.serialize(d)));
  ok('old save in 2028 before the first race: the unit is in the car from round 1');
  // 2028 with a race already run: next season
  const e = asOld(G.deserialize(mid28)); e.teams.cadillac.engine = { supplier: 'ferrari', works: false, end: 2029, fee: 22450000, funding: 0, support: 0, fit: null, next: null }; e.engines.gm = { id: 'gm', status: 'prospect', perf: { ...engineById.gm.perf }, cap: 0, interest: 100, readiness: 55, since: null, entry: null, exit: null, talks: null, behind: 0 };
  const f = G.deserialize(G.serialize(e));
  assert.equal(f.teams.cadillac.engine.supplier, 'ferrari'); assert.equal(f.teams.cadillac.engine.next.supplier, 'gm'); assert.equal(f.teams.cadillac.engine.next.start, 2029); assert.equal(f.teams.cadillac.engine.end, 2028);
  ok('old save in 2028 after a race: confirmed for 2029, no change mid season');
  // 2026: nothing on load
  const g = fresh('haas', 3); g.regs.v = 2; g.teams.cadillac.engine.end = 2029; const h = G.deserialize(G.serialize(g));
  assert.equal(h.teams.cadillac.engine.next, null); assert.equal(notes(h).length, 0); assert.equal(h.regs.v, ENG.ENGINE_STATE_V);
  runTo(h, (s) => s.season === 2027 && s.phase === 'season'); assert.equal(h.teams.cadillac.engine.next.start, 2028); assert.equal(h.teams.cadillac.engine.end, 2027);
  ok('old save in 2026: nothing on load, confirmed at the start of 2027 like a new career');
}

// 4. a real save, read only
const file = process.argv[2];
if (file && fs.existsSync(file)) {
  const j = JSON.parse(fs.readFileSync(file, 'utf8')); const src = j.state || j;
  const st = G.deserialize(JSON.stringify(src)); const me = st.teamId;
  const pick = (o) => { const t = o.teams[me]; return JSON.stringify({ engine: t.engine, drivers: t.drivers, staff: t.staff, cash: t.finance.cash, sponsors: t.sponsors }); };
  console.log(`      ${file}: ${me}, ${st.date}, season ${st.season}, races run ${racedIn(st)}`);
  if (me !== 'cadillac') { const a = JSON.parse(pick(src)), b = JSON.parse(pick(JSON.parse(G.serialize(st)))); assert.deepEqual(b.engine, a.engine, 'the player\'s own engine deal is untouched'); assert.equal(b.cash, a.cash); }
  for (const id of Object.keys(src.engines)) if (id !== 'gm') assert.deepEqual(st.engines[id], src.engines[id], `${id} untouched`);
  for (const id of Object.keys(src.teams)) if (id !== 'cadillac') assert.deepEqual(st.teams[id].engine, src.teams[id].engine, `${id} engine deal untouched`);
  const c = st.teams.cadillac.engine; console.log(`      Cadillac after load: ${JSON.stringify(c)}`); console.log(`      note: ${notes(st).map((m) => m.title + ' | ' + m.body).join(' || ')}`);
  if (st.season >= 2027) assert.ok(c.supplier === 'gm' || (c.next && c.next.supplier === 'gm'));
  const s1 = G.serialize(st); assert.equal(strip(G.serialize(G.deserialize(s1))), strip(s1), 'second load is a no-op');
  if (c.supplier !== 'gm') { const Y = c.next.start; runTo(st, (s) => s.season === Y && s.phase === 'season'); assert.equal(st.teams.cadillac.engine.supplier, 'gm'); console.log(`      ${Y} Cadillac unit: ${perfLine(st.engines.gm.perf)}; Ferrari ${perfLine(st.engines.ferrari.perf)}; Honda ${perfLine(st.engines.honda.perf)}`); }
  ok('the real save: only Cadillac\'s power unit plan changes, and the switch happens');
}
console.log(`\n${n} checks passed`);
