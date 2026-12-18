// Update 12 portrait checks (fm_asset_curator). Node only, no browser: node tests/fm_asset_curator-u12.mjs
// A founded twelfth team signs free agents and reserves, so those drivers need real portraits too. This checks that
// the 67 portraits added for Update 12 are in DRIVER_PHOTO, are 480x600 baseline or progressive JPEGs on disk, belong
// to a driver in the game data, and each has a credit row with author, an allowed licence, a date and a Commons page;
// that the three drivers the user saw as initials are covered; and that the 60 earlier portraits are untouched.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DRIVER_PHOTO } from '../js/data/assets.js';
import { DRIVERS } from '../js/data/season.js';
import { JUNIORS } from '../js/data/world.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NEW = JSON.parse(fs.readFileSync(path.join(ROOT, 'dev/fm_asset_curator-u12-ids.json'), 'utf8'));
const NAMED = ['wehrlein', 'lundgaard', 'magnussen'];
// Free agents with a super licence that fm_people_dept listed as most likely to be signed by a founded team,
// the three it listed as signable by hand, and the reserve it listed that could be sourced.
const LIKELY = ['cassidy', 'evans', 'wehrlein', 'kirkwood', 'dennis', 'lundgaard', 'magnussen', 'rowland', 'kvyat', 'tsuboi', 'vandoorne',
  'shwartzman', 'ohta', 'nasr', 'aitken', 'ilott', 'vergne', 'ericsson', 'rossi', 'hartley', 'fittipaldi', 'buemi', 'stevens',
  'kubica', 'grosjean', 'kobayashi', 'pourchaire'];
const OLD = ['albon', 'alonso', 'antonelli', 'bearman', 'bortoleto', 'bottas', 'colapinto', 'hadjar', 'hamilton', 'hulkenberg', 'lawson',
  'leclerc', 'lindblad', 'norris', 'piastri', 'russell', 'sainz', 'stroll', 'verstappen', 'gasly', 'ocon', 'perez', 'palou', 'ricciardo',
  'de-vries', 'schumacher', 'drugovich', 'sargeant'];

let pass = 0; const fails = [];
const ok = (cond, msg) => { if (cond) pass++; else fails.push(msg); };

// JPEG size from the first start-of-frame marker
function jpegSize(file) {
  const b = fs.readFileSync(file);
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  let o = 2;
  while (o < b.length - 9) {
    if (b[o] !== 0xff) return null;
    const m = b[o + 1]; const len = b.readUInt16BE(o + 2);
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { w: b.readUInt16BE(o + 7), h: b.readUInt16BE(o + 5), bytes: b.length };
    o += 2 + len;
  }
  return null;
}

const known = new Set([...DRIVERS.map((d) => d.id), ...JUNIORS.map((d) => d.id)]);
const credits = fs.readFileSync(path.join(ROOT, 'assets/CREDITS.md'), 'utf8');
const sec = credits.slice(credits.indexOf('## Driver photos'));
const rows = new Map([...sec.matchAll(/^\| ([a-z0-9-]+)\.jpg \| (.*?) \| (.*?) \| (.*?) \| (.*?) \|$/gm)].map((r) => [r[1], { author: r[2], lic: r[3], date: r[4], url: r[5] }]));
const LIC = /^(CC BY(-SA)? \d\.\d|CC0|Public domain)$/;

ok(NEW.length === 67, `expected 67 new portraits, list has ${NEW.length}`);
ok(new Set(NEW).size === NEW.length, 'duplicate ids in the Update 12 list');
ok(Object.keys(DRIVER_PHOTO).length === 127, `DRIVER_PHOTO has ${Object.keys(DRIVER_PHOTO).length} entries, expected 127`);
for (const id of NAMED) ok(NEW.includes(id), `${id} is not in the Update 12 list`);
for (const id of LIKELY) ok(!!DRIVER_PHOTO[id], `${id} (likely signing) has no portrait`);
for (const id of OLD) ok(!!DRIVER_PHOTO[id] && !NEW.includes(id), `${id} (earlier portrait) missing or relisted`);

for (const id of Object.keys(DRIVER_PHOTO)) {
  const p = DRIVER_PHOTO[id];
  ok(p === `./assets/drivers/${id}.jpg`, `${id}: unexpected path ${p}`);
  ok(known.has(id), `${id}: not a driver id in season.js or world.js`);
  const file = path.join(ROOT, p.replace(/^\.\//, ''));
  ok(fs.existsSync(file), `${id}: file missing`);
  if (!fs.existsSync(file)) continue;
  const s = jpegSize(file);
  ok(s && s.w === 480 && s.h === 600, `${id}: not a 480x600 JPEG (${s ? s.w + 'x' + s.h : 'unreadable'})`);
  ok(s && s.bytes > 12000 && s.bytes < 120000, `${id}: file size out of range (${s && s.bytes})`);
  const r = rows.get(id);
  ok(!!r, `${id}: no credit row`);
  if (!r) continue;
  ok(r.author.length > 1 && !/@N\d\d/.test(r.author), `${id}: author missing or a raw account id (${r.author})`);
  ok(LIC.test(r.lic) && !/NC|ND/.test(r.lic), `${id}: licence not allowed (${r.lic})`);
  ok(/^\d{4}(-\d\d-\d\d)?$/.test(r.date), `${id}: bad date (${r.date})`);
  ok(/^https:\/\/commons\.wikimedia\.org\/wiki\/File:/.test(r.url), `${id}: source is not a Commons file page`);
}
for (const id of NEW) ok(!!DRIVER_PHOTO[id], `${id}: in the Update 12 list but not in DRIVER_PHOTO`);
// no stray files, no stray credit rows
const onDisk = fs.readdirSync(path.join(ROOT, 'assets/drivers')).filter((f) => !f.startsWith('.'));
for (const f of onDisk) ok(/\.jpg$/.test(f) && !!DRIVER_PHOTO[f.replace(/\.jpg$/, '')], `assets/drivers/${f} is not referenced`);
for (const id of rows.keys()) ok(!!DRIVER_PHOTO[id], `credit row for ${id} has no portrait`);

console.log(`fm_asset_curator-u12: ${pass} passed, ${fails.length} failed`);
if (fails.length) { for (const f of fails.slice(0, 40)) console.log('  FAIL ' + f); process.exit(1); }
