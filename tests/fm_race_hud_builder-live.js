// The HUD inside the real session (js/race/session.js, WebGL view, real model), through fm_race_engineer's harness page.
//   NODE_PATH=/home/user/node_modules flock -w 900 /tmp/fm-gl-A.lock timeout 240 node tests/fm_race_hud_builder-live.js <name> "<query>" <desk|port|land> <sim ms> [box|menu|strategy|send]
const { chromium } = require('playwright');
const path = require('path');
const VP = { desk: { width: 1280, height: 800 }, port: { width: 375, height: 812 }, land: { width: 812, height: 375 }, user: { width: 869, height: 554 }, tab: { width: 768, height: 1024 } };
(async () => {
  const [, , name = 'race', query = 'type=race&laps=8&q=low&weather=showers', vp = 'desk', ms = '90000', act = ''] = process.argv;
  const browser = await chromium.launch({ channel: 'chromium', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
  const errors = []; let code = 0;
  try {
    const page = await browser.newPage({ viewport: VP[vp], deviceScaleFactor: 1, hasTouch: vp !== 'desk', isMobile: vp !== 'desk' }); await page.route(/:8003\//, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: r.request().method() === 'GET' ? '[]' : '{}' }));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)); });
    page.on('pageerror', (e) => errors.push('PAGE ' + String(e.stack || e).slice(0, 500)));
    await page.goto(`http://localhost:8801/dev/fm_race_engineer-session.html?${query}`, { waitUntil: 'load' });
    const t0 = Date.now();
    await page.waitForFunction(() => (window.__fm && window.__fm.ready) || window.__sessionError, null, { timeout: 150000 });
    console.log('ready in', Date.now() - t0, 'ms');
    await page.evaluate((t) => { window.__skipRender = true; let left = t; while (left > 0) { const s = Math.min(5000, left); window.advanceTime(s); left -= s; } window.__skipRender = false; window.advanceTime(50); }, +ms);
    await page.waitForTimeout(1500);
    if (act === 'box') { if (vp === 'port') await page.click('.rc-tabs [data-t="car1"]'); if (vp === 'land') await page.click('.rc-panel[data-tab="car1"] .rc-pn-fold'); await page.click('.rc-panel[data-tab="car1"] .rc-box'); }
    if (act === 'send') {      // practice: pick the tyre data programme, send car 1 out and let the run start
      if (vp === 'port') await page.click('.rc-tabs [data-t="car1"]'); if (vp === 'land') await page.click('.rc-panel[data-tab="car1"] .rc-pn-fold');
      await page.click('.rc-panel[data-tab="car1"] [data-kind="prog"] [data-v="tyreData"]'); await page.click('.rc-panel[data-tab="car1"] .rc-q-go');
      await page.evaluate(() => { window.__skipRender = true; for (let i = 0; i < 8; i++) window.advanceTime(5000); window.__skipRender = false; window.advanceTime(50); });
    }
    if (act === 'menu') await page.click('.rc-menu');
    if (act === 'chase') {      // pick the Chase camera: the choice must be lit at once, and the picture must stay clear of the HUD
      if (vp === 'port') await page.click('.rc-tabs [data-t="map"]');
      await page.click('[data-cam="chase"]');
      console.log('lit at once', await page.$$eval('[data-cam].on', (n) => n.map((x) => x.dataset.cam).join()));
      await page.evaluate(() => { for (let i = 0; i < 40; i++) window.advanceTime(50); });
      console.log('lit after 2 s', await page.$$eval('[data-cam].on', (n) => n.map((x) => x.dataset.cam).join()));
    }
    if (act === 'strategy') await page.evaluate(() => window.__fm.ui.openStrategy());
    if (act) await page.waitForTimeout(600);
    const file = path.join(__dirname, '..', 'dev', 'shots', `fm_race_hud_builder-live-${name}-${vp}.png`);
    await page.screenshot({ path: file, timeout: 90000 }); console.log('shot', file);
    const info = await page.evaluate(() => { const r = document.querySelector('.rc-root'); const st = document.querySelector('.rc-stage'); const b = st ? st.getBoundingClientRect() : null; return { layout: r && r.dataset.layout, phase: r && r.dataset.phase, flag: r && r.dataset.flag, rows: document.querySelectorAll('.rc-row').length, stage: b ? [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)] : null, sw: document.documentElement.scrollWidth, w: innerWidth }; });
    console.log(JSON.stringify(info));
  } catch (e) { console.log('FAILED', e.message.split('\n')[0]); code = 1; }
  finally { await browser.close(); }
  console.log('errors', JSON.stringify(errors.slice(0, 8)));
  process.exit(code || (errors.length ? 1 : 0));
})();
