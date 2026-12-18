// F1 Manager 26 race HUD (fm_race_hud_builder).
//   createRaceUI(container, { config, api }) -> { update(snapshot), dispose(), refresh() }
// DOM and CSS over the 3D canvas. update() may be called every frame: every part diffs its own output and the heavy
// parts are throttled (tower about 5 Hz, panels about 10 Hz, map about 30 Hz).
// The container gets the class rc-host. The 3D view lives in its child .rc-stage, which css/race.css sizes
// (full size on desktop and phone landscape, the top part of the screen on phone portrait).
import { el, setText, setHTML, toggle, createDirectory, tyreHTML, ICON, SESSION_LABEL, SPEEDS, esc, on } from './ui/util.js';
import { createHeader, createTower, flagOf } from './ui/tower.js';
import { createMap } from './ui/map.js';
import { createWeather, createWeatherChip, rainWord } from './ui/weather.js';
import { createPanel } from './ui/panels.js';
import { createTimeBar, createCameras, createDock, createPauseMenu } from './ui/controls.js';
import { createLights, createBanner, createBriefing, createGridCard, createResults, createSegmentCard } from './ui/overlays.js';
import { createStrategyEditor } from './ui/strategy-editor.js';
import * as SIM from '../sim.js';

const TIMED = { quali: 1, sprintQuali: 1, practice: 1 };
const HELD = { phase: 'held', lights: null, weather: null };          // what the lights and the forecast line see while a race waits on the grid
const DRIVE_CAMERAS = [
  { id: 'chase', label: 'Chase' },
  { id: 'cockpit', label: 'Cockpit' },
  { id: 'tcam', label: 'T-cam' },
];

function ensureCss() {
  if (typeof document === 'undefined') return;
  for (const l of document.querySelectorAll('link[rel="stylesheet"]')) if (/css\/race\.css(\?|$)/.test(l.getAttribute('href') || '')) return;
  const link = document.createElement('link'); link.rel = 'stylesheet'; link.href = new URL('../../css/race.css', import.meta.url).href;
  document.head.appendChild(link);
}

export function createRaceUI(container, { config, api: sessionApi, drive = null }) {
  ensureCss();
  // What the player last asked for, until the next snapshot confirms it. Keeps two quick inputs in one frame from cancelling out.
  let pauseHint = null;
  const api = Object.assign(Object.create(sessionApi), {
    pause() { pauseHint = true; return sessionApi.pause && sessionApi.pause(); },
    resume() { pauseHint = false; return sessionApi.resume && sessionApi.resume(); },
  });
  const isPaused = () => (pauseHint != null ? pauseHint : !!(last && last.paused));
  const dir = createDirectory(config);
  const timed = !!TIMED[config.type];
  const players = (config.playerDrivers || []).slice(0, 2);
  const sessionName = `${SESSION_LABEL[config.type] || 'Session'}${config.round && config.round.name ? ', ' + config.round.name : ''}`;
  const prefs = { gapMode: 'interval', map: true, radio: true };
  let info = null; try { info = SIM.circuitInfo(config.circuitId); } catch (e) { info = null; }

  container.classList.add('rc-host');
  if (drive) { container.classList.add('is-drive'); container.dataset.driveHud = 'drive'; }
  const root = el('div', 'rc-root');
  root.dataset.session = timed ? 'timed' : 'race'; root.dataset.type = config.type;
  if (drive) { root.dataset.drive = '1'; root.dataset.driveHud = 'drive'; }

  const prep0 = {};       // practice: each player car's preparation when the session opened
  let last = null, layout = '', tab = 'timing', focusId = null, disposed = false;
  let pitWall = false;    // drive sessions default to the Driving layout; remembered per session
  let modal = null;          // { kind, el, dispose, wasPaused }
  let resultsShown = false, finishedAt = 0, segShownFor = null, left = false;
  const due = { tower: 0, panels: 0, map: 0, slow: 0 };

  const lapTime = (snap) => {
    let lt = 0;
    if (snap && !timed) for (const c of snap.cars) if (c.pos === 1 && c.lastLap) lt = c.lastLap;
    return lt || (info ? info.lap * 1.06 : 90);
  };
  const setFocus = (id, tell = true) => {
    if (!id) return; focusId = id; tower.setFocus(id); map.setFocus(id);
    if (tell && api.focus) api.focus(id);
    if (last) { due.tower = 0; due.map = 0; }
  };

  // ---------------------------------------------------------------- parts
  const header = createHeader(dir, config);
  const tower = createTower(dir, config, { onFocus: (id) => setFocus(id), onMode: (m) => { prefs.gapMode = m; } });
  const map = createMap(dir, config, { onFocus: (id) => setFocus(id) });
  const weather = createWeather(config, { lapTime });
  const wxChip = createWeatherChip();
  const time = createTimeBar({ api, drive: !!drive, onPitWall: () => setPitWall(!pitWall) });
  const pauseBtn = time.el.querySelector('.rc-pause'); let wasWaiting = false;
  const cams = createCameras({ api, initial: drive ? (drive.initialCamera || 'chase') : 'auto', list: drive ? DRIVE_CAMERAS.filter((c) => !Array.isArray(drive.cameras) || drive.cameras.includes(c.id)) : undefined });
  const dock = createDock({ api, onStrategy: () => openStrategy(), timed });
  const lights = createLights();
  const banner = createBanner(dir);
  const brief = createBriefing(config);
  // a race waits on the grid for the player: his two cars, their plans, and the start
  const gridCard = createGridCard(dir, config, { onStrategy: (id) => openStrategy(id), onStart: () => { if (api.start) api.start(); }, lapTime: (s) => lapTime(s) });
  const openPitWallFor = (id) => {
    setPitWall(true);
    if (layout === 'port') {
      const idx = players.indexOf(id);
      if (idx >= 0) setTab('car' + (idx + 1));
    }
  };
  const panels = players.map((id, i) => createPanel(dir, config, id, i, { api, onStrategy: () => openStrategy(id), onFocus: () => setFocus(id), onOpenPitWall: openPitWallFor, timed, drive: !!drive, drivePlayer: !!(drive && id === drive.playerId) }));

  const top = el('div', 'rc-top'); top.append(header.el, wxChip.el);
  const side = el('div', 'rc-side'); side.dataset.tab = 'map';
  const mapWrap = el('div', 'rc-mapwrap'); mapWrap.append(map.el);
  // One control folds both driver panels to their lines at the bottom edge and back. It shows on the desk frame whenever
  // that frame runs below full density; the choice lasts for the session.
  const foldBtn = el('button', 'rc-foldall'); foldBtn.type = 'button';
  foldBtn.innerHTML = `${ICON.panels}<span>Panels</span>`;
  const wxRow = el('div', 'rc-wxrow'); wxRow.append(weather.el, foldBtn);
  side.append(mapWrap, cams.el, wxRow);
  const sheet = el('div', 'rc-sheet');
  sheet.append(tower.el, ...panels.map((p) => p.el), dock.el, side);
  const tabs = el('div', 'rc-tabs rc-pe'); tabs.setAttribute('role', 'tablist');
  tabs.innerHTML = `<button type="button" role="tab" data-t="timing"><b>Timing</b><span></span></button>` +
    players.map((id, i) => `<button type="button" role="tab" data-t="car${i + 1}" style="--team:${dir.team(teamOf(id)).color}"><b>${esc(dir.driver(id).code)}</b><span></span></button>`).join('') +
    `<button type="button" role="tab" data-t="map"><b>Map</b><span></span></button>`;
  const tabBtns = Array.from(tabs.children);
  const toastEl = el('div', 'rc-toast'); toastEl.hidden = true; toastEl.setAttribute('role', 'status');
  const modalEl = el('div', 'rc-modal'); modalEl.hidden = true; modalEl.tabIndex = -1;
  const stageFx = el('div', 'rc-stagefx');      // things that sit on the picture: lights, banners, forecast line
  stageFx.append(banner.el, brief.el, lights.el, gridCard.el, toastEl);
  root.append(top, time.el, stageFx, tabs, sheet, modalEl);
  container.appendChild(root);

  function teamOf(id) { const e = (config.entries || []).find((x) => x.driverId === id); return (e && e.teamId) || config.playerTeamId; }

  // ---------------------------------------------------------------- layout
  // Three arrangements, picked from the room the HUD really has (the container, not the device):
  //   port  the picture on top and tabs below: narrow and upright
  //   desk  tower on the left, controls on the right, both car panels open along the bottom
  //   land  the same frame with each car panel folded to a line; one opens at a time: short or crowded screens
  // Inside desk the fit goes from full (map, forecast) to mid (one line of weather) to tight (panels cut to what the
  // moment needs) until the right column and the panel under it fit and the picture keeps a clear rectangle.
  const coarse = typeof matchMedia === 'function' ? matchMedia('(pointer: coarse)') : null;
  const rowsN = Math.max(1, (config.entries || []).length || 22);
  const clampN = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const px = (k, v) => root.style.setProperty(k, Math.round(v) + 'px');
  const bodyOf = (p) => p.el.querySelector('.rc-pn-body');
  // a panel's height when nothing limits it
  const natural = (p) => { const b = bodyOf(p); return p.el.offsetHeight + (b ? Math.max(0, b.scrollHeight - b.clientHeight) : 0); };
  let moreKey = '', measuring = false, fitted = false, refits = 0, solo = false, soloPick = null, fitSideB = 0, sideFits = 0;
  let userFold = false, canFold = false;
  function setDensity(level, roomy) {
    for (const p of panels) {
      const e = p.el; const base = level === 'tight' ? 'is-tight' : (!timed && !(level === 'full' && roomy)) ? 'is-compact' : '';
      e.dataset.base = base;
      const more = e.dataset.more === '1' && base !== '';
      if (!more) delete e.dataset.more;
      e.classList.toggle('is-tight', base === 'is-tight' && !more);
      e.classList.toggle('is-compact', !timed && base !== '' && !more);
      const f = e.querySelector('.rc-pn-fold'); if (f) f.setAttribute('aria-expanded', base !== '' && !more ? 'false' : 'true');
    }
  }
  function setLayout(next, keep) {
    if (next === layout) return;
    layout = next; root.dataset.layout = next; container.dataset.layout = next;
    for (const p of panels) {
      // the folded layout starts with the panels folded so the picture stays visible (keep: the one panel that stays open)
      const fold = next === 'land' && p !== keep;
      if (fold) p.closePick();
      p.el.classList.toggle('is-folded', fold);
      if (next !== 'desk') { p.el.classList.remove('is-compact', 'is-tight'); delete p.el.dataset.more; p.el.dataset.base = ''; const f = p.el.querySelector('.rc-pn-fold'); if (f) f.setAttribute('aria-expanded', fold ? 'false' : 'true'); }
    }
    // strategy and team orders sit with the car tabs on a phone, with the controls on the right otherwise
    if (next === 'port') sheet.insertBefore(dock.el, side); else side.insertBefore(dock.el, side.firstChild);
    setTab(tab);
  }
  // Sizes that follow the container: margins, column widths, the tower's row height.
  function tokens(w, h, touch, kind) {
    const land = kind === 'land';
    const m = land || w < 1000 ? 8 : 12;
    let tw = land ? (w < 620 ? 172 : 186) : clampN(Math.round(100 + w * 0.116), 214, 248);
    let sw = land ? (w < 620 ? 216 : 236) : clampN(Math.round(w * 0.2375), 236, 304);
    // Leave a 300px picture between the rails. On short phones the speed strip
    // can wrap; on upright race tablets just trim the unused space in the dock.
    const rails = w - 4 * m - 300;
    if (!drive && land) {
      tw = clampN(rails - 168, 168, tw);
      sw = clampN(rails - tw, 168, sw);
    } else if (!drive && !timed && h >= w) sw = clampN(rails - tw, 224, sw);
    const pw = clampN(Math.floor((w - tw - 4 * m - Math.round(Math.max(0, w - 760) * 0.2)) / 2), 240, 360);
    const headH = land ? 44 : 62, barH = land || touch ? 40 : 24;
    const zone = config.type === 'quali' || config.type === 'sprintQuali' ? 13 : 0;       // the drop zone strip
    let rh = Math.floor((h - 2 * m - headH - barH - zone) / rowsN);
    const fits = rh >= (rowsN > 22 ? 17 : 18);          // a 24 car session may go one pixel lower so qualifying still shows every car at 869x554
    rh = fits ? Math.min(rh, 25) : (touch || land ? 28 : 23);              // every car in view when the rows stay readable, else the list scrolls
    px('--m', m); px('--tw', tw); px('--sw', sw); px('--pw', pw); px('--rh', rh);
    px('--timew', land ? sw : Math.max(sw, touch ? 316 : 264));
    px('--lamp', land ? clampN(Math.floor((w - tw - sw - 4 * m - 76) / 5), 12, 24) : clampN(Math.floor((w - tw - sw - 4 * m - 138) / 5), 20, 34));          // the start lights stay inside the clear middle
    root.dataset.rows = rh < 22 ? 'small' : 'std';
    const timew = land ? sw : Math.max(sw, touch ? 316 : 264);
    toggle(root, 'bn-low', !land && w - tw - timew - 4 * m < 280);          // no room beside the time bar: banners go under it
    return { m, tw, sw, pw, rh, fits, towerB: m + headH + barH + rowsN * rh + zone };
  }
  // what a panel needs when nothing limits it, with room for a hint and the radio line that are not up yet
  function grown(p) {
    // measured without the tyre picker, so an open picker never changes the frame
    const pk = p.el.classList.contains('is-picking'), pn = pk ? p.el.querySelector('.rc-boxpick') : null;
    if (pk) { p.el.classList.remove('is-picking'); if (pn) pn.hidden = true; }
    let n = natural(p);
    if (p.el.dataset.more !== '1') {
      // the same answer whatever is on show at this moment: one hint (a tall one where it carries a Box button) and the radio line
      const hs = p.el.querySelector('.rc-pn-hints'), rd = p.el.querySelector('.rc-pn-radio');
      const hintH = root.dataset.touch === '1' ? 43 : 25;
      if (hs && !timed) n += hintH - (hs.offsetHeight ? hs.offsetHeight + 4 : 0);
      // the radio line stands 31 px on the desk frame (26 in a compact panel) plus the gap above it; a message on two lines counts in full
      const radioH = layout === 'desk' && !p.el.classList.contains('is-compact') ? 35 : 26;
      if (rd && prefs.radio) n += rd.offsetHeight ? Math.max(0, radioH - rd.offsetHeight - 4) : radioH;
    }
    if (pk) { p.el.classList.add('is-picking'); if (pn) pn.hidden = false; }
    return n;
  }
  // Both panels stand the same height on the desk frame, whatever each one shows (garage, flying lap, tyre picker).
  function level() {
    if (layout !== 'desk' || panels.length < 2) { root.style.removeProperty('--pn-h'); return; }
    root.style.setProperty('--pn-h', '0px');
    let hmax = 0; for (const p of panels) if (p.el.dataset.more !== '1') hmax = Math.max(hmax, p.el.offsetHeight);
    px('--pn-h', hmax);
  }
  const spills = (p) => { const b = bodyOf(p); return !!b && b.scrollHeight - b.clientHeight > 2; };
  let autoFit = null;
  function fitDesk(w, h, touch) {
    root.classList.remove('q-one');
    const t = tokens(w, h, touch, 'desk');
    const roomy = w >= 1600 && h >= 860;
    const rootTop = root.getBoundingClientRect().top;
    const user = panels.some((p) => p.el.dataset.more === '1');
    let levels = ['full', 'mid', 'tight'];
    if (user && autoFit) levels = levels.slice(levels.indexOf(autoFit));     // a panel the player opened only ever takes room from the right column
    const under = panels.length > 1 ? panels[panels.length - 1] : null;      // the panel that sits under the right column
    // An upright screen (a tablet held tall) has room under the tower: the panels share the full width there.
    const below = t.fits ? h - t.towerB - t.m - 10 : 0;
    let wide = false;
    if (w < 1000 && below >= 240) {
      root.dataset.fit = 'full'; setDensity('full', roomy); root.classList.add('pn-wide'); px('--pn-max', below);
      wide = panels.every((p) => grown(p) <= below);
    }
    root.classList.toggle('pn-wide', wide); root.dataset.wide = wide ? '1' : '0';
    if (!wide) root.style.removeProperty('--pn-max');
    const want = { width: 260, height: Math.min((timed ? 0.5 : 0.45) * h, 300) };   // a timed session gives the picture more: its short panel loses little in the garage
    // one level: 0 when it does not fit, 1 when it fits without the map, 2 with it
    const apply = (level) => {
      root.dataset.fit = level; setDensity(level, roomy);
      root.classList.add('no-fitmap'); root.style.setProperty('--maph', '0px');
      const sideB = side.getBoundingClientRect().bottom - rootTop;           // the right column without the map
      // room for the taller of the two, so they can stand the same height
      const need = under ? Math.max(...panels.filter((p) => p === under || p.el.dataset.more !== '1').map(grown)) : 0;
      const pgap = level === 'tight' ? 6 : 10; px('--pgap', pgap);         // the last level closes the gap under the column a little
      const room = h - sideB - t.m - (under ? pgap + need : 0);
      if (room < 0) return 0;                                                 // not even the last level: the caller opens that panel on its own
      const mapH = room - 6 >= 84 ? Math.min(room - 6 - (room > 190 ? 40 : 0), 190) : 0;
      if (level === 'full' && mapH < 110 && !user) return 0;
      px('--maph', mapH); root.classList.toggle('no-fitmap', mapH === 0);
      px('--side-b', sideB + (mapH ? mapH + 6 : 0));
      return user || clearRect(want) ? (mapH ? 2 : 1) : 0;
    };
    let held = null;
    for (const level of levels) {
      const r = apply(level);
      if (!r) continue;
      if (user) return true;
      // a timed session would rather keep the map: its panel loses little one level down
      if (timed && r === 1 && level === 'mid' && !held) { held = level; continue; }
      if (held && r === 1) break;
      autoFit = level; return true;
    }
    if (held) { apply(held); autoFit = held; return true; }
    // A practice panel's line about where the car started may run to two rows. When the panels do not fit like that, the line keeps to one.
    if (timed && root.querySelector('.rc-q-start:not([hidden])')) {
      root.classList.add('q-one');
      if (apply('tight')) { if (!user) autoFit = 'tight'; return true; }
      root.classList.remove('q-one');
    }
    return false;
  }
  function fitLand(w, h, touch) {
    const t = tokens(w, h, touch, 'land');
    root.dataset.fit = 'fold'; setDensity('full', true); root.classList.remove('pn-wide');
    // the map takes what the right column has left
    root.classList.add('no-fitmap'); root.style.setProperty('--maph', '0px');
    const sideB = side.getBoundingClientRect().bottom - root.getBoundingClientRect().top;
    const room = h - sideB - t.m - 4;
    const mapH = room >= 64 ? Math.min(room, 190) : 0;
    px('--maph', mapH); root.classList.toggle('no-fitmap', mapH === 0);
    // too narrow for a panel between the tower and the controls: the folded lines stack and an open panel takes the tower's place
    toggle(root, 'is-narrow', w - t.tw - t.sw - 4 * t.m < 300);
    // a short screen: the open panel leaves the gap boxes out (the tower beside it has them) so Box stays in view
    toggle(root, 'no-gaps', root.classList.contains('is-narrow') ? h < 350 : h < 460);
  }
  function measure() {
    if (measuring) return; measuring = true;
    try {
      const w = container.clientWidth || window.innerWidth, h = container.clientHeight || window.innerHeight;
      const touch = !!(coarse && coarse.matches);
      root.dataset.touch = touch ? '1' : '0';
      px('--H', h); px('--W', w); root.style.setProperty('--pn-h', '0px');
      root.classList.remove('q-one');
      if (drive && !pitWall) {
        const isPort = h >= w && w < 740;
        if (isPort) {
          for (const k of ['--m', '--tw', '--sw', '--pw', '--rh', '--timew', '--lamp', '--maph', '--side-b', '--pgap']) root.style.removeProperty(k);
          root.classList.remove('no-fitmap', 'is-narrow', 'bn-low', 'pn-wide', 'no-gaps', 'is-foldall');
          root.dataset.fit = ''; root.dataset.rows = 'small';
          px('--rh', 21);
          setLayout('port');
          root.classList.toggle('is-slim', w < 350);
          root.classList.toggle('is-low', h < 750);
          tower.setWindow(drive.playerId, 2);
        } else {
          solo = false; soloPick = null; canFold = false;
          root.classList.remove('is-narrow', 'no-gaps', 'is-foldall', 'no-fitmap', 'pn-wide', 'is-slim', 'is-low');
          setLayout('desk');
          tokens(w, h, touch, 'desk');
          root.dataset.fit = 'full';
          px('--tw', 224); px('--sw', 204); px('--rh', 22); px('--maph', 108);
          root.dataset.rows = 'std';
          tower.setWindow(drive.playerId, 3);
        }
        canFold = false;
        root.classList.remove('is-foldall');
        fitSideB = 0;
        root.classList.toggle('is-short', layout === 'desk' && h < 640);
        moreKey = panels.map((p) => p.el.dataset.more || '').join();
        map.resize();
      } else if (h >= w && w < 740) {
        for (const k of ['--m', '--tw', '--sw', '--pw', '--rh', '--timew', '--lamp', '--maph', '--side-b', '--pgap']) root.style.removeProperty(k);
        root.classList.remove('no-fitmap', 'is-narrow', 'bn-low', 'pn-wide', 'no-gaps'); root.dataset.fit = ''; root.dataset.rows = 'std';
        setLayout('port');
        if (drive) tower.setWindow(null, 3);
        root.classList.toggle('is-slim', w < 350);
        root.classList.toggle('is-low', h < 750);
        canFold = false;
      } else if (h < 520) { solo = false; soloPick = null; canFold = false; setLayout('land'); if (drive) tower.setWindow(null, 3); fitLand(w, h, touch); }
      else if ((solo || (userFold && canFold)) && layout === 'land' && panels.some((p) => !p.el.classList.contains('is-folded'))) { if (drive) tower.setWindow(null, 3); fitLand(w, h, touch); }
      else {
        solo = false; soloPick = null;
        root.classList.remove('is-narrow', 'no-gaps', 'is-foldall');
        setLayout('desk');
        if (drive) tower.setWindow(null, 3);
        // a tyre picker that does not fit its panel in place: that panel opens on its own until the call is made
        const fits = fitDesk(w, h, touch);
        const picker = fits ? panels.find((p) => p.el.classList.contains('is-picking') && spills(p)) : null;
        canFold = fits && root.dataset.fit !== 'full';
        if (userFold && canFold) { root.classList.add('is-foldall'); setLayout('land'); fitLand(w, h, touch); }     // the player folded the panels away
        else if (picker) { setLayout('land', picker); fitLand(w, h, touch); solo = true; soloPick = picker; }
        else if (!fits) {
          // No room for both panels, or for the one the player opened in full: the panels fold to a line each and
          // that one opens on its own. Folding it again brings both panels back.
          const opened = panels.find((p) => p.el.dataset.more === '1');
          setLayout('land'); fitLand(w, h, touch);
          if (opened) { solo = true; opened.el.classList.remove('is-folded'); const f = opened.el.querySelector('.rc-pn-fold'); if (f) f.setAttribute('aria-expanded', 'true'); }
        }
      }
      if (!(drive && !pitWall)) {
        if (layout !== 'port') root.classList.remove('is-slim', 'is-low');
        const folded = userFold && canFold;
        root.classList.toggle('is-foldall', folded);                           // the control itself shows by the frame's density (css)
        foldBtn.setAttribute('aria-pressed', folded ? 'true' : 'false');
        foldBtn.title = folded ? 'Show the driver panels (H)' : 'Hide the driver panels (H)'; foldBtn.setAttribute('aria-label', folded ? 'Show the driver panels' : 'Hide the driver panels');
        level();
        fitSideB = layout === 'port' ? 0 : Math.round(side.getBoundingClientRect().bottom);
        root.classList.toggle('is-short', layout === 'desk' && h < 640);      // dialogs lose their generous spacing
        moreKey = panels.map((p) => p.el.dataset.more || '').join();
        map.resize();
      }
    } finally { measuring = false; }
    if (last) refresh();
  }
  function setPitWall(next) {
    if (!drive) return false;
    const v = !!next;
    if (v === pitWall) return pitWall;
    pitWall = v;
    const mode = pitWall ? 'pitwall' : 'drive';
    root.dataset.driveHud = mode;
    container.dataset.driveHud = mode;
    time.setPitWall(pitWall);
    for (const p of panels) {
      if (p.setChipVisible) p.setChipVisible(!pitWall);
      if (!pitWall) p.closePick();
    }
    refits = 0; sideFits = 0; fitted = false;
    measure();
    if (drive.onHudMode) drive.onHudMode(pitWall);
    requestAnimationFrame(() => { if (!disposed) { map.resize(); if (drive.onHudMode) drive.onHudMode(pitWall); } });
    return pitWall;
  }
  // The one rectangle of the picture that no HUD block covers, in CSS px relative to the stage (.rc-stage), or null.
  // The view frames the garage, pit stop and chase shots inside it.
  function clearRect(need) {
    const st = container.querySelector('.rc-stage') || container; const s = st.getBoundingClientRect();
    if (s.width < 4 || s.height < 4) return null;
    const obs = [];
    const add = (e) => {
      if (!e || !e.getClientRects().length) return; const r = e.getBoundingClientRect(); const pad = 6;
      const l = Math.max(s.left, r.left - pad), tp = Math.max(s.top, r.top - pad), rt = Math.min(s.right, r.right + pad), b = Math.min(s.bottom, r.bottom + pad);
      if (rt - l > 1 && b - tp > 1) obs.push([l - s.left, tp - s.top, rt - s.left, b - s.top]);
    };
    add(header.el); add(wxChip.el); for (const c of time.el.children) add(c);
    if (layout === 'port') add(tabs);
    else { add(tower.el); for (const c of side.children) add(c); for (const p of panels) add(p.el); }
    const xs = [0, s.width]; for (const o of obs) xs.push(o[0], o[2]);
    xs.sort((a, b) => a - b);
    let best = null, bestScore = 0;
    const tryRect = (x1, x2, y1, y2) => {
      const cw = x2 - x1, ch = y2 - y1; if (cw < 40 || ch < 40) return;
      if (need && (cw < need.width || ch < need.height)) return;
      const score = Math.min(cw, 2.4 * ch) * Math.min(ch, 1.1 * cw);         // a car picture is wider than tall: long slivers score low
      if (score > bestScore) { bestScore = score; best = { x: Math.round(x1), y: Math.round(y1), width: Math.round(cw), height: Math.round(ch) }; }
    };
    for (let i = 0; i < xs.length; i++) for (let j = i + 1; j < xs.length; j++) {
      const x1 = xs[i], x2 = xs[j]; if (x2 - x1 < 40) continue;
      const hit = obs.filter((o) => o[0] < x2 - 0.5 && o[2] > x1 + 0.5).sort((a, b) => a[1] - b[1]);
      let y = 0;
      for (const o of hit) { if (o[1] > y) tryRect(x1, x2, y, o[1]); y = Math.max(y, o[3]); }
      if (y < s.height) tryRect(x1, x2, y, s.height);
    }
    return best;
  }
  function setTab(t) {
    tab = t; root.dataset.tab = t;
    for (const b of tabBtns) { const onb = b.dataset.t === t; b.classList.toggle('on', onb); b.setAttribute('aria-selected', onb ? 'true' : 'false'); }
    if (layout === 'port') { sheet.scrollTop = 0; requestAnimationFrame(() => { if (!disposed) { map.resize(); if (last) refresh(); } }); }
  }
  const offTabs = on(tabs, 'click', 'button', (b) => {
    setTab(b.dataset.t);
    const i = b.dataset.t === 'car1' ? 0 : b.dataset.t === 'car2' ? 1 : -1;
    if (i >= 0 && players[i]) setFocus(players[i]);
  });
  const visible = (name) => (drive && !pitWall) || layout !== 'port' || name.split(' ').includes(tab);

  // ---------------------------------------------------------------- modals
  let toastTimer = 0;
  // On a wide screen the toast sits at the foot of the part of the picture no HUD block covers, so a driver panel
  // never hides it (at 869x554 the panels reach up to the middle of the screen).
  function placeToast() {
    const c = layout === 'port' ? null : clearRect();
    if (c && c.height >= 40) { toastEl.style.left = Math.round(c.x + c.width / 2) + 'px'; toastEl.style.top = Math.round(c.y + c.height - 42) + 'px'; toastEl.style.bottom = 'auto'; }
    else { toastEl.style.left = ''; toastEl.style.top = ''; toastEl.style.bottom = ''; }
  }
  function toast(text) { setText(toastEl, text); placeToast(); toastEl.hidden = false; toastEl.classList.remove('pop'); void toastEl.offsetWidth; toastEl.classList.add('pop'); clearTimeout(toastTimer); toastTimer = setTimeout(() => { toastEl.hidden = true; }, 2600); }
  function openModal(kind, node, { pause = true, dispose: disp } = {}) {
    closeModal(false);
    const wasPaused = isPaused();
    if (pause && !wasPaused && api.pause) api.pause();
    modal = { kind, el: node, dispose: disp, wasPaused, pause };
    modalEl.dataset.kind = kind; modalEl.innerHTML = ''; modalEl.appendChild(node); modalEl.hidden = false; root.classList.add('has-modal');
    // focus moves into the dialog itself, so the first Tab lands on its first button and nothing shows a ring before that
    try { modalEl.focus({ preventScroll: true }); } catch (e) { /* older engines */ }
  }
  function closeModal(resume = true) {
    if (!modal) return;
    const m = modal; modal = null;
    if (m.dispose) m.dispose();
    modalEl.hidden = true; modalEl.innerHTML = ''; root.classList.remove('has-modal');
    if (resume && m.pause && !m.wasPaused && api.resume) api.resume();
  }
  function openMenu() {
    if (modal && modal.kind === 'menu') { closeModal(true); return; }
    if (modal && (modal.kind === 'results')) return;
    const wasPaused = modal ? modal.wasPaused : isPaused();
    const pm = createPauseMenu({ api, config, prefs, sessionName, drive, onPref: applyPref,
      onClose: (resume) => { if (modal) modal.wasPaused = resume ? false : true; const m = modal; closeModal(false); if (resume && m && api.resume) api.resume(); } });
    openModal('menu', pm.el, { dispose: pm.dispose });
    if (modal) modal.wasPaused = wasPaused;
  }
  function applyPref(key, v) {
    prefs[key] = v;
    if (key === 'gapMode') tower.setMode(v);
    if (key === 'map') root.classList.toggle('no-map', !v);
    if (key === 'radio') root.classList.toggle('no-radio', !v);
    due.tower = 0;
  }
  function openStrategy(driverId) {
    if (timed || !last || last.phase === 'finished') return;
    if (modal) { if (modal.kind === 'strategy') return; if (modal.kind !== 'menu') return; }
    const ed = createStrategyEditor(dir, config, { api, getSnap: () => last, driverId: driverId || focusPlayer(), onClose: () => closeModal(true), toast, manager: !drive });
    openModal('strategy', ed.el, { dispose: ed.dispose });
    if (modal) modal.requestClose = ed.requestClose;
  }
  const focusPlayer = () => (players.includes(focusId) ? focusId : (layout === 'port' && tab === 'car2' && players[1]) || players[0]);
  // what the weather did, not what the forecast said before the session
  function weatherNote(result) {
    const noun = timed ? 'session' : 'race'; const c = result && result.conditions;
    if (c === 'dry') return `Dry ${noun}`;
    if (c === 'wet') return `Wet ${noun}`;
    if (c === 'mixed') return 'Mixed conditions, wet and dry running';
    const w = (last && last.weather) || null; if (!w) return '';
    return (w.rain || 0) > 0.03 || (w.wetness || 0) > 0.1 ? `${rainWord(w.rain || 0)} at the flag` : '';
  }
  function showResults() {
    if (resultsShown) return; let result = null;
    try { result = api.result ? api.result() : null; } catch (e) { result = null; }
    if (!result || !result.classification) return;
    resultsShown = true;
    const node = createResults(dir, config, result, { weatherNote: weatherNote(result), prepBefore: prep0, onContinue: () => { if (left) return; left = true; if (api.finish) api.finish(); else if (api.quit) api.quit(); } });
    openModal('results', node, { pause: false });
  }
  function showSegment(snap) {
    const key = (snap.session.index != null ? snap.session.index : snap.session.segment) + '';
    if (segShownFor === key) return; segShownFor = key;
    const node = createSegmentCard(dir, config, snap, { onNext: () => { closeModal(false); api.command({ type: 'nextSegment' }); } });
    openModal('segment', node, { pause: false });
  }
  time.onMenu = openMenu;
  // closing the strategy editor goes through the editor: it asks first when a plan has unsent changes
  const closeStrategy = () => { if (modal && modal.requestClose) modal.requestClose(); else closeModal(true); };
  modalEl.addEventListener('pointerdown', (e) => { if (e.target === modalEl && modal) { if (modal.kind === 'strategy') closeStrategy(); else if (modal.kind === 'menu') closeModal(true); } });

  // ---------------------------------------------------------------- keyboard
  const onKey = (e) => {
    if (disposed || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    const tg = e.target; if (tg && (tg.tagName === 'INPUT' || tg.tagName === 'TEXTAREA' || tg.tagName === 'SELECT')) return;
    if (!container.isConnected) return;
    if (e.key === 'Escape' || (drive && (e.key === 'p' || e.key === 'P') && !modal)) { if (modal && modal.kind === 'strategy') closeStrategy(); else if (!modal || modal.kind === 'menu') openMenu(); e.preventDefault(); return; }
    if (modal) {
      // Enter confirms the results and the card between qualifying segments while no button has the focus
      if (e.key === 'Enter' && tg === modalEl && (modal.kind === 'results' || modal.kind === 'segment')) { const b = modalEl.querySelector('.rc-btn.primary:not([disabled])'); if (b) { b.click(); e.preventDefault(); } }
      return;
    }
    if (drive) {
      if (e.key === 'Tab') { setPitWall(!pitWall); e.preventDefault(); return; }
      return; // Keep Space (overtake boost), 1-5 (pit tyre compounds), and H free for driving inputs
    }
    if (e.key === ' ' || e.code === 'Space') { if (tg && tg.tagName === 'BUTTON') return; if (isPaused()) api.resume(); else api.pause(); e.preventDefault(); return; }
    if ((e.key === 'h' || e.key === 'H') && canFold) { toggleFold(); e.preventDefault(); return; }
    const i = '12345'.indexOf(e.key);
    if (i >= 0 && e.key.length === 1) { api.setSpeed(SPEEDS[i]); e.preventDefault(); }
  };
  window.addEventListener('keydown', onKey);
  function toggleFold() { if (!canFold) return; userFold = !userFold; refits = 0; sideFits = 0; measure(); }
  foldBtn.addEventListener('click', toggleFold);
  const onResize = () => { if (!disposed) { refits = 0; sideFits = 0; measure(); } };
  window.addEventListener('resize', onResize);
  // Panels fold and open their tyre picker on their own. On a phone in landscape only one panel is open at a time
  // (the other one steps aside), and on a phone in portrait an opening picker scrolls back to the top of the tab.
  let mo = null; const pstate = panels.map((p) => ({ folded: p.el.classList.contains('is-folded'), picking: false }));
  function syncPanels() {
    let open = false;
    panels.forEach((p, i) => {
      const folded = p.el.classList.contains('is-folded'), picking = p.el.classList.contains('is-picking'), st = pstate[i];
      if (layout === 'land' && st.folded && !folded) panels.forEach((o, j) => { if (j !== i && !o.el.classList.contains('is-folded')) { o.closePick(); o.el.classList.add('is-folded'); pstate[j].folded = true; } });
      if (layout === 'port' && picking && !st.picking) sheet.scrollTop = 0;
      st.folded = folded; st.picking = picking;
    });
    for (const p of panels) if (!p.el.classList.contains('is-folded')) open = true;
    toggle(root, 'has-open', open);
    if (measuring || (drive && !pitWall)) return;
    if (layout === 'desk' && panels.map((p) => p.el.dataset.more || '').join() !== moreKey) measure();
    else if (solo && layout === 'land' && (!open || (soloPick && !soloPick.el.classList.contains('is-picking')))) { solo = false; soloPick = null; measure(); }
    else if (layout === 'desk') { level(); if (panels.some((p) => p.el.classList.contains('is-picking') && spills(p))) measure(); }
  }
  if (typeof MutationObserver !== 'undefined') { mo = new MutationObserver(syncPanels); for (const p of panels) mo.observe(p.el, { attributes: true, attributeFilter: ['class', 'data-more'] }); }
  let ro = null;
  if (typeof ResizeObserver !== 'undefined') { ro = new ResizeObserver(onResize); ro.observe(container); }
  if (coarse && coarse.addEventListener) coarse.addEventListener('change', onResize);

  // ---------------------------------------------------------------- update
  const byPos = [];
  function context(snap) {
    byPos.length = 0;
    for (const c of snap.cars) if (c.pos > 0) byPos[c.pos] = c;
    let cut = null;
    const ses = snap.session;
    if (timed && ses && ses.advance > 0) {
      const a = byPos[ses.advance], b = byPos[ses.advance + 1];
      const bt = (c) => (c ? (c.q && c.q.best != null ? c.q.best : c.bestLap) : null);
      cut = { inTime: bt(a) || null, outTime: bt(b) || null };
    }
    return cut;
  }
  function updatePanels(snap) {
    const cut = context(snap);
    for (let i = 0; i < panels.length; i++) {
      const p = panels[i]; const car = snap.cars.find((c) => c.driverId === p.driverId);
      if (!car) continue;
      // tab label
      const b = tabBtns[i + 1];
      if (b) setHTML(b.lastChild, car.out ? 'Out' : `P${car.pos} ${car.tyre ? tyreHTML(car.tyre.compound, 'sm') : ''}`);
      if (b) toggle(b, 'is-alert', !!(car.advice && (car.advice.cross || car.advice.undercut)) || !!car.box);
      if (!visible(p.el.dataset.tab)) continue;
      let ahead = null, behind = null;
      if (!car.out) { ahead = byPos[car.pos - 1] || null; behind = byPos[car.pos + 1] || null; if (behind && behind.out) behind = null; }
      let radio = null;
      if (prefs.radio && snap.radio) for (const r of snap.radio) if (r.driverId === p.driverId) { radio = r; break; }
      p.update(car, snap, { ahead, behind, radio, cut });
    }
  }

  // The second argument is for tests only: a clock in milliseconds to use instead of the wall clock.
  let virtual = null;
  function update(snap, clock) {
    if (disposed || !snap) return;
    last = snap;
    if (config.type === 'practice') for (const c of snap.cars) if (c.isPlayer !== false && players.includes(c.driverId) && !prep0[c.driverId] && c.q && c.q.prep) prep0[c.driverId] = { ...c.q.prep };
    pauseHint = null;
    if (typeof clock === 'number') virtual = clock;
    const now = virtual != null ? virtual : performance.now();
    if (!layout) measure();
    const fl = flagOf(snap);
    if (root._flag !== fl) { root._flag = fl; root.dataset.flag = fl; }
    if (root._phase !== snap.phase) { root._phase = snap.phase; root.dataset.phase = snap.phase; }
    toggle(root, 'is-paused', !!snap.paused);
    if (snap.focus && snap.focus !== focusId) setFocus(snap.focus, false);
    else if (!focusId && players[0]) setFocus(players[0], false);

    header.update(snap, timed);
    time.update(snap);
    // on the grid there is nothing to pause yet: the clock starts with "Start race" (the speed can be chosen already)
    if (!!snap.waiting !== wasWaiting) { wasWaiting = !!snap.waiting; root.classList.toggle('is-waiting', wasWaiting); }
    if (wasWaiting && pauseBtn && !pauseBtn.disabled) pauseBtn.disabled = true;
    cams.update(snap);
    gridCard.update(snap);
    lights.update(snap.waiting ? HELD : snap, now);          // the lights come up when the player starts the race
    banner.update(snap, now);
    if (now >= due.tower) { due.tower = now + 200; if (visible('timing')) tower.update(snap, now, timed); }
    if (now >= due.panels) {
      due.panels = now + 100; updatePanels(snap); dock.update(snap);
      if (!fitted) { fitted = true; wxChip.update(snap); weather.update(snap); measure(); return; }                     // the panels have their real content now: fit again
    }
    if (now >= due.map) { due.map = now + 33; if (prefs.map && visible('map')) map.update(snap); }
    if (now >= due.slow) {
      due.slow = now + 500;
      wxChip.update(snap); brief.update(snap.waiting ? HELD : snap, lapTime(snap));          // while the race waits, the grid card carries the forecast
      if (visible('map')) weather.update(snap);
      const p1 = snap.ranking && snap.ranking[0] ? null : snap.cars.find((c) => c.pos === 1);
      const lead = snap.ranking && snap.ranking[0] ? snap.ranking[0] : (p1 ? p1.driverId : null);
      setText(tabBtns[0].lastChild, timed ? ((snap.session && snap.session.segment) || '') : (lead ? 'P1 ' + dir.driver(lead).code : ''));
      const w = snap.weather; setText(tabBtns[tabBtns.length - 1].lastChild, w ? ((w.rain || 0) > 0.03 ? rainWord(w.rain) : (w.wetness || 0) > 0.05 ? 'Damp' : 'Dry') : '');
      if (modal && modal.kind === 'strategy') { /* the editor repaints on edits only, so a drag is never interrupted */ }
      if (!(drive && !pitWall)) {
        // the right column changed height since the fit (the forecast came in, a line wrapped): fit again
        if (layout !== 'port' && sideFits < 8 && Math.abs(Math.round(side.getBoundingClientRect().bottom) - fitSideB) > 2) { sideFits++; measure(); return; }
        // the panel under the right column grew past its room (new content): fit again, a few times at most
        if (layout === 'desk' && refits < 4 && panels.length > 1) {
          const u = panels[panels.length - 1];
          const busy = (p) => p.el.dataset.more === '1' || p.el.classList.contains('is-picking');
          level();
          const tall = Math.max(...panels.map((p) => (busy(p) ? 0 : p.el.offsetHeight)));
          if (!busy(u) && (spills(u) || tall > u.el.offsetHeight + 2)) { refits++; measure(); return; }
        } else level();
      }
    }
    // session flow
    if (snap.phase === 'finished') {
      if (!finishedAt) finishedAt = now;
      if (!resultsShown && now - finishedAt > 2200) { if (modal && modal.kind !== 'results') closeModal(false); showResults(); }
    } else if (timed && snap.session && snap.session.between) {
      if (!modal || modal.kind === 'segment') showSegment(snap);
    } else if (modal && modal.kind === 'segment') closeModal(false);
  }
  function refresh() { due.tower = due.panels = due.map = due.slow = 0; if (last) update(last); }

  function dispose() {
    if (disposed) return; disposed = true;
    clearTimeout(toastTimer);
    window.removeEventListener('keydown', onKey); window.removeEventListener('resize', onResize); if (ro) ro.disconnect(); if (mo) mo.disconnect();
    if (coarse && coarse.removeEventListener) coarse.removeEventListener('change', onResize);
    closeModal(false); offTabs();
    for (const p of [header, tower, map, time, cams, dock, ...panels]) if (p.dispose) p.dispose();
    root.remove(); container.classList.remove('rc-host', 'is-drive'); delete container.dataset.layout; delete container.dataset.driveHud;
  }

  measure();
  return { update, dispose, refresh, el: root, stageFx, openStrategy, openMenu, showResults, setTab, setPitWall, clearRect, get pitWall() { return pitWall; }, get layout() { return layout; }, get modal() { return modal ? modal.kind : null; } };
}

export default { createRaceUI };
