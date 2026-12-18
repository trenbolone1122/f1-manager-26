// Dual-buffered volumetric cumulus cloud map renderer.
// Raymarches into an octahedral upper-hemisphere RGBA16F render target using an 8x8 tile grid.
// - Full-pass rush-fill on startup, preset switches, or large blend jumps (zero visual pop).
// - Progressive 1-tile/frame drift refill during steady cruising, followed by a C1 smoothstep
//   cross-fade with matched centroid reprojection so clouds drift seamlessly without jumps.
import * as THREE from 'three';
import { FULLSCREEN_VERT, CLOUD_MARCH_FRAG } from './shaders.js';

const GRID = 8;
const TOTAL_TILES = GRID * GRID;
const FADE_FRAMES_STEADY = 54;
const FADE_FRAMES_RAPID = 24;
const WIND_SPEED_SCALE = 0.70;

const QUALITY_SIZES = Object.freeze({
  low: 512,
  med: 896,
  medium: 896,
  high: 1280,
});

const QUALITY_MARCH = Object.freeze({
  low: 0.0,
  med: 0.5,
  medium: 0.5,
  high: 1.0,
});

function makeCloudTarget(size) {
  return new THREE.WebGLRenderTarget(size, size, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
    depthBuffer: false,
    stencilBuffer: false,
    generateMipmaps: false,
  });
}

function saveRendererState(renderer) {
  return {
    target: renderer.getRenderTarget(),
    xr: renderer.xr.enabled,
    autoClear: renderer.autoClear,
    shadow: renderer.shadowMap.enabled,
    toneMapping: renderer.toneMapping,
    scissorTest: renderer.getScissorTest(),
  };
}

function restoreRendererState(renderer, st) {
  renderer.setRenderTarget(st.target);
  if (st.target === null) {
    renderer.setScissorTest(st.scissorTest);
  }
  renderer.xr.enabled = st.xr;
  renderer.autoClear = st.autoClear;
  renderer.shadowMap.enabled = st.shadow;
  renderer.toneMapping = st.toneMapping;
}

export function createCloudRenderer(renderer, { quality = 'high', skyViewTex, noiseTex, volumeTex }) {
  const size = QUALITY_SIZES[quality] || QUALITY_SIZES.high;
  const marchQuality = QUALITY_MARCH[quality] !== undefined ? QUALITY_MARCH[quality] : 1.0;
  const maxDrift = quality === 'low' ? 28 : 15;
  const maxAge = quality === 'low' ? 4.2 : 2.4;
  const tilePx = size / GRID;

  const targets = [makeCloudTarget(size), makeCloudTarget(size)];
  const origin = [new THREE.Vector2(0, 0), new THREE.Vector2(0, 0)];
  let front = 0; // map A currently shown
  let back = 1;  // map B being filled or cross-faded in

  const uniforms = {
    uSkyView: { value: skyViewTex },
    uSkyNoise: { value: noiseTex },
    uSkyVolume: { value: volumeTex },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uCloudLightDir: { value: new THREE.Vector3(0, 1, 0) },
    uCloudLight: { value: new THREE.Vector3(5, 5, 5) },
    uSkyMean: { value: new THREE.Vector3(0.1, 0.25, 0.6) },
    uSkyZenith: { value: new THREE.Vector3(0.05, 0.15, 0.43) },
    uDeckLight: { value: new THREE.Vector3(0.3, 0.3, 0.35) },
    uAmbientGround: { value: new THREE.Vector3(0.05, 0.06, 0.04) },
    uFogColor: { value: new THREE.Vector3(0.45, 0.58, 0.72) },
    uNightSky: { value: new THREE.Vector3(0.0075, 0.0135, 0.032) },
    uCityGlowColor: { value: new THREE.Vector3(0.26, 0.18, 0.12) },
    uCloudOrigin: { value: new THREE.Vector2(0, 0) },
    uCloudWind: { value: new THREE.Vector2(9, 4) },
    uCloudSeedOffset: { value: new THREE.Vector2(0, 0) },
    uCloudCover: { value: 0.44 },
    uCloudBase: { value: 760 },
    uCloudTop: { value: 1780 },
    uCloudExtinction: { value: 0.022 },
    uOvercast: { value: 0.0 },
    uStorm: { value: 0.0 },
    uLowSun: { value: 0.0 },
    uTwilight: { value: 0.0 },
    uSkyChroma: { value: 1.26 },
    uAirFade: { value: 1.5e-5 },
    uCityGlow: { value: 0.0 },
    uDaylight: { value: 1.0 },
    uNightFactor: { value: 0.0 },
    uMarchQuality: { value: marchQuality },
  };

  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const quadMat = new THREE.ShaderMaterial({
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: CLOUD_MARCH_FRAG,
    uniforms,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
  const quadScene = new THREE.Scene();
  const quadMesh = new THREE.Mesh(quadGeo, quadMat);
  quadMesh.frustumCulled = false;
  quadScene.add(quadMesh);
  const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const windPos = new THREE.Vector2(0, 0);
  const driftA = new THREE.Vector2(0, 0);
  const driftB = new THREE.Vector2(0, 0);

  let phase = 'idle'; // 'idle' | 'filling' | 'fading'
  let tileIndex = 0;
  let fadeStep = 0;
  let fadeDuration = FADE_FRAMES_STEADY;
  let blend = 0;
  let timeSinceRefill = 0;
  let avgDt = 1 / 60;
  let lastCover = -1;
  let filledSig = '';
  let pendingSig = '';

  function specSignature(spec) {
    return (
      spec.clouds.toFixed(2) + '|' +
      spec.storm.toFixed(2) + '|' +
      spec.overcast.toFixed(2) + '|' +
      spec.sunElevDeg.toFixed(0) + '|' +
      spec.cityGlow.toFixed(2) + '|' +
      (spec.nightFactor || 0).toFixed(2)
    );
  }

  function syncUniforms(spec, derived) {
    uniforms.uSunDir.value.fromArray(derived.sunDir);
    uniforms.uCloudLightDir.value.fromArray(derived.cloudLightDir);
    uniforms.uCloudLight.value.fromArray(derived.cloudLight);
    uniforms.uSkyMean.value.fromArray(derived.skyMean);
    uniforms.uSkyZenith.value.fromArray(derived.skyZenith);
    uniforms.uDeckLight.value.fromArray(derived.deckLight);
    uniforms.uAmbientGround.value.fromArray(derived.ambientGround);
    uniforms.uFogColor.value.fromArray(derived.fogColor);
    uniforms.uNightSky.value.fromArray(derived.nightSky);
    uniforms.uCityGlowColor.value.fromArray(derived.cityGlowColor);
    uniforms.uCloudWind.value.set(spec.wind[0], spec.wind[1]);
    uniforms.uCloudSeedOffset.value.set(spec.cloudSeedOffset[0], spec.cloudSeedOffset[1]);
    uniforms.uCloudCover.value = spec.clouds;
    uniforms.uCloudBase.value = spec.cloudBase;
    uniforms.uCloudTop.value = spec.cloudTop;
    uniforms.uCloudExtinction.value = spec.cloudExtinction;
    uniforms.uOvercast.value = spec.overcast;
    uniforms.uStorm.value = spec.storm;
    uniforms.uLowSun.value = derived.lowSun;
    uniforms.uTwilight.value = derived.twilight;
    uniforms.uSkyChroma.value = spec.skyChroma;
    uniforms.uAirFade.value = spec.airFade;
    uniforms.uCityGlow.value = spec.cityGlow;
    uniforms.uDaylight.value = 1 - derived.night;
    uniforms.uNightFactor.value = spec.nightFactor || 0.0;
  }

  function renderFullTarget(idx) {
    const rt = targets[idx];
    const st = saveRendererState(renderer);
    renderer.xr.enabled = false;
    renderer.autoClear = false;
    renderer.shadowMap.enabled = false;
    renderer.toneMapping = THREE.NoToneMapping;

    rt.viewport.set(0, 0, size, size);
    rt.scissorTest = false;
    uniforms.uCloudOrigin.value.copy(origin[idx]);
    renderer.setRenderTarget(rt);
    renderer.render(quadScene, quadCam);

    restoreRendererState(renderer, st);
  }

  function renderTileRange(idx, count) {
    const rt = targets[idx];
    const st = saveRendererState(renderer);
    renderer.xr.enabled = false;
    renderer.autoClear = false;
    renderer.shadowMap.enabled = false;
    renderer.toneMapping = THREE.NoToneMapping;

    rt.viewport.set(0, 0, size, size);
    rt.scissorTest = true;
    uniforms.uCloudOrigin.value.copy(origin[idx]);

    // Coalesce full horizontal rows into a single scissor draw call when filling >= GRID tiles,
    // and ALWAYS call renderer.setRenderTarget(rt) after updating rt.scissor so Three.js pushes
    // the updated scissor rect to WebGL state.
    let remaining = count;
    while (remaining > 0 && tileIndex < TOTAL_TILES) {
      const col = tileIndex % GRID;
      const row = Math.floor(tileIndex / GRID);
      const span = Math.min(remaining, GRID - col);
      rt.scissor.set(col * tilePx, row * tilePx, span * tilePx, tilePx);
      renderer.setRenderTarget(rt);
      renderer.render(quadScene, quadCam);
      tileIndex += span;
      remaining -= span;
    }

    rt.scissorTest = false;
    restoreRendererState(renderer, st);
  }

  function updateDrifts() {
    driftA.subVectors(windPos, origin[front]);
    driftB.subVectors(windPos, origin[back]);
  }

  // Immediate full render of active cloud map (used at load, setPreset, and big step jumps).
  function rush(spec, derived) {
    syncUniforms(spec, derived);
    origin[front].copy(windPos);
    origin[back].copy(windPos);
    renderFullTarget(front);
    // Keep back synced on initial/preset switch so any sample at blend=0 is clean and valid
    phase = 'idle';
    tileIndex = 0;
    fadeStep = 0;
    blend = 0;
    timeSinceRefill = 0;
    lastCover = spec.clouds;
    filledSig = specSignature(spec);
    pendingSig = filledSig;
    updateDrifts();
  }

  function step(dt, spec, derived, fastTransition = false) {
    // Advance cloud field smoothly with gentle believable atmospheric drift
    const vx = spec.wind[0] * WIND_SPEED_SCALE;
    const vy = spec.wind[1] * WIND_SPEED_SCALE;
    windPos.x += vx * dt;
    windPos.y += vy * dt;
    timeSinceRefill += dt;
    if (dt > 0.002 && dt < 0.1) {
      avgDt = avgDt * 0.9 + dt * 0.1;
    }

    if (spec.clouds <= 0.005) {
      if (lastCover > 0.005) rush(spec, derived);
      updateDrifts();
      return false;
    }

    const curSig = specSignature(spec);
    const sigDirty = curSig !== filledSig;
    const rapid = fastTransition || sigDirty || pendingSig !== filledSig;
    let swapped = false;

    if (phase === 'idle') {
      const moved = windPos.distanceTo(origin[front]);
      if (rapid || moved > maxDrift || timeSinceRefill > maxAge) {
        // Freeze uniforms for this entire 64-tile fill so every tile in targets[back]
        // shares one coherent sky snapshot (eliminates tile seams during mid-drive blends).
        syncUniforms(spec, derived);
        pendingSig = curSig;
        const tilesPerFrame = rapid ? 4 : 1;
        fadeDuration = rapid ? FADE_FRAMES_RAPID : FADE_FRAMES_STEADY;
        const fillFrames = Math.ceil(TOTAL_TILES / tilesPerFrame);
        // Lead origin[back] exactly to the cross-fade midpoint so driftB ~= 0 at blend=0.5
        const leadSec = (fillFrames + 0.5 * fadeDuration) * avgDt;
        origin[back].set(windPos.x + vx * leadSec, windPos.y + vy * leadSec);
        tileIndex = 0;
        phase = 'filling';
      }
    }

    if (phase === 'filling') {
      const tilesPerFrame = rapid ? 4 : 1;
      renderTileRange(back, tilesPerFrame);
      if (tileIndex >= TOTAL_TILES) {
        phase = 'fading';
        fadeStep = 0;
        blend = 0;
      }
    } else if (phase === 'fading') {
      fadeStep += 1;
      const u = Math.min(1, fadeStep / fadeDuration);
      // C1 smoothstep cross-fade eliminates start/end velocity kinks
      blend = u * u * (3 - 2 * u);
      if (fadeStep >= fadeDuration) {
        const prev = front;
        front = back;
        back = prev;
        blend = 0;
        phase = 'idle';
        timeSinceRefill = 0;
        filledSig = pendingSig;
        swapped = true;
      }
    }

    lastCover = spec.clouds;
    updateDrifts();
    return swapped;
  }

  function dispose() {
    targets[0].dispose();
    targets[1].dispose();
    quadGeo.dispose();
    quadMat.dispose();
  }

  return {
    get mapA() { return targets[front].texture; },
    get mapB() { return targets[back].texture; },
    get driftA() { return driftA; },
    get driftB() { return driftB; },
    get blend() { return blend; },
    get windPos() { return windPos; },
    get size() { return size; },
    rush,
    step,
    dispose,
  };
}
