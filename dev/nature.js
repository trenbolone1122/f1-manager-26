// Nature look-dev test harness:
// (a) Line-up of every species and LOD under sun & sky with a 1.75 m person-height marker
// (b) Real circuit (default: spa) built with buildTrack + createNature
// URL params: ?circuit=spa&quality=high&mode=track|lineup&s=780&hud=1
import * as THREE from 'three';
import { CIRCUITS } from '../js/circuits/index.js';
import { buildTrack } from '../js/track.js';
import { createPostFX } from '../js/race/postfx.js';
import { createNature, buildFloraPrototypes, createFloraMaterials } from '../js/drive/world/nature.js';

const Q = new URLSearchParams(location.search);
const circuitId = Q.get('circuit') || 'spa';
let quality = ['low', 'med', 'high'].includes(Q.get('quality')) ? Q.get('quality') : 'high';
let mode = Q.get('mode') === 'lineup' ? 'lineup' : 'track';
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
const camera = new THREE.PerspectiveCamera(54, window.innerWidth / window.innerHeight, 0.15, 8000);

const hudEl = document.getElementById('hud');
if (showHud && hudEl) hudEl.style.display = 'block';

let track = null, env = null, sky = null, post = null, nature = null;
let lineupGroup = null, lineupUniforms = null;
let curS = +(Q.get('s') || 780), curD = 0;
const anchor = { x: 0, y: 0, z: 0, h: 0, tx: 0, tz: 1, nx: 1, nz: 0, slope: 0 };
const camSpec = { pos: [0, 2.2, -9], look: [0, 2.5, 40], fov: 54, frame: 'track' };

window.addEventListener('resize', () => {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  if (post && post.setSize) post.setSize(w, h, renderer.getPixelRatio());
});

function syncSunTarget(tx, ty, tz) {
  if (!env || !env.sun || !env.sun.target) return;
  const off = env.sun.userData._off || (env.sun.userData._off = env.sun.position.clone().sub(env.sun.target.position));
  env.sun.target.position.set(tx, ty, tz);
  env.sun.position.set(tx + off.x, ty + off.y, tz + off.z);
  env.sun.target.updateMatrixWorld(true);
}

function setSunAngles(azDeg, elDeg) {
  if (!env || !env.sun || !env.sun.target) return;
  const az = THREE.MathUtils.degToRad(azDeg);
  const el = THREE.MathUtils.degToRad(elDeg);
  const d = 320;
  const dir = new THREE.Vector3(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)).normalize();
  env.sun.userData._off = dir.clone().multiplyScalar(d);
  env.sun.position.copy(env.sun.target.position).add(env.sun.userData._off);
  if (sky && sky.sun && sky.sun.direction) sky.sun.direction.copy(dir);
  if (lineupUniforms) lineupUniforms.uSunDir.value.copy(dir);
}

function placeOnTrack(sMetres, dMetres = 0) {
  if (!track) return;
  const path = track.path;
  curS = path.wrap(sMetres);
  curD = dMetres;
  const a = path.at(curS);
  anchor.x = a.x + dMetres * a.nx;
  anchor.y = a.y;
  anchor.z = a.z + dMetres * a.nz;
  anchor.h = a.h;
  anchor.tx = a.tx; anchor.tz = a.tz;
  anchor.nx = a.nx; anchor.nz = a.nz;
  anchor.slope = a.slope || 0;
  if (mode === 'track') syncSunTarget(anchor.x, anchor.y, anchor.z);
}

function applyCamera() {
  if (mode === 'lineup' || camSpec.frame === 'world') {
    camera.position.fromArray(camSpec.pos);
    camera.up.set(0, 1, 0);
    camera.lookAt(camSpec.look[0], camSpec.look[1], camSpec.look[2]);
  } else {
    // Track-local frame: [right, up, forward] relative to anchor(curS, curD)
    const [px, py, pz] = camSpec.pos;
    const [lx, ly, lz] = camSpec.look;
    const wx = anchor.x + px * anchor.nx + pz * anchor.tx;
    const wy = anchor.y + py + pz * anchor.slope;
    const wz = anchor.z + px * anchor.nz + pz * anchor.tz;
    const tlx = anchor.x + lx * anchor.nx + lz * anchor.tx;
    const tly = anchor.y + ly + lz * anchor.slope;
    const tlz = anchor.z + lx * anchor.nz + lz * anchor.tz;
    camera.position.set(wx, wy, wz);
    camera.up.set(0, 1, 0);
    camera.lookAt(tlx, tly, tlz);
  }
  camera.fov = camSpec.fov || 54;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
}

function buildLineup(protos) {
  const g = new THREE.Group();
  g.name = 'nature_lineup';

  lineupUniforms = {
    uTime: { value: 0 },
    uWindStrength: { value: 0.45 },
    uWindDir: { value: new THREE.Vector2(0.82, 0.57).normalize() },
    uSunDir: { value: new THREE.Vector3(0.55, 0.72, 0.42).normalize() },
    uSunColor: { value: new THREE.Color(1.0, 0.94, 0.82) },
  };
  const mats = createFloraMaterials(lineupUniforms);

  // Neutral matte studio ground disc
  const ground = new THREE.Mesh(
    new THREE.CircleGeometry(220, 48),
    new THREE.MeshStandardMaterial({ color: 0x5c6b42, roughness: 0.95, metalness: 0.0 })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  g.add(ground);

  // 1.75 m person-height reference marker at x = 0, z = 6.5
  const human = new THREE.Group();
  const hMat = new THREE.MeshStandardMaterial({ color: 0xd9483b, roughness: 0.55 });
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.21, 1.48, 16), hMat);
  torso.position.y = 0.74;
  torso.castShadow = true;
  torso.receiveShadow = true;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.135, 16, 12), hMat);
  head.position.y = 1.615; // top = 1.75 m
  head.castShadow = true;
  human.add(torso, head);
  human.position.set(0, 0, 6.5);
  g.add(human);

  // Hero species lineup: back row = LOD0 of key European/conifer/Med/palm trees, front row = LOD0/1/2 spruce + oak + bushes + grass
  const heroTrees = ['conifer_spruce_a', 'broadleaf_oak_a', 'broadleaf_birch', 'conifer_pine', 'conifer_stone_pine', 'palm_date'];
  const gap = 15.0;
  const startX = -((heroTrees.length - 1) * gap) * 0.5;

  heroTrees.forEach((sp, idx) => {
    const info = protos.species[sp];
    if (!info) return;
    const x = startX + idx * gap;
    // LOD0 hero at z = 0, LOD1 at z = -16, LOD2 at z = -30
    for (let lod = 0; lod < info.lods.length; lod++) {
      const l = info.lods[lod];
      const grp = new THREE.Group();
      grp.position.set(x, 0, lod === 0 ? 0 : lod === 1 ? -16 : -30);
      if (l.woodGeo) {
        const bm = new THREE.Mesh(l.woodGeo, mats.barkMat);
        bm.castShadow = lod === 0;
        bm.receiveShadow = true;
        bm.customDepthMaterial = mats.barkDepthMat;
        grp.add(bm);
      }
      if (l.foliageGeo) {
        const fm = new THREE.Mesh(l.foliageGeo, (lod === 2 && info.kind !== 'palm') ? mats.foliageFarMat : mats.foliageMat);
        fm.castShadow = lod === 0;
        fm.customDepthMaterial = mats.foliageDepthMat;
        grp.add(fm);
      }
      g.add(grp);
    }
  });

  // Foreground strip (z = 8.5): bushes + grass patches next to the 1.75 m scale figure
  const groundItems = [
    ['bush_woodland_a', -7.5, 8.0],
    ['bush_scrub', -4.2, 8.2],
    ['hedge_clipped', -1.8, 8.2],
    ['grass_turf', 2.2, 7.6],
    ['grass_verge', 4.4, 7.6],
    ['grass_meadow', 6.8, 7.6],
    ['grass_dry', 9.0, 7.6],
  ];
  for (const [sp, gx, gz] of groundItems) {
    const info = protos.species[sp];
    if (!info || !info.lods[0]?.foliageGeo) continue;
    const copies = sp.startsWith('grass') ? 5 : 1;
    for (let k = 0; k < copies; k++) {
      const fm = new THREE.Mesh(info.lods[0].foliageGeo, mats.foliageMat);
      const ang = k * 1.25;
      const rad = k === 0 ? 0 : 0.45;
      fm.position.set(gx + Math.cos(ang) * rad, 0, gz + Math.sin(ang) * rad);
      fm.rotation.y = k * 1.1;
      g.add(fm);
    }
  }
  return g;
}

function setMode(nextMode) {
  mode = nextMode === 'lineup' ? 'lineup' : 'track';
  if (track) track.group.visible = (mode === 'track');
  if (nature) nature.group.visible = (mode === 'track');
  if (lineupGroup) lineupGroup.visible = (mode === 'lineup');
  if (mode === 'lineup') {
    syncSunTarget(0, 8, 0);
    camSpec.pos = [0, 12, 54];
    camSpec.look = [0, 10, 0];
    camSpec.fov = 38;
    camSpec.frame = 'world';
  } else {
    syncSunTarget(anchor.x, anchor.y, anchor.z);
    camSpec.frame = 'track';
  }
  applyCamera();
}

let emaDt = 1 / 60, lastT = performance.now(), simTime = 0;

function renderOnce(dt) {
  simTime += dt;
  applyCamera();
  if (lineupUniforms) {
    lineupUniforms.uTime.value = simTime;
    if (sky?.sun?.direction) {
      lineupUniforms.uSunDir.value.copy(sky.sun.direction).normalize();
      if (sky.sun.color) lineupUniforms.uSunColor.value.copy(sky.sun.color).multiplyScalar(Math.min(1.8, (sky.sun.intensity ?? 2.8) * 0.40));
    } else if (env?.sun) {
      lineupUniforms.uSunDir.value.copy(env.sun.position).sub(env.sun.target.position).normalize();
      lineupUniforms.uSunColor.value.copy(env.sun.color).multiplyScalar(Math.min(1.8, env.sun.intensity * 0.42));
    }
  }
  if (track && mode === 'track') track.update(dt, camera);
  if (sky && sky.update) sky.update(dt, camera);
  if (nature && mode === 'track') nature.update(dt, camera);
  if (post && post.render) post.render(scene, camera);
  else renderer.render(scene, camera);
}

async function init() {
  if (mode !== 'lineup') {
    const entry = CIRCUITS.find(c => c.id === circuitId) || CIRCUITS.find(c => c.id === 'spa') || CIRCUITS[0];
    const circuit = await entry.load();
    track = await buildTrack(circuit, { quality, renderer });
    scene.add(track.group);
    env = track.applyEnvironment(scene, renderer) || {};
  } else {
    scene.background = new THREE.Color(0x9ec4e8);
    scene.fog = new THREE.FogExp2(0xb8d3ea, 0.0022);
    const sun = new THREE.DirectionalLight(0xfff4df, 3.1);
    sun.position.set(140, 190, 120);
    sun.castShadow = quality !== 'low';
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -65;
    sun.shadow.camera.right = 65;
    sun.shadow.camera.top = 50;
    sun.shadow.camera.bottom = -40;
    sun.shadow.camera.near = 20;
    sun.shadow.camera.far = 520;
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.04;
    scene.add(sun);
    scene.add(sun.target);
    const hemi = new THREE.HemisphereLight(0x9ac5f2, 0x3b4928, 0.85);
    scene.add(hemi);
    env = { sun, hemi, isNight: false };
  }
  if (env.sun) env.sun.userData.manualTarget = true;

  // Use sky module if available
  try {
    const sm = await import('../js/drive/look/sky.js');
    if (sm && sm.createSky) {
      sky = await sm.createSky({ renderer, scene, quality, preset: env.isNight ? 'night' : 'partly_cloudy' });
      const dome = scene.getObjectByName('sky');
      if (dome && sky.background !== dome) dome.visible = false;
      if (env.sun && sky.sun) {
        const d = env.sun.position.clone().sub(env.sun.target.position).length() || 320;
        env.sun.userData._off = sky.sun.direction.clone().normalize().multiplyScalar(d);
        env.sun.position.copy(env.sun.target.position).add(env.sun.userData._off);
        if (sky.sun.color) env.sun.color.copy(sky.sun.color);
        if (sky.sun.intensity != null) env.sun.intensity = sky.sun.intensity;
      }
      if (sky.exposure != null) renderer.toneMappingExposure = sky.exposure;
    }
  } catch (_) { /* fallback to track.applyEnvironment sky */ }

  // Use stable broadcast postfx by default; pass ?post=new to test drive/look/post.js
  if (Q.get('post') === 'new') {
    try {
      const pm = await import('../js/drive/look/post.js');
      post = (pm.createPostFX || pm.createPost)(renderer, { quality, night: !!env.isNight, samples: 4 });
    } catch (_) {
      post = createPostFX(renderer, { quality, night: !!env.isNight, samples: 4 });
    }
  } else {
    post = createPostFX(renderer, { quality, night: !!env.isNight, samples: 4 });
  }
  post.setSize(window.innerWidth, window.innerHeight, renderer.getPixelRatio());

  const protos = buildFloraPrototypes(THREE);
  lineupGroup = buildLineup(protos);
  scene.add(lineupGroup);

  if (track) {
    nature = await createNature({ renderer, scene, track, quality, sky, camera });
    placeOnTrack(curS, curD);
  }
  setMode(mode);

  window.__dev = {
    mode: (m) => { setMode(m); renderOnce(0.016); return mode; },
    place: (sMetres, dMetres = 0) => {
      if (mode !== 'track') setMode('track');
      placeOnTrack(sMetres, dMetres);
      renderOnce(0.016);
      return { s: curS, d: curD, x: anchor.x, y: anchor.y, z: anchor.z };
    },
    cam: (pos, look, fov = 54, frame) => {
      camSpec.pos = pos;
      camSpec.look = look;
      camSpec.fov = fov;
      camSpec.frame = frame || (mode === 'lineup' ? 'world' : 'track');
      renderOnce(0.016);
    },
    sun: (azDeg, elDeg) => { setSunAngles(azDeg, elDeg); renderOnce(0.016); },
    quality: (q) => { quality = q; nature.setQuality(q); renderOnce(0.016); },
    wind: (str, dirDeg) => {
      const r = dirDeg != null ? THREE.MathUtils.degToRad(dirDeg) : undefined;
      nature.setWind(str, r);
      if (lineupUniforms && typeof str === 'number') lineupUniforms.uWindStrength.value = str;
    },
    legacy: (v) => {
      const veg = track?.group?.userData?.vegetation;
      if (veg) veg.setVisible(!!v);
      if (nature) nature.group.visible = !v && mode === 'track';
      renderOnce(0.016);
    },
  };

  window.__stats = () => {
    const ri = renderer.info.render;
    return {
      mode,
      quality,
      fps: Math.round(1 / Math.max(0.001, emaDt)),
      frameMs: +(emaDt * 1000).toFixed(1),
      rendererCalls: ri.calls,
      rendererTris: ri.triangles,
      nature: nature ? nature.stats() : null,
    };
  };

  // Warm up shaders + first frames before marking ready
  renderOnce(0.016);
  renderOnce(0.016);
  window.__ready = true;

  function loop(now) {
    const dt = Math.min(0.05, Math.max(0.001, (now - lastT) / 1000));
    lastT = now;
    emaDt = emaDt * 0.9 + dt * 0.1;
    renderOnce(dt);
    if (showHud && hudEl) {
      const st = window.__stats();
      const ns = st.nature || {};
      hudEl.textContent = `${st.mode} | ${st.quality} | ${st.fps} fps (${st.frameMs}ms)\n` +
        `renderer: ${st.rendererCalls} calls, ${(st.rendererTris / 1000).toFixed(0)}k tris\n` +
        `nature: ${ns.visibleTrees}/${ns.totalPlaced} trees [${(ns.lodCounts || []).join('/')}] | ${ns.drawCallsInView} calls, ${((ns.trianglesInView || 0) / 1000).toFixed(0)}k tris`;
    }
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
}

init().catch(err => {
  console.error('[nature dev init]', err);
  window.__ready = false;
});
