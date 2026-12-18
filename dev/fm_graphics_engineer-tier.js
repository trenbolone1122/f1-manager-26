// Tier watchdog check: a phone that reports a capable GPU starts at 'med'; on software GL it cannot hold the frame
// rate, so the view must step the resolution and then the tier down without an error.
//   NODE_PATH=/home/user/node_modules flock -w 900 /tmp/fm-gl-B.lock timeout 240 node dev/fm_graphics_engineer-tier.js [gpu name]
const { chromium } = require('playwright');
(async () => {
  const gpu = process.argv[2] || 'Apple GPU';
  const browser = await chromium.launch({ channel: 'chromium', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
  try {
    const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    // never write to the real save server from a test page
    await page.route(/:8003\//, r => r.fulfill({ status: 200, contentType: 'application/json', body: r.request().method() === 'GET' ? '[]' : '{}' }));
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(name => {
      for (const C of [window.WebGL2RenderingContext, window.WebGLRenderingContext]) {
        if (!C) continue; const get = C.prototype.getParameter;
        C.prototype.getParameter = function (p) { return p === 37446 ? name : get.call(this, p); };
      }
    }, gpu);
    await page.goto('http://localhost:8801/dev/fm_graphics_engineer-view.html?hud=0&c=silverstone&cam=tv&focus=hamilton&t=4&live=1&fixed=0');
    await page.waitForFunction('window.__ready === true || (window.__errors && window.__errors.length > 0)', null, { timeout: 170000 });
    const read = () => page.evaluate('(() => { const s = window.__view.stats(); return { q: s.quality, built: s.built, pr: s.pixelRatio, fps: s.fps, ms: s.frameMs, stepped: s.stepped, size: s.size, e: (window.__errors || []).length }; })()');
    const first = await read(); console.log('start', JSON.stringify(first));
    let last = first, t0 = Date.now(), n = 0;
    while (Date.now() - t0 < 150000) {
      await page.waitForTimeout(6000); last = await read(); console.log(Math.round((Date.now() - t0) / 1000) + 's', JSON.stringify(last));
      if (last.q === 'low' && ++n >= 2) break;
    }
    await page.screenshot({ path: 'dev/shots/fm_graphics_engineer-x-tier.png', timeout: 90000 });
    const ok = first.q === 'med' && last.q === 'low' && !errors.length && !last.e;
    console.log(ok ? 'tier check passed' : 'TIER CHECK FAILED', JSON.stringify(errors));
  } finally { await browser.close().catch(() => {}); }
})();
