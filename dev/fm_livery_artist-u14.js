// fm_livery_artist: update 14b checks that need a canvas (no WebGL). Run through tests/fm_livery_artist-u14.mjs.
// A founded team named after a brand (def.identity): its car in the brand's racing colours with the brand's real logo in the
// leading positions and readable on the paint, its team mark on the car, the kit and the helmet (the real compact logo when the
// brand has one, the drawn badge otherwise), the badge as the UI loads it, and the cache keys.
// window.__u14 = { ok, cases: [{ name, ok, note }], errors }
import { teamById, driverById } from '../js/data/season.js';
import { engineById } from '../js/data/paddock.js';
import * as SL from '../js/livery-slots.js';
import * as LV from '../js/livery.js';
import * as K2 from '../js/kit2d.js';
import * as HM from '../js/helmet.js';

const errors = [];
window.addEventListener('error', e => errors.push(String(e.message)));
window.addEventListener('unhandledrejection', e => errors.push(String(e.reason && e.reason.message || e.reason)));
const warn0 = console.warn; console.warn = (...a) => { if (/paint failed/.test(String(a[0]))) errors.push(a.map(x => String(x && x.message || x)).join(' ')); warn0.apply(console, a); };
const cases = [], add = (name, ok, note) => cases.push({ name, ok: !!ok, note: note || '' });
const grid = document.getElementById('grid'), out = document.getElementById('out');

function fnv(d) { let h = 0x811c9dc5; for (let i = 0; i < d.length; i++) { h ^= d[i]; h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(16).padStart(8, '0'); }
const pixels = cv => cv.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, cv.width, cv.height).data;
const hash = cv => fnv(pixels(cv));
const rgb = hex => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
function share(d, hex) { const [r, g, b] = rgb(hex); let n = 0; for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - r) <= 3 && Math.abs(d[i + 1] - g) <= 3 && Math.abs(d[i + 2] - b) <= 3) n++; return n / (d.length / 4); }
function inked(cv) { const d = pixels(cv); let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 8) n++; return n / (d.length / 4); }
const lin = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
const lum = (r, g, b) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
/**
 * How well the mark in a box of the atlas reads on the paint under it: the paint is the commonest colour of the box, the ink is
 * every pixel that stands off it by 3:1 or more. -> { ink (share of the box), paint: [r, g, b] }
 */
function readable(cv, quad) {
  const xs = quad.map(p => p[0]), ys = quad.map(p => p[1]);
  const x0 = Math.max(0, Math.floor(Math.min(...xs))), y0 = Math.max(0, Math.floor(Math.min(...ys))), w = Math.max(1, Math.ceil(Math.max(...xs)) - x0), h = Math.max(1, Math.ceil(Math.max(...ys)) - y0);
  const d = cv.getContext('2d', { willReadFrequently: true }).getImageData(x0, y0, w, h).data, tone = new Map();
  for (let i = 0; i < d.length; i += 4) { const k = (d[i] >> 3) << 10 | (d[i + 1] >> 3) << 5 | (d[i + 2] >> 3); tone.set(k, (tone.get(k) || 0) + 1); }
  let top = 0, n = -1; for (const [k, c] of tone) if (c > n) { n = c; top = k; }
  const paint = [((top >> 10) & 31) * 8 + 4, ((top >> 5) & 31) * 8 + 4, (top & 31) * 8 + 4], Lp = lum(...paint) + 0.05;
  let ink = 0; for (let i = 0; i < d.length; i += 4) { const L = lum(d[i], d[i + 1], d[i + 2]) + 0.05; if ((L > Lp ? L / Lp : Lp / L) >= 3) ink++; }
  return { ink: ink / (d.length / 4), paint };
}
async function atlas(tv, num, size) {
  if (LV.ensureLiveryAssets) await LV.ensureLiveryAssets(tv);
  const A = document.createElement('canvas'); A.width = A.height = size || 1024;
  for (let k = 0; k < 6; k++) { const miss = LV.withMissing(() => LV.paintLivery(A, tv, num == null ? [] : [num])); if (!(await LV.loadMissing(miss))) break; }
  return A;
}
async function teamLogo(tv, kind) {
  let im = null;
  for (let k = 0; k < 6; k++) { const miss = LV.withMissing(() => { LV.noteTeam(tv); im = LV.findTeamLogo(tv.id, kind); }); if (!(await LV.loadMissing(miss))) break; }
  return im;
}
async function skin(driver, tv) {
  let s = null;
  for (let k = 0; k < 6; k++) { const miss = LV.withMissing(() => { s = HM.paintHelmetSkin(driver, tv, 1024); }); if (!(await LV.loadMissing(miss))) break; }
  return s;
}
function mk(w, h, label, scale) {
  const c = document.createElement('canvas'); c.style.width = w * (scale || 1) + 'px'; c.style.height = h * (scale || 1) + 'px';
  const f = document.createElement('div'); f.appendChild(c); if (label) { const t = document.createElement('div'); t.textContent = label; f.appendChild(t); } grid.appendChild(f);
  return c;
}
function loadImg(url) { return new Promise(res => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = url; }); }
const site = url => (/^data:/.test(url) ? url : new URL('../' + url.replace(/^\.\//, ''), import.meta.url).href);

// The visual of a team named after a brand, as the spec asks core to build it: the palette follows the brand; a works maker with
// no title partner takes the title places, beside a title partner the second set; a title partner keeps the four it has today.
function named(o) {
  const engine = o.engine, title = o.title || null, identity = o.identity === undefined ? engineById[engine].brand : o.identity;
  const auto = SL.autoLivery({ name: o.name, engine, title, follow: title ? 'title' : 'name', brand: o.own ? null : identity }), colors = o.own || auto.colors;
  const slots = {}; for (const id of SL.SLOT_IDS) slots[id] = null;
  if (title) for (const id of SL.identitySlots('title').slice(0, 4)) slots[id] = title;
  if (identity && identity !== title) for (const id of SL.identitySlots(title ? 'second' : 'title')) slots[id] = identity;
  return { id: 'team12', name: o.name, short: o.name.split(' ')[0], code: o.code, chassis: o.code + '01', pu: engine, color: auto.color, color2: auto.color2, custom: true,
    ...(identity && !o.bare ? { identity } : {}), drivers: o.drivers || ['hulkenberg', 'bortoleto'],
    livery: { base: colors.base, secondary: colors.secondary, accent: colors.accent, finish: auto.finish, design: o.design || auto.design, slots,
      partners: [...new Set(Object.values(slots).filter(Boolean))], board: [], personal: {}, colors: null, rev: 0 } };
}
const TEAMS14 = [
  { key: 'porsche', name: 'Porsche F1 Team', code: 'POR', engine: 'porsche', real: true },
  { key: 'toyota', name: 'Toyota Gazoo Racing', code: 'TGR', engine: 'toyota', real: true },
  { key: 'bmw', name: 'BMW F1 Team', code: 'BMW', engine: 'bmw', real: true },
  { key: 'toyota + dhl', name: 'Toyota DHL F1 Team', code: 'TOY', engine: 'toyota', title: 'dhl', real: true },
  { key: 'porsche + santander', name: 'Porsche Santander F1 Team', code: 'POR', engine: 'porsche', title: 'santander', real: true },
  { key: 'renault', name: 'Renault F1 Team', code: 'REN', engine: 'renault', real: true },
  { key: 'hyundai', name: 'Hyundai F1 Team', code: 'HYU', engine: 'hyundai', real: true },
  { key: 'byd', name: 'BYD F1 Team', code: 'BYD', engine: 'byd', real: false },
];

async function carChecks() {
  for (const T of TEAMS14) {
    const tv = named(T), brand = tv.identity, set = SL.identitySlots(T.title ? 'second' : 'title', 'car'), pal = SL.MAKER_LIVERIES[brand];
    const L = LV.getLivery(tv, { quality: 'med', number: 27 }); await L.ready;
    const show = mk(1024, 1024, 'car atlas, ' + T.key, 0.42); show.width = show.height = 1024; show.getContext('2d').drawImage(L.canvas, 0, 0, 1024, 1024);
    const d = pixels(L.canvas), s = pal.colors.map(c => share(d, c)), boxes = LV.liveryBoxes(L.canvas);
    const swapped = SL.designPaints(tv.livery.design, tv.livery).C.toUpperCase() !== pal.colors[2].toUpperCase();   // an accent the paint cannot tell from the body is drawn in black or white
    add(`car, ${T.key}: painted in the racing colours of the maker`, s[0] > 0.04 && s[1] > 0.002 && (swapped || s[2] > 0.0004) && tv.livery.design === pal.design, pal.colors.map((c, i) => `${c} ${(s[i] * 100).toFixed(2)}%`).join(', ') + ', ' + tv.livery.design + (swapped ? ', accent line drawn in ' + SL.designPaints(tv.livery.design, tv.livery).C : ''));
    const got = set.map(id => [id, boxes.filter(b => b.tag === id)]), lost = got.filter(g => !g[1].length).map(g => g[0]);
    add(`car, ${T.key}: the maker's logo is on ${set.join(', ')}`, !lost.length, lost.length ? 'not painted: ' + lost.join(', ') : got.map(g => g[0] + ' x' + g[1].length).join(', '));
    const reads = got.flatMap(g => g[1].map(b => [g[0], readable(L.canvas, b.quad)])), weak = reads.filter(r => r[1].ink < 0.03);
    add(`car, ${T.key}: the maker's logo reads on the paint at each of them (3:1 or more)`, reads.length > 0 && !weak.length, reads.map(r => `${r[0]} ${(r[1].ink * 100).toFixed(0)}% on rgb(${r[1].paint.join(',')})`).join('; '));
    if (T.title) {
      const tt = SL.identitySlots('title', 'car').map(id => [id, boxes.filter(b => b.tag === id)]);
      const tr = tt.flatMap(g => g[1].map(b => [g[0], readable(L.canvas, b.quad)]));
      add(`car, ${T.key}: the title partner keeps the prime positions and reads there`, tt.every(g => g[1].length) && tr.every(r => r[1].ink >= 0.03), tr.map(r => `${r[0]} ${(r[1].ink * 100).toFixed(0)}%`).join('; '));
    }
    add(`car, ${T.key}: the team mark is on the car`, boxes.some(b => b.tag === 'ident'));
    if (L.release) L.release();
    // the team mark: the real compact logo, or the drawn badge when the brand has only a wide wordmark
    const col = await teamLogo(tv, 'color'), wh = await teamLogo(tv, 'white'), file = SL.identityLogo(tv, { on: 'light', small: true });
    if (T.real) add(`mark, ${T.key}: the team mark is the real ${brand} logo file`, !!col && !col.badge && !!file && String(col.src).endsWith(file.png.replace(/^\.\//, '')) && !!wh && !wh.badge && col.naturalWidth > 64, col ? String(col.src).split('/').pop() + ' / ' + (wh ? String(wh.src).split('/').pop() : 'none') : 'none');
    else add(`mark, ${T.key}: only a wide wordmark on file, the team mark is the drawn badge`, !!col && col.badge === true && !file && col === wh, SL.identityLogo(tv, { on: 'light' }) ? 'wordmark ' + SL.identityLogo(tv, { on: 'light' }).aspect + ':1' : 'no file');
  }
  // the player's own colours: the car is his, the brand's logo and the team mark stay
  const own = { base: '#7A1FA2', secondary: '#F2F2F0', accent: '#FFB000' }, tv = named({ ...TEAMS14[0], own, design: 'fade' });
  const A = await atlas(tv, 27), d = pixels(A), bx = LV.liveryBoxes(A);
  add('car, own colours on a brand-named team: the car takes them, the logo stays in the title places', share(d, own.base) > 0.04 && share(d, SL.MAKER_LIVERIES.porsche.colors[1]) < 0.2 && SL.identitySlots('title', 'car').every(id => bx.some(b => b.tag === id)), `base ${(share(d, own.base) * 100).toFixed(1)}%`);
  // cache keys
  const a = named(TEAMS14[2]), b = { ...a, identity: 'toyota' }, c = { ...a }; delete c.identity;
  add('cache: the car and helmet keys change with the brand the team is named after', new Set([LV.liveryKey(a, 27), LV.liveryKey(b, 27), LV.liveryKey(c, 27)]).size === 3 && new Set([LV.badgeKey(a), LV.badgeKey(b), LV.badgeKey(c)]).size === 3
    && new Set([HM.helmetSkinKey(driverById.hulkenberg, a), HM.helmetSkinKey(driverById.hulkenberg, b), HM.helmetSkinKey(driverById.hulkenberg, c)]).size === 3);
  // a team with no identity is as in update 12: drawn badge
  const plain = await teamLogo(c, 'color'); add('mark: a founded team named after nobody keeps its drawn badge', !!plain && plain.badge === true);
  add('mark: the 2026 teams are untouched (no badge key, their own logo files)', ['ferrari', 'mclaren', 'audi', 'cadillac'].every(id => LV.badgeKey(teamById[id]) === '' && !SL.identityOf(teamById[id])));
}

async function kitChecks() {
  const hulk = driverById.hulkenberg;
  for (const T of [TEAMS14[0], TEAMS14[1], TEAMS14[2], TEAMS14[3]]) {
    const tv = named(T), plain = { ...tv, livery: { ...tv.livery, slots: Object.fromEntries(SL.SLOT_IDS.map(id => [id, null])) } }; delete plain.identity;
    const sheets = [
      ['driver', 560, 368, (c, t) => K2.renderDriver(c, t, hulk, { view: 'both' })],
      ['team wear', 560, 368, (c, t) => K2.renderTeamWear(c, t, {})],
      ['garage', 560, 368, (c, t) => K2.renderGarage(c, t, { scene: 'garage' })],
      ['pit wall', 560, 368, (c, t) => K2.renderGarage(c, t, { scene: 'pitwall' })],
    ];
    for (const [name, w, h, fn] of sheets) {
      const c = mk(w, h, `${name}, ${T.key}`), n0 = errors.length, r = await fn(c, tv), spots = K2.kitSpots(c), hv = hash(c);
      const p = document.createElement('canvas'); p.width = c.width; p.height = c.height; await fn(p, plain);
      const want = SL.identitySlots(T.title ? 'second' : 'title').filter(id => ({ driver: ['suit'], 'team wear': ['kit'], garage: ['kit'], 'pit wall': ['kit'] })[name].includes(SL.slotById[id].area));
      const seen = want.filter(id => spots.some(q => q.id === id));
      add(`kit, ${name}, ${T.key}: draws, carries the brand, and differs from the same team named after nobody`, r === true && inked(c) > 0.05 && errors.length === n0 && hv !== hash(p) && seen.length > 0, `${spots.length} positions, identity on ${seen.join(', ') || 'none of this sheet'}`);
    }
    const s = await skin(hulk, tv); add(`helmet, ${T.key}: a driver gets a skin`, !!s && inked(s.canvas) > 0.9);
  }
  // Hamilton's crown is the same on a brand-named team as on Ferrari
  const ham = driverById.hamilton, vis = id => Object.assign({}, teamById[id], { livery: Object.assign({}, teamById[id].livery, { slots: LV.defaultSlots(id), rev: 1 }) });
  const SA = await skin(ham, vis('ferrari')), SB = await skin(ham, vis('mclaren')), SC = await skin(ham, named(TEAMS14[0])), A = SA.canvas, B = SB.canvas, C = SC.canvas;
  const uv = HM.helmetTopUV(0, 0), W = A.width, r = Math.round(W * 0.12), x0 = Math.round(uv[0] * W) - r;
  let best = { same: 0, kept: 0 };
  for (const y0 of [Math.round((1 - uv[1]) * W) - r, Math.round(uv[1] * W) - r]) {
    const g = cv => cv.getContext('2d', { willReadFrequently: true }).getImageData(x0, y0, 2 * r, 2 * r).data, da = g(A), db = g(B), dc = g(C);
    const eq = (p, q, i) => Math.abs(p[i] - q[i]) <= 2 && Math.abs(p[i + 1] - q[i + 1]) <= 2 && Math.abs(p[i + 2] - q[i + 2]) <= 2;
    let same = 0, kept = 0; for (let i = 0; i < da.length; i += 4) if (eq(da, db, i)) { same++; if (eq(da, dc, i)) kept++; }
    if (same > best.same) best = { same, kept };
  }
  add('helmet: Hamilton keeps the Perplexity crown on a Porsche works team', HM.crownReady(ham) && best.same > 2000 && best.kept / best.same > 0.995, `${best.kept} of ${best.same} crown texels equal`);
}

async function badgeChecks() {
  const row = document.createElement('div'); row.style.cssText = 'display:flex;flex-wrap:wrap;gap:10px;padding:8px;background:#0b0b0f;align-items:center'; grid.appendChild(row);
  const light = document.createElement('div'); light.style.cssText = 'display:flex;flex-wrap:wrap;gap:10px;padding:8px;background:#f2f2f0;align-items:center'; grid.appendChild(light);
  const SIZES = [[26, 18], [34, 24], [56, 38], [104, 64]];
  for (const T of TEAMS14.filter(t => !t.title)) {
    const tv = named(T);
    for (const [on, host, bg] of [['dark', row, [11, 11, 15]], ['light', light, [242, 242, 240]]]) {
      const url = SL.teamBadge(tv, { on }), im = await loadImg(site(url));
      if (!im) { add(`badge, ${T.key}, on ${on}: loads as an image`, false, url.slice(0, 80)); continue; }
      let worst = 1, note = '';
      for (const [w, h] of SIZES) {
        const c = document.createElement('canvas'); c.width = w * 2; c.height = h * 2; c.style.cssText = `width:${w}px;height:${h}px`; host.appendChild(c);
        const x = c.getContext('2d'); x.fillStyle = `rgb(${bg})`; x.fillRect(0, 0, c.width, c.height);
        const k = Math.min(c.width / im.naturalWidth, c.height / im.naturalHeight), dw = im.naturalWidth * k, dh = im.naturalHeight * k; x.drawImage(im, (c.width - dw) / 2, (c.height - dh) / 2, dw, dh);
        const d = pixels(c), Lb = lum(...bg) + 0.05; let ink = 0; for (let i = 0; i < d.length; i += 4) { const L = lum(d[i], d[i + 1], d[i + 2]) + 0.05; if ((L > Lb ? L / Lb : Lb / L) >= 2) ink++; }
        ink /= d.length / 4; if (ink < worst) worst = ink; note += `${w}px ${(ink * 100).toFixed(0)}% `;
      }
      const real = !/^data:/.test(url);
      add(`badge, ${T.key}, on ${on}: ${T.real ? 'the real logo file' : 'the drawn badge'}, loads and reads at 26, 34, 56 and 104 px`, real === T.real && worst > 0.08 && im.naturalWidth / im.naturalHeight <= 4.01, note + (real ? url.split('/').pop() : 'drawn'));
    }
    // the wide form for a header and the builder preview
    const wide = SL.identityBadge(tv, { on: 'dark' }), wim = wide ? await loadImg(site(wide)) : null;
    add(`badge, ${T.key}: the full logo for a header loads`, !!wim && wim.naturalWidth > 0, wide ? wide.split('/').pop() : 'none');
    if (wim) { const c = document.createElement('canvas'); const h = 28, w = Math.min(220, Math.round(h * wim.naturalWidth / wim.naturalHeight)); c.width = w * 2; c.height = h * 2; c.style.cssText = `width:${w}px;height:${h}px`; const k = Math.min(c.width / wim.naturalWidth, c.height / wim.naturalHeight); c.getContext('2d').drawImage(wim, 0, 0, wim.naturalWidth * k, wim.naturalHeight * k); row.appendChild(c); }
  }
  // the drawn badge of a brand-named team is in the brand's colours even after a repaint
  const p = named({ ...TEAMS14[0], own: { base: '#7A1FA2', secondary: '#F2F2F0', accent: '#FFB000' } });
  add('badge: the drawn badge keeps the brand colours when the player repaints the car', SL.teamBadge(p) === SL.teamBadge(named(TEAMS14[0])) && SL.teamBadge(p) !== SL.teamBadge({ ...p, identity: null, id: 'x' }));
}

(async () => {
  try {
    await LV.preloadLiveryAssets(); await HM.preloadHelmetAssets();
    await carChecks(); await kitChecks(); await badgeChecks();
  } catch (e) { errors.push('run: ' + (e && e.stack || e)); }
  const okAll = !errors.length && cases.every(c => c.ok);
  out.textContent = cases.map(c => (c.ok ? 'ok   ' : 'FAIL ') + c.name + (c.note ? '  ' + c.note : '')).join('\n') + (errors.length ? '\nerrors:\n' + errors.join('\n') : '') + '\n' + (okAll ? 'OK' : 'FAILED');
  window.__u14 = { ok: okAll, cases, errors };
})();
