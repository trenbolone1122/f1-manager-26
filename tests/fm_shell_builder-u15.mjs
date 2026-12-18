// Update 15 part B (fm_shell_builder): the player is chief executive, with or without a team principal of his own.
// The words the shell uses for his post, the principal it names in the "Your role" choice, and what the choice does
// when he takes a job elsewhere or founds a team.
// Run: node tests/fm_shell_builder-u15.mjs      (no browser)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as parts from '../js/ui/parts.js';
import * as G from '../js/mgr/game.js';
import * as P from '../js/mgr/people.js';

const root = fileURLToPath(new URL('..', import.meta.url));
let n = 0; const ok = (name, fn) => { fn(); n++; console.log('ok', name); };
const read = (p) => fs.readFileSync(root + p, 'utf8');
const entry = () => G.deserialize(read('dev/fixtures/fm_core_engineer-u14-entry.json'));   // winter of 2027, the entry window open
const offer = (st, teamId) => { st.board.offers = [{ teamId, reason: 'approach' }]; return G.jobOffers(st)[0]; };

ok('the words for his post follow the state', () => {
  const st = entry();
  assert.equal(parts.postOf(st), P.postOf(st));
  assert.equal(parts.postTitle('both'), 'CEO and team principal'); assert.equal(parts.postTitle('ceo'), 'CEO');
  assert.equal(parts.postTitle('both', { long: true }), 'Chief executive and team principal'); assert.equal(parts.postTitle('ceo', { long: true }), 'Chief executive');
  assert.equal(parts.postTitle(st), P.postTitle(st)); assert.equal(parts.postTitle(st, { long: true }), P.postTitle(st, { long: true }));
  assert.equal(parts.postOf(null), 'both'); assert.equal(parts.postOf({ manager: {} }), 'both');
});

ok('the principal named in the choice is the one the people module lists, never the player', () => {
  const st = entry();
  for (const id of Object.keys(st.teams)) {
    const l = P.leadership(st, id); const tp = parts.principalOf(st, id);
    if (l.tp && !l.tp.player) { assert.equal(tp.name, l.tp.name); assert.ok(tp.salary > 0, `${id} principal has a salary`); }
    else assert.equal(tp, null);
  }
  assert.equal(parts.principalOf(st, 'no-such-team'), null);
});

ok('a job elsewhere as CEO: the principal there stays', () => {
  const st = entry(); const id = Object.keys(st.teams).find((t) => t !== st.teamId && parts.principalOf(st, t)); const tp = parts.principalOf(st, id);
  assert.ok(offer(st, id)); const r = G.acceptOffer(st, id, { post: 'ceo' }); assert.equal(r.ok, true, r.reason);
  assert.equal(st.teamId, id); assert.equal(parts.postOf(st), 'ceo'); assert.equal(parts.postTitle(st), 'CEO');
  assert.equal(parts.principalOf(st, id).name, tp.name);
});

ok('a job elsewhere as CEO and team principal: the principal there steps aside', () => {
  const st = entry(); const id = Object.keys(st.teams).find((t) => t !== st.teamId && parts.principalOf(st, t));
  assert.ok(offer(st, id)); const r = G.acceptOffer(st, id, { post: 'both' }); assert.equal(r.ok, true, r.reason);
  assert.equal(st.teamId, id); assert.equal(parts.postOf(st), 'both'); assert.equal(parts.principalOf(st, id), null);
  assert.equal(P.leadership(st, id).combined, true);
});

const form = (st, post) => { const o = G.teamEntryOptions(st); const e = o.engines.find((x) => x.ok && x.kind === 'works');
  return { name: `${e.name} F1 Team`, short: e.name, code: e.name.slice(0, 3).toUpperCase(), identity: e.id, engine: e.id, title: null, manage: true, ...(post ? { post } : {}), livery: { mode: 'auto', follow: 'engine' } }; };

ok('a team he founds as CEO gets a principal from the game; as CEO and team principal it has none', () => {
  let st = entry(); let r = G.foundTeam(st, form(st, 'ceo')); assert.equal(r.ok, true, r.reason);
  assert.equal(parts.postOf(st), 'ceo'); const tp = parts.principalOf(st, st.teamId); assert.ok(tp && tp.name, 'a principal is appointed');
  st = entry(); r = G.foundTeam(st, form(st, 'both')); assert.equal(r.ok, true, r.reason);
  assert.equal(parts.postOf(st), 'both'); assert.equal(parts.principalOf(st, st.teamId), null);
});

ok('the screens send the choice and call him chief executive', () => {
  const board = read('js/ui/screens/board.js'); const nt = read('js/ui/screens/newteam.js');
  assert.match(board, /acceptOffer\(st, o\.teamId, \{ post \}\)/); assert.match(board, /postChoice\(/);
  assert.match(nt, /postChoice\(/); assert.match(nt, /post: f\.post/);
  assert.match(read('js/ui/kit.js'), /id: 'home', label: 'Chief executive'/);
  assert.match(read('js/ui/screens/settings.js'), /title: 'Chief executive'/);
  assert.match(read('js/ui/screens/records.js'), /Chief executive since/);
  assert.match(read('js/ui/screens/about.js'), /Chief executives, team principals/);
  for (const f of ['settings', 'records', 'board']) assert.doesNotMatch(read(`js/ui/screens/${f}.js`), /Team principal since|title: 'Team principal'/);
});

console.log(`${n} checks passed`);
