// fm_people_dept, Update 14 (final seasons): the Drivers and Staff screens with retired and retiring people.
//   winter   a copy of the user's career (read only, /tmp/cur2.json): Aston Martin on 6 December 2027, Alonso retiring, Newey retired
//   spring   the same career played on to the 2028 pre-season with nothing done: Alonso has retired, Bearman has his seat
// usage: NODE_PATH=/home/user/node_modules flock -w 900 /tmp/fm-dom.lock timeout 900 node dev/fm_people_dept-u14.cjs [WxH ...] [--only=winter,spring]
// Shots go to dev/shots/fm_people_dept-u14-<WxH>-<name>.png. Prints one JSON line per size with what the page said at every step.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'];
const sizes = process.argv.slice(2).filter((a) => /^\d+x\d+$/.test(a));
const ONLY = ((process.argv.find((a) => a.startsWith('--only=')) || '--only=winter,spring').slice(7)).split(',');
const SAVE = (process.argv.find((a) => a.startsWith('--save=')) || '--save=/tmp/cur2.json').slice(7);
const ROOT = path.resolve(__dirname, '..');
const u3 = fs.readFileSync(path.join(__dirname, 'fm_people_dept-u3.cjs'), 'utf8');
const AUDIT = u3.slice(u3.indexOf('function audit() {'), u3.indexOf('\nconst nav = '));

async function fixtures() {
  const out = {}; if (!fs.existsSync(SAVE)) return out;
  const raw = fs.readFileSync(SAVE, 'utf8'), j = JSON.parse(raw), text = j.state ? JSON.stringify(j.state) : raw;
  out.winter = text;
  if (ONLY.includes('spring')) {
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
      for (const k of Object.keys(fx)) await page.route(`**/dev/fixtures/fm_people_dept-u14-${k}.json`, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: fx[k] }));
      const out = { size, steps: {} }; const st = out.steps;
      const settle = async () => { await page.evaluate(() => Promise.all([...document.images].filter((i) => { if (i.complete) return false; if (i.loading !== 'lazy') return true; const r = i.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight && r.width > 0; }).map((i) => new Promise((r) => { i.onload = i.onerror = r; setTimeout(r, 4000); })))); await page.waitForTimeout(150); };
      const shot = async (name) => { await settle(); await page.screenshot({ path: `dev/shots/fm_people_dept-u14-${size}-${name}.png`, timeout: 60000 }); };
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
      const act = size === '869x554';      // the confirming clicks are made once, at this size

      try {
        if (ONLY.includes('winter')) {
          const b = {}; st.winter = b;
          await open('screen=drivers&fixture=fm_people_dept-u14-winter&tab=market');
          b.state = await page.evaluate(async () => { const P = await import('/js/mgr/people.js'), s = window.__state; return { date: s.date, team: s.teamId, v: s.people.v, hamilton: s.drivers.hamilton.rating.overall, hynes: s.staff['marc-hynes'].rating.overall, drivers: P.comebackMarket(s).map((r) => `${r.id} ${r.kind} ${r.ok}`), staff: P.staffComebackMarket(s).map((r) => `${r.id} ${r.role} ${r.ok}`), note: (s.inbox.find((m) => m.title === 'Final seasons') || {}).body }; });
          b.strip = await page.evaluate(() => { const e = document.querySelector('.drivers-issue.is-info'); return e && e.textContent.replace(/\s+/g, ' ').trim(); });
          b.marketAudit = await audit(); await shot('market');
          await go('drivers', { tab: 'market', kind: 'retired' });
          b.rows = await rowsText(); b.retiredAudit = await audit(); await shot('retired');
          if (await page.evaluate(() => { const m = document.querySelector('.main'); return m.scrollHeight > m.clientHeight + 40 || document.documentElement.scrollHeight > innerHeight + 40; })) { await page.evaluate(() => { const r = [...document.querySelectorAll('.main tr, .main .drivers-mrow')].pop(); if (r) r.scrollIntoView({ block: 'end' }); }); b.retiredEndAudit = await audit(); await shot('retired-b'); }
          // Alonso, own driver, retiring
          b.alonsoOpened = await rowAct('Alonso', '^Ask to race on$'); b.alonso = await modal(); b.alonsoAudit = await audit(); await shot('dlg-alonso');
          const pa = await scrollModal('end'); b.alonsoScroll = pa; if (pa && pa.height > pa.view + 1) { await shot('dlg-alonso-b'); await scrollModal(0); }
          b.two = await inModal('^2 seasons'); b.pickHam = await inModal('^Lewis Hamilton'); b.alonsoHam = await modal(); b.alonsoHamAudit = await audit(); await scrollModal('end'); await shot('dlg-alonso-hamilton'); await closeModal();
          // Hulkenberg, a rival's driver, retiring: race seat or reserve
          b.hulkOpened = await rowAct('lkenberg', '^Ask to race on$'); b.hulk = await modal(); b.hulkAudit = await audit(); await shot('dlg-hulkenberg');
          b.hulkRes = await inModal('^Reserve'); b.hulkReserve = await modal(); await scrollModal('end'); await shot('dlg-hulkenberg-reserve'); await closeModal();
          // Ricciardo, retired after 2024
          b.ricOpened = await rowAct('Ricciardo', '^Bring back$'); b.ric = await modal(); b.ricAudit = await audit(); await shot('dlg-ricciardo'); await scrollModal('end'); await shot('dlg-ricciardo-b'); await closeModal();
          // his profile, from the row
          b.profOpened = await rowOpen('Ricciardo'); b.prof = await modal(); b.profAudit = await audit(); await shot('profile-ricciardo'); await scrollModal('end'); await shot('profile-ricciardo-b');
          b.profToDialog = await inModal('^Bring back$'); await page.waitForTimeout(500); b.profDialog = ((await modal()) || {}).text; await closeModal();
          // the line-up: Alonso's card leads to the same dialog
          await go('drivers', { tab: 'lineup' });
          b.card = await page.evaluate(() => { const c = document.querySelector('[data-driver="alonso"]'); if (!c) return null; c.querySelector('.drivers-foot').scrollIntoView({ block: 'end' }); return [...c.querySelectorAll('.drivers-foot .btn')].map((x) => `${x.textContent.trim()}${x.disabled ? ' (off)' : ''}`); });
          b.cardAudit = await audit(); await shot('card-alonso');
          // the inbox link opens the dialog
          await go('drivers', { tab: 'market', kind: 'retired', back: 'alonso' }); await page.waitForTimeout(500);
          b.linked = ((await modal()) || {}).text;
          if (act) {
            b.pickBearman = await inModal('^Oliver Bearman'); await inModal('^2 seasons'); b.before = await modal(); await scrollModal('end'); await shot('dlg-alonso-confirm');
            const cash0 = await page.evaluate(() => window.__state.teams[window.__state.teamId].finance.cash);
            b.agreed = await inModal('^Agree$'); await page.waitForTimeout(600);
            b.done = await page.evaluate((c0) => { const s = window.__state, d = s.drivers.alonso; return { modalClosed: !document.querySelector('.modal'), next: d.next, final: d.final, retiring: !!d.retiring, bearmanNext: s.drivers.bearman.next, paid: c0 - s.teams[s.teamId].finance.cash }; }, cash0);
            b.toast = await toasts(); b.rowsAfter = (await rowsText()).filter((t) => /Alonso/.test(t));
            await page.waitForTimeout(3600); await go('drivers', { tab: 'lineup' });
            await scrollTo('[data-driver="alonso"] .drivers-foot', 'end'); b.cardAfter = await page.evaluate(() => { const c = document.querySelector('[data-driver="alonso"]'); return { pills: [...c.querySelectorAll('.pill')].map((x) => x.textContent.trim()), buttons: [...c.querySelectorAll('.drivers-foot .btn')].map((x) => `${x.textContent.trim()}${x.disabled ? ' (off)' : ''}`) }; });
            b.cardAfterAudit = await audit(); await shot('card-alonso-done');
            await scrollTo('.drivers-plan', 'center'); b.plan = await page.evaluate(() => [...document.querySelectorAll('.drivers-slot')].map((x) => x.textContent.replace(/\s+/g, ' ').trim())); await shot('plan-done');
          } else await closeModal();

          // ---- staff ----
          await go('staff', { tab: 'retired' });
          b.staffRows = await page.evaluate(() => [...document.querySelectorAll('.main .card')].map((c) => c.textContent.replace(/\s+/g, ' ').trim().slice(0, 420)));
          b.staffAudit = await audit(); await shot('staff-retired');
          await page.evaluate(() => { const c = [...document.querySelectorAll('.main .card')].pop(); if (c) c.scrollIntoView({ block: 'end' }); }); b.staffEndAudit = await audit(); await shot('staff-retired-b');
          await page.evaluate(() => { const c = [...document.querySelectorAll('.main .card')][2]; if (c) c.scrollIntoView({ block: 'center' }); }); await shot('staff-retired-c');
          b.brOpened = await rowOpen('Flavio Briatore'); b.briatore = await modal(); b.briatoreAudit = await audit(); await shot('profile-briatore'); await closeModal();
          b.neweyOpened = await rowAct('Adrian Newey', '^Bring back$'); b.newey = await modal(); b.neweyAudit = await audit(); await shot('dlg-newey');
          const pn = await scrollModal('end'); b.neweyScroll = pn; if (pn && pn.height > pn.view + 1) { await shot('dlg-newey-b'); await scrollModal(0); }
          await closeModal();
          b.sladeOpened = await rowAct('Mark Slade', '^Bring back$'); b.slade = await modal(); b.sladeAudit = await audit(); await shot('dlg-slade'); await scrollModal('end'); await shot('dlg-slade-b'); await closeModal();
          b.neweyProfOpened = await rowOpen('Adrian Newey'); b.neweyProf = await modal(); b.neweyProfAudit = await audit(); await shot('profile-newey'); await closeModal();
          // the inbox link of a retirement
          await go('staff', { back: 'adrian-newey' }); await page.waitForTimeout(500); b.staffLinked = ((await modal()) || {}).text;
          if (act) {
            const cash0 = await page.evaluate(() => window.__state.teams[window.__state.teamId].finance.cash);
            b.appointed = await inModal('^Appoint Newey$'); await page.waitForTimeout(600);
            b.staffDone = await page.evaluate((c0) => { const s = window.__state, p = s.staff['adrian-newey']; return { modalClosed: !document.querySelector('.modal'), td: s.teams[s.teamId].staff.td, role: p.role, overall: p.rating.overall, end: p.end, fin: p.fin, salary: p.salary, paid: c0 - s.teams[s.teamId].finance.cash, cardile: s.staff['enrico-cardile'].st }; }, cash0);
            b.staffToast = await toasts(); await page.waitForTimeout(3600);
            await go('staff', { tab: 'team' });
            await scrollTo('[data-staff="adrian-newey"]', 'start'); b.neweyCard = await page.evaluate(() => { const c = document.querySelector('[data-staff="adrian-newey"]'); return c && { text: c.textContent.replace(/\s+/g, ' ').trim().slice(0, 300), buttons: [...c.querySelectorAll('.btn')].map((x) => `${x.textContent.trim()}${x.disabled ? ' (off)' : ''}`) }; });
            b.neweyCardAudit = await audit(); await shot('card-newey');
            b.addOpened = await page.evaluate(() => { const c = document.querySelector('[data-staff="adrian-newey"]'); const x = c && [...c.querySelectorAll('.btn')].find((k) => /^Add a season$/.test(k.textContent.trim())); if (!x || x.disabled) return false; x.click(); return true; }); await page.waitForTimeout(600);
            b.add = await modal(); b.addAudit = await audit(); await shot('dlg-newey-extend'); await closeModal();
          } else await closeModal();
        }
        if (ONLY.includes('spring') && fx.spring) {
          const b = {}; st.spring = b;
          await open('screen=drivers&fixture=fm_people_dept-u14-spring&tab=market');
          await go('drivers', { tab: 'market', kind: 'retired' });
          b.state = await page.evaluate(() => { const s = window.__state; return { date: s.date, phase: s.phase, drivers: s.teams[s.teamId].drivers, alonso: s.drivers.alonso.role, hamilton: s.drivers.hamilton.rating.overall }; });
          b.rows = await rowsText(); b.audit = await audit(); await shot('spring-retired');
          b.opened = await rowAct('Alonso', '^Bring back$'); b.alonso = await modal(); b.alonsoAudit = await audit(); await shot('spring-dlg-alonso');
          const pa = await scrollModal('end'); b.scroll = pa; if (pa && pa.height > pa.view + 1) { await shot('spring-dlg-alonso-b'); await scrollModal(0); }
          if (act) {
            b.pick = await inModal('^Oliver Bearman'); b.picked = await modal(); await scrollModal('end'); await shot('spring-dlg-alonso-confirm');
            b.signed = await inModal('^Sign Alonso$'); await page.waitForTimeout(600);
            b.done = await page.evaluate(() => { const s = window.__state, d = s.drivers.alonso; return { modalClosed: !document.querySelector('.modal'), drivers: s.teams[s.teamId].drivers, reserve: s.teams[s.teamId].reserve, role: d.role, end: d.contract && d.contract.end, final: d.final, bearman: s.drivers.bearman.role }; });
            b.toast = await toasts(); await page.waitForTimeout(3600); await go('drivers', { tab: 'lineup' });
            await scrollTo('[data-driver="alonso"] .drivers-foot', 'end'); b.card = await page.evaluate(() => { const c = document.querySelector('[data-driver="alonso"]'); return c && { pills: [...c.querySelectorAll('.pill')].map((x) => x.textContent.trim()), buttons: [...c.querySelectorAll('.drivers-foot .btn')].map((x) => `${x.textContent.trim()}${x.disabled ? ' (off)' : ''}`) }; });
            b.cardAudit = await audit(); await shot('spring-card-alonso');
            b.addOpened = await page.evaluate(() => { const c = document.querySelector('[data-driver="alonso"]'); const x = c && [...c.querySelectorAll('.drivers-foot .btn')].find((k) => /^Add a season$/.test(k.textContent.trim())); if (!x || x.disabled) return false; x.click(); return true; }); await page.waitForTimeout(600);
            b.add = await modal(); b.addAudit = await audit(); await shot('spring-dlg-extend'); await closeModal();
          } else await closeModal();
        }
      } catch (e) { out.failed = String(e && e.stack ? e.stack : e).slice(0, 600); }
      out.errors = errors;
      console.log(JSON.stringify(out));
      await ctx.close();
    }
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
