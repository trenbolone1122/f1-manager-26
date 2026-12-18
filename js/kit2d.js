// F1 Manager 26: the driver in race suit, the helmet views, the team wear and the garage and paddock, drawn on 2D canvases
// (livery screen, driver pages). No WebGL: the helmet views use the software renderer of js/helmet.js on the same painted skin
// as the 3D helmet, so Hamilton's crown carries the official Perplexity mark and wordmark here too.
// Owner: fm_livery_artist.
//   renderDriver(canvas, teamVisual, driverInfo, { view: 'both' | 'front' | 'back', highlight })   full length driver, helmet on:
//       suitChest, suitShoulder, suitCollar, suitArm, suitForearm, suitBelt, suitLeg, suitBack, gloves, boots and the podium cap (driverCap);
//       front, top to bottom (update 5): suitChestLower, suitAbdomen, suitSide (flank panels), suitHip, suitKnee, suitShin.
//       view 'torso' and 'legs' are close-ups of the front: collar to belt, and belt to boots
//   renderHelmet(canvas, teamVisual, driverInfo, { view: 'all' | 'front' | 'side' | 'top' | 'rear', highlight })
//       helmetVisor, helmetSide, helmetTop, helmetFront, helmetRear, helmetChinSide (front and side views), helmetLowerSide (side view)
//   renderTeamWear(canvas, teamVisual, { highlight })   teamShirt, teamShirtUpper, teamShirtLower, teamShirtCollar, teamShirtBack, teamShirtSleeve,
//       teamJacket, teamJacketUpper, teamJacketLower, teamJacketSleeve, cap, capSide, crewSuit, crewHelmet, headset. The shirt front and
//       the jacket front carry the most positions and are drawn largest
//   renderGarage(canvas, teamVisual, { highlight })     garage, garageBoard (livery.board), pitGantry, pitWall, backdrop, transporter, hospitality
//   renderGarage(canvas, teamVisual, { highlight, scene })   update 11, one scene drawn large. scene 'garage': garage, garageHeader, pitGantry,
//       garageWallLeft, garageWallRight, garageFloor, garageCabinets, tyreBlankets, and the board as it hangs on the back wall;
//       'pitwall': pitWall, pitWallCanopy, pitWallScreens, pitWallSide, pitBoard; 'paddock': backdrop, transporter, hospitality;
//       'board': the partner board, 8 headline places (boardTop) over 52 standard places (boardRow), from
//       teamVisual.livery.boardRows = { top: [brand ids], row: [brand ids] } (or the flat livery.board on the standard rows).
//       kitSpots then gives one spot per place: { id: 'boardTop' | 'boardRow', place, brand, x, y, w, h }
//   renderSuit(canvas, teamVisual, driverInfo)          = renderDriver front      renderKit(canvas, teamVisual) = shirt, cap and garage
//   kitSpots(canvas) -> [{ id, x, y, w, h }]            where each position sits on the last drawing, in CSS px of the canvas
// All return Promise<true>: they paint at once with what is in memory and again when missing logo files have arrived.
// The canvas keeps its CSS size; its pixel size follows it (device pixel ratio capped at 2). Empty position = clean cloth or panel.
// highlight: a position id; its place is outlined, also when it is empty.
import { retryImport } from './retry-import.js';
import { placeBrand, brandShape, withMissing, loadMissing, findTeamLogo, inkBox, mixHex, shade, preloadLiveryAssets, placeLookMark, noteTeam } from './livery.js';
import { resolveSlots, SLOTS, lookOf, dressOf, BOARD_PLACES, identityOf, identityLogo } from './livery-slots.js';
import { driverById } from './data/season.js';
import { paintHelmetSkin, rasterHelmet, helmetSkinKey, crownReady, preloadHelmetAssets, HELMET_VIEW_SPAN } from './helmet.js';

const FONT = "'Saira Condensed','Titillium Web','Arial Narrow',Arial,sans-serif";
const rgb = h => { const s = String(h || '#808080').replace('#', ''); const f = s.length === 3 ? s.replace(/./g, m => m + m) : s; return [0, 2, 4].map(i => parseInt(f.slice(i, i + 2), 16) || 0); };
const lin = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
const lum = h => { const c = rgb(h); return 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]); };
const contrast = (a, b) => { const x = lum(a) + 0.05, y = lum(b) + 0.05; return x > y ? x / y : y / x; };
const inkOn = bg => (lum(bg) > 0.36 ? '#15161a' : '#ffffff');
const rgba = (h, a) => { const c = rgb(h); return `rgba(${c[0]},${c[1]},${c[2]},${a})`; };

// Race suit and team wear colours per team: body, side panels, trim (collar, belt, piping), second trim.
const WEAR = {
  ferrari: { body: '#D40000', side: '#A30000', trim: '#FFFFFF', line: '#FFE600' },
  mclaren: { body: '#FF8000', side: '#1D202B', trim: '#1D202B', line: '#007A99' },
  mercedes: { body: '#101216', side: '#1E2128', trim: '#00D2BE', line: '#C9CED1' },
  redbull: { body: '#11205E', side: '#0B1540', trim: '#E2231A', line: '#FFC20E' },
  astonmartin: { body: '#00665E', side: '#0A1F1F', trim: '#CEDC00', line: '#0A1F1F' },
  williams: { body: '#0F6FD0', side: '#0A1E4A', trim: '#FFFFFF', line: '#9FD3F2' },
  audi: { body: '#AEB0B2', side: '#141414', trim: '#FF2D00', line: '#141414' },
  alpine: { body: '#0A5EA8', side: '#F08CB7', trim: '#FFFFFF', line: '#F08CB7' },
  haas: { body: '#F2F2F0', side: '#15161A', trim: '#E00024', line: '#15161A' },
  racingbulls: { body: '#FFFFFF', side: '#122A8A', trim: '#122A8A', line: '#E2231A' },
  cadillac: { body: '#F2F4F5', side: '#111111', trim: '#111111', line: '#9EA2A8' },
};
function wearOf(tv) {
  const lk = dressOf(tv);
  if (lk && lk.kit) return Object.assign({}, lk.kit);                // a look dresses the whole team (update 10: Gucci Racing Alpine) while the car wears its paint
  const lv = (tv && tv.livery) || {}, c = lv.colors, d = WEAR[tv && tv.id] || { body: lv.base || (tv && tv.color) || '#333640', side: lv.secondary || '#15161a', trim: lv.accent || '#ffffff', line: lv.accent || '#ffffff' };
  let w = d;
  if (c && c.base) w = { body: c.base, side: c.secondary || shade(c.base, 0.6), trim: c.accent || inkOn(c.base), line: c.accent || c.secondary || inkOn(c.base) };
  if (lv.design === 'stealth') w = { body: '#15161A', side: '#0C0D10', trim: (c && c.base) || d.trim, line: (c && c.accent) || d.line };
  else if (lv.design === 'heritage') w = { body: w.body, side: shade(w.body, 0.62), trim: lum(w.body) > 0.5 ? '#15161a' : '#ffffff', line: w.trim };
  // trim must show on the body
  if (contrast(w.trim, w.body) < 1.35) w = Object.assign({}, w, { trim: inkOn(w.body) });
  return w;
}

// ---------------------------------------------------------------------------------------------------------
// canvas housekeeping
// ---------------------------------------------------------------------------------------------------------
const SIZE = new WeakMap(), JOB = new WeakMap();
/** Sizes the bitmap to the canvas's CSS box (or keeps the attribute size when it has none). Returns { ctx, W, H } in CSS px. */
function prepare(canvas) {
  const dpr = Math.min(2, (typeof window !== 'undefined' && window.devicePixelRatio) || 1);
  let s = SIZE.get(canvas);
  const cw = canvas.clientWidth, ch = canvas.clientHeight;
  if (!s || (cw && ch && (cw !== s.W || ch !== s.H))) {
    if (cw && ch) {
      // a canvas without any CSS size reports its attribute size as its client size: pin that as its CSS size
      if (!s && cw === canvas.width && ch === canvas.height && !canvas.style.width && !canvas.style.height) { canvas.style.width = cw + 'px'; canvas.style.height = ch + 'px'; }
      s = { W: cw, H: ch, k: dpr };
      canvas.width = Math.round(cw * dpr); canvas.height = Math.round(ch * dpr);
    } else s = { W: canvas.width, H: canvas.height, k: 1 };       // not in the document: paint at the pixel size it has
    SIZE.set(canvas, s);
  }
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(s.k, 0, 0, s.k, 0, 0); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  return { ctx, W: s.W, H: s.H, k: s.k };
}
/** Paints now, then again each time missing files have loaded (at most three rounds). */
function run(canvas, paint) {
  const token = {}; JOB.set(canvas, token);
  const once = () => withMissing(() => { try { paint(); } catch (e) { console.warn('[kit2d] paint failed', e); } });
  const step = (miss, left) => (miss.size && left > 0
    ? loadMissing(miss).then(ok => { if (!ok || JOB.get(canvas) !== token) return true; return step(once(), left - 1); })
    : Promise.resolve(true));
  once();
  return Promise.all([preloadLiveryAssets().catch(() => null), preloadHelmetAssets().catch(() => null)]).then(() => (JOB.get(canvas) === token ? step(once(), 3) : true));
}

// ---------------------------------------------------------------------------------------------------------
// drawing helpers
// ---------------------------------------------------------------------------------------------------------
const P = d => new Path2D(d);
function rr(c, x, y, w, h, r) { r = Math.min(r, w / 2, h / 2); c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); }
/** Brand logo centred at (x, y) in a w x h box on a surface of known colour. Returns false when the slot is empty. */
function logoAt(c, brand, x, y, w, h, o = {}) {
  if (!brand) return false;
  let rot = o.rot || 0, hc = o.hc || h;
  // a strip that runs up a sleeve, a flank or a leg: a wordmark reads along it, a roundel, shield or compact mark stands upright in it
  if (o.up && Math.abs(rot) > 45 && brandShape(brand, w, h, { hc, mark: o.mark }).aspect <= 1.7) { rot += rot < 0 ? 90 : -90; [w, h, hc] = o.up; }
  c.save(); c.translate(x, y); if (rot) c.rotate(rot * Math.PI / 180);
  placeBrand(c, brand, w, h, { hc, surface: o.surface, plate: o.plate, mark: o.mark });
  c.restore(); return true;
}
// mean colour of a logo's ink, and a one-colour copy for surfaces its own colours vanish on
const INKCOL = new Map(), MONO = new Map();
function inkColor(im) {
  let v = INKCOL.get(im.src); if (v) return v;
  try {
    const n = 24, cv = document.createElement('canvas'); cv.width = cv.height = n; const x = cv.getContext('2d', { willReadFrequently: true });
    x.drawImage(im, 0, 0, n, n); const d = x.getImageData(0, 0, n, n).data; let r = 0, g = 0, b = 0, a = 0;
    for (let i = 0; i < d.length; i += 4) { const w = d[i + 3] / 255; r += d[i] * w; g += d[i + 1] * w; b += d[i + 2] * w; a += w; }
    v = a > 0 ? '#' + [r / a, g / a, b / a].map(q => Math.round(q).toString(16).padStart(2, '0')).join('') : '#808080';
  } catch (e) { v = '#808080'; }
  INKCOL.set(im.src, v); return v;
}
function mono(im, hex) {
  const key = im.src + '|' + hex; let cv = MONO.get(key); if (cv) return cv;
  cv = document.createElement('canvas'); cv.width = im.naturalWidth || im.width; cv.height = im.naturalHeight || im.height;
  const x = cv.getContext('2d'); x.drawImage(im, 0, 0); x.globalCompositeOperation = 'source-in'; x.fillStyle = hex; x.fillRect(0, 0, cv.width, cv.height);
  MONO.set(key, cv); return cv;
}
/** Team crest or wordmark centred at (x, y), fitted into w x h, in the version that reads on the surface. */
// Update 14b: the team mark of a team named after a brand is that brand's logo itself when the brand has no separate compact
// mark (a roundel, a crest). Its position on the garage wall then shows the logo once, large, not twice.
function markIs(tv, brand) { if (identityOf(tv) !== brand) return false; const l = identityLogo(tv, { small: true }); return !!l && !l.mark; }
function teamMark(c, tv, x, y, w, h, surface) {
  const look = lookOf(tv);
  if (look) {
    // the logo of the look in its own colours on dark cloth and panels, one dark colour on a light one; small places take the symbol alone
    c.save(); c.translate(x, y);
    const ok = placeLookMark(c, look, w, h, { symbol: h <= 26, tint: lum(surface) < 0.3 ? null : '#15161a' });
    c.restore(); return ok;
  }
  const col = findTeamLogo(tv.id, 'color'), white = findTeamLogo(tv.id, 'white');
  let im = lum(surface) < 0.3 ? (white || col) : col, src = im;
  if (!im) return false;
  if (!im.badge && im === col && contrast(inkColor(col), surface) < 1.4) {     // a badge is a plate with its own edge: it holds anywhere
    // the crest's own colour is the colour of the cloth: one-colour version, dark or white, whichever reads
    const dark = contrast('#15161a', surface) >= contrast('#ffffff', surface);
    if (!dark && white) { im = white; src = white; } else { im = white || col; src = mono(im, dark ? '#15161a' : '#ffffff'); }
  }
  const b = inkBox(im), fw = im.naturalWidth || im.width, fh = im.naturalHeight || im.height, iw = fw * b[2], ih = fh * b[3], k = Math.min(w / iw, h / ih);
  c.drawImage(src, b[0] * fw, b[1] * fh, iw, ih, x - iw * k / 2, y - ih * k / 2, iw * k, ih * k);
  return true;
}
/** The team's own mark (the constructor behind a look: the Alpine A) centred at (x, y) in a w x h box. */
function baseMark(c, tv, x, y, w, h, rot) {
  const im = findTeamLogo(tv.id, 'color'); if (!im) return false;
  const b = inkBox(im), fw = im.naturalWidth || im.width, fh = im.naturalHeight || im.height, iw = fw * b[2], ih = fh * b[3], k = Math.min(w / iw, h / ih);
  c.save(); c.translate(x, y); if (rot) c.rotate(rot * Math.PI / 180);
  c.drawImage(im, b[0] * fw, b[1] * fh, iw, ih, -iw * k / 2, -ih * k / 2, iw * k, ih * k);
  c.restore(); return true;
}
/** The web stripe of a look along a path: three bands of equal width. edge = width of the piping in the look's trim on both sides. */
function webLine(c, look, d, w, edge) {
  const web = look.web, p = typeof d === 'string' ? P(d) : d;
  c.save(); c.lineCap = 'butt'; c.lineJoin = 'round';
  if (edge) { c.strokeStyle = look.kit.trim; c.lineWidth = w + 2 * edge; c.stroke(p); }
  c.strokeStyle = web[0]; c.lineWidth = w; c.stroke(p);
  c.strokeStyle = web[1]; c.lineWidth = w / 3; c.stroke(p);
  c.restore();
}
/** The web stripe as a straight band: x, y, w, h with the bands running along x. */
function webBand(c, look, x, y, w, h, edge) {
  const web = look.web; if (edge) { c.fillStyle = look.kit.trim; c.fillRect(x, y - edge, w, h + 2 * edge); } for (let i = 0; i < 3; i++) { c.fillStyle = web[i]; c.fillRect(x, y + h * i / 3 - (i ? 0.2 : 0), w, h / 3 + (i ? 0.2 : 0)); }
}
// Partners on the garage board: the list the game passes (livery.board: active partners that hold no position, biggest first),
// otherwise the active partners that are on no position of this layout.
function boardList(tv, slots) {
  const lv = tv.livery || {};
  if (Array.isArray(lv.board)) return lv.board.filter(Boolean).slice(0, 36);
  const held = new Set(Object.values(slots).filter(Boolean)), seen = new Set(), out = [];
  for (const b of (Array.isArray(lv.partners) ? lv.partners : [])) if (b && !held.has(b) && !seen.has(b)) { seen.add(b); out.push(b); }
  return out.slice(0, 36);
}

// ---------------------------------------------------------------------------------------------------------
// one drawing = one paint context: canvas, team, positions, colours, and where each position ended up
// ---------------------------------------------------------------------------------------------------------
const SPOTS = new WeakMap();
function begin(canvas, tv, opts) {
  const { ctx, W, H, k } = prepare(canvas);
  noteTeam(tv);                                      // a founded team's mark is its badge (drawn, no file)
  const K = { c: ctx, W, H, k, tv, slots: resolveSlots(tv), wear: wearOf(tv), look: dressOf(tv), spots: [], hi: (opts && opts.highlight) || null };
  SPOTS.set(canvas, K.spots);
  return K;
}
/** Remembers where a position sits (CSS px of the canvas) and outlines it when it is the highlighted one. */
function note(K, c, id, x, y, w, h, rot) {
  const m = c.getTransform(), a = (rot || 0) * Math.PI / 180, cs = Math.cos(a), sn = Math.sin(a);
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (const [dx, dy] of [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]]) {
    const lx = x + dx * cs - dy * sn, ly = y + dx * sn + dy * cs, X = (m.a * lx + m.c * ly + m.e) / K.k, Y = (m.b * lx + m.d * ly + m.f) / K.k;
    if (X < x0) x0 = X; if (X > x1) x1 = X; if (Y < y0) y0 = Y; if (Y > y1) y1 = Y;
  }
  K.spots.push({ id, x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
  if (K.hi === id) outline(K, c, x, y, w, h, rot);
}
/** The dashed outline of the highlighted position. */
function outline(K, c, x, y, w, h, rot) {
  const m = c.getTransform(), a = (rot || 0) * Math.PI / 180;
  const u = K.k / Math.hypot(m.a, m.b), p = 3 * u;                         // one CSS px in drawing units
  c.save(); c.translate(x, y); c.rotate(a);
  rr(c, -w / 2 - p, -h / 2 - p, w + 2 * p, h + 2 * p, 3 * u);
  c.lineWidth = 3 * u; c.strokeStyle = 'rgba(0,0,0,0.55)'; c.stroke();
  c.lineWidth = 1.5 * u; c.strokeStyle = '#ffffff'; c.setLineDash([5 * u, 3.5 * u]); c.stroke();
  c.restore();
}
/** logoAt for this drawing: the partner behind the team's look wears the look's accent on dark cloth and panels (gold Gucci on black). */
function brandAt(K, c, brand, x, y, w, h, o = {}) {
  const lk = K.look;
  if (lk && brand && brand === lk.brand && lum(o.surface || K.wear.body) < 0.3) {
    c.save(); c.translate(x, y); if (o.rot) c.rotate(o.rot * Math.PI / 180);
    const ok = placeLookMark(c, lk, w, h, { word: true, hc: o.hc });
    c.restore(); if (ok) return true;
  }
  return logoAt(c, brand, x, y, w, h, o);
}
/** Draws the brand of a position centred at (x, y) in a w x h box and records the spot. o as logoAt. */
function put(K, c, id, x, y, w, h, o = {}) {
  const brand = K.slots[id];
  if (brand) brandAt(K, c, brand, x, y, w, h, o);
  note(K, c, id, x, y, o.spotW || w, o.spotH || Math.max(h, o.hc || 0), o.rot);
  return !!brand;
}
function caption(K, text, x, y, size) {
  const c = K.c; c.save(); c.font = `600 ${size || 11}px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = 'rgba(255,255,255,0.62)';
  try { c.letterSpacing = '0.6px'; } catch (e) { /* older engines */ }
  c.fillText(text, x, y); c.restore();
}
const LABEL = Object.fromEntries(SLOTS.map(s => [s.id, s.label]));
function glow(K, cx, cy, r) {
  const c = K.c, body = K.wear.body, col = lum(body) < 0.05 ? mixHex(K.wear.trim, '#ffffff', 0.3) : mixHex(body, '#ffffff', 0.45);
  const g = c.createRadialGradient(cx, cy, 0, cx, cy, r); g.addColorStop(0, rgba(col, 0.20)); g.addColorStop(0.55, rgba(col, 0.06)); g.addColorStop(1, rgba(col, 0));
  c.fillStyle = g; c.fillRect(cx - r, cy - r, 2 * r, 2 * r);
}
/** Left to right shading that gives a clipped shape some volume. */
function vol(c, x0, x1, y0, y1, k = 1) {
  const g = c.createLinearGradient(x0, 0, x1, 0);
  g.addColorStop(0, `rgba(0,0,0,${0.34 * k})`); g.addColorStop(0.24, `rgba(0,0,0,${0.05 * k})`); g.addColorStop(0.46, `rgba(255,255,255,${0.07 * k})`); g.addColorStop(0.72, `rgba(0,0,0,${0.04 * k})`); g.addColorStop(1, `rgba(0,0,0,${0.36 * k})`);
  c.fillStyle = g; c.fillRect(Math.min(x0, x1), y0, Math.abs(x1 - x0), y1 - y0);
}
function fitText(c, text, maxW, size, weight = 700) {
  let s = size; c.font = `${weight} ${s}px ${FONT}`;
  while (s > 4 && c.measureText(text).width > maxW) { s -= 0.5; c.font = `${weight} ${s}px ${FONT}`; }
  return s;
}

// ---------------------------------------------------------------------------------------------------------
// Helmet views (software render of the painted skin, cached per paint)
// ---------------------------------------------------------------------------------------------------------
const SKINS = new Map();
function helmetSkin(K, drv) {
  const key = helmetSkinKey(drv, K.tv);
  let e = SKINS.get(key);
  if (e) return e;
  if (!crownReady(drv)) return null;                 // personal crown artwork not decoded yet: never show the helmet without it
  let skin = null;
  const miss = withMissing(() => { skin = paintHelmetSkin(drv, K.tv, 1024); });
  e = { skin, views: new Map() };
  if (!miss.size) { SKINS.set(key, e); if (SKINS.size > 6) SKINS.delete(SKINS.keys().next().value); }
  return e;
}
/** Draws one helmet view into the square of side s centred at (cx, cy), in the units of c. */
function helmetAt(K, c, drv, view, cx, cy, s) {
  const e = helmetSkin(K, drv); if (!e) return false;
  const m = c.getTransform(), dev = s * Math.hypot(m.a, m.b), n = Math.max(96, Math.min(640, Math.ceil(dev / 32) * 32)), vk = view + '|' + n;
  let im = e.views.get(vk);
  if (!im) {
    const big = rasterHelmet(e.skin, view, n * 2);
    im = document.createElement('canvas'); im.width = im.height = n;
    const x = im.getContext('2d'); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high'; x.drawImage(big, 0, 0, n, n);
    big.width = big.height = 1; e.views.set(vk, im);
  }
  c.drawImage(im, cx - s / 2, cy - s / 2, s, s);
  return true;
}
// where the helmet positions sit in each view, in metres from the view centre (x right, y down), for kitSpots and the highlight
const HELMET_SPOT = {
  front: { helmetVisor: [0, -0.046, 0.15, 0.022], helmetFront: [0, 0.062, 0.10, 0.034], helmetTop: [0, -0.118, 0.10, 0.02], helmetChinSide: [[-0.084, 0.078, 0.054, 0.03], [0.084, 0.078, 0.054, 0.03]] },
  side: { helmetSide: [0.006, -0.074, 0.11, 0.05], helmetVisor: [-0.085, -0.046, 0.07, 0.022], helmetRear: [0.14, 0.05, 0.03, 0.06], helmetFront: [-0.143, 0.062, 0.022, 0.034], helmetTop: [0, -0.118, 0.12, 0.02],
    helmetChinSide: [-0.104, 0.078, 0.05, 0.03], helmetLowerSide: [-0.012, 0.074, 0.076, 0.032] },
  top: { helmetTop: [0, 0.02, 0.11, 0.11] },
  rear: { helmetRear: [0, 0.05, 0.11, 0.05], helmetTop: [0, -0.118, 0.10, 0.02] },
};
function helmetSpots(K, c, view, cx, cy, s, drv) {
  const k = s / HELMET_VIEW_SPAN, T = HELMET_SPOT[view] || {};
  for (const id of Object.keys(T)) for (const b of (Array.isArray(T[id][0]) ? T[id] : [T[id]])) {
    const y = drv.id === 'hamilton' && id === 'helmetRear' ? -0.021 : b[1];
    note(K, c, id, cx + b[0] * k, cy + y * k, b[2] * k, b[3] * k, 0);
  }
}
function drawHelmets(K, drv, view) {
  const c = K.c, W = K.W, H = K.H;
  glow(K, W / 2, H * 0.5, Math.max(W, H) * 0.6);
  const shadow = (cx, cy, s, top) => {
    c.save(); c.translate(cx, cy + (top ? 0 : s * 0.345)); c.scale(1, top ? 1 : 0.16);
    const r = s * (top ? 0.47 : 0.40), g = c.createRadialGradient(0, 0, r * (top ? 0.72 : 0.1), 0, 0, r); g.addColorStop(0, `rgba(0,0,0,${top ? 0.38 : 0.55})`); g.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = g; c.fillRect(-r, -r, 2 * r, 2 * r); c.restore();
  };
  // the top view is the longest picture (it nearly fills its window); it is drawn a touch higher so it sits in the middle of the window
  const one = (v, cx, cy, s, label) => {
    const y = v === 'top' ? cy - s * 0.035 : cy;
    shadow(cx, y, s, v === 'top'); if (helmetAt(K, c, drv, v, cx, y, s)) helmetSpots(K, c, v, cx, y, s, drv);
    if (label) { const f = Math.max(10, Math.min(13, s * 0.06)); caption(K, label, cx, cy + s * 0.475 + f * 0.8, f); }
  };
  if (view !== 'all') { const s = Math.min(W, H) * 0.98; one(VIEWS.includes(view) ? view : 'front', W / 2, H / 2, s, null); return; }
  const names = { front: 'Front', side: 'Side', top: 'Top', rear: 'Rear' };
  // one row, two by two or a column: whichever shows the helmets largest
  let cols = 2, s = 0;
  for (const n of [4, 2, 1]) { const q = Math.min(W / n * 0.98, (H / (4 / n) - 34) / 0.95); if (q > s + 0.5) { s = q; cols = n; } }
  const rows = 4 / cols, cw = W / cols, ch = H / rows;
  VIEWS.forEach((v, i) => one(v, cw * (i % cols + 0.5), ch * Math.floor(i / cols) + (ch - s * 0.95 - 34) / 2 + s * 0.475 + 4, s, names[v]));
}
const VIEWS = ['front', 'side', 'top', 'rear'];

// ---------------------------------------------------------------------------------------------------------
// Driver, full length (design space: x from the centre line, y 0..770 from the top of the helmet to the soles)
// ---------------------------------------------------------------------------------------------------------
const F_TORSO = 'M-29,128 C-48,131 -70,137 -86,150 L-68,202 C-62,250 -58,290 -57,330 L-63,394 L63,394 L57,330 C58,290 62,250 68,202 L86,150 C70,137 48,131 29,128 C16,139 -16,139 -29,128 Z';
const F_FLANK = s => `M${68 * s},202 C${62 * s},250 ${58 * s},290 ${57 * s},330 L${63 * s},394 L${45 * s},394 C${43 * s},330 ${47 * s},262 ${57 * s},196 Z`;
const F_ARM = s => `M${74 * s},144 C${96 * s},149 ${106 * s},168 ${109 * s},196 L${117 * s},292 L${115 * s},398 L${92 * s},398 L${89 * s},300 C${86 * s},262 ${78 * s},230 ${66 * s},204 Z`;
const F_GLOVE = s => `M${91 * s},395 L${116 * s},395 C${119 * s},413 ${118 * s},433 ${113 * s},446 C${109 * s},455 ${98 * s},455 ${95 * s},446 C${91 * s},431 ${90 * s},413 ${91 * s},395 Z`;
const F_THUMB = s => `M${92.5 * s},403 C${84 * s},409 ${84 * s},427 ${92.5 * s},433 Z`;
const F_LEG = s => `M${1 * s},388 L${63 * s},388 C${65 * s},440 ${61 * s},500 ${56 * s},560 L${48 * s},697 L${19 * s},697 L${15 * s},560 C${12 * s},500 ${6 * s},440 ${1 * s},410 Z`;
const F_STRIPE = s => `M${63 * s},388 C${65 * s},440 ${61 * s},500 ${56 * s},560 L${48 * s},697 L${40 * s},697 L${47 * s},560 C${51 * s},500 ${53 * s},440 ${51 * s},388 Z`;
const F_BOOT = s => `M${18 * s},693 L${49 * s},693 L${51 * s},722 C${59 * s},729 ${65 * s},738 ${65 * s},749 L${15 * s},749 L${16 * s},720 Z`;
const F_COLLAR = 'M-31,127 C-18,116 18,116 31,127 L28,144 C16,134 -16,134 -28,144 Z';
const FIG_H = 770, FIG_HALF = 124;

function drawFigure(K, drv, cx, top, hgt, back) {
  const c = K.c, wear = K.wear, slots = K.slots, k = hgt / FIG_H;
  const body = wear.body, side = wear.side, trim = wear.trim, line = wear.line, bodyInk = inkOn(body);
  const look = K.look, beltCol = look ? side : trim, collarCol = look ? side : trim;
  const glove = contrast(side, body) > 1.25 ? side : (lum(body) > 0.3 ? '#17181c' : mixHex(body, '#ffffff', 0.16));
  const boot = glove;
  // contact shadow on the floor
  c.save(); c.translate(cx, top + 749 * k); c.scale(1, 0.12);
  let g = c.createRadialGradient(0, 0, 4 * k, 0, 0, 120 * k); g.addColorStop(0, 'rgba(0,0,0,0.55)'); g.addColorStop(1, 'rgba(0,0,0,0)'); c.fillStyle = g; c.fillRect(-130 * k, -130 * k, 260 * k, 260 * k); c.restore();

  c.save(); c.translate(cx, top); c.scale(k, k);
  c.lineJoin = 'round';
  // boots
  for (const s of [1, -1]) {
    const p = P(F_BOOT(s));
    c.save(); c.clip(p); c.fillStyle = boot; c.fillRect(s > 0 ? 10 : -70, 690, 60, 62);
    c.fillStyle = trim; c.fillRect(s > 0 ? 10 : -70, 693, 60, 5);                                    // ankle strap
    c.fillStyle = '#0b0b0d'; c.fillRect(s > 0 ? 10 : -70, 744, 60, 6);                               // sole
    vol(c, 15 * s, 65 * s, 690, 752, 0.8); c.restore();
  }
  // legs
  for (const s of [1, -1]) {
    const p = P(F_LEG(s));
    c.save(); c.clip(p); c.fillStyle = body; c.fillRect(s > 0 ? 0 : -70, 384, 70, 316);
    if (look) webLine(c, look, `M${57 * s},380 C${59 * s},440 ${56 * s},500 ${51.5 * s},560 L${43.7 * s},702`, 6.4, 0.7);        // the web stripe down the outside of the leg
    else {
      c.fillStyle = side; c.fill(P(F_STRIPE(s)));
      c.strokeStyle = line; c.lineWidth = 1.6; c.stroke(P(`M${51 * s},388 C${53 * s},440 ${51 * s},500 ${47 * s},560 L${40 * s},697`));
    }
    c.strokeStyle = rgba(bodyInk, 0.16); c.lineWidth = 1; c.stroke(P(`M${14 * s},556 C${28 * s},562 ${44 * s},562 ${57 * s},556`));   // knee seam
    vol(c, 2 * s, 64 * s, 384, 700, 0.9);
    g = c.createLinearGradient(0, 388, 0, 430); g.addColorStop(0, 'rgba(0,0,0,0.22)'); g.addColorStop(1, 'rgba(0,0,0,0)'); c.fillStyle = g; c.fillRect(s > 0 ? 0 : -70, 388, 70, 44);
    c.restore();
  }
  // neck (fireproof balaclava)
  c.fillStyle = '#17181c'; c.fill(P('M-27,96 L27,96 L31,142 L-31,142 Z'));
  // torso
  const torso = P(F_TORSO);
  c.save(); c.clip(torso);
  c.fillStyle = body; c.fillRect(-90, 120, 180, 280);
  c.fillStyle = side; for (const s of [1, -1]) c.fill(P(F_FLANK(s)));
  c.strokeStyle = line; c.lineWidth = 1.6; for (const s of [1, -1]) c.stroke(P(`M${57 * s},196 C${47 * s},262 ${43 * s},330 ${45 * s},394`));
  c.fillStyle = beltCol; c.fillRect(-70, 322, 140, 20);                                              // belt
  if (look) { c.fillStyle = trim; c.fillRect(-70, 322, 140, 1.3); c.fillRect(-70, 340, 140, 1.3); }
  c.fillStyle = 'rgba(0,0,0,0.22)'; c.fillRect(-70, 341, 140, 1.2);
  if (!back) { c.strokeStyle = rgba(bodyInk, 0.26); c.lineWidth = 1.2; c.beginPath(); c.moveTo(0, 138); c.lineTo(0, 322); c.stroke(); }
  else { c.strokeStyle = rgba(bodyInk, 0.16); c.lineWidth = 1; c.stroke(P('M-76,168 C-36,181 36,181 76,168')); }                      // yoke seam
  vol(c, -86, 86, 120, 400);
  g = c.createLinearGradient(0, 128, 0, 210); g.addColorStop(0, 'rgba(255,255,255,0.12)'); g.addColorStop(1, 'rgba(255,255,255,0)'); c.fillStyle = g; c.fillRect(-90, 120, 180, 92);
  g = c.createRadialGradient(0, 124, 8, 0, 124, 62); g.addColorStop(0, 'rgba(0,0,0,0.34)'); g.addColorStop(1, 'rgba(0,0,0,0)'); c.fillStyle = g; c.fillRect(-70, 120, 140, 70);   // shadow under the helmet
  c.restore();
  // epaulettes
  for (const s of [1, -1]) { c.save(); c.translate(60 * s, 139.5); c.rotate(s * 0.30); rr(c, -15, -3.4, 30, 6.8, 2.4); c.fillStyle = trim; c.fill(); if (look) { c.save(); c.clip(); webBand(c, look, -15, -2.7, 30, 5.4); c.restore(); } c.restore(); }
  // sleeves and gloves
  for (const s of [1, -1]) {
    const arm = P(F_ARM(s));
    c.save(); c.clip(arm); c.fillStyle = body; c.fillRect(s > 0 ? 60 : -122, 140, 62, 262);
    c.fillStyle = side; c.fillRect(s > 0 ? 60 : -122, 380, 62, 20);                                  // cuff
    c.strokeStyle = line; c.lineWidth = 1.6; c.beginPath(); c.moveTo(60 * s, 380); c.lineTo(122 * s, 380); c.stroke();
    if (look) webBand(c, look, s > 0 ? 60 : -122, 384, 62, 8.4, 0.7);                                   // web cuff
    vol(c, 68 * s, 118 * s, 140, 402, 0.95); c.restore();
    c.strokeStyle = 'rgba(0,0,0,0.30)'; c.lineWidth = 1.1; c.stroke(P(`M${66 * s},204 C${78 * s},230 ${86 * s},262 ${89 * s},300 L${92 * s},398`));
    const gl = P(F_GLOVE(s));
    c.fillStyle = glove; c.fill(P(F_THUMB(s)));
    c.save(); c.clip(gl); c.fillStyle = glove; c.fillRect(s > 0 ? 86 : -122, 392, 36, 66);
    c.fillStyle = trim; c.fillRect(s > 0 ? 86 : -122, 395, 36, 4.5);
    if (back) { c.fillStyle = 'rgba(0,0,0,0.28)'; c.fillRect(s > 0 ? 86 : -122, 414, 36, 44); }       // palm side
    c.strokeStyle = 'rgba(0,0,0,0.30)'; c.lineWidth = 0.9; for (const q of [98.5, 104, 109.5]) { c.beginPath(); c.moveTo(q * s, 436); c.lineTo(q * s, 452); c.stroke(); }
    vol(c, 90 * s, 119 * s, 392, 458, 0.8); c.restore();
  }
  // collar
  c.fillStyle = collarCol; c.fill(P(F_COLLAR));
  c.strokeStyle = 'rgba(0,0,0,0.25)'; c.lineWidth = 1; c.stroke(P('M28,144 C16,134 -16,134 -28,144'));
  if (look) { c.strokeStyle = trim; c.lineWidth = 1.3; c.stroke(P('M-30.4,127.6 C-18,117 18,117 30.4,127.6')); c.stroke(P('M27.7,143 C16,133.2 -16,133.2 -27.7,143')); }
  if (!back) { c.strokeStyle = rgba(inkOn(collarCol), 0.35); c.beginPath(); c.moveTo(0, 119); c.lineTo(0, 137); c.stroke(); }

  // ---- positions ----
  const name = String((drv && (drv.last || drv.name || drv.code)) || '').toUpperCase();
  const beltName = (maxW, size) => {
    if (!name) return; c.save(); c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = look ? trim : inkOn(trim);
    try { c.letterSpacing = '1px'; } catch (e) { /* older engines */ } fitText(c, name, maxW, size); c.fillText(name, 0.5, 332.6); c.restore();
  };
  if (!back) {
    put(K, c, 'suitChest', 0, 222, 108, 40, { hc: 49, surface: body });
    teamMark(c, K.tv, 35, 175, 42, 23, body);
    put(K, c, 'suitShoulder', -35, 175, 43, 16, { hc: 22, surface: body, mark: true });
    for (const s of [1, -1]) note(K, c, 'suitCollar', 15 * s, 129.5, 20, 8, 10 * s);
    for (const s of [1, -1]) brandAt(K, c, slots.suitCollar, 15 * s, 129.5, 19, 6.5, { hc: 8, surface: collarCol, rot: 10 * s, mark: true, plate: false });
    if (look) for (const s of [1, -1]) baseMark(c, K.tv, 90.5 * s, 180, 14, 7, 7 * s);                  // the constructor's mark on both shoulders
    for (const s of [1, -1]) put(K, c, 'suitArm', 96.5 * s, 210, 30, 12, { hc: 17, surface: body, rot: 7 * s });
    for (const s of [1, -1]) put(K, c, 'suitForearm', 102.5 * s, 338, 62, 11, { hc: 13, surface: body, rot: -90 + (s > 0 ? -1.2 : 1.2), up: [14, 10, 14] });   // both sleeves read wrist to elbow
    const belt = slots.suitBelt;
    for (const s of [1, -1]) put(K, c, 'suitBelt', 38 * s, 332, 24, 9, { hc: 12, surface: beltCol, plate: false });
    beltName(belt ? 40 : 86, 10.5);
    for (const s of [1, -1]) put(K, c, 'suitLeg', 33 * s, 478, 92, 15, { hc: 27, surface: body, rot: -90 + (s > 0 ? 2.4 : -2.4), up: [27, 16, 27] });      // both legs read upwards
    // update 5, top to bottom: under the chest logo, the stomach above the belt, the flank panels under the arms,
    // the pocket line, above the knee seam, and the shin down to the boot
    put(K, c, 'suitChestLower', 0, 266, 76, 14, { hc: 19, surface: body, mark: true });
    put(K, c, 'suitAbdomen', 0, 299.5, 72, 15, { hc: 20, surface: body, mark: true });
    for (const s of [1, -1]) put(K, c, 'suitSide', 52.6 * s, 286, 58, 8.5, { hc: 10.5, surface: side, rot: -90 + 3.7 * s, plate: false, mark: true, up: [7.5, 7.5, 7.5] });
    for (const s of [1, -1]) put(K, c, 'suitHip', 27 * s, 409, 36, 10.5, { hc: 14, surface: body, mark: true });
    for (const s of [1, -1]) put(K, c, 'suitKnee', 31 * s, 540.5, 27, 9.5, { hc: 13, surface: body, mark: true });
    for (const s of [1, -1]) put(K, c, 'suitShin', 30.3 * s, 628, 68, 10, { hc: 16, surface: body, rot: -90 + 0.6 * s, mark: true, up: [21, 12, 18] });
    for (const s of [1, -1]) put(K, c, 'gloves', 104 * s, 419, 17, 9, { hc: 12, surface: glove, mark: true });
    for (const s of [1, -1]) put(K, c, 'boots', 35 * s, 716, 21, 9, { hc: 12, surface: boot, mark: true });
  } else {
    put(K, c, 'suitBack', 0, 222, 112, 38, { hc: 52, surface: body });
    for (const s of [1, -1]) put(K, c, 'suitArm', 96.5 * s, 210, 30, 12, { hc: 17, surface: body, rot: 7 * s });
    put(K, c, 'suitCollar', 0, 129, 22, 7, { hc: 8.5, surface: collarCol, mark: true, plate: false });
    if (look) { baseMark(c, K.tv, 0, 160, 22, 11, 0); for (const s of [1, -1]) baseMark(c, K.tv, 90.5 * s, 180, 14, 7, 7 * s); }
    beltName(100, 12);
    for (const s of [1, -1]) put(K, c, 'boots', 35 * s, 716, 21, 9, { hc: 12, surface: boot, mark: true });
  }
  // helmet over everything
  helmetAt(K, c, drv, back ? 'rear' : 'front', 0, 62, 157);
  c.restore();
}

function drawCap(K, x, y, w, h, id) {
  const c = K.c, wear = K.wear, k = Math.min(w / 150, h / 96);
  c.save(); c.translate(x + w / 2, y + h / 2 - 48 * k); c.scale(k, k);
  const body = wear.body, crown = P('M-52,66 C-56,6 56,6 52,66 C30,58 -30,58 -52,66 Z'), brim = P('M-59,66 C-34,55 34,55 59,66 C54,79 30,86 0,86 C-30,86 -54,79 -59,66 Z');
  c.save(); c.shadowColor = 'rgba(0,0,0,0.42)'; c.shadowBlur = 12; c.shadowOffsetY = 4; c.fillStyle = body; c.fill(crown); c.fillStyle = wear.side; c.fill(brim); c.restore();
  c.save(); c.clip(crown);
  let g = c.createRadialGradient(-12, 26, 4, 0, 44, 66); g.addColorStop(0, 'rgba(255,255,255,0.16)'); g.addColorStop(0.5, 'rgba(255,255,255,0.0)'); g.addColorStop(1, 'rgba(0,0,0,0.34)'); c.fillStyle = g; c.fillRect(-60, 0, 120, 70);
  c.strokeStyle = rgba(inkOn(body), 0.16); c.lineWidth = 1; for (const s of [1, -1]) c.stroke(P(`M${34 * s},62 C${36 * s},36 ${22 * s},18 0,12`));
  c.restore();
  c.save(); c.clip(brim);
  g = c.createLinearGradient(0, 58, 0, 88); g.addColorStop(0, 'rgba(0,0,0,0.38)'); g.addColorStop(0.35, 'rgba(0,0,0,0.05)'); g.addColorStop(1, 'rgba(255,255,255,0.08)'); c.fillStyle = g; c.fillRect(-60, 54, 120, 42);
  if (K.look) webLine(c, K.look, 'M-58,68.4 C-49,77.6 -26,82 0,82 C26,82 49,77.6 58,68.4', 4.5, 0.6);
  else { c.strokeStyle = wear.line; c.lineWidth = 1.6; c.stroke(P('M-56,71 C-48,80 -26,84.4 0,84.4 C26,84.4 48,80 56,71')); }
  c.restore();
  c.fillStyle = wear.trim; c.beginPath(); c.ellipse(0, 20.6, 5, 2.2, 0, 0, 6.2832); c.fill();
  put(K, c, id, 0, 41, 50, 17, { hc: 26, surface: body });
  c.restore();
}
function drawCapSide(K, x, y, w, h) {
  const c = K.c, wear = K.wear, k = Math.min(w / 150, h / 96), body = wear.body;
  c.save(); c.translate(x + w / 2 - 6 * k, y + h / 2 - 48 * k); c.scale(k, k);
  const crown = P('M-50,70 C-56,34 -36,8 0,8 C34,8 52,34 52,66 C20,62 -18,64 -50,70 Z'), brim = P('M50,60 C66,60 84,66 92,75 C76,78 60,74 50,70 Z');
  c.save(); c.shadowColor = 'rgba(0,0,0,0.42)'; c.shadowBlur = 12; c.shadowOffsetY = 4; c.fillStyle = wear.side; c.fill(brim); c.fillStyle = body; c.fill(crown); c.restore();
  c.save(); c.clip(crown);
  let g = c.createRadialGradient(8, 24, 4, 0, 44, 70); g.addColorStop(0, 'rgba(255,255,255,0.16)'); g.addColorStop(0.5, 'rgba(255,255,255,0)'); g.addColorStop(1, 'rgba(0,0,0,0.34)'); c.fillStyle = g; c.fillRect(-60, 0, 120, 74);
  c.strokeStyle = rgba(inkOn(body), 0.16); c.lineWidth = 1; c.stroke(P('M22,64 C24,36 16,16 0,8')); c.stroke(P('M-26,67 C-28,38 -18,18 0,8'));
  // strap opening at the back
  c.fillStyle = 'rgba(0,0,0,0.42)'; c.fill(P('M-51,69 C-52,58 -47,50 -40,50 C-44,56 -45,62 -44,69 Z'));
  c.restore();
  c.save(); c.clip(brim); g = c.createLinearGradient(0, 58, 0, 80); g.addColorStop(0, 'rgba(0,0,0,0.30)'); g.addColorStop(1, 'rgba(255,255,255,0.06)'); c.fillStyle = g; c.fillRect(46, 56, 50, 26); c.restore();
  if (K.look) { c.save(); c.clip(brim); webLine(c, K.look, 'M50,67.6 C62,71.4 78,75.4 93,74', 3.6, 0.5); c.restore(); }
  else { c.strokeStyle = wear.line; c.lineWidth = 1.5; c.stroke(P('M52,69.4 C62,73 78,77 91,75.6')); }
  c.fillStyle = wear.trim; c.beginPath(); c.ellipse(0, 8.6, 5, 2, 0, 0, 6.2832); c.fill();
  put(K, c, 'capSide', -2, 45, 40, 14, { hc: 21, surface: body });
  c.restore();
}

// ---------------------------------------------------------------------------------------------------------
// Team wear
// ---------------------------------------------------------------------------------------------------------
function drawShirt(K, x, y, w, h, back) {
  const c = K.c, wear = K.wear, tv = K.tv, k = Math.min(w / 236, h / 222);
  c.save(); c.translate(x + w / 2, y + h / 2 - 125 * k); c.scale(k, k);
  const body = wear.body, collarCol = K.look ? wear.side : wear.trim;
  const shape = P('M-27,20 C-52,24 -74,31 -88,42 L-114,96 L-86,112 L-72,90 L-70,224 C-30,230 30,230 70,224 L72,90 L86,112 L114,96 L88,42 C74,31 52,24 27,20 C16,34 -16,34 -27,20 Z');
  c.save(); c.shadowColor = 'rgba(0,0,0,0.42)'; c.shadowBlur = 16; c.shadowOffsetY = 5; c.fillStyle = body; c.fill(shape); c.restore();
  c.save(); c.clip(shape);
  c.fillStyle = wear.side; for (const s of [1, -1]) c.fill(P(`M${72 * s},90 L${70 * s},230 L${52 * s},230 C${52 * s},170 ${56 * s},120 ${72 * s},90 Z`));
  c.strokeStyle = wear.line; c.lineWidth = 1.6; for (const s of [1, -1]) c.stroke(P(`M${72 * s},90 C${56 * s},120 ${52 * s},170 ${52 * s},230`));
  for (const s of [1, -1]) {                                                                                                     // sleeve cuffs
    const cuff = P(`M${110 * s},88 L${116 * s},97 L${86 * s},114 L${81 * s},104 Z`);
    if (K.look) { c.save(); c.clip(cuff); webLine(c, K.look, `M${117 * s},90.3 L${79.5 * s},111.2`, 8.6, 0.9); c.restore(); } else { c.fillStyle = wear.trim; c.fill(cuff); }
  }
  let g = c.createLinearGradient(-116, 0, 116, 0); g.addColorStop(0, 'rgba(0,0,0,0.30)'); g.addColorStop(0.25, 'rgba(0,0,0,0.03)'); g.addColorStop(0.5, 'rgba(255,255,255,0.06)'); g.addColorStop(0.75, 'rgba(0,0,0,0.03)'); g.addColorStop(1, 'rgba(0,0,0,0.30)');
  c.fillStyle = g; c.fillRect(-120, 10, 240, 230);
  g = c.createLinearGradient(0, 20, 0, 90); g.addColorStop(0, 'rgba(255,255,255,0.12)'); g.addColorStop(1, 'rgba(255,255,255,0)'); c.fillStyle = g; c.fillRect(-120, 10, 240, 90);
  c.strokeStyle = 'rgba(0,0,0,0.22)'; c.lineWidth = 1.1; for (const s of [1, -1]) c.stroke(P(`M${88 * s},42 C${80 * s},60 ${74 * s},76 ${72 * s},90`));
  if (back) { c.strokeStyle = rgba(inkOn(body), 0.14); c.lineWidth = 1; c.stroke(P('M-80,52 C-40,64 40,64 80,52')); }
  c.restore();
  if (!back) {
    // polo collar and placket
    c.fillStyle = collarCol; c.fill(P('M-27,20 C-16,34 16,34 27,20 L33,24 L8,52 L0,40 L-8,52 L-33,24 Z'));
    c.fillStyle = shade(body, 0.55); c.fill(P('M-20,24 C-12,33 12,33 20,24 L0,40 Z'));
    c.strokeStyle = K.look ? wear.trim : 'rgba(0,0,0,0.25)'; c.lineWidth = K.look ? 1.2 : 1; c.stroke(P('M-33,24 L-8,52 L0,40 L8,52 L33,24'));
    c.strokeStyle = rgba(inkOn(body), 0.25); c.beginPath(); c.moveTo(0, 41); c.lineTo(0, 76); c.stroke();
    put(K, c, 'teamShirt', 0, 124, 105, 38, { hc: 47, surface: body });
    teamMark(c, tv, 36, 76, 46, 24, body);
    for (const s of [1, -1]) put(K, c, 'teamShirtSleeve', 90 * s, 80, 22, 12, { hc: 15, surface: body, rot: -27 * s, mark: true });
    // update 5: upper chest opposite the crest, the lower front, and both leaves of the collar
    put(K, c, 'teamShirtUpper', -36, 76, 46, 17, { hc: 24, surface: body, mark: true });
    put(K, c, 'teamShirtLower', 0, 174, 82, 21, { hc: 29, surface: body, mark: true });
    for (const s of [1, -1]) put(K, c, 'teamShirtCollar', 19.4 * s, 36.8, 19, 6, { hc: 7, surface: collarCol, rot: -47 * s, mark: true, plate: false });
  } else {
    c.fillStyle = collarCol; c.fill(P('M-29,19 C-16,12 16,12 29,19 C16,31 -16,31 -29,19 Z'));
    c.strokeStyle = K.look ? wear.trim : 'rgba(0,0,0,0.25)'; c.lineWidth = K.look ? 1.2 : 1; c.stroke(P('M-29,19 C-16,31 16,31 29,19'));
    if (K.look) baseMark(c, tv, 0, 46, 20, 10, 0);                                                    // the constructor's mark under the collar
    put(K, c, 'teamShirtBack', 0, 114, 108, 43, { hc: 52, surface: body });
  }
  c.restore();
}
function drawJacket(K, x, y, w, h) {
  const c = K.c, wear = K.wear, tv = K.tv, k = Math.min(w / 256, h / 236), body = wear.body;
  c.save(); c.translate(x + w / 2, y + h / 2 - 122 * k); c.scale(k, k);
  const shape = P('M-30,18 C-56,22 -78,30 -92,44 L-124,204 L-97,211 L-80,112 L-78,232 C-30,238 30,238 78,232 L80,112 L97,211 L124,204 L92,44 C78,30 56,22 30,18 C18,30 -18,30 -30,18 Z');
  c.save(); c.shadowColor = 'rgba(0,0,0,0.42)'; c.shadowBlur = 16; c.shadowOffsetY = 5; c.fillStyle = body; c.fill(shape); c.restore();
  c.save(); c.clip(shape);
  // shoulder yoke in the second colour, cuffs and hem
  c.fillStyle = wear.side; c.fill(P('M-100,30 L100,30 L96,60 C60,48 34,46 0,58 C-34,46 -60,48 -96,60 Z'));
  if (K.look) webLine(c, K.look, 'M-96,60 C-60,48 -34,46 0,58 C34,46 60,48 96,60', 6, 0.7);
  else { c.strokeStyle = wear.line; c.lineWidth = 1.6; c.stroke(P('M-96,60 C-60,48 -34,46 0,58 C34,46 60,48 96,60')); }
  c.fillStyle = wear.side; for (const s of [1, -1]) c.fill(P(`M${121 * s},188 L${127 * s},206 L${96 * s},214 L${93 * s},196 Z`));
  c.fillStyle = wear.side; c.fillRect(-82, 222, 164, 16);
  let g = c.createLinearGradient(-126, 0, 126, 0); g.addColorStop(0, 'rgba(0,0,0,0.32)'); g.addColorStop(0.22, 'rgba(0,0,0,0.04)'); g.addColorStop(0.5, 'rgba(255,255,255,0.06)'); g.addColorStop(0.78, 'rgba(0,0,0,0.04)'); g.addColorStop(1, 'rgba(0,0,0,0.32)');
  c.fillStyle = g; c.fillRect(-130, 10, 260, 236);
  c.strokeStyle = 'rgba(0,0,0,0.24)'; c.lineWidth = 1.1; for (const s of [1, -1]) c.stroke(P(`M${92 * s},44 C${86 * s},66 ${82 * s},90 ${80 * s},112 L${78 * s},232`));
  c.restore();
  // stand collar and zip
  c.fillStyle = wear.side; c.fill(P('M-31,20 C-28,2 28,2 31,20 C18,32 -18,32 -31,20 Z'));
  c.fillStyle = 'rgba(0,0,0,0.42)'; c.beginPath(); c.ellipse(0, 9.5, 19, 4.6, 0, 0, 6.2832); c.fill();
  c.strokeStyle = wear.line; c.lineWidth = 1.2; c.stroke(P('M-31,20 C-18,32 18,32 31,20'));
  c.strokeStyle = rgba(inkOn(body), 0.34); c.lineWidth = 1.4; c.beginPath(); c.moveTo(0, 24); c.lineTo(0, 236); c.stroke();
  c.fillStyle = wear.trim; rr(c, -2.2, 30, 4.4, 9, 1.6); c.fill();
  put(K, c, 'teamJacket', -40, 119, 56, 24, { hc: 31, surface: body });
  teamMark(c, tv, 40, 79, 48, 24, body);
  if (K.look) baseMark(c, tv, 59, 230, 15, 7.5, 0);                                                  // the constructor's mark on the hem
  // Two rows of paired prints with clear margins on both sides of the zipper.
  put(K, c, 'teamJacketUpper', -40, 79, 50, 18, { hc: 24, surface: body, mark: true });
  put(K, c, 'teamJacketLower', 40, 119, 52, 21, { hc: 27, surface: body, mark: true });
  for (const s of [1, -1]) put(K, c, 'teamJacketSleeve', 99.5 * s, 148, 58, 10, { hc: 13, surface: body, rot: -90 - 9.3 * s, mark: true, up: [14, 10, 14] });
  c.restore();
}
function drawCrew(K, x, y, w, h) {
  const c = K.c, wear = K.wear, k = Math.min(w / 236, h / 236), body = wear.body, lid = body;
  c.save(); c.translate(x + w / 2, y + h / 2 - 124 * k); c.scale(k, k);
  const torso = P('M-34,138 C-66,144 -94,154 -110,170 L-106,244 L106,244 L110,170 C94,154 66,144 34,138 C20,150 -20,150 -34,138 Z');
  c.save(); c.shadowColor = 'rgba(0,0,0,0.42)'; c.shadowBlur = 16; c.shadowOffsetY = 5; c.fillStyle = body; c.fill(torso); c.restore();
  c.fillStyle = '#17181c'; c.fill(P('M-30,118 L30,118 L36,150 L-36,150 Z'));
  c.save(); c.clip(torso); c.fillStyle = body; c.fillRect(-116, 130, 232, 120);
  c.fillStyle = wear.side; for (const s of [1, -1]) c.fill(P(`M${110 * s},170 L${106 * s},244 L${84 * s},244 C${84 * s},214 ${88 * s},190 ${100 * s},162 Z`));
  c.strokeStyle = wear.line; c.lineWidth = 1.6; for (const s of [1, -1]) c.stroke(P(`M${100 * s},162 C${88 * s},190 ${84 * s},214 ${84 * s},244`));
  c.strokeStyle = rgba(inkOn(body), 0.26); c.lineWidth = 1.2; c.beginPath(); c.moveTo(0, 150); c.lineTo(0, 244); c.stroke();
  if (K.look) webBand(c, K.look, -116, 228.5, 232, 9, 0.8);                                             // web band round the overalls
  vol(c, -112, 112, 130, 250);
  let g = c.createRadialGradient(0, 138, 8, 0, 138, 70); g.addColorStop(0, 'rgba(0,0,0,0.34)'); g.addColorStop(1, 'rgba(0,0,0,0)'); c.fillStyle = g; c.fillRect(-80, 130, 160, 80);
  c.restore();
  const crewCollar = P('M-36,137 C-20,126 20,126 36,137 L33,153 C20,143 -20,143 -33,153 Z');
  if (K.look) { c.fillStyle = wear.side; c.fill(crewCollar); c.strokeStyle = wear.trim; c.lineWidth = 1.3; c.stroke(crewCollar); } else { c.fillStyle = wear.trim; c.fill(crewCollar); }
  put(K, c, 'crewSuit', 0, 204, 100, 28, { hc: 38, surface: body });
  teamMark(c, K.tv, 54, 170, 30, 16, body);
  // crew helmet: open visor aperture, chin bar, top vent
  const shell = P('M0,8 C42,8 64,38 64,78 C64,112 46,134 0,136 C-46,134 -64,112 -64,78 C-64,38 -42,8 0,8 Z');
  c.save(); c.clip(shell); c.fillStyle = lid; c.fillRect(-70, 0, 140, 140);
  c.fillStyle = wear.side; c.fill(P('M-70,96 C-40,112 40,112 70,96 L70,140 L-70,140 Z'));
  c.strokeStyle = wear.line; c.lineWidth = 2; c.stroke(P('M-70,96 C-40,112 40,112 70,96'));
  if (K.look) webLine(c, K.look, `M0,4 L0,${K.slots.crewHelmet ? 22 : 58}`, 9, 0.8);                    // web stripe over the crown, down to the partner on it
  g = c.createRadialGradient(-20, 38, 4, -4, 76, 82); g.addColorStop(0, 'rgba(255,255,255,0.30)'); g.addColorStop(0.45, 'rgba(255,255,255,0.03)'); g.addColorStop(1, 'rgba(0,0,0,0)'); c.fillStyle = g; c.fillRect(-70, 0, 140, 140);
  g = c.createRadialGradient(0, 76, 40, 0, 80, 74); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.42)'); c.fillStyle = g; c.fillRect(-70, 0, 140, 140);
  c.restore();
  const visor = P('M-53,62 C-32,53 32,53 53,62 L55,92 C32,105 -32,105 -55,92 Z');
  c.strokeStyle = '#101114'; c.lineWidth = 4; c.stroke(visor);
  c.save(); c.clip(visor); g = c.createLinearGradient(0, 54, 0, 104); g.addColorStop(0, '#222838'); g.addColorStop(0.6, '#0b0d13'); g.addColorStop(1, '#05060a'); c.fillStyle = g; c.fillRect(-60, 50, 120, 60);
  c.fillStyle = 'rgba(150,180,235,0.20)'; c.fill(P('M-58,70 C-28,62 20,64 58,74 L58,81 C20,71 -28,70 -58,79 Z')); c.restore();
  c.fillStyle = '#101114'; rr(c, -11, 119, 22, 4.6, 2.3); c.fill(); for (const s of [1, -1]) { rr(c, s * 24 - 5, 116.4, 10, 4, 2); c.fill(); }
  put(K, c, 'crewHelmet', 0, 36, 56, 15, { hc: 21, surface: lid });
  c.restore();
}
function drawHeadset(K, x, y, w, h) {
  const c = K.c, wear = K.wear, k = Math.min(w / 200, h / 200), dk = '#15161a', plate = wear.body;
  c.save(); c.translate(x + w / 2 + 2 * k, y + h / 2 - 100 * k); c.scale(k, k);
  c.lineCap = 'round'; c.lineJoin = 'round';
  // far cup, behind the band
  c.fillStyle = '#1b1d22'; c.beginPath(); c.ellipse(66, 112, 17, 42, 0.10, 0, 6.2832); c.fill();
  c.fillStyle = '#2a2d34'; c.beginPath(); c.ellipse(61, 112, 9, 34, 0.10, 0, 6.2832); c.fill();
  // headband: padded arc from cup to cup
  c.save(); c.shadowColor = 'rgba(0,0,0,0.42)'; c.shadowBlur = 12; c.shadowOffsetY = 4;
  c.strokeStyle = '#24262c'; c.lineWidth = 16; c.stroke(P('M-26,74 C-30,6 62,-2 68,74')); c.restore();
  c.strokeStyle = '#34373f'; c.lineWidth = 9; c.stroke(P('M-14,30 C4,10 36,8 54,26'));
  c.strokeStyle = wear.trim; c.lineWidth = 2.2; c.stroke(P('M-25,60 C-24,14 56,6 66,60'));
  // boom microphone
  c.strokeStyle = '#24262c'; c.lineWidth = 5; c.stroke(P('M-48,150 C-66,166 -74,176 -78,188'));
  c.fillStyle = dk; rr(c, -90, 183, 24, 13, 6.5); c.fill();
  // near cup: cushion ring and the plate with the partner
  c.save(); c.shadowColor = 'rgba(0,0,0,0.45)'; c.shadowBlur = 12; c.shadowOffsetY = 4; c.fillStyle = dk; c.beginPath(); c.ellipse(-22, 122, 50, 60, 0, 0, 6.2832); c.fill(); c.restore();
  c.fillStyle = '#2a2d34'; c.beginPath(); c.ellipse(-22, 122, 44, 54, 0, 0, 6.2832); c.fill();
  c.fillStyle = plate; c.beginPath(); c.ellipse(-22, 122, 38, 47, 0, 0, 6.2832); c.fill();
  const g = c.createRadialGradient(-36, 96, 4, -22, 122, 56); g.addColorStop(0, 'rgba(255,255,255,0.22)'); g.addColorStop(0.5, 'rgba(255,255,255,0)'); g.addColorStop(1, 'rgba(0,0,0,0.30)');
  c.fillStyle = g; c.beginPath(); c.ellipse(-22, 122, 38, 47, 0, 0, 6.2832); c.fill();
  c.strokeStyle = wear.line; c.lineWidth = 1.6; c.beginPath(); c.ellipse(-22, 122, 38, 47, 0, 0, 6.2832); c.stroke();
  put(K, c, 'headset', -22, 122, 54, 20, { hc: 30, surface: plate, mark: true });
  c.restore();
}
const WEAR_ITEMS = [
  ['Team shirt', (K, x, y, w, h) => drawShirt(K, x, y, w, h, false), true],        // true: carries many positions, drawn large
  ['Shirt back', (K, x, y, w, h) => drawShirt(K, x, y, w, h, true)],
  ['Team jacket', drawJacket, true],
  ['Pit crew', drawCrew],
  ['Team cap', (K, x, y, w, h) => drawCap(K, x, y + h * 0.1, w, h * 0.8, 'cap')],
  ['Cap side', (K, x, y, w, h) => drawCapSide(K, x, y + h * 0.1, w, h * 0.8)],
  ['Pit wall headset', (K, x, y, w, h) => drawHeadset(K, x + w * 0.08, y + h * 0.06, w * 0.84, h * 0.88)],
];
/** Lays n equal cells out in the w x h area so each is as large as possible; returns [{ x, y, w, h }]. The last row is centred. */
function grid(n, x, y, w, h, aspect = 1) {
  let best = null;
  for (let cols = 1; cols <= n; cols++) { const rows = Math.ceil(n / cols), s = Math.min(w / cols / aspect, h / rows); if (!best || s > best.s + 1e-6) best = { s, cols, rows }; }
  const cw = w / best.cols, ch = h / best.rows, out = [];
  for (let i = 0; i < n; i++) { const r = Math.floor(i / best.cols), inRow = Math.min(best.cols, n - r * best.cols), ci = i - r * best.cols; out.push({ x: x + (w - inRow * cw) / 2 + ci * cw, y: y + r * ch, w: cw, h: ch }); }
  return out;
}
function drawWear(K) {
  const W = K.W, H = K.H, m = Math.max(6, Math.min(W, H) * 0.025);
  glow(K, W / 2, H * 0.45, Math.max(W, H) * 0.7);
  // The shirt front and the jacket front get the large cells, the other five share the rest. The split (a band on top or a
  // column on the left, and how much of the canvas it takes) is the one that shows the large pair biggest while the small
  // items stay at least half their size.
  const big = WEAR_ITEMS.filter(q => q[2]), small = WEAR_ITEMS.filter(q => !q[2]), iw = W - 2 * m, ih = H - 2 * m;
  const sideOf = q => { const cap = Math.max(10, Math.min(13, q.w * 0.075)), pad = Math.min(q.w, q.h) * 0.06; return Math.min(q.w - 2 * pad, q.h - 2 * pad - cap * 1.8); };
  let best = null;
  const tryLayout = (a, b) => { const sb = Math.min(...a.map(sideOf)), ss = Math.min(...b.map(sideOf)), score = Math.min(sb, ss * 2); if (!best || score > best.score + 0.5) best = { score, cells: [...a, ...b] }; };
  for (const f of [0.5, 0.56, 0.62, 0.68]) tryLayout(grid(big.length, m, m, iw, ih * f, 0.92), grid(small.length, m, m + ih * f, iw, ih * (1 - f), 0.92));
  for (const f of [0.3, 0.36, 0.42, 0.48, 0.54]) tryLayout(grid(big.length, m, m, iw * f, ih, 0.92), grid(small.length, m + iw * f, m, iw * (1 - f), ih, 0.92));
  [...big, ...small].forEach(([label, fn], i) => {
    const q = best.cells[i], cap = Math.max(10, Math.min(13, q.w * 0.075)), pad = Math.min(q.w, q.h) * 0.06;
    const side = Math.min(q.w - 2 * pad, q.h - 2 * pad - cap * 1.8), top = q.y + (q.h - side - cap * 1.8) / 2;
    fn(K, q.x + (q.w - side) / 2, top, side, side);
    caption(K, label, q.x + q.w / 2, top + side + cap * 1.1, cap);
  });
}

// ---------------------------------------------------------------------------------------------------------
// Garage and paddock
// ---------------------------------------------------------------------------------------------------------
/** A tidy grid of partner logos on a light panel: equal cells, equal margins, every logo in its own contrast version. */
function logoGrid(K, c, list, x, y, w, h, surface) {
  const n = list.length; if (!n) return;
  const cells = grid(n, x, y, w, h, 2.3);
  list.forEach((b, i) => { const q = cells[i]; logoAt(c, b, q.x + q.w / 2, q.y + q.h / 2, q.w * 0.70, q.h * 0.44, { hc: q.h * 0.62, surface }); });
}
/** The garage: gantry over the pit box, back wall with the team and the garage partner, and the partner board. Design space 600 x 400. */
function drawBay(K, x, y, w, h) {
  const c = K.c, wear = K.wear, tv = K.tv, slots = K.slots, k = Math.min(w / 600, h / 400), wall = wear.body, light = '#F3F4F6';
  c.save(); c.translate(x + (w - 600 * k) / 2, y + (h - 400 * k) / 2); c.scale(k, k);
  c.save(); c.shadowColor = 'rgba(0,0,0,0.5)'; c.shadowBlur = 24; c.shadowOffsetY = 8; rr(c, 0, 0, 600, 400, 10); c.fillStyle = '#1b1c20'; c.fill(); c.restore();
  c.save(); rr(c, 0, 0, 600, 400, 10); c.clip();
  // floor: painted epoxy, lit from above
  let g = c.createLinearGradient(0, 300, 0, 400); g.addColorStop(0, '#5d6068'); g.addColorStop(1, '#8a8d95'); c.fillStyle = g; c.fillRect(0, 300, 600, 100);
  c.strokeStyle = 'rgba(255,255,255,0.10)'; c.lineWidth = 1; for (const q of [-2.4, -1.2, 0, 1.2, 2.4]) { c.beginPath(); c.moveTo(300 + q * 70, 300); c.lineTo(300 + q * 150, 400); c.stroke(); }
  c.fillStyle = wear.trim; c.fill(P('M150,344 L450,344 L462,352 L138,352 Z'));                      // pit box line
  // side walls in perspective
  c.fillStyle = shade(wall, 0.58); c.fill(P('M0,0 L46,58 L46,300 L0,400 Z')); c.fill(P('M600,0 L554,58 L554,300 L600,400 Z'));
  // back wall: team side and the partner board
  c.fillStyle = wall; c.fillRect(46, 58, 508, 242);
  g = c.createLinearGradient(0, 58, 0, 300); g.addColorStop(0, 'rgba(255,255,255,0.16)'); g.addColorStop(0.3, 'rgba(255,255,255,0.02)'); g.addColorStop(1, 'rgba(0,0,0,0.24)'); c.fillStyle = g; c.fillRect(46, 58, 508, 242);
  c.fillStyle = rgba(inkOn(wall), 0.08); for (const q of [173, 300]) c.fillRect(q, 58, 1, 242);
  c.fillStyle = wear.trim; c.fillRect(46, 292, 508, 8);
  const look = K.look;
  if (look) {                                                                                         // one web band at waist height, round all three walls
    webBand(c, look, 46, 276, 508, 12, 0.8);
    const f = yy => (yy - 58) / 242 * 400;
    for (let i = 0; i < 3; i++) {
      const y0 = 276 + i * 4, y1 = y0 + 4; c.fillStyle = shade(look.web[i], 0.62);
      c.fill(P(`M46,${y0} L46,${y1} L0,${f(y1)} L0,${f(y0)} Z`)); c.fill(P(`M554,${y0} L554,${y1} L600,${f(y1)} L600,${f(y0)} Z`));
    }
  }
  const gb = slots.garage, own = gb && (gb === tv.id || (look && gb === look.brand) || markIs(tv, gb));
  if (gb && !own) {
    teamMark(c, tv, 173, 132, 150, 76, wall);
    c.fillStyle = rgba(inkOn(wall), 0.22); c.fillRect(96, 186, 154, 1);
    put(K, c, 'garage', 173, 232, 190, 46, { hc: 70, surface: wall });
  } else if (own && look) { teamMark(c, tv, 173, 172, 200, 120, wall); note(K, c, 'garage', 173, 172, 200, 120, 0); }   // the partner's own logo is the position
  else { teamMark(c, tv, 173, 172, 200, 120, wall); note(K, c, 'garage', 173, 232, 190, 60, 0); }
  // partner board, hung on the wall
  const list = boardList(tv, slots);
  c.save(); c.shadowColor = 'rgba(0,0,0,0.35)'; c.shadowBlur = 10; c.shadowOffsetY = 3; rr(c, 316, 78, 224, 196, 5); c.fillStyle = light; c.fill(); c.restore();
  c.fillStyle = wear.trim === '#FFFFFF' || lum(wear.trim) > 0.8 ? wall : wear.trim; rr(c, 316, 78, 224, 6, 3); c.fill();
  if (list.length) logoGrid(K, c, list, 324, 92, 208, 174, light);
  else teamMark(c, tv, 428, 178, 110, 70, light);
  note(K, c, 'garageBoard', 428, 176, 224, 196, 0);
  // gantry: truss over the pit box with the light bar and the fascia
  g = c.createLinearGradient(0, 0, 0, 58); g.addColorStop(0, '#0d0e11'); g.addColorStop(1, '#22242a'); c.fillStyle = g; c.fillRect(0, 0, 600, 58);
  c.fillStyle = wear.side === wall ? shade(wall, 0.7) : wall; rr(c, 22, 9, 556, 34, 4); c.fill();
  g = c.createLinearGradient(0, 9, 0, 43); g.addColorStop(0, 'rgba(255,255,255,0.14)'); g.addColorStop(1, 'rgba(0,0,0,0.16)'); c.fillStyle = g; rr(c, 22, 9, 556, 34, 4); c.fill();
  const fascia = wear.side === wall ? shade(wall, 0.7) : wall;
  teamMark(c, tv, 300, 26, 70, 24, fascia);
  for (const s of [1, -1]) brandAt(K, c, slots.pitGantry, 300 + 170 * s, 26, 120, 18, { hc: 24, surface: fascia });
  if (look) for (const s of [1, -1]) baseMark(c, tv, 300 + 256 * s, 26, 24, 12, 0);                   // the constructor's mark at both ends of the gantry
  note(K, c, 'pitGantry', 300, 26, 556, 34, 0);
  c.fillStyle = '#ffffff'; c.fillRect(22, 48, 556, 4);
  g = c.createLinearGradient(0, 52, 0, 120); g.addColorStop(0, 'rgba(255,255,255,0.20)'); g.addColorStop(1, 'rgba(255,255,255,0)'); c.fillStyle = g; c.fillRect(46, 58, 508, 62);
  c.restore(); c.restore();
}
/** Small scenes share a 300 x 200 design space with the ground line at y = 184. */
function scene(K, x, y, w, h, fn) {
  const c = K.c, k = Math.min(w / 300, h / 200);
  c.save(); c.translate(x + w / 2, y + (h - 200 * k) / 2); c.scale(k, k);
  c.save(); c.translate(0, 186); c.scale(1, 0.09); const g = c.createRadialGradient(0, 0, 10, 0, 0, 150); g.addColorStop(0, 'rgba(0,0,0,0.5)'); g.addColorStop(1, 'rgba(0,0,0,0)'); c.fillStyle = g; c.fillRect(-150, -150, 300, 300); c.restore();
  fn(c); c.restore();
}
function drawPitWall(K, x, y, w, h) {
  const wear = K.wear, tv = K.tv, fascia = wear.body;
  scene(K, x, y, w, h, c => {
    // concrete wall with the debris fence behind
    c.strokeStyle = 'rgba(255,255,255,0.10)'; c.lineWidth = 0.8; for (let i = -140; i <= 140; i += 14) { c.beginPath(); c.moveTo(i, 60); c.lineTo(i, 150); c.stroke(); }
    // posts and roof
    c.fillStyle = '#2a2c33'; for (const q of [-118, -40, 40, 118]) c.fillRect(q - 2.5, 58, 5, 96);
    c.save(); c.shadowColor = 'rgba(0,0,0,0.4)'; c.shadowBlur = 10; c.shadowOffsetY = 4; c.fillStyle = fascia; rr(c, -134, 26, 268, 34, 4); c.fill(); c.restore();
    let g = c.createLinearGradient(0, 26, 0, 60); g.addColorStop(0, 'rgba(255,255,255,0.16)'); g.addColorStop(1, 'rgba(0,0,0,0.18)'); c.fillStyle = g; rr(c, -134, 26, 268, 34, 4); c.fill();
    c.fillStyle = '#15161a'; c.fillRect(-134, 58, 268, 4);
    teamMark(c, tv, 0, 42, 44, 22, fascia);
    for (const s of [1, -1]) brandAt(K, c, K.slots.pitWall, 78 * s, 42, 84, 16, { hc: 22, surface: fascia });
    note(K, c, 'pitWall', 0, 43, 268, 34, 0);
    // screens under the roof, the desk, the crew on their stools
    for (let i = 0; i < 6; i++) { const sx = -105 + i * 42; c.fillStyle = '#0c0d10'; rr(c, sx - 16, 68, 32, 21, 2); c.fill(); c.fillStyle = i % 2 ? '#1f3a5c' : '#24303c'; c.fillRect(sx - 13.5, 70.5, 27, 16); c.fillStyle = 'rgba(120,200,255,0.5)'; c.fillRect(sx - 11, 73 + (i * 3) % 7, 14 + (i * 5) % 8, 1.4); c.fillRect(sx - 11, 79, 20 - (i * 4) % 9, 1.4); }
    for (let i = 0; i < 4; i++) {
      const sx = -84 + i * 56;
      c.fillStyle = wear.side === wear.body ? shade(wear.body, 0.7) : wear.body; c.fill(P(`M${sx - 15},146 C${sx - 15},124 ${sx - 9},116 ${sx},116 C${sx + 9},116 ${sx + 15},124 ${sx + 15},146 Z`));
      c.fillStyle = '#c9a184'; c.beginPath(); c.arc(sx, 105, 8, 0, 6.2832); c.fill();
      c.strokeStyle = '#15161a'; c.lineWidth = 2.6; c.beginPath(); c.arc(sx, 104, 9.4, Math.PI * 1.05, Math.PI * 1.95); c.stroke();
      c.fillStyle = '#15161a'; rr(c, sx - 12, 100, 5, 9, 2); c.fill(); rr(c, sx + 7, 100, 5, 9, 2); c.fill();
    }
    c.fillStyle = '#31343c'; c.fillRect(-128, 140, 256, 8);
    g = c.createLinearGradient(0, 148, 0, 184); g.addColorStop(0, '#b8bbc1'); g.addColorStop(1, '#8c9097'); c.fillStyle = g; c.fillRect(-142, 148, 284, 36);
    c.fillStyle = wear.trim; c.fillRect(-142, 148, 284, 3);
    c.fillStyle = 'rgba(0,0,0,0.12)'; for (let i = -100; i <= 100; i += 50) c.fillRect(i, 151, 1, 33);
  });
}
function drawBackdrop(K, x, y, w, h) {
  const wear = K.wear, tv = K.tv, panel = wear.body, b = K.slots.backdrop;
  scene(K, x, y, w, h, c => {
    c.fillStyle = '#2a2c33'; for (const s of [1, -1]) { c.fillRect(118 * s - 2, 22, 4, 162); c.fillRect(118 * s - 14, 180, 28, 4); }
    c.save(); c.shadowColor = 'rgba(0,0,0,0.4)'; c.shadowBlur = 12; c.shadowOffsetY = 4; c.fillStyle = panel; rr(c, -124, 22, 248, 150, 3); c.fill(); c.restore();
    let g = c.createLinearGradient(-124, 0, 124, 0); g.addColorStop(0, 'rgba(0,0,0,0.20)'); g.addColorStop(0.3, 'rgba(255,255,255,0.05)'); g.addColorStop(1, 'rgba(0,0,0,0.20)'); c.fillStyle = g; rr(c, -124, 22, 248, 150, 3); c.fill();
    // step and repeat: the team and the partner take turns
    const cols = 4, rows = 4, cw = 236 / cols, ch = 140 / rows;
    for (let r = 0; r < rows; r++) for (let q = 0; q < cols; q++) {
      const px = -118 + cw * (q + 0.5), py = 27 + ch * (r + 0.5), team = (r + q) % 2 === 0;
      if (team) teamMark(c, tv, px, py, cw * 0.62, ch * 0.56, panel);
      else if (b) brandAt(K, c, b, px, py, cw * 0.74, ch * 0.36, { hc: ch * 0.56, surface: panel });
    }
    note(K, c, 'backdrop', 0, 97, 248, 150, 0);
  });
}
function drawTransporter(K, x, y, w, h) {
  const wear = K.wear, tv = K.tv, body = wear.body, cab = contrast(wear.side, body) > 1.2 ? wear.side : shade(body, 0.6);
  scene(K, x, y, w, h, c => {
    const wheel = (px) => { c.fillStyle = '#0c0c0e'; c.beginPath(); c.arc(px, 170, 14, 0, 6.2832); c.fill(); c.fillStyle = '#9da1a8'; c.beginPath(); c.arc(px, 170, 6.5, 0, 6.2832); c.fill(); c.fillStyle = '#3a3d44'; c.beginPath(); c.arc(px, 170, 2.6, 0, 6.2832); c.fill(); };
    // chassis
    c.fillStyle = '#17181c'; c.fillRect(-140, 150, 272, 9);
    // trailer
    c.save(); c.shadowColor = 'rgba(0,0,0,0.4)'; c.shadowBlur = 12; c.shadowOffsetY = 4; c.fillStyle = body; rr(c, -144, 44, 208, 110, 4); c.fill(); c.restore();
    c.save(); rr(c, -144, 44, 208, 110, 4); c.clip();
    c.fillStyle = wear.side; c.fill(P('M-144,136 L64,120 L64,154 L-144,154 Z'));
    c.strokeStyle = wear.line; c.lineWidth = 2; c.stroke(P('M-144,136 L64,120'));
    let g = c.createLinearGradient(0, 44, 0, 154); g.addColorStop(0, 'rgba(255,255,255,0.16)'); g.addColorStop(0.3, 'rgba(255,255,255,0)'); g.addColorStop(1, 'rgba(0,0,0,0.18)'); c.fillStyle = g; c.fillRect(-144, 44, 208, 110);
    c.restore();
    teamMark(c, tv, -104, 86, 56, 44, body);
    put(K, c, 'transporter', -8, 86, 110, 30, { hc: 44, surface: body });
    // tractor
    c.save(); c.shadowColor = 'rgba(0,0,0,0.4)'; c.shadowBlur = 10; c.shadowOffsetY = 4; c.fillStyle = cab;
    c.fill(P('M70,64 C70,58 74,54 80,54 L112,54 C122,54 128,60 132,72 L140,104 L140,150 C140,153 138,155 135,155 L70,155 Z')); c.restore();
    c.fillStyle = '#0d1016'; c.fill(P('M100,62 L113,62 C119,62 123,66 125.5,74 L131,96 L100,96 Z'));
    c.fillStyle = 'rgba(150,180,235,0.22)'; c.fill(P('M104,62 L112,62 L122,96 L112,96 Z'));
    c.fillStyle = wear.trim; c.fillRect(70, 112, 70, 3);
    c.fillStyle = '#0d0e11'; c.fillRect(131, 140, 11, 12); c.fillRect(64, 60, 6, 92);
    for (const px of [-112, -82, 88, 122]) wheel(px);
  });
}
function drawHospitality(K, x, y, w, h) {
  const wear = K.wear, tv = K.tv, fascia = wear.body;
  scene(K, x, y, w, h, c => {
    c.save(); c.shadowColor = 'rgba(0,0,0,0.4)'; c.shadowBlur = 12; c.shadowOffsetY = 4; c.fillStyle = '#e9ebee'; rr(c, -138, 22, 276, 162, 4); c.fill(); c.restore();
    c.save(); rr(c, -138, 22, 276, 162, 4); c.clip();
    // fascia with the team and the partner
    c.fillStyle = fascia; c.fillRect(-138, 22, 276, 40);
    let g = c.createLinearGradient(0, 22, 0, 62); g.addColorStop(0, 'rgba(255,255,255,0.16)'); g.addColorStop(1, 'rgba(0,0,0,0.16)'); c.fillStyle = g; c.fillRect(-138, 22, 276, 40);
    // glass, two floors
    const glass = (gy, gh) => { const q = c.createLinearGradient(0, gy, 0, gy + gh); q.addColorStop(0, '#2c3a4c'); q.addColorStop(1, '#131a24'); c.fillStyle = q; c.fillRect(-130, gy, 260, gh); c.fillStyle = 'rgba(160,200,255,0.10)'; c.fill(P(`M-130,${gy} L-40,${gy} L-90,${gy + gh} L-130,${gy + gh} Z`)); c.fill(P(`M20,${gy} L70,${gy} L20,${gy + gh} L-30,${gy + gh} Z`)); c.fillStyle = '#e9ebee'; for (let i = -78; i <= 78; i += 52) c.fillRect(i - 1.2, gy, 2.4, gh); };
    glass(68, 46); glass(126, 58);
    // balcony rail and the floor slab
    c.fillStyle = '#e9ebee'; c.fillRect(-138, 114, 276, 12);
    c.strokeStyle = 'rgba(255,255,255,0.55)'; c.lineWidth = 1; c.beginPath(); c.moveTo(-130, 100); c.lineTo(130, 100); c.stroke();
    // entrance
    c.fillStyle = fascia; c.fillRect(-30, 122, 60, 6);
    c.fillStyle = '#0d1016'; c.fillRect(-22, 130, 44, 54); c.fillStyle = 'rgba(160,200,255,0.18)'; c.fillRect(-20, 132, 19, 52); c.fillRect(1, 132, 19, 52);
    c.fillStyle = wear.trim; c.fillRect(-138, 181, 276, 3);
    c.restore();
    teamMark(c, tv, -92, 42, 60, 26, fascia);
    put(K, c, 'hospitality', 42, 42, 150, 20, { hc: 28, surface: fascia });
    // planters
    for (const s of [1, -1]) { c.fillStyle = '#2a2c33'; rr(c, 44 * s - 9, 170, 18, 14, 2); c.fill(); c.fillStyle = '#2f6b3c'; c.beginPath(); c.arc(44 * s, 164, 10, 0, 6.2832); c.fill(); c.fillStyle = '#3f8a4e'; c.beginPath(); c.arc(44 * s - 3, 161, 5.5, 0, 6.2832); c.fill(); }
  });
}
const PADDOCK_ITEMS = [[LABEL.pitWall || 'Pit wall stand', drawPitWall], [LABEL.backdrop || 'Media backdrop', drawBackdrop], [LABEL.transporter || 'Transporter', drawTransporter], [LABEL.hospitality || 'Hospitality unit', drawHospitality]];
function drawGarage(K) {
  const W = K.W, H = K.H, m = Math.max(8, Math.min(W, H) * 0.03);
  glow(K, W / 2, H * 0.4, Math.max(W, H) * 0.7);
  let bay, rest;
  if (W / H >= 1.35) { const bw = (W - 3 * m) * 0.52; bay = { x: m, y: m, w: bw, h: H - 2 * m }; rest = { x: 2 * m + bw, y: m, w: W - 3 * m - bw, h: H - 2 * m }; }
  else { const bh = Math.min((H - 3 * m) * 0.5, (W - 2 * m) / 1.5 + 18); bay = { x: m, y: m, w: W - 2 * m, h: bh }; rest = { x: m, y: 2 * m + bh, w: W - 2 * m, h: H - 3 * m - bh }; }
  const cap = Math.max(10, Math.min(13, bay.w * 0.03));
  const bk = Math.min(bay.w / 600, (bay.h - cap * 1.9) / 400), bh = 400 * bk, by = bay.y + (bay.h - bh - cap * 1.9) / 2;
  drawBay(K, bay.x, by, bay.w, bh);
  caption(K, 'Garage, gantry and partner board', bay.x + bay.w / 2, by + bh + cap * 1.2, cap);
  const cells = grid(PADDOCK_ITEMS.length, rest.x, rest.y, rest.w, rest.h, 1.5);
  PADDOCK_ITEMS.forEach(([label, fn], i) => {
    const q = cells[i], cp = Math.max(10, Math.min(12.5, q.w * 0.06)), pad = Math.min(q.w, q.h) * 0.05;
    const sk = Math.min((q.w - 2 * pad) / 300, (q.h - 2 * pad - cp * 1.8) / 200), sh = 200 * sk, top = q.y + (q.h - sh - cp * 1.8) / 2;
    fn(K, q.x + pad, top, q.w - 2 * pad, sh);
    caption(K, label, q.x + q.w / 2, top + sh + cp * 1.0, cp);
  });
}

// ---------------------------------------------------------------------------------------------------------
// Update 11: the garage, the pit wall, the paddock and the partner board, each as a scene of its own
// (renderGarage with opts.scene). The combined sheet above stays as it was for callers that pass no scene.
// ---------------------------------------------------------------------------------------------------------
const LIGHT = '#F3F4F6', BLANKET = '#17181c', STEEL = '#1c1e23';
/** The two rows of the partner board: { top, row } brand ids, and how many places each row has. */
function boardRows(tv, slots) {
  const lv = tv.livery || {}, r = lv.boardRows, nTop = BOARD_PLACES.boardTop || 8, nRow = BOARD_PLACES.boardRow || 52;
  const clean = (a, n) => (Array.isArray(a) ? a.filter(Boolean).slice(0, n) : []);
  if (r && (Array.isArray(r.top) || Array.isArray(r.row))) return { top: clean(r.top, nTop), row: clean(r.row, nRow), nTop, nRow };
  // careers and callers from before update 11: one flat list, all of it on the standard rows
  if (Array.isArray(lv.board)) return { top: [], row: clean(lv.board, nRow), nTop, nRow };
  const held = new Set(Object.values(slots).filter(Boolean)), seen = new Set(), out = [];
  for (const b of (Array.isArray(lv.partners) ? lv.partners : [])) if (b && !held.has(b) && !seen.has(b)) { seen.add(b); out.push(b); }
  return { top: [], row: out.slice(0, nRow), nTop, nRow };
}
/** A place on the board: its logo, or a faint empty cell. Records one spot per place. */
function boardCell(K, c, id, place, brand, x, y, w, h, o = {}) {
  if (brand) logoAt(c, brand, x + w / 2, y + h / 2, w * 0.78, h * 0.46, { hc: h * 0.62, surface: LIGHT });
  else if (!o.plain) { rr(c, x + w * 0.09, y + h * 0.16, w * 0.82, h * 0.68, Math.min(w, h) * 0.12); c.fillStyle = 'rgba(21,22,26,0.055)'; c.fill(); }
  if (o.spot === false) return;
  const m = c.getTransform(), X = (m.a * x + m.c * y + m.e) / K.k, Y = (m.b * x + m.d * y + m.f) / K.k;
  K.spots.push({ id, place, brand: brand || null, x: X, y: Y, w: w * m.a / K.k, h: h * m.d / K.k });
}
/** Fits the 8 headline places and the 52 standard places into w x h: column counts that give the largest logos. */
function boardFit(w, h, nTop, nRow) {
  let best = null;
  for (const tc of [nTop, Math.ceil(nTop / 2)]) for (const rc of [13, 10, 9, 8, 7, 6, 5, 4]) {
    if (rc < tc && tc !== nTop) continue;
    const tr = Math.ceil(nTop / tc), rw = Math.ceil(nRow / rc), gap = Math.min(14, h * 0.03);
    const u = Math.min((h - gap) / (tr * 2 + rw), w / rc / 1.55), th = Math.min(2 * u, w / tc / 1.55);
    const s = Math.min(w / rc * 0.78 / 3.2, u * 0.5), st = Math.min(w / tc * 0.78 / 3.2, th * 0.5);
    const score = Math.min(s, st / 1.5);
    if (!best || score > best.score * 1.04) best = { score, tc, rc, tr, rw, u, th, gap };
  }
  return best;
}
function drawBoard(K, x, y, w, h) {
  const c = K.c, wear = K.wear, rows = boardRows(K.tv, K.slots), pad = Math.max(6, Math.min(w, h) * 0.025), bar = Math.max(4, Math.min(8, h * 0.014));
  const iw = w - 2 * pad, f = boardFit(iw, h - 2 * pad - bar, rows.nTop, rows.nRow);
  const ph = f.tr * f.th + f.rw * f.u + f.gap + 2 * pad + bar, top = y + (h - ph) / 2;
  c.save(); c.shadowColor = 'rgba(0,0,0,0.45)'; c.shadowBlur = 18; c.shadowOffsetY = 6; rr(c, x, top, w, ph, 7); c.fillStyle = LIGHT; c.fill(); c.restore();
  c.save(); rr(c, x, top, w, ph, 7); c.clip(); c.fillStyle = wear.trim === '#FFFFFF' || lum(wear.trim) > 0.8 ? wear.body : wear.trim; c.fillRect(x, top, w, bar); c.restore();
  const y0 = top + bar + pad, tw = iw / f.tc, rw = iw / f.rc, y1 = y0 + f.tr * f.th + f.gap;
  for (let i = 0; i < rows.nTop; i++) { const r = Math.floor(i / f.tc), q = i - r * f.tc; boardCell(K, c, 'boardTop', i, rows.top[i], x + pad + q * tw, y0 + r * f.th, tw, f.th); }
  c.fillStyle = 'rgba(21,22,26,0.14)'; c.fillRect(x + pad, y0 + f.tr * f.th + f.gap / 2 - 0.5, iw, 1);
  for (let i = 0; i < rows.nRow; i++) { const r = Math.floor(i / f.rc), q = i - r * f.rc; boardCell(K, c, 'boardRow', i, rows.row[i], x + pad + q * rw, y1 + r * f.u, rw, f.u); }
  if (K.hi === 'boardTop') outline(K, c, x + w / 2, y0 + f.tr * f.th / 2, iw, f.tr * f.th, 0);
  else if (K.hi === 'boardRow') outline(K, c, x + w / 2, y1 + f.rw * f.u / 2, iw, f.rw * f.u, 0);
  else if (K.hi === 'garageBoard') outline(K, c, x + w / 2, top + ph / 2, w, ph, 0);
}
/** The garage seen from the pit lane. Design space 600 x 420. */
function drawBayScene(K, x, y, w, h) {
  const c = K.c, wear = K.wear, tv = K.tv, slots = K.slots, look = K.look, k = Math.min(w / 600, h / 420), wall = wear.body, upper = '#C9CDD3';
  const fascia = wear.side === wall ? shade(wall, 0.7) : wall;
  c.save(); c.translate(x + (w - 600 * k) / 2, y + (h - 420 * k) / 2); c.scale(k, k);
  c.save(); c.shadowColor = 'rgba(0,0,0,0.5)'; c.shadowBlur = 24; c.shadowOffsetY = 8; rr(c, 0, 0, 600, 420, 10); c.fillStyle = '#1b1c20'; c.fill(); c.restore();
  c.save(); rr(c, 0, 0, 600, 420, 10); c.clip();
  // the room: back wall 132..468 x 124..316, side walls out to the door, the camera a little above head height
  const yT = t => 60 + 64 * t, yB = t => 420 - 104 * t, at = (t, v) => yB(t) + (yT(t) - yB(t)) * v;
  c.fillStyle = '#121317'; c.fill(P('M0,60 L600,60 L468,124 L132,124 Z'));
  c.strokeStyle = 'rgba(255,255,255,0.75)'; c.lineWidth = 3; for (const q of [-0.3, 0, 0.3]) { c.beginPath(); c.moveTo(300 + q * 600, 66); c.lineTo(300 + q * 336, 120); c.stroke(); }
  let g = c.createLinearGradient(0, 316, 0, 420); g.addColorStop(0, '#5d6068'); g.addColorStop(1, '#8a8d95'); c.fillStyle = g; c.fill(P('M132,316 L468,316 L600,420 L0,420 Z'));
  // the two car bays, marked on the floor
  for (const s of [1, -1]) {
    c.fillStyle = 'rgba(0,0,0,0.13)'; c.fill(P(`M${300 + s * 44},320 L${300 + s * 142},320 L${300 + s * 250},416 L${300 + s * 88},416 Z`));
    c.strokeStyle = 'rgba(255,255,255,0.20)'; c.lineWidth = 1.2; c.stroke(P(`M${300 + s * 44},320 L${300 + s * 142},320 L${300 + s * 250},416 L${300 + s * 88},416 Z`));
  }
  c.save(); c.translate(300, 398); c.scale(1, 0.5);                                                   // the floor graphic lies flat between the cars, just inside the door
  put(K, c, 'garageFloor', 0, 0, 132, 40, { hc: 56, surface: '#868990' });
  c.restore();
  // side walls: team colour to waist height, light panels above with one partner each
  for (const s of [-1, 1]) {
    const X = t => (s < 0 ? 132 * t : 600 - 132 * t), quad = (t0, v0, t1, v1) => P(`M${X(t0)},${at(t0, v1)} L${X(t1)},${at(t1, v1)} L${X(t1)},${at(t1, v0)} L${X(t0)},${at(t0, v0)} Z`);
    c.fillStyle = shade(upper, 0.86); c.fill(quad(0, 0, 1, 1));
    c.fillStyle = 'rgba(21,22,26,0.10)'; for (const t of [0.34, 0.67]) c.fillRect(X(t) - 0.5, at(t, 1), 1, at(t, 0.3) - at(t, 1));
    c.fillStyle = shade(wall, 0.62); c.fill(quad(0, 0, 1, 0.30));
    c.fillStyle = shade(wear.trim, 0.8); c.fill(quad(0, 0.285, 1, 0.30));
    c.fillStyle = shade(STEEL, 0.9); c.fill(quad(0, 0, 1, 0.235));                                    // tool cabinets along the wall
    c.fillStyle = '#34373f'; c.fill(quad(0, 0.222, 1, 0.235));
    const id = s < 0 ? 'garageWallLeft' : 'garageWallRight', t = 0.5, v = 0.665;
    c.save(); c.translate(X(t), at(t, v)); c.transform(0.60, -s * 0.60 * (-104 + 168 * v) / 132 * -1, 0, 1, 0, 0);
    put(K, c, id, 0, 0, 176, 40, { hc: 58, surface: shade(upper, 0.86) });
    c.restore();
  }
  // back wall
  c.fillStyle = wall; c.fillRect(132, 124, 336, 192);
  g = c.createLinearGradient(0, 124, 0, 316); g.addColorStop(0, 'rgba(255,255,255,0.14)'); g.addColorStop(0.3, 'rgba(255,255,255,0.02)'); g.addColorStop(1, 'rgba(0,0,0,0.22)'); c.fillStyle = g; c.fillRect(132, 124, 336, 192);
  // partner board across the full width: the headline row of 8 over two lines of 26
  const rows = boardRows(tv, slots);
  c.save(); c.shadowColor = 'rgba(0,0,0,0.35)'; c.shadowBlur = 8; c.shadowOffsetY = 2; rr(c, 136, 128, 328, 62, 3); c.fillStyle = LIGHT; c.fill(); c.restore();
  c.fillStyle = wear.trim === '#FFFFFF' || lum(wear.trim) > 0.8 ? wall : wear.trim; rr(c, 136, 128, 328, 3, 1.5); c.fill();
  for (let i = 0; i < rows.nTop; i++) boardCell(K, c, 'boardTop', i, rows.top[i], 138 + i * 40.5, 133, 40.5, 30, { spot: false });
  c.fillStyle = 'rgba(21,22,26,0.14)'; c.fillRect(140, 164.5, 320, 1);
  const per = Math.ceil(rows.nRow / 2), cw = 324 / per;
  for (let i = 0; i < rows.nRow; i++) boardCell(K, c, 'boardRow', i, rows.row[i], 138 + (i % per) * cw, 167 + Math.floor(i / per) * 10.5, cw, 10.5, { spot: false, plain: true });
  note(K, c, 'garageBoard', 300, 159, 328, 62, 0);
  if (K.hi === 'boardTop') outline(K, c, 300, 148, 324, 30, 0); else if (K.hi === 'boardRow') outline(K, c, 300, 177.5, 324, 21, 0);
  // one team board behind each car, with the garage partner
  const gb = slots.garage, own = gb && (gb === tv.id || (look && gb === look.brand) || markIs(tv, gb));
  for (const cx of [217, 383]) {
    rr(c, cx - 76, 198, 152, 62, 3); c.fillStyle = 'rgba(0,0,0,0.10)'; c.fill(); c.strokeStyle = rgba(inkOn(wall), 0.20); c.lineWidth = 1; c.stroke();
    if (gb && !own) {
      teamMark(c, tv, cx, 214, 116, 22, wall);
      c.fillStyle = rgba(inkOn(wall), 0.22); c.fillRect(cx - 56, 229, 112, 1);
      put(K, c, 'garage', cx, 244, 130, 19, { hc: 25, surface: wall });
    } else if (own && (look || markIs(tv, gb))) { teamMark(c, tv, cx, 229, 136, 50, wall); note(K, c, 'garage', cx, 229, 136, 50, 0); }   // the partner's own logo is the position
    else { teamMark(c, tv, cx, 216, 120, 28, wall); note(K, c, 'garage', cx, 245, 130, 22, 0); }
  }
  if (look) {                                                                                         // one web band at counter height, round all three walls
    webBand(c, look, 132, 262, 336, 9, 0.8);
    const f = yy => 420 - (316 - yy) / 192 * 360;
    for (let i = 0; i < 3; i++) {
      const y0 = 262 + i * 3, y1 = y0 + 3; c.fillStyle = shade(look.web[i], 0.62);
      c.fill(P(`M132,${y0} L132,${y1} L0,${f(y1)} L0,${f(y0)} Z`)); c.fill(P(`M468,${y0} L468,${y1} L600,${f(y1)} L600,${f(y0)} Z`));
    }
  }
  // tool cabinets under the counter along the back wall
  c.fillStyle = STEEL; c.fillRect(132, 272, 336, 44);
  c.fillStyle = '#34373f'; c.fillRect(132, 272, 336, 4);
  c.fillStyle = 'rgba(255,255,255,0.07)'; for (let i = 1; i < 8; i++) c.fillRect(132 + i * 42, 276, 1, 40);
  c.fillStyle = 'rgba(255,255,255,0.16)'; for (let i = 0; i < 8; i++) if (i !== 1 && i !== 3 && i !== 4 && i !== 6) for (const q of [284, 295, 306]) c.fillRect(140 + i * 42, q, 26, 1.2);
  c.fillStyle = wear.trim; c.fillRect(132, 313, 336, 3);
  for (const cx of [195, 300, 405]) put(K, c, 'garageCabinets', cx, 295, 70, 15, { hc: 21, surface: STEEL });
  // tyres in their blankets, stacked four high on a trolley at each end of the bay
  const strap = contrast(wear.trim, BLANKET) > 1.8 ? wear.trim : wall;
  for (const cx of [64, 536]) {
    c.fillStyle = '#2a2c33'; rr(c, cx - 52, 407, 104, 6, 2); c.fill();
    c.fillStyle = '#0c0c0e'; for (const q of [-40, 40]) { c.beginPath(); c.arc(cx + q, 415, 4, 0, 6.2832); c.fill(); }
    for (let i = 0; i < 4; i++) {
      const ty = 407 - 34 * (i + 1);
      rr(c, cx - 48, ty + 1, 96, 32, 9); c.fillStyle = BLANKET; c.fill();
      g = c.createLinearGradient(cx - 48, 0, cx + 48, 0); g.addColorStop(0, 'rgba(0,0,0,0.35)'); g.addColorStop(0.3, 'rgba(255,255,255,0.09)'); g.addColorStop(0.7, 'rgba(255,255,255,0.03)'); g.addColorStop(1, 'rgba(0,0,0,0.4)');
      c.fillStyle = g; rr(c, cx - 48, ty + 1, 96, 32, 9); c.fill();
      c.fillStyle = strap; c.fillRect(cx - 47, ty + 4, 94, 4);
      brandAt(K, c, slots.tyreBlankets, cx, ty + 20, 72, 12, { hc: 17, surface: BLANKET });
    }
    note(K, c, 'tyreBlankets', cx, 339, 96, 136, 0);
  }
  // the header above the door: the team banner between two partner panels
  c.fillStyle = '#0d0e11'; c.fillRect(0, 0, 600, 60);
  for (const cx of [108, 492]) { rr(c, cx - 90, 7, 180, 40, 3); c.fillStyle = LIGHT; c.fill(); put(K, c, 'garageHeader', cx, 27, 150, 22, { hc: 30, surface: LIGHT }); }
  rr(c, 206, 4, 188, 46, 3); c.fillStyle = fascia; c.fill();
  g = c.createLinearGradient(0, 4, 0, 50); g.addColorStop(0, 'rgba(255,255,255,0.14)'); g.addColorStop(1, 'rgba(0,0,0,0.16)'); c.fillStyle = g; rr(c, 206, 4, 188, 46, 3); c.fill();
  teamMark(c, tv, 300, 27, 150, 32, fascia);
  // the gantry over the pit box, hung under the header: fascia with the gantry partner, then the light bar
  c.fillStyle = '#22242a'; for (const q of [40, 560]) c.fillRect(q - 3, 50, 6, 12);
  c.fillStyle = fascia; rr(c, 22, 60, 556, 28, 4); c.fill();
  g = c.createLinearGradient(0, 60, 0, 88); g.addColorStop(0, 'rgba(255,255,255,0.14)'); g.addColorStop(1, 'rgba(0,0,0,0.16)'); c.fillStyle = g; rr(c, 22, 60, 556, 28, 4); c.fill();
  teamMark(c, tv, 300, 74, 64, 19, fascia);
  for (const s of [1, -1]) brandAt(K, c, slots.pitGantry, 300 + 170 * s, 74, 120, 16, { hc: 21, surface: fascia });
  if (look) for (const s of [1, -1]) baseMark(c, tv, 300 + 256 * s, 74, 22, 11, 0);
  note(K, c, 'pitGantry', 300, 74, 556, 28, 0);
  c.fillStyle = '#ffffff'; c.fillRect(22, 91, 556, 4);
  g = c.createLinearGradient(0, 95, 0, 150); g.addColorStop(0, 'rgba(255,255,255,0.16)'); g.addColorStop(1, 'rgba(255,255,255,0)'); c.fillStyle = g; c.fillRect(0, 95, 600, 55);
  c.restore(); c.restore();
}
/** The pit wall stand with its canopy, screens and end panels, and the pit board. Design space 600 x 400, ground at y = 372. */
function drawStand(K, x, y, w, h) {
  const c = K.c, wear = K.wear, tv = K.tv, slots = K.slots, k = Math.min(w / 600, h / 400), fascia = wear.body;
  const up = lum(fascia) < 0.4 ? LIGHT : '#17181c', panel = wear.side === wear.body ? shade(wear.body, 0.7) : wear.body, mid = 251;
  c.save(); c.translate(x + (w - 600 * k) / 2, y + (h - 400 * k) / 2); c.scale(k, k);
  c.save(); c.shadowColor = 'rgba(0,0,0,0.5)'; c.shadowBlur = 24; c.shadowOffsetY = 8; rr(c, 0, 0, 600, 400, 10); c.fillStyle = '#1b1c20'; c.fill(); c.restore();
  c.save(); rr(c, 0, 0, 600, 400, 10); c.clip();
  let g = c.createLinearGradient(0, 0, 0, 300); g.addColorStop(0, '#15171c'); g.addColorStop(1, '#262a31'); c.fillStyle = g; c.fillRect(0, 0, 600, 300);
  // debris fence behind the stand
  c.strokeStyle = 'rgba(255,255,255,0.09)'; c.lineWidth = 0.8; for (let i = 8; i <= 600; i += 16) { c.beginPath(); c.moveTo(i, 40); c.lineTo(i, 300); c.stroke(); }
  for (const q of [40, 110, 180, 250]) { c.beginPath(); c.moveTo(0, q); c.lineTo(600, q); c.stroke(); }
  c.fillStyle = '#30333a'; for (const q of [150, 450]) c.fillRect(q - 3, 30, 6, 270);
  // posts, canopy upstand, roof fascia
  c.fillStyle = '#2a2c33'; for (const q of [64, 189, 313, 438]) c.fillRect(q - 3, 150, 6, 150);
  rr(c, 68, 92, 366, 30, 3); c.fillStyle = up; c.fill();
  for (const q of [-124, 0, 124]) put(K, c, 'pitWallCanopy', mid + q, 106, 104, 14, { hc: 19, surface: up });
  c.save(); c.shadowColor = 'rgba(0,0,0,0.4)'; c.shadowBlur = 10; c.shadowOffsetY = 4; c.fillStyle = fascia; rr(c, 56, 118, 390, 34, 4); c.fill(); c.restore();
  g = c.createLinearGradient(0, 118, 0, 152); g.addColorStop(0, 'rgba(255,255,255,0.16)'); g.addColorStop(1, 'rgba(0,0,0,0.18)'); c.fillStyle = g; rr(c, 56, 118, 390, 34, 4); c.fill();
  c.fillStyle = '#15161a'; c.fillRect(56, 150, 390, 4);
  teamMark(c, tv, mid, 134, 56, 22, fascia);
  for (const s of [1, -1]) brandAt(K, c, slots.pitWall, mid + 118 * s, 134, 118, 16, { hc: 22, surface: fascia });
  note(K, c, 'pitWall', mid, 135, 390, 34, 0);
  // the header strip over the screens, then the screens
  rr(c, 72, 158, 358, 22, 2); c.fillStyle = '#0c0d10'; c.fill();
  for (const q of [-120, 0, 120]) put(K, c, 'pitWallScreens', mid + q, 169, 100, 11, { hc: 15, surface: '#0c0d10' });
  for (let i = 0; i < 8; i++) {
    const sx = 94 + i * 45; c.fillStyle = '#0c0d10'; rr(c, sx - 20, 183, 40, 27, 2); c.fill();
    c.fillStyle = i % 2 ? '#1f3a5c' : '#24303c'; c.fillRect(sx - 17, 186, 34, 21);
    c.fillStyle = 'rgba(120,200,255,0.5)'; c.fillRect(sx - 14, 190 + (i * 3) % 7, 16 + (i * 5) % 10, 1.6); c.fillRect(sx - 14, 199, 26 - (i * 4) % 11, 1.6);
  }
  // the crew on their stools, seen from the pit lane: backs, headsets
  const HAIR = ['#2a2420', '#15161a', '#4a3a2c', '#33291f'], SKIN = ['#c9a184', '#b98f6f', '#d2ad92', '#8f6a50'];
  for (let i = 0; i < 4; i++) {
    const sx = mid - 123 + i * 82, body = P(`M${sx - 25},292 L${sx - 25},270 C${sx - 25},256 ${sx - 15},251 ${sx - 6},248 L${sx + 6},248 C${sx + 15},251 ${sx + 25},256 ${sx + 25},270 L${sx + 25},292 Z`);
    c.fillStyle = SKIN[i]; c.fillRect(sx - 4.5, 238, 9, 12);
    c.fillStyle = panel; c.fill(body);
    g = c.createLinearGradient(sx - 25, 0, sx + 25, 0); g.addColorStop(0, 'rgba(0,0,0,0.20)'); g.addColorStop(0.3, 'rgba(255,255,255,0.05)'); g.addColorStop(0.7, 'rgba(255,255,255,0.05)'); g.addColorStop(1, 'rgba(0,0,0,0.20)');
    c.fillStyle = g; c.fill(body);
    c.strokeStyle = wear.trim === panel ? 'rgba(255,255,255,0.35)' : wear.trim; c.lineWidth = 2; c.stroke(P(`M${sx - 6.5},248.6 C${sx - 3},251.4 ${sx + 3},251.4 ${sx + 6.5},248.6`));
    teamMark(c, tv, sx, 266, 20, 11, panel);
    c.fillStyle = HAIR[i]; c.beginPath(); c.ellipse(sx, 231, 10.5, 11.5, 0, 0, 6.2832); c.fill();
    c.strokeStyle = '#0c0d10'; c.lineWidth = 3.2; c.beginPath(); c.arc(sx, 231, 12.6, Math.PI * 1.08, Math.PI * 1.92); c.stroke();
    c.fillStyle = '#0c0d10'; rr(c, sx - 16, 225.5, 6.5, 12, 2.5); c.fill(); rr(c, sx + 9.5, 225.5, 6.5, 12, 2.5); c.fill();
  }
  // upright end panels
  for (const cx of [38, 464]) {
    c.save(); c.shadowColor = 'rgba(0,0,0,0.35)'; c.shadowBlur = 8; c.shadowOffsetY = 3; rr(c, cx - 20, 190, 40, 110, 3); c.fillStyle = panel; c.fill(); c.restore();
    g = c.createLinearGradient(cx - 20, 0, cx + 20, 0); g.addColorStop(0, 'rgba(255,255,255,0.10)'); g.addColorStop(1, 'rgba(0,0,0,0.16)'); c.fillStyle = g; rr(c, cx - 20, 190, 40, 110, 3); c.fill();
    put(K, c, 'pitWallSide', cx, 245, 92, 20, { rot: -90, up: [32, 24, 32], hc: 27, surface: panel });
  }
  c.fillStyle = '#31343c'; c.fillRect(50, 290, 402, 10);
  // the concrete wall
  g = c.createLinearGradient(0, 300, 0, 372); g.addColorStop(0, '#b8bbc1'); g.addColorStop(1, '#8c9097'); c.fillStyle = g; c.fillRect(0, 300, 600, 72);
  c.fillStyle = wear.trim; c.fillRect(0, 300, 600, 4);
  c.fillStyle = 'rgba(0,0,0,0.12)'; for (let i = 60; i < 600; i += 96) c.fillRect(i, 304, 1, 68);
  g = c.createLinearGradient(0, 372, 0, 400); g.addColorStop(0, '#3a3d44'); g.addColorStop(1, '#2a2c32'); c.fillStyle = g; c.fillRect(0, 372, 600, 28);
  // the pit board, hung out over the wall: partner header, then the rails for the driver's name and the numbers
  c.fillStyle = '#2a2c33'; c.fillRect(541, 300, 6, 46);
  c.save(); c.shadowColor = 'rgba(0,0,0,0.45)'; c.shadowBlur = 10; c.shadowOffsetY = 4; rr(c, 494, 186, 100, 124, 4); c.fillStyle = '#0b0c0f'; c.fill(); c.restore();
  c.save(); rr(c, 494, 186, 100, 124, 4); c.clip(); c.fillStyle = LIGHT; c.fillRect(494, 186, 100, 34); c.restore();
  put(K, c, 'pitBoard', 544, 203, 84, 17, { hc: 24, surface: LIGHT, spotW: 100, spotH: 34 });
  const drv = driverById[(tv.drivers || [])[0]], code = drv && drv.code ? drv.code : '';
  for (let i = 0; i < 3; i++) { rr(c, 500, 225 + i * 28, 88, 24, 2); c.fillStyle = '#16181d'; c.fill(); c.fillStyle = 'rgba(255,255,255,0.10)'; c.fillRect(500, 225 + i * 28, 88, 1); c.fillRect(500, 248 + i * 28, 88, 1); }
  if (code) { c.font = `700 23px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = '#F4E409'; try { c.letterSpacing = '2px'; } catch (e) { /* older engines */ } c.fillText(code, 545, 238); try { c.letterSpacing = '0px'; } catch (e) { /* older engines */ } }
  c.restore(); c.restore();
}
function drawSheet(K, items) {
  const W = K.W, H = K.H, m = Math.max(8, Math.min(W, H) * 0.03);
  glow(K, W / 2, H * 0.4, Math.max(W, H) * 0.7);
  const n = items.length, cols = n === 1 ? 1 : W / H > 2.3 ? n : W / H < 0.95 ? 1 : 2, rows = Math.ceil(n / cols), cw = (W - 2 * m) / cols, ch = (H - 2 * m) / rows;
  items.forEach(([label, fn, dw, dh], i) => {
    const r = Math.floor(i / cols), inRow = Math.min(cols, n - r * cols), q = i - r * cols, cx = m + (W - 2 * m - inRow * cw) / 2 + q * cw, cy = m + r * ch;
    const cp = Math.max(10, Math.min(13, cw * 0.03 + 6)), pad = n === 1 ? 0 : Math.min(cw, ch) * 0.04;
    const sk = Math.min((cw - 2 * pad) / dw, (ch - 2 * pad - cp * 1.9) / dh), sh = dh * sk, top = cy + (ch - sh - cp * 1.9) / 2;
    fn(K, cx + pad, top, cw - 2 * pad, sh);
    caption(K, label, cx + cw / 2, top + sh + cp * 1.15, cp);
  });
}
function drawBoardSheet(K) {
  const W = K.W, H = K.H, m = Math.max(8, Math.min(W, H) * 0.03), cp = Math.max(10, Math.min(13, W * 0.02 + 5));
  glow(K, W / 2, H * 0.4, Math.max(W, H) * 0.7);
  const rows = boardRows(K.tv, K.slots), n = rows.top.length + rows.row.length;
  drawBoard(K, m, m, W - 2 * m, H - 2 * m - cp * 1.9);
  caption(K, `Partner board, ${n} of ${rows.nTop + rows.nRow} places taken`, W / 2, H - m - cp * 0.6, cp);
}
const SCENES = {
  garage: K => drawSheet(K, [['Garage from the pit lane', drawBayScene, 600, 420]]),
  pitwall: K => drawSheet(K, [['Pit wall stand and pit board', drawStand, 600, 400]]),
  paddock: K => drawSheet(K, [[LABEL.backdrop, drawBackdrop, 300, 200], [LABEL.transporter, drawTransporter, 300, 200], [LABEL.hospitality, drawHospitality, 300, 200]]),
  board: drawBoardSheet,
};
/** The scenes renderGarage draws with opts.scene (update 11). */
export const GARAGE_SCENES = Object.keys(SCENES);

function drawDriver(K, drv, view) {
  const W = K.W, H = K.H;
  glow(K, W / 2, H * 0.46, Math.max(W, H) * 0.62);
  const capH = Math.max(10, Math.min(13, H * 0.024));
  const figure = (cx, top, hgt, back, label) => { drawFigure(K, drv, cx, top, hgt, back); if (label) caption(K, label, cx, top + hgt + capH * 1.1, capH); };
  const fit = (cw, room) => Math.min(room, cw / (2 * FIG_HALF) * FIG_H);
  const podium = (x, y, w, h) => { drawCap(K, x, y, w, h, 'driverCap'); caption(K, LABEL.driverCap || 'Podium cap', x + w / 2, y + h + capH * 0.9, capH); };
  if (view === 'both') {
    const room = H * 0.97 - capH * 2.2, cw = W * 0.35, hgt = fit(cw, room), top = (H - hgt - capH * 2.2) / 2 + H * 0.005;
    figure(W * 0.21, top, hgt, false, 'Front'); figure(W * 0.56, top, hgt, true, 'Back');
    const pw = Math.min(W * 0.22, hgt * 0.34); podium(W * 0.865 - pw / 2, top + hgt * 0.30, pw, pw * 0.64);
  } else if (view === 'back') {
    const hgt = fit(W * 0.96, H * 0.97), top = (H - hgt) / 2; figure(W / 2, top, hgt, true, null);
  } else if (view === 'torso' || view === 'legs') {
    // close-up of the front: the figure is drawn larger than the canvas and the window sits over collar to belt, or belt to boots
    const y0 = view === 'torso' ? 86 : 372, y1 = view === 'torso' ? 404 : 756, k = Math.min(H * 0.98 / (y1 - y0), W * 0.96 / (2 * FIG_HALF));
    figure(W / 2, (H - (y1 - y0) * k) / 2 - y0 * k, k * FIG_H, false, null);
  } else {
    const hgt = fit(W * 0.96, H * 0.97), top = (H - hgt) / 2, half = FIG_HALF * hgt / FIG_H, free = W / 2 - half;
    figure(W / 2, top, hgt, false, null);
    const pw = Math.min(free * 0.9, hgt * 0.3);
    if (pw >= 44) podium(W - free / 2 - pw / 2, top + hgt * 0.03, pw, pw * 0.64);
    else { const s = Math.max(40, Math.min(W * 0.2, hgt * 0.16)); podium(W - s - 4, top + hgt * 0.02, s, s * 0.64); }
  }
}
function drawKit(K) {
  const W = K.W, H = K.H, m = Math.max(10, Math.min(W, H) * 0.045);
  glow(K, W / 2, H * 0.4, Math.max(W, H) * 0.7);
  if (W / H >= 1.25) {
    const lw = (W - 3 * m) * 0.36, rw = W - 3 * m - lw, ih = H - 2 * m;
    drawCap(K, m, m, lw, ih * 0.30, 'cap'); drawShirt(K, m, m + ih * 0.33, lw, ih * 0.67, false);
    drawBay(K, m * 2 + lw, m, rw, ih);
  } else {
    const iw = W - 2 * m, bh = Math.min((H - 3 * m) * 0.46, iw / 1.5), lh = H - 3 * m - bh - m * 0.5;
    drawBay(K, m, m, iw, bh);
    drawShirt(K, m, m * 2.5 + bh, iw * 0.62, lh, false);
    drawCap(K, m + iw * 0.64, m * 2.5 + bh + lh * 0.18, iw * 0.36, lh * 0.5, 'cap');
  }
}

// ---------------------------------------------------------------------------------------------------------
// 3D figure stage lazy bridge (loads js/figure-stage.js only on first figure view; falls back to 2D above
// whenever WebGL is unavailable, ?nogl=1 is set, or opts.mode === '2d').
// ---------------------------------------------------------------------------------------------------------
let _stageMod = null, _stageModPromise = null, _stageDisabled = false;
function use3DStage(opts) {
  if (_stageDisabled || (opts && opts.mode === '2d')) return false;
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  try {
    if (new URLSearchParams(window.location.search).get('nogl') === '1') return false;
  } catch (e) { /* ignore */ }
  return true;
}
function loadStageMod() {
  if (_stageMod) return Promise.resolve(_stageMod);
  if (!_stageModPromise) {
    _stageModPromise = retryImport('./figure-stage.js', import.meta.url)
      .then(m => { _stageMod = m; return m; })
      .catch(e => { console.warn('[kit2d] 3D figure stage unavailable, using 2D fallback:', e && e.message); _stageDisabled = true; return null; });
  }
  return _stageModPromise;
}
function run3DOrFallback(canvas, kind, teamVisual, driverInfo, opts, paint2D) {
  if (!use3DStage(opts)) return run(canvas, paint2D);
  const token = {};
  JOB.set(canvas, token);
  return loadStageMod().then(mod => {
    if (JOB.get(canvas) !== token) return true;
    if (!mod || !mod.isWebGLStageAvailable || !mod.isWebGLStageAvailable()) return run(canvas, paint2D);
    return mod.renderFigure3D(canvas, kind, teamVisual, driverInfo || DRIVER0, opts || {}).then(spots => {
      if (JOB.get(canvas) !== token) return true;
      if (Array.isArray(spots)) {
        SPOTS.set(canvas, spots);
        return true;
      }
      return run(canvas, paint2D);
    }).catch(err => {
      console.warn('[kit2d] 3D render failed, using 2D fallback:', err && err.message);
      if (JOB.get(canvas) !== token) return true;
      return run(canvas, paint2D);
    });
  });
}

// ---------------------------------------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------------------------------------
const DRIVER0 = { id: 'custom', code: '', num: '', helmet: {} };
/**
 * The driver, full length, in the team's race suit with helmet, gloves and boots.
 * teamVisual: see js/livery.js. driverInfo: the driver object (id, last, code, num, team, helmet).
 * opts.view: 'both' (front, back and the podium cap; wants a wide canvas), 'front' (default), 'back', and the close-ups of the
 * front 'torso' (collar to belt) and 'legs' (belt to boots). opts.highlight: a position id.
 */
export function renderDriver(canvas, teamVisual, driverInfo, opts) {
  if (!canvas || !teamVisual) return Promise.resolve(false);
  const view = (opts && opts.view) || 'front';
  const o = Object.assign({}, opts, { view });
  return run3DOrFallback(canvas, 'driver', teamVisual, driverInfo || DRIVER0, o, () => drawDriver(begin(canvas, teamVisual, opts), driverInfo || DRIVER0, view));
}
/**
 * The driver's helmet on this team: opts.view 'all' (front, side, top, rear), or one of 'front' | 'side' | 'top' | 'rear'.
 * Same paint as the 3D helmet. A driver's personal crown (Hamilton: the official Perplexity mark and wordmark) is always on it.
 */
export function renderHelmet(canvas, teamVisual, driverInfo, opts) {
  if (!canvas || !teamVisual) return Promise.resolve(false);
  const view = (opts && opts.view) || 'all';
  const o = Object.assign({}, opts, { view });
  return run3DOrFallback(canvas, 'helmet', teamVisual, driverInfo || DRIVER0, o, () => drawHelmets(begin(canvas, teamVisual, opts), driverInfo || DRIVER0, view));
}
/** Team shirt front and back, jacket, pit crew overalls and helmet, cap front and side, pit wall headset. */
export function renderTeamWear(canvas, teamVisual, opts) {
  if (!canvas || !teamVisual) return Promise.resolve(false);
  return run3DOrFallback(canvas, 'wear', teamVisual, null, opts, () => drawWear(begin(canvas, teamVisual, opts)));
}
/**
 * Garage and paddock. opts.scene (update 11) picks one scene, drawn large: 'garage' (from the pit lane: header, gantry, both side
 * walls, floor, tool cabinets, tyre blankets, the team boards and the partner board), 'pitwall' (stand, canopy, screens, end panels
 * and the pit board), 'paddock' (media backdrop, transporter, hospitality unit) or 'board' (the partner board alone, one spot per
 * place). Without a scene: the combined sheet of the earlier releases (garage with gantry and board, pit wall, backdrop, transporter,
 * hospitality), which does not show the positions added in update 11.
 */
export function renderGarage(canvas, teamVisual, opts) {
  if (!canvas || !teamVisual) return Promise.resolve(false);
  const fn = (opts && opts.scene && SCENES[opts.scene]) || drawGarage;
  return run3DOrFallback(canvas, 'garage', teamVisual, null, opts, () => fn(begin(canvas, teamVisual, opts)));
}
/** Front view of the driver (kept for callers of the first release). */
export function renderSuit(canvas, teamVisual, driverInfo) { return renderDriver(canvas, teamVisual, driverInfo, { view: 'front' }); }
/** Team shirt, cap and the garage (kept for callers of the first release). */
export function renderKit(canvas, teamVisual) {
  if (!canvas || !teamVisual) return Promise.resolve(false);
  return run3DOrFallback(canvas, 'kit', teamVisual, null, null, () => drawKit(begin(canvas, teamVisual, null)));
}
/** Releases the shared 3D figure stage WebGL resources when leaving figure screens. */
export function disposeKitStage() {
  if (_stageMod && _stageMod.disposeFigureStage) _stageMod.disposeFigureStage();
}
/** Where each position sits on the last drawing of this canvas: [{ id, x, y, w, h }] in CSS px (a position can appear more than once). */
export function kitSpots(canvas) { return (SPOTS.get(canvas) || []).slice(); }
/** Colours of the team's race suit and team wear ({ body, side, trim, line }), for UI accents that should match. */
export function kitColors(teamVisual) { return wearOf(teamVisual); }
