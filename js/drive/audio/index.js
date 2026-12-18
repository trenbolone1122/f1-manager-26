// High-level Drive Audio API.
//
// Keeps the `audio` API of js/audio.js (`init`, `setVolumes`, `playerEngine`, `environment`, `traffic`, `sfx`,
// `crowd`, `music`, `pause`, `resume`, `stopSession`, `preload`, `ready`, `debug`) and adds `updateSession`, which
// reads the whole drive world once per frame.
//
// Everything audible comes from recordings (sample-host.js, sounds in assets/audio/pack-drive.js). The earlier
// synthesiser (host.js and dsp/) is only loaded when the page address carries `audio=synth`, for comparison.

import { retryImport } from '../../retry-import.js';
import { createSampleHost, P, EV, cameraCode, surfaceCode } from './sample-host.js';
import { OpponentMatcher, sampleTrackAcoustics } from './spatial.js';
import { RPM_IDLE, RPM_SPAN, RPM_LIMITER, pitLaneRpm } from './engine.js';

const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);
const sat = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

/**
 * Derive physical engine RPM from body telemetry. Accepts real RPM (>100) directly when
 * provided by a drivetrain model, or maps scalar normalized `b.rpm` (0.18..1.02) to
 * the configured idle and redline with clutch slip when revving on the grid.
 */
export function bodyEngineRpm(b, pit = null) {
  if (!b) return RPM_IDLE;
  const pitActive = !!(pit && pit.active);
  if (!pitActive && b.rpmRaw != null && b.rpmRaw > 100) return clamp(b.rpmRaw, 2800, 15800);
  if (pitActive) {
    if (pit.phase === 'stop') {
      // Stationary in pit box: steady idle hold, then clutch-prep rev rise as jack drops for launch
      const remaining = (pit.stopDuration || 2.36) - (pit.stopElapsed || 0);
      const prep = sat(1 - remaining / 0.34);
      return 4850 + prep * 2650;
    }
    if (pit.inLimiter && b.speed < 26) {
      return pitLaneRpm(b.speed, b.gear || (b.speed < 18 ? 1 : 2));
    }
  }
  if (b.rpm > 100) return clamp(b.rpm, 2800, 15800);
  const wheelRpm = RPM_IDLE + sat(((b.rpm || 0.18) - 0.18) / 0.82) * RPM_SPAN;
  const speed = Math.max(0, b.speed || 0);
  const thr = sat(b.throttle || 0);
  if (speed < 14 && thr > 0.02) {
    const clutchBlend = 1 - sat(speed / 14);
    const launchRpm = RPM_IDLE + thr * 6800;
    return Math.max(wheelRpm, RPM_IDLE + (launchRpm - RPM_IDLE) * clutchBlend);
  }
  return wheelRpm;
}

/**
 * Create a Drive Audio controller.
 * Options:
 *   context: optional AudioContext or OfflineAudioContext (for offline WAV rendering)
 *   fallback: optional fallback audio object (e.g. legacy `audio` from js/audio.js)
 *   synth: true to use the synthesiser instead of the recordings (also `audio=synth` in the page address)
 *   seed: deterministic RNG seed for the synthesiser
 */
export function createDriveAudio(opts = {}) {
  let host = opts.host || createSampleHost();
  const wantSynth = !opts.host && (opts.synth || (typeof location !== 'undefined' && /[?&]audio=synth\b/.test(location.search || '')));
  const matcher = new OpponentMatcher(P.OPP_VOICES);
  const acoustics = { tunnel: 0, pitWall: 0, underStand: 0, crowdProx: 0, crowdPan: 0 };

  let fallback = opts.fallback || null;
  let useFallback = false;
  let fallbackLoading = null;
  let initialized = false;
  let paused = false;
  let hidden = false;
  let lastGear = 0;
  let lastSpeed = 0;
  let prevOnKerb = false;
  let prevOvertake = false;
  let prevBottoming = 0;
  let prevWetSplashCd = 0;
  let prevGravelPingCd = 0;
  let prevSuspCd = 0;
  let prevPitPhase = 'idle';
  let prevPitStopT = -1;
  let pitLaunchTimer = 0;
  let weatherUnsub = null;
  let boundWeather = null;

  function contactMatCode(kind) {
    if (kind === 'sign' || kind === 'foam' || kind === 'board') return 5;
    if (kind === 'car' || kind === 'wheel' || kind === 'debris') return 1;
    if (kind === 'armco' || kind === 'fence' || kind === 'gantry' || kind === 'pole') return 3;
    if (kind === 'tecpro' || kind === 'tyre') return 4;
    return 0; // concrete, pitwall, building, grandstand, bridge, terrain
  }

  function impactEnergyNorm(e) {
    // True physical normal kinetic energy (Joules): 5 km/h (~770 J) -> 0.12, 55 km/h (~93 kJ) -> 0.74, 150 km/h (~695 kJ) -> 1.00
    const energy = (e.energy != null && e.energy > 0)
      ? e.energy
      : 0.5 * 800 * Math.pow(Math.max(0, e.speed || 0), 2);
    const eNorm = clamp(Math.log(Math.max(energy, 100) / 300) / Math.log(700000 / 300), 0.06, 1.0);
    return clamp(Math.max(eNorm, (e.damageDelta || 0) * 1.15), 0.06, 1.0);
  }

  function contactPan(pt, b) {
    if (!pt || pt.length < 3 || !b) return 0;
    const dx = pt[0] - (b.x || 0);
    const dz = pt[2] - (b.z || 0);
    const sh = Math.sin(b.h || 0), ch = Math.cos(b.h || 0);
    const right = -dx * ch + dz * sh;
    return clamp(right / 2.2, -0.9, 0.9);
  }

  const vols = { master: 0.85, engine: 1.0, sfx: 1.0, music: 0.45, crowd: 0.8 };

  function syncVols() {
    host.ctl[P.VOL_MASTER] = vols.master;
    host.ctl[P.VOL_ENGINE] = vols.engine;
    host.ctl[P.VOL_SFX] = vols.sfx;
    host.ctl[P.VOL_CROWD] = vols.crowd;
    if (fallback && fallback.setVolumes) fallback.setVolumes(vols);
  }

  async function ensureFallback() {
    if (fallback) return fallback;
    if (fallbackLoading) return fallbackLoading;
    fallbackLoading = (async () => {
      try {
        const mod = await retryImport('../../audio.js', import.meta.url);
        fallback = mod.audio;
        if (fallback && fallback.setVolumes) fallback.setVolumes(vols);
      } catch (e) {
        console.warn('[drive-audio] fallback import failed:', e);
      }
      return fallback;
    })();
    return fallbackLoading;
  }

  // Suspend/resume automatically on tab hide to prevent background CPU burn & resume clicks.
  function onVisibility() {
    if (typeof document === 'undefined') return;
    hidden = document.hidden;
    if (hidden) {
      host.ctl[P.PAUSED] = 1;
      host.pushState();
      host.suspend();
      if (useFallback && fallback && fallback.pause) fallback.pause();
    } else if (!paused) {
      host.ctl[P.PAUSED] = 0;
      host.resume();
      host.pushState();
      if (useFallback && fallback && fallback.resume) fallback.resume();
    }
  }
  if (typeof document !== 'undefined' && !opts.context) {
    document.addEventListener('visibilitychange', onVisibility);
  }

  async function init(initOpts = {}) {
    if (initialized && (host.live || useFallback)) {
      if (host.live) await host.resume();
      return true;
    }
    initialized = true;
    if (wantSynth) {
      try {
        const m = await retryImport('./host.js', import.meta.url);
        const synth = m.createAudioHost({ seed: opts.seed || 2026 });
        synth.ctl.set(host.ctl);
        host = synth;
      } catch (e) {
        console.warn('[drive-audio] synthesiser unavailable, using the recordings:', e);
      }
    }
    syncVols();
    host.ctl[P.ACTIVE] = 1;
    host.ctl[P.PAUSED] = paused || hidden ? 1 : 0;

    const ok = await host.start({ context: initOpts.context || opts.context });
    if (ok) {
      useFallback = false;
      host.pushState();
      return true;
    }
    // ScriptProcessor-free fallback to existing pre-rendered loops.
    useFallback = true;
    const fb = await ensureFallback();
    if (fb && fb.init) fb.init();
    return false;
  }

  function setVolumes(v = {}) {
    if (v.master != null) vols.master = sat(v.master);
    if (v.engine != null) vols.engine = sat(v.engine);
    if (v.sfx != null) vols.sfx = sat(v.sfx);
    if (v.music != null) vols.music = sat(v.music);
    if (v.crowd != null) vols.crowd = sat(v.crowd);
    syncVols();
    host.pushState();
  }

  function setCamera(name) {
    host.ctl[P.CAMERA] = cameraCode(name);
  }

  function mapRpm(rpm) {
    if (rpm == null || !isFinite(rpm)) return RPM_IDLE;
    if (rpm > 100) return clamp(rpm, 2800, 15800);
    return RPM_IDLE + sat(rpm) * RPM_SPAN;
  }

  /**
   * Drive the player power unit directly (compatible with legacy `audio.playerEngine` AND
   * extended with `brake`, `deploy`, `harvest`, `pitLimiter`, `revLimiter`, `camera`, `load`).
   */
  function playerEngine(p = {}) {
    if (useFallback) {
      if (fallback && fallback.playerEngine) fallback.playerEngine(p);
      return;
    }
    const ctl = host.ctl;
    const rpmHz = mapRpm(p.rpm);
    const thr = sat(p.throttle ?? 0);
    const brk = sat(p.brake ?? 0);
    const speed = Math.max(0, p.speed ?? 0);
    const gear = p.gear != null && isFinite(p.gear) ? (p.gear | 0) : lastGear;
    const pitLim = p.pitLimiter != null ? (p.pitLimiter ? 1 : 0) : (p.limiter && speed < 30 ? 1 : 0);
    const revLim = p.revLimiter != null ? (p.revLimiter ? 1 : 0) : ((p.limiter && speed >= 30) || (rpmHz >= RPM_LIMITER && thr > 0.5) ? 1 : 0);

    // Detect gear changes when caller did not fire an explicit shift event.
    if (p.gear != null && isFinite(p.gear) && gear !== lastGear && !p.suppressAutoShift) {
      if (gear > 0 && lastGear > 0 && speed > 4) {
        const dir = gear > lastGear ? 1 : -1;
        host.sendEvent(EV.SHIFT, dir, sat((rpmHz - RPM_IDLE) / RPM_SPAN), thr);
      }
      lastGear = gear;
    }

    const rpmNorm = sat((rpmHz - RPM_IDLE) / RPM_SPAN);
    const load = p.load != null ? sat(p.load) : sat(thr * (0.68 + 0.32 * rpmNorm) + (p.overtake ? 0.12 : 0));
    const deploy = p.deploy != null ? sat(p.deploy) : sat((p.overtake ? 0.95 : 0.45) * thr * (speed > 8 ? 1 : 0.3));
    const harvest = p.harvest != null ? sat(p.harvest) : sat((1 - thr * 3.5) * (0.35 + 0.65 * brk) * (speed > 10 ? 1 : 0));

    ctl[P.RPM] = rpmHz;
    ctl[P.THROTTLE] = thr;
    ctl[P.LOAD] = load;
    ctl[P.GEAR] = gear;
    ctl[P.SPEED] = speed;
    ctl[P.BRAKE] = brk;
    ctl[P.REV_LIMITER] = revLim;
    ctl[P.PIT_LIMITER] = pitLim;
    ctl[P.DEPLOY] = deploy;
    ctl[P.HARVEST] = harvest;
    ctl[P.OVERTAKE] = p.overtake ? 1 : 0;
    ctl[P.ENGINE_LEVEL] = p.level != null ? sat(p.level) : 1;
    if (p.camera != null) ctl[P.CAMERA] = cameraCode(p.camera);
    ctl[P.ACTIVE] = 1;
    lastSpeed = speed;
    host.pushState();
  }

  /**
   * Drive tyres, surfaces, wind, weather & optional 4-wheel per-corner telemetry.
   * Compatible with legacy `audio.environment(...)` and extended for physics/weather engineers.
   */
  function environment(e = {}) {
    if (useFallback) {
      if (fallback && fallback.environment) fallback.environment(e);
      return;
    }
    const ctl = host.ctl;
    if (e.speed != null) ctl[P.SPEED] = Math.max(0, e.speed);
    ctl[P.SLIP] = sat(e.slip ?? 0);
    ctl[P.SLIP_ANGLE] = clamp(e.slipAngle ?? 0, -1, 1);
    ctl[P.LOCKUP] = sat(e.lockup ?? 0);
    ctl[P.WHEELSPIN] = sat(e.wheelspin ?? 0);
    ctl[P.SURFACE] = surfaceCode(e.surface ?? 'track');
    ctl[P.RUMBLE] = sat(e.rumble ?? 0);
    ctl[P.BOTTOMING] = sat(e.bottoming ?? 0);
    ctl[P.WIND_MUL] = e.wind != null ? clamp(e.wind, 0, 2) : 1;
    if (e.slipstream != null) ctl[P.SLIPSTREAM] = sat(e.slipstream);
    if (e.latG != null) ctl[P.LAT_G] = clamp(e.latG, -8, 8);
    if (e.lonG != null) ctl[P.LON_G] = clamp(e.lonG, -8, 8);
    if (e.rain != null) ctl[P.RAIN] = sat(e.rain);
    if (e.wet != null) ctl[P.WET] = sat(e.wet);
    if (e.puddle != null) ctl[P.PUDDLE] = sat(e.puddle);
    if (e.sprayAhead != null) ctl[P.SPRAY_AHEAD] = sat(e.sprayAhead);
    if (e.sprayPan != null) ctl[P.SPRAY_PAN] = clamp(e.sprayPan, -1, 1);
    if (e.tunnel != null) ctl[P.TUNNEL] = sat(e.tunnel);
    if (e.pitWall != null) ctl[P.PIT_WALL] = sat(e.pitWall);
    if (e.underStand != null) ctl[P.UNDER_STAND] = sat(e.underStand);
    if (e.inPitLane != null) ctl[P.IN_PIT_LANE] = e.inPitLane ? 1 : 0;

    if (e.wheels && e.wheels.length >= 4) {
      setWheels(e.wheels);
    } else {
      ctl[P.WHEEL_TELEM] = 0;
    }
    host.pushState();
  }

  /**
   * Populate 4-wheel per-corner telemetry [FL, FR, RL, RR].
   * Each wheel accepts: { slipRatio, slipAngle, load, surface, locked, spinning }
   * (also tolerates `lock`/`spin`/`loadNorm`).
   */
  function setWheels(wheels) {
    const ctl = host.ctl;
    if (!wheels || wheels.length < 4) {
      ctl[P.WHEEL_TELEM] = 0;
      return;
    }
    ctl[P.WHEEL_TELEM] = 1;
    for (let w = 0; w < 4; w++) {
      const wh = wheels[w] || {};
      const o = P.WHEELS + w * P.WHEEL_STRIDE;
      ctl[o + 0] = clamp(wh.slipRatio ?? wh.slip ?? 0, -2, 2);
      ctl[o + 1] = clamp(wh.slipAngle ?? 0, -1.5, 1.5);
      ctl[o + 2] = clamp(wh.loadNorm ?? (wh.load != null ? (wh.load > 20 ? wh.load / 2800 : wh.load) : 0.75), 0, 2.5);
      ctl[o + 3] = surfaceCode(wh.surface ?? 'track');
      ctl[o + 4] = wh.lockIntensity != null ? sat(wh.lockIntensity) : (wh.locked || wh.lock ? (typeof wh.locked === 'number' ? sat(wh.locked) : 1) : 0);
      ctl[o + 5] = wh.spinIntensity != null ? sat(wh.spinIntensity) : (wh.spinning || wh.spin ? (typeof wh.spinning === 'number' ? sat(wh.spinning) : 1) : 0);
      ctl[P.WHEEL_FLAT + w] = sat(wh.flatSpot ?? 0);
      ctl[P.WHEEL_WEAR + w] = sat(wh.wear ?? 0);
    }
  }

  function writeOpponentsToCtl() {
    const ctl = host.ctl;
    for (let s = 0; s < P.OPP_VOICES; s++) {
      const o = P.OPPONENTS + s * P.OPP_STRIDE;
      const d = matcher.slotData[s];
      if (!d) {
        ctl[o + 0] = 0;
      } else {
        ctl[o + 0] = d.gain;
        ctl[o + 1] = d.pan;
        ctl[o + 2] = d.doppler;
        ctl[o + 3] = d.rpm;
        ctl[o + 4] = d.dist;
        ctl[o + 5] = d.behind;
        ctl[o + 6] = d.throttle;
        ctl[o + 7] = matcher.slotSerial[s];
      }
    }
    ctl[P.PACK_ENERGY] = matcher.pack.energy;
    ctl[P.PACK_PAN] = matcher.pack.pan;
    ctl[P.PACK_RPM] = matcher.pack.rpm;
    ctl[P.PACK_DOPPLER] = matcher.pack.doppler;
  }

  function traffic(list) {
    if (useFallback) {
      if (fallback && fallback.traffic) fallback.traffic(list);
      return;
    }
    matcher.updateFromLegacyList(list);
    writeOpponentsToCtl();
    host.pushState();
  }

  function crowd(level, pan = 0) {
    if (useFallback) {
      if (fallback && fallback.crowd) fallback.crowd(level);
      return;
    }
    host.ctl[P.CROWD_PROX] = sat(level ?? 0);
    host.ctl[P.CROWD_PAN] = clamp(pan, -1, 1);
    host.pushState();
  }

  function thunder(distance = 900, pan = 0, intensity = 1) {
    if (useFallback) return;
    host.sendEvent(EV.THUNDER, Math.max(40, distance), clamp(pan, -1, 1), sat(intensity));
  }

  function radio(opts = {}) {
    if (useFallback) {
      if (fallback && fallback.sfx) fallback.sfx('radio', opts);
      return;
    }
    host.sendEvent(EV.RADIO, sat(opts.gain ?? 0.9), clamp(opts.duckSeconds ?? 1.4, 0.4, 4.0));
  }

  function sfx(name, opts = {}) {
    if (useFallback) {
      if (fallback && fallback.sfx) fallback.sfx(name, opts);
      return;
    }
    const g = sat(opts.gain ?? 1);
    const pan = clamp(opts.pan ?? 0, -1, 1);
    switch (name) {
      case 'light':
        host.sendEvent(EV.LIGHT, g, 0);
        break;
      case 'lightsOut':
        host.sendEvent(EV.LIGHT, g, 1);
        break;
      case 'shift':
        host.sendEvent(EV.SHIFT, (opts.dir ?? 1) >= 0 ? 1 : -1, sat(opts.rpm ?? 0.85), sat(opts.load ?? 0.8));
        break;
      case 'shiftUp':
        host.sendEvent(EV.SHIFT, 1, sat(opts.rpm ?? 0.88), sat(opts.load ?? 0.85));
        break;
      case 'shiftDown':
        host.sendEvent(EV.SHIFT, -1, sat(opts.rpm ?? 0.72), sat(opts.load ?? 0.35));
        break;
      case 'drsOpen':
      case 'aeroOpen':
        host.sendEvent(EV.AERO, 1, g);
        break;
      case 'drsClose':
      case 'aeroClose':
        host.sendEvent(EV.AERO, 0, g);
        break;
      case 'overtakeOn':
        host.sendEvent(EV.OVERTAKE_ON, g);
        break;
      case 'radio':
        host.sendEvent(EV.RADIO, g, clamp(opts.duckSeconds ?? 1.4, 0.4, 4.0));
        break;
      case 'collision':
        host.sendEvent(EV.COLLISION, sat(opts.strength ?? 0.65), pan, contactMatCode(opts.kind || 'concrete'), sat(opts.debris ?? 0));
        break;
      case 'breakaway':
        host.sendEvent(EV.COLLISION, sat(opts.strength ?? 0.5), pan, 5, 0);
        break;
      case 'scrape':
        host.sendEvent(EV.COLLISION, sat(opts.strength ?? 0.45), pan, 2, contactMatCode(opts.kind || 'concrete'));
        break;
      case 'wheelGun':
        host.sendEvent(EV.WHEEL_GUN, g, pan, opts.mode ?? 1, opts.pitchMul ?? 1);
        break;
      case 'pitAction':
        host.sendEvent(EV.PIT_ACTION, opts.kind ?? 0, g, pan, opts.extra ?? 0);
        break;
      case 'kerb':
      case 'kerbHit':
        host.sendEvent(EV.KERB_HIT, sat(opts.strength ?? 0.6), pan);
        break;
      case 'bottom':
        host.sendEvent(EV.BOTTOM, sat(opts.strength ?? 0.65), opts.speed ?? lastSpeed);
        break;
      case 'splash':
        host.sendEvent(EV.SPLASH, sat(opts.strength ?? 0.7), pan);
        break;
      case 'thunder':
        host.sendEvent(EV.THUNDER, Math.max(40, opts.distance ?? 800), pan, sat(opts.intensity ?? 1));
        break;
      case 'cheer':
      case 'crowdCheer':
        host.sendEvent(EV.CROWD_CHEER, g, pan);
        break;
      case 'fastestLap':
        host.sendEvent(EV.CHIME, 0, g);
        break;
      case 'chequered':
        host.sendEvent(EV.CHIME, 1, g);
        break;
      case 'penalty':
        host.sendEvent(EV.CHIME, 2, g);
        break;
      case 'pitLimiter':
        host.sendEvent(EV.CHIME, 3, g);
        break;
      default:
        // Delegate menu UI clicks/back/tabs to legacy pack if available.
        if (fallback && fallback.sfx) fallback.sfx(name, opts);
        break;
    }
  }

  /** Delegate menu/results/podium music to js/audio.js so manager game music stays unchanged. */
  async function music(name) {
    const fb = await ensureFallback();
    if (fb && fb.music) fb.music(name);
  }

  /**
   * Full per-frame drive session update driven directly from `world`, `view`, and `events`.
   * Zero per-frame allocations. Handles current scalar `world.body` AND future 4-wheel fields
   * (`body.wheels`, `body.bottoming`, `view.weather.state`, `view.weather.onThunder`).
   */
  function updateSession(dt, world, view, events) {
    if (!world || !world.body) return;

    // Bind road_engineer's weather.onThunder listener once per weather instance.
    const vw = view && view.weather;
    if (vw && vw !== boundWeather && typeof vw.onThunder === 'function') {
      if (weatherUnsub) { try { weatherUnsub(); } catch (_) {} weatherUnsub = null; }
      boundWeather = vw;
      weatherUnsub = vw.onThunder((ev) => {
        if (!ev) return;
        thunder(ev.distance ?? 900, ev.pan ?? 0, ev.intensity ?? 1);
      });
    }

    const b = world.body;
    const wx = world.weather || {};
    const vws = vw && vw.state ? vw.state : null;
    const rain = sat(vws && vws.rain != null ? vws.rain : (wx.rain ?? 0));
    const wxWet = wx.wet ?? 0;
    const wet = sat(
      wxWet > 0.001 && b.wetUnder != null
        ? b.wetUnder
        : (vws && vws.wet != null ? vws.wet : (b.wetUnder ?? wxWet))
    );
    const cover = sat(vws && vws.cover != null ? vws.cover : 0);

    // Fallback path if the Drive sound host could not start.
    if (useFallback) {
      if (!fallback) return;
      const rpm01 = sat((bodyEngineRpm(b, world.pit) - RPM_IDLE) / RPM_SPAN);
      fallback.playerEngine({
        rpm: rpm01, throttle: b.throttle, speed: b.speed, gear: b.gear,
        limiter: b.limiter || (rpm01 > 0.985 && b.throttle > 0.5), overtake: b.overtakeActive,
      });
      fallback.environment({
        speed: b.speed, slip: b.slip, surface: b.surface, rumble: b.rumble, lockup: b.lockup, wind: 1,
      });
      if (events) {
        for (let i = 0; i < events.length; i++) {
          const e = events[i];
          if (e.type === 'lights') fallback.sfx('light');
          else if (e.type === 'go') { fallback.sfx('lightsOut'); fallback.crowd(0.75); }
          else if (e.type === 'aero') fallback.sfx(e.mode === 'straight' ? 'drsOpen' : 'drsClose', { gain: 0.7 });
          else if (e.type === 'hit') fallback.sfx('collision', { strength: clamp(e.strength / 18, 0.25, 1) });
          else if (e.type === 'lap' && e.best) fallback.sfx('fastestLap');
          else if (e.type === 'finish') { fallback.sfx('chequered'); fallback.crowd(0.85); }
        }
      }
      return;
    }

    const ctl = host.ctl;
    const pit = world.pit || null;
    const speed = Math.max(0, b.speed || 0);
    const pitStopped = !!(pit && pit.phase === 'stop');
    if (pitLaunchTimer > 0) pitLaunchTimer = Math.max(0, pitLaunchTimer - dt);
    const launchBoost = pitLaunchTimer > 0 ? Math.sin((pitLaunchTimer / 0.45) * Math.PI) : 0;

    const rpmHz = bodyEngineRpm(b, pit) + launchBoost * 1600;
    const rpmNorm = sat((rpmHz - RPM_IDLE) / RPM_SPAN);
    const thr = sat(Math.max(b.throttle || 0, launchBoost * 0.85));
    const brk = sat(b.brake || 0);
    const gear = b.reverse ? -1 : (b.gear | 0);
    // Pit limiter only stutters when actually rolling on the speed limit (clean idle when stationary/jacked in box)
    const atLimit = pit?.limit > 0 ? Math.abs(speed - pit.limit) < 0.7 : speed > 3.5;
    const pitLim = (b.limiter && !pitStopped && atLimit && pitLaunchTimer <= 0.14) ? 1 : 0;
    const revLim = (!b.limiter && (b.revLimiter || (rpmHz >= RPM_LIMITER && thr > 0.5))) ? 1 : 0;

    // 2026 MGU-K deploy (up to 350 kW) & harvest (up to 350 kW under braking/overrun).
    const hasErs = b.ers == null || b.ers > 0.02;
    const deploy = b.deployKw != null
      ? sat(b.deployKw / 350)
      : (b.deploy != null ? sat(b.deploy) : sat((b.overtakeActive ? 1.0 : 0.55) * thr * (hasErs ? 1 : 0) * (speed > 8 ? 1 : 0.25)));
    const harvest = b.harvestKw != null
      ? sat(b.harvestKw / 350)
      : (b.harvest != null ? sat(b.harvest) : sat((1 - thr * 3.5) * (0.32 + 0.68 * brk) * (speed > 10 ? 1 : 0)));

    // Power unit control vector.
    ctl[P.RPM] = rpmHz;
    ctl[P.THROTTLE] = thr;
    ctl[P.LOAD] = sat(thr * (0.68 + 0.32 * rpmNorm) + (b.overtakeActive ? 0.12 : 0));
    ctl[P.GEAR] = gear;
    ctl[P.SPEED] = speed;
    ctl[P.BRAKE] = brk;
    ctl[P.REV_LIMITER] = revLim;
    ctl[P.PIT_LIMITER] = pitLim;
    ctl[P.DEPLOY] = deploy;
    ctl[P.HARVEST] = harvest;
    ctl[P.OVERTAKE] = b.overtakeActive ? 1 : 0;
    ctl[P.ENGINE_LEVEL] = 1;
    ctl[P.CAMERA] = cameraCode(view && view.camera ? view.camera : 'chase');

    // Opponents, slipstream dirty-air buffeting & wet spray from cars ahead.
    matcher.updateFromWorld(b, world.cars, wet);
    writeOpponentsToCtl();

    // Place acoustics (tunnel, pit wall, under-stand, grandstand crowd proximity & pan).
    sampleTrackAcoustics(world, view, acoustics);
    const tunnel = Math.max(acoustics.tunnel, cover * 0.85);
    ctl[P.TUNNEL] = tunnel;
    ctl[P.PIT_WALL] = acoustics.pitWall;
    ctl[P.UNDER_STAND] = Math.max(acoustics.underStand, cover * (1 - tunnel));
    ctl[P.IN_PIT_LANE] = b.inPitLane ? 1 : 0;
    ctl[P.CROWD_PROX] = acoustics.crowdProx;
    ctl[P.CROWD_PAN] = acoustics.crowdPan;

    // Weather & wet road state (include per-wheel standing water depth & live weather puddle).
    let wheelWater = 0;
    if (b.wheels && b.wheels.length >= 4) {
      wheelWater = 0.25 * (
        sat(b.wheels[0].water != null ? b.wheels[0].water : (b.wheels[0].puddle || 0))
        + sat(b.wheels[1].water != null ? b.wheels[1].water : (b.wheels[1].puddle || 0))
        + sat(b.wheels[2].water != null ? b.wheels[2].water : (b.wheels[2].puddle || 0))
        + sat(b.wheels[3].water != null ? b.wheels[3].water : (b.wheels[3].puddle || 0))
      );
    }
    const vwsPuddle = vws && vws.puddle != null ? sat(vws.puddle) : 0;
    const bodyWater = b.waterDepth != null && b.waterDepth > 0.001 ? sat(b.waterDepth) : 0;
    const puddleBase = sat(
      bodyWater > 0 ? bodyWater
        : (b.puddle != null ? b.puddle : (wet > 0.35 && (b.offTrack || Math.abs(b.d || 0) > 3.5) ? (wet - 0.3) * 1.1 : 0))
    );
    const puddle = sat(Math.max(puddleBase, wheelWater, vwsPuddle));
    ctl[P.RAIN] = rain;
    ctl[P.WET] = wet;
    ctl[P.PUDDLE] = puddle;
    ctl[P.SPRAY_AHEAD] = matcher.pack.sprayAhead;
    ctl[P.SPRAY_PAN] = matcher.pack.sprayPan;

    // Continuous carbon-fibre barrier / bodywork scrape (manual, legacy wallHit, or Rapier contacts[]).
    const playerId = b.id || 'player';
    let scrapeLvl = sat(b.scrape != null ? b.scrape : (b.wallHit > 0.05 && speed > 4 ? sat(b.wallHit * speed / 35) : 0));
    let scrapePan = clamp(b.scrapePan != null ? b.scrapePan : ((b.d || 0) > 0 ? -0.7 : 0.7), -1, 1);
    let scrapeMat = contactMatCode(b.scrapeKind || 'concrete');
    if (b.contacts && b.contacts.length) {
      for (let i = 0; i < b.contacts.length; i++) {
        const c = b.contacts[i];
        if (!c || !c.scraping) continue;
        if (c.carA && c.carA !== 'player' && c.carB !== 'player' && c.carA !== playerId && c.carB !== playerId) continue;
        const lv = sat(((c.scrapeSpeed || 0) / 42) * clamp((c.impulse || 400) / 1400, 0.25, 1.0));
        if (lv > scrapeLvl) {
          scrapeLvl = lv;
          scrapePan = contactPan(c.point, b);
          scrapeMat = contactMatCode(c.kind);
        }
      }
    }
    ctl[P.SCRAPE_LVL] = scrapeLvl;
    ctl[P.SCRAPE_PAN] = scrapePan;
    ctl[P.SCRAPE_MAT] = scrapeMat;

    // Tyres & chassis (supports both 4-wheel array from physics_engineer and scalar world.body).
    const latG = b.gx != null ? clamp(b.gx, -8, 8) : (b.ay != null ? clamp(b.ay / 9.81, -8, 8) : 0);
    const lonG = b.gz != null ? clamp(b.gz, -8, 8) : (b.ax != null ? clamp(b.ax / 9.81, -8, 8) : 0);
    const bottoming = b.bottoming != null
      ? sat(b.bottoming)
      : sat((speed > 62 && (b.onKerb || b.rumble > 0.25) ? (speed - 62) / 36 * (0.4 + 0.6 * (b.rumble || 0)) : 0));

    ctl[P.SLIP] = sat(b.slip || 0);
    ctl[P.SLIP_ANGLE] = clamp(b.slipAngle != null ? b.slipAngle * 2.2 : (b.steerAngle != null ? b.steerAngle * 2.2 : (b.steer || 0)), -1, 1);
    ctl[P.LOCKUP] = sat(b.lockup || 0);
    ctl[P.WHEELSPIN] = sat(b.wheelspin || 0);
    ctl[P.SURFACE] = surfaceCode(b.surface || 'track');
    ctl[P.RUMBLE] = sat(b.kerbIntensity != null ? Math.max(b.rumble || 0, b.kerbIntensity) : (b.rumble || 0));
    ctl[P.BOTTOMING] = bottoming;
    ctl[P.WIND_MUL] = 1;
    ctl[P.SLIPSTREAM] = b.slipstream != null ? sat(b.slipstream) : matcher.pack.slipstream;
    ctl[P.LAT_G] = latG;
    ctl[P.LON_G] = lonG;

    if (b.wheels && b.wheels.length >= 4) {
      setWheels(b.wheels);
      // Detect sharp wheel suspension compression spikes (kerb drop-off / sausage kerb / heave bump).
      if (prevSuspCd > 0) prevSuspCd -= dt;
      if (prevSuspCd <= 0 && speed > 14) {
        let maxSV = 0, maxPan = 0;
        for (let i = 0; i < 4; i++) {
          const sv = Math.abs(b.wheels[i].suspVel || 0);
          if (sv > maxSV) { maxSV = sv; maxPan = b.wheels[i].left ? -0.55 : 0.55; }
        }
        if (maxSV > 0.65) {
          host.sendEvent(EV.SUSP_THUMP, sat((maxSV - 0.5) / 1.4), maxPan, speed);
          prevSuspCd = 0.14;
        }
      }
    } else {
      ctl[P.WHEEL_TELEM] = 0;
      const flatFallback = sat(b.flatSpotMax || 0);
      const wearFallback = sat(b.tyreWear || 0);
      for (let w = 0; w < 4; w++) {
        ctl[P.WHEEL_FLAT + w] = flatFallback;
        ctl[P.WHEEL_WEAR + w] = wearFallback;
      }
    }

    // Pit stop choreography timed directly to world.pit.stopElapsed & STOP_TIMING (<= 17 ms sync).
    if (pit) {
      const pPhase = pit.phase || 'idle';
      if (pPhase === 'stop') {
        const st = pit.stopElapsed || 0;
        const prevT = prevPitPhase === 'stop' ? prevPitStopT : -1;
        // t = 0.00 s: front & rear quick-jacks lift the car
        if (prevT < 0 && st >= 0) {
          host.sendEvent(EV.PIT_ACTION, 0, 0.95, 0, 0);
        }
        // t = 0.45 s: front wheel-off impact gun bursts (FL & FR)
        if (prevT < 0.45 && st >= 0.45) {
          host.sendEvent(EV.WHEEL_GUN, 0.96, -0.68, 1, 1.05);
          host.sendEvent(EV.WHEEL_GUN, 0.92, 0.68, 1, 0.98);
        }
        // t = 0.65 s: rear wheel-off impact gun bursts (RL & RR)
        if (prevT < 0.65 && st >= 0.65) {
          host.sendEvent(EV.WHEEL_GUN, 0.94, -0.58, 1, 0.93);
          host.sendEvent(EV.WHEEL_GUN, 0.90, 0.58, 1, 0.89);
        }
        // t = 1.15 s: fresh front tyres seated on hubs (rubber thunk)
        if (prevT < 1.15 && st >= 1.15) {
          host.sendEvent(EV.PIT_ACTION, 2, 0.92, -0.35, 0);
          host.sendEvent(EV.PIT_ACTION, 2, 0.85, 0.35, 0);
        }
        // t = 1.22 s: front wheel-on torque gun bursts (FL & FR)
        if (prevT < 1.22 && st >= 1.22) {
          host.sendEvent(EV.WHEEL_GUN, 1.00, -0.68, 2, 1.06);
          host.sendEvent(EV.WHEEL_GUN, 0.96, 0.68, 2, 1.00);
        }
        // t = 1.35 s: fresh rear tyres seated on hubs (rubber thunk)
        if (prevT < 1.35 && st >= 1.35) {
          host.sendEvent(EV.PIT_ACTION, 2, 0.92, 0.30, 0);
          host.sendEvent(EV.PIT_ACTION, 2, 0.85, -0.30, 0);
        }
        // t = 1.42 s: rear wheel-on torque gun bursts (RL & RR)
        if (prevT < 1.42 && st >= 1.42) {
          host.sendEvent(EV.WHEEL_GUN, 0.98, -0.58, 2, 0.94);
          host.sendEvent(EV.WHEEL_GUN, 0.94, 0.58, 2, 0.90);
        }
        // t = 2.05 s: jack quick-release latch snap
        if (prevT < 2.05 && st >= 2.05) {
          host.sendEvent(EV.PIT_ACTION, 1, 0.90, 0, 0);
        }
        // t = 2.24 s: four-tyre chassis drop thump onto tarmac
        if (prevT < 2.24 && st >= 2.24) {
          host.sendEvent(EV.PIT_ACTION, 1, 1.00, 0, 1);
        }
        prevPitStopT = st;
      } else {
        if (prevPitPhase === 'stop' && pPhase === 'out' && pitLaunchTimer <= 0.01) {
          host.sendEvent(EV.PIT_ACTION, 3, 0.95, 0, 0);
          pitLaunchTimer = 0.45;
        }
        prevPitStopT = -1;
      }
      prevPitPhase = pPhase;
    }

    ctl[P.ACTIVE] = 1;

    if (b.overtakeActive && !prevOvertake) {
      host.sendEvent(EV.OVERTAKE_ON, 0.65);
    }
    prevOvertake = !!b.overtakeActive;

    // Procedural transition triggers (kerb strike, plank bottoming hit, standing-water splash, gravel stones).
    const onKerb = !!b.onKerb || b.surface === 'kerb';
    if (onKerb && !prevOnKerb && speed > 14) {
      const kPan = clamp((b.d || 0) > 0 ? -0.65 : 0.65, -1, 1);
      host.sendEvent(EV.KERB_HIT, sat(speed / 65), kPan, speed);
    }
    prevOnKerb = onKerb;

    if (bottoming > 0.35 && prevBottoming <= 0.35) {
      host.sendEvent(EV.BOTTOM, bottoming, speed);
    }
    prevBottoming = bottoming;

    if (prevWetSplashCd > 0) prevWetSplashCd -= dt;
    if (puddle > 0.22 && speed > 18 && prevWetSplashCd <= 0) {
      host.sendEvent(EV.SPLASH, sat(puddle * speed / 55), clamp((b.d || 0) > 0 ? -0.4 : 0.4, -1, 1));
      prevWetSplashCd = 0.45 + Math.random() * 0.55;
    }

    if (prevGravelPingCd > 0) prevGravelPingCd -= dt;
    if (b.surface === 'gravel' && speed > 8 && prevGravelPingCd <= 0) {
      host.sendEvent(EV.GRAVEL_PING, sat(speed / 35), (Math.random() - 0.5) * 1.4);
      prevGravelPingCd = 0.04 + Math.random() * 0.08;
    }

    // Dispatch world events (shifts, start lights, Rapier contacts, legacy hits, aero, laps, finish, thunder/radio).
    let hadShiftEvent = false;
    let hadContactHit = false;
    if (events && events.length) {
      for (let i = 0; i < events.length; i++) {
        const e = events[i];
        if (!e) continue;
        if (e.type === 'shift') {
          hadShiftEvent = true;
          host.sendEvent(EV.SHIFT, e.dir >= 0 ? 1 : -1, rpmNorm, thr);
        } else if (e.type === 'lights') {
          host.sendEvent(EV.LIGHT, 0.92, 0);
        } else if (e.type === 'go') {
          host.sendEvent(EV.LIGHT, 1.0, 1);
          host.sendEvent(EV.CROWD_CHEER, 0.78, acoustics.crowdPan);
        } else if (e.type === 'aero') {
          host.sendEvent(EV.AERO, e.mode === 'straight' ? 1 : 0, 0.72);
        } else if (e.type === 'pit') {
          if (e.state === 'requested') {
            host.sendEvent(EV.PIT_ACTION, 4, 0.92, 0, 0);
          } else if (e.state === 'cancelled') {
            host.sendEvent(EV.PIT_ACTION, 5, 0.86, 0, 0);
          } else if (e.state === 'confirmed') {
            host.sendEvent(EV.PIT_ACTION, 6, 0.82, 0, 0);
          } else if (e.state === 'release') {
            if (pitLaunchTimer <= 0.01) {
              host.sendEvent(EV.PIT_ACTION, 3, 0.95, 0, 0);
              pitLaunchTimer = 0.45;
            }
          }
        } else if (e.type === 'breakaway') {
          if (e.carId && e.carId !== 'player' && e.carId !== playerId) continue;
          const bStr = clamp((e.speed || speed || 25) / 55, 0.22, 0.95);
          host.sendEvent(EV.COLLISION, bStr, clamp((b.d || 0) > 0 ? -0.45 : 0.45, -1, 1), 5, 0);
        } else if (e.type === 'contact') {
          if (e.carA && e.carA !== 'player' && e.carB !== 'player' && e.carA !== playerId && e.carB !== playerId) continue;
          const pan = contactPan(e.point, b);
          const mat = contactMatCode(e.kind);
          if (e.kind === 'kerb' || e.kind === 'sausage_kerb') {
            host.sendEvent(EV.SUSP_THUMP, sat((e.speed || 5) / 14), pan, Math.max(18, speed));
          } else if (mat === 5) {
            // Foam braking board / light sign hit: light plastic clatter, never a heavy wall hit
            hadContactHit = true;
            const sStr = clamp((e.speed || speed || 25) / 55, 0.22, 0.95);
            host.sendEvent(EV.COLLISION, sStr, pan, 5, 0);
          } else if (e.scraping) {
            const scStr = clamp(((e.scrapeSpeed || e.speed || 0) / 42) * clamp((e.impulse || 400) / 1400, 0.28, 1), 0.05, 1);
            if (scStr > 0.04) host.sendEvent(EV.COLLISION, scStr, pan, 2, mat);
          } else {
            hadContactHit = true;
            const str = impactEnergyNorm(e);
            const debrisAmt = e.detached ? 0.95 : sat((str - 0.30) / 0.65);
            host.sendEvent(EV.COLLISION, str, pan, mat, debrisAmt);
            if (e.detached) {
              // Extra crisp carbon-fibre snap & trailing scrape when a wing/wheel/part breaks off
              host.sendEvent(EV.COLLISION, clamp(str * 0.85, 0.35, 1), pan, 1, 0.9);
              host.sendEvent(EV.COLLISION, clamp(str * 0.65, 0.25, 0.9), pan, 2, mat);
            }
          }
        } else if (e.type === 'hit') {
          if (!hadContactHit) {
            const str = clamp(((e.strength != null ? e.strength : e.speed) || 8) / 18, 0.22, 1);
            host.sendEvent(EV.COLLISION, str, 0, e.kind === 'car' ? 1 : 0);
          }
        } else if (e.type === 'lap') {
          if (e.best) {
            host.sendEvent(EV.CHIME, 0, 0.85);
            host.sendEvent(EV.CROWD_CHEER, 0.55, acoustics.crowdPan);
          }
        } else if (e.type === 'finish') {
          host.sendEvent(EV.CHIME, 1, 0.92);
          host.sendEvent(EV.CROWD_CHEER, 0.88, acoustics.crowdPan);
        } else if (e.type === 'radio') {
          host.sendEvent(EV.RADIO, 0.9, clamp(e.duckSeconds ?? 1.4, 0.4, 4.0));
        } else if (e.type === 'thunder') {
          host.sendEvent(EV.THUNDER, Math.max(40, e.distance ?? 900), clamp(e.pan ?? 0, -1, 1), sat(e.intensity ?? 1));
        } else if (e.type === 'splash') {
          host.sendEvent(EV.SPLASH, sat(e.strength ?? 0.75), clamp(e.pan ?? 0, -1, 1));
        } else if (e.type === 'suspThump') {
          host.sendEvent(EV.SUSP_THUMP, sat(e.strength ?? 0.7), clamp(e.pan ?? 0, -1, 1), Math.max(12, e.speed ?? speed));
        } else if (e.type === 'wheelGun') {
          host.sendEvent(EV.WHEEL_GUN, sat(e.gain ?? 0.9), clamp(e.pan ?? 0.4, -1, 1));
        } else if (e.type === 'cheer') {
          host.sendEvent(EV.CROWD_CHEER, sat(e.level ?? 0.8), clamp(e.pan ?? acoustics.crowdPan, -1, 1));
        }
      }
    }

    // Catch gear change even if caller didn't emit a 'shift' event.
    if (!hadShiftEvent && Math.abs(gear - lastGear) === 1 && gear > 0 && lastGear > 0 && speed > 4) {
      host.sendEvent(EV.SHIFT, gear > lastGear ? 1 : -1, rpmNorm, thr);
    }
    lastGear = gear;
    lastSpeed = speed;

    host.pushState();
  }

  function pause() {
    paused = true;
    host.ctl[P.PAUSED] = 1;
    host.pushState();
    if (useFallback && fallback && fallback.pause) fallback.pause();
  }

  function resume() {
    paused = false;
    if (!hidden) {
      host.ctl[P.PAUSED] = 0;
      host.resume();
      host.pushState();
    }
    if (useFallback && fallback && fallback.resume) fallback.resume();
  }

  function stopSession() {
    // Leaving from a pause menu must not mute the next session on this host.
    paused = false;
    host.ctl[P.PAUSED] = hidden ? 1 : 0;
    lastGear = 0;
    host.ctl[P.ACTIVE] = 0;
    host.ctl[P.ENGINE_LEVEL] = 0;
    host.pushState();
    prevPitPhase = 'idle';
    prevPitStopT = -1;
    pitLaunchTimer = 0;
    if (weatherUnsub) { try { weatherUnsub(); } catch (_) {} weatherUnsub = null; }
    boundWeather = null;
    if (useFallback && fallback && fallback.stopSession) fallback.stopSession();
  }

  function preload() { /* the sample host loads its pack in init() */ }

  function ready() {
    return host.live || (useFallback && fallback && fallback.ready ? fallback.ready() : false);
  }

  function debug() {
    return {
      mode: host.live ? (wantSynth ? 'synth' : 'recordings') : (useFallback ? 'fallback-loops' : 'uninitialized'),
      sampleRate: host.sampleRate,
      paused,
      rpm: host.ctl[P.RPM],
      gear: host.ctl[P.GEAR],
      camera: host.ctl[P.CAMERA],
      meter: { ...host.meter },
    };
  }

  return {
    init,
    setVolumes,
    setCamera,
    setWheels,
    playerEngine,
    environment,
    traffic,
    crowd,
    thunder,
    radio,
    sfx,
    music,
    updateSession,
    pause,
    resume,
    stopSession,
    preload,
    ready,
    debug,
    // Expose host for offline harness synchronization.
    get _host() { return host; },
  };
}

export const driveAudio = createDriveAudio();
