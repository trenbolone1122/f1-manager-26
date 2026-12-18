// Screenshot runner for the car department screens (fm_car_dept).
// usage: node dev/fm_car_dept-shot.js <development|facilities|engine> <team> <w> <h> [days]
const { chromium } = require('playwright');
(async () => {
  const [screen = 'development', team = 'williams', w = '1280', hh = '800', days = '0', fixture = '', part = ''] = process.argv.slice(2);
  const tag = `dev/shots/fm_car_dept-${screen}-${w}${fixture ? '-' + fixture : ''}`;
  const browser = await chromium.launch({ channel: 'chromium', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
  try {
    const phone = +w < 500;
    const page = await browser.newPage({ viewport: { width: +w, height: +hh }, deviceScaleFactor: phone ? 2 : 1, isMobile: phone, hasTouch: phone });
    const errs = [];
    page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
    await page.goto(`http://localhost:8801/dev/screen.html?screen=${screen}&team=${team}${fixture ? '&fixture=' + fixture : ''}&nogl=1`, { waitUntil: 'load', timeout: 60000 });
    await page.waitForFunction(() => window.__ready === true, null, { timeout: 60000 }).catch(() => errs.push('never ready'));
    await page.waitForTimeout(600);
    let n = 0;
    const shot = async (name) => { await page.waitForTimeout(350); await page.screenshot({ path: `${tag}-${String(++n).padStart(2, '0')}-${name}.png`, timeout: 60000 }); };
    const scroller = () => page.evaluate(() => { const els = [...document.querySelectorAll('*')].filter((e) => e.scrollHeight > e.clientHeight + 40 && /auto|scroll/.test(getComputedStyle(e).overflowY) && !e.closest('#overlay')); els.sort((a, b) => b.clientHeight * b.clientWidth - a.clientHeight * a.clientWidth); const e = els[0] || document.scrollingElement; e.setAttribute('data-shot-scroll', '1'); return e.scrollHeight; });
    const scrollTo = (y) => page.evaluate((yy) => { const e = document.querySelector('[data-shot-scroll]') || document.scrollingElement; e.scrollTop = yy; }, y);
    const pages = async (name, max = 5) => { const H = await scroller(); for (let i = 0, y = 0; i < max && y < H - 60; i++, y += +hh - 140) { await scrollTo(y); await shot(`${name}${i ? '-s' + i : ''}`); } await scrollTo(0); };
    const click = async (text, scope = 'body') => { const el = page.locator(`${scope} >> text="${text}"`).first(); await el.scrollIntoViewIfNeeded(); await el.click({ timeout: 8000 }); await page.waitForTimeout(250); };
    const advance = async (d) => { await page.evaluate(async (dd) => { const G = await import('../js/mgr/game.js'); const st = window.__state; let left = dd; let guard = 0; while (left > 0 && guard++ < 400) { for (const m of st.inbox || []) if (m.decision && !m.read) m.read = true; const r = G.advance(st, { maxDays: left }); left -= Math.max(0, r.days || 0); if (r.stop === 'weekend') { try { G.simRestOfWeekend(st, { engine: 'fast' }); G.finishWeekend(st); left -= 4; } catch (e) { console.error('weekend ' + e.message); break; } } else if (r.stop === 'seasonEnd' || r.stop === 'newSeason') break; else if (r.stop === 'decision' && r.dismissed) break; } window.__shell.refresh(); }, d); await page.waitForTimeout(400); };
    const overflow = async (name) => { const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, wide: [...document.querySelectorAll('.page *, #overlay *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > window.innerWidth + 1 && !e.closest('.tbl-wrap') && !e.closest('.tabs'); }).slice(0, 5).map((e) => e.className || e.tagName) })); if (o.sw > o.cw || o.wide.length) console.log('OVERFLOW', name, JSON.stringify(o)); };

    const go = async () => { const pb = page.locator('.modal .btn-primary').first(); if (await pb.isEnabled()) await pb.click(); else { console.log('NOTE primary disabled:', await pb.getAttribute('title')); await page.locator('.modal-x').click(); } await page.waitForTimeout(250); };
    if (screen === 'development') {
      if (part !== 'b') {
        await pages('car'); await overflow('car');
        await click('New project'); await shot('dialog'); await overflow('dialog');
        if (phone) { await page.evaluate(() => { const b = document.querySelector('.modal-body'); b.scrollTop = b.scrollHeight; }); await shot('dialog-s1'); }
        await go(); await shot('started');
        await click('Develop'); await page.locator('.modal select').selectOption('rearWing'); await click('Low drag', '.modal'); await click('Rush', '.modal'); await click('Light', '.modal'); await shot('dialog-rear'); await go();
        await click('New project'); await click('Reliability', '.modal'); await shot('dialog-rel'); await go();
        await pages('started-list', 2);
      } else {
        await advance(+days || 45); await pages('after', 3);
        await page.locator('.tab').nth(1).click(); await pages('next', 3); await overflow('next');
        const res = page.locator('.tab-panel >> text="Research"').first(); if (await res.count() && await res.isEnabled()) { await res.click(); await shot('dialog-research'); await overflow('dialog-research'); await go(); await pages('next-started', 2); }
        await page.locator('.tab').nth(2).click(); await pages('grid', 3); await overflow('grid');
      }
    }
    if (screen === 'facilities') {
      await pages('list', 6); await overflow('list');
      const up = page.locator('.facilities-foot .btn-primary:not([disabled])').first();
      if (await up.count()) { await up.scrollIntoViewIfNeeded(); await up.click(); await shot('upgrade-dialog'); await overflow('upgrade'); await page.locator('.modal .btn-primary').click(); await shot('upgrade-started'); }
      else { const any = page.locator('.facilities-foot .btn:not([disabled])').first(); await any.scrollIntoViewIfNeeded(); await any.click(); await shot('upgrade-dialog-blocked'); await page.locator('.modal-x').click(); }
      const rf = page.locator('.facilities-foot .btn:has-text("Refurbish"):not([disabled])').first();
      if (await rf.count()) { await rf.scrollIntoViewIfNeeded(); await rf.click(); await shot('refurbish-dialog'); await page.locator('.modal .btn-primary').click(); await shot('refurbish-started'); }
      await advance(+days || 30); await pages('after', 3);
    }
    if (screen === 'engine') {
      await pages('market', 6); await overflow('market');
      const sw = page.locator('.engine-sup .btn:not([disabled])').nth(1); await sw.scrollIntoViewIfNeeded(); await sw.click(); await shot('supply-dialog'); await overflow('supply'); await page.locator('.modal-x').click();
      const talk = page.locator('.engine-pro-card:has-text("Toyota") .btn').first(); await talk.scrollIntoViewIfNeeded(); await talk.click(); await shot('pitch'); await overflow('pitch');
      if (!phone) { await page.evaluate(() => { const b = document.querySelector('.modal-body'); b.scrollTop = b.scrollHeight; }); await shot('pitch-bottom'); await page.evaluate(() => { const b = document.querySelector('.modal-body'); b.scrollTop = 0; }); }
      if (phone) { await page.evaluate(() => { const b = document.querySelector('.modal-body'); b.scrollTop = 700; }); await shot('pitch-s1'); await page.evaluate(() => { const b = document.querySelector('.modal-body'); b.scrollTop = 1500; }); await shot('pitch-s2'); await page.evaluate(() => { const b = document.querySelector('.modal-body'); b.scrollTop = 0; }); }
      await page.locator('.engine-actions .btn-primary').click(); await shot('pitch-answer');
      const acc = page.locator('.engine-actions >> text="Accept their terms"'); if (await acc.count()) { await acc.click(); await shot('pitch-agreed'); }
      const sign = page.locator('.engine-actions .btn-primary:has-text("Sign with")'); if (await sign.count()) { await sign.click(); await shot('signed'); }
      await pages('after', 4);
    }
    for (const e of errs.filter((e) => !/404|Failed to load resource|race model/.test(e)).slice(0, 12)) console.log('ERR', e.slice(0, 400));
    console.log('shots', n);
  } finally { await browser.close(); }
})();
