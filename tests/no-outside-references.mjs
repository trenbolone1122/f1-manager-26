// Guard: the project must never name or link the outside titles that are on the banned list.
//
//   node tests/no-outside-references.mjs [dir]
//
// The banned names and addresses are stored only as hashes, so this file does not contain them either.
// Every file in the tree is scanned, binary ones included: single words, pairs of neighbouring words
// (so a name written with a space, a hyphen or an apostrophe is still caught) and host names with all of
// their parent domains. Exit code 1 and the file and line of each hit if anything matches.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(process.argv[2] || path.join(path.dirname(new URL(import.meta.url).pathname), '..'));
const QUICK = new Set([3080866651, 3185303897, 2374467939, 1218236384, 2824140342, 1352946062, 3414383813, 1792596465, 975030386, 3934645900]);
const BANNED = new Set([
  '2050b4b2005c9f5159572d9b984e6f47568e3973489641a3a77869e83fe1b212', 'c5e8c8e9759abc34864e177a873066f152f515d4d1c7109af1e0b1868352f49a',
  '8f2993ab3faac322ee644e47f8318d0ed76830b4b1a9ab546abb4343e9a3901d', '0f5552fe02dc89b3f926c21e21faac792dd77e5a965713209f01d229c3d05c79',
  '5d9c87b7b27cc8d96969bf6b8ec59ebbaa490af2ad4c47ba8facc8772602f518', '001fc2ff3d29136d8e8e176a259dded19ad3fce5069409aa545821bf2fb80119',
  '2f2051361ecf7b7d48e3503b71184673162b2926d6afe2310b9c1532252117c7', '5c61fe12bcfbf1f1246e4997047701213993fd95bfeb1f3ecc9f79ee343c2f77',
  'a807d5fda1d64198b8a3ea303be727cee038bec41a6e1e1bc11455eeaa77c404', '3d630d9327f3de992d465c64aa107e97269e5ccec4dc94afdaff5c5d79d18df6',
]);
const SKIP = new Set(['.git', 'node_modules', 'out']);

function files() {
  try {
    const out = execFileSync('git', ['-C', ROOT, 'ls-files', '-co', '--exclude-standard', '-z'], { maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] }).toString();
    const list = out.split('\0').filter(Boolean); if (list.length) return list;
  } catch (_) { /* not a git checkout: walk the folder */ }
  const list = [];
  (function walk(dir) {
    for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      if (SKIP.has(e.name)) continue;
      const rel = path.join(dir, e.name);
      if (e.isDirectory()) walk(rel); else if (e.isFile()) list.push(rel);
    }
  })('');
  return list;
}
function quick(s) { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0; return h; }
const banned = (s) => QUICK.has(quick(s)) && BANNED.has(createHash('sha256').update(s, 'latin1').digest('hex'));

const hits = [];
let scanned = 0;
const WORD = /[a-z0-9]+/g, HOST = /[a-z0-9-]+(?:\.[a-z0-9-]+)+/g;
for (const rel of files()) {
  let text;
  try { text = fs.readFileSync(path.join(ROOT, rel), 'latin1').toLowerCase(); } catch (_) { continue; }
  scanned++;
  const lineOf = (i) => { let n = 1; for (let k = text.indexOf('\n'); k >= 0 && k < i; k = text.indexOf('\n', k + 1)) n++; return n; };
  if (banned(rel.toLowerCase().split(path.sep).pop().replace(/\.[^.]*$/, ''))) hits.push(`${rel}: file name`);
  let m, prev = null, prevEnd = -9;
  WORD.lastIndex = 0;
  while ((m = WORD.exec(text))) {
    const w = m[0];
    if (w.length <= 40) {
      if (w.length >= 5 && banned(w)) hits.push(`${rel}:${lineOf(m.index)}: word`);
      if (prev && m.index - prevEnd <= 3 && banned(prev + w)) hits.push(`${rel}:${lineOf(m.index)}: two words`);
      prev = w;
    } else prev = null;
    prevEnd = m.index + w.length;
  }
  HOST.lastIndex = 0;
  while ((m = HOST.exec(text))) {
    if (m[0].length > 80) continue;
    const parts = m[0].split('.');
    for (let i = 0; i + 1 < parts.length; i++) if (banned(parts.slice(i).join('.'))) { hits.push(`${rel}:${lineOf(m.index)}: address`); break; }
  }
}
if (hits.length) { console.error(`FAIL: ${hits.length} banned reference(s) in ${scanned} files`); for (const h of hits) console.error('  ' + h); process.exit(1); }
console.log(`ok: no banned names or addresses in ${scanned} files`);
