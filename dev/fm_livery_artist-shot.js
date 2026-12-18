// Screenshot helper for the fm_livery_artist viewer. Always run through a lock:
//   flock -w 900 /tmp/fm-gl-B.lock timeout 240 node dev/fm_livery_artist-shot.js [W H] out.png "query" [out2.png "query2" ...]
// (atlas and kit modes do not render WebGL; use /tmp/fm-dom.lock for those)
// DSF=2 shoots at device pixel ratio 2 (a real phone). PAGE=fm_livery_artist-race.html shoots the race view page instead (query as for dev/fm_graphics_engineer-view.html plus lv=, add hud=0&still=1).
const { chromium } = require('playwright');
(async () => {
  const args = process.argv.slice(2), jobs = []; let W = 1280, H = 800;
  for (let i = 0; i < args.length;) {
    if (/^\d+$/.test(args[i]) && /^\d+$/.test(args[i + 1] || '')) { W = +args[i]; H = +args[i + 1]; i += 2; continue; }
    jobs.push({ out: args[i], query: args[i + 1], W, H }); i += 2;
  }
  const browser = await chromium.launch({ channel: 'chromium', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
  try {
    for (const j of jobs) {
      const page = await browser.newPage({ viewport: { width: j.W, height: j.H }, deviceScaleFactor: +(process.env.DSF || 1) });
      // the save server (port 8003) is answered here: nothing these pages do can reach the real one
      await page.route(/^https?:\/\/(localhost|127\.0\.0\.1):8003\//, r => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: r.request().method() === 'GET' ? '[]' : '{}' }));
      const logs = [];
      page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') logs.push(m.type() + ': ' + m.text()); });
      page.on('pageerror', e => logs.push('pageerror: ' + e.message));
      page.on('response', r => { if (r.status() >= 400) logs.push(r.status() + ' ' + r.url()); });
      const t0 = Date.now();
      await page.goto((process.env.FM_BASE || 'http://localhost:8801') + '/dev/' + (process.env.PAGE || 'fm_livery_artist-viewer.html') + '?' + j.query);
      try { await page.waitForFunction('window.__ready === true', null, { timeout: 150000 }); } catch (e) { logs.push('timeout waiting for ready'); }
      const stats = await page.evaluate('JSON.stringify({ s: window.__stats, e: window.__errors })');
      await page.screenshot({ path: j.out, timeout: 90000 });
      console.log(j.out, (Date.now() - t0) + 'ms', stats, logs.filter(l => !/GPU stall|GL_CLOSE_PATH/.test(l)).slice(0, +(process.env.NLOG || 8)).join(' | '));
      await page.close();
    }
  } finally { await browser.close(); }
})();
