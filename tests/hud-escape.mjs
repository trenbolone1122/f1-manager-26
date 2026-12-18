// A save made on another device must never be able to put markup into the race or drive HUD.
// Fixed-format fields are reduced to their format in createDirectory(); free text is escaped where it is written.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const U = await import('../js/race/ui/util.js');
let n = 0;
const test = (name, fn) => { fn(); n++; console.log('ok', name); };
const EVIL = '"><img src=x onerror=alert(1)>';
const bad = (s) => /[<>"'`]/.test(String(s));

test('esc neutralises markup characters', () => {
  const out = U.esc(EVIL + "'");
  assert.ok(!/[<>"']/.test(out));
  assert.equal(U.esc('O\'Neil & Sons'), 'O&#39;Neil &amp; Sons');
});

test('directory reduces fixed-format fields to their format', () => {
  const dir = U.createDirectory({
    drivers: { x: { first: EVIL, last: EVIL, code: EVIL, num: EVIL, cc: EVIL } },
    teams: { t: { name: EVIL, short: EVIL, code: EVIL, color: 'red" onmouseover="alert(1)', color2: EVIL, logo: EVIL } },
  });
  const d = dir.driver('x'), t = dir.team('t');
  assert.ok(!bad(d.code), 'driver code'); assert.ok(d.code.length <= 4);
  assert.ok(!bad(d.num), 'driver number');
  assert.ok(!bad(t.code), 'team code');
  assert.equal(t.color, '#8e8ea0');
  assert.ok(t.logo == null || !/["'<>`\s]/.test(t.logo.replace(/^data:image\/svg\+xml[^,]*,/, '')) || t.logo.startsWith('data:'), 'team logo url');
  assert.ok(t.logo == null || !/["<>]/.test(t.logo), 'team logo cannot close an attribute');
});

test('directory keeps ordinary values unchanged', () => {
  const dir = U.createDirectory({ drivers: { h: { first: 'Lewis', last: 'Hamilton', code: 'HAM', num: 44 } }, teams: { f: { name: 'Ferrari', short: 'Ferrari', color: '#E8002D' } } });
  const d = dir.driver('h'), t = dir.team('f');
  assert.equal(d.code, 'HAM'); assert.equal(d.num, 44); assert.equal(d.last, 'Hamilton');
  assert.equal(t.color, '#E8002D');
  assert.equal(U.createDirectory({ drivers: { m: { last: 'Müller' } } }).driver('m').code, 'MÜL');
  assert.equal(U.safeColor('#fff'), '#fff'); assert.equal(U.safeColor('rgb(1,2,3)', '#000'), '#000');
});

test('known unescaped interpolations are gone from the HUD sources', () => {
  const src = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
  assert.ok(!/c-name">\$\{d\.last\}/.test(src('js/race/ui/tower.js')));
  assert.ok(!/<b>\$\{sessionName\}<\/b>/.test(src('js/race/ui/controls.js')));
  assert.ok(!/data-drv="\$\{id\}"/.test(src('js/race/ui/strategy-editor.js')));
  const hud = src('js/drive/hud.js');
  assert.ok(!/\$\{r\.code\}<\/span>/.test(hud) && !/<b>\$\{st\.compound\}<\/b>/.test(hud) && !/<b>\$\{world\.body\.code/.test(hud));
  assert.ok(!/: r\.status;/.test(src('js/race/ui/overlays.js')));
});

console.log(`${n} passed`);
