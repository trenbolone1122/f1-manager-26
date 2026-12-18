// fm_people_dept screenshot helper.
// usage: NODE_PATH=/home/user/node_modules flock -w 900 /tmp/fm-dom.lock timeout 240 node dev/fm_people_dept-shot.cjs "<query>" <name> [w] [h] [step ...]
// steps: text:<button or tab label prefix>  exact:<whole label>  click:<css>  scroll:<px of .main>  wait:<ms>  eval:<js>  shot:<suffix>  fill:<css>=<value>  range:<css>=<value>
const { chromium } = require('playwright');
(async () => {
  const [query, name, w = '1280', hh = '800', ...steps] = process.argv.slice(2);
  const out = (s) => `dev/shots/fm_people_dept-${name}${s ? '-' + s : ''}.png`;
  const browser = await chromium.launch({ channel: 'chromium', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
  try {
    const small = +w < 500;
    const page = await browser.newPage({ viewport: { width: +w, height: +hh }, deviceScaleFactor: small ? 2 : 1, isMobile: small, hasTouch: small });
    await page.route(/:8003\//, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: r.request().method() === 'GET' ? '[]' : '{}' }));
    const errs = [];
    page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
    await page.goto(`http://localhost:8801/dev/screen.html?${query}&nogl=1`, { waitUntil: 'load', timeout: 60000 });
    await page.waitForFunction(() => window.__ready === true, null, { timeout: 60000 }).catch(() => errs.push('never ready'));
    await page.waitForTimeout(600);
    let shots = 0;
    for (const s of steps) {
      const i = s.indexOf(':'), k = s.slice(0, i), v = s.slice(i + 1);
      try {
        if (k === 'text') { const loc = page.locator(`button:visible, [role=tab]:visible, a:visible`).filter({ hasText: new RegExp('^\\s*' + v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) }).first(); await loc.click({ timeout: 8000 }); }
        else if (k === 'exact') { const loc = page.locator(`button:visible, [role=tab]:visible, a:visible`).filter({ hasText: new RegExp('^\\s*' + v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*$') }).first(); await loc.click({ timeout: 8000 }); }
        else if (k === 'click') await page.locator(v).first().click({ timeout: 8000 });
        else if (k === 'scroll') await page.evaluate((y) => { const m = document.querySelector('.main') || document.scrollingElement; m.scrollTop = y; window.scrollTo(0, y); }, +v);
        else if (k === 'wait') await page.waitForTimeout(+v);
        else if (k === 'eval') console.log('eval', JSON.stringify(await page.evaluate(v)));
        else if (k === 'fill') { const j = v.lastIndexOf("="); await page.locator(v.slice(0, j)).first().fill(v.slice(j + 1)); }
        else if (k === 'range') { const j = v.lastIndexOf("="); await page.locator(v.slice(0, j)).first().evaluate((el, val) => { el.value = val; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }, v.slice(j + 1)); }
        else if (k === 'shot') { await page.waitForTimeout(250); await page.screenshot({ path: out(v), timeout: 90000 }); shots++; }
        await page.waitForTimeout(200);
      } catch (e) { console.log('STEP FAILED', s, String(e.message).split('\n')[0]); }
    }
    if (!shots) { await page.waitForTimeout(250); await page.screenshot({ path: out(''), timeout: 90000 }); }
    const info = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, mainSW: (document.querySelector('.main') || {}).scrollWidth, mainCW: (document.querySelector('.main') || {}).clientWidth, mainSH: (document.querySelector('.main') || {}).scrollHeight,
      toasts: [...document.querySelectorAll('.toast')].map((t) => t.textContent) }));
    console.log(JSON.stringify(info));
    for (const e of errs.filter((e) => !/404|Failed to load resource/.test(e)).slice(0, 12)) console.log('ERR', e.slice(0, 400));
  } finally { await browser.close(); }
})();
