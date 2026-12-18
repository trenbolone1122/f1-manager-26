// Deterministic ground & water visual capture harness (driven CHASE + watched TV + watched HELI).
// One Chromium instance, one HTTP server; saves 1920x1080 frames (for 1:1 before/after crops)
// and composes a labeled contact sheet (< 1.5 MB JPEG).
//
// Usage:
//   node tools/ground-capture.mjs --tag=before --circuits=shanghai,sakhir,albert-park,jeddah --out=out/road/ground
import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import { execSync } from 'child_process';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

async function loadPlaywright() {
  for (const mod of ['playwright-core', 'playwright']) {
    try { return await import(mod); } catch {}
  }
  const g = execSync('npm root -g').toString().trim();
  const reqG = createRequire(g + '/');
  for (const mod of ['playwright-core', 'playwright']) {
    try { return reqG(mod); } catch {}
  }
  throw new Error('playwright-core not found');
}

const args = Object.fromEntries(
  process.argv.slice(2).map(a => {
    const m = a.match(/^--([^=]+)(?:=(.*))?$/);
    return m ? [m[1], m[2] === undefined ? true : m[2]] : [a, true];
  })
);

const TAG = String(args.tag || 'before');
const QUALITY = String(args.q || 'high');
const CIRCUITS = String(args.circuits || 'shanghai,sakhir,albert-park,jeddah')
  .split(',').map(s => s.trim()).filter(Boolean);
const SHEET_CIRCUITS = args['sheet-circuits']
  ? String(args['sheet-circuits']).split(',').map(s => s.trim()).filter(Boolean)
  : CIRCUITS;
const OUT_DIR = path.resolve(ROOT, String(args.out || 'out/road/ground'));
const FRAME_DIR = path.join(OUT_DIR, TAG);
const SKIP_EXISTING = Boolean(args['skip-existing']);
fs.mkdirSync(FRAME_DIR, { recursive: true });

// Deterministic viewpoints targeting off-track grass, gravel, desert, concrete aprons, run-off, and water
const SHOTS = {
  shanghai:      { chaseF: 0.065, tvMs: 36000, heliMs: 98000 },
  sakhir:        { chaseF: 0.50,  tvMs: 36000, heliMs: 98000 },
  'albert-park': { chaseF: 0.56,  tvMs: 58000, heliMs: 78000 },
  jeddah:        { chaseF: 0.56,  tvMs: 58000, heliMs: 98000 },
  suzuka:        { chaseF: 0.31,  tvMs: 36000, heliMs: 98000 },
  zandvoort:     { chaseF: 0.25,  tvMs: 36000, heliMs: 98000 },
  montreal:      { chaseF: 0.69,  tvMs: 58000, heliMs: 98000 },
  monaco:        { chaseF: 0.56,  tvMs: 58000, heliMs: 98000 },
  'yas-marina':  { chaseF: 0.75,  tvMs: 80000, heliMs: 98000 },
  miami:         { chaseF: 0.31,  tvMs: 36000, heliMs: 98000 },
  'marina-bay':  { chaseF: 0.63,  tvMs: 58000, heliMs: 98000 },
  baku:          { chaseF: 0.81,  tvMs: 36000, heliMs: 98000 },
  spa:           { chaseF: 0.44,  tvMs: 58000, heliMs: 98000 },
  cota:          { chaseF: 0.50,  tvMs: 36000, heliMs: 98000 },
  barcelona:     { chaseF: 0.188, tvMs: 36000, heliMs: 98000 },
  hungaroring:   { chaseF: 0.125, tvMs: 36000, heliMs: 98000 },
  interlagos:    { chaseF: 0.688, tvMs: 58000, heliMs: 98000 },
  'las-vegas':   { chaseF: 0.25,  tvMs: 36000, heliMs: 98000 },
  lusail:        { chaseF: 0.188, tvMs: 36000, heliMs: 98000 },
  madring:       { chaseF: 0.875, tvMs: 36000, heliMs: 98000 },
  'mexico-city': { chaseF: 0.875, tvMs: 36000, heliMs: 98000 },
  monza:         { chaseF: 0.25,  tvMs: 58000, heliMs: 98000 },
  'red-bull-ring': { chaseF: 0.50, tvMs: 36000, heliMs: 98000 },
  sepang:        { chaseF: 0.125, tvMs: 58000, heliMs: 98000 },
  silverstone:   { chaseF: 0.688, tvMs: 36000, heliMs: 98000 },
};

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ktx2': 'application/octet-stream',
  '.glb': 'model/gltf-binary',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
};

function startServer() {
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      const clean = decodeURIComponent((req.url || '/').split('?')[0]);
      const rel = clean === '/' ? '/drive.html' : clean;
      const fp = path.join(ROOT, rel);
      if (!fp.startsWith(ROOT) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) {
        res.writeHead(404); res.end('Not found'); return;
      }
      const ext = path.extname(fp).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      fs.createReadStream(fp).pipe(res);
    });
    srv.listen(0, '127.0.0.1', () => resolve({ server: srv, port: srv.address().port }));
  });
}

function attachErrors(page, list) {
  page.on('pageerror', e => list.push(`pageerror: ${e.message}`));
  page.on('console', m => {
    if (m.type() === 'error') list.push(`console.error: ${m.text()}`);
  });
}

async function captureCircuit(browser, port, cid) {
  const cfg = SHOTS[cid] || { chaseF: 0.25, tvMs: 36000, heliMs: 98000 };
  const errs = [];
  const shots = [];

  // 1. Driven game CHASE
  {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
    attachErrors(page, errs);
    await page.goto(
      `http://127.0.0.1:${port}/drive.html?circuit=${encodeURIComponent(cid)}&mode=race&driver=leclerc&cam=chase&auto=1&rain=0&go=1&quality=${QUALITY}`,
      { waitUntil: 'domcontentloaded', timeout: 60000 }
    );
    let driveReady = false;
    for (let k = 0; k < 280; k++) {
      const st = await page.evaluate(() => ({
        running: !!(window.__drive && window.__drive.running && window.__drive.world && window.__drive.view),
        err: window.__drive && window.__drive.error,
      }));
      if (st.running) { driveReady = true; break; }
      if (st.err) throw new Error(`drive.html (${cid}) start error: ${st.err}`);
      await page.waitForTimeout(250);
    }
    if (!driveReady) throw new Error(`drive.html (${cid}) timed out waiting for __drive.running`);
    const tel = await page.evaluate(async ({ f }) => {
      const d = window.__drive, w = d.world;
      d.auto = true;
      let guard = 0;
      while (w.phase !== 'racing' && guard++ < 600) {
        w.step(1 / 60, { steer: 0, throttle: 0, brake: 0 });
      }
      if (w.drain) w.drain();
      await new Promise(res => {
        let n = 0;
        const tick = () => { if (++n >= 8) res(); else requestAnimationFrame(tick); };
        requestAnimationFrame(tick);
      });
      // Hide transient start-lights or circuit-title toast at top-center
      document.querySelectorAll('div').forEach(el => {
        const r = el.getBoundingClientRect();
        if (r.top >= 20 && r.top <= 260 && r.left > 450 && r.right < 1470 && r.height > 18 && r.height < 160) {
          if (!el.querySelector('canvas')) el.style.visibility = 'hidden';
        }
      });
      const progBefore = (d.view.stats ? d.view.stats().programs : 0) || 0;
      const L = w.path.length;
      const s0 = w.path.wrap(f * L);
      const halfW = w.path.widthAt ? w.path.widthAt(s0) * 0.5 : 6;
      let d0 = w.line ? w.line.at(s0, 'd') : 0;
      d0 = Math.max(-halfW * 0.55, Math.min(halfW * 0.55, d0 * 0.65));
      const profV = w.profile && w.profile.at ? w.profile.at(s0) : 45;
      const v0 = Math.max(22, Math.min(56, (profV || 45) * 0.72));
      w.body.damage = 0;
      w.body.damageFront = 0; w.body.damageRear = 0; w.body.damageFloor = 0; w.body.damageBody = 0;
      w.body.place(s0, d0, v0);
      w.body.vy = 0; w.body.airborne = false; w.body.offTrack = false; w.body.inPitLane = false;
      if (w.rapier) {
        w.rapier.syncSpatialWindow(w.body.x, w.body.z, true);
        if (w.rapier.startPlayerResetGhost) w.rapier.startPlayerResetGhost(0.6);
        if (w.rapier.onPlayerReset) w.rapier.onPlayerReset(w.cars, w.body);
      }
      d.view.setCamera('chase');
      const dts = [];
      await new Promise(res => {
        let n = 0, prev = performance.now();
        const tick = now => {
          const dt = now - prev; prev = now; n++;
          if (n > 14 && dt > 0 && dt < 500) dts.push(dt);
          if (n >= 22) res(); else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      dts.sort((a, b) => a - b);
      const medDt = dts.length ? dts[Math.floor(dts.length / 2)] : 16.67;
      const st = d.view.stats ? d.view.stats() : {};
      const progAfter = st.programs || 0;
      return {
        s: Math.round(w.body.s),
        targetS: Math.round(s0),
        pct: Math.round(f * 100),
        fps: +Math.min(144, 1000 / Math.max(1, medDt)).toFixed(1),
        frameMs: +medDt.toFixed(2),
        calls: st.calls || 0,
        tris: st.triangles || 0,
        programs: progAfter,
        linksAfterReady: Math.max(0, progAfter - progBefore),
      };
    }, { f: cfg.chaseF });
    const imgFile = path.join(FRAME_DIR, `${cid}_chase.jpg`);
    await page.screenshot({ path: imgFile, type: 'jpeg', quality: 94 });
    shots.push({
      cid, kind: 'CHASE',
      label: `${cid.toUpperCase()} CHASE ${tel.pct}% (${tel.targetS}m)`,
      file: imgFile, ...tel,
    });
    await page.close();
  }

  // 2. Watched race TV + HELI
  {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
    attachErrors(page, errs);
    await page.goto(
      `http://127.0.0.1:${port}/dev/fm_race_engineer-session.html?type=race&circuit=${encodeURIComponent(cid)}&team=ferrari&weather=dry&q=${QUALITY}&laps=10`,
      { waitUntil: 'domcontentloaded', timeout: 60000 }
    );
    let fmReady = false;
    for (let k = 0; k < 320; k++) {
      const ok = await page.evaluate(() => !!(window.__fm && window.__fm.ready && window.__fm.view && !window.__fm.view.flat));
      if (ok) { fmReady = true; break; }
      await page.waitForTimeout(250);
    }
    if (!fmReady) {
      throw new Error(`watch-race not ready on ${cid}; page errs: ${JSON.stringify(errs)}`);
    }
    const progBeforeWatch = await page.evaluate(() => {
      const fm = window.__fm;
      fm.api.start();
      const snap = fm.snapshot();
      const target = (snap.cars || []).find(c => c.teamId === 'ferrari') || (snap.cars || [])[0];
      if (target) fm.api.focus(target.driverId);
      const st = fm.view.stats ? fm.view.stats() : {};
      return st.programs || (fm.view.renderer?.info?.programs?.length || 0);
    });
    await page.waitForTimeout(1800);

    let elapsed = 0;
    for (const step of [
      { kind: 'TV', cam: 'tv', targetMs: cfg.tvMs },
      { kind: 'HELI', cam: 'heli', targetMs: cfg.heliMs },
    ]) {
      const deltaMs = Math.max(1000, step.targetMs - elapsed);
      elapsed = step.targetMs;
      const tel = await page.evaluate(async ({ cam, advMs, pBefore }) => {
        const fm = window.__fm;
        fm.manual = false;
        window.__skipRender = false;
        const chunks = Math.max(1, Math.ceil(advMs / 4000));
        const dt = advMs / chunks;
        for (let c = 0; c < chunks; c++) window.advanceTime(dt);
        fm.api.camera(cam);
        window.advanceTime(250);
        const dts = [];
        await new Promise(res => {
          let n = 0, prev = performance.now();
          const tick = now => {
            const d = now - prev; prev = now; n++;
            if (n > 10 && d > 0 && d < 500) dts.push(d);
            if (n >= 18) res(); else requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        });
        dts.sort((a, b) => a - b);
        const medDt = dts.length ? dts[Math.floor(dts.length / 2)] : 16.67;
        const st = fm.view.stats ? fm.view.stats() : {};
        const progAfter = st.programs || (fm.view.renderer?.info?.programs?.length || 0);
        const shot = fm.view.shot || {};
        const snap = fm.snapshot();
        const focusCar = (snap.cars || []).find(c => c.driverId === shot.subject) || (snap.cars || [])[0];
        return {
          s: focusCar && focusCar.s != null ? Math.round(focusCar.s) : null,
          shotLabel: shot.label || cam.toUpperCase(),
          fps: +Math.min(144, 1000 / Math.max(1, medDt)).toFixed(1),
          frameMs: +medDt.toFixed(2),
          calls: st.calls || 0,
          tris: st.triangles || 0,
          programs: progAfter,
          linksAfterReady: Math.max(0, progAfter - pBefore),
        };
      }, { cam: step.cam, advMs: deltaMs, pBefore: progBeforeWatch });
      const imgFile = path.join(FRAME_DIR, `${cid}_${step.kind.toLowerCase()}.jpg`);
      await page.screenshot({ path: imgFile, type: 'jpeg', quality: 94 });
      shots.push({
        cid, kind: step.kind,
        label: `${cid.toUpperCase()} ${step.kind} T+${Math.round(step.targetMs / 1000)}s${tel.s != null ? ` (${tel.s}m)` : ''}`,
        file: imgFile, ...tel,
      });
    }
    await page.close();
  }

  return { cid, shots, errors: errs };
}

async function composeSheet(browser, results, outFile) {
  const rows = results.length;
  const cols = 3;
  const tw = 960, th = 540, pad = 6, hdr = 44;
  const W = cols * tw + (cols + 1) * pad;
  const H = hdr + rows * th + (rows + 1) * pad;
  const items = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const s = results[r].shots[c];
      items.push({
        r, c,
        label: s.label,
        meta: `${s.fps}fps ${s.calls}dc ${Math.round(s.tris / 1000)}k +${s.linksAfterReady}link`,
        dataUrl: 'data:image/jpeg;base64,' + fs.readFileSync(s.file).toString('base64'),
      });
    }
  }
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const b64 = await page.evaluate(async ({ W, H, tw, th, pad, hdr, title, items }) => {
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#0d1016';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#eef2f8';
    ctx.font = 'bold 22px monospace';
    ctx.fillText(title, 16, 30);
    for (const it of items) {
      const img = await new Promise((res, rej) => {
        const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = it.dataUrl;
      });
      const x = pad + it.c * (tw + pad);
      const y = hdr + pad + it.r * (th + pad);
      ctx.drawImage(img, x, y, tw, th);
      ctx.fillStyle = 'rgba(8, 12, 18, 0.72)';
      ctx.fillRect(x, y, tw, 28);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 16px monospace';
      ctx.fillText(it.label, x + 8, y + 19);
      ctx.fillStyle = '#7ee787';
      ctx.textAlign = 'right';
      ctx.fillText(it.meta, x + tw - 8, y + 19);
      ctx.textAlign = 'left';
    }
    for (const q of [0.86, 0.80, 0.72]) {
      const url = cv.toDataURL('image/jpeg', q);
      if (url.length * 0.75 < 1450000) return url.split(',')[1];
    }
    return cv.toDataURL('image/jpeg', 0.68).split(',')[1];
  }, {
    W, H, tw, th, pad, hdr,
    title: `GROUND [${TAG.toUpperCase()}] | ${QUALITY.toUpperCase()} 1920x1080 | CHASE | TV | HELI`,
    items,
  });
  fs.writeFileSync(outFile, Buffer.from(b64, 'base64'));
  await page.close();
}

async function compose1to1Compare(browser, pairs, outFile, title) {
  const cw = 760, ch = 380, pad = 6, hdr = 42;
  const items = [];
  for (const p of pairs) {
    if (!fs.existsSync(p.before) || !fs.existsSync(p.after)) continue;
    items.push({
      r: items.length,
      label: p.label,
      sx: p.sx, sy: p.sy,
      beforeUrl: 'data:image/jpeg;base64,' + fs.readFileSync(p.before).toString('base64'),
      afterUrl: 'data:image/jpeg;base64,' + fs.readFileSync(p.after).toString('base64'),
    });
  }
  if (!items.length) return false;
  const rows = items.length;
  const W = 2 * cw + 3 * pad;
  const H = hdr + rows * ch + (rows + 1) * pad;
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const b64 = await page.evaluate(async ({ W, H, cw, ch, pad, hdr, title, items }) => {
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#0d1016';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#eef2f8';
    ctx.font = 'bold 20px monospace';
    ctx.fillText(title, 14, 28);
    const load = src => new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = src; });
    for (const it of items) {
      const [imB, imA] = await Promise.all([load(it.beforeUrl), load(it.afterUrl)]);
      const y = hdr + pad + it.r * (ch + pad);
      const xB = pad, xA = pad * 2 + cw;
      // 1:1 native pixel cutout (zero scaling)
      ctx.drawImage(imB, it.sx, it.sy, cw, ch, xB, y, cw, ch);
      ctx.drawImage(imA, it.sx, it.sy, cw, ch, xA, y, cw, ch);
      for (const [x, tag, col] of [[xB, 'BEFORE (1:1)', '#ff8c7a'], [xA, 'AFTER (1:1)', '#7ee787']]) {
        ctx.fillStyle = 'rgba(8, 12, 18, 0.76)';
        ctx.fillRect(x, y, cw, 26);
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 15px monospace';
        ctx.fillText(it.label, x + 8, y + 18);
        ctx.fillStyle = col;
        ctx.textAlign = 'right';
        ctx.fillText(tag, x + cw - 8, y + 18);
        ctx.textAlign = 'left';
      }
    }
    for (const q of [0.88, 0.82, 0.74]) {
      const url = cv.toDataURL('image/jpeg', q);
      if (url.length * 0.75 < 1450000) return url.split(',')[1];
    }
    return cv.toDataURL('image/jpeg', 0.68).split(',')[1];
  }, { W, H, cw, ch, pad, hdr, title, items });
  fs.writeFileSync(outFile, Buffer.from(b64, 'base64'));
  await page.close();
  return true;
}

async function main() {
  const { chromium } = await loadPlaywright();
  const { server, port } = await startServer();
  const FLAGS = (process.env.CHROME_FLAGS || '--use-angle=gl-egl --ignore-gpu-blocklist --enable-gpu-rasterization')
    .split(' ').concat(['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--hide-scrollbars', '--no-sandbox']);
  const browser = await chromium.launch({
    channel: process.env.CHROME_CHANNEL || 'chrome',
    headless: true,
    args: FLAGS,
  });
  const results = [];
  try {
    for (const cid of CIRCUITS) {
      const expected = ['chase', 'tv', 'heli'].map(kind => ({
        kind,
        file: path.join(FRAME_DIR, `${cid}_${kind}.jpg`),
      }));
      if (SKIP_EXISTING && expected.every(e => fs.existsSync(e.file) && fs.statSync(e.file).size > 4096)) {
        const shots = expected.map(e => ({ kind: e.kind, label: `${cid.toUpperCase()} ${e.kind.toUpperCase()}`, file: e.file, fps: 0, calls: 0, tris: 0, linksAfterReady: 0, reused: true }));
        results.push({ cid, shots, errors: [] });
        console.log(`[${TAG}] ${cid.padEnd(13)} REUSED existing 3 shots`);
        continue;
      }
      const t0 = Date.now();
      const res = await captureCircuit(browser, port, cid);
      results.push(res);
      const dt = ((Date.now() - t0) / 1000).toFixed(1);
      const line = res.shots.map(s => `${s.kind}:${s.fps}fps/${s.calls}dc/+${s.linksAfterReady}l`).join('  ');
      console.log(`[${TAG}] ${cid.padEnd(13)} ${dt}s  ${line}  errs=${res.errors.length}`);
    }
    const sheetSet = new Set(SHEET_CIRCUITS);
    const sheetResults = results.filter(r => sheetSet.has(r.cid));
    const mainList = sheetResults.length ? sheetResults : results;
    if (mainList.length > 6) {
      const perSheet = 5;
      for (let i = 0; i < mainList.length; i += perSheet) {
        const part = Math.floor(i / perSheet) + 1;
        const partPath = path.join(OUT_DIR, `${TAG}-p${part}.jpg`);
        await composeSheet(browser, mainList.slice(i, i + perSheet), partPath);
        console.log(`SHEET P${part}: ${partPath} (${(fs.statSync(partPath).size / 1024).toFixed(0)} KB)`);
      }
    } else {
      const sheetPath = path.join(OUT_DIR, `${TAG}-sheet.jpg`);
      await composeSheet(browser, mainList, sheetPath);
      console.log(`SHEET: ${sheetPath} (${(fs.statSync(sheetPath).size / 1024).toFixed(0)} KB)`);
    }
    const extraResults = results.filter(r => !sheetSet.has(r.cid));
    if (extraResults.length && sheetResults.length) {
      const extraPath = path.join(OUT_DIR, `${TAG}-extra-sheet.jpg`);
      await composeSheet(browser, extraResults, extraPath);
      console.log(`EXTRA SHEET: ${extraPath} (${(fs.statSync(extraPath).size / 1024).toFixed(0)} KB)`);
    }
    const metaPath = path.join(OUT_DIR, `${TAG}-meta.json`);
    fs.writeFileSync(metaPath, JSON.stringify({ tag: TAG, quality: QUALITY, circuits: CIRCUITS, results }, null, 2));

    if (TAG === 'after' && fs.existsSync(path.join(OUT_DIR, 'before'))) {
      const bDir = path.join(OUT_DIR, 'before');
      const aDir = path.join(OUT_DIR, 'after');
      const corePairs = [
        { label: 'SHANGHAI HELI — Grass, Gravel & Painted Run-off', before: path.join(bDir, 'shanghai_heli.jpg'), after: path.join(aDir, 'shanghai_heli.jpg'), sx: 320, sy: 160 },
        { label: 'SAKHIR TV — Desert Run-off (No Green Astro)', before: path.join(bDir, 'sakhir_tv.jpg'), after: path.join(aDir, 'sakhir_tv.jpg'), sx: 480, sy: 420 },
        { label: 'SAKHIR HELI — Desert Dunes & Rock Scatter', before: path.join(bDir, 'sakhir_heli.jpg'), after: path.join(aDir, 'sakhir_heli.jpg'), sx: 360, sy: 400 },
        { label: 'ALBERT PARK HELI — Mowed Grass & Verge Edge', before: path.join(bDir, 'albert-park_heli.jpg'), after: path.join(aDir, 'albert-park_heli.jpg'), sx: 760, sy: 240 },
        { label: 'JEDDAH HELI — Urban Concrete Slabs & Joints', before: path.join(bDir, 'jeddah_heli.jpg'), after: path.join(aDir, 'jeddah_heli.jpg'), sx: 280, sy: 380 },
      ];
      const coreOut = path.join(OUT_DIR, 'compare-1to1-core.jpg');
      if (await compose1to1Compare(browser, corePairs, coreOut, '1:1 NATIVE CROPS (1920x1080) — CORE 4 CIRCUITS | BEFORE vs AFTER')) {
        console.log(`COMPARE CORE: ${coreOut} (${(fs.statSync(coreOut).size / 1024).toFixed(0)} KB)`);
      }
      const extraPairs = [
        { label: 'SUZUKA CHASE — Gravel Rakes, Stones & Verge', before: path.join(bDir, 'suzuka_chase.jpg'), after: path.join(aDir, 'suzuka_chase.jpg'), sx: 460, sy: 360 },
        { label: 'ZANDVOORT TV — Coastal Dunes & Gravel Trap', before: path.join(bDir, 'zandvoort_tv.jpg'), after: path.join(aDir, 'zandvoort_tv.jpg'), sx: 260, sy: 220 },
        { label: 'MIAMI HELI — Coastal-Blue Painted Run-off', before: path.join(bDir, 'miami_heli.jpg'), after: path.join(aDir, 'miami_heli.jpg'), sx: 820, sy: 240 },
        { label: 'YAS MARINA HELI — Striped Blue Run-off & Sand', before: path.join(bDir, 'yas-marina_heli.jpg'), after: path.join(aDir, 'yas-marina_heli.jpg'), sx: 320, sy: 120 },
        { label: 'SPA CHASE — Weathered Crimson/Slate Run-off', before: path.join(bDir, 'spa_chase.jpg'), after: path.join(aDir, 'spa_chase.jpg'), sx: 860, sy: 420 },
        { label: 'COTA HELI — RWB Painted Run-off & Texas Turf', before: path.join(bDir, 'cota_heli.jpg'), after: path.join(aDir, 'cota_heli.jpg'), sx: 340, sy: 80 },
      ];
      const extraOut = path.join(OUT_DIR, 'compare-1to1-extra.jpg');
      if (await compose1to1Compare(browser, extraPairs, extraOut, '1:1 NATIVE CROPS (1920x1080) — EXTENDED 6 CIRCUITS | BEFORE vs AFTER')) {
        console.log(`COMPARE EXTRA: ${extraOut} (${(fs.statSync(extraOut).size / 1024).toFixed(0)} KB)`);
      }
      const follow1Pairs = [
        { label: 'MONACO CHASE — Stratified Limestone Escarpment', before: path.join(bDir, 'monaco_chase.jpg'), after: path.join(aDir, 'monaco_chase.jpg'), sx: 0, sy: 210 },
        { label: 'BARCELONA CHASE — Smooth Embankment & Linear Soil', before: path.join(bDir, 'barcelona_chase.jpg'), after: path.join(aDir, 'barcelona_chase.jpg'), sx: 420, sy: 300 },
        { label: 'SILVERSTONE TV — Turf Detail, Barrier AO & Matched Verge', before: path.join(bDir, 'silverstone_tv.jpg'), after: path.join(aDir, 'silverstone_tv.jpg'), sx: 720, sy: 380 },
        { label: 'HUNGARORING CHASE — Mid-Distance Verge & Barrier AO', before: path.join(bDir, 'hungaroring_chase.jpg'), after: path.join(aDir, 'hungaroring_chase.jpg'), sx: 1120, sy: 380 },
        { label: 'INTERLAGOS CHASE — Trackside Turf Detail & Barrier AO', before: path.join(bDir, 'interlagos_chase.jpg'), after: path.join(aDir, 'interlagos_chase.jpg'), sx: 0, sy: 420 },
      ];
      const follow1Out = path.join(OUT_DIR, 'compare-1to1-follow1.jpg');
      if (await compose1to1Compare(browser, follow1Pairs, follow1Out, '1:1 NATIVE CROPS (1920x1080) — FOLLOW-UP 15 CIRCUITS | BEFORE vs AFTER')) {
        console.log(`COMPARE FOLLOW1: ${follow1Out} (${(fs.statSync(follow1Out).size / 1024).toFixed(0)} KB)`);
      }
      const follow2Pairs = [
        { label: 'SILVERSTONE CHASE — 20-80m Grass, Stripes, Sheen & AO', before: path.join(bDir, 'silverstone_chase.jpg'), after: path.join(aDir, 'silverstone_chase.jpg'), sx: 1140, sy: 380 },
        { label: 'MONZA CHASE — 20-80m Grass, Stripes, Sheen & AO', before: path.join(bDir, 'monza_chase.jpg'), after: path.join(aDir, 'monza_chase.jpg'), sx: 1080, sy: 410 },
        { label: 'COTA CHASE — Smooth Embankment, Linear Soil & Turf', before: path.join(bDir, 'cota_chase.jpg'), after: path.join(aDir, 'cota_chase.jpg'), sx: 1120, sy: 370 },
        { label: 'SPA CHASE — Smooth Hill (No Slope Mowing) & Turf', before: path.join(bDir, 'spa_chase.jpg'), after: path.join(aDir, 'spa_chase.jpg'), sx: 1120, sy: 280 },
        { label: 'SUZUKA CHASE — 20-80m Verge Detail & Armco AO', before: path.join(bDir, 'suzuka_chase.jpg'), after: path.join(aDir, 'suzuka_chase.jpg'), sx: 0, sy: 370 },
      ];
      const follow2Out = path.join(OUT_DIR, 'compare-1to1-follow2.jpg');
      if (await compose1to1Compare(browser, follow2Pairs, follow2Out, '1:1 NATIVE CROPS (1920x1080) — MID-DISTANCE GRASS & EMBANKMENTS | BEFORE vs AFTER')) {
        console.log(`COMPARE FOLLOW2: ${follow2Out} (${(fs.statSync(follow2Out).size / 1024).toFixed(0)} KB)`);
      }
    }
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
