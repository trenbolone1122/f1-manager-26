// Dev only (fm_graphics_engineer): one small picture from every trackside camera of a circuit, the focus car put in its stretch.
//   NODE_PATH=/home/user/node_modules flock -w 900 /tmp/fm-gl-B.lock timeout 240 node dev/fm_graphics_engineer-tour.js circuit "extra query" [fracs] [from] [to]
// Pictures go to /tmp/fm_ge_tour_<circuit>_<cam>_<k>.png ; one line per picture with the shot label.
const { chromium } = require('playwright');
(async () => {
  const [id, extra = '', fr = '0.25,0.7', from = '0', to = '99'] = process.argv.slice(2);
  const fracs = fr.split(',').map(Number);
  const W = +(process.env.W || 560), H = +(process.env.H || 350);
  const browser = await chromium.launch({ channel: 'chromium', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  try {
    const page = await browser.newPage({ viewport: { width: W, height: H } });
    // never write to the real save server from a test page
    await page.route(/:8003\//, r => r.fulfill({ status: 200, contentType: 'application/json', body: r.request().method() === 'GET' ? '[]' : '{}' }));
    const errs = [];
    page.on('pageerror', e => errs.push(e.message));
    await page.goto('http://localhost:8801/dev/fm_graphics_engineer-view.html?hud=0&still=1&' + (/(^|&)q=/.test(extra) ? '' : 'q=low&') + 'cam=tv&focus=sainz&nopit=1&c=' + id + '&' + extra);
    await page.waitForFunction('window.__ready === true || (window.__errors && window.__errors.length > 0)', null, { timeout: 100000 });
    const cams = await page.evaluate(() => window.__view.director.cams.map(c => ({ id: c.id, s0: c.s0, len: c.len, hgt: c.hgt, side: c.side, moved: c.moved || 0, dead: !!c.dead, frac: +(c.frac || 0).toFixed(2) })));
    const sv = await page.evaluate(() => JSON.stringify(window.__view.director.surveyState));
    console.log(id, 'cams', cams.length, sv);
    for (const c of cams) {
      if (c.id < +from || c.id > +to) continue;
      for (let k = 0; k < fracs.length; k++) {
        const r = await page.evaluate(([s, fid]) => {
          const v = window.__view, car = window.__snap.cars.find(x => x.driverId === fid), L = v.path.length;
          const ws = ((s % L) + L) % L;
          car.s = ws; car.dist = ws; car.lap = 1;
          window.__skipRender = true; window.advanceTime(50); v.director.cutNow(); window.__skipRender = false;
          window.advanceTime(700);
          const sh = v.shot || {};
          return (sh.label || '') + ' ' + (sh.kind || '') + ' fov ' + (v.camera3 ? v.camera3.fov.toFixed(1) : '');
        }, [c.s0 + c.len * fracs[k], 'sainz']);
        const file = '/tmp/fm_ge_tour_' + id + '_' + String(c.id).padStart(2, '0') + '_' + k + '.png';
        await page.screenshot({ path: file, timeout: 60000 });
        console.log(c.id, k, JSON.stringify(c), r);
      }
    }
    if (errs.length) console.log('errors', errs.join('|'));
  } finally { await browser.close().catch(() => {}); }
})();
