// GPU Playwright verification for interactive 3D Driver view in Liveries screen.
// Checks drag rotation & angle persistence, pitch/zoom clamps, Front/Back/Torso/Legs glides,
// hover + click-to-pick across >= 6 front/back slots for 3 teams, two-way list sync,
// reticle tracking & back-facing hide, render-on-demand (0 idle frames), 0 repaints during
// interaction (repaints on livery change), 0 shader links after first show, 60 fps drag at
// desktop high + phone tiers, keyboard controls, prefers-reduced-motion, and compact JPEG sheets.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT_DIR = path.join(ROOT, 'out', 'driver_modeler', 'interactive');
fs.mkdirSync(OUT_DIR, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.glb': 'model/gltf-binary',
  '.wasm': 'application/wasm',
  '.ktx2': 'image/ktx2',
  '.woff2': 'font/woff2',
};

function startServer() {
  const server = http.createServer((req, res) => {
    const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
    let fp = path.join(ROOT, urlPath === '/' ? 'index.html' : urlPath);
    if (!fp.startsWith(ROOT)) { res.writeHead(403); res.end(); return; }
    if (fs.existsSync(fp) && fs.statSync(fp).isDirectory()) fp = path.join(fp, 'index.html');
    fs.readFile(fp, (err, data) => {
      if (err) { res.writeHead(404); res.end('Not found'); return; }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(fp).toLowerCase()] || 'application/octet-stream' });
      res.end(data);
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

async function loadPlaywright() {
  try { return await import('playwright-core'); } catch (_) {}
  try { return await import('playwright'); } catch (_) {}
  const g = execSync('npm root -g').toString().trim();
  const req = createRequire(g + '/');
  try { return req('playwright-core'); } catch (_) { return req('playwright'); }
}

async function waitForDriverReady(page, timeoutMs = 25000) {
  await page.waitForFunction(() => {
    const inst = window.__shell && window.__shell.showroom && window.__shell.showroom.instance;
    if (!inst || typeof inst.stats !== 'function') return false;
    const st = inst.stats();
    return st.driverActive === true && !st.loading;
  }, { timeout: timeoutMs });
  await page.evaluate(async () => {
    const inst = window.__shell.showroom.instance;
    if (inst && typeof inst.settle === 'function') await inst.settle();
  });
  await page.waitForTimeout(160);
}

async function installLinkCounter(page) {
  await page.addInitScript(() => {
    window.__glLinks = 0;
    for (const Ctor of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) {
      if (!Ctor || !Ctor.prototype || !Ctor.prototype.linkProgram) continue;
      const orig = Ctor.prototype.linkProgram;
      Ctor.prototype.linkProgram = function (...args) {
        window.__glLinks++;
        return orig.apply(this, args);
      };
    }
  });
}

async function getStats(page) {
  return page.evaluate(() => {
    const inst = window.__shell && window.__shell.showroom && window.__shell.showroom.instance;
    if (!inst || typeof inst.stats !== 'function') return null;
    const st = inst.stats();
    const p = typeof inst.pose === 'function' ? inst.pose() : null;
    return Object.assign({}, st, {
      glLinks: window.__glLinks || 0,
      az: p && p.cur ? Number(p.cur.az.toFixed(1)) : 0,
      el: p && p.cur ? Number(p.cur.el.toFixed(1)) : 0,
      dist: p && p.cur ? Number(p.cur.dist.toFixed(2)) : 0,
    });
  });
}

async function getHeroBox(page) {
  const box = await page.locator('.livery-hero').boundingBox();
  assert.ok(box && box.width > 120 && box.height > 120, `Invalid .livery-hero box: ${JSON.stringify(box)}`);
  return box;
}

async function captureHeroJpeg(page) {
  const box = await getHeroBox(page);
  const buf = await page.screenshot({
    type: 'jpeg',
    quality: 84,
    clip: {
      x: Math.max(0, Math.floor(box.x)),
      y: Math.max(0, Math.floor(box.y)),
      width: Math.floor(box.width),
      height: Math.floor(box.height),
    },
  });
  return buf;
}

async function composeSheet(browser, panels, cols, outName, cellW = 460, cellH = 420) {
  const rows = Math.ceil(panels.length / cols);
  const pad = 10;
  const labelH = 26;
  const totalW = cols * cellW + (cols + 1) * pad;
  const totalH = rows * (cellH + labelH) + (rows + 1) * pad;

  const ctx = await browser.newContext({ viewport: { width: Math.min(1600, totalW), height: Math.min(1200, totalH) } });
  const page = await ctx.newPage();
  const items = panels.map((p) => ({
    label: p.label,
    src: `data:image/jpeg;base64,${p.buf.toString('base64')}`,
  }));
  const dataUrl = await page.evaluate(async ({ items, cols, cellW, cellH, pad, labelH, totalW, totalH }) => {
    const cv = document.createElement('canvas');
    cv.width = totalW;
    cv.height = totalH;
    const g = cv.getContext('2d');
    g.fillStyle = '#090a0e';
    g.fillRect(0, 0, totalW, totalH);
    g.font = 'bold 14px system-ui, -apple-system, sans-serif';
    g.textBaseline = 'middle';

    for (let i = 0; i < items.length; i++) {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const x = pad + col * (cellW + pad);
      const y = pad + row * (cellH + labelH + pad);
      const img = await new Promise((res, rej) => {
        const im = new Image();
        im.onload = () => res(im);
        im.onerror = rej;
        im.src = items[i].src;
      });
      g.fillStyle = '#12141c';
      g.fillRect(x, y, cellW, cellH + labelH);
      // contain fit inside cellW x cellH
      const s = Math.min(cellW / img.width, cellH / img.height);
      const dw = img.width * s;
      const dh = img.height * s;
      g.drawImage(img, x + (cellW - dw) / 2, y + (cellH - dh) / 2, dw, dh);
      g.fillStyle = '#161924';
      g.fillRect(x, y + cellH, cellW, labelH);
      g.fillStyle = '#eef2ff';
      g.fillText(items[i].label, x + 8, y + cellH + labelH / 2);
      g.strokeStyle = '#2b3042';
      g.lineWidth = 1;
      g.strokeRect(x + 0.5, y + 0.5, cellW - 1, cellH + labelH - 1);
    }
    return cv.toDataURL('image/jpeg', 0.84);
  }, { items, cols, cellW, cellH, pad, labelH, totalW, totalH });
  await ctx.close();

  const b64 = dataUrl.replace(/^data:image\/jpeg;base64,/, '');
  const outPath = path.join(OUT_DIR, outName);
  fs.writeFileSync(outPath, Buffer.from(b64, 'base64'));
  const sizeKB = Math.round(fs.statSync(outPath).size / 1024);
  assert.ok(sizeKB < 1024, `Sheet ${outName} exceeded 1 MB (${sizeKB} KB)`);
  console.log(`  [sheet] ${outName} (${totalW}x${totalH}, ${sizeKB} KB)`);
  return { outName, sizeKB };
}

async function openDriverTab(page, baseUrl, teamId) {
  await page.goto(`${baseUrl}/dev/screen.html?screen=livery&team=${teamId}`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.__ready === true && window.__shell && window.__shell.showroom && window.__shell.showroom.instance, { timeout: 20000 });
  const drvBtn = page.locator('.livery-sw-main button', { hasText: /^\s*Driver\s*$/i }).first();
  assert.ok((await drvBtn.count()) > 0, `Driver tab button not found for ${teamId}`);
  await drvBtn.click();
  await waitForDriverReady(page);
}

async function clickAngleBtn(page, label) {
  const btn = page.locator('.livery-sub button', { hasText: new RegExp(`^\\s*${label}\\s*$`, 'i') }).first();
  assert.ok((await btn.count()) > 0, `Angle button "${label}" not found`);
  await btn.click();
}

async function measureDragFps(page, mode = 'mouse', durationMs = 1500) {
  const box = await getHeroBox(page);
  const cx = box.x + box.width * 0.5;
  const cy = box.y + box.height * 0.5;

  // Start rAF sampler inside the page
  await page.evaluate(() => {
    window.__fpsProbe = { running: true, stamps: [], startFrames: window.__shell.showroom.instance.stats().frames };
    const tick = (t) => {
      if (!window.__fpsProbe || !window.__fpsProbe.running) return;
      window.__fpsProbe.stamps.push(t);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });

  const steps = Math.max(40, Math.round(durationMs / 16));
  if (mode === 'mouse') {
    await page.mouse.move(cx - 120, cy);
    await page.mouse.down();
    const t0 = Date.now();
    for (let i = 1; i <= steps; i++) {
      const p = i / steps;
      const x = cx - 120 + Math.sin(p * Math.PI * 2) * 140;
      const y = cy + Math.sin(p * Math.PI) * 12;
      await page.mouse.move(x, y);
      await page.waitForTimeout(12);
      if (Date.now() - t0 >= durationMs) break;
    }
    await page.mouse.up();
  } else {
    // Synthetic touch PointerEvents at 60 Hz cadence inside page so phone drag is tested at full rate
    await page.evaluate(async ({ durationMs }) => {
      const el = document.querySelector('.livery-hero');
      const r = el.getBoundingClientRect();
      const cx = r.left + r.width * 0.5;
      const cy = r.top + r.height * 0.5;
      const fire = (type, x, y) => el.dispatchEvent(new PointerEvent(type, {
        bubbles: true, cancelable: true, pointerId: 11, pointerType: 'touch', isPrimary: true,
        clientX: x, clientY: y, buttons: type === 'pointerup' ? 0 : 1,
      }));
      fire('pointerdown', cx - 60, cy);
      const t0 = performance.now();
      await new Promise((resolve) => {
        const step = (now) => {
          const elap = now - t0;
          const p = Math.min(1, elap / durationMs);
          const x = cx - 60 + Math.sin(p * Math.PI * 2) * 90;
          const y = cy + Math.sin(p * Math.PI) * 10;
          fire('pointermove', x, y);
          if (elap < durationMs) requestAnimationFrame(step);
          else { fire('pointerup', x, y); resolve(); }
        };
        requestAnimationFrame(step);
      });
    }, { durationMs });
  }

  const probe = await page.evaluate(() => {
    window.__fpsProbe.running = false;
    const endFrames = window.__shell.showroom.instance.stats().frames;
    const st = window.__fpsProbe.stamps;
    const dtMs = st.length >= 2 ? (st[st.length - 1] - st[0]) : 0;
    const rafFps = dtMs > 0 ? ((st.length - 1) * 1000) / dtMs : 0;
    const renderFrames = endFrames - window.__fpsProbe.startFrames;
    const renderFps = dtMs > 0 ? (renderFrames * 1000) / dtMs : 0;
    const frameTimes = [];
    for (let i = 1; i < st.length; i++) frameTimes.push(st[i] - st[i - 1]);
    frameTimes.sort((a, b) => a - b);
    const p95Ms = frameTimes.length ? frameTimes[Math.floor(frameTimes.length * 0.95)] : 0;
    return {
      dtMs: Math.round(dtMs),
      rafCount: st.length,
      renderFrames,
      rafFps: Number(rafFps.toFixed(1)),
      renderFps: Number(renderFps.toFixed(1)),
      p95Ms: Number(p95Ms.toFixed(2)),
    };
  });
  return probe;
}

async function pickProjectedSlot(page, slotId) {
  const proj = await page.evaluate((id) => {
    const inst = window.__shell.showroom.instance;
    const list = inst.projectSlot(id) || [];
    if (!list.length) return null;
    list.sort((a, b) => (b.alpha - a.alpha) || (a.depth - b.depth));
    const best = list[0];
    const r = document.querySelector('.livery-hero').getBoundingClientRect();
    return {
      id,
      cx: r.left + best.cx,
      cy: r.top + best.cy,
      localCx: best.cx,
      localCy: best.cy,
      alpha: best.alpha,
      count: list.length,
    };
  }, slotId);
  assert.ok(proj, `Slot ${slotId} has no visible projected anchor on current view`);

  await page.mouse.move(proj.cx, proj.cy);
  await page.waitForTimeout(80);
  const hoverState = await page.evaluate(() => {
    const svg = document.querySelector('.livery-reticle');
    const tip = document.querySelector('.livery-reticle-tip');
    const hero = document.querySelector('.livery-hero');
    return {
      hover: svg ? svg.dataset.hover || null : null,
      tipHidden: tip ? tip.hidden : true,
      tipText: tip ? tip.textContent : '',
      hasSlotHoverClass: hero ? hero.classList.contains('slot-hover') : false,
    };
  });

  await page.mouse.click(proj.cx, proj.cy);
  await page.waitForTimeout(160);
  const selected = await page.evaluate(() => {
    const svg = document.querySelector('.livery-reticle');
    const onRow = document.querySelector('.livery-slot.on');
    const footText = (document.querySelector('.livery-hero-foot') || {}).textContent || '';
    return {
      reticleSel: svg ? svg.dataset.selected || null : null,
      reticleVis: svg ? Number(svg.dataset.selectedVisible || '0') : 0,
      listSlot: onRow ? onRow.dataset.slot || null : null,
      footText,
    };
  });

  return { proj, hoverState, selected };
}

const report = { checks: [], sheets: [], metrics: {}, errors: [] };
function pass(name, detail = '') {
  report.checks.push({ name, ok: true, detail });
  console.log(`PASS  ${name}${detail ? ` — ${detail}` : ''}`);
}

const { server, baseUrl } = await startServer();
const { chromium } = await loadPlaywright();
const FLAGS = (process.env.CHROME_FLAGS || '--use-angle=gl-egl --ignore-gpu-blocklist --enable-gpu-rasterization')
  .split(' ')
  .concat(['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--hide-scrollbars', '--no-sandbox']);
const browser = await chromium.launch({
  channel: process.env.CHROME_CHANNEL || 'chrome',
  headless: true,
  args: FLAGS,
});

try {
  // =========================================================================
  // 1. DESKTOP HIGH TIER (1280x820): Ferrari — drag, presets, zoom, reticle,
  //    idle 0 frames, 0 repaints during interaction, 0 shader links, keyboard,
  //    60 fps drag
  // =========================================================================
  console.log('\n=== 1. Desktop High Tier (1280x820, Ferrari) ===');
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 820 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    await installLinkCounter(page);
    page.on('pageerror', (e) => report.errors.push(`desktop-ferrari pageerror: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error') report.errors.push(`desktop-ferrari console: ${m.text()}`); });

    await openDriverTab(page, baseUrl, 'ferrari');
    const st0 = await getStats(page);
    assert.equal(st0.driverActive, true, 'Driver subject should be active');
    assert.equal(st0.driverPhone, false, 'Desktop should use full standing body, not phone LOD');
    assert.equal(st0.driverRepaints, 1, `Expected 1 initial driver paint, got ${st0.driverRepaints}`);

    // Verify exact hint text & cursor CSS
    const uiMeta = await page.evaluate(() => {
      const foot = (document.querySelector('.livery-hero-foot') || {}).textContent || '';
      const hero = document.querySelector('.livery-hero');
      const cur = hero ? getComputedStyle(hero).cursor : '';
      const angles = [...document.querySelectorAll('.livery-sub [aria-label="Angle"] button')].map((b) => b.textContent.trim());
      return { foot, cur, angles };
    });
    assert.ok(uiMeta.foot.includes('Drag to turn. Click a position to pick. Scroll to zoom.'), `Unexpected hint text: ${uiMeta.foot}`);
    assert.equal(uiMeta.cur, 'grab', `Expected grab cursor on .livery-hero, got ${uiMeta.cur}`);
    assert.deepEqual(uiMeta.angles, ['Front', 'Back', 'Torso', 'Legs'], `Unexpected angle presets: ${uiMeta.angles}`);
    pass('Hint text, cursor, and 4 angle buttons', `${uiMeta.angles.join('/')} · cursor=${uiMeta.cur}`);

    const programsBaseline = st0.programs;
    const glLinksBaseline = st0.glLinks;
    const repaintsBaseline = st0.driverRepaints;

    // 1a. Render-on-demand: 0 frames while idle
    await page.evaluate(async () => { await window.__shell.showroom.instance.settle(); });
    await page.waitForTimeout(120);
    const idleStart = await getStats(page);
    await page.waitForTimeout(1100);
    const idleEnd = await getStats(page);
    const idleFrames = idleEnd.frames - idleStart.frames;
    assert.equal(idleFrames, 0, `Render-on-demand violated: ${idleFrames} frames rendered while idle`);
    assert.equal(idleEnd.rafActive, false, 'rAF loop should sleep while idle');
    pass('Render-on-demand (desktop idle)', `idleFrames=${idleFrames}, rafActive=${idleEnd.rafActive}`);

    // 1b. Drag sequence (smooth turn across 360° + release keeps angle)
    const dragPanels = [];
    dragPanels.push({ label: `1. Initial Front (az=${st0.az}°, el=${st0.el}°)`, buf: await captureHeroJpeg(page) });

    const heroBox = await getHeroBox(page);
    const startX = heroBox.x + heroBox.width * 0.25;
    const midY = heroBox.y + heroBox.height * 0.50;
    await page.mouse.move(startX, midY);
    await page.mouse.down();
    const dragAzTrace = [st0.az];
    const totalDragPx = 420;
    const dragSteps = 24;
    const captureAt = new Set([4, 8, 12, 16, 20, 24]);
    for (let i = 1; i <= dragSteps; i++) {
      const x = startX + (totalDragPx * i) / dragSteps;
      const y = midY + Math.sin((i / dragSteps) * Math.PI) * 28;
      await page.mouse.move(x, y);
      await page.waitForTimeout(35);
      const st = await getStats(page);
      dragAzTrace.push(st.az);
      if (captureAt.has(i)) {
        dragPanels.push({
          label: `${dragPanels.length + 1}. Drag step ${i}/${dragSteps} (az=${st.az}°, el=${st.el}°)`,
          buf: await captureHeroJpeg(page),
        });
      }
    }
    await page.mouse.up();
    await page.waitForTimeout(950);
    const stAfterRelease = await getStats(page);
    dragPanels.push({
      label: `8. Released +950ms kept (az=${stAfterRelease.az}°, el=${stAfterRelease.el}°)`,
      buf: await captureHeroJpeg(page),
    });

    const totalYawDelta = Math.abs(stAfterRelease.az - st0.az);
    assert.ok(totalYawDelta >= 90, `Expected drag yaw >= 90°, got ${totalYawDelta}°`);
    const azAtRelease = dragAzTrace[dragAzTrace.length - 1];
    const postReleaseDrift = Math.abs(stAfterRelease.az - azAtRelease);
    assert.ok(postReleaseDrift < 18, `Expected release to settle & hold angle (drift=${postReleaseDrift}°)`);
    // Verify smoothness (no single-step pop > 40°)
    let maxStepJump = 0;
    for (let i = 1; i < dragAzTrace.length; i++) {
      maxStepJump = Math.max(maxStepJump, Math.abs(dragAzTrace[i] - dragAzTrace[i - 1]));
    }
    assert.ok(maxStepJump < 40, `Detected drag pop: maxStepJump=${maxStepJump}°`);
    pass('Mouse drag sequence smooth & release holds angle', `yawDelta=${totalYawDelta.toFixed(1)}°, maxStep=${maxStepJump.toFixed(1)}°, releaseDrift=${postReleaseDrift.toFixed(1)}°`);

    // Verify visual pixel integrity of every captured Ferrari drag frame (no clipped/blacked suit or missing helmet)
    const pixelAudit = await page.evaluate(async (b64List) => {
      const results = [];
      for (const item of b64List) {
        const img = await new Promise((res, rej) => {
          const im = new Image();
          im.onload = () => res(im);
          im.onerror = rej;
          im.src = `data:image/jpeg;base64,${item.b64}`;
        });
        const cv = document.createElement('canvas');
        cv.width = img.width; cv.height = img.height;
        const g = cv.getContext('2d', { willReadFrequently: true });
        g.drawImage(img, 0, 0);
        const scan = (nx, ny, rw, rh) => {
          const x0 = Math.max(0, Math.floor((nx - rw / 2) * cv.width));
          const y0 = Math.max(0, Math.floor((ny - rh / 2) * cv.height));
          const w = Math.max(1, Math.floor(rw * cv.width));
          const h = Math.max(1, Math.floor(rh * cv.height));
          const d = g.getImageData(x0, y0, w, h).data;
          let redPx = 0, blkPx = 0, n = w * h;
          for (let i = 0; i < d.length; i += 4) {
            if (d[i] > 100 && d[i] > d[i + 1] * 1.4) redPx++;
            if (d[i] < 4 && d[i + 1] < 4 && d[i + 2] < 4) blkPx++;
          }
          return { redPct: Math.round((redPx * 100) / n), blkPct: Math.round((blkPx * 100) / n) };
        };
        const bgStrip = [];
        for (let ny = 0.34; ny <= 0.62; ny += 0.02) {
          const px = g.getImageData(Math.floor(cv.width * 0.14), Math.floor(cv.height * ny), 1, 1).data;
          bgStrip.push(Math.round((px[0] + px[1] + px[2]) / 3));
        }
        let maxBgStep = 0;
        for (let i = 1; i < bgStrip.length; i++) maxBgStep = Math.max(maxBgStep, Math.abs(bgStrip[i] - bgStrip[i - 1]));
        results.push({
          label: item.label,
          helmet: scan(0.50, 0.27, 0.08, 0.09),
          chest: scan(0.50, 0.39, 0.06, 0.08),
          thigh: scan(0.47, 0.62, 0.04, 0.08),
          bgMaxStep: maxBgStep,
          bgMaxLuma: Math.max(...bgStrip),
        });
      }
      return results;
    }, dragPanels.map((p) => ({ label: p.label, b64: p.buf.toString('base64') })));
    for (const r of pixelAudit) {
      assert.ok(r.helmet.redPct >= 15, `Drag frame helmet missing/glitched (${r.label}): ${JSON.stringify(r)}`);
      assert.ok(r.chest.redPct >= 20, `Drag frame suit chest missing/glitched (${r.label}): ${JSON.stringify(r)}`);
      assert.ok(r.thigh.redPct >= 20 && r.thigh.blkPct < 25, `Drag frame suit legs blacked/glitched (${r.label}): ${JSON.stringify(r)}`);
      assert.ok(r.bgMaxStep < 28, `Drag frame floor edge fade missing/abrupt (${r.label}): ${JSON.stringify(r)}`);
    }
    pass('Drag frame pixel integrity (all 8 panels)', `minHelmetRed=${Math.min(...pixelAudit.map(r => r.helmet.redPct))}%, minChestRed=${Math.min(...pixelAudit.map(r => r.chest.redPct))}%, minThighRed=${Math.min(...pixelAudit.map(r => r.thigh.redPct))}%, maxBgStep=${Math.max(...pixelAudit.map(r => r.bgMaxStep))}`);

    report.sheets.push(await composeSheet(browser, dragPanels, 4, 'drag-sequence.jpg', 420, 460));

    // Pitch clamp check (vertical drag up and down)
    await page.mouse.move(heroBox.x + heroBox.width * 0.5, midY);
    await page.mouse.down();
    for (let i = 1; i <= 12; i++) { await page.mouse.move(heroBox.x + heroBox.width * 0.5, midY + i * 24); await page.waitForTimeout(16); }
    await page.mouse.up();
    await page.evaluate(async () => { await window.__shell.showroom.instance.settle(); });
    const stPitchHi = await getStats(page);
    await page.mouse.move(heroBox.x + heroBox.width * 0.5, midY);
    await page.mouse.down();
    for (let i = 1; i <= 12; i++) { await page.mouse.move(heroBox.x + heroBox.width * 0.5, midY - i * 24); await page.waitForTimeout(16); }
    await page.mouse.up();
    await page.evaluate(async () => { await window.__shell.showroom.instance.settle(); });
    const stPitchLo = await getStats(page);
    assert.ok(stPitchHi.el <= 25 && stPitchLo.el >= -15, `Pitch limits out of range: lo=${stPitchLo.el}°, hi=${stPitchHi.el}°`);
    pass('Pitch limits enforced', `range=[${stPitchLo.el}°, ${stPitchHi.el}°]`);

    // 1c. Front / Back / Torso / Legs smooth glides (including allowSame back to Front!) + wheel zoom + keyboard
    const presetPanels = [];
    for (const [label, expectedView] of [['Front', 'driver-front'], ['Back', 'driver-back'], ['Torso', 'driver-torso'], ['Legs', 'driver-legs']]) {
      await clickAngleBtn(page, label);
      await page.waitForTimeout(180);
      await page.evaluate(async () => { await window.__shell.showroom.instance.settle(); });
      const stP = await getStats(page);
      assert.equal(stP.view, expectedView, `Expected view ${expectedView}, got ${stP.view}`);
      presetPanels.push({ label: `${label} (az=${stP.az}°, d=${stP.dist})`, buf: await captureHeroJpeg(page) });
    }

    // Wheel zoom in from Front
    await clickAngleBtn(page, 'Front');
    await page.evaluate(async () => { await window.__shell.showroom.instance.settle(); });
    const stBeforeZoom = await getStats(page);
    await page.mouse.move(heroBox.x + heroBox.width * 0.5, midY);
    for (let i = 0; i < 10; i++) {
      await page.mouse.wheel(0, -140);
      await page.waitForTimeout(25);
    }
    await page.evaluate(async () => { await window.__shell.showroom.instance.settle(); });
    const stZoomIn = await getStats(page);
    assert.ok(stZoomIn.dist < stBeforeZoom.dist - 1.2 && stZoomIn.dist >= 1.5, `Wheel zoom in failed: before=${stBeforeZoom.dist}, after=${stZoomIn.dist}`);
    presetPanels.push({ label: `Scroll Zoom In (d=${stZoomIn.dist} from ${stBeforeZoom.dist})`, buf: await captureHeroJpeg(page) });

    // Wheel zoom back out + Keyboard controls (ArrowRight, ArrowUp, +, -)
    for (let i = 0; i < 12; i++) { await page.mouse.wheel(0, 140); await page.waitForTimeout(20); }
    await page.evaluate(async () => { await window.__shell.showroom.instance.settle(); });
    const stZoomOut = await getStats(page);
    assert.ok(stZoomOut.dist > stZoomIn.dist + 1.0, `Wheel zoom out failed: in=${stZoomIn.dist}, out=${stZoomOut.dist}`);

    await page.locator('.livery-hero').focus();
    const stKb0 = await getStats(page);
    for (let i = 0; i < 6; i++) { await page.keyboard.press('ArrowRight'); await page.waitForTimeout(30); }
    for (let i = 0; i < 3; i++) { await page.keyboard.press('+'); await page.waitForTimeout(30); }
    await page.evaluate(async () => { await window.__shell.showroom.instance.settle(); });
    const stKb1 = await getStats(page);
    assert.ok(Math.abs(stKb1.az - stKb0.az) >= 25, `ArrowRight did not rotate driver: ${stKb0.az} -> ${stKb1.az}`);
    assert.ok(stKb1.dist < stKb0.dist - 0.3, `'+' key did not zoom in: ${stKb0.dist} -> ${stKb1.dist}`);
    presetPanels.push({ label: `Keyboard ArrowRight+Plus (az=${stKb1.az}°, d=${stKb1.dist})`, buf: await captureHeroJpeg(page) });

    for (let i = 0; i < 3; i++) { await page.keyboard.press('-'); await page.waitForTimeout(30); }
    await page.evaluate(async () => { await window.__shell.showroom.instance.settle(); });
    const stKb2 = await getStats(page);
    assert.ok(stKb2.dist > stKb1.dist + 0.25, `'-' key did not zoom out: ${stKb1.dist} -> ${stKb2.dist}`);
    pass('Presets, scroll zoom, and keyboard arrows/+/-', `zoom ${stBeforeZoom.dist}->${stZoomIn.dist}->${stZoomOut.dist}, kb az=${stKb0.az}->${stKb1.az}`);

    report.sheets.push(await composeSheet(browser, presetPanels, 3, 'presets-zoom.jpg', 420, 460));

    // 1d. Reticle tracking + hover highlight + hiding when facing away + two-way list sync
    await clickAngleBtn(page, 'Front');
    await page.evaluate(async () => { await window.__shell.showroom.instance.settle(); });
    const reticlePanels = [];

    // Hover suitChest first
    const chestProj = await page.evaluate(() => {
      const list = window.__shell.showroom.instance.projectSlot('suitChest') || [];
      const r = document.querySelector('.livery-hero').getBoundingClientRect();
      return list[0] ? { cx: r.left + list[0].cx, cy: r.top + list[0].cy, localCx: list[0].cx } : null;
    });
    assert.ok(chestProj, 'suitChest anchor missing on Front view');
    await page.mouse.move(chestProj.cx, chestProj.cy);
    await page.waitForTimeout(100);
    const hovCheck = await page.evaluate(() => ({
      hover: document.querySelector('.livery-reticle')?.dataset.hover || null,
      tipHidden: document.querySelector('.livery-reticle-tip')?.hidden,
      tipText: document.querySelector('.livery-reticle-tip')?.textContent || '',
      cursor: getComputedStyle(document.querySelector('.livery-hero')).cursor,
    }));
    assert.equal(hovCheck.hover, 'suitChest', `Expected hover=suitChest, got ${hovCheck.hover}`);
    assert.equal(hovCheck.tipHidden, false, 'Hover tooltip should be visible');
    assert.equal(hovCheck.cursor, 'pointer', `Expected pointer cursor on slot hover, got ${hovCheck.cursor}`);
    reticlePanels.push({ label: `1. Hover suitChest ("${hovCheck.tipText}")`, buf: await captureHeroJpeg(page) });

    // Click suitChest
    await page.mouse.click(chestProj.cx, chestProj.cy);
    await page.waitForTimeout(160);
    const selChest0 = await page.evaluate(() => ({
      sel: document.querySelector('.livery-reticle')?.dataset.selected,
      vis: Number(document.querySelector('.livery-reticle')?.dataset.selectedVisible || '0'),
      listSlot: document.querySelector('.livery-slot.on')?.dataset.slot,
      projCx: (window.__shell.showroom.instance.projectSlot('suitChest') || [])[0]?.cx ?? null,
    }));
    assert.equal(selChest0.sel, 'suitChest');
    assert.equal(selChest0.listSlot, 'suitChest', 'Right list did not sync to suitChest');
    assert.ok(selChest0.vis >= 1, 'suitChest reticle should be visible on front');
    reticlePanels.push({ label: `2. Selected suitChest (vis=${selChest0.vis})`, buf: await captureHeroJpeg(page) });

    // Drag 48° so reticle tracks figure live
    await page.mouse.move(heroBox.x + 80, midY);
    await page.mouse.down();
    for (let i = 1; i <= 10; i++) { await page.mouse.move(heroBox.x + 80 + i * 11, midY); await page.waitForTimeout(24); }
    await page.mouse.up();
    await page.evaluate(async () => { await window.__shell.showroom.instance.settle(); });
    const selChestTurn = await page.evaluate(() => ({
      vis: Number(document.querySelector('.livery-reticle')?.dataset.selectedVisible || '0'),
      projCx: (window.__shell.showroom.instance.projectSlot('suitChest') || [])[0]?.cx ?? null,
      az: Number(window.__shell.showroom.instance.pose().cur.az.toFixed(1)),
    }));
    assert.ok(selChestTurn.vis >= 1 && selChestTurn.projCx !== null, 'suitChest reticle should still track at 3/4 turn');
    assert.ok(Math.abs(selChestTurn.projCx - selChest0.projCx) >= 12, `Reticle did not move while turning: ${selChest0.projCx} -> ${selChestTurn.projCx}`);
    reticlePanels.push({ label: `3. Reticle tracks turn (az=${selChestTurn.az}°, dx=${Math.round(selChestTurn.projCx - selChest0.projCx)}px)`, buf: await captureHeroJpeg(page) });

    // Turn all the way to Back -> chest reticle must HIDE when facing away!
    await clickAngleBtn(page, 'Back');
    await page.evaluate(async () => { await window.__shell.showroom.instance.settle(); });
    const selChestAway = await page.evaluate(() => ({
      sel: document.querySelector('.livery-reticle')?.dataset.selected,
      vis: Number(document.querySelector('.livery-reticle')?.dataset.selectedVisible || '0'),
      az: Number(window.__shell.showroom.instance.pose().cur.az.toFixed(1)),
    }));
    assert.equal(selChestAway.sel, 'suitChest');
    assert.equal(selChestAway.vis, 0, `suitChest reticle should hide when facing away, got vis=${selChestAway.vis}`);
    reticlePanels.push({ label: `4. Facing away -> hidden (az=${selChestAway.az}°, vis=${selChestAway.vis})`, buf: await captureHeroJpeg(page) });

    // Click suitBack directly on the back of the suit!
    const pickBack = await pickProjectedSlot(page, 'suitBack');
    assert.equal(pickBack.selected.reticleSel, 'suitBack');
    assert.equal(pickBack.selected.listSlot, 'suitBack');
    assert.ok(pickBack.selected.reticleVis >= 1);
    reticlePanels.push({ label: `5. Clicked suitBack on back (list=${pickBack.selected.listSlot})`, buf: await captureHeroJpeg(page) });

    // Two-way list sync: click driverCap in right-hand list -> camera smoothly glides to Front & highlights cap
    const capRow = page.locator('.livery-slot[data-slot="driverCap"]').first();
    assert.ok((await capRow.count()) > 0, 'driverCap row not found in right list');
    await capRow.click();
    await page.evaluate(async () => { await window.__shell.showroom.instance.settle(); });
    const capAfterList = await page.evaluate(() => ({
      view: window.__shell.showroom.instance.stats().view,
      sel: document.querySelector('.livery-reticle')?.dataset.selected,
      vis: Number(document.querySelector('.livery-reticle')?.dataset.selectedVisible || '0'),
    }));
    assert.equal(capAfterList.sel, 'driverCap');
    assert.ok(capAfterList.vis >= 1, 'driverCap reticle should be visible after list pick');
    reticlePanels.push({ label: `6. List -> Stage sync: driverCap (view=${capAfterList.view})`, buf: await captureHeroJpeg(page) });

    pass('Hover, reticle tracking, back-face hide, and 2-way list sync', `dx=${Math.round(selChestTurn.projCx - selChest0.projCx)}px, awayVis=0`);
    report.sheets.push(await composeSheet(browser, reticlePanels, 3, 'reticle-track.jpg', 420, 460));

    // 1e. Verify 0 repaints & 0 shader links across ALL interactions so far!
    const stPostInteract = await getStats(page);
    const interactRepaints = stPostInteract.driverRepaints - repaintsBaseline;
    const interactLinks = stPostInteract.glLinks - glLinksBaseline;
    const interactProgDelta = stPostInteract.programs - programsBaseline;
    assert.equal(interactRepaints, 0, `Driver repainted ${interactRepaints} times during interaction!`);
    assert.equal(interactLinks, 0, `WebGL linkProgram called ${interactLinks} times during interaction!`);
    assert.equal(interactProgDelta, 0, `Shader programs changed by ${interactProgDelta} during interaction!`);
    pass('Retained rig: 0 repaints & 0 shader links during interaction', `repaints=${interactRepaints}, glLinksDelta=${interactLinks}, programs=${stPostInteract.programs}`);

    // 1f. Verify livery change DOES repaint (and 0 new GPU shader links!)
    const drv2Btn = page.locator('.livery-sub [aria-label="Driver"] button').nth(1);
    if ((await drv2Btn.count()) > 0) {
      await drv2Btn.click();
      await page.waitForTimeout(400);
      await page.evaluate(async () => { await window.__shell.showroom.instance.settle(); });
      const stAfterDriverSwap = await getStats(page);
      const swapGlLinks = stAfterDriverSwap.glLinks - glLinksBaseline;
      assert.ok(stAfterDriverSwap.driverRepaints > repaintsBaseline, `Switching driver should repaint suit texture (${repaintsBaseline} -> ${stAfterDriverSwap.driverRepaints})`);
      assert.equal(swapGlLinks, 0, `Driver swap caused ${swapGlLinks} new WebGL linkProgram calls`);
      pass('Livery/driver change repaints cleanly with 0 shader links', `repaints=${repaintsBaseline}->${stAfterDriverSwap.driverRepaints}, glLinksDelta=${swapGlLinks}`);
    }

    // 1g. Desktop 60 fps drag measurement
    await clickAngleBtn(page, 'Front');
    await page.evaluate(async () => { await window.__shell.showroom.instance.settle(); });
    const deskFps = await measureDragFps(page, 'mouse', 1500);
    report.metrics.desktopDrag = deskFps;
    assert.ok(deskFps.renderFps >= 55, `Desktop drag FPS too low: ${JSON.stringify(deskFps)}`);
    pass('Desktop high-tier drag FPS', `renderFps=${deskFps.renderFps}, rafFps=${deskFps.rafFps}, p95=${deskFps.p95Ms}ms`);

    await ctx.close();
  }

  // =========================================================================
  // 2. CLICK-TO-PICK >= 6 SUIT SLOTS (FRONT & BACK) ACROSS 3 TEAMS
  // =========================================================================
  console.log('\n=== 2. Click-to-pick >= 6 suit slots (front & back) across 3 teams ===');
  {
    const teamSpecs = [
      {
        team: 'ferrari',
        front: ['suitChest', 'suitAbdomen', 'suitLeg', 'gloves', 'driverCap'],
        back: ['suitBack', 'suitCollar'],
        heroFront: 'suitChest',
        heroBack: 'suitBack',
      },
      {
        team: 'mercedes',
        front: ['suitChest', 'suitBelt', 'suitKnee', 'boots', 'driverCap'],
        back: ['suitBack', 'suitArm'],
        heroFront: 'suitBelt',
        heroBack: 'suitBack',
      },
      {
        team: 'mclaren',
        front: ['suitChest', 'suitShoulder', 'suitShin', 'gloves', 'suitLeg'],
        back: ['suitBack', 'suitBelt'],
        heroFront: 'gloves',
        heroBack: 'suitBack',
      },
    ];

    const pickPanels = [];
    for (const spec of teamSpecs) {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 820 }, deviceScaleFactor: 1 });
      const page = await ctx.newPage();
      await installLinkCounter(page);
      page.on('pageerror', (e) => report.errors.push(`pick-${spec.team} pageerror: ${e.message}`));
      page.on('console', (m) => { if (m.type() === 'error') report.errors.push(`pick-${spec.team} console: ${m.text()}`); });

      await openDriverTab(page, baseUrl, spec.team);
      const stInit = await getStats(page);
      const pickedOk = [];

      // Front slots
      await clickAngleBtn(page, 'Front');
      await page.evaluate(async () => { await window.__shell.showroom.instance.settle(); });
      for (const slotId of spec.front) {
        const res = await pickProjectedSlot(page, slotId);
        assert.equal(res.selected.reticleSel, slotId, `${spec.team} front pick ${slotId} reticle mismatch: ${res.selected.reticleSel}`);
        assert.equal(res.selected.listSlot, slotId, `${spec.team} front pick ${slotId} list mismatch: ${res.selected.listSlot}`);
        assert.ok(res.selected.reticleVis >= 1, `${spec.team} front pick ${slotId} reticle hidden`);
        pickedOk.push(slotId);
        if (slotId === spec.heroFront) {
          pickPanels.push({ label: `${spec.team.toUpperCase()} front pick: ${slotId}`, buf: await captureHeroJpeg(page) });
        }
      }

      // Back slots
      await clickAngleBtn(page, 'Back');
      await page.evaluate(async () => { await window.__shell.showroom.instance.settle(); });
      for (const slotId of spec.back) {
        const res = await pickProjectedSlot(page, slotId);
        assert.equal(res.selected.reticleSel, slotId, `${spec.team} back pick ${slotId} reticle mismatch: ${res.selected.reticleSel}`);
        assert.equal(res.selected.listSlot, slotId, `${spec.team} back pick ${slotId} list mismatch: ${res.selected.listSlot}`);
        assert.ok(res.selected.reticleVis >= 1, `${spec.team} back pick ${slotId} reticle hidden`);
        pickedOk.push(slotId);
        if (slotId === spec.heroBack) {
          pickPanels.push({ label: `${spec.team.toUpperCase()} back pick: ${slotId}`, buf: await captureHeroJpeg(page) });
        }
      }

      const stEnd = await getStats(page);
      assert.equal(stEnd.driverRepaints - stInit.driverRepaints, 0, `${spec.team} repainted during picks`);
      assert.equal(stEnd.glLinks - stInit.glLinks, 0, `${spec.team} called linkProgram during picks`);
      assert.equal(stEnd.programs - stInit.programs, 0, `${spec.team} program count changed during picks`);
      pass(`Click-to-pick ${spec.team} (${pickedOk.length} slots front+back)`, pickedOk.join(', '));
      await ctx.close();
    }

    report.sheets.push(await composeSheet(browser, pickPanels, 3, 'pick-teams.jpg', 420, 460));
  }

  // =========================================================================
  // 3. PHONE TIER (375x812): Touch drag, two-finger pinch, tap-to-pick,
  //    pitcrew_lod1.glb (0 driver_body*.glb), 60 fps touch drag, 0 shader links
  // =========================================================================
  console.log('\n=== 3. Phone Tier (375x812, touch + pinch + 60 fps) ===');
  {
    const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true });
    const page = await ctx.newPage();
    await installLinkCounter(page);
    const fetched = [];
    page.on('response', (res) => {
      try {
        const u = new URL(res.url());
        if (u.origin === baseUrl) fetched.push(u.pathname);
      } catch (_) {}
    });
    page.on('pageerror', (e) => report.errors.push(`phone pageerror: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error') report.errors.push(`phone console: ${m.text()}`); });

    await openDriverTab(page, baseUrl, 'ferrari');
    const stPhone0 = await getStats(page);
    assert.equal(stPhone0.driverActive, true);
    assert.equal(stPhone0.driverPhone, true, 'Phone tier should run compact driver LOD');

    const glbs = [...new Set(fetched.filter((p) => p.endsWith('.glb')))];
    assert.equal(glbs.filter((p) => p.includes('driver_body')).length, 0, `Phone fetched driver_body*.glb: ${glbs.join(', ')}`);
    assert.ok(glbs.some((p) => p.includes('pitcrew_lod1.glb')), `Phone missing pitcrew_lod1.glb: ${glbs.join(', ')}`);

    const phonePanels = [];
    phonePanels.push({ label: `1. Phone Front (az=${stPhone0.az}°, pitcrew_lod1)`, buf: await captureHeroJpeg(page) });

    // Single-finger touch drag
    await page.evaluate(async () => {
      const el = document.querySelector('.livery-hero');
      const r = el.getBoundingClientRect();
      const cx = r.left + r.width * 0.3;
      const cy = r.top + r.height * 0.5;
      const fire = (type, x, y) => el.dispatchEvent(new PointerEvent(type, {
        bubbles: true, cancelable: true, pointerId: 21, pointerType: 'touch', isPrimary: true,
        clientX: x, clientY: y, buttons: type === 'pointerup' ? 0 : 1,
      }));
      fire('pointerdown', cx, cy);
      for (let i = 1; i <= 14; i++) {
        fire('pointermove', cx + i * 11, cy);
        await new Promise((r2) => setTimeout(r2, 18));
      }
      fire('pointerup', cx + 154, cy);
    });
    await page.evaluate(async () => { await window.__shell.showroom.instance.settle(); });
    const stPhoneTurn = await getStats(page);
    assert.ok(Math.abs(stPhoneTurn.az - stPhone0.az) >= 35, `Phone touch drag failed: ${stPhone0.az} -> ${stPhoneTurn.az}`);
    phonePanels.push({ label: `2. Touch Drag (az=${stPhoneTurn.az}°, d=${stPhoneTurn.dist})`, buf: await captureHeroJpeg(page) });

    // Two-finger pinch zoom in
    await clickAngleBtn(page, 'Front');
    await page.evaluate(async () => { await window.__shell.showroom.instance.settle(); });
    const stBeforePinch = await getStats(page);
    await page.evaluate(async () => {
      const el = document.querySelector('.livery-hero');
      const r = el.getBoundingClientRect();
      const cx = r.left + r.width * 0.5;
      const cy = r.top + r.height * 0.5;
      const fire = (type, id, x, y, primary) => el.dispatchEvent(new PointerEvent(type, {
        bubbles: true, cancelable: true, pointerId: id, pointerType: 'touch', isPrimary: primary,
        clientX: x, clientY: y, buttons: type === 'pointerup' ? 0 : 1,
      }));
      fire('pointerdown', 31, cx - 35, cy, true);
      fire('pointerdown', 32, cx + 35, cy, false);
      for (let i = 1; i <= 12; i++) {
        const half = 35 + i * 9;
        fire('pointermove', 31, cx - half, cy, true);
        fire('pointermove', 32, cx + half, cy, false);
        await new Promise((r2) => setTimeout(r2, 18));
      }
      fire('pointerup', 31, cx - 143, cy, true);
      fire('pointerup', 32, cx + 143, cy, false);
    });
    await page.evaluate(async () => { await window.__shell.showroom.instance.settle(); });
    const stAfterPinch = await getStats(page);
    assert.ok(stAfterPinch.dist < stBeforePinch.dist - 0.8, `Phone pinch zoom failed: ${stBeforePinch.dist} -> ${stAfterPinch.dist}`);
    phonePanels.push({ label: `3. Two-Finger Pinch Zoom (d=${stAfterPinch.dist} from ${stBeforePinch.dist})`, buf: await captureHeroJpeg(page) });

    // Tap-to-pick suitChest on phone
    await clickAngleBtn(page, 'Front');
    await page.evaluate(async () => { await window.__shell.showroom.instance.settle(); });
    const tapRes = await page.evaluate(() => {
      const inst = window.__shell.showroom.instance;
      const list = inst.projectSlot('suitChest') || [];
      if (!list.length) return null;
      const el = document.querySelector('.livery-hero');
      const r = el.getBoundingClientRect();
      const x = r.left + list[0].cx;
      const y = r.top + list[0].cy;
      el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 41, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y, buttons: 1 }));
      el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerId: 41, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y, buttons: 0 }));
      return {
        sel: document.querySelector('.livery-reticle')?.dataset.selected || null,
        vis: Number(document.querySelector('.livery-reticle')?.dataset.selectedVisible || '0'),
        listSlot: document.querySelector('.livery-slot.on')?.dataset.slot || null,
      };
    });
    assert.ok(tapRes && tapRes.sel === 'suitChest' && tapRes.listSlot === 'suitChest' && tapRes.vis >= 1, `Phone tap-to-pick failed: ${JSON.stringify(tapRes)}`);
    phonePanels.push({ label: `4. Phone Tap Pick: ${tapRes.sel} (vis=${tapRes.vis})`, buf: await captureHeroJpeg(page) });

    // Phone 60 fps touch drag
    const phoneFps = await measureDragFps(page, 'touch', 1500);
    report.metrics.phoneDrag = phoneFps;
    assert.ok(phoneFps.renderFps >= 55, `Phone drag FPS too low: ${JSON.stringify(phoneFps)}`);

    const stPhoneEnd = await getStats(page);
    assert.equal(stPhoneEnd.driverRepaints - stPhone0.driverRepaints, 0, 'Phone driver repainted during touch interaction');
    assert.equal(stPhoneEnd.glLinks - stPhone0.glLinks, 0, `Phone driver linked ${stPhoneEnd.glLinks - stPhone0.glLinks} shaders during touch interaction`);
    assert.equal(stPhoneEnd.programs - stPhone0.programs, 0, 'Phone driver program count changed during touch interaction');
    pass('Phone tier touch drag, pinch, tap-pick, 60 fps, 0 driver_body*.glb', `renderFps=${phoneFps.renderFps}, pinch=${stBeforePinch.dist}->${stAfterPinch.dist}`);

    report.sheets.push(await composeSheet(browser, phonePanels, 2, 'phone-tier.jpg', 360, 460));
    await ctx.close();
  }

  // =========================================================================
  // 4. PREFERS-REDUCED-MOTION: No auto-rotation on Car or Driver + 0 idle frames
  // =========================================================================
  console.log('\n=== 4. Prefers-reduced-motion ===');
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 820 }, deviceScaleFactor: 1, reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => report.errors.push(`reduced-motion pageerror: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error') report.errors.push(`reduced-motion console: ${m.text()}`); });

    await page.goto(`${baseUrl}/dev/screen.html?screen=livery&team=ferrari`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => window.__ready === true && window.__shell && window.__shell.showroom && window.__shell.showroom.instance, { timeout: 20000 });
    await page.evaluate(async () => { await window.__shell.showroom.instance.settle(); });
    await page.waitForTimeout(200);
    const carRm0 = await getStats(page);
    await page.waitForTimeout(4200);
    const carRm1 = await getStats(page);
    assert.ok(Math.abs(carRm1.az - carRm0.az) < 0.05, `Car auto-rotated under prefers-reduced-motion: ${carRm0.az} -> ${carRm1.az}`);

    const drvBtn = page.locator('.livery-sw-main button', { hasText: /^\s*Driver\s*$/i }).first();
    await drvBtn.click();
    await waitForDriverReady(page);
    const drvRm0 = await getStats(page);
    await page.waitForTimeout(1200);
    const drvRm1 = await getStats(page);
    assert.ok(Math.abs(drvRm1.az - drvRm0.az) < 0.05, `Driver auto-rotated under prefers-reduced-motion: ${drvRm0.az} -> ${drvRm1.az}`);
    assert.equal(drvRm1.frames - drvRm0.frames, 0, `Driver rendered frames while idle under reduced motion`);
    pass('Reduced motion: 0 auto-rotation (Car + Driver) and 0 Driver idle frames', `carAz=${carRm0.az}->${carRm1.az}, drvAz=${drvRm0.az}->${drvRm1.az}, drvIdleFrames=${drvRm1.frames - drvRm0.frames}`);

    await ctx.close();
  }

  assert.equal(report.errors.length, 0, `Console/page errors encountered:\n${report.errors.join('\n')}`);
  pass('Zero console and page errors across all runs');

  fs.writeFileSync(path.join(OUT_DIR, 'report.json'), JSON.stringify(report, null, 2));
  console.log(`\nALL CHECKS PASSED (${report.checks.length} checks, ${report.sheets.length} JPEG sheets written to out/driver_modeler/interactive/)`);
} finally {
  await browser.close();
  server.close();
}
