// fm_livery_artist: the top of the nose of every team, straight from the livery atlas (no WebGL), with the logo boxes measured.
// Query: teams=a,b (default all 11)  swap=slot:brand,..  (applied to every team; "none" empties)  boxes=1 (outline the boxes)
//        scale= (display scale, default 0.78)  design=  colors=base,secondary,accent  z0= z1= (crop along the car, metres)
// window.__nose = { team: { num: [z0, z1] | null, items: [[tag, z0, z1, x0, x1]], minGap, numGap, overlaps: [[a, b]], off: [tag] } }
//   minGap = smallest clear distance between two neighbouring marks on the spine (metres), numGap = smallest distance from the number
//   to any other mark, off = marks that leave the nose surface seen from above.
import { TEAMS, teamById, driverById } from '../js/data/season.js';
import { TEAM_DEALS } from '../js/data/sponsors.js';
import * as LV from '../js/livery.js';

const Q = new URLSearchParams(location.search);
const num = (k, d) => Q.has(k) ? parseFloat(Q.get(k)) : d;
window.__errors = [];
window.addEventListener('error', e => window.__errors.push(String(e.message)));
window.addEventListener('unhandledrejection', e => window.__errors.push(String(e.reason && e.reason.message || e.reason)));

const SIZE = 2048, PPM = SIZE / 5.7, ZMIN = -2.65, ROW_T = 2.5 * PPM;
const Z0 = num('z0', 0.80), Z1 = num('z1', 3.05), XH = 0.30;
// half width of the nose skin that the top view carries, by z (the flat top plus the shoulder that still faces up)
const HALF = [[0.82, 0.20], [1.30, 0.165], [1.70, 0.15], [2.10, 0.13], [2.50, 0.115], [2.82, 0.10], [2.95, 0.075], [3.0, 0.03]];
const halfAt = z => { for (let i = 1; i < HALF.length; i++) if (z <= HALF[i][0]) { const a = HALF[i - 1], b = HALF[i]; return a[1] + (b[1] - a[1]) * Math.max(0, z - a[0]) / (b[0] - a[0]); } return 0.03; };

function visual(teamId, swapStr) {
  const t = teamById[teamId], slots = LV.defaultSlots(t.id);
  if (swapStr) for (const kv of swapStr.split(',')) { const [k, v] = kv.split(':'); if (k) slots[k] = v === 'none' || !v ? null : v; }
  const livery = Object.assign({}, t.livery, { slots, rev: 1 });
  livery.partners = [...new Set([...(TEAM_DEALS[t.id] || []).filter(d => d.start <= 2026 && d.end >= 2026).map(d => d.brand), ...Object.values(slots).filter(Boolean)])];
  if (Q.get('colors')) { const c = Q.get('colors').split(',').map(x => '#' + x); livery.colors = { base: c[0], secondary: c[1], accent: c[2] }; }
  if (Q.get('design')) livery.design = Q.get('design');
  return Object.assign({}, t, { livery });
}

async function main() {
  await LV.preloadLiveryAssets();
  const teams = (Q.get('teams') || TEAMS.map(t => t.id).join(',')).split(','), scale = num('scale', 0.78), grid = document.getElementById('grid');
  const res = {};
  for (const id of teams) {
    const tv = visual(id, Q.get('swap')), driver = driverById[Q.get('driver') || tv.drivers[0]];
    if (LV.ensureLiveryAssets) await LV.ensureLiveryAssets(tv);
    const A = document.createElement('canvas'); A.width = A.height = SIZE;
    for (let k = 0; k < 6; k++) { const miss = LV.withMissing(() => LV.paintLivery(A, tv, [driver.num])); if (!(await LV.loadMissing(miss))) break; }
    const zx = px => px / PPM + ZMIN, xc = py => 1.0 - (py - ROW_T) / PPM;
    const items = [];
    for (const b of LV.liveryBoxes(A)) {
      const xs = b.quad.map(q => q[0]), ys = b.quad.map(q => q[1]);
      const z0 = zx(Math.min(...xs)), z1 = zx(Math.max(...xs)), x0 = xc(Math.max(...ys)), x1 = xc(Math.min(...ys));
      if (Math.min(...ys) < ROW_T || Math.max(...ys) > ROW_T + 2 * PPM) continue;          // not the top view
      if (z1 < 0.95 || Math.abs((x0 + x1) / 2) > 0.02 || x1 - x0 > 0.6) continue;            // only marks on the centre line of the nose
      items.push([b.tag || 'ident', +z0.toFixed(3), +z1.toFixed(3), +x0.toFixed(3), +x1.toFixed(3)]);
    }
    items.sort((a, b) => a[1] - b[1]);
    const nb = items.find(i => i[0] === 'num') || null, overlaps = [], off = [];
    let minGap = 9, numGap = 9;
    for (let i = 0; i < items.length; i++) {
      const a = items[i];
      // leaves the surface: wider than the skin the top view carries at either end of the mark
      if (Math.max(Math.abs(a[3]), Math.abs(a[4])) > Math.min(halfAt(a[1]), halfAt(a[2])) + 0.004 || a[2] > 2.93) off.push(a[0]);
      for (let j = i + 1; j < items.length; j++) {
        const b = items[j], gap = b[1] - a[2];
        if (gap < 0) overlaps.push([a[0], b[0], +gap.toFixed(3)]);
        if (j === i + 1) minGap = Math.min(minGap, gap);
        if (a[0] === 'num' || b[0] === 'num') numGap = Math.min(numGap, gap);
      }
    }
    res[id] = { num: nb ? [nb[1], nb[2]] : null, items, minGap: +minGap.toFixed(3), numGap: +numGap.toFixed(3), overlaps, off };
    // crop of the top view
    const cx = (Z0 - ZMIN) * PPM, cw = (Z1 - Z0) * PPM, cy = ROW_T + (1 - XH) * PPM, ch = 2 * XH * PPM;
    const cv = document.createElement('canvas'); cv.width = Math.round(cw * scale); cv.height = Math.round(ch * scale);
    const g = cv.getContext('2d'); g.imageSmoothingQuality = 'high';
    g.drawImage(A, cx, cy, cw, ch, 0, 0, cv.width, cv.height);
    // the skin outline seen from above
    g.strokeStyle = 'rgba(0,0,0,0.55)'; g.lineWidth = 1;
    for (const sgn of [1, -1]) { g.beginPath(); for (let z = Z0; z <= 3.0; z += 0.02) { const X = (z - Z0) * PPM * scale, Y = (XH - sgn * halfAt(z)) * PPM * scale; if (z === Z0) g.moveTo(X, Y); else g.lineTo(X, Y); } g.stroke(); }
    if (Q.get('boxes') === '1') for (const it of items) {
      g.strokeStyle = it[0] === 'num' ? '#ffe14a' : /^nose|chassisTop/.test(it[0]) ? '#35f08a' : '#5ab8ff'; g.lineWidth = 1;
      g.strokeRect((it[1] - Z0) * PPM * scale, (XH - it[4]) * PPM * scale, (it[2] - it[1]) * PPM * scale, (it[4] - it[3]) * PPM * scale);
    }
    const cell = document.createElement('div'); cell.className = 'cell'; cell.appendChild(cv);
    const r = res[id], bad = !r.num || r.overlaps.length || r.off.length || r.minGap < 0.03;
    const sp = document.createElement('span'); if (bad) sp.className = 'bad';
    sp.textContent = id + '  min gap ' + (r.minGap * 1000).toFixed(0) + ' mm, number gap ' + (r.numGap * 1000).toFixed(0) + ' mm' + (r.overlaps.length ? '  OVERLAP ' + JSON.stringify(r.overlaps) : '') + (r.off.length ? '  OFF ' + r.off.join(',') : '') + (r.num ? '' : '  NO NUMBER');
    cell.appendChild(sp); grid.appendChild(cell);
  }
  window.__nose = res;
  window.__ready = true;
}
main().catch(e => { window.__errors.push(String(e && e.message || e)); window.__ready = true; });
