// Aramco wordmark check in the game screens at the user's window size. Owner: fm_asset_curator.
// Run (no WebGL):  NODE_PATH=/home/user/node_modules flock -w 900 /tmp/fm-dom.lock timeout 240 node dev/fm_asset_curator-aramco-shot.js dom
// Run (WebGL):     NODE_PATH=/home/user/node_modules flock -w 900 /tmp/fm-gl-B.lock timeout 240 node dev/fm_asset_curator-aramco-shot.js gl
const { chromium } = require('playwright');
(async () => {
  const gl = process.argv[2] === 'gl', fixture = process.argv[3] || 'user-released-save';
  const browser = await chromium.launch({ channel: 'chromium', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  try {
    const page = await browser.newPage({ viewport: { width: 869, height: 554 } });
    // the save server (port 8003) holds the real career: every request to it is answered here and never leaves the page
    await page.route(/:8003\//, r => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: r.request().method() === 'GET' ? '[]' : '{}' }));
    const errs = []; page.on('pageerror', e => errs.push(e.message)); page.on('response', r => { if (r.status() >= 400) errs.push(r.status() + ' ' + r.url()); });
    const screens = gl ? ['livery'] : ['sponsors', 'livery', 'finance', 'hub'];
    for (const screen of screens) {
      await page.goto(`http://localhost:8801/dev/screen.html?screen=${screen}&fixture=${fixture}${gl ? '' : '&nogl=1'}`, { waitUntil: 'load', timeout: 60000 });
      await page.waitForFunction(() => window.__ready === true, null, { timeout: 150000 }).catch(() => errs.push('never ready: ' + screen));
      await page.waitForTimeout(gl ? 9000 : 900);
      const team = await page.evaluate(() => { const s = window.__state || {}; return s.teamId || (s.player && s.player.teamId) || (s.team && s.team.id) || '?'; });
      const imgs = await page.evaluate(() => [...document.querySelectorAll('img')].filter(i => /aramco/.test(i.getAttribute('src') || '')).map(i => { const b = i.getBoundingClientRect(); return { src: i.getAttribute('src').split('/').pop(), nw: i.naturalWidth, nh: i.naturalHeight, w: Math.round(b.width), h: Math.round(b.height) }; }));
      const tag = gl ? screen + '-3d' : screen;
      await page.screenshot({ path: `dev/shots/fm_asset_curator-aramco-${tag}.png`, timeout: 90000 });
      console.log(tag, 'team', team, 'aramco imgs', imgs.length, JSON.stringify(imgs.slice(0, 6)));
      if (screen === 'livery') {
        // the view switch under the picture: Car (3D when WebGL is on), Helmet, Driver, Team, Garage
        for (const name of gl ? ['Car', 'Side', 'Rear'] : ['Driver', 'Team', 'Garage', 'Helmet', 'Car']) {
          const btn = page.getByRole('button', { name: new RegExp('^' + name + '$', 'i') }).first();
          if (!(await btn.count())) { errs.push('no view button ' + name); continue; }
          await btn.click({ timeout: 8000 }).catch(e => errs.push('click ' + name + ': ' + e.message.split('\n')[0]));
          await page.waitForTimeout(gl ? (name === 'Car' ? 12000 : 6000) : 1500);
          await page.screenshot({ path: `dev/shots/fm_asset_curator-aramco-livery-${name.toLowerCase()}${gl ? '-3d' : ''}.png`, timeout: 90000 });
        }
      }
      if (!gl && imgs.length) {
        const first = page.locator('img[src*="/aramco"]').first();
        await first.scrollIntoViewIfNeeded({ timeout: 8000 }).catch(() => {});
        await page.waitForTimeout(400);
        await page.screenshot({ path: `dev/shots/fm_asset_curator-aramco-${tag}-chip.png`, timeout: 90000 });
      }
    }
    console.log('errors', JSON.stringify(errs.slice(0, 8)));
    await page.close();
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
