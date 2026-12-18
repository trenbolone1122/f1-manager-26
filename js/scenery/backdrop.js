// Everything beyond the barriers that is not a tree: water, distant hills, city blocks and skylines, harbour yachts
// and a few parametrised landmark pieces (observation wheel, LED sphere, three-tower hotel, observation tower,
// geodesic dome). Chosen from theme.setting and keywords in theme.landmarks. Owner: track_builder.
import * as THREE from 'three';
import { Buf, addBox, mulberry, fbm } from './batch.js';
import { canvas, toTex } from './textures.js';
import { STYLE } from './facades.js';
import { addWallBand, streetFront } from './frontages.js';
import { facadeRange, measureWalls } from './elevation.js';
import { buildMountains } from './mountains.js';
import { buildWater } from './water.js';
import { buildGallery, eventPalette } from './event-architecture.js';
import { retainingArcade } from './monaco-retaining.js';

const s01 = t => { t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); };
export function rippleNormal() {
  const S = 256, c = canvas(S), g = c.getContext('2d'), img = g.createImageData(S, S), h = new Float32Array(S * S), r = mulberry(99);
  const waves = []; for (let i = 0; i < 26; i++) waves.push([Math.round((r() - 0.5) * 14), Math.round((r() - 0.5) * 14), r() * 6.28, 0.3 + r() * 0.7]);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { let v = 0; for (const w of waves) v += w[3] * Math.sin((x * w[0] + y * w[1]) / S * 6.2832 + w[2]) / (1 + Math.hypot(w[0], w[1]) * 0.35); h[y * S + x] = v; }
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const dx = h[y * S + (x + 1) % S] - h[y * S + (x + S - 1) % S], dy = h[((y + 1) % S) * S + x] - h[((y + S - 1) % S) * S + x], k = (y * S + x) * 4;
    img.data[k] = 128 + dx * 150; img.data[k + 1] = 128 + dy * 150; img.data[k + 2] = 255; img.data[k + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return toTex(c, { srgb: false, aniso: 4 });
}

const COMPASS = { north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0] };
// Restrained architectural night lighting palettes in linear space (no saturated neon outlines)
const WASH_WARM = [[0.14, 0.085, 0.032], [0.12, 0.082, 0.042], [0.10, 0.078, 0.052]];
const WASH_COOL = [[0.045, 0.072, 0.125], [0.06, 0.08, 0.115], [0.085, 0.078, 0.06]];
const CROWN_COL = [[0.32, 0.22, 0.12], [0.28, 0.24, 0.18], [0.26, 0.19, 0.11], [0.16, 0.22, 0.30]];
const SIGN_MARKS = [
  { text: 'GRAND PALACE', bg: '#0b0a09', fg: '#f4d694', sub: 'HOTEL & CASINO', serif: true },
  { text: 'SOLARIS', bg: '#090b0f', fg: '#f0e9da', sub: 'RESORT TOWER', serif: false },
  { text: 'AURORA', bg: '#080b10', fg: '#dce8f6', sub: 'PLAZA', serif: false },
  { text: 'MERIDIAN', bg: '#0c0a08', fg: '#ecc886', sub: 'GRAND HOTEL', serif: true },
  { text: 'VELA BAY', bg: '#080d12', fg: '#dfeaf4', sub: 'RESIDENCES', serif: false },
  { text: 'OASIS GRAND', bg: '#0d0b08', fg: '#f4cc84', sub: 'SUITES', serif: true },
  { text: 'CRESTVIEW', bg: '#0a0b0e', fg: '#ede7da', sub: 'CENTRE', serif: false },
  { text: 'VERDANT', bg: '#080d0c', fg: '#e5d6b0', sub: 'TOWER', serif: true },
];

function bufToGeo(b) {
  if (!b || !b.idx.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(b.nor, 3));
  if (b.col) g.setAttribute('color', new THREE.Float32BufferAttribute(b.col, 3));
  if (b.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
  g.setIndex(b.idx);
  return g;
}

function makeFacadeWashTex() {
  const S = 128, cv = canvas(S, S), g = cv.getContext('2d'), img = g.createImageData(S, S), d = img.data;
  for (let y = 0; y < S; y++) {
    // v = 0 at bottom of canvas (y = S - 1), v = 1 at top (y = 0)
    const v = 1 - y / (S - 1);
    const vFade = s01(v / 0.14) * Math.pow(1 - v, 2.35);
    for (let x = 0; x < S; x++) {
      const u = x / (S - 1);
      // Smooth bell going to exact 0 at u = 0 and u = 1 (zero hard quad edges)
      const hBell = Math.pow(Math.sin(Math.PI * u), 2.6);
      const flute = 0.88 + 0.12 * Math.cos(u * Math.PI * 6);
      const k = Math.max(0, Math.min(255, Math.round(vFade * hBell * flute * 255)));
      const p = (y * S + x) * 4;
      d[p] = k; d[p + 1] = k; d[p + 2] = k; d[p + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  const tex = toTex(cv, { repeat: false, srgb: false, aniso: 2 });
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

function makeCrownTex() {
  // Architectural backlit frosted-glass lantern panel with structural mullions (never a flat blank white rectangle)
  const W = 256, H = 128, cv = canvas(W, H), g = cv.getContext('2d');
  const gr = g.createLinearGradient(0, 0, 0, H);
  gr.addColorStop(0, '#4c463d'); gr.addColorStop(0.16, '#b8ae9c'); gr.addColorStop(0.55, '#ece4d4');
  gr.addColorStop(0.88, '#c8bca6'); gr.addColorStop(1, '#585046');
  g.fillStyle = gr; g.fillRect(0, 0, W, H);
  // Subtle bay-to-bay interior luminance variation
  const cols = 8, bw = W / cols;
  for (let i = 0; i < cols; i++) {
    const shade = (i % 3 === 1) ? 'rgba(0,0,0,0.16)' : (i % 2 === 0 ? 'rgba(255,250,238,0.08)' : 'rgba(0,0,0,0.06)');
    g.fillStyle = shade; g.fillRect(i * bw, 0, bw, H);
    // Dark structural vertical glazing mullion
    g.fillStyle = '#181a1f'; g.fillRect(i * bw, 0, 4, H);
    g.fillStyle = 'rgba(24,26,31,0.55)'; g.fillRect(i * bw + bw * 0.5 - 1, 0, 2, H);
  }
  // Top and bottom deep recess shadow + mid horizontal transom
  g.fillStyle = '#15171c'; g.fillRect(0, 0, W, 11); g.fillRect(0, H - 10, W, 10);
  g.fillStyle = 'rgba(20,22,28,0.68)'; g.fillRect(0, H * 0.48, W, 4);
  const tex = toTex(cv, { repeat: true, srgb: true, aniso: 4 });
  tex.wrapS = THREE.RepeatWrapping; tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

function makeNightSignAtlas() {
  const W = 1024, H = 512, cols = 2, rows = 4, cw = W / cols, ch = H / rows;
  const cv = canvas(W, H), g = cv.getContext('2d');
  g.fillStyle = '#090a0d'; g.fillRect(0, 0, W, H);
  for (let i = 0; i < SIGN_MARKS.length; i++) {
    const m = SIGN_MARKS[i], cx = (i % cols) * cw, cy = Math.floor(i / cols) * ch;
    const gr = g.createLinearGradient(cx, cy, cx, cy + ch);
    gr.addColorStop(0, m.bg); gr.addColorStop(1, '#06070a');
    g.fillStyle = gr; g.fillRect(cx + 3, cy + 3, cw - 6, ch - 6);
    g.strokeStyle = 'rgba(232,208,162,0.18)'; g.lineWidth = 2;
    g.strokeRect(cx + 10, cy + 10, cw - 20, ch - 20);
    g.save();
    g.shadowColor = m.fg; g.shadowBlur = 8;
    g.fillStyle = m.fg; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = `${m.serif ? '600 48px Georgia, serif' : '700 46px system-ui, sans-serif'}`;
    g.fillText(m.text, cx + cw * 0.5, cy + ch * 0.43);
    g.shadowBlur = 3;
    g.fillStyle = 'rgba(230,220,202,0.72)';
    g.font = '600 18px system-ui, sans-serif';
    g.fillText(m.sub, cx + cw * 0.5, cy + ch * 0.75);
    g.restore();
  }
  const tex = toTex(cv, { aniso: 4 });
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

// ctx: { path, scn, terrain, batch, plan, quality, group, aniso }
// batch keys used: 'bld_<style>' and 'bldtop' { uv, color }, 'prop' { color }, 'emis' { color }
export function buildBackdrop(ctx) {
  const { path, scn, terrain, batch, plan, quality, group } = ctx;
  const rand = mulberry(scn.seed * 7 + 5), t = {}, pr = {};
  const own = [], dyn = [];
  const marks = scn.landmarks.map(s => s.toLowerCase());
  const has = re => marks.some(m => re.test(m));
  const nk = scn.night ? 0.3 : 1;
  const blockers = [];                  // { x, z, r } circles reserved by landmarks and buildings
  const cell = new Map(), CG = 64;
  const reg = (b) => { const k = Math.floor(b.x / CG) + '|' + Math.floor(b.z / CG); let a = cell.get(k); if (!a) cell.set(k, a = []); a.push(b); blockers.push(b); };
  const rsv = ctx.reserve || null;        // footprints claimed by the circuit's place module: nothing generic is built there
  const hit = (x, z, r) => {
    if (rsv && rsv.hit(x, z, r)) return true;
    const cx = Math.floor(x / CG), cz = Math.floor(z / CG), R = Math.ceil((r + 60) / CG);
    for (let i = cx - R; i <= cx + R; i++) for (let j = cz - R; j <= cz + R; j++) { const a = cell.get(i + '|' + j); if (!a) continue; for (const b of a) { const d = r + b.r; if ((b.x - x) * (b.x - x) + (b.z - z) * (b.z - z) < d * d) return true; } }
    return false;
  };
  for (const s of plan.stands) { const n = Math.ceil(s.len / 14); for (let i = 0; i <= n; i++) { const al = (i / n - 0.5) * s.len; reg({ x: s.x + s.tx * al + s.bx * s.depth * 0.5, z: s.z + s.tz * al + s.bz * s.depth * 0.5, r: s.depth * 0.6 + 3, stand: s }); } }
  // pit building and paddock
  if (path.pit.zoneLen > 0 && plan.pitBuilding) {
    const pb = plan.pitBuilding;
    for (let o = pb.o0 - 20; o <= pb.o1 + 20; o += 12) { const s = path.wrap(path.pit.entryS + o), i = Math.round(s / path.ds) % path.n, p = path.toWorld(s, path.pit.sign * (path.lay.wall[path.pit.sign > 0 ? 0 : 1][i] + 14), pr); reg({ x: p.x, z: p.z, r: 24 }); }
  }
  // clear of the track corridor (centre plus ring samples), dry, and not on something else
  const clear = (x, z, r, margin = 3) => {
    terrain.sample(x, z, t); if (t.dist < r * 0.5 + margin) return false;
    if (scn.water && scn.water(x, z, t.dist) > 0.05) return false;
    for (let a = 0; a < 8; a++) { terrain.sample(x + Math.cos(a * 0.785) * r, z + Math.sin(a * 0.785) * r, t); if (t.dist < margin) return false; }
    return !hit(x, z, r);
  };
  const groundY = (x, z, r) => { let y = Infinity; for (let a = 0; a < 5; a++) { const q = a === 4 ? 0 : r; terrain.sample(x + Math.cos(a * 1.571) * q, z + Math.sin(a * 1.571) * q, t); if (t.y < y) y = t.y; } return y; };
  // find a free spot beside the track near s on the given side (sg +1 left), `off` metres behind the wall
  const spot = (s0, sg0, off, r) => {
    for (let k = 0; k < path.length / 30; k++) {
      for (const sg of [sg0, -sg0]) {
        const s = path.wrap(s0 + (k % 2 ? -1 : 1) * Math.ceil(k / 2) * 30), i = Math.round(s / path.ds) % path.n;
        if (path.bridgeMask[i]) continue;
        const p = path.toWorld(s, sg * (path.lay.wall[sg > 0 ? 0 : 1][i] + off + r), pr);
        if (clear(p.x, p.z, r, 8)) return { x: p.x, z: p.z, y: groundY(p.x, p.z, r * 0.7), h: path.hh[i], s, sg };
      }
    }
    return null;
  };
  const prop = (x, z) => batch.get('prop', x, z), emis = (x, z) => batch.get('emis', x, z);
  const dark = (c, k = nk) => [c[0] * k, c[1] * k, c[2] * k];
  // Night architectural lighting buffers (all fogged & tone-mapped except distant aviation beacons on 'emis')
  const nightGlow = scn.night ? new Buf({ color: true, uv: true }) : null;
  const nightWash = scn.night ? new Buf({ color: true, uv: true }) : null;
  const nightSigns = scn.night ? new Buf({ color: true, uv: true }) : null;
  // Shared non-shadow-casting architectural detail buffers (600 m chunks for frustum culling, 1 shared material, 0 shadow tris)
  const detailMap = new Map();
  const detailChunk = batch.chunk * 2;
  const dbuf = (x, z) => {
    const k = Math.floor(x / detailChunk) + ',' + Math.floor(z / detailChunk);
    let b = detailMap.get(k);
    if (!b) { b = new Buf({ color: true }); detailMap.set(k, b); }
    return b;
  };
  // Soft scalloped upward facade wash along one vertical building face (uses smooth feathered bell texture, zero hard edges)
  function addWashFace(cx, y0, cz, halfD, halfW, washH, h, axis, dir, col, maxCones = 3) {
    if (!nightWash || washH < 2.2) return;
    const spanFull = (axis === 'x' ? halfW : halfD) * 2;
    const margin = Math.min(1.0, spanFull * 0.12), span = spanFull - margin * 2;
    if (span < 3) return;
    const sn = Math.sin(h), cs = Math.cos(h);
    const P = (lx, ly, lz) => [cx + lx * cs + lz * sn, y0 + ly, cz - lx * sn + lz * cs];
    const N = axis === 'x' ? [dir * cs, 0, -dir * sn] : [dir * sn, 0, dir * cs];
    const n = Math.max(1, Math.min(maxCones, Math.round(span / 10))), step = span / n;
    const off = (axis === 'x' ? halfD : halfW) + 0.09;
    const pt = (u, ly) => axis === 'x' ? P(dir * off, ly, u) : P(u, ly, dir * off);
    const V = (u, ly, tu, tv) => { const p = pt(u, ly); return nightWash.v(p[0], p[1], p[2], N[0], N[1], N[2], tu, tv, col[0], col[1], col[2]); };
    for (let i = 0; i < n; i++) {
      const u0 = -span * 0.5 + i * step, u1 = u0 + step;
      const a = V(u0, 0.25, 0, 0), b = V(u1, 0.25, 1, 0), c = V(u1, washH, 1, 1), d = V(u0, washH, 0, 1);
      nightWash.quad(a, b, c, d);
    }
  }
  // Brand-free illuminated architectural sign panel mounted cleanly on one face (never wrapping corners)
  function addSignPanel(cx, cy, cz, halfD, wSign, hSign, h, dirX, markIdx) {
    if (!nightSigns) return;
    const sn = Math.sin(h), cs = Math.cos(h), lx = dirX * (halfD + 0.18);
    const px = cx + lx * cs, pz = cz - lx * sn;
    // Slim dark metal cabinet frame behind the illuminated sign face
    addBox(prop(px, pz), cx + dirX * (halfD + 0.08) * cs, cy, cz - dirX * (halfD + 0.08) * sn, 0.10, hSign * 0.5 + 0.12, wSign * 0.5 + 0.14, h, { color: [0.035, 0.04, 0.046] });
    const cols = 2, rows = 4, ci = markIdx % cols, ri = Math.floor(markIdx / cols) % rows;
    const u0 = ci / cols + 0.004, u1 = (ci + 1) / cols - 0.004, v1 = 1 - ri / rows - 0.008, v0 = 1 - (ri + 1) / rows + 0.008;
    // Viewer looking at normal dirX*e_x sees +left = +dirX*e_z, +right = -dirX*e_z
    const P = (dz, dy) => [px + dz * sn, cy + dy, pz + dz * cs];
    const N = [dirX * cs, 0, -dirX * sn], hw = wSign * 0.5, hh = hSign * 0.5;
    const pBL = P(dirX * hw, -hh), pBR = P(-dirX * hw, -hh), pTR = P(-dirX * hw, hh), pTL = P(dirX * hw, hh);
    const k = 0.76;
    const a = nightSigns.v(pBL[0], pBL[1], pBL[2], N[0], N[1], N[2], u0, v0, k, k, k);
    const b = nightSigns.v(pBR[0], pBR[1], pBR[2], N[0], N[1], N[2], u1, v0, k, k, k);
    const c = nightSigns.v(pTR[0], pTR[1], pTR[2], N[0], N[1], N[2], u1, v1, k, k, k);
    const d = nightSigns.v(pTL[0], pTL[1], pTL[2], N[0], N[1], N[2], u0, v1, k, k, k);
    nightSigns.quad(a, b, c, d);
  }
  const stats = { buildings: 0, landmarks: [], yachts: 0, streetBlocks: 0, balconyGroups: 0 };
  const palette = eventPalette(scn.id);
  // facade styles: one batch per style, in double-size chunks (far fewer draw calls, the boxes are cheap)
  const FAC = scn.facades, used = new Set(), _c = new THREE.Color();
  const region = scn.id === 'las-vegas' ? 'strip'
    : scn.id === 'monaco' ? 'riviera'
    : scn.id === 'baku' ? 'oldtown'
    : scn.id === 'miami' ? 'pastel'
    : scn.id === 'marina-bay' ? 'tropic'
    : scn.id === 'madring' ? 'castile'
    : (scn.id === 'jeddah' || scn.id === 'yas-marina' || scn.id === 'sakhir' || scn.id === 'lusail') ? 'gulf'
    : 'plain';
  // Realistic Strip resort architecture tones (replaces overly saturated toy-block tones in Las Vegas)
  const STRIP_TONES = {
    hotel: ['#e4d8c2', '#d7be8f', '#cbb494', '#c18e6b', '#d9d4c8', '#a89984', '#c9a678', '#8f8478'],
    glass: ['#8fa8b8', '#688a8c', '#b49a74', '#728296', '#9aa6b0'],
  };
  function lin(hex) { _c.set(hex); return [_c.r, _c.g, _c.b]; }
  const soft = c => { const l = 0.3 * c[0] + 0.55 * c[1] + 0.15 * c[2]; return c.map((v, q) => (v * 0.48 + l * 0.52) * [1.14, 1.06, 0.96][q]); };
  const toneCache = {}, tonesOf = st => toneCache[st] || (toneCache[st] = (
    (region === 'strip' && STRIP_TONES[st]) ? STRIP_TONES[st] : (FAC.tones[st] || ['#d8d4cc', '#c4c8cc'])
  ).map(lin).map(c => st === 'glass' && !FAC.night ? soft(c) : c));
  const FLAT = lin(FAC.flat || '#8c8c8a');
  const BC = batch.chunk * 2, snap = v => Math.floor(v / BC) * BC + batch.chunk * 0.5;
  const bbuf = (st, x, z) => { used.add(st); return batch.get('bld_' + st, snap(x), snap(z)); };
  // rectangle helpers: w along heading h, dp across it
  const rectPts = (x, z, w, dp, h, f) => {
    const sn = Math.sin(h), cs = Math.cos(h), na = Math.max(2, Math.ceil(w / 9));
    for (let a = 0; a <= na; a++) for (let b = -1; b <= 1; b++) { const lz = (a / na - 0.5) * w, lx = b * dp * 0.5; if (f(x + lx * cs + lz * sn, z - lx * sn + lz * cs) === false) return false; }
    return true;
  };
  const rectGroundSpan = (x, z, w, dp, h) => {
    let minY = Infinity, maxY = -Infinity;
    rectPts(x, z, w, dp, h, (px, pz) => {
      terrain.sample(px, pz, t);
      if (t.y < minY) minY = t.y;
      if (t.y > maxY) maxY = t.y;
    });
    if (!Number.isFinite(minY)) return { minY: 0, maxY: 0 };
    return { minY, maxY };
  };
  const circlesOf = (x, z, w, dp, h, f) => {
    const sn = Math.sin(h), cs = Math.cos(h), long = Math.max(w, dp), short = Math.min(w, dp), n = Math.max(1, Math.round(long / short)), along = w >= dp;
    for (let q = 0; q < n; q++) { const o = n === 1 ? 0 : (q / (n - 1) - 0.5) * (long - short), lx = along ? 0 : o, lz = along ? o : 0; if (f(x + lx * cs + lz * sn, z - lx * sn + lz * cs, short * 0.56) === false) return false; }
    return true;
  };
  const regRect = (x, z, w, dp, h) => circlesOf(x, z, w, dp, h, (cx, cz, r) => { reg({ x: cx, z: cz, r }); });
  const clearRect = (x, z, w, dp, h, margin) =>
    rectPts(x, z, w, dp, h, (px, pz) => { terrain.sample(px, pz, t); return !(t.dist < margin || (scn.water && scn.water(px, pz, t.dist) > 0.05)); }) &&
    circlesOf(x, z, w, dp, h, (cx, cz, r) => !hit(cx, cz, r * 0.94));
  const props = scn.propLayout?.extraSolids || [];
  const occupiedByProps = (x, z, w, d, h) => {
    const sn = Math.sin(h), cs = Math.cos(h);
    for (const obj of props) {
      if (!obj.pos) continue;
      const dx = obj.pos[0] - x, dz = obj.pos[2] - z;
      if (Math.abs(dx) > 64 || Math.abs(dz) > 64) continue;
      const rad = obj.half ? Math.hypot(obj.half[0], obj.half[2]) : (obj.r || 0.5);
      if (Math.abs(dx * sn + dz * cs) < w / 2 + rad && Math.abs(dx * cs - dz * sn) < d / 2 + rad) return true;
    }
    return false;
  };
  const clearStreet = (x, z, w, d, h) => {
    if (!rsv?.trackGap) return clearRect(x, z, w, d, h, 2.5);
    if (!circlesOf(x, z, w, d, h, (px, pz, r) => !hit(px, pz, r))) return false;
    if (occupiedByProps(x, z, w, d, h)) return false;
    return rectPts(x, z, w, d, h, (px, pz) => {
      const distance = rsv.trackGap(px, pz);
      return distance > 3 && !(scn.water && scn.water(px, pz, distance) > 0.05);
    });
  };

  // ------------------------------------------------------------------ landmark pieces
  const corner = f => path.cornersGeo.length ? path.cornersGeo[Math.floor(path.cornersGeo.length * f) % path.cornersGeo.length] : { sApex: path.length * f, sign: 1 };
  const standSide = -path.pit.sign || 1;
  function wheel(R, name) {
    const sp = spot(path.length - 170, standSide, 62, R * 0.55) || spot(path.length * 0.5, standSide, 40, R * 0.55); if (!sp) return;
    reg({ x: sp.x, z: sp.z, r: R * 0.6 });
    const g = new THREE.Group(); g.position.set(sp.x, sp.y + R + 6, sp.z); g.rotation.y = sp.h;      // wheel plane faces the track
    const lit = scn.night, rimC = lit ? new THREE.Color(0.5, 0.75, 1.0) : new THREE.Color(0.86, 0.87, 0.9);
    const mat = lit ? new THREE.MeshBasicMaterial({ color: rimC, toneMapped: false }) : new THREE.MeshStandardMaterial({ color: rimC, roughness: 0.5, metalness: 0.4 });
    const spin = new THREE.Group(); g.add(spin);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(R, R * 0.012 + 0.25, 6, 56), mat); spin.add(rim);
    const rim2 = new THREE.Mesh(new THREE.TorusGeometry(R * 0.93, 0.2, 5, 48), mat); spin.add(rim2);
    const spokes = [], N = 24, pos = [];
    for (let i = 0; i < N; i++) { const a = i / N * 6.2832; pos.push(0, 0, 0, Math.cos(a) * R, Math.sin(a) * R, 0); }
    const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const lm = new THREE.LineBasicMaterial({ color: lit ? 0x6f8fb8 : 0xb9bcc4, toneMapped: !lit }); spin.add(new THREE.LineSegments(lg, lm));
    const cabG = new THREE.BoxGeometry(R * 0.07, R * 0.07, R * 0.09), cabM = new THREE.MeshStandardMaterial({ color: 0xf2f2f2, roughness: 0.4, emissive: lit ? 0xffe2b0 : 0x000000, emissiveIntensity: lit ? 0.9 : 0 });
    const cabs = new THREE.InstancedMesh(cabG, cabM, N), m4 = new THREE.Matrix4();
    for (let i = 0; i < N; i++) { const a = i / N * 6.2832; m4.makeTranslation(Math.cos(a) * R * 1.035, Math.sin(a) * R * 1.035, 0); cabs.setMatrixAt(i, m4); }
    spin.add(cabs);
    // A-frame legs
    const legM = new THREE.MeshStandardMaterial({ color: lit ? 0x8a8f9c : 0xe6e7ea, roughness: 0.6 });
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(R * 0.012 + 0.2, R * 0.016 + 0.3, 1, 6), legM);
      const a = new THREE.Vector3(0, 0, sz * R * 0.05), b = new THREE.Vector3(sx * R * 0.42, -R - 6, sz * R * 0.16), mid = a.clone().add(b).multiplyScalar(0.5);
      leg.position.copy(mid); leg.scale.y = a.distanceTo(b); leg.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize()); g.add(leg);
      own.push(leg.geometry);
    }
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(R * 0.035, R * 0.035, R * 0.14, 12), legM); hub.rotation.x = Math.PI / 2; g.add(hub);
    g.traverse(o => { o.castShadow = false; }); g.name = 'landmark:' + name;
    group.add(g); own.push(rim.geometry, rim2.geometry, lg, cabG, hub.geometry, mat, lm, cabM, legM);
    dyn.push(dt => { spin.rotation.z += dt * 0.035; });
    stats.landmarks.push(name);
  }
  function sphere(R) {
    const c0 = corner(0.3), sp = spot(c0.sApex, -c0.sign, 60, R * 0.9); if (!sp) return;
    reg({ x: sp.x, z: sp.z, r: R });
    const S = 256, cv = canvas(S * 2, S), g2 = cv.getContext('2d'), r = mulberry(31);
    const gr = g2.createLinearGradient(0, 0, 0, S); gr.addColorStop(0, '#2b6cff'); gr.addColorStop(0.45, '#b03cff'); gr.addColorStop(0.75, '#ff4f6a'); gr.addColorStop(1, '#ff9a2e');
    g2.fillStyle = gr; g2.fillRect(0, 0, S * 2, S);
    for (let i = 0; i < 40; i++) { const x = r() * S * 2, y = r() * S, rr = 20 + r() * 70, rg = g2.createRadialGradient(x, y, 0, x, y, rr); rg.addColorStop(0, `hsla(${r() * 360 | 0},95%,62%,0.55)`); rg.addColorStop(1, 'hsla(0,0%,0%,0)'); g2.fillStyle = rg; g2.fillRect(x - rr, y - rr, rr * 2, rr * 2); if (x < rr) { g2.translate(S * 2, 0); g2.fillRect(x - rr, y - rr, rr * 2, rr * 2); g2.translate(-S * 2, 0); } }
    g2.fillStyle = 'rgba(0,0,0,0.22)'; for (let y = 0; y < S; y += 4) g2.fillRect(0, y, S * 2, 1); for (let x = 0; x < S * 2; x += 4) g2.fillRect(x, 0, 1, S);      // LED pixel grid
    const tex = toTex(cv, { aniso: 4 }); tex.wrapT = THREE.ClampToEdgeWrapping;
    const mat = scn.night ? new THREE.MeshBasicMaterial({ map: tex, toneMapped: false, fog: true }) : new THREE.MeshStandardMaterial({ map: tex, roughness: 0.35, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.35 });
    const geo = new THREE.SphereGeometry(R, 40, 24, 0, 6.2832, 0, Math.PI * 0.62), m = new THREE.Mesh(geo, mat);
    m.position.set(sp.x, sp.y + R * 0.38, sp.z); m.name = 'landmark:sphere'; group.add(m);
    own.push(geo, mat, tex); dyn.push(dt => { tex.offset.x = (tex.offset.x + dt * 0.012) % 1; });
    stats.landmarks.push('sphere');
  }
  function hotelTrio() {
    const c0 = corner(0.62), sp = spot(c0.sApex, -c0.sign, 90, 70); if (!sp) return;
    reg({ x: sp.x, z: sp.z, r: 78 });
    const sn = Math.sin(sp.h), cs = Math.cos(sp.h), H = 190, st = 'glass', S = STYLE[st], bld = bbuf(st, sp.x, sp.z), col = dark([0.5, 0.64, 0.8], scn.night ? 0.4 : 1);
    const v = Math.round(H / S.floor) / S.rows, ux = Math.round(22 / S.bay) / S.cols, uz = Math.round(28 / S.bay) / S.cols, v0 = 1 / S.rows;
    for (let i = -1; i <= 1; i++) {
      const x = sp.x + sn * i * 52, z = sp.z + cs * i * 52, o = (i + 1) * 0.25;
      addBox(bld, x, sp.y + H / 2 - 4, z, 11, H / 2 + 4, 14, sp.h, { color: col, skip: [3], faceUV: { 0: [o, v0, o + uz, v0 + v], 1: [o, v0, o + uz, v0 + v], 4: [o, v0, o + ux, v0 + v], 5: [o, v0, o + ux, v0 + v], 2: [0.01, 0.01, 0.012, 0.012] } });
    }
    addBox(prop(sp.x, sp.z), sp.x, sp.y + H + 3, sp.z, 13, 3, 96, sp.h, { color: dark([0.85, 0.86, 0.88], scn.night ? 0.45 : 1) });
    if (scn.night) {
      // Recessed warm sky-deck lounge bays & rooftop aviation lights (no continuous perimeter neon outline)
      for (let k = -4; k <= 4; k++) {
        const bx = sp.x + sn * k * 18.5, bz = sp.z + cs * k * 18.5;
        addBox(nightGlow, bx, sp.y + H + 2.6, bz, 13.08, 1.05, 5.8, sp.h, { color: [0.34, 0.24, 0.12], skip: [2, 3, 4, 5], faceUV: { 0: [0, 0, 1, 1], 1: [0, 0, 1, 1] } });
      }
      addBox(prop(sp.x, sp.z), sp.x, sp.y + H + 6.3, sp.z, 13.5, 0.45, 96.5, sp.h, { color: [0.06, 0.065, 0.075], skip: [3] });
      for (const ez of [-92, 0, 92]) addBox(emis(sp.x, sp.z), sp.x + sn * ez, sp.y + H + 7.6, sp.z + cs * ez, 0.46, 0.46, 0.46, 0, { color: [1, 0.14, 0.08] });
    }
    stats.landmarks.push('three-tower hotel');
  }
  function tower(H, color) {
    const sp = spot(path.pit.exitS + 260, standSide, 30, 9); if (!sp) return;
    reg({ x: sp.x, z: sp.z, r: 12 });
    const p = prop(sp.x, sp.z), c = dark(color, scn.night ? 0.5 : 1);
    for (const [dx, dz] of [[-3, -3], [3, -3], [3, 3], [-3, 3]]) addBox(p, sp.x + dx, sp.y + H / 2 - 3, sp.z + dz, 0.45, H / 2 + 3, 0.45, 0, { color: c, skip: [3] });
    for (let y = 8; y < H - 4; y += 9) addBox(p, sp.x, sp.y + y, sp.z, 3.4, 0.25, 3.4, 0, { color: c });
    addBox(p, sp.x, sp.y + H / 2, sp.z, 1.3, H / 2, 1.3, 0, { color: dark([0.8, 0.8, 0.82], scn.night ? 0.5 : 1), skip: [3] });
    addBox(p, sp.x, sp.y + H + 1.6, sp.z, 5.2, 1.6, 5.2, 0, { color: dark([0.2, 0.24, 0.3], scn.night ? 0.6 : 1) });
    addBox(p, sp.x, sp.y + H + 3.5, sp.z, 6.2, 0.3, 6.2, 0, { color: c });
    stats.landmarks.push('observation tower');
  }
  function dome(R) {
    const sp = spot(path.length * 0.52, standSide, 70, R); if (!sp) return;
    reg({ x: sp.x, z: sp.z, r: R });
    const geo = new THREE.IcosahedronGeometry(R, 2), wg = new THREE.WireframeGeometry(geo), lm = new THREE.LineBasicMaterial({ color: scn.night ? 0x8fa6c8 : 0xdfe3e8 });
    const l = new THREE.LineSegments(wg, lm); l.position.set(sp.x, sp.y + R * 0.72, sp.z); l.name = 'landmark:dome'; group.add(l);
    addBox(prop(sp.x, sp.z), sp.x, sp.y + R * 0.45, sp.z, R * 0.42, R * 0.45 + 2, R * 0.42, 0.4, { color: dark([0.8, 0.8, 0.78]) });
    geo.dispose(); own.push(wg, lm); stats.landmarks.push('geodesic dome');
  }
  // generic stand-ins for the landmark keywords; a place module builds the real things where they really are
  if (scn.genericLandmarks !== false) {
  if (has(/ferris|observation wheel|high roller|flyer/)) wheel(has(/high roller|flyer/) ? 78 : 52, 'observation wheel');
  if (has(/\bsphere\b/)) sphere(56);
  if (has(/marina bay sands/)) hotelTrio();
  if (has(/observation tower/)) tower(72, has(/red observation/) ? [0.78, 0.1, 0.1] : [0.8, 0.8, 0.82]);
  if (has(/geodesic|biosphere/)) dome(36);
  }

  // ------------------------------------------------------------------ buildings
  // Per-circuit geographic urban profiles: align density, height caps, roofs and horizon skylines to real circuit surroundings.
  const URBAN_PROFILE = {
    'miami':         { cityK: 0.22, minDist: 230, maxH: 13.5, roofProb: 0.72, roofStyle: 'terra', forceLow: { stucco: 0.72, stone: 0.28 }, skyline: 0.44, skylineDir: [0.34, 0.94], skylineDistAdd: 740, skylineSpread: 520, skylineCapH: 140 },
    'silverstone':   { rural: true, cityK: 0.055, minDist: 360, maxH: 9.2, roofProb: 0.98, roofStyle: 'slate', forceLow: { stone: 0.74, stucco: 0.26 }, skyline: 0 },
    'spa':           { rural: true, cityK: 0.050, minDist: 340, maxH: 10.2, roofProb: 0.96, roofStyle: 'slate', forceLow: { stone: 0.72, stucco: 0.28 }, skyline: 0 },
    'red-bull-ring': { rural: true, cityK: 0.055, minDist: 340, maxH: 10.5, roofProb: 0.98, roofStyle: 'alpine', forceLow: { stucco: 0.68, stone: 0.32 }, skyline: 0 },
    'hungaroring':   { rural: true, cityK: 0.075, minDist: 330, maxH: 11.2, roofProb: 0.92, roofStyle: 'terra', forceLow: { stucco: 0.68, stone: 0.32 }, skyline: 0.14, skylineDistAdd: 720, skylineCapH: 52 },
    'cota':          { rural: true, cityK: 0.055, minDist: 350, maxH: 10.8, roofProb: 0.86, roofStyle: 'slate', forceLow: { stone: 0.58, stucco: 0.42 }, skyline: 0.24, skylineDir: [-0.82, -0.57], skylineDistAdd: 760, skylineSpread: 440, skylineCapH: 115 },
    'suzuka':        { village: true, cityK: 0.11, minDist: 310, maxH: 14.5, roofProb: 0.84, roofStyle: 'tile', forceLow: { stucco: 0.64, stone: 0.26, hotel: 0.10 }, skyline: 0.16, skylineDistAdd: 680, skylineCapH: 64 },
    'zandvoort':     { village: true, cityK: 0.15, minDist: 280, maxH: 13.0, roofProb: 0.92, roofStyle: 'dutch', forceLow: { stone: 0.68, stucco: 0.32 }, skyline: 0.12, skylineDistAdd: 640, skylineCapH: 48 },
    'monza':         { village: true, cityK: 0.09, minDist: 320, maxH: 14.2, roofProb: 0.92, roofStyle: 'terra', forceLow: { stucco: 0.65, stone: 0.35 }, skyline: 0.26, skylineDistAdd: 740, skylineCapH: 110 },
    'barcelona':     { village: true, cityK: 0.12, minDist: 310, maxH: 16.0, roofProb: 0.86, roofStyle: 'terra', forceLow: { stucco: 0.62, stone: 0.38 }, skyline: 0.18, skylineDistAdd: 700, skylineCapH: 70 },
    'sepang':        { village: true, cityK: 0.08, minDist: 350, maxH: 15.5, roofProb: 0.74, roofStyle: 'slate', skyline: 0.22, skylineDistAdd: 720, skylineCapH: 120 },
    'sakhir':        { cityK: 0.045, minDist: 430, maxH: 14.0, skyline: 0.36, skylineDir: [0.15, -0.99], skylineDistAdd: 760, skylineSpread: 520, skylineCapH: 145 },
    'lusail':        { cityK: 0.08, minDist: 370, maxH: 20.0, skyline: 0.56, skylineDir: [0.94, 0.34], skylineDistAdd: 640, skylineSpread: 640, skylineCapH: 185 },
    'madring':       { cityK: 0.72, streetSkip: 0.42, streetSetback: 7.5, streetMaxH: 25.0, maxH: 34.0, roofProb: 0.48, roofStyle: 'terra', forceLow: { stone: 0.48, stucco: 0.34, hotel: 0.18 }, cuatroTorres: { dir: [-0.44, -0.90], distAdd: 360 } },
    'monaco':        { roofProb: 0.58, roofStyle: 'terra', streetMaxH: 36.0, maxH: 62.0 },
    'baku':          { roofProb: 0.42, roofStyle: 'slate', streetSetback: 2.2, streetMaxH: 34.0 },
    'jeddah':        { streetSkip: 0.30, streetSetback: 5.0, streetMaxH: 36.0 },
    'las-vegas':     { streetSkip: 0.24, streetSetback: 4.5 },
    'yas-marina':    { skylineDir: [0.68, 0.73], skylineDistAdd: 360, skylineCapH: 185 },
  };
  const prof = URBAN_PROFILE[scn.id] || {};
  const cityK = prof.cityK !== undefined ? prof.cityK : (scn.city !== undefined ? scn.city : scn.skyline >= 1 ? 1 : 0);
  const effSkyline = prof.skyline !== undefined ? prof.skyline : scn.skyline;
  const effRoofProb = prof.roofProb !== undefined ? prof.roofProb : (FAC.roof || 0);
  const cap = (quality === 'low' ? 230 : quality === 'med' ? 620 : 1100);
  const pickStyle = (x, z, tall) => {
    const w = tall ? FAC.tall : (prof.forceLow || FAC.low);
    // districts: neighbours mostly share a style, which also keeps the number of batches per chunk down
    let u = (fbm(x / 420 + 3.3, z / 420 - 1.7, 2, scn.seed + 31) * 2.4 + rand() * 0.2) % 1, last = 'glass';
    for (const k in w) { last = k; if ((u -= w[k]) <= 0) return k; }
    return last;
  };
  const ROOF_PAL = {
    terra:  ['#b5613c', '#c27149', '#9f5234'].map(lin),
    slate:  ['#464c54', '#525860', '#3d434b'].map(lin),
    alpine: ['#58423a', '#684c40', '#443c38'].map(lin),
    tile:   ['#3e454e', '#4c535c', '#363c44'].map(lin),
    dutch:  ['#b25232', '#9a462c', '#bd613a'].map(lin),
  };
  const roofPalette = ROOF_PAL[prof.roofStyle || 'terra'] || ROOF_PAL.terra;
  const AWNING_COLS = ['#8c3028', '#254c3a', '#263a5c', '#a85a2e', '#6c2a3a', '#c9b58e', '#355c6e'].map(lin);
  const RAIL_DARK = [0.14, 0.15, 0.17];
  const METAL_LT = [0.64, 0.66, 0.69];
  const METAL_DK = [0.22, 0.24, 0.28];
  const ROOF_MEM = [0.28, 0.29, 0.30];
  function hipRoof(x, y, z, a, b, h, col, addRidge = false) {
    // eaves rectangle a (local x) by b (local z) half sizes; ridge along the longer side
    const sn = Math.sin(h), cs = Math.cos(h), buf = prop(x, z), rise = Math.min(a, b) * 0.46, la = a >= b ? a - b : 0, lb = b > a ? b - a : 0;
    const Pw = (lx, ly, lz) => [x + lx * cs + lz * sn, y + ly, z - lx * sn + lz * cs];
    const face = (pts, n) => {
      const l = Math.hypot(n[0], n[1], n[2]), N = [(n[0] * cs + n[2] * sn) / l, n[1] / l, (-n[0] * sn + n[2] * cs) / l];
      const id = pts.map(q => { const p = Pw(q[0], q[1], q[2]), k = q[1] > 0 ? 1.08 : 0.82; return buf.v(p[0], p[1], p[2], N[0], N[1], N[2], 0, 0, col[0] * k, col[1] * k, col[2] * k); });
      buf.quad(id[0], id[1], id[2], id[3]);
    };
    face([[a, 0, -b], [a, 0, b], [la, rise, lb], [la, rise, -lb]], [rise, a - la || 1, 0]);
    face([[-a, 0, b], [-a, 0, -b], [-la, rise, -lb], [-la, rise, lb]], [-rise, a - la || 1, 0]);
    face([[a, 0, b], [-a, 0, b], [-la, rise, lb], [la, rise, lb]], [0, b - lb || 1, rise]);
    face([[-a, 0, -b], [a, 0, -b], [la, rise, -lb], [-la, rise, -lb]], [0, b - lb || 1, -rise]);
    if (addRidge) {
      // Ridge cap beam + small terracotta/masonry chimney stack
      const dB = dbuf(x, z);
      addBox(dB, x, y + rise + 0.12, z, Math.max(0.24, la + 0.16), 0.16, Math.max(0.24, lb + 0.16), h, { color: [col[0] * 0.82, col[1] * 0.80, col[2] * 0.78], skip: [3] });
      const chLx = a * 0.32, chLz = b * 0.25;
      const chX = x + chLx * cs + chLz * sn, chZ = z - chLx * sn + chLz * cs;
      const chY = y + rise * 0.65;
      addBox(dB, chX, chY + 0.75, chZ, 0.42, 0.85, 0.42, h, { color: [0.68, 0.58, 0.50], skip: [3] });
      addBox(dB, chX, chY + 1.66, chZ, 0.50, 0.10, 0.50, h, { color: [0.42, 0.36, 0.34], skip: [3] });
    }
  }
  // Emit triangle oriented outward along world normal N (Buf.tri does not auto-flip winding like Buf.quad)
  function triOut(buf, p0, p1, p2, N, i0, i1, i2) {
    const e1x = p1[0] - p0[0], e1y = p1[1] - p0[1], e1z = p1[2] - p0[2];
    const e2x = p2[0] - p0[0], e2y = p2[1] - p0[1], e2z = p2[2] - p0[2];
    const cx = e1y * e2z - e1z * e2y, cy = e1z * e2x - e1x * e2z, cz = e1x * e2y - e1y * e2x;
    if (cx * N[0] + cy * N[1] + cz * N[2] >= 0) buf.tri(i0, i1, i2);
    else buf.tri(i0, i2, i1);
  }
  // Two-slope pitched gable roof with solid masonry triangular pediment end-walls + ridge + chimney (rural/village variety)
  function gableRoof(x, y, z, a, b, h, col, wallCol, addRidge = false) {
    const sn = Math.sin(h), cs = Math.cos(h), buf = prop(x, z);
    const alongZ = b >= a;
    const span = alongZ ? a : b;
    const rise = span * (prof.roofStyle === 'alpine' ? 0.62 : 0.50);
    const Pw = (lx, ly, lz) => [x + lx * cs + lz * sn, y + ly, z - lx * sn + lz * cs];
    const qFace = (pts, n, c) => {
      const l = Math.hypot(n[0], n[1], n[2]), N = [(n[0] * cs + n[2] * sn) / l, n[1] / l, (-n[0] * sn + n[2] * cs) / l];
      const id = pts.map(q => { const p = Pw(q[0], q[1], q[2]), k = q[1] > 0 ? 1.07 : 0.84; return buf.v(p[0], p[1], p[2], N[0], N[1], N[2], 0, 0, c[0] * k, c[1] * k, c[2] * k); });
      buf.quad(id[0], id[1], id[2], id[3]);
    };
    const tFace = (pts, n, c) => {
      const l = Math.hypot(n[0], n[1], n[2]), N = [(n[0] * cs + n[2] * sn) / l, n[1] / l, (-n[0] * sn + n[2] * cs) / l];
      const wp = pts.map(q => Pw(q[0], q[1], q[2]));
      const id = wp.map(p => buf.v(p[0], p[1], p[2], N[0], N[1], N[2], 0, 0, c[0], c[1], c[2]));
      triOut(buf, wp[0], wp[1], wp[2], N, id[0], id[1], id[2]);
    };
    const eA = a * 0.92, eB = b * 0.92;
    if (alongZ) {
      qFace([[a, 0, -b], [a, 0, b], [0, rise, b], [0, rise, -b]], [rise, a, 0], col);
      qFace([[-a, 0, b], [-a, 0, -b], [0, rise, -b], [0, rise, b]], [-rise, a, 0], col);
      tFace([[eA, 0, eB], [-eA, 0, eB], [0, rise - 0.1, eB]], [0, 0, 1], wallCol);
      tFace([[-eA, 0, -eB], [eA, 0, -eB], [0, rise - 0.1, -eB]], [0, 0, -1], wallCol);
    } else {
      qFace([[a, 0, b], [-a, 0, b], [-a, rise, 0], [a, rise, 0]], [0, b, rise], col);
      qFace([[-a, 0, -b], [a, 0, -b], [a, rise, 0], [-a, rise, 0]], [0, b, -rise], col);
      tFace([[eA, 0, -eB], [eA, 0, eB], [eA, rise - 0.1, 0]], [1, 0, 0], wallCol);
      tFace([[-eA, 0, eB], [-eA, 0, -eB], [-eA, rise - 0.1, 0]], [-1, 0, 0], wallCol);
    }
    if (addRidge) {
      const dB = dbuf(x, z);
      addBox(dB, x, y + rise + 0.10, z, alongZ ? 0.22 : a + 0.12, 0.16, alongZ ? b + 0.12 : 0.22, h, { color: [col[0] * 0.80, col[1] * 0.78, col[2] * 0.76], skip: [3] });
      const chLx = alongZ ? a * 0.24 : a * 0.35, chLz = alongZ ? b * 0.35 : b * 0.24;
      const chX = x + chLx * cs + chLz * sn, chZ = z - chLx * sn + chLz * cs;
      addBox(dB, chX, y + rise * 0.72 + 0.75, chZ, 0.40, 0.85, 0.40, h, { color: [0.64, 0.54, 0.46], skip: [3] });
    }
  }
  // Sculpted architectural skyscraper crowns (4 distinct real-world archetypes; destroys flat-top shoebox skylines!)
  function addTowerCrown(cx, topY, cz, td, tw, h, H, style, col, rc, crownType) {
    const sn = Math.sin(h), cs = Math.cos(h), pBuf = prop(cx, cz), dBuf = dbuf(cx, cz);
    const Pw = (lx, ly, lz) => [cx + lx * cs + lz * sn, topY + ly, cz - lx * sn + lz * cs];
    const darkM = scn.night ? [0.06, 0.068, 0.08] : METAL_DK;
    const finC = scn.night ? [0.10, 0.11, 0.13] : (style === 'glass' ? [0.46, 0.52, 0.58] : [col[0] * 0.92 + 0.06, col[1] * 0.92 + 0.06, col[2] * 0.92 + 0.06]);
    const hx = td * 0.5, hz = tw * 0.5;
    if (crownType === 0) {
      // Archetype 0: Diagonal sloped wedge architectural crown (rising 6.5-14 m on one edge)
      const cH = Math.min(15.0, Math.max(5.5, H * 0.11));
      const slopeX = td >= tw;
      const a = hx * 0.98, b = hz * 0.98;
      const faceQ = (pts, n, c) => {
        const l = Math.hypot(n[0], n[1], n[2]), N = [(n[0] * cs + n[2] * sn) / l, n[1] / l, (-n[0] * sn + n[2] * cs) / l];
        const id = pts.map(q => { const p = Pw(q[0], q[1], q[2]); return pBuf.v(p[0], p[1], p[2], N[0], N[1], N[2], 0, 0, c[0], c[1], c[2]); });
        pBuf.quad(id[0], id[1], id[2], id[3]);
      };
      const faceT = (pts, n, c) => {
        const l = Math.hypot(n[0], n[1], n[2]), N = [(n[0] * cs + n[2] * sn) / l, n[1] / l, (-n[0] * sn + n[2] * cs) / l];
        const wp = pts.map(q => Pw(q[0], q[1], q[2]));
        const id = wp.map(p => pBuf.v(p[0], p[1], p[2], N[0], N[1], N[2], 0, 0, c[0], c[1], c[2]));
        triOut(pBuf, wp[0], wp[1], wp[2], N, id[0], id[1], id[2]);
      };
      const glassC = scn.night ? [0.05, 0.065, 0.09] : [0.22, 0.30, 0.38];
      if (slopeX) {
        // High along +a, low along -a
        faceQ([[a, 0, -b], [a, 0, b], [a, cH, b], [a, cH, -b]], [1, 0, 0], finC);
        faceQ([[a, cH, -b], [a, cH, b], [-a, 0.4, b], [-a, 0.4, -b]], [-cH, 2 * a, 0], glassC);
        faceT([[a, 0, b], [-a, 0, b], [a, cH, b]], [0, 0, 1], darkM);
        faceT([[-a, 0, -b], [a, 0, -b], [a, cH, -b]], [0, 0, -1], darkM);
      } else {
        // High along +b, low along -b
        faceQ([[a, 0, b], [-a, 0, b], [-a, cH, b], [a, cH, b]], [0, 0, 1], finC);
        faceQ([[-a, cH, b], [a, cH, b], [a, 0.4, -b], [-a, 0.4, -b]], [0, 2 * b, -cH], glassC);
        faceT([[a, 0, -b], [a, 0, b], [a, cH, b]], [1, 0, 0], darkM);
        faceT([[-a, 0, b], [-a, 0, -b], [-a, cH, b]], [-1, 0, 0], darkM);
      }
      return cH;
    }
    if (crownType === 1) {
      // Archetype 1: Twin rising structural crown fins/blades flanking recessed mechanical core + spire
      const finH = Math.min(12.0, Math.max(4.8, H * 0.085));
      const alongZ = tw >= td;
      const coreH = finH * 0.56;
      addBox(pBuf, cx, topY + coreH * 0.5, cz, hx * 0.72, coreH * 0.5, hz * 0.72, h, { color: darkM, skip: [3] });
      for (const sgn of [-1, 1]) {
        const lx = alongZ ? 0 : sgn * (hx * 0.86), lz = alongZ ? sgn * (hz * 0.86) : 0;
        const [fx, , fz] = Pw(lx, 0, lz);
        addBox(dBuf, fx, topY + finH * 0.5, fz, alongZ ? hx * 0.96 : 0.75, finH * 0.5, alongZ ? 0.75 : hz * 0.96, h, { color: finC, skip: [3] });
      }
      if (H > 68) {
        const spH = Math.min(20, H * 0.14);
        addBox(dBuf, cx, topY + coreH + spH * 0.5, cz, 0.24, spH * 0.5, 0.24, h, { color: scn.night ? [0.12, 0.13, 0.15] : METAL_LT, skip: [3] });
      }
      return finH;
    }
    if (crownType === 2) {
      // Archetype 2: Two-step telescoping tapered lantern capstone + telecom spire
      const h1 = Math.min(6.5, Math.max(3.2, H * 0.05)), h2 = h1 * 0.85;
      addBox(pBuf, cx, topY + h1 * 0.5, cz, hx * 0.74, h1 * 0.5, hz * 0.74, h, { color: finC, skip: [3] });
      addBox(pBuf, cx, topY + h1 + h2 * 0.5, cz, hx * 0.46, h2 * 0.5, hz * 0.46, h, { color: darkM, skip: [3] });
      if (H > 58) {
        const spH = Math.min(24, H * 0.16);
        addBox(dBuf, cx, topY + h1 + h2 + spH * 0.5, cz, 0.26, spH * 0.5, 0.26, h, { color: scn.night ? [0.14, 0.15, 0.17] : METAL_LT, skip: [3] });
      }
      return h1 + h2;
    }
    // Archetype 3: Tall louvered mechanical crown + cantilevered cap slab + stepped lantern penthouse + twin spires
    const pH = Math.min(9.5, Math.max(4.4, H * 0.075));
    const capH = 0.55;
    const pentH = Math.min(4.2, Math.max(2.0, H * 0.032));
    addBox(pBuf, cx, topY + pH * 0.5, cz, hx * 0.84, pH * 0.5, hz * 0.84, h, { color: darkM, skip: [3] });
    addBox(dBuf, cx, topY + pH + capH, cz, hx * 0.98, capH, hz * 0.98, h, { color: finC, skip: [3] });
    addBox(pBuf, cx, topY + pH + capH * 2 + pentH * 0.5, cz, hx * 0.54, pentH * 0.5, hz * 0.54, h, { color: finC, skip: [3] });
    if (H > 52) {
      const mH = Math.min(18, H * 0.13);
      for (const sgn of [-1, 1]) {
        const [mx, , mz] = Pw(0, 0, sgn * hz * 0.34);
        addBox(dBuf, mx, topY + pH + capH * 2 + pentH + mH * 0.5, mz, 0.22, mH * 0.5, 0.22, h, { color: scn.night ? [0.12, 0.13, 0.15] : METAL_LT, skip: [3] });
      }
    }
    return pH + capH * 2 + pentH;
  }
  // Compact 6-sided cylindrical rooftop water tank on stub supports (only ~28 tris)
  function addWaterTank(cx, cy, cz, r, hT, h, col) {
    const dB = dbuf(cx, cz);
    const legH = 0.75;
    addBox(dB, cx, cy + legH * 0.5, cz, r * 0.62, legH * 0.5, 0.14, h, { color: METAL_DK, skip: [2, 3] });
    addBox(dB, cx, cy + legH * 0.5, cz, 0.14, legH * 0.5, r * 0.62, h, { color: METAL_DK, skip: [2, 3] });
    const y0 = cy + legH, y1 = y0 + hT, N = 6;
    const capC = [col[0] * 0.86, col[1] * 0.88, col[2] * 0.90];
    for (let i = 0; i < N; i++) {
      const a0 = (i / N) * 6.2832, a1 = ((i + 1) / N) * 6.2832, am = (a0 + a1) * 0.5;
      const nx = Math.cos(am), nz = Math.sin(am);
      const x0 = cx + Math.cos(a0) * r, z0 = cz + Math.sin(a0) * r;
      const x1 = cx + Math.cos(a1) * r, z1 = cz + Math.sin(a1) * r;
      const v0 = dB.v(x0, y0, z0, nx, 0, nz, 0, 0, col[0] * 0.88, col[1] * 0.88, col[2] * 0.88);
      const v1 = dB.v(x1, y0, z1, nx, 0, nz, 0, 0, col[0] * 0.88, col[1] * 0.88, col[2] * 0.88);
      const v2 = dB.v(x1, y1, z1, nx, 0, nz, 0, 0, col[0] * 1.04, col[1] * 1.04, col[2] * 1.04);
      const v3 = dB.v(x0, y1, z0, nx, 0, nz, 0, 0, col[0] * 1.04, col[1] * 1.04, col[2] * 1.04);
      dB.quad(v0, v1, v2, v3);
      const vt = dB.v(cx, y1 + r * 0.42, cz, nx * 0.4, 0.9, nz * 0.4, 0, 0, capC[0], capC[1], capC[2]);
      const vc0 = dB.v(x0, y1, z0, nx * 0.4, 0.9, nz * 0.4, 0, 0, capC[0] * 0.9, capC[1] * 0.9, capC[2] * 0.9);
      const vc1 = dB.v(x1, y1, z1, nx * 0.4, 0.9, nz * 0.4, 0, 0, capC[0] * 0.9, capC[1] * 0.9, capC[2] * 0.9);
      triOut(dB, [x0, y1, z0], [x1, y1, z1], [cx, y1 + r * 0.42, cz], [nx * 0.4, 0.9, nz * 0.4], vc0, vc1, vt);
    }
  }
  const semiUrban = cityK > 0 && cityK < 0.5;
  const nearRange = quality === 'high' ? 125 : quality === 'med' ? 88 : 0;
  const midRange = quality === 'high' ? (semiUrban ? 390 : 210) : quality === 'med' ? (semiUrban ? 310 : 140) : 0;
  const tProbeA = {}, tProbeB = {};
  let prevToneIdx = -1, prevFloors = -1;
  // w = length along heading h, dp = depth across it, H = height, y = ground level
  function building(x, z, w, dp, H, h, y, opts = {}) {
    const tall = H > FAC.tallAt, style = opts.style || pickStyle(x, z, tall), S = STYLE[style];
    const nw = Math.max(2, Math.floor(w / S.bay)), nd = Math.max(2, Math.floor(dp / S.bay));
    let floors = Math.max(prof.rural ? 1 : 2, Math.round(H / S.floor));
    // Break clone-like uniform wall heights between adjacent street-front buildings
    if (opts.street && floors === prevFloors) floors = Math.max(2, floors + (rand() < 0.5 && floors > 3 ? -1 : 1));
    prevFloors = floors;
    w = nw * S.bay; dp = nd * S.bay; H = floors * S.floor;
    const tones = tonesOf(style);
    let toneIdx = Math.floor(rand() * tones.length);
    if (tones.length > 1 && toneIdx === prevToneIdx) toneIdx = (toneIdx + 1 + Math.floor(rand() * (tones.length - 1))) % tones.length;
    prevToneIdx = toneIdx;
    const dTrack = opts.dist !== undefined ? opts.dist : (opts.street ? 14 : 200);
    const isNear = !opts.distant && dTrack <= nearRange;
    const isMid = !opts.distant && dTrack <= midRange;
    const isSilDetail = isNear || (semiUrban && isMid);
    const tone = tones[toneIdx], nt = FAC.night || [0.26, 0.2];
    const baseK = 0.86 + rand() * 0.2;
    // Under brightened trackside night floodlights, keep upper/distant shells dark so lit windows punch cleanly,
    // while lower trackside storeys (within ~14-90 m floodlight island) preserve legible masonry/podium albedo.
    const nightFarK = (nt[0] + nt[1] * rand()) * 0.44;
    const floodProx = scn.night ? (1 - s01((dTrack - 14) / 76)) : 0;
    const nightLowerK = Math.min(0.64, nightFarK + floodProx * (0.58 - nightFarK));
    const nightUpperK = Math.min(0.24, nightFarK + floodProx * 0.08);
    const k = baseK * (scn.night ? nightUpperK : 1);
    // Subtle per-building RGB warmth/coolness variation so neighbouring blocks never read identical
    const mr = 0.945 + rand() * 0.11, mg = 0.960 + rand() * 0.08, mb = 0.945 + rand() * 0.11;
    const col = [tone[0] * k * mr, tone[1] * k * mg, tone[2] * k * mb];
    const lowerK = baseK * (scn.night ? nightLowerK : 1);
    const colLower = scn.night ? [tone[0] * lowerK * mr, tone[1] * lowerK * mg, tone[2] * lowerK * mb] : col;
    const dayCol = [Math.min(0.92, tone[0] * mr), Math.min(0.92, tone[1] * mg), Math.min(0.92, tone[2] * mb)];
    const trimCol = [
      Math.min(0.94, dayCol[0] * 0.72 + 0.22),
      Math.min(0.94, dayCol[1] * 0.72 + 0.21),
      Math.min(0.94, dayCol[2] * 0.72 + 0.19),
    ];
    const bld = opts.key ? batch.get(opts.key, x, z) : bbuf(style, x, z);
    const bldDetail = dbuf(x, z);
    const range = facadeRange(path,x,z,dp,w,h);
    const front = range < 190
      ? streetFront(path, x, z, dp, w, h, style, quality, opts.street, range) : null;
    const count = measureWalls(scn,opts.key?'overhead':'city',style,x,y,z,dp,w,H,h,range,front);
    if (opts.street) stats.streetBlocks++;
    if (front?.near && (style === 'hotel' || style === 'stucco')) {
      front.event = palette;
      front.guests = () => { stats.balconyGroups++; return batch.get('crowd', snap(x), snap(z)); };
    }
    const o = [0, 1, 2, 3].map(() => Math.floor(rand() * S.cols) / S.cols);
    const sn = Math.sin(h), cs = Math.cos(h);
    let dirX;
    if (opts.side) {
      dirX = -opts.side;
    } else if (isNear || isSilDetail) {
      terrain.sample(x + 6 * cs, z - 6 * sn, tProbeA);
      terrain.sample(x - 6 * cs, z + 6 * sn, tProbeB);
      dirX = tProbeA.dist <= tProbeB.dist ? 1 : -1;
    } else {
      const toCx = scn.centre[0] - x, toCz = scn.centre[1] - z;
      dirX = (toCx * cs - toCz * sn) >= 0 ? 1 : -1;
    }
    const locW = (lx, ly, lz) => [x + lx * cs + lz * sn, ly, z - lx * sn + lz * cs];

    // Podium + Setback Tower archetype across tall urban/skyline towers (not just Las Vegas Strip)
    const canPodium = !opts.noPlinth && quality !== 'low' && floors >= 10 && nw >= 3 && nd >= 3 && (style === 'glass' || style === 'hotel');
    const hasPodium = canPodium && (region === 'strip' ? (isMid || rand() < 0.55) : rand() < 0.40);
    const podFloors = hasPodium ? (rand() < 0.55 ? 2 : 3) : 0;
    // Asymmetric stepped-terrace / L-wing massing inside exact reserved footprint (eliminates rectangular street-wall shoeboxes!)
    const stepWingP = (region === 'riviera' || region === 'castile' || region === 'oldtown') ? 0.50 : 0.38;
    const canStepWing = !opts.noPlinth && !opts.distant && !hasPodium && !prof.rural && quality !== 'low' && floors >= 4 && floors <= 14 && nw >= 4 && nd >= 3 && rand() < stepWingP;
    const stepWingF = canStepWing ? Math.max(2, Math.round(floors * (0.42 + rand() * 0.22))) : 0;
    const stepWingSide = rand() < 0.5 ? 1 : -1;
    // Multi-tier setbacks on tall towers (including distant skyline silhouettes!)
    const wantsSetback = !canStepWing && floors >= 13 && (quality !== 'low' || tall) && rand() < (opts.distant ? 0.62 : 0.56);
    const crown = wantsSetback ? Math.round(floors * (0.58 + rand() * 0.16)) : 0;
    const crown2 = (crown && quality !== 'low' && floors >= 23 && rand() < 0.52) ? Math.round(floors * (0.80 + rand() * 0.08)) : 0;
    const asymShift = (crown && quality !== 'low' && rand() < 0.45) ? (rand() < 0.5 ? 1 : -1) : 0;

    // Retaining foundation plinth anchored cleanly down past lowest sloped-terrain corner (prevents floating corners on hills like Monaco)
    const slopeDrop = opts.minY !== undefined ? Math.max(0, y - opts.minY) : 0;
    if (!opts.noPlinth) {
      const plH = Math.max(2.6, slopeDrop + 3.4);
      const plCol = [colLower[0] * 0.56, colLower[1] * 0.54, colLower[2] * 0.52];
      if (region === 'riviera' && slopeDrop > 2.6 && dTrack < 98) {
        const arches = retainingArcade(prop(x, z), terrain, {
          x, z, y, hx: dp / 2 + 0.08, hz: w / 2 + 0.08, rot: h, drop: plH, low: quality === 'low',
        });
        stats.retainingArches = (stats.retainingArches || 0) + arches;
      } else {
        addBox(prop(x, z), x, y - plH * 0.5, z, dp / 2 + 0.08, plH * 0.5, w / 2 + 0.08, h, { color: plCol, skip: [2, 3] });
      }
      if (slopeDrop > 1.0) {
        // Stepped stone retaining collar at hillside grade transition
        addBox(bldDetail, x, y - 0.18, z, dp / 2 + 0.24, 0.22, w / 2 + 0.24, h, { color: [0.56, 0.54, 0.50], skip: [3] });
      }
    }

    let yb = y, f = 0, sw = nw, sd = nd;
    let curX = x, curZ = z;
    let podW = w, podD = dp, shaftW = w, shaftD = dp;
    if (hasPodium) {
      // Wider 2-3 storey resort/commercial podium base beneath the tower shaft
      podW = w + S.bay * 0.55;
      podD = dp + S.bay * 0.45;
      const podH = podFloors * S.floor;
      const pStyle = style === 'glass' && rand() < 0.45 ? 'stone' : 'hotel';
      const pBld = bbuf(pStyle, x, z);
      const pS = STYLE[pStyle];
      const pCol = [colLower[0] * 0.96, colLower[1] * 0.92, colLower[2] * 0.87];
      const podRange = facadeRange(path,x,z,podD,podW,h);
      const podPlan = podRange < 190 ? streetFront(path,x,z,podD,podW,h,pStyle,quality,opts.street,podRange) : null;
      const pOff = o.map(v => Math.floor(v*pS.cols)/pS.cols);
      const base = pBld.idx.length, trim = bldDetail.idx.length;
      // The slab footprint is fixed by its neighbours. Scale the bay widths
      // and exact floor pitch to that shell rather than changing the street.
      addWallBand(pBld,bldDetail,podPlan,pStyle,x,yb,z,h,Math.max(2,Math.round(podD/pS.bay)),
        Math.max(2,Math.round(podW/pS.bay)),pOff,0,podFloors,podFloors,pCol,trimCol,podD,podW,podH/podFloors);
      measureWalls(scn,'podium',pStyle,x,yb,z,podD,podW,podH,h,podRange,podPlan)?.(pBld,bldDetail,base,trim,x,z,podD,podW);
      // Podium roof terrace + architectural cornice cap
      addBox(prop(x, z), x, yb + podH + 0.25, z, podD / 2 + 0.28, 0.28, podW / 2 + 0.28, h, { color: scn.night ? [0.22 + floodProx * 0.18, 0.21 + floodProx * 0.17, 0.20 + floodProx * 0.15] : [0.58, 0.55, 0.50], skip: [3] });
      if (isNear) {
        addBox(bldDetail, x, yb + podH + 0.42, z, podD / 2 + 0.42, 0.22, podW / 2 + 0.42, h, { color: trimCol, skip: [3] });
      }
      yb += podH; f = podFloors;
      sw = Math.max(2, Math.round(nw * 0.82));
      sd = Math.max(2, Math.round(nd * 0.82));
      shaftW = sw * S.bay;
      shaftD = sd * S.bay;
    }

    while (f < floors) {
      let nf = f === 0 ? 1 : Math.min(S.rows - 1, floors - f);
      // On floodlit near night buildings, grade lower storeys tightly (floors 0, 1..2, 3..4, 5+) to match 14 m floodlight spill
      if (scn.night && floodProx > 0.16) {
        if (f > 0 && f < 3 && f + nf > 3) nf = 3 - f;
        else if (f >= 3 && f < 5 && f + nf > 5) nf = 5 - f;
      }
      if (stepWingF && f < stepWingF && f + nf > stepWingF) nf = stepWingF - f;
      if (crown && f < crown && f + nf > crown) nf = crown - f;
      if (crown2 && f < crown2 && f + nf > crown2) nf = crown2 - f;
      if (stepWingF && f === stepWingF) {
        // Cap the lower full-footprint terrace deck and step upper wing inward on one side (stays 100% inside footprint!)
        addBox(prop(curX, curZ), curX, yb + 0.18, curZ, sd * S.bay / 2 + 0.18, 0.18, sw * S.bay / 2 + 0.18, h, { color: scn.night ? [0.10, 0.105, 0.12] : ROOF_MEM, skip: [3] });
        if (isNear) addBox(bldDetail, curX, yb + 0.36, curZ, sd * S.bay / 2 + 0.28, 0.22, sw * S.bay / 2 + 0.28, h, { color: trimCol, skip: [3] });
        const oldW = sw * S.bay;
        sw = Math.max(2, Math.round(sw * (0.56 + rand() * 0.12)));
        const newW = sw * S.bay;
        const zShift = stepWingSide * (oldW - newW) * 0.48;
        curX += zShift * sn;
        curZ += zShift * cs;
      }
      if ((crown && f === crown) || (crown2 && f === crown2)) {
        // Set-back architectural ledge + recessed dark metallic mechanical louver collar
        const oldW = sw * S.bay, oldD = sd * S.bay;
        addBox(prop(curX, curZ), curX, yb + 0.24, curZ, oldD / 2 + 0.24, 0.24, oldW / 2 + 0.24, h, { color: scn.night ? [0.09, 0.095, 0.11] : [0.52, 0.53, 0.54], skip: [3] });
        if (isNear) addBox(bldDetail, curX, yb + 0.38, curZ, oldD / 2 + 0.38, 0.18, oldW / 2 + 0.38, h, { color: trimCol, skip: [3] });
        const shrink = (crown2 && f === crown2) ? 0.72 : (0.70 + rand() * 0.08);
        sw = Math.max(2, Math.round(sw * shrink));
        sd = Math.max(2, Math.round(sd * shrink));
        if (asymShift && f === crown) {
          const zShift = asymShift * (oldW - sw * S.bay) * 0.42;
          curX += zShift * sn;
          curZ += zShift * cs;
        }
        // Dark metallic recessed mechanical plant collar at the setback shoulder
        if (quality !== 'low' && (style === 'glass' || style === 'hotel')) {
          addBox(prop(curX, curZ), curX, yb + 1.15, curZ, sd * S.bay / 2 - 0.16, 0.90, sw * S.bay / 2 - 0.16, h, { color: scn.night ? [0.05, 0.055, 0.068] : METAL_DK, skip: [2, 3] });
        }
      }
      // Smooth height-graded night albedo: ground & floors 1-2 catch track floodlight spill; floors 5+ fall into dark night silhouettes
      let segCol = col;
      if (scn.night && floodProx > 0.05) {
        const blend = f === 0 ? 1.0 : f < 3 ? 0.48 : f < 5 ? 0.16 : 0;
        if (blend > 0) {
          segCol = blend === 1.0 ? colLower : [
            col[0] + (colLower[0] - col[0]) * blend,
            col[1] + (colLower[1] - col[1]) * blend,
            col[2] + (colLower[2] - col[2]) * blend,
          ];
        }
      }
      const base = bld.idx.length, trim = bldDetail.idx.length;
      addWallBand(bld, bldDetail, front, style, curX, yb, curZ, h, sd, sw, o, f, nf, floors, segCol, trimCol);
      count?.(bld,bldDetail,base,trim,curX,curZ,sd*S.bay,sw*S.bay);
      yb += nf * S.floor; f += nf;
    }

    const top = y + H, tw = sw * S.bay, td = sd * S.bay;
    const baseW = hasPodium ? podW : w, baseD = hasPodium ? podD : dp;
    const pitched = !scn.night && !tall && H < 28 && (style === 'stucco' || style === 'stone') && rand() < effRoofProb;
    let crownExtraH = 0;
    if (pitched) {
      const rBase = roofPalette[Math.floor(rand() * roofPalette.length)];
      const tk = 0.84 + rand() * 0.32;
      const rCol = [rBase[0] * tk, rBase[1] * tk * (0.92 + rand() * 0.16), rBase[2] * tk];
      addBox(prop(curX, curZ), curX, top + 0.18, curZ, td / 2 + 0.38, 0.18, tw / 2 + 0.38, h, { color: [col[0] * 1.06, col[1] * 1.05, col[2] * 1.03], skip: [3] });
      if (isNear) {
        addBox(bldDetail, curX, top - 0.14, curZ, td / 2 + 0.32, 0.16, tw / 2 + 0.32, h, { color: trimCol, skip: [3] });
      }
      const useGable = (prof.rural || prof.village || region === 'riviera' || region === 'castile') && rand() < 0.52;
      if (useGable) {
        gableRoof(curX, top + 0.36, curZ, td / 2 + 0.72, tw / 2 + 0.72, h, rCol, dayCol, isMid || prof.rural);
      } else {
        hipRoof(curX, top + 0.36, curZ, td / 2 + 0.72, tw / 2 + 0.72, h, rCol, isMid || prof.rural);
      }
    } else {
      const fl = FLAT, rk = 0.85 + rand() * 0.25, rc = scn.night ? [0.09, 0.095, 0.105] : [fl[0] * rk, fl[1] * rk, fl[2] * rk];
      const crownProb = (H >= 48 && opts.distant) ? 0.90 : (opts.distant ? 0.80 : 0.68);
      const wantsSculptCrown = quality !== 'low' && H >= 34 && td >= 10 && tw >= 10 && (style === 'glass' || style === 'hotel' || (style === 'stone' && H >= 44)) && (opts.crownType !== undefined || rand() < crownProb);
      if (isSilDetail) {
        // Recessed flat roof membrane + crisp 4-sided raised parapet wall + projecting cornice below
        const parH = (style === 'glass' ? 1.15 : 0.92) + rand() * 0.32;
        const parT = 0.44;
        const parCol = style === 'glass' ? METAL_DK : trimCol;
        addBox(prop(curX, curZ), curX, top + 0.14, curZ, td / 2 - 0.05, 0.14, tw / 2 - 0.05, h, { color: scn.night ? [0.07, 0.075, 0.085] : ROOF_MEM, skip: [3] });
        addBox(bldDetail, curX, top - 0.08, curZ, td / 2 + 0.34, 0.18, tw / 2 + 0.34, h, { color: parCol, skip: [3] });
        const py = top + parH * 0.5;
        for (const ex of [-1, 1]) {
          const px = curX + ex * (td / 2 - parT * 0.5) * cs, pz = curZ - ex * (td / 2 - parT * 0.5) * sn;
          addBox(bldDetail, px, py, pz, parT * 0.5, parH * 0.5, tw / 2, h, { color: parCol, skip: [3] });
        }
        for (const ez of [-1, 1]) {
          const px = curX + ez * (tw / 2 - parT * 0.5) * sn, pz = curZ + ez * (tw / 2 - parT * 0.5) * cs;
          addBox(bldDetail, px, py, pz, td / 2 - parT, parH * 0.5, parT * 0.5, h, { color: parCol, skip: [3] });
        }
        // Miami Art Deco stepped parapet crown + vertical corner pilasters
        if (region === 'pastel' && style !== 'glass') {
          const pedW = Math.min(tw * 0.46, 10.5), pedH = 1.45 + rand() * 0.85;
          const px = curX + dirX * (td / 2 - parT * 0.45) * cs, pz = curZ - dirX * (td / 2 - parT * 0.45) * sn;
          addBox(bldDetail, px, top + parH + pedH * 0.5, pz, parT * 0.58, pedH * 0.5, pedW * 0.5, h, { color: trimCol, skip: [3] });
          addBox(bldDetail, px, top + parH + pedH + 0.35, pz, parT * 0.55, 0.35, pedW * 0.28, h, { color: [0.92, 0.90, 0.85], skip: [3] });
        }
      } else {
        addBox(prop(curX, curZ), curX, top + 0.42, curZ, td / 2 + 0.25, 0.42, tw / 2 + 0.25, h, { color: rc, skip: [3] });
      }
      if (wantsSculptCrown) {
        const cType = opts.crownType !== undefined ? opts.crownType : Math.floor(rand() * 4);
        crownExtraH = addTowerCrown(curX, top + 0.28, curZ, td, tw, h, H, style, col, rc, cType);
      } else if (isMid && td >= 8 && tw >= 8) {
        const plantY = top + 0.28;
        if (H > 22 && (style === 'glass' || style === 'hotel')) {
          const pW = Math.min(tw * 0.52, 11.5), pD = Math.min(td * 0.48, 9.5), pH = 2.6 + rand() * 1.4;
          const ox = (rand() - 0.5) * td * 0.16, oz = (rand() - 0.5) * tw * 0.16;
          const px = curX + ox * cs + oz * sn, pz = curZ - ox * sn + oz * cs;
          addBox(prop(px, pz), px, plantY + pH * 0.5, pz, pD * 0.5, pH * 0.5, pW * 0.5, h, { color: rc, skip: [3] });
          if (isNear) {
            addBox(bldDetail, px, plantY + pH * 0.58, pz, pD * 0.5 + 0.10, pH * 0.26, pW * 0.5 + 0.10, h, { color: METAL_DK, skip: [2, 3] });
            addBox(bldDetail, px, plantY + pH + 0.14, pz, pD * 0.5 + 0.18, 0.14, pW * 0.5 + 0.18, h, { color: METAL_LT, skip: [3] });
          }
          if (!scn.night && H > 52 && rand() < 0.45) {
            const mastH = H > 95 ? 7.5 : 4.6;
            addBox(bldDetail, px, plantY + pH + mastH * 0.5, pz, 0.16, mastH * 0.5, 0.16, h, { color: METAL_LT, skip: [3] });
          }
        } else {
          const shW = Math.min(tw * 0.28, 4.6), shD = Math.min(td * 0.26, 3.8), shH = 2.1 + rand() * 0.6;
          const ox = -dirX * td * 0.20, oz = (rand() - 0.5) * tw * 0.34;
          const sx = curX + ox * cs + oz * sn, sz = curZ - ox * sn + oz * cs;
          addBox(prop(sx, sz), sx, plantY + shH * 0.5, sz, shD * 0.5, shH * 0.5, shW * 0.5, h, { color: rc, skip: [3] });
          if (isNear) {
            const hvacX = dirX * td * 0.18, hvacZ = -oz * 0.7;
            for (const dOff of [-1.1, 1.1]) {
              const hx = curX + hvacX * cs + (hvacZ + dOff) * sn, hz = curZ - hvacX * sn + (hvacZ + dOff) * cs;
              addBox(bldDetail, hx, plantY + 0.62, hz, 0.95, 0.62, 0.78, h, { color: METAL_LT, skip: [3] });
              addBox(bldDetail, hx, plantY + 1.28, hz, 0.62, 0.06, 0.52, h, { color: METAL_DK, skip: [3] });
            }
            if (H <= 34 && rand() < 0.38 && (region === 'riviera' || region === 'oldtown' || region === 'castile' || region === 'pastel' || region === 'plain')) {
              const tx = curX - dirX * td * 0.18 * cs - oz * 0.85 * sn, tz = curZ + dirX * td * 0.18 * sn - oz * 0.85 * cs;
              addWaterTank(tx, plantY, tz, 1.05 + rand() * 0.35, 1.85 + rand() * 0.5, h, region === 'oldtown' ? [0.68, 0.72, 0.76] : [0.58, 0.48, 0.38]);
            }
          }
        }
      } else if (H > 20 && rand() < 0.55) {
        addBox(prop(curX, curZ), curX + (rand() - 0.5) * td * 0.3, top + 2, curZ + (rand() - 0.5) * tw * 0.3, td * 0.18, 1.6, tw * 0.18, h, { color: rc, skip: [3] });
      }
    }

    // ---------------------------------------------------------------- Near-field 3D Facade Articulation (within ~125 m of track)
    let hasCanopy = false;
    if (isNear) {
      // 1. Ground-floor stringcourse / architectural belt ledge separating storefront/lobby from upper floors
      if (floors >= 3 && !hasPodium) {
        addBox(bldDetail, x, y + S.floor + 0.04, z, baseD / 2 + 0.24, 0.16, baseW / 2 + 0.24, h, { color: trimCol, skip: [3] });
      }
      // 2. Street-facing ground-floor storefront pilasters + 3D angled shopfront awnings (stucco / stone / Miami pastel)
      if ((opts.street || dTrack < 72) && (style === 'stucco' || style === 'stone' || (region === 'pastel' && style !== 'glass')) && baseW >= 10) {
        const faceLx = dirX * (baseD / 2 + 0.10);
        const nPiers = Math.min(5, Math.max(3, Math.floor(baseW / 5.5) + 1));
        for (let pi = 0; pi < nPiers; pi++) {
          const pz = ((pi / (nPiers - 1)) - 0.5) * (baseW - 0.9);
          const [px, , qz] = locW(faceLx, y + S.floor * 0.5, pz);
          addBox(bldDetail, px, y + S.floor * 0.5, qz, 0.20, S.floor * 0.49, 0.28, h, { color: trimCol, skip: [2, 3] });
        }
        // 3D storefront fabric awnings between piers (2-3 crisp awnings per front)
        if (rand() < 0.72) {
          const awnCol = AWNING_COLS[Math.floor(rand() * AWNING_COLS.length)];
          const awnProj = 1.35, awnY = y + S.floor - 0.52;
          const nAwn = Math.min(3, Math.max(1, nPiers - 1));
          const span = (baseW - 1.4) / nAwn;
          for (let ai = 0; ai < nAwn; ai++) {
            const az = ((ai + 0.5) / nAwn - 0.5) * (baseW - 1.4);
            const [ax, , azW] = locW(dirX * (baseD / 2 + awnProj * 0.5), awnY, az);
            addBox(bldDetail, ax, awnY + 0.12, azW, awnProj * 0.5, 0.12, span * 0.42, h, { color: awnCol });
            // Crisp front valance flap along outer awning lip
            const [vx, , vzW] = locW(dirX * (baseD / 2 + awnProj - 0.04), awnY - 0.14, az);
            addBox(bldDetail, vx, awnY - 0.14, vzW, 0.06, 0.16, span * 0.42, h, { color: [awnCol[0] * 0.80, awnCol[1] * 0.80, awnCol[2] * 0.80] });
          }
        }
      }
      // 3. Daytime + Nighttime hotel/office/resort entrance marquee / porte-cochere canopy
      if ((opts.street || dTrack < 75) && (style === 'hotel' || style === 'glass' || hasPodium) && baseW >= 11 && rand() < (hasPodium ? 0.88 : 0.60)) {
        hasCanopy = true;
        const cw = Math.min(baseW * (hasPodium ? 0.48 : 0.36 + rand() * 0.18), hasPodium ? 14.5 : 11.0);
        const proj = hasPodium ? 3.1 : 2.1, cy = y + S.floor - 0.12;
        const lx = dirX * (baseD / 2 + proj * 0.5), cx = x + lx * cs, cz = z - lx * sn;
        const canCol = style === 'glass' ? METAL_DK : (hasPodium ? [0.24, 0.21, 0.18] : [0.22, 0.23, 0.25]);
        const trimCan = hasPodium ? [0.76, 0.66, 0.46] : METAL_LT;
        addBox(prop(cx, cz), cx, cy + 0.16, cz, proj * 0.5, 0.24, cw * 0.5, h, { color: scn.night ? [0.06, 0.065, 0.072] : canCol });
        addBox(bldDetail, cx, cy + 0.38, cz, proj * 0.5 + 0.08, 0.08, cw * 0.5 + 0.08, h, { color: trimCan, skip: [3] });
        if (scn.night && nightGlow) {
          const sUV = [0.06, 0.36, 0.22, 0.64];
          addBox(nightGlow, cx - dirX * 0.12 * cs, cy - 0.10, cz + dirX * 0.12 * sn, proj * 0.38, 0.06, cw * 0.44, h, { color: [0.48, 0.34, 0.16], skip: [2], faceUV: { 0: sUV, 1: sUV, 3: sUV, 4: sUV, 5: sUV } });
        }
        const postLx = dirX * (baseD / 2 + proj - 0.24);
        for (const ez of [-1, 1]) {
          const pz = ez * (cw * 0.44), px = x + postLx * cs + pz * sn, qz = z - postLx * sn + pz * cs;
          addBox(prop(px, qz), px, y + S.floor * 0.5 - 0.15, qz, 0.16, S.floor * 0.5 + 0.15, 0.16, h, { color: scn.night ? [0.06, 0.065, 0.072] : canCol, skip: [2, 3] });
        }
      }
      // 4. 3D Cantilevered Balconies + Slim Handrails on near street-facing fronts (High tier: Riviera, Miami, Castile, Old Town, Hotels)
      const wantsBalcony = quality === 'high' && (opts.street || dTrack < 72) && floors >= 3 && !hasPodium && (
        region === 'riviera' || region === 'pastel' || region === 'castile' ||
        (region === 'oldtown' && style === 'stone') ||
        (style === 'hotel' && floors <= 14)
      );
      // Consume the same placement draw even when the aligned balconies replace these.
      if (wantsBalcony && rand() < (region === 'riviera' || region === 'pastel' ? 0.78 : 0.46) &&
          !(front?.near && (style === 'hotel' || style === 'stucco'))) {
        const bProj = region === 'pastel' ? 1.15 : 0.92;
        const maxBalFloors = Math.min(stepWingF ? stepWingF - 1 : floors - 1, region === 'riviera' ? 4 : 3);
        const nColsB = Math.min(3, Math.max(1, Math.floor(nw / 2)));
        const balW = Math.min(S.bay * 0.88, (w - 1.2) / nColsB * 0.78);
        const railCol = region === 'pastel' ? [0.90, 0.91, 0.92] : RAIL_DARK;
        for (let flIdx = 1; flIdx <= maxBalFloors; flIdx++) {
          const by = y + flIdx * S.floor + 0.06;
          for (let ci = 0; ci < nColsB; ci++) {
            const bz = nColsB === 1 ? 0 : ((ci / (nColsB - 1)) - 0.5) * (w - balW - 1.6);
            const [bx, , bzW] = locW(dirX * (dp / 2 + bProj * 0.5), by, bz);
            addBox(bldDetail, bx, by, bzW, bProj * 0.5, 0.10, balW * 0.5, h, { color: trimCol });
            const [rx, , rzW] = locW(dirX * (dp / 2 + bProj - 0.06), by + 0.96, bz);
            addBox(bldDetail, rx, by + 0.96, rzW, 0.06, 0.05, balW * 0.5, h, { color: railCol });
            addBox(bldDetail, rx, by + 0.48, rzW, 0.04, 0.04, balW * 0.48, h, { color: railCol });
            for (const ez of [-1, 1]) {
              const [px, , pzW] = locW(dirX * (dp / 2 + bProj - 0.06), by + 0.52, bz + ez * (balW * 0.46));
              addBox(bldDetail, px, by + 0.52, pzW, 0.05, 0.46, 0.05, h, { color: railCol, skip: [2, 3] });
            }
          }
        }
      }
      // 5. Miami Art Deco horizontal "eyebrow" window sunshade bands (iconic white wrap ledges)
      if (region === 'pastel' && style !== 'glass' && floors >= 3) {
        for (let flIdx = 1; flIdx <= Math.min(stepWingF ? stepWingF - 1 : floors - 1, 3); flIdx++) {
          const ey = y + flIdx * S.floor + S.floor * 0.72;
          addBox(bldDetail, x, ey, z, shaftD / 2 + 0.48, 0.09, shaftW / 2 + 0.48, h, { color: [0.92, 0.91, 0.88] });
        }
      }
      // 6. Glass Tower architectural brise-soleil brow ledges & corner fins
      if (style === 'glass' && floors >= 6 && !canStepWing && (region === 'tropic' || region === 'gulf' || region === 'oldtown' || region === 'strip' || region === 'castile')) {
        const finCol = region === 'gulf' ? [0.76, 0.74, 0.68] : METAL_LT;
        const finBase = hasPodium ? podFloors * S.floor : 0;
        const finH = (crown ? crown : floors) * S.floor - finBase;
        const finY = y + finBase + finH * 0.5;
        if (finH > 10) {
          for (const [ex, ez] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
            const [fx, , fz] = locW(ex * (shaftD / 2 + 0.14), finY, ez * (shaftW / 2 + 0.14));
            addBox(bldDetail, fx, finY, fz, 0.22, finH * 0.5, 0.22, h, { color: finCol, skip: [2, 3] });
          }
        }
        const stepF = 5;
        const firstLedge = Math.max(stepF, hasPodium ? podFloors + 3 : stepF);
        const maxLedge = Math.min(crown || floors, 18);
        for (let flIdx = firstLedge; flIdx < maxLedge; flIdx += stepF) {
          const ly = y + flIdx * S.floor;
          addBox(bldDetail, x, ly, z, shaftD / 2 + 0.34, 0.18, shaftW / 2 + 0.34, h, { color: finCol, skip: [3] });
        }
      }
    } else if (isSilDetail) {
      if (region === 'pastel' && style !== 'glass' && floors >= 3) {
        const ey = y + Math.min(stepWingF ? stepWingF - 1 : floors - 1, 2) * S.floor + S.floor * 0.72;
        addBox(bldDetail, x, ey, z, shaftD / 2 + 0.54, 0.12, shaftW / 2 + 0.54, h, { color: [0.92, 0.91, 0.88] });
      }
      if (style === 'glass' && floors >= 7 && !canStepWing) {
        const finCol = region === 'gulf' ? [0.76, 0.74, 0.68] : METAL_LT;
        const finBase = hasPodium ? podFloors * S.floor : 0;
        const finH = (crown ? crown : floors) * S.floor - finBase;
        const finY = y + finBase + finH * 0.5;
        if (finH > 12) {
          for (const [ex, ez] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
            const [fx, , fz] = locW(ex * (shaftD / 2 + 0.18), finY, ez * (shaftW / 2 + 0.18));
            addBox(bldDetail, fx, finY, fz, 0.28, finH * 0.5, 0.28, h, { color: finCol, skip: [2, 3] });
          }
        }
      }
    }

    if (scn.night) {
      const cityN = scn.setting === 'city-night';
      // 1. Soft base facade up-lighting / scalloped architectural wall wash (feathered bell texture, zero hard edges)
      if (H > 14 && (opts.street ? rand() < 0.55 : (H > 38 && rand() < 0.24))) {
        const pal = style === 'glass' ? WASH_COOL : WASH_WARM;
        const wc = pal[Math.floor(rand() * pal.length)], wh = Math.min(H * 0.30, 6.5 + rand() * 7.0);
        if (opts.street) {
          addWashFace(x, y, z, baseD / 2, baseW / 2, wh, h, 'x', dirX, wc, 3);
          addWashFace(x, y, z, baseD / 2, baseW / 2, wh * 0.8, h, 'z', 1, wc, 2);
          addWashFace(x, y, z, baseD / 2, baseW / 2, wh * 0.8, h, 'z', -1, wc, 2);
        } else {
          addWashFace(x, y, z, baseD / 2, baseW / 2, wh, h, 'x', 1, wc, 2);
          addWashFace(x, y, z, baseD / 2, baseW / 2, wh, h, 'x', -1, wc, 2);
          addWashFace(x, y, z, baseD / 2, baseW / 2, wh, h, 'z', 1, wc, 2);
          addWashFace(x, y, z, baseD / 2, baseW / 2, wh, h, 'z', -1, wc, 2);
        }
      }
      // 2. Lit architectural entrance canopy on street-facing side if not already created above
      if (!hasCanopy && opts.street && baseW >= 11 && rand() < 0.55) {
        const cw = Math.min(baseW * (0.34 + rand() * 0.2), 11), proj = 1.9, cy = y + S.floor - 0.15;
        const lx = dirX * (baseD / 2 + proj * 0.5), cx = x + lx * cs, cz = z - lx * sn;
        const darkM = [0.055, 0.06, 0.068];
        addBox(prop(cx, cz), cx, cy + 0.14, cz, proj * 0.5, 0.22, cw * 0.5, h, { color: darkM });
        const sUV = [0.06, 0.36, 0.22, 0.64];
        addBox(nightGlow, cx - dirX * 0.12 * cs, cy - 0.10, cz + dirX * 0.12 * sn, proj * 0.38, 0.06, cw * 0.44, h, { color: [0.48, 0.34, 0.16], skip: [2], faceUV: { 0: sUV, 1: sUV, 3: sUV, 4: sUV, 5: sUV } });
        const postLx = dirX * (baseD / 2 + proj - 0.22);
        for (const ez of [-1, 1]) {
          const pz = ez * (cw * 0.44), px = x + postLx * cs + pz * sn, qz = z - postLx * sn + pz * cs;
          addBox(prop(px, qz), px, y + S.floor * 0.5 - 0.2, qz, 0.14, S.floor * 0.5 + 0.2, 0.14, h, { color: darkM, skip: [2, 3] });
        }
      }
      // 3. Hotel-style lit crown on a few tall towers as a filled mullioned lantern panel (never an edge outline or blank slab)
      if (cityN && crownExtraH === 0 && H > 54 && tw >= 12 && td >= 12 && rand() < 0.24) {
        const ch = 3.2 + rand() * 1.6, cw = tw * 0.86, cd = td * 0.86, cy = top + 0.8 + ch * 0.5;
        const cc = CROWN_COL[Math.floor(rand() * CROWN_COL.length)], darkM = [0.05, 0.054, 0.062];
        const uwC = Math.max(1, Math.round(cw / 12)), udC = Math.max(1, Math.round(cd / 12));
        addBox(nightGlow, curX, cy, curZ, cd * 0.47, ch * 0.44, cw * 0.47, h, {
          color: cc, skip: [2, 3],
          faceUV: { 0: [0, 0, uwC, 1], 1: [0, 0, uwC, 1], 4: [0, 0, udC, 1], 5: [0, 0, udC, 1] },
        });
        addBox(prop(curX, curZ), curX, top + 0.8 + ch + 0.35, curZ, cd * 0.52, 0.42, cw * 0.52, h, { color: darkM, skip: [3] });
        addBox(prop(curX, curZ), curX, top + 0.85, curZ, cd * 0.51, 0.28, cw * 0.51, h, { color: darkM, skip: [3] });
        for (const [ex, ez] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
          const plx = ex * (cd * 0.46), plz = ez * (cw * 0.46);
          addBox(prop(curX, curZ), curX + plx * cs + plz * sn, cy, curZ - plx * sn + plz * cs, cd * 0.07, ch * 0.5, cw * 0.07, h, { color: darkM, skip: [2, 3] });
        }
        const nMulZ = Math.max(1, Math.min(3, Math.floor(cw / 9)));
        for (let m = 1; m <= nMulZ; m++) {
          const mz = (m / (nMulZ + 1) - 0.5) * cw * 0.82;
          addBox(prop(curX, curZ), curX + mz * sn, cy, curZ + mz * cs, cd * 0.485, ch * 0.48, 0.30, h, { color: darkM, skip: [2, 3] });
        }
        const nMulX = Math.max(1, Math.min(3, Math.floor(cd / 9)));
        for (let m = 1; m <= nMulX; m++) {
          const mx = (m / (nMulX + 1) - 0.5) * cd * 0.82;
          addBox(prop(curX, curZ), curX + mx * cs, cy, curZ - mx * sn, 0.30, ch * 0.48, cw * 0.485, h, { color: darkM, skip: [2, 3] });
        }
      }
      // 4. Illuminated brand-free architectural sign panel on a small subset of commercial/hotel buildings
      if (cityN && baseW >= 13 && ((opts.street && H > 14 && rand() < 0.22) || (!opts.street && H > 50 && tw >= 15 && rand() < 0.18))) {
        const markIdx = Math.floor(rand() * SIGN_MARKS.length);
        if (opts.street && rand() < 0.65) {
          const swS = Math.min(baseW * 0.54, 10.5), shS = swS * 0.25;
          addSignPanel(x, y + S.floor + 1.8 + shS * 0.5, z, baseD / 2, swS, shS, h, dirX, markIdx);
        } else if (H > 32) {
          const swS = Math.min(tw * 0.64, 15.0), shS = swS * 0.25;
          addSignPanel(curX, top - 3.6 - shS * 0.5, curZ, td / 2, swS, shS, h, dirX, markIdx);
        }
      }
      // 5. Rooftop aviation warning lights on tall towers
      if (H > 62) {
        const apexY = top + crownExtraH;
        const mastH = H > 110 ? 7.5 : 4.8;
        addBox(prop(curX, curZ), curX, apexY + 0.8 + mastH * 0.5, curZ, 0.22, mastH * 0.5, 0.22, h, { color: [0.06, 0.065, 0.075], skip: [3] });
        addBox(emis(curX, curZ), curX, apexY + 0.8 + mastH + 0.28, curZ, 0.42, 0.42, 0.42, 0, { color: [1, 0.14, 0.08] });
        if (H > 105) {
          for (const [ex, ez] of [[1, 1], [-1, -1]]) {
            const blx = ex * (td * 0.45), blz = ez * (tw * 0.45);
            addBox(emis(curX, curZ), curX + blx * cs + blz * sn, apexY + 1.1, curZ - blx * sn + blz * cs, 0.34, 0.34, 0.34, 0, { color: [1, 0.14, 0.08] });
          }
        }
      }
    }
    regRect(x, z, baseW, baseD, h);
    if (!opts.distant && dTrack < 160) {
      const roofPad = pitched ? Math.min(baseW, baseD) * 0.25 + 0.8 : Math.max(1.5, crownExtraH + 0.6);
      (scn.backdropBuildings || (scn.backdropBuildings = [])).push({
        x, z, y0: y - 1.0, y1: top + roofPad, hx: baseD * 0.5 + 0.3, hz: baseW * 0.5 + 0.3, rot: h,
      });
    }
    stats.buildings++;
    return H;
  }
  const heightAt = (x, z, d) => {
    if (prof.rural) return 4.8 + rand() * Math.max(2.0, (prof.maxH || 9.5) - 4.8);
    const dt = fbm(x / 520 + 11, z / 520 - 4, 3, scn.seed + 3), core = s01((dt - 0.46) / 0.18);
    // Natural stepped urban rhythm: mix of 3-5 storey low-rise, mid-rise terraces, and rising district towers
    const stepR = rand();
    const base = (stepR < 0.32 ? 9.5 + rand() * 8 : stepR < 0.72 ? 15 + rand() * 14 : 24 + rand() * 14) + s01((d - 30) / 200) * 10;
    const raw = base + core * (28 + rand() * rand() * 175) * (FAC.rise || 1) * s01((d - 12) / 115 + 0.26);
    return prof.maxH ? Math.min(raw, prof.maxH * (0.78 + rand() * 0.22)) : raw;
  };
  // hotel block riding on each tunnel roof
  for (const tn of scn.tunnels || []) {
    const st = FAC.tones.hotel ? 'hotel' : Object.keys(FAC.tall)[0], T = 1.0;
    for (let s = tn.from + 26; s < tn.to - 22; s += 42) {
      const i = Math.round(s / path.ds) % path.n, wl = path.lay.wall[0][i] + T, wr = path.lay.wall[1][i] + T;
      const p = path.toWorld(s, (wl - wr) / 2, pr), dp = Math.floor((wl + wr + 0.5) / STYLE[st].bay) * STYLE[st].bay;
      building(p.x, p.z, 38, Math.max(dp, 2 * STYLE[st].bay), 16 + Math.floor(rand() * 4) * STYLE[st].floor, path.hh[i], path.py[i] + tn.height + 1.4, { style: st, key: 'bldtop', noPlinth: true, dist: 16 });
      used.add(st);
    }
    for (let s = tn.from - 4; s < tn.to + 4; s += 9) { const i = Math.round(path.wrap(s) / path.ds) % path.n; for (const sg of [1, -1]) { const p = path.toWorld(s, sg * (path.lay.wall[sg > 0 ? 0 : 1][i] + 5), pr); reg({ x: p.x, z: p.z, r: 7 }); } }
  }
  if (cityK > 0.5) {
    // street fronts right behind the barriers: varied blocks with geographic breathing room & setbacks
    const stSkip = prof.streetSkip || 0;
    const stSetback = prof.streetSetback || 0;
    for (const sg of [1, -1]) {
      const side = sg > 0 ? 0 : 1;
      let s = rand() * 20;
      while (s < path.length && stats.buildings < cap * 0.6) {
        const w = 15 + rand() * 24, dp = 13 + rand() * 9;
        const gap = rand() < (0.18 + stSkip * 0.35) ? 8 + rand() * 26 : 1.0 + rand() * 2.4;
        const sm = s + w / 2, i = Math.round(sm / path.ds) % path.n;
        s += w + gap;
        if (stSkip > 0 && rand() < stSkip) continue;
        if (plan.occ[side][i] || path.bridgeMask[i]) continue;
        // inside of a bend needs a deeper setback so the block does not cut the corner
        const bend = Math.max(0, sg * path.kk[i]) * w * w * 0.125 + Math.abs(path.kk[i]) * w * 1.2;
        const off = path.lay.wall[side][i] + 3.4 + stSetback + rand() * (1.8 + stSetback * 0.5) + bend + dp / 2;
        const p = path.toWorld(sm, sg * off, pr);
        if (!clearStreet(p.x, p.z, w, dp, path.hh[i])) continue;
        const span = rectGroundSpan(p.x, p.z, w, dp, path.hh[i]);
        const yGround = span.maxY - Math.min(2.0, (span.maxY - span.minY) * 0.52);
        let H = heightAt(p.x, p.z, 10);
        if (prof.streetMaxH) H = Math.min(H, prof.streetMaxH * (0.72 + rand() * 0.28));
        building(p.x, p.z, w, dp, H, path.hh[i], yGround, { street: true, side: sg, dist: off, minY: span.minY, maxY: span.maxY });
      }
    }
  }
  if (cityK > 0) {
    // fabric: jittered grid, clustered cleanly into regional hamlets on rural/village circuits
    const G = prof.rural ? 56 : 46, cand = [];
    const minFabricDist = prof.minDist !== undefined ? prof.minDist : 240;
    for (let z = terrain.z0 + G; z < terrain.z1 - G; z += G) for (let x = terrain.x0 + G; x < terrain.x1 - G; x += G) {
      const m = fbm(x / (prof.rural ? 220 : 300) - 9, z / (prof.rural ? 220 : 300) + 5, 2, scn.seed + 9);
      // Group rural cottages and regional villages into organic pockets rather than isolated boxes on bare grass
      if ((prof.rural && m < 0.54) || (prof.village && m < 0.46)) continue;
      if (rand() > cityK * (prof.rural ? 1.85 : (0.45 + m * 0.9))) continue;
      const X = x + (rand() - 0.5) * 14, Z = z + (rand() - 0.5) * 14;
      terrain.sample(X, Z, t);
      if (cityK < 0.5 && t.dist < minFabricDist) continue;
      cand.push([X, Z, t.dist + rand() * 60, t.dist]);
    }
    cand.sort((a, b) => a[2] - b[2]);
    const grid = Math.floor(rand() * 4) * 0.39;
    for (const [x, z, d, trueDist] of cand) {
      if (stats.buildings >= cap) break;
      const w = prof.rural ? (10 + rand() * 8) : prof.village ? (14 + rand() * 11) : (20 + rand() * 16);
      const dp = prof.rural ? (8 + rand() * 5) : prof.village ? (11 + rand() * 8) : (16 + rand() * 12);
      const r = Math.hypot(w, dp) * 0.5;
      if (!clear(x, z, r * 0.96, 5)) continue;
      const hd = grid + (fbm(x / 700, z / 700, 1, scn.seed) > 0.5 ? 0.6 : 0);
      const span = rectGroundSpan(x, z, w, dp, hd);
      const yGround = span.maxY - Math.min(2.2, (span.maxY - span.minY) * 0.52);
      let H = heightAt(x, z, d) * (cityK < 0.5 && !prof.rural ? 0.6 : 1);
      if (prof.maxH) H = Math.min(H, prof.maxH * (0.72 + rand() * 0.28));
      building(x, z, w, dp, H, hd, yGround, { dist: trueDist, minY: span.minY, maxY: span.maxY });
    }
  }
  // Madring iconic distant Cuatro Torres Business Area cluster on the northwest horizon
  if (prof.cuatroTorres) {
    const [dx, dz] = prof.cuatroTorres.dir, [cx, cz] = scn.centre;
    const half = Math.max(terrain.x1 - terrain.x0, terrain.z1 - terrain.z0) / 2;
    const dist = half + (prof.cuatroTorres.distAdd || 500);
    const ox = cx + dx * dist, oz = cz + dz * dist, px = -dz, pz = dx;
    const y0 = terrain.borderY;
    const heading = Math.atan2(dx, dz);
    const TOWERS = [
      { u: -155, v: 45,  w: 36, dp: 32, H: 235, crownType: 0 },
      { u: -70,  v: 15,  w: 34, dp: 30, H: 224, crownType: 1 },
      { u: 18,   v: 35,  w: 38, dp: 34, H: 212, crownType: 2 },
      { u: 105,  v: 55,  w: 34, dp: 30, H: 196, crownType: 3 },
      { u: 185,  v: 95,  w: 32, dp: 28, H: 168, crownType: 0 },
    ];
    for (const tw of TOWERS) {
      const tx = ox + px * tw.u + dx * tw.v, tz = oz + pz * tw.u + dz * tw.v;
      if (!hit(tx, tz, 26)) building(tx, tz, tw.w, tw.dp, tw.H, heading + 0.12, y0, { style: 'glass', distant: true, dist: 950, crownType: tw.crownType });
    }
    const apronN = quality === 'low' ? 10 : 20;
    for (let i = 0; i < apronN; i++) {
      const u = (rand() - 0.5) * 680, v = 60 + rand() * 240;
      const tx = ox + px * u + dx * v, tz = oz + pz * u + dz * v;
      if (hit(tx, tz, 24)) continue;
      building(tx, tz, 24 + rand() * 22, 20 + rand() * 18, 28 + rand() * 52, heading + (rand() < 0.5 ? 0 : 0.35), y0, { distant: true, dist: 950 });
    }
    stats.skyline = prof.cuatroTorres.dir;
  }
  // distant skyline cluster (a city seen across parkland or water)
  if (effSkyline > 0 && cityK < 0.5) {
    let dir = prof.skylineDir || null;
    if (!dir) for (const m of marks) if (/skyline|apartment blocks|town of|city/.test(m)) for (const k in COMPASS) if (m.includes(k)) dir = COMPASS[k];
    if (!dir) { const a = rand() * 6.2832; dir = [Math.cos(a), Math.sin(a)]; }
    const [cx, cz] = scn.centre, half = Math.max(terrain.x1 - terrain.x0, terrain.z1 - terrain.z0) / 2;
    const dist = half + (prof.skylineDistAdd || 380), ox = cx + dir[0] * dist, oz = cz + dir[1] * dist, px = -dir[1], pz = dir[0];
    const skySpread = prof.skylineSpread || 900;
    const n = Math.round((quality === 'low' ? 26 : 58) * (0.45 + effSkyline)), wet = scn.water && scn.water(ox, oz, 9999) > 0.5, y0 = wet ? scn.waterY + 1.2 : terrain.borderY;
    if (wet) {
      // Tangential island plinth aligned along the skyline strip (never extending radially back across the circuit!)
      const plTanHalf = skySpread + 90, plRadHalf = 250;
      const plCx = ox + dir[0] * 210, plCz = oz + dir[1] * 210;
      const plRot = Math.atan2(dir[0], dir[1]);
      addBox(prop(plCx, plCz), plCx, y0 - 2.0, plCz, plTanHalf, 2.0, plRadHalf, plRot, { color: dark([0.34, 0.36, 0.32]), skip: [3] });
      const edgeCx = ox - dir[0] * 40, edgeCz = oz - dir[1] * 40;
      addBox(prop(edgeCx, edgeCz), edgeCx, y0 - 0.85, edgeCz, plTanHalf, 1.15, 3.0, plRot, { color: dark([0.52, 0.51, 0.48]), skip: [3] });
    }
    for (let i = 0; i < n; i++) {
      const u = (rand() + rand() + rand()) / 3 * 2 - 1, v = rand(), w = 24 + rand() * 32, dp = 22 + rand() * 28;
      const x = ox + px * u * skySpread + dir[0] * v * 420, z = oz + pz * u * skySpread + dir[1] * v * 420;
      if (hit(x, z, 30)) continue;
      let H = 28 + Math.pow(rand(), 2.15) * 245 * (1 - Math.abs(u) * 0.75) * effSkyline * 1.45 + rand() * 24;
      if (prof.skylineCapH) H = Math.min(H, prof.skylineCapH * (0.76 + rand() * 0.24));
      building(x, z, w, dp, H, rand() < 0.5 ? 0.2 : 0.9, y0, { distant: true, dist: 900 });
    }
    stats.skyline = dir;
  }
  stats.styles = [...used];

  // Temporary race-week architecture goes into *remaining* dry gaps, not in
  // place of a surveyed landmark, the neighbourhood, or the pit compound.
  // Use its own seed so a failed placement cannot move the city or the boats.
  {
    const rng = mulberry(scn.seed * 13 + 7021);
    const sites = [], low = quality === 'low';
    let limit = Math.min(low ? 20 : 31, Math.ceil(path.length / (low ? 256 : 187)));
    const trySite = (s0, sg, width, levels, between) => {
      const s = path.wrap(s0), side = sg > 0 ? 0 : 1;
      if (sites.length >= limit || scn.inTunnel(s, width)) return false;
      // Keep sight gaps between clusters, especially across the apex.
      if (sites.some(q => Math.abs(path.wrap(q.s - s + path.length / 2) - path.length / 2) < (q.width + width) / 2 + (between ? 5 : 37))) return false;
      const i = Math.round(s / path.ds) % path.n;
      const depth = levels === 1 ? 10.5 : 13.5;
      const w = width + 3, d = depth + 4;
      for (let q = -w / 2; q < w / 2 + 2; q += 3) {
        const j = Math.round(path.wrap(s + q) / path.ds) % path.n;
        const occupied = plan.occ[side][j];
        if ((occupied && !(between && occupied === 1)) || path.bridgeMask[j]) return false;
      }
      // Increase setback inside bends. Validate the entire rotated footprint
      // against the terrain's distance to *all* walls, not just this branch.
      const bend = Math.max(0, path.kk[i] * sg) * w * w / 8;
      // terrain.sample returns the MINIMUM of all four grid corners.
      // Leave room for the 16 m low-tier lattice (8 m on other tiers).
      const offset = path.lay.wall[side][i] + d / 2 + (between ? 8 : low ? 25 : 17) + bend;
      const { x, z, h } = path.toWorld(s, sg * offset, pr);
      if (between) {
        // These short suites fit between two parallel stand ends, inside
        // their oversized tree-exclusion discs. Test the wall itself here
        // instead of relying on the coarse terrain lattice.
        if (!rectPts(x, z, w, d, h, (px, pz) => {
          const p = path.project(px, pz, undefined, pr);
          const e = path.edge(p.s), clearance = Math.abs(p.d) - (p.d > 0 ? e.wallL : e.wallR);
          return clearance > 5 && !path.inBridge(p.s) && !(scn.water && scn.water(px, pz, clearance) > 0.05);
        })) return false;
        if (!circlesOf(x, z, w, d, h, (px, pz, r) => {
          if (rsv && rsv.hit(px, pz, r)) return false;
          return !blockers.some(b => !between.includes(b.stand) && (px - b.x) ** 2 + (pz - b.z) ** 2 < (r + b.r) ** 2);
        })) return false;
      } else if (!clearRect(x, z, w, d, h, 7)) return false;
      const span = rectGroundSpan(x, z, w, d, h);
      if (span.maxY - span.minY > 4.4 || span.maxY < path.py[i] - 3) return false;
      if (occupiedByProps(x, z, w, d, h)) return false;
      const y = span.maxY - 0.18, skirt = y - span.minY + 0.8;
      const site = { x, y, z, h, s, sg, width, depth, levels, skirt, seed: Math.floor(rng() * 1048576) };
      const cx = snap(x), cz = snap(z);
      const height = buildGallery(site, palette, {
        solid: prop(x, z), windows: batch.get('pk_glass', cx, cz),
        crowd: batch.get('crowd', cx, cz), lamps: scn.night ? emis(cx, cz) : null,
      }, scn.night, low);
      regRect(x, z, w, d, h);
      // Same camera exclusion and tree reservation rules as city blocks.
      (scn.backdropBuildings || (scn.backdropBuildings = [])).push({
        x, z, y0: y - skirt, y1: y + height, hx: d * 0.5, hz: w * 0.5, rot: h,
      });
      sites.push(site);
      return true;
    };
    // Infill the long breaks on the grid. Keep the access lanes open at
    // either side, and never join sections that turn away from each other.
    const main = plan.stands.filter(q => q.sg === standSide && q.rows >= 18 &&
      Number.isFinite(q.dF) && path.wrap(q.s + 355) < 570)
      .sort((a, b) => path.wrap(a.s + 355) - path.wrap(b.s + 355));
    for (let j = 1; j < main.length; j++) {
      const a = main[j - 1], b = main[j], gap = path.wrap(b.s - a.s) - (a.len + b.len) / 2;
      if (gap < 30 || gap > 46 || a.tx * b.tx + a.tz * b.tz < 0.997) continue;
      trySite(a.s + (a.len + gap) / 2, standSide, gap - 12, 2, [a, b]);
    }
    stats.gridSuites = sites.length;
    limit += sites.length;
    // Grid and braking zones get priority. Offset towards the exit of
    // the bend so the stand sits in the approaching driver's sightline.
    for (const s of [-365, 208, -245, 115, -85]) {
      for (const side of [standSide, -standSide]) if (trySite(s, side, 42, 2)) break;
    }
    for (const c of path.cornersGeo) {
      if (sites.length >= limit || c.angle < 0.45) continue;
      const side = c.sign > 0 ? -1 : 1;
      if (!trySite(c.sApex + 30, side, 45, 2) && !trySite(c.sApex - 65, side, 36, 1)) {
        trySite(c.sApex + 84, side, 32, 1);
      }
    }
    // Stagger secondary viewing terraces around the full lap rather than
    // exhausting the allocation in sector one.
    for (let k = 0; k < limit * 3 && sites.length < limit; k++) {
      const s = path.length * ((k * 0.61803399 + 0.057) % 1);
      const side = rng() > 0.5 ? 1 : -1;
      const w = 30 + Math.floor(rng() * 4) * 7;
      if (!trySite(s, side, w, k % 3 === 1 ? 2 : 1)) trySite(s, -side, 27, 1);
    }
    stats.eventGalleries = sites.length;
    stats.eventFrontage = sites.reduce((sum, q) => sum + q.width, 0);
  }

  // ------------------------------------------------------------------ water, shoreline, fleet
  let water = null;
  if (scn.water) {
    water = buildWater(path, terrain, batch, scn, quality, { group, own, dyn, hit, reg, rand, has, stats });
  }

  // ------------------------------------------------------------------ distant hills & mountain ranges
  buildMountains({ scn, terrain, quality, group, own, stats });

  if (detailMap.size > 0) {
    const detMat = new THREE.MeshStandardMaterial({
      color: scn.night ? 0x6b6b6b : 0xffffff,
      vertexColors: true,
      roughness: 0.62,
      metalness: 0.16,
      envMapIntensity: 0.75,
    });
    own.push(detMat);
    let detTris = 0;
    for (const buf of detailMap.values()) {
      const geo = bufToGeo(buf);
      if (!geo) continue;
      detTris += (geo.index ? geo.index.count : geo.attributes.position.count) / 3;
      const mesh = new THREE.Mesh(geo, detMat);
      mesh.name = 'bld-arch-detail';
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      group.add(mesh);
      own.push(geo);
    }
    stats.archDetailTris = detTris;
  }

  if (scn.night) {
    const glowGeo = bufToGeo(nightGlow);
    if (glowGeo) {
      const tex = makeCrownTex();
      const m = new THREE.MeshBasicMaterial({ map: tex, vertexColors: true, fog: true, toneMapped: true });
      const mesh = new THREE.Mesh(glowGeo, m); mesh.name = 'night-arch-glow'; mesh.matrixAutoUpdate = false;
      group.add(mesh); own.push(glowGeo, m, tex);
    }
    const washGeo = bufToGeo(nightWash);
    if (washGeo) {
      const tex = makeFacadeWashTex();
      const m = new THREE.MeshBasicMaterial({ map: tex, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: true, toneMapped: true });
      const mesh = new THREE.Mesh(washGeo, m); mesh.name = 'night-facade-wash'; mesh.matrixAutoUpdate = false;
      group.add(mesh); own.push(washGeo, m, tex);
    }
    const signGeo = bufToGeo(nightSigns);
    if (signGeo) {
      const tex = makeNightSignAtlas();
      const m = new THREE.MeshBasicMaterial({ map: tex, vertexColors: true, fog: true, toneMapped: true });
      const mesh = new THREE.Mesh(signGeo, m); mesh.name = 'night-sign-panels'; mesh.matrixAutoUpdate = false;
      group.add(mesh); own.push(signGeo, m, tex);
    }
  }

  return {
    stats, blockers,
    blocked: (x, z) => hit(x, z, 3),
    update(dt) { for (const f of dyn) f(dt); },
    dispose() { for (const o of own) o.dispose && o.dispose(); },
  };
}
