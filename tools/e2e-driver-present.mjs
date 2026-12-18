#!/usr/bin/env node
// "Driver present" + blocked-driver_body negative gate for F1 Manager 26.
//
// Phase 1 (Normal — driver present across every 3D view):
//   - Showroom: title, hub, livery all 5 car views (Front/car, Side/side, Top/top, Rear/rear, On board/onboard)
//   - Watched race: every camera (auto, tv, chase, onboard, heli, pit [+ pit garage fallback if car is away])
//   - Driven race: every camera (chase, cockpit, tcam, nose)
//   For every 3D view, asserts:
//     (a) The looked-at car has a visible driver body AND helmet in the scene graph
//         (in 1st-person eye-level cockpit camera, the driver's own helmet is intentionally hidden so it
//          doesn't occlude the eye — requires visible body + attached helmet node there).
//     (b) At least N red/suit-coloured pixels inside the projected 3D cockpit opening in the rendered frame
//         (except forward-facing drive:nose where the cockpit opening sits behind the nose camera).
//
// Phase 2 (Negative — block driver_body asset requests with HTTP 404):
//   - Intercepts /driver_body(\.opt)?\.glb(\.part\d+)?(\?|$)/i -> 404
//   - Asserts that NO cockpit/onboard camera can be selected while the driver rig is missing:
//       * Showroom Livery ('On board') refuses to enter onboard (driverSeated=false, view!=='onboard')
//       * Watched race ('onboard') cannot be selected via UI or API/view while driver rig is missing
//       * Driven race ('cockpit') cannot be selected via UI, API/view, or nextCamera() cycling
//
// Usage:
//   node tools/e2e-driver-present.mjs [options]
//   node tools/e2e-driver-present.mjs --self-test           # pure-Node PNG + suit classifier self-test (no GPU)
//
// Options:
//   --phase all|positive|blocked   Default: all
//   --fixture <file>               Race fixture (default: mixed-weekend-race.json — Ferrari race:ready)
//   --quali-fixture <file>         Pit-garage fixture (default: weekend-quali.json — Ferrari quali:ready)
//   --min-close-px <N>             Min red/suit px in close views (default: 30)
//   --min-far-px <N>               Min red/suit px in far broadcast views (default: 6)
//   --save-shots                   Save PNGs for passing views too (failures always saved)
//   --out <dir>                    Output directory (default: out/qa/driver_present)
//   --url <http://...>             Optional external server (note: showroom spy needs built-in server)
//   --headed                       Run headed browser
//   --self-test                    Run pure-Node offline self-tests (zero browser / GPU)

import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const args = process.argv.slice(2);
const arg = (k, d) => { const i = args.indexOf(k); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const hasFlag = (k) => args.includes(k);

const SELF_TEST = hasFlag('--self-test');
const PHASE = arg('--phase', 'all').toLowerCase();
const FIXTURE = arg('--fixture', 'mixed-weekend-race.json');
const QUALI_FIXTURE = arg('--quali-fixture', 'weekend-quali.json');
const MIN_CLOSE_PX = Math.max(1, Math.round(Number(arg('--min-close-px', '30')) || 30));
const MIN_FAR_PX = Math.max(1, Math.round(Number(arg('--min-far-px', '6')) || 6));
const SAVE_SHOTS = hasFlag('--save-shots');
const VIEW_W = Math.max(320, Math.round(Number(arg('--width', '1280')) || 1280));
const VIEW_H = Math.max(240, Math.round(Number(arg('--height', '720')) || 720));
const OUT_ROOT = path.resolve(arg('--out', 'out/qa/driver_present'));
const EXT_URL = arg('--url', '');
const HEADED = hasFlag('--headed');
const ROOT = process.cwd();

const DRIVER_BODY_RE = /driver_body(\.opt)?\.glb(\.p\d+\.bin|\.part\d+)?(\?|$)/i;

// -----------------------------------------------------------------------------
// Zero-dependency 8-bit PNG decoder (handles RGB / RGBA Playwright screenshots)
// -----------------------------------------------------------------------------

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

export function decodePng(buf) {
  const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (!Buffer.isBuffer(buf) || buf.length < 24 || !buf.subarray(0, 8).equals(PNG_SIG)) {
    throw new Error('Not a valid PNG buffer');
  }
  let width = 0, height = 0, bitDepth = 0, colorType = 0, interlace = 0;
  const idatChunks = [];
  let off = 8;
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.subarray(off + 4, off + 8).toString('ascii');
    const dataStart = off + 8;
    const dataEnd = dataStart + len;
    if (dataEnd + 4 > buf.length) break;
    if (type === 'IHDR') {
      width = buf.readUInt32BE(dataStart);
      height = buf.readUInt32BE(dataStart + 4);
      bitDepth = buf[dataStart + 8];
      colorType = buf[dataStart + 9];
      interlace = buf[dataStart + 12];
    } else if (type === 'IDAT') {
      idatChunks.push(buf.subarray(dataStart, dataEnd));
    } else if (type === 'IEND') {
      break;
    }
    off = dataEnd + 4;
  }
  if (!width || !height || bitDepth !== 8 || interlace !== 0 || (colorType !== 2 && colorType !== 6)) {
    throw new Error(`Unsupported PNG format: ${width}x${height} depth=${bitDepth} colorType=${colorType} interlace=${interlace}`);
  }
  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const rgba = new Uint8Array(width * height * 4);
  const prevRow = new Uint8Array(stride);
  const curRow = new Uint8Array(stride);

  let pos = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[pos++];
    for (let i = 0; i < stride; i++) {
      const x = raw[pos++];
      const a = i >= bpp ? curRow[i - bpp] : 0;
      const b = prevRow[i];
      const c = i >= bpp ? prevRow[i - bpp] : 0;
      let v;
      if (filter === 0) v = x;
      else if (filter === 1) v = (x + a) & 0xff;
      else if (filter === 2) v = (x + b) & 0xff;
      else if (filter === 3) v = (x + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) v = (x + paethPredictor(a, b, c)) & 0xff;
      else throw new Error(`Unknown PNG filter type ${filter}`);
      curRow[i] = v;
    }
    const rowOff = y * width * 4;
    if (bpp === 4) {
      rgba.set(curRow, rowOff);
    } else {
      for (let x = 0; x < width; x++) {
        rgba[rowOff + x * 4] = curRow[x * 3];
        rgba[rowOff + x * 4 + 1] = curRow[x * 3 + 1];
        rgba[rowOff + x * 4 + 2] = curRow[x * 3 + 2];
        rgba[rowOff + x * 4 + 3] = 255;
      }
    }
    prevRow.set(curRow);
  }
  return { width, height, data: rgba };
}

// -----------------------------------------------------------------------------
// Suit / Red pixel classifier inside projected cockpit opening ROI
// -----------------------------------------------------------------------------

function rgbToHsv(r, g, b) {
  const rn = r / 255, gn = g / 255, bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  if (d > 1e-6) {
    if (max === rn) h = 60 * (((gn - bn) / d) % 6);
    else if (max === gn) h = 60 * ((bn - rn) / d + 2);
    else h = 60 * ((rn - gn) / d + 4);
    if (h < 0) h += 360;
  }
  const s = max > 1e-6 ? d / max : 0;
  return { h, s, v: max };
}

function hexToRgb(hex) {
  const s = String(hex || '#D40000').replace(/^#/, '').trim();
  const full = s.length === 3 ? s.split('').map((c) => c + c).join('') : s;
  const n = parseInt(full, 16);
  if (!Number.isFinite(n)) return { r: 212, g: 0, b: 0 };
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

function hueDist(h1, h2) {
  const d = Math.abs(h1 - h2) % 360;
  return d > 180 ? 360 - d : d;
}

export function isSuitPixel(r, g, b, targetHex = '#D40000') {
  const tgt = hexToRgb(targetHex);
  const tgtHsv = rgbToHsv(tgt.r, tgt.g, tgt.b);
  const px = rgbToHsv(r, g, b);

  // Fast & strict red-suit rule (Ferrari crimson / scarlet in sun OR cockpit shadow)
  // Rejects black/dark-grey carbon tub interior, asphalt, sky, white helmets, yellow kerbs.
  if (tgtHsv.s >= 0.35 && hueDist(tgtHsv.h, 0) <= 22) {
    const dom = r - Math.max(g, b);
    return r >= 75 && dom >= 28 && (dom / Math.max(1, r)) >= 0.26 && px.v >= 0.29 && hueDist(px.h, tgtHsv.h) <= 28;
  }

  // General chromatic suit rule for non-red teams (papaya, blue, green, teal, pink, etc.)
  if (tgtHsv.s >= 0.28) {
    return px.v >= 0.22 && px.s >= 0.24 && hueDist(px.h, tgtHsv.h) <= 30;
  }
  // Achromatic light suit (white/silver)
  return px.v >= 0.55 && px.s <= 0.22;
}

export function countSuitPixelsInRoi(img, roi, targetHex = '#D40000') {
  if (!img || !roi) return { suitPixels: 0, roiPixels: 0, suitRatio: 0, clampedRoi: null };
  const x0 = Math.max(0, Math.min(img.width - 1, Math.floor(roi.x0)));
  const y0 = Math.max(0, Math.min(img.height - 1, Math.floor(roi.y0)));
  const x1 = Math.max(x0, Math.min(img.width - 1, Math.ceil(roi.x1)));
  const y1 = Math.max(y0, Math.min(img.height - 1, Math.ceil(roi.y1)));
  let suitPixels = 0;
  let roiPixels = 0;
  const d = img.data;
  const w = img.width;
  for (let y = y0; y <= y1; y++) {
    let idx = (y * w + x0) * 4;
    for (let x = x0; x <= x1; x++) {
      roiPixels++;
      if (isSuitPixel(d[idx], d[idx + 1], d[idx + 2], targetHex)) suitPixels++;
      idx += 4;
    }
  }
  return {
    suitPixels,
    roiPixels,
    suitRatio: roiPixels > 0 ? +(suitPixels / roiPixels).toFixed(4) : 0,
    clampedRoi: { x0, y0, x1, y1, w: x1 - x0 + 1, h: y1 - y0 + 1 },
  };
}

// -----------------------------------------------------------------------------
// Offline self-test (synthetic PNG encode -> decode -> suit pixel gate, no GPU)
// -----------------------------------------------------------------------------

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function encodeSyntheticRgbaPng(width, height, rgba) {
  const chunk = (type, data) => {
    const t = Buffer.from(type, 'ascii');
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const body = Buffer.concat([t, data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body), 0);
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    const dst = y * (1 + width * 4);
    raw[dst] = 0; // filter None
    rgba.subarray(y * width * 4, (y + 1) * width * 4).copy(raw, dst + 1);
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function runSelfTest() {
  const assert = (cond, msg) => {
    if (!cond) {
      console.error(`SELF-TEST FAIL: ${msg}`);
      process.exit(1);
    }
  };
  const W = 64, H = 64;
  // Image A: dark carbon cockpit tub with a 10x12 Ferrari-red driver suit patch inside ROI [16..48, 16..48]
  const bufA = Buffer.alloc(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const inSuit = x >= 24 && x < 34 && y >= 24 && y < 36;
      bufA[i] = inSuit ? 188 : 22;
      bufA[i + 1] = inSuit ? 24 : 24;
      bufA[i + 2] = inSuit ? 28 : 28;
      bufA[i + 3] = 255;
    }
  }
  const decA = decodePng(encodeSyntheticRgbaPng(W, H, bufA));
  const resA = countSuitPixelsInRoi(decA, { x0: 16, y0: 16, x1: 48, y1: 48 }, '#D40000');
  assert(resA.suitPixels === 120, `expected 120 red suit pixels, got ${resA.suitPixels}`);

  // Image B: empty dark carbon cockpit tub + grey tarmac + white halo -> 0 red pixels
  const bufB = Buffer.alloc(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const v = x < 32 ? 24 : 180;
      bufB[i] = v; bufB[i + 1] = v; bufB[i + 2] = v; bufB[i + 3] = 255;
    }
  }
  const decB = decodePng(encodeSyntheticRgbaPng(W, H, bufB));
  const resB = countSuitPixelsInRoi(decB, { x0: 16, y0: 16, x1: 48, y1: 48 }, '#D40000');
  assert(resB.suitPixels === 0, `expected 0 suit pixels in empty tub, got ${resB.suitPixels}`);

  // Regex check for driver_body + chunked/opt variants
  for (const u of [
    'http://127.0.0.1/assets/models/parts/driver_body.glb',
    'http://127.0.0.1/assets/models/parts/driver_body.glb.part0',
    'http://127.0.0.1/assets/models/parts/driver_body.opt.glb',
    'http://127.0.0.1/assets/models/parts/driver_body.opt.glb.part2?v=1',
  ]) {
    assert(DRIVER_BODY_RE.test(u), `DRIVER_BODY_RE failed to match ${u}`);
  }
  assert(!DRIVER_BODY_RE.test('http://127.0.0.1/assets/models/parts/driver_lod1.glb'), 'DRIVER_BODY_RE should not match driver_lod1.glb');

  console.log('SELF-TEST PASS: PNG decode, Ferrari red-suit ROI classifier (120 px seated vs 0 px empty tub), and driver_body route matcher verified.');
  process.exit(0);
}

if (SELF_TEST) runSelfTest();

// -----------------------------------------------------------------------------
// Browser & Static Server (with read-only in-memory Showroom spy injection)
// -----------------------------------------------------------------------------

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
        // Non-invasive in-memory spy on js/showroom.js (zero disk edits) so QA can traverse Showroom's live Three.js scene/camera
        if (rel === 'js/showroom.js') {
          let src = fs.readFileSync(fp, 'utf8');
          const anchor = '  return {\n    show, resize, start, stop, dispose, pick,';
          if (src.includes(anchor)) {
            const hook = '  if (typeof window !== "undefined") window.__srDebug = { scene, camera, renderer, getCurrent: () => current, getViewName: () => viewName };\n';
            src = src.replace(anchor, hook + anchor);
          }
          res.writeHead(200, { 'Content-Type': MIME['.js'], 'Cache-Control': 'no-store' });
          res.end(src);
          return;
        }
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
// In-page scene-graph + projected cockpit ROI inspector
// -----------------------------------------------------------------------------

async function inspectCurrent3DView(page, { surface, label, expectFirstPerson = false }) {
  return page.evaluate(({ surface, label, expectFirstPerson }) => {
    function isEffectivelyVisible(obj) {
      let p = obj;
      while (p) {
        if (p.visible === false) return false;
        p = p.parent;
      }
      return true;
    }

    function hasNonZeroScale(obj) {
      if (!obj.matrixWorld) return true;
      const e = obj.matrixWorld.elements;
      const sx = Math.hypot(e[0], e[1], e[2]);
      const sy = Math.hypot(e[4], e[5], e[6]);
      const sz = Math.hypot(e[8], e[9], e[10]);
      return sx > 1e-3 && sy > 1e-3 && sz > 1e-3;
    }

    function hasAncestorNamed(obj, re) {
      let p = obj;
      while (p) {
        if (re.test(p.name || '')) return true;
        p = p.parent;
      }
      return false;
    }

    function mat4MulVec3(m, x, y, z) {
      return [
        m[0] * x + m[4] * y + m[8] * z + m[12],
        m[1] * x + m[5] * y + m[9] * z + m[13],
        m[2] * x + m[6] * y + m[10] * z + m[14],
      ];
    }

    function projectChassisPoints(camera, chassisMatrix, localPts, canvasRect) {
      camera.updateMatrixWorld(true);
      const inv = camera.matrixWorldInverse.elements;
      const proj = camera.projectionMatrix.elements;
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      let inFrontCount = 0;
      let inFrameCount = 0;

      for (const [lx, ly, lz] of localPts) {
        const [wx, wy, wz] = mat4MulVec3(chassisMatrix, lx, ly, lz);
        const cx = inv[0] * wx + inv[4] * wy + inv[8] * wz + inv[12];
        const cy = inv[1] * wx + inv[5] * wy + inv[9] * wz + inv[13];
        const cz = inv[2] * wx + inv[6] * wy + inv[10] * wz + inv[14];
        if (cz >= -0.04) continue;
        inFrontCount++;
        const clipX = proj[0] * cx + proj[4] * cy + proj[8] * cz + proj[12];
        const clipY = proj[1] * cx + proj[5] * cy + proj[9] * cz + proj[13];
        const clipW = proj[3] * cx + proj[7] * cy + proj[11] * cz + proj[15];
        if (Math.abs(clipW) < 1e-6) continue;
        const ndcX = clipX / clipW;
        const ndcY = clipY / clipW;
        const px = canvasRect.left + (ndcX * 0.5 + 0.5) * canvasRect.width;
        const py = canvasRect.top + (-ndcY * 0.5 + 0.5) * canvasRect.height;
        if (px >= canvasRect.left && px <= canvasRect.right && py >= canvasRect.top && py <= canvasRect.bottom) {
          inFrameCount++;
        }
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
      }

      if (inFrontCount === 0 || !Number.isFinite(minX)) {
        return { inFront: false, inFrame: false, inFrontCount: 0, inFrameCount: 0, roi: null };
      }
      // Clamp ROI to visible canvas rectangle
      const x0 = Math.max(canvasRect.left, Math.min(canvasRect.right, minX));
      const y0 = Math.max(canvasRect.top, Math.min(canvasRect.bottom, minY));
      const x1 = Math.max(x0, Math.min(canvasRect.right, maxX));
      const y1 = Math.max(y0, Math.min(canvasRect.bottom, maxY));
      const w = x1 - x0;
      const h = y1 - y0;
      return {
        inFront: true,
        inFrame: inFrameCount > 0 && w >= 2 && h >= 2,
        inFrontCount,
        inFrameCount,
        roi: { x0, y0, x1, y1, w: +w.toFixed(1), h: +h.toFixed(1) },
      };
    }

    function scanDriverMeshes(roots, extraHelmetObj) {
      const seen = new Set();
      const bodyVisible = [];
      const bodyAttached = [];
      const helmetVisible = [];
      const helmetAttached = [];
      let bodyVerts = 0;
      let helmetVerts = 0;

      const walk = (root) => {
        if (!root || typeof root.traverse !== 'function') return;
        root.updateWorldMatrix(true, true);
        root.traverse((o) => {
          if (!o.isMesh || seen.has(o)) return;
          seen.add(o);
          const vCount = o.geometry?.attributes?.position?.count || 0;
          if (vCount <= 0) return;

          const name = o.name || '';
          const inHeroBody = hasAncestorNamed(o, /^driver-body-untouched$/i);
          const inHelmetPivot = hasAncestorNamed(o, /^driver-(ext-)?helmet-pivot$/i) || (extraHelmetObj && (o === extraHelmetObj || hasAncestorNamed(o, /^helmet/i)));
          const isVisorOrWheel = /visor|wheel/i.test(name) && !/helmet/i.test(name);

          const isHelmet = inHelmetPivot || /^Driver(Ext|Mid|Far)_Helmet$/i.test(name) || /^Helmet(_Geo)?$/i.test(name);
          const isBody = !isHelmet && !isVisorOrWheel && (
            inHeroBody ||
            /^DriverExt_Body$/i.test(name) ||
            /^DriverMid_Shoulders$/i.test(name) ||
            (o.userData?.driverBody === true && !/helmet|visor|wheel/i.test(name))
          );

          const vis = isEffectivelyVisible(o) && hasNonZeroScale(o);
          if (isBody) {
            bodyAttached.push(name || '(body-mesh)');
            if (vis) { bodyVisible.push(name || '(body-mesh)'); bodyVerts += vCount; }
          }
          if (isHelmet) {
            helmetAttached.push(name || '(helmet-mesh)');
            if (vis) { helmetVisible.push(name || '(helmet-mesh)'); helmetVerts += vCount; }
          }
        });
      };

      for (const r of roots) walk(r);
      return {
        bodyVisibleCount: bodyVisible.length,
        bodyAttachedCount: bodyAttached.length,
        bodyVerts,
        bodyMeshes: bodyVisible.slice(0, 6),
        helmetVisibleCount: helmetVisible.length,
        helmetAttachedCount: helmetAttached.length,
        helmetVerts,
        helmetMeshes: helmetVisible.slice(0, 6),
        helmetAttachedMeshes: helmetAttached.slice(0, 6),
      };
    }

    // Resolve scene, camera, car, canvas, team color, and 1st-person flag per surface
    let camera = null;
    let canvas = null;
    let chassis = null;
    let scanRoots = [];
    let extraHelmet = null;
    let teamColor = '#D40000';
    let firstPerson = !!expectFirstPerson;
    let meta = {};

    if (surface === 'showroom') {
      const dbg = window.__srDebug;
      const inst = window.__shell?.showroom?.instance;
      if (!dbg) return { ok: false, error: 'window.__srDebug missing (use built-in static server for Showroom scene-graph inspection)' };
      const cur = dbg.getCurrent();
      if (!cur || !cur.car) return { ok: false, error: `Showroom current subject is not a car (kind=${cur?.kind || 'none'})` };
      camera = dbg.camera;
      canvas = dbg.renderer?.domElement;
      chassis = cur.car.chassis || cur.car.group;
      scanRoots = [cur.group, cur.car.group, cur.onboard?.root].filter(Boolean);
      extraHelmet = typeof cur.car.helmet === 'function' ? cur.car.helmet() : null;
      teamColor = (cur.team?.livery?.colors?.base) || cur.team?.color || '#D40000';
      firstPerson = false; // showroom onboard uses tcam over roll hoop -> helmet + body both visible
      meta = { showroomStats: inst?.stats ? inst.stats() : null, viewName: dbg.getViewName() };
    } else if (surface === 'watch') {
      const fm = window.__fm;
      const view = fm?.view;
      if (!view || !view.camera3d) return { ok: false, error: 'Watch view.camera3d missing' };
      camera = view.camera3d;
      canvas = view.renderer?.domElement;
      const shot = view.shot || null;
      const cars = view.cars || [];
      const targetId = (shot && shot.subject) || view.focusId || (cars[0] && cars[0].id);
      const entry = cars.find((c) => c.id === targetId) || cars[0] || null;
      if (!entry || !entry.car) return { ok: false, error: `Watch focus car not found (targetId=${targetId})` };
      chassis = entry.car.chassis || entry.car.group;
      const vstats = view.stats ? view.stats() : {};
      // Include scene-level cockpit group if attached to car or scene
      scanRoots = [entry.car.group, entry.car.chassis].filter(Boolean);
      extraHelmet = typeof entry.car.helmet === 'function' ? entry.car.helmet() : null;
      teamColor = (entry.team?.livery?.colors?.base) || entry.team?.color || '#D40000';
      firstPerson = !!(shot && shot.onboard && shot.kind === 'cockpit' && vstats.cockpit);
      meta = {
        camera: view.camera,
        focusId: entry.id,
        teamId: entry.teamId,
        lod: entry.lod,
        shot: shot ? { type: shot.type, kind: shot.kind || '', onboard: !!shot.onboard, subject: shot.subject } : null,
        cockpitActive: !!vstats.cockpit,
      };
    } else if (surface === 'drive') {
      const fm = window.__fm;
      const view = fm?.view;
      if (!view || !view.camera3d || !view.player) return { ok: false, error: 'Drive view.camera3d / player missing' };
      camera = view.camera3d;
      canvas = view.renderer?.domElement;
      const pCar = view.player.car;
      chassis = pCar.chassis || pCar.group;
      scanRoots = [pCar.group, pCar.chassis, view.cockpit?.group].filter(Boolean);
      extraHelmet = typeof pCar.helmet === 'function' ? pCar.helmet() : null;
      const tm = fm.config?.teams?.[fm.world?.body?.teamId];
      teamColor = (tm?.livery?.colors?.base) || tm?.color || '#D40000';
      firstPerson = view.camera === 'cockpit';
      meta = {
        camera: view.camera,
        cameras: view.cameras || [],
        cockpitAvailable: !!view.cockpitAvailable,
        playerLod: view.player.lod,
        speed: +(fm.world?.body?.speed || 0).toFixed(1),
      };
    }

    if (!camera || !canvas || !chassis) {
      return { ok: false, error: `Missing camera/canvas/chassis for ${surface}:${label}` };
    }
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) {
      return { ok: false, error: `Canvas has zero size (${rect.width}x${rect.height})` };
    }

    chassis.updateWorldMatrix(true, true);
    const meshes = scanDriverMeshes(scanRoots, extraHelmet);

    // Local 3D sample grid strictly inside the cockpit opening (avoids exterior red sidepods/wings):
    //   - External / T-cam / Showroom views: helmet + shoulders + torso + forearms inside cockpit tub
    //   - 1st-person cockpit view: forward forearms/gloves/shoulders around steering wheel (z = 0.22..0.68)
    const localPts = [];
    if (firstPerson) {
      for (const lx of [-0.28, -0.14, 0, 0.14, 0.28]) {
        for (const ly of [0.36, 0.50, 0.64]) {
          for (const lz of [0.22, 0.42, 0.64]) {
            localPts.push([lx, ly, lz]);
          }
        }
      }
    } else {
      for (const lx of [-0.22, 0, 0.22]) {
        for (const ly of [0.46, 0.64, 0.82]) {
          for (const lz of [-0.04, 0.18, 0.44, 0.60]) {
            localPts.push([lx, ly, lz]);
          }
        }
      }
    }

    const proj = projectChassisPoints(camera, chassis.matrixWorld.elements, localPts, {
      left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height,
    });

    return {
      ok: true,
      surface,
      label,
      firstPerson,
      teamColor,
      meshes,
      proj,
      meta,
    };
  }, { surface, label, expectFirstPerson });
}

// -----------------------------------------------------------------------------
// App Navigation Helpers
// -----------------------------------------------------------------------------

async function loadFixture(page, baseUrl, fixtureName, { driveMode = false, dryWeather = true } = {}) {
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
      st.settings.driveMode = !!driveMode;
    }
    if (dryWeather && st.weekend && st.weekend.weather) {
      st.weekend.weather.race = 'dry';
      st.weekend.weather.unsettled = false;
      if (st.weekend.weather.sessions) {
        for (const k of Object.keys(st.weekend.weather.sessions)) {
          const ws = st.weekend.weather.sessions[k];
          if (ws && typeof ws === 'object') {
            ws.kind = 'dry';
            ws.rain = 0;
            ws.wetness = 0;
            if (Array.isArray(ws.curve)) ws.curve = ws.curve.map(() => 0);
          }
        }
      }
    }
    window.__game.career.begin(st);
    return { teamId: st.teamId, screen: window.__shell.screen };
  }, { fixtureName, driveMode, dryWeather });
}

async function waitShowroomSettled(page, timeoutMs = 45000) {
  await page.waitForFunction(() => !!(window.__shell?.showroom?.instance), { timeout: timeoutMs });
  await page.evaluate(async () => {
    const sr = window.__shell.showroom.instance;
    if (sr && typeof sr.settle === 'function') await sr.settle();
  });
  await page.waitForTimeout(250);
}

async function startWatchedSession(page, sessionRegex = /^Race\b/i) {
  await page.evaluate(() => { window.__shell.nav('weekend'); });
  await page.waitForSelector('.wk-head, .wk-act, .page', { timeout: 15000 });
  await page.waitForTimeout(200);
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
  if (!clicked) throw new Error(`Could not find Watch button on Weekend screen (${sessionRegex})`);
  await page.waitForFunction(() => !!(window.__fm && window.__fm.mode === 'watch' && window.__fm.ready && window.__fm.view && window.__fm.race), { timeout: 60000 });
  await page.waitForSelector('.rc-root', { timeout: 15000 });
  await page.waitForTimeout(300);
}

async function startDrivenSession(page) {
  await page.evaluate(() => { window.__shell.nav('weekend'); });
  await page.waitForSelector('[data-drive-choice="1"]', { timeout: 15000 });
  await page.locator('[data-drive-choice="1"] button', { hasText: /^Drive$/ }).click();
  await page.waitForTimeout(200);
  await page.locator('.wk-ses-actions button', { hasText: /^Drive$/ }).click();
  await page.waitForFunction(() => !!(window.__fm && window.__fm.mode === 'drive' && window.__fm.ready && window.__fm.view && window.__fm.world), { timeout: 60000 });
  await page.waitForSelector('.rc-root[data-drive="1"]', { timeout: 15000 });
  await page.waitForTimeout(300);
}

// -----------------------------------------------------------------------------
// Evaluate one positive 3D view (scene graph + PNG cockpit ROI suit pixels)
// -----------------------------------------------------------------------------

async function verifyDriverPresent(page, { id, surface, label, minPx, expectFirstPerson = false, allowBehindCamera = false, shotDir }) {
  const info = await inspectCurrent3DView(page, { surface, label, expectFirstPerson });
  const pngBuf = await page.screenshot({ type: 'png', animations: 'allow' });
  const img = decodePng(pngBuf);

  const reasons = [];
  let pxRes = { suitPixels: 0, roiPixels: 0, suitRatio: 0, clampedRoi: null };

  if (!info.ok) {
    reasons.push(info.error || '3D inspection failed');
  } else {
    const m = info.meshes;
    if (m.bodyVisibleCount < 1 || m.bodyVerts < 10) {
      reasons.push(`driver body missing/hidden in scene graph (visible=${m.bodyVisibleCount}, verts=${m.bodyVerts})`);
    }
    if (info.firstPerson) {
      // 1st-person driver-eye cockpit hides the driver's own helmet to avoid occluding camera; assert helmet rig is attached
      if (m.helmetAttachedCount < 1) {
        reasons.push('driver helmet node missing from scene graph in 1st-person cockpit');
      }
    } else if (m.helmetVisibleCount < 1 || m.helmetVerts < 10) {
      reasons.push(`driver helmet missing/hidden in scene graph (visible=${m.helmetVisibleCount}, verts=${m.helmetVerts})`);
    }

    if (!info.proj.inFront) {
      if (!allowBehindCamera) reasons.push('cockpit opening projected behind camera / not visible');
    } else if (!info.proj.inFrame) {
      reasons.push('cockpit opening projected outside viewport frame');
    } else {
      pxRes = countSuitPixelsInRoi(img, info.proj.roi, info.teamColor || '#D40000');
      if (pxRes.suitPixels < minPx) {
        reasons.push(`suit/red pixels inside cockpit opening too low (${pxRes.suitPixels} < ${minPx}, roi=${pxRes.clampedRoi?.w}x${pxRes.clampedRoi?.h})`);
      }
    }
  }

  const pass = reasons.length === 0;
  let savedShot = '';
  if (!pass || SAVE_SHOTS) {
    fs.mkdirSync(shotDir, { recursive: true });
    const fp = path.join(shotDir, `${id.replace(/[^a-z0-9_-]+/gi, '_')}.png`);
    fs.writeFileSync(fp, pngBuf);
    savedShot = path.relative(ROOT, fp);
  }

  const row = {
    id,
    phase: 'positive',
    surface,
    view: label,
    pass,
    reason: reasons.join('; '),
    firstPerson: !!info.firstPerson,
    cockpitBehindCam: !!(info.ok && !info.proj.inFront),
    teamColor: info.teamColor || null,
    bodyVisible: info.meshes?.bodyVisibleCount || 0,
    bodyVerts: info.meshes?.bodyVerts || 0,
    helmetVisible: info.meshes?.helmetVisibleCount || 0,
    helmetAttached: info.meshes?.helmetAttachedCount || 0,
    helmetVerts: info.meshes?.helmetVerts || 0,
    suitPixels: pxRes.suitPixels,
    minPixels: allowBehindCamera && info.ok && !info.proj.inFront ? 0 : minPx,
    roi: pxRes.clampedRoi,
    suitRatio: pxRes.suitRatio,
    meta: info.meta || null,
    shot: savedShot,
  };

  console.log(
    `[pos ${id.padEnd(24)}] ${pass ? 'PASS' : 'FAIL'} | body=${row.bodyVisible}(${row.bodyVerts}v)` +
    ` helmet=${row.helmetVisible}/${row.helmetAttached}(${row.helmetVerts}v)` +
    ` | suitPx=${row.suitPixels}/${row.minPixels} roi=${row.roi ? `${row.roi.w}x${row.roi.h}` : (row.cockpitBehindCam ? 'behind-cam' : 'none')}` +
    (row.reason ? ` | ${row.reason}` : '')
  );
  return row;
}

// -----------------------------------------------------------------------------
// Phase 1: Positive Matrix (Showroom + Watched Race + Driven Race)
// -----------------------------------------------------------------------------

async function runPositivePhase(browser, baseUrl, shotDir) {
  const rows = [];

  // ---- 1A. Showroom: Title (cold load -> Ferrari default), Hub, Livery (all 5 car views) ----
  {
    const ctx = await browser.newContext({ viewport: { width: VIEW_W, height: VIEW_H }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    try {
      // Title screen
      await page.goto(`${baseUrl}/index.html`, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForFunction(() => window.__ready === true && !!window.__shell, { timeout: 30000 });
      await waitShowroomSettled(page);
      rows.push(await verifyDriverPresent(page, {
        id: 'showroom:title', surface: 'showroom', label: 'title', minPx: MIN_CLOSE_PX, shotDir,
      }));

      // New game screen (advance to Step 2 TEAM selector and pick Ferrari so showroom car is unobstructed)
      await page.evaluate(() => { window.__shell.nav('newgame'); });
      await page.waitForSelector('.ng', { timeout: 10000 });
      const nameInput = page.locator('.ng input[type="text"], .ng input:not([type])').first();
      if (await nameInput.isVisible()) await nameInput.fill('QA Driver');
      const nextStepBtn = page.locator('button', { hasText: /Choose a team/i }).first();
      if (await nextStepBtn.isVisible() && !(await nextStepBtn.isDisabled())) {
        await nextStepBtn.click();
        await page.waitForTimeout(300);
        const ferrariBtn = page.locator('button, .ng-team, [data-team="ferrari"]').filter({ hasText: /Ferrari/i }).first();
        if (await ferrariBtn.count() && await ferrariBtn.isVisible()) {
          await ferrariBtn.click();
          await page.waitForTimeout(300);
        }
      }
      await waitShowroomSettled(page);
      rows.push(await verifyDriverPresent(page, {
        id: 'showroom:newgame', surface: 'showroom', label: 'newgame', minPx: MIN_CLOSE_PX, shotDir,
      }));

      // Hub screen (Ferrari career)
      await loadFixture(page, baseUrl, FIXTURE, { driveMode: false, dryWeather: true });
      await page.evaluate(() => { window.__shell.nav('hub'); });
      await page.waitForTimeout(200);
      await waitShowroomSettled(page);
      rows.push(await verifyDriverPresent(page, {
        id: 'showroom:hub', surface: 'showroom', label: 'hub', minPx: MIN_CLOSE_PX, shotDir,
      }));

      // Livery screen: ALL 5 car views (Front/car, Side/side, Top/top, Rear/rear, On board/onboard)
      await page.evaluate(() => { window.__shell.nav('livery'); });
      await page.waitForSelector('.livery-sw-main', { timeout: 15000 });
      const carMainBtn = page.locator('.livery-sw-main button', { hasText: /^Car$/i }).first();
      if (await carMainBtn.isVisible()) await carMainBtn.click();
      await waitShowroomSettled(page);

      const liveryViews = [
        ['car', 'Front'],
        ['side', 'Side'],
        ['top', 'Top'],
        ['rear', 'Rear'],
        ['onboard', 'On board'],
      ];
      for (const [viewKey, btnLabel] of liveryViews) {
        const btn = page.locator('.livery-sub .livery-sw button', { hasText: new RegExp(`^${btnLabel}$`, 'i') }).first();
        await btn.waitFor({ state: 'visible', timeout: 10000 });
        await btn.click();
        await page.waitForTimeout(150);
        await waitShowroomSettled(page);
        rows.push(await verifyDriverPresent(page, {
          id: `showroom:livery:${viewKey}`, surface: 'showroom', label: `livery:${viewKey}`, minPx: MIN_CLOSE_PX, shotDir,
        }));
      }
    } finally {
      await ctx.close();
    }
  }

  // ---- 1B. Watched Race: EVERY camera (auto, tv, chase, onboard, heli, pit) ----
  {
    const ctx = await browser.newContext({ viewport: { width: VIEW_W, height: VIEW_H }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    let needPitGarageFallback = false;
    try {
      await loadFixture(page, baseUrl, FIXTURE, { driveMode: false, dryWeather: true });
      await startWatchedSession(page, /^Race\b/i);

      // Start race in real time and let cars get moving cleanly
      await page.evaluate(() => {
        const go = document.querySelector('.rc-grid-go');
        if (go) go.click();
        else if (window.__fm?.api?.start) window.__fm.api.start();
      });
      await page.waitForFunction(() => {
        const snap = window.__fm?.race?.snapshot?.();
        return snap && snap.phase === 'racing' && snap.t > 2.5;
      }, { timeout: 30000 });

      // Lock focus on lead Ferrari car
      await page.evaluate(() => {
        const fm = window.__fm;
        const p = (fm.race.snapshot().cars || []).find((c) => c.isPlayer);
        if (p && fm.api?.focus) fm.api.focus(p.driverId);
      });

      const watchCams = [
        ['auto', MIN_FAR_PX],
        ['tv', MIN_FAR_PX],
        ['chase', MIN_CLOSE_PX],
        ['onboard', MIN_CLOSE_PX],
        ['heli', MIN_FAR_PX],
        ['pit', MIN_FAR_PX],
      ];

      for (const [cam, minPx] of watchCams) {
        await page.evaluate((c) => {
          const btn = document.querySelector(`.rc-cams button[data-cam="${c}"]`);
          if (btn && !btn.disabled) btn.click();
          else if (window.__fm?.api?.camera) window.__fm.api.camera(c);
          else if (window.__fm?.view?.setCamera) window.__fm.view.setCamera(c);
        }, cam);
        await page.waitForTimeout(700);

        if (cam === 'pit') {
          // Check if focused Ferrari is actually framed by the pit lane camera; if it's out on track, run pit-garage check right after
          const probe = await inspectCurrent3DView(page, { surface: 'watch', label: 'pit' });
          if (probe.ok && !probe.proj.inFrame) {
            needPitGarageFallback = true;
            console.log('[pos watch:pit               ] INFO | focus car is on track away from pit lane; testing watch:pit in Ferrari pit garage (quali)...');
            continue;
          }
        }

        rows.push(await verifyDriverPresent(page, {
          id: `watch:${cam}`, surface: 'watch', label: cam, minPx, shotDir,
        }));
      }
    } finally {
      await ctx.close();
    }

    if (needPitGarageFallback) {
      const ctx = await browser.newContext({ viewport: { width: VIEW_W, height: VIEW_H }, deviceScaleFactor: 1 });
      const page = await ctx.newPage();
      try {
        await loadFixture(page, baseUrl, QUALI_FIXTURE, { driveMode: false, dryWeather: true });
        await startWatchedSession(page, /^Qualifying\b/i);
        await page.evaluate(() => {
          const fm = window.__fm;
          const p = (fm.race.snapshot().cars || []).find((c) => c.isPlayer);
          if (p && fm.api?.focus) fm.api.focus(p.driverId);
          const btn = document.querySelector('.rc-cams button[data-cam="pit"]');
          if (btn && !btn.disabled) btn.click();
          else if (fm.api?.camera) fm.api.camera('pit');
        });
        await page.waitForTimeout(700);
        rows.push(await verifyDriverPresent(page, {
          id: 'watch:pit', surface: 'watch', label: 'pit(garage)', minPx: MIN_CLOSE_PX, shotDir,
        }));
      } finally {
        await ctx.close();
      }
    }
  }

  // ---- 1C. Driven Race: EVERY camera (chase, cockpit, tcam, nose) ----
  {
    const ctx = await browser.newContext({ viewport: { width: VIEW_W, height: VIEW_H }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    try {
      await loadFixture(page, baseUrl, FIXTURE, { driveMode: true, dryWeather: true });
      await startDrivenSession(page);

      await page.evaluate(() => {
        const fm = window.__fm;
        if (fm.api?.toggleAuto) fm.api.toggleAuto(true);
        const go = document.querySelector('.rc-grid-go');
        if (go) go.click();
        else if (fm.api?.start) fm.api.start();
      });
      await page.waitForFunction(() => {
        const b = window.__fm?.world?.body;
        return !!(b && !window.__fm.waiting && (b.speed || 0) > 10);
      }, { timeout: 30000 });
      await page.waitForTimeout(500);

      const driveCams = [
        { cam: 'chase', minPx: MIN_CLOSE_PX, firstPerson: false, allowBehindCamera: false },
        { cam: 'cockpit', minPx: MIN_CLOSE_PX, firstPerson: true, allowBehindCamera: false },
        { cam: 'tcam', minPx: MIN_CLOSE_PX, firstPerson: false, allowBehindCamera: false },
        { cam: 'nose', minPx: MIN_CLOSE_PX, firstPerson: false, allowBehindCamera: true },
      ];
      for (const dc of driveCams) {
        const setOk = await page.evaluate((c) => {
          const btn = document.querySelector(`.rc-cams button[data-cam="${c}"]`);
          if (btn && !btn.disabled) btn.click();
          else if (window.__fm?.view?.setCamera) window.__fm.view.setCamera(c);
          return window.__fm?.view?.camera === c;
        }, dc.cam);
        await page.waitForTimeout(500);
        if (!setOk) {
          rows.push({
            id: `drive:${dc.cam}`,
            phase: 'positive',
            surface: 'drive',
            view: dc.cam,
            pass: false,
            reason: `could not switch drive camera to '${dc.cam}'`,
          });
          console.log(`[pos drive:${dc.cam.padEnd(18)}] FAIL | could not switch drive camera to '${dc.cam}'`);
          continue;
        }
        rows.push(await verifyDriverPresent(page, {
          id: `drive:${dc.cam}`,
          surface: 'drive',
          label: dc.cam,
          minPx: dc.minPx,
          expectFirstPerson: dc.firstPerson,
          allowBehindCamera: dc.allowBehindCamera,
          shotDir,
        }));
      }

      // Drive look-back (KeyB held in chase & cockpit) -> camera MUST actually flip ~180deg AND driver stays seated
      for (const lbCam of ['chase', 'cockpit']) {
        await page.evaluate((c) => {
          const btn = document.querySelector(`.rc-cams button[data-cam="${c}"]`);
          if (btn && !btn.disabled) btn.click();
          else if (window.__fm?.view?.setCamera) window.__fm.view.setCamera(c);
        }, lbCam);
        await page.waitForTimeout(350);
        const getCamFwdDot = () => page.evaluate(() => {
          const v = window.__fm?.view;
          const cam = v?.camera3d;
          const g = v?.player?.car?.group;
          if (!cam || !g) return null;
          cam.updateMatrixWorld(true); g.updateMatrixWorld(true);
          const cm = cam.matrixWorld.elements;
          // Three.js camera looks down -Z; car group forward is +Z
          const cfx = -cm[8], cfy = -cm[9], cfz = -cm[10];
          const gm = g.matrixWorld.elements;
          const gfx = gm[8], gfy = gm[9], gfz = gm[10];
          const cl = Math.hypot(cfx, cfy, cfz) || 1;
          const gl = Math.hypot(gfx, gfy, gfz) || 1;
          return (cfx * gfx + cfy * gfy + cfz * gfz) / (cl * gl);
        });
        const dotBefore = await getCamFwdDot();
        await page.keyboard.down('KeyB');
        await page.waitForTimeout(650);
        try {
          const dotDuring = await getCamFwdDot();
          const row = await verifyDriverPresent(page, {
            id: `drive:${lbCam}:lookback`,
            surface: 'drive',
            label: `${lbCam}_lookback`,
            minPx: lbCam === 'chase' ? MIN_CLOSE_PX : 0,
            expectFirstPerson: false,
            allowBehindCamera: lbCam === 'cockpit',
            shotDir,
          });
          row.camFwdDotBefore = dotBefore == null ? null : +dotBefore.toFixed(3);
          row.camFwdDotDuring = dotDuring == null ? null : +dotDuring.toFixed(3);
          if (!(typeof dotDuring === 'number' && dotDuring < -0.5)) {
            row.pass = false;
            row.reason = `${row.reason ? row.reason + '; ' : ''}KeyB look-back did not flip camera 180deg (dotBefore=${row.camFwdDotBefore} dotDuring=${row.camFwdDotDuring})`;
            console.log(`[pos ${row.id.padEnd(24)}] FAIL (look-back dead) | dotBefore=${row.camFwdDotBefore} dotDuring=${row.camFwdDotDuring}`);
          }
          rows.push(row);
        } finally {
          await page.keyboard.up('KeyB');
          await page.waitForTimeout(250);
        }
      }

      // Drive rivals: verify EVERY rival AI car in view.cars has a visible seated driver/helmet mesh
      const rivalsInfo = await page.evaluate(() => {
        const view = window.__fm?.view;
        const cars = (view && view.cars) || [];
        const rivals = cars.filter((c) => !c.isPlayer && c.car && c.car.group);
        let withDriver = 0;
        const missing = [];
        let minVerts = Infinity;
        for (const r of rivals) {
          let visDriverMeshes = 0;
          let verts = 0;
          r.car.group.traverse((o) => {
            if (!o.isMesh || !o.geometry) return;
            const n = String(o.name || '').toLowerCase();
            const p = String(o.parent?.name || '').toLowerCase();
            const isDrv = !!(o.userData?.driverBody || o.userData?.isHelmet || /driver|helmet|hans|visor|suit/.test(n) || /driver|helmet/.test(p));
            if (!isDrv) return;
            let vis = true;
            for (let cur = o; cur; cur = cur.parent) { if (cur.visible === false) { vis = false; break; } }
            const pos = o.geometry.attributes?.position;
            const vc = pos ? pos.count : 0;
            if (vis && vc > 0) { visDriverMeshes++; verts += vc; }
          });
          if (visDriverMeshes > 0 && verts > 0) {
            withDriver++;
            if (verts < minVerts) minVerts = verts;
          } else {
            missing.push(r.id || r.driverId || 'unknown');
          }
        }
        return { total: rivals.length, withDriver, missing, minVerts: Number.isFinite(minVerts) ? minVerts : 0 };
      });
      const rivalsPass = rivalsInfo.total >= 19 && rivalsInfo.missing.length === 0;
      rows.push({
        id: 'drive:rivals',
        phase: 'positive',
        surface: 'drive',
        view: 'rivals',
        pass: rivalsPass,
        rivalsTotal: rivalsInfo.total,
        rivalsWithDriver: rivalsInfo.withDriver,
        minVerts: rivalsInfo.minVerts,
        missing: rivalsInfo.missing,
        reason: rivalsPass ? '' : `missing seated driver on ${rivalsInfo.missing.length}/${rivalsInfo.total} rival cars (${rivalsInfo.missing.slice(0, 6).join(',')})`,
      });
      console.log(`[pos ${'drive:rivals'.padEnd(24)}] ${rivalsPass ? 'PASS' : 'FAIL'} | rivalsWithDriver=${rivalsInfo.withDriver}/${rivalsInfo.total} minVerts=${rivalsInfo.minVerts}${rivalsPass ? '' : ` | missing=${rivalsInfo.missing.join(',')}`}`);
    } finally {
      await ctx.close();
    }
  }

  return rows;
}

// -----------------------------------------------------------------------------
// Phase 2: Negative Matrix — Block driver_body requests (HTTP 404)
// Assert NO cockpit/onboard camera can be selected while driver rig is missing
// -----------------------------------------------------------------------------

async function attachDriverBodyBlock(context) {
  const blockedUrls = [];
  await context.route(DRIVER_BODY_RE, async (route) => {
    blockedUrls.push(route.request().url());
    await route.fulfill({
      status: 404,
      contentType: 'text/plain; charset=utf-8',
      body: 'Blocked driver_body asset (QA negative test)',
    });
  });
  return blockedUrls;
}

async function runBlockedPhase(browser, baseUrl, shotDir) {
  const rows = [];

  // ---- 2A. Showroom Livery ('On board') with driver_body blocked ----
  {
    const ctx = await browser.newContext({ viewport: { width: VIEW_W, height: VIEW_H }, deviceScaleFactor: 1 });
    const blockedUrls = await attachDriverBodyBlock(ctx);
    const page = await ctx.newPage();
    try {
      await loadFixture(page, baseUrl, FIXTURE, { driveMode: false, dryWeather: true });
      await page.evaluate(() => { window.__shell.nav('livery'); });
      await page.waitForSelector('.livery-sw-main', { timeout: 15000 });
      // Wait for showroom load attempt (and 404 failure + retries) to finish
      await page.waitForTimeout(5000);

      // Attempt to select 'On board' via UI button AND programmatic showroom.show()
      const btn = page.locator('.livery-sub .livery-sw button', { hasText: /^On board$/i }).first();
      let btnDisabled = true;
      if (await btn.count()) {
        btnDisabled = await btn.isDisabled();
        if (!btnDisabled && await btn.isVisible()) {
          await btn.click().catch(() => {});
          await page.waitForTimeout(600);
        }
      }
      const res = await page.evaluate(async () => {
        const sr = window.__shell?.showroom?.instance;
        try {
          if (sr && typeof sr.show === 'function') {
            await sr.show({ teamId: 'ferrari', view: 'onboard' });
          }
        } catch {}
        const st = sr && typeof sr.stats === 'function' ? sr.stats() : null;
        const errOverlay = document.querySelector('.sr-stage-state[data-mode="error"]:not([hidden])');
        return {
          stats: st,
          hasErrorOverlay: !!errOverlay,
          overlayText: errOverlay ? (errOverlay.textContent || '').trim() : '',
        };
      });

      const reasons = [];
      if (blockedUrls.length < 1) reasons.push('no driver_body network request was intercepted');
      if (res.stats?.driverSeated) reasons.push('showroom reported driverSeated=true despite blocked driver_body');
      if (res.stats?.onboardReady) reasons.push('showroom reported onboardReady=true despite blocked driver_body');
      if (res.stats?.view === 'onboard') reasons.push('showroom entered view="onboard" without a seated driver rig');

      const pass = reasons.length === 0;
      let savedShot = '';
      if (!pass || SAVE_SHOTS) {
        fs.mkdirSync(shotDir, { recursive: true });
        const fp = path.join(shotDir, 'blocked_showroom_onboard.png');
        await page.screenshot({ path: fp, animations: 'allow' });
        savedShot = path.relative(ROOT, fp);
      }
      const row = {
        id: 'blocked:showroom_onboard',
        phase: 'blocked',
        surface: 'showroom',
        pass,
        reason: reasons.join('; '),
        blockedRequests: blockedUrls.length,
        btnDisabled,
        stats: res.stats,
        hasErrorOverlay: res.hasErrorOverlay,
        overlayText: res.overlayText,
        shot: savedShot,
      };
      rows.push(row);
      console.log(
        `[blk blocked:showroom_onboard] ${pass ? 'PASS' : 'FAIL'} | blocked=${blockedUrls.length}` +
        ` view=${res.stats?.view} seated=${res.stats?.driverSeated} errOverlay=${res.hasErrorOverlay}` +
        (row.reason ? ` | ${row.reason}` : '')
      );
    } finally {
      await ctx.close();
    }
  }

  // ---- 2B. Watched Race ('onboard') with driver_body blocked ----
  {
    const ctx = await browser.newContext({ viewport: { width: VIEW_W, height: VIEW_H }, deviceScaleFactor: 1 });
    const blockedUrls = await attachDriverBodyBlock(ctx);
    const page = await ctx.newPage();
    try {
      await loadFixture(page, baseUrl, FIXTURE, { driveMode: false, dryWeather: true });
      await startWatchedSession(page, /^Race\b/i);
      await page.evaluate(() => {
        const go = document.querySelector('.rc-grid-go');
        if (go) go.click();
        else if (window.__fm?.api?.start) window.__fm.api.start();
      });
      await page.waitForFunction(() => {
        const snap = window.__fm?.race?.snapshot?.();
        return snap && snap.phase === 'racing' && snap.t > 1.5;
      }, { timeout: 30000 });

      const probe = await page.evaluate(async () => {
        const fm = window.__fm;
        const view = fm.view;
        const btn = document.querySelector('.rc-cams button[data-cam="onboard"]');
        const btnPresent = !!btn;
        const btnVisible = !!(btn && !btn.hidden && getComputedStyle(btn).display !== 'none' && getComputedStyle(btn).visibility !== 'hidden');
        const btnDisabled = !btn || !!btn.disabled;

        if (btn && btnVisible && !btnDisabled) btn.click();
        await new Promise((r) => setTimeout(r, 250));
        const afterClick = {
          camera: view.camera,
          shotOnboard: !!(view.shot && view.shot.onboard),
          shotKind: view.shot?.kind || '',
          cockpitActive: !!view.stats?.().cockpit,
        };

        try { fm.api?.camera?.('onboard'); } catch {}
        try { view.setCamera?.('onboard'); } catch {}
        await new Promise((r) => setTimeout(r, 250));
        const afterApi = {
          camera: view.camera,
          shotOnboard: !!(view.shot && view.shot.onboard),
          shotKind: view.shot?.kind || '',
          cockpitActive: !!view.stats?.().cockpit,
          cameras: Array.isArray(view.cameras) ? view.cameras.slice() : [],
        };

        return { btnPresent, btnVisible, btnDisabled, afterClick, afterApi };
      });

      const reasons = [];
      if (blockedUrls.length < 1) reasons.push('no driver_body network request was intercepted');
      if (probe.afterClick.camera === 'onboard' || probe.afterClick.shotOnboard || probe.afterClick.cockpitActive) {
        reasons.push(`UI click activated watched onboard/cockpit without driver rig (${JSON.stringify(probe.afterClick)})`);
      }
      if (probe.afterApi.camera === 'onboard' || probe.afterApi.shotOnboard || probe.afterApi.cockpitActive) {
        reasons.push(`API/view.setCamera('onboard') activated onboard/cockpit without driver rig (${JSON.stringify(probe.afterApi)})`);
      }

      const pass = reasons.length === 0;
      let savedShot = '';
      if (!pass || SAVE_SHOTS) {
        fs.mkdirSync(shotDir, { recursive: true });
        const fp = path.join(shotDir, 'blocked_watch_onboard.png');
        await page.screenshot({ path: fp, animations: 'allow' });
        savedShot = path.relative(ROOT, fp);
      }
      const row = {
        id: 'blocked:watch_onboard',
        phase: 'blocked',
        surface: 'watch',
        pass,
        reason: reasons.join('; '),
        blockedRequests: blockedUrls.length,
        ...probe,
        shot: savedShot,
      };
      rows.push(row);
      console.log(
        `[blk blocked:watch_onboard   ] ${pass ? 'PASS' : 'FAIL'} | blocked=${blockedUrls.length}` +
        ` btn(vis=${probe.btnVisible},dis=${probe.btnDisabled}) camAfterApi=${probe.afterApi.camera} shotOnboard=${probe.afterApi.shotOnboard}` +
        (row.reason ? ` | ${row.reason}` : '')
      );
    } finally {
      await ctx.close();
    }
  }

  // ---- 2C. Driven Race ('cockpit') with driver_body blocked ----
  {
    const ctx = await browser.newContext({ viewport: { width: VIEW_W, height: VIEW_H }, deviceScaleFactor: 1 });
    const blockedUrls = await attachDriverBodyBlock(ctx);
    const page = await ctx.newPage();
    try {
      await loadFixture(page, baseUrl, FIXTURE, { driveMode: true, dryWeather: true });
      await startDrivenSession(page);

      const probe = await page.evaluate(async () => {
        const fm = window.__fm;
        const view = fm.view;
        const btn = document.querySelector('.rc-cams button[data-cam="cockpit"]');
        const btnVisible = !!(btn && !btn.hidden && getComputedStyle(btn).display !== 'none' && getComputedStyle(btn).visibility !== 'hidden');
        const btnDisabled = !btn || !!btn.disabled;

        if (btn && btnVisible && !btnDisabled) btn.click();
        await new Promise((r) => setTimeout(r, 150));
        const afterClickCam = view.camera;

        try { fm.api?.camera?.('cockpit'); } catch {}
        const afterApiCam = view.camera;

        try { view.setCamera?.('cockpit'); } catch {}
        const afterSetCam = view.camera;

        // Cycle nextCamera() 6 times to make sure cockpit is unreachable via hotkey/cycle too
        const cycled = [];
        for (let i = 0; i < 6; i++) {
          if (typeof view.nextCamera === 'function') cycled.push(view.nextCamera());
        }

        return {
          cockpitAvailable: !!view.cockpitAvailable,
          hasCockpitObj: !!view.cockpit,
          cameras: Array.isArray(view.cameras) ? view.cameras.slice() : [],
          btnVisible,
          btnDisabled,
          afterClickCam,
          afterApiCam,
          afterSetCam,
          cycled,
        };
      });

      const reasons = [];
      if (blockedUrls.length < 1) reasons.push('no driver_body network request was intercepted');
      if (probe.cockpitAvailable || probe.hasCockpitObj) reasons.push('drive view still reported cockpitAvailable/cockpit object');
      if (probe.cameras.includes('cockpit')) reasons.push(`view.cameras still includes 'cockpit': ${JSON.stringify(probe.cameras)}`);
      if (probe.btnVisible && !probe.btnDisabled) reasons.push('UI cockpit button is still visible and enabled');
      if (probe.afterClickCam === 'cockpit' || probe.afterApiCam === 'cockpit' || probe.afterSetCam === 'cockpit' || probe.cycled.includes('cockpit')) {
        reasons.push(`drive camera entered 'cockpit' without driver rig (click=${probe.afterClickCam}, api=${probe.afterApiCam}, set=${probe.afterSetCam}, cycle=${JSON.stringify(probe.cycled)})`);
      }

      const pass = reasons.length === 0;
      let savedShot = '';
      if (!pass || SAVE_SHOTS) {
        fs.mkdirSync(shotDir, { recursive: true });
        const fp = path.join(shotDir, 'blocked_drive_cockpit.png');
        await page.screenshot({ path: fp, animations: 'allow' });
        savedShot = path.relative(ROOT, fp);
      }
      const row = {
        id: 'blocked:drive_cockpit',
        phase: 'blocked',
        surface: 'drive',
        pass,
        reason: reasons.join('; '),
        blockedRequests: blockedUrls.length,
        ...probe,
        shot: savedShot,
      };
      rows.push(row);
      console.log(
        `[blk blocked:drive_cockpit   ] ${pass ? 'PASS' : 'FAIL'} | blocked=${blockedUrls.length}` +
        ` avail=${probe.cockpitAvailable} cams=${JSON.stringify(probe.cameras)} afterSet=${probe.afterSetCam}` +
        (row.reason ? ` | ${row.reason}` : '')
      );
    } finally {
      await ctx.close();
    }
  }

  return rows;
}

// -----------------------------------------------------------------------------
// Main
// -----------------------------------------------------------------------------

async function main() {
  fs.mkdirSync(OUT_ROOT, { recursive: true });
  const shotDir = path.join(OUT_ROOT, 'shots');

  let srv = null;
  let baseUrl = EXT_URL;
  if (!baseUrl) {
    srv = await startStaticServer();
    baseUrl = srv.url;
  }

  const browser = await launchBrowser();
  const results = [];
  try {
    if (PHASE === 'all' || PHASE === 'positive') {
      results.push(...(await runPositivePhase(browser, baseUrl, shotDir)));
    }
    if (PHASE === 'all' || PHASE === 'blocked') {
      results.push(...(await runBlockedPhase(browser, baseUrl, shotDir)));
    }
  } finally {
    await browser.close();
    if (srv) srv.server.close();
  }

  const failed = results.filter((r) => !r.pass);
  const summary = {
    tool: 'e2e-driver-present',
    phase: PHASE,
    fixture: FIXTURE,
    qualiFixture: QUALI_FIXTURE,
    viewport: [VIEW_W, VIEW_H],
    minClosePx: MIN_CLOSE_PX,
    minFarPx: MIN_FAR_PX,
    total: results.length,
    passed: results.length - failed.length,
    failed: failed.length,
    results,
  };
  const reportPath = path.join(OUT_ROOT, 'report.json');
  fs.writeFileSync(reportPath, JSON.stringify(summary, null, 2));
  console.log(`\nSummary: ${summary.passed}/${summary.total} PASS, ${summary.failed} FAIL | report=${path.relative(ROOT, reportPath)}`);
  if (failed.length > 0 || results.length === 0) process.exit(1);
}

main().catch((err) => {
  console.error('e2e-driver-present fatal:', err);
  process.exit(2);
});
