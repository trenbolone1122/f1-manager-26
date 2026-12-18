// The crest in the running game: screens of a save with a Porsche-named twelfth team (update 14b, worktree server on port 8814).
// Owner: fm_asset_curator. Run: NODE_PATH=/home/user/node_modules flock -w 900 /tmp/fm-dom.lock timeout 240 node dev/fm_asset_curator-u14-app-shot.js
const { chromium } = require('playwright');
const SHOTS = [['standings', 'fm_car_dept-u14-porsche-own', 1280, 800], ['hub', 'fm_car_dept-u14-porsche-own', 390, 844]];
(async () => {
  const browser = await chromium.launch({ channel: 'chromium', args: ['--disable-gpu'] });
  try {
    for (const [screen, fixture, w, h] of SHOTS) {
      const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 2 });
      const errors = []; page.on('pageerror', (e) => errors.push(String(e.message || e)));
      await page.route(/:8003\//, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
      await page.goto(`http://localhost:8814/dev/screen.html?screen=${screen}&fixture=${fixture}&nogl=1`, { waitUntil: 'load', timeout: 60000 });
      await page.waitForFunction((s) => { const a = document.getElementById('app'); return a && a.dataset.screen === s; }, screen, { timeout: 60000 }).catch(() => {});
      await page.waitForTimeout(1500);
      const info = await page.evaluate(() => ({ screen: document.getElementById('app').dataset.screen, crest: [...document.querySelectorAll('img')].filter((i) => /porsche-mark/.test(i.src)).map((i) => { const r = i.getBoundingClientRect(); return `${Math.round(r.width)}x${Math.round(r.height)} ${i.naturalWidth > 0 ? 'loaded' : 'FAILED'}`; }) }));
      await page.screenshot({ path: `dev/shots/fm_asset_curator-u14-app-${screen}.png`, timeout: 90000 });
      console.log(screen, JSON.stringify(info), 'errors', JSON.stringify(errors));
      await page.close();
    }
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
