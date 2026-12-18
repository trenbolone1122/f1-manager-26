// Focused repro + regression check:
//   1. Exact 1920x1080 places-census flow on miami, baku, cota + 1.5s live driving to catch & print any post-ready linkProgram
//   2. Re-capture updated Heritage (Monza) row and refresh pit_skins_4way.jpg
//   3. Livery Garage check (Ferrari + McLaren) -> out/prop_modeler/pit_skins_garage_check.jpg
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = path.resolve(ROOT, 'out/prop_modeler');
const RAW = `/tmp/pit_skins_repro_${Date.now()}`;
fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(RAW, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.json': 'application/json; charset=utf-8', '.woff2': 'font/woff2',
  '.glb': 'model/gltf-binary', '.hdr': 'application/octet-stream',
  '.ktx2': 'application/octet-stream', '.wasm': 'application/wasm',
  '.bin': 'application/octet-stream',
};

const indexHtmlRaw = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
let port = 0;

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  if (urlPath === '/favicon.ico') { res.writeHead(204); return res.end(); }
  if (urlPath.startsWith('/api/')) {
    const body = urlPath.includes('/saves')
      ? JSON.stringify({ ok: true, saves: [] })
      : JSON.stringify({ ok: true });
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    return res.end(body);
  }
  if (urlPath === '/' || urlPath === '/index.html') {
    const html = indexHtmlRaw.replace(
      /window\.__API_BASE__\s*=\s*['"][^'"]*['"]/,
      `window.__API_BASE__ = 'http://127.0.0.1:${port}'`,
    );
    res.writeHead(200, { 'content-type': MIME['.html'], 'cache-control': 'no-store' });
    return res.end(html);
  }
  const rel = urlPath.replace(/^\/+/, '');
  const full = path.resolve(ROOT, rel);
  if (!full.startsWith(ROOT)) { res.writeHead(403); return res.end('forbidden'); }
  fs.readFile(full, (err, data) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, {
      'content-type': MIME[path.extname(full).toLowerCase()] || 'application/octet-stream',
      'cache-control': 'no-store',
    });
    res.end(data);
  });
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
port = server.address().port;
const baseUrl = `http://127.0.0.1:${port}/`;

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

async function newContext(w = 1920, h = 1080) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.route('**/*', async (route) => {
    const url = route.request().url();
    if (url.includes('fonts.googleapis.com') || url.includes('fonts.gstatic.com')) {
      return route.fulfill({ status: 200, contentType: 'text/css', body: '' });
    }
    if (url.startsWith('https://cdn.jsdelivr.net/npm/three@0.160.0/')) {
      const rel = url.slice('https://cdn.jsdelivr.net/npm/three@0.160.0/'.length);
      const local = path.join(ROOT, 'js/vendor/three', rel);
      if (fs.existsSync(local)) {
        return route.fulfill({ status: 200, contentType: 'text/javascript; charset=utf-8', body: fs.readFileSync(local) });
      }
    }
    return route.continue();
  });
  await page.addInitScript(() => {
    const diag = { phase: 'boot', step: 'boot', totalLinks: 0, postReadyLinks: 0, events: [] };
    window.__linkDiag = diag;
    const shaderSources = new WeakMap();
    const progShaders = new WeakMap();
    const proto = WebGL2RenderingContext.prototype;
    const origSource = proto.shaderSource;
    const origAttach = proto.attachShader;
    const origLink = proto.linkProgram;
    proto.shaderSource = function (sh, src) {
      shaderSources.set(sh, String(src || ''));
      return origSource.apply(this, arguments);
    };
    proto.attachShader = function (prog, sh) {
      let arr = progShaders.get(prog);
      if (!arr) { arr = []; progShaders.set(prog, arr); }
      arr.push(sh);
      return origAttach.apply(this, arguments);
    };
    proto.linkProgram = function (prog) {
      diag.totalLinks++;
      if (diag.phase !== 'boot') {
        diag.postReadyLinks++;
        if (diag.events.length < 10) {
          const shs = progShaders.get(prog) || [];
          const summaries = shs.map((sh) => {
            const src = shaderSources.get(sh) || '';
            const isFrag = src.includes('gl_FragColor') || src.includes('pc_fragColor') || src.includes('out highp vec4');
            const defines = (src.match(/^#define\s+[^\n]+/gm) || []).slice(0, 28);
            const uniforms = (src.match(/^uniform\s+[^\n;]+/gm) || [])
              .filter((u) => !/^uniform\s+(mat4|mat3|vec3\s+cameraPosition|bool\s+isOrthographic)/.test(u))
              .slice(0, 20);
            const customLines = src.split('\n').filter((l) => /uSkin|vGar|vKit|uKit|uPlace|uWet|uNight|uRain|uLeaf|uTree|uWind|uWater|uCrowd|uDust|uSpark|uMarquee|uLed|DEPTH_PACKING|DOUBLE_SIDED|USE_INSTANCING|USE_MAP|USE_ALPHAMAP|USE_COLOR|USE_BUMPMAP|USE_NORMALMAP|USE_SHADOWMAP|USE_ENVMAP|USE_FOG|ALPHA_TEST|ALPHATEST|SHADOWMAP/.test(l)).slice(0, 18);
            return { kind: isFrag ? 'frag' : 'vert', len: src.length, defines: defines.slice(0, 16), uniforms: uniforms.slice(0, 14), customLines };
          });
          diag.events.push({
            step: diag.step,
            totalLinks: diag.totalLinks,
            stack: ((new Error('postLink')).stack || '').split('\n').slice(1, 10).join('\n'),
            shaders: summaries,
          });
        }
      }
      return origLink.apply(this, arguments);
    };
  });
  return { ctx, page };
}

async function waitDriveReady(page) {
  await page.waitForFunction(
    () => window.__drive && window.__drive.running && window.__drive.view && window.__drive.view.track,
    null, { timeout: 60000 },
  );
  await page.waitForTimeout(350);
  await page.evaluate(() => {
    const d = window.__drive;
    d.freeze = true;
    const cv = d.view && d.view.canvas;
    if (cv && cv.parentElement) {
      for (const ch of Array.from(cv.parentElement.children)) {
        if (ch !== cv && ch.style) ch.style.display = 'none';
      }
    }
    if (window.__linkDiag) { window.__linkDiag.phase = 'ready'; window.__linkDiag.step = 'ready'; }
  });
}

const report = { repros: {}, liveryGarage: {} };

try {
  // 1. EXACT 1920x1080 places-census flow on miami, baku, cota (+ 1.5s live drive on miami)
  const PLANS = {
    miami: {
      chase: [{ s: -75, label: 'pit' }, { s: 1320, label: 'marina' }, { s: 4040, label: 'stadium' }],
      closeup: { fromS: 4040, elev: 28, target: [-235, -82, 20], fov: 38 },
    },
    baku: {
      chase: [{ s: -75, label: 'pit' }, { s: 2560, label: 'castle' }, { s: 4600, label: 'flame' }],
      closeup: { fromS: 4600, elev: 24, target: [-180, -250, 50], fov: 38 },
    },
    cota: {
      chase: [{ s: -75, label: 'pit' }, { s: 1450, label: 'tower' }, { s: 3200, label: 'back' }],
      closeup: { fromS: 1450, elev: 24, lookAheadS: 1590, lookElev: 16, fov: 38 },
    },
  };

  const { ctx, page } = await newContext(1920, 1080);
  for (const cid of ['miami', 'baku', 'cota']) {
    console.log(`[repro] ${cid} (1920x1080 exact census flow + live drive)...`);
    await page.goto(`${baseUrl}drive.html?go=1&mute=1&capture=1&circuit=${cid}&mode=trial&auto=1&quality=high`, {
      waitUntil: 'domcontentloaded', timeout: 60000,
    });
    await waitDriveReady(page);

    const plan = PLANS[cid];
    for (const ch of plan.chase) {
      await page.evaluate(({ ch }) => {
        window.__linkDiag.step = `chase_${ch.label}_${ch.s}`;
        const d = window.__drive;
        const L = d.view.track.path.length;
        const s = ((ch.s % L) + L) % L;
        d.freeze = true;
        d.view.setFreeCam(null);
        d.world.body.place(s, 0, 56);
        d.view.event({ type: 'reset' });
        d.view.setCamera('chase');
      }, { ch });
      await page.waitForTimeout(300);
    }
    await page.evaluate(({ cu }) => {
      window.__linkDiag.step = 'closeup';
      const d = window.__drive;
      const tr = d.view.track;
      const p = tr.path.toWorld(((cu.fromS % tr.path.length) + tr.path.length) % tr.path.length, 0);
      let look;
      if (cu.target) {
        const [tx, tz, ly] = cu.target;
        const gy = tr.terrain ? tr.terrain.sample(tx, tz).y : p.y;
        look = [tx, gy + ly, tz];
      } else {
        const lp = tr.path.toWorld(((cu.lookAheadS % tr.path.length) + tr.path.length) % tr.path.length, 0);
        look = [lp.x, lp.y + cu.lookElev, lp.z];
      }
      d.freeze = true;
      d.view.setFreeCam({ pos: [p.x, p.y + cu.elev, p.z], look, fov: cu.fov || 38, frame: 'world' });
    }, { cu: plan.closeup });
    await page.waitForTimeout(300);

    // Also unfreeze and drive live for 1.8s at s=1300 and s=4000 to see if live driving triggers any link
    if (cid === 'miami') {
      for (const ds of [1250, 3950, 5200]) {
        await page.evaluate((s) => {
          window.__linkDiag.step = `live_drive_${s}`;
          const d = window.__drive;
          d.view.setFreeCam(null);
          d.world.body.place(s, 0, 55);
          d.view.event({ type: 'reset' });
          d.view.setCamera('chase');
          d.freeze = false;
        }, ds);
        await page.waitForTimeout(900);
      }
      await page.evaluate(() => { window.__drive.freeze = true; });
    }

    const diag = await page.evaluate(() => ({
      totalLinks: window.__linkDiag.totalLinks,
      postReadyLinks: window.__linkDiag.postReadyLinks,
      events: window.__linkDiag.events,
    }));
    report.repros[cid] = diag;
    console.log(`  -> ${cid}: totalLinks=${diag.totalLinks} postReadyLinks=${diag.postReadyLinks}`);
    for (const ev of diag.events) {
      console.log(`     [LINK @ ${ev.step}] stack=${ev.stack.split('\n').slice(0, 5).join(' | ')}`);
      for (const sh of ev.shaders) {
        console.log(`       (${sh.kind} len=${sh.len}) custom=${JSON.stringify(sh.customLines.slice(0, 8))} uniforms=${JSON.stringify(sh.uniforms.slice(0, 8))}`);
      }
    }
  }
  await ctx.close();

  // 2. Refresh updated Heritage (Monza) row in pit_skins_4way.jpg
  console.log('[heritage] Re-capturing updated Monza Heritage shots...');
  {
    const { ctx: hctx, page: hpage } = await newContext(1280, 720);
    await hpage.goto(`${baseUrl}drive.html?go=1&mute=1&capture=1&circuit=monza&mode=trial&auto=1&quality=high`, {
      waitUntil: 'domcontentloaded', timeout: 60000,
    });
    await waitDriveReady(hpage);
    const monzaShots = [
      { fn: 'heritage_0_monza.jpg', mode: 'pit', camS: -35, camOff: -17, camY: 11.5, lookS: 10, lookOff: 16, lookY: 9.0, fov: 44 },
      { fn: 'heritage_1_monza.jpg', mode: 'chase', sOff: -85 },
      { fn: 'heritage_2_monza.jpg', mode: 'pit', camS: -138, camOff: -14, camY: 8.5, lookS: -85, lookOff: 14, lookY: 7.5, fov: 44 },
    ];
    for (const sh of monzaShots) {
      await hpage.evaluate((sh) => {
        const d = window.__drive;
        const p = d.view.track.path;
        const L = p.length;
        d.freeze = true;
        if (sh.mode === 'chase') {
          d.view.setFreeCam(null);
          d.world.body.place(((sh.sOff % L) + L) % L, 0, 56);
          d.view.event({ type: 'reset' });
          d.view.setCamera('chase');
        } else {
          const e0 = p.edge(0);
          const side = (e0 && e0.pitWallD != null) ? (e0.pitWallD >= 0 ? 1 : -1) : 1;
          const sCam = ((sh.camS % L) + L) % L;
          const sLook = ((sh.lookS % L) + L) % L;
          const eC = p.edge(sCam), eL = p.edge(sLook);
          const pC = p.toWorld(sCam, side * ((side > 0 ? eC.wallL : eC.wallR) + sh.camOff));
          const pL = p.toWorld(sLook, side * ((side > 0 ? eL.wallL : eL.wallR) + sh.lookOff));
          d.view.setFreeCam({ pos: [pC.x, pC.y + sh.camY, pC.z], look: [pL.x, pL.y + sh.lookY, pL.z], fov: sh.fov, frame: 'world' });
        }
      }, sh);
      await hpage.waitForTimeout(260);
      await hpage.screenshot({ path: path.join(RAW, sh.fn), type: 'jpeg', quality: 92 });
    }
    await hctx.close();
  }

  // 3. Livery Garage regression check (Ferrari + McLaren, skin == null)
  console.log('[livery] Capturing Ferrari & McLaren Livery Garage...');
  for (const tid of ['ferrari', 'mclaren']) {
    const { ctx: lctx, page: lpage } = await newContext(1280, 720);
    const errs = [];
    lpage.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    lpage.on('pageerror', (e) => errs.push(String(e)));
    await lpage.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await lpage.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
    await lpage.evaluate((teamId) => {
      window.__game.career.create({ teamId, name: 'Skin Check' });
      window.__shell.nav('livery');
    }, tid);
    await lpage.waitForFunction(() => document.getElementById('app')?.dataset.screen === 'livery', null, { timeout: 15000 });
    await lpage.waitForSelector('.livery-sw-main button', { timeout: 15000 });
    await lpage.locator('.livery-sw-main button', { hasText: /^Garage$/i }).first().click();
    await lpage.waitForFunction(() => {
      const cvs = [...document.querySelectorAll('.livery-hero canvas')].filter((c) => !c.hidden && c.width > 100 && c.height > 100);
      for (const c of cvs) {
        try {
          const ctx2d = c.getContext('2d');
          if (!ctx2d) continue;
          const d = ctx2d.getImageData(Math.floor(c.width * 0.25), Math.floor(c.height * 0.25), Math.floor(c.width * 0.5), Math.floor(c.height * 0.5)).data;
          let sum = 0;
          for (let i = 0; i < d.length; i += 64) sum += d[i] + d[i + 1] + d[i + 2];
          if (sum / Math.max(1, (d.length / 64) * 3) > 28) return true;
        } catch (_) {}
      }
      return false;
    }, null, { timeout: 30000 });
    await lpage.waitForTimeout(700);
    const p = path.join(RAW, `livery_${tid}.jpg`);
    await lpage.screenshot({ path: p, type: 'jpeg', quality: 90 });
    report.liveryGarage[tid] = { path: p, errs };
    console.log(`  -> livery_${tid}: errs=${errs.length}`);
    await lctx.close();
  }

  fs.writeFileSync(path.join(OUT, 'pit_skins_repro.json'), JSON.stringify(report, null, 2));

  // Compose compact 2-panel Livery Garage sheet AND update Heritage row in pit_skins_4way.jpg
  const py = `
import glob, os
from PIL import Image, ImageDraw, ImageFont

raw_new = ${JSON.stringify(RAW)}
out_dir = ${JSON.stringify(OUT)}

# 1. Livery Garage 2-panel check sheet
im_f = Image.open(os.path.join(raw_new, "livery_ferrari.jpg")).convert("RGB").resize((800, 450), Image.Resampling.LANCZOS)
im_m = Image.open(os.path.join(raw_new, "livery_mclaren.jpg")).convert("RGB").resize((800, 450), Image.Resampling.LANCZOS)
sheet = Image.new("RGB", (1630, 500), (16, 18, 22))
draw = ImageDraw.Draw(sheet)
try:
    font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 16)
except Exception:
    font = ImageFont.load_default()
draw.text((10, 12), "LIVERY GARAGE REGRESSION CHECK (skin == null — Ferrari & McLaren)", fill=(235, 240, 248), font=font)
sheet.paste(im_f, (10, 42))
sheet.paste(im_m, (820, 42))
sheet.save(os.path.join(out_dir, "pit_skins_garage_check.jpg"), "JPEG", quality=88, optimize=True)

# 2. Update Heritage row inside pit_skins_4way.jpg using existing pit_skins_raw_* + updated monza shots
prev_dirs = sorted(glob.glob("/tmp/pit_skins_raw_*"))
if prev_dirs:
    prev = prev_dirs[-1]
    files = [
      ("modern",   "Shanghai Day — Pit Garages & Airfoil Wing",       os.path.join(prev, "modern_0_shanghai.jpg")),
      ("modern",   "Shanghai Day — Driven Chase Pit Straight",        os.path.join(prev, "modern_1_shanghai.jpg")),
      ("modern",   "Shanghai Day — End Bay & Race Control",           os.path.join(prev, "modern_2_shanghai.jpg")),
      ("gulf",     "Yas Marina Dusk — Pit Garages & Tensile Sails",   os.path.join(prev, "gulf_0_yas-marina.jpg")),
      ("gulf",     "Yas Marina Dusk — Driven Chase Pit Straight",     os.path.join(prev, "gulf_1_yas-marina.jpg")),
      ("gulf",     "Sakhir Night — Tensile Sails & Warm Uplight",     os.path.join(prev, "gulf_2_sakhir.jpg")),
      ("heritage", "Monza Day — Pit Garages & Mansard Pavilion",      os.path.join(raw_new, "heritage_0_monza.jpg")),
      ("heritage", "Monza Day — Driven Chase Pit Straight",           os.path.join(raw_new, "heritage_1_monza.jpg")),
      ("heritage", "Monza Day — Gable End Bay & Race Control",        os.path.join(raw_new, "heritage_2_monza.jpg")),
      ("coastal",  "Miami Day — Pit Garages & Sculpted Wave Canopy",  os.path.join(prev, "coastal_0_miami.jpg")),
      ("coastal",  "Miami Day — Driven Chase Pit Straight",           os.path.join(prev, "coastal_1_miami.jpg")),
      ("coastal",  "Marina Bay Night — Wave Canopy & Aqua Ribbon",    os.path.join(prev, "coastal_2_marina-bay.jpg")),
    ]
    cw, ch, pad, cap_h, hdr_h = 640, 360, 10, 26, 48
    canvas = Image.new("RGB", (3 * cw + 4 * pad, hdr_h + 4 * (ch + cap_h + pad) + pad), (16, 18, 22))
    d2 = ImageDraw.Draw(canvas)
    try:
        fh = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 20)
        fc = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 13)
    except Exception:
        fh = fc = ImageFont.load_default()
    d2.text((pad, 12), "REGIONAL PIT-BUILDING SKINS (4 Skins x 3 Angles: Close-Up / Driven Chase / End Bay or Night)", fill=(235, 240, 248), font=fh)
    for idx, (skin, label, fp) in enumerate(files):
        r, c = divmod(idx, 3)
        x = pad + c * (cw + pad)
        y = hdr_h + r * (ch + cap_h + pad)
        im = Image.open(fp).convert("RGB").resize((cw, ch), Image.Resampling.LANCZOS)
        canvas.paste(im, (x, y + cap_h))
        d2.rectangle([x, y, x + cw, y + cap_h], fill=(28, 32, 40))
        d2.text((x + 6, y + 5), f"[{skin.upper()}] {label}", fill=(230, 236, 245), font=fc)
    canvas.save(os.path.join(out_dir, "pit_skins_4way.jpg"), "JPEG", quality=86, optimize=True)
    print("Refreshed pit_skins_4way.jpg + pit_skins_garage_check.jpg")
`;
  execSync('python3 -', { input: py, stdio: 'inherit' });
} finally {
  await browser.close();
  server.close();
}
