// fm_car_dept: update 14b, the twelfth team with every engine maker. The car department's side of it.
//   node tests/fm_car_dept-u14.mjs            everything
//   node tests/fm_car_dept-u14.mjs quick      without part 8 (through the game into the 2028 season)
// Parts:
//   1. the ratings of the makers outside Formula 1 in the data
//   2. the row of every maker in a new career (shape, texts, General Motors blocked before its unit races)
//   3. the user's career (/tmp/cur2.json): the load picks the new ratings up once, the rating checks of the spec, every maker selectable for 2028
//   4. a works entry in the off-season: the booking, the winter, the maker in Formula 1, the money
//   5. a works entry in pre-season: the unit is in the car at once
//   6. General Motors as a customer supply in its first season
//   7. over capacity with FIA approval, a second call replaces the first booking, a maker with no place
//   8. through the game: a Porsche works team founded on the user's career races into 2028
//   9. saves: an older career takes the new ratings, a maker that raced keeps its own, nothing moves on a second load
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as G from '../js/mgr/game.js';
import * as S from '../js/mgr/services.js';
import * as C from '../js/mgr/car.js';
import CAR from '../js/mgr/car.js';
import * as P from '../js/mgr/people.js';
import * as K from '../js/mgr/commercial.js';
import * as ENG from '../js/mgr/car/engine.js';
import * as MODEL from '../js/mgr/car/model.js';
import { ENGINES, engineById } from '../js/data/paddock.js';
import { registerTeam, unregisterTeam, CUSTOM_TEAM_ID } from '../js/data/season.js';

const QUICK = process.argv.includes('quick');
const T12 = CUSTOM_TEAM_ID;
const USER_SAVE = '/tmp/cur2.json';
const clone = (x) => JSON.parse(JSON.stringify(x));
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol + 1e-9, `${msg}: ${a} against ${b}`);
const log = (...a) => console.log(...a);
const notRun = [];
const STATS = ['power', 'energy', 'reliability', 'drivability'];

const fresh = (teamId = 'haas', seed = 26) => { unregisterTeam(); return G.newGame({ manager: { name: 'Test', cc: 'gb', background: 'engineer' }, teamId, seed }); };
const rawOf = (file) => { const raw = fs.readFileSync(file, 'utf8'); const j = JSON.parse(raw); return j.state ? (typeof j.state === 'string' ? j.state : JSON.stringify(j.state)) : raw; };
const loadSave = (file) => { unregisterTeam(); return G.deserialize(rawOf(file)); };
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
const paceOrder = (state) => Object.keys(C.gridPerf(state)).sort((a, b) => MODEL.carPerfRaw(state, b).pace - MODEL.carPerfRaw(state, a).pace);
const slowestOther = (state) => Object.keys(state.teams).filter(id => id !== T12 && state.teams[id].car).reduce((m, id) => Math.min(m, MODEL.carPerfRaw(state, id).pace), 1e9);
const rawGap = (state) => slowestOther(state) - MODEL.carPerfRaw(state, T12).pace;
const engineMoney = (state, id) => ({ cost: state.teams[id].finance.season.costs.engine || 0, income: state.teams[id].finance.season.income.engine || 0 });
const others = (state) => Object.keys(state.teams).filter(id => id !== T12);
const sideOf = (state, ids) => JSON.stringify(ids.map(id => [id, state.teams[id].car, state.teams[id].engine, state.teams[id].facilities, state.teams[id].finance]));
const finite = (x, where) => { JSON.stringify(x, (k, v) => { if (typeof v === 'number' && !Number.isFinite(v)) throw new Error(`${where}: ${k} is not a number`); return v; }); assert.ok(!/NaN|undefined/.test(JSON.stringify(x)), `${where}: no NaN`); };
const copyOk = (txt, where) => { assert.ok(typeof txt === 'string' && txt.length > 0, `${where}: text`); assert.ok(!/[!\u2014\u2013]/.test(txt), `${where}: no dash or exclamation point: ${txt}`); assert.match(txt, /\.$/, `${where}: a sentence: ${txt}`); };
const racing = (state) => Object.values(state.engines).filter(e => e.status === 'supplier');
const byRating = (state) => racing(state).map(e => ({ id: e.id, rating: ENG.engineRating(e.perf) })).sort((a, b) => a.rating - b.rating);
// the winter of the car department alone
const winter = (state) => { state.season += 1; state.date = `${state.season}-01-01`; state.phase = 'preseason'; state.round = 0; return CAR.onNewSeason(state); };

function playWeekend(state) { const w = G.weekend(state); for (const s of w.sessions) if (s.status !== 'done') G.simSession(state, s.id, { engine: 'fast' }); G.finishWeekend(state); }
function play(state, until) {
  const run = () => { for (const m of [C, P, K]) if (typeof m.autoManage === 'function') m.autoManage(state); };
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

// What every row must look like.
function checkRows(rows, state, season, where) {
  assert.equal(rows.length, ENGINES.length, `${where}: every maker in the data is listed`);
  assert.deepEqual(rows.map(r => r.id).sort(), ENGINES.map(E => E.id).sort());
  for (const r of rows) {
    const w = `${where} ${r.id}`; const e = state.engines[r.id]; const E = engineById[r.id];
    for (const k of ['id', 'name', 'maker', 'brand', 'cc', 'ok', 'reason', 'note', 'kind', 'tag', 'tags', 'beyond', 'first', 'obliged', 'fee', 'funding', 'power', 'energy', 'reliability', 'drivability', 'rating',
      'projected', 'teams', 'capacity', 'years', 'start', 'end', 'car']) assert.ok(k in r, `${w}: row has ${k}`);
    assert.ok(r.kind === 'customer' || r.kind === 'works', `${w}: kind`); assert.equal(typeof r.ok, 'boolean'); assert.equal(typeof r.beyond, 'boolean'); assert.equal(typeof r.first, 'boolean');
    assert.ok(['', 'Works team', 'FIA approval', 'First unit'].includes(r.tag), `${w}: tag ${r.tag}`); assert.equal(r.tag, r.tags[0] || '');
    assert.ok(Number.isInteger(r.fee) && Number.isInteger(r.funding), `${w}: whole dollars`); assert.equal(r.start, season); assert.equal(r.end, season + r.years - 1);
    for (const k of [...STATS, 'rating']) assert.ok(Number.isFinite(r[k]) && r[k] > 40 && r[k] <= 100, `${w}: ${k} ${r[k]}`);
    near(r.rating, ENG.engineRating(r), 0.11, `${w}: the rating is that of the numbers shown`);
    if (r.ok) { assert.ok(r.obliged || r.reason === null, `${w}: no reason on a selectable row`); copyOk(r.note, `${w} note`); assert.ok(r.car && r.car.rank >= 1 && r.car.gapSec >= 0 && r.car.behindName, `${w}: where the first car would stand`); }
    else { copyOk(r.reason, `${w} reason`); assert.equal(r.note, ''); assert.equal(r.car, null); assert.equal(r.tag, ''); }
    if (r.kind === 'works') {
      assert.equal(r.ok, true); assert.equal(r.fee, 0); assert.ok(r.funding >= 40e6 && r.funding <= 200e6 && r.funding % 1e6 === 0, `${w}: works funding ${r.funding}`); assert.equal(r.years, ENG.ENTRY_WORKS_YEARS);
      assert.equal(r.first, true); assert.deepEqual(r.tags, ['Works team', 'First unit']); assert.equal(r.beyond, false); assert.notEqual(e.status, 'supplier');
      near(r.funding, ENG.ENTRY_WORKS_SHARE * engineById[r.id].prospect.worksFunding, 0.2 * engineById[r.id].prospect.worksFunding, `${w}: in line with the works pitch`);
      assert.equal(ENG.ENTRY_WORKS_SHARE, 0.8); near(r.funding, 0.8 * ENG.pitchView(state, state.teamId, r.id).indicative, 1e6, `${w}: four fifths of the figure the works pitch quotes, as for a rival entry`); assert.ok(r.funding < ENG.pitchView(state, state.teamId, r.id).indicative);
    } else {
      assert.equal(r.funding, 0); assert.equal(r.years, ENG.ENTRY_YEARS); if (r.ok) assert.ok(r.fee > 15e6 && r.fee <= ENG.supplyPriceCap(season), `${w}: customer price ${r.fee}`);
    }
    if (r.first) {
      assert.ok(r.projected, `${w}: projection`); assert.notEqual(e.status, 'supplier');
      for (const k of [...STATS, 'rating']) { const p = r.projected[k]; assert.ok(p.lo < p.mid && p.mid <= p.hi, `${w}: ${k} range ${JSON.stringify(p)}`); if (k !== 'rating') near(r[k], p.mid, 0.051, `${w}: ${k} is the projected mid`); }
      assert.equal(r.rating, r.projected.rating.mid); assert.equal(r.car.estimate, true);
    } else { assert.equal(r.projected, null); for (const k of STATS) near(r[k], e.perf[k], 0.051, `${w}: ${k} as it races`); }
    if (r.beyond) { assert.equal(r.kind, 'customer'); assert.equal(r.teams.length, E.capacity, `${w}: exactly at capacity`); assert.equal(r.tag, 'FIA approval'); }
    else if (r.ok && r.kind === 'customer') assert.ok(r.teams.length < E.capacity, `${w}: room`);
  }
  assert.deepEqual(rows.map(r => r.ok), [...rows.map(r => r.ok)].sort((a, b) => b - a), `${where}: selectable rows first`);
  const ok = rows.filter(r => r.ok); for (let i = 1; i < ok.length; i++) assert.ok(ok[i - 1].rating >= ok[i].rating, `${where}: best unit first`);
  finite(rows, where);
}

// ---------- 1. the data ----------
{
  const want = { porsche: [91, 90, 89, 88], toyota: [90, 91, 90, 88], bmw: [89, 89, 88, 86], renault: [88, 86, 84, 85], hyundai: [86, 87, 85, 83], byd: [82, 91, 80, 80], gm: [88, 87, 83, 84],
    lamborghini: [87, 84, 82, 84], rivian: [81, 91, 78, 81] };
  for (const [id, v] of Object.entries(want)) assert.deepEqual(STATS.map(k => engineById[id].perf[k]), v, `${id} in the data`);
  assert.deepEqual(ENGINES.filter(E => E.status !== 'supplier').map(E => E.id).sort(), Object.keys(want).sort(), 'every maker outside Formula 1 has its new numbers');
  // still a clear gap to the makers that race (Honda's first 2026 unit apart, which the game lifts in 2027 and 2028)
  const est = ENGINES.filter(E => E.status === 'supplier' && E.id !== 'honda').map(E => ENG.engineRating(E.perf)).sort((a, b) => b - a);
  const out = ENGINES.filter(E => E.status !== 'supplier').map(E => ENG.engineRating(E.perf)).sort((a, b) => b - a);
  assert.ok(out[0] <= est[1] - 2, `the best outsider (${out[0]}) is well below the second best maker (${est[1]})`);
  assert.equal(ENG.ENGINE_STATE_V, 4);
  log('1. data: ok, best outsider', out[0], 'against', est.join(' / '));
}

// ---------- 2. a new career ----------
{
  const state = fresh(); const before = JSON.stringify(state);
  const rows = C.entryEngines(state, 2026);
  assert.equal(JSON.stringify(state), before, 'the list changes nothing');
  checkRows(rows, state, 2026, 'new career 2026');
  const gm = rows.find(r => r.id === 'gm'); assert.equal(gm.ok, false); assert.equal(gm.reason, 'The GM Performance Power Units unit is being built for Cadillac and first races in 2028. It is not on offer before that.');
  assert.equal(rows.filter(r => !r.ok).length, 1, 'General Motors is the only maker that cannot be chosen in 2026');
  for (const E of ENGINES) if (E.status !== 'supplier' && E.id !== 'gm') { const r = rows.find(x => x.id === E.id); assert.equal(r.kind, 'works'); assert.equal(r.note, `${E.name} enters Formula 1 in 2026 with this team as its works team. No supply fee. The numbers of its first unit are a projection.`); }
  assert.equal(rows.find(r => r.id === 'mercedes').beyond, true, 'Mercedes has its four teams in 2026');
  assert.equal(rows.find(r => r.id === 'mercedes').note, 'Mercedes normally supplies 4 teams. The FIA approves one more for a new entry.');
  assert.equal(rows.find(r => r.id === 'honda').note, 'Customer supply for 3 seasons.');
  // the engine module's own list is the same without the outlook
  assert.deepEqual(ENG.entryEngines(state, 2026, T12), rows.map(({ car, ...r }) => r));
  log('2. new career: ok,', rows.filter(r => r.ok).map(r => `${r.id} ${r.rating}${r.kind === 'works' ? 'w' : r.beyond ? '+' : ''}`).join(', '));
}

// ---------- 3. the user's career ----------
let user = null;
if (!fs.existsSync(USER_SAVE)) notRun.push(`parts 3, 4, 6, 7, 8 on the user's career: ${USER_SAVE} is not there`);
else {
  const raw = rawOf(USER_SAVE); const old = JSON.parse(raw);
  const st = loadSave(USER_SAVE); user = G.serialize(st);
  assert.equal(st.teamId, 'astonmartin'); assert.equal(st.date, '2027-12-06'); assert.equal(st.phase, 'offseason'); assert.equal(G.teamEntry(st).ok, true); assert.equal(G.teamEntry(st).season, 2028);
  // the load: the makers that never raced take the new numbers, everything else about the makers is as saved, and no random number is drawn
  assert.equal(st.regs.v, 4);
  const gm14 = (old.regs.v || 1) < 3;      // a save from before update 14: General Motors is confirmed for 2028 on this load (tests/root-gm2028.mjs)
  if (gm14) { assert.deepEqual(st.engines.gm.entry, { season: 2028, team: 'cadillac', signed: '2025-01-01', support: 20e6 }); assert.equal(st.teams.cadillac.engine.next.supplier, 'gm'); }
  for (const E of ENGINES) {
    const e = st.engines[E.id]; const o = old.engines[E.id];
    if (o.status === 'prospect') { assert.deepEqual(e.perf, E.perf, `${E.id}: the new numbers`); if (!(gm14 && E.id === 'gm')) assert.deepEqual({ ...e, perf: null }, { ...o, perf: null }, `${E.id}: nothing else moved`); }
    else assert.deepEqual(e, o, `${E.id}: a maker that races is untouched`);
  }
  assert.deepEqual(st.rng.n, old.rng.n, 'no random draw on load'); assert.equal(st.rng.seed, old.rng.seed);
  for (const id of Object.keys(st.teams)) { if (!(gm14 && id === 'cadillac')) assert.deepEqual(st.teams[id].engine, old.teams[id].engine, `${id}: engine deal as saved`); assert.deepEqual(st.teams[id].car, old.teams[id].car, `${id}: car as saved`); }
  assert.equal(G.serialize(G.deserialize(user)), user, 'a career saved by this build loads unchanged');
  // the checks of the spec
  const order = byRating(st); const weak = order[0]; const second = order[1];
  const rows = C.entryEngines(st, 2028); checkRows(rows, st, 2028, 'user career 2028');
  for (const id of ['porsche', 'toyota']) {
    const r = rows.find(x => x.id === id);
    near(r.rating, weak.rating, 1, `${id}: about level with the weakest maker (${weak.id})`);
    assert.ok(r.rating <= second.rating - 2.5, `${id}: ${r.rating} is at least 2.5 below the second weakest (${second.id} ${second.rating})`);
    assert.ok(r.rating >= rows.find(x => x.id === 'bmw').rating, `${id} ahead of BMW`);
  }
  for (const r of rows.filter(x => x.first)) assert.ok(r.rating <= second.rating - 2.5, `${r.id}: no first unit near the established makers`);
  assert.ok(rows.every(r => r.ok), 'every maker can be chosen for 2028');
  const m = rows.find(r => r.id === 'mercedes'); assert.equal(m.beyond, true); assert.equal(m.tag, 'FIA approval'); assert.equal(m.teams.length, 4);
  const gm = rows.find(r => r.id === 'gm'); assert.equal(gm.kind, 'customer'); assert.equal(gm.first, true); assert.equal(gm.tag, 'First unit'); assert.deepEqual(gm.teams, ['cadillac']); assert.ok(gm.fee > 0);
  assert.equal(gm.note, 'Customer supply for 3 seasons. The unit races for the first time in 2028, so the numbers are a projection.');
  assert.equal(ENG.gmSeason(), 2028);
  assert.deepEqual(rows.filter(r => r.kind === 'works').map(r => r.id).sort(), ['bmw', 'byd', 'hyundai', 'lamborghini', 'porsche', 'renault', 'rivian', 'toyota']);
  log(`3. user career: ok. Weakest ${weak.id} ${weak.rating}, second ${second.id} ${second.rating}; ` + rows.map(r => `${r.id} ${r.rating}${r.projected ? ` (${r.projected.rating.lo} to ${r.projected.rating.hi})` : ''}`).join(', '));
}

// ---------- 4. a works entry in the off-season ----------
function worksWinter(id) {
  const s = G.deserialize(user); const ids = others(s); const before = { side: sideOf(s, ids), rng: JSON.stringify(s.rng.n), inbox: s.inbox.length };
  const row = C.entryEngines(s, 2028).find(r => r.id === id); const E = engineById[id];
  const eBefore = clone(s.engines);
  const { res } = addBare(s, { ...FORM, engine: id });
  assert.equal(res.ok, true); assert.equal(res.engine, id); assert.equal(res.changed, false); assert.equal(res.kind, 'works'); assert.equal(res.fee, 0); assert.equal(res.funding, row.funding); assert.equal(res.first, true);
  const t = s.teams[T12]; const e = s.engines[id];
  // the deal: works, no fee, the funding of the row, five seasons from the entry season
  assert.deepEqual(t.engine, { supplier: id, works: true, end: 2032, fee: 0, funding: row.funding, support: 0, fit: null, next: null, from: 2028, first: { power: row.power, energy: row.energy, reliability: row.reliability, drivability: row.drivability } });
  // the maker's entry is booked for 2028 with this team, prepared in time
  assert.equal(e.status, 'prospect'); assert.deepEqual(e.entry, { season: 2028, team: T12, signed: '2026-01-01', support: 0, founded: true }); assert.equal(e.talks, null);
  for (const x of Object.keys(s.engines)) if (x !== id) assert.deepEqual(s.engines[x], eBefore[x], `${x}: untouched`);
  assert.equal(sideOf(s, ids), before.side, `${id}: the other teams are untouched`); assert.equal(JSON.stringify(s.rng.n), before.rng, `${id}: no random draw`);
  assert.equal(s.inbox.length, before.inbox); assert.deepEqual(clone(t), t);
  // what the game reads before the first season
  const me = C.engineOf(s, T12); assert.equal(me.works, true); assert.equal(me.fee, 0); assert.equal(me.funding, row.funding); assert.equal(me.rating, row.rating); for (const k of STATS) assert.equal(me[k], row[k]);
  assert.deepEqual(C.engineTeams(s, id, 2028), [T12]); assert.deepEqual(C.engineTeams(s, id, 2027), []);
  const pj = ENG.projectedPerf(s, T12, id, { signed: e.entry.signed, support: 0 }); assert.equal(pj.late, 0, 'no late-signing penalty'); assert.deepEqual(pj.rating, row.projected.rating, 'the builder showed the projection the entry is drawn from');
  const out = ENG.engineOutlook(s); assert.equal(out.engines[id].status, 'supplier'); assert.equal(out.supplier[T12], id);
  const mk = C.engineMarket(s, T12); assert.equal(mk.me.id, id); assert.equal(mk.contract.works, true); assert.equal(mk.contract.from, 2028); assert.equal(mk.contract.funding, row.funding);
  for (const tid of ids) C.engineMarket(s, tid);
  assert.match(ENG.pitchView(s, s.teamId, id).blockers.join(' '), new RegExp(`${E.name} has signed with Northwind for 2028`));
  { const was = s.teams[T12].short; s.teams[T12].short = E.name; assert.match(ENG.pitchView(s, s.teamId, id).blockers.join(' '), new RegExp(`${E.name} enters Formula 1 with its own team in 2028`), 'a team that carries the maker name is not named twice'); s.teams[T12].short = was; }
  const again = C.entryEngines(s, 2028).find(r => r.id === id); assert.equal(again.ok, true); assert.equal(again.kind, 'works'); assert.deepEqual(again.projected, row.projected, 'the row of the team that holds the entry stays as it was');
  { const r2 = ENG.entryEngines(s, 2028, 'another').find(r => r.id === id); assert.equal(r2.ok, false); assert.equal(r2.reason, `${E.name} has signed its entry for 2028 with Northwind.`); }
  assert.equal(paceOrder(s)[11], T12); assert.ok(rawGap(s) >= C.ENTRY_MIN_GAP - 1e-9 && rawGap(s) <= C.ENTRY_GAP + 1e-9); near(res.car.gapPace, row.car.gapPace, 0.006, `${id}: the outlook told the truth`);
  // the entry stands until the first season: no other supply, no other works pitch
  const stands = `${E.name} enters Formula 1 with this team in 2028. The team races its first season with that unit.`;
  { const q = ENG.supplyQuote(s, T12, 'honda', 3); assert.equal(q.ok, false); assert.ok(q.reasons.includes(stands), q.reasons.join(' | ')); assert.equal(ENG.signSupply(s, T12, 'honda', 3).ok, false); }
  { const other = id === 'bmw' ? 'toyota' : 'bmw'; assert.ok(ENG.pitchView(s, T12, other).blockers.includes(stands)); assert.ok(ENG.pitchView(s, T12, id).blockers.includes(`Signed: ${E.name} arrives in 2028.`)); }
  // nothing is paid before the entry season
  const m0 = engineMoney(s, T12); ENG.engineMonth(s); assert.deepEqual(engineMoney(s, T12), m0, `${id}: no money before the first season`);
  // days pass (the car department alone): the booking stands, nobody else signs the maker
  for (let i = 0; i < 20; i++) { s.date = S.addDays(s.date, 1); CAR.onDay(s); }
  assert.deepEqual(s.engines[id].entry, { season: 2028, team: T12, signed: '2026-01-01', support: 0, founded: true });
  assert.equal(JSON.stringify(G.deserialize(G.serialize(s)).engines), JSON.stringify(s.engines), 'the booking survives a save and a load');
  // the winter: the maker enters, its first numbers are drawn inside the range shown
  winter(s);
  assert.equal(e.status, 'supplier'); assert.equal(e.since, 2028); assert.equal(e.entry, null);
  for (const k of STATS) assert.ok(e.perf[k] >= row.projected[k].lo - 0.05 && e.perf[k] <= row.projected[k].hi + 0.05, `${id}: ${k} ${e.perf[k]} inside ${JSON.stringify(row.projected[k])}`);
  const rt = ENG.engineRating(e.perf); assert.ok(rt >= row.projected.rating.lo && rt <= row.projected.rating.hi, `${id}: rating ${rt}`);
  assert.deepEqual(s.teams[T12].engine, { supplier: id, works: true, end: 2032, fee: 0, funding: row.funding, support: 0, fit: null, next: null, from: 2028 });
  assert.deepEqual(C.engineTeams(s, id), [T12]); assert.equal(C.engineList(s).find(x => x.id === id).works, T12);
  assert.equal(racing(s).length, 7, 'seven makers race in 2028: the five, General Motors and the new one'); assert.equal(s.teams.cadillac.engine.supplier, 'gm');
  const order = byRating(s); assert.ok(order.findIndex(x => x.id === id) <= 2, `${id}: among the weakest units of 2028 (${order.map(x => `${x.id} ${x.rating}`).join(', ')})`);
  assert.equal(paceOrder(s)[11], T12, 'the new car is the slowest after the winter'); assert.equal(Math.max(...Object.values(C.gridPerf(s)).map(p => p.pace)), 100);
  finite({ engines: s.engines, car: s.teams[T12].car, perf: C.gridPerf(s) }, `${id} after the winter`);
  // the money: the works funding comes in, nothing goes out for the unit
  const m1 = engineMoney(s, T12); ENG.engineMonth(s); const m2 = engineMoney(s, T12);
  near(m2.income - m1.income, row.funding / 12, 1, `${id}: a month of works funding`); assert.equal(m2.cost, m1.cost, `${id}: no supply fee`);
  { const sp = clone(s); sp.teamId = T12; ENG.engineMonth(sp); const led = sp.teams[T12].finance.ledger.filter(x => x.cat === 'engine'); assert.ok(led.some(x => x.label === `${E.name} works funding` && x.amount > 0), `${id}: the ledger of a player who runs the team names it`); }
  // the next winter it develops like every other maker, and the deal is an ordinary works deal
  const first = { ...e.perf }; winter(s);
  assert.equal(e.status, 'supplier'); assert.ok(e.perf.power > first.power - 0.5, `${id}: develops from its second season (${first.power} to ${e.perf.power})`); assert.equal(s.teams[T12].engine.supplier, id); assert.equal(s.teams[T12].engine.works, true);
  const q = ENG.supplyQuote(s, 'haas', id, 3); assert.ok(q.fee > 0, `${id}: it can sell to customers once it has raced`);
  assert.ok(!ENG.supplyQuote(s, T12, 'honda', 3).reasons.some(x => /enters Formula 1 with this team/.test(x)), 'after the first season starts the team is free to deal like any other');
  unregisterTeam();
  return { row, first, rating: rt, order };
}
if (user) {
  const out = {};
  for (const id of ['porsche', 'toyota', 'byd']) out[id] = worksWinter(id);
  log('4. works entry in the off-season: ok. ' + Object.entries(out).map(([id, o]) => `${id}: shown ${o.row.rating} (${o.row.projected.rating.lo} to ${o.row.projected.rating.hi}), funding ${S.fmtMoney(o.row.funding)} a year, raced at ${o.rating}`).join('; '));
  log('   2028 order with Porsche: ' + out.porsche.order.map(x => `${x.id} ${x.rating}`).join(', '));
}

// ---------- 5. a works entry in pre-season ----------
{
  const state = fresh(); assert.equal(state.phase, 'preseason');
  const row = C.entryEngines(state, 2026).find(r => r.id === 'toyota'); const ids = others(state); const side = sideOf(state, ids); const rng = JSON.stringify(state.rng.n);
  const { res } = addBare(state, { ...FORM, engine: 'toyota' });
  assert.equal(res.ok, true); assert.equal(res.engine, 'toyota'); assert.equal(res.kind, 'works');
  const e = state.engines.toyota; assert.equal(e.status, 'supplier'); assert.equal(e.since, 2026); assert.equal(e.entry, null);
  assert.deepEqual(e.perf, { power: row.power, energy: row.energy, reliability: row.reliability, drivability: row.drivability }, 'the unit is in the car at its projected numbers');
  assert.deepEqual(state.teams[T12].engine, { supplier: 'toyota', works: true, end: 2030, fee: 0, funding: row.funding, support: 0, fit: null, next: null });
  assert.equal(sideOf(state, ids), side); assert.equal(JSON.stringify(state.rng.n), rng, 'no random draw');
  assert.deepEqual(C.engineTeams(state, 'toyota'), [T12]); assert.equal(C.engineOf(state, T12).rating, row.rating);
  assert.equal(paceOrder(state)[11], T12); near(res.car.gapPace, row.car.gapPace, 0.006, 'the outlook told the truth');
  const m1 = engineMoney(state, T12); ENG.engineMonth(state); const m2 = engineMoney(state, T12); near(m2.income - m1.income, row.funding / 12, 1, 'works funding from the first month'); assert.equal(m2.cost, m1.cost);
  // the rest of the list after the booking
  const after = C.entryEngines(state, 2026); assert.equal(after.find(r => r.id === 'toyota').kind, 'customer'); finite(after, 'pre-season after');
  for (let i = 0; i < 40; i++) { state.date = S.addDays(state.date, 1); CAR.onDay(state); }
  ENG.engineRoundEnd(state, 6); finite(state.engines, 'pre-season works');
  unregisterTeam();
  log(`5. works entry in pre-season: ok (Toyota ${row.rating}, funding ${S.fmtMoney(row.funding)} a year)`);
}

// ---------- 6. General Motors as a customer supply ----------
if (user) {
  // blocked before its season: the same career one season earlier in the calendar
  { const s = G.deserialize(user); const r27 = ENG.entryEngines(s, 2027, T12).find(r => r.id === 'gm'); assert.equal(r27.ok, false); assert.match(r27.reason, /first races in 2028\. It is not on offer before that\.$/); }
  const s = G.deserialize(user); const row = C.entryEngines(s, 2028).find(r => r.id === 'gm'); const gmBefore = clone(s.engines.gm);
  const { res } = addBare(s, { ...FORM, engine: 'gm' });
  assert.equal(res.ok, true); assert.equal(res.engine, 'gm'); assert.equal(res.kind, 'customer'); assert.equal(res.fee, row.fee); assert.equal(res.funding, 0);
  assert.deepEqual(s.teams[T12].engine, { supplier: 'gm', works: false, end: 2030, fee: row.fee, funding: 0, support: 0, fit: null, next: null, from: 2028, first: { power: row.power, energy: row.energy, reliability: row.reliability, drivability: row.drivability } });
  assert.deepEqual(s.engines.gm, gmBefore, 'Cadillac\'s entry is not touched'); assert.deepEqual(C.engineTeams(s, 'gm', 2028).sort(), ['cadillac', T12].sort());
  assert.equal(C.engineOf(s, T12).rating, row.rating); C.engineMarket(s, T12); ENG.engineOutlook(s);
  winter(s);
  assert.equal(s.engines.gm.status, 'supplier'); assert.deepEqual(C.engineTeams(s, 'gm').sort(), ['cadillac', T12].sort()); assert.equal(s.teams.cadillac.engine.works, true);
  assert.deepEqual(s.teams[T12].engine, { supplier: 'gm', works: false, end: 2030, fee: row.fee, funding: 0, support: 0, fit: null, next: null, from: 2028 });
  const m1 = engineMoney(s, T12); ENG.engineMonth(s); const m2 = engineMoney(s, T12); near(m2.cost - m1.cost, row.fee / 12, 1, 'the supply fee is billed'); assert.equal(m2.income, m1.income);
  assert.equal(paceOrder(s)[11], T12); finite({ e: s.engines, p: C.gridPerf(s) }, 'gm customer');
  unregisterTeam();
  log(`6. General Motors customer: ok (shown ${row.rating}, ${row.projected.rating.lo} to ${row.projected.rating.hi}; raced at ${ENG.engineRating(s.engines.gm.perf)})`);
}

// ---------- 7. over capacity, a second call, a maker with no place ----------
if (user) {
  const s = G.deserialize(user);
  const { res } = addBare(s, { ...FORM, engine: 'mercedes' });
  assert.equal(res.ok, true); assert.equal(res.engine, 'mercedes'); assert.equal(res.changed, false); assert.equal(res.beyond, true); assert.equal(res.kind, 'customer');
  assert.equal(C.engineTeams(s, 'mercedes', 2028).length, 5); assert.equal(s.teams[T12].engine.works, false); assert.ok(s.teams[T12].engine.fee > 0);
  { const r = ENG.entryEngines(s, 2028, 'another').find(x => x.id === 'mercedes'); assert.equal(r.ok, false); assert.equal(r.reason, 'Mercedes already supplies one team more than its normal 4.'); }
  // a second call replaces the booking: customer to works, works to another maker, works back to customer
  let row = ENG.entryDeal(s, T12, 'porsche', 2028); assert.equal(row.id, 'porsche'); assert.equal(s.teams[T12].engine.supplier, 'porsche'); assert.equal(s.engines.porsche.entry.team, T12); assert.equal(C.engineTeams(s, 'mercedes', 2028).length, 4);
  const logs = s.news ? s.news.length : null;
  row = ENG.entryDeal(s, T12, 'porsche', 2028); assert.equal(row.kind, 'works'); if (logs != null) assert.equal(s.news.length, logs, 'booking the same maker twice says it once');
  row = ENG.entryDeal(s, T12, 'toyota', 2028); assert.equal(row.id, 'toyota'); assert.equal(s.engines.porsche.entry, null, 'the first maker is free again'); assert.equal(s.engines.toyota.entry.team, T12);
  assert.equal(ENG.entryEngines(s, 2028, 'another').find(x => x.id === 'porsche').ok, true);
  row = ENG.entryDeal(s, T12, 'honda', 2028); assert.equal(row.id, 'honda'); assert.equal(s.engines.toyota.entry, null); assert.equal(s.teams[T12].engine.works, false); assert.equal(s.teams[T12].engine.funding, 0); assert.ok(!('first' in s.teams[T12].engine));
  // a maker that cannot be chosen: the best plain customer supply is taken
  s.engines.ferrari.exit = 2027;
  row = ENG.entryDeal(s, T12, 'ferrari', 2028); assert.equal(row.id, 'honda', 'the best maker with room'); assert.equal(row.kind, 'customer'); assert.equal(row.beyond, false);
  assert.equal(ENG.entryEngines(s, 2028, T12).find(x => x.id === 'ferrari').reason, 'Ferrari leaves Formula 1 after 2027.');
  // no maker asked for: a customer supply, never a works entry
  row = ENG.entryDeal(s, T12, null, 2028); assert.equal(row.kind, 'customer'); assert.ok(Object.values(s.engines).every(e => !e.entry || e.entry.team !== T12));
  // the winter with five Mercedes teams
  ENG.entryDeal(s, T12, 'mercedes', 2028); winter(s);
  assert.equal(C.engineTeams(s, 'mercedes').length, 5); assert.equal(s.teams[T12].engine.supplier, 'mercedes'); finite(C.gridPerf(s), 'five Mercedes teams');
  near(rawGap(s), C.ENTRY_MIN_GAP, 0.03, 'the best unit takes the gap to its floor');
  unregisterTeam();
  log('7. over capacity, rebooking, fallback: ok');
}

// ---------- 8. through the game ----------
if (QUICK) notRun.push('part 8 (through the game into 2028): quick mode');
else if (user) {
  const state = G.deserialize(user);
  const opt = G.teamEntryOptions(state); const eng = opt.engines.find(e => e.id === 'porsche'); assert.ok(eng && eng.ok, 'the options offer Porsche');
  const title = (opt.titles || []).find(t => t.ok !== false && t.brand !== 'porsche');
  const form = { ...FORM, name: 'Porsche F1 Team', short: 'Porsche', code: 'POR', engine: 'porsche', title: title ? title.brand : null };
  const pv = typeof G.previewTeam === 'function' ? G.previewTeam(state, form) : null;
  assert.equal(state.engines.porsche.entry, null, 'a preview books nothing');
  const r = G.foundTeam(state, form);
  assert.equal(r.ok, true, `foundTeam: ${r.reason}`); assert.equal(r.teamId, T12);
  const t = state.teams[T12];
  assert.equal(t.engine.supplier, 'porsche'); assert.equal(t.engine.works, true); assert.equal(t.engine.fee, 0); assert.equal(t.engine.funding, eng.funding); assert.equal(t.engine.from, 2028); assert.equal(t.engine.end, 2032);
  assert.equal(state.engines.porsche.entry.team, T12); assert.equal(state.engines.porsche.entry.season, 2028);
  if (pv && pv.money) log('   preview money:', JSON.stringify(pv.money).slice(0, 300));
  if (pv && pv.money && 'worksFunding' in pv.money) { assert.equal(pv.money.worksFunding, eng.funding, 'the preview shows the funding that is booked'); assert.equal(pv.money.engineFee, 0, 'the preview shows no supply fee'); }
  assert.equal(C.engineOf(state, T12).funding, eng.funding); assert.equal(eng.funding, 96e6, 'Porsche on this save: 0.8 of the $120M the pitch quotes');
  const roundTrip = (where) => { const text = G.serialize(state); assert.equal(G.serialize(G.deserialize(text)), text, `${where}: saved and loaded unchanged`); };
  roundTrip('after founding');
  let raced = false;
  play(state, (s, stop) => {
    if (stop === 'weekend' && s.season === 2028 && !raced) {
      raced = true;
      const rec = G.roundRecord(s, 1); const race = rec && rec.sessions ? rec.sessions.race : null; assert.ok(race && race.classification, 'round 1 of 2028 has a race classification');
      assert.equal(race.classification.length, 24, '24 cars classified');
    }
    return raced && s.season === 2028 && (s.round || 0) >= 3;
  });
  const e = state.engines.porsche; assert.equal(e.status, 'supplier'); assert.equal(e.since, 2028); assert.equal(e.entry, null);
  assert.equal(state.teams[T12].engine.supplier, 'porsche'); assert.equal(state.teams[T12].engine.works, true); assert.ok(!('first' in state.teams[T12].engine));
  const mny = engineMoney(state, T12); assert.ok(mny.income >= eng.funding / 12 - 1, `works funding has come in (${mny.income})`); assert.equal(mny.cost, 0, 'no supply fee');
  assert.equal(Object.keys(C.gridPerf(state)).length, 12); finite({ engines: state.engines, perf: C.gridPerf(state), standings: state.standings }, 'through the game');
  roundTrip('round 3 of 2028');
  unregisterTeam();
  log(`8. through the game: ok. Porsche raced at ${ENG.engineRating(e.perf)} (${STATS.map(k => e.perf[k]).join('/')}), works funding booked ${S.fmtMoney(mny.income)} by round ${state.round}, title partner ${title ? title.brand : 'none'}`);
}

// ---------- 9. saves ----------
{
  // a career of the build before: version 3, the old numbers on the makers outside
  const OLD = { gm: [86, 85, 80, 82], toyota: [88, 90, 88, 86], porsche: [89, 88, 86, 86], bmw: [87, 87, 87, 85], hyundai: [84, 85, 84, 82], byd: [80, 90, 78, 78], renault: [86, 84, 82, 84], lamborghini: [85, 82, 80, 82], rivian: [79, 89, 76, 79] };
  const base = fresh('williams', 7); const s0 = JSON.parse(G.serialize(base));
  s0.regs.v = 3; for (const [id, v] of Object.entries(OLD)) s0.engines[id].perf = Object.fromEntries(STATS.map((k, i) => [k, v[i]]));
  // one maker outside that raced and left (it keeps its numbers), one that races
  s0.engines.renault.left = 2025; s0.engines.renault.perf = { power: 90.5, energy: 88.2, reliability: 80.1, drivability: 86 };
  const text0 = JSON.stringify(s0);
  const a = G.deserialize(text0);
  assert.equal(a.regs.v, 4);
  for (const id of Object.keys(OLD)) {
    if (id === 'renault') assert.deepEqual(a.engines.renault.perf, { power: 90.5, energy: 88.2, reliability: 80.1, drivability: 86 }, 'a maker that raced and left keeps its own numbers');
    else assert.deepEqual(a.engines[id].perf, engineById[id].perf, `${id}: the new numbers`);
  }
  for (const E of ENGINES) if (E.status === 'supplier') assert.deepEqual(a.engines[E.id], s0.engines[E.id], `${E.id}: untouched`);
  assert.deepEqual(a.rng, s0.rng, 'no random draw'); for (const id of Object.keys(a.teams)) assert.deepEqual(a.teams[id].engine, s0.teams[id].engine);
  const text1 = G.serialize(a); assert.equal(G.serialize(G.deserialize(text1)), text1, 'the second load changes nothing');
  // a maker whose numbers a career of this build has changed is left alone on the next load (version 4)
  const b = JSON.parse(text1); b.engines.porsche.perf.power = 77; assert.equal(G.deserialize(JSON.stringify(b)).engines.porsche.perf.power, 77);
  // a new career is version 4 with the data's numbers
  assert.equal(base.regs.v, 4); for (const id of Object.keys(OLD)) assert.deepEqual(base.engines[id].perf, engineById[id].perf);
  log('9. saves: ok');
}

if (notRun.length) { log('NOT RUN:'); for (const n of notRun) log('  ' + n); log('ok (with parts not run)'); } else log('ok');
