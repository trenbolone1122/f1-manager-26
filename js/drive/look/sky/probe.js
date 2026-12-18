// Procedural sky reflection probe -> live PMREM image-based lighting.
// Renders the same procedural atmosphere + drifted volumetric clouds (minus raw sun disc/stars,
// plus plausible ground bounce and night circuit floodlight banks) into a compact HalfFloat
// cubemap and runs Three.js PMREMGenerator IN PLACE so sky.envMap / scene.environment keeps a
// stable texture identity for the entire session.
// Supports both synchronous bake() (startup / preset switch / rotation / lightning) and
// zero-hitch 4-frame amortized stepBake() (2 cubemap faces per frame x 3 + 1 PMREM pass) for
// live runtime blends and slow cloud-drift refreshes.
import * as THREE from 'three';
import { SKY_PROBE_VERT, SKY_PROBE_FRAG } from './shaders.js';

const CUBE_SIZES = Object.freeze({
  low: 64,
  med: 64,
  medium: 64,
  high: 96,
});

export function createSkyProbe(renderer, { quality = 'high', sharedUniforms }) {
  const size = CUBE_SIZES[quality] || CUBE_SIZES.high;

  const cubeRT = new THREE.WebGLCubeRenderTarget(size, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    generateMipmaps: false,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
    stencilBuffer: false,
  });

  const cubeCam = new THREE.CubeCamera(0.1, 10, cubeRT);

  // Clone uniform references so sky.js only updates one uniform block for both dome & probe
  const probeUniforms = { ...sharedUniforms };
  const probeMat = new THREE.ShaderMaterial({
    vertexShader: SKY_PROBE_VERT,
    fragmentShader: SKY_PROBE_FRAG,
    uniforms: probeUniforms,
    side: THREE.BackSide,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });

  const sphereGeo = new THREE.SphereGeometry(2, 24, 16);
  const sphereMesh = new THREE.Mesh(sphereGeo, probeMat);
  sphereMesh.frustumCulled = false;

  const probeScene = new THREE.Scene();
  probeScene.add(sphereMesh);

  const pmremGen = new THREE.PMREMGenerator(renderer);
  pmremGen.compileCubemapShader();

  let pmremRT = null;
  let initializedCubeCam = false;
  // Incremental bake state: -1 = idle, 0..2 = face pairs (0-1, 2-3, 4-5), 3 = PMREM prefilter
  let bakeStage = -1;
  let bakeCount = 0;
  let lastBakeMs = 0;
  let lastStepMs = 0;

  function saveState() {
    return {
      target: renderer.getRenderTarget(),
      cubeFace: renderer.getActiveCubeFace(),
      mipmap: renderer.getActiveMipmapLevel(),
      xr: renderer.xr.enabled,
      shadow: renderer.shadowMap.enabled,
      tone: renderer.toneMapping,
      autoClear: renderer.autoClear,
    };
  }

  function restoreState(st) {
    renderer.setRenderTarget(st.target, st.cubeFace, st.mipmap);
    renderer.xr.enabled = st.xr;
    renderer.shadowMap.enabled = st.shadow;
    renderer.toneMapping = st.tone;
    renderer.autoClear = st.autoClear;
  }

  function bake() {
    const t0 = performance.now();
    const st = saveState();

    renderer.xr.enabled = false;
    renderer.shadowMap.enabled = false;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.autoClear = true;

    cubeCam.update(renderer, probeScene);
    initializedCubeCam = true;

    if (!pmremRT) {
      pmremRT = pmremGen.fromCubemap(cubeRT.texture);
    } else {
      // Write in place so pmremRT.texture reference stays identical forever
      pmremGen.fromCubemap(cubeRT.texture, pmremRT);
    }

    restoreState(st);
    bakeStage = -1;
    bakeCount++;
    lastBakeMs = performance.now() - t0;
    lastStepMs = lastBakeMs;

    return pmremRT.texture;
  }

  function requestBake() {
    if (!pmremRT || !initializedCubeCam) {
      bake();
      return;
    }
    if (bakeStage < 0) {
      bakeStage = 0;
    }
  }

  // Amortized 4-frame runtime refresh: 2 cubemap faces per frame (stages 0..2), PMREM pass on stage 3.
  // Returns true on the frame PMREM finishes updating.
  function stepBake() {
    if (bakeStage < 0) return false;
    if (!pmremRT || !initializedCubeCam) {
      bake();
      return true;
    }

    const t0 = performance.now();
    const st = saveState();
    renderer.xr.enabled = false;
    renderer.shadowMap.enabled = false;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.autoClear = true;

    let finished = false;
    if (bakeStage < 3) {
      const f0 = bakeStage * 2;
      const cams = cubeCam.children;
      renderer.setRenderTarget(cubeRT, f0);
      renderer.render(probeScene, cams[f0]);
      renderer.setRenderTarget(cubeRT, f0 + 1);
      renderer.render(probeScene, cams[f0 + 1]);
      bakeStage++;
    } else {
      pmremGen.fromCubemap(cubeRT.texture, pmremRT);
      bakeStage = -1;
      bakeCount++;
      finished = true;
    }

    restoreState(st);
    lastStepMs = performance.now() - t0;
    if (finished) lastBakeMs = lastStepMs;
    return finished;
  }

  function dispose() {
    if (pmremRT) pmremRT.dispose();
    cubeRT.dispose();
    pmremGen.dispose();
    sphereGeo.dispose();
    probeMat.dispose();
  }

  return {
    get envMap() {
      return pmremRT ? pmremRT.texture : null;
    },
    get cubeTexture() {
      return cubeRT.texture;
    },
    get size() {
      return size;
    },
    get isBaking() {
      return bakeStage >= 0;
    },
    get bakeCount() {
      return bakeCount;
    },
    get lastBakeMs() {
      return lastBakeMs;
    },
    get lastStepMs() {
      return lastStepMs;
    },
    bake,
    requestBake,
    stepBake,
    dispose,
  };
}
