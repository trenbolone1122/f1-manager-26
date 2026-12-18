// Procedural WebGL2 atmospheric sky, volumetric cumulus clouds, storm lightning,
// and live PMREM image-based lighting for Three.js r160.
//
// Public contract preserved for view.js, probe.js, nature.js, and dev/sky.js:
//   export SKY_PRESETS
//   export async function createSky({ renderer, scene, quality, preset, rotation }) -> sky
//     sky.preset, sky.targetPreset, sky.blendProgress, sky.presets, sky.quality, sky.rotation
//     sky.sun      = { direction: Vector3, color: Color, intensity: number }
//     sky.ambient  = { intensity, skyColor: Color, groundColor: Color, valueOf() -> intensity }
//     sky.fog      = { color: Color, near, far, density }
//     sky.exposure = number
//     sky.envMap   = Texture (PMREM CubeUV, bound to scene.environment)
//     sky.background = Mesh ('skyDome', added to scene)
//     sky.lightningFlash = number (0..1)
//     sky.setPreset(name), sky.blendTo(name, seconds), sky.setRotation(yawRad)
//     sky.update(dt, camera), sky.dispose()
import * as THREE from 'three';
import { atmosphereLuts } from './sky/atmosphere.js';
import { SKY_NOISE_SIZE, SKY_VOLUME_SIZE, getSkyNoiseData, getSkyVolumeData } from './sky/noise.js';
import {
  SKY_PRESETS,
  PRESET_SPECS,
  normalizePresetName,
  resolvePresetSpec,
  createBlendedSpec,
  blendSpecs,
  createDerivedSky,
  deriveSkyFromSpec,
  createLightning,
} from './sky/presets.js';
import {
  FULLSCREEN_VERT,
  SKY_VIEW_FRAG,
  SKY_DOME_VERT,
  SKY_DOME_FRAG,
  FLOOD_CONE_VERT,
  FLOOD_CONE_FRAG,
} from './sky/shaders.js';
import { createCloudRenderer } from './sky/clouds.js';
import { createSkyProbe } from './sky/probe.js';

export { SKY_PRESETS };

const SKY_VIEW_W = 384; // two 192x192 halves: left = Rayleigh + multi-scatter, right = Mie
const SKY_VIEW_H = 192;

function floatRgbaToHalfFloat(srcFloat) {
  const n = srcFloat.length;
  const out = new Uint16Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = THREE.DataUtils.toHalfFloat(Math.max(0, Math.min(srcFloat[i], 65000)));
  }
  return out;
}

function makeHalfLutTexture(lut) {
  const halfData = floatRgbaToHalfFloat(lut.data);
  const tex = new THREE.DataTexture(halfData, lut.width, lut.height, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.flipY = false;
  tex.needsUpdate = true;
  return tex;
}

function makeNoise2DTexture() {
  const data = getSkyNoiseData();
  const tex = new THREE.DataTexture(data, SKY_NOISE_SIZE, SKY_NOISE_SIZE, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.generateMipmaps = true;
  tex.flipY = false;
  tex.needsUpdate = true;
  return tex;
}

function makeVolume3DTexture() {
  const data = getSkyVolumeData();
  const tex = new THREE.Data3DTexture(data, SKY_VOLUME_SIZE, SKY_VOLUME_SIZE, SKY_VOLUME_SIZE);
  tex.format = THREE.RGFormat;
  tex.type = THREE.UnsignedByteType;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.wrapR = THREE.RepeatWrapping;
  tex.unpackAlignment = 1;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

function createSkyViewPass(renderer, transmittanceTex, multiScatterTex) {
  const target = new THREE.WebGLRenderTarget(SKY_VIEW_W, SKY_VIEW_H, {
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

  const uniforms = {
    uTransmittance: { value: transmittanceTex },
    uMultiScatter: { value: multiScatterTex },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uMoonDir: { value: new THREE.Vector3(0, -1, 0) },
    uSunScatter: { value: new THREE.Vector3(10, 10, 10) },
    uMoonScatter: { value: new THREE.Vector3(0, 0, 0) },
    uMieScale: { value: 0.8 },
  };

  const geo = new THREE.PlaneGeometry(2, 2);
  const mat = new THREE.ShaderMaterial({
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: SKY_VIEW_FRAG,
    uniforms,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
  const quadScene = new THREE.Scene();
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  quadScene.add(mesh);
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  function render(spec, derived) {
    uniforms.uSunDir.value.fromArray(derived.sunDir);
    uniforms.uMoonDir.value.fromArray(derived.moonDir);
    uniforms.uSunScatter.value.fromArray(derived.sunScatter);
    uniforms.uMoonScatter.value.fromArray(derived.moonScatter);
    uniforms.uMieScale.value = spec.mieScale;

    const prevTarget = renderer.getRenderTarget();
    const prevXr = renderer.xr.enabled;
    const prevShadow = renderer.shadowMap.enabled;
    const prevTone = renderer.toneMapping;
    const prevAutoClear = renderer.autoClear;

    renderer.xr.enabled = false;
    renderer.shadowMap.enabled = false;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.autoClear = false;

    renderer.setRenderTarget(target);
    renderer.render(quadScene, cam);

    renderer.setRenderTarget(prevTarget);
    renderer.xr.enabled = prevXr;
    renderer.shadowMap.enabled = prevShadow;
    renderer.toneMapping = prevTone;
    renderer.autoClear = prevAutoClear;
  }

  function dispose() {
    target.dispose();
    geo.dispose();
    mat.dispose();
  }

  return { texture: target.texture, render, dispose };
}

function detectCircuitId(scene, explicitId) {
  if (typeof explicitId === 'string' && explicitId.trim()) return explicitId.trim();
  if (scene && Array.isArray(scene.children)) {
    for (let i = 0; i < scene.children.length; i++) {
      const ch = scene.children[i];
      if (ch && typeof ch.name === 'string' && ch.name.startsWith('track:')) {
        return ch.name.slice(6);
      }
    }
  }
  return '';
}

function createFloodConeMesh() {
  // Single camera-aligned axial billboard quad per luminaire (2 tris/mast instead of 20).
  // Fragment shader evaluates a C2-windowed elliptical-teardrop Gaussian plume that reaches
  // exact 0 well inside all four quad edges so no straight edge ever appears from any camera.
  const positions = new Float32Array([
    -1, 0, 0,
     1, 0, 0,
     1, 1, 0,
    -1, 1, 0,
  ]);
  const indices = [0, 1, 2, 0, 2, 3];
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setIndex(indices);
  // Seed 1 offscreen dummy instance so warmup compileAsync precompiles the program before ready
  geo.setAttribute('aPos', new THREE.InstancedBufferAttribute(new Float32Array([0, -99999, 0]), 3));
  geo.setAttribute('aDir', new THREE.InstancedBufferAttribute(new Float32Array([0, -1, 0]), 3));
  geo.instanceCount = 1;

  const uniforms = {
    uConeStrength: { value: 0.0 },
    uConeTint: { value: new THREE.Vector3(1.0, 0.94, 0.84) },
  };
  const mat = new THREE.ShaderMaterial({
    vertexShader: FLOOD_CONE_VERT,
    fragmentShader: FLOOD_CONE_FRAG,
    uniforms,
    side: THREE.DoubleSide,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: true,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'skyFloodCones';
  mesh.renderOrder = 5;
  mesh.frustumCulled = false;
  return { mesh, geo, mat, uniforms };
}

export async function createSky({
  renderer,
  scene,
  quality = 'high',
  preset = 'partly_cloudy',
  rotation = 0,
  circuitId = '',
} = {}) {
  if (!renderer || !scene) {
    throw new Error('createSky requires { renderer, scene }');
  }
  const activeCircuitId = detectCircuitId(scene, circuitId);

  // 1. CPU-precomputed atmospheric LUTs & periodic 2D/3D procedural cloud noise
  const luts = atmosphereLuts();
  const transmittanceTex = makeHalfLutTexture(luts.transmittance);
  const multiScatterTex = makeHalfLutTexture(luts.multiScatter);
  const noiseTex = makeNoise2DTexture();
  const volumeTex = makeVolume3DTexture();

  // 2. GPU sky-view scattering pass + dual-buffered volumetric cloud raymarcher
  const skyView = createSkyViewPass(renderer, transmittanceTex, multiScatterTex);
  const clouds = createCloudRenderer(renderer, {
    quality,
    skyViewTex: skyView.texture,
    noiseTex,
    volumeTex,
  });

  // 3. Preset, blend, yaw rotation, and storm lightning state
  let currentName = normalizePresetName(preset);
  let targetName = currentName;
  let blendProgress = 1.0;
  let blendDuration = 0.0;
  let blendElapsed = 0.0;
  let yawRad = Number.isFinite(rotation) ? rotation : 0;
  let elapsedTime = 0.0;
  let probeTimer = 0.0;
  let lastLightningProbe = 0.0;
  let lastFlashSynced = 0.0;
  let disposed = false;

  const fromSpec = createBlendedSpec();
  const activeSpec = createBlendedSpec();
  const targetSpec = createBlendedSpec();
  const derived = createDerivedSky();
  const lightning = createLightning();
  const yAxis = new THREE.Vector3(0, 1, 0);
  const cFlash = new THREE.Color(0xb8d4ff);

  // Capture base HemisphereLight intensity before view.js scales it by sky.ambient.valueOf()
  const initHemi = scene.getObjectByName('trackHemi');
  const hemiBaseIntensity = initHemi && initHemi.isLight ? initHemi.intensity : 0.5;

  // 4. Shared uniform block driving both visible skyDome and reflection probe cubemap
  const sharedUniforms = {
    uSkyView: { value: skyView.texture },
    uTransmittance: { value: transmittanceTex },
    uSkyNoise: { value: noiseTex },
    uCloudMapA: { value: clouds.mapA },
    uCloudMapB: { value: clouds.mapB },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uMoonDir: { value: new THREE.Vector3(0, -1, 0) },
    uCloudLightDir: { value: new THREE.Vector3(0, 1, 0) },
    uCirrusLight: { value: new THREE.Vector3(5, 5, 5) },
    uSkyZenith: { value: new THREE.Vector3(0.05, 0.15, 0.43) },
    uSkyMean: { value: new THREE.Vector3(0.10, 0.25, 0.63) },
    uSkyHorizon: { value: new THREE.Vector3(0.50, 0.93, 1.35) },
    uDeckLight: { value: new THREE.Vector3(0.30, 0.30, 0.35) },
    uNightSky: { value: new THREE.Vector3(0.0075, 0.0135, 0.032) },
    uNightHoriz: { value: new THREE.Vector3(0.022, 0.030, 0.052) },
    uCityGlowColor: { value: new THREE.Vector3(0.26, 0.18, 0.12) },
    uCityGlowDir: { value: new THREE.Vector3(0, 1, 0.25) },
    uAmbientGround: { value: new THREE.Vector3(0.05, 0.06, 0.04) },
    uFogColor: { value: new THREE.Vector3(0.45, 0.58, 0.72) },
    uLightningDir: { value: new THREE.Vector3(0.7, 0.2, 0.7) },
    uDriftA: { value: new THREE.Vector2(0, 0) },
    uDriftB: { value: new THREE.Vector2(0, 0) },
    uWindOffset: { value: new THREE.Vector2(0, 0) },
    uYawCS: { value: new THREE.Vector2(Math.cos(yawRad), Math.sin(yawRad)) },
    uCloudBlend: { value: 0.0 },
    uCloudCover: { value: 0.44 },
    uCloudBase: { value: 760.0 },
    uCloudReprojAlt: { value: 1127.0 },
    uCirrus: { value: 0.30 },
    uOvercast: { value: 0.0 },
    uStorm: { value: 0.0 },
    uRain: { value: 0.0 },
    uFogDensity: { value: 0.00010 },
    uFogHeight: { value: 230.0 },
    uLowSun: { value: 0.0 },
    uTwilight: { value: 0.0 },
    uSkyChroma: { value: 1.28 },
    uNight: { value: 0.0 },
    uStarStrength: { value: 0.0 },
    uCityGlow: { value: 0.0 },
    uMoonPhase: { value: 0.85 },
    uLightningFlash: { value: 0.0 },
    uTime: { value: 0.0 },
    uAirFade: { value: 1.5e-5 },
    uProbeScale: { value: 0.62 },
    uFloodlightProbe: { value: 0.0 },
    uNightFactor: { value: 0.0 },
  };

  // 5. Visible sky dome mesh (infinite distance in vertex shader, early-Z friendly)
  const domeGeo = new THREE.SphereGeometry(1, 32, 20);
  const domeMat = new THREE.ShaderMaterial({
    vertexShader: SKY_DOME_VERT,
    fragmentShader: SKY_DOME_FRAG,
    uniforms: sharedUniforms,
    side: THREE.BackSide,
    depthTest: true,
    depthWrite: false,
    depthFunc: THREE.LessEqualDepth,
    toneMapped: true,
  });
  const domeMesh = new THREE.Mesh(domeGeo, domeMat);
  domeMesh.name = 'skyDome';
  domeMesh.frustumCulled = false;
  domeMesh.renderOrder = 9999;
  domeMesh.matrixAutoUpdate = false;
  scene.add(domeMesh);

  // 5b. 1-draw-call instanced soft volumetric floodlight haze cones (high/med only; 0 cost on low/phone
  //     and 0 draw calls during daytime). Pre-added before warmup so 0 shader links occur after ready.
  const floodCones = quality !== 'low' ? createFloodConeMesh() : null;
  let conesBound = false;
  let haloRef = null;
  if (floodCones) {
    scene.add(floodCones.mesh);
  }

  function syncFloodCones(allowHide = false) {
    if (!floodCones) return;
    if (!conesBound) {
      haloRef = scene.getObjectByName('kit_flood_halo');
      if (haloRef && haloRef.geometry) {
        const srcPos = haloRef.geometry.getAttribute('aPos');
        const srcDir = haloRef.geometry.getAttribute('aDir');
        const n = srcPos ? srcPos.count : 0;
        if (srcPos && srcDir && n > 0) {
          floodCones.geo.setAttribute('aPos', new THREE.InstancedBufferAttribute(new Float32Array(srcPos.array), 3));
          floodCones.geo.setAttribute('aDir', new THREE.InstancedBufferAttribute(new Float32Array(srcDir.array), 3));
          floodCones.geo.instanceCount = n;
          conesBound = true;
        }
      }
    }
    const want = (activeSpec.coneStrength || 0) * Math.max(activeSpec.nightFactor || 0, derived.twilight > 0.05 ? 0.85 : 0.0);
    const haloVis = !!(haloRef && haloRef.visible && (!haloRef.parent || haloRef.parent.visible));
    const active = conesBound && haloVis && want > 0.005;
    floodCones.uniforms.uConeStrength.value = active ? want : 0.0;
    if (activeSpec.coneTint) {
      floodCones.uniforms.uConeTint.value.fromArray(activeSpec.coneTint);
    }
    if (allowHide) {
      floodCones.mesh.visible = active;
    }
  }

  // 6. Reflection probe -> live PMREM IBL
  const probe = createSkyProbe(renderer, { quality, sharedUniforms });

  // 7. Public lighting descriptors mutated cleanly in place
  const sunState = {
    direction: new THREE.Vector3(0, 1, 0),
    color: new THREE.Color(1, 1, 1),
    intensity: 5.0,
  };

  const ambientState = {
    intensity: 0.07,
    envIntensity: 0.62,
    skyColor: new THREE.Color(0.25, 0.45, 0.85),
    groundColor: new THREE.Color(0.08, 0.09, 0.06),
    valueOf() {
      return this.intensity;
    },
  };

  const fogState = {
    color: new THREE.Color(0.55, 0.72, 0.88),
    near: 420,
    far: 6600,
    density: 0.00010,
  };

  let exposureVal = 0.98;

  function syncUniformsAndOutputs() {
    const flash = lightning.flash;

    sharedUniforms.uSunDir.value.fromArray(derived.sunDir);
    sharedUniforms.uMoonDir.value.fromArray(derived.moonDir);
    sharedUniforms.uCloudLightDir.value.fromArray(derived.cloudLightDir);
    sharedUniforms.uCirrusLight.value.fromArray(derived.cirrusLight);
    sharedUniforms.uSkyZenith.value.fromArray(derived.skyZenith);
    sharedUniforms.uSkyMean.value.fromArray(derived.skyMean);
    sharedUniforms.uSkyHorizon.value.fromArray(derived.skyHorizon);
    sharedUniforms.uDeckLight.value.fromArray(derived.deckLight);
    sharedUniforms.uNightSky.value.fromArray(derived.nightSky);
    sharedUniforms.uNightHoriz.value.fromArray(derived.nightHoriz);
    sharedUniforms.uCityGlowColor.value.fromArray(derived.cityGlowColor);
    sharedUniforms.uCityGlowDir.value.fromArray(derived.cityGlowDir);
    sharedUniforms.uAmbientGround.value.fromArray(derived.ambientGround);
    sharedUniforms.uFogColor.value.fromArray(derived.fogColor);
    sharedUniforms.uLightningDir.value.set(lightning.dirX, 0.25, lightning.dirZ);

    sharedUniforms.uCloudMapA.value = clouds.mapA;
    sharedUniforms.uCloudMapB.value = clouds.mapB;
    sharedUniforms.uDriftA.value.copy(clouds.driftA);
    sharedUniforms.uDriftB.value.copy(clouds.driftB);
    sharedUniforms.uWindOffset.value.copy(clouds.windPos);
    sharedUniforms.uYawCS.value.set(Math.cos(yawRad), Math.sin(yawRad));

    sharedUniforms.uCloudBlend.value = clouds.blend;
    sharedUniforms.uCloudCover.value = activeSpec.clouds;
    sharedUniforms.uCloudBase.value = activeSpec.cloudBase;
    const baseH = activeSpec.cloudBase * (1 - 0.15 * activeSpec.storm);
    const centroidFrac = 0.26 + 0.08 * Math.max(activeSpec.overcast, activeSpec.storm);
    sharedUniforms.uCloudReprojAlt.value = baseH + (activeSpec.cloudTop - baseH) * centroidFrac;
    sharedUniforms.uCirrus.value = activeSpec.cirrus;
    sharedUniforms.uOvercast.value = activeSpec.overcast;
    sharedUniforms.uStorm.value = activeSpec.storm;
    sharedUniforms.uRain.value = activeSpec.rain;
    sharedUniforms.uFogDensity.value = activeSpec.fogDensity;
    sharedUniforms.uFogHeight.value = activeSpec.fogHeight;
    sharedUniforms.uLowSun.value = derived.lowSun;
    sharedUniforms.uTwilight.value = derived.twilight;
    sharedUniforms.uSkyChroma.value = activeSpec.skyChroma;
    sharedUniforms.uNight.value = derived.night;
    sharedUniforms.uStarStrength.value = activeSpec.starStrength;
    sharedUniforms.uCityGlow.value = activeSpec.cityGlow;
    sharedUniforms.uMoonPhase.value = derived.moonPhase;
    sharedUniforms.uLightningFlash.value = flash;
    sharedUniforms.uTime.value = elapsedTime;
    sharedUniforms.uAirFade.value = activeSpec.airFade;
    sharedUniforms.uProbeScale.value = activeSpec.envIntensity;
    sharedUniforms.uFloodlightProbe.value = activeSpec.floodlightProbe;
    sharedUniforms.uNightFactor.value = activeSpec.nightFactor || 0.0;

    // World-space directional light rotated by yawRad around +Y
    sunState.direction.fromArray(derived.lightDir);
    if (Math.abs(yawRad) > 1e-6) {
      sunState.direction.applyAxisAngle(yAxis, yawRad);
    }
    sunState.direction.normalize();
    sunState.color.setRGB(derived.sunColor[0], derived.sunColor[1], derived.sunColor[2]);
    sunState.intensity = derived.sunIntensity;

    ambientState.intensity = activeSpec.ambientIntensity;
    ambientState.effectiveIntensity = hemiBaseIntensity * activeSpec.ambientIntensity;
    ambientState.envIntensity = activeSpec.envIntensity;
    ambientState.skyColor.setRGB(
      Math.min(1, derived.ambientSky[0] * 1.4),
      Math.min(1, derived.ambientSky[1] * 1.4),
      Math.min(1, derived.ambientSky[2] * 1.4)
    );
    ambientState.groundColor.setRGB(
      Math.min(1, derived.ambientGround[0] * 1.6),
      Math.min(1, derived.ambientGround[1] * 1.6),
      Math.min(1, derived.ambientGround[2] * 1.6)
    );

    // Horizon fog colour mapped to crisp linear RGB (matches sky horizon band cleanly)
    fogState.color.setRGB(
      Math.min(1.5, derived.fogColor[0]),
      Math.min(1.5, derived.fogColor[1]),
      Math.min(1.5, derived.fogColor[2])
    );
    fogState.near = activeSpec.fogNear;
    fogState.far = activeSpec.fogFar;
    fogState.density = activeSpec.fogDensity;
    exposureVal = activeSpec.exposure;
  }

  // Keep scene lights, fog range/color, and exposure synced with live presets, blends, and dry flashes.
  // When rain.js takes continuous weather ownership (setWeatherActive(true)) or disables autoLightning,
  // sky yields fog/sun/hemi intensity to rain.js so the two systems never fight or snap at a threshold.
  let externalWeather = false;
  function syncSceneLights(isInit = false) {
    const ownsAtmo = isInit || (!externalWeather && lightning.autoEnabled);
    const flash = (!externalWeather && lightning.autoEnabled) ? lightning.flash : 0;
    const sunObj = scene.getObjectByName('trackSun');
    const hemiObj = scene.getObjectByName('trackHemi');

    if (scene.fog && ownsAtmo) {
      if (scene.fog.color) {
        scene.fog.color.copy(fogState.color);
        if (flash > 0.01) scene.fog.color.lerp(cFlash, flash * 0.09);
      }
      if ('near' in scene.fog) scene.fog.near = fogState.near;
      if ('far' in scene.fog) scene.fog.far = fogState.far;
      if ('density' in scene.fog) scene.fog.density = fogState.density;
    }

    if (hemiObj && hemiObj.isLight && ownsAtmo) {
      if (hemiObj.color) {
        hemiObj.color.copy(ambientState.skyColor);
        if (flash > 0.01) hemiObj.color.lerp(cFlash, flash * 0.55);
      }
      if (hemiObj.groundColor) hemiObj.groundColor.copy(ambientState.groundColor);
      // Skip intensity on initial createSky() so view.js startup line (hemi.intensity *= sky.ambient) doesn't square it
      if (!isInit) {
        hemiObj.intensity = hemiBaseIntensity * ambientState.intensity + flash * 0.24;
      }
    }

    if (!isInit) {
      if (sunObj && sunObj.isDirectionalLight) {
        const dist = sunObj.position.distanceTo(sunObj.target.position) || 220;
        if (ownsAtmo && flash > 0.05) {
          // Cast dramatic electric flash shadows from the strike direction while keeping ambient brooding
          const lx = lightning.dirX, ly = 0.34, lz = lightning.dirZ;
          const invL = 1 / Math.hypot(lx, ly, lz);
          sunObj.position.set(
            sunObj.target.position.x + lx * invL * dist,
            sunObj.target.position.y + ly * invL * dist,
            sunObj.target.position.z + lz * invL * dist
          );
          sunObj.color.copy(sunState.color).lerp(cFlash, flash * 0.85);
          sunObj.intensity = sunState.intensity + flash * 1.15;
        } else {
          sunObj.position.copy(sunObj.target.position).addScaledVector(sunState.direction, dist);
          if (ownsAtmo) {
            sunObj.color.copy(sunState.color);
            sunObj.intensity = sunState.intensity;
          }
        }
      }
      renderer.toneMappingExposure = exposureVal;
    }
  }

  function rebuildFull(spec, isInit = false) {
    deriveSkyFromSpec(spec, derived);
    skyView.render(spec, derived);
    clouds.rush(spec, derived);
    syncUniformsAndOutputs();
    syncSceneLights(isInit);
    const envTex = probe.bake();
    scene.environment = envTex;
    probeTimer = 0;
  }

  // Initial synchronous build so frame 1 has full sky, volumetric clouds, and live PMREM IBL
  resolvePresetSpec(currentName, activeCircuitId, activeSpec);
  blendSpecs(activeSpec, activeSpec, 1, fromSpec);
  blendSpecs(activeSpec, activeSpec, 1, targetSpec);
  rebuildFull(activeSpec, true);

  async function setPreset(name) {
    if (disposed) return currentName;
    const next = normalizePresetName(name);
    currentName = next;
    targetName = next;
    blendProgress = 1.0;
    blendDuration = 0.0;
    blendElapsed = 0.0;
    lightning.reset();
    lastFlashSynced = 0;
    resolvePresetSpec(next, activeCircuitId, activeSpec);
    blendSpecs(activeSpec, activeSpec, 1, fromSpec);
    blendSpecs(activeSpec, activeSpec, 1, targetSpec);
    rebuildFull(activeSpec, false);
    syncFloodCones(true);
    return currentName;
  }

  async function blendTo(name, seconds = 2.0) {
    if (disposed) return currentName;
    const next = normalizePresetName(name);
    const dur = Math.max(0, Number(seconds) || 0);
    // Avoid redundant full rebuilds or no-op multi-second blends when already at or blending to target
    if (next === currentName && next === targetName && blendProgress >= 0.999) {
      return currentName;
    }
    if (next === targetName && blendDuration > 0 && blendProgress < 1.0) {
      return targetName;
    }
    resolvePresetSpec(next, activeCircuitId, targetSpec);
    if (
      Math.abs(activeSpec.clouds - targetSpec.clouds) < 1e-4 &&
      Math.abs(activeSpec.overcast - targetSpec.overcast) < 1e-4 &&
      Math.abs(activeSpec.storm - targetSpec.storm) < 1e-4 &&
      Math.abs(activeSpec.sunElevDeg - targetSpec.sunElevDeg) < 1e-3 &&
      Math.abs((activeSpec.nightFactor || 0) - (targetSpec.nightFactor || 0)) < 1e-4
    ) {
      currentName = next;
      targetName = next;
      blendProgress = 1.0;
      blendDuration = 0.0;
      blendElapsed = 0.0;
      blendSpecs(targetSpec, targetSpec, 1, activeSpec);
      blendSpecs(targetSpec, targetSpec, 1, fromSpec);
      return currentName;
    }
    if (dur <= 0.001) {
      return setPreset(next);
    }
    // Snapshot current live interpolated state so mid-blend redirects stay C1-smooth
    blendSpecs(activeSpec, activeSpec, 1, fromSpec);
    targetName = next;
    blendDuration = dur;
    blendElapsed = 0;
    blendProgress = 0;
    return targetName;
  }

  function setRotation(rad) {
    if (disposed) return;
    const next = Number.isFinite(rad) ? rad : 0;
    if (Math.abs(next - yawRad) < 1e-6) return;
    yawRad = next;
    syncUniformsAndOutputs();
    syncSceneLights(false);
    // Re-bake only the lightweight probe cubemap (clouds & skyView need zero re-marching!)
    probe.bake();
    probeTimer = 0;
  }

  function update(dt, _camera) {
    if (disposed) return;
    const stepDt = Math.max(0, Math.min(Number(dt) || 0, 5.0));
    elapsedTime += stepDt;
    probeTimer += stepDt;

    let blending = false;
    let bigBlendJump = false;

    if (blendProgress < 1.0 && blendDuration > 0) {
      blending = true;
      const prevP = blendProgress;
      blendElapsed = Math.min(blendDuration, blendElapsed + stepDt);
      const linearT = blendElapsed / blendDuration;
      // Smoothstep easing for cinematic weather & time-of-day transitions
      blendProgress = linearT * linearT * (3 - 2 * linearT);
      bigBlendJump = blendProgress - prevP > 0.28;

      blendSpecs(fromSpec, targetSpec, blendProgress, activeSpec);
      deriveSkyFromSpec(activeSpec, derived);
      skyView.render(activeSpec, derived);

      if (blendProgress >= 1.0) {
        currentName = targetName;
        blendSpecs(activeSpec, activeSpec, 1, fromSpec);
        blendDuration = 0;
      }
    }

    // Update storm lightning
    const flash = lightning.update(stepDt, activeSpec.lightningRate);

    // Update progressive volumetric clouds (rush-fill only on big single-frame jumps)
    let cloudSwapped = false;
    if (bigBlendJump) {
      clouds.rush(activeSpec, derived);
      cloudSwapped = true;
    } else {
      cloudSwapped = clouds.step(stepDt, activeSpec, derived, blending);
    }

    syncUniformsAndOutputs();
    syncFloodCones(true);

    // Sync scene lights/fog smoothly during blends or dry lightning decay
    const flashChanged = lightning.autoEnabled && (flash > 0.005 || lastFlashSynced > 0.005);
    if (blending || flashChanged) {
      syncSceneLights(false);
      lastFlashSynced = flash;
    }

    // Keep live procedural PMREM pinned on scene.environment
    if (probe.envMap && scene.environment !== probe.envMap) {
      scene.environment = probe.envMap;
    }

    // Refresh PMREM reflection probe via zero-hitch 4-frame amortized baking during live blends/drift
    const flashDelta = Math.abs(flash - lastLightningProbe);
    if (bigBlendJump || (flashDelta > 0.35 && probeTimer >= 0.08)) {
      probe.bake();
      probeTimer = 0;
      lastLightningProbe = flash;
    } else {
      const wantPeriodic =
        (blending && probeTimer >= 0.95) ||
        (cloudSwapped && probeTimer >= 2.2) ||
        probeTimer >= 4.5;
      if (wantPeriodic && !probe.isBaking) {
        probe.requestBake();
        probeTimer = 0;
        lastLightningProbe = flash;
      }
      if (probe.isBaking) {
        probe.stepBake();
      }
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (domeMesh.parent) domeMesh.parent.remove(domeMesh);
    if (floodCones) {
      if (floodCones.mesh.parent) floodCones.mesh.parent.remove(floodCones.mesh);
      floodCones.geo.dispose();
      floodCones.mat.dispose();
    }
    if (scene.environment === probe.envMap) {
      scene.environment = null;
    }
    domeGeo.dispose();
    domeMat.dispose();
    probe.dispose();
    clouds.dispose();
    skyView.dispose();
    transmittanceTex.dispose();
    multiScatterTex.dispose();
    noiseTex.dispose();
    volumeTex.dispose();
  }

  return {
    get preset() { return currentName; },
    get targetPreset() { return targetName; },
    get blendProgress() { return blendProgress; },
    get presets() { return SKY_PRESETS; },
    get quality() { return quality; },
    get rotation() { return yawRad; },
    get exposure() { return exposureVal; },
    get overcast() { return activeSpec.overcast; },
    get rainStorm() { return activeSpec.storm; },
    get nightFactor() { return activeSpec.nightFactor || 0.0; },
    get lightningFlash() { return lightning.flash; },
    get envMap() { return probe.envMap; },
    get equirectTexture() { return null; },
    get background() { return domeMesh; },
    get stats() {
      return {
        preset: currentName,
        targetPreset: targetName,
        blendProgress,
        blending: blendProgress < 1.0 && blendDuration > 0,
        probeBakeCount: probe.bakeCount,
        lastProbeMs: probe.lastBakeMs,
        lastProbeStepMs: probe.lastStepMs,
        probeBaking: probe.isBaking,
        probeSize: probe.size,
        cloudSize: clouds.size,
      };
    },
    sun: sunState,
    ambient: ambientState,
    fog: fogState,
    setPreset,
    blendTo,
    setRotation,
    setAutoLightning(enabled) {
      lightning.setAutoEnabled(enabled);
    },
    setWeatherActive(enabled) {
      externalWeather = !!enabled;
    },
    refreshProbe() {
      const tex = probe.bake();
      scene.environment = tex;
      probeTimer = 0;
      return probe.lastBakeMs;
    },
    update,
    triggerLightning(bearingRad, dist) {
      lightning.trigger(bearingRad, dist);
      syncUniformsAndOutputs();
      if (lightning.autoEnabled) {
        syncSceneLights(false);
        lastFlashSynced = lightning.flash;
      }
      probe.bake();
      probeTimer = 0;
      lastLightningProbe = lightning.flash;
    },
    dispose,
  };
}
