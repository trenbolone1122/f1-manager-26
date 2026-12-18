// GPU capture & verification harness for people_engineer (run on rp-render-1201-0716 via tools/pod.sh).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = path.join(ROOT, 'out/people_engineer');
fs.mkdirSync(OUT, { recursive: true });

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.webp': 'image/webp', '.json': 'application/json',
  '.woff2': 'font/woff2', '.glb': 'model/gltf-binary', '.hdr': 'application/octet-stream',
  '.ktx2': 'image/ktx2', '.wasm': 'application/wasm', '.bin': 'application/octet-stream',
};

const requestedUrls = [];
const requestedItems = [];
const server = http.createServer((req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0]);
  requestedUrls.push(p);
  const f = path.join(ROOT, p === '/' ? 'index.html' : p);
  if (!f.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  fs.readFile(f, (e, data) => {
    if (e) { res.writeHead(404); return res.end('not found'); }
    requestedItems.push({ path: p, bytes: data.length });
    res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(data);
  });
});

// 3D race-world modules & assets that MUST NEVER load in menus (note: js/circuits/*.js are 2D calendar metadata loaded by index.html career shell)
const RACE_WORLD_RE = /\/(js\/drive\/(track|world\/(scenery|sky|weather|track|kerbs|barriers|trees|grandstands|buildings|environment|props)|scenery\/|sim\/|race|ai\/|physics)|assets\/models\/(cars\/|tracks\/|props\/|buildings\/|trees\/|safety|parts\/safetycar))/i;
function summarizeNetwork(tag, items) {
  let total = 0, glbBytes = 0, jsBytes = 0, imgBytes = 0, otherBytes = 0;
  const glbs = [];
  const driveJs = [];
  const raceHits = [];
  for (const it of items) {
    total += it.bytes;
    if (it.path.endsWith('.glb')) { glbBytes += it.bytes; glbs.push(`${path.basename(it.path)} (${(it.bytes / 1024).toFixed(1)} KB)`); }
    else if (it.path.endsWith('.js') || it.path.endsWith('.mjs')) {
      jsBytes += it.bytes;
      if (it.path.startsWith('/js/drive/')) driveJs.push(it.path.replace('/js/drive/', ''));
    }
    else if (/\.(png|jpg|jpeg|webp|svg|ktx2|hdr)$/i.test(it.path)) imgBytes += it.bytes;
    else otherBytes += it.bytes;
    if (RACE_WORLD_RE.test(it.path)) raceHits.push(it.path);
  }
  console.log(`NET [${tag}]: total=${(total / 1024).toFixed(1)} KB (${items.length} reqs) | glb=${(glbBytes / 1024).toFixed(1)} KB [${glbs.join(', ') || 'none'}] | js=${(jsBytes / 1024).toFixed(1)} KB | img=${(imgBytes / 1024).toFixed(1)} KB | driveJs=[${driveJs.join(', ') || 'none'}] | raceWorldHits=${raceHits.length}`);
  if (raceHits.length) errors.push(`[${tag}] unexpected race-world assets fetched: ${raceHits.join(', ')}`);
  return { total, glbBytes, jsBytes, imgBytes, glbs, driveJs, raceHits };
}
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const baseUrl = `http://127.0.0.1:${port}`;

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

const errors = [];
let label = 'boot';
function wireLogs(page) {
  page.on('console', m => { if (m.type() === 'error') errors.push(`[${label}:console] ${m.text().slice(0, 400)}`); });
  page.on('pageerror', e => errors.push(`[${label}:pageerror] ${String((e && e.stack) || e).slice(0, 500)}`));
  page.on('response', r => { if (r.status() >= 400) errors.push(`[${label}:http ${r.status()}] ${r.url().slice(0, 200)}`); });
}

// ---------------------------------------------------------------------------
// 1. Check index.html boot: zero console errors & figure-stage lazy (0 standing-figure GLBs)
// ---------------------------------------------------------------------------
{
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  wireLogs(page);
  requestedUrls.length = 0;
  requestedItems.length = 0;
  await page.goto(`${baseUrl}/index.html`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  const peopleGlbsOnBoot = requestedUrls.filter(u => /(?:driver_body|pitcrew|\/driver\.glb)/i.test(u));
  const stageOnBoot = requestedUrls.filter(u => u.endsWith('/js/figure-stage.js'));
  console.log(`CHECK boot index.html: peopleGlbs=${peopleGlbsOnBoot.length} stageLoaded=${stageOnBoot.length}`);
  summarizeNetwork('boot_index', requestedItems);
  if (peopleGlbsOnBoot.length > 0) errors.push(`[boot] unexpected standing-figure GLB fetched on index.html boot: ${peopleGlbsOnBoot.join(', ')}`);
  if (stageOnBoot.length > 0) errors.push(`[boot] figure-stage.js eagerly loaded on index.html boot`);
  await page.close();
}

// ---------------------------------------------------------------------------
// 2. Studio direct captures of all kit2d views (via clean test page using index.html importmap)
// ---------------------------------------------------------------------------
{
  label = 'studio';
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 }, deviceScaleFactor: 2 });
  wireLogs(page);

  // Instrument WebGL context count before page scripts run
  await page.addInitScript(() => {
    window.__glContexts = 0;
    const orig = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
      const ctx = orig.call(this, type, ...rest);
      if (ctx && (type === 'webgl2' || type === 'webgl' || type === 'experimental-webgl')) {
        window.__glContexts++;
      }
      return ctx;
    };
  });

  await page.goto(`${baseUrl}/index.html`, { waitUntil: 'networkidle' });
  const baseGlContexts = await page.evaluate(() => {
    const base = window.__glContexts || 0;
    document.body.innerHTML = '';
    document.body.style.cssText = 'margin:0;padding:0;background:#0d0f14;overflow:hidden;';
    const cv = document.createElement('canvas');
    cv.id = 'stage';
    cv.style.display = 'block';
    document.body.appendChild(cv);
    return base;
  });
  console.log(`STUDIO base WebGL contexts from index.html boot: ${baseGlContexts}`);

  const shots = [
    // Suit views for 3+ teams incl. career-signed partners + Gucci Racing Alpine + close-up
    { file: 'suit_ferrari_both.png', w: 1000, h: 660, kind: 'driver', team: 'ferrari', driver: 'hamilton', opts: { view: 'both' } },
    { file: 'suit_ferrari_front.png', w: 620, h: 740, kind: 'driver', team: 'ferrari', driver: 'hamilton', opts: { view: 'front' } },
    { file: 'suit_ferrari_threequarter.png', w: 620, h: 740, kind: 'driver', team: 'ferrari', driver: 'hamilton', opts: { view: 'threequarter' } },
    { file: 'suit_ferrari_back.png', w: 620, h: 740, kind: 'driver', team: 'ferrari', driver: 'hamilton', opts: { view: 'back' } },
    { file: 'suit_ferrari_closeup.png', w: 720, h: 720, kind: 'driver', team: 'ferrari', driver: 'hamilton', opts: { view: 'torso' } },
    { file: 'suit_ferrari_legs.png', w: 720, h: 720, kind: 'driver', team: 'ferrari', driver: 'hamilton', opts: { view: 'legs' } },
    { file: 'suit_mclaren_both.png', w: 1000, h: 660, kind: 'driver', team: 'mclaren', driver: 'norris', opts: { view: 'both' } },
    { file: 'suit_mclaren_threequarter.png', w: 620, h: 740, kind: 'driver', team: 'mclaren', driver: 'norris', opts: { view: 'threequarter' } },
    { file: 'suit_williams_career_both.png', w: 1000, h: 660, kind: 'driver', team: 'williams_career', driver: 'sainz', opts: { view: 'both', highlight: 'suitChest' } },
    { file: 'suit_alpine_gucci_both.png', w: 1000, h: 660, kind: 'driver', team: 'alpine_gucci', driver: 'gasly', opts: { view: 'both' } },
    // Helmet 3D views (Hamilton Perplexity crown!)
    { file: 'helmet_hamilton_all.png', w: 860, h: 720, kind: 'helmet', team: 'ferrari', driver: 'hamilton', opts: { view: 'all' } },
    // Team wear (modelled pitcrew.glb + sculpted shirt/jacket/caps/headset)
    { file: 'teamwear_ferrari.png', w: 1100, h: 720, kind: 'wear', team: 'ferrari', opts: {} },
    { file: 'teamwear_williams_career.png', w: 1100, h: 720, kind: 'wear', team: 'williams_career', opts: { highlight: 'crewSuit' } },
    // All 4 garage scenes + combined kit view
    { file: 'garage_ferrari.png', w: 1100, h: 700, kind: 'garage', team: 'ferrari', opts: { scene: 'garage' } },
    { file: 'garage_williams_career.png', w: 1100, h: 700, kind: 'garage', team: 'williams_career', opts: { scene: 'garage' } },
    { file: 'pitwall_ferrari.png', w: 1100, h: 700, kind: 'garage', team: 'ferrari', opts: { scene: 'pitwall' } },
    { file: 'paddock_ferrari.png', w: 1100, h: 640, kind: 'garage', team: 'ferrari', opts: { scene: 'paddock' } },
    { file: 'board_williams.png', w: 1100, h: 700, kind: 'garage', team: 'williams_career', opts: { scene: 'board' } },
    { file: 'kit_newteam.png', w: 1000, h: 640, kind: 'kit', team: 'newteam_custom', opts: {} },
  ];

  const report = await page.evaluate(async (shotList) => {
    const K2 = await import('./js/kit2d.js');
    const S = await import('./js/data/season.js');
    const LS = await import('./js/livery-slots.js');

    function makeTeam(tag) {
      if (tag === 'williams_career') {
        const base = Object.assign({}, S.teamById.williams);
        const defs = LS.defaultSlots('williams');
        base.livery = {
          rev: 9,
          slots: Object.assign({}, defs, {
            suitChest: 'perplexity',
            suitChestLower: 'nvidia',
            suitAbdomen: 'rolex',
            suitCollar: 'santander',
            suitShoulder: 'apple',
            suitArm: 'perplexity',
            suitForearm: 'nvidia',
            suitBelt: 'rolex',
            suitSide: 'google',
            suitHip: 'apple',
            suitLeg: 'perplexity',
            suitKnee: 'nvidia',
            suitShin: 'santander',
            gloves: 'santander',
            boots: 'puma',
            suitBack: 'perplexity',
            driverCap: 'rolex',
            crewSuit: 'perplexity',
            crewHelmet: 'nvidia',
            teamShirt: 'perplexity',
            teamShirtUpper: 'rolex',
            teamShirtLower: 'nvidia',
            teamShirtCollar: 'santander',
            teamShirtBack: 'perplexity',
            teamShirtSleeve: 'apple',
            teamJacket: 'perplexity',
            teamJacketUpper: 'rolex',
            teamJacketLower: 'nvidia',
            teamJacketSleeve: 'apple',
            cap: 'perplexity',
            capSide: 'rolex',
            headset: 'bose',
            garageHeader: 'perplexity',
            pitGantry: 'nvidia',
            garage: 'perplexity',
            garageWallLeft: 'rolex',
            garageWallRight: 'apple',
            garageFloor: 'santander',
            garageCabinets: 'nvidia',
            tyreBlankets: 'pirelli',
            pitWall: 'perplexity',
            pitWallCanopy: 'nvidia',
            pitWallScreens: 'apple',
            pitWallSide: 'rolex',
            pitBoard: 'perplexity',
            backdrop: 'perplexity',
            transporter: 'perplexity',
            hospitality: 'rolex',
          }),
          boardRows: {
            top: ['perplexity', 'nvidia', 'rolex', 'apple', 'santander', 'google'],
            row: ['aws', 'intel', 'ibm', 'adobe', 'cisco', 'dell', 'lenovo', 'siemens', 'shell', 'dhl', 'pirelli', 'puma', 'bose', 'gulf', 'atlassian', 'barclays'],
          },
        };
        return base;
      }
      if (tag === 'alpine_gucci') {
        const base = Object.assign({}, S.teamById.alpine);
        base.name = 'Gucci Racing Alpine Formula One Team';
        base.look = 'gucci';
        base.logo = 'alpine-gucci';
        base.color = '#C8A064';
        base.color2 = '#4FB548';
        base.livery = {
          rev: 10,
          slots: Object.assign({}, LS.defaultSlots('alpine'), {
            suitChest: 'gucci', suitBack: 'gucci', suitCollar: 'kering', suitBelt: 'gucci',
            suitArm: 'kering', suitLeg: 'gucci', driverCap: 'gucci',
          }),
        };
        return base;
      }
      if (tag === 'newteam_custom') {
        return {
          id: 'team12',
          name: 'Apex Rivian F1 Team',
          short: 'Apex',
          code: 'APX',
          color: '#1b6e4e',
          color2: '#f4c542',
          livery: {
            rev: 1,
            design: 'chevron',
            colors: { base: '#1b6e4e', secondary: '#102820', accent: '#f4c542' },
            slots: {
              suitChest: 'rivian', suitBack: 'rivian', suitCollar: 'perplexity',
              suitBelt: 'zenith', suitArm: 'databricks', suitLeg: 'dhl',
              teamShirt: 'rivian', cap: 'rivian', garage: 'rivian', pitGantry: 'perplexity',
            },
            boardRows: { top: ['rivian', 'perplexity'], row: ['zenith', 'databricks', 'dhl'] },
          },
        };
      }
      return S.teamById[tag];
    }

    window.__renderShot = async (s) => {
      const cv = document.getElementById('stage');
      cv.style.width = s.w + 'px';
      cv.style.height = s.h + 'px';
      cv.width = s.w;
      cv.height = s.h;
      const tv = makeTeam(s.team);
      const drv = s.driver ? S.driverById[s.driver] : null;
      const t0 = performance.now();
      let ok = false;
      if (s.kind === 'driver') ok = await K2.renderDriver(cv, tv, drv, s.opts);
      else if (s.kind === 'helmet') ok = await K2.renderHelmet(cv, tv, drv, s.opts);
      else if (s.kind === 'wear') ok = await K2.renderTeamWear(cv, tv, s.opts);
      else if (s.kind === 'garage') ok = await K2.renderGarage(cv, tv, s.opts);
      else if (s.kind === 'kit') ok = await K2.renderKit(cv, tv);
      const ms = Math.round(performance.now() - t0);
      const spots = K2.kitSpots(cv);
      return { ok, ms, spotCount: spots.length, spotIds: [...new Set(spots.map(x => x.id))], glContexts: window.__glContexts };
    };

    // Verify partner slot-sell pixel diff across EVERY view type (driver, helmet, teamwear, garage, pitwall, paddock, board)!
    window.__checkAllViewSlotDiffs = async () => {
      const cv = document.getElementById('stage');
      const ctx = cv.getContext('2d', { willReadFrequently: true });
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
      const out = [];
      let rev = 100;
      for (const tc of cases) {
        cv.style.width = tc.w + 'px'; cv.style.height = tc.h + 'px'; cv.width = tc.w; cv.height = tc.h;
        const defs = LS.defaultSlots('ferrari');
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
        const run = async (tv) => {
          if (tc.kind === 'driver') await K2.renderDriver(cv, tv, S.driverById.hamilton, tc.opts);
          else if (tc.kind === 'helmet') await K2.renderHelmet(cv, tv, S.driverById.hamilton, tc.opts);
          else if (tc.kind === 'wear') await K2.renderTeamWear(cv, tv, tc.opts);
          else if (tc.kind === 'garage') await K2.renderGarage(cv, tv, tc.opts);
        };
        await run(tvEmpty);
        const sp = K2.kitSpots(cv).find(x => x.id === tc.slot) || { x: 0, y: 0, w: tc.w, h: tc.h };
        const k = cv.width / tc.w;
        const rx = Math.max(0, Math.floor(sp.x * k)), ry = Math.max(0, Math.floor(sp.y * k));
        const rw = Math.max(4, Math.min(cv.width - rx, Math.floor(sp.w * k)));
        const rh = Math.max(4, Math.min(cv.height - ry, Math.floor(sp.h * k)));
        const a = new Uint8ClampedArray(ctx.getImageData(rx, ry, rw, rh).data);
        await run(tvSold);
        const b = ctx.getImageData(rx, ry, rw, rh).data;
        let changed = 0;
        for (let i = 0; i < a.length; i += 4) {
          if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 24) changed++;
        }
        out.push({ name: tc.name, slot: tc.slot, changedPx: changed, totalPx: rw * rh });
      }
      return out;
    };

    return true;
  }, shots);

  for (const s of shots) {
    label = s.file;
    await page.setViewportSize({ width: s.w, height: s.h });
    const res = await page.evaluate((shot) => window.__renderShot(shot), s);
    await page.screenshot({ path: path.join(OUT, s.file) });
    const stageGl = res.glContexts - baseGlContexts;
    console.log(`SHOT ${s.file}: ok=${res.ok} ms=${res.ms} spots=${res.spotCount} (${res.spotIds.length} ids) stageGlCtx=${stageGl}`);
    if (!res.ok) errors.push(`[${s.file}] render returned false`);
    if (stageGl > 1) errors.push(`[${s.file}] figure-stage created >1 WebGL contexts: ${stageGl}`);
  }

  const diffs = await page.evaluate(() => window.__checkAllViewSlotDiffs());
  for (const d of diffs) {
    console.log(`CHECK slot-sell [${d.name}/${d.slot}]: changed=${d.changedPx}/${d.totalPx}px`);
    if (d.changedPx < 20) errors.push(`[slotDiff:${d.name}] ${d.slot} pixels barely changed (${d.changedPx})`);
  }

  // Check photo-less 3D portraits (academy driver, custom driver, manager) vs real driver photo
  label = 'portraits';
  await page.setViewportSize({ width: 920, height: 340 });
  const pInfo = await page.evaluate(async () => {
    const FS = await import('./js/figure-stage.js');
    const S = await import('./js/data/season.js');
    const ASSETS = await import('./js/data/assets.js');
    const items = [
      { label: 'Hamilton (real photo)', src: ASSETS.DRIVER_PHOTO.hamilton },
      { label: 'Academy driver (3D)', src: await FS.renderPortraitDataUrl({ name: 'Arvid Lindblad', color: '#11205E', teamVisual: S.teamById.redbull, role: 'driver', size: 160 }) },
      { label: 'Regen driver (3D)', src: await FS.renderPortraitDataUrl({ name: 'Luca Moretti', color: '#D40000', teamVisual: S.teamById.ferrari, role: 'driver', size: 160 }) },
      { label: 'Custom driver (3D)', src: await FS.renderPortraitDataUrl({ name: 'Maya Chen', color: '#1b6e4e', teamVisual: { id: 'team12', color: '#1b6e4e', livery: { base: '#1b6e4e', secondary: '#102820', accent: '#f4c542' } }, role: 'driver', size: 160 }) },
      { label: 'Player manager (3D)', src: await FS.renderPortraitDataUrl({ name: 'Alex Mercer', color: '#00665E', teamVisual: S.teamById.astonmartin, role: 'manager', size: 160 }) },
    ];
    document.body.innerHTML = `<div style="display:flex;gap:18px;padding:24px;background:#0d0f14;color:#eef2f8;font-family:sans-serif;align-items:flex-start;">
      ${items.map(it => `<div style="text-align:center;width:160px"><img src="${it.src}" style="width:140px;height:140px;border-radius:14px;object-fit:cover;border:1px solid #2b3242;background:#161a23"/><div style="margin-top:8px;font-size:13px">${it.label}</div></div>`).join('')}
    </div>`;
    await Promise.all(Array.from(document.querySelectorAll('img')).map(im => im.complete ? null : new Promise(r => { im.onload = r; im.onerror = r; })));
    return items.map(i => ({ label: i.label, len: (i.src || '').length }));
  });
  await page.screenshot({ path: path.join(OUT, 'portraits_photoless_3d.png') });
  console.log('SHOT portraits_photoless_3d.png:', JSON.stringify(pInfo));

  await page.close();
}

// ---------------------------------------------------------------------------
// 3. Live UI Screen Captures: Livery Screen (Desktop + 375px Phone) & New Team
// ---------------------------------------------------------------------------
async function captureLiveScreen(name, width, height, screenUrl, clickText) {
  label = name;
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: width <= 600 ? 1.5 : 1 });
  wireLogs(page);
  requestedItems.length = 0;
  const tNav = Date.now();
  await page.goto(`${baseUrl}${screenUrl}`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1400);
  let firstViewMs = null;
  if (clickText) {
    const btn = page.locator('button, [role="tab"]', { hasText: new RegExp(`^\\s*${clickText}\\s*$`, 'i') }).first();
    if (await btn.count()) {
      const tClick = Date.now();
      await btn.click();
      // Poll until the target 2D canvas has non-empty rendered 3D content or timeout
      try {
        await page.waitForFunction(() => {
          const cvs = Array.from(document.querySelectorAll('canvas'));
          return cvs.some(c => {
            if (c.width < 120 || c.height < 120) return false;
            try {
              const g = c.getContext('2d');
              if (!g) return false;
              const d = g.getImageData(Math.floor(c.width * 0.5), Math.floor(c.height * 0.5), 1, 1).data;
              return d[3] > 200 && (d[0] + d[1] + d[2]) > 45;
            } catch { return false; }
          });
        }, { timeout: 6000 });
        firstViewMs = Date.now() - tClick;
      } catch {
        firstViewMs = Date.now() - tClick;
      }
      await page.waitForTimeout(900);
    } else {
      console.warn(`WARN [${name}]: button "${clickText}" not found`);
    }
  }
  await page.screenshot({ path: path.join(OUT, name) });
  console.log(`SHOT ${name} (${width}x${height}) nav+idle=${Date.now() - tNav}ms firstViewMs=${firstViewMs ?? 'n/a'}`);
  summarizeNetwork(name, requestedItems);
  await page.close();
}

await captureLiveScreen('screen_livery_desktop.png', 1280, 820, '/dev/screen.html?screen=livery&team=ferrari', 'Driver');
await captureLiveScreen('screen_livery_phone.png', 375, 812, '/dev/screen.html?screen=livery&team=ferrari', 'Driver');
// Standalone phone-tier standing driver frame at 375px width (verifies pitcrew_lod1.glb standing LOD up close)
{
  label = 'suit_ferrari_phone_375.png';
  const page = await browser.newPage({ viewport: { width: 375, height: 520 }, deviceScaleFactor: 1.5 });
  wireLogs(page);
  requestedItems.length = 0;
  await page.goto(`${baseUrl}/index.html`, { waitUntil: 'networkidle' });
  const r = await page.evaluate(async () => {
    const K2 = await import('./js/kit2d.js');
    const S = await import('./js/data/season.js');
    const LS = await import('./js/livery-slots.js');
    const tv = Object.assign({}, S.teamById.ferrari, { livery: { rev: 1, slots: LS.defaultSlots('ferrari') } });
    document.body.innerHTML = '';
    document.body.style.cssText = 'margin:0;background:#0d0f14;overflow:hidden;';
    const cv = document.createElement('canvas');
    cv.style.cssText = 'display:block;width:375px;height:520px;';
    document.body.appendChild(cv);
    const t0 = performance.now();
    await K2.renderDriver(cv, tv, S.driverById.hamilton, { view: 'front' });
    return { ms: Math.round(performance.now() - t0), spots: K2.kitSpots(cv).length };
  });
  await page.screenshot({ path: path.join(OUT, 'suit_ferrari_phone_375.png') });
  console.log(`SHOT suit_ferrari_phone_375.png (375x520 @1.5x): ms=${r.ms} spots=${r.spots}`);
  summarizeNetwork('suit_ferrari_phone_375.png', requestedItems);
  await page.close();
}
await captureLiveScreen('screen_newteam_desktop.png', 1280, 820, '/dev/screen.html?screen=newteam&fixture=offseason', 'Suit');
await captureLiveScreen('screen_newteam_wear.png', 1280, 820, '/dev/screen.html?screen=newteam&fixture=offseason', 'Team wear');
await captureLiveScreen('screen_academy_portraits.png', 1280, 820, '/dev/screen.html?screen=academy&team=ferrari', null);

// ---------------------------------------------------------------------------
// 4. 2D Fallback verification (?nogl=1)
// ---------------------------------------------------------------------------
{
  label = 'fallback_2d';
  const page = await browser.newPage({ viewport: { width: 800, height: 600 }, deviceScaleFactor: 1 });
  wireLogs(page);
  await page.goto(`${baseUrl}/index.html?nogl=1`, { waitUntil: 'networkidle' });
  const ok2d = await page.evaluate(async () => {
    const K2 = await import('./js/kit2d.js');
    const S = await import('./js/data/season.js');
    const cv = document.createElement('canvas');
    cv.width = 600; cv.height = 500;
    document.body.innerHTML = '';
    document.body.appendChild(cv);
    const ok = await K2.renderDriver(cv, S.teamById.ferrari, S.driverById.hamilton, { view: 'front' });
    const sp = K2.kitSpots(cv);
    return { ok, spots: sp.length };
  });
  console.log(`CHECK 2D fallback (?nogl=1): ok=${ok2d.ok} spots=${ok2d.spots}`);
  if (!ok2d.ok || ok2d.spots < 8) errors.push(`[fallback_2d] failed: ${JSON.stringify(ok2d)}`);
  await page.close();
}

await browser.close();
server.close();

if (errors.length) {
  console.error('\nERRORS DETECTED:');
  for (const e of errors) console.error('  ' + e);
  process.exit(1);
}
console.log('\nALL GPU CAPTURES & CHECKS PASSED (0 errors)');
