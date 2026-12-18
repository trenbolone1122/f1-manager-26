// Flows for dev/layout-audit.mjs (fm_phone_tester): how each dialog and each race HUD mode is reached.
// Every flow is tolerant: a button that is not there is skipped, never an error. State names become file names.

const byText = (page, scope, re) => page.locator(`${scope} button, ${scope} a.btn`).filter({ hasText: re }).first();

export async function dialogs(c) {
  const { page, state, nav, click, begin, settle, closeModal, over, left, boot } = c;
  const modalOpen = async () => (await page.locator('.modal').count()) > 0;
  // open something from a screen, audit the dialog (and its tabs), close it
  const dlg = async (name, screen, open, opt = {}) => {
    if (over()) { left.push(name); return false; }
    if (opt.nav !== false) await nav(screen);
    if (opt.tab) await click(page.locator('.main [role=tab]').filter({ hasText: opt.tab }).first());
    let ok = false; try { ok = await open(); } catch (e) { ok = false; }
    if (!ok || !(await modalOpen())) { if (opt.inline && ok) { await state(name, screen); return true; } console.log(`  (no dialog for ${name}: click ${ok}, on ${await page.evaluate(() => window.__shell.screen + ' ' + (window.__game.state ? window.__game.state.phase + ' ' + window.__game.state.date : 'no state') + ' | ' + [...document.querySelectorAll('.toast, .modal, .sheet, .ask')].map((e) => e.className + ':' + e.innerText.slice(0, 60)).join(' / ') + ' | mains ' + document.querySelectorAll('.main').length + ' btns ' + [...document.querySelectorAll('.main button')].map((e) => JSON.stringify(e.textContent.slice(0, 14)) + (e.disabled ? '!' : '') + (e.offsetParent ? '' : '(hidden)')).slice(0, 16).join(','))})`); return false; }
    await settle(250); await state(name, screen);
    const tabs = await page.locator('.modal [role=tab]').count();
    for (let i = 1; i < Math.min(tabs, 4); i++) { if (await click(page.locator('.modal [role=tab]').nth(i))) await state(`${name}.tab${i + 1}`, screen); }
    if (opt.then) await opt.then();
    if (!opt.keep) await closeModal();
    return true;
  };
  const btn = (re, scope = '.main') => () => click(byText(page, scope, re));

  if (!process.env.LA_SKIP_MAIN) {
  // the user's own career from the released build (Aston Martin, 9 March 2026, a title partner on the nose)
  if (!(await begin({ fixture: 'user-released-save' }))) await begin({});
  // shell
  if (!over()) { await nav('hub'); await page.evaluate(() => window.__shell.openMenu && window.__shell.openMenu()); await settle(350); await state('menu', 'hub'); await page.keyboard.press('Escape'); await settle(200); await page.evaluate(() => { const b = document.querySelector('.sheet-back, .drawer-back, .modal-back'); if (b) b.click(); }); await settle(200); }
  if (!over()) { await nav('inbox'); if (await click(page.locator('.main .msg, .main .inbox-list button').first())) await state('inbox.message', 'inbox'); }
  await dlg('calendar.round', 'calendar', () => click(page.locator('.main .cal-row, .main .cal button').first()));
  await dlg('settings.quit', 'settings', btn(/quit to title/i));
  // car
  await dlg('development.new-project', 'development', btn(/new project/i));
  await dlg('development.develop', 'development', btn(/^\s*develop/i));
  await dlg('development.next-car', 'development', btn(/^\s*(new|start|plan)/i), { tab: /2027|next/i });
  await dlg('facilities.upgrade', 'facilities', btn(/^\s*upgrade/i));
  await dlg('facilities.refurbish', 'facilities', btn(/^\s*refurbish/i));
  await dlg('engine.renew', 'engine', btn(/^\s*renew/i));
  await dlg('engine.switch', 'engine', btn(/^\s*switch/i));
  await dlg('engine.pitch', 'engine', btn(/open talks|see the case/i));
  // people
  await dlg('drivers.renew', 'drivers', btn(/^\s*renew/i));
  await dlg('drivers.release', 'drivers', btn(/^\s*release/i));
  await dlg('drivers.market-person', 'drivers', () => click(page.locator('.main .row-click, .main tbody tr, .main .card-click, .main .drivers-mrow').first()), { tab: /market/i, keep: true });
  if (await modalOpen()) { if (await click(byText(page, '.modal', /talks|approach|offer|sign/i))) await state('drivers.market-talks', 'drivers'); await closeModal(); }
  await dlg('drivers.all-teams-person', 'drivers', () => click(page.locator('.main .row-click, .main tbody tr, .main .card-click, .main .drivers-mrow').first()), { tab: /all teams/i });
  await dlg('staff.renew', 'staff', btn(/^\s*renew/i));
  await dlg('staff.release', 'staff', btn(/^\s*release/i));
  await dlg('staff.market-person', 'staff', () => click(page.locator('.main .row-click, .main tbody tr, .main .card-click, .main .drivers-mrow').first()), { tab: /market/i, keep: true });
  if (await modalOpen()) { if (await click(byText(page, '.modal', /talks|approach|offer|hire/i))) await state('staff.market-talks', 'staff'); await closeModal(); }
  await dlg('academy.person', 'academy', () => click(page.locator('.main .row-click, .main tbody tr, .main .card-click, .main .drivers-mrow').first()), { tab: /scouting/i, keep: true });
  if (await modalOpen()) { if (await click(byText(page, '.modal', /sign|offer|talks/i))) await state('academy.sign', 'academy'); await closeModal(); }
  await dlg('academy.release', 'academy', btn(/^\s*release/i));
  // commercial
  await dlg('sponsors.partner', 'sponsors', () => click(page.locator('.main tr.row-click, .main .row-click').first()));
  await dlg('sponsors.term-sheet', 'sponsors', () => click(page.locator('.main tr.row-click, .main .row-click').first()), { tab: /market/i, keep: true });
  await closeModal();
  await dlg('sponsors.renewal', 'sponsors', async () => { const b = page.locator('.main .sponsors-row-act .btn').filter({ hasText: /renew|resume/i }); const n = Math.min(await b.count(), 4); for (let i = 0; i < n; i++) { await click(b.nth(i)); if (await modalOpen()) return true; } return n > 0; }, { tab: /renewals/i });
  if (!over()) {
    await nav('livery');
    const views = await page.locator('.main .livery-view button, .main .livery-views button, .main .lv-views button').count();
    for (const v of ['Helmet', 'Driver', 'Team', 'Garage']) { if (await click(page.locator('.main button').filter({ hasText: new RegExp('^\\s*' + v + '\\s*$', 'i') }).first())) await state('livery.view-' + v.toLowerCase(), 'livery'); }
    await click(page.locator('.main button').filter({ hasText: /^\s*Car\s*$/i }).first());
    if (await click(page.locator('.main .livery-slot, .main [data-slot]').first())) { await state('livery.slot', 'livery'); await closeModal(); }
    void views;
  }
  await dlg('saves.copy', 'saves', btn(/save a copy/i));
  }
  // the winter (Ferrari fixture): renewals are open, so the contract talks can be reached
  if (!over()) {
    await boot(); await begin({ fixture: 'offseason' }); // a fresh page: the winter world must not inherit open talks or view state
    await dlg('off-drivers.renew', 'drivers', btn(/^\s*(renew|offer a contract)/i));
    await dlg('off-drivers.release', 'drivers', btn(/^\s*release/i));
    await dlg('off-staff.renew', 'staff', btn(/^\s*(renew|extend)/i));
    await dlg('off-academy.release', 'academy', btn(/^\s*release/i));
    await dlg('off-sponsors.renewal', 'sponsors', async () => { const b = page.locator('.main .sponsors-row-act .btn').filter({ hasText: /renew|resume/i }); const n = Math.min(await b.count(), 4); for (let i = 0; i < n; i++) { await click(b.nth(i)); if (await modalOpen()) return true; } return n > 0; }, { tab: /renewals/i });
    await dlg('off-engine.renew', 'engine', btn(/^\s*renew/i));
  }
  // a weekend: the session result dialog and the weekend screen with results in
  if (!over()) {
    await boot(); await begin({ fixture: 'weekend' }); await nav('weekend'); await state('wk-weekend', 'weekend');
    if (await click(byText(page, '.main', /^\s*(sim|simulate)\s*$/i), 900)) { if (await modalOpen()) await state('wk-sim-result', 'weekend'); await closeModal(); await state('wk-weekend-after-fp', 'weekend'); }
    await begin({ fixture: 'weekend-done' }); await nav('weekend'); await state('wk-weekend-done', 'weekend');
    const b = byText(page, '.main', /result|classification|report/i); if (await click(b, 600)) { if (await modalOpen()) await state('wk-race-result', 'weekend'); await closeModal(); }
  }
}

export async function race(c) {
  const { page, state, nav, click, begin, settle, closeModal, over, left, which } = c;
  const adv = (ms, skip = true) => page.evaluate(([t, skip]) => { window.__skipRender = skip; let l = t; while (l > 0) { const s = Math.min(5000, l); window.advanceTime(s); l -= s; } window.__skipRender = false; window.advanceTime(50); }, [ms, skip]);
  const has = async (sel) => page.evaluate((s) => { const e = document.querySelector(s); if (!e) return false; const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none'; }, sel);
  const quit = async () => { await page.evaluate(() => { try { if (window.__fm && window.__fm.api && window.__fm.api.quit) window.__fm.api.quit(); } catch (e) { /* already gone */ } }); await settle(500); };
  const panel = '.rc-panel[data-tab="car1"]';

  const session = async (tag, fixture, sims, kind) => {
    if (over()) { left.push(tag + '*'); return; }
    await begin({ fixture }); await nav('weekend');
    for (let i = 0; i < sims; i++) { if (!(await click(page.locator('.main button').filter({ hasText: /^\s*(sim|simulate)\s*$/i }).first(), 900))) break; await closeModal(); }
    if (!(await click(page.locator('.main button').filter({ hasText: /^\s*play\s*$/i }).first(), 700))) { console.log(`  (no Play button for ${tag})`); return; }
    if (await page.locator('.modal').count()) { await state(`${tag}.briefing`, 'race'); await click(page.locator('.modal .btn-primary').first(), 300); }
    try { await page.waitForFunction(() => window.__fm && window.__fm.ready, null, { timeout: 60000 }); } catch (e) { console.log(`  (${tag} did not start)`); return; }
    await settle(600); await adv(300, false);
    await state(`${tag}.start`, 'race');
    const phone = await has('.rc-tabs');
    const tabs = async (suffix) => { if (!phone) return; for (const t of ['car1', 'car2', 'map', 'timing']) { if (await click(`.rc-tabs [data-t="${t}"]`, 250)) await state(`${tag}.${suffix}${t}`, 'race'); } };
    const fold = async () => { if (phone) return click('.rc-tabs [data-t="car1"]', 250); if (await has(panel + ' .rc-pn-fold')) return click(panel + ' .rc-pn-fold', 250); return false; };
    if (kind === 'quali' || kind === 'practice') {
      await tabs('garage-');
      if (!phone && (await fold())) await state(`${tag}.garage-car1-toggled`, 'race');
      for (const p of [panel, '.rc-panel[data-tab="car2"]']) await page.evaluate((p) => { const b = document.querySelector(p + ' .rc-q-go, ' + p + ' .rc-q-send button'); if (b && !b.disabled) b.click(); }, p);
      await adv(3000); await adv(300, false);
      { // still in the garage: give the order through the session API and say what came back
        const r = await page.evaluate(() => { const out = []; for (const p of document.querySelectorAll('.rc-panel[data-id]')) { if (!/in the garage/i.test(p.innerText)) continue; let res; try { res = window.__fm.api.command({ type: 'sendOut', driverId: p.dataset.id, laps: 2, programme: 'setup' }); } catch (e) { res = String(e); } out.push(p.dataset.id + ':' + JSON.stringify(res)); } return out.join(' ') + ' paused=' + window.__fm.paused; });
        if (r && !/^ paused/.test(r)) console.log(`  (${tag}: send out by API ${r.slice(0, 200)})`);
      }
      await adv(72000); await adv(400, false); await state(`${tag}.running`, 'race'); await tabs('run-');
    } else {
      await adv(45000); await adv(400, false); await state(`${tag}.running`, 'race'); await tabs('run-');
      if (!phone && (await fold())) { await state(`${tag}.car1-toggled`, 'race'); await fold(); }
      if (phone) await click('.rc-tabs [data-t="car1"]', 250);
      if (await click(panel + ' .rc-box', 350)) { await state(`${tag}.box-picker`, 'race'); if (!(await click(panel + ' [data-bp="cancel"], ' + panel + ' .rc-bp-act button:not([data-bp="ok"])', 250))) await click(panel + ' .rc-box', 250); }
    }
    // strategy editor, pause menu, session menu
    let opened = await click('.rc-dock-strat', 400); if (!opened) opened = await page.evaluate(() => { try { window.__fm.ui.openStrategy(); return true; } catch (e) { return false; } });
    if (opened && (await has('.rc-strat, .rc-modal'))) { await settle(300); await state(`${tag}.strategy`, 'race'); await click('.rc-modal .rc-x, .rc-strat .rc-x, .rc-modal [data-a="close"], .rc-st-foot button', 300); await page.keyboard.press('Escape'); await settle(200); }
    if (await click('.rc-pause', 350)) { await state(`${tag}.paused`, 'race'); await click('.rc-pause', 250); }
    if (await click('.rc-menu', 350)) { await state(`${tag}.menu`, 'race'); if (!(await click('.rc-pm [data-a="resume"], .rc-pm [data-a="close"]', 250))) await click('.rc-menu', 250); }
    // run to the flag for the results sheet
    if (kind !== 'practice' && !over()) {
      await page.evaluate(() => { try { window.__fm.api.resume(); window.__fm.api.setSpeed(16); } catch (e) { /* keep going at 1x */ } });
      let segSeen = false, lateSeen = false;
      for (let i = 0; i < 90; i++) {
        await adv(kind === 'quali' ? 40000 : 75000);
        if (kind === 'quali') for (const p of [panel, '.rc-panel[data-tab="car2"]']) await page.evaluate((p) => { const b = document.querySelector(p + ' .rc-q-go'); if (b && !b.disabled && getComputedStyle(b).display !== 'none') b.click(); }, p);
        if (await page.locator('.rc-results').count()) break;
        const fin = await page.evaluate(() => { try { return JSON.parse(window.render_game_to_text()).phase === 'finished'; } catch (e) { return false; } }); if (fin) break;
        if (kind === 'quali' && (await page.locator('.rc-seg-head').count())) { // the sheet between two parts of qualifying
          await settle(300); if (!segSeen) { segSeen = true; await state(`${tag}.segment-end`, 'race'); }
          await page.evaluate(() => { const hd = document.querySelector('.rc-seg-head'); const b = hd && hd.parentElement.querySelector('button'); if (b) b.click(); }); await settle(300);
          if (!lateSeen) { lateSeen = true; await adv(20000); await adv(300, false); await state(`${tag}.late`, 'race'); }
        }
        if (over()) break;
      }
      for (let i = 0; i < 25 && !(await page.locator('.rc-results').count()); i++) { await adv(1500, false); await settle(250); if (i === 8) await page.evaluate(() => { try { window.__fm.api.resume(); } catch (e) { /* already running */ } }); }
      if (await page.locator('.rc-results').count()) { await settle(400); await state(`${tag}.results`, 'race'); }
      else console.log(`  (${tag}: no results sheet)`);
    }
    await quit();
  };

  if (which.includes('race1')) { await session('practice', 'weekend', 0, 'practice'); await session('qualifying', 'weekend-quali', 0, 'quali'); }
  if (which.includes('race2')) { await session('sprint', 'mixed-weekend', 2, 'race'); await session('race', 'mixed-weekend-race', 0, 'race'); }
}
