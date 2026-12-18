// fm_livery_artist: update 10 checks that need a canvas (no WebGL). Run through tests/fm_livery_artist-u10.mjs.
//   reg    what every team without a look paints: atlas, 2D kit and helmet skins as pixel hashes, plus the cache keys. The test
//          loads this page twice, once with the six painter files as they were before update 10, and compares the two lists
//   look   Gucci Racing Alpine: the paint rule (look / real / stealth / repaint), the colours on the atlas, every sold car position
//          drawn, the kit positions where they were, the helmet side, and Hamilton's helmet untouched by the look
// window.__u10 = { ok, reg: { name: hash }, cases: [{ name, ok, note }], errors }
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

function fnv(d) { let h = 0x811c9dc5; for (let i = 0; i < d.length; i++) { h ^= d[i]; h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(16).padStart(8, '0'); }
const pixels = cv => cv.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, cv.width, cv.height).data;
const hash = cv => fnv(pixels(cv));
function visual(teamId, extra, slots) {
  const t = teamById[teamId], s = Object.assign(LV.defaultSlots(t.id), slots || {});
  const livery = Object.assign({}, t.livery, { slots: s, rev: 1 }, extra || {});
  return Object.assign({}, t, { livery });
}
async function atlas(tv, num) {
  if (LV.ensureLiveryAssets) await LV.ensureLiveryAssets(tv);
  const A = document.createElement('canvas'); A.width = A.height = SIZE;
  for (let k = 0; k < 6; k++) { const miss = LV.withMissing(() => LV.paintLivery(A, tv, [num])); if (!(await LV.loadMissing(miss))) break; }
  return A;
}
// ---- the comparison with the old build (updates 11 and later moved things on purpose; tests/fm_livery_artist-u11.mjs proves them)
// The two frames update 11 added to the atlas (js/livery.js: FRAMES.HS and FRAMES.FI, empty before) and the marks it moved off
// other lettering (Aston Martin's engineFin, Cadillac's floor) are left out of the hash. Metres on the side frames: [z0, z1, y0, y1].
const PPM = 2048 / 5.7, SIDE_H = 1.25 * PPM, ROW_AUX = 2 * SIDE_H + 2.0 * PPM;
const NEW_FRAMES = [[1384, ROW_AUX + 308, 660, 56], [6, ROW_AUX + 254, 360, 175],
  [540, ROW_AUX + 376, 604, 53], [380, ROW_AUX + 264, 144, 58]];   // update 16: the hoop face (HF) and the wheel deck (SW), blank before
const MOVED = { astonmartin: [[-1.63, -1.19, 0.68, 0.85]], cadillac: [[-0.46, 0.48, 0.135, 0.20]] };
function hashOld(cv, teamId) {
  const c = document.createElement('canvas'); c.width = cv.width; c.height = cv.height;
  const x = c.getContext('2d', { willReadFrequently: true }), k = cv.width / 2048; x.drawImage(cv, 0, 0);
  const cut = r => x.clearRect(Math.floor((r[0] - 2) * k), Math.floor((r[1] - 2) * k), Math.ceil((r[2] + 4) * k), Math.ceil((r[3] + 4) * k));
  for (const r of NEW_FRAMES) cut(r);
  for (const m of MOVED[teamId] || []) {
    const x0 = (m[0] + 2.65) * PPM, x1 = (m[1] + 2.65) * PPM, y0 = SIDE_H - m[3] * PPM, y1 = SIDE_H - m[2] * PPM;
    cut([x0, y0, x1 - x0, y1 - y0]); cut([2048 - x1, y0 + SIDE_H, x1 - x0, y1 - y0]);
  }
  return fnv(x.getImageData(0, 0, c.width, c.height).data);
}
/** The atlas as the game gets it (getLivery: preload, paint, load what was missing, paint again). */
async function gameAtlas(tv, num) { const L = LV.getLivery(tv, { quality: 'high', number: num }); await L.ready; return L.canvas; }
async function skin(driver, tv) {
  let s = null;
  for (let k = 0; k < 6; k++) { const miss = LV.withMissing(() => { s = HM.paintHelmetSkin(driver, tv, 1024); }); if (!(await LV.loadMissing(miss))) break; }
  return s.canvas;
}
function mk(w, h, show) { const c = document.createElement('canvas'); c.style.width = w + 'px'; c.style.height = h + 'px'; if (!show) c.style.display = 'none'; grid.appendChild(c); if (!show) { c.width = w; c.height = h; } return c; }
async function kit(tv, drv, show) {
  const a = mk(520, 400, show), b = mk(520, 400, show), c = mk(520, 400, show);
  // hidden canvases have no CSS box: they paint at their pixel size
  await K2.renderDriver(a, tv, drv, { view: 'both' }); await K2.renderTeamWear(b, tv, {}); await K2.renderGarage(c, tv, {});
  return { driver: a, wear: b, garage: c };
}

async function regression() {
  for (const t of TEAMS) {
    const d = driverById[t.drivers[0]], tv = visual(t.id);
    reg['key ' + t.id] = LV.liveryKey(tv, d.num);
    reg['atlas ' + t.id] = hashOld(await gameAtlas(tv, d.num), t.id);
    const k = await kit(tv, d);
    for (const n of Object.keys(k)) { reg[`kit ${n} ${t.id}`] = hash(k[n]); k[n].remove(); }
    reg['helmet key ' + t.id] = HM.helmetSkinKey(d, tv);
    reg['helmet ' + d.id] = hash(await skin(d, tv));
  }
  const ham = driverById.hamilton;
  reg['helmet hamilton'] = hash(await skin(ham, visual('ferrari')));
  reg['helmet hamilton at alpine'] = hash(await skin(ham, visual('alpine')));
  // the other paints of one team, and the designs on offer
  const g = driverById[teamById.alpine.drivers[0]];
  for (const [n, extra] of [['heritage', { design: 'heritage' }], ['stealth', { design: 'stealth' }], ['repaint', { colors: { base: '#123456', secondary: '#C0C0C0', accent: '#FFD400' } }]]) {
    const tv = visual('alpine', extra);
    reg['key alpine ' + n] = LV.liveryKey(tv, g.num);
    reg['atlas alpine ' + n] = hashOld(await gameAtlas(tv, g.num), 'alpine');
    const k = await kit(tv, g); for (const q of Object.keys(k)) { reg[`kit ${q} alpine ${n}`] = hash(k[q]); k[q].remove(); }
  }
  reg['designs'] = JSON.stringify(LV.designsFor('ferrari'));     // what a 2026 team chooses from
  reg['wear'] = JSON.stringify(TEAMS.map(t => K2.kitColors(visual(t.id))));
}

// share of the atlas in a few colour classes
function census(cv) {
  const d = pixels(cv), n = d.length / 4, c = { black: 0, gold: 0, green: 0, red: 0, blue: 0, pink: 0 };
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], g = d[i + 1], b = d[i + 2];
    if (r < 34 && g < 34 && b < 38) c.black++;
    else if (Math.abs(r - 200) < 30 && Math.abs(g - 160) < 28 && Math.abs(b - 100) < 34) c.gold++;
    else if (Math.abs(r - 30) < 22 && Math.abs(g - 94) < 26 && Math.abs(b - 69) < 26) c.green++;
    else if (Math.abs(r - 196) < 26 && Math.abs(g - 32) < 26 && Math.abs(b - 44) < 26) c.red++;
    else if (r < 50 && Math.abs(g - 161) < 30 && b > 200) c.blue++;
    else if (r > 215 && Math.abs(g - 140) < 26 && Math.abs(b - 183) < 26) c.pink++;
  }
  c.n = n; return c;
}
const same = (a, b) => { const p = pixels(a), q = pixels(b); if (p.length !== q.length) return false; for (let i = 0; i < p.length; i++) if (p[i] !== q[i]) return false; return true; };
const differ = (a, b) => { const p = pixels(a), q = pixels(b); let n = 0; for (let i = 0; i < p.length; i += 4) if (Math.abs(p[i] - q[i]) + Math.abs(p[i + 1] - q[i + 1]) + Math.abs(p[i + 2] - q[i + 2]) > 40) n++; return n; };

async function lookChecks() {
  const look = SL.TEAM_LOOKS.alpine.gucci, gas = driverById.gasly, ham = driverById.hamilton;
  const saved = (window.__SAVE_ALPINE && window.__SAVE_ALPINE.slots) || { sidepod: 'gucci', rearWing: 'gucci', nose: 'gucci', fwEndplate: 'gucci', noseSide: 'gucci', frontWingFlap: 'gucci', suitChest: 'gucci', suitBack: 'gucci', helmetVisor: 'gucci', helmetSide: 'gucci', garage: 'gucci', cap: 'gucci', crewSuit: 'gucci', pitGantry: 'gucci' };
  const slots = {}; for (const id of Object.keys(LV.defaultSlots('alpine'))) slots[id] = saved[id] || null;
  const partners = [...new Set(Object.values(slots).filter(Boolean))];
  const on = { look: look.id, logo: look.logo, color: look.color, color2: look.color2 };
  const mkv = (extra, withLook) => Object.assign(visual('alpine', Object.assign({ partners }, extra), slots), withLook ? on : {});
  add('save positions used', !!window.__SAVE_ALPINE, window.__SAVE_ALPINE ? 'Alpine of career TEST0001' : 'no save given: stand-in positions');

  // ---- the paint rule
  const A = await atlas(mkv({}, true), gas.num), R = await atlas(mkv({}, false), gas.num);
  const cA = census(A), cR = census(R);
  add('look paints the Gucci car', differ(A, R) > 400000, differ(A, R) + ' px differ from the 2026 Alpine');
  add('gloss black base', cA.black / cA.n > 0.30 && cA.black > 3 * cR.black, `black ${(100 * cA.black / cA.n).toFixed(1)} % (2026 Alpine ${(100 * cR.black / cR.n).toFixed(1)} %)`);
  add('gold marks and pinstripe', cA.gold > 6000, cA.gold + ' gold px');
  add('web stripe green red green', cA.green > 6000 && cA.red > 3000 && cA.green > cA.red, `${cA.green} green px, ${cA.red} red px`);
  add('a little Alpine blue', cA.blue > 600 && cA.blue < 0.012 * cA.n, `${cA.blue} blue px (${(100 * cA.blue / cA.n).toFixed(2)} %)`);
  add('no pink left', cA.pink === 0 && cR.pink > 5000, `${cA.pink} pink px (2026 Alpine ${cR.pink})`);
  add('cache key carries the look', /\|gucci>/.test(LV.liveryKey(mkv({}, true), gas.num)) && !/>/.test(LV.liveryKey(mkv({}, false), gas.num)), LV.liveryKey(mkv({}, true), gas.num).slice(0, 40));
  add('stored design gucci = the look paint', same(A, await atlas(mkv({ design: 'gucci' }, true), gas.num)), '');
  add('stored design real = the 2026 Alpine', same(R, await atlas(mkv({ design: 'real' }, true), gas.num)), '');
  add('stealth as before', same(await atlas(mkv({ design: 'stealth' }, false), gas.num), await atlas(mkv({ design: 'stealth' }, true), gas.num)), '');
  add('heritage as before', same(await atlas(mkv({ design: 'heritage' }, false), gas.num), await atlas(mkv({ design: 'heritage' }, true), gas.num)), '');
  const rep = { colors: { base: '#5A1020', secondary: '#101010', accent: '#F2F2F2' } }, RP = await atlas(mkv(rep, true), gas.num), cRP = census(RP);
  add('a repaint wins over the look colours', differ(RP, A) > 400000 && cRP.black < 0.5 * cA.black, `black ${(100 * cRP.black / cRP.n).toFixed(1)} %`);
  add('look off: stored design gucci paints the 2026 Alpine', same(R, await atlas(mkv({ design: 'gucci' }, false), gas.num)), '');
  // every sold car position is on the atlas
  const tags = new Set(LV.liveryBoxes(A).map(b => b.tag)), sold = LV.CAR_SLOT_IDS.filter(id => slots[id]), gone = sold.filter(id => !tags.has(id));
  add('every sold car position is drawn', !gone.length, gone.length ? 'missing: ' + gone.join(', ') : sold.length + ' positions');
  { const c = mk(640, 640, true); c.width = c.height = 640; c.getContext('2d').drawImage(A, 0, 0, 640, 640); }

  // ---- kit: colours from the look, positions where they were
  const wear = K2.kitColors(mkv({}, true));
  add('kit colours from the look', wear.body === look.kit.body && wear.trim === look.kit.trim, JSON.stringify(wear));
  // update 11: suits, wear and garage follow the paint the player chose. The look's colours while its paint is worn, the team's
  // own colours with the 2026 race livery or a generic design, and the repainted colours do not undress the look
  { const own = JSON.stringify(K2.kitColors(mkv({}, false))), real = JSON.stringify(K2.kitColors(mkv({ design: 'real' }, true)));
    add('kit colours follow the chosen paint', K2.kitColors(mkv(rep, true)).body === look.kit.body && real === own && K2.kitColors(mkv({ design: 'real' }, true)).body !== look.kit.body, real); }
  const kL = await kit(mkv({}, true), gas, true), kR = await kit(mkv({}, false), gas, true);
  for (const n of Object.keys(kL)) {
    const a = K2.kitSpots(kL[n]), b = K2.kitSpots(kR[n]);
    const moved = a.length !== b.length || a.some((q, i) => q.id !== b[i].id || Math.abs(q.x - b[i].x) + Math.abs(q.y - b[i].y) + Math.abs(q.w - b[i].w) + Math.abs(q.h - b[i].h) > 0.01);
    const r4 = q => q ? [q.x, q.y, q.w, q.h].map(v => Math.round(v)).join(',') : 'none';
    const which = a.filter((q, i) => !b[i] || q.id !== b[i].id || Math.abs(q.x - b[i].x) + Math.abs(q.y - b[i].y) + Math.abs(q.w - b[i].w) + Math.abs(q.h - b[i].h) > 0.01).map((q) => `${q.id} ${r4(q)} was ${r4(b.find(o => o.id === q.id))}`);
    // the garage wall is the one exception: the look's own logo is the sold position there, so the spot is the big logo
    const g = n === 'garage' ? a.find(q => q.id === 'garage') : null, g0 = g && b.find(q => q.id === 'garage');
    if (g) add('kit garage: the wall position is the Gucci Racing logo', a.length === b.length && which.length === 1 && which[0].startsWith('garage ') && Math.abs(g.x + g.w / 2 - g0.x - g0.w / 2) < 0.5 && g.y < g0.y && g.h > g0.h, which.join('; '));
    else add(`kit ${n}: positions where they were`, !moved && a.length > 0, moved ? `${a.length} against ${b.length} spots; ${which.join('; ')}` : a.length + ' spots');
    const c = census(kL[n]);
    add(`kit ${n}: black, gold and web`, differ(kL[n], kR[n]) > 3000 && c.gold > 150 && c.red > 40, `${c.gold} gold px, ${c.green} green px, ${c.red} red px`);
  }
  for (const n of Object.keys(kR)) kR[n].remove();

  // ---- helmets
  const gL = await skin(gas, mkv({}, true)), gR = await skin(gas, mkv({}, false));
  add('helmet: Gucci side and visor strip on the look', differ(gL, gR) > 800 && census(gL).gold > 200, `${differ(gL, gR)} px differ, ${census(gL).gold} gold px`);
  add('helmet key carries the look', HM.helmetSkinKey(gas, mkv({}, true)) !== HM.helmetSkinKey(gas, mkv({}, false)), '');
  await HM.preloadHelmetAssets();
  const hL = await skin(ham, mkv({}, true)), hR = await skin(ham, mkv({}, false)), hF = await skin(ham, visual('ferrari'));
  add('Hamilton at Gucci Racing Alpine: helmet untouched by the look', same(hL, hR), same(hL, hR) ? 'all 1024 x 1024 texels equal' : differ(hL, hR) + ' px differ');
  // the crown seen from above: everything within 95 mm of the top of the shell
  const N = 1024; let u0 = 1, u1 = 0, v0 = 1, v1 = 0;
  for (let a = 0; a < 360; a += 6) { const uv = HM.helmetTopUV(0.095 * Math.sin(a * Math.PI / 180), 0.095 * Math.cos(a * Math.PI / 180) - 0.02); u0 = Math.min(u0, uv[0]); u1 = Math.max(u1, uv[0]); v0 = Math.min(v0, uv[1]); v1 = Math.max(v1, uv[1]); }
  const X0 = Math.floor(u0 * N), X1 = Math.ceil(u1 * N), Y0 = Math.floor(v0 * N), Y1 = Math.ceil(v1 * N);
  const crown = cv => cv.getContext('2d', { willReadFrequently: true }).getImageData(X0, Y0, X1 - X0, Y1 - Y0).data;
  const p = crown(hL), q = crown(hF); let diff = 0, ink = 0;
  for (let i = 0; i < p.length; i += 4) { if (p[i] !== q[i] || p[i + 1] !== q[i + 1] || p[i + 2] !== q[i + 2]) diff++; if (p[i] + p[i + 1] + p[i + 2] < 200) ink++; }
  // the shell around the crown takes the team's colours, so the crown box is not compared across teams: the whole texture equals
  // the one without the look (above) and tests/fm_livery_artist-crown.mjs measures the mark against the official file on every team
  const flag = HM.paintHelmetSkin(ham, mkv({}, true)).crown;
  add('Hamilton at Gucci Racing Alpine: the Perplexity crown is painted', flag != null && flag === HM.paintHelmetSkin(ham, visual('ferrari')).crown && ink > 1500, `crown=${flag}, ${ink} texels of dark ink, ${diff} texels of the surrounding shell differ from the Ferrari helmet`);
  for (const [cv, w] of [[gL, 300], [hL, 300]]) { const c = mk(w, w, true); c.width = c.height = w; c.getContext('2d').drawImage(cv, 0, 0, w, w); }
}

(async () => {
  try {
    await LV.preloadLiveryAssets(); await HM.preloadHelmetAssets();
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
    if (Q.get('reg') !== '0') await regression();
    if (!BASE && Q.get('look') !== '0') await lookChecks();
  } catch (e) { errors.push(String(e && e.stack || e)); }
  const ok = !errors.length && cases.every(c => c.ok);
  out.textContent = cases.map(c => (c.ok ? 'ok   ' : 'FAIL ') + c.name + '  ' + c.note).join('\n') + (errors.length ? '\n' + errors.join('\n') : '');
  window.__u10 = { ok, reg, cases, errors };
})();
