// usage: flock -w 900 /tmp/fm-dom.lock timeout 240 node dev/fm_core_engineer-shots-run.js
// Screens that show what the core computes (board, job offers, a winter move, the forecast, the champions list), at desktop and phone size.
const { chromium } = require('playwright');
// [screen, fixture, tab to open first]
const SHOTS = [['board', 'sacked'], ['board', 'new-team'], ['seasonend', 'new-team', 'Board verdict'], ['seasonend', 'offseason', 'Board verdict'], ['board', 'career-5'], ['finance', 'preseason'], ['finance', 'career-5'], ['records', 'career-5', 'Champions'], ['hub', 'new-team']];
const SIZES = [['d', 1280, 800], ['m', 375, 812]];
(async () => {
  const browser = await chromium.launch({ channel: 'chromium' });
  try {
    for (const [tag, width, height] of SIZES) for (const [screen, fixture, tab] of SHOTS) {
      const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: tag === 'm' ? 2 : 1, isMobile: tag === 'm', hasTouch: tag === 'm' });
      const errs = []; page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); }); page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
      await page.goto(`http://localhost:8801/dev/screen.html?screen=${screen}&fixture=${fixture}&nogl=1`, { waitUntil: 'load', timeout: 60000 });
      await page.waitForTimeout(1800);
      if (tab) { await page.getByText(tab, { exact: true }).first().click({ timeout: 5000 }).catch((e) => errs.push('TAB ' + e.message.split('\n')[0])); await page.waitForTimeout(600); }
      const shot = `dev/shots/fm_core_engineer-${screen}-${fixture}-${tag}.png`;
      await page.screenshot({ path: shot, fullPage: true });
      const text = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').slice(0, 2200));
      console.log(JSON.stringify({ shot, errs, text }));
      await page.close();
    }
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
