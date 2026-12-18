// Cockpit & Driver review harness: mounts tub, wheel, controls, and IK driver in car frame (+Z fwd, +X left, +Y up).
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createMaterials } from '../js/drive/cockpit/materials.js';
import { createLabels, createDisplay, fontsReady } from '../js/drive/cockpit/labels.js';
import { buildWheel } from '../js/drive/cockpit/wheel.js';
import { buildTub } from '../js/drive/cockpit/tub.js';
import { buildDriver } from '../js/drive/cockpit/driver.js';
import { WHEEL_TILT } from '../js/drive/cockpit/index.js';

const params = new URLSearchParams(location.search);
const showHud = params.has('hud');
const teamColor = params.get('color') || '#dc0000';
const teamId = params.get('team') || 'ferrari';
const driverId = params.get('driver') || 'leclerc';

const TEAM = { id: teamId, name: teamId.toUpperCase(), color: teamColor, secondary: '#ffffff' };
const DRIVER = {
  id: driverId,
  code: driverId.slice(0, 3).toUpperCase(),
  num: '16',
  team: teamId,
  helmet: { base: teamColor, accent: '#ffffff', accent2: '#14161a' },
};

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9cb3cb);

const pmrem = new THREE.PMREMGenerator(renderer);
const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environment = envTex;
pmrem.dispose();

// Afternoon trackside lighting: warm directional sun + cool sky hemisphere + subtle fill.
const sun = new THREE.DirectionalLight(0xfff5e4, 2.8);
sun.position.set(2.4, 4.2, -1.6);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.near = 0.5;
sun.shadow.camera.far = 12;
const d = 1.6;
sun.shadow.camera.left = -d;
sun.shadow.camera.right = d;
sun.shadow.camera.top = d;
sun.shadow.camera.bottom = -d;
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.008;
scene.add(sun);

const hemi = new THREE.HemisphereLight(0xb8d4f4, 0x3b4048, 0.95);
scene.add(hemi);

const fill = new THREE.DirectionalLight(0xcfe0ff, 0.55);
fill.position.set(-2.0, 1.4, 2.2);
scene.add(fill);

// Subtle asphalt reference floor well below the tub.
const floor = new THREE.Mesh(
  new THREE.PlaneGeometry(18, 18),
  new THREE.MeshStandardMaterial({ color: 0x383d44, roughness: 0.92, metalness: 0.02 }),
);
floor.rotation.x = -Math.PI / 2;
floor.position.y = 0.0;
floor.receiveShadow = true;
scene.add(floor);

const camera = new THREE.PerspectiveCamera(74, window.innerWidth / window.innerHeight, 0.025, 120);
camera.position.set(0, 0.722, 0.205);
const orbit = new OrbitControls(camera, renderer.domElement);
orbit.target.set(0, 0.585, 0.632);
orbit.enableDamping = false;
orbit.update();

const hud = document.getElementById('hud');
if (showHud) hud.style.display = 'block';

const root = new THREE.Group();
root.name = 'cockpit-dev-root';
// Place the car far from the world origin with yaw, pitch, and roll so off-origin IK regressions fail loudly.
if (params.get('origin') !== '1') {
  root.position.set(1250.0, 38.5, -870.0);
  root.rotation.set(0.05, 1.85, -0.04);
}
scene.add(root);
root.updateMatrixWorld(true);
// Keep floor & lights aligned with the car frame in the harness.
floor.position.set(0, 0, 0);
root.add(floor);
root.add(sun);
root.add(sun.target);
root.add(fill);

await fontsReady();
const aniso = Math.min(16, renderer.capabilities.getMaxAnisotropy());
const mats = createMaterials({ quality: 'high', team: TEAM, anisotropy: aniso });
const labels = createLabels({ team: TEAM, anisotropy: aniso });
const display = createDisplay({ anisotropy: aniso });

const wheel = await buildWheel({ mats, labels, display, quality: 'high' });
const steer = new THREE.Group();
steer.name = 'drive-steer';
steer.position.set(0, 0.602, 0.632);
steer.rotation.order = 'XZY';
steer.rotation.x = WHEEL_TILT;
steer.add(wheel.group);
root.add(steer);

const carStub = { group: root, chassis: root, team: TEAM, driver: DRIVER, steering: { pos: [0, 0.602, 0.632], tilt: WHEEL_TILT } };
const tub = await buildTub({ mats, labels, quality: 'high', team: TEAM, car: carStub, renderer, mirrorSize: 0 });
root.add(tub.group);

let controls = null;
try {
  const ctlMod = await import('../js/drive/cockpit/controls.js');
  controls = await ctlMod.buildControls({ mats, quality: 'high' });
  root.add(controls.group);
  const standIn = root.getObjectByName('Cockpit_Controls');
  if (standIn) standIn.visible = false;
} catch (_) {
  // Stand-in Cockpit_Controls from cockpit.glb stays visible if controls.js is absent.
}

const driver = await buildDriver({ mats, labels, quality: 'high', team: TEAM, car: carStub, steer, wheel });
root.add(driver.group);

// Race-ready dash readout and shift LEDs.
const page = {
  speed: 82.4, gear: 6, gearText: '6', rpm: 0.89, delta: -0.142, cur: 51.84, last: 84.12, best: 83.98,
  valid: true, lap: 12, laps: 57, pos: 2, ers: 0.78, ot: false, aero: 'corner',
  compound: 'S', temps: [96, 98, 94, 95], wear: [0.16, 0.18, 0.14, 0.15],
  fuel: 42.6, bias: 56.5, limiter: false, mode: 'RACE', flag: '#2ee06a',
};
display.draw(page);
wheel.setLeds(0.89, { time: 0.5, flag: null, status: null });

const state = {
  angle: 0,
  view: 'cockpit',
  time: 0,
  body: { speed: 78, ax: 0, ay: 0, steerAngle: 0, throttle: 0.8, brake: 0, gear: 6, rpm: 0.89 },
};

function applyState() {
  steer.rotation.z = -state.angle;
  state.body.steerAngle = state.angle / 7.2;
  state.body.ay = -state.angle * 11.5;
  if (controls && controls.update) {
    controls.update(1 / 60, { angle: state.angle, body: state.body, time: state.time, flag: 'green' });
  }
  driver.setView(state.view);
  driver.update(1 / 60, { angle: state.angle, body: state.body, view: state.view, time: state.time });
  tub.setView(state.view);
  tub.update(1 / 60, { body: state.body, view: state.view, time: state.time, wet: 0, rain: 0 });
  if (showHud) {
    hud.textContent = `view=${state.view}  steer=${state.angle.toFixed(2)} rad (${(state.angle * 57.2958).toFixed(0)} deg)\ntris: driver=${driver.tris}  tub=${tub.tris}  wheel=${wheel.tris}`;
  }
}

function renderOnce() {
  applyState();
  renderer.render(scene, camera);
}

function setCarLocalCam(pos, look, fov = 74) {
  root.updateMatrixWorld(true);
  const p = new THREE.Vector3(pos[0], pos[1], pos[2]).applyMatrix4(root.matrixWorld);
  const t = new THREE.Vector3(look[0], look[1], look[2]).applyMatrix4(root.matrixWorld);
  camera.fov = fov;
  camera.position.copy(p);
  camera.updateProjectionMatrix();
  orbit.target.copy(t);
  orbit.update();
}

setCarLocalCam([0, 0.722, 0.205], [0, 0.585, 0.632], 74);

window.__dev = {
  cam(pos, look, fov = 74) {
    setCarLocalCam(pos, look, fov);
    renderOnce();
  },
  steer(angleRad) {
    state.angle = Number(angleRad) || 0;
    renderOnce();
  },
  view(name) {
    state.view = name || 'cockpit';
    renderOnce();
  },
  lod(n) {
    if (driver.setLOD) driver.setLOD(n);
    renderOnce();
  },
  shift(dir = 1) {
    driver.event({ type: 'shift', dir });
    renderOnce();
  },
  stats() {
    return { driverTris: driver.tris, tubTris: tub.tris, wheelTris: wheel.tris, controlsTris: controls ? controls.tris : 0 };
  },
};

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderOnce();
});

renderOnce();
function tick() {
  requestAnimationFrame(tick);
  orbit.update();
  renderer.render(scene, camera);
}
tick();
window.__ready = true;
