// Showroom frame time, before and after update 5 (owner: fm_livery_artist). Run inside a GL lock:
//   NODE_PATH=/home/user/node_modules flock -w 900 /tmp/fm-gl-A.lock timeout 235 node dev/fm_livery_artist-perf.js [dirWithOldFiles]
// Loads the viewer three times (old files routed in from the given folder as <name>.pre-u5.js, new files with the new
// positions empty, new files with them filled), draws 14 frames each with a readPixels after every frame so the software
// rasteriser has really finished, and prints the median frame time, draw calls and triangles.
const { chromium } = require('playwright');
const fs = require('fs');
const OLD = process.argv[2] || '';
const MINE = ['livery-slots', 'livery', 'car', 'helmet', 'showroom', 'kit2d'];
const FILL = 'noseTip:ibm,noseUpper:unicredit,helmetChinSide:ibm,helmetLowerSide:zscaler';
(async () => {
  const browser = await chromium.launch({ channel: 'chromium', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  try {
    for (const [name, old, swap] of [['before update 5', true, 'nose:perplexity'], ['after, new positions empty', false, 'nose:perplexity'], ['after, new positions filled', false, 'nose:perplexity,' + FILL]]) {
      if (old && !OLD) continue;
      for (const view of (process.env.VIEWS || 'car,helmet').split(',')) {
        const page = await browser.newPage({ viewport: { width: 869, height: 554 } });
        await page.route(/^https?:\/\/(localhost|127\.0\.0\.1):8003\//, r => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: r.request().method() === 'GET' ? '[]' : '{}' }));
        if (old) for (const f of MINE) await page.route(new RegExp('/js/' + f + '\\.js(\\?.*)?$'), r => r.fulfill({ status: 200, contentType: 'text/javascript', body: fs.readFileSync(OLD + '/' + f + '.pre-u5.js', 'utf8') }));
        const t0 = Date.now();
        await page.goto('http://localhost:8801/dev/fm_livery_artist-viewer.html?mode=showroom&team=astonmartin&driver=alonso&q=' + (process.env.Q || 'high') + '&view=' + view + '&swap=' + swap);
        await page.waitForFunction('window.__ready === true', null, { timeout: 150000 });
        const load = Date.now() - t0;
        const r = await page.evaluate(() => {
          const s = window.__showroom, cv = document.querySelector('canvas'), gl = cv.getContext('webgl2') || cv.getContext('webgl'), px = new Uint8Array(4), ms = [];
          for (let i = 0; i < 14; i++) { const t = performance.now(); s.renderOnce(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); ms.push(performance.now() - t); }
          ms.sort((a, b) => a - b);
          return { median: ms[7], best: ms[0], st: s.stats(), w: cv.width, h: cv.height, errors: window.__errors };
        });
        console.log(`${name} | ${view} | load ${load} ms | frame median ${r.median.toFixed(1)} ms, best ${r.best.toFixed(1)} ms | calls ${r.st.calls}, triangles ${r.st.triangles} | canvas ${r.w}x${r.h}` + (r.errors && r.errors.length ? ' | errors ' + r.errors.join('; ') : ''));
        await page.close();
      }
    }
  } finally { await browser.close(); }
})();
