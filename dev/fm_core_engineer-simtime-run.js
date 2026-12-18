// Runner for dev/fm_core_engineer-simtime.html. usage: flock -w 900 /tmp/fm-dom.lock timeout 240 node dev/fm_core_engineer-simtime-run.js [cpuThrottle]
const { chromium } = require('playwright');
(async () => {
  const rate = +(process.argv[2] || 1);
  const browser = await chromium.launch({ channel: 'chromium' });
  try {
    const phone = rate > 1;
    const page = await browser.newPage(phone ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1100, height: 700 } });
    const errs = []; page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); }); page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
    if (rate > 1) { const cdp = await page.context().newCDPSession(page); await cdp.send('Emulation.setCPUThrottlingRate', { rate }); }
    await page.goto(`http://localhost:8801/dev/fm_core_engineer-simtime.html?nogl=1&note=${encodeURIComponent(rate > 1 ? `CPU slowed ${rate} times, phone viewport` : 'desktop')}`, { waitUntil: 'load', timeout: 60000 });
    await page.waitForFunction(() => window.__ready === true, null, { timeout: 200000 });
    const rows = await page.evaluate(() => window.__times);
    const shot = `dev/shots/fm_core_engineer-simtime-${rate > 1 ? 'slow' + rate : 'desktop'}.png`;
    await page.screenshot({ path: shot, fullPage: true });
    console.log(JSON.stringify({ rate, shot, errs, rows: rows.map(r => `${r.session} ${r.ms}ms ${r.engine} ${r.conditions}`) }, null, 1));
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
