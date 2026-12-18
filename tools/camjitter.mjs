// Dev tool: measures how steady a camera is. Runs an autopilot lap segment, samples the camera and the player's car every
// displayed frame and prints frame-to-frame jitter figures. Usage: node tools/camjitter.mjs [--cam chase] [--frames 900] [--query "..."]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const CAM = arg('cam', 'chase'), FRAMES = +arg('frames', 900), T0 = +arg('t0', 6), THROTTLE = +arg('cpu', 1);
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.json': 'application/json', '.woff2': 'font/woff2', '.glb': 'model/gltf-binary', '.wasm': 'application/wasm' };
const server = http.createServer((req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0]), f = path.join(ROOT, p === '/' ? 'drive.html' : p);
  if (!f.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  fs.readFile(f, (e, data) => { if (e) { res.writeHead(404); return res.end('not found'); } res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' }); res.end(data); });
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
let chromium;
try { ({ chromium } = await import('playwright-core')); }
catch (e) { const g = execSync('npm root -g').toString().trim(); ({ chromium } = createRequire(g + '/')('playwright-core')); }
const FLAGS = (process.env.CHROME_FLAGS || '--use-angle=gl-egl --ignore-gpu-blocklist --enable-gpu-rasterization').split(' ').concat(['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--hide-scrollbars']);
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: FLAGS });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
const errs = []; page.on('pageerror', e => errs.push(String(e).slice(0, 300)));
const query = arg('query', `circuit=spa&mode=trial&auto=1&go=1&mute=1&hud=0&cam=${CAM}`);
await page.goto(`http://127.0.0.1:${server.address().port}/drive.html?${query}`, { waitUntil: 'domcontentloaded' });
for (let k = 0; k < 300; k++) { if (await page.evaluate(() => !!(window.__drive && window.__drive.running))) break; await page.waitForTimeout(500); }
for (let k = 0; k < 600; k++) { if (await page.evaluate(() => window.__drive.world.time) >= T0) break; await page.waitForTimeout(100); }
if (THROTTLE > 1) { const cdp = await page.context().newCDPSession(page); await cdp.send('Emulation.setCPUThrottlingRate', { rate: THROTTLE }); }
const S = await page.evaluate((N) => new Promise(done => {
  const d = window.__drive, cam = d.view.camera3 || d.view.cameraObject || (d.view.renderer && null);
  const out = []; let last = performance.now();
  const c = d.view.getCamera ? d.view.getCamera() : null;
  function f(now) {
    const b = d.world.body, k = c || d.view.cam || null;
    const g = d.view.playerGroup ? d.view.playerGroup() : null;
    const camObj = k; const e = camObj ? camObj.matrixWorld.elements : null;
    out.push({ dt: now - last, cx: e ? e[12] : 0, cy: e ? e[13] : 0, cz: e ? e[14] : 0,
      // camera right vector (x axis) and forward (-z axis) in world space
      rx: e ? e[0] : 0, ry: e ? e[1] : 0, rz: e ? e[2] : 0, fx: e ? -e[8] : 0, fy: e ? -e[9] : 0, fz: e ? -e[10] : 0,
      px: g ? g.position.x : b.x, py: g ? g.position.y : b.y, pz: g ? g.position.z : b.z, v: b.speed, fov: camObj ? camObj.fov : 0 });
    last = now;
    if (out.length < N) requestAnimationFrame(f); else done(out);
  }
  requestAnimationFrame(f);
}), FRAMES);
const rms = a => Math.sqrt(a.reduce((s, x) => s + x * x, 0) / Math.max(1, a.length));
const p95 = a => { const s = a.map(Math.abs).sort((x, y) => x - y); return s[Math.floor(s.length * 0.95)] || 0; };
const d2 = a => a.slice(2).map((x, i) => x - 2 * a[i + 1] + a[i]);   // second difference: what the eye reads as shake
const dist = S.map(s => Math.hypot(s.cx - s.px, s.cz - s.pz));
const roll = S.map(s => Math.asin(Math.max(-1, Math.min(1, s.ry))) * 57.2958);
const yaw = S.map(s => Math.atan2(s.fx, s.fz) * 57.2958), pitch = S.map(s => Math.asin(Math.max(-1, Math.min(1, s.fy))) * 57.2958);
const unwrap = a => { const o = [a[0]]; for (let i = 1; i < a.length; i++) { let d = a[i] - a[i - 1]; d -= 360 * Math.round(d / 360); o.push(o[i - 1] + d); } return o; };
// where the car sits in the picture: bearing of the car from the camera's forward axis, in degrees (horizontal and vertical)
const carH = S.map(s => { const dx = s.px - s.cx, dy = s.py - s.cy, dz = s.pz - s.cz; const r = dx * s.rx + dy * s.ry + dz * s.rz, f = dx * s.fx + dy * s.fy + dz * s.fz; return Math.atan2(r, f) * 57.2958; });
// how evenly the world moves past: car travel per displayed frame against speed times a steady frame time
const step = S.slice(1).map((s, i) => Math.hypot(s.px - S[i].px, s.pz - S[i].pz)), mdt = S.reduce((a, s) => a + s.dt, 0) / S.length / 1000;
const judder = step.map((m, i) => (m - S[i + 1].v * mdt) / Math.max(1, S[i + 1].v * mdt) * 100).filter((x, i) => S[i + 1].v > 15);
const dts = S.map(s => s.dt);
const res = { cam: CAM, frames: S.length, cpuThrottle: THROTTLE, meanDtMs: +(mdt * 1000).toFixed(2), dtP95: +p95(dts).toFixed(1), dtMax: +Math.max(...dts).toFixed(1),
  speedKmh: [Math.round(Math.min(...S.map(s => s.v)) * 3.6), Math.round(Math.max(...S.map(s => s.v)) * 3.6)],
  shake: { distCm_rms: +(rms(d2(dist)) * 100).toFixed(2), distCm_p95: +(p95(d2(dist)) * 100).toFixed(2), rollDeg_rms: +rms(d2(roll)).toFixed(4), rollDeg_p95: +p95(d2(roll)).toFixed(4),
    yawDeg_rms: +rms(d2(unwrap(yaw))).toFixed(4), yawDeg_p95: +p95(d2(unwrap(yaw))).toFixed(4), pitchDeg_rms: +rms(d2(pitch)).toFixed(4), pitchDeg_p95: +p95(d2(pitch)).toFixed(4),
    carInFrameDeg_rms: +rms(d2(carH)).toFixed(4), carInFrameDeg_p95: +p95(d2(carH)).toFixed(4), camHeightCm_rms: +(rms(d2(S.map(s => s.cy))) * 100).toFixed(2) },
  worldJudderPct: { rms: +rms(judder).toFixed(2), p95: +p95(judder).toFixed(2) }, errors: errs.length };
console.log(JSON.stringify(res, null, 1));
const out = arg('out', ''); if (out) { fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true }); fs.writeFileSync(path.resolve(out), JSON.stringify({ res, samples: S })); }
await browser.close(); server.close();
