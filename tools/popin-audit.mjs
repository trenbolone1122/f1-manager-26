#!/usr/bin/env node
// Pop-in, streaming, and frame-pacing audit runner for GPU pod execution.
// Runs autopilot Drive laps (chase & cockpit) and 60s Watch sessions with camera cuts
// across circuits, weather, quality tiers, and forced governor shedding.
// Captures before/after crop pairs + pixel-diff heatmaps for the 30 worst visible events
// per run into compact JPEG contact sheets, and writes aggregated summary tables.
//
// Usage:
//   node tools/popin-audit.mjs --suite smoke --out /tmp/popin_smoke
//   node tools/popin-audit.mjs --suite core --shard 1/3 --out /tmp/popin_base
//   node tools/popin-audit.mjs --suite full --shard 1/3 --concurrency 2 --out /tmp/popin_full
//   node tools/popin-audit.mjs --suite fps --out /tmp/popin_fps   (--solo on pod)
//   node tools/popin-audit.mjs --merge /tmp/popin_base            (re-aggregate existing run JSONs)

import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { execSync, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.ktx2': 'image/ktx2',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
  '.bin': 'application/octet-stream',
};

function parseArgs(argv) {
  const opts = {
    suite: 'core',
    out: path.join(REPO_ROOT, 'out', 'streaming_engineer', 'audit'),
    shard: null,
    only: null,
    concurrency: 1,
    maxDriveSec: 120,
    watchSec: 60,
    merge: null,
    noSheets: false,
    root: REPO_ROOT,
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--suite' && argv[i + 1]) opts.suite = argv[++i];
    else if (a === '--out' && argv[i + 1]) opts.out = path.resolve(argv[++i]);
    else if (a === '--shard' && argv[i + 1]) opts.shard = argv[++i];
    else if (a === '--only' && argv[i + 1]) opts.only = argv[++i];
    else if (a === '--concurrency' && argv[i + 1]) opts.concurrency = Math.max(1, parseInt(argv[++i], 10) || 1);
    else if (a === '--max-drive-sec' && argv[i + 1]) opts.maxDriveSec = Math.max(10, parseInt(argv[++i], 10) || 120);
    else if (a === '--watch-sec' && argv[i + 1]) opts.watchSec = Math.max(8, parseInt(argv[++i], 10) || 60);
    else if (a === '--merge' && argv[i + 1]) opts.merge = path.resolve(argv[++i]);
    else if (a === '--root' && argv[i + 1]) opts.root = path.resolve(argv[++i]);
    else if (a === '--no-sheets') opts.noSheets = true;
  }
  return opts;
}

function buildMatrix(suite, opts) {
  const circuits = [
    { key: 'spa', circuit: 'spa', rain: 0, weather: 'dry' },
    { key: 'monaco', circuit: 'monaco', rain: 0, weather: 'dry' },
    { key: 'silverstone', circuit: 'silverstone', rain: 0, weather: 'dry' },
    { key: 'suzuka', circuit: 'suzuka', rain: 0, weather: 'dry' },
    { key: 'marina-bay', circuit: 'marina-bay', rain: 0, weather: 'dry' }, // night circuit automatically
    { key: 'spa-wet', circuit: 'spa', rain: 0.72, weather: 'wet' },
  ];

  if (suite === 'smoke') {
    return [
      { id: 'smoke_spa_drive_chase_high', mode: 'drive', cam: 'chase', tier: 'high', circuit: 'spa', rain: 0, weather: 'dry', forceShed: false, maxDriveSec: Math.min(20, opts.maxDriveSec) },
      { id: 'smoke_spa_watch_high', mode: 'watch', cam: 'tv', tier: 'high', circuit: 'spa', rain: 0, weather: 'dry', forceShed: false, watchSec: Math.min(18, opts.watchSec) },
    ];
  }

  if (suite === 'fps') {
    const runs = [];
    const fpsSpecs = [
      { key: 'spa', circuit: 'spa', rain: 0, weather: 'dry' },
      { key: 'monaco', circuit: 'monaco', rain: 0, weather: 'dry' },
      { key: 'marina-bay-wet', circuit: 'marina-bay', rain: 0.65, weather: 'wet' },
    ];
    for (const tier of ['high', 'med', 'low']) {
      for (const sp of fpsSpecs) {
        runs.push({
          id: `fps_${sp.key}_drive_chase_${tier}`,
          mode: 'drive',
          cam: 'chase',
          tier,
          circuit: sp.circuit,
          rain: sp.rain,
          weather: sp.weather,
          forceShed: false,
          maxDriveSec: 65,
          perfOnly: true,
        });
        runs.push({
          id: `fps_${sp.key}_watch_${tier}`,
          mode: 'watch',
          cam: 'tv',
          tier,
          circuit: sp.circuit,
          rain: sp.rain,
          weather: sp.weather,
          forceShed: false,
          watchSec: 45,
          perfOnly: true,
        });
      }
    }
    return runs;
  }

  const runs = [];
  if (suite === 'full') {
    for (const tier of ['high', 'med', 'low']) {
      for (const c of circuits) {
        runs.push({ id: `${c.key}_drive_chase_${tier}`, mode: 'drive', cam: 'chase', tier, circuit: c.circuit, rain: c.rain, weather: c.weather, forceShed: false });
        runs.push({ id: `${c.key}_drive_cockpit_${tier}`, mode: 'drive', cam: 'cockpit', tier, circuit: c.circuit, rain: c.rain, weather: c.weather, forceShed: false });
        runs.push({ id: `${c.key}_watch_${tier}`, mode: 'watch', cam: 'tv', tier, circuit: c.circuit, rain: c.rain, weather: c.weather, forceShed: false });
      }
    }
    // Governor forced shed worst-case runs (CPU throttle + forceShed)
    runs.push({ id: 'spa_drive_chase_shed', mode: 'drive', cam: 'chase', tier: 'high', circuit: 'spa', rain: 0, weather: 'dry', forceShed: true });
    runs.push({ id: 'monaco_drive_cockpit_shed', mode: 'drive', cam: 'cockpit', tier: 'high', circuit: 'monaco', rain: 0, weather: 'dry', forceShed: true });
    runs.push({ id: 'marina-bay_watch_shed', mode: 'watch', cam: 'tv', tier: 'high', circuit: 'marina-bay', rain: 0, weather: 'dry', forceShed: true });
    return runs;
  }

  // Default 'core' suite: covers every circuit, chase + cockpit + watch, every tier (high, med, low), and forced shed.
  for (const c of circuits) {
    runs.push({ id: `${c.key}_drive_chase_high`, mode: 'drive', cam: 'chase', tier: 'high', circuit: c.circuit, rain: c.rain, weather: c.weather, forceShed: false });
    runs.push({ id: `${c.key}_drive_cockpit_high`, mode: 'drive', cam: 'cockpit', tier: 'high', circuit: c.circuit, rain: c.rain, weather: c.weather, forceShed: false });
    runs.push({ id: `${c.key}_watch_high`, mode: 'watch', cam: 'tv', tier: 'high', circuit: c.circuit, rain: c.rain, weather: c.weather, forceShed: false });
  }
  for (const tier of ['med', 'low']) {
    for (const c of circuits) {
      runs.push({ id: `${c.key}_drive_chase_${tier}`, mode: 'drive', cam: 'chase', tier, circuit: c.circuit, rain: c.rain, weather: c.weather, forceShed: false });
      runs.push({ id: `${c.key}_watch_${tier}`, mode: 'watch', cam: 'tv', tier, circuit: c.circuit, rain: c.rain, weather: c.weather, forceShed: false });
    }
    // Cockpit checks on representative circuits for med & low
    runs.push({ id: `monaco_drive_cockpit_${tier}`, mode: 'drive', cam: 'cockpit', tier, circuit: 'monaco', rain: 0, weather: 'dry', forceShed: false });
    runs.push({ id: `spa-wet_drive_cockpit_${tier}`, mode: 'drive', cam: 'cockpit', tier, circuit: 'spa', rain: 0.72, weather: 'wet', forceShed: false });
  }
  // Forced governor shed worst-case runs (CPU throttle + forceShed)
  runs.push({ id: 'spa_drive_chase_shed', mode: 'drive', cam: 'chase', tier: 'high', circuit: 'spa', rain: 0, weather: 'dry', forceShed: true });
  runs.push({ id: 'monaco_drive_cockpit_shed', mode: 'drive', cam: 'cockpit', tier: 'high', circuit: 'monaco', rain: 0, weather: 'dry', forceShed: true });
  runs.push({ id: 'marina-bay_watch_shed', mode: 'watch', cam: 'tv', tier: 'high', circuit: 'marina-bay', rain: 0, weather: 'dry', forceShed: true });
  return runs;
}

function loadPlaywright() {
  const require = createRequire(import.meta.url);
  const candidates = [];
  try {
    const groot = execSync('npm root -g', { encoding: 'utf8' }).trim();
    candidates.push(path.join(groot, 'playwright-core'));
  } catch (_) {}
  candidates.push('playwright-core', 'playwright');
  for (const c of candidates) {
    try {
      return require(c);
    } catch (_) {}
  }
  throw new Error('Could not locate playwright-core. Run this tool on the GPU pod.');
}

function startStaticServer(rootDir) {
  return new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      try {
        const cleanUrl = decodeURIComponent((req.url || '/').split('?')[0]);
        let rel = cleanUrl.endsWith('/') ? cleanUrl + 'index.html' : cleanUrl;
        rel = rel.replace(/^\/+/, '');
        const full = path.resolve(rootDir, rel);
        if (!full.startsWith(path.resolve(rootDir))) {
          res.writeHead(403);
          res.end();
          return;
        }
        fs.readFile(full, (err, data) => {
          if (err) {
            res.writeHead(404);
            res.end();
            return;
          }
          const ext = path.extname(full).toLowerCase();
          res.writeHead(200, { 'content-type': MIME[ext] || 'application/octet-stream', 'cache-control': 'no-store' });
          res.end(data);
        });
      } catch (err) {
        res.writeHead(500);
        res.end(String(err));
      }
    });
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      resolve({ srv, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

// Injected before page scripts: verifies zero WebGL context loss and counts all shader link attempts & failures.
const WEBGL_GUARD_INIT = () => {
  const P = WebGL2RenderingContext.prototype;
  const srcMap = new WeakMap();
  const progShaders = new WeakMap();
  const D = (window.__glGuard = { lost: 0, links: [], fails: [] });
  const oSS = P.shaderSource;
  P.shaderSource = function (s, t) {
    srcMap.set(s, t);
    return oSS.call(this, s, t);
  };
  const oAS = P.attachShader;
  P.attachShader = function (p, s) {
    let a = progShaders.get(p);
    if (!a) progShaders.set(p, (a = []));
    a.push(s);
    return oAS.call(this, p, s);
  };
  const nameOf = (p) => (progShaders.get(p) || []).map((s) => {
    const t = srcMap.get(s) || '';
    const n = t.match(/#define SHADER_NAME (\S+)/);
    const ty = t.match(/#define SHADER_TYPE (\S+)/);
    return `${ty ? ty[1] : '?'}:${n ? n[1] : '?'}`;
  }).join('+');
  const oLP = P.linkProgram;
  P.linkProgram = function (p) {
    D.links.push([Math.round(performance.now()), nameOf(p)]);
    return oLP.call(this, p);
  };
  const oGP = P.getProgramParameter;
  P.getProgramParameter = function (p, e) {
    const r = oGP.call(this, p, e);
    if (e === this.LINK_STATUS && r === false && D.fails.length < 40) {
      D.fails.push({ t: Math.round(performance.now()), name: nameOf(p), lost: this.isContextLost() });
    }
    return r;
  };
  window.addEventListener('webglcontextlost', () => { D.lost++; }, true);
};

function buildContactSheet(outJpgPath, payload) {
  const tmpJson = outJpgPath + '.tmp.json';
  fs.writeFileSync(tmpJson, JSON.stringify(payload));
  const pyCode = `
import sys, json, base64, io
from PIL import Image, ImageDraw, ImageChops, ImageOps

with open(sys.argv[1], 'r') as f:
    data = json.load(f)
out_path = sys.argv[2]
caps = data.get('captures', [])[:30]

CROP_W, CROP_H = 160, 120
COLS = 2
PAD = 6
HEADER_H = 40
CELL_TEXT_H = 32
TILE_W = CROP_W * 3 + 12
TILE_H = CROP_H + CELL_TEXT_H + 6
ROWS = max(1, (len(caps) + COLS - 1) // COLS)

W = PAD + COLS * (TILE_W + PAD)
H = HEADER_H + PAD + ROWS * (TILE_H + PAD)
sheet = Image.new('RGB', (W, H), (14, 16, 22))
draw = ImageDraw.Draw(sheet)

meta = data.get('meta', {})
perf = data.get('perf', {})
banner = (
    f"{meta.get('id','run')} | {meta.get('circuit')} {meta.get('mode')} cam={meta.get('cam')} "
    f"tier={meta.get('tier')} shed={meta.get('forceShed')} | "
    f"fps={perf.get('fps',0)} p99={perf.get('p99Ms',0)}ms hitch>50={perf.get('hitchesOver50ms',0)} "
    f"links={data.get('glLinksAfterReady',0)} uploads={data.get('glUploadsAfterReady',0)} "
    f"caps={len(caps)}"
)
draw.rectangle([0, 0, W, HEADER_H], fill=(24, 29, 40))
draw.text((10, 14), banner[:165], fill=(235, 240, 250))

def decode_b64(url):
    b64 = url.split(',', 1)[1] if ',' in url else url
    return Image.open(io.BytesIO(base64.b64decode(b64))).convert('RGB').resize((CROP_W, CROP_H))

if not caps:
    draw.text((20, HEADER_H + 40), "ZERO visible unoccluded pop-in captures above threshold.", fill=(110, 235, 145))
else:
    for idx, c in enumerate(caps):
        col = idx % COLS
        row = idx // COLS
        x0 = PAD + col * (TILE_W + PAD)
        y0 = HEADER_H + PAD + row * (TILE_H + PAD)
        draw.rectangle([x0, y0, x0 + TILE_W, y0 + TILE_H], fill=(22, 26, 35), outline=(52, 60, 76))
        ev = c.get('event', {})
        diff = c.get('diff', {})
        im_a = decode_b64(c['beforeUrl'])
        im_b = decode_b64(c['afterUrl'])
        raw_diff = ImageChops.difference(im_a, im_b)
        amp_diff = raw_diff.point(lambda p: min(255, p * 4))

        box = diff.get('boxInCrop')
        if box and len(box) == 4:
            bx0, by0, bx1, by1 = [int(v) for v in box]
            ImageDraw.Draw(im_a).rectangle([bx0, by0, bx1, by1], outline=(70, 235, 120), width=1)
            ImageDraw.Draw(im_b).rectangle([bx0, by0, bx1, by1], outline=(250, 90, 90), width=1)
            ImageDraw.Draw(amp_diff).rectangle([bx0, by0, bx1, by1], outline=(255, 220, 70), width=1)

        sheet.paste(im_a, (x0 + 3, y0 + CELL_TEXT_H))
        sheet.paste(im_b, (x0 + 6 + CROP_W, y0 + CELL_TEXT_H))
        sheet.paste(amp_diff, (x0 + 9 + CROP_W * 2, y0 + CELL_TEXT_H))

        lod_str = f"L{ev.get('lodBefore')}->L{ev.get('lodAfter')}" if ev.get('lodBefore') is not None or ev.get('lodAfter') is not None else f"v{int(bool(ev.get('visBefore')))}->{int(bool(ev.get('visAfter')))}"
        fade_tag = " [FADE]" if ev.get('ditherFade') else ""
        line1 = f"#{idx+1} [{ev.get('cls')}] {str(ev.get('id',''))[:32]} {ev.get('kind')} {lod_str}{fade_tag}"
        line2 = f"d={ev.get('dist',0)}m H={ev.get('projH',0)}px tris={ev.get('trisBefore',0)}->{ev.get('trisAfter',0)} | diff mean={diff.get('mean',0)} p95={diff.get('p95',0)} chg={diff.get('changedPct',0)}%"
        draw.text((x0 + 5, y0 + 3), line1[:92], fill=(245, 245, 250))
        draw.text((x0 + 5, y0 + 18), line2[:92], fill=(175, 210, 245))
        draw.text((x0 + 6, y0 + CELL_TEXT_H + 2), "BEFORE", fill=(110, 255, 150))
        draw.text((x0 + 9 + CROP_W, y0 + CELL_TEXT_H + 2), "AFTER", fill=(255, 120, 120))
        draw.text((x0 + 12 + CROP_W * 2, y0 + CELL_TEXT_H + 2), "DIFF x4", fill=(255, 230, 110))

sheet.save(out_path, 'JPEG', quality=70, optimize=True)
`;
  const res = spawnSync('python3', ['-c', pyCode, tmpJson, outJpgPath], { encoding: 'utf8' });
  try { fs.unlinkSync(tmpJson); } catch (_) {}
  if (res.status !== 0) {
    throw new Error(`Contact sheet generation failed: ${res.stderr || res.stdout}`);
  }
}

async function runSingleScenario(chromium, baseUrl, spec, opts) {
  const tWall0 = Date.now();
  const browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: [
      '--headless=new',
      '--no-sandbox',
      '--use-angle=gl-egl',
      '--ignore-gpu-blocklist',
      '--enable-gpu-rasterization',
      '--mute-audio',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
    ],
  });

  const pageErrors = [];
  const consoleErrors = [];
  const httpErrors = [];

  try {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    await page.addInitScript(WEBGL_GUARD_INIT);

    page.on('pageerror', (err) => pageErrors.push(String(err).slice(0, 220)));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text().slice(0, 180));
    });
    page.on('response', (resp) => {
      if (resp.status() >= 400) httpErrors.push(`${resp.status()} ${resp.url().slice(-90)}`);
    });

    const cdp = await context.newCDPSession(page);

    let url;
    if (spec.mode === 'drive') {
      const qs = new URLSearchParams({
        circuit: spec.circuit,
        mode: 'race',
        laps: '3',
        rain: String(spec.rain || 0),
        quality: spec.tier,
        cam: spec.cam || 'chase',
        go: '1',
        auto: '1',
        mute: '1',
        popinAudit: '1',
        ...(spec.perfOnly ? { popinNoCapture: '1' } : {}),
      });
      url = `${baseUrl}/drive.html?${qs.toString()}`;
    } else {
      const qs = new URLSearchParams({
        type: 'race',
        circuit: spec.circuit,
        laps: '12',
        weather: spec.weather || 'dry',
        q: spec.tier,
        autostart: '1',
        popinAudit: '1',
        ...(spec.perfOnly ? { popinNoCapture: '1' } : {}),
      });
      url = `${baseUrl}/dev/fm_race_engineer-session.html?${qs.toString()}`;
    }

    const tNav0 = Date.now();
    await page.goto(url, { waitUntil: 'load', timeout: 120000 });

    if (spec.mode === 'drive') {
      await page.waitForFunction(
        () => !!(window.__drive && window.__drive.world && window.__drive.running && window.__drive.world.phase !== 'loading' && window.__popinAudit && window.__popinAudit.phase === 'ready'),
        null,
        { timeout: 240000 },
      );
    } else {
      await page.waitForFunction(
        () => !!(window.__fm && window.__fm.ready && window.__fm.view && window.__popinAudit && window.__popinAudit.phase === 'ready'),
        null,
        { timeout: 240000 },
      );
    }
    const readyMs = Date.now() - tNav0;

    // Wait 1.0s to settle initial frame, then apply forced governor shed if requested
    await page.waitForTimeout(1000);
    if (spec.forceShed) {
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 5 });
      await page.evaluate(() => {
        if (window.__popinAudit && typeof window.__popinAudit.forceGovernorShed === 'function') {
          window.__popinAudit.forceGovernorShed(6);
        }
      });
    }

    let driveEndInfo = null;
    if (spec.mode === 'drive') {
      const maxSec = spec.maxDriveSec || opts.maxDriveSec;
      const startInfo = await page.evaluate(() => {
        const w = window.__drive.world;
        const b = w.body;
        return {
          lap0: b.lap ?? 1,
          s0: b.s ?? 0,
          trackLen: (w.track && w.track.length) || 5000,
        };
      });
      let prevS = startInfo.s0;
      let distCovered = 0;
      const tLoop0 = Date.now();
      while ((Date.now() - tLoop0) / 1000 < maxSec) {
        await page.waitForTimeout(500);
        const st = await page.evaluate(() => {
          const w = window.__drive.world;
          const b = w.body;
          return {
            lap: b.lap ?? 1,
            s: b.s ?? 0,
            speedKmh: Math.round((b.speed || 0) * 3.6),
            phase: w.phase,
            lost: window.__glGuard ? window.__glGuard.lost : 0,
          };
        });
        if (st.lost > 0) throw new Error(`webglcontextlost (${st.lost}) during ${spec.id}`);
        let ds = st.s - prevS;
        if (ds < -startInfo.trackLen * 0.5) ds += startInfo.trackLen;
        if (ds > 0 && ds < startInfo.trackLen * 0.4) distCovered += ds;
        prevS = st.s;

        const elapsed = (Date.now() - tLoop0) / 1000;
        if ((st.lap > startInfo.lap0 && elapsed > 35) || distCovered >= startInfo.trackLen * 1.02) {
          driveEndInfo = { completedLap: true, elapsedSec: +elapsed.toFixed(1), distM: Math.round(distCovered), trackLen: Math.round(startInfo.trackLen) };
          break;
        }
      }
      if (!driveEndInfo) {
        driveEndInfo = { completedLap: false, elapsedSec: +((Date.now() - tLoop0) / 1000).toFixed(1), distM: Math.round(distCovered), trackLen: Math.round(startInfo.trackLen) };
      }
    } else {
      // Watch mode: 60s with TV / helicopter / chase / pit / onboard cuts and focus switches
      const watchSec = spec.watchSec || opts.watchSec;
      const cams = ['tv', 'heli', 'tv', 'chase', 'heli', 'pit', 'tv', 'heli', 'onboard', 'tv'];
      const drivers = await page.evaluate(() => (window.__fm && window.__fm.config && window.__fm.config.grid) ? window.__fm.config.grid.slice(0, 12) : []);
      const stepMs = 6000;
      const steps = Math.max(2, Math.ceil((watchSec * 1000) / stepMs));
      const tWatch0 = Date.now();
      for (let i = 0; i < steps; i++) {
        const camName = cams[i % cams.length];
        const focusId = drivers.length ? drivers[(i * 3) % drivers.length] : null;
        await page.evaluate(({ camName, focusId }) => {
          if (window.__fm && window.__fm.api) {
            if (focusId) window.__fm.api.focus(focusId);
            window.__fm.api.camera(camName);
          }
        }, { camName, focusId });
        const rem = (watchSec * 1000) - (Date.now() - tWatch0);
        if (rem <= 0) break;
        await page.waitForTimeout(Math.min(stepMs, rem));
        const lost = await page.evaluate(() => (window.__glGuard ? window.__glGuard.lost : 0));
        if (lost > 0) throw new Error(`webglcontextlost (${lost}) during ${spec.id}`);
      }
    }

    if (spec.forceShed) {
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    }

    // Collect full audit report + WebGL context integrity assertion
    const collected = await page.evaluate(() => {
      const report = window.__popinAudit ? window.__popinAudit.getReport({ maxCaptures: 30 }) : null;
      let ctxLostNow = null;
      let rendererName = null;
      try {
        const r = (window.__drive && window.__drive.view && window.__drive.view.renderer) ||
          (window.__fm && window.__fm.view && window.__fm.view.renderer) || null;
        if (r) {
          const gl = r.getContext();
          ctxLostNow = gl.isContextLost();
          const dbg = gl.getExtension('WEBGL_debug_renderer_info');
          rendererName = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
        }
      } catch (e) {
        ctxLostNow = 'err:' + String(e);
      }
      const glGuard = window.__glGuard || { lost: -1, links: [], fails: [] };
      return {
        report,
        ctxLostNow,
        rendererName,
        webglLostEvents: glGuard.lost,
        webglLinkFails: glGuard.fails.length,
        webglLinkFailSamples: glGuard.fails.slice(0, 6),
      };
    });

    if (collected.webglLostEvents !== 0 || collected.ctxLostNow !== false) {
      throw new Error(`WebGL integrity check failed for ${spec.id}: lostEvents=${collected.webglLostEvents}, ctxLostNow=${collected.ctxLostNow}`);
    }
    if (!collected.report) {
      throw new Error(`window.__popinAudit missing for ${spec.id}`);
    }

    const { captures, ...reportLite } = collected.report;

    // Save JPEG contact sheet of top 30 captures (unless --no-sheets or perfOnly)
    let sheetRel = null;
    if (!opts.noSheets && !spec.perfOnly) {
      const sheetsDir = path.join(opts.out, 'sheets');
      fs.mkdirSync(sheetsDir, { recursive: true });
      const sheetPath = path.join(sheetsDir, `${spec.id}.jpg`);
      buildContactSheet(sheetPath, {
        meta: spec,
        perf: reportLite.perf,
        glLinksAfterReady: reportLite.glLinksAfterReady,
        glUploadsAfterReady: reportLite.glUploadsAfterReady,
        captures,
      });
      sheetRel = path.relative(opts.out, sheetPath);
    }

    // Build compact run summary JSON (no raw base64 images stored on disk)
    const runRecord = {
      id: spec.id,
      spec,
      readyMs,
      wallSec: +((Date.now() - tWall0) / 1000).toFixed(1),
      driveEndInfo,
      rendererName: collected.rendererName,
      webglLostEvents: collected.webglLostEvents,
      ctxLostNow: collected.ctxLostNow,
      webglLinkFails: collected.webglLinkFails,
      pageErrors: pageErrors.slice(0, 5),
      consoleErrors: consoleErrors.slice(0, 5),
      httpErrors: httpErrors.slice(0, 5),
      sheet: sheetRel,
      captureSummaries: captures.map((c) => ({
        rank: c.rank,
        score: c.score,
        cls: c.event.cls,
        id: c.event.id,
        kind: c.event.kind,
        dist: c.event.dist,
        projH: c.event.projH,
        lodBefore: c.event.lodBefore,
        lodAfter: c.event.lodAfter,
        visBefore: c.event.visBefore,
        visAfter: c.event.visAfter,
        trisBefore: c.event.trisBefore,
        trisAfter: c.event.trisAfter,
        ditherFade: c.event.ditherFade,
        diffMean: c.diff.mean,
        diffP95: c.diff.p95,
        diffChangedPct: c.diff.changedPct,
      })),
      ...reportLite,
    };

    const runsDir = path.join(opts.out, 'runs');
    fs.mkdirSync(runsDir, { recursive: true });
    fs.writeFileSync(path.join(runsDir, `${spec.id}.json`), JSON.stringify(runRecord, null, 2));

    // Console one-liner for live progress
    const totalVis3 = Object.values(reportLite.byClass || {}).reduce((a, r) => a + (r.nonFadeOver3px || 0), 0);
    const worstH = Object.values(reportLite.byClass || {}).reduce((m, r) => Math.max(m, r.worstProjH || 0), 0);
    const worstDiff = Object.values(reportLite.byClass || {}).reduce((m, r) => Math.max(m, r.worstDiffMean || 0), 0);
    console.log(
      `[PASS] ${spec.id} | ${reportLite.perf.fps}fps p99=${reportLite.perf.p99Ms}ms hitch50=${reportLite.perf.hitchesOver50ms} ` +
      `links=${reportLite.glLinksAfterReady} upl=${reportLite.glUploadsAfterReady} | ` +
      `nonFade>3px=${totalVis3} worstH=${worstH}px worstDiff=${worstDiff} | ${runRecord.wallSec}s`
    );
    return runRecord;
  } finally {
    await browser.close();
  }
}

function aggregateRuns(outDir) {
  const runsDir = path.join(outDir, 'runs');
  if (!fs.existsSync(runsDir)) {
    throw new Error(`No runs directory at ${runsDir}`);
  }
  const files = fs.readdirSync(runsDir).filter((f) => f.endsWith('.json')).sort();
  const runs = files.map((f) => JSON.parse(fs.readFileSync(path.join(runsDir, f), 'utf8')));

  const byClassAll = {};
  const byTierClass = {};
  const floraOffenders = { tree: [], bush: [], grass: [] };

  function ensure(map, k) {
    if (!map[k]) {
      map[k] = {
        runsHit: 0,
        total: 0,
        visible: 0,
        visibleOver3px: 0,
        nonFadeOver3px: 0,
        worstProjH: 0,
        worstDiffMean: 0,
        worstDiffP95: 0,
        worstRun: '',
        worstEvent: null,
      };
    }
    return map[k];
  }

  for (const r of runs) {
    const tierKey = r.spec && r.spec.forceShed ? 'shed' : (r.spec ? r.spec.tier : 'unknown');
    if (!byTierClass[tierKey]) byTierClass[tierKey] = {};

    for (const [cls, rec] of Object.entries(r.byClass || {})) {
      for (const dst of [ensure(byClassAll, cls), ensure(byTierClass[tierKey], cls)]) {
        if (rec.total > 0) dst.runsHit++;
        dst.total += rec.total || 0;
        dst.visible += rec.visible || 0;
        dst.visibleOver3px += rec.visibleOver3px || 0;
        dst.nonFadeOver3px += rec.nonFadeOver3px || 0;
        if ((rec.worstProjH || 0) > dst.worstProjH) {
          dst.worstProjH = rec.worstProjH;
          dst.worstRun = r.id;
        }
        if ((rec.worstDiffMean || 0) > dst.worstDiffMean) dst.worstDiffMean = rec.worstDiffMean;
        if ((rec.worstDiffP95 || 0) > dst.worstDiffP95) dst.worstDiffP95 = rec.worstDiffP95;
      }
    }

    for (const cap of (r.captureSummaries || [])) {
      const dst = ensure(byClassAll, cap.cls);
      if (!dst.worstEvent || cap.projH > dst.worstEvent.projH) {
        dst.worstEvent = { run: r.id, ...cap };
      }
      if (cap.cls === 'tree' || cap.cls === 'bush' || cap.cls === 'grass') {
        floraOffenders[cap.cls].push({ run: r.id, tier: tierKey, circuit: r.spec.circuit, ...cap });
      }
    }
    for (const wv of (r.worstVisible || [])) {
      if ((wv.cls === 'tree' || wv.cls === 'bush' || wv.cls === 'grass') && wv.projH > 3) {
        floraOffenders[wv.cls].push({
          run: r.id,
          tier: tierKey,
          circuit: r.spec.circuit,
          cls: wv.cls,
          id: wv.id,
          kind: wv.kind,
          dist: wv.dist,
          projH: wv.projH,
          lodBefore: wv.lodBefore,
          lodAfter: wv.lodAfter,
          visBefore: wv.visBefore,
          visAfter: wv.visAfter,
          trisBefore: wv.trisBefore,
          trisAfter: wv.trisAfter,
          ditherFade: wv.ditherFade,
          diffMean: wv.pixelDiff ? wv.pixelDiff.mean : null,
          diffP95: wv.pixelDiff ? wv.pixelDiff.p95 : null,
        });
      }
    }
  }

  for (const k of ['tree', 'bush', 'grass']) {
    floraOffenders[k].sort((a, b) => (b.projH || 0) - (a.projH || 0));
    floraOffenders[k] = floraOffenders[k].slice(0, 60);
  }

  const runTable = runs.map((r) => {
    const nonFade3 = Object.values(r.byClass || {}).reduce((a, v) => a + (v.nonFadeOver3px || 0), 0);
    const vis3 = Object.values(r.byClass || {}).reduce((a, v) => a + (v.visibleOver3px || 0), 0);
    const worstH = Object.values(r.byClass || {}).reduce((m, v) => Math.max(m, v.worstProjH || 0), 0);
    const worstDiff = Object.values(r.byClass || {}).reduce((m, v) => Math.max(m, v.worstDiffMean || 0), 0);
    return {
      id: r.id,
      circuit: r.spec.circuit,
      mode: r.spec.mode,
      cam: r.spec.cam,
      tier: r.spec.forceShed ? 'shed' : r.spec.tier,
      rain: r.spec.rain,
      fps: r.perf.fps,
      p99Ms: r.perf.p99Ms,
      worstMs: r.perf.worstMs,
      hitches50: r.perf.hitchesOver50ms,
      streamHitches50: r.perf.streamingHitchesOver50ms,
      avgCalls: r.perf.avgCalls,
      avgTris: r.perf.avgTris,
      linksAfterReady: r.glLinksAfterReady,
      uploadsAfterReady: r.glUploadsAfterReady,
      visOver3px: vis3,
      nonFadeOver3px: nonFade3,
      worstProjH: +worstH.toFixed(1),
      worstDiffMean: +worstDiff.toFixed(1),
      sheet: r.sheet,
    };
  });

  const summary = {
    generatedAt: new Date().toISOString(),
    runCount: runs.length,
    byClass: byClassAll,
    byTierClass,
    runs: runTable,
    floraOffenders,
  };
  fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify(summary, null, 2));

  // Write human-readable Markdown report
  const lines = [];
  lines.push(`# Pop-in Audit Summary (${runs.length} runs)`);
  lines.push('');
  lines.push('## Events by Class (All Runs)');
  lines.push('| Class | Runs | Total | Visible | Vis >3px | Non-Fade >3px | Worst H (px) | Worst Diff Mean | Worst Diff P95 | Worst Run |');
  lines.push('|---|---:|---:|---:|---:|---:|---:|---:|---:|---|');
  const sortedClasses = Object.entries(byClassAll).sort((a, b) => (b[1].nonFadeOver3px - a[1].nonFadeOver3px) || (b[1].worstProjH - a[1].worstProjH));
  for (const [cls, v] of sortedClasses) {
    lines.push(`| ${cls} | ${v.runsHit} | ${v.total} | ${v.visible} | ${v.visibleOver3px} | ${v.nonFadeOver3px} | ${v.worstProjH.toFixed(1)} | ${v.worstDiffMean.toFixed(1)} | ${v.worstDiffP95.toFixed(1)} | ${v.worstRun} |`);
  }
  lines.push('');
  lines.push('## By Tier');
  for (const tier of ['high', 'med', 'low', 'shed']) {
    const m = byTierClass[tier];
    if (!m) continue;
    lines.push(`### Tier: ${tier}`);
    lines.push('| Class | Total | Vis >3px | Non-Fade >3px | Worst H (px) | Worst Diff Mean |');
    lines.push('|---|---:|---:|---:|---:|---:|');
    for (const [cls, v] of Object.entries(m).sort((a, b) => (b[1].nonFadeOver3px - a[1].nonFadeOver3px) || (b[1].worstProjH - a[1].worstProjH))) {
      lines.push(`| ${cls} | ${v.total} | ${v.visibleOver3px} | ${v.nonFadeOver3px} | ${v.worstProjH.toFixed(1)} | ${v.worstDiffMean.toFixed(1)} |`);
    }
    lines.push('');
  }
  lines.push('## Per-Run Metrics');
  lines.push('| Run | FPS | p99 ms | Hitch>50 | Calls | Tris | Links | Uploads | NonFade>3px | Worst H | Worst Diff |');
  lines.push('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
  for (const r of runTable) {
    lines.push(`| ${r.id} | ${r.fps} | ${r.p99Ms} | ${r.hitches50} | ${r.avgCalls} | ${r.avgTris} | ${r.linksAfterReady} | ${r.uploadsAfterReady} | ${r.nonFadeOver3px} | ${r.worstProjH} | ${r.worstDiffMean} |`);
  }
  fs.writeFileSync(path.join(outDir, 'summary.md'), lines.join('\n') + '\n');
  console.log(`\nAggregated ${runs.length} runs -> ${path.join(outDir, 'summary.md')}`);
  return summary;
}

async function main() {
  const opts = parseArgs(process.argv);
  if (opts.merge) {
    aggregateRuns(opts.merge);
    return;
  }

  fs.mkdirSync(opts.out, { recursive: true });
  let matrix = buildMatrix(opts.suite, opts);
  if (opts.only) {
    const pats = opts.only.split(',').map((s) => s.trim()).filter(Boolean);
    matrix = matrix.filter((r) => pats.some((p) => r.id.includes(p) || r.circuit === p || r.tier === p));
  }
  if (opts.shard) {
    const [kStr, nStr] = opts.shard.split('/');
    const k = parseInt(kStr, 10);
    const n = parseInt(nStr, 10);
    if (!(k >= 1 && k <= n)) throw new Error(`Invalid --shard ${opts.shard}`);
    matrix = matrix.filter((_, idx) => (idx % n) === (k - 1));
  }

  console.log(`popin-audit: suite=${opts.suite} runs=${matrix.length} concurrency=${opts.concurrency} out=${opts.out}`);
  if (matrix.length === 0) return;

  const { chromium } = loadPlaywright();
  const { srv, baseUrl } = await startStaticServer(opts.root);
  const failures = [];

  try {
    let cursor = 0;
    async function worker() {
      while (cursor < matrix.length) {
        const idx = cursor++;
        const spec = matrix[idx];
        try {
          await runSingleScenario(chromium, baseUrl, spec, opts);
        } catch (err) {
          console.error(`[FAIL] ${spec.id}: ${err && err.message ? err.message : err}`);
          failures.push({ id: spec.id, error: String(err && err.stack || err).slice(0, 500) });
        }
      }
    }
    const workers = Array.from({ length: Math.min(opts.concurrency, matrix.length) }, () => worker());
    await Promise.all(workers);
  } finally {
    srv.close();
  }

  if (fs.existsSync(path.join(opts.out, 'runs'))) {
    aggregateRuns(opts.out);
  }
  if (failures.length > 0) {
    fs.writeFileSync(path.join(opts.out, `failures_${opts.shard ? opts.shard.replace('/', 'of') : 'all'}.json`), JSON.stringify(failures, null, 2));
    console.error(`${failures.length} run(s) failed.`);
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
