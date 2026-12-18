// fm_people_dept, Update 13 (driver market): the Drivers screen with ties, call-ups and an approach from a rival.
//   ferrari  a Ferrari career at the opening of the market: "Tied to your team" (Bearman, Camara) and the Call up dialog, confirmed once
//   redbull  the sister team: Racing Bulls drivers, the "When" choice and who goes down
//   haas     a team that holds someone else's driver: Bearman's card names Ferrari's claim and the fee
//   offer    a rival's approach for one of the player's drivers: the offer card, the three answers and what they do
//   user     a copy of the user's career (read only): ties arrive by migration, nobody moves, the profile names the tie
//   callup   the fixture file dev/fixtures/fm_people_dept-u13-callup.json (Ferrari, Hamilton retiring, a seat open for 2027): the paid call-up
//            of Bearman for next season. --write-fixture writes that file again from a fresh career (seed 26) and exits.
// usage: NODE_PATH=/home/user/node_modules flock -w 900 /tmp/fm-dom.lock timeout 900 node dev/fm_people_dept-u13.cjs [WxH ...] [--only=ferrari,offer]
// Shots go to dev/shots/fm_people_dept-u13-<WxH>-<name>.png. Prints one JSON line per size with what the page said at every step.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'];
const sizes = process.argv.slice(2).filter((a) => /^\d+x\d+$/.test(a));
const ONLY = ((process.argv.find((a) => a.startsWith('--only=')) || '--only=ferrari,redbull,haas,offer,user,callup').slice(7)).split(',');
const SAVE = (process.argv.find((a) => a.startsWith('--save=')) || '--save=/tmp/u10/save-TEST0001.json').slice(7);
const ROOT = path.resolve(__dirname, '..');
const CALLUP = path.join(ROOT, 'dev', 'fixtures', 'fm_people_dept-u13-callup.json');
const u3 = fs.readFileSync(path.join(__dirname, 'fm_people_dept-u3.cjs'), 'utf8');
const AUDIT = u3.slice(u3.indexOf('function audit() {'), u3.indexOf('\nconst nav = '));

// Careers played by the game itself up to the opening of the driver market (car and commercial run by autoManage, no driver decisions).
async function fixtures() {
  const G = await import(path.join(ROOT, 'js/mgr/game.js')), P = await import(path.join(ROOT, 'js/mgr/people.js')), S = await import(path.join(ROOT, 'js/mgr/services.js'));
  const car = await import(path.join(ROOT, 'js/mgr/car.js')), com = await import(path.join(ROOT, 'js/mgr/commercial.js')), SE = await import(path.join(ROOT, 'js/data/season.js'));
  const play = (teamId) => {
    SE.unregisterTeam();
    const st = G.newGame({ manager: { name: 'Team Principal', cc: 'gb', background: 'racer' }, teamId, seed: 26 });
    for (let g = 0; g < 2000; g++) {
      if (st.phase === 'season' && S.seasonProgress(st) >= 0.4 && !st.weekend) break;
      const r = G.advance(st, { maxDays: 7 }); car.autoManage(st); com.autoManage(st);
      for (const m of st.inbox) m.read = true;
      if (r.stop === 'weekend') { const w = G.weekend(st); for (const x of w.sessions) if (x.status !== 'done') G.simSession(st, x.id, { engine: 'fast' }); G.finishWeekend(st); }
    }
    return st;
  };
  const out = {};
  for (const t of ['ferrari', 'redbull', 'haas']) if (ONLY.includes(t)) out[t] = G.serialize(play(t));
  if (ONLY.includes('offer')) {
    // The approach as the market makes it. In 2026 no driver under contract is at the standard of a bigger team with a seat to fill,
    // so the fixture sets the case up (Hamilton retires, Sainz has grown two points) and lets the rival's own market step make the offer.
    const st = play('williams'), d = st.drivers.sainz;
    st.drivers.hamilton.retiring = true; st.drivers.hamilton.contract.end = st.season;
    for (const k of Object.keys(d.rating)) d.rating[k] = Math.min(99, d.rating[k] + 2);
    for (let i = 0; i < 12 && !P.offers(st).length; i++) P.aiMarketStep(st);
    if (!P.offers(st).length) { const terms = P.standardTerms(st, d, 'ferrari', 'race'); P.pushOffer(st, d, 'ferrari', { fee: Math.round(P.buyoutFor(st, d.id) * 0.75 / 50e3) * 50e3, salary: terms.salary, end: st.season + terms.years }); console.error('offer fixture: pushed by hand'); }
    out.offer = G.serialize(st);
  }
  if (process.argv.includes('--write-fixture')) {
    // Ferrari at the opening of the market with a seat coming free: Hamilton has announced that he stops, Bearman races for Haas to 2027.
    const st = play('ferrari'), ham = st.drivers.hamilton; ham.retiring = true; ham.contract.end = st.season;      // as the game announces a retirement
    S.inbox(st, { from: 'Driver management', cat: 'people', decision: true, title: `${ham.name} will retire`, body: `${ham.name} has decided to stop at the end of the season. You need a replacement for ${st.season + 1}.`, link: { screen: 'drivers', params: { tab: 'market' } } });
    const info = P.callUpInfo(st, 'bearman', 'ferrari', { start: 'next' });
    fs.writeFileSync(CALLUP, G.serialize(st));
    console.log(JSON.stringify({ wrote: path.relative(ROOT, CALLUP), bytes: fs.statSync(CALLUP).size, date: st.date, ok: info.ok, start: info.start, fee: info.fee, salary: info.terms && info.terms.salary, end: info.terms && info.terms.end }));
  }
  SE.unregisterTeam();
  return out;
}

(async () => {
  const fx = await fixtures();
  if (process.argv.includes('--write-fixture')) return;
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
      await page.route('**/dev/fixtures/fm_people_dept-u13-user.json', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: fs.readFileSync(SAVE) }));
      for (const k of Object.keys(fx)) await page.route(`**/dev/fixtures/fm_people_dept-u13-${k}.json`, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: fx[k] }));
      const out = { size, steps: {} }; const st = out.steps;
      const settle = async () => { await page.evaluate(() => Promise.all([...document.images].filter((i) => { if (i.complete) return false; if (i.loading !== 'lazy') return true; const r = i.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight && r.width > 0; }).map((i) => new Promise((r) => { i.onload = i.onerror = r; setTimeout(r, 3000); })))); await page.waitForTimeout(350); };
      const shot = async (name) => { await settle(); await page.screenshot({ path: `dev/shots/fm_people_dept-u13-${size}-${name}.png`, timeout: 60000 }); };
      const go = async (screen, params) => { await page.evaluate(([s, p]) => window.__shell.nav(s, p), [screen, params]); await page.waitForTimeout(600); };
      const audit = async () => { await page.waitForFunction(() => { const m = [...document.querySelectorAll('.modal')].pop(); return !m || (getComputedStyle(m).transform === 'none' && +getComputedStyle(m.parentElement).opacity > 0.99); }, null, { timeout: 5000 }).catch(() => {}); await settle(); return (await page.evaluate(`(${AUDIT})()`)).filter((f) => !/h1\.page-title/.test(f)); };
      const scrollTo = (sel, block = 'start') => page.evaluate(([s, b]) => { const el = document.querySelector(s); if (!el) return false; el.scrollIntoView({ block: b }); return true; }, [sel, block]);
      const scrollModal = (y) => page.evaluate((v) => { const m = [...document.querySelectorAll('.modal-body')].pop(); if (!m) return null; m.scrollTop = v === 'end' ? m.scrollHeight : v; return { top: m.scrollTop, height: m.scrollHeight, view: m.clientHeight }; }, y);
      const open = async (url) => { await page.goto(`http://localhost:8801/dev/screen.html?${url}&nogl=1`, { waitUntil: 'load', timeout: 60000 }); await page.waitForFunction(() => window.__ready === true, null, { timeout: 60000 }); await page.waitForTimeout(700); };
      const modal = () => page.evaluate(() => { const m = [...document.querySelectorAll('.modal')].pop(); if (!m) return null; const b = m.querySelector('.modal-body'), r = m.getBoundingClientRect();
        return { inWindow: r.top >= 0 && r.bottom <= innerHeight + 1 && r.left >= 0 && r.right <= innerWidth + 1, body: `${b.scrollHeight}/${b.clientHeight}`,
          text: m.textContent.replace(/\s+/g, ' ').trim().slice(0, 1100), notes: [...m.querySelectorAll('.note, .drivers-claim')].map((e) => e.textContent.trim()),
          options: [...m.querySelectorAll('.seg-opt, .segmented button, .drivers-opt')].map((e) => `${e.textContent.replace(/\s+/g, ' ').trim()}${e.matches('.is-on, [aria-pressed=true], [aria-checked=true], .on, .active') ? ' (on)' : ''}`),
          buttons: [...m.querySelectorAll('.btn')].map((e) => `${e.textContent.trim()}${e.disabled ? ' (off)' : ''}`) }; });
      const tiedCard = () => page.evaluate(() => { const c = [...document.querySelectorAll('.card')].find((x) => /Tied to your team/.test(x.textContent)); if (!c) return null; c.scrollIntoView({ block: 'start' });
        return { rows: [...c.querySelectorAll('.drivers-mrow')].map((r) => r.textContent.replace(/\s+/g, ' ').trim()), buttons: [...c.querySelectorAll('.btn')].map((b) => `${b.textContent.trim()}${b.disabled ? ' (off)' : ''}`) }; });
      const callUpOf = (name) => page.evaluate((n) => { const c = [...document.querySelectorAll('.card')].find((x) => /Tied to your team/.test(x.textContent)); const row = c && [...c.querySelectorAll('.drivers-mrow')].find((r) => r.textContent.includes(n)); const b = row && [...row.querySelectorAll('.btn')].find((x) => /Call up/.test(x.textContent)); if (!b) return false; b.scrollIntoView({ block: 'center' }); b.click(); return true; }, name);
      const closeModal = async () => { await page.evaluate(() => { const m = [...document.querySelectorAll('.modal')].pop(); const b = m && [...m.querySelectorAll('.btn')].find((x) => /^(Cancel|Close|No|Not now)$/.test(x.textContent.trim())); if (b) b.click(); }); await page.waitForTimeout(400); if (await page.evaluate(() => !!document.querySelector('.modal'))) { await page.keyboard.press('Escape'); await page.waitForTimeout(400); } };
      const clickIn = async (scope, re) => { await page.locator(`${scope} .btn`, { hasText: re }).first().click({ timeout: 5000 }); await page.waitForTimeout(600); };

      // where the Ties line and the profile's buttons are: the value under its label and left aligned, every button inside the window
      const profileGeo = () => page.evaluate(() => { const m = [...document.querySelectorAll('.modal')].pop(); if (!m) return null; const t = m.querySelector('.drivers-ties'), l = t && t.querySelector('span'), v = t && t.querySelector('p');
        const r = (e) => { const b = e.getBoundingClientRect(); return { x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height) }; };
        const btns = [...m.querySelectorAll('.modal-actions .btn')].map((b) => { const q = b.getBoundingClientRect(); return { label: b.textContent.trim(), off: b.disabled, y: Math.round(q.top), bottom: Math.round(q.bottom), inView: q.top >= 0 && q.bottom <= innerHeight && q.left >= 0 && q.right <= innerWidth }; });
        return { ties: t ? { label: r(l), value: r(v), text: v.textContent, align: getComputedStyle(v).textAlign, under: v.getBoundingClientRect().top >= l.getBoundingClientRect().bottom - 1, sameLeft: Math.abs(v.getBoundingClientRect().left - l.getBoundingClientRect().left) < 1 } : null, buttons: btns, inBody: m.querySelectorAll('.modal-body .drivers-actions .btn').length, window: [innerWidth, innerHeight] }; });
      const profileOf = async (last) => { await go('drivers', { tab: 'paddock' }); const ok = await page.evaluate((n) => { const el = [...document.querySelectorAll('.drivers-seat b')].find((e) => e.textContent.trim() === n); if (!el) return false; el.scrollIntoView({ block: 'center' }); el.click(); return true; }, last); await page.waitForTimeout(700); return ok; };

      try {
        if (ONLY.includes('callup') && fs.existsSync(CALLUP)) {
          const b = {}; st.callup = b;
          await open('screen=drivers&fixture=fm_people_dept-u13-callup&tab=lineup');
          b.state = await page.evaluate(async () => { const P = await import('/js/mgr/people.js'), s = window.__state, i = P.callUpInfo(s, 'bearman'); return { date: s.date, team: s.teamId, hamiltonRetiring: !!s.drivers.hamilton.retiring, ok: i.ok, starts: i.starts, fee: i.fee, salary: i.terms && i.terms.salary, end: i.terms && i.terms.end }; });
          b.tied = await tiedCard(); b.tiedAudit = await audit(); await shot('fx-tied');
          b.opened = await callUpOf('Bearman'); await page.waitForTimeout(1500);
          b.dialog = await modal(); b.dialogAudit = await audit(); await shot('fx-callup');
          const pos = await scrollModal('end'); b.dialogScroll = pos; if (pos && pos.height > pos.view + 1) await shot('fx-callup-b');
          await closeModal();
          b.profileOpened = await profileOf('Bearman'); b.profile = await modal(); b.profileGeo = await profileGeo(); b.profileAudit = await audit(); await shot('fx-profile-bearman'); await closeModal();
        }
        if (fx.ferrari) {
          const b = {}; st.ferrari = b;
          await open('screen=drivers&fixture=fm_people_dept-u13-ferrari&tab=lineup');
          b.state = await page.evaluate(async () => { const P = await import('/js/mgr/people.js'), s = window.__state; return { date: s.date, round: s.round, team: s.teamId, marketOpen: P.marketOpen(s), cash: s.teams[s.teamId].finance.cash, ties: Object.keys(s.people.ties).length, tied: P.tiedDrivers(s).map((r) => `${r.id} ${r.kind} ${r.right} ${r.info.ok ? 'fee ' + r.info.fee : r.info.reason}`) }; });
          b.topAudit = await audit(); await shot('ferrari-lineup');
          b.tied = await tiedCard(); b.tiedAudit = await audit(); await shot('tied');
          b.opened = await callUpOf('Bearman'); await page.waitForTimeout(1500);
          b.dialog = await modal(); b.dialogAudit = await audit(); await shot('callup');
          const pos = await scrollModal('end'); b.dialogScroll = pos; if (pos && pos.height > pos.view + 1) { await shot('callup-b'); await scrollModal(0); }
          // the other way for the driver who makes way
          b.pick = await page.evaluate(() => { const m = [...document.querySelectorAll('.modal')].pop(); const o = [...m.querySelectorAll('.drivers-opt')]; if (o[1]) o[1].click(); return o.map((x) => x.textContent.replace(/\s+/g, ' ').trim()); });
          await page.waitForTimeout(300); b.dialogPicked = await modal();
          if (size === '869x554') {
            await clickIn('.modal', /^\s*Call up/);
            b.done = await page.evaluate(() => { const s = window.__state, d = s.drivers.bearman; return { modalClosed: !document.querySelector('.modal'), next: d.next, cash: s.teams[s.teamId].finance.cash, haasIncome: (s.teams.haas.finance.ledger || s.teams.haas.finance.log || []).filter((x) => /Call-up fee/.test(x.label || '')).map((x) => x.amount), toast: [...document.querySelectorAll('.toast')].map((t) => t.textContent.trim()) }; });
            await page.waitForTimeout(3600);
            await scrollTo('.drivers-plan', 'center'); b.plan = await page.evaluate(() => [...document.querySelectorAll('.drivers-slot')].map((x) => x.textContent.replace(/\s+/g, ' ').trim())); await shot('callup-done');
            b.tiedAfter = await tiedCard();
          } else await closeModal();
          // the profile of a tied driver, from the All teams tab
          await go('drivers', { tab: 'paddock' });
          b.profileOpened = await page.evaluate(() => { const el = [...document.querySelectorAll('.drivers-seat b')].find((e) => e.textContent.trim() === 'Câmara'); if (!el) return false; el.scrollIntoView({ block: 'center' }); el.click(); return true; });
          await page.waitForTimeout(600); b.profile = await modal(); b.profileAudit = await audit(); await shot('profile-tied'); await closeModal();
        }
        if (fx.redbull) {
          const b = {}; st.redbull = b;
          await open('screen=drivers&fixture=fm_people_dept-u13-redbull&tab=lineup');
          // the profile of a Racing Bulls driver: a long Ties line, Call up and Race seat talks in the footer of the sheet
          b.profileOpened = await profileOf('Lawson'); b.profile = await modal(); b.profileGeo = await profileGeo(); b.profileAudit = await audit(); await shot('profile-lawson');
          await scrollModal('end'); await shot('profile-lawson-b'); await closeModal(); await go('drivers', { tab: 'lineup' });
          b.tied = await tiedCard(); b.tiedAudit = await audit(); await shot('sister-tied');
          const name = await page.evaluate(() => window.__state.drivers[window.__state.teams.racingbulls.drivers[0]].last);
          b.opened = await callUpOf(name); await page.waitForTimeout(700);
          b.dialog = await modal(); b.dialogAudit = await audit(); await shot('sister-callup');
          // the swap choice
          b.swapChosen = await page.evaluate(() => { const m = [...document.querySelectorAll('.modal')].pop(); const o = [...m.querySelectorAll('.seg-opt, .segmented button')].find((x) => /Swap now/.test(x.textContent)); if (!o) return false; o.click(); return true; });
          await page.waitForTimeout(400); b.swapDialog = await modal(); b.swapAudit = await audit(); await shot('sister-swap');
          await scrollModal('end'); await shot('sister-swap-b');
          if (size === '869x554' && b.swapChosen) {
            await clickIn('.modal', /^\s*Swap drivers/);
            b.swapped = await page.evaluate((n) => { const s = window.__state; return { modalClosed: !document.querySelector('.modal'), redbull: s.teams.redbull.drivers.map((id) => s.drivers[id].last), racingbulls: s.teams.racingbulls.drivers.map((id) => s.drivers[id].last), up: n, mkt: s.people.mkt, toast: [...document.querySelectorAll('.toast')].map((t) => t.textContent.trim()) }; }, name);
            await page.waitForTimeout(3600); b.tiedAfter = await tiedCard(); await shot('sister-swapped');
          } else await closeModal();
        }
        if (fx.haas) {
          const b = {}; st.haas = b;
          await open('screen=drivers&fixture=fm_people_dept-u13-haas&tab=lineup');
          b.claims = await page.evaluate(async () => { const P = await import('/js/mgr/people.js'), s = window.__state; return { state: s.teams.haas.drivers.concat(s.teams.haas.reserve).map((id) => `${id}: ${JSON.stringify(P.claimOn(s, id))}`), cards: [...document.querySelectorAll('.drivers-card')].map((c) => `${c.dataset.driver}: ${(c.querySelector('.drivers-claim') || {}).textContent || '-'}`) }; });
          await scrollTo('[data-driver="bearman"] .drivers-claim', 'center'); b.audit = await audit(); await shot('held');
          await scrollTo('[data-driver="bearman"]', 'start'); await shot('held-card');
          b.tied = await tiedCard();
        }
        if (fx.offer) {
          const b = {}; st.offer = b;
          await open('screen=drivers&fixture=fm_people_dept-u13-offer&tab=lineup');
          b.state = await page.evaluate(async () => { const P = await import('/js/mgr/people.js'), s = window.__state; return { offers: s.people.offers, info: P.offerInfo(s, 'sainz'), inbox: s.inbox.filter((m) => / want /.test(m.title)).map((m) => `${m.title}: ${m.body}`), morale: s.drivers.sainz.morale, salary: s.drivers.sainz.contract.salary, cash: s.teams.williams.finance.cash }; });
          b.card = await page.evaluate(() => { const c = document.querySelector('.drivers-offer'); return c && { text: c.textContent.replace(/\s+/g, ' ').trim(), buttons: [...c.querySelectorAll('.btn')].map((x) => x.textContent.trim()) }; });
          b.audit = await audit(); await shot('approach');
          await clickIn('.drivers-offer', /^\s*Match/); b.matchAsk = await modal(); b.matchAudit = await audit(); await shot('approach-match'); await closeModal();
          await clickIn('.drivers-offer', /^\s*Refuse/); b.refuseAsk = await modal(); await shot('approach-refuse'); await closeModal();
          await clickIn('.drivers-offer', /^\s*Accept/); b.acceptAsk = await modal(); b.acceptAudit = await audit(); await shot('approach-accept');
          if (size === '869x554') {
            await clickIn('.modal', /^\s*Accept/);
            b.accepted = await page.evaluate(() => { const s = window.__state, d = s.drivers.sainz; return { next: d.next, offers: (s.people.offers || []).length, cash: s.teams.williams.finance.cash, card: !!document.querySelector('.drivers-offer'), pill: [...document.querySelectorAll('[data-driver="sainz"] .pill')].map((p) => p.textContent.trim()) }; });
            await page.waitForTimeout(3600); await shot('approach-accepted');
          } else if (size === '390x844') {
            await closeModal(); await clickIn('.drivers-offer', /^\s*Match/); await clickIn('.modal', /^\s*Pay/);
            b.matched = await page.evaluate(() => { const s = window.__state, d = s.drivers.sainz; return { next: d.next, offers: (s.people.offers || []).length, salary: d.contract.salary, morale: d.morale, card: !!document.querySelector('.drivers-offer') }; });
          } else {
            await closeModal(); await clickIn('.drivers-offer', /^\s*Refuse/); await clickIn('.modal', /^\s*Refuse/);
            b.refused = await page.evaluate(() => { const s = window.__state, d = s.drivers.sainz; return { next: d.next, offers: (s.people.offers || []).length, salary: d.contract.salary, morale: d.morale, card: !!document.querySelector('.drivers-offer') }; });
          }
        }
        if (ONLY.includes('user')) {
          const b = {}; st.user = b;
          await open('screen=drivers&fixture=fm_people_dept-u13-user&tab=lineup');
          b.state = await page.evaluate(async () => { const P = await import('/js/mgr/people.js'), s = window.__state; return { date: s.date, phase: s.phase, team: s.teamId, ties: Object.keys(s.people.ties || {}).length, bearman: s.people.ties.bearman, camara: s.people.ties.camara, ferrari: s.teams.ferrari.drivers, haas: s.teams.haas.drivers,
            tied: P.tiedDrivers(s).map((r) => `${r.id} ${r.kind} ${r.right}`), claimBearman: P.claimOn(s, 'bearman'), text: P.tieText(s, 'bearman') }; });
          b.audit = await audit(); await shot('user-lineup');
          b.tied = await tiedCard(); if (b.tied) await shot('user-tied');
          await go('drivers', { tab: 'paddock' });
          b.profileOpened = await page.evaluate(() => { const el = [...document.querySelectorAll('.drivers-seat b')].find((e) => e.textContent.trim() === 'Bearman'); if (!el) return false; el.scrollIntoView({ block: 'center' }); el.click(); return true; });
          await page.waitForTimeout(600); b.profile = await modal(); b.profileAudit = await audit(); await shot('user-profile-bearman');
          await scrollModal('end'); await shot('user-profile-bearman-b'); await closeModal();
        }
      } catch (e) { out.failed = String(e && e.stack).slice(0, 700); await page.screenshot({ path: `dev/shots/fm_people_dept-u13-${size}-failed.png` }).catch(() => {}); }
      out.errors = errors;
      console.log(JSON.stringify(out));
      await ctx.close();
    }
  } finally { await browser.close(); }
})();
