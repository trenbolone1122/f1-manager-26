// Same-spot AFTER capture for monza, sakhir, and lusail (exact camera spots from out/wheel/part2-facades/capture.mjs).
// Usage: node tools/aero_facades_capture.mjs
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = path.join(ROOT, 'out', 'aero', 'part2-facades', 'after');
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
let activeLabel = '';
page.on('console', m => { if (m.type() === 'error') errors.push(`[${activeLabel}:console] ${m.text().slice(0, 400)}`); });
page.on('pageerror', e => errors.push(`[${activeLabel}:pageerror] ${String(e && e.stack || e).slice(0, 500)}`));
page.on('response', r => { if (r.status() >= 400) errors.push(`[${activeLabel}:http ${r.status()}] ${r.url().slice(0, 200)}`); });

async function openCircuit(id, sky = '') {
  activeLabel = sky ? `${id}:${sky}` : id;
  const skyQ = sky ? `&sky=${sky}` : '';
  const url = `http://127.0.0.1:${port}/drive.html?go=1&mute=1&capture=1&circuit=${id}&mode=trial&auto=1&quality=high${skyQ}`;
  const t0 = Date.now();
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  let started = false;
  for (let k = 0; k < 300; k++) {
    const st = await page.evaluate(() => ({
      running: !!(window.__drive && window.__drive.running),
      error: window.__drive && window.__drive.error,
    }));
    if (st.running) { started = true; break; }
    if (st.error) { errors.push(`[${activeLabel}:start] ${st.error}`); break; }
    await page.waitForTimeout(250);
  }
  return { started, loadMs: Date.now() - t0 };
}

async function takeTrackShot(name, sp) {
  await page.evaluate((s) => {
    const d = window.__drive;
    const p = d.world.path;
    const a = {}, b = {};
    p.at(p.wrap(s.camS), a);
    p.at(p.wrap(s.lookS), b);
    const pos = [a.x + (s.camD || 0) * a.nx, a.y + (s.camY || 2.8), a.z + (s.camD || 0) * a.nz];
    const look = [b.x + (s.lookD || 0) * b.nx, b.y + (s.lookY || 14), b.z + (s.lookD || 0) * b.nz];
    d.freeze = true;
    d.view.setFreeCam({ pos, look, fov: s.fov || 58, frame: 'world' });
  }, sp);
  await page.waitForTimeout(700);
  const file = path.join(OUT, `${name}.png`);
  await page.screenshot({ path: file, type: 'png' });
  const stats = await page.evaluate(() => {
    const d = window.__drive;
    const st = d && d.view && d.view.stats ? d.view.stats() : null;
    return st ? { calls: st.render && st.render.calls, tris: st.render && st.render.triangles, props: st.look && st.look.props } : null;
  });
  return { file: path.basename(file), stats };
}

const PLAN = [
  {
    id: 'monza',
    runs: [
      {
        sky: '',
        shots: [
          { name: 'monza_01_lesmo_park', camS: 2600, camD: 0, camY: 3.0, lookS: 2780, lookD: 0, lookY: 14, fov: 58 },
          { name: 'monza_02_ascari_approach', camS: 3960, camD: 0, camY: 3.0, lookS: 4140, lookD: 0, lookY: 14, fov: 58 },
        ],
      },
    ],
  },
  {
    id: 'sakhir',
    runs: [
      {
        sky: 'partly_cloudy',
        shots: [
          { name: 'sakhir_01_t14_day', camS: 4760, camD: 0, camY: 3.0, lookS: 4940, lookD: 0, lookY: 15, fov: 58 },
          { name: 'sakhir_02_infield_day', camS: 3320, camD: 0, camY: 3.0, lookS: 3500, lookD: 0, lookY: 15, fov: 58 },
        ],
      },
      {
        sky: '',
        shots: [
          { name: 'sakhir_03_t14_night', camS: 4760, camD: 0, camY: 3.0, lookS: 4940, lookD: 0, lookY: 15, fov: 58 },
          { name: 'sakhir_04_infield_night', camS: 3320, camD: 0, camY: 3.0, lookS: 3500, lookD: 0, lookY: 15, fov: 58 },
        ],
      },
    ],
  },
  {
    id: 'lusail',
    runs: [
      {
        sky: 'partly_cloudy',
        shots: [
          { name: 'lusail_01_t1_day', camS: 680, camD: 0, camY: 3.0, lookS: 860, lookD: 0, lookY: 16, fov: 58 },
          { name: 'lusail_02_infield_day', camS: 3000, camD: 0, camY: 3.0, lookS: 3180, lookD: 0, lookY: 16, fov: 58 },
        ],
      },
      {
        sky: '',
        shots: [
          { name: 'lusail_03_t1_night', camS: 680, camD: 0, camY: 3.0, lookS: 860, lookD: 0, lookY: 16, fov: 58 },
          { name: 'lusail_04_infield_night', camS: 3000, camD: 0, camY: 3.0, lookS: 3180, lookD: 0, lookY: 16, fov: 58 },
        ],
      },
    ],
  },
];

const report = { phase: 'after', circuits: {}, errors };
for (const entry of PLAN) {
  report.circuits[entry.id] = [];
  for (const run of entry.runs) {
    const st = await openCircuit(entry.id, run.sky);
    const shots = [];
    if (st.started) {
      for (const sh of run.shots) shots.push(await takeTrackShot(sh.name, sh));
    }
    report.circuits[entry.id].push({ sky: run.sky || 'native', ...st, shots });
    console.log(`[aero-facades] ${entry.id}(${run.sky || 'native'}) started=${st.started} loadMs=${st.loadMs} files=${shots.map(x => x.file).join(',')}`);
  }
}

fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2));
await browser.close();
server.close();
console.log(`[aero-facades] DONE errors=${errors.length}`);
if (errors.length) console.error(errors.join('\n'));
process.exit(errors.length ? 1 : 0);
