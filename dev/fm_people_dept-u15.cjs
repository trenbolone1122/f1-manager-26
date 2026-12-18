// fm_people_dept, Update 15: "Let him retire" (part A) and the leadership posts (part B) on a copy of the user's career.
//   a   /tmp/cur4.json (read only): Aston Martin on 6 December 2027, Alonso retiring with Bearman signed for his seat
// usage: NODE_PATH=/home/user/node_modules flock -w 900 /tmp/fm-dom.lock timeout 900 node dev/fm_people_dept-u15.cjs [WxH ...] [--only=a,b]
// Shots go to dev/shots/fm_people_dept-u15-<WxH>-<name>.png. Prints one JSON line per size with what the page said at every step.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'];
const sizes = process.argv.slice(2).filter((a) => /^\d+x\d+$/.test(a));
const ONLY = ((process.argv.find((a) => a.startsWith('--only=')) || '--only=a').slice(7)).split(',');
const SAVE = (process.argv.find((a) => a.startsWith('--save=')) || '--save=/tmp/cur4.json').slice(7);
const ROOT = path.resolve(__dirname, '..');
const u3 = fs.readFileSync(path.join(__dirname, 'fm_people_dept-u3.cjs'), 'utf8');
const AUDIT = u3.slice(u3.indexOf('function audit() {'), u3.indexOf('\nconst nav = '));

async function fixtures() {
  const out = {}; if (!fs.existsSync(SAVE)) return out;
  const raw = fs.readFileSync(SAVE, 'utf8'), j = JSON.parse(raw), text = j.state ? JSON.stringify(j.state) : raw;
  out.winter = text;
  // the same save under another career id: no per-career step, so the player still holds both roles there
  { const o = JSON.parse(text); o.meta = { ...o.meta, id: 'fm-u15-other' }; out.both = JSON.stringify(o); }
  if (false) {
    const G = await import(path.join(ROOT, 'js/mgr/game.js')), car = await import(path.join(ROOT, 'js/mgr/car.js')), com = await import(path.join(ROOT, 'js/mgr/commercial.js')), SE = await import(path.join(ROOT, 'js/data/season.js'));
    SE.unregisterTeam(); const st = G.deserialize(text);
    for (let g = 0; g < 400 && !(st.season === 2028 && st.phase !== 'offseason'); g++) {
      const r = G.advance(st, { maxDays: 7 }); car.autoManage(st); com.autoManage(st);
      for (const m of st.inbox) m.read = true;
      if (r.stop === 'seasonEnd') G.endSeason(st); else if (r.stop === 'newSeason') G.startNextSeason(st);
    }
    out.spring = G.serialize(st); SE.unregisterTeam();
  }
  return out;
}

(async () => {
  const fx = await fixtures();
  if (!fx.winter) { console.log(JSON.stringify({ skipped: `no ${SAVE}` })); return; }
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
      for (const k of Object.keys(fx)) await page.route(`**/dev/fixtures/fm_people_dept-u15-${k}.json`, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: fx[k] }));
      const out = { size, steps: {} }; const st = out.steps;
      const settle = async () => { await page.evaluate(() => Promise.all([...document.images].filter((i) => { if (i.complete) return false; if (i.loading !== 'lazy') return true; const r = i.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight && r.width > 0; }).map((i) => new Promise((r) => { i.onload = i.onerror = r; setTimeout(r, 4000); })))); await page.waitForTimeout(150); };
      const shot = async (name) => { await settle(); await page.screenshot({ path: `dev/shots/fm_people_dept-u15-${size}-${name}.png`, timeout: 60000 }); };
      const go = async (screen, params) => { await page.evaluate(([s, p]) => window.__shell.nav(s, p), [screen, params]); await page.waitForTimeout(700); };
      const audit = async () => { await page.waitForFunction(() => { const m = [...document.querySelectorAll('.modal')].pop(); return !m || (getComputedStyle(m).transform === 'none' && +getComputedStyle(m.parentElement).opacity > 0.99); }, null, { timeout: 5000 }).catch(() => {}); await settle(); return (await page.evaluate(`(${AUDIT})()`)).filter((f) => !/h1\.page-title/.test(f)); };
      const scrollTo = (sel, block = 'start') => page.evaluate(([s, b]) => { const el = document.querySelector(s); if (!el) return false; el.scrollIntoView({ block: b }); return true; }, [sel, block]);
      const scrollModal = (y) => page.evaluate((v) => { const m = [...document.querySelectorAll('.modal-body')].pop(); if (!m) return null; m.scrollTop = v === 'end' ? m.scrollHeight : v; return { top: m.scrollTop, height: m.scrollHeight, view: m.clientHeight }; }, y);
      const open = async (url) => { await page.goto(`http://localhost:8801/dev/screen.html?${url}&nogl=1`, { waitUntil: 'load', timeout: 60000 }); await page.waitForFunction(() => window.__ready === true, null, { timeout: 60000 }); await page.waitForTimeout(700); };
      const modal = () => page.evaluate(() => { const m = [...document.querySelectorAll('.modal')].pop(); if (!m) return null; const b = m.querySelector('.modal-body'), r = m.getBoundingClientRect();
        return { inWindow: r.top >= 0 && r.bottom <= innerHeight + 1 && r.left >= 0 && r.right <= innerWidth + 1, body: `${b.scrollHeight}/${b.clientHeight}`,
          text: m.textContent.replace(/\s+/g, ' ').trim().slice(0, 900), notes: [...m.querySelectorAll('.note')].map((e) => e.textContent.trim()),
          options: [...m.querySelectorAll('.seg-opt, .drivers-opt')].map((e) => `${e.textContent.replace(/\s+/g, ' ').trim()}${e.matches('[aria-checked=true], .on') ? ' (on)' : ''}`),
          buttons: [...m.querySelectorAll('.btn')].map((e) => { const q = e.getBoundingClientRect(); return `${e.textContent.trim()}${e.disabled ? ' (off)' : ''}${q.top >= 0 && q.bottom <= innerHeight && q.left >= 0 && q.right <= innerWidth ? '' : ' (OUT OF VIEW)'}`; }) }; });
      const closeModal = async () => { for (let i = 0; i < 3; i++) { const had = await page.evaluate(() => { const m = [...document.querySelectorAll('.modal')].pop(); if (!m) return false; const b = [...m.querySelectorAll('.btn')].find((x) => /^(Cancel|Close|No|Not now)$/.test(x.textContent.trim())) || m.querySelector('.modal-close, [aria-label=Close]'); if (b) b.click(); return true; }); if (!had) break; await page.waitForTimeout(450); if (await page.evaluate(() => !!document.querySelector('.modal'))) await page.keyboard.press('Escape'); await page.waitForTimeout(300); } };
      // the action button in the row (table or mobile list) that names this person
      const rowAct = async (name, re) => { const ok = await page.evaluate(([n, r]) => { const rows = [...document.querySelectorAll('.main tr, .main .drivers-mrow')].filter((x) => x.textContent.includes(n)); for (const row of rows) { const b = [...row.querySelectorAll('.btn')].find((x) => new RegExp(r).test(x.textContent.trim())); if (b) { b.scrollIntoView({ block: 'center' }); b.click(); return true; } } return false; }, [name, re]); await page.waitForTimeout(700); return ok; };
      const rowOpen = async (name) => { const ok = await page.evaluate((n) => { const el = [...document.querySelectorAll('.main tr b, .main .drivers-mrow b, .main tr .driver-name, .main .drivers-mrow .driver-name')].find((x) => x.textContent.trim().includes(n)); if (!el) return false; el.scrollIntoView({ block: 'center' }); el.click(); return true; }, name); await page.waitForTimeout(700); return ok; };
      const inModal = async (re) => { const ok = await page.evaluate((r) => { const m = [...document.querySelectorAll('.modal')].pop(); if (!m) return false; const b = [...m.querySelectorAll('.seg-opt, .drivers-opt, .btn')].find((x) => new RegExp(r).test(x.textContent.replace(/\s+/g, ' ').trim())); if (!b) return false; b.click(); return true; }, re); await page.waitForTimeout(450); return ok; };
      const rowsText = () => page.evaluate(() => [...document.querySelectorAll('.main .tabs-body tr, .main .drivers-mrow, .main tbody tr')].map((x) => x.textContent.replace(/\s+/g, ' ').trim()).filter((t, i, a) => t && a.indexOf(t) === i).slice(0, 24));
      const toasts = () => page.evaluate(() => [...document.querySelectorAll('.toast')].map((x) => x.textContent.trim()));
      const card = () => page.evaluate(() => { const c = document.querySelector('[data-driver="alonso"]'); if (!c) return null; c.querySelector('.drivers-foot').scrollIntoView({ block: 'end' });
        const fits = (e) => { const q = e.getBoundingClientRect(), k = c.getBoundingClientRect(); return q.left >= k.left - 1 && q.right <= k.right + 1; };
        return { pills: [...c.querySelectorAll('.pill')].map((x) => x.textContent.trim()), buttons: [...c.querySelectorAll('.drivers-foot .btn')].map((x) => `${x.textContent.trim()} [${[...x.classList].filter((k) => /^btn-/.test(k)).join(' ')}]${x.disabled ? ' (off)' : ''}${fits(x) ? '' : ' (OUTSIDE CARD)'}`) }; });
      const cardBtn = async (re) => { const ok = await page.evaluate((r) => { const c = document.querySelector('[data-driver="alonso"]'); const x = c && [...c.querySelectorAll('.drivers-foot .btn')].find((k) => new RegExp(r).test(k.textContent.trim())); if (!x || x.disabled) return false; x.click(); return true; }, re); await page.waitForTimeout(600); return ok; };
      const badge = () => page.evaluate(async () => { const P = await import('/js/mgr/people.js'), s = window.__state; return { count: P.issueCount(s, 'drivers'), lines: P.lineupIssues(s).filter((x) => x.screen === 'drivers').map((x) => `${x.level}: ${x.text}`), strip: [...document.querySelectorAll('.drivers-issue')].map((e) => `${[...e.classList].join('.')} ${e.textContent.replace(/\s+/g, ' ').trim()}`), farewell: s.drivers.alonso.farewell == null ? null : s.drivers.alonso.farewell, cash: s.teams[s.teamId].finance.cash }; });
      const btnKinds = () => page.evaluate(() => { const m = [...document.querySelectorAll('.modal')].pop(); if (!m) return null; const f = m.querySelector('.modal-foot, .modal-actions') || m; const bs = [...f.querySelectorAll('.btn')]; const tops = new Set(bs.map((e) => Math.round(e.getBoundingClientRect().top)));
        return { rows: tops.size, list: bs.map((e) => { const q = e.getBoundingClientRect(); return `${e.textContent.trim()} [${[...e.classList].filter((k) => /^btn-/.test(k)).join(' ')}] ${Math.round(q.width)}x${Math.round(q.height)}${q.left >= 0 && q.right <= innerWidth && q.bottom <= innerHeight ? '' : ' (OUT OF VIEW)'}`; }) }; });

      try {
        if (ONLY.includes('a')) {
          const b = {}; st.a = b;
          await open('screen=drivers&fixture=fm_people_dept-u15-winter&tab=lineup');
          b.before = await badge(); b.card = await card(); b.cardAudit = await audit(); await shot('a-card');
          await page.evaluate(() => { document.querySelector('.main').scrollTop = 0; window.scrollTo(0, 0); }); await shot('a-top');
          // the profile: two equal answers
          await go('drivers', { tab: 'market', kind: 'retired' }); b.rowsBefore = (await rowsText()).filter((t) => /Alonso/.test(t));
          b.profOpened = await rowOpen('Alonso'); await page.waitForTimeout(900);
          b.prof = await modal(); b.profButtons = await btnKinds(); b.profAudit = await audit(); await shot('a-profile'); await scrollModal('end'); await shot('a-profile-b'); await closeModal();
          await go('drivers', { tab: 'lineup' });
          // the dialog: let him retire sits beside racing on
          b.dlgOpened = await cardBtn('^Ask to race on$'); await page.waitForTimeout(500); b.dlg = await modal(); b.dlgButtons = await btnKinds(); b.dlgAudit = await audit(); await shot('a-dialog'); await scrollModal('end'); await shot('a-dialog-b');
          b.fromDialog = await inModal('^Let him retire$'); await page.waitForTimeout(600);
          b.afterDialog = { modalClosed: !(await modal()), ...(await badge()), toast: await toasts() };
          b.cardAgreed = await card(); b.cardAgreedAudit = await audit(); await shot('a-card-agreed');
          await page.evaluate(() => { document.querySelector('.main').scrollTop = 0; window.scrollTo(0, 0); }); await shot('a-top-agreed');
          // profile when agreed
          await go('drivers', { tab: 'market', kind: 'retired' }); b.rows = (await rowsText()).filter((t) => /Alonso/.test(t)); b.listAudit = await audit(); await shot('a-list-agreed');
          b.prof2Opened = await rowOpen('Alonso'); await page.waitForTimeout(900);
          b.prof2 = await modal(); b.prof2Buttons = await btnKinds(); await scrollModal('end'); await shot('a-profile-agreed'); await closeModal();
          await go('drivers', { tab: 'market' }); b.marketStrip = await page.evaluate(() => [...document.querySelectorAll('.drivers-issue')].map((e) => e.textContent.replace(/\s+/g, ' ').trim()));
          // Change opens the choice again; then the card button agrees directly
          await page.waitForTimeout(3200); await go('drivers', { tab: 'lineup' });
          b.changed = await cardBtn('^Change$'); b.afterChange = await badge(); b.cardReopened = await card();
          b.fromCard = await cardBtn('^Let him retire$'); b.afterCard = { ...(await badge()), toast: await toasts() }; b.cardAgain = await card();
          // the inbox link still opens the dialog, now without the retire button (he is agreed) until Change
          await go('drivers', { tab: 'market', kind: 'retired', back: 'alonso' }); await page.waitForTimeout(500); b.linked = await btnKinds(); await closeModal();
        }
        const lead = () => page.evaluate(() => { const c = document.querySelector('.staff-lead'); if (!c) return null; const k = c.getBoundingClientRect();
          return { text: c.textContent.replace(/\s+/g, ' ').trim(), width: Math.round(k.width), cells: [...c.querySelectorAll('.staff-lead-cell')].map((e) => { const q = e.getBoundingClientRect(); return `${Math.round(q.width)}x${Math.round(q.height)}`; }),
            buttons: [...c.querySelectorAll('.btn')].map((x) => { const q = x.getBoundingClientRect(); return `${x.textContent.trim()} [${[...x.classList].filter((z) => /^btn-/.test(z)).join(' ')}]${x.disabled ? ' (off)' : ''}${q.left >= k.left - 1 && q.right <= k.right + 1 ? '' : ' (OUTSIDE CARD)'}`; }) }; });
        const leadBtn = async (re) => { const ok = await page.evaluate((r) => { const x = [...document.querySelectorAll('.staff-lead .btn')].find((k) => new RegExp(r).test(k.textContent.trim())); if (!x || x.disabled) return false; x.click(); return true; }, re); await page.waitForTimeout(700); return ok; };
        const pick = () => page.evaluate(() => { const p = document.querySelector('.staff-role-pick'); if (!p) return null; const seg = p.querySelector('.is-seg'), sel = p.querySelector('.is-sel'); const vis = (e) => e && getComputedStyle(e).display !== 'none';
          const q = seg.getBoundingClientRect(), m = document.querySelector('.main').getBoundingClientRect(); return { seg: vis(seg), sel: vis(sel), fits: !vis(seg) || (q.right <= m.right + 1 && seg.scrollWidth <= seg.clientWidth + 1), options: [...seg.querySelectorAll('.seg-opt')].map((e) => e.textContent.trim()) }; });
        const stats = () => page.evaluate(async () => { const P = await import('/js/mgr/people.js'), s = window.__state; const t = s.teams[s.teamId]; return { post: P.postOf(s), tp: t.staff.tp, td: t.staff.td, cash: t.finance.cash, steps: s.people.steps || null, v: s.people.v, issues: P.lineupIssues(s).filter((x) => x.screen === 'staff').map((x) => x.text) }; });
        if (ONLY.includes('b')) {
          const b = {}; st.b = b;
          // 1. the user's career: chief executive with Adrian Newey
          await open('screen=staff&fixture=fm_people_dept-u15-winter&tab=team');
          b.user = await stats(); b.userLead = await lead(); b.userAudit = await audit(); await shot('b-lead-newey');
          await scrollTo('.staff-lead', 'start'); await shot('b-lead-newey-card');
          await go('staff', { tab: 'all' }); b.allRows = await rowsText(); b.allAudit = await audit(); await shot('b-all'); await page.evaluate(() => { const m = document.querySelector('.main'); m.scrollTop = m.scrollHeight; window.scrollTo(0, document.body.scrollHeight); }); await shot('b-all-end');
          await go('staff', { tab: 'retired' }); b.retiredUser = (await rowsText()).slice(0, 8); b.retiredUserAudit = await audit(); await shot('b-retired-user');
          await go('inbox', {}); b.inbox = await page.evaluate(() => { const s = window.__state; const m = s.inbox.find((x) => /^You are chief executive/.test(x.title)); return m ? { title: m.title, body: m.body, from: m.from, link: m.link, first: s.inbox.indexOf(m), read: !!m.read } : null; }); await shot('b-inbox');
          await go('staff', { tab: 'team' });
          // take the role yourself: the question, then yes
          b.takeAsked = await leadBtn('^Take the role yourself$'); await page.waitForTimeout(600); b.takeDlg = await modal(); b.takeButtons = await btnKinds(); b.takeAudit = await audit(); await shot('b-take');
          b.takeYes = await inModal('^Take the role'); await page.waitForTimeout(700); b.afterTake = { ...(await stats()), toast: await toasts(), lead: await lead() }; await shot('b-after-take');
          // 2. the same save where the player holds both roles
          await open('screen=staff&fixture=fm_people_dept-u15-both&tab=team');
          b.both = await stats(); b.bothLead = await lead(); b.bothAudit = await audit(); await shot('b-lead-both');
          b.toMarket = await leadBtn('^Appoint a team principal$'); b.pick = await pick(); b.marketRows = await rowsText(); b.marketAudit = await audit(); await shot('b-market-tp');
          await go('staff', { tab: 'market', role: 'all' }); b.pickAll = await pick(); b.marketAllAudit = await audit(); await shot('b-market-all');
          await go('staff', { tab: 'market', role: 'tp' });
          // a free principal: talks to the signature
          const free = await page.evaluate(async () => { const P = await import('/js/mgr/people.js'); const r = P.principalMarket(window.__state).filter((x) => x.kind === 'free' && x.ok)[0]; return r ? r.name : null; }); b.free = free;
          if (free) { b.talksOpened = await rowAct(free, '^Open talks$'); await page.waitForTimeout(900); b.talks = await modal(); b.talksAudit = await audit(); await shot('b-talks'); await closeModal(); }
          b.profOpened = await rowOpen((await page.evaluate(async () => { const P = await import('/js/mgr/people.js'); const r = P.principalMarket(window.__state).filter((x) => x.kind === 'contracted')[0]; return r ? r.name : ''; }))); await page.waitForTimeout(900); b.prof = await modal(); b.profAudit = await audit(); await shot('b-profile-rival'); await closeModal();
          // the retired list: Newey under both posts, Briatore as team principal
          await go('staff', { tab: 'retired' }); b.retired = (await rowsText()).filter((t) => /Newey|Briatore|Horner|Steiner/.test(t)); b.retiredAudit = await audit(); await shot('b-retired');
          b.neweyOpened = await rowAct('Adrian Newey', '^Bring back$'); await page.waitForTimeout(900); b.newey = await modal(); b.neweyButtons = await btnKinds(); b.neweyAudit = await audit(); await shot('b-newey-tp'); await scrollModal('end'); await shot('b-newey-tp-b');
          b.neweyTd = await inModal('^Technical director'); await page.waitForTimeout(500); b.neweyAsTd = await modal(); await shot('b-newey-td');
          b.neweyBack = await inModal('^Team principal'); await page.waitForTimeout(400);
          b.neweySigned = await inModal('^(Bring back|Sign|Appoint)'); await page.waitForTimeout(800); b.afterNewey = { ...(await stats()), toast: await toasts(), modalClosed: !(await modal()) };
          await go('staff', { tab: 'team' }); b.neweyLead = await lead(); await shot('b-lead-after-newey');
          // 3. a new career: the role choice
          await open('screen=newgame'); b.ngIntro = await page.evaluate(() => (document.querySelector('.ng-intro') || {}).textContent || null); b.ngAudit0 = await audit(); await shot('b-newgame-you');
          await page.evaluate(() => { const i = document.querySelector('.ng-step input'); i.value = 'Alex Morgan'; i.dispatchEvent(new Event('input', { bubbles: true })); }); await page.waitForTimeout(200);
          const next = async () => { await page.evaluate(() => { const x = [...document.querySelectorAll('.btn')].find((k) => /^(Choose a team|Career settings)$/.test(k.textContent.trim())); if (x) x.click(); }); await page.waitForTimeout(700); };
          await next(); await page.evaluate(() => { const x = document.querySelector('.ng-team[data-team="mclaren"]'); if (x) x.click(); }); await page.waitForTimeout(500);
          b.ngTeam = await page.evaluate(() => [...document.querySelectorAll('.ng-detail .kv > *, .ng-detail dl > *')].map((e) => e.textContent.replace(/\s+/g, ' ').trim()).slice(-6)); b.ngAudit1 = await audit(); await scrollTo('.ng-detail .kv, .ng-detail dl', 'center'); await shot('b-newgame-team');
          await next(); b.ngRole = await page.evaluate(() => [...document.querySelectorAll('.post-opt')].map((e) => `${e.textContent.replace(/\s+/g, ' ').trim()}${e.classList.contains('on') ? ' (on)' : ''}`)); b.ngAudit2 = await audit(); await shot('b-newgame-role');
          await page.evaluate(() => { const x = document.querySelector('.post-opt[data-post="ceo"]'); x.scrollIntoView({ block: 'center' }); x.click(); }); await page.waitForTimeout(300);
          b.ngSummary = await page.evaluate(() => (document.querySelector('.ng-summary') || {}).textContent.replace(/\s+/g, ' ').trim()); await scrollTo('.ng-summary', 'end'); await shot('b-newgame-role-ceo');
        }
        if (ONLY.includes('c')) {
          // the small things: the way from Drivers to the leadership list, the final seasons dialog, the season-end pill once his retirement is agreed
          const c = (out.steps.c = {});
          await open('screen=drivers&fixture=fm_people_dept-u15-winter&tab=paddock'); c.audit = await audit(); await shot('c-drivers-all');
          c.link = await page.evaluate(() => { const x = [...document.querySelectorAll('.btn')].find((k) => /^Who leads each team$/.test(k.textContent.trim())); if (!x) return false; x.click(); return true; }); await page.waitForTimeout(800);
          c.landed = await page.evaluate(() => ({ tab: (document.querySelector('.tabs .on, .tab.on, [role=tab][aria-selected=true]') || {}).textContent || null, rows: document.querySelectorAll('.staff-all').length })); await shot('c-staff-all');
          await open('screen=staff&fixture=fm_people_dept-u15-both&tab=retired'); await rowAct('Adrian Newey', '^Bring back$'); await page.waitForTimeout(900); c.newey = (await modal()).text; await scrollModal('end'); await shot('c-newey-title');
          await open('screen=seasonend&fixture=fm_people_dept-u15-winter&tab=contracts');
          c.pillBefore = await page.evaluate(() => [...document.querySelectorAll('.pill')].map((x) => x.textContent.trim()).filter((t) => /Retir/.test(t)));
          c.agreed = await page.evaluate(async () => { const P = await import('../js/mgr/people.js'); return P.letRetire(window.__state, 'alonso'); });
          await go('seasonend', { tab: 'review' }); await go('seasonend', { tab: 'contracts' });
          c.pillAfter = await page.evaluate(() => [...document.querySelectorAll('.pill')].map((x) => `${x.textContent.trim()} [${x.className}]`).filter((t) => /Retir/.test(t)));
          c.cardSub = await page.evaluate(() => [...document.querySelectorAll('.card')].map((k) => (k.querySelector('.card-head, header') || k).textContent.replace(/\s+/g, ' ').trim().slice(0, 40)).filter((t) => /^Drivers/.test(t)));
          c.pillAudit = await audit(); await page.evaluate(() => { const x = [...document.querySelectorAll('.pill')].find((k) => /Retires/.test(k.textContent)); if (x) x.scrollIntoView({ block: 'center' }); }); await shot('c-seasonend-pill');
          await go('seasonend', { tab: 'plan' }); c.plan = await page.evaluate(() => [...document.querySelectorAll('.se-task')].slice(0, 2).map((k) => k.textContent.replace(/\s+/g, ' ').trim().slice(0, 160))); await shot('c-seasonend-plan');
          c.morale = await page.evaluate(async () => { const P = await import('../js/mgr/people.js'); return P.moraleBreakdown(window.__state, 'alonso'); });
        }
        if (ONLY.includes('d')) {
          // careers with a 12th team (fixtures saved before Update 15): the player's own team, and a rival's
          const d = (out.steps.d = {});
          await open('screen=staff&fixture=twelve-player-midseason&tab=team'); d.own = await stats(); d.ownLead = await lead(); d.ownAudit = await audit(); await shot('d-t12-own-lead');
          await go('staff', { tab: 'all' }); d.ownAll = await rowsText(); d.ownAllAudit = await audit(); await scrollTo('.staff-all', 'center'); await shot('d-t12-own-all');
          await go('staff', { tab: 'market', role: 'tp' }); d.ownMarket = (await rowsText()).length; d.ownMarketAudit = await audit();
          await go('staff', { tab: 'retired' }); d.ownRetiredAudit = await audit();
          await open('screen=staff&fixture=twelve-rival-midseason&tab=all'); d.rival = await stats(); d.rivalAll = await rowsText(); d.rivalAudit = await audit(); await page.evaluate(() => { const x = [...document.querySelectorAll('.staff-all')].pop(); if (x) x.scrollIntoView({ block: 'end' }); }); await shot('d-t12-rival-all');
        }
      } catch (e) { out.failed = String(e && e.stack ? e.stack : e).slice(0, 600); }
      out.errors = errors;
      console.log(JSON.stringify(out));
      await ctx.close();
    }
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
