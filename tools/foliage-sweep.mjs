// Batched cockpit-view foliage quality sweep across all 25 circuits (low, med, high + storm cases)
// plus programmatic intersection, floating-trunk, and clearance diagnostics.
//
// Usage:
//   node tools/foliage-sweep.mjs --tier low  --out out/nature/sweep
//   node tools/foliage-sweep.mjs --tier med  --out out/nature/sweep
//   node tools/foliage-sweep.mjs --tier high --out out/nature/sweep --audit
//   node tools/foliage-sweep.mjs --storm     --out out/nature/sweep
//   node tools/foliage-sweep.mjs --tier high --circuits spa,sepang --out out/nature/sweep_after
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const hasFlag = (k) => process.argv.includes('--' + k);

const ROOT = path.resolve(arg('root', path.resolve(path.dirname(new URL(import.meta.url).pathname), '..')));
const OUT = path.resolve(arg('out', 'out/nature/sweep'));
const TIER = arg('tier', 'high');
const IS_STORM = hasFlag('storm');
const WANT_AUDIT = hasFlag('audit') || (!IS_STORM && TIER === 'high');
const SPOTS_FILE = path.resolve(arg('spots', path.join(ROOT, 'out/foliage-audit/before/spots.json')));
const CIRCUITS_ARG = arg('circuits', '');

const ALL_25 = [
  'albert-park', 'shanghai', 'suzuka', 'miami', 'montreal',
  'monaco', 'barcelona', 'red-bull-ring', 'silverstone', 'spa',
  'hungaroring', 'zandvoort', 'monza', 'madring', 'baku',
  'sepang', 'marina-bay', 'cota', 'mexico-city', 'interlagos',
  'las-vegas', 'lusail', 'yas-marina', 'sakhir', 'jeddah',
];
const STORM_3 = ['spa', 'suzuka', 'sepang'];

const spots = JSON.parse(fs.readFileSync(SPOTS_FILE, 'utf8'));

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.webp': 'image/webp', '.json': 'application/json',
  '.woff2': 'font/woff2', '.glb': 'model/gltf-binary', '.hdr': 'application/octet-stream',
  '.ktx2': 'image/ktx2', '.wasm': 'application/wasm', '.bin': 'application/octet-stream',
};

const server = http.createServer((req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0]);
  const f = path.join(ROOT, p === '/' ? 'drive.html' : p);
  if (!f.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  fs.readFile(f, (e, data) => {
    if (e) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(data);
  });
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
  .split(' ')
  .concat(['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--hide-scrollbars']);
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: FLAGS });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });

let activeErrors = [];
let activeWarnings = [];
page.on('console', m => {
  if (m.type() === 'error') activeErrors.push(`[console.error] ${m.text().slice(0, 300)}`);
  else if (m.type() === 'warning' && /WebGL|GL_|three|shader|program/i.test(m.text())) {
    activeWarnings.push(`[console.warn] ${m.text().slice(0, 300)}`);
  }
});
page.on('pageerror', e => activeErrors.push(`[pageerror] ${String(e && e.stack || e).slice(0, 400)}`));
page.on('response', r => { if (r.status() >= 400) activeErrors.push(`[http ${r.status()}] ${r.url().slice(0, 200)}`); });

async function runCircuitTier(id, tier, outSubdir, extraQuery = '', runAudit = false) {
  activeErrors = [];
  activeWarnings = [];
  const sp = spots[id];
  if (!sp) throw new Error(`Missing spot for ${id}`);
  const outDir = path.join(OUT, outSubdir);
  fs.mkdirSync(outDir, { recursive: true });

  const qExtra = extraQuery ? `&${extraQuery}` : '';
  const url = `http://127.0.0.1:${port}/drive.html?go=1&mute=1&capture=1&circuit=${id}&mode=trial&auto=1&quality=${tier}${qExtra}`;
  const t0 = Date.now();
  await page.goto(url, { waitUntil: 'domcontentloaded' });

  let started = false;
  for (let k = 0; k < 300; k++) {
    const st = await page.evaluate(() => ({
      running: !!(window.__drive && window.__drive.running),
      error: window.__drive && window.__drive.error,
    }));
    if (st.running) { started = true; break; }
    if (st.error) { activeErrors.push(`[start] ${st.error}`); break; }
    await page.waitForTimeout(200);
  }
  if (!started) {
    console.error(`[sweep] FAILED to start ${id} (${tier}):`, activeErrors);
    return { id, tier, started: false, errors: activeErrors, warnings: activeWarnings };
  }

  await page.evaluate(() => {
    const menu = document.getElementById('menu');
    if (menu) menu.style.display = 'none';
    window.__drive.freeze = true;
    const { view } = window.__drive;
    if (view.player?.car?.group) view.player.car.group.visible = true;
    view.setFreeCam(null);
    view.setCamera('cockpit');
    for (const c of view.cars || []) {
      if (!c.isPlayer && c.car && c.car.group) c.car.group.visible = false;
    }
  });

  const shotList = [
    { key: 's1', s: sp.s1 },
    { key: 's2', s: sp.s2 },
  ];

  const shotStats = {};
  for (const sh of shotList) {
    const st = await page.evaluate((sVal) => {
      const { world, view } = window.__drive;
      world.body.place(sVal, 0, 22);
      view.setCamera('cockpit');
      if (view.look?.nature?.snapLods) view.look.nature.snapLods();
      for (let i = 0; i < 4; i++) {
        view.update(1 / 60, { paused: false, ctl: {} });
        view.render();
      }
      const vs = view.stats();
      const ns = view.look?.nature?.stats ? view.look.nature.stats() : null;
      const activeTreeSp = new Set();
      const activeBushSp = new Set();
      for (const ch of (view.look?.nature?.group?.children || [])) {
        if (!ch.visible || !ch.count) continue;
        const mT = /^(.+)_L[012]_(fol|bark)$/.exec(ch.name || '');
        if (mT) {
          if (mT[1].startsWith('bush_')) activeBushSp.add(mT[1]);
          else activeTreeSp.add(mT[1]);
        }
      }
      return {
        calls: vs.calls,
        tris: vs.triangles,
        nature: ns ? {
          calls: ns.drawCallsInView,
          tris: ns.trianglesInView,
          inst: ns.instances,
          trees: ns.visibleTrees,
          bushes: ns.visibleBushes,
          grass: ns.visibleGrass,
          lods: ns.lodCounts,
          treeSp: [...activeTreeSp].sort(),
          bushSp: [...activeBushSp].sort(),
        } : null,
      };
    }, sh.s);
    await page.waitForTimeout(60);
    const pngPath = path.join(outDir, `${id}_${sh.key}.png`);
    await page.screenshot({ path: pngPath, type: 'png' });
    shotStats[sh.key] = { s: sh.s, file: path.relative(OUT, pngPath), ...st };
  }

  let audit = null;
  if (runAudit) {
    audit = await page.evaluate(() => {
      const { view } = window.__drive;
      const veg = view.track?.group?.userData?.vegetation;
      const nat = view.look?.nature;
      const trees = nat && nat.getTreePlacements ? nat.getTreePlacements() : [];
      const extraBushes = veg?.extraBushes || [];
      const scn = veg?.scn || {};
      const path = veg?.path || view.track?.path;
      const terrain = veg?.terrain;
      const plan = veg?.plan;
      const rsv = scn.reserve || null;
      const blocked = veg?.blocked || null;
      const pit = path?.pit || null;

      const tBuf = { y: 0, dist: 0 };
      const pBuf = { s: 0, d: 0 };

      const standHit = (x, z, pad = 0) => {
        if (!plan?.stands?.length) return false;
        for (let i = 0; i < plan.stands.length; i++) {
          const s = plan.stands[i];
          const ex = x - s.x, ez = z - s.z;
          const al = ex * s.tx + ez * s.tz;
          const b = ex * s.bx + ez * s.bz;
          if (Math.abs(al) < s.len * 0.5 + pad && b > -pad && b < s.depth + pad) return true;
        }
        return false;
      };

      const pitHit = (x, z, pad = 0) => {
        if (!pit || !pit.zoneLen || !plan?.pitBuilding) return false;
        path.project(x, z, undefined, pBuf);
        const pb = plan.pitBuilding;
        const rel = ((pBuf.s - pit.entryS) % path.length + path.length) % path.length;
        const relSigned = rel > path.length * 0.5 ? rel - path.length : rel;
        if (relSigned < pb.o0 - pad || relSigned > pb.o1 + pad) return false;
        const sameSide = (pBuf.d > 0) === (pit.sign > 0);
        if (!sameSide) return false;
        const idx = Math.round(path.wrap(pBuf.s) / path.ds) % path.n;
        const wall = path.lay?.wall?.[pit.sign > 0 ? 0 : 1]?.[idx] || 14;
        const off = Math.abs(pBuf.d) - wall;
        return off > -pad && off < 32 + pad;
      };

      const counts = {
        totalTrees: trees.length,
        totalExtraBushes: extraBushes.length,
        trunkInsideWall: 0,
        canopyOverFence: 0,
        trunkInBlocked: 0,
        canopyInBlocked: 0,
        trunkInReserve: 0,
        canopyInReserve: 0,
        trunkInStand: 0,
        canopyInStand: 0,
        trunkInPit: 0,
        floatingTrunks: 0,
        slopeFloatingTrunks: 0,
        buriedTrunks: 0,
        bushInsideWall: 0,
        bushOverWall: 0,
        bushInBlocked: 0,
        bushInReserve: 0,
        bushInStand: 0,
        bushFloating: 0,
      };
      const samples = {
        trunkInsideWall: [],
        canopyOverFence: [],
        trunkInBlocked: [],
        canopyInBlocked: [],
        trunkInReserve: [],
        canopyInReserve: [],
        trunkInStand: [],
        canopyInStand: [],
        trunkInPit: [],
        floatingTrunks: [],
        slopeFloatingTrunks: [],
        buriedTrunks: [],
        bushInsideWall: [],
        bushInBlocked: [],
        bushInReserve: [],
        bushInStand: [],
        bushFloating: [],
      };
      const pushSample = (key, item) => {
        counts[key]++;
        if (samples[key].length < 8) samples[key].push(item);
      };

      for (let i = 0; i < trees.length; i++) {
        const tr = trees[i];
        const near = (tr.trackDist ?? 999) < 120;
        if (terrain) {
          terrain.sample(tr.x, tr.z, tBuf);
          const dy = tr.y - tBuf.y;
          if (dy > 0.03) {
            pushSample('floatingTrunks', { sp: tr.sp, x: +tr.x.toFixed(1), z: +tr.z.toFixed(1), dy: +dy.toFixed(2), dist: +tBuf.dist.toFixed(1) });
          } else if (dy < -0.95) {
            pushSample('buriedTrunks', { sp: tr.sp, x: +tr.x.toFixed(1), z: +tr.z.toFixed(1), dy: +dy.toFixed(2), dist: +tBuf.dist.toFixed(1) });
          }
          // Check steep slope drop across 0.7m trunk flare radius for near-track trees
          if (near) {
            let minY = tBuf.y;
            for (let a = 0; a < 4; a++) {
              const ang = a * 1.5708;
              const s2 = { y: 0, dist: 0 };
              terrain.sample(tr.x + Math.cos(ang) * 0.7, tr.z + Math.sin(ang) * 0.7, s2);
              if (s2.y < minY) minY = s2.y;
            }
            if (tr.y - minY > 0.22) {
              pushSample('slopeFloatingTrunks', { sp: tr.sp, x: +tr.x.toFixed(1), z: +tr.z.toFixed(1), gap: +(tr.y - minY).toFixed(2), dist: +tBuf.dist.toFixed(1) });
            }
          }
        }
        if (near && path) {
          path.project(tr.x, tr.z, undefined, pBuf);
          const idx = Math.round(path.wrap(pBuf.s) / path.ds) % path.n;
          const wall = path.lay?.wall?.[pBuf.d > 0 ? 0 : 1]?.[idx] || 12;
          const clearFromWall = Math.abs(pBuf.d) - wall;
          const cr = tr.r || 4.0;
          if (clearFromWall < 0.8) {
            pushSample('trunkInsideWall', { sp: tr.sp, s: Math.round(pBuf.s), clear: +clearFromWall.toFixed(2), r: +cr.toFixed(1) });
          } else if (clearFromWall < Math.min(cr * 0.62, 4.2)) {
            pushSample('canopyOverFence', { sp: tr.sp, s: Math.round(pBuf.s), clear: +clearFromWall.toFixed(2), r: +cr.toFixed(1) });
          }
          if (blocked && blocked(tr.x, tr.z)) {
            pushSample('trunkInBlocked', { sp: tr.sp, s: Math.round(pBuf.s), x: +tr.x.toFixed(1), z: +tr.z.toFixed(1), dist: +tBuf.dist.toFixed(1) });
          } else if (blocked && cr > 3.5) {
            const probeR = Math.min(cr * 0.55, 4.2);
            let bHit = false;
            for (let a = 0; a < 4; a++) {
              const ang = a * 1.5708;
              if (blocked(tr.x + Math.cos(ang) * probeR, tr.z + Math.sin(ang) * probeR)) { bHit = true; break; }
            }
            if (bHit) pushSample('canopyInBlocked', { sp: tr.sp, s: Math.round(pBuf.s), x: +tr.x.toFixed(1), z: +tr.z.toFixed(1), r: +cr.toFixed(1) });
          }
          if (rsv && rsv.hit(tr.x, tr.z, 1.0)) {
            pushSample('trunkInReserve', { sp: tr.sp, s: Math.round(pBuf.s), x: +tr.x.toFixed(1), z: +tr.z.toFixed(1), dist: +tBuf.dist.toFixed(1) });
          } else if (rsv && rsv.hit(tr.x, tr.z, Math.min(cr * 0.55, 4.0))) {
            pushSample('canopyInReserve', { sp: tr.sp, s: Math.round(pBuf.s), x: +tr.x.toFixed(1), z: +tr.z.toFixed(1), r: +cr.toFixed(1) });
          }
          if (standHit(tr.x, tr.z, 0.5)) {
            pushSample('trunkInStand', { sp: tr.sp, s: Math.round(pBuf.s), x: +tr.x.toFixed(1), z: +tr.z.toFixed(1) });
          } else if (standHit(tr.x, tr.z, Math.min(cr * 0.5, 3.5))) {
            pushSample('canopyInStand', { sp: tr.sp, s: Math.round(pBuf.s), x: +tr.x.toFixed(1), z: +tr.z.toFixed(1), r: +cr.toFixed(1) });
          }
          if (pitHit(tr.x, tr.z, 1.0)) {
            pushSample('trunkInPit', { sp: tr.sp, s: Math.round(pBuf.s), x: +tr.x.toFixed(1), z: +tr.z.toFixed(1) });
          }
        }
      }

      for (let i = 0; i < extraBushes.length; i++) {
        const eb = extraBushes[i];
        if (terrain) {
          terrain.sample(eb.x, eb.z, tBuf);
          const dy = eb.y - tBuf.y;
          if (dy > 0.05) {
            pushSample('bushFloating', { sp: eb.sp, x: +eb.x.toFixed(1), z: +eb.z.toFixed(1), dy: +dy.toFixed(2) });
          }
        }
        if (path) {
          path.project(eb.x, eb.z, undefined, pBuf);
          const idx = Math.round(path.wrap(pBuf.s) / path.ds) % path.n;
          const wall = path.lay?.wall?.[pBuf.d > 0 ? 0 : 1]?.[idx] || 12;
          const clearFromWall = Math.abs(pBuf.d) - wall;
          if (clearFromWall < 0.8) {
            pushSample('bushInsideWall', { sp: eb.sp, s: Math.round(pBuf.s), clear: +clearFromWall.toFixed(2) });
          }
          const bBaseR = eb.sp === 'bush_planter_bed' ? 0.95
            : eb.sp === 'bush_tropical_fern' ? 1.665
            : eb.sp === 'bush_banana' ? 2.477
            : eb.sp === 'bush_understory_lush' ? 2.399
            : eb.sp === 'bush_bamboo' ? 2.777
            : eb.sp === 'bush_oleander' ? 1.762
            : eb.sp === 'bush_agave' ? 1.623
            : eb.sp === 'bush_desert_scrub' ? 1.630
            : 1.55;
          const bRad = bBaseR * (eb.sxy ?? eb.sy ?? 1);
          if (clearFromWall - bRad < -0.02) {
            pushSample('bushOverWall', { sp: eb.sp, s: Math.round(pBuf.s), clear: +clearFromWall.toFixed(2), r: +bRad.toFixed(2) });
          }
          if (blocked && blocked(eb.x, eb.z)) {
            pushSample('bushInBlocked', { sp: eb.sp, s: Math.round(pBuf.s), x: +eb.x.toFixed(1), z: +eb.z.toFixed(1) });
          }
          if (rsv && rsv.hit(eb.x, eb.z, 0.8)) {
            pushSample('bushInReserve', { sp: eb.sp, s: Math.round(pBuf.s), x: +eb.x.toFixed(1), z: +eb.z.toFixed(1) });
          }
          if (standHit(eb.x, eb.z, 0.5)) {
            pushSample('bushInStand', { sp: eb.sp, s: Math.round(pBuf.s), x: +eb.x.toFixed(1), z: +eb.z.toFixed(1) });
          }
        }
      }

      return {
        setting: scn.setting,
        ground: scn.ground,
        time: scn.time,
        walls: !!scn.walls,
        groundTint: scn.groundTint,
        counts,
        samples,
      };
    });
  }

  const elapsedMs = Date.now() - t0;
  const s1n = shotStats.s1.nature;
  const s2n = shotStats.s2.nature;
  const maxC = Math.max(s1n?.calls || 0, s2n?.calls || 0);
  const maxT = Math.max(s1n?.tris || 0, s2n?.tris || 0);
  const maxI = Math.max(s1n?.inst || 0, s2n?.inst || 0);
  console.log(`[sweep] ${id.padEnd(14)} ${outSubdir.padEnd(10)} ${(elapsedMs / 1000).toFixed(1)}s | max ${maxC}c/${Math.round(maxT / 1000)}k/${maxI}i | err=${activeErrors.length} warn=${activeWarnings.length}`);
  if (audit) {
    const c = audit.counts;
    const issues = [];
    for (const k of ['trunkInsideWall', 'canopyOverFence', 'trunkInBlocked', 'canopyInBlocked', 'trunkInReserve', 'canopyInReserve', 'trunkInStand', 'canopyInStand', 'trunkInPit', 'floatingTrunks', 'slopeFloatingTrunks', 'buriedTrunks', 'bushInsideWall', 'bushOverWall', 'bushInBlocked', 'bushInReserve', 'bushInStand', 'bushFloating']) {
      if (c[k] > 0) issues.push(`${k}=${c[k]}`);
    }
    if (issues.length) console.log(`        AUDIT: ${issues.join(', ')}`);
  }

  return {
    id, tier, outSubdir, started: true, elapsedMs,
    shots: shotStats,
    audit,
    errors: activeErrors,
    warnings: activeWarnings,
  };
}

const results = [];
if (IS_STORM) {
  const cList = CIRCUITS_ARG ? CIRCUITS_ARG.split(',').filter(Boolean) : STORM_3;
  for (const t of ['low', 'med', 'high']) {
    for (const id of cList) {
      results.push(await runCircuitTier(id, t, `storm_${t}`, 'rain=0.95', false));
    }
  }
  fs.writeFileSync(path.join(OUT, 'storm-results.json'), JSON.stringify(results, null, 2));
} else {
  const cList = CIRCUITS_ARG ? CIRCUITS_ARG.split(',').filter(Boolean) : ALL_25;
  for (const id of cList) {
    results.push(await runCircuitTier(id, TIER, TIER, '', WANT_AUDIT));
  }
  fs.writeFileSync(path.join(OUT, `${TIER}-results.json`), JSON.stringify(results, null, 2));
}

await browser.close();
server.close();
console.log(`[sweep] DONE (${results.length} runs, total errors=${results.reduce((a, r) => a + (r.errors?.length || 0), 0)})`);
