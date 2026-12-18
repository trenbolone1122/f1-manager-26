// Batched verification for:
//   1. Miami post-ready shader link repro (exact stack + GLSL shader signature + renderer program info)
//   2. 4 Regional Pit-Building Skins (modern, gulf, heritage, coastal) day/dusk/night visual sheet
//   3. Livery Garage regression check (skin == null untouched)
//
// Usage on GPU pod:
//   tools/pod.sh run prop_modeler "node tools/pit-skins-verify.mjs"
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = path.resolve(ROOT, 'out/prop_modeler');
const RAW = `/tmp/pit_skins_raw_${Date.now()}`;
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

async function newContext() {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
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
    const diag = {
      phase: 'boot',
      step: 'boot',
      totalLinks: 0,
      postReadyLinks: 0,
      events: [],
    };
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
        if (diag.events.length < 12) {
          const shs = progShaders.get(prog) || [];
          const summaries = shs.map((sh) => {
            const src = shaderSources.get(sh) || '';
            const isFrag = src.includes('gl_FragColor') || src.includes('pc_fragColor') || src.includes('out highp vec4');
            const defines = (src.match(/^#define\s+[^\n]+/gm) || []).slice(0, 28);
            const uniforms = (src.match(/^uniform\s+[^\n;]+/gm) || [])
              .filter((u) => !/^uniform\s+(mat4|mat3|vec3\s+cameraPosition|bool\s+isOrthographic)/.test(u))
              .slice(0, 24);
            const markers = [];
            for (const kw of [
              'uSkinClad', 'vGarLPos', 'vKitCell', 'uKitTime', 'uWet', 'uNight',
              'USE_INSTANCING', 'USE_MAP', 'USE_ALPHAMAP', 'USE_COLOR', 'USE_BUMPMAP',
              'USE_NORMALMAP', 'USE_ROUGHNESSMAP', 'USE_SHADOWMAP', 'DOUBLE_SIDED',
              'MeshBasicMaterial', 'MeshStandardMaterial', 'MeshPhysicalMaterial', 'MeshLambertMaterial',
              'MeshDepthMaterial', 'MeshDistanceMaterial', 'ShaderMaterial', 'RawShaderMaterial',
              'PointsMaterial', 'SpriteMaterial', 'LineBasicMaterial', 'ShadowMaterial',
              'vWorldPos', 'uRain', 'uCloud', 'uSunDir', 'uWind', 'uLeaf', 'uTree', 'uFoliage',
              'uMarquee', 'uLed', 'uWater', 'uCrowd', 'uTyre', 'uCar', 'uSpark', 'uDust',
              'depthPacking', 'RGBA_DEPTH_PACKING', 'USE_FOG', 'USE_ENVMAP',
            ]) {
              if (src.includes(kw)) markers.push(kw);
            }
            const firstLines = src.split('\n').slice(0, 12).join('\n');
            return {
              kind: isFrag ? 'frag' : 'vert',
              len: src.length,
              markers,
              defines: defines.slice(0, 16),
              uniforms: uniforms.slice(0, 14),
              head: firstLines.slice(0, 320),
            };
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

function attachErrors(page) {
  const errs = [];
  const onCon = (m) => { if (m.type() === 'error') errs.push(`console: ${m.text()}`); };
  const onPage = (e) => errs.push(`pageerror: ${e.message || e}`);
  const onResp = (r) => {
    if (r.status() >= 400 && !r.url().endsWith('/favicon.ico') && !r.url().includes('fonts.g')) {
      errs.push(`http ${r.status()}: ${r.url()}`);
    }
  };
  page.on('console', onCon);
  page.on('pageerror', onPage);
  page.on('response', onResp);
  return {
    errs,
    detach() {
      page.off('console', onCon);
      page.off('pageerror', onPage);
      page.off('response', onResp);
    },
  };
}

async function waitDriveReady(page) {
  await page.waitForFunction(
    () => window.__drive && window.__drive.running && window.__drive.view && window.__drive.view.track,
    null,
    { timeout: 60000 },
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
    if (window.__linkDiag) {
      window.__linkDiag.phase = 'ready';
      window.__linkDiag.step = 'ready';
    }
  });
  await page.waitForTimeout(150);
}

const report = {
  miamiPostLinkRepro: null,
  pitSkins: [],
  liveryGarageCheck: null,
};

try {
  // =========================================================================
  // 1. MIAMI POST-READY SHADER LINK REPRO (exact census sequence + full lap)
  // =========================================================================
  console.log('[1/3] Running Miami post-ready shader link repro...');
  {
    const { ctx, page } = await newContext();
    const errCol = attachErrors(page);
    await page.goto(`${baseUrl}drive.html?go=1&mute=1&capture=1&circuit=miami&mode=trial&auto=1&quality=high`, {
      waitUntil: 'domcontentloaded', timeout: 60000,
    });
    await waitDriveReady(page);

    const steps = [
      { name: 'chase_pit_5337', mode: 'chase', s: 5337 },
      { name: 'chase_marina_1320', mode: 'chase', s: 1320 },
      { name: 'chase_stadium_4040', mode: 'chase', s: 4040 },
      { name: 'closeup_stadium_4040', mode: 'closeup', fromS: 4040, elev: 20, lookAheadS: 4180, lookElev: 16 },
      { name: 'chase_s_600', mode: 'chase', s: 600 },
      { name: 'chase_s_2100', mode: 'chase', s: 2100 },
      { name: 'chase_s_2800', mode: 'chase', s: 2800 },
      { name: 'chase_s_3400', mode: 'chase', s: 3400 },
      { name: 'chase_s_4700', mode: 'chase', s: 4700 },
      { name: 'cockpit_pit', mode: 'cockpit', s: 5337 },
    ];
    const stepCounts = [];
    for (const st of steps) {
      const before = await page.evaluate((name) => {
        window.__linkDiag.step = name;
        return window.__linkDiag.postReadyLinks;
      }, st.name);
      await page.evaluate((st) => {
        const d = window.__drive;
        const tr = d.view.track;
        const L = tr.path.length;
        d.freeze = true;
        if (st.mode === 'chase' || st.mode === 'cockpit') {
          const s = ((st.s % L) + L) % L;
          d.view.setFreeCam(null);
          d.world.body.place(s, 0, 56);
          d.view.event({ type: 'reset' });
          d.view.setCamera(st.mode);
        } else if (st.mode === 'closeup') {
          const s = ((st.fromS % L) + L) % L;
          const p = tr.path.toWorld(s, 0);
          const ls = ((st.lookAheadS % L) + L) % L;
          const lp = tr.path.toWorld(ls, 0);
          d.view.setFreeCam({ pos: [p.x, p.y + st.elev, p.z], look: [lp.x, lp.y + st.lookElev, lp.z], fov: 38, frame: 'world' });
        }
      }, st);
      await page.waitForTimeout(300);
      const after = await page.evaluate(() => window.__linkDiag.postReadyLinks);
      stepCounts.push({ step: st.name, delta: after - before, totalPost: after });
    }
    const diag = await page.evaluate(() => {
      const r = window.__drive && window.__drive.view && window.__drive.view.renderer;
      const progs = r && r.info && r.info.programs ? r.info.programs.map((p) => ({
        name: p.name,
        id: p.id,
        usedTimes: p.usedTimes,
      })) : [];
      return {
        ...window.__linkDiag,
        programCount: progs.length,
        lastPrograms: progs.slice(-8),
      };
    });
    errCol.detach();
    report.miamiPostLinkRepro = {
      totalLinks: diag.totalLinks,
      postReadyLinks: diag.postReadyLinks,
      programCount: diag.programCount,
      stepCounts,
      events: diag.events,
      lastPrograms: diag.lastPrograms,
      errs: errCol.errs,
    };
    console.log(`  Miami repro: totalLinks=${diag.totalLinks} postReadyLinks=${diag.postReadyLinks} progs=${diag.programCount} errs=${errCol.errs.length}`);
    for (const ev of diag.events) {
      console.log(`    [postLink @ ${ev.step}] shaders=${JSON.stringify(ev.shaders.map((s) => ({ kind: s.kind, markers: s.markers })))}`);
      console.log(`    stack:\n${ev.stack}`);
    }
    await ctx.close();
  }

  // =========================================================================
  // 2. 4 REGIONAL PIT-BUILDING SKINS (modern, gulf, heritage, coastal)
  // =========================================================================
  console.log('[2/3] Capturing 4 Regional Pit-Building Skins...');
  const skinConfigs = [
    {
      skin: 'modern',
      title: 'MODERN (Wing / Titanium)',
      shots: [
        { cid: 'shanghai', label: 'Shanghai Day — Pit Garages & Airfoil Wing', mode: 'pit', camS: -35, camOff: -17, camY: 11.5, lookS: 10, lookOff: 16, lookY: 9.0, fov: 44 },
        { cid: 'shanghai', label: 'Shanghai Day — Driven Chase Pit Straight', mode: 'chase', sOff: -85 },
        { cid: 'shanghai', label: 'Shanghai Day — End Bay & Race Control', mode: 'pit', camS: -138, camOff: -14, camY: 8.5, lookS: -85, lookOff: 14, lookY: 7.5, fov: 44 },
      ],
    },
    {
      skin: 'gulf',
      title: 'GULF (Tensile Sails / Travertine & Gold)',
      shots: [
        { cid: 'yas-marina', label: 'Yas Marina Dusk — Pit Garages & Tensile Sails', mode: 'pit', camS: -35, camOff: -17, camY: 11.5, lookS: 10, lookOff: 16, lookY: 9.0, fov: 44 },
        { cid: 'yas-marina', label: 'Yas Marina Dusk — Driven Chase Pit Straight', mode: 'chase', sOff: -85 },
        { cid: 'sakhir', label: 'Sakhir Night — Tensile Sails & Warm Uplight', mode: 'pit', camS: -40, camOff: -17, camY: 11.0, lookS: 15, lookOff: 15, lookY: 9.5, fov: 44 },
      ],
    },
    {
      skin: 'heritage',
      title: 'HERITAGE (Mansard Pavilion / Sandstone & Forest)',
      shots: [
        { cid: 'monza', label: 'Monza Day — Pit Garages & Mansard Pavilion', mode: 'pit', camS: -35, camOff: -17, camY: 11.5, lookS: 10, lookOff: 16, lookY: 9.0, fov: 44 },
        { cid: 'monza', label: 'Monza Day — Driven Chase Pit Straight', mode: 'chase', sOff: -85 },
        { cid: 'monza', label: 'Monza Day — Gable End Bay & Race Control', mode: 'pit', camS: -138, camOff: -14, camY: 8.5, lookS: -85, lookOff: 14, lookY: 7.5, fov: 44 },
      ],
    },
    {
      skin: 'coastal',
      title: 'COASTAL (Wave Canopy / Pearl White & Navy-Cyan)',
      shots: [
        { cid: 'miami', label: 'Miami Day — Pit Garages & Sculpted Wave Canopy', mode: 'pit', camS: -35, camOff: -17, camY: 11.5, lookS: 10, lookOff: 16, lookY: 9.0, fov: 44 },
        { cid: 'miami', label: 'Miami Day — Driven Chase Pit Straight', mode: 'chase', sOff: -85 },
        { cid: 'marina-bay', label: 'Marina Bay Night — Wave Canopy & Aqua Ribbon', mode: 'pit', camS: -40, camOff: -17, camY: 11.0, lookS: 15, lookOff: 15, lookY: 9.5, fov: 44 },
      ],
    },
  ];

  {
    const { ctx, page } = await newContext();
    let loadedCid = null;
    for (const grp of skinConfigs) {
      for (let i = 0; i < grp.shots.length; i++) {
        const sh = grp.shots[i];
        let errs = [];
        if (loadedCid !== sh.cid) {
          const errCol = attachErrors(page);
          await page.goto(`${baseUrl}drive.html?go=1&mute=1&capture=1&circuit=${sh.cid}&mode=trial&auto=1&quality=high`, {
            waitUntil: 'domcontentloaded', timeout: 60000,
          });
          await waitDriveReady(page);
          errs = errCol.errs.slice();
          errCol.detach();
          loadedCid = sh.cid;
        }
        await page.evaluate((sh) => {
          const d = window.__drive;
          const tr = d.view.track;
          const p = tr.path;
          const L = p.length;
          d.freeze = true;
          if (sh.mode === 'chase') {
            const s = ((sh.sOff % L) + L) % L;
            d.view.setFreeCam(null);
            d.world.body.place(s, 0, 56);
            d.view.event({ type: 'reset' });
            d.view.setCamera('chase');
          } else {
            const e0 = p.edge(0);
            const side = (e0 && e0.pitWallD != null) ? (e0.pitWallD >= 0 ? 1 : -1) : 1;
            const sCam = ((sh.camS % L) + L) % L;
            const sLook = ((sh.lookS % L) + L) % L;
            const eC = p.edge(sCam), eL = p.edge(sLook);
            const wC = side > 0 ? eC.wallL : eC.wallR;
            const wL = side > 0 ? eL.wallL : eL.wallR;
            const pC = p.toWorld(sCam, side * (wC + sh.camOff));
            const pL = p.toWorld(sLook, side * (wL + sh.lookOff));
            d.view.setFreeCam({
              pos: [pC.x, pC.y + sh.camY, pC.z],
              look: [pL.x, pL.y + sh.lookY, pL.z],
              fov: sh.fov || 44,
              frame: 'world',
            });
          }
        }, sh);
        await page.waitForTimeout(280);
        const st = await page.evaluate(() => {
          const s = window.__drive.view.stats();
          return {
            calls: s.calls,
            tris: s.triangles,
            postLinks: window.__linkDiag ? window.__linkDiag.postReadyLinks : -1,
          };
        });
        const imgPath = path.join(RAW, `${grp.skin}_${i}_${sh.cid}.jpg`);
        await page.screenshot({ path: imgPath, type: 'jpeg', quality: 92 });
        report.pitSkins.push({
          skin: grp.skin,
          title: grp.title,
          cid: sh.cid,
          label: sh.label,
          path: imgPath,
          stats: st,
          errs,
        });
        console.log(`  [${grp.skin}] ${sh.label}: ${st.calls}c / ${Math.round(st.tris / 1000)}kt postLinks=${st.postLinks} errs=${errs.length}`);
      }
    }
    await ctx.close();
  }

  // =========================================================================
  // 3. LIVERY GARAGE REGRESSION CHECK (Ferrari Garage view, skin == null)
  // =========================================================================
  console.log('[3/3] Checking Livery Garage view (skin == null unchanged)...');
  {
    const { ctx, page } = await newContext();
    const errCol = attachErrors(page);
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
    await page.evaluate(() => {
      window.__game.career.create({ teamId: 'ferrari', name: 'Skin Check' });
      window.__shell.nav('livery');
    });
    await page.waitForFunction(() => document.querySelector('.screen[data-screen="livery"]:not([hidden])'), null, { timeout: 20000 });
    await page.waitForSelector('.livery-sw-main button', { timeout: 15000 });
    await page.locator('.livery-sw-main button', { hasText: /^Garage$/i }).first().click();
    await page.waitForFunction(() => {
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
    await page.waitForTimeout(700);
    const garPath = path.join(OUT, 'pit_skins_garage_check.jpg');
    await page.screenshot({ path: garPath, type: 'jpeg', quality: 88 });
    errCol.detach();
    report.liveryGarageCheck = { path: garPath, errs: errCol.errs };
    console.log(`  Livery Garage check saved -> ${garPath} (errs=${errCol.errs.length})`);
    await ctx.close();
  }

  // Write JSON summary
  const jsonPath = path.join(OUT, 'pit_skins_verify.json');
  fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2));

  // Compose compact 4x3 JPEG comparison sheet right on the pod (4 rows = 4 skins, 3 cols = angles)
  const pyCode = `
import json
from PIL import Image, ImageDraw, ImageFont

with open(${JSON.stringify(jsonPath)}) as f:
    data = json.load(f)

shots = data["pitSkins"]
cw, ch = 640, 360
pad, cap_h, hdr_h = 10, 26, 48
cols, rows = 3, 4
W = cols * cw + (cols + 1) * pad
H = hdr_h + rows * (ch + cap_h + pad) + pad
canvas = Image.new("RGB", (W, H), (16, 18, 22))
draw = ImageDraw.Draw(canvas)
try:
    font_h = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 20)
    font_c = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 13)
except Exception:
    font_h = font_c = ImageFont.load_default()

draw.text((pad, 12), "REGIONAL PIT-BUILDING SKINS (4 Skins x 3 Angles: Close-Up / Driven Chase / End Bay or Night)", fill=(235, 240, 248), font=font_h)

for idx, sh in enumerate(shots):
    r, c = divmod(idx, cols)
    x = pad + c * (cw + pad)
    y = hdr_h + r * (ch + cap_h + pad)
    im = Image.open(sh["path"]).convert("RGB").resize((cw, ch), Image.Resampling.LANCZOS)
    canvas.paste(im, (x, y + cap_h))
    draw.rectangle([x, y, x + cw, y + cap_h], fill=(28, 32, 40))
    st = sh["stats"]
    txt = f"[{sh['skin'].upper()}] {sh['label']}  ({st['calls']}c/{round(st['tris']/1000)}kt)"
    draw.text((x + 6, y + 5), txt, fill=(230, 236, 245), font=font_c)

out_jpg = ${JSON.stringify(path.join(OUT, 'pit_skins_4way.jpg'))}
canvas.save(out_jpg, "JPEG", quality=86, optimize=True)
print("Saved sheet:", out_jpg)
`;
  execSync('python3 -', { input: pyCode, stdio: 'inherit' });
} finally {
  await browser.close();
  server.close();
}
