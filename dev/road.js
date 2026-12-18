// Road, wet-road and rain look-dev test harness.
// URL params: ?circuit=spa&quality=high&wet=0&rain=0&line=0&s=120&hud=1
import * as THREE from 'three';
import { CIRCUITS } from '../js/circuits/index.js';
import { buildTrack } from '../js/track.js';
import { createCar, preloadCarAssets } from '../js/car.js';
import { loadVehicleAssets, createVehicle } from '../js/drive/vehicle.js';
import { teamById, driverById, TEAMS, DRIVERS } from '../js/data/season.js';
import { createRoadLook } from '../js/drive/look/road.js';
import { createWeather } from '../js/scenery/rain.js';
import { createPostFX } from '../js/race/postfx.js';

const Q = new URLSearchParams(location.search);
const circuitId = Q.get('circuit') || 'spa';
let quality = ['low', 'med', 'high'].includes(Q.get('quality')) ? Q.get('quality') : 'high';
const showHud = Q.get('hud') === '1';

const state = {
  s: +(Q.get('s') || 85),
  d: +(Q.get('d') || 0),
  wet: +(Q.get('wet') || 0),
  rain: +(Q.get('rain') || 0),
  line: Q.get('line') != null ? +Q.get('line') : +(Q.get('wet') || 0),
  speed: +(Q.get('speed') || 55),
  shotType: Q.get('shot') || 'chase',
  shotCut: true,
  time: 0,
  camSpec: { pos: [0.3, 1.3, -5.8], look: [0.0, 0.5, 16.0], fov: 56, frame: 'car' },
};

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight, false);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.04;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = quality !== 'low';
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(56, window.innerWidth / window.innerHeight, 0.12, 8000);

window.addEventListener('resize', () => {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  if (post && post.setSize) post.setSize(w, h, renderer.getPixelRatio());
});

const circuitEntry = CIRCUITS.find(c => c.id === circuitId) || CIRCUITS.find(c => c.id === 'spa') || CIRCUITS[0];
let circuit = null;

let track, env, sky = null, road = null, weather = null, post = null;
let carObj = null;
let mirrorEnabled = true;
let benchActive = false;
const carEntry = { id: 'hero', teamId: 'ferrari', x: 0, y: 0, z: 0, h: 0, s: 0, d: 0, v: state.speed, hidden: false, out: false, inPit: false };
const carsList = [carEntry];
const hudEl = document.getElementById('hud');
if (showHud && hudEl) hudEl.style.display = 'block';

const pose = { x: 0, y: 0, z: 0, h: 0, tx: 0, tz: 1, nx: 1, nz: 0, slope: 0 };
const v1 = new THREE.Vector3(), v2 = new THREE.Vector3();

function placeCar(sMetres, dMetres = 0) {
  const path = track.path;
  state.s = path.wrap(sMetres);
  state.d = dMetres;
  const a = path.at(state.s);
  pose.x = a.x + dMetres * a.nx;
  pose.y = a.y;
  pose.z = a.z + dMetres * a.nz;
  pose.h = a.h;
  pose.tx = a.tx; pose.tz = a.tz; pose.nx = a.nx; pose.nz = a.nz; pose.slope = a.slope;
  if (carObj) {
    carObj.group.position.set(pose.x, pose.y, pose.z);
    carObj.group.rotation.order = 'YXZ';
    carObj.group.rotation.set(-Math.atan(a.slope || 0), pose.h, 0);
    carObj.group.updateMatrixWorld(true);
  }
  carEntry.x = pose.x; carEntry.y = pose.y; carEntry.z = pose.z;
  carEntry.h = pose.h; carEntry.s = state.s; carEntry.d = dMetres; carEntry.v = state.speed;
  if (env && env.sun && env.sun.target) {
    const sunOff = env.sun.userData._off || (env.sun.userData._off = env.sun.position.clone().sub(env.sun.target.position));
    env.sun.target.position.set(pose.x, pose.y, pose.z);
    env.sun.position.set(pose.x + sunOff.x, pose.y + sunOff.y, pose.z + sunOff.z);
    env.sun.target.updateMatrixWorld(true);
  }
}

function applyCamera() {
  const sp = state.camSpec;
  v1.fromArray(sp.pos);
  v2.fromArray(sp.look);
  const autoWorld = Math.abs(sp.pos[0]) > 80 || Math.abs(sp.pos[2]) > 80;
  const useCar = sp.frame ? sp.frame === 'car' : !autoWorld;
  if (useCar && carObj) {
    carObj.group.updateMatrixWorld(true);
    v1.applyMatrix4(carObj.group.matrixWorld);
    v2.applyMatrix4(carObj.group.matrixWorld);
  }
  camera.position.copy(v1);
  camera.up.set(0, 1, 0);
  camera.lookAt(v2);
  if (sp.fov) camera.fov = sp.fov;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
}

let emaDt = 1 / 60, lastT = performance.now(), frames = 0;

function stepFrame(dt) {
  state.time += dt;
  applyCamera();
  if (track) track.update(dt, camera);
  if (carObj) {
    carObj.setState({ speed: state.speed, throttle: 0.7, brake: 0, steer: 0, gear: 5, rainLight: state.wet > 0.25 });
    carObj.update(dt);
  }
  if (weather) {
    const isOnb = state.shotType === 'cockpit' || state.shotType === 'onboard';
    const shotObj = { onboard: isOnb, type: isOnb ? 'onboard' : state.shotType, t: state.shotCut ? 0 : 1 };
    weather.update(dt, { weather: { rain: state.rain, wetness: state.wet, line: state.line } }, {
      speed: 1, paused: false, camera, shot: shotObj, focus: carEntry,
    });
    state.shotCut = false;
  }
  if (sky && sky.update) sky.update(dt, camera);
  if (road) road.update(dt, { camera, wet: state.wet, rain: state.rain, line: state.line, time: state.time });
  if (road && road.renderMirror && mirrorEnabled && Math.max(state.wet, state.rain * 0.5) > 0.02) {
    road.renderMirror(renderer, scene, camera);
  }
  if (post && post.render) post.render(scene, camera);
  else {
    renderer.render(scene, camera);
    if (weather && weather.renderLens) weather.renderLens(renderer);
  }
}

async function init() {
  await preloadCarAssets().catch(() => {});
  circuit = await circuitEntry.load();
  track = await buildTrack(circuit, { quality, renderer });
  scene.add(track.group);
  env = track.applyEnvironment(scene, renderer) || {};
  if (env.sun) env.sun.userData.manualTarget = true;

  // Use sky_artist's sky module if present
  try {
    const sm = await import('../js/drive/look/sky.js');
    if (sm && sm.createSky) {
      const preset = env.isNight ? 'night' : state.rain > 0.7 ? 'rain_storm' : state.rain > 0.2 ? 'overcast' : 'partly_cloudy';
      sky = await sm.createSky({ renderer, scene, quality, preset });
      const dome = scene.getObjectByName('sky');
      if (dome && sky.background !== dome) dome.visible = false;
      if (env.sun && sky.sun) {
        const d = env.sun.position.clone().sub(env.sun.target.position).length() || 300;
        env.sun.position.copy(env.sun.target.position).addScaledVector(sky.sun.direction, d);
        if (sky.sun.color) env.sun.color.copy(sky.sun.color);
        if (sky.sun.intensity != null) env.sun.intensity = sky.sun.intensity;
      }
      if (sky.exposure != null) renderer.toneMappingExposure = sky.exposure;
    }
  } catch (_) { /* temporary sky from track.applyEnvironment stays active */ }

  // Use new postfx if present, fallback to race postfx
  try {
    const pm = await import('../js/drive/look/post.js');
    post = (pm.createPostFX || pm.createPost)(renderer, { quality, night: !!env.isNight, samples: 4 });
  } catch (_) {
    post = createPostFX(renderer, { quality, night: !!env.isNight, samples: 4 });
  }
  post.setSize(window.innerWidth, window.innerHeight, renderer.getPixelRatio());

  const team = teamById.ferrari || TEAMS[0];
  const driver = driverById.leclerc || DRIVERS[0];
  const hasModel = await loadVehicleAssets().catch(() => false);
  carObj = hasModel
    ? createVehicle({ team, driver, quality, player: true, renderer })
    : createCar({ teamId: team.id, driverId: driver.id, team, driver, quality, sunShadow: !env.isNight && quality !== 'low', player: true, hero: true, drive: true });
  scene.add(carObj.group);

  const wctx = { scene, camera, renderer, path: track.path, track, scn: track.scenery, env, quality, cars: carsList, isNight: !!env.isNight, post };
  weather = createWeather(wctx);
  road = await createRoadLook({ renderer, scene, track, quality, sky, camera });

  placeCar(state.s, state.d);

  window.__dev = {
    cam(pos, look, fov, frame) {
      state.camSpec = { pos: [...pos], look: [...look], fov: fov || state.camSpec.fov, frame };
      applyCamera();
      stepFrame(1 / 60);
      return state.camSpec;
    },
    wet(w, line) {
      state.wet = Math.max(0, Math.min(1, +w || 0));
      state.line = line == null ? state.wet : Math.max(0, Math.min(1, +line));
      state.shotCut = true;
      stepFrame(1 / 60);
      return { wet: state.wet, line: state.line };
    },
    rain(r) {
      state.rain = Math.max(0, Math.min(1, +r || 0));
      stepFrame(1 / 60);
      return { rain: state.rain };
    },
    place(sMetres, dMetres = 0) {
      placeCar(+sMetres || 0, +dMetres || 0);
      state.shotCut = true;
      stepFrame(1 / 60);
      return { s: state.s, d: state.d, pos: [pose.x, pose.y, pose.z] };
    },
    speed(mps) {
      state.speed = +mps || 0;
      carEntry.v = state.speed;
      state.shotCut = true;
      stepFrame(1 / 60);
      return state.speed;
    },
    shot(type) {
      state.shotType = type || 'chase';
      state.shotCut = true;
      stepFrame(1 / 60);
      return state.shotType;
    },
    quality(q) {
      if (['low', 'med', 'high'].includes(q)) {
        quality = q;
        if (road && road.setQuality) road.setQuality(q);
        if (weather && weather.setQuality) weather.setQuality(q);
        if (post && post.setQuality) post.setQuality(q);
      }
      return quality;
    },
    async bench() {
      benchActive = true;
      const gl = renderer.getContext();
      const timerExt = renderer.capabilities.isWebGL2 ? gl.getExtension('EXT_disjoint_timer_query_webgl2') : null;
      const nextFrame = () => new Promise(r => requestAnimationFrame(r));
      const median = arr => {
        if (!arr.length) return null;
        const s = [...arr].sort((a, b) => a - b);
        const m = s.length >> 1;
        return Math.round(((s.length & 1) ? s[m] : 0.5 * (s[m - 1] + s[m])) * 1000) / 1000;
      };
      const mean = arr => arr.length ? Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 1000) / 1000 : null;

      // Add 4 realistic pack cars ahead on the spline so spray density matches a live race pack
      const savedCars = carsList.slice();
      const packOffsets = [
        { ds: 12, d: -2.2 }, { ds: 24, d: 1.8 }, { ds: 38, d: -1.1 }, { ds: 54, d: 2.3 },
      ];
      carsList.length = 1;
      for (let i = 0; i < packOffsets.length; i++) {
        const po = packOffsets[i];
        const a = track.path.at(track.path.wrap(state.s + po.ds));
        carsList.push({
          id: 'pack' + i, teamId: 'mclaren',
          x: a.x + po.d * a.nx, y: a.y, z: a.z + po.d * a.nz,
          h: a.h, s: track.path.wrap(state.s + po.ds), d: po.d, v: 62,
          hidden: false, out: false, inPit: false,
        });
      }
      state.speed = 62;
      carEntry.v = 62;
      state.camSpec = { pos: [0.0, 1.35, -5.8], look: [0.0, 0.65, 22.0], fov: 56, frame: 'car' };

      const mods = weather.modules;
      const runCase = async (cfg, warmup = 10, samples = 28) => {
        state.wet = cfg.wet;
        state.rain = cfg.rain;
        state.line = cfg.line;
        state.shotType = cfg.shot || 'chase';
        state.shotCut = true;
        mirrorEnabled = !!cfg.mirror;
        mods.rain.setEnabled(!!cfg.rainFx);
        mods.spray.setEnabled(!!cfg.sprayFx);
        mods.lens.setEnabled(!!cfg.lensFx);

        // Warm up allocations/shaders/particles
        for (let i = 0; i < warmup; i++) {
          stepFrame(1 / 60);
          await nextFrame();
        }
        gl.finish();

        const fullGpu = [], cpuMs = [], passGpu = [];
        const pendingFull = [], pendingPass = [];

        const drain = (pending, out) => {
          const disjoint = gl.getParameter(timerExt.GPU_DISJOINT_EXT);
          while (pending.length) {
            const q = pending[0];
            if (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) break;
            pending.shift();
            if (!disjoint) out.push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6);
            gl.deleteQuery(q);
          }
        };

        for (let i = 0; i < samples; i++) {
          if (timerExt) {
            drain(pendingFull, fullGpu);
            drain(pendingPass, passGpu);
          }
          const t0 = performance.now();
          let qFull = null;
          if (timerExt && !cfg.directPass && gl.getQuery(timerExt.TIME_ELAPSED_EXT, gl.CURRENT_QUERY) === null) {
            qFull = gl.createQuery();
            gl.beginQuery(timerExt.TIME_ELAPSED_EXT, qFull);
          }
          if (cfg.directPass === 'mirror') {
            state.time += 1 / 60;
            applyCamera();
            if (road) road.update(1 / 60, { camera, wet: state.wet, rain: state.rain, line: state.line, time: state.time });
            let qP = null;
            if (timerExt && gl.getQuery(timerExt.TIME_ELAPSED_EXT, gl.CURRENT_QUERY) === null) {
              qP = gl.createQuery();
              gl.beginQuery(timerExt.TIME_ELAPSED_EXT, qP);
            }
            if (road) road.renderMirror(renderer, scene, camera);
            if (qP) { gl.endQuery(timerExt.TIME_ELAPSED_EXT); pendingPass.push(qP); }
            if (post && post.render) post.render(scene, camera);
          } else if (cfg.directPass === 'lens') {
            state.time += 1 / 60;
            applyCamera();
            const isOnb = state.shotType === 'cockpit' || state.shotType === 'onboard';
            weather.update(1 / 60, { weather: { rain: state.rain, wetness: state.wet, line: state.line } }, {
              speed: 1, paused: false, camera, shot: { onboard: isOnb, type: isOnb ? 'onboard' : state.shotType, t: 1 }, focus: carEntry,
            });
            // Disable auto-hook briefly and time lens.render directly
            mods.lens.setEnabled(false);
            if (post && post.render) post.render(scene, camera);
            mods.lens.setEnabled(true);
            let qP = null;
            if (timerExt && gl.getQuery(timerExt.TIME_ELAPSED_EXT, gl.CURRENT_QUERY) === null) {
              qP = gl.createQuery();
              gl.beginQuery(timerExt.TIME_ELAPSED_EXT, qP);
            }
            mods.lens.render(renderer);
            if (qP) { gl.endQuery(timerExt.TIME_ELAPSED_EXT); pendingPass.push(qP); }
          } else {
            stepFrame(1 / 60);
          }
          if (qFull) { gl.endQuery(timerExt.TIME_ELAPSED_EXT); pendingFull.push(qFull); }
          cpuMs.push(performance.now() - t0);
          await nextFrame();
        }
        // Drain remaining GPU queries
        for (let k = 0; k < 12 && (pendingFull.length || pendingPass.length); k++) {
          await nextFrame();
          if (timerExt) {
            drain(pendingFull, fullGpu);
            drain(pendingPass, passGpu);
          }
        }
        for (const q of pendingFull) gl.deleteQuery(q);
        for (const q of pendingPass) gl.deleteQuery(q);

        const activePass = passGpu.filter(v => v > 0.015);
        return {
          gpuMedianMs: median(fullGpu),
          gpuMeanMs: mean(fullGpu),
          passGpuMedianMs: median(passGpu),
          passGpuMeanMs: mean(passGpu),
          passGpuActiveMeanMs: mean(activePass),
          cpuMedianMs: median(cpuMs),
          samples: fullGpu.length || passGpu.length,
          weather: { ...weather.stats },
          mirror: road ? road.stats().mirror : null,
        };
      };

      const out = { resolution: [renderer.domElement.width, renderer.domElement.height], hasGpuTimer: !!timerExt, tiers: {} };
      const savedQ = quality;

      // Measure dry vs wet base shader cost at high tier
      window.__dev.quality('high');
      out.dry_high_baseline = await runCase({ wet: 0, rain: 0, line: 0, mirror: false, rainFx: false, sprayFx: false, lensFx: false });

      for (const tier of ['high', 'med', 'low']) {
        window.__dev.quality(tier);
        const baseWet = await runCase({ wet: 0.95, rain: 0.95, line: 0.95, mirror: false, rainFx: false, sprayFx: false, lensFx: false });
        const mirrorFull = await runCase({ wet: 0.95, rain: 0.95, line: 0.95, mirror: true, rainFx: false, sprayFx: false, lensFx: false });
        const mirrorPass = await runCase({ wet: 0.95, rain: 0.95, line: 0.95, mirror: true, rainFx: false, sprayFx: false, lensFx: false, directPass: 'mirror' });
        const rainFull = await runCase({ wet: 0.95, rain: 0.95, line: 0.95, mirror: false, rainFx: true, sprayFx: false, lensFx: false });
        const sprayFull = await runCase({ wet: 0.95, rain: 0.95, line: 0.95, mirror: false, rainFx: false, sprayFx: true, lensFx: false });
        const lensFull = await runCase({ wet: 0.95, rain: 0.95, line: 0.95, shot: 'cockpit', mirror: false, rainFx: false, sprayFx: false, lensFx: true });
        const lensPass = await runCase({ wet: 0.95, rain: 0.95, line: 0.95, shot: 'cockpit', mirror: false, rainFx: false, sprayFx: false, lensFx: true, directPass: 'lens' });
        const allOn = await runCase({ wet: 0.95, rain: 0.95, line: 0.95, shot: 'chase', mirror: true, rainFx: true, sprayFx: true, lensFx: true });

        const dGpu = (x) => (x.gpuMedianMs != null && baseWet.gpuMedianMs != null)
          ? Math.round((x.gpuMedianMs - baseWet.gpuMedianMs) * 1000) / 1000 : null;
        out.tiers[tier] = {
          baseWetGpuMs: baseWet.gpuMedianMs,
          baseWetCpuMs: baseWet.cpuMedianMs,
          mirror: {
            deltaGpuMs: dGpu(mirrorFull),
            directPassGpuMedianMs: mirrorPass.passGpuMedianMs,
            directPassGpuMeanMs: mirrorPass.passGpuMeanMs,
            directPassActiveMeanMs: mirrorPass.passGpuActiveMeanMs,
            size: mirrorPass.mirror && mirrorPass.mirror.size,
            every: mirrorPass.mirror && mirrorPass.mirror.every,
            enabled: mirrorPass.mirror && mirrorPass.mirror.enabled,
          },
          rainSplashes: {
            deltaGpuMs: dGpu(rainFull),
            cpuMs: rainFull.weather.rainCpuMs,
            streaks: rainFull.weather.drops,
            splashes: rainFull.weather.splashes,
          },
          spray: {
            deltaGpuMs: dGpu(sprayFull),
            cpuMs: sprayFull.weather.sprayCpuMs,
            particles: sprayFull.weather.spray,
          },
          lensRain: {
            deltaGpuMs: dGpu(lensFull),
            directPassGpuMedianMs: lensPass.passGpuMedianMs,
            directPassGpuMeanMs: lensPass.passGpuMeanMs,
            cpuMs: lensPass.weather.lensCpuMs,
          },
          allCombined: {
            fullFrameGpuMs: allOn.gpuMedianMs,
            deltaGpuMs: dGpu(allOn),
            fullFrameCpuMs: allOn.cpuMedianMs,
          },
        };
      }

      // Restore state
      carsList.length = 0;
      for (const c of savedCars) carsList.push(c);
      window.__dev.quality(savedQ);
      mirrorEnabled = true;
      mods.rain.setEnabled(true);
      mods.spray.setEnabled(true);
      mods.lens.setEnabled(true);
      benchActive = false;
      return out;
    },
  };

  window.__stats = () => ({
    fps: Math.round(1 / Math.max(1e-4, emaDt)),
    frameMs: Math.round(emaDt * 10000) / 10,
    calls: post ? post.lastCalls : renderer.info.render.calls,
    tris: post ? post.lastTris : renderer.info.render.triangles,
    quality,
    circuit: circuit.id,
    s: Math.round(state.s),
    wet: state.wet,
    rain: state.rain,
    line: state.line,
    road: road ? road.stats() : null,
    weather: weather ? { ...weather.stats } : null,
  });

  // Render initial warm-up frames before signalling ready
  for (let i = 0; i < 4; i++) stepFrame(1 / 60);
  window.__ready = true;

  function loop(now) {
    requestAnimationFrame(loop);
    if (benchActive) return;
    const dt = Math.min(0.05, Math.max(0.001, (now - lastT) / 1000));
    lastT = now;
    emaDt += (dt - emaDt) * 0.08;
    frames++;
    stepFrame(dt);
    if (showHud && hudEl && (frames % 10 === 0)) {
      const st = window.__stats();
      hudEl.textContent = `${st.circuit} s=${st.s}m | ${st.quality} | wet=${st.wet.toFixed(2)} rain=${st.rain.toFixed(2)} | ${st.fps}fps (${st.frameMs}ms) ${st.calls} calls`;
    }
  }
  requestAnimationFrame(loop);
}

init().catch(e => {
  console.error('[dev/road]', e);
  window.__ready = false;
  window.__error = String(e && e.stack || e);
});
