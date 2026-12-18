const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ channel: 'chromium', args: ['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist'] });
  try {
    const p = await b.newPage({ viewport: { width: 869, height: 554 } });
    await p.route(/:8003\//, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: r.request().method() === 'GET' ? '[]' : '{}' }));
    await p.goto('http://localhost:8801/dev/screen.html?screen=staff&team=astonmartin&tab=market&nogl=1', { waitUntil: 'load' });
    await p.waitForFunction(() => window.__ready, null, { timeout: 30000 }); await p.waitForTimeout(1200);
    console.log(JSON.stringify(await p.evaluate(() => { const h = document.querySelector('h1.page-title'); const out = []; const rg = document.createRange(); rg.selectNodeContents(h); const tr = rg.getBoundingClientRect(); out.push(['text', Math.round(tr.top), Math.round(tr.bottom)]); let e = h; while (e && e !== document.body) { const r = e.getBoundingClientRect(), cs = getComputedStyle(e); out.push([e.tagName + '.' + e.className, Math.round(r.top), Math.round(r.bottom), cs.overflow, cs.lineHeight, cs.fontSize]); e = e.parentElement; } return out; })));
  } finally { await b.close(); }
})();
