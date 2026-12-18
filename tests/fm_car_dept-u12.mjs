// fm_car_dept: update 12, a twelfth team. The car department's side of it.
//   node tests/fm_car_dept-u12.mjs            everything
//   node tests/fm_car_dept-u12.mjs quick      without the two long parts (12 teams for two seasons, 11 teams against commit 9b65cf3)
// Parts:
//   1. makers that would supply a new team, and the reasons of those that would not
//   2. the hook alone in pre-season (the user's career on 1 January 2027 when the copy is there, and a new career)
//   3. the hook alone in the off-season, and the winter that builds the first car
//   4. through the game: a team founded in the off-season races two full seasons, saved and loaded unchanged on the way
//   5. a career that never founds a team is the same, byte for byte, as with the car department of commit 9b65cf3
//   6. the real saves load the same with both
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as G from '../js/mgr/game.js';
import * as S from '../js/mgr/services.js';
import * as C from '../js/mgr/car.js';
import CAR from '../js/mgr/car.js';
import * as P from '../js/mgr/people.js';
import * as K from '../js/mgr/commercial.js';
import * as ENG from '../js/mgr/car/engine.js';
import * as MODEL from '../js/mgr/car/model.js';
import { ENGINES, engineById, FACILITIES } from '../js/data/paddock.js';
import { TEAMS, teamById, registerTeam, unregisterTeam, CUSTOM_TEAM_ID } from '../js/data/season.js';

const QUICK = process.argv.includes('quick');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const T12 = CUSTOM_TEAM_ID;
// The imported manager starts at 2eb4ce3. Use its unchanged 11-team career
// generator when the earlier upstream history is not part of this checkout.
let BASE_COMMIT = '9b65cf3';
try { execFileSync('git', ['cat-file', '-e', BASE_COMMIT + '^{commit}'], { cwd: ROOT, stdio: 'ignore' }); }
catch {
  BASE_COMMIT = '2eb4ce3';
  console.log('Historical 9b65cf3 not present; using imported manager', BASE_COMMIT, 'for the offseason save.');
}
const USER_SAVE = '/tmp/u10/save-TEST0001.json';
const clone = (x) => JSON.parse(JSON.stringify(x));
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} against ${b}`);
const log = (...a) => console.log(...a);
const notRun = [];

const fresh = (teamId = 'haas', seed = 26) => { unregisterTeam(); return G.newGame({ manager: { name: 'Test', cc: 'gb', background: 'engineer' }, teamId, seed }); };
const loadSave = (file) => { unregisterTeam(); const raw = fs.readFileSync(file, 'utf8'); const j = JSON.parse(raw); return G.deserialize(j.state ? JSON.stringify(j.state) : raw); };
const entrySeason = (state) => (state.phase === 'offseason' ? state.season + 1 : state.season);
const FORM = { name: 'Northwind Racing', short: 'Northwind', code: 'NWR', engine: null, title: null, livery: { mode: 'auto', follow: 'name' }, manage: false };

// The car side alone: a bare team record (money copied from the smallest real team) and the hook. Not a team that can race.
function addBare(state, form) {
  const since = entrySeason(state);
  const def = { id: T12, name: form.name, short: form.short, code: form.code, chassis: `${form.code}01`, pu: null, base: 'Silverstone, United Kingdom', principal: null, color: '#19b5a5', color2: '#f2f2f2',
    drivers: [], perf: null, sponsors: [], livery: { base: '#19b5a5', secondary: '#101418', accent: '#f2f2f2', finish: 'gloss', design: 'bands' }, custom: true, since, follow: 'name' };
  registerTeam(def);
  const f = clone(state.teams.haas.finance); f.ledger = []; f.season = { income: {}, costs: {}, capSpend: 0 }; delete f.last;
  state.teams[T12] = { id: T12, name: def.name, short: def.short, color: def.color, color2: def.color2, isPlayer: false, finance: f, form: { prestige: 12, lastPos: 12, seasons: 0, recent: [] },
    drivers: [], reserve: null, academy: [], staff: {}, livery: { ...def.livery }, sponsors: [] };
  state.customTeams = [def];
  return { def, res: C.onTeamAdded(state, T12, { def, season: since, form }) };
}
// a customer supply from a maker that races and has room (the only kind before update 14b)
const plainRow = (r) => r.ok && r.kind === 'customer' && !r.first && !r.beyond;
const paceOrder = (state) => { const p = C.gridPerf(state); return Object.keys(p).sort((a, b) => MODEL.carPerfRaw(state, b).pace - MODEL.carPerfRaw(state, a).pace); };
const slowestOther = (state) => Object.keys(state.teams).filter(id => id !== T12 && state.teams[id].car).reduce((m, id) => Math.min(m, MODEL.carPerfRaw(state, id).pace), 1e9);
const rawGap = (state) => slowestOther(state) - MODEL.carPerfRaw(state, T12).pace;
const weakest = (state) => Object.values(state.engines).filter(e => e.status === 'supplier').sort((a, b) => MODEL.puPower(a.perf) - MODEL.puPower(b.perf))[0].id;
const carSide = (state, ids) => JSON.stringify(ids.map(id => [id, state.teams[id].car, state.teams[id].engine, state.teams[id].facilities]));
const engineCost = (state, id) => (state.teams[id].finance.season.costs.engine || 0);

function playWeekend(state) { const w = G.weekend(state); for (const s of w.sessions) if (s.status !== 'done') G.simSession(state, s.id, { engine: 'fast' }); G.finishWeekend(state); }
// Plays on with every department's routine decisions until `until(state, stop)` is true. -> the stop that ended it
function play(state, until, { manage = true } = {}) {
  const run = () => { if (manage) for (const m of [C, P, K]) if (typeof m.autoManage === 'function') m.autoManage(state); };
  let guard = 0, since = 0; run();
  for (;;) {
    if (guard++ > 6000) throw new Error('play: stuck');
    const r = G.advance(state, { maxDays: 7 }); since += r.days || 0;
    if (since >= 7 || r.stop) { run(); since = 0; }
    if (!r.stop) { if (until(state, null)) return null; continue; }
    for (const m of state.inbox) m.read = true;
    if (r.stop === 'decision') { if (r.dismissed) { const o = G.jobOffers(state); assert.ok(o.length, 'dismissed with an offer to take'); G.acceptOffer(state, o[0].teamId); } }
    else if (r.stop === 'weekend') playWeekend(state);
    else if (r.stop === 'seasonEnd') G.endSeason(state);
    else if (r.stop === 'newSeason') { if (until(state, 'newSeason')) return 'newSeason'; G.startNextSeason(state); run(); continue; }
    if (until(state, r.stop)) return r.stop;
  }
}

// What the hook must leave behind, in either phase.
function checkHook(state, res, { engine, before, where }) {
  const Y = entrySeason(state); const t = state.teams[T12];
  assert.equal(res.ok, true, `${where}: hook ok`);
  assert.equal(res.engine, engine, `${where}: the chosen maker`); assert.equal(res.changed, false);
  // engine: customer, three seasons from the entry season, at that season's customer price
  const eg = t.engine;
  assert.equal(eg.supplier, engine); assert.equal(eg.works, false); assert.equal(eg.end, Y + 2, `${where}: three seasons`);
  assert.equal(eg.fee, res.fee); assert.ok(Number.isInteger(eg.fee) && eg.fee > 15e6 && eg.fee <= ENG.supplyPriceCap(Y), `${where}: customer price ${eg.fee}`);
  assert.equal(eg.funding, 0); assert.equal(eg.support, 0); assert.equal(eg.fit, null); assert.equal(eg.next, null);
  if (state.phase === 'offseason') assert.equal(eg.from, Y, `${where}: the deal starts with the entry season`); else assert.ok(!('from' in eg), `${where}: no start field in pre-season`);
  assert.ok(C.engineTeams(state, engine, Y).includes(T12), `${where}: counted as a customer in ${Y}`);
  assert.ok(C.engineTeams(state, engine, Y).length <= engineById[engine].capacity, `${where}: within the maker's capacity`);
  assert.equal(C.tieOf(state, T12), null);
  // facilities of a new operation
  for (const f of FACILITIES) { const x = t.facilities[f.id]; assert.equal(x.level, C.NEW_OPERATION[f.id], `${where}: ${f.id} level`); assert.equal(x.condition, 100); assert.equal(x.project, null); }
  assert.equal(C.designSlots(state, T12), 2);
  // the car: last, a little behind the slowest, and its own
  const car = t.car; const order = paceOrder(state);
  assert.equal(order.length, 12); assert.equal(order[11], T12, `${where}: slowest car`); assert.equal(res.car.rank, 12); assert.equal(res.car.of, 12);
  const gap = rawGap(state);
  assert.ok(gap >= C.ENTRY_MIN_GAP - 1e-9 && gap <= C.ENTRY_GAP + 1e-9, `${where}: gap ${gap}`);
  near(car.entry.gap, gap, 1e-9, `${where}: recorded gap`); near(res.car.gapPace, gap, 0.006, `${where}: reported gap`);
  near(res.car.gapSec, gap * 0.054, 0.006, `${where}: seconds on a 90 second lap`);
  assert.equal(car.entry.season, Y); assert.equal(car.season, Y); assert.equal(car.name, 'NWR01'); assert.equal(res.car.name, 'NWR01');
  assert.equal(car.entry.behind, order[10]); assert.equal(res.car.behind, order[10]);
  const perf = C.carPerf(state, T12); const all = C.gridPerf(state);
  for (const k of ['pace', 'power', 'aero', 'tyreWear', 'reliability']) assert.ok(perf[k] > 30 && perf[k] <= 100, `${where}: ${k} ${perf[k]}`);
  // its own parts are at least as reliable as level 72 (and no better than 84); the rest is the power unit's reliability
  const own = (MODEL.carPerfRaw(state, T12).reliability - 0.4 * state.engines[engine].perf.reliability) / 0.6;
  assert.ok(own >= 72 - 0.05 && own <= 84 + 0.05, `${where}: own parts reliability ${own}`); assert.ok(perf.reliability >= 60, `${where}: a car that can finish (${perf.reliability})`);
  assert.equal(Math.min(...Object.values(all).map(p => p.pace)), perf.pace);
  for (const pid of C.PART_IDS) { const part = car.parts[pid]; assert.equal(part.mk, 1); assert.equal(part.n, 0); for (const s of ['aero', 'power', 'tyre', 'rel']) if (part[s] != null) assert.ok(part[s] >= 20 && part[s] <= 99.5, `${where}: ${pid}.${s} ${part[s]}`); }
  assert.deepEqual(car.projects, []); assert.equal(car.spent, 0); assert.deepEqual(Object.keys(car.next).sort(), [...C.DEV_PARTS].sort());
  // nobody else moved, no money moved, no random number drawn, the state is still plain data
  if (before) {
    assert.equal(carSide(state, before.ids), before.side, `${where}: the other teams' cars, engines and facilities are untouched`);
    assert.equal(JSON.stringify(state.rng), before.rng, `${where}: no random draw`);
    assert.equal(JSON.stringify(before.ids.map(id => state.teams[id].finance)), before.money, `${where}: no money moved`);
    assert.equal(JSON.stringify(state.engines), before.engines, `${where}: makers untouched`);
    assert.equal(state.inbox.length, before.inbox);
  }
  assert.deepEqual(clone(t), t, `${where}: plain JSON`);
  // development is ready: the views answer, the allowance is a new team's, a project can be priced
  const ov = C.devOverview(state, T12);
  assert.equal(ov.order.length, 12); assert.equal(ov.car.attrs[0].rank, 12); assert.equal(ov.car.name, 'NWR01'); assert.equal(ov.slots.total, 2);
  assert.equal(ov.atr.pct, 115); assert.match(ov.atr.basis, /^A new team gets the largest allowance/);
  assert.equal(ov.next.name, state.phase === 'offseason' ? 'NWR01' : 'NWR02');
  const fl = C.facilityList(state, T12); assert.equal(fl.length, FACILITIES.length); for (const f of fl) assert.ok(f.rank >= 1 && f.rank <= 12 && f.image);
  const mk = C.engineMarket(state, T12); assert.equal(mk.me.id, engine); assert.equal(mk.contract.end, Y + 2); assert.equal(mk.contract.from, state.phase === 'offseason' ? Y : null);
  assert.equal(mk.suppliers.find(s => s.mine).id, engine);
  for (const pr of mk.prospects) if (pr.pitch) { const rs = pr.pitch.factors.find(x => x.key === 'results'); assert.match(rs.note, /^A new team with no results yet/, `${where}: ${pr.id} results note`); }
  for (const id of before ? before.ids : []) { const o = C.devOverview(state, id); assert.equal(o.order.length, 12); C.facilityList(state, id); C.engineMarket(state, id); }
}
const snapshot = (state) => { const ids = Object.keys(state.teams); return { ids, side: carSide(state, ids), rng: JSON.stringify(state.rng), money: JSON.stringify(ids.map(id => state.teams[id].finance)), engines: JSON.stringify(state.engines), inbox: state.inbox.length }; };
// Days of the car department alone, on a throwaway state.
const carDays = (state, n) => { for (let i = 0; i < n; i++) { state.date = S.addDays(state.date, 1); CAR.onDay(state); } };

// ---------- two trees of commit 9b65cf3; the second gets this tree's car department (and the team registry it imports) ----------
// The first is the released game: it plays the career that part 3 and 4 start from, and it is what parts 5 and 6 compare against.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fm_car_dept-u12-'));
process.on('exit', () => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* nothing to clean */ } });
const mine = ['js/mgr/car.js', 'js/mgr/car/model.js', 'js/mgr/car/dev.js', 'js/mgr/car/engine.js', 'js/mgr/car/facilities.js', 'js/data/season.js'];
for (const name of ['base', 'mine']) { fs.mkdirSync(path.join(tmp, name)); execFileSync('sh', ['-c', `git -C "${ROOT}" archive ${BASE_COMMIT} js | tar -x -C "${path.join(tmp, name)}"`]); }
for (const f of mine) fs.copyFileSync(path.join(ROOT, f), path.join(tmp, 'mine', f));
const driver = path.join(tmp, 'driver.mjs');
fs.writeFileSync(driver, `
import fs from 'node:fs'; import crypto from 'node:crypto';
const [root, mode, ...args] = process.argv.slice(2);
const G = await import(root + '/js/mgr/game.js'); const mods = [await import(root + '/js/mgr/car.js'), await import(root + '/js/mgr/people.js'), await import(root + '/js/mgr/commercial.js')];
const hex = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);
// the career without the three things that differ between any two runs: its id and the two clock times in its header
const sha = (txt) => { const j = JSON.parse(txt); for (const o of [j, j.meta || {}]) for (const k of ['id', 'created', 'updated']) delete o[k]; return hex(JSON.stringify(j)); };
if (mode === 'load') { for (const f of args) { const raw = fs.readFileSync(f, 'utf8'); const j = JSON.parse(raw); const st = G.deserialize(j.state ? JSON.stringify(j.state) : raw); console.log(f.split('/').pop(), Object.keys(st.teams).length, sha(G.serialize(st))); } }
else {
  const [teamId, seed, seasons, out] = args; const state = G.newGame({ manager: { name: 'Same', cc: 'gb', background: 'engineer' }, teamId, seed: +seed });
  const manage = () => { for (const m of mods) if (typeof m.autoManage === 'function') m.autoManage(state); };
  let done = 0, since = 0, guard = 0; manage();
  while (done < +seasons) {
    if (guard++ > 6000) throw new Error('stuck');
    const r = G.advance(state, { maxDays: 7 }); since += r.days || 0;
    if (since >= 7 || r.stop) { manage(); since = 0; }
    if (!r.stop) continue;
    for (const m of state.inbox) m.read = true;
    if (r.stop === 'decision') { if (r.dismissed) G.acceptOffer(state, G.jobOffers(state)[0].teamId); }
    else if (r.stop === 'weekend') { const w = G.weekend(state); for (const s of w.sessions) if (s.status !== 'done') G.simSession(state, s.id, { engine: 'fast' }); G.finishWeekend(state); if (state.round % 8 === 0) console.log('r', state.season, state.round, sha(G.serialize(state))); }
    else if (r.stop === 'seasonEnd') { G.endSeason(state); done++; console.log('end', state.season, sha(G.serialize(state))); }
    else if (r.stop === 'newSeason') { G.startNextSeason(state); manage(); console.log('new', state.season, sha(G.serialize(state))); }
  }
  console.log('final', Object.keys(state.teams).length, sha(G.serialize(state)));
  if (out) fs.writeFileSync(out, G.serialize(state));
}
`);
const runIn = (name, ...args) => execFileSync(process.execPath, [driver, path.join(tmp, name), ...args], { encoding: 'utf8', maxBuffer: 1 << 24 });

// ---------- 1. makers ----------
{
  const state = fresh();
  const rows = C.entryEngines(state, 2026);
  assert.equal(rows.length, ENGINES.length, 'every maker is listed');
  for (const r of rows) {
    for (const k of ['id', 'name', 'maker', 'brand', 'fee', 'power', 'rating', 'ok', 'reason', 'teams', 'capacity', 'years', 'start', 'end']) assert.ok(k in r, `row has ${k}`);
    // update 14b: a maker outside Formula 1 is a works entry (five seasons, no fee); every other row is a customer supply as before
    if (r.kind === 'works') { assert.equal(r.years, 5); assert.equal(r.end, 2030); assert.equal(r.fee, 0); assert.ok(Number.isInteger(r.funding) && r.funding > 0); }
    else { assert.equal(r.kind, 'customer'); assert.equal(r.years, 3); assert.equal(r.end, 2028); assert.ok(Number.isInteger(r.fee) && r.fee > 0); assert.equal(r.funding, 0); }
    assert.equal(r.start, 2026);
    assert.equal(r.ok, !r.reason || r.obliged, `${r.id}: ok false always has a reason`);
    if (r.reason) { assert.match(r.reason, /\.$/); assert.ok(!/[!\u2014]/.test(r.reason)); }
    if (r.ok) { assert.ok(r.car && r.car.rank === 12 && r.car.of === 12, `${r.id}: outlook`); assert.ok(r.car.gapPace >= C.ENTRY_MIN_GAP && r.car.gapPace <= C.ENTRY_GAP); assert.equal(r.car.estimate, !!r.first); } else assert.equal(r.car, null);
  }
  const ok = rows.filter(r => r.ok); assert.ok(ok.length >= 1, 'somebody would supply in 2026');
  assert.deepEqual(rows.map(r => r.ok), [...rows.map(r => r.ok)].sort((a, b) => b - a), 'makers that would supply come first');
  for (let i = 1; i < ok.length; i++) assert.ok(ok[i - 1].rating >= ok[i].rating, 'best unit first');
  for (const r of rows) {
    const e = state.engines[r.id]; const E = engineById[r.id];
    // update 14b: every maker can be chosen, except General Motors before its unit races
    if (r.id === 'gm') { assert.equal(r.ok, false); assert.match(r.reason, /being built for Cadillac and first races in 2028/); }
    else if (e.status !== 'supplier') { assert.equal(r.ok, true); assert.equal(r.kind, 'works'); assert.equal(r.tag, 'Works team'); assert.equal(r.first, true); }
    else if (C.engineTeams(state, r.id, 2026).length >= E.capacity) { assert.equal(r.ok, true); assert.equal(r.beyond, true); assert.equal(r.tag, 'FIA approval'); assert.match(r.note, /The FIA approves one more/); }
    else { assert.equal(r.ok, true, `${r.id} has room`); assert.equal(r.beyond, false); assert.equal(r.tag, ''); }
  }
  // a maker that is leaving does not take a new team on
  const leaving = ok.find(r => state.engines[r.id].status === 'supplier').id; state.engines[leaving].exit = 2026;
  const r2 = C.entryEngines(state, 2027).find(r => r.id === leaving); assert.equal(r2.ok, false); assert.equal(r2.reason, `${engineById[leaving].name} leaves Formula 1 after 2026.`);
  state.engines[leaving].exit = null;
  // a maker that has signed its entry with another team is not on offer
  state.engines.toyota.entry = { season: 2027, team: 'haas', signed: '2026-02-01', support: 0 };
  { const ty = C.entryEngines(state, 2027).find(r => r.id === 'toyota'); assert.equal(ty.ok, false); assert.match(ty.reason, /^Toyota has signed its entry for 2027 with Haas\.$/); }
  state.engines.toyota.entry = null;
  // everybody full (update 14b): each maker in Formula 1 takes one team over its normal number with FIA approval, and the hook books the chosen one
  const cap = {}; for (const E of ENGINES) { cap[E.id] = E.capacity; if (state.engines[E.id].status === 'supplier') E.capacity = C.engineTeams(state, E.id, 2026).length; }
  try {
    const full = C.entryEngines(state, 2026); const racing = full.filter(r => state.engines[r.id].status === 'supplier');
    assert.ok(racing.length >= 5 && racing.every(r => r.ok && r.beyond && r.kind === 'customer' && r.tag === 'FIA approval' && !r.obliged), 'every maker in Formula 1 can be chosen over capacity');
    const s2 = clone(state); const { res } = addBare(s2, { ...FORM, engine: 'mercedes' });
    assert.equal(res.ok, true); assert.equal(res.engine, 'mercedes'); assert.equal(res.changed, false); assert.equal(res.beyond, true);
    assert.equal(C.engineTeams(s2, 'mercedes', 2026).length, engineById.mercedes.capacity + 1);
    // one over is the limit
    const again = C.entryEngines(s2, 2026).find(r => r.id === 'mercedes');
    assert.equal(again.ok, true, 'the row of the team that holds the extra place stays selectable for that team');
    const third = ENG.entryEngines(s2, 2026, 'another').find(r => r.id === 'mercedes'); assert.equal(third.ok, false); assert.match(third.reason, /already supplies one team more than its normal \d\.$/);
  } finally { for (const E of ENGINES) E.capacity = cap[E.id]; unregisterTeam(); }
  log('1. makers: ok');
}

// ---------- 2. the hook alone, pre-season ----------
function preseasonHook(state, where) {
  assert.equal(state.phase, 'preseason'); assert.equal(Object.keys(state.teams).length, 11);
  const rows = C.entryEngines(state); const ok = rows.filter(plainRow); const wk = weakest(state);      // works entries and the over-capacity supply: tests/fm_car_dept-u14.mjs
  const gaps = {};
  for (const r of ok) {
    const s = clone(state); unregisterTeam(); const before = snapshot(s);
    const { res } = addBare(s, { ...FORM, engine: r.id });
    checkHook(s, res, { engine: r.id, before, where: `${where} ${r.id}` });
    near(res.car.gapPace, r.car.gapPace, 0.006, `${where} ${r.id}: the outlook told the truth`); assert.equal(res.car.behind, r.car.behind); near(res.car.pace, r.car.pace, 0.011, `${where} ${r.id}: outlook pace`);
    gaps[r.id] = rawGap(s);
    if (r.id === wk) near(gaps[r.id], C.ENTRY_GAP, 1e-9, `${where}: exactly ${C.ENTRY_GAP} with the weakest unit`);
  }
  // a better unit is never a slower first car
  for (let i = 1; i < ok.length; i++) if (MODEL.puPower(state.engines[ok[i - 1].id].perf) >= MODEL.puPower(state.engines[ok[i].id].perf) && state.engines[ok[i - 1].id].perf.drivability >= state.engines[ok[i].id].perf.drivability)
    assert.ok(gaps[ok[i - 1].id] <= gaps[ok[i].id] + 1e-9, `${where}: ${ok[i - 1].id} no further back than ${ok[i].id}`);
  // a maker that cannot supply: the best that can is taken, and the hook says so
  const no = rows.find(r => !r.ok);
  { const s = clone(state); unregisterTeam(); const { res } = addBare(s, { ...FORM, engine: no.id }); assert.equal(res.ok, true); assert.equal(res.engine, ok[0].id); assert.equal(res.changed, true); assert.equal(s.teams[T12].engine.supplier, ok[0].id); }
  // the game develops the car when the player does not; the player's own team is left alone
  const s = clone(state); unregisterTeam(); addBare(s, { ...FORM, engine: ok[0].id });
  const p0 = MODEL.carPerfRaw(s, T12).pace; const e0 = engineCost(s, T12);
  carDays(s, 75);
  const car = s.teams[T12].car;
  assert.ok(car.projects.length + car.log.length >= 2, `${where}: the game started projects (${car.projects.length} running, ${car.log.length} fitted)`);
  assert.ok(car.spent > 2e6, `${where}: money went into the car (${car.spent})`); assert.ok(MODEL.carPerfRaw(s, T12).pace > p0 || car.projects.length > 0);
  // Update 13: a new team's weak point is reliability and the routine fixes that first, so the first aero part can come a testing period later.
  { let used = car.atr && car.atr.runs > 0; for (let d = 0; d < 150 && !used; d++) { carDays(s, 1); used = s.teams[T12].car.atr.runs > 0; } assert.ok(used, `${where}: wind tunnel runs used within the first 225 days`); }
  assert.ok(C.atrStatus(s, T12).runsLeft >= 0);
  assert.ok(engineCost(s, T12) > e0, `${where}: the supply is billed in the entry season`);
  const sp = clone(state); unregisterTeam(); addBare(sp, { ...FORM, engine: ok[0].id }); sp.teamId = T12;
  carDays(sp, 40); assert.equal(sp.teams[T12].car.projects.length, 0, `${where}: nothing is started for the player`); assert.equal(sp.teams[T12].car.spent, 0);
  const f = C.forecast(sp, T12, { kind: 'upgrade', part: 'floor', intensity: 'normal', testing: 'standard' });
  assert.equal(f.ok, true, `${where}: the player can start a floor upgrade (${f.reasons})`); assert.ok(f.car.pace > 0.5, `${where}: a floor is worth ${f.car.pace}`);
  const st = C.startProject(sp, T12, { kind: 'upgrade', part: 'floor', intensity: 'normal', testing: 'standard' }); assert.equal(st.ok, true); assert.equal(sp.teams[T12].car.projects.length, 1);
  unregisterTeam();
  return gaps;
}
{
  const g = preseasonHook(fresh(), 'new career');
  log('2. hook alone, pre-season, new career: ok, gaps', JSON.stringify(Object.fromEntries(Object.entries(g).map(([k, v]) => [k, +v.toFixed(2)]))));
  if (fs.existsSync(USER_SAVE)) {
    const st = loadSave(USER_SAVE); assert.equal(st.teamId, 'astonmartin'); assert.equal(st.date, '2027-01-01');
    const rows = C.entryEngines(st);
    assert.deepEqual(rows.filter(plainRow).map(r => r.id), ['honda', 'redbullford', 'audi'], 'the user\'s career: Honda, Red Bull Ford and Audi have room');
    for (const id of ['mercedes', 'ferrari']) { const r = rows.find(x => x.id === id); assert.equal(r.ok, true); assert.equal(r.beyond, true); assert.match(r.note, /The FIA approves one more/); }
    const gu = preseasonHook(st, 'user career');
    near(gu.audi, 2.5, 1e-9, 'user career: Audi is the weakest unit');
    log('   the user\'s career on 1 Jan 2027: ok, gaps', JSON.stringify(Object.fromEntries(Object.entries(gu).map(([k, v]) => [k, +v.toFixed(2)]))));
  } else notRun.push(`part 2 on the user's career: ${USER_SAVE} is not there`);
}

// ---------- 3. the hook alone, off-season, and the first winter ----------
let offseason = null;      // an 11 team career on the day after its first season, as this build loads it (reused by part 4)
{
  // a career played and saved by the released build (9b65cf3) to the day after its first season, loaded here
  const file = path.join(tmp, 'offseason.json');
  runIn('base', 'career', 'haas', '26', '1', file);
  unregisterTeam(); const state = G.deserialize(fs.readFileSync(file, 'utf8'));
  assert.equal(state.phase, 'offseason'); assert.equal(state.season, 2026); assert.equal(Object.keys(state.teams).length, 11);
  offseason = G.serialize(state);
  const rows = C.entryEngines(state); const ok = rows.filter(plainRow); assert.ok(ok.length >= 1);
  assert.ok(rows.every(r => r.start === 2027 && r.end === (r.kind === 'works' ? 2031 : 2029))); assert.ok(ok.every(r => r.car.estimate === true && r.car.season === 2027));
  for (const r of ok) {
    const s = G.deserialize(offseason); const before = snapshot(s);
    const { res } = addBare(s, { ...FORM, engine: r.id });
    checkHook(s, res, { engine: r.id, before, where: `off-season ${r.id}` });
    assert.ok(!C.engineTeams(s, r.id, 2026).includes(T12), 'not a customer in the season that has just ended');
    // nothing is billed before the entry season
    const e0 = engineCost(s, T12); ENG.engineMonth(s); assert.equal(engineCost(s, T12), e0, `off-season ${r.id}: no supply fee before the first season`);
    unregisterTeam();
  }
  // the winter: every other team builds its new car, then the first car is placed against them by the same rule
  const run = (bank) => {
    const s = G.deserialize(offseason); addBare(s, { ...FORM, engine: ok[0].id });
    let banked = 0;
    if (bank) {
      for (const part of ['floor', 'frontWing']) { const r = C.startProject(s, T12, { kind: 'research', part, intensity: 'rush', testing: 'standard' }); assert.equal(r.ok, true, `research for the first car: ${r.reason}`); }
      carDays(s, 20);
    }
    s.season = 2027; s.date = '2027-01-01'; s.phase = 'preseason';
    const others = Object.keys(s.teams).filter(id => id !== T12); const rngBefore = JSON.stringify(s.rng);
    CAR.onNewSeason(s);
    const car = s.teams[T12].car; const order = paceOrder(s);
    assert.equal(order[11], T12, 'still the slowest after the winter'); assert.equal(car.season, 2027); assert.equal(car.name, 'NWR01'); assert.equal(car.entry.season, 2027);
    const gap = rawGap(s); assert.ok(gap >= C.ENTRY_MIN_GAP - 0.03 && gap <= C.ENTRY_GAP + 0.03, `gap after the winter ${gap}`); near(car.entry.gap, gap, 0.011, 'recorded gap');
    assert.equal(car.entry.behind, order[10]); assert.deepEqual(car.projects, []); assert.equal(car.spent, 0);
    assert.equal(Math.max(...Object.values(C.gridPerf(s)).map(p => p.pace)), 100, 'the best car is 100 again');
    assert.equal(s.teams[T12].engine.end, 2029); const e0 = engineCost(s, T12); ENG.engineMonth(s); assert.ok(engineCost(s, T12) > e0, 'billed from the entry season');
    // second winter: an ordinary car now
    return { s, gap, others, rngBefore };
  };
  const plain = run(false); const withBank = run(true);
  if (ok[0].id === weakest(plain.s)) near(plain.gap, C.ENTRY_GAP, 0.03, 'weakest unit after the winter');
  assert.ok(withBank.gap < plain.gap - 0.05 || Math.abs(withBank.gap - C.ENTRY_MIN_GAP) < 0.03, `work banked before the first race closes the gap (${withBank.gap} against ${plain.gap}) but never past ${C.ENTRY_MIN_GAP}`);
  // the season after, the founded team is an ordinary team in the winter step
  { const s = clone(plain.s); s.season = 2028; s.date = '2028-01-01'; CAR.onNewSeason(s); assert.equal(s.teams[T12].car.season, 2028); assert.equal(s.teams[T12].car.name, 'NWR02'); assert.equal(C.atrStatus(s, T12).pct, 115); assert.doesNotMatch(C.atrStatus(s, T12).basis, /new team/); }
  // the other eleven cars come out of the winter exactly as they do with no twelfth team
  {
    const a = G.deserialize(offseason); a.season = 2027; a.date = '2027-01-01'; a.phase = 'preseason'; unregisterTeam(); CAR.onNewSeason(a);
    assert.equal(carSide(plain.s, plain.others), carSide(a, plain.others), 'the winter of the eleven is not changed by the twelfth');
    for (const k of ['car.winter', 'car.eng', 'car.dev', 'car.ai']) assert.equal(plain.s.rng.n[k], a.rng.n[k], `and it draws the same random numbers from ${k}`);
  }
  unregisterTeam();
  log(`3. hook alone, off-season and first winter: ok (gap ${plain.gap.toFixed(2)}, with work banked ${withBank.gap.toFixed(2)})`);
}

// ---------- 4. through the game: two full seasons with 12 teams ----------
if (QUICK) notRun.push('part 4 (12 teams for two seasons): quick mode');
else if (typeof G.foundTeam !== 'function') notRun.push('part 4 (12 teams for two seasons): G.foundTeam does not exist in this tree yet');
else {
  const state = G.deserialize(offseason);
  const en = G.teamEntry(state); assert.equal(en.ok, true, `a team can be founded in the off-season: ${en.reason}`); assert.equal(en.season, 2027);
  const opt = G.teamEntryOptions(state); const eng = opt.engines.find(plainRow); assert.ok(eng, 'the options offer a maker');
  assert.deepEqual(opt.engines.map(e => [e.id, e.ok]), C.entryEngines(state, 2027).map(e => [e.id, e.ok]), 'the options carry the car department\'s list');
  const title = (opt.titles || []).find(t => t.ok !== false);
  const r = G.foundTeam(state, { ...FORM, engine: eng.id, title: title ? title.brand : null });
  assert.equal(r.ok, true, `foundTeam: ${r.reason}`); assert.equal(r.teamId, T12);
  const t = state.teams[T12];
  assert.equal(t.engine.supplier, eng.id); assert.equal(t.engine.from, 2027); assert.equal(t.engine.end, 2029);
  for (const f of FACILITIES) assert.equal(t.facilities[f.id].level, C.NEW_OPERATION[f.id]);
  assert.equal(paceOrder(state)[11], T12); assert.ok(rawGap(state) >= C.ENTRY_MIN_GAP - 1e-9 && rawGap(state) <= C.ENTRY_GAP + 1e-9);
  const roundTrip = (where) => { const text = G.serialize(state); const again = G.serialize(G.deserialize(text)); assert.equal(again, text, `${where}: saved and loaded unchanged`); };
  roundTrip('after founding');
  const report = [];
  const stand = (label) => {
    const perf = C.gridPerf(state); const order = Object.keys(perf).sort((a, b) => perf[b].pace - perf[a].pace); const i = order.indexOf(T12);
    const ahead = i > 0 ? perf[order[i - 1]].pace - perf[T12].pace : 0;
    report.push(`${label}: ${S.ordinal(i + 1)} of ${order.length} on pace, ${ahead.toFixed(2)} points (${(ahead * 0.054).toFixed(2)} s a lap) behind ${order[i - 1] || 'nobody'}, ${S.constructorsPos(state, T12)}${''} in the constructors with ${(state.standings.constructors[T12] || {}).points || 0} points`);
    return { rank: i + 1, ahead };
  };
  let seasons = 0; const seen = [];
  play(state, (s, stop) => {
    if (stop === 'newSeason') {
      // called before startNextSeason: the season that just ended
      if (s.season >= 2027) { seasons++; stand(`end of ${s.season}`); roundTrip(`end of ${s.season}`); }
      return seasons >= 2;
    }
    if (stop === 'weekend' && !seen.includes(s.season)) {
      seen.push(s.season);
      const rec = G.roundRecord(s, 1); const race = rec && rec.sessions ? rec.sessions.race : null; const cars = race && race.classification ? race.classification.length : null;
      assert.ok(cars != null, 'round 1 has a race classification');
      if (s.season === 2027) { const st1 = stand('first race of 2027'); assert.ok(st1.rank >= 11, 'the new car starts its first season at the back'); }
      if (cars != null) assert.equal(cars, 24, `24 cars classified in round 1 of ${s.season}`);
      assert.equal(Object.keys(C.gridPerf(s)).length, 12); roundTrip(`after round 1 of ${s.season}`);
      const c = s.teams[T12].car; assert.equal(c.season, s.season); assert.equal(c.name, s.season === 2027 ? 'NWR01' : 'NWR02');
    }
    return false;
  });
  assert.equal(seasons, 2, 'two full seasons with 12 teams'); assert.deepEqual(seen, [2027, 2028]);
  const car = state.teams[T12].car;
  assert.ok(car.log.length + car.projects.length > 0 || car.spent > 0, 'the game developed the new team\'s car');
  assert.ok(engineCost(state, T12) > 15e6 || (state.teams[T12].finance.last && state.teams[T12].finance.last.costs.engine > 15e6), 'the supply was paid');
  for (const id of Object.keys(state.teams)) { C.devOverview(state, id); C.facilityList(state, id); C.engineMarket(state, id); }
  unregisterTeam();
  log('4. two full seasons with 12 teams: ok'); for (const l of report) log('   ' + l);
}

// ---------- 5 and 6. against the car department of commit 9b65cf3: retired by Update 13 ----------
// They held a career with 11 teams and the real saves identical to 9b65cf3. Update 13 changes the car model on purpose (the unit
// counts in full, returns follow the grid, the chassis develops), so that no longer holds and is no longer wanted.
// tests/fm_car_dept-u13.mjs holds what replaces them: day one of 2026 is the same order to the hundredth (part 1), and old careers
// are brought over once with money, parts, staff and facilities untouched (part 7).
notRun.push('parts 5 and 6 (identical to 9b65cf3): retired by Update 13, see tests/fm_car_dept-u13.mjs parts 1 and 7');

unregisterTeam();
if (notRun.length) { log('NOT RUN:'); for (const n of notRun) log('  ' + n); }
log(notRun.length ? 'ok (with parts not run)' : 'ok');
