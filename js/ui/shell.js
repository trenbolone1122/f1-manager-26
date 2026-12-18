// F1 Manager 26 app shell (fm_shell_builder): the frame around every screen. Used by js/main.js (the game) and dev/screen.js (the harness).
// Owns: navigation (labelled rail on wide screens, slim icon rail with a Menu drawer on medium and short screens, bottom tabs and a More sheet on phones),
// the top bar, Continue, the save indicator,
// the showroom stage behind the hub and the livery screen, and the full-screen container for live sessions.

import { retryImport } from '../retry-import.js';
import { asset, h, ui, mount, clear, registerScreen, getScreen, listScreens, GROUPS, bindState, teamInfo, readable, inkOn, fmtMoney, fmtDate, makeCtx, toast, modal, ask } from './kit.js';

// Every screen module in the contract. Missing files are skipped, so the game boots at any point of the build.
export const SCREEN_MODULES = [
  'title', 'newgame', 'hub', 'inbox', 'calendar', 'standings', 'finance', 'weekend', 'board', 'saves', 'settings', 'about', 'seasonend', 'records', 'newteam',
  'development', 'facilities', 'engine', 'drivers', 'staff', 'academy', 'sponsors', 'livery',
];
const ICON = {
  hub: 'house', inbox: 'inbox', calendar: 'calendar-days', standings: 'trophy', weekend: 'flag', development: 'wrench', facilities: 'factory', engine: 'zap',
  drivers: 'users', staff: 'user-cog', academy: 'graduation-cap', sponsors: 'handshake', livery: 'palette', finance: 'wallet', board: 'landmark',
  saves: 'save', settings: 'settings', about: 'info', records: 'star',
};
const PHONE_TABS = [
  { id: 'hub', label: 'Home' },
  { id: 'weekend', alt: 'calendar', label: 'Race' },
  { id: 'development', label: 'Car' },
  { id: 'sponsors', label: 'Partners' },
];

// Short labels for the slim rail (compact mode), and the order screens are offered there. As many as fit the height are shown; the Menu button opens the rest.
const SHORT = { hub: 'Home', inbox: 'Inbox', weekend: 'Race', calendar: 'Calendar', standings: 'Standings', development: 'Car', facilities: 'Factory', engine: 'Engine', drivers: 'Drivers', staff: 'Staff',
  academy: 'Academy', sponsors: 'Partners', livery: 'Livery', finance: 'Finance', board: 'Board', records: 'Records', saves: 'Saves', settings: 'Settings', about: 'About', seasonend: 'Review' };
const RAIL_ORDER = ['hub', 'seasonend', 'inbox', 'weekend', 'development', 'drivers', 'sponsors', 'finance', 'standings', 'staff', 'engine', 'facilities', 'board', 'calendar', 'academy', 'livery', 'records', 'saves', 'settings', 'about'];

/**
 * The shell mode for a viewport. One rule, used by the shell and mirrored in css/app.css through html[data-shell] and html[data-short].
 * phone: under 700 px wide and upright (bottom tabs). compact: 700 to 1199 px wide, or any short landscape window (500 px high or less): slim icon rail and Menu drawer.
 * full: 1200 px and wider (labelled rail).
 */
export function shellMode(w = innerWidth, hgt = innerHeight) {
  const short = hgt <= 500 && w > hgt;
  return { mode: short ? 'compact' : w < 700 ? 'phone' : w < 1200 ? 'compact' : 'full', short };
}

export async function loadScreens(base = new URL('./screens/', import.meta.url), onProgress = null) {
  const out = { loaded: [], missing: [], failed: [] };
  let done = 0;
  const total = SCREEN_MODULES.length;
  await Promise.all(SCREEN_MODULES.map(async (name) => {
    const url = new URL(`${name}.js`, base).href;
    try { await retryImport(url, import.meta.url); out.loaded.push(name); }
    catch (e) {
      // A missing file is fine (a department has not shipped yet). Anything else is a real error in that module and is reported.
      const missing = /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|404/i.test(String(e && e.message));
      if (missing) out.missing.push(name); else { out.failed.push(name); console.error(`[shell] screen "${name}" failed to load`, e); }
    } finally {
      done += 1;
      if (typeof onProgress === 'function') {
        try { onProgress(done, total, name); } catch (_) { /* ignore progress callback error */ }
      }
    }
  }));
  return out;
}

const qs = () => { try { return new URLSearchParams(location.search); } catch (e) { return new URLSearchParams(); } };

/**
 * createShell({ game, cloud, gl }) -> shell
 * game: the js/mgr/game.js module (or null in the harness before it exists). cloud: js/cloud.js module or null. gl: false disables the 3D showroom.
 */
export function createShell({ game = null, services = null, cloud = null, gl = true, harness = false } = {}) {
  const app = document.getElementById('app'); const stage = document.getElementById('stage');
  const S = { state: null, screen: null, params: {}, cleanup: null, busy: false, lastStop: null };
  let gameRef = game;
  let svc = services || {};
  void cloud;

  // ---------- frame ----------
  const rail = h('nav.rail', { 'aria-label': 'Main' });
  const topbar = h('header.topbar');
  const main = h('main.main', { id: 'main', tabIndex: -1 });
  // the hub and the title frame the car in a band of the stage (css/app.css); the band scrolls away with the page
  main.addEventListener('scroll', () => { if (app.dataset.stage === 'on') stage.style.setProperty('--stage-y', `${-main.scrollTop}px`); }, { passive: true });
  const tabbar = h('nav.tabbar', { 'aria-label': 'Sections' });
  mount(app, rail, topbar, main, tabbar);
  let M = shellMode();
  const applyMode = () => { const de = document.documentElement; de.dataset.shell = M.mode; if (M.short) de.dataset.short = ''; else delete de.dataset.short; };
  applyMode();
  let fitTimer = 0;
  const onResize = () => {
    const n = shellMode(); const moved = n.mode !== M.mode || n.short !== M.short; M = n;
    if (moved) { applyMode(); closeMenus(); drawChrome(); return; }
    clearTimeout(fitTimer); fitTimer = setTimeout(() => { if (M.mode === 'compact') drawRail(); fitTop(); }, 60);
  };
  window.addEventListener('resize', onResize); window.addEventListener('orientationchange', onResize);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => fitTop(), () => {});
  if (document.fonts && document.fonts.addEventListener) document.fonts.addEventListener('loadingdone', () => { fitTop(); if (M.mode === 'compact') drawRail(); });   // a weight first used by the bar arrives after 'ready'
  // The bar is hidden on the title and during a session; whatever was drawn meanwhile is fitted the moment it has a width again.
  if (typeof ResizeObserver === 'function') { let lastW = -1; new ResizeObserver(() => { const w = topbar.offsetWidth; if (w !== lastW) { lastW = w; if (w) fitTop(); } }).observe(topbar); }
  if (window.visualViewport) window.visualViewport.addEventListener('resize', onResize);

  // ---------- showroom ----------
  let showroom = null, showroomLoading = null, showroomWanted = null, resizeBound = false;
  function resolveShowroomQuality(Q) {
    const q = (S.state && S.state.settings && S.state.settings.quality) || 'auto';
    // Auto: the same device check as the race view. One car is light work, so a capable desktop gets the top level here.
    const tier = q === 'auto' && Q && Q.resolveQuality ? Q.resolveQuality('auto', gl) : null;
    const small = Math.min(innerWidth, innerHeight) < 500;
    const quality = q !== 'auto' ? q : tier === 'low' ? 'low' : small ? 'med' : 'high';
    return qs().get('q') || quality;
  }
  function bindShowroomResize() {
    if (resizeBound) return;
    resizeBound = true;
    window.addEventListener('resize', () => showroom && showroom.resize && showroom.resize());
  }
  function preloadStillImage() {
    return new Promise((resolve) => {
      const img = new Image();
      let settled = false;
      const done = () => { if (!settled) { settled = true; resolve(); } };
      img.onload = done;
      img.onerror = done;
      img.src = asset('./assets/img/facilities/hq.jpg');
      setTimeout(done, 1500);
    });
  }
  const stageApi = {
    available: !!gl,
    async prepareBoot(req = {}, { screen = 'title', modules = null, onStep = null, minFrames = 2 } = {}) {
      app.dataset.screen = screen;
      stage.dataset.screen = screen;
      app.dataset.chrome = screen === 'title' ? 'off' : 'on';
      app.dataset.stage = 'on';
      stage.style.setProperty('--stage-y', '0px');
      if (!gl || stageApi.available === false) {
        still();
        await preloadStillImage();
        return { ok: true, fallback: 'still', quality: 'low', showroom: null };
      }
      stage.classList.add('on');
      const m = (modules && modules.showroomMod) || await retryImport('../showroom.js', import.meta.url);
      const Q = (modules && modules.qualityMod) || await retryImport('../scenery/quality.js', import.meta.url).catch(() => null);
      const effectiveQuality = resolveShowroomQuality(Q);
      if (!showroom) {
        const canvas = stage.querySelector('canvas') || stage.insertBefore(h('canvas', { id: 'showroom' }), stage.firstChild);
        try {
          showroom = m.createShowroom(canvas, { quality: effectiveQuality, bootSilent: true, onBootStep: onStep });
        } catch (e) {
          console.error('[shell] showroom WebGL init failed during boot', e);
          stageApi.available = false;
          still();
          await preloadStillImage();
          return { ok: true, fallback: 'still', quality: effectiveQuality, showroom: null };
        }
        bindShowroomResize();
      }
      showroomWanted = req;
      const team = req.team || null;
      const teamId = req.teamId || (team && team.id) || (S.state && S.state.teamId);
      const driver = req.driver || null;
      const driverId = req.driverId || (driver && driver.id) || undefined;
      await showroom.prepareBoot(
        { ...req, teamId, team: team || undefined, driverId, driver: driver || undefined, view: req.view || 'car' },
        { onStep, minFrames }
      );
      stage.classList.add('on', 'live');
      return { ok: true, fallback: null, quality: effectiveQuality, showroom };
    },
    show(req = {}) {
      app.dataset.stage = 'on';
      if (!gl || stageApi.available === false) { still(); return; }
      showroomWanted = req; stage.classList.add('on');
      if (showroom) { applyShow(); return; }
      if (!showroomLoading) {
        showroomLoading = Promise.all([retryImport('../showroom.js', import.meta.url), retryImport('../scenery/quality.js', import.meta.url).catch(() => null)]).then(([m, Q]) => {
          const canvas = stage.querySelector('canvas') || stage.insertBefore(h('canvas', { id: 'showroom' }), stage.firstChild);
          const effectiveQuality = resolveShowroomQuality(Q);
          showroom = m.createShowroom(canvas, { quality: effectiveQuality });
          bindShowroomResize();
          if (showroomWanted) applyShow();
        }).catch((e) => {
          console.error('[shell] showroom failed', e);
          // A failed download is tried again the next time a screen asks for the car. Anything else (no WebGL) switches the 3D stage off.
          if (/dynamically imported module|Importing a module script failed|Failed to fetch|Download failed/i.test(String(e && e.message))) showroomLoading = null;
          else stageApi.available = false;
          if (app.dataset.stage === 'on') still();
        });
      }
    },
    hide() {
      delete app.dataset.stage; showroomWanted = null; stage.classList.remove('on', 'live', 'still');
      if (showroom && showroom.stop) showroom.stop();
    },
    get instance() { return showroom; },
  };
  // Without WebGL the stage shows the headquarters photograph instead of the live car.
  function still() {
    if (!stage.querySelector('.stage-still')) stage.insertBefore(h('div.stage-still', { style: { backgroundImage: `url(${asset('./assets/img/facilities/hq.jpg')})` } }), stage.querySelector('#stage-shade'));
    stage.classList.add('on', 'still');
  }
  function applyShow() {
    const req = showroomWanted; if (!req || !showroom) return;
    const team = req.team || null; const teamId = req.teamId || (team && team.id) || (S.state && S.state.teamId);
    const driver = req.driver || null; const driverId = req.driverId || (driver && driver.id) || undefined;
    try {
      showroom.show({ ...req, teamId, team: team || undefined, driverId, driver: driver || undefined, view: req.view || 'car' });
      if (showroom.resize) showroom.resize();
      if (showroom.start) showroom.start();
      stage.classList.add('live');
    } catch (e) { console.error('[shell] showroom.show', e); }
  }

  // ---------- state ----------
  function setState(state) {
    S.state = state || null; bindState(S.state, gameRef?.teamVisual);
    const t = state && state.teams && state.teams[state.teamId] ? teamInfo(state.teamId) : null;
    const root = document.documentElement.style;
    root.setProperty('--team', t ? t.color : '#e10600'); root.setProperty('--team-r', t ? readable(t.color) : '#e10600'); root.setProperty('--team-ink', t ? inkOn(t.color) : '#ffffff');
    drawChrome();
  }

  // ---------- navigation ----------
  // Between jobs (dismissed, no new team yet) the old team's departments are closed: nothing there is the player's to run.
  const OPEN_BETWEEN_JOBS = new Set(['title', 'newgame', 'hub', 'inbox', 'board', 'records', 'standings', 'calendar', 'saves', 'settings', 'about']);
  const betweenJobs = () => !!(S.state && S.state.board && S.state.board.status === 'dismissed');
  const locked = (id) => betweenJobs() && !OPEN_BETWEEN_JOBS.has(id);
  function visible(def) {
    if (!def.nav) return false;
    if (locked(def.id)) return false;
    try { return !(def.hidden && def.hidden(S.state)); } catch (e) { return true; }
  }
  const badgeOf = (def) => { try { return def.badge && S.state ? def.badge(S.state) : null; } catch (e) { return null; } };
  function navLink(def, cls, label) {
    const b = badgeOf(def);
    return h(`button.${cls}`, { type: 'button', class: [S.screen === def.id && 'on', locked(def.id) && 'locked'], 'aria-current': S.screen === def.id ? 'page' : null, onClick: () => nav(def.id) },
      ui.icon(def.icon || ICON[def.id] || 'circle-check', { size: cls === 'rail-link' ? 17 : 20 }), h('span', label || def.title), b != null && b !== 0 && b !== '' ? h('span.nav-badge', b) : null);
  }
  function drawRail() {
    const defs = listScreens().filter(visible);
    if (M.mode !== 'compact') {
      mount(rail,
        h('div.rail-brand', h('b', 'F1 Manager', h('i', '26'))),
        h('div.rail-nav', GROUPS.map((g) => { const list = defs.filter((d) => d.group === g.id); return list.length ? [h('div.rail-group', g.label), list.map((d) => navLink(d, 'rail-link'))] : null; })),
      );
      return;
    }
    // Slim rail: Menu on top, then as many destinations as the height holds, most used first. Everything else is one tap away in the Menu drawer.
    const want = RAIL_ORDER.map((id) => (id === 'weekend' && !(S.state && S.state.weekend) ? 'calendar' : id));
    const order = [...new Set(want)].map((id) => defs.find((d) => d.id === id)).filter(Boolean);
    for (const d of defs) if (!order.includes(d)) order.push(d);
    const item = M.short ? 46 : 54; const room = (app.clientHeight || innerHeight) - (M.short ? 50 : 62) - 8;
    const shown = order.slice(0, Math.max(3, Math.floor(room / item)));
    const hiddenBadges = order.filter((d) => !shown.includes(d)).reduce((a, d) => a + (Number(badgeOf(d)) || 0), 0);
    mount(rail,
      h('button.rail-menu', { type: 'button', class: !shown.some((d) => d.id === S.screen) && 'on', onClick: openMenu, 'aria-haspopup': 'dialog', 'aria-label': 'Open the menu', title: 'Menu' },
        ui.icon('menu', { size: 22 }), h('span', 'Menu'), hiddenBadges ? h('span.nav-badge', hiddenBadges) : null),
      h('div.rail-nav.rail-icons', shown.map((d) => navLink(d, 'rail-ico', SHORT[d.id] || d.title))),
    );
  }
  function drawTabbar() {
    if (M.mode !== 'phone') { clear(tabbar); return; }
    const tabs = PHONE_TABS.map((t) => { const id = t.id === 'weekend' && !(S.state && S.state.weekend) ? (getScreen(t.alt) ? t.alt : t.id) : t.id; const def = getScreen(id) || getScreen(t.alt); return def ? { def, label: t.label, ids: [t.id, t.alt] } : null; }).filter(Boolean);
    const inTabs = tabs.some((t) => t.def.id === S.screen);
    mount(tabbar, tabs.map((t) => navLink(t.def, 'tabbar-link', t.label)),
      h('button.tabbar-link', { type: 'button', class: !inTabs && 'on', onClick: openMore, 'aria-haspopup': 'dialog' }, ui.icon('ellipsis', { size: 20 }), h('span', 'More'),
        (() => { const n = listScreens().filter(visible).filter((d) => !tabs.some((t) => t.def.id === d.id)).reduce((a, d) => a + (Number(badgeOf(d)) || 0), 0); return n ? h('span.nav-badge', n) : null; })()));
  }
  let closeMenu = null;
  const closeMenus = () => { if (closeMenu) closeMenu(); };
  const groupsOf = (defs, each) => GROUPS.map((g) => { const list = defs.filter((d) => d.group === g.id); return list.length ? each(g, list) : null; });
  function openMore() {
    const root = document.getElementById('overlay'); const defs = listScreens().filter(visible);
    closeMenus();
    const close = () => { back.remove(); document.removeEventListener('keydown', onKey, true); closeMenu = null; };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    const back = h('div.sheet-back', { onClick: (e) => { if (e.target === back) close(); } },
      h('div.sheet', { role: 'dialog', 'aria-label': 'All sections' }, h('div.sheet-grip'),
        groupsOf(defs, (g, list) => [h('div.sheet-group', g.label), h('div.sheet-grid', list.map((d) => { const b = badgeOf(d); return h('button.sheet-link', { type: 'button', class: S.screen === d.id && 'on', onClick: () => { close(); nav(d.id); } }, ui.icon(d.icon || ICON[d.id] || 'circle-check', { size: 20 }), d.title, b ? h('span.nav-badge', b) : null); }))])));
    document.addEventListener('keydown', onKey, true); closeMenu = close;
    root.insertBefore(back, root.firstChild);
  }
  /** Compact mode: the full labelled menu as a drawer over the page. */
  function openMenu() {
    const root = document.getElementById('overlay'); const defs = listScreens().filter(visible);
    closeMenus();
    const close = () => { back.remove(); document.removeEventListener('keydown', onKey, true); closeMenu = null; const b = rail.querySelector('.rail-menu'); if (b) { try { b.focus({ preventScroll: true }); } catch (e) { /* gone */ } } };
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    const x = h('button.drawer-x', { type: 'button', 'aria-label': 'Close the menu', onClick: () => close() }, ui.icon('x', { size: 20 }));
    const back = h('div.drawer-back', { onClick: (e) => { if (e.target === back) close(); } },
      h('div.drawer', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Menu', tabIndex: -1 },
        h('div.drawer-head', h('b.drawer-brand', 'F1 Manager', h('i', '26')), x),
        h('div.drawer-nav', h('div.drawer-cols', groupsOf(defs, (g, list) => h('div.drawer-group', h('div.rail-group', g.label), h('div.drawer-links', list.map((d) => { const b = badgeOf(d);
          return h('button.drawer-link', { type: 'button', class: S.screen === d.id && 'on', 'aria-current': S.screen === d.id ? 'page' : null, onClick: () => { close(); nav(d.id); } }, ui.icon(d.icon || ICON[d.id] || 'circle-check', { size: 18 }), h('span', d.title), b != null && b !== 0 && b !== '' ? h('span.nav-badge', b) : null); }))))))));
    document.addEventListener('keydown', onKey, true); closeMenu = close;
    root.insertBefore(back, root.firstChild);
    try { back.firstChild.focus({ preventScroll: true }); } catch (e) { /* no focus */ }
  }

  // ---------- top bar ----------
  let saveInfo = { status: 'none', label: '' };
  const dismissed = () => !!(S.state && S.state.board && S.state.board.status === 'dismissed');
  function nextStop() {
    const st = S.state; if (!st) return null;
    if (dismissed()) return { label: 'Job offers', icon: 'briefcase', go: () => nav('board') };
    if (st.weekend) return { label: 'Race weekend', icon: 'flag', go: () => nav('weekend') };
    if (st.phase === 'offseason' && st.date >= `${st.season}-12-31`) return { label: `Start ${st.season + 1}`, icon: 'arrow-right', go: doContinue };
    return { label: 'Continue', icon: 'fast-forward', go: doContinue };
  }
  function drawTop() {
    const st = S.state;
    if (!st || !st.teams || !st.teams[st.teamId]) { clear(topbar); return; }
    const t = teamInfo(st.teamId);
    const cashNow = svc.cash ? svc.cash(st) : (st.teams[st.teamId].finance || {}).cash;
    const room = svc.capRoom ? svc.capRoom(st) : null;
    const wr = st.weekend ? (st.calendar || []).find((c) => c.round === st.weekend.round) : null;
    const nr = wr || (svc.nextRound ? svc.nextRound(st) : (st.calendar || [])[st.round] || null);
    const days = nr && svc.daysToNextRound ? svc.daysToNextRound(st) : null;
    const stop = nextStop();
    const phase = { preseason: 'Pre-season', season: 'Season', offseason: 'Off-season' }[st.phase] || '';
    mount(topbar,
      h('button.top-team', { type: 'button', onClick: () => nav('hub'), title: t.name }, ui.teamBadge(st.teamId, { size: 'lg' }),
        h('span.top-team-name', h('b', { class: String(t.name || '').length > 24 ? 'long' : null }, h('span.tn-full', t.name), h('span.tn-short', t.short)), h('small', [st.manager && st.manager.name, `${phase} ${st.season}`].filter(Boolean).join(' · ')))),
      h('div.top-stats',
        h('button.top-stat.top-date', { type: 'button', onClick: () => nav('calendar') }, h('span', 'Date'), h('b', fmtDate(st.date))),
        h('button.top-stat.top-cash', { type: 'button', onClick: () => nav('finance') }, h('span', 'Cash'), h('b', { class: cashNow < 0 && 'tone-neg' }, fmtMoney(cashNow))),
        room != null ? h('button.top-stat.top-cap', { type: 'button', onClick: () => nav('finance') }, h('span', 'Cap room'), h('b', { class: room < 0 ? 'tone-neg' : room < 5e6 ? 'tone-warn' : null }, fmtMoney(room))) : null,
        nr ? h('button.top-stat.top-next', { type: 'button', onClick: () => nav(st.weekend ? 'weekend' : 'calendar') },
          h('span', h('span.lbl-long', st.weekend ? 'This weekend' : days != null ? (days <= 0 ? 'Race weekend' : `Next race in ${days} ${days === 1 ? 'day' : 'days'}`) : 'Next race'),
            h('span.lbl-short', st.weekend ? 'This weekend' : days != null ? (days <= 0 ? 'Race weekend' : `Race in ${days} ${days === 1 ? 'day' : 'days'}`) : 'Next race')),
          h('b', ui.flag(nr.cc, { size: 13 }), h('span.top-next-name', shortRace(nr)))) : null),
      h('div.top-save', { title: saveInfo.title || null }, h('i.save-dot', { class: saveInfo.status }), h('span', saveInfo.label),
        ui.btn('', { kind: 'ghost', size: 'sm', icon: 'save', title: 'Save now', onClick: saveNow })),
      stop ? h('div.top-continue', ui.btn(stop.label, { kind: 'primary', iconRight: stop.icon, onClick: stop.go, disabled: S.busy, cls: 'continue-btn', title: stop.label })) : null);
    fitTop();
  }
  // The top bar never cuts the team name or pushes a control off the edge. It starts with everything and steps down (css/app.css, [data-fit])
  // until the row fits: short team name, save label, manager line, cap room, tighter spacing, date, two-line name, icon-only Continue.
  const FIT_MAX = 8, FIT2_MAX = 3;
  function fitTop() {
    if (!topbar.firstChild || !topbar.offsetWidth) return;
    const name = topbar.querySelector('.top-team-name b'); const stats = topbar.querySelector('.top-stats'); const team = topbar.querySelector('.top-team');
    const over = (el) => !!el && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 8);
    const rowOver = () => over(name) || (team && team.scrollWidth > team.clientWidth + 1) || (M.mode === 'phone' ? false : topbar.scrollWidth > topbar.clientWidth + 1);
    const next = topbar.querySelector('.top-next-name');
    const setFit = (pre, n, max) => { for (let i = 1; i <= max; i += 1) topbar.classList.toggle(`${pre}-${i}`, i <= n); };
    let f = 0; setFit('fit', 0, FIT_MAX);
    while (f < FIT_MAX && rowOver()) { f += 1; setFit('fit', f, FIT_MAX); }
    let g = 0; setFit('fit2', 0, FIT2_MAX);
    if (M.mode === 'phone') while (g < FIT2_MAX && (over(stats) || (next && next.scrollWidth > next.clientWidth + 1))) { g += 1; setFit('fit2', g, FIT2_MAX); }
    topbar.dataset.fit = `${f}.${g}`;
  }
  const shortRace = (r) => String(r.name || '').replace(/ Grand Prix\b/, ' GP');

  function drawChrome() { drawRail(); drawTop(); drawTabbar(); }

  // ---------- saving ----------
  // hooks.save = { now() -> Promise<{ ok, message }>, status() -> { status, label, title } } is installed by main.js once the cloud client is ready.
  const hooks = { save: null, onChanged: null, onContinueStop: null };
  function refreshSave() { if (hooks.save && hooks.save.status) { saveInfo = hooks.save.status() || saveInfo; } drawTop(); }
  async function saveNow() {
    if (!hooks.save || !hooks.save.now) { toast('Saving is not available on this page.', 'warn'); return; }
    const r = await hooks.save.now();
    toast(r && r.ok ? 'Career saved.' : (r && r.message) || 'The save did not go through.', r && r.ok ? 'pos' : 'neg');
    refreshSave();
  }

  // ---------- screens ----------
  function ctxFor(def, params) {
    const ctx = makeCtx({ state: S.state, params, nav, refresh, changed, showroom: stageApi });
    ctx.shell = api; ctx.game = gameRef; ctx.services = svc;
    return ctx;
  }
  function render(keepScroll) {
    const def = getScreen(S.screen); const top = keepScroll ? main.scrollTop : 0;
    if (S.cleanup) { try { S.cleanup(); } catch (e) { console.error(e); } S.cleanup = null; }
    const usedStage = app.dataset.stage === 'on';
    delete app.dataset.stage;
    clear(main);
    app.dataset.screen = S.screen || ''; stage.dataset.screen = S.screen || ''; stage.style.setProperty('--stage-y', '0px'); app.dataset.chrome = (def && def.chrome === false) || !S.state ? 'off' : 'on';
    if (!def) { main.append(ui.page({ title: 'Not available' }, ui.empty({ title: 'This screen is not part of this build.', action: ui.btn('Back to the hub', { kind: 'primary', onClick: () => nav('hub') }) }))); if (usedStage) stageApi.hide(); return; }
    try { const c = def.render(main, ctxFor(def, S.params)); if (typeof c === 'function') S.cleanup = c; }
    catch (e) { console.error(`[shell] screen "${def.id}" failed`, e); clear(main); main.append(ui.page({ title: def.title || def.id }, ui.note(`This screen hit an error: ${e && e.message ? e.message : e}`, 'neg'))); }
    if (app.dataset.stage !== 'on' && usedStage) stageApi.hide();
    main.scrollTop = top;
    drawChrome();
  }
  function nav(id, params = {}) {
    if (locked(id)) { toast('You are between jobs. Take one of the offers to get back to work.', 'info'); id = 'board'; params = {}; }
    closeMenus(); S.screen = id; S.params = params || {}; render(false);
    if (hooks.onNav) { try { hooks.onNav(id, S.params); } catch (e) { console.error(e); } }
    if (harness) { try { history.replaceState(null, '', location.pathname + '?' + (() => { const q = qs(); q.set('screen', id); return q.toString(); })()); } catch (e) { /* opaque origin */ } }
  }
  function refresh() { render(true); }
  function changed() { bindState(S.state, gameRef?.teamVisual); if (S.state) setTeamVars(); drawChrome(); if (hooks.onChanged) { try { hooks.onChanged(); } catch (e) { console.error(e); } } }
  function setTeamVars() { const t = teamInfo(S.state.teamId); const root = document.documentElement.style; root.setProperty('--team', t.color); root.setProperty('--team-r', readable(t.color)); root.setProperty('--team-ink', inkOn(t.color)); }

  // ---------- Continue ----------
  // Runs the calendar until something needs the player, then goes to it. Returns the stop ({ days, stop, message }).
  const quietSave = () => { if (hooks.save && hooks.save.now) hooks.save.now().then(() => refreshSave(), () => {}); };
  async function doContinue() {
    const st = S.state; if (!st || S.busy) return null;
    if (!gameRef || !gameRef.advance) { toast('Time cannot advance on this page.', 'warn'); return null; }
    if (dismissed()) { nav('board'); return { days: 0, stop: 'decision', dismissed: true }; }
    if (st.weekend) { nav('weekend'); return { days: 0, stop: 'weekend' }; }
    S.busy = true; drawTop();
    let r = null;
    try { r = gameRef.advance(st); } catch (e) { console.error('[shell] advance failed', e); toast(`Continue failed: ${e.message}`, 'neg'); }
    S.busy = false; S.lastStop = r;
    changed();
    if (!r) { refresh(); return null; }
    const days = r.days || 0; const dtxt = days ? `${days} ${days === 1 ? 'day' : 'days'} on. ` : '';
    if (r.stop === 'weekend') {
      if (!st.weekend && gameRef.startWeekend) { try { gameRef.startWeekend(st); changed(); } catch (e) { console.error(e); } }
      const rd = st.weekend ? (st.calendar || []).find((c) => c.round === st.weekend.round) : null;
      toast(`${dtxt}Race weekend${rd ? ': ' + rd.name : ''}.`, 'info'); nav('weekend');
    } else if (r.stop === 'decision') {
      if (r.dismissed) { toast('The board has dismissed you. Other teams have been in touch.', 'neg'); nav('board'); }
      else { toast(`${dtxt}${r.message && r.message.title ? r.message.title : 'A decision is waiting in your inbox.'}`, 'warn'); nav('inbox', { id: r.message && r.message.id }); }
    } else if (r.stop === 'seasonEnd') {
      try { if (gameRef.endSeason) gameRef.endSeason(st); } catch (e) { console.error('[shell] endSeason failed', e); toast(`The season could not be closed: ${e.message}`, 'neg'); }
      changed(); toast(`${dtxt}The ${st.season} season is over.`, 'info'); nav(getScreen('seasonend') ? 'seasonend' : 'hub');
    } else if (r.stop === 'newSeason') {
      await startNextSeason();
    } else if (hooks.onContinueStop && hooks.onContinueStop(r)) { /* handled by the game */ }
    else { if (dtxt) toast(dtxt.trim(), 'info'); refresh(); }
    quietSave();
    return r;
  }
  /** The off-season is over: confirm, roll the game into the next season and open the hub. */
  async function startNextSeason() {
    const st = S.state; if (!st || !gameRef || !gameRef.startNextSeason) return false;
    const next = st.season + 1;
    const ok = await ask({ title: `Start the ${next} season`, text: `Driver and staff contracts, the engine deal, partners and the livery for ${next} are taken as they stand today. The off-season ends here.`, yes: `Start ${next}`, no: 'Not yet' });
    if (!ok) { if (getScreen('seasonend')) nav('seasonend', { tab: 'plan' }); return false; }
    let r = null;
    try { r = gameRef.startNextSeason(st); } catch (e) { console.error('[shell] startNextSeason failed', e); r = { ok: false, reason: e.message }; }
    changed();
    if (!r || !r.ok) { toast((r && r.reason) || 'The new season could not be started.', 'neg'); refresh(); return false; }
    toast(`Welcome to ${st.season}.`, 'pos'); nav('hub'); quietSave();
    return true;
  }

  // ---------- live session container ----------
  function sessionBox() {
    let el = document.getElementById('session');
    if (!el) { el = h('div#session'); document.body.insertBefore(el, document.getElementById('overlay')); }
    return el;
  }
  /** Runs fn(container) with the full-screen session container shown and the showroom paused. Always restores the app afterwards. */
  async function withSession(fn) {
    const box = sessionBox(); clear(box); box.hidden = false; app.style.visibility = 'hidden';
    document.querySelectorAll('.toasts .toast').forEach((t) => { clearTimeout(t._timer); t.remove(); });   // nothing from the manager screens hangs over the live HUD
    const hadStage = app.dataset.stage === 'on'; if (showroom && showroom.stop) showroom.stop();
    try { return await fn(box); }
    finally { clear(box); box.hidden = true; app.style.visibility = ''; if (api.describe) window.render_game_to_text = api.describe; if (hadStage && showroom && showroomWanted && showroom.start) showroom.start(); }
  }

  function setModules({ game: g, services: s } = {}) {
    if (g !== undefined) gameRef = g;
    if (s !== undefined) svc = s || {};
  }

  const api = {
    get state() { return S.state; }, get screen() { return S.screen; }, get lastStop() { return S.lastStop; },
    setState, setModules, nav, refresh, changed, continue: doContinue, startNextSeason, saveNow, refreshSave, withSession, showroom: stageApi, hooks,
    get game() { return gameRef; }, get services() { return svc; }, gl, harness,
    toast, modal, ask,
    get mode() { return M.mode; }, get short() { return M.short; }, openMenu: () => (M.mode === 'phone' ? openMore() : openMenu()),
  };
  return api;
}

export { registerScreen };
