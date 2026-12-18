// Overhead track structures capture tool (Step 1 census & Step 2 before/after verification).
// Captures real 1920x1080 high-tier frames at every gantry, sponsor arch, skybridge, and tunnel portal
// across Shanghai, Spa, Monaco, and Silverstone in BOTH driven race (chase + T-cam + close-ups)
// and watched race (TV + heli).
//
// Usage:
//   node tools/wheel_gantry_capture.mjs --phase step1 --out out/wheel_modeler/track/raw_step1
//   node tools/wheel_gantry_capture.mjs --phase after --circuits shanghai,spa --sky wet --out out/wheel_modeler/track/raw_after
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const arg = (k, d) => {
  const i = process.argv.indexOf('--' + k);
  return i > 0 && i + 1 < process.argv.length ? process.argv[i + 1] : d;
};

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const PHASE = arg('phase', 'step1');
const OUT = path.resolve(ROOT, arg('out', `out/wheel_modeler/track/raw_${PHASE}`));
const CIRCUITS_REQ = arg('circuits', 'shanghai,spa,monaco,silverstone').split(',').map(s => s.trim()).filter(Boolean);
const SKY = arg('sky', ''); // '', 'wet', 'rain', 'night'
const QUALITY = arg('quality', 'high');
const MODES = arg('modes', 'drive,watch').split(',').map(s => s.trim()).filter(Boolean);
const [W, H] = arg('size', '1920x1080').split('x').map(Number);

fs.mkdirSync(OUT, { recursive: true });

// Exact structure placements per circuit (verified against TrackPath + planScenery + place modules).
const PLACEMENTS = {
  shanghai: [
    { id: 'start_gantry', kind: 'start_gantry', s: 11, span: 22.9, chaseBack: 26, tcamBack: 15, tvBack: 8, heliBack: 6, close: true },
    { id: 'wing_bridge_main1', kind: 'wing_bridge', s: 5340, span: 44.0, chaseBack: 44, tcamBack: 30, tvBack: 14, heliBack: 10, close: true },
    { id: 'wing_bridge_main2', kind: 'wing_bridge', s: 5415, span: 44.0, chaseBack: 44, tcamBack: 30, tvBack: 14, heliBack: 10, close: false },
    { id: 'wing_bridge_back', kind: 'wing_bridge', s: 3640, span: 46.0, chaseBack: 44, tcamBack: 30, tvBack: 14, heliBack: 10, close: false },
    { id: 'banner_1', kind: 'banner_gantry', s: 2886, span: 27.6, chaseBack: 28, tcamBack: 17, tvBack: 10, heliBack: 8, close: true },
    { id: 'banner_2', kind: 'banner_gantry', s: 4131, span: 30.8, chaseBack: 28, tcamBack: 17, tvBack: 10, heliBack: 8, close: false },
  ],
  spa: [
    { id: 'start_gantry', kind: 'start_gantry', s: 11, span: 22.9, chaseBack: 26, tcamBack: 15, tvBack: 8, heliBack: 6, close: false },
    { id: 'banner_kemmel', kind: 'banner_gantry', s: 838, span: 25.8, chaseBack: 28, tcamBack: 17, tvBack: 10, heliBack: 8, close: true },
    { id: 'banner_2', kind: 'banner_gantry', s: 1947, span: 25.8, chaseBack: 28, tcamBack: 17, tvBack: 10, heliBack: 8, close: false },
    { id: 'banner_3', kind: 'banner_gantry', s: 4266, span: 25.8, chaseBack: 28, tcamBack: 17, tvBack: 10, heliBack: 8, close: false },
  ],
  monaco: [
    { id: 'start_gantry', kind: 'start_gantry', s: 11, span: 12.9, chaseBack: 22, tcamBack: 13, tvBack: 8, heliBack: 6, close: true },
    { id: 'tunnel_portal', kind: 'tunnel_portal', s: 1420, span: 12.0, chaseBack: 30, tcamBack: 18, tvBack: 12, heliBack: 10, close: true },
  ],
  silverstone: [
    { id: 'start_gantry', kind: 'start_gantry', s: 11, span: 22.5, chaseBack: 26, tcamBack: 15, tvBack: 8, heliBack: 6, close: false },
    { id: 'banner_wellington', kind: 'banner_gantry', s: 1544, span: 31.8, chaseBack: 28, tcamBack: 17, tvBack: 10, heliBack: 8, close: true },
    { id: 'banner_hangar', kind: 'banner_gantry', s: 3340, span: 29.5, chaseBack: 28, tcamBack: 17, tvBack: 10, heliBack: 8, close: false },
    { id: 'banner_3', kind: 'banner_gantry', s: 4526, span: 28.9, chaseBack: 28, tcamBack: 17, tvBack: 10, heliBack: 8, close: false },
  ],
};

// Procedural kit triangle counts per LOD will be gathered directly inside the browser (where importmap resolves 'three').
const kitCensus = {};

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.webp': 'image/webp', '.json': 'application/json',
  '.woff2': 'font/woff2', '.glb': 'model/gltf-binary', '.hdr': 'application/octet-stream',
  '.ktx2': 'image/ktx2', '.wasm': 'application/wasm', '.bin': 'application/octet-stream',
};

const server = http.createServer((req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/favicon.ico') { res.writeHead(204); return res.end(); }
  const f = path.join(ROOT, p === '/' ? 'drive.html' : p);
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
catch {
  const g = execSync('npm root -g').toString().trim();
  ({ chromium } = createRequire(g + '/')('playwright-core'));
}

const FLAGS = (process.env.CHROME_FLAGS || '--use-angle=gl-egl --ignore-gpu-blocklist --enable-gpu-rasterization')
  .split(' ')
  .concat(['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--hide-scrollbars']);
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: FLAGS });
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });

const errors = [];
let activeLabel = '';
page.on('console', m => { if (m.type() === 'error') errors.push(`[${activeLabel}:console] ${m.text().slice(0, 400)}`); });
page.on('pageerror', e => errors.push(`[${activeLabel}:pageerror] ${String(e && e.stack || e).slice(0, 500)}`));
page.on('response', r => { if (r.status() >= 400) errors.push(`[${activeLabel}:http ${r.status()}] ${r.url().slice(0, 200)}`); });

const shots = [];
const circuitInfo = {};

async function captureDriveCircuit(cid) {
  const list = PLACEMENTS[cid] || [];
  if (!list.length) return;
  activeLabel = `drive:${cid}${SKY ? ':' + SKY : ''}`;
  let extraQ = '';
  if (SKY === 'wet') extraQ = '&rain=0.55&wet=0.8';
  else if (SKY === 'night') extraQ = '&sky=night';
  else if (SKY) extraQ = `&sky=${SKY}`;
  const url = `http://127.0.0.1:${port}/drive.html?go=1&mute=1&capture=1&circuit=${cid}&mode=trial&auto=1&quality=${QUALITY}${extraQ}`;
  const t0 = Date.now();
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  let started = false;
  for (let k = 0; k < 320; k++) {
    const st = await page.evaluate(() => ({
      running: !!(window.__drive && window.__drive.running),
      error: window.__drive && window.__drive.error,
    }));
    if (st.running) { started = true; break; }
    if (st.error) { errors.push(`[${activeLabel}:start] ${st.error}`); break; }
    await page.waitForTimeout(250);
  }
  if (!started) {
    errors.push(`[${activeLabel}] failed to start within timeout`);
    return;
  }

  // Record circuit overhead metadata & initial shader/call counts.
  const meta = await page.evaluate(() => {
    const d = window.__drive;
    let st = null;
    try { st = d.view && d.view.stats ? d.view.stats() : null; } catch (_) {}
    const rInfo = d.view && d.view.renderer && d.view.renderer.info;
    const scn = d.world && d.world.track && d.world.track.scenery;
    const layout = scn && scn.layout;
    // Hide HUD chrome for clean frames while keeping canvas full 1920x1080
    for (const el of document.querySelectorAll('.hud, #hud, .drive-hud, .top-bar, .controls-hint')) {
      el.style.opacity = '0';
    }
    return {
      loadMs: 0,
      stats: st
        ? { calls: st.calls, tris: st.triangles, programs: st.programs, tier: st.tier }
        : (rInfo ? { calls: rInfo.render.calls, tris: rInfo.render.triangles, programs: (rInfo.programs || []).length } : null),
      startGantry: layout && layout.startGantry ? { s: layout.startGantry.s, dl: +layout.startGantry.dl.toFixed(2), dr: +layout.startGantry.dr.toFixed(2) } : null,
      banners: (layout && layout.banners || []).map(b => ({ s: Math.round(b.s), dl: +b.dl.toFixed(2), dr: +b.dr.toFixed(2) })),
    };
  });
  meta.loadMs = Date.now() - t0;
  circuitInfo[activeLabel] = meta;

  if (!Object.keys(kitCensus).length) {
    const kc = await page.evaluate(async () => {
      const { getProceduralKit } = await import('/js/drive/world/kit/index.js');
      const kit = getProceduralKit();
      const out = {};
      for (const name of ['start_gantry_tower', 'start_gantry_span', 'start_light_rig', 'banner_gantry_tower', 'banner_gantry_span']) {
        const e = kit.pieces[name];
        if (!e) continue;
        out[name] = {
          lodTris: e.lodTris,
          bounds: e.bounds ? { min: e.bounds.min.map(v => +v.toFixed(2)), max: e.bounds.max.map(v => +v.toFixed(2)) } : null,
        };
      }
      return out;
    });
    Object.assign(kitCensus, kc);
  }

  for (const pl of list) {
    // 1. Driven Chase camera approaching / passing under
    for (const [cam, back] of [['chase', pl.chaseBack], ['tcam', pl.tcamBack]]) {
      await page.evaluate(({ sTarget, back, cam, isStart }) => {
        const d = window.__drive;
        const p = d.world.path;
        const sCar = p.wrap(sTarget - back);
        d.freeze = true;
        d.view.setFreeCam(null);
        d.world.body.place(sCar, 0, 56);
        // Light up 5 red start lamps when shooting start gantry so visibility inside hoods is crystal clear
        if (isStart && d.world.track && d.world.track.setStartLights) d.world.track.setStartLights(5);
        d.view.event({ type: 'reset' });
        d.view.setCamera(cam);
      }, { sTarget: pl.s, back, cam, isStart: pl.kind === 'start_gantry' });
      await page.waitForTimeout(320);
      const fname = `drive_${cid}_${pl.id}_${cam}${SKY ? '_' + SKY : ''}.png`;
      await page.screenshot({ path: path.join(OUT, fname), type: 'png' });
      const st = await page.evaluate(() => {
        try { const s = window.__drive.view.stats(); return { calls: s.calls, tris: s.triangles, programs: s.programs }; }
        catch (_) { const r = window.__drive.view.renderer && window.__drive.view.renderer.info; return r ? { calls: r.render.calls, tris: r.render.triangles, programs: (r.programs || []).length } : {}; }
      });
      shots.push({ file: fname, mode: 'drive', circuit: cid, placement: pl.id, kind: pl.kind, s: pl.s, span: pl.span, cam, sky: SKY || 'dry', stats: st });
    }

    // 2. Close-up architectural inspection shot (front 3/4 + rear 3/4 on banner)
    if (pl.close) {
      const views = pl.kind === 'banner_gantry'
        ? [
            { tag: 'close_front', camBack: 17, camD: 4.5, camY: 5.0, lookBack: 0, lookD: 0, lookY: 7.4, fov: 48 },
            { tag: 'close_rear', camBack: -17, camD: -5.5, camY: 5.5, lookBack: 0, lookD: 0, lookY: 7.3, fov: 48 },
          ]
        : pl.kind === 'wing_bridge'
          ? [
              { tag: 'close_front', camBack: 42, camD: 6.5, camY: 6.5, lookBack: 0, lookD: 0, lookY: 14.5, fov: 50 },
              { tag: 'close_under', camBack: 22, camD: -5.0, camY: 2.6, lookBack: -4, lookD: 0, lookY: 13.0, fov: 56 },
            ]
          : pl.kind === 'tunnel_portal'
            ? [
                { tag: 'close_front', camBack: 20, camD: 2.2, camY: 3.4, lookBack: 0, lookD: 0, lookY: 4.8, fov: 50 },
              ]
            : [
                { tag: 'close_front', camBack: 15, camD: 3.5, camY: 4.2, lookBack: 0, lookD: 0, lookY: 6.1, fov: 48 },
                { tag: 'close_tower', camBack: 14, camD: -8.5, camY: 3.2, lookBack: 0, lookD: -7.5, lookY: 3.6, fov: 46 },
              ];
      for (const v of views) {
        await page.evaluate(({ sTarget, v, isStart }) => {
          const d = window.__drive;
          const p = d.world.path;
          const a = {}, b = {};
          p.at(p.wrap(sTarget - v.camBack), a);
          p.at(p.wrap(sTarget - v.lookBack), b);
          // Move car slightly out of the close-up frame or ahead
          d.world.body.place(p.wrap(sTarget - 6), 0, 0);
          if (isStart && d.world.track && d.world.track.setStartLights) d.world.track.setStartLights(5);
          d.freeze = true;
          const pos = [a.x + v.camD * a.nx, a.y + v.camY, a.z + v.camD * a.nz];
          const look = [b.x + v.lookD * b.nx, b.y + v.lookY, b.z + v.lookD * b.nz];
          d.view.setFreeCam({ pos, look, fov: v.fov, frame: 'world' });
        }, { sTarget: pl.s, v, isStart: pl.kind === 'start_gantry' });
        await page.waitForTimeout(320);
        const fname = `close_${cid}_${pl.id}_${v.tag}${SKY ? '_' + SKY : ''}.png`;
        await page.screenshot({ path: path.join(OUT, fname), type: 'png' });
        const st = await page.evaluate(() => {
          try { const s = window.__drive.view.stats(); return { calls: s.calls, tris: s.triangles, programs: s.programs }; }
          catch (_) { const r = window.__drive.view.renderer && window.__drive.view.renderer.info; return r ? { calls: r.render.calls, tris: r.render.triangles, programs: (r.programs || []).length } : {}; }
        });
        shots.push({ file: fname, mode: 'close', circuit: cid, placement: pl.id, kind: pl.kind, s: pl.s, span: pl.span, cam: v.tag, sky: SKY || 'dry', stats: st });
      }
    }
  }
}

async function captureWatchCircuit(cid) {
  const list = PLACEMENTS[cid] || [];
  if (!list.length) return;
  activeLabel = `watch:${cid}${SKY ? ':' + SKY : ''}`;
  const wx = SKY === 'wet' ? 'wet' : 'dry';
  const url = `http://127.0.0.1:${port}/dev/fm_race_engineer-session.html?type=race&circuit=${cid}&laps=5&weather=${wx}&q=${QUALITY}&autostart=1`;
  const t0 = Date.now();
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  let ready = false;
  for (let k = 0; k < 360; k++) {
    const st = await page.evaluate(() => ({
      ready: !!(window.__fm && window.__fm.ready && window.__fm.view && !window.__fm.view.flat),
      err: window.__sessionError || null,
    }));
    if (st.ready) { ready = true; break; }
    if (st.err) { errors.push(`[${activeLabel}:start] ${st.err}`); break; }
    await page.waitForTimeout(250);
  }
  if (!ready) {
    errors.push(`[${activeLabel}] failed to become ready`);
    return;
  }

  await page.evaluate(() => {
    const fm = window.__fm;
    fm.manual = true;
    fm.api.pause();
    if (fm.view && fm.view.setSafeArea) fm.view.setSafeArea(null);
    // Hide session HUD overlays so full 1920x1080 broadcast frame is unobstructed
    for (const el of document.querySelectorAll('body > *')) {
      if (!el.querySelector('canvas') && el.tagName !== 'CANVAS') el.style.display = 'none';
    }
    const stageCanvas = document.querySelector('canvas');
    if (stageCanvas && stageCanvas.parentElement) {
      for (const ch of stageCanvas.parentElement.children) {
        if (ch !== stageCanvas && !ch.contains(stageCanvas)) ch.style.display = 'none';
      }
    }
  });

  circuitInfo[activeLabel] = { loadMs: Date.now() - t0 };

  for (const pl of list) {
    for (const [cam, back] of [['tv', pl.tvBack], ['heli', pl.heliBack]]) {
      await page.evaluate(({ sTarget, back, cam, isStart }) => {
        const fm = window.__fm;
        const v = fm.view;
        const L = v.path.length;
        const wrap = x => ((x % L) + L) % L;
        const snap = fm.snapshot();
        window.__wheelT = (window.__wheelT || (snap.t || 0)) + 2.0;
        snap.t = window.__wheelT;
        snap.phase = 'racing';
        snap.paused = false;
        snap.waiting = false;
        snap.lights = isStart ? 5 : null;
        const targetS = wrap(sTarget - back);
        const cars = snap.cars || [];
        for (let i = 0; i < cars.length; i++) {
          const cs = wrap(targetS - i * 11);
          cars[i].s = cs;
          cars[i].d = (i % 2 === 0 ? -1.4 : 1.4);
          cars[i].v = 64;
          cars[i].lap = 1;
          cars[i].inPit = false;
          cars[i].out = false;
          cars[i].hidden = false;
          if (fm.race && fm.race.R && fm.race.R.cars && fm.race.R.cars[i]) {
            fm.race.R.cars[i].s = cs;
            fm.race.R.cars[i].d = cars[i].d;
            fm.race.R.cars[i].v = 64;
          }
        }
        if (isStart && v.track && v.track.setStartLights) v.track.setStartLights(5);
        if (cars[0]) v.setFocus(cars[0].driverId);
        // Step once with fresh snap.t so view snaps all cars to targetS, then force a fresh camera cut!
        v.update(snap, 0.016);
        v.setCamera(cam === 'tv' ? 'heli' : 'tv');
        v.setCamera(cam);
        v.update(snap, 0.016);
        v.update(snap, 0.016);
        v.render();
      }, { sTarget: pl.s, back, cam, isStart: pl.kind === 'start_gantry' });
      await page.waitForTimeout(260);
      const fname = `watch_${cid}_${pl.id}_${cam}${SKY ? '_' + SKY : ''}.png`;
      await page.screenshot({ path: path.join(OUT, fname), type: 'png' });
      const st = await page.evaluate(() => {
        const v = window.__fm.view;
        const r = v && v.renderer && v.renderer.info;
        return { calls: r ? r.render.calls : null, tris: r ? r.render.triangles : null, shot: v && v.shot ? v.shot.type : '' };
      });
      shots.push({ file: fname, mode: 'watch', circuit: cid, placement: pl.id, kind: pl.kind, s: pl.s, span: pl.span, cam, sky: SKY || 'dry', stats: st });
    }
  }
}

try {
  for (const cid of CIRCUITS_REQ) {
    if (MODES.includes('drive')) await captureDriveCircuit(cid);
    if (MODES.includes('watch')) await captureWatchCircuit(cid);
  }
} finally {
  await browser.close();
  server.close();
}

const summary = {
  phase: PHASE,
  quality: QUALITY,
  sky: SKY || 'dry',
  size: `${W}x${H}`,
  kitCensus,
  circuits: circuitInfo,
  shotCount: shots.length,
  shots,
  errors,
};
fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(summary, null, 2));
console.log(JSON.stringify({ phase: PHASE, shots: shots.length, errors: errors.length, firstErrors: errors.slice(0, 5) }));
if (errors.length) process.exitCode = 1;
