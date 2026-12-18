// Stage framing test (Update 3). Owner: fm_graphics_engineer.
//   flock -w 900 /tmp/fm-gl-B.lock timeout 280 node tests/fm_graphics_engineer-stage.mjs [circuit] [scenes]
//   scenes: garage,board,pitstop,top,chase (default the first four; two per run fit inside the timeout under software GL)
//   board is the garage with a full partner board above the team board (update 11): that has to be in the picture too
// The garage, pit stop and chase cameras have to keep their subject inside the rectangle the HUD leaves free
// (view.setSafeArea), at every viewport. For each scene the dev page is loaded once at low quality; the viewport and
// the free rectangle are then changed in place and the picture position of the car (and of the team board on the
// garage wall) is read back from the camera. Nothing is drawn, so the run is quick under software GL.
import { createRequire } from 'node:module';
const require = createRequire('/home/user/node_modules/');
const { chromium } = require('playwright');
const circuit = process.argv[2] || 'monza', scenes = (process.argv[3] || 'garage,pitstop,top,chase').split(',');
const base = process.env.BASE || 'http://localhost:8801';
const SIZES = [[375, 812], [667, 375], [869, 554], [932, 430], [768, 1024], [1024, 768], [1280, 800], [1920, 1080], [320, 568]];
// rectangles a HUD leaves at that shape of screen, as fractions [x, y, w, h]; null is the whole picture
const rectsFor = (w, h) => h > w
  ? [null, [0, 0.08, 1, 0.42], [0, 0.12, 1, 0.34]]
  : h < 520 ? [null, [0.3, 0.03, 0.42, 0.6], [0.28, 0.14, 0.44, 0.82]]
    : [null, [0.385, 0.02, 0.54, 0.6], [0.27, 0.03, 0.45, 0.56], [0.3, 0.2, 0.4, 0.42]];
const QUERY = {
  garage: 'scene=garage&cam=pit&focus=hamilton',
  board: 'scene=garage&cam=pit&focus=hamilton&team=ferrari&board=8:52',
  pitstop: 'scene=pitstop&cam=pit&focus=hamilton&pt=1.4&top=0',
  top: 'scene=pitstop&cam=pit&focus=hamilton&pt=1.4&top=1',
  chase: 'scene=race&cam=chase&focus=hamilton&s=900',
};
let fail = 0, n = 0;
const check = (ok, msg) => { n++; if (!ok) { fail++; console.log('  FAIL ' + msg); } };
const browser = await chromium.launch({ channel: 'chromium', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
try {
  for (const scene of scenes) {
    const page = await browser.newPage({ viewport: { width: 640, height: 400 } });
    // never write to the real save server from a test page
    await page.route(/:8003\//, r => r.fulfill({ status: 200, contentType: 'application/json', body: r.request().method() === 'GET' ? '[]' : '{}' }));
    const logs = [];
    page.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !/GPU stall|GL Driver Message|Failed to load resource/.test(m.text())) logs.push(m.type() + ': ' + m.text()); });
    page.on('pageerror', e => logs.push('pageerror: ' + e.message));
    await page.goto(`${base}/dev/fm_graphics_engineer-view.html?hud=0&still=1&survey=0&c=${circuit}&q=low&${QUERY[scene]}`);
    await page.waitForFunction('window.__ready === true || (window.__errors && window.__errors.length > 0)', null, { timeout: 170000 });
    await page.evaluate(() => { window.__skipRender = true; });
    for (const [w, h] of SIZES) {
      await page.setViewportSize({ width: w, height: h });
      await page.waitForTimeout(120);
      for (const fr of rectsFor(w, h)) {
        const rect = fr ? { x: Math.round(fr[0] * w), y: Math.round(fr[1] * h), width: Math.round(fr[2] * w), height: Math.round(fr[3] * h) } : null;
        const out = await page.evaluate(rect => {
          const v = window.__view; v.resize(); v.setSafeArea(null); v.setSafeArea(rect);
          window.advanceTime(1500);            // the rectangle eases in, the lens settles
          return window.__frame();
        }, rect);
        const R = rect || { x: 0, y: 0, width: w, height: h }, tol = Math.max(3, 0.02 * Math.min(R.width, R.height));
        const inside = b => b && b[0] >= R.x - tol && b[1] >= R.y - tol && b[2] <= R.x + R.width + tol && b[3] <= R.y + R.height + tol;
        const tag = `${scene} ${w}x${h} rect ${rect ? [R.x, R.y, R.width, R.height].join(',') : 'full'}`;
        check(out.shot === (scene === 'chase' ? 'chase' : 'pit'), `${tag}: shot is ${out.shot}`);
        check(inside(out.car), `${tag}: car at ${out.car} leaves the free rectangle`);
        if (scene === 'garage' || scene === 'board') check(out.board && inside(out.board), `${tag}: team board at ${out.board} leaves the free rectangle`);
        if (scene === 'board') check(out.partners && out.partners[1] >= R.y - tol && out.partners[3] <= R.y + R.height + tol, `${tag}: partner board at ${out.partners} is cut off at the top`);
        // the car is not a dot either: at least a sixth of the rectangle's width or a quarter of its height
        const cw = out.car[2] - out.car[0], ch = out.car[3] - out.car[1];
        check(cw >= R.width / 6 || ch >= R.height / 4, `${tag}: car only ${cw}x${ch} px in ${R.width}x${R.height}`);
        check(out.safe && out.safe.fov <= 86.5, `${tag}: lens ${out.safe && out.safe.fov}`);
      }
    }
    check(logs.length === 0, scene + ' console: ' + logs.slice(0, 4).join(' | '));
    console.log(scene, 'done');
    await page.close();
  }
} finally { await browser.close().catch(() => {}); }
console.log(fail ? `${fail} of ${n} checks FAILED` : `all ${n} checks passed`);
process.exit(fail ? 1 : 0);
