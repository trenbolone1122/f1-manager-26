// Dev tool: opens any page of the project in GPU Chrome (Playwright) and saves screenshots.
// node tools/shoot.mjs --url "dev/look.html?sky=dusk" --out out/look/a --shots shots.json [--size 1920x1080] [--ready "window.__ready"] [--timeout 90]
//   shots.json: [{ "name": "wide", "js": "window.__dev.cam([4,1.2,3],[0,0.5,0])", "wait": 600 }, ...]   (js and wait optional)
//   without --shots one screenshot "page.png" is taken once the page is ready.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = path.resolve(arg('out', 'out/shoot')); fs.mkdirSync(OUT, { recursive: true });
const [W, H] = arg('size', '1920x1080').split('x').map(Number);
const shotFile = arg('shots', ''), shots = shotFile ? JSON.parse(fs.readFileSync(shotFile, 'utf8')) : [{ name: 'page' }];
const ready = arg('ready', 'window.__ready === true'), timeout = +arg('timeout', '90');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.json': 'application/json', '.woff2': 'font/woff2', '.glb': 'model/gltf-binary', '.hdr': 'application/octet-stream', '.ktx2': 'image/ktx2', '.wasm': 'application/wasm', '.bin': 'application/octet-stream', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav' };
const server = http.createServer((req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0]), f = path.join(ROOT, p === '/' ? 'drive.html' : p);
  if (!f.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  fs.readFile(f, (e, data) => { if (e) { res.writeHead(404); return res.end('not found'); } res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' }); res.end(data); });
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
let chromium;
try { ({ chromium } = await import('playwright-core')); }
catch (e) { const g = execSync('npm root -g').toString().trim(); ({ chromium } = createRequire(g + '/')('playwright-core')); }
// NVIDIA GPU through ANGLE's OpenGL (EGL) backend (the Vulkan backend crashes the GPU process with shadow maps on the render pod)
const FLAGS = (process.env.CHROME_FLAGS || '--use-angle=gl-egl --ignore-gpu-blocklist --enable-gpu-rasterization').split(' ').concat(['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--hide-scrollbars']);
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: FLAGS });
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
const log = [];
page.on('console', m => { const t = m.type(); if (t === 'error' || t === 'warning' || /^\[/.test(m.text())) log.push(`[${t}] ${m.text()}`.slice(0, 1500)); });
page.on('pageerror', e => log.push('[pageerror] ' + String(e && e.stack || e).slice(0, 2000)));
page.on('requestfailed', r => log.push('[requestfailed] ' + r.url().slice(0, 200) + ' ' + (r.failure() ? r.failure().errorText : '')));
const url = `http://127.0.0.1:${server.address().port}/${arg('url', 'drive.html').replace(/^\//, '')}`;
const t0 = Date.now();
await page.goto(url, { waitUntil: 'domcontentloaded' });
let ok = false;
for (let k = 0; k < timeout * 4; k++) { try { if (await page.evaluate(ready)) { ok = true; break; } } catch (e) { /* page still loading */ } await page.waitForTimeout(250); }
const result = { url, ready: ok, readyMs: Date.now() - t0, shots: [] };
for (const s of shots) {
  let info = null;
  if (s.js) { try { info = await page.evaluate(s.js); } catch (e) { log.push('[shot js] ' + s.name + ': ' + String(e).slice(0, 600)); } }
  await page.waitForTimeout(s.wait == null ? 500 : s.wait);
  const file = path.join(OUT, (s.name || 'shot') + '.png');
  await page.screenshot({ path: file, type: 'png' });
  let stats = null; try { stats = await page.evaluate('window.__stats ? window.__stats() : null'); } catch (e) { /* optional */ }
  result.shots.push({ name: s.name, file: path.basename(file), info: info === undefined ? null : info, stats });
  console.log('shot', s.name, stats ? JSON.stringify(stats).slice(0, 260) : '');
}
result.log = log;
fs.writeFileSync(path.join(OUT, 'result.json'), JSON.stringify(result, null, 1));
console.log('ready', ok, 'in', result.readyMs, 'ms; log lines:', log.length);
for (const l of log.slice(0, 40)) console.log('  ' + l.slice(0, 400));
await browser.close(); server.close();
