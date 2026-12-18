// fm_people_dept, Update 16: what Adrian Newey adds to the car, on a copy of the user's career (/tmp/cur6.json, read only).
//   user   the save as it is: he is team principal, the Staff screen's leadership card says what he adds, one note in the inbox
//   td     the same save with him as technical director instead (the player holds both leadership roles)
// usage: NODE_PATH=/home/user/node_modules flock -w 900 /tmp/fm-dom.lock timeout 600 node dev/fm_people_dept-u16.cjs [WxH ...] [--save=path]
// Shots go to dev/shots/fm_people_dept-u16-<WxH>-<name>.png. Prints one JSON line per size.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'];
const sizes = process.argv.slice(2).filter((a) => /^\d+x\d+$/.test(a));
const SAVE = (process.argv.find((a) => a.startsWith('--save=')) || '--save=/tmp/cur6.json').slice(7);
const ROOT = path.resolve(__dirname, '..');
const u3 = fs.readFileSync(path.join(__dirname, 'fm_people_dept-u3.cjs'), 'utf8');
const AUDIT = u3.slice(u3.indexOf('function audit() {'), u3.indexOf('\nconst nav = '));

async function fixtures() {
  const out = {}; if (!fs.existsSync(SAVE)) return out;
  const raw = fs.readFileSync(SAVE, 'utf8'), j = JSON.parse(raw), text = j.state ? JSON.stringify(j.state) : raw;
  out.user = text;
  const G = await import(path.join(ROOT, 'js/mgr/game.js')), W = await import(path.join(ROOT, 'js/data/world.js'));
  const st = G.deserialize(text), t = st.teams[st.teamId], n = st.staff['adrian-newey'], alt = (W.STAFF.find((x) => x.id === 'adrian-newey') || {}).alt;
  if (alt && t.staff.tp === n.id) {
    const was = st.staff[t.staff.td]; if (was) Object.assign(was, { team: null, st: 'free', salary: 0, end: null });
    t.staff.tp = null; t.staff.td = n.id; st.manager.post = 'both';
    Object.assign(n, { role: alt.role, rating: { ...alt.rating }, title: alt.title });
    out.td = G.serialize(st);
  }
  return out;
}

(async () => {
  const fx = await fixtures();
  if (!fx.user) { console.log(JSON.stringify({ skipped: `no ${SAVE}` })); return; }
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
      for (const k of Object.keys(fx)) await page.route(`**/dev/fixtures/fm_people_dept-u16-${k}.json`, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: fx[k] }));
      const out = { size };
      const settle = async () => { await page.evaluate(() => Promise.all([...document.images].filter((i) => { if (i.complete) return false; if (i.loading !== 'lazy') return true; const r = i.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight && r.width > 0; }).map((i) => new Promise((r) => { i.onload = i.onerror = r; setTimeout(r, 4000); })))); await page.waitForTimeout(250); };
      const shot = async (name) => { await settle(); await page.screenshot({ path: `dev/shots/fm_people_dept-u16-${size}-${name}.png`, timeout: 60000 }); };
      const go = async (screen, params) => { await page.evaluate(([s, p]) => window.__shell.nav(s, p), [screen, params]); await page.waitForTimeout(700); };
      const audit = async () => { await settle(); return (await page.evaluate(`(${AUDIT})()`)); };
      const open = async (url) => { await page.goto(`http://localhost:8801/dev/screen.html?${url}&nogl=1`, { waitUntil: 'load', timeout: 60000 }); await page.waitForFunction(() => window.__ready === true, null, { timeout: 60000 }); await page.waitForTimeout(700); };
      const scrollTo = (sel, block = 'center') => page.evaluate(([s, b]) => { const el = document.querySelector(s); if (!el) return false; el.scrollIntoView({ block: b }); return true; }, [sel, block]);
      const gift = () => page.evaluate(() => { const g = document.querySelector('.staff-gift'); if (!g) return null; const c = g.closest('.staff-card').getBoundingClientRect(), q = g.getBoundingClientRect();
        return { in: g.closest('.staff-lead') ? 'leadership card' : (g.closest('.staff-card').querySelector('.staff-role span') || {}).textContent, fits: q.left >= c.left - 1 && q.right <= c.right + 1 && g.scrollWidth <= g.clientWidth + 1,
          title: g.querySelector('small').textContent, figs: [...g.querySelectorAll('.staff-gift-figs > div')].map((d) => `${d.querySelector('span').textContent} ${d.querySelector('b').textContent}${d.querySelector('b').className ? ` [${d.querySelector('b').className}]` : ''}`), foot: g.lastElementChild.textContent,
          cols: getComputedStyle(g.querySelector('.staff-gift-figs')).gridTemplateColumns.split(' ').length }; });
      const who = () => page.evaluate(() => { const c = document.querySelector('.staff-lead [data-staff], .staff-card[data-staff="adrian-newey"]'); return c ? c.textContent.replace(/\s+/g, ' ').trim().slice(0, 420) : null; });
      try {
        await open('screen=staff&fixture=fm_people_dept-u16-user&tab=team');
        out.state = await page.evaluate(() => { const s = window.__state, n = s.staff['adrian-newey']; return { v: s.people.v, date: s.date, post: s.manager.post, newey: [n.role, n.team, n.rating], notes: s.inbox.filter((m) => /what he adds/.test(m.title)).map((m) => `${m.title}: ${m.body}`) }; });
        out.lead = await who(); out.gift = await gift(); out.teamAudit = await audit(); await shot('lead-top'); await scrollTo('.staff-gift'); await shot('lead-gift');
        await scrollTo('.staff-effects', 'end'); await shot('team-effects');
        await go('staff', { tab: 'all' }); out.allAudit = await audit(); out.allNewey = await page.evaluate(() => [...document.querySelectorAll('.main tr, .main .drivers-mrow')].map((x) => x.textContent.replace(/\s+/g, ' ').trim()).filter((t) => /Newey/.test(t)).slice(0, 2)); await shot('all');
        await go('inbox', {}); await page.evaluate(() => { const x = [...document.querySelectorAll('.main *')].filter((e) => /what he adds to the car/.test(e.textContent) && e.children.length < 6).pop(); if (x) { x.scrollIntoView({ block: 'center' }); x.click(); } }); await page.waitForTimeout(600);
        out.inboxAudit = await audit(); await shot('inbox');
        if (fx.td) {
          await open('screen=staff&fixture=fm_people_dept-u16-td&tab=team');
          out.tdState = await page.evaluate(() => { const s = window.__state, n = s.staff['adrian-newey']; return { td: s.teams[s.teamId].staff.td, tp: s.teams[s.teamId].staff.tp, newey: [n.role, n.rating.overall] }; });
          out.tdCard = await who(); out.tdGift = await gift(); out.tdAudit = await audit(); await scrollTo('.staff-gift'); await shot('td-gift');
        }
      } catch (e) { out.error = String(e && e.stack || e).slice(0, 600); }
      out.errors = errors; console.log(JSON.stringify(out)); await ctx.close();
    }
  } finally { await browser.close(); }
})();
