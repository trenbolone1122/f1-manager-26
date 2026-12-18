// fm_livery_artist dev viewer.
// Query: mode=showroom|atlas|kit (kit=driver|helmet|wear|garage kview= hi= board= boardn= scene=garage|pitwall|paddock|board tid=)  team=  driver=  view=car|side|top|helmet  q=low|med|high
//        look=gucci (Alpine as Gucci Racing Alpine, with the partner positions of the user's career; slots=real keeps the 2026 ones)
//        swap=slot:brand,slot:brand (brand "none" empties the slot)  partners=a,b (active brand list)  colors=base,secondary,accent (hex without #)  design=
//        save=cur6 (update 16: the user's Aston Martin, or with team=team12 the team named after Porsche in his career)
//        az= el= dist= x= y= z= fov= (camera override and look-at point, showroom)  crop=x,y,w,h (atlas, logical px)  wait=ms  swap2= (second show() after the first, to test repainting)
import { TEAMS, teamById, driverById } from '../js/data/season.js';
import { TEAM_DEALS } from '../js/data/sponsors.js';
import * as LV from '../js/livery.js';
import { TEAM_LOOKS } from '../js/livery-slots.js';
import * as SL from '../js/livery-slots.js';
import { CUR6_VISUAL, CUR6_DRIVERS, CUR6_PORSCHE } from './fm_livery_artist-cur6.js';

// Alpine's partner positions and partner list in the user's career (save TEST0001, 1 Jan 2027, read from the read-only copy): Gucci as title partner
const SAVE_ALPINE_2027 = {"slots": {"sidepod": "gucci", "engineCover": "eni", "rearWing": "gucci", "nose": "gucci", "frontWing": "hmoser", "airbox": "eni", "halo": "mercadolibre", "chassis": "disney", "sidepodLower": "msccruises", "rwEndplate": "eni", "fwEndplate": "gucci", "cockpit": "etoro", "noseSide": "gucci", "floor": "delphi", "frontWingFlap": "gucci", "suitChest": "gucci", "suitArm": "eni", "gloves": "alpinestars", "suitBack": "gucci", "boots": "alpinestars", "helmetVisor": "gucci", "helmetSide": "gucci", "garage": "gucci", "cap": "gucci", "crewSuit": "gucci", "pitGantry": "gucci", "capSide": "newera"}, "partners": ["alpinecars", "eni", "etoro", "qatarairways", "castore", "arcticwolf", "modocasino", "indramind", "avature", "boeing", "catonetworks", "atkinsrealis", "valvoline", "delphi", "newera", "alpinestars", "gucci", "msccruises", "mercadolibre", "hmoser", "disney"]};
const Q = new URLSearchParams(location.search);
const num = (k, d) => Q.has(k) ? parseFloat(Q.get(k)) : d;
const mode = Q.get('mode') || 'showroom', quality = Q.get('q') || 'high';
const info = document.getElementById('info'), canvas = document.getElementById('c'), flat = document.getElementById('flat');
window.__errors = [];
window.addEventListener('error', e => window.__errors.push(String(e.message)));
window.addEventListener('unhandledrejection', e => window.__errors.push(String(e.reason && e.reason.message || e.reason)));

// team=team12: a founded team as the game's previewTeam() builds it (update 12): name= code= short= engine= title= follow=name|engine|title,
// own=base,secondary,accent (the player's own colours instead of autoLivery), design=, finish=, drivers=a,b (none: the car carries no number)
function founded(swapStr, rev) {
  const name = Q.get('name') || 'Apex Grand Prix', title = Q.get('title') || null, engine = Q.get('engine') || 'mercedes';
  // identity=brand (update 14b): the brand the team is named after. The palette follows it; the engine maker's logo takes the title
  // places when there is no title partner and the second set beside one, as the spec asks of the game.
  const identity = Q.get('identity') || null;
  const auto = SL.autoLivery({ name, engine, title, follow: Q.get('follow') || (title ? 'title' : 'name'), brand: identity });
  const own = Q.get('own') ? Q.get('own').split(',').map(x => '#' + x.toUpperCase()) : null;
  const colors = own ? { base: own[0], secondary: own[1], accent: own[2] } : auto.colors;
  const slots = {}; for (const id of SL.SLOT_IDS) slots[id] = null;
  if (title) for (const sl of SL.SLOTS) if (sl.cls === 'prime' || sl.id === 'suitChest') slots[sl.id] = title;
  if (identity && identity !== title) for (const id of SL.identitySlots(title ? 'second' : 'title')) slots[id] = identity;
  if (swapStr) for (const kv of swapStr.split(',')) { const [k, v] = kv.split(':'); for (const id of k === 'all' ? Object.keys(slots) : k === 'car' ? SL.SLOTS.filter(q => q.area === 'car').map(q => q.id) : [k]) slots[id] = v === 'none' || !v ? null : v; }
  const code = (Q.get('code') || name.replace(/[^A-Za-z]/g, '').slice(0, 3)).toUpperCase();
  window.__auto = auto;
  return { id: 'team12', name, short: Q.get('short') || name.split(' ')[0], code, chassis: code + '01', pu: engine, color: auto.color, color2: auto.color2, custom: true, ...(identity ? { identity } : {}),
    drivers: Q.get('drivers') ? Q.get('drivers').split(',') : [],
    livery: { base: colors.base, secondary: colors.secondary, accent: colors.accent, finish: Q.get('finish') || auto.finish, design: Q.get('design') || auto.design, slots,
      partners: [...new Set(Object.values(slots).filter(Boolean))], board: [], personal: {}, colors: null, rev: rev || 0 } };
}
function visual(teamId, swapStr, rev) {
  if (teamId === 'team12' && Q.get('save') !== 'cur6') return founded(swapStr, rev);
  // save=cur6 (update 16): Aston Martin exactly as the game builds it from the user's career (read-only copy), plus the swaps
  if (Q.get('save') === 'cur6') {
    const v = JSON.parse(JSON.stringify(teamId === 'team12' ? CUR6_PORSCHE : CUR6_VISUAL)); v.livery.rev = (v.livery.rev || 0) + (rev || 1);
    if (swapStr) for (const kv of swapStr.split(',')) { const [k, b] = kv.split(':'); if (k) v.livery.slots[k] = b === 'none' || !b ? null : b; }
    v.livery.partners = [...new Set([...v.livery.partners, ...Object.values(v.livery.slots).filter(Boolean)])];
    return v;
  }
  const t = teamById[teamId] || TEAMS[0];
  const slots = LV.defaultSlots ? LV.defaultSlots(t.id) : {};
  // look=gucci: the team visual as the game builds it while the look applies (look, logo, colours, the name) with the positions of the
  // user's career; slots=real keeps the 2026 placements instead
  const look = Q.get('look') && t.id === 'alpine' && TEAM_LOOKS[t.id] ? TEAM_LOOKS[t.id][Q.get('look')] : null;
  if (look && Q.get('slots') !== 'real') { for (const k of Object.keys(slots)) slots[k] = null; Object.assign(slots, SAVE_ALPINE_2027.slots); }
  // title:brand fills every title-level position, all:brand every slot
  const GROUP = { title: ['sidepod', 'engineCover', 'rearWing', 'nose', 'frontWing', 'halo', 'mirror', 'suitChest', 'helmetVisor', 'garage', 'cap'], all: Object.keys(slots) };
  if (swapStr) for (const kv of swapStr.split(',')) { const [k, v] = kv.split(':'); for (const id of GROUP[k] || [k]) if (id) slots[id] = v === 'none' || !v ? null : v; }
  const livery = Object.assign({}, t.livery, { slots, rev: rev || 1 });
  // the team's real 2026 partners plus whatever the query put on a position, as the game's teamVisual would list them
  livery.partners = Q.get('partners') ? Q.get('partners').split(',')
    : [...new Set([...(TEAM_DEALS[t.id] || []).filter(d => d.start <= 2026 && d.end >= 2026).map(d => d.brand), ...Object.values(slots).filter(Boolean)])];
  if (Q.get('colors')) { const c = Q.get('colors').split(',').map(x => '#' + x); livery.colors = { base: c[0], secondary: c[1], accent: c[2] }; }
  if (Q.get('design')) livery.design = Q.get('design');
  const out = Object.assign({}, t, { livery });
  if (look) {
    Object.assign(out, { look: look.id, logo: look.logo, color: look.color, color2: look.color2, name: 'Gucci Racing Alpine Formula One Team' });
    if (!Q.get('partners') && Q.get('slots') !== 'real') livery.partners = [...new Set([...SAVE_ALPINE_2027.partners, ...Object.values(slots).filter(Boolean)])];
  }
  if (Q.get('name')) { out.name = Q.get('name'); out.short = Q.get('short') || out.short; }
  return out;
}

async function main() {
  const teamId = Q.get('team') || 'ferrari';
  const tv = visual(teamId, Q.get('swap'), 1);
  const driver = driverById[Q.get('driver') || (Q.get('save') === 'cur6' && tv.id === 'astonmartin' ? CUR6_DRIVERS[1] : tv.drivers[0])] || (teamId === 'team12' ? null : driverById[TEAMS[0].drivers[0]]);
  const carNum = driver ? driver.num : '';
  if (mode === 'atlas') {
    await LV.preloadLiveryAssets();
    if (LV.ensureLiveryAssets) await LV.ensureLiveryAssets(tv);
    const size = num('size', 2048);
    const cv = document.createElement('canvas'); cv.width = cv.height = size;
    for (let k = 0; k < 6; k++) { const miss = LV.withMissing(() => LV.paintLivery(cv, tv, [carNum])); if (!(await LV.loadMissing(miss))) break; }
    if (Q.get('band')) {   // sidepod flank guide: red = where the side artwork ends (top), cyan = belt line (below it the skin tucks under)
      const TOP = [[-1.7,0.214],[-1.6,0.246],[-1.5,0.267],[-1.4,0.286],[-1.3,0.305],[-1.2,0.308],[-1.1,0.317],[-1,0.342],[-0.9,0.356],[-0.8,0.359],[-0.7,0.38],[-0.6,0.396],[-0.5,0.413],[-0.4,0.429],[-0.3,0.443],[-0.2,0.458],[-0.1,0.472],[0,0.484],[0.1,0.493],[0.2,0.5],[0.3,0.504],[0.4,0.509],[0.5,0.512],[0.6,0.512]];
      const OLD = [[-1.7,0.156],[-1.6,0.176],[-1.5,0.194],[-1.4,0.215],[-1.3,0.236],[-1.2,0.257],[-1.1,0.278],[-1,0.299],[-0.9,0.319],[-0.8,0.338],[-0.7,0.358],[-0.6,0.373],[-0.5,0.389],[-0.4,0.405],[-0.3,0.419],[-0.2,0.433],[-0.1,0.448],[0,0.461],[0.1,0.471],[0.2,0.478],[0.3,0.483],[0.4,0.488],[0.5,0.492],[0.6,0.492]];
      const BELT = [[-1.7,0.129],[-1.6,0.132],[-1.5,0.139],[-1.4,0.149],[-1.3,0.16],[-1.2,0.172],[-1.1,0.208],[-1,0.223],[-0.9,0.237],[-0.8,0.251],[-0.7,0.264],[-0.6,0.279],[-0.5,0.325],[-0.4,0.339],[-0.3,0.353],[-0.2,0.366],[-0.1,0.38],[0,0.395],[0.1,0.408],[0.2,0.42],[0.3,0.429],[0.4,0.437],[0.5,0.425],[0.6,0.423]];
      const g = cv.getContext('2d'), uv = [0, 0];
      for (const fr of ['R', 'L']) for (const [line, col] of [[TOP, '#ff0030'], [OLD, '#ff9a00'], [BELT, '#00d0ff']]) {
        g.strokeStyle = col; g.lineWidth = size / 1024; g.beginPath();
        line.forEach(([z, y], i) => { LV.frameUV(fr, 0.6, y, z, uv); const X = uv[0] * size, Y = (1 - uv[1]) * size; if (i) g.lineTo(X, Y); else g.moveTo(X, Y); });
        g.stroke();
      }
    }
    canvas.style.display = 'none'; flat.style.display = 'flex';
    let show = cv;
    if (Q.get('crop')) {
      const [x, y, w, h] = Q.get('crop').split(',').map(Number), k = size / 2048;
      show = document.createElement('canvas'); show.width = w * k; show.height = h * k;
      show.getContext('2d').drawImage(cv, x * k, y * k, w * k, h * k, 0, 0, w * k, h * k);
    }
    flat.appendChild(show);
    window.__ready = true; return;
  }
  if (mode === 'cover') {
    // Flat, unlit, orthographic views of the real car mesh at 1 logical px = 1 atlas px: exactly what each view shows of the artwork.
    // side=R|L (default R), top=1 for the plan view, lod=0|1|2, scale= (default 1), crop=x,y,w,h in logical px of the view
    const THREE = await import('three'); const C = await import('../js/car.js');
    await LV.preloadLiveryAssets(); if (LV.ensureLiveryAssets) await LV.ensureLiveryAssets(tv);
    const car = C.createCar({ team: tv, driver, quality: 'high', hero: true }); if (car.ready) await car.ready;
    car.setLOD(num('lod', 0)); car.update && car.update(0.016);
    const PPM = 2048 / 5.7, top = Q.get('top') === '1', k = num('scale', 1), W = 2048, H = Math.round((top ? 2.0 : 1.25) * PPM);
    const scene = new THREE.Scene(); scene.background = new THREE.Color('#20242c'); scene.add(car.group);
    const grey = new THREE.MeshBasicMaterial({ color: '#3a3f48' });
    car.group.traverse(o => { if (!o.isMesh) return; if (o.name === 'contact-shadow') { o.visible = false; return; } const mp = o.material && o.material.map; o.material = (o.name === 'body' || o.name === 'flaps') && mp ? new THREE.MeshBasicMaterial({ map: mp }) : (mp ? new THREE.MeshBasicMaterial({ map: mp }) : grey); });
    const cam = top ? new THREE.OrthographicCamera(-2.65, 3.05, 1.0, -1.0, 0.1, 20) : new THREE.OrthographicCamera(-2.65, 3.05, 1.25, 0, 0.1, 20);
    const sgn = Q.get('side') === 'L' ? 1 : -1;
    if (top) { cam.position.set(0, 8, 0); cam.up.set(1, 0, 0); cam.lookAt(0, 0, 0); }
    else { cam.position.set(sgn * 8, 0, 0); cam.up.set(0, 1, 0); cam.lookAt(0, 0, 0); if (sgn > 0) { cam.left = -3.05; cam.right = 2.65; cam.updateProjectionMatrix(); } }
    // rear=<elevation in degrees>: the rear wing seen from behind (0 = level, 12 = the chase camera), 1000 px per metre
    let RW_ = W * k, RH_ = H * k;
    if (Q.has('rear')) {
      const e = num('rear', 0) * Math.PI / 180, c2 = new THREE.OrthographicCamera(-0.62, 0.62, 0.2, -0.2, 0.1, 30);
      c2.position.set(0, 0.86 + 8 * Math.sin(e), -2.3 - 8 * Math.cos(e)); c2.lookAt(0, 0.86, -2.3); cam.copy(c2); RW_ = 1240; RH_ = 400;
    }
    const r = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true }); r.setPixelRatio(1); r.setSize(RW_, RH_); r.outputColorSpace = THREE.SRGBColorSpace;
    r.render(scene, cam); await new Promise(z => setTimeout(z, 400)); r.render(scene, cam);
    canvas.style.display = 'none'; flat.style.display = 'flex';
    let show = r.domElement;
    if (Q.get('crop')) {
      const [x, y, w, h] = Q.get('crop').split(',').map(Number);
      show = document.createElement('canvas'); show.width = w * k; show.height = h * k;
      show.getContext('2d').drawImage(r.domElement, x * k, y * k, w * k, h * k, 0, 0, w * k, h * k);
    }
    show.style.width = show.width + 'px'; show.style.height = show.height + 'px';
    flat.appendChild(show);
    window.__ready = true; return;
  }
  if (mode === 'audit') {
    // How much of every logo is really visible on the car. The atlas is painted, the car is rendered flat and unlit from the side
    // and from above at 1 atlas px per px (parts that carry no livery in magenta), and every logo box is compared pixel by pixel.
    // Output: the two views with the boxes outlined (green >= 90 % of the ink visible, amber >= 60 %, red below) and window.__stats.audit.
    const THREE = await import('three'); const C = await import('../js/car.js');
    await LV.preloadLiveryAssets(); if (LV.ensureLiveryAssets) await LV.ensureLiveryAssets(tv);
    const A = document.createElement('canvas'); A.width = A.height = 2048;
    for (let k = 0; k < 6; k++) { const miss = LV.withMissing(() => LV.paintLivery(A, tv, [carNum])); if (!(await LV.loadMissing(miss))) break; }
    if (Q.get('contrast')) { globalThis.__LIVERY_PROBE = true; LV.paintLivery(A, tv, [carNum]); globalThis.__LIVERY_PROBE = false; }
    const boxes = LV.liveryBoxes(A);
    const car = C.createCar({ team: tv, driver, quality: 'high' }); if (car.ready) await car.ready;
    car.setLOD(num('lod', 0)); car.update && car.update(0.016);
    const PPM = 2048 / 5.7, W = 2048, HS = Math.round(1.25 * PPM), HT = Math.round(2.0 * PPM);
    const scene = new THREE.Scene(); scene.background = new THREE.Color('#ff00ff'); scene.add(car.group);
    const mag = new THREE.MeshBasicMaterial({ color: '#ff00ff' });
    car.group.traverse(o => { if (!o.isMesh) return; if (o.name === 'contact-shadow') { o.visible = false; return; } const mp = o.material && o.material.map; o.material = (o.name === 'body' || o.name === 'flaps') && mp ? new THREE.MeshBasicMaterial({ map: mp }) : mag; });
    const r = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true }); r.setPixelRatio(1); r.outputColorSpace = THREE.SRGBColorSpace;
    const shoot = (cam, H) => { r.setSize(W, H); r.render(scene, cam); const c = document.createElement('canvas'); c.width = W; c.height = H; c.getContext('2d', { willReadFrequently: true }).drawImage(r.domElement, 0, 0); return c; };
    const cs = new THREE.OrthographicCamera(-2.65, 3.05, 1.25, 0, 0.1, 20); cs.position.set(-8, 0, 0); cs.up.set(0, 1, 0); cs.lookAt(0, 0, 0);
    const ct = new THREE.OrthographicCamera(-2.65, 3.05, 1.0, -1.0, 0.1, 20); ct.position.set(0, 8, 0); ct.up.set(1, 0, 0); ct.lookAt(0, 0, 0);
    await new Promise(z => setTimeout(z, 300));
    const VS = shoot(cs, HS), VT = shoot(ct, HT);
    const ad = A.getContext('2d', { willReadFrequently: true });
    const out = [], rows = [];
    const dist = (p, i, q, j) => Math.abs(p[i] - q[j]) + Math.abs(p[i + 1] - q[j + 1]) + Math.abs(p[i + 2] - q[j + 2]);
    for (const b of boxes) {
      const xs = b.quad.map(q => q[0]), ys = b.quad.map(q => q[1]);
      const cx = (xs[0] + xs[2]) / 2, cy = (ys[0] + ys[2]) / 2;
      const fr = cy < HS ? 'R' : cy < 2 * HS ? 'L' : cy < 2 * HS + HT ? 'T' : 'X';
      if (fr !== 'R' && fr !== 'T') continue;
      const row = fr === 'R' ? 0 : 2 * HS, view = fr === 'R' ? VS : VT, vh = fr === 'R' ? HS : HT;
      const x0 = Math.max(0, Math.floor(Math.min(...xs))), x1 = Math.min(W, Math.ceil(Math.max(...xs)));
      const y0 = Math.max(row, Math.floor(Math.min(...ys))), y1 = Math.min(row + vh, Math.ceil(Math.max(...ys)));
      const w = x1 - x0, h = y1 - y0; if (w < 2 || h < 2) continue;
      const pa = ad.getImageData(x0, y0, w, h).data, pv = view.getContext('2d').getImageData(x0, y0 - row, w, h).data;
      // background = most common colour on the rim of the box
      const cnt = new Map(); let bg = 0, best = 0;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { if (y > 1 && y < h - 2 && x > 1 && x < w - 2) continue; const i = (y * w + x) * 4, k = (pa[i] >> 3) << 10 | (pa[i + 1] >> 3) << 5 | (pa[i + 2] >> 3); const n = (cnt.get(k) || 0) + 1; cnt.set(k, n); if (n > best) { best = n; bg = i; } }
      const bgc = [pa[bg], pa[bg + 1], pa[bg + 2]];
      let ink = 0, vis = 0;
      for (let i = 0; i < pa.length; i += 4) {
        if (dist(pa, i, bgc, 0) < 90) continue;
        ink++;
        if (dist(pv, i, pa, i) < 110 && dist(pv, i, pa, i) < dist(pv, i, bgc, 0)) vis++;
      }
      const sw = Math.hypot(b.quad[1][0] - b.quad[0][0], b.quad[1][1] - b.quad[0][1]) / PPM, sh = Math.hypot(b.quad[3][0] - b.quad[0][0], b.quad[3][1] - b.quad[0][1]) / PPM;
      const pct = ink ? Math.round(100 * vis / ink) : -1;
      out.push({ fr, quad: b.quad, row, pct, tag: b.tag });
      rows.push([b.tag || '-', fr, pct, +sw.toFixed(3), +sh.toFixed(3), +((cx / PPM) - 2.65).toFixed(2), +(fr === 'R' ? 1.25 - cy / PPM : 1.0 - (cy - row) / PPM).toFixed(3)]);
    }
    window.__stats = { audit: Q.get('full') ? rows : rows.filter(q => q[2] < num('min', 90)) };
    // contrast=1: marks whose ink does not stand out from the paint under it: [tag, frame, fx, fy, strong, w, h, z, y]
    if (Q.get('contrast')) {
      const PP = 2048 / 5.7;
      window.__stats.contrast = boxes.filter(b => b.ink && (b.ink.fx < num('fx', 0.8) || b.ink.fy < num('fy', 0.4) || b.ink.strong < num('strong', 0.35))).map(b => {
        const xs = b.quad.map(q => q[0]), ys = b.quad.map(q => q[1]), cx = (xs[0] + xs[2]) / 2, cy = (ys[0] + ys[2]) / 2;
        return [b.tag || '-', cy < HS ? 'R' : cy < 2 * HS ? 'L' : cy < 2 * HS + HT ? 'T' : 'X', b.ink.fx, b.ink.fy, b.ink.strong, +(Math.hypot(xs[1] - xs[0], ys[1] - ys[0]) / PP).toFixed(2), +(Math.hypot(xs[3] - xs[0], ys[3] - ys[0]) / PP).toFixed(2), +(cx / PP - 2.65).toFixed(2), +(cy / PP).toFixed(2)];
      });
    }
    if (Q.get('probe')) {   // probe=z,z,..: runs of livery-carrying surface along the vertical line at each z of the side view: [y0, y1, colour]
      const g = VS.getContext('2d'), pr = {};
      for (const zs of Q.get('probe').split(',')) {
        const x = Math.round((parseFloat(zs) + 2.65) * PPM), d = g.getImageData(x, 0, 1, HS).data, runs = []; let st = -1, col = '';
        const hex = i => '#' + [d[i], d[i + 1], d[i + 2]].map(v => (v >> 4).toString(16)).join('');
        for (let y = 0; y <= HS; y++) {
          const i = y * 4, on = y < HS && !(d[i] > 240 && d[i + 1] < 16 && d[i + 2] > 240), c = on ? hex(i) : '';
          if (st >= 0 && c !== col) { if (y - st > 3) runs.push([+(1.25 - y / PPM).toFixed(3), +(1.25 - st / PPM).toFixed(3), col]); st = -1; }
          if (on && st < 0) { st = y; col = c; }
        }
        pr[zs] = runs;
      }
      window.__stats.probe = pr;
    }
    canvas.style.display = 'none'; flat.style.display = 'flex'; flat.style.flexDirection = 'column'; flat.style.flexWrap = 'nowrap';
    for (const [view, fr] of [[VS, 'R'], [VT, 'T']]) {
      const g = view.getContext('2d'); g.lineWidth = 2; g.font = '600 12px sans-serif';
      for (const o of out) if (o.fr === fr) {
        g.strokeStyle = o.pct >= 90 ? '#00e676' : o.pct >= 60 ? '#ffb300' : '#ff1744';
        g.beginPath(); o.quad.forEach((q, i) => i ? g.lineTo(q[0], q[1] - o.row) : g.moveTo(q[0], q[1] - o.row)); g.closePath(); g.stroke();
        g.fillStyle = g.strokeStyle; g.fillText((o.tag || '') + ' ' + o.pct, Math.min(...o.quad.map(q => q[0])), Math.min(...o.quad.map(q => q[1])) - o.row - 3);
      }
      if (fr === 'T' && Q.get('top') === '0') continue;
      view.style.maxWidth = 'none'; view.style.maxHeight = 'none'; view.style.width = W * num('scale', 1) + 'px';
      flat.appendChild(view);
    }
    window.__ready = true; return;
  }
  if (mode === 'kit') {
    const K = await import('../js/kit2d.js');
    await LV.preloadLiveryAssets();
    canvas.style.display = 'none'; flat.style.display = 'flex';
    const W = num('w', 560), H = num('h', 700), kit = Q.get('kit');
    const mk = (w, h) => { const c = document.createElement('canvas'); c.style.width = w + 'px'; c.style.height = h + 'px'; flat.appendChild(c); return c; };
    if (Q.get('board')) tv.livery.board = Q.get('board') === 'none' ? [] : Q.get('board').split(',');
    // boardn=N: the first N brands that have artwork as the partner board, split as the game hands it (headline row of 8, then the rest)
    if (Q.has('boardn')) {
      const { BRANDS } = await import('../js/data/sponsors.js');
      const ids = BRANDS.map(q => q.id).filter(id => LV.findLogo(id, 'white') || LV.findLogo(id, 'color')).slice(0, num('boardn', 0));
      tv.livery.board = ids; tv.livery.boardRows = { top: ids.slice(0, 8), row: ids.slice(8) };
      window.__board = ids.length;
    }
    // tid=team12: the same visual under an id no table knows (a founded team)
    if (Q.get('tid')) { tv.id = Q.get('tid'); }
    const o = { view: Q.get('kview') || undefined, highlight: Q.get('hi') || undefined, scene: Q.get('scene') || undefined };
    const t0 = performance.now();
    if (kit) {
      // kit=driver|helmet|wear|garage  kview=both|front|back|all|side|top|rear  hi=<position id>  board=a,b,c|none  w= h=
      flat.style.alignItems = 'flex-start'; flat.style.justifyContent = 'flex-start';
      const a = mk(W, H);
      if (kit === 'driver') await K.renderDriver(a, tv, driver, o);
      else if (kit === 'helmet') await K.renderHelmet(a, tv, driver, o);
      else if (kit === 'wear') await K.renderTeamWear(a, tv, o);
      else if (kit === 'garage') await K.renderGarage(a, tv, o);
      window.__stats = { ms: Math.round(performance.now() - t0), spots: K.kitSpots(a).map(q => q.id).join(',') };
    } else { const a = mk(W, H), b = mk(num('w2', W), num('h2', H)); await K.renderSuit(a, tv, driver); await K.renderKit(b, tv); }
    window.__ready = true; return;
  }
  const m = await import('../js/showroom.js');
  const s = m.createShowroom(canvas, { quality });
  window.__showroom = s;
  const req = { team: tv, driver, view: Q.get('view') || 'car' };
  s.show(req); s.resize();
  if (s.ready) await s.ready;
  if (Q.get('swap2')) { s.show({ team: visual(teamId, Q.get('swap2'), 2), driver, view: req.view }); }
  if (s.settle) await s.settle();
  const cam = {}; for (const k of ['az', 'el', 'dist', 'x', 'y', 'z', 'fov']) if (Q.has(k)) cam[k] = num(k, 0);
  if (Object.keys(cam).length && s.setCamera) s.setCamera(cam);
  if (s.renderOnce) s.renderOnce(); else { s.start(); await new Promise(r => setTimeout(r, num('wait', 3000))); s.stop(); }
  window.__stats = s.stats ? s.stats() : {};
  if (Q.get('info') === '1') info.textContent = JSON.stringify(window.__stats);
  window.__ready = true;
}
main().catch(e => { window.__errors.push(String(e && e.stack || e)); info.textContent = String(e && e.stack || e); window.__ready = true; });
