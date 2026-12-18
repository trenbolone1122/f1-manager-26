// fm_people_dept: books a rookie into practice, plays the session in the browser (overhead view, ?nogl=1) and reports who drove.
// usage: NODE_PATH=/home/user/node_modules flock -w 900 /tmp/fm-dom.lock timeout 240 node dev/fm_people_dept-rookie.cjs [w] [h]
const { chromium } = require('playwright');
(async () => {
  const [w = '1280', hh = '800'] = process.argv.slice(2);
  const out = (s) => `dev/shots/fm_people_dept-rookie-${w}-${s}.png`;
  const browser = await chromium.launch({ channel: 'chromium', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
  try {
    const small = +w < 500;
    const page = await browser.newPage({ viewport: { width: +w, height: +hh }, deviceScaleFactor: small ? 2 : 1, isMobile: small, hasTouch: small });
    await page.route(/:8003\//, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: r.request().method() === 'GET' ? '[]' : '{}' }));
    const errs = [];
    page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
    await page.goto('http://localhost:8801/dev/screen.html?screen=academy&team=ferrari&fixture=weekend&nogl=1', { waitUntil: 'load', timeout: 60000 });
    await page.waitForFunction(() => window.__ready === true, null, { timeout: 60000 });
    await page.waitForTimeout(600);
    const btn = (re) => page.locator('button:visible, a:visible, [role=tab]:visible').filter({ hasText: re }).first();
    console.log('weekend', await page.evaluate(() => JSON.stringify({ round: window.__state.weekend && window.__state.weekend.round, sessions: window.__state.weekend && window.__state.weekend.sessions.map((s) => s.id + ':' + s.status), drivers: window.__state.teams.ferrari.drivers })));
    await btn(/^\s*Book first practice/).click({ timeout: 8000 });
    await page.waitForTimeout(400);
    await btn(/Hamilton's car\s*$/).click({ timeout: 8000 });
    await page.waitForTimeout(500);
    console.log('plan', await page.evaluate(() => JSON.stringify(window.__state.teams.ferrari.fp1Plan)));
    await page.screenshot({ path: out('1-booked'), timeout: 90000 });
    await page.evaluate(() => window.__shell.go ? window.__shell.go('weekend') : null).catch(() => {});
    await page.waitForTimeout(300);
    if (!(await page.locator('.wk').count())) await btn(/^\s*(Race weekend|Race)\s*$/).click({ timeout: 8000 });
    await page.waitForTimeout(800);
    await page.screenshot({ path: out('2-weekend'), timeout: 90000 });
    console.log('weekend text has rookie', await page.evaluate(() => /Beganovic|drives .* car in practice/.test(document.querySelector('#app').innerText)));
    await btn(/^\s*Play\s*$/).click({ timeout: 8000 });
    await page.waitForTimeout(4000);
    await page.screenshot({ path: out('3-session-open'), timeout: 90000 });
    console.log('buttons', await page.evaluate(() => JSON.stringify([...document.querySelectorAll('#session button, #overlay button')].filter((b) => b.offsetParent).map((b) => b.innerText.trim().slice(0, 30)).slice(0, 40))));
    console.log('fm', await page.evaluate(() => JSON.stringify({ fm: !!window.__fm, adv: typeof window.advanceTime, players: window.__fm && window.__fm.config.playerDrivers, practice: window.__fm && window.__fm.config.practice })));
    // run the session clock by hand, then look at the result
    await page.evaluate(() => { window.__fm.manual = true; });
    for (const b of await page.locator('#session button:visible').filter({ hasText: /^\s*Send out/i }).all()) { await b.click({ timeout: 5000 }).catch((e) => console.log('send out failed', String(e.message).split('\n')[0])); await page.waitForTimeout(150); }
    await page.evaluate(() => window.advanceTime(240000));
    await page.waitForTimeout(300);
    await page.screenshot({ path: out('4-session-running'), timeout: 90000 });
    console.log('panels', await page.evaluate(() => JSON.stringify([...document.querySelectorAll('#session [class*=panel], #session [class*=car]')].filter((b) => b.offsetParent && /BEGANOVIC|LECLERC|HAMILTON/.test(b.innerText)).map((b) => b.innerText.replace(/\s+/g, ' ').slice(0, 60)).slice(0, 6))));
    await page.evaluate(() => { window.__skipRender = true; });
    let done = false;
    for (let i = 0; i < 80 && !done; i++) {
      await page.evaluate(() => window.advanceTime(120000));
      done = await page.evaluate(() => { const s = window.__state.weekend.sessions[0]; return s.status === 'done' || /Results|Classification|Session complete|Continue/i.test((document.querySelector('#session') || {}).innerText || '') && !!window.__fm && !!window.__fm.race && (window.__fm.race.finished || window.__fm.race.done || window.__fm.race.over); });
    }
    await page.evaluate(() => { window.__skipRender = false; });
    console.log('at the flag', await page.evaluate(() => JSON.stringify({ done: window.__fm.race.done, rows: window.__fm.race.snapshot().cars ? window.__fm.race.snapshot().cars.filter((c) => c.teamId === 'ferrari').map((c) => [c.driverId, c.laps, c.best]) : Object.keys(window.__fm.race.snapshot()) })));
    await page.waitForTimeout(800);
    await page.screenshot({ path: out('5-session-end'), timeout: 90000 });
    console.log('end buttons', await page.evaluate(() => JSON.stringify([...document.querySelectorAll('#session button, #overlay button')].filter((b) => b.offsetParent && b.innerText.trim().length > 3 && !/\n/.test(b.innerText.trim())).map((b) => b.innerText.trim().slice(0, 30)).slice(0, 20))));
    const fin = page.locator('#session button:visible, #overlay button:visible').filter({ hasText: /^\s*(Finish|Continue|Results|End session|Done|Back to the weekend)/i }).first();
    if (await fin.count()) { console.log('clicking', (await fin.innerText()).trim()); await fin.click({ timeout: 5000 }); } else { console.log('no finish button, calling api.finish()'); await page.evaluate(() => window.__fm.api.finish()); }
    await page.waitForTimeout(1500);
    await page.screenshot({ path: out('6-after'), timeout: 90000 });
    const fin2 = page.locator('#session button:visible, #overlay button:visible').filter({ hasText: /^\s*(Finish|Continue|Done|Back to the weekend|Close)/i }).first();
    if (await fin2.count()) { console.log('clicking', (await fin2.innerText()).trim()); await fin2.click({ timeout: 5000 }); await page.waitForTimeout(1500); }
    await page.screenshot({ path: out('7-weekend-after'), timeout: 90000 });
    console.log('recorded', await page.evaluate(() => { const st = window.__state, s = st.weekend.sessions[0], r = s.result; return JSON.stringify({ status: s.status, rookie: r && r.rookie, ferrari: r && r.classification.filter((x) => x.teamId === 'ferrari').map((x) => [x.driverId, 'P' + x.pos, x.laps]), fp1: st.drivers.beganovic.fp1, plan: st.teams.ferrari.fp1Plan || null, prepHam: st.weekend.prep.hamilton, prepLec: st.weekend.prep.leclerc, note: st.weekend.rookie && st.weekend.rookie.note }); }));
    console.log('status', await page.evaluate(() => JSON.stringify({ st: window.__state.weekend.sessions[0].status, race: window.__fm && Object.keys(window.__fm.race || {}).slice(0, 40) })));
  } catch (e) { console.log('FAILED', String(e.message).split('\n')[0]); }
  finally { await browser.close(); }
})();
