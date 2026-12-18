// Update 12 (owner: fm_livery_artist): the look of a founded twelfth team (id 'team12').
// Part 1, plain Node: js/livery-slots.js. autoLivery (deterministic, colours from the brand data, the shape core asks for),
//   teamBadge and designThumb (SVG data URLs with no text, font or outside file), the design lists (a 2026 team keeps its three,
//   a founded team gets six), and the real careers in /tmp/u10 (read only, when they are there): every team in them chooses from
//   the same designs, paints the same and resolves the same positions as with the file at FM_BASE_REV (default 9b65cf3).
// Part 2, a browser without WebGL: dev/fm_livery_artist-u12.html paints a founded team's car in every design with every car
//   position sold, its kit, garage scenes and helmet, and loads the cards and the badge as the UI does.
// That the 11 teams of 2026 paint as before is the business of tests/fm_livery_artist-u11.mjs and -u10.mjs (pixel hashes against
// FM_BASE_REV); run them with this one.
// Run inside the DOM lock:
//   NODE_PATH=/home/user/node_modules flock -w 900 /tmp/fm-dom.lock timeout 600 node tests/fm_livery_artist-u12.mjs [shot.png]
// Part 1 alone: node tests/fm_livery_artist-u12.mjs --node
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, existsSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as SL from '../js/livery-slots.js';
import { TEAMS } from '../js/data/season.js';
import { BRANDS, brandById } from '../js/data/sponsors.js';
import { ENGINES, engineById } from '../js/data/paddock.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REV = process.env.FM_BASE_REV || '9b65cf3';
let pass = 0, fail = 0;
const ok = (name, cond, note) => { if (cond) pass++; else fail++; if (!cond || process.env.VERBOSE) console.log((cond ? 'ok   ' : 'FAIL ') + name + (note ? '  ' + note : '')); };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const HEX = /^#[0-9A-F]{6}$/;
const svgOf = url => decodeURIComponent(String(url).split(',').slice(1).join(','));
const plainSvg = url => { const s = svgOf(url); return /^data:image\/svg\+xml/.test(url) && /^<svg [^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/.test(s) && /<\/svg>$/.test(s) && !/<text|<foreignObject|<image|<use|href=|url\(http|font-family|<script/i.test(s); };

// ---------------------------------------------------------------- part 1
const { DESIGNS, TEAM_DESIGNS, ENTRY_DESIGNS, designsFor, autoLivery, teamBadge, designThumb } = SL;
ok('designs: the three of the 2026 teams first, then four for a founded team', eq(DESIGNS.map(d => d.id), ['real', 'heritage', 'stealth', 'split', 'stripe', 'fade', 'band']) && eq(TEAM_DESIGNS, DESIGNS.slice(0, 3)) && eq(ENTRY_DESIGNS, DESIGNS.slice(1)));
ok('designs: every one has a label of its own, no dash, emoji or exclamation point', new Set(DESIGNS.map(d => d.label)).size === DESIGNS.length && DESIGNS.every(d => d.label && d.label.length <= 40 && !/[\u2014\u2013!]|[\u{1F300}-\u{1FAFF}]/u.test(d.label)), DESIGNS.map(d => d.label).join(' | '));
ok('designsFor: each 2026 team keeps its three designs', TEAMS.every(t => designsFor(t.id) === TEAM_DESIGNS && designsFor(t) === TEAM_DESIGNS));
ok('designsFor: Alpine with the Gucci look gets the look first, then the same three', (() => { const d = designsFor('alpine', 'gucci'); return d.length === 4 && d[0].id === 'gucci' && eq(d.slice(1), TEAM_DESIGNS); })());
ok('designsFor: a founded team gets the six that are nobody\'s race livery', designsFor('team12') === ENTRY_DESIGNS && designsFor({ id: 'team12' }) === ENTRY_DESIGNS && ENTRY_DESIGNS.length === 6 && !ENTRY_DESIGNS.some(d => d.id === 'real'));
ok('paintOf: a founded team paints the design it chose', ENTRY_DESIGNS.every(d => SL.paintOf({ id: 'team12', livery: { design: d.id } }) === d.id));
ok('defaults: a founded team starts with every position empty', eq(Object.keys(SL.defaultSlots('team12')), SL.SLOT_IDS) && Object.values(SL.defaultSlots('team12')).every(v => v === null));
{
  const tv = { id: 'team12', livery: { slots: { sidepod: 'oracle', rearWing: 'oracle', suitChest: 'oracle', noSuchPlace: 'dhl' } } }, r = SL.resolveSlots(tv);
  ok('slots: a founded team keeps what it sold and nothing else', r.sidepod === 'oracle' && r.rearWing === 'oracle' && r.suitChest === 'oracle' && !('noSuchPlace' in r) && Object.values(r).filter(Boolean).length === 3);
}

// autoLivery
const shape = a => a && HEX.test(a.colors.base) && HEX.test(a.colors.secondary) && HEX.test(a.colors.accent) && HEX.test(a.color) && HEX.test(a.color2) && ['gloss', 'matte'].includes(a.finish) && ENTRY_DESIGNS.some(d => d.id === a.design) && a.color !== a.color2 && a.colors.base !== a.colors.secondary;
const names = ['Apex Grand Prix', 'Northwind Racing', 'Halcyon', 'Team Meridian F1', 'Aurora Motorsport', 'Kestrel GP', 'Vanta', 'Solstice Racing', 'Ironbridge', 'Blue Harbor', 'Lumen', 'Tidewater Grand Prix', 'A', '12', 'Écurie Étoile', '  '];
const titled = BRANDS.filter(b => /^#[0-9a-fA-F]{6}$/.test(b.color || '')).map(b => b.id);
{
  let bad = [], n = 0;
  for (const name of names) for (const follow of ['name', 'engine', 'title', 'something else', undefined]) for (const engine of [null, ...ENGINES.map(e => e.id)]) for (const title of [null, 'oracle', 'rolex', 'gucci', 'no-such-brand']) {
    const args = { name, engine, title, follow }, a = autoLivery(args); n++;
    if (!shape(a)) bad.push(JSON.stringify(args) + ' -> ' + JSON.stringify(a));
    else if (!eq(a, autoLivery({ ...args }))) bad.push('not the same twice: ' + JSON.stringify(args));
  }
  for (const title of titled) { const a = autoLivery({ name: 'Apex Grand Prix', engine: 'mercedes', title, follow: 'title' }); n++; if (!shape(a)) bad.push(title + ' -> ' + JSON.stringify(a)); else if (a.colors.base !== brandById[title].color.toUpperCase()) bad.push(title + ': base is not the brand colour'); }
  ok('autoLivery: valid and the same twice for every name, engine, title and follow', !bad.length, bad.length ? bad.slice(0, 4).join(' ; ') : n + ' liveries');
  ok('autoLivery: with no arguments at all', shape(autoLivery()) && shape(autoLivery({})) && eq(autoLivery(), autoLivery({})));
}
ok('autoLivery: follow the title partner takes its colour from the brand data', titled.length > 100 && autoLivery({ name: 'Apex Grand Prix', engine: 'mercedes', title: 'oracle', follow: 'title' }).colors.base === brandById.oracle.color.toUpperCase(), titled.length + ' brands with a colour');
ok('autoLivery: follow the engine takes the maker\'s colour', ENGINES.filter(e => brandById[e.brand] && HEX.test(String(brandById[e.brand].color).toUpperCase())).every(e => autoLivery({ name: 'Apex Grand Prix', engine: e.id, title: 'oracle', follow: 'engine' }).colors.base === brandById[e.brand].color.toUpperCase()), ENGINES.map(e => e.id + ':' + e.brand).join(' '));
ok('autoLivery: a brand in the team name leads when the name is followed', SL.brandInName('Rolex Racing') === 'rolex' && autoLivery({ name: 'Rolex Racing', follow: 'name' }).colors.base === brandById.rolex.color.toUpperCase() && SL.brandInName('Apex Grand Prix') === null && SL.brandInName('Team Racing F1') === null);
ok('autoLivery: a name with no brand takes one of the twelve palettes, by the name alone', (() => {
  const pal = SL.NAME_PALETTES.map(p => p.join());
  const a = autoLivery({ name: 'Apex Grand Prix', engine: 'ferrari', follow: 'name' }), b = autoLivery({ name: 'Apex Grand Prix', engine: 'honda', title: 'dhl', follow: 'name' });
  const seen = new Set(names.concat(Array.from({ length: 60 }, (_, i) => 'Team ' + String.fromCharCode(65 + i % 26) + i)).map(n => Object.values(autoLivery({ name: n }).colors).join()));
  return SL.NAME_PALETTES.length === 12 && pal.includes(Object.values(a.colors).join()) && eq(a.colors, b.colors) && [...seen].every(s => pal.includes(s)) && seen.size >= 8;
})());
ok('autoLivery: names spread over the designs', new Set(Array.from({ length: 80 }, (_, i) => autoLivery({ name: 'Team ' + i }).design)).size === ENTRY_DESIGNS.length);
ok('autoLivery: a matte finish only on the stealth design', Array.from({ length: 80 }, (_, i) => autoLivery({ name: 'Team ' + i })).every(a => (a.finish === 'matte') === (a.design === 'stealth')));
// colours the dark UI can show: neither team colour is close to its background
{
  const lum = h => { const c = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const dim = [];
  for (const title of titled) { const a = autoLivery({ name: 'Apex Grand Prix', title, follow: 'title' }); if (lum(a.color) < 0.035) dim.push(title + ' ' + a.color); }
  ok('autoLivery: the team colour for the dark UI is never near black', !dim.length, dim.slice(0, 6).join(', '));
}

// teamBadge
{
  const def = { id: 'team12', name: 'Apex Grand Prix', short: 'Apex', code: 'APX', color: '#C74634', color2: '#00D2BE', livery: { base: '#C74634', secondary: '#14161A', accent: '#00D2BE' } };
  const a = teamBadge(def), b = teamBadge({ ...def, livery: { ...def.livery } }), s = svgOf(a);
  ok('teamBadge: an SVG data URL, 3 to 2, drawn with paths alone', plainSvg(a) && /viewBox="0 0 96 64"/.test(s) && /<path /.test(s), a.length + ' chars');
  ok('teamBadge: the same record gives the same string', a === b);
  ok('teamBadge: the team colour is in it', s.includes('#C74634'));
  ok('teamBadge: another code or another colour is another badge', teamBadge({ ...def, code: 'ZQR' }) !== a && teamBadge({ ...def, livery: { ...def.livery, base: '#1F6FEB' } }) !== a);
  ok('teamBadge: the colours a player repaints the car with do not change the badge', teamBadge({ ...def, livery: { ...def.livery, colors: { base: '#00FF00', secondary: '#FF00FF', accent: '#0000FF' } } }) === a);
  ok('teamBadge: UI colours alone are enough', plainSvg(teamBadge({ id: 'team12', name: 'Apex Grand Prix', code: 'APX', color: '#C74634', color2: '#00D2BE' })) && svgOf(teamBadge({ id: 'team12', code: 'APX', color: '#C74634', color2: '#00D2BE' })).includes('#C74634'));
  ok('teamBadge: a bare id, an empty record and nothing at all still give a badge', [{ id: 'team12' }, {}, null, undefined, { id: 'team12', code: '' }, { id: 'team12', name: 'Écurie Étoile' }, { id: 'team12', code: 'a1!' }].every(d => plainSvg(teamBadge(d))));
  ok('badgeLetters: the code, or the initials of the name', SL.badgeLetters({ code: 'apx' }) === 'APX' && SL.badgeLetters({ name: 'Apex Grand Prix' }).length === 3 && /^[A-Z0-9]{1,3}$/.test(SL.badgeLetters({ id: 'team12' })));
  const codes = []; for (const ch of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789') codes.push(teamBadge({ id: 'team12', code: ch + ch + ch }));
  ok('teamBadge: every letter and digit draws, each its own', codes.every(plainSvg) && new Set(codes).size === 36);
}

// designThumb
{
  const C = { base: '#1F6FEB', secondary: '#F2F2F0', accent: '#FFB000' }, th = DESIGNS.map(d => designThumb(d.id, C));
  ok('designThumb: an SVG data URL of 160 by 64 for every design, drawn with shapes alone', th.every(u => plainSvg(u) && /width="160"/.test(svgOf(u)) && /height="64"/.test(svgOf(u))), th.map(u => u.length).join(' '));
  // 'real' is a 2026 team's own race livery: no card of its own here (it is not offered to a founded team), it draws as the first generic design
  ok('designThumb: each of the six designs of a founded team its own picture', new Set(th.slice(1)).size === ENTRY_DESIGNS.length && th[0] === th[1]);
  ok('designThumb: the same arguments give the same string, other colours another', eq(th, DESIGNS.map(d => designThumb(d.id, { ...C }))) && ENTRY_DESIGNS.every(d => designThumb(d.id, { ...C, base: '#0F8A5F' }) !== designThumb(d.id, C)));
  ok('designThumb: the team\'s colours are in the four new designs', ['split', 'stripe', 'fade', 'band'].every(id => { const s = svgOf(designThumb(id, C)); return s.includes('#1F6FEB') && (s.includes('#F2F2F0') || s.includes('#FFB000')); }));
  ok('designThumb: an unknown design or no colours still gives a picture', plainSvg(designThumb('no-such-design', C)) && plainSvg(designThumb('split')) && plainSvg(designThumb('split', {})) && plainSvg(designThumb('split', { base: 'red' })));
}

// the real careers: nothing of a team in them reads differently than with the file at REV
let OLD = null;
try {
  const src = execFileSync('git', ['show', `${REV}:js/livery-slots.js`], { cwd: root, maxBuffer: 64 << 20 }).toString('utf8');
  const dir = mkdtempSync(path.join(tmpdir(), 'fm-u12-')), file = path.join(dir, 'livery-slots-base.mjs');
  writeFileSync(file, src); OLD = await import(pathToFileURL(file).href);
} catch (e) { ok(`js/livery-slots.js at ${REV} can be read`, false, String(e.message).split('\n')[0]); }
if (OLD) {
  ok(`the three designs of the 2026 teams are those of ${REV}`, eq(OLD.DESIGNS, TEAM_DESIGNS));
  ok(`the 2026 teams: designs, paint and the positions known at ${REV} as before`, TEAMS.every(t => eq(OLD.designsFor(t), designsFor(t)) && OLD.paintOf(t) === SL.paintOf(t) && OLD.SLOT_IDS.every(id => OLD.resolveSlots(t)[id] === SL.resolveSlots(t)[id])));
  const dir = '/tmp/u10', saves = existsSync(dir) ? readdirSync(dir).filter(f => /^save-.*\.json$/.test(f)) : [];
  for (const f of saves) {
    const file = path.join(dir, f), raw = readFileSync(file), before = createHash('sha1').update(raw).digest('hex'), st = JSON.parse(raw.toString('utf8'));
    const ids = Object.keys(st.teams || {}), bad = [];
    for (const id of ids) {
      const t = Object.assign({ id }, st.teams[id]);
      if (!eq(OLD.designsFor(t), designsFor(t))) bad.push(id + ' designs');
      if (OLD.paintOf(t) !== SL.paintOf(t)) bad.push(id + ' paint');
      if ((OLD.lookOf(t) || {}).id !== (SL.lookOf(t) || {}).id) bad.push(id + ' look');
      const a = OLD.resolveSlots(t), b = SL.resolveSlots(t); for (const k of OLD.SLOT_IDS) if (a[k] !== b[k]) bad.push(id + ' ' + k);
    }
    ok(`save ${f}: ${ids.length} teams choose, paint and place as at ${REV}`, ids.length === 11 && !bad.length && !ids.includes('team12'), bad.slice(0, 5).join(', '));
    ok(`save ${f}: read only`, createHash('sha1').update(readFileSync(file)).digest('hex') === before);
  }
  if (!saves.length) console.log('note: no careers in /tmp/u10, the save checks were skipped');
}
console.log(`node part: ${pass}/${pass + fail} checks passed`);
if (process.argv.includes('--node')) { console.log(fail ? 'FAILED' : 'OK'); process.exit(fail ? 1 : 0); }

// ---------------------------------------------------------------- part 2
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = process.env.FM_BASE || 'http://localhost:8801';
const browser = await chromium.launch({ channel: 'chromium' });
const logs = [];
try {
  const ctx = await browser.newContext({ viewport: { width: 1320, height: 900 } }), page = await ctx.newPage();
  // the save server (port 8003) is answered here: nothing this page does can reach the real one
  await page.route(/^https?:\/\/(localhost|127\.0\.0\.1):8003\//, r => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: r.request().method() === 'GET' ? '[]' : '{}' }));
  page.on('pageerror', e => logs.push('pageerror: ' + e.message));
  await page.goto(base + '/dev/fm_livery_artist-u12.html', { waitUntil: 'commit', timeout: 60000 });
  await page.waitForFunction('window.__u12', null, { timeout: 500000 });
  const r = await page.evaluate('window.__u12');
  if (process.argv[2] && !process.argv[2].startsWith('--')) await page.screenshot({ path: process.argv[2], fullPage: true });
  await ctx.close();
  for (const e of r.errors || []) logs.push(e);
  for (const c of r.cases) ok(c.name, c.ok, c.note);
  ok('the update 12 checks ran', r.cases.length >= 70, r.cases.length + ' cases');
  for (const e of logs) { fail++; console.log('error: ' + e); }
} finally { await browser.close(); }
console.log(`${pass}/${pass + fail} checks passed`);
console.log(fail ? 'FAILED' : 'OK');
process.exit(fail ? 1 : 0);
