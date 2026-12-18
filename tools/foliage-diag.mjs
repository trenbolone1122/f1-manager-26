// Diagnostic & before/after foliage capture harness (1920x1080 high tier).
// Runs driven-race (chase, tcam, stopped-next-to-trees, 300 km/h strip),
// watched-race (TV, heli), comparison circuits (Spa, Monza, Suzuka, Singapore),
// and close species turntables (L0/L1/L2 + 4 angles + 1:1 native crops),
// emitting compact labeled JPEG contact sheets under out/nature_artist/foliage/<tag>/.
//
// Usage:
//   node tools/foliage-diag.mjs --tag before
//   node tools/foliage-diag.mjs --tag after
//   node tools/foliage-diag.mjs --tag iter1 --only shanghai,turntable
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const arg = (k, d) => {
  const i = process.argv.indexOf('--' + k);
  return i > 0 && i + 1 < process.argv.length ? process.argv[i + 1] : d;
};
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const TAG = arg('tag', 'before');
const OUT = path.resolve(arg('out', path.join(ROOT, 'out/nature_artist/foliage', TAG)));
const ONLY = new Set((arg('only', 'shanghai,watched,compare,turntable')).split(',').filter(Boolean));
const QUALITY = arg('quality', 'high');
fs.mkdirSync(OUT, { recursive: true });
const RAW = path.join(OUT, 'raw');
fs.mkdirSync(RAW, { recursive: true });

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.webp': 'image/webp', '.json': 'application/json',
  '.woff2': 'font/woff2', '.glb': 'model/gltf-binary', '.hdr': 'application/octet-stream',
  '.ktx2': 'image/ktx2', '.wasm': 'application/wasm', '.bin': 'application/octet-stream',
  '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav',
};

const TURNTABLE_HTML = `<!doctype html>
<html><head><meta charset="utf-8"><style>
html,body{margin:0;padding:0;overflow:hidden;background:#8ab4dc;}
canvas{display:block;width:100vw;height:100vh;}
#hud{position:fixed;left:12px;top:10px;background:rgba(10,14,18,0.72);color:#eef4f8;
  font:13px/1.35 ui-monospace,Menlo,monospace;padding:6px 10px;border-radius:4px;white-space:pre;}
</style>
<script type="importmap">{"imports":{"three":"./js/vendor/three/three.module.js","three/addons/":"./js/vendor/three/addons/"}}</script>
</head><body><div id="hud">booting...</div><script type="module">
import * as THREE from 'three';
import { registerFloraSpecies, buildFloraPrototypes } from './js/drive/world/flora/index.js';
import { EAST_ASIA_SPECIES } from './js/drive/world/flora/east_asia.js';
import { JAPAN_SPECIES } from './js/drive/world/flora/japan.js';
import { NORTHERN_EU_SPECIES } from './js/drive/world/flora/northern_eu.js';
import { MEDITERRANEAN_SPECIES } from './js/drive/world/flora/mediterranean.js';
import { AMERICAS_AUS_SPECIES } from './js/drive/world/flora/americas_aus.js';
import { getFloraAtlases } from './js/drive/world/flora/atlas.js';
import { createFloraMaterials } from './js/drive/world/flora/foliage-material.js';
import { bakeSpeciesImpostors } from './js/drive/world/flora/impostor-baker.js';
import { buildImpostorBillboardGeo } from './js/drive/world/flora/canopy.js';

registerFloraSpecies(MEDITERRANEAN_SPECIES);
registerFloraSpecies(AMERICAS_AUS_SPECIES);
registerFloraSpecies(EAST_ASIA_SPECIES);
registerFloraSpecies(NORTHERN_EU_SPECIES);
registerFloraSpecies(JAPAN_SPECIES);

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(1);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.06;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x98bfe4);
scene.fog = new THREE.FogExp2(0xb6d2ea, 0.0012);

const camera = new THREE.PerspectiveCamera(36, window.innerWidth / window.innerHeight, 0.2, 1200);
const sun = new THREE.DirectionalLight(0xfff4df, 3.1);
sun.position.set(110, 155, 125);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -40; sun.shadow.camera.right = 40;
sun.shadow.camera.top = 40; sun.shadow.camera.bottom = -16;
sun.shadow.camera.near = 20; sun.shadow.camera.far = 400;
sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.04;
scene.add(sun); scene.add(sun.target);
scene.add(new THREE.HemisphereLight(0x9ec8f2, 0x42502f, 0.92));

const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(600, 600),
  new THREE.MeshStandardMaterial({ color: 0x4b5c36, roughness: 0.94, metalness: 0.0 })
);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

const stage = new THREE.Group();
scene.add(stage);
const hud = document.getElementById('hud');

const protos = buildFloraPrototypes(THREE);
const atlases = getFloraAtlases(THREE);
const uniforms = {
  uTime: { value: 0 },
  uWindStrength: { value: 0.0 },
  uWindDir: { value: new THREE.Vector2(1, 0) },
  uSunDir: { value: sun.position.clone().normalize() },
  uSunColor: { value: new THREE.Color(0xfff4df).multiplyScalar(1.22) },
  uGroundColor: { value: new THREE.Color(0x4b5c36) },
  uHazeColor: { value: new THREE.Color(0xb6d2ea) },
  uNightFactor: { value: 0.0 },
  uOvercast: { value: 0.0 },
  uStorm: { value: 0.0 },
  uAlphaToCov: { value: 1.0 },
  uImpostorAlbedo: { value: null },
  uImpostorNormal: { value: null },
  uImpostorRows: { value: 1.0 },
  uImpostorCols: { value: 12.0 },
  uHasImpostor: { value: 0.0 },
};
const mats = createFloraMaterials(uniforms, atlases);
if (mats.foliageMat) { mats.foliageMat.alphaToCoverage = true; mats.foliageMat.needsUpdate = true; }
if (mats.foliageFarMat) { mats.foliageFarMat.alphaToCoverage = true; mats.foliageFarMat.needsUpdate = true; }

const impostors = new Map();
async function ensureImpostors(names) {
  const trees = names.filter((n) => {
    const sp = protos.species[n];
    return sp && (sp.category === 'tree' || sp.category === 'palm') && sp.lods.length >= 3 && !impostors.has(n);
  });
  for (let i = 0; i < trees.length; i += 4) {
    const chunk = trees.slice(i, i + 4);
    const bake = await bakeSpeciesImpostors(THREE, renderer, chunk, protos, atlases);
    if (bake && bake.speciesMeta) {
      for (const k of chunk) {
        if (bake.speciesMeta[k]) impostors.set(k, { bake, meta: bake.speciesMeta[k] });
      }
    }
  }
}

function clearStage() {
  while (stage.children.length) {
    const ch = stage.children.pop();
    ch.traverse((o) => { if (o.isMesh && o.geometry) o.geometry.dispose(); });
  }
}

function makeInst(geo, mat, depthMat, matrix, castShadow) {
  const g = geo.clone();
  g.setAttribute('aInstFadeOut', new THREE.InstancedBufferAttribute(new Float32Array([0.0]), 1));
  const mesh = new THREE.InstancedMesh(g, mat, 1);
  mesh.setMatrixAt(0, matrix);
  mesh.setColorAt(0, new THREE.Color(1, 1, 1));
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.frustumCulled = false;
  mesh.castShadow = !!castShadow;
  mesh.receiveShadow = true;
  if (depthMat) mesh.customDepthMaterial = depthMat;
  return mesh;
}

function addLod(name, lod, x, z, yaw) {
  const info = protos.species[name];
  const l = info.lods[Math.min(lod, info.lods.length - 1)];
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(x, 0, z),
    new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw),
    new THREE.Vector3(1, 1, 1)
  );
  const isTree = info.category === 'tree' || info.category === 'palm';
  if (lod === 2 && isTree && impostors.has(name)) {
    const { bake, meta } = impostors.get(name);
    uniforms.uImpostorAlbedo.value = bake.albedoTex;
    uniforms.uImpostorNormal.value = bake.normalTex;
    uniforms.uImpostorRows.value = bake.rows;
    uniforms.uImpostorCols.value = bake.cols;
    uniforms.uHasImpostor.value = 1.0;
    const impGeo = buildImpostorBillboardGeo(THREE, { row: meta.row, minY: meta.minY, maxY: meta.maxY, halfW: meta.halfW });
    stage.add(makeInst(impGeo, mats.foliageFarMat, mats.foliageFarDepthMat, m, false));
    return;
  }
  if (l.woodGeo && l.woodTris > 0) stage.add(makeInst(l.woodGeo, mats.barkMat, null, m, true));
  if (l.foliageGeo && l.foliageTris > 0) {
    const far = lod === 2 && isTree;
    stage.add(makeInst(l.foliageGeo, far ? mats.foliageFarMat : mats.foliageMat, far ? mats.foliageFarDepthMat : mats.foliageDepthMat, m, lod < 2));
  }
}

window.__tt = {
  async prep(names) { await ensureImpostors(names); },
  show(name, view = 'trio', yawDeg = 0) {
    clearStage();
    const info = protos.species[name];
    if (!info) throw new Error('unknown ' + name);
    const isTree = (info.category === 'tree' || info.category === 'palm') && info.lods.length >= 3;
    const h = Math.max(1.2, info.height);
    const r = Math.max(0.9, info.radius);
    const yaw = (yawDeg * Math.PI) / 180;
    if (view === 'trio') {
      const gap = Math.max(r * 2.2, h * 0.7, 3.2);
      if (isTree) {
        addLod(name, 0, -gap, 0, yaw);
        addLod(name, 1, 0, 0, yaw);
        addLod(name, 2, gap, 0, yaw);
      } else {
        addLod(name, 0, -gap * 0.55, 0, yaw);
        addLod(name, Math.min(1, info.lods.length - 1), gap * 0.55, 0, yaw);
      }
      const spanW = isTree ? (gap * 2 + r * 2.2) : (gap * 1.1 + r * 2.2);
      const fovRad = THREE.MathUtils.degToRad(34);
      const asp = window.innerWidth / window.innerHeight;
      const dist = Math.max((h * 1.32) / (2 * Math.tan(fovRad * 0.5)), (spanW * 1.08) / (2 * Math.tan(fovRad * 0.5) * asp), 5.5);
      camera.fov = 34; camera.updateProjectionMatrix();
      camera.position.set(0, h * 0.48 + 0.5, dist);
      camera.lookAt(0, h * 0.46, 0);
    } else if (view === 'angle') {
      addLod(name, 0, 0, 0, yaw);
      const fovRad = THREE.MathUtils.degToRad(36);
      const dist = Math.max((h * 1.24) / (2 * Math.tan(fovRad * 0.5)), (r * 2.6) / (2 * Math.tan(fovRad * 0.5)), 4.2);
      camera.fov = 36; camera.updateProjectionMatrix();
      camera.position.set(0, h * 0.45 + 0.35, dist);
      camera.lookAt(0, h * 0.46, 0);
    } else if (view === 'crown_close') {
      addLod(name, 0, 0, 0, yaw);
      const dist = Math.max(r * 1.45, h * 0.48, 3.0);
      camera.fov = 36; camera.updateProjectionMatrix();
      camera.position.set(dist * 0.25, Math.max(1.5, h * 0.56), dist);
      camera.lookAt(0, h * 0.58, 0);
    }
    sun.target.position.set(0, h * 0.35, 0);
    sun.target.updateMatrixWorld();
    const l0 = info.lods[0];
    const l1 = info.lods[Math.min(1, info.lods.length - 1)];
    const l2 = info.lods[info.lods.length - 1];
    hud.textContent = name + ' [' + view + ' yaw=' + yawDeg + 'deg] h=' + h.toFixed(1) + 'm r=' + r.toFixed(1)
      + 'm | L0:' + l0.totalTris + '(w' + l0.woodTris + '/f' + l0.foliageTris + ') L1:' + l1.totalTris
      + '(w' + l1.woodTris + '/f' + l1.foliageTris + ') L2:' + (impostors.has(name) ? '2-baked' : l2.totalTris);
    renderer.render(scene, camera);
    renderer.render(scene, camera);
    return {
      name, height: +h.toFixed(2), radius: +r.toFixed(2), sink: +l0.bounds[1].toFixed(2),
      l0Tris: l0.totalTris, l0Wood: l0.woodTris, l0Fol: l0.foliageTris,
      l1Tris: l1.totalTris, l1Wood: l1.woodTris, l1Fol: l1.foliageTris,
      l2Tris: impostors.has(name) ? 2 : l2.totalTris,
    };
  },
};
window.__ready = true;
</script></body></html>`;

const server = http.createServer((req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/favicon.ico') { res.writeHead(204); return res.end(); }
  if (p === '/__turntable.html') {
    res.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'no-store' });
    return res.end(TURNTABLE_HTML);
  }
  const f = path.join(ROOT, p === '/' ? 'drive.html' : p);
  if (!f.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  if (req.method === 'HEAD') {
    return fs.stat(f, (e, st) => {
      if (e || !st.isFile()) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'content-length': st.size, 'cache-control': 'no-store' });
      res.end();
    });
  }
  fs.readFile(f, (e, data) => {
    if (e) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(data);
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

let chromium;
try { ({ chromium } = await import('playwright-core')); }
catch {
  const g = execSync('npm root -g').toString().trim();
  ({ chromium } = createRequire(g + '/')('playwright-core'));
}

const FLAGS = (process.env.CHROME_FLAGS || '--use-angle=gl-egl --ignore-gpu-blocklist --enable-gpu-rasterization')
  .split(' ').filter(Boolean)
  .concat(['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--hide-scrollbars']);
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: FLAGS });

const summary = { tag: TAG, quality: QUALITY, errors: [], warnings: [], driven: {}, watched: {}, turntables: {} };

function hookErrors(page, label) {
  const errs = [];
  const warns = [];
  const okUrls = new Set();
  page.on('console', (m) => {
    if (m.type() === 'error') errs.push(`[${label} error] ${m.text().slice(0, 300)}`);
    else if (m.type() === 'warning' && /WebGL|GL_|three|shader|program/i.test(m.text())) {
      warns.push(`[${label} warn] ${m.text().slice(0, 300)}`);
    }
  });
  page.on('pageerror', (e) => errs.push(`[${label} pageerror] ${String(e && e.stack || e).slice(0, 400)}`));
  page.on('response', (r) => {
    if (r.status() >= 200 && r.status() < 300) okUrls.add(r.url());
    else if (r.status() >= 400) errs.push(`[${label} http ${r.status()}] ${r.url().slice(0, 200)}`);
  });
  return { errs, warns };
}

async function makeSheet(page, tiles, cols, tileW, tileH, outFile, title = '') {
  const rows = Math.ceil(tiles.length / cols);
  const headerH = title ? 36 : 0;
  const W = cols * tileW;
  const H = headerH + rows * tileH;
  const dataUrls = tiles.map((t) => ({
    label: t.label,
    src: 'data:image/jpeg;base64,' + fs.readFileSync(t.file).toString('base64'),
    crop: t.crop || null,
  }));
  const b64 = await page.evaluate(async ({ dataUrls, cols, tileW, tileH, W, H, headerH, title }) => {
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const g = c.getContext('2d');
    g.fillStyle = '#0d1117';
    g.fillRect(0, 0, W, H);
    if (title) {
      g.fillStyle = '#eef4f8';
      g.font = 'bold 18px ui-monospace, Menlo, monospace';
      g.fillText(title, 12, 24);
    }
    for (let i = 0; i < dataUrls.length; i++) {
      const it = dataUrls[i];
      const img = await new Promise((res, rej) => {
        const im = new Image();
        im.onload = () => res(im);
        im.onerror = rej;
        im.src = it.src;
      });
      const col = i % cols;
      const row = Math.floor(i / cols);
      const dx = col * tileW;
      const dy = headerH + row * tileH;
      if (it.crop) {
        const [sx, sy, sw, sh] = it.crop;
        g.drawImage(img, sx, sy, sw, sh, dx, dy, tileW, tileH);
      } else {
        g.drawImage(img, dx, dy, tileW, tileH);
      }
      g.fillStyle = 'rgba(8,12,16,0.76)';
      g.fillRect(dx, dy, tileW, 24);
      g.fillStyle = '#f2f6fa';
      g.font = '13px ui-monospace, Menlo, monospace';
      g.fillText(it.label, dx + 8, dy + 17);
      g.strokeStyle = 'rgba(255,255,255,0.18)';
      g.strokeRect(dx + 0.5, dy + 0.5, tileW - 1, tileH - 1);
    }
    return c.toDataURL('image/jpeg', 0.87).split(',')[1];
  }, { dataUrls, cols, tileW, tileH, W, H, headerH, title });
  fs.writeFileSync(outFile, Buffer.from(b64, 'base64'));
  console.log(`sheet -> ${path.relative(ROOT, outFile)} (${(fs.statSync(outFile).size / 1024).toFixed(0)} KB)`);
}

async function bootDrive(page, circuit, quality, mode = 'race') {
  const url = `http://127.0.0.1:${port}/drive.html?go=1&mute=1&capture=1&circuit=${circuit}&mode=${mode}&auto=1&quality=${quality}`;
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  for (let k = 0; k < 360; k++) {
    const st = await page.evaluate(() => ({
      running: !!(window.__drive && window.__drive.running),
      error: window.__drive && window.__drive.error,
    }));
    if (st.running) return true;
    if (st.error) throw new Error(`drive boot failed (${circuit}): ${st.error}`);
    await page.waitForTimeout(200);
  }
  throw new Error(`drive boot timeout (${circuit})`);
}

async function captureDriveCircuit(page, circuit, spots, { includeStopped = false, includeMotion = false } = {}) {
  console.log(`[driven] loading ${circuit} (${QUALITY})...`);
  await bootDrive(page, circuit, QUALITY, 'race');
  const diag = await page.evaluate(() => {
    const menu = document.getElementById('menu');
    if (menu) menu.style.display = 'none';
    window.__drive.freeze = true;
    const { view } = window.__drive;
    const nat = view.look?.nature;
    const trees = nat?.getTreePlacements ? nat.getTreePlacements() : [];
    const spCounts = {};
    for (const t of trees) spCounts[t.sp] = (spCounts[t.sp] || 0) + 1;
    // Collect material flags for diagnosis
    const matInfo = [];
    if (nat?.group) {
      const seen = new Set();
      nat.group.traverse((o) => {
        if (o.isMesh && o.material && !seen.has(o.material)) {
          seen.add(o.material);
          const m = o.material;
          matInfo.push({
            name: m.name || o.name || 'mat',
            alphaTest: m.alphaTest,
            alphaToCoverage: !!m.alphaToCoverage,
            transparent: !!m.transparent,
            side: m.side,
            uAlphaToCov: m.userData?.uniforms?.uAlphaToCov?.value ?? null,
          });
        }
      });
    }
    return {
      lapLen: view.path?.length || 0,
      treeCount: trees.length,
      spCounts,
      matInfo,
      msaa: view.renderer?.getContextAttributes?.()?.antialias ?? null,
      dpr: view.renderer?.getPixelRatio?.() ?? null,
    };
  });
  console.log(`[driven] ${circuit}: lap=${diag.lapLen.toFixed(0)}m trees=${diag.treeCount} species=${JSON.stringify(diag.spCounts)}`);

  const chaseTiles = [];
  const tcamTiles = [];
  const stoppedTiles = [];
  const motionTiles = [];
  const spotStats = [];

  for (let idx = 0; idx < spots.length; idx++) {
    const sVal = spots[idx];
    // 1) Chase at speed (76 m/s ~ 274 km/h)
    const stChase = await page.evaluate((s) => {
      const { world, view } = window.__drive;
      view.setFreeCam(null);
      if (view.player?.car?.group) view.player.car.group.visible = true;
      world.body.place(s, 0, 76);
      view.setCamera('chase');
      if (view.look?.nature?.snapLods) view.look.nature.snapLods();
      for (let i = 0; i < 6; i++) { view.update(1 / 60, { paused: false, ctl: {} }); view.render(); }
      const rInfo = view.renderer?.info?.render || { calls: 0, triangles: 0 };
      let vs = { calls: rInfo.calls, triangles: rInfo.triangles };
      try { vs = view.stats(); } catch (_) {}
      return { vs, ns: view.look?.nature?.stats ? view.look.nature.stats() : null };
    }, sVal);
    const fChase = path.join(RAW, `${circuit}_s${idx + 1}_${sVal}_chase.jpg`);
    await page.screenshot({ path: fChase, type: 'jpeg', quality: 90 });
    const ns = stChase.ns || {};
    chaseTiles.push({
      file: fChase,
      label: `${circuit} #${idx + 1} s=${sVal} chase | calls=${stChase.vs.calls} tris=${(stChase.vs.triangles / 1000).toFixed(0)}k | fol=${ns.drawCalls || 0}c/${((ns.tris || 0) / 1000).toFixed(0)}k L0:${ns.lodCounts?.[0] || 0} L1:${ns.lodCounts?.[1] || 0} L2:${ns.lodCounts?.[2] || 0}`,
    });

    // 2) T-cam at speed
    const stTcam = await page.evaluate((s) => {
      const { world, view } = window.__drive;
      view.setFreeCam(null);
      world.body.place(s, 0, 76);
      view.setCamera('tcam');
      if (view.look?.nature?.snapLods) view.look.nature.snapLods();
      for (let i = 0; i < 6; i++) { view.update(1 / 60, { paused: false, ctl: {} }); view.render(); }
      const rInfo = view.renderer?.info?.render || { calls: 0, triangles: 0 };
      let vs = { calls: rInfo.calls, triangles: rInfo.triangles };
      try { vs = view.stats(); } catch (_) {}
      return { vs, ns: view.look?.nature?.stats ? view.look.nature.stats() : null };
    }, sVal);
    const fTcam = path.join(RAW, `${circuit}_s${idx + 1}_${sVal}_tcam.jpg`);
    await page.screenshot({ path: fTcam, type: 'jpeg', quality: 90 });
    tcamTiles.push({
      file: fTcam,
      label: `${circuit} #${idx + 1} s=${sVal} tcam | calls=${stTcam.vs.calls} tris=${(stTcam.vs.triangles / 1000).toFixed(0)}k`,
    });

    // 3) Stopped next to the nearest roadside trees at this spot
    if (includeStopped) {
      const stopInfo = await page.evaluate((s) => {
        const { world, view } = window.__drive;
        world.body.place(s, 0, 0);
        const p = view.path.toWorld(s, 0, {});
        const tang = view.path.toWorld((s + 15) % view.path.length, 0, {});
        const trees = view.look?.nature?.getTreePlacements ? view.look.nature.getTreePlacements() : [];
        // Pick nearest roadside tree within 15..55m ahead/beside track
        let best = null, bestScore = Infinity;
        for (const t of trees) {
          const dx = t.x - p.x, dz = t.z - p.z;
          const d = Math.hypot(dx, dz);
          if (d < 10 || d > 70) continue;
          if (d < bestScore) { bestScore = d; best = t; }
        }
        if (best) {
          // Place player-height stopped eye near track edge looking squarely at the tree crown & trunk
          const vx = p.x - best.x, vz = p.z - best.z;
          const vd = Math.max(1, Math.hypot(vx, vz));
          const camDist = Math.min(26, Math.max(16, vd));
          const cx = best.x + (vx / vd) * camDist;
          const cz = best.z + (vz / vd) * camDist;
          const cy = Math.max(p.y + 1.9, best.y + 2.2);
          const lookY = best.y + Math.min(8.5, Math.max(4.5, (best.sy || 1) * 5.8));
          view.setFreeCam({ pos: [cx, cy, cz], look: [best.x, lookY, best.z], fov: 44, frame: 'world' });
        } else {
          view.setFreeCam({ pos: [p.x, p.y + 2.2, p.z], look: [tang.x, tang.y + 4.5, tang.z], fov: 46, frame: 'world' });
        }
        if (view.look?.nature?.snapLods) view.look.nature.snapLods();
        for (let i = 0; i < 6; i++) { view.update(1 / 60, { paused: false, ctl: {} }); view.render(); }
        return {
          treeSp: best ? best.sp : 'none',
          dist: best ? +bestScore.toFixed(1) : 0,
          ns: view.look?.nature?.stats ? view.look.nature.stats() : null,
        };
      }, sVal);
      const fStop = path.join(RAW, `${circuit}_s${idx + 1}_${sVal}_stopped.jpg`);
      await page.screenshot({ path: fStop, type: 'jpeg', quality: 92 });
      stoppedTiles.push({
        file: fStop,
        label: `${circuit} #${idx + 1} s=${sVal} stopped -> ${stopInfo.treeSp} (d=${stopInfo.dist}m)`,
      });
    }

    spotStats.push({
      s: sVal,
      chaseCalls: stChase.vs.calls,
      chaseTris: stChase.vs.triangles,
      folCalls: ns.drawCalls || 0,
      folTris: ns.tris || 0,
      folInst: ns.totalInst || 0,
      lods: ns.lodCounts || [],
    });
  }

  // Optional 300 km/h (83.3 m/s) 6-frame motion strip to catch shimmer / LOD pops
  if (includeMotion) {
    const baseS = 1050;
    const speed = 83.33; // 300 km/h
    const stepDt = 0.14; // ~11.7 m between frames across 70m of dense avenue trees
    for (let f = 0; f < 6; f++) {
      const sNow = (baseS + f * speed * stepDt) % diag.lapLen;
      const st = await page.evaluate(({ s, spd, first }) => {
        const { world, view } = window.__drive;
        view.setFreeCam(null);
        world.body.place(s, 0, spd);
        view.setCamera('tcam');
        if (first && view.look?.nature?.snapLods) view.look.nature.snapLods();
        view.update(1 / 60, { paused: false, ctl: {} });
        view.render();
        return { ns: view.look?.nature?.stats ? view.look.nature.stats() : null };
      }, { s: sNow, spd: speed, first: f === 0 });
      const fMot = path.join(RAW, `${circuit}_motion300_f${f}.jpg`);
      await page.screenshot({ path: fMot, type: 'jpeg', quality: 90 });
      const ns = st.ns || {};
      motionTiles.push({
        file: fMot,
        label: `300km/h f${f} s=${sNow.toFixed(0)} | L0:${ns.lodCounts?.[0] || 0} L1:${ns.lodCounts?.[1] || 0} L2:${ns.lodCounts?.[2] || 0}`,
      });
    }
  }

  return { diag, spotStats, chaseTiles, tcamTiles, stoppedTiles, motionTiles };
}

const helperPage = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
await helperPage.setContent('<html><body></body></html>');

// ------------------------------------------------------------------ 1. Shanghai Driven (8 spots)
if (ONLY.has('shanghai')) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  const { errs, warns } = hookErrors(page, 'shanghai-driven');
  const shSpots = [350, 1050, 1750, 2450, 3150, 3850, 4450, 5050];
  const res = await captureDriveCircuit(page, 'shanghai', shSpots, { includeStopped: true, includeMotion: true });
  summary.driven.shanghai = { diag: res.diag, spots: res.spotStats };
  summary.errors.push(...errs); summary.warnings.push(...warns);
  await page.close();

  await makeSheet(helperPage, res.chaseTiles, 2, 960, 540, path.join(OUT, 'shanghai_driven_chase.jpg'), `Shanghai (China GP) — Driven Chase 1080p [${QUALITY}, ${TAG}]`);
  await makeSheet(helperPage, res.tcamTiles, 2, 960, 540, path.join(OUT, 'shanghai_driven_tcam.jpg'), `Shanghai (China GP) — Driven T-Cam 1080p [${QUALITY}, ${TAG}]`);
  await makeSheet(helperPage, res.stoppedTiles, 2, 960, 540, path.join(OUT, 'shanghai_stopped_trees.jpg'), `Shanghai (China GP) — Stopped Next to Trees 1080p [${QUALITY}, ${TAG}]`);
  await makeSheet(helperPage, res.motionTiles, 3, 640, 360, path.join(OUT, 'shanghai_motion_300kmh.jpg'), `Shanghai — 300 km/h Motion Strip (s=1050..1110) [${QUALITY}, ${TAG}]`);

  // 1:1 native 1080p center/upper-center crops of 6 stopped shots so we can inspect individual cards/alpha edges/silhouettes at full resolution
  const cropTiles = [0, 1, 2, 4, 5, 7].map((i) => ({
    file: res.stoppedTiles[i].file,
    label: `1:1 native crop — ${res.stoppedTiles[i].label}`,
    crop: [480, 140, 960, 540],
  }));
  await makeSheet(helperPage, cropTiles, 2, 960, 540, path.join(OUT, 'shanghai_crops_1to1.jpg'), `Shanghai — 1:1 Native 1080p Crops of Stopped Trees [${QUALITY}, ${TAG}]`);
}

// ------------------------------------------------------------------ 2. Shanghai Watched (TV + Heli)
if (ONLY.has('watched')) {
  console.log('[watched] loading shanghai session (high)...');
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  const { errs, warns } = hookErrors(page, 'shanghai-watched');
  const url = `http://127.0.0.1:${port}/dev/fm_race_engineer-session.html?circuit=shanghai&laps=5&weather=dry&q=${QUALITY}&autostart=1&speed=4`;
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  let ready = false;
  for (let k = 0; k < 400; k++) {
    const st = await page.evaluate(() => ({
      ready: !!(window.__fm && window.__fm.ready && window.__fm.view && !window.__fm.view.flat),
      err: window.__sessionError || null,
    }));
    if (st.ready) { ready = true; break; }
    if (st.err) throw new Error('watched boot failed: ' + st.err);
    await page.waitForTimeout(250);
  }
  if (!ready) throw new Error('watched boot timeout');

  const watchedTiles = [];
  const timestamps = [10, 28, 52, 78];
  for (const targetT of timestamps) {
    for (let step = 0; step < 2000; step++) {
      const curT = await page.evaluate(() => {
        const fm = window.__fm;
        if (fm.waiting) fm.api.start();
        return fm.race ? fm.race.snapshot().t : 0;
      });
      if (curT >= targetT) break;
      await page.evaluate(() => { if (typeof window.advanceTime === 'function') window.advanceTime(120); });
      if (step % 8 === 7) await page.waitForTimeout(16);
    }
    for (const cam of ['tv', 'heli']) {
      await page.evaluate((c) => {
        const fm = window.__fm;
        fm.api.pause();
        fm.api.camera(c);
        const hud = document.querySelector('.rc-hud');
        if (hud) hud.style.visibility = 'hidden';
        if (typeof window.advanceTime === 'function') window.advanceTime(32);
      }, cam);
      await page.waitForTimeout(250);
      const st = await page.evaluate(() => {
        const v = window.__fm.view;
        const rInfo = v.renderer?.info?.render || { calls: 0, triangles: 0 };
        try { return v.stats(); } catch (_) { return { calls: rInfo.calls, triangles: rInfo.triangles }; }
      });
      const f = path.join(RAW, `shanghai_watched_t${targetT}_${cam}.jpg`);
      await page.screenshot({ path: f, type: 'jpeg', quality: 90 });
      watchedTiles.push({
        file: f,
        label: `Shanghai watched t=${targetT}s ${cam.toUpperCase()} | calls=${st.calls} tris=${(st.triangles / 1000).toFixed(0)}k`,
      });
    }
    await page.evaluate(() => { window.__fm.api.resume(); });
  }
  summary.watched.shanghai = { ready, frames: watchedTiles.length };
  summary.errors.push(...errs); summary.warnings.push(...warns);
  await page.close();

  await makeSheet(helperPage, watchedTiles, 2, 960, 540, path.join(OUT, 'shanghai_watched_tv_heli.jpg'), `Shanghai (China GP) — Watched Race TV & Heli 1080p [${QUALITY}, ${TAG}]`);
}

// ------------------------------------------------------------------ 3. Comparison Circuits (Spa, Monza, Suzuka, Singapore)
if (ONLY.has('compare')) {
  const compSpecs = [
    { id: 'spa', spots: [1650, 3800, 6200] },
    { id: 'monza', spots: [860, 2940, 4700] },
    { id: 'suzuka', spots: [950, 2580, 4400] },
    { id: 'marina-bay', spots: [500, 2810, 4100] },
  ];
  const compChase = [];
  const compTcam = [];
  for (const cs of compSpecs) {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
    const { errs, warns } = hookErrors(page, `cmp-${cs.id}`);
    const res = await captureDriveCircuit(page, cs.id, cs.spots, { includeStopped: false, includeMotion: false });
    summary.driven[cs.id] = { diag: res.diag, spots: res.spotStats };
    summary.errors.push(...errs); summary.warnings.push(...warns);
    await page.close();
    compChase.push(...res.chaseTiles);
    compTcam.push(...res.tcamTiles);
  }
  await makeSheet(helperPage, compChase, 3, 640, 360, path.join(OUT, 'compare_circuits_chase.jpg'), `Comparison — Spa / Monza / Suzuka / Singapore Chase 1080p [${QUALITY}, ${TAG}]`);
  await makeSheet(helperPage, compTcam, 3, 640, 360, path.join(OUT, 'compare_circuits_tcam.jpg'), `Comparison — Spa / Monza / Suzuka / Singapore T-Cam 1080p [${QUALITY}, ${TAG}]`);
}

// ------------------------------------------------------------------ 4. Shanghai Species Close Turntables
if (ONLY.has('turntable')) {
  console.log('[turntable] capturing Shanghai species...');
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const { errs, warns } = hookErrors(page, 'turntable');
  await page.goto(`http://127.0.0.1:${port}/__turntable.html`, { waitUntil: 'domcontentloaded' });
  for (let k = 0; k < 200; k++) {
    if (await page.evaluate(() => !!window.__ready)) break;
    await page.waitForTimeout(100);
  }
  const spList = ['broadleaf_camphor', 'broadleaf_ginkgo', 'broadleaf_willow', 'bush_bamboo', 'bush_understory_lush', 'grass_fence_tall'];
  await page.evaluate((names) => window.__tt.prep(names), spList);

  const trioTiles = [];
  const turnTiles = [];
  for (const sp of spList) {
    // Trio (L0 | L1 | L2)
    const info = await page.evaluate((s) => window.__tt.show(s, 'trio', 15), sp);
    summary.turntables[sp] = info;
    const fTrio = path.join(RAW, `tt_${sp}_trio.jpg`);
    await page.screenshot({ path: fTrio, type: 'jpeg', quality: 92 });
    trioTiles.push({
      file: fTrio,
      label: `${sp} L0|L1|L2 | L0=${info.l0Tris}t (w${info.l0Wood}/f${info.l0Fol}) L1=${info.l1Tris}t L2=${info.l2Tris}`,
    });

    // 4-angle turntable + crown close-up
    const views = [
      { v: 'angle', yaw: 0, tag: '0deg' },
      { v: 'angle', yaw: 90, tag: '90deg' },
      { v: 'angle', yaw: 180, tag: '180deg' },
      { v: 'crown_close', yaw: 35, tag: 'crown-close' },
    ];
    for (const vw of views) {
      await page.evaluate(({ s, v, yaw }) => window.__tt.show(s, v, yaw), { s: sp, v: vw.v, yaw: vw.yaw });
      const fA = path.join(RAW, `tt_${sp}_${vw.tag}.jpg`);
      await page.screenshot({ path: fA, type: 'jpeg', quality: 92 });
      turnTiles.push({ file: fA, label: `${sp} — ${vw.tag}` });
    }
  }
  summary.errors.push(...errs); summary.warnings.push(...warns);
  await page.close();

  await makeSheet(helperPage, trioTiles, 2, 960, 540, path.join(OUT, 'shanghai_species_lods.jpg'), `Shanghai Species — L0 / L1 / L2 Baked Impostor Side-by-Side [${TAG}]`);
  await makeSheet(helperPage, turnTiles, 4, 480, 270, path.join(OUT, 'shanghai_species_turntables.jpg'), `Shanghai Species — Turntable (0/90/180 deg + Crown Close-Up) [${TAG}]`);
}

await helperPage.close();
await browser.close();
server.close();

fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify(summary, null, 2));
console.log(`[done] tag=${TAG} errors=${summary.errors.length} warnings=${summary.warnings.length}`);
for (const e of summary.errors.slice(0, 20)) console.log('  ERR:', e);
if (summary.errors.length > 0) process.exitCode = 1;
