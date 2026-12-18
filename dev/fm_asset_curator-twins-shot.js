// Screenshots dev/fm_asset_curator-twins.html. Owner: fm_asset_curator.
// Run: NODE_PATH=/home/user/node_modules flock -w 900 /tmp/fm-dom.lock timeout 240 node dev/fm_asset_curator-twins-shot.js [ids] [name]
const { chromium } = require('playwright');
(async () => {
  const ids = process.argv[2] || '', name = process.argv[3] || 'twins';
  const browser = await chromium.launch({ channel: 'chromium', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1320, height: 900 }, deviceScaleFactor: 1 });
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    await page.goto('http://localhost:8801/dev/fm_asset_curator-twins.html' + (ids ? '?ids=' + ids : ''), { waitUntil: 'load' });
    await page.waitForFunction(() => window.__twins && window.__twins.done, null, { timeout: 90000 });
    const t = await page.evaluate(() => window.__twins);
    const out = `dev/shots/fm_asset_curator-${name}.png`;
    await page.screenshot({ path: out, fullPage: true, timeout: 90000 });
    const bad = t.report.filter((r) => r.error || Math.max(r.w, r.h) > 1024);
    console.log(out, 'cells', t.report.length, 'bad', JSON.stringify(bad));
    console.log(t.report.filter((r) => r.paint === '#15151e').map((r) => `${r.id}:${r.file}:${r.w}x${r.h}`).join(' '));
    if (errs.length) console.log('ERR', errs.slice(0, 6));
    await page.close();
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
