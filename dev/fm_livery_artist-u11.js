// fm_livery_artist: update 11 checks that need a canvas (no WebGL). Run through tests/fm_livery_artist-u11.mjs.
//   reg    what every team paints with the new positions empty: atlas (outside the two frames update 11 added), 2D kit sheets and
//          helmet skins as pixel hashes. The test loads this page twice, once with the six painter files as they were before
//          update 11, and compares the two lists
//   cases  the new positions sold: where the ink went on the atlas, the four scenes of renderGarage, the partner board, a team id
//          no table knows, and the kit of a team that picks another paint than its look
// window.__u11 = { ok, reg: { name: hash }, cases: [{ name, ok, note }], errors }
import { TEAMS, teamById, driverById } from '../js/data/season.js';
import * as SL from '../js/livery-slots.js';
import * as LV from '../js/livery.js';
import * as K2 from '../js/kit2d.js';
import * as HM from '../js/helmet.js';

const Q = new URLSearchParams(location.search), BASE = Q.get('base') === '1';
const errors = [];
window.addEventListener('error', e => errors.push(String(e.message)));
window.addEventListener('unhandledrejection', e => errors.push(String(e.reason && e.reason.message || e.reason)));
const cases = [], add = (name, ok, note) => cases.push({ name, ok: !!ok, note: note || '' });
const reg = {}, grid = document.getElementById('grid'), out = document.getElementById('out');
const SIZE = 2048;
// the two frames update 11 added to the atlas, in px of the 2048 atlas (js/livery.js: FRAMES.HS and FRAMES.FI). Empty before.
const ROW_AUX = 2 * 1.25 * (2048 / 5.7) + 2.0 * (2048 / 5.7);
const NEW_FRAMES = [[1384, ROW_AUX + 308, 660, 56], [6, ROW_AUX + 254, 360, 175],
  [540, ROW_AUX + 376, 604, 53], [380, ROW_AUX + 264, 144, 58]];   // update 16: the hoop face (HF) and the wheel deck (SW), blank before

function fnv(d) { let h = 0x811c9dc5; for (let i = 0; i < d.length; i++) { h ^= d[i]; h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(16).padStart(8, '0'); }
const pixels = cv => cv.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, cv.width, cv.height).data;
const hash = cv => fnv(pixels(cv));
/** Hash of an atlas outside the two new frames (2 px of margin: the seam pass bleeds a frame's edge by a pixel). */
// Marks update 11 moved because they sat on other lettering (js/livery.js TEAM_GEOM): Aston Martin's engineFin was over the team
// name on the fin, Cadillac's floor under its lower sidepod partner. Metres on the side frames: [z0, z1, y0, y1]. The checks
// below prove the new places are clear; the comparison with the old build leaves these patches out.
const MOVED = { astonmartin: [[-1.63, -1.19, 0.68, 0.85]], cadillac: [[-0.46, 0.48, 0.135, 0.20]] };
const PPM = 2048 / 5.7, SIDE_H = 1.25 * PPM;
function hashOld(cv, teamId) {
  const c = document.createElement('canvas'); c.width = cv.width; c.height = cv.height;
  const x = c.getContext('2d', { willReadFrequently: true }), k = cv.width / 2048; x.drawImage(cv, 0, 0);
  const cut = r => x.clearRect(Math.floor((r[0] - 2) * k), Math.floor((r[1] - 2) * k), Math.ceil((r[2] + 4) * k), Math.ceil((r[3] + 4) * k));
  for (const r of NEW_FRAMES) cut(r);
  for (const m of MOVED[teamId] || []) {
    const x0 = (m[0] + 2.65) * PPM, x1 = (m[1] + 2.65) * PPM, y0 = SIDE_H - m[3] * PPM, y1 = SIDE_H - m[2] * PPM;
    cut([x0, y0, x1 - x0, y1 - y0]); cut([2048 - x1, y0 + SIDE_H, x1 - x0, y1 - y0]);        // left side, and the mirrored right side under it
  }
  return fnv(x.getImageData(0, 0, c.width, c.height).data);
}
/** The atlas as the game gets it (getLivery: preload, paint, load what was missing, paint again). */
async function gameAtlas(tv, num) { const L = LV.getLivery(tv, { quality: 'high', number: num }); await L.ready; return L.canvas; }
/** Do two quads overlap by more than a few pixels? (separating axes, so a rotated mark is judged by its own edges) */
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
  const B = LV.liveryBoxes(cv), pad = 3 * cv.width / 2048, out = [];
  for (let i = 0; i < B.length; i++) for (let j = i + 1; j < B.length; j++) {
    if ((!B[i].tag && !B[j].tag) || B[i].tag === B[j].tag) continue;
    if (overlap(B[i].quad, B[j].quad, pad)) out.push(`${B[i].tag || 'a painted mark'} over ${B[j].tag || 'a painted mark'}`);
  }
  return [...new Set(out)];
}
function visual(teamId, extra, slots) {
  const t = teamById[teamId], s = Object.assign(LV.defaultSlots(t.id), slots || {});
  const livery = Object.assign({}, t.livery, { slots: s, rev: 1 }, extra || {});
  return Object.assign({}, t, { livery });
}
async function atlas(tv, num, size) {
  if (LV.ensureLiveryAssets) await LV.ensureLiveryAssets(tv);
  const A = document.createElement('canvas'); A.width = A.height = size || SIZE;
  // the files a paint asks for are loaded and it is painted again until none is missing (the old build reports them from
  // ensureLiveryAssets alone, the new one from the paint as well)
  for (let k = 0; k < 6; k++) { const miss = LV.withMissing(() => LV.paintLivery(A, tv, [num])); if (!(await LV.loadMissing(miss))) break; }
  return A;
}
async function skin(driver, tv) {
  let s = null;
  for (let k = 0; k < 6; k++) { const miss = LV.withMissing(() => { s = HM.paintHelmetSkin(driver, tv, 1024); }); if (!(await LV.loadMissing(miss))) break; }
  return s.canvas;
}
function mk(w, h, show) { const c = document.createElement('canvas'); c.style.width = w + 'px'; c.style.height = h + 'px'; if (!show) c.style.display = 'none'; grid.appendChild(c); if (!show) { c.width = w; c.height = h; } return c; }
async function kit(tv, drv) {
  const a = mk(520, 400), b = mk(520, 400), c = mk(520, 400);
  await K2.renderDriver(a, tv, drv, { view: 'both' }); await K2.renderTeamWear(b, tv, {}); await K2.renderGarage(c, tv, {});
  return { driver: a, wear: b, garage: c };
}
const LOOK = SL.TEAM_LOOKS.alpine.gucci, ON = { look: LOOK.id, logo: LOOK.logo, color: LOOK.color, color2: LOOK.color2 };
/** The visuals every check runs on: the 11 teams as in 2026, Gucci Racing Alpine, and the player's team of each real career. */
function visuals() {
  const out = TEAMS.map(t => ({ name: t.id, tv: visual(t.id) }));
  out.push({ name: 'alpine as Gucci Racing', tv: Object.assign(visual('alpine'), ON) });
  for (const [code, s] of Object.entries(window.__SAVES || {})) {
    if (!teamById[s.id]) continue;
    const slots = {}; for (const id of Object.keys(LV.defaultSlots(s.id))) slots[id] = s.slots[id] || null;
    out.push({ name: `career ${code} (${s.id})`, tv: visual(s.id, { partners: [...new Set(Object.values(slots).filter(Boolean))], colors: s.colors, design: s.design }, slots), save: true });
  }
  return out;
}

async function regression() {
  for (const { name, tv } of visuals()) {
    const d = driverById[tv.drivers[0]], d2 = driverById[tv.drivers[1]];
    reg['atlas ' + name] = hashOld(await gameAtlas(tv, d.num), tv.id);
    const k = await kit(tv, d);
    for (const n of Object.keys(k)) { reg[`kit ${n} ${name}`] = hash(k[n]); reg[`spots ${n} ${name}`] = JSON.stringify(K2.kitSpots(k[n]).map(q => [q.id, q.brand || null, Math.round(q.x * 10), Math.round(q.y * 10), Math.round(q.w * 10), Math.round(q.h * 10)])); k[n].remove(); }
    reg['helmet ' + name + ' ' + d.id] = hash(await skin(d, tv));
    if (d2) reg['helmet ' + name + ' ' + d2.id] = hash(await skin(d2, tv));
  }
  reg['helmet hamilton at alpine'] = hash(await skin(driverById.hamilton, visual('alpine')));
  reg['wear'] = JSON.stringify(TEAMS.map(t => K2.kitColors(visual(t.id))));
}

// ---------------------------------------------------------------------------------------------------------
const CAR = ['noseFlank', 'haloSide', 'sidepodInlet', 'fwEndplateInner', 'rearCrash', 'rearWingMain'];
const KIT = ['garageHeader', 'garageWallLeft', 'garageWallRight', 'garageFloor', 'garageCabinets', 'tyreBlankets', 'pitWallCanopy', 'pitWallScreens', 'pitWallSide', 'pitBoard'];
const BRAND = { noseFlank: 'santander', haloSide: 'perplexity', sidepodInlet: 'lenovo', fwEndplateInner: 'pirelli', rearCrash: 'ibm', rearWingMain: 'aramco',
  garageHeader: 'santander', garageWallLeft: 'lenovo', garageWallRight: 'hp', garageFloor: 'aramco', garageCabinets: 'pirelli', tyreBlankets: 'pirelli',
  pitWallCanopy: 'dhl', pitWallScreens: 'aws', pitWallSide: 'rolex', pitBoard: 'heineken' };
const bbox = quads => { let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (const q of quads) for (const p of q) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); } return [x0, y0, x1, y1]; };
const sold = (tv, extra) => { const s = Object.assign({}, tv.livery.slots, extra), lv = Object.assign({}, tv.livery, { slots: s, rev: (tv.livery.rev || 1) + 1 }); if (Array.isArray(lv.partners)) lv.partners = [...new Set([...lv.partners, ...Object.values(extra).filter(Boolean)])]; return Object.assign({}, tv, { livery: lv }); };
const boxKey = b => b.tag + ':' + b.quad.map(p => p.map(v => v.toFixed(1)).join(',')).join(' ');

async function carChecks() {
  const S = 1024, list = visuals();
  list.push({ name: 'ferrari, heritage design', tv: visual('ferrari', { design: 'heritage' }) });
  list.push({ name: 'mercedes, stealth design', tv: visual('mercedes', { design: 'stealth', colors: { base: '#27F4D2', secondary: '#101010', accent: '#FFFFFF' } }) });
  list.push({ name: 'a team id no table knows', tv: Object.assign({}, visual('haas'), { id: 'team12', name: 'Test Racing', short: 'Test', code: 'TST', color: '#7A3FF2', color2: '#F2C230', livery: { slots: null, rev: 1, colors: { base: '#7A3FF2', secondary: '#15161A', accent: '#F2C230' }, design: 'heritage', finish: 'gloss' } }) });
  for (const { name, tv } of list) {
    const num = driverById[tv.drivers[0]].num;
    if (!tv.livery.slots) tv.livery.slots = LV.defaultSlots(tv.id);
    const E = await atlas(tv, num, S), eb = LV.liveryBoxes(E), pe = pixels(E);
    const bad = [], notes = [];
    // as the team carries it today (its 2026 partners, or the career's own placements): no position lies over another mark
    { const hit = collisions(E); add(`car, ${name}: no position over another mark as the team carries it`, !hit.length, hit.length ? hit.join('; ') : `${eb.length} marks`); }
    // the two new frames are painted edge to edge whether a partner is on them or not
    for (const r of NEW_FRAMES) { const k = S / 2048, d = E.getContext('2d').getImageData(Math.ceil(r[0] * k) + 1, Math.ceil(r[1] * k) + 1, Math.floor(r[2] * k) - 2, Math.floor(r[3] * k) - 2).data; let hole = 0; for (let i = 3; i < d.length; i += 4) if (d[i] < 255) hole++; if (hole) bad.push(`frame at ${r[0]} has ${hole} empty px`); }
    for (const id of CAR) {
      const A = await atlas(sold(tv, { [id]: BRAND[id] }), num, S), ab = LV.liveryBoxes(A), mine = ab.filter(b => b.tag === id), pa = pixels(A);
      if (!mine.length) { bad.push(id + ' not drawn'); continue; }
      const bb = bbox(mine.map(b => b.quad));
      let n = 0, outside = 0, x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const i = (y * S + x) * 4; if (pe[i] !== pa[i] || pe[i + 1] !== pa[i + 1] || pe[i + 2] !== pa[i + 2] || pe[i + 3] !== pa[i + 3]) { n++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (x < bb[0] - 3 || x > bb[2] + 3 || y < bb[1] - 3 || y > bb[3] + 3) outside++; } }
      if (n < 40) bad.push(`${id}: only ${n} px of ink`);
      if (outside) bad.push(`${id}: ${outside} px changed outside its box (changed ${x0},${y0} to ${x1},${y1}; box ${bb.map(v => Math.round(v)).join(',')})`);
      // nothing else moved
      const others = ab.filter(b => b.tag !== id).map(boxKey), before = eb.map(boxKey);
      if (others.length !== before.length || others.some((k, i) => k !== before[i])) bad.push(id + ': another mark moved');
      notes.push(`${id} ${n}`);
    }
    add(`car, ${name}: each new position inks its own box, nothing else moves`, !bad.length, bad.length ? bad.join('; ') : notes.join(', ') + ' px');
    // all six at once, over everything the team carries: a new box overlaps no other box
    const all = Object.fromEntries(CAR.map(id => [id, BRAND[id]])), F = await atlas(sold(tv, all), num, S), fb = LV.liveryBoxes(F), hit = [];
    for (const b of fb) {
      if (!CAR.includes(b.tag)) continue;
      const p = bbox([b.quad]);
      for (const o of fb) { if (o === b || o.tag === b.tag) continue; const q = bbox([o.quad]); if (p[0] < q[2] - 1 && q[0] < p[2] - 1 && p[1] < q[3] - 1 && q[1] < p[3] - 1) hit.push(`${b.tag} over ${o.tag || 'a painted mark'}`); }
    }
    const drawn = CAR.filter(id => fb.some(b => b.tag === id));
    add(`car, ${name}: all six sold, every one drawn, none over another mark`, drawn.length === CAR.length && !hit.length, hit.length ? [...new Set(hit)].join('; ') : `${fb.length} marks on the car`);
    if (name === 'ferrari' || /Gucci/.test(name) || /TEST0001-mar05/.test(name)) { const c = mk(512, 512, true); c.width = c.height = 512; c.getContext('2d').drawImage(F, 0, 0, 512, 512); }
  }
}

const EXPECT = {
  garage: { garageHeader: 2, pitGantry: 1, garageWallLeft: 1, garageWallRight: 1, garageBoard: 1, garage: 2, garageCabinets: 3, garageFloor: 1, tyreBlankets: 2 },
  pitwall: { pitWallCanopy: 3, pitWall: 1, pitWallScreens: 3, pitWallSide: 2, pitBoard: 1 },
  paddock: { backdrop: 1, transporter: 1, hospitality: 1 },
  board: { boardTop: 8, boardRow: 52 },
};
/** Do two canvases of the same size differ inside a spot (CSS px)? */
function regionDiffers(a, b, q) {
  const k = a.width / parseFloat(a.style.width), x = Math.max(0, Math.floor(q.x * k)), y = Math.max(0, Math.floor(q.y * k)), w = Math.max(1, Math.min(a.width - x, Math.ceil(q.w * k))), h = Math.max(1, Math.min(a.height - y, Math.ceil(q.h * k)));
  const da = a.getContext('2d', { willReadFrequently: true }).getImageData(x, y, w, h).data, db = b.getContext('2d', { willReadFrequently: true }).getImageData(x, y, w, h).data;
  let n = 0; for (let i = 0; i < da.length; i += 4) if (Math.abs(da[i] - db[i]) + Math.abs(da[i + 1] - db[i + 1]) + Math.abs(da[i + 2] - db[i + 2]) > 40) n++;
  return n >= 12;
}
const count = spots => { const o = {}; for (const q of spots) o[q.id] = (o[q.id] || 0) + 1; return o; };
const eq = (a, b) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());
const inside = (spots, W, H) => spots.every(q => q.x >= -0.5 && q.y >= -0.5 && q.x + q.w <= W + 0.5 && q.y + q.h <= H + 0.5 && q.w > 2 && q.h > 2);
const ink = cv => { const d = pixels(cv); let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++; return n; };

/** Every car position of a team sold at once: the fullest car a career can reach. */
async function fullCar() {
  const list = TEAMS.map(t => ({ name: t.id, tv: visual(t.id) })); list.push({ name: 'alpine as Gucci Racing', tv: Object.assign(visual('alpine'), ON) });
  const fill = ['santander', 'dhl', 'lenovo', 'aws', 'rolex', 'pirelli', 'ibm', 'aramco', 'hp', 'heineken'];
  for (const { name, tv } of list) {
    const slots = Object.assign({}, tv.livery.slots); let n = 0;
    for (const id of Object.keys(slots)) { const s = SL.slotById[id]; if (s && s.area === 'car' && !slots[id]) slots[id] = fill[n++ % fill.length]; }
    const full = Object.assign({}, tv, { livery: Object.assign({}, tv.livery, { slots, rev: 9 }) });
    const A = await atlas(full, driverById[tv.drivers[0]].num, 2048), hit = collisions(A);
    add(`car, ${name}: every car position sold, none over another mark`, !hit.length, hit.length ? hit.join('; ') + ' (' + Object.entries(slots).filter(([id]) => hit.some(h => h.includes(id))).map(([id, b]) => id + ' ' + b).join(', ') + ')' : `${n} added, ${LV.liveryBoxes(A).length} marks`);
  }
}

async function sceneChecks() {
  add('GARAGE_SCENES', JSON.stringify(K2.GARAGE_SCENES) === JSON.stringify(['garage', 'pitwall', 'paddock', 'board']), K2.GARAGE_SCENES.join(', '));
  const list = visuals();
  list.push({ name: 'a team id no table knows', tv: { id: 'team12', name: 'Test Racing', short: 'Test', code: 'TST', color: '#7A3FF2', color2: '#F2C230', drivers: ['bearman', 'ocon'], livery: { colors: { base: '#7A3FF2', secondary: '#15161A', accent: '#F2C230' }, design: 'heritage', rev: 1 } } });
  const kitSold = Object.fromEntries(KIT.map(id => [id, BRAND[id]]));
  for (const { name, tv } of list) {
    const bad = [], sizes = [[845, 530], [366, 300]];
    for (const scene of K2.GARAGE_SCENES) for (const [W, H] of sizes) {
      const a = mk(W, H), b = mk(W, H);
      try {
        await K2.renderGarage(a, tv, { scene }); await K2.renderGarage(b, sold(Object.assign({}, tv, { livery: Object.assign({ slots: LV.defaultSlots(tv.id) }, tv.livery, { slots: (tv.livery && tv.livery.slots) || LV.defaultSlots(tv.id) }) }), kitSold), { scene });
        const sa = K2.kitSpots(a), sb = K2.kitSpots(b);
        if (!eq(count(sa), EXPECT[scene])) bad.push(`${scene} ${W}: spots ${JSON.stringify(count(sa))}`);
        if (!inside(sa, W, H)) bad.push(`${scene} ${W}: a spot is off the canvas`);
        if (ink(a) < W * H * 0.3) bad.push(`${scene} ${W}: nearly empty`);
        // sold: the same spots in the same places, each new id showing its brand
        if (sa.length !== sb.length || sa.some((q, i) => q.id !== sb[i].id || Math.abs(q.x + q.w / 2 - sb[i].x - sb[i].w / 2) > 0.6 || Math.abs(q.y + q.h / 2 - sb[i].y - sb[i].h / 2) > 0.6)) bad.push(`${scene} ${W}: a spot moved when the new positions were sold`);
        for (const q of sb) if (KIT.includes(q.id) && !regionDiffers(a, b, q)) bad.push(`${scene} ${W}: ${q.id} looks the same sold and empty`);
        if (scene === 'garage' || scene === 'pitwall') { if (hash(a) === hash(b)) bad.push(`${scene} ${W}: selling changed nothing`); }
        if (scene === 'pitwall' && W === 845) for (const q of sb) if (KIT.includes(q.id) && (Math.max(q.w, q.h) < 40 || Math.min(q.w, q.h) < 14)) bad.push(`${q.id} is ${Math.round(q.w)} x ${Math.round(q.h)} px`);
        if (scene === 'garage' && W === 845) for (const q of sb) if (KIT.includes(q.id) && (Math.max(q.w, q.h) < 40 || Math.min(q.w, q.h) < 14)) bad.push(`${q.id} is ${Math.round(q.w)} x ${Math.round(q.h)} px`);
      } catch (e) { bad.push(`${scene} ${W}: ${e && e.message}`); }
      a.remove(); b.remove();
    }
    // the combined sheet of before update 11 is still what renderGarage paints without a scene, and carries none of the new ids
    const c = mk(520, 400); await K2.renderGarage(c, tv, {}); const ids = K2.kitSpots(c).map(q => q.id); c.remove();
    if (ids.some(id => SL.SLOT_IDS_U11.includes(id)) || !ids.includes('garage')) bad.push('the sheet without a scene: ' + ids.join(','));
    const u = mk(520, 400); await K2.renderGarage(u, tv, { scene: 'nothing' }); if (JSON.stringify(K2.kitSpots(u).map(q => q.id)) !== JSON.stringify(ids)) bad.push('an unknown scene does not fall back to the sheet'); u.remove();
    add(`scenes, ${name}: garage, pit wall, paddock and board at 845 x 530 and 366 x 300`, !bad.length, bad.length ? bad.join('; ') : 'all spots on the canvas, sold positions show their brand');
  }
  // shown for the screenshot
  const show = Object.assign({}, sold(visual('mercedes'), kitSold));
  for (const scene of ['garage', 'pitwall']) { const c = mk(600, 400, true); await K2.renderGarage(c, show, { scene }); }
}

async function boardChecks() {
  const { BRANDS } = await import('../js/data/sponsors.js');
  const names = BRANDS.map(b => b.id).filter(id => LV.findLogo(id, 'white') || LV.findLogo(id, 'color'));
  add('enough brands with artwork to fill the board', names.length >= 70, names.length + ' brands');
  const base = visual('astonmartin');
  const withRows = n => { const ids = names.slice(0, n), tv = Object.assign({}, base, { livery: Object.assign({}, base.livery, { board: ids, boardRows: { top: ids.slice(0, 8), row: ids.slice(8) } }) }); return tv; };
  for (const n of [0, 12, 38, 60, 70]) {
    const bad = [];
    for (const [W, H] of [[845, 530], [366, 300]]) {
      const c = mk(W, H, n === 38 && W === 845); await K2.renderGarage(c, withRows(n), { scene: 'board' });
      const sp = K2.kitSpots(c), top = sp.filter(q => q.id === 'boardTop'), row = sp.filter(q => q.id === 'boardRow');
      const want = Math.min(n, 60), wt = Math.min(n, 8), wr = Math.max(0, Math.min(n - 8, 52));
      if (top.length !== 8 || row.length !== 52) bad.push(`${W}: ${top.length} + ${row.length} places`);
      if (top.some((q, i) => q.place !== i) || row.some((q, i) => q.place !== i)) bad.push(`${W}: places out of order`);
      if (top.filter(q => q.brand).length !== wt || row.filter(q => q.brand).length !== wr) bad.push(`${W}: ${top.filter(q => q.brand).length} + ${row.filter(q => q.brand).length} names shown, ${want} given`);
      if (top.some((q, i) => (q.brand || null) !== (names.slice(0, 8)[i] && i < n ? names[i] : null)) || row.some((q, i) => (q.brand || null) !== (8 + i < Math.min(n, 60) ? names[8 + i] : null))) bad.push(`${W}: a name is not in its place`);
      if (!inside(sp, W, H)) bad.push(`${W}: a place is off the canvas`);
      // no two places overlap, and the headline places are the larger ones
      for (let i = 0; i < sp.length; i++) for (let j = i + 1; j < sp.length; j++) { const p = sp[i], q = sp[j]; if (p.x < q.x + q.w - 0.5 && q.x < p.x + p.w - 0.5 && p.y < q.y + q.h - 0.5 && q.y < p.y + p.h - 0.5) { bad.push(`${W}: places ${p.id} ${p.place} and ${q.id} ${q.place} overlap`); i = sp.length; break; } }
      if (top[0].w * top[0].h < 1.8 * row[0].w * row[0].h) bad.push(`${W}: headline places are not clearly larger`);
      if (W === 845 && (row[0].w < 60 || row[0].h < 30)) bad.push(`standard place is ${Math.round(row[0].w)} x ${Math.round(row[0].h)} px at 845 x 530`);
      if (W !== 845 || n !== 38) c.remove();
    }
    add(`board with ${n} names: 8 headline and 52 standard places, names in order`, !bad.length, bad.join('; '));
  }
  // a career from before update 11 hands one flat list: it goes on the standard rows
  {
    const ids = names.slice(0, 12), tv = Object.assign({}, base, { livery: Object.assign({}, base.livery, { board: ids }) }), c = mk(845, 530);
    await K2.renderGarage(c, tv, { scene: 'board' }); const sp = K2.kitSpots(c); c.remove();
    add('board from a flat list: all on the standard rows', sp.filter(q => q.id === 'boardTop' && q.brand).length === 0 && JSON.stringify(sp.filter(q => q.id === 'boardRow' && q.brand).map(q => q.brand)) === JSON.stringify(ids));
    const g = mk(845, 530); await K2.renderGarage(g, withRows(60), { scene: 'garage' }); const gs = K2.kitSpots(g).filter(q => q.id === 'garageBoard'); g.remove();
    add('garage scene: the board is one spot there', gs.length === 1 && gs[0].w > 200, gs.length ? Math.round(gs[0].w) + ' x ' + Math.round(gs[0].h) + ' px' : '');
  }
  // no list at all: the partners without a position, as before
  {
    const tv = Object.assign({}, base, { livery: Object.assign({}, base.livery, { partners: [...new Set([...Object.values(base.livery.slots).filter(Boolean), 'dhl', 'visa'])] }) }), c = mk(845, 530);
    await K2.renderGarage(c, tv, { scene: 'board' }); const got = K2.kitSpots(c).filter(q => q.brand).map(q => q.id + ':' + q.brand); c.remove();
    add('board without a list: the partners that hold no position', JSON.stringify(got) === JSON.stringify(['boardRow:dhl', 'boardRow:visa']), got.join(', '));
  }
}

async function unknownTeam() {
  // what the new team screen hands over before anything is registered: an id that is in no table
  const tv = { id: 'team12', name: 'Test Racing', short: 'Test', code: 'TST', color: '#7A3FF2', color2: '#F2C230', drivers: ['bearman', 'ocon'], livery: { colors: { base: '#7A3FF2', secondary: '#15161A', accent: '#F2C230' }, design: 'heritage', rev: 1 } };
  const bad = [], drv = driverById.bearman;
  const tryIt = async (what, fn) => { try { const c = await fn(); if (c && ink(c) < 2000) bad.push(what + ': empty'); if (c && c.remove) c.remove(); } catch (e) { bad.push(what + ': ' + (e && e.message)); } };
  await tryIt('atlas', () => atlas(tv, 87, 1024));
  await tryIt('driver sheet', async () => { const c = mk(520, 400); await K2.renderDriver(c, tv, drv, { view: 'both' }); return c; });
  await tryIt('driver not on the grid', async () => { const c = mk(520, 400); await K2.renderDriver(c, tv, { id: 'someone', name: 'Test Driver', num: 99, helmet: {} }, { view: 'front' }); return c; });
  await tryIt('team wear', async () => { const c = mk(520, 400); await K2.renderTeamWear(c, tv, {}); return c; });
  await tryIt('helmet sheet', async () => { const c = mk(520, 400); await K2.renderHelmet(c, tv, drv, {}); return c; });
  await tryIt('garage sheet', async () => { const c = mk(520, 400); await K2.renderGarage(c, tv, {}); return c; });
  await tryIt('helmet skin', () => skin(drv, tv));
  const w = K2.kitColors(tv);
  add('a team id no table knows paints car, kit, helmet and garage', !bad.length && w.body.toLowerCase() === '#7a3ff2', bad.length ? bad.join('; ') : 'kit colours ' + JSON.stringify(w));
  for (const design of ['heritage', 'stealth', 'real', undefined]) await tryIt('design ' + design, () => atlas(Object.assign({}, tv, { livery: Object.assign({}, tv.livery, { design }) }), 87, 512));
  add('a team id no table knows: every design paints', !bad.length, bad.join('; '));
}

async function paintRule() {
  // Gucci Racing Alpine picking another paint: suits, wear, garage and visor strip follow the car
  const gas = driverById.gasly, look = Object.assign(visual('alpine'), ON), real = Object.assign(visual('alpine', { design: 'real' }), ON), plain = visual('alpine');
  const wl = K2.kitColors(look), wr = K2.kitColors(real), wp = K2.kitColors(plain);
  add('look paint: black and gold kit', wl.body === LOOK.kit.body && wl.trim === LOOK.kit.trim, JSON.stringify(wl));
  add('2026 race livery picked: the kit goes back to the team colours', JSON.stringify(wr) === JSON.stringify(wp) && wr.body !== LOOK.kit.body, JSON.stringify(wr));
  const st = Object.assign(visual('alpine', { design: 'stealth' }), ON), wst = K2.kitColors(st), wsp = K2.kitColors(visual('alpine', { design: 'stealth' }));
  add('a generic design picked: the kit of that design', JSON.stringify(wst) === JSON.stringify(wsp), JSON.stringify(wst));
  const gold = cv => { const d = pixels(cv); let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200 && Math.abs(d[i] - 200) < 30 && Math.abs(d[i + 1] - 160) < 28 && Math.abs(d[i + 2] - 100) < 34) n++; return n; };
  const blue = cv => { const d = pixels(cv); let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200 && d[i] < 40 && Math.abs(d[i + 1] - 94) < 24 && Math.abs(d[i + 2] - 168) < 30) n++; return n; };
  for (const [what, fn] of [['race suit', (c, tv) => K2.renderDriver(c, tv, gas, { view: 'both' })], ['team wear', (c, tv) => K2.renderTeamWear(c, tv, {})], ['garage', (c, tv) => K2.renderGarage(c, tv, { scene: 'garage' })], ['pit wall', (c, tv) => K2.renderGarage(c, tv, { scene: 'pitwall' })]]) {
    const a = mk(520, 400, what === 'race suit'), b = mk(520, 400, what === 'race suit'); await fn(a, look); await fn(b, real);
    add(`2026 race livery picked: ${what} in blue, not black and gold`, blue(b) > 3000 && blue(b) > 20 * Math.max(1, blue(a)) && gold(b) <= gold(a), `blue ${blue(a)} to ${blue(b)} px, gold ${gold(a)} to ${gold(b)} px`);
    if (what !== 'race suit') { a.remove(); b.remove(); }
  }
  add('helmet key tells the two paints apart', HM.helmetSkinKey(gas, look) !== HM.helmetSkinKey(gas, real) && HM.helmetSkinKey(gas, real) !== HM.helmetSkinKey(gas, plain));
  const hl = await skin(gas, look), hr = await skin(gas, real);
  const black = cv => { const d = pixels(cv); let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200 && d[i] < 34 && d[i + 1] < 34 && d[i + 2] < 34) n++; return n; };
  add('2026 race livery picked: no black partner plates or black visor strip on the helmet', black(hl) - black(hr) > 2000, `black ${black(hl)} to ${black(hr)} px`);
  add('Hamilton: the helmet is the same under either paint', hash(await skin(driverById.hamilton, look)) === hash(await skin(driverById.hamilton, real)));
}

(async () => {
  try {
    await LV.preloadLiveryAssets(); await HM.preloadHelmetAssets();
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
    if (Q.get('reg') !== '0') await regression();
    if (!BASE) {
      const only = Q.get('only');
      if (!only || only === 'car') await carChecks();
      if (!only || only === 'full') await fullCar();
      if (!only || only === 'scene') await sceneChecks();
      if (!only || only === 'board') await boardChecks();
      if (!only || only === 'team') await unknownTeam();
      if (!only || only === 'paint') await paintRule();
    }
  } catch (e) { errors.push(String(e && e.stack || e)); }
  const ok = !errors.length && cases.every(c => c.ok);
  out.textContent = cases.map(c => (c.ok ? 'ok   ' : 'FAIL ') + c.name + '  ' + c.note).join('\n') + (errors.length ? '\n' + errors.join('\n') : '');
  window.__u11 = { ok, reg, cases, errors };
})();
