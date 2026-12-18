// Debug and check for the Panels control: fold both driver panels and bring them back, by tap and by the H key.
const { chromium } = require('playwright');
const BASE = 'http://localhost:8801/dev/fm_race_hud_builder-ui.html';
const [size = '869x554', session = 'race'] = process.argv.slice(2);
(async () => {
  const [w, h] = size.split('x').map(Number); const touch = w <= 1180;
  const browser = await chromium.launch({ channel: 'chromium', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
  let bad = 0;
  try {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, hasTouch: touch, isMobile: touch });
    const page = await ctx.newPage();
    await page.route(/:8003\//, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: r.request().method() === 'GET' ? '[]' : '{}' }));
    const errs = []; page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    const fx = session === 'quali' ? 'weekend-quali' : 'weekend';
    await page.goto(`${BASE}?manual=1&model=real&fixture=${fx}&session=${session}`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__ready === true, null, { timeout: 40000 });
    const run = (secs) => page.evaluate((t) => { let left = t * 1000; while (left > 0) { const s = Math.min(2000, left); window.advanceTime(s); left -= s; } }, secs);
    await run(session === 'race' ? 260 : 8); await page.waitForTimeout(500); await run(0);
    const state = () => page.evaluate(() => {
      const r = document.querySelector('.rc-root'), b = r.querySelector('.rc-foldall'), bb = b.getBoundingClientRect();
      const map = r.querySelector('.rc-mapwrap').getBoundingClientRect();
      const c = window.__fm && window.__fm.ui && window.__fm.ui.clearRect ? window.__fm.ui.clearRect() : null;
      return { layout: r.dataset.layout, fit: r.dataset.fit, canFold: getComputedStyle(b).display !== 'none', folded: r.classList.contains('is-foldall'), btn: getComputedStyle(b).display === 'none' ? 'hidden' : `${Math.round(bb.width)}x${Math.round(bb.height)} pressed=${b.getAttribute('aria-pressed')}`,
        panels: [...r.querySelectorAll('.rc-panel')].map((p) => p.classList.contains('is-folded') ? 'folded' : 'open').join(','), map: Math.round(map.height), clear: c && `${Math.round(c.x)},${Math.round(c.y)} ${Math.round(c.width)}x${Math.round(c.height)}` };
    });
    const step = async (name, fn, want) => {
      if (fn) await fn(); await page.waitForTimeout(300); await run(1); await page.waitForTimeout(200);
      const s = await state(); const ok = !want || want(s); if (!ok) bad++;
      console.log(ok ? 'ok  ' : 'FAIL', name, JSON.stringify(s));
      return s;
    };
    const s0 = await step('start', null, (s) => s.layout === 'desk' && !s.folded);
    if (!s0.canFold) { console.log('the frame runs at full density here: no Panels control'); }
    else {
      await step('tap Panels', () => page.click('.rc-foldall'), (s) => s.layout === 'land' && s.folded && s.panels === 'folded,folded' && s.btn.includes('true') && s.map > 60);
      await step('later updates keep it', () => run(20), (s) => s.layout === 'land' && s.folded && !s.btn.includes('hidden'));
      await step('open car 1 from its line', () => page.click('.rc-panel[data-tab="car1"] .rc-pn-fold'), (s) => s.layout === 'land' && s.panels === 'open,folded' && s.folded);
      await step('fold it again', () => page.click('.rc-panel[data-tab="car1"] .rc-pn-fold'), (s) => s.layout === 'land' && s.panels === 'folded,folded' && s.folded);
      await step('H brings the panels back', () => page.keyboard.press('h'), (s) => s.layout === 'desk' && !s.folded && s.panels === 'open,open' && s.btn.includes('false'));
      await step('H folds', () => page.keyboard.press('h'), (s) => s.layout === 'land' && s.folded);
      await step('resize keeps the choice', async () => { await page.setViewportSize({ width: w + 20, height: h + 10 }); }, (s) => s.folded && s.layout === 'land' && !s.btn.includes('hidden'));
      await step('tap Panels again', () => page.click('.rc-foldall'), (s) => s.layout === 'desk' && !s.folded && s.panels === 'open,open');
    }
    if (errs.length) { bad++; console.log('ERRORS', errs.slice(0, 5)); }
  } finally { await browser.close(); }
  console.log(bad ? `${bad} FAILED` : 'ALL PASS'); process.exit(bad ? 1 : 0);
})();
