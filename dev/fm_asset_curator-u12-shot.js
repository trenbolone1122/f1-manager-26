// Update 12 portrait contact sheet (the 67 portraits added for free agents and reserves). Owner: fm_asset_curator.
// Run: NODE_PATH=/home/user/node_modules flock -w 900 /tmp/fm-dom.lock timeout 240 node dev/fm_asset_curator-u12-shot.js
const { chromium } = require('playwright');
const fs = require('fs');
const IDS = JSON.parse(fs.readFileSync(__dirname + '/fm_asset_curator-u12-ids.json', 'utf8'));
(async () => {
  const browser = await chromium.launch({ channel: 'chromium' });
  try {
    const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 });
    await page.route(/:8003\//, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    const parts = [['a', IDS.slice(0, 35)], ['b', IDS.slice(35)]];
    for (const [tag, ids] of parts) {
      await page.goto('http://localhost:8801/dev/fm_asset_curator-drivers.html?ids=' + ids.join(','), { waitUntil: 'load' });
      await page.waitForFunction(() => window.__sheet && window.__sheet.done, null, { timeout: 60000 });
      const s = await page.evaluate(() => window.__sheet);
      const out = `dev/shots/fm_asset_curator-u12-portraits-${tag}.png`;
      await page.screenshot({ path: out, fullPage: true, timeout: 90000 });
      console.log(out, JSON.stringify(s));
    }
    if (errs.length) console.log('ERR', errs.slice(0, 8));
    await page.close();
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
