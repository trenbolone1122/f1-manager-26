// Camera survey report per circuit, with a small picture of the start shot.
//   NODE_PATH=/home/user/node_modules flock -w 900 /tmp/fm-gl-B.lock timeout 240 node dev/fm_graphics_engineer-survey.js "extra query" circuit ...
// Pictures go to /tmp/fm_ge_sv_<circuit>.png
const { chromium } = require('playwright');
(async () => {
  const [extra, ...ids] = process.argv.slice(2);
  const browser = await chromium.launch({ channel: 'chromium', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  try {
    for (const id of ids) {
      const page = await browser.newPage({ viewport: { width: 640, height: 400 } });
      // never write to the real save server from a test page
      await page.route(/:8003\//, r => r.fulfill({ status: 200, contentType: 'application/json', body: r.request().method() === 'GET' ? '[]' : '{}' }));
      const errs = [];
      page.on('pageerror', e => errs.push(e.message));
      const t0 = Date.now();
      try {
        await page.goto('http://localhost:8801/dev/fm_graphics_engineer-view.html?hud=0&still=1&q=low&c=' + id + '&' + extra);
        await page.waitForFunction('window.__ready === true || (window.__errors && window.__errors.length > 0)', null, { timeout: 100000 });
        const r = await page.evaluate(() => { const v = window.__view, s = v.director.surveyState; return { sv: [s.tests, 'moved ' + s.moved, 'dead ' + s.dead, 'grid ' + s.grid, 'fin ' + s.finish, s.error || ''].join(' '), cams: v.director.cams.length, low: v.director.cams.filter(c => c.frac < 0.7 || c.geoFrac - c.frac > 0.1).map(c => c.id + 1 + ':' + c.geoFrac.toFixed(2) + '>' + (c.firstFrac == null ? '?' : c.firstFrac.toFixed(2)) + '>' + c.frac.toFixed(2) + (c.dead ? 'X' : '')).join(' '), shot: v.shot && v.shot.label, e: window.__errors }; });
        console.log(id, (Date.now() - t0) + 'ms', JSON.stringify(r), errs.join('|'));
        await page.screenshot({ path: '/tmp/fm_ge_sv_' + id + '.png', timeout: 60000 });
      } catch (e) { console.log(id, 'failed', String(e.message).split('\n')[0], errs.join('|')); }
      await page.close().catch(() => {});
    }
  } finally { await browser.close().catch(() => {}); }
})();
