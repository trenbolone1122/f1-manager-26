// Timing tower and session header, F1 TV style (fm_race_hud_builder).
// Rows are keyed by driver and moved with a transform so position changes slide. Everything is diffed.
import { el, setText, setHidden, setVar, toggle, setTyre, tyreHTML, fmtGap, fmtLap, secClass, fmtClock, ICON, SESSION_LABEL, esc, on } from './util.js';

const FLAG_TEXT = { green: 'Green flag', yellow: 'Yellow flag', sc: 'Safety car', vsc: 'Virtual safety car', red: 'Red flag', chequered: 'Chequered flag' };

export function flagOf(snap) {
  if (!snap) return 'green';
  if (snap.phase === 'finished') return 'chequered';
  if (snap.phase === 'sc') return 'sc';
  if (snap.phase === 'vsc') return 'vsc';
  if (snap.phase === 'red') return 'red';
  const f = snap.flag || 'green';
  return FLAG_TEXT[f] ? f : 'green';
}

export function createHeader(dir, config) {
  const root = el('div', 'rc-head rc-pe');
  root.innerHTML = `
    <div class="rc-head-main">
      <img class="rc-head-logo" alt="F1" src="${dir.f1Logo}">
      <div class="rc-head-count"><span class="rc-head-k"></span><b class="rc-head-n"></b><span class="rc-head-of"></span></div>
    </div>
    <div class="rc-head-flag" data-flag="green"><span class="rc-head-flagtext"></span></div>`;
  const k = root.querySelector('.rc-head-k'), n = root.querySelector('.rc-head-n'), of = root.querySelector('.rc-head-of');
  const flag = root.querySelector('.rc-head-flag'), flagText = root.querySelector('.rc-head-flagtext');
  const type = config.type;
  function update(snap, timed) {
    if (timed) {
      const ses = snap.session || {};
      setText(k, ses.segment || SESSION_LABEL[type] || '');
      setText(n, fmtClock(ses.clock));
      setText(of, '');
    } else if (snap.phase === 'grid' || snap.phase === 'formation') {
      setText(k, snap.phase === 'formation' ? 'Formation lap' : (type === 'sprint' ? 'Sprint' : 'Race')); setText(n, ''); setText(of, snap.totalLaps + ' laps');
    } else {
      setText(k, 'Lap'); setText(n, String(Math.max(1, Math.min(snap.lap || 1, snap.totalLaps || 1)))); setText(of, '/ ' + (snap.totalLaps || ''));
    }
    const f = flagOf(snap);
    if (flag._f !== f) { flag.dataset.flag = f; flag._f = f; }
    let txt = FLAG_TEXT[f];
    if (f === 'sc' && snap.sc && snap.sc.ending) txt = 'Safety car in this lap';
    if (f === 'vsc' && snap.sc && snap.sc.ending) txt = 'VSC ending';
    if (f === 'green' && (snap.phase === 'grid' || snap.phase === 'formation')) txt = snap.phase === 'grid' ? 'Starting grid' : 'Formation lap';
    if (f === 'chequered' && timed && snap.phase !== 'finished') txt = 'Segment over';
    setText(flagText, txt);
  }
  return { el: root, update };
}

export function createTower(dir, config, { onFocus, onMode }) {
  const root = el('div', 'rc-tower rc-pe');
  root.dataset.tab = 'timing';
  root.innerHTML = `
    <div class="rc-tw-bar">
      <button class="rc-tw-mode" type="button" aria-label="Switch between interval and gap to leader"><span data-m="interval">Interval</span><span data-m="gap">Gap</span></button>
      <span class="rc-tw-cols"><i class="c-last">Last lap</i><i class="c-tyre">Tyre</i><i class="c-pit">Pit</i></span>
    </div>
    <div class="rc-tw-scroll"><div class="rc-tw-rows"></div></div>`;
  const rowsEl = root.querySelector('.rc-tw-rows');
  const modeBtn = root.querySelector('.rc-tw-mode');
  const rows = new Map();
  let mode = 'interval', focusId = null, zoneEl = null, lastCount = -1;
  let windowId = null, windowRadius = 3;
  modeBtn.dataset.mode = mode;
  modeBtn.addEventListener('click', () => { setMode(mode === 'interval' ? 'gap' : 'interval'); if (onMode) onMode(mode); });
  const off = on(rowsEl, 'click', '.rc-row', (r) => { if (onFocus) onFocus(r.dataset.id); });
  // When the list is taller than its box it follows the player's cars; a touch or the wheel hands it to the player for a while.
  const scroller = root.querySelector('.rc-tw-scroll'); let handsOff = 0;
  const hold = () => { handsOff = Date.now() + 6000; };
  scroller.addEventListener('pointerdown', hold, { passive: true }); scroller.addEventListener('wheel', hold, { passive: true }); scroller.addEventListener('touchmove', hold, { passive: true });
  function follow(cars) {
    const ch = scroller.clientHeight, sh = scroller.scrollHeight;
    if (!ch || sh <= ch + 1 || Date.now() < handsOff) return;
    const rh = (rowsEl.offsetHeight - (rowsEl.classList.contains('has-zone') ? 13 : 0)) / Math.max(1, cars.length);
    let lo = Infinity, hi = -Infinity, f = -1;
    for (const c of cars) { if (c.isPlayer) { const i = (c.pos || 1) - 1; if (i < lo) lo = i; if (i > hi) hi = i; if (c.driverId === focusId) f = i; } }
    if (lo === Infinity) return;
    if ((hi - lo + 1) * rh > ch) { lo = hi = f >= 0 ? f : lo; }             // too far apart for one view: stay with the focused car
    const top = Math.max(0, (lo - 1) * rh), bottom = Math.min(sh, (hi + 2) * rh);
    let y = scroller.scrollTop;
    if (bottom - top > ch) y = lo * rh - Math.max(0, (ch - (hi - lo + 1) * rh) / 2);
    else if (top < y) y = top; else if (bottom > y + ch) y = bottom - ch;
    y = Math.max(0, Math.min(sh - ch, Math.round(y)));
    if (Math.abs(y - scroller.scrollTop) > 1) scroller.scrollTop = y;
  }

  function setMode(m) { mode = m === 'gap' ? 'gap' : 'interval'; modeBtn.dataset.mode = mode; for (const r of rows.values()) r.gapV = undefined; }

  function getRow(car) {
    let r = rows.get(car.driverId);
    if (r) return r;
    const d = dir.driver(car.driverId), t = dir.team(car.teamId);
    const e = el('button', 'rc-row' + (car.isPlayer ? ' is-player' : ''));
    e.type = 'button'; e.dataset.id = car.driverId; e.style.setProperty('--team', t.color);
    e.innerHTML = `<span class="c-pos"></span><span class="c-bar"></span><span class="c-code">${d.code}</span><span class="c-name">${esc(d.last)}</span>` +
      `<span class="c-chg"></span><span class="c-sec"><i></i><i></i><i></i></span><span class="c-gap"></span><span class="c-last"></span>` +
      `<span class="c-tyre">${tyreHTML(car.tyre ? car.tyre.compound : 'M')}<em></em></span><span class="c-pit"></span>`;
    e.setAttribute('aria-label', `${d.first} ${d.last}, ${t.short}. Focus camera`);
    // Snap row transforms immediately so position shuffles at 1x or 16x never overlap row text mid-flight.
    e.style.transition = 'background var(--t-ui)';
    rowsEl.appendChild(e);
    r = { el: e, pos: e.children[0], chg: e.querySelector('.c-chg'), sec: Array.from(e.querySelectorAll('.c-sec i')), gap: e.querySelector('.c-gap'), last: e.querySelector('.c-last'),
      tyre: e.querySelector('.rc-ty'), age: e.querySelector('.c-tyre em'), pit: e.querySelector('.c-pit'), y: -1, prevPos: null, chgUntil: 0 };
    rows.set(car.driverId, r);
    return r;
  }

  function setWindow(id, radius = 3) {
    const nextId = id || null;
    const nextRad = Math.max(1, radius | 0);
    if (nextId === windowId && nextRad === windowRadius) return;
    windowId = nextId;
    windowRadius = nextRad;
    lastCount = -1;
    toggle(root, 'is-mini', !!windowId);
    for (const r of rows.values()) r.y = -1;
  }

  function update(snap, now, timed) {
    const cars = snap.cars; const fast = snap.fastest && snap.fastest.driverId;
    const ses = snap.session || {};
    const advance = timed && ses.advance > 0 ? ses.advance : 0;
    // Build a unique 1..N ordering so no two cars can ever occupy the same slot.
    const ordered = cars.slice().sort((a, b) => (a.pos || 999) - (b.pos || 999));
    let lo = 1, hi = ordered.length;
    if (windowId && ordered.length > 0) {
      let pPos = 1;
      for (let i = 0; i < ordered.length; i++) {
        if (ordered[i].driverId === windowId) { pPos = i + 1; break; }
      }
      const winSize = Math.min(ordered.length, windowRadius * 2 + 1);
      lo = Math.max(1, pPos - windowRadius);
      hi = Math.min(ordered.length, lo + winSize - 1);
      lo = Math.max(1, hi - winSize + 1);
    }
    const visCount = Math.max(0, hi - lo + 1);
    if (visCount !== lastCount) { rowsEl.style.setProperty('--rows', visCount); lastCount = visCount; }
    toggle(root, 'is-timed', timed);
    toggle(root, 'is-mini', !!windowId);
    const hasZone = advance >= lo && advance < hi;
    for (let i = 0; i < ordered.length; i++) {
      const c = ordered[i]; const r = getRow(c); const pos = i + 1;
      const inWin = pos >= lo && pos <= hi;
      setHidden(r.el, !inWin);
      if (inWin) {
        const slot = pos - lo;
        if (r.y !== slot) { r.el.style.setProperty('--i', slot); r.y = slot; }
      }
      setText(r.pos, String(pos));
      // position change against the grid, with a short flash when it changes
      if (!timed) {
        if (r.prevPos != null && r.prevPos !== pos) { r.chgUntil = now + 5000; r.chgDir = pos < r.prevPos ? 'up' : 'down'; }
        r.prevPos = pos;
        const flash = now < r.chgUntil;
        const delta = c.gridPos ? c.gridPos - pos : 0;
        const dirc = flash ? r.chgDir : delta > 0 ? 'up' : delta < 0 ? 'down' : '';
        const key = dirc + (flash ? '!' : '') + (flash ? '' : Math.abs(delta));
        if (r.chgK !== key) { r.chg.className = 'c-chg' + (dirc ? ' ' + dirc : '') + (flash ? ' flash' : ''); r.chg.innerHTML = dirc ? ICON[dirc] + (flash || !delta ? '' : `<b>${Math.abs(delta)}</b>`) : ''; r.chgK = key; }
      }
      if (!inWin) continue;
      // gap cell
      const elim = !!(c.q && c.q.eliminated);
      let g, cls = '';
      if (c.out) { g = 'OUT'; cls = 'out'; }
      else if (timed) {
        const best = c.q && c.q.best != null ? c.q.best : c.bestLap;
        if (elim) { g = best ? fmtLap(best) : 'No time'; cls = 'dim'; }
        else if (pos === 1 || mode === 'interval') g = best ? fmtLap(best) : (c.q && c.q.state !== 'garage' ? 'Out lap' : 'No time');
        else g = c.gap != null && c.gap !== '' ? fmtGap(c.gap, 3) : (best ? fmtLap(best) : 'No time');
        if (!best && !elim) cls = 'dim';
      } else if (c.inPit) { g = 'PIT'; cls = 'pit'; }
      else if (pos === 1) { g = mode === 'gap' ? 'Leader' : 'Interval'; cls = 'lead'; }
      else if (snap.phase === 'grid' || snap.phase === 'formation') { g = ''; }
      else { const v = mode === 'gap' ? c.gap : c.interval; g = fmtGap(v, 1); if (typeof v === 'number' && mode === 'interval' && v < 1 && snap.phase === 'racing') cls = 'close'; }
      if (r.gapV !== g) { r.gap.textContent = g; r.gapV = g; }
      if (r.gapC !== cls) { r.gap.className = 'c-gap' + (cls ? ' ' + cls : ''); r.gapC = cls; }
      // last lap (wide layout)
      const lastT = timed ? (c.lastLap ? fmtLap(c.lastLap) : '') : (c.lastLap ? fmtLap(c.lastLap) : '');
      setText(r.last, lastT);
      toggle(r.last, 'is-fast', !!(fast === c.driverId && snap.fastest && c.lastLap && Math.abs(c.lastLap - snap.fastest.time) < 0.0005));
      if (c.tyre) { setTyre(r.tyre, c.tyre.compound); setText(r.age, timed ? '' : String(c.tyre.age || 0)); }
      setText(r.pit, timed ? '' : (c.stops ? String(c.stops) : ''));
      if (timed && c.secState) for (let k = 0; k < 3; k++) { const st = c.sectors && c.sectors[k] != null ? secClass(c.secState[k]) : ''; if (r.sec[k]._s !== st) { r.sec[k].className = st; r.sec[k]._s = st; } }
      toggle(r.el, 'is-out', !!c.out || elim);
      toggle(r.el, 'is-fast', fast === c.driverId && !timed);
      toggle(r.el, 'is-pit', !!c.inPit && !timed && !c.out);
      toggle(r.el, 'is-garage', timed && !!c.q && c.q.state === 'garage' && !elim);
      toggle(r.el, 'is-focus', focusId === c.driverId);
      toggle(r.el, 'is-drop', advance > 0 && pos > advance && !elim);
      toggle(r.el, 'is-below', hasZone && pos > advance);
    }
    // elimination line
    if (hasZone) {
      if (!zoneEl) { zoneEl = el('div', 'rc-tw-zone', '<span>Drop zone</span>'); rowsEl.appendChild(zoneEl); }
      setVar(zoneEl, '--i', String(advance - lo + 1)); setHidden(zoneEl, false);
    } else if (zoneEl) setHidden(zoneEl, true);
    toggle(rowsEl, 'has-zone', hasZone);
    if (!windowId) follow(ordered);
  }
  function setFocus(id) { focusId = id; }
  return { el: root, update, setMode, setFocus, setWindow, get mode() { return mode; }, dispose() { off(); } };
}
