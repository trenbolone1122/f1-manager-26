// Hamilton crown render check (owner: fm_livery_artist). Opens dev/fm_livery_artist-crown.html, which builds Hamilton's helmet at
// Ferrari, Williams and Cadillac through every path of the game (showroom, race car at low / med / high, onboard, 2D skin, 2D top
// view), with the team's crown position sold and with a design and colour override, and compares the crown texels with the
// official Perplexity files in assets/brand. The page creates no WebGL context. Run it inside the DOM lock:
//   NODE_PATH=/home/user/node_modules flock -w 900 /tmp/fm-dom.lock timeout 280 node tests/fm_livery_artist-crown.mjs [shot.png]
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
  await page.goto(base + '/dev/fm_livery_artist-crown.html', { waitUntil: 'commit', timeout: 60000 });
  await page.waitForFunction('window.__result', null, { timeout: 200000 });
  const r = await page.evaluate('window.__result');
  for (const c of r.cases) if (!c.ok || process.env.VERBOSE) console.log((c.ok ? 'ok   ' : 'FAIL ') + c.name + '  iou=' + c.iou + (c.ink.length ? ' ink=' + c.ink.join(',') : ''));
  for (const e of [...(r.errors || []), ...logs]) console.log('error: ' + e);
  const pass = r.cases.filter(c => c.ok).length;
  console.log(`official ink ${(r.official || []).join(',')}; ${pass}/${r.cases.length} checks passed`);
  if (process.argv[2]) await page.screenshot({ path: process.argv[2], fullPage: true });
  code = r.ok && !logs.length && r.cases.length > 0 ? 0 : 1;
} finally { await browser.close(); }
console.log(code ? 'FAILED' : 'OK');
process.exit(code);
