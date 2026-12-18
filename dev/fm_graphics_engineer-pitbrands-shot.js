// node dev/fm_graphics_engineer-pitbrands-shot.js out.png "q=high&slots=..."   (no GL; run under flock /tmp/fm-dom.lock)
const { chromium } = require('playwright');
(async () => {
  const [out, query = ''] = process.argv.slice(2);
  const browser = await chromium.launch({ channel: 'chromium' });
  try {
    const page = await browser.newPage({ viewport: { width: 2048, height: 1200 } });
    // never write to the real save server from a test page
    await page.route(/:8003\//, r => r.fulfill({ status: 200, contentType: 'application/json', body: r.request().method() === 'GET' ? '[]' : '{}' }));
    const errs = []; page.on('pageerror', e => errs.push(String(e.message))); page.on('response', r => { if (r.status() >= 400) errs.push(r.status() + ' ' + r.url()); }); page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
    await page.goto('http://localhost:8801/dev/fm_graphics_engineer-pitbrands.html?' + query);
    await page.waitForFunction('window.__ready === true', null, { timeout: 60000 });
    const info = await page.evaluate('window.__info'), e2 = await page.evaluate('window.__errors');
    await page.screenshot({ path: out, fullPage: true });
    console.log(JSON.stringify(info, null, 1)); console.log('errors', JSON.stringify(errs.concat(e2)));
  } finally { await browser.close(); }
})();
