// Screenshots dev/fm_asset_curator-gucci.html. Owner: fm_asset_curator.
// Run: NODE_PATH=/home/user/node_modules flock -w 900 /tmp/fm-dom.lock timeout 240 node dev/fm_asset_curator-gucci-shot.js
const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ channel: 'chromium', args: ['--disable-gpu'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1200 }, deviceScaleFactor: 1 });
    const errors = []; page.on('pageerror', (e) => errors.push(String(e.message || e))); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.route(/:8003\//, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
    await page.goto('http://localhost:8801/dev/fm_asset_curator-gucci.html', { waitUntil: 'load' });
    await page.waitForFunction(() => window.__ready === true, null, { timeout: 60000 });
    const r = await page.evaluate(() => window.__report);
    const bad = [...r.svg, ...r.png, ...r.word].filter((e) => !e.ok);
    const hgt = await page.evaluate(() => Math.ceil(document.body.getBoundingClientRect().height) + 12);
    await page.screenshot({ path: 'dev/shots/fm_asset_curator-u10-gucci.png', timeout: 90000, clip: { x: 0, y: 0, width: 1440, height: Math.min(1200, hgt) } });
    await page.screenshot({ path: 'dev/shots/fm_asset_curator-u10-gucci-zoom.png', timeout: 90000, clip: { x: 0, y: 20, width: 960, height: 220 } });
    console.log('svg', r.svg.length, 'png', r.png.length, 'word', r.word.length, 'failed', JSON.stringify(bad), 'errors', JSON.stringify(errors));
    console.log('png sizes', [...new Set(r.png.map((e) => e.w + 'x' + e.h))].join(' '), '| word variants', JSON.stringify([...new Set(r.word.map((e) => e.bg + ':' + e.variant))]));
    await page.close();
    if (bad.length || errors.length) process.exitCode = 1;
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
