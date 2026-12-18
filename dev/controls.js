// F1 steering wheel & cockpit controls look-dev harness.
// Mounts the steering wheel at its real car-frame location (0, 0.602, 0.632) tilted 0.22 rad
// under realistic outdoor afternoon sunlight & PMREM sky reflections, starting at the exact
// cockpit driver eye (0, 0.722, 0.205) FOV 74 deg.
//
// Exposes:
//   window.__ready = true (once GLBs, sky, fonts, and first render complete)
//   window.__dev = { cam(pos, look, fov), steer(rad), leds(rpm, opts), press(name, on),
//                    shift(dir), clutch(l, r), rotary(i, pos), display(patch),
//                    showControls(on), stats() }

import * as THREE from 'three';
import { createMaterials } from '../js/drive/cockpit/materials.js';
import { createLabels, createDisplay, fontsReady } from '../js/drive/cockpit/labels.js';
import { buildWheel } from '../js/drive/cockpit/wheel.js';

const WHEEL_POS = [0, 0.602, 0.632];
const WHEEL_TILT = 0.22;
const EYE_POS = [0, 0.722, 0.205];
const EYE_LOOK = [0, 0.598, 0.632];
const EYE_FOV = 74;

const Q = new URLSearchParams(location.search);
const quality = ['low', 'med', 'high'].includes(Q.get('quality')) ? Q.get('quality') : 'high';
const showHud = Q.get('hud') === '1';

const renderer = new THREE.WebGLRenderer({
  antialias: true,
  powerPreference: 'high-performance',
  preserveDrawingBuffer: true,
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight, false);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.06;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = quality !== 'low';
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(EYE_FOV, window.innerWidth / window.innerHeight, 0.02, 200);
const hudEl = document.getElementById('hud');
if (showHud && hudEl) hudEl.style.display = 'block';

window.addEventListener('resize', () => {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderOnce();
});

// ---- Procedural outdoor afternoon HDR PMREM environment + sky dome
function buildOutdoorHdrTexture(sunDir) {
  const W = 512, H = 256;
  const data = new Float32Array(W * H * 4);
  const sd = sunDir.clone().normalize();

  for (let y = 0; y < H; y++) {
    const v = (y + 0.5) / H;
    const phi = (v - 0.5) * Math.PI;
    const dy = Math.sin(phi), cr = Math.cos(phi);
    for (let x = 0; x < W; x++) {
      const u = (x + 0.5) / W;
      const theta = (u - 0.5) * Math.PI * 2;
      const dx = Math.cos(theta) * cr;
      const dz = Math.sin(theta) * cr;
      const sdot = Math.max(-1, Math.min(1, dx * sd.x + dy * sd.y + dz * sd.z));

      let r, g, b;
      if (dy >= 0) {
        const elev = Math.pow(dy, 0.55);
        r = 0.14 + (0.48 - 0.14) * (1 - elev);
        g = 0.32 + (0.68 - 0.32) * (1 - elev);
        b = 0.78 + (0.98 - 0.78) * (1 - elev);
        // Horizon scatter
        const hz = Math.pow(1 - Math.min(1, dy * 4.5), 2.5);
        r += hz * 0.28; g += hz * 0.24; b += hz * 0.16;
        // Soft cloud reflection ribbons for clearcoat & metal highlights
        const cBand = Math.sin(theta * 3.0 + dy * 7.0) * Math.cos(theta * 5.0 - dy * 4.0);
        const cloud = Math.max(0, cBand - 0.25) * (1 - Math.abs(dy - 0.38) * 1.8);
        if (cloud > 0) {
          r += cloud * 0.85; g += cloud * 0.88; b += cloud * 0.92;
        }
        // Sun lobe + crisp specular disk
        const mie = Math.pow(Math.max(0, sdot), 10) * 0.45 + Math.pow(Math.max(0, sdot), 90) * 4.2;
        const disk = sdot > 0.996 ? 18.0 : 0.0;
        r += (mie + disk) * 1.05;
        g += (mie + disk) * 0.96;
        b += (mie + disk) * 0.82;
      } else {
        // Dark cockpit tub interior & warm track bounce below horizon
        const d = Math.min(1, -dy * 3.5);
        r = 0.22 * (1 - d) + 0.055 * d;
        g = 0.23 * (1 - d) + 0.058 * d;
        b = 0.25 * (1 - d) + 0.068 * d;
      }

      const idx = (y * W + x) * 4;
      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
      data[idx + 3] = 1.0;
    }
  }
  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.FloatType);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.LinearSRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function setupOutdoorLighting() {
  // Sun over driver's right-rear shoulder casting crisp sculpted daylight onto wheel face & cockpit
  const sunDir = new THREE.Vector3(-0.52, 0.72, -0.46).normalize();
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const hdrTex = buildOutdoorHdrTexture(sunDir);
  const envRT = pmrem.fromEquirectangular(hdrTex);
  scene.environment = envRT.texture;
  hdrTex.dispose();
  pmrem.dispose();

  // Load real outdoor sky backdrop texture when available, falling back to clean gradient background
  scene.background = new THREE.Color(0x1b2430);
  const bgLoader = new THREE.TextureLoader();
  bgLoader.load(
    new URL('../assets/sky/partly_cloudy_bg.webp', import.meta.url).href,
    (tex) => {
      tex.mapping = THREE.EquirectangularReflectionMapping;
      tex.colorSpace = THREE.SRGBColorSpace;
      scene.background = tex;
      scene.backgroundIntensity = 0.85;
      renderOnce();
    },
    undefined,
    () => { /* keep dark studio fallback */ },
  );

  // Main directional sun with tight high-res shadow frustum centered on steering wheel & dash
  const sun = new THREE.DirectionalLight(0xfff5e4, 2.85);
  sun.position.set(sunDir.x * 4.5, 0.60 + sunDir.y * 4.5, 0.63 + sunDir.z * 4.5);
  sun.target.position.set(0, 0.58, 0.68);
  sun.castShadow = quality !== 'low';
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.near = 2.0;
  sun.shadow.camera.far = 9.0;
  const fr = 0.55;
  sun.shadow.camera.left = -fr;
  sun.shadow.camera.right = fr;
  sun.shadow.camera.top = fr;
  sun.shadow.camera.bottom = -fr;
  sun.shadow.bias = -0.00025;
  sun.shadow.normalBias = 0.0018;
  scene.add(sun, sun.target);

  // Sky hemisphere bounce + gentle front-left sky fill + subtle rear rim to sculpt paddles & QR hub
  const hemi = new THREE.HemisphereLight(0x9ec4f2, 0x24262c, 0.78);
  scene.add(hemi);

  const rim = new THREE.DirectionalLight(0xdce8ff, 0.85);
  rim.position.set(1.4, 1.1, 2.2);
  rim.target.position.set(0, 0.58, 0.65);
  scene.add(rim, rim.target);
}

let wheel = null;
let controls = null;
let display = null;
let steerGroup = null;
let animState = {
  steerRad: 0,
  rpm: 0.88,
  flag: null,
  status: null,
  page: {
    speed: 86.4, // 311 km/h
    gear: 7,
    gearText: '7',
    rpm: 0.88,
    delta: -0.248,
    cur: 47.612,
    last: 78.419,
    best: 78.104,
    lap: 14,
    laps: 52,
    pos: 1,
    ers: 0.78,
    ot: false,
    aero: 'straight',
    compound: 'S',
    temps: [94, 96, 91, 93],
    wear: [0.22, 0.24, 0.19, 0.21],
    fuel: 34.8,
    bias: 56.5,
    valid: true,
    limiter: false,
    mode: 'RACE',
    flag: '#2ee06a',
  },
};

function renderOnce() {
  renderer.render(scene, camera);
  if (showHud && hudEl) {
    const info = renderer.info.render;
    hudEl.textContent =
      `wheel=${wheel ? (wheel.tris / 1000).toFixed(1) + 'k' : 'loading'} ` +
      `controls=${controls ? (controls.tris / 1000).toFixed(1) + 'k' : 'none'}\n` +
      `calls=${info.calls} tris=${(info.triangles / 1000).toFixed(1)}k steer=${animState.steerRad.toFixed(2)}rad`;
  }
}

function setCam(pos, look, fov = EYE_FOV) {
  camera.fov = fov;
  camera.updateProjectionMatrix();
  camera.position.set(pos[0], pos[1], pos[2]);
  camera.up.set(0, 1, 0);
  camera.lookAt(look[0], look[1], look[2]);
  camera.updateMatrixWorld(true);
  renderOnce();
}

const FLAG_COLORS = {
  yellow: new THREE.Color(3.2, 2.4, 0.1),
  green:  new THREE.Color(0.1, 3.0, 0.4),
  blue:   new THREE.Color(0.2, 0.6, 4.0),
  red:    new THREE.Color(3.6, 0.1, 0.08),
};

async function init() {
  await fontsReady();
  setupOutdoorLighting();

  const aniso = Math.min(16, renderer.capabilities.getMaxAnisotropy());
  const mats = createMaterials({ quality, anisotropy: aniso });
  const labels = createLabels({ anisotropy: aniso });
  display = createDisplay({ anisotropy: aniso });

  // Mount steering wheel at its exact car-frame mounting point & tilt
  steerGroup = new THREE.Group();
  steerGroup.name = 'drive-steer';
  steerGroup.position.fromArray(WHEEL_POS);
  steerGroup.rotation.order = 'XZY';
  steerGroup.rotation.x = WHEEL_TILT;
  scene.add(steerGroup);

  wheel = await buildWheel({ mats, labels, display, quality });
  steerGroup.add(wheel.group);

  // Load cockpit_controls.glb automatically when js/drive/cockpit/controls.js is present
  try {
    const mod = await import('../js/drive/cockpit/controls.js');
    if (mod && typeof mod.buildControls === 'function') {
      controls = await mod.buildControls({ mats, quality });
      scene.add(controls.group);
    }
  } catch (_err) {
    // controls.js arrives in Milestone 3
  }

  // Initial rich telemetry page & shift lights
  display.draw(animState.page);
  wheel.setLeds(animState.rpm, { time: 0.25, flag: FLAG_COLORS.green, status: FLAG_COLORS.blue });

  // Default cockpit driver eye camera
  setCam(EYE_POS, EYE_LOOK, EYE_FOV);

  window.__dev = {
    cam: (pos, look, fov = EYE_FOV) => setCam(pos, look, fov),
    steer: (rad = 0) => {
      animState.steerRad = rad;
      steerGroup.rotation.z = -rad;
      if (controls) controls.update(0, { angle: rad, bias: animState.page.bias });
      renderOnce();
    },
    leds: (rpm = 0.88, opts = {}) => {
      animState.rpm = rpm;
      const resolveCol = (c) => (typeof c === 'string' ? FLAG_COLORS[c] || new THREE.Color(c) : c);
      wheel.setLeds(rpm, {
        time: opts.time ?? 0.25,
        flag: opts.flag ? resolveCol(opts.flag) : null,
        status: opts.status ? resolveCol(opts.status) : null,
      });
      if (controls) {
        controls.update(0, {
          angle: animState.steerRad,
          flag: typeof opts.flag === 'string' ? opts.flag : 'green',
          bias: animState.page.bias,
          body: { ers: animState.page.ers, limiter: rpm > 0.98, overtakeActive: !!animState.page.ot },
        });
      }
      animState.page.rpm = rpm;
      animState.page.limiter = rpm > 0.98;
      display.draw(animState.page);
      renderOnce();
    },
    press: (name, on = true) => {
      const ok = wheel.press(name, on);
      renderOnce();
      return ok;
    },
    shift: (dir = 0) => {
      wheel.shift(dir);
      renderOnce();
    },
    clutch: (l = 0, r = l) => {
      wheel.setClutch(l, r);
      renderOnce();
    },
    rotary: (i, pos) => {
      const ok = wheel.setRotary(i, pos);
      renderOnce();
      return ok;
    },
    display: (patch = {}) => {
      Object.assign(animState.page, patch);
      display.draw(animState.page);
      renderOnce();
    },
    showControls: (on = true) => {
      if (controls) controls.group.visible = !!on;
      renderOnce();
    },
    showWheel: (on = true) => {
      if (steerGroup) steerGroup.visible = !!on;
      renderOnce();
    },
    pedals: (throttle = 0, brake = 0, bias = 56.5) => {
      if (controls) controls.update(0, { angle: animState.steerRad, throttle, brake, bias });
      renderOnce();
    },
    stats: () => ({
      wheelTris: wheel.tris,
      controlsTris: controls ? controls.tris : 0,
      gripL: wheel.grip.L.toArray(),
      gripR: wheel.grip.R.toArray(),
      calls: renderer.info.render.calls,
    }),
  };

  window.__stats = window.__dev.stats;
  renderOnce();
  window.__ready = true;
}

init().catch((err) => {
  console.error('[dev/controls] init failed:', err);
  window.__error = String(err);
});
