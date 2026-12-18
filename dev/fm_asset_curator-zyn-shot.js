// Phone-size check that raster-only logos (ZYN) paint in the Livery and Partners lists, and that IBM is readable on dark plates.
// Owner: fm_asset_curator.
// Run: NODE_PATH=/home/user/node_modules flock -w 900 /tmp/fm-dom.lock timeout 240 node dev/fm_asset_curator-zyn-shot.js [runs] [screen]
const { chromium } = require('playwright');
(async () => {
  const runs = +(process.argv[2] || 5);
  const browser = await chromium.launch({ channel: 'chromium', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    for (const [screen, key] of [['livery', 'zyn'], ['sponsors', 'zyn'], ['sponsors', 'ibm'], ['hub', 'zyn'], ['hub', 'ibm']].filter((x) => !process.argv[3] || x[0] === process.argv[3])) {
      for (let r = 0; r < runs; r++) {
        await page.goto(`http://localhost:8801/dev/screen.html?screen=${screen}&team=ferrari&nogl=1&r=${r}`, { waitUntil: 'load', timeout: 60000 });
        await page.waitForFunction(() => window.__ready === true, null, { timeout: 60000 }).catch(() => errs.push('never ready'));
        await page.waitForTimeout(500);
        const sel = `img[src*="/${key}"]`;
        const n = await page.locator(sel).count();
        if (!n) { console.log(screen, key, 'run', r, 'no such img on this screen'); break; }
        const img = page.locator(sel).first();
        await img.scrollIntoViewIfNeeded({ timeout: 8000 }).catch(() => {});
        await page.waitForTimeout(700);
        const info = await img.evaluate((i) => ({ src: i.getAttribute('src').split('/').pop(), nw: i.naturalWidth, nh: i.naturalHeight, complete: i.complete, loading: i.loading, decoding: i.decoding, box: (({ x, y, width, height }) => [x, y, width, height].map(Math.round))(i.getBoundingClientRect()) }));
        const out = `dev/shots/fm_asset_curator-phone-${screen}-${key}-${r}.png`;
        await img.screenshot({ path: out, timeout: 30000 });
        if (r === 0) await page.screenshot({ path: `dev/shots/fm_asset_curator-phone-${screen}-${key}-page.png`, timeout: 60000 });
        console.log(screen, key, 'run', r, 'imgs', n, JSON.stringify(info), out);
      }
    }
    if (errs.length) console.log('ERR', errs.slice(0, 6));
    await page.close();
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
