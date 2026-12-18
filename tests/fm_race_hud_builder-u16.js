// Update 16 section 9 in the race HUD (fm_race_hud_builder): practice follows staff quality.
// The practice pit wall panel says where each player car's Setup started and why in one line, with a tick on each bar at its
// starting value; the practice results show the bars reached, the same ticks and the reason for each bar.
// The HUD harness runs real practice sessions (js/race/model.js) from dev/fixtures. Parts:
//   set    the session carries practiceFx for the player's cars (&staff=set: strong people on car 1, weak on car 2)
//   none   the session carries no practiceFx: the model opens at its default and gives no reason
//   old    a session and a result from before this update (no prepStart, no prepWhy, no prepInfo): bars only
//   save   a save file given with --save=<path> (served to the page as a fixture): whatever its sessionConfig gives
// No WebGL.
//   NODE_PATH=/home/user/node_modules flock -w 900 /tmp/fm-dom.lock timeout 240 node tests/fm_race_hud_builder-u16.js 869x554 [--part=set,none,old,save] [--save=/tmp/cur7.json]
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const BASE = 'http://localhost:8801/dev/fm_race_hud_builder-ui.html';
const OUT = path.join(__dirname, '..', 'dev', 'shots');
// a size is WxH (a touch screen up to 1180 wide, as in the other suites) or WxHm (the same size with a mouse)
const SIZES = ((process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : '') || '869x554m,869x554,390x844').split(',').map((s) => { const [w, h] = s.replace(/m$/, '').split('x').map(Number); return [w, h, /m$/.test(s) ? false : w <= 1180]; });
const SAVE = (process.argv.find((x) => x.startsWith('--save=')) || '--save=').slice(7);
const PARTS = ((process.argv.find((x) => x.startsWith('--part=')) || ('--part=set,none,old' + (SAVE ? ',save' : ''))).slice(7)).split(',');

let bad = 0;
const ok = (cond, what, detail = '') => { if (cond) console.log('  ok   ' + what); else { bad++; console.log('  FAIL ' + what + (detail ? ' :: ' + String(detail).slice(0, 700) : '')); } };
const run = (p, secs) => p.evaluate((t) => { const sp = window.__fm.speed || 1; let left = t * 1000 / sp; while (left > 0) { const h = Math.min(2000, left); window.advanceTime(h); left -= h; } }, secs);
const settle = async (p, ms = 500) => { await p.waitForTimeout(ms); await p.evaluate(() => window.advanceTime(0)); };
const pc = (x) => Math.round(Math.max(0, Math.min(1, x || 0)) * 100);

// The practice panels as the page has them.
function readPanels() {
  const f = window.__fm; const W = innerWidth, H = innerHeight;
  const shown = (e) => { if (!e || !e.getClientRects().length) return false; for (let n = e; n && n !== document.body; n = n.parentElement) { const c = getComputedStyle(n); if (c.visibility === 'hidden' || c.display === 'none') return false; } return true; };
  const snap = f.race.snapshot();
  const cars = Object.fromEntries(snap.cars.filter((c) => f.config.playerDrivers.includes(c.driverId)).map((c) => [c.driverId, { prep: c.q && c.q.prep, start: c.q && c.q.prepStart, why: c.q && c.q.prepWhy, state: c.q && c.q.state }]));
  const root = document.querySelector('.rc-root');
  const panels = [...document.querySelectorAll('.rc-panel')].map((p) => {
    const line = p.querySelector('.rc-q-start'); const pr = p.getBoundingClientRect(); const lr = line ? line.getBoundingClientRect() : null; const vis = shown(line);
    const lh = line ? parseFloat(getComputedStyle(line).lineHeight) : 0;
    const prep = p.querySelector('.rc-q-prep');
    const body = p.querySelector('.rc-pn-body');
    return { shown: shown(p), box: [Math.round(pr.left), Math.round(pr.top), Math.round(pr.right), Math.round(pr.bottom)], onScreen: pr.left >= -1 && pr.top >= -1 && pr.right <= W + 1 && (pr.bottom <= H + 1 || root.dataset.layout === 'port'),   // a phone's car tab scrolls
      classes: p.className, line: line ? { text: line.textContent.replace(/\u00a0/g, ' '), raw: line.textContent, hidden: line.hidden, shown: vis, lines: vis && lh ? Math.round(lr.height / lh) : 0, inside: vis ? lr.left >= pr.left - 1 && lr.right <= pr.right + 1 && lr.top >= pr.top - 1 && lr.bottom <= pr.bottom + 1 && lr.bottom <= H + 1 : null, cut: vis ? (root.classList.contains('q-one') ? ![...line.children].slice(0, 1).every((c) => { const r = c.getBoundingClientRect(); return r.left >= lr.left - 1 && r.right <= lr.right + 1 && r.top >= lr.top - 1 && r.bottom <= lr.bottom + 1; }) : line.scrollWidth > line.clientWidth + 1 || line.scrollHeight > line.clientHeight + 1) : null,
      seen: vis ? [...line.children].filter((c) => { const r = c.getBoundingClientRect(); return r.width > 0 && r.top < lr.bottom - 2 && r.right <= lr.right + 1; }).map((c) => c.textContent).join('').replace(/\u00a0/g, ' ') : '', one: root.classList.contains('q-one'), font: parseFloat(getComputedStyle(line).fontSize) } : null,
      bars: prep && shown(prep) ? [...prep.children].map((cell) => { const u = cell.children[2], em = u.firstChild, tick = u.lastChild; const ur = u.getBoundingClientRect(), tr = tick.getBoundingClientRect(), er = em.getBoundingClientRect(); return { k: cell.dataset.k, value: cell.children[1].textContent, fill: Math.round(er.width / ur.width * 100), tick: tick.hidden ? null : Math.round((tr.left + tr.width / 2 - ur.left) / ur.width * 100), title: cell.title }; }) : null,
      bodyCut: body ? body.scrollHeight > body.clientHeight + 1 : null,
      go: (() => { const b = p.querySelector('.rc-q-go'); if (!b || !shown(b)) return null; if (root.dataset.layout === 'port') b.scrollIntoView({ block: 'nearest' });   // a phone's car tab scrolls
        const r = b.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return { h: Math.round(r.height), hit: !!top && (b.contains(top) || top.contains(b)), inside: r.bottom <= H + 1 }; })() };
  });
  // nothing of the HUD may lie on a panel that is on show
  const over = [];
  const vis = panels.map((p, i) => (p.shown ? document.querySelectorAll('.rc-panel')[i] : null)).filter(Boolean);
  for (const p of vis) { const a = p.getBoundingClientRect(); for (const o of root.querySelectorAll('.rc-tower, .rc-dock, .rc-ctl, .rc-map, .rc-tabs, .rc-wx, .rc-panel')) { if (o === p || !shown(o) || o.contains(p) || p.contains(o)) continue; if (root.dataset.layout === 'port' && o.classList.contains('rc-tabs')) continue;   /* a phone's car tab scrolls under its tab bar */ const b = o.getBoundingClientRect(); const w = Math.min(a.right, b.right) - Math.max(a.left, b.left), h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top); if (w > 1 && h > 1) over.push(`${o.className.split(' ')[0]} ${Math.round(w)}x${Math.round(h)}`); } }
  return { layout: root.dataset.layout, fit: root.dataset.fit || '', wide: document.documentElement.scrollWidth > W + 1, cars, panels, over, mine: f.config.playerDrivers, fx: f.config.practiceFx ? Object.fromEntries(f.config.playerDrivers.map((id) => [id, f.config.practiceFx[id] || null])) : null };
}
// The practice gains of the results.
function readGains() {
  const W = innerWidth, H = innerHeight; const f = window.__fm;
  const modal = document.querySelector('.rc-modal:not([hidden])'); const g = modal && modal.querySelector('.rc-res-gains'); if (!g) return { modal: !!modal, gains: null };
  const reach = (e) => { if (!e) return false; e.scrollIntoView({ block: 'nearest', inline: 'nearest' }); const r = e.getBoundingClientRect(); if (r.top < -1 || r.bottom > H + 1 || r.left < -1 || r.right > W + 1) return false; const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!top && (e.contains(top) || top.contains(e)); };
  const res = f.api.result() || {};
  const cards = [...g.querySelectorAll('.g')].map((c) => {
    const cr = c.getBoundingClientRect();
    return { code: c.querySelector('b').textContent, reach: reach(c), inW: cr.left >= -1 && cr.right <= W + 1, none: !!c.querySelector('.none'),
      keys: [...c.querySelectorAll('.k')].map((k) => { const bar = k.querySelector('.bar'), fill = bar.firstElementChild, tick = bar.querySelector('s'), why = k.querySelector('.why'); const br = bar.getBoundingClientRect(), kr = k.getBoundingClientRect();
        const inK = (e) => { const r = e.getBoundingClientRect(), cr = c.getBoundingClientRect(); return r.left >= cr.left - 1 && r.right <= cr.right + 1 && r.top >= cr.top - 1 && r.bottom <= cr.bottom + 1; };
        return { label: k.querySelector('i').textContent, value: k.querySelector('em').textContent, delta: k.querySelector('u').textContent, fill: Math.round(fill.getBoundingClientRect().width / br.width * 100), tick: tick ? Math.round((tick.getBoundingClientRect().left + 1 - br.left) / br.width * 100) : null,
          why: why ? why.textContent.replace(/\u00a0/g, ' ') : null, whyRaw: why ? why.textContent : null, whyIn: why ? inK(why) && why.scrollWidth <= why.clientWidth + 1 : null, whyLines: why ? Math.round(why.getBoundingClientRect().height / parseFloat(getComputedStyle(why).lineHeight)) : 0, headOneLine: k.querySelector('i').getBoundingClientRect().height < 24 && Math.abs(k.querySelector('i').getBoundingClientRect().top - k.querySelector('em').getBoundingClientRect().top) < 8, w: Math.round(kr.width) }; }) };
  });
  const body = g.closest('.rc-res-body') || g.parentElement;
  return { modal: true, gains: { title: g.querySelector('.t').textContent, cards, wideBody: body.scrollWidth > body.clientWidth + 1 }, prep: Object.fromEntries(f.config.playerDrivers.map((id) => [id, (res.prep || {})[id] || null])), info: Object.fromEntries(f.config.playerDrivers.map((id) => [id, (res.prepInfo || {})[id] || null])), wide: document.documentElement.scrollWidth > W + 1, cont: reach(modal.querySelector('.rc-res-foot button, [data-continue], .rc-btn.primary')) };
}

(async () => {
  const browser = await chromium.launch({ channel: 'chromium', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
  try {
    const open = async (w, h, touch, query) => {
      const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: w >= 1280 ? 1 : 1.5, hasTouch: touch, isMobile: touch });
      const page = await ctx.newPage(); const errs = [];
      await page.route(/:8003\//, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: r.request().method() === 'GET' ? '[]' : '{}' }));
      if (SAVE) await page.route(/\/dev\/fixtures\/__save\.json/, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: fs.readFileSync(SAVE, 'utf8') }));
      page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 200)); });
      page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message.slice(0, 200)));
      page.on('response', (r) => { if (r.status() >= 400) errs.push(r.status() + ' ' + r.url()); });
      await page.goto(`${BASE}?manual=1&model=real&${query}`, { waitUntil: 'load' });
      await page.waitForFunction(() => window.__ready === true, null, { timeout: 40000 });
      await page.evaluate(() => document.fonts && document.fonts.ready);
      return { ctx, page, errs };
    };
    const shot = async (page, name) => { const f = path.join(OUT, `fm_race_hud_builder-u16-${name}.png`); await page.screenshot({ path: f }); console.log('  shot ' + f); };
    const sendProg = (p) => p.evaluate(() => { const f = window.__fm; const m = f.config.playerDrivers; f.api.command({ type: 'sendOut', driverId: m[0], compound: 'M', programme: 'setup' }); f.api.command({ type: 'sendOut', driverId: m[1], compound: 'H', programme: 'tyreData' }); });
    // each car's panel in turn: both at once on a desk, one tab at a time on a phone
    const eachPanel = async (page, fn) => {
      let a = await page.evaluate(readPanels);
      const folded = (a) => a.panels.every((p) => /\bis-folded\b/.test(p.classes));
      if (a.layout === 'port') { for (let i = 0; i < 2; i++) { await page.click(`.rc-tabs [data-t="car${i + 1}"]`); await settle(page, 350); a = await page.evaluate(readPanels); await fn(a, i, a.panels[i], `car${i + 1}`); } await page.click('.rc-tabs [data-t="timing"]').catch(() => {}); }
      else if (folded(a)) {
        // no room for both panels at once (a touch screen at this size): each one opens on its own from its fold control
        for (let i = 0; i < 2; i++) { const b = page.locator('.rc-panel').nth(i).locator('.rc-pn-fold'); await b.click(); await settle(page, 400); a = await page.evaluate(readPanels); await fn(a, i, a.panels[i], `car${i + 1}`); await b.click(); await settle(page, 300); }
        a = await page.evaluate(readPanels);
      } else for (let i = 0; i < 2; i++) await fn(a, i, a.panels[i], '');
      return a;
    };
    const expectLine = (st, why) => (st ? `Setup started at ${pc(st.setup)}%${why && why.length ? ': ' + why.slice(0, 2).join(', ') : ''}` : '');

    for (const [w, h, touch] of SIZES) {
      for (const part of PARTS) {
        const tag = `${w}x${h}${touch ? '' : 'm'}-${part}`;
        const fixture = part === 'save' ? '__save' : 'weekend';
        const staff = part === 'save' ? '' : `&staff=${part}`;
        console.log(`${tag}: practice panel`);
        {
          const { ctx, page, errs } = await open(w, h, touch, `fixture=${fixture}&session=practice${staff}`);
          await run(page, 8); await settle(page);
          let first = true;
          let a = await eachPanel(page, async (a, i, p, tab) => {
            const id = a.mine[i], car = a.cars[id], fx = a.fx && a.fx[id];
            if (first) { first = false; console.log(`  layout ${a.layout} ${a.fit}; the session ${a.fx ? 'carries practiceFx' : 'has no practiceFx'}; car 1 opens at ${JSON.stringify(car.start)} because ${JSON.stringify(car.why)}`); }
            if (part === 'old') {
              ok(!car.start && !car.why, `car ${i + 1}: the session gives no start and no reason`);
              ok(p.line && p.line.hidden && !p.line.shown, `car ${i + 1}: no line`, JSON.stringify(p.line));
            } else {
              if (fx) ok(['setup', 'knowledge', 'tyreData'].every((k) => Math.abs(car.start[k] - fx.start[k]) < 1e-9), `car ${i + 1}: the model opened where the session's practice terms say`, JSON.stringify([car.start, fx.start]));
              if (part === 'none') ok(car.start && car.why && car.why.length === 0, `car ${i + 1}: a start and no reason from the model`, JSON.stringify(car));
              const want = expectLine(car.start, car.why);
              const one = expectLine(car.start, (car.why || []).slice(0, 1));
              ok(p.shown && p.line && p.line.shown && p.line.text === want && p.line.seen === (p.line.one ? one : want), `car ${i + 1}: the line reads "${p.line && p.line.seen}"${p.line && p.line.one ? ' (one row: the first reason)' : ''}`, JSON.stringify(p.line));
              ok(p.line && p.line.lines >= 1 && p.line.lines <= 2 && p.line.inside && !p.line.cut && p.line.font >= 11, `car ${i + 1}: the line is whole, inside its panel, ${p.line && p.line.lines} line(s) at ${p.line && p.line.font} px`, JSON.stringify(p.line));
              ok(!/[.!]$/.test(p.line.text) && !/\u2014/.test(p.line.text), `car ${i + 1}: copy has no closing stop and no long dash`);
            }
            ok(p.onScreen && !p.bodyCut, `car ${i + 1}: the panel is on screen and nothing in it is cut off`, JSON.stringify([p.box, p.bodyCut]));
            ok(p.go && p.go.hit && p.go.inside && p.go.h >= 40, `car ${i + 1}: Send out can be pressed (${p.go && p.go.h} px)`, JSON.stringify(p.go));
            if (p.bars) {
              const st = car.start || car.prep;
              ok(p.bars.every((b) => b.tick != null && Math.abs(b.tick - pc(st[b.k])) <= 2), `car ${i + 1}: a tick on each bar where it started`, JSON.stringify([p.bars, st]));
            } else if (a.layout === 'port') ok(false, `car ${i + 1}: bars on show on the phone`);
            if (tab) await shot(page, `${tag}-garage-${tab}`);
          });
          ok(a.over.length === 0, 'no part of the HUD lies on a panel', a.over.join(' | '));
          ok(!a.wide, 'page is not wider than the screen');
          if (a.layout !== 'port') await shot(page, `${tag}-garage`);

          // out on track: the bars grow from the tick
          await sendProg(page); await run(page, 420); await settle(page);
          a = await eachPanel(page, async (a, i, p, tab) => {
            const id = a.mine[i], car = a.cars[id]; const st = car.start || null;
            ok(p.onScreen && !p.bodyCut, `on track, car ${i + 1}: the panel is on screen and nothing in it is cut off`, JSON.stringify([p.box, p.bodyCut, p.classes]));
            ok(!!p.bars, `on track, car ${i + 1}: the three bars are on show`, p.classes);
            if (p.bars) {
              const s0 = st || { setup: 0.34, knowledge: 0.34, tyreData: 0.34 };
              ok(p.bars.every((b) => b.tick != null && Math.abs(b.tick - pc(s0[b.k])) <= 2 && b.value === pc(car.prep[b.k]) + '%' && Math.abs(b.fill - pc(car.prep[b.k])) <= 2), `on track, car ${i + 1}: bars at ${p.bars.map((b) => b.value).join(', ')}, ticks at ${p.bars.map((b) => b.tick + '%').join(', ')}`, JSON.stringify([p.bars, car]));
              ok(p.bars.every((b) => pc(car.prep[b.k]) >= pc(s0[b.k])) && p.bars.some((b) => pc(car.prep[b.k]) > pc(s0[b.k])), `on track, car ${i + 1}: a bar has grown past its tick`, JSON.stringify(car));
            }
            if (part !== 'old') ok(p.line && p.line.shown && p.line.text === expectLine(car.start, car.why) && p.line.seen === (p.line.one ? expectLine(car.start, (car.why || []).slice(0, 1)) : p.line.text) && p.line.inside && !p.line.cut, `on track, car ${i + 1}: the line stays: "${p.line && p.line.seen}"`, JSON.stringify(p.line));
            if (tab) await shot(page, `${tag}-track-${tab}`);
          });
          ok(a.over.length === 0, 'on track: no part of the HUD lies on a panel', a.over.join(' | '));
          if (a.layout !== 'port') await shot(page, `${tag}-track`);
          ok(errs.length === 0, 'no page errors', errs.join(' | '));
          await ctx.close();
        }

        console.log(`${tag}: practice results`);
        {
          const { ctx, page, errs } = await open(w, h, touch, `fixture=${fixture}&session=practice&speed=16${staff}`);
          await run(page, 6); await sendProg(page); await run(page, 4000); await settle(page);
          await page.evaluate(() => { const u = window.__fm.ui; if (u.showResults) u.showResults(); }); await page.waitForTimeout(700);
          const r = await page.evaluate(readGains);
          ok(r.modal && r.gains && r.gains.cards.length === 2, 'results: practice gains for both cars', JSON.stringify(r).slice(0, 300));
          if (r.gains) {
            const mine = await page.evaluate(() => window.__fm.config.playerDrivers);
            r.gains.cards.forEach((c, i) => {
              const id = mine[i], now = r.prep[id], inf = r.info[id];
              if (!now) { ok(c.none, `car ${i + 1}: no running`); return; }
              const keys = ['setup', 'knowledge', 'tyreData'];
              ok(c.reach && c.inW && c.keys.length === 3, `car ${i + 1} (${c.code}): its card can be reached and is not wider than the screen`, JSON.stringify([c.reach, c.inW, c.keys.length]));
              ok(c.keys.every((k, j) => k.value === pc(now[keys[j]]) + '%' && Math.abs(k.fill - pc(now[keys[j]])) <= 2 && k.headOneLine), `car ${i + 1}: bars reached ${c.keys.map((k) => k.value).join(', ')}`, JSON.stringify(c.keys));
              if (part === 'old') {
                ok(!inf && c.keys.every((k) => k.why === null), `car ${i + 1}: an older result shows bars only`, JSON.stringify(c.keys.map((k) => k.why)));
                ok(c.keys.every((k) => k.tick != null), `car ${i + 1}: ticks from the values the session opened with`, JSON.stringify(c.keys.map((k) => k.tick)));
              } else {
                ok(!!inf, `car ${i + 1}: the result carries prepInfo`);
                if (inf) {
                  ok(c.keys.every((k, j) => k.tick != null && Math.abs(k.tick - pc(inf.start[keys[j]])) <= 2), `car ${i + 1}: ticks at ${c.keys.map((k) => k.tick + '%').join(', ')}`, JSON.stringify([c.keys.map((k) => k.tick), inf.start]));
                  ok(c.keys.every((k, j) => { const d = pc(now[keys[j]]) - pc(inf.start[keys[j]]); return k.delta === (d > 0 ? '+' + d : 'No gain'); }), `car ${i + 1}: gains ${c.keys.map((k) => k.delta).join(', ')} count from the start`, JSON.stringify(c.keys.map((k) => k.delta)));
                  const want = keys.map((k) => { const y = (inf.whyBy && inf.whyBy[k]) || []; return `Started at ${pc(inf.start[k])}%${y.length ? ': ' + y.slice(0, 3).join(', ') : ''}`; });
                  ok(c.keys.every((k, j) => k.why === want[j]), `car ${i + 1}: reasons read ${JSON.stringify(want)}`, JSON.stringify(c.keys.map((k) => k.why)));
                  ok(c.keys.every((k) => k.whyIn && k.whyLines >= 1 && k.whyLines <= 3), `car ${i + 1}: every reason is whole, ${c.keys.map((k) => k.whyLines).join('/')} line(s) in ${c.keys[0].w} px columns`, JSON.stringify(c.keys.map((k) => [k.whyIn, k.whyLines])));
                }
              }
            });
            ok(!r.gains.wideBody && !r.wide, 'results: nothing scrolls sideways');
            ok(r.cont, 'results: Continue can be reached');
            await page.evaluate(() => { const g = document.querySelector('.rc-res-gains'); if (g) g.scrollIntoView({ block: 'start' }); }); await page.waitForTimeout(300);
            await shot(page, `${tag}-results`);
          }
          ok(errs.length === 0, 'no page errors', errs.join(' | '));
          await ctx.close();
        }
      }
    }
  } finally { await browser.close(); }
  console.log(bad ? `${bad} FAILED` : 'ALL PASS');
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
