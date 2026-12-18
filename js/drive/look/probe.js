// Dynamic reflection probe for the player car (Three.js r160, WebGL2).
// Captures a pruned HDR cubemap centered on the car (excluding flat road paint, kerbs, rival cars
// and transient FX), smooths the lower hemisphere to plain asphalt/grass bounce, and refreshes by
// travel distance (~175 m) or sky change using a double-buffered, time-sliced pipeline:
//   - 6 frames at 1 cube face/frame (< 1 ms/frame)
//   - 1 frame sky/lower-hemisphere cubemap blend
//   - 1 frame PMREM pre-filter into an off-screen target
//   - 0.6 s continuous 60 Hz 2D CubeUV cross-fade into the stable output target (zero pop, zero alloc)
//   - 0 ms on idle frames between refreshes.
import * as THREE from 'three';

const TIER_PRESETS = {
  high: { size: 96, far: 185, enabled: true, blend: 0.88, refreshDist: 175, fadeDuration: 0.60 },
  med:  { size: 64, far: 170, enabled: true, blend: 0.82, refreshDist: 185, fadeDuration: 0.60 },
  low:  { size: 64, far: 150, enabled: true, blend: 0.74, refreshDist: 200, fadeDuration: 0.60 },
};

const BLEND_VERT = /* glsl */ `
varying vec3 vWorldDir;
void main() {
  vWorldDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}
`;

const BLEND_FRAG = /* glsl */ `
precision highp float;
uniform samplerCube uProbeCube;
uniform float uBlend;
uniform float uSkyKeep;
uniform float uHasSkyBg;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uSunGlow;
varying vec3 vWorldDir;

void main() {
  vec3 dir = normalize( vWorldDir );

  // Sample live captured world cubemap (linear HDR; WebGLCubeRenderTarget uses +X world convention)
  vec3 probeCol = textureCube( uProbeCube, dir ).rgb;
  // Guard against any NaN/Inf pixel from custom shaders corrupting PMREM filtering
  probeCol = clamp( probeCol, vec3( 0.0 ), vec3( 64.0 ) );

  // Neutralize & smooth the lower hemisphere into an even asphalt/grass bounce tone so no bright
  // near-field road patches or track markings project onto downward-facing surfaces.
  float lowerMask = smoothstep( -0.02, -0.30, dir.y );
  if ( lowerMask > 0.001 ) {
    vec3 g0 = textureCube( uProbeCube, vec3(  0.0,  -1.0,  0.0  ) ).rgb;
    vec3 g1 = textureCube( uProbeCube, normalize( vec3(  0.48, -0.88,  0.0  ) ) ).rgb;
    vec3 g2 = textureCube( uProbeCube, normalize( vec3( -0.48, -0.88,  0.0  ) ) ).rgb;
    vec3 g3 = textureCube( uProbeCube, normalize( vec3(  0.0,  -0.88,  0.48 ) ) ).rgb;
    vec3 g4 = textureCube( uProbeCube, normalize( vec3(  0.0,  -0.88, -0.48 ) ) ).rgb;
    vec3 groundAvg = clamp( ( g0 + g1 + g2 + g3 + g4 ) * 0.2, vec3( 0.0 ), vec3( 4.0 ) );
    float gLum = dot( groundAvg, vec3( 0.2126, 0.7152, 0.0722 ) );
    vec3 groundCalm = mix( vec3( gLum ), groundAvg, 0.35 ) * 0.58;
    probeCol = mix( probeCol, groundCalm, lowerMask );
  }

  // Preserve crisp upper-hemisphere sky/sun radiance from blendScene.background (sky.envMap)
  // while keeping local horizon landmarks (trees, pit buildings, grandstands, hills) vivid.
  float upperMask = smoothstep( 0.22, 0.74, dir.y );
  float localWeight = uHasSkyBg > 0.5
    ? clamp( uBlend * ( 1.0 - upperMask * uSkyKeep ), 0.0, 1.0 )
    : 1.0;

  // Keep a crisp pinpoint solar specular core from sky.sun so clearcoat sun glint never drops out
  // on 64-96px cubes even under a procedural shader sky with no .hdr texture.
  if ( uSunGlow > 0.001 ) {
    float sDot = dot( dir, uSunDir );
    float sunDisc = smoothstep( 0.9955, 0.9993, sDot );
    float sunHalo = pow( max( 0.0, sDot ), 180.0 ) * 0.22;
    vec3 sunBoost = uSunColor * ( sunDisc * uSunGlow + sunHalo * uSunGlow * 0.35 );
    probeCol = max( probeCol, sunBoost );
  }

  gl_FragColor = vec4( clamp( probeCol, 0.0, 64.0 ), localWeight );
}
`;

const FADE_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4( position.xy, 0.0, 1.0 );
}
`;

const FADE_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tPrev;
uniform sampler2D tNext;
uniform float uMix;
varying vec2 vUv;
void main() {
  vec4 a = texture2D( tPrev, vUv );
  vec4 b = texture2D( tNext, vUv );
  gl_FragColor = mix( a, b, uMix );
}
`;

function resolveTier(quality) {
  const q = String(quality || 'high').toLowerCase();
  if (q === 'low') return 'low';
  if (q === 'med' || q === 'medium') return 'med';
  return 'high';
}

/**
 * Creates a distance-refreshed, time-sliced, cross-faded dynamic reflection probe for the player car.
 */
export function createCarProbe({
  renderer,
  scene,
  quality = 'high',
  size,
  near = 0.55,
  far,
  sky = null,
  skyEnvMap = null,
  skyEquirect = null,
  heightOffset = 0.92,
  refreshDist,
  fadeDuration,
  beforeCapture = null,
  afterCapture = null,
} = {}) {
  if (!renderer || !scene) {
    throw new Error('createCarProbe requires { renderer, scene }');
  }

  let currentTier = resolveTier(quality);
  const preset0 = TIER_PRESETS[currentTier];
  // Allocate cubemap and PMREM targets ONCE at startup (zero runtime GPU allocations).
  const cubeSize = Math.max(64, Math.min(128, Math.round(size || preset0.size)));
  const cubeFar = Math.max(120, Math.min(400, Number(far || preset0.far)));

  let enabled = preset0.enabled;
  let updateInterval = 1;
  let blendAmount = preset0.blend;
  let skyKeep = 0.34;
  let targetRefreshDist = Math.max(60, Number(refreshDist || preset0.refreshDist));
  let targetFadeDur = Math.max(0.15, Number(fadeDuration || preset0.fadeDuration));
  let userSkyEnvMap = skyEnvMap;
  let userSkyEquirect = skyEquirect;

  const cubeOpts = {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    colorSpace: THREE.LinearSRGBColorSpace,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: false,
    depthBuffer: true,
    stencilBuffer: false,
  };

  const rawCubeRT = new THREE.WebGLCubeRenderTarget(cubeSize, cubeOpts);
  rawCubeRT.texture.name = 'car-probe-raw';

  const blendedCubeRT = new THREE.WebGLCubeRenderTarget(cubeSize, {
    ...cubeOpts,
    depthBuffer: false,
  });
  blendedCubeRT.texture.name = 'car-probe-blended';

  const cubeCamera = new THREE.CubeCamera(near, cubeFar, rawCubeRT);
  cubeCamera.name = 'car-probe-camera';
  cubeCamera.layers.set(0); // Capture world layer only; skip player near-pass layer 1
  for (let i = 0; i < cubeCamera.children.length; i++) {
    cubeCamera.children[i].layers.set(0);
  }

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileCubemapShader();

  // Cubemap sky-blend & lower-hemisphere smoothing pass
  const blendUniforms = {
    uProbeCube: { value: rawCubeRT.texture },
    uBlend: { value: blendAmount },
    uSkyKeep: { value: skyKeep },
    uHasSkyBg: { value: 0.0 },
    uSunDir: { value: new THREE.Vector3(0.45, 0.55, 0.70).normalize() },
    uSunColor: { value: new THREE.Color(1.0, 0.96, 0.88) },
    uSunGlow: { value: 0.0 },
  };
  const blendMat = new THREE.ShaderMaterial({
    name: 'car-probe-blend',
    uniforms: blendUniforms,
    vertexShader: BLEND_VERT,
    fragmentShader: BLEND_FRAG,
    side: THREE.BackSide,
    transparent: true,
    blending: THREE.NormalBlending,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
  const quadGeo = new THREE.BoxGeometry(5, 5, 5);
  const quadMesh = new THREE.Mesh(quadGeo, blendMat);
  quadMesh.frustumCulled = false;
  const blendScene = new THREE.Scene();
  blendScene.add(quadMesh);
  const blendCubeCam = new THREE.CubeCamera(0.1, 10, blendedCubeRT);

  // Double-buffered PMREM targets (pmremA = previous, pmremB = next) + stable output pmremOut.
  // Materials stay permanently bound to pmremOut.texture (zero material swaps, zero allocations).
  let pmremA = pmrem.fromCubemap(blendedCubeRT.texture);
  let pmremB = pmrem.fromCubemap(blendedCubeRT.texture);
  const pmremOut = pmrem.fromCubemap(blendedCubeRT.texture);
  pmremA.texture.name = 'car-probe-pmrem-a';
  pmremB.texture.name = 'car-probe-pmrem-b';
  pmremOut.texture.name = 'car-probe-pmrem';
  // PMREMGenerator enables scissorTest on allocated CubeUV targets; disable it on pmremOut so
  // the fullscreen 2D cross-fade covers the entire CubeUV atlas cleanly.
  pmremOut.scissorTest = false;
  pmremOut.viewport.set(0, 0, pmremOut.width, pmremOut.height);
  pmremOut.scissor.set(0, 0, pmremOut.width, pmremOut.height);

  // Fullscreen 2D linear cross-fade pass (HalfFloat CubeUV is linear HDR -> exact across all mips)
  const fadeUniforms = {
    tPrev: { value: pmremA.texture },
    tNext: { value: pmremB.texture },
    uMix: { value: 0.0 },
  };
  const fadeMat = new THREE.ShaderMaterial({
    name: 'car-probe-fade',
    uniforms: fadeUniforms,
    vertexShader: FADE_VERT,
    fragmentShader: FADE_FRAG,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    blending: THREE.NoBlending,
  });
  const fadeGeo = new THREE.PlaneGeometry(2, 2);
  const fadeMesh = new THREE.Mesh(fadeGeo, fadeMat);
  fadeMesh.frustumCulled = false;
  const fadeScene = new THREE.Scene();
  fadeScene.add(fadeMesh);
  const fadeCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  // Pre-compile blend and fade shaders up front so refreshes never stall on shader compilation
  renderer.compile(blendScene, blendCubeCam.children[0]);
  renderer.compile(fadeScene, fadeCam);

  // State machine & telemetry (zero per-frame allocations)
  const curPos = new THREE.Vector3();
  const capturePos = new THREE.Vector3();
  const lastCapturePos = new THREE.Vector3();
  const lastFramePos = new THREE.Vector3();
  const hiddenDynamic = [];
  const SINGLE_FACE = [0];
  const ALL_FACES = [0, 1, 2, 3, 4, 5];

  let state = 'idle'; // 'idle' | 'capturing' | 'blending' | 'filtering' | 'fading'
  let captureFace = 0;
  let fadeElapsed = 0;
  let fadeProgress = 1;
  let warmedUp = false;
  let disposed = false;

  let facesRenderedTotal = 0;
  let refreshCount = 0;
  let completedRefreshes = 0;
  let lastTriggerReason = 'none';
  let idleFrames = 0;
  let activeFrames = 0;
  let lastStepMs = 0;
  let lastFaceMs = 0;
  let lastBlendMs = 0;
  let lastFilterMs = 0;
  let lastFadeMs = 0;
  let maxFaceMs = 0;
  let maxBlendMs = 0;
  let maxFilterMs = 0;
  let maxFadeMs = 0;

  let lastAppliedCar = null;
  let lastSkyEnv = null;
  let lastSunGlow = -1;
  const lastSunDir = new THREE.Vector3(0, 1, 0);

  function resolveSkyEnvMap() {
    if (userSkyEnvMap && userSkyEnvMap.isTexture) return userSkyEnvMap;
    if (sky && sky.envMap && sky.envMap.isTexture) return sky.envMap;
    if (scene.environment && scene.environment.isTexture && scene.environment !== pmremOut.texture) {
      return scene.environment;
    }
    if (userSkyEquirect && userSkyEquirect.isTexture) return userSkyEquirect;
    return null;
  }

  function syncSkySunUniforms() {
    const s = sky && sky.sun;
    if (s && s.direction) {
      const d = s.direction;
      if (d.isVector3) blendUniforms.uSunDir.value.copy(d).normalize();
      else if (Array.isArray(d)) blendUniforms.uSunDir.value.set(d[0], d[1], d[2]).normalize();
      if (s.color) {
        if (s.color.isColor) blendUniforms.uSunColor.value.copy(s.color);
        else blendUniforms.uSunColor.value.set(s.color);
      } else {
        blendUniforms.uSunColor.value.setRGB(1.0, 0.96, 0.88);
      }
      const inten = s.intensity != null ? Number(s.intensity) : 1.0;
      const elev = blendUniforms.uSunDir.value.y;
      blendUniforms.uSunGlow.value = (inten > 0.25 && elev > 0.02) ? Math.min(24.0, inten * 4.5) : 0.0;
    } else {
      blendUniforms.uSunGlow.value = 0.0;
    }
  }

  function recordSkySync() {
    lastSkyEnv = resolveSkyEnvMap();
    lastSunGlow = blendUniforms.uSunGlow.value;
    lastSunDir.copy(blendUniforms.uSunDir.value);
  }

  function readProbePosition(carObject, fallbackCamera, out, syncMatrix) {
    if (carObject && carObject.getWorldPosition) {
      if (syncMatrix) carObject.updateMatrixWorld(false);
      carObject.getWorldPosition(out);
      out.y += heightOffset;
    } else if (fallbackCamera && fallbackCamera.getWorldPosition) {
      fallbackCamera.getWorldPosition(out);
    } else {
      out.set(0, heightOffset, 0);
    }
    return out;
  }

  function renderFaces(carObject, faceList) {
    if (disposed || !faceList.length) return 0;
    if (cubeCamera.coordinateSystem !== renderer.coordinateSystem) {
      cubeCamera.coordinateSystem = renderer.coordinateSystem;
      cubeCamera.updateCoordinateSystem();
    }

    const prevRT = renderer.getRenderTarget();
    const prevCubeFace = renderer.getActiveCubeFace();
    const prevMip = renderer.getActiveMipmapLevel();
    const prevShadowAuto = renderer.shadowMap.autoUpdate;
    const prevToneMapping = renderer.toneMapping;
    const prevXr = renderer.xr.enabled;
    const prevAutoClear = renderer.autoClear;
    const prevEnv = scene.environment;

    const prevCarVisible = carObject ? carObject.visible : true;
    if (carObject) carObject.visible = false;

    const useHook = typeof beforeCapture === 'function';
    const singleFace = faceList.length === 1 ? faceList[0] : -1;
    hiddenDynamic.length = 0;
    if (useHook) {
      beforeCapture(singleFace);
    } else {
      for (let i = 0; i < scene.children.length; i++) {
        const ch = scene.children[i];
        if (!ch || !ch.visible || ch === carObject) continue;
        const n = ch.name || '';
        if (
          (ch.userData && ch.userData.skipMirror)
          || n.startsWith('car-')
          || n === 'safety-car'
          || n === 'spray-plumes'
          || n === 'sparks'
          || n === 'contact-shadows'
        ) {
          ch.visible = false;
          hiddenDynamic.push(ch);
        }
      }
    }

    const fallbackEnv = resolveSkyEnvMap();
    if (prevEnv === pmremOut.texture && fallbackEnv) {
      scene.environment = fallbackEnv;
    }

    renderer.xr.enabled = false;
    renderer.shadowMap.autoUpdate = false;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.autoClear = true;

    let elapsed = 0;
    const t0 = performance.now();
    try {
      for (let i = 0; i < faceList.length; i++) {
        const f = faceList[i];
        const cam = cubeCamera.children[f];
        renderer.setRenderTarget(rawCubeRT, f, 0);
        renderer.render(scene, cam);
        facesRenderedTotal++;
      }
      elapsed = performance.now() - t0;
      lastFaceMs = elapsed;
      if (faceList.length === 1 && elapsed > maxFaceMs) maxFaceMs = elapsed;
    } finally {
      if (useHook) {
        if (typeof afterCapture === 'function') afterCapture();
      } else {
        for (let i = 0; i < hiddenDynamic.length; i++) hiddenDynamic[i].visible = true;
        hiddenDynamic.length = 0;
      }
      if (carObject) carObject.visible = prevCarVisible;
      scene.environment = prevEnv;
      renderer.shadowMap.autoUpdate = prevShadowAuto;
      renderer.toneMapping = prevToneMapping;
      renderer.xr.enabled = prevXr;
      renderer.autoClear = prevAutoClear;
      renderer.setRenderTarget(prevRT, prevCubeFace, prevMip);
    }
    return elapsed;
  }

  function runBlend() {
    if (disposed) return 0;
    const prevRT = renderer.getRenderTarget();
    const prevCubeFace = renderer.getActiveCubeFace();
    const prevMip = renderer.getActiveMipmapLevel();
    const prevToneMapping = renderer.toneMapping;
    const prevAutoClear = renderer.autoClear;
    const prevXr = renderer.xr.enabled;

    renderer.xr.enabled = false;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.autoClear = true;

    const skyEnv = resolveSkyEnvMap();
    blendScene.background = skyEnv || null;
    blendUniforms.uHasSkyBg.value = skyEnv ? 1.0 : 0.0;
    blendUniforms.uBlend.value = enabled ? blendAmount : 0.0;
    blendUniforms.uSkyKeep.value = skyKeep;
    syncSkySunUniforms();

    const t0 = performance.now();
    blendCubeCam.update(renderer, blendScene);
    const elapsed = performance.now() - t0;
    lastBlendMs = elapsed;
    if (elapsed > maxBlendMs) maxBlendMs = elapsed;

    renderer.toneMapping = prevToneMapping;
    renderer.autoClear = prevAutoClear;
    renderer.xr.enabled = prevXr;
    renderer.setRenderTarget(prevRT, prevCubeFace, prevMip);
    return elapsed;
  }

  function runFilter(destTarget) {
    if (disposed) return 0;
    const prevRT = renderer.getRenderTarget();
    const prevCubeFace = renderer.getActiveCubeFace();
    const prevMip = renderer.getActiveMipmapLevel();
    const prevToneMapping = renderer.toneMapping;
    const prevAutoClear = renderer.autoClear;
    const prevXr = renderer.xr.enabled;

    renderer.xr.enabled = false;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.autoClear = true;

    const t0 = performance.now();
    // Reuse pre-allocated PMREM target in place — zero per-frame GPU allocations.
    pmrem.fromCubemap(blendedCubeRT.texture, destTarget);
    const elapsed = performance.now() - t0;
    lastFilterMs = elapsed;
    if (elapsed > maxFilterMs) maxFilterMs = elapsed;

    renderer.toneMapping = prevToneMapping;
    renderer.autoClear = prevAutoClear;
    renderer.xr.enabled = prevXr;
    renderer.setRenderTarget(prevRT, prevCubeFace, prevMip);
    return elapsed;
  }

  function runCrossFade(srcA, srcB, mixWeight) {
    if (disposed) return 0;
    const prevRT = renderer.getRenderTarget();
    const prevCubeFace = renderer.getActiveCubeFace();
    const prevMip = renderer.getActiveMipmapLevel();
    const prevToneMapping = renderer.toneMapping;
    const prevAutoClear = renderer.autoClear;
    const prevXr = renderer.xr.enabled;

    fadeUniforms.tPrev.value = srcA.texture;
    fadeUniforms.tNext.value = srcB.texture;
    fadeUniforms.uMix.value = mixWeight;

    renderer.xr.enabled = false;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.autoClear = false;

    const t0 = performance.now();
    renderer.setRenderTarget(pmremOut, 0, 0);
    renderer.render(fadeScene, fadeCam);
    const elapsed = performance.now() - t0;
    lastFadeMs = elapsed;
    if (elapsed > maxFadeMs) maxFadeMs = elapsed;

    renderer.toneMapping = prevToneMapping;
    renderer.autoClear = prevAutoClear;
    renderer.xr.enabled = prevXr;
    renderer.setRenderTarget(prevRT, prevCubeFace, prevMip);
    return elapsed;
  }

  /**
   * Captures all 6 pruned faces immediately, blends/filters into pmremA, copies to pmremOut,
   * and resets the refresh anchor. Used on initial startup/warmup and full track teleports/resets.
   */
  function warmup(camera, carObject) {
    if (disposed) return;
    readProbePosition(carObject, camera, curPos, true);
    capturePos.copy(curPos);
    lastCapturePos.copy(curPos);
    lastFramePos.copy(curPos);
    cubeCamera.position.copy(capturePos);
    cubeCamera.updateMatrixWorld(true);

    renderFaces(carObject, ALL_FACES);
    runBlend();
    runFilter(pmremA);
    runCrossFade(pmremA, pmremA, 0.0);
    recordSkySync();

    state = 'idle';
    captureFace = 0;
    fadeElapsed = 0;
    fadeProgress = 1;
    warmedUp = true;
    maxFaceMs = 0;
    maxBlendMs = 0;
    maxFilterMs = 0;
    maxFadeMs = 0;

    if (carObject) {
      applyTo(carObject);
      lastAppliedCar = carObject;
    }
  }

  /**
   * Per-frame probe driver:
   *  - Idle frames (between ~175 m refreshes): 0 WebGL work (~0.00 ms)
   *  - Distance >= refreshDist (or sky change): 6 frames @ 1 face/frame -> 1 blend frame ->
   *    1 PMREM filter frame into pmremB -> 0.6 s 60 Hz linear cross-fade pmremA -> pmremB -> pmremOut.
   *  - Instant track teleport/reset (> 350 m single-frame jump) or opts.forceAll: immediate full bake.
   */
  function update(camera, carObject, opts = {}) {
    if (disposed || !enabled) return false;

    if (!warmedUp || opts.forceAll) {
      warmup(camera, carObject);
      return true;
    }

    if (carObject && carObject !== lastAppliedCar) {
      applyTo(carObject);
      lastAppliedCar = carObject;
    }

    readProbePosition(carObject, camera, curPos, !!opts.syncMatrix);
    const stepDistSq = curPos.distanceToSquared(lastFramePos);
    lastFramePos.copy(curPos);

    // Single-frame teleport / track reset (> 350 m jump): snap immediately instead of cross-fading stale corner
    if (stepDistSq > 350 * 350) {
      warmup(camera, carObject);
      return true;
    }

    if (state === 'idle') {
      const anchorDistSq = curPos.distanceToSquared(lastCapturePos);
      const curSkyEnv = resolveSkyEnvMap();
      syncSkySunUniforms();
      const skyChanged = curSkyEnv !== lastSkyEnv
        || Math.abs(blendUniforms.uSunGlow.value - lastSunGlow) > 0.15
        || blendUniforms.uSunDir.value.dot(lastSunDir) < 0.9995;

      const distTriggered = anchorDistSq >= targetRefreshDist * targetRefreshDist;
      if (distTriggered || skyChanged || opts.triggerRefresh) {
        capturePos.copy(curPos);
        cubeCamera.position.copy(capturePos);
        cubeCamera.updateMatrixWorld(true);
        captureFace = 0;
        state = 'capturing';
        refreshCount++;
        lastTriggerReason = opts.triggerRefresh ? 'manual' : (skyChanged ? 'sky' : 'distance');
      } else {
        idleFrames++;
        lastStepMs = 0;
        return false;
      }
    }

    activeFrames++;
    if (state === 'capturing') {
      SINGLE_FACE[0] = captureFace;
      lastStepMs = renderFaces(carObject, SINGLE_FACE);
      captureFace++;
      if (captureFace >= 6) {
        state = 'blending';
      }
      return true;
    }

    if (state === 'blending') {
      lastStepMs = runBlend();
      state = 'filtering';
      return true;
    }

    if (state === 'filtering') {
      lastStepMs = runFilter(pmremB);
      fadeElapsed = 0;
      fadeProgress = 0;
      state = 'fading';
      return true;
    }

    if (state === 'fading') {
      const dt = (opts.dt && opts.dt > 0) ? Math.min(0.05, opts.dt) : (1 / 60);
      fadeElapsed += dt;
      const u = Math.min(1, fadeElapsed / targetFadeDur);
      const mixW = u * u * (3 - 2 * u);
      fadeProgress = mixW;
      lastStepMs = runCrossFade(pmremA, pmremB, mixW);
      if (u >= 1) {
        const tmp = pmremA;
        pmremA = pmremB;
        pmremB = tmp;
        lastCapturePos.copy(capturePos);
        recordSkySync();
        state = 'idle';
        completedRefreshes++;
      }
      return true;
    }

    return false;
  }

  /**
   * Assigns this probe's stable filtered envMap onto every non-mirror material inside carObject.
   */
  function applyTo(carObject) {
    if (!carObject) return;
    const tex = enabled ? pmremOut.texture : (resolveSkyEnvMap() || pmremOut.texture);
    carObject.traverse((o) => {
      if (!o.isMesh || !o.material) return;
      if (o.name === 'MirrorGlass_L' || o.name === 'MirrorGlass_R') return;
      const list = Array.isArray(o.material) ? o.material : [o.material];
      for (let i = 0; i < list.length; i++) {
        const m = list[i];
        if (m && 'envMap' in m) m.envMap = tex;
      }
    });
  }

  function setQuality(q) {
    const t = resolveTier(q);
    currentTier = t;
    const p = TIER_PRESETS[t];
    blendAmount = p.blend;
    targetRefreshDist = p.refreshDist;
    targetFadeDur = p.fadeDuration;
    return currentTier;
  }

  function setEnabled(on) {
    enabled = !!on;
    if (!enabled && warmedUp) {
      runBlend();
      runFilter(pmremA);
      runCrossFade(pmremA, pmremA, 0.0);
      state = 'idle';
    }
    return enabled;
  }

  function setUpdateInterval(n) {
    updateInterval = Math.max(1, Math.min(30, Math.round(Number(n) || 1)));
    return updateInterval;
  }

  function setBlend(v) {
    blendAmount = Math.max(0, Math.min(1, Number(v) || 0));
    if (warmedUp && state === 'idle') {
      runBlend();
      runFilter(pmremA);
      runCrossFade(pmremA, pmremA, 0.0);
    }
    return blendAmount;
  }

  function setSkyEnvMap(tex, equirectTex = null) {
    userSkyEnvMap = tex || null;
    if (equirectTex !== null) userSkyEquirect = equirectTex;
    if (warmedUp && state === 'idle') {
      runBlend();
      runFilter(pmremA);
      runCrossFade(pmremA, pmremA, 0.0);
      recordSkySync();
    }
  }

  function info() {
    return {
      enabled,
      quality: currentTier,
      size: cubeSize,
      far: cubeFar,
      updateInterval,
      blend: blendAmount,
      refreshDist: targetRefreshDist,
      fadeDuration: targetFadeDur,
      warmedUp,
      state,
      captureFace,
      fadeProgress: +fadeProgress.toFixed(3),
      distSinceCapture: +curPos.distanceTo(lastCapturePos).toFixed(1),
      refreshCount,
      completedRefreshes,
      lastTriggerReason,
      facesRendered: facesRenderedTotal,
      idleFrames,
      activeFrames,
      lastStepMs: +lastStepMs.toFixed(3),
      lastFaceMs: +lastFaceMs.toFixed(3),
      lastBlendMs: +lastBlendMs.toFixed(3),
      lastFilterMs: +lastFilterMs.toFixed(3),
      lastFadeMs: +lastFadeMs.toFixed(3),
      maxFaceMs: +maxFaceMs.toFixed(3),
      maxBlendMs: +maxBlendMs.toFixed(3),
      maxFilterMs: +maxFilterMs.toFixed(3),
      maxFadeMs: +maxFadeMs.toFixed(3),
    };
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    rawCubeRT.dispose();
    blendedCubeRT.dispose();
    if (pmremA) pmremA.dispose();
    if (pmremB) pmremB.dispose();
    if (pmremOut) pmremOut.dispose();
    pmrem.dispose();
    blendMat.dispose();
    quadGeo.dispose();
    fadeMat.dispose();
    fadeGeo.dispose();
  }

  return {
    get envMap() {
      return enabled ? pmremOut.texture : (resolveSkyEnvMap() || pmremOut.texture);
    },
    get rawCubeTexture() {
      return rawCubeRT.texture;
    },
    update,
    warmup,
    applyTo,
    setQuality,
    setEnabled,
    setUpdateInterval,
    setBlend,
    setSkyEnvMap,
    info,
    dispose,
  };
}
