// Update 14b (fm_shell_builder): a twelfth team named after a brand. The builder's order of steps, the name ideas it shows, the
// identity it sends, and the badge the kit gives a team that carries a brand: on the builder preview, in the screens and on a saves line.
// Run: node tests/fm_shell_builder-u14.mjs      (no browser; the kit's lookups are plain functions)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as kit from '../js/ui/kit.js';
import { TEAMS, teamById, CUSTOM_TEAM_ID } from '../js/data/season.js';
import * as G from '../js/mgr/game.js';
import * as S from '../js/mgr/services.js';
import * as PAINT from '../js/livery-slots.js';

const root = fileURLToPath(new URL('..', import.meta.url));
let n = 0; const ok = (name, fn) => { fn(); n++; console.log('ok', name); };
const fixture = (name) => G.deserialize(fs.readFileSync(`${root}dev/fixtures/${name}.json`, 'utf8'));
const entry = () => fixture('fm_core_engineer-u14-entry');   // the user's career: winter of 2027, the window open for 2028
const onDisk = (url) => fs.existsSync(root + String(url).replace(/^\.\//, '').split('?')[0]);
const isFile = (url) => typeof url === 'string' && !url.startsWith('data:');
const isDrawn = (url) => typeof url === 'string' && url.startsWith('data:image/svg+xml');
// the form the screen sends once an idea is tapped: the idea's name, short name, code and brand
const formOf = (idea, engine, title, manage = true) => ({ name: idea.name, short: idea.short, code: idea.code, identity: idea.brand || null, engine, title, manage,
  livery: { mode: 'auto', follow: idea.brand ? (idea.brand === title ? 'title' : 'engine') : 'name' } });
const src = fs.readFileSync(`${root}js/ui/screens/newteam.js`, 'utf8');

ok('the builder asks in this order: engine, title partner, name, livery, who runs it, drivers (Update 16), confirm', () => {
  const m = src.match(/const STEPS = \[([\s\S]*?)\];/); assert.ok(m, 'STEPS is declared');
  const ids = [...m[1].matchAll(/\[\s*'([a-z]+)'/g)].map((x) => x[1]);
  assert.deepEqual(ids, ['engine', 'title', 'name', 'livery', 'run', 'drivers', 'confirm']);
});

ok('the engine list: every maker can be picked, each row carries what the card shows', () => {
  const st = entry(); const o = G.teamEntryOptions(st);
  assert.ok(o.engines.length >= 14); assert.equal(o.engines.every((e) => e.ok), true, 'every maker is open to this entry');
  const works = o.engines.filter((e) => e.kind === 'works'); const cust = o.engines.filter((e) => e.kind !== 'works');
  assert.ok(works.length >= 8 && cust.length >= 5);
  for (const e of o.engines) {
    assert.equal(typeof e.name, 'string'); assert.ok(Array.isArray(e.tags)); assert.ok(Number.isFinite(e.rating) && Number.isFinite(e.power));
    if (e.kind === 'works') { assert.equal(e.fee, 0); assert.ok(e.funding > 0); assert.ok(e.tags.includes('Works team')); }
    else assert.ok(e.fee > 0);
    if (e.first) { for (const k of ['power', 'rating']) { const r = e.projected[k]; assert.ok(r.lo < r.hi && r.lo <= r.mid && r.mid <= r.hi, `${e.id} ${k} range`); } assert.ok(e.tags.includes('First unit')); }
    else assert.equal(e.projected, null);
  }
  assert.ok(cust.some((e) => e.tags.includes('FIA approval')), 'a maker beyond its usual number of teams is open with FIA approval');
});

ok('name ideas: brand ideas first, each one fills a valid entry and names the brand the team carries', () => {
  const st = entry(); kit.bindState(st);
  for (const [engine, title] of [['porsche', null], ['toyota', 'bwt'], ['mercedes', 'bwt'], ['gm', 'bwt']]) {
    const o = G.teamEntryOptions(st, { engine, title }); const eng = o.engines.find((e) => e.id === engine);
    assert.ok(Array.isArray(o.ideas) && o.ideas.length >= 4, `${engine}: ideas`);
    const firstManager = o.ideas.findIndex((i) => !i.brand); assert.ok(firstManager > 0, 'brand ideas come first');
    assert.equal(o.ideas.slice(firstManager).every((i) => !i.brand), true);
    const allowed = new Set([eng.kind === 'works' ? eng.brand : null, title].filter(Boolean));
    for (const i of o.ideas) {
      assert.match(i.code, /^[A-Z0-9]{3}$/); assert.ok(i.name.length >= 3 && i.short.length >= 2);
      if (i.brand) assert.ok(allowed.has(i.brand), `${engine}: ${i.name} is named after a brand of this entry`);
      const pv = G.previewTeam(st, formOf(i, engine, title)); assert.equal(pv.ok, true, `${i.name}: ${pv.reason || JSON.stringify(pv.errors)}`);
      assert.equal(pv.def.identity || null, i.brand || null, `${i.name}: identity`); assert.equal(pv.form.identity || null, i.brand || null);
      assert.equal(pv.def.name, i.name); assert.equal(pv.def.short, i.short); assert.equal(pv.def.code, i.code);
    }
  }
  kit.bindState(null);
});

ok('a works team enters without a title partner, a customer does not; a typed name without the brand carries no identity', () => {
  const st = entry(); const o = G.teamEntryOptions(st, { engine: 'porsche', title: null }); const idea = o.ideas[0];
  const pv = G.previewTeam(st, formOf(idea, 'porsche', null)); assert.equal(pv.ok, true); assert.ok(!pv.errors.title);
  assert.ok(pv.money.worksFunding > 0); assert.equal(pv.money.engineFee, 0);
  const plain = G.previewTeam(st, { ...formOf(idea, 'porsche', null), name: 'Northern Lights Racing', short: 'Northern Lights', code: 'NLR', identity: 'porsche' });
  assert.equal(plain.form.identity || null, null, 'the name does not carry Porsche'); assert.equal(plain.def.identity || null, null);
  const wrong = G.previewTeam(st, { ...formOf(idea, 'porsche', null), identity: 'bwt' }); assert.ok(wrong.errors.identity, 'a brand with no part in the entry');
  const cust = G.previewTeam(st, { name: 'Northern Lights Racing', short: 'Northern Lights', code: 'NLR', engine: 'mercedes', title: null, manage: true, livery: { mode: 'auto', follow: 'name' } });
  assert.ok(cust.errors.title, 'a customer entry needs a title partner');
  const withTitle = G.previewTeam(st, { name: 'Northern Lights Racing', short: 'Northern Lights', code: 'NLR', engine: 'mercedes', title: 'bwt', manage: true, livery: { mode: 'auto', follow: 'name' } });
  assert.equal(withTitle.ok, true, withTitle.reason); assert.equal(withTitle.money.worksFunding || 0, 0); assert.ok(withTitle.money.engineFee > 0);
});

ok('the badge of a preview: the brand logo where one fits a badge box, the drawn badge in the brand colours where none does', () => {
  const st = entry(); kit.bindState(st); let logos = 0;
  const o0 = G.teamEntryOptions(st);
  for (const e of o0.engines.filter((x) => x.kind === 'works')) {
    const o = G.teamEntryOptions(st, { engine: e.id, title: null }); const idea = o.ideas.find((i) => i.brand === e.brand); assert.ok(idea, `${e.id}: an idea named after the maker`);
    const pv = G.previewTeam(st, formOf(idea, e.id, null)); assert.equal(pv.ok, true, `${e.id}: ${pv.reason || JSON.stringify(pv.errors)}`);
    const url = kit.teamLogoUrl(CUSTOM_TEAM_ID, { record: pv.def, small: true }); const mark = PAINT.identityBadge(pv.def, { small: true });
    assert.equal(url, PAINT.teamBadge(pv.def), `${e.id}: the screens show the badge of the livery module`);
    if (mark) { assert.equal(url, mark); assert.ok(isFile(url) && onDisk(url), `${e.id}: ${url} is a file of the game`); assert.ok(PAINT.identityLogo(pv.def, { small: true }).aspect <= 4); logos++; }
    else { assert.ok(isDrawn(url), `${e.id}: a drawn badge`); assert.notEqual(url, kit.teamLogoUrl(CUSTOM_TEAM_ID, { record: { ...pv.def, identity: null, livery: { base: '#123456', secondary: '#abcdef', accent: '#fedcba' } }, small: true })); }
    // at the largest size a short wordmark is allowed, a long one is not
    const big = kit.teamLogoUrl(CUSTOM_TEAM_ID, { record: pv.def, small: false }); const logo = PAINT.identityLogo(pv.def, { small: false });
    if (logo && logo.aspect <= 6) assert.equal(big, logo.url); else assert.equal(big, url);
    // the light variant is a file too
    const light = kit.teamLogoUrl(CUSTOM_TEAM_ID, { record: pv.def, small: true, on: 'light' }); assert.ok(isDrawn(light) || onDisk(light), `${e.id}: light variant`);
    assert.equal(teamById[CUSTOM_TEAM_ID], undefined, 'a preview registers nothing');
  }
  assert.ok(logos >= 4, `at least four works makers have a logo that fits a badge box (${logos})`);
  kit.bindState(null);
});

for (const [engine, title, manage] of [['porsche', null, true], ['toyota', 'bwt', true], ['mercedes', 'bwt', true], ['bmw', null, false]]) {
  ok(`founding ${engine}${title ? ' with ' + title : ''} (${manage ? 'the player runs it' : 'a rival'}): name, badge and saves line follow the brand`, () => {
    const st = entry(); kit.bindState(st); const before = st.teamId;
    const o = G.teamEntryOptions(st, { engine, title }); const idea = o.ideas[0]; const form = formOf(idea, engine, title, manage);
    const pv = G.previewTeam(st, form); assert.equal(pv.ok, true, pv.reason);
    const r = G.foundTeam(st, form); assert.equal(r.ok, true, r.reason); kit.bindState(st);
    assert.equal(st.teamId, manage ? CUSTOM_TEAM_ID : before); assert.equal(S.teamIds(st).length, 12); assert.equal(TEAMS.length, 11);
    const def = st.customTeams[0]; assert.equal(def.identity, idea.brand); assert.equal(teamById[CUSTOM_TEAM_ID].identity, idea.brand);
    const i = kit.teamInfo(CUSTOM_TEAM_ID); assert.equal(i.name, idea.name); assert.equal(i.short, idea.short); assert.equal(i.code, idea.code);
    const url = kit.teamLogoUrl(CUSTOM_TEAM_ID, { small: true }); assert.equal(url, PAINT.teamBadge(def)); assert.equal(url, kit.teamLogoUrl(CUSTOM_TEAM_ID, { record: pv.def, small: true }), 'the preview showed this badge');
    const mark = PAINT.identityBadge(def, { small: true }); if (mark) { assert.equal(url, mark); assert.ok(onDisk(url)); }
    for (const id of S.teamIds(st)) { assert.ok(kit.teamLogoUrl(id), `${id}: a logo`); assert.ok(kit.teamInfo(id).name); }
    // money: what the preview said is what was booked
    const eg = st.teams[CUSTOM_TEAM_ID].engine; const worksRow = o.engines.find((e) => e.id === engine).kind === 'works';
    assert.equal(!!eg.works, worksRow); assert.equal(eg.funding || 0, pv.money.worksFunding || 0); assert.equal(eg.fee || 0, pv.money.engineFee || 0);
    // the saves line
    const meta = G.saveMeta(st);
    if (manage) {
      assert.equal(meta.identity, idea.brand); const rec = kit.savedTeam(meta); assert.equal(rec.identity, idea.brand);
      kit.bindState(null); assert.equal(kit.teamLogoUrl(meta.teamId, { record: rec, small: true }), url, 'the list shows the badge of that career with no career bound');
      const other = entry(); kit.bindState(other); assert.equal(kit.teamLogoUrl(meta.teamId, { record: rec, small: true }), url, 'and with another career bound');
    } else assert.equal(meta.identity, undefined);
    kit.bindState(null);
  });
}

ok('a saves line of another career does not take the identity of the career in play', () => {
  const st = fixture('fm_core_engineer-u14-porsche-winter'); kit.bindState(st);
  assert.equal(teamById[CUSTOM_TEAM_ID].identity, 'porsche');
  const mine = kit.teamLogoUrl(CUSTOM_TEAM_ID, { small: true });
  // a line written by a career whose founded team carries no brand: its own drawn badge, never the Porsche one
  const line = { teamId: CUSTOM_TEAM_ID, team: 'Northern Lights', custom: true, code: 'NLR', badge: ['#1B3A6B', '#F2F2F0', '#E0B03A'], color: '#1B3A6B', color2: '#E0B03A' };
  const rec = kit.savedTeam(line); assert.equal(rec.identity, undefined);
  const url = kit.teamLogoUrl(CUSTOM_TEAM_ID, { record: rec, small: true }); assert.ok(isDrawn(url)); assert.notEqual(url, mine);
  assert.equal(url, PAINT.drawnBadge({ name: 'Northern Lights', short: 'Northern Lights', code: 'NLR', color: '#1B3A6B', color2: '#E0B03A', livery: rec.livery }), 'drawn from the line alone');
  // a line of a Toyota career, read while the Porsche career is bound: Toyota's badge
  const toy = fixture('fm_core_engineer-u14-toyota-winter'); const tMeta = G.saveMeta(toy); assert.equal(tMeta.identity, 'toyota');
  kit.bindState(st); const tUrl = kit.teamLogoUrl(CUSTOM_TEAM_ID, { record: kit.savedTeam(tMeta), small: true });
  assert.notEqual(tUrl, mine); assert.equal(tUrl, PAINT.identityBadge({ identity: 'toyota' }, { small: true }));
  // a malformed identity on a line is dropped
  assert.equal(kit.savedTeam({ ...tMeta, identity: '../x' }).identity, undefined); assert.equal(kit.savedTeam({ ...tMeta, identity: 42 }).identity, undefined);
  kit.bindState(null);
});

ok('the founded careers of this update open: twelve teams, each with a name and a logo; the brand team shows its brand', () => {
  for (const [name, brand] of [['porsche-winter', 'porsche'], ['toyota-winter', 'toyota'], ['named-winter', 'bwt'], ['porsche-weekend', 'porsche'], ['toyota-weekend', 'toyota'], ['named-weekend', 'bwt']]) {
    const st = fixture(`fm_core_engineer-u14-${name}`); kit.bindState(st);
    assert.equal(S.teamIds(st).length, 12, name); assert.equal(teamById[CUSTOM_TEAM_ID].identity, brand, name);
    for (const id of S.teamIds(st)) { const i = kit.teamInfo(id); assert.ok(i.name && i.short && /^#[0-9a-f]{6}$/i.test(i.color), `${name} ${id}`); assert.ok(kit.teamLogoUrl(id), `${name} ${id}: a logo`); }
    const url = kit.teamLogoUrl(CUSTOM_TEAM_ID, { small: true }); assert.equal(url, PAINT.teamBadge(st.customTeams[0]), name);
    kit.bindState(null); assert.equal(teamById[CUSTOM_TEAM_ID], undefined, 'nothing stays registered once the career is closed');
  }
});

console.log(`${n} checks passed`);
