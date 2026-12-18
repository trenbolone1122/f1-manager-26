// HUD interaction checks (fm_race_hud_builder). No WebGL, fake model. Run under the dom lock:
//   NODE_PATH=/home/user/node_modules flock -w 900 /tmp/fm-dom.lock timeout 240 node tests/fm_race_hud_builder-flow.js [desk|port|land]
const { chromium } = require('playwright');
const path = require('path');
const BASE = 'http://localhost:8801/dev/fm_race_hud_builder-ui.html';
const OUT = path.join(__dirname, '..', 'dev', 'shots');
const VP = { desk: { width: 1280, height: 800 }, port: { width: 375, height: 812 }, land: { width: 812, height: 375 } };
const which = process.argv[2] || 'desk';

let fails = 0;
const ok = (name, cond, extra) => { console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : ' ' + JSON.stringify(extra === undefined ? '' : extra)}`); if (!cond) fails++; };

(async () => {
  const browser = await chromium.launch({ channel: 'chromium', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
  const errs = [];
  const open = async (query) => {
    const ctx = await browser.newContext({ viewport: VP[which], deviceScaleFactor: 1, hasTouch: which !== 'desk', isMobile: which !== 'desk' });
    const page = await ctx.newPage(); await page.route(/:8003\//, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: r.request().method() === 'GET' ? '[]' : '{}' }));
    page.setDefaultTimeout(6000);
    page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
    await page.goto(`${BASE}?manual=1&${query}`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
    return { ctx, page };
  };
  const run = (page, secs) => page.evaluate((t) => { let left = t * 1000 / window.__fm.speed; while (left > 0) { const h = Math.min(2000, left); window.advanceTime(h); left -= h; } }, secs);
  const tick = (page) => page.evaluate(() => window.advanceTime(0));
  const log = (page) => page.evaluate(() => window.__fm.log.slice());
  const last = async (page, type) => (await log(page)).filter((c) => c.type === type).pop();
  const step = async (name, fn) => { try { await fn(); } catch (e) { ok(name, false, e.message.split('\n')[0]); } };
  // open the car panel on the small layouts
  const car = async (page, n) => {
    if (which === 'port') await page.click(`.rc-tabs [data-t="car${n}"]`);
    else if (which === 'land') { const panel = `.rc-panel[data-tab="car${n}"]`; if (await page.$eval(panel, (p) => p.classList.contains('is-folded'))) await page.click(`${panel} .rc-pn-fold`); }
  };

  try {
    // ---- race ----
    let { ctx, page } = await open('type=race&laps=14&weather=showers');
    await run(page, 150);
    const P1 = '.rc-panel[data-tab="car1"]';
    const id1 = await page.$eval(P1, (p) => p.dataset.driver || p.dataset.id || '');
    const mine = await page.evaluate(() => window.__fm.config.playerDrivers);

    await step('pace segmented control', async () => {
      await car(page, 1);
      await page.click(`${P1} [data-kind="pace"] [data-v="attack"]`);
      const c = await last(page, 'pace'); ok('pace command', !!c && (c.mode === 'attack' || c.pace === 'attack' || c.value === 'attack') && mine.includes(c.driverId), c);
      await tick(page);
      ok('pace button shows on', await page.$eval(`${P1} [data-kind="pace"] [data-v="attack"]`, (b) => b.classList.contains('on')));
    });
    await step('energy segmented control', async () => {
      await page.click(`${P1} [data-kind="energy"] [data-v="harvest"]`);
      const c = await last(page, 'energy'); ok('energy command', !!c && JSON.stringify(c).includes('harvest'), c);
    });
    if (which === 'desk') await step('compact panel', async () => {
      const m = () => page.$eval(P1, (p) => ({ compact: p.classList.contains('is-compact'), h: Math.round(p.getBoundingClientRect().height), bottom: Math.round(innerHeight - p.getBoundingClientRect().bottom),
        auto: p.querySelector('[data-auto]').offsetHeight > 0, outlook: p.querySelector('.rc-stint-readout').offsetHeight > 0,
        instr: p.querySelector('.rc-pn-instr').offsetHeight > 0, hints: Array.from(p.querySelectorAll('.rc-hint')).filter((x) => x.offsetHeight > 0).length, radio: p.querySelector('.rc-pn-radio').offsetHeight > 0 }));
      const a = await m();
      ok('desktop panel starts compact', a.compact && !a.instr, a);
      ok('compact panel keeps engineer and tyre outlook visible', a.auto && a.outlook, a);
      ok('compact panel is 230 to 262 px tall, on the bottom edge', a.h >= 230 && a.h <= 262 && a.bottom <= 14, a);
      ok('compact panel shows at most one hint', a.hints <= 1, a);
      await page.click(`${P1} .rc-pn-fold`); await page.waitForTimeout(250);
      const b = await m();
      ok('chevron opens the full controls', !b.compact && b.instr && b.h > a.h, b);
    });
    await step('instruction chip', async () => {
      await page.click(`${P1} [data-instr="defend"]`);
      const c = await last(page, 'instruction'); ok('instruction command', !!c && c.kind === 'defend' && c.on === true, c);
    });
    await step('auto engineer switch', async () => {
      for (const on of [true, false]) {
        await page.click(`${P1} [data-auto]`);
        const c = await last(page, 'auto');
        ok(`auto command ${on ? 'on' : 'off'}`, !!c && c.driverId === id1 && c.on === on, c);
        await tick(page);
        const state = await page.$eval(P1, (p) => ({
          pressed: p.querySelector('[data-auto]').getAttribute('aria-pressed'),
          controls: ['[data-kind="pace"] button', '[data-kind="energy"] button', '[data-instr]'].map((s) => [...p.querySelectorAll(s)].map((b) => b.disabled)),
        }));
        ok(`manual controls ${on ? 'disabled' : 'restored'}`, state.pressed === String(on) && state.controls.every((group) => group.length && group.every((disabled) => disabled === on)), state);
      }
    });
    await step('box flow', async () => {
      await tick(page);
      await page.click(`${P1} .rc-box`);
      await page.click(`${P1} .rc-bp-tyres [data-c="I"]`);
      await page.click(`${P1} [data-kind="when"] [data-v="next"]`);
      await page.click(`${P1} [data-bp="ok"]`);
      const c = await last(page, 'box'); ok('box command', !!c && c.compound === 'I' && c.when === 'next', c);
      await run(page, 1); await page.waitForTimeout(150); await tick(page);
      const txt = await page.$eval(`${P1} .rc-box`, (b) => b.textContent.trim());
      ok('box button shows the call', /cancel|box|next|inter/i.test(txt), txt);
      await page.click(`${P1} .rc-box`);
      const c2 = await last(page, 'cancelBox'); ok('cancel box command', !!c2, await log(page).then((l) => l.slice(-3)));
    });
    await page.screenshot({ path: path.join(OUT, `fm_race_hud_builder-flow-panel-${which}.png`) });

    await step('tower row focuses camera', async () => {
      if (which === 'port') await page.click('.rc-tabs [data-t="timing"]');
      if (which === 'land') await page.click(`${P1} .rc-pn-fold`);
      await page.locator('.rc-row').nth(4).click();
      const c = await last(page, 'focus'); ok('focus call', !!c && !!c.id, c);
    });
    await step('interval and gap toggle', async () => {
      await page.click('.rc-tw-mode'); await tick(page);
      ok('mode is gap', await page.$eval('.rc-tw-mode', (b) => b.dataset.mode === 'gap'));
    });
    await step('camera buttons', async () => {
      if (which === 'port') await page.click('.rc-tabs [data-t="map"]');
      const b = page.locator('[data-cam]').nth(2); const name = await b.getAttribute('data-cam'); await b.click();
      const c = await last(page, 'camera'); ok('camera call', !!c && c.name === name, c);
      // the choice is lit at once and stays lit while snapshots still carry the old camera
      const lit = () => page.$$eval('[data-cam].on', (n) => n.map((x) => x.dataset.cam).join());
      ok('camera highlight is immediate', (await lit()) === name, await lit());
      await tick(page); await tick(page);
      ok('camera highlight holds', (await lit()) === name, await lit());
      const sz = await page.$$eval('[data-cam], .rc-speeds button', (n) => Math.min(...n.map((x) => Math.min(x.getBoundingClientRect().height, x.getBoundingClientRect().width))));
      ok('speed and camera buttons 32 px or more', sz >= 31.5, sz);
    });
    await step('speed buttons', async () => {
      await page.click('.rc-speeds [data-x="8"]');
      ok('speed 8', await page.evaluate(() => window.__fm.speed === 8));
      await page.click('.rc-speeds [data-x="1"]');
      ok('speed 1', await page.evaluate(() => window.__fm.speed === 1));
    });
    await step('pause button and keys', async () => {
      await page.click('.rc-pause'); ok('paused by button', await page.evaluate(() => window.__fm.paused === true));
      await tick(page); await page.click('.rc-pause'); ok('resumed by button', await page.evaluate(() => window.__fm.paused === false));
      await page.keyboard.press('Space'); ok('paused by space', await page.evaluate(() => window.__fm.paused === true));
      await page.keyboard.press('Space'); ok('resumed by space', await page.evaluate(() => window.__fm.paused === false));
      await page.keyboard.press('3'); ok('key 3 sets 4x', await page.evaluate(() => window.__fm.speed === 4), await page.evaluate(() => window.__fm.speed));
      await page.keyboard.press('1');
    });
    await step('team orders', async () => {
      if (which === 'desk') {
        await page.click('.rc-dock-orders [data-o="hold"]');
        const c = await last(page, 'order'); ok('order command', !!c && c.kind === 'hold', c);
      } else ok('team orders (in strategy editor on small screens)', true);
    });
    await step('strategy editor', async () => {
      await page.evaluate(() => window.__fm.ui.openStrategy());
      await page.waitForSelector('.rc-st-chart');
      ok('pause while editing', await page.evaluate(() => window.__fm.paused === true));
      const before = await page.$$eval('.rc-st-rows .row', (r) => r.length);
      await page.click('[data-opt="forecast"]');
      const h = page.locator('.rc-st-chart .hd:not([disabled])').last(); const bb = await h.boundingBox();
      const lbl0 = await h.getAttribute('aria-label');
      await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2); await page.mouse.down(); await page.mouse.move(bb.x + bb.width / 2 + 60, bb.y + bb.height / 2, { steps: 6 }); await page.mouse.up();
      const lbl1 = await page.locator('.rc-st-chart .hd:not([disabled])').last().getAttribute('aria-label');
      ok('drag moves a stop', lbl0 !== lbl1, { lbl0, lbl1 });
      await page.screenshot({ path: path.join(OUT, `fm_race_hud_builder-flow-strategy-${which}.png`) });
      await page.click('[data-apply]');
      const c = await last(page, 'plan'); const total = c ? c.stints.reduce((a, s) => a + s.laps, 0) : 0;
      ok('plan command covers the race', !!c && mine.includes(c.driverId) && total === 14, { c, before });
      await page.waitForTimeout(100); await tick(page);
      ok('toast after apply', await page.$eval('.rc-toast', (t) => !t.hidden && /plan/i.test(t.textContent)).catch(() => false));
      ok('editor closed', (await page.$('.rc-st-chart')) === null);
      await page.screenshot({ path: path.join(OUT, `fm_race_hud_builder-flow-toast-${which}.png`) });
    });
    await step('pause menu', async () => {
      await page.keyboard.press('Escape'); await page.waitForSelector('[data-a="resume"]');
      ok('menu pauses', await page.evaluate(() => window.__fm.paused === true));
      await page.click('[data-a="save"]');
      await page.waitForFunction(() => /^Saved/.test(document.querySelector('[data-save]').textContent), null, { timeout: 4000 });
      ok('save now confirms', true);
      await page.click('[data-a="settings"]'); await page.waitForSelector('.rc-pm-rows');
      const n = await page.$$eval('.rc-pm-row', (r) => r.length); ok('settings rows', n >= 2, n);
      ok('graphics row explains Auto', await page.$$eval('.rc-pm-row .rc-pm-note', (n) => n.some((x) => /^Auto picks the level/.test(x.textContent))));
      await page.screenshot({ path: path.join(OUT, `fm_race_hud_builder-flow-settings-${which}.png`) });
      await page.locator('.rc-pm-row .rc-seg button:not(.on)').first().click();
      await page.click('[data-a="home"]');
      await page.click('[data-a="abandon"]'); await page.waitForSelector('[data-a="abandon-yes"]');
      await page.screenshot({ path: path.join(OUT, `fm_race_hud_builder-flow-abandon-${which}.png`) });
      await page.click('[data-a="home"]'); await page.click('[data-a="resume"]');
      ok('resume from menu', await page.evaluate(() => window.__fm.paused === false));
      await page.click('.rc-menu'); await page.click('[data-a="abandon"]'); await page.click('[data-a="abandon-yes"]');
      const c = await last(page, 'quit'); ok('abandon calls quit', !!c);
      ok('ui disposed', (await page.$('.rc-root')) === null);
    });
    await ctx.close();

    // ---- save fails, save missing ----
    ({ ctx, page } = await open('type=race&laps=14&weather=dry&save=fail'));
    await run(page, 20);
    await step('save failure text', async () => {
      await page.click('.rc-menu'); await page.click('[data-a="save"]');
      await page.waitForFunction(() => /Could not reach/.test(document.querySelector('[data-save]').textContent), null, { timeout: 4000 });
      ok('save failure shown', await page.$eval('[data-save]', (n) => n.classList.contains('bad')));
    });
    await ctx.close();
    ({ ctx, page } = await open('type=race&laps=14&weather=dry&save=none'));
    await run(page, 20);
    await step('no save entry without api.save', async () => { await page.click('.rc-menu'); await page.waitForSelector('[data-a="resume"]'); ok('save entry hidden', (await page.$('[data-a="save"]')) === null); });
    await ctx.close();

    // ---- qualifying ----
    ({ ctx, page } = await open('type=quali&weather=dry'));
    await run(page, 20);
    await step('send out', async () => {
      await car(page, 1);
      await page.click(`${P1} .rc-q-sets [data-c="M"]`);
      await page.click(`${P1} [data-kind="runs"] [data-v="2"]`);
      await page.click(`${P1} .rc-q-go`);
      const c = await last(page, 'sendOut'); ok('sendOut command', !!c && c.compound === 'M' && c.laps === 2 && mine.includes(c.driverId), c);
    });
    await run(page, 640);
    await step('segment card', async () => {
      await page.waitForTimeout(200); await tick(page);
      await page.waitForSelector('.rc-seg-head');
      await page.locator('.rc-seg-head').locator('xpath=..').locator('.rc-btn.primary').click();
      const c = await last(page, 'nextSegment'); ok('nextSegment command', !!c, await log(page).then((l) => l.slice(-2)));
      await run(page, 5); await page.waitForTimeout(150); await tick(page);
      ok('second segment running', await page.evaluate(() => window.__fm.race.snapshot().session.index === 1));
    });
    await ctx.close();

    // ---- practice ----
    ({ ctx, page } = await open('type=practice&weather=dry'));
    await run(page, 20);
    await step('practice garage', async () => {
      await car(page, 1); await tick(page); await page.waitForTimeout(100); await tick(page);
      const g = await page.evaluate((P) => {
        const q = (s) => Array.from(document.querySelectorAll(`${P} ${s}`));
        const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
        return { sets: q('.rc-q-sets button').map((b) => b.dataset.c).join(''), progs: q('[data-kind="prog"] button').filter(vis).map((b) => b.dataset.v).join(','), runs: q('[data-kind="runs"] button').filter(vis).length, prep: q('.rc-q-prep span').filter(vis).map((x) => x.innerText.replace(/\s+/g, ' ').trim()), go: document.querySelector(`${P} .rc-q-go`).innerText.replace(/\s+/g, ' ') };
      }, P1);
      ok('practice offers all five compounds', g.sets === 'SMHIW', g.sets);
      ok('practice offers the four programmes', g.progs === 'setup,tyreData,qualiSim,raceSim', g.progs);
      ok('practice hides the flying lap picker', g.runs === 0, g.runs);
      ok('practice shows three prep values', g.prep.length === 3 && g.prep.every((t) => /\d+%/.test(t)), g.prep);
      await page.click(`${P1} [data-kind="prog"] [data-v="tyreData"]`); await tick(page);
      const t = await page.evaluate((P) => ({ go: document.querySelector(`${P} .rc-q-go`).innerText.replace(/\s+/g, ' '), gain: document.querySelector(`${P} .rc-q-gain`).innerText, on: document.querySelector(`${P} .rc-q-sets .on`).dataset.c }), P1);
      ok('programme sets its tyre and real lap count', /Hard, 6 laps/i.test(t.go) && t.on === 'H' && /^6 flying laps/.test(t.gain), t);
      const r = await page.$eval(`${P1} .rc-q-go`, (b) => { const x = b.getBoundingClientRect(); return { b: x.bottom, h: innerHeight }; });
      ok('send out is on screen', r.b <= r.h + 1, r);
      await page.click(`${P1} .rc-q-go`);
      const c = await last(page, 'sendOut'); ok('practice sendOut carries the programme', !!c && c.programme === 'tyreData' && c.compound === 'H' && c.laps === undefined && mine.includes(c.driverId), c);
      await run(page, 120); await tick(page);
      const o = await page.evaluate((P) => ({ note: document.querySelector(`${P} .rc-q-state span`).innerText, on: (document.querySelector(`${P} .rc-q-sets .on`) || { dataset: {} }).dataset.c, prog: (document.querySelector(`${P} [data-kind="prog"] .on`) || { dataset: {} }).dataset.v }), P1);
      ok('run note names the programme', /tyre data/i.test(o.note) && o.on === 'H' && o.prog === 'tyreData', o);
    });
    await run(page, 900);
    await step('practice results', async () => {
      await page.waitForTimeout(200); await tick(page);
      await page.evaluate(() => window.__fm.ui.showResults && window.__fm.ui.showResults());
      await page.waitForSelector('.rc-res-table');
      const t = await page.evaluate(() => document.querySelector('.rc-modal').innerText);
      ok('practice P1 reads Fastest, not Pole', /fastest/i.test(t) && !/\bpole\b/i.test(t), t.slice(0, 200));
      ok('practice results describe the weather that happened', /Dry session/.test(t) && !/expected/i.test(t), t.slice(0, 300));
      const gains = await page.$$eval('.rc-res-gains > *', (n) => n.map((x) => x.innerText.replace(/\s+/g, ' ')));
      ok('practice gains per driver', gains.length === 3 && gains.some((g) => /^[A-Z]{3} Setup \d+%/.test(g) && /Tyre data \d+% \+\d+/.test(g)) && gains.slice(1).every((g) => /\d+%|No running/.test(g)), gains);
    });
    await ctx.close();

    // ---- wet and mixed races: the pit wall plans follow the weather (real model, fixtures from dev/fixtures) ----
    for (const fx of ['wet-weekend-race', 'mixed-weekend-race']) {
      ({ ctx, page } = await open(`model=real&fixture=${fx}&session=race`));
      await step('plans ' + fx, async () => {
        await page.evaluate(() => window.__fm.ui.openStrategy());
        await page.waitForSelector('.rc-st-opts .opt');
        const read = () => page.evaluate(() => ({
          opts: [...document.querySelectorAll('.rc-st-opts .opt')].map((o) => ({ id: o.dataset.opt, rec: /recommended/i.test(o.querySelector('.nm').innerText), tyres: [...o.querySelectorAll('.sq .rc-ty')].map((t) => t.textContent.trim()).join(''), dl: o.querySelector('.dl').innerText.trim() })),
          vs: [...document.querySelectorAll('.rc-st-pred > div')].map((d) => d.innerText.replace(/\s+/g, ' ')).find((t) => /against/i.test(t)) || '',
        }));
        let r = await read();
        ok(`${fx}: badge on the fastest plan only`, r.opts.length >= 1 && r.opts[0].rec && r.opts[0].dl === 'Fastest' && r.opts.slice(1).every((o) => !o.rec && o.dl !== 'Fastest'), r.opts);
        ok(`${fx}: no plan starts on slicks`, r.opts.every((o) => /^[IW]/.test(o.tyres)), r.opts);
        if (fx === 'wet-weekend-race') ok(`${fx}: rain tyres only`, r.opts.every((o) => /^[IW]+$/.test(o.tyres)), r.opts);
        ok(`${fx}: compared with the best plan for the forecast`, !/-\d/.test(r.vs) && !/[−-]/.test(r.vs.replace(/^.*plan/i, '')), r.vs);
        // The pace suggestion disappears once that pace is selected.
        const recommended = r.opts[0];
        const nm = await page.$eval('.rc-st-opts .opt:first-child .nm', (n) => n.innerText.replace(/\s+/g, ' '));
        await page.click('.rc-st-opts .opt:first-child'); r = await read();
        ok(`${fx}: recommended plan is level`, /level/i.test(r.vs), r.vs);
        const pace = await page.$eval('[data-st-pace][aria-pressed="true"]', (b) => b.dataset.stPace);
        await page.click('[data-apply]');
        const c = await last(page, 'plan');
        const live = await page.evaluate(() => {
          const f = window.__fm, s = f.race.snapshot(), id = f.config.playerDrivers[0], car = s.cars.find((x) => x.driverId === id);
          return { id, total: s.totalLaps, pace: car.pace, auto: car.auto, stints: car.plan };
        });
        ok(`${fx}: plan applies the selected manual pace to the car`, !!c && c.driverId === live.id && c.auto === false && live.auto === false && c.pace === pace && live.pace === pace, { pace, c, live });
        const tyres = c && c.stints.map((st) => st.compound).join('');
        ok(`${fx}: race follows recommended wet start and stints`, /^[IW]/.test(tyres) && tyres === recommended.tyres && live.stints.length === c.stints.length && live.stints.every((st, i) => st.compound === c.stints[i].compound && st.laps === c.stints[i].laps), { recommended, c, live });
        if (fx === 'wet-weekend-race') ok(`${fx}: one set on Conserve is the recommended plan`, /to the flag, on Conserve/.test(nm) && pace === 'conserve' && tyres === 'I' && c.stints[0].laps === live.total, { nm, pace, c });
        else ok(`${fx}: plan switches to slicks as the track dries`, /^[IW]+[SMH]+$/.test(tyres), c);
      });
      await ctx.close();
    }

    // ---- a retired car ----
    ({ ctx, page } = await open('type=race&laps=14&weather=dry&retire=1'));
    await run(page, 260);
    await step('retired car panel', async () => {
      const k = await page.evaluate(() => { const f = window.__fm; const c = f.race.snapshot().cars.find((x) => x.out && f.config.playerDrivers.includes(x.driverId)); return c ? f.config.playerDrivers.indexOf(c.driverId) + 1 : 0; });
      ok('a player car retired (harness)', k > 0, k);
      await car(page, k); await tick(page);
      const r = await page.evaluate((k) => { const p = document.querySelector(`.rc-panel[data-tab="car${k}"]`); const vis = (e) => !!e && e.getClientRects().length > 0; return { out: vis(p.querySelector('.rc-pn-out')), text: p.querySelector('.rc-pn-out').innerText.replace(/\s+/g, ' '), gaps: vis(p.querySelector('.rc-pn-gaps')), ctl: vis(p.querySelector('.rc-pn-race')), box: vis(p.querySelector('.rc-box')) }; }, k);
      ok('retired: says so with the reason', r.out && /retired/i.test(r.text) && /Mechanical failure/.test(r.text), r);
      ok('retired: gaps and controls put away', !r.gaps && !r.ctl && !r.box, r);
    });
    await ctx.close();

    // ---- finish ----
    ({ ctx, page } = await open('type=race&laps=5&weather=dry&speed=16'));
    await run(page, 700);
    await step('results', async () => {
      await page.evaluate(() => window.__fm.ui.showResults && window.__fm.ui.showResults());
      await page.waitForSelector('.rc-res-table');
      const rows = await page.$$eval('.rc-res-table tbody tr, .rc-res-table .r', (r) => r.length); ok('classification rows', rows >= 20, rows);
      await page.click('.rc-res-foot button');
      const c = await last(page, 'finish'); ok('continue calls finish', !!c);
    });
    await ctx.close();
  } catch (e) { ok('run', false, e.message.split('\n')[0]); }
  finally { await browser.close(); }
  ok('no console errors', errs.length === 0, errs.slice(0, 5));
  console.log(fails ? `${fails} FAILED` : 'ALL PASS');
  process.exit(fails ? 1 : 0);
})();
