// fm_people_dept, Update 12: (A) the tester findings of Update 10 on a copy of the user's career (the Bonnington offer, the
// academy sign dialog, the academy badge and the programme season), (B) the Drivers, Staff and Academy screens with twelve teams,
// the twelfth run by the game and by the player. The saves in /tmp/u10 are read only; nothing is written but the shots.
// usage: NODE_PATH=/home/user/node_modules flock -w 900 /tmp/fm-dom.lock timeout 900 node dev/fm_people_dept-u12.cjs [WxH ...] [--part=a|b]
// Shots go to dev/shots/fm_people_dept-u12-<WxH>-<name>.png. Prints one JSON line per size with what the page said at every step.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'];
const sizes = process.argv.slice(2).filter((a) => /^\d+x\d+$/.test(a));
const PART = (process.argv.find((a) => a.startsWith('--part=')) || '--part=ab').slice(7);
const SAVE = (process.argv.find((a) => a.startsWith('--save=')) || '--save=/tmp/u10/save-TEST0001-mar05.json').slice(7);
const ROOT = path.resolve(__dirname, '..');
const u3 = fs.readFileSync(path.join(__dirname, 'fm_people_dept-u3.cjs'), 'utf8');
const AUDIT = u3.slice(u3.indexOf('function audit() {'), u3.indexOf('\nconst nav = '));

// Careers with a twelfth team, made the way the game makes them.
async function fixtures() {
  const G = await import(path.join(ROOT, 'js/mgr/game.js')); const SE = await import(path.join(ROOT, 'js/data/season.js'));
  const form = (state, manage) => { const o = G.teamEntryOptions(state), e = o.engines.find((x) => x.ok), t = o.titles.find((x) => x.ok);
    return { name: 'Northwind Racing', short: 'Northwind', code: 'NWR', engine: e.id, title: t ? t.brand : null, livery: { mode: 'auto', follow: 'name' }, manage }; };
  const out = {};
  for (const [name, manage] of [['rival', false], ['player', true]]) {
    SE.unregisterTeam();
    const s = G.newGame({ manager: { name: 'Team Principal', cc: 'gb', background: 'racer' }, teamId: 'haas', seed: 26 });
    const r = G.foundTeam(s, form(s, manage)); if (!r.ok) throw new Error(r.reason);
    out[name] = G.serialize(s);
  }
  SE.unregisterTeam();
  // Hamilton signed for next season by the player's team (Haas): the offer reads "starts with Hamilton"
  { const s = G.newGame({ manager: { name: 'Team Principal', cc: 'gb', background: 'racer' }, teamId: 'haas', seed: 26 });
    s.drivers.hamilton.next = { team: 'haas', seat: 'race', salary: 15e6, end: 2028, status: 0, win: 0, podium: 0, replaces: s.teams.haas.drivers[1] };
    out.next = G.serialize(s); }
  return out;
}

(async () => {
  const fx = await fixtures();
  const browser = await chromium.launch({ channel: 'chromium', args: ARGS });
  try {
    for (const size of sizes.length ? sizes : ['869x554', '844x390', '390x844']) {
      const [W, H] = size.split('x').map(Number), touch = W < 1100 || H < 620;
      const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: W <= 480 ? 2 : 1, isMobile: touch, hasTouch: touch });
      const page = await ctx.newPage();
      const errors = [];
      page.on('console', (m) => { if (m.type() === 'error' && !/404|Failed to load resource/.test(m.text())) errors.push(m.text().slice(0, 200)); });
      page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
      await page.route(/:8003\//, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: r.request().method() === 'GET' ? '[]' : '{}' }));
      await page.route('**/dev/fixtures/fm_people_dept-u12-user.json', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: fs.readFileSync(SAVE) }));
      for (const k of Object.keys(fx)) await page.route(`**/dev/fixtures/fm_people_dept-u12-${k}.json`, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: fx[k] }));
      const out = { size, steps: {} }; const st = out.steps;
      const settle = async () => { await page.evaluate(() => Promise.all([...document.images].filter((i) => !i.complete && i.loading !== 'lazy').map((i) => new Promise((r) => { i.onload = i.onerror = r; setTimeout(r, 3000); })))); await page.waitForTimeout(350); };
      const shot = async (name) => { await settle(); await page.screenshot({ path: `dev/shots/fm_people_dept-u12-${size}-${name}.png`, timeout: 60000 }); };
      const go = async (screen, params) => { await page.evaluate(([s, p]) => window.__shell.nav(s, p), [screen, params]); await page.waitForTimeout(600); };
      const audit = async () => { await page.waitForFunction(() => { const m = [...document.querySelectorAll('.modal')].pop(); return !m || (getComputedStyle(m).transform === 'none' && +getComputedStyle(m.parentElement).opacity > 0.99); }, null, { timeout: 5000 }).catch(() => {}); await settle(); return page.evaluate(`(${AUDIT})()`); };
      const scrollTo = (sel, block = 'start') => page.evaluate(([s, b]) => { const el = document.querySelector(s); if (!el) return false; el.scrollIntoView({ block: b }); return true; }, [sel, block]);
      const scrollMain = (y) => page.evaluate((v) => { const m = document.querySelector('.modal-body') || document.querySelector('.main'); m.scrollTop = v === 'end' ? m.scrollHeight : v; return { top: m.scrollTop, height: m.scrollHeight, view: m.clientHeight }; }, y);
      const open = async (url) => { await page.goto(`http://localhost:8801/dev/screen.html?${url}&nogl=1`, { waitUntil: 'load', timeout: 60000 }); await page.waitForFunction(() => window.__ready === true, null, { timeout: 60000 }); await page.waitForTimeout(700); };
      const setCash = (v) => page.evaluate((c) => { const t = window.__state.teams[window.__state.teamId], was = t.finance.cash; if (c != null) t.finance.cash = c; return was; }, v);
      // the dialog on screen: does it fit without scrolling, and what does it say
      const modal = () => page.evaluate(() => { const m = [...document.querySelectorAll('.modal')].pop(); if (!m) return null; const b = m.querySelector('.modal-body'), r = m.getBoundingClientRect();
        return { fits: b.scrollHeight <= b.clientHeight + 1 && r.top >= 0 && r.bottom <= innerHeight + 1 && r.left >= 0 && r.right <= innerWidth + 1, body: `${b.scrollHeight}/${b.clientHeight}`, box: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)], spare: b.clientHeight - b.scrollHeight,
          text: m.textContent.replace(/\s+/g, ' ').trim().slice(0, 900), notes: [...m.querySelectorAll('.note, .staff-bond-due em')].map((e) => e.textContent.trim()),
          options: [...m.querySelectorAll('.seg-opt, .segmented button')].map((e) => `${e.textContent.replace(/\s+/g, ' ').trim()}${e.matches('.is-on, [aria-pressed=true], [aria-checked=true], .on, .active') ? ' (on)' : ''}`),
          buttons: [...m.querySelectorAll('.btn')].map((e) => `${e.textContent.trim()}${e.disabled ? ' (off)' : ''}`) }; });
      const walk = async (name, shots = true) => { const pos = await scrollMain(0); const step = Math.max(200, pos.view - 80); let n = 0; const bad = [];
        for (let y = step; y < pos.height - pos.view + step && n < 12; y += step) { n++; await scrollMain(y); const found = (await audit()).filter((f) => !/h1\.page-title/.test(f)); if (found.length) bad.push({ y, found }); if (shots) await shot(`${name}-${String.fromCharCode(97 + n)}`); }
        await scrollMain(0); return { screens: n + 1, findings: bad }; };
      const bondBtn = (scope) => page.locator(`${scope} .btn`, { hasText: /^\s*Sign (Bonnington|for Hamilton)/ }).first();
      const marketRow = () => page.evaluate(() => { const el = [...document.querySelectorAll('.tbl tbody tr, .drivers-mrow, [class*="mrow"]')].find((e) => e.textContent.includes('Bonnington')); if (!el) return null; el.scrollIntoView({ block: 'center' }); return { text: el.textContent.replace(/\s+/g, ' ').trim(), buttons: [...el.querySelectorAll('.btn')].map((b) => `${b.textContent.trim()}${b.disabled ? ' (off)' : ''}`) }; });

      try {
        if (PART.includes('a')) {
          // ---- A1. the offer card and the dialog on the user's career ----
          await open('screen=staff&fixture=fm_people_dept-u12-user&tab=team');
          st.loaded = await page.evaluate(async () => { const P = await import('/js/mgr/people.js'), s = window.__state, o = P.bondOffer(s); return { date: s.date, phase: s.phase, round: s.round, team: s.teamId, cash: s.teams[s.teamId].finance.cash, offer: o && { status: o.status, out: o.out, total: o.total, ok: o.ok, choices: o.choices.map((c) => [c.outName, c.due, c.ok]) }, note: s.inbox.filter((m) => /Bonnington will join/.test(m.title)).length }; });
          await scrollTo('.staff-bond', 'center');
          st.card = await page.evaluate(() => { const c = document.querySelector('.staff-bond'); return c && { figs: [...c.querySelectorAll('.staff-effect')].map((e) => e.textContent.replace(/\s+/g, ' ').trim()), notes: [...c.querySelectorAll('.note')].map((e) => e.textContent.trim()), buttons: [...c.querySelectorAll('.btn')].map((b) => `${b.textContent.trim()}${b.disabled ? ' (off)' : ''}`) }; });
          st.cardAudit = await audit(); await shot('a-bond-card');
          await bondBtn('.staff-bond').click({ timeout: 5000 }); await page.waitForTimeout(600);
          st.dialog = await modal(); st.dialogAudit = await audit(); await shot('a-bond-dialog');
          await page.locator('.modal .seg-opt').nth(1).click({ timeout: 5000 }); await page.waitForTimeout(400);
          st.dialogOther = await modal(); st.dialogOtherAudit = await audit(); await shot('a-bond-dialog-other');
          await page.locator('.modal .btn', { hasText: /^\s*Not now/ }).first().click({ timeout: 5000 }); await page.waitForTimeout(400);

          // ---- A2. cash for the cheaper choice only: the card is quiet, the dialog opens on the choice that can be paid ----
          const cash = await setCash(1800000);
          await go('staff', { tab: 'team', k: 'cheaper' }); await scrollTo('.staff-bond', 'center');
          st.cheaperCard = await page.evaluate(() => { const c = document.querySelector('.staff-bond'); return { notes: [...c.querySelectorAll('.note')].map((e) => e.textContent.trim()), buttons: [...c.querySelectorAll('.btn')].map((b) => `${b.textContent.trim()}${b.disabled ? ' (off)' : ''}`) }; });
          await shot('a-bond-card-cheaper');
          await bondBtn('.staff-bond').click({ timeout: 5000 }); await page.waitForTimeout(600);
          st.cheaperDialog = await modal(); await shot('a-bond-dialog-cheaper');
          await page.locator('.modal .seg-opt').nth(0).click({ timeout: 5000 }); await page.waitForTimeout(400);
          st.cheaperDialogDear = await modal(); st.cheaperDialogDearAudit = await audit(); await shot('a-bond-dialog-dear');
          await page.locator('.modal .btn', { hasText: /^\s*Not now/ }).first().click({ timeout: 5000 }); await page.waitForTimeout(400);

          // ---- A3. cash for neither: the card names the cheaper price and its button is off; so are the market row and the profile ----
          await setCash(400000);
          await go('staff', { tab: 'team', k: 'neither' }); await scrollTo('.staff-bond', 'center');
          st.neitherCard = await page.evaluate(() => { const c = document.querySelector('.staff-bond'); return { notes: [...c.querySelectorAll('.note')].map((e) => e.textContent.trim()), buttons: [...c.querySelectorAll('.btn')].map((b) => `${b.textContent.trim()}${b.disabled ? ' (off)' : ''}`) }; });
          st.neitherCardAudit = await audit(); await shot('a-bond-card-neither');
          await go('staff', { tab: 'market' });
          st.neitherMarketRow = await marketRow();
          await setCash(cash);

          // ---- A4. the market row and the profile lead to the offer ----
          await go('staff', { tab: 'market', k: 'back' });
          st.marketRow = await marketRow(); st.marketAudit = await audit(); await shot('a-market-row');
          await page.evaluate(() => { const el = [...document.querySelectorAll('.tbl tbody tr, .drivers-mrow, [class*="mrow"]')].find((e) => e.textContent.includes('Bonnington')); const r = el.getBoundingClientRect(); el.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: r.left + 30, clientY: r.top + 12 })); });
          await page.waitForTimeout(600);
          st.profile = await modal(); st.profileSaysInterest = /Interest \d/.test(st.profile.text); st.profileAudit = await audit(); await shot('a-profile');
          await scrollMain('end'); await shot('a-profile-b');
          await bondBtn('.modal').click({ timeout: 5000 }); await page.waitForTimeout(700);
          st.fromProfile = await modal();
          await page.locator('.modal .btn', { hasText: /^\s*Sign Bonnington/ }).first().click({ timeout: 5000 }); await page.waitForTimeout(600);
          st.signed = await page.evaluate(async () => { const P = await import('/js/mgr/people.js'), s = window.__state, t = s.teams[s.teamId]; return { modalClosed: !document.querySelector('.modal'), bono: s.staff['peter-bonnington'].team, engineer: P.engineerOf(s, 'hamilton'), rapport: P.engineerEffect(s, 'hamilton').rapport, offerNotes: s.inbox.filter((m) => /Bonnington will join/.test(m.title)).length, toast: [...document.querySelectorAll('.toast')].map((e) => e.textContent.trim()) }; });
          await go('staff', { tab: 'team' });
          await page.evaluate(() => { const c = [...document.querySelectorAll('.staff-card')].find((x) => /Bonnington/.test(x.textContent)); if (c) c.scrollIntoView({ block: 'center' }); });
          st.signedCard = await page.evaluate(() => { const c = [...document.querySelectorAll('.staff-card')].find((x) => /Bonnington/.test(x.textContent)); return c && (c.querySelector('.staff-pair') || {}).textContent; });
          await page.waitForTimeout(3500); await shot('a-signed');
          await go('inbox', {});
          st.inboxAfter = await page.evaluate(() => [...document.querySelectorAll('.main *')].filter((e) => e.children.length === 0 && /Bonnington/.test(e.textContent)).map((e) => e.textContent.trim().slice(0, 80)));
          await shot('a-inbox-after');

          // ---- A5. the academy on 5 March 2027, before the first race ----
          await open('screen=academy&fixture=fm_people_dept-u12-user&tab=drivers');
          st.academy = await page.evaluate(() => ({ figs: [...document.querySelectorAll('.academy-fig small')].map((e) => e.textContent.trim()), badge: [...document.querySelectorAll('.tab, [role=tab]')].map((e) => e.textContent.replace(/\s+/g, ' ').trim()), cards: document.querySelectorAll('.academy-cards > *').length,
            selects: [...document.querySelectorAll('.academy-prog')].map((e) => e.textContent.replace(/\s+/g, ' ').trim().slice(0, 170)), now: [...document.querySelectorAll('.academy-now')].map((e) => e.textContent.replace(/\s+/g, ' ').trim()), listbar: (document.querySelector('.academy-listbar p') || {}).textContent || null }));
          st.academyAudit = await audit(); await shot('a-academy');
          st.academyWalk = await walk('a-academy');
          // without the cash the sign dialog will not sign
          await go('academy', { tab: 'scouting' });
          const cash2 = await setCash(1000);
          const signBtn = page.locator('.main .btn', { hasText: /^\s*Sign \$/ }).first();
          await signBtn.scrollIntoViewIfNeeded({ timeout: 5000 }); await signBtn.click({ timeout: 5000 }); await page.waitForTimeout(600);
          st.signShort = await modal(); st.signShortAudit = await audit(); await shot('a-academy-sign-short');
          await page.keyboard.press('Escape'); await page.waitForTimeout(400);
          await setCash(cash2);
          await signBtn.click({ timeout: 5000 }); await page.waitForTimeout(600);
          st.signCan = await modal(); await shot('a-academy-sign');
          await page.keyboard.press('Escape'); await page.waitForTimeout(300);

          // ---- A6. Hamilton signed for next season: the same dialog, with the longer wording ----
          await open('screen=staff&fixture=fm_people_dept-u12-next&tab=team');
          await scrollTo('.staff-bond', 'center'); await shot('a-next-card');
          await bondBtn('.staff-bond').click({ timeout: 5000 }); await page.waitForTimeout(600);
          st.nextDialog = await modal(); st.nextDialogAudit = await audit(); await shot('a-next-dialog');
          await page.locator('.modal .seg-opt').nth(1).click({ timeout: 5000 }).catch(() => {}); await page.waitForTimeout(400);
          st.nextDialogOther = await modal(); await shot('a-next-dialog-other');
          await page.keyboard.press('Escape'); await page.waitForTimeout(300);
        }

        if (PART.includes('b')) {
          // ---- B. twelve teams ----
          const twelfth = () => page.evaluate(() => { const els = [...document.querySelectorAll('.main *')].filter((e) => e.children.length === 0 && /Northwind/.test(e.textContent)); return { mentions: els.length, first: els[0] ? els[0].textContent.trim().slice(0, 60) : null }; });
          for (const who of ['rival', 'player']) {
            const f = `fixture=fm_people_dept-u12-${who}`, b = {}; st[who] = b;
            await open(`screen=drivers&${f}&tab=lineup`);
            b.state = await page.evaluate(async () => { const P = await import('/js/mgr/people.js'), s = window.__state, t = s.teams.team12; return { player: s.teamId, teams: Object.keys(s.teams).length, drivers: t.drivers.map((id) => `${s.drivers[id].last} #${s.drivers[id].num}`), reserve: s.drivers[t.reserve].last, tp: t.staff.tp && s.staff[t.staff.tp].name, bill: P.salaryBill(s, 'team12'), label: P.teamLabel(s, 'team12'),
              numbers: (() => { const n = Object.values(s.teams).flatMap((x) => x.drivers).map((id) => s.drivers[id].num); return { cars: n.length, unique: new Set(n).size }; })() }; });
            b.lineupAudit = await audit(); await shot(`b-${who}-drivers-lineup`); b.lineupWalk = await walk(`b-${who}-drivers-lineup`, who === 'player');
            await go('drivers', { tab: 'market' }); b.driverMarket = { audit: await audit(), rows: await page.evaluate(() => document.querySelectorAll('.tbl tbody tr, .people-mrow, [class*="mrow"]').length) }; await shot(`b-${who}-drivers-market`);
            await go('drivers', { tab: 'paddock' });
            b.paddock = await page.evaluate(() => { const main = document.querySelector('.main'); const blocks = [...main.querySelectorAll('.drivers-team, .drivers-grid > *, .tbl tbody tr')]; const el = [...main.querySelectorAll('*')].find((e) => e.children.length === 0 && /Northwind/.test(e.textContent)); let box = el; for (let i = 0; i < 6 && box && box.parentElement && box.getBoundingClientRect().height < 60; i++) box = box.parentElement; if (el) el.scrollIntoView({ block: 'center' }); return { blocks: blocks.length, found: !!el, text: box ? box.textContent.replace(/\s+/g, ' ').trim().slice(0, 260) : null }; });
            b.paddockAudit = await audit(); await shot(`b-${who}-drivers-paddock-team12`);
            b.paddockWalk = await walk(`b-${who}-drivers-paddock`, false);
            await go('staff', { tab: 'team' });
            b.staff = await page.evaluate(() => ({ sub: [...document.querySelectorAll('.card-sub, .card-head small, .card p, .card-head span')].map((e) => e.textContent.trim()).find((t) => /rank among/.test(t)) || null, ranks: [...document.querySelectorAll('.staff-effects .staff-effect span')].map((e) => e.textContent.trim()), cards: document.querySelectorAll('.staff-card').length, vacant: document.querySelectorAll('.staff-card.is-vacant').length }));
            b.staffAudit = await audit(); await shot(`b-${who}-staff-team`); b.staffWalk = await walk(`b-${who}-staff-team`, who === 'player');
            await go('staff', { tab: 'market' }); b.staffMarket = { audit: await audit(), twelfth: await twelfth() }; await shot(`b-${who}-staff-market`);
            await go('academy', { tab: 'drivers' }); b.academy = { audit: await audit(), figs: await page.evaluate(() => [...document.querySelectorAll('.academy-fig')].map((e) => e.textContent.replace(/\s+/g, ' ').trim())), title: await page.evaluate(() => (document.querySelector('.academy-hero h2') || {}).textContent) }; await shot(`b-${who}-academy`);
            await go('academy', { tab: 'scouting' }); b.scouting = { audit: await audit(), rows: await page.evaluate(() => document.querySelectorAll('.tbl tbody tr, [class*="mrow"]').length) }; await shot(`b-${who}-academy-scouting`);
            // one profile of a driver of the new team, from the All teams tab
            await go('drivers', { tab: 'paddock' });
            const opened = await page.evaluate(() => { const s = window.__state, d = s.drivers[s.teams.team12.drivers[0]]; const el = [...document.querySelectorAll('.main *')].find((e) => e.children.length === 0 && e.textContent.trim().endsWith(d.last)); if (!el) return false; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); el.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: r.left + 4, clientY: r.top + 4 })); return true; });
            await page.waitForTimeout(600);
            b.profile = opened ? await modal() : null; if (b.profile) { b.profileAudit = await audit(); await shot(`b-${who}-driver-profile`); await page.keyboard.press('Escape'); await page.waitForTimeout(300); }
          }
        }
      } catch (e) { out.failed = String(e && e.stack).slice(0, 700); await page.screenshot({ path: `dev/shots/fm_people_dept-u12-${size}-failed.png` }).catch(() => {}); }
      out.errors = errors;
      console.log(JSON.stringify(out));
      await ctx.close();
    }
  } finally { await browser.close(); }
})();
