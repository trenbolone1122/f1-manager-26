// Fast batched 1920x1080 high-tier prop verification sheet builder.
// Reuses exact census camera spots plus close-up angle inspections + dry/wet/night checks.
// Usage: node tools/aero_prop_verify.mjs --mode=floodlights|crowd|grandstands|buildings [--tag=floodlights_v1]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT_DIR = path.join(ROOT, 'out', 'aero_modeler', 'track');
fs.mkdirSync(OUT_DIR, { recursive: true });

const argMap = Object.fromEntries(process.argv.slice(2).map((a) => {
  const m = a.match(/^--([^=]+)=(.*)$/);
  return m ? [m[1], m[2]] : [a.replace(/^--/, ''), '1'];
}));
const MODE = argMap.mode || 'floodlights';
const TAG = argMap.tag || MODE;
const W = 1920, H = 1080;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.glb': 'model/gltf-binary',
  '.hdr': 'application/octet-stream',
  '.ktx2': 'image/ktx2',
  '.wasm': 'application/wasm',
  '.bin': 'application/octet-stream',
};

function startServer() {
  const server = http.createServer((req, res) => {
    const p = decodeURIComponent((req.url || '/').split('?')[0]);
    if (p === '/favicon.ico') { res.writeHead(204); return res.end(); }
    const f = path.join(ROOT, p === '/' ? 'index.html' : p);
    if (!f.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
    fs.readFile(f, (err, data) => {
      if (err) { res.writeHead(404); return res.end('not found'); }
      res.writeHead(200, {
        'content-type': MIME[path.extname(f)] || 'application/octet-stream',
        'content-length': data.length,
        'cache-control': 'no-store',
      });
      res.end(data);
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port })));
}

async function loadChromium() {
  try {
    return (await import('playwright-core')).chromium;
  } catch (_) {
    const g = execSync('npm root -g').toString().trim();
    return createRequire(g + '/')('playwright-core').chromium;
  }
}

async function openDrive(browser, port, url) {
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + (e && e.message || e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

  await page.route(/^https?:\/\/(fonts\.googleapis\.com|fonts\.gstatic\.com)\//, (r) =>
    r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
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

  await page.goto(`http://127.0.0.1:${port}${url}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => {
    const d = window.__drive;
    if (d && d.error) throw new Error('drive error: ' + d.error);
    return !!(d && d.running && d.view && d.world);
  }, null, { timeout: 120000 });

  await page.evaluate(async () => {
    for (let i = 0; i < 6; i++) await new Promise((r) => requestAnimationFrame(r));
    if (window.__shaderDiag) window.__shaderDiag.phase = 'ready';
    const d = window.__drive;
    if (d && d.hud && d.hud.root) d.hud.root.style.display = 'none';
    document.querySelectorAll('#drive > :not(canvas)').forEach((el) => { el.style.display = 'none'; });
    d.freeze = true;
  });
  await page.waitForTimeout(150);
  return { ctx, page, errors };
}

async function snapFree(page, cam) {
  await page.evaluate(async (c) => {
    const d = window.__drive;
    d.freeze = true;
    d.view.setFreeCam({ frame: 'world', pos: c.pos, look: c.look, fov: c.fov || 44 });
    // Let zone streamer & LOD0/LOD1/LOD2 settle completely at the new camera position
    for (let i = 0; i < 30; i++) await new Promise((r) => requestAnimationFrame(r));
  }, cam);
  const buf = await page.screenshot({ type: 'jpeg', quality: 92 });
  return 'data:image/jpeg;base64,' + buf.toString('base64');
}

async function getKitTris(page) {
  return page.evaluate(async () => {
    const { GRANDSTAND_SPECS } = await import('./js/drive/world/kit/grandstands.js');
    const { buildFloodlightMast, buildFloodlightRoof } = await import('./js/drive/world/kit/floodlights.js');
    const triOf = (fn) => [0, 1, 2].map((l) => fn(l).b.toPrimitives().reduce((s, p) => s + (p.tris || 0), 0));
    const out = {
      floodlight_mast: triOf(buildFloodlightMast),
      floodlight_roof: triOf(buildFloodlightRoof),
    };
    for (const [k, spec] of Object.entries(GRANDSTAND_SPECS)) {
      out[k] = triOf(spec.build);
    }
    return out;
  });
}

async function makeSheet(browser, tiles, title, outFile, cols = 3) {
  const rows = Math.ceil(tiles.length / cols);
  const tw = 640, th = 360, capH = 44, hdrH = 46, gap = 8;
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
    g.font = 'bold 21px system-ui, -apple-system, sans-serif';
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
      g.font = 'bold 15px system-ui, -apple-system, sans-serif';
      g.fillText(tiles[i].label, x + 10, y + th + 19);
      if (tiles[i].sub) {
        g.fillStyle = '#a8b5cc';
        g.font = '12.5px monospace';
        g.fillText(tiles[i].sub, x + 10, y + th + 37);
      }
    }
    return c.toDataURL('image/jpeg', 0.90);
  }, { tiles, title, cols, tw, th, capH, hdrH, gap, cw, ch });
  await ctx.close();
  const b64 = dataUrl.replace(/^data:image\/jpeg;base64,/, '');
  fs.writeFileSync(outFile, Buffer.from(b64, 'base64'));
  return Math.round(fs.statSync(outFile).size / 1024);
}

async function runFloodlights(browser, port) {
  const tiles = [];
  const allErrs = [];
  const diags = {};
  let tris = null;

  // 1. Shanghai Night: same census mast spot + head front + head rear + base/cabinet + pit roof rack
  {
    const { ctx, page, errors } = await openDrive(browser, port, '/drive.html?go=1&mute=1&capture=1&circuit=shanghai&mode=trial&auto=1&quality=high&cam=chase&sky=night');
    tris = await getKitTris(page);
    const cams = await page.evaluate(() => {
      const tr = window.__drive.view.track;
      const fls = (tr.scenery && tr.scenery.propLayout && tr.scenery.propLayout.structures && tr.scenery.propLayout.structures.floodlights) || [];
      const ground = fls.find((f) => !f.roofMount && f.s > 80) || fls.find((f) => !f.roofMount) || fls[0];
      const roof = fls.find((f) => f.roofMount) || null;
      const m = ground.matrix;
      const ox = m[12], oy = m[13], oz = m[14];
      const xx = m[0], xz = m[2], nzx = m[8], nzz = m[10];
      const pt = (lx, ly, lz) => [ox + xx * lx + nzx * lz, oy + ly, oz + xz * lx + nzz * lz];
      const out = {
        // Exact same census spot from aero_track_census.mjs
        censusSpot: { pos: pt(8.5, 5.2, -17.5), look: pt(0, 10.6, -0.8), fov: 46 },
        headFront:  { pos: pt(4.6, 13.6, -8.5), look: pt(0, 14.9, -2.2), fov: 42 },
        headRear:   { pos: pt(-5.0, 15.8, 4.8), look: pt(0, 14.7, -1.0), fov: 44 },
        baseClose:  { pos: pt(-3.4, 2.3, 4.5), look: pt(0, 1.5, 0.2), fov: 42 },
      };
      if (roof) {
        const rm = roof.matrix;
        const rox = rm[12], roy = rm[13], roz = rm[14];
        const rxx = rm[0], rxz = rm[2], rzx = rm[8], rzz = rm[10];
        const rpt = (lx, ly, lz) => [rox + rxx * lx + rzx * lz, roy + ly, roz + rxz * lx + rzz * lz];
        out.roofRack = { pos: rpt(6.2, 4.5, -10.5), look: rpt(0, 5.4, -1.4), fov: 46 };
      }
      return out;
    });
    const st = await page.evaluate(() => window.__drive.view.stats());
    const fl = st.look && st.look.props && st.look.props.floodlights;
    const subMast = `mast L0:${tris.floodlight_mast[0]} L1:${tris.floodlight_mast[1]} L2:${tris.floodlight_mast[2]} | calls:${st.calls} fl:${fl ? fl.masts + 'm/' + fl.roofs + 'r' : '?'}`;
    tiles.push({ img: await snapFree(page, cams.censusSpot), label: 'SHANGHAI Night · Same Census Mast Spot', sub: subMast });
    tiles.push({ img: await snapFree(page, cams.headFront), label: 'SHANGHAI Night · 6-Pod Luminaire Head Front', sub: 'Die-cast pods, visors, U-yokes, trunnions, davit truss' });
    tiles.push({ img: await snapFree(page, cams.headRear), label: 'SHANGHAI Night · Rear Heatsinks, Basket & Beacon', sub: 'Cooling fins, driver pods, caged ladder, catwalk, beacon' });
    tiles.push({ img: await snapFree(page, cams.baseClose), label: 'SHANGHAI Night · Base Plinth, Gussets & Switchgear', sub: '8 gussets, 8 anchor bolts, NEMA cabinet, caged rungs' });
    if (cams.roofRack) {
      tiles.push({ img: await snapFree(page, cams.roofRack), label: 'SHANGHAI Night · Pit-Roof Floodlight Rack', sub: `roof L0:${tris.floodlight_roof[0]} L1:${tris.floodlight_roof[1]} L2:${tris.floodlight_roof[2]} | Twin I-beams, X-brace, 6 pods` });
    }
    diags.shanghaiNight = await page.evaluate(() => window.__shaderDiag);
    allErrs.push(...errors.map((e) => '[night] ' + e));
    await ctx.close();
  }

  // 2. Shanghai Day + Dry (exact material clarity) AND Dusk + Wet (rain=0.65 PBR wetness check)
  {
    const { ctx, page, errors } = await openDrive(browser, port, '/drive.html?go=1&mute=1&capture=1&circuit=shanghai&mode=trial&auto=1&quality=high&cam=chase');
    const cams = await page.evaluate(() => {
      const tr = window.__drive.view.track;
      const fls = (tr.scenery && tr.scenery.propLayout && tr.scenery.propLayout.structures && tr.scenery.propLayout.structures.floodlights) || [];
      const ground = fls.find((f) => !f.roofMount && f.s > 80) || fls[0];
      const m = ground.matrix;
      const ox = m[12], oy = m[13], oz = m[14];
      const xx = m[0], xz = m[2], nzx = m[8], nzz = m[10];
      const pt = (lx, ly, lz) => [ox + xx * lx + nzx * lz, oy + ly, oz + xz * lx + nzz * lz];
      return {
        dayFull: { pos: pt(8.5, 5.2, -17.5), look: pt(0, 10.6, -0.8), fov: 46 },
        dayHead: { pos: pt(5.0, 13.6, -8.8), look: pt(0, 14.9, -2.0), fov: 42 },
      };
    });
    tiles.push({ img: await snapFree(page, cams.dayFull), label: 'SHANGHAI Dry Day · Same Census Mast Spot', sub: 'Galvanized PBR spangle, truss boom, ladder cage, plinth' });
    tiles.push({ img: await snapFree(page, cams.dayHead), label: 'SHANGHAI Dry Day · Luminaire Head Detail', sub: 'Anodized housings, visors, yokes, rear catwalk' });
    diags.shanghaiDay = await page.evaluate(() => window.__shaderDiag);
    allErrs.push(...errors.map((e) => '[day] ' + e));
    await ctx.close();
  }

  // 3. Dusk + Wet shot if we want 6 or 9 tiles (let's include 6 clean tiles -> replace or add a 3rd row if >6; 6 tiles = 3x2!)
  {
    const { ctx, page, errors } = await openDrive(browser, port, '/drive.html?go=1&mute=1&capture=1&circuit=shanghai&mode=trial&auto=1&quality=high&cam=chase&sky=dusk&rain=0.65');
    const cams = await page.evaluate(() => {
      const tr = window.__drive.view.track;
      const fls = (tr.scenery && tr.scenery.propLayout && tr.scenery.propLayout.structures && tr.scenery.propLayout.structures.floodlights) || [];
      const ground = fls.find((f) => !f.roofMount && f.s > 80) || fls[0];
      const m = ground.matrix;
      const ox = m[12], oy = m[13], oz = m[14];
      const xx = m[0], xz = m[2], nzx = m[8], nzz = m[10];
      const pt = (lx, ly, lz) => [ox + xx * lx + nzx * lz, oy + ly, oz + xz * lx + nzz * lz];
      return {
        duskWet: { pos: pt(5.2, 13.4, -9.0), look: pt(0, 14.8, -2.0), fov: 44 },
        duskBase: { pos: pt(-3.8, 2.4, 4.8), look: pt(0, 2.0, 0.0), fov: 44 },
      };
    });
    tiles.push({ img: await snapFree(page, cams.duskWet), label: 'SHANGHAI Dusk+Wet · Head & Optics (rain=0.65)', sub: 'Warm sky + wet metal response + LED optics' });
    tiles.push({ img: await snapFree(page, cams.duskBase), label: 'SHANGHAI Dusk+Wet · Base Plinth & Ladder (rain=0.65)', sub: 'Concrete pedestal, anchor bolts, NEMA cabinet, cage' });
    diags.shanghaiDuskWet = await page.evaluate(() => window.__shaderDiag);
    allErrs.push(...errors.map((e) => '[dusk-wet] ' + e));
    await ctx.close();
  }

  const outPath = path.join(OUT_DIR, `verify_${TAG}.jpg`);
  const kb = await makeSheet(browser, tiles, `FLOODLIGHTS REBUILD VERIFY — 1920x1080 High Tier`, outPath, 3);
  console.log(`[verify] saved ${path.relative(ROOT, outPath)} (${kb} KB, ${tiles.length} tiles, errs=${allErrs.length})`);
  console.log('[verify] kitTris:', JSON.stringify({ floodlight_mast: tris.floodlight_mast, floodlight_roof: tris.floodlight_roof }));
  console.log('[verify] shaderDiag:', JSON.stringify(diags));
  if (allErrs.length) console.log('[verify] errors:', allErrs.slice(0, 10));
}

async function runFloodBaseAndCrowd(browser, port) {
  const allErrs = [];
  const diags = {};
  let tris = null;

  // 1. SHANGHAI DRY DAY: unobstructed open-ground floodlight base + crowd close-ups (same census spot + 4m macro + oblique + LOD1)
  const floodBaseTiles = [];
  const crowdTiles = [];
  {
    const { ctx, page, errors } = await openDrive(browser, port, '/drive.html?go=1&mute=1&capture=1&circuit=shanghai&mode=trial&auto=1&quality=high&cam=chase');
    tris = await getKitTris(page);
    const cams = await page.evaluate(() => {
      const tr = window.__drive.view.track;
      const pl = tr.scenery && tr.scenery.propLayout;
      const stands = (pl && pl.structures && pl.structures.stands) || [];
      const fls = (pl && pl.structures && pl.structures.floodlights) || [];
      // Pick a ground floodlight mast that is well clear (> 24 m) of every grandstand so base plinth/cabinet/ladder are 100% unobstructed
      const clearMast = fls.find((f) => {
        if (f.roofMount) return false;
        const fx = f.matrix[12], fz = f.matrix[14];
        return stands.every((s) => Math.hypot(fx - s.x, fz - s.z) > Math.max(24, (s.len || 24) * 0.65 + 14));
      }) || fls.find((f) => !f.roofMount) || fls[0];
      const fm = clearMast.matrix;
      const fox = fm[12], foy = fm[13], foz = fm[14];
      const fxx = fm[0], fxz = fm[2], fzx = fm[8], fzz = fm[10];
      const fpt = (lx, ly, lz) => [fox + fxx * lx + fzx * lz, foy + ly, foz + fxz * lx + fzz * lz];

      // Main 22-row roofed grandstand (same selection as aero_track_census.mjs)
      const s22 = stands.find((s) => s.rows >= 20 && s.roof) || stands.find((s) => s.roof) || stands[0];
      const spt = (lx, ly, lz) => [s22.x + s22.tx * lx + s22.bx * lz, s22.y + ly, s22.z + s22.tz * lx + s22.bz * lz];
      return {
        flDayFull:  { pos: fpt(9.5, 5.2, -16.5), look: fpt(0, 8.2, -0.4), fov: 48 },
        flDayBase:  { pos: fpt(-2.8, 2.0, 4.2), look: fpt(0, 1.45, 0.22), fov: 40 },
        flDayFront: { pos: fpt(2.6, 1.8, -3.6), look: fpt(0, 1.25, 0.0), fov: 40 },
        // Exact census spot for grandstand + crowd front
        standCensus: { pos: spt(9, 3.6, -19), look: spt(-2, 5.8, 5), fov: 44 },
        // Tight 4.5 m macro portrait right across front rows 0..4 (shows sculpted heads, caps, hair, arms, legs, phones, flags)
        crowdMacro:  { pos: spt(2.8, 4.3, -2.8), look: spt(-2.2, 3.4, 3.6), fov: 42 },
        // Steep oblique side/3/4 shot along the seating rows proving solid 3D anatomy from every angle
        crowdSide:   { pos: spt(-7.8, 6.2, -0.6), look: spt(1.2, 4.5, 5.2), fov: 42 },
        // Mid-distance (~62 m) checking seamless LOD0 -> LOD1 crowd readability
        crowdMid:    { pos: spt(48, 8.5, -36), look: spt(0, 5.5, 6), fov: 40 },
      };
    });
    const st = await page.evaluate(() => window.__drive.view.stats());
    const subCrowd = `crowdA L0:${tris.crowd_block_a[0]} L1:${tris.crowd_block_a[1]} L2:${tris.crowd_block_a[2]} | crowdB L0:${tris.crowd_block_b[0]} L1:${tris.crowd_block_b[1]} L2:${tris.crowd_block_b[2]}`;
    floodBaseTiles.push({ img: await snapFree(page, cams.flDayFull), label: 'SHANGHAI Day · Open-Ground Mast Full Profile', sub: `mast L0:${tris.floodlight_mast[0]} L1:${tris.floodlight_mast[1]} L2:${tris.floodlight_mast[2]} | calls:${st.calls}` });
    floodBaseTiles.push({ img: await snapFree(page, cams.flDayBase), label: 'SHANGHAI Day · Rear Base, Switchgear & Ladder', sub: 'NEMA cabinet, HV plaque, conduits, 8 gussets, caged ladder' });
    floodBaseTiles.push({ img: await snapFree(page, cams.flDayFront), label: 'SHANGHAI Day · Front Concrete Plinth & Bolts', sub: 'Chamfered grout cap, anchor baseplate, 8 gussets + hex bolts' });

    crowdTiles.push({ img: await snapFree(page, cams.standCensus), label: 'SHANGHAI Day · Same Census Grandstand+Crowd Spot', sub: `${subCrowd} | calls:${st.calls}` });
    crowdTiles.push({ img: await snapFree(page, cams.crowdMacro), label: 'SHANGHAI Day · 4.5 m Crowd Portrait Close-Up', sub: 'Sculpted ovoid heads, caps/hair/beanies, arms, seated legs, props' });
    crowdTiles.push({ img: await snapFree(page, cams.crowdSide), label: 'SHANGHAI Day · Oblique Side Angle (Zero Flat Cards)', sub: '3D elliptical torsos, independent gaze yaw, scarves & hands' });
    crowdTiles.push({ img: await snapFree(page, cams.crowdMid), label: 'SHANGHAI Day · 62 m Mid-Distance LOD1 Transition', sub: 'Closed 3D 4-sided LOD1 torsos + heads (no V-cards)' });
    diags.shanghaiDay = await page.evaluate(() => window.__shaderDiag);
    allErrs.push(...errors.map((e) => '[shanghai-day] ' + e));
    await ctx.close();
  }

  // 2. SHANGHAI NIGHT + RAIN (verifies floodlight base at night + wet crowd/night lighting)
  {
    const { ctx, page, errors } = await openDrive(browser, port, '/drive.html?go=1&mute=1&capture=1&circuit=shanghai&mode=trial&auto=1&quality=high&cam=chase&sky=dusk&rain=0.65');
    const cams = await page.evaluate(() => {
      const tr = window.__drive.view.track;
      const pl = tr.scenery && tr.scenery.propLayout;
      const stands = (pl && pl.structures && pl.structures.stands) || [];
      const fls = (pl && pl.structures && pl.structures.floodlights) || [];
      const clearMast = fls.find((f) => {
        if (f.roofMount) return false;
        const fx = f.matrix[12], fz = f.matrix[14];
        return stands.every((s) => Math.hypot(fx - s.x, fz - s.z) > Math.max(24, (s.len || 24) * 0.65 + 14));
      }) || fls.find((f) => !f.roofMount) || fls[0];
      const fm = clearMast.matrix;
      const fox = fm[12], foy = fm[13], foz = fm[14];
      const fxx = fm[0], fxz = fm[2], fzx = fm[8], fzz = fm[10];
      const fpt = (lx, ly, lz) => [fox + fxx * lx + fzx * lz, foy + ly, foz + fxz * lx + fzz * lz];
      const s22 = stands.find((s) => s.rows >= 20 && s.roof) || stands.find((s) => s.roof) || stands[0];
      const spt = (lx, ly, lz) => [s22.x + s22.tx * lx + s22.bx * lz, s22.y + ly, s22.z + s22.tz * lx + s22.bz * lz];
      return {
        flDuskBase: { pos: fpt(-3.0, 2.2, 4.6), look: fpt(0, 1.8, 0.2), fov: 42 },
        crowdDuskWet: { pos: spt(3.5, 4.5, -3.5), look: spt(-2.0, 3.6, 3.8), fov: 42 },
      };
    });
    floodBaseTiles.push({ img: await snapFree(page, cams.flDuskBase), label: 'SHANGHAI Dusk+Wet · Base Plinth, Cabinet & Cage', sub: 'rain=0.65 wet concrete & galvanized metal check' });
    crowdTiles.push({ img: await snapFree(page, cams.crowdDuskWet), label: 'SHANGHAI Dusk+Wet · Crowd Close-Up (rain=0.65)', sub: 'Under-canopy night LEDs + matte cloth & skin response' });
    diags.shanghaiDuskWet = await page.evaluate(() => window.__shaderDiag);
    allErrs.push(...errors.map((e) => '[shanghai-dusk-wet] ' + e));
    await ctx.close();
  }

  // 3. MONACO DRY DAY (cross-circuit crowd tint & close-up verification)
  {
    const { ctx, page, errors } = await openDrive(browser, port, '/drive.html?go=1&mute=1&capture=1&circuit=monaco&mode=trial&auto=1&quality=high&cam=chase');
    const cams = await page.evaluate(() => {
      const tr = window.__drive.view.track;
      const pl = tr.scenery && tr.scenery.propLayout;
      const stands = (pl && pl.structures && pl.structures.stands) || [];
      const s = stands.find((st) => st.rows >= 12) || stands[0];
      const spt = (lx, ly, lz) => [s.x + s.tx * lx + s.bx * lz, s.y + ly, s.z + s.tz * lx + s.bz * lz];
      return {
        monacoCrowd: { pos: spt(3.2, 4.0, -3.6), look: spt(-2.0, 3.4, 3.5), fov: 42 },
      };
    });
    crowdTiles.push({ img: await snapFree(page, cams.monacoCrowd), label: 'MONACO Day · Harbour Grandstand Crowd Close-Up', sub: 'Circuit-tinted caps/jerseys + natural motorsport attire' });
    diags.monacoDay = await page.evaluate(() => window.__shaderDiag);
    allErrs.push(...errors.map((e) => '[monaco-day] ' + e));
    await ctx.close();
  }

  const flOut = path.join(OUT_DIR, `verify_floodlights_base_${TAG}.jpg`);
  const flKb = await makeSheet(browser, floodBaseTiles, 'FLOODLIGHTS BASE & OPEN MAST VERIFY — 1920x1080 High Tier', flOut, 2);
  const crOut = path.join(OUT_DIR, `verify_crowd_${TAG}.jpg`);
  const crKb = await makeSheet(browser, crowdTiles, 'SCULPTED 3D CROWD REBUILD VERIFY — 1920x1080 High Tier', crOut, 3);
  console.log(`[verify] saved ${path.relative(ROOT, flOut)} (${flKb} KB, ${floodBaseTiles.length} tiles)`);
  console.log(`[verify] saved ${path.relative(ROOT, crOut)} (${crKb} KB, ${crowdTiles.length} tiles, errs=${allErrs.length})`);
  console.log('[verify] kitTris:', JSON.stringify({
    floodlight_mast: tris.floodlight_mast,
    floodlight_roof: tris.floodlight_roof,
    crowd_block_a: tris.crowd_block_a,
    crowd_block_b: tris.crowd_block_b,
  }));
  console.log('[verify] shaderDiag:', JSON.stringify(diags));
  if (allErrs.length) console.log('[verify] errors:', allErrs.slice(0, 10));
}

async function runCrowdPolish(browser, port) {
  const allErrs = [];
  const diags = {};
  let tris = null;
  const tiles = [];

  // 1. SHANGHAI DRY DAY: same census spot, 4.5 m macro portrait (8-sided heads/caps/pennants), 62 m LOD1/LOD2 distance
  {
    const { ctx, page, errors } = await openDrive(browser, port, '/drive.html?go=1&mute=1&capture=1&circuit=shanghai&mode=trial&auto=1&quality=high&cam=chase');
    tris = await getKitTris(page);
    const cams = await page.evaluate(() => {
      const tr = window.__drive.view.track;
      const pl = tr.scenery && tr.scenery.propLayout;
      const stands = (pl && pl.structures && pl.structures.stands) || [];
      const s22 = stands.find((s) => s.rows >= 20 && s.roof) || stands.find((s) => s.roof) || stands[0];
      const spt = (lx, ly, lz) => [s22.x + s22.tx * lx + s22.bx * lz, s22.y + ly, s22.z + s22.tz * lx + s22.bz * lz];
      return {
        standCensus: { pos: spt(9, 3.6, -19), look: spt(-2, 5.8, 5), fov: 44 },
        crowdMacro:  { pos: spt(2.8, 4.3, -2.8), look: spt(-2.2, 3.4, 3.6), fov: 42 },
        crowdMid:    { pos: spt(48, 8.5, -36), look: spt(0, 5.5, 6), fov: 40 },
      };
    });
    const st = await page.evaluate(() => window.__drive.view.stats());
    const subCrowd = `crowdA L0:${tris.crowd_block_a[0]} L1:${tris.crowd_block_a[1]} L2:${tris.crowd_block_a[2]} | crowdB L0:${tris.crowd_block_b[0]} L1:${tris.crowd_block_b[1]} L2:${tris.crowd_block_b[2]}`;
    tiles.push({ img: await snapFree(page, cams.standCensus), label: 'SHANGHAI Day · Same Census Spot (~25% Team / 75% Neutral)', sub: `${subCrowd} | calls:${st.calls}` });
    tiles.push({ img: await snapFree(page, cams.crowdMacro), label: 'SHANGHAI Day · 4.5 m Macro (8-Sided Heads, Snug Caps, Pennants)', sub: 'Widened denim/white/grey/khaki/black neutrals + 2-seg flags' });
    tiles.push({ img: await snapFree(page, cams.crowdMid), label: 'SHANGHAI Day · 62 m Distance Check (No Red Carpet)', sub: 'Balanced LOD1/LOD2 palette & seated-bowl AO' });
    diags.shanghaiDay = await page.evaluate(() => window.__shaderDiag);
    allErrs.push(...errors.map((e) => '[shanghai-day] ' + e));
    await ctx.close();
  }

  // 2. SHANGHAI NIGHT: same census spot checking scene-lit crowd response
  {
    const { ctx, page, errors } = await openDrive(browser, port, '/drive.html?go=1&mute=1&capture=1&circuit=shanghai&mode=trial&auto=1&quality=high&cam=chase&sky=night');
    const cams = await page.evaluate(() => {
      const tr = window.__drive.view.track;
      const pl = tr.scenery && tr.scenery.propLayout;
      const stands = (pl && pl.structures && pl.structures.stands) || [];
      const s22 = stands.find((s) => s.rows >= 20 && s.roof) || stands.find((s) => s.roof) || stands[0];
      const spt = (lx, ly, lz) => [s22.x + s22.tx * lx + s22.bx * lz, s22.y + ly, s22.z + s22.tz * lx + s22.bz * lz];
      return {
        standNight: { pos: spt(9, 3.6, -19), look: spt(-2, 5.8, 5), fov: 44 },
      };
    });
    tiles.push({ img: await snapFree(page, cams.standNight), label: 'SHANGHAI Night · Same Census Spot (Zero Self-Lit Glow)', sub: 'Pure scene-lit SKIN_CLOTH (emissive=0) + deepened bowl AO' });
    diags.shanghaiNight = await page.evaluate(() => window.__shaderDiag);
    allErrs.push(...errors.map((e) => '[shanghai-night] ' + e));
    await ctx.close();
  }

  // 3. SAKHIR NATIVE NIGHT: direct audit check on Bahrain grandstands
  {
    const { ctx, page, errors } = await openDrive(browser, port, '/drive.html?go=1&mute=1&capture=1&circuit=sakhir&mode=trial&auto=1&quality=high&cam=chase');
    const cams = await page.evaluate(() => {
      const tr = window.__drive.view.track;
      const pl = tr.scenery && tr.scenery.propLayout;
      const stands = (pl && pl.structures && pl.structures.stands) || [];
      const s = stands.find((st) => st.rows >= 20 && st.roof) || stands[0];
      const spt = (lx, ly, lz) => [s.x + s.tx * lx + s.bx * lz, s.y + ly, s.z + s.tz * lx + s.bz * lz];
      return {
        sakhirNight: { pos: spt(10, 4.0, -21), look: spt(-1, 5.4, 5), fov: 44 },
      };
    });
    tiles.push({ img: await snapFree(page, cams.sakhirNight), label: 'SAKHIR Native Night · Main Grandstand & Crowd', sub: 'Audit check: grounded neutrals & scene-lit crowd under floodlights' });
    diags.sakhirNight = await page.evaluate(() => window.__shaderDiag);
    allErrs.push(...errors.map((e) => '[sakhir-night] ' + e));
    await ctx.close();
  }

  // 4. MONACO DRY DAY: cross-circuit verification
  {
    const { ctx, page, errors } = await openDrive(browser, port, '/drive.html?go=1&mute=1&capture=1&circuit=monaco&mode=trial&auto=1&quality=high&cam=chase');
    const cams = await page.evaluate(() => {
      const tr = window.__drive.view.track;
      const pl = tr.scenery && tr.scenery.propLayout;
      const stands = (pl && pl.structures && pl.structures.stands) || [];
      const s = stands.find((st) => st.rows >= 12) || stands[0];
      const spt = (lx, ly, lz) => [s.x + s.tx * lx + s.bx * lz, s.y + ly, s.z + s.tz * lx + s.bz * lz];
      return {
        monacoCrowd: { pos: spt(3.2, 4.0, -3.6), look: spt(-2.0, 3.4, 3.5), fov: 42 },
      };
    });
    tiles.push({ img: await snapFree(page, cams.monacoCrowd), label: 'MONACO Day · Harbour Crowd Close-Up', sub: 'Balanced 25% team / 75% neutral palette + snug 8-sided headwear' });
    diags.monacoDay = await page.evaluate(() => window.__shaderDiag);
    allErrs.push(...errors.map((e) => '[monaco-day] ' + e));
    await ctx.close();
  }

  const outPath = path.join(OUT_DIR, `verify_crowd_${TAG}.jpg`);
  const kb = await makeSheet(browser, tiles, 'CROWD PALETTE, NIGHT LIGHTING & MACRO POLISH — 1920x1080 High Tier', outPath, 3);
  console.log(`[verify] saved ${path.relative(ROOT, outPath)} (${kb} KB, ${tiles.length} tiles, errs=${allErrs.length})`);
  console.log('[verify] kitTris:', JSON.stringify({
    crowd_block_a: tris.crowd_block_a,
    crowd_block_b: tris.crowd_block_b,
  }));
  console.log('[verify] shaderDiag:', JSON.stringify(diags));
  if (allErrs.length) console.log('[verify] errors:', allErrs.slice(0, 10));
}

async function runCrowdCheck(browser, port) {
  const allErrs = [];
  const tiles = [];
  const report = {};

  async function inspectCircuit(circuitId, pickMode, titlePrefix) {
    const { ctx, page, errors } = await openDrive(browser, port, `/drive.html?go=1&mute=1&capture=1&circuit=${circuitId}&mode=trial&auto=1&quality=high&cam=chase`);
    const info = await page.evaluate((pm) => {
      const d = window.__drive;
      const tr = d.view.track;
      const pl = tr.scenery && tr.scenery.propLayout;
      const stands = (pl && pl.structures && pl.structures.stands) || [];
      const insts = (pl && pl.instances) || [];
      const list = stands.map((st, idx) => ({
        idx,
        s: Math.round((st.s || 0) * 10) / 10,
        place: !!st.place,
        rows: st.rows,
        len: Math.round(st.len || 0),
        roof: !!st.roof,
        x: Math.round(st.x),
        z: Math.round(st.z),
      }));
      const picked = [];
      if (pm === 'monaco_all') {
        const s0 = stands.find((st) => st.rows >= 12) || stands[0];
        const sHarbour = stands.find((st, i) => i >= 2 && st.rows >= 12) || stands[stands.length - 1];
        if (s0) picked.push({ tag: 'v1_exact_spot', st: s0, idx: stands.indexOf(s0) });
        if (sHarbour && sHarbour !== s0) picked.push({ tag: 'harbour_stand', st: sHarbour, idx: stands.indexOf(sHarbour) });
      } else {
        const s0 = stands.find((st) => st.rows >= 12) || stands[0];
        if (s0) picked.push({ tag: 'main_stand', st: s0, idx: stands.indexOf(s0) });
      }
      const cams = picked.map((p) => {
        const s = p.st;
        const spt = (lx, ly, lz) => [s.x + s.tx * lx + s.bx * lz, s.y + ly, s.z + s.tz * lx + s.bz * lz];
        // Count crowd_block instances near this stand
        let nearCrowd = 0;
        const sValues = new Set();
        for (const inst of insts) {
          if (inst.piece !== 'crowd_block_a' && inst.piece !== 'crowd_block_b') continue;
          const dist = Math.hypot(inst.matrix[12] - s.x, inst.matrix[14] - s.z);
          if (dist < Math.max(25, (s.len || 30) * 0.6 + 12)) {
            nearCrowd++;
            sValues.add(Math.round(inst.s || 0));
          }
        }
        return {
          tag: p.tag,
          idx: p.idx,
          s: Math.round((s.s || 0) * 10) / 10,
          place: !!s.place,
          rows: s.rows,
          roof: !!s.roof,
          nearCrowd,
          crowdSValues: [...sValues],
          cam: { pos: spt(3.2, 4.0, -3.6), look: spt(-2.0, 3.4, 3.5), fov: 42 },
          cam14: { pos: spt(6.0, 3.8, -12.0), look: spt(-1.0, 4.4, 4.5), fov: 44 },
        };
      });
      return { standCount: stands.length, stands: list.slice(0, 14), cams };
    }, pickMode);

    const shotStats = [];
    for (const c of info.cams) {
      const img = await snapFree(page, c.cam);
      const stAfter = await page.evaluate(() => {
        const st = window.__drive.view.stats();
        // Inspect active crowd InstancedMeshes in scene!
        const crowdMeshes = [];
        window.__drive.view.scene.traverse((o) => {
          if (o && o.userData && o.userData.kitCrowd) {
            crowdMeshes.push({ name: o.name, lod: o.userData.kitLod, count: o.count, vis: o.visible });
          }
        });
        return { quality: st.quality, kit: st.look && st.look.kit, crowdMeshes };
      });
      shotStats.push({ tag: c.tag, idx: c.idx, s: c.s, place: c.place, rows: c.rows, nearCrowd: c.nearCrowd, crowdSValues: c.crowdSValues, ...stAfter });
      tiles.push({
        img,
        label: `${titlePrefix} · ${c.tag} (#${c.idx}, s=${c.s}, place=${c.place}, rows=${c.rows})`,
        sub: `crowdInst=${c.nearCrowd} | L0=${(stAfter.crowdMeshes.filter(m=>m.lod===0).reduce((a,m)=>a+m.count,0))} L1=${(stAfter.crowdMeshes.filter(m=>m.lod===1).reduce((a,m)=>a+m.count,0))} L2=${(stAfter.crowdMeshes.filter(m=>m.lod===2).reduce((a,m)=>a+m.count,0))} | q=${stAfter.quality}`,
      });
      if (pickMode !== 'monaco_all') {
        const img14 = await snapFree(page, c.cam14);
        tiles.push({
          img: img14,
          label: `${titlePrefix} · 14 m Close-Up (#${c.idx}, s=${c.s}, rows=${c.rows})`,
          sub: `crowdInst=${c.nearCrowd} | q=${stAfter.quality}`,
        });
      }
    }
    report[circuitId] = { standCount: info.standCount, stands: info.stands, shots: shotStats };
    allErrs.push(...errors.map((e) => `[${circuitId}] ` + e));
    await ctx.close();
  }

  await inspectCircuit('monaco', 'monaco_all', 'MONACO');
  await inspectCircuit('silverstone', 'single', 'SILVERSTONE');
  await inspectCircuit('spa', 'single', 'SPA');

  const outPath = path.join(OUT_DIR, `verify_crowd_check_${TAG}.jpg`);
  const kb = await makeSheet(browser, tiles, 'CROWD CLOSE-RANGE AUDIT (< 20 m) — MONACO + SILVERSTONE + SPA', outPath, 3);
  console.log(`[verify] saved ${path.relative(ROOT, outPath)} (${kb} KB, ${tiles.length} tiles, errs=${allErrs.length})`);
  console.log('[verify] diag:', JSON.stringify(report, null, 2));
  if (allErrs.length) console.log('[verify] errors:', allErrs.slice(0, 10));
}

async function runGrandstands(browser, port) {
  const allErrs = [];
  const diags = {};
  let tris = null;
  const tiles = [];

  // 1. SHANGHAI DRY DAY: Census front, seats/vomitory/wheelchair close-up, end-wing, rear elevation, elevated roof
  {
    const { ctx, page, errors } = await openDrive(browser, port, '/drive.html?go=1&mute=1&capture=1&circuit=shanghai&mode=trial&auto=1&quality=high&cam=chase');
    tris = await getKitTris(page);
    const info = await page.evaluate(() => {
      const tr = window.__drive.view.track;
      const pl = tr.scenery && tr.scenery.propLayout;
      const stands = (pl && pl.structures && pl.structures.stands) || [];
      const s22 = stands.find((s) => s.rows >= 20 && s.roof) || stands.find((s) => s.roof) || stands[0];
      const rows = s22.rows || 22;
      const depth = 1.30 + rows * 0.80 + 1.0;
      const top = 1.70 + rows * 0.46;
      const halfW = (s22.width || 60) * 0.5;
      const spt = (lx, ly, lz) => [s22.x + s22.tx * lx + s22.bx * lz, s22.y + ly, s22.z + s22.tz * lx + s22.bz * lz];
      return {
        rows, depth, top, halfW,
        cams: {
          frontCensus: { pos: spt(9, 3.6, -19), look: spt(-2, 5.8, 5), fov: 44 },
          bowlVomitory:{ pos: spt(4.0, 5.4, -3.4), look: spt(-0.2, 4.6, 8.2), fov: 44 },
          endWing:     { pos: spt(halfW + 11.5, 5.2, -7.5), look: spt(halfW - 1.5, 5.2, 8.5), fov: 44 },
          rearElev:    { pos: spt(-12, 7.2, depth + 19.5), look: spt(0, 6.2, depth), fov: 46 },
          roofOblique: { pos: spt(18, top + 9.2, -14), look: spt(-2, top + 3.0, 9), fov: 44 },
        },
      };
    });
    const st = await page.evaluate(() => window.__drive.view.stats());
    const b22 = tris.grandstand_bay_22;
    const e22 = tris.grandstand_end_22;
    tiles.push({
      img: await snapFree(page, info.cams.frontCensus),
      label: 'SHANGHAI Day · Same Census Spot (22-Row Roofed)',
      sub: `bay22 L0:${b22[0]} L1:${b22[1]} L2:${b22[2]} | end22 L0:${e22[0]} L2:${e22[2]} | calls:${st.calls}`,
    });
    tiles.push({
      img: await snapFree(page, info.cams.bowlVomitory),
      label: 'SHANGHAI Day · Bucket Seats, Vomitory & Wheelchair Deck',
      sub: 'Individual contoured slate HDPE seats, carrier beams, sloped vomitory cheeks, glass front rail',
    });
    tiles.push({
      img: await snapFree(page, info.cams.endWing),
      label: 'SHANGHAI Day · Structural End-Cap Wing & Exoskeleton',
      sub: 'Raked steel frames, X-bracing, 3D louvers, raked glass rail, maintenance door, bargeboard',
    });
    tiles.push({
      img: await snapFree(page, info.cams.rearElev),
      label: 'SHANGHAI Day · Rear Stair Core, Louvers & Banner Clearance',
      sub: 'Switchback external stairs, rear ventilation gallery, service doors & canopies, recessed downspout',
    });
    tiles.push({
      img: await snapFree(page, info.cams.roofOblique),
      label: 'SHANGHAI Day · Standing-Seam Roof, Warren Truss & Gutter',
      sub: '3D roof seams, cross-bay wind bracing, rear box gutter & scupper, PA pods',
    });
    diags.shanghaiDay = await page.evaluate(() => window.__shaderDiag);
    allErrs.push(...errors.map((e) => '[shanghai-day] ' + e));
    await ctx.close();
  }

  // 2. SHANGHAI DUSK + WET: same census spot with rain=0.65
  {
    const { ctx, page, errors } = await openDrive(browser, port, '/drive.html?go=1&mute=1&capture=1&circuit=shanghai&mode=trial&auto=1&quality=high&cam=chase&sky=dusk&rain=0.65');
    const cam = await page.evaluate(() => {
      const tr = window.__drive.view.track;
      const stands = (tr.scenery && tr.scenery.propLayout && tr.scenery.propLayout.structures && tr.scenery.propLayout.structures.stands) || [];
      const s22 = stands.find((s) => s.rows >= 20 && s.roof) || stands.find((s) => s.roof) || stands[0];
      const spt = (lx, ly, lz) => [s22.x + s22.tx * lx + s22.bx * lz, s22.y + ly, s22.z + s22.tz * lx + s22.bz * lz];
      return { pos: spt(9, 3.6, -19), look: spt(-2, 5.8, 5), fov: 44 };
    });
    tiles.push({
      img: await snapFree(page, cam),
      label: 'SHANGHAI Dusk + Wet (rain=0.65) · Main Grandstand',
      sub: 'Wet surface PBR, soffit LED wash, vomitory throat glow, muted seats',
    });
    diags.shanghaiDuskWet = await page.evaluate(() => window.__shaderDiag);
    allErrs.push(...errors.map((e) => '[shanghai-dusk-wet] ' + e));
    await ctx.close();
  }

  // 3. SAKHIR NATIVE NIGHT: main roofed stand
  {
    const { ctx, page, errors } = await openDrive(browser, port, '/drive.html?go=1&mute=1&capture=1&circuit=sakhir&mode=trial&auto=1&quality=high&cam=chase');
    const cam = await page.evaluate(() => {
      const tr = window.__drive.view.track;
      const stands = (tr.scenery && tr.scenery.propLayout && tr.scenery.propLayout.structures && tr.scenery.propLayout.structures.stands) || [];
      const s = stands.find((st) => st.rows >= 20 && st.roof) || stands[0];
      const spt = (lx, ly, lz) => [s.x + s.tx * lx + s.bx * lz, s.y + ly, s.z + s.tz * lx + s.bz * lz];
      return { pos: spt(10, 4.0, -21), look: spt(-1, 5.4, 5), fov: 44 };
    });
    tiles.push({
      img: await snapFree(page, cam),
      label: 'SAKHIR Native Night · Main Grandstand & Bucket Seats',
      sub: 'Night floodlit architectural bowl, recessed vomitory lighting, slim roof fascia accent',
    });
    diags.sakhirNight = await page.evaluate(() => window.__shaderDiag);
    allErrs.push(...errors.map((e) => '[sakhir-night] ' + e));
    await ctx.close();
  }

  // 4. MONACO DAY: open 12-row stand close-up
  {
    const { ctx, page, errors } = await openDrive(browser, port, '/drive.html?go=1&mute=1&capture=1&circuit=monaco&mode=trial&auto=1&quality=high&cam=chase');
    const cam = await page.evaluate(() => {
      const tr = window.__drive.view.track;
      const stands = (tr.scenery && tr.scenery.propLayout && tr.scenery.propLayout.structures && tr.scenery.propLayout.structures.stands) || [];
      const s = stands.find((st) => st.rows >= 12 && !st.roof) || stands[0];
      const spt = (lx, ly, lz) => [s.x + s.tx * lx + s.bx * lz, s.y + ly, s.z + s.tz * lx + s.bz * lz];
      return { pos: spt(5.5, 4.2, -10.5), look: spt(-0.8, 3.6, 4.5), fov: 44 };
    });
    const b12 = tris.grandstand_bay_12;
    tiles.push({
      img: await snapFree(page, cam),
      label: 'MONACO Day · Open 12-Row Stand Close-Up',
      sub: `bay12 L0:${b12[0]} L1:${b12[1]} L2:${b12[2]} | Individual slate seats + mid-bowl vomitory + LOD0 crowd`,
    });
    diags.monacoDay = await page.evaluate(() => window.__shaderDiag);
    allErrs.push(...errors.map((e) => '[monaco-day] ' + e));
    await ctx.close();
  }

  // 5. SILVERSTONE DAY: direct comparison against previous bright-orange bench slab shot
  {
    const { ctx, page, errors } = await openDrive(browser, port, '/drive.html?go=1&mute=1&capture=1&circuit=silverstone&mode=trial&auto=1&quality=high&cam=chase');
    const cam = await page.evaluate(() => {
      const tr = window.__drive.view.track;
      const stands = (tr.scenery && tr.scenery.propLayout && tr.scenery.propLayout.structures && tr.scenery.propLayout.structures.stands) || [];
      const s = stands[0];
      const spt = (lx, ly, lz) => [s.x + s.tx * lx + s.bx * lz, s.y + ly, s.z + s.tz * lx + s.bz * lz];
      return { pos: spt(6.0, 3.8, -12.0), look: spt(-1.0, 4.4, 4.5), fov: 44 };
    });
    tiles.push({
      img: await snapFree(page, cam),
      label: 'SILVERSTONE Day · Same Stand #0 (Zero Orange Bench Slabs)',
      sub: 'Muted charcoal/graphite/steel-slate individual HDPE bucket seats + steel carrier rails',
    });
    diags.silverstoneDay = await page.evaluate(() => window.__shaderDiag);
    allErrs.push(...errors.map((e) => '[silverstone-day] ' + e));
    await ctx.close();
  }

  const outPath = path.join(OUT_DIR, `verify_grandstands_${TAG}.jpg`);
  const kb = await makeSheet(browser, tiles, 'GRANDSTAND STRUCTURAL REBUILD VERIFY — 1920x1080 High Tier', outPath, 3);
  console.log(`[verify] saved ${path.relative(ROOT, outPath)} (${kb} KB, ${tiles.length} tiles, errs=${allErrs.length})`);
  console.log('[verify] kitTris:', JSON.stringify(tris));
  console.log('[verify] shaderDiag:', JSON.stringify(diags));
  if (allErrs.length) console.log('[verify] errors:', allErrs.slice(0, 10));
}

async function runBuildings(browser, port) {
  const allErrs = [];
  const diags = {};
  const stats = {};
  const tiles = [];

  // 9 deterministic camera spots across the exact circuits flagged for wrong geography, shoebox skylines, and night grid boxes.
  // Each spot uses pure track-path coordinates (fS = lap fraction, lat = lateral m, h = height m, lookF = look-ahead m, lookLat = lateral target, lookH = target y)
  const SHOTS = [
    {
      circuit: 'miami',
      extra: '',
      title: 'MIAMI Day · Geography & Horizon Skyline',
      sub: 'Check: no encircling Manhattan towers around Miami Gardens',
      fS: 0.14, lat: 0, h: 12.0, lookS: 0.22, lookLat: -260, lookH: 32, fov: 54,
    },
    {
      circuit: 'silverstone',
      extra: '',
      title: 'SILVERSTONE Day · Rural Farmland Horizon (P07 area)',
      sub: 'Check: zero urban apartment boxes lining Northamptonshire fields',
      fS: 0.42, lat: 0, h: 10.0, lookS: 0.50, lookLat: -140, lookH: 14, fov: 52,
    },
    {
      circuit: 'madring',
      extra: '',
      title: 'MADRING Day · IFEMA Campus & Distant Cuatro Torres',
      sub: 'Check: mid-rise campus breathing room vs dense shoebox canyon',
      fS: 0.24, lat: 0, h: 14.0, lookS: 0.34, lookLat: -80, lookH: 22, fov: 54,
    },
    {
      circuit: 'monaco',
      extra: '',
      title: 'MONACO Day · Riviera Street Blocks & Roofline',
      sub: 'Check: varied heights, setbacks, balconies & pitched roofs',
      fS: 0.10, lat: 0, h: 8.0, lookS: 0.17, lookLat: 24, lookH: 18, fov: 50,
    },
    {
      circuit: 'albert-park',
      extra: '',
      title: 'ALBERT PARK Day · Melbourne CBD Skyline Silhouette',
      sub: 'Check: articulated crowns, setbacks & deep reflective curtain-wall',
      fS: 0.34, lat: 0, h: 16.0, lookS: 0.44, lookLat: 260, lookH: 48, fov: 50,
    },
    {
      circuit: 'marina-bay',
      extra: '',
      title: 'MARINA BAY Night · Skyline & Street Towers',
      sub: 'Check: zero repeating yellow-stripe night grid wallpaper',
      fS: 0.16, lat: 0, h: 11.0, lookS: 0.25, lookLat: 60, lookH: 34, fov: 54,
    },
    {
      circuit: 'las-vegas',
      extra: '',
      title: 'LAS VEGAS Night · Strip Resort Towers',
      sub: 'Check: podium/setback massing + suite-coherent multi-Kelvin windows',
      fS: 0.58, lat: 0, h: 12.0, lookS: 0.67, lookLat: -50, lookH: 36, fov: 54,
    },
    {
      circuit: 'jeddah',
      extra: '',
      title: 'JEDDAH Night · Corniche Towers Behind Barriers',
      sub: 'Check: varied profiles & non-repeating warm/cool interior wings',
      fS: 0.28, lat: 0, h: 10.0, lookS: 0.36, lookLat: -45, lookH: 28, fov: 54,
    },
    {
      circuit: 'yas-marina',
      extra: '&rain=0.65',
      title: 'YAS MARINA Dusk + Wet · Turn 11 / Waterfront Skyline',
      sub: 'Check: wet dusk facade PBR + tangential skyline plinth (no T11 intrusion)',
      fS: 0.64, lat: 0, h: 18.0, lookS: 0.72, lookLat: 180, lookH: 20, fov: 54,
    },
  ];

  for (const sh of SHOTS) {
    const url = `/drive.html?go=1&mute=1&capture=1&circuit=${sh.circuit}&mode=trial&auto=1&quality=high&cam=chase${sh.extra}`;
    const { ctx, page, errors } = await openDrive(browser, port, url);
    const camInfo = await page.evaluate((s) => {
      const tr = window.__drive.view.track;
      const p = tr.path;
      const sPos = p.wrap(p.length * s.fS);
      const sLook = p.wrap(p.length * s.lookS);
      const a = p.toWorld(sPos, s.lat);
      const b = p.toWorld(sLook, s.lookLat);
      // Fixed world-space look target so BEFORE and AFTER cameras are 100% identical.
      let look = [b.x, b.y + s.lookH, b.z];
      const bStats = tr.scenery && tr.scenery.stats && tr.scenery.stats.backdrop;
      if (s.circuit === 'albert-park') {
        const [cx, cz] = tr.scenery.centre || [0, 0];
        look = [cx + 80, a.y + s.lookH, cz - 1400];
      }
      return {
        cam: { pos: [a.x, a.y + s.h, a.z], look, fov: s.fov },
        bStats: bStats || null,
      };
    }, sh);
    const img = await snapFree(page, camInfo.cam);
    const st = await page.evaluate(() => window.__drive.view.stats());
    const diag = await page.evaluate(() => window.__shaderDiag);
    diags[sh.circuit] = diag;
    stats[sh.circuit] = { calls: st.calls, tris: st.tris, bStats: camInfo.bStats };
    tiles.push({
      img,
      label: sh.title,
      sub: `${sh.sub} | calls:${st.calls} tris:${Math.round((st.tris || 0) / 1000)}k`,
    });
    allErrs.push(...errors.map((e) => `[${sh.circuit}] ` + e));
    await ctx.close();
  }

  const outPath = path.join(OUT_DIR, `verify_buildings_${TAG}.jpg`);
  const kb = await makeSheet(browser, tiles, `SKYLINES & CITY BLOCKS (${TAG.toUpperCase()}) — 1920x1080 High Tier`, outPath, 3);
  console.log(`[verify] saved ${path.relative(ROOT, outPath)} (${kb} KB, ${tiles.length} tiles, errs=${allErrs.length})`);
  console.log('[verify] stats:', JSON.stringify(stats));
  console.log('[verify] shaderDiag:', JSON.stringify(diags));
  if (allErrs.length) console.log('[verify] errors:', allErrs.slice(0, 10));
}

async function runBuildingsCloseup(browser, port) {
  const allErrs = [];
  const diags = {};
  const tiles = [];

  const SHOTS = [
    {
      circuit: 'marina-bay',
      extra: '',
      title: 'MARINA BAY Night · Elevated Clear CBD Skyline',
      sub: 'Unobstructed night glass towers, multi-Kelvin suites & sculpted crowns',
      fS: 0.16, lat: 0, h: 24.0, lookS: 0.25, lookLat: 60, lookH: 38, fov: 50,
    },
    {
      circuit: 'las-vegas',
      extra: '',
      title: 'LAS VEGAS Night · Strip Resort Interior Parallax Close-Up',
      sub: '3D recessed rooms, ceiling lamps, blinds, podium terrace & glass rails',
      fS: 0.56, lat: 0, h: 11.0, lookS: 0.60, lookLat: -28, lookH: 18, fov: 44,
    },
    {
      circuit: 'albert-park',
      extra: '',
      title: 'ALBERT PARK Day · Melbourne CBD Crowns & Curtain-Wall PBR',
      sub: 'Diagonal wedge, twin fins, tapered lantern, louvered cap & sky reflections',
      fS: 0.30, lat: 0, h: 22.0, lookS: 0.44, lookLat: 260, lookH: 62, fov: 44,
    },
    {
      circuit: 'yas-marina',
      extra: '&rain=0.65',
      title: 'YAS MARINA Dusk + Wet · Turn 11 Bay & Abu Dhabi Skyline',
      sub: 'Clean bay water (zero radial plinth) + tangential dusk skyline across gulf',
      fS: 0.62, lat: 0, h: 24.0, lookS: 0.72, lookLat: 180, lookH: 52, fov: 50,
    },
  ];

  for (const sh of SHOTS) {
    const url = `/drive.html?go=1&mute=1&capture=1&circuit=${sh.circuit}&mode=trial&auto=1&quality=high&cam=chase${sh.extra}`;
    const { ctx, page, errors } = await openDrive(browser, port, url);
    const cam = await page.evaluate((s) => {
      const tr = window.__drive.view.track;
      const p = tr.path;
      const a = p.toWorld(p.wrap(p.length * s.fS), s.lat);
      const b = p.toWorld(p.wrap(p.length * s.lookS), s.lookLat);
      let look = [b.x, b.y + s.lookH, b.z];
      if (s.circuit === 'albert-park') {
        const [cx, cz] = tr.scenery.centre || [0, 0];
        look = [cx + 120, a.y + s.lookH, cz - 1400];
      } else if (s.circuit === 'yas-marina') {
        look = [1265, a.y + s.lookH, 1358];
      }
      return { pos: [a.x, a.y + s.h, a.z], look, fov: s.fov };
    }, sh);
    const img = await snapFree(page, cam);
    const st = await page.evaluate(() => window.__drive.view.stats());
    diags[sh.circuit] = await page.evaluate(() => window.__shaderDiag);
    tiles.push({
      img,
      label: sh.title,
      sub: `${sh.sub} | calls:${st.calls} tris:${Math.round((st.tris || 0) / 1000)}k`,
    });
    allErrs.push(...errors.map((e) => `[${sh.circuit}] ` + e));
    await ctx.close();
  }

  const outPath = path.join(OUT_DIR, `verify_buildings_${TAG}.jpg`);
  const kb = await makeSheet(browser, tiles, `SKYLINES & CITY BLOCKS CLOSE-UP (${TAG.toUpperCase()}) — 1920x1080 High Tier`, outPath, 2);
  console.log(`[verify] saved ${path.relative(ROOT, outPath)} (${kb} KB, ${tiles.length} tiles, errs=${allErrs.length})`);
  console.log('[verify] shaderDiag:', JSON.stringify(diags));
  if (allErrs.length) console.log('[verify] errors:', allErrs.slice(0, 10));
}

async function runLeftovers(browser, port) {
  const allErrs = [];
  const diags = {};
  const stats = {};
  const tiles = [];

  // 1. SAKHIR Night: TV broadcast distance down pit straight & Turn 1 floodlight rows
  {
    const { ctx, page, errors } = await openDrive(browser, port, '/drive.html?go=1&mute=1&capture=1&circuit=sakhir&mode=trial&auto=1&quality=high&cam=chase');
    const info = await page.evaluate(() => {
      const tr = window.__drive.view.track;
      const p = tr.path;
      const a = p.toWorld(p.wrap(p.length * 0.055), 18);
      const b = p.toWorld(p.wrap(p.length * 0.992), 0);
      const halo = window.__drive.view.scene.getObjectByName('kit_flood_halo');
      const beam = window.__drive.view.scene.getObjectByName('kit_flood_beam_core');
      return {
        cam: { pos: [a.x, a.y + 12.5, a.z], look: [b.x, b.y + 13.5, b.z], fov: 46 },
        haloVis: !!(halo && halo.visible),
        haloCount: halo && halo.geometry ? halo.geometry.instanceCount : 0,
        beamVis: !!(beam && beam.visible),
      };
    });
    const img = await snapFree(page, info.cam);
    const st = await page.evaluate(() => window.__drive.view.stats());
    diags.sakhirTV = await page.evaluate(() => window.__shaderDiag);
    stats.sakhirTV = { calls: st.calls, tris: st.tris, haloVis: info.haloVis, haloCount: info.haloCount, beamVis: info.beamVis };
    tiles.push({
      img,
      label: 'SAKHIR Night · TV Broadcast Distance (80-360 m)',
      sub: `Floodlight flares + beam throats vs pin-dots | calls:${st.calls} tris:${Math.round((st.tris || 0) / 1000)}k`,
    });
    allErrs.push(...errors.map((e) => '[sakhir-tv] ' + e));
    await ctx.close();
  }

  // 2. MARINA BAY Night + WET: Helicopter elevated sweep over floodlit waterfront straights
  {
    const { ctx, page, errors } = await openDrive(browser, port, '/drive.html?go=1&mute=1&capture=1&circuit=marina-bay&mode=trial&auto=1&quality=high&cam=chase&rain=0.65');
    const cam = await page.evaluate(() => {
      const tr = window.__drive.view.track;
      const p = tr.path;
      const a = p.toWorld(p.wrap(p.length * 0.08), -48);
      const b = p.toWorld(p.wrap(p.length * 0.165), 0);
      return { pos: [a.x, a.y + 52.0, a.z], look: [b.x, b.y + 8.0, b.z], fov: 48 };
    });
    const img = await snapFree(page, cam);
    const st = await page.evaluate(() => window.__drive.view.stats());
    diags.marinaBayWetHeli = await page.evaluate(() => window.__shaderDiag);
    stats.marinaBayWetHeli = { calls: st.calls, tris: st.tris };
    tiles.push({
      img,
      label: 'MARINA BAY Night + Wet · Helicopter Sweep (h=52 m)',
      sub: `Heli floodlight flares/cones + wet tarmac pools | calls:${st.calls} tris:${Math.round((st.tris || 0) / 1000)}k`,
    });
    allErrs.push(...errors.map((e) => '[marina-bay-wet] ' + e));
    await ctx.close();
  }

  // 3. JEDDAH Night: TV corridor straight (long-distance floodlights + cones + pools)
  {
    const { ctx, page, errors } = await openDrive(browser, port, '/drive.html?go=1&mute=1&capture=1&circuit=jeddah&mode=trial&auto=1&quality=high&cam=chase');
    const cam = await page.evaluate(() => {
      const tr = window.__drive.view.track;
      const p = tr.path;
      const a = p.toWorld(p.wrap(p.length * 0.34), -14);
      const b = p.toWorld(p.wrap(p.length * 0.43), 0);
      return { pos: [a.x, a.y + 14.0, a.z], look: [b.x, b.y + 12.0, b.z], fov: 44 };
    });
    const img = await snapFree(page, cam);
    const st = await page.evaluate(() => window.__drive.view.stats());
    diags.jeddahTV = await page.evaluate(() => window.__shaderDiag);
    stats.jeddahTV = { calls: st.calls, tris: st.tris };
    tiles.push({
      img,
      label: 'JEDDAH Night · TV High-Speed Corridor (100-350 m)',
      sub: `Distance-sized lens flares + projector cones | calls:${st.calls} tris:${Math.round((st.tris || 0) / 1000)}k`,
    });
    allErrs.push(...errors.map((e) => '[jeddah-tv] ' + e));
    await ctx.close();
  }

  // 4. MONZA Day: Helicopter view over roofed grandstand roof & back-of-house (3rd roofed circuit!)
  {
    const { ctx, page, errors } = await openDrive(browser, port, '/drive.html?go=1&mute=1&capture=1&circuit=monza&mode=trial&auto=1&quality=high&cam=chase');
    const info = await page.evaluate(() => {
      const tr = window.__drive.view.track;
      const stands = (tr.scenery && tr.scenery.propLayout && tr.scenery.propLayout.structures && tr.scenery.propLayout.structures.stands) || [];
      const sorted = [...stands].filter((st) => st.roof).sort((a, b) => (b.rows * b.len) - (a.rows * a.len));
      const s = sorted[0] || stands[0];
      const spt = (lx, ly, lz) => [s.x + s.tx * lx + s.bx * lz, s.y + ly, s.z + s.tz * lx + s.bz * lz];
      return {
        cam: { pos: spt(-42, 48, 56), look: spt(0, 11, 9), fov: 46 },
        pick: { rows: s.rows, len: Math.round(s.len), roof: !!s.roof, count: stands.length, roofCount: sorted.length },
      };
    });
    const img = await snapFree(page, info.cam);
    const st = await page.evaluate(() => window.__drive.view.stats());
    diags.monzaHeli = await page.evaluate(() => window.__shaderDiag);
    stats.monzaHeli = { calls: st.calls, tris: st.tris, pick: info.pick };
    tiles.push({
      img,
      label: `MONZA Day · Heli Grandstand Roof & Rear (${info.pick.rows}r)`,
      sub: `Roof slab detail + back-of-house from heli | calls:${st.calls} tris:${Math.round((st.tris || 0) / 1000)}k`,
    });
    allErrs.push(...errors.map((e) => '[monza-heli] ' + e));
    await ctx.close();
  }

  // 5 & 7. SHANGHAI Day: Helicopter high overview + closer 3/4 rear/roof inspection
  {
    const { ctx, page, errors } = await openDrive(browser, port, '/drive.html?go=1&mute=1&capture=1&circuit=shanghai&mode=trial&auto=1&quality=high&cam=chase');
    const info = await page.evaluate(() => {
      const tr = window.__drive.view.track;
      const stands = (tr.scenery && tr.scenery.propLayout && tr.scenery.propLayout.structures && tr.scenery.propLayout.structures.stands) || [];
      const sorted = [...stands].filter((st) => st.roof).sort((a, b) => (b.rows * b.len) - (a.rows * a.len));
      const s = sorted[0] || stands[0];
      const spt = (lx, ly, lz) => [s.x + s.tx * lx + s.bx * lz, s.y + ly, s.z + s.tz * lx + s.bz * lz];
      return {
        camHigh: { pos: spt(-48, 56, 64), look: spt(0, 12, 10), fov: 48 },
        camClose: { pos: spt(-26, 27, 40), look: spt(2, 11, 11), fov: 44 },
        pick: { rows: s.rows, len: Math.round(s.len), roof: !!s.roof, count: stands.length, roofCount: sorted.length },
      };
    });
    const imgHigh = await snapFree(page, info.camHigh);
    const stHigh = await page.evaluate(() => window.__drive.view.stats());
    const imgClose = await snapFree(page, info.camClose);
    const stClose = await page.evaluate(() => window.__drive.view.stats());
    diags.shanghaiHeli = await page.evaluate(() => window.__shaderDiag);
    stats.shanghaiHeli = { calls: stHigh.calls, tris: stHigh.tris, pick: info.pick };
    tiles.push({
      img: imgHigh,
      label: `SHANGHAI Day · Heli Grandstand Roof & Rear (${info.pick.rows}r)`,
      sub: `Full roof deck & back-of-house from heli | calls:${stHigh.calls} tris:${Math.round((stHigh.tris || 0) / 1000)}k`,
    });
    // Hold close tile for slot 7 (Row 3 Col 1)
    tiles._shanghaiClose = {
      img: imgClose,
      label: `SHANGHAI Day · Closer Heli Rear-3/4 (${info.pick.rows}r)`,
      sub: `Roof ribs/equipment/walkway + rear mezzanine/stairs | calls:${stClose.calls} tris:${Math.round((stClose.tris || 0) / 1000)}k`,
    };
    allErrs.push(...errors.map((e) => '[shanghai-heli] ' + e));
    await ctx.close();
  }

  // 6 & 8. SILVERSTONE Day: Helicopter high overview + closer top-3/4 roof deck inspection
  {
    const { ctx, page, errors } = await openDrive(browser, port, '/drive.html?go=1&mute=1&capture=1&circuit=silverstone&mode=trial&auto=1&quality=high&cam=chase');
    const info = await page.evaluate(() => {
      const tr = window.__drive.view.track;
      const stands = (tr.scenery && tr.scenery.propLayout && tr.scenery.propLayout.structures && tr.scenery.propLayout.structures.stands) || [];
      const sorted = [...stands].filter((st) => st.roof).sort((a, b) => (b.rows * b.len) - (a.rows * a.len));
      const s = sorted[0] || stands[0];
      const spt = (lx, ly, lz) => [s.x + s.tx * lx + s.bx * lz, s.y + ly, s.z + s.tz * lx + s.bz * lz];
      return {
        camHigh: { pos: spt(44, 52, 58), look: spt(0, 11, 9), fov: 48 },
        camTop: { pos: spt(-28, 35, -26), look: spt(0, 12, 8), fov: 44 },
        pick: { rows: s.rows, len: Math.round(s.len), roof: !!s.roof, count: stands.length, roofCount: sorted.length },
      };
    });
    const imgHigh = await snapFree(page, info.camHigh);
    const stHigh = await page.evaluate(() => window.__drive.view.stats());
    const imgTop = await snapFree(page, info.camTop);
    const stTop = await page.evaluate(() => window.__drive.view.stats());
    diags.silverstoneHeli = await page.evaluate(() => window.__shaderDiag);
    stats.silverstoneHeli = { calls: stHigh.calls, tris: stHigh.tris, pick: info.pick };
    tiles.push({
      img: imgHigh,
      label: `SILVERSTONE Day · Heli Grandstand Roof & Rear (${info.pick.rows}r)`,
      sub: `Roof surface & rear architecture from heli | calls:${stHigh.calls} tris:${Math.round((stHigh.tris || 0) / 1000)}k`,
    });
    tiles.push(tiles._shanghaiClose);
    delete tiles._shanghaiClose;
    tiles.push({
      img: imgTop,
      label: `SILVERSTONE Day · Closer Heli Top-3/4 Roof (${info.pick.rows}r)`,
      sub: `Top roof panels, mast stays, HVAC & fascia | calls:${stTop.calls} tris:${Math.round((stTop.tris || 0) / 1000)}k`,
    });
    allErrs.push(...errors.map((e) => '[silverstone-heli] ' + e));
    await ctx.close();
  }

  // 9. LAS VEGAS Night: Helicopter altitude floodlight sweep (150-450 m)
  {
    const { ctx, page, errors } = await openDrive(browser, port, '/drive.html?go=1&mute=1&capture=1&circuit=las-vegas&mode=trial&auto=1&quality=high&cam=chase');
    const cam = await page.evaluate(() => {
      const tr = window.__drive.view.track;
      const p = tr.path;
      const a = p.toWorld(p.wrap(p.length * 0.50), 55);
      const b = p.toWorld(p.wrap(p.length * 0.59), 0);
      return { pos: [a.x, a.y + 62.0, a.z], look: [b.x, b.y + 10.0, b.z], fov: 50 };
    });
    const img = await snapFree(page, cam);
    const st = await page.evaluate(() => window.__drive.view.stats());
    diags.lasVegasHeli = await page.evaluate(() => window.__shaderDiag);
    stats.lasVegasHeli = { calls: st.calls, tris: st.tris };
    tiles.push({
      img,
      label: 'LAS VEGAS Night · Helicopter Floodlight Sweep (h=62 m)',
      sub: `Distant mast flare & cone reach from heli | calls:${st.calls} tris:${Math.round((st.tris || 0) / 1000)}k`,
    });
    allErrs.push(...errors.map((e) => '[las-vegas-heli] ' + e));
    await ctx.close();
  }

  // Low-tier sanity check (Sakhir night): ensure volumetric beam cones stay disabled on low!
  {
    const { ctx, page, errors } = await openDrive(browser, port, '/drive.html?go=1&mute=1&capture=1&circuit=sakhir&mode=trial&auto=1&quality=low&cam=chase');
    const lowInfo = await page.evaluate(() => {
      const sc = window.__drive.view.scene;
      const halo = sc.getObjectByName('kit_flood_halo');
      const beam = sc.getObjectByName('kit_flood_beam_core');
      const st = window.__drive.view.stats();
      return {
        calls: st.calls,
        tris: st.tris,
        haloVis: !!(halo && halo.visible),
        beamVis: !!(beam && beam.visible),
        diag: window.__shaderDiag,
      };
    });
    stats.sakhirLowCheck = lowInfo;
    allErrs.push(...errors.map((e) => '[sakhir-low] ' + e));
    await ctx.close();
  }

  const outPath = path.join(OUT_DIR, `verify_leftovers_${TAG}.jpg`);
  const kb = await makeSheet(browser, tiles, `FLOODLIGHT FLARES/CONES & GRANDSTAND HELI ROOFS (${TAG.toUpperCase()}) — 1920x1080 High Tier`, outPath, 3);
  console.log(`[verify] saved ${path.relative(ROOT, outPath)} (${kb} KB, ${tiles.length} tiles, errs=${allErrs.length})`);
  console.log('[verify] stats:', JSON.stringify(stats));
  console.log('[verify] shaderDiag:', JSON.stringify(diags));
  if (allErrs.length) console.log('[verify] errors:', allErrs.slice(0, 10));
}

async function runPlacekit(browser, port) {
  const tiles = [];
  const allErrs = [];
  const stats = {};
  const diags = {};

  // 1 & 2. MONACO Day: Street-canyon flat apartment/hotel roofs + Fairmont / Casino hillside from helicopter
  {
    const { ctx, page, errors } = await openDrive(browser, port, '/drive.html?go=1&mute=1&capture=1&circuit=monaco&mode=trial&auto=1&quality=high&cam=chase');
    const cams = await page.evaluate(() => {
      const tr = window.__drive.view.track;
      const p = tr.path;
      const stands = (tr.scenery && tr.scenery.propLayout && tr.scenery.propLayout.structures && tr.scenery.propLayout.structures.stands) || [];
      const s = stands[0];
      const spt = (lx, ly, lz) => [s.x + s.tx * lx + s.bx * lz, s.y + ly, s.z + s.tz * lx + s.bz * lz];
      const a = p.toWorld(p.wrap(p.length * 0.20), -42);
      const b = p.toWorld(p.wrap(p.length * 0.25), 14);
      return {
        canyon: { pos: spt(-34, 46, 54), look: spt(0, 14, 18), fov: 46 },
        fairmont: { pos: [248, 72, -390], look: [298, 22, -296], fov: 48 },
        casino: { pos: [a.x, a.y + 62, a.z], look: [b.x, b.y + 18, b.z], fov: 50 },
      };
    });
    const img1 = await snapFree(page, cams.canyon);
    const img2 = await snapFree(page, cams.fairmont);
    const st = await page.evaluate(() => ({
      calls: window.__drive.view.renderer.info.render.calls,
      tris: window.__drive.view.renderer.info.render.triangles,
    }));
    diags.monacoHigh = await page.evaluate(() => window.__shaderDiag);
    stats.monacoHigh = st;
    tiles.push({
      img: img1,
      label: 'MONACO Day · Heli Street-Canyon Flat Roofs',
      sub: `kit.building flat roofs (parapet, skylights, plant, tone) | calls:${st.calls}`,
    });
    tiles.push({
      img: img2,
      label: 'MONACO Day · Heli Fairmont & Harbour Roofs',
      sub: `Large hotel & coastal apartment flat roofs | tris:${Math.round(st.tris / 1000)}k`,
    });
    allErrs.push(...errors.map((e) => '[monaco-high] ' + e));
    await ctx.close();
  }

  // 3. SUZUKA Day: Hospitality & paddock flat-roofed buildings from helicopter
  {
    const { ctx, page, errors } = await openDrive(browser, port, '/drive.html?go=1&mute=1&capture=1&circuit=suzuka&mode=trial&auto=1&quality=high&cam=chase');
    const cam = await page.evaluate(() => {
      const p = window.__drive.view.track.path;
      const a = p.toWorld(p.wrap(p.length * 0.99), -26);
      const b = p.toWorld(p.wrap(p.length * 0.015), 54);
      return { pos: [a.x, a.y + 58, a.z], look: [b.x, b.y + 12, b.z], fov: 48 };
    });
    const img = await snapFree(page, cam);
    const st = await page.evaluate(() => ({
      calls: window.__drive.view.renderer.info.render.calls,
      tris: window.__drive.view.renderer.info.render.triangles,
    }));
    diags.suzukaHigh = await page.evaluate(() => window.__shaderDiag);
    stats.suzukaHigh = st;
    tiles.push({
      img,
      label: 'SUZUKA Day · Heli Paddock & Hospitality Flat Roofs',
      sub: `Mid-rise paddock flat roofs from heli | calls:${st.calls} tris:${Math.round(st.tris / 1000)}k`,
    });
    allErrs.push(...errors.map((e) => '[suzuka-high] ' + e));
    await ctx.close();
  }

  // 4. SPA Day: Paddock & pit-area flat-roofed buildings from helicopter
  {
    const { ctx, page, errors } = await openDrive(browser, port, '/drive.html?go=1&mute=1&capture=1&circuit=spa&mode=trial&auto=1&quality=high&cam=chase');
    const cam = await page.evaluate(() => {
      const p = window.__drive.view.track.path;
      const a = p.toWorld(p.wrap(p.length * 0.01), -42);
      const b = p.toWorld(p.wrap(p.length * 0.04), 38);
      return { pos: [a.x, a.y + 56, a.z], look: [b.x, b.y + 10, b.z], fov: 48 };
    });
    const img = await snapFree(page, cam);
    const st = await page.evaluate(() => ({
      calls: window.__drive.view.renderer.info.render.calls,
      tris: window.__drive.view.renderer.info.render.triangles,
    }));
    diags.spaHigh = await page.evaluate(() => window.__shaderDiag);
    stats.spaHigh = st;
    tiles.push({
      img,
      label: 'SPA Day · Heli Endurance Paddock Flat Roofs',
      sub: `Stone & glass hospitality roofs from heli | calls:${st.calls} tris:${Math.round(st.tris / 1000)}k`,
    });
    allErrs.push(...errors.map((e) => '[spa-high] ' + e));
    await ctx.close();
  }

  // 5. MARINA BAY Night + Wet: Civic & city flat roofs from helicopter
  {
    const { ctx, page, errors } = await openDrive(browser, port, '/drive.html?go=1&mute=1&capture=1&circuit=marina-bay&mode=trial&auto=1&quality=high&cam=chase&weather=wet');
    const cam = await page.evaluate(() => {
      const p = window.__drive.view.track.path;
      const a = p.toWorld(p.wrap(p.length * 0.34), 38);
      const b = p.toWorld(p.wrap(p.length * 0.42), -14);
      return { pos: [a.x, a.y + 56, a.z], look: [b.x, b.y + 14, b.z], fov: 50 };
    });
    const img = await snapFree(page, cam);
    const st = await page.evaluate(() => ({
      calls: window.__drive.view.renderer.info.render.calls,
      tris: window.__drive.view.renderer.info.render.triangles,
    }));
    diags.marinaBayWet = await page.evaluate(() => window.__shaderDiag);
    stats.marinaBayWet = st;
    tiles.push({
      img,
      label: 'MARINA BAY Night + Wet · Heli Flat Roofs',
      sub: `Night roof dimming + parapet/plant silhouette | calls:${st.calls}`,
    });
    allErrs.push(...errors.map((e) => '[marina-bay-wet] ' + e));
    await ctx.close();
  }

  // 6. LAS VEGAS Night: Strip resort flat roofs from helicopter
  {
    const { ctx, page, errors } = await openDrive(browser, port, '/drive.html?go=1&mute=1&capture=1&circuit=las-vegas&mode=trial&auto=1&quality=high&cam=chase');
    const cam = await page.evaluate(() => {
      const p = window.__drive.view.track.path;
      const a = p.toWorld(p.wrap(p.length * 0.50), 55);
      const b = p.toWorld(p.wrap(p.length * 0.59), 0);
      return { pos: [a.x, a.y + 62, a.z], look: [b.x, b.y + 12, b.z], fov: 50 };
    });
    const img = await snapFree(page, cam);
    const st = await page.evaluate(() => ({
      calls: window.__drive.view.renderer.info.render.calls,
      tris: window.__drive.view.renderer.info.render.triangles,
    }));
    diags.lasVegasNight = await page.evaluate(() => window.__shaderDiag);
    stats.lasVegasNight = st;
    tiles.push({
      img,
      label: 'LAS VEGAS Night · Heli Resort Flat Roofs',
      sub: `Strip hotel podium roofs + floodlights | calls:${st.calls}`,
    });
    allErrs.push(...errors.map((e) => '[las-vegas-night] ' + e));
    await ctx.close();
  }

  // Low-tier check (Monaco): verify draw calls and bootLinks stay unchanged on low!
  {
    const { ctx, page, errors } = await openDrive(browser, port, '/drive.html?go=1&mute=1&capture=1&circuit=monaco&mode=trial&auto=1&quality=low&cam=chase');
    stats.monacoLow = await page.evaluate(() => ({
      calls: window.__drive.view.renderer.info.render.calls,
      tris: window.__drive.view.renderer.info.render.triangles,
      diag: window.__shaderDiag,
    }));
    allErrs.push(...errors.map((e) => '[monaco-low] ' + e));
    await ctx.close();
  }

  const outPath = path.join(OUT_DIR, `verify_placekit_${TAG}.jpg`);
  const kb = await makeSheet(browser, tiles, `PLACEKIT FLAT ROOFS HELICOPTER PASS (${TAG.toUpperCase()}) — 1920x1080 High Tier`, outPath, 3);
  console.log(`[verify] saved ${path.relative(ROOT, outPath)} (${kb} KB, ${tiles.length} tiles, errs=${allErrs.length})`);
  console.log('[verify] stats:', JSON.stringify(stats));
  console.log('[verify] shaderDiag:', JSON.stringify(diags));
  if (allErrs.length) console.log('[verify] errors:', allErrs.slice(0, 10));
}

async function runNightFloodHeli(browser, port) {
  const allErrs = [];
  const diags = {};
  const checks = {};
  const tiles = [];
  const specs = [
    { id: 'las-vegas', rain: 0, label: 'LAS VEGAS Night · Heli Floodlight Mast + Track' },
    { id: 'sakhir',    rain: 0, label: 'SAKHIR Night · Heli Floodlight Mast + Track' },
    { id: 'lusail',    rain: 0, label: 'LUSAIL Night · Heli Floodlight Mast + Track' },
    { id: 'marina-bay', rain: 0.6, label: 'MARINA BAY Night + Wet · Heli Floodlight Mast + Track' },
  ];
  for (const sp of specs) {
    const q = `/drive.html?go=1&mute=1&capture=1&circuit=${sp.id}&mode=trial&auto=1&quality=high&cam=chase${sp.rain ? `&rain=${sp.rain}` : ''}`;
    const { ctx, page, errors } = await openDrive(browser, port, q);
    const info = await page.evaluate(() => {
      const view = window.__drive.view;
      const tr = view.track;
      const pl = tr.scenery && tr.scenery.propLayout;
      const fls = (pl && pl.structures && pl.structures.floodlights) || [];
      const mast = fls.find((f) => !f.roofMount) || fls[0];
      const fm = mast.matrix;
      const mx = fm[12], my = fm[13], mz = fm[14];
      const bx = fm[8], bz = fm[10]; // mast forward (points toward track)
      const tx = fm[0], tz = fm[2];  // along track
      // Steep helicopter camera matching QA watch_las-vegas_heli.jpg angle: elevated ~36 m looking down across mast head + tarmac
      const cam = {
        pos: [mx - bx * 14 + tx * 22, my + 42, mz - bz * 14 + tz * 22],
        look: [mx + bx * 14, my + 4, mz + bz * 14],
        fov: 46,
      };
      let hasBeamCore = false, hasHalo = false, hasPosDir = false;
      view.scene.traverse((o) => {
        if (o.name === 'kit_flood_beam_core') hasBeamCore = true;
        if (o.name === 'kit_flood_halo') {
          hasHalo = true;
          hasPosDir = !!(o.geometry && o.geometry.getAttribute('aPos') && o.geometry.getAttribute('aDir'));
        }
      });
      return { cam, hasBeamCore, hasHalo, hasPosDir };
    });
    const img = await snapFree(page, info.cam);
    diags[sp.id] = await page.evaluate(() => window.__shaderDiag);
    checks[sp.id] = { hasBeamCore: info.hasBeamCore, hasHalo: info.hasHalo, hasPosDir: info.hasPosDir };
    tiles.push({
      img,
      label: sp.label,
      sub: `beamCore:${info.hasBeamCore} halo:${info.hasHalo} aPos/aDir:${info.hasPosDir} | postLinks:${diags[sp.id]?.postLinks ?? '?'}`,
    });
    allErrs.push(...errors.map((e) => `[${sp.id}] ` + e));
    await ctx.close();
  }
  const outPath = path.join(OUT_DIR, `verify_night_flood_${TAG}.jpg`);
  const kb = await makeSheet(browser, tiles, `NIGHT FLOODLIGHTS HELI VERIFY (${TAG.toUpperCase()}) — Zero Straight-Edge Trapezoids`, outPath, 2);
  console.log(`[verify] saved ${path.relative(ROOT, outPath)} (${kb} KB, ${tiles.length} tiles, errs=${allErrs.length})`);
  console.log('[verify] floodChecks:', JSON.stringify(checks));
  console.log('[verify] shaderDiag:', JSON.stringify(diags));
  if (allErrs.length) console.log('[verify] errors:', allErrs.slice(0, 10));
}

async function main() {
  const { server, port } = await startServer();
  const chromium = await loadChromium();
  const FLAGS = (process.env.CHROME_FLAGS || '--use-angle=gl-egl --ignore-gpu-blocklist --enable-gpu-rasterization')
    .split(' ').filter(Boolean)
    .concat(['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--hide-scrollbars']);
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: FLAGS });
  try {
    if (MODE === 'floodlights') await runFloodlights(browser, port);
    else if (MODE === 'crowd') await runFloodBaseAndCrowd(browser, port);
    else if (MODE === 'crowd2') await runCrowdPolish(browser, port);
    else if (MODE === 'crowd_check') await runCrowdCheck(browser, port);
    else if (MODE === 'grandstands') await runGrandstands(browser, port);
    else if (MODE === 'buildings') await runBuildings(browser, port);
    else if (MODE === 'buildings_closeup') await runBuildingsCloseup(browser, port);
    else if (MODE === 'leftovers') await runLeftovers(browser, port);
    else if (MODE === 'placekit') await runPlacekit(browser, port);
    else if (MODE === 'night_heli') await runNightFloodHeli(browser, port);
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
