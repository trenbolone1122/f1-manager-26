// Batched GPU proof for 25 s 22-car race starts on montreal, monza, mexico-city, spa (ONE browser launch).
// Captures real WebGL frames at T=0.5s (grid/launch), T=8.0s (T1/chicane queue), and T=25.0s (flow),
// plus per-tick telemetry: moving/stuck counts, worst stuck duration, player damage, Monza grid clearance, below-ground count.
// Usage: node tools/race-start-proof.mjs --out out/physics/race_starts_proof
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync, execFileSync } from 'node:child_process';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const ROOT = path.resolve(arg('root', path.resolve(path.dirname(new URL(import.meta.url).pathname), '..')));
const OUT = path.resolve(arg('out', 'out/physics/race_starts_proof'));
fs.mkdirSync(OUT, { recursive: true });

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.json': 'application/json', '.woff2': 'font/woff2', '.glb': 'model/gltf-binary',
  '.hdr': 'application/octet-stream', '.ktx2': 'image/ktx2', '.wasm': 'application/wasm',
  '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.bin': 'application/octet-stream',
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
await new Promise((r) => server.listen(0, '127.0.0.1', r));

let chromium;
try { ({ chromium } = await import('playwright-core')); }
catch { const g = execSync('npm root -g').toString().trim(); ({ chromium } = createRequire(g + '/')('playwright-core')); }

const FLAGS = (process.env.CHROME_FLAGS || '--use-angle=gl-egl --ignore-gpu-blocklist --enable-gpu-rasterization')
  .split(' ').concat(['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--hide-scrollbars']);

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: FLAGS });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(`[error] ${m.text()}`.slice(0, 300)); });
page.on('pageerror', (e) => errors.push('[pageerror] ' + String(e && e.stack || e).slice(0, 400)));

const PORT = server.address().port;
const CIRCUITS = ['montreal', 'monza', 'mexico-city', 'spa'];
const results = [];

for (const cid of CIRCUITS) {
  const url = `http://127.0.0.1:${PORT}/drive.html?circuit=${cid}&mode=race&cam=chase&auto=1&rain=0&go=1&mute=1&capture=1&grid=12&quality=high`;
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  for (let k = 0; k < 300; k++) {
    const st = await page.evaluate(() => ({ running: !!(window.__drive && window.__drive.running), err: window.__drive && window.__drive.error }));
    if (st.running) break;
    if (st.err) throw new Error(`${cid} start error: ${st.err}`);
    await page.waitForTimeout(250);
  }

  // Freeze rAF loop and drive deterministic 25 s simulation at 120 Hz with real view.update/render at capture points
  const gridSnap = await page.evaluate(() => {
    const d = window.__drive;
    d.freeze = true;
    d.auto = true;
    const w = d.world;
    // Measure grid placement BEFORE lights out
    let minEdgeMargin = Infinity, pitLineOverlap = 0;
    for (const c of w.cars) {
      const e = w.path.edge(c.s);
      const margin = e.halfW - (Math.abs(c.d) + 0.95);
      if (margin < minEdgeMargin) minEdgeMargin = margin;
      if (e.pitWallD != null && Math.sign(c.d) === Math.sign(e.pitWallD) && Math.abs(c.d) + 0.95 >= Math.abs(e.pitWallD)) {
        pitLineOverlap++;
      }
    }
    while (w.phase !== 'racing') w.step(1 / 60, { steer: 0, throttle: 0, brake: 0 });
    for (const ev of w.drain()) d.view.event(ev);
    d.view.update(1 / 60, { paused: false, ctl: { steer: 0, throttle: 0, brake: 0 } });
    d.view.render();
    if (d.hud) d.hud.update(1 / 60, { camera: d.view.camera, paused: false, auto: true });
    window.__rsAcc = {
      stuckCur: {},
      stuckMax: {},
      below: 0,
      above: 0,
      nan: 0,
      worstBelow: 0,
      tSim: 0,
    };
    return { minEdgeMargin: +minEdgeMargin.toFixed(2), pitLineOverlap };
  });

  const pngGrid = path.join(OUT, `${cid}_01_grid.png`);
  await page.screenshot({ path: pngGrid });

  // Helper to advance N seconds deterministically (at 120 Hz physics, rendering at 60 Hz over the last 0.4 s for smooth chase cam)
  const advanceTo = async (targetSec) => page.evaluate((tTarget) => {
    const d = window.__drive;
    const w = d.world;
    const acc = window.__rsAcc;
    const dt = 1 / 120;
    const steps = Math.round((tTarget - acc.tSim) / dt);
    const renderFrom = Math.max(0, steps - 48);
    for (let i = 0; i < steps; i++) {
      const ctl = w.autoControls(0.97);
      w.step(dt, ctl);
      acc.tSim += dt;
      for (const c of w.cars) {
        if (c.status !== 'RUN' && c.status !== 'FIN') continue;
        if (!Number.isFinite(c.x) || !Number.isFinite(c.y) || !Number.isFinite(c.z)) { acc.nan++; continue; }
        const cur = (c.v < 1.5 && acc.tSim > 2.0) ? ((acc.stuckCur[c.id] || 0) + dt) : 0;
        acc.stuckCur[c.id] = cur;
        if (cur > (acc.stuckMax[c.id] || 0)) acc.stuckMax[c.id] = cur;
        const pr = w.path.project(c.x, c.z, c.s);
        const dy = c.y - w.path.at(pr.s).y;
        if (dy < acc.worstBelow) acc.worstBelow = dy;
        if (dy < -0.04) acc.below++;
        if (dy > 0.40 && !c.airborne) acc.above++;
      }
      if (i >= renderFrom && (i % 2 === 1)) {
        for (const ev of w.drain()) d.view.event(ev);
        d.view.update(1 / 60, { paused: false, ctl });
      }
    }
    for (const ev of w.drain()) d.view.event(ev);
    d.view.update(1 / 60, { paused: false, ctl: w.autoControls(0.97) });
    d.view.render();
    if (d.hud) d.hud.update(1 / 60, { camera: d.view.camera, paused: false, auto: true });
    const moving = w.cars.filter((c) => c.v > 3.0).length;
    const stuckNow = w.cars.filter((c) => c.v <= 1.5).length;
    const worstStuck = Math.max(0, ...Object.values(acc.stuckMax));
    const ps = w.physicsStats || {};
    return {
      tSim: +acc.tSim.toFixed(2),
      moving,
      stuckNow,
      worstStuckSec: +worstStuck.toFixed(2),
      playerDmgPct: +(w.body.damage * 100).toFixed(1),
      playerKmh: Math.round(w.body.speed * 3.6),
      below: acc.below,
      above: acc.above,
      nan: acc.nan,
      worstBelow: +acc.worstBelow.toFixed(4),
      belowGroundFixes: ps.belowGroundFixes || 0,
    };
  }, targetSec);

  const mid = await advanceTo(10.0);
  const pngMid = path.join(OUT, `${cid}_02_t10s.png`);
  await page.screenshot({ path: pngMid });

  const fin = await advanceTo(25.0);
  const pngFin = path.join(OUT, `${cid}_03_t25s.png`);
  await page.screenshot({ path: pngFin });

  const row = {
    circuit: cid,
    grid: gridSnap,
    t10s: mid,
    t25s: fin,
    frames: [path.basename(pngGrid), path.basename(pngMid), path.basename(pngFin)],
  };
  results.push(row);
  console.log(
    `${cid.padEnd(13)} gridMargin=${gridSnap.minEdgeMargin}m pitOv=${gridSnap.pitLineOverlap} `
    + `| 25s: moving=${fin.moving}/22 stuckNow=${fin.stuckNow} worstStuck=${fin.worstStuckSec}s `
    + `playerDmg=${fin.playerDmgPct}% v=${fin.playerKmh}km/h below=${fin.below} worstY=${fin.worstBelow}m fixes=${fin.belowGroundFixes}`,
  );
}

// Assemble single 3x4 contact sheet (4 circuits x 3 timestamps: grid, 10s T1/chicane, 25s flow)
const pyScript = `
import os, sys
from PIL import Image, ImageDraw
out_dir = sys.argv[1]
circuits = ['montreal', 'monza', 'mexico-city', 'spa']
suffixes = ['_01_grid.png', '_02_t10s.png', '_03_t25s.png']
tw, th = 420, 236
sheet = Image.new('RGB', (3 * tw, 4 * (th + 20)), (18, 20, 26))
draw = ImageDraw.Draw(sheet)
for r, cid in enumerate(circuits):
    for c, suf in enumerate(suffixes):
        fp = os.path.join(out_dir, cid + suf)
        if not os.path.exists(fp): continue
        im = Image.open(fp).resize((tw, th), Image.LANCZOS)
        x, y = c * tw, r * (th + 20)
        sheet.paste(im, (x, y + 20))
        draw.text((x + 6, y + 3), (cid + suf).replace('.png', ''), fill=(235, 240, 245))
sheet.save(os.path.join(out_dir, 'race_starts_strip.png'))
print('saved race_starts_strip.png')
`;
try { execFileSync('python3', ['-c', pyScript, OUT], { stdio: 'inherit' }); } catch (e) { console.warn('strip build skipped:', e.message); }

const summary = {
  circuits: results,
  errorCount: errors.length,
  errors,
};
fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify(summary, null, 2));
console.log('SUMMARY:', JSON.stringify({
  circuits: results.length,
  allMoving22: results.every((r) => r.t25s.moving === 22 && r.t25s.stuckNow === 0),
  maxWorstStuckSec: Math.max(...results.map((r) => r.t25s.worstStuckSec)),
  totalBelow: results.reduce((a, r) => a + r.t25s.below, 0),
  totalNan: results.reduce((a, r) => a + r.t25s.nan, 0),
  errorCount: errors.length,
}));

await browser.close();
server.close();
if (errors.length > 0) process.exitCode = 1;
