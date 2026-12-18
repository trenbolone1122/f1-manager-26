// F1 Manager 26 showroom: a self-contained launch studio (own renderer on the given canvas) behind the hub, the livery
// screen and the driver pages. Owner: fm_livery_artist (seeded from F1 26).
// Contract: createShowroom(canvas, { quality }) -> { show({ team: teamVisual, driver, view }), hide(), resize(), start(), stop(), dispose(), ready, pick(clientX, clientY) }
// Views: 'car' (slow orbit, three-quarter), 'side' (profile), 'top' (plan view), 'rear' (from behind: rear wing, diffuser),
// 'onboard' (from the camera above the driver's head: halo front, the body ahead of the cockpit, steering wheel),
//        'helmet' (the driver's helmet on the floor, slow orbit), 'helmet-front' (visor strip and chin bar), 'helmet-side',
//        'helmet-top' (looking down at the crown), 'helmet-rear'. The camera glides between views; car and helmet cross-fade.
// Timing (update 16c): a view change is a timed glide on the wall clock (GLIDE seconds, eased, exact at the end), whatever the
// frame rate; a slow renderer shows fewer steps of the same move, not a longer one. A drag or the wheel ends the glide at once.
// Every showroom car always has its driver seated (body, team suit, gloves on the wheel, helmet, HANS, 6-point belts) in
// every car view before the first frame appears, and 'onboard' never opens before the cockpit rig and driver are attached.
import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { teamById, driverById } from './data/season.js';
import { isCadCarReady, createCar } from './car.js';
import { createHelmet, preloadHelmetAssets, helmetSkinKey, HELMET_DIMS } from './helmet.js';
import { liveryKey, ensureLiveryAssets, preloadLiveryAssets, mixHex, pickCarSlotAtUV, holdHue } from './livery.js';
import { loadVehicleAssets } from './drive/vehicle.js';
import { driverLiveryFor, setSteeringPartner } from './drive/look/livery.js';
import { importWithRetry, loadGLB, loadTextureAsync } from './drive/perf/loaders.js';

const WHEEL_GLB_URL = new URL('../assets/models/parts/steering_wheel.glb', import.meta.url).href;
const WHEEL_PRINT_HIGH_URL = new URL('../assets/textures/controls/wheel_print.png', import.meta.url).href;
const WHEEL_PRINT_LOW_URL = new URL('../assets/textures/controls/wheel_print_1024.png', import.meta.url).href;

const D2R = Math.PI / 180;
const BG = 0x08090c, BG_HEX = '#08090c';
const HERO_HELMET_Y = -HELMET_DIMS.rim;
const WHEEL_TILT = 0.22;
const RETRY_ATTEMPTS = 2;
const RETRY_DELAYS_MS = [350];
const STAGE_STYLE_ID = 'showroom-stage-state-style';

// camera presets per view: orbit target, distance, elevation and azimuth (degrees), field of view, auto motion.
// tall: used instead when the canvas is taller than wide (phone), so the car still fills the frame.
const VIEWS = {
  car: { kind: 'car', target: [0, 0.40, 0.05], dist: 6.7, el: 11, az: 38, fov: 30, spin: 0.10, exp: 1.0, floorEnv: 0.34, elMin: 3, elMax: 70, zoom: [4.5, 12] },
  side: { kind: 'car', target: [0, 0.46, 0.0], dist: 9.4, el: 2.6, az: -90, fov: 24, sway: 7, exp: 1.0, floorEnv: 0.34, elMin: 1, elMax: 70, zoom: [5.5, 14] },
  top: { kind: 'car', target: [0, 0.30, 0.0], dist: 10.6, el: 89.2, az: -90, fov: 24, exp: 0.92, floorEnv: 0.16, elMin: 30, elMax: 89.5, zoom: [6, 16], tall: { az: 180, dist: 13.2 } },
  rear: { kind: 'car', target: [0, 0.52, -0.55], dist: 6.6, el: 9.5, az: 166, fov: 28, sway: 13, exp: 1.0, floorEnv: 0.34, elMin: 3, elMax: 70, zoom: [4.2, 12], tall: { dist: 5.4, az: 178, fov: 30 } },
  // Lift the showroom view over the halo so the deck wordmark clears the hoop while the wheel and hands stay visible.
  onboard: { kind: 'car', target: [0, 0.72, 0.72], dist: 0.875, el: 54, az: 180, fov: 48, sway: 4, exp: 0.95, floorEnv: 0.2, elMin: 14, elMax: 60, zoom: [0.55, 1.15], tall: { dist: 0.96, fov: 54 } },
  'car-wing': { kind: 'car', target: [0, 0.16, 2.47], dist: 3.38, el: 71, az: 0, fov: 25, holdAngle: true, exp: 0.94, floorEnv: 0.18, elMin: 10, elMax: 89, zoom: [1.9, 8], tall: { dist: 4.95 } },
  'car-shoulder': { kind: 'car', target: [-0.47, 0.53, 0.095], dist: 2.65, el: 46, az: -90, fov: 24, holdAngle: true, exp: 0.94, floorEnv: 0.22, elMin: 4, elMax: 89, zoom: [1.25, 7], tall: { dist: 3.72 } },
  'car-deck': { kind: 'car', target: [0, 0.57, 1.04], dist: 2.32, el: 81, az: 180, fov: 23, holdAngle: true, exp: 0.92, floorEnv: 0.17, elMin: 18, elMax: 89, zoom: [1.2, 6], tall: { dist: 2.75 } },
  helmet: { kind: 'helmet', target: [0, 0.128, 0], dist: 0.80, el: 9, az: 42, fov: 30, spin: 0.16, exp: 0.9, floorEnv: 0.26, elMin: 2, elMax: 88, zoom: [0.6, 2.2] },
  // camera behind and above the helmet, like the T-cam, so the crown logo reads upright; it sways instead of spinning
  'helmet-top': { kind: 'helmet', target: [0, 0.17, -0.02], dist: 0.80, el: 66, az: 180, fov: 30, sway: 16, exp: 0.78, floorEnv: 0.07, elMin: 20, elMax: 89, zoom: [0.5, 1.8] },
  'helmet-front': { kind: 'helmet', target: [0, 0.122, 0], dist: 0.80, el: 5, az: 0, fov: 30, sway: 13, exp: 0.9, floorEnv: 0.26, elMin: 2, elMax: 88, zoom: [0.6, 2.2] },
  'helmet-side': { kind: 'helmet', target: [0, 0.122, 0], dist: 0.82, el: 6, az: 90, fov: 30, sway: 12, exp: 0.9, floorEnv: 0.26, elMin: 2, elMax: 88, zoom: [0.6, 2.2] },
  'helmet-rear': { kind: 'helmet', target: [0, 0.122, 0], dist: 0.80, el: 9, az: 180, fov: 30, sway: 13, exp: 0.9, floorEnv: 0.26, elMin: 2, elMax: 88, zoom: [0.6, 2.2] },
  // interactive standing driver studio views (hold angle on release; render on demand; pitch clamped)
  'driver-front': { kind: 'driver', target: [0, 0.96, 0], dist: 5.00, el: 2, az: -6, fov: 25, holdAngle: true, exp: 1.06, floorEnv: 0.24, elMin: -12, elMax: 24, zoom: [1.55, 6.2] },
  'driver-back': { kind: 'driver', target: [0, 0.96, 0], dist: 5.00, el: 2, az: 174, fov: 25, holdAngle: true, exp: 1.06, floorEnv: 0.24, elMin: -12, elMax: 24, zoom: [1.55, 6.2] },
  'driver-torso': { kind: 'driver', target: [0, 1.30, 0], dist: 2.32, el: 2, az: -4, fov: 24, holdAngle: true, exp: 1.06, floorEnv: 0.24, elMin: -14, elMax: 22, zoom: [1.25, 5.6] },
  'driver-legs': { kind: 'driver', target: [0, 0.54, 0], dist: 2.45, el: 4, az: -4, fov: 24, holdAngle: true, exp: 1.06, floorEnv: 0.24, elMin: -10, elMax: 28, zoom: [1.35, 5.6] },
};
export const SHOWROOM_VIEWS = Object.keys(VIEWS);
/** Seconds a glide from one view to the next takes, on any frame rate. */
export const GLIDE = 0.9;
const CAM_KEYS = ['az', 'el', 'dist', 'x', 'y', 'z', 'fov', 'exp'];
const easeInOut = t => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
const TOP_SOFTBOX = 0.34;     // overhead softbox strength in the top view (1 = as in every other view)

/** Pure helper mapping a helmet-local hit point (metres from helmet centre, +Z front, +Y up) to one of the 7 helmet slots. */
export function pickHelmetSlotFromPoint(lx, ly, lz, meshName = '') {
  if (/Helmet_Shell_1|visor/i.test(meshName) || (lz > 0.055 && ly > -0.024 && ly < 0.052 && Math.abs(lx) < 0.12)) {
    return 'helmetVisor';
  }
  if (ly > 0.106 && Math.abs(lx) < 0.072) return 'helmetTop';
  if (lz > 0.112 && Math.abs(lx) < 0.043) return 'helmetFront';
  if (lz < -0.082 && Math.abs(lx) < 0.105) return 'helmetRear';
  if (ly < -0.024 && lz > 0.054) return 'helmetChinSide';
  if (ly < -0.022) return 'helmetLowerSide';
  return 'helmetSide';
}

// Menu-only module loaders (never touch road, nature, props, pit lane, or Rapier; never cache failures)
let _driverModP = null;
function loadDriverModule() {
  if (!_driverModP) {
    _driverModP = importWithRetry('./drive/cockpit/driver.js', import.meta.url, { label: 'driver module' }).catch(err => {
      _driverModP = null;
      throw err;
    });
  }
  return _driverModP;
}
let _onboardModsP = null;
function loadOnboardModules() {
  if (!_onboardModsP) {
    _onboardModsP = Promise.all([
      importWithRetry('./drive/cockpit/labels.js', import.meta.url, { label: 'cockpit labels' }),
      importWithRetry('./drive/cockpit/wheel.js', import.meta.url, { label: 'steering wheel module' }),
      loadDriverModule(),
    ]).then(([lblM, whlM, drvM]) => {
      if (!lblM || !whlM || !drvM) throw new Error('Cockpit module unavailable');
      return { lblM, whlM, drvM };
    }).catch(err => {
      _onboardModsP = null;
      throw err;
    });
  }
  return _onboardModsP;
}
let _driverFigureModP = null;
function loadDriverFigureModule() {
  if (!_driverFigureModP) {
    _driverFigureModP = importWithRetry('./stage/driver-figure.js', import.meta.url, { label: 'standing driver module' }).catch(err => {
      _driverFigureModP = null;
      throw err;
    });
  }
  return _driverFigureModP;
}
function prefersReducedMotion() {
  try {
    return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch (e) {
    return false;
  }
}

function waitMs(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function retryAsync(fn, { attempts = RETRY_ATTEMPTS, delays = RETRY_DELAYS_MS, isCancelled = null } = {}) {
  let lastErr = null;
  for (let i = 0; i < attempts; i++) {
    if (isCancelled && isCancelled()) return null;
    try {
      return await fn(i);
    } catch (err) {
      lastErr = err;
      if (isCancelled && isCancelled()) return null;
      // Avoid multiplying retry loops when loaders.js already exhausted its own fetch/import retries.
      if (err && (err.code === 'ASSET_DOWNLOAD_FAILED' || (err.attempts && err.attempts >= 2))) {
        throw err;
      }
      if (i + 1 < attempts) await waitMs(delays[i] != null ? delays[i] : 400);
    }
  }
  throw lastErr || new Error('Mandatory showroom asset failed to load');
}

function hasMandatoryDriverMeshes(driverRig, compact = false) {
  if (!driverRig || !driverRig.group) return false;
  const g = driverRig.group;
  if (compact) {
    let hasMesh = false;
    g.traverse(o => {
      if (o.isMesh && o.geometry && o.geometry.attributes && o.geometry.attributes.position && o.geometry.attributes.position.count > 0) {
        hasMesh = true;
      }
    });
    return hasMesh;
  }
  const bodyRoot = g.getObjectByName('driver-body-untouched');
  const gearRoot = g.getObjectByName('driver-gear');
  const helmetPivot = g.getObjectByName('driver-helmet-pivot');
  if (!bodyRoot || !gearRoot || !helmetPivot) return false;
  let hasBodyMesh = false;
  bodyRoot.traverse(o => {
    if (o.isMesh && o.geometry && o.geometry.attributes && o.geometry.attributes.position && o.geometry.attributes.position.count > 0) {
      hasBodyMesh = true;
    }
  });
  let hasHelmet = false;
  helmetPivot.traverse(o => {
    if (o.isMesh && o.geometry && o.geometry.attributes && o.geometry.attributes.position && o.geometry.attributes.position.count > 0) {
      hasHelmet = true;
    }
  });
  let hasHans = false, hasBelts = false;
  gearRoot.traverse(o => {
    if (!o.isMesh && !o.isGroup) return;
    if (/HANS/i.test(o.name || '')) hasHans = true;
    if (/Harness|Belt/i.test(o.name || '')) hasBelts = true;
  });
  return hasBodyMesh && hasHelmet && hasHans && hasBelts;
}

function formatLoadReason(err) {
  const raw = err && err.message ? String(err.message) : '';
  if (/wheel/i.test(raw)) return 'Steering wheel model failed to load.';
  if (/driver|cockpit/i.test(raw)) return 'Driver model failed to load.';
  if (/car/i.test(raw)) return 'Car model failed to load.';
  if (/HTTP\s+\d+/i.test(raw) || /fetch|network|download/i.test(raw)) return 'A required 3D model could not be downloaded.';
  return 'Required cockpit and driver models failed to load.';
}

function ensureStageOverlayStyle() {
  if (typeof document === 'undefined' || !document.head) return;
  if (document.getElementById(STAGE_STYLE_ID)) return;
  const st = document.createElement('style');
  st.id = STAGE_STYLE_ID;
  st.textContent = [
    '.sr-stage-state { position: absolute; z-index: 4; display: flex; align-items: center; justify-content: center; pointer-events: none; padding: 16px; box-sizing: border-box; }',
    '.sr-stage-state[hidden] { display: none; }',
    '.sr-stage-box { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 18px 24px; max-width: min(340px, 100%); background: rgba(12, 13, 18, 0.86); border: 1px solid rgba(255, 255, 255, 0.14); border-radius: 8px; text-align: center; color: #f2f4f8; backdrop-filter: blur(4px); }',
    '.sr-stage-box b { font-family: var(--font-display, system-ui, sans-serif); font-size: 16px; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; line-height: 1.2; }',
    '.sr-stage-box small { color: rgba(226, 232, 240, 0.78); font-size: 12px; line-height: 1.35; }',
    '.sr-stage-state[data-mode="error"] .sr-stage-box { border-color: rgba(225, 6, 0, 0.55); }',
  ].join('\n');
  document.head.appendChild(st);
}

/**
 * Launch studio lighting for reflections: dark room, a three-panel overhead softbox, side strips, low rear and front panels.
 * overhead scales the softbox: seen from straight above, every flat panel of the car mirrors it, and at full strength that
 * turns black logos and numbers grey, so the top view uses a dimmer one.
 */
function studioEnvironment(renderer, overhead = 1) {
  const s = new THREE.Scene(), trash = [];
  const add = (geo, color, k, pos, rot) => {
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(k), side: THREE.DoubleSide });
    const m = new THREE.Mesh(geo, mat); if (pos) m.position.set(pos[0], pos[1], pos[2]); if (rot) m.rotation.set(rot[0], rot[1], rot[2]); s.add(m); trash.push(geo, mat); return m;
  };
  add(new THREE.BoxGeometry(44, 22, 44), 0x14161b, 1, [0, 10, 0]);
  add(new THREE.PlaneGeometry(44, 44), 0x07080a, 1, [0, -0.9, 0], [-Math.PI / 2, 0, 0]);
  // overhead softbox in three panels: the gaps draw clean highlight lines along the bodywork
  add(new THREE.PlaneGeometry(4.6, 15), 0xffffff, 10.5 * overhead, [0, 11, 0.5], [Math.PI / 2, 0, 0]);
  add(new THREE.PlaneGeometry(3.2, 15), 0xffffff, 8.5 * overhead, [-4.6, 10.6, 0.5], [Math.PI / 2, 0, 0.10]);
  add(new THREE.PlaneGeometry(3.2, 15), 0xffffff, 8.5 * overhead, [4.6, 10.6, 0.5], [Math.PI / 2, 0, -0.10]);
  // the side strips start 1.6 m above the floor: a strip that reaches the floor mirrors in the flat wing endplates and greys them out
  add(new THREE.PlaneGeometry(2.6, 13), 0xfff2e2, 5.8, [-14, 8.1, 3], [0, Math.PI / 2, 0]);         // warm strip, left
  add(new THREE.PlaneGeometry(2.6, 13), 0xe2eeff, 5.8, [14, 8.1, -3], [0, -Math.PI / 2, 0]);        // cool strip, right
  add(new THREE.PlaneGeometry(20, 1.6), 0xffffff, 3.6, [0, 2.2, -16], [0, 0, 0]);                   // low rear panel
  add(new THREE.PlaneGeometry(20, 1.8), 0xffffff, 2.6, [0, 4.2, 16], [0, Math.PI, 0]);              // front fill
  add(new THREE.PlaneGeometry(1.0, 9), 0xffffff, 4.2, [-9, 5, -12], [0, Math.PI / 4, 0]);           // rear corner kickers
  add(new THREE.PlaneGeometry(1.0, 9), 0xffffff, 4.2, [9, 5, -12], [0, -Math.PI / 4, 0]);
  const pm = new THREE.PMREMGenerator(renderer), rt = pm.fromScene(s, 0.03);
  pm.dispose(); for (const t of trash) t.dispose();
  return rt;
}

/** Radial falloff used to fade the floor into the background. */
function fadeTexture() {
  const N = 256, c = document.createElement('canvas'); c.width = c.height = N; const x = c.getContext('2d');
  const g = x.createRadialGradient(N / 2, N / 2, N * 0.04, N / 2, N / 2, N * 0.5);
  g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.30, 'rgba(255,255,255,0.30)'); g.addColorStop(0.62, 'rgba(255,255,255,0.92)'); g.addColorStop(0.8, 'rgba(255,255,255,1)');
  x.fillStyle = '#000'; x.fillRect(0, 0, N, N); x.fillStyle = g; x.fillRect(0, 0, N, N);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.NoColorSpace; return t;
}
/** Pool of light on the floor under the subject (additive), so the car sits in a lit stage instead of on a black sheet. */
function poolTexture() {
  const N = 256, c = document.createElement('canvas'); c.width = c.height = N; const x = c.getContext('2d');
  const g = x.createRadialGradient(N / 2, N / 2, 0, N / 2, N / 2, N * 0.5);
  g.addColorStop(0, 'rgba(255,255,255,0.55)'); g.addColorStop(0.35, 'rgba(255,255,255,0.26)'); g.addColorStop(0.7, 'rgba(255,255,255,0.06)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = '#000'; x.fillRect(0, 0, N, N); x.fillStyle = g; x.fillRect(0, 0, N, N);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
/** Soft studio contact shadow grounding the CAD car or helmet on both desktop and low/phone tiers. */
function contactShadowTexture() {
  const W = 256, H = 512, c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d');
  x.clearRect(0, 0, W, H);
  // Wide soft underbody oval
  x.save(); x.translate(W / 2, H / 2); x.scale(1, H / W);
  const g1 = x.createRadialGradient(0, 0, W * 0.05, 0, 0, W * 0.48);
  g1.addColorStop(0, 'rgba(0,0,0,0.78)'); g1.addColorStop(0.45, 'rgba(0,0,0,0.52)'); g1.addColorStop(0.78, 'rgba(0,0,0,0.16)'); g1.addColorStop(1, 'rgba(0,0,0,0)');
  x.fillStyle = g1; x.beginPath(); x.arc(0, 0, W * 0.48, 0, Math.PI * 2); x.fill();
  x.restore();
  // Tighter dark core directly beneath plank and wheels
  x.save(); x.translate(W / 2, H / 2); x.scale(0.62, 1.38);
  const g2 = x.createRadialGradient(0, 0, W * 0.04, 0, 0, W * 0.34);
  g2.addColorStop(0, 'rgba(0,0,0,0.55)'); g2.addColorStop(0.65, 'rgba(0,0,0,0.28)'); g2.addColorStop(1, 'rgba(0,0,0,0)');
  x.fillStyle = g2; x.beginPath(); x.arc(0, 0, W * 0.34, 0, Math.PI * 2); x.fill();
  x.restore();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
/** Back wall wash: a soft band of light above the horizon, tinted a little with the team colour. */
function paintBackdrop(canvas, tint) {
  const x = canvas.getContext('2d'), H = canvas.height, W = canvas.width;
  const glow = mixHex('#20242e', tint || '#20242e', 0.045), mid = mixHex('#12141a', tint || '#12141a', 0.02);
  // v = 0 top of the dome, 0.5 the horizon, 1 straight down. The wash starts softly at the horizon and peaks a few degrees above it.
  const g = x.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#050608'); g.addColorStop(0.32, '#07080b'); g.addColorStop(0.42, mid); g.addColorStop(0.47, glow); g.addColorStop(0.49, mixHex(BG_HEX, glow, 0.6)); g.addColorStop(0.503, BG_HEX); g.addColorStop(1, BG_HEX);
  x.fillStyle = g; x.fillRect(0, 0, W, H);
}

// Reusable math scratch for 3D raycast slot picking (zero per-click allocation)
const _raycaster = new THREE.Raycaster();
const _ndc = new THREE.Vector2();
const _vA = new THREE.Vector3(), _vB = new THREE.Vector3(), _vC = new THREE.Vector3();
const _pLocal = new THREE.Vector3(), _bary = new THREE.Vector3();
const _uvA = new THREE.Vector2(), _uvB = new THREE.Vector2(), _uvC = new THREE.Vector2();
const _invMat = new THREE.Matrix4();

function interpolateHitUV(hit, preferAttr) {
  const geo = hit.object && hit.object.geometry;
  const face = hit.face;
  if (!geo || !face || !geo.attributes.position) return null;
  const uvAttr = (preferAttr && geo.attributes[preferAttr]) || geo.attributes.uv2 || geo.attributes.uv1 || geo.attributes.uv;
  if (!uvAttr) return null;
  const pos = geo.attributes.position;
  _vA.fromBufferAttribute(pos, face.a);
  _vB.fromBufferAttribute(pos, face.b);
  _vC.fromBufferAttribute(pos, face.c);
  _invMat.copy(hit.object.matrixWorld).invert();
  _pLocal.copy(hit.point).applyMatrix4(_invMat);
  THREE.Triangle.getBarycoord(_pLocal, _vA, _vB, _vC, _bary);
  if (!Number.isFinite(_bary.x) || !Number.isFinite(_bary.y) || !Number.isFinite(_bary.z)) return null;
  _uvA.fromBufferAttribute(uvAttr, face.a);
  _uvB.fromBufferAttribute(uvAttr, face.b);
  _uvC.fromBufferAttribute(uvAttr, face.c);
  return {
    u: _uvA.x * _bary.x + _uvB.x * _bary.y + _uvC.x * _bary.z,
    v: _uvA.y * _bary.x + _uvB.y * _bary.y + _uvC.y * _bary.z,
  };
}

function isObjectVisible(o) {
  for (let p = o; p; p = p.parent) if (!p.visible) return false;
  return true;
}

function hasAncestorMatching(o, pred) {
  for (let p = o; p; p = p.parent) if (pred(p)) return true;
  return false;
}

/**
 * Creates the showroom on a canvas. Nothing is drawn until start(); show() may be called before start().
 * show({ team, driver, teamId, driverId, view }): team is a team visual (see js/livery.js); ids are a fallback for the real 2026 entry.
 */
export function createShowroom(canvas, { quality = 'high', bootSilent = false, onBootStep = null } = {}) {
  const low = quality === 'low';
  const tCreate = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
  // Avoid per-program gl.getProgramInfoLog / gl.getShaderInfoLog synchronous GPU IPC stalls on first draw (~900 ms).
  renderer.debug.checkShaderErrors = false;
  const isCompact = () => {
    const vw = (typeof window !== 'undefined' && window.innerWidth) || canvas.clientWidth || 1280;
    const vh = (typeof window !== 'undefined' && window.innerHeight) || canvas.clientHeight || 720;
    return low || Math.min(vw, vh) <= 520;
  };
  const carQuality = low ? 'med' : quality, helmetQuality = low ? 'med' : quality;
  renderer.setPixelRatio(Math.min(low ? 1.5 : 2, window.devicePixelRatio || 1));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = !low; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setClearColor(BG, 1);

  const scene = new THREE.Scene(); scene.background = new THREE.Color(BG);
  // Build primary studio environment now; defer the top-view softbox PMREM to idle/on-demand so boot stays lean.
  const envRT = studioEnvironment(renderer, 1);
  let envTop = null;
  function getEnvTop() {
    if (!envTop && !disposed) envTop = studioEnvironment(renderer, TOP_SOFTBOX);
    return envTop || envRT;
  }
  scene.environment = envRT.texture;
  const camera = new THREE.PerspectiveCamera(30, 16 / 9, 0.05, 160);
  const disposables = [];

  // lights: soft key with a shadow, two rims from behind (cool and warm) to draw the silhouette, a little fill
  const key = new THREE.DirectionalLight(0xffffff, 1.55); key.position.set(3.5, 8, 4.5); key.castShadow = !low;
  key.shadow.mapSize.set(low ? 512 : 2048, low ? 512 : 2048); key.shadow.bias = -0.0004; key.shadow.normalBias = 0.02; key.shadow.radius = 5;
  const sc = key.shadow.camera; sc.near = 1; sc.far = 24; sc.left = -4.2; sc.right = 4.2; sc.top = 4.2; sc.bottom = -4.2;
  const rim = new THREE.DirectionalLight(0xbcd4ff, 1.0); rim.position.set(-5, 4, -6);
  const rim2 = new THREE.DirectionalLight(0xffe6cc, 0.55); rim2.position.set(6, 3, -5);
  const fill = new THREE.HemisphereLight(0xffffff, 0x1a1c22, 0.26);
  // two low side fills (the floor bounce of a real studio) so the sidepod undercut and the lower flanks read
  const low1 = new THREE.DirectionalLight(0xf2f5ff, 0.62); low1.position.set(9, -1.1, 5.5);
  const low2 = new THREE.DirectionalLight(0xf2f5ff, 0.62); low2.position.set(-9, -1.1, 5.5);
  scene.add(key, key.target, rim, rim2, fill, low1, low2);

  // back wall wash
  const bdCanvas = document.createElement('canvas'); bdCanvas.width = 4; bdCanvas.height = 512; paintBackdrop(bdCanvas, null);
  const bdTex = new THREE.CanvasTexture(bdCanvas); bdTex.colorSpace = THREE.SRGBColorSpace;
  const bdGeo = new THREE.SphereGeometry(70, 24, 32), bdMat = new THREE.MeshBasicMaterial({ map: bdTex, side: THREE.BackSide, depthWrite: false, toneMapped: false, fog: false });
  const backdrop = new THREE.Mesh(bdGeo, bdMat); backdrop.renderOrder = -10; backdrop.frustumCulled = false; scene.add(backdrop);
  disposables.push(bdGeo, bdMat, bdTex);

  // floor: mirror (not on low) under a dark glossy sheet that also takes the shadow, plus contact shadow and radial edge fade
  const R = 16;
  let mirror = null;
  if (!low) {
    const mg = new THREE.CircleGeometry(R, 48), ms = quality === 'high' ? 1024 : 512;
    mirror = new Reflector(mg, { clipBias: 0.002, textureWidth: ms, textureHeight: ms, color: 0x9499a3 });
    mirror.rotation.x = -Math.PI / 2; mirror.position.y = -0.002; mirror.renderOrder = -5; scene.add(mirror); disposables.push(mg);
    // the backdrop and floor overlays do not belong in the mirror reflection
    const rb = mirror.onBeforeRender;
    mirror.onBeforeRender = function (...a) {
      backdrop.visible = false; pool.visible = false; ring.visible = false; contactShadow.visible = false;
      rb.apply(this, a);
      backdrop.visible = true; pool.visible = true; ring.visible = ringShown; contactShadow.visible = contactVisible;
    };
  }
  const fg = new THREE.CircleGeometry(R, 48), fadeTex = fadeTexture();
  const floorMat = new THREE.MeshStandardMaterial({ color: 0x0b0c0f, roughness: low ? 0.55 : 0.36, metalness: 0.0, transparent: !low, opacity: low ? 1 : 0.76, depthWrite: low, envMapIntensity: 0.5 });
  const floor = new THREE.Mesh(fg, floorMat); floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; floor.renderOrder = 1; floor.frustumCulled = false; scene.add(floor);
  const poolTex = poolTexture(), poolGeo = new THREE.CircleGeometry(1, 48);
  const poolMat = new THREE.MeshBasicMaterial({ map: poolTex, color: 0x2a2f3b, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
  const pool = new THREE.Mesh(poolGeo, poolMat); pool.rotation.x = -Math.PI / 2; pool.position.y = 0.0015; pool.renderOrder = 2; scene.add(pool);
  // soft contact shadow under the subject (especially crisp on phone/low tier where shadowMap is disabled)
  const csTex = contactShadowTexture(), csGeo = new THREE.PlaneGeometry(1, 1);
  const csMat = new THREE.MeshBasicMaterial({ map: csTex, transparent: true, opacity: low ? 0.85 : 0.68, depthWrite: false, toneMapped: false });
  const contactShadow = new THREE.Mesh(csGeo, csMat);
  contactShadow.name = 'contact-shadow';
  contactShadow.rotation.x = -Math.PI / 2; contactShadow.position.y = 0.0024; contactShadow.renderOrder = 2;
  scene.add(contactShadow);
  // turntable line: a hairline of light round the stage in the team colour
  const ringGeo = new THREE.RingGeometry(0.994, 1, 128), ringMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.4, depthWrite: false, toneMapped: false });
  const ring = new THREE.Mesh(ringGeo, ringMat); ring.rotation.x = -Math.PI / 2; ring.position.y = 0.002; ring.renderOrder = 2; scene.add(ring);
  const edgeMat = new THREE.MeshBasicMaterial({ color: BG, alphaMap: fadeTex, transparent: true, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const edge = new THREE.Mesh(fg, edgeMat); edge.rotation.x = -Math.PI / 2; edge.position.y = 0.003; edge.renderOrder = 3; edge.frustumCulled = false; scene.add(edge);
  disposables.push(fg, fadeTex, floorMat, edgeMat, poolTex, poolGeo, poolMat, csTex, csGeo, csMat, ringGeo, ringMat);

  // ---- stage loading / unavailable status overlay (reuses existing .boot-bar styles from css/app.css)
  let stageStateEl = null, stageTitleEl = null, stageNoteEl = null, stageBarEl = null;
  let overlayState = { mode: 'idle', title: '', note: '' };
  function mountStageOverlay() {
    if (stageStateEl || typeof document === 'undefined' || !canvas.parentElement) return;
    ensureStageOverlayStyle();
    const el = document.createElement('div');
    el.className = 'sr-stage-state';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    el.hidden = true;
    const box = document.createElement('div');
    box.className = 'sr-stage-box';
    const title = document.createElement('b');
    const note = document.createElement('small');
    const bar = document.createElement('div');
    bar.className = 'boot-bar';
    bar.appendChild(document.createElement('i'));
    box.appendChild(title);
    box.appendChild(note);
    box.appendChild(bar);
    el.appendChild(box);
    canvas.parentElement.appendChild(el);
    stageStateEl = el;
    stageTitleEl = title;
    stageNoteEl = note;
    stageBarEl = bar;
    syncStageOverlayRect();
  }
  function syncStageOverlayRect() {
    if (!stageStateEl || !canvas.parentElement) return;
    const parent = canvas.parentElement;
    const pr = parent.getBoundingClientRect();
    const cr = canvas.getBoundingClientRect();
    if (cr.width > 1 && cr.height > 1 && pr.width > 1 && pr.height > 1) {
      stageStateEl.style.left = `${Math.round(cr.left - pr.left)}px`;
      stageStateEl.style.top = `${Math.round(cr.top - pr.top)}px`;
      stageStateEl.style.width = `${Math.round(cr.width)}px`;
      stageStateEl.style.height = `${Math.round(cr.height)}px`;
      stageStateEl.style.right = 'auto';
      stageStateEl.style.bottom = 'auto';
    } else {
      stageStateEl.style.left = '0';
      stageStateEl.style.top = '0';
      stageStateEl.style.width = '100%';
      stageStateEl.style.height = '100%';
      stageStateEl.style.right = 'auto';
      stageStateEl.style.bottom = 'auto';
    }
  }
  let silentOverlay = !!bootSilent;
  let bootStepCb = typeof onBootStep === 'function' ? onBootStep : null;
  function notifyBootStep(step, detail = null) {
    if (typeof bootStepCb === 'function') {
      try { bootStepCb(step, detail); } catch (_) { /* ignore listener error */ }
    }
  }
  function yieldBootPaint() {
    if (!bootStepCb) return Promise.resolve();
    return new Promise((resolve) => {
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => resolve());
      else setTimeout(resolve, 0);
    });
  }
  notifyBootStep('env-ready');
  function setOverlay(mode, title = '', note = '') {
    overlayState = { mode, title, note };
    if (mode === 'idle' || (silentOverlay && mode === 'loading')) {
      if (stageStateEl) {
        stageStateEl.hidden = true;
        delete stageStateEl.dataset.mode;
      }
      return;
    }
    mountStageOverlay();
    if (!stageStateEl) return;
    stageStateEl.dataset.mode = mode;
    stageTitleEl.textContent = title;
    stageNoteEl.textContent = note;
    stageNoteEl.hidden = !note;
    stageBarEl.hidden = mode !== 'loading';
    stageStateEl.hidden = false;
    syncStageOverlayRect();
  }

  // ---- state
  let disposed = false, running = false, raf = 0, last = 0, ready = false, pending = null, current = null, currentKey = '', tint = '';
  let buildToken = 0, swapToken = 0, initialReady = false, carCache = null, helmetCache = null, driverCache = null, inFlightCarKey = '';
  let preloadPromise = null, loadingActive = false, lastError = null, firstCarFrameMs = null, requestedView = 'car';
  let compilingShaders = false;
  let view = VIEWS.car, viewName = 'car', swayT = 0, idle = 10, fade = 1, aeroT = 0, built = Promise.resolve(true);
  let frameCount = 0;
  const frameListeners = new Set();
  // camera: cur glides to goal; drag and wheel move the goal
  const cur = { az: view.az, el: view.el, dist: view.dist, x: view.target[0], y: view.target[1], z: view.target[2], fov: view.fov, exp: view.exp };
  const goal = Object.assign({}, cur);
  // a view change in progress: where the camera started and when (wall clock). null when no glide runs.
  let glide = null;
  const clock = () => performance.now();
  const stats = { calls: 0, triangles: 0 };
  let ringOn = 1, ringK = 1, ringShown = true, contactVisible = true;
  const tall = () => camera.aspect < 1;
  const preset = v => (tall() && v.tall) ? Object.assign({}, v, v.tall) : v;
  // keep the subject framed on narrow (portrait) canvases by widening the vertical field of view
  const fitFov = f => {
    const a = camera.aspect;
    if (view.kind === 'driver') {
      return a < 0.72 ? 2 * Math.atan(Math.tan(f * D2R / 2) * Math.min(2.0, 0.72 / a)) / D2R : f;
    }
    return a < 1.7 ? 2 * Math.atan(Math.tan(f * D2R / 2) * Math.min(2.6, 1.7 / a)) / D2R : f;
  };
  const nearAngle = (a, ref) => a + 360 * Math.round((ref - a) / 360);

  function hasSeatedDriver(subject) {
    if (!subject || subject.kind !== 'car' || !subject.car || !subject.car.modelled) return false;
    const ob = subject.onboard;
    return !!(ob && ob.ready && ob.driverVerified && ob.root && ob.root.parent && ob.wheel && ob.wheel.group && ob.driverRig && ob.driverRig.group);
  }

  function syncCarLod() {
    if (!current || current.kind !== 'car' || !current.car || typeof current.car.setLOD !== 'function') return;
    const want = viewName === 'onboard' ? 0 : (isCompact() ? 1 : 0);
    if (current.car.lod !== want) current.car.setLOD(want);
  }

  function ensureSeatedDriverActive(subject) {
    if (!hasSeatedDriver(subject)) return;
    subject.onboard.root.visible = true;
    subject.onboard.driverRig.setView('tcam');
    if (subject.car.setCockpitActive) subject.car.setCockpitActive(true);
  }

  function resolveRequest(req = {}) {
    const teamId = req.teamId || (req.team && req.team.id) || (req.driver && req.driver.team) || (driverById[req.driverId] && driverById[req.driverId].team) || 'ferrari';
    const team = req.team || teamById[teamId] || teamById.ferrari;
    let driver = req.driver || driverById[req.driverId] || (team.drivers && driverById[team.drivers[0]]) || null;
    if (!driver) {
      driver = { id: 'custom-drv', code: String(team.abbr || team.id || 'DRV').slice(0, 3).toUpperCase(), num: 1, name: 'Driver', team: team.id };
    } else if (!driver.team) {
      driver = Object.assign({}, driver, { team: team.id });
    }
    const name = VIEWS[req.view] ? req.view : 'car';
    const kind = VIEWS[name].kind;
    // A helmet-only edit need not change the car atlas or its revision.
    const keyStr = [kind, helmetSkinKey(driver, team), kind === 'helmet' ? '' : liveryKey(team, driver.num)].join('|');
    const col = (team.livery && team.livery.colors && team.livery.colors.base) || team.color || '#ffffff';
    return { team, driver, name, kind, keyStr, col };
  }

  let bootDownloads = null;
  function startBootDownloads() {
    if (!bootDownloads) {
      const wheelPrintUrl = carQuality === 'low' ? WHEEL_PRINT_LOW_URL : WHEEL_PRINT_HIGH_URL;
      const vehicleP = retryAsync(async () => {
        await loadVehicleAssets({ mode: 'showroom', renderer });
        if (!isCadCarReady()) throw new Error('Car model failed to load');
        notifyBootStep('asset-car');
        return true;
      }, { isCancelled: () => disposed });
      const logosP = retryAsync(async () => {
        await preloadLiveryAssets();
        notifyBootStep('asset-logos');
        return true;
      }, { isCancelled: () => disposed });
      const wheelAssetsP = retryAsync(async () => {
        await Promise.all([
          loadGLB(WHEEL_GLB_URL),
          loadTextureAsync(wheelPrintUrl, { srgb: true }),
        ]);
        notifyBootStep('asset-wheel');
        return true;
      }, { isCancelled: () => disposed });
      const modsP = retryAsync(async () => loadOnboardModules(), { isCancelled: () => disposed });
      const driverP = modsP.then(mods => retryAsync(async () => {
        const preloadDrv = isCompact() && typeof mods.drvM.loadExteriorDriverAssets === 'function'
          ? mods.drvM.loadExteriorDriverAssets()
          : mods.drvM.preloadDriverAssets();
        await Promise.all([
          preloadDrv,
          mods.lblM.fontsReady(),
        ]);
        notifyBootStep('asset-driver');
        return mods;
      }, { isCancelled: () => disposed }));
      const allP = Promise.all([vehicleP, logosP, wheelAssetsP, driverP]).then(([, , , mods]) => {
        if (disposed || !mods) return null;
        return { mods };
      }).catch(err => {
        bootDownloads = null;
        preloadPromise = null;
        throw err;
      });
      // Prevent unhandled rejections if a single branch rejects while another is awaited first.
      vehicleP.catch(() => {});
      logosP.catch(() => {});
      wheelAssetsP.catch(() => {});
      modsP.catch(() => {});
      driverP.catch(() => {});
      bootDownloads = { vehicleP, logosP, wheelAssetsP, modsP, driverP, allP };
      preloadPromise = allP;
    }
    return bootDownloads;
  }

  function preloadAllAssets() {
    return startBootDownloads().allP;
  }

  /**
   * Lightweight PBR cockpit/wheel materials for the showroom (skips 12 CPU-baked procedural
   * normal-map tiles in js/drive/cockpit/materials.js, saving ~1.5 s on boot while keeping
   * the wheel's high-res external wheel_print.png face atlas and PBR clearcoat/metal finishes).
   */
  function createShowroomWheelMaterials() {
    const carbon = new THREE.MeshPhysicalMaterial({
      name: 'ck-carbon', color: 0x16181c, roughness: 0.30, metalness: 0.0,
      clearcoat: 1, clearcoatRoughness: 0.07, envMapIntensity: 1.0, specularIntensity: 1,
    });
    const carbonMatte = new THREE.MeshStandardMaterial({
      name: 'ck-carbon-matte', color: 0x1b1d22, roughness: 0.62, metalness: 0.0, envMapIntensity: 0.55,
    });
    const grip = new THREE.MeshStandardMaterial({
      name: 'ck-grip', color: 0x121316, roughness: 0.84, metalness: 0.0, envMapIntensity: 0.5,
    });
    const rubber = new THREE.MeshStandardMaterial({
      name: 'ck-rubber', color: 0x08080a, roughness: 0.82, metalness: 0.0, envMapIntensity: 0.35,
    });
    const plastic = new THREE.MeshStandardMaterial({
      name: 'ck-plastic', color: 0x141519, roughness: 0.48, metalness: 0.0, envMapIntensity: 0.6,
    });
    const metal = new THREE.MeshStandardMaterial({
      name: 'ck-metal', color: 0xbcc2cc, vertexColors: true, roughness: 0.32, metalness: 1.0, envMapIntensity: 1.1,
    });
    const knurl = new THREE.MeshStandardMaterial({
      name: 'ck-knurl', color: 0x525762, vertexColors: true, roughness: 0.45, metalness: 1.0, envMapIntensity: 1.0,
    });
    const fabric = new THREE.MeshStandardMaterial({
      name: 'ck-fabric', color: 0x14161a, roughness: 0.88, metalness: 0.0, envMapIntensity: 0.3,
    });
    const screenGlass = new THREE.MeshPhysicalMaterial({
      name: 'ck-screen', color: 0x020203, roughness: 0.12, metalness: 0,
      clearcoat: 1, clearcoatRoughness: 0.03, emissive: 0xffffff, emissiveIntensity: 1.0, envMapIntensity: 0.9,
    });
    const all = { carbon, carbonMatte, grip, rubber, plastic, metal, knurl, fabric, screenGlass };
    const list = Object.values(all);
    return Object.assign(all, {
      textures: [],
      dispose() { for (const m of list) m.dispose(); },
    });
  }

  async function buildCockpitWheelStage(teamObj, mods, isCancelled) {
    const { lblM, whlM } = mods;
    const aniso = Math.min(16, renderer.capabilities.getMaxAnisotropy());
    const mats = createShowroomWheelMaterials();
    const labels = lblM.createLabels({ team: teamObj, anisotropy: aniso });
    const display = lblM.createDisplay({ anisotropy: aniso });
    notifyBootStep('cockpit-materials');
    await yieldBootPaint();
    if (disposed || (isCancelled && isCancelled())) {
      display && display.dispose && display.dispose();
      labels && labels.dispose && labels.dispose();
      mats && mats.dispose && mats.dispose();
      return null;
    }
    try {
      const wheel = await retryAsync(async () => {
        const w = await whlM.buildWheel({ mats, labels, display, quality: carQuality });
        if (!w || !w.group) throw new Error('Steering wheel model failed to load');
        return w;
      }, { isCancelled });
      if (disposed || (isCancelled && isCancelled())) {
        wheel && wheel.dispose && wheel.dispose();
        display && display.dispose && display.dispose();
        labels && labels.dispose && labels.dispose();
        mats && mats.dispose && mats.dispose();
        return null;
      }
      notifyBootStep('wheel-built');
      await yieldBootPaint();
      return { mats, labels, display, wheel };
    } catch (err) {
      display && display.dispose && display.dispose();
      labels && labels.dispose && labels.dispose();
      mats && mats.dispose && mats.dispose();
      throw err;
    }
  }

  async function buildCockpitRig(car, teamObj, driverObj, mods, isCancelled, prebuiltWheelStage = null) {
    const { drvM } = mods;
    const stage = prebuiltWheelStage || await buildCockpitWheelStage(teamObj, mods, isCancelled);
    if (!stage || disposed || (isCancelled && isCancelled())) {
      if (stage) {
        stage.wheel && stage.wheel.dispose && stage.wheel.dispose();
        stage.display && stage.display.dispose && stage.display.dispose();
        stage.labels && stage.labels.dispose && stage.labels.dispose();
        stage.mats && stage.mats.dispose && stage.mats.dispose();
      }
      return null;
    }
    const { mats, labels, display, wheel } = stage;
    const root = new THREE.Group();
    root.name = 'showroom-onboard-cockpit';
    let driverRig = null, prevDL = null;
    const cleanupPartial = () => {
      if (prevDL && prevDL.release) prevDL.release();
      if (root.parent) root.parent.remove(root);
      driverRig && driverRig.dispose && driverRig.dispose();
      setSteeringPartner(wheel, null);
      wheel && wheel.dispose && wheel.dispose();
      display && display.dispose && display.dispose();
      labels && labels.dispose && labels.dispose();
      mats && mats.dispose && mats.dispose();
    };
    try {
      const steer = new THREE.Group();
      steer.name = 'showroom-steer';
      steer.position.fromArray((car.steering && car.steering.pos) || [0, 0.562, 0.62]);
      steer.rotation.order = 'XZY';
      steer.rotation.x = WHEEL_TILT;
      steer.add(wheel.group);
      setSteeringPartner(wheel, car);
      root.add(steer);

      const compactDriver = isCompact() && typeof drvM.createDriverLOD1 === 'function';
      driverRig = await retryAsync(async () => {
        const rig = compactDriver
          ? await drvM.createDriverLOD1({ team: teamObj, driver: driverObj, quality: 'low', includeBody: true })
          : await drvM.buildDriver({ mats, labels, quality: carQuality, team: teamObj, driver: driverObj, car, steer, wheel });
        if (!hasMandatoryDriverMeshes(rig, compactDriver)) {
          rig && rig.dispose && rig.dispose();
          throw new Error('Driver model failed to load');
        }
        if (typeof rig.setView !== 'function') rig.setView = () => {};
        if (typeof rig.update !== 'function') rig.update = () => {};
        return rig;
      }, { isCancelled });
      if (disposed || (isCancelled && isCancelled())) { cleanupPartial(); return null; }
      notifyBootStep('driver-built');
      await yieldBootPaint();
      if (disposed || (isCancelled && isCancelled())) { cleanupPartial(); return null; }

      root.add(driverRig.group);
      // At car-view distance the seated helmet inside the halo is ~35px across; hero:false (512px)
      // looks identical while saving ~650 ms of CPU helmet synthesis. Standalone Helmet view keeps hero:true.
      const initDL = driverLiveryFor(teamObj, driverObj, { quality: carQuality, player: true, hero: false, renderer });
      prevDL = initDL;
      if (driverRig.group.userData && typeof driverRig.group.userData.setLivery === 'function') {
        driverRig.group.userData.setLivery(initDL);
      }
      await Promise.all([
        driverRig.ready ? Promise.resolve(driverRig.ready) : Promise.resolve(),
        initDL && initDL.ready ? Promise.resolve(initDL.ready) : Promise.resolve(),
      ]);
      if (disposed || (isCancelled && isCancelled())) { cleanupPartial(); return null; }
      if (driverRig.group.userData && typeof driverRig.group.userData.setLivery === 'function') {
        driverRig.group.userData.setLivery(initDL);
      }
      notifyBootStep('driver-livery-done');
      await yieldBootPaint();
      if (disposed || (isCancelled && isCancelled())) { cleanupPartial(); return null; }

      driverRig.setView('tcam');
      driverRig.update(0, { angle: 0, body: { speed: 0, steerAngle: 0, gLat: 0, gLon: 0 }, view: 'tcam', time: 0 });
      display.draw({
        speed: 0, gear: 1, gearText: 'N', rpm: 4200, delta: null, cur: 0, last: null, best: null,
        lap: 1, laps: 58, pos: 1, ers: 1, ot: false, aero: 'corner', compound: 'S',
        temps: [88, 88, 86, 86], wear: [0, 0, 0, 0], fuel: 100, bias: 57, valid: true, limiter: false, mode: 'RACE', flag: '#2ee06a',
      });
      (car.chassis || car.group).add(root);
      root.visible = true;
      if (car.setCockpitActive) car.setCockpitActive(true);

      return {
        root, wheel, steer, driverRig, display, labels, mats,
        ready: true,
        driverVerified: true,
        async prepareLivery(nextTeam, nextDriver) {
          const dl = driverLiveryFor(nextTeam, nextDriver, { quality: carQuality, player: true, hero: false, renderer });
          if (dl && dl.ready) await dl.ready;
          return dl;
        },
        commitLivery(nextDL) {
          if (!nextDL || disposed) return;
          setSteeringPartner(wheel, car);
          if (driverRig.group && driverRig.group.userData && typeof driverRig.group.userData.setLivery === 'function') {
            driverRig.group.userData.setLivery(nextDL);
          }
          if (prevDL && prevDL !== nextDL && prevDL.release) prevDL.release();
          prevDL = nextDL;
        },
        dispose: cleanupPartial,
      };
    } catch (err) {
      cleanupPartial();
      throw err;
    }
  }

  // Lightweight 1x1 shader-pin pool so livery/team material swaps never evict compiled WebGL programs from cache.
  const PIN_TEX_SLOTS = [
    'map', 'alphaMap', 'aoMap', 'bumpMap', 'normalMap', 'roughnessMap', 'metalnessMap',
    'emissiveMap', 'clearcoatMap', 'clearcoatNormalMap', 'clearcoatRoughnessMap',
    'sheenColorMap', 'sheenRoughnessMap', 'specularColorMap', 'specularIntensityMap',
    'iridescenceMap', 'iridescenceThicknessMap',
  ];
  const pinTex = [0, 1, 2, 3].map(ch => {
    const t = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    t.channel = ch;
    t.needsUpdate = true;
    return t;
  });
  const pinGroup = new THREE.Group();
  pinGroup.name = 'showroom-shader-pin';
  const pinnedSigs = new Set();
  const pinBone = new THREE.Bone();
  const pinSkeleton = new THREE.Skeleton([pinBone]);
  disposables.push(...pinTex, pinSkeleton);

  function pinShaderVariants(rootObj) {
    if (!rootObj || disposed) return;
    rootObj.traverse(o => {
      if (!o || !o.isMesh || !o.geometry || !o.material) return;
      const g = o.geometry;
      const attrNames = Object.keys(g.attributes || {}).sort();
      if (!attrNames.includes('position')) return;
      const geoSig = `${o.isSkinnedMesh ? 'S' : 'M'}|${o.castShadow ? 1 : 0}|${o.receiveShadow ? 1 : 0}|${attrNames.join(',')}`;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (let mi = 0; mi < mats.length; mi++) {
        const m = mats[mi];
        if (!m || !m.isMaterial) continue;
        let texSig = '';
        for (let ti = 0; ti < PIN_TEX_SLOTS.length; ti++) {
          const slot = PIN_TEX_SLOTS[ti];
          const t = m[slot];
          if (t) texSig += `${ti}:${t.channel || 0},`;
        }
        const customKey = typeof m.customProgramCacheKey === 'function' ? String(m.customProgramCacheKey() || '') : '';
        const sig = [
          geoSig, m.type, m.transparent ? 1 : 0, (m.alphaTest || 0) > 0 ? 1 : 0,
          m.side, m.vertexColors ? 1 : 0, m.flatShading ? 1 : 0, m.depthWrite ? 1 : 0,
          m.blending, m.toneMapped ? 1 : 0, m.fog ? 1 : 0, m.wireframe ? 1 : 0,
          (m.clearcoat || 0) > 0 ? 1 : 0, (m.sheen || 0) > 0 ? 1 : 0,
          (m.iridescence || 0) > 0 ? 1 : 0, (m.transmission || 0) > 0 ? 1 : 0,
          texSig, customKey,
        ].join('|');
        if (pinnedSigs.has(sig)) continue;
        pinnedSigs.add(sig);
        let pm = null;
        try { pm = m.clone(); } catch (_) { continue; }
        for (let ti = 0; ti < PIN_TEX_SLOTS.length; ti++) {
          const slot = PIN_TEX_SLOTS[ti];
          if (pm[slot]) pm[slot] = pinTex[pm[slot].channel || 0] || pinTex[0];
        }
        const pinGeo = new THREE.BufferGeometry();
        for (let ai = 0; ai < attrNames.length; ai++) {
          const name = attrNames[ai];
          const src = g.attributes[name];
          const sz = src && src.itemSize ? src.itemSize : 3;
          const arr = new Float32Array(3 * sz);
          if (name === 'normal') { for (let v = 0; v < 3; v++) arr[v * sz + 1] = 1; }
          else if (name === 'skinWeight') { for (let v = 0; v < 3; v++) arr[v * sz] = 1; }
          pinGeo.setAttribute(name, new THREE.BufferAttribute(arr, sz));
        }
        const pinMesh = o.isSkinnedMesh ? new THREE.SkinnedMesh(pinGeo, pm) : new THREE.Mesh(pinGeo, pm);
        if (o.isSkinnedMesh) {
          pinMesh.bind(pinSkeleton, new THREE.Matrix4());
        }
        pinMesh.frustumCulled = false;
        pinMesh.castShadow = !!o.castShadow;
        pinMesh.receiveShadow = !!o.receiveShadow;
        pinGroup.add(pinMesh);
        disposables.push(pinGeo, pm);
      }
    });
  }

  function ensureSecondaryPins() {
    // Pre-pin the painted wheel-cover MeshPhysicalMaterial variant (teams like McLaren paint wheel covers while Ferrari uses bare carbon).
    if (!pinnedSigs.has('__painted_wheel_cover__')) {
      pinnedSigs.add('__painted_wheel_cover__');
      const wcGeo = new THREE.BufferGeometry();
      wcGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
      wcGeo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]), 3));
      wcGeo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(6), 2));
      wcGeo.setAttribute('uv2', new THREE.BufferAttribute(new Float32Array(6), 2));
      const wcMat = new THREE.MeshPhysicalMaterial({
        map: pinTex[0],
        color: 0xffffff,
        roughness: 0.30,
        metalness: 0.14,
        clearcoat: 0.72,
        clearcoatRoughness: 0.12,
        envMapIntensity: 0.95,
      });
      const wcMesh = new THREE.Mesh(wcGeo, wcMat);
      wcMesh.frustumCulled = false;
      wcMesh.castShadow = !low;
      wcMesh.receiveShadow = true;
      pinGroup.add(wcMesh);
      disposables.push(wcGeo, wcMat);
    }
    // Pre-pin hero helmet shell variants (gloss, matte, matte+fluo emissive) so helmet/driver swaps link 0 shaders.
    if (!pinnedSigs.has('__driver_helmet_variants__')) {
      pinnedSigs.add('__driver_helmet_variants__');
      const variants = [
        { matte: false, fluo: false },
        { matte: true, fluo: false },
        { matte: true, fluo: true },
        { matte: false, fluo: true },
      ];
      for (const v of variants) {
        const hg = new THREE.BufferGeometry();
        hg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
        hg.setAttribute('normal', new THREE.BufferAttribute(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]), 3));
        hg.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(6), 2));
        const hm = new THREE.MeshPhysicalMaterial({
          map: pinTex[0],
          roughnessMap: pinTex[0],
          metalnessMap: pinTex[0],
          metalness: 1,
          roughness: v.matte ? 0.55 : 0.34,
          clearcoat: v.matte ? 0.0 : 1.0,
          clearcoatRoughness: 0.06,
          specularIntensity: v.fluo ? 0.5 : 0.7,
          envMapIntensity: v.fluo ? 0.5 : (v.matte ? 0.45 : 0.62),
        });
        if (v.fluo) { hm.emissiveMap = pinTex[0]; hm.emissive.setScalar(0.14); }
        holdHue(hm);
        const hMesh = new THREE.Mesh(hg, hm);
        hMesh.frustumCulled = false;
        hMesh.castShadow = !low;
        hMesh.receiveShadow = false;
        pinGroup.add(hMesh);
        disposables.push(hg, hm);
      }
    }
    // Pre-pin SkinnedMesh & Mesh shadow-depth variants (RGBADepthPacking + BackSide/FLIP_SIDED + alphaTest map)
    // so switching to standing driver links 0 shadow-map shaders.
    if (!pinnedSigs.has('__shadow_depth_variants__')) {
      pinnedSigs.add('__shadow_depth_variants__');
      const depthSpecs = [
        { skinned: false, side: THREE.BackSide, map: false, alphaTest: 0 },
        { skinned: true, side: THREE.BackSide, map: false, alphaTest: 0 },
        { skinned: false, side: THREE.BackSide, map: true, alphaTest: 0 },
        { skinned: true, side: THREE.BackSide, map: true, alphaTest: 0 },
        { skinned: false, side: THREE.BackSide, map: true, alphaTest: 0.5 },
        { skinned: true, side: THREE.FrontSide, map: false, alphaTest: 0 },
      ];
      for (const spec of depthSpecs) {
        const dg = new THREE.BufferGeometry();
        dg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
        if (spec.map) dg.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(6), 2));
        if (spec.skinned) {
          dg.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint16Array(12), 4));
          const sw = new Float32Array(12);
          sw[0] = 1; sw[4] = 1; sw[8] = 1;
          dg.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
        }
        const dm = new THREE.MeshDepthMaterial({
          depthPacking: THREE.RGBADepthPacking,
          side: spec.side,
          ...(spec.map ? { map: pinTex[0] } : {}),
          ...(spec.alphaTest > 0 ? { alphaTest: spec.alphaTest } : {}),
        });
        const dMesh = spec.skinned ? new THREE.SkinnedMesh(dg, dm) : new THREE.Mesh(dg, dm);
        if (spec.skinned) dMesh.bind(pinSkeleton, new THREE.Matrix4());
        dMesh.frustumCulled = false;
        dMesh.castShadow = true;
        dMesh.receiveShadow = true;
        pinGroup.add(dMesh);
        disposables.push(dg, dm);
      }
    }
  }

  /**
   * Compiles an object (or the full scene) for BOTH the Reflector mirror renderTarget
   * (matching Reflector.onBeforeRender: shadowMap.autoUpdate = false, renderTarget = mirror RT)
   * and the main screen target using KHR_parallel_shader_compile (renderer.compileAsync).
   */
  async function compileAsyncBothPasses(obj, targetScene = null, { emitBootSteps = false } = {}) {
    if (disposed) return;
    const isWholeScene = obj === scene && !targetScene;
    const runPass = (useMirrorRT) => {
      if (useMirrorRT && (!mirror || typeof mirror.getRenderTarget !== 'function')) return Promise.resolve();
      const prevRT = renderer.getRenderTarget();
      const prevShadowAuto = renderer.shadowMap.autoUpdate;
      const prevMir = mirror ? mirror.visible : false;
      const prevBd = backdrop.visible;
      const prevPool = pool.visible;
      const prevRing = ring.visible;
      const prevCs = contactShadow.visible;
      if (useMirrorRT) {
        mirror.visible = false;
        if (isWholeScene) {
          backdrop.visible = false;
          pool.visible = false;
          ring.visible = false;
          contactShadow.visible = false;
        }
        renderer.shadowMap.autoUpdate = false;
        renderer.setRenderTarget(mirror.getRenderTarget());
      }
      let p;
      try {
        p = typeof renderer.compileAsync === 'function'
          ? renderer.compileAsync(obj, camera, targetScene)
          : (renderer.compile(obj, camera, targetScene), Promise.resolve());
      } finally {
        // compileAsync reads renderTarget synchronously inside this.compile(); restore immediately.
        if (useMirrorRT) {
          renderer.setRenderTarget(prevRT);
          renderer.shadowMap.autoUpdate = prevShadowAuto;
          mirror.visible = prevMir;
          backdrop.visible = prevBd;
          pool.visible = prevPool;
          ring.visible = prevRing;
          contactShadow.visible = prevCs;
        }
      }
      return p;
    };

    if (mirror && typeof mirror.getRenderTarget === 'function') {
      await runPass(true);
      if (disposed) return;
      if (emitBootSteps) {
        notifyBootStep('compile-mirror-done');
        await yieldBootPaint();
      }
    }
    if (disposed) return;
    await runPass(false);
    if (emitBootSteps && !disposed) {
      notifyBootStep('compile-main-done');
      await yieldBootPaint();
    }
  }

  async function warmSubjectShaders(subject, extraSubject = null, { offScene = false, includePins = false } = {}) {
    if (!subject || !subject.object || (subject.shadersWarmed && !includePins) || disposed) return;
    const alreadyWarmed = !!subject.shadersWarmed;
    subject.shadersWarmed = true;
    const extras = (Array.isArray(extraSubject) ? extraSubject : [extraSubject]).filter(ex => ex && ex.object && !ex.shadersWarmed);
    const savedContact = contactShadow.visible;
    const savedRing = ring.visible;
    const savedRingShown = ringShown;
    const savedLod = subject.car ? subject.car.lod : 0;
    const warmupSlots = (subject.car && typeof subject.car.getWarmupSlots === 'function') ? subject.car.getWarmupSlots() : [];
    const slotVis = warmupSlots.map(s => s ? s.visible : false);
    for (let i = 0; i < warmupSlots.length; i++) if (warmupSlots[i]) warmupSlots[i].visible = true;
    if (subject.kind === 'car') ensureSeatedDriverActive(subject);

    if (includePins) {
      pinShaderVariants(subject.object);
      for (const ex of extras) pinShaderVariants(ex.object);
      ensureSecondaryPins();
    }

    if (offScene) {
      // Compile unattached subject(s) off-scene against scene lighting/env while the visible showroom keeps animating.
      try {
        if (!alreadyWarmed) {
          await compileAsyncBothPasses(subject.object, scene);
        }
        for (const ex of extras) {
          if (disposed) break;
          ex.shadersWarmed = true;
          await compileAsyncBothPasses(ex.object, scene);
        }
        if (includePins && !disposed && pinGroup.children.length > 0) {
          await compileAsyncBothPasses(pinGroup, scene);
        }
      } catch (e) {
        console.warn('[showroom] off-scene shader warmup warning', e);
      } finally {
        for (let i = 0; i < warmupSlots.length; i++) if (warmupSlots[i]) warmupSlots[i].visible = slotVis[i];
        if (subject.car && typeof subject.car.setLOD === 'function') subject.car.setLOD(savedLod);
        if (subject.kind === 'car') ensureSeatedDriverActive(subject);
      }
      return;
    }

    const addedExtras = [];
    for (const ex of extras) {
      ex.shadersWarmed = true;
      if (ex.object.parent !== scene) {
        scene.add(ex.object);
        addedExtras.push(ex);
      }
    }
    const addedPin = includePins && pinGroup.children.length > 0 && pinGroup.parent !== scene;
    if (addedPin) scene.add(pinGroup);
    contactShadow.visible = true;
    ring.visible = true;
    ringShown = true;
    compilingShaders = true;
    notifyBootStep('compile-start');
    await yieldBootPaint();
    try {
      await compileAsyncBothPasses(scene, null, { emitBootSteps: true });
      if (!disposed && !bootStepCb) {
        // Non-boot swap warmup render; boot path renders >= 2 complete frames directly in prepareBoot().
        renderer.render(scene, camera);
      }
    } catch (e) {
      console.warn('[showroom] shader warmup warning', e);
    } finally {
      compilingShaders = false;
      if (addedPin && pinGroup.parent === scene) scene.remove(pinGroup);
      for (const ex of addedExtras) {
        if (ex.object && ex.object.parent === scene) scene.remove(ex.object);
      }
      for (let i = 0; i < warmupSlots.length; i++) if (warmupSlots[i]) warmupSlots[i].visible = slotVis[i];
      if (subject.car && typeof subject.car.setLOD === 'function') subject.car.setLOD(savedLod);
      if (subject.kind === 'car') ensureSeatedDriverActive(subject);
      contactShadow.visible = savedContact;
      ring.visible = savedRing;
      ringShown = savedRingShown;
      notifyBootStep('compile-done');
    }
  }

  function attachSubject(subject) {
    if (current === subject) return;
    if (current && current.object && current.object.parent === scene) {
      scene.remove(current.object);
    }
    current = subject;
    if (subject && subject.object && subject.object.parent !== scene) {
      scene.add(subject.object);
    }
  }

  function disposeSubject(subject) {
    if (!subject) return;
    if (subject.object && subject.object.parent === scene) scene.remove(subject.object);
    if (subject.onboard) {
      try { subject.onboard.dispose(); } catch (e) { console.warn('[showroom] onboard dispose failed', e); }
      subject.onboard = null;
    }
    try { subject.dispose && subject.dispose(); } catch (e) { console.warn('[showroom] dispose failed', e); }
  }

  function clearCurrent() {
    buildToken++;
    swapToken++;
    if (carCache) { disposeSubject(carCache); carCache = null; }
    if (helmetCache) { disposeSubject(helmetCache); helmetCache = null; }
    if (driverCache) { disposeSubject(driverCache); driverCache = null; }
    if (current && current !== carCache && current !== helmetCache && current !== driverCache) disposeSubject(current);
    current = null;
    currentKey = '';
    inFlightCarKey = '';
  }

  function setTint(hex) {
    if (hex === tint) return; tint = hex;
    paintBackdrop(bdCanvas, hex); bdTex.needsUpdate = true;
    ringMat.color.set(mixHex(hex || '#ffffff', '#ffffff', 0.25));
    poolMat.color.set(mixHex('#2a2f3b', hex || '#2a2f3b', 0.04));
  }

  function applyCameraView(name, snap, forceGlide = false) {
    const targetName = VIEWS[name] ? name : 'car';
    // Hard invariant: never enter 'onboard' without a verified seated driver and cockpit rig attached.
    if (targetName === 'onboard' && !hasSeatedDriver(current)) {
      requestedView = 'onboard';
      if (loadingActive) {
        setOverlay('loading', 'Loading cockpit and driver', 'Holding current view until the driver is seated.');
      } else if (lastError) {
        setOverlay('error', 'On board view unavailable', `${formatLoadReason(lastError)} Select again to retry.`);
      }
      return false;
    }
    const v = VIEWS[targetName];
    const changed = v !== view;
    view = v;
    viewName = targetName;
    if (changed || snap || forceGlide) {
      const p = preset(v);
      goal.az = snap ? p.az : nearAngle(p.az, cur.az); goal.el = p.el; goal.dist = p.dist; goal.x = p.target[0]; goal.y = p.target[1]; goal.z = p.target[2]; goal.fov = p.fov; goal.exp = p.exp || 1;
      swayT = 0; idle = 10;
      if (snap) { Object.assign(cur, goal); glide = null; }
      else glide = { from: Object.assign({}, cur), t0: clock() };
    }
    const isCar = v.kind === 'car', isDriver = v.kind === 'driver', top = viewName === 'helmet-top';
    if (isDriver) {
      key.color.setHex(0xfff9f0); key.intensity = 1.85; key.position.set(2.6, 4.8, 4.4);
      key.target.position.set(0, 0.92, 0);
      fill.color.setHex(0xeef4ff); fill.groundColor.setHex(0x282d38); fill.intensity = 0.88;
      rim.color.setHex(0xdcebff); rim.intensity = 1.30; rim.position.set(-1.6, 3.6, -4.6);
      rim2.color.setHex(0xfff4e6); rim2.intensity = 1.15; rim2.position.set(2.4, 3.4, -3.8);
      low1.color.setHex(0xcfe0ff); low1.intensity = 0.58; low1.position.set(-4.0, 2.4, 3.0);
      low2.color.setHex(0xfff5e8); low2.intensity = 0.45; low2.position.set(4.2, 2.0, 2.6);
      const s = 1.65; sc.left = -s; sc.right = s; sc.top = s; sc.bottom = -s; sc.near = 1; sc.far = 14; sc.updateProjectionMatrix();
      scene.environment = envRT.texture;
      floorMat.envMapIntensity = v.floorEnv; key.shadow.bias = -0.0003; key.shadow.normalBias = 0.012;
      pool.scale.setScalar(1.9); ring.scale.setScalar(1.15); ringOn = 1;
      contactVisible = true;
      contactShadow.visible = true;
      contactShadow.scale.set(1.15, 0.85, 1);
    } else {
      key.color.setHex(0xffffff); key.intensity = 1.55;
      fill.color.setHex(0xffffff); fill.groundColor.setHex(0x1a1c22); fill.intensity = 0.26;
      rim.color.setHex(0xbcd4ff); rim.intensity = 1.0; rim.position.set(-5, 4, -6);
      rim2.color.setHex(0xffe6cc); rim2.intensity = 0.55; rim2.position.set(6, 3, -5);
      low1.color.setHex(0xf2f5ff); low1.intensity = 0.62; low1.position.set(9, -1.1, 5.5);
      low2.color.setHex(0xf2f5ff); low2.intensity = 0.62; low2.position.set(-9, -1.1, 5.5);
      const hk = viewName === 'helmet-rear' ? [-0.9, 2.4, -1.3] : viewName === 'helmet-side' ? [1.4, 2.4, 0.6] : top ? [-0.7, 2.4, -1.2] : [0.9, 2.4, 1.3];
      const back = viewName === 'rear' || viewName === 'onboard';      // the key light stands behind the car for the views from behind
      if (isCar) key.position.set(back ? -3.0 : 3.5, 8, back ? -4.5 : 4.5); else key.position.set(hk[0], hk[1], hk[2]);
      key.target.position.set(0, isCar ? 0.3 : 0.12, 0);
      const s = isCar ? 4.2 : 0.5; sc.left = -s; sc.right = s; sc.top = s; sc.bottom = -s; sc.near = isCar ? 1 : 0.5; sc.far = isCar ? 24 : 8; sc.updateProjectionMatrix();
      scene.environment = (viewName === 'top' || !isCar ? getEnvTop() : envRT).texture;
      floorMat.envMapIntensity = v.floorEnv; key.shadow.bias = isCar ? -0.0004 : -0.0002; key.shadow.normalBias = isCar ? 0.02 : 0.003;
      pool.scale.setScalar(isCar ? 7.5 : 0.75); ring.scale.setScalar(isCar ? 4.6 : 0.42); ringOn = viewName === 'side' ? 0 : 1;
      contactVisible = viewName !== 'onboard';
      contactShadow.visible = contactVisible;
      if (isCar) contactShadow.scale.set(2.45, 5.95, 1);
      else contactShadow.scale.set(0.36, 0.42, 1);
    }
    syncCarLod();
    if (isCar) ensureSeatedDriverActive(current);
    wake();
    return true;
  }

  async function applyAtomicCarSwap(host, team, driver, keyStr, col, targetView, snap, mySwapToken) {
    // Keep the old car and driver untouched on screen until every texture for the new team/driver is ready.
    const [nextDL] = await Promise.all([
      host.onboard.prepareLivery(team, driver),
      ensureLiveryAssets(team),
    ]);
    if (disposed || mySwapToken !== swapToken) {
      if (nextDL && nextDL.release) nextDL.release();
      return false;
    }
    const wasKind = current && current.kind;
    attachSubject(host);
    // Commit car and hero driver liveries in the same synchronous turn so zero half-built frames can render.
    const carReadyP = Promise.resolve(host.car.setLivery(team, driver));
    host.onboard.commitLivery(nextDL);
    ensureSeatedDriverActive(host);
    host.team = team;
    host.driver = driver;
    currentKey = keyStr;
    setTint(col);
    const kindChanged = wasKind !== 'car';
    fade = 1;
    if (kindChanged) last = clock();
    applyCameraView(targetView, snap || kindChanged);
    await carReadyP;
    if (disposed || mySwapToken !== swapToken) return false;
    host.onboard.commitLivery(nextDL);
    ensureSeatedDriverActive(host);
    lastError = null;
    setOverlay('idle');
    initialReady = true;
    if (!running || kindChanged || snap) frame(clock(), true);
    return true;
  }

  // The standalone preview and the standing suit use the same mould,
  // geometry cache and paint chart. Keep the previous paint visible until
  // all missing partner marks for its replacement have finished loading.
  async function createHelmetSubject(team, driver, isCancelled) {
    const wrap = new THREE.Group();
    wrap.name = 'showroom-helmet-root';
    let helmet = null, skin = '', released = false;
    async function mount(tv, drv, cancelled) {
      const nextSkin = helmetSkinKey(drv, tv);
      if (helmet && skin === nextSkin) return true;
      await Promise.all([preloadHelmetAssets(), ensureLiveryAssets(tv)]);
      if (released || disposed || cancelled()) return false;
      const next = createHelmet(drv, { detail: 'hero', quality: helmetQuality, team: tv });
      try {
        await next.userData.ready;
        if (released || disposed || cancelled()) {
          next.userData.dispose();
          return false;
        }
        next.position.set(0, HERO_HELMET_Y, 0);
        next.traverse(o => {
          if (!o.isMesh) return;
          o.castShadow = !low;
          o.receiveShadow = true;
        });
        wrap.add(next);
      } catch (err) {
        next.userData.dispose();
        throw err;
      }
      if (helmet) helmet.userData.dispose();
      helmet = next;
      skin = nextSkin;
      return true;
    }
    if (!await mount(team, driver, isCancelled)) return null;
    const subject = {
      kind: 'helmet',
      object: wrap,
      team,
      driver,
      shadersWarmed: false,
      async swap(nextTeam, nextDriver, mySwapToken) {
        const tv = nextTeam || subject.team, drv = nextDriver || subject.driver;
        if (!await mount(tv, drv, () => mySwapToken !== swapToken)) return false;
        subject.team = tv;
        subject.driver = drv;
        return true;
      },
      dispose() {
        released = true;
        if (helmet) helmet.userData.dispose();
        helmet = null;
      },
    };
    return subject;
  }

  async function buildCarSubject(team, driver, keyStr, col, targetView, token) {
    const isCancelled = () => disposed || token !== buildToken;
    loadingActive = true;
    inFlightCarKey = keyStr;
    lastError = null;
    if (targetView === 'onboard') {
      setOverlay('loading', 'Loading cockpit and driver', 'Holding current view until the driver is seated.');
    } else if (!current) {
      setOverlay('loading', 'Loading car and driver', 'Preparing cockpit and driver models.');
    } else {
      setOverlay('loading', 'Loading car and driver', 'Holding current view until ready.');
    }

    try {
      const needsCustomLogos = !!(team && team.livery && (team.livery.rev != null || team.livery.slots));
      const dl = startBootDownloads();
      const customLogosP = needsCustomLogos ? ensureLiveryAssets(team) : Promise.resolve();

      // Pipeline Branch A: build cockpit materials + steering wheel as soon as onboard modules & wheel assets arrive,
      // overlapping completely with car GLB/KTX2 decoding, livery logo downloads, and driver_body.glb loading.
      let wheelStage = null;
      const wheelBranchP = Promise.all([dl.modsP, dl.wheelAssetsP]).then(async ([mods]) => {
        if (isCancelled() || !mods) return null;
        wheelStage = await buildCockpitWheelStage(team, mods, isCancelled);
        return wheelStage;
      });
      const disposeWheelStage = () => {
        if (!wheelStage) return;
        const st = wheelStage;
        wheelStage = null;
        st.wheel && st.wheel.dispose && st.wheel.dispose();
        st.display && st.display.dispose && st.display.dispose();
        st.labels && st.labels.dispose && st.labels.dispose();
        st.mats && st.mats.dispose && st.mats.dispose();
      };

      // Pipeline Branch B: build CAD car + hero livery as soon as car GLB & team logos arrive
      // without blocking on driver_body.glb download/parse.
      let car = null;
      const carBranchP = Promise.all([dl.vehicleP, dl.logosP, customLogosP]).then(async () => {
        if (isCancelled()) return null;
        const compact = isCompact();
        // Use crisp 2K player atlas (2048px on desktop, 1024px on compact/low) instead of 4K (64 MB)
        // hero synthesis, cutting synchronous livery paint + first-frame GPU upload by ~1.5 s.
        const builtCar = createCar({
          teamId: team.id,
          driverId: driver && driver.id,
          quality: carQuality,
          team,
          driver,
          player: !low && !compact,
          hero: false,
          includeDriver: false,
          renderer,
        });
        if (!builtCar || !builtCar.modelled) {
          builtCar && builtCar.dispose && builtCar.dispose();
          throw new Error('Car model failed to load');
        }
        builtCar.setLOD(targetView === 'onboard' ? 0 : (compact ? 1 : 0));
        builtCar.setState({ steer: 0.18, speed: 0, aero: 'corner', compound: 'S' });
        if (typeof builtCar.setSunShadow === 'function') builtCar.setSunShadow(!low);
        if (builtCar.setCockpitActive) builtCar.setCockpitActive(true);
        car = builtCar;
        notifyBootStep('car-built');
        await yieldBootPaint();
        return builtCar;
      });

      let preloaded = null;
      try {
        [preloaded] = await Promise.all([dl.allP, wheelBranchP, carBranchP]);
      } catch (err) {
        disposeWheelStage();
        car && car.dispose && car.dispose();
        throw err;
      }
      if (isCancelled() || !preloaded || !preloaded.mods || !car || !wheelStage) {
        disposeWheelStage();
        car && car.dispose && car.dispose();
        if (inFlightCarKey === keyStr) inFlightCarKey = '';
        return false;
      }
      notifyBootStep('assets-done');

      let onboard = null;
      const handedWheelStage = wheelStage;
      wheelStage = null;
      try {
        // Build only what the title/car frame displays (car + seated cockpit driver).
        // Hero helmet & standing driver caches are deferred to idle preloading after reveal.
        const [, ob] = await Promise.all([
          Promise.resolve(car.ready),
          buildCockpitRig(car, team, driver, preloaded.mods, isCancelled, handedWheelStage),
        ]);
        onboard = ob;
      } catch (err) {
        car.dispose && car.dispose();
        throw err;
      }
      if (isCancelled() || !onboard) {
        onboard && onboard.dispose && onboard.dispose();
        car.dispose && car.dispose();
        if (inFlightCarKey === keyStr) inFlightCarKey = '';
        return false;
      }
      notifyBootStep('build-done');

      const subject = {
        kind: 'car',
        object: car.group,
        car,
        team,
        driver,
        onboard,
        shadersWarmed: false,
        dispose: () => car.dispose(),
      };
      if (!hasSeatedDriver(subject)) {
        disposeSubject(subject);
        throw new Error('Driver model failed to load');
      }

      const prevKind = current && current.kind;
      const oldCarCache = carCache;
      carCache = subject;
      attachSubject(subject);
      if (oldCarCache && oldCarCache !== subject) disposeSubject(oldCarCache);
      currentKey = keyStr;
      aeroT = 0;
      setTint(col);
      // Apply the camera view (snapping on initial load or kind switch), then warm car+driver shaders async before revealing.
      const finalView = VIEWS[requestedView] && VIEWS[requestedView].kind === 'car' ? requestedView : targetView;
      const snapCam = !initialReady || prevKind !== 'car';
      applyCameraView(finalView, snapCam);
      await warmSubjectShaders(subject, null, { offScene: false, includePins: false });
      if (isCancelled()) return false;
      fade = 1;
      ringK = ringOn;
      if (snapCam) { Object.assign(cur, goal); glide = null; }
      last = clock();
      initialReady = true;
      lastError = null;
      loadingActive = false;
      if (inFlightCarKey === keyStr) inFlightCarKey = '';
      setOverlay('idle');
      if (firstCarFrameMs == null) firstCarFrameMs = Math.round(clock() - tCreate);
      if (!bootStepCb && (!running || snapCam)) frame(clock(), true);
      return true;
    } catch (err) {
      if (inFlightCarKey === keyStr) inFlightCarKey = '';
      if (isCancelled()) return false;
      loadingActive = false;
      lastError = err;
      console.warn('[showroom] car/driver load failed after retries:', err);
      const reason = formatLoadReason(err);
      if (requestedView === 'onboard') {
        setOverlay('error', 'On board view unavailable', `${reason} Select again to retry.`);
      } else {
        setOverlay('error', 'Showroom unavailable', `${reason} Select a view to retry.`);
      }
      return false;
    }
  }

  async function buildHelmetSubject(team, driver, keyStr, col, targetView, token) {
    const isCancelled = () => disposed || token !== buildToken;
    loadingActive = true;
    lastError = null;
    if (!current) setOverlay('loading', 'Loading helmet', 'Preparing helmet model.');
    try {
      const subject = await createHelmetSubject(team, driver, isCancelled);
      if (isCancelled() || !subject) return false;

      const prevKind = current && current.kind;
      const hadCurrent = !!current;
      // Build and compile completely hidden off-scene while holding the current view visible, then reveal complete.
      await warmSubjectShaders(subject, null, { offScene: hadCurrent });
      if (isCancelled()) {
        disposeSubject(subject);
        return false;
      }
      const oldHelmetCache = helmetCache;
      helmetCache = subject;
      attachSubject(subject);
      if (oldHelmetCache && oldHelmetCache !== subject) disposeSubject(oldHelmetCache);
      currentKey = keyStr;
      setTint(col);
      const finalView = VIEWS[requestedView] && VIEWS[requestedView].kind === 'helmet' ? requestedView : targetView;
      const snapCam = !initialReady || prevKind !== 'helmet';
      applyCameraView(finalView, snapCam);
      fade = hadCurrent && prevKind !== 'helmet' && running && !prefersReducedMotion() ? 0.12 : 1;
      ringK = ringOn;
      if (snapCam) { Object.assign(cur, goal); glide = null; }
      last = clock();
      initialReady = true;
      lastError = null;
      loadingActive = false;
      setOverlay('idle');
      if (!running || snapCam) frame(clock(), true);
      wake();
      return true;
    } catch (err) {
      if (isCancelled()) return false;
      loadingActive = false;
      lastError = err;
      console.warn('[showroom] helmet load failed:', err);
      setOverlay('error', 'Helmet view unavailable', formatLoadReason(err));
      return false;
    }
  }

  async function buildDriverSubject(team, driver, keyStr, col, targetView, token, forceGlide = false) {
    const isCancelled = () => disposed || token !== buildToken;
    loadingActive = true;
    lastError = null;
    if (!current) setOverlay('loading', 'Loading driver', 'Preparing driver suit and helmet.');
    try {
      const drvFigMod = await retryAsync(() => loadDriverFigureModule(), { isCancelled });
      if (isCancelled()) return false;
      const subject = await drvFigMod.createDriverSubject({
        renderer,
        team,
        driver,
        compact: isCompact(),
        isCancelled,
      });
      if (isCancelled() || !subject) return false;
      subject.shadersWarmed = false;

      const prevKind = current && current.kind;
      const hadCurrent = !!current;
      // Build and compile completely hidden off-scene while holding the current view visible, then reveal complete.
      await warmSubjectShaders(subject, null, { offScene: hadCurrent });
      if (isCancelled()) {
        disposeSubject(subject);
        return false;
      }
      const oldDriverCache = driverCache;
      driverCache = subject;
      attachSubject(subject);
      if (oldDriverCache && oldDriverCache !== subject) disposeSubject(oldDriverCache);
      currentKey = keyStr;
      setTint(col);
      const finalView = VIEWS[requestedView] && VIEWS[requestedView].kind === 'driver' ? requestedView : targetView;
      const snapCam = !initialReady || prevKind !== 'driver';
      applyCameraView(finalView, snapCam, forceGlide);
      fade = hadCurrent && prevKind !== 'driver' ? 0.55 : 1;
      ringK = ringOn;
      if (snapCam) { Object.assign(cur, goal); glide = null; }
      last = clock();
      initialReady = true;
      lastError = null;
      loadingActive = false;
      setOverlay('idle');
      if (snapCam) frame(clock(), true);
      wake();
      return true;
    } catch (err) {
      if (isCancelled()) return false;
      loadingActive = false;
      lastError = err;
      console.warn('[showroom] driver load failed:', err);
      setOverlay('error', 'Driver view unavailable', formatLoadReason(err));
      return false;
    }
  }

  function build(req) {
    const { team, driver, name, kind, keyStr, col } = resolveRequest(req);
    const forceGlide = !!(req && req.forceGlide);
    requestedView = name;

    if (kind === 'car') {
      // Reuse the cached complete car+driver rig if we already have one built (atomic livery swap, zero empty cockpit).
      if (hasSeatedDriver(carCache)) {
        const mySwap = ++swapToken;
        buildToken++;
        const sameIdentity = current === carCache && keyStr === currentKey;
        if (sameIdentity) {
          setTint(col);
          applyCameraView(name, false, forceGlide);
          ensureSeatedDriverActive(carCache);
          setOverlay('idle');
          wake();
          built = Promise.resolve(true);
          return built;
        }
        built = applyAtomicCarSwap(carCache, team, driver, keyStr, col, name, false, mySwap);
        return built;
      }
      // If the exact same car+driver build is already in flight, keep it running and hold the current view with loading state.
      if (loadingActive && inFlightCarKey === keyStr) {
        if (name === 'onboard') {
          setOverlay('loading', 'Loading cockpit and driver', 'Holding current view until the driver is seated.');
        }
        return built;
      }
      // Build full CAD car + steering wheel + seated driver off-scene, holding whatever is currently shown.
      const token = ++buildToken;
      swapToken++;
      built = buildCarSubject(team, driver, keyStr, col, name, token);
      return built;
    }

    if (kind === 'driver') {
      const compactNow = isCompact();
      if (driverCache && driverCache.kind === 'driver' && driverCache.isPhone === compactNow && typeof driverCache.swap === 'function') {
        const mySwap = ++swapToken;
        buildToken++;
        const prevKind = current && current.kind;
        const sameIdentity = current === driverCache && keyStr === currentKey;
        if (sameIdentity) {
          setTint(col);
          applyCameraView(name, false, forceGlide);
          setOverlay('idle');
          wake();
          built = Promise.resolve(true);
          return built;
        }
        built = driverCache.swap(team, driver, () => disposed || mySwap !== swapToken).then(async ok => {
          if (!ok || disposed || mySwap !== swapToken) return false;
          const kindChanged = prevKind !== 'driver';
          if (!driverCache.shadersWarmed) {
            await warmSubjectShaders(driverCache, null, { offScene: !!current });
            if (disposed || mySwap !== swapToken) return false;
          }
          attachSubject(driverCache);
          currentKey = keyStr;
          setTint(col);
          applyCameraView(name, kindChanged, forceGlide);
          fade = kindChanged && prevKind ? 0.55 : 1;
          ringK = ringOn;
          if (kindChanged) { Object.assign(cur, goal); glide = null; last = clock(); }
          setOverlay('idle');
          initialReady = true;
          if (kindChanged) frame(clock(), true);
          wake();
          return true;
        });
        return built;
      }
      const token = ++buildToken;
      swapToken++;
      built = buildDriverSubject(team, driver, keyStr, col, name, token, forceGlide);
      return built;
    }

    // Helmet kind
    if (helmetCache && helmetCache.kind === 'helmet' && typeof helmetCache.swap === 'function') {
      const mySwap = ++swapToken;
      buildToken++;
      const prevKind = current && current.kind;
      const sameIdentity = current === helmetCache && keyStr === currentKey;
      if (sameIdentity) {
        setTint(col);
        applyCameraView(name, false, forceGlide);
        setOverlay('idle');
        wake();
        built = Promise.resolve(true);
        return built;
      }
      built = helmetCache.swap(team, driver, mySwap).then(async ok => {
        if (!ok || disposed || mySwap !== swapToken) return false;
        const kindChanged = prevKind !== 'helmet';
        if (!helmetCache.shadersWarmed) {
          await warmSubjectShaders(helmetCache, null, { offScene: !!current });
          if (disposed || mySwap !== swapToken) return false;
        }
        attachSubject(helmetCache);
        currentKey = keyStr;
        setTint(col);
        applyCameraView(name, kindChanged, forceGlide);
        fade = kindChanged && prevKind && running && !prefersReducedMotion() ? 0.12 : 1;
        ringK = ringOn;
        if (kindChanged) { Object.assign(cur, goal); glide = null; last = clock(); }
        setOverlay('idle');
        initialReady = true;
        if (kindChanged) frame(clock(), true);
        wake();
        return true;
      });
      return built;
    }

    const token = ++buildToken;
    swapToken++;
    built = buildHelmetSubject(team, driver, keyStr, col, name, token);
    return built;
  }

  function show(req = {}) {
    if (disposed) return;
    const next = Object.assign({ view: 'car' }, req);
    requestedView = VIEWS[next.view] ? next.view : 'car';
    pending = next;
    if (!ready) {
      // Initial preload still running: never move to 'onboard' or draw an empty tub; show loading state.
      if (requestedView === 'onboard') {
        setOverlay('loading', 'Loading cockpit and driver', 'Holding current view until the driver is seated.');
      } else if (VIEWS[requestedView] && VIEWS[requestedView].kind === 'driver') {
        setOverlay('loading', 'Loading driver', 'Preparing driver suit and helmet.');
      } else {
        setOverlay('loading', 'Loading car and driver', 'Preparing cockpit and driver models.');
      }
      return;
    }
    const r = pending;
    pending = null;
    try {
      build(r);
    } catch (e) {
      console.warn('[showroom] show failed', e);
    }
    if (initialReady) wake();
  }

  function resize() {
    if (disposed) return;
    const p = canvas.parentElement;
    const w = Math.max(1, canvas.clientWidth || (p && p.clientWidth) || canvas.width || 1), h = Math.max(1, canvas.clientHeight || (p && p.clientHeight) || canvas.height || 1);
    const pr = Math.min(low ? 1.5 : 2, window.devicePixelRatio || 1);
    const pw = Math.floor(w * pr);
    const ph = Math.floor(h * pr);
    const sizeChanged = canvas.width !== pw || canvas.height !== ph || renderer.getPixelRatio() !== pr;
    if (sizeChanged) {
      renderer.setPixelRatio(pr);
      renderer.setSize(w, h, false);
    }
    const wasTall = tall(); camera.aspect = w / h;
    if (wasTall !== tall() && view.tall) { const p2 = preset(view); goal.az = nearAngle(p2.az, cur.az); goal.dist = p2.dist; }
    syncCarLod();
    syncStageOverlayRect();
    if (ready && initialReady) {
      if (sizeChanged && current && !compilingShaders) frame(clock(), true);
      else wake();
    }
  }

  function hasCamMotion() {
    if (drag || pinch || glide) return true;
    if (!initialReady || fade < 0.999) return true;
    if (Math.abs(ringOn - ringK) > 0.002) return true;
    for (let i = 0; i < CAM_KEYS.length; i++) {
      const q = CAM_KEYS[i];
      const tol = (q === 'az' || q === 'el' || q === 'fov') ? 0.015 : 0.0005;
      if (Math.abs(goal[q] - cur[q]) > tol) return true;
    }
    return false;
  }

  function wake() {
    if (disposed) return;
    if (running) {
      if (!raf) {
        last = clock();
        raf = requestAnimationFrame(frame);
      }
    } else if (ready && initialReady) {
      frame(clock(), true);
    }
  }

  function frame(now, once) {
    if (disposed) return;
    if (!once) raf = 0;
    if (compilingShaders) {
      if (!once && running) raf = requestAnimationFrame(frame);
      return;
    }
    // real: seconds since the last frame as they passed (camera moves, fades). dt: the same, capped, for the slow idle
    // motion and the car's own animation, which must not jump after a long frame.
    const real = once ? 0 : Math.min(1, Math.max(0, (now - last) / 1000)), dt = Math.min(0.05, real); last = now;
    // check the canvas size without forcing layout work every frame
    if (!once && ((frame.n = (frame.n || 0) + 1) % 30 === 0)) {
      const w = canvas.clientWidth, h = canvas.clientHeight, pr = renderer.getPixelRatio();
      if (w && h && (Math.abs(canvas.width - Math.floor(w * pr)) > 1 || Math.abs(canvas.height - Math.floor(h * pr)) > 1)) resize();
      else if (stageStateEl && !stageStateEl.hidden) syncStageOverlayRect();
    }
    idle += real;
    const reduced = prefersReducedMotion();
    if (!drag && !pinch && !glide && !view.holdAngle && idle > 2.5) {
      const k = Math.min(1, (idle - 2.5) / 1.5), p = preset(view);
      if (view.spin && !reduced) goal.az += view.spin * dt / D2R * k;
      else if (view.sway && !reduced) { swayT += dt; const home = nearAngle(p.az, goal.az); goal.az += (home + view.sway * Math.sin(swayT * 0.35) - goal.az) * Math.min(1, real * 1.5); goal.el += (p.el - goal.el) * Math.min(1, real * 1.2); }
      else if (!reduced) { goal.az += (nearAngle(p.az, goal.az) - goal.az) * Math.min(1, real * 1.2); goal.el += (p.el - goal.el) * Math.min(1, real * 1.2); }
    }
    // the factor everything else follows its goal with: quick while dragging, soft otherwise; by the wall clock
    const activeInput = !!(drag || pinch);
    const e = once ? 1 : 1 - Math.exp(-real * (activeInput ? 16 : 3.4));
    if (glide) {
      // view change: from where the camera stood to the new view in GLIDE seconds of wall time, exact at the end
      const t = once ? 1 : (clock() - glide.t0) / 1000 / GLIDE;
      if (t >= 1) { Object.assign(cur, goal); glide = null; idle = 2.5; swayT = 0; }
      else { const k = easeInOut(Math.max(0, t)); for (const q of CAM_KEYS) cur[q] = glide.from[q] + (goal[q] - glide.from[q]) * k; }
    } else for (const q of CAM_KEYS) cur[q] += (goal[q] - cur[q]) * e;

    // Defense-in-depth: never render a showroom car without its seated driver rig visible.
    if (current && current.kind === 'car') {
      const seated = hasSeatedDriver(current);
      current.object.visible = seated;
      if (seated) {
        ensureSeatedDriverActive(current);
        aeroT += dt; const straight = (aeroT % 9) > 6;
        current.car.setState({ aero: straight ? 'straight' : 'corner' }); current.car.update(dt);
        current.onboard.driverRig.update(dt, { angle: 0, body: { speed: 0, steerAngle: 0, gLat: 0, gLon: 0 }, view: 'tcam', time: aeroT });
      }
    }

    ringK += (ringOn - ringK) * e;
    // Committing the first helmet frame is not a second of elapsed time.
    if (initialReady) fade = Math.min(1, fade + (once && !(running && view.kind === 'helmet') ? 1 : real * 2.2));
    // Standing driver view renders strictly on demand: snap residual sub-pixel damping once settled and sleep.
    const onDemand = view.kind === 'driver' && current && current.kind === 'driver' && initialReady;
    const keepGoing = !onDemand || hasCamMotion();
    if (onDemand && !keepGoing) {
      Object.assign(cur, goal);
      fade = 1;
      ringK = ringOn;
    }

    ringMat.opacity = 0.4 * ringK; ringShown = ringK > 0.01; ring.visible = ringShown;
    renderer.toneMappingExposure = cur.exp * (0.15 + 0.85 * fade * fade * (3 - 2 * fade));
    camera.fov = fitFov(cur.fov); camera.updateProjectionMatrix();
    const a = cur.az * D2R, el = Math.min(89.6, cur.el) * D2R;
    // very tall canvases (phone portrait): the lens is already at its widest, so step back for the rest of the fit
    const cd = view.kind === 'driver'
      ? cur.dist * Math.max(1, 0.72 / camera.aspect / 2.0)
      : cur.dist * (view.tall && tall() ? 1 : Math.max(1, 1.7 / camera.aspect / 2.6));
    camera.position.set(cur.x + cd * Math.cos(el) * Math.sin(a), cur.y + cd * Math.sin(el), cur.z + cd * Math.cos(el) * Math.cos(a));
    camera.up.set(0, 1, 0); camera.lookAt(cur.x, cur.y, cur.z);
    camera.updateMatrixWorld(true);
    backdrop.position.set(camera.position.x, 0, camera.position.z);
    renderer.render(scene, camera);
    frameCount++;
    stats.calls = renderer.info.render.calls; stats.triangles = renderer.info.render.triangles;
    if (frameListeners.size) {
      for (const fn of frameListeners) {
        try { fn(); } catch (err) { /* listener error ignored */ }
      }
    }
    if (!once && running && keepGoing) {
      raf = requestAnimationFrame(frame);
    }
  }

  /**
   * 3D slot picking at screen coordinates (clientX, clientY).
   * Returns { slotId, kind } or null if the click missed a sponsorable surface.
   */
  function pick(clientX, clientY) {
    if (disposed || !ready || !current || !current.object) return null;
    const rect = canvas.getBoundingClientRect();
    if (!rect || rect.width < 2 || rect.height < 2) return null;
    camera.updateMatrixWorld(true);
    current.object.updateMatrixWorld(true);
    if (current.kind === 'driver' && typeof current.pick === 'function') {
      return current.pick(camera, rect, clientX, clientY);
    }
    _ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    _raycaster.setFromCamera(_ndc, camera);
    const hits = _raycaster.intersectObject(current.object, true);
    for (let i = 0; i < hits.length; i++) {
      const hit = hits[i];
      const obj = hit.object;
      if (!obj || !obj.isMesh || obj.name === 'contact-shadow' || !isObjectVisible(obj)) continue;
      if (current.kind === 'helmet') {
        _pLocal.copy(hit.point);
        _pLocal.y -= HERO_HELMET_Y;
        const slotId = pickHelmetSlotFromPoint(_pLocal.x, _pLocal.y, _pLocal.z, obj.name || '');
        if (slotId) return { slotId, kind: 'helmet' };
        continue;
      }
      // Car picking: wheel covers, steering wheel, driver helmet/gloves, decals, then painted body UV2
      if (/^WheelCover_/i.test(obj.name || '') || (obj.material && obj.material.userData && obj.material.userData.liveryWheelCover)) {
        return { slotId: 'wheelCover', kind: 'car' };
      }
      if (hasAncestorMatching(obj, p => p.name === 'showroom-steer' || /^Steering_Wheel/i.test(p.name || '') || /steer/i.test(p.name || ''))) {
        return { slotId: 'steeringWheel', kind: 'car' };
      }
      if (/^Decal_Number/i.test(obj.name || '') || (obj.userData && obj.userData.liveryNumber)) {
        return { slotId: hit.point.z > 0.4 ? 'nose' : 'engineCover', kind: 'car' };
      }
      if (/Helmet/i.test(obj.name || '') || hasAncestorMatching(obj, p => p.name === 'driver-helmet-pivot')) {
        return { slotId: 'helmetTop', kind: 'helmet' };
      }
      if (hasAncestorMatching(obj, p => !!(p.userData && p.userData.driverBody))) {
        continue;
      }
      const preferAttr = (current.car && current.car.modelled) ? 'uv2' : 'uv';
      const uv = interpolateHitUV(hit, preferAttr);
      if (uv) {
        const liveryCanvas = current.car && current.car.liveryMap ? current.car.liveryMap.image : null;
        const teamId = current.team && current.team.id;
        const slotId = pickCarSlotAtUV(uv.u, uv.v, { canvas: liveryCanvas, teamId });
        if (slotId) return { slotId, kind: 'car' };
      }
    }
    return null;
  }

  /** Projects a specific slot's visible 3D anchors into canvas CSS pixels (used for tracking reticles). */
  function projectSlot(slotId) {
    if (disposed || !ready || !current || current.kind !== 'driver' || typeof current.projectSlot !== 'function') return [];
    const rect = canvas.getBoundingClientRect();
    if (!rect || rect.width < 2 || rect.height < 2) return [];
    camera.updateMatrixWorld(true);
    return current.projectSlot(camera, rect.width, rect.height, slotId);
  }

  /** Projects all currently front-facing suit slots into canvas CSS pixels (for hit-testing & tests). */
  function projectSlots() {
    if (disposed || !ready || !current || current.kind !== 'driver' || typeof current.projectSlots !== 'function') return [];
    const rect = canvas.getBoundingClientRect();
    if (!rect || rect.width < 2 || rect.height < 2) return [];
    camera.updateMatrixWorld(true);
    return current.projectSlots(camera, rect.width, rect.height);
  }

  /** Subscribes a callback fired after each rendered frame; returns an unsubscribe function. */
  function onFrame(fn) {
    if (typeof fn !== 'function') return () => {};
    frameListeners.add(fn);
    return () => { frameListeners.delete(fn); };
  }

  // ---- drag to rotate, pinch / wheel to zoom, keyboard nudge
  let drag = null, pinch = null;
  const activePointers = new Map();
  // a grab or the wheel ends a glide where the camera is: it stops turning and the hand takes over; the look-at point, the
  // distance and the lens of the new view still arrive, at the quick follow rate
  const takeOver = () => { if (!glide) return; glide = null; goal.az = cur.az; goal.el = Math.max(view.elMin, Math.min(view.elMax, cur.el)); };
  const pointerPairDist = () => {
    const pts = [...activePointers.values()];
    if (pts.length < 2) return 0;
    return Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
  };
  const onDown = e => {
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    takeOver();
    if (activePointers.size >= 2) {
      drag = null;
      pinch = { dist: Math.max(10, pointerPairDist()), startDist: goal.dist };
    } else {
      pinch = null;
      drag = { x: e.clientX, y: e.clientY, id: e.pointerId };
      if (e.isTrusted) { try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* not capturable */ } }
    }
    idle = 0;
    wake();
  };
  const onMove = e => {
    if (activePointers.has(e.pointerId)) {
      const p = activePointers.get(e.pointerId);
      p.x = e.clientX; p.y = e.clientY;
    }
    if (pinch && activePointers.size >= 2) {
      const d = pointerPairDist();
      if (d > 4 && pinch.dist > 4) {
        goal.dist = Math.max(view.zoom[0], Math.min(view.zoom[1], pinch.startDist * (pinch.dist / d)));
        idle = 0;
        wake();
      }
      return;
    }
    if (!drag || (drag.id != null && e.pointerId !== drag.id)) return;
    goal.az -= (e.clientX - drag.x) * 0.35; goal.el = Math.max(view.elMin, Math.min(view.elMax, goal.el + (e.clientY - drag.y) * 0.25));
    drag.x = e.clientX; drag.y = e.clientY; idle = 0;
    wake();
  };
  const onUp = e => {
    activePointers.delete(e.pointerId);
    if (activePointers.size < 2) pinch = null;
    if (drag && (drag.id == null || e.pointerId === drag.id)) { drag = null; idle = 0; wake(); }
    else if (activePointers.size === 0) { idle = 0; wake(); }
  };
  const onWheel = e => {
    // A wheel gesture only owns distance. Unlike a drag, it must not change
    // the requested orbit to the intermediate angle of a moving camera.
    glide = null;
    goal.dist = Math.max(view.zoom[0], Math.min(view.zoom[1], goal.dist * (e.deltaY > 0 ? 1.08 : 0.92)));
    idle = 0;
    wake();
  };
  function nudge({ dAz = 0, dEl = 0, zoomFactor = 1 } = {}) {
    if (disposed || !ready || !initialReady) return;
    takeOver();
    if (dAz) goal.az += dAz;
    if (dEl) goal.el = Math.max(view.elMin, Math.min(view.elMax, goal.el + dEl));
    if (zoomFactor && zoomFactor !== 1) {
      goal.dist = Math.max(view.zoom[0], Math.min(view.zoom[1], goal.dist * zoomFactor));
    }
    idle = 0;
    wake();
  }
  canvas.addEventListener('pointerdown', onDown); canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp); canvas.addEventListener('pointercancel', onUp);
  canvas.addEventListener('wheel', onWheel, { passive: true });

  function start() {
    if (disposed) return;
    if (running) { if (!raf) wake(); return; }
    running = true; last = clock(); raf = requestAnimationFrame(frame);
  }
  function stop() {
    if (!running && !raf) return;
    running = false;
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
  }
  function dispose() {
    if (disposed) return;
    stop(); disposed = true; pending = null;
    frameListeners.clear();
    activePointers.clear(); drag = null; pinch = null;
    canvas.removeEventListener('pointerdown', onDown); canvas.removeEventListener('pointermove', onMove);
    canvas.removeEventListener('pointerup', onUp); canvas.removeEventListener('pointercancel', onUp); canvas.removeEventListener('wheel', onWheel);
    clearCurrent();
    if (stageStateEl && stageStateEl.parentElement) stageStateEl.parentElement.removeChild(stageStateEl);
    stageStateEl = stageTitleEl = stageNoteEl = stageBarEl = null;
    if (mirror) { scene.remove(mirror); mirror.dispose(); }
    for (const d of disposables) d.dispose();
    bdCanvas.width = bdCanvas.height = 1;
    envRT.dispose(); if (envTop) envTop.dispose(); scene.environment = null;
    key.shadow.map && key.shadow.map.dispose();
    renderer.renderLists.dispose(); renderer.dispose();
  }

  resize(); applyCameraView('car', true);
  // Kick off parallel car/wheel/livery/driver downloads immediately, then allow the first subject build
  // to pipeline cockpit/car construction as each download completes instead of waiting on a single barrier.
  startBootDownloads();
  const whenReady = (async () => {
    ready = true;
    await Promise.resolve();
    if (disposed) return false;
    if (pending) {
      const r = pending;
      pending = null;
      await Promise.resolve(build(r));
    } else {
      try {
        await preloadAllAssets();
      } catch (err) {
        if (disposed) return false;
        lastError = err;
        loadingActive = false;
        console.warn('[showroom] initial preload failed after retries:', err);
        const reason = formatLoadReason(err);
        if (requestedView === 'onboard') {
          setOverlay('error', 'On board view unavailable', `${reason} Select again to retry.`);
        } else {
          setOverlay('error', 'Showroom unavailable', `${reason} Select a view to retry.`);
        }
        return false;
      }
    }
    if (!disposed && initialReady) wake();
    return !lastError;
  })();

  async function waitUntilSettled() {
    await whenReady;
    let prev = null;
    while (built && built !== prev) {
      prev = built;
      await prev;
    }
    await waitMs(60);
    if (!disposed && current && (current.kind !== 'car' || hasSeatedDriver(current))) {
      initialReady = true;
      Object.assign(cur, goal);
      glide = null;
      fade = 1;
      ringK = ringOn;
      if (view.kind === 'driver' && !drag && !pinch && raf) { cancelAnimationFrame(raf); raf = 0; }
      frame(clock(), true);
    }
    return true;
  }

  async function prepareBoot(req = {}, { onStep = null, minFrames = 2 } = {}) {
    bootStepCb = onStep;
    try {
      resize();
      show(req);
      await whenReady;
      let prev = null;
      while (built && built !== prev) {
        prev = built;
        await prev;
      }
      if (disposed) return false;
      if (lastError) throw lastError;
      if (!current || (current.kind === 'car' && !hasSeatedDriver(current))) {
        throw new Error('Showroom failed to initialize');
      }
      resize();
      initialReady = true;
      Object.assign(cur, goal);
      glide = null;
      fade = 1;
      ringK = ringOn;
      last = clock();
      setOverlay('idle');
      notifyBootStep('frames-start');
      const needed = Math.max(2, minFrames | 0);
      const startFrames = frameCount;
      start();
      await new Promise(resolve => {
        if (disposed || frameCount - startFrames >= needed) {
          resolve();
          return;
        }
        const off = onFrame(() => {
          if (disposed || frameCount - startFrames >= needed) {
            off();
            resolve();
          }
        });
      });
      notifyBootStep('frames-done');
      return !disposed && !lastError;
    } finally {
      bootStepCb = null;
    }
  }

  let secondaryAssetsP = null;
  let secondaryCompileP = null;

  /**
   * Idle Phase 1: builds helmetCache and desktop driverCache meshes & textures off-scene
   * WITHOUT compiling or linking any WebGL shaders (zero gl.linkProgram calls on the title screen).
   */
  function preloadSecondaryAssets(req = {}) {
    if (disposed) return Promise.resolve(false);
    if (secondaryAssetsP) return secondaryAssetsP;
    secondaryAssetsP = (async () => {
      const preloaded = await preloadAllAssets();
      if (disposed || !preloaded || !preloaded.mods) return false;
      const { team, driver } = resolveRequest(req);
      const compact = isCompact();
      if (!helmetCache) {
        try {
          const hlSubj = await createHelmetSubject(team, driver, () => disposed);
          if (hlSubj) {
            if (!disposed && !helmetCache) {
              hlSubj.shadersWarmed = false;
              helmetCache = hlSubj;
            } else {
              disposeSubject(hlSubj);
            }
          }
        } catch (_) { /* optional idle prewarm */ }
      }
      await waitMs(16);
      if (disposed) return false;
      if (!driverCache && !low && !compact && quality === 'high') {
        try {
          const drvFigMod = await loadDriverFigureModule();
          const drvSubj = await drvFigMod.createDriverSubject({
            renderer,
            team,
            driver,
            compact: false,
            isCancelled: () => disposed,
          });
          if (drvSubj) {
            if (!disposed && !driverCache) {
              drvSubj.shadersWarmed = false;
              driverCache = drvSubj;
            } else {
              disposeSubject(drvSubj);
            }
          }
        } catch (_) { /* optional idle prewarm */ }
      }
      return !disposed;
    })().catch(() => {
      secondaryAssetsP = null;
      return false;
    });
    return secondaryAssetsP;
  }

  /**
   * Idle Phase 2: compiles deferred secondary views (helmet, standing driver, top softbox PMREM,
   * and team/helmet shader pins) completely off-scene via KHR_parallel_shader_compile.
   */
  function compileSecondaryViews(req = {}) {
    if (disposed) return Promise.resolve(false);
    if (secondaryCompileP) return secondaryCompileP;
    secondaryCompileP = (async () => {
      await preloadSecondaryAssets(req);
      if (disposed) return false;
      getEnvTop();
      const extras = [];
      if (helmetCache && !helmetCache.shadersWarmed) extras.push(helmetCache);
      if (driverCache && !driverCache.shadersWarmed) extras.push(driverCache);
      const host = carCache || current;
      if (host) {
        await warmSubjectShaders(host, extras, { offScene: true, includePins: true });
      } else {
        for (const ex of extras) {
          if (disposed) break;
          await warmSubjectShaders(ex, null, { offScene: true, includePins: true });
        }
      }
      return !disposed;
    })().catch(() => {
      secondaryCompileP = null;
      return false;
    });
    return secondaryCompileP;
  }

  function setBootSilent(flag) {
    silentOverlay = !!flag;
    if (!silentOverlay && overlayState.mode === 'loading') {
      setOverlay(overlayState.mode, overlayState.title, overlayState.note);
    }
  }

  return {
    show, resize, start, stop, dispose, pick, projectSlot, projectSlots, onFrame, nudge,
    prepareBoot, setBootSilent, preloadSecondaryAssets, compileSecondaryViews,
    /** Stops drawing; the model stays loaded so the next show() is instant. */
    hide: stop,
    /** Resolves when car, driver, steering wheel, logos, fonts, tyres and the first requested model are ready and compiled. */
    ready: whenReady,
    /** Draw calls, triangles, driver state, and shader program count of the last frame. */
    stats: () => ({
      calls: stats.calls,
      triangles: stats.triangles,
      frames: frameCount,
      rafActive: !!raf,
      view: viewName,
      requestedView,
      running,
      modelled: !!(current && current.car && current.car.modelled),
      driverSeated: hasSeatedDriver(current),
      onboardReady: hasSeatedDriver(current),
      driverActive: !!(current && current.kind === 'driver'),
      driverPhone: !!(current && current.kind === 'driver' && current.isPhone),
      driverRepaints: driverCache ? driverCache.repaintCount : 0,
      loading: loadingActive || !ready,
      overlay: overlayState.mode,
      error: lastError ? formatLoadReason(lastError) : null,
      programs: renderer.info && renderer.info.programs ? renderer.info.programs.length : 0,
      firstCarFrameMs,
      lod: current && current.car ? current.car.lod : 0,
      livery: current && current.car ? liveryKey(current.car.team, current.car.driver && current.car.driver.num) : (current && current.kind === 'driver' ? current.key : ''),
    }),
    // ---- for screenshots and tests
    /** Resolves when every logo and driver mesh of the shown subject is painted in; the camera jumps to the end of its move. */
    settle: waitUntilSettled,
    /** Camera override in degrees and metres: { az, el, dist, x, y, z (look-at point), fov }. Holds until the next view change. */
    setCamera: o => { for (const q of ['az', 'el', 'dist', 'x', 'y', 'z', 'fov']) if (o && o[q] != null && isFinite(+o[q])) { goal[q] = +o[q]; cur[q] = +o[q]; } glide = null; idle = -1e9; wake(); },
    /** Draws one frame now (when the loop is stopped). */
    renderOnce: () => {
      if (current && (current.kind !== 'car' || hasSeatedDriver(current))) {
        initialReady = true;
        fade = 1;
      }
      frame(clock(), true);
    },
    /** Where the camera is now and where it is going: { view, gliding, cur, goal, preset, fade }. Angles in degrees, lengths in metres. */
    pose: () => { const p = preset(view); return { view: viewName, gliding: !!glide, cur: Object.assign({}, cur), goal: Object.assign({}, goal), fade, preset: { az: p.az, el: p.el, dist: p.dist, x: p.target[0], y: p.target[1], z: p.target[2], fov: p.fov, exp: p.exp || 1, sway: p.sway || 0, spin: p.spin || 0, zoom: p.zoom.slice(), elMin: p.elMin, elMax: p.elMax } }; },
  };
}
