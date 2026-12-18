// Update 14b (owner: fm_livery_artist): the look of a twelfth team named after a brand (def.identity).
// Part 1, plain Node: js/livery-slots.js. autoLivery with a brand (the curated racing colours of every engine maker of
//   js/data/paddock.js, a scheme around the brand colour for any other brand, the same result as before for a call with no
//   brand, compared with the file at FM_BASE_REV, default f3a7d36), identitySlots ('title' and 'second'), and the badge rule
//   (teamBadge, identityLogo, identityBadge: the brand's real logo file when one reads in a badge box, else the drawn badge in
//   the brand's colours; every file named exists on disk).
// Part 2, a browser without WebGL: dev/fm_livery_artist-u14.html paints the works cars of Porsche, Toyota, BMW and others with
//   and without a title partner, checks that the logo is on the leading positions and reads on the paint, the team mark on car,
//   kit and helmet, the badge at the sizes of the UI, and Hamilton's crown.
// Run inside the DOM lock:
//   FM_BASE=http://localhost:8814 NODE_PATH=/home/user/node_modules flock -w 900 /tmp/fm-dom.lock timeout 600 node tests/fm_livery_artist-u14.mjs [shot.png]
// Part 1 alone: node tests/fm_livery_artist-u14.mjs --node
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdtempSync, existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as SL from '../js/livery-slots.js';
import { TEAMS } from '../js/data/season.js';
import { BRANDS, brandById } from '../js/data/sponsors.js';
import { ENGINES } from '../js/data/paddock.js';
import { BRAND_LOGO } from '../js/data/brand-assets.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REV = process.env.FM_BASE_REV || 'f3a7d36';
let pass = 0, fail = 0;
const ok = (name, cond, note) => { if (cond) pass++; else fail++; if (!cond || process.env.VERBOSE) console.log((cond ? 'ok   ' : 'FAIL ') + name + (note ? '  ' + note : '')); };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const HEX = /^#[0-9A-F]{6}$/;
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const lin = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
const lum = h => { const c = rgb(h); return 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]); };
const contrast = (a, b) => { const x = lum(a) + 0.05, y = lum(b) + 0.05; return x > y ? x / y : y / x; };
const dist = (a, b) => Math.hypot(...rgb(a).map((v, i) => v - rgb(b)[i]));
const { autoLivery, identitySlots, teamBadge, drawnBadge, identityBadge, identityLogo, identityOf, brandLivery, MAKER_LIVERIES, ENTRY_DESIGNS } = SL;
const shape = a => !!a && HEX.test(a.colors.base) && HEX.test(a.colors.secondary) && HEX.test(a.colors.accent) && HEX.test(a.color) && HEX.test(a.color2) && ['gloss', 'matte'].includes(a.finish)
  && ENTRY_DESIGNS.some(d => d.id === a.design) && Object.keys(a).sort().join() === 'color,color2,colors,design,finish' && Object.keys(a.colors).join() === 'base,secondary,accent';

// ---------------------------------------------------------------- part 1
ok('exports: autoLivery, identitySlots, teamBadge, drawnBadge, identityBadge, identityLogo, identityOf, brandLivery, MAKER_LIVERIES', [autoLivery, identitySlots, teamBadge, drawnBadge, identityBadge, identityLogo, identityOf, brandLivery].every(f => typeof f === 'function') && !!MAKER_LIVERIES);

// every engine maker has its racing colours
const makers = [...new Set(ENGINES.map(e => e.brand))];
ok('makers: every engine maker of the paddock data has a brand record', ENGINES.length >= 14 && makers.every(b => brandById[b]), makers.filter(b => !brandById[b]).join(', '));
ok('makers: every one has curated racing colours and a design a founded team can choose', makers.every(b => MAKER_LIVERIES[b] && MAKER_LIVERIES[b].colors.length === 3 && MAKER_LIVERIES[b].colors.every(c => HEX.test(c)) && ENTRY_DESIGNS.some(d => d.id === MAKER_LIVERIES[b].design)), makers.filter(b => !MAKER_LIVERIES[b]).join(', '));
for (const e of ENGINES) {
  const m = MAKER_LIVERIES[e.brand]; if (!m) continue;
  const a = autoLivery({ name: `${brandById[e.brand].name} F1 Team`, engine: e.id, title: null, follow: 'name', brand: e.brand });
  ok(`autoLivery, ${e.brand}: the curated colours and design, in the shape core takes`, shape(a) && eq(Object.values(a.colors), m.colors) && a.design === m.design, JSON.stringify(a));
  const same = [autoLivery({ name: 'Anything Else Racing', engine: e.id, title: 'dhl', follow: 'title', brand: e.brand }), autoLivery({ name: '', engine: null, follow: 'engine', brand: e.brand }), autoLivery({ brand: e.brand })];
  ok(`autoLivery, ${e.brand}: the brand decides, whatever the name, the title partner and follow say`, same.every(x => eq(x.colors, a.colors) && x.design === a.design && x.finish === a.finish && x.color === a.color && x.color2 === a.color2));
  ok(`autoLivery, ${e.brand}: three paints that stand apart, and two UI colours that read on the dark UI`, dist(m.colors[0], m.colors[1]) > 80 && dist(m.colors[0], m.colors[2]) > 60 && dist(m.colors[1], m.colors[2]) > 60 && contrast(a.color, '#0B0B0F') >= 3 && contrast(a.color2, '#0B0B0F') >= 3 && dist(a.color, a.color2) > 60, `${a.color} ${a.color2}`);
}
{
  const P = MAKER_LIVERIES.porsche.colors, T = MAKER_LIVERIES.toyota.colors, B = MAKER_LIVERIES.bmw.colors;
  const white = c => lum(c) > 0.85, black = c => lum(c) < 0.02, red = c => rgb(c)[0] > 180 && rgb(c)[1] < 60 && rgb(c)[2] < 70, blue = c => rgb(c)[2] > 100 && rgb(c)[2] > rgb(c)[0] * 2;
  ok('Porsche: white and black with red', white(P[0]) && black(P[1]) && red(P[2]), P.join(' '));
  ok('Toyota: Gazoo Racing white, red and black', white(T[0]) && red(T[1]) && black(T[2]), T.join(' '));
  ok('BMW: white with M blue and M red', white(B[0]) && blue(B[1]) && red(B[2]), B.join(' '));
  ok('Toyota Gazoo Racing and General Motors resolve to their maker', eq(brandLivery('toyotagazooracing'), brandLivery('toyota')) && eq(brandLivery('gm'), brandLivery('cadillac')) && brandLivery('toyota').curated === true);
  ok('the three look different from each other', new Set([MAKER_LIVERIES.porsche, MAKER_LIVERIES.toyota, MAKER_LIVERIES.bmw].map(m => m.design + m.colors.join())).size === 3 && new Set([MAKER_LIVERIES.porsche.design, MAKER_LIVERIES.toyota.design, MAKER_LIVERIES.bmw.design]).size === 3);
}
// any other brand: a scheme around its colour
{
  const titles = BRANDS.filter(b => /^#[0-9a-f]{6}$/i.test(b.color || '') && !brandLivery(b.id).curated);
  const bad = [];
  for (const b of titles) {
    const a = autoLivery({ name: `${b.name} Racing`, engine: 'mercedes', title: b.id, follow: 'name', brand: b.id });
    if (!shape(a)) bad.push(b.id + ' shape');
    else if (a.colors.base !== b.color.toUpperCase()) bad.push(b.id + ' base');
    else if (contrast(a.colors.base, a.colors.secondary) < 2.4) bad.push(b.id + ' second paint too close');
    else if (dist(a.colors.accent, a.colors.base) < 40) bad.push(b.id + ' accent too close');
    else if (contrast(a.color, '#0B0B0F') < 3) bad.push(b.id + ' UI colour');
    else if (!eq(a, autoLivery({ name: `${b.name} F1 Team`, engine: 'mercedes', title: b.id, follow: 'engine', brand: b.id }))) bad.push(b.id + ' changes with the name');
  }
  ok(`autoLivery: each of the ${titles.length} other brands with a colour leads a three colour scheme that is the same for every name`, titles.length > 100 && !bad.length, bad.slice(0, 8).join(', '));
  const designs = new Set(titles.map(b => autoLivery({ brand: b.id }).design));
  ok('autoLivery: the brands spread over the designs', designs.size >= 5, [...designs].join(', '));
  ok('autoLivery: a brand with no colour on record is ignored', eq(autoLivery({ name: 'Apex Grand Prix', engine: 'mercedes', brand: 'no-such-brand' }), autoLivery({ name: 'Apex Grand Prix', engine: 'mercedes' })) && brandLivery('no-such-brand') === null);
}
// no brand: as before this update
let OLD = null;
try {
  const dir = mkdtempSync(path.join(tmpdir(), 'fm-u14-')); mkdirSync(path.join(dir, 'data'));
  for (const f of ['livery-slots.js', 'data/sponsors.js', 'data/paddock.js']) writeFileSync(path.join(dir, f.replace(/\.js$/, '.mjs')), execFileSync('git', ['show', `${REV}:js/${f}`], { cwd: root, maxBuffer: 64 << 20 }).toString('utf8').replace(/(\.\/data\/(?:sponsors|paddock))\.js/g, '$1.mjs'));
  OLD = await import(pathToFileURL(path.join(dir, 'livery-slots.mjs')).href);
} catch (e) { ok(`js/livery-slots.js at ${REV} can be read`, false, String(e.message).split('\n')[0]); }
if (OLD) {
  const names = ['Apex Grand Prix', 'Northwind Racing', 'Porsche Grand Prix', 'Team Meridian F1', 'Rolex Racing', 'Kestrel GP', 'Vanta', 'Toyota Gazoo Racing', 'A', '12', 'Écurie Étoile', 'BMW F1 Team'];
  const bad = [];
  for (const name of names) for (const engine of [null, 'mercedes', 'ferrari', 'honda', 'audi', 'redbullford']) for (const title of [null, 'dhl', 'oracle', 'santander', 'hp']) for (const follow of ['name', 'engine', 'title'])
    for (const extra of [{}, { brand: null }, { brand: undefined }]) if (!eq(OLD.autoLivery({ name, engine, title, follow }), autoLivery({ name, engine, title, follow, ...extra }))) bad.push([name, engine, title, follow].join('/'));
  ok(`autoLivery: a call with no brand gives what it gave at ${REV} (${names.length * 6 * 5 * 3 * 3} calls)`, !bad.length, bad.slice(0, 4).join(', '));
  const defs = [{ id: 'team12', code: 'APX', livery: { base: '#1F6FEB', secondary: '#F2F2F0', accent: '#FFB000' } }, { id: 'team12', name: 'Zenith Quattro Racing', color: '#0F8A5F', color2: '#FFB000' }, { id: 'team12' }];
  ok(`teamBadge: a team named after nobody has the badge it had at ${REV}`, defs.every(d => OLD.teamBadge(d) === teamBadge(d) && teamBadge(d) === drawnBadge(d) && /^data:image\/svg\+xml/.test(teamBadge(d))));
  ok(`slots and designs: nothing moved since ${REV}`, eq(OLD.SLOT_IDS, SL.SLOT_IDS.filter(id => !SL.SLOT_IDS_U16.includes(id) && !SL.SLOT_IDS_U17.includes(id))) && eq(OLD.DESIGNS, SL.DESIGNS) && TEAMS.every(t => OLD.SLOT_IDS.every(id => OLD.resolveSlots(t)[id] === SL.resolveSlots(t)[id]) && OLD.paintOf(t) === SL.paintOf(t)));
}

// the team colour in the interface: a colour of the brand that no team on the grid already has
{
  const grid = TEAMS.map(t => t.color.toUpperCase()), gapTo = (c, list) => Math.min(...list.map(t => SL.colourGap(c, t)));
  const P = autoLivery({ name: 'Porsche F1 Team', engine: 'porsche', brand: 'porsche' }), B = autoLivery({ name: 'BMW F1 Team', engine: 'bmw', brand: 'bmw' }), T = autoLivery({ name: 'Toyota Gazoo Racing', engine: 'toyota', brand: 'toyota' });
  ok('team colour: the grid colours are those of the eleven teams of the season data', eq(SL.gridColours().slice().sort(), grid.slice().sort()) && grid.length === 11);
  ok('team colour, Porsche: white is Haas and red is Ferrari, so the gold of the crest, clear of every team', P.color === '#DCB06E' && gapTo(P.color, grid) >= SL.COLOUR_CLEAR && gapTo('#F4F4F2', grid) < SL.COLOUR_CLEAR && gapTo('#D5001C', grid) < SL.COLOUR_CLEAR, `${P.color}, nearest team ${gapTo(P.color, grid).toFixed(1)}`);
  ok('team colour, BMW: its blue, clear of every team', B.color === '#81C4FF' && gapTo(B.color, grid) >= SL.COLOUR_CLEAR, `${B.color}, nearest team ${gapTo(B.color, grid).toFixed(1)}`);
  ok('team colour, Toyota: its red is Ferrari, so it keeps white', T.color === '#F4F4F2' && gapTo('#EB0A1E', grid) < SL.COLOUR_CLEAR, `red to the nearest team ${gapTo('#EB0A1E', grid).toFixed(1)}`);
  ok('team colour: the car paint is not touched by it', eq(Object.values(P.colors), MAKER_LIVERIES.porsche.colors) && eq(Object.values(B.colors), MAKER_LIVERIES.bmw.colors) && eq(Object.values(T.colors), MAKER_LIVERIES.toyota.colors) && P.design === 'split' && B.design === 'stripe' && T.design === 'band');
  const bad = [];
  for (const [k, m] of Object.entries(MAKER_LIVERIES)) {
    const free = autoLivery({ name: k, brand: k, taken: [] }), a = autoLivery({ name: k, brand: k }), own = [...m.colors, ...(m.ui || [])].map(c => c.toUpperCase());
    // with nobody on the grid: the first colour, as before. On the grid: that one, or a colour of the brand that is clear of all
    if (a.color !== free.color && !(own.includes(a.color) && gapTo(a.color, grid) >= SL.COLOUR_CLEAR && gapTo(free.color, grid) < SL.COLOUR_CLEAR)) bad.push(k + ' ' + a.color);
    if (a.color2 === a.color || !/^#[0-9A-F]{6}$/.test(a.color2) || !eq(a.colors, free.colors) || a.design !== free.design) bad.push(k + ' second ' + a.color2);
  }
  ok('team colour: for every maker the first colour, or a colour of the brand clear of the whole grid; the second differs', !bad.length, bad.join(', '));
  ok('team colour: the grid of the career decides', autoLivery({ name: 'Porsche', brand: 'porsche', taken: [] }).color === '#F4F4F2' && autoLivery({ name: 'Porsche', brand: 'porsche', taken: ['#DEE1E2', '#DCB06E'] }).color === '#D5001C'
    && autoLivery({ name: 'Porsche', brand: 'porsche', taken: ['#DEE1E2', '#DCB06E', '#E8002D'] }).color === '#F4F4F2' && autoLivery({ name: 'BMW', brand: 'bmw', taken: ['#DEE1E2', '#00A1E8', '#3671C6', '#E8002D'] }).color === '#81C4FF'
    && autoLivery({ name: 'BMW', brand: 'bmw', taken: ['#DEE1E2', '#7CC0FA'] }).color === '#E7222E');
  ok('team colour: teamColourFrom gives the first colour or one of the choices as it is, never a mix', SL.teamColourFrom('#F4F4F2', ['#111215', '#10327A'], ['#DEE1E2']) === '#F4F4F2' && SL.teamColourFrom('#F4F4F2', ['#ffb100'], ['#DEE1E2']) === '#FFB100' && SL.teamColourFrom('#F4F4F2', ['#FFB100'], []) === '#F4F4F2' && SL.teamColourFrom('#F4F4F2', [], ['#DEE1E2']) === '#F4F4F2');
  const dhl = { name: 'DHL F1 Team', engine: 'ferrari', title: 'dhl', brand: 'dhl' }, san = { name: 'Santander F1 Team', engine: 'ferrari', title: 'santander', brand: 'santander' };
  ok('team colour: a title partner keeps its own colour whatever the grid', eq(autoLivery(dhl), autoLivery({ ...dhl, taken: [] })) && eq(autoLivery(san), autoLivery({ ...san, taken: [] })) && eq(autoLivery(san), autoLivery({ ...san, taken: ['#EC0000'] })), autoLivery(san).color);
  ok('team colour: no brand, the livery ignores the grid', eq(autoLivery({ name: 'Apex Racing', engine: 'ferrari', follow: 'name' }), autoLivery({ name: 'Apex Racing', engine: 'ferrari', follow: 'name', taken: ['#000000'] })));
}

// identitySlots
{
  const t = identitySlots('title'), s = identitySlots('second'), prime = SL.SLOTS.filter(sl => sl.cls === 'prime' || sl.id === 'suitChest').map(sl => sl.id);
  ok('identitySlots: the title set starts with the four places a title partner holds today', eq(t.slice(0, 4), prime), t.join(', '));
  ok('identitySlots: both sets are real positions, and they share none', [...t, ...s].every(id => SL.SLOT_IDS.includes(id) && SL.slotById[id].cls !== 'board') && new Set([...t, ...s]).size === t.length + s.length, s.join(', '));
  for (const [k, set] of [['title', t], ['second', s]]) ok(`identitySlots: the ${k} set covers the car, the race suit, the team wear, the garage and the pit wall`,
    set.some(id => SL.slotById[id].area === 'car') && set.some(id => SL.slotById[id].area === 'suit') && set.some(id => ['cap', 'teamShirt', 'teamJacket'].includes(id)) && set.some(id => /^garage/.test(id)) && set.some(id => /^pitWall/.test(id)));
  ok('identitySlots: the second set is worth less than the title set, place for place on the car', identitySlots('second', 'car').length === 3 && identitySlots('title', 'car').length === 3 && identitySlots('second', 'car').every((id, i) => SL.slotById[id].exposure < SL.slotById[identitySlots('title', 'car')[i]].exposure));
  ok('identitySlots: an area filter, a fresh array each call, nothing for an unknown kind', eq(identitySlots('title', 'suit'), ['suitChest']) && identitySlots('title') !== identitySlots('title') && eq(identitySlots('nothing'), []) && eq(identitySlots(), []));
  ok('identitySlots: no position of either set is locked by a driver\'s personal mark', [...t, ...s].every(id => !SL.slotLocked('hamilton', id)));
}

// the badge rule
{
  const def = b => ({ id: 'team12', name: 'X', code: 'XYZ', identity: b, livery: { base: '#7A1FA2', secondary: '#F2F2F0', accent: '#FFB000' } });
  const fileOf = url => path.join(root, url.replace(/^\.\//, ''));
  const real = [], drawn = [];
  for (const b of makers) {
    const d = def(b), u = teamBadge(d), ul = teamBadge(d, { on: 'light' }), lg = identityLogo(d, { small: true }), e = BRAND_LOGO[b];
    const compact = !!e && (e.mark ? e.markAspect : e.aspect) <= 4;
    if (compact) {
      real.push(b);
      ok(`badge, ${b}: the real logo file, for dark and for light, both on disk with their PNG twins`, /^\.\/assets\/logos\/sponsors\/[a-z0-9-]+\.(svg|ui\.png)$/.test(u) && /^\.\/assets\/logos\/sponsors\/[a-z0-9-]+\.(svg|ui\.png)$/.test(ul) && existsSync(fileOf(u)) && existsSync(fileOf(ul)) && existsSync(fileOf(lg.png)) && existsSync(fileOf(identityLogo(d, { on: 'light', small: true }).png)) && lg.aspect <= 4 && lg.brand === b && u === identityBadge(d, { small: true }), `${u.split('/').pop()} / ${ul.split('/').pop()}`);
    } else {
      drawn.push(b);
      ok(`badge, ${b}: only a wide wordmark on file, so the drawn badge, in the brand's colours`, /^data:image\/svg\+xml/.test(u) && u === drawnBadge(d) && lg === null && eq(Object.values(SL.badgeColours(d)), MAKER_LIVERIES[b].colors) && decodeURIComponent(u).includes(MAKER_LIVERIES[b].colors[0]) && !decodeURIComponent(u).includes('#7A1FA2'), e ? `${e.aspect}:1` : 'no logo');
    }
    const full = identityBadge(d), fl = identityBadge(d, { on: 'light' });
    ok(`badge, ${b}: the full logo for a header and the preview is on disk`, !!full && !!fl && existsSync(fileOf(full)) && existsSync(fileOf(fl)), full ? full.split('/').pop() : 'none');
  }
  ok('badge: Porsche, Toyota, BMW and Renault are real logo files; a maker with only a wide wordmark keeps the drawn badge', ['porsche', 'toyota', 'bmw', 'renault'].every(b => real.includes(b)) && drawn.every(b => !BRAND_LOGO[b] || (!BRAND_LOGO[b].mark && BRAND_LOGO[b].aspect > 4)), `real: ${real.join(', ')}; drawn: ${drawn.join(', ')}`);
  ok('badge: the same record gives the same string', makers.every(b => teamBadge(def(b)) === teamBadge(def(b))));
  ok('badge: a white or black logo is never put on its own colour', makers.every(b => { const d = def(b), a = identityLogo(d, { on: 'dark' }), l = identityLogo(d, { on: 'light' }); return a.variant !== 'black' && l.variant !== 'white'; }));
  ok('badge: no identity, an unknown brand, a brand with no logo: the drawn badge of update 12', [null, undefined, '', 'no-such-brand'].every(b => teamBadge(def(b)) === drawnBadge({ ...def(b), identity: null }) && identityBadge(def(b)) === null && identityOf(def(b)) === null));
  ok('badge: a title partner as identity uses its real logo when it is compact', (() => { const u = teamBadge(def('dhl')), e = BRAND_LOGO.dhl; return e && e.aspect <= 4 ? u.startsWith('./assets/') : u.startsWith('data:'); })() && identityBadge(def('dhl')) !== null);
  ok('badge: the 2026 teams have no identity', TEAMS.every(t => identityOf(t) === null && identityBadge(t) === null));
}
console.log(`node part: ${pass}/${pass + fail} checks passed`);
if (process.argv.includes('--node')) { console.log(fail ? 'FAILED' : 'OK'); process.exit(fail ? 1 : 0); }

// ---------------------------------------------------------------- part 2
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = process.env.FM_BASE || 'http://localhost:8814';
const browser = await chromium.launch({ channel: 'chromium' });
const logs = [];
try {
  const ctx = await browser.newContext({ viewport: { width: 1320, height: 900 } }), page = await ctx.newPage();
  // the save server (port 8003) is answered here: nothing this page does can reach the real one
  await page.route(/^https?:\/\/(localhost|127\.0\.0\.1):8003\//, r => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: r.request().method() === 'GET' ? '[]' : '{}' }));
  page.on('pageerror', e => logs.push('pageerror: ' + e.message));
  await page.goto(base + '/dev/fm_livery_artist-u14.html', { waitUntil: 'commit', timeout: 60000 });
  await page.waitForFunction('window.__u14', null, { timeout: 500000 });
  const r = await page.evaluate('window.__u14');
  if (process.argv[2] && !process.argv[2].startsWith('--')) await page.screenshot({ path: process.argv[2], fullPage: true });
  await ctx.close();
  for (const e of r.errors || []) logs.push(e);
  for (const c of r.cases) ok(c.name, c.ok, c.note);
  ok('the update 14b checks ran', r.cases.length >= 60, r.cases.length + ' cases');
  for (const e of logs) { fail++; console.log('error: ' + e); }
} finally { await browser.close(); }
console.log(`${pass}/${pass + fail} checks passed`);
console.log(fail ? 'FAILED' : 'OK');
process.exit(fail ? 1 : 0);
