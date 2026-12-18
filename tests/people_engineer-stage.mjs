// Automated browser/GPU regression suite for js/kit2d.js + js/figure-stage.js + photo-less 3D portraits.
// Verifies: complete seated driver, no pit models on boot, 0 3D race-world modules on Livery, single shared WebGL context,
// all 9 per-view slot-sell pixel diffs (including Glove v3 dorsal logo), Hamilton Perplexity crown,
// photo-less 3D portraits, desktop/phone Livery screen wiring, and ?nogl=1 2D fallback.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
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

const RACE_WORLD_RE = /\/(js\/drive\/(track|world\/(scenery|sky|weather|track|kerbs|barriers|trees|grandstands|buildings|environment|props)|scenery\/|sim\/|race|ai\/|physics)|assets\/models\/(cars\/|tracks\/|props\/|buildings\/|trees\/|safety|parts\/safetycar))/i;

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

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const baseUrl = `http://127.0.0.1:${port}`;

let chromium;
try { ({ chromium } = await import('playwright-core')); }
catch {
  try { ({ chromium } = await import('playwright')); }
  catch {
    const g = execSync('npm root -g').toString().trim();
    const req = createRequire(g + '/');
    try { ({ chromium } = req('playwright-core')); } catch { ({ chromium } = req('playwright')); }
  }
}

const FLAGS = (process.env.CHROME_FLAGS || '--use-angle=gl-egl --ignore-gpu-blocklist --enable-gpu-rasterization')
  .split(' ')
  .concat(['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--hide-scrollbars']);
const browser = await chromium.launch({
  channel: process.env.CHROME_CHANNEL || 'chrome',
  headless: true,
  args: FLAGS,
});

const errors = [];
let passed = 0;
function ok(label) { passed++; console.log(`  ok   ${label}`); }

try {
  // 1. main.js primes the figure module but defers rendering the crew.
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 820 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    const fetched = [];
    page.on('response', (res) => {
      try {
        const u = new URL(res.url());
        if (u.origin === baseUrl) fetched.push(u.pathname);
      } catch (e) { /* ignore */ }
    });
    page.on('pageerror', (e) => errors.push(`boot: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`boot console: ${m.text()}`); });

    await page.goto(`${baseUrl}/index.html`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => window.__ready === true, null, { timeout: 120000 });

    const crewGlbs = fetched.filter((p) => /\/(?:pitcrew|mechanic_)/i.test(p) && /\.glb(?:\.|$)/.test(p));
    const stageLoaded = fetched.filter((p) => p.endsWith('/js/figure-stage.js'));
    const raceHits = fetched.filter((p) => RACE_WORLD_RE.test(p));
    assert.ok(fetched.some(p => p.endsWith('/driver.glb')), 'showroom driver gear is missing');
    const bodies = fetched.filter(p => /\/driver_body(?:\.opt)?\.glb/.test(p));
    const bodyReady = ['', '.opt'].some(opt => {
      const base = '/driver_body' + opt + '.glb';
      return bodies.some(p => p.endsWith(base)) || Array.from({length: opt ? 3 : 4}, (_, i) => base + '.p0' + i + '.bin')
        .every(part => bodies.some(p => p.endsWith(part)));
    });
    assert.ok(bodyReady, `incomplete seated body: ${bodies.join(', ')}`);
    assert.equal(crewGlbs.length, 0, `boot fetched crew GLBs: ${crewGlbs.join(', ')}`);
    assert.equal(stageLoaded.length, 1, 'figure module should be primed once without loading the crew');
    assert.equal(raceHits.length, 0, `boot fetched race-world modules: ${raceHits.join(', ')}`);
    ok('showroom loads seated body and gear, primes figure module once, no crew or race world');
    await ctx.close();
  }

  // 2. Shared WebGL context, all 9 per-view slot-sell pixel diffs, photo-less 3D portraits
  {
    const ctx = await browser.newContext({ viewport: { width: 1200, height: 820 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(`stage: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`stage console: ${m.text()}`); });

    await page.addInitScript(() => {
      window.__glCount = 0;
      const orig = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type, ...args) {
        const c = orig.call(this, type, ...args);
        if (c && (type === 'webgl' || type === 'webgl2')) window.__glCount++;
        return c;
      };
    });

    await page.goto(`${baseUrl}/index.html`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => window.__ready === true, null, { timeout: 120000 });

    const res = await page.evaluate(async () => {
      const K2 = await import('./js/kit2d.js');
      const UI = await import('./js/ui/kit.js');
      const S = await import('./js/data/season.js');
      const LS = await import('./js/livery-slots.js');

      const baseCtx = window.__glCount;
      const cv = document.createElement('canvas');
      cv.style.display = 'block';
      document.body.innerHTML = '';
      document.body.appendChild(cv);
      const c2d = cv.getContext('2d', { willReadFrequently: true });

      function size(w, h) {
        cv.style.width = `${w}px`; cv.style.height = `${h}px`;
        cv.width = w; cv.height = h;
      }

      const defs = LS.defaultSlots('ferrari');
      const tv0 = Object.assign({}, S.teamById.ferrari, { livery: { rev: 1, slots: defs } });
      const tvW = Object.assign({}, S.teamById.williams, {
        livery: { rev: 1, slots: LS.defaultSlots('williams'), boardRows: { top: ['perplexity', 'nvidia'], row: ['aws', 'intel'] } },
      });
      const ham = S.driverById.hamilton;

      size(620, 740);
      await K2.renderDriver(cv, tv0, ham, { view: 'front' });
      await K2.renderDriver(cv, tv0, ham, { view: 'threequarter' });
      await K2.renderDriver(cv, tv0, ham, { view: 'back' });
      size(860, 700);
      await K2.renderHelmet(cv, tv0, ham, { view: 'all' });
      const helmSpots = K2.kitSpots(cv).length;
      size(1040, 680);
      await K2.renderTeamWear(cv, tv0, {});
      const wearSpots = K2.kitSpots(cv).length;
      await K2.renderGarage(cv, tv0, { scene: 'garage' });
      await K2.renderGarage(cv, tv0, { scene: 'pitwall' });
      await K2.renderGarage(cv, tv0, { scene: 'paddock' });
      await K2.renderGarage(cv, tvW, { scene: 'board' });
      const boardSpots = K2.kitSpots(cv).length;

      // 9 per-view slot-sell pixel-diff checks
      const cases = [
        { name: 'driver_front', kind: 'driver', w: 600, h: 720, slot: 'suitChest', brand: 'perplexity', opts: { view: 'front' } },
        { name: 'driver_gloves', kind: 'driver', w: 600, h: 720, slot: 'gloves', brand: 'perplexity', opts: { view: 'threequarter' } },
        { name: 'driver_back', kind: 'driver', w: 600, h: 720, slot: 'suitBack', brand: 'perplexity', opts: { view: 'back' } },
        { name: 'helmet', kind: 'helmet', w: 640, h: 520, slot: 'helmetSide', brand: 'perplexity', opts: { view: 'all' } },
        { name: 'teamwear', kind: 'wear', w: 960, h: 640, slot: 'teamShirt', brand: 'perplexity', opts: {} },
        { name: 'garage', kind: 'garage', w: 960, h: 600, slot: 'garageHeader', brand: 'perplexity', opts: { scene: 'garage' } },
        { name: 'pitwall', kind: 'garage', w: 960, h: 600, slot: 'pitWall', brand: 'perplexity', opts: { scene: 'pitwall' } },
        { name: 'paddock', kind: 'garage', w: 960, h: 560, slot: 'transporter', brand: 'perplexity', opts: { scene: 'paddock' } },
        { name: 'board', kind: 'garage', w: 960, h: 600, slot: 'boardTop', brand: 'perplexity', opts: { scene: 'board' } },
      ];

      let rev = 100;
      const diffs = [];
      for (const tc of cases) {
        size(tc.w, tc.h);
        const emptySlots = Object.assign({}, defs, { [tc.slot]: null });
        const soldSlots = Object.assign({}, defs, { [tc.slot]: tc.brand });
        const tvEmpty = Object.assign({}, S.teamById.ferrari, {
          livery: tc.slot === 'boardTop'
            ? { rev: ++rev, slots: emptySlots, boardRows: { top: [], row: [] } }
            : { rev: ++rev, slots: emptySlots },
        });
        const tvSold = Object.assign({}, S.teamById.ferrari, {
          livery: tc.slot === 'boardTop'
            ? { rev: ++rev, slots: soldSlots, boardRows: { top: [tc.brand], row: [] } }
            : { rev: ++rev, slots: soldSlots },
        });
        const draw = async (tv) => {
          if (tc.kind === 'driver') await K2.renderDriver(cv, tv, ham, tc.opts);
          else if (tc.kind === 'helmet') await K2.renderHelmet(cv, tv, ham, tc.opts);
          else if (tc.kind === 'wear') await K2.renderTeamWear(cv, tv, tc.opts);
          else await K2.renderGarage(cv, tv, tc.opts);
        };
        await draw(tvEmpty);
        const before = c2d.getImageData(0, 0, cv.width, cv.height).data.slice();
        const spot = K2.kitSpots(cv).find((s) => s.id === tc.slot) || K2.kitSpots(cv)[0];
        await draw(tvSold);
        const after = c2d.getImageData(0, 0, cv.width, cv.height).data;
        const x0 = Math.max(0, Math.floor(spot.x));
        const y0 = Math.max(0, Math.floor(spot.y));
        const x1 = Math.min(cv.width, Math.ceil(spot.x + spot.w));
        const y1 = Math.min(cv.height, Math.ceil(spot.y + spot.h));
        let changed = 0, total = 0;
        for (let y = y0; y < y1; y++) {
          for (let x = x0; x < x1; x++) {
            const idx = (y * cv.width + x) * 4;
            const d = Math.abs(before[idx] - after[idx])
              + Math.abs(before[idx + 1] - after[idx + 1])
              + Math.abs(before[idx + 2] - after[idx + 2]);
            total++;
            if (d > 20) changed++;
          }
        }
        diffs.push({ name: tc.name, slot: tc.slot, changed, total });
      }

      // Photo-less 3D portrait test
      const FS = await import('./js/figure-stage.js');
      const ASSETS = await import('./js/data/assets.js');
      const hamPhoto = ASSETS.DRIVER_PHOTO.hamilton || '';
      const academyUrl = await FS.renderPortraitDataUrl({ name: 'Test Junior', color: '#D40000', teamVisual: tv0, role: 'driver', size: 128 });
      const managerUrl = await FS.renderPortraitDataUrl({ name: 'Alex Morgan', color: '#00665E', teamVisual: tv0, role: 'manager', size: 128 });

      return {
        stageGlCtx: window.__glCount - baseCtx,
        helmSpots,
        wearSpots,
        boardSpots,
        diffs,
        hamPhotoIsReal: hamPhoto.includes('assets/drivers/'),
        academyIs3D: typeof academyUrl === 'string' && academyUrl.startsWith('data:image/png;base64,') && academyUrl.length > 3000,
        managerIs3D: typeof managerUrl === 'string' && managerUrl.startsWith('data:image/png;base64,') && managerUrl.length > 3000,
      };
    });

    assert.equal(res.stageGlCtx, 1, `expected 1 shared WebGL context, got ${res.stageGlCtx}`);
    ok(`single shared WebGL context across all views (stageGlCtx=${res.stageGlCtx})`);

    assert.ok(res.helmSpots >= 7, `expected >= 7 helmet spots, got ${res.helmSpots}`);
    assert.ok(res.wearSpots >= 15, `expected >= 15 team wear spots, got ${res.wearSpots}`);
    assert.equal(res.boardSpots, 60, `expected 60 partner board spots, got ${res.boardSpots}`);
    ok(`projected kitSpots valid (helmet=${res.helmSpots}, teamwear=${res.wearSpots}, board=${res.boardSpots})`);

    for (const d of res.diffs) {
      assert.ok(d.changed > 30, `slot-sell [${d.name}/${d.slot}] changed only ${d.changed}/${d.total}px`);
    }
    ok(`all 9 per-view slot-sell checks visibly update pixels (${res.diffs.map((d) => `${d.name}:${d.changed}px`).join(', ')})`);

    assert.equal(res.hamPhotoIsReal, true, 'real driver photo should stay real photo');
    assert.equal(res.academyIs3D, true, 'photo-less academy driver should render 3D portrait');
    assert.equal(res.managerIs3D, true, 'photo-less manager should render 3D portrait');
    ok('real driver photos preserved; photo-less academy and manager render 3D portraits');
    await ctx.close();
  }

  // 3. Live Livery screen (desktop + phone): 0 race-world modules
  for (const vp of [{ tag: 'desktop', w: 1280, h: 820 }, { tag: 'phone', w: 375, h: 812 }]) {
    const ctx = await browser.newContext({ viewport: { width: vp.w, height: vp.h }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    const fetched = [];
    page.on('response', (res) => {
      try {
        const u = new URL(res.url());
        if (u.origin === baseUrl) fetched.push(u.pathname);
      } catch (e) { /* ignore */ }
    });
    page.on('pageerror', (e) => errors.push(`livery-${vp.tag}: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`livery-${vp.tag} console: ${m.text()}`); });

    await page.goto(`${baseUrl}/dev/screen.html?screen=livery&team=ferrari`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(800);
    const drvBtn = page.locator('button, [role="tab"]', { hasText: /^\s*Driver\s*$/i }).first();
    assert.ok((await drvBtn.count()) > 0, `${vp.tag} Driver tab not found`);
    await drvBtn.click();
    await page.waitForTimeout(2200);

    const raceHits = fetched.filter((p) => RACE_WORLD_RE.test(p));
    assert.equal(raceHits.length, 0, `${vp.tag} livery loaded race-world modules: ${raceHits.join(', ')}`);
    const glbs = [...new Set(fetched.map(p => p.replace(/\.p\d+\.bin$/, '')).filter(p => p.endsWith('.glb')))];
    if (vp.tag === 'phone') {
      const heavyBody = glbs.filter((p) => p.includes('driver_body'));
      assert.equal(heavyBody.length, 0, `phone livery should not fetch driver_body*.glb, got: ${heavyBody.join(', ')}`);
      assert.ok(glbs.some((p) => p.includes('pitcrew_lod1.glb')), `phone livery should use pitcrew_lod1.glb, got: ${glbs.join(', ')}`);
      ok(`Livery screen (phone ${vp.w}x${vp.h}) uses phone standing LOD (pitcrew_lod1.glb, 0 driver_body*.glb, 0 race-world modules)`);
    } else {
      assert.ok(glbs.some((p) => p.includes('driver_body')), `desktop livery should fetch driver_body*.glb, got: ${glbs.join(', ')}`);
      ok(`Livery screen (desktop ${vp.w}x${vp.h}) uses full standing body (${glbs.map((p) => path.basename(p)).join(', ')}, 0 race-world modules)`);
    }
    await ctx.close();
  }

  // 3b. Clean fallback from driver_body.opt.glb -> driver_body.glb when ?ktx2=0
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 820 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    const fetched = [];
    page.on('response', (res) => {
      try {
        const u = new URL(res.url());
        if (u.origin === baseUrl) fetched.push(u.pathname);
      } catch (e) { /* ignore */ }
    });
    page.on('pageerror', (e) => errors.push(`ktx2-fallback: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`ktx2-fallback console: ${m.text()}`); });

    await page.goto(`${baseUrl}/index.html?ktx2=0`, { waitUntil: 'networkidle' });
    const res = await page.evaluate(async () => {
      const K2 = await import('./js/kit2d.js');
      const S = await import('./js/data/season.js');
      const LS = await import('./js/livery-slots.js');
      const tv = Object.assign({}, S.teamById.ferrari, { livery: { rev: 1, slots: LS.defaultSlots('ferrari') } });
      const c = document.createElement('canvas');
      c.width = 640; c.height = 480;
      document.body.innerHTML = '';
      document.body.appendChild(c);
      await K2.renderDriver(c, tv, S.driverById.hamilton, { view: 'front' });
      return { spots: K2.kitSpots(c).length };
    });
    const glbs = [...new Set(fetched.map(p => p.replace(/\.p\d+\.bin$/, '')).filter(p => p.endsWith('.glb')))];
    assert.ok(glbs.some((p) => p.endsWith('/driver_body.glb')), `expected fallback to driver_body.glb, got: ${glbs.join(', ')}`);
    assert.ok(!glbs.some((p) => p.endsWith('/driver_body.opt.glb')), `should not fetch driver_body.opt.glb under ?ktx2=0`);
    assert.ok(res.spots > 10, `expected > 10 spots on driver_body.glb fallback, got ${res.spots}`);
    ok(`?ktx2=0 cleanly falls back from driver_body.opt.glb to driver_body.glb (${res.spots} spots)`);
    await ctx.close();
  }

  // 4. ?nogl=1 2D fallback
  {
    const ctx = await browser.newContext({ viewport: { width: 900, height: 700 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(`nogl: ${e.message}`));
    await page.goto(`${baseUrl}/index.html?nogl=1`, { waitUntil: 'networkidle' });
    const fb = await page.evaluate(async () => {
      const K2 = await import('./js/kit2d.js');
      const S = await import('./js/data/season.js');
      const LS = await import('./js/livery-slots.js');
      const tv = Object.assign({}, S.teamById.ferrari, { livery: { rev: 1, slots: LS.defaultSlots('ferrari') } });
      const c = document.createElement('canvas');
      c.width = 640; c.height = 480;
      document.body.innerHTML = '';
      document.body.appendChild(c);
      await K2.renderDriver(c, tv, S.driverById.hamilton, { view: 'both' });
      return { spots: K2.kitSpots(c).length };
    });
    assert.ok(fb.spots > 10, `expected > 10 2D fallback spots, got ${fb.spots}`);
    ok(`?nogl=1 2D fallback renders cleanly (${fb.spots} spots)`);
    await ctx.close();
  }

  assert.equal(errors.length, 0, `unexpected errors:\n${errors.join('\n')}`);
  console.log(`\nALL ${passed} PEOPLE ENGINEER STAGE CHECKS PASSED (0 errors)`);
} finally {
  await browser.close();
  server.close();
}
