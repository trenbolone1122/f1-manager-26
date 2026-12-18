// HUD harness screenshots (fm_race_hud_builder). No WebGL. Run under the dom lock:
//   NODE_PATH=/home/user/node_modules flock -w 900 /tmp/fm-dom.lock timeout 240 node tests/fm_race_hud_builder-shots.js [scenario ...]
const { chromium } = require('playwright');
const path = require('path');
const BASE = 'http://localhost:8801/dev/fm_race_hud_builder-ui.html';
const OUT = path.join(__dirname, '..', 'dev', 'shots');
const VP = { desk: { width: 1280, height: 800 }, port: { width: 375, height: 812 }, land: { width: 812, height: 375 }, wide: { width: 1680, height: 1000 } };

// Each scenario: query, simulated seconds to run, optional steps, and a name.
const S = {
  grid:     { q: 'type=race&laps=14&weather=showers', t: 3.4 },
  race:     { q: 'type=race&laps=14&weather=dry', t: 260 },
  expanded: { q: 'type=race&laps=14&weather=dry', t: 260, only: ['desk'], act: async (p) => { await p.click('.rc-panel[data-tab="car1"] .rc-pn-fold'); await p.click('.rc-panel[data-tab="car2"] .rc-pn-fold'); } },
  rain:     { q: 'type=race&laps=14&weather=showers', t: 520 },
  box:      { q: 'type=race&laps=14&weather=showers', t: 300, act: async (p, v) => { if (v === 'port') await p.click('.rc-tabs [data-t="car1"]'); if (v === 'land') await p.click('.rc-panel[data-tab="car1"] .rc-pn-fold'); await p.click('.rc-panel[data-tab="car1"] .rc-box'); } },
  car2:     { q: 'type=race&laps=14&weather=dry', t: 200, only: ['port', 'land'], act: async (p, v) => { if (v === 'port') await p.click('.rc-tabs [data-t="car2"]'); else await p.click('.rc-panel[data-tab="car2"] .rc-pn-fold'); } },
  map:      { q: 'type=race&laps=14&weather=showers', t: 430, only: ['port'], act: async (p) => { await p.click('.rc-tabs [data-t="map"]'); } },
  strategy: { q: 'type=race&laps=20&weather=showers', t: 150, act: async (p) => { await p.evaluate(() => window.__fm.ui.openStrategy()); } },
  stratwx:  { q: 'type=race&laps=20&weather=showers', t: 150, act: async (p) => { await p.evaluate(() => window.__fm.ui.openStrategy()); await p.click('[data-opt="forecast"]'); } },
  menu:     { q: 'type=race&laps=14&weather=dry', t: 120, act: async (p) => { await p.click('.rc-menu'); } },
  quali:    { q: 'type=quali&weather=dry', t: 215, pre: 'out', act: async (p, v) => { if (v === 'port') await p.click('.rc-tabs [data-t="car1"]'); if (v === 'land') await p.click('.rc-panel[data-tab="car1"] .rc-pn-fold'); } },
  practice: { q: 'type=practice&weather=dry', t: 40, act: async (p, v) => { if (v === 'port') await p.click('.rc-tabs [data-t="car1"]'); if (v === 'land') await p.click('.rc-panel[data-tab="car1"] .rc-pn-fold'); await p.click('.rc-panel[data-tab="car1"] [data-kind="prog"] [data-v="tyreData"]'); } },
  pracrun:  { q: 'type=practice&weather=dry', t: 330, pre: 'prog', act: async (p, v) => { if (v === 'port') await p.click('.rc-tabs [data-t="car1"]'); if (v === 'land') await p.click('.rc-panel[data-tab="car1"] .rc-pn-fold'); } },
  pracres:  { q: 'type=practice&weather=dry', t: 900, pre: 'prog', act: async (p) => { await p.evaluate(() => window.__fm.ui.showResults && window.__fm.ui.showResults()); await p.waitForTimeout(300); } },
  qualitow: { q: 'type=quali&weather=dry', t: 215, pre: 'out', only: ['port'] },
  segcard:  { q: 'type=quali&weather=dry', t: 640, pre: 'out' },
  sc:       { q: 'type=race&laps=14&weather=dry', t: 740 },
  pause:    { q: 'type=race&laps=14&weather=dry', t: 150, act: async (p) => { await p.keyboard.press('Space'); } },
  retired:  { q: 'type=race&laps=14&weather=dry&retire=1', t: 260, act: async (p, v) => { const id = await p.evaluate(() => { const f = window.__fm; const c = f.race.snapshot().cars.find((x) => x.out && f.config.playerDrivers.includes(x.driverId)); return c ? f.config.playerDrivers.indexOf(c.driverId) + 1 : 1; }); if (v === 'port') await p.click(`.rc-tabs [data-t="car${id}"]`); if (v === 'land') await p.click(`.rc-panel[data-tab="car${id}"] .rc-pn-fold`); await p.evaluate(() => window.advanceTime(0)); } },
  settings: { q: 'type=race&laps=14&weather=dry', t: 100, act: async (p) => { await p.evaluate(() => window.__fm.ui.openMenu()); await p.click('[data-a="settings"]'); } },
  results:  { q: 'type=race&laps=5&weather=dry&speed=16', t: 700, act: async (p) => { await p.evaluate(() => window.__fm.ui.showResults && window.__fm.ui.showResults()); await p.waitForTimeout(300); } },
};

(async () => {
  const want = process.argv.slice(2).filter(a => !a.startsWith('--'));
  const vps = (process.argv.find(a => a.startsWith('--vp=')) || '--vp=desk,port,land').slice(5).split(',');
  const names = want.length ? want : Object.keys(S);
  const browser = await chromium.launch({ channel: 'chromium', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
  let bad = 0;
  try {
    for (const name of names) {
      const sc = S[name]; if (!sc) { console.log('unknown scenario', name); continue; }
      for (const v of vps) {
        if (sc.only && !sc.only.includes(v)) continue;
        const ctx = await browser.newContext({ viewport: VP[v], deviceScaleFactor: v === 'desk' || v === 'wide' ? 1 : 2, hasTouch: v === 'port' || v === 'land', isMobile: v === 'port' || v === 'land' });
        const page = await ctx.newPage(); await page.route(/:8003\//, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: r.request().method() === 'GET' ? '[]' : '{}' })); const errs = [];
        page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
        page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
        await page.goto(`${BASE}?manual=1&${sc.q}`, { waitUntil: 'load' });
        await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 }).catch(() => errs.push('never ready'));
        await page.evaluate(() => document.fonts && document.fonts.ready);
        if (sc.pre === 'out') await page.evaluate(() => { const f = window.__fm; window.advanceTime(20000); const mine = f.config.playerDrivers; for (const id of mine) f.api.command({ type: 'sendOut', driverId: id, compound: 'S', laps: 1 }); }).catch((e) => errs.push('pre ' + e.message));
        if (sc.pre === 'prog') await page.evaluate(() => { const f = window.__fm; window.advanceTime(10000); const mine = f.config.playerDrivers; f.api.command({ type: 'sendOut', driverId: mine[0], compound: 'M', programme: 'setup' }); f.api.command({ type: 'sendOut', driverId: mine[1], compound: 'H', programme: 'tyreData' }); }).catch((e) => errs.push('pre ' + e.message));
        await page.evaluate((t) => { const sp = window.__fm.speed; let left = t * 1000 / sp; while (left > 0) { const h = Math.min(2000, left); window.advanceTime(h); left -= h; } }, sc.t).catch((e) => errs.push('advance ' + e.message));
        await page.waitForTimeout(1500);
        await page.evaluate(() => window.advanceTime(0)).catch(() => {});
        if (sc.act) await sc.act(page, v).catch((e) => errs.push('act ' + e.message.split('\n')[0]));
        await page.waitForTimeout(900);
        await page.evaluate(() => window.advanceTime(0)).catch(() => {});
        const file = path.join(OUT, `fm_race_hud_builder-${name}-${v}.png`);
        await page.screenshot({ path: file });
        const info = await page.evaluate(() => { const r = document.querySelector('.rc-root'); return r ? { layout: r.dataset.layout, phase: r.dataset.phase, flag: r.dataset.flag, sw: document.documentElement.scrollWidth, w: innerWidth } : null; });
        console.log(`${name}/${v}`, JSON.stringify(info), errs.length ? 'ERRORS: ' + errs.join(' | ').slice(0, 600) : 'ok');
        if (errs.length) bad++;
        await ctx.close();
      }
    }
  } finally { await browser.close(); }
  process.exit(bad ? 1 : 0);
})();
