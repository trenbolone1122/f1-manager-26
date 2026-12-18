// Deterministic night/dusk lighting verification & BEFORE/AFTER sheet generator.
// Runs ONE browser launch to capture:
//   - 6 night/dusk circuits (marina-bay, las-vegas, jeddah, sakhir, lusail, yas-marina):
//       chase (dry), cockpit (dry), trackside (close foliage/facade/corridor), wet (rain=0.80 storm)
//   - 2 daytime control circuits (spa, monza):
//       chase (dry), cockpit (dry) — for pixel-wise invariance check
//
// Usage:
//   node dev/sky-night-compare.mjs --out out/sky/night-before --tag BEFORE
//   node dev/sky-night-compare.mjs --out out/sky/night-after --tag AFTER --compare out/sky/night-before --sheets out/sky/night-sheets
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const has = (k) => process.argv.includes('--' + k);
const ROOT = path.resolve(arg('root', path.resolve(path.dirname(new URL(import.meta.url).pathname), '..')));
const OUT = path.resolve(arg('out', 'out/sky/night-before'));
const TAG = arg('tag', 'BEFORE');
const COMPARE_DIR = arg('compare', '');
const SHEETS_DIR = arg('sheets', '');
const ONLY_RAW = arg('only', '');
const ONLY = ONLY_RAW ? new Set(ONLY_RAW.split(',').map((s) => s.trim()).filter(Boolean)) : null;
const STITCH_ONLY = has('stitch-only');

fs.mkdirSync(OUT, { recursive: true });
if (SHEETS_DIR) fs.mkdirSync(path.resolve(SHEETS_DIR), { recursive: true });

const SPOTS = JSON.parse(fs.readFileSync(path.join(ROOT, 'dev/audit_spots.json'), 'utf8'));
const NIGHT_CIRCUITS = ['marina-bay', 'las-vegas', 'jeddah', 'sakhir', 'lusail', 'yas-marina'];
const DAY_CIRCUITS = ['spa', 'monza'];

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.json': 'application/json', '.woff2': 'font/woff2', '.glb': 'model/gltf-binary',
  '.hdr': 'application/octet-stream', '.ktx2': 'image/ktx2', '.wasm': 'application/wasm',
  '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.bin': 'application/octet-stream',
};

let chromium;
try { ({ chromium } = await import('playwright-core')); }
catch { const g = execSync('npm root -g').toString().trim(); ({ chromium } = createRequire(g + '/')('playwright-core')); }

const FLAGS = (process.env.CHROME_FLAGS || '--use-angle=gl-egl --ignore-gpu-blocklist --enable-gpu-rasterization')
  .split(' ').concat(['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--hide-scrollbars']);
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: FLAGS });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });

const errors = [];
const warnings = [];
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(`[error] ${m.text()}`.slice(0, 320));
  else if (m.type() === 'warning') warnings.push(`[warn] ${m.text()}`.slice(0, 320));
});
page.on('pageerror', (e) => errors.push('[pageerror] ' + String(e && e.stack || e).slice(0, 400)));

async function computeImageStats(pngPath) {
  const b64 = 'data:image/png;base64,' + fs.readFileSync(pngPath).toString('base64');
  return await page.evaluate(async (src) => {
    const img = new Image();
    img.src = src;
    await img.decode();
    const cv = document.createElement('canvas');
    cv.width = img.width; cv.height = img.height;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, cv.width, cv.height).data;
    const W = cv.width, H = cv.height;
    const region = (y0, y1, x0 = 0, x1 = W) => {
      let sum = 0, n = 0, clipped = 0, dark = 0;
      const hist = new Uint32Array(256);
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = (y * W + x) * 4;
          const r = d[i], g = d[i + 1], b = d[i + 2];
          const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          sum += l; n++;
          hist[Math.min(255, Math.max(0, Math.round(l)))]++;
          if (r >= 250 && g >= 250 && b >= 250) clipped++;
          if (l < 16) dark++;
        }
      }
      const pct = (q) => {
        let acc = 0, target = n * q;
        for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= target) return v; }
        return 255;
      };
      return {
        mean: +(sum / Math.max(1, n)).toFixed(1),
        p50: pct(0.5),
        p95: pct(0.95),
        clipPct: +((clipped * 100) / Math.max(1, n)).toFixed(2),
        darkPct: +((dark * 100) / Math.max(1, n)).toFixed(1),
      };
    };
    return {
      all: region(0, H),
      sky: region(0, Math.floor(H * 0.28)),
      mid: region(Math.floor(H * 0.28), Math.floor(H * 0.62)),
      road: region(Math.floor(H * 0.62), H),
    };
  }, b64);
}

async function computePixelDiff(pathA, pathB) {
  const b64A = 'data:image/png;base64,' + fs.readFileSync(pathA).toString('base64');
  const b64B = 'data:image/png;base64,' + fs.readFileSync(pathB).toString('base64');
  return await page.evaluate(async ([srcA, srcB]) => {
    const load = (s) => new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = s; });
    const [a, b] = await Promise.all([load(srcA), load(srcB)]);
    const W = Math.min(a.width, b.width), H = Math.min(a.height, b.height);
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(a, 0, 0);
    const da = ctx.getImageData(0, 0, W, H).data;
    ctx.clearRect(0, 0, W, H);
    ctx.drawImage(b, 0, 0);
    const db = ctx.getImageData(0, 0, W, H).data;
    let sumAbs = 0, maxDiff = 0, diffGt1 = 0, diffGt3 = 0;
    const N = W * H;
    for (let i = 0; i < da.length; i += 4) {
      const dr = Math.abs(da[i] - db[i]);
      const dg = Math.abs(da[i + 1] - db[i + 1]);
      const dbv = Math.abs(da[i + 2] - db[i + 2]);
      const m = Math.max(dr, dg, dbv);
      sumAbs += (dr + dg + dbv) / 3;
      if (m > maxDiff) maxDiff = m;
      if (m > 1) diffGt1++;
      if (m > 3) diffGt3++;
    }
    return {
      meanAbsRgb: +(sumAbs / Math.max(1, N)).toFixed(4),
      maxRgbDiff: maxDiff,
      pctGt1: +((diffGt1 * 100) / Math.max(1, N)).toFixed(3),
      pctGt3: +((diffGt3 * 100) / Math.max(1, N)).toFixed(3),
    };
  }, [b64A, b64B]);
}

async function stitchBeforeAfterSheet(circuit, rows, beforeDir, afterDir, outPath) {
  const payload = rows.map((r) => ({
    label: r.label,
    before: 'data:image/png;base64,' + fs.readFileSync(path.join(beforeDir, `${circuit}_${r.id}.png`)).toString('base64'),
    after: 'data:image/png;base64,' + fs.readFileSync(path.join(afterDir, `${circuit}_${r.id}.png`)).toString('base64'),
  }));
  const dataUrl = await page.evaluate(async ({ circuitName, items }) => {
    const load = (s) => new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = s; });
    const imgs = await Promise.all(items.map(async (it) => ({
      label: it.label,
      b: await load(it.before),
      a: await load(it.after),
    })));
    const tileW = 800, tileH = 450, gap = 8, hdrH = 44, lblH = 26;
    const W = tileW * 2 + gap * 3;
    const H = hdrH + imgs.length * (tileH + lblH + gap) + gap;
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#0c0e13';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#e8edf5';
    ctx.font = 'bold 20px sans-serif';
    ctx.fillText(`${circuitName.toUpperCase()} — BEFORE (left) vs AFTER (right)`, 14, 29);
    let y = hdrH;
    for (const row of imgs) {
      ctx.fillStyle = '#181c24';
      ctx.fillRect(gap, y, tileW * 2 + gap, lblH);
      ctx.fillStyle = '#cbd5e1';
      ctx.font = 'bold 14px monospace';
      ctx.fillText(`BEFORE  |  ${row.label}`, gap + 10, y + 18);
      ctx.fillStyle = '#7dd3fc';
      ctx.fillText(`AFTER   |  ${row.label}`, gap * 2 + tileW + 10, y + 18);
      y += lblH;
      ctx.drawImage(row.b, gap, y, tileW, tileH);
      ctx.drawImage(row.a, gap * 2 + tileW, y, tileW, tileH);
      y += tileH + gap;
    }
    return cv.toDataURL('image/jpeg', 0.90);
  }, { circuitName: circuit, items: payload });
  fs.writeFileSync(outPath, Buffer.from(dataUrl.split(',')[1], 'base64'));
}

if (!STITCH_ONLY) {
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
  const PORT = server.address().port;

  async function loadCircuit(circuit, { grid = 10, rain = 0, quality = 'high' } = {}) {
    const url = `http://127.0.0.1:${PORT}/drive.html?circuit=${circuit}&mode=race&cam=chase&grid=${grid}&diff=80&auto=0&rain=${rain}&go=1&quality=${quality}&governor=0&hud=0`;
    console.log(`[${TAG}] Loading ${circuit}...`);
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    for (let k = 0; k < 450; k++) {
      const st = await page.evaluate(() => ({ running: !!(window.__drive && window.__drive.running), err: window.__drive && window.__drive.error }));
      if (st.running) break;
      if (st.err) throw new Error(`start error (${circuit}): ` + st.err);
      await page.waitForTimeout(200);
    }
    await page.evaluate(() => {
      const d = window.__drive;
      d.freeze = true;
      d.auto = false;
      if (d.raf) cancelAnimationFrame(d.raf);
      d.raf = 0;
      const w = d.world;
      while (w.phase !== 'racing') w.step(1 / 60, { steer: 0, throttle: 0, brake: 0 });
      w.drain();
    });
  }

  async function setupShot({ s, cam = 'chase', freeCam = null, rain = 0, wet = 0, line = 0, kmh = 0, rivalsAhead = true, steps = 20 }) {
    await page.evaluate(({ s, cam, freeCam, rain, wet, line, kmh, rivalsAhead, steps }) => {
      const d = window.__drive;
      const w = d.world;
      const p = w.path;
      const b = w.body;

      // Weather state
      w.weather.rain = rain;
      w.weather.wet = wet;
      w.weather.line = line;

      // Place player car
      b.damage = 0;
      const vMs = kmh / 3.6;
      b.place(s, 0, vMs, 0);

      // Place rival cars deterministically
      const rivals = w.cars.filter((c) => !c.isPlayer);
      for (let i = 0; i < rivals.length; i++) {
        const r = rivals[i];
        let sw, dd, rv;
        if (rivalsAhead && i < 2) {
          sw = p.wrap(s + (i === 0 ? 22 : 42));
          dd = i === 0 ? -1.8 : 2.0;
          rv = vMs;
        } else {
          sw = p.wrap(s + 1800 + i * 45);
          dd = 0;
          rv = 0;
        }
        const pt = p.at(sw);
        r.s = sw; r.d = dd;
        r.x = pt.x + pt.nx * dd; r.y = pt.y; r.z = pt.z + pt.nz * dd;
        r.h = pt.h; r.yaw = pt.h;
        r.v = rv; r.speed = rv;
        r.vx = Math.sin(pt.h) * rv; r.vz = Math.cos(pt.h) * rv;
        r.brake = 0; r.throttle = rv > 0 ? 0.85 : 0;
        r._teleported = true;
        if (r.ai) r.ai.react = w.raceTime + 999;
      }
      if (w.rapier) {
        w.rapier.syncSpatialWindow(b.x, b.z, true);
        w.rapier.syncAiBeforeStep(w.cars, b, 1 / 120);
      }

      d.view.event({ type: 'reset' });
      if (freeCam) {
        d.view.setCamera('chase');
        d.view.setFreeCam({ pos: freeCam.pos, look: freeCam.look, fov: freeCam.fov || 50, frame: 'world', near: false });
      } else {
        d.view.setFreeCam(null);
        d.view.setCamera(cam);
      }

      // Render warmup frames so car reflection probe, planar mirror, weather & fog all converge identically
      const dt = 1 / 30;
      for (let k = 0; k < steps; k++) {
        if (kmh > 0) {
          // Hold positions steady while letting rain/spray/reflections warm up
          b.place(s, 0, vMs, 0);
          for (let i = 0; i < Math.min(2, rivals.length); i++) {
            const r = rivals[i];
            const sw = p.wrap(s + (i === 0 ? 22 : 42));
            const dd = i === 0 ? -1.8 : 2.0;
            const pt = p.at(sw);
            r.s = sw; r.d = dd; r.x = pt.x + pt.nx * dd; r.y = pt.y; r.z = pt.z + pt.nz * dd;
            r.h = pt.h; r.yaw = pt.h; r.v = vMs; r.speed = vMs;
            r.vx = Math.sin(pt.h) * vMs; r.vz = Math.cos(pt.h) * vMs;
          }
        }
        d.view.update(dt, { paused: kmh === 0, ctl: { steer: 0, throttle: kmh > 0 ? 0.85 : 0, brake: 0 } });
        d.view.render();
      }
    }, { s, cam, freeCam, rain, wet, line, kmh, rivalsAhead, steps });
  }

  const summary = { tag: TAG, circuits: {}, errors, warnings };

  const allCircuits = [...NIGHT_CIRCUITS, ...DAY_CIRCUITS].filter((c) => !ONLY || ONLY.has(c));
  for (const circuit of allCircuits) {
    const sp = SPOTS[circuit];
    if (!sp) { console.warn(`Missing audit spot for ${circuit}`); continue; }
    const isDay = DAY_CIRCUITS.includes(circuit);
    await loadCircuit(circuit, { grid: 8, rain: 0, quality: 'high' });
    summary.circuits[circuit] = {};

    const shots = isDay
      ? [
          { id: 'chase', cam: 'chase', s: sp.s1, rain: 0, wet: 0, line: 0, kmh: 0, rivalsAhead: true, steps: 18 },
          { id: 'cockpit', cam: 'cockpit', s: sp.s1, rain: 0, wet: 0, line: 0, kmh: 0, rivalsAhead: true, steps: 14 },
        ]
      : [
          { id: 'chase', cam: 'chase', s: sp.s1, rain: 0, wet: 0, line: 0, kmh: 0, rivalsAhead: true, steps: 20 },
          { id: 'cockpit', cam: 'cockpit', s: sp.s1, rain: 0, wet: 0, line: 0, kmh: 0, rivalsAhead: true, steps: 14 },
          { id: 'trackside', cam: 'chase', s: sp.s2, freeCam: sp.close, rain: 0, wet: 0, line: 0, kmh: 0, rivalsAhead: false, steps: 14 },
          { id: 'wet', cam: 'chase', s: sp.s1, rain: 0.80, wet: 0.96, line: 0.90, kmh: 195, rivalsAhead: true, steps: 22 },
        ];

    for (const sh of shots) {
      await setupShot(sh);
      const outFile = path.join(OUT, `${circuit}_${sh.id}.png`);
      await page.screenshot({ path: outFile });
      const st = await computeImageStats(outFile);
      summary.circuits[circuit][sh.id] = st;
      console.log(`  [${circuit} ${sh.id}] mean=${st.all.mean} sky=${st.sky.mean} mid=${st.mid.mean} road=${st.road.mean} dark=${st.all.darkPct}% clip=${st.all.clipPct}%`);
    }
  }

  fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify(summary, null, 2));
  server.close();
}

// Optional BEFORE vs AFTER sheet stitching + daytime pixel-diff check
if (COMPARE_DIR && SHEETS_DIR) {
  const beforeDir = path.resolve(COMPARE_DIR);
  const afterDir = OUT;
  const sheetsOut = path.resolve(SHEETS_DIR);
  const rows = [
    { id: 'chase', label: 'CHASE (DRY)' },
    { id: 'cockpit', label: 'COCKPIT (DRY)' },
    { id: 'trackside', label: 'TRACKSIDE FOLIAGE / FACADES' },
    { id: 'wet', label: 'WET STORM (RAIN 0.80)' },
  ];
  const diffReport = { nightCircuits: [], dayPixelDiffs: {} };
  for (const c of NIGHT_CIRCUITS) {
    if (ONLY && !ONLY.has(c)) continue;
    const ok = rows.every((r) => fs.existsSync(path.join(beforeDir, `${c}_${r.id}.png`)) && fs.existsSync(path.join(afterDir, `${c}_${r.id}.png`)));
    if (!ok) { console.warn(`Skipping sheet for ${c}: missing files`); continue; }
    const sheetFile = path.join(sheetsOut, `${c}_before_after.jpg`);
    await stitchBeforeAfterSheet(c, rows, beforeDir, afterDir, sheetFile);
    diffReport.nightCircuits.push(sheetFile);
    console.log(`Stitched ${sheetFile}`);
  }
  for (const c of DAY_CIRCUITS) {
    if (ONLY && !ONLY.has(c)) continue;
    diffReport.dayPixelDiffs[c] = {};
    for (const id of ['chase', 'cockpit']) {
      const pa = path.join(beforeDir, `${c}_${id}.png`);
      const pb = path.join(afterDir, `${c}_${id}.png`);
      if (fs.existsSync(pa) && fs.existsSync(pb)) {
        const d = await computePixelDiff(pa, pb);
        diffReport.dayPixelDiffs[c][id] = d;
        console.log(`[DAY DIFF ${c} ${id}] meanAbsRgb=${d.meanAbsRgb} maxDiff=${d.maxRgbDiff} pct>1=${d.pctGt1}% pct>3=${d.pctGt3}%`);
      }
    }
  }
  fs.writeFileSync(path.join(sheetsOut, 'compare_report.json'), JSON.stringify(diffReport, null, 2));
}

await browser.close();
console.log(`[${TAG}] DONE. errors=${errors.length} warnings=${warnings.length}`);
if (errors.length) console.error('ERRORS:\n' + errors.join('\n'));
if (warnings.length) console.warn('WARNINGS:\n' + warnings.join('\n'));
if (errors.length > 0) process.exit(1);
