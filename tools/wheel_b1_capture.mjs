#!/usr/bin/env node
// Batch 1 verification capture: distant gantry silhouettes (150-350 m chase & telephoto TV across
// LOD0/LOD1/LOD2 on Shanghai, Red Bull Ring, Silverstone, Monza, COTA, Barcelona, Las Vegas)
// plus Suzuka crossover from real watched-race TV cameras (Degner TV5, 130R TV10, far TV7) and chase.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'out/wheel_modeler/b1_raw'));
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
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });

const errors = [];
const results = {};
let kitCensus = {};
let activeLabel = '';
page.on('console', m => { if (m.type() === 'error') errors.push(`[${activeLabel}:console] ${m.text().slice(0, 300)}`); });
page.on('pageerror', e => errors.push(`[${activeLabel}:pageerror] ${e.message}`));

async function loadDrive(cid, quality = 'high', extraQ = '') {
  activeLabel = `drive:${cid}:${quality}`;
  await page.goto(`http://127.0.0.1:${port}/drive.html?go=1&mute=1&capture=1&circuit=${cid}&mode=trial&auto=1&quality=${quality}${extraQ}`, { waitUntil: 'domcontentloaded' });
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

async function snapDriveCam(name, sTarget, back, cam = 'chase') {
  await page.evaluate(({ sTarget, back, cam }) => {
    const d = window.__drive, p = d.world.path;
    d.freeze = true;
    d.view.setFreeCam(null);
    d.world.body.place(p.wrap(sTarget - back), 0, 52);
    d.view.event({ type: 'reset' });
    d.view.setCamera(cam);
  }, { sTarget, back, cam });
  await page.waitForTimeout(280);
  await page.screenshot({ path: path.join(OUT, `${name}.png`), type: 'png' });
  const st = await grabStats();
  results[name] = st;
  console.log(`CAPTURED ${name}: calls=${st.calls} tris=${st.tris} progs=${st.programs}`);
}

async function snapFreeCamTrack(name, sTarget, v) {
  await page.evaluate(({ sTarget, v }) => {
    const d = window.__drive, p = d.world.path;
    const a = {}, b = {};
    p.at(p.wrap(sTarget - v.camBack), a);
    p.at(p.wrap(sTarget - v.lookBack), b);
    d.world.body.place(p.wrap(sTarget - (v.carBack ?? 60)), 0, 0);
    d.freeze = true;
    d.view.setFreeCam({
      pos: [a.x + v.camD * a.nx, a.y + v.camY, a.z + v.camD * a.nz],
      look: [b.x + v.lookD * b.nx, b.y + v.lookY, b.z + v.lookD * b.nz],
      fov: v.fov || 24, frame: 'world',
    });
  }, { sTarget, v });
  await page.waitForTimeout(280);
  await page.screenshot({ path: path.join(OUT, `${name}.png`), type: 'png' });
  const st = await grabStats();
  results[name] = st;
  console.log(`CAPTURED ${name}: calls=${st.calls} tris=${st.tris} progs=${st.programs}`);
}

async function snapFreeCamWorld(name, carS, pos, look, fov = 30) {
  await page.evaluate(({ carS, pos, look, fov }) => {
    const d = window.__drive, p = d.world.path;
    d.world.body.place(p.wrap(carS), 0, 0);
    d.freeze = true;
    d.view.setFreeCam({ pos, look, fov, frame: 'world' });
  }, { carS, pos, look, fov });
  await page.waitForTimeout(280);
  await page.screenshot({ path: path.join(OUT, `${name}.png`), type: 'png' });
  const st = await grabStats();
  results[name] = st;
  console.log(`CAPTURED ${name}: calls=${st.calls} tris=${st.tris} progs=${st.programs}`);
}

try {
  // 1. SHANGHAI: P13 banner gantry at 170 m chase, 280 m telephoto TV (high) + LOD2 (low) + kit census
  await loadDrive('shanghai', 'high');
  kitCensus = await page.evaluate(async () => {
    const { getProceduralKit } = await import('/js/drive/world/kit/index.js');
    const kit = getProceduralKit();
    const out = {};
    for (const name of ['start_gantry_tower', 'start_gantry_span', 'start_light_rig', 'banner_gantry_tower', 'banner_gantry_span']) {
      const e = kit.pieces[name];
      if (e) out[name] = e.lodTris;
    }
    return out;
  });
  console.log('KIT_CENSUS:', JSON.stringify(kitCensus));
  await snapDriveCam('shanghai_p13_chase_170m', 4131, 170, 'chase');
  await snapFreeCamTrack('shanghai_p13_tv_280m', 4131, { camBack: 280, camD: 14, camY: 7.5, lookBack: 0, lookD: 0, lookY: 6.2, fov: 18 });

  await loadDrive('shanghai', 'low');
  await snapDriveCam('shanghai_p13_lod2_low', 4131, 170, 'chase');

  // 2. RED BULL RING: P04 banner gantry (s = 880) at 170 m chase + 300 m telephoto TV
  await loadDrive('red-bull-ring', 'high');
  await snapDriveCam('rbr_p04_chase_170m', 880, 170, 'chase');
  await snapFreeCamTrack('rbr_p04_tv_300m', 880, { camBack: 300, camD: -16, camY: 9.0, lookBack: 0, lookD: 0, lookY: 6.4, fov: 18 });

  // 3. SILVERSTONE: P13 (s = 4526) 200 m chase, TV2/P05 (s = 1544) 280 m TV, plus P10 (s = 3340) LOD1 (med)
  await loadDrive('silverstone', 'high');
  await snapDriveCam('silverstone_p13_chase_200m', 4526, 200, 'chase');
  await snapFreeCamTrack('silverstone_tv2_280m', 1544, { camBack: 280, camD: 15, camY: 7.0, lookBack: 0, lookD: 0, lookY: 6.2, fov: 18 });

  await loadDrive('silverstone', 'med');
  await snapDriveCam('silverstone_p10_lod1_med', 3340, 170, 'chase');

  // 4. MONZA, COTA, BARCELONA, LAS VEGAS (night): distant 200-260 m approaches
  await loadDrive('monza', 'high');
  await snapDriveCam('monza_p06_chase_210m', 1860, 210, 'chase');

  await loadDrive('cota', 'high');
  await snapDriveCam('cota_p10_chase_200m', 3125, 200, 'chase');

  await loadDrive('barcelona', 'high');
  await snapFreeCamTrack('barcelona_tv_260m', 3121, { camBack: 260, camD: 14, camY: 7.5, lookBack: 0, lookD: 0, lookY: 6.2, fov: 20 });

  await loadDrive('las-vegas', 'high');
  await snapDriveCam('lasvegas_p12_night_210m', 4291, 210, 'chase');

  // 5. SUZUKA CROSSOVER: real watched-race TV cameras (Degner TV5, 130R TV10, elevated TV 165m) + underpass chase
  await loadDrive('suzuka', 'high');
  await snapFreeCamWorld('suzuka_tv5_degner', 2528, [-202.9, 30.2, 39.8], [-190.3, 30.8, -32.7], 36);
  await snapFreeCamWorld('suzuka_tv10_130r', 4907, [-87.4, 39.7, -10.0], [-190.3, 33.4, -32.7], 28);
  await snapFreeCamWorld('suzuka_tv7_far', 4907, [-268.0, 44.0, 108.0], [-190.3, 31.8, -32.7], 22);
  await snapDriveCam('suzuka_underpass_chase', 2528, 52, 'chase');

  fs.writeFileSync(path.join(OUT, 'stats.json'), JSON.stringify({ kitCensus, results, errors }, null, 2));
  console.log('ERRORS:', errors.length);
  if (errors.length) console.log(errors.join('\n'));
} finally {
  await browser.close();
  server.close();
}
