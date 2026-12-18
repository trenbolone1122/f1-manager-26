// Scroll one element into view and take a screenshot (fm_car_dept).
// usage: node dev/fm_car_dept-peek.js <url> <out.png> <w> <h> <selector> [has-text]
const { chromium } = require('playwright');
(async () => {
  const [url, out, w = '1280', hh = '800', sel = 'body', text = ''] = process.argv.slice(2);
  const browser = await chromium.launch({ channel: 'chromium', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  try {
    const phone = +w < 500;
    const page = await browser.newPage({ viewport: { width: +w, height: +hh }, deviceScaleFactor: phone ? 2 : 1, isMobile: phone, hasTouch: phone });
    const errs = [];
    page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
    await page.goto(url, { waitUntil: 'load', timeout: 60000 });
    await page.waitForFunction(() => window.__ready === true, null, { timeout: 60000 }).catch(() => errs.push('never ready'));
    await page.waitForTimeout(700);
    const el = text ? page.locator(`${sel}:has-text("${text}")`).first() : page.locator(sel).first();
    if (await el.count()) { await el.evaluate((e) => e.scrollIntoView({ block: 'center' })); console.log('TEXT', (await el.innerText()).replace(/\s+/g, ' ').slice(0, 600)); } else console.log('MISSING', sel, text);
    await page.waitForTimeout(400);
    await page.screenshot({ path: out, timeout: 60000 });
    const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
    if (o.sw > o.cw) console.log('OVERFLOW', JSON.stringify(o));
    for (const e of errs) console.log('ERR', e);
  } finally { await browser.close(); }
})();
