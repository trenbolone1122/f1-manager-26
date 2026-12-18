// fm_people_dept, Update 10: plays the Bonnington offer through the real Staff screen on a copy of the user's career and
// fills the Academy screen with 16 juniors. The saves in /tmp/u10 are read only; nothing is written to the project but the shots.
// usage: NODE_PATH=/home/user/node_modules flock -w 900 /tmp/fm-dom.lock timeout 900 node dev/fm_people_dept-u10.cjs [WxH ...] [--save=/path/save.json]
// Shots go to dev/shots/fm_people_dept-u10-<WxH>-<name>.png. Prints one JSON line per size with what the page said at every step.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'];
const sizes = process.argv.slice(2).filter((a) => /^\d+x\d+$/.test(a));
const SAVE = (process.argv.find((a) => a.startsWith('--save=')) || '--save=/tmp/u10/save-TEST0001.json').slice(7);
const ROOT = path.resolve(__dirname, '..');
// the layout audit of update 3 (clipped or cut text, overlaps, wrapped figures, small touch targets), run in the page
const u3 = fs.readFileSync(path.join(__dirname, 'fm_people_dept-u3.cjs'), 'utf8');
const AUDIT = u3.slice(u3.indexOf('function audit() {'), u3.indexOf('\nconst nav = '));

// The user's career as it will be when the level 5 upgrade is finished, with the academy filled to its 16 places.
async function fullAcademy() {
  const G = await import(path.join(ROOT, 'js/mgr/game.js')); const P = await import(path.join(ROOT, 'js/mgr/people.js'));
  const state = G.deserialize(fs.readFileSync(SAVE, 'utf8')), t = state.teams[state.teamId];
  t.facilities.academy.level = 5; delete t.facilities.academy.project; t.finance.cash = Math.max(t.finance.cash, 400e6);
  let guard = 0;
  while (t.academy.length < P.academyCapacity(state, state.teamId) && guard++ < 40) { const row = P.scoutList(state, {}).find((r) => r.deal.ok); if (!row) break; if (!P.signJunior(state, row.id).ok) break; }
  return { text: G.serialize(state), juniors: t.academy.length, places: P.academyCapacity(state, state.teamId) };
}

(async () => {
  const full = await fullAcademy();
  console.log(JSON.stringify({ fullAcademy: { juniors: full.juniors, places: full.places } }));
  const browser = await chromium.launch({ channel: 'chromium', args: ARGS });
  try {
    for (const size of sizes.length ? sizes : ['869x554', '390x844']) {
      const [W, H] = size.split('x').map(Number), touch = W < 1100 || H < 620;
      const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: W <= 480 ? 2 : 1, isMobile: touch, hasTouch: touch });
      const page = await ctx.newPage();
      const errors = [];
      page.on('console', (m) => { if (m.type() === 'error' && !/404|Failed to load resource/.test(m.text())) errors.push(m.text().slice(0, 200)); });
      page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
      await page.route(/:8003\//, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: r.request().method() === 'GET' ? '[]' : '{}' }));
      await page.route('**/dev/fixtures/fm_people_dept-u10-user.json', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: fs.readFileSync(SAVE) }));
      await page.route('**/dev/fixtures/fm_people_dept-u10-academy16.json', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: full.text }));
      const out = { size, steps: {} };
      const settle = async () => { await page.evaluate(() => Promise.all([...document.images].filter((i) => !i.complete && i.loading !== 'lazy').map((i) => new Promise((r) => { i.onload = i.onerror = r; setTimeout(r, 3000); })))); await page.waitForTimeout(350); };
      const shot = async (name) => { await settle(); await page.screenshot({ path: `dev/shots/fm_people_dept-u10-${size}-${name}.png`, timeout: 60000 }); };
      const go = async (screen, params) => { await page.evaluate(([s, p]) => window.__shell.nav(s, p), [screen, params]); await page.waitForTimeout(600); };
      const audit = async () => { await page.waitForFunction(() => { const m = [...document.querySelectorAll('.modal')].pop(); return !m || (getComputedStyle(m).transform === 'none' && +getComputedStyle(m.parentElement).opacity > 0.99); }, null, { timeout: 5000 }).catch(() => {}); await settle(); return page.evaluate(`(${AUDIT})()`); };
      const scrollTo = (sel, block = 'start') => page.evaluate(([s, b]) => { const el = document.querySelector(s); if (!el) return false; el.scrollIntoView({ block: b }); return true; }, [sel, block]);
      const scrollMain = (y) => page.evaluate((v) => { const m = document.querySelector('.modal-body') || document.querySelector('.main'); m.scrollTop = v === 'end' ? m.scrollHeight : v; return { top: m.scrollTop, height: m.scrollHeight, view: m.clientHeight }; }, y);
      const open = async (url) => { await page.goto(`http://localhost:8801/dev/screen.html?${url}&nogl=1`, { waitUntil: 'load', timeout: 60000 }); await page.waitForFunction(() => window.__ready === true, null, { timeout: 60000 }); await page.waitForTimeout(700); };
      const people = () => page.evaluate(async () => {
        const P = await import('/js/mgr/people.js'), s = window.__state, t = s.teams[s.teamId];
        const who = (id) => (id && s.staff[id] ? s.staff[id].name : id);
        const o = P.bondOffer(s);
        return { date: s.date, team: s.teamId, drivers: t.drivers.slice(), engineers: t.staff.re.map(who), rapport: (t.staff.rap || []).slice(), hamiltonEngineer: who(P.engineerOf(s, 'hamilton')), hamiltonRapport: P.engineerEffect(s, 'hamilton').rapport,
          offer: o && { status: o.status, when: o.when, buyout: o.buyout, salary: o.salary, end: o.end, ok: o.ok, from: o.from, choices: (o.choices || []).map((c) => `${c.outName} out, ${c.severance}${c.movesName ? `, ${c.movesName} moves` : ''}`) },
          bono: (({ st, team, role, salary, end }) => ({ st, team, role, salary, end }))(s.staff['peter-bonnington']), gannon: (({ st, team }) => ({ st, team }))(s.staff['gary-gannon']),
          notes: s.inbox.filter((m) => /Bonnington/.test(m.title)).map((m) => m.title), cash: t.finance.cash };
      });

      try {
        // ---- 1. the user's career on the Staff screen ----
        await open('screen=staff&fixture=fm_people_dept-u10-user&tab=team');
        out.source = await page.evaluate(() => window.__harness.source);
        out.steps.loaded = await people();
        out.steps.card = await page.evaluate(() => { const c = document.querySelector('.staff-bond'); if (!c) return null; const r = c.getBoundingClientRect(); return { text: c.textContent.replace(/\s+/g, ' ').trim(), top: Math.round(r.top), height: Math.round(r.height), width: Math.round(r.width), buttons: [...c.querySelectorAll('.btn')].map((b) => b.textContent.trim()) }; });
        out.steps.teamAudit = await audit();
        await shot('staff-team-offer');
        await scrollTo('.staff-bond', 'center'); await shot('staff-team-offer-b');
        await scrollMain('end'); await shot('staff-team-offer-c'); await scrollMain(0);

        // the note in the inbox
        await go('inbox', {});
        out.steps.inbox = await page.evaluate(() => { const el = [...document.querySelectorAll('.main *')].find((e) => e.children.length === 0 && /Bonnington will join you/.test(e.textContent)); if (el) { el.scrollIntoView({ block: 'center' }); el.click(); } return !!el; });
        await page.waitForTimeout(500);
        out.steps.inboxAudit = await audit();
        await shot('inbox-note');
        await page.keyboard.press('Escape'); await page.waitForTimeout(300);

        // short of money: the card says so and the dialog will not sign. The cash goes back afterwards.
        const cash = await page.evaluate(() => { const t = window.__state.teams[window.__state.teamId], c = t.finance.cash; t.finance.cash = 400000; return c; });
        await go('staff', { tab: 'team', k: 'short' });
        await scrollTo('.staff-bond', 'center');
        out.steps.shortCard = await page.evaluate(() => [...document.querySelectorAll('.staff-bond .note')].map((e) => e.textContent.trim()));
        out.steps.shortCardAudit = await audit();
        await shot('staff-team-short');
        await page.locator('.staff-bond .btn', { hasText: /^\s*Sign Bonnington/ }).first().click({ timeout: 5000 }); await page.waitForTimeout(600);
        out.steps.shortDialog = await page.evaluate(() => { const m = document.querySelector('.modal'); return { notes: [...m.querySelectorAll('.note')].map((e) => e.textContent.trim()), buttons: [...m.querySelectorAll('.btn')].map((e) => `${e.textContent.trim()}${e.disabled ? ' (off)' : ''}`) }; });
        out.steps.shortDialogAudit = await audit();
        await scrollMain('end'); await shot('bond-dialog-short');
        await page.locator('.modal .btn', { hasText: /^\s*Not now/ }).first().click({ timeout: 5000 }); await page.waitForTimeout(400);
        out.steps.shortUnchanged = await page.evaluate((c) => { const s = window.__state, t = s.teams[s.teamId]; const same = s.staff['peter-bonnington'].team === 'mercedes' && t.staff.re.includes('gary-gannon') && t.finance.cash === 400000; t.finance.cash = c; return same; }, cash);
        await go('staff', { tab: 'team', k: 'back' });

        // the market row and the profile
        await go('staff', { tab: 'market' });
        out.steps.marketRow = await page.evaluate(() => { const el = [...document.querySelectorAll('.tbl tbody tr, .drivers-mrow, [class*="mrow"]')].find((e) => e.textContent.includes('Bonnington')); if (!el) return null; el.scrollIntoView({ block: 'center' }); return { text: el.textContent.replace(/\s+/g, ' ').trim(), buttons: [...el.querySelectorAll('.btn')].map((b) => b.textContent.trim()), height: Math.round(el.getBoundingClientRect().height) }; });
        out.steps.marketAudit = await audit();
        await shot('staff-market-row');
        await page.evaluate(() => { const el = [...document.querySelectorAll('.tbl tbody tr, .drivers-mrow, [class*="mrow"]')].find((e) => e.textContent.includes('Bonnington')); const r = el.getBoundingClientRect(); el.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: r.left + 30, clientY: r.top + 12 })); });
        await page.waitForTimeout(600);
        out.steps.profile = await page.evaluate(() => { const m = document.querySelector('.modal'); return m && { notes: [...m.querySelectorAll('.note')].map((e) => e.textContent.trim()), buttons: [...m.querySelectorAll('.btn')].map((e) => `${e.textContent.trim()}${e.disabled ? ' (off)' : ''}`) }; });
        out.steps.profileAudit = await audit();
        await shot('staff-profile');
        await scrollMain('end'); await shot('staff-profile-b');
        await page.keyboard.press('Escape'); await page.waitForTimeout(400);

        // sign him from the card on Your team
        await go('staff', { tab: 'team' });
        await scrollTo('.staff-bond', 'center');
        await page.locator('.staff-bond .btn', { hasText: /^\s*Sign Bonnington/ }).first().click({ timeout: 5000 });
        await page.waitForTimeout(600);
        const dialog = () => page.evaluate(() => { const m = document.querySelector('.modal'); return m && { text: m.textContent.replace(/\s+/g, ' ').trim(), options: [...m.querySelectorAll('.seg-opt')].map((e) => `${e.textContent.replace(/\s+/g, ' ').trim()}${e.matches('.is-on, [aria-pressed=true], [aria-checked=true], .on, .active') ? ' (on)' : ''}`), due: (m.querySelector('.staff-bond-due') || {}).textContent, buttons: [...m.querySelectorAll('.btn')].map((e) => `${e.textContent.trim()}${e.disabled ? ' (off)' : ''}`), scroll: (() => { const b = m.querySelector('.modal-body'); return b ? [b.scrollHeight, b.clientHeight] : null; })() }; });
        out.steps.dialog = await dialog();
        out.steps.dialogAudit = await audit();
        await shot('bond-dialog');
        await scrollMain('end'); await shot('bond-dialog-b');
        // the other choice: the engineer of the other car makes way
        await page.locator('.modal .seg-opt').nth(1).click({ timeout: 5000 }); await page.waitForTimeout(400);
        out.steps.dialogOther = await dialog();
        out.steps.dialogOtherAudit = await audit();
        await scrollMain('end'); await shot('bond-dialog-other');
        await page.locator('.modal .seg-opt').nth(0).click({ timeout: 5000 }); await page.waitForTimeout(400);
        out.steps.dialogBack = (await dialog()).due;
        await page.locator('.modal .btn', { hasText: /^\s*Sign Bonnington/ }).first().click({ timeout: 5000 });
        await page.waitForTimeout(500);
        out.steps.toast = await page.evaluate(() => [...document.querySelectorAll('.toast')].map((e) => e.textContent.replace(/\s+/g, ' ').trim()));
        out.steps.modalClosed = await page.evaluate(() => !document.querySelector('.modal'));
        await scrollMain(0); await shot('staff-team-signed');
        out.steps.signed = await people();
        out.steps.cardGone = await page.evaluate(() => !document.querySelector('.staff-bond'));
        await page.waitForTimeout(4500);       // the toast has gone
        out.steps.signedAudit = await audit();
        out.steps.engineerCards = await page.evaluate(() => [...document.querySelectorAll('.staff-card')].filter((c) => /race engineer/i.test(c.textContent)).map((c) => c.textContent.replace(/\s+/g, ' ').trim().slice(0, 260)));
        await page.evaluate(() => { const c = [...document.querySelectorAll('.staff-card')].find((x) => /Bonnington/.test(x.textContent)); if (c) c.scrollIntoView({ block: 'center' }); });
        await shot('staff-team-signed-b');
        // he is no longer on the market
        await go('staff', { tab: 'market' });
        out.steps.marketAfter = await page.evaluate(() => [...document.querySelectorAll('.tbl tbody tr, .drivers-mrow, [class*="mrow"]')].filter((e) => e.textContent.includes('Bonnington')).length);

        // save and load in the page, then the screen again on the loaded career
        out.steps.reloaded = await page.evaluate(async () => { const G = await import('/js/mgr/game.js'); const text = G.serialize(window.__state); const again = G.deserialize(text); const same = G.serialize(again) === G.serialize(G.deserialize(G.serialize(again))); window.__state = again; window.__shell.setState(again); return { bytes: text.length, stable: same }; });
        await go('staff', { tab: 'team' });
        out.steps.afterLoad = await people();
        await page.evaluate(() => { const c = [...document.querySelectorAll('.staff-card')].find((x) => /Bonnington/.test(x.textContent)); if (c) c.scrollIntoView({ block: 'center' }); });
        await shot('staff-team-reloaded');

        // ---- 2. the academy: the user's career as it is, then with 16 juniors ----
        const academy = () => page.evaluate(() => { const m = document.querySelector('.main'); const cards = [...document.querySelectorAll('.academy-cards > *')]; return { cards: cards.length, columns: new Set(cards.map((c) => Math.round(c.getBoundingClientRect().left))).size, open: cards.filter((c) => !c.classList.contains('is-closed')).length, cardHeights: [...new Set(cards.map((c) => Math.round(c.getBoundingClientRect().height)))].slice(0, 8), bar: (document.querySelector('.academy-listbar') || { textContent: null }).textContent, pageHeight: m.scrollHeight, view: m.clientHeight, pageX: document.documentElement.scrollWidth, mainX: m.scrollWidth - m.clientWidth, places: [...document.querySelectorAll('.main *')].filter((e) => e.children.length <= 2 && /^\s*Places/i.test(e.textContent)).map((e) => e.textContent.replace(/\s+/g, ' ').trim()).slice(0, 2) }; });
        await open('screen=academy&fixture=fm_people_dept-u10-user&tab=drivers');
        out.steps.academyUser = await academy();
        out.steps.academyUserAudit = await audit();
        await shot('academy-user');
        await open('screen=academy&fixture=fm_people_dept-u10-academy16&tab=drivers');
        out.steps.academy16 = await academy();
        out.steps.academy16State = await page.evaluate(async () => { const P = await import('/js/mgr/people.js'), s = window.__state; return { juniors: s.teams[s.teamId].academy.length, places: P.academyCapacity(s, s.teamId) }; });
        out.steps.academy16Audit = await audit();
        await shot('academy-16');
        // the list, a screen at a time
        const walk = async (name, shots = true) => { const pos = await scrollMain(0); const step = Math.max(200, pos.view - 80); let n = 0; const bad = [];
          for (let y = step; y < pos.height - pos.view + step && n < 30; y += step) { n++; await scrollMain(y); const found = (await audit()).filter((f) => !/h1\.page-title/.test(f)); if (found.length) bad.push({ y, found }); if (shots) await shot(`${name}-${String.fromCharCode(97 + n)}`); }
          await scrollMain(0); return { screens: n + 1, pageHeight: pos.height, findings: bad }; };
        out.steps.academy16Walk = await walk('academy-16');
        // open one driver from the list
        const third = page.locator('.academy-cards > .academy-card').nth(3);
        await third.locator('.academy-top').click({ timeout: 5000, position: { x: 80, y: 20 } }); await page.waitForTimeout(400);
        await third.evaluate((el) => el.scrollIntoView({ block: 'start' }));
        out.steps.academyOpenOne = await academy();
        out.steps.academyOpenOneAudit = await audit();
        await shot('academy-16-open');
        await page.evaluate(() => { const c = document.querySelectorAll('.academy-cards > .academy-card')[3]; c.querySelector('.academy-foot').scrollIntoView({ block: 'end' }); });
        await shot('academy-16-open-b');
        // the keyboard closes it again
        await third.locator('.academy-top').focus(); await page.keyboard.press('Enter'); await page.waitForTimeout(300);
        out.steps.academyKeyboardCloses = await third.evaluate((el) => el.classList.contains('is-closed') && el.querySelector('.academy-top').getAttribute('aria-expanded') === 'false');
        // all open: every card audited, then all closed again
        await page.locator('.academy-listbar .btn').click({ timeout: 5000 }); await page.waitForTimeout(600);
        out.steps.academyAllOpen = await academy();
        out.steps.academyAllOpenWalk = await walk('academy-16-all', false);
        out.steps.academyAllOpenButton = await page.evaluate(() => document.querySelector('.academy-listbar .btn').textContent.trim());
        await page.locator('.academy-listbar .btn').click({ timeout: 5000 }); await page.waitForTimeout(600);
        out.steps.academyAllClosed = await academy();
        // the scouting tab says the academy is full
        await go('academy', { tab: 'scouting' });
        out.steps.scoutingFull = await page.evaluate(() => ({ notes: [...document.querySelectorAll('.main .note')].map((e) => e.textContent.trim()).slice(0, 3), off: [...document.querySelectorAll('.main .btn')].filter((b) => b.disabled).length, title: ([...document.querySelectorAll('.main .btn')].find((b) => b.disabled && b.title) || {}).title || null }));
        out.steps.scoutingAudit = await audit();
        await shot('academy-16-scouting');
        await scrollTo('.main .note', 'center'); out.steps.scoutingFullAudit = await audit(); await shot('academy-16-scouting-b');
      } catch (e) { out.failed = String(e && e.stack).slice(0, 600); await page.screenshot({ path: `dev/shots/fm_people_dept-u10-${size}-failed.png` }).catch(() => {}); }
      out.errors = errors;
      console.log(JSON.stringify(out));
      await ctx.close();
    }
  } finally { await browser.close(); }
})();
