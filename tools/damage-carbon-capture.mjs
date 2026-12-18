// GPU verification harness for visible bodywork damage, satin bare carbon across day/dusk/night/rain,
// driven-session rain braking droplets, and drive.html / index.html zero-error startup.
//
// Usage:
//   node tools/damage-carbon-capture.mjs --out out/look_engineer/damage
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const ROOT = path.resolve(arg('root', path.resolve(path.dirname(new URL(import.meta.url).pathname), '..')));
const OUT = path.resolve(arg('out', 'out/look_engineer/damage'));
fs.mkdirSync(OUT, { recursive: true });

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.json': 'application/json', '.woff2': 'font/woff2', '.glb': 'model/gltf-binary',
  '.hdr': 'application/octet-stream', '.ktx2': 'image/ktx2', '.wasm': 'application/wasm',
  '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.bin': 'application/octet-stream',
};

const server = http.createServer((req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0]);
  const f = path.join(ROOT, p === '/' ? 'index.html' : p);
  if (!f.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  fs.readFile(f, (e, data) => {
    if (e) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(data);
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const PORT = server.address().port;

let chromium;
try { ({ chromium } = await import('playwright-core')); }
catch { const g = execSync('npm root -g').toString().trim(); ({ chromium } = createRequire(g + '/')('playwright-core')); }

const FLAGS = (process.env.CHROME_FLAGS || '--use-angle=gl-egl --ignore-gpu-blocklist --enable-gpu-rasterization')
  .split(' ').concat(['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--hide-scrollbars']);
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: FLAGS });

function attachLoggers(page, bucket) {
  page.on('console', (m) => { if (m.type() === 'error') bucket.push(`[error] ${m.text()}`.slice(0, 320)); });
  page.on('pageerror', (e) => bucket.push('[pageerror] ' + String(e && e.stack || e).slice(0, 400)));
}

const report = {
  startup: {},
  damage: {},
  rainBraking: {},
  carbonSatin: {},
  watchCrash: {},
};

try {
  // =========================================================================
  // PART 1: Driven-session bodywork damage close-ups + draw-call / program delta + reset + teammate isolation
  // =========================================================================
  console.log('\n=== PART 1: Driven-session damage close-ups & telemetry ===');
  {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
    const errs = [];
    attachLoggers(page, errs);

    await page.goto(`http://127.0.0.1:${PORT}/drive.html?circuit=spa&mode=race&driver=leclerc&cam=chase&auto=0&rain=0&go=1&quality=high`, { waitUntil: 'domcontentloaded' });
    for (let k = 0; k < 300; k++) {
      const st = await page.evaluate(() => ({ running: !!(window.__drive && window.__drive.running), err: window.__drive && window.__drive.error }));
      if (st.running) break;
      if (st.err) throw new Error('drive.html start error: ' + st.err);
      await page.waitForTimeout(250);
    }

    // Stop main.js rAF so custom close-up camera holds cleanly through page.screenshot()
    await page.evaluate(() => {
      const d = window.__drive;
      d.freeze = true;
      d.auto = false;
      if (d.raf) cancelAnimationFrame(d.raf);
      d.raf = 0;
      const w = d.world;
      while (w.phase !== 'racing') w.step(1 / 60, { steer: 0, throttle: 0, brake: 0 });
      w.drain();

      // Hide HUD overlays cleanly during car bodywork close-ups
      document.querySelectorAll('body > *:not(canvas):not(#stage):not(#app):not(.stage)').forEach((el) => {
        if (el.tagName !== 'SCRIPT' && el.tagName !== 'STYLE' && !el.querySelector('canvas')) {
          el.style.visibility = 'hidden';
        }
      });

      window.__lookHelpers = {
        parkRivalsAway() {
          const p = w.path;
          for (let i = 0; i < w.cars.length; i++) {
            const c = w.cars[i];
            if (c.isPlayer) continue;
            const sw = p.wrap(3600 + i * 28);
            const pt = p.at(sw);
            c.s = sw; c.d = (i & 1) ? 2.5 : -2.5;
            c.x = pt.x + pt.nx * c.d; c.y = pt.y; c.z = pt.z + pt.nz * c.d;
            c.h = pt.h; c.yaw = pt.h; c.v = 0; c.speed = 0; c.vx = 0; c.vz = 0;
            c._teleported = true;
          }
          w.rapier.syncAiBeforeStep(w.cars, w.body, 1 / 120);
        },
        readBodyShellUniforms(carGroup) {
          let found = null;
          carGroup.traverse((o) => {
            if (found || !o.isMesh) return;
            const n = o.name || '';
            const pn = (o.parent && o.parent.name) || '';
            if (!/^Body_shell\b/i.test(n) && !/^Body_shell\b/i.test(pn)) return;
            const mats = Array.isArray(o.material) ? o.material : [o.material];
            for (const m of mats) {
              const pu = m && m.userData && m.userData.paintUniforms;
              if (pu && pu.uDamageMeta) {
                found = {
                  mesh: n,
                  parent: pn,
                  mat: m.name,
                  meta: [pu.uDamageMeta.value.x, pu.uDamageMeta.value.y, pu.uDamageMeta.value.z, pu.uDamageMeta.value.w].map(v => +v.toFixed(3)),
                  wing: [pu.uDamageWing.value.x, pu.uDamageWing.value.y, pu.uDamageWing.value.z, pu.uDamageWing.value.w].map(v => +v.toFixed(3)),
                  spots: pu.uDamageSpots.value.map(v => [v.x, v.y, v.z, v.w].map(n2 => +n2.toFixed(3))),
                  params: pu.uDamageParams.value.map(v => [v.x, v.y, v.z, v.w].map(n2 => +n2.toFixed(3))),
                  carPosScale: pu.uCarPosScale ? [pu.uCarPosScale.value.x, pu.uCarPosScale.value.y, pu.uCarPosScale.value.z].map(n2 => +n2.toFixed(3)) : null,
                  carPosOffset: pu.uCarPosOffset ? [pu.uCarPosOffset.value.x, pu.uCarPosOffset.value.y, pu.uCarPosOffset.value.z].map(n2 => +n2.toFixed(3)) : null,
                  waterMotion: pu.uWaterMotion ? [pu.uWaterMotion.value.x, pu.uWaterMotion.value.y, pu.uWaterMotion.value.z, pu.uWaterMotion.value.w].map(n2 => +n2.toFixed(4)) : null,
                };
                break;
              }
            }
          });
          return found;
        },
        poseShowcase(s, localCam, localTarget, fov = 34, headingOffset = 0) {
          // Move player car visually onto sunlit Kemmel straight WITHOUT touching damageState
          const pt = w.path.at(s);
          w.body.s = s; w.body.d = 0;
          w.body.x = pt.x; w.body.y = pt.y; w.body.z = pt.z;
          w.body.h = pt.h + headingOffset; w.body.yaw = w.body.h;
          w.body.v = 0; w.body.speed = 0; w.body.vx = 0; w.body.vz = 0;
          w.body.roll = 0; w.body.pitch = 0; w.body.r = 0;
          // Update view so car group, LOD0, and damageState sync cleanly
          d.view.update(1 / 60, { paused: false, ctl: { steer: 0, throttle: 0, brake: 0 } });
          const g = d.view.player.car.group;
          g.updateMatrixWorld(true);
          const cam = d.view.camera3d;
          const pos = cam.position.clone().set(localCam[0], localCam[1], localCam[2]).applyMatrix4(g.matrixWorld);
          const tgt = cam.position.clone().set(localTarget[0], localTarget[1], localTarget[2]).applyMatrix4(g.matrixWorld);
          cam.fov = fov;
          cam.updateProjectionMatrix();
          cam.position.copy(pos);
          cam.lookAt(tgt);
          cam.updateMatrixWorld(true);
          // Re-run view render directly with our exact close-up camera
          d.view.render();
        },
        clearPlayerDamage() {
          w.body.damage = 0;
          w.body.damageFront = 0; w.body.damageRear = 0; w.body.damageFloor = 0; w.body.damageBody = 0;
          if (w.body.damageWheels) w.body.damageWheels.fill(0);
          if (w.body.detachedParts) w.body.detachedParts.length = 0;
          const pRec = w.rapier.getCarBody(w.body.id);
          if (pRec) {
            w.rapier.resetCarParts(pRec);
            if (pRec.ghostActive) {
              pRec.postResetGhost = 0; pRec.ghostActive = false;
              w.rapier.syncAiBeforeStep([], w.body, 0.01);
            }
          }
          w.rapier.clearDebris();
          w.body.place(1920, 0, 0, 0);
          const pRec2 = w.rapier.getCarBody(w.body.id);
          if (pRec2 && pRec2.ghostActive) {
            pRec2.postResetGhost = 0; pRec2.ghostActive = false;
            w.rapier.syncAiBeforeStep([], w.body, 0.01);
          }
          w.drain();
          if (d.view.fx && d.view.fx.reset) d.view.fx.reset();
        },
        unghostAll() {
          const pRec = w.rapier.getCarBody(w.body.id);
          if (pRec) { pRec.postResetGhost = 0; pRec.ghostActive = false; }
          for (const c of w.cars) {
            const rec = w.rapier.getCarBody(c.id);
            if (rec) { rec.postResetGhost = 0; rec.ghostActive = false; }
          }
          w.rapier.syncAiBeforeStep(w.cars, w.body, 0.01);
        },
      };

      // Hide drive.html HUD overlays during bodywork close-ups so nothing occludes wings/sidepods
      const driveRoot = document.getElementById('drive');
      if (driveRoot) {
        for (const el of driveRoot.children) {
          if (el.tagName !== 'CANVAS') el.style.display = 'none';
        }
      }

      window.__lookHelpers.parkRivalsAway();
      window.__lookHelpers.clearPlayerDamage();
    });

    // 1a. BEFORE: Intact FL 3/4 close-up (sunlit Kemmel straight; settle view/LOD state to match post-run parity)
    const flBefore = await page.evaluate(() => {
      const d = window.__drive;
      for (let k = 0; k < 40; k++) {
        d.world.step(1 / 120, { steer: 0, throttle: 0, brake: 0 });
        d.world.drain();
        if ((k & 1) === 1) d.view.update(1 / 60, { paused: false, ctl: { steer: 0, throttle: 0, brake: 0 } });
      }
      window.__lookHelpers.poseShowcase(1920, [2.05, 0.96, 3.65], [0.22, 0.34, 1.55], 34);
      window.__lookHelpers.poseShowcase(1920, [2.05, 0.96, 3.65], [0.22, 0.34, 1.55], 34);
      const st = d.view.stats();
      const dmg = window.__lookHelpers.readBodyShellUniforms(d.view.player.car.group);
      return { calls: st.calls, programs: st.programs, triangles: st.triangles, dmg };
    });
    await page.screenshot({ path: path.join(OUT, 'fl-impact-before.png'), type: 'png' });
    console.log('FL intact:', JSON.stringify(flBefore));

    // 1b. REAL 160 km/h FL wall impact (exact crash2-strip Case 02 physics!)
    const flAfter = await page.evaluate(() => {
      const d = window.__drive;
      const w = d.world;
      const p = w.path;
      const s = 1920;
      const edge = p.edge(s);
      const dStart = edge.wallL - 5.4;
      w.body.place(s, dStart, 160 / 3.6, 0.72);
      window.__lookHelpers.unghostAll();
      w.rapier.syncSpatialWindow(w.body.x, w.body.z, true);
      w.rapier.syncAiBeforeStep(w.cars, w.body, 1 / 120);
      w.drain();

      for (let k = 0; k < 78; k++) {
        w.step(1 / 120, { steer: 0, throttle: 0.05, brake: 0 });
        const evs = w.drain();
        for (const e of evs) d.view.event(e);
        if ((k & 1) === 1) d.view.update(1 / 60, { paused: false, ctl: { steer: 0, throttle: 0.05, brake: 0 } });
      }
      // Clear floating smoke/debris puffs before close-up so draw-call comparison is pure bodywork apples-to-apples
      if (d.view.fx && d.view.fx.reset) d.view.fx.reset();
      w.rapier.clearDebris();

      // Re-pose at exact same sunlit Kemmel showcase spot (preserving real physics damageState!)
      window.__lookHelpers.poseShowcase(1920, [2.05, 0.96, 3.65], [0.22, 0.34, 1.55], 34);
      window.__lookHelpers.poseShowcase(1920, [2.05, 0.96, 3.65], [0.22, 0.34, 1.55], 34);
      const st = d.view.stats();
      const dmg = window.__lookHelpers.readBodyShellUniforms(d.view.player.car.group);

      // Verify teammate isolation (same teamId as player must remain 0 damage)
      const pTeam = d.view.player.teamId;
      let teammateMeta = null;
      for (const entry of d.view.cars) {
        if (entry === d.view.player || entry.isPlayer) continue;
        if (entry.teamId === pTeam) {
          teammateMeta = window.__lookHelpers.readBodyShellUniforms(entry.car.group)?.meta || null;
          break;
        }
      }
      const ds = w.body.damageState;
      return {
        calls: st.calls,
        programs: st.programs,
        triangles: st.triangles,
        damageState: ds ? {
          version: ds.version,
          overall: +ds.overall.toFixed(3),
          parts: { front: +ds.parts.front.toFixed(3), rear: +ds.parts.rear.toFixed(3), body: +ds.parts.body.toFixed(3), floor: +ds.parts.floor.toFixed(3) },
          wingState: { ...ds.wingState },
          detached: { frontWing: ds.detached.frontWing, rearWing: ds.detached.rearWing },
          spots: ds.spots.filter(x => x.radius > 0).map(x => ({ x: +x.x.toFixed(2), y: +x.y.toFixed(2), z: +x.z.toFixed(2), r: +x.radius.toFixed(2), depth: +x.depth.toFixed(2), scuff: +x.scuff.toFixed(2), kind: x.kind })),
        } : null,
        dmg,
        teammateMeta,
      };
    });
    await page.screenshot({ path: path.join(OUT, 'fl-impact-after.png'), type: 'png' });
    console.log('FL 160 km/h after:', JSON.stringify(flAfter));

    // 1c. RESET CHECK (w.body.place() -> must restore exact 0 damage uniforms & clean paint)
    const flReset = await page.evaluate(() => {
      const d = window.__drive;
      window.__lookHelpers.clearPlayerDamage();
      window.__lookHelpers.poseShowcase(1920, [2.05, 0.96, 3.65], [0.22, 0.34, 1.55], 34);
      window.__lookHelpers.poseShowcase(1920, [2.05, 0.96, 3.65], [0.22, 0.34, 1.55], 34);
      const st = d.view.stats();
      const dmg = window.__lookHelpers.readBodyShellUniforms(d.view.player.car.group);
      return { calls: st.calls, programs: st.programs, dmg };
    });
    await page.screenshot({ path: path.join(OUT, 'reset-clean.png'), type: 'png' });
    console.log('Reset clean:', JSON.stringify(flReset));

    // 1d. REAL side barrier scrape (200 km/h, exact crash2-strip Case 04 & tests/crash-damage-state.mjs!)
    const sideAfter = await page.evaluate(() => {
      const d = window.__drive;
      const w = d.world;
      const p = w.path;
      const s = 1920;
      const edge = p.edge(s);

      w.body.place(s, -(edge.wallR - 2.3), 200 / 3.6, -0.18);
      window.__lookHelpers.unghostAll();
      w.rapier.syncSpatialWindow(w.body.x, w.body.z, true);
      w.rapier.syncAiBeforeStep(w.cars, w.body, 1 / 120);
      w.drain();
      for (let k = 0; k < 66; k++) {
        w.step(1 / 120, { steer: 0, throttle: 0.1, brake: 0 });
        const evs = w.drain();
        for (const e of evs) d.view.event(e);
        if ((k & 1) === 1) d.view.update(1 / 60, { paused: false, ctl: { steer: 0, throttle: 0.1, brake: 0 } });
      }
      if (d.view.fx && d.view.fx.reset) d.view.fx.reset();
      w.rapier.clearDebris();
      window.__lookHelpers.parkRivalsAway();

      const activeSpots = (w.body.damageState?.spots || []).filter(x => x.radius > 0);
      const scrapedSide = activeSpots.length > 0 && activeSpots[0].x >= 0 ? 1 : -1;
      // Frame the full sunlit painted sidepod & rear engine cover/endplate flank
      const tgtZ = -0.25;
      const headOff = scrapedSide < 0 ? Math.PI : 0;
      const camPos = [3.10 * scrapedSide, 0.94, tgtZ + 1.05];
      const camTgt = [0.20 * scrapedSide, 0.44, tgtZ - 0.15];
      window.__sidePose = { scrapedSide, headOff, camPos, camTgt };
      window.__lookHelpers.poseShowcase(1920, camPos, camTgt, 34, headOff);
      window.__lookHelpers.poseShowcase(1920, camPos, camTgt, 34, headOff);
      const st = d.view.stats();
      const dmg = window.__lookHelpers.readBodyShellUniforms(d.view.player.car.group);
      const ds = w.body.damageState;
      return {
        scrapedSide,
        calls: st.calls,
        programs: st.programs,
        spots: ds ? ds.spots.filter(x => x.radius > 0).map(x => ({ x: +x.x.toFixed(2), y: +x.y.toFixed(2), z: +x.z.toFixed(2), r: +x.radius.toFixed(2), depth: +x.depth.toFixed(2), scuff: +x.scuff.toFixed(2), kind: x.kind })) : [],
        dmg,
      };
    });
    await page.screenshot({ path: path.join(OUT, 'side-scrape-after.png'), type: 'png' });
    console.log('Side scrape after:', JSON.stringify(sideAfter));

    // 1e. BEFORE: Exact same flank & sunlit camera pose after clean reset (pixel-aligned before/after!)
    await page.evaluate(() => {
      const sp = window.__sidePose || { headOff: Math.PI, camPos: [-2.65, 0.92, 1.50], camTgt: [-0.22, 0.36, 0.35] };
      window.__lookHelpers.clearPlayerDamage();
      window.__lookHelpers.poseShowcase(1920, sp.camPos, sp.camTgt, 34, sp.headOff);
      window.__lookHelpers.poseShowcase(1920, sp.camPos, sp.camTgt, 34, sp.headOff);
    });
    await page.screenshot({ path: path.join(OUT, 'side-scrape-before.png'), type: 'png' });

    // 1f. REAL wheel-to-wheel rival rub (exact crash2-strip Case 05 -> kind=3 tyre-mark smear on sidepod!)
    const w2wAfter = await page.evaluate(() => {
      const d = window.__drive;
      const w = d.world;
      const p = w.path;
      const rival = w.cars.find(c => !c.isPlayer);
      if (!rival) return { ok: false };
      window.__lookHelpers.clearPlayerDamage();
      const s = 1920;
      const v2 = 185 / 3.6;
      w.body.place(s, -0.15, v2, 0.07);
      const swR = p.wrap(s + 0.25);
      const ptR = p.at(swR);
      rival.s = swR; rival.d = 1.92;
      rival.x = ptR.x + ptR.nx * rival.d; rival.y = ptR.y; rival.z = ptR.z + ptR.nz * rival.d;
      rival.h = ptR.h; rival.yaw = ptR.h; rival.v = v2; rival.speed = v2;
      rival.vx = Math.sin(rival.h) * v2; rival.vz = Math.cos(rival.h) * v2;
      rival._teleported = true;
      window.__lookHelpers.unghostAll();
      w.rapier.syncSpatialWindow(w.body.x, w.body.z, true);
      w.rapier.syncAiBeforeStep(w.cars, w.body, 1 / 120);
      w.drain();
      for (let k = 0; k < 48; k++) {
        const stInput = k < 10 ? 0.24 : 0;
        w.step(1 / 120, { steer: stInput, throttle: 0.72, brake: 0 });
        const evs = w.drain();
        for (const e of evs) d.view.event(e);
        if ((k & 1) === 1) d.view.update(1 / 60, { paused: false, ctl: { steer: stInput, throttle: 0.72, brake: 0 } });
      }
      if (d.view.fx && d.view.fx.reset) d.view.fx.reset();
      w.rapier.clearDebris();
      window.__lookHelpers.parkRivalsAway();
      const activeSpots = (w.body.damageState?.spots || []).filter(x => x.radius > 0);
      const side = activeSpots.length > 0 && activeSpots[0].x >= 0 ? 1 : -1;
      const avgZ = activeSpots.length > 0
        ? activeSpots.reduce((acc, sp) => acc + sp.z, 0) / activeSpots.length
        : 0.35;
      const tgtZ = Math.max(-1.6, Math.min(1.5, avgZ));
      const headOff = side < 0 ? Math.PI : 0;
      window.__lookHelpers.poseShowcase(1920, [2.60 * side, 0.90, tgtZ + 1.10], [0.20 * side, 0.36, tgtZ], 34, headOff);
      window.__lookHelpers.poseShowcase(1920, [2.60 * side, 0.90, tgtZ + 1.10], [0.20 * side, 0.36, tgtZ], 34, headOff);
      const ds = w.body.damageState;
      const dmg = window.__lookHelpers.readBodyShellUniforms(d.view.player.car.group);
      return {
        side,
        spots: ds ? ds.spots.filter(x => x.radius > 0).map(x => ({ x: +x.x.toFixed(2), y: +x.y.toFixed(2), z: +x.z.toFixed(2), r: +x.radius.toFixed(2), depth: +x.depth.toFixed(2), scuff: +x.scuff.toFixed(2), kind: x.kind })) : [],
        dmg,
      };
    });
    await page.screenshot({ path: path.join(OUT, 'wheel-to-wheel-after.png'), type: 'png' });
    console.log('Wheel-to-wheel tyre smear after:', JSON.stringify(w2wAfter));

    report.startup.driveHtmlErrors = errs;
    report.damage = {
      callsBefore: flBefore.calls,
      callsAfter: flAfter.calls,
      callsDelta: flAfter.calls - flBefore.calls,
      callsReset: flReset.calls,
      programsBefore: flBefore.programs,
      programsAfter: flAfter.programs,
      programsDelta: flAfter.programs - flBefore.programs,
      flImpact: flAfter,
      teammateIsolated: !!(flAfter.teammateMeta && flAfter.teammateMeta[0] === 0),
      resetClean: !!(flReset.dmg && flReset.dmg.meta[0] === 0 && flReset.dmg.spots[0][3] === 0),
      sideScrape: sideAfter,
      wheelToWheel: w2wAfter,
    };
    await page.close();
  }

  // =========================================================================
  // PART 2: Real driven-session rain braking frame pair (cockpit visor droplets + car body beads)
  // =========================================================================
  console.log('\n=== PART 2: Real driven-session rain braking frame pair ===');
  {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
    const errs = [];
    attachLoggers(page, errs);

    await page.goto(`http://127.0.0.1:${PORT}/drive.html?circuit=spa&mode=race&driver=leclerc&cam=cockpit&auto=0&rain=0.95&go=1&quality=high`, { waitUntil: 'domcontentloaded' });
    for (let k = 0; k < 300; k++) {
      const st = await page.evaluate(() => ({ running: !!(window.__drive && window.__drive.running), err: window.__drive && window.__drive.error }));
      if (st.running) break;
      if (st.err) throw new Error('drive.html rain start error: ' + st.err);
      await page.waitForTimeout(250);
    }

    const brakeMeta = await page.evaluate(() => {
      const d = window.__drive;
      d.freeze = true;
      d.auto = false;
      if (d.raf) cancelAnimationFrame(d.raf);
      d.raf = 0;
      const w = d.world;
      while (w.phase !== 'racing') w.step(1 / 60, { steer: 0, throttle: 0, brake: 0 });
      w.drain();

      const p = w.path;
      for (let i = 0; i < w.cars.length; i++) {
        const c = w.cars[i];
        if (c.isPlayer) continue;
        const sw = p.wrap(3600 + i * 28);
        const pt = p.at(sw);
        c.s = sw; c.d = (i & 1) ? 2.5 : -2.5;
        c.x = pt.x + pt.nx * c.d; c.y = pt.y; c.z = pt.z + pt.nz * c.d;
        c.h = pt.h; c.yaw = pt.h; c.v = 0; c.speed = 0; c.vx = 0; c.vz = 0;
        c._teleported = true;
      }
      w.body.place(1900, 0, 245 / 3.6, 0);
      w.rapier.syncSpatialWindow(w.body.x, w.body.z, true);
      w.rapier.syncAiBeforeStep(w.cars, w.body, 1 / 120);

      for (let k = 0; k < 60; k++) {
        w.step(1 / 120, { steer: 0, throttle: 1, brake: 0 });
        w.step(1 / 120, { steer: 0, throttle: 1, brake: 0 });
        w.drain();
        d.view.update(1 / 60, { paused: false, ctl: { steer: 0, throttle: 1, brake: 0 } });
      }
      for (let k = 0; k < 21; k++) {
        w.step(1 / 120, { steer: 0, throttle: 0, brake: 1 });
        w.step(1 / 120, { steer: 0, throttle: 0, brake: 1 });
        w.drain();
        d.view.update(1 / 60, { paused: false, ctl: { steer: 0, throttle: 0, brake: 1 } });
      }
      d.view.render();

      const readRainState = () => {
        let waterMotion = null;
        d.view.player.car.group.traverse((o) => {
          if (waterMotion || !o.isMesh) return;
          const n = o.name || '';
          const pn = (o.parent && o.parent.name) || '';
          if (!/^Body_shell\b/i.test(n) && !/^Body_shell\b/i.test(pn)) return;
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          for (const m of mats) {
            const pu = m && m.userData && m.userData.paintUniforms;
            if (pu && pu.uWaterMotion) {
              const v = pu.uWaterMotion.value;
              waterMotion = { gravPhase: +v.x.toFixed(4), aeroPhase: +v.y.toFixed(4), rollClock: +v.z.toFixed(4), flowDir: +v.w.toFixed(2) };
              break;
            }
          }
        });
        const lensMod = d.view.weather && d.view.weather.modules && d.view.weather.modules.lens;
        const lrU = lensMod && lensMod.debugState ? lensMod.debugState() : null;
        return {
          kmh: +(w.body.speed * 3.6).toFixed(1),
          signedSpeed: +(w.body.u).toFixed(2),
          brake: 1,
          paused: false,
          camera: d.view.camera,
          rain: d.view.weather ? +d.view.weather.state.rain.toFixed(2) : null,
          waterMotion,
          lensRain: lrU ? {
            intensity: +lrU.intensity.toFixed(3),
            cockpitMode: +lrU.cockpitMode.toFixed(2),
            gravPhase: +lrU.gravPhase.toFixed(4),
            aeroPhase: +lrU.aeroPhase.toFixed(4),
            flowDir: +lrU.flowDir.toFixed(2),
            aeroRate: +lrU.aeroRate.toFixed(3),
            vSmooth: +lrU.vSmooth.toFixed(2),
          } : null,
        };
      };
      window.__readRainState = readRainState;
      return { f1: readRainState() };
    });
    await page.screenshot({ path: path.join(OUT, 'rain-brake-1.png'), type: 'png' });

    const f2 = await page.evaluate(() => {
      const d = window.__drive;
      const w = d.world;
      for (let k = 0; k < 18; k++) {
        w.step(1 / 120, { steer: 0, throttle: 0, brake: 1 });
        w.step(1 / 120, { steer: 0, throttle: 0, brake: 1 });
        w.drain();
        d.view.update(1 / 60, { paused: false, ctl: { steer: 0, throttle: 0, brake: 1 } });
      }
      d.view.render();
      return window.__readRainState();
    });
    await page.screenshot({ path: path.join(OUT, 'rain-brake-2.png'), type: 'png' });

    report.rainBraking = {
      frame1: brakeMeta.f1,
      frame2: f2,
      slowing: f2.kmh < brakeMeta.f1.kmh && f2.signedSpeed > 0,
      visorAeroMonotonic: !!(brakeMeta.f1.lensRain && f2.lensRain && f2.lensRain.aeroPhase > brakeMeta.f1.lensRain.aeroPhase && f2.lensRain.flowDir > 0),
      bodyAeroMonotonic: !!(brakeMeta.f1.waterMotion && f2.waterMotion && f2.waterMotion.aeroPhase > brakeMeta.f1.waterMotion.aeroPhase && f2.waterMotion.flowDir > 0),
      errors: errs,
    };
    console.log('Rain braking pair:', JSON.stringify(report.rainBraking));
    await page.close();
  }

  // =========================================================================
  // PART 3: Satin bare carbon across Day (Spa TV), Night (Marina Bay), Dusk (Yas Marina), Rain (Spa wet)
  //         + Watched-race staged crash damage check + index.html startup check
  // =========================================================================
  async function captureWatchCarbon(label, queryStr, outFile, { advanceMs = 34000, camMode = 'tv', extraCloseup = '', camSide = 1, testWatchCrash = false } = {}) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
    const errs = [];
    attachLoggers(page, errs);

    await page.goto(`http://127.0.0.1:${PORT}/dev/fm_race_engineer-session.html?${queryStr}`, { waitUntil: 'domcontentloaded' });
    for (let k = 0; k < 320; k++) {
      const st = await page.evaluate(() => ({
        ready: !!(window.__fm && window.__fm.ready && window.__fm.view && !window.__fm.view.flat),
        err: window.__sessionError || null,
      }));
      if (st.ready) break;
      if (st.err) throw new Error(`${label} error: ${st.err}`);
      await page.waitForTimeout(250);
    }

    await page.evaluate(({ adv, cm }) => {
      const fm = window.__fm;
      fm.api.start();
      const steps = Math.max(1, Math.ceil(adv / 4000));
      const dtMs = adv / steps;
      for (let i = 0; i < steps; i++) window.advanceTime(dtMs);
      const snap = fm.snapshot();
      const ferrari = (snap.cars || []).find(c => c.teamId === 'ferrari') || snap.cars[0];
      if (ferrari) fm.api.focus(ferrari.driverId);
      fm.api.camera(cm);
      window.advanceTime(400);
      // Advance in 250ms hops (up to 6s) until the focused Ferrari passes close in front of the TV camera (< 24 m)
      if (cm === 'tv' && ferrari && Array.isArray(fm.view.cars)) {
        const entry = fm.view.cars.find(c => c.id === ferrari.driverId || c.teamId === 'ferrari');
        if (entry && entry.car && entry.car.group) {
          for (let h = 0; h < 24; h++) {
            const dCam = fm.view.camera3d.position.distanceTo(entry.car.group.position);
            if (dCam < 24) break;
            window.advanceTime(250);
          }
        }
      }
      fm.manual = true;
    }, { adv: advanceMs, cm: camMode });
    // Let wall-clock lights-out overlay finish its 1.5s fade-out naturally before freezing
    await page.waitForTimeout(1700);
    const meta = await page.evaluate(() => {
      const fm = window.__fm;
      window.advanceTime(16);
      window.__skipRender = false;
      fm.view.render();
      window.__skipRender = true;
      const snap = fm.snapshot();
      const ferrari = (snap.cars || []).find(c => c.teamId === 'ferrari') || snap.cars[0];
      return {
        driver: ferrari ? ferrari.driverId : null,
        shot: fm.view.shot,
        calls: fm.view.stats().calls,
        programs: fm.view.renderer && fm.view.renderer.info && fm.view.renderer.info.programs ? fm.view.renderer.info.programs.length : 0,
      };
    });
    await page.screenshot({ path: path.join(OUT, outFile), type: 'png' });
    console.log(`Carbon [${label}] -> ${outFile}:`, JSON.stringify(meta));

    if (extraCloseup) {
      await page.evaluate((side) => {
        const fm = window.__fm;
        const view = fm.view;
        const snap = fm.snapshot();
        const ferrari = (snap.cars || []).find(c => c.teamId === 'ferrari') || snap.cars[0];
        const carEntry = ferrari && Array.isArray(view.cars)
          ? view.cars.find(c => c.id === ferrari.driverId || c.teamId === 'ferrari')
          : null;
        if (carEntry && carEntry.car && carEntry.car.group) {
          if (carEntry.car.setLod) carEntry.car.setLod(0);
          const g = carEntry.car.group;
          g.updateMatrixWorld(true);
          const cam = view.camera3d;
          const p = cam.position.clone().set(2.85 * side, 1.18, 3.65).applyMatrix4(g.matrixWorld);
          const t = cam.position.clone().set(0.0, 0.36, 0.35).applyMatrix4(g.matrixWorld);
          cam.fov = 34;
          cam.updateProjectionMatrix();
          cam.position.copy(p);
          cam.lookAt(t);
          cam.updateMatrixWorld(true);
          window.__skipRender = false;
          view.render();
          window.__skipRender = true;
        }
      }, camSide);
      await page.screenshot({ path: path.join(OUT, extraCloseup), type: 'png' });
    }

    if (testWatchCrash) {
      const wc = await page.evaluate(() => {
        const fm = window.__fm;
        const view = fm.view;
        const snap = fm.snapshot();
        const ferrari = (snap.cars || []).find(c => c.teamId === 'ferrari') || snap.cars[0];
        const carEntry = ferrari && Array.isArray(view.cars)
          ? view.cars.find(c => c.id === ferrari.driverId || c.teamId === 'ferrari')
          : null;
        if (!carEntry || !carEntry.car) return { ok: false };
        if (carEntry.car.setLod) carEntry.car.setLod(0);
        const g = carEntry.car.group;
        g.updateMatrixWorld(true);
        const cam = view.camera3d;
        const p = cam.position.clone().set(2.15, 0.92, 3.55).applyMatrix4(g.matrixWorld);
        const t = cam.position.clone().set(0.18, 0.34, 1.45).applyMatrix4(g.matrixWorld);
        cam.fov = 34; cam.updateProjectionMatrix(); cam.position.copy(p); cam.lookAt(t); cam.updateMatrixWorld(true);
        window.__skipRender = false;
        view.render();
        window.__skipRender = true;
        const before = view.stats();
        const progsBefore = view.renderer.info.programs ? view.renderer.info.programs.length : 0;

        // Feed a race_view_engineer makeCrashDamageState-shaped object (no spots array -> synthesized!)
        carEntry.car.setDamage({
          version: 1,
          frontWing: 0.85,
          rearWing: 0.25,
          sidepod: 0.65,
          floor: 0.40,
          wingState: { frontDroop: 0.70, frontTilt: 0.65, rearDroop: 0.15, rearTilt: 0.10 },
          detached: { frontWing: false, rearWing: false, wheels: [false, false, false, false] },
          wheelBend: [{ camber: 0.14, toe: 0.12, sag: 0.03, wobble: 0.02 }, { camber: 0, toe: 0, sag: 0, wobble: 0 }, { camber: 0, toe: 0, sag: 0, wobble: 0 }, { camber: 0, toe: 0, sag: 0, wobble: 0 }],
        });
        window.__skipRender = false;
        view.render();
        window.__skipRender = true;
        const after = view.stats();
        const progsAfter = view.renderer.info.programs ? view.renderer.info.programs.length : 0;
        let activeStrength = 0;
        g.traverse(o => {
          if (activeStrength > 0 || !o.isMesh) return;
          const n = o.name || '';
          const pn = (o.parent && o.parent.name) || '';
          if (!/^Body_shell\b/i.test(n) && !/^Body_shell\b/i.test(pn)) return;
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          for (const m of mats) {
            if (m && m.userData && m.userData.paintUniforms && m.userData.paintUniforms.uDamageMeta) {
              activeStrength = +m.userData.paintUniforms.uDamageMeta.value.x.toFixed(3);
            }
          }
        });
        return {
          ok: activeStrength > 0.7,
          activeStrength,
          callsBefore: before.calls,
          callsAfter: after.calls,
          callsDelta: after.calls - before.calls,
          programsBefore: progsBefore,
          programsAfter: progsAfter,
          programsDelta: progsAfter - progsBefore,
        };
      });
      await page.screenshot({ path: path.join(OUT, 'watch-crash-after.png'), type: 'png' });
      report.watchCrash = wc;
      console.log('Watch-mode staged crash:', JSON.stringify(wc));
    }

    await page.close();
    return { ...meta, errors: errs };
  }

  console.log('\n=== PART 3: Bare-carbon satin checks (Spa Day TV, Night, Dusk, Rain) ===');
  report.carbonSatin.spaDay = await captureWatchCarbon(
    'spa-day-tv',
    'circuit=spa&laps=10&team=ferrari&weather=dry&q=high&autostart=0',
    'spa-tv-after.png',
    { advanceMs: 28000, camMode: 'tv', extraCloseup: 'spa-carbon-day.png', testWatchCrash: true }
  );
  report.carbonSatin.night = await captureWatchCarbon(
    'marina-bay-night',
    'circuit=marina-bay&laps=10&team=ferrari&weather=dry&q=high&autostart=0',
    'carbon-night-tv.png',
    { advanceMs: 28000, camMode: 'tv', extraCloseup: 'carbon-night.png', camSide: -1 }
  );
  report.carbonSatin.dusk = await captureWatchCarbon(
    'yas-marina-dusk',
    'circuit=yas-marina&laps=10&team=ferrari&weather=dry&q=high&autostart=0',
    'carbon-dusk-tv.png',
    { advanceMs: 36000, camMode: 'tv', extraCloseup: 'carbon-dusk.png' }
  );
  report.carbonSatin.rain = await captureWatchCarbon(
    'spa-rain',
    'circuit=spa&laps=10&team=ferrari&weather=wet&q=high&autostart=0',
    'carbon-rain-tv.png',
    { advanceMs: 36000, camMode: 'tv', extraCloseup: 'carbon-rain.png' }
  );

  // =========================================================================
  // PART 4: index.html startup smoke check (zero console/page errors)
  // =========================================================================
  console.log('\n=== PART 4: index.html startup check ===');
  {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
    const errs = [];
    attachLoggers(page, errs);
    await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(2500);
    report.startup.indexHtmlErrors = errs;
    console.log('index.html startup errors:', errs.length);
    await page.close();
  }
} finally {
  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2));
  await browser.close();
  server.close();
}

console.log('\n=== SUMMARY ===');
console.log(JSON.stringify({
  driveHtmlErrors: report.startup.driveHtmlErrors?.length,
  indexHtmlErrors: report.startup.indexHtmlErrors?.length,
  damageCallsDelta: report.damage.callsDelta,
  damageProgramsDelta: report.damage.programsDelta,
  teammateIsolated: report.damage.teammateIsolated,
  resetClean: report.damage.resetClean,
  watchCrash: report.watchCrash,
  rainBrakingSlowing: report.rainBraking.slowing,
  visorAeroMonotonic: report.rainBraking.visorAeroMonotonic,
  bodyAeroMonotonic: report.rainBraking.bodyAeroMonotonic,
}, null, 2));
