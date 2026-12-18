// Update 3 layout check for the race HUD (fm_race_hud_builder). No WebGL: the HUD harness with real sessions from dev/fixtures.
// For each size and scenario it saves dev/shots/fm_race_hud_builder-u3-<w>x<h>-<scenario>.png and audits the picture:
// blocks off screen or over each other, controls cut by a clipping parent, truncated text, panels that scroll,
// small touch targets, the timing tower (rows shown, P1 and the player's cars in view) and the clear stage rectangle.
//   NODE_PATH=/home/user/node_modules flock -w 900 /tmp/fm-dom.lock timeout 240 node tests/fm_race_hud_builder-u3.js --sizes=869x554,932x430 --sc=quali,race [--sheet=name]
const { chromium } = require('playwright');
const path = require('path');
const BASE = 'http://localhost:8801/dev/fm_race_hud_builder-ui.html';
const OUT = path.join(__dirname, '..', 'dev', 'shots');
const ALL = '320x568,375x667,375x812,430x932,568x320,667x375,740x360,812x375,932x430,768x1024,820x1180,869x554,900x600,960x540,1024x768,1087x689,1180x820,1280x720,1280x800,1440x900,1920x1080';
const MAIN = '375x812,667x375,812x375,932x430,869x554,900x600,1024x768,768x1024,1087x689,1280x720,1280x800';

const layoutOf = (p) => p.$eval('.rc-root', (r) => r.dataset.layout);
// bring a player car's panel up, whatever the layout calls for
// The Panels control folds both driver panels away; it only shows on the desk frame below full density.
async function foldAll(p) {
  const b = await p.$('.rc-foldall');
  if (!b || !(await b.isVisible())) return false;
  await b.click(); await p.waitForTimeout(250); return true;
}
async function openCar(p, n) {
  const lay = await layoutOf(p);
  if (lay === 'port') { await p.click(`.rc-tabs [data-t="car${n}"]`); return; }
  const folded = await p.$eval(`.rc-panel[data-tab="car${n}"]`, (e) => e.classList.contains('is-folded') || e.classList.contains('is-compact'));
  if (folded) await p.click(`.rc-panel[data-tab="car${n}"] .rc-pn-fold`);
}
const run = (p, secs) => p.evaluate((t) => { const sp = window.__fm.speed || 1; let left = t * 1000 / sp; while (left > 0) { const h = Math.min(2000, left); window.advanceTime(h); left -= h; } }, secs);
const sendOut = (p) => p.evaluate(() => { const f = window.__fm; for (const id of f.config.playerDrivers) f.api.command({ type: 'sendOut', driverId: id, compound: 'S', laps: 2 }); });
const sendProg = (p) => p.evaluate(() => { const f = window.__fm; const m = f.config.playerDrivers; f.api.command({ type: 'sendOut', driverId: m[0], compound: 'M', programme: 'setup' }); f.api.command({ type: 'sendOut', driverId: m[1], compound: 'H', programme: 'tyreData' }); });
const XARG = (process.argv.find((x) => x.startsWith('--x=')) || '--x=').slice(4);         // extra query for every scenario, e.g. --x="gucci=1&mine=alpine"
const TAG = (process.argv.find((x) => x.startsWith('--tag=')) || '--tag=u3').slice(6);     // file name prefix of the shots
const real = (fixture, session, extra = '') => `model=real&fixture=${fixture}&session=${session}${extra}${XARG ? '&' + XARG : ''}`;

const S = {
  quali:     { q: real('weekend-quali', 'quali'), t: 8 },
  qualicar:  { q: real('weekend-quali', 'quali'), t: 8, act: (p) => openCar(p, 1) },
  qualirun:  { q: real('weekend-quali', 'quali'), t: 6, pre: sendOut, t2: 150, act: (p) => openCar(p, 1) },
  practice:  { q: real('weekend', 'practice'), t: 8 },
  praccar:   { q: real('weekend', 'practice'), t: 8, act: (p) => openCar(p, 2) },
  pracrun:   { q: real('weekend', 'practice'), t: 6, pre: sendProg, t2: 240, act: (p) => openCar(p, 1) },
  sprint:    { q: real('mixed-weekend', 'sprint'), t: 200 },
  grid:      { q: real('weekend', 'race'), t: 2.5 },
  race:      { q: real('weekend', 'race'), t: 260 },
  racecar:   { q: real('weekend', 'race'), t: 260, act: (p) => openCar(p, 1) },
  racecar2:  { q: real('weekend', 'race'), t: 260, act: (p) => openCar(p, 2) },
  wet:       { q: real('wet-weekend-race', 'race'), t: 300 },
  mixed:     { q: real('mixed-weekend-race', 'race'), t: 420 },
  racefold:  { q: real('weekend', 'race'), t: 260, act: foldAll },
  wetfold:   { q: real('wet-weekend-race', 'race'), t: 300, act: foldAll },
  qualifold: { q: real('weekend-quali', 'quali'), t: 6, pre: sendOut, t2: 150, act: foldAll },
  pracfold:  { q: real('weekend', 'practice'), t: 6, pre: sendProg, t2: 240, act: foldAll },
  racefoldcar: { q: real('weekend', 'race'), t: 260, act: async (p) => { if (await foldAll(p)) await p.click('.rc-panel[data-tab="car1"] .rc-pn-fold'); } },
  racefoldbox: { q: real('weekend', 'race'), t: 260, act: async (p) => { await p.evaluate(() => { const f = window.__fm; f.api.command({ type: 'box', driverId: f.config.playerDrivers[0], compound: 'H', when: 'now' }); window.advanceTime(600); }); await foldAll(p); } },
  racefoldback: { q: real('weekend', 'race'), t: 260, act: async (p) => { if (await foldAll(p)) { await p.waitForTimeout(250); await p.keyboard.press('h'); } } },
  wetmap:    { q: real('wet-weekend-race', 'race'), t: 300, act: async (p) => { if (await layoutOf(p) === 'port') await p.click('.rc-tabs [data-t="map"]'); } },
  qualilate: { q: real('weekend-quali', 'quali', '&speed=16'), t: 6, pre: sendOut, t2: 1085 },
  map:       { q: real('weekend', 'race'), t: 200, act: async (p) => { if (await layoutOf(p) === 'port') await p.click('.rc-tabs [data-t="map"]'); } },
  box:       { q: real('wet-weekend-race', 'race'), t: 200, act: async (p) => { await openCar(p, 1); await p.click('.rc-panel[data-tab="car1"] .rc-box'); } },
  box2:      { q: real('weekend', 'race'), t: 260, act: async (p) => { await openCar(p, 2); await p.click('.rc-panel[data-tab="car2"] .rc-box'); } },
  pracstart: { q: real('weekend', 'practice'), t: 0.7 },
  qualistart: { q: real('weekend-quali', 'quali'), t: 0.7 },
  racestart: { q: real('weekend', 'race'), t: 0.7 },
  boxtap:    { q: real('weekend', 'race'), t: 260, act: async (p) => { if (await layoutOf(p) !== 'desk') await openCar(p, 2); await p.click('.rc-panel[data-tab="car2"] .rc-box'); } },
  boxdone:   { q: real('weekend', 'race'), t: 260, act: async (p) => { if (await layoutOf(p) !== 'desk') await openCar(p, 2); await p.click('.rc-panel[data-tab="car2"] .rc-box'); await p.waitForTimeout(200); await p.click('.rc-panel[data-tab="car2"] [data-bp="ok"]'); } },
  qualimix:  { q: real('weekend-quali', 'quali'), t: 6, pre: (p) => p.evaluate(() => { const f = window.__fm; f.api.command({ type: 'sendOut', driverId: f.config.playerDrivers[0], compound: 'S', laps: 2 }); }), t2: 150 },
  strategy:  { q: real('wet-weekend-race', 'race'), t: 120, act: (p) => p.evaluate(() => window.__fm.ui.openStrategy()) },
  stratdry:  { q: real('weekend', 'race'), t: 0.5, act: (p) => p.evaluate(() => window.__fm.ui.openStrategy()) },
  pause:     { q: real('weekend', 'race'), t: 120, act: (p) => p.click('.rc-menu') },
  settings:  { q: real('weekend', 'race'), t: 120, act: async (p) => { await p.evaluate(() => window.__fm.ui.openMenu()); await p.click('[data-a="settings"]'); } },
  results:   { q: real('weekend', 'race', '&laps=3&speed=16'), t: 900, act: async (p) => { await p.evaluate(() => window.__fm.ui.showResults && window.__fm.ui.showResults()); } },
  qualires:  { q: real('weekend-quali', 'quali', '&speed=16'), t: 6, pre: sendOut, t2: 1300 },
  pracres:   { q: real('weekend', 'practice', '&speed=16'), t: 6, pre: sendProg, t2: 4000, act: async (p) => { await p.evaluate(() => window.__fm.ui.showResults && window.__fm.ui.showResults()); } },
};

// Runs in the page. Returns the findings for the current picture.
function auditPage(touch) {
  const W = innerWidth, H = innerHeight, out = [];
  const root = document.querySelector('.rc-root'); if (!root) return { out: ['no HUD'], info: {} };
  const modal = document.querySelector('.rc-modal:not([hidden])');
  const scope = modal || root;
  const cssOf = (e) => getComputedStyle(e);
  const name = (e) => { let s = e.tagName.toLowerCase(); const c = (e.getAttribute('class') || '').trim().split(/\s+/).filter(Boolean).slice(0, 2).join('.'); if (c) s += '.' + c; for (const a of ['data-tab', 'data-t', 'data-cam', 'data-x', 'data-v', 'data-a', 'data-opt']) if (e.hasAttribute(a)) s += `[${a.slice(5)}=${e.getAttribute(a)}]`; return s; };
  const where = (e) => { const p = e.closest('.rc-panel, .rc-tower, .rc-side, .rc-time, .rc-top, .rc-tabs, .rc-modal > *, .rc-stagefx > *'); return (p && p !== e ? name(p) + ' ' : '') + name(e); };
  const shown = (e) => { if (!e.getClientRects().length) return false; for (let n = e; n && n !== document.body; n = n.parentElement) { const c = cssOf(n); if (c.visibility === 'hidden' || c.display === 'none' || +c.opacity < 0.05) return false; } return true; };
  // the part of an element that its clipping parents let through
  const clipOf = (e) => {
    const r = e.getBoundingClientRect(); let l = r.left, t = r.top, rt = r.right, b = r.bottom, scrolled = false, cutBy = null;
    for (let n = e.parentElement; n && n !== document.documentElement; n = n.parentElement) {
      const c = cssOf(n); if (c.overflowX === 'visible' && c.overflowY === 'visible') continue;
      const q = n.getBoundingClientRect(); const scr = /auto|scroll/.test(c.overflowY + c.overflowX) && (n.scrollHeight > n.clientHeight + 1 || n.scrollWidth > n.clientWidth + 1);
      if (q.left > l + 1 || q.top > t + 1 || q.right < rt - 1 || q.bottom < b - 1) { if (scr) scrolled = true; else if (!cutBy) cutBy = n; }
      l = Math.max(l, q.left); t = Math.max(t, q.top); rt = Math.min(rt, q.right); b = Math.min(b, q.bottom);
    }
    return { r, l, t, rt, b, w: Math.max(0, rt - l), h: Math.max(0, b - t), scrolled, cutBy };
  };
  const text = (e) => (e.innerText || e.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 28);

  // 1. blocks: on screen, and not over each other
  const blocks = modal ? [] : [...root.querySelectorAll('.rc-head, .rc-wxchip, .rc-tower, .rc-time > *, .rc-dock, .rc-mapwrap, .rc-cams, .rc-wx, .rc-panel, .rc-tabs, .rc-banners > *, .rc-brief, .rc-lights, .rc-toast')].filter(shown);
  const lay = root.dataset.layout;
  const rects = blocks.map((e) => ({ e, r: e.getBoundingClientRect() }));
  for (const { e, r } of rects) {
    if (lay === 'port' && e.closest('.rc-sheet')) continue;                 // the phone sheet scrolls
    if (r.left < -1 || r.top < -1 || r.right > W + 1 || r.bottom > H + 1) out.push(`OFFSCREEN ${name(e)} ${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)}`);
  }
  for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
    const a = rects[i], b = rects[j]; if (a.e.contains(b.e) || b.e.contains(a.e)) continue;
    const ox = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left), oy = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
    if (ox > 2 && oy > 2) out.push(`OVERLAP ${name(a.e)} x ${name(b.e)} ${Math.round(ox)}x${Math.round(oy)}`);
  }

  // 2. controls and text: cut, truncated, too small to touch, over each other
  const leaves = [...scope.querySelectorAll('*')].filter((e) => {
    if (e.closest('svg') && e.tagName.toLowerCase() !== 'svg') return false;
    if (e.matches('button, input, select, a, [role="tab"], [role="button"]')) return true;
    return [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 0);
  }).filter(shown);
  const seen = [];
  for (const e of leaves) {
    const c = clipOf(e); const isBtn = e.matches('button, input, select, a');
    if (c.w < 1 || c.h < 1) continue;                                       // scrolled out of sight
    if (!c.scrolled && c.cutBy && (c.w < c.r.width - 1.5 || c.h < c.r.height - 1.5)) out.push(`CUT ${where(e)} "${text(e)}" by ${name(c.cutBy)} (${Math.round(c.w)}x${Math.round(c.h)} of ${Math.round(c.r.width)}x${Math.round(c.r.height)})`);
    if (c.r.left < -1 || c.r.right > W + 1 || ((c.r.top < -1 || c.r.bottom > H + 1) && !c.scrolled && !(lay === 'port' && e.closest('.rc-sheet')))) out.push(`OFFSCREEN ${where(e)} "${text(e)}"`);
    const cs = cssOf(e);
    if (e.scrollWidth > e.clientWidth + 1 && cs.overflowX !== 'visible' && !/auto|scroll/.test(cs.overflowX) && text(e)) out.push(`TRUNCATED ${where(e)} "${text(e)}" (${e.clientWidth} of ${e.scrollWidth})`);
    if (touch && isBtn && !e.disabled && cs.pointerEvents !== 'none' && (c.r.width < 39.5 || c.r.height < 39.5) && !e.closest('.rc-row')) out.push(`SMALL ${where(e)} "${text(e)}" ${Math.round(c.r.width)}x${Math.round(c.r.height)}`);
    seen.push({ e, c });
  }
  for (let i = 0; i < seen.length; i++) for (let j = i + 1; j < seen.length; j++) {
    const a = seen[i], b = seen[j]; if (a.e.contains(b.e) || b.e.contains(a.e)) continue;
    if (a.e.closest('.rc-row') && b.e.closest('.rc-row')) continue;          // tower rows slide past each other
    const pa = a.e.closest('.rc-panel, .rc-tower, .rc-side > *, .rc-time, .rc-top, .rc-tabs, .rc-modal, .rc-stagefx > *'), pb = b.e.closest('.rc-panel, .rc-tower, .rc-side > *, .rc-time, .rc-top, .rc-tabs, .rc-modal, .rc-stagefx > *');
    if (pa !== pb) continue;                                                // blocks are compared above
    const ox = Math.min(a.c.rt, b.c.rt) - Math.max(a.c.l, b.c.l), oy = Math.min(a.c.b, b.c.b) - Math.max(a.c.t, b.c.t);
    if (ox > 2.5 && oy > 2.5) out.push(`TEXT OVER ${where(a.e)} "${text(a.e)}" x ${name(b.e)} "${text(b.e)}" ${Math.round(ox)}x${Math.round(oy)}`);
  }

  // 3. panels and dialogs that scroll (a control out of sight)
  for (const e of scope.querySelectorAll('.rc-pn-body, .rc-st-body, .rc-pm, .rc-card, .rc-modal > *')) if (shown(e) && e.scrollHeight > e.clientHeight + 2 && /auto|scroll/.test(cssOf(e).overflowY)) out.push(`SCROLLS ${where(e)} ${e.clientHeight} of ${e.scrollHeight}`);
  if (document.documentElement.scrollWidth > W + 1) out.push(`PAGE WIDER ${document.documentElement.scrollWidth}`);

  // 4. the tower
  const info = { layout: lay, fit: root.dataset.fit || '' };
  const sc = root.querySelector('.rc-tw-scroll');
  if (!modal && sc && shown(sc)) {
    const q = sc.getBoundingClientRect(); const rows = [...sc.querySelectorAll('.rc-row')].filter(shown).map((e) => ({ e, r: e.getBoundingClientRect() }));
    const inView = rows.filter((x) => x.r.top >= q.top - 1 && x.r.bottom <= q.bottom + 1);
    const p1 = rows.find((x) => /^\s*1\s*$/.test((x.e.querySelector('.c-pos') || {}).textContent || ''));
    const mine = rows.filter((x) => x.e.classList.contains('is-player'));
    info.tower = `${inView.length}/${rows.length} rows, ${Math.round(rows[0] ? rows[0].r.height : 0)} px`;
    if (inView.length < rows.length) {
      if (lay !== 'port' && mine.some((x) => !inView.includes(x))) out.push('TOWER player car out of view');
      if (lay !== 'port' && p1 && !inView.includes(p1)) info.tower += ', P1 scrolled away';
    }
  }

  // 5. the clear stage rectangle: what the HUD reports, checked against the blocks
  const st = document.querySelector('.rc-stage'); const ui = window.__fm && window.__fm.ui;
  if (!modal && st && ui && ui.clearRect) {
    const s = st.getBoundingClientRect(); const cr = ui.clearRect();
    if (cr) {
      info.clear = `${Math.round(cr.x)},${Math.round(cr.y)} ${Math.round(cr.width)}x${Math.round(cr.height)}`;
      const a = { left: s.left + cr.x, top: s.top + cr.y, right: s.left + cr.x + cr.width, bottom: s.top + cr.y + cr.height };
      for (const { e, r } of rects) { if (e.matches('.rc-toast, .rc-brief, .rc-lights') || e.closest('.rc-banners')) continue; const ox = Math.min(a.right, r.right) - Math.max(a.left, r.left), oy = Math.min(a.bottom, r.bottom) - Math.max(a.top, r.top); if (ox > 2 && oy > 2) out.push(`CLEAR RECT covered by ${name(e)}`); }
      if (cr.width < 300 || cr.height < 200) out.push(`CLEAR RECT small ${info.clear}`);
    } else info.clear = 'none';
  }
  return { out: [...new Set(out)], info };
}

(async () => {
  const arg = (k, d) => { const a = process.argv.find((x) => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : d; };
  let sizes = arg('sizes', MAIN); if (sizes === 'all') sizes = ALL; if (sizes === 'main') sizes = MAIN;
  const names = arg('sc', 'quali,race').split(',');
  const sheet = arg('sheet', '');
  const browser = await chromium.launch({ channel: 'chromium', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
  let bad = 0; const files = [];
  try {
    for (const size of sizes.split(',')) {
      const [w, h] = size.split('x').map(Number); const touch = w <= 1180;
      for (const nm of names) {
        const sc = S[nm]; if (!sc) { console.log('unknown scenario', nm); continue; }
        const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: w >= 1280 ? 1 : 1.5, hasTouch: touch, isMobile: touch });
        const page = await ctx.newPage(); await page.route(/:8003\//, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: r.request().method() === 'GET' ? '[]' : '{}' })); const errs = [];
        page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 200)); });
        page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message.slice(0, 200)));
        try {
          await page.goto(`${BASE}?manual=1&${sc.q}`, { waitUntil: 'load' });
          await page.waitForFunction(() => window.__ready === true, null, { timeout: 40000 });
          await page.evaluate(() => document.fonts && document.fonts.ready);
          await run(page, sc.t);
          if (sc.pre) { await sc.pre(page); await run(page, sc.t2 || 0); }
          await page.waitForTimeout(700); await page.evaluate(() => window.advanceTime(0));
          if (sc.act) { await sc.act(page); await page.waitForTimeout(500); await page.evaluate(() => window.advanceTime(0)); }
          await page.waitForTimeout(500);
          const file = path.join(OUT, `fm_race_hud_builder-${TAG}-${w}x${h}-${nm}.png`);
          await page.screenshot({ path: file }); files.push({ file, w, h, nm });
          const a = await page.evaluate(auditPage, touch);
          const all = [...a.out, ...errs.map((e) => 'ERROR ' + e)];
          console.log(`${w}x${h} ${nm} [${a.info.layout}${a.info.fit ? ' fit ' + a.info.fit : ''}] tower ${a.info.tower || '-'} clear ${a.info.clear || '-'} ${all.length ? '' : 'OK'}`);
          for (const l of all.slice(0, 14)) console.log('   ' + l);
          if (all.length > 14) console.log(`   and ${all.length - 14} more`);
          bad += all.length;
        } catch (e) { console.log(`${w}x${h} ${nm} FAILED ${e.message.split('\n')[0]} ${errs.join(' | ')}`); bad++; }
        await ctx.close();
      }
    }
    // contact sheet: the shots side by side, so several sizes can be read in one picture
    if (sheet && files.length) {
      const cols = +arg('cols', files.length > 4 ? 3 : 2); const tile = Math.floor((1560 - 20 - 10 * (cols - 1)) / cols) + 14;
      const html = `<body style="margin:0;background:#3a3a44;font:600 13px system-ui;color:#fff"><div style="display:flex;flex-wrap:wrap;gap:10px;padding:10px;align-items:flex-start">${files.map((f) => `<div style="width:${tile - 14}px"><div style="padding:0 0 4px">${f.w}x${f.h} ${f.nm}</div><img src="http://localhost:8801/dev/shots/${path.basename(f.file)}?${Date.now()}" style="width:100%;display:block"></div>`).join('')}</div></body>`;
      const page = await browser.newPage({ viewport: { width: 1560, height: 900 } }); await page.route(/:8003\//, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: r.request().method() === 'GET' ? '[]' : '{}' }));
      await page.setContent(html, { waitUntil: 'load' }); await page.waitForTimeout(400);
      const out = path.join(OUT, `fm_race_hud_builder-${TAG}-sheet-${sheet}.png`);
      await page.screenshot({ path: out, fullPage: true }); console.log('sheet', out);
    }
  } finally { await browser.close(); }
  console.log(bad ? `${bad} FINDINGS` : 'CLEAN');
})();
