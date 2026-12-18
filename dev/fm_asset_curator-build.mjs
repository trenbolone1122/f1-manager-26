// Logo pipeline for F1 Manager 26. Owner: fm_asset_curator.
// Reads raw official artwork from dev/fm_asset_curator-src/<id>.svg (+ optional <id>-reversed.svg, <id>-mark.svg, <id>-mark-white.svg),
// tight-crops it, writes the colour file plus single-colour white and black variants and 1024 px PNG twins into
// assets/logos/sponsors/, and records measurements in dev/fm_asset_curator-manifest.json.
// Nothing is redrawn: geometry is untouched, only the root viewBox (crop) and paint colours (mono variants) change.
// Run: node dev/fm_asset_curator-build.mjs [id ...]     (no ids = every source file)
// Needs svgo and @resvg/resvg-js (npm i in /tmp/fmac).
// Full pipeline, always in small batches (8 ids or fewer per build call, the full build needs several GB of memory):
//   build (ids)  ->  python3 dev/fm_asset_curator-raster.py  ->  python3 dev/fm_asset_curator-optimize.py --only <ids>
//   ->  node dev/fm_asset_curator-gen.mjs  ->  node dev/fm_asset_curator-verify.mjs (fails when a PNG is over the size budget)
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire('/tmp/fmac/');
const { optimize } = require('svgo');
const { Resvg } = require('@resvg/resvg-js');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'dev/fm_asset_curator-src');
const OUT = path.join(ROOT, 'assets/logos/sponsors');
const MANIFEST = path.join(ROOT, 'dev/fm_asset_curator-manifest.json');
const OVERRIDES = path.join(ROOT, 'dev/fm_asset_curator-overrides.json');

const WHITE = '#ffffff';
const BLACK = '#111111';
const DARK_SURFACE = [21, 21, 30];
const LIGHT_SURFACE = [255, 255, 255];

// ---------- colour helpers ----------
const hex2 = (n) => n.toString(16).padStart(2, '0');
const toHex = (c) => '#' + hex2(c[0]) + hex2(c[1]) + hex2(c[2]);
function parseColor(v) {
  if (v == null) return null;
  v = String(v).trim().toLowerCase();
  let m;
  if ((m = /^#([0-9a-f]{3,8})$/.exec(v))) {
    const h = m[1];
    if (h.length === 3 || h.length === 4) return [0, 1, 2].map((i) => parseInt(h[i] + h[i], 16));
    if (h.length === 6 || h.length === 8) return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
    return null;
  }
  if ((m = /^rgba?\(([^)]+)\)$/.exec(v))) {
    const p = m[1].split(/[\s,\/]+/).filter(Boolean);
    if (p.length >= 3) return p.slice(0, 3).map((s) => (s.endsWith('%') ? Math.round(parseFloat(s) * 2.55) : Math.round(parseFloat(s))));
  }
  if (v === 'black' || v === 'currentcolor') return [0, 0, 0];
  if (v === 'white') return [255, 255, 255];
  return null;
}
const lin = (u) => { u /= 255; return u <= 0.04045 ? u / 12.92 : Math.pow((u + 0.055) / 1.055, 2.4); };
const lum = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
const Lstar = (c) => { const y = lum(c); return y <= 0.008856 ? 903.3 * y : 116 * Math.cbrt(y) - 16; };
const contrast = (a, b) => { const la = lum(a), lb = lum(b); return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05); };
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const sat = (c) => { const mx = Math.max(...c), mn = Math.min(...c); return mx === 0 ? 0 : (mx - mn) / mx; };

// ---------- svg helpers ----------
const NORM_PLUGINS = [
  'removeDoctype', 'removeXMLProcInst', 'removeComments', 'removeMetadata', 'removeEditorsNSData', 'removeTitle', 'removeDesc',
  'cleanupAttrs', 'mergeStyles',
  { name: 'inlineStyles', params: { onlyMatchedOnce: false, removeMatchedSelectors: true } },
  { name: 'convertStyleToAttrs' },
  { name: 'convertColors', params: { names2hex: true, rgb2hex: true, shorthex: false, shortname: false } },
  'removeUselessDefs',
];
const svgEl = (root) => root.children.find((n) => n.type === 'element' && n.name === 'svg');
function runPlugin(svg, fn, extra = []) {
  return optimize(svg, { multipass: false, js2svg: { pretty: false }, plugins: [...extra, { name: 'fmCustom', fn }] }).data;
}
function readRoot(svg) {
  let info = null;
  runPlugin(svg, () => ({ root: { enter(root) {
    const el = svgEl(root); const a = el.attributes;
    const num = (s) => (s == null ? NaN : parseFloat(s));
    let vb = a.viewBox ? a.viewBox.trim().split(/[\s,]+/).map(Number) : null;
    const units = /[a-z%]/i.test(String(a.width || '').replace(/px$/, '')) || /[a-z%]/i.test(String(a.height || '').replace(/px$/, ''));
    if (!vb || vb.length !== 4 || vb.some((n) => !isFinite(n))) vb = [0, 0, num(a.width), num(a.height)];
    info = { vb, units: units && !a.viewBox, hasText: false, hasImage: false, hasFilter: false };
  } }, element: { enter(node) {
    if (node.name === 'text' || node.name === 'tspan') info.hasText = true;
    if (node.name === 'image') info.hasImage = true;
    if (node.name === 'filter') info.hasFilter = true;
  } } }));
  return info;
}
function setRoot(svg, vb, w, h) {
  return runPlugin(svg, () => ({ root: { enter(root) {
    const a = svgEl(root).attributes;
    for (const k of ['x', 'y', 'preserveAspectRatio', 'enable-background', 'xml:space', 'version', 'id', 'style', 'class']) delete a[k];
    a.viewBox = vb.map((n) => +n.toFixed(4)).join(' ');
    a.width = String(w); a.height = String(h);
  } } }));
}
function render(svg, longSide) {
  const info = readRoot(svg);
  const [, , w, h] = info.vb;
  const fit = w >= h ? { mode: 'width', value: Math.round(longSide) } : { mode: 'height', value: Math.round(longSide) };
  const r = new Resvg(svg, { fitTo: fit, font: { loadSystemFonts: false } });
  const img = r.render();
  return { w: img.width, h: img.height, px: img.pixels, png: () => img.asPng() };
}
function alphaBox(img, thr = 10) {
  let x0 = img.w, y0 = img.h, x1 = -1, y1 = -1;
  for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) {
    if (img.px[(y * img.w + x) * 4 + 3] > thr) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  return x1 < 0 ? null : { x0, y0, x1: x1 + 1, y1: y1 + 1 };
}

// ---------- colour analysis ----------
function analyse(img) {
  const { w, h, px } = img; const N = w * h;
  const exact = new Map(); let opaque = 0, soft = 0;
  for (let i = 0; i < N; i++) {
    const a = px[i * 4 + 3];
    if (a >= 250) { opaque++; const k = (px[i * 4] << 16) | (px[i * 4 + 1] << 8) | px[i * 4 + 2]; exact.set(k, (exact.get(k) || 0) + 1); }
    else if (a > 24) soft++;
  }
  const rgb = (k) => [(k >> 16) & 255, (k >> 8) & 255, k & 255];
  // Greedy clustering of exact colours, most common first.
  const sorted = [...exact.entries()].sort((a, b) => b[1] - a[1]);
  const clusters = [];
  for (const [k, n] of sorted) {
    const c = rgb(k);
    let hit = null;
    for (const cl of clusters) if (dist(cl.rgb, c) < 40) { hit = cl; break; }
    if (hit) hit.n += n; else if (clusters.length < 24) clusters.push({ rgb: c, n });
  }
  const sig = clusters.filter((c) => c.n / Math.max(1, opaque) >= 0.006);
  const label = new Int16Array(N).fill(-2);
  for (let i = 0; i < N; i++) {
    const a = px[i * 4 + 3];
    if (a < 40) { label[i] = -1; continue; }
    if (a < 250) continue;
    const c = [px[i * 4], px[i * 4 + 1], px[i * 4 + 2]];
    for (let j = 0; j < sig.length; j++) if (dist(sig[j].rgb, c) < 40) { label[i] = j; break; }
  }
  sig.forEach((c) => { c.T = 0; c.adj = new Array(sig.length).fill(0); });
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const L = label[y * w + x]; if (L < 0) continue;
    for (const [dx, dy] of dirs) {
      for (let s = 1; s <= 4; s++) {
        const xx = x + dx * s, yy = y + dy * s;
        const M = xx < 0 || yy < 0 || xx >= w || yy >= h ? -1 : label[yy * w + xx];
        if (M === L) break;
        if (M === -2) continue;
        if (M === -1) sig[L].T++; else sig[L].adj[M]++;
        break;
      }
    }
  }
  // Corner coverage: is the artwork a filled box.
  const cornerOpaque = [[1, 1], [w - 2, 1], [1, h - 2], [w - 2, h - 2]].filter(([x, y]) => px[(y * w + x) * 4 + 3] >= 250).length;
  return { sig, opaque, soft, fill: opaque / N, cornerOpaque };
}
function classify(an, ov = {}) {
  const { sig } = an;
  sig.forEach((c) => { c.L = Lstar(c.rgb); c.area = c.n / Math.max(1, an.opaque); c.O = c.adj.reduce((a, b) => a + b, 0); c.outer = c.T / Math.max(1, c.T + c.O) >= 0.2; c.cls = null; });
  if (!sig.length) return { mode: 'flat' };
  let outer = sig.filter((c) => c.outer);
  if (!outer.length) { const top = [...sig].sort((a, b) => b.T - a.T)[0]; top.outer = true; outer = [top]; }
  outer.forEach((c) => { c.cls = 'ink'; });
  const Li = outer.reduce((s, c) => s + c.L * c.n, 0) / outer.reduce((s, c) => s + c.n, 0);
  const inner = sig.filter((c) => !c.outer);
  const maxDiff = Math.max(0, ...inner.map((c) => Math.abs(c.L - Li)));
  for (const c of inner) {
    const d = Math.abs(c.L - Li);
    c.cls = maxDiff >= 30 && d >= Math.max(30, 0.55 * maxDiff) ? 'knock' : 'ink';
  }
  // Manual overrides: lists of hex colours forced to ink or knock.
  const force = (list, cls) => (list || []).forEach((hx) => { const p = parseColor(hx); let best = null, bd = 1e9; for (const c of sig) { const d = dist(c.rgb, p); if (d < bd) { bd = d; best = c; } } if (best) best.cls = cls; });
  force(ov.ink, 'ink'); force(ov.knock, 'knock');
  let mode = sig.some((c) => c.cls === 'knock') ? 'knock' : 'flat';
  if (ov.mode === 'flat') { sig.forEach((c) => { c.cls = 'ink'; }); mode = 'flat'; }
  // Flag ink colours that touch each other with strong contrast: a flat mono version merges them.
  let merge = false;
  const inks = sig.filter((c) => c.cls === 'ink');
  for (const a of inks) for (const b of inks) {
    if (a === b) continue; const j = sig.indexOf(b);
    if (a.adj[j] / Math.max(1, a.T + a.O) > 0.12 && Math.abs(a.L - b.L) > 22) merge = true;
  }
  return { mode, merge };
}

// ---------- mono variants ----------
const PAINT_ATTRS = ['fill', 'stroke', 'stop-color', 'flood-color', 'color'];
const PAINT_RE = /(^|[;{\s])(fill|stroke|stop-color|flood-color|color)\s*:\s*([^;}]+)/g;
function mono(svg, an, mode, target, vb) {
  const INK = mode === 'knock' ? '#ffffff' : target;
  const KNOCK = '#000000';
  const clsOf = (c) => {
    if (mode !== 'knock') return 'ink';
    let best = null, bd = 1e9;
    for (const s of an.sig) { const d = dist(s.rgb, c); if (d < bd) { bd = d; best = s; } }
    return best ? best.cls : 'ink';
  };
  const map = (v) => {
    const t = String(v).trim();
    if (/^(none|transparent|inherit|context-fill|context-stroke)$/i.test(t) || /^url\(/i.test(t)) return t;
    const c = parseColor(t) || [0, 0, 0];
    return clsOf(c) === 'knock' ? KNOCK : INK;
  };
  return runPlugin(svg, () => {
    let maskDepth = 0;
    return {
      element: {
        enter(node) {
          if (node.name === 'mask') { maskDepth++; return; }
          if (maskDepth) return;
          const a = node.attributes;
          for (const k of PAINT_ATTRS) if (a[k] != null) a[k] = map(a[k]);
          if (a.style) a.style = a.style.replace(PAINT_RE, (m, pre, prop, val) => `${pre}${prop}:${map(val)}`);
          if (node.name === 'style') for (const ch of node.children) if (ch.value) ch.value = ch.value.replace(PAINT_RE, (m, pre, prop, val) => `${pre}${prop}:${map(val)}`);
          if (node.name === 'stop' && a['stop-color'] == null && !/stop-color/.test(a.style || '')) a['stop-color'] = map('#000000');
          if (node.name === 'svg' && a.fill == null) a.fill = map('#000000');
        },
        exit(node) { if (node.name === 'mask') maskDepth--; },
      },
      root: {
        exit(root) {
          if (mode !== 'knock') return;
          const el = svgEl(root);
          const [x, y, w, h] = vb;
          const box = { x: String(x), y: String(y), width: String(w), height: String(h) };
          const g = { type: 'element', name: 'g', attributes: {}, children: el.children };
          const mask = { type: 'element', name: 'mask', attributes: { id: 'fmk', maskUnits: 'userSpaceOnUse', ...box }, children: [g] };
          const defs = { type: 'element', name: 'defs', attributes: {}, children: [mask] };
          const rect = { type: 'element', name: 'rect', attributes: { ...box, fill: target, stroke: 'none', mask: 'url(#fmk)' }, children: [] };
          el.children = [defs, rect];
        },
      },
    };
  });
}
// Reversed colour variant for dark surfaces: only the dark paints (those that vanish on a dark car) switch to white.
function reverseDark(svg, an, isDark) {
  const map = (v) => {
    const t = String(v).trim();
    if (/^(none|transparent|inherit|context-fill|context-stroke)$/i.test(t) || /^url\(/i.test(t)) return t;
    const c = parseColor(t) || [0, 0, 0];
    let best = null, bd = 1e9;
    for (const s of an.sig) { const d = dist(s.rgb, c); if (d < bd) { bd = d; best = s; } }
    return best && isDark(best) && bd < 60 ? '#ffffff' : t;
  };
  return runPlugin(svg, () => ({ element: { enter(node) {
    const a = node.attributes;
    for (const k of PAINT_ATTRS) if (a[k] != null) a[k] = map(a[k]);
    if (a.style) a.style = a.style.replace(PAINT_RE, (m, pre, prop, val) => `${pre}${prop}:${map(val)}`);
    if (node.name === 'svg' && a.fill == null) a.fill = map('#000000');
  } } }));
}
function checkMono(svg, target) {
  const img = render(svg, 320); const t = parseColor(target);
  let bad = 0, n = 0, cov = 0;
  for (let i = 0; i < img.w * img.h; i++) {
    const a = img.px[i * 4 + 3]; if (a < 8) continue; n++; cov += a / 255;
    for (let k = 0; k < 3; k++) if (Math.abs(img.px[i * 4 + k] - Math.round(t[k] * a / 255)) > 6) { bad++; break; }
  }
  return { bad: n ? bad / n : 1, cov: cov / (img.w * img.h) };
}

// ---------- main ----------
function size512(vb) {
  const [, , w, h] = vb;
  return w >= h ? [512, +(512 * h / w).toFixed(2)] : [+(512 * w / h).toFixed(2), 512];
}
function crop(norm, info) {
  const [x, y, w, h] = info.vb;
  const svg1 = setRoot(norm, info.vb, w, h);
  const img = render(svg1, 1600);
  const z = img.w / w;
  const b = alphaBox(img);
  if (!b) throw new Error('empty render');
  const vb = [x + b.x0 / z, y + b.y0 / z, (b.x1 - b.x0) / z, (b.y1 - b.y0) / z];
  const pad = { l: b.x0 / img.w, t: b.y0 / img.h, r: 1 - b.x1 / img.w, b: 1 - b.y1 / img.h };
  return { vb, pad };
}
export function build(id, overrides = {}) {
  const ov = overrides[id] || {};
  const raw = fs.readFileSync(path.join(SRC, id + '.svg'), 'utf8');
  const flags = [];
  let norm = optimize(raw, { multipass: false, js2svg: { pretty: false }, plugins: NORM_PLUGINS }).data;
  const info = readRoot(norm);
  if (info.hasText) flags.push('text');
  if (info.hasImage) flags.push('image');
  if (info.hasFilter) flags.push('filter');
  if (info.units) flags.push('units');
  if (!info.vb.every(isFinite) || info.vb[2] <= 0 || info.vb[3] <= 0) throw new Error('no usable viewBox');
  const { vb, pad } = crop(norm, info);
  if (Math.max(pad.l, pad.t, pad.r, pad.b) > 0.02) flags.push('was-padded');
  const [W, H] = size512(vb);
  const color = setRoot(norm, vb, W, H);
  const an = analyse(render(color, 700));
  const { mode, merge } = classify(an, ov);
  if (merge) flags.push('merge');
  if (an.cornerOpaque >= 3) flags.push(an.sig.find((c) => c.outer && c.L > 93) ? 'boxed-white' : 'box');
  if (an.soft / Math.max(1, an.opaque) > 0.35) flags.push('soft');
  // Optional <id>-mono.svg: same geometry with cut-outs prepared by hand, used only for the single-colour versions.
  let white, black;
  const monoPath = path.join(SRC, id + '-mono.svg');
  if (fs.existsSync(monoPath)) {
    const mn0 = optimize(fs.readFileSync(monoPath, 'utf8'), { multipass: false, js2svg: { pretty: false }, plugins: NORM_PLUGINS }).data;
    // Same root viewBox as the colour file: hand-prepared cut-outs. Different viewBox: an official flat edition of the same logo
    // (BMW), cropped on its own; <id>-mono in the overrides then says which paints are ink and which are cut out.
    const mi0 = readRoot(mn0); const sameM = mi0.vb.every((n, i) => Math.abs(n - info.vb[i]) < 1e-3);
    const mvb0 = sameM ? vb : crop(mn0, mi0).vb; const [mW, mH] = sameM ? [W, H] : size512(mvb0);
    const msvg = setRoot(mn0, mvb0, mW, mH); const man0 = analyse(render(msvg, 700));
    const mov = overrides[id + '-mono']; const mmode = mov ? classify(man0, mov).mode : 'flat';
    white = mono(msvg, man0, mmode, WHITE, mvb0); black = mono(msvg, man0, mmode, BLACK, mvb0);
    flags.push('mono-source');
  } else {
    white = mono(color, an, mode, WHITE, vb);
    black = mono(color, an, mode, BLACK, vb);
  }
  const cw = checkMono(white, WHITE), cb = checkMono(black, BLACK);
  if (cw.bad > 0.01 || cb.bad > 0.01) flags.push('mono-impure');
  const cc = checkMono(color, '#000000');
  if (cw.cov < cc.cov * 0.3) flags.push('mono-thin');
  const files = { color: `${id}.svg`, white: `${id}-white.svg`, black: `${id}-black.svg` };
  const write = (name, svg) => { fs.writeFileSync(path.join(OUT, name), svg); fs.writeFileSync(path.join(OUT, name.replace(/\.svg$/, '.png')), render(svg, 1024).png()); };
  write(files.color, color); write(files.white, white); write(files.black, black);
  // Reversed colour variant (official or dark-paints-to-white twin with the same geometry).
  const revPath = path.join(SRC, id + '-reversed.svg');
  if (fs.existsSync(revPath)) {
    const rn = optimize(fs.readFileSync(revPath, 'utf8'), { multipass: false, js2svg: { pretty: false }, plugins: NORM_PLUGINS }).data;
    const ri = readRoot(rn);
    const same = ri.vb.every((n, i) => Math.abs(n - info.vb[i]) < 1e-3);
    const rvb = same ? vb : crop(rn, ri).vb;
    const [rw, rh] = size512(rvb);
    files.reversed = `${id}-reversed.svg`;
    write(files.reversed, setRoot(rn, rvb, rw, rh));
  }
  // Compact mark.
  let markAspect = null; let markOn = null;
  const markPath = path.join(SRC, id + '-mark.svg');
  if (fs.existsSync(markPath)) {
    const mn = optimize(fs.readFileSync(markPath, 'utf8'), { multipass: false, js2svg: { pretty: false }, plugins: NORM_PLUGINS }).data;
    const mi = readRoot(mn); const mvb = crop(mn, mi).vb; const [mw, mh] = size512(mvb);
    const mcol = setRoot(mn, mvb, mw, mh); const man = analyse(render(mcol, 500)); const mm = classify(man, overrides[id + '-mark'] || {});
    files.mark = `${id}-mark.svg`; files.markWhite = `${id}-mark-white.svg`; files.markBlack = `${id}-mark-black.svg`;
    // Optional <id>-mark-white.svg: the brand's own version of the mark for dark grounds, where that is a drawing of its own and
    // not the dark version repainted (Lamborghini: the lit areas of the bull stay light on black). Cropped on its own, paints kept.
    let mWhite = mono(mcol, man, mm.mode, WHITE, mvb);
    const markWhitePath = path.join(SRC, id + '-mark-white.svg');
    if (fs.existsSync(markWhitePath)) {
      const wn = optimize(fs.readFileSync(markWhitePath, 'utf8'), { multipass: false, js2svg: { pretty: false }, plugins: NORM_PLUGINS }).data;
      const wvb = crop(wn, readRoot(wn)).vb; const [ww, wh] = size512(wvb);
      mWhite = setRoot(wn, wvb, ww, wh);
    }
    write(files.mark, mcol); write(files.markWhite, mWhite); write(files.markBlack, mono(mcol, man, mm.mode, BLACK, mvb));
    markAspect = +(mvb[2] / mvb[3]).toFixed(4);
    // The mark can need a different variant from the full logo (a black emblem beside red lettering).
    const mInks = man.sig.filter((c) => c.cls === 'ink'); const mArea = mInks.reduce((s, c) => s + c.n, 0) || 1;
    const mBadge = mm.mode === 'knock';
    const mReads = (surface, min) => mInks.filter((c) => contrast(c.rgb, surface) >= min).reduce((s, c) => s + c.n, 0) / mArea;
    const mo = overrides[id + '-mark'] || {};
    markOn = { dark: mo.onDark || (mReads(DARK_SURFACE, mBadge ? 1.35 : 2.4) >= 0.8 ? 'color' : 'white'), light: mo.onLight || (mReads(LIGHT_SURFACE, mBadge ? 1.35 : 2.0) >= 0.8 ? 'color' : 'black') };
  }
  // Which variant reads on dark and on light.
  const inks = an.sig.filter((c) => c.cls === 'ink').sort((a, b) => b.n - a.n);
  const inkArea = inks.reduce((s, c) => s + c.n, 0) || 1;
  const reads = (surface, min) => inks.filter((c) => contrast(c.rgb, surface) >= min).reduce((s, c) => s + c.n, 0) / inkArea;
  // A knockout logo only counts as a self-contained badge (readable on any surface) when the cut-out lettering is a real share of it.
  const knockArea = an.sig.filter((c) => c.cls === 'knock').reduce((s, c) => s + c.n, 0);
  const badge = mode === 'knock' && knockArea / (knockArea + inkArea) >= 0.22;
  let onDark = (badge ? reads(DARK_SURFACE, 1.35) : reads(DARK_SURFACE, 2.4)) >= 0.8 ? 'color' : 'white';
  let onLight = (badge ? reads(LIGHT_SURFACE, 1.35) : reads(LIGHT_SURFACE, 2.0)) >= 0.8 ? 'color' : 'black';
  // No official reversed file: make one when the logo is dark lettering plus a colour that already reads on a dark car.
  if (!files.reversed && ov.reversed !== false) {
    const isDark = (c) => c.cls === 'ink' && contrast(c.rgb, DARK_SURFACE) < 2.4;
    const dark = inks.filter(isDark), live = inks.filter((c) => !isDark(c));
    const dShare = dark.reduce((s, c) => s + c.n, 0) / inkArea;
    const liveColour = live.filter((c) => sat(c.rgb) > 0.25).reduce((s, c) => s + c.n, 0) / inkArea;
    const touchesLight = dark.some((d) => an.sig.reduce((s, c, j) => s + (c !== d && c.L > 80 ? d.adj[j] : 0), 0) / Math.max(1, d.T + d.O) > 0.06);
    if ((ov.reversed === true) || (dShare >= 0.2 && dShare <= 0.94 && liveColour >= 0.05 && !touchesLight && !info.hasImage)) {
      const rev = reverseDark(color, an, isDark);
      files.reversed = `${id}-reversed.svg`;
      write(files.reversed, rev);
      flags.push('auto-reversed');
    }
  }
  if (files.reversed && ov.onDark == null) onDark = 'reversed';
  const monoSrc = inks.length <= 1 && !badge && an.sig.length <= 1;
  const entry = {
    id, files, aspect: +(vb[2] / vb[3]).toFixed(4), markAspect, mode, onDark, onLight,
    inks: inks.slice(0, 4).map((c) => [toHex(c.rgb), +(c.n / inkArea).toFixed(2)]),
    knocks: an.sig.filter((c) => c.cls === 'knock').map((c) => toHex(c.rgb)),
    single: monoSrc, badge, flags,
  };
  if (markOn) { entry.markOnDark = markOn.dark; entry.markOnLight = markOn.light; }
  for (const k of ['onDark', 'onLight', 'plate', 'keepColor']) if (ov[k] != null) entry[k] = ov[k];
  return entry;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const overrides = fs.existsSync(OVERRIDES) ? JSON.parse(fs.readFileSync(OVERRIDES, 'utf8')) : {};
  const manifest = fs.existsSync(MANIFEST) ? JSON.parse(fs.readFileSync(MANIFEST, 'utf8')) : {};
  let ids = process.argv.slice(2);
  if (!ids.length) ids = fs.readdirSync(SRC).filter((f) => f.endsWith('.svg') && !/-(reversed|mark|mono|mark-white)\.svg$/.test(f)).map((f) => f.slice(0, -4)).sort();
  for (const id of ids) {
    try {
      const e = build(id, overrides);
      manifest[id] = e;
      console.log(id.padEnd(22), e.mode.padEnd(5), String(e.aspect).padEnd(8), e.onDark.padEnd(8), e.onLight.padEnd(6), e.inks.map((i) => i[0]).join(','), e.knocks.length ? 'knock:' + e.knocks.join(',') : '', e.flags.join(' '));
    } catch (err) {
      console.log(id.padEnd(22), 'FAILED', err.message);
      delete manifest[id];
    }
  }
  const sorted = Object.fromEntries(Object.keys(manifest).sort().map((k) => [k, manifest[k]]));
  fs.writeFileSync(MANIFEST, JSON.stringify(sorted, null, 1));
}
