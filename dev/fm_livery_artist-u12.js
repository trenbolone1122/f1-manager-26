// fm_livery_artist: update 12 checks that need a canvas (no WebGL). Run through tests/fm_livery_artist-u12.mjs.
// A founded team (id 'team12', in no table of the 2026 season) as the game's previewTeam() builds its visual: every design it can
// choose on the car with every car position sold, its own colours, its badge on the car, the kit and the helmet, the 2D kit with
// and without drivers, the thumbnails of the design cards, and Hamilton's crown on its helmet.
// window.__u12 = { ok, cases: [{ name, ok, note }], errors }
import { TEAMS, teamById, driverById } from '../js/data/season.js';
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
const S = 1024;

function fnv(d) { let h = 0x811c9dc5; for (let i = 0; i < d.length; i++) { h ^= d[i]; h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(16).padStart(8, '0'); }
const pixels = cv => cv.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, cv.width, cv.height).data;
const hash = cv => fnv(pixels(cv));
const rgb = hex => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
/** Share of the pixels of a canvas that are a colour (within 3 per channel). */
function share(d, hex) { const [r, g, b] = rgb(hex); let n = 0; for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - r) <= 3 && Math.abs(d[i + 1] - g) <= 3 && Math.abs(d[i + 2] - b) <= 3) n++; return n / (d.length / 4); }
function inked(cv) { const d = pixels(cv); let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 8) n++; return n / (d.length / 4); }
function overlap(A, B, pad) {
  for (const P of [A, B]) for (let i = 0; i < 4; i++) {
    const a = P[i], b = P[(i + 1) % 4], nx = b[1] - a[1], ny = a[0] - b[0], len = Math.hypot(nx, ny) || 1;
    let a0 = 1e9, a1 = -1e9, b0 = 1e9, b1 = -1e9;
    for (const q of A) { const d = (q[0] * nx + q[1] * ny) / len; if (d < a0) a0 = d; if (d > a1) a1 = d; }
    for (const q of B) { const d = (q[0] * nx + q[1] * ny) / len; if (d < b0) b0 = d; if (d > b1) b1 = d; }
    if (Math.min(a1, b1) - Math.max(a0, b0) < pad) return false;
  }
  return true;
}
/** Every pair of marks on a painted atlas where a sold position lies over another mark. */
function collisions(cv) {
  const B = LV.liveryBoxes(cv), pad = 3 * cv.width / 2048, res = [];
  for (let i = 0; i < B.length; i++) for (let j = i + 1; j < B.length; j++) {
    if ((!B[i].tag && !B[j].tag) || B[i].tag === B[j].tag) continue;
    if (overlap(B[i].quad, B[j].quad, pad)) res.push(`${B[i].tag || 'a painted mark'} over ${B[j].tag || 'a painted mark'}`);
  }
  return [...new Set(res)];
}
async function atlas(tv, num, size) {
  if (LV.ensureLiveryAssets) await LV.ensureLiveryAssets(tv);
  const A = document.createElement('canvas'); A.width = A.height = size || S;
  for (let k = 0; k < 6; k++) { const miss = LV.withMissing(() => LV.paintLivery(A, tv, num == null ? [] : [num])); if (!(await LV.loadMissing(miss))) break; }
  return A;
}
async function skin(driver, tv) {
  let s = null;
  for (let k = 0; k < 6; k++) { const miss = LV.withMissing(() => { s = HM.paintHelmetSkin(driver, tv, 1024); }); if (!(await LV.loadMissing(miss))) break; }
  return s;
}
function mk(w, h, show, label) {
  const c = document.createElement('canvas'); c.style.width = w + 'px'; c.style.height = h + 'px';
  if (!show) { c.style.display = 'none'; grid.appendChild(c); c.width = w; c.height = h; return c; }
  const f = document.createElement('div'); f.appendChild(c); if (label) { const t = document.createElement('div'); t.textContent = label; f.appendChild(t); } grid.appendChild(f);
  return c;
}
function loadImg(url) { return new Promise(res => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = url; }); }

// The visual of a founded team, as core's previewTeam() and the founded record give it to the painters.
const CAR_IDS = SL.SLOTS.filter(s => s.area === 'car').map(s => s.id);
const BRANDS = ['dhl', 'aws', 'rolex', 'santander', 'google', 'ibm', 'pirelli', 'heineken', 'lenovo', 'salesforce', 'qatarairways', 'aramco', 'cryptocom', 'tagheuer', 'visa', 'hp', 'globant', 'americanexpress'];
function founded(o = {}) {
  const name = o.name || 'Apex Grand Prix', title = o.title === undefined ? 'oracle' : o.title, engine = o.engine || 'mercedes';
  const auto = SL.autoLivery({ name, engine, title, follow: o.follow || (title ? 'title' : 'name') }), colors = o.own || auto.colors;
  const slots = {}; for (const id of SL.SLOT_IDS) slots[id] = null;
  if (title) for (const sl of SL.SLOTS) if (sl.cls === 'prime' || sl.id === 'suitChest') slots[sl.id] = title;
  if (o.full) { let i = 0; for (const id of CAR_IDS) if (!slots[id]) slots[id] = BRANDS[i++ % BRANDS.length]; }
  if (o.kit) { let i = 0; for (const sl of SL.SLOTS) if (sl.area !== 'car' && !slots[sl.id] && !SL.BOARD_PLACES[sl.id] && sl.cls !== 'board') slots[sl.id] = BRANDS[i++ % BRANDS.length]; }
  const code = (o.code || name.replace(/[^A-Za-z]/g, '').slice(0, 3)).toUpperCase();
  return { id: 'team12', name, short: name.split(' ')[0], code, chassis: code + '01', pu: engine, color: o.own ? o.own.base : auto.color, color2: o.own ? o.own.accent : auto.color2, custom: true,
    drivers: o.drivers || [],
    livery: { base: colors.base, secondary: colors.secondary, accent: colors.accent, finish: auto.finish, design: o.design === undefined ? auto.design : o.design, slots,
      partners: [...new Set(Object.values(slots).filter(Boolean))], board: o.board || [], personal: {}, colors: null, rev: 0 } };
}
const OWN = { base: '#1F6FEB', secondary: '#F2F2F0', accent: '#FFB000' };
const OWN2 = { base: '#0F8A5F', secondary: '#F2F2F0', accent: '#FFB000' };
const GENERIC = SL.ENTRY_DESIGNS.map(d => d.id), NEW = ['split', 'stripe', 'fade', 'band'];

async function carChecks() {
  add('a founded team chooses from six designs, none of them a 2026 race livery', GENERIC.length === 6 && !GENERIC.includes('real') && NEW.every(id => GENERIC.includes(id)), GENERIC.join(', '));
  const hs = {};
  for (const design of GENERIC) {
    const tv = founded({ design, own: OWN, drivers: ['hulkenberg', 'bortoleto'] });
    // through the game's own path (getLivery: preload, paint, load what was missing, paint again)
    const L = LV.getLivery(tv, { quality: 'med', number: 27 }); await L.ready;
    const d = pixels(L.canvas), sb = share(d, OWN.base), ss = share(d, OWN.secondary), sa = share(d, OWN.accent), boxes = LV.liveryBoxes(L.canvas);
    hs[design] = fnv(d);
    if (NEW.includes(design)) add(`car, ${design}: painted in the team's three colours`, sb > 0.04 && ss > 0.002 && sa > 0.0004, `base ${(sb * 100).toFixed(1)}%, second ${(ss * 100).toFixed(2)}%, accent ${(sa * 100).toFixed(2)}%`);
    else add(`car, ${design}: carries the team's colours`, sb + ss + sa > 0.004, `base ${(sb * 100).toFixed(1)}%, second ${(ss * 100).toFixed(2)}%, accent ${(sa * 100).toFixed(2)}%`);
    add(`car, ${design}: the title partner and the team badge are on it`, boxes.some(b => b.tag === 'sidepod') && boxes.some(b => b.tag === 'ident'), boxes.length + ' marks');
    if (L.release) L.release();
    // other colours, another paint
    const B = await atlas(founded({ design, own: OWN2, drivers: ['hulkenberg', 'bortoleto'] }), 27);
    add(`car, ${design}: another base colour gives another car`, hash(B) !== hs[design] && share(pixels(B), OWN2.base) > 0.001);
    // every position of the car sold
    const F = await atlas(founded({ design, own: OWN, full: true, drivers: ['hulkenberg', 'bortoleto'] }), 27), hit = collisions(F), fb = LV.liveryBoxes(F), tags = new Set(fb.map(b => b.tag));
    const lost = CAR_IDS.filter(id => !tags.has(id) && id !== 'wheelCover');      // the wheel cover is on the wheels, not on the body atlas
    add(`car, ${design}: every car position sold, none over another mark`, !hit.length, hit.length ? hit.join('; ') : fb.length + ' marks');
    add(`car, ${design}: every sold car position is painted`, !lost.length, lost.length ? 'not on the atlas: ' + lost.join(', ') : (CAR_IDS.length - 1) + ' positions');
  }
  add('car: the six designs are six different cars', new Set(Object.values(hs)).size === 6, Object.entries(hs).map(([k, v]) => k + ' ' + v).join(', '));

  // the badge: drawn from the record, so another code is another car, and painting one team does not change the other
  const a1 = hash(await atlas(founded({ design: 'split', own: OWN, code: 'APX' }), 27)), z = hash(await atlas(founded({ design: 'split', own: OWN, code: 'ZQR', name: 'Zenith Quattro Racing' }), 27)), a2 = hash(await atlas(founded({ design: 'split', own: OWN, code: 'APX' }), 27));
  add('badge: another code is another car, the first paints the same again', a1 !== z && a1 === a2);
  const lg = LV.findTeamLogo('team12');
  add('badge: the team mark of a founded team is its drawn badge', !!lg && lg.badge === true && lg.width === 384 && lg.height === 256, lg ? `${lg.width}x${lg.height}` : 'none');
  add('badge: a 2026 team has no badge signature in its cache keys', TEAMS.every(t => LV.badgeKey(t) === '' && !/\|[a-z0-9]{4,8}$/.test(LV.liveryKey(t, 16))));
  {
    const k0 = LV.liveryKey(founded({ design: 'band', own: OWN }), 27), k1 = LV.liveryKey(founded({ design: 'band', own: Object.assign({}, OWN, { secondary: '#101010' }) }), 27), k2 = LV.liveryKey(founded({ design: 'band', own: Object.assign({}, OWN, { accent: '#FF0000' }) }), 27), k3 = LV.liveryKey(founded({ design: 'band', own: OWN, code: 'ZQR' }), 27);
    add('cache: the key of a founded car changes with each of its colours and with its badge', new Set([k0, k1, k2, k3]).size === 4 && k0 === LV.liveryKey(founded({ design: 'band', own: OWN }), 27));
  }
  // no number given (the showroom of the builder before drivers are signed), no design, no livery at all
  { const A = await atlas(founded({ design: 'fade', own: OWN }), null); add('car: no driver and no number paints', inked(A) > 0.9 && LV.liveryBoxes(A).some(b => b.tag === 'ident')); }
  { const A = await atlas(founded({ design: null, own: OWN }), 27); add('car: a founded team with no design chosen still paints in its colours', inked(A) > 0.9 && share(pixels(A), OWN.base) > 0.01, `base ${(share(pixels(A), OWN.base) * 100).toFixed(1)}%`); }
  { const A = await atlas({ id: 'team12', name: 'Apex Grand Prix', code: 'APX', color: '#1F6FEB', color2: '#FFB000' }, 27); add('car: a bare record (id, name, code, colours) paints', inked(A) > 0.9); }
  { const A = await atlas(founded({ design: 'stripe', title: null, name: 'Rolex Racing' }), 5); add('car: no title partner, colours from the brand in the name', inked(A) > 0.9 && share(pixels(A), '#006039') > 0.04); }
}

async function kitChecks() {
  const tv = founded({ design: 'split', own: OWN, kit: true }), hulk = driverById.hulkenberg;
  const sheets = [
    ['driver, nobody signed', 640, 420, c => K2.renderDriver(c, tv, null, { view: 'both' })],
    ['driver', 640, 420, c => K2.renderDriver(c, tv, hulk, { view: 'both' })],
    ['team wear', 640, 420, c => K2.renderTeamWear(c, tv, {})],
    ['helmet', 640, 300, c => K2.renderHelmet(c, tv, hulk, { view: 'all' })],
    ['helmet, nobody signed', 640, 300, c => K2.renderHelmet(c, tv, null, { view: 'all' })],
    ['garage sheet', 640, 420, c => K2.renderGarage(c, tv, {})],
    ...K2.GARAGE_SCENES.map(sc => ['scene ' + sc, 640, 420, c => K2.renderGarage(c, tv, { scene: sc })]),
  ];
  const hk = {};
  for (const [name, w, h, fn] of sheets) {
    const c = mk(w, h, true, name), n0 = errors.length, r = await fn(c), ink = inked(c), spots = K2.kitSpots(c);
    hk[name] = hash(c);
    add(`kit, ${name}: draws for a founded team`, r === true && ink > 0.05 && errors.length === n0, `${(ink * 100).toFixed(0)}% inked, ${spots.length} positions`);
  }
  add('kit: the four scenes are the four known ones', K2.GARAGE_SCENES.join() === 'garage,pitwall,paddock,board');
  { const c = mk(640, 420), ok = await K2.renderDriver(c, founded({ design: 'split', own: OWN, kit: true, title: null }), hulk, { view: 'both' }), sp = K2.kitSpots(c); add('kit: the title partner is on the suit chest', ok && sp.some(q => q.id === 'suitChest') && hash(c) !== hk.driver); c.remove(); }
  // the kit follows the team's colours and carries its badge
  const other = founded({ design: 'split', own: OWN2, kit: true }), zq = founded({ design: 'split', own: OWN, kit: true, code: 'ZQR', name: 'Zenith Quattro Racing' });
  for (const [name, fn] of [['driver', (c, t) => K2.renderDriver(c, t, hulk, { view: 'both' })], ['team wear', (c, t) => K2.renderTeamWear(c, t, {})], ['scene garage', (c, t) => K2.renderGarage(c, t, { scene: 'garage' })], ['scene pitwall', (c, t) => K2.renderGarage(c, t, { scene: 'pitwall' })], ['scene paddock', (c, t) => K2.renderGarage(c, t, { scene: 'paddock' })]]) {
    const a = mk(640, 420), b = mk(640, 420); await fn(a, other); await fn(b, zq);
    add(`kit, ${name}: follows the team's colours`, hash(a) !== hk[name]);
    add(`kit, ${name}: carries the team's badge`, hash(b) !== hk[name]);
    a.remove(); b.remove();
  }
  const wc = K2.kitColors(tv);
  add('kit: wear colours of a founded team', !!wc && typeof wc === 'object' && JSON.stringify(wc) !== JSON.stringify(K2.kitColors(other)), JSON.stringify(wc).slice(0, 120));
  // the board with names on it
  { const c = mk(640, 420), names = BRANDS.slice(0, 12); const ok = await K2.renderGarage(c, founded({ design: 'split', own: OWN, board: names }), { scene: 'board' }); add('kit: the partner board of a founded team takes names', ok === true && inked(c) > 0.05); c.remove(); }
  // a bare record
  { const c = mk(640, 420), n0 = errors.length, ok = await K2.renderDriver(c, { id: 'team12', name: 'Apex Grand Prix', code: 'APX', color: '#1F6FEB', color2: '#FFB000' }, null, { view: 'both' }); add('kit: a bare record (id, name, code, colours) draws', ok === true && inked(c) > 0.05 && errors.length === n0); c.remove(); }
}

async function helmetChecks() {
  const tv = founded({ design: 'split', own: OWN }), hulk = driverById.hulkenberg, ham = driverById.hamilton;
  const s = await skin(hulk, tv); add('helmet: a driver of a founded team gets a skin', inked(s.canvas) > 0.9);
  add('helmet: the skin key changes with the badge and the colours', new Set([HM.helmetSkinKey(hulk, tv), HM.helmetSkinKey(hulk, founded({ design: 'split', own: OWN, code: 'ZQR' })), HM.helmetSkinKey(hulk, founded({ design: 'split', own: OWN2 }))]).size === 3);
  // Hamilton's crown: where his helmet is the same on Ferrari and on McLaren (the official mark and wordmark and their plate), it
  // is the same on the founded team
  const vis = id => Object.assign({}, teamById[id], { livery: Object.assign({}, teamById[id].livery, { slots: LV.defaultSlots(id), rev: 1 }) });
  const SA = await skin(ham, vis('ferrari')), SB = await skin(ham, vis('mclaren')), SC = await skin(ham, tv), A = SA.canvas, B = SB.canvas, C = SC.canvas;
  const uv = HM.helmetTopUV(0, 0), W = A.width, r = Math.round(W * 0.12), x0 = Math.round(uv[0] * W) - r, y0 = Math.round((1 - uv[1]) * W) - r;
  const g = cv => cv.getContext('2d', { willReadFrequently: true }).getImageData(x0, y0, 2 * r, 2 * r).data;
  let da = g(A), db = g(B), dc = g(C), same = 0, kept = 0;
  const eq = (p, q, i) => Math.abs(p[i] - q[i]) <= 2 && Math.abs(p[i + 1] - q[i + 1]) <= 2 && Math.abs(p[i + 2] - q[i + 2]) <= 2;
  for (let i = 0; i < da.length; i += 4) if (eq(da, db, i)) { same++; if (eq(da, dc, i)) kept++; }
  if (same < 2000) {      // the top is mapped with v down on this build: read the patch the other way up
    const y1 = Math.round(uv[1] * W) - r, g2 = cv => cv.getContext('2d', { willReadFrequently: true }).getImageData(x0, y1, 2 * r, 2 * r).data;
    da = g2(A); db = g2(B); dc = g2(C); same = 0; kept = 0;
    for (let i = 0; i < da.length; i += 4) if (eq(da, db, i)) { same++; if (eq(da, dc, i)) kept++; }
  }
  // the patch is the crown and not plain paint: a good part of it is the ink of the mark and the wordmark
  const tone = {}; for (let i = 0; i < dc.length; i += 4) { const k = (dc[i] >> 3) + ',' + (dc[i + 1] >> 3) + ',' + (dc[i + 2] >> 3); tone[k] = (tone[k] || 0) + 1; }
  const ink = dc.length / 4 - Math.max(...Object.values(tone));
  add('helmet: Hamilton keeps the Perplexity crown on a founded team', HM.crownReady(ham) && same > 2000 && kept / same > 0.995 && ink > 1500, `${kept} of ${same} crown texels equal, ${ink} of them ink`);
  const top = mk(240, 240, true, 'Hamilton, founded team, top'); top.width = top.height = 480; top.getContext('2d').drawImage(HM.rasterHelmet(SC, 'top', 480), 0, 0);
}

async function cardChecks() {
  // design cards and the badge, as the UI shows them (an <img> with the data URL)
  const hs = [], row = document.createElement('div'); row.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;padding:6px;background:#0d0f13'; grid.appendChild(row);
  for (const d of SL.ENTRY_DESIGNS) {
    const url = SL.designThumb(d.id, OWN), im = await loadImg(url);
    if (!im) { add(`thumb ${d.id}: loads as an image`, false); continue; }
    const c = document.createElement('canvas'); c.width = 320; c.height = 128; c.getContext('2d').drawImage(im, 0, 0, 320, 128); c.style.cssText = 'width:160px;height:64px'; row.appendChild(c);
    hs.push(hash(c));
    add(`thumb ${d.id}: loads as an image of 160 by 64 and shows the team's colours`, im.naturalWidth === 160 && im.naturalHeight === 64 && inked(c) > 0.1 && share(pixels(c), OWN.base) + share(pixels(c), OWN.accent) > (d.id === 'stealth' ? 0.001 : 0.01), `${im.naturalWidth}x${im.naturalHeight}, ${(inked(c) * 100).toFixed(0)}% inked`);
  }
  add('thumbs: every design card is a different picture', new Set(hs).size === SL.ENTRY_DESIGNS.length, hs.length + ' cards');
  const bh = [];
  for (const [w, h] of [[26, 18], [52, 36], [104, 64]]) for (const def of [founded({ own: OWN }), founded({ own: OWN2, code: 'ZQR' }), { id: 'team12' }]) {
    const im = await loadImg(SL.teamBadge(def));
    if (!im) { add('badge: loads as an image', false); continue; }
    const c = document.createElement('canvas'); c.width = w * 2; c.height = h * 2; c.getContext('2d').drawImage(im, 0, 0, w * 2, h * 2); c.style.cssText = `width:${w}px;height:${h}px`; row.appendChild(c);
    bh.push([im.naturalWidth / im.naturalHeight, inked(c), hash(c)]);
  }
  add('badge: loads as an image, 3 to 2, at every size the UI draws it', bh.length === 9 && bh.every(b => Math.abs(b[0] - 1.5) < 0.01 && b[1] > 0.8), bh.map(b => (b[1] * 100).toFixed(0) + '%').join(' '));
  add('badge: two teams, two badges', bh.length === 9 && bh[0][2] !== bh[1][2]);
}

(async () => {
  try {
    await LV.preloadLiveryAssets(); await HM.preloadHelmetAssets();
    await carChecks(); await kitChecks(); await helmetChecks(); await cardChecks();
  } catch (e) { errors.push('run: ' + (e && e.stack || e)); }
  const okAll = !errors.length && cases.every(c => c.ok);
  out.textContent = cases.map(c => (c.ok ? 'ok   ' : 'FAIL ') + c.name + (c.note ? '  ' + c.note : '')).join('\n') + (errors.length ? '\nerrors:\n' + errors.join('\n') : '') + '\n' + (okAll ? 'OK' : 'FAILED');
  window.__u12 = { ok: okAll, cases, errors };
})();
