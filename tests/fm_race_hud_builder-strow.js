// Strategy editor rows at a given size, scrolled into view (fm_race_hud_builder). No WebGL.
//   NODE_PATH=/home/user/node_modules flock -w 900 /tmp/fm-dom.lock timeout 200 node tests/fm_race_hud_builder-strow.js 667x375 [fixture]
const { chromium } = require('playwright');
(async () => {
  const [w, h] = (process.argv[2] || '667x375').split('x').map(Number); const fx = process.argv[3] || 'weekend';
  const browser = await chromium.launch({ channel: 'chromium' });
  try {
    const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 2, hasTouch: w <= 1180, isMobile: w <= 1180 });
    await page.route(/:8003\//, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: r.request().method() === 'GET' ? '[]' : '{}' }));
    await page.goto(`http://localhost:8801/dev/fm_race_hud_builder-ui.html?manual=1&model=real&fixture=${fx}&session=race`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__ready === true, null, { timeout: 40000 });
    await page.evaluate(() => { for (let i = 0; i < 60; i++) window.advanceTime(2000); });
    await page.evaluate(() => window.__fm.ui.openStrategy());
    await page.waitForTimeout(600);
    const info = await page.evaluate(() => {
      const rows = document.querySelector('.rc-st-rows'); rows.scrollIntoView({ block: 'start' });
      return Array.from(rows.querySelectorAll('.rc-st-row')).map((r) => Array.from(r.children).map((c) => { const b = c.getBoundingClientRect(); return (c.className || c.tagName) + ' ' + Math.round(b.left) + ',' + Math.round(b.top) + ' ' + Math.round(b.width) + 'x' + Math.round(b.height); }).join(' | '));
    });
    console.log(info.join('\n'));
    const file = `dev/shots/fm_race_hud_builder-u3-${w}x${h}-strategy-rows-${fx}.png`;
    await page.screenshot({ path: file }); console.log('shot', file);
  } finally { await browser.close(); }
})();
