// Update 10, section A in the race HUD (fm_race_hud_builder): Alpine in the Gucci look.
// The HUD takes a team's name, colour and logo key from the session's team visuals (config.teams). This drives the HUD harness with a
// real session in which Alpine's visual carries the look (name "Gucci Racing Alpine Formula One Team", short "Alpine", logo key
// 'alpine-gucci', the look's colours) and checks the tower, the grid, the pit wall panels and the results, with the player in Alpine
// and in Ferrari, then the same session without the look to prove nothing else moved. No WebGL.
//   NODE_PATH=/home/user/node_modules flock -w 900 /tmp/fm-dom.lock timeout 240 node tests/fm_race_hud_builder-u10.js [869x554,390x844,1280x800]
const { chromium } = require('playwright');
const path = require('path');
const BASE = 'http://localhost:8801/dev/fm_race_hud_builder-ui.html';
const OUT = path.join(__dirname, '..', 'dev', 'shots');
const SIZES = (process.argv[2] || '869x554,390x844,1280x800').split(',').map((s) => s.split('x').map(Number));
const NAME = 'Gucci Racing Alpine Formula One Team';

let bad = 0;
const ok = (cond, what, detail = '') => { if (cond) console.log('  ok   ' + what); else { bad++; console.log('  FAIL ' + what + (detail ? ' :: ' + detail : '')); } };
const run = (p, secs) => p.evaluate((t) => { const sp = window.__fm.speed || 1; let left = t * 1000 / sp; while (left > 0) { const h = Math.min(2000, left); window.advanceTime(h); left -= h; } }, secs);

// What the page shows for Alpine, read in the page.
function readAlpine() {
  const f = window.__fm; const vis = f.config.teams.alpine; const W = innerWidth, H = innerHeight;
  const ids = f.config.entries.filter((e) => e.teamId === 'alpine').map((e) => e.driverId);
  const shown = (e) => { if (!e || !e.getClientRects().length) return false; for (let n = e; n && n !== document.body; n = n.parentElement) { const c = getComputedStyle(n); if (c.visibility === 'hidden' || c.display === 'none') return false; } return true; };
  const img = (e) => (e ? { src: e.getAttribute('src'), alt: e.getAttribute('alt'), shown: shown(e), loaded: e.complete && e.naturalWidth > 0, w: Math.round(e.getBoundingClientRect().width), h: Math.round(e.getBoundingClientRect().height) } : null);
  const fits = (e) => { const r = e.getBoundingClientRect(); return e.scrollWidth <= e.clientWidth + 1 && r.left >= -1 && r.right <= W + 1; };
  const modal = document.querySelector('.rc-modal:not([hidden])');
  const out = { vis: { name: vis.name, short: vis.short, color: vis.color, logo: vis.logo || null }, ids, mine: f.config.playerTeamId, layout: document.querySelector('.rc-root').dataset.layout, wide: document.documentElement.scrollWidth > W + 1 };
  out.rows = ids.map((id) => { const r = document.querySelector(`.rc-tw-scroll .rc-row[data-id="${id}"]`); return r ? { team: r.style.getPropertyValue('--team'), player: r.classList.contains('is-player'), bar: (() => { const b = r.querySelector('.c-bar, .rc-bar'); return b ? getComputedStyle(b).backgroundColor : null; })() } : null; });
  out.panels = [...document.querySelectorAll('.rc-panel[data-id]')].map((p) => ({ id: p.dataset.id, team: p.style.getPropertyValue('--team'), logo: img(p.querySelector('.rc-pn-logo')), shown: shown(p), text: (p.querySelector('.rc-pn-name') || p).textContent.replace(/\s+/g, ' ').trim().slice(0, 60) }));
  out.tabs = [...document.querySelectorAll('.rc-tabs [data-t^="car"]')].map((b) => b.style.getPropertyValue('--team'));
  if (modal) {
    out.podium = [1, 2, 3].map((i) => modal.querySelector(`.rc-pod.p${i} .tm .s`)?.textContent);
    if (f.race.done) out.finish = f.race.result().classification.filter((r) => r.pos <= 3).sort((a, b) => a.pos - b.pos).map((r) => f.config.teams[r.teamId].short);
    out.pods = [...modal.querySelectorAll('.rc-pod')].filter((p) => /Alpine/.test(p.textContent)).map((p) => {
      const l = p.querySelector('.tm .l'), s = p.querySelector('.tm .s'); const vis1 = [l, s].filter(shown);
      const pr = p.getBoundingClientRect(); const tm = p.querySelector('.tm').getBoundingClientRect();
      return { team: p.style.getPropertyValue('--team'), long: l.textContent, short: s.textContent, showing: vis1.map((e) => e.textContent), fits: vis1.every(fits), inside: tm.right <= pr.right + 1 && tm.left >= pr.left - 1, logo: img(p.querySelector('.tm img')), lines: vis1.map((e) => Math.round(e.getBoundingClientRect().height)) };
    });
    out.table = [...modal.querySelectorAll('.rc-res-table tbody tr')].filter((tr) => /Alpine/.test((tr.querySelector('.c-t') || {}).textContent || '')).map((tr) => {
      const t = tr.querySelector('.c-t'), bar = tr.querySelector('.rc-bar');
      return { text: t.textContent.trim(), cellShown: shown(t), fits: !shown(t) || fits(t), logo: img(t.querySelector('img')), bar: bar ? bar.style.background : null, player: tr.classList.contains('is-player') };
    });
    out.tableRows = modal.querySelectorAll('.rc-res-table tbody tr').length;
  }
  return out;
}
// A separate presentation fixture, not a prediction about the finishing order. Reuse the
// race's classified slots and place the two Alpine entries first, once each.
function alpinePodium() {
  const { classification, conditions } = window.__fm.race.result();
  const cars = classification.filter((r) => r.teamId === 'alpine').concat(classification.filter((r) => r.teamId !== 'alpine'));
  return { type: 'race', completed: true, conditions, classification: classification.map((r, i) => ({
    ...r, driverId: cars[i].driverId, teamId: cars[i].teamId, grid: cars[i].grid,
  })) };
}
const rgb = (hex) => { const n = parseInt(hex.slice(1), 16); return `rgb(${n >> 16 & 255}, ${n >> 8 & 255}, ${n & 255})`; };
const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase() || String(a || '').replace(/\s+/g, '') === rgb(b).replace(/\s+/g, '');

(async () => {
  const browser = await chromium.launch({ channel: 'chromium', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
  try {
    const open = async (w, h, query) => {
      const touch = w <= 1180;
      const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: w >= 1280 ? 1 : 1.5, hasTouch: touch, isMobile: touch });
      const page = await ctx.newPage(); const errs = [];
      await page.route(/:8003\//, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: r.request().method() === 'GET' ? '[]' : '{}' }));
      page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 200)); });
      page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message.slice(0, 200)));
      await page.goto(`${BASE}?manual=1&model=real&${query}`, { waitUntil: 'load' });
      await page.waitForFunction(() => window.__ready === true, null, { timeout: 40000 });
      await page.evaluate(() => document.fonts && document.fonts.ready);
      return { ctx, page, errs };
    };
    const shot = async (page, name) => { const f = path.join(OUT, `fm_race_hud_builder-u10-${name}.png`); await page.screenshot({ path: f }); console.log('  shot ' + f); };

    // 1. the directory itself: logo key, fallbacks, and a team the session says nothing about
    console.log('directory');
    {
      const { ctx, page, errs } = await open(869, 554, 'fixture=weekend&session=race');
      const d = await page.evaluate(async (NAME) => {
        const U = await import('../js/race/ui/util.js'); const A = await import('../js/data/assets.js'); const S = await import('../js/data/season.js');
        const mk = (alpine) => U.createDirectory({ teams: alpine ? { alpine } : {}, drivers: {} }).team('alpine');
        const look = mk({ name: NAME, short: 'Alpine', color: '#C9A227', color2: '#0B6B3A', look: 'gucci', logo: 'alpine-gucci' });
        const unknownKey = mk({ name: NAME, short: 'Alpine', color: '#C9A227', logo: 'no-such-key' });
        const plain = mk(null); const fer = U.createDirectory({ teams: {}, drivers: {} }).team('ferrari');
        return { look, unknownKey, plain, fer, hasKey: !!A.TEAM_LOGO['alpine-gucci'], want: A.resolveAsset(A.TEAM_LOGO['alpine-gucci'] || A.TEAM_LOGO.alpine), base: A.resolveAsset(A.TEAM_LOGO.alpine), ferLogo: A.resolveAsset(A.TEAM_LOGO.ferrari), season: { name: S.teamById.alpine.name, short: S.teamById.alpine.short, color: S.teamById.alpine.color }, keys: Object.keys(look).sort().join(',') };
      }, NAME);
      console.log(`  team logo table has 'alpine-gucci': ${d.hasKey} (${d.want})`);
      ok(d.look.name === NAME && d.look.short === 'Alpine' && d.look.color === '#C9A227', 'look: name, short and colour come from the visual', JSON.stringify(d.look));
      ok(d.look.logo === d.want, 'look: logo is the file of the logo key, or the Alpine file while the key has no entry', d.look.logo);
      ok(d.unknownKey.logo === d.base, 'a logo key with no file falls back to the team id', d.unknownKey.logo);
      ok(d.plain.logo === d.base && d.plain.name === d.season.name && d.plain.short === d.season.short && d.plain.color === d.season.color, 'no visual: the season entry, as before', JSON.stringify(d.plain));
      ok(d.fer.logo === d.ferLogo, 'other teams untouched', d.fer.logo);
      ok(d.keys === 'code,color,id,logo,name,short', 'directory team record: the fields it had, and the code added for Update 12', d.keys);
      ok(errs.length === 0, 'no page errors', errs.join(' | '));
      await ctx.close();
    }

    for (const [w, h] of SIZES) {
      const tag = `${w}x${h}`;
      for (const mine of ['alpine', 'ferrari']) {
        const x = `gucci=1${mine === 'alpine' ? '&mine=alpine' : ''}`;
        // 2. qualifying, the grid and the race: tower rows, tabs and panels
        for (const [nm, q, t] of [['quali', 'fixture=weekend-quali&session=quali', 6], ['grid', 'fixture=weekend&session=race', 0.5], ['race', 'fixture=weekend&session=race', 120]]) {
          if (mine === 'ferrari' && nm !== 'race') continue;
          console.log(`${tag} ${nm}, player ${mine}`);
          const { ctx, page, errs } = await open(w, h, `${q}&${x}`);
          await run(page, t); await page.waitForTimeout(600); await page.evaluate(() => window.advanceTime(0));
          let a = await page.evaluate(readAlpine);
          const want = await page.evaluate(async () => { const A = await import('../js/data/assets.js'); return A.resolveAsset(A.TEAM_LOGO['alpine-gucci'] || A.TEAM_LOGO.alpine); });
          ok(a.vis.name === NAME && a.vis.short === 'Alpine' && a.vis.logo === 'alpine-gucci', 'session visual carries the look', JSON.stringify(a.vis));
          ok(a.ids.length === 2 && a.rows.every((r) => r && same(r.team, a.vis.color)), 'tower: both Alpine rows in the look colour', JSON.stringify(a.rows));
          ok(a.rows.every((r) => r && r.player === (mine === 'alpine')), `tower: Alpine rows ${mine === 'alpine' ? 'are' : 'are not'} the player rows`);
          if (mine === 'alpine') {
            ok(a.panels.length === 2 && a.panels.every((p) => a.ids.includes(p.id) && same(p.team, a.vis.color)), 'panels: both Alpine cars, in the look colour', JSON.stringify(a.panels.map((p) => [p.id, p.team])));
            ok(a.panels.every((p) => p.logo && p.logo.src === want && p.logo.alt === 'Alpine'), 'panels: logo of the look, labelled Alpine', JSON.stringify(a.panels.map((p) => p.logo)));
            if (a.layout === 'port') { await page.click('.rc-tabs [data-t="car1"]'); await page.waitForTimeout(400); await page.evaluate(() => window.advanceTime(0)); a = await page.evaluate(readAlpine); ok(a.tabs.length === 2 && a.tabs.every((c) => same(c, a.vis.color)), 'tabs: both car tabs in the look colour', a.tabs.join(' ')); }
            const seen = a.panels.filter((p) => p.shown && p.logo && p.logo.shown);
            ok(seen.every((p) => p.logo.loaded && p.logo.w > 8 && p.logo.h > 8), `panels: ${seen.length} logo(s) on screen, loaded`, JSON.stringify(seen.map((p) => p.logo)));
            ok(a.panels.every((p) => /Alpine/.test(p.text)), 'panels: team line reads Alpine', a.panels.map((p) => p.text).join(' | '));
          } else ok(a.panels.every((p) => !a.ids.includes(p.id)), 'panels: the player cars are not Alpine');
          ok(!a.wide, 'page is not wider than the screen'); ok(errs.length === 0, 'no page errors', errs.join(' | '));
          await shot(page, `${tag}-${nm}-${mine}`);
          await ctx.close();
        }
        // 3. Real three-lap finish, including the actual podium. Pitting no longer guarantees a podium.
        console.log(`${tag} results, player ${mine}`);
        {
          const { ctx, page, errs } = await open(w, h, `fixture=weekend&session=race&laps=3&speed=16&${x}`);
          await run(page, 900); await page.waitForTimeout(500); await page.evaluate(() => { window.advanceTime(0); const u = window.__fm.ui; if (u.showResults) u.showResults(); }); await page.waitForTimeout(700);
          const a = await page.evaluate(readAlpine);
          const want = await page.evaluate(async () => { const A = await import('../js/data/assets.js'); return A.resolveAsset(A.TEAM_LOGO['alpine-gucci'] || A.TEAM_LOGO.alpine); });
          ok(a.tableRows === 22 && a.table && a.table.length === 2, 'results: 22 rows, two of them Alpine', `${a.tableRows} rows, ${a.table ? a.table.length : 0} Alpine`);
          ok(a.table.every((r) => same(r.bar, a.vis.color)), 'results: Alpine rows carry the look colour', JSON.stringify(a.table.map((r) => r.bar)));
          ok(a.table.every((r) => r.text === 'Alpine' && r.fits && r.logo && r.logo.src === want), 'results: team cell reads Alpine with the logo of the look, nothing cut', JSON.stringify(a.table));
          ok(a.table.every((r) => !r.logo.shown || r.logo.loaded), 'results: logos on screen are loaded');
          ok(a.finish?.length === 3 && a.finish.every((team, i) => a.podium[i] === team), 'podium: all three teams match the actual finishing order', JSON.stringify([a.finish, a.podium]));
          ok(!a.wide, 'page is not wider than the screen');
          await shot(page, `${tag}-results-${mine}`);
          if (mine === 'alpine') {
            const fixture = await page.evaluate(alpinePodium);
            await page.reload({ waitUntil: 'load' });
            await page.waitForFunction(() => window.__ready === true, null, { timeout: 40000 });
            await page.evaluate(async (result) => {
              const { api, ui } = window.__fm, original = api.result;
              try { api.result = () => result; ui.showResults(); } finally { api.result = original; }
              await document.fonts.ready;
              await Promise.all([...document.querySelectorAll('.rc-pod .tm img')].map((img) => img.decode()));
            }, fixture);
            const { pods, podium, wide } = await page.evaluate(readAlpine);
            ok(pods.length === 2 && podium[0] === 'Alpine' && podium[1] === 'Alpine', `podium fixture: ${pods.length} Alpine card(s) in first and second`);
            ok(pods.every((p) => p.long === NAME && p.short === 'Alpine' && same(p.team, a.vis.color)), 'podium: full name, short name and colour from the visual', JSON.stringify(pods.map((p) => [p.long, p.short, p.team])));
            ok(pods.every((p) => p.showing.length === 1 && p.fits && p.inside), `podium: one team name showing (${pods.map((p) => p.showing[0]).join(', ')}), not cut`, JSON.stringify(pods));
            ok(pods.every((p) => p.logo && p.logo.src === want && (!p.logo.shown || p.logo.loaded)), 'podium: logo of the look where it shows');
            ok(!wide, 'podium fixture is not wider than the screen');
            await shot(page, `${tag}-podium-fixture`);
          }
          ok(errs.length === 0, 'no page errors', errs.join(' | '));
          await ctx.close();
        }
      }
      // 4. the same race without the look: Alpine as the season has it
      console.log(`${tag} race, no look`);
      {
        const { ctx, page, errs } = await open(w, h, 'fixture=weekend&session=race');
        await run(page, 120); await page.waitForTimeout(500); await page.evaluate(() => window.advanceTime(0));
        const a = await page.evaluate(readAlpine);
        const season = await page.evaluate(async () => { const S = await import('../js/data/season.js'); return S.teamById.alpine.color; });
        ok(a.vis.logo === null && same(a.vis.color, season), 'visual has no logo key and the season colour', JSON.stringify(a.vis));
        ok(a.rows.every((r) => r && same(r.team, season)), 'tower: Alpine rows in the season colour', JSON.stringify(a.rows));
        ok(errs.length === 0, 'no page errors', errs.join(' | '));
        await ctx.close();
      }
    }
  } finally { await browser.close(); }
  console.log(bad ? `${bad} FAILED` : 'ALL PASS');
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
