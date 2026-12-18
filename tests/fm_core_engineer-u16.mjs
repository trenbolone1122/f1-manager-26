// F1 Manager 26, Update 16 section 5: the drivers of a twelfth team picked in the builder (core hooks). Run: node tests/fm_core_engineer-u16.mjs
// game.js only carries the choice: teamEntryOptions hands out the people department's list, previewTeam and foundTeam have the
// people department check the picks and pass what it accepts on the form to people.onTeamAdded. Part 1 runs on this tree as it is.
// Part 2 founds teams with picked drivers through the people department's own list and check, in the off-season and in pre-season,
// run by the game and by the player, and plays each to the end of its first race. Part 3 checks the passing on with stand-in people
// functions on a copy of the tree; it runs only while people.js has none of its own and is skipped with a line once they exist.
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, rmSync, appendFileSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as G from '../js/mgr/game.js';
import * as PEOPLE from '../js/mgr/people.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
G.setStrict(true);
let n = 0; let skipped = 0;
const ok = (name, f) => { f(); n++; console.log('ok  ' + name); };
const skip = (name, why) => { skipped++; console.log(`--  ${name}: SKIPPED, ${why}`); };
const REAL = typeof PEOPLE.entryDrivers === 'function' && typeof PEOPLE.entryLineup === 'function';
const plain = (v) => { assert.deepEqual(JSON.parse(JSON.stringify(v)), v, 'plain JSON'); return v; };

// A career in its first off-season, where the entry window is open.
function winter(B, teamId = 'williams', seed = 11) {
  const st = B.newGame({ manager: { name: 'Team Principal', cc: 'gb', background: 'engineer' }, teamId, seed });
  const read = () => { for (const m of st.inbox) m.read = true; };
  for (let guard = 0; guard < 20000; guard++) {
    const r = B.advance(st, { maxDays: 7 });
    if (!r.stop) continue;
    if (r.stop === 'seasonEnd') { B.endSeason(st); read(); return st; }
    if (r.stop === 'decision') { if (r.dismissed) B.acceptOffer(st, B.jobOffers(st)[0].teamId); read(); }
    else if (r.stop === 'weekend') { for (const s of B.weekend(st).sessions) if (s.status !== 'done') B.simSession(st, s.id, { engine: 'fast' }); B.finishWeekend(st); read(); }
  }
  throw new Error('the season did not end');
}
// A complete form for the first engine row and title partner on offer.
function formFor(B, st, extra = {}) {
  const o = B.teamEntryOptions(st); const eng = o.engines.find(e => e.ok !== false);
  const t = B.teamEntryOptions(st, { engine: eng.id }).titles.find(x => x.ok);
  return { name: 'Test Twelve Racing', short: 'Twelve', code: 'TWV', engine: eng.id, title: t ? t.brand : null, manage: false, livery: { mode: 'auto', follow: 'name' }, ...extra };
}

// ---------- part 1: this tree ----------
const st = winter(G);
ok('nothing picked: the game decides as before, the preview says so and the career is not touched', () => {
  assert.equal(G.teamEntry(st).ok, true, 'the window is open in the off-season');
  const before = G.serialize(st);
  const o = G.teamEntryOptions(st, { engine: null, title: null, manage: false });
  assert.equal('drivers' in o, true); if (REAL) plain(o.drivers); else assert.equal(o.drivers, null, 'no list without the people function');
  for (const drivers of [undefined, null]) {
    const pv = G.previewTeam(st, formFor(G, st, drivers === undefined ? {} : { drivers }));
    assert.equal(pv.ok, true, pv.reason); assert.equal(pv.errors.drivers, undefined);
    assert.equal(pv.form.drivers, null); assert.equal(pv.lineup, null); assert.equal(pv.lineupPay, 0);
    assert.ok(pv.money && pv.money.openingCash > 0, 'the money is rehearsed as before');
  }
  assert.equal(G.serialize(st), before, 'options and previews leave the career as it was');
});
ok('a pick that is not an object is refused in words, and a closed window keeps the shape', () => {
  for (const drivers of [['a', 'b'], 'auto', true, 7]) {
    const pv = G.previewTeam(st, formFor(G, st, { drivers }));
    assert.equal(pv.ok, false); assert.equal(typeof pv.errors.drivers, 'string'); assert.equal(pv.reason, pv.errors.drivers, 'the only error is the first one');
    assert.equal(pv.form.drivers, null); assert.equal(pv.lineup, null); assert.equal(pv.lineupPay, 0); assert.equal(pv.money, null);
    assert.equal(/[\u2014!]/.test(pv.errors.drivers), false);
    const r = G.foundTeam(JSON.parse(G.serialize(st)), formFor(G, st, { drivers })); G.bindTeams(st);
    assert.equal(r.ok, false); assert.equal(r.errors.drivers, pv.errors.drivers);
  }
  const early = G.newGame({ manager: { name: 'Team Principal', cc: 'gb', background: 'engineer' }, teamId: 'williams', seed: 11 });
  let guard = 0; while (G.teamEntry(early).ok && guard++ < 60) { const r = G.advance(early, { maxDays: 7 }); if (r.stop === 'weekend') { for (const s of G.weekend(early).sessions) if (s.status !== 'done') G.simSession(early, s.id, { engine: 'fast' }); G.finishWeekend(early); } for (const m of early.inbox) m.read = true; }
  assert.equal(G.teamEntry(early).ok, false, 'closed once the first round has run');
  const pv = G.previewTeam(early, { name: 'Test Twelve Racing', drivers: { race: ['a', 'b'] } });
  assert.equal(pv.ok, false); assert.equal(pv.lineup, null); assert.equal(pv.lineupPay, 0); assert.equal(pv.form, null);
  G.bindTeams(st);
});

// ---------- part 2: a real entry with picks (the people department's list and check) ----------
import * as S from '../js/mgr/services.js';
import * as CAR from '../js/mgr/car.js';
import * as COMMERCIAL from '../js/mgr/commercial.js';
const MODS = [CAR, PEOPLE, COMMERCIAL];
const manage = (s) => { for (const m of MODS) if (typeof m.autoManage === 'function') m.autoManage(s); };
if (!REAL) skip('a real entry with picked drivers', 'people.js has no entryDrivers and entryLineup yet');
else {
  const lines = [];
  // leaver: the first pick is a race driver whose contract ends with the season just finished, when the list has one
  const found = (base, label, runIt, leaver = false) => {
    const s = JSON.parse(G.serialize(base)); G.bindTeams(s);
    const list = G.teamEntryOptions(s, { manage: runIt }).drivers; plain(list);
    const can = list.rows.filter(r => r.ok && r.race); const out = leaver ? can.find(r => r.kind === 'expiring' && r.fromTeam && (s.teams[r.fromTeam].drivers || []).includes(r.id)) : null;
    if (leaver && !out) { G.bindTeams(base); return null; }
    if (out) { can.splice(can.indexOf(out), 1); can.unshift(out); }
    const res = list.rows.filter(r => r.ok && r.reserve);
    assert.ok(can.length >= 2, `${label}: at least two drivers can be picked (${can.length})`);
    const race = [can[0].id, can[1].id]; const reserve = (res.find(r => !race.includes(r.id)) || {}).id || null;
    const years = runIt ? { [race[0]]: 3, [race[1]]: 1 } : {};
    const form = formFor(G, s, { manage: runIt, drivers: { race, reserve, years } });
    const before = G.serialize(s);
    const pv = G.previewTeam(s, form);
    assert.equal(pv.ok, true, `${label}: ${pv.reason}`); assert.deepEqual(pv.form.drivers.race, race); assert.equal(pv.form.drivers.reserve, reserve);
    assert.equal(pv.lineup.length, reserve ? 3 : 2); assert.equal(pv.lineupPay, pv.lineup.reduce((a, x) => a + (x.pay || 0), 0)); assert.ok(pv.lineupPay > 0);
    assert.equal(G.serialize(s), before, `${label}: the preview leaves the career as it was`);
    const auto = G.previewTeam(s, { ...form, drivers: null }); assert.equal(auto.ok, true);
    const r = G.foundTeam(s, form); assert.equal(r.ok, true, r.reason);
    const id = r.teamId; const t = s.teams[id];
    assert.deepEqual(t.drivers, race, `${label}: the picks race`); if (reserve) assert.equal(t.reserve, reserve, `${label}: the picked reserve`);
    for (const d of race) { assert.equal(s.drivers[d].team, id); assert.equal(s.drivers[d].contract.team, id); }
    if (runIt) { assert.equal(s.teamId, id); assert.equal(s.drivers[race[0]].contract.end, pv.season + 2); assert.equal(s.drivers[race[1]].contract.end, pv.season); }
    assert.equal(Math.round(S.cash(s, id)), Math.round(pv.money.openingCash), `${label}: the cash shown is the cash booked`);
    assert.equal(new Set(race).size, 2);
    const holes = S.teamIds(s).filter(x => x !== id && (s.teams[x].drivers || []).some(d => !d));
    const a = G.serialize(s); assert.equal(G.serialize(G.deserialize(a)), a, `${label}: saved and loaded unchanged`); G.bindTeams(s);
    lines.push(`${label}: ${race.map(d => `${s.drivers[d].last || d} (${Math.round(s.drivers[d].rating.overall)})`).join(' and ')}${reserve ? `, reserve ${s.drivers[reserve].last || reserve}` : ''}; pay ${(pv.lineupPay / 1e6).toFixed(1)}M a year; budget ${(pv.money.budget / 1e6).toFixed(0)}M against ${(auto.money.budget / 1e6).toFixed(0)}M when the game decides; rivals with an empty race seat until the rollover: ${holes.join(', ') || 'none'}`);
    if (out) assert.deepEqual(holes, [out.fromTeam], `${label}: ${out.name} has left ${out.fromTeam}, whose seat is filled at the rollover`);
    return { s, id, race, holes };
  };
  // Plays to the first weekend of the first season: every team has two different race drivers, the picks among them.
  const toFirstRace = (x, label) => {
    const { s, id, race } = x; const read = () => { for (const m of s.inbox) m.read = true; };
    for (let guard = 0; guard < 4000; guard++) {
      const r = G.advance(s, { maxDays: 7 }); manage(s);
      if (!r.stop) continue;
      if (r.stop === 'decision') { if (r.dismissed) G.acceptOffer(s, G.jobOffers(s)[0].teamId); read(); }
      else if (r.stop === 'newSeason') { G.startNextSeason(s); manage(s); read(); }
      else if (r.stop === 'weekend') break;
    }
    assert.ok(G.weekend(s), `${label}: the first weekend opens`);
    const all = S.teamIds(s).flatMap(t => G.lineup(s, t));
    assert.equal(all.length, 24); assert.equal(all.every(Boolean), true, `${label}: no empty seat on the grid`); assert.equal(new Set(all).size, 24, `${label}: no driver races for two teams`);
    assert.equal(Object.keys(s.standings.drivers).every(k => k && k !== 'null' && k !== 'undefined'), true, `${label}: the table has no empty row`);
    assert.deepEqual(G.lineup(s, id), race, `${label}: the picks are still in the car at the first race`);
    for (const ses of G.weekend(s).sessions) if (ses.status !== 'done') assert.equal(G.simSession(s, ses.id, { engine: 'fast' }).classification.length, 24);
    G.finishWeekend(s);
    const a = G.serialize(s); assert.equal(G.serialize(G.deserialize(a)), a, `${label}: saved and loaded unchanged after the first race`); G.bindTeams(s);
  };
  ok('off-season: the picks race for the new team, the money shown is the money booked, the grid is whole at the first race (both ways)', () => {
    for (const runIt of [false, true]) { const label = `off-season, ${runIt ? 'run by the player' : 'run by the game'}`; toFirstRace(found(st, label, runIt), label); }
    // a race driver whose contract has run out at a rival: the career of the entry fixture has one in its off-season
    const file = join(ROOT, 'dev/fixtures/fm_core_engineer-u14-entry.json'); const label = 'off-season, a race driver out of contract at a rival';
    const base = existsSync(file) ? G.deserialize(readFileSync(file, 'utf8')) : st;
    const x = found(base, label, false, true);
    if (x) toFirstRace(x, label);
    else lines.push(`${label}: none on the list, so not exercised here`);
    G.bindTeams(st);
  });
  ok('pre-season: the same, and no rival is left short of a race driver', () => {
    const pre = JSON.parse(G.serialize(st)); G.bindTeams(pre);
    for (let guard = 0; guard < 400; guard++) { const r = G.advance(pre, { maxDays: 7 }); manage(pre); if (r.stop === 'newSeason') { G.startNextSeason(pre); manage(pre); break; } for (const m of pre.inbox) m.read = true; }
    assert.equal(pre.phase, 'preseason'); assert.equal(G.teamEntry(pre).ok, true);
    for (const runIt of [false, true]) {
      const label = `pre-season, ${runIt ? 'run by the player' : 'run by the game'}`; const x = found(pre, label, runIt);
      assert.deepEqual(x.holes, [], `${label}: every rival keeps two race drivers`);
      for (const d of x.race) assert.ok(x.s.standings.drivers[d] && x.s.standings.drivers[d].team === x.id, `${label}: the picks are in the table`);
      toFirstRace(x, label);
    }
  });
  G.bindTeams(st);
  console.log(lines.map(l => '  ' + l).join('\n'));
}

// ---------- part 3: the passing on, with stand-in people functions ----------
if (REAL) skip('the passing on with stand-in people functions', 'people.js has entryDrivers and entryLineup of its own; its tests cover the real ones');
else {
  const base = join(tmpdir(), `fm-u16-${process.pid}`);
  rmSync(base, { recursive: true, force: true }); mkdirSync(base, { recursive: true });
  try {
    cpSync(join(ROOT, 'js'), join(base, 'js'), { recursive: true });
    appendFileSync(join(base, 'js/mgr/people.js'), `
export const __calls = [];
export function entryDrivers(state, ctx) { __calls.push(['entryDrivers', ctx]); return [{ id: 'one', ok: true }, { id: 'two', ok: false, reason: 'Under contract.' }]; }
export function entryLineup(state, ctx, picks) {
  __calls.push(['entryLineup', ctx, JSON.parse(JSON.stringify(picks))]);
  if (!Array.isArray(picks.race) || picks.race.length !== 2) return { ok: false, reason: 'Pick two race drivers.', lineup: null, pay: 0 };
  return { ok: true, picks: { race: picks.race.slice(), reserve: picks.reserve || null, years: { ...(picks.years || {}) } }, lineup: picks.race.map(id => ({ id, seat: 'race' })), pay: 4.2e6 };
}
`);
    const B = await import(pathToFileURL(join(base, 'js/mgr/game.js')).href); const P = await import(pathToFileURL(join(base, 'js/mgr/people.js')).href);
    B.setStrict(true);
    const s2 = winter(B);
    ok('the list and the check are the people department\'s: asked with the season, works and manage, answered unchanged', () => {
      const season = B.teamEntry(s2).season; const o0 = B.teamEntryOptions(s2); const works = o0.engines.find(e => e.ok !== false && e.kind === 'works'); const cust = o0.engines.find(e => e.ok !== false && e.kind !== 'works');
      P.__calls.length = 0;
      const o = B.teamEntryOptions(s2, { engine: cust.id, manage: true });
      assert.deepEqual(o.drivers, [{ id: 'one', ok: true }, { id: 'two', ok: false, reason: 'Under contract.' }]);
      assert.deepEqual(P.__calls.pop(), ['entryDrivers', { season, works: false, manage: true }]);
      if (works) { B.teamEntryOptions(s2, { engine: works.id }); assert.deepEqual(P.__calls.pop(), ['entryDrivers', { season, works: true, manage: false }]); }
      const before = B.serialize(s2);
      const picked = { race: ['one', 'three'], reserve: null, years: { one: 2, three: 1 } };
      const pv = B.previewTeam(s2, formFor(B, s2, { engine: cust.id, drivers: picked }));
      assert.equal(pv.ok, true, pv.reason);
      assert.deepEqual(pv.form.drivers, picked, 'what the check accepted travels on the form'); assert.notEqual(pv.form.drivers, picked);
      assert.deepEqual(pv.lineup, [{ id: 'one', seat: 'race' }, { id: 'three', seat: 'race' }]); assert.equal(pv.lineupPay, 4.2e6);
      assert.ok(pv.money, 'the rehearsal runs with the picks on the form');
      const asked = P.__calls.find(c => c[0] === 'entryLineup');
      assert.deepEqual(asked, ['entryLineup', { season, works: false, manage: false }, picked]);
      const bad = B.previewTeam(s2, formFor(B, s2, { engine: cust.id, drivers: { race: ['one'] } }));
      assert.equal(bad.ok, false); assert.equal(bad.errors.drivers, 'Pick two race drivers.'); assert.equal(bad.reason, 'Pick two race drivers.');
      assert.equal(bad.form.drivers, null); assert.equal(bad.lineup, null); assert.equal(bad.lineupPay, 0); assert.equal(bad.money, null);
      const two = B.previewTeam(s2, formFor(B, s2, { engine: cust.id, name: 'x', drivers: { race: ['one'] } }));
      assert.equal(two.reason, two.errors.name, 'an earlier step is named first'); assert.equal(two.errors.drivers, 'Pick two race drivers.');
      assert.equal(B.serialize(s2), before, 'previews leave the career as it was');
      const r = B.foundTeam(JSON.parse(B.serialize(s2)), formFor(B, s2, { engine: cust.id, drivers: { race: ['one'] } })); B.bindTeams(s2);
      assert.equal(r.ok, false); assert.equal(r.errors.drivers, 'Pick two race drivers.');
    });
  } finally { rmSync(base, { recursive: true, force: true }); }
}

console.log(`\n${n} tests passed${skipped ? `, ${skipped} skipped` : ''}`);
