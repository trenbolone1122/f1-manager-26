// Update 5 render check (owner: fm_livery_artist). Opens dev/fm_livery_artist-u5.html, which paints the livery atlas of all 11
// teams with the nose positions filled three ways (the race number is on every nose where it was, with a clear gap to noseTip,
// nose and noseUpper, nothing overlapping), draws the 2D driver, team wear and helmet views (every new position has a spot and
// ink), and paints Hamilton's helmet at three teams (the crown is texel for texel the same with the new helmet positions sold).
// The page creates no WebGL context. Run it inside the DOM lock:
//   NODE_PATH=/home/user/node_modules flock -w 900 /tmp/fm-dom.lock timeout 280 node tests/fm_livery_artist-u5.mjs [shot.png]
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = process.env.FM_BASE || 'http://localhost:8801';
const browser = await chromium.launch({ channel: 'chromium' });
let code = 1;
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  // the save server (port 8003) is answered here: nothing these pages do can reach the real one
  await page.route(/^https?:\/\/(localhost|127\.0\.0\.1):8003\//, r => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: r.request().method() === 'GET' ? '[]' : '{}' }));
  const logs = [];
  page.on('pageerror', e => logs.push('pageerror: ' + e.message));
  await page.goto(base + '/dev/fm_livery_artist-u5.html', { waitUntil: 'commit', timeout: 60000 });
  await page.waitForFunction('window.__u5', null, { timeout: 230000 });
  const r = await page.evaluate('window.__u5');
  for (const c of r.cases) if (!c.ok || process.env.VERBOSE) console.log((c.ok ? 'ok   ' : 'FAIL ') + c.name + '  ' + c.note);
  for (const e of [...(r.errors || []), ...logs]) console.log('error: ' + e);
  console.log(`${r.cases.filter(c => c.ok).length}/${r.cases.length} checks passed`);
  if (process.argv[2]) await page.screenshot({ path: process.argv[2], fullPage: true });
  code = r.ok && !logs.length ? 0 : 1;
} finally { await browser.close(); }
console.log(code ? 'FAILED' : 'OK');
process.exit(code);
