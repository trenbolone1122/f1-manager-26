// fm_people_dept: loads the three people screens against every dev fixture and reports console errors and layout overflow.
// usage: NODE_PATH=/home/user/node_modules flock -w 900 /tmp/fm-dom.lock timeout 240 node dev/fm_people_dept-fixtures.cjs [fixture ...]
const { chromium } = require('playwright');
(async () => {
  const fixtures = process.argv.slice(2);
  const browser = await chromium.launch({ channel: 'chromium', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
  try {
    for (const fx of fixtures) for (const screen of ['drivers', 'staff', 'academy']) {
      const page = await browser.newPage({ viewport: { width: 1280, height: 1600 } });
      await page.route(/:8003\//, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: r.request().method() === 'GET' ? '[]' : '{}' }));
      const errs = [];
      page.on('console', (m) => { if (m.type() === 'error' && !/404|Failed to load resource/.test(m.text())) errs.push(m.text().slice(0, 300)); });
      page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message.slice(0, 300)));
      await page.goto(`http://localhost:8801/dev/screen.html?screen=${screen}&fixture=${fx}&nogl=1`, { waitUntil: 'load', timeout: 60000 });
      await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 }).catch(() => errs.push('never ready'));
      await page.waitForTimeout(400);
      const tabs = await page.locator('.main [role=tab]:visible').count();
      for (let i = 1; i < tabs; i++) { await page.locator('.main [role=tab]:visible').nth(i).click().catch((e) => errs.push('tab ' + i + ' ' + e.message.split('\n')[0])); await page.waitForTimeout(250); if (i === 1) await page.screenshot({ path: `dev/shots/fm_people_dept-fx-${fx}-${screen}-tab2.png` }); }
      if (tabs) await page.locator('.main [role=tab]:visible').first().click().catch(() => {});
      await page.waitForTimeout(250);
      await page.screenshot({ path: `dev/shots/fm_people_dept-fx-${fx}-${screen}.png` });
      const info = await page.evaluate(() => { const m = document.querySelector('.main'); const s = window.__state; return { phase: s.phase, season: s.season, team: s.teamId, text: m.innerText.length, over: m.scrollWidth - m.clientWidth, bad: (m.innerText.match(/undefined|NaN|\[object|null/g) || []).slice(0, 5) }; });
      console.log(fx, screen, JSON.stringify(info), errs.length ? 'ERRORS ' + JSON.stringify(errs.slice(0, 4)) : 'clean');
      await page.close();
    }
  } finally { await browser.close(); }
})();
