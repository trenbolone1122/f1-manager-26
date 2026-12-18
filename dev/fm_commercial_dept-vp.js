// Multi-size screenshot runner for the commercial screens inside the real shell (fm_commercial_dept).
// usage: node dev/fm_commercial_dept-vp.js <label> <sizes: 869x554,375x812,...> <fixture> <gl|nogl> <step,step,...> [prefix]
// steps: nav:<screen>, stab:<Partners tab>, term:<brand>, detail[:row], agreed:<brand>, group:<label>, slot:<label>, main:<label>, ang:<label>, drv:<label>,
//        clear:<slot id>, tab:<livery tab>, chip:<n>, pscroll:<y>, mscroll:<y>, scroll:<y>, click:<text>, wait:<ms>, pre:<brand>:<n>, fail:<brand>, plus:<n>, propose, q:<search text>, all
// Run under the shared lock: flock -w 900 /tmp/fm-dom.lock timeout 300 node dev/fm_commercial_dept-vp.js ...
const { chromium } = require('playwright');
const [label, sizes = '1280x800', fx = 'preseason', mode = 'nogl', steps = 'nav:livery', prefix = 'u3'] = process.argv.slice(2);
const OUT = '/home/user/workspace/f1-manager-26/dev/shots/fm_commercial_dept-' + prefix + '-';
const SC = {
  async nav(page, a) { await page.evaluate((x) => window.__shell.nav(x), a); await page.waitForTimeout(900); },
  async stab(page, a) { await page.locator(`.sponsors .tab:has-text("${a}")`).first().dispatchEvent('click'); await page.waitForTimeout(400); },
  async term(page, a) { await page.evaluate((b) => window.__shell.nav('sponsors', { tab: 'market', brand: b }), a || 'perplexity'); await page.waitForSelector('.sponsors-ts', { timeout: 15000 }); await page.waitForTimeout(400); },
  async agreed(page, a) { await SC.term(page, a); await page.locator('.sponsors-ts-foot .btn-primary').dispatchEvent('click'); await page.waitForTimeout(500); },
  async detail(page, a) { await page.locator(`.sponsors .tbl tbody tr:nth-child(${a || 1})`).dispatchEvent('click'); await page.waitForSelector('.modal', { timeout: 8000 }); await page.waitForTimeout(300); },
  async group(page, a) { await page.locator(`.livery-ghead:has(b:text-is("${a}"))`).first().dispatchEvent('click'); await page.waitForTimeout(500); },
  async slot(page, a) { await page.locator(`.livery-slot:has(.livery-slot-name b:text-is("${a}"))`).first().dispatchEvent('click'); await page.waitForTimeout(500); },
  async see(page) { await page.evaluate(() => { const el = document.querySelector('.livery-slot.on'); if (!el) return; const sc = document.querySelector('.livery.stacked .livery-panel') || document.querySelector('.livery-body'); const r = el.getBoundingClientRect(), b = sc.getBoundingClientRect(); sc.scrollTop += r.top - b.top - 8; }); await page.waitForTimeout(300); },
  async put(page, a) { const [slot, brand] = a.split(':'); await page.evaluate(async ([sl, b]) => { const C = await import('./js/mgr/commercial.js'); const r = C.assignSlot(window.__game.state, sl, b); if (r && r.ok === false) console.error('put failed ' + JSON.stringify(r)); }, [slot, brand]); await page.waitForTimeout(200); },
  async clear(page, a) { await page.evaluate(async (sl) => { const C = await import('./js/mgr/commercial.js'); const r = C.assignSlot(window.__game.state, sl, null); if (r && r.ok === false) console.error('clear failed ' + JSON.stringify(r)); }, a); await page.waitForTimeout(200); },
  async tile(page, a) { await page.locator(`.livery-tile:has(b:text-is("${a}"))`).first().dispatchEvent('click'); await page.waitForTimeout(500); },
  async main(page, a) { await page.locator(`.livery-sw-main button:text-is("${a}")`).first().dispatchEvent('click'); await page.waitForTimeout(500); },
  async ang(page, a) { await page.locator(`.livery-sub .livery-sw[aria-label="Angle"] button:text-is("${a}")`).first().dispatchEvent('click'); await page.waitForTimeout(500); },
  async drv(page, a) { await page.locator(`.livery-sub .livery-sw[aria-label="Driver"] button:text-is("${a}")`).first().dispatchEvent('click'); await page.waitForTimeout(500); },
  async tab(page, a) { await page.locator(`.livery-tabs .tab:has-text("${a}")`).first().dispatchEvent('click'); await page.waitForTimeout(300); },
  async chip(page, a) { await page.locator(`.livery-chip:nth-child(${a || 1})`).first().dispatchEvent('click'); await page.waitForTimeout(300); },
  async click(page, a) { await page.locator(`text=${a}`).first().dispatchEvent('click'); await page.waitForTimeout(400); },
  async pscroll(page, a) { await page.evaluate((y) => { (document.querySelector('.livery.stacked .livery-panel') || document.querySelector('.livery-body')).scrollTop = +y; }, a || 400); },
  async mscroll(page, a) { await page.evaluate((y) => { const m = document.querySelector('.sponsors-sheet-scroll') || document.querySelector('.modal-body'); m.scrollTop = +y; }, a || 400); },
  async scroll(page, a) { await page.evaluate((y) => { document.querySelector('.main').scrollTop = +y; }, a || 600); },
  // update 10: navp:<screen>:<json params> navigates with params; sel:<css> clicks the first match; selw:<css> clicks and waits for the term sheet
  async navp(page, a) { const i = a.indexOf(':'); await page.evaluate(([x, p]) => window.__shell.nav(x, JSON.parse(p)), [a.slice(0, i), a.slice(i + 1)]); await page.waitForTimeout(1100); },
  async sel(page, a) { await page.locator(a).first().dispatchEvent('click'); await page.waitForTimeout(700); },
  async selw(page, a) { await page.locator(a).first().dispatchEvent('click'); await page.waitForSelector('.sponsors-ts', { timeout: 15000 }); await page.waitForTimeout(500); },
  async wait(page, a) { await page.waitForTimeout(+a || 1000); },
  // update 11: into:<css> scrolls the first match into view (top of its scroller)
  async into(page, a) { await page.evaluate((c) => { const el = document.querySelector(c); if (el) el.scrollIntoView({ block: 'start' }); }, a); await page.waitForTimeout(400); },
  // update 5: talks that fail. pre:<brand>:<n> puts n proposals above the brand's limit on the record; fail:<brand> runs a whole first failure and
  // ends the 14 day wait; plus:<n> raises the fee on the open term sheet; propose sends it.
  async pre(page, a) { const [b, n] = a.split(':'); await page.evaluate(async ([brand, rounds]) => { const C = await import('./js/mgr/commercial.js'); const st = window.__game.state; const t = C.openTalks(st, brand); const W = C.valuation(st, st.teamId, brand, t.ask).W; for (let i = 0; i < rounds; i++) C.propose(st, t, { ...t.ask, value: Math.round(W * (1.3 - i * 0.02) / 1e5) * 1e5 }); }, [b, +n || 2]); await page.waitForTimeout(200); },
  async fail(page, a) { await SC.pre(page, a + ':3'); await page.evaluate((brand) => { const st = window.__game.state; const b = st.brands[brand]; b.cooldownUntil = null; delete b.note; delete st.commercial.talks[brand]; }, a); },
  async plus(page, a) { for (let i = 0; i < (+a || 3); i++) { await page.locator('.sponsors-ts-fee button[title="Raise the fee"]').dispatchEvent('click'); await page.waitForTimeout(120); } },
  async propose(page) { await page.locator('.sponsors-ts-foot .btn-primary').dispatchEvent('click'); await page.waitForTimeout(600); },
  async q(page, a) { await page.locator('.sponsors-filters input').first().fill(a); await page.waitForTimeout(500); },
  async sector(page, a) { await page.locator('.sponsors-filters select').first().selectOption(a); await page.waitForTimeout(500); },
  async all(page) { await page.locator('.sponsors-filters button:has-text("All (")').first().dispatchEvent('click'); await page.waitForTimeout(400); },
};
(async () => {
  const browser = await chromium.launch({ channel: 'chromium', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
  try {
    for (const size of sizes.split(',')) {
      const [W, H] = size.split('x').map(Number);
      const touch = W < 1100 || H < 600;
      const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: W < 500 ? 2 : 1.5, isMobile: touch, hasTouch: touch });
      const page = await ctx.newPage(); await page.route(/:8003\//, (r) => r.request().method() === 'GET' ? r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }) : r.fulfill({ status: 200, contentType: 'application/json', body: '{}' })); const errs = [];
      page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
      page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
      try {
        await page.goto('http://localhost:8801/index.html' + (mode === 'gl' ? '' : '?nogl=1'), { waitUntil: 'load', timeout: 60000 });
        await page.waitForFunction(() => window.__ready === true, null, { timeout: 90000 }); await page.waitForTimeout(800);
        await page.evaluate(async (f) => { const raw = await (await fetch('dev/fixtures/' + f + '.json')).text(); window.__game.career.begin(window.__game.game.deserialize(raw)); }, fx);
        await page.waitForTimeout(900);
        for (const step of steps.split(/(?<!\\),/).map((x) => x.replace(/\\,/g, ','))) { const i = step.indexOf(':'); const name = i < 0 ? step : step.slice(0, i); await SC[name](page, i < 0 ? '' : step.slice(i + 1)); }
        if (mode === 'gl') await page.waitForTimeout(7000);
        await page.waitForTimeout(600);
        await page.screenshot({ path: `${OUT}${W}x${H}-${label}.png`, timeout: 90000 });
        const info = await page.evaluate(() => {
          const de = document.documentElement; const out = { sw: de.scrollWidth, cw: de.clientWidth, cut: [] };
          const vw = innerWidth, vh = innerHeight;
          for (const el of document.querySelectorAll('.livery button, .livery .pill, .sponsors button, .sponsors .pill, .modal button, .modal .pill')) {
            const r = el.getBoundingClientRect(); if (!r.width || !r.height) continue;
            if (r.right > vw + 1 || r.left < -1) out.cut.push((el.textContent || el.className).trim().slice(0, 24) + ' x');
            let p = el.parentElement;
            while (p && p !== document.body) { const cs = getComputedStyle(p); if (/hidden|clip/.test(cs.overflowX) && !/auto|scroll/.test(cs.overflowX)) { const pr = p.getBoundingClientRect(); if (r.right > pr.right + 1.5 || r.left < pr.left - 1.5) { out.cut.push((el.textContent || el.className).trim().slice(0, 24) + ' in ' + p.className.slice(0, 30)); break; } } p = p.parentElement; }
          }
          for (const w of document.querySelectorAll('.tbl-wrap, .sponsors-sheet-scroll, .livery-body, .livery-panel, .modal-body')) { if (w.clientWidth && w.scrollWidth > w.clientWidth + 1) out.cut.push('wide ' + (w.className || '').slice(0, 30) + ' ' + w.scrollWidth + '>' + w.clientWidth); }
          out.cut = [...new Set(out.cut)].slice(0, 8);
          const hero = document.querySelector('.livery-hero'); if (hero) { const r = hero.getBoundingClientRect(); out.hero = Math.round(r.width) + 'x' + Math.round(r.height); const b = document.querySelector('.livery-body').getBoundingClientRect(); out.list = Math.round(b.width) + 'x' + Math.round(b.height); }
          return out;
        });
        console.log(size, label, JSON.stringify(info));
        for (const e of errs.filter((e) => !/404|Failed to load resource/.test(e)).slice(0, 6)) console.log('  ERR', e.slice(0, 300));
      } catch (e) { console.log(size, 'FAILED', e.message.slice(0, 300)); }
      await ctx.close();
    }
  } finally { await browser.close(); }
})();
