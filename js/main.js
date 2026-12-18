// F1 Manager 26 boot (fm_shell_builder / boot_engineer).
// Loads the engine, screens, and title 3D showroom in parallel behind #boot,
// compiles shaders asynchronously via KHR_parallel_shader_compile, renders >= 2 complete frames
// before revealing title + 3D together, and preloads secondary 3D views (Driver, Helmet,
// Team Wear, Garage, Paddock) in background idle slices after reveal.
import { retryImport } from './retry-import.js';
import { createShell, loadScreens, SCREEN_MODULES } from './ui/shell.js';
import { h, mount, getScreen, teamInfo } from './ui/kit.js';

const optional = async (p) => { try { return await retryImport(p, import.meta.url); } catch (e) { console.error('[boot] module failed:', p, e); return null; } };
const q = (() => { try { return new URLSearchParams(location.search); } catch (e) { return new URLSearchParams(); } })();
const glEnabled = q.get('nogl') !== '1';

function peekSavedTeamId() {
  try {
    const raw = localStorage.getItem('f1m26:index');
    if (!raw) return 'ferrari';
    const list = JSON.parse(raw);
    if (!Array.isArray(list) || !list.length) return 'ferrari';
    const resumeReq = q.get('resume');
    const target = (resumeReq && resumeReq !== '1' && list.find((s) => s && s.id === resumeReq)) || list[0];
    return (target && target.teamId) || 'ferrari';
  } catch (_) {
    return 'ferrari';
  }
}

// ---------- boot overlay & monotonic progress controller ----------
const bootEl = document.getElementById('boot');
const meterEl = bootEl && bootEl.querySelector('[role="progressbar"]');
const barEl = bootEl && bootEl.querySelector('.boot-bar > i');
const phaseEl = bootEl && bootEl.querySelector('.boot-phase');
const pctEl = bootEl && bootEl.querySelector('.boot-pct');

let highPct = bootEl ? Math.max(0, Number(bootEl.dataset.progress || 0)) : 0;
function setBootProgress(pct, phaseText) {
  const next = Number.isFinite(pct) ? Math.min(100, pct) : highPct;
  const advanced = next >= highPct;
  const clamped = Math.max(highPct, next);
  highPct = clamped;
  if (bootEl) bootEl.dataset.progress = clamped.toFixed(1);
  if (barEl) barEl.style.width = `${clamped.toFixed(1)}%`;
  if (meterEl) meterEl.setAttribute('aria-valuenow', String(Math.round(clamped)));
  if (pctEl) pctEl.textContent = `${Math.round(clamped)}%`;
  if (phaseText && phaseEl && (advanced || clamped >= 100)) phaseEl.textContent = phaseText;
}

function showBootFailure(message = 'The game did not finish downloading. Check the connection and try again.') {
  const host = bootEl || document.getElementById('app');
  if (!host) return;
  mount(host,
    h('div.boot-mark', 'F1 Manager ', h('i', '26')),
    h('p.boot-error', message),
    h('p', h('button.boot-reload', { type: 'button', onClick: () => location.reload() }, 'Reload')),
  );
}

function dismissBoot() {
  document.documentElement.removeAttribute('data-boot');
  if (!bootEl) return;
  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduced) {
    bootEl.remove();
    return;
  }
  bootEl.classList.add('boot-out');
  let removed = false;
  const onEnd = (e) => {
    if (e.target === bootEl && e.propertyName === 'opacity') finish();
  };
  const finish = () => {
    if (removed) return;
    removed = true;
    bootEl.removeEventListener('transitionend', onEnd);
    bootEl.remove();
  };
  bootEl.addEventListener('transitionend', onEnd);
  setTimeout(finish, 360);
}

setBootProgress(2, 'Loading game modules');

// Create the shell immediately so the 3D showroom can begin downloading & preparing
// in parallel with the 23 screen modules and manager engine instead of waiting sequentially.
const shell = createShell({ gl: glEnabled });
const initialBootTeamId = peekSavedTeamId();

// ---------- parallel module + screen + 3D showroom loading ----------
let coreLoaded = 0;
const CORE_COUNT = glEnabled ? 5 : 3;
let screensDone = 0;
const SCREENS_TOTAL = SCREEN_MODULES.length;
function bumpModuleProgress() {
  const frac = (coreLoaded + screensDone) / Math.max(1, CORE_COUNT + SCREENS_TOTAL);
  setBootProgress(2 + frac * 12, 'Loading game modules');
}
const trackCore = (p) => p.finally(() => { coreLoaded += 1; bumpModuleProgress(); });

const gameP = trackCore(optional('./mgr/game.js'));
const servicesP = trackCore(optional('./mgr/services.js'));
const cloudP = trackCore(optional('./cloud.js'));
const showroomModP = glEnabled ? trackCore(retryImport('./showroom.js', import.meta.url)) : Promise.resolve(null);
const qualityModP = glEnabled ? trackCore(optional('./scenery/quality.js')) : Promise.resolve(null);
const loadersModP = glEnabled ? optional('./drive/perf/loaders.js') : Promise.resolve(null);
const kit2dModP = glEnabled ? optional('./kit2d.js') : Promise.resolve(null);
const figureStageModP = glEnabled ? optional('./figure-stage.js') : Promise.resolve(null);

const screensP = loadScreens(undefined, (done) => {
  screensDone = done;
  bumpModuleProgress();
});

// Prime kit2d's lazy figure-stage bridge with zero WebGL/shader work so entering Team Wear,
// Garage, or Paddock executes renderFigure3D in a single microtask (zero empty flash).
if (glEnabled) {
  Promise.all([kit2dModP, figureStageModP]).then(([kitMod]) => {
    if (kitMod && typeof kitMod.renderTeamWear === 'function') {
      const primeCanvas = document.createElement('canvas');
      primeCanvas.width = 2;
      primeCanvas.height = 2;
      kitMod.renderTeamWear(primeCanvas, {}, { __primeOnly: true }).catch(() => {});
    }
  }).catch(() => {});
}

// Wire real byte progress from the asset loader as soon as loaders.js is available.
const smallViewport = Math.min(innerWidth, innerHeight) < 500;
const expectedBytes = smallViewport ? 8_000_000 : 18_500_000;
let assetProgressUnsub = false;
let loadersModRef = null;
const loadersReadyP = loadersModP.then((mod) => {
  loadersModRef = mod;
  if (!mod || assetProgressUnsub) return mod;
  if (typeof mod.beginAssetLoad === 'function') mod.beginAssetLoad('Loading 3D showroom');
  if (typeof mod.setAssetProgressListener === 'function') {
    mod.setAssetProgressListener((snap) => {
      if (assetProgressUnsub || !snap) return;
      const loadedB = Math.max(0, Number(snap.loadedBytes) || 0);
      const totalB = Math.max(0, Number(snap.totalBytes) || 0);
      const doneItems = Math.max(0, Number(snap.loadedItems) || 0);
      const totalItems = Math.max(0, Number(snap.totalItems) || 0);
      if (loadedB <= 0 && doneItems <= 0 && totalItems <= 0) return;
      const denom = Math.max(expectedBytes, totalB, 1);
      const byteFrac = Math.min(1, loadedB / denom);
      const itemFrac = totalItems > 0 ? doneItems / Math.max(totalItems, 6) : 0;
      const frac = Math.min(0.98, Math.max(byteFrac, itemFrac * 0.25));
      setBootProgress(16 + frac * 36, 'Loading 3D models and textures');
    });
  }
  return mod;
});

// Fine-grained additive per-item progress mapping across pipelined downloads, car/cockpit/driver build,
// parallel shader compilation, and initial rendered frames (smoothly monotonic in any arrival order).
const PIPELINE_WEIGHTS = {
  'asset-car': [11, 'Car geometry ready'],
  'asset-wheel': [6, 'Steering wheel assets ready'],
  'asset-logos': [8, 'Team liveries ready'],
  'asset-driver': [9, 'Driver assets ready'],
  'cockpit-materials': [7, 'Cockpit materials ready'],
  'wheel-built': [6, 'Steering wheel built'],
  'car-built': [11, 'Car livery built'],
};
const seenPipelineSteps = new Set();
let pipelineWeightDone = 0;
const PIPELINE_TOTAL_WEIGHT = Object.values(PIPELINE_WEIGHTS).reduce((s, [w]) => s + w, 0);
const onShowroomBootStep = (step) => {
  if (step === 'env-ready') {
    setBootProgress(16, 'Loading 3D showroom');
  } else if (PIPELINE_WEIGHTS[step]) {
    if (!seenPipelineSteps.has(step)) {
      seenPipelineSteps.add(step);
      pipelineWeightDone += PIPELINE_WEIGHTS[step][0];
    }
    const pct = 18 + (pipelineWeightDone / Math.max(1, PIPELINE_TOTAL_WEIGHT)) * 54;
    setBootProgress(pct, PIPELINE_WEIGHTS[step][1]);
  } else if (step === 'assets-done') {
    setBootProgress(73, 'Seating driver');
  } else if (step === 'driver-built') {
    setBootProgress(76, 'Applying driver livery');
  } else if (step === 'driver-livery-done') {
    setBootProgress(78, 'Preparing shaders');
  } else if (step === 'build-done') {
    setBootProgress(79, 'Compiling shaders');
  } else if (step === 'compile-start') {
    setBootProgress(81, 'Compiling reflections and shaders');
  } else if (step === 'compile-mirror-done') {
    setBootProgress(88, 'Compiling showroom shaders');
  } else if (step === 'compile-main-done') {
    setBootProgress(94, 'Warming scene');
  } else if (step === 'compile-done') {
    setBootProgress(96, 'Rendering showroom');
  } else if (step === 'frames-start') {
    setBootProgress(97, 'Rendering showroom');
  } else if (step === 'frames-done') {
    setBootProgress(99, 'Ready');
  }
};

// Launch 3D showroom boot IMMEDIATELY as soon as showroom.js + quality.js + loaders.js load,
// running fully in parallel with screensP, gameP, servicesP, and cloudP.
const bootStageP = (async () => {
  const [showroomMod, qualityMod] = await Promise.all([showroomModP, qualityModP, loadersReadyP]);
  if (!glEnabled) setBootProgress(60, 'Preparing title screen');
  return shell.showroom.prepareBoot(
    { teamId: initialBootTeamId, view: 'car' },
    { screen: 'title', modules: { showroomMod, qualityMod }, onStep: onShowroomBootStep, minFrames: 2 },
  );
})();

let bootStage = null;
let game = null;
let services = null;
let cloud = null;
let report = null;
try {
  [bootStage, game, services, cloud, report] = await Promise.all([
    bootStageP,
    gameP,
    servicesP,
    cloudP,
    screensP,
  ]);
} catch (err) {
  assetProgressUnsub = true;
  if (loadersModRef && typeof loadersModRef.setAssetProgressListener === 'function') {
    loadersModRef.setAssetProgressListener(null);
  }
  console.error('[boot] 3D showroom boot failed:', err);
  showBootFailure('The game did not finish downloading. Check the connection and try again.');
  throw err;
} finally {
  assetProgressUnsub = true;
  if (loadersModRef && typeof loadersModRef.setAssetProgressListener === 'function') {
    loadersModRef.setAssetProgressListener(null);
  }
}

if (!game || !game.newGame) {
  showBootFailure('The game engine did not load. Check the connection and reload the page.');
  throw new Error('game engine missing');
}

shell.setModules({ game, services, cloud });
const saves = cloud && cloud.saves ? cloud.saves : null;

// ---------- saving ----------
const DOT = { saved: 'saved', saving: 'saving', unsaved: 'dirty', offline: 'offline', none: 'none' };
function saveStatus() {
  if (!saves) return { status: 'offline', label: 'Saving is off', title: 'Saving is not available. Download a save file from the Saves screen.', code: null };
  const s = saves.status();
  const title = s.state === 'saved' ? (saves.persistent === false ? 'Kept for this tab only: this preview has no browser storage. Download a save file to keep the career.' : 'Saved on this device.')
    : s.state === 'saving' ? 'Saving.'
      : s.state === 'unsaved' ? 'Changes are saved a moment after you make them.'
        : s.state === 'offline' ? (s.error || 'The career could not be saved. Download a save file from the Saves screen to be safe.') : '';
  return { status: DOT[s.state] || 'none', label: s.label, title, code: s.code, raw: s };
}
if (saves) saves.init({ getState: () => shell.state || null, onChange: () => shell.refreshSave() });
shell.hooks.save = {
  status: saveStatus,
  async now() {
    if (!shell.state) return { ok: false, message: 'There is no career to save.' };
    if (!saves) return { ok: false, message: 'Saving is not available. Use Download on the Saves screen.' };
    const r = await saves.saveNow();
    return r && r.ok ? { ok: true, code: r.code } : { ok: false, message: (r && r.message) || 'The save did not go through. Download a save file to be safe.' };
  },
};
shell.hooks.onChanged = () => { if (saves) saves.changed(); };

// ---------- career in memory ----------
const career = {
  saves,
  /** Puts a state into play and opens the screen it is waiting on. */
  begin(state) {
    shell.setState(state);
    if (saves) { try { saves.adopt(state); } catch (e) { console.warn(e); } }
    shell.refreshSave();
    const dismissed = state.board && state.board.status === 'dismissed';
    shell.nav(dismissed ? 'board' : state.weekend ? 'weekend' : state.phase === 'offseason' && getScreen('seasonend') ? 'seasonend' : 'hub');
  },
  /** Starts a new career from the new-career form. */
  create(opts) { const state = game.newGame(opts); career.begin(state); return state; },
  /** Leaves the career (after a save attempt) and returns to the title screen. */
  async quit() {
    if (saves && shell.state) { try { await saves.saveNow(); } catch (e) { /* offline */ } }
    shell.setState(null);
    if (saves) saves.changed();
    shell.nav('title');
  },
};
shell.career = career;

// ---------- test hooks ----------
window.__game = { shell, game, services, cloud, career, report, get state() { return shell.state; } };
window.__shell = shell;
const describe = () => {
  const st = shell.state;
  if (!st) return JSON.stringify({ screen: shell.screen, career: false });
  const t = teamInfo(st.teamId);
  return JSON.stringify({ screen: shell.screen, career: true, team: t.name, season: st.season, date: st.date, phase: st.phase, round: st.round,
    weekend: st.weekend ? { round: st.weekend.round, sessions: st.weekend.sessions.map((s) => `${s.id}:${s.status}`) } : null,
    cash: st.teams[st.teamId].finance.cash, unread: (st.inbox || []).filter((m) => !m.read).length, save: saveStatus().status });
};
shell.describe = describe;
window.render_game_to_text = describe;

// ---------- resolve initial saves / resume target behind #boot ----------
if (report && report.failed && report.failed.length) console.error('[boot] screens with errors:', report.failed.join(', '));
const resumeReq = q.get('resume');
let savedList = null;
let resumedState = null;
if (saves) {
  try {
    savedList = await saves.list();
    if (resumeReq && savedList && savedList.length) {
      const target = (resumeReq !== '1' && savedList.find((s) => s.id === resumeReq)) || savedList[0] || null;
      if (target) resumedState = await saves.load(target.id);
    }
  } catch (e) { /* fall back to title screen */ }
}

const activeTeamId = (resumedState && resumedState.teamId) || (savedList && savedList[0] && savedList[0].teamId) || initialBootTeamId;

// Mount the initial screen hidden behind the opaque boot overlay.
if (resumedState) {
  career.begin(resumedState);
} else {
  shell.nav(getScreen('title') ? 'title' : 'hub');
  if (savedList && savedList.length && shell.showroom.instance && typeof shell.showroom.instance.settle === 'function') {
    await new Promise((r) => setTimeout(r, 0));
    await shell.showroom.instance.settle();
  }
}

if (bootStage && bootStage.showroom && typeof bootStage.showroom.setBootSilent === 'function') {
  bootStage.showroom.setBootSilent(false);
}

setBootProgress(100, 'Ready');

// Wait one animation frame so the title UI and final 3D canvas frame are committed together before the reveal fade.
await new Promise((r) => requestAnimationFrame(() => r()));
dismissBoot();
window.__ready = true;

// ---------- post-reveal idle preloading for secondary 3D views ----------
// Phase 1 (shortly after reveal): downloads & builds meshes/textures for Driver, Helmet,
// Team Wear, Garage, and Paddock with ZERO WebGL shader links (keeps title screen 0-link clean).
// Phase 2 (when leaving Title or after the title settle window): compiles & pins secondary
// WebGL shaders asynchronously off-scene so Liveries & Paddock open complete with 0 empty frames.
let idlePhase1P = null;
let idlePhase2P = null;
window.__bootIdleReady = false;

function resolveActiveTeamVisual() {
  const st = shell.state;
  const tid = (st && st.teamId) || activeTeamId;
  const base = teamInfo(tid);
  if (st && st.teams && st.teams[tid] && st.teams[tid].livery) {
    return Object.assign({}, base, { livery: st.teams[tid].livery });
  }
  return base;
}

function runIdlePhase1() {
  if (!glEnabled || idlePhase1P) return idlePhase1P || Promise.resolve(false);
  idlePhase1P = (async () => {
    const tv = resolveActiveTeamVisual();
    const showroomInst = shell.showroom.instance;
    const tasks = [];
    tasks.push(figureStageModP.then((mod) => {
      if (mod && typeof mod.preloadFigureStageAssets === 'function') {
        return mod.preloadFigureStageAssets({ teamVisual: tv });
      }
      return false;
    }).catch(() => false));
    if (showroomInst && typeof showroomInst.preloadSecondaryAssets === 'function') {
      tasks.push(showroomInst.preloadSecondaryAssets({ teamId: tv.id, team: tv }).catch(() => false));
    }
    await Promise.all(tasks);
    return true;
  })();
  return idlePhase1P;
}

function runIdlePhase2() {
  if (!glEnabled) {
    window.__bootIdleReady = true;
    return Promise.resolve(false);
  }
  if (idlePhase2P) return idlePhase2P;
  idlePhase2P = (async () => {
    await runIdlePhase1();
    const tv = resolveActiveTeamVisual();
    const showroomInst = shell.showroom.instance;
    if (showroomInst && typeof showroomInst.compileSecondaryViews === 'function') {
      await showroomInst.compileSecondaryViews({ teamId: tv.id, team: tv }).catch(() => false);
    }
    const figMod = await figureStageModP.catch(() => null);
    if (figMod && typeof figMod.preloadFigureStage === 'function') {
      await figMod.preloadFigureStage({ teamVisual: tv }).catch(() => false);
    }
    window.__bootIdleReady = true;
    return true;
  })();
  return idlePhase2P;
}

window.__bootPreloadSecondary = runIdlePhase2;

// Nothing is prepared in the background. Measured on a desktop GPU, building these views behind the title screen froze
// the turning car for 6 s (warm cache) to 20 s (cold): helmet and suit painting, the driver figure, and shader links
// that block on the first render of each view. Each view is built when the player first opens it.
window.__bootIdleReady = true;
