// Drive mode entry: the setup menu, the session loop and the wiring between simulation, view, HUD, input and sound.
//
// URL options (all optional): circuit=spa  mode=race|trial  laps=3  rain=0..1  quality=auto|low|med|high
//   cam=chase|cockpit|tcam|nose  grid=10  diff=0..100  go=1 (skip the menu)  auto=1 (autopilot)  stats=1  scale=1 (render scale)
// window.__drive exposes { world, view, hud, input, state } once a session runs (used by the capture and smoke tests).
import { retryImport } from '../retry-import.js';
import { CIRCUITS } from '../circuits/index.js';
import { createWorld, tyreFor, initRapier } from './world.js'; // [physics_engineer] Rapier WASM loader
import { createInput, HELP } from './input.js';
import { createHUD, fmtTime } from './hud.js';
import { TEAMS, teamById } from '../data/season.js';
import { createTrialBestStore } from '../save-store.js';

const $ = (sel, root = document) => root.querySelector(sel);
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const Q = new URLSearchParams(location.search);
const root = $('#drive');

const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// graphics choice: Auto measures the device; a manual choice is kept until the page is closed
const PERF_KEY = 'f1drive.quality';
let qualityChoice = 'auto'; // held in memory for this tab
const savedQuality = () => qualityChoice;
const saveQuality = v => { qualityChoice = v || 'auto'; };
const trialStore = createTrialBestStore();
const WEATHER = [['dry', 'Dry', 0], ['damp', 'Light rain', 0.28], ['rain', 'Rain', 0.6], ['storm', 'Heavy rain', 0.95]];
const state = { world: null, view: null, hud: null, input: null, audio: null, trialStore, paused: false, auto: Q.get('auto') === '1', running: false, raf: 0, last: 0, finishedAt: 0, statsEl: null, frame: 0, error: null };
window.__drive = state;

function managerHref() {
  if (Q.get('from') === 'hub') {
    const sid = Q.get('save');
    return sid ? `./index.html?resume=${encodeURIComponent(sid)}` : './index.html?resume=1';
  }
  return './index.html';
}

// ---------------------------------------------------------------- menu
const menu = el('div', 'dm');
const circuits = CIRCUITS.filter(c => c.available);
const reqTeam = Q.get('team') || '';
const launchTeamInit = reqTeam ? trialStore.getLaunchCar(reqTeam) : null;
const teamOptions = TEAMS.map(t => ({ id: t.id, label: t.chassis ? `${t.short} (${t.chassis})` : t.short }));
if (launchTeamInit && launchTeamInit.team && !teamById[launchTeamInit.teamId]) {
  teamOptions.unshift({ id: launchTeamInit.teamId, label: launchTeamInit.team.short || launchTeamInit.team.name || launchTeamInit.teamId });
}
menu.innerHTML = `
  <div class="dm-card" role="dialog" aria-label="Session setup">
    <div class="dm-kicker">F1 Manager 26 &middot; Drive</div>
    <h1>Take the <i>wheel</i></h1>
    <p class="sub">Pick a circuit, car and session. Your career is kept separate: time trial best laps are saved on this device.</p>
    <div class="dm-grid">
      <div class="dm-field"><label for="dm-circuit">Circuit</label><select id="dm-circuit">${circuits.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}</select></div>
      <div class="dm-field"><label for="dm-team">Team car</label><select id="dm-team">${teamOptions.map(t => `<option value="${esc(t.id)}">${esc(t.label)}</option>`).join('')}</select></div>
      <div class="dm-field"><label for="dm-mode">Session</label><select id="dm-mode"><option value="race">Race</option><option value="trial">Time trial</option></select></div>
      <div class="dm-field"><label for="dm-laps">Laps</label><select id="dm-laps"><option>3</option><option>5</option><option>10</option><option>20</option></select></div>
      <div class="dm-field"><label for="dm-weather">Weather</label><select id="dm-weather">${WEATHER.map(w => `<option value="${w[0]}">${w[1]}</option>`).join('')}</select></div>
      <div class="dm-field"><label for="dm-diff">Opponents</label><select id="dm-diff"><option value="25">Relaxed</option><option value="55" selected>Competitive</option><option value="80">Fast</option><option value="100">Flat out</option></select></div>
      <div class="dm-field"><label for="dm-quality">Graphics</label><select id="dm-quality"><option value="auto">Auto (detect)</option><option value="ultra">Ultra</option><option value="high">High</option><option value="med">Medium</option><option value="low">Low</option></select></div>
    </div>
    <div class="dm-pb" id="dm-pb"></div>
    <div class="dm-foot"><button class="dm-go" id="dm-go">Drive</button><a class="dm-back" id="dm-back" href="${esc(managerHref())}">Back to manager</a><div class="dm-status" id="dm-status" role="status"></div></div>
    <div class="dm-keys">${HELP.slice(0, 12).map(h => `<div><span>${h[0]}</span><kbd>${h[1]}</kbd></div>`).join('')}</div>
  </div>`;
document.body.appendChild(menu);
const pick = (id, v) => { const s = $('#' + id); if (v != null && [...s.options].some(o => o.value === String(v) || o.textContent === String(v))) s.value = String(v); };
pick('dm-circuit', Q.get('circuit') || 'spa');
pick('dm-team', reqTeam || 'ferrari');
pick('dm-mode', Q.get('mode'));
pick('dm-laps', Q.get('laps'));
pick('dm-quality', Q.get('quality') || savedQuality());
$('#dm-quality').addEventListener('change', e => saveQuality(e.target.value));
if (Q.get('rain') != null) { const r = +Q.get('rain'); pick('dm-weather', (WEATHER.slice().reverse().find(w => r >= w[2] - 0.01) || WEATHER[0])[0]); }
const status = (text, err) => { const s = $('#dm-status'); s.textContent = text || ''; s.classList.toggle('err', !!err); };

function refreshMenuMode() {
  const isTrial = $('#dm-mode').value === 'trial';
  $('#dm-laps').disabled = isTrial;
  $('#dm-diff').disabled = isTrial;
  refreshMenuBest();
}
function refreshMenuBest() {
  const box = $('#dm-pb');
  if (!box) return;
  const cid = $('#dm-circuit').value;
  const rec = trialStore.get(cid);
  if (rec && Number.isFinite(rec.time)) {
    const tName = (teamById[rec.teamId] && teamById[rec.teamId].short) || rec.teamId || '';
    box.textContent = `Device best on this circuit: ${fmtTime(rec.time, true)}${tName ? ` (${tName})` : ''}`;
    box.classList.add('has-pb');
  } else {
    box.textContent = 'No time trial best saved on this circuit yet.';
    box.classList.remove('has-pb');
  }
}
$('#dm-circuit').addEventListener('change', refreshMenuBest);
$('#dm-mode').addEventListener('change', refreshMenuMode);
refreshMenuMode();

// ---------------------------------------------------------------- pause and result cards
const pause = el('div', 'dp');
pause.innerHTML = `<div class="dp-card"><h2 id="dp-title">Paused</h2><div id="dp-body"></div><button class="pri" data-a="resume">Resume</button><button data-a="restart">Restart session</button><button data-a="menu">Change session</button><button data-a="back">Back to manager</button></div>`;
document.body.appendChild(pause);
pause.addEventListener('click', e => {
  const a = e.target && e.target.dataset && e.target.dataset.a; if (!a) return;
  if (a === 'resume') setPaused(false);
  else if (a === 'restart') { const o = state.opts; stop(); start(o); }
  else if (a === 'menu') { stop(); refreshMenuBest(); menu.classList.remove('hide'); status(''); $('#dm-go').disabled = false; }
  else if (a === 'back') { location.href = managerHref(); }
});
function setPaused(on, title, bodyHtml) {
  if (!state.running) return;
  state.paused = !!on;
  $('#dp-title').textContent = title || 'Paused'; $('#dp-body').innerHTML = bodyHtml || '';
  $('[data-a="resume"]', pause).style.display = title && title !== 'Paused' ? 'none' : '';
  pause.classList.toggle('on', state.paused);
  if (state.audio) { if (state.paused) state.audio.pause(); else state.audio.resume(); }
  if (state.input) state.input.release();
  state.last = 0;
}

// ---------------------------------------------------------------- session
function readMenu() {
  const rainQ = Q.get('rain'), wx = WEATHER.find(w => w[0] === $('#dm-weather').value) || WEATHER[0];
  return {
    circuitId: $('#dm-circuit').value, teamId: $('#dm-team').value || undefined, mode: $('#dm-mode').value, laps: +$('#dm-laps').value || 3,
    rain: rainQ != null ? clamp(+rainQ, 0, 1) : wx[2], difficulty: Q.get('diff') != null ? +Q.get('diff') : +$('#dm-diff').value,
    quality: $('#dm-quality').value, gridPos: Q.get('grid') != null ? +Q.get('grid') : undefined, camera: Q.get('cam') || 'chase', driverId: Q.get('driver') || undefined,
  };
}

async function start(o) {
  if (state.running || state.starting) return;
  state.starting = true; state.opts = o; state.error = null;
  $('#dm-go').disabled = true;
  try {
    status('Loading sound');
    // [audio_engineer] Drive sound: recordings from the drive pack (falls back to ../audio.js if it cannot start).
    if (!state.audio) { try { const m = await retryImport('./audio/index.js', import.meta.url); state.audio = m.driveAudio; } catch (e) { console.warn('[drive] audio', e); } }
    if (state.audio && Q.get('mute') !== '1') { await Promise.resolve(state.audio.init()).catch(() => {}); state.audio.preload('drive'); state.audio.music(null); } // [audio_engineer] decode the sound pack behind the loading screen
    status('Preparing the session');
    // [physics_engineer] Initialize vendored Rapier WASM once before session start (graceful fallback on failure)
    if (Q.get('rapier') !== '0') await initRapier();
    await new Promise(r => setTimeout(r, 30));
    const savedBest = o.mode === 'trial' ? trialStore.get(o.circuitId) : null;
    const launchCar = o.teamId ? trialStore.getLaunchCar(o.teamId) : null;
    const customTeams = launchCar && launchCar.team ? { [o.teamId]: launchCar.team } : undefined;
    const customDriver = launchCar && launchCar.driver && launchCar.driver.id ? launchCar.driver : null;
    const customDrivers = customDriver ? { [customDriver.id]: customDriver } : undefined;
    const chosenDriverId = o.driverId || (customDriver ? customDriver.id : undefined);
    const world = createWorld({
      circuitId: o.circuitId, mode: o.mode, laps: o.laps, difficulty: o.difficulty, gridPos: o.gridPos,
      teamId: o.teamId, driverId: chosenDriverId, drivers: customDrivers, savedBest,
      compound: Q.get('compound') || undefined, weather: { rain: o.rain },
      useRapier: Q.get('rapier') !== '0', standingStart: Q.get('auto') !== '1' && Q.get('flying') !== '1',
    });
    status('Building ' + world.track.circuit.name);
    const { createDriveView } = await retryImport('./view.js', import.meta.url);
    const view = await createDriveView(root, world, { quality: o.quality, camera: o.camera, teams: customTeams, drivers: customDrivers, renderScale: Q.get('scale') ? +Q.get('scale') : 1, capture: Q.get('capture') === '1',
      perf: Q.get('perf') !== 'off', perfOverlay: Q.get('perf') === '1', governor: Q.get('governor') !== '0', warmup: Q.get('warmup') !== '0', onProgress: p => { if (p && p.detail) status('Warming up: ' + p.detail); },
      samples: Q.get('msaa') != null ? +Q.get('msaa') : undefined, shadows: Q.get('shadows') !== '0', post: Q.get('post') || undefined, shadowType: Q.get('shadowType') || undefined, casters: Q.get('casters') || undefined, cockpit: Q.get('cockpit') !== '0', car: Q.get('car') || undefined, look: Q.get('look') || undefined, nolook: Q.get('nolook') || undefined, sky: Q.get('sky') || undefined });
    const hud = createHUD(root, world, {
      teams: customTeams,
      careerControls: !!Q.get('from'),
      onQuickAction: (act) => {
        if (act === 'pause') setPaused(!state.paused);
        else if (act === 'help') setPaused(true, 'Controls', `<div style="text-align:left;font-size:13px;color:#c9c9d4;margin:0 0 8px">${HELP.slice(0, 10).map(h => `<div style="display:flex;justify-content:space-between;gap:16px;padding:3px 0"><span>${h[0]}</span><b style="color:#fff">${h[1]}</b></div>`).join('')}</div>`);
        else if (act === 'pit' && world.pit) world.pit.toggleRequest(world.phase);
      },
    });
    const input = createInput(window);
    Object.assign(state, { world, view, hud, input, running: true, paused: false, last: 0, finishedAt: 0, frame: 0, otWas: false, surfWas: 'track' });
    if (Q.get('stats') === '1') { state.statsEl = el('div', 'dh-stats'); hud.el.appendChild(state.statsEl); }
    if (Q.get('hud') === '0') hud.setVisible(false);
    menu.classList.add('hide'); status('');
    hud.message(world.track.circuit.name.toUpperCase() + (savedBest ? '  PB ' + fmtTime(savedBest.time, true) : ''), '', 3);
    state.raf = requestAnimationFrame(frame);
  } catch (e) {
    console.error('[drive] start failed', e);
    state.error = String(e && e.stack || e);
    status('Could not start: ' + (e && e.message ? e.message : e), true);
    $('#dm-go').disabled = false;
  } finally { state.starting = false; }
}

function stop() {
  cancelAnimationFrame(state.raf);
  pause.classList.remove('on');
  if (state.audio) { try { state.audio.stopSession(); } catch (e) { /* ignore */ } }
  if (state.hud) state.hud.dispose(); if (state.input) state.input.dispose(); if (state.view) state.view.dispose();
  if (state.world && state.world.dispose) state.world.dispose(); // [physics_engineer] free Rapier WASM world
  Object.assign(state, { world: null, view: null, hud: null, input: null, running: false, paused: false, statsEl: null });
}

function cycleRain() {
  const w = state.world, steps = [0, 0.3, 0.65, 0.95], i = steps.findIndex(v => Math.abs(v - w.weather.rain) < 0.1), r = steps[(i + 1) % steps.length];
  w.setWeather({ rain: r, wet: r > 0 ? 0.3 + 0.65 * r : 0 });
  const tyre = tyreFor(w.weather.wet) || 'S';
  if (tyre !== w.body.tyres.compound) w.setCompound(tyre);
  state.hud.message(r === 0 ? 'DRY  SLICKS FITTED' : (r > 0.8 ? 'HEAVY RAIN' : r > 0.5 ? 'RAIN' : 'LIGHT RAIN') + '  ' + (tyre === 'W' ? 'WETS' : tyre === 'I' ? 'INTERS' : 'SLICKS') + ' FITTED', '', 2.4);
}

const nearSlots = [0, 1, 2, 3].map(() => ({ id: '', dist: 0, pan: 0, rpm: 0, closing: 0, ahead: false })), nearBuf = [], byDist = (p, q) => p.dist - q.dist;
function sound(dt, events) {
  const a = state.audio, w = state.world, b = w.body; if (!a) return;
  // [audio_engineer] Rich per-frame drive session feed (power unit, tyres, opponents, weather, place).
  if (typeof a.updateSession === 'function') { a.updateSession(dt, w, state.view, events); return; }
  a.playerEngine({ rpm: clamp((b.rpm - 0.18) / 0.82, 0, 1), throttle: b.throttle, speed: b.speed, gear: b.gear, limiter: b.limiter || b.rpm > 0.995, overtake: b.overtakeActive });
  // [physics_engineer] Forward plank bottoming & slipstream-attenuated wind to audio.environment
  a.environment({ speed: b.speed, slip: b.slip, surface: b.surface, rumble: b.rumble, lockup: b.lockup, bottoming: b.bottoming || 0, wind: 1 - 0.35 * (b.slipstream || 0) });
  // the four nearest cars, panned by where they are relative to the driver
  const near = nearBuf; let nn = 0; const lx = Math.cos(b.h), lz = -Math.sin(b.h), fx = Math.sin(b.h), fz = Math.cos(b.h);
  for (const c of w.cars) {
    if (c.isPlayer) continue;
    const dx = c.x - b.x, dz = c.z - b.z, dist = Math.hypot(dx, dz); if (dist > 90) continue;
    const closing = -((c.vx - b.vx) * dx + (c.vz - b.vz) * dz) / Math.max(dist, 1);
    // keep the four nearest in a fixed set of slots (no per-frame garbage)
    let slot = -1;
    if (nn < 4) slot = nn++; else { let far = 0; for (let k = 1; k < 4; k++) if (nearSlots[k].dist > nearSlots[far].dist) far = k; if (dist < nearSlots[far].dist) slot = far; }
    if (slot < 0) continue;
    const o = nearSlots[slot];
    o.id = c.id; o.dist = dist; o.pan = clamp(-(dx * lx + dz * lz) / Math.max(dist, 5), -1, 1); o.rpm = clamp(((c.rpm || 0.5) - 0.18) / 0.82, 0, 1); o.closing = closing; o.ahead = dx * fx + dz * fz > 0;
  }
  near.length = 0; for (let k = 0; k < nn; k++) near.push(nearSlots[k]);
  near.sort(byDist);
  a.traffic(near);
  for (const e of events) {
    if (e.type === 'shift') a.sfx(e.dir > 0 ? 'shiftUp' : 'shiftDown', { gain: 0.7 });
    else if (e.type === 'aero') a.sfx(e.mode === 'straight' ? 'aeroOpen' : 'aeroClose', { gain: 0.6 });
    else if (e.type === 'lights') a.sfx('light');
    else if (e.type === 'go') a.sfx('lightsOut');
    else if (e.type === 'hit') a.sfx('collision', { strength: clamp(e.strength / 18, 0.15, 1), gain: clamp(0.35 + e.strength / 25, 0.3, 1.2) });
    else if (e.type === 'lap' && e.best && e.valid) a.sfx('fastestLap', { gain: 0.6 });
    else if (e.type === 'finish') { a.sfx('chequered'); a.crowd(1); }
  }
  if (b.overtakeActive && !state.otWas) a.sfx('overtakeOn', { gain: 0.6 });
  state.otWas = !!b.overtakeActive;
  if (b.surface === 'kerb' && state.surfWas !== 'kerb' && b.speed > 15) a.sfx('kerbHit', { strength: clamp(b.speed / 70, 0.2, 1), gain: 0.5 });
  state.surfWas = b.surface;
}

const ctlBuf = {};
function frame(now) {
  if (!state.running) return;
  state.raf = requestAnimationFrame(frame);
  if (state.view && state.view.perf) state.view.perf.meter.beginFrame(now);
  const rawDt = state.last ? Math.min(0.08, Math.max(0, (now - state.last) / 1000)) : 1 / 60; state.last = now;
  const dt = rawDt;
  const { world, view, hud, input } = state;
  let ctl = input.read(dt, world.body.speed);
  const pit = world.pit;
  const pitChoose = !!(pit && pit.canChoose);
  for (const act of input.actions()) {
    if (act === 'pause') { setPaused(!state.paused); if (state.paused) return; }
    else if (state.paused) continue;
    else if (act === 'camera') { const c = view.nextCamera(); hud.message(({ chase: 'CHASE', cockpit: 'COCKPIT', tcam: 'T-CAM', nose: 'NOSE' })[c] || c, '', 1); }
    else if (act === 'pit' && pit) pit.toggleRequest(world.phase);
    else if (pitChoose && (act === 'left' || act === 'pitPrev')) pit.selectDelta(-1);
    else if (pitChoose && (act === 'right' || act === 'pitNext')) pit.selectDelta(1);
    else if (pitChoose && (act === 'pitConfirm' || act === 'overtake')) pit.confirmSelection();
    else if (pitChoose && act.startsWith('pit') && act.length === 4) pit.selectCompound(['S', 'M', 'H', 'I', 'W'][+act[3] - 1]);
    else if (act === 'reset') world.resetPlayer();
    else if (act === 'auto') { state.auto = !state.auto; hud.message(state.auto ? 'AUTOPILOT ON' : 'YOU HAVE CONTROL', '', 1.4); }
    else if (act === 'rain') cycleRain();
    else if (act === 'hud') { state.hudOff = !state.hudOff; hud.setVisible(!state.hudOff); }
    else if (act === 'mirror') { view.toggles.mirrors = !view.toggles.mirrors; }
  }
  if (pit && pit.active) {
    ctl = Object.assign(ctlBuf, ctl, { steer: 0, throttle: 0, brake: 0, overtake: false, gearUp: false, gearDown: false, aeroToggle: false });
  }
  let events = [];
  // state.freeze (dev, set from the console or a capture script): hold the session at this instant without the pause card
  const held = state.paused || !!state.freeze;
  if (!held) {
    if (pit && pit.active) {
      state.stuck = 0;
    } else if (state.auto) {
      const a = world.autoControls(0.97); ctl = Object.assign(ctlBuf, ctl, a);
      // the autopilot puts the car back on the track by itself when it has been stuck for three seconds
      state.stuck = world.phase === 'racing' && world.body.speed < 1.5 ? (state.stuck || 0) + dt : 0;
      if (state.stuck > 3) { state.stuck = 0; world.resetPlayer(); }
    }
    world.step(dt, ctl);
    if (input.pollRumble) input.pollRumble(world.body);
    events = world.drain();
    for (const e of events) {
      hud.event(e); view.event(e);
      if (e.type === 'finish') state.finishedAt = now;
      if (e.type === 'lap' && world.mode === 'trial' && e.valid && e.best) {
        const rec = trialStore.record(world.track.circuit.id, {
          time: e.time,
          teamId: world.body.teamId,
          driverId: world.body.id,
          compound: (world.body.tyres && world.body.tyres.compound) || 'S',
          trace: world.exportBestTrace ? world.exportBestTrace() : null,
          traceD: world.exportBestTraceD ? world.exportBestTraceD() : null,
        });
        if (rec && rec.improved) {
          hud.message('NEW PERSONAL BEST  ' + fmtTime(e.time, true), 'purple', 3.8);
          refreshMenuBest();
        }
      }
    }
  }
  view.update(dt, { paused: held, ctl });
  view.render();
  hud.update(held ? 0 : dt, { camera: view.camera, paused: state.paused, auto: state.auto });
  if (!held) sound(dt, events);
  if (state.statsEl && (state.frame++ % 20) === 0) {
    const s = view.stats();
    state.statsEl.textContent = `${s.fps} fps  ${s.frameMs} ms\n${s.calls} calls  ${(s.triangles / 1000).toFixed(0)}k tris\n${s.tier}${s.gpu ? ' (' + s.gpu.source + ')' : ''} scale ${s.renderScale} shed ${s.shed}  @${s.pixelRatio}x  ${s.size[0]}x${s.size[1]}\n${s.gpu && s.gpu.name ? String(s.gpu.name).slice(0, 60) + '\n' : ''}cam ${s.camera}${s.nearPass ? ' +near' : ''}  lods ${s.lods.join('/')}\ngeo ${s.geometries} tex ${s.textures} prog ${s.programs}`;
  }
  if (state.finishedAt && now - state.finishedAt > 4500 && !state.paused) {
    state.finishedAt = 0;
    const rows = world.standings().slice(0, 10).map(r => `<div style="display:flex;justify-content:space-between;gap:18px;padding:3px 0;${r.isPlayer ? 'color:#fff;font-weight:700' : 'color:#b6b6c4'}"><span>P${r.pos}</span><span style="flex:1;text-align:left">${esc(r.code)}</span><span>${esc((teamById[r.teamId] || {}).short)}</span></div>`).join('');
    setPaused(true, world.mode === 'race' ? 'Result' : 'Session over', `<div style="margin:0 0 10px;text-align:left;font-size:14px">${rows}</div><div style="margin-bottom:6px;color:#9a9aac;font-size:13px">Best lap ${fmtTime(world.timing.best, true)}</div>`);
  }
}

$('#dm-go').addEventListener('click', () => start(readMenu()));
document.addEventListener('visibilitychange', () => { if (document.hidden && state.running && !state.paused && Q.get('go') !== '1') setPaused(true); });
if (Q.get('go') === '1') start(readMenu());
