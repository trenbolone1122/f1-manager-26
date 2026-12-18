// Screenshot helper for the race view dev page. Always through the shared lock:
//   NODE_PATH=/home/user/node_modules flock -w 900 /tmp/fm-gl-B.lock timeout 240 node dev/fm_graphics_engineer-shot.js out.png "c=monza&q=med&cam=tv" [w h] [more "name.png" "query" ...]
// Env: BASE=http://localhost:8801 (default). Prints view.stats() and any console errors per shot.
const { chromium } = require('playwright');
(async () => {
  const args = process.argv.slice(2), base = process.env.BASE || 'http://localhost:8801';
  const jobs = [];
  let W = 1280, H = 800;
  for (let i = 0; i < args.length;) {
    if (/^\d+$/.test(args[i]) && /^\d+$/.test(args[i + 1] || '')) { W = +args[i]; H = +args[i + 1]; i += 2; continue; }
    jobs.push({ out: args[i], query: args[i + 1], W, H }); i += 2;
  }
  const launch = () => chromium.launch({ channel: 'chromium', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
  for (const j of jobs) {
    let browser = null;
    try {
      browser = await launch();
      const page = await browser.newPage({ viewport: { width: j.W, height: j.H } });
      // never write to the real save server from a test page
      await page.route(/:8003\//, r => r.fulfill({ status: 200, contentType: 'application/json', body: r.request().method() === 'GET' ? '[]' : '{}' }));
      const logs = [];
      page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') logs.push(m.type() + ': ' + m.text()); });
      page.on('pageerror', e => logs.push('pageerror: ' + e.message));
      page.on('response', r => { if (r.status() >= 400) logs.push('HTTP ' + r.status() + ' ' + r.url()); });
      const t0 = Date.now();
      await page.goto(base + '/dev/fm_graphics_engineer-view.html?hud=0&still=1&' + j.query);
      try { await page.waitForFunction('window.__ready === true || (window.__errors && window.__errors.length > 0)', null, { timeout: 170000 }); } catch (e) { logs.push('timeout waiting for ready'); }
      const stats = await page.evaluate(() => { const s = window.__stats || {}; return JSON.stringify({ calls: s.calls, tris: s.triangles, q: s.quality, pr: s.pixelRatio, lods: s.lods, shot: s.shot && (s.shot.label + ':' + s.shot.subject), cams: s.trackCams, sv: s.survey && [s.survey.tests, s.survey.moved, s.survey.dead, 'g' + s.survey.grid, 'f' + s.survey.finish, s.survey.error || ''].join(','), post: s.post && s.post.tier, track: s.track, e: window.__errors }); });
      console.log(j.out, (Date.now() - t0) + 'ms', stats, logs.filter(l => !/GPU stall|GL Driver Message/.test(l)).slice(0, 8).join(' | '));
      await page.screenshot({ path: j.out, timeout: 90000 });
    } catch (e) { console.log('  ' + j.out + ' failed:', String(e.message).split('\n')[0]); }
    finally { if (browser) await browser.close().catch(() => {}); }
  }
})();
