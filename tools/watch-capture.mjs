// Dev tool: opens F1 Manager 26 watched sessions in GPU Chrome (Playwright) and captures frames, circuit smoke tests,
// or real-time 1080p watch-mode performance & camera-cut benchmarks.
//
// Modes:
//   --mode session  (default)  Loads dev/fm_race_engineer-session.html (real runSession + model + HUD + createRaceView)
//     --query "circuit=spa&laps=10&weather=dry&autostart=0"
//     --shots "0:auto:grid,18:tv:lap1-tv,24:onboard:lap1-onboard"  or  --shotfile shots.json
//     Shot spec: "simSec:camera[:name[:js]]"  (simSec = target snapshot.t, or 0 for immediate / grid)
//   --mode view                Loads dev/fm_graphics_engineer-view.html (direct createRaceView harness)
//   --mode circuits            Loads every circuit in js/circuits/index.js and verifies zero errors
//   --mode bench               Real-time 1080p full-grid watch-mode benchmark + camera-cut hitch timings per tier
//     --tiers "low,med,high,ultra,auto" --circuit spa --cars 24 --duration 6
//   --mode m2fix               Verifies all M2 review fixes (shadows, TV cam tree audit on 3 circuits, Auto incident
//                              sequence + 16x cooldown, heli SC framing, WR-01 grid tyre sync, WR-18 canvas pick)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const arg = (k, d) => {
  const i = process.argv.indexOf('--' + k);
  return i > 0 && i + 1 < process.argv.length ? process.argv[i + 1] : d;
};
const hasFlag = (k) => process.argv.includes('--' + k);

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = path.resolve(arg('out', 'out/race_view_engineer'));
fs.mkdirSync(OUT, { recursive: true });
const [W, H] = arg('size', '1920x1080').split('x').map(Number);
const mode = arg('mode', 'session');
const query = arg('query', 'circuit=spa&laps=10&weather=dry&autostart=0');
const shotFile = arg('shotfile', arg('shot-file', ''));

const MIME = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
  '.glb': 'model/gltf-binary',
  '.hdr': 'application/octet-stream',
  '.ktx2': 'image/ktx2',
  '.wasm': 'application/wasm',
  '.bin': 'application/octet-stream',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
};

const server = http.createServer((req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/favicon.ico') { res.writeHead(204); return res.end(); }
  const f = path.join(ROOT, p === '/' ? 'index.html' : p);
  if (!f.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  if (req.method === 'HEAD') {
    return fs.stat(f, (e, st) => {
      if (e || !st.isFile()) { res.writeHead(404); return res.end(); }
      res.writeHead(200, {
        'content-type': MIME[path.extname(f)] || 'application/octet-stream',
        'content-length': st.size,
        'cache-control': 'no-store',
      });
      res.end();
    });
  }
  fs.readFile(f, (e, data) => {
    if (e) { console.warn('[http-server 404]', p); res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, {
      'content-type': MIME[path.extname(f)] || 'application/octet-stream',
      'content-length': data.length,
      'cache-control': 'no-store',
    });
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

// ANGLE OpenGL (EGL) backend avoids the Vulkan shadow-map GPU process crash on Runpod
const FLAGS = (process.env.CHROME_FLAGS || '--use-angle=gl-egl --ignore-gpu-blocklist --enable-gpu-rasterization')
  .split(' ')
  .filter(Boolean)
  .concat(['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--hide-scrollbars']);

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: FLAGS });

function isBenignFileLoaderAbort(r, okUrls) {
  const txt = r && r.failure ? r.failure().errorText : '';
  if (txt !== 'net::ERR_ABORTED') return false;
  const u = r.url();
  // Three.js r160 FileLoader ReadableStream progress wrapper emits a spurious Playwright requestfailed
  // after receiving a valid HTTP 200 (seen on .glb, .ktx2, and basis_transcoder.js/.wasm).
  if (okUrls && okUrls.has(u)) return true;
  return /\.(glb|ktx2|wasm)(\?|$)/i.test(u) || /basis_transcoder\.js(\?|$)/i.test(u);
}

function attachLoggers(page, log) {
  const okUrls = new Set();
  page.on('console', m => {
    const t = m.type();
    if (t === 'error' || t === 'warning' || /\[(race view|stage|session|watchfx|perf|pitcrew)/.test(m.text())) {
      log.push(`[${t}] ${m.text()}`.slice(0, 1500));
    }
  });
  page.on('pageerror', e => log.push('[pageerror] ' + String(e && e.stack || e).slice(0, 2000)));
  page.on('response', r => {
    if (r.status() >= 200 && r.status() < 300) okUrls.add(r.url());
    if (r.status() >= 400) log.push('[http ' + r.status() + '] ' + r.url().slice(0, 200));
  });
  page.on('requestfailed', r => {
    if (isBenignFileLoaderAbort(r, okUrls)) return;
    log.push('[requestfailed] ' + r.url().slice(0, 200) + ' ' + (r.failure() ? r.failure().errorText : ''));
  });
}

function parseShots() {
  if (shotFile) {
    return JSON.parse(fs.readFileSync(shotFile, 'utf8')).map(s => ({
      t: +s.t || 0,
      cam: s.cam || '',
      focus: s.focus || '',
      speed: s.speed != null ? +s.speed : null,
      pause: s.pause != null ? !!s.pause : null,
      start: !!s.start,
      hideHud: !!s.hideHud,
      name: s.name || `${s.cam || 'shot'}-${s.t || 0}`,
      js: s.js || '',
      settleMs: s.settleMs != null ? +s.settleMs : 450,
    }));
  }
  return arg('shots', '0:auto:grid,14:tv:lap1-tv,20:onboard:lap1-onboard').split(',').map(s => {
    const [t, cam, name, js] = s.split(':');
    return { t: +t || 0, cam: cam || '', focus: '', speed: null, pause: null, start: false, hideHud: false, name: name || `${cam || 'shot'}-${t}`, js: js || '', settleMs: 450 };
  });
}

async function getGlInfo(page, expr) {
  return page.evaluate((code) => {
    const view = (0, eval)(code);
    if (!view || !view.renderer) return null;
    const r = view.renderer, gl = r.getContext(), e = gl.getExtension('WEBGL_debug_renderer_info');
    return {
      renderer: e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
      webgl2: r.capabilities.isWebGL2,
      maxTex: r.capabilities.maxTextureSize,
      aniso: r.capabilities.getMaxAnisotropy(),
    };
  }, expr);
}

// ------------------------------------------------------------------ mode: session / view
async function runCapture() {
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  const log = [];
  attachLoggers(page, log);
  const isView = mode === 'view';
  const pagePath = isView ? '/dev/fm_graphics_engineer-view.html' : '/dev/fm_race_engineer-session.html';
  const url = `http://127.0.0.1:${port}${pagePath}?${query}`;
  const t0 = Date.now();
  await page.goto(url, { waitUntil: 'domcontentloaded' });

  let ready = false;
  for (let k = 0; k < 400; k++) {
    const st = await page.evaluate((v) => v
      ? { ready: !!window.__ready, err: (window.__errors && window.__errors[0]) || null }
      : { ready: !!(window.__fm && window.__fm.ready && window.__fm.view && !window.__fm.view.flat), err: window.__sessionError || null },
    isView);
    if (st.ready) { ready = true; break; }
    if (st.err) { log.push('[start error] ' + st.err); break; }
    await page.waitForTimeout(250);
  }

  const shots = parseShots();
  const result = { mode, url, ready, readyMs: Date.now() - t0, shots: [] };
  if (ready) {
    result.gl = await getGlInfo(page, isView ? 'window.__view' : 'window.__fm.view');
    const pre = arg('eval', '');
    if (pre) await page.evaluate(pre);

    for (const s of shots) {
      await page.evaluate(({ s, isView }) => {
        if (!isView) {
          const fm = window.__fm;
          if (s.start && fm.waiting) fm.api.start();
          if (s.speed != null) fm.api.setSpeed(s.speed);
          if (s.pause === true) fm.api.pause();
          else if (s.pause === false) fm.api.resume();
          const hud = document.querySelector('.rc-hud');
          if (hud) hud.style.visibility = s.hideHud ? 'hidden' : '';
        } else {
          if (s.speed != null && window.__snap) window.__snap.speed = s.speed;
          if (s.pause != null && window.__snap) window.__snap.paused = s.pause;
        }
      }, { s, isView });

      if (s.t > 0) {
        // Advance deterministically in 100ms wall steps (scaled by current speed) until snapshot.t reaches target
        for (let step = 0; step < 3000; step++) {
          const curT = await page.evaluate((v) => {
            if (v) return window.__snap ? window.__snap.t : 0;
            const fm = window.__fm;
            if (fm.waiting) fm.api.start();
            return fm.race ? fm.race.snapshot().t : 0;
          }, isView);
          if (curT >= s.t) break;
          await page.evaluate(() => { if (typeof window.advanceTime === 'function') window.advanceTime(100); });
          if (step % 8 === 7) await page.waitForTimeout(16);
        }
      }

      await page.evaluate(({ s, isView }) => {
        const view = isView ? window.__view : window.__fm.view;
        if (s.focus) {
          if (isView) view.setFocus(s.focus);
          else window.__fm.api.focus(s.focus);
        }
        if (s.cam) {
          if (isView) view.setCamera(s.cam);
          else window.__fm.api.camera(s.cam);
        }
        if (s.js) (0, eval)(s.js);
        if (typeof window.advanceTime === 'function') window.advanceTime(50);
      }, { s, isView });

      // Wait a couple of animation frames so async textures/mirrors/HUD settle cleanly
      await page.waitForTimeout(s.settleMs);
      await page.evaluate(() => { if (typeof window.advanceTime === 'function') window.advanceTime(16); });
      await page.waitForTimeout(60);

      const file = path.join(OUT, s.name + '.png');
      await page.screenshot({ path: file, type: 'png' });
      const info = await page.evaluate((v) => {
        const view = v ? window.__view : window.__fm.view;
        const text = typeof window.render_game_to_text === 'function' ? JSON.parse(window.render_game_to_text()) : null;
        return {
          stats: view.stats(),
          text,
          t: v ? (window.__snap ? window.__snap.t : 0) : (text ? text.t : 0),
        };
      }, isView);

      result.shots.push({ name: s.name, file: path.basename(file), ...info });
      const st = info.stats || {};
      console.log(`shot ${s.name}: t=${(info.t || 0).toFixed(1)}s  cam=${st.camera}/${st.shot ? st.shot.type : '-'}  cockpit=${!!st.cockpit}  ${st.calls} calls ${(st.triangles / 1000 | 0)}k tris  tier=${st.tier || st.quality}  night=${st.look ? st.look.night : '-'}`);
    }
  }
  result.log = log;
  const errors = log.filter(l => /^\[(error|pageerror|http |requestfailed|start error)/.test(l));
  result.errorCount = errors.length;
  fs.writeFileSync(path.join(OUT, 'result.json'), JSON.stringify(result, null, 2));
  console.log(`ready=${ready} in ${result.readyMs}ms; gl=${result.gl ? result.gl.renderer : 'none'}; log=${log.length} (errors=${errors.length})`);
  for (const l of log.slice(0, 40)) console.log('  ' + l.slice(0, 400));
  await page.close();
  if (!ready || errors.length > 0) process.exitCode = 1;
}

// ------------------------------------------------------------------ mode: circuits (all 25 circuits load check)
async function runCircuits() {
  const { CIRCUITS } = await import(path.join(ROOT, 'js/circuits/index.js'));
  const only = arg('only', '');
  const list = only ? only.split(',').filter(Boolean) : CIRCUITS.map(c => c.id);
  const quality = arg('q', 'med');
  const report = { mode: 'circuits', quality, count: list.length, passed: 0, failed: 0, circuits: [] };
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  for (const id of list) {
    const log = [];
    const okUrls = new Set();
    const onCon = m => { const t = m.type(); if (t === 'error' || t === 'warning') log.push(`[${t}] ${m.text()}`.slice(0, 800)); };
    const onErr = e => log.push('[pageerror] ' + String(e && e.stack || e).slice(0, 1000));
    const onRes = r => {
      if (r.status() >= 200 && r.status() < 300) okUrls.add(r.url());
      if (r.status() >= 400) log.push('[http ' + r.status() + '] ' + r.url().slice(0, 200));
    };
    const onFail = r => { if (!isBenignFileLoaderAbort(r, okUrls)) log.push('[requestfailed] ' + r.url().slice(0, 200) + ' ' + (r.failure() ? r.failure().errorText : '')); };
    page.on('console', onCon); page.on('pageerror', onErr); page.on('response', onRes); page.on('requestfailed', onFail);
    const t0 = Date.now();
    await page.goto(`http://127.0.0.1:${port}/dev/fm_graphics_engineer-view.html?c=${encodeURIComponent(id)}&q=${quality}&hud=0&cam=tv`, { waitUntil: 'domcontentloaded' });
    let ready = false;
    for (let k = 0; k < 240; k++) {
      const st = await page.evaluate(() => ({ ready: !!window.__ready, err: (window.__errors && window.__errors[0]) || null }));
      if (st.ready) { ready = true; break; }
      if (st.err) { log.push('[error] ' + st.err); break; }
      await page.waitForTimeout(250);
    }
    let stats = null;
    if (ready) {
      await page.evaluate(() => {
        window.advanceTime(100);
        window.__view.setCamera('onboard');
        window.advanceTime(60);
        window.__view.setCamera('tv');
        window.advanceTime(60);
      });
      await page.waitForTimeout(100);
      stats = await page.evaluate(() => window.__view.stats());
    }
    const errs = log.filter(l => /^\[(error|pageerror|http |requestfailed)/.test(l));
    const ok = ready && errs.length === 0;
    if (ok) report.passed++; else report.failed++;
    const entry = {
      id,
      ok,
      ms: Date.now() - t0,
      night: stats && stats.look ? stats.look.night : null,
      calls: stats ? stats.calls : null,
      tris: stats ? stats.triangles : null,
      trackCams: stats ? stats.trackCams : null,
      errors: errs,
    };
    report.circuits.push(entry);
    console.log(`${ok ? 'PASS' : 'FAIL'} ${id.padEnd(14)} ${String(entry.ms).padStart(5)}ms  night=${entry.night}  calls=${entry.calls}  tris=${entry.tris ? (entry.tris / 1000 | 0) + 'k' : '-'}  errs=${errs.length}`);
    for (const e of errs) console.log('   ' + e);
    page.off('console', onCon); page.off('pageerror', onErr); page.off('response', onRes); page.off('requestfailed', onFail);
  }
  fs.writeFileSync(path.join(OUT, arg('report', 'circuits.json')), JSON.stringify(report, null, 2));
  console.log(`circuits: ${report.passed}/${report.count} passed, ${report.failed} failed`);
  await page.close();
  if (report.failed > 0) process.exitCode = 1;
}

// ------------------------------------------------------------------ mode: bench (solo 1080p perf + camera-cut hitch test)
async function runBench() {
  const tiers = arg('tiers', 'low,med,high,ultra').split(',').filter(Boolean);
  const circuit = arg('circuit', 'spa');
  const cars = arg('cars', '24');
  const durationSec = +arg('duration', '6');
  const weather = arg('weather', 'dry');
  const report = { mode: 'bench', circuit, cars: +cars, weather, size: [W, H], durationSec, gl: null, tiers: {} };

  for (const tier of tiers) {
    const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
    const log = [];
    attachLoggers(page, log);
    const qParam = tier === 'auto' ? '' : `&q=${encodeURIComponent(tier)}`;
    const url = `http://127.0.0.1:${port}/dev/fm_race_engineer-session.html?circuit=${encodeURIComponent(circuit)}&laps=12&cars=${cars}&weather=${weather}${qParam}&autostart=1`;
    const t0 = Date.now();
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    let ready = false;
    for (let k = 0; k < 400; k++) {
      const st = await page.evaluate(() => ({ ready: !!(window.__fm && window.__fm.ready && window.__fm.view && !window.__fm.view.flat), err: window.__sessionError || null }));
      if (st.ready) { ready = true; break; }
      if (st.err) { log.push('[start error] ' + st.err); break; }
      await page.waitForTimeout(250);
    }
    const ttffMs = Date.now() - t0;
    if (!ready) {
      report.tiers[tier] = { ready: false, ttffMs, log };
      console.log(`BENCH ${tier}: FAILED TO START`);
      await page.close();
      continue;
    }
    if (!report.gl) report.gl = await getGlInfo(page, 'window.__fm.view');

    // Advance past lights-out into full-speed racing, settle, then measure real-time RAF + camera cuts
    const benchData = await page.evaluate(async ({ durSec, isAuto }) => {
      const fm = window.__fm;
      const view = fm.view;
      view.fixedResolution = !isAuto;
      if (typeof window.advanceTime === 'function') {
        for (let k = 0; k < 15; k++) window.advanceTime(1000);
      }
      // Let real-time RAF settle for 1.0s at full racing speed
      await new Promise(r => setTimeout(r, 1000));
      const snapNow = fm.race && fm.race.snapshot ? fm.race.snapshot() : {};

      const measure = (ms) => new Promise(resolve => {
        const dts = [];
        let last = performance.now();
        const end = last + ms;
        function tick(now) {
          dts.push(now - last);
          last = now;
          if (now < end) requestAnimationFrame(tick);
          else resolve(dts);
        }
        requestAnimationFrame(tick);
      });

      const steadyDts = await measure(durSec * 1000);

      const programsCount = () => (view.renderer && view.renderer.info && view.renderer.info.programs ? view.renderer.info.programs.length : 0);
      const estimateTexMB = () => {
        const seen = new Set();
        let texBytes = 0, geoBytes = 0;
        const addTex = t => {
          if (!t || !t.isTexture || seen.has(t)) return;
          seen.add(t);
          const img = t.image;
          if (!img) return;
          const w = img.width || img.videoWidth || 0;
          const h = img.height || img.videoHeight || 0;
          if (w > 0 && h > 0) texBytes += w * h * 4 * (t.generateMipmaps === false ? 1 : 1.33);
        };
        const seenGeo = new Set();
        if (view.scene) {
          addTex(view.scene.environment);
          addTex(view.scene.background);
          view.scene.traverse(o => {
            if (o.geometry && !seenGeo.has(o.geometry)) {
              seenGeo.add(o.geometry);
              const attrs = o.geometry.attributes || {};
              for (const ak of Object.keys(attrs)) {
                const a = attrs[ak];
                if (a && a.array && a.array.byteLength) geoBytes += a.array.byteLength;
              }
              if (o.geometry.index && o.geometry.index.array) geoBytes += o.geometry.index.array.byteLength;
            }
            if (!o.material) return;
            const ms = Array.isArray(o.material) ? o.material : [o.material];
            for (const m of ms) {
              if (!m) continue;
              for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'clearcoatNormalMap', 'envMap']) {
                if (m[k]) addTex(m[k]);
              }
            }
          });
        }
        const st = view.stats ? view.stats() : {};
        const rw = (st.size && st.size[0]) || 1920, rh = (st.size && st.size[1]) || 1080;
        // Post-processing HDR color + depth + bloom + shadow map rough RT budget
        const rtBytes = rw * rh * 8 * 3 + 2048 * 2048 * 4;
        const mem = view.renderer && view.renderer.info && view.renderer.info.memory ? view.renderer.info.memory : {};
        return {
          sceneUniqueTextures: seen.size,
          rendererTextures: mem.textures || 0,
          geometries: mem.geometries || 0,
          estimatedSceneTexMB: +(texBytes / (1024 * 1024)).toFixed(1),
          estimatedGeoMB: +(geoBytes / (1024 * 1024)).toFixed(1),
          estimatedVramMB: +((texBytes + geoBytes + rtBytes) / (1024 * 1024)).toFixed(1),
        };
      };

      const programsBeforeCuts = programsCount();
      // Camera-cut hitch test: measure the single worst RAF delta across 6 frames immediately after each cut
      const cuts = [];
      const carsList = view.cars;
      const d1 = carsList[0] ? carsList[0].id : null;
      const d2 = carsList[5] ? carsList[5].id : d1;
      const d3 = carsList[12] ? carsList[12].id : d1;
      const seq = [
        { label: 'tv', cam: 'tv', focus: d1 },
        { label: 'chase', cam: 'chase', focus: d1 },
        { label: 'onboard-1', cam: 'onboard', focus: d1 },
        { label: 'onboard-2', cam: 'onboard', focus: d2 },
        { label: 'heli', cam: 'heli', focus: d2 },
        { label: 'pit', cam: 'pit', focus: d3 },
        { label: 'tv-2', cam: 'tv', focus: d3 },
        { label: 'onboard-3', cam: 'onboard', focus: d3 },
      ];
      for (const step of seq) {
        const progBefore = programsCount();
        const cutStart = performance.now();
        if (step.focus) fm.api.focus(step.focus);
        fm.api.camera(step.cam);
        const cutDts = await new Promise(resolve => {
          const arr = [];
          let prev = cutStart;
          let left = 6;
          function tick(now) {
            arr.push(now - prev);
            prev = now;
            if (--left > 0) requestAnimationFrame(tick);
            else resolve(arr);
          }
          requestAnimationFrame(tick);
        });
        const progAfter = programsCount();
        cuts.push({
          label: step.label,
          firstFrameMs: +cutDts[0].toFixed(2),
          worstMs: +Math.max(...cutDts).toFixed(2),
          medianMs: +cutDts.slice().sort((a, b) => a - b)[Math.floor(cutDts.length / 2)].toFixed(2),
          programsBefore: progBefore,
          programsAfter: progAfter,
          programsAdded: progAfter - progBefore,
        });
      }
      const programsAfterCuts = programsCount();
      const texInfo = estimateTexMB();

      const sorted = steadyDts.slice().sort((a, b) => a - b);
      const pct = p => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] || 0;
      const avg = steadyDts.reduce((a, b) => a + b, 0) / Math.max(1, steadyDts.length);
      const p99 = pct(0.99);
      const worstCount = Math.max(1, Math.ceil(sorted.length * 0.01));
      const low1MeanMs = sorted.slice(-worstCount).reduce((a, b) => a + b, 0) / worstCount;
      return {
        carCount: view.cars ? view.cars.length : 0,
        phase: snapNow.phase || null,
        simT: snapNow.t || 0,
        frames: steadyDts.length,
        avgFps: +(1000 / Math.max(0.1, avg)).toFixed(1),
        low1PctFps: +(1000 / Math.max(0.1, low1MeanMs)).toFixed(1),
        avgMs: +avg.toFixed(2),
        p50Ms: +pct(0.5).toFixed(2),
        p95Ms: +pct(0.95).toFixed(2),
        p99Ms: +p99.toFixed(2),
        worstMs: +(sorted[sorted.length - 1] || 0).toFixed(2),
        over33ms: steadyDts.filter(d => d > 33.4).length,
        over50ms: steadyDts.filter(d => d > 50).length,
        programsBeforeCuts,
        programsAfterCuts,
        programsDeltaCuts: programsAfterCuts - programsBeforeCuts,
        textures: texInfo,
        cuts,
        worstCutMs: +Math.max(...cuts.map(c => c.worstMs)).toFixed(2),
        stats: view.stats(),
      };
    }, { durSec: durationSec, isAuto: tier === 'auto' });

    const errors = log.filter(l => /^\[(error|pageerror|http |requestfailed|start error)/.test(l));
    report.tiers[tier] = { ready: true, ttffMs, readyMs: ttffMs, ...benchData, errorCount: errors.length, errors };
    const st = benchData.stats || {};
    console.log(
      `TIER ${tier.padEnd(5)} (eff=${st.tier || st.quality}): ${String(benchData.avgFps).padStart(5)} fps (1%low=${benchData.low1PctFps}) | ttff=${ttffMs}ms | avg=${benchData.avgMs}ms p95=${benchData.p95Ms}ms worst=${benchData.worstMs}ms | worstCut=${benchData.worstCutMs}ms | progs=${benchData.programsBeforeCuts}->${benchData.programsAfterCuts} (+${benchData.programsDeltaCuts}) | vram~${benchData.textures.estimatedVramMB}MB (tex=${benchData.textures.rendererTextures} geo=${benchData.textures.geometries}) | calls=${st.calls} tris=${(st.triangles / 1000 | 0)}k | errs=${errors.length}`
    );
    await page.close();
  }

  fs.writeFileSync(path.join(OUT, 'bench.json'), JSON.stringify(report, null, 2));
  const anyFail = Object.values(report.tiers).some(t => !t.ready || t.errorCount > 0);
  if (anyFail) process.exitCode = 1;
}

// ------------------------------------------------------------------ mode: full-race (lights to chequered flag at 8x with pit stop, rain, and safety car)
async function runFullRace() {
  const circuit = arg('circuit', 'spa');
  const laps = +arg('laps', '5');
  const speed = +arg('speed', '8');
  const quality = arg('q', 'high');
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  const log = [];
  attachLoggers(page, log);
  const url = `http://127.0.0.1:${port}/dev/fm_race_engineer-session.html?circuit=${encodeURIComponent(circuit)}&laps=${laps}&weather=changeable&q=${quality}&autostart=0`;
  const t0 = Date.now();
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  let ready = false;
  for (let k = 0; k < 400; k++) {
    const st = await page.evaluate(() => ({ ready: !!(window.__fm && window.__fm.ready && window.__fm.view && !window.__fm.view.flat), err: window.__sessionError || null }));
    if (st.ready) { ready = true; break; }
    if (st.err) { log.push('[start error] ' + st.err); break; }
    await page.waitForTimeout(250);
  }
  const report = { mode: 'full-race', circuit, laps, speed, quality, ready, readyMs: Date.now() - t0, milestones: {}, shots: [] };
  if (ready) {
    report.gl = await getGlInfo(page, 'window.__fm.view');
    const snapShot = async (name) => {
      await page.waitForTimeout(180);
      const file = path.join(OUT, name + '.png');
      await page.screenshot({ path: file, type: 'png' });
      const st = await page.evaluate(() => ({
        snap: window.__fm.race.snapshot(),
        stats: window.__fm.view.stats(),
      }));
      report.shots.push({
        name,
        file: path.basename(file),
        t: st.snap.t,
        lap: st.snap.lap,
        phase: st.snap.phase,
        flag: st.snap.flag,
        rain: st.snap.weather && st.snap.weather.rain,
        wet: st.snap.weather && st.snap.weather.wetness,
        line: st.snap.weather && st.snap.weather.line,
        sc: st.snap.sc,
        camera: st.stats.camera,
        shot: st.stats.shot,
        watchFx: st.stats.watchFx,
      });
      console.log(`full-race shot ${name}: lap=${st.snap.lap}/${laps} phase=${st.snap.phase} flag=${st.snap.flag} rain=${(st.snap.weather?.rain || 0).toFixed(2)} sc=${st.snap.sc?.type || 'none'}(${!!st.snap.sc?.out}) cam=${st.stats.camera}/${st.stats.shot?.type}`);
    };

    // Start the race at requested speed (8x)
    await page.evaluate((sp) => {
      const fm = window.__fm;
      fm.api.start();
      fm.api.setSpeed(sp);
    }, speed);

    let gotStart = false, gotPit = false, gotRain = false, gotSc = false, gotFinish = false;
    let pitOrdered = false, rainTriggered = false, scTriggered = false;
    let maxSteps = 2200;
    for (let step = 0; step < maxSteps; step++) {
      await page.evaluate(() => { window.advanceTime(120); });
      if (step % 10 === 9) await page.waitForTimeout(16);
      const st = await page.evaluate(() => {
        const s = window.__fm.race.snapshot();
        const p = s.cars.find(c => c.isPlayer) || s.cars[0];
        const anyPit = s.cars.find(c => c.inPit);
        return {
          t: s.t, lap: s.lap, phase: s.phase, flag: s.flag,
          rain: s.weather ? s.weather.rain : 0,
          wet: s.weather ? s.weather.wetness : 0,
          scOut: !!(s.sc && s.sc.out),
          scType: s.sc ? s.sc.type : null,
          playerId: p ? p.driverId : null,
          playerInPit: !!(p && p.inPit),
          playerPitPhase: p ? p.pitPhase : null,
          anyPitId: anyPit ? anyPit.driverId : null,
        };
      });

      if (!gotStart && st.phase === 'racing' && st.t > 12) {
        gotStart = true;
        report.milestones.start = st.t;
        await snapShot('race-start');
      }
      // Order player pit stop on lap 1 -> 2 and trigger rain shower
      if (!pitOrdered && st.lap >= 1 && st.t > 45 && st.playerId) {
        pitOrdered = true;
        await page.evaluate(({ pid }) => {
          const fm = window.__fm;
          fm.race.command({ type: 'box', driverId: pid, compound: 'I', when: 'now' });
          fm.race.command({ type: 'order', kind: 'swap' });
          fm.race.command({ type: 'pace', driverId: pid, mode: 'attack' });
          fm.race.command({ type: 'energy', driverId: pid, mode: 'overtake' });
        }, { pid: st.playerId });
      }
      if (!rainTriggered && st.lap >= 2 && st.t > 90) {
        rainTriggered = true;
        await page.evaluate(() => {
          const R = window.__fm.race && window.__fm.race.R;
          if (R && R.wx) {
            R.wx.rain = 0.72;
            R.wx.wetness = 0.78;
            R.wx.line = 0.44;
          }
        });
      }
      if (!gotPit && st.playerInPit && st.playerPitPhase === 'stop') {
        gotPit = true;
        report.milestones.pit = st.t;
        await page.evaluate(({ pid }) => {
          window.__fm.api.focus(pid);
          window.__fm.api.camera('pit');
        }, { pid: st.playerId });
        await snapShot('race-pit');
        await page.evaluate(() => { window.__fm.api.camera('auto'); window.__fm.api.focus(null); });
      }
      if (!gotRain && st.rain >= 0.35) {
        gotRain = true;
        report.milestones.rain = st.t;
        await snapShot('race-rain');
      }
      if (!scTriggered && st.lap >= 2 && st.t > 140 && !st.playerInPit) {
        scTriggered = true;
        await page.evaluate(() => {
          const R = window.__fm.race && window.__fm.race.R;
          if (R && typeof R.deploySC === 'function') R.deploySC('Safety car deployed', true);
        });
      }
      if (!gotSc && st.scOut && st.scType === 'sc') {
        gotSc = true;
        report.milestones.sc = st.t;
        await snapShot('race-sc');
      }
      if (st.phase === 'finished') {
        gotFinish = true;
        report.milestones.finish = st.t;
        await snapShot('race-finish');
        break;
      }
    }
    report.completed = gotFinish;
    report.got = { start: gotStart, pit: gotPit, rain: gotRain, sc: gotSc, finish: gotFinish };
  }
  const errors = log.filter(l => /^\[(error|pageerror|http |requestfailed|start error)/.test(l));
  report.errorCount = errors.length;
  report.log = log;
  fs.writeFileSync(path.join(OUT, 'full-race.json'), JSON.stringify(report, null, 2));
  console.log(`full-race done: completed=${report.completed} got=${JSON.stringify(report.got)} errs=${errors.length}`);
  for (const e of errors.slice(0, 20)) console.log('  ' + e);
  await page.close();
  if (!ready || !report.completed || errors.length > 0) process.exitCode = 1;
}

// ------------------------------------------------------------------ mode: parity (drive.html + index.html desktop & 375px smoke check)
async function runParity() {
  const report = { mode: 'parity', drive: null, indexDesktop: null, indexPhone: null };

  // 1. drive.html full-grid race on Spa at 1080p high
  {
    const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
    const log = [];
    attachLoggers(page, log);
    const url = `http://127.0.0.1:${port}/drive.html?circuit=spa&mode=race&quality=high&go=1&auto=1&cam=chase`;
    const t0 = Date.now();
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    let ready = false;
    for (let k = 0; k < 300; k++) {
      const ok = await page.evaluate(() => !!(window.__drive && window.__drive.running && window.__drive.view && window.__drive.world));
      if (ok) { ready = true; break; }
      await page.waitForTimeout(250);
    }
    let stats = null;
    if (ready) {
      await page.waitForTimeout(3500);
      await page.screenshot({ path: path.join(OUT, 'drive-chase.png'), type: 'png' });
      stats = await page.evaluate(async () => {
        const dts = [];
        await new Promise(resolve => {
          let last = performance.now();
          const end = last + 3000;
          function tick(now) {
            dts.push(now - last);
            last = now;
            if (now < end) requestAnimationFrame(tick);
            else resolve();
          }
          requestAnimationFrame(tick);
        });
        const sorted = dts.slice().sort((a, b) => a - b);
        const avg = dts.reduce((a, b) => a + b, 0) / Math.max(1, dts.length);
        const v = window.__drive.view;
        const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] || 0;
        const res = {
          frames: dts.length,
          avgFps: +(1000 / Math.max(0.1, avg)).toFixed(1),
          avgMs: +avg.toFixed(2),
          p95Ms: +p95.toFixed(2),
          worstMs: +(sorted[sorted.length - 1] || 0).toFixed(2),
          cars: window.__drive.world && window.__drive.world.cars ? window.__drive.world.cars.length : 0,
        };
        if (v && typeof v.setCamera === 'function') v.setCamera('cockpit');
        return res;
      });
      await page.waitForTimeout(800);
      await page.screenshot({ path: path.join(OUT, 'drive-cockpit.png'), type: 'png' });
      const noseCam = await page.evaluate(() => {
        const v = window.__drive && window.__drive.view;
        if (!v || typeof v.setCamera !== 'function') return null;
        return { set: v.setCamera('nose'), cur: v.camera, list: v.cameras };
      });
      await page.waitForTimeout(450);
      await page.screenshot({ path: path.join(OUT, 'drive-nose.png'), type: 'png' });
      if (stats) stats.noseCam = noseCam;
    }
    const errors = log.filter(l => /^\[(error|pageerror|http |requestfailed)/.test(l));
    report.drive = { ready, readyMs: Date.now() - t0, stats, errorCount: errors.length, errors };
    console.log(`PARITY drive.html: ready=${ready} fps=${stats?.avgFps} p95=${stats?.p95Ms}ms worst=${stats?.worstMs}ms cars=${stats?.cars} errs=${errors.length}`);
    for (const e of errors.slice(0, 10)) console.log('  ' + e);
    await page.close();
  }

  // 2. index.html desktop 1920x1080
  {
    const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
    const log = [];
    attachLoggers(page, log);
    const t0 = Date.now();
    await page.goto(`http://127.0.0.1:${port}/index.html`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(800);
    await page.screenshot({ path: path.join(OUT, 'index-desktop.png'), type: 'png' });
    const layout = await page.evaluate(() => ({
      title: document.title,
      scrollW: document.documentElement.scrollWidth,
      innerW: window.innerWidth,
      overflowPx: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
    }));
    const errors = log.filter(l => /^\[(error|pageerror|http |requestfailed)/.test(l));
    report.indexDesktop = { readyMs: Date.now() - t0, layout, errorCount: errors.length, errors };
    console.log(`PARITY index.html desktop: overflow=${layout.overflowPx}px errs=${errors.length}`);
    for (const e of errors.slice(0, 10)) console.log('  ' + e);
    await page.close();
  }

  // 3. index.html phone 375x812
  {
    const page = await browser.newPage({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 2 });
    const log = [];
    attachLoggers(page, log);
    const t0 = Date.now();
    await page.goto(`http://127.0.0.1:${port}/index.html`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(800);
    await page.screenshot({ path: path.join(OUT, 'index-phone-375.png'), type: 'png' });
    const layout = await page.evaluate(() => ({
      scrollW: document.documentElement.scrollWidth,
      innerW: window.innerWidth,
      overflowPx: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
    }));
    const errors = log.filter(l => /^\[(error|pageerror|http |requestfailed)/.test(l));
    report.indexPhone = { readyMs: Date.now() - t0, layout, errorCount: errors.length, errors };
    console.log(`PARITY index.html phone 375px: overflow=${layout.overflowPx}px errs=${errors.length}`);
    for (const e of errors.slice(0, 10)) console.log('  ' + e);
    await page.close();
  }

  // 4. Watched session at 375x812 (phone viewport + auto tiering check)
  {
    const page = await browser.newPage({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 2 });
    const log = [];
    attachLoggers(page, log);
    const t0 = Date.now();
    await page.goto(`http://127.0.0.1:${port}/dev/fm_race_engineer-session.html?circuit=spa&laps=6&autostart=1`, { waitUntil: 'domcontentloaded' });
    let ready = false;
    for (let k = 0; k < 320; k++) {
      const st = await page.evaluate(() => ({ ready: !!(window.__fm && window.__fm.ready && window.__fm.view && !window.__fm.view.flat), err: window.__sessionError || null }));
      if (st.ready) { ready = true; break; }
      if (st.err) { log.push('[start error] ' + st.err); break; }
      await page.waitForTimeout(250);
    }
    let layout = null, stats = null;
    if (ready) {
      await page.evaluate(() => {
        for (let k = 0; k < 12; k++) if (typeof window.advanceTime === 'function') window.advanceTime(1000);
      });
      await page.waitForTimeout(900);
      await page.screenshot({ path: path.join(OUT, 'watch-phone-375.png'), type: 'png' });
      const info = await page.evaluate(async () => {
        const dts = [];
        await new Promise(resolve => {
          let last = performance.now();
          const end = last + 2000;
          function tick(now) {
            dts.push(now - last);
            last = now;
            if (now < end) requestAnimationFrame(tick);
            else resolve();
          }
          requestAnimationFrame(tick);
        });
        const avg = dts.reduce((a, b) => a + b, 0) / Math.max(1, dts.length);
        const st = window.__fm.view.stats();
        return {
          layout: {
            scrollW: document.documentElement.scrollWidth,
            innerW: window.innerWidth,
            overflowPx: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
          },
          stats: {
            avgFps: +(1000 / Math.max(0.1, avg)).toFixed(1),
            tier: st.tier || st.quality,
            quality: st.quality,
            calls: st.calls,
            tris: st.triangles,
            size: st.size,
          },
        };
      });
      layout = info.layout;
      stats = info.stats;
    }
    const errors = log.filter(l => /^\[(error|pageerror|http |requestfailed|start error)/.test(l));
    report.watchPhone = { ready, readyMs: Date.now() - t0, layout, stats, errorCount: errors.length, errors };
    console.log(`PARITY watch phone 375px: ready=${ready} overflow=${layout?.overflowPx}px tier=${stats?.tier} fps=${stats?.avgFps} errs=${errors.length}`);
    for (const e of errors.slice(0, 10)) console.log('  ' + e);
    await page.close();
  }

  fs.writeFileSync(path.join(OUT, 'parity.json'), JSON.stringify(report, null, 2));
  if (!report.drive.ready || report.drive.errorCount > 0 || report.indexDesktop.errorCount > 0 || report.indexPhone.errorCount > 0 || !report.watchPhone.ready || report.watchPhone.errorCount > 0) {
    process.exitCode = 1;
  }
}

// ------------------------------------------------------------------ mode: m2fix (all M2 review fixes + WR-01 + WR-18)
async function runM2Fix() {
  const report = {
    mode: 'm2fix',
    wr01: null,
    wr18: null,
    shadows: {},
    treeAudit: {},
    incident: {},
    incident16x: null,
    heli: {},
    errors: [],
  };

  // Part A: Spa watched session (WR-01, shadows, WR-18, Spa TV cam audit, heli race, Auto incident sequence, 16x cooldown, SC heli)
  {
    const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
    const log = [];
    attachLoggers(page, log);
    const url = `http://127.0.0.1:${port}/dev/fm_race_engineer-session.html?circuit=spa&laps=10&weather=dry&q=high&autostart=0`;
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    let ready = false;
    for (let k = 0; k < 400; k++) {
      const st = await page.evaluate(() => ({ ready: !!(window.__fm && window.__fm.ready && window.__fm.view && !window.__fm.view.flat), err: window.__sessionError || null }));
      if (st.ready) { ready = true; break; }
      if (st.err) { log.push('[start error] ' + st.err); break; }
      await page.waitForTimeout(250);
    }
    if (!ready) throw new Error('m2fix Spa session failed to start: ' + log.join('; '));
    report.gl = await getGlInfo(page, 'window.__fm.view');

    // 1. WR-01: Grid starting tyre sync at t=0 (before starting race)
    report.wr01 = await page.evaluate(() => {
      const fm = window.__fm;
      const snap0 = fm.race.snapshot();
      const pSnap = snap0.cars.find(c => c.isPlayer) || snap0.cars[0];
      const pid = pSnap.driverId;
      const beforeComp = pSnap.tyre.compound;
      const targetComp = beforeComp === 'S' ? 'M' : 'S';
      const vc = fm.view.cars.find(c => c.id === pid);
      const okCmd = fm.race.command({ type: 'plan', driverId: pid, stints: [{ compound: targetComp, laps: 5 }, { compound: 'H', laps: 5 }] });
      const snap1 = fm.race.snapshot();
      fm.view.update(snap1, 0);
      fm.view.render();
      const afterSnapComp = snap1.cars.find(c => c.driverId === pid).tyre.compound;
      return {
        pid,
        okCmd,
        t: snap1.t,
        beforeComp,
        targetComp,
        afterSnapComp,
        viewCompound: vc ? vc.compound : null,
        viewLastComp: vc ? vc.lastComp : null,
        pass: afterSnapComp === targetComp && vc && vc.compound === targetComp && vc.lastComp === targetComp,
      };
    });
    console.log(`WR-01 grid tyre sync: ${report.wr01.pass ? 'PASS' : 'FAIL'} (${report.wr01.beforeComp} -> ${report.wr01.viewCompound}, t=${report.wr01.t})`);

    // Start race and advance to Lap 1 racing pack in open daylight (~18s past lights out)
    await page.evaluate(() => {
      const fm = window.__fm;
      fm.api.start();
      fm.api.setSpeed(1);
    });
    for (let k = 0; k < 220; k++) {
      const t = await page.evaluate(() => { window.advanceTime(100); return window.__fm.race.snapshot().t; });
      if (t >= 20) break;
      if (k % 10 === 9) await page.waitForTimeout(16);
    }

    // 2. Item 1: TV shadow verification frame + WR-18 canvas click-to-focus on visible pack car
    await page.evaluate(() => {
      const fm = window.__fm;
      const leader = fm.race.snapshot().cars.slice().sort((a, b) => a.pos - b.pos)[0];
      fm.api.focus(leader.driverId);
      fm.api.camera('tv');
      window.advanceTime(80);
    });
    await page.waitForTimeout(350);
    await page.screenshot({ path: path.join(OUT, 'spa-tv-shadows.png'), type: 'png' });
    report.shadows.tv = await page.evaluate(() => window.__fm.view.stats());
    console.log(`M2FIX spa-tv-shadows.png captured (cam=${report.shadows.tv.camera}/${report.shadows.tv.shot?.type})`);

    // 3. WR-18: Real Playwright mouse click on canvas in TV view to pick a visible non-focused car
    const pickPrep = await page.evaluate(() => {
      const fm = window.__fm;
      const view = fm.view;
      const cam = view.camera3d;
      const canvas = view.renderer.domElement;
      const rect = canvas.getBoundingClientRect();
      cam.updateMatrixWorld();
      const fromId = view.focusId;
      let best = null;
      for (const c of view.cars) {
        if (c.id === fromId || c.hidden || !c.car || !c.car.group || !c.car.group.visible) continue;
        const p = c.car.group.position.clone();
        p.y += 0.55;
        p.project(cam);
        if (p.z < -1 || p.z > 1) continue;
        if (Math.abs(p.x) > 0.72 || Math.abs(p.y) > 0.65) continue;
        const px = rect.left + (p.x * 0.5 + 0.5) * rect.width;
        const py = rect.top + (-p.y * 0.5 + 0.5) * rect.height;
        const topEl = document.elementFromPoint(px, py);
        if (topEl !== canvas) continue;
        const dist = cam.position.distanceTo(c.car.group.position);
        if (!best || dist < best.dist) best = { id: c.id, px, py, dist };
      }
      return { fromId, best };
    });
    if (pickPrep.best) {
      await page.mouse.click(pickPrep.best.px, pickPrep.best.py);
      await page.waitForTimeout(200);
      const afterId = await page.evaluate(() => window.__fm.view.focusId);
      report.wr18 = {
        fromId: pickPrep.fromId,
        targetId: pickPrep.best.id,
        afterId,
        clickPx: [Math.round(pickPrep.best.px), Math.round(pickPrep.best.py)],
        pass: afterId === pickPrep.best.id && afterId !== pickPrep.fromId,
      };
    } else {
      report.wr18 = { fromId: pickPrep.fromId, targetId: null, pass: false, note: 'no unobstructed visible non-focused car found in center viewport' };
    }
    console.log(`WR-18 canvas click-to-focus: ${report.wr18.pass ? 'PASS' : 'FAIL'} (${report.wr18.fromId} -> ${report.wr18.afterId})`);

    // Chase shadow verification frame (refocus leader cleanly)
    await page.evaluate(() => {
      const fm = window.__fm;
      const leader = fm.race.snapshot().cars.slice().sort((a, b) => a.pos - b.pos)[0];
      fm.api.focus(leader.driverId);
      fm.api.camera('chase');
      window.advanceTime(80);
    });
    await page.waitForTimeout(350);
    await page.screenshot({ path: path.join(OUT, 'spa-chase-shadows.png'), type: 'png' });
    report.shadows.chase = await page.evaluate(() => window.__fm.view.stats());
    console.log(`M2FIX spa-chase-shadows.png captured`);

    // 4. Item 2: Audit EVERY TV cam on Spa (geometric tree clearance + live pixel check on all cams)
    const spaAudit = await page.evaluate(() => {
      const view = window.__fm.view;
      const audit = view.director.auditTreeClearance();
      const blocked = audit.filter(a => !a.clear);
      // Sample top-left & top-right pure-black pixel ratio across EVERY TV cam
      const cams = view.director.cams;
      const gl = view.renderer.getContext();
      const cw = gl.drawingBufferWidth, ch = gl.drawingBufferHeight;
      const boxW = Math.min(240, Math.floor(cw * 0.16));
      const boxH = Math.min(200, Math.floor(ch * 0.22));
      const buf = new Uint8Array(boxW * boxH * 4);
      const prevCam = view.director.camera;
      const prevFocus = view.focusId;
      const leader = view.cars.slice().sort((a, b) => (a.pos || 99) - (b.pos || 99))[0];
      const origS = leader.s, origD = leader.d;
      const camSamples = [];
      for (let i = 0; i < cams.length; i++) {
        const cm = cams[i];
        const aimS = view.path.wrap((cm.s0 != null ? cm.s0 : cm.s) + (cm.len || 120) * 0.45);
        const a = view.path.at(aimS, {});
        view.camera3d.position.set(cm.x, cm.y, cm.z);
        view.camera3d.fov = cm.fov || 30;
        view.camera3d.clearViewOffset();
        view.camera3d.lookAt(a.x, a.y + 0.65, a.z);
        view.camera3d.updateProjectionMatrix();
        view.camera3d.updateMatrixWorld(true);
        view.render();
        // Top-left corner (WebGL y=0 is bottom)
        gl.readPixels(0, ch - boxH, boxW, boxH, gl.RGBA, gl.UNSIGNED_BYTE, buf);
        let darkL = 0;
        for (let p = 0; p < buf.length; p += 4) if (buf[p] < 14 && buf[p + 1] < 14 && buf[p + 2] < 14) darkL++;
        // Top-right corner
        gl.readPixels(cw - boxW, ch - boxH, boxW, boxH, gl.RGBA, gl.UNSIGNED_BYTE, buf);
        let darkR = 0;
        for (let p = 0; p < buf.length; p += 4) if (buf[p] < 14 && buf[p + 1] < 14 && buf[p + 2] < 14) darkR++;
        const tot = boxW * boxH;
        camSamples.push({
          idx: i,
          s: Math.round(cm.s),
          clear: audit[i] ? audit[i].clear : true,
          darkTopLeftPct: +((darkL / tot) * 100).toFixed(2),
          darkTopRightPct: +((darkR / tot) * 100).toFixed(2),
        });
      }
      leader.s = origS; leader.d = origD;
      view.setFocus(prevFocus);
      view.setCamera(prevCam);
      const worst = camSamples.slice().sort((a, b) => Math.max(b.darkTopLeftPct, b.darkTopRightPct) - Math.max(a.darkTopLeftPct, a.darkTopRightPct))[0];
      return { total: cams.length, blockedCount: blocked.length, worstCornerCam: worst, camSamples };
    });
    report.treeAudit.spa = spaAudit;
    console.log(`M2FIX Spa TV cam tree audit: ${spaAudit.total} cams, blocked=${spaAudit.blockedCount}, worstCorner cam=${spaAudit.worstCornerCam?.idx} (TL=${spaAudit.worstCornerCam?.darkTopLeftPct}% TR=${spaAudit.worstCornerCam?.darkTopRightPct}%)`);
    // Save worst-corner cam frame on Spa to visually inspect
    if (spaAudit.worstCornerCam) {
      await page.evaluate((idx) => {
        const view = window.__fm.view;
        const cm = view.director.cams[idx];
        const aimS = view.path.wrap((cm.s0 != null ? cm.s0 : cm.s) + (cm.len || 120) * 0.45);
        const a = view.path.at(aimS, {});
        view.camera3d.position.set(cm.x, cm.y, cm.z);
        view.camera3d.fov = cm.fov || 30;
        view.camera3d.clearViewOffset();
        view.camera3d.lookAt(a.x, a.y + 0.65, a.z);
        view.camera3d.updateProjectionMatrix();
        view.camera3d.updateMatrixWorld(true);
        view.render();
        window.__skipRender = true;
      }, spaAudit.worstCornerCam.idx);
      await page.screenshot({ path: path.join(OUT, 'spa-tv-worst-cam.png'), type: 'png' });
      await page.evaluate(() => { window.__skipRender = false; });
    }

    // 5. Item 4a: Heli view during racing
    await page.evaluate(() => {
      const fm = window.__fm;
      fm.api.focus(null);
      fm.api.camera('heli');
      window.advanceTime(120);
    });
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(OUT, 'spa-heli-race.png'), type: 'png' });
    report.heli.race = await page.evaluate(() => window.__fm.view.stats());
    console.log(`M2FIX spa-heli-race.png captured`);

    // 6. Item 3: Staged incident sequence through AUTO camera (going off -> stopped with damage/debris/smoke/yellow LED -> closeup -> recovery & Auto return)
    await page.evaluate(() => {
      const fm = window.__fm;
      fm.api.focus(null);
      fm.api.camera('auto');
      fm.api.setSpeed(1);
      window.advanceTime(120);
    });
    await page.waitForTimeout(250);

    // Stage top-10 car (P4 non-player) going off via real model coast-off fields (outT, side, ghost)
    const incTarget = await page.evaluate(() => {
      const fm = window.__fm;
      const R = fm.race.R;
      const c = R.cars.find(x => !x.isPlayer && !x.out && x.pos >= 3 && x.pos <= 6) || R.cars.find(x => !x.isPlayer && !x.out);
      const prePos = c.pos;
      // Place on open sunlit Kemmel Straight approach so going-off, stop, smoke, debris & yellow LED post are crisp
      c.s = 1660;
      c.d = 4.2;
      c.v = 34;
      c.side = 1;
      c.brake = true;
      c.steer = 0.85;
      c.damage = 0.90;
      c.out = true;
      c.ghost = true;
      c.reason = 'Accident';
      c.outT = R.t;
      c.outLap = Math.max(0, c.lapsDone || 0);
      c.hidden = false;
      // Step 0.4s real time: car is actively slewing off tarmac with locked tyres/skids while Auto cuts to incident
      for (let k = 0; k < 4; k++) window.advanceTime(100);
      const st = fm.view.stats();
      const vc = fm.view.cars.find(x => x.id === c.driverId);
      return { id: c.driverId, prePos, v: +c.v.toFixed(1), d: +c.d.toFixed(2), shotType: st.shot?.type, focusId: fm.view.focusId, cam: st.camera, smokeKind: vc?.smokeKind };
    });
    await page.waitForTimeout(180);
    await page.screenshot({ path: path.join(OUT, 'incident-going-off.png'), type: 'png' });
    report.incident.goingOff = incTarget;
    console.log(`M2FIX incident-going-off.png: target=${incTarget.id} v=${incTarget.v} d=${incTarget.d} autoShot=${incTarget.shotType} focus=${incTarget.focusId}`);

    // Frame 2: Let real model coast() bring the car to v=0 in runoff with damage, debris, smoke & yellow LED post — still in Auto camera!
    const stoppedInfo = await page.evaluate((tid) => {
      const fm = window.__fm;
      const R = fm.race.R;
      const c = R.cars.find(x => x.driverId === tid);
      if (c) c.outT = R.t; // keep alive for stopped capture
      for (let k = 0; k < 28; k++) window.advanceTime(100);
      const st = fm.view.stats();
      const vc = fm.view.cars.find(x => x.id === tid);
      return {
        id: tid,
        v: c ? +c.v.toFixed(2) : null,
        d: c ? +c.d.toFixed(2) : null,
        hidden: c ? !!c.hidden : null,
        shotType: st.shot?.type,
        focusId: fm.view.focusId,
        smokeKind: vc?.smokeKind,
        hasSynthDamage: !!(vc?.synthDamage || vc?.damageState),
        watchFx: st.watchFx,
      };
    }, incTarget.id);
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(OUT, 'incident-stopped-auto.png'), type: 'png' });
    report.incident.stoppedAuto = stoppedInfo;
    console.log(`M2FIX incident-stopped-auto.png: v=${stoppedInfo.v} d=${stoppedInfo.d} autoShot=${stoppedInfo.shotType} focus=${stoppedInfo.focusId} debris=${stoppedInfo.watchFx?.debrisActive} smoke=${stoppedInfo.watchFx?.smokeActive} flag=${stoppedInfo.watchFx?.flagMode} post=${stoppedInfo.watchFx?.incidentPanelsActive}`);

    // Frame 3: Tight inspection closeup of damaged car + bent wheel + drooped wing + debris + smoke + yellow LED panel
    await page.evaluate((tid) => {
      const view = window.__fm.view;
      const vc = view.cars.find(x => x.id === tid);
      if (!vc) return;
      const side = vc.d >= 0 ? -1 : 1;
      const a = view.path.at(vc.s, {});
      // Position closeup 3/4 front-side from tarmac side so wing damage, bent wheel, debris, smoke & LED post are all crisp
      const cx = vc.x + a.tx * 7.8 + a.nx * (side * 6.8);
      const cy = vc.y + 2.3;
      const cz = vc.z + a.tz * 7.8 + a.nz * (side * 6.8);
      view.camera3d.position.set(cx, cy, cz);
      view.camera3d.fov = 38;
      view.camera3d.clearViewOffset();
      view.camera3d.lookAt(vc.x, vc.y + 0.8, vc.z);
      view.camera3d.updateProjectionMatrix();
      view.camera3d.updateMatrixWorld(true);
      view.render();
      window.__skipRender = true;
    }, stoppedInfo.id);
    await page.screenshot({ path: path.join(OUT, 'incident-closeup.png'), type: 'png' });
    await page.evaluate(() => { window.__skipRender = false; });
    console.log(`M2FIX incident-closeup.png captured`);

    // Frame 4: Recovery / clear — hide retired car, advance 5.5s real time in Auto mode, verify Auto returns to live race
    const recoveredInfo = await page.evaluate((tid) => {
      const fm = window.__fm;
      const R = fm.race.R;
      const c = R.cars.find(x => x.driverId === tid);
      if (c) c.hidden = true;
      for (let k = 0; k < 58; k++) window.advanceTime(100);
      const st = fm.view.stats();
      return {
        shotType: st.shot?.type,
        focusId: fm.view.focusId,
        returnedToRace: st.shot?.type !== 'incident' && fm.view.focusId !== tid,
        watchFx: st.watchFx,
      };
    }, stoppedInfo.id);
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(OUT, 'incident-recovered.png'), type: 'png' });
    report.incident.recovered = recoveredInfo;
    console.log(`M2FIX incident-recovered.png: returned=${recoveredInfo.returnedToRace} shot=${recoveredInfo.shotType} focus=${recoveredInfo.focusId} debris=${recoveredInfo.watchFx?.debrisActive} post=${recoveredInfo.watchFx?.incidentPanelsActive}`);

    // Test 8x/16x anti-cut-storm cooldown: trigger 3 top-10 non-player DNFs in rapid succession at 16x
    report.incident16x = await page.evaluate(() => {
      const fm = window.__fm;
      const R = fm.race.R;
      fm.api.setSpeed(16);
      fm.api.camera('auto');
      fm.api.focus(null);
      const victims = R.cars.filter(x => !x.isPlayer && !x.out && x.pos <= 10).slice(0, 3);
      let incidentCuts = 0;
      const seen = new Set();
      for (let i = 0; i < victims.length; i++) {
        victims[i].out = true;
        victims[i].ghost = true;
        victims[i].side = 1;
        victims[i].outT = R.t;
        victims[i].reason = 'Accident';
        victims[i].damage = 0.85;
        victims[i].v = 0;
        for (let k = 0; k < 12; k++) {
          window.advanceTime(100);
          const st = fm.view.stats();
          if (st.shot && st.shot.type === 'incident' && !seen.has(fm.view.focusId)) {
            seen.add(fm.view.focusId);
            incidentCuts++;
          }
        }
        victims[i].hidden = true;
      }
      fm.api.setSpeed(1);
      return { triggered: victims.length, incidentCuts, cutIds: Array.from(seen), pass: incidentCuts <= 1 };
    });
    console.log(`M2FIX 16x anti-cut-storm: ${report.incident16x.pass ? 'PASS' : 'FAIL'} (triggered=${report.incident16x.triggered}, cuts=${report.incident16x.incidentCuts})`);

    // 7. Item 4b: Safety Car + Heli cam framing (wait until SC is actually on track leading the bunched pack!)
    const scInfo = await page.evaluate(() => {
      const fm = window.__fm;
      const R = fm.race.R;
      if (typeof R.deploySC === 'function') R.deploySC('Safety car deployed', true);
      fm.api.setSpeed(8);
      for (let k = 0; k < 320; k++) {
        window.advanceTime(100);
        if (R.sc && !R.sc.wait && R.sc.picked && (R.t - R.sc.tJoin) > 12) break;
      }
      fm.api.setSpeed(1);
      fm.api.focus(null);
      fm.api.camera('heli');
      for (let k = 0; k < 15; k++) window.advanceTime(100);
      const snap = fm.race.snapshot();
      return { sc: snap.sc, scWait: R.sc ? !!R.sc.wait : null, scPicked: R.sc ? !!R.sc.picked : null, stats: fm.view.stats() };
    });
    await page.waitForTimeout(350);
    await page.screenshot({ path: path.join(OUT, 'race-sc-heli.png'), type: 'png' });
    report.heli.sc = scInfo;
    console.log(`M2FIX race-sc-heli.png captured (scOut=${scInfo.sc?.out} wait=${scInfo.scWait} picked=${scInfo.scPicked} shot=${scInfo.stats?.shot?.type})`);

    const errs = log.filter(l => /^\[(error|pageerror|http |requestfailed|start error)/.test(l));
    report.errors.push(...errs.map(e => '[spa] ' + e));
    await page.close();
  }

  // Part B: TV cam tree clearance audit + rendered frames on Monza and Red Bull Ring
  for (const cid of ['monza', 'red-bull-ring']) {
    const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
    const log = [];
    attachLoggers(page, log);
    await page.goto(`http://127.0.0.1:${port}/dev/fm_graphics_engineer-view.html?c=${cid}&q=high&hud=0&cam=tv`, { waitUntil: 'domcontentloaded' });
    let ready = false;
    for (let k = 0; k < 300; k++) {
      const st = await page.evaluate(() => ({ ready: !!window.__ready, err: (window.__errors && window.__errors[0]) || null }));
      if (st.ready) { ready = true; break; }
      if (st.err) { log.push('[error] ' + st.err); break; }
      await page.waitForTimeout(250);
    }
    if (ready) {
      await page.evaluate(() => { window.advanceTime(400); });
      await page.waitForTimeout(250);
      await page.screenshot({ path: path.join(OUT, `${cid}-tv.png`), type: 'png' });
      const audit = await page.evaluate(() => {
        const view = window.__view;
        const aList = view.director.auditTreeClearance();
        const blocked = aList.filter(a => !a.clear);
        const cams = view.director.cams;
        const gl = view.renderer.getContext();
        const cw = gl.drawingBufferWidth, ch = gl.drawingBufferHeight;
        const boxW = Math.min(240, Math.floor(cw * 0.16));
        const boxH = Math.min(200, Math.floor(ch * 0.22));
        const buf = new Uint8Array(boxW * boxH * 4);
        const samples = [];
        for (let i = 0; i < cams.length; i++) {
          const cm = cams[i];
          const aimS = view.path.wrap((cm.s0 != null ? cm.s0 : cm.s) + (cm.len || 120) * 0.45);
          const pt = view.path.at(aimS, {});
          view.camera3d.position.set(cm.x, cm.y, cm.z);
          view.camera3d.fov = cm.fov || 30;
          view.camera3d.clearViewOffset();
          view.camera3d.lookAt(pt.x, pt.y + 0.65, pt.z);
          view.camera3d.updateProjectionMatrix();
          view.camera3d.updateMatrixWorld(true);
          view.render();
          gl.readPixels(0, ch - boxH, boxW, boxH, gl.RGBA, gl.UNSIGNED_BYTE, buf);
          let darkL = 0;
          for (let p = 0; p < buf.length; p += 4) if (buf[p] < 14 && buf[p + 1] < 14 && buf[p + 2] < 14) darkL++;
          gl.readPixels(cw - boxW, ch - boxH, boxW, boxH, gl.RGBA, gl.UNSIGNED_BYTE, buf);
          let darkR = 0;
          for (let p = 0; p < buf.length; p += 4) if (buf[p] < 14 && buf[p + 1] < 14 && buf[p + 2] < 14) darkR++;
          const tot = boxW * boxH;
          samples.push({ idx: i, clear: aList[i] ? aList[i].clear : true, darkTopLeftPct: +((darkL / tot) * 100).toFixed(2), darkTopRightPct: +((darkR / tot) * 100).toFixed(2) });
        }
        const worst = samples.slice().sort((a, b) => Math.max(b.darkTopLeftPct, b.darkTopRightPct) - Math.max(a.darkTopLeftPct, a.darkTopRightPct))[0];
        return { total: cams.length, blockedCount: blocked.length, worstCornerCam: worst };
      });
      report.treeAudit[cid] = audit;
      console.log(`M2FIX ${cid} TV cam tree audit: ${audit.total} cams, blocked=${audit.blockedCount}, worstCorner cam=${audit.worstCornerCam?.idx} (TL=${audit.worstCornerCam?.darkTopLeftPct}% TR=${audit.worstCornerCam?.darkTopRightPct}%)`);
    }
    const errs = log.filter(l => /^\[(error|pageerror|http |requestfailed)/.test(l));
    report.errors.push(...errs.map(e => `[${cid}] ` + e));
    await page.close();
  }

  fs.writeFileSync(path.join(OUT, 'm2fix.json'), JSON.stringify(report, null, 2));
  console.log(`M2FIX COMPLETE: errors=${report.errors.length}`);
  if (report.errors.length > 0 || !report.wr01?.pass || !report.wr18?.pass || !report.incident16x?.pass) {
    process.exitCode = 1;
  }
}

// ------------------------------------------------------------------ mode: solid (watch-mode OBB solid separation + setDamage paint damage)
async function runSolid() {
  const report = {
    mode: 'solid',
    size: [W, H],
    gl: null,
    scenarios: {},
    pauseFreeze: null,
    incidentDamage: null,
    errors: [],
  };

  async function openSession(cid, laps = 10) {
    const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
    const log = [];
    attachLoggers(page, log);
    const url = `http://127.0.0.1:${port}/dev/fm_race_engineer-session.html?circuit=${encodeURIComponent(cid)}&laps=${laps}&weather=dry&q=high&autostart=0`;
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    let ready = false;
    for (let k = 0; k < 400; k++) {
      const st = await page.evaluate(() => ({
        ready: !!(window.__fm && window.__fm.ready && window.__fm.view && !window.__fm.view.flat),
        err: window.__sessionError || null,
      }));
      if (st.ready) { ready = true; break; }
      if (st.err) { log.push('[start error] ' + st.err); break; }
      await page.waitForTimeout(250);
    }
    return { page, log, ready };
  }

  // ---- Part 1: Spa Lap-1 (La Source TV + Heli AFTER), 16x, Pause, Pit Double-Stack, Safety-Car Queue, Staged Incident setDamage
  {
    const { page, log, ready } = await openSession('spa', 10);
    if (!ready) {
      report.errors.push('[spa] failed to load');
    } else {
      report.gl = await getGlInfo(page, 'window.__fm.view');
      await page.evaluate(() => {
        const fm = window.__fm;
        fm.api.start();
        fm.api.setSpeed(1);
        fm.view.resetOverlapStats();
        window.__skipRender = true;
        for (let k = 0; k < 220; k++) {
          window.advanceTime(100);
          if (fm.race.snapshot().t >= 20) break;
        }
        const leader = fm.race.snapshot().cars.slice().sort((a, b) => a.pos - b.pos)[0];
        fm.api.focus(leader.driverId);
        fm.api.camera('tv');
        window.__skipRender = false;
        window.advanceTime(80);
      });
      await page.waitForTimeout(350);
      await page.screenshot({ path: path.join(OUT, 'spa-lap1-tv-after.png'), type: 'png' });
      const tvSnap = await page.evaluate(() => ({
        t: +window.__fm.race.snapshot().t.toFixed(2),
        overlap: window.__fm.view.getOverlapStats(),
      }));
      console.log(`SOLID spa-lap1-tv-after.png: t=${tvSnap.t}s maxOv=${tvSnap.overlap.maxOverlapM}m latRes=${tvSnap.overlap.lateralResolutions} lonRes=${tvSnap.overlap.longitudinalResolutions}`);

      // La Source Heli AFTER frame (matches m2_fix/spa-heli-race.png)
      await page.evaluate(() => {
        const fm = window.__fm;
        fm.api.focus(null);
        fm.api.camera('heli');
        window.advanceTime(120);
      });
      await page.waitForTimeout(350);
      await page.screenshot({ path: path.join(OUT, 'spa-lap1-heli-after.png'), type: 'png' });
      console.log('SOLID spa-lap1-heli-after.png captured');

      // Pause freeze check right at La Source
      report.pauseFreeze = await page.evaluate(() => {
        const fm = window.__fm;
        const view = fm.view;
        fm.api.pause();
        const snap0 = view.cars.map(c => ({ s: c.s, d: c.d, x: c.x, z: c.z }));
        window.__skipRender = true;
        for (let k = 0; k < 15; k++) window.advanceTime(33.33);
        window.__skipRender = false;
        let maxDrift = 0;
        for (let i = 0; i < view.cars.length; i++) {
          const c = view.cars[i], p = snap0[i];
          const dr = Math.hypot(c.x - p.x, c.z - p.z);
          if (dr > maxDrift) maxDrift = dr;
        }
        fm.api.resume();
        return { maxPauseDriftM: +maxDrift.toFixed(6), pass: maxDrift < 1e-4 };
      });
      console.log(`SOLID pause freeze: maxDrift=${report.pauseFreeze.maxPauseDriftM}m (${report.pauseFreeze.pass ? 'PASS' : 'FAIL'})`);

      // Finish full Spa Lap 1 at 1x (30 Hz update frames)
      report.scenarios.spaLap1 = await page.evaluate(() => {
        const fm = window.__fm;
        window.__skipRender = true;
        let steps = 0;
        while (steps < 4500) {
          window.advanceTime(33.33);
          steps++;
          const s = fm.race.snapshot();
          const lead = s.cars.find(c => c.pos === 1);
          if (lead && lead.lap >= 2) break;
        }
        window.__skipRender = false;
        return { tEnd: +fm.race.snapshot().t.toFixed(2), ...fm.view.getOverlapStats() };
      });
      console.log(`SOLID spaLap1: frames=${report.scenarios.spaLap1.frames} maxOv=${report.scenarios.spaLap1.maxOverlapM}m maxOrig=${report.scenarios.spaLap1.maxOriginCenteredM}m ovFrames=${report.scenarios.spaLap1.overlapFrames} lat=${report.scenarios.spaLap1.lateralResolutions} lon=${report.scenarios.spaLap1.longitudinalResolutions}`);

      // Spa 16x stability run (40 sim-seconds)
      report.scenarios.spa16x = await page.evaluate(() => {
        const fm = window.__fm;
        fm.view.resetOverlapStats();
        fm.api.setSpeed(16);
        window.__skipRender = true;
        for (let k = 0; k < 90; k++) window.advanceTime(33.33);
        window.__skipRender = false;
        fm.api.setSpeed(1);
        return { tEnd: +fm.race.snapshot().t.toFixed(2), ...fm.view.getOverlapStats() };
      });
      console.log(`SOLID spa16x: frames=${report.scenarios.spa16x.frames} maxOv=${report.scenarios.spa16x.maxOverlapM}m maxOrig=${report.scenarios.spa16x.maxOriginCenteredM}m ovFrames=${report.scenarios.spa16x.overlapFrames}`);

      // Spa Pit-Lane Double Stack (both Ferraris boxing)
      const pitInfo = await page.evaluate(() => {
        const fm = window.__fm;
        fm.view.resetOverlapStats();
        fm.api.setSpeed(4);
        const fCars = fm.race.snapshot().cars.filter(c => c.teamId === 'ferrari');
        // Ensure a genuine back-to-back Ferrari double-stack if lap-2 gap widened past 120 m
        const fLive = fm.race.R.cars.filter(c => c.teamId === 'ferrari' && !c.out).sort((a, b) => a.pos - b.pos);
        if (fLive.length === 2) {
          const gap = fm.view.path.delta(fLive[1].s, fLive[0].s);
          if (gap > 110 || gap < 15) fLive[1].s = fm.view.path.wrap(fLive[0].s - 65);
        }
        for (const fc of fCars) {
          fm.race.command({ type: 'box', driverId: fc.driverId, compound: 'H', when: 'now' });
        }
        window.__skipRender = true;
        const visited = new Set();
        let bothInPit = false;
        let trailId = fCars[1] ? fCars[1].driverId : (fCars[0] ? fCars[0].driverId : null);
        for (let k = 0; k < 2400; k++) {
          window.advanceTime(33.33);
          const s = fm.race.snapshot();
          const liveF = s.cars.filter(c => c.teamId === 'ferrari');
          for (const fc of liveF) if (fc.inPit) visited.add(fc.driverId);
          const inCount = liveF.filter(c => c.inPit).length;
          if (inCount === 2) {
            bothInPit = true;
            const sorted = liveF.slice().sort((a, b) => a.pos - b.pos);
            trailId = sorted[1].driverId;
            break;
          }
        }
        fm.api.setSpeed(1);
        if (trailId) fm.api.focus(trailId);
        fm.api.camera('pit');
        window.__skipRender = false;
        window.advanceTime(60);
        return { visited: visited.size, bothInPit, trailId };
      });
      await page.waitForTimeout(300);
      await page.screenshot({ path: path.join(OUT, 'spa-pit-double-stack.png'), type: 'png' });
      report.scenarios.spaPitDoubleStack = await page.evaluate((pitMeta) => {
        const fm = window.__fm;
        fm.api.setSpeed(4);
        window.__skipRender = true;
        const visited = new Set();
        for (let k = 0; k < 1500; k++) {
          window.advanceTime(33.33);
          const s = fm.race.snapshot();
          const liveF = s.cars.filter(c => c.teamId === 'ferrari');
          for (const fc of liveF) if (fc.inPit) visited.add(fc.driverId);
          if (visited.size >= 1 && liveF.every(c => !c.inPit) && k > 40) break;
        }
        fm.api.setSpeed(1);
        window.__skipRender = false;
        return { ...pitMeta, ...fm.view.getOverlapStats() };
      }, pitInfo);
      console.log(`SOLID spaPitDoubleStack: bothInPit=${report.scenarios.spaPitDoubleStack.bothInPit} frames=${report.scenarios.spaPitDoubleStack.frames} maxOv=${report.scenarios.spaPitDoubleStack.maxOverlapM}m ovFrames=${report.scenarios.spaPitDoubleStack.overlapFrames}`);

      // Spa Safety-Car Queue
      const scShotInfo = await page.evaluate(() => {
        const fm = window.__fm;
        const R = fm.race.R;
        fm.view.resetOverlapStats();
        if (typeof R.deploySC === 'function') R.deploySC('Safety car deployed', true);
        fm.api.setSpeed(4);
        window.__skipRender = true;
        let activeFrames = 0;
        for (let k = 0; k < 2200; k++) {
          window.advanceTime(33.33);
          if (R.sc && !R.sc.wait && R.sc.picked) {
            activeFrames++;
            if ((R.t - R.sc.tJoin) > 18 && activeFrames >= 120) break;
          }
        }
        fm.api.setSpeed(1);
        fm.api.focus(null);
        fm.api.camera('heli');
        window.__skipRender = false;
        for (let k = 0; k < 6; k++) window.advanceTime(50);
        return { scOut: !!(R.sc && R.sc.out), scPicked: !!(R.sc && R.sc.picked), activeFrames };
      });
      await page.waitForTimeout(350);
      await page.screenshot({ path: path.join(OUT, 'spa-sc-queue.png'), type: 'png' });
      report.scenarios.spaSafetyCar = await page.evaluate((scMeta) => {
        const fm = window.__fm;
        fm.api.setSpeed(2);
        window.__skipRender = true;
        for (let k = 0; k < 300; k++) window.advanceTime(33.33);
        fm.api.setSpeed(1);
        window.__skipRender = false;
        return { ...scMeta, ...fm.view.getOverlapStats() };
      }, scShotInfo);
      console.log(`SOLID spaSafetyCar: scPicked=${report.scenarios.spaSafetyCar.scPicked} frames=${report.scenarios.spaSafetyCar.frames} maxOv=${report.scenarios.spaSafetyCar.maxOverlapM}m ovFrames=${report.scenarios.spaSafetyCar.overlapFrames}`);

      // Staged Incident Closeup with look_engineer setDamage paint damage
      const incMeta = await page.evaluate(() => {
        const fm = window.__fm;
        const R = fm.race.R;
        // Clear SC so yellow incident panel shows cleanly
        if (R.sc) R.sc = null;
        fm.api.focus(null);
        fm.api.camera('auto');
        fm.api.setSpeed(1);
        const c = R.cars.find(x => !x.isPlayer && !x.out && x.pos >= 2 && x.pos <= 6) || R.cars.find(x => !x.out);
        c.s = 1660;
        c.d = 4.2;
        c.v = 34;
        c.side = 1;
        c.brake = true;
        c.steer = 0.85;
        c.damage = 0.92;
        c.out = true;
        c.ghost = true;
        c.reason = 'Accident';
        c.outT = R.t;
        c.outLap = Math.max(0, c.lapsDone || 0);
        c.hidden = false;
        for (let k = 0; k < 32; k++) {
          if (k === 16) c.outT = R.t;
          window.advanceTime(100);
        }
        const vc = fm.view.cars.find(x => x.id === c.driverId);
        // Inspect live GPU damage uniforms on the car's painted body material
        let gpuMeta = null, gpuSpots = [];
        if (vc && vc.car && vc.car.group) {
          vc.car.group.traverse(o => {
            if (gpuMeta || !o.isMesh || !o.material) return;
            const ms = Array.isArray(o.material) ? o.material : [o.material];
            for (const m of ms) {
              const du = m && m.userData && m.userData.damageUniforms;
              if (du && du.uDamageMeta && du.uDamageMeta.value.x > 0) {
                const mv = du.uDamageMeta.value;
                gpuMeta = [+mv.x.toFixed(3), +mv.y.toFixed(3), +mv.z.toFixed(3), +mv.w.toFixed(3)];
                gpuSpots = du.uDamageSpots.value.map((sv, idx) => {
                  const pv = du.uDamageParams.value[idx];
                  return { x: +sv.x.toFixed(2), y: +sv.y.toFixed(2), z: +sv.z.toFixed(2), r: +sv.w.toFixed(2), depth: +pv.x.toFixed(2), scuff: +pv.y.toFixed(2), kind: pv.z };
                });
                break;
              }
            }
          });
        }
        // Position crisp 3/4 closeup from tarmac side to show nose + sidepod paint damage, exposed carbon, bent wheel, drooped wing, debris, smoke & LED post
        const view = fm.view;
        const side = vc.d >= 0 ? -1 : 1;
        const a = view.path.at(vc.s, {});
        const cx = vc.x + a.tx * 5.8 + a.nx * (side * 4.9);
        const cy = vc.y + 1.95;
        const cz = vc.z + a.tz * 5.8 + a.nz * (side * 4.9);
        view.camera3d.position.set(cx, cy, cz);
        view.camera3d.fov = 36;
        view.camera3d.clearViewOffset();
        view.camera3d.lookAt(vc.x, vc.y + 0.58, vc.z);
        view.camera3d.updateProjectionMatrix();
        view.camera3d.updateMatrixWorld(true);
        // Ensure LOD 0 is active for closeup inspection
        if (vc.car && typeof vc.car.setLOD === 'function') vc.car.setLOD(0);
        view.render();
        window.__skipRender = true;
        return {
          id: c.driverId,
          teamId: c.teamId,
          v: +c.v.toFixed(2),
          d: +c.d.toFixed(2),
          hasSynthDamage: !!vc.synthDamage,
          spotCount: vc.synthDamage && vc.synthDamage.spots ? vc.synthDamage.spots.length : 0,
          gpuMeta,
          gpuSpots,
          watchFx: view.stats().watchFx,
        };
      });
      await page.screenshot({ path: path.join(OUT, 'incident-closeup.png'), type: 'png' });
      await page.evaluate(() => { window.__skipRender = false; });
      report.incidentDamage = incMeta;
      console.log(`SOLID incident-closeup.png: id=${incMeta.id} team=${incMeta.teamId} gpuMeta=${JSON.stringify(incMeta.gpuMeta)} spots=${incMeta.spotCount}`);

      const errs = log.filter(l => /^\[(error|pageerror|http |requestfailed|start error)/.test(l));
      report.errors.push(...errs.map(e => '[spa] ' + e));
    }
    await page.close();
  }

  // ---- Part 2 & 3: Monaco Lap 1 + Marina Bay (Street Circuit) Lap 1
  for (const cfg of [
    { cid: 'monaco', key: 'monacoLap1', shotT: 14, shotName: 'monaco-lap1-tv.png' },
    { cid: 'marina-bay', key: 'marinaBayLap1', shotT: 15, shotName: 'marina-bay-lap1-tv.png' },
  ]) {
    const { page, log, ready } = await openSession(cfg.cid, 5);
    if (!ready) {
      report.errors.push(`[${cfg.cid}] failed to load`);
    } else {
      await page.evaluate((shotT) => {
        const fm = window.__fm;
        fm.api.start();
        fm.api.setSpeed(1);
        fm.view.resetOverlapStats();
        window.__skipRender = true;
        for (let k = 0; k < 700; k++) {
          window.advanceTime(33.33);
          if (fm.race.snapshot().t >= shotT) break;
        }
        const leader = fm.race.snapshot().cars.slice().sort((a, b) => a.pos - b.pos)[0];
        fm.api.focus(leader.driverId);
        fm.api.camera('tv');
        window.__skipRender = false;
        window.advanceTime(50);
      }, cfg.shotT);
      await page.waitForTimeout(300);
      await page.screenshot({ path: path.join(OUT, cfg.shotName), type: 'png' });
      report.scenarios[cfg.key] = await page.evaluate(() => {
        const fm = window.__fm;
        window.__skipRender = true;
        let steps = 0;
        while (steps < 4500) {
          window.advanceTime(33.33);
          steps++;
          const s = fm.race.snapshot();
          const lead = s.cars.find(c => c.pos === 1);
          if (lead && lead.lap >= 2) break;
        }
        window.__skipRender = false;
        return { tEnd: +fm.race.snapshot().t.toFixed(2), ...fm.view.getOverlapStats() };
      });
      const r = report.scenarios[cfg.key];
      console.log(`SOLID ${cfg.key}: frames=${r.frames} maxOv=${r.maxOverlapM}m maxOrig=${r.maxOriginCenteredM}m ovFrames=${r.overlapFrames} lat=${r.lateralResolutions} lon=${r.longitudinalResolutions}`);
      const errs = log.filter(l => /^\[(error|pageerror|http |requestfailed|start error)/.test(l));
      report.errors.push(...errs.map(e => `[${cfg.cid}] ` + e));
    }
    await page.close();
  }

  fs.writeFileSync(path.join(OUT, 'solid.json'), JSON.stringify(report, null, 2));
  const scKeys = Object.keys(report.scenarios);
  const badOv = scKeys.filter(k => (report.scenarios[k]?.maxOverlapM || 0) > 0 || (report.scenarios[k]?.maxOriginCenteredM || 0) > 0);
  console.log(`SOLID COMPLETE: scenarios=${scKeys.length} overlapFailures=${badOv.length} pausePass=${report.pauseFreeze?.pass} gpuDmg=${JSON.stringify(report.incidentDamage?.gpuMeta)} errors=${report.errors.length}`);
  if (report.errors.length > 0 || badOv.length > 0 || !report.pauseFreeze?.pass || !(report.incidentDamage?.gpuMeta?.[0] > 0.5)) {
    process.exitCode = 1;
  }
}

// ------------------------------------------------------------------ mode: cycles (3x watch -> drive -> hand-back -> watch -> drive in one tab vs fresh page)
async function runCycles() {
  const fixturePath = path.join(ROOT, 'dev/fixtures/mixed-weekend-race.json');
  const fixtureText = fs.readFileSync(fixturePath, 'utf8');
  const report = {
    mode: 'cycles',
    fixture: 'dev/fixtures/mixed-weekend-race.json',
    fresh: { watch: null, drive: null },
    cycles: [],
    growth: null,
    errors: [],
    warnings: [],
  };

  async function setupManagerPage() {
    const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
    const log = [];
    attachLoggers(page, log);
    await page.route('**/api/**', (r) => {
      const isList = r.request().method() === 'GET' && /\/api\/(saves|find)(\?|$)/.test(r.request().url());
      return r.fulfill({ status: 200, contentType: 'application/json', body: isList ? '[]' : '{"ok":true}' });
    });
    await page.goto(`http://127.0.0.1:${port}/index.html`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
    await page.evaluate((txt) => {
      window.__noReloadToken = 'cycles_3x_alive';
      const { game, career } = window.__game;
      const st = game.deserialize(txt);
      career.begin(st);
    }, fixtureText);
    await page.waitForTimeout(250);
    return { page, log };
  }

  async function navRail(page, label) {
    const btn = page.locator('.rail button.rail-link', { hasText: label }).first();
    await btn.waitFor({ state: 'visible', timeout: 10000 });
    await btn.click();
    await page.waitForTimeout(200);
  }

  async function enableDriveSetting(page) {
    await navRail(page, 'Settings');
    const toggleBtn = page.locator('button[role="switch"]', {
      has: page.locator('xpath=ancestor::*[contains(., "Drive sessions yourself")]'),
    });
    if (await toggleBtn.count()) {
      const on = await toggleBtn.first().getAttribute('aria-checked');
      if (on !== 'true') await toggleBtn.first().click();
    } else {
      await page.locator('label, .toggle, .field', { hasText: 'Drive sessions yourself' }).first().click();
    }
    await page.waitForTimeout(150);
  }

  async function inspectLiveStage(page, label) {
    return await page.evaluate((lbl) => {
      const fm = window.__fm;
      const v = fm && fm.view;
      const r = v && v.renderer;
      const gl = r && typeof r.getContext === 'function' ? r.getContext() : null;
      const info = r && r.info ? r.info : null;
      let driverMesh = null;
      if (v && v.scene) {
        v.scene.traverse((o) => {
          if (driverMesh || !o || !o.isSkinnedMesh) return;
          const g = o.geometry;
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          driverMesh = {
            name: o.name || '',
            visible: !!o.visible,
            hasUv1: !!(g && g.attributes && g.attributes.uv1),
            hasAGlove: !!(g && g.attributes && g.attributes.aGlove),
            groupsLen: g && Array.isArray(g.groups) ? g.groups.length : 0,
            matsLen: mats.length,
            matChannels: mats.map((m) => (m && m.map ? m.map.channel : null)),
          };
        });
      }
      return {
        label: lbl,
        mode: fm ? fm.mode : null,
        noReload: window.__noReloadToken === 'cycles_3x_alive',
        programs: info && info.programs ? info.programs.length : 0,
        geometries: info && info.memory ? info.memory.geometries : 0,
        textures: info && info.memory ? info.memory.textures : 0,
        calls: info && info.render ? info.render.calls : 0,
        triangles: info && info.render ? info.render.triangles : 0,
        glError: gl ? gl.getError() : -1,
        driverMesh,
      };
    }, label);
  }

  async function exerciseWatch(page, tag, capturePrefix) {
    await page.waitForFunction(() => !!(window.__fm && window.__fm.mode === 'watch' && window.__fm.ready === true), null, { timeout: 60000 });
    const startBtn = page.locator('.rc-grid button.rc-btn.primary');
    if (await startBtn.count()) {
      await startBtn.first().click();
    }
    await page.evaluate(() => {
      const fm = window.__fm;
      if (fm.waiting && fm.api && fm.api.start) fm.api.start();
      if (fm.api && fm.api.setSpeed) fm.api.setSpeed(1);
      window.__skipRender = true;
      for (let i = 0; i < 120; i++) window.advanceTime(100);
      if (fm.api) {
        fm.api.focus('hamilton');
        fm.api.camera('tv');
      }
      window.__skipRender = false;
      for (let i = 0; i < 3; i++) window.advanceTime(33.33);
    });
    await page.waitForTimeout(150);
    if (capturePrefix) {
      await page.screenshot({ path: path.join(OUT, `${capturePrefix}-tv.png`), type: 'png' });
    }
    await page.evaluate(() => {
      const fm = window.__fm;
      if (fm.api) {
        fm.api.focus('hamilton');
        fm.api.camera('onboard');
      }
      for (let i = 0; i < 4; i++) window.advanceTime(33.33);
    });
    await page.waitForTimeout(150);
    const info = await inspectLiveStage(page, tag);
    if (capturePrefix) {
      await page.screenshot({ path: path.join(OUT, `${capturePrefix}-onboard.png`), type: 'png' });
    }
    return info;
  }

  async function exerciseDrive(page, tag, capturePrefix) {
    await page.waitForFunction(() => {
      if (typeof window.render_game_to_text !== 'function') return false;
      const s = JSON.parse(window.render_game_to_text());
      return !!(s && s.screen === 'drive_session' && s.ready === true);
    }, null, { timeout: 90000 });
    const startBtn = page.locator('.rc-grid button.rc-btn.primary');
    if (await startBtn.count()) await startBtn.first().click();
    await page.evaluate(() => {
      for (let i = 0; i < 20; i++) {
        window.advanceTime(500);
        if (window.__fm && window.__fm.world && window.__fm.world.phase === 'racing') break;
      }
      if (window.__fm && window.__fm.view && window.__fm.view.setCamera) {
        window.__fm.view.setCamera('cockpit');
      }
      for (let i = 0; i < 6; i++) window.advanceTime(50);
    });
    await page.waitForTimeout(150);
    const info = await inspectLiveStage(page, tag);
    if (capturePrefix) {
      await page.screenshot({ path: path.join(OUT, `${capturePrefix}-cockpit.png`), type: 'png' });
    }
    await page.evaluate(() => {
      if (window.__fm && window.__fm.view && window.__fm.view.setCamera) {
        window.__fm.view.setCamera('chase');
      }
      for (let i = 0; i < 3; i++) window.advanceTime(33.33);
    });
    await page.waitForTimeout(120);
    if (capturePrefix) {
      await page.screenshot({ path: path.join(OUT, `${capturePrefix}-chase.png`), type: 'png' });
    }
    return info;
  }

  async function abandonSession(page) {
    await page.keyboard.press('Escape');
    const ab = page.locator('.rc-pm button[data-a="abandon"]');
    await ab.waitFor({ state: 'visible', timeout: 8000 });
    await ab.click();
    const yes = page.locator('.rc-pm button[data-a="abandon-yes"]');
    await yes.waitFor({ state: 'visible', timeout: 8000 });
    await yes.click();
    await page.waitForFunction(() => document.getElementById('session').hidden === true, null, { timeout: 15000 });
    await page.waitForTimeout(250);
  }

  async function handBackToWatch(page, tag, capturePrefix) {
    await page.keyboard.press('Escape');
    const hb = page.locator('.rc-pm button[data-a="handback"]');
    await hb.waitFor({ state: 'visible', timeout: 8000 });
    await hb.click();
    await page.waitForFunction(() => !!(window.__fm && window.__fm.mode === 'watch' && window.__fm.ready === true), null, { timeout: 60000 });
    await page.evaluate(() => {
      const fm = window.__fm;
      if (fm.api) {
        fm.api.focus('hamilton');
        fm.api.camera('tv');
      }
      for (let i = 0; i < 8; i++) window.advanceTime(100);
    });
    await page.waitForTimeout(150);
    if (capturePrefix) {
      await page.screenshot({ path: path.join(OUT, `${capturePrefix}-tv.png`), type: 'png' });
    }
    await page.evaluate(() => {
      const fm = window.__fm;
      if (fm.api) {
        fm.api.focus('hamilton');
        fm.api.camera('onboard');
      }
      for (let i = 0; i < 4; i++) window.advanceTime(33.33);
    });
    await page.waitForTimeout(150);
    const info = await inspectLiveStage(page, tag);
    if (capturePrefix) {
      await page.screenshot({ path: path.join(OUT, `${capturePrefix}-onboard.png`), type: 'png' });
    }
    return info;
  }

  const filterErrs = (log) => log.filter((l) => /^\[(error|pageerror|http |requestfailed|start error)/.test(l) || /Shader Error|undeclared identifier|INVALID_OPERATION|Too many active WebGL contexts/i.test(l));
  const filterWarns = (log) => log.filter((l) => /^\[warning\]/.test(l) && /WebGL|Shader|uv1|context/i.test(l));

  // 1. Fresh-page Watch baseline
  {
    const { page, log } = await setupManagerPage();
    await navRail(page, 'Race weekend');
    const raceRow = page.locator('li.wk-ses[data-session="race"]');
    await raceRow.locator('.wk-ses-actions button.primary, .wk-ses-actions button').first().click();
    report.fresh.watch = await exerciseWatch(page, 'fresh-watch', 'fresh-watch');
    const errs = filterErrs(log);
    const warns = filterWarns(log);
    report.errors.push(...errs.map((e) => '[fresh-watch] ' + e));
    report.warnings.push(...warns.map((w) => '[fresh-watch] ' + w));
    console.log(`CYCLES fresh-watch: prog=${report.fresh.watch.programs} geo=${report.fresh.watch.geometries} tex=${report.fresh.watch.textures} glErr=${report.fresh.watch.glError} uv1=${report.fresh.watch.driverMesh?.hasUv1} groups=${report.fresh.watch.driverMesh?.groupsLen} errs=${errs.length}`);
    await page.close();
  }

  // 2. Fresh-page Drive baseline
  {
    const { page, log } = await setupManagerPage();
    await enableDriveSetting(page);
    await navRail(page, 'Race weekend');
    const raceRow = page.locator('li.wk-ses[data-session="race"]');
    await raceRow.locator('[data-drive-choice="1"]').waitFor({ state: 'visible', timeout: 8000 });
    await raceRow.locator('[data-drive-choice="1"] button', { hasText: 'Drive' }).click();
    await page.waitForTimeout(100);
    await raceRow.locator('[data-drive-choice="1"] button', { hasText: 'Hamilton' }).click();
    await page.waitForTimeout(100);
    await raceRow.locator('.wk-ses-actions button', { hasText: 'Drive' }).click();
    report.fresh.drive = await exerciseDrive(page, 'fresh-drive', 'fresh-drive');
    const errs = filterErrs(log);
    const warns = filterWarns(log);
    report.errors.push(...errs.map((e) => '[fresh-drive] ' + e));
    report.warnings.push(...warns.map((w) => '[fresh-drive] ' + w));
    console.log(`CYCLES fresh-drive: prog=${report.fresh.drive.programs} geo=${report.fresh.drive.geometries} tex=${report.fresh.drive.textures} glErr=${report.fresh.drive.glError} uv1=${report.fresh.drive.driverMesh?.hasUv1} groups=${report.fresh.drive.driverMesh?.groupsLen} errs=${errs.length}`);
    await page.close();
  }

  // 3. Single-tab 3-cycle stress: Watch -> Drive -> Hand-back -> Watch -> Drive (3 full cycles = 9 3D mounts in one tab)
  {
    const { page, log } = await setupManagerPage();
    await enableDriveSetting(page);
    await navRail(page, 'Race weekend');

    for (let cyc = 1; cyc <= 3; cyc++) {
      const cycRec = { cycle: cyc, watch: null, drive: null, handback: null };
      const raceRow = page.locator('li.wk-ses[data-session="race"]');

      // 3a. Watch
      const prevErrN = filterErrs(log).length;
      await raceRow.locator('[data-drive-choice="1"]').waitFor({ state: 'visible', timeout: 10000 });
      await raceRow.locator('[data-drive-choice="1"] button', { hasText: 'Watch' }).click();
      await page.waitForTimeout(100);
      await raceRow.locator('.wk-ses-actions button', { hasText: 'Watch' }).click();
      cycRec.watch = await exerciseWatch(page, `cycle${cyc}-watch`, cyc === 3 ? 'cycle3-watch' : null);
      cycRec.watch.errDelta = filterErrs(log).length - prevErrN;
      console.log(`CYCLES c${cyc}-watch: prog=${cycRec.watch.programs} geo=${cycRec.watch.geometries} tex=${cycRec.watch.textures} glErr=${cycRec.watch.glError} uv1=${cycRec.watch.driverMesh?.hasUv1} groups=${cycRec.watch.driverMesh?.groupsLen} noReload=${cycRec.watch.noReload} errDelta=${cycRec.watch.errDelta}`);
      await abandonSession(page);

      // 3b. Drive
      const prevErrD = filterErrs(log).length;
      await raceRow.locator('[data-drive-choice="1"]').waitFor({ state: 'visible', timeout: 10000 });
      await raceRow.locator('[data-drive-choice="1"] button', { hasText: 'Drive' }).click();
      await page.waitForTimeout(100);
      await raceRow.locator('[data-drive-choice="1"] button', { hasText: 'Hamilton' }).click();
      await page.waitForTimeout(100);
      await raceRow.locator('.wk-ses-actions button', { hasText: 'Drive' }).click();
      cycRec.drive = await exerciseDrive(page, `cycle${cyc}-drive`, cyc === 3 ? 'cycle3-drive' : null);
      cycRec.drive.errDelta = filterErrs(log).length - prevErrD;
      console.log(`CYCLES c${cyc}-drive: prog=${cycRec.drive.programs} geo=${cycRec.drive.geometries} tex=${cycRec.drive.textures} glErr=${cycRec.drive.glError} uv1=${cycRec.drive.driverMesh?.hasUv1} groups=${cycRec.drive.driverMesh?.groupsLen} noReload=${cycRec.drive.noReload} errDelta=${cycRec.drive.errDelta}`);

      // 3c. Hand-back -> Watch (direct from Drive without leaving session)
      const prevErrH = filterErrs(log).length;
      cycRec.handback = await handBackToWatch(page, `cycle${cyc}-handback`, cyc === 3 ? 'cycle3-handback' : null);
      cycRec.handback.errDelta = filterErrs(log).length - prevErrH;
      console.log(`CYCLES c${cyc}-handback: prog=${cycRec.handback.programs} geo=${cycRec.handback.geometries} tex=${cycRec.handback.textures} glErr=${cycRec.handback.glError} uv1=${cycRec.handback.driverMesh?.hasUv1} groups=${cycRec.handback.driverMesh?.groupsLen} noReload=${cycRec.handback.noReload} errDelta=${cycRec.handback.errDelta}`);
      await abandonSession(page);

      report.cycles.push(cycRec);
    }

    const errs = filterErrs(log);
    const warns = filterWarns(log);
    report.errors.push(...errs.map((e) => '[single-tab] ' + e));
    report.warnings.push(...warns.map((w) => '[single-tab] ' + w));
    await page.close();
  }

  // Evaluate non-growth across fresh -> cycle 1 -> cycle 2 -> cycle 3 for each session type
  const checkSeries = (key, freshKey) => {
    const f = report.fresh[freshKey];
    const s = report.cycles.map((c) => c[key]);
    const [c1, c2, c3] = s;
    const progVsFresh = c3.programs - f.programs;
    const geoVsFresh = c3.geometries - f.geometries;
    const texVsFresh = c3.textures - f.textures;
    const progC3vsC2 = c3.programs - c2.programs;
    const geoC3vsC2 = c3.geometries - c2.geometries;
    const texC3vsC2 = c3.textures - c2.textures;
    const progC3vsC1 = c3.programs - c1.programs;
    const geoC3vsC1 = c3.geometries - c1.geometries;
    const texC3vsC1 = c3.textures - c1.textures;
    const noReload = s.every((x) => x.noReload === true);
    const glOk = f.glError === 0 && s.every((x) => x.glError === 0);
    const uv1Ok = s.every((x) => x.driverMesh && x.driverMesh.hasUv1 === true && x.driverMesh.groupsLen >= 2 && x.driverMesh.visible === true);
    return {
      fresh: { programs: f.programs, geometries: f.geometries, textures: f.textures },
      programs: [c1.programs, c2.programs, c3.programs],
      geometries: [c1.geometries, c2.geometries, c3.geometries],
      textures: [c1.textures, c2.textures, c3.textures],
      deltaC3vsFresh: { programs: progVsFresh, geometries: geoVsFresh, textures: texVsFresh },
      deltaC3vsC2: { programs: progC3vsC2, geometries: geoC3vsC2, textures: texC3vsC2 },
      deltaC3vsC1: { programs: progC3vsC1, geometries: geoC3vsC1, textures: texC3vsC1 },
      noReload,
      glOk,
      uv1Ok,
      pass: progVsFresh <= 0 && geoVsFresh <= 0 && texVsFresh <= 0
        && progC3vsC2 <= 0 && geoC3vsC2 <= 0 && texC3vsC2 <= 0
        && noReload && glOk && uv1Ok,
    };
  };
  report.growth = {
    watch: checkSeries('watch', 'watch'),
    drive: checkSeries('drive', 'drive'),
    handback: checkSeries('handback', 'watch'),
  };
  report.pass = report.errors.length === 0
    && report.warnings.length === 0
    && report.growth.watch.pass
    && report.growth.drive.pass
    && report.growth.handback.pass;

  fs.writeFileSync(path.join(OUT, 'cycles.json'), JSON.stringify(report, null, 2));
  console.log(`CYCLES COMPLETE: pass=${report.pass} errors=${report.errors.length} warnings=${report.warnings.length}`);
  console.log(`  watch:    ${JSON.stringify(report.growth.watch)}`);
  console.log(`  drive:    ${JSON.stringify(report.growth.drive)}`);
  console.log(`  handback: ${JSON.stringify(report.growth.handback)}`);
  for (const e of report.errors.slice(0, 20)) console.log('  ERR ' + e);
  for (const w of report.warnings.slice(0, 20)) console.log('  WARN ' + w);
  if (!report.pass) process.exitCode = 1;
}

try {
  if (mode === 'circuits') await runCircuits();
  else if (mode === 'bench') await runBench();
  else if (mode === 'full-race') await runFullRace();
  else if (mode === 'parity') await runParity();
  else if (mode === 'm2fix') await runM2Fix();
  else if (mode === 'solid') await runSolid();
  else if (mode === 'cycles') await runCycles();
  else await runCapture();
} finally {
  await browser.close();
  server.close();
}
