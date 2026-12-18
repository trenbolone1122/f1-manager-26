// Debug run of the dev page: prints the console and where the page is after a wait. Through the shared lock only.
const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ channel: 'chromium', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
  try {
    const page = await browser.newPage({ viewport: { width: +(process.argv[4] || 640), height: +(process.argv[5] || 400) } });
    await page.route(/:8003\//, r => r.fulfill({ status: 200, contentType: 'application/json', body: r.request().method() === 'GET' ? '[]' : '{}' }));
    page.on('console', m => { if (!/GPU stall|GL Driver Message/.test(m.text())) console.log(m.type() + ': ' + m.text().slice(0, 600)); });
    page.on('pageerror', e => console.log('pageerror: ' + (e.stack || e.message).slice(0, 900)));
    page.on('response', r => { if (r.status() >= 400) console.log('HTTP ' + r.status() + ' ' + r.url()); });
    const t0 = Date.now();
    await page.goto((process.env.BASE || 'http://localhost:8801') + '/dev/fm_graphics_engineer-view.html?hud=0&still=1&' + process.argv[2]);
    try { await page.waitForFunction('window.__ready === true || (window.__errors && window.__errors.length > 0)', null, { timeout: 200000 }); } catch (e) { console.log('timeout waiting for ready'); }
    console.log((Date.now() - t0) + 'ms', await page.evaluate(() => JSON.stringify({ ready: window.__ready, errors: window.__errors, crew: window.__view && window.__view.stats().crew })));
    if (process.argv[3]) await page.screenshot({ path: process.argv[3], timeout: 90000 });
  } catch (e) { console.log('failed: ' + String(e.message).split('\n')[0]); }
  finally { await browser.close().catch(() => {}); }
})();
