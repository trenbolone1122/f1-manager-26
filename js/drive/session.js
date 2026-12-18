// Career Drive Session runner (drive_option_engineer). Browser only.
//
//   runDriveSession({ ...SessionConfig, container, driverId, save?, onSetting?, plans?, onPlan?, autoStart?, auto?, nogl? }) -> Promise<SessionResult>
//
// Runs inside the manager #session container (no page navigation, no browser storage).
// Mounts the real manager pit-wall HUD (js/race/ui.js) over the 3D driving view (js/drive/view.js)
// plus a compact zero-allocation telemetry and per-part damage schematic strip in the clear centre area.
// Supports live mid-session hand-back to the watched pit-wall broadcast (js/race/session.js) with no reload.
import { retryImport } from '../retry-import.js';
import { createWorld, initRapier, STEP } from './world.js';
import { createInput } from './input.js';
import {
  buildDriveConfig,
  buildRaceResult,
  buildQualiResult,
  buildPracticeResult,
  simulateRaceRemainder,
  simulateQualiRemainder,
  simulatePracticeRemainder,
  hydrateWatchedRace,
} from './bridge.js';
import { createRace } from '../race/model.js';
import { createRaceUI } from '../race/ui.js';
import { runSession } from '../race/session.js';
import * as STRAT from '../strategy.js';
import { teamById, driverById } from '../data/season.js';

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const MAX_STEP = STEP * 8; // matches world.step cap (66.7 ms) so uneven frame times never drop physics remainder
const COMPOUND_ORDER = ['S', 'M', 'H', 'I', 'W'];
const DRIVE_CAMS = ['chase', 'cockpit', 'tcam'];

const css = (node, style) => { Object.assign(node.style, style); return node; };

let cssPromise = null;
function ensureDriveStyles() {
  if (typeof document === 'undefined') return Promise.resolve();
  if (document.getElementById('f1-drive-css')) return Promise.resolve();
  if (cssPromise) return cssPromise;
  cssPromise = new Promise((resolve) => {
    const link = document.createElement('link');
    link.id = 'f1-drive-css';
    link.rel = 'stylesheet';
    link.href = './css/drive.css';
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    link.onload = finish;
    link.onerror = finish;
    document.head.appendChild(link);
    setTimeout(finish, 400);
  });
  return cssPromise;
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
    height: '100%', width: '8%', background: '#e10600', borderRadius: '99px', transition: 'width 180ms ease-out',
  });
  fill.className = 'rc-loading-fill';
  const sub = css(document.createElement('div'), {
    fontSize: '12px', fontWeight: '400', color: 'rgba(232,234,238,0.68)', minHeight: '16px',
  });
  const dot = document.createElement('span');
  dot.className = 'rc-loading-dot';
  const subText = document.createElement('span');
  subText.textContent = 'Starting drive session';
  sub.append(dot, subText);
  track.appendChild(fill);
  box.append(title, track, sub);
  node.appendChild(box);
  stage.appendChild(node);
  let lastPct = 8;
  node.setProgress = (pct, label) => {
    const p = Math.max(lastPct, Math.min(100, Math.round(pct)));
    lastPct = p;
    fill.style.width = p + '%';
    if (label) subText.textContent = label;
  };
  return node;
}

/** Lightweight 2D overhead fallback when WebGL is unavailable or ?nogl=1 is passed. */
function createDriveFlatView(stage, world, config) {
  const cv = css(document.createElement('canvas'), { position: 'absolute', left: '0', top: '0', width: '100%', height: '100%', display: 'block' });
  cv.setAttribute('aria-label', 'Circuit overview');
  stage.appendChild(cv);
  const g = cv.getContext('2d');
  const path = world.track.path;
  const bb = path.bbox;
  const teams = config.teams || teamById;
  const teamOf = (id) => (teams && teams[id]) || teamById[id] || {};
  let w = 0, h = 0, sc = 1, ox = 0, oy = 0, outline = null;
  let camera = 'chase';

  function resize() {
    const r = stage.getBoundingClientRect();
    const pr = Math.min(2, window.devicePixelRatio || 1);
    w = Math.max(80, r.width || 1280);
    h = Math.max(80, r.height || 800);
    cv.width = Math.round(w * pr);
    cv.height = Math.round(h * pr);
    g.setTransform(pr, 0, 0, pr, 0, 0);
    const pad = Math.min(w, h) * 0.14 + 24;
    sc = Math.min((w - 2 * pad) / Math.max(1, bb.maxX - bb.minX), (h - 2 * pad) / Math.max(1, bb.maxZ - bb.minZ));
    ox = w / 2 - (bb.minX + bb.maxX) * 0.5 * sc;
    oy = h / 2 - (bb.minZ + bb.maxZ) * 0.5 * sc;
    outline = new Path2D();
    for (let i = 0; i < path.n; i++) {
      const p = path.pts[i];
      const x = ox + p.x * sc, y = oy + p.z * sc;
      if (i === 0) outline.moveTo(x, y); else outline.lineTo(x, y);
    }
    outline.closePath();
  }
  function render() {
    if (!w || !outline || window.__skipRender) return;
    g.fillStyle = world.weather.wet > 0.15 ? '#0b1018' : '#0b0d12';
    g.fillRect(0, 0, w, h);
    g.lineJoin = 'round';
    g.lineCap = 'round';
    g.strokeStyle = 'rgba(255,255,255,0.12)';
    g.lineWidth = Math.max(10, 18 * sc);
    g.stroke(outline);
    g.strokeStyle = world.weather.wet > 0.15 ? '#354150' : '#424752';
    g.lineWidth = Math.max(6, 12 * sc);
    g.stroke(outline);
    for (const c of world.cars) {
      if (c.isPlayer || c.hidden || c.out) continue;
      const tm = teamOf(c.teamId);
      g.fillStyle = tm.color || '#bbb';
      g.beginPath();
      g.arc(ox + c.x * sc, oy + c.z * sc, 4.2, 0, 6.2832);
      g.fill();
    }
    const b = world.body;
    const ptm = teamOf(b.teamId);
    g.fillStyle = '#fff';
    g.beginPath();
    g.arc(ox + b.x * sc, oy + b.z * sc, 7, 0, 6.2832);
    g.fill();
    g.fillStyle = ptm.color || '#e10600';
    g.beginPath();
    g.arc(ox + b.x * sc, oy + b.z * sc, 5, 0, 6.2832);
    g.fill();
  }
  resize();
  return {
    flat: true,
    get camera() { return camera; },
    get focusId() { return world.body.id; },
    toggles: { mirrors: false },
    nextCamera() { camera = DRIVE_CAMS[(DRIVE_CAMS.indexOf(camera) + 1) % DRIVE_CAMS.length]; return camera; },
    setCamera(c) { if (DRIVE_CAMS.includes(c)) camera = c; return camera; },
    setQuality() { return 'low'; },
    update() {},
    render,
    event() {},
    resize,
    stats() { return { flat: true, camera }; },
    dispose() { cv.remove(); },
  };
}

/**
 * Compact zero-allocation driving telemetry strip + per-part damage SVG schematic + SC/VSC delta banner.
 * Mounts inside ui.stageFx and aligns itself to ui.clearRect() so it never overlaps any manager panel.
 */
function createDriveTelemetry(host, getUnits) {
  const wrap = document.createElement('div');
  wrap.className = 'dr-hud';
  wrap.innerHTML = `
    <div class="dr-delta" data-k="delta"><span data-k="deltaLbl">VSC DELTA</span><b data-k="deltaVal">+0.00</b></div>
    <div class="dr-pit" data-k="pit"><span data-k="pitTxt">PIT REQUESTED</span></div>
    <div class="dr-tele" data-k="tele">
      <div class="dr-tele-main">
        <div class="dr-rev">${'<i></i>'.repeat(15)}</div>
        <div class="dr-core">
          <div class="dr-pedals"><i class="brk"><u data-k="brk"></u></i><i class="thr"><u data-k="thr"></u></i></div>
          <div class="dr-spd"><b data-k="spd">0</b><span data-k="unit">km/h</span></div>
          <div class="dr-gear" data-k="gear">N</div>
          <div class="dr-flags">
            <div class="dr-badges">
              <span class="dr-badge aero" data-k="aero">CM</span>
              <span class="dr-badge ers" data-k="ersMode">BAL</span>
            </div>
            <div class="dr-ersbar"><i><u data-k="ersBar"></u></i><b data-k="ersVal">100%</b></div>
          </div>
        </div>
      </div>
      <div class="dr-dmg-wrap">
        <svg class="dr-dmg-svg" viewBox="0 0 64 94" aria-label="Car damage schematic">
          <rect data-dp="front" x="14" y="4" width="36" height="8" rx="2"/>
          <rect data-dp="w0" x="5" y="18" width="9" height="19" rx="2.5"/>
          <rect data-dp="w1" x="50" y="18" width="9" height="19" rx="2.5"/>
          <polygon data-dp="floor" points="16,35 48,35 45,68 19,68"/>
          <path data-dp="body" d="M27,12 L37,12 L41,38 L39,72 L25,72 L23,38 Z"/>
          <rect data-dp="w2" x="4" y="57" width="10" height="21" rx="2.5"/>
          <rect data-dp="w3" x="50" y="57" width="10" height="21" rx="2.5"/>
          <rect data-dp="rear" x="15" y="82" width="34" height="8" rx="2"/>
        </svg>
      </div>
    </div>`;
  host.appendChild(wrap);

  const K = {};
  wrap.querySelectorAll('[data-k]').forEach((n) => { K[n.dataset.k] = n; });
  const DP = {};
  wrap.querySelectorAll('[data-dp]').forEach((n) => { DP[n.dataset.dp] = n; });
  const REV = Array.from(wrap.querySelectorAll('.dr-rev i'));
  const dmgColor = (v) => (v >= 0.8 ? '#ff3b30' : v >= 0.5 ? '#ff9500' : v >= 0.15 ? '#ffd60a' : 'rgba(255,255,255,0.22)');

  // Cached last values so zero DOM writes occur unless a value changes
  let lastSpd = -1, lastUnit = '', lastGear = '', lastRev = -1;
  let lastThr = -1, lastBrk = -1, lastErs = -1, lastErsMode = '', lastAero = -1;
  let lastDmgVer = -1, lastDmgScalar = -1;
  let lastDeltaShow = false, lastDeltaOver = false, lastDeltaLbl = '', lastDeltaVal = '';
  let lastPitShow = false, lastPitMode = '', lastPitTxt = '';
  let lastCockpit = false, lastHidden = false, lastAlignCockpit = false, lastPitWall = null;
  let lastRectX = -1, lastRectY = -1, lastRectW = -1, lastRectH = -1;

  function setPart(key, val, detached) {
    const node = DP[key];
    if (!node) return;
    const col = detached ? '#ff3b30' : dmgColor(val || 0);
    node.style.fill = col;
    node.style.stroke = detached ? '#ff3b30' : ((val || 0) >= 0.15 ? col : '');
    node.classList.toggle('det', !!detached);
  }

  function updateDamage(b) {
    const ds = b.damageState;
    if (ds && ds.parts) {
      if (ds.version === lastDmgVer) return;
      lastDmgVer = ds.version;
      const p = ds.parts, det = ds.detached || {};
      const w = p.wheels, dw = det.wheels;
      setPart('front', p.front, det.frontWing);
      setPart('rear', p.rear, det.rearWing);
      setPart('floor', p.floor, false);
      setPart('body', p.body, false);
      setPart('w0', w ? w[0] : 0, dw ? dw[0] : false);
      setPart('w1', w ? w[1] : 0, dw ? dw[1] : false);
      setPart('w2', w ? w[2] : 0, dw ? dw[2] : false);
      setPart('w3', w ? w[3] : 0, dw ? dw[3] : false);
      return;
    }
    const pct = Math.round(clamp(b.damage || 0, 0, 1) * 100);
    if (pct === lastDmgScalar) return;
    lastDmgScalar = pct;
    const col = dmgColor(b.damage || 0);
    for (const k in DP) { DP[k].style.fill = col; DP[k].classList.remove('det'); }
  }

  function alignToRect(c, isCockpit) {
    if (!c || c.width < 120 || c.height < 80) return;
    const rx = Math.round(c.x), ry = Math.round(c.y), rw = Math.round(c.width), rh = Math.round(c.height);
    if (rx === lastRectX && ry === lastRectY && rw === lastRectW && rh === lastRectH && isCockpit === lastAlignCockpit) return;
    lastRectX = rx; lastRectY = ry; lastRectW = rw; lastRectH = rh; lastAlignCockpit = isCockpit;
    const cx = Math.round(rx + rw * 0.5);
    if (isCockpit) {
      // Keep the 3D cockpit steering-wheel LCD unobstructed in center.
      K.tele.style.left = Math.round(rx + rw - 10) + 'px';
      K.tele.style.top = Math.round(ry + rh - 10) + 'px';
      K.tele.style.transform = 'translate(-100%, -100%)';
    } else {
      K.tele.style.left = cx + 'px';
      K.tele.style.top = Math.round(ry + rh - 10) + 'px';
      K.tele.style.transform = 'translate(-50%, -100%)';
    }
    K.tele.style.bottom = 'auto';
    K.tele.style.maxWidth = Math.max(220, rw - 16) + 'px';
    K.delta.style.left = cx + 'px';
    K.delta.style.top = Math.round(ry + 10) + 'px';
    K.pit.style.left = cx + 'px';
    K.pit.style.top = Math.round(ry + 48) + 'px';
  }

  function clearAlign() {
    lastRectX = -1; lastRectY = -1; lastRectW = -1; lastRectH = -1;
    K.tele.style.left = ''; K.tele.style.top = ''; K.tele.style.bottom = '';
    K.tele.style.transform = ''; K.tele.style.maxWidth = '';
    K.delta.style.left = ''; K.delta.style.top = '';
    K.pit.style.left = ''; K.pit.style.top = '';
  }

  function update(world, camera, clearRectFn, modalOpen, pitWall = false) {
    const b = world.body;
    const isCockpit = camera === 'cockpit';
    const hideTele = !!world.waiting || world.phase === 'finished' || !!b.out || !!modalOpen;
    if (hideTele !== lastHidden) {
      lastHidden = hideTele;
      K.tele.classList.toggle('is-hidden', hideTele);
    }
    if (pitWall) {
      lastPitWall = true;
      if (clearRectFn) alignToRect(clearRectFn(), isCockpit);
    } else if (lastPitWall !== false) {
      lastPitWall = false;
      clearAlign();
    }

    if (isCockpit !== lastCockpit) {
      lastCockpit = isCockpit;
      K.tele.classList.toggle('is-cockpit', isCockpit);
    }

    const mph = getUnits() === 'mph';
    const unit = mph ? 'mph' : 'km/h';
    if (unit !== lastUnit) { lastUnit = unit; K.unit.textContent = unit; }
    const spd = Math.round((b.speed || 0) * (mph ? 2.23694 : 3.6));
    if (spd !== lastSpd) { lastSpd = spd; K.spd.textContent = String(spd); }

    const g = b.gear === 0 ? 'N' : b.gear < 0 ? 'R' : String(b.gear);
    if (g !== lastGear) { lastGear = g; K.gear.textContent = g; }

    const revN = Math.max(0, Math.min(15, Math.round(clamp(((b.rpm || 0) - 9600) / (12800 - 9600), 0, 1) * 15)));
    if (revN !== lastRev) {
      lastRev = revN;
      for (let i = 0; i < 15; i++) {
        REV[i].className = i < revN ? (i < 5 ? 'on g' : i < 10 ? 'on r' : 'on b') : '';
      }
    }

    const thr = Math.round(clamp(b.throttle || 0, 0, 1) * 100);
    if (thr !== lastThr) { lastThr = thr; K.thr.style.height = thr + '%'; }
    const brk = Math.round(clamp(b.brake || 0, 0, 1) * 100);
    if (brk !== lastBrk) { lastBrk = brk; K.brk.style.height = brk + '%'; }

    const ers = Math.round(clamp(b.ers || 0, 0, 1) * 100);
    if (ers !== lastErs) { lastErs = ers; K.ersBar.style.width = ers + '%'; K.ersVal.textContent = ers + '%'; }

    const em = b.overtake ? 'ovr' : (b.energy === 'overtake' ? 'ovr' : b.energy === 'harvest' ? 'hrv' : 'bal');
    if (em !== lastErsMode) {
      lastErsMode = em;
      K.ersMode.className = 'dr-badge ers' + (em === 'ovr' ? ' ovr' : em === 'hrv' ? ' hrv' : '');
      K.ersMode.textContent = em === 'ovr' ? 'OVR' : em === 'hrv' ? 'HRV' : 'BAL';
    }

    const sm = b.aeroMode === 'SM' ? 1 : 0;
    if (sm !== lastAero) {
      lastAero = sm;
      K.aero.classList.toggle('on', !!sm);
      K.aero.textContent = sm ? 'SM' : 'CM';
    }

    // Direct read from physics body.damageState (no parallel damage state)
    updateDamage(b);

    // SC / VSC delta banner
    const showDelta = !modalOpen && (world.flag === 'sc' || world.flag === 'vsc') && world.phase === 'racing' && !b.out && !(world.pit && world.pit.active);
    if (showDelta !== lastDeltaShow) { lastDeltaShow = showDelta; K.delta.classList.toggle('on', showDelta); }
    if (showDelta) {
      const lbl = world.flag === 'sc' ? 'Safety car delta' : 'VSC delta';
      const scd = world.scDelta;
      const raw = typeof scd === 'number' ? scd : (scd && typeof scd.delta === 'number' ? scd.delta : 0);
      const d = Number.isFinite(raw) ? raw : 0;
      const over = scd && typeof scd === 'object' && typeof scd.warn === 'boolean' ? scd.warn : (d < -0.25);
      const val = (d >= 0 ? '+' : '') + d.toFixed(2) + ' s';
      if (lbl !== lastDeltaLbl) { lastDeltaLbl = lbl; K.deltaLbl.textContent = lbl; }
      if (val !== lastDeltaVal) { lastDeltaVal = val; K.deltaVal.textContent = val; }
      if (over !== lastDeltaOver) { lastDeltaOver = over; K.delta.classList.toggle('over', over); }
    }

    // Pit limiter / double-stack hold / penalty serve / stop / practice garage banner
    const pit = world.pit;
    const pq = world.practice && world.practice.cars ? world.practice.cars.get(b.id) : null;
    let pitShow = false, pitMode = '', pitTxt = '';
    if (!modalOpen && !b.out && !world.waiting && world.phase !== 'finished') {
      if (world.practiceExitActive) {
        pitShow = true;
        pitMode = 'go';
        pitTxt = 'Pit exit, limiter 80 km/h';
      } else if (pq && pq.state === 'garage') {
        if (!pitWall) {
          pitShow = true;
          pitMode = 'armed';
          pitTxt = 'In the garage, open Pit wall (Tab) to leave';
        }
      } else if (pit && pit.active) {
        pitShow = true;
        if (pit.boxHold) {
          pitMode = 'hold';
          pitTxt = 'Double stack, holding behind team-mate';
        } else if (pit.phase === 'stop') {
          pitMode = 'stop';
          const penRem = pit.penaltyRemaining || 0;
          pitTxt = penRem > 0.05 ? `Serving penalty ${penRem.toFixed(1)} s` : `Pit stop ${(pit.workElapsed || pit.stopTimer || 0).toFixed(1)} s`;
        } else if (pit.phase === 'out') {
          pitMode = 'go';
          pitTxt = 'Pit exit, limiter 80 km/h';
        } else {
          pitMode = 'in';
          pitTxt = 'Pit lane, limiter 80 km/h';
        }
      } else if (pit && pit.requested) {
        pitShow = true;
        pitMode = 'armed';
        pitTxt = pq ? 'Returning to garage this lap' : `Box this lap (${pit.selected || 'M'})`;
      }
    }
    if (pitShow !== lastPitShow) { lastPitShow = pitShow; K.pit.classList.toggle('on', pitShow); }
    if (pitShow) {
      if (pitMode !== lastPitMode) { lastPitMode = pitMode; K.pit.dataset.mode = pitMode; }
      if (pitTxt !== lastPitTxt) { lastPitTxt = pitTxt; K.pitTxt.textContent = pitTxt; }
    }
  }

  return { el: wrap, update, dispose() { wrap.remove(); } };
}

/**
 * Run a career driving session inside the manager #session container.
 * @returns {Promise<object>} SessionResult in exact manager shape (or { completed: false } if left early).
 */
export function runDriveSession(options = {}) {
  const { container, driverId, save, onSetting, onPlan, plans, autoStart, auto: optAuto, nogl, ...config } = options;
  if (!container) return Promise.reject(new Error('runDriveSession requires a container element.'));

  return new Promise((resolve, reject) => {
    const Q = new URLSearchParams(typeof location !== 'undefined' ? location.search : '');
    const isQuali = config.type === 'quali' || config.type === 'sprintQuali';
    const isPractice = config.type === 'practice';
    const isTimed = isQuali || isPractice;
    const players = (config.playerDrivers || []).slice(0, 2);
    const driversMap = config.drivers || driverById;
    const driverOf = (id) => (driversMap && driversMap[id]) || driverById[id] || { name: id || '', code: String(id || '').slice(0, 3).toUpperCase(), last: id || '' };

    let bridgeCfg;
    try {
      bridgeCfg = buildDriveConfig(config, {
        driverId,
        waitForStart: !isTimed && !(autoStart || Q.get('flying') === '1' || Q.get('auto') === '1'),
      });
    } catch (e) {
      reject(e);
      return;
    }

    const cfgSet = config.settings || {};
    const settings = {
      quality: Q.get('q') || cfgSet.quality || 'auto',
      sound: cfgSet.sound !== false && Q.get('mute') !== '1',
      units: cfgSet.units || 'kmh',
    };

    container.classList.add('rc-host', 'is-drive');
    const stage = document.createElement('div');
    stage.className = 'rc-stage';
    container.insertBefore(stage, container.firstChild);
    const loader = loaderCard(stage, config);

    let world = null;
    let view = null;
    let ui = null;
    let tele = null;
    let input = null;
    let audio = null;
    let ready = false;
    let ended = false;
    let handingBack = false;
    let paused = false;
    let camera = Q.get('cam') || 'chase';
    if (!DRIVE_CAMS.includes(camera)) camera = 'chase';
    let focus = bridgeCfg.playerDriverId;
    let raf = 0;
    let lastTs = 0;
    let manual = false;
    let autoPilot = !!(optAuto || Q.get('auto') === '1');
    let stuckT = 0;
    let finalResult = null;
    const ctlBuf = { steer: 0, throttle: 0, brake: 0, overtake: false, gearUp: false, gearDown: false, aeroToggle: false, lookBack: false, lookX: 0 };
    const frameEvents = [];

    function keepPlans() {
      if (typeof onPlan !== 'function' || !world) return;
      const out = {};
      for (const id of players) {
        const c = world.cars.find((x) => x.id === id);
        if (c && Array.isArray(c.planStints) && c.planStints.length) out[id] = c.planStints.map((s) => ({ compound: s.compound, laps: s.laps }));
      }
      try { onPlan(out); } catch (e) { console.warn('[drive-session] onPlan failed', e); }
    }

    function applyInitialPlans() {
      if (!plans || !world) return;
      for (const id of players) {
        const p = plans[id];
        if (Array.isArray(p) && p.length) world.command({ type: 'plan', driverId: id, stints: p });
      }
    }

    function setPaused(on) {
      const next = !!on;
      if (next === paused) return;
      paused = next;
      if (input) input.release();
      if (audio) {
        try { if (paused) audio.pause(); else audio.resume(); } catch (e) { /* ignore */ }
      }
      lastTs = 0;
    }

    function computeResult(completed = true) {
      if (finalResult && completed) return finalResult;
      if (!world) return { type: config.type, circuitId: config.circuitId, completed: false, classification: [] };
      if (isPractice) {
        const pBridge = typeof world.getPracticeBridgeState === 'function' ? world.getPracticeBridgeState() : { cars: [], playerDriverId: bridgeCfg.playerDriverId };
        const ps = world.practice;
        const res = completed && ps && !ps.done
          ? simulatePracticeRemainder(pBridge, config, { weatherLine: world.weather.wet, difficulty: bridgeCfg.difficulty })
          : buildPracticeResult(pBridge, config, { completed });
        if (completed) finalResult = res;
        return res;
      }
      if (isQuali) {
        const qBridge = typeof world.getQualiBridgeState === 'function' ? world.getQualiBridgeState() : { segments: [], playerDriverId: bridgeCfg.playerDriverId };
        const qs = world.quali;
        const res = completed && qs && !qs.done
          ? simulateQualiRemainder(qBridge, config, { weatherLine: world.weather.wet, difficulty: bridgeCfg.difficulty })
          : buildQualiResult(qBridge, config, { completed });
        if (completed) finalResult = res;
        return res;
      }
      const res = buildRaceResult(world.getCareerSnapshot(), config, { completed });
      if (completed) finalResult = res;
      return res;
    }

    function triggerRetire(reason = 'Retired') {
      if (ended || handingBack || !world) return;
      if (isPractice) {
        const pBridge = typeof world.getPracticeBridgeState === 'function' ? world.getPracticeBridgeState() : { cars: [], playerDriverId: bridgeCfg.playerDriverId, events: [] };
        finalResult = simulatePracticeRemainder(pBridge, config, { weatherLine: world.weather.wet, difficulty: bridgeCfg.difficulty });
        if (world.practice) { world.practice.done = true; world.practice.clock = 0; }
        world.phase = 'finished';
        if (ui) { ui.update(frameSnap()); ui.showResults(); }
        return;
      }
      if (isQuali) {
        const qBridge = typeof world.getQualiBridgeState === 'function' ? world.getQualiBridgeState() : { segments: [], playerDriverId: bridgeCfg.playerDriverId, events: [] };
        qBridge.events = qBridge.events || [];
        qBridge.events.push({ lap: 0, type: 'retire', driverId: bridgeCfg.playerDriverId, text: `${driverOf(bridgeCfg.playerDriverId).name} retired from qualifying (${reason}).` });
        finalResult = simulateQualiRemainder(qBridge, config, { weatherLine: world.weather.wet, difficulty: bridgeCfg.difficulty });
        if (world.quali) world.quali.done = true;
        world.phase = 'finished';
        if (ui) { ui.update(frameSnap()); ui.showResults(); }
        return;
      }
      if (!world.body.out && typeof world.retirePlayer === 'function') world.retirePlayer(reason);
      finalResult = simulateRaceRemainder(world.getCareerSnapshot(), config, {
        playerRetired: { driverId: bridgeCfg.playerDriverId, reason },
      });
      world.phase = 'finished';
      if (ui) { ui.update(frameSnap()); ui.showResults(); }
    }

    function triggerHandBack() {
      if (ended || handingBack || !world) return;
      handingBack = true;
      let race;
      try {
        race = createRace({ ...config, live: true });
        hydrateWatchedRace(race, world, config);
      } catch (e) {
        handingBack = false;
        console.error('[drive-session] hand-back hydration failed:', e);
        return;
      }
      cleanup();
      // Let WebGL context and GPU buffers release for one macro-task before mounting watched 3D broadcast view
      setTimeout(() => {
        runSession({
          ...options,
          autoStart: true,
          initialRace: race,
        }).then(resolve, reject);
      }, 0);
    }

    function endSession(completed) {
      if (ended) return;
      let res;
      try {
        res = completed ? (finalResult || computeResult(true)) : computeResult(false);
        if (!completed) res.completed = false;
      } catch (e) {
        res = { type: config.type, circuitId: config.circuitId, completed: false, classification: [] };
      }
      cleanup();
      resolve(res);
    }

    // Zero-allocation snapshot wrapper: reuses world.snapshot() object directly
    function frameSnap() {
      if (!world) return null;
      const snap = world.snapshot();
      snap.speed = 1;
      snap.paused = paused || !ready;
      snap.waiting = !!world.waiting;
      snap.focus = focus || bridgeCfg.playerDriverId;
      snap.camera = (view && view.camera) || camera;
      return snap;
    }

    const api = {
      command: (cmd) => {
        if (!world || !cmd) return { ok: false, text: 'Session not ready.' };
        let r;
        try { r = world.command(cmd); } catch (e) { console.error('[drive-session] command', cmd, e); return { ok: false, text: 'That call could not be made.' }; }
        if ((r === true || (r && r.ok === true)) && cmd.type === 'plan' && world.waiting) keepPlans();
        if (isPractice && cmd.type === 'sendOut' && cmd.driverId === bridgeCfg.playerDriverId && (r === true || (r && r.ok === true)) && ui) {
          ui.setPitWall(false);
        }
        if (ui && ready) ui.refresh();
        return r;
      },
      start: () => {
        if (!world || !ready || !world.waiting) return false;
        const ok = world.startRace();
        paused = false;
        if (ui) ui.refresh();
        return ok;
      },
      setSpeed: () => 1,
      pause: () => setPaused(true),
      resume: () => setPaused(false),
      focus: (id) => { focus = id || bridgeCfg.playerDriverId; },
      camera: (name) => {
        const next = DRIVE_CAMS.includes(name) ? name : camera;
        camera = next;
        if (view && typeof view.setCamera === 'function') {
          const got = view.setCamera(next);
          if (typeof got === 'string') camera = got;
        }
        return camera;
      },
      result: () => computeResult(true),
      finish: () => endSession(true),
      quit: () => endSession(false),
      handBack: () => triggerHandBack(),
      retire: (reason) => triggerRetire(reason || 'Retired'),
      finishSegment: () => {
        if (isPractice && world && world.finishPracticeSession) {
          world.finishPracticeSession();
          if (ui && ready) ui.refresh();
        } else if (world && world.finishQualiSegment) {
          world.finishQualiSegment();
          if (ui && ready) ui.refresh();
        }
      },
      toggleAuto: (v) => { autoPilot = v == null ? !autoPilot : !!v; return autoPilot; },
      strategy: STRAT,
      settings,
      set: (key, value) => {
        let got = value;
        if (key === 'quality') {
          settings.quality = value;
          if (view && typeof view.setQuality === 'function') { got = view.setQuality(value); if (view.resize) view.resize(); }
        } else if (key === 'sound') {
          settings.sound = value = !!value;
          if (audio && !value) { try { audio.pause(); } catch (e) { /* ignore */ } }
        } else {
          settings[key] = value;
        }
        if (typeof onSetting === 'function') {
          try { onSetting(key, value); } catch (e) { console.warn('[drive-session] onSetting failed', e); }
        }
        return got;
      },
    };
    if (typeof save === 'function') api.save = save;

    const driveHooks = {
      playerId: bridgeCfg.playerDriverId,
      initialCamera: camera,
      onHandBack: () => triggerHandBack(),
      onRetire: () => triggerRetire('Retired'),
      onHudMode: (isPitWall) => {
        if (view && view.resize) view.resize();
        if (tele && ready && world) {
          tele.update(world, (view && view.camera) || camera, ui ? ui.clearRect : null, !!(ui && ui.modal), !!isPitWall);
        }
      },
      getAssists: () => (world && world.body && world.body.assists) || {},
      setAssist: (k, v) => {
        if (!world || !world.body || !world.body.assists) return;
        world.body.assists[k] = v;
      },
      getUnits: () => settings.units,
      setUnits: (u) => {
        settings.units = u === 'mph' ? 'mph' : 'kmh';
        if (typeof onSetting === 'function') {
          try { onSetting('units', settings.units); } catch (e) { /* ignore */ }
        }
      },
    };

    // ------------------------------------------------------------ Sound helper
    function stepSound(dt, events) {
      if (!audio || !settings.sound || !world) return;
      if (typeof audio.updateSession === 'function') {
        try { audio.updateSession(dt, world, view, events); } catch (e) { /* ignore */ }
      }
    }

    // ------------------------------------------------------------ Step logic
    function stepSim(dt) {
      if (ended || !ready || !world || paused) return;
      if (world.waiting) return;
      const modalOpen = !!(ui && ui.modal);
      let ctl = input && !modalOpen ? input.read(dt, world.body.speed) : (ctlBuf.steer = 0, ctlBuf.throttle = 0, ctlBuf.brake = 0, ctlBuf.overtake = false, ctlBuf.gearUp = false, ctlBuf.gearDown = false, ctlBuf.aeroToggle = false, ctlBuf);
      // Looking around is a camera matter: it also works in the pit box and on autopilot, and never while a dialog is open.
      ctlBuf.lookBack = ctl !== ctlBuf && !!ctl.lookBack; ctlBuf.lookX = ctl !== ctlBuf ? (ctl.lookX || 0) : 0;
      const pit = world.pit;
      const pitChoose = !!(pit && pit.canChoose);

      if (input && !modalOpen) {
        for (const act of input.actions()) {
          if (act === 'pause') {
            if (ui) ui.openMenu();
            return;
          }
          if (act === 'camera' && view) {
            camera = view.nextCamera();
          } else if (act === 'pitwall' && ui) {
            ui.setPitWall(!ui.pitWall);
          } else if (act === 'pit' && pit && !isQuali) {
            const req = !pit.requested;
            api.command(req
              ? { type: 'box', driverId: bridgeCfg.playerDriverId, compound: pit.selected || 'M', when: 'now' }
              : { type: 'cancelBox', driverId: bridgeCfg.playerDriverId });
          } else if (pitChoose && (act === 'left' || act === 'pitPrev')) {
            pit.selectDelta(-1);
          } else if (pitChoose && (act === 'right' || act === 'pitNext')) {
            pit.selectDelta(1);
          } else if (pitChoose && (act === 'pitConfirm' || act === 'overtake')) {
            pit.confirmSelection();
          } else if (pitChoose && act.startsWith('pit') && act.length === 4) {
            const c = COMPOUND_ORDER[+act[3] - 1];
            if (c) pit.selectCompound(c);
          } else if (act === 'reset') {
            world.resetPlayer();
          } else if (act === 'auto') {
            autoPilot = !autoPilot;
          } else if (act === 'mirror' && view && view.toggles) {
            view.toggles.mirrors = !view.toggles.mirrors;
          }
        }
      }

      const inPracticeGarage = isPractice && !!(world.practice && world.practice.cars && (world.practice.cars.get(bridgeCfg.playerDriverId) || {}).state === 'garage');
      if ((pit && pit.active) || inPracticeGarage || world.practiceExitActive) {
        ctlBuf.steer = 0; ctlBuf.throttle = 0; ctlBuf.brake = 0;
        ctlBuf.overtake = false; ctlBuf.gearUp = false; ctlBuf.gearDown = false; ctlBuf.aeroToggle = false;
        ctl = ctlBuf;
        stuckT = 0;
      } else if (autoPilot) {
        const a = world.autoControls(0.97);
        ctlBuf.steer = a.steer || 0;
        ctlBuf.throttle = a.throttle || 0;
        ctlBuf.brake = a.brake || 0;
        ctlBuf.overtake = !!a.overtake;
        ctlBuf.gearUp = false;
        ctlBuf.gearDown = false;
        ctlBuf.aeroToggle = false;
        ctl = ctlBuf;
        stuckT = world.phase === 'racing' && world.body.speed < 1.5 ? stuckT + dt : 0;
        if (stuckT > 3) { stuckT = 0; world.resetPlayer(); }
      } else if (ctl !== ctlBuf) {
        ctlBuf.steer = ctl.steer || 0;
        ctlBuf.throttle = ctl.throttle || 0;
        ctlBuf.brake = ctl.brake || 0;
        ctlBuf.overtake = !!ctl.overtake;
        ctlBuf.gearUp = !!ctl.gearUp;
        ctlBuf.gearDown = !!ctl.gearDown;
        ctlBuf.aeroToggle = !!ctl.aeroToggle;
        ctl = ctlBuf;
      }

      world.step(dt, ctl);
      if (input && input.pollRumble) input.pollRumble(world.body);
      const events = world.drain();
      for (let i = 0; i < events.length; i++) {
        const e = events[i];
        frameEvents.push(e);
        if (view && view.event) view.event(e);
        if (e.type === 'finish' && !finalResult) {
          computeResult(true);
        } else if (e.type === 'retire' && !finalResult) {
          triggerRetire(e.reason || 'Accident');
        } else if (e.type === 'garage' && isPractice && ui && !ui.modal && world.phase !== 'finished') {
          ui.setPitWall(true);
        }
      }
      if (world.body.out && !finalResult && world.phase !== 'finished') {
        triggerRetire(world.body.reason || 'Accident');
      }
    }

    function frame(now) {
      if (ended) return;
      raf = requestAnimationFrame(frame);
      if (view && view.perf && view.perf.meter) view.perf.meter.beginFrame(now);
      const dt = lastTs ? Math.min(0.08, Math.max(0, (now - lastTs) / 1000)) : 1 / 60;
      lastTs = now;

      frameEvents.length = 0;
      if (!manual && ready && !paused && !world.waiting) {
        let rem = dt;
        while (rem > 1e-6 && !paused && !ended) {
          const h = Math.min(MAX_STEP, rem);
          stepSim(h);
          rem -= h;
        }
      } else if (!manual && input && ui && ui.modal === 'menu') {
        input.read(0, 0);
        for (const act of input.actions()) {
          if (act === 'pause') ui.openMenu();
        }
      }

      if (view && ready && !ended) {
        view.update(dt, { paused: paused || !!world.waiting, ctl: ctlBuf });
        if (!window.__skipRender) view.render();
      }
      if (ready && !ended) {
        const snap = frameSnap();
        if (ui) ui.update(snap);
        if (tele) tele.update(world, (view && view.camera) || camera, ui ? ui.clearRect : null, !!(ui && ui.modal), !!(ui && ui.pitWall));
      }
      if (!paused && !manual && !ended) stepSound(dt, frameEvents);
    }

    // ------------------------------------------------------------ Cleanup & hooks
    const oldHooks = {
      text: window.render_game_to_text,
      adv: window.advanceTime,
      fm: window.__fm,
    };
    const onResize = () => { if (view && view.resize) view.resize(); };
    const onVis = () => {
      if (document.hidden && ready && !paused && !ended && !manual && !world.waiting && ui && !ui.modal) {
        ui.openMenu();
      }
    };
    window.addEventListener('resize', onResize);
    document.addEventListener('visibilitychange', onVis);

    function cleanup() {
      if (ended) return;
      ended = true;
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onVis);
      if (audio) { try { audio.stopSession(); } catch (e) { /* ignore */ } }
      if (tele) { try { tele.dispose(); } catch (e) { /* ignore */ } }
      if (ui) { try { ui.dispose(); } catch (e) { /* ignore */ } }
      if (input) { try { input.dispose(); } catch (e) { /* ignore */ } }
      if (view) { try { view.dispose(); } catch (e) { /* ignore */ } }
      if (world && world.dispose) { try { world.dispose(); } catch (e) { /* ignore */ } }
      stage.remove();
      container.classList.remove('rc-host', 'is-drive');
      delete container.dataset.driveHud;
      window.render_game_to_text = oldHooks.text;
      window.advanceTime = oldHooks.adv;
      window.__fm = oldHooks.fm;
    }

    // Standard qa_engineer + manager test hooks
    const raceAdapter = {
      snapshot: () => (world ? world.snapshot() : null),
      command: (cmd) => api.command(cmd),
      result: () => api.result(),
    };

    window.render_game_to_text = () => {
      const s = world ? frameSnap() : null;
      const b = world && world.body;
      const ds = b && b.damageState;
      const order = s ? s.cars.filter((c) => !c.out).sort((a, b2) => a.pos - b2.pos).slice(0, 10).map((c) => c.driverId) : [];
      const playerCards = s ? players.map((id) => {
        const c = s.cars.find((x) => x.driverId === id);
        return c ? {
          driverId: id, pos: c.pos, lap: c.lap, out: !!c.out, inPit: !!c.inPit,
          tyre: c.tyre && c.tyre.compound, wear: c.tyre ? Math.round((c.tyre.wear || 0) * 100) : 0,
          pace: c.pace, energy: c.energy, auto: !!c.auto, box: c.box || null, stops: c.stops || 0,
          damage: Math.round((c.damage || 0) * 100), penalty: c.penalty || 0,
        } : null;
      }).filter(Boolean) : [];
      return JSON.stringify({
        screen: 'drive_session',
        mode: 'drive',
        driving: true,
        type: config.type,
        circuit: config.circuitId,
        ready,
        paused,
        waiting: !!(world && world.waiting),
        modal: ui ? ui.modal : null,
        hudMode: ui ? (ui.pitWall ? 'pitwall' : 'drive') : null,
        view: view ? (view.flat ? 'flat' : '3d') : null,
        camera: (view && view.camera) || camera,
        focus: focus || bridgeCfg.playerDriverId,
        drivenDriverId: bridgeCfg.playerDriverId,
        phase: s ? s.phase : 'loading',
        flag: s ? s.flag : 'green',
        lights: s ? s.lights : 0,
        t: s ? s.t : 0,
        lap: s ? s.lap : 0,
        totalLaps: s ? s.totalLaps : null,
        speed: 1,
        teamOrder: s ? s.teamOrder : 'free',
        sc: world && world.sc ? { out: !!world.sc.out, phase: world.sc.phase, s: Math.round(world.sc.s || 0) } : null,
        order,
        players: playerCards,
        player: b ? {
          driverId: b.id,
          teamId: b.teamId,
          speedKmh: Math.round((b.speed || 0) * 3.6),
          gear: b.gear,
          compound: b.tyres.compound,
          wear: Math.round((b.tyreWear || 0) * 100),
          ers: Math.round((b.ers || 0) * 100),
          energy: b.energy || 'balanced',
          aero: b.aeroMode || 'CM',
          stops: b.stops || 0,
          damage: Math.round((b.damage || 0) * 100),
          damageParts: ds && ds.parts ? {
            front: Math.round((ds.parts.front || 0) * 100),
            rear: Math.round((ds.parts.rear || 0) * 100),
            floor: Math.round((ds.parts.floor || 0) * 100),
            body: Math.round((ds.parts.body || 0) * 100),
            wheels: Array.isArray(ds.parts.wheels) ? ds.parts.wheels.map((v) => Math.round((v || 0) * 100)) : [0, 0, 0, 0],
          } : null,
          out: !!b.out,
          penalty: b.penalty || 0,
          pitRequested: !!(world.pit && world.pit.requested),
          inPit: !!(world.pit && world.pit.active),
          practice: isPractice && world.practice && world.practice.cars && world.practice.cars.get(b.id) ? (() => {
            const pc = world.practice.cars.get(b.id);
            return {
              state: pc.state,
              programme: pc.programme,
              fuelLaps: pc.fuelLaps,
              laps: pc.laps,
              cleanLaps: pc.cleanLaps,
              best: pc.best,
              prep: pc.prep ? { ...pc.prep } : null,
            };
          })() : null,
        } : null,
        session: s ? s.session : null,
        weather: s ? s.weather : null,
        resultReady: !!finalResult,
      });
    };

    window.advanceTime = (ms) => {
      manual = true;
      let rem = Math.max(0, Number(ms) || 0) / 1000;
      const effPaused = paused || !!(world && world.waiting);
      if (rem <= 1e-6) {
        if (view && ready && !ended) {
          view.update(0, { paused: effPaused, ctl: ctlBuf });
          if (!window.__skipRender) view.render();
        }
      } else {
        while (rem > 1e-6 && !ended && ready) {
          const h = Math.min(MAX_STEP, rem);
          if (!effPaused && !paused) stepSim(h);
          if (view && !ended) view.update(h, { paused: paused || !!(world && world.waiting), ctl: ctlBuf });
          rem -= h;
        }
        if (view && ready && !ended && !window.__skipRender) view.render();
      }
      if (ready && !ended) {
        const snap = frameSnap();
        if (ui) { ui.update(snap); ui.refresh(); }
        if (tele) tele.update(world, (view && view.camera) || camera, ui ? ui.clearRect : null, !!(ui && ui.modal), !!(ui && ui.pitWall));
      }
    };

    const fm = (window.__fm = {
      mode: 'drive',
      drivenDriverId: bridgeCfg.playerDriverId,
      config,
      bridgeCfg,
      race: raceAdapter,
      api,
      snapshot: frameSnap,
      get speed() { return 1; },
      get world() { return world; },
      get view() { return view; },
      get ui() { return ui; },
      get input() { return input; },
      get ready() { return ready; },
      get paused() { return paused; },
      get waiting() { return !!(world && world.waiting); },
      get manual() { return manual; },
      set manual(v) { manual = !!v; },
    });
    void fm;

    // ------------------------------------------------------------ Async bootstrap
    (async () => {
      try {
        await ensureDriveStyles();
        if (ended) return;

        if (settings.sound) {
          loader.setProgress(16, 'Loading sound');
          try {
            const m = await retryImport('./audio/index.js', import.meta.url);
            audio = m.driveAudio;
            if (audio) {
              await Promise.resolve(audio.init()).catch(() => {});
              audio.preload('drive');
              if (audio.music) audio.music(null);
            }
          } catch (e) {
            audio = null;
          }
        }
        if (ended) return;

        if (Q.get('rapier') !== '0') {
          loader.setProgress(32, 'Starting physics engine');
          await initRapier();
        }
        if (ended) return;

        loader.setProgress(48, 'Building circuit');
        world = createWorld({
          ...bridgeCfg.worldOpts,
          useRapier: Q.get('rapier') !== '0',
          standingStart: !isTimed && Q.get('flying') !== '1',
        });
        applyInitialPlans();

        const wantFlat = !!(nogl || Q.get('nogl') === '1');
        if (wantFlat) {
          view = createDriveFlatView(stage, world, config);
        } else {
          try {
            const { createDriveView } = await retryImport('./view.js', import.meta.url);
            view = await createDriveView(stage, world, {
              quality: settings.quality,
              camera,
              teams: config.teams || null,
              drivers: config.drivers || null,
              warmup: Q.get('warmup') !== '0',
              onProgress: (p) => {
                if (ended) return;
                const frac = p && typeof p.progress === 'number'
                  ? Math.max(0, Math.min(1, p.progress))
                  : (p && typeof p.pct === 'number' ? Math.max(0, Math.min(1, p.pct > 1 ? p.pct / 100 : p.pct)) : null);
                const pct = frac != null ? Math.round(50 + frac * 48) : 72;
                loader.setProgress(pct, p && p.detail ? 'Warming up: ' + p.detail : 'Preparing 3D view');
              },
            });
          } catch (e) {
            console.warn('[drive-session] 3D view unavailable, using overhead view:', e && e.message);
            view = createDriveFlatView(stage, world, config);
          }
        }
        if (ended) {
          try { if (view) view.dispose(); } catch (e) { /* ignore */ }
          try { if (world && world.dispose) world.dispose(); } catch (e) { /* ignore */ }
          return;
        }

        // the camera buttons follow what the view can show: the cockpit camera exists only with the driver in it
        if (view && Array.isArray(view.cameras)) {
          driveHooks.cameras = view.cameras.slice();
          if (!view.cameras.includes(camera)) camera = typeof view.camera === 'string' && view.cameras.includes(view.camera) ? view.camera : 'chase';
          driveHooks.initialCamera = camera;
        }
        ui = createRaceUI(container, { config, api, drive: driveHooks });
        tele = createDriveTelemetry(ui.stageFx || ui.el, () => settings.units);
        input = createInput(window);

        loader.remove();
        ready = true;

        const snap0 = frameSnap();
        ui.update(snap0);
        if (isPractice) {
          ui.setPitWall(true);
          ui.update(frameSnap());
        }
        if (view && view.resize) view.resize();
        tele.update(world, (view && view.camera) || camera, ui.clearRect, !!(ui && ui.modal), !!(ui && ui.pitWall));
        if (view) {
          view.update(0, { paused: !!world.waiting, ctl: ctlBuf });
          if (!window.__skipRender) view.render();
        }

        lastTs = performance.now();
        raf = requestAnimationFrame(frame);
      } catch (e) {
        if (!ended) {
          cleanup();
          reject(e);
        }
      }
    })();
  });
}

export default { runDriveSession };
