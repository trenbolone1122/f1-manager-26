// Update 12 (fm_shell_builder): the UI kit and a founded twelfth team.
// Run: node tests/fm_shell_builder-u12.mjs      (no browser; the kit's lookups are plain functions)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as kit from '../js/ui/kit.js';
import * as ASSETS from '../js/data/assets.js';
import { TEAMS, teamById, CUSTOM_TEAM_ID, isRealTeam } from '../js/data/season.js';
import * as G from '../js/mgr/game.js';
import * as S from '../js/mgr/services.js';
import * as PAINT from '../js/livery-slots.js';

const root = fileURLToPath(new URL('..', import.meta.url));
let n = 0; const ok = (name, fn) => { fn(); n++; console.log('ok', name); };
const fresh = (teamId = 'astonmartin') => G.newGame({ manager: { name: 'Test Principal', cc: 'us', background: 'commercial' }, teamId, seed: 7 });
const fixture = (name) => G.deserialize(fs.readFileSync(`${root}dev/fixtures/${name}.json`, 'utf8'));
// the first valid entry the game offers, the way the screen fills the form
function formFor(st, manage) {
  const o = G.teamEntryOptions(st); const eng = o.engines.find((e) => e.ok); const ttl = o.titles.find((t) => t.ok) || null;
  const name = o.suggest.names[0] || 'Test Grand Prix';
  return { name, short: '', code: '', engine: eng.id, title: ttl ? ttl.brand : null, livery: { mode: 'auto', follow: 'name' }, manage };
}

ok('a career that never founds a team: 11 teams, nothing registered, every team as in the season data', () => {
  const st = fresh(); kit.bindState(st);
  assert.equal(TEAMS.length, 11); assert.equal(teamById[CUSTOM_TEAM_ID], undefined);
  assert.equal(Object.keys(st.teams).length, 11); assert.equal(st.customTeams === undefined || st.customTeams.length === 0, true);
  for (const t of TEAMS) { assert.equal(kit.teamLogoUrl(t.id), ASSETS.TEAM_LOGO[st.teams[t.id].logo || t.id]); assert.equal(kit.teamInfo(t.id).name, st.teams[t.id].name); }
  kit.bindState(null);
});

ok('an unknown team id answers: a name, colours, no logo for a real id that is not there, a badge for the founded id', () => {
  kit.bindState(null);
  const i = kit.teamInfo(CUSTOM_TEAM_ID); assert.equal(i.id, CUSTOM_TEAM_ID); assert.match(i.color, /^#[0-9a-f]{6}$/i); assert.match(i.color2, /^#[0-9a-f]{6}$/i);
  const el = kit.teamInfo('nosuchteam'); assert.equal(el.short, 'nosuchteam');
});

ok('the preview of an entry: a badge for the definition that is not registered yet', () => {
  const st = fixture('preseason'); kit.bindState(st);
  assert.equal(G.teamEntry(st).ok, true);
  const p = G.previewTeam(st, formFor(st, true)); assert.equal(p.ok, true, p.reason);
  assert.equal(teamById[CUSTOM_TEAM_ID], undefined, 'the preview registers nothing');
  const url = kit.teamLogoUrl(CUSTOM_TEAM_ID, { record: p.def }); assert.match(url, /^data:image\/svg\+xml/);
  const other = G.previewTeam(st, { ...formFor(st, true), name: 'Another Name Racing' });
  assert.notEqual(kit.teamLogoUrl(CUSTOM_TEAM_ID, { record: other.def }), url, 'another code or colour is another badge');
  assert.equal(Object.keys(st.teams).length, 11);
  kit.bindState(null);
});

for (const manage of [true, false]) {
  ok(`founding a team (${manage ? 'the player runs it' : 'a rival'}): the kit knows it by id, the badge is drawn, real teams are untouched`, () => {
    const st = fixture('preseason'); kit.bindState(st); const before = st.teamId; const form = formFor(st, manage);
    const r = G.foundTeam(st, form); assert.equal(r.ok, true, r.reason); assert.equal(r.teamId, CUSTOM_TEAM_ID);
    kit.bindState(st);
    assert.equal(st.teamId, manage ? CUSTOM_TEAM_ID : before);
    assert.equal(S.teamIds(st).length, 12); assert.equal(TEAMS.length, 11);
    const def = st.customTeams[0]; const i = kit.teamInfo(CUSTOM_TEAM_ID);
    assert.equal(i.name, form.name); assert.equal(i.short, def.short); assert.equal(i.code, def.code); assert.equal(i.color, st.teams[CUSTOM_TEAM_ID].color);
    assert.match(kit.teamLogoUrl(CUSTOM_TEAM_ID), /^data:image\/svg\+xml/);
    assert.equal(kit.teamLogoUrl(CUSTOM_TEAM_ID), PAINT.teamBadge(def), 'the badge in the screens is the one on the car and the kit');
    for (const on of ['light', 'white']) assert.match(kit.teamLogoUrl(CUSTOM_TEAM_ID, { on }), /^data:image\/svg\+xml/);
    for (const t of TEAMS) assert.equal(kit.teamLogoUrl(t.id), ASSETS.TEAM_LOGO[st.teams[t.id].logo || t.id]);
    assert.equal(G.teamEntry(st).ok, false); assert.match(G.teamEntry(st).reason, /\S/);
    // both tables carry the team and its two drivers
    const table = G.standings(st); assert.equal(table.constructors.length, 12); assert.equal(table.drivers.length >= 24, true);
    for (const row of table.constructors) assert.ok(kit.teamInfo(row.id).short);
    // a saved copy brings the team back, and another career forgets it
    const again = G.deserialize(G.serialize(st)); kit.bindState(again); assert.equal(kit.teamInfo(CUSTOM_TEAM_ID).name, form.name);
    kit.bindState(fresh()); assert.equal(teamById[CUSTOM_TEAM_ID], undefined, 'a career with 11 teams has no twelfth registered');
    assert.equal(kit.teamInfo(CUSTOM_TEAM_ID).name, CUSTOM_TEAM_ID);
    kit.bindState(null);
  });
}

ok('the saves list line of a career at the founded team: name, colours and badge without loading the career', () => {
  const st = fixture('preseason'); const form = formFor(st, true); assert.equal(G.foundTeam(st, form).ok, true);
  const meta = G.saveMeta(st); kit.bindState(null);
  assert.equal(meta.teamId, CUSTOM_TEAM_ID); assert.equal(isRealTeam(meta.teamId), false);
  const rec = kit.savedTeam(meta); const i = kit.teamInfo(meta.teamId, rec);
  assert.equal(i.name, meta.team); assert.equal(i.color.toLowerCase(), st.teams[CUSTOM_TEAM_ID].color.toLowerCase());
  assert.equal(rec.code, st.customTeams[0].code);
  assert.match(kit.teamLogoUrl(meta.teamId, { record: rec }), /^data:image\/svg\+xml/);
  // with the three paints on the line the badge is the one in the career
  const d = st.customTeams[0]; const withPaints = kit.savedTeam({ ...meta, badge: [d.livery.base, d.livery.secondary, d.livery.accent] });
  assert.equal(kit.teamLogoUrl(meta.teamId, { record: withPaints }), PAINT.teamBadge(d));
  assert.equal(kit.savedTeam({ ...meta, badge: ['red', '#fff', 7] }).livery, undefined, 'paints that are not three hex colours are ignored');
  // a line of a career at a real team is read as before
  const real = G.saveMeta(fresh('williams')); assert.deepEqual(kit.savedTeam(real), { short: real.team });
  assert.equal(kit.teamLogoUrl('williams', { record: kit.savedTeam(real) }), ASSETS.TEAM_LOGO.williams);
});

ok('twelve team fixtures: every row of both tables resolves to a name, a colour and a logo or badge', () => {
  for (const f of fs.readdirSync(`${root}dev/fixtures`).filter((x) => /^twelve-.*\.json$/.test(x))) {
    const st = fixture(f.replace(/\.json$/, '')); kit.bindState(st);
    const t = G.standings(st);
    for (const row of t.constructors) { const i = kit.teamInfo(row.id); assert.ok(i.name && i.short, `${f} ${row.id}`); assert.ok(kit.teamLogoUrl(row.id), `${f} ${row.id} logo`); }
    for (const row of t.drivers) { const d = kit.driverInfo(row.id); assert.ok(d && d.last, `${f} ${row.id}`); }
    assert.equal(S.teamIds(st).length, 12, f);
  }
  kit.bindState(null);
});

ok('careers saved by the released build load and bind unchanged', () => {
  const st = fixture('user-released-save'); kit.bindState(st);
  assert.equal(Object.keys(st.teams).length, 11); assert.equal(teamById[CUSTOM_TEAM_ID], undefined);
  assert.equal(kit.teamLogoUrl(st.teamId), ASSETS.TEAM_LOGO[st.teams[st.teamId].logo || st.teamId]);
  kit.bindState(null);
});

ok('the screen module is in the shell list and none of the shell screens walks the static team list for a career grid', () => {
  assert.match(fs.readFileSync(`${root}js/ui/shell.js`, 'utf8'), /'newteam'/);
  const allowed = new Set(['newgame.js', 'about.js']);   // before a career: the 11 real teams to choose from, and the credits
  for (const f of ['title', 'newgame', 'hub', 'inbox', 'calendar', 'standings', 'finance', 'weekend', 'board', 'saves', 'settings', 'about', 'seasonend', 'records', 'newteam']) {
    const src = fs.readFileSync(`${root}js/ui/screens/${f}.js`, 'utf8');
    if (!allowed.has(`${f}.js`)) assert.equal(/\bTEAMS\b/.test(src), false, `${f}.js uses TEAMS`);
  }
});

// the first race weekend of a season, open with nothing run (where the user's career stands on 5 March 2027)
function firstWeekend() {
  const st = fixture('preseason');
  for (let i = 0; i < 400 && !st.weekend; i++) { const r = G.advance(st, { maxDays: 7 }); if (r.stop === 'decision') for (const m of st.inbox) m.read = true; }
  assert.ok(st.weekend && st.round === 0 && st.weekend.sessions.every((x) => !x.result), 'the first weekend is open with nothing run');
  return st;
}
for (const [fx, manage] of [['offseason', true], ['preseason', false], ['first-weekend', true], ['first-weekend', false]]) {
  ok(`the money on the confirm step is what the entry books (${fx}, ${manage ? 'player' : 'rival'})`, () => {
    const st = fx === 'first-weekend' ? firstWeekend() : fixture(fx); kit.bindState(st); const form = formFor(st, manage); const own = st.teamId; const cash = S.cash(st, own);
    assert.equal(G.teamEntry(st).ok, true, G.teamEntry(st).reason);
    const p = G.previewTeam(st, form); assert.equal(p.ok, true, p.reason); const m = p.money; assert.ok(m, 'previewTeam returns money for a complete form');
    for (const k of ['foundingCapital', 'entryFee', 'openingCash', 'ownerFunding', 'prize', 'budget']) assert.equal(typeof m[k], 'number', k);
    assert.equal(Object.keys(st.teams).length, 11, 'a preview founds nothing'); assert.equal(S.cash(st, own), cash);
    const r = G.foundTeam(st, form); assert.equal(r.ok, true, r.reason);
    assert.equal(S.cash(st, CUSTOM_TEAM_ID), m.openingCash); assert.equal(S.cash(st, own), cash, 'the team the player ran pays nothing');
    if (fx === 'first-weekend') for (const id of ['practice', 'quali', 'race']) assert.equal(G.sessionConfig(st, id).entries.length, 24, `${id} runs 24 cars`);
    kit.bindState(null);
  });
}

ok('the career label follows the manager to the team he founds or joins, and a name he typed stays', () => {
  let st = fixture('preseason'); kit.bindState(st); const who = st.manager.name; const old = kit.teamInfo(st.teamId);
  st.meta.name = `${who}, ${old.short}`; let before = kit.careerLabelBefore(st);
  assert.equal(G.foundTeam(st, formFor(st, true)).ok, true); kit.bindState(st);
  assert.equal(kit.followCareerLabel(st, before), true); assert.equal(st.meta.name, `${who}, ${kit.teamInfo(CUSTOM_TEAM_ID).name}`.length > 40 ? `${who}, ${kit.teamInfo(CUSTOM_TEAM_ID).short}`.slice(0, 40) : `${who}, ${kit.teamInfo(CUSTOM_TEAM_ID).name}`);
  st = fixture('preseason'); kit.bindState(st); st.meta.name = 'My second go'; before = kit.careerLabelBefore(st);
  assert.equal(G.foundTeam(st, formFor(st, true)).ok, true); kit.bindState(st);
  assert.equal(kit.followCareerLabel(st, before), false); assert.equal(st.meta.name, 'My second go');
  st = fixture('preseason'); kit.bindState(st); st.meta.name = `${who}, ${old.short}`; before = kit.careerLabelBefore(st);
  assert.equal(G.foundTeam(st, formFor(st, false)).ok, true); kit.bindState(st);
  assert.equal(kit.followCareerLabel(st, before), false, 'a rival entry leaves the label alone'); assert.equal(st.meta.name, `${who}, ${old.short}`);
  // a job change: the label moves to the short name of the real team
  st = fixture('preseason'); kit.bindState(st); st.meta.name = `${who}, ${old.short}`; before = kit.careerLabelBefore(st);
  const to = S.teamIds(st).find((id) => id !== st.teamId); st.teamId = to; kit.bindState(st);
  assert.equal(kit.followCareerLabel(st, before), true); assert.equal(st.meta.name, `${who}, ${kit.teamInfo(to).short}`);
  kit.bindState(null);
});

ok('a closed entry window names the moment it opens: after the last race of the year, with the race and its date', () => {
  const st = fixture('midseason'); kit.bindState(st); const e = G.teamEntry(st);
  assert.equal(e.ok, false); const o = kit.teamEntryOpens(st, e); const last = st.calendar[st.calendar.length - 1];
  assert.ok(o, 'a season under way has an opening moment'); assert.equal(o.year, st.season); assert.equal(o.season, st.season + 1);
  assert.equal(o.afterRound, st.calendar.length); assert.equal(o.race || last.name, last.name); assert.equal(o.date || last.date, last.date);
  assert.equal(kit.teamEntryOpensText(o), `Entry opens after the last race of ${st.season}`);
  const long = kit.teamEntryOpensText(o, { long: true });
  assert.ok(long.startsWith(`Entry opens after the last race of ${st.season} (`)); assert.ok(long.endsWith(`and stays open until the first session of the ${st.season + 1} season.`));
  assert.ok(long.includes(last.name.replace(/ Grand Prix$/, ''))); assert.ok(long.includes(String(new Date(last.date).getUTCFullYear())));
  assert.equal(/[\u2014!]/.test(long), false);
  // the game's own answer wins when it gives one
  const own = kit.teamEntryOpens(st, { ...e, opens: { season: 2031, afterRound: 2, date: '2030-03-17' } });
  assert.equal(own.season, 2031); assert.equal(own.afterRound, 2); assert.equal(own.date, '2030-03-17'); assert.equal(kit.teamEntryOpens(st, { ...e, opens: null }), null);
  // nothing to announce while it is open, or when the grid is full
  const pre = fixture('preseason'); kit.bindState(pre); assert.equal(G.teamEntry(pre).ok, true); assert.equal(kit.teamEntryOpens(pre, G.teamEntry(pre)), null);
  for (const fx of ['twelve-player-midseason', 'twelve-rival-midseason']) { const tw = fixture(fx); kit.bindState(tw); const te = G.teamEntry(tw); assert.equal(te.ok, false); assert.equal(kit.teamEntryOpens(tw, te), null, `${fx}: twelve teams, no window`); }
  assert.equal(kit.teamEntryOpens(null, e), null); assert.equal(kit.teamEntryOpensText(null), '');
  kit.bindState(null);
});

ok('the saves line the game writes for a founded team the player runs carries its badge', () => {
  const st = fixture('preseason'); kit.bindState(st); assert.equal(G.foundTeam(st, formFor(st, true)).ok, true); kit.bindState(st);
  const meta = G.saveMeta(st); const def = st.customTeams[0];
  assert.equal(meta.custom, true); assert.deepEqual(meta.badge, [def.livery.base, def.livery.secondary, def.livery.accent]);
  kit.bindState(null);   // the list is drawn with no career bound
  assert.equal(kit.teamLogoUrl(meta.teamId, { record: kit.savedTeam(meta) }), PAINT.teamBadge(def), 'the list shows the badge of the career');
  // a real team, and a career where the founded team is a rival: no badge on the line
  const real = fixture('preseason'); assert.equal(G.saveMeta(real).badge, undefined);
  const riv = fixture('preseason'); assert.equal(G.foundTeam(riv, formFor(riv, false)).ok, true); assert.equal(G.saveMeta(riv).badge, undefined);
});

console.log(`${n} checks passed`);
