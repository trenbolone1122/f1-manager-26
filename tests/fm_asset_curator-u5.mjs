// Update 5 logo checks (fm_asset_curator). Node only, no browser: node tests/fm_asset_curator-u5.mjs
// Every update 5 brand has official artwork on disk in colour, white and black, with PNG twins, a true aspect, a tight
// viewBox, a credit line with a source URL, and a variant that reads on dark and on light paint.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { BRAND_LOGO, brandLogo, brandMark, hasBrandLogo } from '../js/data/brand-assets.js';
import { DRIVER_PHOTO } from '../js/data/assets.js';
import { ENGINES } from '../js/data/paddock.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NAMED = ['on', 'grandseiko', 'patekphilippe', 'jaegerlecoultre', 'audemarspiguet', 'kering', 'theory', 'anduril', 'valarian', 'paloaltonetworks', 'ramp'];
const EXTRA = ['vacheronconstantin', 'chopard', 'zenith', 'hermes', 'saintlaurent', 'burberry', 'hoka', 'asics', 'helsing', 'shieldai', 'baesystems',
  'fortinet', 'cloudflare', 'darktrace', 'brex', 'adyen', 'sofi', 'juliusbaer', 'pictet'];
const OPEN_U2 = ['jackpotcity', 'emburse'];
const CHECKED = ['jpmorgan', 'chase', 'rivian'];
const DROPPED = ['moncler'];                      // no clean official file could be fetched: must not get a made-up logo
const MARKS = ['grandseiko', 'patekphilippe', 'jaegerlecoultre', 'audemarspiguet', 'kering', 'anduril', 'valarian', 'paloaltonetworks', 'ramp',
  'vacheronconstantin', 'zenith', 'hermes', 'cloudflare', 'shieldai'];
const RASTER = ['helsing'];
const ALL = [...NAMED, ...EXTRA, ...OPEN_U2, ...CHECKED];

let pass = 0; const fails = [];
const ok = (cond, msg) => { if (cond) pass++; else fails.push(msg); };
const abs = (p) => path.join(ROOT, p.replace(/^\.\//, ''));
const exists = (p) => !!p && fs.existsSync(abs(p)) && fs.statSync(abs(p)).size > 0;
const pngSize = (p) => { const b = fs.readFileSync(abs(p)); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };
const twin = (p) => p.replace(/\.svg$/, '.png');
const credits = fs.readFileSync(path.join(ROOT, 'assets/CREDITS.md'), 'utf8');

function checkSvg(id, key, p, aspect) {
  const s = fs.readFileSync(abs(p), 'utf8');
  ok(!/<image\b|<text\b|<script\b|<foreignObject\b|href="http/i.test(s), `${id}.${key}: SVG has an embedded image, live text, script or remote link`);
  const vb = /viewBox="([^"]+)"/.exec(s);
  ok(!!vb, `${id}.${key}: no viewBox`);
  if (vb && aspect) { const [, , w, h] = vb[1].trim().split(/[\s,]+/).map(Number); ok(Math.abs(w / h - aspect) / aspect < 0.02, `${id}.${key}: viewBox aspect ${(w / h).toFixed(3)} is not the listed ${aspect}`); }
}
// The build crops every file to its ink, so the listed aspect and the twin's pixel aspect must agree.
function checkTwin(id, key, p, aspect) {
  ok(exists(p), `${id}.${key}: PNG twin missing (${p})`);
  if (!exists(p)) return;
  const [w, h] = pngSize(p);
  ok(Math.max(w, h) >= 512, `${id}.${key}: PNG twin is only ${w}x${h}`);
  ok(Math.abs(w / h - aspect) / aspect < 0.03, `${id}.${key}: PNG twin aspect ${(w / h).toFixed(3)} is not the listed ${aspect}`);
  ok(fs.statSync(abs(p)).size <= 200 * 1024, `${id}.${key}: PNG twin over 200 KB`);
}

for (const id of ALL) {
  const e = BRAND_LOGO[id];
  ok(!!e && hasBrandLogo(id), `${id}: no BRAND_LOGO entry`);
  if (!e) continue;
  const raster = RASTER.includes(id);
  for (const k of ['color', 'white', 'black']) {
    ok(exists(e[k]), `${id}.${k}: file missing (${e[k]})`);
    if (!exists(e[k])) continue;
    ok(raster ? /\.png$/.test(e[k]) : /\.svg$/.test(e[k]), `${id}.${k}: unexpected file type ${e[k]}`);
    if (!raster) checkSvg(id, k, e[k], e.aspect);
    checkTwin(id, k, raster ? e[k] : twin(e[k]), e.aspect);
  }
  if (e.reversed) { ok(exists(e.reversed), `${id}.reversed: file missing`); if (exists(e.reversed) && !raster) { checkSvg(id, 'reversed', e.reversed, e.aspect); checkTwin(id, 'reversed', twin(e.reversed), e.aspect); } }
  ok(e.aspect > 0.3 && e.aspect < 16, `${id}: aspect ${e.aspect} out of range`);
  ok(['color', 'white'].includes(e.onDark) && ['color', 'black'].includes(e.onLight), `${id}: onDark/onLight ${e.onDark}/${e.onLight}`);
  // the variant handed out on a dark car, a light car and three team paints exists and has a twin
  for (const paint of ['#15151e', '#ffffff', '#e10600', '#ff8000', '#0b1f3a', '#c8ccd0']) {
    const r = brandLogo(id, paint);
    ok(!!r && exists(r.url) && exists(r.png), `${id}: brandLogo on ${paint} gives no file`);
    const m = brandMark(id, paint);
    ok(!!m && exists(m.url) && exists(m.png), `${id}: brandMark on ${paint} gives no file`);
  }
  // a single dark ink must not be handed out in colour on a dark car (unless the entry has a reversed file)
  const dark = brandLogo(id, '#15151e');
  if (dark && dark.variant === 'color' && !e.reversed && !e.keepColor) {
    const bright = (hex) => { const n = parseInt(hex.slice(1), 16); return Math.max(n >> 16 & 255, n >> 8 & 255, n & 255); };   // a saturated red or blue counts, near-black does not
    ok((e.inks || []).some((x) => bright(x) >= 160), `${id}: dark colour artwork on a dark car (${(e.inks || []).join(',')})`);
  }
  const line = credits.split('\n').find((l) => l.startsWith(`| ${id} |`));
  ok(!!line && /https?:\/\//.test(line), `${id}: no CREDITS.md line with a source URL`);
}

for (const id of MARKS) {
  const e = BRAND_LOGO[id] || {};
  for (const k of ['mark', 'markWhite', 'markBlack']) {
    ok(exists(e[k]), `${id}.${k}: file missing`);
    if (exists(e[k])) { checkSvg(id, k, e[k], e.markAspect); checkTwin(id, k, twin(e[k]), e.markAspect); }
  }
  ok(e.markAspect > 0.5 && e.markAspect < 2.6, `${id}: markAspect ${e.markAspect} is not compact`);
  ok(e.markAspect < e.aspect || id === 'hermes', `${id}: the mark is not more compact than the full logo`);
  const m = brandMark(id, '#15151e');
  ok(!!m && /-mark/.test(m.url), `${id}: brandMark does not return the mark`);
}

for (const id of DROPPED) ok(!BRAND_LOGO[id] && !fs.existsSync(abs(`assets/logos/sponsors/${id}.svg`)), `${id}: has a logo but no official file was sourced`);

// the eleven named brands are official vector artwork, never raster
for (const id of NAMED) ok(/\.svg$/.test((BRAND_LOGO[id] || {}).color || ''), `${id}: named brand is not vector`);
// the thin wordmarks the brief names carry a compact official form where the brand has one
for (const id of ['patekphilippe', 'audemarspiguet', 'jaegerlecoultre', 'grandseiko', 'kering']) ok(!!(BRAND_LOGO[id] || {}).mark, `${id}: no compact mark`);
// JPMorgan and Chase are separate brands with separate artwork; the white JPMorgan wordmark is what a dark car and helmet get
ok(BRAND_LOGO.jpmorgan.color !== BRAND_LOGO.chase.color, 'jpmorgan and chase share a file');
ok(brandLogo('jpmorgan', '#15151e').variant === 'white', 'jpmorgan is not white on a dark car');
ok(/chase-reversed/.test(brandLogo('chase', '#15151e').url), 'chase is not the reversed artwork on a dark car');
// Rivian as a power unit maker: the engine screen draws ui.logo(engine.brand), which resolves through brandLogo
const riv = ENGINES.find((x) => x.id === 'rivian');
ok(!!riv && riv.brand === 'rivian' && hasBrandLogo(riv.brand), 'the Rivian power unit has no brand key that resolves to a logo');
for (const eng of ENGINES) if (['toyota', 'porsche', 'byd', 'rivian'].includes(eng.id)) ok(hasBrandLogo(eng.brand) && exists(brandLogo(eng.brand, '#15151e').url), `engine maker ${eng.id}: brand ${eng.brand} has no logo`);
ok(/rivian-reversed/.test(brandLogo('rivian', '#15151e').url), 'rivian is not the reversed artwork on the dark engine screen');

// nothing else was lost by the regeneration
// 60 at Update 5; Update 12 added free agents and reserves (exact count is checked in fm_asset_curator-u12.mjs)
ok(Object.keys(DRIVER_PHOTO).length >= 60, `DRIVER_PHOTO has ${Object.keys(DRIVER_PHOTO).length} keys, expected at least 60`);
ok(Object.keys(BRAND_LOGO).length >= 414, `BRAND_LOGO has ${Object.keys(BRAND_LOGO).length} entries, expected at least 414`);

// the library-wide verifier (every path on disk, every twin, PNG budgets)
let verify = '';
try { verify = execFileSync('node', [path.join(ROOT, 'dev/fm_asset_curator-verify.mjs')], { cwd: ROOT, encoding: 'utf8' }); } catch (err) { verify = String(err.stdout || err.message); fails.push('verify.mjs exited with an error'); }
ok(/missing 0\b/.test(verify) && /twins \d+ missing 0/.test(verify) && /png over budget 0/.test(verify), 'verify.mjs reports missing files, missing twins or PNGs over budget');

console.log(`fm_asset_curator-u5: ${pass} passed, ${fails.length} failed (${ALL.length} brands, ${MARKS.length} compact marks)`);
for (const f of fails) console.log('  FAIL ' + f);
process.exit(fails.length ? 1 : 0);
