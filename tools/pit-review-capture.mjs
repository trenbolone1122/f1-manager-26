// Batched GPU pit-lane review capture across all 25 circuits (day + 6 night/dusk) + 1 storm case.
// Drives the real game (drive.html) through automated pit entry -> mid-lane -> real box stop -> pit exit
// on every circuit, capturing 4 crisp frames per circuit (entry, mid, box close-up, exit) plus diagnostics.
//
// Usage: node tools/pit-review-capture.mjs [--out out/pit-review] [--circuits spa,monaco,...]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const ROOT = path.resolve(arg('root', path.resolve(path.dirname(new URL(import.meta.url).pathname), '..')));
const OUT = path.resolve(arg('out', 'out/pit-review'));
const ONLY = arg('circuits', '') ? arg('circuits', '').split(',').map(s => s.trim()).filter(Boolean) : null;
fs.mkdirSync(OUT, { recursive: true });

const { CIRCUITS } = await import(path.join(ROOT, 'js/circuits/index.js'));

// Build run list: all 25 circuits in canonical order + 1 heavy storm case (Spa rain=0.95)
// Use box#5 (albon / Williams) across circuits so mid-lane drives past garages 0..4 before stopping center-row;
// use box#1 (leclerc / Ferrari) at zandvoort to directly inspect its narrowed outer-wall bay (gap=2.51m).
const RUNS = CIRCUITS.map(c => ({
  tag: c.id,
  circuitId: c.id,
  name: c.name,
  driver: c.id === 'zandvoort' ? 'leclerc' : 'albon',
  rain: 0,
})).concat([
  { tag: 'spa-storm', circuitId: 'spa', name: 'Spa (Storm)', driver: 'albon', rain: 0.95 },
]).filter(r => !ONLY || ONLY.includes(r.tag) || ONLY.includes(r.circuitId));

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.json': 'application/json', '.woff2': 'font/woff2', '.glb': 'model/gltf-binary',
  '.wasm': 'application/wasm', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg',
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
const PORT = server.address().port;

let chromium;
try { ({ chromium } = await import('playwright-core')); }
catch { const g = execSync('npm root -g').toString().trim(); ({ chromium } = createRequire(g + '/')('playwright-core')); }

const FLAGS = (process.env.CHROME_FLAGS || '--use-angle=gl-egl --ignore-gpu-blocklist --enable-gpu-rasterization')
  .split(' ')
  .concat(['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--hide-scrollbars']);

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: FLAGS });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });

const report = [];
const tAll = Date.now();

async function settleFrames(n = 3) {
  await page.evaluate(async (cnt) => {
    for (let i = 0; i < cnt; i++) {
      await new Promise(r => requestAnimationFrame(r));
    }
  }, n);
}

for (let idx = 0; idx < RUNS.length; idx++) {
  const run = RUNS[idx];
  const t0 = Date.now();
  const errors = [];
  const onConsole = m => { if (m.type() === 'error') errors.push(`[console.error] ${m.text()}`.slice(0, 300)); };
  const onPageErr = e => errors.push(`[pageerror] ${String(e && e.stack || e).slice(0, 300)}`);
  const onResp = r => { if (r.status() >= 400) errors.push(`[http ${r.status()}] ${r.url().slice(0, 180)}`); };
  page.on('console', onConsole);
  page.on('pageerror', onPageErr);
  page.on('response', onResp);

  const url = `http://127.0.0.1:${PORT}/drive.html?circuit=${run.circuitId}&driver=${run.driver}&mode=trial&quality=high&flying=1&go=1&mute=1&governor=0&hud=0&rain=${run.rain}`;
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });

  let started = false;
  for (let k = 0; k < 240; k++) {
    const st = await page.evaluate(() => ({
      running: !!(window.__drive && window.__drive.running),
      error: window.__drive && window.__drive.error,
    }));
    if (st.running) { started = true; break; }
    if (st.error) { errors.push('[start error] ' + st.error); break; }
    await page.waitForTimeout(150);
  }
  if (!started) {
    console.error(`FAIL ${run.tag}: session did not start`, errors);
    report.push({ tag: run.tag, ok: false, errors });
    page.off('console', onConsole);
    page.off('pageerror', onPageErr);
    page.off('response', onResp);
    continue;
  }

  // Freeze rAF simulation so we can step deterministically through the real pit-lane controller
  const initInfo = await page.evaluate((rainVal) => {
    const d = window.__drive, w = d.world, P = w.path.pit;
    d.freeze = true;
    if (rainVal > 0) {
      w.setWeather({ rain: rainVal, wet: 0.92 });
      w.body.setCompound('W');
    } else {
      w.setWeather({ rain: 0, wet: 0 });
    }
    // Stage player right ahead of pit entry and arm real pit request
    const s0 = w.path.wrap(P.entryS - 18);
    const d0 = 0;
    w.body.place(s0, d0, 26, 0);
    if (w.rapier) w.rapier.syncSpatialWindow(w.body.x, w.body.z, true);
    w.pit.setRequest(true);
    // Inspect speed-board colliders registered in world.solids
    const speedBoardSolids = [];
    if (w.solids && typeof w.solids.list === 'function') {
      for (const e of w.solids.list()) {
        if (e.id && /pit_speed/.test(e.id)) {
          speedBoardSolids.push({ id: e.id, kind: e.kind, breakable: !!e.breakable, threshold: e.breakThreshold || 0 });
        }
      }
    }
    const tod = (w.track.circuit.theme && w.track.circuit.theme.time) || 'day';
    return {
      tod,
      side: P.side,
      limitKmh: Math.round(P.limit * 3.6),
      boxIndex: w.pit.boxIndex,
      boxS: +w.pit.box.s.toFixed(2),
      boxD: +w.pit.box.d.toFixed(2),
      entryS: +P.entryS.toFixed(1),
      limitStartS: +P.limitStartS.toFixed(1),
      limitEndS: +P.limitEndS.toFixed(1),
      exitS: +P.exitS.toFixed(1),
      speedBoardCount: speedBoardSolids.length,
      speedBoardBreakable: speedBoardSolids.every(x => x.breakable),
      speedBoardKinds: [...new Set(speedBoardSolids.map(x => x.kind))],
    };
  }, run.rain);

  // Helper to step world.step(1/60) until predicate returns true, then sync view & capture
  const stepToAndCapture = async (shotName, mode, predFnSrc) => {
    const snap = await page.evaluate(({ mode, predFnSrc }) => {
      const d = window.__drive, w = d.world, P = w.path.pit, sg = P.sign;
      const pred = new Function('w', 'P', 'sg', `return (${predFnSrc})(w, P, sg);`);
      const dt = 1 / 60;
      const ctl = { throttle: 0.6, brake: 0, steer: 0 };
      let steps = 0;
      for (; steps < 2400; steps++) {
        if (pred(w, P, sg)) break;
        w.step(dt, ctl);
      }
      if (w.rapier) w.rapier.syncSpatialWindow(w.body.x, w.body.z, true);
      if (mode === 'box') {
        // Elevated 3/4 front-quarter close-up from fast-lane side looking across stopped car into its open garage & overhead gantry
        d.view.setFreeCam({
          pos: [-sg * 4.5, 2.65, 5.2],
          look: [sg * 1.5, 1.05, -0.35],
          fov: 52,
          frame: 'car',
        });
      } else {
        d.view.setFreeCam(null);
        d.view.setCamera('chase');
        // Settle chase camera smoothly onto current heading/position (avoid stale camera trail)
        for (let k = 0; k < 40; k++) d.view.update(1 / 30, { paused: false, ctl: {} });
      }
      d.view.update(0.016, { paused: false, ctl: {} });
      d.view.render();
      const b = w.body, box = w.pit.box;
      const e = w.path.edge(b.s);
      const wall = sg > 0 ? e.wallL : e.wallR;
      const ds = box ? w.path.delta(box.s, b.s) : null;
      const dd = box ? (b.d - box.d) : null;
      return {
        steps,
        phase: w.pit.phase,
        s: +b.s.toFixed(2),
        d: +b.d.toFixed(2),
        y: +b.y.toFixed(3),
        kmh: +(b.speed * 3.6).toFixed(1),
        inLimiter: w.pit.inLimiter,
        stopElapsed: +w.pit.stopElapsed.toFixed(2),
        jackLift: +(w.pit.visual && w.pit.visual.jackLift || 0).toFixed(3),
        ds: ds != null ? +ds.toFixed(3) : null,
        dd: dd != null ? +dd.toFixed(3) : null,
        wallGap: +(wall - Math.abs(b.d)).toFixed(2),
        boxWallGap: box ? +(wall - Math.abs(box.d)).toFixed(2) : null,
      };
    }, { mode, predFnSrc });
    await settleFrames(2);
    const outPath = path.join(OUT, `${run.tag}_${shotName}.png`);
    await page.screenshot({ path: outPath });
    return snap;
  };

  // 1. Entry: right before pit speed-limit start line (shows 80/60 board, entry line, pit wall nose & garage row)
  const sEntry = await stepToAndCapture('01_entry', 'chase', `(w, P) => {
    const toLim = w.path.delta(w.body.s, P.limitStartS);
    return (w.pit.phase === 'in' || w.pit.phase === 'approach') && toLim <= 16 && toLim >= -25;
  }`);

  let sMid, sBox;
  if (initInfo.boxIndex >= 3) {
    // 2. Mid-lane: driving down the pit lane past garages 0..2 before turning into box#5
    sMid = await stepToAndCapture('02_mid', 'chase', `(w, P) => {
      const midS = P.boxS(Math.max(0, w.pit.boxIndex - 3));
      const toMid = w.path.delta(w.body.s, midS);
      return w.pit.phase === 'in' && toMid <= 8 && toMid >= -20;
    }`);
    // 3. Box close-up: car ACTUALLY stopped in its real js/drive/pit.js box
    sBox = await stepToAndCapture('03_box', 'box', `(w) => {
      return w.pit.phase === 'stop' && w.pit.stopElapsed >= 0.45;
    }`);
  } else {
    // Early box (e.g. zandvoort box#1): capture box stop first, then mid-lane while driving out past garages 4..5
    sBox = await stepToAndCapture('03_box', 'box', `(w) => {
      return w.pit.phase === 'stop' && w.pit.stopElapsed >= 0.45;
    }`);
    sMid = await stepToAndCapture('02_mid', 'chase', `(w, P) => {
      const midS = P.boxS(5);
      const toMid = w.path.delta(w.body.s, midS);
      return w.pit.phase === 'out' && toMid <= 8 && toMid >= -20;
    }`);
  }

  // 4. Exit: driving out approaching speed-limit end line (shows END board, pit-exit 3-aspect light, merge & fence)
  const sExit = await stepToAndCapture('04_exit', 'chase', `(w, P) => {
    const toEnd = w.path.delta(w.body.s, P.limitEndS);
    return w.pit.phase === 'out' && toEnd <= 22 && toEnd >= -20;
  }`);

  const dtMs = Date.now() - t0;
  const rec = {
    tag: run.tag,
    circuitId: run.circuitId,
    name: run.name,
    rain: run.rain,
    ok: errors.length === 0 && sBox.phase === 'stop',
    dtMs,
    ...initInfo,
    shots: { entry: sEntry, mid: sMid, box: sBox, exit: sExit },
    errors,
  };
  report.push(rec);
  console.log(
    `[${String(idx + 1).padStart(2, '0')}/${RUNS.length}] ${run.tag.padEnd(15)} ${initInfo.tod.padEnd(5)} ` +
    `side=${initInfo.side} box#${initInfo.boxIndex} stop=(ds=${sBox.ds},dd=${sBox.dd},gap=${sBox.wallGap}) ` +
    `exit=${sExit.phase} sbBreak=${initInfo.speedBoardBreakable}(${initInfo.speedBoardCount}) err=${errors.length} (${(dtMs / 1000).toFixed(1)}s)`
  );

  page.off('console', onConsole);
  page.off('pageerror', onPageErr);
  page.off('response', onResp);
}

await browser.close();
server.close();

fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2));
const okCnt = report.filter(r => r.ok).length;
console.log(`\nDONE: ${okCnt}/${report.length} clean in ${((Date.now() - tAll) / 1000).toFixed(1)}s -> ${OUT}`);
