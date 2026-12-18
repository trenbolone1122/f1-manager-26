import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

let chromium;
try { ({ chromium } = await import('playwright-core')); }
catch (_) {
  const g = execSync('npm root -g').toString().trim();
  ({ chromium } = createRequire(g + '/')('playwright-core'));
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml', '.glb': 'model/gltf-binary', '.ktx2': 'image/ktx2', '.wasm': 'application/wasm', '.woff2': 'font/woff2',
};

const server = http.createServer((req, res) => {
  const clean = (req.url || '/').split('?')[0].replace(/^\/+/, '');
  const full = path.join(ROOT, clean || 'index.html');
  if (!full.startsWith(ROOT) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) { res.writeHead(404); res.end('404'); return; }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(full).toLowerCase()] || 'application/octet-stream' });
  fs.createReadStream(full).pipe(res);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

const FLAGS = ['--use-angle=gl-egl', '--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--autoplay-policy=no-user-gesture-required', '--mute-audio'];
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: FLAGS });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });

const reqTimes = [];
const reqStart = new Map();
const t0 = Date.now();
page.on('request', r => reqStart.set(r, Date.now() - t0));
page.on('requestfinished', async r => {
  const u = r.url().replace(`http://127.0.0.1:${port}`, '');
  const s = reqStart.get(r) || 0;
  const e = Date.now() - t0;
  if (/\.(glb|ktx2|png|jpg|wasm)/i.test(u) || (e - s) > 80) {
    let sz = 0;
    try { const b = await (await r.response()).body(); sz = b.length; } catch {}
    reqTimes.push({ u, s, e, dur: e - s, kb: +(sz / 1024).toFixed(1) });
  }
});

// Capture PerformanceObserver longtasks + CDP CPU profile!
const cdp = await page.context().newCDPSession(page);
await cdp.send('Profiler.enable');
await cdp.send('Profiler.start');

await page.goto(`http://127.0.0.1:${port}/dev/fm_race_engineer-session.html?circuit=spa&laps=12&cars=24&weather=dry&q=high&autostart=1`, { waitUntil: 'domcontentloaded' });
for (let k = 0; k < 400; k++) {
  const ready = await page.evaluate(() => !!(window.__fm && window.__fm.ready && window.__fm.view && !window.__fm.view.flat));
  if (ready) break;
  await page.waitForTimeout(100);
}
const readyMs = Date.now() - t0;
const { profile } = await cdp.send('Profiler.stop');

// Aggregate self + total time per function/file from V8 CPU profile
const nodes = new Map(profile.nodes.map(n => [n.id, n]));
const parentMap = new Map();
for (const n of profile.nodes) {
  for (const ch of n.children || []) parentMap.set(ch, n.id);
}
const selfUs = new Map();
const totalUs = new Map();
const samples = profile.samples || [];
const deltas = profile.timeDeltas || [];
let totalProfileUs = 0;
for (let i = 0; i < samples.length; i++) {
  const dt = deltas[i] || 0;
  totalProfileUs += dt;
  const id = samples[i];
  const n = nodes.get(id);
  const key = (node) => {
    const cf = node.callFrame;
    const u = (cf.url || '').replace(`http://127.0.0.1:${port}`, '');
    return `${cf.functionName || '(anon)'} @ ${u}:${cf.lineNumber + 1}`;
  };
  selfUs.set(key(n), (selfUs.get(key(n)) || 0) + dt);
  const seen = new Set();
  let cur = id;
  while (cur != null) {
    const cn = nodes.get(cur);
    const k = key(cn);
    if (!seen.has(k)) { seen.add(k); totalUs.set(k, (totalUs.get(k) || 0) + dt); }
    cur = parentMap.get(cur);
  }
}

console.log(`readyMs = ${readyMs}ms | profiled = ${(totalProfileUs / 1000).toFixed(0)}ms`);
console.log('\n=== TOP 20 SELF TIME ===');
for (const [k, us] of [...selfUs.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20)) {
  console.log(`  ${(us / 1000).toFixed(0).padStart(6)}ms  ${k}`);
}
console.log('\n=== TOP 25 TOTAL (INCLUSIVE) TIME (non-idle) ===');
for (const [k, us] of [...totalUs.entries()].filter(([k]) => !k.startsWith('(idle)') && !k.startsWith('(root)') && !k.startsWith('(program)')).sort((a, b) => b[1] - a[1]).slice(0, 25)) {
  console.log(`  ${(us / 1000).toFixed(0).padStart(6)}ms  ${k}`);
}
console.log('\n=== ASSET REQUEST TIMELINE (s..e ms, dur ms, kb) ===');
for (const r of reqTimes.sort((a, b) => a.s - b.s)) {
  console.log(`  ${String(r.s).padStart(5)}..${String(r.e).padStart(5)}ms (${String(r.dur).padStart(4)}ms) ${String(r.kb).padStart(7)}KB  ${r.u}`);
}

await browser.close();
server.close();
