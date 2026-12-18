// node dev/fm_asset_curator-signs-shot.js out.png   (no GL; run under flock /tmp/fm-dom.lock)
const { chromium } = require('playwright');
(async () => {
  const [out] = process.argv.slice(2);
  const browser = await chromium.launch({ channel: 'chromium' });
  try {
    const page = await browser.newPage({ viewport: { width: 2048, height: 1024 } });
    // never reach the real save server from a test page
    await page.route(/:8003\//, r => r.fulfill({ status: 200, contentType: 'application/json', body: r.request().method() === 'GET' ? '[]' : '{}' }));
    const errs = []; page.on('pageerror', e => errs.push(String(e.message))); page.on('response', r => { if (r.status() >= 400) errs.push(r.status() + ' ' + r.url()); });
    await page.goto('http://localhost:8801/dev/fm_asset_curator-signs.html');
    await page.waitForFunction('window.__ready === true', null, { timeout: 60000 });
    console.log(JSON.stringify(await page.evaluate('window.__info')), 'errors', JSON.stringify(errs.concat(await page.evaluate('window.__errors'))));
    await page.screenshot({ path: out, clip: { x: 0, y: 0, width: 2048, height: 460 } });
  } finally { await browser.close(); }
})();
