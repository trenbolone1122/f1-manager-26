const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ channel: 'chromium' });
  try {
    const page = await browser.newPage({ viewport: { width: 667, height: 375 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
    await page.route(/:8003\//, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: r.request().method() === 'GET' ? '[]' : '{}' }));
    await page.goto(process.argv[2], { waitUntil: 'load' });
    await page.waitForFunction(() => window.__ready === true, null, { timeout: 40000 });
    await page.evaluate(() => { const sp = window.__fm.speed || 1; let left = 900000 / sp; while (left > 0) { window.advanceTime(2000); left -= 2000; } });
    await page.waitForTimeout(700);
    await page.evaluate(() => window.__fm.ui.showResults && window.__fm.ui.showResults());
    await page.waitForTimeout(900);
    const info = await page.evaluate(() => {
      const t = document.querySelector('.rc-res-table'); const tb = t.querySelector('table');
      const rows = Array.from(tb.querySelectorAll('tbody tr')).map((tr) => Array.from(tr.children).map((td) => { const r = td.getBoundingClientRect(); const s = td.querySelector('span:last-of-type'); const sr = s ? s.getBoundingClientRect() : null; return td.className + ':' + Math.round(r.left) + '-' + Math.round(r.right) + (td.classList.contains('c-t') && sr ? '[' + Math.round(sr.left) + '-' + Math.round(sr.right) + ' ' + s.textContent + ']' : ''); }).join(' | '));
      const cs = getComputedStyle(tb);
      return { tw: t.clientWidth, sw: t.scrollWidth, tableW: tb.offsetWidth, layout: cs.tableLayout, rows: rows.filter((r) => /Aston|Racing/.test(r)).slice(0, 3), first: rows[0] };
    });
    console.log(JSON.stringify(info, null, 1));
    await page.evaluate(() => { const r = Array.from(document.querySelectorAll('.rc-res-table tbody tr')).find((x) => /Aston/.test(x.textContent)); r && r.scrollIntoView({ block: 'center' }); });
    await page.screenshot({ path: 'dev/shots/fm_race_hud_builder-u3-667x375-results-table.png' });
  } finally { await browser.close(); }
})();
