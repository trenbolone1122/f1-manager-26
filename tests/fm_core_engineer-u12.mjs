// F1 Manager 26, Update 12: a twelfth team (core). Run: node tests/fm_core_engineer-u12.mjs
// Covers the entry window, the form checks, founding in the off-season, in pre-season and inside the open first weekend, with the
// player running the team and with the game running it, two full seasons with 12 teams in the fast simulation, save and load, a
// career with 11 teams against the build of commit 9b65cf3, and founding on copies of the real saves in /tmp/u10 (skipped with a
// line when those files or the reference build are not on this machine).
import assert from 'node:assert/strict';
import { readFileSync, existsSync, mkdirSync, cpSync, rmSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import * as G from '../js/mgr/game.js';
import * as S from '../js/mgr/services.js';
import * as BOARD from '../js/mgr/board.js';
import * as CAR from '../js/mgr/car.js';
import * as PEOPLE from '../js/mgr/people.js';
import * as COMMERCIAL from '../js/mgr/commercial.js';
import { TEAMS, teamById, CUSTOM_TEAM_ID, MAX_TEAMS } from '../js/data/season.js';

G.setStrict(true);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ID = CUSTOM_TEAM_ID;
let n = 0; let skipped = 0;
const ok = (name, f) => { f(); n++; console.log('ok  ' + name); };
const skip = (name, why) => { skipped++; console.log(`--  ${name}: SKIPPED, ${why}`); };
const M = (x) => `$${(x / 1e6).toFixed(1)}M`;
const MODS = [CAR, PEOPLE, COMMERCIAL];
const fresh = (teamId = 'williams', seed = 11, name = 'Team Principal') => G.newGame({ manager: { name, cc: 'gb', background: 'engineer' }, teamId, seed });
const readAll = (st) => { for (const m of st.inbox) m.read = true; };
const manage = (st, mods = MODS) => { for (const m of mods) if (typeof m.autoManage === 'function') m.autoManage(st); };
const simAll = (st, g = G) => { for (const s of g.weekend(st).sessions) if (s.status !== 'done') g.simSession(st, s.id, { engine: 'fast' }); };
// Plays on with automatic decisions until `until(stop)` is true at a stop. Works with any build of the game (g, mods).
function play(st, until, g = G, mods = MODS) {
  for (let guard = 0; guard < 20000; guard++) {
    const r = g.advance(st, { maxDays: 7 }); manage(st, mods);
    if (!r.stop) continue;
    if (until(r)) return r;
    if (r.stop === 'decision') { if (r.dismissed) g.acceptOffer(st, g.jobOffers(st)[0].teamId); readAll(st); }
    else if (r.stop === 'weekend') { simAll(st, g); g.finishWeekend(st); readAll(st); }
    else if (r.stop === 'seasonEnd') g.endSeason(st);
    else if (r.stop === 'newSeason') { g.startNextSeason(st); manage(st, mods); }
  }
  throw new Error('the career did not reach the requested point');
}
const toOffseason = (st) => { play(st, (r) => r.stop === 'seasonEnd'); G.endSeason(st); readAll(st); return st; };
const formFor = (st, extra = {}) => {
  const o = G.teamEntryOptions(st); const title = o.titles.find(t => t.ok) || null;
  return { name: o.suggest.names[0], engine: o.engines.find(e => e.ok).id, title: title && title.brand, livery: { mode: 'auto', follow: title ? 'title' : 'name' }, manage: false, ...extra };
};
const roundTrip = (st, where) => { const a = G.serialize(st); const b = G.serialize(G.deserialize(a)); assert.equal(b === a, true, `${where}: save and load changed the career`); G.bindTeams(st); return a; };
const paceRank = (st, id) => S.teamIds(st).slice().sort((a, b) => G.teamPerf(st, b).pace - G.teamPerf(st, a).pace).indexOf(id) + 1;
const numbers = [];
const note = (label, st, extra = '') => { const t = st.teams[ID]; const p = t.finance.plan; numbers.push(`${label}: budget ${M(p.budget)}, owner funding ${M(p.funding)} a year, cash ${M(t.finance.cash)}, pace ${G.teamPerf(st, ID).pace.toFixed(1)} (rank ${paceRank(st, ID)} of ${S.teamIds(st).length})${extra}`); };
// The team record is whole: everything the departments and the screens read.
function assertTeam(st, form, where) {
  const t = st.teams[ID]; const def = (st.customTeams || [])[0];
  assert.ok(t && def && def.id === ID && def.custom === true, `${where}: record and definition`);
  assert.equal(teamById[ID], def, `${where}: registered`);
  assert.equal(S.teamDef(st, ID), def);
  assert.equal(S.teamIds(st).length, 12); assert.equal(S.teamIds(st)[11], ID, `${where}: the new team is last in the order`);
  for (const k of ['id', 'name', 'short', 'code', 'chassis', 'pu', 'color', 'color2', 'drivers', 'perf', 'sponsors', 'livery', 'since', 'principal']) assert.ok(def[k] != null, `${where}: def.${k}`);
  assert.match(def.code, /^[A-Z]{3}$/); assert.match(def.color, /^#[0-9A-F]{6}$/i); assert.match(def.color2, /^#[0-9A-F]{6}$/i);
  for (const k of ['base', 'secondary', 'accent']) assert.match(def.livery[k], /^#[0-9A-F]{6}$/i);
  assert.ok(t.custom === true && t.since === def.since && t.name === form.name && t.origName === form.name);
  assert.ok(t.engine && t.engine.supplier === form.engine && t.engine.works === false, `${where}: the engine deal is the one chosen`);
  assert.ok(t.facilities && t.car && Number.isFinite(G.teamPerf(st, ID).pace), `${where}: car and facilities`);
  const l = G.lineup(st, ID); assert.ok(l.length === 2 && l[0] && l[1] && l[0] !== l[1], `${where}: two race drivers`);
  for (const d of l) { assert.equal(st.drivers[d].team, ID); assert.ok(S.teamIds(st).filter(x => x !== ID).every(x => !G.lineup(st, x).includes(d)), `${where}: ${d} races for one team`); }
  assert.deepEqual(def.drivers, l);
  assert.ok(t.staff && t.staff.td && t.staff.aero && t.staff.sd && Array.isArray(t.staff.re), `${where}: staff in every role`);
  assert.ok(Array.isArray(t.academy) && Array.isArray(t.sponsors) && t.livery && t.livery.slots, `${where}: academy, partners, livery record`);
  if (form.title) { const d = t.sponsors.find(x => x.tier === 'title'); assert.ok(d && d.brand === form.title, `${where}: the title partner is the one chosen`); }
  const p = t.finance.plan; assert.ok(p && p.budget > 0 && p.funding > 0 && p.overheads > 0 && p.dev > 0 && p.ops > 0, `${where}: money plan`);
  // plain JSON: no undefined, no function, no number that JSON cannot carry
  const bad = []; (function walk(v, path) { if (typeof v === 'number' ? !Number.isFinite(v) : v === undefined || typeof v === 'function') bad.push(path); else if (v && typeof v === 'object') for (const k of Object.keys(v)) walk(v[k], path + '.' + k); })(st, 'state');
  assert.deepEqual(bad, [], `${where}: plain JSON`);
}

ok('the window: open from the season end until the first session of round 1, closed in between', () => {
  const st = fresh();
  assert.deepEqual(G.teamEntry(st), { ok: true, reason: '', season: 2026, teams: 11, opens: null });
  assert.equal(MAX_TEAMS, 12); assert.equal(TEAMS.length, 11);
  const notes = () => st.inbox.filter(m => /^m-entry-/.test(m.id));
  assert.equal(notes().length, 1); assert.equal(notes()[0].from, 'FIA'); assert.deepEqual(notes()[0].link, { screen: 'newteam', params: null }); assert.equal(notes()[0].decision, false);
  assert.equal(G.teamEntryNotice(st), null, 'one note per season');
  readAll(st);
  play(st, (r) => r.stop === 'weekend');
  assert.equal(st.phase, 'season'); assert.equal(st.round, 0); assert.ok(st.weekend);
  assert.equal(G.teamEntry(st).ok, true, 'the first weekend is open and nothing has been run');
  G.simSession(st, 'practice', { engine: 'fast' });
  let e = G.teamEntry(st); assert.equal(e.ok, false); assert.match(e.reason, /until the first session of the first race weekend/);
  assert.equal(G.previewTeam(st, {}).ok, false); assert.equal(G.foundTeam(st, {}).ok, false);
  simAll(st); G.finishWeekend(st); G.advance(st, { maxDays: 3 });
  assert.equal(G.teamEntry(st).ok, false, 'closed during the season');
  toOffseason(st);
  e = G.teamEntry(st); assert.deepEqual(e, { ok: true, reason: '', season: 2027, teams: 11, opens: null });
  assert.equal(notes().length, 2); assert.match(notes()[1].title, /twelfth team for 2027/);
  const sacked = G.deserialize(G.serialize(st)); sacked.board.status = 'dismissed';
  assert.equal(G.teamEntry(sacked).ok, false, 'a dismissed manager takes a job first');
  for (const m of st.inbox) assert.ok(!/[\u2014!]/.test(m.title + m.body) || !/^m-entry-/.test(m.id), 'plain copy in the FIA note');
});

ok('options and preview: shapes, every error, no change to the career', () => {
  const st = toOffseason(fresh('haas', 5, 'Jo Anne Carver'));
  const before = G.serialize(st);
  const o = G.teamEntryOptions(st);
  assert.equal(o.season, 2027); assert.deepEqual(o.follow, ['name', 'engine', 'title']); assert.deepEqual(o.finishes, ['gloss', 'matte']);
  assert.ok(o.engines.length >= 4 && o.engines.some(e => e.ok) && o.engines.every(e => e.id && e.name && typeof e.ok === 'boolean' && (e.ok || e.reason)), 'engine makers with a reason when they refuse');
  assert.ok(o.titles.length >= 40 && o.titles.every(t => t.brand && t.name && t.fee > 0 && t.years >= 1 && typeof t.ok === 'boolean'), `at least 40 title partners (${o.titles.length})`);
  const mine = new Set(); for (const id of S.teamIds(st)) for (const d of st.teams[id].sponsors || []) if (d.end >= 2027 && d.tier === 'title') mine.add(d.brand);
  assert.ok(o.titles.filter(t => t.ok).every(t => !mine.has(t.brand)), 'no brand that is title partner of a team already');
  assert.ok(o.designs.length >= 2 && o.designs.every(d => d.id && d.label && d.id !== 'real'));
  assert.ok(o.suggest.names.length >= 3 && o.suggest.names.every(x => /Carver/.test(x)), 'names come from the manager');
  assert.deepEqual(G.suggestTeamCode('Carver Grand Prix'), { code: 'CAR', short: 'Carver' });
  assert.deepEqual(G.suggestTeamCode('Team Néo Racing'), { code: 'NEO', short: 'Néo' });
  assert.deepEqual(G.suggestTeamCode(''), { code: '', short: '' });
  const good = formFor(st);
  let p = G.previewTeam(st, good);
  assert.equal(p.ok, true); assert.deepEqual(p.errors, {}); assert.equal(p.season, 2027);
  assert.ok(p.def.id === ID && p.def.custom && p.def.since === 2027 && p.def.chassis === `${p.def.code}01` && p.def.follow === 'title');
  assert.ok(p.visual && p.visual.id === ID && p.visual.livery.slots && p.visual.livery.partners.includes(good.title) && Array.isArray(p.visual.livery.board));
  assert.equal(JSON.stringify(G.previewTeam(st, good)), JSON.stringify(p), 'the same form gives the same team');
  const bad = (patch, key) => { const r = G.previewTeam(st, { ...good, ...patch }); assert.equal(r.ok, false, `${key} should fail`); assert.ok(r.errors[key] && r.reason, `${key}: ${JSON.stringify(r.errors)}`); assert.ok(r.def && r.visual, 'still something to show'); assert.ok(!/[\u2014!]/.test(r.errors[key])); };
  bad({ name: 'ab' }, 'name'); bad({ name: 'x'.repeat(41) }, 'name'); bad({ name: 'Bad <name>' }, 'name'); bad({ name: 'Ferrari' }, 'name'); bad({ name: st.teams.haas.name }, 'name');
  bad({ short: 'Haas' }, 'short'); bad({ short: 'x' }, 'short'); bad({ code: 'A1' }, 'code'); bad({ code: 'ABCD' }, 'code');
  bad({ engine: null }, 'engine'); bad({ engine: 'nobody' }, 'engine'); bad({ engine: o.engines.find(e => !e.ok).id }, 'engine');
  bad({ title: null }, 'title'); bad({ title: 'nobody' }, 'title');
  bad({ livery: { mode: 'auto', follow: 'weather' } }, 'livery'); bad({ livery: { mode: 'own', design: o.designs[0].id, colors: { base: 'red', secondary: '#FFFFFF', accent: '#000000' }, finish: 'gloss' } }, 'livery');
  bad({ livery: { mode: 'own', design: 'real', colors: { base: '#112233', secondary: '#FFFFFF', accent: '#000000' } } }, 'livery');
  p = G.previewTeam(st, { ...good, livery: { mode: 'own', design: o.designs[1].id, colors: { base: '#0b3d91', secondary: '#ffffff', accent: '#ffd100' }, finish: 'matte' } });
  assert.equal(p.ok, true); assert.deepEqual(p.def.livery, { base: '#0B3D91', secondary: '#FFFFFF', accent: '#FFD100', finish: 'matte', design: o.designs[1].id });
  assert.ok([p.def.livery.base, p.def.livery.secondary, p.def.livery.accent].includes(p.def.color), 'the team colour is one of the three');
  for (const follow of ['name', 'engine', 'title']) { const r = G.previewTeam(st, { ...good, livery: { mode: 'auto', follow } }); assert.equal(r.ok, true, follow); assert.equal(r.def.follow, follow); }
  assert.equal(G.serialize(st), before, 'preview changes nothing'); assert.equal(teamById[ID], undefined, 'preview registers nothing');
});

ok('prize money with 12 teams: the same pool, the last place paid, 11 teams as before', () => {
  for (const season of [2027, 2031]) {
    const eleven = Array.from({ length: 11 }, (_, i) => S.prizeFor(i + 1, season, null)); const twelve = Array.from({ length: 12 }, (_, i) => S.prizeFor(i + 1, season, null, 12));
    const a = eleven.reduce((x, y) => x + y, 0); const b = twelve.reduce((x, y) => x + y, 0);
    assert.ok(Math.abs(a - b) / a < 0.002, `pool ${M(a)} against ${M(b)}`);
    assert.ok(twelve[11] > 0 && twelve[11] < twelve[10] && twelve.every((v, i) => i === 0 || v <= twelve[i - 1]));
    for (let i = 0; i < 11; i++) { assert.ok(twelve[i] < eleven[i] && twelve[i] > eleven[i] * 0.93, `position ${i + 1} gives up a little`); assert.equal(S.prizeFor(i + 1, season, null, 11), eleven[i]); }
  }
});

ok('the money shown before confirming is the money the entry books: off-season, pre-season, open first weekend, both ways', () => {
  const KEYS = ['foundingCapital', 'entryFee', 'entryFeePaid', 'prizePaid', 'operations', 'openingCash', 'ownerFunding', 'prize', 'sponsors', 'budget', 'capped', 'costCap', 'engineFee', 'worksFunding', 'ownersLess', 'titleFee', 'playerCash', 'note'];
  const stages = {
    'off-season': () => toOffseason(fresh('alpine', 12)),
    'pre-season': () => { const st = toOffseason(fresh('alpine', 12)); play(st, (x) => x.stop === 'newSeason'); G.startNextSeason(st); manage(st); readAll(st); G.advance(st, { maxDays: 9 }); readAll(st); return st; },
    'open weekend': () => { const st = fresh('alpine', 12); readAll(st); play(st, (x) => x.stop === 'weekend'); return st; },
  };
  for (const [stage, make] of Object.entries(stages)) {
    const text = G.serialize(make());
    for (const mine of [false, true]) {
      const st = G.deserialize(text); const form = formFor(st, { manage: mine }); const o = G.teamEntryOptions(st);
      assert.equal(G.previewTeam(st, { ...form, name: '' }).money, null, 'no money plan for a form that is not complete');
      const before = G.serialize(st); const pv = G.previewTeam(st, form); const m = pv.money;
      assert.equal(pv.ok, true); assert.deepEqual(Object.keys(m), KEYS, `${stage}: the fields`);
      assert.equal(G.serialize(st), before, `${stage}: the rehearsal leaves the career alone`); assert.equal(teamById[ID], undefined); assert.equal(st.teams[ID], undefined); assert.equal(st.customTeams, undefined);
      for (const k of KEYS.slice(0, -1)) if (k !== 'entryFeePaid') assert.ok(Number.isFinite(m[k]) && m[k] >= 0 && Number.isInteger(m[k]), `${stage}: ${k} ${m[k]}`);
      assert.ok(m.note && !/[\u2014!]/.test(m.note) && m.note.includes('Alpine'));
      // the same entry on a career that never saw a preview
      const plain = G.deserialize(text); G.foundTeam(plain, form); const wanted = G.serialize(plain);
      G.bindTeams(st); const cash = Object.fromEntries(S.teamIds(st).map(id => [id, S.cash(st, id)]));
      const r = G.foundTeam(st, form); assert.equal(r.ok, true); assert.deepEqual(r.money, m, `${stage}: foundTeam reports the same plan`);
      const strip = (x) => x.replace(/"updated":\d+/g, '');
      assert.equal(strip(G.serialize(st)), strip(wanted), `${stage}: a preview before the entry changes nothing in it`);
      const t = st.teams[ID]; const p = t.finance.plan; const c = t.finance.season.costs; const inc = t.finance.season.income;
      assert.equal(S.cash(st, ID), m.openingCash, `${stage}: opening cash`);
      for (const id of Object.keys(cash)) assert.equal(S.cash(st, id), cash[id], `${stage}: ${id} pays nothing`);
      assert.equal(m.playerCash, 0); assert.equal(m.ownerFunding, Math.round(p.funding)); assert.equal(m.budget, Math.round(p.budget)); assert.equal(m.costCap, S.costCap(pv.season));
      assert.equal(m.prize, Math.round(S.prizeFor(12, pv.season, ID, 12))); assert.equal(m.entryFeePaid, stage !== 'off-season');
      assert.equal(m.engineFee, o.engines.find(e => e.id === form.engine).fee, `${stage}: the engine fee of the option row`);
      assert.equal(m.titleFee, form.title ? o.titles.find(x => x.brand === form.title).fee : 0, `${stage}: the title fee of the option row`);
      assert.equal(inc.funding, m.foundingCapital); assert.equal(Math.round(inc.prize || 0), m.prizePaid); assert.equal(Math.round(c.operations || 0), m.operations);
      assert.equal(Math.round(c.entry || 0), m.entryFeePaid ? m.entryFee : 0);
      assert.equal(m.operations > 0, stage === 'open weekend');
      if (stage === 'off-season') {
        // the entry fee comes with the season, like for every team; prize money as planned
        readAll(st); play(st, (x) => x.stop === 'newSeason'); G.startNextSeason(st);
        assert.equal(Math.round(st.teams[ID].finance.season.costs.entry), m.entryFee, 'off-season: the fee charged on 1 January is the one shown');
        assert.equal(st.teams[ID].finance.plan.prize, m.prize);
      }
      numbers.push(`money plan, ${stage}, ${mine ? 'run by the player' : 'run by the game'}: founding capital ${M(m.foundingCapital)}, entry fee ${M(m.entryFee)} (${m.entryFeePaid ? 'paid on the day' : 'due 1 January'}), prize paid ${M(m.prizePaid)}, operations ${M(m.operations)}, opening cash ${M(m.openingCash)}, owners ${M(m.ownerFunding)} a year, prize ${M(m.prize)}, partners ${M(m.sponsors)}, budget ${M(m.budget)}, cap ${M(m.costCap)}, engine ${M(m.engineFee)}, title ${M(m.titleFee)}`);
    }
  }
});

let winterRival = null;
ok('off-season, the game runs it: the team exists at once, joins the tables on 1 January, nobody else pays', () => {
  const st = toOffseason(fresh());
  const cash = Object.fromEntries(S.teamIds(st).map(id => [id, S.cash(st, id)])); const lineups = Object.fromEntries(S.teamIds(st).map(id => [id, G.lineup(st, id).slice()]));
  const taken = new Set(Object.values(st.drivers).filter(d => d.team).map(d => d.id)); const hired = new Set(Object.values(st.staff).filter(p => p.team).map(p => p.id));
  const form = formFor(st); const inboxBefore = st.inbox.length;
  const r = G.foundTeam(st, form);
  assert.deepEqual({ ...r, money: null }, { ok: true, teamId: ID, reason: '', money: null }); assert.equal(r.money.openingCash, S.cash(st, ID));
  assertTeam(st, form, 'winter rival');
  const t = st.teams[ID];
  assert.equal(st.teamId, 'williams'); assert.equal(t.isPlayer, false); assert.equal(t.since, 2027);
  for (const id of Object.keys(cash)) { assert.equal(S.cash(st, id), cash[id], `${id} cash`); assert.deepEqual(G.lineup(st, id), lineups[id], `${id} lineup`); }
  for (const d of [...G.lineup(st, ID), t.reserve].filter(Boolean)) assert.ok(!taken.has(d), `${d} was a free agent`);
  for (const p of [t.staff.tp, t.staff.td, t.staff.aero, t.staff.sd, ...t.staff.re].filter(Boolean)) assert.ok(!hired.has(p), `${p} was free`);
  assert.ok(t.staff.tp, 'a principal when the game runs it');
  const prof = S.teamProfile(ID); const smallest = Math.min(...TEAMS.map(x => S.teamProfile(x.id).budget));
  assert.equal(prof.budget, smallest, 'sized like the smallest real team');
  assert.equal(t.finance.cash, Math.round(prof.cash0 * S.inflation(2027) / 1e5) * 1e5, 'opening cash');
  assert.equal(t.finance.plan.prize, 0, 'no prize money before the season it races in'); assert.equal(t.finance.plan.entry, 2027);
  assert.ok(Math.abs(t.finance.plan.budget - smallest * S.inflation(2027)) < 1e6);
  assert.equal(S.onGrid(st, ID), false); assert.equal(S.gridIds(st).length, 11); assert.equal(G.standings(st).constructors.length, 11, 'the 2026 tables keep 11 teams');
  assert.equal(S.constructorsPos(st, ID), 12); assert.equal(BOARD.expectation(st, ID), 12);
  assert.equal(paceRank(st, ID), 12, 'the slowest car');
  const added = st.inbox.slice(inboxBefore); assert.ok(added.some(m => m.from === 'FIA' && /Entry accepted/.test(m.title) && /shared between 12 teams/.test(m.body)) && added.some(m => m.from === 'Paddock' && /joins Formula 1 in 2027 as the twelfth team/.test(m.title)));
  for (const m of added) assert.ok(!/[\u2014!]/.test(m.title + m.body), 'plain copy');
  assert.deepEqual(G.teamEntry(st), { ok: false, reason: 'The grid is full: 12 teams.', season: 2027, teams: 12, opens: null });
  assert.equal(G.foundTeam(st, { ...form, name: 'Another Team' }).ok, false, 'one team per career');
  assert.equal(G.seasonSummary(st).prize.teams, 12); assert.equal(G.seasonSummary(st).prize.amount, S.prizeFor(G.seasonSummary(st).prize.pos, 2027, 'williams', 12));
  note('off-season, run by the game, on the day', st);
  roundTrip(st, 'winter rival, the day of the entry');
  play(st, (x) => x.stop === 'newSeason'); G.startNextSeason(st); manage(st);
  assert.equal(st.season, 2027); assert.equal(S.onGrid(st, ID), true);
  assert.equal(G.standings(st).constructors.length, 12); assert.equal(G.standings(st).drivers.length, 24);
  assert.equal(t.finance.plan.prize, Math.round(S.prizeFor(12, 2027, ID, 12))); assert.equal(t.finance.plan.entry, undefined);
  assert.ok(t.finance.season.costs.entry > 0, 'entry fee on 1 January');
  assert.equal(st.teams.williams.finance.plan.prize, Math.round(S.prizeFor(st.teams.williams.form.lastPos, 2027, 'williams', 12)), 'everyone is paid from a pool for 12');
  note('off-season, run by the game, 1 January', st);
  roundTrip(st, 'winter rival, 1 January');
  winterRival = st;
});

let winterPlayer = null;
ok('off-season, the player runs it: moved like a job offer, the old team gets a principal, objectives come with the season', () => {
  const st = toOffseason(fresh());
  const form = formFor(st, { manage: true, name: 'Northgate Racing', short: 'Northgate', code: 'NGR', livery: { mode: 'auto', follow: 'name' } });
  const r = G.foundTeam(st, form);
  assert.equal(r.ok, true); assertTeam(st, form, 'winter player');
  const t = st.teams[ID];
  assert.equal(st.teamId, ID); assert.equal(t.isPlayer, true); assert.equal(st.teams.williams.isPlayer, false);
  assert.ok(st.teams.williams.staff.tp, 'the old team has a principal'); assert.ok(!t.staff.tp, 'the manager is the principal of the new one');
  assert.equal(st.customTeams[0].principal, st.manager.name); assert.equal(st.customTeams[0].code, 'NGR'); assert.equal(st.customTeams[0].follow, 'name');
  const hist = st.manager.teamHistory; assert.equal(hist[hist.length - 1].teamId, ID); assert.equal(hist[hist.length - 2].to, 2026);
  assert.deepEqual(st.board.objectives, []); assert.equal(st.board.since, 2027); assert.equal(st.board.status, 'ok'); assert.deepEqual(st.board.offers, []);
  assert.ok(st.inbox.some(m => m.from === 'Board' && m.title === 'Welcome to Northgate Racing' && /the team you entered/.test(m.body)) && st.inbox.some(m => m.from === 'Finance' && /founding capital/.test(m.body)));
  const meta = G.saveMeta(st); assert.ok(meta.teamId === ID && meta.custom === true && meta.code === 'NGR' && meta.color === t.color && meta.color2 === t.color2 && meta.team === 'Northgate');
  { const lv = st.customTeams[0].livery; assert.deepEqual(meta.badge, [lv.base, lv.secondary, lv.accent], 'the save line carries the three paints of the entry for the badge'); assert.ok(meta.badge.every(x => /^#[0-9A-Fa-f]{6}$/.test(x))); }
  assert.ok(G.financeForecast(st) && Number.isFinite(S.capRoom(st)) && Number.isFinite(S.cash(st)));
  note('off-season, run by the player, on the day', st);
  roundTrip(st, 'winter player, the day of the entry');
  readAll(st); play(st, (x) => x.stop === 'newSeason'); G.startNextSeason(st); manage(st);
  const objs = G.objectives(st); assert.equal(objs[0].text, 'Establish the team on the grid'); assert.equal(objs[0].target, 12); assert.equal(objs[1].text, 'Score 1 point');
  const p = t.finance.plan; assert.equal(p.prize, Math.round(S.prizeFor(12, 2027, ID, 12)));
  assert.ok(Math.abs(p.budget - S.teamProfile(ID).budget * S.inflation(2027)) < 1e6, 'the first plan is not moved by inflation twice');
  note('off-season, run by the player, 1 January', st);
  roundTrip(st, 'winter player, 1 January');
  winterPlayer = st;
});

let preRival = null; let prePlayer = null;
ok('pre-season, both ways: on the grid at once, entry fee paid, objectives set for the player', () => {
  for (const mine of [false, true]) {
    const st = toOffseason(fresh('haas', 7)); play(st, (x) => x.stop === 'newSeason'); G.startNextSeason(st); manage(st); readAll(st);
    G.advance(st, { maxDays: 20 }); readAll(st);
    assert.equal(st.phase, 'preseason'); assert.deepEqual(G.teamEntry(st), { ok: true, reason: '', season: 2027, teams: 11, opens: null });
    const cash = Object.fromEntries(S.teamIds(st).map(id => [id, S.cash(st, id)]));
    const form = formFor(st, { manage: mine, livery: { mode: 'auto', follow: 'engine' } });
    assert.equal(G.foundTeam(st, form).ok, true); assertTeam(st, form, 'pre-season');
    const t = st.teams[ID];
    for (const id of Object.keys(cash)) assert.equal(S.cash(st, id), cash[id]);
    assert.equal(t.since, 2027); assert.equal(S.onGrid(st, ID), true);
    assert.equal(G.standings(st).constructors.length, 12); assert.equal(G.standings(st).drivers.length, 24);
    assert.ok(t.finance.season.costs.entry > 0 && t.finance.plan.prize === Math.round(S.prizeFor(12, 2027, ID, 12)) && t.finance.plan.entry === undefined);
    assert.equal(st.teamId, mine ? ID : 'haas');
    if (mine) { const objs = G.objectives(st); assert.equal(objs[0].text, 'Establish the team on the grid'); assert.ok(st.teams.haas.staff.tp); }
    note(`pre-season (${st.date}), ${mine ? 'run by the player' : 'run by the game'}`, st);
    roundTrip(st, 'pre-season, the day of the entry');
    if (mine) prePlayer = st; else preRival = st;
  }
  // the first career season, on its first day: nothing from before the career is booked for the new team on load
  const st = fresh('haas', 3); const form = formFor(st);
  assert.equal(G.foundTeam(st, form).ok, true); assertTeam(st, form, 'first day of the career');
  assert.equal(st.teams[ID].finance.season.pre, undefined); roundTrip(st, 'first day of the career');
});

ok('inside the open first weekend: 24 cars from the first session, qualifying 24 to 17 to 10', () => {
  for (const mine of [false, true]) {
    const st = fresh('audi', 9); readAll(st); play(st, (x) => x.stop === 'weekend');
    const w0 = JSON.stringify(st.weekend); const form = formFor(st, { manage: mine });
    assert.equal(G.foundTeam(st, form).ok, true); assertTeam(st, form, 'open weekend');
    assert.equal(JSON.stringify(st.weekend), w0, 'the weekend object keeps no grid, so nothing in it changes');
    assert.ok(st.teams[ID].finance.season.costs.operations > 0, 'the trip is paid for');
    assert.equal(G.sessionConfig(st, 'practice').entries.length, 24); assert.equal(Object.keys(G.sessionConfig(st, 'practice').teams).length, 12);
    assert.deepEqual(G.weekend(st).playerDrivers, G.lineup(st, mine ? ID : 'audi'));
    const pr = G.simSession(st, 'practice', { engine: 'fast' }); assert.equal(pr.classification.length, 24);
    const q = G.simSession(st, 'quali', { engine: 'fast' }); const c = q.classification;
    assert.equal(c.length, 24); assert.equal(c.filter(x => x.q1 != null).length, 24); assert.equal(c.filter(x => x.q2 != null).length, 17); assert.equal(c.filter(x => x.q3 != null).length, 10);
    const race = G.simSession(st, 'race', { engine: 'fast' }); assert.equal(race.classification.length, 24); assert.equal(new Set(race.classification.map(x => x.driverId)).size, 24);
    assert.equal(G.finishWeekend(st).ok !== false, true); assert.equal(st.round, 1);
    assert.equal(G.standings(st).constructors.length, 12); assert.equal(G.standings(st).drivers.length, 24);
    roundTrip(st, 'after the first weekend with 24 cars');
  }
});

ok('two full seasons with 12 teams in the fast simulation, four ways, saved and loaded unchanged', () => {
  for (const [label, st] of [['off-season, run by the game', winterRival], ['off-season, run by the player', winterPlayer], ['pre-season, run by the game', preRival], ['pre-season, run by the player', prePlayer]]) {
    assert.ok(st, label); G.bindTeams(st); readAll(st);
    const out = [];
    for (let k = 0; k < 2; k++) {
      play(st, (x) => x.stop === 'seasonEnd');
      const sum = G.endSeason(st); const row = sum.table.constructors.find(x => x.id === ID);
      assert.equal(sum.table.constructors.length, 12); assert.equal(sum.table.drivers.length >= 24, true); assert.ok(row && row.pos >= 1 && row.pos <= 12);
      const t = st.teams[ID]; assert.equal(t.form.seasons, k + 1); assert.equal(t.form.lastPos, row.pos); assert.ok(t.finance.cash > -40e6, `cash ${M(t.finance.cash)}`);
      assert.equal(st.teams[ID].finance.plan.prize, Math.round(S.prizeFor(k === 0 ? 12 : out[0].pos, st.season, ID, 12)), 'paid for the place it finished in');
      for (const id of S.teamIds(st)) { const l = G.lineup(st, id); assert.ok(l.length === 2 && l[0] && l[1] && l[0] !== l[1], `${id} lineup`); assert.ok(Number.isFinite(st.teams[id].finance.cash)); }
      assert.equal(new Set(S.teamIds(st).flatMap(id => G.lineup(st, id))).size, 24, 'no driver races for two teams');
      const text = roundTrip(st, `${label}, end of ${st.season}`); assert.ok(text.length < 1.5e6, 'save size');
      out.push({ season: st.season, pos: row.pos, points: row.points, pace: G.teamPerf(st, ID).pace, cash: t.finance.cash, income: S.seasonIncome(st, ID), costs: S.seasonCosts(st, ID), player: sum.team.pos, grade: sum.review && sum.review.grade });
      readAll(st);
      if (k === 0) { play(st, (x) => x.stop === 'newSeason'); G.startNextSeason(st); manage(st); assert.equal(G.standings(st).constructors.length, 12); readAll(st); }
    }
    const hof = G.hallOfFame(st); assert.ok(hof && hof.manager);
    numbers.push(`${label}: ${out.map(o => `${o.season} P${o.pos}, ${o.points} pts, pace ${o.pace.toFixed(1)}, income ${M(o.income)}, costs ${M(o.costs)}, cash ${M(o.cash)}${st.teamId === ID ? `, board grade ${o.grade}` : ''}`).join(' | ')}`);
  }
});

ok('board: a new team is asked for a place on the grid, then judged like the others', () => {
  const st = winterPlayer; G.bindTeams(st);
  assert.equal(st.teamId, ID); assert.equal(st.teams[ID].form.seasons, 2);
  assert.ok(BOARD.expectation(st, ID) <= 12 && BOARD.expectation(st, ID) >= 10);
  for (const id of S.teamIds(st)) if (id !== ID) assert.ok(BOARD.expectation(st, id) <= 11, 'no real team is asked to finish last');
  st.teams[ID].form.seasons = 3; assert.ok(BOARD.expectation(st, ID) <= 11); st.teams[ID].form.seasons = 2;
  assert.ok(st.records && JSON.stringify(st.records).length > 2);
});

ok('save and load: the definition travels with the career and is known by id only while that career is in use', () => {
  const text = G.serialize(winterRival);
  const eleven = fresh('ferrari', 2); assert.equal(teamById[ID], undefined, 'a new career is the real grid');
  assert.equal(G.teamVisual(winterRival, ID).name, winterRival.teams[ID].name, 'the paint still answers from the career');
  assert.match(G.teamVisual(winterRival, ID).livery.base, /^#[0-9A-F]{6}$/i); assert.equal(G.teamName(winterRival, ID).short, winterRival.teams[ID].short);
  const back = G.deserialize(text); assert.equal(teamById[ID].name, back.teams[ID].name); assert.equal(G.serialize(back), text);
  G.deserialize(G.serialize(eleven)); assert.equal(teamById[ID], undefined, 'loading an 11 team career forgets it');
  const copy = G.copyCareer(back, 'Copy'); assert.equal(copy.customTeams[0].id, ID); assert.notEqual(copy.customTeams, back.customTeams);
  G.bindTeams(back); assert.equal(teamById[ID], back.customTeams[0]);
  // The two seasons played above are the simulation's own: a manager dismissed on the way takes the first offer, which can be the new team.
  const meta = G.saveMeta(back); const moved = back.teamId === ID;
  if (moved) { const h = back.manager.teamHistory || []; numbers.push(`off-season, run by the game: the manager was dismissed by ${(h[h.length - 2] || {}).teamId} and joined the twelfth team in ${(h[h.length - 1] || {}).from}`); assert.equal(meta.custom, true, 'the save line follows the manager to the new team'); }
  else { assert.equal(meta.custom, undefined, 'a rival founded team leaves the save line alone'); assert.equal(meta.badge, undefined); }
});

ok('a failed entry leaves the career exactly as it was', () => {
  const st = toOffseason(fresh('alpine', 4)); const form = formFor(st, { manage: true });
  const board = st.board; st.board = null;   // the move to the new team cannot work without a board record
  const before = G.serialize(st); const err = console.error; console.error = () => {};
  G.setStrict(false); let r; try { r = G.foundTeam(st, form); } finally { G.setStrict(true); console.error = err; }
  assert.equal(r.ok, false); assert.equal(r.teamId, null); assert.ok(r.reason && !/[\u2014!]/.test(r.reason));
  assert.equal(G.serialize(st), before); assert.equal(teamById[ID], undefined); assert.equal(st.teams[ID], undefined); assert.equal(st.customTeams, undefined);
  st.board = board; assert.equal(G.foundTeam(st, form).ok, true, 'and it works once the career is whole');
});

// ---------- against the build of commit 9b65cf3 ----------
// The reference is the frozen copy of that commit (or git). The comparison uses the reference with the core files of this tree laid
// over it, so that it speaks for the core alone whatever the departments change in the same update.
const CORE = ['js/mgr/services.js', 'js/mgr/game.js', 'js/mgr/board.js', 'js/cloud.js', 'js/data/season.js'];
function reference() {
  const frozen = '/home/user/workspace/f1-manager-26-u10'; const base = join(tmpdir(), `fm-u12-${process.pid}`);
  rmSync(base, { recursive: true, force: true }); mkdirSync(join(base, 'old'), { recursive: true }); mkdirSync(join(base, 'new'), { recursive: true });
  try {
    if (existsSync(join(frozen, 'js/mgr/game.js'))) cpSync(join(frozen, 'js'), join(base, 'old/js'), { recursive: true });
    else execSync(`git archive 9b65cf3 js | tar -x -C "${join(base, 'old')}"`, { cwd: ROOT, stdio: 'pipe' });
  } catch (e) { rmSync(base, { recursive: true, force: true }); return null; }
  cpSync(join(base, 'old/js'), join(base, 'new/js'), { recursive: true });
  for (const f of CORE) cpSync(join(ROOT, f), join(base, 'new', f));
  return base;
}
const load = async (root) => ({ G: await import(pathToFileURL(join(root, 'js/mgr/game.js')).href), mods: [await import(pathToFileURL(join(root, 'js/mgr/car.js')).href), await import(pathToFileURL(join(root, 'js/mgr/people.js')).href), await import(pathToFileURL(join(root, 'js/mgr/commercial.js')).href)] });
// What must be the same: everything, apart from the FIA notes and the old messages they displace in an inbox of fixed length.
// Update 15 words the board's lines after the player's post (chief executive, with or without the team principal's job). The old
// lines are read in the new wording, so the comparison still covers every message and every log entry.
const TITLE = 'CEO and team principal';
const reword = (text) => text
  .replace(/Your time as Team Principal ends here\./g, `Your time as ${TITLE} ends here.`)
  .replace(/has been in touch about its Team Principal role\./g, 'has been in touch about running the team.')
  .replace(/have been in touch about their Team Principal roles\./g, 'have been in touch about running their teams.')
  .replace(/parts company with Team Principal ([^"]*)"/g, `parts company with $1, its ${TITLE}"`)
  .replace(/The team is looking for a new Team Principal for next season\./g, 'The team wants you to run it next season.')
  .replace(/Both teams are looking for a new Team Principal for next season\./g, 'Both teams want you to run them next season.')
  .replace(/You are the new Team Principal\./g, `You are the new ${TITLE}.`)
  .replace(/You are Team Principal of the team you entered\./g, `You are ${TITLE} of the team you entered.`)
  .replace(/ names ([^"]*) as Team Principal"/g, ` names $1 as ${TITLE}"`);
function same(a, b, where) {
  const strip = (st) => { const o = JSON.parse(reword(JSON.stringify(st))); const notes = o.inbox.filter(m => /^m-entry-/.test(m.id)).length; o.inbox = Object.fromEntries(o.inbox.filter(m => !/^m-entry-/.test(m.id)).map(m => [m.id, m])); delete o.teamEntryNote; if (o.meta) o.meta.updated = 0; return { o, notes }; };
  const x = strip(a); const y = strip(b);
  const gone = Object.keys(x.o.inbox).filter(k => !y.o.inbox[k]); const extra = Object.keys(y.o.inbox).filter(k => !x.o.inbox[k]);
  assert.equal(x.notes, 0); assert.deepEqual(extra, [], `${where}: no other new message`); assert.ok(gone.length <= y.notes, `${where}: ${gone.length} messages gone for ${y.notes} notes`);
  for (const k of gone) delete x.o.inbox[k];
  assert.deepEqual(y.o, x.o, `${where}: the career differs from 9b65cf3`);
  return y.notes;
}
const base = reference();
if (!base) skip('an 11 team career against 9b65cf3', 'neither the frozen copy nor git has that commit here');
else {
  const OLD = await load(join(base, 'old')); const NEW = await load(join(base, 'new'));
  OLD.G.setStrict(true); NEW.G.setStrict(true);
  const career = (B, teamId, seed, seasons) => {
    const st = B.G.newGame({ manager: { name: 'Team Principal', cc: 'gb', background: 'engineer' }, teamId, seed }); st.meta.id = 'fixed'; st.meta.created = 0;
    manage(st, B.mods); let k = 0;
    play(st, (r) => { if (r.stop !== 'seasonEnd') return false; B.G.endSeason(st); return ++k >= seasons; }, B.G, B.mods);
    return st;
  };
  ok('a career with 11 teams plays exactly as at 9b65cf3 (same seed, same results; core files over the frozen build)', () => {
    for (const [teamId, seed, seasons] of [['haas', 26, 2], ['mclaren', 5, 2]]) {
      const a = career(OLD, teamId, seed, seasons); const b = career(NEW, teamId, seed, seasons);
      const notes = same(a, b, `${teamId} seed ${seed}`);
      assert.equal(notes >= 1 && notes <= seasons + 1, true); assert.equal(b.customTeams, undefined); assert.equal(Object.keys(b.teams).length, 11);
      assert.deepEqual(b.results, a.results); assert.deepEqual(b.standings, a.standings); assert.deepEqual(b.rng, a.rng);
    }
  });
  const SAVES = ['TEST0001', 'TEST0002', 'TEST0003', 'TEST0004', 'TEST0001-mar05'].map(c => [c, `/tmp/u10/save-${c}.json`]).filter(([, f]) => existsSync(f));
  if (!SAVES.length) skip('the real saves', 'no copies in /tmp/u10');
  else {
    ok(`the real saves load as at 9b65cf3 and play on the same with no team founded (${SAVES.map(s => s[0]).join(', ')})`, () => {
      for (const [code, file] of SAVES) {
        const text = readFileSync(file, 'utf8');
        const a = OLD.G.deserialize(text); const b = NEW.G.deserialize(text);
        const notes = same(a, b, `${code} on load`);
        assert.equal(notes, NEW.G.teamEntry(b).ok ? 1 : 0, `${code}: one FIA note when the window is open`);
        assert.equal(NEW.G.serialize(NEW.G.deserialize(NEW.G.serialize(b))), NEW.G.serialize(b), `${code}: loads unchanged the second time`);
        const until = code === 'TEST0001-mar05' ? 2 : 1; let k = 0;   // the user's career: the rest of 2027 and all of 2028
        const run = (B, st) => { k = 0; if (st.weekend) { simAll(st, B.G); B.G.finishWeekend(st); readAll(st); } play(st, (r) => { if (r.stop !== 'seasonEnd') return false; B.G.endSeason(st); return ++k >= until; }, B.G, B.mods); };
        run(OLD, a); run(NEW, b);
        same(a, b, `${code} played on to the end of ${b.season}`);
        assert.deepEqual(b.results, a.results);
      }
    });
    ok('founding on a copy of each real save', () => {
      for (const [code, file] of SAVES) {
        const text = readFileSync(file, 'utf8'); const probe = G.deserialize(text); const can = G.teamEntry(probe);
        if (code === 'TEST0002') {
          assert.equal(can.ok, false, 'round 1 has been run'); const before = G.serialize(probe);
          assert.equal(G.foundTeam(probe, { name: 'Late Entry Racing' }).ok, false); assert.equal(G.serialize(probe), before); continue;
        }
        assert.equal(can.ok, true, `${code}: ${can.reason}`);
        for (const mine of [false, true]) {
          const st = G.deserialize(text); const from = st.teamId; const cash = Object.fromEntries(S.teamIds(st).map(id => [id, S.cash(st, id)])); const lineups = Object.fromEntries(S.teamIds(st).map(id => [id, G.lineup(st, id).slice()]));
          const form = formFor(st, { manage: mine });
          assert.equal(G.foundTeam(st, form).ok, true); assertTeam(st, form, code);
          for (const id of Object.keys(cash)) { assert.equal(S.cash(st, id), cash[id], `${code}: ${id} cash`); assert.deepEqual(G.lineup(st, id), lineups[id], `${code}: ${id} lineup`); }
          assert.equal(st.teamId, mine ? ID : from); if (mine) assert.ok(st.teams[from].staff.tp, `${code}: ${from} has a principal`);
          note(`save ${code} (${st.date}, ${st.phase}), ${mine ? 'run by the player' : 'run by the game'}`, st, `, name ${st.teams[ID].name}, engine ${st.teams[ID].engine.supplier}, drivers ${G.lineup(st, ID).join(' and ')}`);
          roundTrip(st, `${code}, the day of the entry`);
          if (!st.weekend) { readAll(st); play(st, (r) => r.stop === 'weekend'); }
          assert.equal(st.weekend.round, 1);
          assert.equal(G.simSession(st, 'practice', { engine: 'fast' }).classification.length, 24);
          const c = G.simSession(st, 'quali', { engine: 'fast' }).classification;
          assert.deepEqual([c.length, c.filter(x => x.q2 != null).length, c.filter(x => x.q3 != null).length], [24, 17, 10], `${code}: qualifying 24 to 17 to 10`);
          assert.equal(G.simSession(st, 'race', { engine: 'fast' }).classification.length, 24);
          G.finishWeekend(st); readAll(st); roundTrip(st, `${code}, after round 1`);
          if (code !== 'TEST0001-mar05') continue;
          // the user's career as it stands today: the rest of 2027 and all of 2028
          const out = [];
          for (let k = 0; k < 2; k++) {
            play(st, (r) => r.stop === 'seasonEnd'); const sum = G.endSeason(st); const row = sum.table.constructors.find(x => x.id === ID);
            assert.equal(sum.table.constructors.length, 12); out.push(`${st.season} P${row.pos}, ${row.points} pts, cash ${M(st.teams[ID].finance.cash)}${mine ? `, board grade ${sum.review && sum.review.grade}` : `, ${G.teamName(st, st.teamId).short} P${sum.team.pos}`}`);
            roundTrip(st, `${code}, end of ${st.season}`); readAll(st);
            if (k === 0) { play(st, (r) => r.stop === 'newSeason'); G.startNextSeason(st); manage(st); readAll(st); }
          }
          numbers.push(`save ${code}, ${mine ? 'run by the player' : 'run by the game'}: ${out.join(' | ')}`);
        }
      }
    });
  }
  rmSync(base, { recursive: true, force: true });
}

console.log('\nThe new team in these runs:'); for (const l of numbers) console.log('  ' + l);
console.log(`\n${n} tests passed${skipped ? `, ${skipped} skipped` : ''}`);
