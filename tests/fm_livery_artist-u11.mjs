// Update 11 (owner: fm_livery_artist): more positions to sell. Six on the car, ten in the garage, on the pit wall and the pit
// board, and a partner board of 60 names in two rows.
// Part 1, plain Node: the tables of js/livery-slots.js (SLOTS, SLOT_IDS_U11, BOARD_PLACES, SLOT_VIEW, defaults), compared with the
//   same file at the commit before update 11 (FM_BASE_REV, default 9b65cf3), and the real careers in /tmp/u10 (read only, when
//   they are there): every position of every team in them resolves as before and every new one is empty.
// Part 2, a browser without WebGL: dev/fm_livery_artist-u11.html is opened twice. The first time the six painter files are answered
//   with their content at FM_BASE_REV, the second time they are the working files. With the new positions empty the atlas
//   (outside the two new frames), the 2D kit sheets and the helmet skins of all 11 teams and of Gucci Racing Alpine must hash the
//   same in both. The second page then sells every new position on every team and checks where the ink went, the four scenes of
//   renderGarage, the board with 0, 12, 38 and 60 names, a team id no table knows, and the kit of a team that picks another paint
//   than its look.
// Run inside the DOM lock:
//   NODE_PATH=/home/user/node_modules flock -w 900 /tmp/fm-dom.lock timeout 800 node tests/fm_livery_artist-u11.mjs [shot.png]
// Part 1 alone: node tests/fm_livery_artist-u11.mjs --node
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, existsSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as SL from '../js/livery-slots.js';
import { TEAMS } from '../js/data/season.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REV = process.env.FM_BASE_REV || '9b65cf3';
let pass = 0, fail = 0;
const ok = (name, cond, note) => { if (cond) pass++; else fail++; if (!cond || process.env.VERBOSE) console.log((cond ? 'ok   ' : 'FAIL ') + name + (note ? '  ' + note : '')); };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---------------------------------------------------------------- part 1
const MINE = ['livery.js', 'livery-slots.js', 'car.js', 'helmet.js', 'showroom.js', 'kit2d.js'];
const old = {};
try { for (const f of MINE) old[f] = execFileSync('git', ['show', `${REV}:js/${f}`], { cwd: root, maxBuffer: 64 << 20 }).toString('utf8'); }
catch (e) { ok(`the painter files at ${REV} can be read`, false, String(e.message).split('\n')[0]); }
let OLD = null;
if (old['livery-slots.js']) {
  const dir = mkdtempSync(path.join(tmpdir(), 'fm-u11-')), file = path.join(dir, 'livery-slots-base.mjs');
  writeFileSync(file, old['livery-slots.js']);
  OLD = await import(pathToFileURL(file).href);
}
const { SLOTS, SLOT_IDS, SLOT_IDS_U11, BOARD_PLACES, SLOT_VIEW, slotById } = SL;
const CAR = ['noseFlank', 'haloSide', 'sidepodInlet', 'fwEndplateInner', 'rearCrash', 'rearWingMain'];
const KIT = ['garageHeader', 'garageWallLeft', 'garageWallRight', 'garageFloor', 'garageCabinets', 'tyreBlankets', 'pitWallCanopy', 'pitWallScreens', 'pitWallSide', 'pitBoard'];
const BOARD = ['boardTop', 'boardRow'];
ok('SLOT_IDS_U11: six on the car, ten around the garage, two board rows', eq(SLOT_IDS_U11, [...CAR, ...KIT, ...BOARD]), SLOT_IDS_U11.length + ' ids');
ok('every new id is in SLOTS once, with a label', SLOT_IDS_U11.every(id => SLOTS.filter(s => s.id === id).length === 1 && slotById[id].label) && new Set(SLOT_IDS).size === SLOT_IDS.length);
ok('new car ids are car positions, the rest kit', CAR.every(id => slotById[id].area === 'car') && [...KIT, ...BOARD].every(id => slotById[id].area === 'kit'));
ok('the dropped ids are not there', !SLOT_IDS.includes('beamWing') && !SLOT_IDS.includes('pitJack'));
ok('labels: Tool cabinets, no dash, emoji or exclamation point', slotById.garageCabinets.label === 'Tool cabinets' && SLOT_IDS_U11.every(id => !/[\u2014\u2013!]|[\u{1F300}-\u{1FAFF}]/u.test(slotById[id].label)));
ok('class and exposure of every new id', SLOT_IDS_U11.every(id => ['prime', 'major', 'minor', 'trim', 'board'].includes(slotById[id].cls) && slotById[id].exposure >= 1 && ['tv', 'paddock'].includes(slotById[id].vis)));
ok('board rows: 8 headline places and 52 standard, 60 in all', eq(BOARD_PLACES, { boardTop: 8, boardRow: 52 }) && slotById.boardTop.cls === 'board' && slotById.boardRow.cls === 'board' && slotById.garageBoard.cls === 'board' && !slotById.garageBoard.places);
ok('SLOT_VIEW: every position has a view', SLOT_IDS.every(id => typeof SLOT_VIEW[id] === 'string') && Object.keys(SLOT_VIEW).every(id => SLOT_IDS.includes(id)));
const VIEWS = ['car', 'side', 'top', 'rear', 'onboard', 'helmet-front', 'helmet-side', 'helmet-top', 'helmet-rear', 'driver-front', 'driver-back', 'wear', 'garage', 'pitwall', 'paddock', 'board'];
ok('SLOT_VIEW: only known views', Object.values(SLOT_VIEW).every(v => VIEWS.includes(v)), [...new Set(Object.values(SLOT_VIEW))].join(', '));
ok('SLOT_VIEW: the scenes of the new ids', KIT.slice(0, 6).every(id => SLOT_VIEW[id] === 'garage') && KIT.slice(6).every(id => SLOT_VIEW[id] === 'pitwall') && BOARD.every(id => SLOT_VIEW[id] === 'board')
  && SLOT_VIEW.garageBoard === 'board' && SLOT_VIEW.pitWall === 'pitwall' && ['backdrop', 'transporter', 'hospitality'].every(id => SLOT_VIEW[id] === 'paddock') && SLOT_VIEW.garage === 'garage' && SLOT_VIEW.pitGantry === 'garage');
ok('defaults: every new id is empty on every team', TEAMS.every(t => SLOT_IDS_U11.every(id => SL.defaultSlots(t.id)[id] === null)) && SLOT_IDS_U11.every(id => SL.defaultSlots('team12')[id] === null));
ok('defaults: an id no table knows gets every position, all empty', eq(Object.keys(SL.defaultSlots('team12')), SLOT_IDS) && Object.values(SL.defaultSlots('team12')).every(v => v === null));
if (OLD) {
  const before = OLD.SLOT_IDS;
  ok(`positions of ${REV} are all still there, in the same order`, eq(SLOT_IDS.filter(id => before.includes(id)), before) && eq(SLOT_IDS.filter(id => !before.includes(id) && !SL.SLOT_IDS_U16.includes(id) && !SL.SLOT_IDS_U17.includes(id)), SLOT_IDS_U11), `${before.length} then, ${SLOT_IDS.length} now`);
  ok('no old position changed its class, exposure, area or label', before.every(id => eq(OLD.slotById[id], slotById[id])));
  ok('defaults of the old positions did not change', TEAMS.every(t => before.every(id => OLD.defaultSlots(t.id)[id] === SL.defaultSlots(t.id)[id])));
  ok('views of the old car, suit, helmet and wear positions did not change', before.every(id => OLD.SLOT_VIEW[id] === SLOT_VIEW[id] || OLD.SLOT_VIEW[id] === 'garage'));
  ok('looks, designs and personal marks did not change', eq(OLD.TEAM_LOOKS, SL.TEAM_LOOKS) && eq(OLD.DESIGNS, SL.TEAM_DESIGNS) && eq(OLD.PERSONAL_MARKS, SL.PERSONAL_MARKS) && eq(OLD.SLOT_IDS_V1, SL.SLOT_IDS_V1) && eq(OLD.SLOT_IDS_U5, SL.SLOT_IDS_U5));
}
// dressOf: suits, wear, garage and visor strip follow the paint of the car
{
  const v = (look, design) => ({ id: 'alpine', look, livery: { design } }), G = SL.TEAM_LOOKS.alpine.gucci;
  ok('dressOf: the look dresses the team only while the car wears its paint', SL.dressOf(v('gucci', null)) === G && SL.dressOf(v('gucci', 'gucci')) === G && SL.dressOf(v('gucci', 'real')) === null && SL.dressOf(v('gucci', 'heritage')) === null
    && SL.dressOf(v('gucci', 'stealth')) === null && SL.dressOf(v(null, null)) === null && SL.dressOf(null) === null && TEAMS.every(t => SL.dressOf(t) === null));
}
// the real careers
const dir = '/tmp/u10', saves = existsSync(dir) ? readdirSync(dir).filter(f => /^save-.*\.json$/.test(f)) : [];
const fromSaves = {};
for (const f of saves) {
  const file = path.join(dir, f), raw = readFileSync(file), before = createHash('sha1').update(raw).digest('hex'), st = JSON.parse(raw.toString('utf8'));
  const teams = Object.values(st.teams || {});
  let same = true, empty = true, kept = 0;
  for (const t of teams) {
    const now = SL.resolveSlots(t);
    for (const id of SLOT_IDS_U11) if (now[id] !== null) empty = false;
    if (OLD) { const was = OLD.resolveSlots(t); for (const id of OLD.SLOT_IDS) { if (was[id] !== now[id]) same = false; else if (now[id]) kept++; } }
  }
  // a career played on after update 11 has sold some of the new positions: the record itself holds a brand there
  const later = teams.some(t => SLOT_IDS_U11.some(id => !!(t.livery && t.livery.slots && t.livery.slots[id])));
  if (later) ok(`save ${f}: ${teams.length} teams, a career played after update 11 (new positions in use)`, teams.length >= 11);
  else ok(`save ${f}: ${teams.length} teams, every new position empty`, teams.length >= 11 && empty);
  if (OLD) ok(`save ${f}: every placed partner where it was`, same && kept > 0, kept + ' placements');
  ok(`save ${f}: read only`, createHash('sha1').update(readFileSync(file)).digest('hex') === before);
  // the player's team of each career goes to the browser part: its positions, partners and board
  const p = st.teams && st.teams[st.teamId];
  if (!later && p && p.livery && p.livery.slots) fromSaves[f.replace(/^save-|\.json$/g, '')] = { id: p.id, slots: p.livery.slots, colors: p.livery.colors || null, design: p.livery.design || null };
}
if (!saves.length) console.log('note: no careers in /tmp/u10, the save checks were skipped');
console.log(`node part: ${pass}/${pass + fail} checks passed`);
if (process.argv.includes('--node')) { console.log(fail ? 'FAILED' : 'OK'); process.exit(fail ? 1 : 0); }

// ---------------------------------------------------------------- part 2
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = process.env.FM_BASE || 'http://localhost:8801';
const browser = await chromium.launch({ channel: 'chromium' });
const logs = [];
async function run(query, withOld) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } }), page = await ctx.newPage();
  // the save server (port 8003) is answered here: nothing these pages do can reach the real one
  await page.route(/^https?:\/\/(localhost|127\.0\.0\.1):8003\//, r => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: r.request().method() === 'GET' ? '[]' : '{}' }));
  if (withOld) await page.route(/\/js\/(livery|livery-slots|car|helmet|showroom|kit2d)\.js(\?.*)?$/, r => { const f = new URL(r.request().url()).pathname.split('/').pop(); return r.fulfill({ status: 200, contentType: 'text/javascript', body: old[f] }); });
  await page.addInitScript(s => { window.__SAVES = s; }, fromSaves);
  page.on('pageerror', e => logs.push((withOld ? 'old: ' : 'new: ') + 'pageerror: ' + e.message));
  await page.goto(base + '/dev/fm_livery_artist-u11.html' + query, { waitUntil: 'commit', timeout: 60000 });
  await page.waitForFunction('window.__u11', null, { timeout: 500000 });
  const r = await page.evaluate('window.__u11');
  if (!withOld && process.argv[2] && !process.argv[2].startsWith('--')) await page.screenshot({ path: process.argv[2], fullPage: true });
  await ctx.close();
  return r;
}
try {
  if (Object.keys(old).length === MINE.length) {
    const A = await run('?base=1', true), B = await run('', false);
    for (const e of [...(A.errors || []).map(x => 'old: ' + x), ...(B.errors || []).map(x => 'new: ' + x)]) logs.push(e);
    const names = Object.keys(A.reg), bad = names.filter(n => A.reg[n] !== B.reg[n]);
    ok(`with the new positions empty everything paints as at ${REV}`, names.length >= 12 * 6 && Object.keys(B.reg).length === names.length && !bad.length, bad.length ? 'differs: ' + bad.join(', ') : names.length + ' hashes equal');
    if (process.env.VERBOSE) for (const n of names) console.log(`     ${n}  ${String(A.reg[n]).slice(0, 60)}`);
    for (const c of B.cases) ok(c.name, c.ok, c.note);
    ok('the update 11 checks ran', B.cases.length >= 40, B.cases.length + ' cases');
  }
  for (const e of logs) { fail++; console.log('error: ' + e); }
} finally { await browser.close(); }
console.log(`${pass}/${pass + fail} checks passed`);
console.log(fail ? 'FAILED' : 'OK');
process.exit(fail ? 1 : 0);
