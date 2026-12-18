// Works pitch flow check (fm_car_dept): repeated offers, counter-offer, accept.
// usage: node dev/fm_car_dept-pitch.js <team> <maker name> <w> <h>
const { chromium } = require('playwright');
(async () => {
  const [team = 'williams', maker = 'BMW', w = '1280', hh = '800'] = process.argv.slice(2);
  const tag = `dev/shots/fm_car_dept-pitch-${maker.toLowerCase()}-${w}`;
  const browser = await chromium.launch({ channel: 'chromium', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  try {
    const phone = +w < 500;
    const page = await browser.newPage({ viewport: { width: +w, height: +hh }, deviceScaleFactor: phone ? 2 : 1, isMobile: phone, hasTouch: phone });
    const errs = [];
    page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
    await page.goto(`http://localhost:8801/dev/screen.html?screen=engine&team=${team}&nogl=1`, { waitUntil: 'load', timeout: 60000 });
    await page.waitForFunction(() => window.__ready === true, null, { timeout: 60000 }).catch(() => errs.push('never ready'));
    await page.waitForTimeout(600);
    let n = 0;
    const shot = async (name) => { await page.waitForTimeout(350); await page.screenshot({ path: `${tag}-${String(++n).padStart(2, '0')}-${name}.png`, timeout: 60000 }); };
    const state = () => page.evaluate(() => ({ btns: [...document.querySelectorAll('.engine-actions .btn')].map((b) => `${b.textContent.trim()}${b.disabled ? ' [disabled]' : ''}${b.classList.contains('btn-primary') ? ' [primary]' : ''}`), score: (document.querySelector('.engine-score') || {}).textContent, hint: (document.querySelector('.engine-panel .engine-hint') || {}).textContent, counter: (document.querySelector('.engine-counter') || {}).textContent }));
    const bottom = () => page.evaluate(() => { const b = document.querySelector('.modal-body'); if (b) b.scrollTop = b.scrollHeight; });
    const card = page.locator(`.engine-pro-card:has-text("${maker}")`).first(); await card.scrollIntoViewIfNeeded(); await shot('card');
    await card.locator('.btn').first().click(); await shot('open'); console.log('OPEN', JSON.stringify(await state()));
    await page.locator('.engine-actions .btn-primary').click(); await shot('answer'); console.log('ANSWER', JSON.stringify(await state()));
    if (phone) { await bottom(); await shot('answer-bottom'); }
    const again = page.locator('.engine-actions .btn:has-text("New offer")');
    if (await again.count()) {
      console.log('NEW OFFER enabled before a change:', await again.isEnabled());
      await again.click({ force: true, timeout: 3000 }).catch(() => {}); await again.click({ force: true, timeout: 3000 }).catch(() => {});
      console.log('AFTER TWO PRESSES', JSON.stringify(await state()));
      const seg = page.locator('.modal .seg-opt:has-text("4 years")').first(); await seg.scrollIntoViewIfNeeded(); await seg.click(); await page.waitForTimeout(200);
      await shot('changed'); console.log('CHANGED', JSON.stringify(await state()));
      if (phone) { await bottom(); await shot('changed-bottom'); }
      await page.locator('.engine-actions .btn:has-text("Accept their terms")').click(); await shot('accepted'); console.log('ACCEPTED', JSON.stringify(await state()));
    }
    const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, wide: [...document.querySelectorAll('#overlay *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > window.innerWidth + 1; }).slice(0, 5).map((e) => e.className || e.tagName) }));
    if (o.sw > o.cw || o.wide.length) console.log('OVERFLOW', JSON.stringify(o));
    for (const e of errs) console.log('ERR', e);
  } finally { await browser.close(); }
})();
