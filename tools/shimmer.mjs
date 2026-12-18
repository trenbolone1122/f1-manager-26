// Reusable temporal shimmer / anti-aliasing benchmark for f1-drive.
// Captures N consecutive frames at exact fixed 1/60 s steps in up to 3 cases:
//   A: camera frozen, world time running (wind / shaders only)
//   B: camera creeping forward at 10 km/h along track
//   C: chase at 200 km/h along track
// Renders the exact same frames at 1x (game tier) and Nx (default 3x) GPU box-downsampled reference.
// Computes per-case flicker ratio (mean |dY_game| / mean |dY_ref| in target pixel mask)
// and flip pixel counts (|dY_game| > thresh while |dY_ref| <= thresh).
//
// Usage:
//   node tools/shimmer.mjs --circuit spa --s 1650 --quality low,med,high --cases A,B,C --out out/nature/shimmer/before
//   node tools/shimmer.mjs --circuit spa --s 60 --quality med --mask props --roi 100,200,400,260 --out out/aa/fence
//   node tools/shimmer.mjs --circuit spa --s 1650 --quality high --cases A,C --contact --out out/nature/shimmer/contact
//
// Flags:
//   --circuit <id>          Circuit id (default: spa)
//   --s <meters>            Track start distance in meters (default: 1650)
//   --quality <list>        Comma-separated tiers: low,med,high,ultra (default: high)
//   --cases <list>          Comma-separated cases: A,B,C (default: A,B,C)
//   --frames <N>            Consecutive frames per case at dt=1/60s (default: 60)
//   --warmup <N>            Warmup frames at s0 before frame 0 (default: 6)
//   --size <WxH>            Logical viewport size (default: 1280x720)
//   --scale-ref <N>         Supersampling factor for box-downsampled reference (default: 3, max: 4)
//   --mask <kind>           Pixel mask: flora | props | all (default: flora)
//   --roi <x,y,w,h>         Optional screen-space ROI (top-left origin), intersected with --mask
//   --flip-thresh <float>   Luminance delta threshold for flip pixels (default: 0.15)
//   --cam <b,u,la,lu,fov,s> Camera offset relative to track frame: back,up,lookAhead,lookUp,fov,side
//                           (default: 5.8,1.65,30,1.6,56,0)
//   --contact               Save 60-frame 200x200 (3x zoom) crop contact sheets for A and C + preview PNG
//   --crop <x,y>            Optional fixed top-left of 67x67 crop (top-left origin) for exact before/after alignment
//   --name <label>          Optional label prefix for report & filenames (default: <circuit>_s<s>)
//   --out <dir>             Output directory (default: out/shimmer)

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const hasFlag = (k) => process.argv.includes('--' + k);
const arg = (k, d) => {
  const i = process.argv.indexOf('--' + k);
  return i > 0 && i + 1 < process.argv.length ? process.argv[i + 1] : d;
};

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const CIRCUIT = arg('circuit', 'spa');
const START_S = Number(arg('s', '1650'));
const QUALITIES = arg('quality', 'high').split(',').map((s) => s.trim()).filter(Boolean);
const CASES = arg('cases', 'A,B,C').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
const FRAMES = Math.max(2, Number(arg('frames', '60')));
const WARMUP = Math.max(0, Number(arg('warmup', '6')));
const [W, H] = arg('size', '1280x720').split('x').map(Number);
const SCALE_REF = Math.max(2, Math.min(4, Math.round(Number(arg('scale-ref', '3')))));
const MASK_KIND = arg('mask', 'flora').toLowerCase();
const ROI_STR = arg('roi', '');
const ROI = ROI_STR ? ROI_STR.split(',').map(Number) : null;
const FLIP_THRESH = Number(arg('flip-thresh', '0.15'));
const CAM_CFG = arg('cam', '5.8,1.65,30,1.6,56,0').split(',').map(Number);
const WANT_CONTACT = hasFlag('contact');
const CROP_STR = arg('crop', '');
const CROP_XY = CROP_STR ? CROP_STR.split(',').map(Number) : null;
const LABEL = arg('name', `${CIRCUIT}_s${Math.round(START_S)}`);
const EXTRA = arg('extra', '');
const HIDE_RAIN_STREAKS = hasFlag('hide-rain-streaks');
const OUT = path.resolve(arg('out', 'out/shimmer'));
fs.mkdirSync(OUT, { recursive: true });

const CASE_SPECS = {
  A: { id: 'A', label: 'frozen_wind', kmh: 0 },
  B: { id: 'B', label: 'creep_10kmh', kmh: 10 },
  C: { id: 'C', label: 'chase_200kmh', kmh: 200 },
};

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.webp': 'image/webp', '.json': 'application/json',
  '.woff2': 'font/woff2', '.glb': 'model/gltf-binary', '.hdr': 'application/octet-stream',
  '.ktx2': 'image/ktx2', '.wasm': 'application/wasm', '.bin': 'application/octet-stream',
  '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav',
};

// Minimal zero-dependency lossless RGBA PNG encoder (top-down RGBA Uint8Array)
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = data.length;
  const out = Buffer.allocUnsafe(len + 12);
  out.writeUInt32BE(len, 0);
  out.write(type, 4, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, len + 8)), len + 8);
  return out;
}

function encodePNG(rgba, w, h) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const stride = w * 4;
  const raw = Buffer.allocUnsafe((stride + 1) * h);
  for (let y = 0; y < h; y++) {
    const dstOff = y * (stride + 1);
    raw[dstOff] = 0; // filter None
    const srcOff = y * stride;
    raw.set(rgba.subarray(srcOff, srcOff + stride), dstOff + 1);
  }
  const idat = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// Tiny 3x5 bitmap font for frame-index labels on contact sheets
const DIGIT_FONT = [
  '111101101101111', // 0
  '010110010010111', // 1
  '111001111100111', // 2
  '111001111001111', // 3
  '101101111001001', // 4
  '111100111001111', // 5
  '111100111101111', // 6
  '111001001010010', // 7
  '111101111101111', // 8
  '111101111001111', // 9
];

function stampNumber(rgba, imgW, imgH, x0, y0, num) {
  const s = String(num);
  // Dark pill background
  const bw = s.length * 8 + 4;
  const bh = 14;
  for (let dy = 0; dy < bh; dy++) {
    const py = y0 + dy;
    if (py < 0 || py >= imgH) continue;
    for (let dx = 0; dx < bw; dx++) {
      const px = x0 + dx;
      if (px < 0 || px >= imgW) continue;
      const o = (py * imgW + px) * 4;
      rgba[o] = (rgba[o] * 0.35) | 0;
      rgba[o + 1] = (rgba[o + 1] * 0.35) | 0;
      rgba[o + 2] = (rgba[o + 2] * 0.35) | 0;
      rgba[o + 3] = 255;
    }
  }
  for (let ci = 0; ci < s.length; ci++) {
    const g = DIGIT_FONT[s.charCodeAt(ci) - 48];
    if (!g) continue;
    for (let r = 0; r < 5; r++) {
      for (let c = 0; c < 3; c++) {
        if (g[r * 3 + c] !== '1') continue;
        for (let sy = 0; sy < 2; sy++) {
          for (let sx = 0; sx < 2; sx++) {
            const px = x0 + 3 + ci * 8 + c * 2 + sx;
            const py = y0 + 2 + r * 2 + sy;
            if (px < 0 || px >= imgW || py < 0 || py >= imgH) continue;
            const o = (py * imgW + px) * 4;
            rgba[o] = 255;
            rgba[o + 1] = 245;
            rgba[o + 2] = 170;
            rgba[o + 3] = 255;
          }
        }
      }
    }
  }
}

function buildContactSheet(cropFramesBase64, cropW, cropH, zoom = 3, tileW = 200, tileH = 200) {
  const count = cropFramesBase64.length;
  const cols = 10;
  const rows = Math.ceil(count / cols);
  const pad = 2;
  const sheetW = cols * (tileW + pad) + pad;
  const sheetH = rows * (tileH + pad) + pad;
  const sheet = new Uint8Array(sheetW * sheetH * 4);
  for (let i = 0; i < sheet.length; i += 4) {
    sheet[i] = 18; sheet[i + 1] = 20; sheet[i + 2] = 24; sheet[i + 3] = 255;
  }
  for (let f = 0; f < count; f++) {
    const raw = Buffer.from(cropFramesBase64[f], 'base64');
    const col = f % cols;
    const row = (f / cols) | 0;
    const tx0 = pad + col * (tileW + pad);
    const ty0 = pad + row * (tileH + pad);
    for (let ty = 0; ty < tileH; ty++) {
      const sy = Math.min(cropH - 1, (ty / zoom) | 0);
      for (let tx = 0; tx < tileW; tx++) {
        const sx = Math.min(cropW - 1, (tx / zoom) | 0);
        const so = (sy * cropW + sx) * 4;
        const doff = ((ty0 + ty) * sheetW + (tx0 + tx)) * 4;
        sheet[doff] = raw[so];
        sheet[doff + 1] = raw[so + 1];
        sheet[doff + 2] = raw[so + 2];
        sheet[doff + 3] = 255;
      }
    }
    stampNumber(sheet, sheetW, sheetH, tx0 + 3, ty0 + 3, f);
  }
  return { rgba: sheet, w: sheetW, h: sheetH };
}

const server = http.createServer((req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0]);
  const f = path.join(ROOT, p === '/' ? 'drive.html' : p);
  if (!f.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  fs.readFile(f, (e, data) => {
    if (e) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(data);
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

let chromium;
try {
  ({ chromium } = await import('playwright-core'));
} catch {
  const g = execSync('npm root -g').toString().trim();
  ({ chromium } = createRequire(g + '/')('playwright-core'));
}

const FLAGS = (process.env.CHROME_FLAGS || '--use-angle=gl-egl --ignore-gpu-blocklist --enable-gpu-rasterization')
  .split(' ')
  .concat(['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--hide-scrollbars']);
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: FLAGS });

async function runTier(tier) {
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  const log = [];
  page.on('console', (m) => {
    const t = m.type();
    if (t === 'error' || t === 'warning') log.push(`[${t}] ${m.text()}`.slice(0, 800));
  });
  page.on('pageerror', (e) => log.push('[pageerror] ' + String((e && e.stack) || e).slice(0, 1200)));

  const url = `http://127.0.0.1:${port}/drive.html?go=1&mute=1&capture=1&hud=0&governor=0&quality=${tier}&circuit=${CIRCUIT}&mode=trial${EXTRA ? '&' + EXTRA : ''}`;
  const t0 = Date.now();
  await page.goto(url, { waitUntil: 'domcontentloaded' });

  let started = false;
  for (let k = 0; k < 400; k++) {
    const st = await page.evaluate(() => ({
      running: !!(window.__drive && window.__drive.running),
      error: window.__drive && window.__drive.error,
    }));
    if (st.running) { started = true; break; }
    if (st.error) { log.push('[start error] ' + st.error); break; }
    await page.waitForTimeout(500);
  }
  if (!started) {
    await page.close();
    throw new Error(`Failed to start ${CIRCUIT} ${tier}: ${log.join(' | ')}`);
  }

  // Stop live rAF loop so stepping is 100% deterministic at dt = 1/60s
  await page.evaluate(() => {
    window.__drive.running = false;
    window.__drive.freeze = true;
  });
  await page.waitForTimeout(100);

  const tierOut = await page.evaluate((cfg) => {
    const d = window.__drive;
    const { world, view } = d;
    const { renderer, path: trackPath, post, look } = view;
    const gl = renderer.getContext();
    const { W, H, scaleRef, startS, cases, frames, warmup, maskKind, roi, flipThresh, camCfg, wantContact, cropXY, hideRainStreaks } = cfg;
    const DT = 1 / 60;
    const cropW = 67, cropH = 67;

    function applyHideRainStreaks() {
      if (!hideRainStreaks) return;
      for (const n of ['weather-precipitation', 'spray-plumes', 'weather-lightning-bolt']) {
        const obj = view.scene && view.scene.getObjectByName(n);
        if (obj) obj.visible = false;
      }
      if (post && post.set) post.set({ drops: 0 });
    }

    // Hide AI rival cars (trial has none, race may have them) so track is unobstructed
    for (const c of view.cars) {
      if (!c.isPlayer && c.car && c.car.group) c.car.group.visible = false;
    }

    // Helper: compile GPU blit/resample/box-downsample shader so both 1x (including 0.85x low) and 3x ref work cleanly
    function createResampler() {
      const vsSrc = `#version 300 es
        const vec2 P[3] = vec2[3](vec2(-1.0,-1.0), vec2(3.0,-1.0), vec2(-1.0,3.0));
        void main() { gl_Position = vec4(P[gl_VertexID], 0.0, 1.0); }`;
      const fsSrc = `#version 300 es
        precision highp float;
        uniform sampler2D uTex;
        uniform int uMode; // 0 = bilinear stretch, 1 = exact NxN box downsample
        uniform int uScale;
        uniform vec2 uDstSize;
        out vec4 outColor;
        void main() {
          if (uMode == 1) {
            ivec2 base = ivec2(gl_FragCoord.xy) * uScale;
            vec3 acc = vec3(0.0);
            int n = uScale * uScale;
            for (int dy = 0; dy < 4; dy++) {
              if (dy >= uScale) break;
              for (int dx = 0; dx < 4; dx++) {
                if (dx >= uScale) break;
                acc += texelFetch(uTex, base + ivec2(dx, dy), 0).rgb;
              }
            }
            outColor = vec4(acc / float(n), 1.0);
          } else {
            vec2 uv = gl_FragCoord.xy / uDstSize;
            outColor = vec4(texture(uTex, uv).rgb, 1.0);
          }
        }`;
      const compile = (type, src) => {
        const sh = gl.createShader(type);
        gl.shaderSource(sh, src);
        gl.compileShader(sh);
        if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
        return sh;
      };
      const prog = gl.createProgram();
      gl.attachShader(prog, compile(gl.VERTEX_SHADER, vsSrc));
      gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fsSrc));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
      const vao = gl.createVertexArray();
      const uTex = gl.getUniformLocation(prog, 'uTex');
      const uMode = gl.getUniformLocation(prog, 'uMode');
      const uScale = gl.getUniformLocation(prog, 'uScale');
      const uDstSize = gl.getUniformLocation(prog, 'uDstSize');

      const dstTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, dstTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      const dstFbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, dstFbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, dstTex, 0);

      let srcTex = null, srcFbo = null, curSrcW = 0, curSrcH = 0;
      function ensureSrc(sw, sh) {
        if (srcTex && sw === curSrcW && sh === curSrcH) return;
        if (srcFbo) gl.deleteFramebuffer(srcFbo);
        if (srcTex) gl.deleteTexture(srcTex);
        srcTex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, srcTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, sw, sh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        srcFbo = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, srcFbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, srcTex, 0);
        curSrcW = sw; curSrcH = sh;
      }

      const readBuf = new Uint8Array(W * H * 4);
      function readFrame(boxScale) {
        const sw = gl.drawingBufferWidth;
        const sh = gl.drawingBufferHeight;
        ensureSrc(sw, sh);
        gl.disable(gl.SCISSOR_TEST);
        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.BLEND);
        gl.disable(gl.CULL_FACE);
        gl.colorMask(true, true, true, true);
        // Resolve/copy default FB (supports both MSAA canvas and single-sampled canvas)
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, srcFbo);
        gl.blitFramebuffer(0, 0, sw, sh, 0, 0, sw, sh, gl.COLOR_BUFFER_BIT, gl.NEAREST);
        // Resample / box-downsample into W x H dstFbo
        gl.bindFramebuffer(gl.FRAMEBUFFER, dstFbo);
        gl.viewport(0, 0, W, H);
        gl.useProgram(prog);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, srcTex);
        gl.uniform1i(uTex, 0);
        const useBox = boxScale > 1 && sw === W * boxScale && sh === H * boxScale;
        gl.uniform1i(uMode, useBox ? 1 : 0);
        gl.uniform1i(uScale, boxScale);
        gl.uniform2f(uDstSize, W, H);
        gl.bindVertexArray(vao);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.bindVertexArray(null);
        gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, readBuf);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        renderer.resetState();
        return readBuf;
      }
      return { readFrame };
    }

    const resampler = createResampler();

    // Place player car + deterministic chase camera at track coordinate s
    const [camBack, camUp, camLookAhead, camLookUp, camFov, camSide] = camCfg;
    function setPoseAt(s, speedMps, simT) {
      const len = trackPath.length;
      const sw = ((s % len) + len) % len;
      const pt = trackPath.at(sw);
      const tLen = Math.hypot(pt.tx, pt.slope || 0, pt.tz) || 1;
      const fx = pt.tx / tLen, fy = (pt.slope || 0) / tLen, fz = pt.tz / tLen;
      const nx = pt.nx, nz = pt.nz;

      const b = world.body;
      world.alpha = 0;
      world.time = simT;
      b.s = sw; b.d = 0;
      b.x = pt.x; b.y = pt.y; b.z = pt.z;
      b.h = Math.atan2(pt.tx, pt.tz);
      b.pitch = Math.atan2(-fy, Math.hypot(fx, fz));
      b.roll = 0; b.r = 0;
      b.vx = fx * speedMps; b.vy = fy * speedMps; b.vz = fz * speedMps;
      b.speed = speedMps;
      b.airborne = false; b.quat = null;

      const cx = pt.x - fx * camBack + nx * camSide;
      const cy = pt.y - fy * camBack + camUp;
      const cz = pt.z - fz * camBack + nz * camSide;
      const lx = pt.x + fx * camLookAhead + nx * camSide;
      const ly = pt.y + fy * camLookAhead + camLookUp;
      const lz = pt.z + fz * camLookAhead + nz * camSide;
      view.setFreeCam({ pos: [cx, cy, cz], look: [lx, ly, lz], fov: camFov, frame: 'world' });
    }

    // Target visibility toggle for pixel mask
    function setMaskTargetVisible(vis) {
      if (maskKind === 'flora') {
        if (look.nature && look.nature.group) look.nature.group.visible = vis;
      } else if (maskKind === 'props') {
        if (look.props && look.props.group) look.props.group.visible = vis;
        if (view.track && view.track.group) {
          for (const ch of view.track.group.children) {
            const n = ch.name || '';
            if (n === 'fence' || n === 'barrier' || n === 'armco' || n === 'gantry' || n === 'prop' || n === 'sign' || n === 'wall') {
              ch.visible = vis;
            }
          }
        }
      }
    }

    // Convert bottom-up RGBA to luminance Uint16Array (0..65535)
    function rgbaToLum16(rgba) {
      const n = W * H;
      const out = new Uint16Array(n);
      for (let i = 0, o = 0; i < n; i++, o += 4) {
        const y = (0.2126 * rgba[o] + 0.7152 * rgba[o + 1] + 0.0722 * rgba[o + 2]) * (65535 / 255);
        out[i] = y + 0.5;
      }
      return out;
    }

    // Flip bottom-up RGBA to top-down and extract crop (cx, cy, cropW, cropH) in top-left screen coords
    function extractCropBase64(rgbaBottomUp, cx, cy) {
      const out = new Uint8Array(cropW * cropH * 4);
      for (let row = 0; row < cropH; row++) {
        const syTop = cy + row;
        const syGL = H - 1 - syTop;
        const srcRowOff = (syGL * W + cx) * 4;
        const dstRowOff = row * cropW * 4;
        out.set(rgbaBottomUp.subarray(srcRowOff, srcRowOff + cropW * 4), dstRowOff);
      }
      let bin = '';
      for (let i = 0; i < out.length; i++) bin += String.fromCharCode(out[i]);
      return btoa(bin);
    }

    function flipRGBAFullBase64(rgbaBottomUp, maskBits, cropBox) {
      const out = new Uint8Array(W * H * 4);
      for (let yTop = 0; yTop < H; yTop++) {
        const yGL = H - 1 - yTop;
        const srcOff = yGL * W * 4;
        const dstOff = yTop * W * 4;
        out.set(rgbaBottomUp.subarray(srcOff, srcOff + W * 4), dstOff);
        // Subtle green tint on mask boundary + red crop rectangle
        for (let x = 0; x < W; x++) {
          const doff = dstOff + x * 4;
          if (cropBox) {
            const onH = (yTop === cropBox.y || yTop === cropBox.y + cropBox.h - 1) && x >= cropBox.x && x < cropBox.x + cropBox.w;
            const onV = (x === cropBox.x || x === cropBox.x + cropBox.w - 1) && yTop >= cropBox.y && yTop < cropBox.y + cropBox.h;
            if (onH || onV) {
              out[doff] = 255; out[doff + 1] = 40; out[doff + 2] = 40; out[doff + 3] = 255;
            }
          }
          if (maskBits) {
            const idx = yGL * W + x;
            if ((maskBits[idx >> 3] >> (idx & 7)) & 1) {
              // Tiny cyan outline only on boundary pixels
              const left = x > 0 ? ((maskBits[(idx - 1) >> 3] >> ((idx - 1) & 7)) & 1) : 1;
              const right = x + 1 < W ? ((maskBits[(idx + 1) >> 3] >> ((idx + 1) & 7)) & 1) : 1;
              if (!left || !right) {
                out[doff] = (out[doff] * 0.5) | 0;
                out[doff + 1] = Math.min(255, ((out[doff + 1] * 0.5) | 0) + 120);
                out[doff + 2] = Math.min(255, ((out[doff + 2] * 0.5) | 0) + 120);
              }
            }
          }
        }
      }
      // Base64 encode in chunks to avoid call-stack overflow
      const chunks = [];
      const STEP = 32768;
      for (let i = 0; i < out.length; i += STEP) {
        const slice = out.subarray(i, Math.min(out.length, i + STEP));
        let s = '';
        for (let j = 0; j < slice.length; j++) s += String.fromCharCode(slice[j]);
        chunks.push(s);
      }
      return btoa(chunks.join(''));
    }

    // Build ROI pixel filter (in bottom-up GL coords)
    function inRoiGL(x, yGL) {
      if (!roi) return true;
      const yTop = H - 1 - yGL;
      return x >= roi[0] && x < roi[0] + roi[2] && yTop >= roi[1] && yTop < roi[1] + roi[3];
    }

    // Build pixel-exact bitmask from RGB difference of target-visible vs target-hidden
    // (no outward dilation into adjacent drifting sky clouds or animated grandstand crowds).
    function computeMaskBits(visBuf, hidBuf) {
      const n = W * H;
      const bits = new Uint8Array((n + 7) >> 3);
      for (let y = 0; y < H; y++) {
        const rowOff = y * W;
        for (let x = 0; x < W; x++) {
          if (!inRoiGL(x, y)) continue;
          const idx = rowOff + x;
          const o = idx * 4;
          const dr = Math.abs(visBuf[o] - hidBuf[o]);
          const dg = Math.abs(visBuf[o + 1] - hidBuf[o + 1]);
          const db = Math.abs(visBuf[o + 2] - hidBuf[o + 2]);
          if (dr >= 2 || dg >= 2 || db >= 2) {
            bits[idx >> 3] |= 1 << (idx & 7);
          }
        }
      }
      return bits;
    }

    // Auto-select 67x67 crop centered on a rich upper-canopy tree edge inside the mask
    function chooseCropBox(maskBits) {
      if (cropXY && cropXY.length >= 2) {
        return {
          x: Math.max(0, Math.min(W - cropW, Math.round(cropXY[0]))),
          y: Math.max(0, Math.min(H - cropH, Math.round(cropXY[1]))),
          w: cropW, h: cropH,
        };
      }
      // Search upper-canopy band (y in [0.04H..0.42H]) where tree crowns stand cleanly against sky (avoiding signs/guardrails)
      let bestX = Math.floor(W * 0.12), bestY = Math.floor(H * 0.14), bestScore = -1;
      const yMin = Math.floor(H * 0.04), yMax = Math.max(yMin + 1, Math.floor(H * 0.42) - cropH);
      for (let y = yMin; y <= yMax; y += 10) {
        for (let x = 24; x <= W - cropW - 24; x += 14) {
          let cnt = 0, edges = 0;
          for (let dy = 0; dy < cropH; dy += 2) {
            const yGL = H - 1 - (y + dy);
            const ro = yGL * W;
            for (let dx = 0; dx < cropW; dx += 2) {
              const idx = ro + x + dx;
              const on = (maskBits[idx >> 3] >> (idx & 7)) & 1;
              if (on) {
                cnt++;
                const rOn = (maskBits[(idx + 1) >> 3] >> ((idx + 1) & 7)) & 1;
                const dOn = yGL > 0 ? ((maskBits[(idx - W) >> 3] >> ((idx - W) & 7)) & 1) : 1;
                if (!rOn || !dOn) edges++;
              }
            }
          }
          const frac = cnt / ((cropW / 2) * (cropH / 2));
          if (frac < 0.25 || frac > 0.88) continue;
          const balance = 1.0 - Math.abs(frac - 0.58) * 1.4;
          const score = edges * 3.0 + balance * 50.0;
          if (score > bestScore) { bestScore = score; bestX = x; bestY = y; }
        }
      }
      return { x: bestX, y: bestY, w: cropW, h: cropH };
    }

    const bufW1x = gl.drawingBufferWidth;
    const bufH1x = gl.drawingBufferHeight;
    const floraStats = look.nature && look.nature.stats ? look.nature.stats() : null;

    // Storage across cases between Pass 1/2 (1x) and Pass 3 (3x)
    const caseData = {};

    // =========================================================================
    // PASS 1 (1x GAME) + PASS 2 (1x MASK) — run for every requested case at 1x
    // =========================================================================
    for (const c of cases) {
      const speedMps = c.kmh / 3.6;
      // Reset deterministic clocks & snap LODs at startS
      if (look.nature && look.nature.setTime) look.nature.setTime(0);
      if (look.nature && look.nature.snapLods) look.nature.snapLods();
      setPoseAt(startS, speedMps, 0);
      for (let w = 0; w < warmup; w++) {
        view.update(DT);
        view.render();
      }
      // Lock exact phase t=0 at frame 0 after warmup
      if (look.nature && look.nature.setTime) look.nature.setTime(0);
      if (look.nature && look.nature.snapLods) look.nature.snapLods();

      const gameLum = new Array(frames);
      let firstGameRGBA = null;
      const rawGameFrames = (wantContact && (c.id === 'A' || c.id === 'C')) ? new Array(frames) : null;

      for (let f = 0; f < frames; f++) {
        const s = startS + speedMps * (f * DT);
        setPoseAt(s, speedMps, f * DT);
        view.update(DT);
        applyHideRainStreaks();
        view.render();
        const rgba = resampler.readFrame(1);
        gameLum[f] = rgbaToLum16(rgba);
        if (f === 0) firstGameRGBA = new Uint8Array(rgba);
        if (rawGameFrames) rawGameFrames[f] = new Uint8Array(rgba);
      }

      // Pass 2: exact target mask via direct renderer.render(scene, camera) so post film grain / dither / TAA
      // never pollute maskBits with non-target sky/car/grandstand pixels.
      let maskBitsArr = null;
      if (maskKind !== 'all') {
        maskBitsArr = new Array(frames);
        if (look.nature && look.nature.setTime) look.nature.setTime(0);
        if (look.nature && look.nature.snapLods) look.nature.snapLods();
        setPoseAt(startS, speedMps, 0);
        view.update(DT);
        if (look.nature && look.nature.setTime) look.nature.setTime(0);
        for (let f = 0; f < frames; f++) {
          const s = startS + speedMps * (f * DT);
          setPoseAt(s, speedMps, f * DT);
          view.update(DT);
          renderer.setRenderTarget(null);
          setMaskTargetVisible(true);
          renderer.render(view.scene, view.camera3d);
          const visCopy = new Uint8Array(resampler.readFrame(1));
          setMaskTargetVisible(false);
          renderer.render(view.scene, view.camera3d);
          const hidBuf = resampler.readFrame(1);
          setMaskTargetVisible(true);
          maskBitsArr[f] = computeMaskBits(visCopy, hidBuf);
        }
      }

      // Determine crop box & extract 60 contact frames immediately so full rawGameFrames can be freed
      let cropBox = null;
      let cropFramesB64 = null;
      let preview1xB64 = null;
      if (rawGameFrames) {
        cropBox = chooseCropBox(maskBitsArr ? maskBitsArr[0] : new Uint8Array((W * H + 7) >> 3).fill(255));
        cropFramesB64 = new Array(frames);
        for (let f = 0; f < frames; f++) {
          cropFramesB64[f] = extractCropBase64(rawGameFrames[f], cropBox.x, cropBox.y);
          rawGameFrames[f] = null;
        }
      }
      if (wantContact && c.id === 'A' && firstGameRGBA) {
        preview1xB64 = flipRGBAFullBase64(firstGameRGBA, maskBitsArr ? maskBitsArr[0] : null, cropBox);
      }

      caseData[c.id] = {
        spec: c,
        gameLum,
        maskBitsArr,
        cropBox,
        cropFramesB64,
        preview1xB64,
      };
    }

    // =========================================================================
    // PASS 3 (Nx SUPERSAMPLED BOX-DOWNSAMPLED REFERENCE) — single resize to Nx!
    // =========================================================================
    renderer.setPixelRatio(scaleRef);
    renderer.setSize(W, H, false);
    post.setSize(W, H, scaleRef);
    const bufWRef = gl.drawingBufferWidth;
    const bufHRef = gl.drawingBufferHeight;

    const results = {};
    let previewRefB64 = null;
    const flipThreshU16 = Math.round(flipThresh * 65535);
    const nPix = W * H;

    for (const c of cases) {
      const cd = caseData[c.id];
      const speedMps = c.kmh / 3.6;

      if (look.nature && look.nature.setTime) look.nature.setTime(0);
      if (look.nature && look.nature.snapLods) look.nature.snapLods();
      setPoseAt(startS, speedMps, 0);
      for (let w = 0; w < warmup; w++) {
        view.update(DT);
        view.render();
      }
      if (look.nature && look.nature.setTime) look.nature.setTime(0);
      if (look.nature && look.nature.snapLods) look.nature.snapLods();

      let prevRefLum = null;
      let sumGameDiff = 0;
      let sumRefDiff = 0;
      let totalMaskedSamples = 0;
      let totalFlips = 0;
      let maxFlipsInFrame = 0;
      const uniqueFlipMap = new Uint8Array(nPix);
      const flipSamples = [];

      for (let f = 0; f < frames; f++) {
        const s = startS + speedMps * (f * DT);
        setPoseAt(s, speedMps, f * DT);
        view.update(DT);
        applyHideRainStreaks();
        view.render();
        const refRGBA = resampler.readFrame(scaleRef);
        if (wantContact && c.id === 'A' && f === 0) {
          previewRefB64 = flipRGBAFullBase64(refRGBA, null, cd.cropBox);
        }
        const curRefLum = rgbaToLum16(refRGBA);

        if (f > 0) {
          const curG = cd.gameLum[f];
          const prevG = cd.gameLum[f - 1];
          const mCur = cd.maskBitsArr ? cd.maskBitsArr[f] : null;
          const mPrev = cd.maskBitsArr ? cd.maskBitsArr[f - 1] : null;
          let frameFlips = 0;

          if (mCur && mPrev) {
            for (let i = 0; i < nPix; i++) {
              const byteIdx = i >> 3;
              const bit = 1 << (i & 7);
              if (!((mCur[byteIdx] | mPrev[byteIdx]) & bit)) continue;
              const dg = Math.abs(curG[i] - prevG[i]);
              const dr = Math.abs(curRefLum[i] - prevRefLum[i]);
              sumGameDiff += dg;
              sumRefDiff += dr;
              totalMaskedSamples++;
              if (dg > flipThreshU16 && dr <= flipThreshU16) {
                totalFlips++;
                frameFlips++;
                uniqueFlipMap[i] = 1;
                if (flipSamples.length < 12) {
                  const sx = i % W;
                  const syGL = (i / W) | 0;
                  flipSamples.push({
                    f, x: sx, y: H - 1 - syGL,
                    g0: +(prevG[i] / 65535).toFixed(3), g1: +(curG[i] / 65535).toFixed(3),
                    r0: +(prevRefLum[i] / 65535).toFixed(3), r1: +(curRefLum[i] / 65535).toFixed(3),
                  });
                }
              }
            }
          } else {
            for (let y = 0; y < H; y++) {
              const ro = y * W;
              for (let x = 0; x < W; x++) {
                if (!inRoiGL(x, y)) continue;
                const i = ro + x;
                const dg = Math.abs(curG[i] - prevG[i]);
                const dr = Math.abs(curRefLum[i] - prevRefLum[i]);
                sumGameDiff += dg;
                sumRefDiff += dr;
                totalMaskedSamples++;
                if (dg > flipThreshU16 && dr <= flipThreshU16) {
                  totalFlips++;
                  frameFlips++;
                  uniqueFlipMap[i] = 1;
                }
              }
            }
          }
          if (frameFlips > maxFlipsInFrame) maxFlipsInFrame = frameFlips;
        }
        prevRefLum = curRefLum;
      }

      let uniqueFlipPixels = 0;
      for (let i = 0; i < nPix; i++) if (uniqueFlipMap[i]) uniqueFlipPixels++;

      const pairs = frames - 1;
      const gameMeanDelta = totalMaskedSamples > 0 ? (sumGameDiff / totalMaskedSamples) / 65535 : 0;
      const refMeanDelta = totalMaskedSamples > 0 ? (sumRefDiff / totalMaskedSamples) / 65535 : 0;
      const flickerRatio = refMeanDelta > 1e-7 ? gameMeanDelta / refMeanDelta : (gameMeanDelta > 1e-7 ? 999 : 1.0);

      results[c.id] = {
        case: c.id,
        label: c.label,
        kmh: c.kmh,
        frames,
        pairs,
        avgMaskPixels: Math.round(totalMaskedSamples / pairs),
        maskFraction: +(totalMaskedSamples / (pairs * nPix)).toFixed(4),
        gameMeanDelta: +gameMeanDelta.toFixed(6),
        refMeanDelta: +refMeanDelta.toFixed(6),
        flickerRatio: +flickerRatio.toFixed(4),
        totalFlips,
        flipsPerFrame: +(totalFlips / pairs).toFixed(2),
        maxFlipsInFrame,
        uniqueFlipPixels,
        flipSamples,
        cropBox: cd.cropBox,
        cropFramesB64: cd.cropFramesB64,
      };
      // Free large arrays promptly
      cd.gameLum = null;
      cd.maskBitsArr = null;
    }

    return {
      tier: view.quality,
      buf1x: [bufW1x, bufH1x],
      bufRef: [bufWRef, bufHRef],
      floraStats,
      preview1xB64: caseData.A ? caseData.A.preview1xB64 : null,
      previewRefB64,
      results,
    };
  }, {
    W, H, scaleRef: SCALE_REF, startS: START_S,
    cases: CASES.map((id) => CASE_SPECS[id]).filter(Boolean),
    frames: FRAMES, warmup: WARMUP, maskKind: MASK_KIND, roi: ROI,
    flipThresh: FLIP_THRESH, camCfg: CAM_CFG, wantContact: WANT_CONTACT, cropXY: CROP_XY,
    hideRainStreaks: HIDE_RAIN_STREAKS,
  });

  // Save optional contact sheets & preview PNGs, then strip base64 blobs from JSON
  if (WANT_CONTACT) {
    if (tierOut.preview1xB64) {
      const raw = Buffer.from(tierOut.preview1xB64, 'base64');
      fs.writeFileSync(path.join(OUT, `${LABEL}_${tier}_preview1x.png`), encodePNG(raw, W, H));
    }
    if (tierOut.previewRefB64) {
      const raw = Buffer.from(tierOut.previewRefB64, 'base64');
      fs.writeFileSync(path.join(OUT, `${LABEL}_${tier}_preview${SCALE_REF}x.png`), encodePNG(raw, W, H));
    }
    for (const cid of Object.keys(tierOut.results)) {
      const r = tierOut.results[cid];
      if (r.cropFramesB64 && r.cropFramesB64.length) {
        const sheet = buildContactSheet(r.cropFramesB64, 67, 67, 3, 200, 200);
        const fname = `${LABEL}_${tier}_case${cid}_contact60.png`;
        fs.writeFileSync(path.join(OUT, fname), encodePNG(sheet.rgba, sheet.w, sheet.h));
        r.contactSheet = fname;
      }
      delete r.cropFramesB64;
    }
  } else {
    for (const cid of Object.keys(tierOut.results)) delete tierOut.results[cid].cropFramesB64;
  }
  delete tierOut.preview1xB64;
  delete tierOut.previewRefB64;

  const elapsedMs = Date.now() - t0;
  await page.close();
  return { ...tierOut, elapsedMs, log };
}

const summary = {
  label: LABEL,
  circuit: CIRCUIT,
  s: START_S,
  size: [W, H],
  scaleRef: SCALE_REF,
  frames: FRAMES,
  mask: MASK_KIND,
  roi: ROI,
  flipThresh: FLIP_THRESH,
  cam: CAM_CFG,
  extra: EXTRA,
  tiers: {},
};

for (const tier of QUALITIES) {
  console.log(`\n[shimmer] ${LABEL} (${CIRCUIT} s=${START_S}) tier=${tier} mask=${MASK_KIND} ${W}x${H} vs ${SCALE_REF}x...`);
  const tRes = await runTier(tier);
  summary.tiers[tier] = tRes;
  console.log(`  buf1x=${tRes.buf1x.join('x')} bufRef=${tRes.bufRef.join('x')} elapsed=${(tRes.elapsedMs / 1000).toFixed(1)}s errors=${tRes.log.length}`);
  for (const cid of CASES) {
    const r = tRes.results[cid];
    if (!r) continue;
    console.log(
      `  Case ${cid} (${r.label.padEnd(12)}): ratio=${r.flickerRatio.toFixed(3)}  ` +
      `dY_game=${r.gameMeanDelta.toFixed(5)}  dY_ref=${r.refMeanDelta.toFixed(5)}  ` +
      `flips=${r.totalFlips} (${r.flipsPerFrame}/f, uniq=${r.uniqueFlipPixels})  ` +
      `mask=${r.avgMaskPixels}px (${(r.maskFraction * 100).toFixed(1)}%)`
    );
  }
  if (tRes.log.length) {
    for (const l of tRes.log.slice(0, 10)) console.log('  LOG:', l);
  }
}

const outJson = path.join(OUT, `${LABEL}_shimmer.json`);
fs.writeFileSync(outJson, JSON.stringify(summary, null, 2));
console.log(`\n[shimmer] wrote ${outJson}`);

await browser.close();
server.close();
