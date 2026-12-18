// Screenshot helper for dev/fm_livery_artist-sheet.html (no WebGL). Run through the dom lock:
//   flock -w 600 /tmp/fm-dom.lock timeout 200 node dev/fm_livery_artist-sheetshot.js W H out.png "query" [out2.png "query2"]
const { chromium } = require('playwright');
(async () => {
  const a = process.argv.slice(2), W = +a[0], H = +a[1];
  const browser = await chromium.launch({ channel: 'chromium' });
  try {
    for (let i = 2; i < a.length; i += 2) {
      const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: W < 500 ? 2 : 1 });
      // the save server (port 8003) is answered here: nothing these pages do can reach the real one
      await page.route(/^https?:\/\/(localhost|127\.0\.0\.1):8003\//, r => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: r.request().method() === 'GET' ? '[]' : '{}' }));
      const logs = []; page.on('pageerror', e => logs.push('pageerror: ' + e.message)); page.on('console', m => { if (m.type() === 'warning' || m.type() === 'error') logs.push(m.text()); });
      await page.goto('http://localhost:8801/dev/fm_livery_artist-sheet.html?' + a[i + 1]);
      try { await page.waitForFunction('window.__ready === true', null, { timeout: 60000 }); } catch (e) { logs.push('timeout'); }
      await page.screenshot({ path: a[i], fullPage: true, timeout: 90000 });
      console.log(a[i], await page.evaluate('JSON.stringify(window.__errors)'), logs.filter(l => !/favicon|404/.test(l)).slice(0, 6).join(' | '));
      await page.close();
    }
  } finally { await browser.close(); }
})();
