// F1 Manager 26: the strategy set on the grid holds, through the real app, on a copy of a real career (fm_race_engineer).
//
//   NODE_PATH=/home/user/node_modules flock -w 900 /tmp/fm-dom.lock timeout 240 \          (FM_GL=1 and /tmp/fm-gl-A.lock for the 3D view)
//     node tests/fm_race_engineer-plan-browser.js <base url> <WxH> [seed bump] [touch|mouse] [save file]
//
// base url: http://localhost:8810 (release tree) or http://localhost:8801 (main tree). The save file is read only: it is
// loaded into the page, practice and qualifying are simulated there, and every request to the save server (port 8003) is
// answered by this script, so nothing is ever written. seed bump: added to the weekend's seed of the copy (0: the career
// as it is. In that career one of the two cars retires on lap 1, so a second run with another seed shows both stops).
// Flow: weekend screen, Play the race, the race waits on the grid, "Set strategy", change both cars, close with unsent
// changes (asked first), apply to both, leave the session, come back (plans kept), reopen the editor, "Start race", run to
// the first stops. Screenshots: dev/shots/fm_race_engineer-plan-<WxH>-<bump>-<n>.png
const { chromium } = require('playwright'); const fs = require('fs'); const path = require('path');
const assert = require('assert/strict');

(async () => {
  const [, , base = 'http://localhost:8810', size = '869x554', bumpArg = '0', pointer = 'touch', saveFile = '/tmp/u10/save-TEST0001-mar05.json'] = process.argv;
  const [w, h] = size.split('x').map(Number), bump = +bumpArg || 0;
  const GL = process.env.FM_GL === '1';          // the 3D view instead of the overhead picture: run it under /tmp/fm-gl-A.lock
  const browser = await chromium.launch({ channel: 'chromium', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1, hasTouch: pointer !== 'mouse', isMobile: w < 500 });          // 869x554 is a tablet on its side: touch
  const errors = []; page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)); }); page.on('pageerror', (e) => errors.push('PAGE ' + String(e.stack || e).slice(0, 500)));
  let writes = 0;
  await page.route(/^https?:\/\/[^/]+:8003\//, (r) => { if (r.request().method() !== 'GET') writes++; r.fulfill({ status: 200, contentType: 'application/json', body: r.request().method() === 'GET' ? '[]' : '{}' }); });
  let n = 0; const checks = [];
  const ok = (name) => { checks.push(name); console.log('ok  ' + name); };
  const shot = async (tag) => { const f = path.join(__dirname, '..', 'dev', 'shots', `fm_race_engineer-plan-${size}${pointer === 'mouse' ? '-mouse' : ''}${GL ? '-gl' : ''}-${bump}-${++n}-${tag}.png`); await page.screenshot({ path: f, timeout: 90000 }); console.log('shot', f); };
  const state = async () => JSON.parse(await page.evaluate(() => window.render_game_to_text()));
  const adv = (ms, skip = true) => page.evaluate(([ms, skip]) => { window.__skipRender = skip; let left = ms; while (left > 0) { const s = Math.min(4000, left); window.advanceTime(s); left -= s; } window.__skipRender = false; window.advanceTime(34); }, [ms, skip]);
  const planKey = (p) => p.map((s) => s.compound + s.laps).join('-');
  const mine = (s, id) => s.players.find((c) => c.driver === id);
  const vis = (sel) => page.evaluate((sel) => { const e = document.querySelector(sel); if (!e || e.hidden) return null; const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 ? { x: r.x, y: r.y, w: r.width, h: r.height } : null; }, sel);
  const enter = async () => {
    await page.click('button:has-text("Play")');
    await page.waitForFunction(() => window.__fm && window.__fm.ready, null, { timeout: 150000 });
    await adv(600, false);
  };

  await page.goto(base + (GL ? '/index.html?q=low' : '/index.html?nogl=1'), { waitUntil: 'load' });
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 60000 });
  const info = await page.evaluate(([text, bump]) => {
    const g = window.__game, st = g.game.deserialize(text);
    for (const id of ['practice', 'quali']) if (!g.game.simSession(st, id)) throw new Error('could not simulate ' + id);
    st.weekend.seed += bump;
    g.career.begin(st); window.__st = st;
    const cfg = g.game.sessionConfig(st, 'race');
    return { team: st.teamId || cfg.playerTeamId, drivers: cfg.playerDrivers, laps: cfg.laps, season: st.season, round: st.weekend.round, keys: Object.keys(st.weekend) };
  }, [fs.readFileSync(saveFile, 'utf8'), bump]);
  console.log('career', JSON.stringify(info));
  const [A, B] = info.drivers;
  await page.waitForTimeout(600);
  await shot('weekend');

  // ---- the race waits on the grid
  await enter();
  let s = await state();
  console.log('view', s.view);
  assert.equal(s.screen, 'session'); assert.equal(s.type, 'race'); assert.equal(s.phase, 'grid'); assert.equal(s.waiting, true, 'the race waits for the player');
  const t0 = s.t; await adv(12000, false); s = await state();
  assert.equal(s.t, t0, 'no time passes on the grid'); assert.equal(s.waiting, true); assert.equal(s.lights, 0);
  ok('the race waits on the grid: 12 s later it has not started');
  const plan0 = { [A]: planKey(mine(s, A).plan), [B]: planKey(mine(s, B).plan) }, tyre0 = { [A]: mine(s, A).tyre, [B]: mine(s, B).tyre };
  console.log('pit wall plans', JSON.stringify(plan0), 'tyres', JSON.stringify(tyre0));
  // the grid card: both cars, a strategy button each, the start button, all inside the picture and clear of the tower and the panels
  const card = await vis('.rc-grid'); assert.ok(card, 'grid card on show');
  assert.ok(card.x >= 0 && card.y >= 0 && card.x + card.w <= w + 0.5 && card.y + card.h <= h + 0.5, `card inside the screen: ${JSON.stringify(card)}`);
  const lay = await page.evaluate(() => {
    const box = (e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; };
    const hit = (a, b) => a.x < b.x + b.w - 1 && b.x < a.x + a.w - 1 && a.y < b.y + b.h - 1 && b.y < a.y + a.h - 1;
    const card = box(document.querySelector('.rc-grid'));
    const others = [...document.querySelectorAll('.rc-tower, .rc-panel, .rc-timebar, .rc-dock, .rc-cams, .rc-wx, .rc-top')].filter((e) => e.offsetParent && !e.hidden).map((e) => ({ cls: e.className.slice(0, 40), ...box(e) }));
    const btns = [...document.querySelectorAll('.rc-grid button')].map((b) => ({ t: b.textContent.trim(), ...box(b), top: (() => { const r = b.getBoundingClientRect(); const e = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !!e && (e === b || b.contains(e)); })() }));
    const clipped = [...document.querySelectorAll('.rc-grid .nm, .rc-grid .hd b, .rc-grid .pos')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent);
    return { layout: document.querySelector('.rc-root').dataset.layout, over: others.filter((o) => hit(card, o)).map((o) => o.cls), btns, clipped, text: document.querySelector('.rc-grid').innerText.replace(/\s+/g, ' ') };
  });
  console.log('grid card', JSON.stringify(card), lay.layout, 'touch', await page.evaluate(() => document.querySelector('.rc-root').dataset.touch || '0'), '|', lay.text);
  assert.deepEqual(lay.over, [], 'the card covers no other part of the pit wall');
  assert.equal(lay.btns.length, 3); assert.deepEqual(lay.btns.map((b) => b.t), ['Start race', 'Set strategy', 'Set strategy']);
  for (const b of lay.btns) { assert.ok(b.top, `"${b.t}" can be pressed`); assert.ok(b.h >= (pointer !== 'mouse' ? 43.5 : 35.5) && b.w >= 44, `"${b.t}" is ${b.w}x${b.h}`); }
  assert.deepEqual(lay.clipped, [], 'no clipped names');
  assert.equal(await vis('.rc-lights'), null, 'no lights before the player starts');
  assert.equal(await page.$eval('.rc-pause', (b) => b.disabled), true, 'nothing to pause before the start');
  ok(`grid card at ${size} (${lay.layout}): both cars, "Set strategy" for each, "Start race"; inside the screen, clear of the tower and panels`);
  await shot('grid');

  // ---- the editor from the grid card: change the second car first, then the first, without applying in between
  await page.click(`.rc-grid [data-strat="${B}"]`);
  await page.waitForSelector('.rc-st-foot [data-apply]');
  assert.ok(await page.$(`.rc-st-tab.on[data-drv="${B}"]`), 'the editor opens on the car whose button was pressed');
  assert.equal(await page.$eval('.rc-st-row[data-i="0"] .cmp button[data-c="H"]', (b) => b.disabled), false, 'the start tyre can be chosen on the grid');
  await page.click('.rc-st-row[data-i="0"] .cmp button[data-c="H"]');
  await page.click('.rc-st-row[data-i="1"] .cmp button[data-c="M"]');
  await page.click('.rc-st-row[data-i="0"] [data-step="1"]');
  assert.ok(await page.$(`.rc-st-tab.is-edited[data-drv="${B}"]`), 'the tab shows the car has unsent changes');
  await page.click(`.rc-st-tab[data-drv="${A}"]`);
  await page.click('.rc-st-row[data-i="0"] .cmp button[data-c="S"]');
  await page.click('.rc-st-add [data-add]');
  const rowsA = await page.$$eval('.rc-st-row', (r) => r.length);
  assert.equal(rowsA, 3, 'a second stop was added for the first car');
  // softs, then two more sets: make the plan legal and sensible whatever the editor picked for the new stint
  const cmpA = await page.$$eval('.rc-st-row', (rows) => rows.map((r) => r.querySelector('.cmp button.on').dataset.c));
  if (cmpA[1] === 'S') await page.click('.rc-st-row[data-i="1"] .cmp button[data-c="M"]');
  assert.equal(await page.$eval('.rc-st-foot [data-apply]', (b) => b.textContent.trim()), 'Apply to both cars');
  assert.equal(await page.$eval('.rc-st-foot [data-apply]', (b) => b.disabled), false);
  await shot('editor-both-edited');
  // closing with unsent changes asks first: Escape, then the X, then keep editing
  await page.keyboard.press('Escape');
  await page.waitForSelector('.rc-st-foot.is-ask');
  const ask = await page.$eval('.rc-st-foot', (f) => f.innerText.replace(/\s+/g, ' '));
  console.log('close asked:', ask);
  assert.match(ask, /Unsent changes for .+ and .+\./); assert.match(ask, /Keep editing/); assert.match(ask, /Discard/); assert.match(ask, /Apply to both cars/);
  s = await state(); assert.equal(planKey(mine(s, A).plan), plan0[A]); assert.equal(planKey(mine(s, B).plan), plan0[B]);
  await shot('editor-close-asked');
  const footFit = await page.evaluate(() => { const f = document.querySelector('.rc-st-foot'); const r = f.getBoundingClientRect(); return [...f.querySelectorAll('button')].every((b) => { const q = b.getBoundingClientRect(); return q.x >= r.x - 0.5 && q.right <= r.right + 0.5 && q.bottom <= window.innerHeight + 0.5 && q.height >= 35; }); });
  assert.ok(footFit, 'the three answers fit in the footer');
  await page.click('.rc-st-foot [data-keep]');
  assert.equal(await page.$('.rc-st-foot.is-ask'), null);
  assert.ok(await page.$(`.rc-st-tab.is-edited[data-drv="${A}"]`) && await page.$(`.rc-st-tab.is-edited[data-drv="${B}"]`), 'both drafts are still there');
  ok('closing with unsent changes asks first; "Keep editing" keeps both drafts');
  // apply: both cars, one press
  await page.click('.rc-st-foot [data-apply]');
  await page.waitForFunction(() => !document.querySelector('.rc-st-foot'));
  const toast = await page.$eval('.rc-toast', (t) => t.textContent);
  console.log('toast:', toast);
  assert.match(toast, /^New plan sent to \S+ and \S+/);
  // the toast can be read: no panel, tower or card lies over it or under it
  const tv = await page.evaluate(() => {
    const t = document.querySelector('.rc-toast'); if (t.hidden) return { hidden: true };
    const r = t.getBoundingClientRect(); const hit = (b) => r.x < b.right - 1 && b.x < r.right - 1 && r.y < b.bottom - 1 && b.y < r.bottom - 1;
    return { rect: [r.x, r.y, r.width, r.height].map(Math.round), inside: r.x >= 0 && r.y >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
      over: [...document.querySelectorAll('.rc-panel, .rc-tower, .rc-grid, .rc-side > *, .rc-tabs, .rc-sheet')].filter((e) => e.getClientRects().length && hit(e.getBoundingClientRect())).map((e) => String(e.className).slice(0, 30)) };
  });
  console.log('toast at', JSON.stringify(tv));
  assert.ok(!tv.hidden && tv.inside, 'the toast is on the screen'); assert.deepEqual(tv.over, [], 'nothing hides the toast');
  await adv(300, false); s = await state();
  const want = { [A]: mine(s, A).plan.map((x) => ({ ...x })), [B]: mine(s, B).plan.map((x) => ({ ...x })) };
  console.log('plans applied', planKey(want[A]), planKey(want[B]));
  assert.equal(want[A].length, 3); assert.equal(want[A][0].compound, 'S'); assert.equal(mine(s, A).tyre, 'S', 'first car refitted with softs on the grid');
  assert.equal(want[B].length, 2); assert.equal(want[B][0].compound, 'H'); assert.equal(want[B][1].compound, 'M'); assert.equal(mine(s, B).tyre, 'H', 'second car refitted with hards on the grid');
  assert.notEqual(planKey(want[A]), plan0[A]); assert.notEqual(planKey(want[B]), plan0[B]);
  assert.equal(s.waiting, true); assert.equal(s.t, t0);
  // the grid card, the tower and the panels all show the new tyres
  const shown = await page.evaluate(([A, B]) => {
    const out = {};
    for (const id of [A, B]) {
      const row = document.querySelector(`.rc-grid .car[data-drv="${id}"]`), tw = document.querySelector(`.rc-row[data-id="${id}"] .rc-ty`);
      out[id] = { card: [...row.querySelectorAll('.pl .st')].map((x) => x.querySelector('.rc-ty').dataset.c + x.querySelector('i').textContent).join('-'), tower: tw ? tw.dataset.c : null };
    }
    out.panels = [...document.querySelectorAll('.rc-panel')].filter((p) => p.offsetParent).map((p) => [...p.querySelectorAll('.rc-plan-bar [data-c], .rc-plan-bar .rc-ty')].map((x) => x.dataset.c).join(''));
    out.panelText = [...document.querySelectorAll('.rc-panel .rc-plan')].map((p) => p.innerText.replace(/\s+/g, ' ').slice(0, 80));
    return out;
  }, [A, B]);
  console.log('shown', JSON.stringify(shown));
  assert.equal(shown[A].card, planKey(want[A])); assert.equal(shown[B].card, planKey(want[B]));
  if (shown[A].tower != null) assert.equal(shown[A].tower, 'S'); if (shown[B].tower != null) assert.equal(shown[B].tower, 'H');
  ok(`one Apply sent both cars: ${A} ${planKey(want[A])}, ${B} ${planKey(want[B])}; toast "${toast}"; grid card and tower show the new tyres`);
  await shot('grid-after-apply');

  // ---- discard: an edit thrown away changes nothing
  await page.click(`.rc-grid [data-strat="${A}"]`); await page.waitForSelector('.rc-st-foot [data-apply]');
  const reopened = await page.$$eval('.rc-st-row', (rows) => rows.map((r) => r.querySelector('.cmp button.on').dataset.c).join(''));
  assert.equal(reopened, want[A].map((x) => x.compound).join(''), 'the editor reopens on the plan that was applied');
  await page.click('.rc-st-row[data-i="0"] .cmp button[data-c="H"]');
  await page.click('.rc-st-head [data-close]'); await page.waitForSelector('.rc-st-foot.is-ask');
  await page.click('.rc-st-foot [data-discard]'); await page.waitForFunction(() => !document.querySelector('.rc-st-foot'));
  await adv(200, false); s = await state();
  assert.equal(planKey(mine(s, A).plan), planKey(want[A])); assert.equal(mine(s, A).tyre, 'S');
  ok('the editor reopens on the applied plan; a discarded edit changes nothing');

  // ---- leave before the start and come back: the plans are still on the cars
  const kept = await page.evaluate(() => JSON.stringify(window.__st.weekend.plans || null));
  console.log('kept with the weekend:', kept);
  assert.ok(kept && JSON.parse(kept).race, 'the plans are stored with the weekend');
  await page.keyboard.press('Escape'); await page.click('.rc-modal [data-a="abandon"]'); await page.click('.rc-modal [data-a="abandon-yes"]');
  await page.waitForFunction(() => !window.__fm || !document.querySelector('.rc-root'), null, { timeout: 30000 });
  await page.waitForTimeout(500);
  const round = await page.evaluate(() => { const g = window.__game, st = window.__st; const again = g.game.deserialize(g.game.serialize(st)); return { plans: JSON.stringify(again.weekend.plans), race: again.weekend.sessions.find((x) => x.id === 'race').status }; });
  assert.equal(round.plans, kept, 'the kept plans survive a save and a load');
  await shot('weekend-after-leaving');
  await enter();
  s = await state();
  assert.equal(s.waiting, true); assert.equal(s.phase, 'grid');
  assert.equal(planKey(mine(s, A).plan), planKey(want[A]), 'first car: plan kept after leaving and coming back'); assert.equal(planKey(mine(s, B).plan), planKey(want[B]), 'second car: plan kept');
  assert.equal(mine(s, A).tyre, 'S'); assert.equal(mine(s, B).tyre, 'H');
  ok('left the race before the start and came back: both plans and both start tyres are still there');
  // reopen the editor from the car's panel plan bar where there is one on show, else from the card
  await page.click(`.rc-grid [data-strat="${B}"]`); await page.waitForSelector('.rc-st-foot [data-apply]');
  const reB = await page.$$eval('.rc-st-row', (rows) => rows.map((r) => r.querySelector('.cmp button.on').dataset.c).join(''));
  assert.equal(reB, want[B].map((x) => x.compound).join(''));
  assert.equal(await page.$eval('.rc-st-foot [data-apply]', (b) => b.textContent.trim()), `Apply to ${await page.$eval('.rc-st-tab.on b', (b) => b.textContent)}`);
  await shot('editor-reopened');
  await page.click('.rc-st-foot [data-close]'); await page.waitForFunction(() => !document.querySelector('.rc-st-foot'));

  // ---- start
  await page.click('.rc-grid [data-start]');
  await adv(400, false); s = await state();
  assert.equal(s.waiting, false, 'started'); assert.ok(s.t > t0);
  assert.equal(await vis('.rc-grid'), null, 'the grid card is gone');
  assert.equal(await page.$eval('.rc-pause', (b) => b.disabled), false, 'the clock runs: it can be paused');
  await adv(4500, false);
  assert.ok(await vis('.rc-lights'), 'the lights are on show');
  await shot('lights');
  for (let i = 0; i < 40 && (await state()).phase === 'grid'; i++) await adv(1000);
  s = await state(); assert.notEqual(s.phase, 'grid', 'lights out');
  assert.equal(mine(s, A).tyre, 'S'); assert.equal(mine(s, B).tyre, 'H');
  ok('"Start race" starts the lights; the cars leave the grid on the tyres the player chose');
  // run to the first stops: the plan is followed with no further call
  await page.evaluate(() => window.__fm.api.setSpeed(16));
  const firstStop = { [A]: want[A][0].laps, [B]: want[B][0].laps }, seen = {};
  let shotA = false;
  for (let i = 0; i < 400; i++) {
    await adv(2000); s = await state();
    const st = await page.evaluate(() => window.__fm.race.R.stops.map((x) => ({ id: x.driverId, lap: x.lap, from: x.from, to: x.to, why: x.why })));
    for (const id of [A, B]) { const f = st.find((x) => x.id === id); if (f && !seen[id]) { seen[id] = f; console.log('stop', JSON.stringify(f), 'plan now', planKey(mine(s, id).plan)); if (!shotA) { shotA = true; await page.evaluate(() => window.__fm.api.setSpeed(1)); await adv(300, false); await shot('after-first-stop'); await page.evaluate(() => window.__fm.api.setSpeed(16)); } } }
    const gone = (id) => seen[id] || mine(s, id).out;
    if ((gone(A) && gone(B)) || s.phase === 'finished' || s.lap > Math.max(firstStop[A], firstStop[B]) + 2) break;
  }
  s = await state();
  const sc = await page.evaluate(() => window.__fm.race.R.safetyCars);
  let verified = 0;
  for (const id of [A, B]) {
    const car = mine(s, id);
    if (!seen[id]) { assert.ok(car.out, `${id} made no stop: it must have retired first`); console.log(`      ${id} retired on lap ${car.lap} before its stop on lap ${firstStop[id]}: start tyre ${car.tyre} verified, stop not seen`); continue; }
    verified++;
    assert.equal(seen[id].from, want[id][0].compound); assert.equal(seen[id].to, want[id][1].compound, `${id} took the planned tyre`);
    assert.equal(seen[id].why, 'plan');
    assert.equal(seen[id].lap, firstStop[id], `${id} stopped on the planned lap (safety cars: ${sc})`);
  }
  assert.ok(verified >= 1);
  ok(`first stops as planned: ${[A, B].filter((id) => seen[id]).map((id) => `${id} lap ${seen[id].lap} ${seen[id].from} to ${seen[id].to}`).join(', ')}${verified < 2 ? ' (the other car retired before its stop)' : ''}`);
  await page.evaluate(() => window.__fm.api.setSpeed(1)); await adv(300, false);
  await shot('after-stops');
  console.log(JSON.stringify({ lap: s.lap, phase: s.phase, players: s.players.map((c) => ({ d: c.driver, pos: c.pos, tyre: c.tyre, stops: c.stops, out: c.out, plan: planKey(c.plan) })) }));
  console.log('errors', JSON.stringify(errors.slice(0, 8)), 'writes to the save server', writes);
  assert.deepEqual(errors, [], 'no console errors');
  console.log(`\n${checks.length} browser checks passed at ${size}, seed bump ${bump}, both stops seen: ${verified === 2}`);
  await browser.close();
})().catch((e) => { console.error('FAILED', e); process.exit(1); });
