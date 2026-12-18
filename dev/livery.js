// Livery review harness for F1 Drive.
// Loads modelled GLB parts in assets/models/parts/ (falling back to out/livery/standin/selftest.glb),
// prepares uv2 once, applies team/driver liveries via js/drive/look/livery.js, and compares
// side-by-side against the existing car from js/car.js.
//
// Exposes:
//   window.__ready = true
//   window.__dev = {
//     cam(pos, look, fov),
//     preset(name),
//     team(id),
//     driver(id),
//     compound(c),
//     mode('new' | 'old' | 'both'),
//     compare(on),
//     atlas(on),
//     info(),
//     liveryStats(),
//   }
//   window.__stats()
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TEAMS, teamById, DRIVERS, driverById } from '../js/data/season.js';
import { createCar, preloadCarAssets } from '../js/car.js';
import {
  preloadAllLiveryAssets,
  prepareLiveryGeometry,
  applyLivery,
  primaryDriversForTeam,
  liveryStats,
  LIVERY_UV_ATTR,
  LIVERY_UV_CHANNEL,
} from '../js/drive/look/livery.js';

const params = new URLSearchParams(location.search);
const PART_FILES = [
  { key: 'body', url: '../assets/models/parts/car_body.glb' },
  { key: 'aero', url: '../assets/models/parts/car_aero.glb' },
  { key: 'wheels', url: '../assets/models/parts/car_wheels.glb' },
  { key: 'driver', url: '../assets/models/parts/driver.glb' },
  { key: 'cockpit', url: '../assets/models/parts/cockpit.glb' },
  { key: 'steering', url: '../assets/models/parts/steering_wheel.glb' },
];
const STANDIN_URL = '../out/livery/standin/selftest.glb';

// Cockpit steering-wheel rest mount (matches js/drive/cockpit/index.js).
const STEERING_MOUNT = { x: 0, y: 0.602, z: 0.632, tiltX: 0.22 };

const CAMERA_PRESETS = {
  front34:  { pos: [4.6, 2.05, 4.9],    look: [0.0, 0.40, 0.15],  fov: 34 },
  side:     { pos: [6.2, 0.72, 0.15],   look: [0.0, 0.45, 0.15],  fov: 28 },
  rear34:   { pos: [-4.5, 1.90, -4.6],  look: [0.0, 0.46, -0.30], fov: 34 },
  top:      { pos: [0.0, 8.20, 0.50],   look: [0.0, 0.35, 0.15],  fov: 40 },
  wheel:    { pos: [2.05, 0.48, 2.25],  look: [0.78, 0.34, 1.78], fov: 30 },
  helmet:   { pos: [0.72, 1.02, 0.75],  look: [0.0, 0.70, 0.12],  fov: 32 },
  cockpit:  { pos: [0.0, 0.86, -0.22],  look: [0.0, 0.58, 1.25],  fov: 54 },
  steering: { pos: [0.0, 0.80, 0.26],   look: [0.0, 0.64, 0.64],  fov: 42 },
};

const canvas = document.getElementById('stage');
const hudTitle = document.getElementById('hudTitle');
const hudMeta = document.getElementById('hudMeta');
const atlasCanvas = document.getElementById('atlasPreview');
const atlasCtx = atlasCanvas.getContext('2d');

// ---------------------------------------------------------------------------
// Renderer, scene, neutral outdoor daylight + procedural studio sky PMREM
// ---------------------------------------------------------------------------

const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  powerPreference: 'high-performance',
  preserveDrawingBuffer: true,
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight, false);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.background = new THREE.Color('#cad6e4');
scene.fog = new THREE.Fog('#cad6e4', 28, 85);

const camera = new THREE.PerspectiveCamera(36, window.innerWidth / window.innerHeight, 0.04, 160);
camera.position.set(4.5, 1.55, 4.4);

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = false;
controls.target.set(0, 0.48, 0.1);
controls.update();

function buildNeutralEnv() {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();

  const domeGeo = new THREE.SphereGeometry(20, 32, 16);
  const domeMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    uniforms: {},
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec3 vDir;
      void main() {
        float y = vDir.y;
        vec3 zenith = vec3(0.26, 0.44, 0.72);
        vec3 horizon = vec3(0.72, 0.78, 0.86);
        vec3 ground = vec3(0.15, 0.16, 0.19);
        vec3 col = y >= 0.0
          ? mix(horizon, zenith, pow(clamp(y, 0.0, 1.0), 0.58))
          : mix(horizon * 0.52, ground, pow(clamp(-y, 0.0, 1.0), 0.45));
        vec3 sunDir = normalize(vec3(0.55, 0.72, 0.42));
        float sun = pow(max(0.0, dot(normalize(vDir), sunDir)), 72.0);
        col += vec3(1.8, 1.75, 1.65) * sun;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  envScene.add(new THREE.Mesh(domeGeo, domeMat));
  const envTex = pmrem.fromScene(envScene, 0.03).texture;
  domeGeo.dispose();
  domeMat.dispose();
  pmrem.dispose();
  return envTex;
}

scene.environment = buildNeutralEnv();

const sunLight = new THREE.DirectionalLight(0xfffdf8, 1.9);
sunLight.position.set(7.5, 11.0, 6.0);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(2048, 2048);
sunLight.shadow.camera.near = 1;
sunLight.shadow.camera.far = 32;
sunLight.shadow.camera.left = -6.5;
sunLight.shadow.camera.right = 6.5;
sunLight.shadow.camera.top = 6.5;
sunLight.shadow.camera.bottom = -6.5;
sunLight.shadow.bias = -0.0004;
scene.add(sunLight);

const hemiLight = new THREE.HemisphereLight(0xdce8f8, 0x4b4e54, 0.55);
scene.add(hemiLight);

const fillLight = new THREE.DirectionalLight(0xdce6f5, 0.45);
fillLight.position.set(-7.0, 4.5, -5.0);
scene.add(fillLight);

function buildFloor() {
  const cv = document.createElement('canvas');
  cv.width = 512;
  cv.height = 512;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#8b929b';
  ctx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 6000; i++) {
    const x = (i * 197) % 512;
    const y = (i * 353) % 512;
    const v = 132 + ((i * 29) % 16);
    ctx.fillStyle = `rgb(${v},${v + 4},${v + 10})`;
    ctx.fillRect(x, y, 2, 2);
  }
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, 510, 510);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(40, 40);
  tex.anisotropy = 8;

  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(40, 40),
    new THREE.MeshStandardMaterial({ map: tex, roughness: 0.90, metalness: 0.0 })
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.receiveShadow = true;
  return mesh;
}
scene.add(buildFloor());

// ---------------------------------------------------------------------------
// Load modelled GLB parts (or stand-in selftest GLB)
// ---------------------------------------------------------------------------

const loader = new GLTFLoader();
const newCarStage = new THREE.Group();
newCarStage.name = 'NewCarStage';
scene.add(newCarStage);

const oldCarStage = new THREE.Group();
oldCarStage.name = 'OldCarStage';
scene.add(oldCarStage);

let newCarRoot = null;
let loadedParts = [];
let prepStats = null;
let oldCarHandle = null;
let currentLiveryHandle = null;

const state = {
  teamId: params.get('team') || 'ferrari',
  driverId: params.get('driver') || '',
  compound: params.get('compound') || 'S',
  mode: params.get('mode') || 'new', // 'new' | 'old' | 'both'
  showAtlas: params.get('atlas') === '1',
  quality: params.get('quality') || 'high',
  hero: params.get('hero') !== '0',
  shareTeamAtlas: params.get('share') === '1',
};

function tryLoadGLB(url) {
  return new Promise((resolve) => {
    loader.load(
      url,
      (gltf) => resolve(gltf.scene),
      undefined,
      () => resolve(null)
    );
  });
}

function enableShadows(root) {
  root.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
}

async function loadNewCarParts() {
  const root = new THREE.Group();
  root.name = 'NewCarPrototype';
  const loaded = [];

  const forceStandin = params.get('src') === 'standin';
  if (!forceStandin) {
    const results = await Promise.all(PART_FILES.map(async (p) => ({ key: p.key, scene: await tryLoadGLB(p.url) })));
    for (const r of results) {
      if (!r.scene) continue;
      if (r.key === 'steering') {
        // Mount steering_wheel.glb at cockpit steering-column rest pose matching cockpit/index.js.
        const mount = new THREE.Group();
        mount.name = 'SteeringWheel';
        mount.position.set(STEERING_MOUNT.x, STEERING_MOUNT.y, STEERING_MOUNT.z);
        mount.rotation.order = 'XZY';
        mount.rotation.x = STEERING_MOUNT.tiltX;
        r.scene.name = 'Part_steering';
        mount.add(r.scene);
        root.add(mount);
      } else {
        r.scene.name = `Part_${r.key}`;
        root.add(r.scene);
      }
      loaded.push(r.key);
    }
  }

  if (!loaded.includes('body')) {
    const standin = await tryLoadGLB(STANDIN_URL);
    if (standin) {
      standin.name = 'Part_standin';
      root.add(standin);
      loaded.push('standin');
    } else {
      const g = new THREE.BoxGeometry(0.9, 0.55, 4.8, 12, 8, 24);
      g.translate(0, 0.38, 0.15);
      const m = new THREE.MeshStandardMaterial({ name: 'paint', color: 0xffffff });
      const mesh = new THREE.Mesh(g, m);
      mesh.name = 'FallbackBody';
      root.add(mesh);
      loaded.push('fallback_box');
    }
  }

  enableShadows(root);
  prepStats = prepareLiveryGeometry(root);
  newCarRoot = root;
  loadedParts = loaded;
  newCarStage.add(root);
}

// Apply non-livery PBR materials from look_engineer's materials.js if available.
let carLook = null;
async function tryInitLook() {
  try {
    const mod = await import('../js/drive/look/materials.js');
    if (mod && mod.createCarLook) {
      carLook = mod.createCarLook({
        renderer,
        quality: state.quality,
        anisotropy: Math.min(16, renderer.capabilities.getMaxAnisotropy()),
      });
    }
  } catch (e) {
    console.warn('[dev/livery] materials.js unavailable:', e);
  }
}

function updateLayout() {
  const mode = state.mode;
  if (mode === 'both') {
    newCarStage.visible = true;
    oldCarStage.visible = true;
    newCarStage.position.set(1.55, 0, 0);
    oldCarStage.position.set(-1.55, 0, 0);
  } else if (mode === 'old') {
    newCarStage.visible = false;
    oldCarStage.visible = true;
    newCarStage.position.set(0, 0, 0);
    oldCarStage.position.set(0, 0, 0);
  } else {
    newCarStage.visible = true;
    oldCarStage.visible = false;
    newCarStage.position.set(0, 0, 0);
    oldCarStage.position.set(0, 0, 0);
  }
}

function updateHUD(teamObj, driverObj, second) {
  const modeLabel = state.mode === 'both'
    ? 'COMPARE (left=new, right=old in front view)'
    : state.mode === 'old' ? 'OLD CAR (js/car.js)' : 'NEW CAR';
  const driverLabel = driverObj
    ? (driverObj.first && driverObj.last ? `${driverObj.first} ${driverObj.last}` : (driverObj.name || driverObj.id))
    : '';
  const tcamTag = second ? 'T-Cam: Yellow (#2)' : 'T-Cam: Black (#1)';
  hudTitle.textContent = `${teamObj.name} — ${driverLabel} #${driverObj.num} (${state.compound}, ${tcamTag})`;
  const charts = prepStats ? [...prepStats.chartsUsed].sort().join(',') : '';
  hudMeta.textContent = `${modeLabel} | parts: [${loadedParts.join(', ')}] | uv: ${LIVERY_UV_ATTR} (ch ${LIVERY_UV_CHANNEL}) | charts: ${charts}`;
}

function refreshAtlasPreview() {
  atlasCanvas.style.display = state.showAtlas ? 'block' : 'none';
  if (state.showAtlas && currentLiveryHandle && currentLiveryHandle.livery && currentLiveryHandle.livery.canvas) {
    atlasCtx.clearRect(0, 0, atlasCanvas.width, atlasCanvas.height);
    atlasCtx.drawImage(currentLiveryHandle.livery.canvas, 0, 0, atlasCanvas.width, atlasCanvas.height);
  }
}

function renderOnce() {
  renderer.render(scene, camera);
}

function waitFrames(n = 2) {
  return new Promise((resolve) => {
    let left = n;
    const step = () => {
      renderOnce();
      if (--left <= 0) resolve();
      else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

async function applyCurrentSelection() {
  const teamObj = teamById[state.teamId] || TEAMS[0];
  let driverObj = state.driverId ? driverById[state.driverId] : null;
  if (!driverObj || driverObj.team !== teamObj.id) {
    const prim = primaryDriversForTeam(teamObj);
    driverObj = prim[0] || DRIVERS.find(d => d.team === teamObj.id) || DRIVERS[0];
    state.driverId = driverObj.id;
  }
  const second = Array.isArray(teamObj.drivers) && teamObj.drivers.indexOf(driverObj.id) === 1;

  if (carLook && newCarRoot) {
    try {
      carLook.apply(newCarRoot, {
        team: { color: teamObj.color, color2: teamObj.color2, accent: teamObj.accent || teamObj.color2 },
        number: driverObj.num,
      });
    } catch (e) {
      console.warn('[dev/livery] carLook.apply warning:', e);
    }
  }

  if (currentLiveryHandle) {
    currentLiveryHandle.dispose();
    currentLiveryHandle = null;
  }

  currentLiveryHandle = applyLivery(newCarRoot, {
    team: teamObj,
    driver: driverObj,
    number: driverObj.num,
    second,
    compound: state.compound,
    quality: state.quality,
    player: true,
    hero: state.hero,
    shareTeamAtlas: state.shareTeamAtlas,
    renderer,
  });

  if (oldCarHandle) {
    oldCarStage.remove(oldCarHandle.group);
    if (oldCarHandle.dispose) oldCarHandle.dispose();
    oldCarHandle = null;
  }
  oldCarHandle = createCar({
    teamId: teamObj.id,
    driverId: driverObj.id,
    team: teamObj,
    driver: driverObj,
    second,
    quality: 'high',
    sunShadow: true,
    player: true,
    hero: state.hero,
    drive: false,
  });
  if (oldCarHandle.setCompound) oldCarHandle.setCompound(state.compound);
  oldCarStage.add(oldCarHandle.group);

  await Promise.all([
    currentLiveryHandle.ready,
    oldCarHandle.ready ? oldCarHandle.ready.catch(() => {}) : Promise.resolve(),
  ]);

  updateLayout();
  updateHUD(teamObj, driverObj, second);
  refreshAtlasPreview();
  await waitFrames(3);

  return {
    team: teamObj.id,
    driver: driverObj.id,
    number: driverObj.num,
    second,
    compound: state.compound,
    mode: state.mode,
    parts: loadedParts,
    applied: currentLiveryHandle.appliedCounts,
    stats: liveryStats(),
  };
}

// ---------------------------------------------------------------------------
// Dev API for tools/shoot.mjs
// ---------------------------------------------------------------------------

window.__dev = {
  cam(pos, look, fov) {
    if (Array.isArray(pos) && pos.length >= 3) camera.position.set(pos[0], pos[1], pos[2]);
    if (Array.isArray(look) && look.length >= 3) controls.target.set(look[0], look[1], look[2]);
    if (typeof fov === 'number' && fov > 5 && fov < 120) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
    controls.update();
    return waitFrames(2);
  },
  preset(name) {
    const p = CAMERA_PRESETS[name] || CAMERA_PRESETS.front34;
    return window.__dev.cam(p.pos, p.look, p.fov);
  },
  async team(id) {
    if (teamById[id]) {
      state.teamId = id;
      const prim = primaryDriversForTeam(teamById[id]);
      if (prim[0]) state.driverId = prim[0].id;
    }
    return applyCurrentSelection();
  },
  async driver(id) {
    const d = driverById[id];
    if (d) {
      state.driverId = d.id;
      state.teamId = d.team;
    }
    return applyCurrentSelection();
  },
  async compound(c) {
    state.compound = c || 'M';
    if (currentLiveryHandle) await currentLiveryHandle.setCompound(state.compound);
    if (oldCarHandle && oldCarHandle.setCompound) oldCarHandle.setCompound(state.compound);
    const t = teamById[state.teamId];
    const d = driverById[state.driverId] || DRIVERS[0];
    const second = !!(t && Array.isArray(t.drivers) && t.drivers.indexOf(d.id) === 1);
    updateHUD(t, d, second);
    await waitFrames(2);
    return { compound: state.compound };
  },
  async mode(m) {
    state.mode = (m === 'old' || m === 'both') ? m : 'new';
    updateLayout();
    const t = teamById[state.teamId];
    const d = driverById[state.driverId] || DRIVERS[0];
    const second = !!(t && Array.isArray(t.drivers) && t.drivers.indexOf(d.id) === 1);
    updateHUD(t, d, second);
    await waitFrames(2);
    return { mode: state.mode };
  },
  compare(on) {
    return window.__dev.mode(on ? 'both' : 'new');
  },
  atlas(on) {
    state.showAtlas = !!on;
    refreshAtlasPreview();
    return waitFrames(1);
  },
  liveryStats() {
    return liveryStats();
  },
  info() {
    return {
      team: state.teamId,
      driver: state.driverId,
      compound: state.compound,
      mode: state.mode,
      parts: loadedParts,
      uvAttr: LIVERY_UV_ATTR,
      uvChannel: LIVERY_UV_CHANNEL,
      metrics: newCarRoot && newCarRoot.userData ? newCarRoot.userData.__liveryMetrics : null,
      prepStats: prepStats ? {
        meshesPrepared: prepStats.meshesPrepared,
        paintMeshes: prepStats.paintMeshes,
        seamSplits: prepStats.seamSplits,
        helmetMeshes: prepStats.helmetMeshes,
        wheelCoverMeshes: prepStats.wheelCoverMeshes,
        gloveMeshes: prepStats.gloveMeshes,
        suitMeshes: prepStats.suitMeshes,
        steeringTopAdded: prepStats.steeringTopAdded,
        chartsUsed: [...prepStats.chartsUsed],
      } : null,
      liveryStats: liveryStats(),
      teams: TEAMS.map(t => t.id),
      drivers: DRIVERS.map(d => ({ id: d.id, team: d.team, num: d.num, role: d.role || 'race' })),
    };
  },
};

window.__stats = () => ({
  team: state.teamId,
  driver: state.driverId,
  mode: state.mode,
  parts: loadedParts,
  calls: renderer.info.render.calls,
  tris: renderer.info.render.triangles,
  textures: renderer.info.memory.textures,
  livery: liveryStats(),
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderOnce();
});

controls.addEventListener('change', renderOnce);

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

async function boot() {
  await Promise.all([
    preloadCarAssets().catch(() => {}),
    preloadAllLiveryAssets().catch(() => {}),
    tryInitLook(),
  ]);
  await loadNewCarParts();
  await applyCurrentSelection();
  window.__ready = true;
}

boot().catch((e) => {
  console.error('[dev/livery] boot failed:', e);
  hudTitle.textContent = 'Boot error: ' + String(e);
});
