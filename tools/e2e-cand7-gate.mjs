#!/usr/bin/env node
/**
 * Independent QA Gate for Candidate 7 (real requestAnimationFrame ONLY — ZERO advanceTime).
 *
 * Covers:
 *   1. drive_sc_vsc_hud     : Live VSC + SC + Green flag in Drive Race -> 0 throws, HUD delta/warn/hide verified
 *   2. drive_pit_near_crew  : Driven Race full lap + pit stop with near pit crew + stopSec -> 6 frames captured
 *   3. drive_practice_e2e   : Drive Practice from Weekend -> Leave garage -> flying lap -> End practice -> Results -> Weekend
 *   4. time_trial_e2e       : Title -> Time trial modal -> drive.html real lap -> localStorage PB -> Return -> Reload persistence
 *
 * Usage:
 *   node tools/e2e-cand7-gate.mjs [--out out/qa/cand7] [--only sc,pit,practice,trial]
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

function arg(name, def = null) {
  const i = process.argv.indexOf(name);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : def;
}

const OUT_DIR = path.resolve(ROOT, arg('--out', 'out/qa/cand7'));
const ONLY_RAW = arg('--only', '');
const ONLY = ONLY_RAW ? new Set(ONLY_RAW.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)) : null;

async function loadPlaywright() {
  try {
    return await import('playwright-core');
  } catch {
    const req = createRequire(execSync('npm root -g').toString().trim() + '/');
    return req('playwright-core');
  }
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ktx2': 'application/octet-stream',
  '.glb': 'model/gltf-binary',
  '.bin': 'application/octet-stream',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
};

function startServer(rootDir) {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const cleanUrl = (req.url || '/').split('?')[0];
      let rel = decodeURIComponent(cleanUrl === '/' ? '/index.html' : cleanUrl).replace(/^\/+/, '');
      const full = path.resolve(rootDir, rel);
      if (!full.startsWith(rootDir)) { res.writeHead(403); res.end('forbidden'); return; }
      fs.stat(full, (err, st) => {
        if (err || !st.isFile()) { res.writeHead(404); res.end('not found'); return; }
        const ext = path.extname(full).toLowerCase();
        res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' });
        fs.createReadStream(full).pipe(res);
      });
    });
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      resolve({ server: srv, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

function fmtLapMs(sec) {
  if (!Number.isFinite(sec) || sec <= 0) return '';
  const m = Math.floor(sec / 60);
  const rem = sec - m * 60;
  return `${m}:${rem < 10 ? '0' : ''}${rem.toFixed(3)}`;
}

function attachCollectors(page) {
  const consoleErrors = [];
  const pageErrors = [];
  const failedReqs = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err && err.message ? err.message : String(err));
  });
  page.on('requestfailed', (req) => {
    const url = req.url();
    const errText = req.failure()?.errorText || '';
    if (/ERR_ABORTED|NS_BINDING_ABORTED/i.test(errText)) return;
    if (/\/api\/saves/i.test(url)) return;
    failedReqs.push(`${url} (${errText})`);
  });
  return {
    mark: () => ({ c: consoleErrors.length, p: pageErrors.length, r: failedReqs.length }),
    since: (m) => ({
      consoleErrors: consoleErrors.slice(m.c),
      pageErrors: pageErrors.slice(m.p),
      failedReqs: failedReqs.slice(m.r),
    }),
  };
}

async function saveShot(page, name) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const file = path.join(OUT_DIR, name);
  await page.screenshot({ path: file, type: 'jpeg', quality: 84 });
  return path.relative(ROOT, file);
}

async function loadFixture(page, baseUrl, fixtureName, opts = {}) {
  await page.goto(`${baseUrl}/index.html`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForFunction(() => !!(window.__game && window.__game.career && window.__shell), { timeout: 30000 });
  const ok = await page.evaluate(async ({ name, opts }) => {
    const resp = await fetch(`/dev/fixtures/${name}`);
    if (!resp.ok) throw new Error(`fixture fetch ${name} -> ${resp.status}`);
    const st = await resp.json();
    const mig = window.__game.game.migrate(st);
    mig.settings = mig.settings || {};
    mig.settings.autosave = false;
    mig.settings.sound = false;
    if (opts.driveMode != null) mig.settings.driveMode = opts.driveMode;
    if (opts.dryWeather && mig.weekend && mig.weekend.weather) {
      mig.weekend.weather.race = 'dry';
      mig.weekend.weather.unsettled = false;
      if (mig.weekend.weather.sessions) {
        for (const k of Object.keys(mig.weekend.weather.sessions)) {
          const ws = mig.weekend.weather.sessions[k];
          if (ws && typeof ws === 'object') {
            ws.kind = 'dry';
            ws.rain = 0;
            ws.wetness = 0;
            if (Array.isArray(ws.curve)) ws.curve = ws.curve.map(() => 0);
          }
        }
      }
    }
    window.__game.career.begin(mig);
    return { teamId: mig.teamId, round: mig.round };
  }, { name: fixtureName, opts });
  await page.waitForTimeout(350);
  return ok;
}

async function launchDriveSession(page) {
  await page.evaluate(() => { window.__shell.nav('weekend'); });
  await page.waitForSelector('[data-drive-choice="1"]', { timeout: 15000 });
  await page.locator('[data-drive-choice="1"] button', { hasText: /^Drive$/ }).click();
  await page.waitForTimeout(200);
  await page.locator('.wk-ses-actions button', { hasText: /^Drive$/ }).click();
  await page.waitForFunction(() => !!(window.__fm && window.__fm.mode === 'drive' && window.__fm.ready && window.__fm.view && window.__fm.world), { timeout: 75000 });
  await page.waitForSelector('.rc-root[data-drive="1"]', { timeout: 15000 });
  await page.waitForTimeout(350);
}

// =============================================================================
// ITEMS (2) & (6): Drive SC/VSC HUD fix + Driven Race Pit Stop w/ Near Crew
// =============================================================================
async function testDriveScVscAndPit(browser, baseUrl, runSc, runPit) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const col = attachCollectors(page);
  const results = [];

  try {
    await loadFixture(page, baseUrl, 'mixed-weekend-race.json', { driveMode: true, dryWeather: true });
    await launchDriveSession(page);

    // Enable autopilot and launch standing start (100% real rAF, ZERO advanceTime)
    await page.evaluate(() => {
      const fm = window.__fm;
      if (fm.api?.toggleAuto) fm.api.toggleAuto(true);
      const go = document.querySelector('.rc-grid-go');
      if (go) go.click();
      else if (fm.api?.start) fm.api.start();
    });

    await page.waitForFunction(() => {
      const fm = window.__fm;
      return !!(fm?.world?.body && !fm.waiting && fm.world.phase === 'racing' && (fm.world.body.speed || 0) > 16);
    }, { timeout: 35000 });

    // --- ITEM (2): SC / VSC HUD BANNER ---
    if (runSc) {
      const markSc = col.mark();
      const frames = [];
      const reasons = [];

      // Trigger VSC
      await page.evaluate(() => {
        window.__fm.world.triggerFlag('vsc', 'QA Gate: VSC delta check');
      });
      await page.waitForTimeout(1200);
      const vscState = await page.evaluate(() => {
        const el = document.querySelector('.dr-delta');
        const lbl = document.querySelector('[data-k="deltaLbl"], .dr-delta span')?.textContent?.trim() || '';
        const val = document.querySelector('[data-k="deltaVal"], .dr-delta b')?.textContent?.trim() || '';
        const w = window.__fm.world;
        return {
          flag: w.flag,
          manual: !!window.__fm.manual,
          scDelta: w.scDelta ? { ...w.scDelta } : null,
          on: !!(el && el.classList.contains('on')),
          over: !!(el && el.classList.contains('over')),
          lbl,
          val,
          fullText: el ? el.textContent.trim() : '',
        };
      });
      frames.push(await saveShot(page, '01_sc_vsc_vsc.jpg'));

      // Trigger SC
      await page.evaluate(() => {
        window.__fm.world.triggerFlag('sc', 'QA Gate: SC delta check');
      });
      await page.waitForTimeout(1400);
      const scState = await page.evaluate(() => {
        const el = document.querySelector('.dr-delta');
        const lbl = document.querySelector('[data-k="deltaLbl"], .dr-delta span')?.textContent?.trim() || '';
        const val = document.querySelector('[data-k="deltaVal"], .dr-delta b')?.textContent?.trim() || '';
        const w = window.__fm.world;
        return {
          flag: w.flag,
          manual: !!window.__fm.manual,
          scDelta: w.scDelta ? { ...w.scDelta } : null,
          on: !!(el && el.classList.contains('on')),
          over: !!(el && el.classList.contains('over')),
          lbl,
          val,
          fullText: el ? el.textContent.trim() : '',
        };
      });
      frames.push(await saveShot(page, '02_sc_vsc_sc.jpg'));

      // Trigger Green
      await page.evaluate(() => {
        window.__fm.world.triggerFlag('green', 'Track clear');
      });
      await page.waitForTimeout(600);
      const greenState = await page.evaluate(() => {
        const el = document.querySelector('.dr-delta');
        return {
          flag: window.__fm.world.flag,
          on: !!(el && el.classList.contains('on')),
          manual: !!window.__fm.manual,
        };
      });

      const errs = col.since(markSc);
      const numRe = /^[+-]\d+\.\d{2}\s*s$/;
      if (errs.pageErrors.length) reasons.push(`pageErrors=${errs.pageErrors.length}: ${errs.pageErrors[0]}`);
      if (errs.consoleErrors.length) reasons.push(`consoleErrors=${errs.consoleErrors.length}: ${errs.consoleErrors[0]}`);
      if (vscState.manual || scState.manual || greenState.manual) reasons.push('manual_mode_detected');
      if (!vscState.on || !/VSC delta/i.test(vscState.lbl) || !numRe.test(vscState.val)) {
        reasons.push(`VSC banner bad: ${JSON.stringify({ on: vscState.on, lbl: vscState.lbl, val: vscState.val })}`);
      }
      if (!scState.on || !/Safety car delta/i.test(scState.lbl) || !numRe.test(scState.val)) {
        reasons.push(`SC banner bad: ${JSON.stringify({ on: scState.on, lbl: scState.lbl, val: scState.val })}`);
      }
      if (scState.scDelta && typeof scState.scDelta.warn === 'boolean' && scState.over !== scState.scDelta.warn) {
        reasons.push(`SC .over mismatch: dom=${scState.over} warn=${scState.scDelta.warn}`);
      }
      if (greenState.on) reasons.push('delta banner still visible on green flag');

      const res = {
        id: 'drive_sc_vsc_hud',
        pass: reasons.length === 0,
        reasons,
        vscState,
        scState,
        greenState,
        errors: errs,
        frames,
      };
      console.log(`[cand7 ${res.id}] ${res.pass ? 'PASS' : 'FAIL'} | vsc="${vscState.lbl} ${vscState.val}" sc="${scState.lbl} ${scState.val}" greenHidden=${!greenState.on} pageErr=${errs.pageErrors.length}${reasons.length ? ' | ' + reasons.join('; ') : ''}`);
      results.push(res);
    }

    // --- ITEM (6): DRIVEN RACE PIT STOP WITH NEAR CREW ---
    if (runPit) {
      const markPit = col.mark();
      const frames = [];
      const reasons = [];

      // Ensure chase camera so pit crew & car are clearly framed in every pit frame
      await page.evaluate(() => {
        const b = document.querySelector('.rc-cams button[data-cam="chase"]');
        if (b && !b.disabled) b.click();
        else if (window.__fm?.view?.setCamera) window.__fm.view.setCamera('chase');
      });

      const startInfo = await page.evaluate(() => {
        const fm = window.__fm;
        const b = fm.world.body;
        const pathLen = fm.world.path?.length || fm.view?.path?.length || 4318;
        return {
          driverId: b.id,
          startComp: b.tyres?.compound || 'M',
          pathLen,
        };
      });

      let pitRequested = false;
      let shotEntry = false;
      let shotBoxArr = false;
      let shotStopStart = false;
      let shotStopMid = false;
      let shotRelease = false;
      let shotExit = false;
      let pitEntered = false;
      let pitCompleted = false;
      let stopStartedWall = 0;
      let stopMetrics = null;
      let nearCrewProbe = null;
      let endComp = startInfo.startComp;
      let stopsAtEnd = 0;
      let manualSeen = false;

      const deadline = Date.now() + 195000;
      while (Date.now() < deadline) {
        const st = await page.evaluate(({ pitRequested, pathLen }) => {
          const fm = window.__fm;
          if (!fm || !fm.world) return { gone: true };
          const b = fm.world.body;
          const pit = fm.world.pit;
          const s = b.s ?? 0;
          const frac = ((s % pathLen) + pathLen) % pathLen / pathLen;

          let didReq = pitRequested;
          if (!pitRequested && frac > 0.12 && frac < 0.85 && !pit?.requested) {
            const curComp = b.tyres?.compound || 'M';
            const nextComp = curComp === 'M' ? 'S' : 'M';
            fm.api.command({ type: 'box', driverId: b.id, compound: nextComp, when: 'now' });
            didReq = true;
          }

          // Probe near pit crew in scene graph when in pit stop
          let crewInfo = null;
          if (pit && pit.active && (pit.phase === 'stop' || pit.phase === 'in')) {
            const scene = fm.view?.scene;
            const pitObjs = [];
            if (scene) {
              scene.traverse((o) => {
                const nm = (o.name || '').toLowerCase();
                if (/pit.?crew|mechanic|jack|gunner|lollipop|crew/.test(nm)) {
                  let vis = true;
                  for (let p = o; p; p = p.parent) if (p.visible === false) { vis = false; break; }
                  let meshes = 0;
                  o.traverse((ch) => { if (ch.isMesh && ch.visible) meshes++; });
                  pitObjs.push({ name: o.name, vis, meshes });
                }
              });
            }
            crewInfo = {
              phase: pit.phase,
              stopT: pit.stopT ?? pit.stopSec ?? null,
              workElapsed: pit.workElapsed ?? pit.stopTimer ?? null,
              penaltyRemaining: pit.penaltyRemaining ?? 0,
              boxHold: !!pit.boxHold,
              pitBanner: document.querySelector('.dr-pit')?.textContent?.trim() || '',
              pitCrewNodes: pitObjs.slice(0, 12),
              visibleCrewMeshes: pitObjs.reduce((a, x) => a + (x.vis ? x.meshes : 0), 0),
            };
          }

          return {
            manual: !!fm.manual,
            didReq,
            pitReq: !!(pit && pit.requested),
            inPit: !!(pit && pit.active),
            phase: (pit && pit.phase) || '',
            speed: b.speed || 0,
            stops: b.stops || 0,
            compound: b.tyres?.compound || '',
            out: !!b.out,
            crewInfo,
          };
        }, { pitRequested, pathLen: startInfo.pathLen });

        if (st.gone || st.out) break;
        if (st.manual) manualSeen = true;
        if (st.didReq || st.pitReq) pitRequested = true;
        if (st.inPit) pitEntered = true;

        if (st.inPit && !shotEntry && (st.phase === 'approach' || st.phase === 'in')) {
          frames.push(await saveShot(page, '03_pit_01_entry.jpg'));
          shotEntry = true;
        }
        if (st.inPit && shotEntry && !shotBoxArr && st.phase === 'in' && st.speed < 16) {
          frames.push(await saveShot(page, '04_pit_02_box_arrival.jpg'));
          shotBoxArr = true;
        }
        if (st.inPit && !shotStopStart && (st.phase === 'stop' || st.speed < 1.5)) {
          stopStartedWall = Date.now();
          frames.push(await saveShot(page, '05_pit_03_near_crew_start.jpg'));
          shotStopStart = true;
          if (st.crewInfo) nearCrewProbe = st.crewInfo;
        }
        if (st.inPit && shotStopStart && !shotStopMid && st.phase === 'stop' && (Date.now() - stopStartedWall) >= 1000) {
          frames.push(await saveShot(page, '06_pit_04_near_crew_mid.jpg'));
          shotStopMid = true;
          if (st.crewInfo) stopMetrics = st.crewInfo;
        }
        if (st.inPit && shotStopStart && !shotRelease && st.phase === 'out') {
          frames.push(await saveShot(page, '07_pit_05_release.jpg'));
          shotRelease = true;
        }
        if (pitEntered && !st.inPit && (st.stops >= 1 || st.speed > 18)) {
          endComp = st.compound;
          stopsAtEnd = st.stops;
          pitCompleted = true;
          await page.waitForTimeout(300);
          frames.push(await saveShot(page, '08_pit_06_exit.jpg'));
          shotExit = true;
          break;
        }
        await page.waitForTimeout(st.inPit ? 120 : 400);
      }

      const errs = col.since(markPit);
      if (manualSeen) reasons.push('manual_mode_detected');
      if (errs.pageErrors.length) reasons.push(`pageErrors=${errs.pageErrors.length}: ${errs.pageErrors[0]}`);
      if (errs.consoleErrors.length) reasons.push(`consoleErrors=${errs.consoleErrors.length}: ${errs.consoleErrors[0]}`);
      if (!pitRequested) reasons.push('pit_not_requested');
      if (!pitEntered) reasons.push('pit_not_entered');
      if (!shotStopStart) reasons.push('pit_stop_phase_not_captured');
      if (!pitCompleted) reasons.push('pit_stop_did_not_complete');
      if (stopsAtEnd < 1) reasons.push(`stops=${stopsAtEnd} < 1`);
      if (endComp === startInfo.startComp) reasons.push(`compound_unchanged=${endComp}`);

      const res = {
        id: 'drive_pit_near_crew',
        pass: reasons.length === 0,
        reasons,
        driverId: startInfo.driverId,
        compoundChange: `${startInfo.startComp}->${endComp}`,
        stopsAtEnd,
        shotFlags: { shotEntry, shotBoxArr, shotStopStart, shotStopMid, shotRelease, shotExit },
        nearCrewProbe,
        stopMetrics,
        errors: errs,
        frames,
      };
      console.log(`[cand7 ${res.id}] ${res.pass ? 'PASS' : 'FAIL'} | ${res.compoundChange} stops=${stopsAtEnd} frames=${frames.length} stopBanner="${stopMetrics?.pitBanner || nearCrewProbe?.pitBanner || ''}" crewMeshes=${stopMetrics?.visibleCrewMeshes ?? nearCrewProbe?.visibleCrewMeshes ?? 'n/a'}${reasons.length ? ' | ' + reasons.join('; ') : ''}`);
      results.push(res);
    }
  } finally {
    await ctx.close();
  }
  return results;
}

// =============================================================================
// ITEM (3): Drive Practice end to end
// =============================================================================
async function testDrivePractice(browser, baseUrl) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const col = attachCollectors(page);
  const frames = [];
  const reasons = [];

  try {
    await loadFixture(page, baseUrl, 'weekend.json', { driveMode: true, dryWeather: true });
    const mark = col.mark();

    await launchDriveSession(page, /^Practice\b/i);

    // Dismiss grid/intro overlay if present
    await page.evaluate(() => {
      const go = document.querySelector('.rc-grid-go');
      if (go) go.click();
      else if (window.__fm?.api?.start) window.__fm.api.start();
    });
    await page.waitForTimeout(500);

    // Confirm player starts in garage & open Pit Wall if needed so "Leave garage" is visible
    const garageState = await page.evaluate(() => {
      const fm = window.__fm;
      const b = fm.world.body;
      const pq = fm.world.practice?.cars?.get(b.id);
      const pwOpen = !!document.querySelector('.rc-pw.on, .rc-q-go');
      return {
        mode: fm.world.mode,
        pqState: pq ? pq.state : null,
        prepStart: pq ? { ...pq.prep } : null,
        pwOpen,
        pitBanner: document.querySelector('.dr-pit')?.textContent?.trim() || '',
      };
    });

    // Open Pit Wall (Tab) if Leave garage button isn't visible yet
    const leaveBtn = page.locator('.rc-q-go').first();
    if (!(await leaveBtn.isVisible().catch(() => false))) {
      await page.keyboard.press('Tab');
      await page.waitForTimeout(350);
    }
    frames.push(await saveShot(page, '09_prac_01_garage.jpg'));

    const leaveText = (await leaveBtn.innerText().catch(() => '')).trim();
    if (!(await leaveBtn.isVisible().catch(() => false))) {
      reasons.push('leave_garage_button_not_visible');
    } else {
      await leaveBtn.click();
    }

    // Enable autopilot and wait until car exits pit lane onto track (100% real rAF)
    await page.evaluate(() => {
      if (window.__fm?.api?.toggleAuto) window.__fm.api.toggleAuto(true);
    });

    await page.waitForFunction(() => {
      const fm = window.__fm;
      if (!fm?.world?.body) return false;
      const pq = fm.world.practice?.cars?.get(fm.world.body.id);
      return !!(pq && (pq.state === 'out' || pq.state === 'flying') && (fm.world.body.speed || 0) > 15);
    }, { timeout: 40000 });
    await page.waitForTimeout(1000);

    // Close Pit Wall if still open so track view is unobstructed
    const pwStillOpen = await page.evaluate(() => !!window.__fm?.ui?.pitWall);
    if (pwStillOpen) {
      await page.keyboard.press('Tab');
      await page.waitForTimeout(250);
    }
    frames.push(await saveShot(page, '10_prac_02_on_track.jpg'));

    // Cycle Drive cameras briefly
    const camCheck = await page.evaluate(async () => {
      const view = window.__fm.view;
      const avail = Array.isArray(view.cameras) ? view.cameras.slice() : [];
      const visited = [];
      for (const c of avail) {
        const b = document.querySelector(`.rc-cams button[data-cam="${c}"]`);
        if (b && !b.disabled) b.click();
        else if (view.setCamera) view.setCamera(c);
        await new Promise((r) => setTimeout(r, 180));
        visited.push({ want: c, got: view.camera });
      }
      const ch = document.querySelector('.rc-cams button[data-cam="chase"]');
      if (ch) ch.click();
      return visited;
    });

    // Drive real-time autopilot through out-lap + 1 flying lap until a valid lap time is set
    let lapSet = null;
    let manualSeen = false;
    const deadline = Date.now() + 220000;
    while (Date.now() < deadline) {
      const st = await page.evaluate(() => {
        const fm = window.__fm;
        if (!fm?.world) return { gone: true };
        const b = fm.world.body;
        const pq = fm.world.practice?.cars?.get(b.id);
        return {
          manual: !!fm.manual,
          pqState: pq?.state || '',
          laps: pq?.laps || 0,
          cleanLaps: pq?.cleanLaps || 0,
          best: pq?.best ?? null,
          prep: pq?.prep ? { ...pq.prep } : null,
          speed: b.speed || 0,
          phase: fm.world.phase,
          hasRes: !!document.querySelector('.rc-res-foot button'),
        };
      });
      if (st.gone || st.hasRes) break;
      if (st.manual) manualSeen = true;
      if (st.laps >= 1 && Number.isFinite(st.best) && st.best > 20) {
        lapSet = st;
        break;
      }
      await page.waitForTimeout(600);
    }

    if (!lapSet) reasons.push('no_practice_flying_lap_recorded_within_220s');
    if (manualSeen) reasons.push('manual_mode_detected');
    if (camCheck.some((x) => x.want !== x.got)) reasons.push(`cam_cycle_mismatch=${JSON.stringify(camCheck)}`);

    // Pause -> End practice early -> confirm -> verify Practice Classification Results -> Continue -> Weekend
    await page.keyboard.press('Escape');
    await page.waitForSelector('.rc-pm', { timeout: 8000 });
    const retireBtn = page.locator('.rc-pm [data-a="retire"]').first();
    const retireText = (await retireBtn.innerText().catch(() => '')).trim();
    await retireBtn.click();
    await page.waitForSelector('.rc-pm [data-a="retire-yes"]', { timeout: 6000 });
    await page.locator('.rc-pm [data-a="retire-yes"]').first().click();

    await page.waitForSelector('.rc-res-foot button', { timeout: 25000 });
    await page.waitForTimeout(400);
    const resOverlay = await page.evaluate(() => ({
      rows: document.querySelectorAll('.rc-results tbody tr').length,
      textLen: (document.querySelector('.rc-results')?.innerText || '').trim().length,
      hasPracticeGains: /PRACTICE GAINS/i.test(document.querySelector('.rc-results')?.innerText || ''),
    }));
    frames.push(await saveShot(page, '11_prac_03_results.jpg'));

    if (resOverlay.rows < 10) reasons.push(`results_rows=${resOverlay.rows}`);
    if (!resOverlay.hasPracticeGains) reasons.push('missing_practice_gains_in_results');

    await page.locator('.rc-res-foot button').first().click();
    await page.waitForFunction(() => !window.__fm && window.__shell?.screen === 'weekend', { timeout: 20000 });
    await page.waitForTimeout(450);

    const afterWeekend = await page.evaluate(() => {
      const ses = window.__game?.state?.weekend?.sessions || [];
      const prac = ses.find((s) => s.type === 'practice');
      const sq = ses.find((s) => s.type === 'sprintQuali' || s.type === 'quali');
      return {
        screen: window.__shell?.screen || '',
        practiceStatus: prac?.status || '',
        nextStatus: sq ? `${sq.type}:${sq.status}` : '',
        pageHasPracticeBlock: /What practice gave your cars|Setup|Track knowledge/i.test(document.body.innerText || ''),
      };
    });
    frames.push(await saveShot(page, '12_prac_04_weekend.jpg'));

    if (afterWeekend.practiceStatus !== 'done') reasons.push(`practice_status=${afterWeekend.practiceStatus}`);
    const errs = col.since(mark);
    if (errs.pageErrors.length) reasons.push(`pageErrors=${errs.pageErrors.length}: ${errs.pageErrors[0]}`);
    if (errs.consoleErrors.length) reasons.push(`consoleErrors=${errs.consoleErrors.length}: ${errs.consoleErrors[0]}`);

    const res = {
      id: 'drive_practice_e2e',
      pass: reasons.length === 0,
      reasons,
      garageState,
      leaveText,
      retireText,
      lapSet,
      resOverlay,
      afterWeekend,
      errors: errs,
      frames,
    };
    console.log(`[cand7 ${res.id}] ${res.pass ? 'PASS' : 'FAIL'} | leave="${leaveText}" laps=${lapSet?.laps || 0} best=${lapSet?.best ? fmtLapMs(lapSet.best) : 'none'} resRows=${resOverlay.rows} after=${afterWeekend.practiceStatus}->${afterWeekend.nextStatus}${reasons.length ? ' | ' + reasons.join('; ') : ''}`);
    return res;
  } finally {
    await ctx.close();
  }
}

// =============================================================================
// ITEM (4): Time trial end to end + localStorage persistence & UI display
// =============================================================================
async function testTimeTrial(browser, baseUrl) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const col = attachCollectors(page);
  const frames = [];
  const reasons = [];
  const TARGET_CIRCUIT = 'red-bull-ring';
  const TARGET_TEAM = 'ferrari';

  try {
    // 1. Load Title screen & clear any prior trial-best record so persistence is proven from scratch
    await page.goto(`${baseUrl}/index.html`, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForFunction(() => !!(window.__shell && document.body.innerText.length > 20), { timeout: 30000 });
    await page.evaluate(() => { localStorage.removeItem('f1m26:trial-best'); });
    await page.waitForTimeout(300);
    const mark = col.mark();

    // 2. Click "Time trial" on Title screen
    const ttBtn = page.locator('button').filter({ hasText: /^Time trial$/i }).first();
    await ttBtn.waitFor({ state: 'visible', timeout: 10000 });
    await ttBtn.click();
    await page.waitForSelector('.tt-modal', { timeout: 10000 });
    await page.waitForTimeout(250);

    // Select Red Bull Ring & Ferrari & Dry
    const modalBefore = await page.evaluate(({ circuitId, teamId }) => {
      const sels = [...document.querySelectorAll('.tt-modal select')];
      if (sels[0]) {
        sels[0].value = circuitId;
        sels[0].dispatchEvent(new Event('change', { bubbles: true }));
      }
      if (sels[1]) {
        sels[1].value = teamId;
        sels[1].dispatchEvent(new Event('change', { bubbles: true }));
      }
      const pb = document.querySelector('.tt-pb');
      return {
        hasPb: !!(pb && pb.classList.contains('has-pb')),
        pbText: pb ? pb.textContent.trim() : '',
      };
    }, { circuitId: TARGET_CIRCUIT, teamId: TARGET_TEAM });

    if (modalBefore.hasPb) reasons.push(`unexpected_initial_pb: ${modalBefore.pbText}`);

    // Click "Start time trial" -> navigates to drive.html?mode=trial&circuit=red-bull-ring...
    const startBtn = page.locator('button').filter({ hasText: /^Start time trial$/i }).first();
    await Promise.all([
      page.waitForURL(/drive\.html\?.*mode=trial/i, { timeout: 20000 }),
      startBtn.click(),
    ]);

    // Wait for drive.html Time Trial session to start running
    await page.waitForFunction(() => !!(window.__drive && window.__drive.running && window.__drive.world && window.__drive.view), { timeout: 75000 });
    await page.waitForTimeout(500);

    // Enable real-time autopilot (ZERO advanceTime)
    await page.evaluate(() => {
      window.__drive.auto = true;
    });

    // Wait for rolling speed & save driving frame
    await page.waitForFunction(() => (window.__drive?.world?.body?.speed || 0) > 25, { timeout: 25000 });
    await page.waitForTimeout(1500);
    const hudCheck = await page.evaluate(() => ({
      url: location.href,
      mode: window.__drive.world.mode,
      bodyText: (document.body.innerText || '').slice(0, 300),
      hasTimeTrialHud: /TIME TRIAL/i.test(document.body.innerText || ''),
    }));
    frames.push(await saveShot(page, '13_tt_01_flying_lap.jpg'));
    if (hudCheck.mode !== 'trial') reasons.push(`drive_mode=${hudCheck.mode}`);
    if (!hudCheck.hasTimeTrialHud) reasons.push('missing_TIME_TRIAL_hud_label');

    // Wait in real-time rAF until a valid clean lap is persisted to localStorage under f1m26:trial-best
    let storedRec = null;
    const lapDeadline = Date.now() + 210000;
    while (Date.now() < lapDeadline) {
      const st = await page.evaluate((cid) => {
        const raw = localStorage.getItem('f1m26:trial-best');
        let parsed = null;
        try { parsed = raw ? JSON.parse(raw) : null; } catch {}
        const rec = parsed?.circuits?.[cid] || null;
        const w = window.__drive?.world;
        return {
          rec,
          rawLen: raw ? raw.length : 0,
          lap: w?.timing?.lap || 0,
          cur: w?.timing?.cur || 0,
          best: w?.timing?.best ?? null,
          valid: w?.timing?.valid ?? null,
          speed: w?.body?.speed || 0,
        };
      }, TARGET_CIRCUIT);
      if (st.rec && Number.isFinite(st.rec.time) && st.rec.time > 20) {
        storedRec = st.rec;
        break;
      }
      await page.waitForTimeout(700);
    }

    frames.push(await saveShot(page, '14_tt_02_pb_recorded.jpg'));
    if (!storedRec) {
      reasons.push('time_trial_best_lap_not_persisted_to_localStorage');
    }

    const expectedFmt = storedRec ? fmtLapMs(storedRec.time) : '';

    // Press Escape -> click "Back to manager" -> verify return to Title screen
    await page.keyboard.press('Escape');
    await page.waitForSelector('[data-a="back"]', { timeout: 8000 });
    await Promise.all([
      page.waitForURL(/index\.html/i, { timeout: 20000 }),
      page.locator('[data-a="back"]').first().click(),
    ]);
    await page.waitForFunction(() => !!(window.__shell && document.querySelector('button')), { timeout: 20000 });
    await page.waitForTimeout(350);

    // Re-open Time trial modal on return & select Red Bull Ring -> verify PB displayed
    await page.locator('button').filter({ hasText: /^Time trial$/i }).first().click();
    await page.waitForSelector('.tt-modal', { timeout: 10000 });
    await page.waitForTimeout(250);
    const returnModal = await page.evaluate((cid) => {
      const sel = document.querySelector('.tt-modal select');
      if (sel) {
        sel.value = cid;
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      }
      const pb = document.querySelector('.tt-pb');
      const optText = sel ? (sel.options[sel.selectedIndex]?.textContent || '') : '';
      return {
        hasPb: !!(pb && pb.classList.contains('has-pb')),
        pbText: pb ? pb.textContent.trim() : '',
        optText,
      };
    }, TARGET_CIRCUIT);
    frames.push(await saveShot(page, '15_tt_03_return_modal.jpg'));

    if (!returnModal.hasPb || !/Device best/i.test(returnModal.pbText) || (expectedFmt && !returnModal.pbText.includes(expectedFmt))) {
      reasons.push(`return_modal_missing_pb: expected=${expectedFmt} got="${returnModal.pbText}"`);
    }

    // Full page reload -> re-open Time trial modal -> verify localStorage persistence survives reload!
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForFunction(() => !!(window.__shell && document.querySelector('button')), { timeout: 20000 });
    await page.waitForTimeout(350);
    await page.locator('button').filter({ hasText: /^Time trial$/i }).first().click();
    await page.waitForSelector('.tt-modal', { timeout: 10000 });
    await page.waitForTimeout(250);
    const reloadModal = await page.evaluate((cid) => {
      const sel = document.querySelector('.tt-modal select');
      if (sel) {
        sel.value = cid;
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      }
      const pb = document.querySelector('.tt-pb');
      const raw = localStorage.getItem('f1m26:trial-best');
      const parsed = raw ? JSON.parse(raw) : null;
      return {
        hasPb: !!(pb && pb.classList.contains('has-pb')),
        pbText: pb ? pb.textContent.trim() : '',
        persistedTime: parsed?.circuits?.[cid]?.time ?? null,
      };
    }, TARGET_CIRCUIT);
    frames.push(await saveShot(page, '16_tt_04_reloaded_modal.jpg'));

    if (!reloadModal.hasPb || !reloadModal.persistedTime || (expectedFmt && !reloadModal.pbText.includes(expectedFmt))) {
      reasons.push(`reload_modal_missing_pb: expected=${expectedFmt} got="${reloadModal.pbText}"`);
    }

    const errs = col.since(mark);
    if (errs.pageErrors.length) reasons.push(`pageErrors=${errs.pageErrors.length}: ${errs.pageErrors[0]}`);
    if (errs.consoleErrors.length) reasons.push(`consoleErrors=${errs.consoleErrors.length}: ${errs.consoleErrors[0]}`);

    const res = {
      id: 'time_trial_e2e',
      pass: reasons.length === 0,
      reasons,
      circuitId: TARGET_CIRCUIT,
      teamId: TARGET_TEAM,
      modalBefore,
      hudCheck,
      storedRec: storedRec ? { time: storedRec.time, fmt: expectedFmt, teamId: storedRec.teamId, hasTrace: !!(storedRec.trace && storedRec.trace.length) } : null,
      returnModal,
      reloadModal,
      errors: errs,
      frames,
    };
    console.log(`[cand7 ${res.id}] ${res.pass ? 'PASS' : 'FAIL'} | pb=${expectedFmt || 'NONE'} returnPb="${returnModal.pbText}" reloadPb="${reloadModal.pbText}"${reasons.length ? ' | ' + reasons.join('; ') : ''}`);
    return res;
  } finally {
    await ctx.close();
  }
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const { server, baseUrl } = await startServer(ROOT);
  const { chromium } = await loadPlaywright();
  const flags = (process.env.CHROME_FLAGS || '--use-angle=gl-egl --ignore-gpu-blocklist --enable-gpu-rasterization')
    .split(/\s+/).filter(Boolean);
  const browser = await chromium.launch({
    headless: true,
    channel: 'chrome',
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--window-size=1280,720', ...flags],
  });

  const rows = [];
  try {
    const want = (k) => !ONLY || ONLY.has(k);
    if (want('sc') || want('pit')) {
      rows.push(...(await testDriveScVscAndPit(browser, baseUrl, want('sc'), want('pit'))));
    }
    if (want('practice')) {
      rows.push(await testDrivePractice(browser, baseUrl));
    }
    if (want('trial')) {
      rows.push(await testTimeTrial(browser, baseUrl));
    }
  } finally {
    await browser.close();
    server.close();
  }

  const passed = rows.filter((r) => r.pass).length;
  const failed = rows.length - passed;
  const report = {
    passed,
    failed,
    total: rows.length,
    rows,
  };
  const reportPath = path.join(OUT_DIR, 'report.json');
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
  console.log(`\nSummary: ${passed}/${rows.length} PASS, ${failed} FAIL | report=${path.relative(ROOT, reportPath)}`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(2);
});
