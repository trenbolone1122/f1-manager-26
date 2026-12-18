// Screenshots the driver photo contact sheet and the in-game Drivers screen. Owner: fm_asset_curator.
// Run: NODE_PATH=/home/user/node_modules flock -w 900 /tmp/fm-dom.lock timeout 240 node dev/fm_asset_curator-drivers-shot.js
const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ channel: 'chromium', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 });
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    for (const [q, name] of [['?new=1', 'new'], ['', 'all']]) {
      await page.goto('http://localhost:8801/dev/fm_asset_curator-drivers.html' + q, { waitUntil: 'load' });
      await page.waitForFunction(() => window.__sheet && window.__sheet.done, null, { timeout: 60000 });
      const s = await page.evaluate(() => window.__sheet);
      const out = `dev/shots/fm_asset_curator-drivers-${name}.png`;
      await page.screenshot({ path: out, fullPage: true, timeout: 90000 });
      console.log(out, JSON.stringify(s));
    }
    for (const team of ['alpine', 'haas', 'cadillac']) {
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto(`http://localhost:8801/dev/screen.html?screen=drivers&team=${team}&nogl=1`, { waitUntil: 'load', timeout: 60000 });
      await page.waitForFunction(() => window.__ready === true, null, { timeout: 60000 }).catch(() => errs.push('never ready ' + team));
      await page.waitForTimeout(800);
      const st = await page.evaluate(() => ({ imgs: [...document.querySelectorAll('.avatar img')].map((i) => [i.getAttribute('src'), i.naturalWidth]), txt: [...document.querySelectorAll('.avatar .avatar-txt')].map((e) => e.textContent) }));
      const out = `dev/shots/fm_asset_curator-drivers-game-${team}.png`;
      await page.screenshot({ path: out, timeout: 90000 });
      console.log(out, JSON.stringify(st));
    }
    if (errs.length) console.log('ERR', errs.slice(0, 8));
    await page.close();
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
