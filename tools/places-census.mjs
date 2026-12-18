// Census & verification capture script for all 25 circuit place modules + Pit Complex.
// Captures real 1920x1080 high-tier frames (driven chase lap spots + architectural close-ups + watched TV/heli),
// checks place.stats (high + optional low budget check), runs programmatic track/pit-lane corridor intersection check,
// verifies 0 console errors & 0 post-ready shader links, then invokes tools/places-sheets.py to emit compact JPEG sheets.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync, spawnSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

function arg(name, def = null) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : def;
}

const ALL_CIRCUITS = [
  'albert-park', 'baku', 'barcelona', 'cota', 'hungaroring',
  'interlagos', 'jeddah', 'las-vegas', 'lusail', 'madring',
  'marina-bay', 'mexico-city', 'miami', 'monaco', 'montreal',
  'monza', 'red-bull-ring', 'sakhir', 'sepang', 'shanghai',
  'silverstone', 'spa', 'suzuka', 'yas-marina', 'zandvoort',
];
const FIVE_OMITTED = new Set(['baku', 'jeddah', 'las-vegas', 'marina-bay', 'monaco']);

const circuitsArg = arg('circuits', 'all');
const CIRCUITS = circuitsArg === 'all' ? ALL_CIRCUITS : (circuitsArg === 'none' ? [] : circuitsArg.split(',').map((s) => s.trim()).filter(Boolean));
const TAG = arg('tag', 'step1');
const OUT_DIR = path.resolve(ROOT, arg('out', 'out/prop_modeler/places'));
const SUFFIX = arg('suffix', '');
const SKY_OVERRIDE = arg('sky', '');
const WANT_PIT = arg('pit', '0') === '1';
const FORCE_ALL_PLACES = arg('force-all-places', '1') === '1';
const CHECK_LOW_BUDGET = arg('check-low', '0') === '1';
const CHECK_INTERSECT = arg('check-intersect', '1') === '1';
const LAP_CHECK = arg('lap-check', '0') === '1';
const SKIP_WATCH = arg('skip-watch', '0') === '1';
const KEEP_RAW = arg('keep-raw', '0') === '1';
const RAW_DIR = `/tmp/places_raw_${TAG}_${Date.now()}`;
const W = 1920, H = 1080;

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync(RAW_DIR, { recursive: true });

// Read current live PLACE_IDS from js/scenery/places/index.js so we accurately report omitted circuits
const liveIndexSrc = fs.readFileSync(path.join(ROOT, 'js/scenery/places/index.js'), 'utf8');
const livePlaceIds = new Set();
{
  const m = liveIndexSrc.match(/PLACE_IDS\s*=\s*new Set\(\[([\s\S]*?)\]\)/);
  if (m) {
    for (const hit of m[1].matchAll(/['"]([^'"]+)['"]/g)) livePlaceIds.add(hit[1]);
  }
}

// Per-circuit hero sightlines & landmark close-up targets (all verified against js/scenery/places/*.js).
// Each chase shot sets car at `s` (wrapped to circuit length).
// Each closeup shot places camera above `fromS` (or relative to `target`) looking directly at `target: [wx, wz, lookY]`.
const CIRCUIT_PLANS = {
  'albert-park': {
    time: 'day',
    chase: [
      { s: -75, label: 'Pit Complex & Paddock' },
      { s: 1400, label: 'CBD & Southbank Skyline' },
      { s: 4520, label: 'Aquatic Pavilion & St Kilda' },
    ],
    closeup: { fromS: 4460, elev: 18, target: [-465, 395, 10], fov: 36, label: 'Aquatic Pavilion Close-Up' },
    watch: { tvS: 4520, heliS: 1400, label: 'Aquatic Pavilion / CBD' },
  },
  'baku': {
    time: 'day',
    chase: [
      { s: -90, label: 'Pit Straight & Govt House' },
      { s: 2620, label: 'Old City Walls & Ramp' },
      { s: 3450, label: 'Maiden Tower & Flame Towers' },
      { s: 4950, label: 'Neftchilar Blvd & Crescent' },
    ],
    closeup: { fromS: 3480, elev: 22, target: [-496, 357, 16], fov: 38, label: 'Maiden Tower & Old City Close-Up' },
    closeup2: { fromS: 2950, elev: 32, target: [-1417, 1053, 85], fov: 36, label: 'Flame Towers Close-Up' },
    watch: { tvS: 2850, heliS: 3500, label: 'Old City / Maiden Tower' },
  },
  'barcelona': {
    time: 'day',
    chase: [
      { s: -75, label: 'Pit Complex & Control Tower' },
      { s: 140, label: 'Catalan Control Tower & Paddock' },
      { s: 1850, label: 'Montmelo Ridge Pavilion' },
    ],
    closeup: { fromS: 90, elev: 18, target: null, pitOffset: { s: 130, side: 'pit', off: 32, lookY: 16 }, fov: 40, label: 'Control Tower Close-Up' },
    watch: { tvS: 120, heliS: 1850, label: 'Pit Exit Tower / Ridge' },
  },
  'cota': {
    time: 'day',
    chase: [
      { s: -75, label: 'Pit Complex & Pit-Exit Tower' },
      { s: 380, label: '77m Observation Tower Vista' },
      { s: 2700, label: 'Grand Plaza & Esses Pavilions' },
    ],
    closeup: { fromS: 3300, elev: 28, target: [-530, 195, 38], fov: 38, label: 'Observation Tower Close-Up' },
    watch: { tvS: 350, heliS: 3400, label: 'Observation Tower / Plaza' },
  },
  'hungaroring': {
    time: 'day',
    chase: [
      { s: -75, label: 'Pit Complex & Hospitality Row' },
      { s: 120, label: 'Tri-Tone Control Tower' },
      { s: 2100, label: 'Mogyorod Crest Rotunda' },
    ],
    closeup: { fromS: 2150, elev: 20, target: [152, -407, 10], fov: 36, label: 'Crest Rotunda Close-Up' },
    watch: { tvS: 120, heliS: 2100, label: 'Control Tower / Rotunda' },
  },
  'interlagos': {
    time: 'day',
    chase: [
      { s: -75, label: 'Pit Complex & Paddock' },
      { s: 2280, label: 'Socorro & Veleiros Rim' },
      { s: 3240, label: 'Paulista High-Rise Bowl' },
    ],
    closeup: { fromS: 3240, elev: 26, lookAheadS: 3440, lookElev: 22, fov: 38, label: 'Paulista Bowl Towers Close-Up' },
    watch: { tvS: 3240, heliS: 2280, label: 'Paulista Bowl / Rim' },
  },
  'jeddah': {
    time: 'night',
    chase: [
      { s: -90, label: 'Pit Complex (Night)' },
      { s: 1450, label: 'Corniche & Theme Park' },
      { s: 2950, label: 'Al Rahma Mosque & Hairpin Dome' },
      { s: 4700, label: 'Red Sea Corniche Return' },
    ],
    closeup: { fromS: 2950, elev: 20, target: [-311, -1225, 14], fov: 36, label: 'Al Rahma Mosque Close-Up' },
    closeup2: { fromS: 3150, elev: 22, target: [-135, -1318, 12], fov: 40, label: 'Hairpin Dome & Marina Close-Up' },
    watch: { tvS: 3000, heliS: 2950, label: 'Mosque / Hairpin Marina' },
  },
  'las-vegas': {
    time: 'night',
    chase: [
      { s: -90, label: 'Pit Complex & Paddock (Night)' },
      { s: 1550, label: 'Sphere Arena Sector' },
      { s: 3300, label: 'Venetian & Strip Entry' },
      { s: 4350, label: 'Strip, Eiffel & Bellagio' },
    ],
    closeup: { fromS: 1620, elev: 28, target: [415, -500, 46], fov: 42, label: 'Sphere Close-Up' },
    closeup2: { fromS: 4400, elev: 24, target: [-493, 476, 48], fov: 40, label: 'Eiffel & Bellagio Close-Up' },
    watch: { tvS: 1600, heliS: 4300, label: 'Sphere / Strip' },
  },
  'lusail': {
    time: 'night',
    chase: [
      { s: -75, label: 'Pit Complex (Night)' },
      { s: 680, label: 'T1 Pavilions & Twin-Crescent' },
      { s: 3000, label: 'Race Control & Paddock Pavilions' },
    ],
    closeup: { fromS: 680, elev: 24, target: [290, -840, 48], fov: 34, label: 'Twin-Crescent Tower Close-Up' },
    watch: { tvS: 680, heliS: 3000, label: 'T1 Pavilions / Race Control' },
  },
  'madring': {
    time: 'day',
    chase: [
      { s: -75, label: 'Pit Complex & Paddock' },
      { s: 680, label: 'Cuatro Torres & Hortaleza Hall' },
      { s: 2840, label: 'IFEMA Exhibition Campus' },
    ],
    closeup: { fromS: 2840, elev: 22, target: [-185, -455, 12], fov: 38, label: 'IFEMA Hall Close-Up' },
    watch: { tvS: 2840, heliS: 680, label: 'IFEMA / Cuatro Torres' },
  },
  'marina-bay': {
    time: 'night',
    chase: [
      { s: -85, label: 'Pit Complex & Flyer (Night)' },
      { s: 1700, label: 'Civic District & Cathedral' },
      { s: 3150, label: 'Waterfront & Marina Bay Sands' },
      { s: 4350, label: 'Bayfront & Flyer Approach' },
    ],
    closeup: { fromS: 4150, elev: 28, target: [578, 143, 82], fov: 48, label: 'Singapore Flyer Close-Up' },
    closeup2: { fromS: 3200, elev: 26, target: [300, 799, 85], fov: 38, label: 'Marina Bay Sands Close-Up' },
    watch: { tvS: 3150, heliS: 4550, label: 'Marina Bay Sands / Flyer' },
  },
  'mexico-city': {
    time: 'day',
    chase: [
      { s: -75, label: 'Pit Complex & Paddock' },
      { s: 3000, label: 'Copper Sports Palace Dome' },
      { s: 3680, label: 'Foro Sol Stadium Section' },
    ],
    closeup: { fromS: 3000, elev: 22, target: [-28, -268, 18], fov: 38, label: 'Copper Dome Close-Up' },
    watch: { tvS: 3680, heliS: 3000, label: 'Foro Sol / Copper Dome' },
  },
  'miami': {
    time: 'day',
    chase: [
      { s: -75, label: 'Pit Complex & Paddock' },
      { s: 1320, label: 'Art Deco Resort & Dry Marina' },
      { s: 4040, label: 'Infield Cable-Stayed Stadium' },
    ],
    closeup: { fromS: 4040, elev: 28, target: [-235, -82, 20], fov: 38, label: 'Infield Stadium Close-Up' },
    watch: { tvS: 4040, heliS: 1320, label: 'Stadium / Dry Marina' },
  },
  'monaco': {
    time: 'day',
    chase: [
      { s: -75, label: 'Pit Straight & Ste Devote' },
      { s: 820, label: 'Casino Square & Hotel de Paris' },
      { s: 1480, label: 'Fairmont Hairpin & Tunnel' },
      { s: 2480, label: 'Port Hercule Yachts & Pool' },
    ],
    closeup: { fromS: 2520, elev: 22, target: [176, 505, 42], fov: 40, label: 'The Rock & Harbour Close-Up' },
    closeup2: { fromS: 800, elev: 18, lookAheadS: 920, lookElev: 16, fov: 42, label: 'Casino Square Close-Up' },
    watch: { tvS: 2480, heliS: 860, label: 'Port Hercule / Casino' },
  },
  'montreal': {
    time: 'day',
    chase: [
      { s: -75, label: 'Pit Complex & Paddock' },
      { s: 280, label: 'Senna S Cubic Residences' },
      { s: 2680, label: 'Hairpin Biosphere & Casino' },
    ],
    closeup: { fromS: 2650, elev: 26, target: [-360, 505, 32], fov: 36, label: 'Biosphere Dome Close-Up' },
    watch: { tvS: 2680, heliS: 280, label: 'Biosphere / Riverfront' },
  },
  'monza': {
    time: 'day',
    chase: [
      { s: -75, label: 'Pit Complex & Paddock' },
      { s: 2600, label: 'Lesmo Royal Cascina Villa' },
      { s: 3960, label: 'Ascari Villa Reale & Duomo' },
    ],
    closeup: { fromS: 3960, elev: 24, target: [-462, 468, 36], fov: 34, label: 'Duomo Campanile Close-Up' },
    watch: { tvS: 3960, heliS: 2600, label: 'Villa Reale / Lesmo' },
  },
  'red-bull-ring': {
    time: 'day',
    chase: [
      { s: -75, label: 'Pit Complex & Wing Paddock' },
      { s: 120, label: 'Alpine Control Tower & Wing' },
      { s: 2350, label: 'Infield Steel Bull Monument' },
    ],
    closeup: { fromS: 2250, elev: 18, target: [-80, 158, 9], fov: 34, label: 'Steel Bull Monument Close-Up' },
    watch: { tvS: 2350, heliS: 100, label: 'Steel Bull / Wing Paddock' },
  },
  'sakhir': {
    time: 'night',
    chase: [
      { s: -75, label: 'Pit Complex (Night)' },
      { s: 3320, label: 'Infield Oasis Sail Pavilions' },
      { s: 4760, label: 'Sakhir VIP Tower & T14 Sails' },
    ],
    closeup: { fromS: 4760, elev: 26, target: [-530, 455, 42], fov: 36, label: 'Sakhir VIP Tower Close-Up' },
    watch: { tvS: 4760, heliS: 3320, label: 'VIP Tower / Oasis Sails' },
  },
  'sepang': {
    time: 'day',
    chase: [
      { s: -75, label: 'Pit Complex & Hibiscus Canopies' },
      { s: 130, label: 'Umbrella Race Control Tower' },
      { s: 4400, label: 'Main Grandstand & Villas' },
    ],
    closeup: { fromS: 4550, elev: 24, target: [40, 74, 16], fov: 40, label: 'Hibiscus Canopies Close-Up' },
    watch: { tvS: 4450, heliS: 130, label: 'Hibiscus Canopies / Control' },
  },
  'shanghai': {
    time: 'day',
    chase: [
      { s: -75, label: 'Pit Complex & Main Straight' },
      { s: 2280, label: 'Lotus Pavilions & Jade Basin' },
      { s: 3480, label: 'Pudong Towers & Broadcast Needle' },
    ],
    closeup: { fromS: 3480, elev: 24, target: [230, -430, 14], fov: 38, label: 'Lotus Pavilions Close-Up' },
    watch: { tvS: 2280, heliS: 3480, label: 'Lotus Campus / Pudong' },
  },
  'silverstone': {
    time: 'day',
    chase: [
      { s: -90, label: 'Pit Complex & Sawtooth Wing' },
      { s: 120, label: 'Angular Control Tower' },
      { s: 2900, label: 'Tech Park Curved Hangars' },
    ],
    closeup: { fromS: 3000, elev: 20, target: [188, -748, 12], fov: 36, label: 'Tech Park Hangar Close-Up' },
    watch: { tvS: 80, heliS: 2900, label: 'Wing Complex / Tech Park' },
  },
  'spa': {
    time: 'day',
    chase: [
      { s: -75, label: 'Ardennes Paddock & Pit Complex' },
      { s: 120, label: 'La Source Timing Tower' },
      { s: 650, label: 'Endurance Paddock & Chalets' },
    ],
    closeup: { fromS: 500, elev: 22, target: [-212, -252, 12], fov: 38, label: 'Endurance Paddock Close-Up' },
    watch: { tvS: 120, heliS: 650, label: 'La Source / Endurance' },
  },
  'suzuka': {
    time: 'day',
    chase: [
      { s: -75, label: 'Pit Complex & Hospitality Row' },
      { s: 120, label: 'Japanese Control Tower' },
      { s: 1450, label: 'S-Curves Ridge Lodge & Hotel' },
    ],
    closeup: { fromS: 1400, elev: 20, target: [222, -48, 12], fov: 36, label: 'S-Curves Lodge Close-Up' },
    watch: { tvS: 120, heliS: 1450, label: 'Control Tower / Ridge Lodge' },
  },
  'yas-marina': {
    time: 'dusk',
    chase: [
      { s: -75, label: 'Pit Complex (Dusk)' },
      { s: 920, label: 'Sun Tower & Tri-Wing Pavilion' },
      { s: 3720, label: 'Waterfront Marina Canopies' },
    ],
    closeup: { fromS: 920, elev: 24, target: [172, -705, 34], fov: 36, label: 'Sun Tower & Tri-Wing Close-Up' },
    watch: { tvS: 920, heliS: 3720, label: 'Sun Tower / Waterfront' },
  },
  'zandvoort': {
    time: 'day',
    chase: [
      { s: -75, label: 'Pit Complex & Paddock' },
      { s: 2680, label: 'Infield Dune-Crest Club' },
      { s: 3640, label: 'North Sea Hotel & Townhouses' },
    ],
    closeup: { fromS: 3640, elev: 22, target: [-645, 325, 16], fov: 36, label: 'Grand Hotel & Townhouses Close-Up' },
    watch: { tvS: 3640, heliS: 2680, label: 'Grand Hotel / Dune Club' },
  },
};

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.json': 'application/json',
  '.woff2': 'font/woff2', '.glb': 'model/gltf-binary', '.hdr': 'application/octet-stream',
  '.ktx2': 'image/ktx2', '.wasm': 'application/wasm', '.bin': 'application/octet-stream',
};

const server = http.createServer((req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/favicon.ico') { res.writeHead(204); return res.end(); }
  const f = path.join(ROOT, p === '/' ? 'index.html' : p);
  if (!f.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  fs.readFile(f, (e, data) => {
    if (e) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(data);
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const baseUrl = `http://127.0.0.1:${port}/`;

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

async function setupContext() {
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();

  await page.route('**/*', async (route) => {
    const url = route.request().url();
    if (url.includes('fonts.googleapis.com') || url.includes('fonts.gstatic.com')) {
      return route.fulfill({ status: 200, contentType: 'text/css', body: '' });
    }
    if (url.startsWith('https://cdn.jsdelivr.net/npm/three@0.160.0/')) {
      const rel = url.slice('https://cdn.jsdelivr.net/npm/three@0.160.0/'.length);
      const local = path.join(ROOT, 'js/vendor/three', rel);
      if (fs.existsSync(local)) {
        return route.fulfill({ status: 200, contentType: 'text/javascript; charset=utf-8', body: fs.readFileSync(local) });
      }
    }
    if (FORCE_ALL_PLACES && url.endsWith('/js/scenery/places/index.js')) {
      const patched = liveIndexSrc.replace(
        /export const PLACE_IDS = new Set\(\[[\s\S]*?\]\);/,
        `export const PLACE_IDS = new Set(${JSON.stringify(ALL_CIRCUITS)});`,
      );
      return route.fulfill({ status: 200, contentType: 'text/javascript; charset=utf-8', body: patched });
    }
    return route.continue();
  });

  await page.addInitScript(() => {
    const diag = { phase: 'boot', totalLinks: 0, postReadyLinks: 0, postLinkStacks: [] };
    window.__placesDiag = diag;
    const proto = WebGL2RenderingContext.prototype;
    const origLink = proto.linkProgram;
    proto.linkProgram = function (...a) {
      diag.totalLinks++;
      if (diag.phase !== 'boot') {
        diag.postReadyLinks++;
        if (diag.postLinkStacks.length < 5) diag.postLinkStacks.push((new Error('postLink')).stack || '');
      }
      return origLink.apply(this, a);
    };
  });

  return { ctx, page };
}

function attachErrorCollector(page) {
  const errs = [];
  const onConsole = (m) => { if (m.type() === 'error') errs.push(`console: ${m.text()}`); };
  const onPageErr = (e) => errs.push(`pageerror: ${e.message || e}`);
  const onResp = (r) => {
    if (r.status() >= 400 && !r.url().endsWith('/favicon.ico') && !r.url().includes('fonts.g')) {
      errs.push(`http ${r.status()}: ${r.url()}`);
    }
  };
  page.on('console', onConsole);
  page.on('pageerror', onPageErr);
  page.on('response', onResp);
  return {
    errs,
    detach() {
      page.off('console', onConsole);
      page.off('pageerror', onPageErr);
      page.off('response', onResp);
    },
  };
}

async function waitDriveReady(page) {
  await page.waitForFunction(
    () => window.__drive && window.__drive.running && window.__drive.view && window.__drive.view.track,
    null,
    { timeout: 60000 },
  );
  await page.waitForTimeout(350);
  await page.evaluate(() => {
    const d = window.__drive;
    d.freeze = true;
    const cv = d.view && d.view.canvas;
    if (cv && cv.parentElement) {
      for (const ch of cv.parentElement.children) {
        if (ch !== cv && !ch.contains(cv)) ch.style.display = 'none';
      }
    }
    document.querySelectorAll('.hud, #hud, .drive-hud, .banner, .toast').forEach((el) => {
      if (el.tagName !== 'CANVAS' && (!cv || !el.contains(cv))) el.style.display = 'none';
    });
    if (window.__placesDiag) window.__placesDiag.phase = 'ready';
  });
}

async function waitWatchReady(page) {
  await page.waitForFunction(
    () => window.__fm && window.__fm.ready && window.__fm.view && !window.__fm.view.flat,
    null,
    { timeout: 60000 },
  );
  await page.waitForTimeout(350);
  await page.evaluate(() => {
    const fm = window.__fm;
    fm.manual = true;
    if (fm.api && fm.api.pause) fm.api.pause();
    const cv = fm.view && fm.view.renderer && fm.view.renderer.domElement;
    if (cv && cv.parentElement) {
      for (const ch of cv.parentElement.children) {
        if (ch !== cv && !ch.contains(cv)) ch.style.display = 'none';
      }
    }
    document.querySelectorAll('.rc-ui, .rc-top, .rc-grid, .rc-hud, .hud, .overlay, .rc-pause, .paused').forEach((el) => {
      if (el.tagName !== 'CANVAS' && (!cv || !el.contains(cv))) el.style.display = 'none';
    });
  });
}

async function inspectPlaceAndCorridor(page, cid) {
  return page.evaluate(({ cid, checkIntersect }) => {
    const d = window.__drive;
    const track = d.view.track;
    const path = track.path;
    const L = path.length;
    const placeStats = track.place ? track.place.stats : null;
    const scn = track.scenery || {};
    const tunnels = scn.tunnels || [];

    // Locate place group in track.group
    let placeGroup = null;
    track.group.traverse((o) => {
      if (o.name === `place:${cid}`) placeGroup = o;
    });

    const meshList = [];
    const intersections = [];
    if (placeGroup) {
      placeGroup.updateMatrixWorld(true);
      const byMat = new Map();
      placeGroup.traverse((o) => {
        if (!o.isMesh || !o.geometry) return;
        const g = o.geometry;
        const pos = g.attributes && g.attributes.position;
        if (!pos) return;
        const tris = g.index ? Math.round(g.index.count / 3) : Math.round(pos.count / 3);
        const count = o.isInstancedMesh ? o.count : 1;
        const matName = (o.material && (o.material.name || o.material.type)) || 'mat';
        const key = (o.name || matName).slice(0, 28);
        byMat.set(key, (byMat.get(key) || 0) + tris * count);

        // Programmatic track/pit-lane corridor intersection check:
        // Sample mesh vertices (or instanced centers) against path.closest(x, z).
        // Flag any geometry dipping into the drivable/barrier volume: |d| < wall - 0.45 AND y in [trackY - 0.3, trackY + 5.2],
        // ignoring tunnel roofs (y >= trackY + 5.2) and road/water/surface decals below trackY - 0.25.
        if (checkIntersect && !o.isInstancedMesh && !/water|sea|river|lake|canal|road|asphalt|apron|basin/i.test(o.name || '')) {
          const mat = o.matrixWorld.elements;
          const stride = Math.max(1, Math.floor(pos.count / 2500));
          let hitCount = 0;
          let sampleHit = null;
          for (let i = 0; i < pos.count; i += stride) {
            const lx = pos.getX(i), ly = pos.getY(i), lz = pos.getZ(i);
            const wx = mat[0] * lx + mat[4] * ly + mat[8] * lz + mat[12];
            const wy = mat[1] * lx + mat[5] * ly + mat[9] * lz + mat[13];
            const wz = mat[2] * lx + mat[6] * ly + mat[10] * lz + mat[14];
            const cl = path.project(wx, wz);
            if (!cl) continue;
            const e = path.edge(cl.s);
            const wall = cl.d >= 0 ? e.wallL : e.wallR;
            // Inside track walls (including pit lane which lies inside wallL/wallR!)
            if (Math.abs(cl.d) < wall - 0.45) {
              const p = path.toWorld(cl.s, cl.d);
              const relY = wy - p.y;
              if (relY > 0.35 && relY < 4.9) {
                // Skip if inside a tunnel ceiling/wall zone where relY > 4.2
                const inTun = tunnels.some((t) => cl.s >= t.s0 - 5 && cl.s <= t.s1 + 5);
                if (inTun && relY > 3.8) continue;
                hitCount++;
                if (!sampleHit) {
                  sampleHit = { s: Math.round(cl.s), d: +cl.d.toFixed(1), wall: +wall.toFixed(1), relY: +relY.toFixed(2), wx: Math.round(wx), wz: Math.round(wz) };
                }
              }
            }
          }
          if (hitCount > 0) {
            intersections.push({ mesh: o.name || matName, hits: hitCount, sample: sampleHit });
          }
        }
      });
      for (const [k, v] of [...byMat.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6)) {
        meshList.push(`${k}:${v}`);
      }
    }

    return {
      L: Math.round(L),
      placeStats,
      placeMeshSummary: meshList.join(', '),
      intersections,
    };
  }, { cid, checkIntersect: CHECK_INTERSECT });
}

async function captureDriveShots(page, cid, plan) {
  const skyQ = SKY_OVERRIDE ? `&sky=${SKY_OVERRIDE}` : '';
  const url = `${baseUrl}drive.html?go=1&mute=1&capture=1&circuit=${cid}&mode=trial&auto=1&quality=high${skyQ}`;
  const errCol = attachErrorCollector(page);
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await waitDriveReady(page);

  const info = await inspectPlaceAndCorridor(page, cid);
  const shots = [];
  const dir = path.join(RAW_DIR, cid);
  fs.mkdirSync(dir, { recursive: true });

  // 1. Driven chase lap shots
  const chaseList = LAP_CHECK ? plan.chase : plan.chase.slice(0, 3);
  for (let i = 0; i < chaseList.length; i++) {
    const ch = chaseList[i];
    const sVal = await page.evaluate(({ sIn }) => {
      const d = window.__drive;
      const L = d.view.track.path.length;
      const s = ((sIn % L) + L) % L;
      d.freeze = true;
      d.view.setFreeCam(null);
      d.world.body.place(s, 0, 56);
      d.view.event({ type: 'reset' });
      d.view.setCamera('chase');
      return Math.round(s);
    }, { sIn: ch.s });
    await page.waitForTimeout(280);
    const st = await page.evaluate(() => {
      try { const s = window.__drive.view.stats(); return { calls: s.calls, tris: s.triangles }; }
      catch (_) { return { calls: 0, tris: 0 }; }
    });
    const outPath = path.join(dir, `drive_chase_${i}.jpg`);
    await page.screenshot({ path: outPath, type: 'jpeg', quality: 90 });
    shots.push({ cam: 'Driven Chase', label: ch.label, s: sVal, path: outPath, stats: st });
  }

  // 2. Architectural close-up(s)
  const closeups = [plan.closeup].concat(LAP_CHECK && plan.closeup2 ? [plan.closeup2] : []).filter(Boolean);
  for (let i = 0; i < closeups.length; i++) {
    const cu = closeups[i];
    const sVal = await page.evaluate(({ cu }) => {
      const d = window.__drive;
      const tr = d.view.track;
      const path = tr.path;
      const L = path.length;
      const s = ((cu.fromS % L) + L) % L;
      const p = path.toWorld(s, 0);
      const pos = [p.x, p.y + (cu.elev || 20), p.z];
      let look;
      if (cu.target) {
        const [tx, tz, ly] = cu.target;
        const gy = tr.terrain ? tr.terrain.sample(tx, tz).y : p.y;
        look = [tx, gy + (ly || 16), tz];
      } else if (cu.pitOffset) {
        const ps = ((cu.pitOffset.s % L) + L) % L;
        const e0 = path.edge(0);
        const side = (e0 && e0.pitWallD != null) ? (e0.pitWallD >= 0 ? 1 : -1) : 1;
        const e = path.edge(ps);
        const w = side > 0 ? e.wallL : e.wallR;
        const tp = path.toWorld(ps, side * (w + (cu.pitOffset.off || 30)));
        look = [tp.x, tp.y + (cu.pitOffset.lookY || 14), tp.z];
      } else {
        const ls = (((cu.lookAheadS ?? (cu.fromS + 140)) % L) + L) % L;
        const lp = path.toWorld(ls, 0);
        look = [lp.x, lp.y + (cu.lookElev || 16), lp.z];
      }
      d.freeze = true;
      d.view.setFreeCam({ pos, look, fov: cu.fov || 38, frame: 'world' });
      return Math.round(s);
    }, { cu });
    await page.waitForTimeout(260);
    const st = await page.evaluate(() => {
      try { const s = window.__drive.view.stats(); return { calls: s.calls, tris: s.triangles }; }
      catch (_) { return { calls: 0, tris: 0 }; }
    });
    const outPath = path.join(dir, `closeup_${i}.jpg`);
    await page.screenshot({ path: outPath, type: 'jpeg', quality: 90 });
    shots.push({ cam: 'Close-Up', label: cu.label, s: sVal, path: outPath, stats: st });
  }

  const postDiag = await page.evaluate(() => (window.__placesDiag ? { n: window.__placesDiag.postReadyLinks, stacks: window.__placesDiag.postLinkStacks } : { n: -1, stacks: [] }));
  errCol.detach();
  return { info, shots, postLinks: postDiag.n, postLinkStacks: postDiag.stacks, errs: errCol.errs };
}

async function captureWatchShots(page, cid, plan) {
  const weather = SKY_OVERRIDE === 'night' ? 'dry' : 'dry';
  const url = `${baseUrl}dev/fm_race_engineer-session.html?type=race&circuit=${cid}&laps=5&weather=${weather}&q=high&autostart=1`;
  const errCol = attachErrorCollector(page);
  const shots = [];
  const dir = path.join(RAW_DIR, cid);
  fs.mkdirSync(dir, { recursive: true });
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await waitWatchReady(page);

    for (const [cam, sVal, camTitle] of [
      ['tv', plan.watch.tvS, 'Watched TV'],
      ['heli', plan.watch.heliS, 'Watched Heli'],
    ]) {
      const st = await page.evaluate(({ sIn, cam }) => {
        const fm = window.__fm;
        const v = fm.view;
        const L = v.track.path.length;
        const wrap = (x) => ((x % L) + L) % L;
        const s = wrap(sIn);
        const snap = fm.snapshot();
        window.__placeWatchT = (window.__placeWatchT || (snap.t || 0)) + 2.0;
        snap.t = window.__placeWatchT;
        snap.phase = 'racing';
        snap.paused = false;
        snap.waiting = false;
        snap.lights = null;
        const cars = snap.cars || [];
        for (let i = 0; i < cars.length; i++) {
          const cs = wrap(s - i * 11);
          cars[i].s = cs;
          cars[i].d = (i % 2 ? 1.6 : -1.6);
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
        if (cars[0]) v.setFocus(cars[0].driverId);
        v.update(snap, 0.016);
        v.setCamera(cam === 'tv' ? 'heli' : 'tv');
        v.update(snap, 0.016);
        v.setCamera(cam);
        if (v.director && v.director.cutNow) v.director.cutNow();
        v.update(snap, 0.016);
        v.update(snap, 0.016);
        v.render();
        try { const sv = v.stats(); return { s: Math.round(s), calls: sv.calls, tris: sv.triangles }; }
        catch (_) { return { s: Math.round(s), calls: 0, tris: 0 }; }
      }, { sIn: sVal, cam });
      await page.waitForTimeout(200);
      const outPath = path.join(dir, `watch_${cam}.jpg`);
      await page.screenshot({ path: outPath, type: 'jpeg', quality: 90 });
      shots.push({ cam: camTitle, label: plan.watch.label, s: st.s, path: outPath, stats: { calls: st.calls, tris: st.tris } });
    }
  } catch (e) {
    errCol.errs.push(`watch_fail: ${e.message || e}`);
  }
  errCol.detach();
  return { shots, errs: errCol.errs };
}

async function checkLowTierBudget(page, cid) {
  const url = `${baseUrl}drive.html?go=1&mute=1&capture=1&circuit=${cid}&mode=trial&auto=1&quality=low`;
  const errCol = attachErrorCollector(page);
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await waitDriveReady(page);
  const res = await page.evaluate((cid) => {
    const d = window.__drive;
    const tr = d.view.track;
    const ps = tr.place ? tr.place.stats : null;
    const sv = d.view.stats ? d.view.stats() : { calls: 0, triangles: 0 };
    const lowMeshes = [];
    let pg = null;
    tr.group.traverse((o) => { if (o.name === `place:${cid}`) pg = o; });
    if (pg) {
      pg.traverse((o) => {
        if (o.isMesh || o.isPoints || o.isSprite) {
          const pName = o.parent ? o.parent.name : '';
          lowMeshes.push(`${pName}/${o.name || o.type}`);
        }
      });
    }
    return {
      placeStats: ps,
      lowMeshes,
      frameCalls: sv.calls,
      frameTris: sv.triangles,
      postLinks: window.__placesDiag ? window.__placesDiag.postReadyLinks : -1,
    };
  }, cid);
  errCol.detach();
  return { ...res, errs: errCol.errs };
}

async function capturePitComplexSheet(page) {
  const dir = path.join(RAW_DIR, '_pit');
  fs.mkdirSync(dir, { recursive: true });
  const pitShots = [];
  let pitKitTris = {};

  // First load Shanghai (day) to measure PIT_SPECS LOD0/1/2 tri counts + capture 4 pit complex views
  await page.goto(`${baseUrl}drive.html?go=1&mute=1&capture=1&circuit=shanghai&mode=trial&auto=1&quality=high`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await waitDriveReady(page);

  pitKitTris = await page.evaluate(async () => {
    const mod = await import('/js/drive/world/kit/index.js');
    const kit = mod.getProceduralKit();
    const out = {};
    const names = [
      'pit_garage_bay', 'pit_end_bay', 'race_control_tower', 'pit_wall_stand',
      'pit_stop_gantry', 'pit_stop_gantry_l', 'pit_speed_board_80', 'pit_speed_board_60',
      'pit_speed_end_board', 'pit_exit_light', 'pit_marshal_light',
    ];
    for (const name of names) {
      const sp = kit.pieces && kit.pieces[name];
      if (!sp) continue;
      out[name] = { lodTris: sp.lodTris || [] };
    }
    return out;
  });

  const shootPit = async (cid, skyLabel, views) => {
    await page.goto(`${baseUrl}drive.html?go=1&mute=1&capture=1&circuit=${cid}&mode=trial&auto=1&quality=high`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await waitDriveReady(page);
    for (const v of views) {
      await page.evaluate(({ v }) => {
        const d = window.__drive;
        const tr = d.view.track;
        const path = tr.path;
        const L = path.length;
        const e0 = path.edge(0);
        const side = (e0 && e0.pitWallD != null) ? (e0.pitWallD >= 0 ? 1 : -1) : 1;
        const sCam = ((v.camS % L) + L) % L;
        const sLook = ((v.lookS % L) + L) % L;
        const eC = path.edge(sCam), eL = path.edge(sLook);
        const wC = side > 0 ? eC.wallL : eC.wallR;
        const wL = side > 0 ? eL.wallL : eL.wallR;
        const pC = path.toWorld(sCam, side * (wC + v.camOff));
        const pL = path.toWorld(sLook, side * (wL + v.lookOff));
        d.freeze = true;
        d.view.setFreeCam({ pos: [pC.x, pC.y + v.camY, pC.z], look: [pL.x, pL.y + v.lookY, pL.z], fov: v.fov || 42, frame: 'world' });
      }, { v });
      await page.waitForTimeout(260);
      const st = await page.evaluate(() => {
        try { const s = window.__drive.view.stats(); return { calls: s.calls, tris: s.triangles }; }
        catch (_) { return { calls: 0, tris: 0 }; }
      });
      const outPath = path.join(dir, `${cid}_${v.id}.jpg`);
      await page.screenshot({ path: outPath, type: 'jpeg', quality: 90 });
      pitShots.push({ circuit: cid, sky: skyLabel, label: v.label, path: outPath, stats: st });
    }
  };

  await shootPit('shanghai', 'day', [
    { id: 'paddock_upper', label: 'Pit Building Upper Paddock Club & Roof', camS: -35, camOff: -16, camY: 11, lookS: 10, lookOff: 16, lookY: 8.5, fov: 42 },
    { id: 'end_bay', label: 'Pit End Bay & Architectural Facade', camS: -135, camOff: -12, camY: 7, lookS: -102, lookOff: 14, lookY: 6, fov: 42 },
    { id: 'race_control', label: 'Race Control Tower & Podium Area', camS: -10, camOff: -18, camY: 9, lookS: 25, lookOff: 14, lookY: 12, fov: 44 },
    { id: 'pit_furniture', label: 'Pit Wall Stands, Gantries & Pit Exit', camS: -20, camOff: -10, camY: 4.5, lookS: 30, lookOff: 3, lookY: 3.5, fov: 44 },
  ]);
  await shootPit('yas-marina', 'dusk', [
    { id: 'paddock_dusk', label: 'Pit Building & Race Control (Dusk)', camS: -40, camOff: -16, camY: 10, lookS: 15, lookOff: 15, lookY: 9, fov: 44 },
  ]);
  await shootPit('sakhir', 'night', [
    { id: 'paddock_night', label: 'Pit Building & Race Control (Night)', camS: -40, camOff: -16, camY: 10, lookS: 15, lookOff: 15, lookY: 9, fov: 44 },
  ]);

  return { pitShots, pitKitTris };
}

const results = { tag: TAG, circuits: {}, pitShots: [], pitKitTris: {} };

try {
  let ctxObj = await setupContext();
  for (let idx = 0; idx < CIRCUITS.length; idx++) {
    const cid = CIRCUITS[idx];
    if (idx > 0 && idx % 5 === 0) {
      await ctxObj.ctx.close();
      ctxObj = await setupContext();
    }
    const plan = CIRCUIT_PLANS[cid];
    if (!plan) {
      console.error(`No plan for circuit ${cid}`);
      continue;
    }
    const t0 = Date.now();
    console.log(`[${idx + 1}/${CIRCUITS.length}] Capturing ${cid}...`);
    try {
      const dr = await captureDriveShots(ctxObj.page, cid, plan);
      const wt = SKIP_WATCH ? { shots: [], errs: [] } : await captureWatchShots(ctxObj.page, cid, plan);
      let lowBudget = null;
      if (CHECK_LOW_BUDGET) {
        lowBudget = await checkLowTierBudget(ctxObj.page, cid);
      }
      const allErrs = [...dr.errs, ...wt.errs, ...(lowBudget ? lowBudget.errs : [])];
      results.circuits[cid] = {
        time: plan.time,
        omittedInLiveIndex: !livePlaceIds.has(cid),
        L: dr.info.L,
        placeStats: dr.info.placeStats,
        placeMeshSummary: dr.info.placeMeshSummary,
        intersections: dr.info.intersections,
        postLinks: dr.postLinks,
        postLinkStacks: dr.postLinkStacks || [],
        lowBudget,
        errs: allErrs,
        shots: [...dr.shots, ...wt.shots],
        elapsedSec: +((Date.now() - t0) / 1000).toFixed(1),
      };
      const ps = dr.info.placeStats || {};
      const lb = lowBudget && lowBudget.placeStats ? ` low=${lowBudget.placeStats.tris}t/${lowBudget.placeStats.calls}c(over:${lowBudget.placeStats.over})` : '';
      console.log(`  -> ${cid}: hi=${ps.tris || 0}t/${ps.calls || 0}c warns=${(ps.warnings || []).length} xsect=${dr.info.intersections.length} postLinks=${dr.postLinks} errs=${allErrs.length}${lb} (${results.circuits[cid].elapsedSec}s)`);
    } catch (e) {
      console.error(`  -> ${cid} FAILED:`, e.message || e);
      results.circuits[cid] = { error: String(e.message || e), omittedInLiveIndex: !livePlaceIds.has(cid), shots: [] };
    }
  }

  if (WANT_PIT) {
    console.log('Capturing Pit Complex & Paddock dedicated sheet...');
    const pit = await capturePitComplexSheet(ctxObj.page);
    results.pitShots = pit.pitShots;
    results.pitKitTris = pit.pitKitTris;
  }

  await ctxObj.ctx.close();
} finally {
  await browser.close();
  server.close();
}

const manifestPath = path.join(OUT_DIR, `census${SUFFIX}.json`);
fs.writeFileSync(manifestPath, JSON.stringify(results, null, 2));

const py = spawnSync('python3', [path.join(ROOT, 'tools/places-sheets.py'), manifestPath, OUT_DIR, SUFFIX], { stdio: 'inherit' });
if (py.status !== 0) process.exitCode = 1;

if (!KEEP_RAW) {
  fs.rmSync(RAW_DIR, { recursive: true, force: true });
}
console.log(`Done! Manifest: ${manifestPath}`);
