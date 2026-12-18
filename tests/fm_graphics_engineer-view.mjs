// Race view smoke test and performance numbers. Owner: fm_graphics_engineer.
//   flock -w 900 /tmp/fm-gl-B.lock timeout 240 node tests/fm_graphics_engineer-view.mjs [circuit] [tiers]
// Loads dev/fm_graphics_engineer-view.html per quality tier, checks the camera modes, focus, weather and sound hooks,
// and prints view.stats(). Software GL: the frame times are not meaningful, the draw calls and triangles are.
import { createRequire } from 'node:module';
const require = createRequire('/home/user/node_modules/');
const { chromium } = require('playwright');
const circuit = process.argv[2] || 'monza', tiers = (process.argv[3] || 'low,med,high').split(',');
const base = process.env.BASE || 'http://localhost:8801';
let fail = 0;
const check = (ok, msg) => { if (!ok) { fail++; console.log('  FAIL ' + msg); } };
const browser = await chromium.launch({ channel: 'chromium', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
try {
  for (const q of tiers) {
    const phone = q.endsWith('@phone'), tier = q.replace('@phone', '');
    const page = await browser.newPage({ viewport: phone ? { width: 375, height: 812 } : { width: 640, height: 400 } });
    // never write to the real save server from a test page
    await page.route(/:8003\//, r => r.fulfill({ status: 200, contentType: 'application/json', body: r.request().method() === 'GET' ? '[]' : '{}' }));
    const logs = [];
    page.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !/GPU stall|GL Driver Message|Failed to load resource/.test(m.text())) logs.push(m.type() + ': ' + m.text()); });
    page.on('pageerror', e => logs.push('pageerror: ' + e.message));
    await page.goto(`${base}/dev/fm_graphics_engineer-view.html?hud=0&still=1&c=${circuit}&q=${tier}&cam=auto&t=4&rain=${process.env.RAIN || 0}&wet=${process.env.RAIN || 0}&line=${process.env.RAIN || 0}`);
    await page.waitForFunction('window.__ready === true || (window.__errors && window.__errors.length > 0)', null, { timeout: 170000 });
    const out = await page.evaluate(async () => {
      const v = window.__view, r = { modes: {}, errors: window.__errors };
      window.__skipRender = true;
      for (const m of ['tv', 'chase', 'onboard', 'heli', 'pit', 'auto']) { v.setCamera(m); window.advanceTime(700); r.modes[m] = v.camera + ':' + (v.shot && v.shot.type); }
      v.setFocus('leclerc'); window.advanceTime(300); r.focus = v.focusId; r.locked = v.lockedId;
      v.setFocus(null); window.advanceTime(300); r.unlocked = v.lockedId;
      window.__skipRender = false; v.setCamera('tv'); window.advanceTime(400);
      const s = v.stats();
      r.stats = { calls: s.calls, tris: s.triangles, q: s.quality, pr: s.pixelRatio, size: s.size, lods: s.lods, geometries: s.geometries, textures: s.textures, trackCams: s.trackCams, post: s.post && s.post.tier, crew: s.crew, weather: s.weather, track: s.track };
      return r;
    });
    // sound: needs a gesture
    await page.mouse.click(20, 20);
    const snd = await page.evaluate(async () => {
      const a = (await import('../js/audio.js')).audio;
      const packReady = await Promise.race([a.preload('drive'), new Promise(r => setTimeout(() => r('timeout'), 40000))]);
      window.__skipRender = true; window.__view.setCamera('tv'); window.advanceTime(1500);
      let voices = 0;
      for (let i = 0; i < 40 && !voices; i++) { window.advanceTime(500); voices = a.debug().trafficVoices; }     // until a car passes the microphone
      window.__view.setCamera('onboard'); window.advanceTime(600);
      const onboardEngine = a.debug().engine;
      const d = a.debug ? a.debug() : null;
      if (d) { d.packReady = packReady; d.voices = voices; d.onboardEngine = onboardEngine; }
      return d && { state: d.state, packReady: d.packReady, voices: d.voices, onboardEngine: d.onboardEngine, env: d.env, buffers: d.buffers, volumes: d.volumes };
    }).catch(e => 'ERR ' + e.message);
    console.log(`${circuit} ${q}`, JSON.stringify(out.stats));
    console.log('  modes', JSON.stringify(out.modes), 'focus', out.focus, 'locked', out.locked, 'after unlock', out.unlocked, 'sound', JSON.stringify(snd));
    check(!out.errors || out.errors.length === 0, 'page errors: ' + JSON.stringify(out.errors));
    check(logs.length === 0, 'console: ' + logs.slice(0, 5).join(' | '));
    for (const m of ['tv', 'chase', 'onboard', 'heli', 'pit', 'auto']) check(out.modes[m] && out.modes[m].startsWith(m + ':'), 'camera mode ' + m + ' -> ' + out.modes[m]);
    check(out.focus === 'leclerc', 'setFocus -> ' + out.focus);
    check(snd && snd.state === 'running', 'sound did not start after a click: ' + JSON.stringify(snd));
    check(snd && snd.packReady === true, 'sound pack did not load: ' + JSON.stringify(snd));
    check(snd && snd.voices > 0, 'no car heard passing the trackside microphone');
    check(snd && snd.onboardEngine === true, 'no engine on the onboard camera');
    check(snd && snd.env === false, 'an ambience bed is running');
    check(out.stats.calls > 0 && out.stats.tris > 0, 'nothing drawn');
    await page.close();
  }
} finally { await browser.close().catch(() => {}); }
console.log(fail ? `${fail} check(s) failed` : 'all checks passed');
process.exit(fail ? 1 : 0);
