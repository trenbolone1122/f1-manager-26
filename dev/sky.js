// Sky & IBL look-development test page for Formula 1 Drive (Three.js r160, WebGL2).
// Displays calibration spheres (chrome, team-orange glossy clearcoat, rough mid-grey)
// on a white diffuse ground slab with dark wet specular patches under the live sky,
// with a matching shadow-casting directional light and hemisphere ambient fill.
//
// URL params: ?preset=partly_cloudy&yaw=0&quality=high
// Exposes:
//   window.__ready = true (once assets loaded and first frame rendered)
//   window.__dev   = { cam(pos, look, fov), preset(name), blendTo(name, sec), step(dt), yaw(deg), sky }
//   window.__stats = () => ({ ... })

import * as THREE from 'three';
import { createSky, SKY_PRESETS } from '../js/drive/look/sky.js';

const params = new URLSearchParams(location.search);
const initialPreset = params.get('preset') || 'partly_cloudy';
const initialYawDeg = Number(params.get('yaw') || 0);
const quality = params.get('quality') || 'high';

// ---------------------------------------------------------------------------
// Renderer & scene
// ---------------------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.04;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0x7c8ea0, 0.00017);

const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 2000);
camera.position.set(-4.5, 1.12, -4.5);
camera.lookAt(0.2, 1.95, 0.2);

// ---------------------------------------------------------------------------
// Subtle procedural wet-asphalt micro-bump + roughness variation texture
// ---------------------------------------------------------------------------
function makeWetAsphaltMaps() {
  const size = 256;
  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rctx = roughCanvas.getContext('2d');
  const rImg = rctx.createImageData(size, size);

  const normCanvas = document.createElement('canvas');
  normCanvas.width = size;
  normCanvas.height = size;
  const nctx = normCanvas.getContext('2d');
  const nImg = nctx.createImageData(size, size);

  const height = new Float32Array(size * size);
  // Deterministic periodic multi-frequency waves so tiling is 100% seamless
  for (let y = 0; y < size; y++) {
    const ty = (y / size) * Math.PI * 2;
    for (let x = 0; x < size; x++) {
      const tx = (x / size) * Math.PI * 2;
      const puddle =
        0.50 +
        0.24 * Math.sin(tx * 2 + ty * 1 + 0.4) +
        0.18 * Math.cos(tx * 3 - ty * 2 + 1.3) +
        0.12 * Math.sin(tx * 5 + ty * 4 - 0.8);
      const grain =
        0.50 +
        0.25 * Math.sin(tx * 17 + ty * 23) +
        0.25 * Math.cos(tx * 29 - ty * 19 + 0.7);
      const hVal = puddle * 0.85 + grain * 0.15;
      height[y * size + x] = hVal;

      // Wet puddles are mirror-glossy (~0.04 roughness); damp aggregate patches ~0.22
      const damp = Math.max(0, Math.min(1, (puddle - 0.36) * 2.8));
      const rough = Math.round((0.04 + damp * 0.18 + (grain - 0.5) * 0.04) * 255);
      const rClamped = Math.max(8, Math.min(90, rough));
      const idx = (y * size + x) * 4;
      rImg.data[idx] = rClamped;
      rImg.data[idx + 1] = rClamped;
      rImg.data[idx + 2] = rClamped;
      rImg.data[idx + 3] = 255;
    }
  }
  rctx.putImageData(rImg, 0, 0);

  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const dx = (height[y * size + xp] - height[y * size + xm]) * 0.55;
      const dy = (height[yp * size + x] - height[ym * size + x]) * 0.55;
      const invLen = 1 / Math.hypot(dx, dy, 1);
      const idx = (y * size + x) * 4;
      nImg.data[idx] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
      nImg.data[idx + 1] = Math.round((-dy * invLen * 0.5 + 0.5) * 255);
      nImg.data[idx + 2] = Math.round((invLen * 0.5 + 0.5) * 255);
      nImg.data[idx + 3] = 255;
    }
  }
  nctx.putImageData(nImg, 0, 0);

  const roughTex = new THREE.CanvasTexture(roughCanvas);
  roughTex.wrapS = THREE.RepeatWrapping;
  roughTex.wrapT = THREE.RepeatWrapping;
  roughTex.repeat.set(6, 6);

  const normTex = new THREE.CanvasTexture(normCanvas);
  normTex.wrapS = THREE.RepeatWrapping;
  normTex.wrapT = THREE.RepeatWrapping;
  normTex.repeat.set(6, 6);

  return { roughTex, normTex };
}

// ---------------------------------------------------------------------------
// Calibration ground: white diffuse inner slab + dark wet reflective apron
// ---------------------------------------------------------------------------
const whiteGroundMat = new THREE.MeshStandardMaterial({
  color: 0xe6e6e6,
  roughness: 0.92,
  metalness: 0.0,
});
const whiteGround = new THREE.Mesh(new THREE.CylinderGeometry(3.35, 3.45, 0.06, 64), whiteGroundMat);
whiteGround.position.set(0, -0.03, 0);
whiteGround.receiveShadow = true;
scene.add(whiteGround);

const { roughTex: wetRoughMap, normTex: wetNormalMap } = makeWetAsphaltMaps();
const wetGroundMat = new THREE.MeshPhysicalMaterial({
  color: 0x15181d,
  roughness: 1.0,
  roughnessMap: wetRoughMap,
  normalMap: wetNormalMap,
  normalScale: new THREE.Vector2(0.16, 0.16),
  metalness: 0.04,
  clearcoat: 1.0,
  clearcoatRoughness: 0.045,
  reflectivity: 0.95,
});

// Outer wet asphalt ring visible in every horizon direction right around the white slab
const wetRingGeo = new THREE.RingGeometry(3.40, 14.0, 96);
wetRingGeo.rotateX(-Math.PI / 2);
const wetRing = new THREE.Mesh(wetRingGeo, wetGroundMat);
wetRing.position.set(0, 0.002, 0);
wetRing.receiveShadow = true;
scene.add(wetRing);

// Also place a wet dark foreground patch inside the inner ring so close shadows cross both surfaces
const wetPatchGeo = new THREE.PlaneGeometry(2.5, 2.2);
wetPatchGeo.rotateX(-Math.PI / 2);
const wetPatch = new THREE.Mesh(wetPatchGeo, wetGroundMat);
wetPatch.position.set(0.0, 0.004, 1.95);
wetPatch.receiveShadow = true;
scene.add(wetPatch);

// ---------------------------------------------------------------------------
// Three hero calibration spheres aligned along X so all 3 stay completely
// unoccluded from all four diagonal horizon camera views
// ---------------------------------------------------------------------------
const sphereGeo = new THREE.SphereGeometry(0.62, 64, 48);
const plinthGeo = new THREE.CylinderGeometry(0.30, 0.40, 0.14, 32);
const plinthMat = new THREE.MeshStandardMaterial({
  color: 0x22252b,
  roughness: 0.78,
  metalness: 0.15,
});

function addSphere(x, z, mat, name) {
  const plinth = new THREE.Mesh(plinthGeo, plinthMat);
  plinth.position.set(x, 0.07, z);
  plinth.castShadow = true;
  plinth.receiveShadow = true;
  scene.add(plinth);

  const mesh = new THREE.Mesh(sphereGeo, mat);
  mesh.name = name;
  mesh.position.set(x, 0.74, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  scene.add(mesh);
  return mesh;
}

// 1. Glossy clearcoat team-orange sphere (linear base 0.90, 0.32, 0.02)
const teamOrangeColor = new THREE.Color().setRGB(0.90, 0.32, 0.02);
const orangeMat = new THREE.MeshPhysicalMaterial({
  color: teamOrangeColor,
  metalness: 0.06,
  roughness: 0.36,
  clearcoat: 1.0,
  clearcoatRoughness: 0.04,
  envMapIntensity: 1.0,
});
addSphere(-2.05, 0.0, orangeMat, 'sphere_team_orange');

// 2. Mirror chrome sphere (center hero: pure sky & ground bounce reflection verification)
const chromeMat = new THREE.MeshPhysicalMaterial({
  color: 0xffffff,
  metalness: 1.0,
  roughness: 0.015,
  envMapIntensity: 1.0,
});
addSphere(0.0, 0.0, chromeMat, 'sphere_chrome');

// 3. Rough mid-grey diffuse calibration sphere (sun key vs sky fill vs ground bounce)
const roughGreyMat = new THREE.MeshStandardMaterial({
  color: new THREE.Color().setRGB(0.36, 0.36, 0.36),
  metalness: 0.0,
  roughness: 0.88,
  envMapIntensity: 1.0,
});
addSphere(2.05, 0.0, roughGreyMat, 'sphere_rough_grey');

// ---------------------------------------------------------------------------
// Directional sun light + gentle hemisphere ambient fill
// ---------------------------------------------------------------------------
const sunLight = new THREE.DirectionalLight(0xffffff, 3.5);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(2048, 2048);
sunLight.shadow.camera.near = 2;
sunLight.shadow.camera.far = 90;
sunLight.shadow.camera.left = -7.5;
sunLight.shadow.camera.right = 7.5;
sunLight.shadow.camera.top = 7.5;
sunLight.shadow.camera.bottom = -7.5;
sunLight.shadow.bias = -0.0004;
sunLight.shadow.normalBias = 0.02;
scene.add(sunLight);
scene.add(sunLight.target);

const hemiLight = new THREE.HemisphereLight(0x88a8d8, 0x33382e, 0.20);
scene.add(hemiLight);

// ---------------------------------------------------------------------------
// Sky initialization & sync
// ---------------------------------------------------------------------------
let sky = null;

function syncLightingFromSky() {
  if (!sky) return;
  const SUN_DIST = 40;
  sunLight.target.position.set(0, 0, 0);
  sunLight.position.copy(sunLight.target.position).addScaledVector(sky.sun.direction, SUN_DIST);
  sunLight.target.updateMatrixWorld();
  sunLight.color.copy(sky.sun.color);
  // Subtle lightning flash pulse on directional key during storm flashes
  sunLight.intensity = sky.sun.intensity + sky.lightningFlash * 2.2;

  hemiLight.color.copy(sky.ambient.skyColor);
  hemiLight.groundColor.copy(sky.ambient.groundColor);
  hemiLight.intensity = sky.ambient.intensity * 0.35;

  if (scene.fog) {
    scene.fog.color.copy(sky.fog.color);
    scene.fog.density = sky.fog.density;
  }
  renderer.toneMappingExposure = sky.exposure;
}

function renderOnce() {
  renderer.render(scene, camera);
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderOnce();
});

async function init() {
  sky = await createSky({
    renderer,
    scene,
    preset: initialPreset,
    quality,
  });
  if (Math.abs(initialYawDeg) > 1e-4) {
    sky.setRotation(THREE.MathUtils.degToRad(initialYawDeg));
  }
  syncLightingFromSky();
  renderOnce();

  window.__dev = {
    cam(pos, look, fov = 60) {
      if (Array.isArray(pos) && pos.length >= 3) {
        camera.position.set(pos[0], pos[1], pos[2]);
      }
      if (fov != null && Number.isFinite(Number(fov))) {
        camera.fov = Number(fov);
        camera.updateProjectionMatrix();
      }
      if (Array.isArray(look) && look.length >= 3) {
        camera.lookAt(look[0], look[1], look[2]);
      }
      camera.updateMatrixWorld();
      renderOnce();
    },
    async preset(name) {
      await sky.setPreset(name);
      syncLightingFromSky();
      renderOnce();
      return sky.preset;
    },
    async blendTo(name, seconds = 2.0) {
      await sky.blendTo(name, seconds);
      syncLightingFromSky();
      renderOnce();
      return { from: sky.preset, to: sky.targetPreset, progress: sky.blendProgress };
    },
    step(dt = 0.5) {
      sky.update(dt, camera);
      syncLightingFromSky();
      renderOnce();
      return { preset: sky.preset, targetPreset: sky.targetPreset, progress: sky.blendProgress };
    },
    yaw(deg = 0) {
      sky.setRotation(THREE.MathUtils.degToRad(Number(deg) || 0));
      syncLightingFromSky();
      renderOnce();
      return THREE.MathUtils.radToDeg(sky.rotation);
    },
    presets: SKY_PRESETS,
    sky,
  };

  window.__stats = () => ({
    preset: sky.preset,
    targetPreset: sky.targetPreset,
    nightFactor: Number((sky.nightFactor || 0).toFixed(3)),
    blendProgress: Number(sky.blendProgress.toFixed(3)),
    sunDir: sky.sun.direction.toArray().map((v) => Number(v.toFixed(4))),
    sunIntensity: Number(sky.sun.intensity.toFixed(2)),
    exposure: Number(sky.exposure.toFixed(3)),
    yawDeg: Number(THREE.MathUtils.radToDeg(sky.rotation).toFixed(2)),
    calls: renderer.info.render.calls,
  });

  window.__ready = true;
}

init().catch((err) => {
  console.error('[dev/sky] init failed', err);
});
