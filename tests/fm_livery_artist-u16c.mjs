// Update 16c (owner: fm_livery_artist): the showroom camera reaches a new angle in a fixed time on the wall clock, on any
// frame rate. Before, the move advanced by a capped step per frame (0.05 s at most), so a slow renderer (software GL at one
// frame a second or less) was still part way round 20 s after a click on an angle button.
// What is checked (dev/fm_livery_artist-u16c.html, which plays renderers of different speeds on its own clock and really
// draws every frame): at one frame every 2 s every car and helmet angle stands exactly on its view at the first frame after
// the click; at 60 and 30 frames a second the move takes GLIDE seconds (0.8 to 1.0), eased, without a jump; a drag and the
// wheel end a glide at once and are followed; a second click and a repaint during a glide; car to helmet and back; the idle
// turn and sway still run; a stopped showroom jumps; the upright phone stage.
// The page draws WebGL, so run it inside a GL lock:
//   FM_BASE=http://localhost:8801 NODE_PATH=/home/user/node_modules flock -w 900 /tmp/fm-gl-B.lock timeout 600 node tests/fm_livery_artist-u16c.mjs [shot.png]
// FM_SHOWROOM=<file> answers js/showroom.js with that file instead (to see the checks fail on an older showroom).
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

let pass = 0, fail = 0;
const ok = (name, cond, note) => { if (cond) pass++; else fail++; if (!cond || process.env.VERBOSE) console.log((cond ? 'ok   ' : 'FAIL ') + name + (note ? '  ' + note : '')); };
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = process.env.FM_BASE || 'http://localhost:8801';
const browser = await chromium.launch({ channel: 'chromium', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const logs = [];
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } }), page = await ctx.newPage();
  // the save server (port 8003) is answered here: nothing this page does can reach the real one
  await page.route(/^https?:\/\/(localhost|127\.0\.0\.1):8003\//, r => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: r.request().method() === 'GET' ? '[]' : '{}' }));
  if (process.env.FM_SHOWROOM) { const body = readFileSync(process.env.FM_SHOWROOM, 'utf8'); await page.route(/\/js\/showroom\.js(\?.*)?$/, r => r.fulfill({ status: 200, contentType: 'text/javascript', body })); }
  page.on('pageerror', e => logs.push('pageerror: ' + e.message));
  await page.goto(base + '/dev/fm_livery_artist-u16c.html', { waitUntil: 'commit', timeout: 60000 });
  // The test takes ownership of rAF and stops its clock after the final frame.
  await page.waitForFunction('window.__u16c', null, { timeout: 500000, polling: 100 });
  const r = await page.evaluate('window.__u16c');
  if (process.argv[2] && !process.argv[2].startsWith('--')) await page.screenshot({ path: process.argv[2], fullPage: true });
  for (const c of r.cases) ok(c.name, c.ok, c.note);
  ok('the update 16c checks ran', r.cases.length >= 20, r.cases.length + ' cases');
  for (const e of r.errors || []) logs.push(e);
  await ctx.close();
  for (const e of logs) { fail++; console.log('error: ' + e); }
} finally { await browser.close(); }
console.log(`${pass}/${pass + fail} checks passed`);
console.log(fail ? 'FAILED' : 'OK');
process.exit(fail ? 1 : 0);
