// fm_livery_artist: update 16 checks that need a canvas (no WebGL). Run through tests/fm_livery_artist-u16.mjs.
//   reg    what every team paints with the five new positions empty: the atlas outside the two frames update 16 added, helmet
//          skins and the driver sheet as pixel hashes. The test loads this page twice, once with the six painter files as
//          they were before update 16, and compares the two lists
//   cases  the frames of the halo front and of the steering wheel, the five positions sold on the user's Aston Martin and on
//          every 2026 team, the car model (the hoop face and the wheel's top deck read from the new frames), and the maker's
//          badge on the tip of the nose of a team named after a maker
// window.__u16 = { ok, reg: { name: hash }, cases: [{ name, ok, note }], errors }
import { TEAMS, teamById, driverById } from '../js/data/season.js';
import { engineById } from '../js/data/paddock.js';
import * as SL from '../js/livery-slots.js';
import * as LV from '../js/livery.js';
import * as K2 from '../js/kit2d.js';
import * as HM from '../js/helmet.js';
import { createCar } from '../js/car.js';
import { CUR6_VISUAL } from './fm_livery_artist-cur6.js';

const Q = new URLSearchParams(location.search), BASE = Q.get('base') === '1';
const errors = [];
window.addEventListener('error', e => errors.push(String(e.message)));
window.addEventListener('unhandledrejection', e => errors.push(String(e.reason && e.reason.message || e.reason)));
const cases = [], add = (name, ok, note) => cases.push({ name, ok: !!ok, note: note || '' });
const reg = {}, grid = document.getElementById('grid'), out = document.getElementById('out');
const SIZE = 2048, PPM = 2048 / 5.7, ZMIN = -2.65;
const ROW_AUX = 2 * 1.25 * PPM + 2.0 * PPM, ROW_T = 2 * 1.25 * PPM;
// the two frames update 16 added to the atlas, in px of the 2048 atlas (js/livery.js: FRAMES.HF and FRAMES.SW). Empty before.
const HF = [540, ROW_AUX + 376, 604, 53], SW = [380, ROW_AUX + 264, 144, 58];
const NEW = ['haloFront', 'haloFrontLeft', 'haloFrontRight', 'cockpitFront', 'steeringWheel'];
const TEST = { haloFront: 'santander', haloFrontLeft: 'apple', haloFrontRight: 'nvidia', cockpitFront: 'americanexpress', steeringWheel: 'grandseiko' };

function fnv(d) { let h = 0x811c9dc5; for (let i = 0; i < d.length; i++) { h ^= d[i]; h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(16).padStart(8, '0'); }
const pixels = cv => cv.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, cv.width, cv.height).data;
const hash = cv => fnv(pixels(cv));
function without(cv, rects) {
  const c = document.createElement('canvas'); c.width = cv.width; c.height = cv.height;
  const x = c.getContext('2d', { willReadFrequently: true }), k = cv.width / 2048; x.drawImage(cv, 0, 0);
  for (const r of rects) x.clearRect(Math.floor((r[0] - 2) * k), Math.floor((r[1] - 2) * k), Math.ceil((r[2] + 4) * k), Math.ceil((r[3] + 4) * k));
  return x.getImageData(0, 0, c.width, c.height).data;
}
const lin = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
const lum = (r, g, b) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
const bbox = quad => { const xs = quad.map(p => p[0]), ys = quad.map(p => p[1]); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; };
/** The commonest colour of a box of the atlas and the share of its pixels that stand off it by 3:1 or more. */
function readable(cv, quad) {
  const b = bbox(quad), x0 = Math.max(0, Math.floor(b[0])), y0 = Math.max(0, Math.floor(b[1])), w = Math.max(1, Math.ceil(b[2]) - x0), h = Math.max(1, Math.ceil(b[3]) - y0);
  const d = cv.getContext('2d', { willReadFrequently: true }).getImageData(x0, y0, w, h).data, tone = new Map();
  for (let i = 0; i < d.length; i += 4) { const k = (d[i] >> 3) << 10 | (d[i + 1] >> 3) << 5 | (d[i + 2] >> 3); tone.set(k, (tone.get(k) || 0) + 1); }
  let top = 0, n = -1; for (const [k, c] of tone) if (c > n) { n = c; top = k; }
  const paint = [((top >> 10) & 31) * 8 + 4, ((top >> 5) & 31) * 8 + 4, (top & 31) * 8 + 4], Lp = lum(...paint) + 0.05;
  let ink = 0; for (let i = 0; i < d.length; i += 4) { const L = lum(d[i], d[i + 1], d[i + 2]) + 0.05; if ((L > Lp ? L / Lp : Lp / L) >= 3) ink++; }
  return { ink: ink / (d.length / 4), paint };
}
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
/** Every pair of marks on a painted atlas where one of the ids given lies over another mark. */
function collisions(cv, ids) {
  const B = LV.liveryBoxes(cv), out = [];
  for (let i = 0; i < B.length; i++) for (let j = 0; j < B.length; j++) {
    if (i === j || !ids.includes(B[i].tag) || B[i].tag === B[j].tag) continue;
    if (overlap(B[i].quad, B[j].quad, 2)) out.push(`${B[i].tag} over ${B[j].tag || 'a painted mark'}`);
  }
  return [...new Set(out)];
}
const inside = (quad, r, pad = 1) => quad.every(p => p[0] >= r[0] - pad && p[0] <= r[0] + r[2] + pad && p[1] >= r[1] - pad && p[1] <= r[1] + r[3] + pad);
// a quad of the top frame in metres: [z0, z1, x0, x1] (x = across the car)
const topM = quad => { const b = bbox(quad); return [b[0] / PPM + ZMIN, b[2] / PPM + ZMIN, -(b[3] - ROW_T - PPM) / PPM, -(b[1] - ROW_T - PPM) / PPM]; };
/** The colours of a rect of the atlas: { n (distinct, ignoring the 1 px edge), first: [r, g, b] }. */
function tones(cv, r) {
  const d = cv.getContext('2d', { willReadFrequently: true }).getImageData(Math.ceil(r[0]) + 1, Math.ceil(r[1]) + 1, Math.floor(r[2]) - 2, Math.floor(r[3]) - 2).data, set = new Set();
  for (let i = 0; i < d.length; i += 4) set.add(d[i] << 16 | d[i + 1] << 8 | d[i + 2]);
  return { n: set.size, first: [d[0], d[1], d[2]] };
}
function visual(teamId, extra, slots) {
  const t = teamById[teamId], s = Object.assign(LV.defaultSlots ? LV.defaultSlots(t.id) : SL.defaultSlots(t.id), slots || {});
  return Object.assign({}, t, { livery: Object.assign({}, t.livery, { slots: s, rev: 1 }, extra || {}) });
}
const sold = (tv, extra) => { const s = Object.assign({}, tv.livery.slots, extra), lv = Object.assign({}, tv.livery, { slots: s, rev: (tv.livery.rev || 1) + 1 }); if (Array.isArray(lv.partners)) lv.partners = [...new Set([...lv.partners, ...Object.values(extra).filter(Boolean)])]; return Object.assign({}, tv, { livery: lv }); };
async function gameAtlas(tv, num) { const L = LV.getLivery(tv, { quality: 'high', number: num }); await L.ready; return L.canvas; }
async function skin(driver, tv) {
  let s = null;
  for (let k = 0; k < 6; k++) { const miss = LV.withMissing(() => { s = HM.paintHelmetSkin(driver, tv, 1024); }); if (!(await LV.loadMissing(miss))) break; }
  return s.canvas;
}
function show(cv, label, crop, scale) {
  const c = document.createElement('canvas'), r = crop || [0, 0, cv.width, cv.height], k = scale || 1;
  c.width = Math.round(r[2] * k); c.height = Math.round(r[3] * k); c.getContext('2d').drawImage(cv, r[0], r[1], r[2], r[3], 0, 0, c.width, c.height);
  const f = document.createElement('div'); f.appendChild(c); const t = document.createElement('div'); t.textContent = label; f.appendChild(t); grid.appendChild(f);
}
// A founded team: named after a brand (identity) or not, in a generic design.
function founded(o) {
  const identity = o.identity || null, auto = SL.autoLivery({ name: o.name, engine: o.engine, title: o.title || null, follow: o.title ? 'title' : 'name', brand: identity });
  const slots = {}; for (const id of SL.SLOT_IDS) slots[id] = null;
  if (o.title) for (const id of SL.identitySlots('title').slice(0, 4)) slots[id] = o.title;
  if (identity && identity !== o.title) for (const id of SL.identitySlots(o.title ? 'second' : 'title')) slots[id] = identity;
  Object.assign(slots, o.slots || {});
  return { id: 'team12', name: o.name, short: o.name.split(' ')[0], code: o.code, chassis: o.code + '01', pu: o.engine, color: auto.color, color2: auto.color2, custom: true,
    ...(identity ? { identity } : {}), drivers: ['hulkenberg', 'bortoleto'],
    livery: { base: auto.colors.base, secondary: auto.colors.secondary, accent: auto.colors.accent, finish: auto.finish, design: o.design || auto.design, slots,
      partners: [...new Set(Object.values(slots).filter(Boolean))], board: [], personal: {}, colors: null, rev: 0 } };
}
const LOOK = SL.TEAM_LOOKS.alpine.gucci, GUCCI = { look: LOOK.id, logo: LOOK.logo, color: LOOK.color, color2: LOOK.color2 };
const cur6 = () => JSON.parse(JSON.stringify(CUR6_VISUAL));
const PLAIN = { name: 'Apex Racing', code: 'APX', engine: 'ferrari' };

async function regression() {
  const list = TEAMS.map(t => ({ name: t.id, tv: visual(t.id) }));
  list.push({ name: 'alpine as Gucci Racing', tv: Object.assign(visual('alpine'), GUCCI) });
  list.push({ name: "the user's Aston Martin", tv: cur6() });
  for (const d of SL.ENTRY_DESIGNS) list.push({ name: 'a founded team, ' + d.id, tv: founded({ ...PLAIN, design: d.id, slots: { sidepod: 'dhl', noseTip: 'santander', halo: 'rolex' } }) });
  for (const { name, tv } of list) {
    const d = driverById[tv.drivers[0]], A = await gameAtlas(tv, d ? d.num : 27);
    reg['atlas ' + name] = fnv(without(A, [HF, SW]));
    if (d) reg['helmet ' + name + ' ' + d.id] = hash(await skin(d, tv));
  }
  for (const id of ['astonmartin', 'ferrari', 'alpine']) reg['helmet hamilton at ' + id] = hash(await skin(driverById.hamilton, visual(id)));
  reg['helmet hamilton, the user\'s Aston Martin'] = hash(await skin(driverById.hamilton, cur6()));
  const k = document.createElement('canvas'); k.style.width = '520px'; k.style.height = '400px'; k.style.display = 'none'; grid.appendChild(k); k.width = 520; k.height = 400;
  await K2.renderDriver(k, cur6(), driverById.hamilton, { view: 'both' });
  reg['driver sheet, Hamilton at the user\'s Aston Martin'] = hash(k) + ' ' + JSON.stringify(K2.kitSpots(k).map(q => [q.id, q.brand || null]));
}

// ---------------------------------------------------------------------------------------------------------
function frameChecks() {
  const F = LV.FRAMES, hf = F.HF.rect, sw = F.SW.rect;
  add('frames: HF and SW are where this page expects them', hf.every((v, i) => Math.abs(v - HF[i]) < 1e-6) && sw.every((v, i) => Math.abs(v - SW[i]) < 1e-6));
  const cut = (a, b) => a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3];
  const hit = []; for (const n of ['HF', 'SW']) for (const [m, f] of Object.entries(F)) if (m !== n && f.rect && cut(F[n].rect, f.rect)) hit.push(n + ' over ' + m);
  add('frames: HF and SW lie inside the atlas and over no other frame', !hit.length && [hf, sw].every(r => r[0] >= 0 && r[1] >= 0 && r[0] + r[2] <= 2048 && r[1] + r[3] <= 2048), hit.join(', ') || Object.keys(F).join(' '));
  const R = LV.HALO_RING, c = LV.haloFrontAt(0, 0.872, 0.80, {}), l = LV.haloFrontAt(0.075, 0.871, 0.785, {}), r = LV.haloFrontAt(-0.075, 0.871, 0.785, {});
  add('halo front: the ring ends at the front centre, and the run along the hoop is 0 there, positive to the car\'s left', R[R.length - 1][0] === 0 && Math.abs(c.s) < 1e-3 && Math.abs(c.cz - 0.80) < 2e-3 && l.s > 0.05 && Math.abs(l.s + r.s) < 1e-3 && c.nz > 0.99, `s ${c.s.toFixed(4)}, ${l.s.toFixed(3)}, ${r.s.toFixed(3)}`);
  add('halo front: only the face towards the driver is charted to HF', LV.haloFrontFaces(0, 0, -1, 0, 0.872, 0.766) && LV.haloFrontFaces(0, -0.5, -0.87, 0, 0.86, 0.77) && !LV.haloFrontFaces(0, 0, 1, 0, 0.872, 0.834) && !LV.haloFrontFaces(0, 1, 0, 0, 0.8925, 0.80)
    && !LV.haloFrontFaces(0, -1, 0, 0, 0.8515, 0.80) && !LV.haloFrontFaces(-1, 0, 0, 0.26, 0.812, 0.34) && !LV.haloFrontFaces(0, 0, -1, 0.268, 0.705, -0.14));
  const uv = (n, x, y, z) => { const o = [0, 0]; LV.frameUV(n, x, y, z, o); return [o[0] * 2048, (1 - o[1]) * 2048]; };
  const pl = uv('HF', 0.075, 0.871, 0.75), pr = uv('HF', -0.075, 0.871, 0.75), pc = uv('HF', 0, 0.872, 0.766);
  add('halo front: the driver\'s left is the left of the frame, so a mark reads from the cockpit', pl[0] < pc[0] && pc[0] < pr[0] && Math.abs(pc[0] - 842) < 1 && [pl, pc, pr].every(p => inside([p], HF)), [pl, pc, pr].map(p => p.map(v => v.toFixed(0)).join(',')).join(' '));
  const W = LV.WHEEL_TOP, wl = uv('SW', W.w / 2, W.y, W.z), wr = uv('SW', -W.w / 2, W.y, W.z), wf = uv('SW', 0, W.y, W.z + W.d / 2), wb = uv('SW', 0, W.y, W.z - W.d / 2);
  add('steering wheel: the top deck maps into SW, the driver\'s left on the left, the edge towards him at the bottom', wl[0] < wr[0] && wb[1] > wf[1] && [wl, wr, wf, wb].every(p => inside([p], SW)), [wl, wr, wf, wb].map(p => p.map(v => v.toFixed(0)).join(',')).join(' '));
}

async function astonChecks() {
  const tv = cur6(), ham = driverById.hamilton;
  add('the user\'s Aston Martin: the five new positions are empty, his partners are in place', NEW.every(id => SL.resolveSlots(tv)[id] === null) && SL.resolveSlots(tv).halo === 'grandseiko' && SL.resolveSlots(tv).haloSide === 'nvidia' && SL.resolveSlots(tv).chassisTop === 'americanexpress' && SL.resolveSlots(tv).noseTip === 'grandseiko');
  const A = await gameAtlas(tv, ham.num), B0 = LV.liveryBoxes(A);
  const hf = tones(A, HF), sw = tones(A, SW);
  add('empty: nothing is painted for the five positions', !B0.some(b => NEW.includes(b.tag)));
  add('empty: the hoop face is plain halo paint, the wheel deck plain carbon', hf.n === 1 && sw.n === 1 && lum(...sw.first) < 0.01 && hf.first[1] > hf.first[0], `HF rgb(${hf.first.join(',')}), SW rgb(${sw.first.join(',')})`);
  const keep = document.createElement('canvas'); keep.width = keep.height = 2048; keep.getContext('2d').drawImage(A, 0, 0);
  const tv2 = sold(tv, TEST), A2 = await gameAtlas(tv2, ham.num), B = LV.liveryBoxes(A2);
  show(A2, 'the user\'s Aston Martin with test brands: frames HF and SW', [370, Math.floor(ROW_AUX + 258), 790, 176], 1.4);
  show(A2, 'the body ahead of the cockpit (top view, nose to the right)', [Math.round((0.6 - ZMIN) * PPM), Math.round(ROW_T + PPM - 0.2 * PPM), Math.round(1.1 * PPM), Math.round(0.4 * PPM)], 2);
  for (const id of NEW) {
    const bs = B.filter(b => b.tag === id), r = bs.map(b => readable(A2, b.quad));
    const where = id === 'steeringWheel' ? bs.every(b => inside(b.quad, SW)) : id === 'cockpitFront' ? bs.every(b => { const m = topM(b.quad); return m[0] >= 0.82 && m[1] <= 0.957 && m[2] >= -0.13 && m[3] <= 0.13; }) : bs.every(b => inside(b.quad, HF));
    add(`sold, ${id}: ${TEST[id]} is painted once, in its place, and reads on the paint`, bs.length === 1 && where && r.every(q => q.ink >= 0.03), bs.map((b, i) => `${bbox(b.quad).map(v => v.toFixed(0)).join(',')} ink ${(r[i].ink * 100).toFixed(0)}%`).join('; '));
  }
  const bx = id => bbox(B.find(b => b.tag === id).quad);
  add('sold: left, centre and right stand in that order on the hoop, with clear paint between them', bx('haloFrontLeft')[2] + 8 < bx('haloFront')[0] && bx('haloFront')[2] + 8 < bx('haloFrontRight')[0], `${bx('haloFrontLeft')[2].toFixed(0)} | ${bx('haloFront')[0].toFixed(0)}..${bx('haloFront')[2].toFixed(0)} | ${bx('haloFrontRight')[0].toFixed(0)}`);
  const col = collisions(A2, NEW);
  add('sold: none of the five lies over another mark', !col.length, col.join(', '));
  const ct = topM(B.find(b => b.tag === 'chassisTop').quad), cf = topM(B.find(b => b.tag === 'cockpitFront').quad);
  add('sold: cockpitFront sits behind chassisTop with clear body between them', cf[1] + 0.05 < ct[0], `cockpitFront z ${cf[0].toFixed(3)}..${cf[1].toFixed(3)}, chassisTop z ${ct[0].toFixed(3)}..${ct[1].toFixed(3)}`);
  // nothing else moved: outside the boxes of the five marks the two atlases are the same picture
  const rects = B.filter(b => NEW.includes(b.tag)).map(b => { const q = bbox(b.quad); return [q[0] - 3, q[1] - 3, q[2] - q[0] + 6, q[3] - q[1] + 6]; });
  add('sold: outside the five marks the atlas is the same as before, pixel for pixel', fnv(without(keep, rects)) === fnv(without(A2, rects)));
  const old = B0.filter(b => !NEW.includes(b.tag)).map(b => b.tag + bbox(b.quad).map(v => v.toFixed(1)).join()), now = B.filter(b => !NEW.includes(b.tag)).map(b => b.tag + bbox(b.quad).map(v => v.toFixed(1)).join());
  add('sold: every mark he placed is where it was', old.length > 20 && JSON.stringify(old) === JSON.stringify(now), old.length + ' marks');
  add('cache: the key of the car changes with each of the five', new Set([LV.liveryKey(tv, 44), ...NEW.map(id => LV.liveryKey(sold(tv, { [id]: TEST[id] }), 44))]).size === 6);
  add('Hamilton: the helmet does not change with the five positions', hash(await skin(ham, tv)) === hash(await skin(ham, tv2)) && HM.helmetSkinKey(ham, tv) === HM.helmetSkinKey(ham, tv2));

  // the model: the wheel's top deck and the hoop face read from the new frames
  const car = createCar({ team: tv2, driver: ham, quality: 'high' }); if (car.ready) await car.ready;
  let top = null, steer = null, body = null; car.group.traverse(o => { if (o.name === 'steering-top') top = o; if (o.name === 'steering') steer = o; if (!body && o.isMesh && o.geometry && o.geometry.attributes.uv && o.geometry.attributes.position.count > 5000) body = o; });
  const uvIn = (g, r, i) => { const u = g.attributes.uv.getX(i) * 2048, v = (1 - g.attributes.uv.getY(i)) * 2048; return u >= r[0] - 0.5 && u <= r[0] + r[2] + 0.5 && v >= r[1] - 0.5 && v <= r[1] + r[3] + 0.5; };
  let all = !!top; if (top) for (let i = 0; i < top.geometry.attributes.uv.count; i++) if (!uvIn(top.geometry, SW, i)) all = false;
  add('model: the wheel has a top deck drawn from frame SW with the car\'s paint material', all && !!steer && top.parent === steer.parent && !!top.material.map && top.material.map.image === A2, top ? top.geometry.attributes.uv.count + ' vertices' : 'no mesh');
  let nHF = 0, xl = 0, xr = 0, back = 0;
  if (body) { const g = body.geometry, p = g.attributes.position, n = g.attributes.normal; for (let i = 0; i < p.count; i++) if (uvIn(g, HF, i)) { nHF++; if (p.getX(i) > 0.02) xl++; if (p.getX(i) < -0.02) xr++; if (n.getZ(i) > 0.3 || p.getZ(i) < 0.6 || p.getY(i) < 0.84) back++; } }
  add('model: the hoop face towards the driver is drawn from frame HF, on both sides of the centre, and nothing else is', nHF > 60 && xl > 20 && xr > 20 && back === 0, `${nHF} vertices, ${xl} left, ${xr} right, ${back} elsewhere`);
  car.dispose();
}

async function teamChecks() {
  // every 2026 team, Gucci Racing Alpine and the generic designs: the five sold next to a full car
  const list = TEAMS.map(t => ({ name: t.id, tv: visual(t.id) }));
  list.push({ name: 'alpine as Gucci Racing', tv: Object.assign(visual('alpine'), GUCCI) });
  for (const d of SL.ENTRY_DESIGNS) list.push({ name: 'a founded team, ' + d.id, tv: founded({ ...PLAIN, design: d.id, slots: { sidepod: 'dhl', nose: 'dhl', noseUpper: 'rolex', chassisTop: 'ibm', halo: 'rolex', haloSide: 'aws', cockpit: 'hp' } }) });
  const bad = { empty: [], lost: [], weak: [], over: [], plain: [] };
  for (const { name, tv } of list) {
    const num = (driverById[tv.drivers[0]] || {}).num || 27, A0 = await gameAtlas(tv, num), h0 = tones(A0, HF), s0 = tones(A0, SW);
    if (LV.liveryBoxes(A0).some(b => NEW.includes(b.tag))) bad.empty.push(name);
    if (h0.n !== 1 || s0.n !== 1) bad.plain.push(`${name} (${h0.n} colours on the hoop face)`);
    const A = await gameAtlas(sold(tv, { ...TEST, chassisTop: tv.livery.slots.chassisTop || 'ibm' }), num), B = LV.liveryBoxes(A);
    for (const id of NEW) { const bs = B.filter(b => b.tag === id); if (bs.length !== 1) bad.lost.push(`${name} ${id} x${bs.length}`); else if (readable(A, bs[0].quad).ink < 0.03) bad.weak.push(`${name} ${id}`); }
    for (const c of collisions(A, NEW)) bad.over.push(name + ': ' + c);
  }
  add(`${list.length} cars, empty: nothing painted for the five positions, the hoop face one colour, the wheel deck plain`, !bad.empty.length && !bad.plain.length, [...bad.empty, ...bad.plain].join('; '));
  add(`${list.length} cars, sold: each of the five is painted once`, !bad.lost.length, bad.lost.join('; '));
  add(`${list.length} cars, sold: each reads on the paint (3:1 or more)`, !bad.weak.length, bad.weak.join('; '));
  add(`${list.length} cars, sold: none lies over another mark`, !bad.over.length, bad.over.join('; '));
}

async function badgeChecks() {
  const makers = [['porsche', 'Porsche F1 Team', 'POR'], ['toyota', 'Toyota Gazoo Racing', 'TGR'], ['bmw', 'BMW F1 Team', 'BMW'], ['renault', 'Renault F1 Team', 'REN'], ['hyundai', 'Hyundai F1 Team', 'HYU'], ['audi', 'Audi F1 Team', 'AUD'], ['byd', 'BYD F1 Team', 'BYD']];
  for (const [b, name, code] of makers) {
    const eng = engineById[b] ? b : 'ferrari', want = !!SL.identityLogo({ identity: b }, { small: true });
    for (const tip of [null, 'grandseiko', 'santander']) {
      const tv = founded({ name, code, engine: eng, identity: b, slots: { noseTip: tip } }), A = await gameAtlas(tv, 27), B = LV.liveryBoxes(A);
      const bd = B.filter(x => x.tag === 'noseBadge'), nt = B.filter(x => x.tag === 'noseTip'), nm = B.filter(x => x.tag === 'num').map(x => topM(x.quad)).filter(m => m[0] > 2.2 && Math.abs(m[2] + m[3]) < 0.05);
      const what = `badge, ${b}${tip ? ' with ' + tip + ' on noseTip' : ''}`;
      if (!want) { add(`${what}: only a wide wordmark on file, no badge on the tip`, !bd.length && SL.noseBadge(tv) === null && (!tip || nt.length === 1)); continue; }
      const m = bd.length === 1 ? topM(bd[0].quad) : null, r = m ? readable(A, bd[0].quad) : null;
      add(`${what}: the real ${b} mark at the very tip of the nose, on the centre line, readable`, !!m && SL.noseBadge(tv) === b && m[0] >= 2.80 && m[1] <= 2.93 && m[1] > 2.88 && Math.abs(m[2] + m[3]) < 0.004 && m[3] - m[2] <= 0.112 && r.ink >= 0.03, m ? `z ${m[0].toFixed(3)}..${m[1].toFixed(3)}, ${((m[3] - m[2]) * 1000).toFixed(0)} mm wide, ink ${(r.ink * 100).toFixed(0)}%` : bd.length + ' boxes');
      if (tip && m) {
        const t = nt.length === 1 ? topM(nt[0].quad) : null;
        add(`${what}: the sponsor sits behind the badge and ahead of the race number, over neither`, !!t && t[1] + 0.02 <= m[0] && nm.length === 1 && nm[0][1] + 0.01 <= t[0] && !collisions(A, ['noseBadge', 'noseTip']).length, t ? `number to z ${nm.length ? nm[0][1].toFixed(3) : '?'}, noseTip z ${t[0].toFixed(3)}..${t[1].toFixed(3)}, badge from z ${m[0].toFixed(3)}` : nt.length + ' boxes');
      }
      if (b === 'porsche' && tip === 'santander') show(A, 'Porsche F1 Team: number, noseTip (Santander), crest on the tip (top view, nose to the right)', [Math.round((2.2 - ZMIN) * PPM), Math.round(ROW_T + PPM - 0.2 * PPM), Math.round(0.85 * PPM), Math.round(0.4 * PPM)], 2.4);
    }
  }
  for (const d of SL.ENTRY_DESIGNS) {
    const tv = founded({ name: 'Porsche F1 Team', code: 'POR', engine: 'porsche', identity: 'porsche', design: d.id }), A = await gameAtlas(tv, 27), bd = LV.liveryBoxes(A).filter(x => x.tag === 'noseBadge');
    add(`badge, Porsche in the design ${d.id}: on the tip, readable`, bd.length === 1 && readable(A, bd[0].quad).ink >= 0.03 && !collisions(A, ['noseBadge']).length, bd.length ? `ink ${(readable(A, bd[0].quad).ink * 100).toFixed(0)}%` : 'none');
  }
  const none = [];
  for (const t of TEAMS) if (LV.liveryBoxes(await gameAtlas(visual(t.id), 27)).some(x => x.tag === 'noseBadge') || SL.noseBadge(t)) none.push(t.id);
  const plain = founded({ ...PLAIN, slots: { noseTip: 'santander' } });
  if (LV.liveryBoxes(await gameAtlas(plain, 27)).some(x => x.tag === 'noseBadge') || SL.noseBadge(plain)) none.push('a founded team with no brand in its name');
  add('badge: the 2026 teams and a founded team with no brand in its name carry none', !none.length, none.join(', '));
  add('cache: the car of a team named after a maker has its own key', LV.liveryKey(founded({ name: 'Porsche F1 Team', code: 'POR', engine: 'porsche', identity: 'porsche' }), 27) !== LV.liveryKey(founded({ name: 'Porsche F1 Team', code: 'POR', engine: 'porsche' }), 27));
}

(async () => {
  try {
    await LV.preloadLiveryAssets(); await HM.preloadHelmetAssets();
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
    if (Q.get('reg') !== '0') await regression();
    if (!BASE) {
      const only = Q.get('only');
      if (!only || only === 'frame') frameChecks();
      if (!only || only === 'aston') await astonChecks();
      if (!only || only === 'teams') await teamChecks();
      if (!only || only === 'badge') await badgeChecks();
    }
  } catch (e) { errors.push(String(e && e.stack || e)); }
  const ok = !errors.length && cases.every(c => c.ok);
  out.textContent = cases.map(c => (c.ok ? 'ok   ' : 'FAIL ') + c.name + '  ' + c.note).join('\n') + (errors.length ? '\n' + errors.join('\n') : '');
  window.__u16 = { ok, reg, cases, errors };
})();
