// Watched-race TV camera solid-geometry & occlusion audit across all 25 circuits,
// plus top-down race-start car bounding-box interpenetration check.
// Run on GPU pod:
//   node tests/watch-tv-audit.mjs --mode=lv-repro --tag=before
//   node tests/watch-tv-audit.mjs --mode=sweep --circuits=all --tag=after
//   node tests/watch-tv-audit.mjs --mode=topdown --circuits=spa,monaco --tag=before
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

let chromium;
try { ({ chromium } = await import('playwright-core')); }
catch (_) {
  const g = execSync('npm root -g').toString().trim();
  ({ chromium } = createRequire(g + '/')('playwright-core'));
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.glb': 'model/gltf-binary',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
};

const ALL_CIRCUITS = [
  'albert-park', 'shanghai', 'suzuka', 'miami', 'montreal', 'monaco',
  'barcelona', 'red-bull-ring', 'silverstone', 'spa', 'hungaroring', 'zandvoort',
  'monza', 'madring', 'baku', 'sepang', 'marina-bay', 'cota',
  'mexico-city', 'interlagos', 'las-vegas', 'lusail', 'yas-marina', 'sakhir', 'jeddah',
];

function arg(name, def) {
  const pref = `--${name}=`;
  const hit = process.argv.find(a => a.startsWith(pref));
  return hit ? hit.slice(pref.length) : def;
}

const MODE = arg('mode', 'lv-repro');
const TAG = arg('tag', 'before');
const CIRCUITS_RAW = arg('circuits', MODE === 'topdown' ? 'spa,monaco' : MODE === 'sweep' ? 'all' : 'las-vegas');
const CIRCUITS = CIRCUITS_RAW === 'all' ? ALL_CIRCUITS : CIRCUITS_RAW.split(',').map(s => s.trim()).filter(Boolean);
const OUT_DIR = path.resolve(ROOT, arg('out', 'out/race_view_engineer/tv_audit'));
fs.mkdirSync(OUT_DIR, { recursive: true });

function startServer() {
  const srv = http.createServer((req, res) => {
    const clean = (req.url || '/').split('?')[0];
    const rel = clean === '/' ? 'index.html' : clean.replace(/^\/+/, '');
    const fp = path.resolve(ROOT, rel);
    if (!fp.startsWith(ROOT)) { res.writeHead(403); res.end('forbidden'); return; }
    fs.stat(fp, (err, st) => {
      if (err || !st.isFile()) { res.writeHead(404); res.end('not found'); return; }
      const ext = path.extname(fp).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      fs.createReadStream(fp).pipe(res);
    });
  });
  return new Promise(resolve => srv.listen(0, '127.0.0.1', () => resolve({ srv, port: srv.address().port })));
}

function makeContactSheet(imgPaths, labels, outPath, cols = 2) {
  const py = `
import sys, json
from PIL import Image, ImageDraw
paths = json.loads(sys.argv[1])
labels = json.loads(sys.argv[2])
outp = sys.argv[3]
cols = int(sys.argv[4])
imgs = [Image.open(p).convert('RGB') for p in paths]
if not imgs: sys.exit(0)
tw, th = 640, 360
rows = (len(imgs) + cols - 1) // cols
canvas = Image.new('RGB', (cols * tw, rows * (th + 24)), (14, 16, 22))
draw = ImageDraw.Draw(canvas)
for i, im in enumerate(imgs):
    r, c = divmod(i, cols)
    x0, y0 = c * tw, r * (th + 24)
    canvas.paste(im.resize((tw, th), Image.LANCZOS), (x0, y0 + 24))
    draw.rectangle([x0, y0, x0 + tw, y0 + 24], fill=(20, 24, 34))
    draw.text((x0 + 8, y0 + 6), labels[i][:92], fill=(240, 244, 250))
canvas.save(outPath := outp, quality=88)
`;
  execFileSync('python3', ['-c', py, JSON.stringify(imgPaths), JSON.stringify(labels), outPath, String(cols)]);
}

async function openWatchPage(browser, port, circuitId, q = 'high') {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
  page.on('pageerror', err => errors.push(String(err)));
  const tStart = Date.now();
  await page.goto(
    `http://127.0.0.1:${port}/dev/fm_race_engineer-session.html?type=race&circuit=${encodeURIComponent(circuitId)}&team=ferrari&weather=dry&q=${q}&laps=8&seed=3`,
    { waitUntil: 'domcontentloaded', timeout: 60000 },
  );
  let ready = false;
  for (let k = 0; k < 325; k++) {
    const st = await page.evaluate(() => ({
      ready: !!(window.__fm && window.__fm.ready && window.__fm.view && !window.__fm.view.flat),
      err: window.__sessionError || null,
    }));
    if (st.ready) { ready = true; break; }
    if (st.err) throw new Error(`boot error (${circuitId}): ${st.err}`);
    await page.waitForTimeout(200);
  }
  const readyMs = Date.now() - tStart;
  if (!ready) throw new Error(`watch boot timeout (${circuitId}) after ${readyMs}ms`);
  return { page, errors, readyMs };
}

// Run deep solid-geometry + occlusion audit of EVERY TV camera in the live scene
async function auditCircuitCams(page) {
  return page.evaluate(async () => {
    const THREE = await import('three');
    const fm = window.__fm;
    const view = fm.view;
    const dir = view.director;
    const path = view.path;
    const scene = view.scene;
    const cams = dir.cams || [];
    const E = path._newEdge ? path._newEdge() : {};
    const A = {};

    // Ensure sight survey finished
    if (dir.surveyState && !dir.surveyState.done && dir.surveyAll) dir.surveyAll();

    // Pause live rAF camera overwrites while we stream props at each TV cam
    const prevManual = fm.manual;
    const prevSkip = window.__skipRender;
    fm.manual = true;
    window.__skipRender = true;

    const skipNames = new Set([
      'ground', 'hills', 'sky', 'water', 'paint', 'kerb', 'crowd', 'contact-shadow',
      'spray-plumes', 'sparks', 'contact-shadows', 'drive-fx', 'watch-fx', 'safety-car',
    ]);
    const carRoots = new Set();
    for (const c of (view.cars || [])) {
      if (c && c.car && c.car.group) carRoots.add(c.car.group);
    }
    for (const ch of scene.children) {
      if (ch.name && (ch.name.startsWith('car-') || ch.name === 'safety-car' || ch.name === 'watch-fx' || ch.name === 'sparks')) {
        carRoots.add(ch);
      }
    }
    const isCarObj = (obj) => {
      let cur = obj;
      while (cur) {
        if (carRoots.has(cur) || (cur.userData && (cur.userData.isCar || cur.userData.driverId))) return true;
        cur = cur.parent;
      }
      return false;
    };
    const isFenceMat = (m) => !!(m && m.userData && (m.userData.sightSolid || m.userData.isFence));
    const isGroundMat = (m) => !!(m && m.userData && m.userData.sightGround);

    const collectMeshes = () => {
      scene.updateMatrixWorld(true);
      const solidMeshes = [];
      const fenceMeshes = [];
      scene.traverse(o => {
        if (!o.isMesh || !o.geometry || !o.visible) return;
        if (o.isInstancedMesh && (!o.count || o.count <= 0)) return;
        if (isCarObj(o)) return;
        let cur = o;
        while (cur) {
          if (!cur.visible) return;
          if (cur.name && skipNames.has(cur.name)) return;
          cur = cur.parent;
        }
        const mat = Array.isArray(o.material) ? o.material[0] : o.material;
        if (!mat) return;
        if (isGroundMat(mat)) return;
        // Refresh InstancedMesh boundingSphere so dynamic near pools are always raycast accurately
        if (o.isInstancedMesh) {
          o.boundingSphere = null;
          o.boundingBox = null;
        }
        if (
          o.name === 'fence' ||
          isFenceMat(mat) ||
          (o.name && (o.name.includes('debris_fence') || o.name.includes('fence')))
        ) {
          fenceMeshes.push(o);
          return;
        }
        if (mat.depthWrite === false && !mat.userData?.sightSolid) return;
        if (mat.blending === THREE.AdditiveBlending) return;
        if (o.name && (o.name.includes('road') || o.name.includes('asphalt') || o.name.includes('stripe'))) return;
        solidMeshes.push(o);
      });
      return { solidMeshes, fenceMeshes };
    };

    const ray = new THREE.Raycaster();
    ray.firstHitOnly = false;
    const orig = new THREE.Vector3();
    const dirV = new THREE.Vector3();
    const probeCam = new THREE.PerspectiveCamera(75, 1.77, 0.2, 1800);

    // 14 probe directions around camera lens for near-plane clipping (< 0.70 m)
    const probeDirs = [
      [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0], [0, -1, 0],
      [0.707, 0, 0.707], [-0.707, 0, 0.707], [0.707, 0, -0.707], [-0.707, 0, -0.707],
      [0.707, -0.5, 0], [-0.707, -0.5, 0], [0, -0.5, 0.707], [0, -0.5, -0.707],
    ].map(d => new THREE.Vector3(d[0], d[1], d[2]).normalize());

    // Exact point-to-collider signed distance check against props.colliders
    const colliders = (view.stage && view.stage.props && view.stage.props.colliders) || [];
    const checkColliders = (px, py, pz) => {
      let minD = 999, hitId = null;
      for (let i = 0; i < colliders.length; i++) {
        const col = colliders[i];
        if (!col || !col.pos) continue;
        const dx = px - col.pos[0], dy = py - col.pos[1], dz = pz - col.pos[2];
        if (col.shape === 'cylinder' && col.r != null && col.hh != null) {
          const dHor = Math.hypot(dx, dz) - col.r;
          const dVer = Math.abs(dy) - col.hh;
          const sd = dHor > 0 && dVer > 0 ? Math.hypot(dHor, dVer) : Math.max(dHor, dVer);
          if (sd < minD) { minD = sd; hitId = col.id || col.kind || 'cyl'; }
        } else if (col.half) {
          // Rotate world offset by inverse quaternion (conjugate)
          const q = col.quat || [0, 0, 0, 1];
          const qx = -q[0], qy = -q[1], qz = -q[2], qw = q[3];
          const ix = qw * dx + qy * dz - qz * dy;
          const iy = qw * dy + qz * dx - qx * dz;
          const iz = qw * dz + qx * dy - qy * dx;
          const iw = -qx * dx - qy * dy - qz * dz;
          const lx = ix * qw + iw * -qx + iy * -qz - iz * -qy;
          const ly = iy * qw + iw * -qy + iz * -qx - ix * -qz;
          const lz = iz * qw + iw * -qz + ix * -qy - iy * -qx;
          const ox = Math.abs(lx) - col.half[0];
          const oy = Math.abs(ly) - col.half[1];
          const oz = Math.abs(lz) - col.half[2];
          const outD = Math.hypot(Math.max(0, ox), Math.max(0, oy), Math.max(0, oz));
          const inD = Math.min(0, Math.max(ox, oy, oz));
          const sd = outD > 0 ? outD : inD;
          if (sd < minD) { minD = sd; hitId = col.id || col.kind || 'box'; }
        }
      }
      return { minD, hitId };
    };

    const treeAudit = dir.auditTreeClearance ? dir.auditTreeClearance() : [];
    const treeById = new Map(treeAudit.map(r => [r.id, r]));

    const results = [];
    let lastSolidCount = 0, lastFenceCount = 0;
    const savedSides = new Map();
    const forceDoubleSide = (list) => {
      for (const m of list) {
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        for (const mat of mats) {
          if (mat && !savedSides.has(mat)) {
            savedSides.set(mat, mat.side);
            mat.side = THREE.DoubleSide;
          }
        }
      }
    };

    try {
      for (const c of cams) {
        path.at(c.s, A);
        path.edge(c.s, E);
        const w = c.side > 0 ? E.wallL : E.wallR;
        const lat = (c.x - A.x) * A.nx + (c.z - A.z) * A.nz;
        const absOff = Math.abs(lat);
        const clearWall = w - absOff;

        // Stream procedural props/barriers/structures synchronously around THIS TV camera before raycasting!
        if (view.stage && view.stage.props && view.stage.props.update) {
          // Force streamer teleport (> 140 m) so near-zone barriers/fences/structures materialize synchronously
          probeCam.position.set(c.x + 260, c.y + 120, c.z + 260);
          probeCam.updateMatrixWorld(true);
          view.stage.props.update(0, probeCam);
          const midP = path.at(path.wrap(c.s0 + c.len * 0.5), {});
          probeCam.position.set(c.x, c.y, c.z);
          probeCam.lookAt(midP.x, midP.y + 0.65, midP.z);
          probeCam.updateProjectionMatrix();
          probeCam.updateMatrixWorld(true);
          view.stage.props.update(0, probeCam);
        }
        const { solidMeshes, fenceMeshes } = collectMeshes();
        lastSolidCount = Math.max(lastSolidCount, solidMeshes.length);
        lastFenceCount = Math.max(lastFenceCount, fenceMeshes.length);
        const allSolids = solidMeshes.concat(fenceMeshes);
        forceDoubleSide(allSolids);

        // 1) Behind-wall test: ray from track centerline at camera height AND at y = road+0.85 -> camera pos
        const checkRayBlocked = (ax, ay, az, bx, by, bz, targets, minMargin = 0.25) => {
          const dx = bx - ax, dy = by - ay, dz = bz - az;
          const dist = Math.hypot(dx, dy, dz);
          if (dist < 0.5) return null;
          orig.set(ax, ay, az);
          dirV.set(dx / dist, dy / dist, dz / dist);
          ray.set(orig, dirV);
          ray.near = 0.05;
          ray.far = Math.max(0.1, dist - minMargin);
          const hits = ray.intersectObjects(targets, false);
          if (!hits.length) return null;
          const h = hits[0];
          return { dist: +h.distance.toFixed(2), total: +dist.toFixed(2), obj: h.object.name || h.object.parent?.name || 'mesh' };
        };

        const toCamSameY = checkRayBlocked(A.x, c.y, A.z, c.x, c.y, c.z, allSolids, 0.15);
        const toCamFromRoad = checkRayBlocked(A.x, A.y + 0.85, A.z, c.x, c.y, c.z, allSolids, 0.15);
        const fromCamToRoad = checkRayBlocked(c.x, c.y, c.z, A.x, A.y + 0.85, A.z, allSolids, 0.35);
        const colRes = checkColliders(c.x, c.y, c.z);

        // 2) Near-plane clearance: shortest distance to any solid/fence face within 1.2 m in 14 directions
        let minNearDist = 99;
        let nearObj = null;
        orig.set(c.x, c.y, c.z);
        for (const pd of probeDirs) {
          ray.set(orig, pd);
          ray.near = 0.01;
          ray.far = 1.2;
          const hits = ray.intersectObjects(allSolids, false);
          if (hits.length && hits[0].distance < minNearDist) {
            minNearDist = hits[0].distance;
            nearObj = hits[0].object.name || hits[0].object.parent?.name || 'mesh';
          }
        }
        if (colRes.minD < minNearDist) {
          minNearDist = Math.max(0, colRes.minD);
          nearObj = 'collider:' + colRes.hitId;
        }

        // 3) Sightline occlusion along active segment (every 10 m) -> longest continuous occluded time
        const stepM = 10;
        const nPts = Math.max(2, Math.ceil(c.len / stepM));
        let visCount = 0, runBlockedS = 0, maxBlockedS = 0, runBlockedM = 0, maxBlockedM = 0;
        let worstBlocker = null;
        const P = {};
        for (let k = 0; k <= nPts; k++) {
          const qs = path.wrap(c.s0 + Math.min(c.len, k * stepM));
          path.at(qs, P);
          const tx = P.x, ty = P.y + 0.65, tz = P.z;
          const h1 = checkRayBlocked(c.x, c.y, c.z, tx, ty, tz, allSolids, 1.8);
          const h2 = h1 || checkRayBlocked(tx, ty, tz, c.x, c.y, c.z, allSolids, 0.35);
          const idx = Math.round(qs / path.ds) % path.n;
          const vSeg = Math.max(22, path.speed[idx] || 40);
          let maskVisible = true;
          if (c.mask && c.mStep) {
            const mj = Math.round(path.wrap(qs - c.s0) / c.mStep);
            if (mj < c.mask.length && !c.mask[mj]) maskVisible = false;
          }
          const blocked = !!h2;
          if (blocked) {
            if (!worstBlocker) worstBlocker = h2.obj;
            if (maskVisible && !c.dead) {
              runBlockedM += stepM;
              runBlockedS += stepM / vSeg;
              if (runBlockedS > maxBlockedS) maxBlockedS = runBlockedS;
              if (runBlockedM > maxBlockedM) maxBlockedM = runBlockedM;
            }
          } else {
            visCount++;
            runBlockedM = 0;
            runBlockedS = 0;
          }
        }

        const tr = treeById.get(c.id) || { clear: true, minClearance: 99, nearHits: 0, frustumHits: 0, rayHits: 0 };
        const insideCollider = colRes.minD < 0.05;
        const behindWall = !!(toCamSameY || toCamFromRoad || fromCamToRoad || clearWall < -0.05 || insideCollider);
        const nearClip = minNearDist < 0.65;
        const wallTooClose = !c.tunnel && clearWall < 0.50 && c.hgt < 4.9;
        const occludedLong = !c.dead && maxBlockedS > 0.9;
        const treeBad = !c.dead && !tr.clear;

        results.push({
          id: c.id,
          s0: +c.s0.toFixed(0),
          len: +c.len.toFixed(0),
          s: +c.s.toFixed(1),
          side: c.side,
          hgt: +c.hgt.toFixed(2),
          w: +w.toFixed(2),
          absOff: +absOff.toFixed(2),
          clearWall: +clearWall.toFixed(2),
          dead: !!c.dead,
          tunnel: !!c.tunnel,
          surveyFrac: c.frac != null ? +c.frac.toFixed(2) : null,
          rayVisFrac: +(visCount / (nPts + 1)).toFixed(2),
          maxBlockedS: +maxBlockedS.toFixed(2),
          maxBlockedM: +maxBlockedM.toFixed(0),
          minNearDist: minNearDist < 90 ? +minNearDist.toFixed(2) : null,
          nearObj,
          colliderMinD: colRes.minD < 90 ? +colRes.minD.toFixed(2) : null,
          colliderId: colRes.minD < 2.0 ? colRes.hitId : null,
          toCamSameY,
          toCamFromRoad,
          fromCamToRoad,
          worstBlocker,
          treeClear: tr.clear,
          treeHits: tr.nearHits + tr.frustumHits + tr.rayHits,
          flags: [
            behindWall ? 'BEHIND_SOLID' : null,
            nearClip ? 'NEAR_CLIP' : null,
            wallTooClose ? 'WALL_CLOSE' : null,
            occludedLong ? 'OCCLUDED_LONG' : null,
            treeBad ? 'TREE_BLOCK' : null,
          ].filter(Boolean),
        });
      }
    } finally {
      for (const [mat, side] of savedSides.entries()) mat.side = side;
      fm.manual = prevManual;
      window.__skipRender = prevSkip;
    }
    return {
      circuit: path.name || '',
      walls: !!path.walls,
      solidCount: lastSolidCount,
      fenceCount: lastFenceCount,
      colliderCount: colliders.length,
      survey: dir.surveyState,
      cams: results,
    };
  });
}

async function runLvRepro(browser, port) {
  const { page, errors } = await openWatchPage(browser, port, 'las-vegas', 'high');
  const audit = await auditCircuitCams(page);
  console.log('[lv-repro] survey:', JSON.stringify(audit.survey), 'solids:', audit.solidCount, 'fences:', audit.fenceCount);
  for (const c of audit.cams) {
    if (c.flags.length) console.log('  FLAG cam#' + c.id, JSON.stringify(c));
  }

  // Reproduce map-audit.mjs TV1..TV4 exact timestamps
  await page.evaluate(() => {
    const fm = window.__fm;
    fm.api.start();
    const snap = fm.snapshot();
    const target = (snap.cars || []).find(c => c.teamId === 'ferrari') || (snap.cars || [])[0];
    if (target) fm.api.focus(target.driverId);
  });
  await page.waitForTimeout(1600);

  const plan = [
    { tag: 'TV1', advMs: 14000 },
    { tag: 'TV2', advMs: 22000 },
    { tag: 'TV3', advMs: 22000 },
    { tag: 'TV4', advMs: 22000 },
  ];
  const imgPaths = [];
  const labels = [];
  const shots = [];
  for (const step of plan) {
    const info = await page.evaluate(async ({ advMs }) => {
      const fm = window.__fm;
      fm.manual = false;
      window.__skipRender = false;
      const chunks = Math.max(1, Math.ceil(advMs / 4000));
      const dt = advMs / chunks;
      for (let c = 0; c < chunks; c++) window.advanceTime(dt);
      fm.api.camera('tv');
      window.advanceTime(250);
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
      const shot = fm.view.shot || {};
      const c3 = fm.view.camera3d || fm.view.camera;
      const camPos = c3 && c3.position
        ? [c3.position.x, c3.position.y, c3.position.z].map(v => +v.toFixed(1))
        : null;
      const camObj = fm.view.director.cams && shot.cam != null ? fm.view.director.cams[shot.cam] : null;
      const snap = fm.snapshot();
      const fer = (snap.cars || []).find(c => c.driverId === shot.subject) || (snap.cars || [])[0];
      return {
        label: shot.label, type: shot.type, camId: shot.cam, s: fer ? Math.round(fer.s) : null,
        camPos, camS: camObj ? +camObj.s.toFixed(1) : null, camH: camObj ? +camObj.hgt.toFixed(2) : null,
        fov: c3 ? +c3.fov.toFixed(1) : null,
      };
    }, { advMs: step.advMs });
    const fp = path.join(OUT_DIR, `lv_${TAG}_${step.tag.toLowerCase()}.jpg`);
    await page.screenshot({ path: fp, type: 'jpeg', quality: 92 });
    imgPaths.push(fp);
    labels.push(`${step.tag} (${TAG}) ${info.label} cam#${info.camId} carS=${info.s}m camS=${info.camS} h=${info.camH}`);
    shots.push({ tag: step.tag, ...info });
    console.log(`[lv-repro] ${step.tag}:`, JSON.stringify(info));
  }

  const sheetPath = path.join(OUT_DIR, `lv_${TAG}_sheet.jpg`);
  makeContactSheet(imgPaths, labels, sheetPath, 2);
  fs.writeFileSync(path.join(OUT_DIR, `lv_${TAG}_audit.json`), JSON.stringify({ tag: TAG, errors, shots, audit }, null, 2));
  await page.close();
  console.log('[lv-repro] saved:', sheetPath, 'errors:', errors.length);
}

async function runSweep(browser, port) {
  const report = [];
  for (const cid of CIRCUITS) {
    const t0 = Date.now();
    const { page, errors } = await openWatchPage(browser, port, cid, 'high');
    const audit = await auditCircuitCams(page);
    await page.close();
    const flagged = audit.cams.filter(c => c.flags.length > 0);
    const behind = audit.cams.filter(c => c.flags.includes('BEHIND_SOLID'));
    const nearClip = audit.cams.filter(c => c.flags.includes('NEAR_CLIP'));
    const wallClose = audit.cams.filter(c => c.flags.includes('WALL_CLOSE'));
    const occLong = audit.cams.filter(c => c.flags.includes('OCCLUDED_LONG'));
    const treeBlk = audit.cams.filter(c => c.flags.includes('TREE_BLOCK'));
    const row = {
      circuit: cid,
      walls: audit.walls,
      cams: audit.cams.length,
      dead: audit.cams.filter(c => c.dead).length,
      behind: behind.length,
      nearClip: nearClip.length,
      wallClose: wallClose.length,
      occLong: occLong.length,
      treeBlk: treeBlk.length,
      maxBlockedS: +Math.max(0, ...audit.cams.map(c => c.maxBlockedS)).toFixed(2),
      minClearWall: +Math.min(...audit.cams.map(c => c.clearWall)).toFixed(2),
      errors: errors.length,
      ms: Date.now() - t0,
      flagged,
    };
    report.push(row);
    console.log(
      cid.padEnd(14),
      `cams=${String(row.cams).padStart(2)} dead=${row.dead}`,
      `behind=${row.behind} clip=${row.nearClip} wClose=${row.wallClose} occ=${row.occLong} tree=${row.treeBlk}`,
      `maxBlk=${row.maxBlockedS.toFixed(2)}s minClW=${row.minClearWall.toFixed(2)}m err=${row.errors} (${row.ms}ms)`,
    );
  }
  const outJson = path.join(OUT_DIR, `sweep_${TAG}.json`);
  fs.writeFileSync(outJson, JSON.stringify({ tag: TAG, circuits: report }, null, 2));
  console.log('[sweep] wrote:', outJson);
}

async function runTopdown(browser, port) {
  const summary = {};
  for (const cid of CIRCUITS) {
    const { page, errors } = await openWatchPage(browser, port, cid, 'high');
    // Start race, step 60fps real-time for 22 s, measure exact OBB overlap (CAR_FOOTPRINT & GLB hull) every frame,
    // and capture 6 overhead top-down frames over the tightest pack!
    const frames = [];
    const imgPaths = [];
    const labels = [];

    await page.evaluate(() => {
      const fm = window.__fm;
      fm.api.start();
      fm.manual = true;
      window.__skipRender = true;
      // Hide HUD chrome so top-down overhead captures show the full unobstructed pack
      document.querySelectorAll('body *').forEach(el => {
        if (el.tagName === 'CANVAS') return;
        if (el.querySelector && el.querySelector('canvas')) return;
        el.style.visibility = 'hidden';
      });
    });

    // Helper: compute exact OBB overlap + place overhead orthographic-like camera over tightest pack
    const captureMarks = [3.5, 6.0, 9.0, 12.5, 16.0, 19.5];
    let markIdx = 0;
    const stats = {
      frames: 0,
      footprintMaxOvM: 0,
      footprintOvFrames: 0,
      hullMaxOvM: 0,
      hullOvFrames: 0,
      minCenterDistM: 999,
      worstPair: '',
      worstT: 0,
      worstPos: null,
      wallViolations: 0,
      maxWallExcM: 0,
    };

    const stepChunk = 10; // 10 frames per evaluate call
    const totalFrames = 22 * 60;
    let simT = 0;

    for (let f = 0; f < totalFrames; f += stepChunk) {
      const chunkRes = await page.evaluate(async ({ nSteps }) => {
        const { obbOverlap2D, CAR_FOOTPRINT } = await import('/js/race/view.js');
        const fm = window.__fm;
        const view = fm.view;
        const path = view.path;
        const THREE = await import('three');
        const dt = 1 / 60;
        const A = {};
        let fpMax = 0, fpFrames = 0, hullMax = 0, hullFrames = 0, minDist = 999;
        let worstPair = '', worstT = 0, worstPos = null;
        let wallViol = 0, maxWallExc = 0;
        let tightestPack = null;

        // GLB actual physical hull bounds: length 5.394 (halfL 2.697), width 1.908 (halfW 0.954), centerZ 0.302
        const HULL_HL = 2.697, HULL_HW = 0.954, HULL_CZ = 0.302;

        for (let k = 0; k < nSteps; k++) {
          fm.race.step(dt);
          const snap = fm.race.snapshot();
          view.update(snap, dt);
          const st = view.stats();
          const sep = st && st.overlap;
          const snapCars = (snap.cars || []).filter(c => !c.out && !c.hidden && !c.inPit);
          // Check wall limits on snapCars (model)
          for (const sc of snapCars) {
            path.at(path.wrap(sc.s), A);
            const lim = A.halfW - 1.05;
            if (Math.abs(sc.d) > lim + 0.03) {
              wallViol++;
              maxWallExc = Math.max(maxWallExc, Math.abs(sc.d) - lim);
            }
          }
          // Read live rendered car group poses directly from view.cars
          const poses = (view.cars || []).map(c => ({
            id: c.id,
            x: c.car.group.position.x,
            y: c.car.group.position.y,
            z: c.car.group.position.z,
            h: c.car.group.rotation.y,
            hidden: !c.car.group.visible || !!c.hidden,
            out: !!c.out,
          }));
          let fFp = 0, fHull = 0;
          let bestClusterScore = -1;
          for (let i = 0; i < poses.length; i++) {
            const a = poses[i];
            if (a.hidden || a.out) continue;
            let nearN = 0;
            for (let j = i + 1; j < poses.length; j++) {
              const b = poses[j];
              if (b.hidden || b.out) continue;
              const d = Math.hypot(a.x - b.x, a.z - b.z);
              if (d < 14) nearN++;
              if (d < minDist) minDist = d;
              const ovFp = obbOverlap2D(a.x, a.z, a.h, CAR_FOOTPRINT.halfL, CAR_FOOTPRINT.halfW, CAR_FOOTPRINT.centerZ, b.x, b.z, b.h, CAR_FOOTPRINT.halfL, CAR_FOOTPRINT.halfW, CAR_FOOTPRINT.centerZ);
              const ovHull = obbOverlap2D(a.x, a.z, a.h, HULL_HL, HULL_HW, HULL_CZ, b.x, b.z, b.h, HULL_HL, HULL_HW, HULL_CZ);
              if (ovFp > fFp) fFp = ovFp;
              if (ovHull > fHull) fHull = ovHull;
              if (ovFp > fpMax) {
                fpMax = ovFp;
                worstPair = `${a.id} vs ${b.id}`;
                worstT = +(snap.t || 0).toFixed(2);
                worstPos = { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5, z: (a.z + b.z) * 0.5, h: a.h };
              }
              if (ovHull > hullMax) hullMax = ovHull;
            }
            if (nearN > bestClusterScore) {
              bestClusterScore = nearN;
              tightestPack = { x: a.x, y: a.y, z: a.z, h: a.h, id: a.id, nearN, t: +(snap.t || 0).toFixed(2), ov: +fFp.toFixed(3), sepMax: sep ? sep.currentMaxM : null };
            }
          }
          if (fFp > 1e-4) fpFrames++;
          if (fHull > 1e-4) hullFrames++;
          if (sep && sep.currentMaxM > fpMax) fpMax = sep.currentMaxM;
        }
        const snapEnd = fm.snapshot();
        return {
          t: +(snapEnd.t || 0).toFixed(2),
          phase: snapEnd.phase,
          nPoses: (view.cars || []).length,
          fpMax: +fpMax.toFixed(4),
          fpFrames,
          hullMax: +hullMax.toFixed(4),
          hullFrames,
          minDist: +minDist.toFixed(3),
          worstPair,
          worstT,
          worstPos,
          wallViol,
          maxWallExc: +maxWallExc.toFixed(3),
          tightestPack,
          sepStats: view.stats().overlap,
        };
      }, { nSteps: stepChunk });

      stats.frames += stepChunk;
      simT = chunkRes.t;
      if (chunkRes.fpMax > stats.footprintMaxOvM) {
        stats.footprintMaxOvM = chunkRes.fpMax;
        stats.worstPair = chunkRes.worstPair || stats.worstPair;
        stats.worstT = chunkRes.worstT || stats.worstT;
        stats.worstPos = chunkRes.worstPos || stats.worstPos;
      }
      if (chunkRes.hullMax > stats.hullMaxOvM) stats.hullMaxOvM = chunkRes.hullMax;
      stats.footprintOvFrames += chunkRes.fpFrames;
      stats.hullOvFrames += chunkRes.hullFrames;
      if (chunkRes.minDist < stats.minCenterDistM) stats.minCenterDistM = chunkRes.minDist;
      stats.wallViolations += chunkRes.wallViol;
      stats.maxWallExcM = Math.max(stats.maxWallExcM, chunkRes.maxWallExc);
      stats.sepStats = chunkRes.sepStats;

      if (markIdx < captureMarks.length && simT >= captureMarks[markIdx]) {
        const targetPos = chunkRes.worstPos || chunkRes.tightestPack;
        if (targetPos) {
          await page.evaluate((p) => {
            const view = window.__fm.view;
            const cam = view.camera3d || view.camera;
            cam.clearViewOffset();
            cam.position.set(p.x, p.y + 30, p.z + 0.01);
            cam.up.set(Math.sin(p.h || 0), 0, Math.cos(p.h || 0));
            cam.lookAt(p.x, p.y, p.z);
            cam.fov = 40;
            cam.near = 0.5;
            cam.far = 500;
            cam.updateProjectionMatrix();
            cam.updateMatrixWorld(true);
            if (view.stage && view.stage.props && view.stage.props.update) view.stage.props.update(0, cam);
            window.__skipRender = false;
            view.render();
            window.__skipRender = true;
          }, targetPos);
          const fp = path.join(OUT_DIR, `topdown_${cid}_${TAG}_${markIdx}.jpg`);
          await page.screenshot({ path: fp, type: 'jpeg', quality: 92 });
          imgPaths.push(fp);
          labels.push(`${cid} ${TAG} t=${simT.toFixed(1)}s hullOv=${chunkRes.hullMax.toFixed(3)}m fpOv=${chunkRes.fpMax.toFixed(3)}m minD=${chunkRes.minDist.toFixed(2)}m`);
        }
        markIdx++;
      }
    }

    const sheetPath = path.join(OUT_DIR, `topdown_${cid}_${TAG}_sheet.jpg`);
    if (imgPaths.length) makeContactSheet(imgPaths, labels, sheetPath, 3);
    summary[cid] = { ...stats, errors: errors.length, sheet: path.relative(ROOT, sheetPath) };
    console.log(`[topdown ${cid} ${TAG}]`, JSON.stringify(summary[cid]));
    await page.close();
  }
  fs.writeFileSync(path.join(OUT_DIR, `topdown_${TAG}.json`), JSON.stringify({ tag: TAG, summary }, null, 2));
}

async function runReadyBench(browser, port) {
  const targetCircuits = CIRCUITS_RAW === 'las-vegas'
    ? ['yas-marina', 'jeddah', 'las-vegas', 'monaco', 'baku']
    : CIRCUITS;
  const rows = [];
  let lvShots = null;
  for (const cid of targetCircuits) {
    const { page, errors, readyMs } = await openWatchPage(browser, port, cid, 'high');
    // Measure shader programs at ready, then run live real-rAF TV race for 3.5 s and check post-ready shader links + FPS
    const post = await page.evaluate(async () => {
      const fm = window.__fm;
      const view = fm.view;
      const rend = view.renderer;
      const progBefore = rend && rend.info && rend.info.programs ? rend.info.programs.length : 0;
      const survey = view.director && view.director.surveyState ? { ...view.director.surveyState } : null;
      fm.api.start();
      fm.api.camera('tv');
      const dts = [];
      let prev = performance.now();
      const tEnd = prev + 3500;
      await new Promise(resolve => {
        function tick(now) {
          dts.push(now - prev);
          prev = now;
          if (now >= tEnd) resolve();
          else requestAnimationFrame(tick);
        }
        requestAnimationFrame(tick);
      });
      const progAfter = rend && rend.info && rend.info.programs ? rend.info.programs.length : 0;
      const trimmed = dts.slice(5);
      const meanDt = trimmed.length ? trimmed.reduce((a, b) => a + b, 0) / trimmed.length : 16.67;
      const sorted = trimmed.slice().sort((a, b) => a - b);
      const p95Dt = sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] : meanDt;
      return {
        progBefore,
        progAfter,
        shaderLinksAfterReady: progAfter - progBefore,
        fps: +(1000 / Math.max(1, meanDt)).toFixed(1),
        p95Ms: +p95Dt.toFixed(2),
        frames: trimmed.length,
        refineMs: survey && typeof survey.refineMs === 'number' ? +survey.refineMs.toFixed(2) : null,
        moved: survey ? survey.moved : null,
        dead: survey ? survey.dead : null,
      };
    });

    // On Las Vegas, also capture exact TV1..TV4 frames (including TV2/TV3 wall-clipping check!)
    if (cid === 'las-vegas' && !process.argv.includes('--no-capture')) {
      await page.evaluate(() => {
        const fm = window.__fm;
        const snap = fm.snapshot();
        const target = (snap.cars || []).find(c => c.teamId === 'ferrari') || (snap.cars || [])[0];
        if (target) fm.api.focus(target.driverId);
      });
      const plan = [
        { tag: 'TV1', advMs: 14000 },
        { tag: 'TV2', advMs: 22000 },
        { tag: 'TV3', advMs: 22000 },
        { tag: 'TV4', advMs: 22000 },
      ];
      const imgPaths = [];
      const labels = [];
      lvShots = [];
      for (const step of plan) {
        const info = await page.evaluate(async ({ advMs }) => {
          const fm = window.__fm;
          fm.manual = false;
          window.__skipRender = false;
          const chunks = Math.max(1, Math.ceil(advMs / 4000));
          const dt = advMs / chunks;
          for (let c = 0; c < chunks; c++) window.advanceTime(dt);
          fm.api.camera('tv');
          window.advanceTime(250);
          await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
          const shot = fm.view.shot || {};
          const c3 = fm.view.camera3d || fm.view.camera;
          const camObj = fm.view.director.cams && shot.cam != null ? fm.view.director.cams[shot.cam] : null;
          const snap = fm.snapshot();
          const fer = (snap.cars || []).find(c => c.driverId === shot.subject) || (snap.cars || [])[0];
          const path = fm.view.path;
          const E = path._newEdge ? path._newEdge() : {};
          let clearWall = null;
          if (camObj) {
            const a = path.at(camObj.s, {});
            path.edge(camObj.s, E);
            const w = camObj.side > 0 ? E.wallL : E.wallR;
            clearWall = +(w - Math.hypot(camObj.x - a.x, camObj.z - a.z)).toFixed(2);
          }
          return {
            label: shot.label, type: shot.type, camId: shot.cam, s: fer ? Math.round(fer.s) : null,
            camS: camObj ? +camObj.s.toFixed(1) : null, camH: camObj ? +camObj.hgt.toFixed(2) : null,
            clearWall, fov: c3 ? +c3.fov.toFixed(1) : null,
          };
        }, { advMs: step.advMs });
        const fp = path.join(OUT_DIR, `lv_${TAG}_${step.tag.toLowerCase()}.jpg`);
        await page.screenshot({ path: fp, type: 'jpeg', quality: 92 });
        imgPaths.push(fp);
        labels.push(`${step.tag} (${TAG}) cam#${info.camId} s=${info.s}m h=${info.camH}m clW=${info.clearWall}m fov=${info.fov}`);
        lvShots.push({ tag: step.tag, ...info });
        console.log(`[ready-bench lv ${TAG}] ${step.tag}:`, JSON.stringify(info));
      }
      const sheetPath = path.join(OUT_DIR, `lv_${TAG}_sheet.jpg`);
      makeContactSheet(imgPaths, labels, sheetPath, 2);
      console.log(`[ready-bench lv ${TAG}] sheet:`, sheetPath);
    }

    const row = { circuit: cid, readyMs, readySec: +(readyMs / 1000).toFixed(2), ...post, errors: errors.length };
    rows.push(row);
    console.log(
      `[ready-bench ${TAG}] ${cid.padEnd(12)} | ready=${row.readySec.toFixed(2)}s (${readyMs}ms) | refine=${row.refineMs ?? '-'}ms moved=${row.moved ?? '-'} dead=${row.dead ?? '-'} | postLinks=${row.shaderLinksAfterReady} (${row.progBefore}->${row.progAfter}) | fps=${row.fps} p95=${row.p95Ms}ms | err=${row.errors}`,
    );
    await page.close();
  }
  const outJson = path.join(OUT_DIR, `ready_${TAG}.json`);
  fs.writeFileSync(outJson, JSON.stringify({ tag: TAG, rows, lvShots }, null, 2));
  console.log('[ready-bench] wrote:', outJson);
}

async function runRefine25(browser, port) {
  // Boot one page to inherit the exact importmap & browser V8 runtime, then benchmark analytic refineWithScene
  // across all 25 real circuits (full buildTrack + buildPropColliders + createDirector + refineWithScene).
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
  page.on('pageerror', err => errors.push(String(err)));
  await page.goto(`http://127.0.0.1:${port}/index.html`, { waitUntil: 'domcontentloaded', timeout: 60000 });

  const results = await page.evaluate(async (circuitIds) => {
    const THREE = await import('three');
    const { CIRCUITS } = await import('/js/circuits/index.js');
    const { buildTrack } = await import('/js/track.js');
    const { buildPropColliders, buildFloodlightColliders } = await import('/js/drive/world/kit/colliders.js');
    const { createDirector } = await import('/js/race/director.js');
    const out = [];
    const cam = new THREE.PerspectiveCamera(40, 16 / 9, 0.6, 5000);
    for (const id of circuitIds) {
      const meta = CIRCUITS.find(c => c.id === id);
      const cData = await meta.load();
      const track = await buildTrack(cData, { quality: 'high', place: true });
      const colliders = buildPropColliders({ layout: track.scenery.propLayout });
      const floods = track.scenery.propLayout && track.scenery.propLayout.structures && track.scenery.propLayout.structures.floodlights;
      if (Array.isArray(floods) && floods.length) {
        const fc = buildFloodlightColliders(floods);
        for (let i = 0; i < fc.length; i++) colliders.push(fc[i]);
      }
      const trees = Array.isArray(track.scenery.placeTrees) ? track.scenery.placeTrees : [];
      const dir = createDirector({ camera: cam, path: track.path, scenery: track.scenery, cars: [], teamIndex: new Map(), playerIds: [] });
      const t0 = performance.now();
      const res = dir.refineWithScene({ scenery: track.scenery, props: { colliders }, trees });
      const refineMs = performance.now() - t0;
      const E = track.path._newEdge ? track.path._newEdge() : {};
      const A = {};
      let minClearWall = 999;
      for (const tc of dir.cams) {
        track.path.at(tc.s, A);
        track.path.edge(tc.s, E);
        const w = tc.side > 0 ? E.wallL : E.wallR;
        const cw = w - Math.hypot(tc.x - A.x, tc.z - A.z);
        if (cw < minClearWall) minClearWall = cw;
      }
      out.push({
        circuit: id,
        cams: dir.cams.length,
        colliders: colliders.length,
        refineMs: +refineMs.toFixed(2),
        moved: res.moved,
        dead: res.dead,
        prims: res.prims || 0,
        minClearWall: +minClearWall.toFixed(2),
      });
      if (track.dispose) track.dispose();
    }
    return out;
  }, ALL_CIRCUITS);

  let maxMs = 0, maxCid = '';
  for (const r of results) {
    if (r.refineMs > maxMs) { maxMs = r.refineMs; maxCid = r.circuit; }
    console.log(
      `[refine25 ${TAG}] ${r.circuit.padEnd(15)} | refine=${r.refineMs.toFixed(2).padStart(6)}ms | cams=${String(r.cams).padStart(2)} moved=${String(r.moved).padStart(2)} dead=${r.dead} | prims=${String(r.prims).padStart(4)} col=${String(r.colliders).padStart(4)} | minClW=${r.minClearWall.toFixed(2)}m`,
    );
  }
  console.log(`[refine25 ${TAG}] MAX=${maxMs.toFixed(2)}ms (${maxCid}) budget=300ms | errors=${errors.length}`);
  const outJson = path.join(OUT_DIR, `refine25_${TAG}.json`);
  fs.writeFileSync(outJson, JSON.stringify({ tag: TAG, maxMs, maxCid, errors, results }, null, 2));
  await page.close();
}

const FLAGS = (process.env.CHROME_FLAGS || '--use-angle=gl-egl --ignore-gpu-blocklist --enable-gpu-rasterization')
  .split(' ').filter(Boolean)
  .concat(['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--hide-scrollbars']);
const { srv, port } = await startServer();
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: FLAGS });
try {
  if (MODE === 'lv-repro') await runLvRepro(browser, port);
  else if (MODE === 'sweep') await runSweep(browser, port);
  else if (MODE === 'topdown') await runTopdown(browser, port);
  else if (MODE === 'ready-bench') await runReadyBench(browser, port);
  else if (MODE === 'refine25') await runRefine25(browser, port);
  else throw new Error('unknown mode: ' + MODE);
} finally {
  await browser.close();
  srv.close();
}
