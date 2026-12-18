// F1 Manager 26: a live session (fm_race_engineer). Browser only.
//
//   runSession({ ...SessionConfig, container, save?, autoStart?, plans?, onPlan? }) -> Promise<SessionResult>
//
// A race or a sprint waits on the grid until the player starts it (the HUD's grid card, api.start()): the time to set the
// plan of each car. autoStart: true skips the wait (dev pages and tests that run a race by the clock). plans: { driverId:
// [{ compound, laps }] } are the plans the player set on this grid before; onPlan(plans) is called with both cars' plans
// each time he changes one before the start, so the career can keep them if he leaves and comes back.
//
// Builds the 3D view (js/race/view.js) in container > .rc-stage and the HUD (js/race/ui.js) over it, runs the race model
// (js/race/model.js) with time controls and resolves when the player leaves: the SessionResult of the finished
// session, or the same with completed: false when it was abandoned. When WebGL is not available (or the page runs with
// ?nogl=1) the session still plays: the stage shows a plain overhead picture of the circuit instead.
//
// api handed to the HUD: command(cmd), setSpeed(x), pause(), resume(), focus(driverId), camera(name), result(),
//   start() (ends the wait on the grid), finish(), quit(), save() when given, strategy (js/strategy.js), settings { quality, sound }, set(key, value) (also calls config.onSetting(key, value) when given).
// The snapshot the HUD and the view get is race.snapshot() plus { speed, paused, focus, camera, waiting }.
// Test hooks while a session is on: window.render_game_to_text(), window.advanceTime(ms) (the first call hands the
// clock to the test: time then only moves through advanceTime), window.__skipRender, window.__fm = { race, view, ui, api, config }.
import { retryImport } from '../retry-import.js';
import { createRace } from './model.js';
import { createRaceUI } from './ui.js';
import * as STRAT from '../strategy.js';
import { openGridEditor } from './ui/strategy-editor.js';

export const SPEEDS = [1, 2, 4, 8, 16];
const MAX_FRAME = 0.1;          // seconds of wall time one frame may stand for

// Capture only the car that was edited. An untouched teammate must still get a
// weather-aware recommendation if the forecast or grid changes before the start.
export function gridCall(race, cmd) {
  if (!cmd || race.timed || race.R.tGo != null || !['plan', 'pace', 'auto'].includes(cmd.type)) return null;
  const c = race.R.byId[cmd.driverId];
  if (!c?.isPlayer) return null;
  const call = { auto: c.auto };
  if (cmd.type === 'plan') call.stints = c.plan.map(({ compound, laps }) => ({ compound, laps }));
  if (c.manualPace) call.pace = c.st.managerModes?.pace || c.pace;
  return call;
}

// The weekend screen needs the same tyres, recommendations and forecast as Watch,
// but no race clock, controls, view or WebGL context.
export function gridPreview(config) {
  const race = createRace({ ...config, live: true });
  const snapshot = race.snapshot();
  return {
    snapshot,
    edit(driverId, { onStrategy, onClose, toast }) {
      const command = (cmd) => {
        if (!race.command(cmd)) return false;
        const call = gridCall(race, cmd);
        if (!call || !onStrategy(cmd.driverId, call)) return false;
        race.snapshot();
        return true;
      };
      openGridEditor(config, { driverId, api: { command }, getSnap: () => snapshot, toast, onClose });
    },
  };
}

const css = (node, style) => { Object.assign(node.style, style); return node; };

/** A plain overhead picture for devices without WebGL. Same interface as the parts of the 3D view the session uses. */
function createFlatView(stage, race, config) {
  const cv = css(document.createElement('canvas'), { position: 'absolute', left: '0', top: '0', width: '100%', height: '100%', display: 'block' });
  cv.setAttribute('aria-label', 'Circuit overview');
  stage.appendChild(cv);
  const g = cv.getContext('2d'), path = race.track.path, n = path.n, bb = path.bbox, p = { x: 0, y: 0, z: 0 };
  const colour = {}; for (const e of config.entries || []) colour[e.driverId] = (config.teams && config.teams[e.teamId] && config.teams[e.teamId].color) || e.color || '#ccc';
  const players = new Set(config.playerDrivers || []);
  let w = 0, h = 0, sc = 1, ox = 0, oy = 0, focus = null, last = null, track = null, pit = null;
  const X = (x) => ox + x * sc, Y = (z) => oy + z * sc;
  function line(d0, from, to) {
    const out = new Path2D(); let first = true;
    for (let s = from; s <= to; s += path.ds) { const d = typeof d0 === 'function' ? d0(path.wrap(s)) : d0; if (d == null || isNaN(d)) continue; path.toWorld(path.wrap(s), d, p); if (first) out.moveTo(X(p.x), Y(p.z)); else out.lineTo(X(p.x), Y(p.z)); first = false; }
    return out;
  }
  function resize() {
    const r = stage.getBoundingClientRect(), pr = Math.min(2, window.devicePixelRatio || 1);
    w = Math.max(50, r.width); h = Math.max(50, r.height); cv.width = Math.round(w * pr); cv.height = Math.round(h * pr); g.setTransform(pr, 0, 0, pr, 0, 0);
    const pad = Math.min(w, h) * 0.12 + 20;
    sc = Math.min((w - 2 * pad) / (bb.maxX - bb.minX), (h - 2 * pad) / (bb.maxZ - bb.minZ));
    ox = w / 2 - (bb.minX + bb.maxX) / 2 * sc; oy = h / 2 - (bb.minZ + bb.maxZ) / 2 * sc;
    track = line(0, 0, n * path.ds); track.closePath();
    const pl = path.pit; pit = pl && pl.zoneLen ? line((s) => pl.laneD(s), pl.entryS, pl.entryS + pl.zoneLen) : null;
    if (last) draw(last);
  }
  function draw(snap) {
    last = snap; if (!w) return;
    const wet = snap.weather ? snap.weather.wetness : 0;
    g.fillStyle = wet > 0.1 ? '#0c1016' : '#0e1117'; g.fillRect(0, 0, w, h);
    g.lineJoin = g.lineCap = 'round';
    g.strokeStyle = 'rgba(255,255,255,.10)'; g.lineWidth = Math.max(9, 16 * sc); g.stroke(track);
    g.strokeStyle = wet > 0.1 ? '#3b4656' : '#4a505c'; g.lineWidth = Math.max(5, 12 * sc); g.stroke(track);
    if (pit) { g.strokeStyle = '#333944'; g.lineWidth = Math.max(2, 5 * sc); g.stroke(pit); }
    path.toWorld(0, 0, p); g.fillStyle = '#fff'; g.fillRect(X(p.x) - 1.5, Y(p.z) - 6, 3, 12);
    const dot = (s, d, fill, r, ring) => { path.toWorld(s, d * 1.6, p); g.beginPath(); g.arc(X(p.x), Y(p.z), r, 0, 6.2832); g.fillStyle = fill; g.fill(); if (ring) { g.strokeStyle = '#fff'; g.lineWidth = 1.6; g.stroke(); } };
    if (snap.sc && snap.sc.out) dot(snap.sc.s, snap.sc.d, '#ffd21f', 5, true);
    for (const c of snap.cars) if (!c.hidden && !players.has(c.driverId)) dot(c.s, c.d, colour[c.driverId], c.driverId === focus ? 6 : 4, c.driverId === focus);
    for (const c of snap.cars) if (!c.hidden && players.has(c.driverId)) dot(c.s, c.d, colour[c.driverId], 6.5, true);
  }
  const view = {
    path, flat: true, camera: 'heli', cameras: ['heli'], quality: 'low',
    get focusId() { return focus; },
    update(snap) { if (snap) last = snap; }, render() { if (last && !window.__skipRender) draw(last); }, resize,
    setFocus(id) { focus = id || null; }, setCamera() { return 'heli'; }, setQuality() { return 'low'; }, setVolumes() {}, setSafeArea() {}, onPick() { return () => {}; },
    stats() { return { flat: true }; }, dispose() { cv.remove(); },
  };
  resize();
  return view;
}

function ensureLoaderAnimStyles() {
  if (typeof document === 'undefined' || document.getElementById('rc-load-anim-style')) return;
  const st = document.createElement('style');
  st.id = 'rc-load-anim-style';
  st.textContent = `
@keyframes rc-load-sheen {
  0% { transform: translateX(-110%); }
  100% { transform: translateX(260%); }
}
@keyframes rc-load-pulse {
  0%, 100% { opacity: 0.35; transform: scale(0.85); }
  50% { opacity: 1; transform: scale(1.1); }
}
.rc-loading-fill {
  position: relative;
  overflow: hidden;
  will-change: width;
}
.rc-loading-fill::after {
  content: '';
  position: absolute;
  inset: 0;
  width: 42%;
  background: linear-gradient(90deg, rgba(255,255,255,0) 0%, rgba(255,255,255,0.45) 50%, rgba(255,255,255,0) 100%);
  animation: rc-load-sheen 1.25s linear infinite;
  will-change: transform;
}
.rc-loading-dot {
  display: inline-block;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #e10600;
  margin-right: 7px;
  vertical-align: middle;
  animation: rc-load-pulse 1.1s ease-in-out infinite;
  will-change: transform, opacity;
}
@media (prefers-reduced-motion: reduce) {
  .rc-loading-fill::after,
  .rc-loading-dot { animation: none; }
}
`;
  document.head.appendChild(st);
}

function loaderCard(stage, config) {
  ensureLoaderAnimStyles();
  const name = (config.round && (config.round.name || config.round.circuit)) || '';
  const node = css(document.createElement('div'), {
    position: 'absolute', inset: '0', display: 'grid', placeItems: 'center',
    background: '#0b0d12', color: '#e8eaee', zIndex: '1',
    font: '600 15px/1.4 var(--font-body, system-ui, sans-serif)', textAlign: 'center', padding: '24px',
  });
  node.className = 'rc-loading'; node.setAttribute('role', 'status');
  const box = css(document.createElement('div'), { width: 'min(320px, 100%)', display: 'grid', gap: '10px' });
  const title = css(document.createElement('div'), { fontSize: '15px', fontWeight: '600' });
  title.textContent = name ? `Preparing the circuit: ${name}` : 'Preparing the circuit';
  const track = css(document.createElement('div'), {
    height: '4px', width: '100%', background: 'rgba(255,255,255,0.14)', borderRadius: '99px', overflow: 'hidden',
  });
  const fill = css(document.createElement('div'), {
    height: '100%', width: '6%', background: '#e10600', borderRadius: '99px', transition: 'width 180ms ease-out',
  });
  fill.className = 'rc-loading-fill';
  const sub = css(document.createElement('div'), {
    fontSize: '12px', fontWeight: '400', color: 'rgba(232,234,238,0.68)', minHeight: '16px',
  });
  const dot = document.createElement('span');
  dot.className = 'rc-loading-dot';
  const subText = document.createElement('span');
  subText.textContent = 'Loading race view';
  sub.append(dot, subText);
  track.appendChild(fill);
  box.append(title, track, sub);
  node.appendChild(box);
  stage.appendChild(node);
  let lastPct = 6;
  node.setProgress = (pct, label) => {
    const p = Math.max(lastPct, Math.min(100, Math.round(pct)));
    lastPct = p;
    fill.style.width = p + '%';
    if (label) subText.textContent = label;
  };
  return node;
}

export function runSession(options = {}) {
  const { container, save, initialRace, ...config } = options;
  if (!container) return Promise.reject(new Error('runSession needs a container'));
  return new Promise((resolve, reject) => {
    let race;
    try { race = initialRace || createRace({ ...config, live: true }); } catch (e) { reject(e); return; }
    const q = new URLSearchParams(typeof location !== 'undefined' ? location.search : '');
    const cfgSet = config.settings || {};
    const settings = { quality: q.get('q') || cfgSet.quality || 'auto', sound: cfgSet.sound !== false };
    const players = (config.playerDrivers || []).slice(0, 2);
    let speed = SPEEDS.includes(+cfgSet.speed) ? +cfgSet.speed : 1, paused = false, focus = null, camera = 'auto';          // focus: the car the player locked the cameras on, null while the director chooses
    let view = null, ui = null, ready = false, ended = false, raf = 0, prev = 0, manual = false, errors = 0, snap = null;
    let waiting = !race.timed && config.autoStart !== true;          // on the grid, until the player starts the race

    const stage = document.createElement('div'); stage.className = 'rc-stage';
    container.insertBefore(stage, container.firstChild);
    const loader = loaderCard(stage, config);

    const frameSnap = () => {
      snap = race.snapshot();
      snap.speed = speed; snap.paused = paused || !ready; snap.waiting = waiting;
      snap.focus = (view && view.focusId) || focus || players[0] || null; snap.camera = (view && view.camera) || camera;
      return snap;
    };
    const api = {
      command: (cmd) => {
        let r;
        try { r = race.command(cmd); } catch (e) { console.error('[session] command', cmd, e); return { ok: false, text: 'That call could not be made.' }; }
        if (r === true && race.R.tGo == null) {
          if (cmd?.type === 'plan') keepPlans();
          if (typeof config.onStrategy === 'function') {
            const call = gridCall(race, cmd);
            if (call) config.onStrategy(cmd.driverId, call);
          }
          // A second edit can be opened before the next animation frame.
          frameSnap();
        }
        return r;
      },
      start: () => { if (!waiting || !ready) return false; waiting = false; paused = false; return true; },
      setSpeed: (x) => { const v = +x; if (SPEEDS.includes(v)) speed = v; return speed; },
      pause: () => { paused = true; }, resume: () => { paused = false; },
      focus: (id) => { focus = id || null; if (view) view.setFocus(focus); },
      camera: (name) => { camera = name || 'auto'; if (view) { const r = view.setCamera(camera); if (typeof r === 'string') camera = r; } return camera; },
      result: () => race.result(),
      finish: () => end(true), quit: () => end(false),
      strategy: STRAT, settings,
      set: (key, value) => {
        let got = value;
        if (key === 'quality') { settings.quality = value; if (view) { got = view.setQuality(value); view.resize(); } }
        else if (key === 'sound') { settings.sound = value = !!value; got = value; if (view) view.setVolumes({ master: value ? 1 : 0 }); }
        else settings[key] = value;
        // the career keeps the choice for the next session (config.onSetting is optional)
        if (typeof config.onSetting === 'function') { try { config.onSetting(key, value); } catch (e) { console.warn('onSetting failed', e); } }
        return got;
      },
    };
    // the plans set on the grid go to the career, so they are still there when the player leaves before the start and comes back
    function keepPlans() {
      if (typeof config.onPlan !== 'function') return;
      const plans = {};
      for (const c of race.R.cars) if (c.isPlayer) plans[c.driverId] = c.plan.map((s) => ({ compound: s.compound, laps: s.laps }));
      try { config.onPlan(plans); } catch (e) { console.warn('onPlan failed', e); }
    }
    if (typeof save === 'function') api.save = () => Promise.resolve().then(save).then((r) => r || { ok: true }, (e) => ({ ok: false, text: (e && e.message) || 'Save failed' }));

    // the part of the picture the HUD leaves free, so the cameras frame the action there: the HUD's own clear rectangle
    // ({ x, y, width, height } in CSS px relative to the stage, or null), passed straight to the view
    let safeT = 0, safeKey = null;
    function safeArea() {
      if (!view || !view.setSafeArea || !ui || !ui.clearRect) return;
      const r = ui.clearRect();
      const key = r ? [r.x, r.y, r.width, r.height].join() : '';
      if (key !== safeKey) { safeKey = key; view.setSafeArea(r); }
    }

    // one frame: dt seconds of wall time
    function frame(dt, draw = true) {
      if (ended) return;
      if (waiting) { /* the cars stand on the grid: the clock starts with the player */ }
      else if (ready && !paused && dt > 0 && !race.done) race.step(dt * speed);
      else if (ready && !paused && dt > 0 && race.done) race.step(dt);          // the cars roll on after the flag
      frameSnap();
      if (view) { view.update(snap, dt); if (draw && !window.__skipRender) view.render(); }
      if (ui) ui.update(snap);
      const now = performance.now(); if (now - safeT > 400) { safeT = now; safeArea(); }
    }
    function loop(now) {
      if (ended) return;
      raf = requestAnimationFrame(loop);
      const dt = manual ? 0 : Math.min(MAX_FRAME, Math.max(0, (now - prev) / 1000)); prev = now;
      try { frame(dt); errors = 0; }
      catch (e) { console.error('[session] frame', e); if (++errors > 5) fail(e); }
    }

    const old = { text: window.render_game_to_text, adv: window.advanceTime, fm: window.__fm };
    let unsubProgress = null;
    function stopProgress() {
      if (unsubProgress) { try { unsubProgress(); } catch (_) {} unsubProgress = null; }
    }
    function cleanup() {
      ended = true; cancelAnimationFrame(raf);
      stopProgress();
      window.removeEventListener('resize', onResize);
      try { if (ui) ui.dispose(); } catch (e) { console.warn('[session] ui dispose', e); }
      try { if (view) view.dispose(); } catch (e) { console.warn('[session] view dispose', e); }
      stage.remove();
      window.render_game_to_text = old.text; window.advanceTime = old.adv; window.__fm = old.fm;
    }
    function end(wantResult) {
      if (ended) return;
      let result;
      try {
        // "Continue" before the flag: the AI engineer brings the session home. Leaving: nothing is recorded.
        if (wantResult && !race.done) race.finish();
        result = race.result();
        if (!race.done) result = { ...result, completed: false };
      } catch (e) { cleanup(); reject(e); return; }
      cleanup(); resolve(result);
    }
    function fail(e) { if (ended) return; cleanup(); reject(e); }
    const onResize = () => { if (view) view.resize(); };
    window.addEventListener('resize', onResize);

    // ------------------------------------------------------------ test hooks
    const car = (c) => ({ driver: c.driverId, pos: c.pos, lap: c.lap, gap: c.gap, tyre: c.tyre.compound, age: c.tyre.age, wear: Math.round(c.tyre.wear * 100), stops: c.stops, pace: c.pace, energy: c.energy,
      battery: Math.round((c.battery || 0) * 100), inPit: c.inPit, out: c.out, auto: c.auto, box: c.box, penalty: c.penalty, plan: c.plan, q: c.q || undefined });
    window.render_game_to_text = () => {
      const s = snap || frameSnap(), order = s.cars.slice().sort((a, b) => a.pos - b.pos);
      return JSON.stringify({
        screen: 'session', type: race.type, circuit: config.circuitId, ready, view: view ? (view.flat ? 'flat' : '3d') : null, camera: s.camera, focus: s.focus,
        phase: s.phase, waiting: !!s.waiting, flag: s.flag, lights: s.lights, t: s.t, lap: s.lap, totalLaps: s.totalLaps, speed: s.speed, paused: s.paused, session: s.session || null,
        weather: s.weather ? { rain: s.weather.rain, wetness: s.weather.wetness, trend: s.weather.trend, declaredWet: s.weather.declaredWet } : null,
        sc: s.sc ? s.sc.type : null, fastest: s.fastest || null,
        players: order.filter((c) => players.includes(c.driverId)).map(car),
        order: order.map((c) => c.driverId + (c.out ? ' out' : '')),
        events: (s.events || []).slice(0, 6).map((e) => e.text), radio: (s.radio || []).slice(0, 4).map((r) => r.text),
        modal: ui ? ui.modal : null, layout: ui ? ui.layout : null,
      });
    };
    window.advanceTime = (ms) => {
      manual = true;
      let n = Math.max(1, Math.ceil(ms / (MAX_FRAME * 1000))); const each = ms / n / 1000;
      while (n-- > 0 && !ended) frame(each, n === 0);
      if (ui && ui.refresh && !ended) ui.refresh();
    };
    const fm = window.__fm = { race, view: null, ui: null, api, config, mode: 'watch', snapshot: frameSnap, get speed() { return speed; }, get paused() { return paused; }, get waiting() { return waiting; }, get ready() { return ready; }, get manual() { return manual; }, set manual(v) { manual = !!v; } };

    // ------------------------------------------------------------ build
    try { ui = createRaceUI(container, { config, api }); fm.ui = ui; } catch (e) { fail(e); return; }
    frame(0);
    prev = performance.now(); raf = requestAnimationFrame(loop);

    const entries = config.entries || [];
    const build = q.get('nogl') === '1' ? Promise.reject(new Error('3D is off'))
      : Promise.all([
        retryImport('./view.js', import.meta.url),
        retryImport('../drive/perf/loaders.js', import.meta.url).catch(() => null),
      ]).then(([m, loaders]) => {
        let stageStarted = false;
        if (loaders && typeof loaders.setAssetProgressListener === 'function' && !ended) {
          if (typeof loaders.beginAssetLoad === 'function') loaders.beginAssetLoad('Loading race assets');
          loaders.setAssetProgressListener((ev) => {
            if (!ev || ended || stageStarted) return;
            const total = ev.totalItems || 0;
            const done = ev.loadedItems || 0;
            const pct = Math.min(35, Math.max(10, Math.round((ev.pct || 0) * 25 + 10)));
            const mb = ev.loadedBytes > 0 ? ` (${(ev.loadedBytes / 1048576).toFixed(1)} MB)` : '';
            const label = total > 0 && done >= total
              ? 'Building circuit and cars'
              : (total > 0 ? `Loading race assets: ${done}/${total}${mb}` : (ev.phase || 'Loading race assets'));
            loader.setProgress(pct, label);
          });
          unsubProgress = () => loaders.setAssetProgressListener(null);
        }
        loader.setProgress(12, 'Building circuit');
        return m.createRaceView(stage, {
          circuit: config.circuitId,
          teams: config.teams,
          drivers: config.drivers,
          cars: entries.map((e) => ({ driverId: e.driverId, teamId: e.teamId })),
          playerDrivers: players,
          quality: settings.quality,
          onProgress: (pct, label) => {
            if (ended) return;
            stageStarted = true;
            loader.setProgress(pct, label);
          },
          onWarmupProgress: (ev) => {
            if (ended || !ev) return;
            stageStarted = true;
            const pct = 86 + Math.round(Math.max(0, Math.min(1, ev.pct || 0)) * 13);
            loader.setProgress(pct, ev.label || 'Warming shaders');
          },
        });
      });
    build.catch((e) => { if (q.get('nogl') !== '1') console.warn('[session] 3D view not available, using the overhead picture:', e && e.message); return createFlatView(stage, race, config); })
      .then((v) => {
        stopProgress();
        if (ended) { try { v.dispose(); } catch (e) { /* already gone */ } return; }
        view = v; fm.view = v;
        if (focus) view.setFocus(focus);
        if (camera !== 'auto') view.setCamera(camera);
        if (!settings.sound) view.setVolumes({ master: 0 });
        if (view.onPick) view.onPick((id) => { api.focus(id); if (ui && ui.refresh) ui.refresh(); });
        loader.setProgress(100, 'Ready');
        view.resize(); loader.remove(); ready = true; prev = performance.now();
        if (ui.refresh) ui.refresh();
        safeT = performance.now(); safeArea();          // the first picture is framed already
      })
      .catch(fail);
  });
}

export async function runDriveSession(options = {}) {
  const m = await retryImport('../drive/session.js', import.meta.url);
  return m.runDriveSession(options);
}

export default { runSession, runDriveSession, SPEEDS };
