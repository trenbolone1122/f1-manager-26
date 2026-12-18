// Solo GPU performance & PLACE_BUDGET verification for place modules at 1080p High and Low tiers.
// Filename matches *perf.mjs so tools/pod.sh executes it in the exclusive solo GPU slot.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

function arg(name, def = null) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : def;
}

const CIRCUITS = arg('circuits', 'baku,jeddah,las-vegas,marina-bay,monaco').split(',').map((s) => s.trim()).filter(Boolean);
const FORCE_ALL = arg('force-all-places', '1') === '1';
const OUT_FILE = path.resolve(ROOT, arg('out', 'out/prop_modeler/places/verify5-perf.json'));
const FRAMES = Number(arg('frames', '150'));
fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });

const ALL_25 = [
  'albert-park', 'baku', 'barcelona', 'cota', 'hungaroring',
  'interlagos', 'jeddah', 'las-vegas', 'lusail', 'madring',
  'marina-bay', 'mexico-city', 'miami', 'monaco', 'montreal',
  'monza', 'red-bull-ring', 'sakhir', 'sepang', 'shanghai',
  'silverstone', 'spa', 'suzuka', 'yas-marina', 'zandvoort',
];
const liveIndexSrc = fs.readFileSync(path.join(ROOT, 'js/scenery/places/index.js'), 'utf8');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.json': 'application/json',
  '.woff2': 'font/woff2', '.glb': 'model/gltf-binary', '.hdr': 'application/octet-stream',
  '.ktx2': 'image/ktx2', '.wasm': 'application/wasm', '.bin': 'application/octet-stream',
};

const server = http.createServer((req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/favicon.ico') { res.writeHead(204); return res.end(); }
  const f = path.join(ROOT, p === '/' ? 'index.html' : p);
  if (!f.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  fs.readFile(f, (e, data) => {
    if (e) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(data);
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const baseUrl = `http://127.0.0.1:${server.address().port}/`;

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

function pct(sorted, p) {
  if (!sorted.length) return 0;
  return +sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(sorted.length * p)))].toFixed(2);
}

async function benchOne(cid, tier) {
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(`console: ${m.text()}`); });
  page.on('pageerror', (e) => errs.push(`pageerror: ${e.message || e}`));
  page.on('response', (r) => {
    if (r.status() >= 400 && !r.url().endsWith('/favicon.ico') && !r.url().includes('fonts.g')) {
      errs.push(`http ${r.status()}: ${r.url()}`);
    }
  });
  await page.route('**/*', async (route) => {
    const url = route.request().url();
    if (url.includes('fonts.googleapis.com') || url.includes('fonts.gstatic.com')) {
      return route.fulfill({ status: 200, contentType: 'text/css', body: '' });
    }
    if (url.startsWith('https://cdn.jsdelivr.net/npm/three@0.160.0/')) {
      const local = path.join(ROOT, 'js/vendor/three', url.slice('https://cdn.jsdelivr.net/npm/three@0.160.0/'.length));
      if (fs.existsSync(local)) return route.fulfill({ status: 200, contentType: 'text/javascript; charset=utf-8', body: fs.readFileSync(local) });
    }
    if (FORCE_ALL && url.endsWith('/js/scenery/places/index.js')) {
      const patched = liveIndexSrc.replace(
        /export const PLACE_IDS = new Set\(\[[\s\S]*?\]\);/,
        `export const PLACE_IDS = new Set(${JSON.stringify(ALL_25)});`,
      );
      return route.fulfill({ status: 200, contentType: 'text/javascript; charset=utf-8', body: patched });
    }
    return route.continue();
  });
  await page.addInitScript(() => {
    const diag = { phase: 'boot', totalLinks: 0, postReadyLinks: 0 };
    window.__perfDiag = diag;
    const proto = WebGL2RenderingContext.prototype;
    const orig = proto.linkProgram;
    proto.linkProgram = function (...a) {
      diag.totalLinks++;
      if (diag.phase !== 'boot') diag.postReadyLinks++;
      return orig.apply(this, a);
    };
  });

  const url = `${baseUrl}drive.html?go=1&mute=1&circuit=${cid}&mode=trial&auto=1&quality=${tier}`;
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(
    () => window.__drive && window.__drive.running && window.__drive.view && window.__drive.view.track,
    null,
    { timeout: 60000 },
  );
  await page.waitForTimeout(500);
  await page.evaluate(() => { if (window.__perfDiag) window.__perfDiag.phase = 'ready'; });

  const sample = await page.evaluate(async (N) => {
    const d = window.__drive;
    // Warm 35 frames driving at full speed in chase camera
    d.view.setCamera('chase');
    for (let i = 0; i < 35; i++) await new Promise((r) => requestAnimationFrame(r));
    const dts = [];
    let prev = performance.now();
    for (let i = 0; i < N; i++) {
      await new Promise((r) => requestAnimationFrame(r));
      const now = performance.now();
      dts.push(now - prev);
      prev = now;
    }
    const sv = d.view.stats ? d.view.stats() : null;
    const ps = d.view.track.place ? d.view.track.place.stats : null;
    return {
      dts,
      calls: sv ? sv.calls : 0,
      tris: sv ? sv.triangles : 0,
      placeStats: ps,
      diag: window.__perfDiag,
    };
  }, FRAMES);

  await ctx.close();
  const sorted = sample.dts.slice().sort((a, b) => a - b);
  const avgMs = +(sample.dts.reduce((a, b) => a + b, 0) / sample.dts.length).toFixed(2);
  const p50Ms = pct(sorted, 0.50);
  const fps = +(1000 / avgMs).toFixed(1);
  const p50Fps = +(1000 / p50Ms).toFixed(1);
  return {
    circuit: cid,
    tier,
    fps,
    p50Fps,
    avgMs,
    p50Ms,
    p95Ms: pct(sorted, 0.95),
    p99Ms: pct(sorted, 0.99),
    calls: sample.calls,
    tris: sample.tris,
    placeTris: sample.placeStats ? sample.placeStats.tris : null,
    placeCalls: sample.placeStats ? sample.placeStats.calls : null,
    placeOver: sample.placeStats ? sample.placeStats.over : null,
    placeBudget: sample.placeStats ? sample.placeStats.budget : null,
    placeWarnings: sample.placeStats ? sample.placeStats.warnings : [],
    postReadyLinks: sample.diag ? sample.diag.postReadyLinks : -1,
    totalLinks: sample.diag ? sample.diag.totalLinks : -1,
    errors: errs,
  };
}

const rows = [];
try {
  for (const cid of CIRCUITS) {
    for (const tier of ['high', 'low']) {
      const r = await benchOne(cid, tier);
      rows.push(r);
      console.log(
        `${r.circuit.padEnd(12)} ${r.tier.padEnd(4)} | fps=${r.fps} (p50=${r.p50Fps}, p95=${r.p95Ms}ms) | frame=${r.calls}c/${r.tris}t | place=${r.placeCalls}c/${r.placeTris}t over=${r.placeOver} warns=${r.placeWarnings.length} | postLinks=${r.postReadyLinks} errs=${r.errors.length}`,
      );
    }
  }
} finally {
  await browser.close();
  server.close();
}

fs.writeFileSync(OUT_FILE, JSON.stringify({ circuits: CIRCUITS, forceAll: FORCE_ALL, rows }, null, 2));
console.log(`Saved perf results to ${OUT_FILE}`);
