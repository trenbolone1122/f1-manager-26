// fm_people_dept: CONTRACT.md Update 14 (Marc Hynes, Lewis Hamilton to 2032, final seasons). timeout 1500 node tests/fm_people_dept-u14.mjs
// Read only input, used when it is there (the checks that need it are skipped otherwise and say so):
//   /tmp/cur2.json      the user's career (Aston Martin, 6 December 2027, people version 6)
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import * as G from '../js/mgr/game.js';
import * as S from '../js/mgr/services.js';
import * as P from '../js/mgr/people.js';
import * as carMod from '../js/mgr/car.js';
import * as C from '../js/mgr/commercial.js';
import { unregisterTeam } from '../js/data/season.js';
import { STAFF } from '../js/data/world.js';
import { invariants } from './fm_people_dept-lib.mjs';

const SAVE = '/tmp/cur2.json';
G.setStrict(true);
let n = 0; const ok = (label) => { n++; console.log(`ok ${String(n).padStart(2)}  ${label}`); };
const skip = (label) => console.log(`skip   ${label}`);
const M = (x) => S.fmtMoney(x);
const fresh = (teamId = 'haas', seed = 26) => { unregisterTeam(); return G.newGame({ manager: { name: 'Team Principal', cc: 'gb', background: 'racer' }, teamId, seed }); };
const check = (state, where) => { const bad = []; invariants(state, where, (m) => bad.push(m)); assert.deepEqual(bad, [], bad.join('\n')); };
const clone = (state) => G.deserialize(G.serialize(state));
const strip = (state) => { const o = JSON.parse(G.serialize(state)); delete o.meta; if (o.state) delete o.state.meta; return JSON.stringify(o); };
const cash = (state, teamId = state.teamId) => state.teams[teamId].finance.cash;
const copyOK = (text, what) => assert.ok(!/[\u2014\u2013!]|\p{Extended_Pictographic}/u.test(text), `${what}: ${text}`);
const where = (state) => JSON.stringify(Object.entries(state.teams).map(([id, t]) => [id, t.drivers, t.reserve, t.academy, t.staff.td, t.staff.aero, t.staff.re, t.staff.sd, t.staff.tp || null]));
const KEYS = ['overall', 'pace', 'racecraft', 'consistency', 'tyre', 'wet'];
const HAM0 = P.startRating('hamilton');

// The game loop without a browser. people = the player's driver and staff decisions are made for him too.
const auto = (state, people) => { for (const m of people ? [carMod, P, C] : [carMod, C]) if (typeof m.autoManage === 'function') m.autoManage(state); };
function play(state, stopAt, { people = false, each = null, step = 1 } = {}) {
  let since = 0;
  for (let g = 0; g < 9000; g++) {
    if (stopAt(state)) return state;
    const r = G.advance(state, { maxDays: step }); since += r.days || 0;
    if (since >= 7 || r.stop) { auto(state, people); since = 0; }
    if (each) each(state);
    if (!r.stop) continue;
    for (const m of state.inbox) m.read = true;
    if (r.stop === 'weekend') { const w = G.weekend(state); for (const x of w.sessions) if (x.status !== 'done') G.simSession(state, x.id, { engine: 'fast' }); G.finishWeekend(state); }
    else if (r.stop === 'seasonEnd') G.endSeason(state);
    else if (r.stop === 'newSeason') G.startNextSeason(state);
    else if (r.dismissed) { const o = G.jobOffers(state)[0]; assert.ok(o, 'a dismissed manager has an offer'); G.acceptOffer(state, o.id || o.teamId || o); }
    if (each) each(state);
  }
  assert.fail('the career did not reach the point the test asked for');
}
const season = (y) => (s) => s.season === y && s.phase !== 'offseason';
const load = (file) => { unregisterTeam(); const raw = readFileSync(file, 'utf8'), j = JSON.parse(raw); return { old: j.state || j, state: G.deserialize(j.state ? JSON.stringify(j.state) : raw) }; };
// Hamilton while the rule protects him: every number at least what the career started with, not stopping, not stopped
const protectedNow = (s) => s.season < 2032 || (s.season === 2032 && s.phase !== 'offseason');
function hamiltonHolds(s, label) {
  const d = s.drivers.hamilton; assert.ok(d, `${label}: Hamilton is in the career`);
  assert.notEqual(d.role, 'retired', `${label} ${s.date}: Hamilton has retired`);
  if (s.season < 2032) assert.ok(!d.retiring, `${label} ${s.date}: Hamilton has announced his retirement`);
  for (const k of KEYS) assert.ok(d.rating[k] >= HAM0.rating[k], `${label} ${s.date}: Hamilton's ${k} is ${d.rating[k]}, he started with ${HAM0.rating[k]}`);
  assert.ok(d.potential >= HAM0.potential, `${label} ${s.date}: potential ${d.potential}`);
}

// ---------- 1. Marc Hynes ----------
{
  const state = fresh('cadillac', 3), h = state.staff['marc-hynes'];
  assert.deepEqual(h.rating, { overall: 85, pitStops: 82, operations: 86, regulations: 88 });
  assert.equal(h.team, 'cadillac'); assert.equal(h.role, 'sd'); assert.equal(state.people.v, 9);
  assert.equal(Math.round(82 * 0.45 + 86 * 0.3 + 88 * 0.25), 85);
  // an older save: he gains what the overall lacks on each skill, wherever he works, and nothing is ever lowered
  const old = fresh('haas', 4); old.people.v = 6;
  old.staff['marc-hynes'].rating = { overall: 71.4, pitStops: 68.2, operations: 73, regulations: 75.1 };
  const up = G.deserialize(G.serialize(old)).staff['marc-hynes'].rating;
  assert.deepEqual(up, { overall: 85, pitStops: 81.8, operations: 86.6, regulations: 88.7 });
  const high = fresh('haas', 4); high.people.v = 6; high.staff['marc-hynes'].rating = { overall: 88, pitStops: 90, operations: 86, regulations: 87 };
  assert.deepEqual(G.deserialize(G.serialize(high)).staff['marc-hynes'].rating, { overall: 88, pitStops: 90, operations: 86, regulations: 87 });
  ok(`Marc Hynes: 85 overall (82, 86, 88) in a new career; an older save lifts him by what the overall lacks (71.4 to 85, skills ${up.pitStops}, ${up.operations}, ${up.regulations}); a higher rating is left alone`);
}

// ---------- 2. Hamilton: migration ----------
{
  const old = fresh('williams', 11); old.people.v = 6;
  const d = old.drivers.hamilton, team = d.team, contract = JSON.stringify(d.contract);
  Object.assign(d.rating, { overall: 87.1, pace: 84.3, racecraft: 91.9, consistency: 87.5, tyre: 91.9, wet: 92.1 }); d.potential = 90; d.retiring = true;
  const back = G.deserialize(G.serialize(old)), b = back.drivers.hamilton;
  for (const k of KEYS) assert.equal(b.rating[k], HAM0.rating[k]);
  assert.equal(b.potential, HAM0.potential); assert.ok(!b.retiring); assert.equal(b.team, team); assert.equal(JSON.stringify(b.contract), contract);
  assert.equal(where(back), where(old));
  // numbers above the start are kept
  const hi = fresh('williams', 11); hi.people.v = 6; hi.drivers.hamilton.rating.pace = 97; hi.drivers.hamilton.potential = 96;
  const hb = G.deserialize(G.serialize(hi)).drivers.hamilton; assert.equal(hb.rating.pace, 97); assert.equal(hb.potential, 96);
  // already retired: a free agent again, with his numbers
  const gone = fresh('williams', 11); gone.people.v = 6; gone.season = 2026;
  { const g = gone.drivers.hamilton, t = gone.teams[g.team]; const idx = t.drivers.indexOf('hamilton'); P.retire(gone, g); g.retired = 2026; Object.assign(g.rating, { overall: 80, pace: 78 });
    // the seat he left is filled the way the game fills it, so that the save is a legal one
    if (idx >= 0 && t.drivers[idx] == null) { const sub = Object.values(gone.drivers).filter((x) => x.role === 'free' && x.sl).sort((a, b2) => b2.rating.overall - a.rating.overall)[0]; P.place(gone, sub, { team: t.id, seat: 'race', salary: 1e6, end: 2027, status: 0, win: 0, podium: 0 }, null, null); } }
  const gb = G.deserialize(G.serialize(gone)), g2 = gb.drivers.hamilton;
  assert.equal(g2.role, 'free'); assert.equal(g2.team, null); assert.ok(!g2.contract); assert.equal(g2.retired, undefined); assert.equal(g2.rating.overall, HAM0.rating.overall);
  assert.equal(where(gb), where(gone), 'nobody else moves'); check(gb, 'Hamilton unretired');
  // after the 2032 season the migration leaves him alone
  const late = fresh('williams', 11); late.people.v = 6; late.season = 2033; late.drivers.hamilton.rating.overall = 84; late.drivers.hamilton.retiring = true;
  const lb = G.deserialize(G.serialize(late)).drivers.hamilton; assert.equal(lb.rating.overall, 84); assert.equal(lb.retiring, true);
  ok('Hamilton, older saves: his numbers and potential come back to at least the starting values, higher ones stay, an announced retirement is withdrawn, a retired Hamilton is a free agent again; team and contract untouched; from 2033 nothing is changed');
}

// ---------- 3. the user's career ----------
if (existsSync(SAVE)) {
  const { old, state } = load(SAVE);
  assert.equal(old.people.v, 6); assert.equal(state.people.v, 9);
  assert.deepEqual(state.staff['marc-hynes'].rating, { overall: 85, pitStops: 82, operations: 86, regulations: 88 });
  assert.equal(state.staff['marc-hynes'].team, old.staff['marc-hynes'].team); assert.equal(state.staff['marc-hynes'].salary, old.staff['marc-hynes'].salary);
  const h0 = old.drivers.hamilton, h = state.drivers.hamilton;
  for (const k of KEYS) assert.equal(h.rating[k], Math.max(h0.rating[k], HAM0.rating[k]), `Hamilton ${k}`);
  assert.equal(h.potential, Math.max(h0.potential, HAM0.potential));
  { // Update 15: this career gains Adrian Newey as team principal on load (tests/fm_people_dept-u15.mjs); nobody else moves
    const was = JSON.parse(JSON.stringify(old)); if (state.people.steps && state.people.steps['u15-newey'] !== 'skipped') was.teams[was.teamId].staff.tp = 'adrian-newey';
    assert.equal(where(state), where(was), 'nobody moves on load'); }
  for (const [id, d] of Object.entries(old.drivers)) { const now = state.drivers[id]; assert.deepEqual([now.team, now.role, now.contract, now.next || null, now.morale, !!now.retiring], [d.team, d.role, d.contract, d.next || null, d.morale, !!d.retiring], `${id} is where he was`);
    if (id !== 'hamilton') assert.deepEqual(now.rating, d.rating, `${id} rating`); }
  const newey = state.people.steps && state.people.steps['u15-newey'] !== 'skipped' ? 'adrian-newey' : null;   // Update 15: he is this career's team principal from the first load
  for (const [id, p] of Object.entries(old.staff)) { if (id === newey) continue; const now = state.staff[id]; assert.deepEqual([now.team, now.st, now.salary, now.end, now.role], [p.team, p.st, p.salary, p.end, p.role], `${id} is where he was`); if (id !== 'marc-hynes') assert.deepEqual(now.rating, p.rating, `${id} rating`); }
  for (const id of Object.keys(old.teams)) assert.equal(cash(state, id), old.teams[id].finance.cash, `${id} cash`);
  const had = new Set(old.inbox.map((m) => m.id)), added = state.inbox.filter((m) => !had.has(m.id) && m.cat === 'people' && !/^You are chief executive\./.test(m.title));   // the Update 15 note is checked in its own test
  assert.deepEqual(added.map((m) => m.title), ['Final seasons']); copyOK(added[0].body, 'note');
  assert.match(added[0].body, /Fernando Alonso has announced his retirement/); assert.deepEqual(added[0].link, { screen: 'drivers', params: { tab: 'market', kind: 'retired' } });
  // loading twice changes nothing
  const twice = G.deserialize(G.serialize(state)); assert.equal(strip(twice), strip(state)); check(state, 'user save');
  const rows = P.comebackMarket(state), by = Object.fromEntries(rows.map((r) => [r.id, r]));
  assert.deepEqual([by.alonso.kind, by.alonso.ok, by.hulkenberg.kind, by.ricciardo.kind, by.kubica.kind], ['stay', true, 'join', 'return', 'return']);
  assert.equal(by.ricciardo.rust, 3); assert.equal(by.kubica.rust, 1); assert.equal(by.alonso.rust, 0);
  ok(`the user's career loads as saved: nobody moves, contracts, cash and every other rating unchanged; Hynes 85; Hamilton ${h0.rating.overall} back to ${h.rating.overall} (potential ${h.potential}); one note; a second load changes nothing; ${rows.filter((r) => r.ok).length} drivers can be asked (${rows.filter((r) => r.ok).map((r) => r.id).join(', ')})`);

  {
    // Alonso races on for two seasons: Bearman, signed for his seat, is cancelled at the usual cost
    const s = clone(state), info = P.comebackInfo(s, 'alonso'), opt = info.seats.race.options.find((x) => x.incoming);
    assert.equal(info.seats.race.pick, true); assert.equal(opt.id, 'bearman'); assert.equal(opt.cost, Math.round(s.drivers.bearman.next.salary * 0.5));
    assert.equal(P.comebackDriver(s, 'alonso', { years: 2 }).ok, false, 'someone has to make way');
    const c0 = cash(s), r = P.comebackDriver(s, 'alonso', { years: 2, replaces: 'bearman' });
    assert.equal(r.ok, true); assert.equal(r.kind, 'stay'); assert.equal(c0 - cash(s), opt.cost); assert.equal(s.drivers.bearman.next, null);
    const a = s.drivers.alonso; assert.ok(!a.retiring); assert.equal(a.final, 2029); assert.equal(a.finalFrom, 2028);
    assert.deepEqual([a.next.team, a.next.seat, a.next.end, a.next.salary, a.next.status], ['astonmartin', 'race', 2029, info.seats.race.salary, s.drivers.alonso.contract.status]);
    assert.deepEqual(a.rating, state.drivers.alonso.rating, 'no rust for a driver who never left');
    assert.equal(P.comebackInfo(s, 'alonso').ok, false);
    play(s, season(2028), { each: (x) => hamiltonHolds(x, 'user save') });
    assert.deepEqual(s.teams.astonmartin.drivers.slice().sort(), ['alonso', 'hamilton']); assert.equal(s.drivers.alonso.contract.end, 2029); check(s, 'user save, Alonso stays');
    // the other way: Hamilton makes way and Bearman takes Hamilton's seat
    const s2 = clone(state); assert.equal(P.comebackDriver(s2, 'alonso', { years: 1, replaces: 'hamilton', then: 'release' }).ok, true);
    assert.deepEqual([s2.drivers.bearman.next.replaces, s2.drivers.bearman.next.then], ['hamilton', 'release']);
    play(s2, season(2028)); assert.deepEqual(s2.teams.astonmartin.drivers.slice().sort(), ['alonso', 'bearman']); assert.notEqual(s2.drivers.hamilton.role, 'retired'); check(s2, 'user save, Hamilton makes way');
    ok(`the user's career, Alonso asked to race on: two seasons at ${M(info.seats.race.salary)} a year, ${M(opt.cost)} to cancel Bearman, he races for Aston Martin in 2028 with Hamilton on a contract to 2029; or Hamilton makes way and Bearman keeps his deal`);
  }
  {
    // nothing done before the winter ends: Alonso retires, and comes straight back in the 2028 pre-season.
    // Update 15 makes Adrian Newey this career's team principal on load (tests/fm_people_dept-u15.mjs). The return of a retired
    // Newey is therefore played on the same save under another career id, where no per-career step runs and he is still retired.
    const other = JSON.parse(JSON.stringify(old)); other.meta = { ...other.meta, id: 'fm-u14-other' }; unregisterTeam();
    const s = G.deserialize(JSON.stringify(other)); assert.equal(s.staff['adrian-newey'].st, 'retired'); assert.equal(P.postOf(s), 'both'); assert.equal(state.staff['adrian-newey'].role, 'tp');
    play(s, season(2028), { each: (x) => hamiltonHolds(x, 'user save') });
    const a = s.drivers.alonso; assert.equal(a.role, 'retired'); assert.equal(a.retired, 2027); assert.deepEqual(s.teams.astonmartin.drivers.slice().sort(), ['bearman', 'hamilton']);
    const info = P.comebackInfo(s, 'alonso'); assert.deepEqual([info.ok, info.kind, info.start, info.first, info.rust], [true, 'return', 'now', 2028, 0]);
    const before = { ...a.rating }, c0 = cash(s), sev = info.seats.race.options.find((x) => x.id === 'bearman').severance;
    const r = P.comebackDriver(s, 'alonso', { years: 1, seat: 'race', replaces: 'bearman', then: 'release' });
    assert.equal(r.ok, true); assert.equal(c0 - cash(s), sev); assert.deepEqual(a.rating, before);
    assert.deepEqual([a.role, a.team, a.contract.end, a.final, a.finalFrom], ['race', 'astonmartin', 2028, 2028, 2028]); assert.ok(s.teams.astonmartin.drivers.includes('alonso')); check(s, 'user save, Alonso back');
    // Newey as technical director. Briatore could return too, as team principal (Update 15 replaced the refusal); he is not asked here.
    const ni = P.staffComebackInfo(s, 'adrian-newey'), c1 = cash(s), holder = ni.slots[0].holder, sv = ni.slots[0].severance;
    assert.deepEqual([ni.ok, ni.role, ni.title, ni.overall, ni.first], [true, 'td', 'Managing Technical Partner', 95, 2028]);
    { const fb = P.staffComebackInfo(s, 'flavio-briatore'); assert.deepEqual([fb.ok, fb.role, fb.posts], [true, 'tp', ['tp']]); }
    const eff0 = P.staffEffect(s, 'astonmartin', 'designSpeed');
    const nr = P.staffComeback(s, 'adrian-newey', { years: 2 }); assert.equal(nr.ok, true); assert.equal(c1 - cash(s), sv);
    const nw = s.staff['adrian-newey']; assert.deepEqual([nw.role, nw.st, nw.team, nw.end, nw.fin, nw.finFrom, nw.rating.overall, nw.rating.design], ['td', 'active', 'astonmartin', 2029, 2029, 2028, 95, 99]);
    assert.equal(s.teams.astonmartin.staff.td, 'adrian-newey'); assert.notEqual(s.staff[holder].team, 'astonmartin'); assert.equal(P.staffInfo(s, 'adrian-newey').title, 'Managing Technical Partner');
    assert.equal(P.staffComebackInfo(s, 'adrian-newey').ok, false, 'two seasons is the most');
    const eff1 = P.staffEffect(s, 'astonmartin', 'designSpeed');
    assert.ok(eff1 > eff0, 'the car is designed faster with him'); check(s, 'user save, Newey back');
    // Alonso adds his second season during 2028; both stop for good when their contracts end
    let asked = false;
    play(s, season(2029), { each: (x) => { hamiltonHolds(x, 'user save'); assert.equal(x.staff['adrian-newey'].st, 'active'); if (x.season === 2028) assert.equal(x.drivers.alonso.role, 'race');
      if (!asked && x.drivers.alonso.retiring && x.season === 2028) { asked = true; const e = P.comebackInfo(x, 'alonso'); assert.equal(e.kind, 'extend'); assert.equal(P.extendComeback(x, 'alonso').ok, true); assert.equal(x.drivers.alonso.final, 2029); assert.ok(!x.drivers.alonso.retiring); } } });
    assert.ok(asked, 'he announced the end of his final contract during 2028');
    assert.equal(s.drivers.alonso.role, 'race'); assert.equal(s.staff['adrian-newey'].team, 'astonmartin'); assert.equal(P.age(s, s.staff['adrian-newey']) >= 70, true);
    play(s, season(2030), { each: (x) => { hamiltonHolds(x, 'user save'); if (x.season === 2029) { assert.equal(x.drivers.alonso.role, 'race'); assert.equal(x.staff['adrian-newey'].st, 'active'); } } });
    assert.equal(s.drivers.alonso.role, 'retired'); assert.equal(s.drivers.alonso.retired, 2029); assert.equal(P.comebackInfo(s, 'alonso').ok, false); assert.match(P.comebackInfo(s, 'alonso').reason, /stays retired/);
    assert.equal(s.staff['adrian-newey'].st, 'retired'); assert.equal(s.staff['adrian-newey'].retired, 2029); assert.equal(P.staffComebackInfo(s, 'adrian-newey').ok, false);
    assert.ok(s.inbox.some((m) => m.title === 'Adrian Newey retires')); check(s, 'user save 2030');
    for (const m of s.inbox) { copyOK(m.title, 'inbox title'); if (m.cat === 'people') copyOK(m.body || '', `inbox body of ${m.title}`); }
    ok(`the user's career, the winter over: Alonso (retired after 2027) comes back at once for 2028 with no rust, ${M(sev)} severance to Bearman, adds 2029 during 2028 and stops for good after it; Newey returns as technical director (95, design speed ${eff0.toFixed(3)} to ${eff1.toFixed(3)}), ${M(sv)} severance to ${s.staff[holder].name}, works 2028 and 2029 at 69 and 70 and retires for good; Briatore could return as team principal (played on the save under another career id, where Newey is still retired)`);
  }
} else skip(`the user's career (no ${SAVE})`);

// ---------- 4. Newey in the data ----------
{
  const best = STAFF.filter((x) => x.role === 'td').sort((a, b) => b.rating.overall - a.rating.overall)[0], alt = STAFF.find((x) => x.id === 'adrian-newey').alt;
  assert.deepEqual(alt, { role: 'td', title: 'Managing Technical Partner', rating: { overall: 95, design: 99, reliability: 90, leadership: 93 }, est: true });
  assert.ok(alt.rating.overall > best.rating.overall, `Newey ${alt.rating.overall} against ${best.name} ${best.rating.overall}`);
  ok(`Newey's technical figures (95: design 99, reliability 90, leadership 93, marked as an estimate) put him above every technical director in the data (${best.name}, ${best.rating.overall})`);
}

// ---------- 5. one career with every kind of comeback ----------
{
  const state = fresh('astonmartin', 26), me = 'astonmartin';
  const D = (id) => state.drivers[id];
  // a retired driver, at once: rust for the full seasons away, once, four at most
  {
    const s = clone(state), d = s.drivers.ricciardo, info = P.comebackInfo(s, 'ricciardo'), r0 = { ...d.rating };
    assert.deepEqual([info.kind, info.start, info.first, info.rust, info.overall], ['return', 'now', 2026, 1, 79]);
    assert.equal(P.comebackDriver(s, 'ricciardo', { years: 2, seat: 'race' }).ok, false, 'both seats are taken: someone makes way');
    const c0 = cash(s), sev = info.seats.race.options.find((x) => x.id === 'stroll').severance;
    const r = P.comebackDriver(s, 'ricciardo', { years: 2, seat: 'race', replaces: 'stroll', then: 'release' });
    assert.equal(r.ok, true); assert.equal(r.rust, 1); assert.equal(c0 - cash(s), sev);
    for (const k of KEYS) assert.equal(d.rating[k], r0[k] - 1, k);
    assert.deepEqual([d.role, d.team, d.contract.end, d.contract.salary, d.final, d.finalFrom], ['race', me, 2027, info.seats.race.salary, 2027, 2026]);
    assert.equal(s.drivers.stroll.team === me, false); check(s, 'Ricciardo back');
    assert.equal(P.dealType(s, 'ricciardo', 'race').ok, false); assert.match(P.dealType(s, 'ricciardo', 'race').reason, /final contract to 2027/);
    // released during his final seasons: what is left of them is still open, the rust is not taken twice
    assert.equal(P.releaseDriver(s, 'ricciardo').ok, true); const again = P.comebackInfo(s, 'ricciardo');
    assert.deepEqual([again.ok, again.kind, again.rust, again.years], [true, 'return', 0, [1, 2]]);
    const long = clone(state); long.drivers.ricciardo.retired = 2015; assert.equal(P.comebackInfo(long, 'ricciardo').rust, 4);
    const res = clone(state), out = res.teams[me].reserve; assert.equal(P.comebackDriver(res, 'ricciardo', { years: 1, seat: 'reserve' }).ok, true);
    assert.equal(res.teams[me].reserve, 'ricciardo'); assert.notEqual(res.drivers[out].team === me && res.drivers[out].role === 'reserve', true); check(res, 'Ricciardo reserve');
    ok(`Ricciardo (retired after 2024) signs at once like a free agent: race seat for two seasons at ${M(info.seats.race.salary)} with ${M(sev)} severance to Stroll, one point of rust on every number, taken once; four points at most; or the reserve role`);
  }
  // the career: Alonso (own, retiring) one season, Hulkenberg (rival, retiring) two, Ricciardo reserve for one, Newey one
  D('alonso').retiring = true; D('alonso').contract.end = 2026; D('hulkenberg').retiring = true; D('hulkenberg').contract.end = 2026;
  const ai = P.comebackInfo(state, 'alonso'); assert.deepEqual([ai.ok, ai.kind, ai.start, ai.first, ai.rust, ai.seats.race.pick], [true, 'stay', 'next', 2027, 0, false]);
  assert.equal(ai.seats.reserve, undefined);
  const a0 = { ...D('alonso').rating }, cA = cash(state);
  assert.equal(P.comebackDriver(state, 'alonso', { years: 3 }).ok, false);
  assert.equal(P.comebackDriver(state, 'alonso', { years: 1 }).ok, true); assert.equal(cash(state), cA);
  assert.deepEqual([D('alonso').next.team, D('alonso').next.end, D('alonso').final, D('alonso').finalFrom, !!D('alonso').retiring], [me, 2027, 2027, 2027, false]); assert.deepEqual(D('alonso').rating, a0);
  const hi = P.comebackInfo(state, 'hulkenberg'); assert.deepEqual([hi.ok, hi.kind, hi.start, hi.rust, hi.seats.race.pick], [true, 'join', 'next', 0, true]);
  assert.deepEqual(hi.seats.race.options.map((x) => x.id), ['alonso', 'stroll'], 'both seats are taken for 2027: one of the two makes way');
  assert.equal(P.comebackDriver(state, 'hulkenberg', { years: 2, seat: 'race', replaces: 'stroll', then: 'release' }).ok, true);
  assert.deepEqual([D('hulkenberg').next.team, D('hulkenberg').next.end, D('hulkenberg').final, D('hulkenberg').team, !!D('hulkenberg').retiring], [me, 2028, 2028, 'audi', false]);
  assert.equal(P.comebackDriver(state, 'ricciardo', { years: 1, seat: 'reserve' }).ok, true); assert.equal(state.teams[me].reserve, 'ricciardo');
  // cancelling a comeback puts the driver back where he was: retiring
  { const s = clone(state); assert.equal(P.cancelNext(s, 'hulkenberg').ok, true); const h = s.drivers.hulkenberg; assert.equal(h.retiring, true); assert.equal(h.final, undefined); assert.equal(P.comebackInfo(s, 'hulkenberg').kind, 'join'); }
  // Newey stepped aside for the player in this career: he returns as technical director for one season
  const n0 = P.staffComebackInfo(state, 'adrian-newey'), cN = cash(state), td0 = state.teams[me].staff.td;
  assert.deepEqual([n0.ok, n0.role, n0.overall, n0.first], [true, 'td', 95, 2026]);
  assert.equal(P.staffComeback(state, 'adrian-newey', { years: 1 }).ok, true); assert.equal(cN - cash(state), n0.slots[0].severance);
  assert.equal(state.teams[me].staff.td, 'adrian-newey'); assert.equal(state.staff['adrian-newey'].fin, 2026); assert.notEqual(state.staff[td0].team, me);
  assert.equal(P.staffDealType(state, 'adrian-newey').ok, false);
  // two people the game made up, at rival teams, old enough to retire this winter
  const gen = [state.teams.williams.staff.sd, state.teams.alpine.staff.aero];
  for (const id of gen) { state.staff[id].gen = true; state.staff[id].born = '1950-03-03'; }
  check(state, 'set up');
  const mine = () => [...Object.values(state.drivers).filter((d) => d.final != null).map((d) => d.id), ...Object.values(state.staff).filter((p) => p.fin != null).map((p) => p.id)].sort();
  const each = (x) => { hamiltonHolds(x, 'comebacks'); };
  // 2026: Newey adds his second season
  play(state, (s) => s.phase === 'season' && s.round >= 3, { each });
  const ne = P.staffComebackInfo(state, 'adrian-newey'); assert.deepEqual([ne.ok, ne.kind, ne.extend.end], [true, 'extend', 2027]);
  assert.equal(P.extendStaffComeback(state, 'adrian-newey').ok, true); assert.equal(state.staff['adrian-newey'].end, 2027); assert.equal(P.staffComebackInfo(state, 'adrian-newey').ok, false);
  play(state, season(2027), { each });
  check(state, '2027');
  assert.deepEqual(state.teams[me].drivers.slice().sort(), ['alonso', 'hulkenberg']); assert.equal(D('alonso').contract.end, 2027); assert.equal(D('hulkenberg').contract.end, 2028);
  assert.ok(state.teams.audi.drivers.every(Boolean) && !state.teams.audi.drivers.includes('hulkenberg'));
  assert.equal(D('ricciardo').role, 'retired'); assert.equal(D('ricciardo').retired, 2026); assert.equal(P.comebackInfo(state, 'ricciardo').ok, false, 'no second comeback');
  assert.ok(state.inbox.some((m) => m.title === 'Daniel Ricciardo retires'));
  assert.equal(state.teams[me].staff.td, 'adrian-newey');
  for (const id of gen) { const p = state.staff[id]; assert.ok(p, `${id} is kept`); assert.deepEqual([p.st, p.retired, p.team], ['retired', 2026, null]); assert.ok(p.lastTeam); }
  const gm = P.staffComebackMarket(state, { role: 'sd' }).find((r) => r.id === gen[0]); assert.ok(gm && gm.ok && gm.generated);
  // the generated sporting director comes back for two seasons
  const gi = P.staffComebackInfo(state, gen[0]), sd0 = state.teams[me].staff.sd, cG = cash(state);
  assert.equal(P.staffComeback(state, gen[0], { years: 2 }).ok, true); assert.equal(cG - cash(state), gi.slots[0].severance);
  assert.deepEqual([state.teams[me].staff.sd, state.staff[gen[0]].fin, state.staff[gen[0]].end, state.staff[gen[0]].salary], [gen[0], 2028, 2028, gi.salary]); if (sd0) assert.notEqual(state.staff[sd0].team, me);
  check(state, '2027 staff');
  // 2027: Alonso's final contract runs out; he is asked for the second season
  let told = null;
  play(state, (s) => s.season === 2027 && s.drivers.alonso.retiring, { each });
  told = state.inbox.find((m) => m.title === 'Fernando Alonso will retire' && /one more season/.test(m.body));
  assert.ok(told, 'the player is told and offered the last season'); assert.deepEqual(told.link, { screen: 'drivers', params: { tab: 'market', kind: 'retired', back: 'alonso' } });
  const ex = P.comebackInfo(state, 'alonso'); assert.deepEqual([ex.ok, ex.kind, ex.extend.end, ex.extend.salary], [true, 'extend', 2028, D('alonso').contract.salary]);
  assert.equal(P.comebackDriver(state, 'alonso', {}).ok, true); assert.deepEqual([D('alonso').final, D('alonso').contract.end, !!D('alonso').retiring], [2028, 2028, false]);
  assert.equal(P.comebackInfo(state, 'alonso').ok, false); assert.match(P.comebackInfo(state, 'alonso').reason, /Two final seasons is the most/);
  assert.ok(!D('hulkenberg').retiring, 'Hulkenberg has a season left');
  play(state, season(2028), { each });
  check(state, '2028');
  assert.deepEqual(state.teams[me].drivers.slice().sort(), ['alonso', 'hulkenberg']);
  const nw = state.staff['adrian-newey']; assert.deepEqual([nw.st, nw.retired, nw.team], ['retired', 2027, null]); assert.equal(P.staffComebackInfo(state, 'adrian-newey').ok, false);
  assert.equal(state.teams[me].staff.sd, gen[0]);
  // 2028: both drivers stop, neither can be asked again; rivals never touched them
  play(state, season(2029), { each: (x) => { each(x); if (x.season === 2028) for (const id of ['alonso', 'hulkenberg']) { assert.equal(x.drivers[id].role, 'race'); assert.equal(x.drivers[id].team, me); assert.ok(!x.drivers[id].next); } } });
  for (const id of ['alonso', 'hulkenberg']) { assert.equal(D(id).role, 'retired'); assert.equal(D(id).retired, 2028); const i = P.comebackInfo(state, id); assert.equal(i.ok, false); assert.match(i.reason, /stays retired/); assert.equal(P.comebackDriver(state, id, { years: 1, seat: 'race' }).ok, false); }
  const done = P.comebackMarket(state).filter((r) => ['alonso', 'hulkenberg', 'ricciardo'].includes(r.id)); assert.equal(done.length, 3); assert.ok(done.every((r) => !r.ok && r.reason));
  assert.deepEqual([state.staff[gen[0]].st, state.staff[gen[0]].retired], ['retired', 2028]); assert.equal(P.staffComebackInfo(state, gen[0]).ok, false);
  // the other generated retiree was never asked: kept for three seasons, then gone
  assert.ok(state.staff[gen[1]], 'kept in 2029');
  const later = clone(state); later.season = 2030; P.staffNewSeason(later); assert.equal(later.staff[gen[1]], undefined, 'purged in 2030'); assert.ok(later.staff[gen[0]], 'the one who came back is kept a little longer'); assert.ok(later.staff['adrian-newey']);
  assert.deepEqual(mine(), ['adrian-newey', 'alonso', gen[0], 'hulkenberg', 'ricciardo'].sort(), 'nobody but the people the player asked has a final contract');
  for (const m of state.inbox) { copyOK(m.title, 'inbox title'); if (m.cat === 'people') copyOK(m.body || '', `inbox body of ${m.title}`); }
  ok('one career: Alonso (own, retiring) stays for 2027 and adds 2028; Hulkenberg (Audi, retiring) joins for 2027 and 2028 in Stroll\'s seat; Ricciardo is reserve for 2026; all three stop for good when the contract ends and cannot be asked again; Newey works 2026 and 2027 as technical director; a generated sporting director who retired at Williams works 2027 and 2028; an unasked generated retiree is kept until 2029 and gone in 2030');
}

// ---------- 6. Hamilton to the end of 2032, then age catches up ----------
{
  const runs = [];
  for (const [teamId, seed] of [['haas', 26], ['mclaren', 7], ['ferrari', 41]]) {
    const state = fresh(teamId, seed); let weeks = 0, kept = 0;
    play(state, (s) => !protectedNow(s), { people: true, step: 7, each: (s) => { if (!protectedNow(s)) return; weeks++; hamiltonHolds(s, `${teamId} ${seed}`);
      for (const p of Object.values(s.staff)) { if (p.st === 'retired' && p.gen) { kept++; assert.ok(s.season - p.retired <= 3 + 1, `${p.id} retired after ${p.retired} is still here in ${s.season}`); } assert.equal(p.fin, undefined); }
      for (const d of Object.values(s.drivers)) assert.equal(d.final, undefined, `${d.id} has a final contract nobody gave him`); } });
    // the 2032 season is over: from here he ages and can stop
    const d = state.drivers.hamilton, after32 = { role: d.role, overall: d.rating.overall, retiring: !!d.retiring };
    play(state, season(2034), { people: true, step: 7 });
    check(state, `${teamId} ${seed} 2034`);
    runs.push({ teamId, seed, weeks, kept: kept > 0, after32, in34: { role: d.role, overall: d.rating.overall } });
  }
  for (const r of runs) assert.ok(r.in34.role === 'retired' || r.in34.overall < HAM0.rating.overall, `${r.teamId} ${r.seed}: by 2034 he has aged or stopped (${JSON.stringify(r)})`);
  assert.ok(runs.some((r) => r.in34.role === 'retired'), `he retires after 2032 in at least one career (${JSON.stringify(runs)})`);
  ok(`Hamilton in three careers left alone (${runs.map((r) => `${r.teamId} ${r.seed}`).join(', ')}): every number at or above his starting ${HAM0.rating.overall} and never retiring or retired up to the end of the 2032 season; in 2034 ${runs.map((r) => (r.in34.role === 'retired' ? 'retired' : `${r.in34.role} at ${r.in34.overall}`)).join(', ')}; rival teams never use final contracts; no retired generated member of staff outstays three seasons (${runs.some((r) => r.kept) ? 'some were seen' : 'none retired from a post in these careers, check 8 covers it'})`);
}

console.log(`\n${n} checks passed`);
