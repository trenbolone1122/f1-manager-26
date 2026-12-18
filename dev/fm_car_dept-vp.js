// Layout viewer for the car department screens (fm_car_dept), full shell at any viewport.
// usage: node dev/fm_car_dept-vp.js <w> <h> <spec,spec,...> [team | fixture:<name>] [tag]
//   spec  development | development:next | development:grid | development@project | development@reliability | development@research
//         facilities | facilities@upgrade | facilities@refurbish | engine | engine@supply | engine@pitch | engine@pitch2 (after an answer)
//   Writes dev/shots/fm_car_dept-u3-<w>x<h>-<spec>[-n].png (scrolled pages are tiled into few images) and prints layout findings.
const { chromium } = require('playwright');
// several sizes in one browser (audit only; add SHOTS=1 for the screenshots too): SIZES=375x812,667x375 node dev/fm_car_dept-vp.js 0 0 <specs> [team]
let [W, H] = [+process.argv[2] || 869, +process.argv[3] || 554];
const SIZES = process.env.SIZES ? process.env.SIZES.split(',').map((x) => x.split('x').map(Number)) : null;
const specs = (process.argv[4] || 'development').split(',');
const who = process.argv[5] || 'astonmartin'; const tag = process.argv[6] ? '-' + process.argv[6] : '';
const OUT = `/home/user/workspace/f1-manager-26/dev/shots/fm_car_dept-${process.env.SET || 'u3'}-`;
// PREP=fail1|second|fail2 (update 5): Rivian talks after a first failure, on the second attempt, after the second failure. Spec engine@rivian opens its pitch.
const PREP = process.env.PREP || '';
// CIRCUIT=<circuit id> with development:fit opens the Track fit tab the way a fit chip does (update 16).
const CIRCUIT = process.env.CIRCUIT || null;

const AUDIT = () => {
  const out = []; const vw = window.innerWidth; const touch = matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
  const modal = document.querySelector('#overlay .modal'); const scope = modal || document.querySelector('.main .page') || document.querySelector('.main');
  if (!scope) return ['no scope'];
  const name = (e) => `${e.tagName.toLowerCase()}${e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\s+/).slice(0, 3).join('.') : ''}"${(e.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 28)}"`;
  const vis = (e) => { const r = e.getBoundingClientRect(); if (r.width < 1 || r.height < 1) return false; const cs = getComputedStyle(e); return cs.visibility !== 'hidden' && cs.display !== 'none' && +cs.opacity > 0.05; };
  const all = [...scope.querySelectorAll('*')].filter(vis);
  const main = document.querySelector('.main');
  if (document.documentElement.scrollWidth > document.documentElement.clientWidth + 1) out.push(`hscroll document ${document.documentElement.scrollWidth} > ${document.documentElement.clientWidth}`);
  if (main && main.scrollWidth > main.clientWidth + 1) out.push(`hscroll main ${main.scrollWidth} > ${main.clientWidth}`);
  // cut by a card, a clipping ancestor or the viewport
  const seen = new Set();
  for (const e of all) {
    if (e.closest('.tbl-wrap') && e.closest('.tbl-wrap') !== e) continue;
    if (e.closest('.development-track, .engine-track, .development-range, .bar-track, .photo')) continue;
    const r = e.getBoundingClientRect(); let a = e.parentElement; let hit = null;
    while (a && a !== document.body) { const cs = getComputedStyle(a); const ar = a.getBoundingClientRect(); const clips = /hidden|clip|auto|scroll/.test(cs.overflowX) || a.classList.contains('card') || a.classList.contains('modal');
      if (clips && (r.right > ar.right + 1.5 || r.left < ar.left - 1.5)) { hit = a; break; } a = a.parentElement; }
    if (!hit && (r.right > vw + 1 || r.left < -1)) hit = document.body;
    if (hit) { let top = e; while (top.parentElement && top.parentElement !== hit && !seen.has(top.parentElement)) { const pr = top.parentElement.getBoundingClientRect(); const hr = hit.getBoundingClientRect(); if (pr.right > hr.right + 1.5 || pr.left < hr.left - 1.5) top = top.parentElement; else break; }
      if (!seen.has(top) && ![...seen].some((s) => s.contains(e))) { seen.add(top); out.push(`cut ${name(top)} by ${hit === document.body ? 'viewport' : name(hit).slice(0, 40)} (${Math.round(r.right - (hit === document.body ? vw : hit.getBoundingClientRect().right))}px)`); } }
  }
  // tables that scroll sideways
  for (const t of scope.querySelectorAll('.tbl-wrap')) if (t.scrollWidth > t.clientWidth + 1) out.push(`table scrolls sideways ${t.scrollWidth} > ${t.clientWidth} ${name(t).slice(0, 50)}`);
  for (const t of scope.querySelectorAll('.tabs, .seg')) if (t.scrollWidth > t.clientWidth + 1) out.push(`scrolls sideways ${t.scrollWidth} > ${t.clientWidth} ${name(t).slice(0, 50)}`);
  // text boxes
  const boxes = [];
  const CTRL = 'button, .btn, select, input, .rating, .pill, .seg';
  for (const e of all) {
    if (e.parentElement && e.parentElement.closest(CTRL) && !e.matches('.seg-opt')) continue;
    const own = [...e.childNodes].filter((n) => n.nodeType === 3 && n.textContent.trim());
    if (e.matches(CTRL) && !e.matches('.seg')) { const r = e.getBoundingClientRect(); const rg = document.createRange(); const lines = new Set(); const tw = document.createTreeWalker(e, NodeFilter.SHOW_TEXT); let tn; while ((tn = tw.nextNode())) { if (!tn.textContent.trim()) continue; rg.selectNodeContents(tn); for (const q of rg.getClientRects()) if (q.width > 1) lines.add((q.top + q.bottom) / 2); } const ys = [...lines].sort((p, q) => p - q); let nl = 0, last = -1e9; for (const y of ys) { if (y - last > 8) nl++; last = y; } boxes.push({ e, x0: r.left, y0: r.top, x1: r.right, y1: r.bottom, lines: e.matches('select, input') ? 1 : Math.max(1, nl), text: (e.textContent || '').trim(), ctrl: true }); }
    else if (own.length) { const rg = document.createRange(); let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; const lines = new Set();
      for (const n of own) { rg.selectNodeContents(n); for (const r of rg.getClientRects()) { if (r.width < 1) continue; x0 = Math.min(x0, r.left); y0 = Math.min(y0, r.top); x1 = Math.max(x1, r.right); y1 = Math.max(y1, r.bottom); lines.add(Math.round(r.top / 4)); } }
      if (x1 > x0) boxes.push({ e, x0, y0, x1, y1, lines: lines.size, text: own.map((n) => n.textContent.trim()).join(' ') }); }
    else if (e.matches('img, svg')) { const r = e.getBoundingClientRect(); boxes.push({ e, x0: r.left, y0: r.top, x1: r.right, y1: r.bottom, lines: 1, text: '' }); }
  }
  const clipRect = (e) => { let a = e.parentElement; let x0 = -1e9, y0 = -1e9, x1 = 1e9, y1 = 1e9; while (a && a !== document.body) { const cs = getComputedStyle(a); if (!a.matches('.main, .modal-body') && /hidden|clip|auto|scroll/.test(cs.overflowY + cs.overflowX)) { const r = a.getBoundingClientRect(); x0 = Math.max(x0, r.left); y0 = Math.max(y0, r.top); x1 = Math.min(x1, r.right); y1 = Math.min(y1, r.bottom); } a = a.parentElement; } return { x0, y0, x1, y1 }; };
  for (const b of boxes) { const c = clipRect(b.e); b.x0 = Math.max(b.x0, c.x0); b.y0 = Math.max(b.y0, c.y0); b.x1 = Math.min(b.x1, c.x1); b.y1 = Math.min(b.y1, c.y1); }
  const live = boxes.filter((b) => b.x1 - b.x0 > 1 && b.y1 - b.y0 > 1);
  const sticky = (e) => !!e.closest('.development-actions, .engine-actions, .modal-actions, .modal-head');
  const ov = new Set();
  for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) { const a = live[i], b = live[j];
    if (a.e.contains(b.e) || b.e.contains(a.e)) continue; if ((a.e.closest('.facilities-top') && b.e.closest('.facilities-head')) || (b.e.closest('.facilities-top') && a.e.closest('.facilities-head'))) continue; if (a.e.parentElement === b.e.parentElement && (a.e.matches('svg') || b.e.matches('svg')) && (a.e.matches('select, input') || b.e.matches('select, input'))) continue; if (sticky(a.e) !== sticky(b.e)) continue;
    const w = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0); const hh = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
    if (w > 3 && hh > Math.max(4, 0.6 * Math.min(a.y1 - a.y0, b.y1 - b.y0))) { const k = `overlap ${name(a.e)} / ${name(b.e)} (${Math.round(w)}x${Math.round(hh)})`; if (!ov.has(k)) { ov.add(k); out.push(k); } } }
  // numbers split from their unit, short labels broken over lines
  for (const b of live) { if (!b.ctrl && b.lines > 1 && /\d/.test(b.text) && b.text.length <= 30 && !b.e.closest('p, .note, .development-hint, .engine-hint, .facilities-blurb')) out.push(`number wraps ${name(b.e)}`); }
  for (const b of live) { if (b.lines > 1 && b.e.matches('.btn, .pill, .seg-opt, .tab, .stat-label, th')) out.push(`label wraps ${name(b.e)}`); }
  // ellipsis and clamps
  for (const e of all) { const cs = getComputedStyle(e); if (cs.textOverflow === 'ellipsis' && e.scrollWidth > e.clientWidth + 1) out.push(`ellipsis ${name(e)}`); if (cs.webkitLineClamp && cs.webkitLineClamp !== 'none' && e.scrollHeight > e.clientHeight + 2) out.push(`clamped ${name(e)}`); }
  // touch targets
  if (touch) for (const e of scope.querySelectorAll('button, a[href], select, input, .seg-opt, .tab')) { if (!vis(e)) continue; const r = e.getBoundingClientRect(); if (r.height < 39.5 || r.width < 39.5) out.push(`small target ${Math.round(r.width)}x${Math.round(r.height)} ${name(e)}`); }
  return [...new Set(out)];
};

(async () => {
  const browser = await chromium.launch({ channel: 'chromium', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  try { for (const sz of SIZES || [[W, H]]) { [W, H] = sz;
    const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    const page = await ctx.newPage(); const errs = []; let blocked = 0;
    page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 200)); }); page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message.slice(0, 200)));
    // The save server is answered here: nothing this viewer does reaches the real one (the autosave fires after any change made in a dialog).
    await page.route(/^https?:\/\/(localhost|127\.0\.0\.1):8003\//, (route) => {
      const req = route.request(); const u = new URL(req.url()); const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
      if (u.pathname === '/api/health') return json({ ok: true, game: 'f1-manager-26' });
      if (u.pathname === '/api/saves' && req.method() === 'GET') return json([]);
      if (/^\/api\/saves\/[^/]+$/.test(u.pathname) && req.method() !== 'GET') { blocked++; return json({ ok: true, code: 'TEST-0000', updated: Date.now() }); }
      return json({ detail: 'Not part of this viewer.' }, 404);
    });
    await page.goto('http://localhost:8801/index.html?nogl=1', { waitUntil: 'load' });
    await page.waitForFunction(() => window.__ready === true, null, { timeout: 90000 }); await page.waitForTimeout(800);
    await page.evaluate(async ([w, fileText]) => {
      let st;
      if (fileText) { st = window.__game.game.deserialize(fileText); }      // file:<absolute path>: a save read from disk, loaded the normal way, in memory only
      else if (w.startsWith('fixture:')) { const txt = await (await fetch('dev/fixtures/' + w.slice(8) + '.json')).text(); const g = window.__game.game; st = typeof g.deserialize === 'function' ? g.deserialize(txt) : JSON.parse(txt); }   // the normal load path (migrate), in memory only
      else st = window.__game.game.newGame({ manager: { name: 'Alex Morgan', cc: 'us', background: 'engineer' }, teamId: w, settings: {} });
      window.__shell.setState(st); window.__shell.nav('hub');       // no save is written
      const C = await import('./js/mgr/car.js'); const id = st.teamId;
      if (!fileText && !w.startsWith('fixture:')) { try { C.startProject(st, id, { kind: 'upgrade', part: 'floor', focus: C.partById.floor.focus[0].id, intensity: 'normal', testing: 'standard' }); C.startProject(st, id, { kind: 'reliability', part: 'gearbox', intensity: 'normal', testing: 'standard' }); const fl = C.facilityList(st, id).find((f) => f.level < f.maxLevel); if (fl) { const r = C.startFacilityProject(st, id, fl.id, 'upgrade'); if (r && r.ok === false) console.error('seed fac ' + JSON.stringify(r)); } } catch (e) { console.error('seed ' + e.message); } }
    }, [who, who.startsWith('file:') ? require('fs').readFileSync(who.slice(5), 'utf8') : null]);
    if (PREP) { const info = await page.evaluate(async (prep) => {
      const C = await import('./js/mgr/car.js'); const S = await import('./js/mgr/services.js'); const st = window.__game.state; const id = st.teamId;
      const fail = () => { let r; for (let k = 0; k < 3; k++) { const d = C.defaultOffer(st, 'rivian'); r = C.proposeWorks(st, id, 'rivian', { years: 3, naming: 'none', support: 0, funding: Math.round(d.funding * (1.6 + 0.1 * k) / 1e6) * 1e6 }); if (r.status !== 'counter') break; } return r; };
      const out = [fail().reason];
      if (prep === 'second' || prep === 'fail2') st.date = S.addDays(st.date, 14);
      if (prep === 'fail2') out.push(fail().reason);
      window.__shell.nav('hub'); return out.join(' | ') + ' @ ' + st.date;
    }, PREP); console.log('  prep', PREP, info); }
    await page.waitForTimeout(600);
    const mont = await (await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 })).newPage();
    const tile = async (bufs, path) => {
      const per = W >= H ? Math.max(1, Math.floor(1650 / H)) : Math.max(1, Math.floor(1650 / W)); let n = 0;
      for (let i = 0; i < bufs.length; i += per) {
        const part = bufs.slice(i, i + per);
        await mont.setViewportSize(W >= H ? { width: W, height: part.length * (H + 6) } : { width: part.length * (W + 6), height: H });
        await mont.setContent(`<body style="margin:0;background:#f0f;display:flex;flex-direction:${W >= H ? 'column' : 'row'};gap:6px">${part.map((b) => `<img style="display:block;width:${W}px;height:${H}px" src="data:image/png;base64,${b.toString('base64')}">`).join('')}</body>`);
        await mont.waitForTimeout(150);
        const p = `${path}${bufs.length > per ? '-' + (++n) : ''}.png`; await mont.screenshot({ path: p }); console.log('  shot', p.replace('/home/user/workspace/f1-manager-26/', ''));
      }
    };
    const capture = async (sel, name, max = 8) => {
      if (SIZES && !process.env.SHOTS) return;
      const bufs = []; const info = await page.evaluate((s) => { const e = document.querySelector(s); if (!e) return null; e.scrollTop = 0; return { sh: e.scrollHeight, ch: e.clientHeight }; }, sel);
      if (!info) { console.log('  no', sel); bufs.push(await page.screenshot()); await tile(bufs, OUT + `${W}x${H}-${name}${tag}`); return; }
      const step = Math.max(120, info.ch - 70);
      for (let y = 0, i = 0; i < max; i++, y += step) { await page.evaluate(([s, yy]) => { document.querySelector(s).scrollTop = yy; }, [sel, y]); await page.waitForTimeout(200); bufs.push(await page.screenshot()); if (y + info.ch >= info.sh - 2) break; }
      await page.evaluate((s) => { document.querySelector(s).scrollTop = 0; }, sel);
      await tile(bufs, OUT + `${W}x${H}-${name}${tag}`);
    };
    const audit = async (name) => { await page.evaluate(() => Promise.race([Promise.all(document.getAnimations().filter((a) => a.effect && a.effect.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))), new Promise((r) => setTimeout(r, 1500))])); const f = await page.evaluate(AUDIT); console.log(`${name} @ ${W}x${H}: ${f.length ? f.length + ' findings' : 'clean'}`); for (const x of f) console.log('   - ' + x); };
    const closeModal = async () => { const x = page.locator('#overlay .modal-x').first(); if (await x.count()) { await x.click(); await page.waitForTimeout(300); } };
    const tap = async (loc) => { if (!(await loc.count())) throw new Error('no such control in this state'); await loc.scrollIntoViewIfNeeded({ timeout: 5000 }); await loc.click({ timeout: 8000 }); await page.waitForTimeout(450); };

    for (const spec of specs) {
      const m = /^([a-z]+)(?::([a-z]+))?(?:@([a-z0-9]+))?$/.exec(spec); if (!m) { console.log('bad spec', spec); continue; }
      const [, screen, tabId, dlg] = m; const name = spec.replace(':', '-').replace('@', '-dlg-');
      await closeModal();
      await page.evaluate(([s, t, c]) => window.__shell.nav(s, c ? { tab: 'fit', circuit: c } : t ? { tab: t } : { tab: 'car' }), [screen, tabId, !dlg && (tabId === 'fit' ? CIRCUIT : null)]); await page.waitForTimeout(700);
      if (!dlg) { await audit(spec); await capture('.main', name); continue; }
      try {
        if (screen === 'development') {
          if (dlg === 'research') { await page.evaluate(() => window.__shell.nav('development', { tab: 'next' })); await page.waitForTimeout(500); }
          const trow = (nm) => page.locator(`.development-trow:has(.development-tname b:text-is("${nm}")) .development-tbtn .btn`);
          if (dlg === 'floor') await tap(trow('Floor').first());                    // update 13: a part far from the frontier
          else if (dlg === 'floorstd') { await tap(trow('Floor').first()); await tap(page.locator('.modal .seg-opt:has-text("Standard")').nth(1)); }      // standard aero testing, short of runs or not
          else if (dlg === 'rearwing') { await tap(page.locator('.development-part:has(.development-part-name b:has-text("Rear wing")) .development-part-btn .btn').first()); await tap(page.locator('.modal .seg-opt:has-text("Low drag")').first()); }      // update 16: a low drag project, circuit by circuit
          else if (dlg === 'suspension') await tap(page.locator('.development-part:has(.development-part-name b:has-text("Suspension")) .development-part-btn .btn').first());
          else if (dlg === 'chassis') await tap(trow('Chassis').first());           // next year's chassis
          else if (dlg === 'bspec') await tap(trow('Chassis').nth(1));              // the B specification
          else await tap(page.locator('.page-head .btn-primary, .page .btn-primary').first());
          if (dlg === 'reliability') await tap(page.locator('.modal .seg-opt:has-text("Reliability")').first());
        }
        if (screen === 'facilities') await tap(page.locator(dlg === 'refurbish' ? '.facilities-foot .btn:has-text("Refurbish"):not([disabled])' : '.facilities-foot .btn:has-text("Upgrade"):not([disabled])').first());
        if (screen === 'engine') {
          if (dlg === 'supply') await tap(page.locator('.engine-sup .btn:not([disabled])').nth(1));
          if (dlg === 'switch') await tap(page.locator('.engine-sup:not(.is-mine) .btn:not([disabled])').nth(0));
          else if (dlg === 'rivian') await tap(page.locator('.engine-pro-card:has(h3:has-text("Rivian")) .btn').first());
          else { { const ot = page.locator('.engine-pro-card .btn:has-text("Open talks"), .engine-pro-card .btn:has-text("Resume talks")'); await tap(dlg === 'pitch2' && await ot.count() ? ot.first() : page.locator('.engine-pro-card .btn:not([disabled])').first()); } if (dlg === 'pitch2') { await tap(page.locator('.engine-actions .btn-primary').first()); } }
        }
        await audit(spec); await capture('#overlay .modal-body', name, 6);
      } catch (e) { console.log('  dialog failed', spec, e.message.slice(0, 160)); }
      await closeModal();
    }
    if (blocked) console.log(`  (${blocked} save requests answered locally, none sent)`);
    if (errs.length) console.log('ERRORS', errs.slice(0, 5));
    await mont.context().close(); await ctx.close();
  } } catch (e) { console.log('FAILED', e.message.slice(0, 300)); } finally { await browser.close(); }
})();
