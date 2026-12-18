// Update 10, section A (owner: fm_livery_artist): the looks of a team (Gucci Racing Alpine).
// Part 1, plain Node: TEAM_LOOKS, lookOf, designsFor and paintOf of js/livery-slots.js, the UI colours, and the real careers in
//   /tmp/u10 (read only, when they are there): no team in them has a look, so every one of them resolves exactly as before.
// Part 2, a browser without WebGL: dev/fm_livery_artist-u10.html is opened twice. The first time the six painter files are
//   answered with their content at the commit before update 10 (FM_BASE_REV, default bd2f074), the second time they are the
//   working files. Atlas, 2D kit and helmet skins of all 11 teams without a look must hash the same in both, and the cache keys
//   must be equal. The second page also checks the Gucci Racing Alpine paint, kit and helmet side, and Hamilton's helmet.
// Run inside the DOM lock:
//   NODE_PATH=/home/user/node_modules flock -w 900 /tmp/fm-dom.lock timeout 560 node tests/fm_livery_artist-u10.mjs [shot.png]
// Part 1 alone: node tests/fm_livery_artist-u10.mjs --node
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import * as SL from '../js/livery-slots.js';
import { TEAMS, teamById } from '../js/data/season.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const ok = (name, cond, note) => { if (cond) pass++; else fail++; if (!cond || process.env.VERBOSE) console.log((cond ? 'ok   ' : 'FAIL ') + name + (note ? '  ' + note : '')); };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const lin = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
const lum = h => { const c = hex(h); return 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]); };
const contrast = (a, b) => { const x = lum(a) + 0.05, y = lum(b) + 0.05; return x > y ? x / y : y / x; };
const dist = (a, b) => { const p = hex(a), q = hex(b); return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); };

// ---------------------------------------------------------------- part 1
const { TEAM_LOOKS, lookOf, designsFor, paintOf } = SL;
const DESIGNS = SL.TEAM_DESIGNS;      // what a 2026 team chooses from (update 12 added designs for a founded team to SL.DESIGNS)
ok('TEAM_LOOKS: Alpine alone has a look', eq(Object.keys(TEAM_LOOKS), ['alpine']) && eq(Object.keys(TEAM_LOOKS.alpine), ['gucci']));
const G = TEAM_LOOKS.alpine.gucci;
ok('look: identity', G.id === 'gucci' && G.team === 'alpine' && G.label === 'Gucci Racing' && G.logo === 'alpine-gucci' && G.mark === 'alpine-gucci-mark' && G.brand === 'gucci' && G.helmetSide === 'gucci');
ok('look: colours are hex', [G.color, G.color2, G.livery.base, G.livery.secondary, G.livery.accent, ...G.web, ...Object.values(G.kit), G.crew.suit, G.crew.band, G.crew.helmet, G.crew.stripe].every(c => /^#[0-9A-F]{6}$/i.test(c)));
ok('look: gloss black and gold', G.livery.finish === 'gloss' && lum(G.livery.base) < 0.01 && G.livery.accent === G.color && G.kit.body === G.livery.base && G.kit.trim === G.color);
ok('look: web is green red green', G.web.length === 3 && G.web[0] === G.web[2] && hex(G.web[0])[1] > hex(G.web[0])[0] && hex(G.web[1])[0] > 150);
ok('look: crew and wheels', G.crew.suit === G.livery.base && G.crew.stripe === G.color && G.wheels.cover === null && G.wheels.ring === G.color);
ok('look: no copy with a dash, emoji or exclamation point', ![G.label, G.design].some(s => /[\u2014\u2013!]|[\u{1F300}-\u{1FAFF}]/u.test(s)));
const UI = '#0b0b0f';
ok('UI colours read on the dark UI', contrast(G.color, UI) >= 4.5 && contrast(G.color2, UI) >= 4.5, `gold ${contrast(G.color, UI).toFixed(1)}:1, green ${contrast(G.color2, UI).toFixed(1)}:1`);
{
  const others = TEAMS.filter(t => t.id !== 'alpine').flatMap(t => [[t.id, t.color], [t.id + ' second', t.color2]]).filter(q => /^#[0-9A-F]{6}$/i.test(q[1] || ''));
  const near = (c) => others.map(q => [q[0], dist(c, q[1])]).sort((a, b) => a[1] - b[1])[0];
  const a = near(G.color), b = near(G.color2);
  ok('UI colours are not another team\'s', a[1] > 60 && b[1] > 60 && dist(G.color, G.color2) > 100, `gold nearest ${a[0]} (${a[1].toFixed(0)}), green nearest ${b[0]} (${b[1].toFixed(0)})`);
}
ok('lookOf: the look of a visual', lookOf({ id: 'alpine', look: 'gucci' }) === G && lookOf({ look: 'gucci' }, 'alpine') === G);
ok('lookOf: no look, unknown look, wrong team, nothing', lookOf({ id: 'alpine' }) === null && lookOf({ id: 'alpine', look: 'prada' }) === null && lookOf({ id: 'ferrari', look: 'gucci' }) === null && lookOf(null) === null && lookOf(undefined, 'alpine') === null);
ok('lookOf: every 2026 team has none', TEAMS.every(t => lookOf(t) === null && lookOf(Object.assign({}, t, { look: null })) === null));
ok('designsFor: without a look the list is DESIGNS itself', TEAMS.every(t => designsFor(t) === DESIGNS && designsFor(t.id) === DESIGNS && designsFor(t.id, null) === DESIGNS));
{
  const d = designsFor({ id: 'alpine', look: 'gucci' }), d2 = designsFor('alpine', 'gucci');
  ok('designsFor: the look first, then the usual three', eq(d, d2) && d.length === DESIGNS.length + 1 && d[0].id === 'gucci' && d[0].look === 'gucci' && d[0].label === G.design && eq(d.slice(1), DESIGNS), d.map(x => x.id).join(', '));
  ok('designsFor: the list of the 2026 teams is not touched', SL.DESIGNS.slice(0, 3).every((d, i) => d === DESIGNS[i]) && DESIGNS.length === 3 && eq(DESIGNS.map(x => x.id), ['real', 'heritage', 'stealth']) && designsFor('ferrari', 'gucci') === DESIGNS);
}
{
  const v = (look, design, colors) => ({ id: 'alpine', look, livery: { design, colors: colors || null } });
  const got = [paintOf(v('gucci', null)), paintOf(v('gucci', 'gucci')), paintOf(v('gucci', 'real')), paintOf(v('gucci', 'heritage')), paintOf(v('gucci', 'stealth')), paintOf(v(null, null)), paintOf(v(null, 'gucci')), paintOf(v(null, 'stealth')), paintOf(v(undefined, 'heritage'))];
  ok('paintOf: the paint rule', eq(got, ['look', 'look', 'real', 'heritage', 'stealth', 'real', 'real', 'stealth', 'heritage']), got.join(', '));
  ok('paintOf: every 2026 team paints real', TEAMS.every(t => paintOf(t) === 'real'));
}
ok('slots: a look moves no position', eq(SL.resolveSlots({ id: 'alpine', look: 'gucci', livery: { slots: { sidepod: 'gucci' } } }), SL.resolveSlots({ id: 'alpine', livery: { slots: { sidepod: 'gucci' } } })) && eq(SL.defaultSlots('alpine'), SL.resolveSlots(teamById.alpine)));
// the real careers
const dir = '/tmp/u10', saves = existsSync(dir) ? readdirSync(dir).filter(f => /^save-.*\.json$/.test(f)) : [];
let saveAlpine = null;
for (const f of saves) {
  const file = path.join(dir, f), raw = readFileSync(file), before = createHash('sha1').update(raw).digest('hex'), st = JSON.parse(raw.toString('utf8'));
  const teams = Object.values(st.teams || {});
  // a career saved since update 10 can carry Alpine's look in its team record (the id is not in the record: it is the key)
  const ids = Object.keys(st.teams || {}), rec = id => Object.assign({ id }, st.teams[id]), dsg = t => (t.livery && t.livery.design) || null;
  const plain = ids.filter(id => !st.teams[id].look).every(id => { const t = rec(id); return lookOf(t) === null && designsFor(t) === DESIGNS && designsFor(st.teams[id]) === DESIGNS && paintOf(t) === (['heritage', 'stealth'].includes(dsg(t)) ? dsg(t) : 'real'); });
  const looks = ids.filter(id => st.teams[id].look);
  const dressed = looks.every(id => { const t = rec(id), lk = lookOf(t), d = designsFor(t); return id === 'alpine' && lk === G && d[0].id === 'gucci' && eq(d.slice(1), DESIGNS) && paintOf(t) === (!dsg(t) || dsg(t) === 'gucci' ? 'look' : ['heritage', 'stealth'].includes(dsg(t)) ? dsg(t) : 'real'); });
  ok(`save ${f}: ${teams.length} teams, ${looks.length ? 'Alpine carries the Gucci look' : 'none has a look'}, all resolve as before`, teams.length === 11 && plain && dressed && looks.length <= 1);
  ok(`save ${f}: read only`, createHash('sha1').update(readFileSync(file)).digest('hex') === before);
  if (/TEST0001/.test(f) && st.teams.alpine) {
    saveAlpine = { slots: st.teams.alpine.livery.slots };
    const on = Object.assign({}, st.teams.alpine, { look: 'gucci', logo: G.logo, color: G.color, color2: G.color2 });
    ok('save TEST0001: Alpine with the look switched on', lookOf(on) === G && paintOf(on) === 'look' && designsFor(on)[0].id === 'gucci' && eq(SL.resolveSlots(on), SL.resolveSlots(st.teams.alpine)));
  }
}
if (!saves.length) console.log('note: no careers in /tmp/u10, the save checks were skipped');
console.log(`node part: ${pass}/${pass + fail} checks passed`);
if (process.argv.includes('--node')) { console.log(fail ? 'FAILED' : 'OK'); process.exit(fail ? 1 : 0); }

// ---------------------------------------------------------------- part 2
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = process.env.FM_BASE || 'http://localhost:8801', REV = process.env.FM_BASE_REV || 'bd2f074';
const MINE = ['livery.js', 'livery-slots.js', 'car.js', 'helmet.js', 'showroom.js', 'kit2d.js'];
const old = {};
try { for (const f of MINE) old[f] = execFileSync('git', ['show', `${REV}:js/${f}`], { cwd: root, maxBuffer: 64 << 20 }).toString('utf8'); }
catch (e) { ok(`the painter files at ${REV} can be read`, false, String(e.message).split('\n')[0]); }
const browser = await chromium.launch({ channel: 'chromium' });
const logs = [];
async function run(query, withOld) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } }), page = await ctx.newPage();
  // the save server (port 8003) is answered here: nothing these pages do can reach the real one
  await page.route(/^https?:\/\/(localhost|127\.0\.0\.1):8003\//, r => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: r.request().method() === 'GET' ? '[]' : '{}' }));
  if (withOld) await page.route(/\/js\/(livery|livery-slots|car|helmet|showroom|kit2d)\.js(\?.*)?$/, r => { const f = new URL(r.request().url()).pathname.split('/').pop(); return r.fulfill({ status: 200, contentType: 'text/javascript', body: old[f] }); });
  if (saveAlpine) await page.addInitScript(s => { window.__SAVE_ALPINE = s; }, saveAlpine);
  page.on('pageerror', e => logs.push((withOld ? 'old: ' : 'new: ') + 'pageerror: ' + e.message));
  await page.goto(base + '/dev/fm_livery_artist-u10.html' + query, { waitUntil: 'commit', timeout: 60000 });
  await page.waitForFunction('window.__u10', null, { timeout: 250000 });
  const r = await page.evaluate('window.__u10');
  if (!withOld && process.argv[2] && !process.argv[2].startsWith('--')) await page.screenshot({ path: process.argv[2], fullPage: true });
  await ctx.close();
  return r;
}
try {
  if (Object.keys(old).length === MINE.length) {
    const A = await run('?base=1', true), B = await run('', false);
    for (const e of [...(A.errors || []).map(x => 'old: ' + x), ...(B.errors || []).map(x => 'new: ' + x)]) logs.push(e);
    // the livery cache key lists every car position, so it grew with the positions of update 11: the keys are checked for
    // being one per paint, everything else must be equal
    const names = Object.keys(A.reg), bad = names.filter(n => !/^key /.test(n) && A.reg[n] !== B.reg[n]);
    const keys = names.filter(n => /^key /.test(n)).map(n => B.reg[n]);
    ok('livery cache keys: one per paint', keys.length >= 14 && new Set(keys).size === keys.length && keys.every(k => typeof k === 'string' && k.length > 10), keys.length + ' keys');
    ok(`without a look everything paints as at ${REV}`, names.length >= 11 * 7 && Object.keys(B.reg).length === names.length && !bad.length, bad.length ? 'differs: ' + bad.join(', ') : (names.length - keys.length) + ' hashes and helmet keys equal');
    if (process.env.VERBOSE) for (const n of names) console.log(`     ${n}  ${String(A.reg[n]).slice(0, 60)}`);
    for (const c of B.cases) ok(c.name, c.ok, c.note);
    ok('the look checks ran', B.cases.length >= 20, B.cases.length + ' cases');
  }
  for (const e of logs) { fail++; console.log('error: ' + e); }
} finally { await browser.close(); }
console.log(`${pass}/${pass + fail} checks passed`);
console.log(fail ? 'FAILED' : 'OK');
process.exit(fail ? 1 : 0);
