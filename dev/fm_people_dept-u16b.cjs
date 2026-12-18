// fm_people_dept, Update 16 section 5: the winter after a twelfth team took a rival's race driver who was out of contract.
// The rival has one race seat open until 1 January. Every screen of the game is opened on that career and has to draw
// without an error; the Drivers and Staff screens are photographed.
//   short   dev/fixtures/fm_core_engineer-u14-entry.json, a rival-run twelfth team founded with Colapinto (Alpine) picked
// usage: NODE_PATH=/home/user/node_modules flock -w 900 /tmp/fm-dom.lock timeout 600 node dev/fm_people_dept-u16b.cjs [WxH ...]
// Shots go to dev/shots/fm_people_dept-u16-<WxH>-short-<name>.png. Prints one JSON line per size.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'];
const sizes = process.argv.slice(2).filter((a) => /^\d+x\d+$/.test(a));
const ROOT = path.resolve(__dirname, '..');
const u3 = fs.readFileSync(path.join(__dirname, 'fm_people_dept-u3.cjs'), 'utf8');
const AUDIT = u3.slice(u3.indexOf('function audit() {'), u3.indexOf('\nconst nav = '));
const SCREENS = [['hub', {}], ['drivers', {}], ['drivers', { tab: 'market' }], ['drivers', { tab: 'paddock' }], ['staff', { tab: 'team' }], ['staff', { tab: 'all' }], ['academy', {}], ['standings', { tab: 'drivers' }], ['standings', { tab: 'constructors' }],
  ['calendar', {}], ['development', {}], ['engine', {}], ['facilities', {}], ['finance', {}], ['sponsors', {}], ['board', {}], ['records', {}], ['inbox', {}], ['livery', {}]];

async function fixture() {
  const G = await import(path.join(ROOT, 'js/mgr/game.js')), P = await import(path.join(ROOT, 'js/mgr/people.js'));
  const st = G.deserialize(fs.readFileSync(path.join(ROOT, 'dev/fixtures/fm_core_engineer-u14-entry.json'), 'utf8'));
  const list = P.entryDrivers(st, { manage: false }), a = list.rows.find((x) => x.ok && x.race && x.kind === 'expiring' && st.drivers[x.id].role === 'race'), b = list.rows.find((x) => x.ok && x.race && x.kind === 'free');
  if (!a || !b) return null;
  const o = G.teamEntryOptions(st), eng = o.engines.find((e) => e.ok !== false && e.kind !== 'works') || o.engines.find((e) => e.ok !== false), t = G.teamEntryOptions(st, { engine: eng.id }).titles.find((x) => x.ok);
  const r = G.foundTeam(st, { name: 'Test Twelve Racing', short: 'Twelve', code: 'TWV', engine: eng.id, title: t ? t.brand : null, manage: false, livery: { mode: 'auto', follow: 'name' }, drivers: { race: [a.id, b.id], reserve: null } });
  if (!r.ok) throw new Error(r.reason);
  const short = Object.keys(st.teams).filter((id) => st.teams[id].drivers.some((x) => !x));
  return { text: G.serialize(st), short, pick: [a.name, b.name], from: a.fromTeam };
}

(async () => {
  const fx = await fixture();
  if (!fx) { console.log(JSON.stringify({ skipped: 'no race driver out of contract in the fixture' })); return; }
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
      await page.route('**/dev/fixtures/fm_people_dept-u16-short.json', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: fx.text }));
      const out = { size, short: fx.short, pick: fx.pick, screens: {} };
      const settle = async () => { await page.evaluate(() => Promise.all([...document.images].filter((i) => { if (i.complete) return false; if (i.loading !== 'lazy') return true; const r = i.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight && r.width > 0; }).map((i) => new Promise((r) => { i.onload = i.onerror = r; setTimeout(r, 4000); })))); await page.waitForTimeout(250); };
      const shot = async (name) => { await settle(); await page.screenshot({ path: `dev/shots/fm_people_dept-u16-${size}-short-${name}.png`, timeout: 60000 }); };
      try {
        await page.goto('http://localhost:8801/dev/screen.html?screen=hub&fixture=fm_people_dept-u16-short&nogl=1', { waitUntil: 'load', timeout: 60000 });
        await page.waitForFunction(() => window.__ready === true, null, { timeout: 60000 }); await page.waitForTimeout(700);
        out.state = await page.evaluate(() => { const s = window.__state; return { date: s.date, phase: s.phase, team: s.teamId, teams: Object.keys(s.teams).length, short: Object.keys(s.teams).filter((id) => s.teams[id].drivers.some((x) => !x)).map((id) => `${id} ${JSON.stringify(s.teams[id].drivers)}`), twelve: s.teams.team12 && s.teams.team12.drivers }; });
        for (const [screen, params] of SCREENS) {
          const key = screen + (params.tab ? ':' + params.tab : ''), before = errors.length;
          await page.evaluate(([s, p]) => window.__shell.nav(s, p), [screen, params]); await page.waitForTimeout(650);
          const text = await page.evaluate(() => { const m = document.querySelector('.main') || document.body; return { len: m.textContent.replace(/\s+/g, ' ').trim().length, bad: (m.textContent.match(/undefined|NaN|null|\[object/g) || []).slice(0, 4), ow: document.documentElement.scrollWidth - innerWidth }; });
          out.screens[key] = { len: text.len, bad: text.bad, overflow: text.ow, errors: errors.slice(before) };
          if (key === 'drivers:paddock' || key === 'staff:all' || key === 'standings:drivers' || key === 'hub') {
            if (key === 'staff:all' || key === 'drivers:paddock') out[key + ' rows'] = await page.evaluate((team) => [...document.querySelectorAll('.main tr, .main [class*="row"], .main li')].map((x) => x.textContent.replace(/\s+/g, ' ').trim()).filter((t) => t.includes(team) && t.length < 260).slice(0, 3), 'Alpine');
            if (key === 'drivers:paddock') await page.evaluate(() => { const x = [...document.querySelectorAll('.main .muted')].find((e) => e.textContent === 'Vacant'); if (x) x.scrollIntoView({ block: 'center' }); });
            await shot(key.replace(':', '-'));
          }
        }
      } catch (e) { out.error = String(e && e.stack || e).slice(0, 600); }
      out.errors = errors; console.log(JSON.stringify(out)); await ctx.close();
    }
  } finally { await browser.close(); }
})();
