// Dev only (fm_graphics_engineer): a real race session, one of the player's cars called in, pictures of the stop on a given camera.
//   NODE_PATH=/home/user/node_modules flock -w 900 /tmp/fm-gl-B.lock timeout 240 node dev/fm_graphics_engineer-pitrun.js <name> "<query>" <WxH> <camera> [driverId]
const { chromium } = require('playwright');
const path = require('path');
(async () => {
  const [, , name = 'pitrun', query = 'type=race&laps=8&q=high&circuit=red-bull-ring&weather=rain', size = '1280x800', cam = 'heli', drv = ''] = process.argv;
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
    const id = await page.evaluate(([cam, drv]) => { const fm = window.__fm, d = drv || fm.config.playerDrivers[0]; fm.view.setCamera(cam); fm.view.setFocus(d); return d; }, [cam, drv]);
    const state = () => page.evaluate(id => { const c = window.__fm.race.snapshot().cars.find(x => x.driverId === id); return { inPit: !!c.inPit, ph: c.pitPhase || '', lap: c.lap, phase: window.__fm.race.snapshot().phase }; }, id);
    const adv = ms => page.evaluate(ms => { window.__skipRender = true; let left = ms; while (left > 0) { const s = Math.min(1000, left); window.advanceTime(s); left -= s; } window.__skipRender = false; window.advanceTime(34); }, ms);
    const until = async (fn, step, max) => { let t = 0, s = await state(); while (!fn(s) && t < max) { await adv(step); t += step; s = await state(); } return [s, t]; };
    let i = 0;
    // CLEAR=1: the view gets the HUD's own clear rectangle (as the session does once it passes ui.clearRect() through)
    const clear = () => process.env.CLEAR === '1' ? page.evaluate(() => { const fm = window.__fm, r = fm.ui && fm.ui.clearRect ? fm.ui.clearRect() : null; fm.view.director.resized(); fm.view.setSafeArea(r); window.advanceTime(34); return JSON.stringify({ rect: r, layout: fm.ui && fm.ui.layout }); }).then(r => console.log('clear', r)) : null;
    const shot = async label => { await page.waitForTimeout(300); await clear(); const f = path.join(__dirname, 'shots', `fm_graphics_engineer-${process.env.PRE || 's'}-${name}-${++i}-${label}.png`); await page.screenshot({ path: f, timeout: 90000 }); console.log('shot', f, JSON.stringify(await state()), await page.evaluate(() => { const s = window.__fm.view.stats(); return JSON.stringify({ shot: s.shot && s.shot.label, subj: s.shot && s.shot.subject }); })); };
    await until(s => s.phase === 'racing' || s.phase === 'green', 1000, 30000);
    await adv(6000);
    console.log('box', await page.evaluate(id => window.__fm.race.command({ type: 'box', driverId: id, when: 'now' }), id));
    console.log('in', JSON.stringify(await until(s => s.inPit, 1000, 150000)));
    await adv(2500); await shot('in');
    console.log('stop', JSON.stringify(await until(s => s.ph === 'stop', 250, 40000)));
    await adv(900); await shot('stop');
    console.log('out', JSON.stringify(await until(s => s.ph === 'out', 250, 20000)));
    await adv(2500); await shot('out');
    console.log('track', JSON.stringify(await until(s => !s.inPit, 500, 40000)));
    await adv(3000); await shot('track');
    console.log('errors', JSON.stringify(errors.slice(0, 8)));
  } finally { await browser.close().catch(() => {}); }
})().catch(e => { console.error(e); process.exit(1); });
