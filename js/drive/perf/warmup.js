// Hitch-free asynchronous session warm-up for Drive mode (Three.js r160, WebGL2).
//
// Pre-uploads every unique texture in the scene and compiles every shader program and variant
// (dry world, wet/rain road & weather, onboard near-pass, car LODs, mirrors, post-processing)
// before the session starts so the first corner, first rain shower, and first camera cut do not stall.
//
// Work is chunked so no single JavaScript task blocks the main thread for more than ~36 ms where
// it can be split, reporting progress via an optional onProgress({ phase, progress, detail }) callback.
import * as THREE from 'three';
import { preloadTyreMaps } from '../look/materials.js';

const TEX_KEYS = [
  'map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap',
  'bumpMap', 'alphaMap', 'lightMap', 'envMap', 'specularMap', 'specularColorMap',
  'specularIntensityMap', 'clearcoatMap', 'clearcoatNormalMap', 'clearcoatRoughnessMap',
  'sheenColorMap', 'sheenRoughnessMap', 'transmissionMap', 'thicknessMap', 'iridescenceMap',
];

const L_WORLD = 0;
const L_NEAR = 1;

let _lastPaintYieldMs = 0;

/**
 * Yields long enough for the browser to commit a painted frame (keeping the loading card
 * animating during heavy boot stages), with a short timer cap so hidden tabs never stall.
 */
export function yieldPaint(maxWaitMs = 48) {
  _lastPaintYieldMs = performance.now();
  if (typeof requestAnimationFrame !== 'function') {
    return new Promise(resolve => setTimeout(resolve, 0));
  }
  return new Promise(resolve => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      _lastPaintYieldMs = performance.now();
      resolve();
    };
    const timer = setTimeout(finish, maxWaitMs);
    requestAnimationFrame(() => setTimeout(finish, 0));
  });
}

export function yieldToBrowser() {
  const now = performance.now();
  if (typeof requestAnimationFrame === 'function' && now - _lastPaintYieldMs >= 32) {
    return yieldPaint(48);
  }
  return new Promise(resolve => setTimeout(resolve, 0));
}

/**
 * Runs fn(item, index) over items while yielding to the browser whenever a chunk exceeds budgetMs.
 */
export async function runChunked(items, fn, { budgetMs = 36, onStep } = {}) {
  let maxChunkMs = 0;
  let chunkStart = performance.now();
  for (let i = 0; i < items.length; i++) {
    fn(items[i], i);
    const elapsed = performance.now() - chunkStart;
    if (elapsed >= budgetMs) {
      if (elapsed > maxChunkMs) maxChunkMs = elapsed;
      if (onStep) onStep(i + 1, items.length);
      await yieldToBrowser();
      chunkStart = performance.now();
    }
  }
  const finalElapsed = performance.now() - chunkStart;
  if (finalElapsed > maxChunkMs) maxChunkMs = finalElapsed;
  if (onStep) onStep(items.length, items.length);
  return maxChunkMs;
}

function addTex(set, t) {
  if (t && t.isTexture) set.add(t);
}

function collectFromMaterial(mat, texSet, matSet) {
  if (!mat || matSet.has(mat)) return;
  matSet.add(mat);
  for (let i = 0; i < TEX_KEYS.length; i++) {
    addTex(texSet, mat[TEX_KEYS[i]]);
  }
  if (mat.uniforms) {
    for (const k in mat.uniforms) {
      const u = mat.uniforms[k];
      if (u && u.value) addTex(texSet, u.value);
    }
  }
  if (mat.userData) {
    const ud = mat.userData;
    if (ud.uniforms) {
      for (const k in ud.uniforms) {
        const u = ud.uniforms[k];
        if (u && u.value) addTex(texSet, u.value);
      }
    }
    if (ud.paintUniforms) {
      for (const k in ud.paintUniforms) {
        const u = ud.paintUniforms[k];
        if (u && u.value) addTex(texSet, u.value);
      }
    }
  }
}

function collectSceneResources(scene, extraRoots = []) {
  const texSet = new Set();
  const matSet = new Set();
  if (scene) {
    addTex(texSet, scene.environment);
    addTex(texSet, scene.background);
  }
  const visit = (root) => {
    if (!root || typeof root.traverse !== 'function') return;
    root.traverse((obj) => {
      if (!obj.material) return;
      if (Array.isArray(obj.material)) {
        for (let i = 0; i < obj.material.length; i++) collectFromMaterial(obj.material[i], texSet, matSet);
      } else {
        collectFromMaterial(obj.material, texSet, matSet);
      }
    });
  };
  visit(scene);
  for (const r of extraRoots) visit(r);
  return { textures: [...texSet], materials: [...matSet] };
}

/**
 * Warms up all textures, shader programs, and runtime variants before the race/trial begins.
 *
 * opts: {
 *   renderer, scene, camera,
 *   post?, cars?, player?, weather?, road?, cockpit?, carProbe?,
 *   extraRoots?: THREE.Object3D[],   // e.g. preloaded car LOD prototypes not currently visible
 *   budgetMs?: number,               // max ms per main-thread chunk (default 36 ms)
 *   onProgress?: ({ phase, progress, detail }) => void,
 *   isCancelled?: () => boolean,
 * }
 */
export async function warmupSession(opts = {}) {
  const {
    renderer,
    scene,
    camera,
    post = null,
    cars = [],
    player = null,
    weather = null,
    road = null,
    cockpit = null,
    carProbe = null,
    warmCockpit = null,
    cockpitMirrorsEnabled = true,
    roadMirrorEnabled = true,
    extraRoots = [],
    budgetMs = 36,
    onProgress = null,
    isCancelled = null,
  } = opts;

  if (!renderer || !scene || !camera) {
    return { skipped: true, reason: 'missing-renderer-scene-camera', totalMs: 0 };
  }

  const cancelled = () => !!(isCancelled && isCancelled());
  const emit = (phase, progress, detail) => {
    if (onProgress) {
      try { onProgress({ phase, progress: Math.max(0, Math.min(1, progress)), detail }); } catch (_) { /* ignore */ }
    }
  };

  const tStart = performance.now();
  const gl = renderer.getContext();
  const parallelCompile = !!(gl && gl.getExtension('KHR_parallel_shader_compile'));
  const hasCompileAsync = typeof renderer.compileAsync === 'function';
  let maxChunkMs = 0;
  let passesRun = 0;
  const steps = [];
  const progLen = () => (renderer.info && renderer.info.programs ? renderer.info.programs.length : 0);
  const recordStep = (name, t0, p0) => {
    const dt = performance.now() - t0;
    steps.push({ name, ms: Math.round(dt * 10) / 10, progsDelta: progLen() - p0, progs: progLen() });
    return dt;
  };
  const recordChunk = (t0, stepName, p0) => {
    const dt = performance.now() - t0;
    if (dt > maxChunkMs) maxChunkMs = dt;
    if (stepName) steps.push({ name: stepName, ms: Math.round(dt * 10) / 10, progsDelta: p0 != null ? progLen() - p0 : 0, progs: progLen() });
    return dt;
  };

  // Save state we touch temporarily so warmup leaves zero visual side effects
  const savedVis = new Map();
  const savedFrustum = new Map();
  const savedCastShadow = new Map();
  const savedInstCount = new Map();
  const savedGeoInstCount = new Map();
  const savedNear = camera.near;
  const savedFar = camera.far;
  const savedLayerMask = camera.layers.mask;
  const savedFog = scene.fog;
  const savedAutoClear = renderer.autoClear;
  const savedShadowAuto = renderer.shadowMap ? renderer.shadowMap.autoUpdate : false;
  const savedRT = renderer.getRenderTarget();
  const savedCarLods = [];
  const savedLayers = new Map();
  const savedWeather = weather && weather.state
    ? {
        rain: weather.state.rain,
        wet: weather.state.wet,
        line: weather.state.line,
        overcast: weather.state.overcast,
        init: weather.state.init,
      }
    : null;
  const savedRoad = road && road.stats ? road.stats() : null;
  let touchedCockpitView = false;
  let restored = false;

  let tinyRT = null;

  try {
    emit('textures', 0.05, 'Uploading textures');
    await yieldToBrowser();
    if (cancelled()) return { cancelled: true, totalMs: Math.round(performance.now() - tStart) };

    // 0b. Preload lazy inter/wet tyre compound normal maps behind the loading screen so mid-lap rain/pit swaps never stall
    if (typeof preloadTyreMaps === 'function') {
      emit('textures', 0.04, 'Preloading tyre compound maps');
      const tTyre = performance.now(), pTyre = progLen();
      try { await preloadTyreMaps(renderer); } catch (_) { /* ignore */ }
      recordStep('preloadTyreMaps', tTyre, pTyre);
      if (cancelled()) return { cancelled: true, totalMs: Math.round(performance.now() - tStart) };
    }

    // 1. Upload every unique texture in <= budgetMs chunks
    const tTex = performance.now(), pTex = progLen();
    const { textures, materials } = collectSceneResources(scene, extraRoots);
    const texChunkMax = await runChunked(
      textures,
      (tex) => {
        try { renderer.initTexture(tex); } catch (_) { /* ignore */ }
      },
      {
        budgetMs,
        onStep: (done, total) => {
          const frac = total ? done / total : 1;
          emit('textures', 0.05 + frac * 0.30, `Textures ${done}/${total}`);
        },
      }
    );
    if (texChunkMax > maxChunkMs) maxChunkMs = texChunkMax;
    recordStep('initTextures', tTex, pTex);
    if (cancelled()) return { cancelled: true, totalMs: Math.round(performance.now() - tStart) };

    // 2. Temporarily reveal hidden scene objects (including parent Groups/Object3Ds, rain streaks, spray, sparks, debris,
    // driver, all LODs), prime 0-count InstancedMesh/InstancedBufferGeometry so WebGL2 compiles & binds them, and disable
    // frustum culling during compile so every shader variant gets compiled behind the loading screen.
    emit('shaders', 0.38, 'Preparing shader variants');
    let tc = performance.now();
    scene.traverse((obj) => {
      if (obj !== scene && !obj.visible) {
        savedVis.set(obj, false);
        obj.visible = true;
      }
      if (obj.isMesh || obj.isPoints || obj.isLine || obj.isSprite) {
        if (obj.frustumCulled) {
          savedFrustum.set(obj, true);
          obj.frustumCulled = false;
        }
        if (obj.isInstancedMesh && obj.count === 0 && obj.instanceMatrix && obj.instanceMatrix.count > 0) {
          savedInstCount.set(obj, 0);
          obj.count = 1;
        }
        const geo = obj.geometry;
        if (geo && geo.isInstancedBufferGeometry && geo.instanceCount === 0 && !savedGeoInstCount.has(geo)) {
          let cap = 0;
          const attrs = geo.attributes;
          for (const k in attrs) {
            const a = attrs[k];
            if (a && a.isInstancedBufferAttribute && a.count > 0) { cap = a.count; break; }
          }
          if (cap > 0) {
            savedGeoInstCount.set(geo, 0);
            geo.instanceCount = 1;
          }
        }
        // Prime shadow-depth shader variants (customDepthMaterial, alpha-tested or DoubleSide+map meshes whose
        // castShadow may toggle on lazily when approaching a zone or foliage LOD0) during pass 4a.
        if (renderer.shadowMap && renderer.shadowMap.enabled && !obj.castShadow && obj.isMesh) {
          const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
          if (obj.customDepthMaterial || (mat && (mat.alphaTest > 0 || (mat.side === THREE.DoubleSide && mat.map)))) {
            savedCastShadow.set(obj, false);
            obj.castShadow = true;
          }
        }
      }
    });
    // Force full world-matrix sync once while hidden LOD slots are revealed for warmup
    scene.updateMatrixWorld(true);
    // Record car LODs so we can sweep LOD 0, 1, 2 on one car and restore cleanly
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      if (c && c.car) savedCarLods.push({ c, lod: c.lod, vis: c.car.group.visible });
    }
    recordChunk(tc, 'prepareVariants', progLen());
    await yieldToBrowser();
    if (cancelled()) return { cancelled: true, totalMs: Math.round(performance.now() - tStart) };

    // 3. Create tiny offscreen RT BEFORE compileAsync so all world shaders compile in parallel for
    //    the real offscreen post-processing renderTarget (avoids compiling 95-110 unused screen-RT programs).
    tinyRT = new THREE.WebGLRenderTarget(64, 64, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
      generateMipmaps: false,
    });

    emit('shaders', 0.45, 'Compiling world shaders');
    tc = performance.now();
    const pComp = progLen();
    camera.layers.set(L_WORLD);
    camera.near = 0.5;
    camera.far = savedFar;
    camera.updateProjectionMatrix();
    let compileAsyncMs = 0;
    try {
      renderer.setRenderTarget(tinyRT);
      if (hasCompileAsync) {
        await renderer.compileAsync(scene, camera);
        compileAsyncMs = performance.now() - tc;
        recordStep('compileAsync', tc, pComp);
      } else {
        renderer.compile(scene, camera);
        compileAsyncMs = recordChunk(tc, 'compileSync', pComp);
      }
    } finally {
      renderer.setRenderTarget(savedRT);
    }
    passesRun++;
    await yieldToBrowser();
    if (cancelled()) return { cancelled: true, totalMs: Math.round(performance.now() - tStart) };

    const renderOffscreenPass = (label, prog, fn) => {
      emit('warmup', prog, label);
      const t0 = performance.now();
      const p0 = progLen();
      try {
        renderer.setRenderTarget(tinyRT);
        renderer.clear(true, true, false);
        fn();
        passesRun++;
      } catch (e) {
        console.warn('[perf warmup] pass failed:', label, e);
      } finally {
        renderer.setRenderTarget(savedRT);
      }
      recordChunk(t0, label, p0);
    };

    // 4a. World pass (dry / current weather) — also forces sun shadow map update so every depth shader variant compiles
    renderOffscreenPass('Warming world pass', 0.58, () => {
      camera.layers.set(L_WORLD);
      camera.near = 0.5;
      camera.far = savedFar;
      camera.updateProjectionMatrix();
      // Prime Three.js r160's shared WebGLShadowMap _depthMaterial for textured/untextured non-instanced & instanced casters.
      // Three.js mutates _depthMaterial.map without bumping material.version, so toggling instancing before each variant
      // forces needsProgramChange = true behind the loading screen instead of linking mid-lap on first InstancedMesh->Mesh transition.
      let depthPrimeGroup = null;
      let depthPrimeDisposables = null;
      if (renderer.shadowMap && renderer.shadowMap.enabled) {
        renderer.shadowMap.autoUpdate = true;
        renderer.shadowMap.needsUpdate = true;
        depthPrimeGroup = new THREE.Group();
        depthPrimeGroup.name = '__warmup-depth-prime';
        depthPrimeDisposables = [];
        const triGeo = new THREE.BufferGeometry();
        triGeo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0.01, 0, 0, 0, 0.01, 0], 3));
        triGeo.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
        triGeo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1], 2));
        const triColGeo = triGeo.clone();
        triColGeo.setAttribute('color', new THREE.Float32BufferAttribute([1, 1, 1, 1, 1, 1, 1, 1, 1], 3));
        const dummyTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
        dummyTex.needsUpdate = true;
        const matPlain = new THREE.MeshStandardMaterial();
        const matPlainDbl = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide });
        const matMap = new THREE.MeshStandardMaterial({ map: dummyTex });
        const matMapDbl = new THREE.MeshStandardMaterial({ map: dummyTex, side: THREE.DoubleSide });
        const matMapVC = new THREE.MeshStandardMaterial({ map: dummyTex, vertexColors: true });
        depthPrimeDisposables.push(triGeo, triColGeo, dummyTex, matPlain, matPlainDbl, matMap, matMapDbl, matMapVC);
        const ident = new THREE.Matrix4();
        const addInst = (mat) => {
          const im = new THREE.InstancedMesh(triGeo, mat, 1);
          im.setMatrixAt(0, ident);
          im.castShadow = true; im.frustumCulled = false;
          depthPrimeGroup.add(im);
        };
        const addMesh = (geo, mat) => {
          const m = new THREE.Mesh(geo, mat);
          m.castShadow = true; m.frustumCulled = false;
          depthPrimeGroup.add(m);
        };
        // Anchor with a non-instanced Mesh first so addInst(matPlain) always flips instancing false->true
        // even when the last shadow caster preceding depthPrimeGroup in scene.children was an InstancedMesh.
        addMesh(triGeo, matPlain);
        addInst(matPlain);     addMesh(triGeo, matMap);
        addInst(matMap);       addMesh(triGeo, matPlainDbl);
        addInst(matPlainDbl);  addMesh(triGeo, matMapDbl);
        addInst(matMapDbl);    addMesh(triColGeo, matMapVC);
        addInst(matMapVC);     addMesh(triGeo, matPlain);
        scene.add(depthPrimeGroup);
        depthPrimeGroup.updateMatrixWorld(true);
      }
      try {
        renderer.render(scene, camera);
      } finally {
        if (depthPrimeGroup) {
          scene.remove(depthPrimeGroup);
          for (let i = 0; i < depthPrimeDisposables.length; i++) depthPrimeDisposables[i].dispose();
        }
        for (const [obj, cs] of savedCastShadow) obj.castShadow = cs;
        savedCastShadow.clear();
        if (renderer.shadowMap) renderer.shadowMap.autoUpdate = savedShadowAuto;
      }
    });
    await yieldToBrowser();
    if (cancelled()) return { cancelled: true, totalMs: Math.round(performance.now() - tStart) };

    // 4b. Wet & rain variant (so first rain shower does not stall on wet road, rain, spray, cover or lens shaders)
    renderOffscreenPass('Warming wet & rain shaders', 0.66, () => {
      if (road && road.update) {
        try { road.update(0, { camera, wet: 0.9, rain: 0.9, line: 0.5, time: 0.1 }); } catch (_) {}
      }
      if (weather && weather.update) {
        try {
          // Large dt drives weather smoothing to full rain/wetness in one step so streaks, spray & visor drops activate
          weather.update(2.0, { weather: { rain: 0.85, wetness: 0.85, line: 0.5 } }, {
            speed: 4, paused: false, camera, shot: { onboard: true, type: 'cockpit', t: 1 }, focus: player,
          });
        } catch (_) {}
      }
      camera.layers.set(L_WORLD);
      camera.near = 0.5;
      camera.far = savedFar;
      camera.updateProjectionMatrix();
      renderer.render(scene, camera);
    });
    await yieldToBrowser();
    if (cancelled()) return { cancelled: true, totalMs: Math.round(performance.now() - tStart) };

    // 4b2. Rain cover depth pass + wet-road planar reflection + lens droplets while rain/wet state is active
    if (weather && typeof weather.renderCover === 'function') {
      emit('warmup', 0.70, 'Warming rain cover pass');
      tc = performance.now();
      const p0 = progLen();
      try { weather.renderCover(renderer, scene, camera); passesRun++; } catch (_) {}
      recordChunk(tc, 'rainCover', p0);
      await yieldToBrowser();
      if (cancelled()) return { cancelled: true, totalMs: Math.round(performance.now() - tStart) };
    }
    if (roadMirrorEnabled && road && typeof road.renderMirror === 'function') {
      emit('warmup', 0.72, 'Warming wet road mirror');
      tc = performance.now();
      const p0 = progLen();
      try { road.renderMirror(renderer, scene, camera); passesRun++; } catch (_) {}
      recordChunk(tc, 'roadMirror', p0);
      await yieldToBrowser();
      if (cancelled()) return { cancelled: true, totalMs: Math.round(performance.now() - tStart) };
    }
    if (weather && typeof weather.renderLens === 'function') {
      renderOffscreenPass('Warming rain lens droplets', 0.74, () => {
        try { weather.renderLens(renderer); } catch (_) {}
      });
      await yieldToBrowser();
      if (cancelled()) return { cancelled: true, totalMs: Math.round(performance.now() - tStart) };
    }

    // 4c. Cockpit mirrors BEFORE near-pass so MirrorGlass_L/R live materials bind before L_NEAR & post MSAA compile
    if (cockpitMirrorsEnabled && cockpit && typeof cockpit.renderMirrors === 'function') {
      emit('warmup', 0.76, 'Warming cockpit mirrors');
      tc = performance.now();
      const p0 = progLen();
      try {
        if (typeof cockpit.setView === 'function') {
          touchedCockpitView = true;
          cockpit.setView('cockpit');
        }
        // Call twice so both left and right mirror targets compile even when alternating 1-per-frame
        cockpit.renderMirrors(renderer, scene, camera);
        cockpit.renderMirrors(renderer, scene, camera);
        passesRun += 2;
      } catch (_) {}
      recordChunk(tc, 'cockpitMirrors', p0);
      await yieldToBrowser();
      if (cancelled()) return { cancelled: true, totalMs: Math.round(performance.now() - tStart) };
    }

    // 4d. Onboard near-pass (representative cars + cockpit + steering wheel + skinned driver LOD0 + bound mirrors, fog=null, near=0.03)
    //     Uses compileAsync into tinyRT so all L_NEAR shaders compile in parallel rather than stalling 1-1.7s synchronously.
    const enableCockpitNearState = () => {
      if (cockpit && typeof cockpit.setView === 'function') {
        touchedCockpitView = true;
        try { cockpit.setView('cockpit'); } catch (_) {}
        if (cockpit.driver && typeof cockpit.driver.setLOD === 'function') {
          try { cockpit.driver.setLOD(0); } catch (_) {}
        }
      }
      // Put at most 2 representative cars (focus/player + 1 rival team so both probe-envMap and sky-envMap variants compile)
      // instead of duplicating L_NEAR across all 24 cars.
      const nearCars = [];
      const firstRep = (player && player.car && player.car.group) ? player : (cars.find(c => c && c.car && c.car.group) || null);
      if (firstRep) nearCars.push(firstRep);
      const secondRep = cars.find(c => c && c !== firstRep && c.car && c.car.group && (!firstRep || c.teamId !== firstRep.teamId));
      if (secondRep) nearCars.push(secondRep);
      const nearRoots = [];
      for (let i = 0; i < nearCars.length; i++) {
        const g = nearCars[i].car.group;
        nearRoots.push(g);
        g.traverse((o) => {
          if (o.name !== 'contact-shadow' && !o.userData.worldOnly) {
            if (!savedLayers.has(o)) savedLayers.set(o, o.layers.mask);
            o.layers.enable(L_NEAR);
          }
        });
      }
      if (cockpit && cockpit.group) {
        nearRoots.push(cockpit.group);
        cockpit.group.traverse((o) => {
          if (!savedLayers.has(o)) savedLayers.set(o, o.layers.mask);
          o.layers.set(L_NEAR);
        });
      }
      return nearRoots;
    };

    emit('warmup', 0.79, 'Warming onboard near pass');
    tc = performance.now();
    const pNear = progLen();
    try {
      const nearRoots = enableCockpitNearState();
      scene.fog = null;
      if (renderer.shadowMap) renderer.shadowMap.autoUpdate = false;
      camera.layers.set(L_NEAR);
      camera.near = 0.03;
      camera.far = 60;
      camera.updateProjectionMatrix();
      renderer.setRenderTarget(tinyRT);
      renderer.clear(true, true, false);
      // Compile ONLY the 2 representative near cars + cockpit in parallel via Three r160's
      // compileAsync(root, camera, scene) so L_NEAR shaders use KHR_parallel_shader_compile
      // without recompiling the ~95 world materials or stalling the loading screen 600-750 ms.
      if (hasCompileAsync && nearRoots.length > 0) {
        const safeNearRoots = nearRoots.filter((r) => {
          let hasLight = false;
          r.traverse((o) => { if (o.isLight && o.layers.test(camera.layers)) hasLight = true; });
          return !hasLight;
        });
        if (safeNearRoots.length > 0) {
          await Promise.all(safeNearRoots.map((r) => renderer.compileAsync(r, camera, scene).catch(() => {})));
        }
      }
      renderer.render(scene, camera);
      passesRun++;
    } catch (e) {
      console.warn('[perf warmup] pass failed: Warming onboard near pass', e);
    } finally {
      scene.fog = savedFog;
      if (renderer.shadowMap) renderer.shadowMap.autoUpdate = savedShadowAuto;
      renderer.setRenderTarget(savedRT);
    }
    recordChunk(tc, 'Warming onboard near pass', pNear);
    await yieldToBrowser();
    if (cancelled()) return { cancelled: true, totalMs: Math.round(performance.now() - tStart) };

    // 4e. Car LOD variants (LOD 1, 2, 3) so mid-race LOD switches never compile new shaders
    const sampleCar = cars.find(c => c && !c.isPlayer && c.car && typeof c.car.setLOD === 'function') || (cars[0] || null);
    if (sampleCar && sampleCar.car && typeof sampleCar.car.setLOD === 'function') {
      for (const lod of [1, 2, 3]) {
        renderOffscreenPass(`Warming car LOD${lod}`, 0.81 + lod * 0.02, () => {
          sampleCar.car.group.visible = true;
          sampleCar.car.setLOD(lod);
          camera.layers.set(L_WORLD);
          camera.near = 0.5;
          camera.far = savedFar;
          camera.updateProjectionMatrix();
          renderer.render(scene, camera);
        });
        await yieldToBrowser();
        if (cancelled()) return { cancelled: true, totalMs: Math.round(performance.now() - tStart) };
      }
    }

    // 4f. Reflection probe once so its render targets & programs are warm
    if (carProbe && typeof carProbe.update === 'function' && player && player.car) {
      emit('warmup', 0.90, 'Warming reflection probe');
      tc = performance.now();
      const p0 = progLen();
      try { carProbe.update(camera, player.car.group, { forceAll: true }); passesRun++; } catch (_) {}
      recordChunk(tc, 'carProbe', p0);
      await yieldToBrowser();
    }

    // 4g. Post-processing pipeline (speed-blur + wet + lens-rain drops + full-res scene depth snapshot on live post RT)
    if (post && typeof post.render === 'function') {
      emit('warmup', 0.93, 'Warming post-processing');
      tc = performance.now();
      const p0 = progLen();
      try {
        // Re-apply visibility & 0-count instance priming in case weather.update (4b) hid spray/lightning/fx meshes
        for (const [obj] of savedVis) obj.visible = true;
        for (const [obj] of savedInstCount) obj.count = 1;
        for (const [geo] of savedGeoInstCount) geo.instanceCount = 1;
        camera.layers.set(L_WORLD);
        camera.near = 0.5;
        camera.far = savedFar;
        camera.updateProjectionMatrix();
        if (typeof post.precompile === 'function') post.precompile();
        if (post.set) post.set({ drops: 0.4 });
        if (post.setSpeed) post.setSpeed(85);
        if (post.setWet) post.setWet(0.6);
        post.render(scene, camera);
        if (post.set) post.set({ drops: 0 });
        if (post.setSpeed) post.setSpeed(0);
        if (post.setWet) post.setWet(savedRoad ? savedRoad.wet : 0);
        passesRun++;
      } catch (e) {
        console.warn('[perf warmup] post pass failed', e);
      }
      recordChunk(tc, 'postRender', p0);
      await yieldToBrowser();
      if (cancelled()) return { cancelled: true, totalMs: Math.round(performance.now() - tStart) };
    }

    // Restore exact scene/camera/weather/LOD state before running real cockpit view pre-warm
    restoreSceneState();

    // 4h. Real cockpit view pre-warm (real cockpit camera + L_NEAR + live mirrors + hero tub/wheel/controls/driver)
    // Eliminates the first chase -> cockpit switch hitch by compiling every onboard shader against the real post RT.
    if (typeof warmCockpit === 'function') {
      emit('warmup', 0.97, 'Warming cockpit view');
      tc = performance.now();
      const p0 = progLen();
      try {
        warmCockpit();
        passesRun += 2;
      } catch (e) {
        console.warn('[perf warmup] cockpit pre-warm failed', e);
      }
      recordChunk(tc, 'warmCockpit', p0);
      await yieldToBrowser();
      if (cancelled()) return { cancelled: true, totalMs: Math.round(performance.now() - tStart) };
    }

    emit('done', 1.0, 'Ready');
    const progCount = renderer.info && renderer.info.programs ? renderer.info.programs.length : 0;
    return {
      ok: true,
      totalMs: Math.round((performance.now() - tStart) * 10) / 10,
      maxChunkMs: Math.round(maxChunkMs * 10) / 10,
      compileAsyncMs: Math.round(compileAsyncMs * 10) / 10,
      texturesUploaded: textures.length,
      materialsSeen: materials.length,
      programsCompiled: progCount,
      passesRun,
      parallelCompile,
      usedCompileAsync: hasCompileAsync,
      steps,
    };
  } finally {
    restoreSceneState();
  }

  function restoreSceneState() {
    if (restored) return;
    restored = true;
    // Always restore exact scene/camera/weather/LOD/cockpit state
    for (const [obj, cnt] of savedInstCount) obj.count = cnt;
    for (const [geo, cnt] of savedGeoInstCount) geo.instanceCount = cnt;
    for (const [obj, vis] of savedVis) obj.visible = vis;
    for (const [obj, fc] of savedFrustum) obj.frustumCulled = fc;
    for (const [obj, cs] of savedCastShadow) obj.castShadow = cs;
    for (const [obj, mask] of savedLayers) obj.layers.mask = mask;
    if (touchedCockpitView && cockpit) {
      try {
        if (cockpit.driver && typeof cockpit.driver.setLOD === 'function') cockpit.driver.setLOD(null);
        if (typeof cockpit.setView === 'function') cockpit.setView('chase');
      } catch (_) {}
    }
    for (const item of savedCarLods) {
      try {
        item.c.car.group.visible = item.vis;
        if (item.lod >= 0 && typeof item.c.car.setLOD === 'function') item.c.car.setLOD(item.lod);
      } catch (_) {}
    }
    if (road && road.update && savedRoad) {
      try { road.update(0, { camera, wet: savedRoad.wet || 0, rain: savedRoad.rain || 0, line: savedRoad.line || 0, time: 0 }); } catch (_) {}
    }
    if (weather && weather.update && savedWeather) {
      try {
        weather.update(20, { weather: { rain: savedWeather.rain || 0, wetness: savedWeather.wet || 0, line: savedWeather.line || 0 } }, {
          speed: 4, paused: true, camera, shot: { onboard: false, type: 'chase', t: 1 }, focus: player,
        });
        if (weather.state) {
          weather.state.rain = savedWeather.rain || 0;
          weather.state.wet = savedWeather.wet || 0;
          weather.state.line = savedWeather.line || 0;
          weather.state.overcast = savedWeather.overcast || 0;
          weather.state.init = !!savedWeather.init;
        }
      } catch (_) {}
    }
    camera.layers.mask = savedLayerMask;
    camera.near = savedNear;
    camera.far = savedFar;
    camera.updateProjectionMatrix();
    scene.fog = savedFog;
    renderer.autoClear = savedAutoClear;
    if (renderer.shadowMap) renderer.shadowMap.autoUpdate = savedShadowAuto;
    renderer.setRenderTarget(savedRT);
    if (tinyRT) {
      try { tinyRT.dispose(); } catch (_) {}
      tinyRT = null;
    }
  }
}

export default { warmupSession, runChunked, yieldToBrowser };
