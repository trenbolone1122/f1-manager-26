// fm_people_dept: CONTRACT.md Update 16 (Adrian Newey's figures and what he adds to the car; the drivers of a twelfth team).
// timeout 1500 node tests/fm_people_dept-u16.mjs
// Read only input, used when it is there (the checks that need it are skipped otherwise and say so):
//   /tmp/cur6.json      the user's career (Aston Martin, 5 June 2028, career id local-fixture, chief executive, Newey team principal)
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

const SAVE = '/tmp/cur6.json', FIX = new URL('../dev/fixtures/', import.meta.url).pathname, NEWEY = 'adrian-newey';
G.setStrict(true);
let n = 0; const ok = (label) => { n++; console.log(`ok ${String(n).padStart(2)}  ${label}`); };
const skip = (label) => console.log(`skip   ${label}`);
const fresh = (teamId = 'haas', seed = 26) => { unregisterTeam(); return G.newGame({ manager: { name: 'Team Principal', cc: 'gb', background: 'racer' }, teamId, seed }); };
const check = (state, where) => { const bad = []; invariants(state, where, (m) => bad.push(m)); assert.deepEqual(bad, [], bad.join('\n')); };
const clone = (state) => G.deserialize(G.serialize(state));
const strip = (state) => { const o = JSON.parse(G.serialize(state)); delete o.meta; if (o.state) delete o.state.meta; return JSON.stringify(o); };
const copyOK = (text, what) => assert.ok(!/[\u2014\u2013!]|\p{Extended_Pictographic}/u.test(text), `${what}: ${text}`);
const auto = (state) => { for (const m of [carMod, C]) if (typeof m.autoManage === 'function') m.autoManage(state); };
function play(state, stopAt, each = null) {
  let since = 0;
  for (let g = 0; g < 9000; g++) {
    if (stopAt(state)) return state;
    const r = G.advance(state, { maxDays: 1 }); since += r.days || 0;
    if (since >= 7 || r.stop) { auto(state); since = 0; }
    if (!r.stop) continue;
    for (const m of state.inbox) m.read = true;
    if (r.stop === 'weekend') { const w = G.weekend(state); for (const x of w.sessions) if (x.status !== 'done') G.simSession(state, x.id, { engine: 'fast' }); G.finishWeekend(state); }
    else if (r.stop === 'seasonEnd') G.endSeason(state);
    else if (r.stop === 'newSeason') { G.startNextSeason(state); if (each) each(state); }
    else if (r.dismissed) { const o = G.jobOffers(state)[0]; assert.ok(o, 'a dismissed manager has an offer'); G.acceptOffer(state, o.id || o.teamId || o); }
  }
  assert.fail('the career did not reach the point the test asked for');
}
const rawState = (file) => { const j = JSON.parse(readFileSync(file, 'utf8')); return j.state || j; };
const load = (file) => { unregisterTeam(); const old = rawState(file); return { old, state: G.deserialize(JSON.stringify(old)) }; };
const KEYS = ['designSpeed', 'aeroGain', 'correlation', 'reliability', 'devGain', 'devRisk', 'setup', 'strategy', 'pitStop', 'driverDev'];
const all = (state, id, opts) => Object.fromEntries(KEYS.map((k) => [k, P.staffEffect(state, id, k, opts)]));
const src = STAFF.find((x) => x.id === NEWEY);
// the spec's targets, against the same team without him
const targets = (e, where) => {
  assert.ok(1 / e.designSpeed <= 0.905, `${where}: design time about 10 percent shorter or better (${(1 / e.designSpeed).toFixed(3)})`);
  assert.ok(e.devGain * e.aeroGain >= 1.08, `${where}: a project finds about 8 percent more or better (${(e.devGain * e.aeroGain).toFixed(3)})`);
  assert.ok(e.devRisk <= 0.8, `${where}: about a fifth fewer failed upgrades (${e.devRisk})`);
  assert.ok(e.reliability >= 1.05, `${where}: reliability work clearly better (${e.reliability})`);
};
// he leaves his post by hand: the test's own "same team without him"
const takeOut = (state, id) => { const p = state.staff[id], t = state.teams[p.team]; for (const k of ['tp', 'td', 'aero', 'sd', 'ceo']) if (t.staff[k] === id) t.staff[k] = null; t.staff.re = t.staff.re.map((x) => (x === id ? null : x)); p.team = null; p.st = 'free'; p.end = null; };

// ---------- 1. the data ----------
{
  assert.deepEqual([src.role, src.rating.leadership, src.rating.commercial, src.rating.politics, src.rating.overall], ['tp', 90, 80, 90, 87], 'team principal: 90, 80, 90, rated 87');
  assert.ok(src.rating.overall >= 86 && src.rating.overall <= 88);
  assert.deepEqual([src.alt.role, src.alt.rating.overall, src.alt.rating.design, src.alt.rating.reliability, src.alt.rating.leadership], ['td', 95, 99, 90, 93], 'technical director: still 95');
  assert.deepEqual(src.gift, { designSpeed: 1.1, devGain: 1.07, devRisk: 0.8, reliability: 1.06 }); assert.equal(src.holds, true);
  assert.deepEqual(STAFF.filter((x) => x.gift || x.holds).map((x) => x.id), [NEWEY], 'nobody else in the data has a gift or keeps his ratings');
  assert.deepEqual(P.GIFT_KEYS, ['designSpeed', 'devGain', 'devRisk', 'reliability']); assert.equal(P.GIFT.on, true);
  ok('the data: Newey is rated 87 as team principal (leadership 90, commercial 80, politics 90) and 95 as technical director; his gift is design speed x1.10, gain x1.07, failures x0.80, reliability x1.06; nobody else has one');
}

// ---------- 2. a new career: he is the technical lead at Aston Martin, and the effect is his alone ----------
{
  const state = fresh('ferrari', 5), nw = state.staff[NEWEY];
  assert.equal(state.people.v, 9); assert.deepEqual([nw.team, nw.role, nw.st, nw.rating.overall, nw.rating.leadership], ['astonmartin', 'tp', 'active', 87, 90]);
  const lead = P.techLead(state, 'astonmartin');
  assert.deepEqual(lead, { id: NEWEY, name: 'Adrian Newey', post: 'tp', title: 'Team Principal and Managing Technical Partner', gift: { ...src.gift } });
  const e = P.techLeadEffect(state, 'astonmartin'); assert.equal(e.gift, true); assert.equal(e.post, 'tp'); targets(e, 'Aston Martin, new career');
  assert.equal(P.staffEffect(state, 'astonmartin', 'devGain'), 1.07); assert.equal(P.staffEffect(state, 'astonmartin', 'devRisk'), 0.8);
  for (const id of S.teamIds(state)) {
    const l = P.techLead(state, id), x = P.techLeadEffect(state, id);
    assert.ok(l && x && l.id === x.id, `${id} has a technical lead`);
    if (id === 'astonmartin') continue;
    assert.equal(l.gift, null); assert.equal(x.gift, false); assert.equal(l.post, 'td', `${id}: the technical director leads the office`); assert.equal(l.id, state.teams[id].staff.td);
    assert.equal(P.staffEffect(state, id, 'devGain'), 1, `${id}: gain is exactly 1`); assert.equal(P.staffEffect(state, id, 'devRisk'), 1, `${id}: risk is exactly 1`);
    assert.equal(x.devGain, 1); assert.equal(x.devRisk, 1);
    // without: exactly the team with a deputy in his chair
    const gone = clone(state); takeOut(gone, l.id); assert.deepEqual(all(state, id, { without: l.id }), all(gone, id), `${id}: without is the team with him gone`);
  }
  // without him Aston Martin is an ordinary team: no leadership term, no technical head, no gift
  const gone = clone(state); takeOut(gone, NEWEY);
  assert.deepEqual(all(state, 'astonmartin', { without: NEWEY }), all(gone, 'astonmartin')); assert.equal(P.staffEffect(gone, 'astonmartin', 'devGain'), 1); assert.equal(P.staffEffect(gone, 'astonmartin', 'devRisk'), 1);
  assert.equal(P.techLead(gone, 'astonmartin').id, gone.teams.astonmartin.staff.td, 'the technical director leads again');
  assert.deepEqual(all(state, 'astonmartin', { without: 'nobody' }), all(state, 'astonmartin')); assert.deepEqual(all(state, 'astonmartin', {}), all(state, 'astonmartin'));
  // the switch: the build before the gift
  P.GIFT.on = false;
  try { for (const id of S.teamIds(state)) { assert.equal(P.staffEffect(state, id, 'devGain'), 1); assert.equal(P.staffEffect(state, id, 'devRisk'), 1); } assert.equal(P.techLead(state, 'astonmartin').gift, null); } finally { P.GIFT.on = true; }
  const off = (() => { P.GIFT.on = false; try { return all(state, 'astonmartin'); } finally { P.GIFT.on = true; } })(), on = all(state, 'astonmartin');
  assert.ok(Math.abs(on.designSpeed - off.designSpeed * 1.1) < 0.0011 && Math.abs(on.reliability - off.reliability * 1.06) < 0.0011, 'the gift multiplies design speed and reliability');
  for (const k of ['aeroGain', 'correlation', 'setup', 'strategy', 'pitStop', 'driverDev']) assert.equal(on[k], off[k], `${k}: the gift does not touch it`);
  ok(`a new career: Newey leads Aston Martin's technical office as team principal; against the team without him design time x${(1 / e.designSpeed).toFixed(2)}, gain per project x${(e.devGain * e.aeroGain).toFixed(3)}, failed upgrades x${e.devRisk}, reliability work x${e.reliability}; gain and risk are exactly 1 at the ${S.teamIds(state).length - 1} other teams; "without" equals the team with the person really gone`);
}

// ---------- 3. it follows him ----------
{
  // the player's Williams asks him back as technical director once he has left Aston Martin
  const state = fresh('williams', 11), nw = state.staff[NEWEY];
  takeOut(state, NEWEY); nw.st = 'retired'; nw.retired = state.season;
  for (const id of S.teamIds(state)) { assert.equal(P.staffEffect(state, id, 'devGain'), 1, `${id}: he works nowhere, nobody has the gift`); assert.equal(P.staffEffect(state, id, 'devRisk'), 1); assert.ok(!P.techLeadEffect(state, id).gift); }
  const r = P.staffComeback(state, NEWEY, { years: 2, as: 'td' }); assert.ok(r.ok, r.reason);
  assert.deepEqual([nw.team, nw.role, nw.st, nw.rating.overall], ['williams', 'td', 'active', 95]); assert.equal(state.teams.williams.staff.td, NEWEY);
  const lead = P.techLead(state, 'williams'); assert.deepEqual([lead.id, lead.post, lead.title], [NEWEY, 'td', 'Managing Technical Partner']); assert.deepEqual(lead.gift, src.gift);
  const e = P.techLeadEffect(state, 'williams'); assert.equal(e.gift, true); targets(e, 'Williams, technical director');
  assert.equal(P.staffEffect(state, 'williams', 'devGain'), 1.07); assert.equal(P.staffEffect(state, 'williams', 'devRisk'), 0.8);
  assert.equal(P.staffEffect(state, 'astonmartin', 'devGain'), 1, 'Aston Martin has lost it'); assert.equal(P.techLead(state, 'astonmartin').gift, null);
  // as team principal of the player's team (chief executive only), with the team's own technical director
  const s2 = fresh('haas', 4), q = s2.staff[NEWEY]; takeOut(s2, NEWEY); q.st = 'retired'; q.retired = s2.season;
  const r2 = P.staffComeback(s2, NEWEY, { years: 1, as: 'tp' }); assert.ok(r2.ok, r2.reason); assert.equal(s2.teams.haas.staff.tp, NEWEY); assert.equal(q.rating.overall, 87);
  const l2 = P.techLead(s2, 'haas'), e2 = P.techLeadEffect(s2, 'haas'); assert.deepEqual([l2.id, l2.post], [NEWEY, 'tp']); assert.equal(e2.gift, true); targets(e2, 'Haas, team principal');
  // released: gone at once
  const rel = P.releaseStaff(s2, NEWEY); assert.ok(rel.ok, rel.reason); assert.equal(P.staffEffect(s2, 'haas', 'devGain'), 1); assert.equal(P.staffEffect(s2, 'haas', 'devRisk'), 1); assert.equal(P.techLead(s2, 'haas').post, 'td');
  ok(`it follows him: retired, no team has it; back as Williams technical director (95) design time x${(1 / e.designSpeed).toFixed(2)}, gain x${(e.devGain * e.aeroGain).toFixed(3)}, failures x${e.devRisk}, reliability x${e.reliability} against a deputy, and Aston Martin is back to 1; as Haas team principal x${(1 / e2.designSpeed).toFixed(2)}, x${(e2.devGain * e2.aeroGain).toFixed(3)}, x${e2.devRisk}, x${e2.reliability}; released, it is gone the same day`);
}

// ---------- 4. age takes nothing from him ----------
{
  const state = fresh('ferrari', 5), seen = [], others = new Map(Object.values(state.staff).filter((p) => p.st === 'active' && P.age(state, p) >= 60 && p.id !== NEWEY).map((p) => [p.id, p.rating.overall]));
  play(state, (s) => s.season === 2028 && s.phase !== 'offseason', (s) => { const p = s.staff[NEWEY]; seen.push([s.season, p.st, p.team, p.rating.overall, p.rating.leadership]); });
  const still = seen.filter((x) => x[1] === 'active');
  assert.ok(still.length >= 1, `he is still working after a winter (${JSON.stringify(seen)})`);
  for (const x of still) assert.deepEqual(x.slice(3), [87, 90], `${x[0]}: his ratings are what they were`);
  const aged = [...others].filter(([id, v]) => state.staff[id] && state.staff[id].rating.overall < v).length;
  assert.ok(aged >= 1, 'others of 60 and over have lost something in two winters');
  if (state.staff[NEWEY].team === 'astonmartin') targets(P.techLeadEffect(state, 'astonmartin'), 'Aston Martin, 2028');
  check(state, 'two winters');
  ok(`two winters on (${seen.map((x) => `${x[0]} ${x[1]}${x[2] ? ` at ${x[2]}` : ''} ${x[3]}`).join(', ')}): his ratings have not moved, while ${aged} of ${others.size} others aged 60 and over have lost something`);
}

// ---------- 5. the load step ----------
{
  const lines = [];
  for (const file of ['midseason', 'twelve-rival-midseason', 'new-team', 'fm_commercial_dept-u10-alpine-2027', 'twelve-player-midseason']) {
    const path = `${FIX}${file}.json`; if (!existsSync(path)) { skip(`no fixture ${file}`); continue; }
    const { old, state } = load(path), a = old.staff[NEWEY], b = state.staff[NEWEY];
    assert.ok(old.people.v < 9); assert.equal(state.people.v, 9);
    for (const k of Object.keys(a.rating)) assert.ok(b.rating[k] >= a.rating[k], `${file}: ${k} only rises`);
    assert.deepEqual([b.rating.leadership, b.rating.commercial, b.rating.politics, b.rating.overall], [90, 80, 90, 87], file);
    assert.deepEqual([b.role, b.st, b.team, b.salary, b.end], [a.role, a.st, a.team == null ? null : a.team, a.salary, a.end == null ? null : a.end], `${file}: post, team, pay and contract as saved`);
    assert.ok(!state.inbox.some((m) => /what he adds/.test(m.title)), `${file}: he does not work for the player, no note`);
    const one = G.serialize(state); assert.equal(G.serialize(G.deserialize(one)), one, `${file}: a second load is a no-op`);
    assert.equal(strip(load(path).state), strip(state), `${file}: the same file loads the same way`);
    lines.push(`${file} ${a.rating.overall} to ${b.rating.overall}`);
  }
  // only up, on a save of the build before (version 8) made from a new career
  const mk = (fn) => { const s = fresh('ferrari', 5); const o = JSON.parse(G.serialize(s)), st = o.state || o; st.people.v = 8; fn(st.staff[NEWEY], st); unregisterTeam(); return { before: st, state: G.deserialize(JSON.stringify(st)) }; };
  { const { state } = mk((p) => { p.rating = { overall: 74.9, leadership: 79, commercial: 69.2, politics: 73 }; }); assert.deepEqual(state.staff[NEWEY].rating, { overall: 87, leadership: 90, commercial: 80, politics: 90 }); }
  { const { state } = mk((p) => { p.rating = { overall: 80, leadership: 95, commercial: 60, politics: 99 }; }); assert.deepEqual(state.staff[NEWEY].rating, { overall: Math.round((0.45 * 95 + 0.3 * 80 + 0.25 * 99) * 10) / 10, leadership: 95, commercial: 80, politics: 99 }, 'a higher skill stays, the overall follows the skills'); }
  { const { state } = mk((p) => { p.role = 'td'; p.rating = { overall: 93.1, design: 97, reliability: 91.5, leadership: 90 }; }); assert.deepEqual(state.staff[NEWEY].rating, { overall: 95, design: 99, reliability: 91.5, leadership: 93 }, 'as technical director: at least 99, 90, 93 and 95'); }
  { const { before, state } = mk(() => {}); for (const [id, p] of Object.entries(before.staff)) assert.deepEqual(state.staff[id].rating, p.rating, `${id}: unchanged`); for (const [id, d] of Object.entries(before.drivers)) assert.deepEqual(state.drivers[id].rating, d.rating); assert.deepEqual(state.rng.n, before.rng.n, 'no random draws'); }
  // a career saved by this build is left alone, whatever it says
  { const s = fresh('ferrari', 5); s.staff[NEWEY].rating = { overall: 60, leadership: 60, commercial: 60, politics: 60 }; const back = clone(s); assert.deepEqual(back.staff[NEWEY].rating, { overall: 60, leadership: 60, commercial: 60, politics: 60 }); assert.equal(back.people.v, 9); }
  ok(`the load step: ${lines.length} older careers (${lines.join('; ')}), post, team, pay and contract as saved, no note where he does not lead the player's office, a second load is a no-op; only up (a higher skill stays; as technical director at least 99, 90, 93); nobody else changes; no random draws; a career saved by this build is not touched`);
}

// ---------- 6. the user's career ----------
if (existsSync(SAVE)) {
  const { old, state } = load(SAVE), a = old.staff[NEWEY], b = state.staff[NEWEY];
  assert.equal(old.meta.id, 'local-fixture'); assert.equal(old.teamId, 'astonmartin'); assert.equal(old.people.v, 8); assert.equal(state.people.v, 9);
  assert.deepEqual([a.role, a.team, a.st], ['tp', 'astonmartin', 'active']); assert.ok(a.rating.overall < 76, `before: ${a.rating.overall}`);
  assert.deepEqual(b.rating, { overall: 87, leadership: 90, commercial: 80, politics: 90 }); assert.ok(b.rating.overall >= 86 && b.rating.overall <= 88);
  assert.deepEqual({ ...b, rating: null }, { ...a, rating: null }, 'everything else about him is as saved (post, pay, contract)');
  for (const [id, p] of Object.entries(old.staff)) if (id !== NEWEY) assert.deepEqual(state.staff[id], p, `${p.name}: unchanged`);
  assert.deepEqual(Object.keys(state.staff).sort(), Object.keys(old.staff).sort());
  for (const [id, d] of Object.entries(old.drivers)) assert.deepEqual(state.drivers[id], d, `${id}: unchanged`);
  for (const id of Object.keys(old.teams)) { const x = old.teams[id], y = state.teams[id]; assert.equal(y.finance.cash, x.finance.cash, `${id}: cash`); assert.deepEqual(y.staff, x.staff, `${id}: posts`); assert.deepEqual(y.drivers, x.drivers); assert.deepEqual(y.car, x.car, `${id}: the car is as saved`); }
  assert.deepEqual([state.date, state.season, state.round, state.phase, state.manager.post], [old.date, old.season, old.round, old.phase, 'ceo']); assert.deepEqual(state.rng.n, old.rng.n, 'no random draws'); assert.equal(state.rng.seed, old.rng.seed);
  assert.equal(state.drivers.hamilton.crown, old.drivers.hamilton.crown);
  // one note, the newest, unread
  const had = new Set(old.inbox.map((m) => m.id)), came = state.inbox.filter((m) => !had.has(m.id) && m.cat === 'people');   // other departments send their own Update 16 notes
  assert.equal(came.length, 1, came.map((m) => m.title).join(' | ')); const note = came[0];
  assert.equal(note.title, 'Adrian Newey: what he adds to the car'); assert.equal(note.from, 'Technical office'); assert.ok(!note.read); assert.deepEqual(note.link, { screen: 'staff', params: { tab: 'team' } });
  assert.ok(/rated 87 as team principal \(an estimate\)/.test(note.body) && /12% less time/.test(note.body) && /20% less often/.test(note.body), note.body); copyOK(`${note.title} ${note.body}`, 'note');
  // what he adds at the user's team
  const e = P.techLeadEffect(state, 'astonmartin'); assert.deepEqual([e.id, e.post, e.gift], [NEWEY, 'tp', true]); targets(e, 'the user\'s team');
  // the figures the Staff screen and the note show are the car department's forecast for a standard project
  const fg = P.techLeadFigures(state, 'astonmartin'), by = Object.fromEntries(fg.figs.map((x) => [x.key, x]));
  assert.deepEqual([fg.id, fg.gift, fg.est], [NEWEY, true, true]); assert.deepEqual(fg.figs.map((x) => x.key), ['time', 'gain', 'fail', 'rel']); assert.ok(fg.figs.every((x) => x.good === true), JSON.stringify(fg.figs));
  assert.ok(by.time.pct <= -10 && by.gain.pct >= 8 && by.fail.pct <= -20 && by.rel.pct >= 5, JSON.stringify(fg.figs));
  if (typeof carMod.techImpact === 'function') { const t = carMod.techImpact(state, 'astonmartin'); for (const k of ['time', 'gain', 'fail', 'rel']) assert.equal(by[k].pct, t.rows.find((r) => r.key === k).pct, `${k}: the Staff screen and the Development screen agree`); }
  assert.ok(note.body.includes(`${-by.time.pct}% less time`) && note.body.includes(`finds ${by.gain.pct}% more`), note.body);
  for (const id of S.teamIds(state)) { const x = P.techLeadFigures(state, id); assert.ok(x && x.figs.length === 4 && x.gift === (id === 'astonmartin'), id); }
  const pe = P.principalEffect(state, 'astonmartin'); assert.equal(pe.leadership, 90); assert.equal(pe.term, 1.02);
  P.GIFT.on = false; let wasRel, wasDs; try { const o = G.deserialize(JSON.stringify(old)); o.staff[NEWEY].rating = { ...a.rating }; wasRel = G.teamPerf(o, 'astonmartin').reliability; wasDs = P.staffEffect(o, 'astonmartin', 'designSpeed'); } finally { P.GIFT.on = true; }
  const nowRel = G.teamPerf(state, 'astonmartin').reliability;
  assert.ok(nowRel > wasRel && nowRel - wasRel < 3, `race reliability ${wasRel} to ${nowRel}`);
  for (const id of S.teamIds(state)) if (id !== 'astonmartin') { assert.equal(P.staffEffect(state, id, 'devGain'), 1); assert.equal(P.staffEffect(state, id, 'devRisk'), 1); }
  check(state, 'the user\'s career');
  const one = G.serialize(state); assert.equal(G.serialize(G.deserialize(one)), one, 'a second load is a no-op'); assert.equal(strip(load(SAVE).state), strip(state), 'the same file loads the same way');
  ok(`the user's career (${old.manager.name}, ${S.fmtDate(old.date)}): Newey ${a.rating.overall} to ${b.rating.overall} as team principal (leadership ${a.rating.leadership} to 90, commercial ${a.rating.commercial} to 80, politics ${a.rating.politics} to 90); nothing else in the save changes (every other person, driver, post, car and cash); one note; a standard project: design time ${by.time.pct}%, gain ${by.gain.pct > 0 ? '+' : ''}${by.gain.pct}%, failed upgrades ${by.fail.pct}%, reliability work +${by.rel.pct}%; as ratios design time x${(1 / e.designSpeed).toFixed(2)}, gain per project x${(e.devGain * e.aeroGain).toFixed(3)}, failed upgrades x${e.devRisk}, reliability work x${e.reliability}; design speed ${wasDs} to ${P.staffEffect(state, 'astonmartin', 'designSpeed')} and race reliability ${wasRel.toFixed(1)} to ${nowRel.toFixed(1)} against the build before; a second load is byte-identical`);
} else skip(`no ${SAVE}: the user's career`);

// ---------- section 5: the drivers of a twelfth team ----------
const plain = (v) => { assert.deepEqual(JSON.parse(JSON.stringify(v)), v, 'plain JSON'); return v; };
const ROW_KEYS = ['age', 'cc', 'from', 'fromTeam', 'id', 'joinNote', 'joins', 'kind', 'name', 'ok', 'overall', 'pay', 'raceNote', 'race', 'reason', 'reservePay', 'reserve', 'reserveNote'].sort();
// A complete form for the builder: the first customer engine (or works maker) and the first title partner on offer.
function formFor(state, extra = {}) {
  const { works = false, ...rest } = extra;
  const engines = G.teamEntryOptions(state).engines.filter((e) => e.ok !== false), eng = engines.find((e) => (e.kind === 'works') === works) || engines[0];
  const t = G.teamEntryOptions(state, { engine: eng.id }).titles.find((x) => x.ok);
  return { name: 'Test Twelve Racing', short: 'Twelve', code: 'TWV', engine: eng.id, title: t ? t.brand : null, manage: false, livery: { mode: 'auto', follow: 'name' }, ...rest };
}
// What every list has to be, whatever the career: pure, plain, in order, in clean words, and nobody under contract can be had.
function listOK(state, ctx, what) {
  const before = G.serialize(state), r = plain(P.entryDrivers(state, ctx));
  assert.equal(G.serialize(state), before, `${what}: the list changes nothing and draws nothing`);
  assert.deepEqual(plain(P.entryDrivers(state, ctx)), r, `${what}: asked twice, the same answer`);
  assert.equal(r.season, G.teamEntry(state).season); assert.equal(r.held, true); assert.deepEqual(r.defaults, { race: 2, reserve: 1 });
  assert.deepEqual(r.lengths, ctx.manage ? [1, 2, 3] : []); copyOK(r.note, `${what} note`);
  const winter = state.phase === 'offseason', seen = new Set(); let rank = 0;
  for (const x of r.rows) {
    assert.deepEqual(Object.keys(x).sort(), ROW_KEYS, `${what}: row keys of ${x.id}`);
    assert.ok(!seen.has(x.id)); seen.add(x.id);
    const d = state.drivers[x.id]; assert.ok(d, x.id); assert.equal(x.name, P.fullName(d)); assert.equal(x.age, P.age(state, d)); assert.equal(x.overall, Math.round(d.rating.overall));
    for (const t of [x.from, x.reason, x.raceNote, x.reserveNote, x.joinNote]) if (t != null) { assert.equal(typeof t, 'string'); copyOK(t, `${what} ${x.id}`); }
    assert.ok(x.from && x.from.length < 48, `${x.id}: where he is today, ${x.from}`);
    const k = x.ok ? 0 : x.kind === 'contracted' ? 2 : 1; assert.ok(k >= rank, `${what}: those who can be picked come first (${x.id})`); rank = k;
    if (x.ok) {
      assert.ok(x.race || x.reserve, `${x.id} can take a seat`); assert.equal(x.reason, null); assert.equal(x.joins, x.race);
      assert.ok(['free', 'junior', 'expiring'].includes(x.kind)); assert.ok(d.sl, `${x.id} holds a super licence`); assert.ok(!d.next && !d.retiring && x.age >= 18);
      assert.ok(Number.isInteger(x.pay) && x.pay > 0 && Number.isInteger(x.reservePay) && x.reservePay > 0, `${x.id}: pay ${x.pay}, ${x.reservePay}`);
      if (x.kind === 'expiring') {
        assert.ok(winter, `${what}: ${x.id} is under contract and the season is on`); assert.ok(d.team && d.contract.end <= state.season, `${x.id}: his contract ends with the season`);
        assert.equal(x.fromTeam, d.team); if (d.role === 'race') assert.equal(P.teamWouldKeep(state, d), false, `${x.id}: his team would keep him`);
        if (!ctx.manage) assert.notEqual(d.team, state.teamId, 'a rival does not get the player\'s drivers');
      } else { assert.equal(d.role, 'free'); assert.equal(d.team, null); assert.equal(x.fromTeam, null); }
      if (!x.race) assert.ok(x.raceNote); if (!x.reserve) assert.ok(x.reserveNote);
    } else {
      assert.ok(x.reason, `${x.id} says why not`); assert.equal(x.race, false); assert.equal(x.reserve, false); assert.equal(x.joins, false);
      if (x.kind === 'contracted') { assert.ok(d.team && (d.role === 'race' || (d.role === 'reserve' && d.team === state.teamId && /^Your driver/.test(x.reason))), `${x.id} drives for a team`); assert.match(x.reason, /^(Under contract at |Has agreed to |Retires after |Your driver|.+ ha(s|ve) first call on him)/); }
    }
  }
  // every race driver of the grid is either listed or it is clear why he is not on the list of those to be had
  for (const id of S.teamIds(state)) for (const did of state.teams[id].drivers) if (did) assert.ok(seen.has(did), `${did} of ${id} is listed`);
  if (!winter) assert.ok(r.rows.every((x) => !x.ok || x.fromTeam === null), `${what}: outside the winter nobody is taken from a team`);
  return r;
}
const pickOf = (r, n = 2) => r.rows.filter((x) => x.ok && x.race).slice(0, n);

{ // 7. the list before the first race of a new career
  const state = fresh('haas', 26); assert.equal(G.teamEntry(state).ok, true);
  const mine = listOK(state, { manage: true, works: false }, 'pre-season, the player runs it'), rival = listOK(state, { manage: false, works: false }, 'pre-season, a rival runs it');
  assert.ok(pickOf(mine, 99).length >= 12 && mine.rows.filter((x) => x.ok && x.reserve).length >= 6, 'there are drivers to pick');
  assert.ok(mine.rows.every((x) => x.kind !== 'expiring'), 'nobody is out of contract before the season');
  assert.deepEqual(mine.rows.map((x) => `${x.id} ${x.kind}`).sort(), rival.rows.map((x) => `${x.id} ${x.kind}`).sort(), 'the same drivers either way; who would join may differ');
  const o = { appeal: P.entryAppeal(state), player: true, works: false, asFree: true };
  for (const x of mine.rows.filter((y) => y.ok)) {
    const d = state.drivers[x.id];
    assert.equal(x.pay, P.driverDemand(state, x.id, 'team12', 'race', o).ask, `${x.id}: the player pays what he asks`);
    assert.equal(x.race, P.driverInterest(state, x.id, 'team12', 'race', o).willing);
    const y = rival.rows.find((z) => z.id === x.id);
    if (y.ok) assert.equal(y.pay, P.standardTerms(state, d, 'team12', 'race', d.rating.overall, o.appeal).salary, `${x.id}: a rival writes its own contract`);
  }
  // a maker's own team counts for more: every driver likes it at least as much, and somebody says yes who said no
  const works = listOK(state, { manage: true, works: true }, 'pre-season, a works team');
  let more = 0;
  for (const x of mine.rows.filter((y) => y.kind !== 'contracted' && y.reason !== 'No super licence yet')) {
    const a = P.driverInterest(state, x.id, 'team12', 'race', o), b = P.driverInterest(state, x.id, 'team12', 'race', { ...o, works: true });
    assert.equal(b.score, Math.min(100, a.score + P.ENTRY_WORKS_PULL), `${x.id}: ${a.score} to ${b.score}`); assert.ok(b.reasons.some((q) => q.label === 'A maker\'s own team' && q.value === P.ENTRY_WORKS_PULL));
    if (b.score > a.score) more++;
    const w = works.rows.find((z) => z.id === x.id); assert.ok(!x.race || w.race, `${x.id} would still join a works team`);
  }
  assert.ok(more >= 20, `${more} drivers like a works team more`);
  assert.equal(P.driverInterest(state, mine.rows[0].id, 'team12', 'reserve', { ...o, works: true }).score, P.driverInterest(state, mine.rows[0].id, 'team12', 'reserve', o).score, 'the reserve role is the same job either way');
  // the options of the builder carry the same list
  const f = formFor(state, { manage: true });
  assert.deepEqual(plain(G.teamEntryOptions(state, { engine: f.engine, title: f.title, manage: true }).drivers), mine, 'the builder gets this list from the game');
  // the existing callers of the market are answered as before: no options, the old answer
  for (const id of ['hamilton', 'bearman', mine.rows[0].id]) for (const seat of ['race', 'reserve']) {
    assert.deepEqual(P.driverInterest(state, id, 'haas', seat, null), P.driverInterest(state, id, 'haas', seat)); assert.deepEqual(P.driverDemand(state, id, 'haas', seat, {}), P.driverDemand(state, id, 'haas', seat));
  }
  ok(`who can be picked before the first race of 2026: ${pickOf(mine, 99).length} for a race seat, ${mine.rows.filter((x) => x.ok && x.reserve).length} as reserve, ${mine.rows.filter((x) => !x.ok && x.kind !== 'contracted').length} who would not join or hold no licence, ${mine.rows.filter((x) => x.kind === 'contracted').length} race drivers under contract with the reason; the player pays the asking pay (${S.fmtMoney(pickOf(mine)[0].pay)} for ${pickOf(mine)[0].name}), a rival its own terms (${S.fmtMoney(rival.rows.find((x) => x.id === pickOf(mine)[0].id).pay)}); a works team is worth ${P.ENTRY_WORKS_PULL} points of interest to ${more} drivers; estimated appeal ${o.appeal}`);
}

{ // 8. a pick is checked and priced
  const state = fresh('haas', 26), ctx = { manage: true, works: false }, list = P.entryDrivers(state, ctx), before = G.serialize(state);
  const [a, b] = pickOf(list), res = list.rows.find((x) => x.ok && x.reserve && x.id !== a.id && x.id !== b.id), off = list.rows.find((x) => x.kind === 'contracted'), shy = list.rows.find((x) => !x.ok && /^Would not join/.test(x.reason));
  const norace = list.rows.find((x) => x.ok && !x.race), nores = list.rows.find((x) => x.ok && !x.reserve && x.id !== a.id && x.id !== b.id);
  const bad = (drivers, re, lineup = null) => { const r = plain(P.entryLineup(state, ctx, drivers)); assert.equal(r.ok, false); assert.equal(r.picks, null); assert.match(r.reason, re); copyOK(r.reason, 'reason'); if (lineup != null) assert.equal(r.lineup.length, lineup); assert.equal(r.pay, r.lineup.reduce((s, x) => s + x.pay, 0)); return r; };
  bad({}, /^Pick two race drivers\.$/, 0); bad({ race: [] }, /^Pick two race drivers\.$/, 0); bad(null, /^Pick two race drivers\.$/, 0);
  const one = bad({ race: [a.id] }, /^Pick a second race driver\.$/, 1); assert.equal(one.lineup[0].id, a.id); assert.equal(one.pay, a.pay);
  bad({ race: [a.id, a.id] }, /^Pick two different race drivers\.$/, 1); bad({ race: [a.id, b.id, res.id] }, /^Pick two different race drivers\.$/);
  bad({ race: [a.id, off.id] }, new RegExp(`^${off.name} is not available\\. ${off.reason.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.$`), 1);
  if (shy) bad({ race: [a.id, shy.id] }, new RegExp(`^${shy.name} is not available\\. Would not join\\.`), 1);
  bad({ race: [a.id, 'nobody'] }, /^That driver cannot be picked\.$/, 1);
  if (norace) bad({ race: [a.id, norace.id] }, new RegExp(`^${norace.name} would not take the seat\\. `), 1);
  if (nores) bad({ race: [a.id, b.id], reserve: nores.id }, new RegExp(`^${nores.name} would not be the reserve\\. `), 2);
  bad({ race: [a.id, b.id], reserve: a.id }, /^The reserve cannot be one of the race drivers\.$/, 2);
  const full = plain(P.entryLineup(state, ctx, { race: [a.id, b.id], reserve: res.id, years: { [a.id]: 3, [b.id]: 1, [res.id]: 2 } }));
  assert.equal(full.ok, true); assert.equal(full.reason, null);
  assert.deepEqual(full.lineup.map((x) => [x.id, x.role, x.pay, x.years, x.end, x.picked]), [[a.id, 'race', a.pay, 3, 2028, true], [b.id, 'race', b.pay, 1, 2026, true], [res.id, 'reserve', res.reservePay, 2, 2027, true]]);
  assert.equal(full.pay, a.pay + b.pay + res.reservePay);
  assert.deepEqual(full.picks, { race: [a.id, b.id], reserve: res.id, years: { [a.id]: 3, [b.id]: 1, [res.id]: 2 }, pay: { [a.id]: a.pay, [b.id]: b.pay, [res.id]: res.reservePay } });
  const dflt = P.entryLineup(state, ctx, { race: [a.id, b.id], years: { [a.id]: 7, [b.id]: 'x' } });
  assert.equal(dflt.ok, true); assert.deepEqual(dflt.lineup.map((x) => x.years), [2, 2], 'a length outside one to three falls back to two seasons'); assert.equal(dflt.picks.reserve, null);
  // a rival writes its own contracts: the lengths the player sent do not count
  const rc = { manage: false, works: false }, rl = P.entryDrivers(state, rc), [ra, rb] = pickOf(rl), rr = rl.rows.find((x) => x.ok && x.reserve && x.id !== ra.id && x.id !== rb.id);
  const rv = P.entryLineup(state, rc, { race: [ra.id, rb.id], reserve: rr.id, years: { [ra.id]: 3, [rb.id]: 3, [rr.id]: 3 } });
  assert.equal(rv.ok, true, rv.reason);
  // the player's name is worth something to a driver: one who would join him need not join a rival's team
  const only = list.rows.find((x) => x.ok && x.race && !rl.rows.find((y) => y.id === x.id).race);
  if (only) assert.match(P.entryLineup(state, rc, { race: [only.id, rb.id] }).reason, new RegExp(`^${only.name} (is not available\\. Would not join|would not take the seat)\\.`));
  for (const x of rv.lineup) { const d = state.drivers[x.id], std = P.standardTerms(state, d, 'team12', x.role, d.rating.overall, P.entryAppeal(state)); assert.equal(x.years, x.role === 'race' ? Math.min(2, std.years) : 1); assert.equal(x.pay, std.salary); assert.equal(x.pay, x.role === 'race' ? rl.rows.find((y) => y.id === x.id).pay : rl.rows.find((y) => y.id === x.id).reservePay); }
  assert.equal(G.serialize(state), before, 'checking a pick changes nothing');
  ok(`a pick is checked in words (two different race drivers, available, willing, the reserve is a third man) and priced: ${full.lineup.map((x) => `${x.name} ${S.fmtMoney(x.pay)} to ${x.end}`).join(', ')}, ${S.fmtMoney(full.pay)} a year; an incomplete pick still shows what it costs so far`);
}

// Found the team with a pick and check that the entry honours it to the letter.
function foundWith(state, extra, drivers, what) {
  const form = formFor(state, { ...extra, drivers }), season = G.teamEntry(state).season;
  const pv = G.previewTeam(state, form); assert.equal(pv.ok, true, `${what}: ${pv.reason}`);
  const ctx = { season, manage: !!form.manage, works: !!extra.works }, want = P.entryLineup(state, ctx, drivers); assert.equal(want.ok, true, want.reason);
  assert.deepEqual(plain(pv.lineup), want.lineup, `${what}: the confirm step lists the line-up`); assert.equal(pv.lineupPay, want.pay); assert.deepEqual(pv.form.drivers, want.picks);
  const homes = Object.fromEntries(want.lineup.map((x) => [x.id, state.drivers[x.id].team]));
  const others = JSON.stringify(Object.values(state.drivers).filter((d) => !want.picks.race.includes(d.id) && d.id !== want.picks.reserve && d.role !== 'free').map((d) => [d.id, d.team, d.role, d.contract]));
  const r = G.foundTeam(state, form); assert.equal(r.ok, true, `${what}: ${r.reason}`);
  const id = r.teamId, t = state.teams[id];
  assert.deepEqual(t.drivers, want.picks.race, `${what}: the race seats in the order picked`);
  for (const x of want.lineup) {
    const d = state.drivers[x.id]; assert.equal(d.team, id); assert.equal(d.role, x.role); assert.equal(d.next || null, null);
    assert.equal(d.contract.team, id); assert.equal(d.contract.seat, x.role); assert.equal(d.contract.salary, x.pay, `${what}: ${x.id} is paid what the builder showed`); assert.equal(d.contract.end, x.end, `${what}: ${x.id} to the end of ${x.end}`);
    assert.ok(!d.contract.standIn); assert.ok(d.num >= 2 && d.num <= 99);
    const home = homes[x.id]; if (home) { assert.ok(!state.teams[home].drivers.includes(x.id) && state.teams[home].reserve !== x.id, `${x.id} has left ${home}`); assert.equal(state.phase, 'offseason', 'only in the winter'); }
  }
  if (want.picks.reserve) assert.equal(t.reserve, want.picks.reserve); else assert.ok(t.reserve && !want.picks.race.includes(t.reserve), `${what}: the game finds the reserve`);
  assert.equal(JSON.stringify(Object.values(state.drivers).filter((d) => !want.picks.race.includes(d.id) && d.id !== t.reserve && d.team !== id && d.role !== 'free').map((d) => [d.id, d.team, d.role, d.contract])), others, `${what}: nobody else moves`);
  const nums = Object.values(state.drivers).filter((d) => d.role === 'race').map((d) => d.num); assert.equal(new Set(nums).size, nums.length, 'race numbers are unique');
  assert.equal(P.driverSalaries(state, id), want.pay + (want.picks.reserve ? 0 : state.drivers[t.reserve].contract.salary), `${what}: the new team's driver bill`);
  return { id, want, homes, pv };
}
const shortTeams = (state) => S.teamIds(state).filter((id) => state.teams[id].drivers.some((x) => !x));

{ // 9. founded before the first race, by the player and by a rival; "Let the game decide" is what it was
  const base = fresh('haas', 26), list = P.entryDrivers(base, { manage: true }), rlist = P.entryDrivers(base, { manage: false }), both = (x, k) => x.ok && x[k] && rlist.rows.some((y) => y.id === x.id && y.ok && y[k]);
  const [a, b] = list.rows.filter((x) => both(x, 'race')).slice(0, 2).reverse(), res = list.rows.find((x) => both(x, 'reserve') && x.id !== a.id && x.id !== b.id);
  // the weaker of the two is picked first: the order of the pick stands, the game does not put the stronger man in the first car
  assert.ok(a.overall <= b.overall);
  const mine = clone(base), m = foundWith(mine, { manage: true }, { race: [a.id, b.id], reserve: res.id, years: { [a.id]: 1, [b.id]: 3, [res.id]: 2 } }, 'player, pre-season');
  assert.equal(mine.teamId, m.id, 'the player runs the new team'); check(mine, 'founded by the player with a pick'); assert.deepEqual(shortTeams(mine), []);
  const note = mine.inbox.find((x) => /^Your line-up for 2026$/.test(x.title)); assert.ok(note, 'the line-up note'); copyOK(note.body, 'note');
  assert.ok(note.body.includes(`${a.name} and ${b.name} take the race seats, with ${res.name} as reserve driver`) && note.body.includes('The drivers are the ones you picked.') && !/free agents/.test(note.body), note.body);
  assert.equal(P.entryAppeal(base) - P.teamAppeal(mine, m.id) <= 2 && P.teamAppeal(mine, m.id) - P.entryAppeal(base) <= 2, true, `the appeal the drivers were asked about (${P.entryAppeal(base)}) is the appeal the team has (${P.teamAppeal(mine, m.id)})`);
  // no reserve named: the game finds one, and the note says whose pick is whose
  const two = clone(base), tw = foundWith(two, { manage: true }, { race: [b.id, a.id], reserve: null, years: {} }, 'player, no reserve');
  const n2 = two.inbox.find((x) => /^Your line-up for 2026$/.test(x.title)); assert.match(n2.body, /are your picks, the rest were free agents\./); copyOK(n2.body, 'note'); check(two, 'founded with two picks');
  assert.deepEqual(tw.want.lineup.map((x) => x.end), [2027, 2027], 'two seasons when no length is sent');
  // a rival runs it: its opening line-up, on its own contracts, and the player stays where he is
  const rv = clone(base), r = foundWith(rv, { manage: false }, { race: [a.id, b.id], reserve: res.id, years: { [a.id]: 3 } }, 'rival, pre-season');
  assert.equal(rv.teamId, 'haas'); check(rv, 'founded for a rival with a pick'); assert.ok(!rv.inbox.some((x) => /^Your line-up/.test(x.title)));
  // held: weeks later, with the market running, they are still there and the grid is whole
  play(rv, (s2) => s2.round >= 3); check(rv, 'three rounds on');
  assert.deepEqual(rv.teams[r.id].drivers, [a.id, b.id]); assert.equal(rv.teams[r.id].reserve, res.id); assert.deepEqual(shortTeams(rv), []);
  // "Let the game decide": the form without the field and with null give the same career to the byte, and no pick is recorded
  const g1 = clone(base), g2 = clone(base), f = formFor(base, { manage: true });
  const r1 = G.foundTeam(g1, f), r2 = G.foundTeam(g2, { ...f, drivers: null }); assert.equal(r1.ok && r2.ok, true);
  assert.equal(strip(g1), strip(g2)); const gn = g1.inbox.find((x) => /^Your line-up for 2026$/.test(x.title)); assert.match(gn.body, /All of them were free agents\. Together they are paid /); copyOK(gn.body, 'note');
  assert.ok(g1.teams[r1.teamId].drivers.every((id) => id) && g1.teams[r1.teamId].reserve); check(g1, 'the game decides');
  ok(`founded before the first race: the player's picks ${a.name} (to 2026) and ${b.name} (to 2028) with ${res.name} as reserve at asking pay, ${S.fmtMoney(m.want.pay)} a year from the new team's account; the same pick as a rival's opening line-up on its own terms (${r.want.lineup.map((x) => `${S.fmtMoney(x.pay)} to ${x.end}`).join(', ')}), still in place three rounds later; no reserve named and the game finds ${two.drivers[two.teams[tw.id].reserve].last}; nothing picked gives the career it gave before`);
}

for (const [file, label] of [['fm_core_engineer-u14-entry.json', 'a winter with a race driver out of contract'], ['offseason.json', 'the winter of an older save']]) {
  // 10, 11. the winter: drivers out of contract can be picked, the team they leave is whole again on 1 January
  if (!existsSync(FIX + file)) { skip(`no ${file}: ${label}`); continue; }
  const base = load(FIX + file).state; assert.equal(base.phase, 'offseason'); assert.equal(G.teamEntry(base).ok, true);
  const mine = listOK(base, { manage: true, works: false }, `${file}, player`), rival = listOK(base, { manage: false, works: false }, `${file}, rival`); listOK(base, { manage: true, works: true }, `${file}, works`);
  const exp = mine.rows.filter((x) => x.ok && x.kind === 'expiring'); assert.ok(exp.length >= 3, 'drivers out of contract are on the list');
  const racer = exp.find((x) => x.race && base.drivers[x.id].role === 'race'), resv = exp.find((x) => x.race && base.drivers[x.id].role === 'reserve'), free = mine.rows.find((x) => x.ok && x.race && x.kind === 'free');
  // a team's own man: the race driver it would keep is not to be had, and says so
  const kept = mine.rows.filter((x) => /first call on him$/.test(x.reason || '')); for (const x of kept) assert.equal(P.entryLineup(base, { manage: true }, { race: [x.id, free.id] }).ok, false);
  const a = racer || resv, b = racer ? resv || free : free, third = mine.rows.find((x) => x.ok && x.reserve && x.id !== a.id && x.id !== b.id);
  const season = base.season + 1, out = [];
  for (const manage of [true, false]) {
    const st = clone(base), who = manage ? 'player' : 'rival';
    if (!manage && [a, b, third].some((x) => !rival.rows.find((y) => y.id === x.id).ok)) { out.push('rival: the pick includes the player\'s own driver, not run'); continue; }
    const f = foundWith(st, { manage }, { race: [a.id, b.id], reserve: third.id, years: { [a.id]: 3, [b.id]: 2, [third.id]: 1 } }, `${file}, ${who}`);
    const left = Object.values(f.homes).filter(Boolean), short = shortTeams(st);
    if (racer) { assert.deepEqual(short, [f.homes[racer.id]], 'the team he leaves has one seat open until the new year'); assert.deepEqual(G.lineup(st, short[0]).filter(Boolean).length, 1); }
    else assert.deepEqual(short, []);
    // the rest of the winter, the turn of the year and the first two rounds, with the strict checks on
    play(st, (s2) => s2.phase !== 'offseason' && s2.season === season && s2.round >= 2); check(st, `${file}, ${who}: two rounds into ${season}`);
    assert.deepEqual(shortTeams(st), [], 'every team has two race drivers again'); for (const id of left) assert.ok(st.teams[id].drivers.every((x) => x && st.drivers[x].team === id));
    assert.deepEqual(st.teams[f.id].drivers, [a.id, b.id], 'the picks drive for the new team'); assert.equal(st.drivers[a.id].contract.end, manage ? season + 2 : f.want.lineup[0].end); assert.equal(st.drivers[b.id].contract.end, manage ? season + 1 : f.want.lineup[1].end);
    if (manage) assert.equal(st.drivers[a.id].contract.salary, a.pay);
    out.push(`${who}: ${a.name}${f.homes[a.id] ? ` from ${P.teamLabel(base, f.homes[a.id])}` : ''} and ${b.name}${f.homes[b.id] ? ` from ${P.teamLabel(base, f.homes[b.id])}` : ''}, reserve ${third.name}${racer ? `; ${P.teamLabel(base, f.homes[racer.id])} race ${st.teams[f.homes[racer.id]].drivers.map((x) => st.drivers[x].last).join(' and ')} in ${season}` : ''}`);
  }
  ok(`${label} (${S.fmtDate(base.date)}): ${exp.length} drivers out of contract can be picked${kept.length ? `, ${kept.length} race ${kept.length === 1 ? 'driver stays' : 'drivers stay'} with the team that has first call` : ''}; ${out.join('; ')}; strict play through 1 January and two rounds, every team whole`);
}

{ // 12. a season on, nobody is taken from a team; the user's career is not touched
  for (const file of ['midseason.json', 'twelve-rival-midseason.json']) {
    if (!existsSync(FIX + file)) continue;
    const st = load(FIX + file).state, r = listOK(st, { manage: true, works: false }, file);
    assert.ok(r.rows.every((x) => x.kind !== 'expiring' && (!x.ok || x.fromTeam === null)));
    const [a, b] = pickOf(r); if (a && b) { const before = G.serialize(st), pv = G.previewTeam(st, { name: 'Test Twelve Racing', drivers: { race: [a.id, b.id] } }); assert.equal(pv.ok, false, 'the window is closed in the season'); assert.equal(G.foundTeam(st, { name: 'Test Twelve Racing', drivers: { race: [a.id, b.id] } }).ok, false); assert.equal(G.serialize(st), before); }
  }
  if (existsSync(SAVE)) {
    const { state } = load(SAVE), before = G.serialize(state);
    assert.equal(G.teamEntry(state).ok, false, 'his grid is full'); listOK(state, { manage: true, works: false }, 'the user\'s career');
    assert.equal(G.serialize(state), before);
    ok(`with the season on nobody can be taken from a team and no entry is open; the user's career has ${S.teamIds(state).length} teams, the builder is closed and nothing in the save changes`);
  } else { skip(`no ${SAVE}: the user's career`); ok('with the season on nobody can be taken from a team and no entry is open'); }
}

console.log(`\nfm_people_dept-u16: ${n} checks passed`);
