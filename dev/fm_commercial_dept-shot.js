// Screenshot runner for the commercial screens (fm_commercial_dept).
// usage: node dev/fm_commercial_dept-shot.js <scenario> <out.png> [w] [h] [query]
// Run under the shared lock: flock -w 900 /tmp/fm-dom.lock timeout 240 node dev/fm_commercial_dept-shot.js ...
const { chromium } = require('playwright');
const SC = {
  // open the term sheet with a brand and leave it at the opening terms
  async term(page, arg) { await page.evaluate((b) => window.__shell.nav('sponsors', { tab: 'market', brand: b }), arg || 'perplexity'); await page.waitForSelector('.sponsors-ts', { timeout: 15000 }); },
  // push the fee up and propose once, to get a counter offer on screen
  async counter(page, arg) {
    await SC.term(page, arg);
    for (let i = 0; i < 60; i++) await page.click('.sponsors-ts-fee .btn:last-child');
    await page.click('.sponsors-ts-foot .btn-primary'); await page.waitForTimeout(400);
  },
  // accept the brand's own terms: the agreed sheet, ready to sign
  async agreed(page, arg) { await SC.term(page, arg); await page.click('.sponsors-ts-foot .btn-primary'); await page.waitForTimeout(400); },
  async signed(page, arg) { await SC.agreed(page, arg); await page.click('.sponsors-ts-foot .btn-primary'); await page.waitForTimeout(900); },
  async bonus(page, arg) { await SC.term(page, arg); await page.click('text=Add performance bonuses'); await page.evaluate(() => { const m = document.querySelector('.modal-body'); m.scrollTop = m.scrollHeight; }); await page.waitForTimeout(300); },
  async detail(page) { await page.click('.sponsors .tbl tbody tr:first-child'); await page.waitForSelector('.modal', { timeout: 8000 }); },
  async scroll(page, arg) { await page.evaluate((y) => { document.querySelector('.main').scrollTop = +y; }, arg || 600); },
  // livery screen steps: slot:<label>, tile:<brand name>, tab:<label>, cam:<label>, design:<n>, swatch:<n>, chip:<n>, name:<text>, wait:<ms>
  async slot(page, arg) { await page.locator(`.livery-slot:has(.livery-slot-name b:text-is("${arg}"))`).first().dispatchEvent('click'); await page.waitForTimeout(500); },
  async tile(page, arg) { await page.locator(`.livery-tile:has(b:text-is("${arg}"))`).first().dispatchEvent('click'); await page.waitForTimeout(500); },
  async tab(page, arg) { await page.locator(`.livery-tabs .tab:text-is("${arg}")`).first().dispatchEvent('click'); await page.waitForTimeout(300); },
  async cam(page, arg) { await page.locator(`.livery-views .seg-opt:text-is("${arg}")`).first().dispatchEvent('click'); await page.waitForTimeout(1500); },
  async design(page, arg) { await page.locator(`.livery-design:nth-child(${arg})`).first().dispatchEvent('click'); await page.waitForTimeout(600); },
  async swatch(page, arg) { await page.locator(`.livery-swatch:nth-child(${arg})`).first().dispatchEvent('click'); await page.waitForTimeout(600); },
  async chip(page, arg) { await page.locator(`.livery-chip:nth-child(${arg || 1})`).first().dispatchEvent('click'); await page.waitForTimeout(300); },
  async name(page, arg) { await page.fill('.livery-form .input', arg.replace(/_/g, ' ')); await page.click('.livery-form .btn-primary'); await page.waitForTimeout(400); await page.click('.modal .btn-primary'); await page.waitForTimeout(600); },
  async pscroll(page, arg) { await page.evaluate((y) => { document.querySelector('.livery-body').scrollTop = +y; }, arg || 400); },
  async wait(page, arg) { await page.waitForTimeout(+arg || 1000); },
  async none() {},
};
(async () => {
  const [scenario = 'none', out, w = '1280', hh = '800', query = 'screen=sponsors&team=williams&nogl=1', arg = ''] = process.argv.slice(2);
  const browser = await chromium.launch({ channel: 'chromium', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
  try {
    const page = await browser.newPage({ viewport: { width: +w, height: +hh }, deviceScaleFactor: +w < 500 ? 2 : 1, isMobile: +w < 500, hasTouch: +w < 500 });
    await page.route(/:8003\//, (r) => r.request().method() === 'GET' ? r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }) : r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
    const errs = [];
    page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
    await page.goto('http://localhost:8801/dev/screen.html?' + query, { waitUntil: 'load', timeout: 60000 });
    await page.waitForFunction(() => window.__ready === true, null, { timeout: 60000 });
    await page.waitForTimeout(500);
    for (const step of scenario.split(',')) { const [name, a] = step.split(':'); await SC[name](page, a || arg); }
    if (/livery/.test(query) && !/nogl/.test(query)) await page.waitForTimeout(6000);
    await page.waitForTimeout(700);
    await page.screenshot({ path: out, timeout: 90000 });
    const info = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, mainSW: document.querySelector('.main').scrollWidth, mainCW: document.querySelector('.main').clientWidth, modal: !!document.querySelector('.modal'), toasts: [...document.querySelectorAll('.toast')].map((t) => t.textContent) }));
    console.log(scenario, JSON.stringify(info));
    for (const e of errs.filter((e) => !/404|Failed to load resource/.test(e)).slice(0, 12)) console.log('ERR', e.slice(0, 400));
  } finally { await browser.close(); }
})();
