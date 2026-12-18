// Dev only (fm_graphics_engineer): a real qualifying session, the player's cars sent out, a picture every few seconds on one camera.
//   NODE_PATH=/home/user/node_modules flock -w 900 /tmp/fm-gl-B.lock timeout 240 node dev/fm_graphics_engineer-qrun.js <name> "<query>" <WxH> <camera> <shots> <ms between>
const { chromium } = require('playwright');
const path = require('path');
(async () => {
  const [, , name = 'qrun', query = 'type=quali&q=low&circuit=albert-park&team=williams', size = '640x400', cam = 'tv', nS = '12', gapS = '4000'] = process.argv;
  const [w, h] = size.split('x').map(Number);
  const browser = await chromium.launch({ channel: 'chromium', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
  try {
    const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1, hasTouch: w < 500, isMobile: w < 500 });
    // never write to the real save server from a test page
    await page.route(/:8003\//, r => r.fulfill({ status: 200, contentType: 'application/json', body: r.request().method() === 'GET' ? '[]' : '{}' }));
    const errors = [];
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)); });
    page.on('pageerror', e => errors.push('PAGE ' + String(e.stack || e).slice(0, 600)));
    await page.goto(`http://localhost:8801/dev/fm_race_engineer-session.html?${query}`, { waitUntil: 'load' });
    await page.waitForFunction(() => (window.__fm && window.__fm.ready) || window.__sessionError, null, { timeout: 150000 });
    const id = await page.evaluate(cam => { const fm = window.__fm, ds = fm.config.playerDrivers; const r = ds.map(d => fm.race.command({ type: 'sendOut', driverId: d })); fm.view.setCamera(cam); fm.view.setFocus(ds[0]); return ds[0] + ' ' + r.join(','); }, cam);
    console.log('sent', id);
    for (let i = 1; i <= +nS; i++) {
      await page.evaluate(ms => { window.__skipRender = true; let left = ms; while (left > 0) { const s = Math.min(1000, left); window.advanceTime(s); left -= s; } window.__skipRender = false; window.advanceTime(34); }, +gapS);
      await page.waitForTimeout(250);
      const f = path.join(__dirname, 'shots', `fm_graphics_engineer-x-${name}-${String(i).padStart(2, '0')}.png`);
      await page.screenshot({ path: f, timeout: 90000 });
      console.log('shot', i, await page.evaluate(() => { const fm = window.__fm, s = fm.view.stats(), c = fm.race.snapshot().cars.find(x => x.driverId === fm.view.focusId) || {}; return JSON.stringify({ shot: s.shot && s.shot.label, subj: s.shot && s.shot.subject, s: Math.round(c.s || 0), inPit: !!c.inPit, ph: c.pitPhase || '', gar: c.gar, q: c.q && c.q.state }); }));
    }
    console.log('errors', JSON.stringify(errors.slice(0, 8)));
  } finally { await browser.close().catch(() => {}); }
})().catch(e => { console.error(e); process.exit(1); });
