// Weather orchestration: shared overhead rain-cover depth pass, camera-wrapped optical
// precipitation & ground splashes, 3D forked storm lightning with acoustic thunder delay,
// volumetric car spray plumes, onboard visor lens rain, and derived storm atmosphere/grade.
//
// createWeather(ctx) -> { update(dt, snapshot, { speed, paused, camera, shot, focus }),
//                         renderCover(renderer, scene, camera), renderLens(renderer),
//                         setQuality(q), onThunder(fn), lightning, cover, state, stats, dispose() }
import * as THREE from 'three';
import { buildRaceLine } from '../ai.js';
import { createRainCover } from '../drive/look/mirror.js';
import { createRain, createStormLightning } from '../drive/look/rain.js';
import { createSpray } from '../drive/look/spray.js';
import { createLensRain } from '../drive/look/lensrain.js';
import { isRainCameraCut } from '../drive/look/rain-motion.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const sstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

export function createWeather(ctx) {
  const { scene, path, track, post, renderer, env, sky } = ctx;
  const night = !!ctx.isNight;
  let quality = ctx.quality || 'med';

  const state = {
    rain: 0,
    wet: 0,
    line: 0,
    overcast: 0,
    windX: 1.6,
    windZ: -0.8,
    lightningFlash: 0,
    cover: 0,
    init: false,
  };
  const stats = {
    drops: 0,
    splashes: 0,
    spray: 0,
    lamps: 0,
    lightningFlash: 0,
    rainCpuMs: 0,
    sprayCpuMs: 0,
    lensCpuMs: 0,
    lensGpuMs: 0,
    coverCpuMs: 0,
    coverDraws: 0,
    coverLastPassMs: 0,
    coverLastPassCalls: 0,
    coverRebuilds: 0,
  };

  // Capture baseline dry lighting & fog so weather modulates cleanly and restores on dispose
  const sunLight = (env && env.sun) || (scene && scene.getObjectByName('trackSun')) || null;
  const hemiLight = (env && env.hemi) || (scene && scene.getObjectByName('trackHemi')) || null;
  const baseSunIntensity = sunLight ? sunLight.intensity : (night ? 2.4 : 4.2);
  const baseSunColor = sunLight ? sunLight.color.clone() : new THREE.Color(0xffffff);
  const baseHemiIntensity = hemiLight ? hemiLight.intensity : (night ? 0.35 : 0.6);
  const baseHemiSky = hemiLight ? hemiLight.color.clone() : new THREE.Color(0xa8c2d8);
  const baseFogNear = scene && scene.fog ? scene.fog.near : 220;
  const baseFogFar = scene && scene.fog ? scene.fog.far : 3400;
  const baseFogColor = scene && scene.fog ? scene.fog.color.clone() : new THREE.Color(night ? 0x0b101a : 0x8ea4b8);
  const baseSkyPreset = sky && sky.preset ? sky.preset : (night ? 'night' : 'partly_cloudy');
  let curSkyPreset = baseSkyPreset;

  // 1D half-float racing line lateral offset texture for ground dryness along the racing line
  // Pre-built eagerly at init so mid-session N-key rain toggle never allocates or stalls mid-lap
  let lineSent = false;
  function makeLineTex() {
    let line = null;
    try { line = buildRaceLine(path); } catch (e) { console.warn('[weather] racing line', e); }
    const N = 2048, data = new Uint16Array(N);
    for (let i = 0; i < N; i++) {
      data[i] = THREE.DataUtils.toHalfFloat(line ? line.at((i / N) * path.length, 'd') : 0);
    }
    const t = new THREE.DataTexture(data, N, 1, THREE.RedFormat, THREE.HalfFloatType);
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.ClampToEdgeWrapping;
    t.minFilter = THREE.LinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.generateMipmaps = false;
    t.needsUpdate = true;
    return t;
  }
  let lineTex = path ? makeLineTex() : null;

  // Shared overhead rain-cover + local ground-height depth map (reused by road.js via scene.userData)
  const rainCover = createRainCover({ renderer, scene, track, quality });
  const rainSys = createRain({ scene, quality, isNight: night, rainCover, track });
  const lightning = createStormLightning({ scene, seed: (track && track.scenery && track.scenery.seed) || 0x51a7b221 });
  const spraySys = createSpray({ scene, path, cars: ctx.cars || [], quality, night });
  const lensSys = createLensRain({ renderer, post, quality, night });

  const prevPos = new THREE.Vector3();
  const vSkyGlow = new THREE.Vector3();
  const vSunDir = new THREE.Vector3(0.3, 0.85, 0.4);
  const vSunCol = new THREE.Vector3(0.5, 0.55, 0.6);
  const cSaveSun = new THREE.Color();
  const cSaveHemiSky = new THREE.Color();
  const cSaveHemiGnd = new THREE.Color();
  const cSaveFog = new THREE.Color();
  const cFogTmp = new THREE.Color();
  const cStormFogDay = new THREE.Color(0x526268);
  const cStormFogNight = new THREE.Color(0x0b1019);
  const cFlashTint = new THREE.Color(0xbfd8ff);
  const cStormSun = new THREE.Color(0x889da6);
  const cStormHemi = new THREE.Color(0x6d828c);

  let hadCam = false;
  let lastShot = null;
  let gustClock = 0;
  let lastAutoLightning = null;
  let lastWeatherActive = null;
  let appliedGrade = false;

  function deriveAtmosphere(rain, wet, overcast, flash, targetRain = rain) {
    const isNightNow = night || !!(sky && ((typeof sky.nightFactor === 'number' && sky.nightFactor > 0.5) || sky.preset === 'night'));

    // 1. Keep procedural volumetric sky preset aligned smoothly with daytime rain transitions:
    //    respond immediately to targetRain (e.g. N-key ON/HEAVY/OFF) with a single smooth 3.4s blend
    //    so sky clearing runs in lockstep with road drying instead of waiting for overcast decay.
    if (sky && !isNightNow && typeof sky.blendTo === 'function') {
      const wantPreset = targetRain <= 0.005
        ? baseSkyPreset
        : (targetRain > 0.55 || rain > 0.52)
          ? 'rain_storm'
          : (targetRain > 0.05 || rain > 0.12 || overcast > 0.45 ? 'overcast' : baseSkyPreset);
      if (wantPreset !== curSkyPreset) {
        curSkyPreset = wantPreset;
        const dur = !state.init ? 0.01 : (wantPreset === baseSkyPreset ? 3.5 : 3.2);
        try { sky.blendTo(wantPreset, dur); } catch (_) {}
      }
    }

    const activeAtmo = rain > 0.002 || wet > 0.002 || overcast > 0.002 || flash > 0.002;

    // Continuous ownership handoff: sky yields fog/sun/hemi whenever rain.js is modulating weather
    // so there is NEVER a threshold pop (previously 0.35 caused a 600 m fog jump & hemi jump)
    if (sky && typeof sky.setWeatherActive === 'function' && activeAtmo !== lastWeatherActive) {
      lastWeatherActive = activeAtmo;
      try { sky.setWeatherActive(activeAtmo); } catch (_) {}
    }

    // Coordinate lightning ownership: rain.js drives 3D bolts + sky flashes 1:1 whenever rain is active
    if (sky && typeof sky.setAutoLightning === 'function') {
      const autoOn = !activeAtmo;
      if (autoOn !== lastAutoLightning) {
        lastAutoLightning = autoOn;
        try { sky.setAutoLightning(autoOn); } catch (_) {}
      }
    }

    // Live baseline from procedural sky (uses effectiveIntensity so dry <-> wet handoff has zero hemi pop)
    const liveFogNear = (sky && sky.fog && sky.fog.near != null) ? sky.fog.near : baseFogNear;
    const liveFogFar = (sky && sky.fog && sky.fog.far != null) ? sky.fog.far : baseFogFar;
    const liveFogColor = (sky && sky.fog && sky.fog.color) ? sky.fog.color : baseFogColor;
    const liveSunInt = (sky && sky.sun && sky.sun.intensity != null) ? sky.sun.intensity : baseSunIntensity;
    const liveSunCol = (sky && sky.sun && sky.sun.color) ? sky.sun.color : baseSunColor;
    const liveHemiInt = (sky && sky.ambient && typeof sky.ambient.effectiveIntensity === 'number')
      ? sky.ambient.effectiveIntensity
      : ((sky && sky.ambient && sky.ambient.intensity != null) ? sky.ambient.intensity : baseHemiIntensity);
    const liveHemiSky = (sky && sky.ambient && sky.ambient.skyColor) ? sky.ambient.skyColor : baseHemiSky;
    const liveHemiGnd = (sky && sky.ambient && sky.ambient.groundColor) ? sky.ambient.groundColor : null;

    // 4. Optical raindrop lighting parameters (always fresh for streaks/splashes)
    if (sky && sky.sun && sky.sun.direction) {
      vSunDir.copy(sky.sun.direction).normalize();
    } else if (env && env.sunDir) {
      vSunDir.copy(env.sunDir).normalize();
    }
    if (isNightNow) {
      vSkyGlow.set(0.085, 0.105, 0.155);
      vSunCol.set(0.06, 0.075, 0.11);
    } else {
      const skyBri = 0.72 - 0.20 * rain;
      vSkyGlow.set(skyBri * 0.86, skyBri * 0.98, skyBri * 1.04);
      const sunBri = 0.40 / (1.0 + 2.8 * rain);
      vSunCol.set(sunBri * 0.95, sunBri * 1.0, sunBri * 1.02);
    }

    if (!activeAtmo) {
      if (appliedGrade) {
        // Settle fog/lights cleanly back onto live sky baseline on the exact frame rain finishes clearing
        if (scene && scene.fog) {
          scene.fog.color.copy(liveFogColor);
          scene.fog.near = liveFogNear;
          scene.fog.far = liveFogFar;
        }
        if (sunLight) {
          sunLight.intensity = liveSunInt;
          sunLight.color.copy(liveSunCol);
        }
        if (hemiLight) {
          hemiLight.intensity = liveHemiInt;
          hemiLight.color.copy(liveHemiSky);
          if (liveHemiGnd) hemiLight.groundColor.copy(liveHemiGnd);
        }
        appliedGrade = false;
        if (post && post.set) {
          post.set({
            drops: 0,
            exposure: 1,
            saturation: 1,
            contrast: 1,
            bloom: 1,
            lift: [0, 0, 0],
            gamma: [1, 1, 1],
            gain: [1, 1, 1],
          });
        }
      }
      return { fogNear: liveFogNear, fogFar: liveFogFar, fogColor: liveFogColor };
    }

    // 2. Physical visibility extinction -> tighten fog further on top of live sky.fog without fighting dry presets
    const baseK = 3.0 / Math.max(liveFogFar, 360);
    const stormK = baseK + (sky ? 0 : 2.0e-4 * overcast) + (isNightNow ? 2.0e-3 : 2.4e-3) * rain * rain;
    const minFar = isNightNow ? 360 : 340;
    const rainFar = clamp(3.0 / Math.max(stormK, 1e-5), minFar, liveFogFar);
    const fogFar = Math.min(liveFogFar, rainFar);
    const fogNear = Math.min(liveFogNear, clamp(fogFar * 0.10, 26, liveFogNear));

    if (scene && scene.fog) {
      if (sky) {
        // Lock directly to sky's storm horizon band so fog seamlessly meets the sky dome
        cFogTmp.copy(liveFogColor);
      } else if (isNightNow) {
        cFogTmp.copy(liveFogColor).lerp(cStormFogNight, clamp(rain * 0.65, 0, 1));
      } else {
        cFogTmp.copy(liveFogColor).lerp(cStormFogDay, clamp(overcast * 0.45 + rain * 0.55, 0, 1));
      }
      if (flash > 0.01) {
        // Keep night lightning fog lift subtle so distant skylines stay crisp against dark night sky
        cFogTmp.lerp(cFlashTint, flash * (isNightNow ? 0.032 : 0.30));
      }
      scene.fog.color.copy(cFogTmp);
      scene.fog.near = fogNear;
      scene.fog.far = fogFar;
      if (renderer && !sky) renderer.setClearColor(cFogTmp, 1);
    }

    // 3. Daylight attenuation (residual only when sky already carries overcast/rainStorm) + lightning flash kick
    const skyOv = (sky && typeof sky.overcast === 'number') ? sky.overcast : 0;
    const skyStorm = (sky && typeof sky.rainStorm === 'number') ? sky.rainStorm : (curSkyPreset === 'rain_storm' ? 1 : 0);
    const resOv = Math.max(0, overcast - skyOv);
    const resRain = Math.max(0, rain - skyStorm);

    if (sunLight) {
      if (isNightNow) {
        sunLight.intensity = liveSunInt * (1.0 - 0.08 * rain) + flash * 1.45;
        sunLight.color.copy(liveSunCol).lerp(cFlashTint, flash * 0.38);
      } else {
        const extraDim = sky
          ? 1.0 / (1.0 + 1.2 * resOv + 2.2 * resRain)
          : 1.0 / (1.0 + 1.85 * overcast + 3.2 * rain);
        sunLight.intensity = liveSunInt * extraDim + flash * 2.1;
        sunLight.color.copy(liveSunCol);
        if (!sky) sunLight.color.lerp(cStormSun, clamp(overcast * 0.65 + rain * 0.35, 0, 1));
        if (flash > 0.01) sunLight.color.lerp(cFlashTint, flash * 0.55);
      }
    }
    if (hemiLight) {
      if (isNightNow) {
        const nightHemiBase = (sky && sky.ambient && typeof sky.ambient.effectiveIntensity === 'number')
          ? sky.ambient.effectiveIntensity : baseHemiIntensity;
        hemiLight.intensity = nightHemiBase * (1.0 + 0.10 * rain) + flash * 0.72;
        hemiLight.color.copy(liveHemiSky);
        if (liveHemiGnd) hemiLight.groundColor.copy(liveHemiGnd);
      } else {
        const extraHemi = sky ? (1.0 - 0.12 * resRain) : (1.0 + 0.45 * overcast - 0.18 * rain);
        hemiLight.intensity = liveHemiInt * extraHemi + flash * 0.92;
        hemiLight.color.copy(liveHemiSky);
        if (liveHemiGnd) hemiLight.groundColor.copy(liveHemiGnd);
        if (!sky) hemiLight.color.lerp(cStormHemi, clamp(overcast * 0.7 + rain * 0.3, 0, 1));
        if (flash > 0.01) hemiLight.color.lerp(cFlashTint, flash * 0.45);
      }
    }

    // 5. Colour grade via post-processing:
    //    - Daytime rain -> grey-teal moody tint, reduced saturation, soft overcast contrast
    //    - Night rain   -> black tarmac preserved under rich saturated floodlight & livery colour
    if (post && post.set) {
      appliedGrade = true;
      if (isNightNow) {
        const sat = 1.0 + 0.16 * rain;
        const con = 1.0 + 0.12 * rain;
        post.set({
          drops: 0,
          saturation: sat,
          contrast: con,
          lift: [-0.005 * rain, 0.001 * rain, 0.008 * rain],
          gamma: [1.0, 1.0, 1.0],
          gain: [1.0, 1.0, 1.0 + 0.02 * rain],
          exposure: 1.0 + 0.12 * flash,
          bloom: 1.0 + 0.34 * rain + 0.10 * wet + 0.25 * flash,
        });
      } else {
        const sat = 1.0 - 0.18 * rain - 0.05 * overcast * (1.0 - rain);
        const con = 1.0 - 0.02 * rain;
        post.set({
          drops: 0,
          saturation: clamp(sat, 0.76, 1.05),
          contrast: con,
          lift: [0.0, 0.002 * rain, 0.006 * rain],
          gamma: [1.0, 1.0, 1.0],
          gain: [1.0 - 0.025 * rain, 1.0, 1.0 + 0.025 * rain],
          exposure: 1.0 + 0.14 * flash,
          bloom: 1.0 + 0.10 * rain + 0.22 * flash,
        });
      }
    }

    return { fogNear, fogFar, fogColor: scene && scene.fog ? scene.fog.color : cFogTmp };
  }

  function update(dt, snapshot, o = {}) {
    const w = snapshot && snapshot.weather;
    const cam = o.camera || ctx.camera;
    const speed = o.speed || 1;
    const paused = !!o.paused;

    const rain = w ? clamp(w.rain || 0, 0, 1) : 0;
    const wet = w ? clamp(w.wetness || 0, 0, 1) : 0;
    const line = w ? clamp(w.line == null ? wet : w.line, 0, 1) : 0;

    const spdMul = Math.max(1, Math.min(speed, 8));
    const kRain = state.init ? 1 - Math.exp(-dt * 1.35 * spdMul) : 1;
    const kWet  = state.init ? 1 - Math.exp(-dt * 0.95 * spdMul) : 1;
    state.rain += (rain - state.rain) * kRain;
    state.wet += (wet - state.wet) * kWet;
    state.line += (line - state.line) * kWet;

    const ovT = sstep(0, 1, Math.max(Math.min(1, state.rain * 2.1), state.wet * 0.72));
    state.overcast += (ovT - state.overcast) * (state.init ? 1 - Math.exp(-dt * 0.65 * spdMul) : 1);
    if (w) state.init = true;

    const ldt = paused ? 0 : Math.max(0, Math.min(0.1, dt || 0));
    gustClock += ldt;
    const gust = 1.0 + 0.24 * Math.sin(gustClock * 0.43) + 0.14 * Math.sin(gustClock * 1.17 + 1.2);
    state.windX = (1.6 + 4.4 * state.rain) * gust;
    state.windZ = (-0.8 - 2.0 * state.rain) * gust;

    // Track tunnel shelter estimate for audio engine & lens droplet suppression
    const focusS = o.focus && o.focus.s != null ? o.focus.s : null;
    const inTun = !!(focusS != null && track && track.scenery && typeof track.scenery.inTunnel === 'function' && track.scenery.inTunnel(focusS));
    state.cover += ((inTun ? 1 : 0) - state.cover) * (state.init ? 1 - Math.exp(-Math.max(ldt, 0.016) * 8) : 1);

    const coverActive = state.rain > 0.01 || state.wet > 0.01 || state.line > 0.01;
    if (rainCover && typeof rainCover.tickFrame === 'function') {
      rainCover.tickFrame(coverActive);
    }

    const active = state.rain > 0.004 || state.wet > 0.004 || state.line > 0.004 || state.overcast > 0.004;
    if (active && !lineTex && path) lineTex = makeLineTex();

    // Update road wetness uniforms & kerb/paint roughness; when procedural sky owns scene lighting/fog/PMREM,
    // shield sun/hemi/fog/environment from legacy environment.js setWeather overwrites.
    if (track && track.setWeather) {
      const arg = { overcast: state.overcast, rain: state.rain, wet: state.wet, line: state.line };
      if (lineTex && !lineSent && path) { arg.lineTex = lineTex; arg.length = path.length; lineSent = true; }
      if (sky) {
        const sI = sunLight ? sunLight.intensity : 0;
        if (sunLight) cSaveSun.copy(sunLight.color);
        const hI = hemiLight ? hemiLight.intensity : 0;
        if (hemiLight) { cSaveHemiSky.copy(hemiLight.color); cSaveHemiGnd.copy(hemiLight.groundColor); }
        const fN = scene && scene.fog ? scene.fog.near : 0;
        const fF = scene && scene.fog ? scene.fog.far : 0;
        if (scene && scene.fog) cSaveFog.copy(scene.fog.color);
        const prevEnv = scene ? scene.environment : null;

        track.setWeather(arg);

        if (sunLight) { sunLight.intensity = sI; sunLight.color.copy(cSaveSun); }
        if (hemiLight) { hemiLight.intensity = hI; hemiLight.color.copy(cSaveHemiSky); hemiLight.groundColor.copy(cSaveHemiGnd); }
        if (scene && scene.fog) { scene.fog.near = fN; scene.fog.far = fF; scene.fog.color.copy(cSaveFog); }
        if (scene) scene.environment = sky.envMap || prevEnv;
      } else {
        track.setWeather(arg);
      }
    }

    // Storm lightning scheduler & 3D bolt update (active in moderate-to-heavy storms)
    const stormRate = sstep(0.45, 0.95, state.rain);
    const flash = lightning.update(ldt, stormRate, cam, sky);
    state.lightningFlash = flash;

    const atmo = deriveAtmosphere(state.rain, state.wet, state.overcast, flash, rain);
    if (!cam) {
      const csDry = rainCover ? rainCover.stats() : null;
      stats.coverCpuMs = csDry ? csDry.cpuMs : 0;
      stats.coverDraws = csDry ? csDry.drawsPerFrame : 0;
      stats.coverLastPassMs = csDry ? csDry.lastPassCpuMs : 0;
      stats.coverLastPassCalls = csDry ? csDry.lastPassCalls : 0;
      stats.coverRebuilds = csDry ? csDry.rebuilds : 0;
      return;
    }

    const cut = !hadCam
      || !!o.cut
      || (o.shot && o.shot.t === 0)
      || (o.shot && o.shot !== lastShot && lastShot !== null && o.shot.t !== undefined && o.shot.t < dt * 1.5)
      || isRainCameraCut(prevPos, cam.position, dt, speed);
    lastShot = o.shot || null;
    prevPos.copy(cam.position);
    hadCam = true;

    const viewH = renderer && renderer.domElement ? (renderer.domElement.height || renderer.domElement.clientHeight || 720) : 720;
    const onboard = !!(o.shot && o.shot.onboard);

    // 1. Camera-wrapped optical rain streaks & ground elevation grid splashes
    const tR0 = performance.now();
    rainSys.update(dt, {
      rain: state.rain,
      wet: state.wet,
      windX: state.windX,
      windZ: state.windZ,
      camera: cam,
      speed,
      cut,
      paused,
      onboard,
      shot: o.shot,
      focus: o.focus,
      cars: ctx.cars || [],
      viewHeight: viewH,
      skyGlow: vSkyGlow,
      sunDir: vSunDir,
      sunColor: vSunCol,
      lightningFlash: flash,
      fogColor: atmo.fogColor,
      fogNear: atmo.fogNear,
      fogFar: atmo.fogFar,
    });
    const rainCpuMs = performance.now() - tR0;

    // 2. Volumetric car spray plumes, rooster tails, wheel-arch mist & rear rain-light glow
    spraySys.update(dt, {
      wet: state.wet,
      line: state.line,
      rain: state.rain,
      camera: cam,
      speed,
      paused,
      cut,
      shot: o.shot,
      focus: o.focus,
      carsList: ctx.cars || [],
    });

    // 3. Refractive onboard/cockpit helmet visor droplets & speed-driven streaks (suppressed under cover & in chase)
    const sprayStrength = onboard ? sstep(0.06, 0.7, state.line * 0.8 + state.wet * 0.2) * (1 - state.cover) : 0;
    lensSys.update(dt, {
      rain: onboard ? state.rain * (1 - state.cover) * 0.50 : 0,
      spray: sprayStrength * 0.65,
      speed,
      shot: o.shot,
      focus: o.focus,
      cut,
      paused,
    });

    // Export lightweight metrics for telemetry & benchmarking
    const rs = rainSys.stats();
    const ss = spraySys.stats();
    const ls = lensSys.stats();
    const cs = rainCover ? rainCover.stats() : null;
    stats.drops = rs.streaks;
    stats.splashes = rs.splashes;
    stats.lamps = rs.lamps;
    stats.spray = ss.particles;
    stats.lightningFlash = Math.round(flash * 100) / 100;
    stats.rainCpuMs = Math.round(rainCpuMs * 100) / 100;
    stats.sprayCpuMs = ss.cpuMs;
    stats.lensCpuMs = ls.cpuMs;
    stats.lensGpuMs = ls.gpuMs;
    stats.coverCpuMs = cs ? cs.cpuMs : 0;
    stats.coverDraws = cs ? cs.drawsPerFrame : 0;
    stats.coverLastPassMs = cs ? cs.lastPassCpuMs : 0;
    stats.coverLastPassCalls = cs ? cs.lastPassCalls : 0;
    stats.coverRebuilds = cs ? cs.rebuilds : 0;
  }

  function renderCover(rend, sc, cam) {
    if (!rainCover) return false;
    if (state.rain <= 0.01 && state.wet <= 0.01 && state.line <= 0.01) return false;
    return rainCover.render(rend || renderer, sc || scene, cam || ctx.camera);
  }

  return {
    update,
    renderCover,
    renderLens(r) { lensSys.render(r || renderer); },
    onThunder(fn) { return lightning.onThunder(fn); },
    lightning: {
      get flash() { return lightning.flash; },
      trigger(bearingRad, dist) { lightning.trigger(bearingRad, dist, ctx.camera, sky); },
    },
    cover: rainCover,
    state,
    stats,
    modules: { rain: rainSys, lightning, spray: spraySys, lens: lensSys, cover: rainCover },
    setQuality(q) {
      if (q === quality || (q !== 'low' && q !== 'med' && q !== 'high')) return;
      quality = q;
      rainCover.setQuality(q);
      rainSys.setQuality(q);
      spraySys.setQuality(q);
      lensSys.setQuality(q);
    },
    dispose() {
      rainSys.dispose();
      lightning.dispose();
      spraySys.dispose();
      lensSys.dispose();
      rainCover.dispose();
      if (lineTex) { lineTex.dispose(); lineTex = null; }
      if (post && post.set) {
        post.set({
          drops: 0,
          exposure: 1,
          saturation: 1,
          contrast: 1,
          bloom: 1,
          lift: [0, 0, 0],
          gamma: [1, 1, 1],
          gain: [1, 1, 1],
        });
      }
      if (track && track.setWeather) track.setWeather({ overcast: 0, rain: 0, wet: 0, line: 0 });
    },
  };
}

export default { createWeather };
