// Batched foliage audit capture tool for f1-drive.
// Captures 4 deterministic frames per circuit (chase_a, cockpit_a, chase_b, close)
// at the most vegetation-heavy spots along each circuit, records exact camera spots
// (so before/after comparisons use identical viewpoints), and logs nature/biome stats.
//
// Usage:
//   node tools/foliage-audit.mjs --circuits albert-park,shanghai,suzuka --out out/foliage-audit/before [--spots path] [--quality high] [--size 1280x720]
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
const OUT = path.resolve(arg('out', 'out/foliage-audit/before'));
fs.mkdirSync(OUT, { recursive: true });

const [W, H] = arg('size', '1280x720').split('x').map(Number);
const QUALITY = arg('quality', 'high');
const TIER_SWEEP = process.argv.includes('--tier-sweep');
const SPOTS_PATH = arg('spots', '');
const CIRCUITS_ARG = arg('circuits', '');

const ALL_CIRCUITS = [
  'albert-park', 'shanghai', 'suzuka', 'miami', 'montreal', 'monaco',
  'barcelona', 'red-bull-ring', 'silverstone', 'spa', 'hungaroring', 'zandvoort',
  'monza', 'madring', 'baku', 'sepang', 'marina-bay', 'cota',
  'mexico-city', 'interlagos', 'las-vegas', 'lusail', 'yas-marina', 'sakhir', 'jeddah',
];

const CIRCUITS = !CIRCUITS_ARG || CIRCUITS_ARG === 'all'
  ? ALL_CIRCUITS
  : CIRCUITS_ARG.split(',').map((s) => s.trim()).filter(Boolean);

const existingSpots = SPOTS_PATH && fs.existsSync(SPOTS_PATH)
  ? JSON.parse(fs.readFileSync(SPOTS_PATH, 'utf8'))
  : {};

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.webp': 'image/webp', '.json': 'application/json',
  '.woff2': 'font/woff2', '.glb': 'model/gltf-binary', '.hdr': 'application/octet-stream',
  '.ktx2': 'image/ktx2', '.wasm': 'application/wasm', '.bin': 'application/octet-stream',
  '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav',
};

const server = http.createServer((req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0]);
  const f = path.join(ROOT, p === '/' ? 'drive.html' : p);
  if (!f.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  fs.readFile(f, (e, data) => {
    if (e) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, {
      'content-type': MIME[path.extname(f)] || 'application/octet-stream',
      'cache-control': 'no-store',
    });
    res.end(data);
  });
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

let chromium;
try {
  ({ chromium } = await import('playwright-core'));
} catch {
  const g = execSync('npm root -g').toString().trim();
  ({ chromium } = createRequire(g + '/')('playwright-core'));
}

const FLAGS = (process.env.CHROME_FLAGS || '--use-angle=gl-egl --ignore-gpu-blocklist --enable-gpu-rasterization')
  .split(' ')
  .concat(['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--hide-scrollbars']);

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: FLAGS });

const spotsOut = { ...existingSpots };
const summary = {};

async function auditCircuit(id) {
  const cDir = path.join(OUT, id);
  fs.mkdirSync(cDir, { recursive: true });
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  const log = [];
  page.on('console', (m) => {
    const t = m.type();
    if (t === 'error' || t === 'warning') log.push(`[${t}] ${m.text()}`.slice(0, 600));
  });
  page.on('pageerror', (e) => log.push('[pageerror] ' + String((e && e.stack) || e).slice(0, 1000)));

  const url = `http://127.0.0.1:${port}/drive.html?go=1&mute=1&capture=1&hud=0&governor=0&quality=${QUALITY}&circuit=${id}&mode=trial`;
  const t0 = Date.now();
  await page.goto(url, { waitUntil: 'domcontentloaded' });

  let started = false;
  for (let k = 0; k < 360; k++) {
    const st = await page.evaluate(() => ({
      running: !!(window.__drive && window.__drive.running),
      error: window.__drive && window.__drive.error,
    }));
    if (st.running) { started = true; break; }
    if (st.error) { log.push('[start error] ' + st.error); break; }
    await page.waitForTimeout(500);
  }

  if (!started) {
    await page.close();
    console.error(`[FAIL] ${id}: did not start (${log.join(' | ')})`);
    summary[id] = { id, started: false, log };
    return;
  }

  // Freeze simulation for deterministic camera positioning
  await page.evaluate(() => {
    window.__drive.freeze = true;
    window.__drive.running = false;
  });
  await page.waitForTimeout(80);

  const savedSpot = existingSpots[id] || null;

  // Choose vegetation-heavy camera spots (or reuse provided spots) and collect circuit biome metadata
  const meta = await page.evaluate((saved) => {
    const d = window.__drive;
    const { view } = d;
    const p = view.path;
    const trk = view.track;
    const veg = trk?.group?.userData?.vegetation || null;
    const scn = veg?.scn || {};
    const plan = veg?.plan || null;
    const trees = veg?.trees || [];
    const L = p.length;

    // Inspect active nature pools directly from scene graph
    const natureGroup = view.scene?.getObjectByName('nature_world') || null;
    const treeSpecies = new Set();
    const bushSpecies = new Set();
    const grassSpecies = new Set();
    if (natureGroup) {
      for (const ch of natureGroup.children) {
        const nm = ch.name || '';
        const mTree = nm.match(/^(.+)_L[012]_(fol|wood)$/);
        if (mTree) {
          const sp = mTree[1];
          if (sp.startsWith('bush_') || sp.startsWith('hedge_')) bushSpecies.add(sp);
          else treeSpecies.add(sp);
        } else if (nm.endsWith('_fol')) {
          grassSpecies.add(nm.slice(0, -4));
        }
      }
    }

    let spot = saved;
    if (!spot) {
      // Score ~64 candidate stations around the lap (avoiding pit straight, bridges, tunnels)
      const nBins = 64;
      const cands = [];
      for (let bi = 0; bi < nBins; bi++) {
        const s = ((bi + 0.5) / nBins) * L;
        const idx = Math.round(s / p.ds) % p.n;
        if (p.bridgeMask?.[idx] || p.tunnelMask?.[idx]) continue;
        if (scn.inTunnel && scn.inTunnel(s, 35)) continue;
        if (p.pit && p.pit.zoneLen > 0 && p.pit.inZone(s)) continue;
        // Also avoid looking directly into start gantry / tunnel mouth
        const sAhead = (s + 95) % L;
        const idxA = Math.round(sAhead / p.ds) % p.n;
        if (p.bridgeMask?.[idxA] || p.tunnelMask?.[idxA]) continue;
        if (scn.inTunnel && scn.inTunnel(sAhead, 20)) continue;

        const a = p.at(s);
        const fx = a.tx, fz = a.tz;
        const nx = a.nx, nz = a.nz;

        let treeScore = 0;
        let nearTrees = 0;
        for (let ti = 0; ti < trees.length; ti++) {
          const tr = trees[ti];
          const dx = tr.x - a.x, dz = tr.z - a.z;
          const ahead = dx * fx + dz * fz;
          if (ahead < 8 || ahead > 165) continue;
          const lat = Math.abs(dx * nx + dz * nz);
          if (lat > 95) continue;
          const w = lat < 42 ? 2.4 : 0.9;
          treeScore += w * (1 - ahead / 220);
          if (lat < 45 && ahead < 100) nearTrees++;
        }

        // Open roadside bonus (not blocked by grandstands on both sides)
        const occL = plan?.occ?.[0]?.[idx] ? 1 : 0;
        const occR = plan?.occ?.[1]?.[idx] ? 1 : 0;
        const openBonus = (2 - occL - occR) * 1.5;

        cands.push({ s: Math.round(s), score: treeScore + openBonus, treeScore, nearTrees });
      }
      cands.sort((a, b) => b.score - a.score);
      const s1 = cands.length ? cands[0].s : Math.round(L * 0.35);

      let s2 = Math.round((s1 + L * 0.48) % L);
      for (const c of cands) {
        const diff = Math.abs(c.s - s1);
        const wrapDiff = Math.min(diff, L - diff);
        if (wrapDiff >= L * 0.28) {
          s2 = c.s;
          break;
        }
      }

      // Compute close roadside free-cam at s1 aimed at the closest roadside tree (or roadside verge if barren)
      const a1 = p.at(s1);
      let bestTr = null;
      let bestMetric = Infinity;
      for (let ti = 0; ti < trees.length; ti++) {
        const tr = trees[ti];
        const dx = tr.x - a1.x, dz = tr.z - a1.z;
        const ahead = dx * a1.tx + dz * a1.tz;
        if (ahead < 12 || ahead > 110) continue;
        const lat = dx * a1.nx + dz * a1.nz;
        const absLat = Math.abs(lat);
        if (absLat < 7 || absLat > 52) continue;
        const metric = absLat + Math.abs(ahead - 36) * 0.35;
        if (metric < bestMetric) {
          bestMetric = metric;
          bestTr = { x: tr.x, y: tr.y, z: tr.z, h: tr.h || 12, ahead, lat };
        }
      }

      let closeCam;
      if (bestTr) {
        // Place camera at track edge ~20m behind the target roadside tree, looking slightly across barrier/verge + full tree height
        const camS = (s1 + Math.max(0, bestTr.ahead - 22) + L) % L;
        const ac = p.at(camS);
        const sideSign = bestTr.lat >= 0 ? 1 : -1;
        // Stand slightly off centerline toward the opposite side so we see track edge, verge, barrier, ground & full tree
        const camLat = -sideSign * 3.0;
        const pos = [
          +(ac.x + camLat * ac.nx).toFixed(2),
          +(ac.y + 2.1).toFixed(2),
          +(ac.z + camLat * ac.nz).toFixed(2),
        ];
        const look = [
          +bestTr.x.toFixed(2),
          +(bestTr.y + Math.min(5.2, bestTr.h * 0.36)).toFixed(2),
          +bestTr.z.toFixed(2),
        ];
        closeCam = { pos, look, fov: 50, hasTree: true };
      } else {
        // Barren circuit: stand at s1 looking 28 deg off track axis across the verge, barrier, and open terrain
        const idx1 = Math.round(s1 / p.ds) % p.n;
        const occL = plan?.occ?.[0]?.[idx1] ? 1 : 0;
        const occR = plan?.occ?.[1]?.[idx1] ? 1 : 0;
        const sideSign = occL <= occR ? 1 : -1;
        const aTarget = p.at((s1 + 28) % L);
        const pos = [
          +(a1.x - sideSign * 2.5 * a1.nx).toFixed(2),
          +(a1.y + 2.1).toFixed(2),
          +(a1.z - sideSign * 2.5 * a1.nz).toFixed(2),
        ];
        const look = [
          +(aTarget.x + sideSign * 18.0 * aTarget.nx).toFixed(2),
          +(aTarget.y + 2.4).toFixed(2),
          +(aTarget.z + sideSign * 18.0 * aTarget.nz).toFixed(2),
        ];
        closeCam = { pos, look, fov: 52, hasTree: false };
      }

      spot = { s1, s2, close: closeCam, lapLen: Math.round(L) };
    }

    const ns = view.look?.nature?.stats ? view.look.nature.stats() : null;
    return {
      spot,
      setting: scn.setting || '?',
      ground: scn.ground || '?',
      time: scn.time || 'day',
      walls: !!scn.walls,
      density: scn.trees?.density ?? 0,
      curtain: scn.curtain ?? 0,
      vegTreeCount: trees.length,
      treeSpecies: [...treeSpecies].sort(),
      bushSpecies: [...bushSpecies].sort(),
      grassSpecies: [...grassSpecies].sort(),
      natureInit: ns,
    };
  }, savedSpot);

  spotsOut[id] = meta.spot;

  const shotDefs = [
    { name: '01_chase_a', mode: 'chase', s: meta.spot.s1 },
    { name: '02_cockpit_a', mode: 'cockpit', s: meta.spot.s1 },
    { name: '03_chase_b', mode: 'chase', s: meta.spot.s2 },
    { name: '04_close', mode: 'free', free: meta.spot.close },
  ];

  const shotStats = [];
  for (const sh of shotDefs) {
    const st = await page.evaluate((sDef) => {
      const d = window.__drive;
      const { world, view } = d;
      if (sDef.mode === 'free') {
        // Hide player car out of the way for unobstructed close roadside view
        if (view.player?.car?.group) view.player.car.group.visible = false;
        view.setFreeCam({ pos: sDef.free.pos, look: sDef.free.look, fov: sDef.free.fov, frame: 'world' });
      } else {
        if (view.player?.car?.group) view.player.car.group.visible = true;
        view.setFreeCam(null);
        world.body.place(sDef.s, 0, 22);
        view.setCamera(sDef.mode);
      }
      if (view.look?.nature?.snapLods) view.look.nature.snapLods();
      // Step 3 render passes so camera, shadows, and chunked nature pools settle cleanly
      for (let i = 0; i < 3; i++) {
        view.update(1 / 60, { paused: false, ctl: {} });
        view.render();
      }
      const vs = view.stats();
      const ns = view.look?.nature?.stats ? view.look.nature.stats() : null;
      return {
        calls: vs.calls,
        tris: vs.triangles,
        nature: ns ? {
          totalPlaced: ns.totalPlaced,
          visibleTrees: ns.visibleTrees,
          visibleBushes: ns.visibleBushes,
          visibleGrass: ns.visibleGrass,
          instances: ns.instances,
          lodCounts: ns.lodCounts,
          tris: ns.trianglesInView,
          calls: ns.drawCallsInView,
        } : null,
      };
    }, sh);

    await page.waitForTimeout(80);
    const outPng = path.join(cDir, sh.name + '.png');
    await page.screenshot({ path: outPng, type: 'png' });
    shotStats.push({ name: sh.name, ...st });
  }

  let tiers = null;
  if (TIER_SWEEP) {
    tiers = await page.evaluate((shotsList) => {
      const { world, view } = window.__drive;
      const out = {};
      for (const q of ['low', 'med', 'high', 'ultra']) {
        if (view.look?.nature?.setQuality) view.look.nature.setQuality(q);
        let maxCalls = 0, maxTris = 0, maxInst = 0;
        for (const sDef of shotsList) {
          if (sDef.mode === 'free') {
            if (view.player?.car?.group) view.player.car.group.visible = false;
            view.setFreeCam({ pos: sDef.free.pos, look: sDef.free.look, fov: sDef.free.fov, frame: 'world' });
          } else {
            if (view.player?.car?.group) view.player.car.group.visible = true;
            view.setFreeCam(null);
            world.body.place(sDef.s, 0, 22);
            view.setCamera(sDef.mode);
          }
          if (view.look?.nature?.snapLods) view.look.nature.snapLods();
          for (let i = 0; i < 2; i++) {
            view.update(1 / 60, { paused: false, ctl: {} });
            view.render();
          }
          const ns = view.look?.nature?.stats ? view.look.nature.stats() : null;
          if (ns) {
            if (ns.drawCallsInView > maxCalls) maxCalls = ns.drawCallsInView;
            if (ns.trianglesInView > maxTris) maxTris = ns.trianglesInView;
            if (ns.instances > maxInst) maxInst = ns.instances;
          }
        }
        out[q] = { calls: maxCalls, tris: maxTris, instances: maxInst };
      }
      return out;
    }, shotDefs);
  }

  const elapsedMs = Date.now() - t0;
  const maxInst = Math.max(...shotStats.map((x) => x.nature?.instances || 0));
  const maxNatTris = Math.max(...shotStats.map((x) => x.nature?.tris || 0));
  const maxNatCalls = Math.max(...shotStats.map((x) => x.nature?.calls || 0));

  summary[id] = {
    id,
    started: true,
    elapsedMs,
    ...meta,
    shots: shotStats,
    tiers,
    maxNatureInstances: maxInst,
    maxNatureTris: maxNatTris,
    maxNatureCalls: maxNatCalls,
    log,
  };

  const tierStr = tiers
    ? ` | tiers L:${tiers.low.calls}c/${(tiers.low.tris / 1000).toFixed(0)}k/${tiers.low.instances}i M:${tiers.med.calls}c/${(tiers.med.tris / 1000).toFixed(0)}k/${tiers.med.instances}i H:${tiers.high.calls}c/${(tiers.high.tris / 1000).toFixed(0)}k/${tiers.high.instances}i U:${tiers.ultra.calls}c/${(tiers.ultra.tris / 1000).toFixed(0)}k/${tiers.ultra.instances}i`
    : '';
  console.log(
    `[OK] ${id.padEnd(14)} ${meta.setting.padEnd(10)} d=${meta.density.toFixed(2)} c=${meta.curtain.toFixed(1)} ` +
    `placed=${meta.natureInit?.totalPlaced ?? 0} vegTrees=${meta.vegTreeCount} ` +
    `maxVis=${maxInst} (${(maxNatTris / 1000).toFixed(0)}k tris, ${maxNatCalls} calls) ` +
    `sp=[${meta.treeSpecies.join(',')}]${tierStr} (${(elapsedMs / 1000).toFixed(1)}s)`
  );

  await page.close();
}

for (const id of CIRCUITS) {
  await auditCircuit(id);
}

// Merge with any existing files in OUT so batched runs accumulate cleanly
const spotsFile = path.join(OUT, 'spots.json');
const prevSpots = fs.existsSync(spotsFile) ? JSON.parse(fs.readFileSync(spotsFile, 'utf8')) : {};
fs.writeFileSync(spotsFile, JSON.stringify({ ...prevSpots, ...spotsOut }, null, 2));

const statsFile = path.join(OUT, 'audit-stats.json');
const prevStats = fs.existsSync(statsFile) ? JSON.parse(fs.readFileSync(statsFile, 'utf8')) : {};
fs.writeFileSync(statsFile, JSON.stringify({ ...prevStats, ...summary }, null, 2));

await browser.close();
server.close();
console.log(`Saved ${CIRCUITS.length} circuits to ${OUT}`);
