// Batched 1920x1080 high-tier census & before/after capture for owned track props:
// grandstands & crowd, floodlight masts/roof mounts, trackside buildings/facades/placekit, backdrop skyline.
// Usage:
//   node tools/aero_track_census.mjs [--tag census] [--circuits shanghai,monaco,spa,silverstone] [--out out/aero_modeler/track] [--mode all|drive|watch] [--sky-extra wet]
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
const OUT = path.resolve(ROOT, arg('out', 'out/aero_modeler/track'));
const TAG = arg('tag', 'census');
const CIRCUITS = arg('circuits', 'shanghai,monaco,spa,silverstone').split(',').map(s => s.trim()).filter(Boolean);
const ONLY_SHOTS = arg('shots', '').split(',').map(s => s.trim()).filter(Boolean);
const INCLUDE_WATCH = arg('watch', '1') !== '0';
const INCLUDE_WET = arg('wet', '0') === '1';
const W = 1920, H = 1080;

fs.mkdirSync(OUT, { recursive: true });

// Exact per-LOD tri counts are measured live inside the browser module graph (importmap 'three').
let KIT_TRIS = {};

const fmtLod = (t) => (t ? `L0:${t[0]} L1:${t[1]} L2:${t[2]}` : 'L0:? L1:? L2:?');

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
const port = server.address().port;
const baseUrl = `http://127.0.0.1:${port}`;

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

async function newPage() {
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push('pageerror: ' + (e && e.message || e)));
  page.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
  // Prevent external font/CDN stalls on headless pod: fulfill fonts empty and map three CDN to local vendor files
  await page.route(/^https?:\/\/(fonts\.googleapis\.com|fonts\.gstatic\.com)\//, r => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  await page.route(/^https:\/\/cdn\.jsdelivr\.net\/npm\/three@0\.160\.0\/(.*)$/, (r) => {
    const sub = r.request().url().replace(/^https:\/\/cdn\.jsdelivr\.net\/npm\/three@0\.160\.0\//, '');
    const localPath = sub.startsWith('build/')
      ? path.join(ROOT, 'js/vendor/three', sub.slice('build/'.length))
      : sub.startsWith('examples/jsm/')
        ? path.join(ROOT, 'js/vendor/three/addons', sub.slice('examples/jsm/'.length))
        : '';
    if (localPath && fs.existsSync(localPath)) {
      return r.fulfill({ status: 200, contentType: 'text/javascript', body: fs.readFileSync(localPath) });
    }
    return r.continue();
  });
  // Track post-ready shader links
  await page.addInitScript(() => {
    window.__shaderDiag = { phase: 'boot', bootLinks: 0, postLinks: 0 };
    const orig = WebGL2RenderingContext.prototype.linkProgram;
    WebGL2RenderingContext.prototype.linkProgram = function (p) {
      if (window.__shaderDiag) {
        if (window.__shaderDiag.phase === 'ready') window.__shaderDiag.postLinks++;
        else window.__shaderDiag.bootLinks++;
      }
      return orig.call(this, p);
    };
  });
  return { ctx, page, errs };
}

async function waitDriveReady(page) {
  await page.waitForFunction(() => {
    const d = window.__drive;
    if (d && d.error) throw new Error('drive error: ' + d.error);
    return !!(d && d.running && d.view && d.world);
  }, null, { timeout: 120000 });
  await settleFrames(page, 6);
  await page.evaluate(() => {
    if (window.__shaderDiag) window.__shaderDiag.phase = 'ready';
    const d = window.__drive;
    if (d && d.hud && d.hud.root) d.hud.root.style.display = 'none';
  });
  await page.waitForTimeout(200);
}

async function settleFrames(page, n = 4) {
  await page.evaluate((count) => new Promise((res) => {
    let k = 0;
    const step = () => { if (++k >= count) res(); else requestAnimationFrame(step); };
    requestAnimationFrame(step);
  }), n);
}

async function shootB64(page) {
  await settleFrames(page, 4);
  const buf = await page.screenshot({ type: 'jpeg', quality: 92 });
  return 'data:image/jpeg;base64,' + buf.toString('base64');
}

// Find deterministic camera targets inside the live drive world
async function pickTargets(page) {
  return page.evaluate(() => {
    const d = window.__drive;
    const tr = d.view.track;
    const path = d.view.path || tr.path;
    const pl = tr.scenery && tr.scenery.propLayout;
    const stands = (pl && pl.structures && pl.structures.stands) || [];
    const floods = (pl && pl.structures && pl.structures.floodlights) || [];

    // 1. Best roofed main grandstand (22-row preferred, fallback any roofed, fallback any)
    const s22 = stands.find(s => s.rows >= 20 && s.roof) || stands.find(s => s.roof) || stands[0] || null;
    // Also an open / secondary stand for variety if present
    const sOpen = stands.find(s => !s.roof && s !== s22) || stands[Math.min(1, stands.length - 1)] || s22;

    // Stand front close-up + rear/end structure close-up
    let standFront = null, standRear = null, standS = 0;
    if (s22) {
      standS = s22.s;
      // Front 3/4 view from track side (~19m in front of stand face, ~9m along tangent, eye+elevated 3.8m)
      const fx = s22.x - s22.bx * 19 + s22.tx * 9;
      const fz = s22.z - s22.bz * 19 + s22.tz * 9;
      const fy = s22.y + 3.6;
      const lx = s22.x + s22.bx * 5.0 - s22.tx * 2.0;
      const lz = s22.z + s22.bz * 5.0 - s22.tz * 2.0;
      const ly = s22.y + (s22.rows >= 20 ? 5.8 : 4.2);
      standFront = { pos: [fx, fy, fz], look: [lx, ly, lz], fov: 44, rows: s22.rows, roof: !!s22.roof, len: s22.len };

      // Rear / end-wall 3/4 view showing back elevation, trusses, stair/end-cap
      const halfL = (s22.len || 24) * 0.5;
      const dep = s22.depth || 14;
      const rx = s22.x + s22.tx * (halfL + 15) + s22.bx * (dep + 13);
      const rz = s22.z + s22.tz * (halfL + 15) + s22.bz * (dep + 13);
      const ry = s22.y + 6.2;
      const rlx = s22.x + s22.tx * (halfL * 0.2) + s22.bx * (dep * 0.6);
      const rlz = s22.z + s22.tz * (halfL * 0.2) + s22.bz * (dep * 0.6);
      const rly = s22.y + (s22.rows >= 20 ? 5.5 : 4.0);
      standRear = { pos: [rx, ry, rz], look: [rlx, rly, rlz], fov: 44 };
    }

    // 2. Floodlight mast (ground-mounted) + roof-mounted floodlight
    const flMast = floods.find(f => !f.roofMount && f.s > 80) || floods.find(f => !f.roofMount) || floods[0] || null;
    const flRoof = floods.find(f => f.roofMount) || null;
    let floodCam = null;
    if (flMast) {
      const m = flMast.matrix;
      const ox = m[12], oy = m[13], oz = m[14];
      const xx = m[0], xz = m[2];
      const nzx = m[8], nzz = m[10]; // outward away from track
      // Stand on track side looking slightly up at the mast pole, base, bracket & luminaire head
      const cx = ox - nzx * 17.5 + xx * 8.5;
      const cz = oz - nzz * 17.5 + xz * 8.5;
      const cy = oy + 5.2;
      const lx = ox - nzx * 0.8;
      const lz = oz - nzz * 0.8;
      const ly = oy + 10.6;
      floodCam = { pos: [cx, cy, cz], look: [lx, ly, lz], fov: 46, roofMount: !!flMast.roofMount, s: flMast.s };
    }

    // 3. Nearest prominent trackside buildings (sample along track and pick highest building density within 20..85m)
    const bldPts = [];
    const placePts = [];
    let bldTris = 0, archTris = 0, skyTris = 0, placeTris = 0;
    const countM = (mesh) => {
      const g = mesh.geometry;
      if (!g) return 0;
      const n = g.index ? g.index.count / 3 : (g.attributes.position ? g.attributes.position.count / 3 : 0);
      return Math.round(n * (mesh.isInstancedMesh ? mesh.count : 1));
    };
    tr.group.traverse((o) => {
      if (!o.isMesh || !o.geometry || !o.geometry.attributes || !o.geometry.attributes.position) return;
      const nm = o.name || '';
      const pn = (o.parent && o.parent.name) || '';
      const t = countM(o);
      if (pn.startsWith('place') || nm.startsWith('place')) {
        placeTris += t;
        const p = o.geometry.attributes.position;
        const step = Math.max(1, Math.floor(p.count / 40));
        for (let i = 0; i < p.count; i += step) {
          const y = p.getY(i);
          if (y > 4 && y < 70) placePts.push([p.getX(i), y, p.getZ(i)]);
        }
      } else if (nm === 'bld-arch-detail') {
        archTris += t;
      } else if (nm.startsWith('bld_') || nm === 'bldtop') {
        bldTris += t;
        const p = o.geometry.attributes.position;
        const step = Math.max(1, Math.floor(p.count / 120));
        for (let i = 0; i < p.count; i += step) {
          const y = p.getY(i);
          if (y > 5 && y < 85) bldPts.push([p.getX(i), y, p.getZ(i)]);
        }
      } else if (nm === 'hills' || nm === 'skyline' || nm.includes('horizon') || nm.includes('backdrop')) {
        skyTris += t;
      }
    });

    // Walk track samples to find (a) best close-up trackside building view and (b) best skyline/horizon view
    const a = {};
    let bestBld = { score: -1, cam: null };
    let bestSky = { score: -1, cam: null };
    const samples = 48;
    for (let k = 0; k < samples; k++) {
      const s = (k / samples) * path.length;
      if (tr.scenery && tr.scenery.inTunnel && tr.scenery.inTunnel(s, 15)) continue;
      path.at(s, a);
      for (const side of [-1, 1]) {
        const vx = side * a.nx, vz = side * a.nz;
        let nearCnt = 0, sumX = 0, sumY = 0, sumZ = 0;
        let farCnt = 0, fSumX = 0, fSumY = 0, fSumZ = 0;
        for (let i = 0; i < bldPts.length; i++) {
          const dx = bldPts[i][0] - a.x, dz = bldPts[i][2] - a.z;
          const dist = Math.hypot(dx, dz);
          const dot = (dx * vx + dz * vz) / (dist || 1);
          if (dist > 14 && dist < 85 && dot > 0.45) {
            nearCnt++; sumX += bldPts[i][0]; sumY += bldPts[i][1]; sumZ += bldPts[i][2];
          } else if (dist >= 110 && dist < 520 && dot > 0.35) {
            farCnt++; fSumX += bldPts[i][0]; fSumY += bldPts[i][1]; fSumZ += bldPts[i][2];
          }
        }
        // Boost if placekit points are also nearby
        for (let i = 0; i < placePts.length; i++) {
          const dx = placePts[i][0] - a.x, dz = placePts[i][2] - a.z;
          const dist = Math.hypot(dx, dz);
          const dot = (dx * vx + dz * vz) / (dist || 1);
          if (dist > 14 && dist < 95 && dot > 0.45) {
            nearCnt += 2; sumX += placePts[i][0] * 2; sumY += placePts[i][1] * 2; sumZ += placePts[i][2] * 2;
          }
        }
        if (nearCnt > bestBld.score) {
          const mx = sumX / nearCnt, my = sumY / nearCnt, mz = sumZ / nearCnt;
          bestBld = {
            score: nearCnt,
            cam: {
              pos: [a.x - vx * 5, a.y + 3.2, a.z - vz * 5],
              look: [mx, Math.max(a.y + 7.5, my * 0.82), mz],
              fov: 46,
            },
          };
        }
        if (farCnt > bestSky.score) {
          const mx = fSumX / farCnt, my = fSumY / farCnt, mz = fSumZ / farCnt;
          bestSky = {
            score: farCnt,
            cam: {
              pos: [a.x, a.y + 6.5, a.z],
              look: [mx, Math.max(a.y + 14, my * 0.75), mz],
              fov: 50,
            },
          };
        }
      }
    }

    // Fallback skyline camera: look straight down the start/finish or longest straight from elevated player view
    if (!bestSky.cam || bestSky.score < 2) {
      path.at(240, a);
      const b = {};
      path.at(480, b);
      bestSky.cam = { pos: [a.x, a.y + 8.5, a.z], look: [b.x, b.y + 14, b.z], fov: 50 };
    }
    if (!bestBld.cam) {
      path.at(60, a);
      bestBld.cam = { pos: [a.x, a.y + 4, a.z], look: [a.x + a.nx * 50, a.y + 12, a.z + a.nz * 50], fov: 46 };
    }

    return {
      standFront,
      standRear,
      floodCam,
      bldCam: bestBld.cam,
      skyCam: bestSky.cam,
      counts: {
        stands: stands.length,
        floods: floods.length,
        bldTris,
        archTris,
        skyTris,
        placeTris,
      },
    };
  });
}

// Stitch up to 9 base64 images into a crisp labelled 3x3 JPEG sheet using a lightweight Playwright page
async function makeSheet(browser, tiles, title, outFile) {
  const cols = 3;
  const rows = Math.ceil(tiles.length / cols);
  const tw = 960, th = 540, capH = 44, hdrH = 48, gap = 8;
  const cw = cols * tw + (cols + 1) * gap;
  const ch = hdrH + rows * (th + capH) + (rows + 1) * gap;
  const ctx = await browser.newContext({ viewport: { width: Math.min(cw, 1280), height: 720 } });
  const page = await ctx.newPage();
  await page.setContent(`<!doctype html><html><body style="margin:0;background:#111"><canvas id="c" width="${cw}" height="${ch}"></canvas></body></html>`);
  const dataUrl = await page.evaluate(async ({ tiles, title, cols, tw, th, capH, hdrH, gap, cw, ch }) => {
    const c = document.getElementById('c');
    const g = c.getContext('2d');
    g.fillStyle = '#0e1015';
    g.fillRect(0, 0, cw, ch);
    g.fillStyle = '#181c26';
    g.fillRect(0, 0, cw, hdrH);
    g.fillStyle = '#f3f5f8';
    g.font = 'bold 22px system-ui, -apple-system, sans-serif';
    g.fillText(title, 16, 31);

    const loadImg = (src) => new Promise((res, rej) => {
      const im = new Image();
      im.onload = () => res(im);
      im.onerror = rej;
      im.src = src;
    });

    for (let i = 0; i < tiles.length; i++) {
      const col = i % cols, row = Math.floor(i / cols);
      const x = gap + col * (tw + gap);
      const y = hdrH + gap + row * (th + capH + gap);
      g.fillStyle = '#191d27';
      g.fillRect(x, y, tw, th + capH);
      if (tiles[i].img) {
        const im = await loadImg(tiles[i].img);
        g.drawImage(im, x, y, tw, th);
      }
      g.fillStyle = '#131720';
      g.fillRect(x, y + th, tw, capH);
      g.fillStyle = '#ffffff';
      g.font = 'bold 16px system-ui, -apple-system, sans-serif';
      g.fillText(tiles[i].label, x + 10, y + th + 19);
      if (tiles[i].sub) {
        g.fillStyle = '#a8b5cc';
        g.font = '13px monospace';
        g.fillText(tiles[i].sub, x + 10, y + th + 37);
      }
    }
    return c.toDataURL('image/jpeg', 0.90);
  }, { tiles, title, cols, tw, th, capH, hdrH, gap, cw, ch });
  await ctx.close();
  const b64 = dataUrl.replace(/^data:image\/jpeg;base64,/, '');
  fs.writeFileSync(outFile, Buffer.from(b64, 'base64'));
}

const summary = { tag: TAG, kitTris: KIT_TRIS, circuits: {} };
const want = (k) => !ONLY_SHOTS.length || ONLY_SHOTS.includes(k);

try {
  for (const cid of CIRCUITS) {
    const t0 = Date.now();
    const tiles = [];
    const cRec = { errors: [], shaderDiag: {}, targets: null };
    console.log(`[census] === ${cid.toUpperCase()} ===`);

    // 1. DRIVEN RACE (DAY, HIGH, 1920x1080)
    const drvUrl = `${baseUrl}/drive.html?go=1&mute=1&capture=1&circuit=${cid}&mode=trial&auto=1&quality=high&cam=chase`;
    const { ctx: dCtx, page: dPage, errs: dErrs } = await newPage();
    await dPage.goto(drvUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await waitDriveReady(dPage);

    if (!Object.keys(KIT_TRIS).length) {
      KIT_TRIS = await dPage.evaluate(async () => {
        const { GRANDSTAND_SPECS } = await import('./js/drive/world/kit/grandstands.js');
        const { buildFloodlightMast, buildFloodlightRoof } = await import('./js/drive/world/kit/floodlights.js');
        const triOf = (fn) => [0, 1, 2].map(l => fn(l).b.toPrimitives().reduce((s, p) => s + (p.tris || 0), 0));
        const out = {};
        for (const [k, sp] of Object.entries(GRANDSTAND_SPECS)) out[k] = triOf(sp.build);
        out.floodlight_mast = triOf(buildFloodlightMast);
        out.floodlight_roof = triOf(buildFloodlightRoof);
        return out;
      });
      summary.kitTris = KIT_TRIS;
    }

    const targets = await pickTargets(dPage);
    cRec.targets = targets;
    const ct = targets.counts;

    // Chase & T-cam on track (let autopilot drive ~1.6s so car moves into grandstand/trackside corridor)
    await dPage.waitForTimeout(1400);
    if (want('chase')) {
      await dPage.evaluate(() => { window.__drive.view.setFreeCam(null); window.__drive.view.setCamera('chase'); });
      tiles.push({
        label: `${cid.toUpperCase()} · Driven Chase (1080p High)`,
        sub: `Stands:${ct.stands} Bld:${ct.bldTris}t Arch:${ct.archTris}t Place:${ct.placeTris}t`,
        img: await shootB64(dPage),
      });
    }
    if (want('tcam')) {
      await dPage.evaluate(() => { window.__drive.view.setFreeCam(null); window.__drive.view.setCamera('tcam'); });
      tiles.push({
        label: `${cid.toUpperCase()} · Driven T-cam (1080p High)`,
        sub: `Grandstand22 ${fmtLod(KIT_TRIS.grandstand_bay_22)} | CrowdA ${fmtLod(KIT_TRIS.crowd_block_a)}`,
        img: await shootB64(dPage),
      });
    }

    // Freeze simulation for clean close-up prop inspection (without showing pause overlay)
    await dPage.evaluate(() => { window.__drive.freeze = true; });

    if (want('stand_front') && targets.standFront) {
      await dPage.evaluate((c) => window.__drive.view.setFreeCam({ frame: 'world', ...c }), targets.standFront);
      tiles.push({
        label: `Grandstand + Crowd Close-Up (${targets.standFront.rows}r ${targets.standFront.roof ? 'roof' : 'open'})`,
        sub: `bay22 ${fmtLod(KIT_TRIS.grandstand_bay_22)} | crowdA ${fmtLod(KIT_TRIS.crowd_block_a)}`,
        img: await shootB64(dPage),
      });
    }
    if (want('stand_rear') && targets.standRear) {
      await dPage.evaluate((c) => window.__drive.view.setFreeCam({ frame: 'world', ...c }), targets.standRear);
      tiles.push({
        label: `Grandstand Rear / End / Structure`,
        sub: `end22 ${fmtLod(KIT_TRIS.grandstand_end_22)} | bay12 ${fmtLod(KIT_TRIS.grandstand_bay_12)}`,
        img: await shootB64(dPage),
      });
    }
    if (want('buildings') && targets.bldCam) {
      await dPage.evaluate((c) => window.__drive.view.setFreeCam({ frame: 'world', ...c }), targets.bldCam);
      tiles.push({
        label: `Trackside Buildings + Facades + PlaceKit`,
        sub: `bld:${ct.bldTris}t arch:${ct.archTris}t place:${ct.placeTris}t (High)`,
        img: await shootB64(dPage),
      });
    }
    if (want('skyline') && targets.skyCam) {
      await dPage.evaluate((c) => window.__drive.view.setFreeCam({ frame: 'world', ...c }), targets.skyCam);
      tiles.push({
        label: `Backdrop Skyline / Horizon`,
        sub: `hills/backdrop:${ct.skyTris}t bld:${ct.bldTris}t place:${ct.placeTris}t`,
        img: await shootB64(dPage),
      });
    }

    cRec.shaderDiag.driveDay = await dPage.evaluate(() => window.__shaderDiag);
    cRec.errors.push(...dErrs.map(e => '[drive-day] ' + e));
    await dCtx.close();

    // 2. DRIVEN RACE NIGHT SHOT FOR FLOODLIGHT MASTS (1920x1080 HIGH, sky=night)
    if (want('floodlights') && targets.floodCam) {
      const nightUrl = `${baseUrl}/drive.html?go=1&mute=1&capture=1&circuit=${cid}&mode=trial&auto=1&quality=high&sky=night&cam=chase`;
      const { ctx: nCtx, page: nPage, errs: nErrs } = await newPage();
      await nPage.goto(nightUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await waitDriveReady(nPage);
      await nPage.evaluate((c) => {
        window.__drive.freeze = true;
        window.__drive.view.setFreeCam({ frame: 'world', ...c });
      }, targets.floodCam);
      tiles.push({
        label: `Floodlight Mast Close-Up (Night, ${ct.floods} masts)`,
        sub: `mast ${fmtLod(KIT_TRIS.floodlight_mast)} | roof ${fmtLod(KIT_TRIS.floodlight_roof)}`,
        img: await shootB64(nPage),
      });
      cRec.shaderDiag.driveNight = await nPage.evaluate(() => window.__shaderDiag);
      cRec.errors.push(...nErrs.map(e => '[drive-night] ' + e));
      await nCtx.close();
    }

    // Optional wet shot (used for Step 2 verification)
    if (INCLUDE_WET && targets.standFront) {
      const wetUrl = `${baseUrl}/drive.html?go=1&mute=1&capture=1&circuit=${cid}&mode=trial&auto=1&quality=high&rain=0.75&cam=chase`;
      const { ctx: wCtx, page: wPage, errs: wErrs } = await newPage();
      await wPage.goto(wetUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await waitDriveReady(wPage);
      await wPage.evaluate((c) => {
        window.__drive.freeze = true;
        window.__drive.view.setFreeCam({ frame: 'world', ...c });
      }, targets.standFront);
      tiles.push({
        label: `Wet Weather Check (${cid.toUpperCase()} Rain 0.75)`,
        sub: `Grandstand + Crowd + Backdrop wet PBR check`,
        img: await shootB64(wPage),
      });
      cRec.errors.push(...wErrs.map(e => '[drive-wet] ' + e));
      await wCtx.close();
    }

    // 3. WATCHED RACE (TV & HELI CAM, 1920x1080 HIGH)
    if (INCLUDE_WATCH && (want('tv') || want('heli'))) {
      const wUrl = `${baseUrl}/dev/fm_race_engineer-session.html?circuit=${cid}&q=high&laps=10&weather=dry&autostart=1`;
      const { ctx: rCtx, page: rPage, errs: rErrs } = await newPage();
      await rPage.goto(wUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await rPage.waitForFunction(() => !!(window.__fm && window.__fm.ready && window.__fm.view && !window.__fm.view.flat), null, { timeout: 120000 });
      await rPage.evaluate(() => {
        if (window.__shaderDiag) window.__shaderDiag.phase = 'ready';
        if (window.__fm.waiting) window.__fm.api.start();
        const hud = document.querySelector('.rc-hud');
        if (hud) hud.style.visibility = 'hidden';
      });
      // Advance ~12s into lap 1 so cars are moving past grandstands/buildings
      for (let i = 0; i < 120; i++) {
        await rPage.evaluate(() => { if (typeof window.advanceTime === 'function') window.advanceTime(100); });
        if (i % 10 === 9) await rPage.waitForTimeout(16);
      }
      if (want('tv')) {
        await rPage.evaluate(() => { window.__fm.view.setCamera('tv'); });
        await rPage.waitForTimeout(350);
        tiles.push({
          label: `${cid.toUpperCase()} · Watched Race TV Cam (1080p High)`,
          sub: `Same procedural kit + track scenery`,
          img: await shootB64(rPage),
        });
      }
      if (want('heli')) {
        await rPage.evaluate(() => { window.__fm.view.setCamera('heli'); });
        await rPage.waitForTimeout(350);
        tiles.push({
          label: `${cid.toUpperCase()} · Watched Race Heli Cam (1080p High)`,
          sub: `Roof/massing/crowd/skyline read from above`,
          img: await shootB64(rPage),
        });
      }
      cRec.shaderDiag.watch = await rPage.evaluate(() => window.__shaderDiag);
      cRec.errors.push(...rErrs.map(e => '[watch] ' + e));
      await rCtx.close();
    }

    const sheetPath = path.join(OUT, `${TAG}_${cid}.jpg`);
    await makeSheet(browser, tiles, `${cid.toUpperCase()} — Track Props ${TAG.toUpperCase()} (1920x1080 High Tier)`, sheetPath);
    const kb = Math.round(fs.statSync(sheetPath).size / 1024);
    cRec.sheet = path.relative(ROOT, sheetPath);
    cRec.sheetKB = kb;
    cRec.ms = Date.now() - t0;
    summary.circuits[cid] = cRec;
    console.log(`[census] saved ${cRec.sheet} (${kb} KB, ${tiles.length} tiles, ${cRec.ms} ms, errs=${cRec.errors.length})`);
  }

  fs.writeFileSync(path.join(OUT, `${TAG}_metrics.json`), JSON.stringify(summary, null, 2));
  console.log('[census] DONE');
} finally {
  await browser.close();
  server.close();
}
