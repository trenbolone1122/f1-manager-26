// The race view inside the real session (fm_race_engineer's harness page), for camera checks.
//   NODE_PATH=/home/user/node_modules flock -w 900 /tmp/fm-gl-B.lock timeout 240 node dev/fm_graphics_engineer-session.js <name> "<query>" <WxH> <ms,ms,...>
const { chromium } = require('playwright');
const path = require('path');
(async () => {
  const [, , name = 'live', query = 'type=race&laps=8&q=low', size = '1280x800', steps = '2000'] = process.argv;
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
    const t0 = Date.now();
    await page.waitForFunction(() => (window.__fm && window.__fm.ready) || window.__sessionError, null, { timeout: 150000 });
    console.log('ready in', Date.now() - t0, 'ms');
    let i = 0;
    for (const spec of steps.split(',')) {
      // a step: ms[:camera[:driverId|player]]
      const [msS, cam, foc] = spec.split(':'), ms = Number(msS);
      if (cam) await page.evaluate(([cam, foc]) => { const v = window.__fm.view; v.setCamera(cam); if (foc) { const id = foc === 'player' ? (window.__fm.playerDrivers || (window.__fm.config && window.__fm.config.playerDrivers) || [])[0] : foc; if (id) v.setFocus(id); } }, [cam, foc || '']);
      await page.evaluate(ms => { window.__skipRender = true; let left = ms; while (left > 0) { const s = Math.min(5000, left); window.advanceTime(s); left -= s; } window.__skipRender = false; window.advanceTime(50); }, ms);
      await page.waitForTimeout(500);
      // CLEAR=1: hand the HUD's own clear rectangle to the view (what the session does once it passes ui.clearRect() through);
      // OUTLINE=1 also draws it
      if (process.env.CLEAR === '1') {
        const r = await page.evaluate((outline) => {
          const fm = window.__fm, r = fm.ui && fm.ui.clearRect ? fm.ui.clearRect() : null;
          fm.view.director.resized(); fm.view.setSafeArea(r); window.advanceTime(34);
          const old = document.getElementById('ge-outline'); if (old) old.remove();
          if (outline && r) { const st = document.querySelector('.rc-stage'), m = document.createElement('div'); m.id = 'ge-outline'; m.style.cssText = `position:absolute;left:${r.x}px;top:${r.y}px;width:${r.width}px;height:${r.height}px;outline:1px dashed #fff;pointer-events:none;z-index:99`; st.appendChild(m); }
          return { rect: r, layout: fm.ui && fm.ui.layout, safe: fm.view.safeArea };
        }, process.env.OUTLINE === '1');
        console.log('clear', JSON.stringify(r));
        await page.waitForTimeout(300);
      }
      const f = path.join(__dirname, 'shots', `fm_graphics_engineer-${process.env.PRE || 's'}-${name}-${++i}.png`);
      await page.screenshot({ path: f, timeout: 90000 });
      console.log('shot', f, await page.evaluate(() => { const v = window.__fm && window.__fm.view; if (!v || !v.stats) return 'no view'; const s = v.stats(); const ui = window.__fm.ui; return JSON.stringify({ rect: ui && ui.clearRect ? ui.clearRect() : null, safe: v.safeArea, shot: s.shot && s.shot.label, subj: s.shot && s.shot.subject, calls: s.calls, tris: s.triangles, q: s.quality }); }));
    }
    console.log('errors', JSON.stringify(errors.slice(0, 8)));
  } finally { await browser.close().catch(() => {}); }
})().catch(e => { console.error(e); process.exit(1); });
