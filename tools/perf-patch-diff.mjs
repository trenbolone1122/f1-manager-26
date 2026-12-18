/**
 * Deterministic before/after GPU frame capture for perf_engineer's sky/noise + flora/atlas patch.
 * Captures a Spa view showing sky clouds + dense pine/broadleaf foliage + grass at a fixed pose and frozen time.
 * Usage: node tools/perf-patch-diff.mjs before|after
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

let chromium;
try { ({ chromium } = await import('playwright-core')); }
catch { const g = execSync('npm root -g').toString().trim(); ({ chromium } = createRequire(g + '/')('playwright-core')); }

const tag = process.argv[2] || 'before';
const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'out', 'look_engineer', 'perf-patch');
fs.mkdirSync(OUT_DIR, { recursive: true });

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.json': 'application/json', '.woff2': 'font/woff2', '.glb': 'model/gltf-binary',
  '.hdr': 'application/octet-stream', '.ktx2': 'image/ktx2', '.wasm': 'application/wasm',
  '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.bin': 'application/octet-stream',
};

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  const full = path.join(ROOT, urlPath === '/' ? 'index.html' : urlPath);
  if (!full.startsWith(ROOT) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    res.writeHead(404); res.end('Not found'); return;
  }
  const ext = path.extname(full);
  res.writeHead(200, { 'content-type': MIME[ext] || 'application/octet-stream', 'cache-control': 'no-store' });
  fs.createReadStream(full).pipe(res);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

const FLAGS = (process.env.CHROME_FLAGS || '--use-angle=gl-egl --ignore-gpu-blocklist --enable-gpu-rasterization')
  .split(' ').concat(['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--hide-scrollbars']);
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: FLAGS });

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const driveErrors = [];
  page.on('console', m => { if (m.type() === 'error') driveErrors.push(m.text()); });
  page.on('pageerror', e => driveErrors.push(String(e && e.stack || e)));

  const t0 = Date.now();
  await page.goto(`http://127.0.0.1:${port}/drive.html?circuit=spa&mode=race&driver=leclerc&cam=chase&auto=0&rain=0&go=1&quality=high`, {
    waitUntil: 'domcontentloaded', timeout: 60000,
  });
  for (let k = 0; k < 240; k++) {
    const st = await page.evaluate(() => ({ running: !!(window.__drive && window.__drive.running), err: window.__drive && window.__drive.error }));
    if (st.running) break;
    if (st.err) throw new Error('drive.html start error: ' + st.err);
    await page.waitForTimeout(250);
  }
  const bootMs = Date.now() - t0;

  const info = await page.evaluate(() => {
    const d = window.__drive;
    d.freeze = true;
    d.auto = false;
    if (d.raf) cancelAnimationFrame(d.raf);
    d.raf = 0;
    const w = d.world;
    while (w.phase !== 'racing') w.step(1 / 60, { steer: 0, throttle: 0, brake: 0 });
    w.drain();

    // Hide HUD overlays cleanly
    document.querySelectorAll('body > *:not(canvas):not(#stage):not(#app):not(.stage)').forEach((el) => {
      if (el.tagName !== 'SCRIPT' && el.tagName !== 'STYLE' && !el.querySelector('canvas')) {
        el.style.visibility = 'hidden';
      }
    });

    // Park rivals out of view
    const p = w.path;
    for (let i = 0; i < w.cars.length; i++) {
      const c = w.cars[i];
      if (c.isPlayer) continue;
      const sw = p.wrap(4200 + i * 28);
      const pt = p.at(sw);
      c.s = sw; c.d = (i & 1) ? 2.5 : -2.5;
      c.x = pt.x + pt.nx * c.d; c.y = pt.y; c.z = pt.z + pt.nz * c.d;
      c.h = pt.h; c.yaw = pt.h; c.v = 0; c.speed = 0; c.vx = 0; c.vz = 0;
      c._teleported = true;
    }

    // Place player on Kemmel approach surrounded by dense Spa trees, grass, and sky clouds
    const pt = p.at(1250);
    w.body.s = 1250; w.body.d = 0;
    w.body.x = pt.x; w.body.y = pt.y; w.body.z = pt.z;
    w.body.h = pt.h; w.body.yaw = pt.h;
    w.body.roll = 0; w.body.pitch = 0; w.body.r = 0;
    w.body.v = 0; w.body.vx = 0; w.body.vz = 0;

    d.view.update(1 / 60, { paused: true, ctl: { steer: 0, throttle: 0, brake: 0 } });

    // Lock time/cloud/wind uniforms across the entire scene to exact 0 for deterministic pixel diff
    const zeroUniforms = (u) => {
      if (!u) return;
      for (const k of ['uTime', 'uClock', 'uCloudTime', 'uWindTime', 'time']) {
        if (u[k] && typeof u[k].value === 'number') u[k].value = 0;
      }
    };
    d.view.scene.traverse((o) => {
      const mats = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
      for (const m of mats) {
        if (!m) continue;
        zeroUniforms(m.uniforms);
        if (m.userData?.shader?.uniforms) zeroUniforms(m.userData.shader.uniforms);
        if (m.userData?.floraUniforms) zeroUniforms(m.userData.floraUniforms);
      }
    });

    const g = d.view.player.car.group;
    g.updateMatrixWorld(true);
    const cam = d.view.camera3d;
    // Wide scenic angle showing foreground car, grass, tall Spa forest canopy, and volumetric sky clouds
    const pos = cam.position.clone().set(6.8, 3.0, -10.5).applyMatrix4(g.matrixWorld);
    const tgt = cam.position.clone().set(-10.0, 12.5, 42.0).applyMatrix4(g.matrixWorld);
    cam.fov = 54;
    cam.position.copy(pos);
    cam.lookAt(tgt);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld(true);
    d.view.render();
    d.view.render();
    const st = d.view.stats();
    return { calls: st.calls, programs: st.programs, triangles: st.triangles };
  });

  const outPath = path.join(OUT_DIR, `${tag}.png`);
  await page.screenshot({ path: outPath });
  console.log(`Captured ${tag}: ${outPath} bootMs=${bootMs} stats=${JSON.stringify(info)} driveErrors=${driveErrors.length}`);
  await page.close();

  let indexErrors = [];
  if (tag === 'after') {
    const p2 = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
    p2.on('console', m => { if (m.type() === 'error') indexErrors.push(m.text()); });
    p2.on('pageerror', e => indexErrors.push(String(e && e.stack || e)));
    await p2.goto(`http://127.0.0.1:${port}/index.html`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await p2.waitForTimeout(3000);
    console.log(`index.html errors: ${indexErrors.length}`);
    await p2.close();
  }

  fs.writeFileSync(path.join(OUT_DIR, `${tag}.json`), JSON.stringify({
    tag, bootMs, info, driveErrors, indexErrors,
  }, null, 2));
} finally {
  await browser.close();
  server.close();
}
