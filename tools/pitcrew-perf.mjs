// Solo GPU performance benchmark for watched-race double-stack pit stop (full 11-team pit lane).
// Filename matches *perf.mjs so tools/pod.sh runs it in the exclusive solo GPU slot.
// Outputs out/controls_modeler/double_stack_perf.json.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = path.resolve(ROOT, 'out/controls_modeler');
fs.mkdirSync(OUT, { recursive: true });

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.json': 'application/json', '.woff2': 'font/woff2', '.glb': 'model/gltf-binary',
  '.hdr': 'application/octet-stream', '.ktx2': 'image/ktx2', '.wasm': 'application/wasm',
  '.bin': 'application/octet-stream', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav',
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
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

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
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor(sorted.length * p)));
  return +sorted[idx].toFixed(2);
}

async function benchCase({ name, query, viewport, frames = 180 }) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

  await page.addInitScript(() => {
    const diag = { phase: 'boot', links: 0, postReadyLinks: 0 };
    window.__pitPerfDiag = diag;
    const proto = WebGL2RenderingContext.prototype;
    const origLink = proto.linkProgram;
    proto.linkProgram = function(prog) {
      diag.links++;
      if (diag.phase !== 'boot') diag.postReadyLinks++;
      return origLink.call(this, prog);
    };
  });

  const url = `http://127.0.0.1:${port}/dev/fm_graphics_engineer-view.html?live=0&${query}`;
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 90000 });
  await page.waitForFunction(() => {
    const s = window.__view && window.__view.stats && window.__view.stats();
    return s && s.crew && s.crew.glb === true;
  }, null, { timeout: 30000 });

  const result = await page.evaluate(async (N) => {
    const v = window.__view, snap = window.__snap, path = v.path, P = path.pit;
    const c1 = snap.cars.find(x => x.driverId === 'leclerc');
    const c2 = snap.cars.find(x => x.teamId === 'ferrari' && x !== c1);
    const box = { s: c1.s, d: c1.d };

    // Configure active double-stack framing (pit camera front 3/4 showing full double stack + adjacent pit lane)
    const a = path.at(box.s, {});
    const sg = P.sign;
    const ch = Math.cos(a.h), sh = Math.sin(a.h);
    const bx = a.x + a.nx * box.d, bz = a.z + a.nz * box.d;
    const wx = (lat, fwd) => bx + lat * ch + fwd * sh;
    const wz = (lat, fwd) => bz - lat * sh + fwd * ch;

    const setStopState = (tStop) => {
      c1.inPit = true; c1.pitPhase = 'stop'; c1.s = box.s; c1.d = box.d; c1.v = 0;
      c1.tyre.compound = tStop >= 1.3 ? 'H' : 'M';
      c1.pit = { t: tStop, dur: 2.6, to: 'H' };
      if (c2) {
        c2.inPit = true; c2.pitPhase = 'stop'; c2.s = path.wrap(box.s - 7.6); c2.d = box.d; c2.v = 0;
        c2.tyre.compound = 'M'; c2.pit = { t: 0, dur: 0, to: 'S' };
        const vc2 = v.cars.find(x => x.id === c2.driverId);
        if (vc2) { vc2.s = c2.s; vc2.d = c2.d; vc2.v = 0; }
      }
      snap.t += 0.01667;
      v.update(snap, 0.01667);
      const cam = v.camera3d;
      cam.fov = 42; cam.updateProjectionMatrix();
      cam.position.set(wx(-sg * 5.6, 8.6), a.y + 4.35, wz(-sg * 5.6, 8.6));
      cam.up.set(0, 1, 0);
      cam.lookAt(wx(sg * 0.4, -2.8), a.y + 0.95, wz(sg * 0.4, -2.8));
      cam.updateMatrixWorld(true);
      v.render();
    };

    // Warmup 30 frames before timing
    for (let i = 0; i < 30; i++) {
      setStopState((i * 0.08) % 2.6);
      await new Promise(r => requestAnimationFrame(r));
    }

    window.__pitPerfDiag.phase = 'measure';
    const dts = [];
    const cpuRenderMs = [];
    let drawCalls = 0, triangles = 0, crewStats = null;
    const gl = v.renderer && v.renderer.getContext && v.renderer.getContext();

    let prev = performance.now();
    for (let i = 0; i < N; i++) {
      const t0 = performance.now();
      setStopState((i * (2.6 / N)) % 2.6);
      if (gl) gl.finish();
      const t1 = performance.now();
      cpuRenderMs.push(t1 - t0);
      if (i === Math.floor(N / 2)) {
        const st = v.stats && v.stats();
        const info = v.renderer && v.renderer.info && v.renderer.info.render;
        drawCalls = st && st.calls != null ? st.calls : (info ? info.calls : 0);
        triangles = st && st.triangles != null ? st.triangles : (info ? info.triangles : 0);
        crewStats = st ? st.crew : null;
      }
      await new Promise(r => requestAnimationFrame(r));
      const now = performance.now();
      dts.push(now - prev);
      prev = now;
    }

    return {
      dts,
      cpuRenderMs,
      drawCalls,
      triangles,
      crewStats,
      linksTotal: window.__pitPerfDiag.links,
      postReadyLinks: window.__pitPerfDiag.postReadyLinks,
    };
  }, frames);

  await ctx.close();

  const sortedDt = [...result.dts].sort((a, b) => a - b);
  const sortedGpu = [...result.cpuRenderMs].sort((a, b) => a - b);
  const medDt = pct(sortedDt, 0.5);
  const out = {
    name,
    viewport,
    frames,
    drawCalls: result.drawCalls,
    triangles: result.triangles,
    frameMsMedian: medDt,
    frameMsP95: pct(sortedDt, 0.95),
    frameMsMax: pct(sortedDt, 1.0),
    fpsMedian: medDt > 0 ? +(1000 / medDt).toFixed(1) : 0,
    gpuFinishMsMedian: pct(sortedGpu, 0.5),
    gpuFinishMsP95: pct(sortedGpu, 0.95),
    linksTotal: result.linksTotal,
    postReadyShaderLinks: result.postReadyLinks,
    crewStats: result.crewStats,
    errors,
  };
  console.log('[perf]', JSON.stringify(out));
  return out;
}

try {
  const slots = 'crewSuit:perplexity,crewHelmet:hp,pitGantry:hp,garage:hp';
  const cases = [];
  cases.push(await benchCase({
    name: 'monza-double-stack-high-1080p',
    query: `c=monza&scene=pitstop&cam=pit&team=ferrari&focus=leclerc&stack=1&q=high&hud=0&pt=1.25&dur=2.6&slots=${slots}&settle=200`,
    viewport: { width: 1920, height: 1080 },
    frames: 150,
  }));
  cases.push(await benchCase({
    name: 'monza-double-stack-low-phone375',
    query: `c=monza&scene=pitstop&cam=pit&team=ferrari&focus=leclerc&stack=1&q=low&hud=0&pt=1.25&dur=2.6&settle=200`,
    viewport: { width: 375, height: 812 },
    frames: 120,
  }));
  const report = { timestamp: new Date().toISOString(), cases };
  fs.writeFileSync(path.join(OUT, 'double_stack_perf.json'), JSON.stringify(report, null, 2));
  const anyErr = cases.some(c => c.errors.length > 0);
  if (anyErr) process.exitCode = 1;
} finally {
  await browser.close();
  server.close();
}
