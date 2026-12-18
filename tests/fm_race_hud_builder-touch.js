// Touch target audit for the phone HUD (fm_race_hud_builder). Lists every visible control under the minimum size.
// NODE_PATH=/home/user/node_modules flock -w 900 /tmp/fm-dom.lock timeout 240 node tests/fm_race_hud_builder-touch.js [port|land]
// port: every control is 44 px or more both ways. land (812x375, far less room): 40 px or more, except the timing rows
// (28 px tall, a secondary tap target).
const { chromium } = require('playwright');
const BASE = 'http://localhost:8801/dev/fm_race_hud_builder-ui.html';
const which = process.argv[2] === 'land' ? 'land' : 'port';
const MIN = which === 'land' ? 40 : 44;
const VP = which === 'land' ? { width: 812, height: 375 } : { width: 375, height: 812 };
(async () => {
  const browser = await chromium.launch({ channel: 'chromium', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  let bad = 0; const errs = [];
  try {
    const audit = async (page, name) => {
      await page.waitForTimeout(250); await page.evaluate(() => window.advanceTime(0));
      const res = await page.evaluate(({ MIN, land }) => {
        const out = []; let n = 0, least = 999;
        for (const e of document.querySelectorAll('.rc-root button, .rc-root [role="button"], .rc-root .rc-row, .rc-root input')) {
          const r = e.getBoundingClientRect(); const cs = getComputedStyle(e);
          if (r.width < 1 || r.height < 1 || cs.visibility === 'hidden' || cs.pointerEvents === 'none' || e.disabled) continue;
          if (r.bottom < 0 || r.top > innerHeight) continue;
          const top = document.elementFromPoint(Math.min(innerWidth - 1, Math.max(0, r.left + r.width / 2)), Math.min(innerHeight - 1, Math.max(0, r.top + r.height / 2)));
          if (!top || !(e === top || e.contains(top) || top.contains(e))) continue;      // covered by something else
          if (land && e.classList.contains('rc-row')) continue;
          n++; least = Math.min(least, r.width, r.height);
          if (r.width < MIN - 0.5 || r.height < MIN - 0.5) out.push(`${e.className || e.tagName} "${(e.getAttribute('aria-label') || e.innerText || '').replace(/\s+/g, ' ').slice(0, 24)}" ${Math.round(r.width)}x${Math.round(r.height)}`);
        }
        return { out, n, least: Math.round(least) };
      }, { MIN, land: which === 'land' });
      const small = res.out;
      console.log(`${small.length ? 'FAIL' : 'PASS'} ${name} (${res.n} controls, smallest side ${res.least} px)${small.length ? '\n   ' + small.join('\n   ') : ''}`); bad += small.length;
    };
    const open = async (q) => {
      const ctx = await browser.newContext({ viewport: VP, deviceScaleFactor: 1, hasTouch: true, isMobile: true });
      const page = await ctx.newPage(); await page.route(/:8003\//, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: r.request().method() === 'GET' ? '[]' : '{}' })); page.setDefaultTimeout(6000);
      page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
      await page.goto(`${BASE}?manual=1&${q}`, { waitUntil: 'load' });
      await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
      await page.evaluate(() => { for (let i = 0; i < 75; i++) window.advanceTime(2000); });
      return { ctx, page };
    };
    let { ctx, page } = await open('type=race&laps=14&weather=showers');
    await audit(page, 'race, timing tab');
    const car1 = (pg) => (which === 'land' ? pg.click('.rc-panel[data-tab="car1"] .rc-pn-fold') : pg.click('.rc-tabs [data-t="car1"]'));
    await car1(page); await audit(page, 'race, car tab');
    await page.evaluate(() => { for (const e of document.querySelectorAll('.rc-root *')) if (e.scrollHeight > e.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(e).overflowY)) e.scrollTop = e.scrollHeight; });
    await audit(page, 'race, car tab scrolled down');
    await page.evaluate(() => { for (const e of document.querySelectorAll('.rc-root *')) e.scrollTop = 0; });
    await page.click('.rc-panel[data-tab="car1"] .rc-box'); await audit(page, 'race, box picker');
    if (which === 'port') { await page.click('.rc-tabs [data-t="map"]'); await audit(page, 'race, map tab'); }
    else { await page.click('.rc-panel[data-tab="car1"] .rc-bp-act .rc-btn:first-child').catch(() => {}); }
    await page.evaluate(() => window.__fm.ui.openStrategy()); await audit(page, 'strategy editor');
    await page.click('[data-add]').catch(() => {}); await audit(page, 'strategy editor, extra stop');
    await page.click('.rc-st-head [data-close]');
    await page.evaluate(() => window.__fm.ui.openMenu()); await audit(page, 'pause menu');
    await ctx.close();
    ({ ctx, page } = await open('type=practice&weather=dry'));
    await car1(page); await audit(page, 'practice, car tab');
    await ctx.close();
    ({ ctx, page } = await open('type=quali&weather=dry'));
    await car1(page); await audit(page, 'qualifying, car tab');
    await ctx.close();
    ({ ctx, page } = await open('type=race&laps=5&weather=dry&speed=16'));
    await page.evaluate(() => window.__fm.ui.showResults()); await page.waitForTimeout(300); await audit(page, 'results');
    await ctx.close();
  } catch (e) { console.log('FAIL run ' + e.message.split('\n')[0]); bad++; }
  finally { await browser.close(); }
  if (errs.length) { console.log('FAIL console errors ' + JSON.stringify(errs.slice(0, 4))); bad++; }
  console.log(bad ? `${bad} FAILED` : 'ALL PASS');
  process.exit(bad ? 1 : 0);
})();
