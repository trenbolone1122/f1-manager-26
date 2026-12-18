// Dev tool: loads the drive page in GPU Chrome (Playwright) and saves in-engine frames.
// Usage: node tools/capture.mjs --query "circuit=spa&mode=trial&auto=1" --out out/run1 --shots "6:chase,10:cockpit,14:tcam" [--size 1920x1080] [--eval "js"]
//   shots: "seconds:camera[:name[:js]]" comma separated; seconds are session time (world.time).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = path.resolve(arg('out', 'out/run')); fs.mkdirSync(OUT, { recursive: true });
const [W, H] = arg('size', '1920x1080').split('x').map(Number);
const query = arg('query', 'circuit=spa&mode=trial&auto=1');
// --shotfile shots.json: [{ "t": 6, "cam": "chase", "name": "a", "js": "any javascript" }, ...] (use this when the js has commas or colons)
const shotFile = arg('shotfile', '');
const shots = shotFile ? JSON.parse(fs.readFileSync(shotFile, 'utf8')).map(s => ({ t: +s.t || 0, cam: s.cam || '', name: s.name || `${s.cam}-${s.t}`, js: s.js }))
  : arg('shots', '6:chase').split(',').map(s => { const [t, cam, name, js] = s.split(':'); return { t: +t, cam, name: name || `${cam}-${t}`, js }; });
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.json': 'application/json', '.woff2': 'font/woff2', '.glb': 'model/gltf-binary', '.hdr': 'application/octet-stream', '.ktx2': 'image/ktx2', '.wasm': 'application/wasm', '.bin': 'application/octet-stream', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav' };

const server = http.createServer((req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0]), f = path.join(ROOT, p === '/' ? 'drive.html' : p);
  if (!f.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  fs.readFile(f, (e, data) => { if (e) { res.writeHead(404); return res.end('not found'); } res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' }); res.end(data); });
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

let chromium;
try { ({ chromium } = await import('playwright-core')); }
catch (e) { const g = execSync('npm root -g').toString().trim(); ({ chromium } = createRequire(g + '/')('playwright-core')); }
// NVIDIA GPU through ANGLE's OpenGL (EGL) backend. The Vulkan backend segfaults the GPU process on Runpod as soon as a
// shadow-mapped frame is drawn (seen 2026-11-30, RTX A5000, Chrome 156), so it is not used here.
const FLAGS = (process.env.CHROME_FLAGS || '--use-angle=gl-egl --ignore-gpu-blocklist --enable-gpu-rasterization').split(' ').concat(['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--hide-scrollbars']);
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: FLAGS });
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
const log = [];
page.on('console', m => { const t = m.type(); if (t === 'error' || t === 'warning' || /\[drive/.test(m.text())) log.push(`[${t}] ${m.text()}`.slice(0, 1500)); });
page.on('pageerror', e => log.push('[pageerror] ' + String(e && e.stack || e).slice(0, 2000)));
page.on('response', r => { if (r.status() >= 400) log.push('[http ' + r.status() + '] ' + r.url().slice(0, 200)); });
page.on('requestfailed', r => log.push('[requestfailed] ' + r.url().slice(0, 200) + ' ' + (r.failure() ? r.failure().errorText : '')));
const url = `http://127.0.0.1:${port}/drive.html?go=1&mute=1&capture=1&${query}`;
const t0 = Date.now();
await page.goto(url, { waitUntil: 'domcontentloaded' });
let started = false;
for (let k = 0; k < 400; k++) {
  const st = await page.evaluate(() => ({ running: !!(window.__drive && window.__drive.running), error: window.__drive && window.__drive.error, status: (document.querySelector('#dm-status') || {}).textContent }));
  if (st.running) { started = true; break; }
  if (st.error) { log.push('[start error] ' + st.error); break; }
  await page.waitForTimeout(500);
}
const result = { url, startedMs: Date.now() - t0, started, shots: [] };
if (started) {
  result.gl = await page.evaluate(() => { const r = window.__drive.view.renderer, gl = r.getContext(), e = gl.getExtension('WEBGL_debug_renderer_info'); return { renderer: e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER), webgl2: r.capabilities.isWebGL2, maxTex: r.capabilities.maxTextureSize, aniso: r.capabilities.getMaxAnisotropy() }; });
  const pre = arg('eval', ''); if (pre) await page.evaluate(pre);
  for (const s of shots) {
    // t = 0 means "now" (use it for extra angles of a moment held with window.__drive.freeze = true)
    if (s.t > 0) for (let k = 0; k < 2400; k++) { const t = await page.evaluate(() => window.__drive.world ? window.__drive.world.time : 1e9); if (t >= s.t) break; await page.waitForTimeout(50); }
    await page.evaluate(({ cam, js }) => { const d = window.__drive; if (cam && d.view.camera !== cam) d.view.setCamera(cam); if (js) (0, eval)(js); }, s);
    await page.waitForTimeout(s.js ? 900 : 350);
    const file = path.join(OUT, s.name + '.png');
    await page.screenshot({ path: file, type: 'png' });
    const st = await page.evaluate(() => { const d = window.__drive, b = d.world.body; return { stats: d.view.stats(), t: d.world.time, kmh: Math.round(b.speed * 3.6), gear: b.gear, s: Math.round(b.s), lap: d.world.timing.lap, phase: d.world.phase }; });
    result.shots.push({ name: s.name, file: path.basename(file), ...st });
    console.log(`shot ${s.name}: t=${st.t.toFixed(1)}s ${st.kmh} km/h  ${st.stats.fps} fps ${st.stats.frameMs} ms  ${st.stats.calls} calls ${(st.stats.triangles / 1000 | 0)}k tris  cam=${st.stats.camera}${st.stats.nearPass ? '+near' : ''}`);
  }
}
result.log = log;
fs.writeFileSync(path.join(OUT, 'result.json'), JSON.stringify(result, null, 1));
console.log('started', started, 'in', result.startedMs, 'ms;', result.gl ? result.gl.renderer : '', '\nlog lines:', log.length);
for (const l of log.slice(0, 40)) console.log('  ' + l.slice(0, 400));
await browser.close(); server.close();
