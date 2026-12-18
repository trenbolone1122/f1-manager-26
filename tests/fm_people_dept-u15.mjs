// fm_people_dept: CONTRACT.md Update 15 (let a driver retire; chief executive and team principal). timeout 1500 node tests/fm_people_dept-u15.mjs
// Read only input, used when it is there (the checks that need it are skipped otherwise and say so):
//   /tmp/cur4.json      the user's career (Aston Martin, 6 December 2027, career id local-fixture)
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import * as G from '../js/mgr/game.js';
import * as S from '../js/mgr/services.js';
import * as P from '../js/mgr/people.js';
import * as carMod from '../js/mgr/car.js';
import * as C from '../js/mgr/commercial.js';
import { unregisterTeam } from '../js/data/season.js';
import { invariants } from './fm_people_dept-lib.mjs';

const SAVE = '/tmp/cur4.json';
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
const about = (state, id) => P.lineupIssues(state).filter((x) => x.text.includes(state.drivers[id].last));

// ---------- A1. the user's career: Alonso may simply be let go ----------
if (existsSync(SAVE)) {
  const { state } = load(SAVE), d = state.drivers.alonso, Y = state.season;
  assert.ok(d.retiring && !d.next && d.team === state.teamId, 'Alonso has announced his retirement and has no deal');
  assert.equal(P.seatPlan(state, state.teamId).open, 0, 'both 2028 race seats are filled');
  assert.ok(!P.moraleBreakdown(state, 'alonso').factors.some((f) => /No contract/.test(f.label)), 'a driver who is stopping is not unhappy about having no contract');
  { const s2 = clone(state); delete s2.drivers.alonso.retiring; assert.ok(P.moraleBreakdown(s2, 'alonso').factors.some((f) => /No contract/.test(f.label)), 'the same driver, not stopping, still is'); }
  // the seat is filled, so his retirement is news and not a task: no badge
  let is = about(state, 'alonso');
  assert.equal(is.length, 1); assert.equal(is[0].level, 'info'); assert.ok(!is[0].params, 'no link to the market'); copyOK(is[0].text, 'issue');
  assert.equal(P.issueCount(state, 'drivers'), 0, `the Drivers badge is empty (${JSON.stringify(P.lineupIssues(state).filter((x) => x.screen === 'drivers'))})`);
  assert.ok(!P.retireAgreed(state, d)); assert.ok(P.canLetRetire(state, 'alonso').ok);
  // the decision: nothing paid, nobody moves, no mail
  const c0 = cash(state), mail = state.inbox.length, before = JSON.stringify([state.teams, { ...state.drivers, alonso: null }, state.staff]);
  assert.ok(P.letRetire(state, 'alonso').ok);
  assert.equal(d.farewell, Y); assert.ok(P.retireAgreed(state, d));
  assert.equal(cash(state), c0); assert.equal(state.inbox.length, mail);
  assert.equal(JSON.stringify([state.teams, { ...state.drivers, alonso: null }, state.staff]), before, 'nothing else changed');
  assert.equal(about(state, 'alonso').length, 0, 'no line about him once agreed');
  assert.equal(P.issueCount(state, 'drivers'), 0);
  assert.ok(!P.canLetRetire(state, 'alonso').ok && !P.letRetire(state, 'alonso').ok, 'agreed once');
  assert.ok(P.comebackInfo(state, 'alonso').ok, 'he can still be asked from the list');
  // saved and loaded: the decision is kept and the load changes nothing
  const a = strip(state), again = clone(state); assert.equal(strip(again), a); assert.equal(again.drivers.alonso.farewell, Y);
  // Change opens the choice again
  assert.ok(P.undoLetRetire(state, 'alonso').ok); assert.ok(d.farewell === undefined && P.canLetRetire(state, 'alonso').ok && about(state, 'alonso').length === 1);
  assert.ok(!P.undoLetRetire(state, 'alonso').ok);
  // asked to race on after agreeing: the agreement is gone
  P.letRetire(state, 'alonso');
  const info = P.comebackInfo(state, 'alonso'), opt = info.seats.race.options.find((x) => x.incoming);
  const r = P.comebackDriver(state, 'alonso', { years: 1, seat: 'race', replaces: opt.id }); assert.ok(r.ok, r.reason);
  assert.ok(d.farewell === undefined && !d.retiring && d.final === Y + 1);
  // and the other way: agreed, then the season rolls over with nothing else done
  const { state: s2 } = load(SAVE); P.letRetire(s2, 'alonso');
  const mail2 = s2.inbox.length;
  play(s2, season(Y + 1));
  const d2 = s2.drivers.alonso;
  assert.equal(d2.role, 'retired'); assert.equal(d2.retired, Y); assert.ok(d2.farewell === undefined && !d2.retiring);
  assert.deepEqual(s2.teams[s2.teamId].drivers.slice().sort(), ['bearman', 'hamilton']);
  assert.ok(!s2.inbox.slice(0, s2.inbox.length - mail2).some((m) => /Alonso/.test(m.title) && /retire/i.test(m.title) && m.link && m.link.params && m.link.params.back), 'no prompt about Alonso after the rollover');
  const row = P.comebackMarket(s2).find((x) => x.id === 'alonso'); assert.ok(row && row.ok && row.kind === 'return', 'he is in the retired list and can be brought back from there');
  assert.equal(P.issueCount(s2, 'drivers'), 0);
  check(s2, 'user career, Alonso let go');
  ok(`the user's career: Alonso retiring with Bearman signed is information (badge 0); "Let him retire" costs nothing, moves nobody, sends no mail and silences the line; Change reopens it; asking him to race on clears it; left agreed he retires after ${Y} and sits in the retired list`);
} else skip(`A1: ${SAVE} is not there`);

// ---------- A2. a constructed career: the warning stays while the seat is open ----------
{
  const state = fresh('astonmartin', 26), Y = state.season, d = state.drivers.alonso;
  d.retiring = true; d.contract.end = Y;
  assert.equal(P.seatPlan(state, 'astonmartin').open, 1);
  let is = about(state, 'alonso'); assert.equal(is.length, 1); assert.equal(is[0].level, 'warn'); assert.equal(P.issueCount(state, 'drivers'), 1, 'an open seat is a task');
  assert.ok(P.letRetire(state, 'alonso').ok);
  assert.equal(about(state, 'alonso').length, 0);
  // the open seat itself is still said, late in the year, without his name
  state.phase = 'offseason';
  const open = P.lineupIssues(state).filter((x) => x.screen === 'drivers' && x.level === 'warn');
  assert.ok(open.length === 1 && /race seat is open/.test(open[0].text) && !/Alonso/.test(open[0].text), JSON.stringify(open));
  state.phase = 'season';
  // rivals' drivers, drivers who have not announced, and drivers with a deal cannot be let go this way
  assert.ok(!P.canLetRetire(state, 'stroll').ok); assert.ok(!P.canLetRetire(state, 'verstappen').ok); assert.ok(!P.canLetRetire(state, 'nobody').ok);
  const h = state.drivers.hulkenberg; h.retiring = true; assert.ok(!P.canLetRetire(state, 'hulkenberg').ok && !P.retireAgreed(state, h));
  for (const t of [P.canLetRetire(state, 'stroll').reason, P.canLetRetire(state, 'hulkenberg').reason]) copyOK(t, 'reason');
  // released after agreeing: the mark means nothing away from the team
  const s3 = clone(state); P.releaseDriver(s3, 'alonso'); assert.ok(!P.retireAgreed(s3, s3.drivers.alonso));
  ok('a constructed career: with the seat open the line is a warning (badge 1) until the manager agrees, then only the open seat is said; rivals and drivers who have not announced cannot be let go');
}

// ======================= Part B: chief executive and team principal =======================
const { STAFF } = await import('../js/data/world.js');
const FIX = new URL('../dev/fixtures/', import.meta.url).pathname;
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;
const withLead = (k, blend, fn) => { const was = { ...P.LEADERSHIP }; P.LEADERSHIP.k = k; P.LEADERSHIP.blend = blend; try { return fn(); } finally { Object.assign(P.LEADERSHIP, was); } };
const offer = (state, teamId) => { state.board.offers = [{ teamId, reason: 'approach' }]; return G.jobOffers(state)[0]; };
const names = (state, id) => { const l = P.leadership(state, id); return l.combined ? [l.tp ? l.tp.name : null] : [l.ceo ? l.ceo.name : null, l.tp ? l.tp.name : null]; };
const people = (state) => JSON.stringify([state.staff, Object.fromEntries(Object.entries(state.teams).map(([id, t]) => [id, t.staff]))]);

// ---------- B1. the data: every team has a team principal, at most one chief executive, and they are the real people ----------
{
  const real = ['mclaren', 'ferrari', 'redbull', 'mercedes', 'astonmartin', 'williams', 'audi', 'alpine', 'haas', 'racingbulls', 'cadillac'];
  for (const id of real) {
    const tp = STAFF.filter((p) => p.team === id && p.role === 'tp'), ceo = STAFF.filter((p) => p.team === id && p.role === 'ceo');
    assert.equal(tp.length, 1, `${id}: one team principal in the data`); assert.ok(ceo.length <= 1, `${id}: at most one chief executive`);
  }
  const state = fresh('haas');
  assert.deepEqual(S.teamIds(state).slice().sort(), real.slice().sort());
  const two = { mclaren: ['Zak Brown', 'Andrea Stella'], racingbulls: ['Peter Bayer', 'Alan Permane'], cadillac: ['Dan Towriss', 'Marcin Budkowski'], alpine: ['Flavio Briatore', 'Steve Nielsen'] };
  const one = { ferrari: 'Frederic Vasseur', redbull: 'Laurent Mekies', mercedes: 'Toto Wolff', astonmartin: 'Adrian Newey', williams: 'James Vowles', audi: 'Mattia Binotto' };
  for (const id of real) {
    const l = P.leadership(state, id);
    if (id === 'haas') { assert.ok(l.combined && l.ceo.player && l.tp.player && l.ceo.name === 'Team Principal', 'the player holds both roles at his team'); assert.equal(l.ceo.title, 'Chief executive and team principal'); continue; }
    if (two[id]) { assert.ok(!l.combined, `${id}: two people`); assert.deepEqual([l.ceo.name, l.tp.name], two[id]); assert.ok(state.teams[id].staff.ceo && state.teams[id].staff.tp); }
    else { assert.ok(l.combined, `${id}: one person in both roles`); assert.equal(l.tp.name, one[id]); assert.equal(l.ceo.id, l.tp.id); assert.ok(!state.teams[id].staff.ceo); }
    for (const x of [l.ceo, l.tp]) { assert.ok(x.title && x.salary > 0 && x.end >= 2026 && x.overall > 0, `${id}: ${x.name} has a title, pay and a contract`); copyOK(x.title, 'title'); }
  }
  assert.equal(state.staff['alan-permane'].title || STAFF.find((p) => p.id === 'alan-permane').title, 'Team Principal and Co-CEO Sporting');
  assert.equal(P.staffInfo(state, 'mattia-binotto').title, 'CEO and Team Principal'); assert.equal(P.staffInfo(state, 'adrian-newey').title, 'Team Principal and Managing Technical Partner');
  assert.deepEqual([state.staff['laurent-mekies'].end, state.staff['alan-permane'].end, state.staff['zak-brown'].end], [2031, 2031, 2030], 'sourced contract ends, new careers');
  // the default new career writes no post: an old save and a new one read the same
  assert.ok(!('post' in state.manager)); assert.equal(P.postOf(state), 'both'); assert.equal(P.postTitle(state), 'CEO and team principal'); assert.equal(P.postTitle('ceo'), 'CEO');
  assert.equal(state.teams.haas.staff.tp, null); assert.deepEqual([state.staff['ayao-komatsu'].st, state.staff['ayao-komatsu'].was], ['free', 'haas'], 'the real principal steps aside and is a free agent');
  check(state, 'new career');
  // nobody and no team that does not exist: no throw
  assert.deepEqual(P.leadership(state, 'team12'), { ceo: null, tp: null, combined: true }); assert.deepEqual(P.principalEffect(state, 'team12'), { id: null, leadership: null, term: 1, tech: null });
  ok('the data and a new career: 11 teams, one team principal each, a chief executive at McLaren (Brown), Racing Bulls (Bayer), Cadillac (Towriss) and Alpine (Briatore, with Nielsen as principal); elsewhere one person holds both; the player holds both by default and his team\'s principal is a free agent');
}

// ---------- B2. the effect: one formula for every team, 80 is level, never more than 3 percent ----------
{
  const state = fresh('haas');
  assert.deepEqual([P.LEADERSHIP.k, P.LEADERSHIP.cap, P.LEADERSHIP.blend], [0.002, 0.03, 0.5]); assert.deepEqual(P.LEAD_KEYS, ['designSpeed', 'strategy', 'pitStop', 'setup']);
  const keys = ['designSpeed', 'aeroGain', 'correlation', 'reliability', 'setup', 'strategy', 'pitStop', 'driverDev'];
  const base = withLead(0, 0, () => Object.fromEntries(S.teamIds(state).map((id) => [id, Object.fromEntries(keys.map((k) => [k, P.staffEffect(state, id, k)]))])));
  const noTerm = withLead(0, 0.5, () => Object.fromEntries(S.teamIds(state).map((id) => [id, Object.fromEntries(keys.map((k) => [k, P.staffEffect(state, id, k)]))])));
  const seen = [];
  for (const id of S.teamIds(state)) {
    const e = P.principalEffect(state, id), tp = state.staff[state.teams[id].staff.tp];
    if (id === 'haas') { assert.deepEqual(e, { id: null, leadership: null, term: 1, tech: null }); for (const k of keys) assert.equal(P.staffEffect(state, id, k), base[id][k], `player, ${k}: exactly the number without the leadership term`); continue; }
    assert.equal(e.id, tp.id); assert.equal(e.leadership, Math.round(tp.rating.leadership));
    assert.ok(near(e.term, 1 + Math.max(-0.03, Math.min(0.03, (e.leadership - 80) * 0.002)), 1e-4), `${id}: 80 is 1.00, each point 0.2 percent`);
    assert.ok(e.term >= 0.97 && e.term <= 1.03, `${id}: within 3 percent`); seen.push(e.term);
    for (const k of keys) {
      const v = P.staffEffect(state, id, k);
      if (P.LEAD_KEYS.includes(k)) assert.ok(near(v, noTerm[id][k] * e.term, 0.0011), `${id} ${k}: the staff figure times the principal's term (${v}, ${noTerm[id][k]} x ${e.term})`);
      else assert.equal(v, noTerm[id][k], `${id} ${k}: the principal's leadership does not touch it`);
      if (id !== 'astonmartin') assert.ok(near(noTerm[id][k], base[id][k]), `${id} ${k}: no technical principal, no blend`);
    }
  }
  assert.ok(Math.max(...seen) === 1.03 && Math.min(...seen) >= 0.99, `rival terms ${seen.join(' ')}`);
  // a principal rated exactly 80 is level; the cap holds at both ends
  const w = state.staff['toto-wolff']; const was = w.rating.leadership;
  w.rating.leadership = 80; assert.equal(P.principalEffect(state, 'mercedes').term, 1);
  w.rating.leadership = 99; assert.equal(P.principalEffect(state, 'mercedes').term, 1.03);
  w.rating.leadership = 40; assert.equal(P.principalEffect(state, 'mercedes').term, 0.97);
  w.rating.leadership = 79.7; assert.equal(P.principalEffect(state, 'mercedes').term, 1, 'the whole number the screens show is the one that counts'); w.rating.leadership = was;
  // Newey leads Aston Martin for the game and heads its design office: half and half with the technical director where that is better
  const am = P.principalEffect(state, 'astonmartin'), td = state.staff[state.teams.astonmartin.staff.td], alt = STAFF.find((p) => p.id === 'adrian-newey').alt;
  assert.equal(alt.role, 'td'); assert.equal(am.id, 'adrian-newey');
  assert.deepEqual(am.tech, { design: Math.max(td.rating.design, (td.rating.design + alt.rating.design) / 2), reliability: Math.max(td.rating.reliability, (td.rating.reliability + alt.rating.reliability) / 2), td: { design: td.rating.design, reliability: td.rating.reliability } });
  assert.ok(am.tech.design > td.rating.design); assert.ok(noTerm.astonmartin.designSpeed > base.astonmartin.designSpeed && noTerm.astonmartin.reliability > base.astonmartin.reliability, 'design speed and reliability rise with the blend');
  assert.ok(noTerm.astonmartin.designSpeed / base.astonmartin.designSpeed < 1.03, 'and by less than 3 percent');
  assert.ok(noTerm.astonmartin.aeroGain >= base.astonmartin.aeroGain && noTerm.astonmartin.aeroGain / base.astonmartin.aeroGain < 1.03, 'the design share of aero gain follows');
  for (const k of ['correlation', 'strategy', 'pitStop', 'setup', 'driverDev']) assert.equal(noTerm.astonmartin[k], base.astonmartin[k]);
  for (const id of S.teamIds(state)) if (id !== 'astonmartin') assert.equal(P.principalEffect(state, id).tech, null, `${id}: no technical principal`);
  ok(`the effect: design speed, strategy, pit stops and setup times 1 + 0.002 x (leadership - 80), capped at 3 percent (rivals ${Math.min(...seen)} to ${Math.max(...seen)}); the player in both roles is exactly 1.00; Newey at Aston Martin lifts design ${td.rating.design} to ${am.tech.design} and reliability ${td.rating.reliability} to ${am.tech.reliability}`);
}

// ---------- B3. appoint a free principal; take the role yourself ----------
{
  const state = fresh('haas'), t = state.teams.haas, c0 = cash(state);
  const market = P.principalMarket(state), byId = Object.fromEntries(market.map((r) => [r.id, r]));
  assert.ok(market.length >= 12); for (const r of market) { assert.ok(['free', 'retired', 'contracted'].includes(r.kind)); if (!r.ok) copyOK(r.reason, 'reason'); assert.ok(r.ask > 0); }
  assert.deepEqual([byId['ayao-komatsu'].kind, byId['ayao-komatsu'].ok, byId['ayao-komatsu'].leave], ['free', true, 0]); assert.equal(byId['christian-horner'].kind, 'free');
  assert.equal(byId['toto-wolff'].kind, 'contracted'); assert.ok(!byId['toto-wolff'].ok && byId['toto-wolff'].leave === 180);
  assert.ok(!byId['zak-brown'] && !byId['dan-towriss'] && !byId['peter-bayer'], 'chief executives under contract are not on the list');
  for (const [id, re] of [['zak-brown', /not on the market/], ['dan-towriss', /Not for hire/], ['toto-wolff', /step down/], ['nobody', /Choose a team principal/]]) { const r = P.setPost(state, 'ceo', { tp: id }); assert.ok(!r.ok && re.test(r.reason), `${id}: ${JSON.stringify(r)}`); copyOK(r.reason, 'reason'); }
  assert.equal(P.postOf(state), 'both'); assert.equal(cash(state), c0);
  // the staff market lists them under the same rules
  const rows = P.staffMarket(state, { role: 'tp' }); assert.ok(rows.length && rows.every((r) => r.role === 'tp')); assert.ok(rows.some((r) => r.id === 'ayao-komatsu'));
  assert.ok(!P.staffMarket(state).some((r) => r.role === 'tp' || r.role === 'ceo'), 'the plain market is the five roles, as before'); assert.equal(P.staffMarket(state, { leads: true }).filter((r) => r.role === 'tp').length, rows.length);
  const before = people(state), ask = byId['ayao-komatsu'].ask;
  const r = P.setPost(state, 'ceo', { tp: 'ayao-komatsu', years: 2 });
  assert.ok(r.ok, r.reason); assert.deepEqual([r.post, r.tp, r.joins, r.cost], ['ceo', 'ayao-komatsu', null, 0]); assert.equal(r.end, 2027); assert.ok(r.salary >= ask * 0.9 && r.salary <= ask * 1.1, `${M(r.salary)} against an ask of ${M(ask)}`);
  assert.equal(state.manager.post, 'ceo'); assert.equal(P.postOf(state), 'ceo'); assert.equal(P.postTitle(state), 'CEO'); assert.equal(t.staff.tp, 'ayao-komatsu'); assert.equal(cash(state), c0, 'a free agent costs nothing to appoint');
  { const a = JSON.parse(before), b = JSON.parse(people(state)); delete a[0]['ayao-komatsu']; delete b[0]['ayao-komatsu']; a[1].haas.tp = b[1].haas.tp = 0; assert.deepEqual(b, a, 'nobody else moves'); }
  const l = P.leadership(state, 'haas'); assert.ok(!l.combined && l.ceo.player && l.ceo.title === 'Chief executive' && l.tp.id === 'ayao-komatsu' && l.tp.salary === r.salary && l.tp.end === 2027);
  const e = P.principalEffect(state, 'haas'); assert.equal(e.leadership, 86); assert.equal(e.term, 1.012);
  const lone = withLead(0, 0, () => P.staffEffect(state, 'haas', 'strategy')); assert.ok(near(P.staffEffect(state, 'haas', 'strategy'), lone * 1.012, 0.0011));
  assert.ok(P.staffSalaries(state, 'haas') >= r.salary, 'his pay is on the staff bill'); check(state, 'principal appointed');
  // a save and load keeps it
  const again = clone(state); assert.equal(P.postOf(again), 'ceo'); assert.equal(again.teams.haas.staff.tp, 'ayao-komatsu'); assert.equal(G.serialize(again), G.serialize(state));
  // take the role yourself: he leaves on the usual severance
  const sev = P.staffSeverance(state, 'ayao-komatsu'); assert.ok(sev > 0);
  const back = P.setPost(state, 'both'); assert.ok(back.ok); assert.deepEqual([back.post, back.tp, back.cost, back.left], ['both', null, sev, 'ayao-komatsu']);
  assert.equal(cash(state), c0 - sev); assert.equal(P.postOf(state), 'both'); assert.notEqual(state.manager.post, 'ceo'); assert.equal(t.staff.tp, null); assert.equal(state.staff['ayao-komatsu'].st, 'free');
  assert.equal(P.principalEffect(state, 'haas').term, 1); check(state, 'role taken back');
  const idle = P.setPost(state, 'both'); assert.ok(idle.ok && idle.cost === 0, 'holding both already: nothing happens');
  ok(`a free principal: Komatsu returns to Haas at ${M(r.salary)} to 2027 with nothing to pay, nobody else moves, the player is "CEO" and strategy rises 1.2 percent; taking the role back costs his severance of ${M(sev)}; contracted chief executives and the Cadillac owner cannot be hired`);
}

// ---------- B4. a principal under contract elsewhere comes through talks and after his leave; when a principal's contract ends the player holds both again ----------
{
  const state = fresh('haas'), id = 'marcin-budkowski';
  const row = P.principalMarket(state).find((r) => r.id === id); assert.ok(row && row.kind === 'contracted' && row.ok && row.leave === 180, JSON.stringify(row));
  const talks = P.openStaffTalks(state, id); assert.ok(talks.ok, talks.reason); assert.equal(talks.role, 'tp');
  const a = P.proposeStaff(state, talks, { salary: talks.ask.salary, years: 1 }); assert.equal(a.status, 'accepted', a.reason);
  const c0 = cash(state), sg = P.signStaff(state, talks, {}); assert.ok(sg.ok, sg.reason); assert.ok(sg.joins, 'he joins after his gardening leave');
  assert.equal(P.postOf(state), 'both', 'until he arrives the player still holds both'); assert.equal(state.staff[id].next.team, 'haas'); check(state, 'principal signed');
  play(state, (s) => s.teams.haas.staff.tp === id || s.season > 2026, { step: 7 });
  assert.equal(state.teams.haas.staff.tp, id, 'he started during 2026'); assert.equal(P.postOf(state), 'ceo'); assert.equal(state.manager.post, 'ceo');
  assert.ok(state.teams.cadillac.staff.tp && state.teams.cadillac.staff.tp !== id, 'Cadillac has a new principal'); assert.equal(state.teams.cadillac.staff.ceo, 'dan-towriss'); check(state, 'principal arrived');
  const end = state.staff[id].end; assert.ok(end >= 2026);
  // the staff list that warns about ending contracts names him too
  if (end === state.season) assert.ok(P.expiringStaff(state, 'haas').some((p) => p.id === id || p === id || p.name === 'Marcin Budkowski'), 'he is on the list of contracts that end');
  play(state, (s) => s.season === end + 1 && s.phase !== 'offseason', { step: 7 });
  assert.equal(state.teams.haas.staff.tp, null, 'his contract ended'); assert.equal(P.postOf(state), 'both'); assert.notEqual(state.manager.post, 'ceo');
  const note = state.inbox.find((m) => /Budkowski/.test(m.title) && /You hold both roles again/.test(m.body)); assert.ok(note, `a note says so: ${state.inbox.slice(0, 12).map((m) => m.title).join(' | ')}`); copyOK(`${note.title} ${note.body}`, 'note');
  for (const tid of S.teamIds(state)) assert.ok(tid === 'haas' || state.teams[tid].staff.tp, `${tid} has a principal in ${state.season}`);
  check(state, 'principal gone');
  ok(`a principal under contract: Budkowski agrees in talks, serves his leave at Cadillac and starts at Haas during 2026; Cadillac appoints a new principal under Towriss; when his contract ends after ${end} the player holds both roles again and a note says so ("${note.title}": ${note.body})`);
}

// ---------- B5. a new career as chief executive only; the same choice on a job elsewhere and for a founded team ----------
{
  const mk = (teamId, post) => { unregisterTeam(); return G.newGame({ manager: { name: 'Team Principal', cc: 'gb', background: 'racer', post }, teamId, seed: 26 }); };
  const m = mk('mclaren', 'ceo'), src = (id) => STAFF.find((p) => p.id === id);
  assert.equal(m.manager.post, 'ceo'); assert.equal(m.teams.mclaren.staff.tp, 'andrea-stella'); assert.ok(!m.teams.mclaren.staff.ceo);
  assert.deepEqual([m.staff['andrea-stella'].salary, m.staff['andrea-stella'].end, m.staff['andrea-stella'].st], [src('andrea-stella').salary, src('andrea-stella').end, 'active'], 'the real principal stays at his salary');
  assert.deepEqual([m.staff['zak-brown'].st, m.staff['zak-brown'].team, m.staff['zak-brown'].was], ['free', null, 'mclaren'], 'the real chief executive makes way');
  const lm = P.leadership(m, 'mclaren'); assert.ok(!lm.combined && lm.ceo.player && lm.ceo.title === 'Chief executive' && lm.tp.name === 'Andrea Stella'); assert.equal(P.principalEffect(m, 'mclaren').term, 1 + (Math.round(m.staff['andrea-stella'].rating.leadership) - 80) * 0.002);
  assert.ok(/You are CEO from today/.test(m.inbox.find((x) => /^Welcome/.test(x.title)).body)); assert.equal(G.saveMeta(m).post, 'ceo'); check(m, 'new career as chief executive');
  const d = mk('mclaren'); assert.ok(!('post' in d.manager) && d.teams.mclaren.staff.tp === null && !d.teams.mclaren.staff.ceo && d.staff['andrea-stella'].st === 'free' && d.staff['zak-brown'].st === 'free'); assert.ok(!('post' in G.saveMeta(d)));
  assert.ok(/You are CEO and team principal from today/.test(d.inbox.find((x) => /^Welcome/.test(x.title)).body));
  // every team can be started both ways
  for (const id of S.teamIds(d)) { const s = mk(id, 'ceo'); assert.equal(s.teams[id].staff.tp, src(STAFF.find((p) => p.team === id && p.role === 'tp').id).id, `${id}: its principal stays`); assert.ok(!s.teams[id].staff.ceo); check(s, `${id} as chief executive`); }
  // a job elsewhere as chief executive: the new team's principal stays, the old team gets its real people back
  { const s = mk('mclaren', 'ceo'), o = offer(s, 'ferrari'); assert.ok(o, 'an offer from Ferrari');
    const r = G.acceptOffer(s, 'ferrari', { post: 'ceo' }); assert.ok(r.ok, r.reason);
    assert.equal(s.teamId, 'ferrari'); assert.equal(P.postOf(s), 'ceo'); assert.equal(s.teams.ferrari.staff.tp, 'frederic-vasseur'); assert.equal(s.staff['frederic-vasseur'].salary, src('frederic-vasseur').salary);
    assert.deepEqual([s.teams.mclaren.staff.tp, s.teams.mclaren.staff.ceo], ['andrea-stella', 'zak-brown'], 'McLaren has Stella and Brown again'); check(s, 'job change as chief executive');
    { const w = s.inbox.filter((x) => /^Welcome to/.test(x.title)).find((x) => /You are the new/.test(x.body)); assert.ok(w && /You are the new CEO\. /.test(w.body), w && w.body); } }
  // the same job with both roles: the new team's principal steps aside
  { const s = mk('mclaren', 'ceo'); offer(s, 'ferrari'); const r = G.acceptOffer(s, 'ferrari', { post: 'both' }); assert.ok(r.ok, r.reason);
    assert.equal(P.postOf(s), 'both'); assert.ok(!('post' in s.manager) || s.manager.post === 'both'); assert.equal(s.teams.ferrari.staff.tp, null); assert.deepEqual([s.staff['frederic-vasseur'].st, s.staff['frederic-vasseur'].was], ['free', 'ferrari']);
    assert.deepEqual([s.teams.mclaren.staff.tp, s.teams.mclaren.staff.ceo], ['andrea-stella', 'zak-brown']); check(s, 'job change, both roles'); }
  // without a choice the post he holds carries over; a team with two people keeps its principal and its chief executive makes way
  { const s = mk('ferrari', 'ceo'); offer(s, 'racingbulls'); const r = G.acceptOffer(s, 'racingbulls'); assert.ok(r.ok, r.reason);
    assert.equal(P.postOf(s), 'ceo'); assert.equal(s.teams.racingbulls.staff.tp, 'alan-permane'); assert.ok(!s.teams.racingbulls.staff.ceo); assert.deepEqual([s.staff['peter-bayer'].st, s.staff['peter-bayer'].was], ['free', 'racingbulls']);
    assert.equal(s.teams.ferrari.staff.tp, 'frederic-vasseur'); check(s, 'job change, post carried over'); }
  { const s = mk('haas'); offer(s, 'williams'); const r = G.acceptOffer(s, 'williams'); assert.ok(r.ok, r.reason); assert.equal(P.postOf(s), 'both'); assert.equal(s.teams.williams.staff.tp, null); assert.equal(s.teams.haas.staff.tp, 'ayao-komatsu', 'Haas has Komatsu again'); check(s, 'job change, default'); }
  // a refused move changes nothing
  { const s = mk('haas'), was = JSON.stringify(s.manager); const r = G.acceptOffer(s, 'ferrari', { post: 'ceo' }); assert.ok(!r.ok); assert.equal(JSON.stringify(s.manager), was); }
  // a 12th team he founds and runs as chief executive gets a principal like a team the game runs
  { const s = mk('haas'), o = G.teamEntryOptions(s), e = o.engines.find((x) => x.ok), ti = o.titles.find((x) => x.ok);
    const form = { name: 'Northwind Racing', short: 'Northwind', code: 'NWR', engine: e.id, title: ti ? ti.brand : null, livery: { mode: 'auto', follow: 'name' }, manage: true, post: 'ceo' };
    const r = G.foundTeam(s, form); assert.equal(r.ok, true, r.reason);
    play(s, (x) => x.teamId === 'team12' || x.season > 2027, { step: 7, people: true });
    assert.equal(s.teamId, 'team12', 'he runs the team he founded'); assert.equal(P.postOf(s), 'ceo'); const tp = s.staff[s.teams.team12.staff.tp]; assert.ok(tp && tp.st === 'active' && tp.role === 'tp', 'the new team has a principal');
    const l = P.leadership(s, 'team12'); assert.ok(!l.combined && l.ceo.player && l.tp.id === tp.id); assert.ok(P.principalEffect(s, 'team12').term >= 0.97);
    assert.ok(S.teamIds(s).includes('team12')); for (const id of S.teamIds(s)) assert.ok(P.leadership(s, id).tp || id === s.teamId, `${id} has a principal`);
    assert.ok(s.teams.haas.staff.tp, 'Haas has a principal again'); check(s, 'founded team as chief executive');
    ok(`a 12th team founded as chief executive: ${tp.name} is its team principal (leadership ${Math.round(tp.rating.leadership)}), the player is "CEO"`); }
  { const s = mk('haas'), o = G.teamEntryOptions(s), e = o.engines.find((x) => x.ok), ti = o.titles.find((x) => x.ok);
    const r = G.foundTeam(s, { name: 'Northwind Racing', short: 'Northwind', code: 'NWR', engine: e.id, title: ti ? ti.brand : null, livery: { mode: 'auto', follow: 'name' }, manage: true }); assert.equal(r.ok, true, r.reason);
    play(s, (x) => x.teamId === 'team12' || x.season > 2027, { step: 7, people: true });
    assert.equal(s.teamId, 'team12'); assert.equal(P.postOf(s), 'both'); assert.equal(s.teams.team12.staff.tp, null); const l = P.leadership(s, 'team12'); assert.ok(l.combined && l.tp.player); check(s, 'founded team, both roles'); }
  ok('a new career as chief executive at every team keeps its real principal at his salary (at McLaren Zak Brown makes way and Stella stays); a job elsewhere takes the same choice: "ceo" keeps the new team\'s principal, "both" sends him away, no choice carries the post over; the team left behind gets its real principal and chief executive back');
}

// ---------- B6. the user's career: once, on load, he is chief executive and Adrian Newey is team principal ----------
const NOTE = 'You are chief executive. Adrian Newey is team principal.';
const rawState = (file) => { const j = JSON.parse(readFileSync(file, 'utf8')); return j.state || j; };
const as = (st, id) => { const o = JSON.parse(JSON.stringify(st)); o.meta = { ...o.meta, id }; unregisterTeam(); return G.deserialize(JSON.stringify(o)); };
// What a load may change in the people of a career saved before Update 15, and nothing else: the four new people, the listed posts.
function sameBut(old, state, { posts = {}, moved = [] } = {}) {
  const added = Object.keys(state.staff).filter((id) => !old.staff[id]).sort();
  assert.deepEqual(added, P.UPDATE15_PEOPLE.filter((id) => !old.staff[id]).sort(), 'only the four new people join');
  for (const [id, o] of Object.entries(old.staff)) {
    if (moved.includes(id)) continue; const q = state.staff[id];
    assert.deepEqual([q.team, q.st, q.salary, q.end, q.next || null, q.retired == null ? null : q.retired], [o.team, o.st, o.salary, o.end, o.next || null, o.retired == null ? null : o.retired], `${o.name} is where he was`);
  }
  for (const [id, t] of Object.entries(old.teams)) {
    const now = { ...state.teams[id].staff }, was = { ...t.staff }, exp = posts[id] || {};
    for (const k of ['tp', 'ceo']) { assert.equal(now[k] || null, k in exp ? exp[k] : was[k] || null, `${id}: ${k}`); delete now[k]; delete was[k]; }
    assert.deepEqual(now, was, `${id}: the five technical and sporting posts`);
    assert.deepEqual(state.teams[id].drivers, t.drivers); assert.equal(state.teams[id].finance.cash, t.finance.cash, `${id}: cash`);
  }
  for (const [id, d] of Object.entries(old.drivers)) assert.deepEqual([state.drivers[id].team, state.drivers[id].role], [d.team, d.role], `${d.name || id} is where he was`);
}
if (existsSync(SAVE)) {
  const old = rawState(SAVE); assert.equal(old.meta.id, 'local-fixture'); assert.equal(old.teamId, 'astonmartin');
  assert.ok(old.people.v < 9); assert.deepEqual([old.manager.post, old.teams.astonmartin.staff.tp, old.staff['adrian-newey'].st, old.staff['adrian-newey'].team], [undefined, null, 'retired', null], 'before: the player holds both roles and Newey has retired');
  const { state } = load(SAVE), nw = state.staff['adrian-newey'];
  assert.equal(state.people.v, 9); assert.equal(state.manager.post, 'ceo'); assert.equal(P.postOf(state), 'ceo'); assert.equal(P.postTitle(state), 'CEO');
  assert.equal(state.teams.astonmartin.staff.tp, 'adrian-newey');
  assert.deepEqual([nw.team, nw.st, nw.role, nw.salary, nw.end, nw.stay, nw.fin, nw.retired, nw.next], ['astonmartin', 'active', 'tp', 7600000, 2029, 2029, undefined, undefined, null], 'Newey: team principal to the end of 2029 on a normal contract, not final seasons');
  assert.equal(P.staffInfo(state, 'adrian-newey').title, 'Team Principal and Managing Technical Partner'); assert.equal(P.staffInfo(state, 'adrian-newey').est, true, 'figures are marked as estimates');
  sameBut(old, state, { posts: { astonmartin: { tp: 'adrian-newey' }, mclaren: { ceo: 'zak-brown' }, racingbulls: { ceo: 'peter-bayer' }, cadillac: { ceo: 'dan-towriss' } }, moved: ['adrian-newey'] });
  assert.equal(cash(state), 66876149, 'cash is unchanged'); assert.equal(state.teams.astonmartin.staff.td, 'enrico-cardile', 'Cardile is still technical director');
  assert.equal(state.teams.alpine.staff.tp, 'christian-horner'); assert.deepEqual(names(state, 'alpine'), ['Christian Horner'], 'Alpine: its principal of today holds both'); assert.deepEqual([state.staff['steve-nielsen'].st, state.staff['steve-nielsen'].team], ['free', null]);
  assert.deepEqual(names(state, 'mclaren'), ['Zak Brown', 'Andrea Stella']); assert.deepEqual(names(state, 'racingbulls')[0], 'Peter Bayer'); assert.deepEqual(names(state, 'cadillac')[0], 'Dan Towriss');
  const l = P.leadership(state, 'astonmartin'); assert.ok(!l.combined && l.ceo.player && l.ceo.name === state.manager.name && l.tp.id === 'adrian-newey' && l.tp.end === 2029 && l.tp.fin == null);
  const e = P.principalEffect(state, 'astonmartin'); assert.equal(e.leadership, 90); assert.equal(e.term, 1.02, 'Update 16: leadership 90'); assert.deepEqual(e.tech, { design: 92.5, reliability: 86, td: { design: 86, reliability: 82 } });
  // one note, the newest, and it reads cleanly
  const had = new Set(old.inbox.map((m) => m.id)), came = state.inbox.filter((m) => !had.has(m.id)), note = came.filter((m) => m.cat === 'people').pop();   // Update 16 says what he adds on a save that already has him; here he arrives in this load, so this note is the only one about him
  assert.ok(came.length >= 1 && came.length <= 4 && note && came.indexOf(note) >= came.length - 2, `the notes of this load: ${came.map((m) => m.title).join(' | ')}`); assert.ok(!note.read);   // other departments may add one of their own after it (Update 16: partner fees)
  assert.equal(note.title, NOTE); assert.equal(state.inbox.filter((m) => m.title === NOTE).length, 1); copyOK(`${note.title} ${note.body}`, 'note');
  assert.equal(note.body.split('. ').length, 2, 'two sentences'); assert.ok(/\$7\.6M a year \(an estimate\)/.test(note.body) && /end of 2029/.test(note.body) && !/technical director/.test(note.body)); assert.deepEqual(note.link, { screen: 'staff', params: { tab: 'team' } });
  assert.deepEqual(Object.keys(state.people.steps), ['u15-newey']); assert.equal(P.issueCount(state, 'staff'), 0, 'nothing for him to do on the Staff screen'); check(state, 'the user\'s career');
  // loading what this build saved changes nothing, byte for byte, and the same file always loads the same way
  const one = G.serialize(state), two = G.serialize(G.deserialize(one)); assert.equal(two, one, 'a second load is a no-op');
  assert.equal(strip(load(SAVE).state), strip(state), 'no random draws on load');
  // any other career: the four people join, nothing else
  const other = as(old, 'fm-u15-other');
  assert.ok(!('post' in other.manager)); assert.equal(P.postOf(other), 'both'); assert.equal(other.teams.astonmartin.staff.tp, null); assert.equal(other.staff['adrian-newey'].st, 'retired'); assert.ok(!other.people.steps || !Object.keys(other.people.steps).length);
  assert.ok(!other.inbox.some((m) => m.title === NOTE), 'no note'); sameBut(old, other, { posts: { mclaren: { ceo: 'zak-brown' }, racingbulls: { ceo: 'peter-bayer' }, cadillac: { ceo: 'dan-towriss' } } }); check(other, 'another career');
  assert.equal(G.serialize(G.deserialize(G.serialize(other))), G.serialize(other));
  // he had already asked Newey back as technical director: Newey moves up, keeps his seasons, and the post he leaves is open
  { const s = as(old, 'fm-u15-other'); const r = P.staffComeback(s, 'adrian-newey', { years: 2, as: 'td' }); assert.ok(r.ok, r.reason); assert.equal(s.teams.astonmartin.staff.td, 'adrian-newey');
    const c1 = cash(s), saved = JSON.parse(G.serialize(s)), st = saved.state || saved; st.meta.id = 'local-fixture'; delete st.people.steps;
    unregisterTeam(); const t = G.deserialize(JSON.stringify(st)), q = t.staff['adrian-newey'];
    assert.equal(t.teams.astonmartin.staff.tp, 'adrian-newey'); assert.equal(t.teams.astonmartin.staff.td, null, 'the technical post is open'); assert.equal(P.postOf(t), 'ceo'); assert.equal(cash(t), c1);
    assert.deepEqual([q.role, q.end, q.fin, q.stay, q.salary], ['tp', r.end, r.end, r.end, r.salary], 'he keeps the seasons and pay he agreed'); assert.equal(r.end, 2029);
    const m = t.inbox[t.inbox.length - 1]; assert.equal(m.title, NOTE); assert.ok(/The post of technical director is open: Enrico Cardile is a free agent and can be signed again on the Staff screen\./.test(m.body), m.body); copyOK(m.body, 'note');
    assert.ok(P.issueCount(t, 'staff') >= 1, 'the open post is flagged'); check(t, 'Newey moved up'); assert.equal(G.serialize(G.deserialize(G.serialize(t))), G.serialize(t)); }
  // the career carries on: Newey is still team principal through 2028 and 2029 and does not retire early
  { const s = clone(state); let seen = 0;
    play(s, (x) => x.season === 2030 && x.phase !== 'offseason', { step: 7, people: true, each: (x) => { if (x.season <= 2029 && !(x.season === 2029 && x.phase === 'offseason')) { assert.equal(x.teams.astonmartin.staff.tp, 'adrian-newey', `Newey leads the team on ${x.date}`); assert.equal(x.manager.post, 'ceo'); seen++; } } });
    assert.ok(seen > 60); const q = s.staff['adrian-newey'], still = s.teams.astonmartin.staff.tp === 'adrian-newey';
    assert.ok(still ? q.end >= 2030 : P.postOf(s) === 'both', 'after 2029 he has a new deal or the player holds both again'); check(s, 'two seasons on');
    ok(`the user's career played on to 2030: Newey is team principal on every one of ${seen} checks through 2028 and 2029; in 2030 ${still ? `he has a new deal to ${q.end}` : `he is ${q.st} and the player holds both roles again`}`); }
  ok(`the user's save: before, both roles and Newey retired; after, post "ceo", Newey team principal at $7.6M (estimate) to the end of 2029, Cardile still technical director, cash ${M(cash(state))} unchanged, every other person, driver and post where it was, one note; a second load is byte-identical; under any other career id nothing but the four new people`);
} else skip('the user\'s save is not here: the per-career step is not checked');

// ---------- B7. careers saved before Update 15: the new people join, Alpine by its rule, nothing else ----------
{
  let done = 0;
  const run = (file, posts, extra) => {
    if (!existsSync(FIX + file)) { skip(`${file} is not here`); return; }
    const old = rawState(FIX + file); assert.ok(old.people.v < 9); const { state } = load(FIX + file);
    assert.equal(state.people.v, 9); assert.ok(!('post' in state.manager)); assert.equal(P.postOf(state), 'both'); assert.equal(state.teams[state.teamId].staff.tp, null);
    sameBut(old, state, { posts, moved: ['flavio-briatore'] }); if (extra) extra(old, state);
    for (const id of S.teamIds(state)) { const l = P.leadership(state, id); assert.ok(l.tp && l.ceo, `${id}: both posts are held`); assert.ok(P.principalEffect(state, id).term >= 0.97); }
    assert.ok(!state.inbox.some((m) => m.title === NOTE)); check(state, file);
    const one = G.serialize(state); assert.equal(G.serialize(G.deserialize(one)), one, `${file}: a second load is a no-op`); done++;
  };
  const usual = { mclaren: { ceo: 'zak-brown' }, racingbulls: { ceo: 'peter-bayer' }, cadillac: { ceo: 'dan-towriss' } };
  // Briatore still leads Alpine: he becomes its chief executive and Nielsen its principal
  run('midseason.json', { ...usual, alpine: { ceo: 'flavio-briatore', tp: 'steve-nielsen' } }, (old, s) => {
    const b = s.staff['flavio-briatore'], o = old.staff['flavio-briatore']; assert.deepEqual([b.team, b.st, b.role, b.salary, b.end], ['alpine', 'active', 'ceo', o.salary, o.end]); assert.deepEqual(names(s, 'alpine'), ['Flavio Briatore', 'Steve Nielsen']); assert.equal(s.staff['steve-nielsen'].st, 'active'); });
  // Horner leads Alpine in a 12 team career: he holds both, Nielsen is a free agent, Briatore is where he was
  run('twelve-rival-midseason.json', usual, (old, s) => { assert.equal(s.teams.alpine.staff.tp, 'christian-horner'); assert.deepEqual(names(s, 'alpine'), ['Christian Horner']); assert.deepEqual([s.staff['steve-nielsen'].st, s.staff['steve-nielsen'].team], ['free', null]);
    assert.deepEqual([s.staff['flavio-briatore'].st, s.staff['flavio-briatore'].team, s.staff['flavio-briatore'].role], [old.staff['flavio-briatore'].st, old.staff['flavio-briatore'].team, old.staff['flavio-briatore'].role]); assert.ok(S.teamIds(s).includes('team12') && P.leadership(s, 'team12').tp); });
  // the player runs Cadillac: he is its chief executive, so Towriss is a free agent who returns if the player leaves
  run('new-team.json', { mclaren: usual.mclaren, racingbulls: usual.racingbulls, alpine: { ceo: 'flavio-briatore', tp: 'steve-nielsen' } }, (old, s) => { assert.equal(s.teamId, 'cadillac'); assert.deepEqual([s.staff['dan-towriss'].st, s.staff['dan-towriss'].team, s.staff['dan-towriss'].was], ['free', null, 'cadillac']); });
  // the player runs Alpine or his own 12th team
  run('fm_commercial_dept-u10-alpine-2027.json', usual, (old, s) => { assert.equal(s.teamId, 'alpine'); assert.ok(!s.teams.alpine.staff.ceo); assert.deepEqual([s.staff['steve-nielsen'].st, s.staff['steve-nielsen'].team], ['free', null]); assert.ok(P.leadership(s, 'alpine').combined); });
  run('twelve-player-midseason.json', usual, (old, s) => { assert.equal(s.teamId, 'team12'); assert.ok(P.leadership(s, 'team12').combined && P.leadership(s, 'team12').ceo.player); });
  if (done) ok(`${done} careers saved before Update 15 (versions 4 and 6, 11 and 12 teams, player at Ferrari, Williams, Cadillac, Alpine and his own team): Brown, Bayer and Towriss take the chief executive post at their team, Alpine follows its rule in both cases, nobody else moves, no cash moves, a second load is byte-identical`);
}

// ---------- B8. retired principals return for final seasons; Newey as team principal or technical director ----------
if (existsSync(SAVE)) {
  const base = () => as(rawState(SAVE), 'fm-u15-other');
  const s0 = base(), Y = s0.season + 1;
  const rows = P.staffComebackMarket(s0, { role: 'tp' }).map((r) => r.id).sort(); assert.deepEqual(rows, ['adrian-newey', 'flavio-briatore'], 'the retired principals of this career');
  assert.ok(P.staffComebackMarket(s0, { role: 'td' }).some((r) => r.id === 'adrian-newey'), 'Newey is on the technical list too');
  const pm = Object.fromEntries(P.principalMarket(s0).map((r) => [r.id, r])); assert.deepEqual([pm['flavio-briatore'].kind, pm['flavio-briatore'].ok], ['retired', true], 'Briatore can return as team principal');
  assert.ok(!P.staffMarket(s0, { role: 'tp' }).some((r) => r.id === 'flavio-briatore'), 'retired people are on the Retired tab, not the market');
  // Briatore, one season
  { const s = base(), c0 = cash(s), i = P.staffComebackInfo(s, 'flavio-briatore', { as: 'tp' }); assert.ok(i.ok && i.role === 'tp' && i.first === Y); assert.deepEqual(i.posts, ['tp']); assert.deepEqual(i.years, [1, 2]);
    const r = P.setPost(s, 'ceo', { tp: 'flavio-briatore', years: 1 }); assert.ok(r.ok, r.reason); assert.deepEqual([r.post, r.tp, r.end, r.cost], ['ceo', 'flavio-briatore', Y, 0]);
    const b = s.staff['flavio-briatore']; assert.deepEqual([b.team, b.st, b.role, b.fin, b.end, b.salary], ['astonmartin', 'active', 'tp', Y, Y, i.salary]); assert.equal(cash(s), c0); assert.equal(P.postOf(s), 'ceo'); check(s, 'Briatore returns');
    assert.ok(P.leadership(s, 'astonmartin').tp.fin === Y); }
  // Newey: the dialog offers both posts
  const info = P.staffComebackInfo(s0, 'adrian-newey'); assert.deepEqual(info.posts, ['tp', 'td']);
  const asTp = P.staffComebackInfo(s0, 'adrian-newey', { as: 'tp' }), asTd = P.staffComebackInfo(s0, 'adrian-newey', { as: 'td' });
  assert.deepEqual([asTp.role, asTd.role], ['tp', 'td']); assert.ok(asTd.overall >= 94 && asTp.overall < asTd.overall); assert.equal(asTp.salary, 7600000); assert.equal(asTd.salary, 7600000);
  assert.equal(asTp.slots[0].holder, null); assert.equal(asTd.slots[0].holder, 'enrico-cardile'); assert.ok(asTd.slots[0].severance > 0);
  { const s = base(), c0 = cash(s), r = P.staffComeback(s, 'adrian-newey', { years: 2, as: 'tp' }); assert.ok(r.ok, r.reason); assert.deepEqual([r.role, r.end, r.severance], ['tp', Y + 1, 0]);
    assert.equal(s.teams.astonmartin.staff.tp, 'adrian-newey'); assert.equal(s.teams.astonmartin.staff.td, 'enrico-cardile'); assert.equal(P.postOf(s), 'ceo'); assert.equal(cash(s), c0); assert.equal(s.staff['adrian-newey'].fin, Y + 1);
    assert.ok(P.principalEffect(s, 'astonmartin').tech, 'he heads the design office with the technical director'); check(s, 'Newey as team principal'); }
  { const s = base(), c0 = cash(s), r = P.staffComeback(s, 'adrian-newey', { years: 1, as: 'td' }); assert.ok(r.ok, r.reason); assert.deepEqual([r.role, r.end], ['td', Y]); assert.equal(r.severance, asTd.slots[0].severance);
    assert.equal(s.teams.astonmartin.staff.td, 'adrian-newey'); assert.equal(s.teams.astonmartin.staff.tp, null); assert.equal(P.postOf(s), 'both'); assert.equal(cash(s), c0 - r.severance); assert.equal(s.staff['adrian-newey'].role, 'td');
    assert.equal(P.principalEffect(s, 'astonmartin').tech, null); assert.equal(s.staff['enrico-cardile'].st, 'free'); check(s, 'Newey as technical director'); }
  ok(`retired principals: Briatore returns as team principal for one final season (${Y}) with nothing to pay; Newey can come back as team principal (rated ${Math.round(asTp.overall)}, the player stays chief executive) or as technical director (rated ${Math.round(asTd.overall)}, Cardile leaves on ${M(asTd.slots[0].severance)} severance and the player keeps both roles), $7.6M a year either way`);
} else skip('the user\'s save is not here: retired principals are not checked');

console.log(`\nfm_people_dept-u15: ${n} checks passed`);
