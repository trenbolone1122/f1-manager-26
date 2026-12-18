// Update 12 in the race HUD (fm_race_hud_builder): a session with 24 cars and a founded twelfth team.
// The HUD harness runs real sessions from dev/fixtures to which the page adds a team 'team12' through the session's team visuals
// only (config.teams, config.entries, config.drivers): its name, code and colours are in no table of the 11 real teams. The player
// runs that team, so the two player cars start at the back of every list. Checked at each size:
//   dir       the team directory: a team with no logo file gets a badge, an id nobody describes still draws, real teams unchanged
//   practice  24 rows, the team's colour, name and badge in the tower and the pit wall panels, both player cars reachable
//   quali     the knock-out line after P17 in Q1 and after P10 in Q2 with the player's cars going out in Q1
//   qualifull the player in Ferrari: seven cars out in Q1 and in Q2, the card between segments, the classification with 24 rows
//   race      the grid, the race, the map, the strategy editor, the results with 24 rows
//   base      the same sessions with 22 cars: 16 and 10, six out, the row height the tower had before
// No WebGL.
//   NODE_PATH=/home/user/node_modules flock -w 900 /tmp/fm-dom.lock timeout 240 node tests/fm_race_hud_builder-u12.js 869x554 [--part=dir,practice,quali,qualifull,race,base] [--src=harness|career]
const { chromium } = require('playwright');
const path = require('path');
const BASE = 'http://localhost:8801/dev/fm_race_hud_builder-ui.html';
const OUT = path.join(__dirname, '..', 'dev', 'shots');
const SIZES = ((process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : '') || '869x554,390x844').split(',').map((s) => s.split('x').map(Number));
const PARTS = ((process.argv.find((x) => x.startsWith('--part=')) || '--part=dir,practice,quali,qualifull,race,base').slice(7)).split(',');
const X24 = 'cars=24&mine=team12&gucci=1';
const HARNESS12 = { name: 'Northern Lights Grand Prix', short: 'Northern Lights', code: 'NLG', color: '#19C3B1' };
let T12 = HARNESS12;
// --src=harness (default): the page adds the team to a 22 car fixture. --src=career: fm_core_engineer's fixtures of a real career with a
// founded team (dev/fixtures/twelve-player-* where the player runs it, twelve-rival-* where it is a rival); the team is read from the session.
const SRC = (process.argv.find((x) => x.startsWith('--src=')) || '--src=harness').slice(6);
const CAREER = SRC === 'career';
const QUERY = CAREER
  ? { practice: 'fixture=twelve-player-weekend&session=practice', quali: 'fixture=twelve-player-weekend-quali&session=quali&speed=16', qualifull: 'fixture=twelve-rival-weekend-quali&session=quali&speed=16', race: 'fixture=twelve-player-weekend&session=race', result: 'fixture=twelve-player-weekend&session=race&laps=3&speed=16' }
  : { practice: `fixture=weekend&session=practice&${X24}`, quali: `fixture=weekend-quali&session=quali&speed=16&${X24}`, qualifull: 'fixture=weekend-quali&session=quali&speed=16&cars=24&gucci=1', race: `fixture=weekend&session=race&${X24}`, result: `fixture=weekend&session=race&laps=3&speed=16&${X24}` };

let bad = 0;
const ok = (cond, what, detail = '') => { if (cond) console.log('  ok   ' + what); else { bad++; console.log('  FAIL ' + what + (detail ? ' :: ' + String(detail).slice(0, 600) : '')); } };
const run = (p, secs) => p.evaluate((t) => { const sp = window.__fm.speed || 1; let left = t * 1000 / sp; while (left > 0) { const h = Math.min(2000, left); window.advanceTime(h); left -= h; } }, secs);
const settle = async (p, ms = 500) => { await p.waitForTimeout(ms); await p.evaluate(() => window.advanceTime(0)); };
// colours compare as #rrggbb whether the page gives hex or rgb()
const hex = (c) => { const s = String(c || '').trim().toLowerCase(); const m = s.match(/^rgba?\((\d+)[ ,]+(\d+)[ ,]+(\d+)/); if (m) return '#' + [m[1], m[2], m[3]].map((n) => (+n).toString(16).padStart(2, '0')).join(''); return /^#[0-9a-f]{3}$/.test(s) ? '#' + s.slice(1).replace(/./g, '$&$&') : s; };
const same = (a, b) => hex(a) === hex(b);
// run a timed session until the segment is over (or the session is), in steps of 30 s of session time
async function toFlag(p, max = 1500) {
  for (let t = 0; t < max; t += 30) {
    const s = await p.evaluate(() => { const s = window.__fm.race.snapshot(); return { between: !!(s.session && s.session.between), done: s.phase === 'finished' || !!s.finished }; });
    if (s.between || s.done) return s;
    await run(p, 30);
  }
  return { between: false, done: false, timeout: true };
}

// The picture as the page has it.
function read() {
  const f = window.__fm; const W = innerWidth, H = innerHeight; const root = document.querySelector('.rc-root');
  const snap = f.race.snapshot(); const ses = snap.session || {};
  const shown = (e) => { if (!e || !e.getClientRects().length) return false; for (let n = e; n && n !== document.body; n = n.parentElement) { const c = getComputedStyle(n); if (c.visibility === 'hidden' || c.display === 'none') return false; } return true; };
  const img = (e) => (e ? { data: /^data:image\/svg\+xml/.test(e.getAttribute('src') || ''), src: (e.getAttribute('src') || '').slice(0, 60), alt: e.getAttribute('alt'), shown: shown(e), loaded: e.complete && e.naturalWidth > 0 } : null);
  // can the user bring this element fully into view: scroll its scrollers, then ask what is on top at its middle
  const reach = (e) => { if (!e) return false; e.scrollIntoView({ block: 'nearest', inline: 'nearest' }); const r = e.getBoundingClientRect(); if (r.top < -1 || r.bottom > H + 1 || r.left < -1 || r.right > W + 1) return false; const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!top && (e.contains(top) || top.contains(e)); };
  const modal = document.querySelector('.rc-modal:not([hidden])');
  const out = { cars: f.config.entries.length, mine: f.config.playerDrivers, layout: root.dataset.layout, fit: root.dataset.fit || '', wide: document.documentElement.scrollWidth > W + 1, modal: modal ? (modal.firstElementChild || {}).className || 'modal' : '',
    ses: { segment: ses.segment || '', advance: ses.advance || 0, between: !!ses.between }, elim: snap.cars.filter((c) => c.q && c.q.eliminated).length, phase: snap.phase };
  const sc = root.querySelector('.rc-tw-scroll');
  if (sc && shown(sc) && !modal) {
    const q = sc.getBoundingClientRect(); const rows = [...sc.querySelectorAll('.rc-row')].filter(shown);
    const pos = (r) => +((r.querySelector('.c-pos') || {}).textContent || 0);
    out.tower = { n: rows.length, rh: Math.round(rows[0].getBoundingClientRect().height * 10) / 10, inView: rows.filter((r) => { const b = r.getBoundingClientRect(); return b.top >= q.top - 1 && b.bottom <= q.bottom + 1 && b.bottom <= H + 1; }).length,
      below: rows.filter((r) => r.classList.contains('is-below')).map(pos).sort((a, b) => a - b), drop: rows.filter((r) => r.classList.contains('is-drop')).map(pos).sort((a, b) => a - b), out: rows.filter((r) => r.classList.contains('is-out')).length,
      zone: (() => { const z = sc.querySelector('.rc-tw-zone'); if (!z || z.hidden || !shown(z)) return null; const zr = z.getBoundingClientRect(); const above = rows.filter((r) => r.getBoundingClientRect().bottom <= zr.top + zr.height / 2 + 1).length; return { i: z.style.getPropertyValue('--i'), above, text: z.textContent.trim() }; })(),
      team: f.config.playerDrivers.map((id) => { const r = sc.querySelector(`.rc-row[data-id="${id}"]`); return r ? { color: r.style.getPropertyValue('--team'), player: r.classList.contains('is-player'), pos: pos(r), code: (r.querySelector('.c-code') || {}).textContent } : null; }) };
    out.tower.reach = f.config.playerDrivers.map((id) => reach(sc.querySelector(`.rc-row[data-id="${id}"]`)));
    out.tower.reachLast = reach(rows[rows.length - 1]); out.tower.reachFirst = reach(rows[0]);
  }
  out.panels = [...document.querySelectorAll('.rc-panel[data-id]')].map((p) => ({ id: p.dataset.id, color: p.style.getPropertyValue('--team'), logo: img(p.querySelector('.rc-pn-logo')), shown: shown(p), text: (p.querySelector('.rc-pn-name') || p).textContent.replace(/\s+/g, ' ').trim().slice(0, 60) }));
  out.tabs = [...document.querySelectorAll('.rc-tabs [data-t^="car"]')].map((b) => ({ color: b.style.getPropertyValue('--team'), text: b.textContent.replace(/\s+/g, ' ').trim() }));
  if (modal) {
    const box = modal.firstElementChild.getBoundingClientRect(); out.modalIn = box.left >= -1 && box.top >= -1 && box.right <= W + 1 && box.bottom <= H + 1;
    const seg = modal.querySelector('.rc-segcard');
    if (seg) out.seg = { head: seg.querySelector('.rc-seg-head').textContent.replace(/\s+/g, ' ').trim(), out: [...seg.querySelectorAll('.rc-seg-out li')].map((li) => +li.querySelector('.p').textContent), mine: [...seg.querySelectorAll('.rc-seg-mine > div')].map((d) => d.textContent.replace(/\s+/g, ' ').trim()), button: reach(seg.querySelector('button')), lastLi: reach(seg.querySelector('.rc-seg-out li:last-child')), btn: seg.querySelector('button').textContent.trim() };
    const tb = modal.querySelector('.rc-res-table');
    if (tb) {
      const trs = [...tb.querySelectorAll('tbody tr')];
      out.res = { rows: trs.length, pos: trs.map((tr) => tr.querySelector('.c-p').textContent.trim()), reachLast: reach(trs[trs.length - 1]), reachFirst: reach(trs[0]),
        mine: trs.filter((tr) => tr.classList.contains('is-player')).map((tr) => { const t = tr.querySelector('.c-t'); return { reach: reach(tr), team: t.textContent.trim(), teamShown: shown(t), logo: img(t.querySelector('img')), bar: tr.querySelector('.rc-bar').style.background, cut: shown(t) && t.scrollWidth > t.clientWidth + 1 }; }),
        heads: [...tb.querySelectorAll('thead th')].filter(shown).map((th) => th.textContent.trim()).join('|'),
        pods: [...modal.querySelectorAll('.rc-pod')].map((p) => { const vis = [...p.querySelectorAll('.tm i')].filter(shown); return { team: vis.map((e) => e.textContent).join('/'), cut: vis.some((e) => e.scrollWidth > e.clientWidth + 1), logo: img(p.querySelector('.tm img')) }; }),
        cont: reach(modal.querySelector('.rc-res-foot button')) };
    }
    const st = modal.querySelector('.rc-strat');
    if (st) out.strat = { tabs: [...st.querySelectorAll('[role="tab"], .rc-st-tabs button')].map((b) => b.textContent.replace(/\s+/g, ' ').trim()), apply: reach(st.querySelector('.rc-btn.primary')), applyText: (st.querySelector('.rc-btn.primary') || {}).textContent };
  }
  return out;
}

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
      if (CAREER) { const t = await page.evaluate(() => { const t = (window.__fm.config.teams || {}).team12; return t ? { name: t.name, short: t.short, code: t.code, color: t.color } : null; }); if (t) T12 = t; else T12 = HARNESS12; }
      return { ctx, page, errs };
    };
    const shot = async (page, name) => { const f = path.join(OUT, `fm_race_hud_builder-u12-${name}.png`); await page.screenshot({ path: f }); console.log('  shot ' + f); };
    const sendOut = (p) => p.evaluate(() => { const f = window.__fm; for (const id of f.config.playerDrivers) f.api.command({ type: 'sendOut', driverId: id, compound: 'S', laps: 2 }); });
    const common = (a, errs, n) => { ok(a.cars === n, `${n} cars in the session`, a.cars); ok(!a.wide, 'page is not wider than the screen'); ok(errs.length === 0, 'no page errors', errs.join(' | ')); };
    const towerAll = (a, n, desk) => {
      ok(a.tower && a.tower.n === n, `tower: ${n} rows`, JSON.stringify(a.tower && a.tower.n));
      if (desk) ok(a.tower.inView === n && a.tower.rh >= 17, `tower: every row in view, ${a.tower.rh} px each`, `${a.tower.inView} in view`);
      ok(a.tower.reach.every(Boolean) && a.tower.reachLast && a.tower.reachFirst, 'tower: both player cars, the first and the last row can be brought into view', JSON.stringify([a.tower.reach, a.tower.reachFirst, a.tower.reachLast]));
    };
    const mine12 = (a) => {
      ok(a.tower.team.every((r) => r && r.player && same(r.color, T12.color)), 'tower: the two cars of the founded team are the player rows, in its colour', JSON.stringify(a.tower.team));
      ok(a.panels.length === 2 && a.panels.every((p) => a.mine.includes(p.id) && same(p.color, T12.color)), 'panels: both cars of the founded team, in its colour', JSON.stringify(a.panels.map((p) => [p.id, p.color])));
      ok(a.panels.every((p) => p.logo && p.logo.data && p.logo.alt === T12.short), 'panels: the team badge, labelled with its short name', JSON.stringify(a.panels.map((p) => p.logo)));
      ok(a.panels.every((p) => p.text.includes(T12.short)), 'panels: team line reads its short name', a.panels.map((p) => p.text).join(' | '));
    };

    if (PARTS.includes('dir')) {
      console.log('directory');
      const { ctx, page, errs } = await open(869, 554, 'fixture=weekend&session=race');
      T12 = HARNESS12;
      const d = await page.evaluate(async (T12) => {
        const U = await import('../js/race/ui/util.js'); const A = await import('../js/data/assets.js'); const S = await import('../js/data/season.js');
        const load = (src) => new Promise((res) => { if (!src) return res(null); const i = new Image(); i.onload = () => res({ w: i.naturalWidth, h: i.naturalHeight }); i.onerror = () => res(null); i.src = src; });
        const dir = (teams) => U.createDirectory({ teams, drivers: {} });
        const vis = { ...T12, color2: '#F2C14E', custom: true };
        const a = dir({ team12: vis }).team('team12');
        const noCode = dir({ team12: { name: 'Apex Works Racing', short: 'Apex Works', color: '#ffffff', color2: '#101010' } }).team('team12');
        const bare = dir({}).team('team12');                                 // nobody describes it
        const before = !!S.teamById.team12;
        let reg = null; if (S.registerTeam) { S.registerTeam({ id: 'team12', ...vis }); reg = dir({}).team('team12'); S.unregisterTeam('team12'); }
        const real = S.TEAMS.map((t) => { const r = dir({}).team(t.id); return r.logo === A.resolveAsset(A.TEAM_LOGO[t.id]) && r.name === t.name && r.short === t.short && r.color === t.color; });
        const gucci = dir({ alpine: { name: 'Gucci Racing Alpine Formula One Team', short: 'Alpine', color: '#C8A064', logo: 'alpine-gucci' } }).team('alpine');
        return { a: { ...a, logo: a.logo.slice(0, 40) }, aImg: await load(a.logo), noCode: { ...noCode, logo: (noCode.logo || '').slice(0, 40) }, noCodeImg: await load(noCode.logo), bare: { ...bare, logo: (bare.logo || '').slice(0, 40) }, bareImg: await load(bare.logo),
          reg: reg && { ...reg, logo: (reg.logo || '').slice(0, 40) }, before, after: !!S.teamById.team12, teams: S.TEAMS.length, real, gucci: gucci.logo === A.resolveAsset(A.TEAM_LOGO['alpine-gucci'] || A.TEAM_LOGO.alpine), keys: Object.keys(a).sort().join(','), hasBadge: typeof (await import('../js/livery-slots.js')).teamBadge === 'function' };
      }, T12);
      console.log(`  livery-slots exports teamBadge: ${d.hasBadge} (the HUD's own monogram is used while it does not)`);
      ok(d.a.name === T12.name && d.a.short === T12.short && d.a.code === T12.code && d.a.color === T12.color, 'founded team: name, short name, code and colour from the session visual', JSON.stringify(d.a));
      ok(/^data:image\/svg\+xml/.test(d.a.logo) && d.aImg && d.aImg.w > 0, 'founded team: a badge that loads as an image', JSON.stringify([d.a.logo, d.aImg]));
      ok(d.noCode.code === 'APE' && d.noCodeImg && d.noCodeImg.w > 0, 'a visual with no code: code from the short name, badge loads', JSON.stringify(d.noCode));
      ok(d.bare.name === 'team12' && d.bare.color && d.bareImg && d.bareImg.w > 0, 'an id with no visual and no season entry still gets a name, a colour and a badge', JSON.stringify(d.bare));
      ok(d.reg && d.reg.name === T12.name && d.reg.code === T12.code, 'a registered definition answers when the session has no visual', JSON.stringify(d.reg));
      ok(d.before === false && d.after === false && d.teams === 11, 'the season data is left with 11 teams and no team12');
      ok(d.real.length === 11 && d.real.every(Boolean), 'the 11 real teams: logo file, name, short name and colour as in the season data', JSON.stringify(d.real));
      ok(d.gucci, 'a logo key still picks its file');
      ok(d.keys === 'code,color,id,logo,name,short', 'directory team record fields', d.keys);
      ok(errs.length === 0, 'no page errors', errs.join(' | '));
      await ctx.close();
    }

    for (const [w, h] of SIZES) {
      const tag = `${w}x${h}${CAREER ? '-career' : ''}`;
      if (PARTS.includes('practice')) {
        console.log(`${tag} practice, 24 cars`);
        const { ctx, page, errs } = await open(w, h, QUERY.practice);
        await run(page, 8); await settle(page);
        let a = await page.evaluate(read); const desk = a.layout === 'desk';
        common(a, errs, 24); towerAll(a, 24, desk); mine12(a);
        ok(a.tower.zone === null, 'tower: no knock-out line in practice');
        await page.evaluate(() => { const s = document.querySelector('.rc-tw-scroll'); if (s) s.scrollTop = 0; }); await settle(page, 200);
        await shot(page, `${tag}-practice`);
        if (a.layout === 'port') { await page.click('.rc-tabs [data-t="car1"]'); await settle(page, 400); a = await page.evaluate(read); ok(a.tabs.length === 2 && a.tabs.every((t) => same(t.color, T12.color)), 'tabs: both car tabs in the team colour', JSON.stringify(a.tabs)); const seen = a.panels.filter((p) => p.shown && p.logo.shown); ok(seen.length >= 1 && seen.every((p) => p.logo.loaded), `panels: ${seen.length} badge on screen, loaded`); await shot(page, `${tag}-practice-car`); }
        await ctx.close();
      }

      if (PARTS.includes('quali')) {
        console.log(`${tag} qualifying, 24 cars`);
        const { ctx, page, errs } = await open(w, h, QUERY.quali);
        await run(page, 6); await sendOut(page); await run(page, 200); await settle(page);
        let a = await page.evaluate(read); const desk = a.layout === 'desk';
        common(a, errs, 24); towerAll(a, 24, desk); mine12(a);
        ok(a.ses.segment === 'Q1' && a.ses.advance === 17, 'Q1: 17 cars go through', JSON.stringify(a.ses));
        ok(a.tower.zone && a.tower.zone.i === '17' && a.tower.zone.above === 17, 'Q1: the knock-out line sits under P17', JSON.stringify(a.tower.zone));
        ok(a.tower.below.join() === '18,19,20,21,22,23,24' && a.tower.drop.join() === '18,19,20,21,22,23,24', 'Q1: P18 to P24 are marked in the drop zone', JSON.stringify([a.tower.below, a.tower.drop]));
        await page.evaluate(() => { const s = document.querySelector('.rc-tw-scroll'); if (s) s.scrollTop = 0; }); await settle(page, 200);
        await shot(page, `${tag}-quali-q1`);
        if (a.layout === 'port') { await page.evaluate(() => { const s = document.querySelector('.rc-tw-scroll'); const z = s && s.querySelector('.rc-tw-zone'); if (z) z.scrollIntoView({ block: 'center' }); }); await settle(page, 300); await shot(page, `${tag}-quali-q1-line`); }
        // both cars of the founded team go out in Q1: the card names them among the seven, then the session goes on without them
        let s0 = await toFlag(page); await settle(page, 700); a = await page.evaluate(read);
        ok(s0.between && a.seg, 'Q1 ends with the card between segments', JSON.stringify([s0, a.modal]));
        if (a.seg) {
          ok(a.seg.out.join() === '18,19,20,21,22,23,24', 'card: the seven cars that go out, P18 to P24', a.seg.out.join());
          ok(a.modalIn && a.seg.button && a.seg.lastLi, 'card: on screen, its last line and its button can be reached', JSON.stringify([a.modalIn, a.seg.lastLi, a.seg.button]));
          ok(a.seg.mine.length === 2, 'card: both player cars named', a.seg.mine.join(' | '));
          await shot(page, `${tag}-quali-card-out`);
          await page.click('.rc-segcard button'); await run(page, 120); await settle(page); a = await page.evaluate(read);
        }
        ok(a.ses.segment === 'Q2' && a.ses.advance === 10 && a.elim === 7, 'Q2: 10 cars go through, seven are out', JSON.stringify([a.ses, a.elim, a.modal]));
        if (a.tower) {
          ok(a.tower.n === 24 && a.tower.zone && a.tower.zone.i === '10' && a.tower.zone.above === 10, 'Q2: 24 rows, the knock-out line sits under P10', JSON.stringify(a.tower.zone));
          ok(a.tower.drop.join() === '11,12,13,14,15,16,17' && a.tower.out === 7, 'Q2: P11 to P17 in the drop zone, P18 to P24 shown as out', JSON.stringify([a.tower.drop, a.tower.out]));
          if (desk) ok(a.tower.inView === 24, 'Q2: every row in view', a.tower.inView);
          ok(a.tower.reach.every(Boolean), `Q2: both player cars (P${a.tower.team.map((r) => r.pos).join(' and P')}) can be brought into view`, JSON.stringify([a.tower.reach, a.tower.team]));
          if (!CAREER) ok(a.tower.team.every((r) => r.pos >= 18), 'Q2: both player cars are out', JSON.stringify(a.tower.team));
          await page.evaluate(() => { const r = document.querySelector('.rc-tw-scroll .rc-row.is-player'); if (r) r.scrollIntoView({ block: 'center' }); }); await settle(page, 200);
          await shot(page, `${tag}-quali-q2-out`);
        }
        ok(!a.wide, 'page is not wider than the screen'); ok(errs.length === 0, 'no page errors', errs.join(' | '));
        await ctx.close();
      }

      if (PARTS.includes('qualifull')) {
        // the player in Ferrari, so both cars go through and the cards between the segments come up
        console.log(`${tag} qualifying to the flag, 24 cars, player in Ferrari`);
        const { ctx, page, errs } = await open(w, h, QUERY.qualifull);
        await run(page, 6); await sendOut(page); await run(page, 200); await settle(page);
        let a = await page.evaluate(read); const desk = a.layout === 'desk';
        common(a, errs, 24); towerAll(a, 24, desk);
        ok(a.ses.advance === 17 && a.tower.zone && a.tower.zone.above === 17, 'Q1: the knock-out line sits under P17', JSON.stringify([a.ses, a.tower.zone]));
        let s = await toFlag(page); await settle(page, 700);
        a = await page.evaluate(read);
        ok(s.between && a.seg, 'Q1 ends with the card between segments', JSON.stringify([s, a.modal]));
        if (a.seg) {
          ok(a.seg.out.join() === '18,19,20,21,22,23,24', 'card: the seven cars that go out, P18 to P24', a.seg.out.join());
          ok(a.modalIn && a.seg.button && a.seg.lastLi, 'card: on screen, its last line and its button can be reached', JSON.stringify([a.modalIn, a.seg.lastLi, a.seg.button]));
          ok(a.seg.mine.length === 2, 'card: both player cars named', a.seg.mine.join(' | '));
          await shot(page, `${tag}-quali-card`);
          await page.click('.rc-segcard button'); await run(page, 6); await sendOut(page); await run(page, 200); await settle(page);
          a = await page.evaluate(read);
          ok(a.ses.segment === 'Q2' && a.ses.advance === 10 && a.elim === 7, 'Q2: 10 cars go through, seven are out', JSON.stringify([a.ses, a.elim]));
          ok(a.tower.n === 24 && a.tower.zone && a.tower.zone.i === '10' && a.tower.zone.above === 10, 'Q2: 24 rows, the knock-out line sits under P10', JSON.stringify(a.tower.zone));
          ok(a.tower.drop.join() === '11,12,13,14,15,16,17' && a.tower.out === 7, 'Q2: P11 to P17 in the drop zone, P18 to P24 shown as out', JSON.stringify([a.tower.drop, a.tower.out]));
          if (desk) ok(a.tower.inView === 24, 'Q2: every row in view', a.tower.inView);
          await page.evaluate(() => { const s = document.querySelector('.rc-tw-scroll'); if (s) s.scrollTop = 0; }); await settle(page, 200);
          await shot(page, `${tag}-quali-q2`);
          s = await toFlag(page); await settle(page, 700); a = await page.evaluate(read);
          ok(s.between && a.seg && a.seg.out.join() === '11,12,13,14,15,16,17', 'Q2 ends: the card lists P11 to P17', JSON.stringify([s, a.seg && a.seg.out]));
          if (a.seg) {
            await page.click('.rc-segcard button'); await run(page, 6); await sendOut(page); await run(page, 100); await settle(page); a = await page.evaluate(read);
            ok(a.ses.segment === 'Q3' && a.elim === 14 && a.tower.zone === null && a.tower.n === 24, 'Q3: ten cars left, no line, 24 rows', JSON.stringify([a.ses, a.elim, a.tower.zone]));
            s = await toFlag(page); await settle(page, 900); a = await page.evaluate(read);
            if (!a.res) { await page.evaluate(() => { const u = window.__fm.ui; if (u.showResults) u.showResults(); }); await page.waitForTimeout(700); a = await page.evaluate(read); }
            ok(a.res && a.res.rows === 24, 'classification: 24 rows', JSON.stringify([s, a.modal, a.res && a.res.rows]));
            if (a.res) {
              ok(a.res.pos.join() === Array.from({ length: 24 }, (_, i) => i + 1).join(), 'classification: P1 to P24 in order', a.res.pos.join());
              ok(a.modalIn && a.res.reachFirst && a.res.reachLast && a.res.cont, 'classification: on screen, the first row, the last row and Continue can be reached', JSON.stringify([a.modalIn, a.res.reachFirst, a.res.reachLast, a.res.cont]));
              ok(a.res.mine.length === 2 && a.res.mine.every((r) => r.reach), 'classification: both player rows can be reached', JSON.stringify(a.res.mine));
              ok(/Q1\|Q2\|Q3/.test(a.res.heads), 'classification: Q1, Q2 and Q3 columns', a.res.heads);
              const t12 = await page.evaluate((nm) => [...document.querySelectorAll('.rc-res-table tbody tr')].filter((tr) => tr.querySelector('.c-t').textContent.includes(nm)).map((tr) => { const i = tr.querySelector('.c-t img'); return { pos: tr.querySelector('.c-p').textContent.trim(), bar: tr.querySelector('.rc-bar').style.background, badge: !!i && /^data:image\/svg\+xml/.test(i.getAttribute('src')) }; }), T12.short);
              ok(t12.length === 2 && t12.every((r) => r.badge), 'classification: the two cars of the founded team, with its name and badge', JSON.stringify(t12));
              await page.evaluate(() => { const t = [...document.querySelectorAll('.rc-res-table tbody tr')].pop(); if (t) t.scrollIntoView({ block: 'end' }); }); await page.waitForTimeout(300);
              await shot(page, `${tag}-quali-result`);
            }
          }
        }
        ok(!a.wide, 'page is not wider than the screen'); ok(errs.length === 0, 'no page errors', errs.join(' | '));
        await ctx.close();
      }

      if (PARTS.includes('race')) {
        console.log(`${tag} grid and race, 24 cars`);
        {
          const { ctx, page, errs } = await open(w, h, QUERY.race);
          await run(page, 0.5); await settle(page);
          let a = await page.evaluate(read); const desk = a.layout === 'desk';
          common(a, errs, 24); towerAll(a, 24, desk); mine12(a);
          if (!CAREER) ok(a.tower.team.map((r) => r.pos).sort((x, y) => x - y).join() === '23,24', 'grid: the founded team starts P23 and P24', JSON.stringify(a.tower.team));
          await page.evaluate(() => { const r = document.querySelector('.rc-tw-scroll .rc-row.is-player'); if (r) r.scrollIntoView({ block: 'center' }); }); await settle(page, 200);
          await shot(page, `${tag}-grid`);
          await run(page, 150); await settle(page); a = await page.evaluate(read);
          towerAll(a, 24, desk); ok(a.phase !== 'finished' && a.tower.zone === null, 'race: running, no knock-out line');
          await page.evaluate(() => { const s = document.querySelector('.rc-tw-scroll'); if (s) s.scrollTop = 0; }); await settle(page, 200);
          await shot(page, `${tag}-race`);
          if (a.layout === 'port') {
            await page.evaluate(() => { const r = document.querySelector('.rc-tw-scroll .rc-row.is-player'); if (r) r.scrollIntoView({ block: 'center' }); }); await settle(page, 200); await shot(page, `${tag}-race-mine`);
            await page.click('.rc-tabs [data-t="map"]'); await settle(page, 400); await shot(page, `${tag}-race-map`);
          }
          // the strategy editor
          await page.evaluate(() => window.__fm.ui.openStrategy()); await settle(page, 500); a = await page.evaluate(read);
          ok(a.strat && a.modalIn && a.strat.apply, 'strategy editor: on screen, Apply can be reached', JSON.stringify([a.modal, a.modalIn, a.strat]));
          await shot(page, `${tag}-strategy`);
          ok(!a.wide, 'page is not wider than the screen'); ok(errs.length === 0, 'no page errors', errs.join(' | '));
          await ctx.close();
        }
        console.log(`${tag} race result, 24 cars`);
        {
          const { ctx, page, errs } = await open(w, h, QUERY.result);
          await run(page, 900); await settle(page); await page.evaluate(() => { const u = window.__fm.ui; if (u.showResults) u.showResults(); }); await page.waitForTimeout(700);
          const a = await page.evaluate(read);
          ok(a.res && a.res.rows === 24, 'results: 24 rows', JSON.stringify([a.modal, a.res && a.res.rows]));
          if (a.res) {
            ok(a.modalIn && a.res.reachFirst && a.res.reachLast && a.res.cont, 'results: on screen, the first row, the last row and Continue can be reached', JSON.stringify([a.modalIn, a.res.reachFirst, a.res.reachLast, a.res.cont]));
            ok(a.res.mine.length === 2 && a.res.mine.every((r) => r.reach && same(r.bar, T12.color) && r.team === T12.short && !r.cut && r.logo && r.logo.data), 'results: both player rows reachable, with the team colour, name and badge', JSON.stringify(a.res.mine));
            const pods = a.res.pods.filter((p) => String(p.team).includes(T12.short));
            ok(pods.every((p) => !p.cut && (!p.logo || !p.logo.shown || p.logo.loaded)), `podium: ${pods.length} card(s) of the founded team, name not cut`, JSON.stringify(pods));
            await shot(page, `${tag}-results`);
            await page.evaluate(() => { const t = [...document.querySelectorAll('.rc-res-table tbody tr')].pop(); if (t) t.scrollIntoView({ block: 'end' }); }); await page.waitForTimeout(300);
            await shot(page, `${tag}-results-end`);
          }
          ok(!a.wide, 'page is not wider than the screen'); ok(errs.length === 0, 'no page errors', errs.join(' | '));
          await ctx.close();
        }
      }

      if (PARTS.includes('base')) {
        console.log(`${tag} the same sessions with 22 cars`);
        {
          const { ctx, page, errs } = await open(w, h, 'fixture=weekend-quali&session=quali&speed=16');
          await run(page, 6); await sendOut(page); await run(page, 200); await settle(page);
          let a = await page.evaluate(read); const desk = a.layout === 'desk';
          common(a, errs, 22); towerAll(a, 22, desk);
          ok(a.ses.advance === 16 && a.tower.zone && a.tower.zone.i === '16' && a.tower.zone.above === 16 && a.tower.drop.join() === '17,18,19,20,21,22', 'Q1 with 22 cars: line under P16, six in the drop zone', JSON.stringify([a.ses, a.tower.zone, a.tower.drop]));
          if (w === 869 && h === 554) ok(a.tower.rh === 19, 'tower rows are 19 px, as before', a.tower.rh);
          const s = await toFlag(page); await settle(page, 700); a = await page.evaluate(read);
          ok(s.between && a.seg && a.seg.out.join() === '17,18,19,20,21,22', 'card with 22 cars: six out, P17 to P22', JSON.stringify(a.seg && a.seg.out));
          await ctx.close();
        }
        {
          const { ctx, page, errs } = await open(w, h, 'fixture=weekend&session=race');
          await run(page, 120); await settle(page);
          const a = await page.evaluate(read); common(a, errs, 22); towerAll(a, 22, a.layout === 'desk');
          if (w === 869 && h === 554) ok(a.tower.rh === 19, 'tower rows are 19 px, as before', a.tower.rh);
          ok(a.panels.every((p) => p.logo && /assets\/logos\/teams\/ferrari/.test(p.logo.src)), 'panels: the Ferrari logo file', JSON.stringify(a.panels.map((p) => p.logo && p.logo.src)));
          await ctx.close();
        }
      }
    }
  } finally { await browser.close(); }
  console.log(bad ? `${bad} FAILED` : 'ALL PASS');
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
