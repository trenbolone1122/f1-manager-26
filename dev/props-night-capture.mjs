// Batched GPU verification for night catch-fence darkening & floodlight masts/heads across high/med/low.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = path.join(ROOT, 'out/props/part2-facades/night-fixes');
fs.mkdirSync(OUT, { recursive: true });

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.webp': 'image/webp', '.json': 'application/json',
  '.woff2': 'font/woff2', '.glb': 'model/gltf-binary', '.hdr': 'application/octet-stream',
  '.ktx2': 'image/ktx2', '.wasm': 'application/wasm', '.bin': 'application/octet-stream',
};

const server = http.createServer((req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0]);
  const f = path.join(ROOT, p === '/' ? 'drive.html' : p);
  if (!f.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  fs.readFile(f, (e, data) => {
    if (e) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(data);
  });
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

let chromium;
try { ({ chromium } = await import('playwright-core')); }
catch {
  const g = execSync('npm root -g').toString().trim();
  ({ chromium } = createRequire(g + '/')('playwright-core'));
}

const FLAGS = (process.env.CHROME_FLAGS || '--use-angle=gl-egl --ignore-gpu-blocklist --enable-gpu-rasterization')
  .split(' ')
  .concat(['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--hide-scrollbars']);
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: FLAGS });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });

const errors = [];
let label = '';
page.on('console', m => { if (m.type() === 'error') errors.push(`[${label}:console] ${m.text().slice(0, 400)}`); });
page.on('pageerror', e => errors.push(`[${label}:pageerror] ${String(e && e.stack || e).slice(0, 500)}`));
page.on('response', r => { if (r.status() >= 400) errors.push(`[${label}:http ${r.status()}] ${r.url().slice(0, 200)}`); });

async function open(id, q, cam) {
  label = `${id}:${q}:${cam}`;
  const url = `http://127.0.0.1:${port}/drive.html?go=1&mute=1&capture=1&circuit=${id}&mode=trial&auto=1&quality=${q}&cam=${cam}`;
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  for (let k = 0; k < 300; k++) {
    const st = await page.evaluate(() => ({
      running: !!(window.__drive && window.__drive.running),
      error: window.__drive && window.__drive.error,
    }));
    if (st.running) return true;
    if (st.error) { errors.push(`[${label}:start] ${st.error}`); return false; }
    await page.waitForTimeout(250);
  }
  errors.push(`[${label}:timeout]`);
  return false;
}

async function freeShot(name, sp) {
  await page.evaluate((s) => {
    const d = window.__drive;
    const p = d.world.path;
    const a = {}, b = {};
    p.at(p.wrap(s.camS), a);
    p.at(p.wrap(s.lookS), b);
    const pos = [a.x + (s.camD || 0) * a.nx, a.y + (s.camY || 1.4), a.z + (s.camD || 0) * a.nz];
    const look = [b.x + (s.lookD || 0) * b.nx, b.y + (s.lookY || 10), b.z + (s.lookD || 0) * b.nz];
    d.freeze = true;
    d.view.setFreeCam({ pos, look, fov: s.fov || 58, frame: 'world' });
  }, sp);
  await page.waitForTimeout(700);
  await page.screenshot({ path: path.join(OUT, `${name}.png`), type: 'png' });
  console.log(`[night-fixes] ${name}.png`);
}

// 1. Jeddah cockpit & floodlight head close-up + face-on fence across high / med / low
for (const q of ['high', 'med', 'low']) {
  if (await open('jeddah', q, 'cockpit')) {
    await page.waitForTimeout(1600);
    await page.screenshot({ path: path.join(OUT, `jeddah_${q}_cockpit.png`), type: 'png' });
    console.log(`[night-fixes] jeddah_${q}_cockpit.png`);
    if (q === 'high' || q === 'low') {
      await freeShot(`jeddah_${q}_mast_fence`, { camS: 300, camD: 0, camY: 1.8, lookS: 380, lookD: 2, lookY: 10.5, fov: 56 });
    }
  }
}

// 2. Marina Bay chase start straight (floodlights in sky + pit roof + face-on fence/palms/storefronts) across high / med / low
for (const q of ['high', 'med', 'low']) {
  if (await open('marina-bay', q, 'chase')) {
    await page.waitForTimeout(1200);
    await page.screenshot({ path: path.join(OUT, `marina_${q}_start_chase.png`), type: 'png' });
    console.log(`[night-fixes] marina_${q}_start_chase.png`);
    if (q === 'high') {
      await freeShot('marina_high_fence_palms', { camS: 1250, camD: -2, camY: 2.0, lookS: 1325, lookD: 12, lookY: 6.5, fov: 56 });
    }
  }
}

await browser.close();
server.close();
console.log(`[night-fixes] DONE errors=${errors.length}`);
if (errors.length) {
  for (const e of errors) console.error(e);
  process.exit(1);
}
