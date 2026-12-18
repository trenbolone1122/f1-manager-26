// Batched Pod 2 GPU + live Rapier verification for Suzuka bridge abutments & start gantry placement.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = path.join(ROOT, 'out/props/audit-fixes');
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

async function open(id, mode = 'race') {
  label = `${id}:${mode}`;
  const url = `http://127.0.0.1:${port}/drive.html?go=1&mute=1&capture=1&circuit=${id}&mode=${mode}&auto=1&quality=high&cam=chase`;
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

// 1. Grid captures for Suzuka (left non-pit), Silverstone (left non-pit), and COTA (right non-pit)
for (const cid of ['silverstone', 'cota', 'suzuka']) {
  if (await open(cid, 'race')) {
    await page.waitForTimeout(2400);
    await page.screenshot({ path: path.join(OUT, `${cid}_grid.png`), type: 'png' });
    console.log(`[audit-fixes] ${cid}_grid.png`);
  }
}

// 2. Live Rapier autopilot drive across Suzuka crossover bridge (s=4680 -> s=5080)
if (await open('suzuka', 'trial')) {
  await page.evaluate(() => {
    const d = window.__drive;
    if (d.resetAt) d.resetAt(4680, 0);
    else if (d.placeCar) d.placeCar(4680, 0);
    else if (d.world && d.world.placeCar) d.world.placeCar(4680, 0);
    else if (d.car && d.car.resetAt) d.car.resetAt(4680, 0);
  });
  let shotTaken = false, maxKmh = 0, samples = [];
  for (let k = 0; k < 70; k++) {
    await page.waitForTimeout(150);
    const st = await page.evaluate(() => {
      const d = window.__drive;
      const car = d.car || d.player || (d.world && d.world.car);
      const kmh = car ? Math.round((car.speed || 0) * 3.6) : 0;
      const s = car && car.s != null ? Math.round(car.s) : (d.state && d.state.s != null ? Math.round(d.state.s) : -1);
      const dmg = car && car.damage != null ? Number(car.damage.toFixed(3)) : (car && car.dmg != null ? Number(car.dmg.toFixed(3)) : 0);
      const hits = d.stats ? (d.stats.wallHitsTotal || d.stats.wallHits || 0) : 0;
      const contacts = (d.world && d.world.contacts) ? d.world.contacts.length : 0;
      return { s, kmh, dmg, hits, contacts };
    });
    if (st.kmh > maxKmh) maxKmh = st.kmh;
    if (k % 5 === 0 || (st.s >= 4840 && st.s <= 4970)) samples.push(st);
    if (!shotTaken && st.s >= 4880 && st.s <= 4960) {
      await page.screenshot({ path: path.join(OUT, 'suzuka_bridge_drive.png'), type: 'png' });
      console.log('[audit-fixes] suzuka_bridge_drive.png', JSON.stringify(st));
      shotTaken = true;
    }
    if (st.s >= 5060 || st.s < 200) break;
  }
  if (!shotTaken) {
    await page.screenshot({ path: path.join(OUT, 'suzuka_bridge_drive.png'), type: 'png' });
    console.log('[audit-fixes] suzuka_bridge_drive.png (fallback)', JSON.stringify(samples.slice(-3)));
  }
  console.log('[audit-fixes] suzuka bridge drive maxKmh=' + maxKmh, 'samples=' + JSON.stringify(samples.slice(-8)));
}

console.log('[audit-fixes] DONE errors=' + errors.length);
if (errors.length) console.error(errors.join('\n'));
await browser.close();
server.close();
process.exit(errors.length ? 1 : 0);
