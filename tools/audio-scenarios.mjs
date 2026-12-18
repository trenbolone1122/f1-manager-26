// Deterministic scripted driving scenarios driven by the REAL game world (`createWorld`)
// and four-wheel physics (`createDriveCar`). Runs identically in Node and headless Chromium
// (`dev/audio-bench.html` via `OfflineAudioContext`).

import { createWorld, STEP } from '../js/drive/world.js';
import { bodyEngineRpm } from '../js/drive/audio/index.js';

/**
 * Step a scenario timeline at `ctrlHz` (default 60 Hz) while stepping physics at 120 Hz.
 * Returns structured telemetry so Python analysis can overlay exact RPM, gear, throttle,
 * brake, speed, surface, wetness, and event timestamps onto every spectrogram.
 */
export async function runScenarioTimeline(spec, audio, opts = {}) {
  const ctrlHz = opts.ctrlHz || 60;
  const dtCtrl = 1 / ctrlHz;
  const totalTicks = Math.round(spec.duration * ctrlHz);
  const w = spec.setupWorld();

  // Lightweight view proxy matching what `updateSession` reads from `view`.
  const view = spec.setupView
    ? spec.setupView(w)
    : { camera: spec.camera || 'chase', track: null, weather: null };

  const telemetry = {
    name: spec.name,
    description: spec.description,
    camera: spec.camera || 'chase',
    duration: spec.duration,
    sampleRate: opts.sampleRate || 48000,
    ctrlHz,
    samples: [],
    events: [],
  };

  let physAcc = 0;

  for (let f = 0; f < totalTicks; f++) {
    const t = f * dtCtrl;
    const extraEvents = [];
    if (spec.preStep) spec.preStep(t, dtCtrl, w, view, audio, extraEvents);

    const ctl = spec.control ? spec.control(t, w, view) : { throttle: 0, brake: 0, steer: 0 };
    physAcc += dtCtrl;
    while (physAcc >= STEP - 1e-9) {
      w.step(STEP, ctl);
      physAcc -= STEP;
    }

    const drained = w.drain();
    const allEvents = extraEvents.length ? drained.concat(extraEvents) : drained;

    // Optional postStep hook (e.g. deterministic opponent pass-by trajectory or forced telemetry).
    if (spec.postStep) spec.postStep(t, dtCtrl, w, view, audio, allEvents);

    audio.updateSession(dtCtrl, w, view, allEvents);

    const b = w.body;
    const rpmHz = bodyEngineRpm(b, w.pit);
    telemetry.samples.push([
      +t.toFixed(4),
      +rpmHz.toFixed(1),
      +((b.speed || 0) * 3.6).toFixed(2),
      b.reverse ? -1 : (b.gear | 0),
      +(b.throttle || 0).toFixed(3),
      +(b.brake || 0).toFixed(3),
      view.camera || 'chase',
    ]);

    for (let i = 0; i < allEvents.length; i++) {
      const e = allEvents[i];
      if (!e) continue;
      telemetry.events.push({ t: +t.toFixed(4), ...e });
    }

    if (opts.onTick) await opts.onTick(t, dtCtrl, f, w, view);
  }

  return telemetry;
}

/** Milestone 1: Power unit verification suite. */
export function buildMilestone1Scenarios() {
  const standingStart = (camera) => ({
    name: `m1_standing_start_${camera}`,
    camera,
    description: `Monza standing start (${camera}): 1.0 s idle hold -> flat-out gears 1 to 8 -> top speed`,
    duration: 13.5,
    setupWorld() {
      const w = createWorld({ circuitId: 'monza', mode: 'trial' });
      w.body.place(0, 0, 0);
      return w;
    },
    control(t, w) {
      const auto = w.autoControls(1.0);
      if (t < 1.0) {
        const revHold = t > 0.52 && t < 0.88 ? 0.45 : 0;
        return { throttle: revHold, brake: 1, steer: 0, overtake: false };
      }
      return { throttle: 1, brake: 0, steer: auto.steer, overtake: t > 4.2 && t < 9.5 };
    },
  });

  const brakingZone = {
    name: 'm1_braking_zone_chase',
    camera: 'chase',
    description: 'Monza Turn 1 heavy braking zone: 345 km/h 8th gear -> lift/overrun -> hard brake & downshifts -> exit',
    duration: 10.0,
    setupWorld() {
      const w = createWorld({ circuitId: 'monza', mode: 'trial' });
      w.body.place(140, 0, 93);
      return w;
    },
    control(t, w) {
      const auto = w.autoControls(1.0);
      if (t < 1.8) return { throttle: 1, brake: 0, steer: auto.steer, overtake: true };
      if (t < 2.25) return { throttle: 0, brake: 0.14, steer: auto.steer, overtake: false };
      if (t < 4.15) {
        const needBrake = w.body.speed > 23.0 ? 0.96 : 0;
        return { throttle: 0, brake: needBrake, steer: auto.steer, overtake: false };
      }
      return { throttle: 1, brake: 0, steer: auto.steer, overtake: t > 6.2 };
    },
  };

  const cameraAndLimiters = {
    name: 'm1_camera_pit_pause',
    camera: 'chase',
    description: 'Camera crossfade (chase -> cockpit -> tcam -> nose -> chase), pit limiter stutter, pause/resume',
    duration: 12.0,
    setupWorld() {
      const w = createWorld({ circuitId: 'monza', mode: 'trial' });
      w.body.place(50, 0, 62);
      return w;
    },
    preStep(t, _dt, w, view, audio, events) {
      let cam = 'chase';
      if (t >= 1.8 && t < 3.6) cam = 'cockpit';
      else if (t >= 3.6 && t < 5.4) cam = 'tcam';
      else if (t >= 5.4 && t < 7.0) cam = 'nose';
      else cam = 'chase';
      if (view.camera !== cam) {
        view.camera = cam;
        events.push({ type: 'camera', mode: cam });
      }
      if (t >= 7.4 && !view._pitEntered) {
        view._pitEntered = true;
        w.body.place(120, 0, 22.2);
        events.push({ type: 'pitLimiter' });
      }
      if (t >= 9.8 && t < 10.6 && !view._paused) {
        view._paused = true;
        audio.pause();
        events.push({ type: 'pause' });
      } else if (t >= 10.6 && view._paused) {
        view._paused = false;
        audio.resume();
        events.push({ type: 'resume' });
      }
    },
    control(t, w) {
      const auto = w.autoControls(1.0);
      if (t >= 7.4 && t < 9.5) {
        w.body.limiter = true;
        return { throttle: 0.88, brake: w.body.speed > 22.4 ? 0.55 : 0, steer: auto.steer, limiter: true };
      }
      w.body.limiter = false;
      return { throttle: 0.90, brake: 0, steer: auto.steer, overtake: t >= 3.6 && t < 5.4 };
    },
  };

  return [
    standingStart('chase'),
    standingStart('cockpit'),
    brakingZone,
    cameraAndLimiters,
  ];
}

/** Milestone 2: Full-system driving audio verification suite (power unit + tyres + opponents + weather + place). */
export function buildMilestone2Scenarios() {
  // 1. Standing start with FIA 5 red lights countdown, lights out GO, crowd roar, gears 1..8
  const standingStartLights = {
    name: 'm2_standing_start_lights',
    camera: 'chase',
    description: 'Standing start: 5 red FIA start lights beeps -> lights-out GO + grandstand cheer -> full gears 1..8 launch',
    duration: 14.0,
    setupWorld() {
      const w = createWorld({ circuitId: 'monza', mode: 'trial' });
      w.body.place(0, 0, 0);
      return w;
    },
    preStep(t, _dt, _w, view, _audio, events) {
      const seq = [0.4, 0.9, 1.4, 1.9, 2.4];
      view._lIdx = view._lIdx || 0;
      if (view._lIdx < seq.length && t >= seq[view._lIdx]) {
        view._lIdx++;
        events.push({ type: 'lights', n: view._lIdx });
      }
      if (!view._went && t >= 3.0) {
        view._went = true;
        events.push({ type: 'go' });
      }
    },
    control(t, w) {
      const auto = w.autoControls(1.0);
      if (t < 3.0) {
        const launchRev = t > 2.2 ? 0.52 : 0;
        return { throttle: launchRev, brake: 1, steer: 0, overtake: false };
      }
      return { throttle: 1, brake: 0, steer: auto.steer, overtake: t > 6.5 };
    },
  };

  // 2. Heavy braking, real front tyre lock-up howl (ABS off), downshifts & low-speed carbon brake squeal
  const lockupAndBrakes = {
    name: 'm2_lockup_brake_squeal',
    camera: 'chase',
    description: 'Heavy braking (braking assist 0): 320 km/h downshifts + front lock-up howl -> low-speed glazed carbon brake squeal',
    duration: 10.0,
    setupWorld() {
      const w = createWorld({
        circuitId: 'monza',
        mode: 'trial',
        assists: { steering: 0, braking: 0, traction: 0, gears: 'auto', aero: 'auto' },
      });
      w.body.place(120, 0, 88); // 317 km/h on Monza straight
      return w;
    },
    control(t, w) {
      const auto = w.autoControls(1.0);
      if (t < 1.2) return { throttle: 1, brake: 0, steer: auto.steer };
      if (t < 3.8) {
        // Slam brakes hard without ABS to trigger genuine front lock-up howl from 4-wheel model
        return { throttle: 0, brake: 1.0, steer: auto.steer * 0.4 };
      }
      if (t < 6.8) {
        // Slow cruise around 10..18 m/s with moderate braking for glazed carbon brake squeal
        const sp = w.body.speed;
        return { throttle: sp < 10 ? 0.35 : 0.10, brake: sp > 7 ? 0.55 : 0.25, steer: auto.steer };
      }
      // Hard acceleration with rear wheelspin (TC=0)
      return { throttle: 1.0, brake: 0, steer: auto.steer };
    },
  };

  // 3. Kerbs (tooth frequency from speed), titanium plank bottoming, grass/gravel + pebble pings, suspension thump
  const kerbBottomOfftrack = {
    name: 'm2_kerb_bottoming_offtrack',
    camera: 'cockpit',
    description: 'Cockpit chassis test: left/right kerbs (tooth freq vs speed) -> titanium plank bottoming -> suspension thump -> grass & gravel',
    duration: 12.0,
    setupWorld() {
      const w = createWorld({ circuitId: 'monza', mode: 'trial' });
      w.body.place(100, 0, 48); // 173 km/h on main straight
      return w;
    },
    control(t, w) {
      const auto = w.autoControls(1.0);
      if (t < 3.5) return { throttle: 0.72, brake: 0, steer: auto.steer };
      if (t < 6.5) return { throttle: 1.0, brake: 0, steer: auto.steer, overtake: true };
      if (t < 9.2) return { throttle: 0.55, brake: 0, steer: auto.steer };
      return { throttle: 0.42, brake: 0.1, steer: auto.steer };
    },
    postStep(t, _dt, w, view, _audio, events) {
      const b = w.body;
      const wh = b.wheels;
      if (!wh || wh.length < 4) return;
      // 0.8..3.4 s: left wheels (FL, RL) riding concrete kerb while accelerating (rising tooth frequency!)
      if (t >= 0.8 && t < 3.4) {
        wh[0].surface = 'kerb'; wh[2].surface = 'kerb';
        b.onKerb = true; b.surface = 'kerb'; b.rumble = 0.85;
        if (!view._kMark) { view._kMark = true; events.push({ type: 'kerbStart' }); }
      }
      // 4.0..5.8 s: high-speed titanium plank bottoming scrape (Eau Rouge / Monza bump compression)
      if (t >= 4.0 && t < 5.8) {
        const pulse = 0.55 + 0.45 * Math.sin((t - 4.0) * 14);
        b.bottoming = pulse;
        if (!view._bMark) { view._bMark = true; events.push({ type: 'bottomStart' }); }
      }
      // 6.2 s: sharp kerb bump -> wheelbase-delayed front+rear suspension thump
      if (t >= 6.2 && !view._sMark) {
        view._sMark = true;
        events.push({ type: 'suspThump', strength: 0.92, pan: -0.5, speed: Math.max(40, b.speed) });
      }
      // 6.8..8.8 s: off-track grass run
      if (t >= 6.8 && t < 8.8) {
        for (let i = 0; i < 4; i++) wh[i].surface = 'grass';
        b.surface = 'grass'; b.offTrack = true;
        if (!view._gMark) { view._gMark = true; events.push({ type: 'grass' }); }
      }
      // 8.8..11.5 s: deep gravel trap + pebbles pinging off the carbon floor
      if (t >= 8.8 && t < 11.5) {
        for (let i = 0; i < 4; i++) wh[i].surface = 'gravel';
        b.surface = 'gravel'; b.offTrack = true;
        if (!view._grMark) { view._grMark = true; events.push({ type: 'gravel' }); }
      }
    },
  };

  // 4. Wet weather storm lap: rain bed, visor/halo drops, puddle plinks, wet tyre hiss, spray ahead, splashes, thunder, cover damping
  const wetStormLap = {
    name: 'm2_wet_storm_lap',
    camera: 'cockpit',
    description: 'Spa wet storm (cockpit): rain + visor drops + wet tyre hiss + cars-ahead spray + splashes + close & distant thunder + overpass cover',
    duration: 14.0,
    setupWorld() {
      const w = createWorld({
        circuitId: 'spa',
        mode: 'race',
        gridPos: 10,
        difficulty: 78,
        compound: 'W',
        weather: { rain: 0.92, wet: 0.95 },
      });
      w.phase = 'racing';
      w.body.place(1150, 0, 62); // Kemmel straight wet running
      return w;
    },
    setupView() {
      const listeners = [];
      return {
        camera: 'cockpit',
        track: null,
        weather: {
          state: { rain: 0.92, wet: 0.95, line: 0.90, overcast: 1.0, windX: 4, windZ: 2, lightningFlash: 0, cover: 0 },
          onThunder(fn) {
            listeners.push(fn);
            return () => { const idx = listeners.indexOf(fn); if (idx >= 0) listeners.splice(idx, 1); };
          },
          _fireThunder(distance, pan, intensity) {
            for (const fn of listeners) fn({ distance, pan, intensity });
          },
        },
      };
    },
    preStep(t, _dt, w, view, _audio, events) {
      // Simulate passing under an overpass/bridge (cover 0 -> 1 -> 0) from 8.5..10.5 s to verify rain damping!
      const cover = (t >= 8.5 && t <= 10.5) ? Math.sin(Math.PI * (t - 8.5) / 2.0) : 0;
      view.weather.state.cover = cover;
      if (t >= 8.5 && !view._covMark) { view._covMark = true; events.push({ type: 'cover' }); }

      // Fire thunder through road_engineer's exact `view.weather.onThunder` callback:
      // 1) Close crack + heavy rolling thunder at t = 2.2 s (380 m, pan -0.45)
      if (t >= 2.2 && !view._th1) {
        view._th1 = true;
        view.weather._fireThunder(380, -0.45, 1.0);
        events.push({ type: 'thunderClose', distance: 380 });
      }
      // 2) Standing-water splash surges at t = 5.0 s & t = 7.4 s
      if (t >= 5.0 && !view._sp1) { view._sp1 = true; events.push({ type: 'splash', strength: 0.95, pan: -0.35 }); }
      if (t >= 7.4 && !view._sp2) { view._sp2 = true; events.push({ type: 'splash', strength: 0.82, pan: 0.45 }); }
      // 3) Distant soft thunder rumble at t = 10.2 s (1650 m, pan +0.55)
      if (t >= 10.2 && !view._th2) {
        view._th2 = true;
        view.weather._fireThunder(1650, 0.55, 0.9);
        events.push({ type: 'thunderFar', distance: 1650 });
      }
      // Switch to chase cam at 11.2 s so both visor drops & exterior spray are captured
      if (t >= 11.2 && view.camera !== 'chase') {
        view.camera = 'chase';
        events.push({ type: 'camera', mode: 'chase' });
      }
    },
    control(t, w) {
      const auto = w.autoControls(0.92);
      return { throttle: auto.throttle, brake: auto.brake, steer: auto.steer };
    },
    postStep(t, _dt, w, view) {
      // Position one existing AI car 14 m ahead from 3.5..6.8 s to verify wet rooster-tail spray wash
      if (!view._sprayCar) view._sprayCar = w.cars.find((c) => !c.isPlayer);
      const sc = view._sprayCar;
      if (sc && t >= 3.5 && t <= 6.8) {
        const b = w.body;
        const sh = Math.sin(b.h), ch = Math.cos(b.h);
        sc.status = 'RUN';
        sc.x = b.x + sh * 14;
        sc.y = b.y;
        sc.z = b.z + ch * 14;
        sc.vx = b.vx;
        sc.vz = b.vz;
        sc.speed = b.speed;
      }
    },
  };

  // 5. Opponent cars: 22-car pack + dramatic close high-delta pass-by (Doppler + stereo L->R pan + behind occlusion LP + slipstream)
  const packAndPassby = {
    name: 'm2_pack_passby_doppler',
    camera: 'chase',
    description: '22-car Monza race grid + high-delta close pass-by (Doppler drop, behind occlusion LP -> bright alongside, L->R pan, slipstream)',
    duration: 11.0,
    setupWorld() {
      const w = createWorld({ circuitId: 'monza', mode: 'race', gridPos: 12, difficulty: 78 });
      // Start straight into racing phase with the pack rolling down the main straight
      w.phase = 'racing';
      w.body.place(120, 0, 56); // ~200 km/h
      return w;
    },
    control(t, w) {
      const auto = w.autoControls(0.90);
      // Cruise steadily at ~200 km/h during the scripted close pass-by window (4.5..9.5 s) so Doppler shift is unmistakable
      if (t >= 4.5 && t <= 9.5) {
        const sp = w.body.speed;
        return { throttle: sp < 54 ? 0.55 : 0.25, brake: sp > 58 ? 0.25 : 0, steer: auto.steer };
      }
      return { throttle: auto.throttle, brake: auto.brake, steer: auto.steer };
    },
    postStep(t, _dt, w, view, _audio, events) {
      const b = w.body;
      const sh = Math.sin(b.h), ch = Math.cos(b.h);
      // Right vector = (-ch, sh)
      const rx = -ch, rz = sh;

      // Keep 12 pack cars spread around the player (for full 6-LOD + far-field pack bed)
      if (!view._passCar) {
        view._passCar = w.cars.find((c) => !c.isPlayer);
      }
      const pCar = view._passCar;
      if (pCar && t >= 4.5 && t <= 9.5) {
        // Pass-by car blasts past at +38 m/s relative speed (~137 km/h faster, ~340 km/h!)
        // Sweeps from 85 m behind-left -> passes 2.8 m alongside at t = 7.0 s -> 85 m ahead-right!
        const dtPass = t - 7.0;
        const along = dtPass * 38.0; // -95 m to +95 m
        const lat = -2.8 + 5.6 * (1 / (1 + Math.exp(-dtPass * 1.6))); // sweeps from -2.8 m (left) to +2.8 m (right)
        pCar.status = 'RUN';
        pCar.x = b.x + sh * along + rx * lat;
        pCar.y = b.y;
        pCar.z = b.z + ch * along + rz * lat;
        const passSpd = b.speed + 38.0;
        pCar.vx = sh * passSpd;
        pCar.vz = ch * passSpd;
        pCar.speed = passSpd;
        pCar.rpm = 0.94;
        pCar.throttle = 1.0;
        if (Math.abs(dtPass) < 0.02 && !view._apexMark) {
          view._apexMark = true;
          events.push({ type: 'passbyApex' });
        }
      }
    },
  };

  // 6. Place acoustics & SFX: Monaco tunnel reverb -> pit-wall slapback -> grandstand crowd -> pit lane & wheel gun -> radio ducking -> collisions & scrape -> pause
  const monacoPlaceAndSfx = {
    name: 'm2_monaco_tunnel_place_sfx',
    camera: 'chase',
    description: 'Place acoustics: open -> Monaco tunnel FDN reverb -> pit-wall slapback -> pit lane & wheel guns -> radio ducking -> collisions & carbon scrape -> pause',
    duration: 14.0,
    setupWorld() {
      const w = createWorld({ circuitId: 'monaco', mode: 'trial' });
      w.body.place(1580, 0, 58); // Entering Monaco tunnel section
      return w;
    },
    setupView() {
      // Provide synthetic tunnel/stand geometry matching Monaco's tunnel (s = 1660..1940) & main straight stands
      return {
        camera: 'chase',
        weather: null,
        track: {
          scenery: {
            tunnels: [{ from: 1650, to: 1960 }],
          },
          plan: {
            stands: [],
            banners: [{ s: 2050 }],
          },
        },
      };
    },
    preStep(t, _dt, w, view, audio, events) {
      // Pit lane entry + wheel gun at t = 6.2..8.2 s
      if (t >= 6.2 && t < 8.2) {
        w.body.inPitLane = true;
        w.body.limiter = true;
        if (!view._pitMark) {
          view._pitMark = true;
          w.body.place(100, 0, 22.0);
          events.push({ type: 'pitLane' });
          events.push({ type: 'wheelGun', gain: 0.95, pan: 0.55 });
        }
        if (t >= 7.3 && !view._gun2) {
          view._gun2 = true;
          events.push({ type: 'wheelGun', gain: 0.85, pan: -0.45 });
        }
      } else {
        w.body.inPitLane = false;
        w.body.limiter = false;
      }

      // Team radio beep + 1.4 s sidechain ducking at t = 8.6 s
      if (t >= 8.6 && !view._radMark) {
        view._radMark = true;
        events.push({ type: 'radio', duckSeconds: 1.4 });
      }

      // Rapier contact events: car-to-car knock (10.2 s), Armco wall crunch + detached wing (11.1 s), TecPro thump (11.9 s) + wall scrape
      if (t >= 10.2 && !view._hit1) {
        view._hit1 = true;
        events.push({ type: 'contact', carA: 'player', carB: 'ai_1', kind: 'car', impulse: 3800, speed: 6, point: [w.body.x - 1.5, 0.5, w.body.z], damageDelta: 0.12, scraping: false });
      }
      if (t >= 11.1 && !view._hit2) {
        view._hit2 = true;
        events.push({ type: 'contact', carA: 'player', carB: null, kind: 'armco', impulse: 16500, speed: 18, point: [w.body.x + 1.8, 0.6, w.body.z], damageDelta: 0.45, detached: 'front_wing', scraping: false });
      }
      w.body.scrape = (t >= 11.25 && t <= 12.15) ? 0.85 : 0;
      w.body.scrapePan = 0.65;

      // Pause/resume click test 12.6..13.2 s
      if (t >= 12.6 && t < 13.2 && !view._paused) {
        view._paused = true;
        audio.pause();
        events.push({ type: 'pause' });
      } else if (t >= 13.2 && view._paused) {
        view._paused = false;
        audio.resume();
        events.push({ type: 'resume' });
      }
    },
    control(t, w) {
      const auto = w.autoControls(0.95);
      if (t >= 6.2 && t < 8.2) {
        return { throttle: 0.78, brake: w.body.speed > 22.4 ? 0.5 : 0, steer: auto.steer, limiter: true };
      }
      return { throttle: auto.throttle, brake: auto.brake, steer: auto.steer, overtake: t > 1.0 && t < 4.8 };
    },
  };

  // 7. Full-system 25-second Spa autopilot hot lap (La Source -> Eau Rouge -> Raidillon -> Kemmel -> Les Combes)
  // Gold-standard integrated -16 LUFS hot lap target + full-graph CPU benchmark!
  const hotlapSpa = {
    name: 'm2_hotlap_spa_integrated',
    camera: 'chase',
    description: '25 s Spa hot lap (full 22-car grid, Eau Rouge -> Raidillon -> Kemmel Straight -> Les Combes): -16 LUFS integrated target check',
    duration: 25.0,
    setupWorld() {
      const w = createWorld({ circuitId: 'spa', mode: 'race', gridPos: 6, difficulty: 82 });
      w.phase = 'racing';
      w.body.place(320, 0, 52); // Exit of La Source heading down toward Eau Rouge
      return w;
    },
    control(t, w) {
      const auto = w.autoControls(1.0);
      return { throttle: auto.throttle, brake: auto.brake, steer: auto.steer, overtake: t > 5.5 && t < 12.5 };
    },
  };

  return [
    standingStartLights,
    lockupAndBrakes,
    kerbBottomOfftrack,
    wetStormLap,
    packAndPassby,
    monacoPlaceAndSfx,
    hotlapSpa,
  ];
}

/** Milestone 3: Pit stop, energy/material crash + foam sign, wet spray/visor, wear & flat spot. */
export function buildMilestone3Scenarios() {
  // 1. Full end-to-end Spa pit stop driven by the REAL unmodified `world.pit` controller
  const pitStopFull = {
    name: 'm3_pit_stop_full',
    camera: 'chase',
    description: 'Real Spa world.pit full sequence: F request radio blip -> entry -> flat stuttering limiter -> 2.40s box (jack lift, 4 wheel-gun bursts, tyre thunks, jack drop) -> launch -> limiter -> exit',
    duration: 36.0,
    setupWorld() {
      const w = createWorld({ circuitId: 'spa', mode: 'race', gridPos: 1, useRapier: false });
      w.phase = 'racing';
      const P = w.track.path.pit;
      w.body.place(w.track.path.wrap(P.entryS - 55), 0, 32);
      // Mute distant AI cars from cluttering stationary pit measurements by parking them far away on track
      if (Array.isArray(w.cars)) {
        for (const c of w.cars) {
          if (c !== w.body) {
            c.s = w.track.path.wrap(P.entryS + 2600);
            c.speed = 50;
          }
        }
      }
      return w;
    },
    preStep(t, _dt, w, view) {
      if (t >= 0.40 && !view._req) {
        view._req = true;
        w.pit.toggleRequest(); // F key press -> radio confirmation blip
      }
      if (t >= 1.20 && !view._conf) {
        view._conf = true;
        w.pit.confirmSelection();
      }
    },
    postStep(t, _dt, w, view, _audio, events) {
      const p = w.pit;
      if (!p) return;
      // Record exact physics milestone markers for <= 30 ms onset verification
      if (p.inLimiter && !view._limOn) {
        view._limOn = true;
        events.push({ type: 'pitMark', label: 'limiter_on', onsetCheck: false });
      }
      if (!p.inLimiter && view._limOn && !view._limOff) {
        view._limOff = true;
        events.push({ type: 'pitMark', label: 'limiter_off', onsetCheck: false });
      }
      if (p.phase === 'stop') {
        const st = p.stopElapsed || 0;
        const prev = view._prevSt != null ? view._prevSt : -1;
        const marks = [
          [0.00, 'jack_lift'],
          [0.45, 'gun_front_off'],
          [0.65, 'gun_rear_off'],
          [1.15, 'thunk_front'],
          [1.22, 'gun_front_on'],
          [1.35, 'thunk_rear'],
          [1.42, 'gun_rear_on'],
          [2.05, 'jack_latch'],
          [2.24, 'jack_drop'],
        ];
        for (const [ts, label] of marks) {
          if (prev < ts && st >= ts) {
            events.push({ type: 'pitMark', label, stopElapsed: +st.toFixed(4), onsetCheck: true });
          }
        }
        view._prevSt = st;
      } else {
        if (view._prevPhase === 'stop' && p.phase === 'out') {
          events.push({ type: 'pitMark', label: 'box_launch', onsetCheck: true });
        }
        view._prevSt = -1;
      }
      view._prevPhase = p.phase;
    },
    control(_t, w) {
      const auto = w.autoControls(0.95);
      return { throttle: auto.throttle, brake: auto.brake, steer: auto.steer, overtake: false };
    },
  };

  // 2. Crash audio matrix: 3 impact energies (5 / 55 / 150 km/h) x 2 materials (armco, tyre) + foam sign breakaway
  const crashEnergyMatrix = {
    name: 'm3_crash_energy_matrix',
    camera: 'chase',
    description: 'Crash audio by impact energy & material: 5/55/150 km/h x (armco, tyre) + foam braking-board break-away clatter',
    duration: 12.5,
    setupWorld() {
      const w = createWorld({ circuitId: 'monza', mode: 'trial', useRapier: false });
      w.body.place(260, 0, 28);
      return w;
    },
    control(_t, w) {
      const auto = w.autoControls(1.0);
      return { throttle: 0.08, brake: 0, steer: auto.steer };
    },
    postStep(t, _dt, w, view, _audio, events) {
      // Keep car cruising gently (~90 km/h, quiet ~4200 RPM) on clean asphalt so every impact stands out clearly
      w.body.speed = 25;
      w.body.d = 0;
      w.body.surface = 'track';
      w.body.onKerb = false;
      w.body.offTrack = false;
      w.body.rpm = 0.06;
      w.body.rpmRaw = 4200;
      w.body.gear = 4;
      w.body.throttle = 0.08;
      w.body.brake = 0;

      const schedule = [
        // 5 km/h = 1.39 m/s -> E = 0.5 * 800 * 1.39^2 = 772 J (light scuff)
        { t: 1.0, key: 'armco_5',   kind: 'armco', speed: 1.39, energy: 772,    impulse: 1110,  damageDelta: 0.01, scraping: true,  scrapeDur: 0.28, pan: 0.55 },
        { t: 2.4, key: 'tyre_5',    kind: 'tyre',  speed: 1.39, energy: 772,    impulse: 1110,  damageDelta: 0.01, scraping: true,  scrapeDur: 0.22, pan: -0.55 },
        // 55 km/h = 15.28 m/s -> E = 0.5 * 800 * 15.28^2 = 93,370 J (medium hit)
        { t: 3.8, key: 'armco_55',  kind: 'armco', speed: 15.28, energy: 93370, impulse: 12220, damageDelta: 0.22, scraping: false, scrapeDur: 0.45, pan: 0.45 },
        { t: 5.4, key: 'tyre_55',   kind: 'tyre',  speed: 15.28, energy: 93370, impulse: 12220, damageDelta: 0.16, scraping: false, scrapeDur: 0.20, pan: -0.45 },
        // 150 km/h = 41.67 m/s -> E = 0.5 * 800 * 41.67^2 = 694,444 J (brutal nose-in)
        { t: 7.0, key: 'armco_150', kind: 'armco', speed: 41.67, energy: 694444, impulse: 33330, damageDelta: 0.85, detached: 'front_wing', scraping: false, scrapeDur: 0.65, pan: 0.20 },
        { t: 8.9, key: 'tyre_150',  kind: 'tyre',  speed: 41.67, energy: 694444, impulse: 33330, damageDelta: 0.58, scraping: false, scrapeDur: 0.25, pan: -0.20 },
        // Foam braking-board break-away at 180 km/h (50 m/s): light plastic/polystyrene clatter, zero sub-thump
        { t: 10.6, key: 'sign_foam', isBreakaway: true, kind: 'sign', speed: 50.0, energy: 120, pan: 0.35 },
      ];

      w.body.scrape = 0;
      w.body.scrapeMat = 0;
      for (const hit of schedule) {
        if (t >= hit.t && !view['_hit_' + hit.key]) {
          view['_hit_' + hit.key] = true;
          const pt = [w.body.x + hit.pan * 2.0, 0.5, w.body.z];
          if (hit.isBreakaway) {
            events.push({
              type: 'breakaway',
              carId: w.body.id || 'player',
              kind: 'sign',
              speed: hit.speed,
              point: pt,
              label: hit.key,
              onsetCheck: true,
            });
          } else {
            events.push({
              type: 'contact',
              carA: w.body.id || 'player',
              carB: null,
              kind: hit.kind,
              impulse: hit.impulse,
              speed: hit.speed,
              energy: hit.energy,
              point: pt,
              damageDelta: hit.damageDelta,
              detached: hit.detached || false,
              scraping: hit.scraping,
              label: hit.key,
              onsetCheck: true,
            });
          }
        }
        // Energy-scaled trailing scrape layer after structural hits
        if (!hit.isBreakaway && t >= hit.t + 0.04 && t <= hit.t + 0.04 + hit.scrapeDur) {
          const eMul = hit.energy < 2000 ? 0.22 : (hit.energy < 150000 ? 0.58 : 0.92);
          w.body.scrape = Math.max(w.body.scrape, eMul);
          w.body.scrapePan = hit.pan;
          w.body.scrapeMat = hit.kind === 'armco' ? 3 : 4;
        }
      }
    },
  };

  // 3. Dry vs Storm comparison at 100 / 200 / 300 km/h (chase) + Storm 200 km/h (cockpit halo/visor rain)
  const dryVsStormSpeeds = {
    name: 'm3_dry_vs_storm_speeds',
    camera: 'chase',
    description: 'Dry vs Storm + standing water at 100 / 200 / 300 km/h (chase) + Storm 200 km/h cockpit visor/halo rain',
    duration: 16.8,
    setupWorld() {
      const w = createWorld({ circuitId: 'spa', mode: 'trial', useRapier: false });
      w.body.place(1200, 0, 27.8);
      return w;
    },
    setupView() {
      const state = {
        mode: 'dry', rain: 0, wet: 0, line: 0, puddle: 0, spray: 0,
        wind: 1.5, windAngle: 0.4, cover: 0,
      };
      return {
        camera: 'chase',
        track: null,
        weather: { state, onThunder() { return () => {}; } },
      };
    },
    control(_t, w) {
      const auto = w.autoControls(1.0);
      return { throttle: 0.06, brake: 0, steer: auto.steer };
    },
    postStep(t, _dt, w, view, _audio, events) {
      const segs = [
        { t0: 0.0,  t1: 2.4,  label: 'dry_100',        kmh: 100, wet: 0,    rain: 0,    puddle: 0,    cam: 'chase' },
        { t0: 2.4,  t1: 4.8,  label: 'dry_200',        kmh: 200, wet: 0,    rain: 0,    puddle: 0,    cam: 'chase' },
        { t0: 4.8,  t1: 7.2,  label: 'dry_300',        kmh: 300, wet: 0,    rain: 0,    puddle: 0,    cam: 'chase' },
        { t0: 7.2,  t1: 9.6,  label: 'storm_100',      kmh: 100, wet: 0.98, rain: 0.95, puddle: 0.55, cam: 'chase' },
        { t0: 9.6,  t1: 12.0, label: 'storm_200',      kmh: 200, wet: 0.98, rain: 0.95, puddle: 0.72, cam: 'chase' },
        { t0: 12.0, t1: 14.4, label: 'storm_300',      kmh: 300, wet: 0.98, rain: 0.95, puddle: 0.88, cam: 'chase' },
        { t0: 14.4, t1: 16.8, label: 'storm_200_cock', kmh: 200, wet: 0.98, rain: 0.95, puddle: 0.72, cam: 'cockpit' },
      ];
      let seg = segs[segs.length - 1];
      for (const s of segs) { if (t >= s.t0 && t < s.t1) { seg = s; break; } }
      if (view._seg !== seg.label) {
        view._seg = seg.label;
        w.setWeather({ rain: seg.rain, wet: seg.wet });
        events.push({ type: 'segment', label: seg.label, kmh: seg.kmh, wet: seg.wet, cam: seg.cam });
      }
      view.camera = seg.cam;
      const ws = view.weather.state;
      ws.mode = seg.wet > 0.5 ? 'storm' : 'dry';
      ws.rain = seg.rain;
      ws.wet = seg.wet;
      ws.line = seg.wet * 0.92;
      ws.puddle = seg.puddle;
      ws.spray = seg.wet > 0.5 ? Math.min(1, seg.kmh / 260) : 0;
      ws.wind = seg.wet > 0.5 ? 11.5 : 1.5;

      // Hold constant low idle/coast RPM (4200) and exact rolling speeds centered on tarmac
      // so dry tyre roar wipeout, rising wet spray hiss, and cockpit visor rain are cleanly measurable.
      const spd = seg.kmh / 3.6;
      w.body.speed = spd;
      w.body.d = 0;
      w.body.surface = 'track';
      w.body.rpm = 0.05;
      w.body.rpmRaw = 4200;
      w.body.gear = seg.kmh < 150 ? 4 : (seg.kmh < 250 ? 6 : 8);
      w.body.throttle = 0.06;
      w.body.brake = 0;
      w.body.slip = 0;
      w.body.onKerb = false;
      w.body.offTrack = false;
      w.body.rumble = 0;
      w.body.kerbIntensity = 0;
      w.body.wetUnder = seg.wet;
      w.body.waterDepth = seg.puddle;
      if (Array.isArray(w.body.wheels)) {
        const load = 2100 + seg.kmh * 8;
        for (const wh of w.body.wheels) {
          wh.load = load;
          wh.slipAngle = 0;
          wh.slipRatio = 0;
          wh.locked = false;
          wh.surface = 0;
          wh.wear = 0;
          wh.flatSpot = 0;
          wh.wet = seg.wet;
          wh.water = seg.puddle;
          wh.puddle = seg.puddle;
          wh.suspVel = 0;
        }
      }
    },
  };

  // 4. Flat-spot speed-synchronous vibration (100 / 200 / 300 km/h) + Worn tyre early squeal onset
  const flatspotAndWear = {
    name: 'm3_flatspot_and_wear',
    camera: 'cockpit',
    description: 'Flat-spot FL tyre speed-synchronous thump (fresh vs flat @ 100/200/300 km/h) + worn tyre earlier squeal onset',
    duration: 12.0,
    setupWorld() {
      const w = createWorld({ circuitId: 'monza', mode: 'trial', useRapier: false });
      w.body.place(400, 0, 55.6);
      return w;
    },
    control(_t, w) {
      const auto = w.autoControls(1.0);
      return { throttle: 0.06, brake: 0, steer: auto.steer };
    },
    postStep(t, _dt, w, view, _audio, events) {
      const segs = [
        { t0: 0.0,  t1: 2.0,  label: 'fresh_200',     kmh: 200, flat: 0.00, wear: 0.00, slipA: 0.000, cam: 'cockpit' },
        { t0: 2.0,  t1: 4.0,  label: 'flat_100',      kmh: 100, flat: 0.85, wear: 0.25, slipA: 0.000, cam: 'cockpit' },
        { t0: 4.0,  t1: 6.0,  label: 'flat_200',      kmh: 200, flat: 0.85, wear: 0.25, slipA: 0.000, cam: 'cockpit' },
        { t0: 6.0,  t1: 8.0,  label: 'flat_300',      kmh: 300, flat: 0.85, wear: 0.25, slipA: 0.000, cam: 'cockpit' },
        { t0: 8.0,  t1: 10.0, label: 'corner_fresh',  kmh: 160, flat: 0.00, wear: 0.00, slipA: 0.041, cam: 'chase' },
        { t0: 10.0, t1: 12.0, label: 'corner_worn',   kmh: 160, flat: 0.00, wear: 0.88, slipA: 0.041, cam: 'chase' },
      ];
      let seg = segs[segs.length - 1];
      for (const s of segs) { if (t >= s.t0 && t < s.t1) { seg = s; break; } }
      view.camera = seg.cam;
      if (view._seg !== seg.label) {
        view._seg = seg.label;
        events.push({ type: 'segment', label: seg.label, kmh: seg.kmh, flat: seg.flat, wear: seg.wear });
      }
      const spd = seg.kmh / 3.6;
      w.body.speed = spd;
      w.body.d = 0;
      w.body.surface = 'track';
      w.body.onKerb = false;
      w.body.offTrack = false;
      w.body.rumble = 0;
      w.body.kerbIntensity = 0;
      w.body.rpm = 0.05;
      w.body.rpmRaw = 4200;
      w.body.gear = seg.kmh < 150 ? 4 : (seg.kmh < 250 ? 6 : 8);
      w.body.throttle = 0.06;
      w.body.brake = 0;
      w.body.slip = seg.slipA > 0 ? 0.30 : 0;
      w.body.flatSpotMax = seg.flat;
      w.body.tyreWear = seg.wear;
      if (Array.isArray(w.body.wheels)) {
        const load = 2600 + seg.kmh * 7;
        for (let i = 0; i < w.body.wheels.length; i++) {
          const wh = w.body.wheels[i];
          wh.load = load;
          wh.slipAngle = seg.slipA;
          wh.slipRatio = 0;
          wh.locked = false;
          wh.surface = 0;
          wh.wear = seg.wear;
          wh.flatSpot = i === 0 ? seg.flat : 0; // FL flat-spot
          wh.wet = 0;
          wh.puddle = 0;
          wh.suspVel = 0;
        }
      }
    },
  };

  return [
    pitStopFull,
    crashEnergyMatrix,
    dryVsStormSpeeds,
    flatspotAndWear,
  ];
}

export function buildScenarios(suite = 'm2') {
  if (suite === 'm1') return buildMilestone1Scenarios();
  if (suite === 'm3') return buildMilestone3Scenarios();
  if (suite === 'all') {
    return [
      ...buildMilestone1Scenarios(),
      ...buildMilestone2Scenarios(),
      ...buildMilestone3Scenarios(),
    ];
  }
  return buildMilestone2Scenarios();
}
