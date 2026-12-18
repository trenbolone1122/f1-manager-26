// Screenshots the brand contact sheet in chunks. Owner: fm_asset_curator.
// Run: flock -w 900 /tmp/fm-dom.lock timeout 240 node dev/fm_asset_curator-shot.js [from] [count] [prefix] [ids]
const { chromium } = require('playwright');
(async () => {
  const from = +(process.argv[2] || 0), count = +(process.argv[3] || 44), prefix = process.argv[4] || 'sheet', ids = process.argv[5] || '';
  const per = 11;
  const browser = await chromium.launch({ channel: 'chromium', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 26 + per * 134 }, deviceScaleFactor: 1 });
    await page.route(/:8003\//, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
    for (let f = from; f < from + count; f += per) {
      await page.goto(`http://localhost:8801/dev/fm_asset_curator-sheet.html?from=${f}&n=${per}${ids ? '&ids=' + ids : ''}`, { waitUntil: 'load' });
      await page.waitForFunction(() => window.__sheet && window.__sheet.done, null, { timeout: 60000 });
      const s = await page.evaluate(() => window.__sheet);
      if (!s.rows) break;
      const out = `dev/shots/fm_asset_curator-${prefix}-${String(f).padStart(3, '0')}.png`;
      await page.screenshot({ path: out, timeout: 90000, clip: { x: 0, y: 0, width: 1280, height: 26 + s.rows * 134 } });
      console.log(out, 'rows', s.rows, 'images', s.images, 'failed', JSON.stringify(s.failed));
    }
    await page.close();
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
