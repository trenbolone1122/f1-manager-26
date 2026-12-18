// Browser run of the live session harness (fm_race_engineer).
//   node dev/fm_race_engineer-shot.js <name> "<query>" <WxH> <steps as ms,ms,...> [script.js exporting async (page, shot) => {}]
// Run under the lock: flock -w 900 /tmp/fm-gl-A.lock timeout 240 node dev/fm_race_engineer-shot.js ...   (or /tmp/fm-dom.lock with nogl=1)
const { chromium } = require('playwright');
const path = require('path');
(async () => {
  const [, , name = 'live', query = 'type=race&laps=8&q=low', size = '1280x800', steps = '2000', script] = process.argv;
  const [w, h] = size.split('x').map(Number);
  const browser = await chromium.launch({ channel: 'chromium', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1, hasTouch: w < 500, isMobile: w < 500 });
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)); else if (m.type() === 'warning') errors.push('WARN ' + m.text().slice(0, 200)); });
  page.on('pageerror', (e) => errors.push('PAGE ' + String(e.stack || e).slice(0, 600)));
  await page.route(/^https?:\/\/[^/]+:8003\//, (route) => route.fulfill({ status: 503, body: '' }));          // never the save server
  await page.goto(`http://localhost:8801/dev/fm_race_engineer-session.html?${query}`, { waitUntil: 'load' });
  const t0 = Date.now();
  await page.waitForFunction(() => (window.__fm && window.__fm.ready) || window.__sessionError, null, { timeout: 150000 });
  console.log('ready in', Date.now() - t0, 'ms');
  const shot = async (tag) => { const f = path.join(__dirname, 'shots', `fm_race_engineer-${name}${tag ? '-' + tag : ''}.png`); await page.screenshot({ path: f, timeout: 90000 }); console.log('shot', f); };
  if (script) await require(path.resolve(script))(page, shot);
  else {
    let i = 0;
    for (const ms of steps.split(',').map(Number)) {
      await page.evaluate((ms) => { window.__skipRender = true; let left = ms; while (left > 0) { const s = Math.min(5000, left); window.advanceTime(s); left -= s; } window.__skipRender = false; window.advanceTime(50); }, ms);
      await page.waitForTimeout(700);
      await shot(String(++i));
      console.log(await page.evaluate(() => window.render_game_to_text()));
    }
  }
  console.log('errors', JSON.stringify(errors.slice(0, 12), null, 1));
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
