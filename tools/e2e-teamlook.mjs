// End-to-end team-livery visual & data verification for F1 Manager 26 (qa_engineer).
// Drives the real UI at 1600x900 on GPU Chrome without modifying any game code on disk:
//   1. All 11 teams: New career -> Hub showroom -> Livery (Car Front 3/4, Helmet, Driver Front, Team, Garage) -> Title reload
//   2. Measures dominant car body (engine cover / sidepod / nose via 3D showroom.pick raycast) & suit torso RGB vs game data,
//      plus captures the exact team visual / teamId passed into showroom.show and kit2d.render*.
//   3. Special scenarios:
//      - Team change (Williams seed 11 dismissal -> join new team) across Livery, Hub, Title, Watched garage/pit crew, Driven car & suit
//      - Custom 12th team (real 7-step newteam flow with distinctive purple/lime/cyan livery) across Livery, Hub, Title, Watched & Driven
//      - Non-Ferrari partner signing (McLaren): sign via real Sponsors UI, place on both car & suit, verify pixel diff + slots
//   4. Assembles labeled contact sheets per view type under out/qa/teamlook/.
//
// Usage:
//   node tools/e2e-teamlook.mjs --mode teams --teams mclaren,ferrari,redbull,mercedes,astonmartin,williams --tag shard1 --out out/qa/teamlook
//   node tools/e2e-teamlook.mjs --mode teams --teams audi,alpine,haas,racingbulls,cadillac --tag shard2 --out out/qa/teamlook
//   node tools/e2e-teamlook.mjs --mode special --tag shard3 --out out/qa/teamlook
//   node tools/e2e-teamlook.mjs --mode sheets --out out/qa/teamlook
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const arg = (k, d = '') => {
  const i = process.argv.indexOf('--' + k);
  return i > 0 && i + 1 < process.argv.length ? process.argv[i + 1] : d;
};
const hasFlag = (k) => process.argv.includes('--' + k);

const ROOT = path.resolve(arg('root', path.resolve(path.dirname(new URL(import.meta.url).pathname), '..')));
const OUT = path.resolve(arg('out', path.join(ROOT, 'out/qa/teamlook')));
const RAW = path.join(OUT, 'raw');
const MODE = arg('mode', 'teams');
const TAG = arg('tag', MODE);
const WIDTH = 1600;
const HEIGHT = 900;
const HEADED = hasFlag('headed');

fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(RAW, { recursive: true });

// Game data loaded directly from the live tree (read-only)
const seasonMod = await import(pathToFileURL(path.join(ROOT, 'js/data/season.js')).href);
const gameMod = await import(pathToFileURL(path.join(ROOT, 'js/mgr/game.js')).href);
const commMod = await import(pathToFileURL(path.join(ROOT, 'js/mgr/commercial.js')).href);
const { TEAMS, teamById, CUSTOM_TEAM_ID } = seasonMod;

// Suit wear table mirrored from js/kit2d.js & js/figure-stage.js for expected-color comparison
const WEAR = {
  ferrari:     { body: '#D40000', side: '#A30000', trim: '#FFFFFF', line: '#FFE600' },
  mclaren:     { body: '#FF8000', side: '#1D202B', trim: '#1D202B', line: '#007A99' },
  mercedes:    { body: '#101216', side: '#1E2128', trim: '#00D2BE', line: '#C9CED1' },
  redbull:     { body: '#11205E', side: '#0B1540', trim: '#E2231A', line: '#FFC20E' },
  astonmartin: { body: '#00665E', side: '#0A1F1F', trim: '#CEDC00', line: '#0A1F1F' },
  williams:    { body: '#0F6FD0', side: '#0A1E4A', trim: '#FFFFFF', line: '#9FD3F2' },
  audi:        { body: '#AEB0B2', side: '#141414', trim: '#FF2D00', line: '#141414' },
  alpine:      { body: '#0A5EA8', side: '#F08CB7', trim: '#FFFFFF', line: '#F08CB7' },
  haas:        { body: '#F2F2F0', side: '#15161A', trim: '#E00024', line: '#15161A' },
  racingbulls: { body: '#FFFFFF', side: '#122A8A', trim: '#122A8A', line: '#E2231A' },
  cadillac:    { body: '#F2F4F5', side: '#111111', trim: '#111111', line: '#9EA2A8' },
};

// Driven-race 3D cockpit/exterior suit palettes mirrored from js/drive/look/livery-suit.js
const DRIVE_SUIT_PAL = {
  ferrari:     { primary: '#d4001f', secondary: '#f4f5f7', accent: '#ffd500' },
  mercedes:    { primary: '#13161b', secondary: '#d8dee6', accent: '#00d2be' },
  redbull:     { primary: '#162144', secondary: '#e1062c', accent: '#ffd200' },
  mclaren:     { primary: '#1d2129', secondary: '#ff7b00', accent: '#47c7fc' },
  astonmartin: { primary: '#00594c', secondary: '#0e1918', accent: '#cedc00' },
  alpine:      { primary: '#0062c8', secondary: '#f363aa', accent: '#121722' },
  williams:    { primary: '#003e96', secondary: '#00a0e3', accent: '#f0f4f8' },
  racingbulls: { primary: '#eef2f7', secondary: '#1546d4', accent: '#ffd200' },
  haas:        { primary: '#14161b', secondary: '#eef0f4', accent: '#e00024' },
  audi:        { primary: '#c8cdd4', secondary: '#16191f', accent: '#e52521' },
  cadillac:    { primary: '#12151c', secondary: '#e8ecf2', accent: '#d4a843' },
};

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.glb': 'model/gltf-binary',
  '.wasm': 'application/wasm',
  '.ogg': 'audio/ogg',
  '.mp3': 'audio/mpeg',
  '.ktx2': 'application/octet-stream',
};

const t0 = Date.now();
function log(msg, data = null) {
  const dt = ((Date.now() - t0) / 1000).toFixed(1).padStart(6);
  console.log(`[${TAG} ${dt}s] ${msg}${data ? ' ' + JSON.stringify(data) : ''}`);
}

// ---------------------------------------------------------------------------
// Color math helpers (sRGB <-> HSV & Lab perceptual distance)
// ---------------------------------------------------------------------------
function hexToRgb(hex) {
  const s = String(hex || '#808080').replace('#', '');
  const f = s.length === 3 ? s.replace(/./g, m => m + m) : s;
  return [
    parseInt(f.slice(0, 2), 16) || 0,
    parseInt(f.slice(2, 4), 16) || 0,
    parseInt(f.slice(4, 6), 16) || 0,
  ];
}
function rgbToHex(r, g, b) {
  return '#' + [r, g, b].map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('').toUpperCase();
}
function rgbToHsv(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0;
  if (d > 1e-6) {
    if (mx === r) h = 60 * (((g - b) / d) % 6);
    else if (mx === g) h = 60 * ((b - r) / d + 2);
    else h = 60 * ((r - g) / d + 4);
    if (h < 0) h += 360;
  }
  const s = mx > 1e-6 ? d / mx : 0;
  return { h, s, v: mx };
}
function rgbToLab(r, g, b) {
  const lin = c => { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
  const R = lin(r), G = lin(g), B = lin(b);
  const X = (R * 0.4124564 + G * 0.3575761 + B * 0.1804375) / 0.95047;
  const Y = (R * 0.2126729 + G * 0.7151522 + B * 0.0721750);
  const Z = (R * 0.0193339 + G * 0.1191920 + B * 0.9503041) / 1.08883;
  const f = t => t > 0.008856 ? Math.cbrt(t) : (7.787 * t + 16 / 116);
  const fx = f(X), fy = f(Y), fz = f(Z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}
function deltaE(hexA, hexB) {
  const [L1, a1, b1] = rgbToLab(...hexToRgb(hexA));
  const [L2, a2, b2] = rgbToLab(...hexToRgb(hexB));
  return Math.hypot(L1 - L2, a1 - a2, b1 - b2);
}
function hueDiff(h1, h2) {
  const d = Math.abs(h1 - h2) % 360;
  return d > 180 ? 360 - d : d;
}

/**
 * Compares a measured lit canvas hex against an expected albedo hex (or list of acceptable hexes).
 * 3D PBR lighting shifts luminance and slightly desaturates/saturates albedo, so we evaluate BOTH
 * Lab deltaE AND hue+lightness class compatibility so saturated colors must match hue and
 * neutral white/silver/black liveries match lightness band cleanly.
 */
function colorMatchesExpected(measuredHex, expectedHexes) {
  const list = (Array.isArray(expectedHexes) ? expectedHexes : [expectedHexes]).filter(Boolean);
  if (!measuredHex || !list.length) return { ok: false, bestHex: null, dE: 999, hueErr: 180, reason: 'no-sample' };
  const mRgb = hexToRgb(measuredHex);
  const mHsv = rgbToHsv(...mRgb);
  let best = null;
  for (const exp of list) {
    const eRgb = hexToRgb(exp);
    const eHsv = rgbToHsv(...eRgb);
    const dE = deltaE(measuredHex, exp);
    const hErr = hueDiff(mHsv.h, eHsv.h);
    let ok = false;
    let mode = '';
    if (eHsv.v < 0.22) {
      // Expected dark/black/anthracite: measured should also be dark (v < 0.42) and low-moderate sat (s < 0.48)
      ok = mHsv.v < 0.42 && mHsv.s < 0.48;
      mode = 'dark';
    } else if (eHsv.s < 0.14 && eHsv.v > 0.72) {
      // Expected white/off-white: measured should be neutral (s < 0.22) and light (v > 0.46 under studio shade)
      ok = mHsv.s < 0.22 && mHsv.v > 0.46;
      mode = 'white';
    } else if (eHsv.s < 0.14) {
      // Expected silver/grey: measured should be neutral (s < 0.22) and mid-to-light (v 0.25..0.88)
      ok = mHsv.s < 0.22 && mHsv.v >= 0.22 && mHsv.v <= 0.90;
      mode = 'silver';
    } else {
      // Expected chromatic color (red, orange, blue, navy, teal, green, pink, purple, lime, yellow):
      // Under ACES tone mapping + cool studio fill, hue should stay within 36 deg and chroma stay visible (s >= 0.22)
      const darkChroma = eHsv.v < 0.45; // e.g. Red Bull deep navy #11205E or Aston Martin deep green #00665E
      ok = hErr <= 36 && mHsv.s >= (darkChroma ? 0.18 : 0.28) && mHsv.v >= (darkChroma ? 0.08 : 0.18);
      mode = darkChroma ? 'dark-chroma' : 'chroma';
    }
    const score = (ok ? 0 : 200) + dE + (eHsv.s >= 0.14 ? hErr * 1.2 : 0);
    if (!best || score < best.score) {
      best = { ok, bestHex: exp.toUpperCase(), dE: +dE.toFixed(1), hueErr: +hErr.toFixed(1), mode, mHsv, eHsv, score };
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Non-invasive in-flight ES module instrumentation (zero disk edits!)
// Records every teamVisual/teamId passed to showroom.show, kit2d.render*,
// createRaceView, and createDriveView in window.__tlLog.
// ---------------------------------------------------------------------------
function instrumentJs(rel, buf) {
  const norm = rel.replace(/\\/g, '/');
  if (norm === 'js/showroom.js') {
    let src = buf.toString('utf8');
    const needle = 'export function createShowroom(canvas, { quality = \'high\' } = {}) {';
    if (!src.includes(needle)) throw new Error('Instrumentation mismatch in js/showroom.js');
    src = src.replace(needle, 'function __orig_createShowroom(canvas, { quality = \'high\' } = {}) {');
    src += `
export function createShowroom(canvas, opts) {
  const inst = __orig_createShowroom(canvas, opts);
  const origShow = inst.show;
  inst.show = function(req = {}) {
    try {
      window.__tlLog = window.__tlLog || [];
      window.__tlLog.push({
        fn: 'showroom.show',
        ts: Date.now(),
        reqTeamId: req && req.teamId || null,
        reqTeamObjId: req && req.team && req.team.id || null,
        reqTeamName: req && req.team && req.team.name || null,
        reqColor: req && req.team && req.team.color || null,
        reqLiveryBase: req && req.team && req.team.livery && (req.team.livery.colors && req.team.livery.colors.base || req.team.livery.base) || null,
        reqSlots: req && req.team && req.team.livery && req.team.livery.slots ? Object.assign({}, req.team.livery.slots) : null,
        driverId: (req && (req.driverId || (req.driver && req.driver.id))) || null,
        view: (req && req.view) || 'car',
      });
    } catch (e) {}
    return origShow.call(this, req);
  };
  return inst;
}
`;
    return Buffer.from(src, 'utf8');
  }
  if (norm === 'js/kit2d.js') {
    let src = buf.toString('utf8');
    const fns = ['renderDriver', 'renderHelmet', 'renderTeamWear', 'renderGarage'];
    for (const fn of fns) {
      const re = new RegExp(`^export function ${fn}\\(`, 'm');
      if (!re.test(src)) throw new Error(`Instrumentation mismatch in js/kit2d.js for ${fn}`);
      src = src.replace(re, `function __orig_${fn}(`);
    }
    src += `
function __tlPushKit(fn, tv, drv, opts) {
  try {
    window.__tlLog = window.__tlLog || [];
    window.__tlLog.push({
      fn: 'kit2d.' + fn,
      ts: Date.now(),
      teamId: tv && tv.id || null,
      teamName: tv && tv.name || null,
      color: tv && tv.color || null,
      liveryBase: tv && tv.livery && (tv.livery.colors && tv.livery.colors.base || tv.livery.base) || null,
      wear: tv ? kitColors(tv) : null,
      slots: tv && tv.livery && tv.livery.slots ? Object.assign({}, tv.livery.slots) : null,
      driverId: drv && drv.id || null,
      opts: opts ? { view: opts.view || null, scene: opts.scene || null } : null,
    });
  } catch (e) {}
}
export function renderDriver(canvas, teamVisual, driverInfo, opts) {
  __tlPushKit('renderDriver', teamVisual, driverInfo, opts);
  return __orig_renderDriver(canvas, teamVisual, driverInfo, opts);
}
export function renderHelmet(canvas, teamVisual, driverInfo, opts) {
  __tlPushKit('renderHelmet', teamVisual, driverInfo, opts);
  return __orig_renderHelmet(canvas, teamVisual, driverInfo, opts);
}
export function renderTeamWear(canvas, teamVisual, opts) {
  __tlPushKit('renderTeamWear', teamVisual, null, opts);
  return __orig_renderTeamWear(canvas, teamVisual, opts);
}
export function renderGarage(canvas, teamVisual, opts) {
  __tlPushKit('renderGarage', teamVisual, null, opts);
  return __orig_renderGarage(canvas, teamVisual, opts);
}
`;
    return Buffer.from(src, 'utf8');
  }
  if (norm === 'js/race/view.js') {
    let src = buf.toString('utf8');
    const needle = 'export async function createRaceView(container, opts = {}) {';
    if (!src.includes(needle)) throw new Error('Instrumentation mismatch in js/race/view.js');
    src = src.replace(needle, 'async function __orig_createRaceView(container, opts = {}) {');
    src += `
export async function createRaceView(container, opts = {}) {
  const v = await __orig_createRaceView(container, opts);
  try {
    window.__tlRaceOpts = {
      teamIds: Object.keys((opts && opts.teams) || {}),
      playerDrivers: (opts && opts.playerDrivers) || [],
      teams: Object.fromEntries(Object.entries((opts && opts.teams) || {}).map(([k, t]) => [k, { id: t && t.id, name: t && t.name, color: t && t.color, color2: t && t.color2, base: t && t.livery && (t.livery.colors && t.livery.colors.base || t.livery.base) }])),
    };
    window.__tlRaceView = v;
  } catch (e) {}
  return v;
}
`;
    return Buffer.from(src, 'utf8');
  }
  if (norm === 'js/drive/view.js') {
    let src = buf.toString('utf8');
    const needle = 'export async function createDriveView(container, world, opts = {}) {';
    if (!src.includes(needle)) throw new Error('Instrumentation mismatch in js/drive/view.js');
    src = src.replace(needle, 'async function __orig_createDriveView(container, world, opts = {}) {');
    src += `
export async function createDriveView(container, world, opts = {}) {
  const v = await __orig_createDriveView(container, world, opts);
  try {
    window.__tlDriveOpts = {
      teamIds: Object.keys((opts && opts.teams) || {}),
      teams: Object.fromEntries(Object.entries((opts && opts.teams) || {}).map(([k, t]) => [k, { id: t && t.id, name: t && t.name, color: t && t.color, color2: t && t.color2, base: t && t.livery && (t.livery.colors && t.livery.colors.base || t.livery.base) }])),
    };
    window.__tlDriveView = v;
  } catch (e) {}
  return v;
}
`;
    return Buffer.from(src, 'utf8');
  }
  return buf;
}

const RESERVED_PORT = (p) => (p >= 8000 && p <= 8003) || (p >= 8765 && p <= 8781);
async function freePort() {
  for (let i = 0; i < 25; i++) {
    const p = await new Promise((resolve, reject) => {
      const s = net.createServer();
      s.unref();
      s.on('error', reject);
      s.listen(0, '127.0.0.1', () => { const port = s.address().port; s.close(() => resolve(port)); });
    });
    if (!RESERVED_PORT(p)) return p;
  }
  throw new Error('Could not find free port');
}

async function startStaticServer() {
  const port = await freePort();
  const srv = http.createServer((req, res) => {
    const urlPath = (req.url || '/').split('?')[0];
    const rel = urlPath === '/' ? 'index.html' : decodeURIComponent(urlPath).replace(/^\/+/, '');
    const full = path.resolve(ROOT, rel);
    if (!full.startsWith(ROOT)) { res.writeHead(403); return res.end('forbidden'); }
    fs.readFile(full, (err, data) => {
      if (err) { res.writeHead(404); return res.end('not found'); }
      let out = data;
      try { out = instrumentJs(rel, data); } catch (e) {
        console.error('[instrument]', e);
        res.writeHead(500); return res.end(String(e));
      }
      res.writeHead(200, {
        'content-type': MIME[path.extname(full).toLowerCase()] || 'application/octet-stream',
        'cache-control': 'no-store',
      });
      res.end(out);
    });
  });
  await new Promise(r => srv.listen(port, '127.0.0.1', r));
  return { srv, baseUrl: `http://127.0.0.1:${port}/` };
}

async function launchBrowser() {
  let chromium;
  try { ({ chromium } = await import('playwright-core')); }
  catch {
    const g = execSync('npm root -g').toString().trim();
    ({ chromium } = createRequire(g + '/')('playwright-core'));
  }
  const flags = (process.env.CHROME_FLAGS || '--use-angle=gl-egl --ignore-gpu-blocklist --enable-gpu-rasterization')
    .split(/\s+/).filter(Boolean)
    .concat(['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--hide-scrollbars']);
  return chromium.launch({ channel: 'chrome', headless: !HEADED, args: flags });
}

// ---------------------------------------------------------------------------
// Browser helpers: settle showroom/2D canvas + sample pixels accurately
// ---------------------------------------------------------------------------
async function waitScreen(page, screen, timeout = 25000) {
  await page.waitForFunction(
    (s) => { const a = document.getElementById('app'); return !!a && a.dataset.screen === s; },
    screen,
    { timeout },
  );
}

async function settleShowroom(page, extraMs = 250) {
  await page.evaluate(async () => {
    const sr = window.__shell && window.__shell.showroom;
    const inst = sr && sr.instance;
    if (!inst) return;
    if (typeof inst.ready?.then === 'function') await inst.ready;
    if (typeof inst.settle === 'function') await inst.settle();
    if (typeof inst.renderOnce === 'function') inst.renderOnce();
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
  if (extraMs > 0) await page.waitForTimeout(extraMs);
  await page.evaluate(async () => {
    const inst = window.__shell?.showroom?.instance;
    if (inst && typeof inst.renderOnce === 'function') inst.renderOnce();
    await new Promise(r => requestAnimationFrame(r));
  });
}

async function getShowroomDiag(page) {
  return page.evaluate(() => {
    const st = window.__game?.state;
    const inst = window.__shell?.showroom?.instance;
    const stats = inst && typeof inst.stats === 'function' ? inst.stats() : null;
    const logs = (window.__tlLog || []).filter(x => x.fn === 'showroom.show');
    const last = logs.length ? logs[logs.length - 1] : null;
    return {
      stateTeamId: st ? st.teamId : null,
      stats,
      lastCall: last,
    };
  });
}

/**
 * Takes a 1600x900 PNG screenshot AND samples exact RGB clusters at showroom.pick() raycast
 * locations for engineCover, sidepod, and nose directly from the composited screenshot PNG!
 */
async function captureAndSampleShowroomCar(page, outFile) {
  await settleShowroom(page, 200);
  const pngBuf = await page.screenshot({ path: outFile });
  const b64 = pngBuf.toString('base64');
  const sample = await page.evaluate(async (pngB64) => {
    const inst = window.__shell?.showroom?.instance;
    const cv = document.getElementById('showroom');
    if (!inst || !cv) return { ok: false, reason: 'no-showroom' };
    const rect = cv.getBoundingClientRect();
    // Raycast grid across the visible showroom canvas to locate exact engineCover, sidepod, nose pixels
    const buckets = { engineCover: [], sidepod: [], nose: [], anyCar: [] };
    const cols = 64, rows = 36;
    for (let gy = 2; gy < rows - 2; gy++) {
      for (let gx = 2; gx < cols - 2; gx++) {
        const cx = rect.left + (gx + 0.5) / cols * rect.width;
        const cy = rect.top + (gy + 0.5) / rows * rect.height;
        const hit = inst.pick(cx, cy);
        if (!hit || hit.kind !== 'car') continue;
        const px = Math.round(cx), py = Math.round(cy);
        if (hit.slotId === 'engineCover' || hit.slotId === 'engineCoverRear' || hit.slotId === 'engineFin') {
          buckets.engineCover.push([px, py]);
        }
        if (hit.slotId === 'sidepod' || hit.slotId === 'sidepodLower' || hit.slotId === 'sidepodTop') {
          buckets.sidepod.push([px, py]);
        }
        if (hit.slotId === 'nose' || hit.slotId === 'noseSide' || hit.slotId === 'noseUpper' || hit.slotId === 'noseTip') {
          buckets.nose.push([px, py]);
        }
        if (/^(engineCover|sidepod|nose|cockpit)/.test(hit.slotId || '')) {
          buckets.anyCar.push([px, py]);
        }
      }
    }
    // Decode screenshot into an offscreen 2D canvas and sample exact RGB at those coordinates
    const img = new Image();
    img.src = 'data:image/png;base64,' + pngB64;
    await img.decode();
    const off = document.createElement('canvas');
    off.width = img.width; off.height = img.height;
    const ctx = off.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0);
    const idata = ctx.getImageData(0, 0, off.width, off.height).data;

    function summarize(pts) {
      if (!pts.length) return { count: 0, dominant: null, median: null, top3: [] };
      const hist = new Map();
      const rs = [], gs = [], bs = [];
      for (const [x, y] of pts) {
        if (x < 0 || y < 0 || x >= off.width || y >= off.height) continue;
        const i = (y * off.width + x) * 4;
        const r = idata[i], g = idata[i + 1], b = idata[i + 2];
        rs.push(r); gs.push(g); bs.push(b);
        const qr = (r >> 4), qg = (g >> 4), qb = (b >> 4);
        const k = (qr << 8) | (qg << 4) | qb;
        let e = hist.get(k);
        if (!e) { e = { n: 0, r: 0, g: 0, b: 0 }; hist.set(k, e); }
        e.n++; e.r += r; e.g += g; e.b += b;
      }
      const sorted = [...hist.values()].sort((a, b) => b.n - a.n);
      const toHex = (r, g, b) => '#' + [r, g, b].map(v => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase();
      const top3 = sorted.slice(0, 3).map(e => ({
        hex: toHex(e.r / e.n, e.g / e.n, e.b / e.n),
        pct: +(100 * e.n / pts.length).toFixed(1),
      }));
      rs.sort((a, b) => a - b); gs.sort((a, b) => a - b); bs.sort((a, b) => a - b);
      const mid = rs.length >> 1;
      const bbox = pts.reduce((a, [x, y]) => [Math.min(a[0], x), Math.min(a[1], y), Math.max(a[2], x), Math.max(a[3], y)], [9999, 9999, 0, 0]);
      return {
        count: pts.length,
        dominant: top3[0] ? top3[0].hex : null,
        median: toHex(rs[mid], gs[mid], bs[mid]),
        top3,
        bbox,
      };
    }

    return {
      ok: true,
      engineCover: summarize(buckets.engineCover),
      sidepod: summarize(buckets.sidepod),
      nose: summarize(buckets.nose),
      anyCar: summarize(buckets.anyCar),
    };
  }, b64);
  const diag = await getShowroomDiag(page);
  return { file: path.relative(OUT, outFile), diag, sample };
}

/**
 * Waits for a 2D/3D figure-stage view (.livery-flat canvas) to finish painting after clicking its tab,
 * captures 1600x900 PNG, and samples dominant suit torso RGB (for driver view) or canvas colors.
 */
async function captureFlatView(page, expectedKitFn, outFile, sampleMode = 'none') {
  // Wait for the kit2d spy log to advance + non-blank canvas render
  await page.waitForFunction((fnName) => {
    const logs = (window.__tlLog || []).filter(x => x.fn === fnName);
    const cv = document.querySelector('.livery-flat canvas');
    if (!logs.length || !cv || cv.width < 50 || cv.height < 50) return false;
    return true;
  }, expectedKitFn, { timeout: 25000 });
  // Wait for 3D figure-stage async WebGL blit to settle (give GLB load + blit plenty of room on first load)
  await page.waitForFunction(() => {
    const cv = document.querySelector('.livery-flat canvas');
    if (!cv || cv.width < 50 || cv.height < 50) return false;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    if (!ctx) return false;
    const d = ctx.getImageData(Math.floor(cv.width * 0.45), Math.floor(cv.height * 0.35), Math.max(4, Math.floor(cv.width * 0.1)), Math.max(4, Math.floor(cv.height * 0.1))).data;
    let nonZero = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200 && (d[i] + d[i + 1] + d[i + 2]) > 25) nonZero++;
    return nonZero > 10;
  }, null, { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(450);

  const pngBuf = await page.screenshot({ path: outFile });
  const result = await page.evaluate(async ({ fnName, mode }) => {
    const logs = (window.__tlLog || []).filter(x => x.fn === fnName);
    const lastCall = logs.length ? logs[logs.length - 1] : null;
    const st = window.__game?.state;
    const cv = document.querySelector('.livery-flat canvas');
    let spots = [];
    try {
      const KIT = await import('/js/kit2d.js');
      if (cv && typeof KIT.kitSpots === 'function') spots = KIT.kitSpots(cv);
    } catch (e) {}

    let sample = null;
    if (cv && mode === 'torso') {
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      const W = cv.width, H = cv.height;
      const cssW = cv.clientWidth || W, cssH = cv.clientHeight || H;
      const sx = W / cssW, sy = H / cssH;
      const findSpot = (id) => spots.find(s => s.id === id);
      const chest = findSpot('suitChest');
      const chestLo = findSpot('suitChestLower');
      const abd = findSpot('suitAbdomen');
      const side = findSpot('suitSide');
      // Build a tight torso box in backing pixels using kitSpots when available, else geometric torso core
      let x0, y0, x1, y1, roiSource = 'fallback';
      if (chest && abd) {
        x0 = Math.round((chest.x + chest.w * 0.08) * sx);
        x1 = Math.round((chest.x + chest.w * 0.92) * sx);
        y0 = Math.round((chest.y - chest.h * 0.20) * sy);
        y1 = Math.round((abd.y + abd.h * 1.15) * sy);
        roiSource = 'kitSpots:chest-abdomen';
      } else if (chest) {
        x0 = Math.round((chest.x + chest.w * 0.05) * sx);
        x1 = Math.round((chest.x + chest.w * 0.95) * sx);
        y0 = Math.round((chest.y - chest.h * 0.15) * sy);
        y1 = Math.round((chest.y + chest.h * 2.8) * sy);
        roiSource = 'kitSpots:chest';
      } else {
        x0 = Math.round(W * 0.44); x1 = Math.round(W * 0.56);
        y0 = Math.round(H * 0.27); y1 = Math.round(H * 0.47);
      }
      x0 = Math.max(0, Math.min(W - 2, x0)); x1 = Math.max(x0 + 2, Math.min(W - 1, x1));
      y0 = Math.max(0, Math.min(H - 2, y0)); y1 = Math.max(y0 + 2, Math.min(H - 1, y1));

      const data = ctx.getImageData(x0, y0, x1 - x0, y1 - y0).data;
      const hist = new Map();
      const rs = [], gs = [], bs = [];
      let count = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] < 200) continue;
        const r = data[i], g = data[i + 1], b = data[i + 2];
        rs.push(r); gs.push(g); bs.push(b);
        const k = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
        let e = hist.get(k);
        if (!e) { e = { n: 0, r: 0, g: 0, b: 0 }; hist.set(k, e); }
        e.n++; e.r += r; e.g += g; e.b += b;
        count++;
      }
      const sorted = [...hist.values()].sort((a, b) => b.n - a.n);
      const toHex = (r, g, b) => '#' + [r, g, b].map(v => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase();
      const top3 = sorted.slice(0, 3).map(e => ({
        hex: toHex(e.r / e.n, e.g / e.n, e.b / e.n),
        pct: +(100 * e.n / Math.max(1, count)).toFixed(1),
      }));
      rs.sort((a, b) => a - b); gs.sort((a, b) => a - b); bs.sort((a, b) => a - b);
      const mid = rs.length >> 1;
      sample = {
        roiSource,
        roiPx: [x0, y0, x1, y1],
        count,
        dominant: top3[0] ? top3[0].hex : null,
        median: count ? toHex(rs[mid], gs[mid], bs[mid]) : null,
        top3,
        spotIds: spots.map(s => s.id),
      };
    } else if (cv && mode === 'garage') {
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      const W = cv.width, H = cv.height;
      // Sample header strip & side walls (upper third + mid-sides) to summarize garage team colors
      const data = ctx.getImageData(Math.round(W * 0.12), Math.round(H * 0.12), Math.round(W * 0.76), Math.round(H * 0.45)).data;
      const hist = new Map();
      let count = 0;
      for (let i = 0; i < data.length; i += 16) {
        if (data[i + 3] < 200) continue;
        const r = data[i], g = data[i + 1], b = data[i + 2];
        const k = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
        let e = hist.get(k);
        if (!e) { e = { n: 0, r: 0, g: 0, b: 0 }; hist.set(k, e); }
        e.n++; e.r += r; e.g += g; e.b += b;
        count++;
      }
      const sorted = [...hist.values()].sort((a, b) => b.n - a.n);
      const toHex = (r, g, b) => '#' + [r, g, b].map(v => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase();
      sample = {
        count,
        top5: sorted.slice(0, 5).map(e => ({ hex: toHex(e.r / e.n, e.g / e.n, e.b / e.n), pct: +(100 * e.n / Math.max(1, count)).toFixed(1) })),
        spotIds: spots.map(s => s.id),
      };
    }
    return {
      stateTeamId: st ? st.teamId : null,
      lastCall,
      spotCount: spots.length,
      sample,
    };
  }, { fnName: expectedKitFn, mode: sampleMode });

  return { file: path.relative(OUT, outFile), ...result, pngBytes: pngBuf.length };
}

/**
 * Clicks through real UI: Title -> New career -> Manager -> Choose team -> Career settings -> Start career.
 */
async function startNewCareerViaUI(page, baseUrl, teamId, mgrName = 'Alex Mercer') {
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
  await waitScreen(page, 'title', 15000);
  await page.getByRole('button', { name: 'New career' }).click();
  await waitScreen(page, 'newgame', 10000);
  const nameIn = page.locator('.ng input[placeholder="First and last name"]');
  await nameIn.waitFor({ state: 'visible', timeout: 8000 });
  await nameIn.fill(mgrName);
  await page.getByRole('button', { name: 'Choose a team' }).click();
  const teamBtn = page.locator(`button.ng-team[data-team="${teamId}"]`);
  await teamBtn.waitFor({ state: 'visible', timeout: 8000 });
  await teamBtn.click();
  await page.waitForTimeout(150);
  await page.getByRole('button', { name: 'Career settings' }).click();
  const startBtn = page.getByRole('button', { name: 'Start career' });
  await startBtn.waitFor({ state: 'visible', timeout: 8000 });
  await startBtn.click();
  await waitScreen(page, 'hub', 15000);
  await page.waitForFunction((id) => window.__game?.state?.teamId === id, teamId, { timeout: 10000 });
}

/**
 * Navigates to Livery through the real sidebar button and captures Car (Front 3/4), Helmet, Driver (Front), Team, Garage.
 */
async function captureAllLiveryViews(page, prefix, expectedTeamId, expectedCarHexes, expectedSuitHexes) {
  // Open Livery through the real UI sidebar
  const navBtn = page.locator('aside button[data-screen="livery"], nav button[data-screen="livery"], button:has-text("Livery")').first();
  if (await navBtn.count() && await navBtn.isVisible()) {
    await navBtn.click();
  } else {
    await page.evaluate(() => window.__shell.nav('livery'));
  }
  await waitScreen(page, 'livery', 15000);

  const clickMain = async (label) => {
    const btn = page.locator('.livery-sw-main button').filter({ hasText: new RegExp(`^${label}$`, 'i') }).first();
    await btn.waitFor({ state: 'visible', timeout: 10000 });
    await btn.click();
  };
  const clickAngle = async (label) => {
    const btn = page.locator('.livery-sub [aria-label="Angle"] button').filter({ hasText: new RegExp(`^${label}$`, 'i') }).first();
    if (await btn.count() && await btn.isVisible()) await btn.click();
  };

  // 1. Car (Front 3/4)
  await clickMain('Car');
  await clickAngle('Front 3/4');
  const carRes = await captureAndSampleShowroomCar(page, path.join(RAW, `${prefix}_car.png`));

  // 2. Helmet
  await clickMain('Helmet');
  await settleShowroom(page, 250);
  const helmetPath = path.join(RAW, `${prefix}_helmet.png`);
  await page.screenshot({ path: helmetPath });
  const helmetDiag = await getShowroomDiag(page);

  // 3. Driver (Front)
  await page.evaluate(() => { window.__tlLog = (window.__tlLog || []).filter(x => x.fn !== 'kit2d.renderDriver'); });
  await clickMain('Driver');
  await clickAngle('Front');
  const driverRes = await captureFlatView(page, 'kit2d.renderDriver', path.join(RAW, `${prefix}_driver.png`), 'torso');

  // 4. Team
  await page.evaluate(() => { window.__tlLog = (window.__tlLog || []).filter(x => x.fn !== 'kit2d.renderTeamWear'); });
  await clickMain('Team');
  const teamRes = await captureFlatView(page, 'kit2d.renderTeamWear', path.join(RAW, `${prefix}_team.png`), 'none');

  // 5. Garage
  await page.evaluate(() => { window.__tlLog = (window.__tlLog || []).filter(x => x.fn !== 'kit2d.renderGarage'); });
  await clickMain('Garage');
  const garageRes = await captureFlatView(page, 'kit2d.renderGarage', path.join(RAW, `${prefix}_garage.png`), 'garage');

  // Evaluate PASS/FAIL on stage team ids & measured colors
  const carEngineHex = carRes.sample?.engineCover?.dominant || carRes.sample?.anyCar?.dominant || null;
  const carSidepodHex = carRes.sample?.sidepod?.dominant || null;
  const carNoseHex = carRes.sample?.nose?.dominant || null;
  const suitTorsoHex = driverRes.sample?.dominant || null;

  const carColorCheck = colorMatchesExpected(carEngineHex, expectedCarHexes);
  const suitColorCheck = colorMatchesExpected(suitTorsoHex, expectedSuitHexes);

  const carDrawnId = carRes.diag?.lastCall?.reqTeamObjId || carRes.diag?.lastCall?.reqTeamId || (carRes.diag?.stats?.livery || '').split('|')[0] || null;
  const helmetDrawnId = helmetDiag?.lastCall?.reqTeamObjId || helmetDiag?.lastCall?.reqTeamId || null;
  const driverDrawnId = driverRes.lastCall?.teamId || null;
  const teamDrawnId = teamRes.lastCall?.teamId || null;
  const garageDrawnId = garageRes.lastCall?.teamId || null;

  return {
    car: {
      file: carRes.file,
      drawnTeamId: carDrawnId,
      liveryKey: carRes.diag?.stats?.livery || '',
      engineCoverHex: carEngineHex,
      sidepodHex: carSidepodHex,
      noseHex: carNoseHex,
      engineCoverTop3: carRes.sample?.engineCover?.top3 || [],
      colorCheck: carColorCheck,
      ok: carDrawnId === expectedTeamId && carColorCheck.ok,
    },
    helmet: {
      file: path.relative(OUT, helmetPath),
      drawnTeamId: helmetDrawnId,
      driverId: helmetDiag?.lastCall?.driverId || null,
      ok: helmetDrawnId === expectedTeamId,
    },
    driver: {
      file: driverRes.file,
      drawnTeamId: driverDrawnId,
      driverId: driverRes.lastCall?.driverId || null,
      wearPassed: driverRes.lastCall?.wear || null,
      torsoHex: suitTorsoHex,
      torsoTop3: driverRes.sample?.top3 || [],
      roiSource: driverRes.sample?.roiSource || null,
      colorCheck: suitColorCheck,
      ok: driverDrawnId === expectedTeamId && suitColorCheck.ok,
    },
    team: {
      file: teamRes.file,
      drawnTeamId: teamDrawnId,
      wearPassed: teamRes.lastCall?.wear || null,
      ok: teamDrawnId === expectedTeamId,
    },
    garage: {
      file: garageRes.file,
      drawnTeamId: garageDrawnId,
      wearPassed: garageRes.lastCall?.wear || null,
      top5: garageRes.sample?.top5 || [],
      ok: garageDrawnId === expectedTeamId,
    },
  };
}

// ---------------------------------------------------------------------------
// MODE 1: All 11 teams (sharded via --teams id1,id2,...)
// ---------------------------------------------------------------------------
async function runTeamsMode(browser, baseUrl) {
  const teamArg = arg('teams', TEAMS.map(t => t.id).join(','));
  const list = teamArg.split(',').map(s => s.trim()).filter(Boolean);
  const results = [];

  for (const teamId of list) {
    const tDef = teamById[teamId];
    if (!tDef) throw new Error(`Unknown teamId: ${teamId}`);
    const areas = (tDef.livery && tDef.livery.areas) || {};
    // Expected engine cover color(s) from game data (e.g. Ferrari has white front engine cover + red tail!)
    const expectedCar = [areas.engineCover, areas.engineCoverTail, tDef.livery?.base, tDef.color].filter(Boolean);
    const expectedSuit = [WEAR[teamId]?.body, WEAR[teamId]?.side].filter(Boolean);

    log(`=== Team ${teamId} (${tDef.short}) ===`);
    const context = await browser.newContext({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
    page.on('console', m => { if (m.type() === 'error') errors.push(`console.error: ${m.text().slice(0, 200)}`); });

    try {
      await startNewCareerViaUI(page, baseUrl, teamId, `QA ${tDef.short}`);
      // Force save so IndexedDB holds this career before checking Title reload
      await page.evaluate(async () => {
        if (window.__shell?.hooks?.save?.now) await window.__shell.hooks.save.now();
      });

      // Capture Hub showroom
      const hubRes = await captureAndSampleShowroomCar(page, path.join(RAW, `${teamId}_hub.png`));
      const hubDrawnId = hubRes.diag?.lastCall?.reqTeamObjId || hubRes.diag?.lastCall?.reqTeamId || (hubRes.diag?.stats?.livery || '').split('|')[0] || null;
      const hubHex = hubRes.sample?.engineCover?.dominant || hubRes.sample?.anyCar?.dominant || null;
      const hubColorCheck = colorMatchesExpected(hubHex, expectedCar);

      // Capture all 5 Livery views
      const livery = await captureAllLiveryViews(page, teamId, teamId, expectedCar, expectedSuit);

      // Capture Title showroom after career starts (both via Quit-to-Title AND via full page reload!)
      await page.evaluate(() => { window.__tlLog = []; });
      await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
      await waitScreen(page, 'title', 15000);
      await page.waitForTimeout(900); // allow async saves.list() to resolve!
      const titleRes = await captureAndSampleShowroomCar(page, path.join(RAW, `${teamId}_title.png`));
      const titleDrawnId = titleRes.diag?.lastCall?.reqTeamObjId || titleRes.diag?.lastCall?.reqTeamId || (titleRes.diag?.stats?.livery || '').split('|')[0] || null;
      const titleHex = titleRes.sample?.engineCover?.dominant || titleRes.sample?.anyCar?.dominant || null;
      const titleColorCheck = colorMatchesExpected(titleHex, expectedCar);
      const titleContinueText = await page.locator('.title-resume').textContent().catch(() => '');

      const row = {
        teamId,
        short: tDef.short,
        stateTeamId: hubRes.diag?.stateTeamId || null,
        expectedCarHex: (areas.engineCover || tDef.livery?.base || tDef.color).toUpperCase(),
        expectedCarAll: expectedCar.map(h => h.toUpperCase()),
        expectedSuitHex: (WEAR[teamId]?.body || '').toUpperCase(),
        hub: {
          file: hubRes.file,
          drawnTeamId: hubDrawnId,
          liveryKey: hubRes.diag?.stats?.livery || '',
          engineCoverHex: hubHex,
          colorCheck: hubColorCheck,
          ok: hubDrawnId === teamId && hubColorCheck.ok,
        },
        title: {
          file: titleRes.file,
          drawnTeamId: titleDrawnId,
          liveryKey: titleRes.diag?.stats?.livery || '',
          engineCoverHex: titleHex,
          colorCheck: titleColorCheck,
          continueText: String(titleContinueText || '').replace(/\s+/g, ' ').trim(),
          ok: titleDrawnId === teamId && titleColorCheck.ok,
        },
        livery,
        errors,
      };
      row.liveryAndHubOk = row.hub.ok && livery.car.ok && livery.helmet.ok && livery.driver.ok && livery.team.ok && livery.garage.ok;
      row.allOk = row.liveryAndHubOk && row.title.ok && errors.length === 0;
      results.push(row);
      log(`Done ${teamId}`, {
        hub: `${hubDrawnId}:${hubHex}:${row.hub.ok ? 'PASS' : 'FAIL'}`,
        car: `${livery.car.drawnTeamId}:${livery.car.engineCoverHex}:${livery.car.ok ? 'PASS' : 'FAIL'}`,
        suit: `${livery.driver.drawnTeamId}:${livery.driver.torsoHex}:${livery.driver.ok ? 'PASS' : 'FAIL'}`,
        title: `${titleDrawnId}:${titleHex}:${row.title.ok ? 'PASS' : 'FAIL'}`,
        errs: errors.length,
      });
    } finally {
      await context.close();
    }
  }

  const outJson = path.join(OUT, `${TAG}.json`);
  fs.writeFileSync(outJson, JSON.stringify({ tag: TAG, mode: MODE, teams: results }, null, 2));
  log(`Wrote ${outJson}`);
}

// ---------------------------------------------------------------------------
// Helpers for Watched-race garage/pit crew & Driven-race car/suit verification
// ---------------------------------------------------------------------------
async function advanceToOpenWeekend(page) {
  return page.evaluate(async () => {
    const { game, shell } = window.__game;
    const st = shell.state;
    const CAR = await import('/js/mgr/car.js');
    const PEOPLE = await import('/js/mgr/people.js');
    const COMM = await import('/js/mgr/commercial.js');
    const manage = () => { for (const m of [CAR, PEOPLE, COMM]) if (typeof m.autoManage === 'function') m.autoManage(st); };
    const readAll = () => { for (const m of st.inbox || []) m.read = true; };
    for (let guard = 0; guard < 800; guard++) {
      if (st.weekend) break;
      const r = game.advance(st, { maxDays: 7 });
      manage();
      if (r.stop === 'weekend') break;
      if (r.stop === 'seasonEnd') { game.endSeason(st); readAll(); }
      else if (r.stop === 'newSeason') { game.startNextSeason(st); manage(); readAll(); }
      else if (r.stop === 'decision') { readAll(); }
    }
    st.settings = Object.assign({}, st.settings, { driveMode: true, quality: 'high' });
    shell.setState(st);
    shell.nav('weekend');
    return { season: st.season, round: st.round, date: st.date, teamId: st.teamId, hasWeekend: !!st.weekend };
  });
}

async function verifyWatchedAndDriven(page, prefix, expectedTeamId, expectedCarHexes, expectedSuitHexes) {
  const wkInfo = await advanceToOpenWeekend(page);
  await waitScreen(page, 'weekend', 15000);
  await page.waitForTimeout(300);

  // ---- 1. WATCHED SESSION: inspect player's garage / pit crew & player car ----
  // Click Watch on the first ready session (Practice)
  const watchChoiceBtn = page.locator('button:has-text("Watch")').first();
  if (await watchChoiceBtn.count() && await watchChoiceBtn.isVisible()) await watchChoiceBtn.click();
  await page.waitForTimeout(150);
  const startWatchBtn = page.locator('.wk-act button.btn-primary, button:has-text("Watch Practice"), button:has-text("Watch session"), button:has-text("Play")').first();
  await startWatchBtn.waitFor({ state: 'visible', timeout: 10000 });
  await startWatchBtn.click();

  await page.waitForFunction(
    () => window.__fm && window.__fm.ready === true && window.__fm.mode === 'watch' && window.__fm.view,
    null,
    { timeout: 90000 },
  );
  await page.waitForTimeout(500);

  // Inspect watched race team config, cars, pit garage/crew materials, and aim camera at player's pit box & crew!
  const watchAudit = await page.evaluate(async (expId) => {
    const fm = window.__fm;
    const view = fm.view;
    const cfg = fm.config || {};
    const teamVis = cfg.teams && cfg.teams[expId] ? cfg.teams[expId] : null;
    const playerCars = (view.cars || []).filter(c => c.teamId === expId);
    const tl = await import('/js/scenery/teamlook.js');
    const boxIdx = tl.boxIndexOf(expId);
    const paint = tl.teamPaint(expId, teamVis);

    // Search Three.js scene for pit crew / pit box / garage meshes belonging to this team
    const crewMeshes = [];
    const garageMeshes = [];
    view.scene.traverse((obj) => {
      const n = String(obj.name || '');
      if (/pitcrew|crew/i.test(n)) {
        crewMeshes.push({ name: n, pos: obj.position ? [obj.position.x, obj.position.y, obj.position.z] : null });
      }
      if (/pitbox|garage|pit_bay|pit-bay/i.test(n)) {
        garageMeshes.push(n);
      }
    });

    // Position the camera cleanly looking at the player's car/garage in pit lane for visual proof
    const pCar = playerCars[0];
    if (pCar && view.setFocus) view.setFocus(pCar.id);
    if (view.setCamera) view.setCamera('pit');
    if (typeof window.advanceTime === 'function') window.advanceTime(60);

    // Also inspect player car world position and aim camera close to the player's pit box / garage bay
    let camAimed = 'pit';
    try {
      const pathObj = view.path;
      const trackObj = view.track;
      const boxes = trackObj && trackObj.pitBoxes ? trackObj.pitBoxes : null;
      const box = boxes && boxes[boxIdx] ? boxes[boxIdx] : null;
      if (box && view.camera3d) {
        // Aim from pit-lane side slightly elevated looking into the team's garage bay + crew + car
        const bx = box.x ?? (box.pos && box.pos.x);
        const by = box.y ?? (box.pos && box.pos.y) ?? 0;
        const bz = box.z ?? (box.pos && box.pos.z);
        const nx = box.nx ?? 0, nz = box.nz ?? 1;
        if (Number.isFinite(bx) && Number.isFinite(bz)) {
          // Put player car in pit view if possible, else aim camera3d directly
          view.camera3d.position.set(bx + nx * 9.5, by + 3.2, bz + nz * 9.5);
          view.camera3d.lookAt(bx, by + 1.4, bz);
          view.camera3d.updateMatrixWorld(true);
          if (view.post && view.post.render) view.post.render(view.scene, view.camera3d);
          else if (view.renderer) view.renderer.render(view.scene, view.camera3d);
          camAimed = `pitBox[${boxIdx}]`;
        }
      }
    } catch (e) {}

    return {
      expId,
      boxIdx,
      cfgTeamPresent: !!teamVis,
      cfgTeamId: teamVis && teamVis.id || null,
      cfgTeamColor: teamVis && teamVis.color || null,
      cfgTeamBase: teamVis && teamVis.livery && (teamVis.livery.colors && teamVis.livery.colors.base || teamVis.livery.base) || null,
      teamPaint: { id: paint.id, short: paint.short, main: paint.main, second: paint.second, box: paint.box, founded: paint.founded },
      playerCars: playerCars.map(c => ({ id: c.id, teamId: c.teamId, carTeamId: c.car && c.car.team && c.car.team.id, carTeamColor: c.car && c.car.team && c.car.team.color })),
      crewMeshCount: crewMeshes.length,
      garageMeshSample: garageMeshes.slice(0, 8),
      camAimed,
    };
  }, expectedTeamId);

  await page.waitForTimeout(250);
  const watchGarageFile = path.join(RAW, `${prefix}_watch_garage.png`);
  await page.screenshot({ path: watchGarageFile });

  // Also grab a close chase shot of the player car in Watch mode!
  await page.evaluate(() => {
    const fm = window.__fm;
    if (fm?.view?.setCamera) fm.view.setCamera('chase');
    if (typeof window.advanceTime === 'function') window.advanceTime(120);
  });
  await page.waitForTimeout(200);
  const watchCarFile = path.join(RAW, `${prefix}_watch_car.png`);
  await page.screenshot({ path: watchCarFile });

  // Exit Watch session cleanly via fm.api.quit()
  await page.evaluate(() => {
    if (window.__fm?.api?.quit) window.__fm.api.quit();
  });
  await page.waitForFunction(() => { const s = document.getElementById('session'); return !s || s.hidden; }, null, { timeout: 15000 });
  await waitScreen(page, 'weekend', 15000);
  await page.waitForTimeout(300);

  // ---- 2. DRIVEN SESSION: inspect driven car body & cockpit suit/sleeves/gloves ----
  // Toggle Drive mode on Weekend screen through the real UI
  const driveTab = page.locator('button:has-text("Drive")').first();
  await driveTab.waitFor({ state: 'visible', timeout: 8000 });
  await driveTab.click();
  await page.waitForTimeout(200);
  const startDriveBtn = page.locator('.wk-act button.btn-primary, button:has-text("Drive Practice"), button:has-text("Drive session")').first();
  await startDriveBtn.waitFor({ state: 'visible', timeout: 8000 });
  await startDriveBtn.click();

  await page.waitForFunction(
    () => window.__fm && window.__fm.ready === true && window.__fm.mode === 'drive' && window.__fm.view,
    null,
    { timeout: 90000 },
  );
  await page.waitForTimeout(600);

  // Inspect driven car team + cockpit driver suit texture/colors in the live Three.js scene!
  const driveAudit = await page.evaluate(async (expId) => {
    const fm = window.__fm;
    const view = fm.view;
    const world = fm.world;
    const pCar = (view.cars || []).find(c => c.isPlayer);
    const suitMod = await import('/js/drive/look/livery-suit.js');
    const resolvedSuitPal = pCar && pCar.car && pCar.car.team ? suitMod.resolveSuitPalette(pCar.car.team) : null;

    // Inspect actual suit/glove materials on the player car + cockpit rig
    const suitMats = [];
    if (pCar && pCar.car && pCar.car.group) {
      pCar.car.group.traverse((o) => {
        if (!o.isMesh || !o.material) return;
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) {
          if (!m) continue;
          const nm = String(m.name || '');
          const mapNm = String((m.map && m.map.name) || '');
          if (/suit|glove|ck-suit|ck-glove/i.test(nm + ' ' + mapNm + ' ' + (o.name || ''))) {
            suitMats.push({
              mesh: o.name || '',
              mat: nm,
              map: mapNm,
              color: m.color ? '#' + m.color.getHexString().toUpperCase() : null,
            });
          }
        }
      });
    }
    return {
      expId,
      worldPlayerTeamId: world?.player?.teamId || pCar?.teamId || null,
      playerCarTeamId: pCar?.car?.team?.id || null,
      playerCarTeamName: pCar?.car?.team?.name || null,
      playerCarColor: pCar?.car?.team?.color || null,
      playerCarBase: pCar?.car?.team?.livery?.colors?.base || pCar?.car?.team?.livery?.base || null,
      resolvedSuitPal,
      suitMats: suitMats.slice(0, 12),
    };
  }, expectedTeamId);

  // Capture Driven Chase view (car exterior)
  await page.evaluate(() => {
    window.__fm.view.setCamera('chase');
    if (typeof window.advanceTime === 'function') window.advanceTime(60);
  });
  await page.waitForTimeout(250);
  const driveCarFile = path.join(RAW, `${prefix}_drive_car.png`);
  const driveCarBuf = await page.screenshot({ path: driveCarFile });

  // Capture Driven T-cam view (halo + helmet + shoulders + front body)
  await page.evaluate(() => {
    window.__fm.view.setCamera('tcam');
    if (typeof window.advanceTime === 'function') window.advanceTime(60);
  });
  await page.waitForTimeout(250);
  const driveTcamFile = path.join(RAW, `${prefix}_drive_tcam.png`);
  await page.screenshot({ path: driveTcamFile });

  // Capture Driven Cockpit view (driver arms/sleeves + gloves + steering wheel)
  await page.evaluate(() => {
    window.__fm.view.setCamera('cockpit');
    if (typeof window.advanceTime === 'function') window.advanceTime(60);
  });
  await page.waitForTimeout(250);
  const driveCockpitFile = path.join(RAW, `${prefix}_drive_cockpit.png`);
  const driveCockpitBuf = await page.screenshot({ path: driveCockpitFile });

  // Sample central car engine-cover / bodywork region in chase view + lower sleeve region in cockpit view
  const drivePixels = await page.evaluate(async ({ chaseB64, cockpitB64 }) => {
    async function sampleRect(b64, x0f, y0f, x1f, y1f) {
      const img = new Image();
      img.src = 'data:image/png;base64,' + b64;
      await img.decode();
      const cv = document.createElement('canvas');
      cv.width = img.width; cv.height = img.height;
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0);
      const x0 = Math.round(img.width * x0f), y0 = Math.round(img.height * y0f);
      const w = Math.max(4, Math.round(img.width * (x1f - x0f))), h = Math.max(4, Math.round(img.height * (y1f - y0f)));
      const d = ctx.getImageData(x0, y0, w, h).data;
      const hist = new Map();
      let n = 0;
      for (let i = 0; i < d.length; i += 4) {
        const r = d[i], g = d[i + 1], b = d[i + 2];
        const k = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
        let e = hist.get(k);
        if (!e) { e = { n: 0, r: 0, g: 0, b: 0 }; hist.set(k, e); }
        e.n++; e.r += r; e.g += g; e.b += b;
        n++;
      }
      const sorted = [...hist.values()].sort((a, b) => b.n - a.n);
      const toHex = (r, g, b) => '#' + [r, g, b].map(v => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase();
      return sorted.slice(0, 4).map(e => ({ hex: toHex(e.r / e.n, e.g / e.n, e.b / e.n), pct: +(100 * e.n / Math.max(1, n)).toFixed(1) }));
    }
    return {
      chaseCenterTop4: await sampleRect(chaseB64, 0.44, 0.56, 0.56, 0.72),
      cockpitArmsTop4: await sampleRect(cockpitB64, 0.28, 0.62, 0.72, 0.88),
    };
  }, { chaseB64: driveCarBuf.toString('base64'), cockpitB64: driveCockpitBuf.toString('base64') });

  // Exit Drive session cleanly
  await page.evaluate(() => {
    if (window.__fm?.api?.quit) window.__fm.api.quit();
  });
  await page.waitForFunction(() => { const s = document.getElementById('session'); return !s || s.hidden; }, null, { timeout: 15000 }).catch(() => {});

  return {
    weekend: wkInfo,
    watch: {
      audit: watchAudit,
      garageFile: path.relative(OUT, watchGarageFile),
      carFile: path.relative(OUT, watchCarFile),
      ok: watchAudit.cfgTeamId === expectedTeamId && watchAudit.playerCars.length >= 2 && watchAudit.playerCars.every(c => c.teamId === expectedTeamId && c.carTeamId === expectedTeamId),
    },
    drive: {
      audit: driveAudit,
      carFile: path.relative(OUT, driveCarFile),
      tcamFile: path.relative(OUT, driveTcamFile),
      cockpitFile: path.relative(OUT, driveCockpitFile),
      pixels: drivePixels,
      ok: driveAudit.worldPlayerTeamId === expectedTeamId && driveAudit.playerCarTeamId === expectedTeamId,
    },
  };
}

// ---------------------------------------------------------------------------
// MODE 2: Special tests (Team Change + Custom 12th Team + Non-Ferrari Partner)
// ---------------------------------------------------------------------------
async function generateWilliamsDismissalSave() {
  const CAR = await import(pathToFileURL(path.join(ROOT, 'js/mgr/car.js')).href);
  const PEOPLE = await import(pathToFileURL(path.join(ROOT, 'js/mgr/people.js')).href);
  const st = gameMod.newGame({ manager: { name: 'QA Switch', cc: 'gb', background: 'engineer' }, teamId: 'williams', seed: 11 });
  const readAll = () => { for (const m of st.inbox) m.read = true; };
  const simAll = () => { for (const s of gameMod.weekend(st).sessions) if (s.status !== 'done') gameMod.simSession(st, s.id, { engine: 'fast' }); };
  for (let g = 0; g < 6000; g++) {
    const r = gameMod.advance(st, { maxDays: 7 });
    if (r.stop === 'decision') {
      const offers = gameMod.jobOffers(st);
      if (r.dismissed && offers.length) {
        return { saveJson: gameMod.serialize(st), offers: offers.map(o => o.teamId), season: st.season, date: st.date };
      }
      readAll();
    } else if (r.stop === 'weekend') { simAll(); gameMod.finishWeekend(st); readAll(); }
    else if (r.stop === 'seasonEnd') gameMod.endSeason(st);
    else if (r.stop === 'newSeason') gameMod.startNextSeason(st);
  }
  throw new Error('Williams seed 11 did not reach dismissal');
}

async function runSpecialMode(browser, baseUrl) {
  const report = { tag: TAG, mode: MODE, teamChange: null, customTeam12: null, partnerSigning: null };

  // =========================================================================
  // SPECIAL 1: Team Change (Williams seed 11 dismissal -> join new team)
  // =========================================================================
  log('=== Special 1: Team Change (Williams dismissal -> new team) ===');
  {
    const dis = await generateWilliamsDismissalSave();
    log('Generated Williams dismissal save', { season: dis.season, date: dis.date, offers: dis.offers });
    // Prefer a high-contrast non-Williams, non-Ferrari team from offers (audi > haas > cadillac > first)
    const targetTeamId = dis.offers.includes('audi') ? 'audi' : (dis.offers.includes('haas') ? 'haas' : dis.offers[0]);
    const tDef = teamById[targetTeamId];
    const areas = (tDef.livery && tDef.livery.areas) || {};
    const expectedCar = [areas.engineCover, areas.engineCoverTail, tDef.livery?.base, tDef.color].filter(Boolean);
    const expectedSuit = [WEAR[targetTeamId]?.body, WEAR[targetTeamId]?.side].filter(Boolean);

    const context = await browser.newContext({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
    page.on('console', m => { if (m.type() === 'error') errors.push(`console.error: ${m.text().slice(0, 200)}`); });

    try {
      await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
      await page.evaluate((json) => {
        const st = window.__game.game.deserialize(json);
        window.__game.career.begin(st);
      }, dis.saveJson);
      await waitScreen(page, 'board', 15000);
      await page.waitForTimeout(300);

      // Accept the job offer through the REAL UI on Board screen!
      const joinBtn = page.getByRole('button', { name: new RegExp(`Join ${tDef.short}`, 'i') }).first();
      await joinBtn.waitFor({ state: 'visible', timeout: 8000 });
      await joinBtn.click();
      // Confirm modal dialog if shown
      const confirmBtn = page.locator('.modal button.btn-primary, dialog button.btn-primary, [role="dialog"] button.btn-primary').first();
      if (await confirmBtn.waitFor({ state: 'visible', timeout: 3000 }).then(() => true).catch(() => false)) {
        await confirmBtn.click();
      }
      await page.waitForFunction((id) => window.__game?.state?.teamId === id, targetTeamId, { timeout: 10000 });
      await page.evaluate(async () => { if (window.__shell?.hooks?.save?.now) await window.__shell.hooks.save.now(); });

      // Open Hub and capture Hub showroom
      const hubNav = page.locator('aside button[data-screen="hub"], nav button[data-screen="hub"]').first();
      if (await hubNav.count() && await hubNav.isVisible()) await hubNav.click();
      else await page.evaluate(() => window.__shell.nav('hub'));
      await waitScreen(page, 'hub', 10000);
      const hubRes = await captureAndSampleShowroomCar(page, path.join(RAW, 'tc_hub.png'));
      const hubDrawnId = hubRes.diag?.lastCall?.reqTeamObjId || hubRes.diag?.lastCall?.reqTeamId || (hubRes.diag?.stats?.livery || '').split('|')[0] || null;
      const hubHex = hubRes.sample?.engineCover?.dominant || hubRes.sample?.anyCar?.dominant || null;

      // Capture all 5 Livery views
      const livery = await captureAllLiveryViews(page, 'tc', targetTeamId, expectedCar, expectedSuit);

      // Reload Title showroom & verify whether it follows the new team!
      await page.evaluate(async () => { if (window.__shell?.hooks?.save?.now) await window.__shell.hooks.save.now(); });
      await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
      await waitScreen(page, 'title', 15000);
      await page.waitForTimeout(900);
      const titleRes = await captureAndSampleShowroomCar(page, path.join(RAW, 'tc_title.png'));
      const titleDrawnId = titleRes.diag?.lastCall?.reqTeamObjId || titleRes.diag?.lastCall?.reqTeamId || (titleRes.diag?.stats?.livery || '').split('|')[0] || null;
      const titleHex = titleRes.sample?.engineCover?.dominant || titleRes.sample?.anyCar?.dominant || null;

      // Resume career through real UI Continue button -> advance to next weekend -> verify Watched & Driven!
      await page.locator('.title-resume button, button:has-text("Continue career")').first().click();
      await page.waitForFunction((id) => window.__game?.state?.teamId === id, targetTeamId, { timeout: 15000 });
      const onTrack = await verifyWatchedAndDriven(page, 'tc', targetTeamId, expectedCar, expectedSuit);

      report.teamChange = {
        fromTeam: 'williams',
        toTeam: targetTeamId,
        toShort: tDef.short,
        offers: dis.offers,
        expectedCarHex: (areas.engineCover || tDef.livery?.base || tDef.color).toUpperCase(),
        expectedSuitHex: (WEAR[targetTeamId]?.body || '').toUpperCase(),
        hub: { file: hubRes.file, drawnTeamId: hubDrawnId, engineCoverHex: hubHex, colorCheck: colorMatchesExpected(hubHex, expectedCar), ok: hubDrawnId === targetTeamId && colorMatchesExpected(hubHex, expectedCar).ok },
        title: { file: titleRes.file, drawnTeamId: titleDrawnId, engineCoverHex: titleHex, colorCheck: colorMatchesExpected(titleHex, expectedCar), ok: titleDrawnId === targetTeamId && colorMatchesExpected(titleHex, expectedCar).ok },
        livery,
        onTrack,
        errors,
      };
      log('Team Change done', {
        to: targetTeamId,
        hub: report.teamChange.hub.ok,
        car: livery.car.ok,
        suit: livery.driver.ok,
        title: report.teamChange.title.ok,
        watch: onTrack.watch.ok,
        drive: onTrack.drive.ok,
      });
    } finally {
      await context.close();
    }
  }

  // =========================================================================
  // SPECIAL 2: Custom 12th Team (real 7-step UI wizard -> purple/lime/cyan)
  // =========================================================================
  log('=== Special 2: Custom 12th Team (newteam real UI flow) ===');
  {
    const CUSTOM_BASE = '#7B1FA2'; // vivid purple — distinct from all 11 F1 teams
    const CUSTOM_SEC  = '#CDDC39'; // bright lime
    const CUSTOM_ACC  = '#00E5FF'; // cyan
    const context = await browser.newContext({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
    page.on('console', m => { if (m.type() === 'error') errors.push(`console.error: ${m.text().slice(0, 200)}`); });

    try {
      await startNewCareerViaUI(page, baseUrl, 'williams', 'QA Founder');
      // Open New Team wizard through real UI button on Hub (or FIA inbox link)
      const foundBtn = page.locator('button:has-text("Found a twelfth team"), button:has-text("twelfth team"), button:has-text("New team")').first();
      if (await foundBtn.count() && await foundBtn.isVisible()) {
        await foundBtn.click();
      } else {
        await page.evaluate(() => window.__shell.nav('newteam'));
      }
      await waitScreen(page, 'newteam', 15000);
      await page.waitForTimeout(300);

      const clickNext = async () => {
        const b = page.locator('.nt-foot button.btn-primary, button:has-text("Next:")').first();
        await b.waitFor({ state: 'visible', timeout: 8000 });
        await b.click();
        await page.waitForTimeout(200);
      };

      // Step 0: Engine — pick first enabled engine card
      const engBtn = page.locator('button.nt-eng:not([disabled]), .nt-step button[role="radio"]:not([disabled])').first();
      if (await engBtn.count()) await engBtn.click();
      await clickNext();

      // Step 1: Title partner — pick "No title partner" so custom name + custom purple livery dominate cleanly!
      const noTitleBtn = page.locator('button:has-text("No title partner")').first();
      if (await noTitleBtn.count() && await noTitleBtn.isVisible()) {
        await noTitleBtn.click();
      } else {
        const firstTitle = page.locator('.nt-brand:not([disabled]), .nt-step button[role="radio"]:not([disabled])').first();
        if (await firstTitle.count()) await firstTitle.click();
      }
      await clickNext();

      // Step 2: Name
      const nameInput = page.locator('.nt-step input[type="text"], .nt-step input.input').first();
      await nameInput.waitFor({ state: 'visible', timeout: 8000 });
      await nameInput.fill('Apex Violet Racing');
      await page.waitForTimeout(150);
      await clickNext();

      // Step 3: Livery — click "Design it" and set custom purple / lime / cyan!
      const ownBtn = page.locator('button:has-text("Design it")').first();
      await ownBtn.waitFor({ state: 'visible', timeout: 8000 });
      await ownBtn.click();
      await page.waitForTimeout(200);
      await page.evaluate(({ base, sec, acc }) => {
        const inputs = [...document.querySelectorAll('.nt-colors input[type="color"]')];
        const vals = [base, sec, acc];
        inputs.forEach((inp, i) => {
          if (!vals[i]) return;
          inp.value = vals[i].toLowerCase();
          inp.dispatchEvent(new Event('input', { bubbles: true }));
          inp.dispatchEvent(new Event('change', { bubbles: true }));
        });
      }, { base: CUSTOM_BASE, sec: CUSTOM_SEC, acc: CUSTOM_ACC });
      await page.waitForTimeout(250);
      await clickNext();

      // Step 4: Who runs it -> Run it yourself (manage = true)
      const runOwn = page.locator('button.nt-run[data-manage="true"]').first();
      await runOwn.waitFor({ state: 'visible', timeout: 8000 });
      await runOwn.click();
      await page.waitForTimeout(150);
      await clickNext();

      // Step 5: Drivers -> keep auto-sign and advance
      await clickNext();

      // Step 6: Confirm -> Found the team!
      const confirmFound = page.getByRole('button', { name: /Found the team/i }).first();
      await confirmFound.waitFor({ state: 'visible', timeout: 8000 });
      await confirmFound.click();
      // Confirm dialog if present
      const dlgOk = page.locator('.modal button.btn-primary, dialog button.btn-primary, [role="dialog"] button.btn-primary').first();
      if (await dlgOk.waitFor({ state: 'visible', timeout: 3000 }).then(() => true).catch(() => false)) {
        await dlgOk.click();
      }
      await page.waitForFunction((id) => window.__game?.state?.teamId === id, CUSTOM_TEAM_ID, { timeout: 15000 });
      await waitScreen(page, 'hub', 15000);
      await page.evaluate(async () => { if (window.__shell?.hooks?.save?.now) await window.__shell.hooks.save.now(); });

      // Read exact custom team visual generated by the game
      const c12Visual = await page.evaluate((id) => {
        const { game, shell } = window.__game;
        const tv = game.teamVisual(shell.state, id);
        return { id: tv.id, name: tv.name, color: tv.color, color2: tv.color2, livery: tv.livery };
      }, CUSTOM_TEAM_ID);

      const expectedCar = [c12Visual.livery?.colors?.base, c12Visual.livery?.base, CUSTOM_BASE].filter(Boolean);
      const expectedSuit = [c12Visual.livery?.colors?.base, c12Visual.livery?.base, CUSTOM_BASE].filter(Boolean);

      // Hub showroom
      const hubRes = await captureAndSampleShowroomCar(page, path.join(RAW, 'c12_hub.png'));
      const hubDrawnId = hubRes.diag?.lastCall?.reqTeamObjId || hubRes.diag?.lastCall?.reqTeamId || (hubRes.diag?.stats?.livery || '').split('|')[0] || null;
      const hubHex = hubRes.sample?.engineCover?.dominant || hubRes.sample?.anyCar?.dominant || null;

      // All 5 Livery views
      const livery = await captureAllLiveryViews(page, 'c12', CUSTOM_TEAM_ID, expectedCar, expectedSuit);

      // Title reload check (does Title screen show the custom 12th team or fallback to Ferrari?!)
      await page.evaluate(async () => { if (window.__shell?.hooks?.save?.now) await window.__shell.hooks.save.now(); });
      await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
      await waitScreen(page, 'title', 15000);
      await page.waitForTimeout(900);
      const titleRes = await captureAndSampleShowroomCar(page, path.join(RAW, 'c12_title.png'));
      const titleDrawnId = titleRes.diag?.lastCall?.reqTeamObjId || titleRes.diag?.lastCall?.reqTeamId || (titleRes.diag?.stats?.livery || '').split('|')[0] || null;
      const titleHex = titleRes.sample?.engineCover?.dominant || titleRes.sample?.anyCar?.dominant || null;

      // Continue career -> Watched & Driven checks!
      await page.locator('.title-resume button, button:has-text("Continue career")').first().click();
      await page.waitForFunction((id) => window.__game?.state?.teamId === id, CUSTOM_TEAM_ID, { timeout: 15000 });
      const onTrack = await verifyWatchedAndDriven(page, 'c12', CUSTOM_TEAM_ID, expectedCar, expectedSuit);

      report.customTeam12 = {
        teamId: CUSTOM_TEAM_ID,
        visual: c12Visual,
        expectedCarHex: CUSTOM_BASE,
        expectedSuitHex: CUSTOM_BASE,
        hub: { file: hubRes.file, drawnTeamId: hubDrawnId, engineCoverHex: hubHex, colorCheck: colorMatchesExpected(hubHex, expectedCar), ok: hubDrawnId === CUSTOM_TEAM_ID && colorMatchesExpected(hubHex, expectedCar).ok },
        title: { file: titleRes.file, drawnTeamId: titleDrawnId, engineCoverHex: titleHex, colorCheck: colorMatchesExpected(titleHex, expectedCar), ok: titleDrawnId === CUSTOM_TEAM_ID && colorMatchesExpected(titleHex, expectedCar).ok },
        livery,
        onTrack,
        errors,
      };
      log('Custom 12th Team done', {
        hub: report.customTeam12.hub.ok,
        car: livery.car.ok,
        suit: livery.driver.ok,
        title: report.customTeam12.title.ok,
        watch: onTrack.watch.ok,
        drive: onTrack.drive.ok,
      });
    } finally {
      await context.close();
    }
  }

  // =========================================================================
  // SPECIAL 3: Non-Ferrari Partner Signing (McLaren) on BOTH Car & Suit
  // =========================================================================
  log('=== Special 3: Non-Ferrari Partner Signing (McLaren, car + suit) ===');
  {
    const TEAM_ID = 'mclaren';
    const context = await browser.newContext({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
    page.on('console', m => { if (m.type() === 'error') errors.push(`console.error: ${m.text().slice(0, 200)}`); });

    try {
      await startNewCareerViaUI(page, baseUrl, TEAM_ID, 'QA Sponsor');

      // 1. Capture BEFORE on Livery Car (Front 3/4) & Driver (Front)
      const livNav = page.locator('aside button[data-screen="livery"], nav button[data-screen="livery"]').first();
      if (await livNav.count()) await livNav.click(); else await page.evaluate(() => window.__shell.nav('livery'));
      await waitScreen(page, 'livery', 15000);
      await page.locator('.livery-sw-main button').filter({ hasText: /^Car$/i }).first().click();
      await settleShowroom(page, 250);
      const carBeforePath = path.join(RAW, 'sp_car_before.png');
      const carBeforeBuf = await page.screenshot({ path: carBeforePath });

      await page.evaluate(() => { window.__tlLog = (window.__tlLog || []).filter(x => x.fn !== 'kit2d.renderDriver'); });
      await page.locator('.livery-sw-main button').filter({ hasText: /^Driver$/i }).first().click();
      const drvBeforeRes = await captureFlatView(page, 'kit2d.renderDriver', path.join(RAW, 'sp_driver_before.png'), 'torso');
      const drvBeforeBuf = fs.readFileSync(path.join(RAW, 'sp_driver_before.png'));

      // 2. Navigate to Sponsors -> Market through real UI and sign a new logoed partner!
      const spNav = page.locator('aside button[data-screen="sponsors"], nav button[data-screen="sponsors"]').first();
      if (await spNav.count()) await spNav.click(); else await page.evaluate(() => window.__shell.nav('sponsors'));
      await waitScreen(page, 'sponsors', 15000);
      await page.waitForTimeout(250);

      // Click Market tab
      await page.locator('button:has-text("Market")').first().click();
      await page.waitForTimeout(300);

      // Search for 'Sky' (high interest principal partner with crisp distinctive logo on McLaren)
      const searchIn = page.locator('.sponsors input[placeholder="Brand name"], .sponsors input[type="search"], .sponsors input.input').first();
      if (await searchIn.count() && await searchIn.isVisible()) {
        await searchIn.fill('Sky');
        await page.waitForTimeout(250);
      }
      // Click first Talk button in the market table
      const talkBtn = page.locator('.sponsors button:has-text("Talk")').first();
      await talkBtn.waitFor({ state: 'visible', timeout: 8000 });
      await talkBtn.click();
      await page.waitForTimeout(300);

      // In the term sheet: accept/propose at their terms until "Sign the deal" appears!
      let signed = false;
      for (let step = 0; step < 6; step++) {
        const signBtn = page.getByRole('button', { name: /Sign the deal/i }).first();
        if (await signBtn.count() && await signBtn.isVisible()) {
          await signBtn.click();
          await page.waitForTimeout(350);
          signed = true;
          break;
        }
        const acceptBtn = page.getByRole('button', { name: /Accept these terms/i }).first();
        if (await acceptBtn.count() && await acceptBtn.isVisible()) {
          await acceptBtn.click();
          await page.waitForTimeout(350);
          continue;
        }
        const propBtn = page.getByRole('button', { name: /^(Propose|Final proposal)$/i }).first();
        if (await propBtn.count() && await propBtn.isVisible()) {
          await propBtn.click();
          await page.waitForTimeout(350);
          continue;
        }
        await page.waitForTimeout(200);
      }
      // Close term sheet if still open
      const closeBtn = page.getByRole('button', { name: /^Close$/i }).first();
      if (await closeBtn.count() && await closeBtn.isVisible()) {
        await closeBtn.click();
        await page.waitForTimeout(200);
      }

      // Check which brand was signed and place it onto BOTH a visible car slot (engineCover or sidepod or noseUpper) AND suit slot (suitChestLower or suitAbdomen)!
      const signInfo = await page.evaluate(async () => {
        const { shell } = window.__game;
        const C = await import('/js/mgr/commercial.js');
        const st = shell.state;
        const deals = C.portfolio(st, st.teamId).filter(d => d.signed !== 'real');
        const newDeal = deals[0] || null;
        if (!newDeal) return { ok: false, reason: 'no-new-deal-signed' };
        const brand = newDeal.brand;
        const slotsBefore = Object.assign({}, C.teamVisual(st, st.teamId).livery.slots);
        // Place onto prominent visible car slot + prominent visible suit slot so both are guaranteed visible in Front 3/4 & Driver Front!
        const carSlotCandidates = ['engineCover', 'sidepod', 'noseUpper', 'nose', 'frontWingFlap'];
        const suitSlotCandidates = ['suitChestLower', 'suitAbdomen', 'suitChest', 'suitLeg'];
        let carSlot = Object.keys(slotsBefore).find(k => slotsBefore[k] === brand && carSlotCandidates.includes(k)) || null;
        let suitSlot = Object.keys(slotsBefore).find(k => slotsBefore[k] === brand && suitSlotCandidates.includes(k)) || null;
        if (!carSlot) {
          for (const s of carSlotCandidates) {
            const r = C.assignSlot(st, s, brand);
            if (r && r.ok !== false) { carSlot = s; break; }
          }
        }
        if (!suitSlot) {
          for (const s of suitSlotCandidates) {
            const r = C.assignSlot(st, s, brand);
            if (r && r.ok !== false) { suitSlot = s; break; }
          }
        }
        const tvAfter = C.teamVisual(st, st.teamId);
        return {
          ok: !!(carSlot && suitSlot && tvAfter.livery.slots[carSlot] === brand && tvAfter.livery.slots[suitSlot] === brand),
          brand,
          brandName: C.brandName(brand),
          carSlot,
          suitSlot,
          carSlotVal: carSlot ? tvAfter.livery.slots[carSlot] : null,
          suitSlotVal: suitSlot ? tvAfter.livery.slots[suitSlot] : null,
        };
      });

      // 3. Re-open Livery and capture AFTER on Car (Front 3/4) & Driver (Front) + measure exact pixel diff!
      if (await livNav.count()) await livNav.click(); else await page.evaluate(() => window.__shell.nav('livery'));
      await waitScreen(page, 'livery', 15000);
      await page.locator('.livery-sw-main button').filter({ hasText: /^Car$/i }).first().click();
      await settleShowroom(page, 350);
      const carAfterPath = path.join(RAW, 'sp_car_after.png');
      const carAfterBuf = await page.screenshot({ path: carAfterPath });

      await page.evaluate(() => { window.__tlLog = (window.__tlLog || []).filter(x => x.fn !== 'kit2d.renderDriver'); });
      await page.locator('.livery-sw-main button').filter({ hasText: /^Driver$/i }).first().click();
      const drvAfterRes = await captureFlatView(page, 'kit2d.renderDriver', path.join(RAW, 'sp_driver_after.png'), 'torso');
      const drvAfterBuf = fs.readFileSync(path.join(RAW, 'sp_driver_after.png'));

      // Compute pixel diff BEFORE vs AFTER across the car viewport & torso region!
      const diffs = await page.evaluate(async ({ c1, c2, d1, d2 }) => {
        async function imgDiff(b64A, b64B, x0f, y0f, x1f, y1f) {
          const load = async (b64) => { const im = new Image(); im.src = 'data:image/png;base64,' + b64; await im.decode(); return im; };
          const [imA, imB] = await Promise.all([load(b64A), load(b64B)]);
          const cvA = document.createElement('canvas'); cvA.width = imA.width; cvA.height = imA.height;
          cvA.getContext('2d').drawImage(imA, 0, 0);
          const cvB = document.createElement('canvas'); cvB.width = imB.width; cvB.height = imB.height;
          cvB.getContext('2d').drawImage(imB, 0, 0);
          const x0 = Math.round(imA.width * x0f), y0 = Math.round(imA.height * y0f);
          const w = Math.round(imA.width * (x1f - x0f)), h = Math.round(imA.height * (y1f - y0f));
          const a = cvA.getContext('2d').getImageData(x0, y0, w, h).data;
          const b = cvB.getContext('2d').getImageData(x0, y0, w, h).data;
          let changed = 0, sumAbs = 0, total = w * h;
          for (let i = 0; i < a.length; i += 4) {
            const d = (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2])) / 3;
            sumAbs += d;
            if (d > 14) changed++;
          }
          return { changedPx: changed, totalPx: total, changedPct: +(100 * changed / total).toFixed(2), meanAbsDiff: +(sumAbs / total).toFixed(2) };
        }
        return {
          // Left hero stage area where the car & standing driver live at 1600x900 (x: 15%..65%, y: 12%..88%)
          carStageDiff: await imgDiff(c1, c2, 0.16, 0.22, 0.64, 0.80),
          driverTorsoDiff: await imgDiff(d1, d2, 0.30, 0.22, 0.50, 0.62),
        };
      }, {
        c1: carBeforeBuf.toString('base64'),
        c2: carAfterBuf.toString('base64'),
        d1: drvBeforeBuf.toString('base64'),
        d2: drvAfterBuf.toString('base64'),
      });

      report.partnerSigning = {
        teamId: TEAM_ID,
        signedViaUI: signed,
        signInfo,
        carBeforeFile: path.relative(OUT, carBeforePath),
        carAfterFile: path.relative(OUT, carAfterPath),
        driverBeforeFile: drvBeforeRes.file,
        driverAfterFile: drvAfterRes.file,
        diffs,
        carVisibleChange: diffs.carStageDiff.changedPx > 120,
        suitVisibleChange: diffs.driverTorsoDiff.changedPx > 80,
        ok: signed && signInfo.ok && diffs.carStageDiff.changedPx > 120 && diffs.driverTorsoDiff.changedPx > 80,
        errors,
      };
      log('Partner Signing done', {
        brand: signInfo.brand,
        carSlot: signInfo.carSlot,
        suitSlot: signInfo.suitSlot,
        carChangedPx: diffs.carStageDiff.changedPx,
        suitChangedPx: diffs.driverTorsoDiff.changedPx,
        ok: report.partnerSigning.ok,
      });
    } finally {
      await context.close();
    }
  }

  const outJson = path.join(OUT, `${TAG}.json`);
  fs.writeFileSync(outJson, JSON.stringify(report, null, 2));
  log(`Wrote ${outJson}`);
}

// ---------------------------------------------------------------------------
// MODE 3: Assemble contact sheets & merged report.json
// ---------------------------------------------------------------------------
async function runSheetsMode(browser) {
  const shardFiles = fs.readdirSync(OUT).filter(f => /^shard\d+\.json$/.test(f)).sort();
  const teamMap = new Map();
  let special = null;
  for (const f of shardFiles) {
    const j = JSON.parse(fs.readFileSync(path.join(OUT, f), 'utf8'));
    if (Array.isArray(j.teams)) for (const r of j.teams) teamMap.set(r.teamId, r);
    if (j.teamChange || j.customTeam12 || j.partnerSigning) special = j;
  }
  const ordered = TEAMS.map(t => teamMap.get(t.id)).filter(Boolean);
  const merged = { generatedAt: new Date().toISOString(), teamCount: ordered.length, teams: ordered, special };
  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(merged, null, 2));

  const context = await browser.newContext({ viewport: { width: 2200, height: 1440 }, deviceScaleFactor: 1 });
  const page = await context.newPage();

  const imgDataUrl = (relFile) => {
    const full = path.join(OUT, relFile);
    if (!relFile || !fs.existsSync(full)) return '';
    return 'data:image/png;base64,' + fs.readFileSync(full).toString('base64');
  };

  async function renderGridSheet(title, subtitle, tiles, outJpg) {
    const cols = 4;
    const rows = Math.ceil(tiles.length / cols);
    const tileW = 520, tileH = 335;
    const sheetW = cols * tileW + (cols + 1) * 14;
    const sheetH = 66 + rows * tileH + (rows + 1) * 14;
    await page.setViewportSize({ width: sheetW, height: sheetH });

    const html = `<!doctype html><html><head><meta charset="utf-8"><style>
      * { box-sizing: border-box; margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif; }
      body { background: #0d1016; color: #f3f5f8; width: ${sheetW}px; height: ${sheetH}px; padding: 14px; }
      header { height: 52px; display: flex; align-items: baseline; justify-content: space-between; border-bottom: 1px solid #252b38; margin-bottom: 14px; padding: 0 4px; }
      header h1 { font-size: 22px; font-weight: 700; letter-spacing: 0.3px; }
      header span { font-size: 14px; color: #9aa3b2; }
      .grid { display: grid; grid-template-columns: repeat(${cols}, ${tileW}px); gap: 14px; }
      .tile { background: #151923; border: 1px solid #272e3d; border-radius: 8px; overflow: hidden; height: ${tileH}px; display: flex; flex-direction: column; }
      .tile.fail { border-color: #ef4444; box-shadow: 0 0 0 1px #ef4444; }
      .img-wrap { width: 100%; height: 274px; background: #090b10; overflow: hidden; display: flex; align-items: center; justify-content: center; }
      .img-wrap img { width: 100%; height: 100%; object-fit: cover; object-position: left center; }
      .meta { padding: 7px 10px; display: flex; flex-direction: column; gap: 3px; font-size: 12px; background: #141821; border-top: 1px solid #242a38; flex: 1; }
      .top { display: flex; justify-content: space-between; align-items: center; font-weight: 700; font-size: 13px; }
      .badge { padding: 1px 7px; border-radius: 4px; font-size: 11px; font-weight: 700; }
      .pass { background: #14532d; color: #86efac; }
      .fail-b { background: #7f1d1d; color: #fca5a5; }
      .info { background: #1e293b; color: #cbd5e1; }
      .sub { color: #b6c0cf; display: flex; align-items: center; gap: 6px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .sw { display: inline-block; width: 12px; height: 12px; border-radius: 2px; border: 1px solid rgba(255,255,255,0.4); vertical-align: middle; flex-shrink: 0; }
    </style></head><body>
      <header><h1>${title}</h1><span>${subtitle}</span></header>
      <div class="grid">${tiles.map(t => `
        <div class="tile ${t.status === 'FAIL' ? 'fail' : ''}">
          <div class="img-wrap">${t.img ? `<img src="${t.img}"/>` : '<span>missing</span>'}</div>
          <div class="meta">
            <div class="top"><span>${t.label}</span><span class="badge ${t.status === 'PASS' ? 'pass' : t.status === 'FAIL' ? 'fail-b' : 'info'}">${t.status}</span></div>
            <div class="sub">${t.subHtml}</div>
          </div>
        </div>`).join('')}
      </div>
    </body></html>`;
    await page.setContent(html, { waitUntil: 'load' });
    await page.screenshot({ path: path.join(OUT, outJpg), type: 'jpeg', quality: 88 });
    log(`Built ${outJpg}`);
  }

  const sw = (hex) => hex ? `<i class="sw" style="background:${hex}"></i>` : '';

  // 1. Livery Car (Front 3/4) — 11 teams
  await renderGridSheet(
    'Livery — Car (Front 3/4) — All 11 Teams',
    '1600x900 live UI capture | raycast engineCover color vs game data',
    ordered.map(r => ({
      label: `${r.short} (${r.teamId})`,
      status: r.livery.car.ok ? 'PASS' : 'FAIL',
      img: imgDataUrl(r.livery.car.file),
      subHtml: `drawn:${r.livery.car.drawnTeamId} | meas ${sw(r.livery.car.engineCoverHex)}${r.livery.car.engineCoverHex || '?'} vs exp ${sw(r.expectedCarHex)}${r.expectedCarHex}`,
    })),
    'sheet_car.jpg',
  );

  // 2. Livery Driver (Front) — 11 teams
  await renderGridSheet(
    'Livery — Driver (Front) — All 11 Teams',
    '1600x900 live UI capture | torso suit dominant color vs WEAR',
    ordered.map(r => ({
      label: `${r.short} (${r.teamId})`,
      status: r.livery.driver.ok ? 'PASS' : 'FAIL',
      img: imgDataUrl(r.livery.driver.file),
      subHtml: `drawn:${r.livery.driver.drawnTeamId} | meas ${sw(r.livery.driver.torsoHex)}${r.livery.driver.torsoHex || '?'} vs exp ${sw(r.expectedSuitHex)}${r.expectedSuitHex}`,
    })),
    'sheet_driver.jpg',
  );

  // 3. Livery Helmet — 11 teams
  await renderGridSheet(
    'Livery — Helmet — All 11 Teams',
    '1600x900 live UI capture',
    ordered.map(r => ({
      label: `${r.short} (${r.teamId})`,
      status: r.livery.helmet.ok ? 'PASS' : 'FAIL',
      img: imgDataUrl(r.livery.helmet.file),
      subHtml: `state:${r.stateTeamId} | drawn:${r.livery.helmet.drawnTeamId} | driver:${r.livery.helmet.driverId || '?'}`,
    })),
    'sheet_helmet.jpg',
  );

  // 4. Livery Team Wear — 11 teams
  await renderGridSheet(
    'Livery — Team Wear — All 11 Teams',
    '1600x900 live UI capture',
    ordered.map(r => ({
      label: `${r.short} (${r.teamId})`,
      status: r.livery.team.ok ? 'PASS' : 'FAIL',
      img: imgDataUrl(r.livery.team.file),
      subHtml: `state:${r.stateTeamId} | drawn:${r.livery.team.drawnTeamId} | body ${sw(r.livery.team.wearPassed?.body)}${r.livery.team.wearPassed?.body || '?'}`,
    })),
    'sheet_team.jpg',
  );

  // 5. Livery Garage — 11 teams
  await renderGridSheet(
    'Livery — Garage — All 11 Teams',
    '1600x900 live UI capture',
    ordered.map(r => ({
      label: `${r.short} (${r.teamId})`,
      status: r.livery.garage.ok ? 'PASS' : 'FAIL',
      img: imgDataUrl(r.livery.garage.file),
      subHtml: `state:${r.stateTeamId} | drawn:${r.livery.garage.drawnTeamId} | body ${sw(r.livery.garage.wearPassed?.body)}${r.livery.garage.wearPassed?.body || '?'}`,
    })),
    'sheet_garage.jpg',
  );

  // 6. Hub Showroom — 11 teams
  await renderGridSheet(
    'Hub Showroom Car — All 11 Teams',
    '1600x900 live UI capture after career starts',
    ordered.map(r => ({
      label: `${r.short} (${r.teamId})`,
      status: r.hub.ok ? 'PASS' : 'FAIL',
      img: imgDataUrl(r.hub.file),
      subHtml: `drawn:${r.hub.drawnTeamId} | meas ${sw(r.hub.engineCoverHex)}${r.hub.engineCoverHex || '?'} vs exp ${sw(r.expectedCarHex)}${r.expectedCarHex}`,
    })),
    'sheet_hub.jpg',
  );

  // 7. Title Showroom after career starts & reload — 11 teams
  await renderGridSheet(
    'Title Showroom Car After Career Start & Reload — All 11 Teams',
    'Checks whether Title showroom car matches the latest saved career team',
    ordered.map(r => ({
      label: `${r.short} (${r.teamId})`,
      status: r.title.ok ? 'PASS' : 'FAIL',
      img: imgDataUrl(r.title.file),
      subHtml: `drawn:${r.title.drawnTeamId} | meas ${sw(r.title.engineCoverHex)}${r.title.engineCoverHex || '?'} vs exp ${sw(r.expectedCarHex)}${r.expectedCarHex}`,
    })),
    'sheet_title.jpg',
  );

  // 8. Special scenarios sheet (Team Change + Custom 12th Team + Partner Signing)
  if (special) {
    const tiles = [];
    const tc = special.teamChange;
    if (tc) {
      tiles.push(
        { label: `Team Change (${tc.fromTeam}->${tc.toTeam}) Hub`, status: tc.hub.ok ? 'PASS' : 'FAIL', img: imgDataUrl(tc.hub.file), subHtml: `drawn:${tc.hub.drawnTeamId} | ${sw(tc.hub.engineCoverHex)}${tc.hub.engineCoverHex}` },
        { label: `Team Change -> ${tc.toShort} Livery Car`, status: tc.livery.car.ok ? 'PASS' : 'FAIL', img: imgDataUrl(tc.livery.car.file), subHtml: `drawn:${tc.livery.car.drawnTeamId} | ${sw(tc.livery.car.engineCoverHex)}${tc.livery.car.engineCoverHex}` },
        { label: `Team Change -> ${tc.toShort} Livery Driver`, status: tc.livery.driver.ok ? 'PASS' : 'FAIL', img: imgDataUrl(tc.livery.driver.file), subHtml: `drawn:${tc.livery.driver.drawnTeamId} | ${sw(tc.livery.driver.torsoHex)}${tc.livery.driver.torsoHex}` },
        { label: `Team Change -> ${tc.toShort} Livery Garage`, status: tc.livery.garage.ok ? 'PASS' : 'FAIL', img: imgDataUrl(tc.livery.garage.file), subHtml: `drawn:${tc.livery.garage.drawnTeamId}` },
        { label: `Team Change -> ${tc.toShort} Title Reload`, status: tc.title.ok ? 'PASS' : 'FAIL', img: imgDataUrl(tc.title.file), subHtml: `drawn:${tc.title.drawnTeamId} | ${sw(tc.title.engineCoverHex)}${tc.title.engineCoverHex}` },
        { label: `Team Change -> ${tc.toShort} Watch Garage`, status: tc.onTrack.watch.ok ? 'PASS' : 'FAIL', img: imgDataUrl(tc.onTrack.watch.garageFile), subHtml: `box:${tc.onTrack.watch.audit.boxIdx} main:${sw(tc.onTrack.watch.audit.teamPaint.main)}${tc.onTrack.watch.audit.teamPaint.main}` },
        { label: `Team Change -> ${tc.toShort} Drive Car`, status: tc.onTrack.drive.ok ? 'PASS' : 'FAIL', img: imgDataUrl(tc.onTrack.drive.carFile), subHtml: `car:${tc.onTrack.drive.audit.playerCarTeamId} | chase` },
        { label: `Team Change -> ${tc.toShort} Drive Cockpit Suit`, status: tc.onTrack.drive.ok ? 'PASS' : 'FAIL', img: imgDataUrl(tc.onTrack.drive.cockpitFile), subHtml: `suit:${sw(tc.onTrack.drive.audit.resolvedSuitPal?.primary)}${tc.onTrack.drive.audit.resolvedSuitPal?.primary || '?'}` },
      );
    }
    const c12 = special.customTeam12;
    if (c12) {
      tiles.push(
        { label: `Custom 12th (${c12.teamId}) Hub`, status: c12.hub.ok ? 'PASS' : 'FAIL', img: imgDataUrl(c12.hub.file), subHtml: `drawn:${c12.hub.drawnTeamId} | ${sw(c12.hub.engineCoverHex)}${c12.hub.engineCoverHex}` },
        { label: `Custom 12th Livery Car`, status: c12.livery.car.ok ? 'PASS' : 'FAIL', img: imgDataUrl(c12.livery.car.file), subHtml: `drawn:${c12.livery.car.drawnTeamId} | ${sw(c12.livery.car.engineCoverHex)}${c12.livery.car.engineCoverHex} vs ${sw(c12.expectedCarHex)}${c12.expectedCarHex}` },
        { label: `Custom 12th Livery Driver`, status: c12.livery.driver.ok ? 'PASS' : 'FAIL', img: imgDataUrl(c12.livery.driver.file), subHtml: `drawn:${c12.livery.driver.drawnTeamId} | ${sw(c12.livery.driver.torsoHex)}${c12.livery.driver.torsoHex}` },
        { label: `Custom 12th Livery Garage`, status: c12.livery.garage.ok ? 'PASS' : 'FAIL', img: imgDataUrl(c12.livery.garage.file), subHtml: `drawn:${c12.livery.garage.drawnTeamId}` },
        { label: `Custom 12th Title Reload`, status: c12.title.ok ? 'PASS' : 'FAIL', img: imgDataUrl(c12.title.file), subHtml: `drawn:${c12.title.drawnTeamId} | ${sw(c12.title.engineCoverHex)}${c12.title.engineCoverHex}` },
        { label: `Custom 12th Watch Garage`, status: c12.onTrack.watch.ok ? 'PASS' : 'FAIL', img: imgDataUrl(c12.onTrack.watch.garageFile), subHtml: `box:${c12.onTrack.watch.audit.boxIdx} main:${sw(c12.onTrack.watch.audit.teamPaint.main)}${c12.onTrack.watch.audit.teamPaint.main}` },
        { label: `Custom 12th Drive Car`, status: c12.onTrack.drive.ok ? 'PASS' : 'FAIL', img: imgDataUrl(c12.onTrack.drive.carFile), subHtml: `car:${c12.onTrack.drive.audit.playerCarTeamId} | chase` },
        { label: `Custom 12th Drive Cockpit Suit`, status: c12.onTrack.drive.ok ? 'PASS' : 'FAIL', img: imgDataUrl(c12.onTrack.drive.cockpitFile), subHtml: `suit:${sw(c12.onTrack.drive.audit.resolvedSuitPal?.primary)}${c12.onTrack.drive.audit.resolvedSuitPal?.primary || '?'}` },
      );
    }
    const sp = special.partnerSigning;
    if (sp) {
      tiles.push(
        { label: `Partner (${sp.teamId}) Car BEFORE`, status: 'INFO', img: imgDataUrl(sp.carBeforeFile), subHtml: `Before signing ${sp.signInfo?.brandName || '?'}` },
        { label: `Partner (${sp.teamId}) Car AFTER (${sp.signInfo?.carSlot || '?'})`, status: sp.carVisibleChange ? 'PASS' : 'FAIL', img: imgDataUrl(sp.carAfterFile), subHtml: `${sp.signInfo?.brand} diff=${sp.diffs?.carStageDiff?.changedPx}px (${sp.diffs?.carStageDiff?.changedPct}%)` },
        { label: `Partner (${sp.teamId}) Suit BEFORE`, status: 'INFO', img: imgDataUrl(sp.driverBeforeFile), subHtml: `Before signing ${sp.signInfo?.brandName || '?'}` },
        { label: `Partner (${sp.teamId}) Suit AFTER (${sp.signInfo?.suitSlot || '?'})`, status: sp.suitVisibleChange ? 'PASS' : 'FAIL', img: imgDataUrl(sp.driverAfterFile), subHtml: `${sp.signInfo?.brand} diff=${sp.diffs?.driverTorsoDiff?.changedPx}px (${sp.diffs?.driverTorsoDiff?.changedPct}%)` },
      );
    }
    await renderGridSheet(
      'Special Checks — Team Change, Custom 12th Team & Non-Ferrari Partner Signing',
      '1600x900 live UI + Watched & Driven 3D verification',
      tiles,
      'sheet_special.jpg',
    );
  }

  await context.close();

  // Print summary table to stdout
  console.log('\n=== 11-TEAM LIVERY VERIFICATION TABLE ===');
  console.log('| Team | state.teamId | Drawn (car/suit/helmet/garage/hub/title) | Car Meas vs Exp | Suit Meas vs Exp | Status |');
  console.log('|---|---|---|---|---|---|');
  for (const r of ordered) {
    const drawn = `${r.livery.car.drawnTeamId}/${r.livery.driver.drawnTeamId}/${r.livery.helmet.drawnTeamId}/${r.livery.garage.drawnTeamId}/${r.hub.drawnTeamId}/${r.title.drawnTeamId}`;
    const carCol = `${r.livery.car.engineCoverHex || '?'} vs ${r.expectedCarHex} (${r.livery.car.ok ? 'OK' : 'FAIL'})`;
    const suitCol = `${r.livery.driver.torsoHex || '?'} vs ${r.expectedSuitHex} (${r.livery.driver.ok ? 'OK' : 'FAIL'})`;
    const st = r.allOk ? 'PASS' : (r.liveryAndHubOk && !r.title.ok ? 'FAIL(title)' : 'FAIL');
    console.log(`| ${r.short} | ${r.stateTeamId} | ${drawn} | ${carCol} | ${suitCol} | ${st} |`);
  }
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
let srv = null, browser = null;
try {
  browser = await launchBrowser();
  if (MODE === 'sheets') {
    await runSheetsMode(browser);
  } else {
    const started = await startStaticServer();
    srv = started.srv;
    log('Static server ready', { url: started.baseUrl, mode: MODE });
    if (MODE === 'teams') await runTeamsMode(browser, started.baseUrl);
    else if (MODE === 'special') await runSpecialMode(browser, started.baseUrl);
    else throw new Error(`Unknown --mode ${MODE}`);
  }
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) srv.close();
}
