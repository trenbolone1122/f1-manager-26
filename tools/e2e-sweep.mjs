#!/usr/bin/env node
// Breaking-bug E2E sweep for F1 Manager 26 (100% real-time, ZERO advanceTime).
//
// Batches (run one pod browser job at a time to hold a single GPU slot briefly):
//   --batch ui               New career (2 teams + sprint weekend), EVERY left-nav screen & tab,
//                            click every primary button once, check console/rejections/dead buttons/
//                            empty screens/overflow at 1366x768 and 390x844.
//   --batch watch-prac-sq    Sprint weekend Watch mode: Practice + Sprint Qualifying at 1x & 4x
//                            (then 16x to chequered flag), Results & Continue.
//   --batch watch-spr-quali  Sprint weekend Watch mode: Sprint (with pit stop) + Qualifying at 1x & 4x
//                            (then 16x to chequered flag), Results & Continue.
//   --batch watch-race       Race in Watch mode (dry + mixed/rain check): 1x & 4x to the end, pit stop,
//                            SC/rain logging, Results & Continue.
//   --batch drive            Settings -> Drive mode ON: Sprint Quali, Sprint, Quali, Race — start,
//                            1 lap autopilot, pause menu, cycle every camera, pit entry, retire/finish,
//                            Results & Continue.
//   --batch saves            Save/reload mid-weekend, 2nd career slot, switch slots, delete slot,
//                            download save JSON & upload/import round-trip.
//
// Outputs compact JPEGs under out/qa/sweep/ and JSON report per batch.

import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const args = process.argv.slice(2);
const arg = (k, d) => { const i = args.indexOf(k); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const hasFlag = (k) => args.includes(k);

const BATCH = arg('--batch', 'ui').toLowerCase();
const OUT_ROOT = path.resolve(arg('--out', 'out/qa/sweep'));
const EXT_URL = arg('--url', '');
const HEADED = hasFlag('--headed');
const ROOT = process.cwd();

fs.mkdirSync(OUT_ROOT, { recursive: true });

let chromium;
try { ({ chromium } = await import('playwright-core')); }
catch {
  try {
    const g = execSync('npm root -g').toString().trim();
    ({ chromium } = createRequire(g + '/')('playwright-core'));
  } catch {
    try { ({ chromium } = await import('playwright')); }
    catch {
      console.error('Playwright not found. Run on GPU pod or install playwright-core.');
      process.exit(2);
    }
  }
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.glb': 'model/gltf-binary',
  '.ktx2': 'image/ktx2',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

function startStaticServer() {
  return new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
      const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
      const fp = path.resolve(ROOT, rel);
      if (!fp.startsWith(ROOT)) { res.writeHead(403); res.end('Forbidden'); return; }
      fs.stat(fp, (err, st) => {
        if (err || !st.isFile()) { res.writeHead(404); res.end('Not found'); return; }
        res.writeHead(200, {
          'Content-Type': MIME[path.extname(fp).toLowerCase()] || 'application/octet-stream',
          'Cache-Control': 'no-store',
        });
        fs.createReadStream(fp).pipe(res);
      });
    });
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      resolve({ server: srv, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function launchBrowser() {
  const flags = (process.env.CHROME_FLAGS || '--use-angle=gl-egl --ignore-gpu-blocklist --enable-gpu-rasterization')
    .split(/\s+/).filter(Boolean)
    .concat(['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--hide-scrollbars']);
  return chromium.launch({ channel: 'chrome', headless: !HEADED, args: flags });
}

// -----------------------------------------------------------------------------
// Shared bug collector & compact JPEG capture
// -----------------------------------------------------------------------------

function createBugLog(batchName) {
  const bugs = [];
  const checks = [];
  const shotDir = path.join(OUT_ROOT, batchName);
  fs.mkdirSync(shotDir, { recursive: true });
  let shotSeq = 0;

  async function saveJpeg(page, tag) {
    const name = `${String(++shotSeq).padStart(2, '0')}_${tag.replace(/[^a-z0-9_-]+/gi, '_').slice(0, 48)}.jpg`;
    const fp = path.join(shotDir, name);
    try {
      await page.screenshot({ path: fp, type: 'jpeg', quality: 72, animations: 'allow' });
      return path.relative(ROOT, fp);
    } catch {
      return '';
    }
  }

  async function addBug(page, { id, severity = 'breaks play', where, summary, repro, consoleText = '', shotTag = '' }) {
    const shot = page && shotTag ? await saveJpeg(page, shotTag) : '';
    const b = { id, severity, where, summary, repro, consoleText, shot };
    bugs.push(b);
    console.log(`[BUG][${severity}] ${id} @ ${where}: ${summary}${consoleText ? ' | err=' + consoleText.slice(0, 180) : ''}${shot ? ' | ' + shot : ''}`);
    return b;
  }

  function addCheck(id, pass, detail = '') {
    checks.push({ id, pass: !!pass, detail });
    console.log(`[CHK] ${pass ? 'PASS' : 'FAIL'} ${id}${detail ? ' | ' + detail : ''}`);
  }

  return { bugs, checks, saveJpeg, addBug, addCheck, shotDir };
}

function attachCollectors(page) {
  const events = { consoleErrors: [], pageErrors: [], failedRequests: [], unhandledRejections: [] };
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      events.consoleErrors.push(msg.text());
    }
  });
  page.on('pageerror', (err) => {
    events.pageErrors.push(String(err && err.stack ? err.stack : err));
  });
  page.on('response', (res) => {
    const st = res.status();
    const url = res.url();
    if (st >= 400 && !/favicon\.ico/i.test(url)) {
      events.failedRequests.push(`${st} ${url}`);
    }
  });
  page.on('requestfailed', (req) => {
    const url = req.url();
    const txt = req.failure()?.errorText || 'failed';
    if (!/ERR_ABORTED/i.test(txt) && !/favicon\.ico/i.test(url)) {
      events.failedRequests.push(`REQFAIL(${txt}) ${url}`);
    }
  });
  return {
    events,
    snapshotCounts() {
      return {
        ce: events.consoleErrors.length,
        pe: events.pageErrors.length,
        fr: events.failedRequests.length,
      };
    },
    diffSince(mark) {
      return {
        consoleErrors: events.consoleErrors.slice(mark.ce),
        pageErrors: events.pageErrors.slice(mark.pe),
        failedRequests: events.failedRequests.slice(mark.fr),
      };
    },
    hasNew(d) {
      return d.consoleErrors.length > 0 || d.pageErrors.length > 0 || d.failedRequests.length > 0;
    },
    formatDiff(d) {
      return [
        ...d.pageErrors.map((x) => `pageerror: ${x.split('\n')[0]}`),
        ...d.consoleErrors.map((x) => `console.error: ${x}`),
        ...d.failedRequests.map((x) => `http: ${x}`),
      ].join(' || ');
    },
  };
}

async function injectRejectionTrap(page) {
  await page.addInitScript(() => {
    window.__qaRejections = [];
    window.addEventListener('unhandledrejection', (e) => {
      const r = e.reason;
      window.__qaRejections.push(String(r && r.stack ? r.stack : r));
    });
  });
}

async function popRejections(page) {
  return page.evaluate(() => {
    const a = Array.isArray(window.__qaRejections) ? window.__qaRejections.slice() : [];
    window.__qaRejections = [];
    return a;
  }).catch(() => []);
}

async function dismissOpenOverlays(page) {
  for (let i = 0; i < 4; i++) {
    const closed = await page.evaluate(() => {
      // Close any modal/dialog cancel/close button first
      const modal = document.querySelector('#overlay .modal, #overlay .dialog, #overlay [role="dialog"], .modal-back');
      if (!modal) return false;
      const cancel = [...modal.querySelectorAll('button')].find((b) =>
        /^(Cancel|Close|Back|Stay|Keep|No|Dismiss|Done|Got it|OK)$/i.test((b.textContent || '').trim()) ||
        /close/i.test(b.getAttribute('aria-label') || '')
      );
      if (cancel) { cancel.click(); return true; }
      const x = modal.querySelector('.modal-x, .drawer-x, button[aria-label*="Close" i]');
      if (x) { x.click(); return true; }
      return false;
    });
    if (!closed) {
      await page.keyboard.press('Escape').catch(() => {});
      await page.waitForTimeout(80);
      break;
    }
    await page.waitForTimeout(120);
  }
}

async function checkLayoutAndEmpty(page) {
  return page.evaluate(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const docSw = document.documentElement.scrollWidth;
    const docCw = document.documentElement.clientWidth;
    const bodySw = document.body.scrollWidth;
    const main = document.querySelector('#main, main, .main, .page');
    const mainRect = main ? main.getBoundingClientRect() : null;
    const text = main ? (main.innerText || '').trim() : (document.body.innerText || '').trim();
    const visibleChildren = main ? [...main.children].filter((el) => {
      const s = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 1 && r.height > 1;
    }).length : 0;

    // Check visible interactive buttons & cards overflowing viewport width (ignoring horizontally scrollable wrappers)
    const clipped = [];
    const nodes = document.querySelectorAll('#main button, #main .card, #main h1, #main h2, .topbar button, .tabbar button');
    for (const el of nodes) {
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || st.opacity === '0') continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      // Ignore items inside intentionally horizontally scrollable containers (overflow-x: auto|scroll)
      let inScrollX = false;
      let p = el.parentElement;
      while (p && p !== document.body) {
        const ps = getComputedStyle(p);
        if ((ps.overflowX === 'auto' || ps.overflowX === 'scroll') && p.scrollWidth > p.clientWidth + 1) {
          inScrollX = true; break;
        }
        p = p.parentElement;
      }
      if (inScrollX) continue;
      if (r.right > vw + 4 || r.left < -4) {
        clipped.push({
          tag: el.tagName.toLowerCase(),
          cls: String(el.className || '').slice(0, 40),
          txt: (el.textContent || '').trim().slice(0, 32),
          left: Math.round(r.left),
          right: Math.round(r.right),
          vw,
        });
      }
    }

    return {
      vw, vh,
      docOverflowPx: Math.max(0, Math.max(docSw, bodySw) - Math.max(docCw, vw)),
      mainHeight: mainRect ? Math.round(mainRect.height) : 0,
      textLen: text.length,
      visibleChildren,
      clipped: clipped.slice(0, 6),
      screen: window.__shell?.screen || '',
    };
  });
}

async function createCareerViaUI(page, baseUrl, { managerName, teamNameRegex, careerName }) {
  await page.goto(`${baseUrl}/index.html`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction(() => window.__ready === true && !!window.__shell, { timeout: 30000 });
  await page.waitForTimeout(300);

  // Click New career on Title screen
  const newBtn = page.locator('button', { hasText: /^New career$/i }).first();
  await newBtn.waitFor({ state: 'visible', timeout: 10000 });
  await newBtn.click();
  await page.waitForSelector('.ng', { timeout: 10000 });

  // Step 0: Manager name + background -> Choose a team
  const nameInput = page.locator('.ng input[type="text"], .ng input:not([type])').first();
  await nameInput.fill(managerName);
  await page.waitForTimeout(100);
  await page.locator('.ng-foot button', { hasText: /Choose a team/i }).first().click();
  await page.waitForTimeout(250);

  // Step 1: Team selection -> Career settings
  const teamBtn = page.locator('.ng-team').filter({ hasText: teamNameRegex }).first();
  await teamBtn.waitFor({ state: 'visible', timeout: 10000 });
  await teamBtn.click();
  await page.waitForTimeout(150);
  await page.locator('.ng-foot button', { hasText: /Career settings/i }).first().click();
  await page.waitForTimeout(250);

  // Step 2: Career settings -> optional Career name -> Start career
  const startBtn = page.locator('.ng-foot button', { hasText: /Start career/i }).first();
  await startBtn.waitFor({ state: 'visible', timeout: 10000 });
  if (careerName) {
    const inputs = page.locator('.ng input[type="text"], .ng input:not([type])');
    if (await inputs.count()) {
      const lastIn = inputs.last();
      if (await lastIn.isVisible()) await lastIn.fill(careerName);
    }
  }
  await startBtn.click();

  await page.waitForFunction(() => !!(window.__game?.state && window.__shell?.screen && window.__shell.screen !== 'newgame' && window.__shell.screen !== 'title'), { timeout: 25000 });
  await page.waitForTimeout(400);
  return page.evaluate(() => ({
    screen: window.__shell.screen,
    teamId: window.__game.state.teamId,
    round: window.__game.state.round,
    season: window.__game.state.season,
    name: window.__game.state.meta?.name || '',
  }));
}

async function loadFixture(page, baseUrl, fixtureName, { driveMode = null, dryWeather = false } = {}) {
  await page.goto(`${baseUrl}/index.html`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction(() => window.__ready === true && !!window.__game, { timeout: 30000 });
  return page.evaluate(async ({ fixtureName, driveMode, dryWeather }) => {
    const res = await fetch(`/dev/fixtures/${fixtureName}`);
    if (!res.ok) throw new Error(`Fixture fetch failed: ${fixtureName} (${res.status})`);
    let st = await res.json();
    if (window.__game.game && typeof window.__game.game.migrate === 'function') {
      st = window.__game.game.migrate(st);
    }
    if (st.settings) {
      st.settings.autosave = false;
      st.settings.sound = false;
      if (driveMode !== null) st.settings.driveMode = !!driveMode;
    }
    if (dryWeather && st.weekend && st.weekend.weather) {
      st.weekend.weather.race = 'dry';
      st.weekend.weather.unsettled = false;
      if (st.weekend.weather.sessions) {
        for (const k of Object.keys(st.weekend.weather.sessions)) {
          const ws = st.weekend.weather.sessions[k];
          if (ws && typeof ws === 'object') { ws.kind = 'dry'; ws.rain = 0; ws.wetness = 0; }
        }
      }
    }
    window.__game.career.begin(st);
    return {
      teamId: st.teamId,
      round: st.round,
      circuit: st.weekend?.circuit || st.calendar?.[st.round - 1]?.circuit,
      sprint: !!st.weekend?.sprint,
      sessions: st.weekend?.sessions?.map((s) => `${s.id}:${s.status}`) || [],
    };
  }, { fixtureName, driveMode, dryWeather });
}

// =============================================================================
// BATCH 1: UI, Left-Nav, Every Tab, Every Primary Button, 1366x768 & 390x844
// =============================================================================

async function sweepViewportScreens(page, log, col, { vpLabel, teamLabel, clickPrimary = true }) {
  // Helper: strip .nav-badge text from a button to get its clean navigation label
  const CLEAN_LABEL_FN = (btn) => {
    const c = btn.cloneNode(true);
    c.querySelectorAll('.nav-badge').forEach((n) => n.remove());
    return (c.textContent || '').replace(/\s+/g, ' ').trim();
  };

  // Discover all visible nav screens via desktop rail OR mobile tabbar + More sheet
  let screens = [];
  if (vpLabel === '1366x768') {
    screens = await page.evaluate(() => {
      return [...document.querySelectorAll('.rail-nav button.rail-link')].map((b) => {
        const c = b.cloneNode(true);
        c.querySelectorAll('.nav-badge').forEach((n) => n.remove());
        return { label: (c.textContent || '').replace(/\s+/g, ' ').trim(), via: 'rail' };
      });
    });
  } else {
    const tabLabels = await page.evaluate(() => {
      return [...document.querySelectorAll('.tabbar button.tabbar-link:not([aria-haspopup="dialog"])')]
        .map((b) => {
          const c = b.cloneNode(true);
          c.querySelectorAll('.nav-badge').forEach((n) => n.remove());
          return (c.textContent || '').replace(/\s+/g, ' ').trim();
        })
        .filter(Boolean);
    });
    const moreBtn = page.locator('.tabbar button.tabbar-link[aria-haspopup="dialog"]').first();
    let moreLabels = [];
    if (await moreBtn.count() && await moreBtn.isVisible()) {
      await moreBtn.click();
      await page.waitForSelector('#overlay .sheet button.sheet-link', { timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(150);
      moreLabels = await page.evaluate(() => {
        return [...document.querySelectorAll('#overlay .sheet button.sheet-link')]
          .map((b) => {
            const c = b.cloneNode(true);
            c.querySelectorAll('.nav-badge').forEach((n) => n.remove());
            return (c.textContent || '').replace(/\s+/g, ' ').trim();
          })
          .filter(Boolean);
      });
      await page.keyboard.press('Escape').catch(() => {});
      await page.waitForTimeout(150);
    }
    const seen = new Set();
    for (const l of tabLabels) { if (!seen.has(l)) { seen.add(l); screens.push({ label: l, via: 'tabbar' }); } }
    for (const l of moreLabels) { if (!seen.has(l)) { seen.add(l); screens.push({ label: l, via: 'sheet' }); } }
  }
  void CLEAN_LABEL_FN;

  log.addCheck(`${teamLabel}:${vpLabel}:nav_discovered`, screens.length >= 15, `count=${screens.length} (${screens.map((s) => s.label).join(',')})`);

  // Screens/buttons that leave the career or launch a full 3D race session (tested in batches 2-4)
  const DANGEROUS_BTN_RE = /^(Abandon|Delete|Retire|Reset|Sign out|Clear|New career|Load|Title|Watch|Drive|Play live|Simulate weekend|Advance to race|Race weekend)/i;
  let totalTabsClicked = 0;
  let totalBtnsClicked = 0;

  for (const navItem of screens) {
    const mark = col.snapshotCounts();
    await popRejections(page);
    await dismissOpenOverlays(page);

    // Navigate via REAL UI click!
    let navClicked = false;
    if (vpLabel === '1366x768') {
      navClicked = await page.evaluate((target) => {
        for (const b of document.querySelectorAll('.rail-nav button.rail-link')) {
          const c = b.cloneNode(true);
          c.querySelectorAll('.nav-badge').forEach((n) => n.remove());
          if ((c.textContent || '').replace(/\s+/g, ' ').trim() === target) { b.click(); return true; }
        }
        return false;
      }, navItem.label);
    } else if (navItem.via === 'tabbar') {
      navClicked = await page.evaluate((target) => {
        for (const b of document.querySelectorAll('.tabbar button.tabbar-link:not([aria-haspopup="dialog"])')) {
          const c = b.cloneNode(true);
          c.querySelectorAll('.nav-badge').forEach((n) => n.remove());
          if ((c.textContent || '').replace(/\s+/g, ' ').trim() === target) { b.click(); return true; }
        }
        return false;
      }, navItem.label);
    } else {
      const moreBtn = page.locator('.tabbar button.tabbar-link[aria-haspopup="dialog"]').first();
      if (await moreBtn.count() && await moreBtn.isVisible()) {
        await moreBtn.click();
        await page.waitForSelector('#overlay .sheet button.sheet-link', { timeout: 5000 }).catch(() => {});
        await page.waitForTimeout(120);
        navClicked = await page.evaluate((target) => {
          for (const b of document.querySelectorAll('#overlay .sheet button.sheet-link')) {
            const c = b.cloneNode(true);
            c.querySelectorAll('.nav-badge').forEach((n) => n.remove());
            if ((c.textContent || '').replace(/\s+/g, ' ').trim() === target) { b.click(); return true; }
          }
          return false;
        }, navItem.label);
        if (!navClicked) await page.keyboard.press('Escape').catch(() => {});
      }
    }

    if (!navClicked) {
      await log.addBug(page, {
        id: `NAV-MISSING-${teamLabel}-${vpLabel}-${navItem.label}`,
        severity: 'breaks play',
        where: `${teamLabel} ${vpLabel} nav:${navItem.label}`,
        summary: `Could not click navigation item "${navItem.label}"`,
        repro: `Viewport ${vpLabel} -> try to open "${navItem.label}" from navigation.`,
        shotTag: `nav_fail_${vpLabel}_${navItem.label}`,
      });
      continue;
    }

    await page.waitForTimeout(350);
    const screenId = await page.evaluate(() => window.__shell?.screen || 'unknown');

    // Check empty screen + overflow
    const lay = await checkLayoutAndEmpty(page);
    if (lay.textLen < 20 || lay.visibleChildren === 0 || lay.mainHeight < 40) {
      await log.addBug(page, {
        id: `EMPTY-${teamLabel}-${vpLabel}-${screenId}`,
        severity: 'breaks play',
        where: `${teamLabel} ${vpLabel} screen:${screenId} (${navItem.label})`,
        summary: `Screen stayed empty (textLen=${lay.textLen}, visibleChildren=${lay.visibleChildren}, mainH=${lay.mainHeight})`,
        repro: `New career (${teamLabel}) at ${vpLabel} -> click "${navItem.label}".`,
        shotTag: `empty_${vpLabel}_${screenId}`,
      });
    }
    if (lay.docOverflowPx > 2 || lay.clipped.length > 0) {
      await log.addBug(page, {
        id: `OVERFLOW-${teamLabel}-${vpLabel}-${screenId}`,
        severity: lay.docOverflowPx > 24 || lay.clipped.length >= 3 ? 'wrong result' : 'cosmetic',
        where: `${teamLabel} ${vpLabel} screen:${screenId} (${navItem.label})`,
        summary: `Horizontal overflow/clipping (docOverflow=${lay.docOverflowPx}px, clipped=${JSON.stringify(lay.clipped.slice(0, 3))})`,
        repro: `Open "${navItem.label}" (${screenId}) at ${vpLabel}.`,
        shotTag: `overflow_${vpLabel}_${screenId}`,
      });
    }

    // Visit EVERY tab on the screen
    const tabs = await page.evaluate(() => {
      const els = [...document.querySelectorAll('#main .tabs button, #main [role="tab"], #main .livery-sw-main button')];
      return els
        .filter((b) => {
          const s = getComputedStyle(b);
          return !b.disabled && s.display !== 'none' && s.visibility !== 'hidden';
        })
        .map((b, i) => ({ idx: i, txt: (b.textContent || '').trim() }));
    });

    for (let ti = 0; ti < tabs.length; ti++) {
      const tabLabel = tabs[ti].txt;
      const beforeTab = await page.evaluate(() => {
        const m = document.querySelector('#main');
        return { htmlLen: m ? m.innerHTML.length : 0, text: (m?.innerText || '').slice(0, 600) };
      });
      const tabMark = col.snapshotCounts();
      await popRejections(page);

      const clickedTab = await page.evaluate((idx) => {
        const els = [...document.querySelectorAll('#main .tabs button, #main [role="tab"], #main .livery-sw-main button')]
          .filter((b) => { const s = getComputedStyle(b); return !b.disabled && s.display !== 'none' && s.visibility !== 'hidden'; });
        const b = els[idx];
        if (!b) return null;
        const wasOn = b.classList.contains('on') || b.getAttribute('aria-selected') === 'true';
        b.click();
        return { wasOn, txt: (b.textContent || '').trim() };
      }, ti);
      if (clickedTab) totalTabsClicked++;
      await page.waitForTimeout(220);

      const tabLay = await checkLayoutAndEmpty(page);
      if (tabLay.textLen < 20 || tabLay.visibleChildren === 0) {
        await log.addBug(page, {
          id: `EMPTY-TAB-${teamLabel}-${vpLabel}-${screenId}-${ti}`,
          severity: 'breaks play',
          where: `${teamLabel} ${vpLabel} ${screenId} tab:"${tabLabel}"`,
          summary: `Tab "${tabLabel}" rendered empty`,
          repro: `Open ${screenId} at ${vpLabel} -> click tab "${tabLabel}".`,
          shotTag: `empty_tab_${vpLabel}_${screenId}_${ti}`,
        });
      }
      if (tabLay.docOverflowPx > 2) {
        await log.addBug(page, {
          id: `OVERFLOW-TAB-${teamLabel}-${vpLabel}-${screenId}-${ti}`,
          severity: tabLay.docOverflowPx > 24 ? 'wrong result' : 'cosmetic',
          where: `${teamLabel} ${vpLabel} ${screenId} tab:"${tabLabel}"`,
          summary: `Tab "${tabLabel}" causes ${tabLay.docOverflowPx}px horizontal overflow`,
          repro: `Open ${screenId} at ${vpLabel} -> click tab "${tabLabel}".`,
          shotTag: `overflow_tab_${vpLabel}_${screenId}_${ti}`,
        });
      }
      const tabDiff = col.diffSince(tabMark);
      const tabRej = await popRejections(page);
      if (col.hasNew(tabDiff) || tabRej.length) {
        await log.addBug(page, {
          id: `ERR-TAB-${teamLabel}-${vpLabel}-${screenId}-${ti}`,
          severity: 'breaks play',
          where: `${teamLabel} ${vpLabel} ${screenId} tab:"${tabLabel}"`,
          summary: `Console/page error clicking tab "${tabLabel}"`,
          repro: `Open ${screenId} at ${vpLabel} -> click tab "${tabLabel}".`,
          consoleText: [col.formatDiff(tabDiff), ...tabRej.map((r) => `rejection: ${r}`)].filter(Boolean).join(' || '),
          shotTag: `err_tab_${vpLabel}_${screenId}_${ti}`,
        });
      }
      void clickedTab; void beforeTab;
    }

    // Click EVERY safe primary button on the screen once (1366x768 pass) to catch dead buttons / crashes
    if (clickPrimary) {
      const primaries = await page.evaluate(() => {
        const btns = [...document.querySelectorAll('#main button.btn-primary, #main button.btn-team, #main button.primary, #main .page-actions button, #main .card button.btn-primary')];
        return btns
          .filter((b) => {
            const s = getComputedStyle(b);
            const r = b.getBoundingClientRect();
            return !b.disabled && s.display !== 'none' && s.visibility !== 'hidden' && r.width > 4 && r.height > 4;
          })
          .map((b, i) => ({ idx: i, txt: (b.textContent || '').trim() }));
      });

      const testedLabels = new Set();
      for (const p of primaries) {
        if (!p.txt || testedLabels.has(p.txt) || DANGEROUS_BTN_RE.test(p.txt)) continue;
        testedLabels.add(p.txt);
        const btnMark = col.snapshotCounts();
        await popRejections(page);

        const before = await page.evaluate(() => ({
          screen: window.__shell?.screen || '',
          mainLen: (document.querySelector('#main')?.innerHTML || '').length,
          mainTxt: (document.querySelector('#main')?.innerText || '').slice(0, 800),
          overlayLen: (document.querySelector('#overlay')?.innerHTML || '').length,
          toasts: (document.querySelector('#toasts, .toasts')?.innerText || ''),
          cash: window.__game?.state?.cash ?? null,
          day: window.__game?.state?.day ?? null,
        }));

        const clicked = await page.evaluate((targetTxt) => {
          const btns = [...document.querySelectorAll('#main button.btn-primary, #main button.btn-team, #main button.primary, #main .page-actions button, #main .card button.btn-primary')];
          const b = btns.find((el) => {
            const s = getComputedStyle(el);
            const r = el.getBoundingClientRect();
            return !el.disabled && s.display !== 'none' && s.visibility !== 'hidden' && r.width > 4 && (el.textContent || '').trim() === targetTxt;
          });
          if (!b) return false;
          b.click();
          return true;
        }, p.txt);

        if (!clicked) continue;
        totalBtnsClicked++;
        await page.waitForTimeout(300);

        const after = await page.evaluate(() => ({
          screen: window.__shell?.screen || '',
          mainLen: (document.querySelector('#main')?.innerHTML || '').length,
          mainTxt: (document.querySelector('#main')?.innerText || '').slice(0, 800),
          overlayLen: (document.querySelector('#overlay')?.innerHTML || '').length,
          toasts: (document.querySelector('#toasts, .toasts')?.innerText || ''),
          cash: window.__game?.state?.cash ?? null,
          day: window.__game?.state?.day ?? null,
          inSession: !!window.__fm,
        }));

        const btnDiff = col.diffSince(btnMark);
        const btnRej = await popRejections(page);
        if (col.hasNew(btnDiff) || btnRej.length) {
          await log.addBug(page, {
            id: `ERR-BTN-${teamLabel}-${screenId}-${p.txt.slice(0, 16)}`,
            severity: 'breaks play',
            where: `${teamLabel} ${vpLabel} ${screenId} btn:"${p.txt}"`,
            summary: `Error triggered by clicking primary button "${p.txt}"`,
            repro: `Open ${screenId} -> click "${p.txt}".`,
            consoleText: [col.formatDiff(btnDiff), ...btnRej.map((r) => `rejection: ${r}`)].filter(Boolean).join(' || '),
            shotTag: `err_btn_${screenId}`,
          });
        }

        const changed = (
          after.screen !== before.screen ||
          after.mainLen !== before.mainLen ||
          after.mainTxt !== before.mainTxt ||
          after.overlayLen !== before.overlayLen ||
          after.toasts !== before.toasts ||
          after.cash !== before.cash ||
          after.day !== before.day ||
          after.inSession
        );
        if (!changed) {
          await log.addBug(page, {
            id: `DEAD-BTN-${teamLabel}-${screenId}-${p.txt.slice(0, 16)}`,
            severity: 'wrong result',
            where: `${teamLabel} ${vpLabel} ${screenId} btn:"${p.txt}"`,
            summary: `Primary button "${p.txt}" appeared dead (no DOM, modal, toast, screen, or state change)`,
            repro: `Open ${screenId} -> click "${p.txt}".`,
            shotTag: `dead_btn_${screenId}`,
          });
        }

        // Clean up any modal or navigated screen before testing next button
        await dismissOpenOverlays(page);
        if (after.inSession) {
          // If a button unexpectedly launched a session, abandon cleanly
          await page.evaluate(() => { if (window.__fm?.api?.quit) window.__fm.api.quit(); }).catch(() => {});
          await page.waitForTimeout(300);
        }
        const curScr = await page.evaluate(() => window.__shell?.screen || '');
        if (curScr !== screenId) {
          await page.evaluate((id) => { window.__shell?.nav?.(id); }, screenId);
          await page.waitForTimeout(250);
        }
      }
    }

    const diff = col.diffSince(mark);
    const rejs = await popRejections(page);
    if (col.hasNew(diff) || rejs.length) {
      await log.addBug(page, {
        id: `ERR-SCR-${teamLabel}-${vpLabel}-${screenId}`,
        severity: 'breaks play',
        where: `${teamLabel} ${vpLabel} screen:${screenId}`,
        summary: `Errors while visiting ${navItem.label} (${screenId})`,
        repro: `Open ${navItem.label} (${screenId}) at ${vpLabel}.`,
        consoleText: [col.formatDiff(diff), ...rejs.map((r) => `rejection: ${r}`)].filter(Boolean).join(' || '),
        shotTag: `err_scr_${vpLabel}_${screenId}`,
      });
    }
  }
  log.addCheck(`${teamLabel}:${vpLabel}:sweep_totals`, true, `screens=${screens.length} tabsClicked=${totalTabsClicked} primaryBtnsClicked=${totalBtnsClicked}`);
}

async function runBatchUI(browser, baseUrl) {
  const log = createBugLog('ui');

  // 1. Career #1 (McLaren) at 1366x768 -> full nav + tabs + primary buttons; then 390x844 full nav + tabs
  {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    await injectRejectionTrap(page);
    const col = attachCollectors(page);
    try {
      const c1 = await createCareerViaUI(page, baseUrl, {
        managerName: 'Alex Mercer',
        teamNameRegex: /McLaren/i,
        careerName: 'Sweep McLaren',
      });
      log.addCheck('ui:career1_mclaren_created', c1.teamId === 'mclaren', JSON.stringify(c1));
      await sweepViewportScreens(page, log, col, { vpLabel: '1366x768', teamLabel: 'mclaren', clickPrimary: true });

      // Mobile portrait 390x844
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(300);
      await sweepViewportScreens(page, log, col, { vpLabel: '390x844', teamLabel: 'mclaren', clickPrimary: false });
    } finally {
      await ctx.close();
    }
  }

  // 2. Career #2 (Williams) + Sprint weekend round (weekend.json Silverstone sprint) at 1366x768 & 390x844
  {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    await injectRejectionTrap(page);
    const col = attachCollectors(page);
    try {
      const c2 = await createCareerViaUI(page, baseUrl, {
        managerName: 'Elena Vance',
        teamNameRegex: /Williams/i,
        careerName: 'Sweep Williams',
      });
      log.addCheck('ui:career2_williams_created', c2.teamId === 'williams', JSON.stringify(c2));
      // Spot-check key screens on Williams (Hub, Livery, Drivers, Car Dev, Weekend/Calendar)
      await sweepViewportScreens(page, log, col, { vpLabel: '1366x768', teamLabel: 'williams', clickPrimary: false });

      // Sprint weekend round check (weekend.json = Silverstone sprint weekend with all 5 sessions!)
      const wk = await loadFixture(page, baseUrl, 'weekend.json', { driveMode: false });
      log.addCheck('ui:sprint_weekend_loaded', wk.sprint || wk.sessions.some((s) => /sprint/i.test(s)), JSON.stringify(wk));
      await page.evaluate(() => { window.__shell.nav('weekend'); });
      await page.waitForTimeout(350);
      for (const [w, h, tag] of [[1366, 768, '1366x768'], [390, 844, '390x844']]) {
        await page.setViewportSize({ width: w, height: h });
        await page.waitForTimeout(250);
        const lay = await checkLayoutAndEmpty(page);
        if (lay.docOverflowPx > 2 || lay.clipped.length > 0 || lay.textLen < 30) {
          await log.addBug(page, {
            id: `SPRINT-WK-${tag}`,
            severity: lay.textLen < 30 ? 'breaks play' : 'cosmetic',
            where: `sprint-weekend ${tag}`,
            summary: `Sprint weekend screen issue (overflow=${lay.docOverflowPx}px, clipped=${lay.clipped.length}, textLen=${lay.textLen})`,
            repro: `Load sprint weekend (Silverstone) at ${tag} -> open Weekend screen.`,
            shotTag: `sprint_wk_${tag}`,
          });
        }
      }
      const d = col.diffSince({ ce: 0, pe: 0, fr: 0 });
      const rejs = await popRejections(page);
      if (col.hasNew(d) || rejs.length) {
        await log.addBug(page, {
          id: 'ERR-WILLIAMS-SPRINT',
          severity: 'breaks play',
          where: 'williams / sprint-weekend',
          summary: 'Console/page errors during Career #2 / sprint weekend check',
          repro: 'New career Williams -> visit nav screens -> load Sprint weekend.',
          consoleText: [col.formatDiff(d), ...rejs].filter(Boolean).join(' || '),
          shotTag: 'err_williams_sprint',
        });
      }
    } finally {
      await ctx.close();
    }
  }

  return log;
}

// =============================================================================
// BATCH 2: Watch Mode (Practice, Sprint Quali, Sprint, Quali, Race) — REAL TIME
// =============================================================================

async function setWatchSpeed(page, spd) {
  await page.evaluate((s) => {
    const btn = document.querySelector(`.rc-speeds button[data-s="${s}"]`);
    if (btn && !btn.disabled) btn.click();
    else if (window.__fm?.api?.setSpeed) window.__fm.api.setSpeed(s);
  }, spd);
}

async function runWatchSessionToEnd(page, log, col, { sessionLabel, sessionRegex, isRace = false, doPitStop = false, finishVia16x = true, maxWaitSec = 260 }) {
  const mark = col.snapshotCounts();
  await popRejections(page);

  // Navigate to Weekend & launch session via real UI Watch button
  await page.evaluate(() => { window.__shell.nav('weekend'); });
  await page.waitForSelector('.wk-head, .wk-act, .page', { timeout: 15000 });
  await page.waitForTimeout(250);

  const clicked = await page.evaluate((reSrc) => {
    const re = new RegExp(reSrc, 'i');
    const items = [...document.querySelectorAll('.wk-ses, .wk-item')];
    for (const el of items) {
      if (re.test((el.textContent || '').trim())) { el.click(); break; }
    }
    const btns = [...document.querySelectorAll('button')];
    const play = btns.find((b) => !b.disabled && /^(Watch|Play|Watch race|Play live|Start|Open session)/i.test((b.textContent || '').trim()));
    if (play) { play.click(); return (play.textContent || '').trim(); }
    return null;
  }, sessionRegex.source);

  if (!clicked) {
    await log.addBug(page, {
      id: `WATCH-LAUNCH-${sessionLabel}`,
      severity: 'breaks play',
      where: `watch:${sessionLabel}`,
      summary: `Could not launch ${sessionLabel} from Weekend screen`,
      repro: `Weekend screen -> select ${sessionLabel} -> click Watch.`,
      shotTag: `watch_launch_fail_${sessionLabel}`,
    });
    return false;
  }

  await page.waitForFunction(() => !!(window.__fm && window.__fm.mode === 'watch' && window.__fm.ready && window.__fm.view && window.__fm.race), { timeout: 60000 });
  await page.waitForSelector('.rc-root', { timeout: 15000 });
  await page.waitForTimeout(300);

  // Verify real-time mode (ZERO advanceTime)
  const initInfo = await page.evaluate(() => ({
    manual: !!window.__fm.manual,
    waiting: !!window.__fm.waiting,
    phase: window.__fm.race.snapshot().phase,
    type: window.__fm.race.snapshot().type,
    totalLaps: window.__fm.race.snapshot().totalLaps,
  }));

  // Click Start race if waiting on grid
  if (initInfo.waiting) {
    await page.evaluate(() => {
      const go = document.querySelector('.rc-grid-go');
      if (go) go.click();
      else if (window.__fm?.api?.start) window.__fm.api.start();
    });
    await page.waitForFunction(() => {
      const s = window.__fm?.race?.snapshot?.();
      return s && !window.__fm.waiting && (s.phase === 'racing' || s.t > 1);
    }, { timeout: 25000 });
  } else {
    // Timed session (Practice / Quali / Sprint Quali): send BOTH player cars out via UI button (only when label is "Send out"!)
    await page.evaluate(() => {
      for (const b of document.querySelectorAll('.rc-q-go')) {
        if (!b.disabled && /^Send out$/i.test((b.querySelector('b')?.textContent || '').trim())) b.click();
      }
    });
  }

  // Real-time 1x observation (~6 seconds wall time)
  await setWatchSpeed(page, 1);
  const t1Start = await page.evaluate(() => window.__fm.race.snapshot().t);
  await page.waitForTimeout(6000);
  const t1End = await page.evaluate(() => ({
    t: window.__fm.race.snapshot().t,
    speed: window.__fm.speed,
    manual: !!window.__fm.manual,
  }));
  if (t1End.t <= t1Start + 1.0 || t1End.manual) {
    await log.addBug(page, {
      id: `WATCH-1X-STALL-${sessionLabel}`,
      severity: 'breaks play',
      where: `watch:${sessionLabel}@1x`,
      summary: `Watch 1x did not advance cleanly (dt=${(t1End.t - t1Start).toFixed(2)}s, manual=${t1End.manual})`,
      repro: `Launch ${sessionLabel} in Watch mode at 1x and let run 6s.`,
      shotTag: `watch_1x_stall_${sessionLabel}`,
    });
  }

  // Real-time 4x observation (~8 seconds wall time)
  await setWatchSpeed(page, 4);
  const t4Start = await page.evaluate(() => window.__fm.race.snapshot().t);
  await page.waitForTimeout(8000);
  const t4End = await page.evaluate(() => ({
    t: window.__fm.race.snapshot().t,
    speed: window.__fm.speed,
  }));
  if (t4End.t <= t4Start + 10.0) {
    await log.addBug(page, {
      id: `WATCH-4X-STALL-${sessionLabel}`,
      severity: 'wrong result',
      where: `watch:${sessionLabel}@4x`,
      summary: `Watch 4x progressed slowly (sim dt=${(t4End.t - t4Start).toFixed(1)}s over 8s wall)`,
      repro: `In ${sessionLabel}, switch to 4x and wait 8s.`,
      shotTag: `watch_4x_stall_${sessionLabel}`,
    });
  }

  // Trigger a pit stop on player car 1 if requested (Sprint / Race)
  let pitRequested = false;
  let pitCompleted = false;
  let pitDriverId = null;
  let pitStartCompound = null;
  let pitEndCompound = null;
  if (doPitStop && isRace) {
    const pitCmd = await page.evaluate(() => {
      const fm = window.__fm;
      const snap = fm.race.snapshot();
      const p1 = (snap.cars || []).find((c) => c.isPlayer && !c.out);
      if (!p1) return null;
      const nextComp = p1.tyre?.compound === 'M' ? 'S' : (p1.tyre?.compound === 'S' ? 'M' : 'M');
      const r = fm.api.command({ type: 'box', driverId: p1.driverId, compound: nextComp, when: 'now' });
      return { driverId: p1.driverId, startComp: p1.tyre?.compound, wantComp: nextComp, res: r };
    });
    pitRequested = !!(pitCmd && pitCmd.driverId);
    pitDriverId = pitCmd?.driverId || null;
    pitStartCompound = pitCmd?.startComp || null;
  }

  // Run at 16x (or 4x while waiting for pit stop if doPitStop) to the chequered flag, handling quali segment cards along the way
  if (finishVia16x && !(doPitStop && isRace && pitRequested)) await setWatchSpeed(page, 16);
  const loopStart = Date.now();
  let scSeen = false;
  let rainSeen = false;
  let segmentsAdvanced = 0;
  let finished = false;
  let pitShotSaved = false;
  let switched16x = !(doPitStop && isRace && pitRequested);

  while ((Date.now() - loopStart) / 1000 < maxWaitSec) {
    const st = await page.evaluate((pId) => {
      const fm = window.__fm;
      if (!fm || !fm.race) return { gone: true };
      const snap = fm.race.snapshot();
      const pCar = pId ? (snap.cars || []).find((c) => c.driverId === pId) : null;
      const segBtn = document.querySelector('.rc-segcard button');
      const resBtn = document.querySelector('.rc-results .rc-res-foot button');
      // Re-send cars in timed sessions ONLY when in garage ("Send out") with plenty of clock left
      if (snap.session && (snap.type === 'quali' || snap.type === 'sprintQuali') && !snap.session.between && snap.session.clock > 240) {
        for (const b of document.querySelectorAll('.rc-q-go')) {
          if (!b.disabled && !b.hidden && /^Send out$/i.test((b.querySelector('b')?.textContent || '').trim())) b.click();
        }
      }
      return {
        phase: snap.phase,
        flag: snap.flag,
        t: snap.t,
        lap: snap.lap,
        totalLaps: snap.totalLaps,
        segment: snap.session?.segment || '',
        clock: snap.session?.clock ?? null,
        between: !!snap.session?.between,
        hasSegBtn: !!(segBtn && !segBtn.disabled),
        hasResBtn: !!(resBtn && !resBtn.disabled),
        sc: !!(snap.sc || snap.flag === 'sc' || snap.flag === 'vsc'),
        rain: (snap.weather?.rain || 0) > 0.05 || (snap.weather?.wetness || 0) > 0.1,
        pStops: pCar ? pCar.stops : 0,
        pComp: pCar ? pCar.tyre?.compound : null,
        pInPit: !!(pCar && (pCar.inPit || pCar.pitPhase || (pCar.pit && pCar.pit !== 'none'))),
      };
    }, pitDriverId);

    if (st.gone) break;
    if (st.sc) scSeen = true;
    if (st.rain) rainSeen = true;
    if (pitRequested && st.pInPit && !pitShotSaved) {
      // Switch briefly to pit camera to visually capture pit crew / pit stop!
      await page.evaluate(() => {
        const b = document.querySelector('.rc-cams button[data-cam="pit"]');
        if (b && !b.disabled) b.click();
      }).catch(() => {});
      await page.waitForTimeout(250);
      await log.saveJpeg(page, `watch_pit_${sessionLabel}`);
      pitShotSaved = true;
    }
    if (pitRequested && st.pStops >= 1) {
      pitCompleted = true;
      pitEndCompound = st.pComp;
    }
    if (!switched16x && finishVia16x && (pitCompleted || (Date.now() - loopStart) / 1000 > 45)) {
      await setWatchSpeed(page, 16);
      switched16x = true;
    }

    if (st.hasSegBtn) {
      await page.locator('.rc-segcard button').first().click();
      segmentsAdvanced++;
      await page.waitForTimeout(400);
      if (finishVia16x) await setWatchSpeed(page, 16);
      continue;
    }

    if (st.hasResBtn) {
      finished = true;
      break;
    }

    await page.waitForTimeout(800);
  }

  if (!finished) {
    const diffEarly = col.diffSince(mark);
    const rejsEarly = await popRejections(page);
    const toasts = await page.evaluate(() => [...document.querySelectorAll('.toast')].map((t) => (t.textContent || '').trim()).join(' | ')).catch(() => '');
    await log.addBug(page, {
      id: `WATCH-NO-FINISH-${sessionLabel}`,
      severity: 'breaks play',
      where: `watch:${sessionLabel}`,
      summary: `Session exited early or did not reach Results overlay within ${maxWaitSec}s real time${toasts ? ` (toast: ${toasts})` : ''}`,
      repro: `Run ${sessionLabel} in Watch mode at 1x/4x/16x to end.`,
      consoleText: [col.formatDiff(diffEarly), ...rejsEarly.map((r) => `rejection: ${r}`)].filter(Boolean).join(' || '),
      shotTag: `watch_timeout_${sessionLabel}`,
    });
    return false;
  }

  // Verify Results overlay has rows & click Continue
  const resInfo = await page.evaluate(() => {
    const rows = document.querySelectorAll('.rc-results tbody tr').length;
    const txt = (document.querySelector('.rc-results')?.innerText || '').trim();
    return { rows, txtLen: txt.length };
  });
  if (resInfo.rows < 10 && resInfo.txtLen < 80) {
    await log.addBug(page, {
      id: `WATCH-EMPTY-RES-${sessionLabel}`,
      severity: 'wrong result',
      where: `watch:${sessionLabel}:results`,
      summary: `Results overlay looked empty (rows=${resInfo.rows}, txtLen=${resInfo.txtLen})`,
      repro: `Finish ${sessionLabel} in Watch mode and inspect Results card.`,
      shotTag: `watch_empty_res_${sessionLabel}`,
    });
  }

  if (doPitStop && isRace && !pitCompleted) {
    await log.addBug(page, {
      id: `WATCH-PIT-MISS-${sessionLabel}`,
      severity: 'wrong result',
      where: `watch:${sessionLabel}:pitstop`,
      summary: `Requested pit stop for ${pitDriverId} (${pitStartCompound}) did not complete before finish`,
      repro: `In ${sessionLabel}, call box now for player car 1 and run to finish.`,
      shotTag: `watch_pit_miss_${sessionLabel}`,
    });
  }

  await page.locator('.rc-res-foot button').first().click();
  await page.waitForFunction(() => !window.__fm && !!window.__shell?.screen, { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(400);

  const afterScr = await page.evaluate(() => ({
    screen: window.__shell?.screen || '',
    inSession: !!window.__fm,
    sessions: window.__game?.state?.weekend?.sessions?.map((s) => `${s.id}:${s.status}`) || [],
  }));
  if (afterScr.inSession) {
    await log.addBug(page, {
      id: `WATCH-CONTINUE-STUCK-${sessionLabel}`,
      severity: 'breaks play',
      where: `watch:${sessionLabel}:continue`,
      summary: `Clicking Continue on Results overlay did not exit session`,
      repro: `Finish ${sessionLabel} -> click Continue on Results.`,
      shotTag: `watch_continue_stuck_${sessionLabel}`,
    });
  }

  const diff = col.diffSince(mark);
  const rejs = await popRejections(page);
  if (col.hasNew(diff) || rejs.length) {
    await log.addBug(page, {
      id: `WATCH-ERR-${sessionLabel}`,
      severity: 'breaks play',
      where: `watch:${sessionLabel}`,
      summary: `Console/page errors during watched ${sessionLabel}`,
      repro: `Run watched ${sessionLabel} at 1x/4x/16x -> Results -> Continue.`,
      consoleText: [col.formatDiff(diff), ...rejs.map((r) => `rejection: ${r}`)].filter(Boolean).join(' || '),
      shotTag: `watch_err_${sessionLabel}`,
    });
  }

  log.addCheck(
    `watch:${sessionLabel}`,
    finished && !afterScr.inSession && (!doPitStop || !isRace || pitCompleted),
    `pit=${pitCompleted ? `${pitStartCompound}->${pitEndCompound}` : (doPitStop ? 'MISS' : 'n/a')} sc=${scSeen} rain=${rainSeen} segs=${segmentsAdvanced} after=${afterScr.screen}`
  );
  return true;
}

async function simNextSession(page) {
  const beforeReady = await page.evaluate(() => (window.__game?.state?.weekend?.sessions || []).find((s) => s.status === 'ready')?.id || '');
  await page.evaluate(() => {
    const sim = [...document.querySelectorAll('button')].find((b) => !b.disabled && /^(Sim|Simulate)$/i.test((b.textContent || '').trim()));
    if (sim) sim.click();
  });
  await page.waitForFunction((prev) => {
    const cur = (window.__game?.state?.weekend?.sessions || []).find((s) => s.status === 'ready')?.id || '';
    const veil = document.querySelector('.wk-veil');
    return cur !== prev && !veil;
  }, beforeReady, { timeout: 15000 });
  await page.waitForTimeout(250);
}

async function runBatchWatch(browser, baseUrl, subBatch) {
  const log = createBugLog(subBatch);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await injectRejectionTrap(page);
  const col = attachCollectors(page);

  try {
    if (subBatch === 'watch-prac-sq') {
      await loadFixture(page, baseUrl, 'weekend.json', { driveMode: false });
      await runWatchSessionToEnd(page, log, col, { sessionLabel: 'practice', sessionRegex: /^Practice\b/i, isRace: false, maxWaitSec: 280 });
      await runWatchSessionToEnd(page, log, col, { sessionLabel: 'sprintQuali', sessionRegex: /^Sprint\s*Qual/i, isRace: false, maxWaitSec: 240 });
    } else if (subBatch === 'watch-sq') {
      await loadFixture(page, baseUrl, 'weekend.json', { driveMode: false });
      await page.evaluate(() => { window.__shell.nav('weekend'); });
      await page.waitForTimeout(300);
      await simNextSession(page);
      await runWatchSessionToEnd(page, log, col, { sessionLabel: 'sprintQuali', sessionRegex: /^Sprint\s*Qual/i, isRace: false, maxWaitSec: 240 });
    } else if (subBatch === 'watch-spr-quali') {
      await loadFixture(page, baseUrl, 'weekend.json', { driveMode: false });
      await page.evaluate(() => { window.__shell.nav('weekend'); });
      await page.waitForTimeout(300);
      await simNextSession(page); // Practice
      await simNextSession(page); // Sprint Quali
      await runWatchSessionToEnd(page, log, col, { sessionLabel: 'sprint', sessionRegex: /^Sprint$/i, isRace: true, doPitStop: true, maxWaitSec: 220 });
      await runWatchSessionToEnd(page, log, col, { sessionLabel: 'quali', sessionRegex: /^Qualifying\b/i, isRace: false, maxWaitSec: 260 });
    } else if (subBatch === 'watch-race') {
      // mixed-weekend-race.json has weather transitions (rain/clearing!) and race:ready at 25% length (~14 laps)
      await loadFixture(page, baseUrl, 'mixed-weekend-race.json', { driveMode: false, dryWeather: false });
      await runWatchSessionToEnd(page, log, col, { sessionLabel: 'race_mixed', sessionRegex: /^Race\b/i, isRace: true, doPitStop: true, maxWaitSec: 280 });
    }
  } finally {
    await ctx.close();
  }
  return log;
}

// =============================================================================
// BATCH 3: Drive Mode (Sprint Quali, Sprint, Quali, Race) — REAL TIME
// =============================================================================

async function runDriveOneSession(page, log, col, { sessionLabel, sessionRegex, isRace = false }) {
  const mark = col.snapshotCounts();
  await popRejections(page);

  await page.evaluate(() => { window.__shell.nav('weekend'); });
  await page.waitForSelector('.wk-head, .wk-act, .page', { timeout: 15000 });
  await page.waitForTimeout(250);

  // Select target session if multiple buttons exist, pick Drive toggle, click Drive
  const launched = await page.evaluate((reSrc) => {
    const r = new RegExp(reSrc, 'i');
    const items = [...document.querySelectorAll('.wk-ses, .wk-item')];
    for (const el of items) if (r.test((el.textContent || '').trim())) { el.click(); break; }
    const choiceDrive = [...document.querySelectorAll('[data-drive-choice="1"] button')].find((b) => /^Drive$/i.test((b.textContent || '').trim()));
    if (choiceDrive) choiceDrive.click();
    return !!choiceDrive;
  }, sessionRegex.source);

  await page.waitForTimeout(200);
  const driveActionBtn = page.locator('.wk-ses-actions button, button').filter({ hasText: /^Drive$/i }).last();
  if (!launched || !(await driveActionBtn.count()) || !(await driveActionBtn.isVisible())) {
    await log.addBug(page, {
      id: `DRIVE-LAUNCH-${sessionLabel}`,
      severity: 'breaks play',
      where: `drive:${sessionLabel}`,
      summary: `Could not launch ${sessionLabel} in Drive mode (choiceFound=${launched})`,
      repro: `Enable Drive sessions yourself in Settings -> Weekend -> select ${sessionLabel} -> click Drive.`,
      shotTag: `drive_launch_fail_${sessionLabel}`,
    });
    return false;
  }
  await driveActionBtn.click();

  await page.waitForFunction(() => !!(window.__fm && window.__fm.mode === 'drive' && window.__fm.ready && window.__fm.view && window.__fm.world), { timeout: 65000 });
  await page.waitForSelector('.rc-root[data-drive="1"]', { timeout: 15000 });
  await page.waitForTimeout(350);

  // Enable autopilot hook and start session (100% real-time, ZERO advanceTime)
  await page.evaluate(() => {
    const fm = window.__fm;
    if (fm.api?.toggleAuto) fm.api.toggleAuto(true);
    const go = document.querySelector('.rc-grid-go');
    if (go) go.click();
    else if (fm.api?.start) fm.api.start();
  });

  // Wait for rolling speed
  await page.waitForFunction(() => {
    const b = window.__fm?.world?.body;
    return !!(b && !window.__fm.waiting && (b.speed || 0) > 12);
  }, { timeout: 30000 });

  // 1. Cycle through EVERY available camera (UI buttons + nextCamera)
  const camReport = await page.evaluate(async () => {
    const fm = window.__fm;
    const view = fm.view;
    const avail = Array.isArray(view.cameras) ? view.cameras.slice() : [];
    const visited = [];
    for (const c of avail) {
      const btn = document.querySelector(`.rc-cams button[data-cam="${c}"]`);
      if (btn && !btn.disabled) btn.click();
      else if (view.setCamera) view.setCamera(c);
      await new Promise((r) => setTimeout(r, 260));
      visited.push({ want: c, got: view.camera, fov: +(view.camera3d?.fov || 0).toFixed(1) });
    }
    // Return to chase for visible driving
    const chaseBtn = document.querySelector('.rc-cams button[data-cam="chase"]');
    if (chaseBtn) chaseBtn.click();
    else if (view.setCamera) view.setCamera('chase');
    return { avail, visited };
  });
  const camFailed = camReport.visited.filter((v) => v.want !== v.got);
  if (camFailed.length > 0 || camReport.avail.length < 3) {
    await log.addBug(page, {
      id: `DRIVE-CAM-${sessionLabel}`,
      severity: 'wrong result',
      where: `drive:${sessionLabel}:cameras`,
      summary: `Camera cycle failed (avail=${JSON.stringify(camReport.avail)}, missed=${JSON.stringify(camFailed)})`,
      repro: `Drive ${sessionLabel} -> cycle through all cameras.`,
      shotTag: `drive_cam_${sessionLabel}`,
    });
  }

  // 2. Test Pause Menu: Esc -> Controls -> Back -> Settings -> Back -> Resume
  await page.keyboard.press('Escape');
  await page.waitForSelector('.rc-pm', { timeout: 8000 }).catch(() => {});
  const pauseCheck = await page.evaluate(async () => {
    const pm = document.querySelector('.rc-pm');
    if (!pm) return { opened: false };
    const pausedWhenOpen = !!window.__fm?.paused;
    const ctl = pm.querySelector('[data-a="controls"]');
    if (ctl) { ctl.click(); await new Promise((r) => setTimeout(r, 120)); }
    const back1 = document.querySelector('.rc-pm [data-a="home"]');
    if (back1) { back1.click(); await new Promise((r) => setTimeout(r, 120)); }
    const setBtn = document.querySelector('.rc-pm [data-a="settings"]');
    if (setBtn) { setBtn.click(); await new Promise((r) => setTimeout(r, 120)); }
    const back2 = document.querySelector('.rc-pm [data-a="home"]');
    if (back2) { back2.click(); await new Promise((r) => setTimeout(r, 120)); }
    const resBtn = document.querySelector('.rc-pm [data-a="resume"]');
    if (resBtn) { resBtn.click(); await new Promise((r) => setTimeout(r, 150)); }
    return { opened: true, pausedWhenOpen, resumedOk: !window.__fm?.paused && !document.querySelector('.rc-pm') };
  });
  if (!pauseCheck.opened || !pauseCheck.pausedWhenOpen || !pauseCheck.resumedOk) {
    await log.addBug(page, {
      id: `DRIVE-PAUSE-${sessionLabel}`,
      severity: 'breaks play',
      where: `drive:${sessionLabel}:pause`,
      summary: `Pause menu malfunction: ${JSON.stringify(pauseCheck)}`,
      repro: `Drive ${sessionLabel} -> Esc -> Controls -> Settings -> Resume.`,
      shotTag: `drive_pause_${sessionLabel}`,
    });
  }

  // 3. Drive 1 real-time lap on autopilot + request & complete pit stop (on race/sprint)
  let pitRequested = false;
  let pitEntered = false;
  let pitCompleted = false;
  let pitShotSaved = false;
  const lapStartState = await page.evaluate(() => {
    const fm = window.__fm;
    const b = fm.world.body;
    const pathLen = fm.world.path?.length || fm.view?.path?.length || 4500;
    return {
      lapsDone: b.lapsDone ?? 0,
      s: b.s ?? 0,
      dist: b.dist ?? 0,
      t: fm.snapshot().t ?? 0,
      pathLen,
    };
  });

  let unwrappedDist = 0;
  let lastS = lapStartState.s;
  const lapDeadline = Date.now() + 210000; // up to 210s real-time for 1 full lap + full pit stop & exit
  let lapDone = false;
  while (Date.now() < lapDeadline) {
    const cur = await page.evaluate(({ isRace, pitRequested, pathLen }) => {
      const fm = window.__fm;
      if (!fm || !fm.world) return { gone: true };
      const b = fm.world.body;
      const snap = fm.snapshot();
      const pit = fm.world.pit;
      const s = b.s ?? 0;
      const frac = ((s % pathLen) + pathLen) % pathLen / pathLen;
      // Request pit once rolling past 15% of the lap so pit.js captures cleanly ahead of pit entry!
      let didReq = pitRequested;
      if (isRace && !pitRequested && frac > 0.15 && frac < 0.82 && !pit?.requested) {
        const curComp = b.tyres?.compound || 'M';
        const nextComp = curComp === 'M' ? 'S' : 'M';
        fm.api.command({ type: 'box', driverId: b.id, compound: nextComp, when: 'now' });
        didReq = true;
      }
      return {
        lap: b.lap ?? snap.lap ?? 0,
        lapsDone: b.lapsDone ?? 0,
        s,
        dist: b.dist ?? 0,
        speed: b.speed ?? 0,
        out: !!b.out,
        manual: !!fm.manual,
        didReq,
        pitReq: !!(pit && pit.requested),
        inPit: !!(pit && pit.active),
        pitPhase: (pit && pit.phase) || '',
        pitStops: b.stops || 0,
        compound: b.tyres?.compound || '',
        hasRes: !!document.querySelector('.rc-res-foot button'),
      };
    }, { isRace, pitRequested, pathLen: lapStartState.pathLen });

    if (cur.gone || cur.hasRes || cur.out) break;
    // Unwrap forward progress around the circuit
    let ds = cur.s - lastS;
    if (ds < -lapStartState.pathLen * 0.5) ds += lapStartState.pathLen;
    if (ds > lapStartState.pathLen * 0.5) ds -= lapStartState.pathLen;
    if (ds > 0 && ds < 400) unwrappedDist += ds;
    lastS = cur.s;

    if (cur.didReq || cur.pitReq) pitRequested = true;
    if (cur.inPit || cur.pitStops >= 1) pitEntered = true;
    if (isRace && cur.inPit && !pitShotSaved && (cur.pitPhase === 'stop' || cur.speed < 2.5)) {
      await log.saveJpeg(page, `drive_pit_${sessionLabel}`);
      pitShotSaved = true;
    }
    if (isRace && pitEntered && !cur.inPit && (cur.pitStops >= 1 || cur.speed > 18)) {
      pitCompleted = true;
    }
    const completedLap = (cur.lapsDone > lapStartState.lapsDone)
      || (cur.dist - lapStartState.dist) >= lapStartState.pathLen * 0.98
      || unwrappedDist >= lapStartState.pathLen * 0.98;
    if (completedLap || (isRace && pitCompleted)) {
      lapDone = true;
      // On race/sprint, stay until full pit stop completes & car exits pit lane (or deadline)
      if (!isRace || pitCompleted) break;
    }
    await page.waitForTimeout(400);
  }
  if (isRace && pitEntered && !pitShotSaved) {
    await log.saveJpeg(page, `drive_pit_${sessionLabel}`);
  }
  if (isRace && !pitCompleted) {
    await log.addBug(page, {
      id: `DRIVE-PIT-${sessionLabel}`,
      severity: 'breaks play',
      where: `drive:${sessionLabel}:pitstop`,
      summary: `Drive pit stop did not complete (req=${pitRequested} entered=${pitEntered} done=${pitCompleted})`,
      repro: `Drive ${sessionLabel} -> request box -> enter pit lane -> complete tyre change and exit.`,
      shotTag: `drive_pit_fail_${sessionLabel}`,
    });
  }

  if (!lapDone) {
    await log.addBug(page, {
      id: `DRIVE-LAP-${sessionLabel}`,
      severity: 'breaks play',
      where: `drive:${sessionLabel}:autopilot_lap`,
      summary: `Autopilot did not complete 1 real-time lap within 165s`,
      repro: `Drive ${sessionLabel} with autopilot ON for 1 full lap.`,
      shotTag: `drive_lap_fail_${sessionLabel}`,
    });
  }
  if (isRace && pitRequested && (!pitEntered || !pitCompleted)) {
    await log.addBug(page, {
      id: `DRIVE-PIT-${sessionLabel}`,
      severity: 'breaks play',
      where: `drive:${sessionLabel}:pit_stop`,
      summary: `Pit stop requested mid-lap did not complete cleanly (entered=${pitEntered}, completed=${pitCompleted})`,
      repro: `Drive ${sessionLabel} -> request box mid-lap -> drive into pit lane -> complete stop & exit.`,
      shotTag: `drive_pit_fail_${sessionLabel}`,
    });
  }

  // 4. Retire/Finish via Pause menu -> Retire from session -> Retire car -> verify Results -> Continue!
  const hasResAlready = await page.locator('.rc-res-foot button').count();
  if (!hasResAlready) {
    await page.keyboard.press('Escape');
    await page.waitForSelector('.rc-pm', { timeout: 8000 });
    await page.locator('.rc-pm [data-a="retire"]').click();
    await page.waitForSelector('.rc-pm [data-a="retire-yes"]', { timeout: 6000 });
    await page.locator('.rc-pm [data-a="retire-yes"]').click();
  }

  // Wait for Results card
  const resOk = await page.waitForSelector('.rc-res-foot button', { timeout: 25000 }).then(() => true).catch(() => false);
  if (!resOk) {
    const diffEarly = col.diffSince(mark);
    const rejsEarly = await popRejections(page);
    const toasts = await page.evaluate(() => [...document.querySelectorAll('.toast')].map((t) => (t.textContent || '').trim()).join(' | ')).catch(() => '');
    await log.addBug(page, {
      id: `DRIVE-NO-RES-${sessionLabel}`,
      severity: 'breaks play',
      where: `drive:${sessionLabel}:results`,
      summary: `Retiring/finishing driven ${sessionLabel} did not show Results card${toasts ? ` (toast: ${toasts})` : ''}`,
      repro: `Drive ${sessionLabel} -> Pause -> Retire from session -> Retire car.`,
      consoleText: [col.formatDiff(diffEarly), ...rejsEarly.map((r) => `rejection: ${r}`)].filter(Boolean).join(' || '),
      shotTag: `drive_no_res_${sessionLabel}`,
    });
    return false;
  }

  await page.locator('.rc-res-foot button').first().click();
  await page.waitForFunction(() => !window.__fm && !!window.__shell?.screen, { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(400);

  const after = await page.evaluate(() => ({ inSession: !!window.__fm, screen: window.__shell?.screen || '' }));
  if (after.inSession) {
    await log.addBug(page, {
      id: `DRIVE-CONTINUE-STUCK-${sessionLabel}`,
      severity: 'breaks play',
      where: `drive:${sessionLabel}:continue`,
      summary: `Continue button on Drive ${sessionLabel} Results did not return to career shell`,
      repro: `Drive ${sessionLabel} -> Retire -> Results -> click Continue.`,
      shotTag: `drive_continue_${sessionLabel}`,
    });
  }

  const diff = col.diffSince(mark);
  const rejs = await popRejections(page);
  if (col.hasNew(diff) || rejs.length) {
    await log.addBug(page, {
      id: `DRIVE-ERR-${sessionLabel}`,
      severity: 'breaks play',
      where: `drive:${sessionLabel}`,
      summary: `Console/page errors during Drive ${sessionLabel}`,
      repro: `Drive ${sessionLabel}: start, 1 lap autopilot, pause, camera cycle, pit entry, retire, results.`,
      consoleText: [col.formatDiff(diff), ...rejs.map((r) => `rejection: ${r}`)].filter(Boolean).join(' || '),
      shotTag: `drive_err_${sessionLabel}`,
    });
  }

  log.addCheck(
    `drive:${sessionLabel}`,
    lapDone && resOk && !after.inSession && camFailed.length === 0 && pauseCheck.resumedOk && (!isRace || pitCompleted),
    `lap=${lapDone} cams=${camReport.visited.length} pause=${pauseCheck.resumedOk} pitReq=${pitRequested} pitIn=${pitEntered} pitDone=${pitCompleted} after=${after.screen}`
  );
  return true;
}

async function runBatchDrive(browser, baseUrl, subBatch = 'drive') {
  const log = createBugLog(subBatch);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await injectRejectionTrap(page);
  const col = attachCollectors(page);

  try {
    // Verify & exercise Drive sessions yourself toggle via Settings UI (read state first; default is now ON)
    await loadFixture(page, baseUrl, 'weekend.json', { dryWeather: true });
    await page.evaluate(() => { window.__shell.nav('settings'); });
    await page.waitForTimeout(300);
    const driveBefore = await page.evaluate(() => !!window.__game.state.settings.driveMode);
    const driveToggle = page.locator('#main .toggle, #main [role="switch"], #main label').filter({ hasText: /Drive sessions yourself/i }).first();
    await driveToggle.waitFor({ state: 'visible', timeout: 10000 });
    if (!driveBefore) {
      await driveToggle.click();
      await page.waitForTimeout(200);
    } else {
      // Exercise toggle OFF -> ON so the control is verified without leaving driveMode disabled
      await driveToggle.click();
      await page.waitForTimeout(180);
      await driveToggle.click();
      await page.waitForTimeout(200);
    }
    const driveOn = await page.evaluate(() => !!window.__game.state.settings.driveMode);
    log.addCheck('drive:settings_toggle_on', driveOn, `before=${driveBefore} after=${driveOn}`);

    // Sim Practice (no Drive option yet) so Sprint Qualifying is ready!
    await page.evaluate(() => { window.__shell.nav('weekend'); });
    await page.waitForTimeout(300);
    await simNextSession(page);

    if (subBatch === 'drive' || subBatch === 'drive-sq-spr') {
      await runDriveOneSession(page, log, col, { sessionLabel: 'sprintQuali', sessionRegex: /^Sprint\s*Qual/i, isRace: false });
      await runDriveOneSession(page, log, col, { sessionLabel: 'sprint', sessionRegex: /^Sprint$/i, isRace: true });
    }
    if (subBatch === 'drive-q-race') {
      // Sim Sprint Quali & Sprint to reach Quali & Race directly
      await simNextSession(page); // Sprint Quali
      await simNextSession(page); // Sprint
      await runDriveOneSession(page, log, col, { sessionLabel: 'quali', sessionRegex: /^Qualifying\b/i, isRace: false });
      await runDriveOneSession(page, log, col, { sessionLabel: 'race', sessionRegex: /^Race\b/i, isRace: true });
    } else if (subBatch === 'drive') {
      await runDriveOneSession(page, log, col, { sessionLabel: 'quali', sessionRegex: /^Qualifying\b/i, isRace: false });
      await runDriveOneSession(page, log, col, { sessionLabel: 'race', sessionRegex: /^Race\b/i, isRace: true });
    }
  } finally {
    await ctx.close();
  }
  return log;
}

// =============================================================================
// BATCH 4: Save/Reload Mid-Weekend, 2nd Slot, Delete Slot, Download/Upload
// =============================================================================

async function runBatchSaves(browser, baseUrl) {
  const log = createBugLog('saves');
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1, acceptDownloads: true });
  const page = await ctx.newPage();
  await injectRejectionTrap(page);
  const col = attachCollectors(page);
  const dlDir = path.join(OUT_ROOT, 'saves');
  fs.mkdirSync(dlDir, { recursive: true });

  try {
    // 1. Load mid-weekend career (weekend.json), simulate Practice so weekend is mid-progress, Save now, RELOAD!
    await loadFixture(page, baseUrl, 'weekend.json', { driveMode: false });
    await page.evaluate(() => {
      window.__game.state.settings.autosave = true;
      window.__game.state.meta.name = 'MidWeekend Ferrari';
      window.__shell.nav('weekend');
    });
    await page.waitForTimeout(300);
    // Simulate Practice so we have a real mid-weekend completed session
    await simNextSession(page);

    // Go to Saves -> click Save now
    await page.evaluate(() => { window.__shell.nav('saves'); });
    await page.waitForSelector('.sv-current', { timeout: 10000 });
    await page.locator('.sv-current button', { hasText: /^Save now$/i }).click();
    await page.waitForTimeout(600);

    const beforeReload = await page.evaluate(() => ({
      teamId: window.__game.state.teamId,
      round: window.__game.state.round,
      name: window.__game.state.meta.name,
      sessions: window.__game.state.weekend?.sessions?.map((s) => `${s.id}:${s.status}`) || [],
    }));

    // Download save file via real button click
    const dlPromise = page.waitForEvent('download', { timeout: 10000 });
    await page.locator('.sv-current button', { hasText: /^Download file$/i }).click();
    const dl = await dlPromise;
    const dlPath = path.join(dlDir, dl.suggestedFilename() || 'career_export.json');
    await dl.saveAs(dlPath);
    const dlText = fs.readFileSync(dlPath, 'utf8');
    let dlValid = false;
    try { const j = JSON.parse(dlText); dlValid = !!(j && (j.teamId || j.state?.teamId)); } catch {}
    log.addCheck('saves:download_json', dlValid && dlText.length > 500, `file=${path.basename(dlPath)} bytes=${dlText.length}`);
    if (!dlValid) {
      await log.addBug(page, {
        id: 'SAVE-DOWNLOAD-BAD',
        severity: 'breaks play',
        where: 'saves:download',
        summary: `Downloaded save file was not valid career JSON (bytes=${dlText.length})`,
        repro: 'Saves screen -> click Download file.',
        shotTag: 'save_download_bad',
      });
    }

    // Hard reload & click Continue on Title screen -> verify mid-weekend preserved!
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForFunction(() => window.__ready === true && !!window.__shell, { timeout: 30000 });
    await page.waitForTimeout(500);
    const contBtn = page.locator('button', { hasText: /^Continue/i }).first();
    await contBtn.waitFor({ state: 'visible', timeout: 10000 });
    await contBtn.click();
    await page.waitForFunction(() => !!window.__game?.state, { timeout: 15000 });
    await page.waitForTimeout(400);

    const afterReload = await page.evaluate(() => ({
      teamId: window.__game.state.teamId,
      round: window.__game.state.round,
      name: window.__game.state.meta.name,
      sessions: window.__game.state.weekend?.sessions?.map((s) => `${s.id}:${s.status}`) || [],
    }));
    const reloadMatch = (
      afterReload.teamId === beforeReload.teamId &&
      afterReload.round === beforeReload.round &&
      JSON.stringify(afterReload.sessions) === JSON.stringify(beforeReload.sessions)
    );
    log.addCheck('saves:mid_weekend_reload', reloadMatch, `before=${JSON.stringify(beforeReload.sessions)} after=${JSON.stringify(afterReload.sessions)}`);
    if (!reloadMatch) {
      await log.addBug(page, {
        id: 'SAVE-RELOAD-MISMATCH',
        severity: 'breaks play',
        where: 'saves:reload_mid_weekend',
        summary: `Reloading mid-weekend save did not restore identical state`,
        repro: `Mid-weekend Save now -> reload page -> Continue.`,
        shotTag: 'save_reload_mismatch',
      });
    }

    // 2. Create a 2nd career slot (Alpine) -> verify 2 slots exist in Saves!
    await page.evaluate(() => { window.__shell.nav('title'); });
    await page.waitForTimeout(300);
    await createCareerViaUI(page, baseUrl, {
      managerName: 'Second Slot',
      teamNameRegex: /Alpine/i,
      careerName: 'Second Alpine',
    });
    await page.evaluate(() => { window.__shell.nav('saves'); });
    await page.waitForSelector('.sv-slots', { timeout: 10000 });
    await page.locator('.sv-current button', { hasText: /^Save now$/i }).click();
    await page.waitForTimeout(600);

    const slotCount2 = await page.locator('.sv-slots .sv-slot').count();
    log.addCheck('saves:second_slot_created', slotCount2 >= 2, `slots=${slotCount2}`);
    if (slotCount2 < 2) {
      await log.addBug(page, {
        id: 'SAVE-SLOT2-MISSING',
        severity: 'breaks play',
        where: 'saves:two_slots',
        summary: `Expected >= 2 career slots after creating second career, saw ${slotCount2}`,
        repro: 'Save career #1 -> Title -> New career #2 -> Saves screen.',
        shotTag: 'save_slot2_missing',
      });
    }

    // 3. Delete the non-current slot (MidWeekend Ferrari) via Delete + confirm dialog -> verify count drops and stays gone after reload!
    const delBtn = page.locator('.sv-slots .sv-slot button', { hasText: /^Delete$/i }).first();
    await delBtn.waitFor({ state: 'visible', timeout: 8000 });
    await delBtn.click();
    await page.waitForSelector('#overlay button', { timeout: 6000 });
    await page.locator('#overlay button', { hasText: /^Delete$/i }).first().click();
    await page.waitForTimeout(600);

    const slotCountAfterDel = await page.locator('.sv-slots .sv-slot').count();
    log.addCheck('saves:delete_slot', slotCountAfterDel === slotCount2 - 1, `before=${slotCount2} after=${slotCountAfterDel}`);
    if (slotCountAfterDel !== slotCount2 - 1) {
      await log.addBug(page, {
        id: 'SAVE-DELETE-FAIL',
        severity: 'breaks play',
        where: 'saves:delete',
        summary: `Deleting slot did not decrement count (${slotCount2} -> ${slotCountAfterDel})`,
        repro: 'Saves -> click Delete on inactive slot -> confirm Delete.',
        shotTag: 'save_delete_fail',
      });
    }

    // 4. Upload the downloaded .json save file -> confirm Load -> verify Ferrari mid-weekend restored!
    const fileInput = page.locator('input[type="file"]').first();
    await fileInput.setInputFiles(dlPath);
    await page.waitForSelector('#overlay button', { timeout: 8000 });
    await page.locator('#overlay button', { hasText: /^Load/i }).first().click();
    await page.waitForTimeout(800);

    const afterUpload = await page.evaluate(() => ({
      teamId: window.__game.state.teamId,
      round: window.__game.state.round,
      name: window.__game.state.meta.name,
      sessions: window.__game.state.weekend?.sessions?.map((s) => `${s.id}:${s.status}`) || [],
    }));
    const uploadOk = (
      afterUpload.teamId === beforeReload.teamId &&
      afterUpload.round === beforeReload.round &&
      JSON.stringify(afterUpload.sessions) === JSON.stringify(beforeReload.sessions)
    );
    log.addCheck('saves:upload_restore', uploadOk, JSON.stringify(afterUpload));
    if (!uploadOk) {
      await log.addBug(page, {
        id: 'SAVE-UPLOAD-FAIL',
        severity: 'breaks play',
        where: 'saves:upload',
        summary: `Uploading exported JSON did not restore expected career (${JSON.stringify(afterUpload)})`,
        repro: 'Saves -> Download file -> switch career -> Upload downloaded JSON -> confirm Load.',
        shotTag: 'save_upload_fail',
      });
    }

    const diff = col.diffSince({ ce: 0, pe: 0, fr: 0 });
    const rejs = await popRejections(page);
    if (col.hasNew(diff) || rejs.length) {
      await log.addBug(page, {
        id: 'SAVE-ERRORS',
        severity: 'breaks play',
        where: 'saves:batch',
        summary: 'Console/page errors during save/reload/slot/upload batch',
        repro: 'Mid-weekend save -> reload -> 2nd slot -> delete -> upload.',
        consoleText: [col.formatDiff(diff), ...rejs.map((r) => `rejection: ${r}`)].filter(Boolean).join(' || '),
        shotTag: 'save_errors',
      });
    }
  } finally {
    await ctx.close();
  }
  return log;
}

// =============================================================================
// Main
// =============================================================================

async function main() {
  let srv = null;
  let baseUrl = EXT_URL;
  if (!baseUrl) {
    srv = await startStaticServer();
    baseUrl = srv.url;
  }
  const browser = await launchBrowser();
  let log;
  try {
    if (BATCH === 'ui') log = await runBatchUI(browser, baseUrl);
    else if (BATCH === 'watch-prac-sq' || BATCH === 'watch-sq' || BATCH === 'watch-spr-quali' || BATCH === 'watch-race') log = await runBatchWatch(browser, baseUrl, BATCH);
    else if (BATCH === 'drive' || BATCH === 'drive-sq-spr' || BATCH === 'drive-q-race') log = await runBatchDrive(browser, baseUrl, BATCH);
    else if (BATCH === 'saves') log = await runBatchSaves(browser, baseUrl);
    else throw new Error(`Unknown --batch '${BATCH}'`);
  } finally {
    await browser.close();
    if (srv) srv.server.close();
  }

  const report = {
    batch: BATCH,
    checksPassed: log.checks.filter((c) => c.pass).length,
    checksTotal: log.checks.length,
    bugCount: log.bugs.length,
    bugs: log.bugs,
    checks: log.checks,
  };
  const fp = path.join(OUT_ROOT, `report_${BATCH}.json`);
  fs.writeFileSync(fp, JSON.stringify(report, null, 2));
  console.log(`\n=== BATCH ${BATCH} DONE: checks=${report.checksPassed}/${report.checksTotal} bugs=${report.bugCount} report=${path.relative(ROOT, fp)} ===`);
  if (report.bugCount > 0) process.exit(1);
}

main().catch((err) => {
  console.error('e2e-sweep fatal:', err);
  process.exit(2);
});
