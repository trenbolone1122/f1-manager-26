// fm_people_dept, update 3: walks every tab, card, table and dialog of Drivers, Staff and Academy at the given sizes,
// saves shots to dev/shots/fm_people_dept-u3-<w>x<h>-<view>.png and prints layout findings.
// usage: NODE_PATH=/home/user/node_modules flock -w 900 /tmp/fm-dom.lock timeout 900 node dev/fm_people_dept-u3.cjs <WxH[,WxH...]> [--views a,b] [--fixture name] [--team id] [--noshots]
const { chromium } = require('playwright');
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };
const sizes = (args[0] || '869x554').split(',').map((s) => s.split('x').map(Number));
const only = opt('views', '') ? opt('views', '').split(',') : null;
const fixture = opt('fixture', ''), team = opt('team', 'astonmartin'), noshots = args.includes('--noshots');

// ---- runs in the page ----
function audit() {
  const out = [], vw = innerWidth;
  const modal = [...document.querySelectorAll('.modal-back')].pop();
  const scope = modal || document.querySelector('.main') || document.body;
  const name = (el) => { const t = (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 34); const c = typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : ''; return `${el.tagName.toLowerCase()}${c} "${t}"`; };
  const shown = (el) => { const cs = getComputedStyle(el); return cs.visibility !== 'hidden' && cs.display !== 'none' && +cs.opacity > 0.05; };
  if (document.documentElement.scrollWidth > vw + 1) out.push(`PAGE-X ${document.documentElement.scrollWidth} > ${vw}`);
  const main = document.querySelector('.main'); if (main && main.scrollWidth > main.clientWidth + 1) out.push(`MAIN-X ${main.scrollWidth} > ${main.clientWidth}`);
  const mb = [...document.querySelectorAll('.modal-body')].pop(); if (mb && mb.scrollWidth > mb.clientWidth + 1) out.push(`MODAL-X ${mb.scrollWidth} > ${mb.clientWidth}`);
  const md = [...document.querySelectorAll('.modal')].pop(); if (md) { const r = md.getBoundingClientRect(); if (r.left < -1 || r.right > vw + 1 || r.top < -1 || r.bottom > innerHeight + 1) out.push(`MODAL-OUT ${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.right)}x${Math.round(r.bottom)}`); }
  const COARSE = matchMedia('(pointer: coarse)').matches;
  const CONTROL = 'button, select, input, .rating, .pill, .avatar, .seg-opt, [role=tab], .drivers-range, .drivers-int';
  const skip = (el) => el.closest('.drivers-num, .avatar img, svg, option, .toast');
  const clip = (el) => {
    let L = -1e9, R = 1e9, B = 1e9, scroller = null, yScroll = false;
    for (let p = el.parentElement; p && p !== document.documentElement; p = p.parentElement) {
      const cs = getComputedStyle(p), r = p.getBoundingClientRect();
      if (cs.overflowY === 'auto' || cs.overflowY === 'scroll') yScroll = true;
      if (cs.overflowX !== 'visible') { if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && p.scrollWidth > p.clientWidth + 1) scroller = p; L = Math.max(L, r.left); R = Math.min(R, r.right); }
      if (!yScroll && (cs.overflowY === 'hidden' || cs.overflowY === 'clip')) B = Math.min(B, r.bottom);
    }
    return { L: Math.max(L, 0), R: Math.min(R, vw), B, scroller };
  };
  const boxes = [], scrollers = new Set();
  const textRect = (el) => {
    const rects = [];
    for (const n of el.childNodes) if (n.nodeType === 3 && n.textContent.trim()) { const rg = document.createRange(); rg.selectNodeContents(n); for (const r of rg.getClientRects()) if (r.width > 0.5 && r.height > 0.5) rects.push(r); }
    if (!rects.length) return null;
    const lines = new Set(rects.map((r) => Math.round(r.top / 4)));
    return { left: Math.min(...rects.map((r) => r.left)), right: Math.max(...rects.map((r) => r.right)), top: Math.min(...rects.map((r) => r.top)), bottom: Math.max(...rects.map((r) => r.bottom)), lines: lines.size };
  };
  for (const el of scope.querySelectorAll('*')) {
    if (skip(el) || !shown(el)) continue;
    const isControl = el.matches(CONTROL);
    let r = null, kind = '';
    if (isControl) { const b = el.getBoundingClientRect(); if (b.width < 1 || b.height < 1) continue; r = { left: b.left, right: b.right, top: b.top, bottom: b.bottom, lines: 1 }; kind = 'ctl'; }
    else { if (el.closest(CONTROL)) continue; r = textRect(el); kind = 'txt'; if (!r) continue; }
    const c = clip(el);
    if (c.scroller) { scrollers.add(c.scroller); }
    else if (r.right > c.R + 1.5 || r.left < c.L - 1.5) out.push(`CLIP-X ${name(el)} by ${Math.round(Math.max(r.right - c.R, c.L - r.left))}px`);
    if (r.bottom > c.B + 3.5) out.push(`CLIP-Y ${name(el)} by ${Math.round(r.bottom - c.B)}px`);
    if (kind === 'txt') {
      const cs = getComputedStyle(el), t = el.textContent.trim().replace(/\s+/g, ' ');
      if (cs.overflow !== 'visible' && el.scrollWidth > el.clientWidth + 1) out.push(`TRUNC ${name(el)}`);
      if (r.lines > 1 && t.length <= 26 && el.children.length === 0 && !el.matches('.drv-name small, .staff-name small, .is-long')) out.push(`${/\d/.test(t) ? 'WRAP-NUM' : 'WRAP'} ${name(el)} on ${r.lines} lines`);
    } else if (COARSE && el.matches('button, select, input, [role=tab], .seg-opt') && !el.disabled) {
      const b = el.getBoundingClientRect();
      if (b.height < 39.5 || b.width < 39.5) { const hit = el.matches('.seg-opt') ? el.closest('.seg').getBoundingClientRect().height : b.height; if (hit < 39.5 || b.width < 39.5) out.push(`TOUCH ${name(el)} ${Math.round(b.width)}x${Math.round(b.height)}`); }
    }
    let vl = r.left, vr = r.right, vt = r.top, vb = r.bottom;
    for (let p = el.parentElement; p && p !== document.documentElement; p = p.parentElement) { const cs = getComputedStyle(p); if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue; const q = p.getBoundingClientRect(); vl = Math.max(vl, q.left); vr = Math.min(vr, q.right); vt = Math.max(vt, q.top); vb = Math.min(vb, q.bottom); }
    if (vr - vl < 3 || vb - vt < 3) continue;
    if (kind === 'txt') { const fs = parseFloat(getComputedStyle(el).fontSize) || 14; const lines = r.lines || 1; const slack = Math.max(0, ((r.bottom - r.top) / lines - fs * 0.8) / 2); vt = Math.max(vt, r.top + slack); vb = Math.min(vb, r.bottom - slack); }   // glyph box, not line box
    boxes.push({ el, r: { left: vl, right: vr, top: vt, bottom: vb }, kind });
  }
  for (const s of scrollers) out.push(`SCROLL-X ${name(s).slice(0, 30)} ${s.scrollWidth} > ${s.clientWidth}`);
  boxes.sort((a, b) => a.r.left - b.r.left);
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i], b = boxes[j];
    if (b.r.left >= a.r.right - 2) break;
    const ox = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left), oy = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
    const lim = 2;      // line boxes of tight headings touch by a few px without the glyphs meeting
    if (ox <= lim || oy <= lim || a.el.contains(b.el) || b.el.contains(a.el)) continue;
    out.push(`OVERLAP ${name(a.el)} with ${name(b.el)} ${Math.round(ox)}x${Math.round(oy)}`);
  }
  const seen = new Map(); for (const o of out) { const k = o.replace(/"[^"]*"/g, '""').replace(/\d+/g, '#'); seen.set(k, (seen.get(k) || 0) + 1); if (seen.get(k) > 2) continue; seen.set('+' + o, 1); }
  return [...seen.keys()].filter((k) => k[0] === '+').map((k) => k.slice(1)).concat([...seen.entries()].filter(([k, n]) => k[0] !== '+' && n > 2).map(([k, n]) => `   (${n} of: ${k.slice(0, 60)})`));
}

const nav = (page, screen, params = {}) => page.evaluate(([s, p]) => window.__shell.nav(s, p), [screen, params]);
const closeModals = async (page) => { for (let i = 0; i < 4; i++) { if (!(await page.locator('.modal').count())) break; const x = page.locator('.modal-x').last(); const y = (await x.count()) ? x : page.locator('.modal .btn').filter({ hasText: /^\s*(Not now|Close)\s*$/ }).last();      /* talks have no X since update 5: they end with their own button */ if (!(await y.count())) break; await y.click({ timeout: 2000 }).catch(() => {}); await page.waitForTimeout(250); } };
const clickBtn = async (page, re, scope = '') => { const loc = page.locator(`${scope} button:visible`).filter({ hasText: re }); const n = await loc.count(); for (let i = 0; i < n; i++) if (await loc.nth(i).isEnabled()) { await loc.nth(i).click({ timeout: 4000 }); return true; } return false; };
const firstRow = async (page) => { const loc = page.locator('.main .tbl tbody tr:visible, .main .drivers-mrow:visible').first(); if (!(await loc.count())) return false; await loc.click({ timeout: 4000, position: { x: 30, y: 12 } }); return true; };

const VIEWS = [
  ['staff-team', async (p) => { await nav(p, 'staff', { tab: 'team' }); }],
  ['staff-market', async (p) => { await nav(p, 'staff', { tab: 'market', k: 1 }); }],
  ['staff-profile', async (p) => { await nav(p, 'staff', { tab: 'market', k: 2 }); await p.waitForTimeout(300); return firstRow(p); }],
  ['staff-talks', async (p) => { await nav(p, 'staff', { tab: 'market', k: 3 }); await p.waitForTimeout(300); return clickBtn(p, /^\s*Open talks/, '.main'); }],
  ['staff-renew', async (p) => { await nav(p, 'staff', { tab: 'team', k: 4 }); await p.waitForTimeout(300); return clickBtn(p, /^\s*Renew/, '.main'); }],
  ['staff-release', async (p) => { await nav(p, 'staff', { tab: 'team', k: 5 }); await p.waitForTimeout(300); return clickBtn(p, /^\s*Release/, '.main'); }],
  ['drivers-lineup', async (p) => { await nav(p, 'drivers', { tab: 'lineup' }); }],
  ['drivers-market', async (p) => { await nav(p, 'drivers', { tab: 'market', k: 1 }); }],
  ['drivers-paddock', async (p) => { await nav(p, 'drivers', { tab: 'paddock' }); }],
  ['driver-profile', async (p) => { await nav(p, 'drivers', { tab: 'market', k: 2 }); await p.waitForTimeout(300); return firstRow(p); }],
  ['driver-talks', async (p) => { await nav(p, 'drivers', { tab: 'market', k: 3 }); await p.waitForTimeout(300); await p.locator('.main .toggle').first().click({ timeout: 3000 }).catch(() => {}); await p.waitForTimeout(300); if (!(await firstRow(p))) return false; await p.waitForTimeout(300); return clickBtn(p, /^\s*Race seat talks/, '.modal'); }],
  ['driver-renew', async (p) => { await nav(p, 'drivers', { tab: 'lineup', k: 4 }); await p.waitForTimeout(300); return clickBtn(p, /^\s*Renew/, '.main'); }],
  ['driver-promote', async (p) => { await nav(p, 'drivers', { tab: 'lineup', k: 5 }); await p.waitForTimeout(300); return clickBtn(p, /^\s*Give him a race seat/, '.main'); }],
  ['academy-drivers', async (p) => { await nav(p, 'academy', { tab: 'drivers' }); }],
  ['academy-scouting', async (p) => { await nav(p, 'academy', { tab: 'scouting' }); }],
  ['academy-book', async (p) => { await nav(p, 'academy', { tab: 'drivers', k: 2 }); await p.waitForTimeout(300); return clickBtn(p, /^\s*Book first practice/, '.main'); }],
  ['academy-profile', async (p) => { await nav(p, 'academy', { tab: 'scouting', k: 3 }); await p.waitForTimeout(300); return firstRow(p); }],
  ['staff-vacant', async (p) => { await p.evaluate(() => import('/js/mgr/people.js').then((P) => { const s = window.__state, t = s.teams[s.teamId]; P.releaseStaff(s, t.staff.td); P.releaseStaff(s, t.staff.re[0]); })); await nav(p, 'staff', { tab: 'team', k: 9 }); }],
];

(async () => {
  const browser = await chromium.launch({ channel: 'chromium', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
  try {
    for (const [W, H] of sizes) {
      const touch = W < 1100 || H < 620;
      const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: W <= 480 ? 2 : 1, isMobile: touch, hasTouch: touch });
      const page = await ctx.newPage();
      await page.route(/:8003\//, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: r.request().method() === 'GET' ? '[]' : '{}' }));
      const errs = [];
      page.on('console', (m) => { if (m.type() === 'error' && !/404|Failed to load resource/.test(m.text())) errs.push(m.text().slice(0, 200)); });
      page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message.slice(0, 200)));
      await page.goto(`http://localhost:8801/dev/screen.html?screen=staff&team=${team}${fixture ? '&fixture=' + fixture : ''}&nogl=1`, { waitUntil: 'load', timeout: 60000 });
      await page.waitForFunction(() => window.__ready === true, null, { timeout: 60000 });
      await page.waitForTimeout(500);
      let total = 0;
      for (const [id, open] of VIEWS) {
        if (only && !only.includes(id)) continue;
        try {
          await closeModals(page);
          const ok = await open(page);
          await page.waitForTimeout(500);
          await page.waitForFunction(() => { const m = [...document.querySelectorAll('.modal')].pop(); return !m || (getComputedStyle(m).transform === 'none' && +getComputedStyle(m.parentElement).opacity > 0.99); }, null, { timeout: 5000 }).catch(() => {});
          await page.waitForFunction(() => [...document.images].every((i) => i.complete || i.loading === 'lazy'), null, { timeout: 4000 }).catch(() => {});
          await page.waitForTimeout(150);
          if (ok === false) { console.log(`${W}x${H} ${id}: could not open`); continue; }
          const found = await page.evaluate(audit);
          total += found.length;
          console.log(`${W}x${H} ${id}: ${found.length ? '' : 'clean'}`); for (const f of found.slice(0, 14)) console.log('    ' + f);
          if (!noshots) {
            const base = `dev/shots/fm_people_dept-u3-${W}x${H}-${id}`;
            await page.screenshot({ path: `${base}.png`, timeout: 60000 });
            const more = await page.evaluate(() => { const m = document.querySelector('.modal-body') || document.querySelector('.main'); const left = m.scrollHeight - m.clientHeight; if (left < 40) return 0; m.scrollTop = Math.min(left, m.clientHeight - 60); return left; });
            if (more) { await page.waitForTimeout(200); await page.screenshot({ path: `${base}-b.png`, timeout: 60000 }); await page.evaluate(() => { const m = document.querySelector('.modal-body') || document.querySelector('.main'); m.scrollTop = m.scrollHeight; }); await page.waitForTimeout(200); await page.screenshot({ path: `${base}-c.png`, timeout: 60000 }); }
          }
        } catch (e) { console.log(`${W}x${H} ${id}: FAILED ${String(e.message).split('\n')[0].slice(0, 160)}`); }
      }
      await closeModals(page);
      console.log(`${W}x${H} total findings ${total}${errs.length ? ' console errors: ' + errs.slice(0, 4).join(' | ') : ''}`);
      await ctx.close();
    }
  } finally { await browser.close(); }
})();
