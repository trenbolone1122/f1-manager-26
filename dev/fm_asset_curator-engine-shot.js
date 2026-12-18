// Engine screen check: every maker badge, Rivian included, is a real logo file. Owner: fm_asset_curator.
// Run (no WebGL): NODE_PATH=/home/user/node_modules flock -w 900 /tmp/fm-dom.lock timeout 240 node dev/fm_asset_curator-engine-shot.js [fixture]
const { chromium } = require('playwright');
(async () => {
  const fixture = process.argv[2] || 'user-released-save';
  const browser = await chromium.launch({ channel: 'chromium', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    // the save server (port 8003) holds the real careers: every request to it is answered here and never leaves the page
    await page.route(/:8003\//, r => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: r.request().method() === 'GET' ? '[]' : '{}' }));
    const errs = []; page.on('pageerror', e => errs.push(e.message)); page.on('response', r => { if (r.status() >= 400) errs.push(r.status() + ' ' + r.url()); });
    await page.goto(`http://localhost:8801/dev/screen.html?screen=engine&fixture=${fixture}&nogl=1`, { waitUntil: 'load' });
    await page.waitForFunction('window.__ready === true', null, { timeout: 120000 }).catch(() => errs.push('timeout waiting for ready'));
    await page.waitForTimeout(1200);
    const info = await page.evaluate(() => [...document.querySelectorAll('.engine-maker-logo, .engine-sup-logo, .engine-pro-logo')].map(el => {
      const im = el.querySelector('img'); const r = el.getBoundingClientRect();
      return { cls: el.className, src: im ? im.getAttribute('src').split('/').pop() : null, ok: im ? im.complete && im.naturalWidth > 0 : false, w: im ? Math.round(im.getBoundingClientRect().width) : 0, h: im ? Math.round(im.getBoundingClientRect().height) : 0, text: im ? '' : el.textContent.trim(), y: Math.round(r.top) };
    }));
    console.log(JSON.stringify(info));
    await page.screenshot({ path: 'dev/shots/fm_asset_curator-u5-engine.png', fullPage: true, timeout: 90000 });
    const riv = await page.$('img[src*="rivian"]');
    if (riv) { await riv.scrollIntoViewIfNeeded(); const box = await page.evaluate(el => { const c = el.closest('.card, .engine-pro, section, li, article') || el.parentElement.parentElement; const r = c.getBoundingClientRect(); return { x: Math.max(0, r.left - 8), y: Math.max(0, r.top - 8), width: Math.min(1280, r.width + 16), height: Math.min(900, r.height + 16) }; }, riv); await page.screenshot({ path: 'dev/shots/fm_asset_curator-u5-engine-rivian.png', clip: box, timeout: 90000 }); }
    console.log('rivian img', !!riv, 'errors', JSON.stringify(errs.slice(0, 6)));
    await page.close();
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
