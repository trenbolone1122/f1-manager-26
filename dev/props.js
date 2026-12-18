// Trackside props look-dev harness:
//   (a) mode=lineup: turntable line-up of every kit piece on tarmac under sun & sky with F1 car + human scale refs
//   (b) mode=track:  real circuit built with buildTrack + createProps + modelled F1 car at sMetres
// URL params: ?mode=lineup|track&circuit=spa&quality=high&s=120&hud=1
import * as THREE from 'three';
import { CIRCUITS } from '../js/circuits/index.js';
import { buildTrack } from '../js/track.js';
import { createProps, loadTracksideKit, buildKitMaterials } from '../js/drive/world/props.js';
import { createCar, preloadCarAssets } from '../js/car.js';
import { loadVehicleAssets, createVehicle } from '../js/drive/vehicle.js';
import { teamById, driverById, TEAMS, DRIVERS } from '../js/data/season.js';

const Q = new URLSearchParams(location.search);
const circuitId = Q.get('circuit') || 'spa';
let quality = ['low', 'med', 'high', 'ultra'].includes(Q.get('quality')) ? Q.get('quality') : 'high';
let mode = Q.get('mode') === 'track' ? 'track' : 'lineup';
let lineupLod = 0;
const showHud = Q.get('hud') === '1';

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight, false);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.04;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = quality !== 'low';
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(46, window.innerWidth / window.innerHeight, 0.12, 8000);
const hudEl = document.getElementById('hud');
if (showHud && hudEl) hudEl.style.display = 'block';

window.addEventListener('resize', () => {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
});

let track = null, env = null, props = null, kit = null, lineupMats = null;
let carObj = null;
const lineupGroup = new THREE.Group();
lineupGroup.name = 'props-lineup';
scene.add(lineupGroup);

const lineupLodGroups = [new THREE.Group(), new THREE.Group(), new THREE.Group()];
for (let l = 0; l < 3; l++) {
  lineupLodGroups[l].name = `lineup_LOD${l}`;
  lineupLodGroups[l].visible = l === 0;
  lineupGroup.add(lineupLodGroups[l]);
}

const pose = { x: 0, y: 0, z: 0, h: 0, tx: 0, tz: 1, nx: 1, nz: 0, slope: 0, s: +(Q.get('s') || 120), d: 0 };

function makeTarmacTexture() {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 512;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(512, 512);
  let seed = 1337;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (rnd() - 0.5) * 26 + (rnd() - 0.5) * 14;
    const base = 52 + n;
    img.data[i] = Math.max(20, Math.min(95, base));
    img.data[i + 1] = Math.max(20, Math.min(95, base + 1));
    img.data[i + 2] = Math.max(22, Math.min(98, base + 3));
    img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  // subtle white track-edge line
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(36, 36);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  return tex;
}

function buildLineupStage(loadedKit) {
  lineupMats = buildKitMaterials(loadedKit, { renderer, quality, isNight: false });

  // Tarmac pad
  const padGeo = new THREE.PlaneGeometry(180, 180);
  const padMat = new THREE.MeshStandardMaterial({
    map: makeTarmacTexture(),
    roughness: 0.88,
    metalness: 0.04,
    envMapIntensity: 0.5,
  });
  const pad = new THREE.Mesh(padGeo, padMat);
  pad.rotation.x = -Math.PI / 2;
  pad.receiveShadow = true;
  lineupGroup.add(pad);

  // Subtle white edge stripes framing the display lane
  const stripeMat = new THREE.MeshStandardMaterial({ color: 0xe6e6e2, roughness: 0.72 });
  for (const sx of [-2.85, 2.85]) {
    const stripe = new THREE.Mesh(new THREE.PlaneGeometry(0.14, 34), stripeMat);
    stripe.rotation.x = -Math.PI / 2;
    stripe.position.set(sx, 0.008, 6);
    stripe.receiveShadow = true;
    lineupGroup.add(stripe);
  }

  // Human height reference (1.75 m tall) next to pit wall
  const refGroup = new THREE.Group();
  const hMat = new THREE.MeshStandardMaterial({ color: 0x3b78b8, roughness: 0.55 });
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.78, 0.24), hMat);
  torso.position.set(2.35, 1.15, 2.2); torso.castShadow = true; refGroup.add(torso);
  const legs = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.78, 0.22), hMat);
  legs.position.set(2.35, 0.39, 2.2); legs.castShadow = true; refGroup.add(legs);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.115, 16, 12), hMat);
  head.position.set(2.35, 1.635, 2.2); head.castShadow = true; refGroup.add(head);
  lineupGroup.add(refGroup);

  const placePiece = (pieceName, x, y, z, rotY = 0) => {
    const p = loadedKit.pieces[pieceName];
    if (!p) return;
    for (let l = 0; l < 3; l++) {
      const holder = new THREE.Group();
      holder.position.set(x, y, z);
      holder.rotation.y = rotY;
      for (const prim of p.lods[l]) {
        const m = new THREE.Mesh(prim.geometry, lineupMats.get(prim));
        const depthMat = lineupMats.getDepth ? lineupMats.getDepth(prim) : null;
        if (depthMat) m.customDepthMaterial = depthMat;
        m.castShadow = quality !== 'low';
        m.receiveShadow = true;
        holder.add(m);
      }
      lineupLodGroups[l].add(holder);
    }
  };

  // Row 1 (Left, -X = -3.4m, rotated 180 so track face looks toward +X): Concrete wall + wall debris fence
  for (let i = 0; i < 6; i++) placePiece('concrete_wall_2m', -3.4, 0, -5.0 + i * 2.0, Math.PI);
  for (let i = 0; i < 4; i++) placePiece('debris_fence_wall_3m', -3.66, 1.08, -4.5 + i * 3.0, Math.PI);

  // Row 2 (Right, +X = +3.6m): Pit wall + pit fence
  for (let i = 0; i < 6; i++) placePiece('pit_wall_2m', 3.6, 0, -5.0 + i * 2.0, 0);
  for (let i = 0; i < 4; i++) placePiece('pit_fence_3m', 3.6, 1.08, -4.5 + i * 3.0, 0);

  // Row 3 (Left further along +Z): Armco 2-rail + freestanding debris fence, then 3-rail street guardrail
  for (let i = 0; i < 3; i++) placePiece('armco_2rail_4m', -3.4, 0, 10.0 + i * 4.0, Math.PI);
  for (let i = 0; i < 4; i++) placePiece('debris_fence_ground_3m', -3.95, 0, 9.5 + i * 3.0, Math.PI);
  for (let i = 0; i < 2; i++) placePiece('guardrail_3rail_4m', -3.4, 0, 23.0 + i * 4.0, Math.PI);

  // Row 4 (Right further along +Z): TecPro blocks + Tyre wall with conveyor belt
  for (let i = 0; i < 4; i++) placePiece('tecpro_2m4', 3.4, 0, 9.2 + i * 2.4, 0);
  for (let i = 0; i < 4; i++) placePiece('tyre_wall_2m4', 3.4, 0, 19.6 + i * 2.4, 0);
}

function setMode(nextMode) {
  mode = nextMode === 'track' ? 'track' : 'lineup';
  lineupGroup.visible = mode === 'lineup';
  if (track) track.group.visible = mode === 'track';
  if (props) props.group.visible = mode === 'track';
  if (carObj) {
    if (mode === 'lineup') {
      carObj.group.position.set(0.0, 0.0, 0.2);
      carObj.group.rotation.set(0, 0, 0);
      carObj.group.updateMatrixWorld(true);
    } else {
      placeAt(pose.s, pose.d);
    }
  }
  return mode;
}

function setLod(l) {
  lineupLod = Math.max(0, Math.min(2, l | 0));
  for (let i = 0; i < 3; i++) lineupLodGroups[i].visible = i === lineupLod;
  return lineupLod;
}

function placeAt(sMetres, dMetres = 0) {
  if (!track) return;
  if (mode !== 'track') setMode('track');
  const path = track.path;
  pose.s = path.wrap(sMetres);
  pose.d = dMetres;
  const a = path.at(pose.s);
  pose.x = a.x + dMetres * a.nx;
  pose.y = a.y;
  pose.z = a.z + dMetres * a.nz;
  pose.h = a.h;
  pose.tx = a.tx; pose.tz = a.tz; pose.nx = a.nx; pose.nz = a.nz; pose.slope = a.slope;
  if (carObj) {
    carObj.group.position.set(pose.x, pose.y, pose.z);
    carObj.group.rotation.order = 'YXZ';
    carObj.group.rotation.set(-Math.atan(a.slope || 0), pose.h, 0);
    carObj.group.updateMatrixWorld(true);
  }
}

function applyCam(pos, look, fov = 46, frame = null) {
  const useLocal = frame ? frame === 'track' : mode === 'track';
  camera.fov = fov;
  camera.updateProjectionMatrix();
  if (useLocal) {
    // Track-local frame at pose: +X = left normal, +Y = up, +Z = forward tangent
    const toWorld = (v) => new THREE.Vector3(
      pose.x + v[0] * pose.nx + v[2] * pose.tx,
      pose.y + v[1] + v[2] * (pose.slope || 0),
      pose.z + v[0] * pose.nz + v[2] * pose.tz,
    );
    const wp = toWorld(pos), wl = toWorld(look);
    camera.position.copy(wp);
    camera.up.set(0, 1, 0);
    camera.lookAt(wl);
  } else {
    camera.position.set(pos[0], pos[1], pos[2]);
    camera.up.set(0, 1, 0);
    camera.lookAt(look[0], look[1], look[2]);
  }
  camera.updateMatrixWorld(true);
  if (env) env.update(camera);
  if (props && mode === 'track') props.update(0.016, camera);
}

function renderOnce() {
  if (env) env.update(camera);
  if (props && mode === 'track') props.update(0.016, camera);
  renderer.render(scene, camera);
  if (showHud && hudEl) {
    const info = renderer.info.render;
    const ps = props ? props.stats() : null;
    hudEl.textContent =
      `mode=${mode} circuit=${circuitId} quality=${quality} lod=${lineupLod}\n` +
      `calls=${info.calls} tris=${(info.triangles / 1000).toFixed(1)}k\n` +
      (ps ? `props: vis=${ps.instancesVisible}/${ps.instancesTotal} lod=[${ps.lodCounts.join(',')}] tris=${(ps.trisVisible / 1000).toFixed(1)}k calls=${ps.drawCalls}` : '');
  }
}

async function init() {
  const circuitEntry = CIRCUITS.find((c) => c.id === circuitId) || CIRCUITS.find((c) => c.id === 'spa') || CIRCUITS[0];
  const circuit = typeof circuitEntry.load === 'function' ? await circuitEntry.load() : circuitEntry;

  track = await buildTrack(circuit, { quality, renderer });
  scene.add(track.group);
  env = track.env;
  track.applyEnvironment(scene, renderer);

  kit = await loadTracksideKit();
  buildLineupStage(kit);

  props = await createProps({ renderer, scene, track, quality, sky: null, camera });

  // Load hero F1 car for true 1.9 m wide x 0.95 m halo scale reference
  const team = teamById.ferrari || TEAMS[0];
  const driver = driverById.leclerc || DRIVERS[0];
  try {
    await loadVehicleAssets({ quality });
    carObj = createVehicle({ team, driver, quality, player: true, renderer });
  } catch (e) {
    await preloadCarAssets();
    carObj = createCar({ teamId: team.id, driverId: driver.id, team, driver, quality, sunShadow: true, player: true, hero: true, drive: true });
  }
  scene.add(carObj.group);

  setMode(mode);
  if (mode === 'lineup') {
    applyCam([8.5, 4.4, -10.5], [0.0, 1.3, 4.0], 44, 'world');
  } else {
    placeAt(pose.s, 0);
    applyCam([0.8, 1.4, -6.2], [0.0, 0.9, 26.0], 50, 'track');
  }

  window.__dev = {
    cam: (pos, look, fov, frame) => { applyCam(pos, look, fov, frame); renderOnce(); },
    place: (sMetres, dMetres = 0) => { placeAt(sMetres, dMetres); renderOnce(); },
    mode: (m) => { setMode(m); renderOnce(); return mode; },
    lod: (l) => { setLod(l); renderOnce(); return lineupLod; },
    setQuality: (q) => {
      quality = q;
      if (props) props.setQuality(q);
      renderOnce();
      return quality;
    },
  };

  window.__stats = () => {
    renderOnce();
    const r = renderer.info.render, m = renderer.info.memory;
    return {
      mode,
      circuit: circuitId,
      quality,
      lineupLod,
      calls: r.calls,
      triangles: r.triangles,
      geometries: m.geometries,
      textures: m.textures,
      props: props ? props.stats() : null,
    };
  };

  // Interactive keyboard shortcuts for manual review
  window.addEventListener('keydown', (e) => {
    if (e.key === '1') { setMode('lineup'); applyCam([8.5, 4.4, -10.5], [0, 1.3, 4], 44, 'world'); }
    if (e.key === '2') { setMode('track'); placeAt(pose.s, 0); applyCam([0.8, 1.4, -6.2], [0, 0.9, 26], 50, 'track'); }
    if (e.key === 'l' || e.key === 'L') setLod((lineupLod + 1) % 3);
  });

  renderOnce();
  window.__ready = true;

  const loop = () => {
    requestAnimationFrame(loop);
    renderOnce();
  };
  requestAnimationFrame(loop);
}

init().catch((err) => {
  console.error('[dev/props] init error:', err);
  window.__error = String(err && err.stack || err);
});
