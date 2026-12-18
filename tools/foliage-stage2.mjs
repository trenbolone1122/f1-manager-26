// Stage 2 full-scope foliage verification harness:
//   - All 25 circuits: one driven-chase shot per circuit at the exact same tree-adjacent coordinate
//   - All 51 species: L0 / L1 / L2 baked impostor side-by-side + crown close-up turntables
//   - 4 circuits 300 km/h motion strips (shanghai, spa, monza, albert-park) — 6 consecutive frames each
//
// Usage:
//   node tools/foliage-stage2.mjs --tag before [--out /abs/or/rel/dir] [--only circuits,species,motion]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const args = process.argv.slice(2);
const arg = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 && i + 1 < args.length ? args[i + 1] : d; };
const TAG = arg('tag', 'before');
const QUALITY = arg('quality', 'high');
const ONLY = new Set(arg('only', 'circuits,species,motion').split(',').map(s => s.trim()).filter(Boolean));

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const BASE_OUT = path.resolve(arg('out', path.join(ROOT, 'out/nature_artist/foliage')));
const OUT = path.join(BASE_OUT, `s2_${TAG}`);
const TILES = path.join(OUT, 'tiles');
const SP_TILES = path.join(OUT, 'sp_tiles');
const RAW = path.join('/tmp', `fol_s2_raw_${TAG}_${process.pid}`);
for (const d of [OUT, TILES, SP_TILES, RAW]) fs.mkdirSync(d, { recursive: true });

const SPOTS_FILE = path.join(BASE_OUT, 's2_spots.json');

const CIRCUITS_25 = [
  'albert-park', 'baku', 'barcelona', 'cota', 'hungaroring',
  'interlagos', 'jeddah', 'las-vegas', 'lusail', 'madring',
  'marina-bay', 'mexico-city', 'miami', 'monaco', 'monza',
  'montreal', 'red-bull-ring', 'sakhir', 'sepang', 'shanghai',
  'silverstone', 'spa', 'suzuka', 'yas-marina', 'zandvoort',
];

const MOTION_CIRCUITS = [
  { id: 'shanghai', s0: 1050 },
  { id: 'spa', s0: 1650 },
  { id: 'monza', s0: 2920 },
  { id: 'albert-park', s0: 1200 },
];

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.json': 'application/json', '.woff2': 'font/woff2', '.glb': 'model/gltf-binary',
  '.hdr': 'application/octet-stream', '.ktx2': 'image/ktx2', '.wasm': 'application/wasm',
  '.bin': 'application/octet-stream', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav',
};

const TURNTABLE_HTML = `<!doctype html>
<html><head><meta charset="utf-8"><style>
html,body{margin:0;padding:0;overflow:hidden;background:#8ab4dc;}
canvas{display:block;width:100vw;height:100vh;}
</style></head><body>
<script type="importmap">{"imports":{"three":"/js/vendor/three/three.module.js"}}</script>
<script type="module">
import * as THREE from 'three';
import { buildFloraPrototypes } from '/js/drive/world/flora/index.js';
import { createFloraMaterials } from '/js/drive/world/flora/foliage-material.js';
import { bakeSpeciesImpostors } from '/js/drive/world/flora/impostor-baker.js';
import { buildImpostorBillboardGeo } from '/js/drive/world/flora/canopy.js';
import { getFloraAtlases } from '/js/drive/world/flora/atlas.js';

const W = 960, H = 540;
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: true });
renderer.setSize(W, H, false);
renderer.setPixelRatio(1);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color('#9ec4e6');

const sunDir = new THREE.Vector3(0.62, 0.64, 0.46).normalize();
const sun = new THREE.DirectionalLight('#fff2da', 2.8);
sun.position.copy(sunDir).multiplyScalar(45);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -28; sun.shadow.camera.right = 28;
sun.shadow.camera.top = 28; sun.shadow.camera.bottom = -28;
sun.shadow.camera.near = 2; sun.shadow.camera.far = 110;
sun.shadow.bias = -0.0005;
scene.add(sun);

const hemi = new THREE.HemisphereLight('#a8ceee', '#4e6338', 0.92);
scene.add(hemi);

const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(240, 240),
  new THREE.MeshStandardMaterial({ color: '#4d6033', roughness: 0.95, metalness: 0 })
);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

const camera = new THREE.PerspectiveCamera(36, W / H, 0.2, 400);
const protos = buildFloraPrototypes(THREE);
const atlases = getFloraAtlases(THREE);
const uniforms = {
  uTime: { value: 0.0 },
  uWindStrength: { value: 0.0 },
  uWindDir: { value: new THREE.Vector2(0.82, 0.57).normalize() },
  uSunDir: { value: sunDir.clone() },
  uSunColor: { value: new THREE.Color(1.0, 0.95, 0.85) },
  uGroundColor: { value: new THREE.Color(0.18, 0.25, 0.10) },
  uHazeColor: { value: new THREE.Color(0.62, 0.77, 0.90) },
  uNightFactor: { value: 0.0 },
  uOvercast: { value: 0.0 },
  uStorm: { value: 0.0 },
  uAlphaToCov: { value: 1.0 },
  uCars: {
    value: [
      new THREE.Vector4(0, 0, 0, 0),
      new THREE.Vector4(0, 0, 0, 0),
      new THREE.Vector4(0, 0, 0, 0),
      new THREE.Vector4(0, 0, 0, 0),
    ],
  },
};
const mats = createFloraMaterials(uniforms, atlases);
mats.foliageMat.alphaToCoverage = true;
mats.foliageFarMat.alphaToCoverage = true;

const impostors = new Map();
async function ensureImpostors(names) {
  const treeNames = names.filter(n => {
    const s = protos.species[n];
    return s && (s.category === 'tree' || s.category === 'palm') && !impostors.has(n);
  });
  for (const n of treeNames) {
    const bake = await bakeSpeciesImpostors(THREE, renderer, [n], protos, atlases);
    if (bake && bake.speciesMeta && bake.speciesMeta[n]) {
      impostors.set(n, { bake, meta: bake.speciesMeta[n] });
    }
  }
}

const stage = new THREE.Group();
scene.add(stage);

function clearStage() {
  while (stage.children.length) {
    const ch = stage.children[0];
    stage.remove(ch);
    if (ch.geometry) ch.geometry.dispose();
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
    const impGeo = buildImpostorBillboardGeo(THREE, meta);
    stage.add(makeInst(impGeo, mats.foliageFarMat, null, m, false));
    return;
  }
  if (l.woodGeo && l.woodTris > 0) stage.add(makeInst(l.woodGeo, mats.barkMat, mats.barkDepthMat || null, m, true));
  if (l.foliageGeo && l.foliageTris > 0) {
    const far = lod === 2 && isTree;
    stage.add(makeInst(l.foliageGeo, far ? mats.foliageFarMat : mats.foliageMat, far ? null : mats.foliageDepthMat, m, lod < 2));
  }
}

window.__tt = {
  list() { return Object.keys(protos.species); },
  async prep(names) { await ensureImpostors(names); },
  show(name, view = 'trio', yawDeg = 18) {
    clearStage();
    const info = protos.species[name];
    const isTree = (info.category === 'tree' || info.category === 'palm') && info.lods.length >= 3;
    const h = Math.max(0.9, info.height);
    const r = Math.max(0.7, info.radius);
    const yaw = (yawDeg * Math.PI) / 180;
    if (view === 'trio') {
      const gap = Math.max(r * 2.15, h * 0.65, 2.2);
      if (isTree) {
        addLod(name, 0, -gap, 0, yaw);
        addLod(name, 1, 0, 0, yaw);
        addLod(name, 2, gap, 0, yaw);
      } else if (info.lods.length >= 2) {
        addLod(name, 0, -gap * 0.55, 0, yaw);
        addLod(name, 1, gap * 0.55, 0, yaw);
      } else {
        addLod(name, 0, 0, 0, yaw);
      }
      const spanW = isTree ? (gap * 2 + r * 2.1) : info.lods.length >= 2 ? (gap * 1.1 + r * 2.0) : (r * 2.4);
      const dist = Math.max(spanW / (2 * Math.tan(THREE.MathUtils.degToRad(36 / 2)) * (W / H)) * 1.12, h * 1.95);
      camera.position.set(0, h * 0.52, dist);
      camera.lookAt(0, h * 0.46, 0);
    } else {
      addLod(name, 0, 0, 0, yaw);
      const dist = Math.max(r * 2.15, h * 0.85, 1.8);
      camera.position.set(0, h * 0.62, dist);
      camera.lookAt(0, h * 0.56, 0);
    }
    renderer.render(scene, camera);
    const l0 = info.lods[0], l1 = info.lods[1] || l0, l2 = info.lods[2] || l1;
    return {
      category: info.category,
      height: +info.height.toFixed(2),
      radius: +info.radius.toFixed(2),
      l0Tris: l0.totalTris, l0Wood: l0.woodTris, l0Fol: l0.foliageTris,
      l1Tris: l1.totalTris, l2Tris: isTree && impostors.has(name) ? 2 : l2.totalTris,
    };
  },
};
window.__ready = true;
</script></body></html>`;

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  if (urlPath === '/__turntable.html') {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    return res.end(TURNTABLE_HTML);
  }
  const fp = path.join(ROOT, decodeURIComponent(urlPath === '/' ? '/index.html' : urlPath));
  if (!fp.startsWith(ROOT) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) {
    res.writeHead(404); return res.end('Not found');
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(fp).toLowerCase()] || 'application/octet-stream' });
  fs.createReadStream(fp).pipe(res);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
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

const helperPage = await browser.newPage({ viewport: { width: 1280, height: 720 } });
await helperPage.setContent('<html><body></body></html>');

async function resizeJpeg(srcFile, dstFile, w, h, q = 0.86) {
  const b64 = fs.readFileSync(srcFile).toString('base64');
  const outB64 = await helperPage.evaluate(async ({ b64, w, h, q }) => {
    const img = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = 'data:image/jpeg;base64,' + b64; });
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    c.getContext('2d').drawImage(img, 0, 0, w, h);
    return c.toDataURL('image/jpeg', q).split(',')[1];
  }, { b64, w, h, q });
  fs.writeFileSync(dstFile, Buffer.from(outB64, 'base64'));
}

async function makeSheet(tiles, cols, tileW, tileH, outFile, title = '') {
  const rows = Math.ceil(tiles.length / cols);
  const headerH = title ? 36 : 0;
  const W = cols * tileW;
  const H = headerH + rows * tileH;
  const dataUrls = tiles.map(t => ({ label: t.label, src: 'data:image/jpeg;base64,' + fs.readFileSync(t.file).toString('base64') }));
  const b64 = await helperPage.evaluate(async ({ dataUrls, cols, tileW, tileH, W, H, headerH, title }) => {
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d');
    g.fillStyle = '#0d1117'; g.fillRect(0, 0, W, H);
    if (title) {
      g.fillStyle = '#eef4f8'; g.font = 'bold 18px ui-monospace, Menlo, monospace';
      g.fillText(title, 12, 24);
    }
    for (let i = 0; i < dataUrls.length; i++) {
      const it = dataUrls[i];
      const img = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = it.src; });
      const dx = (i % cols) * tileW;
      const dy = headerH + Math.floor(i / cols) * tileH;
      g.drawImage(img, dx, dy, tileW, tileH);
      g.fillStyle = 'rgba(8,12,16,0.78)'; g.fillRect(dx, dy, tileW, 24);
      g.fillStyle = '#f2f6fa'; g.font = '12px ui-monospace, Menlo, monospace';
      g.fillText(it.label, dx + 8, dy + 16);
      g.strokeStyle = 'rgba(255,255,255,0.18)'; g.strokeRect(dx + 0.5, dy + 0.5, tileW - 1, tileH - 1);
    }
    return c.toDataURL('image/jpeg', 0.87).split(',')[1];
  }, { dataUrls, cols, tileW, tileH, W, H, headerH, title });
  fs.writeFileSync(outFile, Buffer.from(b64, 'base64'));
  console.log(`sheet -> ${path.relative(BASE_OUT, outFile)} (${(fs.statSync(outFile).size / 1024).toFixed(0)} KB)`);
}

function hookErrors(page, label) {
  const errs = [], warns = [];
  page.on('console', m => {
    if (m.type() === 'error') errs.push(`[${label} error] ${m.text().slice(0, 260)}`);
    else if (m.type() === 'warning' && /WebGL|GL_|three|shader|program/i.test(m.text())) warns.push(`[${label} warn] ${m.text().slice(0, 260)}`);
  });
  page.on('pageerror', e => errs.push(`[${label} pageerror] ${String(e && e.stack || e).slice(0, 320)}`));
  return { errs, warns };
}

async function bootDrive(page, circuit) {
  const url = `http://127.0.0.1:${port}/drive.html?go=1&mute=1&capture=1&circuit=${circuit}&mode=race&auto=1&quality=${QUALITY}`;
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  for (let k = 0; k < 360; k++) {
    const st = await page.evaluate(() => ({ running: !!(window.__drive && window.__drive.running), error: window.__drive && window.__drive.error }));
    if (st.running) return;
    if (st.error) throw new Error(`drive boot failed (${circuit}): ${st.error}`);
    await page.waitForTimeout(150);
  }
  throw new Error(`drive boot timeout (${circuit})`);
}

async function teleportAndRender(page, s, cam = 'chase', speed = 76, snap = true) {
  return await page.evaluate(({ s, cam, speed, snap }) => {
    const menu = document.getElementById('menu');
    if (menu) menu.style.display = 'none';
    const d = window.__drive;
    d.freeze = true;
    d.running = false;
    const { world, view } = d;
    if (view.player?.car?.group) view.player.car.group.visible = true;
    view.setFreeCam(null);
    const lap = view.path.length;
    const ss = ((s % lap) + lap) % lap;
    world.body.place(ss, 0, speed);
    view.setCamera(cam);
    if (snap && view.look?.nature?.snapLods) view.look.nature.snapLods();
    const nSteps = snap ? 4 : 2;
    for (let i = 0; i < nSteps; i++) {
      view.update(1 / 60, { paused: false, ctl: {} });
      view.render();
    }
    const vs = view.stats ? view.stats() : view.renderer.info.render;
    const nat = view.look?.nature;
    const ns = nat?.stats ? nat.stats() : null;
    const lc = ns?.lodCounts || [0, 0, 0];
    return {
      calls: vs.calls ?? 0,
      tris: vs.triangles ?? 0,
      l0: lc[0] ?? 0,
      l1: lc[1] ?? 0,
      l2: lc[2] ?? 0,
      visTrees: ns?.visibleTrees ?? 0,
      visBushes: ns?.visibleBushes ?? 0,
      folTris: ns?.trianglesInView ?? 0,
      folCalls: ns?.drawCallsInView ?? 0,
    };
  }, { s, cam, speed, snap });
}

const summary = { tag: TAG, quality: QUALITY, errors: [], warnings: [], circuits: {}, species: {}, motion: {} };
let savedSpots = fs.existsSync(SPOTS_FILE) ? JSON.parse(fs.readFileSync(SPOTS_FILE, 'utf8')) : {};

// 1. ALL 25 CIRCUITS (driven-chase near closest lush trees)
if (ONLY.has('circuits')) {
  const tiles25 = [];
  for (const cid of CIRCUITS_25) {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
    const { errs, warns } = hookErrors(page, `c-${cid}`);
    await bootDrive(page, cid);
    await page.evaluate(() => { window.__drive.freeze = true; window.__drive.running = false; });
    await page.waitForTimeout(50);
    const pick = await page.evaluate((forcedS) => {
      const { view } = window.__drive;
      const p = view.path;
      const lap = p.length;
      const veg = view.track?.group?.userData?.vegetation || null;
      const scn = veg?.scn || {};
      const trees = veg?.trees || [];
      if (forcedS != null) return { s: forcedS, treeCount: trees.length, lap };
      let bestS = Math.round(lap * 0.25), bestScore = -1;
      for (let s = 80; s < lap - 80; s += 55) {
        const idx = Math.round(s / p.ds) % p.n;
        if (p.bridgeMask?.[idx] || p.tunnelMask?.[idx]) continue;
        if (scn.inTunnel && scn.inTunnel(s, 40)) continue;
        if (p.pit && p.pit.zoneLen > 0 && p.pit.inZone(s)) continue;
        const idxA = Math.round(((s + 85) % lap) / p.ds) % p.n;
        if (p.bridgeMask?.[idxA] || p.tunnelMask?.[idxA]) continue;
        const pt = p.at(s);
        let sc = 0;
        for (let i = 0; i < trees.length; i++) {
          const t = trees[i];
          const dx = t.x - pt.x, dz = t.z - pt.z;
          const fwd = dx * pt.tx + dz * pt.tz;
          if (fwd < 14 || fwd > 88) continue;
          const lat = Math.abs(dx * pt.nx + dz * pt.nz);
          if (lat < 6 || lat > 34) continue;
          sc += (lat < 19 ? 2.8 : 1.0) * (fwd < 54 ? 1.8 : 0.8);
        }
        if (sc > bestScore) { bestScore = sc; bestS = Math.round(s); }
      }
      return { s: bestS, treeCount: trees.length, lap, bestScore };
    }, savedSpots[cid] ?? null);

    savedSpots[cid] = pick.s;
    const st = await teleportAndRender(page, pick.s, 'chase', 74, true);
    const rawF = path.join(RAW, `c_${cid}.jpg`);
    const tileF = path.join(TILES, `${cid}.jpg`);
    await page.screenshot({ path: rawF, type: 'jpeg', quality: 90 });
    await resizeJpeg(rawF, tileF, 640, 360, 0.88);
    tiles25.push({ file: tileF, label: `${cid} s=${pick.s}m | trees=${pick.treeCount} L0:${st.l0} L1:${st.l1} L2:${st.l2}` });
    summary.circuits[cid] = { s: pick.s, treeCount: pick.treeCount, ...st };
    summary.errors.push(...errs); summary.warnings.push(...warns);
    console.log(`[25c] ${cid.padEnd(14)} s=${String(pick.s).padStart(4)}m trees=${String(pick.treeCount).padStart(5)} L0:${st.l0} L1:${st.l1} L2:${st.l2}`);
    await page.close();
  }
  fs.writeFileSync(SPOTS_FILE, JSON.stringify(savedSpots, null, 2));
  await makeSheet(tiles25, 5, 640, 360, path.join(OUT, 'circuits_25.jpg'), `All 25 Circuits — Driven Chase Tree-Close Spot [${QUALITY}, ${TAG}]`);
}

// 2. ALL 51 SPECIES TURNTABLES (L0|L1|L2 + close-up)
if (ONLY.has('species')) {
  const page = await browser.newPage({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 1 });
  const { errs, warns } = hookErrors(page, 'species');
  await page.goto(`http://127.0.0.1:${port}/__turntable.html`, { waitUntil: 'domcontentloaded' });
  for (let k = 0; k < 200; k++) {
    if (await page.evaluate(() => !!window.__ready)) break;
    await page.waitForTimeout(100);
  }
  const allSp = await page.evaluate(() => window.__tt.list());
  console.log(`[species] baking & capturing all ${allSp.length} species...`);
  await page.evaluate(names => window.__tt.prep(names), allSp);

  const spTiles = [];
  for (const sp of allSp) {
    const info = await page.evaluate(s => window.__tt.show(s, 'trio', 18), sp);
    summary.species[sp] = info;
    const rawF = path.join(RAW, `sp_${sp}.jpg`);
    const tileF = path.join(SP_TILES, `${sp}.jpg`);
    await page.screenshot({ path: rawF, type: 'jpeg', quality: 90 });
    await resizeJpeg(rawF, tileF, 640, 360, 0.88);
    spTiles.push({
      file: tileF,
      label: `${sp} | L0:${info.l0Tris}t (w${info.l0Wood}/f${info.l0Fol}) L1:${info.l1Tris}t L2:${info.l2Tris}`,
    });
  }
  // Save in 4 clean pages (~13 species per page, 3 columns)
  const perPage = 15;
  for (let p = 0; p * perPage < spTiles.length; p++) {
    const slice = spTiles.slice(p * perPage, (p + 1) * perPage);
    await makeSheet(slice, 3, 640, 360, path.join(OUT, `species_p${p + 1}.jpg`), `All Species L0/L1/L2 Page ${p + 1} [${TAG}]`);
  }
  summary.errors.push(...errs); summary.warnings.push(...warns);
  await page.close();
}

// 3. 4-CIRCUIT 300 KM/H MOTION STRIPS (6 consecutive frames each)
if (ONLY.has('motion')) {
  const mTiles = [];
  for (const mc of MOTION_CIRCUITS) {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
    const { errs, warns } = hookErrors(page, `m-${mc.id}`);
    await bootDrive(page, mc.id);
    const speed = 83.33; // 300 km/h
    const baseS = savedSpots[mc.id] != null ? savedSpots[mc.id] - 24 : mc.s0;
    const frames = [];
    for (let f = 0; f < 6; f++) {
      const s = baseS + f * 14;
      const st = await teleportAndRender(page, s, 'chase', speed, f === 0);
      const rawF = path.join(RAW, `m_${mc.id}_${f}.jpg`);
      const tileF = path.join(OUT, `m_${mc.id}_${f}.jpg`);
      await page.screenshot({ path: rawF, type: 'jpeg', quality: 88 });
      await resizeJpeg(rawF, tileF, 480, 270, 0.86);
      mTiles.push({ file: tileF, label: `${mc.id} 300km/h f${f} s=${Math.round(s)}m | L0:${st.l0} L1:${st.l1} L2:${st.l2}` });
      frames.push({ s: Math.round(s), ...st });
    }
    summary.motion[mc.id] = frames;
    summary.errors.push(...errs); summary.warnings.push(...warns);
    await page.close();
    console.log(`[motion] ${mc.id} 6 frames @ 300 km/h done`);
  }
  await makeSheet(mTiles, 6, 480, 270, path.join(OUT, 'motion_4circuits.jpg'), `4-Circuit 300 km/h Motion Strips [${QUALITY}, ${TAG}]`);
  // Remove individual motion tiles once stitched
  for (const t of mTiles) { try { fs.unlinkSync(t.file); } catch {} }
}

fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify(summary, null, 2));
fs.rmSync(RAW, { recursive: true, force: true });
await browser.close();
server.close();
console.log(`[done s2] tag=${TAG} errors=${summary.errors.length} warnings=${summary.warnings.length}`);
if (summary.errors.length) console.log(summary.errors.slice(0, 10).join('\n'));
