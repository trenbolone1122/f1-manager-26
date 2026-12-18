// fm_livery_artist: update 5 checks that need a canvas (no WebGL). Run through tests/fm_livery_artist-u5.mjs.
//   nose   every team, three fills of noseTip / nose / noseUpper / chassisTop: the race number is on the nose where it always
//          was, every position is drawn, nothing overlaps, and the number keeps a clear gap to its neighbours
//   kit    driver front, team wear and the helmet views report a spot for every new position and really draw a logo there
//   crown  Hamilton at Ferrari and at McLaren: the crown texels are identical with the two new helmet positions sold or empty
// window.__u5 = { ok, cases: [{ name, ok, note }], errors }
import { TEAMS, teamById, driverById } from '../js/data/season.js';
import { TEAM_DEALS } from '../js/data/sponsors.js';
import * as LV from '../js/livery.js';
import * as K2 from '../js/kit2d.js';
import * as HM from '../js/helmet.js';

const errors = [];
window.addEventListener('error', e => errors.push(String(e.message)));
window.addEventListener('unhandledrejection', e => errors.push(String(e.reason && e.reason.message || e.reason)));
const cases = [], add = (name, ok, note) => cases.push({ name, ok: !!ok, note: note || '' });
const out = document.getElementById('out'), grid = document.getElementById('grid');

const SIZE = 2048, PPM = SIZE / 5.7, ZMIN = -2.65, ROW_T = 2.5 * PPM;
const NUM_GAP = 0.045, GAP = 0.03;                    // clear paint, metres: number to its neighbours, any two marks on the spine

function visual(teamId, set, extra) {
  const t = teamById[teamId], slots = LV.defaultSlots(t.id);
  for (const [k, v] of Object.entries(set || {})) slots[k] = v;
  const livery = Object.assign({}, t.livery, { slots, rev: 1 }, extra || {});
  livery.partners = [...new Set([...(TEAM_DEALS[t.id] || []).filter(d => d.start <= 2026 && d.end >= 2026).map(d => d.brand), ...Object.values(slots).filter(Boolean)])];
  return Object.assign({}, t, { livery });
}
async function paint(tv, num) {
  if (LV.ensureLiveryAssets) await LV.ensureLiveryAssets(tv);
  const A = document.createElement('canvas'); A.width = A.height = SIZE;
  for (let k = 0; k < 6; k++) { const miss = LV.withMissing(() => LV.paintLivery(A, tv, [num])); if (!(await LV.loadMissing(miss))) break; }
  return A;
}
// marks on the centre line of the nose in the top view: [tag, z0, z1, x0, x1], metres
function spine(A) {
  const zx = px => px / PPM + ZMIN, xc = py => 1.0 - (py - ROW_T) / PPM, items = [];
  for (const b of LV.liveryBoxes(A)) {
    const xs = b.quad.map(q => q[0]), ys = b.quad.map(q => q[1]);
    if (Math.min(...ys) < ROW_T || Math.max(...ys) > ROW_T + 2 * PPM) continue;
    const z0 = zx(Math.min(...xs)), z1 = zx(Math.max(...xs)), x0 = xc(Math.max(...ys)), x1 = xc(Math.min(...ys));
    if (z1 < 0.95 || Math.abs((x0 + x1) / 2) > 0.02 || x1 - x0 > 0.6) continue;
    items.push([b.tag || 'ident', z0, z1, x0, x1]);
  }
  return items.sort((a, b) => a[1] - b[1]);
}
// ink really painted inside a box (differs from the same atlas painted with the position empty)
function inkDiff(A, B, it) {
  const x0 = Math.floor((it[1] - ZMIN) * PPM), x1 = Math.ceil((it[2] - ZMIN) * PPM), y0 = Math.floor(ROW_T + (1 - it[4]) * PPM), y1 = Math.ceil(ROW_T + (1 - it[3]) * PPM);
  const a = A.getContext('2d', { willReadFrequently: true }).getImageData(x0, y0, x1 - x0, y1 - y0).data, b = B.getContext('2d', { willReadFrequently: true }).getImageData(x0, y0, x1 - x0, y1 - y0).data;
  let n = 0; for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 60) n++;
  return n;
}

const FILLS = {
  wide: { noseTip: 'perplexity', nose: 'perplexity', noseUpper: 'unicredit', chassisTop: 'zyn' },
  compact: { noseTip: 'shell', nose: 'shell', noseUpper: 'hp', chassisTop: 'zyn' },
  mixed: { noseTip: 'ibm', nose: 'unicredit', noseUpper: 'shell', chassisTop: 'ibm' },
};
async function noseChecks() {
  for (const t of TEAMS) {
    const d = driverById[t.drivers[0]];
    const empty = await paint(visual(t.id, { noseTip: null, noseUpper: null }), d.num), base = spine(empty), n0 = base.find(i => i[0] === 'num');
    add(`nose ${t.id}: number on the nose`, !!n0 && n0[1] > 1.8 && n0[2] < 2.6, n0 ? `z ${n0[1].toFixed(3)} to ${n0[2].toFixed(3)}` : 'no number');
    for (const [name, set] of Object.entries(FILLS)) {
      const A = await paint(visual(t.id, set), d.num), items = spine(A), num = items.find(i => i[0] === 'num');
      const bad = [];
      if (!num) bad.push('no number');
      else if (Math.abs(num[1] - n0[1]) > 0.002 || Math.abs(num[2] - n0[2]) > 0.002) bad.push('number moved');
      for (const id of ['noseTip', 'nose', 'noseUpper']) {
        const it = items.find(i => i[0] === id);
        if (!it) { bad.push(id + ' not drawn'); continue; }
        if (inkDiff(A, empty, it) < 40 && id !== 'nose') bad.push(id + ' has no ink');
        if (Math.max(Math.abs(it[3]), Math.abs(it[4])) > (id === 'noseUpper' ? 0.135 : 0.12)) bad.push(id + ' too wide for the nose');   // the chassis top is 0.36 m wide where noseUpper sits
      }
      const tip = items.find(i => i[0] === 'noseTip');
      if (tip && num && !(tip[1] > num[2])) bad.push('noseTip is not ahead of the number');
      if (tip && tip[2] > 2.93) bad.push('noseTip runs off the tip');
      let minGap = 9, numGap = 9;
      for (let i = 0; i < items.length - 1; i++) {
        const a = items[i], b = items[i + 1], gap = b[1] - a[2];
        minGap = Math.min(minGap, gap); if (a[0] === 'num' || b[0] === 'num') numGap = Math.min(numGap, gap);
        if (gap < GAP) bad.push(`${a[0]} and ${b[0]} ${gap < 0 ? 'overlap' : 'too close'} (${(gap * 1000).toFixed(0)} mm)`);
      }
      if (numGap < NUM_GAP) bad.push(`number gap ${(numGap * 1000).toFixed(0)} mm`);
      add(`nose ${t.id} ${name}`, !bad.length, bad.length ? bad.join('; ') : `number gap ${(numGap * 1000).toFixed(0)} mm, min gap ${(minGap * 1000).toFixed(0)} mm`);
    }
  }
}

const SUIT = { suitChestLower: 'unicredit', suitAbdomen: 'ibm', suitSide: 'puma', suitHip: 'shell', suitKnee: 'ibm', suitShin: 'zscaler' };
const WEAR = { teamShirtUpper: 'unicredit', teamShirtLower: 'ibm', teamShirtCollar: 'puma', teamJacketUpper: 'zscaler', teamJacketLower: 'shell', teamJacketSleeve: 'ibm' };
const HELM = { helmetChinSide: 'ibm', helmetLowerSide: 'zscaler' };
function mk(w, h) { const c = document.createElement('canvas'); c.style.width = w + 'px'; c.style.height = h + 'px'; grid.appendChild(c); return c; }
function spotInk(a, b, q) {
  const k = a.width / parseFloat(a.style.width), x = Math.max(0, Math.floor(q.x * k)), y = Math.max(0, Math.floor(q.y * k)), w = Math.max(1, Math.ceil(q.w * k)), h = Math.max(1, Math.ceil(q.h * k));
  const p = a.getContext('2d').getImageData(x, y, w, h).data, r = b.getContext('2d').getImageData(x, y, w, h).data;
  let n = 0; for (let i = 0; i < p.length; i += 4) if (Math.abs(p[i] - r[i]) + Math.abs(p[i + 1] - r[i + 1]) + Math.abs(p[i + 2] - r[i + 2]) > 50) n++;
  return n;
}
async function kitCheck(name, ids, set, teamId, w, h, draw) {
  const none = {}; for (const id of Object.keys(set)) none[id] = null;
  const a = mk(w, h), b = mk(w, h); b.style.display = 'none';
  await draw(a, visual(teamId, set)); await draw(b, visual(teamId, none));
  const spots = K2.kitSpots(a), bad = [];
  for (const id of ids) {
    const mine = spots.filter(q => q.id === id);
    if (!mine.length) { bad.push(id + ' has no spot'); continue; }
    for (const q of mine) {
      if (q.x < 0 || q.y < 0 || q.x + q.w > w || q.y + q.h > h) bad.push(id + ' leaves the picture');
      if (spotInk(a, b, q) < 12) bad.push(id + ' has no ink');
    }
  }
  // spots of different positions must not sit on each other
  for (let i = 0; i < spots.length; i++) for (let j = i + 1; j < spots.length; j++) {
    const p = spots[i], q = spots[j]; if (p.id === q.id || (!ids.includes(p.id) && !ids.includes(q.id))) continue;
    const ox = Math.min(p.x + p.w, q.x + q.w) - Math.max(p.x, q.x), oy = Math.min(p.y + p.h, q.y + q.h) - Math.max(p.y, q.y);
    if (ox > 1.5 && oy > 1.5) bad.push(p.id + ' and ' + q.id + ' overlap');
  }
  add('kit ' + name, !bad.length, bad.join('; ') || ids.length + ' positions drawn');
}
async function kitChecks() {
  const ham = driverById.hamilton, nor = driverById.norris;
  for (const [w, h] of [[560, 760], [300, 420]]) {
    await kitCheck(`driver front ${w}x${h}`, Object.keys(SUIT), SUIT, 'ferrari', w, h, (c, tv) => K2.renderDriver(c, tv, ham, { view: 'front' }));
    await kitCheck(`team wear ${w}x${h}`, Object.keys(WEAR), WEAR, 'mercedes', w, h, (c, tv) => K2.renderTeamWear(c, tv, {}));
  }
  await kitCheck('driver torso close-up', ['suitChestLower', 'suitAbdomen', 'suitSide'], SUIT, 'haas', 480, 520, (c, tv) => K2.renderDriver(c, tv, ham, { view: 'torso' }));
  await kitCheck('driver legs close-up', ['suitHip', 'suitKnee', 'suitShin'], SUIT, 'haas', 480, 520, (c, tv) => K2.renderDriver(c, tv, ham, { view: 'legs' }));
  await kitCheck('team wear wide 869x554', Object.keys(WEAR), WEAR, 'cadillac', 869, 554, (c, tv) => K2.renderTeamWear(c, tv, {}));
  await kitCheck('helmet front, Hamilton', ['helmetChinSide'], HELM, 'ferrari', 420, 420, (c, tv) => K2.renderHelmet(c, tv, ham, { view: 'front' }));
  await kitCheck('helmet side, Hamilton', ['helmetChinSide', 'helmetLowerSide'], HELM, 'ferrari', 420, 420, (c, tv) => K2.renderHelmet(c, tv, ham, { view: 'side' }));
  await kitCheck('helmet front, Norris', ['helmetChinSide'], HELM, 'mclaren', 420, 420, (c, tv) => K2.renderHelmet(c, tv, nor, { view: 'front' }));
  await kitCheck('helmet side, Norris', ['helmetChinSide', 'helmetLowerSide'], HELM, 'mclaren', 420, 420, (c, tv) => K2.renderHelmet(c, tv, nor, { view: 'side' }));
}

async function skin(driver, tv) {
  let s = null;
  for (let k = 0; k < 6; k++) { const miss = LV.withMissing(() => { s = HM.paintHelmetSkin(driver, tv, 1024); }); if (!(await LV.loadMissing(miss))) break; }
  return s;
}
async function crownChecks() {
  await HM.preloadHelmetAssets();
  const ham = driverById.hamilton, N = 1024;
  // the crown seen from above: everything within 95 mm of the top of the shell
  let u0 = 1, u1 = 0, v0 = 1, v1 = 0;
  for (let a = 0; a < 360; a += 6) { const uv = HM.helmetTopUV(0.095 * Math.sin(a * Math.PI / 180), 0.095 * Math.cos(a * Math.PI / 180) - 0.02); u0 = Math.min(u0, uv[0]); u1 = Math.max(u1, uv[0]); v0 = Math.min(v0, uv[1]); v1 = Math.max(v1, uv[1]); }
  const X0 = Math.floor(u0 * N), X1 = Math.ceil(u1 * N), Y0 = Math.floor(v0 * N), Y1 = Math.ceil(v1 * N);
  for (const teamId of ['ferrari', 'mclaren', 'astonmartin']) {
    const a = await skin(ham, visual(teamId, { helmetChinSide: null, helmetLowerSide: null })), b = await skin(ham, visual(teamId, HELM));
    const c = await skin(ham, visual(teamId, Object.assign({ helmetTop: 'ibm' }, HELM)));
    const da = a.canvas.getContext('2d').getImageData(0, 0, N, N).data, db = b.canvas.getContext('2d').getImageData(0, 0, N, N).data, dc = c.canvas.getContext('2d').getImageData(0, 0, N, N).data;
    let inCrown = 0, inCrownC = 0, outside = 0, ink = 0;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const i = (y * N + x) * 4, crown = x >= X0 && x < X1 && y >= Y0 && y < Y1;
      const d = da[i] !== db[i] || da[i + 1] !== db[i + 1] || da[i + 2] !== db[i + 2];
      if (crown) { if (d) inCrown++; if (da[i] !== dc[i] || da[i + 1] !== dc[i + 1] || da[i + 2] !== dc[i + 2]) inCrownC++; if (da[i] + da[i + 1] + da[i + 2] < 160) ink++; }
      else if (d) outside++;
    }
    add(`crown ${teamId}: official art is on the skin`, !!a.crown && !!b.crown && ink > 1500, `source ${a.crown}, ${ink} dark texels`);
    add(`crown ${teamId}: untouched by chin side and lower side`, inCrown === 0 && outside > 400, `${inCrown} crown texels differ, ${outside} texels painted elsewhere`);
    add(`crown ${teamId}: untouched when the team also sells the crown`, inCrownC === 0, `${inCrownC} crown texels differ`);
  }
}

async function main() {
  await LV.preloadLiveryAssets();
  await noseChecks(); await kitChecks(); await crownChecks();
}
main().catch(e => errors.push(String(e && e.stack || e))).then(() => {
  out.textContent = cases.map(c => (c.ok ? 'ok   ' : 'FAIL ') + c.name + '  ' + c.note).join('\n') + (errors.length ? '\n' + errors.join('\n') : '');
  window.__u5 = { ok: cases.length > 0 && cases.every(c => c.ok) && !errors.length, cases, errors };
});
