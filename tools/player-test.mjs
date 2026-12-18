// Dev tool: plays the drive page the way a player does. Opens the page with no options, uses the menu, presses real
// keys through the browser and prints what the car did. Usage: node tools/player-test.mjs --out out/player [--mode trial|race]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const ROOT = path.resolve(arg('root', path.resolve(path.dirname(new URL(import.meta.url).pathname), '..')));
const OUT = path.resolve(arg('out', 'out/player')); fs.mkdirSync(OUT, { recursive: true });
const MODE = arg('mode', 'trial'), URL0 = arg('url', '');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.json': 'application/json', '.woff2': 'font/woff2', '.glb': 'model/gltf-binary', '.wasm': 'application/wasm', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg' };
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
const log = [];
let external = 0;
if (process.argv.includes('--offline')) await page.route('**/*', r => { const u = r.request().url(); if (/^https?:\/\/(127\.0\.0\.1|localhost)[:/]/.test(u) || /^(data|blob):/.test(u)) return r.continue(); external++; log.push('[external blocked] ' + u.slice(0, 160)); return r.abort(); });
page.on('console', m => { const t = m.type(); if (t === 'error' || t === 'warning') log.push(`[${t}] ${m.text()}`.slice(0, 400)); });
page.on('pageerror', e => log.push('[pageerror] ' + String(e && e.stack || e).slice(0, 600)));
page.on('response', r => { if (r.status() >= 400) log.push('[http ' + r.status() + '] ' + r.url().slice(0, 200)); });
const url = URL0 || `http://127.0.0.1:${server.address().port}/drive.html`;
const t0 = Date.now();
await page.goto(url, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('#dm-go', { timeout: 30000 });
await page.screenshot({ path: path.join(OUT, '00_menu.png') });
await page.selectOption('#dm-mode', MODE);
if (arg('circuit', '')) await page.selectOption('#dm-circuit', arg('circuit', ''));
if (arg('weather', '')) await page.selectOption('#dm-weather', arg('weather', ''));
if (arg('quality', '')) await page.selectOption('#dm-quality', arg('quality', ''));
await page.click('#dm-go');
let started = false;
for (let k = 0; k < 300; k++) {
  const st = await page.evaluate(() => ({ running: !!(window.__drive && window.__drive.running), error: window.__drive && window.__drive.error }));
  if (st.running) { started = true; break; }
  if (st.error) { log.push('[start error] ' + st.error); break; }
  await page.waitForTimeout(500);
}
console.log('menu to running:', started, Date.now() - t0, 'ms');
const read = () => page.evaluate(() => { const d = window.__drive, b = d.world.body, st = d.view.stats(); return { t: +d.world.time.toFixed(2), phase: d.world.phase, kmh: Math.round(b.speed * 3.6), gear: b.gear, s: Math.round(b.s), steer: +(b.steerAngle || 0).toFixed(3), cam: d.view.camera, fps: st.fps, dmg: b.damage != null ? +(+b.damage).toFixed(2) : null, off: b.offTrack != null ? b.offTrack : null, paused: d.paused, auto: d.auto }; });
const steps = [];
const step = async (name, shot) => { const r = await read(); steps.push({ name, ...r }); console.log(name.padEnd(26), JSON.stringify(r)); if (shot) await page.screenshot({ path: path.join(OUT, shot + '.png') }); return r; };
if (started) {
  for (let k = 0; k < 400; k++) { const r = await read(); if (r.phase === 'racing') break; await page.waitForTimeout(100); }
  await step('at go', '01_go');
  await page.keyboard.down('KeyW'); await page.waitForTimeout(1500); await step('throttle 1.5 s');
  await page.waitForTimeout(1500); await step('throttle 3.0 s', '02_throttle');
  await page.keyboard.up('KeyW'); await page.keyboard.down('KeyS'); await page.waitForTimeout(1200); await step('brake 1.2 s', '03_brake');
  await page.keyboard.up('KeyS');
  await page.keyboard.down('KeyA'); await page.waitForTimeout(350); await step('steer left 0.35 s', '04_left'); await page.keyboard.up('KeyA');
  await page.waitForTimeout(500);
  await page.keyboard.down('ArrowRight'); await page.waitForTimeout(350); await step('steer right 0.35 s', '05_right'); await page.keyboard.up('ArrowRight');
  await page.waitForTimeout(500); await step('centred');
  await page.keyboard.press('KeyC'); await page.waitForTimeout(700); await step('camera key once', '06_cam1');
  for (let k = 0; k < 6; k++) { const r = await read(); if (r.cam === 'cockpit') break; await page.keyboard.press('KeyC'); await page.waitForTimeout(500); }
  await page.keyboard.down('ArrowUp'); await page.waitForTimeout(2500); await step('cockpit, throttle 2.5 s', '07_cockpit_drive'); await page.keyboard.up('ArrowUp');
  await page.keyboard.press('Escape'); await page.waitForTimeout(600); await step('pause', '08_pause');
  await page.keyboard.press('Escape'); await page.waitForTimeout(600); await step('resume');
  await page.keyboard.press('KeyR'); await page.waitForTimeout(1500); await step('back on track', '09_reset');
  await page.keyboard.down("KeyW"); await page.waitForTimeout(3000); await step("after reset, throttle 3 s", "10_after_reset"); await page.keyboard.up("KeyW");
  await page.keyboard.press("KeyT"); await page.waitForTimeout(10000); await step("autopilot 10 s", "11_auto");
}
fs.writeFileSync(path.join(OUT, 'result.json'), JSON.stringify({ url, started, steps, log }, null, 1));
console.log('log lines:', log.length); for (const l of [...new Set(log)].slice(0, 25)) console.log('  ' + l);
await browser.close(); server.close();
