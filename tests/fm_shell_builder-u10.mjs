// Update 10, section A (fm_shell_builder): the UI kit follows the live team record for logo, look, colours and name.
// Run: node tests/fm_shell_builder-u10.mjs      (no browser; the kit's lookups are plain functions)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as kit from '../js/ui/kit.js';
import * as ASSETS from '../js/data/assets.js';
import { TEAMS, teamById } from '../js/data/season.js';
import * as G from '../js/mgr/game.js';

const root = fileURLToPath(new URL('..', import.meta.url));
let n = 0; const ok = (name, fn) => { fn(); n++; console.log('ok', name); };
const fresh = () => G.newGame({ manager: { name: 'Test Principal', cc: 'us', background: 'commercial' }, teamId: 'astonmartin', seed: 7 });

ok('no career bound: static team data, official logo', () => {
  kit.bindState(null);
  for (const t of TEAMS) {
    const i = kit.teamInfo(t.id);
    assert.equal(i.name, t.name); assert.equal(i.color, t.color); assert.equal(i.color2, t.color2);
    assert.equal(kit.teamLogoUrl(t.id), ASSETS.TEAM_LOGO[t.id]);
    assert.equal(kit.teamLogoUrl(t.id, { on: 'white' }), ASSETS.TEAM_LOGO_WHITE[t.id]);
    assert.equal(kit.teamLogoUrl(t.id, { on: 'light' }), ASSETS.TEAM_LOGO_LIGHT[t.id]);
  }
});

ok('a career with no look: every team as before (logo null, look null, official file, live name and colour)', () => {
  const st = fresh(); kit.bindState(st);
  for (const id of Object.keys(st.teams)) {
    const i = kit.teamInfo(id);
    assert.equal(i.logo, st.teams[id].logo || null); assert.equal(i.look, st.teams[id].look || null);
    assert.equal(i.name, st.teams[id].name); assert.equal(i.color, st.teams[id].color || teamById[id].color);
    if (!st.teams[id].logo) assert.equal(kit.teamLogoUrl(id), ASSETS.TEAM_LOGO[id]);
  }
});

ok('a team that carries a look: logo key, colours and name come from the live record', () => {
  const st = fresh(); const a = st.teams.alpine;
  Object.assign(a, { name: 'Gucci Racing Alpine Formula One Team', look: 'gucci', logo: 'alpine-gucci', color: '#C8A45D', color2: '#1E6B43' });
  kit.bindState(st);
  const i = kit.teamInfo('alpine');
  assert.equal(i.look, 'gucci'); assert.equal(i.logo, 'alpine-gucci'); assert.equal(i.color, '#C8A45D'); assert.equal(i.color2, '#1E6B43');
  assert.equal(i.name, 'Gucci Racing Alpine Formula One Team'); assert.equal(i.short, a.short);
  // the file of the look when the tables have it, else the team's own file: never nothing
  for (const [on, table] of [['dark', 'TEAM_LOGO'], ['white', 'TEAM_LOGO_WHITE'], ['light', 'TEAM_LOGO_LIGHT']]) {
    const want = ASSETS[table]['alpine-gucci'] || ASSETS.TEAM_LOGO['alpine-gucci'] || ASSETS[table].alpine;
    assert.equal(kit.teamLogoUrl('alpine', { on }), want);
  }
  // other teams are untouched
  assert.equal(kit.teamLogoUrl('ferrari'), ASSETS.TEAM_LOGO.ferrari); assert.equal(kit.teamInfo('ferrari').look, null);
  // the look goes away with the record
  a.look = null; delete a.logo; a.color = teamById.alpine.color; a.color2 = teamById.alpine.color2;
  assert.equal(kit.teamLogoUrl('alpine'), ASSETS.TEAM_LOGO.alpine); assert.equal(kit.teamInfo('alpine').color, teamById.alpine.color);
});

ok('an unknown logo key falls back to the team file', () => {
  const st = fresh(); st.teams.haas.logo = 'no-such-key'; kit.bindState(st);
  assert.equal(kit.teamLogoUrl('haas'), ASSETS.TEAM_LOGO.haas);
});

ok('a career that is not loaded: the team is drawn from its line in the saves list, not from the career in play', () => {
  // the career in play has Alpine in the look; the lines below belong to other careers
  const st = fresh(); Object.assign(st.teams.alpine, { look: 'gucci', logo: 'alpine-gucci', color: '#C8A064', color2: '#2F9A6C' }); kit.bindState(st);
  const plain = kit.savedTeam({ teamId: 'alpine', team: 'Alpine' });
  assert.deepEqual(plain, { short: 'Alpine' });
  const p = kit.teamInfo('alpine', plain);
  assert.equal(p.color, teamById.alpine.color); assert.equal(p.color2, teamById.alpine.color2); assert.equal(p.logo, null); assert.equal(p.name, teamById.alpine.name);
  assert.equal(kit.teamLogoUrl('alpine', { record: plain }), ASSETS.TEAM_LOGO.alpine);
  const worn = kit.savedTeam({ teamId: 'alpine', team: 'Alpine', logo: 'alpine-gucci', color: '#C8A064' });   // a look that keeps the real second colour
  const w = kit.teamInfo('alpine', worn);
  assert.equal(w.logo, 'alpine-gucci'); assert.equal(w.color, '#C8A064'); assert.equal(w.color2, teamById.alpine.color2); assert.equal(w.short, 'Alpine');
  assert.equal(kit.teamLogoUrl('alpine', { record: worn }), ASSETS.TEAM_LOGO['alpine-gucci'] || ASSETS.TEAM_LOGO.alpine);
  // values that are not a colour or a key are ignored
  assert.deepEqual(kit.savedTeam({ teamId: 'haas', logo: 7, color: 'red;background:url(x)', color2: '#12' }), {});
  assert.deepEqual(kit.savedTeam(null), {});
  // the line the game writes: nothing extra without a look, logo and colours with one
  const m0 = G.saveMeta(fresh()); assert.ok(!('logo' in m0) && !('color' in m0) && !('color2' in m0));
  const al = G.newGame({ manager: { name: 'Test Principal', cc: 'us', background: 'commercial' }, teamId: 'alpine', seed: 7 });
  Object.assign(al.teams.alpine, { look: 'gucci', logo: 'alpine-gucci', color: '#C8A064', color2: '#2F9A6C' });
  const m1 = G.saveMeta(al); const r1 = kit.savedTeam(m1);
  assert.equal(r1.logo, 'alpine-gucci'); assert.equal(r1.color, '#C8A064'); assert.equal(r1.color2, '#2F9A6C');
  kit.bindState(null);
  assert.equal(kit.teamInfo('alpine', r1).color, '#C8A064');   // title screen: nothing bound
});

ok('every logo file the kit can return exists on disk', () => {
  for (const table of ['TEAM_LOGO', 'TEAM_LOGO_LIGHT', 'TEAM_LOGO_WHITE']) for (const [k, url] of Object.entries(ASSETS[table])) assert.ok(fs.existsSync(root + String(url).replace(/^\.\//, '')), `${table}.${k} -> ${url}`);
});

ok('the real saves open and every team resolves to a logo, a name and two colours', () => {
  for (const f of ['dev/fixtures/user-released-save.json', '/tmp/u10/save-TEST0001.json', '/tmp/u10/save-TEST0002.json', '/tmp/u10/save-TEST0003.json', '/tmp/u10/save-TEST0004.json']) {
    const p = f.startsWith('/') ? f : root + f; if (!fs.existsSync(p)) { console.log('   skipped (not on this machine):', f); continue; }
    const st = G.deserialize(fs.readFileSync(p, 'utf8')); kit.bindState(st);
    assert.equal(Object.keys(st.teams).length, 11);
    for (const id of Object.keys(st.teams)) {
      const i = kit.teamInfo(id);
      assert.ok(i.name && i.short && /^#[0-9a-f]{6}$/i.test(i.color) && /^#[0-9a-f]{6}$/i.test(i.color2), `${f} ${id}`);
      assert.ok(kit.teamLogoUrl(id), `${f} ${id} logo`);
      if (i.logo) assert.ok(ASSETS.TEAM_LOGO[i.logo], `${f} ${id}: logo key ${i.logo} has a file`);
    }
    const a = kit.teamInfo('alpine'); console.log(`   ${f.split('/').pop()}: Alpine is "${a.name}", look ${a.look}, logo ${a.logo}, ${a.color} / ${a.color2}`);
  }
  kit.bindState(null);
});
console.log(`${n} checks passed`);
