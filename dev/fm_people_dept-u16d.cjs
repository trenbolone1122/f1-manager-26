// fm_people_dept, Update 16 section 9: the race engineer cards say what each engineer is worth in practice.
// On a copy of the user's career (/tmp/cur7.json, read only):
//   user   the save as it is (Bonnington on Hamilton's car, Vizard on Bearman's)
//   swap   the same save with the two engineers swapped: both pairings are new, Bonnington is not with Hamilton
// usage: NODE_PATH=/home/user/node_modules flock -w 900 /tmp/fm-dom.lock timeout 600 node dev/fm_people_dept-u16d.cjs [WxH ...] [--save=path]
// Shots go to dev/shots/fm_people_dept-u16d-<WxH>-<name>.png. Prints one JSON line per size.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'];
const sizes = process.argv.slice(2).filter((a) => /^\d+x\d+$/.test(a));
const SAVE = (process.argv.find((a) => a.startsWith('--save=')) || '--save=/tmp/cur7.json').slice(7);
const ROOT = path.resolve(__dirname, '..');
const u3 = fs.readFileSync(path.join(__dirname, 'fm_people_dept-u3.cjs'), 'utf8');
const AUDIT = u3.slice(u3.indexOf('function audit() {'), u3.indexOf('\nconst nav = '));

async function fixtures() {
  const out = {}; if (!fs.existsSync(SAVE)) return out;
  const raw = fs.readFileSync(SAVE, 'utf8'), j = JSON.parse(raw), text = j.state ? JSON.stringify(j.state) : raw;
  out.user = text;
  const G = await import(path.join(ROOT, 'js/mgr/game.js')), P = await import(path.join(ROOT, 'js/mgr/people.js'));
  const st = G.deserialize(text); P.swapEngineers(st, st.teamId); out.swap = G.serialize(st);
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
      for (const k of Object.keys(fx)) await page.route(`**/dev/fixtures/fm_people_dept-u16d-${k}.json`, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: fx[k] }));
      const out = { size };
      const settle = async () => { await page.evaluate(() => Promise.all([...document.images].filter((i) => { if (i.complete) return false; if (i.loading !== 'lazy') return true; const r = i.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight && r.width > 0; }).map((i) => new Promise((r) => { i.onload = i.onerror = r; setTimeout(r, 4000); })))); await page.waitForTimeout(250); };
      const shot = async (name) => { await settle(); await page.screenshot({ path: `dev/shots/fm_people_dept-u16d-${size}-${name}.png`, timeout: 60000 }); };
      const audit = async () => { await settle(); return (await page.evaluate(`(${AUDIT})()`)); };
      const open = async (url) => { await page.goto(`http://localhost:8801/dev/screen.html?${url}&nogl=1`, { waitUntil: 'load', timeout: 60000 }); await page.waitForFunction(() => window.__ready === true, null, { timeout: 60000 }); await page.waitForTimeout(700); };
      const scrollTo = (sel, block = 'center') => page.evaluate(([s, b]) => { const el = document.querySelector(s); if (!el) return false; el.scrollIntoView({ block: b }); return true; }, [sel, block]);
      const blocks = () => page.evaluate(() => [...document.querySelectorAll('.staff-prac')].map((g) => { const c = g.closest('.staff-card').getBoundingClientRect(), q = g.getBoundingClientRect();
        return { id: g.dataset.practice, fits: q.left >= c.left - 1 && q.right <= c.right + 1 && g.scrollWidth <= g.clientWidth + 1, title: g.querySelector('small').textContent,
          figs: [...g.querySelectorAll('.staff-gift-figs > div')].map((d) => `${d.querySelector('span').textContent} ${d.querySelector('b').textContent}${d.querySelector('b').className ? ` [${d.querySelector('b').className}]` : ''}`), foot: g.lastElementChild.textContent,
          cols: getComputedStyle(g.querySelector('.staff-gift-figs')).gridTemplateColumns.split(' ').length, clipped: [...g.querySelectorAll('b, span, small')].filter((x) => x.scrollWidth > x.clientWidth + 1).length }; }));
      const tile = () => page.evaluate(() => { const g = document.querySelector('[data-setup-tile]'); if (!g) return null; const q = g.getBoundingClientRect(), row = [...g.parentElement.children].map((x) => Math.round(x.getBoundingClientRect().height));
        return { label: g.querySelector('small').textContent, cars: [...g.querySelectorAll('.staff-effect-cars > div')].map((d) => [...d.children].map((x) => x.textContent).join(' | ') + (d.querySelector('b').className ? ` [${d.querySelector('b').className}]` : '')), title: g.querySelector('.staff-effect-cars > div').title,
          w: Math.round(q.width), h: Math.round(q.height), heights: row, inView: q.left >= 0 && q.right <= innerWidth + 1, clipped: [...g.querySelectorAll('b, span, small')].filter((x) => x.scrollWidth > x.clientWidth + 1 || x.scrollHeight > x.clientHeight + 2).length,
          lines: [...g.querySelectorAll('span, small')].map((x) => Math.round(x.getBoundingClientRect().height)), sub: g.closest('.card, section, div').parentElement.textContent.slice(0, 0) }; });
      const logic = () => page.evaluate(async () => { const P = await import('../js/mgr/people.js'), s = window.__state, t = s.teams[s.teamId]; const before = JSON.stringify(s);
        const r = t.staff.re.map((id) => { const e = P.engineerPractice(s, id); return e && { id, driver: e.driverId, start: Object.fromEntries(Object.entries(e.start).map(([k, v]) => [k, Math.round(v * 100)])), ownSetup: Math.round(e.own.start.setup * 100), ownYield: Math.round(e.own.yield.setup * 100), rapport: e.rapport }; });
        return { date: s.date, r, unchanged: JSON.stringify(s) === before }; });
      try {
        await open('screen=staff&fixture=fm_people_dept-u16d-user&tab=team');
        out.logic = await logic(); out.blocks = await blocks(); out.audit = await audit();
        await scrollTo('.staff-prac'); await shot('engineer-1');
        await page.evaluate(() => { const b = document.querySelectorAll('.staff-prac')[1]; if (b) b.scrollIntoView({ block: 'center' }); }); await shot('engineer-2');
        out.tile = await tile(); await scrollTo('[data-setup-tile]'); await shot('tile');
        await open('screen=staff&fixture=fm_people_dept-u16d-swap&tab=team');
        out.swapLogic = await logic(); out.swapBlocks = await blocks(); out.swapAudit = await audit();
        await scrollTo('.staff-prac'); await shot('swap-1');
        await page.evaluate(() => { const b = document.querySelectorAll('.staff-prac')[1]; if (b) b.scrollIntoView({ block: 'center' }); }); await shot('swap-2');
        out.swapTile = await tile(); await scrollTo('[data-setup-tile]'); await shot('swap-tile');
      } catch (e) { out.error = String(e && e.stack || e).slice(0, 600); }
      out.errors = errors; console.log(JSON.stringify(out)); await ctx.close();
    }
  } finally { await browser.close(); }
})();
