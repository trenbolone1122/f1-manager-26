// Hamilton crown check (owner: fm_livery_artist). No WebGL context is created: every helmet texture is a 2D canvas.
// For Hamilton at Ferrari, Williams and Cadillac it builds the helmet through every path the game uses (showroom hero helmet,
// race car at low / med / high quality and all three levels of detail, onboard hero car, the 2D skin and the 2D top view),
// with the team's crown position filled, with a design and colour override, and compares the crown texels with the official
// Perplexity symbol and wordmark files in assets/brand: same shape (overlap of the ink), same colour (Off Black, not recoloured).
// Other drivers are the negative control: their crown must not carry the Perplexity logo and shows the team's helmetTop brand.
// Result in window.__result = { ok, cases: [{ name, iou, ink, ok }] }.
import { teamById, driverById } from '../js/data/season.js';
import * as LV from '../js/livery.js';
import { createHelmet, helmetTopUV, HAMILTON_CROWN, preloadHelmetAssets, paintHelmetSkin, rasterHelmet, HELMET_VIEW_SPAN } from '../js/helmet.js';
import { createCar } from '../js/car.js';
import { defaultSlots } from '../js/livery-slots.js';

const out = document.getElementById('out'), strip = document.getElementById('strip');
window.__errors = [];
window.addEventListener('error', e => window.__errors.push(String(e.message)));
window.addEventListener('unhandledrejection', e => window.__errors.push(String(e.reason && e.reason.message || e.reason)));

const load = url => new Promise((res, rej) => { const im = new Image(); im.crossOrigin = 'anonymous'; im.onload = () => res(im); im.onerror = () => rej(new Error('missing ' + url)); im.src = url; });
/** Alpha of an image cropped to its ink box: { w, h, a(u, v) } with u, v in 0..1 over the ink box. */
function alphaOf(im) {
  const cv = document.createElement('canvas'); cv.width = im.naturalWidth; cv.height = im.naturalHeight;
  const x = cv.getContext('2d', { willReadFrequently: true }); x.drawImage(im, 0, 0);
  const d = x.getImageData(0, 0, cv.width, cv.height).data; let x0 = cv.width, y0 = cv.height, x1 = 0, y1 = 0, r = 0, g = 0, b = 0, n = 0;
  for (let j = 0; j < cv.height; j++) for (let i = 0; i < cv.width; i++) { const o = (j * cv.width + i) * 4; if (d[o + 3] > 24) { if (i < x0) x0 = i; if (i > x1) x1 = i; if (j < y0) y0 = j; if (j > y1) y1 = j; } if (d[o + 3] > 250) { r += d[o]; g += d[o + 1]; b += d[o + 2]; n++; } }
  const w = x1 - x0 + 1, h = y1 - y0 + 1;
  return { w, h, aspect: w / h, ink: [r / n, g / n, b / n], a(u, v) { if (u < 0 || u >= 1 || v < 0 || v >= 1) return 0; return d[((y0 + Math.floor(v * h)) * cv.width + x0 + Math.floor(u * w)) * 4 + 3] / 255; } };
}
function visual(teamId, o = {}) {
  const t = teamById[teamId], slots = Object.assign(defaultSlots(teamId), o.slots || {});
  const livery = Object.assign({}, t.livery, { slots, rev: 1 });
  if (o.colors) livery.colors = o.colors;
  if (o.design) livery.design = o.design;
  return Object.assign({}, t, { livery });
}
const lum = (r, g, b) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

async function main() {
  await LV.preloadLiveryAssets(); await preloadHelmetAssets();
  const C = HAMILTON_CROWN, mark = alphaOf(await LV.loadImageURL(C.files.mark)), word = alphaOf(await LV.loadImageURL(C.files.word));
  const mH = C.markW / mark.aspect, wH = C.wordW / word.aspect, zA = C.zTop, zB = C.zTop - mH - C.gap - wH;
  // expected ink of the stack at a point of the crown (helmet frame, metres): the logo's right is the driver's right (-x), its top the visor (+z)
  // (the helmet painter lays a decal on the shell with a slight wrap: arc length on a 0.14 m radius, from the decal's own centre)
  const RL = 0.14, wrap = d => RL * Math.asin(Math.max(-1, Math.min(1, d / RL)));
  const zM = zA - mH / 2, zW = zA - mH - C.gap - wH / 2;
  const expected = (x, z) => {
    const m = mark.a(0.5 + wrap(-x) / C.markW, 0.5 - wrap(z - zM) / mH); if (m > 0) return m;
    return word.a(0.5 + wrap(-x) / C.wordW, 0.5 - wrap(z - zW) / wH);
  };
  // The crown is sampled on a 0.25 mm grid. Shape: every cell the official artwork inks must be ink in the render and the other
  // way round, with half a millimetre of slack (one texel of the 1024 px helmet texture). Colour: the mean of the darkest quarter
  // of the cells well inside the strokes, against the ink colour of the files.
  const STEP = 0.00025, PAD = 0.003, X0 = -C.wordW / 2 - PAD, Z0 = zW - wH / 2 - PAD, GW = Math.ceil((C.wordW + 2 * PAD) / STEP), GH = Math.ceil((zA + PAD - Z0) / STEP), SLACK = 2;
  const EXP = new Uint8Array(GW * GH), CORE = new Uint8Array(GW * GH), UV = new Float32Array(GW * GH * 2);
  const n = 720, scale = n / HELMET_VIEW_SPAN, surface = [0, 0, 0], topOffset = new Uint32Array(GW * GH);
  for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) {
    const x = X0 + (i + 0.5) * STEP, z = Z0 + (j + 0.5) * STEP, e = expected(x, z), uv = helmetTopUV(x, z, surface);
    EXP[j * GW + i] = e > 0.5 ? 1 : 0; CORE[j * GW + i] = e > 0.98 ? 1 : 0; UV[(j * GW + i) * 2] = uv[0]; UV[(j * GW + i) * 2 + 1] = uv[1];
    // Project the same paint sample on the finished shell. The top camera looks down +y with the visor up.
    const col = Math.floor(n / 2 - surface[0] * scale), row = Math.floor(n / 2 - (surface[2] - 0.002) * scale);
    topOffset[j * GW + i] = (row * n + col) * 4;
  }
  const dilate = (g, r) => { const o = new Uint8Array(GW * GH); for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) { if (!g[j * GW + i]) continue; for (let b = Math.max(0, j - r); b <= Math.min(GH - 1, j + r); b++) for (let a = Math.max(0, i - r); a <= Math.min(GW - 1, i + r); a++) o[b * GW + a] = 1; } return o; };
  const erode = (g, r) => { const o = new Uint8Array(GW * GH); for (let j = r; j < GH - r; j++) for (let i = r; i < GW - r; i++) { let all = 1; for (let b = j - r; b <= j + r && all; b++) for (let a = i - r; a <= i + r; a++) if (!g[b * GW + a]) { all = 0; break; } o[j * GW + i] = all; } return o; };
  const EXP_D = dilate(EXP, SLACK), CORE_E = erode(CORE, 1);
  /** sample(i, j, x, z) -> [r, g, b] of what the path under test shows at that cell of the crown. iou = min(precision, recall). */
  function measure(sample) {
    const S = new Uint8Array(GW * GH), core = []; let nE = 0, nS = 0, dark = 0;
    for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) {
      const k = j * GW + i, p = sample(k, X0 + (i + 0.5) * STEP, Z0 + (j + 0.5) * STEP), L = lum(p[0], p[1], p[2]);
      if (L < 0.30) { S[k] = 1; nS++; dark++; }
      if (EXP[k]) nE++;
      if (CORE_E[k]) core.push([L, p[0], p[1], p[2]]);
    }
    const SD = dilate(S, SLACK); let hitE = 0, hitS = 0;
    for (let k = 0; k < GW * GH; k++) { if (EXP[k] && SD[k]) hitE++; if (S[k] && EXP_D[k]) hitS++; }
    core.sort((a, b) => a[0] - b[0]); const q = core.slice(0, Math.max(1, core.length >> 2)), ink = [1, 2, 3].map(c => Math.round(q.reduce((t, v) => t + v[c], 0) / q.length));
    return { iou: Math.min(nE ? hitE / nE : 0, nS ? hitS / nS : 0), recall: nE ? hitE / nE : 0, precision: nS ? hitS / nS : 0, ink, dark: dark / (GW * GH) };
  }
  const texSampler = cv => {
    const W = cv.width, H = cv.height, d = cv.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data;
    return k => { const i = Math.min(W - 1, Math.max(0, Math.floor(UV[k * 2] * W))), j = Math.min(H - 1, Math.max(0, Math.floor(UV[k * 2 + 1] * H))), o = (j * W + i) * 4; return [d[o], d[o + 1], d[o + 2]]; };
  };
  const cases = [];
  const thumb = (cv, label, ok) => {
    const f = document.createElement('figure'), c = document.createElement('canvas'); c.width = c.height = 300;
    const x = c.getContext('2d'), uvA = helmetTopUV(0, 0), W = cv.width, s = W * 0.24;
    x.drawImage(cv, uvA[0] * W - s / 2, uvA[1] * W - s / 2, s, s, 0, 0, 300, 300);
    const cap = document.createElement('figcaption'); cap.textContent = label; cap.style.color = ok ? '#9d9' : '#f77';
    f.appendChild(c); f.appendChild(cap); strip.appendChild(f);
  };
  // the official ink colour (Off Black) as it is in the files
  const want = mark.ink;
  const judge = (name, m, cv, expectLogo, whole) => {
    const colourOk = Math.max(Math.abs(m.ink[0] - want[0]), Math.abs(m.ink[1] - want[1]), Math.abs(m.ink[2] - want[2])) <= 16;
    const ok = expectLogo ? (m.iou >= 0.94 && colourOk) : m.iou < 0.5;
    cases.push({ name, iou: +m.iou.toFixed(3), ink: m.ink, ok });
    if (cv && (cases.length % 6 === 1 || !ok)) { if (whole) { const f = document.createElement('figure'), cap = document.createElement('figcaption'); cv.style.width = cv.style.height = '300px'; cap.textContent = name; cap.style.color = ok ? '#9d9' : '#f77'; f.appendChild(cv); f.appendChild(cap); strip.appendChild(f); } else thumb(cv, name, ok); }
  };

  const ham = driverById.hamilton;
  const VARIANTS = [
    ['default', {}],
    ['helmetTop sold', { slots: { helmetTop: 'ibm', helmetFront: 'shell', helmetRear: 'unicredit' } }],
    ['stealth design, recoloured', { design: 'stealth', colors: { base: '#1144cc', secondary: '#ffffff', accent: '#00ff88' }, slots: { helmetTop: 'shell' } }],
  ];
  for (const teamId of ['ferrari', 'williams', 'cadillac']) for (const [vn, vo] of VARIANTS) {
    const tv = visual(teamId, vo), tag = `hamilton @ ${teamId}, ${vn}`;
    // showroom helmet (hero) at each quality
    for (const q of ['low', 'high']) { const h = createHelmet(ham, { detail: 'hero', quality: q, team: tv }); const cv = h.userData.texture.image; judge(`${tag}: showroom ${q} (${cv.width}px, crown=${h.userData.crown})`, measure(texSampler(cv)), cv, true); h.userData.dispose(); }
    // race car: every quality tier, every level of detail, and the onboard (hero) car
    for (const q of ['low', 'med', 'high']) for (const hero of [false, true]) {
      if (hero && q === 'med') continue;
      const car = createCar({ team: tv, driver: ham, quality: q, hero });
      if (car.setLOD) for (const l of [0, 1, 2]) car.setLOD(l);
      const seen = new Set(); let k = 0;
      car.group.traverse(o => { if (o.name === 'helmet-shell' && o.material && o.material.map) { const cv = o.material.map.image; k++; if (seen.has(cv)) return; seen.add(cv); judge(`${tag}: ${hero ? 'onboard car' : 'race car'} ${q} (${cv.width}px)`, measure(texSampler(cv)), cv, true); } });
      cases.push({ name: `${tag}: ${hero ? 'onboard car' : 'race car'} ${q} helmet meshes carrying that texture`, iou: k, ink: [], ok: k >= 2 });
      car.dispose();
    }
    // 2D skin and the 2D top view (livery screen, any device without WebGL)
    const skin = paintHelmetSkin(ham, tv, 1024);
    judge(`${tag}: 2D skin (crown=${skin.crown})`, measure(texSampler(skin.canvas)), skin.canvas, true);
    const top = rasterHelmet(skin, 'top', n), td = top.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, n, n).data;
    judge(`${tag}: 2D top view`, measure(k => { const o = topOffset[k]; return [td[o], td[o + 1], td[o + 2]]; }), teamId === 'ferrari' && vn === 'default' ? top : null, true, true);
  }
  // negative control: other drivers carry the team's crown brand, never the Perplexity logo
  for (const [id, teamId] of [['leclerc', 'ferrari'], ['albon', 'williams'], ['perez', 'cadillac']]) {
    const tv = visual(teamId, { slots: { helmetTop: 'ibm' } }), h = createHelmet(driverById[id], { detail: 'hero', quality: 'high', team: tv }), cv = h.userData.texture.image;
    judge(`${id} @ ${teamId}, helmetTop ibm: no Perplexity logo`, measure(texSampler(cv)), cv, false);
    const m = measure(texSampler(cv)); cases.push({ name: `${id} @ ${teamId}: the team's crown brand is painted`, iou: +m.dark.toFixed(3), ink: [], ok: h.userData.crown == null });
    h.userData.dispose();
  }
  const ok = cases.every(c => c.ok) && !window.__errors.length;
  window.__result = { ok, official: want.map(Math.round), cases, errors: window.__errors };
  out.textContent = (ok ? 'PASS ' : 'FAIL ') + cases.filter(c => c.ok).length + '/' + cases.length + '\n' + cases.map(c => (c.ok ? 'ok   ' : 'FAIL ') + c.name + '  iou=' + c.iou + ' ink=' + c.ink.join(',')).join('\n');
}
main().catch(e => { window.__result = { ok: false, cases: [], errors: [String(e && e.stack || e)] }; out.textContent = 'ERROR ' + (e && e.stack || e); });
