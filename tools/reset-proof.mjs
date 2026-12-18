// Batched GPU proof for solid roads & R-reset in 22-car traffic (ONE browser launch).
// Runs 12 resets in traffic across Spa (6) and Monaco (6), including Eau Rouge crest,
// Monaco tunnel, mid-crash, pit lane, repeated R, queued rivals behind, and quality-tier switches,
// capturing real WebGL frames at 0.2 s and 2.0 s after each reset plus per-tick below-ground telemetry.
// Usage: node tools/reset-proof.mjs --out out/physics/reset_proof
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync, execFileSync } from 'node:child_process';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const ROOT = path.resolve(arg('root', path.resolve(path.dirname(new URL(import.meta.url).pathname), '..')));
const OUT = path.resolve(arg('out', 'out/physics/reset_proof'));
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

const CIRCUIT_SCENARIOS = [
  {
    circuit: 'spa',
    resets: [
      { id: 'spa_01_start_pack', kind: 'drive', waitSec: 4.5 },
      { id: 'spa_02_eau_rouge_crest', kind: 'place_pack', s: 860, speed: 74, packOffsets: [-35, -18, -8, 10, 24, 42] },
      { id: 'spa_03_mid_crash', kind: 'crash_wall', s: 1450, speed: 58, steer: 0.45, durSec: 0.55 },
      { id: 'spa_04_spam_r_queue', kind: 'spam_r_behind', s: 2400, repeat: 5 },
      { id: 'spa_05_pit_lane', kind: 'pit_lane', s: 6850 },
      { id: 'spa_06_tier_switch', kind: 'tier_switch', s: 3800, tier: 'low' },
    ],
  },
  {
    circuit: 'monaco',
    resets: [
      { id: 'mon_01_start_pack', kind: 'drive', waitSec: 4.5 },
      { id: 'mon_02_beau_rivage', kind: 'place_pack', s: 520, speed: 62, packOffsets: [-32, -16, -7, 11, 25, 38] },
      { id: 'mon_03_mid_crash', kind: 'crash_wall', s: 1050, speed: 46, steer: -0.45, durSec: 0.50 },
      { id: 'mon_04_tunnel_traffic', kind: 'place_pack', s: 2100, speed: 66, packOffsets: [-34, -18, -9, 12, 26, 40] },
      { id: 'mon_05_spam_r_queue', kind: 'spam_r_behind', s: 2550, repeat: 5 },
      { id: 'mon_06_tier_switch', kind: 'tier_switch', s: 1650, tier: 'med' },
    ],
  },
];

const results = [];

for (const plan of CIRCUIT_SCENARIOS) {
  const url = `http://127.0.0.1:${PORT}/drive.html?circuit=${plan.circuit}&mode=race&cam=chase&auto=1&rain=0&go=1&mute=1&capture=1&quality=high`;
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  for (let k = 0; k < 300; k++) {
    const st = await page.evaluate(() => ({ running: !!(window.__drive && window.__drive.running), err: window.__drive && window.__drive.error }));
    if (st.running) break;
    if (st.err) throw new Error(`${plan.circuit} start error: ${st.err}`);
    await page.waitForTimeout(250);
  }

  // Advance past grid lights deterministically with real render ticks
  await page.evaluate(() => {
    const d = window.__drive;
    d.freeze = true;
    d.auto = true;
    const w = d.world;
    while (w.phase !== 'racing') w.step(1 / 60, { steer: 0, throttle: 0, brake: 0 });
    for (const ev of w.drain()) d.view.event(ev);
    d.view.update(1 / 60, { paused: false, ctl: { steer: 0, throttle: 0, brake: 0 } });
    d.view.render();
    if (d.hud) d.hud.update(1 / 60, { camera: d.view.camera, paused: false, auto: true });
  });

  for (const sc of plan.resets) {
    // Prepare scenario, trigger real resetPlayer(), step 0.2 s, capture frame, step to 2.0 s, capture frame
    const preStats = await page.evaluate((cfg) => {
      const d = window.__drive;
      const w = d.world;
      const dt = 1 / 120;
      const checkCars = (acc) => {
        for (const c of w.cars) {
          if (c.status !== 'RUN' && c.status !== 'FIN') continue;
          if (!Number.isFinite(c.x) || !Number.isFinite(c.y) || !Number.isFinite(c.z)) { acc.nan++; continue; }
          const pr = w.path.project(c.x, c.z, c.s);
          const pt = w.path.at(pr.s);
          const dy = c.y - pt.y;
          if (dy < acc.worstBelow) acc.worstBelow = dy;
          if (dy > acc.worstAbove) acc.worstAbove = dy;
          if (dy < -0.04) acc.below++;
          if (dy > 0.40 && !c.airborne) acc.above++;
        }
      };
      const stepN = (n, ctlFn, acc) => {
        for (let i = 0; i < n; i++) {
          const ctl = ctlFn ? ctlFn() : w.autoControls();
          w.step(dt, ctl);
          if (acc) checkCars(acc);
        }
      };
      const acc = { below: 0, above: 0, nan: 0, worstBelow: 0, worstAbove: 0 };

      if (cfg.kind === 'drive') {
        stepN(Math.round((cfg.waitSec || 4) / dt), null, acc);
      } else if (cfg.kind === 'place_pack') {
        w.body.place(cfg.s, 0, cfg.speed, 0);
        let idx = 0;
        for (const c of w.cars) {
          if (c.isPlayer || idx >= cfg.packOffsets.length) continue;
          const cs = w.path.wrap(cfg.s + cfg.packOffsets[idx]);
          const p = w.path.at(cs);
          const cd = (idx % 2 ? 2.0 : -2.0);
          c.s = cs; c.d = cd; c.x = p.x + p.nx * cd; c.y = p.y; c.z = p.z + p.nz * cd; c.v = cfg.speed * 0.85;
          c._teleported = true;
          idx++;
        }
        stepN(48, null, acc);
      } else if (cfg.kind === 'crash_wall') {
        w.body.place(cfg.s, 0, cfg.speed, cfg.steer > 0 ? 0.35 : -0.35);
        stepN(Math.round((cfg.durSec || 0.5) / dt), () => ({ throttle: 1, brake: 0, steer: cfg.steer }), acc);
      } else if (cfg.kind === 'spam_r_behind') {
        w.body.place(cfg.s, 0, 12, 0);
        let idx = 0;
        for (const c of w.cars) {
          if (c.isPlayer || idx >= 6) continue;
          const cs = w.path.wrap(cfg.s - 12 - idx * 9);
          const p = w.path.at(cs);
          const cd = (idx % 3 - 1) * 1.4;
          c.s = cs; c.d = cd; c.x = p.x + p.nx * cd; c.y = p.y; c.z = p.z + p.nz * cd; c.v = 56;
          c._teleported = true;
          idx++;
        }
        stepN(24, null, acc);
        for (let k = 0; k < (cfg.repeat || 5) - 1; k++) {
          w.resetPlayer();
          stepN(8, null, acc);
        }
      } else if (cfg.kind === 'pit_lane') {
        const ld = w.path.pit && w.path.pit.laneD ? w.path.pit.laneD(cfg.s) : -14;
        w.body.place(cfg.s, ld != null ? ld : -14, 20, 0);
        w.body.inPitLane = true;
        stepN(12, null, acc);
      } else if (cfg.kind === 'tier_switch') {
        w.body.place(cfg.s, 0, 60, 0);
        stepN(24, null, acc);
        if (d.view && typeof d.view.setQuality === 'function') d.view.setQuality(cfg.tier);
      }

      // Snapshot rival Y right before final R press
      const preY = new Map();
      for (const c of w.cars) if (!c.isPlayer) preY.set(c.id, c.y);

      w.resetPlayer();
      const evs = w.drain();
      for (const ev of evs) d.view.event(ev);

      if (cfg.kind === 'tier_switch' && d.view && typeof d.view.setQuality === 'function') {
        d.view.setQuality('high');
      }

      let maxRivalVertDisp = 0;
      for (const c of w.cars) {
        if (!c.isPlayer && preY.has(c.id)) {
          const dy = Math.abs(c.y - preY.get(c.id));
          if (dy > maxRivalVertDisp) maxRivalVertDisp = dy;
        }
      }
      const b = w.body;
      const pr0 = w.path.project(b.x, b.z, b.s);
      const pt0 = w.path.at(pr0.s);
      const postResetSpeed = b.speed || 0;
      const postResetDy = b.y - pt0.y;

      // Advance 0.2 s after R (with real view.update every 1/60 s so chase cam & car meshes match live play)
      for (let f = 0; f < 12; f++) {
        const ctl = w.autoControls();
        w.step(dt, ctl); checkCars(acc);
        w.step(dt, ctl); checkCars(acc);
        for (const ev of w.drain()) d.view.event(ev);
        d.view.update(1 / 60, { paused: false, ctl });
      }
      d.view.render();
      if (d.hud) d.hud.update(1 / 60, { camera: d.view.camera, paused: false, auto: true });
      window.__resetAcc = acc;
      return {
        postResetSpeed: +postResetSpeed.toFixed(4),
        postResetDy: +postResetDy.toFixed(4),
        maxRivalVertDisp: +maxRivalVertDisp.toFixed(4),
        t02: { ...acc, playerSpeed: +(w.body.speed || 0).toFixed(2), playerS: +w.body.s.toFixed(1) },
      };
    }, sc);

    const png02 = path.join(OUT, `${sc.id}_02s.png`);
    await page.screenshot({ path: png02 });

    // Advance remaining 1.8 s (to 2.0 s total after R)
    const postStats = await page.evaluate(() => {
      const d = window.__drive;
      const w = d.world;
      const dt = 1 / 120;
      const acc = window.__resetAcc;
      const checkCars = () => {
        for (const c of w.cars) {
          if (c.status !== 'RUN' && c.status !== 'FIN') continue;
          if (!Number.isFinite(c.x) || !Number.isFinite(c.y) || !Number.isFinite(c.z)) { acc.nan++; continue; }
          const pr = w.path.project(c.x, c.z, c.s);
          const pt = w.path.at(pr.s);
          const dy = c.y - pt.y;
          if (dy < acc.worstBelow) acc.worstBelow = dy;
          if (dy > acc.worstAbove) acc.worstAbove = dy;
          if (dy < -0.04) acc.below++;
          if (dy > 0.40 && !c.airborne) acc.above++;
        }
      };
      for (let f = 0; f < 108; f++) {
        const ctl = w.autoControls();
        w.step(dt, ctl); checkCars();
        w.step(dt, ctl); checkCars();
        for (const ev of w.drain()) d.view.event(ev);
        d.view.update(1 / 60, { paused: false, ctl });
      }
      d.view.render();
      if (d.hud) d.hud.update(1 / 60, { camera: d.view.camera, paused: false, auto: true });
      const ps = w.physicsStats || {};
      return {
        below: acc.below,
        above: acc.above,
        nan: acc.nan,
        worstBelow: +acc.worstBelow.toFixed(4),
        worstAbove: +acc.worstAbove.toFixed(4),
        belowGroundFixes: ps.belowGroundFixes || 0,
        aboveGroundFixes: ps.aboveGroundFixes || 0,
        playerSpeed2s: +(w.body.speed || 0).toFixed(2),
      };
    });

    const png20 = path.join(OUT, `${sc.id}_20s.png`);
    await page.screenshot({ path: png20 });

    const row = {
      circuit: plan.circuit,
      id: sc.id,
      ...preStats,
      ...postStats,
      img02: path.basename(png02),
      img20: path.basename(png20),
    };
    results.push(row);
    console.log(
      `${sc.id.padEnd(24)} resetSpd=${row.postResetSpeed} dy=${row.postResetDy} rivDisp=${row.maxRivalVertDisp} `
      + `| 2s: below=${row.below} above=${row.above} nan=${row.nan} worstBelow=${row.worstBelow} fixes=${row.belowGroundFixes}`,
    );
  }
}

// Build 2 compact 4x3 contact strips (spa & monaco: 6 resets x 2 frames each = 12 panels per sheet)
const pyScript = `
import os, sys
from PIL import Image, ImageDraw
out_dir = sys.argv[1]
for prefix, fname in [('spa_', 'spa_resets_strip.png'), ('mon_', 'monaco_resets_strip.png')]:
    files = sorted([f for f in os.listdir(out_dir) if f.startswith(prefix) and f.endswith('.png')])
    if not files: continue
    tw, th = 420, 236
    cols = 4
    rows = (len(files) + cols - 1) // cols
    sheet = Image.new('RGB', (cols * tw, rows * (th + 20)), (18, 20, 26))
    draw = ImageDraw.Draw(sheet)
    for i, f in enumerate(files):
        im = Image.open(os.path.join(out_dir, f)).resize((tw, th), Image.LANCZOS)
        r, c = divmod(i, cols)
        x, y = c * tw, r * (th + 20)
        sheet.paste(im, (x, y + 20))
        draw.text((x + 6, y + 3), f.replace('.png', ''), fill=(235, 240, 245))
    sheet.save(os.path.join(out_dir, fname))
print('strips built')
`;
try { execFileSync('python3', ['-c', pyScript, OUT], { stdio: 'inherit' }); } catch (e) { console.warn('strip build skipped:', e.message); }

const summary = {
  totalResets: results.length,
  totalFrames: results.length * 2,
  totalBelow: results.reduce((a, r) => a + r.below, 0),
  totalAbove: results.reduce((a, r) => a + r.above, 0),
  totalNan: results.reduce((a, r) => a + r.nan, 0),
  errors,
  results,
};
fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify(summary, null, 2));
console.log('SUMMARY:', JSON.stringify({ totalResets: summary.totalResets, totalFrames: summary.totalFrames, totalBelow: summary.totalBelow, totalAbove: summary.totalAbove, totalNan: summary.totalNan, errorCount: errors.length }));

await browser.close();
server.close();
if (summary.totalBelow > 0 || summary.totalAbove > 0 || summary.totalNan > 0 || errors.length > 0) {
  process.exit(1);
}
