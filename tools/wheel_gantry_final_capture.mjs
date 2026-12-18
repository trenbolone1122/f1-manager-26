#!/usr/bin/env node
// Final verification capture: Monaco tunnel portal + interior (P08/P09), Suzuka figure-8 crossover
// bridge (underpass + overpass), updated Shanghai pearl-titanium skybridge (dry + night + T-cam),
// Shanghai P13 & Red Bull Ring P04 banner gantries, plus Silverstone/Spa/Shanghai T-cam pass-unders.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'out/wheel_modeler/final_raw'));
fs.mkdirSync(OUT, { recursive: true });

let chromium;
try { ({ chromium } = await import('playwright-core')); }
catch {
  const g = execSync('npm root -g').toString().trim();
  ({ chromium } = createRequire(g + '/')('playwright-core'));
}

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.json': 'application/json', '.woff2': 'font/woff2', '.glb': 'model/gltf-binary',
  '.hdr': 'application/octet-stream', '.ktx2': 'image/ktx2', '.wasm': 'application/wasm', '.bin': 'application/octet-stream',
};

const server = http.createServer((req, res) => {
  const u = (req.url || '/').split('?')[0];
  const fp = path.join(ROOT, u === '/' ? 'index.html' : u);
  if (fp.startsWith(ROOT) && fs.existsSync(fp) && fs.statSync(fp).isFile()) {
    res.writeHead(200, { 'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream' });
    fs.createReadStream(fp).pipe(res);
  } else { res.writeHead(404); res.end('404'); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

const FLAGS = (process.env.CHROME_FLAGS || '--use-angle=gl-egl --ignore-gpu-blocklist --enable-gpu-rasterization')
  .split(' ')
  .concat(['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--hide-scrollbars']);
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: FLAGS });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });

const errors = [];
const results = {};
let kitCensus = {};
let activeLabel = '';
page.on('console', m => { if (m.type() === 'error') errors.push(`[${activeLabel}:console] ${m.text().slice(0, 300)}`); });
page.on('pageerror', e => errors.push(`[${activeLabel}:pageerror] ${e.message}`));

async function loadDrive(cid, extraQ = '') {
  activeLabel = `drive:${cid}`;
  await page.goto(`http://127.0.0.1:${port}/drive.html?go=1&mute=1&capture=1&circuit=${cid}&mode=trial&auto=1&quality=high${extraQ}`, { waitUntil: 'domcontentloaded' });
  for (let k = 0; k < 320; k++) {
    const st = await page.evaluate(() => ({ running: !!(window.__drive && window.__drive.running), err: window.__drive && window.__drive.error }));
    if (st.running) break;
    if (st.err) throw new Error(`drive start error: ${st.err}`);
    await page.waitForTimeout(250);
  }
  await page.evaluate(() => {
    for (const el of document.querySelectorAll('.hud, #hud, .drive-hud, .top-bar, .controls-hint')) el.style.opacity = '0';
  });
}

async function grabStats() {
  return page.evaluate(() => {
    try { const s = window.__drive.view.stats(); return { calls: s.calls, tris: s.triangles, programs: s.programs }; }
    catch (_) { const r = window.__drive?.view?.renderer?.info; return r ? { calls: r.render.calls, tris: r.render.triangles, programs: (r.programs || []).length } : {}; }
  });
}

async function snapDriveCam(name, sTarget, back, cam, isStart = false) {
  await page.evaluate(({ sTarget, back, cam, isStart }) => {
    const d = window.__drive, p = d.world.path;
    d.freeze = true;
    d.view.setFreeCam(null);
    d.world.body.place(p.wrap(sTarget - back), 0, 52);
    if (isStart && d.world.track && d.world.track.setStartLights) d.world.track.setStartLights(5);
    d.view.event({ type: 'reset' });
    d.view.setCamera(cam);
  }, { sTarget, back, cam, isStart });
  await page.waitForTimeout(320);
  await page.screenshot({ path: path.join(OUT, `${name}.png`), type: 'png' });
  const st = await grabStats();
  results[name] = st;
  console.log(`CAPTURED ${name}: calls=${st.calls} tris=${st.tris} progs=${st.programs}`);
}

async function snapFreeCam(name, sTarget, v, isStart = false) {
  await page.evaluate(({ sTarget, v, isStart }) => {
    const d = window.__drive, p = d.world.path;
    const a = {}, b = {};
    p.at(p.wrap(sTarget - v.camBack), a);
    p.at(p.wrap(sTarget - v.lookBack), b);
    d.world.body.place(p.wrap(sTarget - 90), 0, 0);
    if (isStart && d.world.track && d.world.track.setStartLights) d.world.track.setStartLights(5);
    d.freeze = true;
    d.view.setFreeCam({
      pos: [a.x + v.camD * a.nx, a.y + v.camY, a.z + v.camD * a.nz],
      look: [b.x + v.lookD * b.nx, b.y + v.lookY, b.z + v.lookD * b.nz],
      fov: v.fov || 48, frame: 'world',
    });
  }, { sTarget, v, isStart });
  await page.waitForTimeout(320);
  await page.screenshot({ path: path.join(OUT, `${name}.png`), type: 'png' });
  const st = await grabStats();
  results[name] = st;
  console.log(`CAPTURED ${name}: calls=${st.calls} tris=${st.tris} progs=${st.programs}`);
}

try {
  // 1. MONACO: tunnel entry portal close-up, chase, interior P08/P09 (chase + tcam) + live kit LOD census
  await loadDrive('monaco');
  kitCensus = await page.evaluate(async () => {
    const { getProceduralKit } = await import('/js/drive/world/kit/index.js');
    const kit = getProceduralKit();
    const out = {};
    for (const name of ['start_gantry_tower', 'start_gantry_span', 'start_light_rig', 'banner_gantry_tower', 'banner_gantry_span']) {
      const e = kit.pieces[name];
      if (!e) continue;
      out[name] = { lodTris: e.lodTris, bounds: e.bounds ? { min: e.bounds.min.map(v => +v.toFixed(2)), max: e.bounds.max.map(v => +v.toFixed(2)) } : null };
    }
    return out;
  });
  await snapFreeCam('01_monaco_portal_close', 1466.4, { camBack: 24, camD: 0.8, camY: 3.4, lookBack: 0, lookD: 0, lookY: 4.0, fov: 46 });
  await snapDriveCam('02_monaco_portal_chase', 1466.4, 24, 'chase');
  await snapDriveCam('03_monaco_tunnel_int1', 1560, 0, 'chase');
  await snapDriveCam('04_monaco_tunnel_int2_tcam', 1665, 0, 'tcam');

  // 2. MONACO WATCHED TV AT TUNNEL PORTAL
  activeLabel = 'watch:monaco';
  await page.goto(`http://127.0.0.1:${port}/dev/fm_race_engineer-session.html?type=race&circuit=monaco&laps=5&weather=dry&q=high&autostart=1`, { waitUntil: 'domcontentloaded' });
  for (let k = 0; k < 360; k++) {
    const ok = await page.evaluate(() => !!(window.__fm && window.__fm.ready && window.__fm.view && !window.__fm.view.flat));
    if (ok) break;
    await page.waitForTimeout(250);
  }
  await page.evaluate(() => {
    const fm = window.__fm, view = fm.view;
    fm.manual = true;
    fm.api.pause();
    if (view.setSafeArea) view.setSafeArea(null);
    const snap = fm.snapshot();
    snap.t = (snap.t || 0) + 2.0;
    snap.phase = 'racing'; snap.paused = false; snap.waiting = false;
    const L = view.path.length;
    for (let i = 0; i < snap.cars.length; i++) {
      snap.cars[i].s = ((1460 - i * 8) % L + L) % L;
      snap.cars[i].d = (i % 2 ? -1.4 : 1.4);
      snap.cars[i].v = 60; snap.cars[i].lap = 1; snap.cars[i].inPit = false; snap.cars[i].out = false;
    }
    view.setCamera('heli'); view.update(snap, 0.016);
    snap.t += 2.0;
    view.setCamera('tv'); view.update(snap, 0.016);
    if (view.renderer && view.scene && view.camera) view.renderer.render(view.scene, view.camera);
  });
  await page.waitForTimeout(320);
  await page.screenshot({ path: path.join(OUT, '05_monaco_portal_watch_tv.png'), type: 'png' });
  results['05_monaco_portal_watch_tv'] = await page.evaluate(() => {
    const r = window.__fm?.view?.renderer?.info;
    return r ? { calls: r.render.calls, tris: r.render.triangles, programs: (r.programs || []).length } : {};
  });
  console.log('CAPTURED 05_monaco_portal_watch_tv:', JSON.stringify(results['05_monaco_portal_watch_tv']));

  // 3. SUZUKA: figure-8 crossover bridge underpass chase, underpass girder close-up, overpass side 3/4
  await loadDrive('suzuka');
  await snapDriveCam('06_suzuka_under_chase', 2528, 34, 'chase');
  await snapFreeCam('07_suzuka_under_close', 2528, { camBack: 24, camD: -2.0, camY: 2.2, lookBack: -2, lookD: 0, lookY: 5.5, fov: 48 });
  await snapFreeCam('08_suzuka_over_34', 4911, { camBack: 24, camD: 15.0, camY: 2.6, lookBack: 0, lookD: 0, lookY: -0.2, fov: 46 });

  // 4. SHANGHAI DRY: updated pearl-titanium skybridge front 3/4 + T-cam, P13 banner gantry chase, start gantry T-cam
  await loadDrive('shanghai');
  await snapFreeCam('09_shanghai_sky_front', 5340, { camBack: 42, camD: 6.5, camY: 6.5, lookBack: 0, lookD: 0, lookY: 14.5, fov: 50 });
  await snapDriveCam('10_shanghai_sky_tcam', 5340, 38, 'tcam');
  await snapDriveCam('11_shanghai_p13_chase', 4131, 43, 'chase');
  await snapDriveCam('12_shanghai_start_tcam', 11, 30, 'tcam', true);

  // 5. SHANGHAI NIGHT: updated skybridge glowing at night
  await loadDrive('shanghai', '&sky=night');
  await snapDriveCam('13_shanghai_sky_night', 5340, 38, 'chase');

  // 6. RED BULL RING P04: banner gantry chase (look_engineer item 2)
  await loadDrive('red-bull-ring');
  await snapDriveCam('14_rbr_p04_chase', 855, 44, 'chase');

  // 7. SILVERSTONE & SPA: T-cam passing-under banner gantries
  await loadDrive('silverstone');
  await snapDriveCam('15_silverstone_banner_tcam', 1544, 34, 'tcam');

  await loadDrive('spa');
  await snapDriveCam('16_spa_kemmel_tcam', 838, 34, 'tcam');

  fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify({ kitCensus, results, errors }, null, 2));
  console.log('KIT_CENSUS:', JSON.stringify(kitCensus));
  console.log(`FINAL VERIFY DONE: ${Object.keys(results).length} shots, ${errors.length} errors`);
  if (errors.length) console.error('ERRORS:', errors);
} finally {
  await browser.close();
  server.close();
}
