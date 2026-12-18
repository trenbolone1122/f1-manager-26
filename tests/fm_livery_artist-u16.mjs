// Update 16 (owner: fm_livery_artist): five positions the onboard camera sees (haloFront, haloFrontLeft, haloFrontRight,
// cockpitFront, steeringWheel) and the maker's badge on the tip of the nose of a team named after a maker.
// Part 1, plain Node: js/livery-slots.js. The five ids, their class, exposure and view; every position of the build before
//   (the file at FM_BASE_REV, default 33e82b9, read with git show) is still there, in the same order, unchanged; the user's
//   career (/tmp/cur6.json) and the careers in /tmp/u10 (read only, when present) resolve the five empty and every placed
//   partner where it was; noseBadge().
// Part 2, a browser without WebGL: dev/fm_livery_artist-u16.html is loaded twice. The first time the six painter files are
//   answered with their content at FM_BASE_REV, the second time they are the working files. With the new positions empty the
//   atlas (outside the two new frames), the helmet skins and the driver sheet must be the same pixels. Then the checks of the
//   new build: the frames, the five positions sold on the user's Aston Martin and on every team, the car model, the badge.
// Run inside the DOM lock:
//   FM_BASE=http://localhost:8801 NODE_PATH=/home/user/node_modules flock -w 900 /tmp/fm-dom.lock timeout 900 node tests/fm_livery_artist-u16.mjs [shot.png]
// Part 1 alone: node tests/fm_livery_artist-u16.mjs --node
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync, mkdtempSync, existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as SL from '../js/livery-slots.js';
import { TEAMS } from '../js/data/season.js';
import { ENGINES } from '../js/data/paddock.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REV = process.env.FM_BASE_REV || '33e82b9';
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
  const dir = mkdtempSync(path.join(tmpdir(), 'fm-u16-')), file = path.join(dir, 'livery-slots-base.mjs');
  writeFileSync(file, old['livery-slots.js'].replace(/from '\.\/data\//g, `from '${pathToFileURL(path.join(root, 'js/data')).href}/`));
  OLD = await import(pathToFileURL(file).href);
}
const { SLOTS, SLOT_IDS, SLOT_IDS_U16, SLOT_VIEW, slotById } = SL;
const NEW = ['haloFront', 'haloFrontLeft', 'haloFrontRight', 'cockpitFront', 'steeringWheel'];
ok('SLOT_IDS_U16: the five positions, in this order', eq(SLOT_IDS_U16, NEW), (SLOT_IDS_U16 || []).join(', '));
ok('every new id is in SLOTS once, a car position seen on TV, with a class and an exposure', NEW.every(id => SLOTS.filter(s => s.id === id).length === 1 && slotById[id].area === 'car' && slotById[id].vis === 'tv' && ['minor', 'trim'].includes(slotById[id].cls) && slotById[id].exposure >= 1) && new Set(SLOT_IDS).size === SLOT_IDS.length);
ok('labels', eq(NEW.map(id => slotById[id].label), ['Halo front', 'Halo front left', 'Halo front right', 'Cockpit front', 'Steering wheel']) && NEW.every(id => !/[\u2014\u2013!]|[\u{1F300}-\u{1FAFF}]/u.test(slotById[id].label)));
ok('the centre of the hoop is worth more than its sides, and no new position more than the halo', slotById.haloFront.exposure > slotById.haloFrontLeft.exposure && slotById.haloFrontLeft.exposure === slotById.haloFrontRight.exposure && NEW.every(id => slotById[id].exposure <= slotById.halo.exposure));
ok('SLOT_VIEW: the five are shown from the onboard view, every position has a view', NEW.every(id => SLOT_VIEW[id] === 'onboard') && SLOT_IDS.every(id => typeof SLOT_VIEW[id] === 'string') && Object.keys(SLOT_VIEW).every(id => SLOT_IDS.includes(id)));
ok('defaults: the five are empty on every team and on a team no table knows', TEAMS.every(t => NEW.every(id => SL.defaultSlots(t.id)[id] === null)) && NEW.every(id => SL.defaultSlots('team12')[id] === null) && eq(Object.keys(SL.defaultSlots('team12')), SLOT_IDS));
ok('no driver\'s personal mark locks one of the five', NEW.every(id => !SL.slotLocked('hamilton', id)));
if (OLD) {
  const before = OLD.SLOT_IDS;
  ok(`positions of ${REV} are all still there, in the same order, the five after the last car position`, eq(SLOT_IDS.filter(id => before.includes(id)), before) && eq(SLOT_IDS.filter(id => !before.includes(id) && !SL.SLOT_IDS_U17.includes(id)), NEW) && SLOT_IDS.indexOf('haloFront') === SLOT_IDS.indexOf('rearWingMain') + 1, `${before.length} then, ${SLOT_IDS.length} now`);
  ok('no old position changed its class, exposure, area or label', before.every(id => eq(OLD.slotById[id], slotById[id])));
  ok('defaults and views of the old positions did not change', TEAMS.every(t => before.every(id => OLD.defaultSlots(t.id)[id] === SL.defaultSlots(t.id)[id])) && before.every(id => OLD.SLOT_VIEW[id] === SLOT_VIEW[id]));
  ok('looks, designs, personal marks and the older id lists did not change', eq(OLD.TEAM_LOOKS, SL.TEAM_LOOKS) && eq(OLD.DESIGNS, SL.DESIGNS) && eq(OLD.PERSONAL_MARKS, SL.PERSONAL_MARKS) && eq(OLD.SLOT_IDS_V1, SL.SLOT_IDS_V1) && eq(OLD.SLOT_IDS_U5, SL.SLOT_IDS_U5) && eq(OLD.SLOT_IDS_U11, SL.SLOT_IDS_U11) && eq(OLD.identitySlots('title'), SL.identitySlots('title')) && eq(OLD.identitySlots('second'), SL.identitySlots('second')));
}
// the real careers (read only)
const files = [];
if (existsSync('/tmp/cur6.json')) files.push('/tmp/cur6.json');
if (existsSync('/tmp/u10')) for (const f of readdirSync('/tmp/u10')) if (/^save-.*\.json$/.test(f)) files.push(path.join('/tmp/u10', f));
for (const file of files) {
  const raw = readFileSync(file), sha = createHash('sha1').update(raw).digest('hex'), st = JSON.parse(raw.toString('utf8')), teams = Object.values(st.teams || {}), name = path.basename(file);
  let same = true, empty = true, kept = 0;
  for (const t of teams) {
    const now = SL.resolveSlots(t);
    for (const id of NEW) if (now[id] !== null) empty = false;
    if (OLD) { const was = OLD.resolveSlots(t); for (const id of OLD.SLOT_IDS) { if (was[id] !== now[id]) same = false; else if (now[id]) kept++; } }
  }
  ok(`career ${name}: ${teams.length} teams, the five new positions empty`, teams.length >= 11 && empty);
  if (OLD) ok(`career ${name}: every placed partner where it was`, same && kept > 0, kept + ' placements');
  ok(`career ${name}: read only`, createHash('sha1').update(readFileSync(file)).digest('hex') === sha);
}
if (!files.length) console.log('note: no careers in /tmp, the save checks were skipped');
{
  const u = files.length && path.basename(files[0]) === 'cur6.json' ? JSON.parse(readFileSync(files[0], 'utf8')) : null;
  if (u) {
    const am = SL.resolveSlots(u.teams.astonmartin);
    ok('the user\'s Aston Martin: halo, haloSide, chassisTop, noseUpper, nose and noseTip as he placed them', am.halo === 'grandseiko' && am.haloSide === 'nvidia' && am.chassisTop === 'americanexpress' && am.noseUpper === 'americanexpress' && am.nose === 'zscaler' && am.noseTip === 'grandseiko');
    const p = (u.customTeams || []).find(d => d.identity === 'porsche'), pt = p && u.teams[p.id];
    ok('the user\'s career: the team named after Porsche carries the Porsche badge on the nose tip, its noseTip partner stays', !!p && SL.noseBadge(p) === 'porsche' && !!pt && SL.resolveSlots(pt).noseTip === 'mercury', p ? `${pt.name}, noseTip ${SL.resolveSlots(pt).noseTip}` : 'no team named after Porsche');
  }
}
// noseBadge
{
  const def = b => ({ id: 'team12', name: 'X', code: 'XYZ', identity: b }), makers = [...new Set(ENGINES.map(e => e.brand))];
  ok('noseBadge: the brand when its logo reads in a badge box, null otherwise', makers.every(b => SL.noseBadge(def(b)) === (SL.identityLogo(def(b), { small: true }) ? b : null)) && SL.noseBadge(def('porsche')) === 'porsche' && SL.noseBadge(def('toyota')) === 'toyota' && SL.noseBadge(def('bmw')) === 'bmw', makers.filter(b => SL.noseBadge(def(b))).join(', '));
  ok('noseBadge: none without a brand in the name, and none on the 2026 teams', [null, undefined, '', 'no-such-brand'].every(b => SL.noseBadge(def(b)) === null) && SL.noseBadge(null) === null && TEAMS.every(t => SL.noseBadge(t) === null));
}
console.log(`node part: ${pass}/${pass + fail} checks passed`);
if (process.argv.includes('--node')) { console.log(fail ? 'FAILED' : 'OK'); process.exit(fail ? 1 : 0); }

// ---------------------------------------------------------------- part 2
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = process.env.FM_BASE || 'http://localhost:8801';
const browser = await chromium.launch({ channel: 'chromium' });
const logs = [];
async function run(query, withOld) {
  const ctx = await browser.newContext({ viewport: { width: 1320, height: 900 } }), page = await ctx.newPage();
  // the save server (port 8003) is answered here: nothing these pages do can reach the real one
  await page.route(/^https?:\/\/(localhost|127\.0\.0\.1):8003\//, r => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: r.request().method() === 'GET' ? '[]' : '{}' }));
  if (withOld) await page.route(/\/js\/(livery|livery-slots|car|helmet|showroom|kit2d)\.js(\?.*)?$/, r => { const f = new URL(r.request().url()).pathname.split('/').pop(); return r.fulfill({ status: 200, contentType: 'text/javascript', body: old[f] }); });
  page.on('pageerror', e => logs.push((withOld ? 'old: ' : 'new: ') + 'pageerror: ' + e.message));
  await page.goto(base + '/dev/fm_livery_artist-u16.html' + query, { waitUntil: 'commit', timeout: 60000 });
  await page.waitForFunction('window.__u16', null, { timeout: 800000 });
  const r = await page.evaluate('window.__u16');
  if (!withOld && process.argv[2] && !process.argv[2].startsWith('--')) await page.screenshot({ path: process.argv[2], fullPage: true });
  await ctx.close();
  return r;
}
try {
  if (Object.keys(old).length === MINE.length) {
    const A = await run('?base=1', true), B = await run('', false);
    for (const e of [...(A.errors || []).map(x => 'old: ' + x), ...(B.errors || []).map(x => 'new: ' + x)]) logs.push(e);
    const names = Object.keys(A.reg), bad = names.filter(n => A.reg[n] !== B.reg[n]);
    ok(`with the new positions empty everything paints as at ${REV}`, names.length >= 30 && Object.keys(B.reg).length === names.length && !bad.length, bad.length ? 'differs: ' + bad.join(', ') : names.length + ' hashes equal');
    if (process.env.VERBOSE) for (const n of names) console.log(`     ${n}  ${String(A.reg[n]).slice(0, 60)}`);
    for (const c of B.cases) ok(c.name, c.ok, c.note);
    ok('the update 16 checks ran', B.cases.length >= 40, B.cases.length + ' cases');
  }
  for (const e of logs) { fail++; console.log('error: ' + e); }
} finally { await browser.close(); }
console.log(`${pass}/${pass + fail} checks passed`);
console.log(fail ? 'FAILED' : 'OK');
process.exit(fail ? 1 : 0);
