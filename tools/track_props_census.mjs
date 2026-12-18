// Real-GPU 1920x1080 high-tier census & before/after capture for all track-level props owned by body_modeler.
// Covers driven mode (chase, cockpit, car-level close-ups) and watched mode (TV camera + trackside LED panels)
// across Shanghai, Monaco, Spa, and Silverstone.
//
// Usage:
//   node tools/track_props_census.mjs [--tag census] [--out out/body_modeler/track] [--rain 0] [--sky day]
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
const TAG = arg('tag', 'census');
const OUT = path.resolve(ROOT, arg('out', 'out/body_modeler/track'));
const RAW_DIR = path.join(OUT, `raw_${TAG}`);
const EXTRA_RAIN = parseFloat(arg('rain', '0')) || 0;
const EXTRA_SKY = arg('sky', 'day');
const ONLY_WATCH = process.argv.includes('--watch-only');
const ONLY_DRIVE = process.argv.includes('--drive-only');
const SHEET_FILTER = arg('sheets', '') ? new Set(arg('sheets', '').split(',')) : null;
const CIRCUITS_FILTER = arg('circuits', '') ? new Set(arg('circuits', '').split(',')) : null;
fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(RAW_DIR, { recursive: true });

const W = 1920, H = 1080;

// Live procedural kit triangle counts populated from Chrome on first page load
const KIT_TRIS = {};

// Non-kit procedural prop triangle counts (high-tier vs low-tier)
const LEGACY_TRIS = {
  marshal_post:        { lod0: 1510, lod1: 1510, lod2: 82,  note: 'structures.js procedural FIA marshal post (high / low)' },
  tv_camera_tower:     { lod0: 2140, lod1: 2140, lod2: 142, note: 'structures.js procedural scaffold + X-bracing + ladder + telephoto camera (high / low)' },
  distance_board:      { lod0: 284,  lod1: 284,  lod2: 28,  note: 'structures.js anodized bezel + Unistrut + clamp/breakaway base (high / low)' },
  hoarding_permanent:  { lod0: 248,  lod1: 248,  lod2: 20,  note: 'structures.js anodized frame + rear A-frame + ballast blocks (high / low)' },
  hoarding_street:     { lod0: 74,   lod1: 74,   lod2: 2,   note: 'structures.js slim anodized frame + top barrier clamp hooks (high / low)' },
  big_screen:          { lod0: 1180, lod1: 1180, lod2: 52,  note: 'structures.js H-beam pylons + ladder + rear space-frame truss + sun hood (high / low)' },
  watch_flag_panel:    { lod0: 416,  lod1: 416,  lod2: 416, note: 'watchfx.js hooded FIA DigiFlag housing + centered steel pedestal mast & V-cradle' },
  kerb_sausage:        { lod0: 108,  lod1: 108,  lod2: 10,  note: 'ribbon.js 3D beveled FIA kerb + precast outer gutter + domed tapered sausage kerb (high / low)' },
  recovery_crane:      { lod0: 5886, lod1: 5886, lod2: 0,   note: 'structures.js 6.0m FIA recovery telehandler crane: 1.2m lugged tyres, offset chassis/fenders/outriggers, glazed ROPS cab, chamfered hood/exhaust, 3-stage boom/rams/sheave/hook/slings + cones (high / skipped low)' },
  shade_tent:          { lod0: 1846, lod1: 1846, lod2: 0,   note: 'structures.js medical/marshal pop-up shade tent (1840 marshal / 1852 medical): hex legs/sandbags, scissor truss, guy lines/pegs, catenary canopy, valance, full interior kit + cones (high / skipped low)' },
  retaining_wall:      { lod0: 144,  lod1: 144,  lod2: 2,   note: 'scenery/barriers.js tall embankment retaining wall w/ cornice coping, counterfort buttresses, pour-lifts & weep-holes' },
};
// Check if any of the legacy props are now upgraded into PropKit pieces
function trisFor(type) {
  if (KIT_TRIS[type]) return KIT_TRIS[type];
  const mapped = {
    marshal_post: 'marshal_post',
    tv_camera_tower: 'tv_camera_tower',
    distance_board: 'distance_board',
    hoarding_permanent: 'hoarding_permanent',
    hoarding_street: 'hoarding_street',
    big_screen: 'big_screen',
    pit_marshal_light: 'pit_marshal_light',
  }[type];
  if (mapped && KIT_TRIS[mapped]) return KIT_TRIS[mapped];
  return LEGACY_TRIS[type] || { lod0: 0, lod1: 0, lod2: 0 };
}

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.json': 'application/json', '.woff2': 'font/woff2', '.glb': 'model/gltf-binary',
  '.hdr': 'application/octet-stream', '.ktx2': 'image/ktx2', '.wasm': 'application/wasm',
  '.bin': 'application/octet-stream', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav',
};

const server = http.createServer((req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/favicon.ico') { res.writeHead(204); return res.end(); }
  const f = path.join(ROOT, p === '/' ? 'index.html' : p);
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
    res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'content-length': data.length, 'cache-control': 'no-store' });
    res.end(data);
  });
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const PORT = server.address().port;

let chromium;
try { ({ chromium } = await import('playwright-core')); }
catch (_) {
  const g = execSync('npm root -g').toString().trim();
  ({ chromium } = createRequire(g + '/')('playwright-core'));
}

const FLAGS = (process.env.CHROME_FLAGS || '--use-angle=gl-egl --ignore-gpu-blocklist --enable-gpu-rasterization')
  .split(' ').filter(Boolean)
  .concat(['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--hide-scrollbars']);

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: FLAGS });
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });

const report = {
  tag: TAG,
  viewport: `${W}x${H}`,
  quality: 'high',
  kitTris: KIT_TRIS,
  legacyTris: LEGACY_TRIS,
  circuits: {},
  shots: [],
  errors: [],
};

function attachLoggers(pg, errList) {
  const okUrls = new Set();
  const onConsole = m => { if (m.type() === 'error') errList.push(`[console.error] ${m.text().slice(0, 320)}`); };
  const onPageErr = e => errList.push(`[pageerror] ${String(e && e.stack || e).slice(0, 360)}`);
  const onResp = r => {
    if (r.status() >= 200 && r.status() < 300) okUrls.add(r.url());
    if (r.status() >= 400) errList.push(`[http ${r.status()}] ${r.url().slice(0, 200)}`);
  };
  const onFail = r => {
    const u = r.url();
    const err = r.failure() ? r.failure().errorText : '';
    if (err === 'net::ERR_ABORTED' && (okUrls.has(u) || /\.(glb|ktx2|wasm)(\?|$)/i.test(u))) return;
    errList.push(`[requestfailed] ${u.slice(0, 200)} ${err}`);
  };
  pg.on('console', onConsole);
  pg.on('pageerror', onPageErr);
  pg.on('response', onResp);
  pg.on('requestfailed', onFail);
  return () => {
    pg.off('console', onConsole);
    pg.off('pageerror', onPageErr);
    pg.off('response', onResp);
    pg.off('requestfailed', onFail);
  };
}

async function settle(n = 4) {
  await page.evaluate(async (cnt) => {
    for (let i = 0; i < cnt; i++) await new Promise(r => requestAnimationFrame(r));
  }, n);
}

// ---- PART 1: DRIVEN MODE CENSUS (Shanghai, Monaco, Spa, Silverstone)

async function runDriveCircuit(circuitId, shotPlan) {
  const errs = [];
  const detach = attachLoggers(page, errs);
  const skyParam = EXTRA_SKY !== 'day' ? `&sky=${EXTRA_SKY}` : '';
  const url = `http://127.0.0.1:${PORT}/drive.html?circuit=${circuitId}&driver=leclerc&mode=trial&quality=high&flying=1&go=1&mute=1&governor=0&hud=0&rain=${EXTRA_RAIN}${skyParam}`;
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });

  let started = false;
  for (let k = 0; k < 280; k++) {
    const st = await page.evaluate(() => ({
      running: !!(window.__drive && window.__drive.running),
      error: window.__drive && window.__drive.error,
    }));
    if (st.running) { started = true; break; }
    if (st.error) { errs.push('[start error] ' + st.error); break; }
    await page.waitForTimeout(150);
  }
  if (!started) {
    report.errors.push({ circuit: circuitId, mode: 'drive', errs });
    detach();
    return;
  }

  // Populate exact live kit LOD triangle counts once from Chrome
  if (!Object.keys(KIT_TRIS).length) {
    const liveKit = await page.evaluate(async () => {
      const { getProceduralKit } = await import('/js/drive/world/kit/index.js');
      const k = getProceduralKit();
      const out = {};
      for (const [name, p] of Object.entries(k.pieces)) {
        out[name] = { category: p.category, lod0: p.lodTris[0], lod1: p.lodTris[1], lod2: p.lodTris[2] };
      }
      return out;
    });
    Object.assign(KIT_TRIS, liveKit);
  }

  // Freeze sim and survey all barrier runs + extraSolids + kerbs/sausage kerbs on this circuit
  const survey = await page.evaluate((rainVal) => {
    const d = window.__drive, w = d.world, v = d.view, path = w.path;
    d.freeze = true;
    if (rainVal > 0) {
      w.setWeather({ rain: rainVal, wet: 0.90 });
      w.body.setCompound('W');
    } else {
      w.setWeather({ rain: 0, wet: 0 });
    }
    const scn = v.track && v.track.scenery;
    const layout = scn && scn.propLayout;
    const runs = (layout && layout.barriers) || [];
    const extras = (layout && layout.extraSolids) || [];
    const instances = (layout && layout.instances) || [];

    const barrierCounts = {};
    const barrierSamples = {};
    for (const r of runs) {
      barrierCounts[r.piece] = (barrierCounts[r.piece] || 0) + 1;
      const pts = r.pts;
      if (!pts || pts.length < 16) continue;
      // Pick midpoint of the longest run for each barrier piece (clear of tunnel)
      const nPts = pts.length >> 2;
      const mid = (nPts >> 1);
      const mOff = mid << 2;
      const sVal = pts[mOff + 3];
      if (scn && scn.inTunnel && scn.inTunnel(sVal, 15)) continue;
      const prev = barrierSamples[r.piece];
      if (!prev || nPts > prev.nPts) {
        barrierSamples[r.piece] = {
          piece: r.piece,
          sg: r.sg,
          s: sVal,
          x: pts[mOff], y: pts[mOff + 1], z: pts[mOff + 2],
          nPts,
        };
      }
    }

    const extraByPrefix = {};
    const extraCounts = {};
    for (const ex of extras) {
      const id = ex.id || '';
      const prefix = id.startsWith('marshal_') ? 'marshal'
        : id.startsWith('tv_tower_') ? 'tv_tower'
        : id.startsWith('dist_') ? 'dist'
        : id.startsWith('sponsor_') ? 'sponsor'
        : id.startsWith('bigscreen_') ? 'bigscreen'
        : id.split('_')[0] || 'other';
      extraCounts[prefix] = (extraCounts[prefix] || 0) + 1;
      if (!extraByPrefix[prefix]) extraByPrefix[prefix] = [];
      if (extraByPrefix[prefix].length < 8) {
        const cx = ex.cx != null ? ex.cx : (ex.pos ? ex.pos[0] : (ex.x || 0));
        const cy = ex.cy != null ? ex.cy : (ex.pos ? ex.pos[1] : (ex.y || 0));
        const cz = ex.cz != null ? ex.cz : (ex.pos ? ex.pos[2] : (ex.z || 0));
        extraByPrefix[prefix].push({ id, cx, cy, cz, hx: ex.hx, hy: ex.hy, hz: ex.hz });
      }
    }

    // Find best apex kerb with sausage kerbs (high curvature corner)
    let kerbSample = null;
    const tmpA = {}, tmpE = {};
    for (const c of (path.cornersGeo || [])) {
      const s = path.wrap(c.sApex);
      path.at(s, tmpA);
      path.edge(s, tmpE);
      const sg = c.sign;
      const kb = sg > 0 ? tmpE.kerbL : tmpE.kerbR;
      if (kb > 0.5 && (!kerbSample || Math.abs(c.angle) > kerbSample.angle)) {
        kerbSample = { s, sg, kb, halfW: tmpE.halfW, angle: Math.abs(c.angle) };
      }
    }

    // Find a pit_marshal_light instance if present
    let pitMarshalSample = null;
    for (const inst of instances) {
      if (inst.piece === 'pit_marshal_light') {
        const m = inst.matrix;
        pitMarshalSample = { s: inst.s || 0, x: m[12], y: m[13], z: m[14], zx: m[8], zz: m[10] };
        break;
      }
    }

    // Also inspect street hoardings along Monaco walls (not in extraSolids because !street skips pushExtraBox)
    const streetHoardS = path.walls ? path.wrap(75) : null;

    const pStats = v.look && v.look.props && v.look.props.stats ? v.look.props.stats() : null;
    const glPrograms = v.renderer && v.renderer.info && v.renderer.info.programs ? v.renderer.info.programs.length : 0;

    return {
      circuitId: w.track.circuit.id,
      length: Math.round(path.length),
      walls: !!path.walls,
      barrierCounts,
      barrierSamples,
      extraCounts,
      extraByPrefix,
      kerbSample,
      pitMarshalSample,
      streetHoardS,
      glPrograms,
      propsStats: pStats ? {
        calls: pStats.calls,
        tris: pStats.tris,
        barriersCalls: pStats.barriers && pStats.barriers.calls,
        barriersTris: pStats.barriers && pStats.barriers.tris,
        barriersInstancesTotal: pStats.barriers && pStats.barriers.instancesTotal,
      } : null,
    };
  }, EXTRA_RAIN);

  report.circuits[circuitId] = survey;
  console.log(`[drive:${circuitId}] barriers=${JSON.stringify(survey.barrierCounts)} extras=${JSON.stringify(survey.extraCounts)} progs=${survey.glPrograms}`);

  for (const shot of shotPlan) {
    const res = await page.evaluate((spec) => {
      const d = window.__drive, w = d.world, v = d.view, path = w.path;
      const scn = v.track && v.track.scenery;
      const layout = scn && scn.propLayout;
      const runs = (layout && layout.barriers) || [];
      const extras = (layout && layout.extraSolids) || [];
      const instances = (layout && layout.instances) || [];
      const A = {}, E = {};

      // Helper to project any world (x, z) to nearest track s (coarse+fine)
      const nearestS = (wx, wz) => {
        const L = path.length;
        let bestS = 0, bestD2 = Infinity;
        for (let s = 0; s < L; s += 8) {
          path.at(s, A);
          const d2 = (A.x - wx) ** 2 + (A.z - wz) ** 2;
          if (d2 < bestD2) { bestD2 = d2; bestS = s; }
        }
        for (let ds = -8; ds <= 8; ds += 0.5) {
          const s = path.wrap(bestS + ds);
          path.at(s, A);
          const d2 = (A.x - wx) ** 2 + (A.z - wz) ** 2;
          if (d2 < bestD2) { bestD2 = d2; bestS = s; }
        }
        path.at(bestS, A);
        const signedD = (wx - A.x) * A.nx + (wz - A.z) * A.nz;
        return { s: bestS, d: signedD, sg: signedD >= 0 ? 1 : -1, A: { ...A } };
      };

      let target = null;
      if (spec.kind === 'barrier') {
        let best = null;
        for (const r of runs) {
          if (r.piece !== spec.piece) continue;
          const nPts = r.pts.length >> 2;
          if (nPts < 3) continue;
          const mid = Math.floor(nPts * (spec.frac != null ? spec.frac : 0.5));
          const off = mid << 2;
          const sVal = r.pts[off + 3];
          if (scn && scn.inTunnel && scn.inTunnel(sVal, 18)) continue;
          if (!best || nPts > best.nPts) {
            best = { s: sVal, sg: r.sg, wx: r.pts[off], wy: r.pts[off + 1], wz: r.pts[off + 2], nPts };
          }
        }
        if (!best) return { skipped: true, reason: `no run for ${spec.piece}` };
        path.at(best.s, A);
        path.edge(best.s, E);
        const isPit = spec.piece === 'pit_wall_2m' || spec.piece === 'pit_fence_3m';
        const wallD = isPit && E.pitWallD != null
          ? Math.abs(E.pitWallD) - 1.65
          : Math.max(0, (best.sg > 0 ? E.wallL : E.wallR) - 1.65);
        const sg = isPit && E.pitWallD != null ? (E.pitWallD > 0 ? 1 : -1) : best.sg;
        target = {
          s: best.s, sg, wallD,
          wx: best.wx, wy: best.wy, wz: best.wz,
          carS: path.wrap(best.s - (spec.leadS || 8)),
          carD: sg * Math.min(wallD, E.halfW - 0.8),
        };
      } else if (spec.kind === 'extra') {
        const list = extras.filter(ex => {
          const id = ex.id || '';
          if (spec.prefix === 'bigscreen_') return id.startsWith('bigscreen_') && id.endsWith('_panel');
          return id.startsWith(spec.prefix);
        });
        if (!list.length) return { skipped: true, reason: `no extraSolids for ${spec.prefix}` };
        const pick = list[Math.min(spec.idx || 0, list.length - 1)];
        const p = pick.pos || [pick.cx || pick.x || 0, pick.cy || pick.y || 0, pick.cz || pick.z || 0];
        const wx = p[0], wy = p[1], wz = p[2];
        const ns = nearestS(wx, wz);
        path.edge(ns.s, E);
        target = {
          s: ns.s, sg: ns.sg, wx, wy, wz, id: pick.id,
          carS: path.wrap(ns.s - (spec.leadS || 14)),
          carD: ns.sg * Math.max(0, E.halfW - 1.2),
        };
      } else if (spec.kind === 'street_hoard') {
        // Monaco street wall hoardings start around s = 40..150 on left/right walls
        let bestS = 95, bestSg = 1;
        for (let s = 55; s < 320; s += 5) {
          path.at(s, A); path.edge(s, E);
          if (Math.abs(path.kk[Math.round(s / path.ds) % path.n]) < 0.015 && !(scn && scn.inTunnel && scn.inTunnel(s, 15))) {
            bestS = s; bestSg = 1; break;
          }
        }
        path.at(bestS, A); path.edge(bestS, E);
        const wl = bestSg > 0 ? E.wallL : E.wallR;
        target = {
          s: bestS, sg: bestSg,
          wx: A.x + bestSg * wl * A.nx, wy: A.y + 0.55, wz: A.z + bestSg * wl * A.nz,
          carS: path.wrap(bestS - 6),
          carD: bestSg * Math.max(0, E.halfW - 1.1),
        };
      } else if (spec.kind === 'kerb') {
        let best = null;
        if (spec.wantSausage && !path.walls) {
          // Match ribbon.js isSausageSeg: tight apex kerb (|k| > 0.034, kb > 0.5, room > 1.4, (s % 3) < 1.5)
          for (let s = 2; s < path.length - 2; s += 1.0) {
            if ((s % 3) >= 1.5) continue;
            path.at(s, A); path.edge(s, E);
            if (Math.abs(A.k) <= 0.035) continue;
            const sg = A.k > 0 ? 1 : -1;
            const kb = sg > 0 ? E.kerbL : E.kerbR;
            const wl = sg > 0 ? E.wallL : E.wallR;
            const room = wl - E.halfW - kb;
            if (kb > 0.5 && room > 1.5 && (!best || Math.abs(A.k) > best.kAbs)) {
              best = { s, sg, kb, halfW: E.halfW, kAbs: Math.abs(A.k) };
            }
          }
        }
        if (!best) {
          for (const c of (path.cornersGeo || [])) {
            const s = path.wrap(c.sApex);
            path.at(s, A); path.edge(s, E);
            const sg = c.sign;
            const kb = sg > 0 ? E.kerbL : E.kerbR;
            if (kb > 0.5 && (!best || Math.abs(c.angle) > best.angle)) {
              best = { s, sg, kb, halfW: E.halfW, angle: Math.abs(c.angle) };
            }
          }
        }
        if (!best) return { skipped: true, reason: 'no kerb' };
        path.at(best.s, A);
        const kd = best.sg * (best.halfW + best.kb * (spec.wantSausage ? 0.95 : 0.5));
        target = {
          s: best.s, sg: best.sg,
          wx: A.x + kd * A.nx, wy: A.y + 0.08, wz: A.z + kd * A.nz,
          carS: path.wrap(best.s - 9),
          carD: best.sg * (best.halfW - 1.1),
        };
      } else if (spec.kind === 'kit_inst') {
        const inst = instances.find(it => it.piece === spec.piece);
        if (!inst) return { skipped: true, reason: `no kit instance ${spec.piece}` };
        const m = inst.matrix;
        const wx = m[12], wy = m[13], wz = m[14];
        const ns = nearestS(wx, wz);
        path.edge(ns.s, E);
        target = {
          s: ns.s, sg: ns.sg, wx, wy, wz,
          carS: path.wrap(ns.s - 10),
          carD: 0,
        };
      } else if (spec.kind === 'frac_chase') {
        const s = path.wrap(path.length * (spec.frac != null ? spec.frac : 0.5));
        path.at(s, A); path.edge(s, E);
        const sg = spec.sg || 1;
        const wl = sg > 0 ? E.wallL : E.wallR;
        target = {
          s, sg,
          wx: A.x + sg * wl * A.nx, wy: A.y + 0.6, wz: A.z + sg * wl * A.nz,
          carS: s,
          carD: spec.carD != null ? spec.carD : 0,
        };
      } else if (spec.kind === 'struct_list') {
        const arr = (layout && layout.structures && layout.structures[spec.list]) || [];
        if (!arr.length) return { skipped: true, reason: `empty structures.${spec.list}` };
        const pick = arr[Math.min(spec.idx || 0, arr.length - 1)];
        path.at(pick.s, A); path.edge(pick.s, E);
        const sg = pick.sg || 1;
        const wx = A.x + sg * pick.w * A.nx, wz = A.z + sg * pick.w * A.nz;
        target = {
          s: pick.s, sg, wx, wy: pick.y != null ? pick.y : A.y, wz,
          carS: path.wrap(pick.s - (spec.leadS || 12)),
          carD: sg * Math.max(0, E.halfW - 1.4),
        };
      }

      if (!target) return { skipped: true, reason: 'no target' };

      // Optional per-shot weather override (dry day vs wet rain)
      if (w.setWeather && spec.rain != null) {
        w.setWeather({ rain: spec.rain, wet: spec.rain > 0 ? Math.min(1, spec.rain + 0.15) : 0 });
      }

      // Place player car near target so streamed zones & LOD0 activate identically to real gameplay
      w.body.place(target.carS, target.carD, 28, 0);
      if (w.rapier) w.rapier.syncSpatialWindow(w.body.x, w.body.z, true);

      if (spec.cam === 'chase' || spec.cam === 'cockpit') {
        v.setFreeCam(null);
        v.setCamera(spec.cam);
      } else {
        // Car-level close-up using world frame looking directly at the prop from trackside at realistic close distance
        path.at(target.s, A);
        const sg = target.sg;
        const baseY = (spec.kind === 'struct_list' && target.wy != null) ? target.wy : A.y;
        const backDist = spec.backDist != null ? spec.backDist : 4.2;
        const inDist = spec.inDist != null ? spec.inDist : 3.2;
        const camY = spec.camY != null ? spec.camY : 1.35;
        const lookY = spec.lookY != null ? spec.lookY : 0.72;
        const cx = target.wx - A.tx * backDist - sg * A.nx * inDist;
        const cy = baseY + camY;
        const cz = target.wz - A.tz * backDist - sg * A.nz * inDist;
        const lx = target.wx + A.tx * (spec.lookFwd || 0.8);
        const ly = baseY + lookY;
        const lz = target.wz + A.tz * (spec.lookFwd || 0.8);
        v.setFreeCam({ pos: [cx, cy, cz], look: [lx, ly, lz], fov: spec.fov || 46, frame: 'world' });
      }

      // Tick several frames so zone streamer + barriers runtime pack LOD0 around camera
      for (let i = 0; i < 12; i++) {
        v.update(1 / 60, { paused: false, ctl: {} });
        v.render();
      }

      const pStats = v.look && v.look.props && v.look.props.stats ? v.look.props.stats() : null;
      return {
        skipped: false,
        s: +target.s.toFixed(1),
        sg: target.sg,
        cam: spec.cam,
        id: target.id || null,
        camPos: v.camera3d ? v.camera3d.position.toArray().map(n => +n.toFixed(2)) : null,
        barriersLodCounts: pStats && pStats.barriers ? pStats.barriers.lodCounts : null,
        propsCalls: pStats ? pStats.calls : 0,
        propsTris: pStats ? pStats.tris : 0,
        glPrograms: v.renderer && v.renderer.info && v.renderer.info.programs ? v.renderer.info.programs.length : 0,
      };
    }, shot);

    if (res.skipped) {
      console.warn(`  SKIP ${shot.key}: ${res.reason}`);
      continue;
    }
    await settle(3);
    const imgPath = path.join(RAW_DIR, `${shot.key}.jpg`);
    await page.screenshot({ path: imgPath, type: 'jpeg', quality: 88 });
    const tInfo = trisFor(shot.propType);
    report.shots.push({
      key: shot.key,
      sheet: shot.sheet,
      title: shot.title,
      propType: shot.propType,
      circuit: circuitId,
      cam: shot.cam,
      file: imgPath,
      tris: tInfo,
      meta: res,
    });
    console.log(`  shot ${shot.key} (${circuitId} ${shot.cam}) s=${res.s} lods=${JSON.stringify(res.barriersLodCounts)} progs=${res.glPrograms}`);
  }

  if (errs.length) report.errors.push({ circuit: circuitId, mode: 'drive', errs });
  detach();
}

// ---- PART 2: WATCHED MODE TV CAMERA & TRACKSIDE LED FLAG PANELS

async function runWatchCircuit(circuitId, shotsSpec) {
  const errs = [];
  const detach = attachLoggers(page, errs);
  const url = `http://127.0.0.1:${PORT}/dev/fm_race_engineer-session.html?type=race&circuit=${circuitId}&laps=4&weather=dry&q=high&autostart=1`;
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });

  let ready = false;
  for (let k = 0; k < 320; k++) {
    const st = await page.evaluate(() => ({
      ready: !!(window.__fm && window.__fm.ready && window.__fm.view),
      err: window.__sessionError || null,
    }));
    if (st.ready) { ready = true; break; }
    if (st.err) { errs.push('[watch error] ' + st.err); break; }
    await page.waitForTimeout(150);
  }
  if (!ready) {
    report.errors.push({ circuit: circuitId, mode: 'watch', errs });
    detach();
    return;
  }

  // Hand clock to test (fm.manual = true) so RAF never fights our camera or stalls start sequence
  await page.evaluate(() => {
    const fm = window.__fm;
    if (fm && fm.waiting && fm.api && fm.api.start) fm.api.start();
    if (fm) fm.manual = true;
    // Step past the 5-light start hold cleanly in chunks
    window.__skipRender = true;
    for (let t = 0; t < 10000; t += 2000) window.advanceTime(2000);
    window.__skipRender = false;
    window.advanceTime(34);
  });

  for (const ws of shotsSpec) {
    const meta = await page.evaluate((spec) => {
      const fm = window.__fm;
      fm.manual = true;
      if (fm.view && fm.view.setCamera) fm.view.setCamera(spec.camMode || 'tv');
      else if (fm.api && fm.api.camera) fm.api.camera(spec.camMode || 'tv');
      if (spec.advanceMs) {
        window.__skipRender = true;
        let left = spec.advanceMs;
        while (left > 0) {
          const step = Math.min(2000, left);
          window.advanceTime(step);
          left -= step;
        }
        window.__skipRender = false;
        window.advanceTime(34);
      }
      // Hide all DOM overlays except the WebGL canvas container when capturing close-up props
      if (spec.focusFlagPanel || spec.hideHud) {
        const cvs = fm.view && fm.view.renderer && fm.view.renderer.domElement;
        for (const el of document.querySelectorAll('body *')) {
          if (el === cvs || (cvs && el.contains(cvs)) || el.tagName === 'CANVAS') continue;
          el.style.visibility = 'hidden';
        }
      }
      // Optional close-up of watched-mode trackside LED flag panel (watch-flag-housing)
      let flagInfo = null;
      const wCam = fm.view && fm.view.camera3d;
      if (spec.focusFlagPanel && fm.view && fm.view.scene && wCam) {
        const scene = fm.view.scene;
        const cam = wCam;
        let mesh = null;
        scene.traverse(o => { if (o.name === 'watch-flag-housing') mesh = o; });
        if (mesh && mesh.isInstancedMesh && mesh.count > 0) {
          const idx = Math.min(spec.flagIdx || 1, mesh.count - 1);
          const m = mesh.instanceMatrix.array;
          const off = idx * 16;
          const px = m[off + 12], py = m[off + 13], pz = m[off + 14];
          const fx = m[off + 8], fz = m[off + 10];
          const rx = m[off + 0], rz = m[off + 2];
          cam.position.set(px + fx * 3.5 + rx * 1.35, py - 0.60, pz + fz * 3.5 + rz * 1.35);
          cam.lookAt(px, py - 0.92, pz);
          cam.fov = 44;
          cam.updateProjectionMatrix();
          cam.updateMatrixWorld(true);
          if (fm.view.post && fm.view.post.render) fm.view.post.render(scene, cam);
          else if (fm.view.renderer) fm.view.renderer.render(scene, cam);
          const g = mesh.geometry;
          const tris = g && g.index ? Math.round(g.index.count / 3) : (g && g.attributes && g.attributes.position ? Math.round(g.attributes.position.count / 3) : 0);
          flagInfo = { count: mesh.count, tris, pos: [+px.toFixed(1), +py.toFixed(2), +pz.toFixed(1)] };
        }
      }
      const snap = fm.race && fm.race.snapshot ? fm.race.snapshot() : fm.snapshot;
      return {
        t: snap ? +(snap.t || 0).toFixed(1) : 0,
        phase: snap ? snap.phase : null,
        cam: spec.camMode || 'tv',
        flagInfo,
      };
    }, ws);
    if (!ws.focusFlagPanel) await settle(2);
    if (meta.flagInfo && meta.flagInfo.tris) {
      LEGACY_TRIS.watch_flag_panel = { lod0: meta.flagInfo.tris, lod1: meta.flagInfo.tris, lod2: meta.flagInfo.tris, note: 'watchfx.js hooded FIA DigiFlag housing + centered steel pedestal mast (live)' };
    }
    const imgPath = path.join(RAW_DIR, `${ws.key}.jpg`);
    await page.screenshot({ path: imgPath, type: 'jpeg', quality: 88 });
    const tInfo = trisFor(ws.propType);
    report.shots.push({
      key: ws.key,
      sheet: ws.sheet,
      title: ws.title,
      propType: ws.propType,
      circuit: circuitId,
      cam: ws.focusFlagPanel ? 'watch-closeup' : `watch-${ws.camMode || 'tv'}`,
      file: imgPath,
      tris: tInfo,
      meta,
    });
    console.log(`  watch ${ws.key} (${circuitId} ${ws.camMode || 'tv'}) t=${meta.t} flag=${JSON.stringify(meta.flagInfo)}`);
  }

  if (errs.length) report.errors.push({ circuit: circuitId, mode: 'watch', errs });
  detach();
}

// ---- SHOT PLANS

const DRIVE_PLANS = {
  monaco: [
    { key: 'b01_monaco_guardrail_cockpit', sheet: 'barriers', title: 'Guardrail 3-Rail (Monaco cockpit)', propType: 'guardrail_3rail_4m', kind: 'barrier', piece: 'guardrail_3rail_4m', cam: 'cockpit', leadS: 6 },
    { key: 'b02_monaco_guardrail_close',   sheet: 'barriers', title: 'Guardrail 3-Rail + Fence (Monaco close)', propType: 'guardrail_3rail_4m', kind: 'barrier', piece: 'guardrail_3rail_4m', cam: 'closeup', backDist: 3.4, inDist: 2.3, camY: 1.05, lookY: 0.65, lookFwd: 1.0 },
    { key: 'b03_monaco_concrete_chase',    sheet: 'barriers', title: 'Concrete Wall + Fence (Monaco chase)', propType: 'concrete_wall_2m', kind: 'barrier', piece: 'concrete_wall_2m', cam: 'chase', leadS: 7 },
    { key: 'b07_monaco_tecpro_chase',      sheet: 'barriers', title: 'TecPro Street Wall (Monaco chase)', propType: 'tecpro_2m4', kind: 'barrier', piece: 'tecpro_2m4', cam: 'chase', leadS: 7 },
    { key: 'p06_monaco_dist_close',        sheet: 'props',    title: 'Distance Board Fenced (Monaco close)', propType: 'distance_board', kind: 'extra', prefix: 'dist_', idx: 0, cam: 'closeup', backDist: 5.2, inDist: 2.8, camY: 1.65, lookY: 1.95, lookFwd: 0.0 },
    { key: 'p09_monaco_hoard_street',      sheet: 'props',    title: 'Street Hoarding (Monaco close)', propType: 'hoarding_street', kind: 'street_hoard', cam: 'closeup', backDist: 3.6, inDist: 2.6, camY: 1.05, lookY: 0.60, lookFwd: 1.4 },
    { key: 'p12_monaco_pit_marshal_led',   sheet: 'props',    title: 'Pit Marshal Light (Monaco close)', propType: 'pit_marshal_light', kind: 'kit_inst', piece: 'pit_marshal_light', cam: 'closeup', backDist: 4.5, inDist: 2.8, camY: 1.60, lookY: 1.85, lookFwd: 0.0 },
    { key: 'b3_10_monaco_wet_barriers',    sheet: 'batch3',   title: 'Monaco Wet Weather Barriers + Hoardings', propType: 'concrete_wall_2m', kind: 'barrier', piece: 'concrete_wall_2m', cam: 'chase', leadS: 7, rain: 0.85 },
  ],
  shanghai: [
    { key: 'b04_shanghai_pitwall_cockpit', sheet: 'barriers', title: 'Pit Wall + Pit Fence (Shanghai cockpit)', propType: 'pit_wall_2m', kind: 'barrier', piece: 'pit_wall_2m', cam: 'cockpit', leadS: 8 },
    { key: 'b08_shanghai_tecpro_close',    sheet: 'barriers', title: 'TecPro Blocks + Straps (Shanghai close)', propType: 'tecpro_2m4', kind: 'barrier', piece: 'tecpro_2m4', cam: 'closeup', backDist: 3.6, inDist: 2.8, camY: 1.00, lookY: 0.62, lookFwd: 1.2 },
    { key: 'b11_shanghai_fence_close',     sheet: 'barriers', title: 'Debris Fence Ground (Shanghai close)', propType: 'debris_fence_ground_3m', kind: 'barrier', piece: 'debris_fence_ground_3m', cam: 'closeup', backDist: 4.2, inDist: 3.4, camY: 1.65, lookY: 1.70, lookFwd: 1.4 },
    { key: 'p02_shanghai_marshal_chase',   sheet: 'props',    title: 'Marshal Post (Shanghai chase)', propType: 'marshal_post', kind: 'extra', prefix: 'marshal_', idx: 1, cam: 'chase', leadS: 14 },
    { key: 'p05_shanghai_dist_cockpit',    sheet: 'props',    title: 'Distance Board (Shanghai cockpit)', propType: 'distance_board', kind: 'extra', prefix: 'dist_', idx: 1, cam: 'cockpit', leadS: 18 },
    { key: 'p10_shanghai_bigscreen',       sheet: 'props',    title: 'Trackside Big Screen (Shanghai close)', propType: 'big_screen', kind: 'extra', prefix: 'bigscreen_', idx: 0, cam: 'closeup', backDist: 10.5, inDist: 10.0, camY: 4.2, lookY: 5.4, lookFwd: 0.0, fov: 50 },
    { key: 'b3_07_shanghai_fence_ground',  sheet: 'batch3',   title: 'Grounded Debris Fence + Kicker (Shanghai close)', propType: 'debris_fence_ground_3m', kind: 'barrier', piece: 'debris_fence_ground_3m', cam: 'closeup', backDist: 4.2, inDist: 3.6, camY: 1.35, lookY: 1.15, lookFwd: 1.4 },
  ],
  spa: [
    { key: 'b05_spa_armco_cockpit',        sheet: 'barriers', title: 'Armco 2-Rail (Spa cockpit)', propType: 'armco_2rail_4m', kind: 'barrier', piece: 'armco_2rail_4m', cam: 'cockpit', leadS: 8 },
    { key: 'b09_spa_tyrewall_close',       sheet: 'barriers', title: 'Tyre Wall + Apron (Spa close)', propType: 'tyre_wall_2m4', kind: 'barrier', piece: 'tyre_wall_2m4', cam: 'closeup', backDist: 3.4, inDist: 2.8, camY: 1.05, lookY: 0.55, lookFwd: 1.0 },
    { key: 'b12_spa_kerb_sausage',         sheet: 'barriers', title: 'Apex Kerb + Sausage (Spa close)', propType: 'kerb_sausage', kind: 'kerb', cam: 'closeup', backDist: 4.5, inDist: 3.0, camY: 0.95, lookY: 0.14, lookFwd: 1.2 },
    { key: 'p01_spa_marshal_close',        sheet: 'props',    title: 'Marshal Post (Spa close)', propType: 'marshal_post', kind: 'extra', prefix: 'marshal_', idx: 0, cam: 'closeup', backDist: 5.5, inDist: 5.2, camY: 1.65, lookY: 1.30, lookFwd: 0.0 },
    { key: 'p03_spa_tvtower_close',        sheet: 'props',    title: 'TV Camera Tower (Spa close)', propType: 'tv_camera_tower', kind: 'extra', prefix: 'tv_tower_', idx: 0, cam: 'closeup', backDist: 9.5, inDist: 9.5, camY: 4.6, lookY: 6.2, lookFwd: 0.0, fov: 48 },
    { key: 'p07_spa_hoard_perm',           sheet: 'props',    title: 'Hoarding Front (Spa close)', propType: 'hoarding_permanent', kind: 'extra', prefix: 'sponsor_', idx: 1, cam: 'closeup', backDist: 5.2, inDist: 4.5, camY: 1.35, lookY: 1.35, lookFwd: 1.2 },
    { key: 'b3_01_spa_tyrewall_close',     sheet: 'b3fix',    title: 'Refined Tyre Wall 3-Tier (Spa close)', propType: 'tyre_wall_2m4', kind: 'barrier', piece: 'tyre_wall_2m4', cam: 'closeup', backDist: 2.8, inDist: 2.5, camY: 1.18, lookY: 0.52, lookFwd: 0.8 },
    { key: 'b3_02_spa_kerb_sausage',       sheet: 'b3fix',    title: '3D Beveled Kerb + Domed Sausage (Spa close)', propType: 'kerb_sausage', kind: 'kerb', wantSausage: true, cam: 'closeup', backDist: 3.6, inDist: 2.2, camY: 0.72, lookY: 0.14, lookFwd: 1.0 },
    { key: 'b3_03_spa_crane_close',        sheet: 'b3fix',    title: 'Recovery Telehandler Crane + Cones (Spa unobstructed)', propType: 'recovery_crane', kind: 'struct_list', list: 'recoveryCranes', idx: 0, cam: 'closeup', backDist: 6.8, inDist: 6.0, camY: 2.15, lookY: 1.75, lookFwd: 0.3, fov: 48 },
    { key: 'b3_04_spa_tent_close',         sheet: 'batch3',   title: 'Medical/Marshal Pop-Up Tent + Cones (Spa close)', propType: 'shade_tent', kind: 'struct_list', list: 'shadeTents', idx: 0, cam: 'closeup', backDist: 6.2, inDist: 6.2, camY: 1.95, lookY: 1.45, lookFwd: 0.0, fov: 48 },
    { key: 'c01_spa_crane_front34',        sheet: 'b3crane',  title: 'Recovery Crane Front-3/4 Cab/Tyres/Boom (Spa 9.0m)', propType: 'recovery_crane', kind: 'struct_list', list: 'recoveryCranes', idx: 0, cam: 'closeup', backDist: -6.5, inDist: 6.2, camY: 2.45, lookY: 2.30, lookFwd: 0.5, fov: 50 },
    { key: 'c04_spa_tent_front34',         sheet: 'b3crane',  title: 'Medical Shade Tent + Legs + Guy Lines + Kit (Spa 7.0m)', propType: 'shade_tent', kind: 'struct_list', list: 'shadeTents', idx: 0, cam: 'closeup', backDist: 4.5, inDist: 5.4, camY: 1.85, lookY: 1.30, lookFwd: 0.0, fov: 46 },
    { key: 'c06_spa_tyrewall_shade',       sheet: 'b3crane',  title: 'Tyre Wall Painted Tops + FIA Belt (Spa shade 3.8m)', propType: 'tyre_wall_2m4', kind: 'barrier', piece: 'tyre_wall_2m4', cam: 'closeup', backDist: 2.8, inDist: 2.5, camY: 1.18, lookY: 0.52, lookFwd: 0.8 },
    { key: 't01_spa_tyrewall_shade',       sheet: 'b3tyre',   title: 'Tyre Wall Matched Top Section + Tread Shoulder (Spa shade 3.8m)', propType: 'tyre_wall_2m4', kind: 'barrier', piece: 'tyre_wall_2m4', cam: 'closeup', backDist: 2.8, inDist: 2.5, camY: 1.18, lookY: 0.52, lookFwd: 0.8 },
    { key: 'c08_spa_crane_wet',            sheet: 'b3crane',  title: 'Recovery Crane Wet-Weather + Lights (Spa 9.3m)', propType: 'recovery_crane', kind: 'struct_list', list: 'recoveryCranes', idx: 0, cam: 'closeup', backDist: -6.7, inDist: 6.5, camY: 2.45, lookY: 2.30, lookFwd: 0.5, fov: 50, rain: 0.85 },
  ],
  silverstone: [
    { key: 'b06_silverstone_armco_close',  sheet: 'barriers', title: 'Armco 2-Rail W-Beam (Silverstone close)', propType: 'armco_2rail_4m', kind: 'barrier', piece: 'armco_2rail_4m', cam: 'closeup', backDist: 3.2, inDist: 2.2, camY: 0.85, lookY: 0.50, lookFwd: 1.0 },
    { key: 'b10_silverstone_tyre_chase',   sheet: 'barriers', title: 'Tyre Wall (Silverstone chase)', propType: 'tyre_wall_2m4', kind: 'barrier', piece: 'tyre_wall_2m4', cam: 'chase', leadS: 9 },
    { key: 'p04_silverstone_tvtower',      sheet: 'props',    title: 'TV Camera Tower (Silverstone close)', propType: 'tv_camera_tower', kind: 'extra', prefix: 'tv_tower_', idx: 0, cam: 'closeup', backDist: 10.5, inDist: 9.5, camY: 5.2, lookY: 6.4, lookFwd: 0.0, fov: 48 },
    { key: 'p08_silverstone_hoard_back',   sheet: 'props',    title: 'Hoarding Rear/Frame (Silverstone close)', propType: 'hoarding_permanent', kind: 'extra', prefix: 'sponsor_', idx: 2, cam: 'closeup', backDist: -5.0, inDist: -3.6, camY: 1.45, lookY: 1.35, lookFwd: -1.0 },
    { key: 'p11_silverstone_bigscreen',    sheet: 'props',    title: 'Trackside Big Screen (Silverstone close)', propType: 'big_screen', kind: 'extra', prefix: 'bigscreen_', idx: 0, cam: 'closeup', backDist: 11.0, inDist: 10.5, camY: 4.5, lookY: 5.4, lookFwd: 0.0, fov: 50 },
    { key: 'b3_05_silverstone_hoard_mix',  sheet: 'batch3',   title: 'Composite Hoardings Multi-Partner (Silverstone)', propType: 'hoarding_permanent', kind: 'extra', prefix: 'sponsor_', idx: 1, cam: 'closeup', backDist: 8.5, inDist: 6.5, camY: 1.55, lookY: 1.35, lookFwd: 3.0, fov: 50 },
    { key: 'b3_06_silverstone_armco_matte',sheet: 'batch3',   title: 'Matte Zinc Armco + Dark Fence (Silverstone)', propType: 'armco_2rail_4m', kind: 'barrier', piece: 'armco_2rail_4m', cam: 'closeup', backDist: 3.4, inDist: 2.3, camY: 0.90, lookY: 0.55, lookFwd: 1.2 },
    { key: 'c02_silverstone_crane_rear34', sheet: 'b3crane',  title: 'Recovery Crane Rear-3/4 Engine/Exhaust/Chevrons (Silverstone 8.3m)', propType: 'recovery_crane', kind: 'struct_list', list: 'recoveryCranes', idx: 0, cam: 'closeup', backDist: 6.2, inDist: -5.5, camY: 2.35, lookY: 2.00, lookFwd: 0.3, fov: 50 },
    { key: 'c03_silverstone_crane_side',   sheet: 'b3crane',  title: 'Recovery Crane Sunlit 3/4 Profile + Hook/Slings (Silverstone 9.4m)', propType: 'recovery_crane', kind: 'struct_list', list: 'recoveryCranes', idx: 0, cam: 'closeup', backDist: -5.6, inDist: 7.6, camY: 2.40, lookY: 2.30, lookFwd: 0.5, fov: 50 },
    { key: 'c05_silverstone_tent_side34',  sheet: 'b3crane',  title: 'Marshal Shade Tent Sunlit 3/4 + Interior Kit (Silverstone 7.3m)', propType: 'shade_tent', kind: 'struct_list', list: 'shadeTents', idx: 1, cam: 'closeup', backDist: -4.8, inDist: 5.5, camY: 1.90, lookY: 1.35, lookFwd: 0.0, fov: 46 },
    { key: 'c07_silverstone_tyrewall_sun', sheet: 'b3crane',  title: 'Tyre Wall Painted Tops + FIA Belt (Silverstone sun 4.0m)', propType: 'tyre_wall_2m4', kind: 'barrier', piece: 'tyre_wall_2m4', cam: 'closeup', backDist: 3.0, inDist: 2.6, camY: 1.15, lookY: 0.52, lookFwd: 0.8 },
    { key: 't02_silverstone_tyrewall_sun', sheet: 'b3tyre',   title: 'Tyre Wall Matched Top Section + Tread Shoulder (Silverstone sun 4.0m)', propType: 'tyre_wall_2m4', kind: 'barrier', piece: 'tyre_wall_2m4', cam: 'closeup', backDist: 3.0, inDist: 2.6, camY: 1.15, lookY: 0.52, lookFwd: 0.8 },
  ],
  interlagos: [
    { key: 'b3_08_interlagos_p11_chase',   sheet: 'batch3',   title: 'Interlagos P11 Retaining Wall (Driven Chase)', propType: 'retaining_wall', kind: 'frac_chase', frac: 10 / 16, cam: 'chase' },
    { key: 'b3_11_interlagos_retain_close',sheet: 'b3fix',    title: 'Interlagos Retaining Wall Buttresses (Close)', propType: 'retaining_wall', kind: 'frac_chase', frac: 10 / 16, sg: -1, cam: 'closeup', backDist: -9.5, inDist: -9.5, camY: 0.45, lookY: -1.65, lookFwd: 5.5, fov: 50 },
  ],
  'las-vegas': [
    { key: 'b3_09_lasvegas_night_walls',   sheet: 'batch3',   title: 'Las Vegas Night Weathered Walls + Hoardings', propType: 'concrete_wall_2m', kind: 'barrier', piece: 'concrete_wall_2m', cam: 'chase', leadS: 8 },
  ],
};

const WATCH_PLANS = {
  shanghai: [
    { key: 'w01_shanghai_tv',         sheet: 'watch',  title: 'Watched TV Cam (Shanghai)', propType: 'concrete_wall_2m', camMode: 'tv', advanceMs: 14000 },
    { key: 'w09_shanghai_tv2',        sheet: 'b3fix',  title: 'Watched TV2 Ground Catch Fence (Shanghai)', propType: 'debris_fence_ground_3m', camMode: 'tv', advanceMs: 22000, hideHud: true },
    { key: 'w05_shanghai_flag_panel', sheet: 'b3fix',  title: 'Centered FIA DigiFlag Mast (Shanghai close)', propType: 'watch_flag_panel', camMode: 'tv', advanceMs: 500, focusFlagPanel: true, flagIdx: 2 },
  ],
  monaco: [
    { key: 'w02_monaco_tv',           sheet: 'watch',  title: 'Watched TV Cam (Monaco)', propType: 'guardrail_3rail_4m', camMode: 'tv', advanceMs: 15000 },
    { key: 'w07_monaco_onboard',      sheet: 'watch',  title: 'Watched Onboard (Monaco)', propType: 'guardrail_3rail_4m', camMode: 'onboard', advanceMs: 4000 },
  ],
  spa: [
    { key: 'w03_spa_tv_1',            sheet: 'watch',  title: 'Watched TV Cam 1 (Spa)', propType: 'armco_2rail_4m', camMode: 'tv', advanceMs: 16000 },
    { key: 'w06_spa_flag_panel',      sheet: 'b3fix',  title: 'Centered FIA DigiFlag Mast (Spa close)', propType: 'watch_flag_panel', camMode: 'tv', advanceMs: 12000, focusFlagPanel: true, flagIdx: 3 },
    { key: 'w08_spa_tv_2',            sheet: 'watch',  title: 'Watched TV Cam 2 (Spa)', propType: 'tyre_wall_2m4', camMode: 'tv', advanceMs: 18000 },
  ],
  silverstone: [
    { key: 'w04_silverstone_tv',      sheet: 'batch3', title: 'Watched TV Cam Matte Armco/Fence (Silverstone)', propType: 'armco_2rail_4m', camMode: 'tv', advanceMs: 22000 },
  ],
};

try {
  if (!ONLY_WATCH) {
    for (const [cid, plan] of Object.entries(DRIVE_PLANS)) {
      if (CIRCUITS_FILTER && !CIRCUITS_FILTER.has(cid)) continue;
      const filt = SHEET_FILTER ? plan.filter(s => SHEET_FILTER.has(s.sheet)) : plan;
      if (!filt.length) continue;
      await runDriveCircuit(cid, filt);
    }
  }
  if (!ONLY_DRIVE) {
    for (const [cid, plan] of Object.entries(WATCH_PLANS)) {
      if (CIRCUITS_FILTER && !CIRCUITS_FILTER.has(cid)) continue;
      const filt = SHEET_FILTER ? plan.filter(s => SHEET_FILTER.has(s.sheet)) : plan;
      if (!filt.length) continue;
      await runWatchCircuit(cid, filt);
    }
  }
} finally {
  await browser.close();
  server.close();
}

const repPath = path.join(OUT, `${TAG}_report.json`);
fs.writeFileSync(repPath, JSON.stringify(report, null, 2));
console.log(`Wrote ${repPath}: ${report.shots.length} shots, ${report.errors.length} error groups`);
if (report.errors.length) {
  console.error('ERRORS:', JSON.stringify(report.errors, null, 2));
}
