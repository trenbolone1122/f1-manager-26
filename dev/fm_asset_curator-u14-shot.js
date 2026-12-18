// Screenshots dev/fm_asset_curator-u14-marks.html (update 14b, worktree server on port 8814). Owner: fm_asset_curator.
// Run: NODE_PATH=/home/user/node_modules flock -w 900 /tmp/fm-dom.lock timeout 240 node dev/fm_asset_curator-u14-shot.js
const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ channel: 'chromium', args: ['--disable-gpu'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1200 }, deviceScaleFactor: 1 });
    const errors = []; page.on('pageerror', (e) => errors.push(String(e.message || e))); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.route(/:8003\//, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
    await page.goto('http://localhost:8814/dev/fm_asset_curator-u14-marks.html', { waitUntil: 'load' });
    await page.waitForFunction(() => window.__ready === true, null, { timeout: 60000 });
    const r = await page.evaluate(() => window.__report);
    const hgt = await page.evaluate(() => Math.ceil(document.body.getBoundingClientRect().height));
    await page.setViewportSize({ width: 1440, height: Math.min(2400, hgt) });
    const top = await page.evaluate(() => Math.floor(document.getElementById('c').getBoundingClientRect().top + window.scrollY) - 30);
    await page.screenshot({ path: 'dev/shots/fm_asset_curator-u14-badges.png', timeout: 90000, clip: { x: 0, y: 0, width: 1440, height: top } });
    await page.screenshot({ path: 'dev/shots/fm_asset_curator-u14-badges-zoom.png', timeout: 90000, clip: { x: 0, y: 26, width: 480, height: 4 * 138 } });
    await page.screenshot({ path: 'dev/shots/fm_asset_curator-u14-twins.png', timeout: 90000, clip: { x: 0, y: top, width: 1440, height: Math.min(2400, hgt) - top } });
    const failed = [...r.badges.filter((e) => e.failed), ...r.twins.filter((e) => !e.ok)];
    console.log('badges', JSON.stringify(r.badges.filter((e) => !e.failed).map((e) => `${e.id}/${e.on}:${e.has ? (e.mark ? 'mark' : 'logo') + ' ' + e.variant : 'none'}`)));
    console.log('twins', JSON.stringify(r.twins.map((e) => `${e.id}@${e.paint}:${e.variant} ${e.w}x${e.h}${e.plate ? ' plate ' + e.plate : ''}`)));
    console.log('failed', JSON.stringify(failed), 'errors', JSON.stringify(errors));
    await page.close();
    if (failed.length || errors.length) process.exitCode = 1;
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
