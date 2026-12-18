// Time controls, camera buttons, team orders dock and the pause menu (fm_race_hud_builder).
import { el, setText, setHidden, toggle, ICON, SPEEDS, CAMERAS, ORDERS, esc, on } from './util.js';

export function createTimeBar({ api, drive = false, onPitWall = null }) {
  const root = el('div', 'rc-time rc-pe');
  root.innerHTML = `
    ${drive ? '<button type="button" class="rc-pitwall" data-a="pitwall" aria-pressed="false" title="Toggle pit wall overlay (Tab)"><span class="tx">Pit wall</span><kbd>Tab</kbd></button>' : ''}
    <button type="button" class="rc-pause" aria-label="Pause"><span class="ic">${ICON.pause}</span><span class="tx">Pause</span></button>
    <div class="rc-speeds" role="group" aria-label="Time speed"${drive ? ' hidden' : ''}>${SPEEDS.map((x) => `<button type="button" data-x="${x}"${drive ? ' disabled tabindex="-1"' : ''}>${x}x</button>`).join('')}</div>
    <button type="button" class="rc-menu" aria-label="Menu">${ICON.menu}</button>`;
  const pitWallBtn = root.querySelector('.rc-pitwall');
  const pause = root.querySelector('.rc-pause'), ic = pause.querySelector('.ic'), tx = pause.querySelector('.tx');
  const speeds = Array.from(root.querySelectorAll('.rc-speeds button'));
  let paused = false, onMenu = null;
  if (pitWallBtn) pitWallBtn.addEventListener('click', () => onPitWall && onPitWall());
  pause.addEventListener('click', () => { if (paused) api.resume(); else api.pause(); paused = !paused; ic._p = null; });
  const off = on(root, 'click', '.rc-speeds button', (b) => { if (drive) return; api.setSpeed(+b.dataset.x); if (paused) api.resume(); });
  root.querySelector('.rc-menu').addEventListener('click', () => onMenu && onMenu());
  function setPitWall(on) {
    if (!pitWallBtn) return;
    const v = !!on;
    pitWallBtn.classList.toggle('on', v);
    pitWallBtn.setAttribute('aria-pressed', v ? 'true' : 'false');
    pitWallBtn.title = v ? 'Return to driving layout (Tab)' : 'Open pit wall overlay (Tab)';
  }
  function update(snap) {
    const p = !!snap.paused;
    if (p !== paused || ic._p == null) { paused = p; ic._p = p; ic.innerHTML = p ? ICON.play : ICON.pause; setText(tx, p ? 'Resume' : 'Pause'); pause.setAttribute('aria-label', p ? 'Resume' : 'Pause'); pause.classList.toggle('is-paused', p); }
    const sp = snap.speed || 1;
    for (const b of speeds) toggle(b, 'on', +b.dataset.x === sp);
    const end = snap.phase === 'finished';
    if (pause.disabled !== end) { pause.disabled = end; if (!drive) for (const b of speeds) b.disabled = end; }
  }
  return { el: root, update, setPitWall, set onMenu(f) { onMenu = f; }, get paused() { return paused; }, dispose() { off(); } };
}

export function createCameras({ api, initial = 'auto', list = CAMERAS }) {
  const root = el('div', 'rc-cams rc-pe');
  root.setAttribute('role', 'group'); root.setAttribute('aria-label', 'Camera');
  root.innerHTML = list.map((c) => `<button type="button" data-cam="${c.id}">${c.label}</button>`).join('');
  const btns = Array.from(root.children); let cur = initial, hold = 0;
  const paint = () => btns.forEach((b) => { const v = b.dataset.cam === cur; b.classList.toggle('on', v); b.setAttribute('aria-pressed', v ? 'true' : 'false'); });
  // the choice shows at once; a snapshot taken before the view switched must not flip it back for a moment
  const off = on(root, 'click', 'button', (b) => { cur = b.dataset.cam; hold = performance.now() + 1200; paint(); api.camera(cur); });
  paint();
  return { el: root, update(snap) { if (snap.camera && snap.camera !== cur) { if (performance.now() < hold) return; cur = snap.camera; paint(); } else if (snap.camera === cur) hold = 0; }, set(name) { cur = name; paint(); }, get current() { return cur; }, dispose() { off(); } };
}

export function createDock({ api, onStrategy, timed }) {
  const root = el('div', 'rc-dock rc-pe');
  root.dataset.tab = 'car1 car2';
  root.innerHTML = `
    <button type="button" class="rc-dock-strat" aria-label="Open the strategy editor" title="Strategy">${ICON.strategy}<span>Strategy</span></button>
    <div class="rc-dock-orders"><label>Team orders</label><div class="rc-seg" role="group">${ORDERS.map((o) => `<button type="button" data-o="${o.id}" title="${o.label}"><span class="l">${o.label}</span><span class="s">${o.short}</span></button>`).join('')}</div></div>`;
  const btns = Array.from(root.querySelectorAll('[data-o]'));
  root.querySelector('.rc-dock-strat').addEventListener('click', () => onStrategy && onStrategy());
  const off = on(root, 'click', '[data-o]', (b) => api.command({ type: 'order', kind: b.dataset.o }));
  if (timed) root.hidden = true;
  return { el: root, update(snap) { const o = snap.order || 'free'; for (const b of btns) toggle(b, 'on', b.dataset.o === o); const dis = snap.phase === 'finished'; if (root._d !== dis) { root._d = dis; root.querySelectorAll('button').forEach((b) => { b.disabled = dis; }); } }, dispose() { off(); } };
}

/**
 * Pause menu. opts: { api, config, prefs /* { gapMode, map } *\/, onPref(key, value), onClose }
 * Returns the element to mount in a modal.
 */
export function createPauseMenu({ api, config, prefs, onPref, onClose, sessionName, drive = null }) {
  const root = el('div', 'rc-pm');
  const settings = api.settings || null;
  const has = (k) => !!(settings && typeof api.set === 'function' && settings[k] !== undefined);
  function home() {
    root.innerHTML = `
      <div class="rc-pm-head"><span>Paused</span><b>${esc(sessionName)}</b></div>
      <div class="rc-pm-list">
        <button type="button" class="rc-btn primary lg" data-a="resume">Resume</button>
        ${drive ? '<button type="button" class="rc-btn lg" data-a="controls">Controls</button>' : ''}
        ${drive && typeof drive.onHandBack === 'function' ? '<button type="button" class="rc-btn lg" data-a="handback">Hand car to pit wall</button>' : ''}
        ${typeof api.save === 'function' ? '<button type="button" class="rc-btn lg" data-a="save">Save now</button><p class="rc-pm-note" data-save>Saves your career as it stood before this session. The session itself is not saved.</p>' : ''}
        <button type="button" class="rc-btn lg" data-a="settings">Settings</button>
        ${drive && typeof drive.onRetire === 'function' ? `<button type="button" class="rc-btn lg${config && config.type === 'practice' ? '' : ' danger'}" data-a="retire">${config && config.type === 'practice' ? 'End practice early' : 'Retire from session'}</button>` : ''}
        <button type="button" class="rc-btn lg danger" data-a="abandon">Abandon session</button>
      </div>`;
  }
  const row = (label, key, value, opts, note) => `<div class="rc-pm-row"><label>${label}</label><div class="rc-seg" data-key="${key}" role="group">${opts.map(([v, l]) => `<button type="button" data-v="${v}" class="${String(v) === String(value) ? 'on' : ''}">${l}</button>`).join('')}</div>${note ? `<p class="rc-pm-note">${note}</p>` : ''}</div>`;
  function controlsPane() {
    root.innerHTML = `
      <div class="rc-pm-head"><span>Driving controls</span><b>${esc(sessionName)}</b></div>
      <div class="rc-pm-controls">
        <div class="rc-pm-ctlrow"><span>Steer</span><b>A / D, Left / Right, Left stick</b></div>
        <div class="rc-pm-ctlrow"><span>Throttle / Brake</span><b>W / S, Up / Down, RT / LT</b></div>
        <div class="rc-pm-ctlrow"><span>Overtake boost</span><b>Space / Shift, A</b></div>
        <div class="rc-pm-ctlrow"><span>Shift up / down</span><b>E / Q, RB / LB</b></div>
        <div class="rc-pm-ctlrow"><span>Straight-mode aero</span><b>X, Y</b></div>
        <div class="rc-pm-ctlrow"><span>Pit wall overlay</span><b>Tab, Left stick click</b></div>
        <div class="rc-pm-ctlrow"><span>Pit request / tyre</span><b>F / 1 to 5, X or D-pad</b></div>
        <div class="rc-pm-ctlrow"><span>Camera / Look back</span><b>C / B, D-pad up / RS click</b></div>
        <div class="rc-pm-ctlrow"><span>Reset car / Pause</span><b>R / Esc or P, Back / Start</b></div>
      </div>
      <div class="rc-pm-list"><button type="button" class="rc-btn lg" data-a="home">Back</button></div>`;
  }
  function settingsPane() {
    let html = `<div class="rc-pm-head"><span>Settings</span><b>${esc(sessionName)}</b></div><div class="rc-pm-rows">`;
    html += row('Timing tower', 'gapMode', prefs.gapMode, [['interval', 'Interval'], ['gap', 'Gap to leader']]);
    html += row('Track map', 'map', prefs.map, [[true, 'On'], [false, 'Off']]);
    html += row('Radio messages', 'radio', prefs.radio, [[true, 'On'], [false, 'Off']]);
    if (drive && typeof drive.getAssists === 'function') {
      const a = drive.getAssists() || {};
      html += row('Steering assist', 'assist:steering', a.steering ?? 1, [[0, 'Off'], [1, 'Low'], [2, 'High']]);
      html += row('Braking assist', 'assist:braking', a.braking ?? 1, [[0, 'Off'], [1, 'Low'], [2, 'High']]);
      html += row('Traction control', 'assist:traction', a.traction ?? 2, [[0, 'Off'], [1, 'Med'], [2, 'Full']]);
      html += row('Gearbox', 'assist:gears', a.gears || 'auto', [['auto', 'Auto'], ['manual', 'Manual']]);
      html += row('Aero mode', 'assist:aero', a.aero || 'auto', [['auto', 'Auto'], ['manual', 'Manual']]);
      if (typeof drive.getUnits === 'function') {
        html += row('Speed units', 'drive:units', drive.getUnits(), [['kmh', 'km/h'], ['mph', 'mph']]);
      }
    }
    if (has('quality')) html += row('Graphics', 'api:quality', settings.quality, [['auto', 'Auto'], ['low', 'Low'], ['med', 'Medium'], ['high', 'High']], 'Auto picks the level for this device and eases off if the frame rate drops.');
    if (has('sound')) html += row('Sound', 'api:sound', settings.sound, [[true, 'On'], [false, 'Off']]);
    html += '</div><div class="rc-pm-list"><button type="button" class="rc-btn lg" data-a="home">Back</button></div>';
    root.innerHTML = html;
  }
  function retirePane() {
    const isPractice = !!(config && config.type === 'practice');
    root.innerHTML = isPractice
      ? `
      <div class="rc-pm-head"><span>End practice early</span><b>${esc(sessionName)}</b></div>
      <p class="rc-pm-warn">The remaining practice time will be simulated for the rest of the field. Your laps and practice findings will be saved.</p>
      <div class="rc-pm-list">
        <button type="button" class="rc-btn primary lg" data-a="retire-yes">End practice</button>
        <button type="button" class="rc-btn lg" data-a="home">Keep driving</button>
      </div>`
      : `
      <div class="rc-pm-head warn"><span>Retire from session</span><b>${esc(sessionName)}</b></div>
      <p class="rc-pm-warn">Your car will be classified as retired and the remainder of the session will be completed for the rest of the field.</p>
      <div class="rc-pm-list">
        <button type="button" class="rc-btn lg danger solid" data-a="retire-yes">Retire car</button>
        <button type="button" class="rc-btn lg" data-a="home">Keep driving</button>
      </div>`;
  }
  function abandonPane() {
    root.innerHTML = `
      <div class="rc-pm-head warn"><span>Abandon session</span><b>${esc(sessionName)}</b></div>
      <p class="rc-pm-warn">You will leave this session now. Nothing that happened in it counts and no result is recorded. You can play or simulate the session again from the weekend screen.</p>
      <div class="rc-pm-list">
        <button type="button" class="rc-btn lg danger solid" data-a="abandon-yes">Abandon session</button>
        <button type="button" class="rc-btn lg" data-a="home">Keep racing</button>
      </div>`;
  }
  const off = on(root, 'click', 'button', (b) => {
    const a = b.dataset.a;
    if (a === 'resume') onClose(true);
    else if (a === 'controls') controlsPane();
    else if (a === 'handback') { onClose(false); if (drive && drive.onHandBack) drive.onHandBack(); }
    else if (a === 'retire') retirePane();
    else if (a === 'retire-yes') { onClose(false); if (drive && drive.onRetire) drive.onRetire(); }
    else if (a === 'settings') settingsPane();
    else if (a === 'home') home();
    else if (a === 'abandon') abandonPane();
    else if (a === 'abandon-yes') { onClose(false); api.quit(); }
    else if (a === 'save') {
      const note = root.querySelector('[data-save]'); b.disabled = true; setText(note, 'Saving');
      Promise.resolve().then(() => api.save()).then((r) => { setText(note, r && r.ok === false ? (r.text || 'Save failed. Try again.') : 'Saved. This is your career as it stood before this session.'); note.classList.toggle('bad', !!(r && r.ok === false)); b.disabled = false; })
        .catch(() => { setText(note, 'Save failed. Try again.'); note.classList.add('bad'); b.disabled = false; });
    } else if (b.dataset.v != null) {
      const segEl = b.parentNode; const key = segEl.dataset.key; let v = b.dataset.v; if (v === 'true') v = true; else if (v === 'false') v = false;
      segEl.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
      if (key.startsWith('api:')) { api.set(key.slice(4), v); }
      else if (key.startsWith('assist:') && drive && drive.setAssist) { const k = key.slice(7); drive.setAssist(k, isNaN(+v) ? v : +v); }
      else if (key === 'drive:units' && drive && drive.setUnits) { drive.setUnits(v); }
      else onPref(key, v);
    }
  });
  home();
  return { el: root, dispose() { off(); } };
}
