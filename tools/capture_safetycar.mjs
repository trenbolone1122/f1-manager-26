// Real-GPU verification & evidence capture for js/scenery/safetycar.js.
// Runs on rp-render-1201-0716 via: tools/pod.sh run body_modeler "node tools/capture_safetycar.mjs"
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = path.resolve(ROOT, 'out/body_modeler/safetycar');
fs.mkdirSync(OUT, { recursive: true });

const W = 1920, H = 1080;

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
};

const server = http.createServer((req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/favicon.ico') { res.writeHead(204); return res.end(); }
  const f = path.join(ROOT, p === '/' ? 'index.html' : p);
  if (!f.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  if (req.method === 'HEAD') {
    return fs.stat(f, (e, st) => {
      if (e || !st.isFile()) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'content-length': st.size, 'cache-control': 'no-store' });
      res.end();
    });
  }
  fs.readFile(f, (e, data) => {
    if (e) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'content-length': data.length, 'cache-control': 'no-store' });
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

function attachLoggers(page, logs) {
  const okUrls = new Set();
  page.on('console', m => {
    const t = m.type();
    if (t === 'error' || t === 'warning') logs.push(`[${t}] ${m.text().slice(0, 1200)}`);
  });
  page.on('pageerror', e => logs.push(`[pageerror] ${String(e && e.stack || e).slice(0, 1500)}`));
  page.on('response', r => {
    if (r.status() >= 200 && r.status() < 300) okUrls.add(r.url());
    if (r.status() >= 400) logs.push(`[http ${r.status()}] ${r.url().slice(0, 220)}`);
  });
  page.on('requestfailed', r => {
    const u = r.url();
    const err = r.failure() ? r.failure().errorText : '';
    if (err === 'net::ERR_ABORTED' && (okUrls.has(u) || /\.(glb|ktx2|wasm)(\?|$)/i.test(u) || /basis_transcoder\.js/i.test(u))) return;
    logs.push(`[requestfailed] ${u.slice(0, 220)} ${err}`);
  });
}

async function waitReady(page, timeoutMs = 45000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const st = await page.evaluate(() => ({
      ready: !!window.__ready,
      err: (window.__errors && window.__errors[0]) || null,
    }));
    if (st.err) throw new Error('Page error during init: ' + st.err);
    if (st.ready) return;
    await new Promise(r => setTimeout(r, 150));
  }
  throw new Error('Timed out waiting for window.__ready');
}

// Helper injected into page to place broadcast camera relative to the safety car
async function aimCameraAtSC(page, { fwd, side, height, lookFwd = 0.0, lookY = 0.65, fov = 38, forceLod = -1 }) {
  return page.evaluate(({ fwd, side, height, lookFwd, lookY, fov, forceLod }) => {
    const view = window.__view;
    const snap = window.__snap;
    const scGrp = view.scene.getObjectByName('safety-car');
    const scApi = scGrp && scGrp.userData && scGrp.userData.safetyCar;
    if (!scGrp || !scApi) throw new Error('safety-car object missing from scene');
    if (forceLod >= 0) scApi.setLOD(forceLod);
    else scApi.setLOD(-1);

    const h = scGrp.rotation.y;
    const fx = Math.sin(h), fz = Math.cos(h);
    const lx = fz, lz = -fx; // +X left in car frame

    const cx = scGrp.position.x + fx * fwd + lx * side;
    const cy = scGrp.position.y + height;
    const cz = scGrp.position.z + fz * fwd + lz * side;

    const tx = scGrp.position.x + fx * lookFwd;
    const ty = scGrp.position.y + lookY;
    const tz = scGrp.position.z + fz * lookFwd;

    const cam = view.camera3d;
    cam.fov = fov;
    cam.position.set(cx, cy, cz);
    cam.up.set(0, 1, 0);
    cam.lookAt(tx, ty, tz);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld(true);

    // Sync SC LOD selection to the new camera distance without moving world state
    scApi.update(0, snap, { speed: 1, paused: true, camera: cam });
    view.render();
    view.render();

    const dist = Math.hypot(cx - scGrp.position.x, cy - scGrp.position.y, cz - scGrp.position.z);
    return {
      dist: Math.round(dist * 10) / 10,
      scStats: scApi.getStats(),
      programs: view.renderer.info.programs ? view.renderer.info.programs.length : -1,
      calls: view.renderer.info.render.calls,
      tris: view.renderer.info.render.triangles,
    };
  }, { fwd, side, height, lookFwd, lookY, fov, forceLod });
}

const report = {
  glbBytes: fs.statSync(path.join(ROOT, 'assets/models/parts/safetycar.glb')).size,
  indexBoot: {},
  gl: null,
  warmupCheck: {},
  shots: {},
  errors: [],
};

try {
  // -------------------------------------------------------------------------
  // 1. Verify index.html boots cleanly with zero console / page errors
  // -------------------------------------------------------------------------
  {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
    const logs = [];
    attachLoggers(page, logs);
    await page.goto(`http://127.0.0.1:${port}/index.html`, { waitUntil: 'networkidle', timeout: 30000 });
    await new Promise(r => setTimeout(r, 800));
    const errs = logs.filter(l => l.startsWith('[error]') || l.startsWith('[pageerror]') || l.startsWith('[http 4') || l.startsWith('[http 5'));
    report.indexBoot = { ok: errs.length === 0, errors: errs, warnings: logs.filter(l => l.startsWith('[warning]')).length };
    if (errs.length) report.errors.push(...errs.map(e => `index.html: ${e}`));
    await page.close();
    console.log('[1/4] index.html boot check:', JSON.stringify(report.indexBoot));
  }

  // -------------------------------------------------------------------------
  // 2. Spa Daylight: warmup & zero-mid-race-link check + hero 3/4 front/rear + pack + green + far LOD
  // -------------------------------------------------------------------------
  {
    const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
    const logs = [];
    attachLoggers(page, logs);
    // Start WITHOUT sc deployed so we can prove zero new shader programs on FIRST deploy!
    await page.goto(`http://127.0.0.1:${port}/dev/fm_graphics_engineer-view.html?c=spa&q=high&hud=0&live=0&sc=0&s=520&gap=16&settle=300`, { waitUntil: 'domcontentloaded' });
    await waitReady(page);

    report.gl = await page.evaluate(() => {
      const r = window.__view.renderer;
      const gl = r.getContext();
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      return {
        renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
        webgl2: r.capabilities.isWebGL2,
        warmup: window.__view.stats().warmup,
      };
    });

    // Program count audit: before SC deploy vs after first SC deploy, LOD0/1/2, ending=true, braking, rain, 16x
    report.warmupCheck = await page.evaluate(() => {
      const view = window.__view;
      const snap = window.__snap;
      const scGrp = view.scene.getObjectByName('safety-car');
      const scApi = scGrp.userData.safetyCar;
      const progCount = () => (view.renderer.info.programs ? view.renderer.info.programs.length : -1);

      view.render();
      const beforeDeploy = progCount();

      // Deploy SC on Kemmel straight (clean scenic sun-lit section of Spa around s=1650m)
      const scS = 1650;
      snap.sc = { type: 'sc', s: scS, d: 0, v: 54, out: true, ending: false, waiting: false, lapsLeft: 2 };
      snap.phase = 'sc';
      snap.flag = 'sc';
      // Bunch the F1 pack in crisp formation directly behind the SC!
      for (let i = 0; i < snap.cars.length; i++) {
        const c = snap.cars[i];
        c.s = view.path.wrap(scS - 11 - i * 8.2);
        c.d = (i % 2 === 0 ? -1.4 : 1.4) * (i < 6 ? 0.75 : 1.0);
        c.v = 54;
        c.inPit = false;
        c.pitPhase = null;
        c.out = false;
        c.hidden = false;
      }

      view.update(snap, 1 / 60);
      view.render();
      const afterDeploy = progCount();

      // Test LOD0 / LOD1 / LOD2 draw calls & program counts
      scApi.setLOD(0); view.render();
      const lod0 = scApi.getStats();
      scApi.setLOD(1); view.render();
      const lod1 = scApi.getStats();
      scApi.setLOD(2); view.render();
      const lod2 = scApi.getStats();
      scApi.setLOD(-1);
      const afterLods = progCount();

      // Test ending=true (green) + 16x stability + pause freeze
      snap.sc.ending = true;
      for (let k = 0; k < 20; k++) {
        snap.t += 16 / 60;
        snap.sc.s = view.path.wrap(snap.sc.s + 54 * (16 / 60));
        view.update(snap, 1 / 60);
      }
      view.render();
      const afterGreenAnd16x = progCount();
      const greenMode = scApi.getStats().lightMode;

      // Test rain activation (spray + wet beads shader) without recompiling!
      snap.weather.rain = 0.85;
      snap.weather.wetness = 0.9;
      snap.weather.line = 0.88;
      view.update(snap, 1 / 60);
      view.render();
      const afterRainToggle = progCount();

      // Restore clean dry daylight state on Kemmel straight for isolated daylight hero 3/4 shots
      snap.weather.rain = 0;
      snap.weather.wetness = 0;
      snap.weather.line = 0;
      snap.sc.ending = false;
      snap.sc.s = scS;
      snap.sc.d = 0;
      snap.sc.v = 54;
      scApi.state.init = false;
      // Keep F1 pack back behind during clean hero 3/4 close-ups (pulled tight for pack shot next!)
      for (let i = 0; i < snap.cars.length; i++) {
        const c = snap.cars[i];
        c.s = view.path.wrap(scS - 28 - i * 8.5);
        c.d = (i % 2 === 0 ? -1.1 : 1.1);
        c.v = 54;
      }
      for (let k = 0; k < 6; k++) {
        snap.t += 1 / 60;
        view.update(snap, 1 / 60);
      }
      // Sync flash clock right onto peak amber left-bank pulse (cyc ~ 0.06)
      scApi.state.clock = 0.06 / 1.65;
      scApi.update(0, snap, { speed: 1, paused: true, camera: view.camera3d });
      view.render();

      return {
        beforeDeploy,
        afterDeploy,
        afterLods,
        afterGreenAnd16x,
        afterRainToggle,
        deltaFirstDeploy: afterDeploy - beforeDeploy,
        deltaTotalMidRace: afterRainToggle - beforeDeploy,
        glbLoaded: lod0.glbLoaded,
        lod0DrawCalls: lod0.drawCalls,
        lod1DrawCalls: lod1.drawCalls,
        lod2DrawCalls: lod2.drawCalls,
        greenMode,
      };
    });
    console.log('[2/4] Spa warmup & LOD telemetry:', JSON.stringify(report.warmupCheck));

    // Shot A: Daylight 3/4 Front Hero Close-Up (amber strobe lit, sun-side highlight)
    // Check sun direction on Spa so we put camera on the well-lit 3/4 side!
    const litSide = await page.evaluate(() => {
      const view = window.__view;
      const scGrp = view.scene.getObjectByName('safety-car');
      let sunDir = { x: 0.5, y: 0.7, z: 0.5 };
      view.scene.traverse(o => {
        if (o.isDirectionalLight && o.intensity > 1) {
          sunDir = { x: o.position.x, y: o.position.y, z: o.position.z };
        }
      });
      const h = scGrp.rotation.y;
      const lx = Math.cos(h), lz = -Math.sin(h);
      return (sunDir.x * lx + sunDir.z * lz) >= 0 ? +1 : -1;
    });

    report.shots.day_front34 = await aimCameraAtSC(page, {
      fwd: 4.9,
      side: litSide * 3.1,
      height: 1.28,
      lookFwd: 0.15,
      lookY: 0.62,
      fov: 35,
    });
    await page.screenshot({ path: path.join(OUT, 'sc_day_front34.png') });

    // Shot B: Daylight 3/4 Rear Hero Close-Up (BRAKING hard so brake lamps + CHMSL + tail blade blaze!)
    await page.evaluate(() => {
      const view = window.__view;
      const snap = window.__snap;
      const scGrp = view.scene.getObjectByName('safety-car');
      const scApi = scGrp.userData.safetyCar;
      // Run clean physical deceleration ramp 62 -> 24 m/s over 3s so brake lights + heat engage via snapshot only
      for (let i = 0; i <= 60; i++) {
        const frac = i / 60;
        snap.t += 0.05;
        snap.sc.v = 62 - 38 * frac;
        scApi.update(0.05, snap, { speed: 1, paused: false, camera: view.camera3d });
      }
      // Re-park cleanly at s=1650 while keeping full brake hold & amber peak pulse
      snap.sc.s = 1650;
      snap.sc.v = 24;
      scApi.state.s = 1650;
      scApi.state.clock = 0.56 / 1.65; // right amber bank peak
      scApi.update(0, snap, { speed: 1, paused: true, camera: view.camera3d });
    });
    report.shots.day_rear34 = await aimCameraAtSC(page, {
      fwd: -4.9,
      side: litSide * 3.15,
      height: 1.28,
      lookFwd: -0.1,
      lookY: 0.64,
      fov: 35,
    });
    await page.screenshot({ path: path.join(OUT, 'sc_day_rear34.png') });

    // Shot C: Leading the F1 Pack under Safety Car at Spa (amber lightbar flashing, steady cruise)
    await page.evaluate(() => {
      const view = window.__view;
      const snap = window.__snap;
      const scGrp = view.scene.getObjectByName('safety-car');
      const scApi = scGrp.userData.safetyCar;
      const scS = 1650;
      snap.sc = { type: 'sc', s: scS, d: 0.2, v: 54, out: true, ending: false, waiting: false, lapsLeft: 2 };
      scApi.state.init = false;
      for (let i = 0; i < snap.cars.length; i++) {
        const c = snap.cars[i];
        c.s = view.path.wrap(scS - 9.5 - i * 7.8);
        c.d = (i % 2 === 0 ? -1.35 : 1.35) * (i === 0 ? 0.5 : 1.0);
        c.v = 54;
      }
      // Cruise 30 frames (0.5s) at constant v=54 so brake hold decays cleanly to 0 for cruise shot
      for (let k = 0; k < 30; k++) {
        snap.t += 1 / 30;
        view.update(snap, 1 / 30);
      }
      snap.sc.s = scS;
      scApi.state.s = scS;
      for (let i = 0; i < snap.cars.length; i++) {
        snap.cars[i].s = view.path.wrap(scS - 9.5 - i * 7.8);
      }
      view.update(snap, 0);
      scApi.state.clock = 0.06 / 1.65;
      scApi.update(0, snap, { speed: 1, paused: true, camera: view.camera3d });
    });
    report.shots.spa_pack = await aimCameraAtSC(page, {
      fwd: 13.5,
      side: litSide * 5.2,
      height: 2.35,
      lookFwd: -7.5,
      lookY: 0.72,
      fov: 30,
    });
    await page.screenshot({ path: path.join(OUT, 'sc_spa_pack.png') });

    // Shot D: Green lightbar mode (sc.ending = true: letting lapped cars by / SC in this lap)
    await page.evaluate(() => {
      const view = window.__view;
      const snap = window.__snap;
      const scGrp = view.scene.getObjectByName('safety-car');
      const scApi = scGrp.userData.safetyCar;
      snap.sc.ending = true;
      scApi.state.clock = 0.06 / 1.65;
      scApi.update(0, snap, { speed: 1, paused: true, camera: view.camera3d });
    });
    report.shots.spa_green = await aimCameraAtSC(page, {
      fwd: 7.2,
      side: litSide * 3.8,
      height: 1.95,
      lookFwd: -1.5,
      lookY: 0.85,
      fov: 34,
    });
    await page.screenshot({ path: path.join(OUT, 'sc_spa_green.png') });

    // Shot E: Far TV Broadcast Shot cleanly OVER Kemmel Straight corridor (ZERO trees in view!) showing automatic LOD2 (1 draw call!)
    report.shots.far_lod = await page.evaluate(() => {
      const view = window.__view;
      const snap = window.__snap;
      const scGrp = view.scene.getObjectByName('safety-car');
      const scApi = scGrp.userData.safetyCar;
      snap.sc.ending = false;
      scApi.setLOD(-1);
      scApi.state.clock = 0.06 / 1.65;

      // Place high broadcast gantry camera directly over the track corridor 195m ahead along Kemmel straight!
      const camS = view.path.wrap(snap.sc.s + 195);
      const aCam = view.path.at(camS, {});
      const cam = view.camera3d;
      cam.fov = 46; // dist ~195m at fov=46 => eff ~197m > 165*1.12=184.8m => guaranteed automatic LOD2 (1 draw call!)
      cam.position.set(aCam.x + aCam.nx * 3.8, aCam.y + 11.5, aCam.z + aCam.nz * 3.8);
      cam.up.set(0, 1, 0);
      cam.lookAt(scGrp.position.x, scGrp.position.y + 1.0, scGrp.position.z);
      cam.updateProjectionMatrix();
      cam.updateMatrixWorld(true);

      scApi.update(0, snap, { speed: 1, paused: true, camera: cam });
      view.render();
      view.render();
      const dist = cam.position.distanceTo(scGrp.position);
      return {
        dist: Math.round(dist * 10) / 10,
        scStats: scApi.getStats(),
        programs: view.renderer.info.programs ? view.renderer.info.programs.length : -1,
      };
    });
    await page.screenshot({ path: path.join(OUT, 'sc_far_lod.png') });

    const errs = logs.filter(l => l.startsWith('[error]') || l.startsWith('[pageerror]') || l.startsWith('[http 4') || l.startsWith('[http 5'));
    if (errs.length) report.errors.push(...errs.map(e => `spa-day: ${e}`));
    await page.close();
  }

  // -------------------------------------------------------------------------
  // 3. Night Race at Marina Bay (floodlit night, HDR headlights + forward road beams + pack)
  // -------------------------------------------------------------------------
  {
    const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
    const logs = [];
    attachLoggers(page, logs);
    await page.goto(`http://127.0.0.1:${port}/dev/fm_graphics_engineer-view.html?c=marina-bay&q=high&hud=0&live=0&sc=1&s=260&gap=12&settle=300`, { waitUntil: 'domcontentloaded' });
    await waitReady(page);

    const nightMeta = await page.evaluate(() => {
      const view = window.__view;
      const snap = window.__snap;
      const scGrp = view.scene.getObjectByName('safety-car');
      const scApi = scGrp.userData.safetyCar;
      const progBefore = view.renderer.info.programs ? view.renderer.info.programs.length : -1;
      const scS = 320;
      snap.sc = { type: 'sc', s: scS, d: 0.0, v: 46, out: true, ending: false, waiting: false, lapsLeft: 2 };
      scApi.state.init = false;
      for (let i = 0; i < snap.cars.length; i++) {
        const c = snap.cars[i];
        c.s = view.path.wrap(scS - 10.5 - i * 8.0);
        c.d = (i % 2 === 0 ? -1.3 : 1.3) * (i === 0 ? 0.5 : 0.95);
        c.v = 46;
        c.inPit = false;
        c.out = false;
        c.hidden = false;
      }
      // Steady cruise 25 frames so brake hold decays to 0 for Marina Bay cruise shot
      for (let k = 0; k < 25; k++) {
        snap.t += 1 / 30;
        view.update(snap, 1 / 30);
      }
      snap.sc.s = scS;
      scApi.state.s = scS;
      for (let i = 0; i < snap.cars.length; i++) {
        snap.cars[i].s = view.path.wrap(scS - 10.5 - i * 8.0);
      }
      view.update(snap, 0);
      scApi.state.clock = 0.06 / 1.65;
      scApi.update(0, snap, { speed: 1, paused: true, camera: view.camera3d });
      view.render();
      const progAfter = view.renderer.info.programs ? view.renderer.info.programs.length : -1;
      return { progDelta: progAfter - progBefore };
    });

    report.shots.night_marinabay = await aimCameraAtSC(page, {
      fwd: 10.5,
      side: 4.0,
      height: 1.85,
      lookFwd: -3.5,
      lookY: 0.65,
      fov: 34,
    });
    report.shots.night_marinabay.progDelta = nightMeta.progDelta;
    await page.screenshot({ path: path.join(OUT, 'sc_night_marinabay.png') });
    console.log('[3/4] Marina Bay night shot:', JSON.stringify(report.shots.night_marinabay));

    const errs = logs.filter(l => l.startsWith('[error]') || l.startsWith('[pageerror]') || l.startsWith('[http 4') || l.startsWith('[http 5'));
    if (errs.length) report.errors.push(...errs.map(e => `night: ${e}`));
    await page.close();
  }

  // -------------------------------------------------------------------------
  // 4. Rain at Spa (wet clearcoat water beads + wet road reflections + pulsing rain light + spray plume!)
  // -------------------------------------------------------------------------
  {
    const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
    const logs = [];
    attachLoggers(page, logs);
    await page.goto(`http://127.0.0.1:${port}/dev/fm_graphics_engineer-view.html?c=spa&q=high&hud=0&live=0&sc=1&s=1500&gap=13&rain=0.88&wet=0.94&line=0.92&settle=300`, { waitUntil: 'domcontentloaded' });
    await waitReady(page);

    // Advance ~1.8s at live pace so volumetric spray puffs launch cleanly behind the safety car & F1 pack!
    await page.evaluate(() => {
      const view = window.__view;
      const snap = window.__snap;
      const scGrp = view.scene.getObjectByName('safety-car');
      const scApi = scGrp.userData.safetyCar;
      const scS = 1520;
      snap.sc = { type: 'sc', s: scS, d: 0.0, v: 50, out: true, ending: false, waiting: false, lapsLeft: 2 };
      scApi.state.init = false;
      for (let i = 0; i < snap.cars.length; i++) {
        const c = snap.cars[i];
        c.s = view.path.wrap(scS - 13.0 - i * 8.5);
        c.d = (i % 2 === 0 ? -1.4 : 1.4);
        c.v = 50;
        c.inPit = false;
        c.out = false;
        c.hidden = false;
      }
      // Step forward 90 frames (1.5s) moving forward at 50 m/s so spray & water streaks populate fully!
      for (let k = 0; k < 90; k++) {
        const dt = 1 / 60;
        snap.t += dt;
        snap.sc.s = view.path.wrap(snap.sc.s + 50 * dt);
        for (const c of snap.cars) c.s = view.path.wrap(c.s + 50 * dt);
        view.update(snap, dt);
        // Re-aim chase-rear camera at SC & step SC spray with live camera frustum!
        const h = scGrp.rotation.y;
        const fx = Math.sin(h), fz = Math.cos(h), lx = fz, lz = -fx;
        view.camera3d.position.set(scGrp.position.x - fx * 7.8 + lx * 3.6, scGrp.position.y + 1.75, scGrp.position.z - fz * 7.8 + lz * 3.6);
        view.camera3d.lookAt(scGrp.position.x + fx * 0.6, scGrp.position.y + 0.65, scGrp.position.z + fz * 0.6);
        view.camera3d.updateMatrixWorld(true);
        scApi.update(dt, snap, { speed: 1, paused: false, camera: view.camera3d });
      }
      // Hit pulsing FIA rain light ON peak + amber strobe ON peak
      scApi.state.clock = 0.06 / 1.65; // both amber L and 4 Hz rain light ON!
      scApi.update(0, snap, { speed: 1, paused: true, camera: view.camera3d });
    });

    report.shots.rain_spa = await aimCameraAtSC(page, {
      fwd: -7.8,
      side: 3.6,
      height: 1.75,
      lookFwd: 0.6,
      lookY: 0.65,
      fov: 36,
    });
    await page.screenshot({ path: path.join(OUT, 'sc_rain_spa.png') });
    console.log('[4/4] Spa rain shot:', JSON.stringify(report.shots.rain_spa));

    const errs = logs.filter(l => l.startsWith('[error]') || l.startsWith('[pageerror]') || l.startsWith('[http 4') || l.startsWith('[http 5'));
    if (errs.length) report.errors.push(...errs.map(e => `rain: ${e}`));
    await page.close();
  }

  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2));
  console.log('\nDONE! Report written to out/body_modeler/safetycar/report.json');
  console.log('Total errors:', report.errors.length);
  if (report.errors.length) {
    console.error('ERRORS:\n' + report.errors.join('\n'));
    process.exitCode = 1;
  }
} finally {
  await browser.close();
  server.close();
}
