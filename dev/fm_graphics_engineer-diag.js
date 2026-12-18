// Lighting diagnosis: NODE_PATH=/home/user/node_modules flock -w 900 /tmp/fm-gl-B.lock timeout 240 node dev/fm_graphics_engineer-diag.js "query" "label=js" ...
const { chromium } = require('playwright');
(async () => {
  const [query, ...steps] = process.argv.slice(2);
  const browser = await chromium.launch({ channel: 'chromium', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  try {
    const page = await browser.newPage({ viewport: { width: +(process.env.W || 640), height: +(process.env.H || 400) } });
    // never write to the real save server from a test page
    await page.route(/:8003\//, r => r.fulfill({ status: 200, contentType: 'application/json', body: r.request().method() === 'GET' ? '[]' : '{}' }));
    page.on('pageerror', e => console.log('pageerror', e.message));
    await page.goto('http://localhost:8801/dev/fm_graphics_engineer-view.html?hud=0&still=1&' + query);
    await page.waitForFunction('window.__ready === true || (window.__errors && window.__errors.length > 0)', null, { timeout: 170000 });
    let i = 0;
    const all = ['base=0'];
    for (const st of steps) { const m = /^(\d+)\*(.*)$/s.exec(st); if (m) for (let k = 0; k < +m[1]; k++) all.push(m[2]); else all.push(st); }
    for (const st of all) {
      const k = st.indexOf('='), label = st.slice(0, k), js = st.slice(k + 1);
      const r = await page.evaluate(js).catch(e => 'ERR ' + e.message);
      if (!process.env.NOSHOT) { await page.evaluate('window.advanceTime(0)'); await page.screenshot({ path: `/tmp/fm_ge_diag_${i}_${label}.png`, timeout: 90000 }); }
      console.log(i, label, typeof r === 'string' ? r : JSON.stringify(r)); i++;
    }
  } finally { await browser.close().catch(() => {}); }
})();
