// Update 14b logo checks (fm_asset_curator). Node only, no browser: node tests/fm_asset_curator-u14.mjs
// Compact marks for teams named after an engine maker: Porsche (crest), Hyundai (slanted H), Lamborghini (bull) and Rivian
// (compass) each have a real mark in BRAND_LOGO that reads in a 3:2 badge box, every file is on disk with a PNG twin, the
// single-colour files are one flat colour, the Porsche crest is the official raster in full colour and never enlarged, the
// full logos of the four brands are byte for byte what they were, BYD (no emblem since 2022) has no mark, and the credits
// name the source of each mark. identityLogo() of js/livery-slots.js picks every one of them up for a badge.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as A from '../js/data/assets.js';
import { BRAND_LOGO, brandMark, brandLogo } from '../js/data/brand-assets.js';
import * as SL from '../js/livery-slots.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let REV = process.env.FM_BASE_REV || 'f3a7d36';
if (!process.env.FM_BASE_REV) {
  try { execFileSync('git', ['cat-file', '-e', REV + '^{commit}'], { cwd: ROOT, stdio: 'ignore' }); }
  catch {
    // The first imported build with the retry-aware asset loader. All four
    // marks already exist there, so this is a post-import regression check.
    REV = 'cc1b661';
    console.log('Historical f3a7d36 not present; comparing to the imported asset loader', REV);
  }
}
const NEW = ['porsche', 'hyundai', 'lamborghini', 'rivian'];
const BADGE_MAX_ASPECT = 4;                       // js/livery-slots.js: wider than this cannot be read in a badge box
const DIR = './assets/logos/sponsors/';

let pass = 0; const fails = [];
const ok = (cond, msg) => { if (cond) pass++; else fails.push(msg); };
const abs = (p) => path.join(ROOT, p.replace(/^\.\//, ''));
const twin = (p) => p.replace(/\.(svg|ui\.png)$/, '.png');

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

// ink box, share of opaque pixels that are one colour, and the mean colour of the opaque pixels
function stats(file) {
  const { w, h, rgba } = readPng(file);
  let x0 = w, y0 = h, x1 = -1, y1 = -1, n = 0, clear = 0; const sum = [0, 0, 0]; const cols = new Map();
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, a = rgba[i + 3];
    if (a === 0) clear++;
    if (a <= 10) continue;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    if (a >= 250) { n++; sum[0] += rgba[i]; sum[1] += rgba[i + 1]; sum[2] += rgba[i + 2]; const k = (rgba[i] << 16) | (rgba[i + 1] << 8) | rgba[i + 2]; cols.set(k, (cols.get(k) || 0) + 1); }
  }
  const top = [...cols.entries()].sort((a, b) => b[1] - a[1])[0] || [0, 0];
  return { w, h, box: [x0, y0, x1 - x0 + 1, y1 - y0 + 1], clear: clear / (w * h), flat: n ? top[1] / n : 0, topHex: '#' + top[0].toString(16).padStart(6, '0'), colours: cols.size, mean: sum.map((v) => Math.round(v / Math.max(1, n))), rgba };
}
// alpha of file a against alpha of file b (same size): share of pixels where one is ink and the other is not
function alphaDiff(a, b) {
  if (a.w !== b.w || a.h !== b.h) return 1;
  let d = 0; for (let i = 3; i < a.rgba.length; i += 4) if ((a.rgba[i] > 127) !== (b.rgba[i] > 127)) d++;
  return d / (a.w * a.h);
}

// 1. Every new mark: fields, files, twins, aspect.
for (const id of NEW) {
  const e = BRAND_LOGO[id];
  ok(!!e && !!e.mark && !!e.markWhite && !!e.markBlack, `${id}: mark, markWhite and markBlack are set`);
  if (!e || !e.mark) continue;
  ok(typeof e.markAspect === 'number' && e.markAspect > 0.5 && e.markAspect <= BADGE_MAX_ASPECT, `${id}: markAspect ${e.markAspect} reads in a badge box`);
  ok(e.markAspect < e.aspect, `${id}: the mark is more compact than the full logo (${e.markAspect} against ${e.aspect})`);
  ok(['color', 'white', 'black'].includes(e.markOnDark) && ['color', 'white', 'black'].includes(e.markOnLight), `${id}: markOnDark and markOnLight are set`);
  for (const k of ['mark', 'markWhite', 'markBlack']) {
    const p = e[k];
    ok(p.startsWith(DIR + id + '-mark') && /\.(svg|ui\.png)$/.test(p), `${id}.${k}: ${p} is a mark file of this brand`);
    ok(fs.existsSync(abs(p)) && fs.statSync(abs(p)).size > 300, `${id}.${k}: ${p} is on disk`);
    ok(fs.existsSync(abs(twin(p))), `${id}.${k}: PNG twin ${twin(p)} is on disk`);
    ok(A.pngFor(p) === twin(p), `${id}.${k}: pngFor() gives the twin`);
    if (!fs.existsSync(abs(twin(p)))) continue;
    const s = stats(abs(twin(p)));
    ok(Math.max(s.w, s.h) <= 1024 && fs.statSync(abs(twin(p))).size <= 200000, `${id}.${k}: twin inside the size budget (${s.w}x${s.h})`);
    ok(Math.abs(s.w / s.h - e.markAspect) < 0.02, `${id}.${k}: twin ${s.w}x${s.h} matches markAspect ${e.markAspect}`);
    ok(s.box[0] <= 2 && s.box[1] <= 2 && s.box[2] >= s.w - 4 && s.box[3] >= s.h - 4, `${id}.${k}: artwork fills the file, no empty margin (${s.box})`);
    ok(s.clear > 0.02, `${id}.${k}: transparent ground`);
    if (/\.svg$/.test(p)) {
      const svg = fs.readFileSync(abs(p), 'utf8');
      ok(Math.max(s.w, s.h) === 1024, `${id}.${k}: vector twin is 1024 px on the long side`);
      ok(/^<svg[^>]*viewBox=/.test(svg) && !/<image|<text|<script|<foreignObject|href=/.test(svg), `${id}.${k}: plain vector paths only`);
      const vb = /viewBox="([^"]+)"/.exec(svg)[1].split(/[ ,]+/).map(Number);
      ok(Math.abs(vb[2] / vb[3] - e.markAspect) < 0.01, `${id}.${k}: viewBox matches markAspect`);
    }
  }
}

// 2. Single-colour files are one flat colour: white is #ffffff, black is #111111.
for (const id of ['hyundai', 'lamborghini', 'rivian']) {
  const e = BRAND_LOGO[id]; if (!e || !e.mark) continue;
  const w = stats(abs(twin(e.markWhite))), b = stats(abs(twin(e.markBlack))), c = stats(abs(twin(e.mark)));
  ok(w.flat > 0.999 && w.topHex === '#ffffff', `${id}: white mark is flat white (${w.topHex}, ${w.flat.toFixed(4)})`);
  ok(b.flat > 0.999 && b.topHex === '#111111', `${id}: black mark is flat #111111 (${b.topHex}, ${b.flat.toFixed(4)})`);
  ok(alphaDiff(c, b) < 0.002, `${id}: the black mark is the colour mark, same shape`);
  if (id !== 'lamborghini') ok(alphaDiff(c, w) < 0.002, `${id}: the white mark is the colour mark, same shape`);
}
{ // Brand colours of the colour marks.
  const h = stats(abs(twin(BRAND_LOGO.hyundai.mark))), r = stats(abs(twin(BRAND_LOGO.rivian.mark))), l = stats(abs(twin(BRAND_LOGO.lamborghini.mark)));
  ok(h.topHex === '#003984' && h.flat > 0.99, `hyundai: the H is Hyundai blue (${h.topHex})`);
  ok(r.topHex === '#ffb100' && r.flat > 0.99, `rivian: the compass is Rivian yellow (${r.topHex})`);
  ok(l.topHex === '#000000' && l.flat > 0.99, `lamborghini: the bull is black (${l.topHex})`);
  ok(BRAND_LOGO.hyundai.markOnDark === 'white' && BRAND_LOGO.hyundai.markOnLight === 'color', 'hyundai: white on dark, blue on light');
  ok(BRAND_LOGO.rivian.markOnDark === 'color' && BRAND_LOGO.rivian.markOnLight === 'black', 'rivian: yellow on dark, black on light');
  ok(BRAND_LOGO.lamborghini.markOnDark === 'white' && BRAND_LOGO.lamborghini.markOnLight === 'color', 'lamborghini: white bull on dark, black bull on light');
}
{ // Lamborghini: the white bull is the brand's own drawing for dark grounds, not the black bull repainted.
  const e = BRAND_LOGO.lamborghini, w = stats(abs(twin(e.markWhite))), b = stats(abs(twin(e.markBlack)));
  const d = alphaDiff(w, b);
  ok(Math.abs(w.w - b.w) <= 2 && w.h === b.h, `lamborghini: both bulls have the same outline box (${w.w}x${w.h}, ${b.w}x${b.h})`);
  ok(w.w !== b.w || d > 0.05, `lamborghini: the white bull is its own drawing (${d.toFixed(3)} of the pixels differ)`);
  const src = path.join(ROOT, 'dev/fm_asset_curator-src');
  ok(fs.existsSync(path.join(src, 'lamborghini-mark.svg')) && fs.existsSync(path.join(src, 'lamborghini-mark-white.svg')), 'lamborghini: both official source files are kept');
  ok(/fill="white"/.test(fs.readFileSync(path.join(src, 'lamborghini-mark-white.svg'), 'utf8')) && /fill="black"/.test(fs.readFileSync(path.join(src, 'lamborghini-mark.svg'), 'utf8')), 'lamborghini: sources are the white and the black official files');
}

// 3. The Porsche crest: official raster, full colour everywhere, not enlarged.
{
  const e = BRAND_LOGO.porsche;
  ok(e.markKeepColor === true, 'porsche: markKeepColor');
  ok(e.mark === DIR + 'porsche-mark.ui.png' && e.markWhite === e.mark && e.markBlack === e.mark, 'porsche: every mark slot is the full-colour crest');
  ok(e.markOnDark === 'color' && e.markOnLight === 'color', 'porsche: colour on dark and on light');
  ok(!fs.existsSync(abs(DIR + 'porsche-mark-white.png')) && !fs.existsSync(abs(DIR + 'porsche-mark-black.png')), 'porsche: no single-colour crest file (a silhouette is not the crest)');
  const ui = stats(abs(e.mark)), tw = stats(abs(twin(e.mark)));
  ok(ui.w === 292 && ui.h === 390 && tw.w === 292 && tw.h === 390, `porsche: crest is 292x390, the size of the official file (${ui.w}x${ui.h}, ${tw.w}x${tw.h})`);
  ok(ui.colours > 100 && ui.flat < 0.5, `porsche: full colour (${ui.colours} colours)`);
  const srcFile = path.join(ROOT, 'dev/fm_asset_curator-src/porsche-mark.png');
  ok(fs.existsSync(srcFile), 'porsche: the official source file is kept');
  if (fs.existsSync(srcFile)) {
    const s = stats(srcFile); const [bx, by, bw, bh] = s.box;
    ok(bw === 292 && bh === 390, `porsche: source ink box is 292x390 (${bw}x${bh})`);
    let same = bw === ui.w && bh === ui.h;
    if (same) for (let y = 0; y < bh && same; y++) for (let x = 0; x < bw; x++) {
      const i = ((y + by) * s.w + x + bx) * 4, j = (y * ui.w + x) * 4;
      if (s.rgba[i + 3] !== ui.rgba[j + 3] || (s.rgba[i + 3] && (s.rgba[i] !== ui.rgba[j] || s.rgba[i + 1] !== ui.rgba[j + 1] || s.rgba[i + 2] !== ui.rgba[j + 2]))) { same = false; break; }
    }
    ok(same, 'porsche: every pixel of the shipped crest is the pixel of the official file (cropped only)');
    ok(Buffer.compare(fs.readFileSync(abs(e.mark)), fs.readFileSync(abs(twin(e.mark)))) === 0 || alphaDiff(ui, tw) === 0, 'porsche: display file and twin are the same picture');
  }
  for (const paint of ['#0A0A0C', '#15151e', '#C4202C', '#1E5E45', '#8A8D8F', '#ffffff']) {
    const m = brandMark('porsche', paint);
    ok(m && m.variant === 'color' && m.url === e.mark && m.png === twin(e.mark) && !m.plate, `porsche: brandMark on ${paint} is the colour crest, no plate`);
    for (const v of ['white', 'black']) { const f = brandMark('porsche', paint, { variant: v }); ok(f && f.url === e.mark, `porsche: brandMark on ${paint} asked for ${v} still gives the crest`); }
  }
  const full = brandLogo('porsche', '#15151e');
  ok(full && /porsche-white\.svg$/.test(full.url), 'porsche: the full logo is still the wordmark');
}

// 4. brandMark picks the right variant on paints.
{
  const pick = (id, paint) => { const m = brandMark(id, paint); return m ? `${m.variant}:${path.basename(m.url)}` : 'null'; };
  ok(pick('hyundai', '#15151e') === 'white:hyundai-mark-white.svg' && pick('hyundai', '#ffffff') === 'color:hyundai-mark.svg', `hyundai: brandMark on dark and white (${pick('hyundai', '#15151e')}, ${pick('hyundai', '#ffffff')})`);
  ok(pick('lamborghini', '#15151e') === 'white:lamborghini-mark-white.svg' && pick('lamborghini', '#ffffff') === 'color:lamborghini-mark.svg', `lamborghini: brandMark on dark and white (${pick('lamborghini', '#15151e')}, ${pick('lamborghini', '#ffffff')})`);
  ok(pick('rivian', '#15151e') === 'color:rivian-mark.svg' && pick('rivian', '#ffffff') === 'black:rivian-mark-black.svg', `rivian: brandMark on dark and white (${pick('rivian', '#15151e')}, ${pick('rivian', '#ffffff')})`);
  for (const id of ['hyundai', 'lamborghini', 'rivian']) for (const paint of ['#C4202C', '#1E5E45']) { const m = brandMark(id, paint); ok(m && m.variant === 'white', `${id}: white mark on ${paint}`); }
}

// 5. The badge of a team named after the brand (js/livery-slots.js identityLogo) is the mark, in a badge box, on dark and light.
if (typeof SL.identityLogo === 'function') {
  for (const id of NEW) for (const on of ['dark', 'light']) {
    const e = BRAND_LOGO[id], l = SL.identityLogo({ identity: id }, { on, small: true });
    ok(!!l && l.mark === true && l.aspect === e.markAspect && l.brand === id, `${id}: identityLogo(${on}, small) is the mark`);
    if (!l) continue;
    const want = e.markKeepColor ? 'color' : on === 'dark' ? e.markOnDark : e.markOnLight;
    ok(l.variant === want && l.url === e[{ color: 'mark', white: 'markWhite', black: 'markBlack' }[want]], `${id}: identityLogo(${on}) is the ${want} file`);
    ok(fs.existsSync(abs(l.url)) && fs.existsSync(abs(l.png)) && l.png === twin(l.url), `${id}: identityLogo(${on}) url and png are on disk`);
  }
  for (const id of ['toyota', 'renault']) { const l = SL.identityLogo({ identity: id }, { on: 'dark', small: true }); ok(!!l && l.mark === true, `${id}: still a mark badge`); }
  ok(SL.identityLogo({ identity: 'byd' }, { on: 'dark', small: true }) === null, 'byd: no real badge, the drawn plate stays');
} else ok(false, 'js/livery-slots.js exports identityLogo');

// 6. BYD has no emblem any more: no mark was added. The marks that were there are as they were.
ok(!BRAND_LOGO.byd.mark && !fs.existsSync(abs(DIR + 'byd-mark.svg')), 'byd: no mark');
ok(BRAND_LOGO.toyota.markAspect === 1.5458 && BRAND_LOGO.renault.markAspect === 0.76 && BRAND_LOGO.honda.markAspect === 1.4122 && BRAND_LOGO.cadillac.markAspect === 2.6178, 'toyota, renault, honda, cadillac marks unchanged');
ok(Object.keys(BRAND_LOGO).length === 414, `414 brands (${Object.keys(BRAND_LOGO).length})`);
ok(Object.values(BRAND_LOGO).filter((e) => e.markKeepColor).length === 1, 'the Porsche crest is the only keep-colour mark');

// 7. The full logos of the four brands, and every other row of the table, are what they were at the base revision.
try {
  const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  for (const id of NEW) {
    const files = ['', '-white', '-black'].flatMap((s) => [`assets/logos/sponsors/${id}${s}.svg`, `assets/logos/sponsors/${id}${s}.png`]);
    const changed = git('diff', '--name-only', REV, '--', ...files).trim();
    ok(changed === '', `${id}: full logo files unchanged since ${REV} (${changed.replace(/\n/g, ' ')})`);
  }
  const strip = (s) => s.split('\n').filter((l) => !new RegExp(`^  (${NEW.join('|')}): \\{`).test(l)).join('\n');
  const before = git('show', `${REV}:js/data/brand-assets.js`), now = fs.readFileSync(path.join(ROOT, 'js/data/brand-assets.js'), 'utf8');
  ok(strip(before) === strip(now), 'brand-assets.js: only the four rows changed');
  for (const id of NEW) {
    const rowOf = (s) => (new RegExp(`^  ${id}: \\{.*$`, 'm').exec(s) || [''])[0];
    const cut = (r) => r.replace(/ mark: .*?(?=aspect: )/, ' ').replace(' markKeepColor: true,', '').replace(/\s+/g, ' ');
    ok(cut(rowOf(before)) === cut(rowOf(now)), `${id}: the row only gained mark fields`);
  }
  ok(git('diff', '--name-only', REV, '--', 'js/data/assets.js').trim() === '', 'assets.js unchanged');
} catch (err) { ok(false, 'git comparison ran: ' + String(err.message).slice(0, 200)); }

// 8. Credits and sources.
{
  const cr = fs.readFileSync(path.join(ROOT, 'assets/CREDITS.md'), 'utf8');
  const row = (id) => (new RegExp(`^\\| ${id} \\|.*$`, 'm').exec(cr) || [''])[0];
  ok(/mark: https:\/\/github\.com\/porsche-design-system\/porsche-design-system\/.*mstile-585x585\.png/.test(row('porsche')) && /Porsche Design System Assets License/.test(row('porsche')) && /clearance/.test(row('porsche')), 'credits: Porsche crest source, licence limit and clearance note');
  ok(/mark: https:\/\/www\.lamborghini\.com\/ico\/safari-pinned-tab\.svg/.test(row('lamborghini')) && /logo_header_01\.svg/.test(row('lamborghini')), 'credits: both Lamborghini bull files');
  ok(/mark: the slanted H emblem of the same file/.test(row('hyundai')), 'credits: Hyundai H');
  ok(/mark: the compass emblem of the same file/.test(row('rivian')), 'credits: Rivian compass');
  for (const id of NEW) ok(!/[\u2014!]/.test(row(id)), `credits: ${id} row has no em dash or exclamation point`);
  const src = JSON.parse(fs.readFileSync(path.join(ROOT, 'dev/fm_asset_curator-sources.json'), 'utf8'));
  for (const id of NEW) ok(!!src[id].markPage, `sources: ${id}.markPage`);
}

console.log(`${pass} passed, ${fails.length} failed`);
for (const f of fails) console.log('FAIL', f);
process.exit(fails.length ? 1 : 0);
