// Update 10 logo checks (fm_asset_curator). Node only, no browser: node tests/fm_asset_curator-u10.mjs
// The Gucci Racing logo ('alpine-gucci') and its interlocking G ('alpine-gucci-mark') are in all six team logo tables,
// every file is on disk with a 1024 px square transparent PNG twin, each file is one flat colour, the eleven team ids
// are untouched, and the credits say plainly that the artwork is a recreation and name its official sources.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import * as A from '../js/data/assets.js';
import { BRAND_LOGO, brandLogo } from '../js/data/brand-assets.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TEAMS = ['mclaren', 'ferrari', 'redbull', 'mercedes', 'astonmartin', 'williams', 'audi', 'alpine', 'haas', 'racingbulls', 'cadillac'];
const KEYS = ['alpine-gucci', 'alpine-gucci-mark'];
const GOLD = '#C8A064';
const TABLES = {
  TEAM_LOGO: ['', 'svg', GOLD], TEAM_LOGO_LIGHT: ['-color', 'svg', GOLD], TEAM_LOGO_WHITE: ['-white', 'svg', '#ffffff'],
  TEAM_LOGO_PNG: ['', 'png', GOLD], TEAM_LOGO_LIGHT_PNG: ['-color', 'png', GOLD], TEAM_LOGO_WHITE_PNG: ['-white', 'png', '#ffffff'],
};
// ink box of the artwork inside the square, as a share of the side: [width, height]
const BOX = { 'alpine-gucci': [1, 1 / 1.1522], 'alpine-gucci-mark': [1, 1 / 1.4208] };

let pass = 0; const fails = [];
const ok = (cond, msg) => { if (cond) pass++; else fails.push(msg); };
const abs = (p) => path.join(ROOT, p.replace(/^\.\//, ''));
const hex = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));

// Small PNG reader (8 bit, colour types 0, 2, 3, 4, 6, no interlace) -> { w, h, rgba }
function readPng(file) {
  const b = fs.readFileSync(file); let o = 8; const idat = []; let ihdr = null, plte = null, trns = null;
  while (o < b.length) {
    const len = b.readUInt32BE(o), type = b.toString('ascii', o + 4, o + 8), data = b.subarray(o + 8, o + 8 + len); o += 12 + len;
    if (type === 'IHDR') ihdr = { w: data.readUInt32BE(0), h: data.readUInt32BE(4), depth: data[8], ct: data[9], lace: data[12] };
    else if (type === 'PLTE') plte = data; else if (type === 'tRNS') trns = data; else if (type === 'IDAT') idat.push(data);
  }
  const { w, h, depth, ct, lace } = ihdr;
  if (lace || ![1, 2, 4, 8].includes(depth) || (depth < 8 && ct !== 3 && ct !== 0)) throw new Error('unsupported PNG ' + JSON.stringify(ihdr));
  const ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[ct], bpp = Math.max(1, (ch * depth) >> 3), stride = Math.ceil((w * ch * depth) / 8);
  const raw = zlib.inflateSync(Buffer.concat(idat)), px = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], row = y * stride, src = y * (stride + 1) + 1;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? px[row + x - bpp] : 0, u = y ? px[row - stride + x] : 0, c = y && x >= bpp ? px[row - stride + x - bpp] : 0;
      let v = raw[src + x];
      if (f === 1) v += a; else if (f === 2) v += u; else if (f === 3) v += (a + u) >> 1;
      else if (f === 4) { const p = a + u - c, pa = Math.abs(p - a), pb = Math.abs(p - u), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? u : c; }
      px[row + x] = v & 255;
    }
  }
  const rgba = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4; let r, g, bl, al = 255;
    if (ct === 3 || (ct === 0 && depth < 8)) {
      const bit = x * depth, byte = px[y * stride + (bit >> 3)], idx = (byte >> (8 - depth - (bit & 7))) & ((1 << depth) - 1);
      if (ct === 3) { r = plte[idx * 3]; g = plte[idx * 3 + 1]; bl = plte[idx * 3 + 2]; al = trns && idx < trns.length ? trns[idx] : 255; }
      else { r = g = bl = Math.round((idx * 255) / ((1 << depth) - 1)); }
    } else {
      const p = y * stride + x * ch;
      if (ct === 0) { r = g = bl = px[p]; } else if (ct === 4) { r = g = bl = px[p]; al = px[p + 1]; }
      else { r = px[p]; g = px[p + 1]; bl = px[p + 2]; if (ct === 6) al = px[p + 3]; }
    }
    rgba[i] = r; rgba[i + 1] = g; rgba[i + 2] = bl; rgba[i + 3] = al;
  }
  return { w, h, rgba };
}

// 1. Both keys in all six tables, pointing at the expected file, which exists.
for (const [t, [suf, ext, ink]] of Object.entries(TABLES)) {
  ok(A[t] && typeof A[t] === 'object', `${t}: export missing`);
  if (!A[t]) continue;
  ok(Object.keys(A[t]).length === TEAMS.length + KEYS.length, `${t}: ${Object.keys(A[t]).length} keys, expected ${TEAMS.length + KEYS.length}`);
  for (const id of TEAMS) {                       // the eleven teams keep their own files
    ok(A[t][id] === `./assets/logos/teams/${id}${suf}.${ext}`, `${t}.${id}: changed to ${A[t][id]}`);
    ok(fs.existsSync(abs(A[t][id] || 'x')), `${t}.${id}: file missing`);
  }
  for (const k of KEYS) {
    const p = A[t][k];
    ok(p === `./assets/logos/teams/${k}${suf}.${ext}`, `${t}.${k}: is ${p}`);
    if (!p || !fs.existsSync(abs(p))) { ok(false, `${t}.${k}: file missing (${p})`); continue; }
    if (ext === 'svg') {
      const s = fs.readFileSync(abs(p), 'utf8');
      ok(!/<image\b|<text\b|<script\b|<foreignObject\b|href=|<style\b|gradient|filter|stroke/i.test(s), `${t}.${k}: SVG has something other than one filled path`);
      ok((s.match(/<path\b/g) || []).length === 1, `${t}.${k}: not a single path`);
      ok(/viewBox="0 0 1000 1000"/.test(s), `${t}.${k}: viewBox is not the 1000 unit square`);
      const fills = [...s.matchAll(/fill="([^"]+)"/g)].map((m) => m[1].toLowerCase());
      ok(fills.length === 1 && fills[0] === ink.toLowerCase(), `${t}.${k}: fill ${fills.join(',')} is not ${ink}`);
      ok(!/NaN|Infinity/.test(s), `${t}.${k}: bad number in path`);
      ok(A.pngFor(p) === p.replace(/\.svg$/, '.png') && fs.existsSync(abs(A.pngFor(p))), `${t}.${k}: pngFor() twin missing`);
    } else {
      const { w, h, rgba } = readPng(abs(p));
      ok(w === 1024 && h === 1024, `${t}.${k}: PNG is ${w}x${h}, not 1024 square`);
      ok(fs.statSync(abs(p)).size <= 200000, `${t}.${k}: PNG over the 200 KB budget`);
      const want = hex(ink); let x0 = w, x1 = -1, y0 = h, y1 = -1, solid = 0, clear = 0, off = 0;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4, a = rgba[i + 3];
        if (a === 0) { clear++; continue; }
        if (a > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
        if (a === 255) solid++;
        if (Math.abs(rgba[i] - want[0]) > 2 || Math.abs(rgba[i + 1] - want[1]) > 2 || Math.abs(rgba[i + 2] - want[2]) > 2) off++;
      }
      ok(clear > 0.3 * w * h, `${t}.${k}: background is not transparent (${clear} clear pixels)`);
      ok(rgba[3] === 0 && rgba[(w * h - 1) * 4 + 3] === 0 && rgba[(w * (h >> 1) + (w >> 1)) * 4 + 3] === 0, `${t}.${k}: corners or the centre gap are not transparent`);
      ok(solid > 0.15 * w * h, `${t}.${k}: too little solid ink (${solid})`);
      ok(off === 0, `${t}.${k}: ${off} pixels are not the flat ${ink}`);
      const [bw, bh] = BOX[k], iw = (x1 - x0 + 1) / w, ih = (y1 - y0 + 1) / h;
      ok(Math.abs(iw - bw) < 0.004 && Math.abs(ih - bh) < 0.006, `${t}.${k}: ink box ${iw.toFixed(3)} x ${ih.toFixed(3)}, expected ${bw.toFixed(3)} x ${bh.toFixed(3)}`);
      ok(Math.abs((x0 + x1 + 1) / 2 - w / 2) <= 1 && Math.abs((y0 + y1 + 1) / 2 - h / 2) <= 1.5, `${t}.${k}: artwork is not centred (${x0},${y0})-(${x1},${y1})`);
      // left and right halves mirror each other in the interlocking G (the top 60 percent of the ink box holds only the G)
      let asym = 0; for (let y = y0; y < y0 + Math.round(0.6 * (y1 - y0)); y += 3) for (let x = 0; x < w / 2; x += 3) if (Math.abs(rgba[(y * w + x) * 4 + 3] - rgba[(y * w + (w - 1 - x)) * 4 + 3]) > 96) asym++;
      ok(asym <= 12, `${t}.${k}: the G is not mirror symmetric (${asym} samples differ)`);
    }
  }
}
// 2. The gold and the white files are the same geometry; the mark is the lockup's G.
for (const k of KEYS) {
  const d = (f) => (/ d="([^"]+)"/.exec(fs.readFileSync(abs(`./assets/logos/teams/${f}.svg`), 'utf8')) || [])[1];
  ok(!!d(k) && d(k) === d(`${k}-color`) && d(k) === d(`${k}-white`), `${k}: gold and white files differ in geometry`);
}
{
  const a = readPng(abs('./assets/logos/teams/alpine-gucci-white.png')), m = readPng(abs('./assets/logos/teams/alpine-gucci-mark-white.png'));
  const top = (p) => { for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w; x++) if (p.rgba[(y * p.w + x) * 4 + 3] > 8) return y; return -1; };
  const ta = top(a), tm = top(m); let diff = 0, n = 0;
  for (let y = 0; y < 722; y += 2) for (let x = 0; x < 1024; x += 2) { n++; if (Math.abs(a.rgba[((ta + y) * 1024 + x) * 4 + 3] - m.rgba[((tm + y) * 1024 + x) * 4 + 3]) > 96) diff++; }
  ok(diff / n < 0.002, `mark is not the same G as in the lockup (${diff} of ${n} samples differ)`);
}
// 3. No team id was added or lost, and no twelfth team crept in (section E of update 10 was withdrawn).
ok(!('team12' in A.TEAM_LOGO) && !Object.keys(A).some((k) => /team12|unknownTeam/i.test(k)), 'a twelfth team entry or helper exists');
// 4. Credits: recreation stated, official sources named.
const credits = fs.readFileSync(path.join(ROOT, 'assets/CREDITS.md'), 'utf8');
for (const needle of ['alpine-gucci', 'alpine-gucci-mark', 'a recreation, not an official file', 'https://tsdr.uspto.gov/img/99851482/large', 'https://tsdr.uspto.gov/img/99851477/large',
  'https://x.com/gucci/status/2059640651856454003', 'https://www.alpinef1.com/news/gucci-enters-formula-one-with-alpine-becoming-its-title-partner', 'Guccio Gucci S.p.A.', 'dev/fm_asset_curator-gucci-racing.py'])
  ok(credits.includes(needle), `CREDITS.md: missing "${needle}"`);
ok(fs.existsSync(path.join(ROOT, 'dev/fm_asset_curator-gucci-racing.py')), 'builder script missing');
// 5. The Gucci sponsor wordmark still resolves to a single colour white file on dark paint and its official colour on light.
{
  const e = BRAND_LOGO.gucci;
  ok(!!e && e.onDark === 'white' && fs.existsSync(abs(e.white)) && fs.existsSync(abs(e.color)), 'gucci sponsor entry or files missing');
  const dark = brandLogo('gucci', '#0A0A0C'), light = brandLogo('gucci', '#ffffff');
  ok(dark && /gucci-white\.svg$/.test(dark.src || dark.url || dark.path || String(dark)), `gucci on black resolves to ${JSON.stringify(dark)}`);
  ok(light && /gucci(-black)?\.svg$/.test(light.src || light.url || light.path || String(light)), `gucci on white resolves to ${JSON.stringify(light)}`);
}
// 6. No user facing punctuation we avoid, in the files this update added.
for (const f of ['assets/logos/teams/alpine-gucci.svg', 'assets/logos/teams/alpine-gucci-mark.svg']) ok(!/[\u2014!]/.test(fs.readFileSync(path.join(ROOT, f), 'utf8')), `${f}: em dash or exclamation point`);

console.log(`${pass} passed, ${fails.length} failed`);
for (const f of fails) console.log('FAIL', f);
process.exit(fails.length ? 1 : 0);
