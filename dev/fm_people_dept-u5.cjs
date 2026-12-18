// fm_people_dept, Update 5 (second chance in talks): plays failed talks through the real screens and takes the screenshots.
// usage: NODE_PATH=/home/user/node_modules flock -w 900 /tmp/fm-dom.lock timeout 600 node dev/fm_people_dept-u5.cjs [WxH ...]
// Shots go to dev/shots/fm_people_dept-u5-<WxH>-<name>.png. Prints one JSON line per size with what the page said at every step.
const { chromium } = require('playwright');
const ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'];
const sizes = process.argv.slice(2).filter((a) => /^\d+x\d+$/.test(a));
const TEAM = (process.argv.find((a) => a.startsWith('--team=')) || '--team=haas').slice(7);
const WHO = (process.argv.find((a) => a.startsWith('--driver=')) || '--driver=hamilton').slice(9);

(async () => {
  const browser = await chromium.launch({ channel: 'chromium', args: ARGS });
  try {
    for (const size of sizes.length ? sizes : ['869x554', '390x844']) {
      const [W, H] = size.split('x').map(Number), touch = W < 1100 || H < 620;
      const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: W <= 480 ? 2 : 1, isMobile: touch, hasTouch: touch });
      const page = await ctx.newPage();
      const errors = [];
      page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
      page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
      await page.route(/:8003\//, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: r.request().method() === 'GET' ? '[]' : '{}' }));
      const out = { size, steps: {} };
      const shot = async (name) => { await page.evaluate(() => Promise.all([...document.images].filter((i) => !i.complete).map((i) => new Promise((r) => { i.onload = i.onerror = r; setTimeout(r, 3000); })))); await page.waitForTimeout(350); await page.screenshot({ path: `dev/shots/fm_people_dept-u5-${size}-${name}.png` }); };
      const go = async (screen, params) => { await page.evaluate(([s, p]) => window.__shell.nav(s, p), [screen, params]); await page.waitForTimeout(500); };
      // layout facts of the open dialog or the page: anything wider than the window, any text that is cut
      const facts = () => page.evaluate(() => {
        const box = document.querySelector('.modal') || document.body, vw = innerWidth;
        const wide = [...box.querySelectorAll('*')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.right > vw + 1 || r.left < -1); }).length;
        const cut = [...box.querySelectorAll('.note, .drivers-why, .btn, .drivers-position b')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent.slice(0, 40));
        const notes = [...box.querySelectorAll('.note')].map((e) => e.textContent.trim());
        const buttons = [...box.querySelectorAll('.modal .btn, .drivers-actions .btn')].map((e) => `${e.textContent.trim()}${e.disabled ? ' (off)' : ''}`);
        return { wide, cut, notes, buttons, hasX: !!document.querySelector('.modal .modal-x') };
      });
      const row = (id) => page.evaluate((who) => {
        const name = window.__state.drivers[who].last;
        const el = [...document.querySelectorAll('.tbl tbody tr, .drivers-mrow, [class*="mrow"]')].find((e) => e.textContent.includes(name) && (e.querySelector('.drivers-why') || e.querySelector('.btn')));
        if (!el) return null;
        el.scrollIntoView({ block: 'center' });
        const why = el.querySelector('.drivers-why'), btn = el.querySelector('.btn');
        const r = el.getBoundingClientRect(), wr = why && why.getBoundingClientRect();
        return { text: why ? why.textContent : null, title: why ? why.title : null, button: btn ? btn.textContent.trim() : null, rowH: Math.round(r.height), whyW: wr ? Math.round(wr.width) : null, whyH: wr ? Math.round(wr.height) : null, color: why ? getComputedStyle(why).color : null };
      }, id);
      const openFromRow = async () => { await page.evaluate((who) => { const name = window.__state.drivers[who].last; const el = [...document.querySelectorAll('.tbl tbody tr, .drivers-mrow, [class*="mrow"]')].find((e) => e.textContent.includes(name) && e.querySelector('.btn')); el.querySelector('.btn').click(); }, WHO); await page.waitForTimeout(500); };
      const click = async (label) => { await page.evaluate((l) => { const b = [...document.querySelectorAll('.modal .btn')].find((x) => x.textContent.trim().startsWith(l)); if (!b) throw new Error(`no button ${l}`); b.click(); }, label); await page.waitForTimeout(300); };
      // an offer he turns down without taking offence: three quarters of his opening figure
      const lowOffer = async () => { await page.evaluate(() => { const s = document.querySelector('.modal .slider-input'); s.value = Math.round((s.max / 1.3) * 0.75 / s.step) * s.step; s.dispatchEvent(new Event('input', { bubbles: true })); }); await click('Make offer'); };
      const passDays = (n) => page.evaluate(async (days) => { const People = (await import('/js/mgr/people.js')).default, S = await import('/js/mgr/services.js'); const s = window.__state; for (let i = 0; i < days; i++) { s.date = S.addDays(s.date, 1); People.onDay(s); } return { date: s.date, notes: s.inbox.filter((m) => /will talk again/.test(m.title)).map((m) => m.title + ' | ' + m.body) }; }, n);

      try {
        await page.goto(`http://localhost:8801/dev/screen.html?screen=drivers&team=${TEAM}&tab=market&nogl=1`, { waitUntil: 'load', timeout: 60000 });
        await page.waitForFunction(() => window.__ready === true, null, { timeout: 60000 });
        await page.waitForTimeout(700);
        out.start = await page.evaluate(() => window.__state.date);
        out.steps.rowBefore = await row(WHO);

        // first talks: an offer, the end-talks warning, then two more low offers until he walks
        await openFromRow();
        out.steps.open1 = await facts();
        await page.keyboard.press('Escape'); await page.waitForTimeout(250);
        out.steps.escapeKeepsDialog = await page.evaluate(() => !!document.querySelector('.modal'));
        await lowOffer();
        await click('End talks');
        out.steps.confirm1 = await facts();
        out.steps.confirm1View = await page.evaluate(() => { const el = document.querySelector('.modal .drivers-ending'); const r = el.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), vh: innerHeight }; });
        await shot('talks-first-confirm');
        await click('Keep talking');
        await lowOffer(); await lowOffer();
        out.steps.ended1 = await facts();
        await shot('talks-first-ended');
        out.steps.ended1Top = await page.evaluate(() => { const n = document.querySelector('.modal .note'), b = document.querySelector('.modal .drivers-actions .btn'); const r = n.getBoundingClientRect(), q = b.getBoundingClientRect(); return { noteTop: Math.round(r.top), closeBottom: Math.round(q.bottom), vh: innerHeight }; });
        await click('Close');
        await go('drivers', { tab: 'market' });
        out.steps.row1 = await row(WHO);
        await shot('market-first');
        // the profile says it too, with the buttons off
        await page.evaluate((who) => { const name = window.__state.drivers[who].last; const el = [...document.querySelectorAll('.tbl tbody tr, .drivers-mrow, [class*="mrow"]')].find((e) => e.textContent.includes(name) && e.querySelector('.drivers-why')); el.click(); }, WHO);
        await page.waitForTimeout(500);
        out.steps.profile1 = await facts();
        await page.evaluate(() => { const n = document.querySelector('.modal .note'); if (n) n.scrollIntoView({ block: 'center' }); });
        await shot('profile-first');
        await page.keyboard.press('Escape'); await page.waitForTimeout(300);

        // the day before, then the day the wait ends
        out.steps.day13 = await passDays(13); await go('drivers', { tab: 'market' });
        out.steps.row13 = await row(WHO);
        out.steps.day14 = await passDays(1); await go('drivers', { tab: 'market' });
        out.steps.row14 = await row(WHO);
        await shot('market-open-again');

        // second talks
        await openFromRow();
        out.steps.open2 = await facts();
        await shot('talks-second-open');
        await lowOffer(); await lowOffer(); await lowOffer();
        out.steps.ended2 = await facts();
        await shot('talks-second-ended');
        await click('Close');
        await go('drivers', { tab: 'market' });
        out.steps.row2 = await row(WHO);
        await shot('market-second');

        // staff: the same on the staff market
        const staff = await page.evaluate(async () => {
          const P = await import('/js/mgr/people.js'); const s = window.__state;
          const r = P.staffMarket(s).find((x) => x.willing); const t = P.openStaffTalks(s, r.id); let res;
          for (let i = 0; i < 3; i++) res = P.proposeStaff(s, t, { ...t.ask, salary: Math.round(t._floor * 0.9) });
          return { name: s.staff[r.id].name, wait: res.wait };
        });
        await go('staff', { tab: 'market' });
        out.steps.staffRow = await page.evaluate((name) => { const el = [...document.querySelectorAll('.tbl tbody tr, [class*="mrow"]')].find((e) => e.textContent.includes(name)); if (!el) return null; el.scrollIntoView({ block: 'center' }); const why = el.querySelector('.drivers-why'); return { text: why && why.textContent, rowH: Math.round(el.getBoundingClientRect().height) }; }, staff.name);
        out.steps.staff = staff;
        await shot('staff-market-first');
        // the player's own driver: a renewal that broke down shows on his card, with the button off
        const own = await page.evaluate(async () => {
          const P = await import('/js/mgr/people.js'); const s = window.__state;
          const id = s.teams[s.teamId].drivers[0]; const t = P.openDriverTalks(s, id); if (!t.ok) return { id, reason: t.reason };
          let res; for (let i = 0; i < 3; i++) res = P.proposeDriver(s, t, { ...t.ask, salary: Math.round(t._floor * 0.9) });
          return { id, wait: res.wait };
        });
        await go('drivers', { tab: 'lineup' });
        out.steps.card = await page.evaluate((id) => { const el = document.querySelector(`[data-driver="${id}"]`); if (!el) return null; const n = el.querySelector('.note'); if (n) n.scrollIntoView({ block: 'center' }); const b = [...el.querySelectorAll('.btn')].find((x) => /Renew|Offer/.test(x.textContent)); return { note: n && n.textContent.trim(), renewOff: b ? b.disabled : null, title: b ? b.title : null, wide: el.scrollWidth > el.clientWidth + 1 }; }, own.id);
        out.steps.own = own;
        await shot('card-first');
      } catch (e) { out.failed = String(e && e.message).slice(0, 400); try { await page.screenshot({ path: `dev/shots/fm_people_dept-u5-${size}-FAILED.png` }); } catch (x) { /* closed */ } }
      out.errors = errors;
      console.log(JSON.stringify(out));
      await ctx.close();
    }
  } finally { await browser.close(); }
})();
