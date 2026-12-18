// fm_people_dept: CONTRACT.md Update 13 (driver ties, call-ups, silly season). timeout 900 node tests/fm_people_dept-u13.mjs
// Read only inputs, used when they are there (the checks that need them are skipped otherwise and say so):
//   /tmp/u10/save-TEST0001.json            the user's career, saved before Update 13 (1 January 2027)
//   /tmp/u10/save-TEST0001-mar26.json      the same career on 26 March 2027, a race weekend open
//   dev/fm_people_dept-u13-base.tgz        the people department as it was before Update 13 (for the identity check)
import assert from 'node:assert/strict';
import { readFileSync, existsSync, mkdtempSync, cpSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as G from '../js/mgr/game.js';
import * as S from '../js/mgr/services.js';
import * as P from '../js/mgr/people.js';
import * as carMod from '../js/mgr/car.js';
import * as C from '../js/mgr/commercial.js';
import { CUSTOM_TEAM_ID, unregisterTeam } from '../js/data/season.js';
import { invariants } from './fm_people_dept-lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, '..');
const SAVE = '/tmp/u10/save-TEST0001.json', SAVE_MID = '/tmp/u10/save-TEST0001-mar26.json', BASE = path.join(ROOT, 'dev', 'fm_people_dept-u13-base.tgz');
const T12 = CUSTOM_TEAM_ID;
G.setStrict(true);
let n = 0; const ok = (label) => { n++; console.log(`ok ${String(n).padStart(2)}  ${label}`); };
const skip = (label) => console.log(`skip   ${label}`);
const M = (x) => S.fmtMoney(x);
const fresh = (teamId = 'haas', seed = 26) => { unregisterTeam(); return G.newGame({ manager: { name: 'Team Principal', cc: 'gb', background: 'racer' }, teamId, seed }); };
const check = (state, where) => { const bad = []; invariants(state, where, (m) => bad.push(m)); assert.deepEqual(bad, [], bad.join('\n')); };
const clone = (state) => G.deserialize(G.serialize(state));
const strip = (state) => { const o = JSON.parse(G.serialize(state)); delete o.meta; if (o.state) delete o.state.meta; return JSON.stringify(o); };
const cash = (state, teamId) => state.teams[teamId].finance.cash;
const std = (state, teamId) => 76 + 0.16 * P.teamAppeal(state, teamId);
const daysToRace = (state) => { const r = state.calendar[state.round || 0]; return r ? S.daysBetween(state.date, r.date) : 99; };
const copyOK = (text, what) => assert.ok(!/[\u2014\u2013!]|\p{Extended_Pictographic}/u.test(text), `${what}: ${text}`);
const where = (state) => JSON.stringify(Object.entries(state.teams).map(([id, t]) => [id, t.drivers, t.reserve, t.academy]));

// The game loop without a browser. people = the player's driver decisions are made for him too (headless careers).
const auto = (state, people) => { for (const m of people ? [carMod, P, C] : [carMod, C]) if (typeof m.autoManage === 'function') m.autoManage(state); };
function play(state, stopAt, { people = false, each = null, weekend = false } = {}) {
  let since = 0;
  for (let g = 0; g < 6000; g++) {
    if (stopAt(state)) return state;
    const r = G.advance(state, { maxDays: 1 }); since += r.days || 0;
    if (since >= 7 || r.stop) { auto(state, people); since = 0; if (each) each(state); }
    if (!r.stop) continue;
    for (const m of state.inbox) m.read = true;
    if (r.stop === 'weekend' && weekend && (state.round || 0) >= 2) return state;      // the caller wants the weekend itself
    if (r.stop === 'weekend') { const w = G.weekend(state); for (const x of w.sessions) if (x.status !== 'done') G.simSession(state, x.id, { engine: 'fast' }); G.finishWeekend(state); }
    else if (r.stop === 'seasonEnd') G.endSeason(state);
    else if (r.stop === 'newSeason') G.startNextSeason(state);
    else if (r.dismissed) { const o = G.jobOffers(state)[0]; assert.ok(o, 'a dismissed manager has an offer'); G.acceptOffer(state, o.id || o.teamId || o); }
  }
  assert.fail('the career did not reach the point the test asked for');
}
const marketDay = (s) => s.phase === 'season' && P.marketOpen(s) && !s.weekend && daysToRace(s) >= 8;
const quietDay = (s) => s.phase === 'season' && (s.round || 0) >= 2 && !s.weekend && daysToRace(s) >= 8;
const atMarket = (teamId, seed = 26) => play(fresh(teamId, seed), marketDay);
const season = (y) => (s) => s.season === y && s.phase !== 'offseason';
const form = (state, manage) => {
  const o = G.teamEntryOptions(state), e = o.engines.find((x) => x.ok), t = o.titles.find((x) => x.ok);
  return { name: 'Northwind Racing', short: 'Northwind', code: 'NWR', engine: e.id, title: t ? t.brand : null, livery: { mode: 'auto', follow: 'name' }, manage };
};

// ---------- A. ties ----------
{
  const state = fresh('ferrari'), ties = state.people.ties;
  assert.ok(ties && Object.keys(ties).length >= 40, 'a new career starts with the real ties');
  assert.deepEqual(JSON.parse(JSON.stringify(state.people.ties)), ties, 'ties are plain JSON');
  const b = P.tieOf(state, 'bearman');
  assert.deepEqual({ team: b.team, kind: b.kind, at: b.at, host: b.host }, { team: 'ferrari', kind: 'loan', at: 'away', host: 'haas' }, 'Bearman is Ferrari\'s driver, placed at Haas');
  assert.equal(b.hostEnd, state.drivers.bearman.contract.end);
  for (const id of ['hadjar', 'lawson', 'lindblad']) assert.equal(P.tieOf(state, id).team, 'redbull', `${id} belongs to Red Bull`);
  for (const id of ['antonelli', 'russell']) { const t = P.tieOf(state, id); assert.equal(t.team, 'mercedes'); assert.equal(t.at, 'home'); assert.equal(t.race, true); }
  assert.equal(P.tieOf(state, 'camara').team, 'ferrari');
  // every academy member is tied to his academy
  for (const [tid, t] of Object.entries(state.teams)) for (const id of t.academy || []) { const tie = P.tieOf(state, id); assert.ok(tie && P.family(tie.team, tid), `${id} is tied to the ${tid} academy`); }
  // what a tie is worth: a recall right for academy, graduate and loan; a partner's driver is a preference only
  assert.equal(P.callRight(state, state.drivers.bearman, 'ferrari'), 'tie');
  assert.equal(P.callRight(state, state.drivers.bearman, 'mercedes'), null);
  assert.equal(P.callRight(state, state.drivers.lawson, 'redbull'), 'sister', 'Red Bull can take any Racing Bulls race driver');
  assert.equal(P.callRight(state, state.drivers.hadjar, 'racingbulls'), null, 'the sister team has no right the other way: that is the swap');
  const makers = Object.entries(ties).filter(([, t]) => t.kind === 'maker');
  for (const [id, t] of makers) assert.equal(P.callRight(state, state.drivers[id], t.team), null, `${id}: a partner tie gives no call-up right`);
  assert.equal(P.tieBonus(state, state.drivers.bearman, 'ferrari'), 4); assert.equal(P.tieBonus(state, state.drivers.bearman, 'mclaren'), 0);
  for (const [id, t] of makers) if (state.drivers[id].team !== t.team) assert.equal(P.tieBonus(state, state.drivers[id], t.team), 2, `${id}: a partner tie is a smaller preference`);
  // the Drivers screen: who is tied to the player, and what he reads about a driver someone else can take
  const mine = P.tiedDrivers(state).map((r) => r.id);
  assert.ok(mine.includes('bearman') && mine.includes('camara'), `Ferrari's tied drivers: ${mine}`);
  for (const id of Object.keys(state.drivers)) { const t = P.tieText(state, id); if (t) copyOK(t.text, id); }
  assert.match(P.tieText(state, 'bearman').text, /^Ferrari programme since \d{4}, placed at Haas$/);
  const haas = fresh('haas'), claim = P.claimOn(haas, 'bearman');
  assert.equal(claim.team, 'ferrari'); assert.equal(claim.season, 2027); assert.equal(claim.fee, P.callUpFee(haas, haas.drivers.bearman, 'ferrari', 'next'));
  assert.equal(P.claimOn(haas, 'ocon'), null);
  ok('a new career has the real ties: Bearman to Ferrari, the Red Bull family, Mercedes graduates, every academy member');
}

// ---------- old careers ----------
// two copies of the user's career: 1 January 2027 (pre-season) and 26 March 2027 (two rounds raced, the Japanese GP weekend open)
for (const [file, label, midWeekend] of [[SAVE, 'the user\'s save of 1 January 2027', false], [SAVE_MID, 'the user\'s save of 26 March 2027 (a race weekend open)', true]]) {
  if (!existsSync(file)) { skip(`migration of ${label} (no ${file})`); continue; }
  const raw = readFileSync(file, 'utf8'), j = JSON.parse(raw), old = j.state || j;
  assert.equal(old.people.ties, undefined, 'the save predates ties');
  const load = () => { unregisterTeam(); return G.deserialize(j.state ? JSON.stringify(j.state) : raw); };
  const state = load();
  assert.ok(state.people.ties && Object.keys(state.people.ties).length > 20, 'the ties table is added on load');
  assert.equal(where(state), where(old), 'nobody moves on load');
  for (const [id, d] of Object.entries(old.drivers)) {
    const now = state.drivers[id];
    assert.deepEqual([now.team, now.role, now.contract, now.next || null, now.morale], [d.team, d.role, d.contract, d.next || null, d.morale], `${id} is where he was`);
  }
  for (const id of Object.keys(old.teams)) assert.equal(cash(state, id), old.teams[id].finance.cash, `${id} cash`);
  { // loading may add the notes of other updates (the twelfth team, Bonnington, the car re-rating, final seasons, Cadillac's engine, Update 16's partner fees and Newey), nothing from the driver market
    const had = new Set(old.inbox.map((m) => m.id)), known = /^(Bonnington will join you|The FIA will accept a twelfth team|Cars re-rated|Final seasons$|Cadillac will race its own power unit|You are chief executive\.|Partner fees follow the market$|Adrian Newey: what he adds to the car$)/;
    assert.deepEqual(state.inbox.filter((m) => !had.has(m.id) && !known.test(m.title)).map((m) => m.title), [], 'loading sends no mail about the driver market'); }
  assert.equal((state.people.offers || []).length, 0, 'no approach is made at load');
  const b = P.tieOf(state, 'bearman');
  assert.deepEqual([b.team, b.kind, b.at, b.host], ['ferrari', 'loan', 'away', 'haas']);
  assert.equal(P.tieOf(state, 'palou'), null, 'Palou has no tie');
  // a driver who has changed race teams since 2026 on terms the save does not record gets no tie back
  for (const [id, t] of Object.entries(state.people.ties)) { const d = state.drivers[id]; assert.ok(d && d.role !== 'retired' && state.teams[t.team], `${id}: tie to a live team`); }
  assert.equal(strip(load()), strip(state), 'loading twice gives the same career');
  assert.equal(strip(clone(state)), strip(state), 'save and load is stable');
  assert.equal(strip(clone(clone(state))), strip(state), 'a second load changes nothing');
  check(state, 'save');
  // Ferrari signed Palou in this career and the seat is taken (to 2028), so nothing happens now; their claim on Bearman stands
  assert.deepEqual(state.teams.ferrari.drivers.slice().sort(), ['leclerc', 'palou']);
  const c = P.claimOn(state, 'bearman'); assert.equal(c.team, 'ferrari'); assert.equal(c.signed, false);
  let extra = '';
  if (midWeekend) {
    const w = G.weekend(state); assert.ok(w && w.sessions.some((x) => x.status !== 'done'), 'the weekend in the save is open');
    assert.equal(P.callUpInfo(state, 'bearman', 'ferrari', 'now').ok, false, 'no call-up at once during a weekend');
    const seats0 = where(state);
    for (const x of w.sessions) if (x.status !== 'done') G.simSession(state, x.id, { engine: 'fast' });
    G.finishWeekend(state); assert.equal(where(state), seats0, 'the open weekend is raced with the line-ups of the save');
    for (let n = 1, g = 0; n < 4; g++) { assert.ok(g < 200, 'stuck'); const r = G.advance(state, { maxDays: 7 }); for (const m of state.inbox) m.read = true; if (r.stop === 'weekend') { const ww = G.weekend(state); for (const x of ww.sessions) if (x.status !== 'done') G.simSession(state, x.id, { engine: 'fast' }); G.finishWeekend(state); n++; } }
    check(state, 'save played on'); assert.equal(where(state), seats0, 'three more rounds, long before the market opens: no seat moves');
    extra = `; the open weekend and three more rounds are raced with the same line-ups (to ${state.date})`;
  }
  ok(`${label} loads with ${Object.keys(state.people.ties).length} ties, nobody moves, a second load changes nothing, and it round-trips${extra}`);
}

// ---------- B. the fee, the terms, the driver's answer ----------
{
  const state = fresh('ferrari'), d = state.drivers.bearman;
  const fee = P.callUpFee(state, d, 'ferrari', 'next');
  assert.equal(fee, 3.8e6, `Bearman for 2027 costs ${M(fee)}`);
  assert.ok(fee <= 0.5 * P.buyoutFor(state, 'bearman'), 'never more than half his release fee');
  assert.ok(P.callUpFee(state, d, 'ferrari', 'now') > fee, 'taking him at once costs more: more salary is still owed');
  for (const id of ['lawson', 'lindblad']) assert.equal(P.callUpFee(state, state.drivers[id], 'redbull', 'next'), 0, 'no fee inside the Red Bull family');
  { const s2 = clone(state); s2.drivers.bearman.contract.end = s2.season; assert.equal(P.callUpFee(s2, s2.drivers.bearman, 'ferrari', 'next'), 0, 'no fee when his contract ends with the season'); }
  const terms = P.callUpTerms(state, d, 'ferrari', 'next');
  assert.ok(terms.salary >= d.contract.salary && terms.end >= 2027 && terms.seat === 'race');
  // he says yes, unless the tied team is clearly a worse place and pays no better
  assert.equal(P.callUpWilling(state, d, 'ferrari', terms.salary), true);
  const s3 = fresh('haas');
  s3.people.ties.leclerc = { team: 'haas', kind: 'loan', since: 2016 }; P.syncTies(s3, { first: true });
  assert.ok(P.teamAppeal(s3, 'haas') <= P.teamAppeal(s3, 'ferrari') - 10);
  const market = play(s3, marketDay), info = P.callUpInfo(market, 'leclerc');
  assert.equal(info.terms.salary, market.drivers.leclerc.contract.salary, 'the going rate at Haas is no more than he earns');
  assert.equal(info.ok, false); assert.match(info.reason, /^Leclerc will not leave a quicker car for the same money\.$/);
  assert.equal(P.callUp(market, 'leclerc', { start: 'next' }).ok, false);
  assert.equal(P.callUpWilling(market, market.drivers.leclerc, 'haas', market.drivers.leclerc.contract.salary * 1.2), true, 'clearly better pay changes his mind');
  ok(`call-up fee: ${M(fee)} for Bearman in 2026, nothing in the Red Bull family or at the end of a contract; a driver refuses a clearly worse seat`);
}

// ---------- B. the player calls a driver up for next season ----------
let ferrariMarket = null;
{
  const early = fresh('ferrari');
  const e = P.callUpInfo(early, 'bearman');
  assert.equal(e.ok, false); assert.deepEqual(e.starts, []); assert.match(e.reason, /^Next year's deals open after round \d+\. Before that a call-up needs an empty race seat\.$/);
  const state = atMarket('ferrari'); ferrariMarket = G.serialize(state);
  const info = P.callUpInfo(state, 'bearman');
  assert.equal(info.ok, true, info.reason); assert.equal(info.start, 'next'); assert.deepEqual(info.starts, ['next']); assert.equal(info.right, 'tie');
  assert.equal(info.fee, P.callUpFee(state, state.drivers.bearman, 'ferrari', 'next')); assert.equal(info.first, 2027);
  assert.deepEqual(info.options.map((o) => o.id).sort(), ['hamilton', 'leclerc']);
  // talks with a tied driver carry the right: the fee is the call-up fee, not the release fee
  const talks = P.openDriverTalks(state, 'bearman', { seat: 'race' });
  assert.ok(talks.ok && talks.right === 'tie' && talks.fee === info.fee && talks.fee < P.buyoutFor(state, 'bearman'));
  {
    // an extension Haas agree with him does not put him out of reach, it makes him dearer
    const s2 = clone(state), b = s2.drivers.bearman;
    b.next = { team: 'haas', seat: 'race', salary: b.contract.salary, end: 2029, status: 0 };
    const i2 = P.callUpInfo(s2, 'bearman');
    assert.equal(i2.ok, true, i2.reason); assert.ok(i2.fee > info.fee && i2.fee <= 0.5 * P.buyoutFor(s2, 'bearman'), `extended: ${M(i2.fee)}`);
    assert.equal(P.claimOn(s2, 'bearman').signed, false); assert.equal(P.claimOn(s2, 'bearman').fee, i2.fee);
    const r2 = P.callUp(s2, 'bearman', { start: 'next', replaces: 'hamilton', then: 'release' });
    assert.equal(r2.ok, true, r2.reason); assert.equal(b.next.team, 'ferrari'); assert.equal(s2.people.mkt.moves, 1);
    check(s2, 'called up over an extension');
    // signed for a third team he is gone
    const s3 = clone(state); s3.drivers.bearman.next = { team: 'williams', seat: 'race', salary: 5e6, end: 2029, status: 0 };
    assert.equal(P.callUpInfo(s3, 'bearman').ok, false); assert.match(P.callUpInfo(s3, 'bearman').reason, /^Has signed for Williams for 2027\.$/);
  }
  const was = { me: cash(state, 'ferrari'), haas: cash(state, 'haas'), inbox: state.inbox.length };
  const r = P.callUp(state, 'bearman', { start: 'next', replaces: 'hamilton', then: 'release' });
  assert.equal(r.ok, true, r.reason);
  const nx = state.drivers.bearman.next;
  assert.deepEqual([nx.team, nx.seat, nx.callup, nx.replaces, nx.then], ['ferrari', 'race', true, 'hamilton', 'release']);
  assert.equal(cash(state, 'ferrari'), was.me - info.fee); assert.equal(cash(state, 'haas'), was.haas + info.fee);
  assert.equal(state.people.mkt.moves, 1, 'counted as a move by a driver under contract');
  assert.equal(state.drivers.bearman.team, 'haas', 'he sees the season out at Haas');
  assert.equal(P.callUpInfo(state, 'bearman').ok, false);
  assert.equal(P.claimOn(state, 'bearman').signed, true);
  check(state, 'called up for next season');
  play(state, season(2027), { each: (s) => check(s, `to 2027 ${s.date}`) });
  assert.ok(state.teams.ferrari.drivers.includes('bearman') && !state.teams.ferrari.drivers.includes('hamilton'), `Ferrari 2027: ${state.teams.ferrari.drivers}`);
  assert.equal(state.drivers.bearman.contract.end, nx.end);
  assert.ok(state.teams.haas.drivers.every(Boolean) && !state.teams.haas.drivers.includes('bearman'), 'Haas filled the seat from the market');
  const t = P.tieOf(state, 'bearman'); assert.equal(t.at, 'home'); assert.equal(t.race, true);
  for (const m of state.inbox.slice(was.inbox)) { copyOK(m.title, 'inbox'); copyOK(m.body || '', 'inbox'); }
  ok(`the player at Ferrari calls up Bearman for 2027: ${M(info.fee)} to Haas, Hamilton makes way, Haas fill the seat`);
}

// ---------- B. mid-season: only into a real vacancy ----------
{
  const state = play(fresh('ferrari'), quietDay);
  assert.equal(P.marketOpen(state), false);
  assert.equal(P.vacancy(state, 'ferrari'), -1); assert.equal(P.callUpInfo(state, 'bearman').ok, false, 'no vacancy, no call-up before the market opens');
  const rel = P.releaseDriver(state, 'hamilton'); assert.equal(rel.ok, true, rel.reason);
  // the stand-in rules put somebody in the car at once: the reserve steps up. A seat that is only covered is still a vacancy
  const vac = P.vacancy(state, 'ferrari'), cover = state.teams.ferrari.drivers[vac];
  assert.ok(vac >= 0 && cover === rel.replacement && state.drivers[cover].contract.cover === state.season, 'a covered seat counts as a vacancy');
  assert.equal(state.teams.ferrari.reserve, null);
  const info = P.callUpInfo(state, 'bearman', 'ferrari', { start: 'now' });
  assert.equal(info.ok, true, info.reason); assert.equal(info.start, 'now'); assert.ok(info.starts.includes('now'));
  assert.equal(info.fee, P.callUpFee(state, state.drivers.bearman, 'ferrari', 'now'));
  const was = { me: cash(state, 'ferrari'), haas: cash(state, 'haas') };
  const r = P.callUp(state, 'bearman', { start: 'now' });
  assert.equal(r.ok, true, r.reason);
  assert.equal(state.teams.ferrari.drivers[vac], 'bearman'); assert.equal(state.drivers.bearman.team, 'ferrari');
  assert.equal(state.teams.ferrari.reserve, cover, 'the reserve who covered the seat goes back to his role'); assert.equal(state.drivers[cover].contract.cover, undefined);
  assert.equal(P.vacancy(state, 'ferrari'), -1);
  assert.equal(cash(state, 'ferrari'), was.me - info.fee); assert.equal(cash(state, 'haas'), was.haas + info.fee);
  assert.ok(state.teams.haas.drivers.every(Boolean), 'Haas have two drivers the same day');
  check(state, 'called up at once');
  // and during a race weekend nothing moves
  const live = play(fresh('ferrari'), () => false, { weekend: true });
  { const w = G.weekend(live); G.simSession(live, w.sessions[0].id, { engine: 'fast' }); }
  assert.equal(P.releaseDriver(live, 'hamilton').ok, false, 'no line-up change during a weekend');
  live.teams.ferrari.drivers[live.teams.ferrari.drivers.indexOf('hamilton')] = null;       // even with a seat empty (it cannot be: nobody can leave now)
  const li = P.callUpInfo(live, 'bearman'); assert.equal(li.ok, false); assert.match(li.reason, /wait until the race weekend is over/);
  ok(`mid-season the player needs a vacancy: Bearman takes Hamilton's seat today for ${M(info.fee)}, never during a weekend`);
}

// ---------- B. Red Bull and Racing Bulls ----------
{
  const state = atMarket('redbull'), snap = G.serialize(state);
  const up = state.teams.racingbulls.drivers.map((id) => state.drivers[id]).sort((a, b) => b.rating.overall - a.rating.overall)[0];
  const info = P.callUpInfo(state, up.id);
  assert.equal(info.ok, true, info.reason); assert.equal(info.right, 'sister'); assert.equal(info.fee, 0); assert.deepEqual(info.starts, ['next', 'swap']);
  // next season, and the driver who makes way takes the seat at the sister team
  const down = state.teams.redbull.drivers.find((id) => id !== 'verstappen');
  let r = P.callUp(state, up.id, { start: 'next', replaces: down, then: 'sister' }); assert.equal(r.ok, true, r.reason);
  assert.equal(state.drivers[up.id].next.team, 'redbull'); assert.equal(state.drivers[down].next.team, 'racingbulls'); assert.equal(state.drivers[down].next.seat, 'race');
  play(state, season(2027), { each: (s) => check(s, `red bull ${s.date}`) });
  assert.ok(state.teams.redbull.drivers.includes(up.id) && state.teams.racingbulls.drivers.includes(down), `2027: Red Bull ${state.teams.redbull.drivers}, Racing Bulls ${state.teams.racingbulls.drivers}`);
  // the swap, today, once a season
  const s2 = G.deserialize(snap), sw = P.callUpInfo(s2, up.id, 'redbull', { start: 'swap' });
  assert.equal(sw.ok, true, sw.reason); assert.equal(sw.start, 'swap'); assert.equal(sw.fee, 0); assert.equal(sw.terms.end, s2.drivers[up.id].contract.end);
  const before = { up: { ...s2.drivers[up.id].contract }, down: { ...s2.drivers[down].contract }, me: cash(s2, 'redbull') };
  r = P.callUp(s2, up.id, { start: 'swap', replaces: down }); assert.equal(r.ok, true, r.reason);
  assert.ok(s2.teams.redbull.drivers.includes(up.id) && s2.teams.racingbulls.drivers.includes(down));
  assert.deepEqual([s2.drivers[up.id].contract.salary, s2.drivers[up.id].contract.end, s2.drivers[up.id].contract.team], [before.up.salary, before.up.end, 'redbull'], 'each keeps his own contract');
  assert.deepEqual([s2.drivers[down].contract.salary, s2.drivers[down].contract.end, s2.drivers[down].contract.team], [before.down.salary, before.down.end, 'racingbulls']);
  assert.equal(cash(s2, 'redbull'), before.me, 'no fee inside the group');
  assert.equal(s2.people.mkt.swap, true);
  const again = P.swapSister(s2, down, up.id); assert.equal(again.ok, false); assert.match(again.reason, /already swapped drivers this season/);
  assert.ok(!P.callUpInfo(s2, down, 'redbull').starts.includes('swap'), 'one swap a season');
  check(s2, 'swapped');
  // a rival Red Bull swaps at most once a season, and only from the day the market opens
  const ai = fresh('williams'); let swaps = 0, last = 0;
  play(ai, season(2028), { people: true, each: (s) => { const y = s.people.mkt && s.people.mkt.swap === true ? s.people.mkt.y : 0; if (y && y !== last) { swaps++; last = y; assert.ok(P.marketOpen(s) || s.phase !== 'season', 'never before the market opens'); } } });
  assert.ok(swaps <= 2, 'at most one swap a season');
  ok(`Red Bull: ${up.last} up for 2027 with ${state.drivers[down].last} to Racing Bulls, or swapped today, once a season; rival swaps in two seasons: ${swaps}`);
}

// ---------- B. the Bearman case ----------
{
  // The user's career: the player signs Hamilton away from Ferrari for 2027 and Ferrari have a seat to fill.
  // Before Update 13 they took Palou (a free agent). They now call up their own driver from Haas.
  for (const [seed, ext] of [[26, false], [7, false], [26, true]]) {
    const state = fresh('astonmartin', seed), h = state.drivers.hamilton;
    h.next = { team: 'astonmartin', seat: 'race', salary: h.contract.salary, end: 2029, status: 1, replaces: 'stroll', then: 'release' };
    // third run: Haas have already extended him, which does not stop Ferrari
    if (ext) { const b = state.drivers.bearman; b.next = { team: 'haas', seat: 'race', salary: b.contract.salary, end: 2029, status: 0 }; }
    let seen = null, most = 0;
    play(state, season(2027), { each: (s) => {
      const d = s.drivers.bearman; if (!seen && d.next && d.next.team === 'ferrari') seen = { date: s.date, callup: d.next.callup, end: d.next.end, from: d.team };
      most = Math.max(most, (s.people.mkt && s.people.mkt.moves) || 0); check(s, `bearman ${seed} ${s.date}`);
    } });
    assert.ok(seen, `seed ${seed}: Ferrari signed Bearman for 2027`);
    assert.equal(seen.callup, true); assert.equal(seen.from, 'haas');
    assert.deepEqual(state.teams.ferrari.drivers.slice().sort(), ['bearman', 'leclerc'], `seed ${seed}: Ferrari 2027`);
    assert.notEqual(state.drivers.palou.team, 'ferrari');
    assert.ok(state.teams.haas.drivers.every(Boolean) && !state.teams.haas.drivers.includes('bearman'));
    assert.ok(most <= P.MAX_CONTRACT_MOVES, `never more than ${P.MAX_CONTRACT_MOVES} moves by drivers under contract in a winter (${most})`);
  }
  {
    // Left alone (every team run by the game). Before Update 14 Hamilton retired after 2027 in this career and Ferrari called
    // Bearman up. He now races on (no retirement before the 2032 season is over), so Ferrari keep both drivers and Bearman, whose
    // Haas contract ends in 2027, keeps a race seat.
    unregisterTeam();
    const state = G.newGame({ manager: { name: 'Team Principal', cc: 'gb', background: 'racer' }, teamId: 'mercedes', seed: 122 });
    play(state, season(2028), { people: true });
    assert.deepEqual(state.teams.ferrari.drivers.slice().sort(), ['hamilton', 'leclerc'], `Ferrari 2028: ${state.teams.ferrari.drivers}`);
    assert.ok(!state.drivers.hamilton.retiring && state.drivers.hamilton.role === 'race');
    assert.equal(state.drivers.bearman.role, 'race', `Bearman in 2028: ${state.drivers.bearman.role} ${state.drivers.bearman.team}`);
    assert.ok(state.teams.redbull.drivers.includes('hadjar'), `Red Bull 2028: ${state.teams.redbull.drivers}`);
    check(state, 'left alone to 2028');
  }
  ok('Ferrari with an open seat call up Bearman from Haas, not Palou (constructed from the user\'s case, two seeds, once with Bearman already extended at Haas); in a career left alone to 2028 Hamilton races on at Ferrari and Bearman keeps a race seat');
}

// ---------- A. how a tie ends ----------
{
  const state = fresh('ferrari'), ties = state.people.ties;
  // until
  { const s = clone(state); s.people.ties.bearman.until = s.season - 1; assert.equal(P.tieOf(s, 'bearman'), null); assert.equal(P.callRight(s, s.drivers.bearman, 'ferrari'), null); P.syncTies(s); assert.equal(s.people.ties.bearman, undefined); }
  // a young driver who extends where he is placed stays tied; at 25 a new contract elsewhere ends it
  { const s = clone(state), d = s.drivers.bearman;
    d.contract.end = 2030; P.syncTies(s); assert.ok(P.tieOf(s, 'bearman'), 'at 21 he stays Ferrari\'s driver'); assert.equal(P.tieOf(s, 'bearman').hostEnd, 2030);
    d.born = '2000-05-08'; d.contract.end = 2031; const mail = s.inbox.length; P.syncTies(s);
    assert.equal(P.tieOf(s, 'bearman'), null, `at ${P.TIE_END_AGE} a new contract elsewhere ends the tie`);
    const m = s.inbox[s.inbox.length - 1]; assert.ok(s.inbox.length === mail + 1 && /^Your claim on Oliver Bearman has ended$/.test(m.title), 'the player is told'); copyOK(m.body, 'tie end'); }
  // the tied team lets him go
  { const s = clone(state), id = s.teams.ferrari.academy[0]; assert.ok(id && P.tieOf(s, id));
    const r = P.releaseDriver(s, id); assert.equal(r.ok, true, r.reason); P.syncTies(s); assert.equal(P.tieOf(s, id), null, 'released from the academy: no tie'); }
  // placed elsewhere without a fee he stays tied; when a release fee is paid to the tied team the tie is sold with him
  { const pick = (s) => Object.keys(s.people.ties).map((id) => s.drivers[id]).find((d) => d.sl && d.role === 'reserve' && d.team !== 'ferrari' && P.tieOf(s, d.id).team === d.team && P.tieOf(s, d.id).kind !== 'maker');
    const d0 = pick(state); assert.ok(d0, 'a rival reserve with a tie to his own team');
    const dest = Object.keys(state.teams).find((id) => id !== 'ferrari' && !P.family(id, d0.team)), out = state.teams[dest].drivers[1];
    const move = (s) => P.place(s, s.drivers[d0.id], { team: dest, seat: 'race', salary: 1e6, end: s.season + 1, status: 0 }, out, 'release');
    const a = clone(state); move(a); P.syncTies(a);
    assert.deepEqual([P.tieOf(a, d0.id).team, P.tieOf(a, d0.id).at, P.tieOf(a, d0.id).host], [d0.team, 'away', dest], 'placed: he keeps his tie');
    const b = clone(state); P.sellTie(b, d0.id, d0.team); assert.equal(b.people.ties[d0.id].sold, true); move(b); P.syncTies(b);
    assert.equal(P.tieOf(b, d0.id), null, 'sold: the tie ends the day he leaves');
    const c = clone(state); P.sellTie(c, d0.id, d0.team); P.syncTies(c); assert.equal(c.people.ties[d0.id].sold, undefined, 'a sale that falls through leaves the tie as it was'); check(a, 'placed'); }
  // a graduate who leaves his race seat for a team outside the family has left
  { const s = clone(state), d = s.drivers.antonelli; assert.equal(P.tieOf(s, 'antonelli').race, true);
    P.place(s, d, { team: 'williams', seat: 'race', salary: d.contract.salary, end: s.season + 1, status: 0 }, s.teams.williams.drivers[1], 'release'); P.syncTies(s);
    assert.equal(P.tieOf(s, 'antonelli'), null); }
  // a junior signed to an academy during the game gains a tie
  { const s = clone(state), free = Object.values(s.drivers).find((d) => P.juniorDeal(s, d.id).ok && !P.tieOf(s, d.id));
    if (free) { const r = P.signJunior(s, free.id); assert.equal(r.ok, true, r.reason); P.syncTies(s); const t = P.tieOf(s, free.id); assert.deepEqual([t.team, t.kind, t.since], ['ferrari', 'academy', s.season]); }
    else assert.fail('no junior the player could sign'); }
  assert.ok(Object.keys(ties).length > 0);
  ok('a tie ends with until, when the tied team releases or sells him, when he leaves its race seat, or at 25 with a new contract elsewhere; a new academy signing gains one');
}

// ---------- C. an approach for one of the player's drivers ----------
{
  // In 2026 no driver under contract is at the standard of a bigger team with a seat: the case is set up (Hamilton retires, Sainz
  // has grown) and the offer is the one the rival's own market step makes.
  const state = atMarket('williams'), d = state.drivers.sainz;
  state.drivers.hamilton.retiring = true;
  // before the last third of the season a team only moves for a driver two points above its standard (aiAct, renewOnly); Ferrari's
  // standard follows its results, so the lift is what that takes, and at least the four points it was when the test was written
  const lift = Math.max(4, Math.ceil(std(state, 'ferrari') + 2 - d.rating.overall));
  for (const k of Object.keys(d.rating)) d.rating[k] = Math.min(99, d.rating[k] + lift);
  assert.ok(lift <= 6 && d.rating.overall >= std(state, 'ferrari') + 2 && d.morale >= 40 && d.contract.end > state.season);
  const mail = state.inbox.length;
  for (let i = 0; i < 20 && !P.offers(state).length; i++) P.aiMarketStep(state);
  const o = P.offerInfo(state, 'sainz');
  assert.ok(o, 'a bigger team with a seat to fill made an offer');
  assert.equal(d.next || null, null, 'he does not leave without the player\'s answer');
  const clause = P.buyoutFor(state, 'sainz');
  assert.equal(o.clause, clause); assert.ok(o.fee < clause && o.fee >= 0.7 * clause && o.fee <= 0.8 * clause, `the offer is ${M(o.fee)} against a release fee of ${M(clause)}`);
  assert.equal(o.match, Math.max(o.salary, Math.round(d.contract.salary * 1.1 / 50e3) * 50e3)); assert.equal(o.daysLeft, P.OFFER_DAYS);
  const note = state.inbox.slice(mail).find((m) => /want Carlos Sainz/.test(m.title)); assert.ok(note && note.decision !== false, 'the offer is in the inbox'); copyOK(note.title + note.body, 'offer');
  const snap = G.serialize(state), buyer = o.team;
  // accept
  { const s = G.deserialize(snap), was = { me: cash(s, 'williams'), them: cash(s, buyer) };
    const r = P.answerOffer(s, 'sainz', 'accept'); assert.equal(r.ok, true, r.reason);
    assert.equal(cash(s, 'williams'), was.me + o.fee); assert.equal(cash(s, buyer), was.them - o.fee);
    assert.deepEqual([s.drivers.sainz.next.team, s.drivers.sainz.next.seat, s.drivers.sainz.next.salary], [buyer, 'race', o.salary]); assert.equal(P.offers(s).length, 0);
    assert.equal(s.drivers.sainz.team, 'williams', 'he sees the season out');
    play(s, season(2027), { people: true, each: (x) => check(x, `sold ${x.date}`) });
    assert.ok(s.teams[buyer].drivers.includes('sainz') && s.teams.williams.drivers.every(Boolean) && !s.teams.williams.drivers.includes('sainz'), 'one chain reaction: the seat he leaves is filled by the market'); }
  // refuse
  { const s = G.deserialize(snap), m0 = s.drivers.sainz.morale, c0 = cash(s, 'williams');
    const r = P.answerOffer(s, 'sainz', 'refuse'); assert.equal(r.ok, true);
    assert.equal(s.drivers.sainz.morale, Math.round(m0 - 12), 'he takes it badly'); assert.equal(cash(s, 'williams'), c0); assert.equal(s.drivers.sainz.next || null, null);
    assert.equal(s.people.mkt.no.sainz, true); for (let i = 0; i < 20; i++) P.aiMarketStep(s);
    assert.equal(P.offers(s).length, 0, 'nobody comes back for him this year'); assert.notEqual((s.drivers.sainz.next || {}).team, buyer); }
  // match
  { const s = G.deserialize(snap), m0 = s.drivers.sainz.morale, end = s.drivers.sainz.contract.end;
    const r = P.answerOffer(s, 'sainz', 'match'); assert.equal(r.ok, true);
    assert.equal(s.drivers.sainz.contract.salary, o.match); assert.equal(s.drivers.sainz.contract.end, end); assert.ok(s.drivers.sainz.morale > m0); assert.equal(P.offers(s).length, 0); assert.equal(s.drivers.sainz.next || null, null); }
  // no answer
  { const s = G.deserialize(snap), m0 = s.drivers.sainz.morale;
    play(s, (x) => x.date > o.until && !P.offers(x).length);
    assert.equal(s.drivers.sainz.next || null, null); assert.ok(s.drivers.sainz.morale < m0 + 1, 'silence counts as a refusal');
    const m = s.inbox.find((x) => /withdraw their offer for Carlos Sainz/.test(x.title)); assert.ok(m, 'he is told the offer is gone'); copyOK(m.title + m.body, 'withdrawn'); check(s, 'expired'); }
  // an unsettled driver has his exit clause: the full release fee takes him and the player is paid it
  { const s = G.deserialize(snap); s.people.offers = []; delete s.people.offers; s.drivers.sainz.morale = 30; const c0 = cash(s, 'williams');
    for (let i = 0; i < 20 && !s.drivers.sainz.next; i++) P.aiMarketStep(s);
    assert.equal((s.drivers.sainz.next || {}).team, buyer, 'the release clause is honoured'); assert.equal(cash(s, 'williams'), c0 + clause); }
  ok(`${state.teams[buyer].short || buyer} offer ${M(o.fee)} for the player's Sainz (release fee ${M(clause)}): accept, refuse, match and silence all behave as stated`);
}

// ---------- B. a rival takes one of the player's drivers ----------
{
  const state = play(fresh('haas'), quietDay);
  // no vacancy, nothing happens
  const w0 = where(state); P.aiMovesStep(state); assert.equal(where(state), w0);
  P.retire(state, state.drivers.hamilton);
  assert.ok(P.vacancy(state, 'ferrari') >= 0);
  const snap = G.serialize(state), was = { me: cash(state, 'haas'), mail: state.inbox.length };
  const fee = P.callUpFee(state, state.drivers.bearman, 'ferrari', 'now');
  P.aiMovesStep(state);
  assert.ok(state.teams.ferrari.drivers.includes('bearman'), 'Ferrari use their claim');
  assert.ok(state.teams.haas.drivers.every(Boolean), 'the player is not left with an empty seat');
  assert.equal(cash(state, 'haas'), was.me + fee);
  const m = state.inbox.slice(was.mail).find((x) => /^Ferrari call up Oliver Bearman$/.test(x.title)); assert.ok(m, 'the player is told'); assert.ok(m.body.includes(M(fee))); copyOK(m.body, 'call-up note');
  check(state, 'rival call-up');
  play(state, (s) => (s.round || 0) >= 6, { each: (s) => check(s, `after the call-up ${s.date}`) });
  // close to a race the rival waits, and during a weekend nothing moves
  const near = play(G.deserialize(snap), (s) => !s.weekend && daysToRace(s) < 7 && daysToRace(s) > 0);
  const w1 = where(near); P.aiMovesStep(near); assert.equal(where(near), w1, 'not in the week of a race');
  const live = play(G.deserialize(snap), () => false, { weekend: true });
  { const w = G.weekend(live); G.simSession(live, w.sessions[0].id, { engine: 'fast' }); const w2 = where(live); P.aiMovesStep(live); assert.equal(where(live), w2, 'not during a weekend'); }
  // the Red Bull swap reaches a player at Racing Bulls the same way: a note and two drivers on the day
  const rb = play(fresh('racingbulls'), marketDay), up = rb.teams.racingbulls.drivers[0], down = rb.teams.redbull.drivers.find((id) => id !== 'verstappen'), mail = rb.inbox.length;
  const r = P.swapSister(rb, up, down); assert.equal(r.ok, true, r.reason);
  assert.ok(rb.teams.racingbulls.drivers.includes(down) && rb.teams.racingbulls.drivers.every(Boolean));
  const note = rb.inbox.slice(mail).find((x) => /^Red Bull take /.test(x.title)); assert.ok(note); copyOK(note.title + note.body, 'swap note'); check(rb, 'swap at the player');
  ok(`a rival with an empty seat takes the player's tied driver (${M(fee)} paid, stand-in in the car, a week's notice, never in a weekend)`);
}

// ---------- D. two AI winters stay calm ----------
{
  const state = fresh('audi', 108); const grid = (s) => Object.fromEntries(Object.entries(s.teams).map(([id, t]) => [id, t.drivers.slice()]));
  let prev = grid(state); const changes = [], moves = [];
  for (const y of [2027, 2028]) {
    let most = 0;
    play(state, season(y), { people: true, each: (s) => { most = Math.max(most, (s.people.mkt && s.people.mkt.moves) || 0); check(s, `calm ${s.date}`); } });
    play(state, (s) => (s.round || 0) >= 1, { people: true });
    const now = grid(state); let c = 0; for (const [id, ds] of Object.entries(now)) for (const d of ds) if (!(prev[id] || []).includes(d)) c++;
    changes.push(c); moves.push(most); prev = now;
    assert.ok(most <= P.MAX_CONTRACT_MOVES);
  }
  assert.ok(changes.every((c) => c <= 12), `seat changes ${changes}`);
  for (const m of state.inbox) { copyOK(m.title, 'inbox title'); copyOK(m.body || '', `inbox body of ${m.title}`); }
  ok(`two rival winters: ${changes.join(' and ')} race seats changed, ${moves.join(' and ')} by drivers under contract (the full measurement is dev/fm_people_dept-market.mjs)`);
}

// ---------- E. before the market opens a career plays as it did ----------
if (existsSync(BASE)) {
  const dir = mkdtempSync(path.join(tmpdir(), 'fm-u13-'));
  try {
    cpSync(path.join(ROOT, 'js'), path.join(dir, 'js'), { recursive: true });
    rmSync(path.join(dir, 'js', 'mgr', 'people'), { recursive: true, force: true });
    execFileSync('tar', ['xzf', BASE, '-C', dir]);
    assert.ok(!existsSync(path.join(dir, 'js', 'mgr', 'people', 'ties.js')), 'the base tree has no ties');
    // Update 15 changed who leads the teams in the data (chief executives, Alpine's principal) and gave the principal a small effect,
    // both on purpose. So both trees play with the data as it was before (dev/fm_people_dept-u15-world-base.js, world.js at
    // 1a8f527) and today's people department runs with that effect switched off: everything else must still be identical.
    const now = path.join(dir, 'now'), WORLD = path.join(ROOT, 'dev', 'fm_people_dept-u15-world-base.js');
    assert.ok(existsSync(WORLD), 'dev/fm_people_dept-u15-world-base.js is missing');
    cpSync(path.join(ROOT, 'js'), path.join(now, 'js'), { recursive: true });
    for (const t of [dir, now]) cpSync(WORLD, path.join(t, 'js', 'data', 'world.js'));
    const run = async (tree, teamId, seed) => {
      const u = (f) => pathToFileURL(path.join(tree, 'js', f)).href;
      const g = await import(u('mgr/game.js')), s = await import(u('mgr/services.js')), mods = [await import(u('mgr/car.js')), await import(u('mgr/people.js')), await import(u('mgr/commercial.js'))];
      (await import(u('data/season.js'))).unregisterTeam();
      if (mods[1].LEADERSHIP) { mods[1].LEADERSHIP.k = 0; mods[1].LEADERSHIP.blend = 0; }
      const st = g.newGame({ manager: { name: 'Team Principal', cc: 'gb', background: 'racer' }, teamId, seed });
      // The archived build did not record past programmes. Its opening and closing
      // rosters tell us exactly which affiliations these three careers must record.
      const roster = Object.values(st.drivers).filter(d => d.team && (d.role === 'academy' || d.role === 'reserve'))
        .map(({ id, team, role, acad }) => ({ id, team, role, acad }));
      const all = () => { for (const m of mods) if (typeof m.autoManage === 'function') m.autoManage(st); };
      all(); let since = 0;
      for (let k = 0; k < 3000; k++) {
        if (st.phase === 'season' && s.seasonProgress(st) >= 0.33) break;
        const r = g.advance(st, { maxDays: 7 }); since += r.days || 0; if (since >= 7 || r.stop) { all(); since = 0; }
        if (!r.stop) continue; for (const m of st.inbox) m.read = true;
        if (r.stop === 'weekend') { const w = g.weekend(st); for (const x of w.sessions) if (x.status !== 'done') g.simSession(st, x.id, { engine: 'fast' }); g.finishWeekend(st); }
      }
      const j = JSON.parse(g.serialize(st)); delete j.meta; const o = j.state || j; delete o.meta;
      if (o.people) { delete o.people.ties; delete o.people.mkt; delete o.people.outSeason; delete o.people.v; }
      const programmes = {};
      if (tree === dir) {
        for (const { id, team, role, acad } of roster) {
          const d = o.drivers[id];
          if (d.team !== team || d.role !== role) programmes[id] = [{ team, kind: acad ? 'academy' : role, until: st.season }];
        }
      } else {
        for (const [id, d] of Object.entries(o.drivers)) if (Object.hasOwn(d, 'programmes')) {
          programmes[id] = d.programmes;
          delete d.programmes;
        }
      }
      return { round: st.round, text: JSON.stringify(j), programmes };
    };
    const seen = [];
    for (const [teamId, seed] of [['williams', 5], ['redbull', 115], ['haas', 164]]) {
      const a = await run(dir, teamId, seed), b = await run(now, teamId, seed);
      assert.ok(b.round >= 6, 'a third of the season has been raced');
      assert.deepEqual(b.programmes, a.programmes, `${teamId} seed ${seed}: programme histories match the old roster changes`);
      assert.equal(a.text === b.text, true, `${teamId} seed ${seed}: the career differs from the one before Update 13 before the market has opened`);
      seen.push(`${teamId} ${seed}`);
    }
    ok(`programme histories match roster changes; with ties and leadership isolated, all other career data matches the pre-Update 13 build until the market opens (${seen.join(', ')})`);
  } finally { rmSync(dir, { recursive: true, force: true }); unregisterTeam(); }
} else skip('identity before the market opens (no dev/fm_people_dept-u13-base.tgz)');

// ---------- team12 ----------
{
  for (const manage of [true, false]) {
    const state = fresh('haas', 26); const r = G.foundTeam(state, form(state, manage)); assert.equal(r.ok, true, r.reason);
    const me = state.teamId; assert.equal(me, manage ? T12 : 'haas');
    assert.ok(Array.isArray(P.tiedDrivers(state, T12)), 'the twelfth team has a list of tied drivers (it may be empty)');
    for (const id of Object.keys(state.drivers)) { P.claimOn(state, id); P.tieText(state, id); P.callUpInfo(state, id, T12); P.callRight(state, state.drivers[id], T12); P.tieBonus(state, state.drivers[id], T12); }
    assert.equal(P.vacancy(state, T12), -1); assert.equal(P.sisterOf(T12), null);
    play(state, season(2027), { people: true, each: (s) => check(s, `team12 ${manage} ${s.date}`) });
    assert.equal(Object.keys(state.teams).length, 12); assert.ok(state.teams[T12].drivers.every(Boolean));
    // a junior of the twelfth team's academy is tied to it like any other
    for (const id of state.teams[T12].academy || []) assert.equal(P.tieOf(state, id).team, T12);
  }
  ok('a founded team (managed by the player, or a rival) plays a season and a winter with ties, call-ups and offers');
}

// ---------- copy ----------
{
  const files = ['js/mgr/people/ties.js', 'js/mgr/people/moves.js'];
  for (const f of files) {
    const src = readFileSync(path.join(ROOT, f), 'utf8');
    for (const m of src.matchAll(/(['`])((?:\\.|(?!\1).)*)\1/g)) { const text = m[2]; if (/[A-Za-z]{3,} [A-Za-z]{2,}/.test(text)) assert.ok(!/[\u2014\u2013]|\p{Extended_Pictographic}|[A-Za-z]!(\s|$)/u.test(text), `${f}: ${text}`); }
  }
  ok('copy: no dashes, emojis or exclamation points in the new texts');
}
console.log(`\n${n} checks passed`);
