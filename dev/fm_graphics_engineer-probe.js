const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ channel: 'chromium', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
    // never write to the real save server from a test page
    await page.route(/:8003\//, r => r.fulfill({ status: 200, contentType: 'application/json', body: r.request().method() === 'GET' ? '[]' : '{}' }));
    page.on('pageerror', e => console.log('PAGE', e.message));
    await page.goto('http://localhost:8801/dev/fm_race_engineer-session.html?type=race&laps=8&q=low&speed=1&circuit=silverstone', { waitUntil: 'load' });
    await page.waitForFunction(() => (window.__fm && window.__fm.ready) || window.__sessionError, null, { timeout: 150000 });
    await page.evaluate((ms) => { window.__skipRender = true; let left = ms; while (left > 0) { const s = Math.min(5000, left); window.advanceTime(s); left -= s; } window.__skipRender = false; window.advanceTime(50); }, +(process.argv[2] || 13000));
    const r = await page.evaluate(async () => {
      const v = window.__fm.view, d = v.director, sh = d.shot, P = v.path, c3 = v.camera3d, st = v.stats(), lab = st.shot && st.shot.label, cam = (d.cams || []).find(c => 'Trackside ' + (c.id + 1) === lab) || {};
      const m = await import('../js/scenery/sight.js');
      const t = m.createSightTester(v.renderer, v.scene, v.track.group);
      const cars = v.cars.filter(c => !c.hidden).map(c => ({ id: c.id, s: Math.round(c.s), d: +(c.d || 0).toFixed(1), x: c.x, y: c.y, z: c.z }));
      const from = { x: c3.position.x, y: c3.position.y, z: c3.position.z };
      const tests = []; for (const c of cars) for (const h of [0.32, 0.9]) tests.push({ from, to: { x: c.x, y: c.y + h, z: c.z } });
      const out = Array.from(t.run(tests)).map(x => +x.toFixed(2));
      const a = {}; const cl = []; for (const c of cars) { P.at(c.s, a); cl.push({ from, to: { x: a.x, y: a.y + 0.32, z: a.z } }); }
      const out2 = Array.from(t.run(cl)).map(x => +x.toFixed(2));
      // what blocks: list the objects under the track group whose bounding box is near the midpoint
      t.dispose();
      
      const fid = st.shot && st.shot.subject, fc = v.cars.find(c => c.id === fid) || {}; const fo = P.wrap(fc.s - cam.s0) / cam.mStep;
      return { label: lab, subj: fid, subjS: fc.s, subjDist: Math.hypot(fc.x - from.x, fc.z - from.z), maskAt: fo, maskV: cam.mask && [cam.mask[Math.floor(fo)], cam.mask[Math.ceil(fo)]], cam: { id: cam.id, s: cam.s, hgt: cam.hgt, side: cam.side, y: cam.y, len: cam.len, frac: cam.frac, s0: cam.s0, mStep: cam.mStep, mask: Array.from(cam.mask || []).join('') }, camPos: from, fov: c3.fov,
        screen: (() => { const THREE_V = c3.position.constructor; const o = []; for (const c of cars) { const p = new THREE_V(c.x, c.y + 0.5, c.z).project(c3); if (Math.abs(p.x) < 1.3 && Math.abs(p.y) < 1.3 && p.z < 1) o.push(c.id + ':' + Math.round((p.x + 1) * 640) + ',' + Math.round((1 - p.y) * 400)); } return o.join(' '); })(), safe: v.safeArea || null, vis: v.cars.filter(c => c.car && c.car.group.visible).length,
        cars: cars.map((c, i) => `${c.id}:${c.s}/${c.d} y${c.y.toFixed(1)} w${out[i * 2]} b${out[i * 2 + 1]} c${out2[i]}`).join(' | ') };
    });
    console.log(JSON.stringify(r));
  } finally { await browser.close().catch(() => {}); }
})();
