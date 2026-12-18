// F1 Manager 26 liveries: canvas-painted texture atlas per team (real 2026 liveries), sponsor slots, wheel/tyre textures, shared paint materials.
// Owner: fm_livery_artist (seeded from the F1 26 painter). Used by js/car.js, js/showroom.js, js/helmet.js and js/kit2d.js.
//
// The atlas is a set of orthographic "views" of the car, all painted in metres:
//   R  right side view (car faces right)      L  left side view (car faces left)
//   T  top view (car faces right, car-left is up)
//   H  halo, top view      W  rear wing seen from behind (double scale)      M  mirror housing seen from the front (triple scale)
// js/car.js maps every body triangle to one of those views by its facing, so a livery is painted the way a
// livery designer draws it: side, top and rear elevations.
//
// Sponsor logos are data driven. Every logo belongs to a slot (js/livery-slots.js); team.livery.slots[slotId] names the
// brand in it (null = clean paint). The real 2026 brand in its real slot is drawn exactly as on the real car. Any other
// brand goes through placeBrand(): fitted into the slot's safe area with its true aspect, the artwork variant with the best
// contrast on the paint under it, and a neat backing panel only when the paint under it would break the logo up.
import { retryImport } from './retry-import.js';
import * as THREE from 'three';
import { TEAMS, teamById } from './data/season.js';
import * as ASSETS from './data/assets.js';
import { BRAND_LOGO, brandLogo, brandMark, brandId } from './data/brand-assets.js';
import { resolveSlots, SLOTS, TEAM_LOOKS, lookOf, paintOf, DESIGN_ART, designPaints, badgeArt, identityLogo, identityOf, noseBadge } from './livery-slots.js';

// ---------------------------------------------------------------------------------------------------------
// Atlas layout (logical 2048 px; real canvas may be smaller or larger)
// ---------------------------------------------------------------------------------------------------------
const BASE = 2048, ZMIN = -2.65, ZMAX = 3.05;
const PPM = BASE / (ZMAX - ZMIN);            // 359.3 px per metre
const SIDE_H = 1.25 * PPM, TOP_H = 2.0 * PPM;
const ROW_R = 0, ROW_L = SIDE_H, ROW_T = 2 * SIDE_H, ROW_AUX = 2 * SIDE_H + TOP_H;
export const FENCE_POS = [0.925, 0.155];             // centre [z, y] of the outermost floor fence (js/car.js builds it there)
export const MIRROR_POS = [0.452, 0.712, 0.80];      // centre of the car-left mirror housing (js/car.js builds it there)

// Halo side (update 11): the centre line of the arm in the side view as [z, y] (the ring of js/car.js), the run of the frame along z
// and its resolution. haloSideY(z) = height of the centre line.
export const HALO_SIDE = { line: [[-0.115, 0.705], [0.06, 0.757], [0.34, 0.812], [0.56, 0.850], [0.715, 0.866], [0.785, 0.871], [0.80, 0.872]], z0: -0.16, z1: 0.84 };
export function haloSideY(z) {
  const L = HALO_SIDE.line; if (z <= L[0][0]) return L[0][1];
  for (let i = 1; i < L.length; i++) if (z <= L[i][0]) { const a = L[i - 1], b = L[i]; return a[1] + (b[1] - a[1]) * (z - a[0]) / (b[0] - a[0]); }
  return L[L.length - 1][1];
}
const HS_PPM = 650, FI_PPM = 600, FWI_MID = 2.38;

// Halo front (update 16). HALO_RING is the centre line of the ring, car-left half from the rear mount to the front centre
// (js/car.js builds the tube around it and mirrors it). The front hoop has a straightened frame of its own, HF, for the face the
// driver and the camera above his head see: X runs along the hoop from the driver's left to his right (0 = centre line),
// Y is the height on that face as seen from HALO_FRONT.el degrees above level.
export const HALO_RING = [[0.268, 0.705, -0.115], [0.290, 0.757, 0.06], [0.289, 0.812, 0.34], [0.250, 0.850, 0.56], [0.165, 0.866, 0.715], [0.075, 0.871, 0.785], [0, 0.872, 0.80]];
export const HALO_FRONT = { half: 0.25, h: 0.0215, el: 8, ppm: 1200 };
// Curved lower underside arch of the halo facing the driver from cockpit view (frame HU) and the upright driver-facing center pillar + Y-junction (frame HP).
export const HALO_UNDER = { half: 0.36, dMid: 0.022, h: 0.034, ppm: 700, cx: 1598, cyOff: 402.5 };
export const HALO_PILLAR = { halfW: 0.16, halfH: 0.122, y0: 0.760, z0: 0.740, wy: 0.88, wz: 0.475, vOff: 0.027, ppm: 380, cx: 452, cyOff: 379 };
const HF_SIN = Math.sin(HALO_FRONT.el * Math.PI / 180), HF_COS = Math.cos(HALO_FRONT.el * Math.PI / 180);
let hoopLine = null;
function hoop() {
  if (hoopLine) return hoopLine;
  const pts = HALO_RING.map(p => new THREE.Vector3(p[0], p[1], p[2]));
  const all = pts.concat(pts.slice(0, -1).reverse().map(p => new THREE.Vector3(-p.x, p.y, p.z)));
  const N = 480, P = new THREE.CatmullRomCurve3(all, false, 'centripetal').getPoints(N), mid = N / 2;
  // samples of the front hoop only, from the car-right side (x < 0) over the centre to the car-left side, with the signed run
  // along the line from the centre (positive towards the car's left)
  let a = mid, b = mid; const lim = HALO_FRONT.half + 0.06;
  let run = 0; while (a > 0 && run < lim) { run += P[a].distanceTo(P[a - 1]); a--; }
  run = 0; while (b < N && run < lim) { run += P[b].distanceTo(P[b + 1]); b++; }
  const L = [];
  for (let i = b; i >= a; i--) L.push({ x: P[i].x, y: P[i].y, z: P[i].z, s: 0 });   // the curve runs from car-left to car-right: reversed here
  const m = L.findIndex(q => Math.abs(q.x) < 1e-9);
  for (let i = m + 1; i < L.length; i++) L[i].s = L[i - 1].s + Math.hypot(L[i].x - L[i - 1].x, L[i].y - L[i - 1].y, L[i].z - L[i - 1].z);
  for (let i = m - 1; i >= 0; i--) L[i].s = L[i + 1].s - Math.hypot(L[i].x - L[i + 1].x, L[i].y - L[i + 1].y, L[i].z - L[i + 1].z);
  return (hoopLine = L);
}
const _hf = { s: 0, d: 0, e: 0, nx: 0, nz: 1, cx: 0, cy: 0, cz: 0 };
/**
 * A point near the halo's front hoop against its centre line: s = run along the line from the centre (metres, positive to the
 * car's left), d = distance outwards from the line (level), e = height above it, (nx, nz) = the level direction that points
 * outwards there, (cx, cy, cz) = the nearest point of the line. The result object is reused.
 */
export function haloFrontAt(x, y, z, out = _hf) {
  const L = hoop(); let best = 1e9, bi = 0, bt = 0;
  for (let i = 0; i < L.length - 1; i++) {
    const a = L[i], b = L[i + 1], ux = b.x - a.x, uy = b.y - a.y, uz = b.z - a.z, l2 = ux * ux + uy * uy + uz * uz;
    const t = Math.max(0, Math.min(1, ((x - a.x) * ux + (y - a.y) * uy + (z - a.z) * uz) / l2));
    const dx = x - a.x - ux * t, dy = y - a.y - uy * t, dz = z - a.z - uz * t, d2 = dx * dx + dy * dy + dz * dz;
    if (d2 < best) { best = d2; bi = i; bt = t; }
  }
  const a = L[bi], b = L[bi + 1], tx = b.x - a.x, tz = b.z - a.z, tl = Math.hypot(tx, tz) || 1;
  out.cx = a.x + (b.x - a.x) * bt; out.cy = a.y + (b.y - a.y) * bt; out.cz = a.z + (b.z - a.z) * bt; out.s = a.s + (b.s - a.s) * bt;
  out.nx = -tz / tl; out.nz = tx / tl;
  out.d = (x - out.cx) * out.nx + (z - out.cz) * out.nz; out.e = y - out.cy;
  return out;
}
/** True when a face of the halo (normal, centre) lies on the front hoop and looks towards the driver: it is drawn from frame HF. */
export function haloFrontFaces(nx, ny, nz, cx, cy, cz) {
  if (cz < 0.5) return false;
  const q = haloFrontAt(cx, cy, cz);
  if (Math.abs(q.s) > HALO_FRONT.half + 0.03) return false;
  return (nx * q.nx + nz * q.nz) * HF_COS - ny * HF_SIN < -0.2;
}
// Steering wheel (update 16): the top deck of the wheel, in the wheel's own frame. X to the driver's right, Y away from him.
export const WHEEL_TOP = { w: 0.116, d: 0.044, y: 0.0606, z: 0.012, ppm: 1200 };

// m = canvas transform [a,b,c,d,e,f] taking frame coordinates (X,Y) in metres to logical px. pick() takes a car-frame point to (X,Y).
export const FRAMES = {
  R: { m: [PPM, 0, 0, -PPM, -ZMIN * PPM, ROW_R + SIDE_H], pick: (x, y, z) => [z, y], rect: [0, ROW_R, BASE, SIDE_H] },
  L: { m: [-PPM, 0, 0, -PPM, ZMAX * PPM, ROW_L + SIDE_H], pick: (x, y, z) => [z, y], rect: [0, ROW_L, BASE, SIDE_H] },
  T: { m: [PPM, 0, 0, -PPM, -ZMIN * PPM, ROW_T + 1.0 * PPM], pick: (x, y, z) => [z, x], rect: [0, ROW_T, BASE, TOP_H] },
  H: { m: [PPM, 0, 0, -PPM, 10 + 0.55 * PPM, ROW_AUX + 8 + 0.33 * PPM], pick: (x, y, z) => [z, x], rect: [6, ROW_AUX + 4, 512, 246] },
  W: { m: [-2 * PPM, 0, 0, -2 * PPM, 540 + 0.58 * 2 * PPM, ROW_AUX + 8 + 0.95 * 2 * PPM], pick: (x, y, z) => [x, y], rect: [536, ROW_AUX + 4, 842, 368] },
  // both mirror housings share one patch: X runs to the car's left (the viewer's right from in front), Y up, origin at the housing centre
  M: { m: [3 * PPM, 0, 0, -3 * PPM, 1700 + 0.105 * 3 * PPM, ROW_AUX + 8 + 0.055 * 3 * PPM], pick: (x, y) => [x - (x > 0 ? MIRROR_POS[0] : -MIRROR_POS[0]), y - MIRROR_POS[1]], rect: [1696, ROW_AUX + 4, 234, 126] },
  // outer face of the outermost floor fence behind each front wheel (slot bargeboard), seen from its own side: origin at the fence centre
  BR: { m: [2.5 * PPM, 0, 0, -2.5 * PPM, 1530 + 0.14 * 2.5 * PPM, ROW_AUX + 140 + 0.09 * 2.5 * PPM], pick: (x, y, z) => [z - FENCE_POS[0], y - FENCE_POS[1]], rect: [1530, ROW_AUX + 140, 252, 162] },
  BL: { m: [-2.5 * PPM, 0, 0, -2.5 * PPM, 1790 + 0.14 * 2.5 * PPM, ROW_AUX + 140 + 0.09 * 2.5 * PPM], pick: (x, y, z) => [z - FENCE_POS[0], y - FENCE_POS[1]], rect: [1790, ROW_AUX + 140, 252, 162] },
  // ---- update 11: two frames in the strips of the atlas that were empty until then
  // outer flank of both halo arms, straightened (slot haloSide): X runs along the arm in reading direction, Y is the height above the
  // arm's centre line. Both arms share the frame; the car-left arm is mirrored so the logo reads from its own side.
  HS: { m: [HS_PPM, 0, 0, -HS_PPM, 1389 - HALO_SIDE.z0 * HS_PPM, ROW_AUX + 336],
    pick: (x, y, z) => [Math.max(HALO_SIDE.z0, Math.min(HALO_SIDE.z1, x > 0 ? HALO_SIDE.z0 + HALO_SIDE.z1 - z : z)), Math.max(-0.041, Math.min(0.041, y - haloSideY(z)))], rect: [1384, ROW_AUX + 308, 660, 56] },
  // inner face of both front wing endplates (slot fwEndplateInner), seen from the car's centre line: the car-left plate as it is,
  // the car-right plate mirrored about z = FWI_MID so the logo reads on both
  FI: { m: [FI_PPM, 0, 0, -FI_PPM, 15 - 2.095 * FI_PPM, ROW_AUX + 260.5 + 0.30 * FI_PPM], pick: (x, y, z) => [x > 0 ? z : 2 * FWI_MID - z, y], rect: [6, ROW_AUX + 254, 360, 175] },
  // ---- update 16: two more frames in strips of the atlas that were empty
  // the front hoop of the halo on the face towards the driver, straightened (slots haloFront, haloFrontLeft, haloFrontRight)
  HF: { m: [HALO_FRONT.ppm, 0, 0, -HALO_FRONT.ppm, 842, ROW_AUX + 402.5],
    pick: (x, y, z) => { const q = haloFrontAt(x, y, z); return [Math.max(-HALO_FRONT.half, Math.min(HALO_FRONT.half, -q.s)), Math.max(-HALO_FRONT.h, Math.min(HALO_FRONT.h, q.d * HF_SIN + q.e * HF_COS))]; },
    rect: [540, ROW_AUX + 376, 604, 53] },
  // the top deck of the steering wheel (slot steeringWheel); pick() takes a point in the wheel's own frame (js/car.js buildSteering)
  SW: { m: [WHEEL_TOP.ppm, 0, 0, -WHEEL_TOP.ppm, 452, ROW_AUX + 293],
    pick: (x, y, z) => [Math.max(-WHEEL_TOP.w / 2, Math.min(WHEEL_TOP.w / 2, -x)), Math.max(-WHEEL_TOP.d / 2, Math.min(WHEEL_TOP.d / 2, z - WHEEL_TOP.z))], rect: [380, ROW_AUX + 264, 144, 58] },
  // curved underside arch of the halo visible above the driver's sightline in cockpit view (upright left-to-right along the hoop)
  HU: { m: [HALO_UNDER.ppm, 0, 0, -HALO_UNDER.ppm, HALO_UNDER.cx, ROW_AUX + HALO_UNDER.cyOff],
    pick: (x, y, z) => { const q = haloFrontAt(x, y, z); return [Math.max(-HALO_UNDER.half, Math.min(HALO_UNDER.half, -q.s)), Math.max(-HALO_UNDER.h, Math.min(HALO_UNDER.h, HALO_UNDER.dMid - q.d))]; },
    rect: [1156, ROW_AUX + 376, 884, 53] },
  // upright driver-facing center pillar and flared upper Y-junction of the halo
  HP: { m: [HALO_PILLAR.ppm, 0, 0, -HALO_PILLAR.ppm, HALO_PILLAR.cx, ROW_AUX + HALO_PILLAR.cyOff],
    pick: (x, y, z) => [Math.max(-HALO_PILLAR.halfW, Math.min(HALO_PILLAR.halfW, -x)), Math.max(-HALO_PILLAR.halfH, Math.min(HALO_PILLAR.halfH, (y - HALO_PILLAR.y0) * HALO_PILLAR.wy + (HALO_PILLAR.z0 - z) * HALO_PILLAR.wz - HALO_PILLAR.vOff))],
    rect: [380, ROW_AUX + 330, 144, 98] },
};
// constant-colour patches (logical px rects) for parts that are one flat colour
const PATCH = {
  SUIT: [1400, ROW_AUX + 10, 110, 110],
  BLK: [1530, ROW_AUX + 10, 60, 60],
  WHT: [1610, ROW_AUX + 10, 60, 60],
  SUIT2: [1400, ROW_AUX + 140, 110, 110],
  FNC: [1948, ROW_AUX + 12, 88, 88],                 // plain basecoat, clear of every logo and its mip footprint
  // plain paint for the inner faces of the wing endplates (a point of the side frames that never carries a logo), so a logo never shows twice
  RWR: [PPM * (-2.57 - ZMIN) - 1, ROW_R + SIDE_H - PPM * 0.50 - 1, 2, 2], RWL: [PPM * (ZMAX + 2.57) - 1, ROW_L + SIDE_H - PPM * 0.50 - 1, 2, 2],
  FWR: [PPM * (2.665 - ZMIN) - 1, ROW_R + SIDE_H - PPM * 0.135 - 1, 2, 2], FWL: [PPM * (ZMAX - 2.665) - 1, ROW_L + SIDE_H - PPM * 0.135 - 1, 2, 2],
};
export function frameUV(name, x, y, z, out, o = 0) {
  const p = PATCH[name];
  let px, py;
  if (p) { px = p[0] + p[2] / 2; py = p[1] + p[3] / 2; }
  else {
    const f = FRAMES[name], m = f.m, q = f.pick(x, y, z);
    px = m[0] * q[0] + m[2] * q[1] + m[4]; py = m[1] * q[0] + m[3] * q[1] + m[5];
  }
  out[o] = px / BASE; out[o + 1] = 1 - py / BASE;
  return out;
}
/**
 * UV on the glove patch for a point on the back of the driver's hand. u, v in metres from the middle of the hand (u to the right
 * and v up as the onboard camera sees it). The partner on the gloves is painted in the middle of the patch; anything beyond
 * GLOVE_PLAIN from the middle is plain glove colour.
 */
export const GLOVE_PPM = 1375, GLOVE_PLAIN = 0.036;
export function gloveUV(u, v, out, o = 0) {
  const p = PATCH.SUIT2, hw = p[2] / 2, hh = p[3] / 2;
  const px = p[0] + hw + Math.max(-hw, Math.min(hw, u * GLOVE_PPM)), py = p[1] + hh - Math.max(-hh, Math.min(hh, v * GLOVE_PPM));
  out[o] = px / BASE; out[o + 1] = 1 - py / BASE;
  return out;
}

// ---------------------------------------------------------------------------------------------------------
// Asset loading (real logo files from js/data/assets.js and js/data/brand-assets.js; text wordmark only when a brand has no artwork yet)
// ---------------------------------------------------------------------------------------------------------
const IMG = new Map();        // url -> HTMLImageElement | null (null = failed to load)
let assetsPromise = null, PRELOADED = false;
const FONT_NUM = "'Saira Condensed','Titillium Web','Arial Narrow',Arial,sans-serif";
const FONT_TXT = "'Titillium Web','Saira Condensed',Arial,Helvetica,sans-serif";

function loadImg(url) {
  if (IMG.has(url)) return Promise.resolve(IMG.get(url));
  const p = typeof ASSETS.loadImage === 'function' ? ASSETS.loadImage(url) : new Promise((res, rej) => {
    const im = new Image(); im.crossOrigin = 'anonymous'; im.onload = () => res(im); im.onerror = rej; im.src = url;
  });
  return Promise.resolve(p).then(im => { IMG.set(url, im && im.naturalWidth ? im : null); return IMG.get(url); })
    .catch(() => { IMG.set(url, null); return null; });
}
// Asset paths are relative to the site root ('./assets/...'). Resolve them against this module so dev pages in /dev work too.
function resolveAsset(url) {
  if (!url) return url;
  if (/^(https?:|data:|blob:|\/)/.test(url)) return url;
  try { return new URL('../' + url.replace(/^\.\//, ''), import.meta.url).href; } catch (e) { return url; }
}

export function assetsModule() { return ASSETS; }
export function getImage(url) { return url ? IMG.get(resolveAsset(url)) || null : null; }
export function loadImageURL(url) { return loadImg(resolveAsset(url)); }

// Logo requests seen while COLLECT is on (dry-run paint): only the files the painters really use are downloaded.
let COLLECT = null;
// Files a paint pass wanted but that are not loaded yet. The caller loads them and paints again.
let MISSING = null;
const EXTRA_KEYS = [];        // [key, variant] registered by other modules (helmets)
export function registerLogos(list) { for (const k of list) EXTRA_KEYS.push(Array.isArray(k) ? k : [k, undefined]); }

/** Image for a site-relative url: the element when loaded, null when it failed, undefined while it is still to be loaded (and queued). */
function want(url) {
  const u = resolveAsset(url);
  if (IMG.has(u)) return IMG.get(u);
  if (COLLECT) COLLECT.add(u); else { ASKED.add(u); if (MISSING) MISSING.add(u); }
  return undefined;
}
// Every file a painter wanted while it was not loaded, also outside withMissing(): a painter that paints after an await
// (the 3D menu scenes) is no longer inside the withMissing() that started it, and its logo would never be loaded.
const ASKED = new Set();
/** The logo files painters asked for that are still not loaded. Pass the set to loadMissing() and paint again. */
export function pendingLogos() { const out = new Set(); for (const u of ASKED) { if (IMG.has(u)) ASKED.delete(u); else out.add(u); } return out; }

/**
 * For painters outside this module (helmets, race suits, team kit): runs fn() and returns the set of logo files it wanted
 * but that are not loaded yet. Pass the set to loadMissing() and paint again when it resolves true.
 */
export function withMissing(fn) { const prev = MISSING, miss = new Set(); MISSING = miss; try { fn(); } finally { MISSING = prev; if (prev) for (const u of miss) prev.add(u); } return miss; }
export function loadMissing(miss) {
  const todo = [...(miss || [])].filter(u => !IMG.has(u));
  if (!todo.length) return Promise.resolve(false);
  return Promise.race([Promise.all(todo.map(loadImg)), new Promise(r => setTimeout(r, 9000))]).then(() => true);
}

const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
// haasautomation: the manifest row (official wordmark) wins in placeBrand; the Haas team logo is only the fallback if that row is ever missing
const ALIAS = { toyota: 'toyotagazooracing', gr: 'toyotagazooracing', tommy: 'tommyhilfiger', enilive: 'eni', haasautomation: 'haas' };
function lookup(map, k) { if (!map) return null; for (const kk of Object.keys(map)) if (norm(kk) === k) return map[kk]; return null; }
function logoURL(key, variant, strict) {
  const A = ASSETS; let k = norm(key); if (ALIAS[k]) k = ALIAS[k];
  const maps = [];
  if (variant === 'white') maps.push(A.SPONSOR_LOGO_WHITE_PNG);
  if (variant === 'dark') maps.push(A.SPONSOR_LOGO_ON_DARK_PNG);
  if (!strict || !variant) maps.push(A.SPONSOR_LOGO_PNG);
  if (variant === 'white') maps.push(A.TEAM_LOGO_WHITE_PNG);
  if (!strict || !variant) maps.push(A.TEAM_LOGO_LIGHT_PNG, A.TEAM_LOGO_PNG);
  for (const m of maps) { const u = lookup(m, k); if (u && /\.png$/i.test(u)) return u; }
  return null;
}
/** Finds a real sponsor/team logo image by key. variant: 'white' (all white artwork) | 'dark' (best on a dark surface) | undefined (standard colours). */
export function findLogo(key, variant) {
  const u = logoURL(key, variant);
  if (!u) return null;
  return want(u) || null;
}
/** Team logo. kind: 'color' (full colour, default) | 'white' | 'ui' (variant for the dark UI). */
export function findTeamLogo(teamId, kind) {
  const A = ASSETS;
  const m = kind === 'white' ? A.TEAM_LOGO_WHITE_PNG : kind === 'ui' ? A.TEAM_LOGO_PNG : A.TEAM_LOGO_LIGHT_PNG;
  const u = m && m[teamId];
  if (!u) {
    // a founded team (see noteTeam). Named after a brand whose real logo reads as a team mark (update 14b): that file, in the
    // version for the surface. Otherwise, and when the file fails to load, its drawn badge.
    const rec = NOTED.get(teamId), l = rec ? identityLogo(rec, { on: kind === 'white' || kind === 'ui' ? 'dark' : 'light', small: true }) : null;
    if (l) { const im = want(l.png); if (im) return im; if (im === undefined) return null; }      // undefined: on its way, the caller paints again
    return BADGE_OF.get(teamId) || null;
  }
  return want(u) || null;
}
// ---- the logo of a team with no logo file (a founded team, update 12): its badge, drawn on a canvas from badgeArt() of
// js/livery-slots.js. Nothing loads and nothing can taint a canvas. The painters ask findTeamLogo(id) as for any team, so
// every paint entry point (the car atlas, the helmet skin, the 2D kit) first says which record that id stands for.
const BADGE_CV = new Map(), BADGE_OF = new Map(), NOTED = new Map();
const hasTeamLogo = id => { const A = ASSETS; return !!((A.TEAM_LOGO_LIGHT_PNG && A.TEAM_LOGO_LIGHT_PNG[id]) || (A.TEAM_LOGO_PNG && A.TEAM_LOGO_PNG[id])); };
/** The badge of a team definition or visual as a canvas (384 x 256), or null where there is no canvas (Node). Cached by its drawing. */
export function badgeImage(def) {
  if (typeof document === 'undefined' || typeof Path2D === 'undefined') return null;
  const art = badgeArt(def), key = JSON.stringify(art);
  let cv = BADGE_CV.get(key);
  if (!cv) {
    cv = document.createElement('canvas'); cv.width = 384; cv.height = 256;
    const c = cv.getContext('2d'); c.scale(4, 4); c.lineJoin = 'miter'; c.miterLimit = 2.2; c.lineCap = 'square';
    for (const st of art) { const p = new Path2D(st.d); if (st.fill) { c.fillStyle = st.fill; c.fill(p); } else { c.strokeStyle = st.stroke; c.lineWidth = +st.width; c.stroke(p); } }
    cv.src = 'badge:' + key; cv.badge = true;      // src: the cache key the logo code uses for images
    if (BADGE_CV.size > 60) BADGE_CV.clear();
    BADGE_CV.set(key, cv);
  }
  return cv;
}
/** Says which record a team id with no logo file stands for, so findTeamLogo(id) returns its badge. No effect for a team with a logo. */
export function noteTeam(teamVisual) {
  const id = teamVisual && teamVisual.id;
  if (!id || hasTeamLogo(id)) return;
  NOTED.set(id, teamVisual);
  const cv = badgeImage(teamVisual); if (cv) BADGE_OF.set(id, cv);
}
/**
 * Short signature for cache keys of what only a team with no logo file carries: its badge and its own three paints (a 2026 team's
 * are fixed data, a founded team's are chosen by the player). '' for a team with a logo file.
 */
export function badgeKey(teamVisual) {
  const id = teamVisual && teamVisual.id;
  if (!id || hasTeamLogo(id)) return '';
  const lv = teamVisual.livery || {};
  const k = JSON.stringify(badgeArt(teamVisual)) + [lv.base, lv.secondary, lv.accent, teamVisual.color, teamVisual.color2, identityOf(teamVisual) || ''].join('|'); let h = 0x811c9dc5; for (let i = 0; i < k.length; i++) { h ^= k.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}
/** Key of a team visual's logo in the team logo tables: the logo of its look while one applies (visual.logo), otherwise the team id. */
export function teamLogoKey(teamVisual) {
  const k = teamVisual && teamVisual.logo, A = ASSETS;
  return k && ((A.TEAM_LOGO_PNG && A.TEAM_LOGO_PNG[k]) || (A.TEAM_LOGO_LIGHT_PNG && A.TEAM_LOGO_LIGHT_PNG[k])) ? k : (teamVisual && teamVisual.id);
}
/**
 * The mark of a look (update 10), as delivered in the team logo tables: { img, tint, aspect }. symbol: true = the symbol alone
 * (look.mark), otherwise the full logo (look.logo). kind: 'gold' (the true colours, default) | 'white'. While the look has no
 * file yet the partner's own wordmark stands in, in the look's accent. null when nothing is loaded yet (the file is queued).
 */
export function lookMark(look, symbol, kind) {
  if (!look) return null;
  const A = ASSETS, tab = kind === 'white' ? A.TEAM_LOGO_WHITE_PNG : A.TEAM_LOGO_LIGHT_PNG;
  const key = symbol && look.mark && tab && tab[look.mark] ? look.mark : look.logo;
  const u = tab && tab[key];
  if (u) { const img = want(u); if (img) return { img, tint: null, aspect: inkAspect(img), symbol: key === look.mark }; if (img === undefined) return null; }
  const img = look.brand ? findLogo(look.brand, 'white') : null;
  return img ? { img, tint: kind === 'white' ? null : look.livery.accent, aspect: inkAspect(img), symbol: false, wordmark: true } : null;
}
/**
 * 2D: the mark of a look centred on the origin of ctx, fitted into w x h (o.hc = taller box for a compact mark). o.symbol = the
 * symbol alone, o.word = the partner's wordmark in the look's accent, o.kind as lookMark, o.tint = one colour instead of the true ones.
 * Returns false while the file is on its way.
 */
export function placeLookMark(ctx, look, w, h, o = {}) {
  if (!look) return false;
  let m = null;
  if (o.word) { const img = look.brand ? findLogo(look.brand, 'white') : null; if (img) m = { img, tint: o.kind === 'white' ? null : look.livery.accent, aspect: inkAspect(img) }; }
  else m = lookMark(look, !!o.symbol, o.kind);
  if (!m) return false;
  const tint = o.tint || m.tint, src = tint ? tinted(m.img, tint) : m.img, b = inkBox(m.img), [dw, dh] = fitBox(m.aspect, w, h, o.hc);
  ctx.drawImage(src, b[0] * src.width, b[1] * src.height, b[2] * src.width, b[3] * src.height, -dw / 2, -dh / 2, dw, dh);
  return true;
}

// Display names for the text wordmark of a brand that has no artwork yet. js/data/sponsors.js fills in the rest when it is there.
const BRAND_NAME = {
  twgai: 'TWG AI', allwyn: 'allwyn', rokt: 'ROKT', visitqatar: 'visit QATAR', msccruises: 'MSC', stephens: 'Stephens', zoomex: 'ZOOMEX',
  orion180: 'ORION180', playngo: "PLAY'N GO", ambipar: 'ambipar', cadillac: 'Cadillac', haasautomation: 'HAAS',
};
retryImport('./data/sponsors.js', import.meta.url).then(m => { for (const b of m.BRANDS || []) if (b && b.id && b.name && !BRAND_NAME[b.id]) BRAND_NAME[b.id] = b.name; }).catch(() => { /* optional */ });
/**
 * Is this brand still with the team? partners = teamVisual.livery.partners (active brand ids); absent = the real 2026 grid, everyone stays.
 */
export function partnerActive(teamVisual, brand) {
  const list = teamVisual && teamVisual.livery && teamVisual.livery.partners;
  if (!Array.isArray(list)) return true;
  const id = brandId(brand) || norm(brand);
  return list.some(b => (brandId(b) || norm(b)) === id);
}
export function brandName(id) { return BRAND_NAME[id] || BRAND_NAME[norm(id)] || String(id || ''); }

/** Loads the real logo files and the fonts used by the painters. Safe to call many times. */
export function preloadLiveryAssets() {
  if (assetsPromise) return assetsPromise;
  assetsPromise = (async () => {
    const urls = new Set();
    const add = u => { if (typeof u === 'string' && u) urls.add(resolveAsset(u)); };
    // dry run: paint every livery on a small canvas and record which logo files it asks for
    COLLECT = urls;
    try {
      const cv = document.createElement('canvas'); cv.width = cv.height = 128;
      for (const t of TEAMS) { try { paintInto(cv, t, ['0']); } catch (e) { /* ignore */ } }
      for (const id of Object.keys(TEAM_LOOKS)) for (const lk of Object.keys(TEAM_LOOKS[id])) {      // and every look a team can carry
        const t = teamById[id]; if (!t) continue;
        try { paintInto(cv, Object.assign({}, t, { look: lk, logo: TEAM_LOOKS[id][lk].logo }), ['0']); } catch (e) { /* ignore */ }
        for (const kind of ['gold', 'white']) { lookMark(TEAM_LOOKS[id][lk], false, kind); lookMark(TEAM_LOOKS[id][lk], true, kind); }
      }
      for (const [k, v] of EXTRA_KEYS) { if (v === 'team' || v === 'team-white') findTeamLogo(k, v === 'team' ? 'color' : 'white'); else findLogo(k, v); }
      findLogo('pirelli'); findLogo('pzero', 'white'); findLogo('pirelli-wordmark', 'white');
      cv.width = cv.height = 1;
    } finally { COLLECT = null; }
    // Official Perplexity marks always (helmet crown)
    for (const n of ['perplexity-mark-offblack', 'perplexity-wordmark-offblack', 'perplexity-mark-offwhite', 'perplexity-wordmark-offwhite']) add('./assets/brand/' + n + '.png');
    const jobs = [...urls].map(u => loadImg(u));
    if (typeof document !== 'undefined' && document.fonts && document.fonts.load) {
      for (const f of ["800 40px 'Saira Condensed'", "700 40px 'Saira Condensed'", "900 40px 'Titillium Web'", "700 40px 'Titillium Web'", "italic 700 40px 'Titillium Web'"]) {
        jobs.push(document.fonts.load(f).catch(() => null));
      }
    }
    await Promise.race([Promise.all(jobs), new Promise(r => setTimeout(r, 9000))]);
    PRELOADED = true;
  })();
  return assetsPromise;
}

/**
 * Loads every logo a team visual needs on the car (its slots, whatever brands are in them). Resolves when a paint of that
 * visual will find all its files. getLivery() does this by itself and repaints; call it when you paint a canvas yourself.
 */
export async function ensureLiveryAssets(teamVisual) {
  await preloadLiveryAssets();
  const cv = document.createElement('canvas'); cv.width = cv.height = 256;
  for (let pass = 0; pass < 3; pass++) {
    const miss = paintInto(cv, teamVisual, ['0']);
    const todo = [...miss].filter(u => !IMG.has(u));
    if (!todo.length) break;
    await Promise.race([Promise.all(todo.map(loadImg)), new Promise(r => setTimeout(r, 9000))]);
  }
  cv.width = cv.height = 1;
}

// tinted copies of single-colour logos (cached)
const TINT = new Map();
function tinted(img, color) {
  const key = img.src + '|' + color;
  if (TINT.has(key)) return TINT.get(key);
  const w = Math.min(1024, img.naturalWidth || img.width || 256), h = Math.max(1, Math.round(w * (img.naturalHeight || img.height || 256) / (img.naturalWidth || img.width || 256)));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d');
  x.drawImage(img, 0, 0, w, h); x.globalCompositeOperation = 'source-in'; x.fillStyle = color; x.fillRect(0, 0, w, h);
  TINT.set(key, c); return c;
}
// mean colour of the outer rim of an artwork's shape ([r, g, b], or null when it cannot be read). cached.
const RIM = new Map();
function rimColor(img) {
  const key = img.src || img;
  if (RIM.has(key)) return RIM.get(key);
  let out = null;
  try {
    const n = 96, c = document.createElement('canvas'); c.width = c.height = n;
    const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(img, 3, 3, n - 6, n - 6);
    const d = x.getImageData(0, 0, n, n).data, al = (px, py) => (px < 0 || py < 0 || px >= n || py >= n ? 0 : d[(py * n + px) * 4 + 3]);
    let r = 0, g = 0, b = 0, k = 0;
    for (let py = 0; py < n; py++) for (let px = 0; px < n; px++) {
      if (al(px, py) < 200) continue;
      if (al(px - 3, py) > 40 && al(px + 3, py) > 40 && al(px, py - 3) > 40 && al(px, py + 3) > 40) continue;
      const i = (py * n + px) * 4; r += d[i]; g += d[i + 1]; b += d[i + 2]; k++;
    }
    if (k > 12) out = [r / k, g / k, b / k];
  } catch (e) { out = null; }
  RIM.set(key, out); return out;
}
// ink bounding box of an image (fraction), so logos with clear space are placed tight. cached.
const INK = new Map();
let INK_CV = null, INK_CTX = null;
export function inkBox(img) {
  const key = img.src || img;
  if (INK.has(key)) return INK.get(key);
  let box = [0, 0, 1, 1];
  try {
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    const k = Math.min(1, 256 / Math.max(iw, ih)), w = Math.max(4, Math.round(iw * k)), h = Math.max(4, Math.round(ih * k));
    if (!INK_CV) {
      INK_CV = document.createElement('canvas');
      INK_CV.width = INK_CV.height = 256;
      INK_CTX = INK_CV.getContext('2d', { willReadFrequently: true });
    }
    INK_CTX.clearRect(0, 0, w, h);
    INK_CTX.drawImage(img, 0, 0, w, h);
    const d = INK_CTX.getImageData(0, 0, w, h).data;
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let j = 0; j < h; j++) {
      const row = j * w * 4;
      for (let i = 0; i < w; i++) {
        if (d[row + i * 4 + 3] > 10) {
          if (i < x0) x0 = i;
          if (i > x1) x1 = i;
          if (j < y0) y0 = j;
          y1 = j;
        }
      }
    }
    if (x1 >= x0 && y1 >= y0) {
      x0 = Math.max(0, x0 - 1); y0 = Math.max(0, y0 - 1); x1 = Math.min(w - 1, x1 + 1); y1 = Math.min(h - 1, y1 + 1);   // never shave the artwork
      box = [x0 / w, y0 / h, (x1 - x0 + 1) / w, (y1 - y0 + 1) / h];
    }
  } catch (e) { /* tainted or not decodable: keep full box */ }
  INK.set(key, box); return box;
}

// ---------------------------------------------------------------------------------------------------------
// Colour helpers
// ---------------------------------------------------------------------------------------------------------
function rgbOf(hex) {
  let h = String(hex || '#000').trim().replace('#', '');
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  const n = parseInt(h.slice(0, 6), 16);
  return Number.isFinite(n) ? [(n >> 16) & 255, (n >> 8) & 255, n & 255] : [0, 0, 0];
}
const hexOf = (r, g, b) => '#' + [r, g, b].map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
const LIN_LUT = new Float32Array(256);
for (let i = 0; i < 256; i++) { const v = i / 255; LIN_LUT[i] = v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }
const lin = u => { const idx = u <= 0 ? 0 : (u >= 255 ? 255 : Math.round(u)); return LIN_LUT[idx]; };
const lumRGB = (r, g, b) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
const lumHex = hex => { const c = rgbOf(hex); return lumRGB(c[0], c[1], c[2]); };
const ratio = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
export function shade(hex, k) { const c = rgbOf(hex); return hexOf(c[0] * k, c[1] * k, c[2] * k); }
export function mixHex(a, b, t) { const p = rgbOf(a), q = rgbOf(b); return hexOf(p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t); }
const L_WHITE = 1, L_BLACK = lumHex('#111111');

// ---------------------------------------------------------------------------------------------------------
// Paint-shop placement of a brand logo on any 2D canvas (the car atlas, helmets, race suits, team kit)
// ---------------------------------------------------------------------------------------------------------
/** What is already painted under a w x h rectangle centred on the origin of the current transform: mean colour and the dark and light ends. */
export function sampleUnder(ctx, w, h, under) {
  const fallback = () => { const L = lumHex(under || '#808080'); return { hex: under || '#808080', L, lo: L, hi: L }; };
  try {
    const m = ctx.getTransform(), cv = ctx.canvas;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [px, py] of [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]]) {
      const X = m.a * px + m.c * py + m.e, Y = m.b * px + m.d * py + m.f;
      if (X < x0) x0 = X; if (X > x1) x1 = X; if (Y < y0) y0 = Y; if (Y > y1) y1 = Y;
    }
    x0 = Math.max(0, Math.floor(x0)); y0 = Math.max(0, Math.floor(y0)); x1 = Math.min(cv.width, Math.ceil(x1)); y1 = Math.min(cv.height, Math.ceil(y1));
    const W = x1 - x0, H = y1 - y0;
    if (W < 1 || H < 1) return fallback();
    const d = ctx.getImageData(x0, y0, W, H).data;
    const u = under ? rgbOf(under) : [128, 128, 128];
    // a grid over the box itself (not its bounding rectangle, which reaches well outside a rotated box)
    const NX = Math.max(4, Math.min(48, Math.round(Math.sqrt(700 * w / h)))), NY = Math.max(3, Math.min(24, Math.round(700 / NX)));
    let r = 0, g = 0, b = 0, n = 0; const ls = [];
    for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
      const px = ((i + 0.5) / NX - 0.5) * w, py = ((j + 0.5) / NY - 0.5) * h;
      const X = Math.floor(m.a * px + m.c * py + m.e) - x0, Y = Math.floor(m.b * px + m.d * py + m.f) - y0;
      if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
      const o = (Y * W + X) * 4, a = d[o + 3] / 255;
      const R = d[o] * a + u[0] * (1 - a), G = d[o + 1] * a + u[1] * (1 - a), B = d[o + 2] * a + u[2] * (1 - a);
      r += R; g += G; b += B; n++; ls.push(lumRGB(R, G, B));
    }
    if (!n) return fallback();
    ls.sort((p, q) => p - q);
    r /= n; g /= n; b /= n;
    return { hex: hexOf(r, g, b), L: lumRGB(r, g, b), lo: ls[Math.floor((n - 1) * 0.06)], hi: ls[Math.floor((n - 1) * 0.94)] };
  } catch (e) { return fallback(); }
}
// Largest logo of aspect a (w/h) inside a bw x bh box. hc = taller box allowed for compact marks (roundels, shields, stacked logos).
function fitBox(a, bw, bh, hc, pad = 0) {
  const tall = hc && hc > bh ? bh + (hc - bh) * Math.max(0, Math.min(1, (4.2 - a) / 2.6)) : bh;
  const h = Math.min(tall / (1 + 2 * pad), bw / (a + 2.5 * pad));  // drawPlate has 1.25x padding at each end
  return [a * h, h];
}
/** Size [w, h] a brand's logo takes when fitted into a bw x bh box (hc = taller box for compact marks), from its known aspect. */
export function brandFit(brand, bw, bh, hc, mark) { return fitBox(mark ? brandShape(brand, bw, bh, { hc, mark }).aspect : brandAspect(brand), bw, bh, hc); }
// Full logos made of a small symbol over a thin serif wordmark: the letters vanish at trim sizes, so a position that allows the
// compact mark (mark: true) always shows these brands by their official mark. A brand entry may also carry fine: true.
const FINE_WORDMARK = new Set(['patekphilippe', 'audemarspiguet', 'jaegerlecoultre', 'kering']);
const fineMark = (bid, e) => !!(e && e.mark && (e.fine || FINE_WORDMARK.has(bid)));
function wantsMark(bid, e, bw, tallH, o) {
  return !!(e && e.mark && (o.mark === 'always' || (o.mark && (fineMark(bid, e) || bw / e.aspect < 0.5 * Math.min(tallH, bw / (e.markAspect || 1))))));
}
/** What placeBrand() will draw for a brand in a bw x bh box: { mark (the compact mark is used), aspect (width / height of it) }. */
export function brandShape(brand, bw, bh, o = {}) {
  const bid = brandId(brand), e = bid ? BRAND_LOGO[bid] : null;
  if (!e) return { mark: false, aspect: brandAspect(brand) };
  const mark = wantsMark(bid, e, bw, o.hc && o.hc > bh ? o.hc : bh, o);
  return { mark, aspect: mark ? (e.markAspect || 1) : brandAspect(brand) };
}
function roundRect(c, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  c.beginPath(); c.moveTo(x + r, y); c.lineTo(x + w - r, y); c.arcTo(x + w, y, x + w, y + r, r); c.lineTo(x + w, y + h - r); c.arcTo(x + w, y + h, x + w - r, y + h, r);
  c.lineTo(x + r, y + h); c.arcTo(x, y + h, x, y + h - r, r); c.lineTo(x, y + r); c.arcTo(x, y, x + r, y, r); c.closePath();
}
const PLATE_PAD = 0.24;       // clear space around a logo on a backing panel, as a fraction of the logo height
function drawPlate(c, w, h, color, surfL) {
  const p = PLATE_PAD * h, W = w + 2 * p * 1.25, H = h + 2 * p;
  roundRect(c, -W / 2, -H / 2, W, H, H * 0.16);
  c.fillStyle = color; c.fill();
  if (ratio(lumHex(color), surfL) < 1.35) { c.lineWidth = Math.max(H * 0.012, 0.0008); c.strokeStyle = lumHex(color) > 0.4 ? 'rgba(0,0,0,0.22)' : 'rgba(255,255,255,0.28)'; c.stroke(); }
}
// Official lockups that stack a symbol over the wordmark: the wordmark part alone (fraction of the file) is what teams run in wide spots.
const WORDMARK = { petronas: [0, 0.868, 1, 0.132] };
function drawInk(c, img, w, h, tint, crop) {
  const box = crop || inkBox(img), src = tint ? tinted(img, tint) : img;
  const fw = src.naturalWidth || src.width, fh = src.naturalHeight || src.height;
  c.drawImage(src, box[0] * fw, box[1] * fh, box[2] * fw, box[3] * fh, -w / 2, -h / 2, w, h);
}
const inkAspect = img => { const b = inkBox(img); return ((img.naturalWidth || img.width) * b[2]) / ((img.naturalHeight || img.height) * b[3]); };
// Text wordmark for a brand with no artwork: cap height fitted to the box, never squeezed.
function drawWordmark(c, str, bw, bh, color) {
  c.save();
  const k = 1 / 100; c.scale(k, k);
  c.font = `800 100px ${FONT_TXT}`; c.textAlign = 'center'; c.textBaseline = 'alphabetic';
  const w0 = Math.max(1, c.measureText(str).width), cap = 70;
  const s = Math.min(bh * 100 / cap, bw * 100 / w0);
  c.scale(s, s); c.fillStyle = color; c.fillText(str, 0, cap / 2);
  c.restore();
  return [w0 * s / 100, cap * s / 100];
}
// contrast of an artwork variant against a surface luminance
function artContrast(e, variant, L) {
  if (variant === 'white') return ratio(L_WHITE, L);
  if (variant === 'black') return ratio(L_BLACK, L);
  const ink = e && e.inks && e.inks[0];
  return ink ? ratio(lumHex(ink), L) : 3;
}

/**
 * Draws a brand's logo centred on the origin of the current transform (x right, y down), fitted into a bw x bh box.
 * o: hc (taller box for compact marks), surface (hex of the paint under it; sampled from the canvas when absent), under (colour
 * behind transparent canvas areas), mark (prefer the compact mark when the full logo would be tiny), plate (false = never,
 * hex = always that panel), prefer ('color' | 'mono').
 * Returns { ok, w, h, pending } where pending means the file is still loading (it was queued; paint again when it is in).
 */
export function placeBrand(ctx, brand, bw, bh, o = {}) {
  if (!brand || !(bw > 0) || !(bh > 0)) return { ok: false };
  const bid = brandId(brand), e = bid ? BRAND_LOGO[bid] : null;
  if (!e) return placeLegacy(ctx, brand, bw, bh, o);
  const tallH = o.hc && o.hc > bh ? o.hc : bh;
  const useMark = wantsMark(bid, e, bw, tallH, o);
  const get = useMark ? brandMark : brandLogo;
  const crop = !useMark && WORDMARK[bid] && bw / tallH > 2.5 ? WORDMARK[bid] : null;
  let a = useMark ? (e.markAspect || 1) : crop ? e.aspect * crop[2] / crop[3] : e.aspect;
  let [w, h] = fitBox(a, bw, bh, o.hc);
  const s = o.surface ? (L => ({ hex: o.surface, L, lo: L, hi: L }))(lumHex(o.surface)) : sampleUnder(ctx, w * 1.06, h * 1.3, o.under);
  const popt = o.prefer ? { prefer: o.prefer } : {};
  let art = get(bid, s.hex, popt), plate = art.plate || null;
  // keepColor: the brand only ever runs its full-colour artwork. A badge with its own solid outer shape needs no panel behind it.
  const solid = !!(e.keepColor && e.badge);
  if (e.keepColor && art.variant !== 'color') { const full = get(bid, s.hex, { variant: 'color' }); if (full && full.url) art = full; }
  if (solid) plate = null;
  if (!plate && art.variant === 'color' && !e.keepColor && !e.badge && !e.official && !o.prefer && !/-reversed\./.test(art.url || '')) {
    // a colour logo that only just reads on this paint (red on black, blue on navy): the paint shop runs the one-colour version
    const cc = Math.min(artContrast(e, 'color', s.lo), artContrast(e, 'color', s.hi)), mv = ratio(L_WHITE, s.L) >= ratio(s.L, L_BLACK) ? 'white' : 'black';
    const mc = Math.min(artContrast(e, mv, s.lo), artContrast(e, mv, s.hi));
    if (cc < (s.L > 0.6 ? 2.6 : 4.6) && mc > cc * 1.7 && (useMark ? e[mv === 'white' ? 'markWhite' : 'markBlack'] : e[mv])) {
      const alt = get(bid, s.hex, { variant: mv });
      if (alt && alt.variant === mv) art = alt;
    }
  }
  if (!plate && o.plate !== false && !solid) {
    const worst = Math.min(artContrast(e, art.variant, s.lo), artContrast(e, art.variant, s.hi));
    const busy = ratio(s.hi, s.lo) > 1.8;
    if ((busy && worst < 2.0) || (!busy && art.variant !== 'color' && worst < 1.7)) plate = e.plate || (s.L > 0.22 ? '#111111' : '#ffffff');
  }
  if (typeof o.plate === 'string') plate = o.plate;
  if (o.plate === false) plate = null;
  if (plate) art = get(bid, plate, {});
  const img = want(art.png || art.url);
  if (img === undefined) return { ok: false, pending: true };
  if (img === null) return placeLegacy(ctx, brand, bw, bh, o);
  if (crop) a = ((img.naturalWidth || img.width) * crop[2]) / ((img.naturalHeight || img.height) * crop[3]);
  else if (art.box) { a = (art.aspect || a) * art.box[2] / art.box[3]; INK.set(img.src, art.box); } else a = inkAspect(img);
  [w, h] = fitBox(a, bw, bh, o.hc, plate ? PLATE_PAD : 0);
  if (plate) drawPlate(ctx, w, h, plate, s.L);
  else if (solid && o.keyline !== false) {
    // a badge whose outer shape is close to the paint under it (an orange square on papaya, a navy oval on navy) keeps the thin
    // keyline of its sticker, so the shape still reads. The artwork itself is untouched.
    const rim = rimColor(img), su = rgbOf(s.hex);
    if (rim && Math.abs(rim[0] - su[0]) + Math.abs(rim[1] - su[1]) + Math.abs(rim[2] - su[2]) < 175) {
      const t = h * 0.05; w -= 2 * t * w / h; h -= 2 * t;
      drawInk(ctx, img, w + 2 * t, h + 2 * t, s.L > 0.5 ? '#111111' : '#ffffff', crop);
    }
  }
  drawInk(ctx, img, w, h, null, crop);
  return { ok: true, w, h, plate: plate || null, variant: art.variant };
}
// Brands that are not in the brand manifest yet: the older logo files of js/data/assets.js (and team crests), then a clean text wordmark.
function placeLegacy(ctx, brand, bw, bh, o) {
  const s0 = o.surface ? (L => ({ hex: o.surface, L, lo: L, hi: L }))(lumHex(o.surface)) : sampleUnder(ctx, Math.min(bw, bh * 3.2) * 1.06, bh * 1.3, o.under);
  const onWhite = ratio(L_WHITE, s0.L) >= 3, dark = s0.L < 0.12, busy = ratio(s0.hi, s0.lo) > 1.8;
  let url = null, plate = null;
  const white = logoURL(brand, 'white', true), col = logoURL(brand);
  if (dark) url = white || logoURL(brand, 'dark', true) || col;
  else if (!onWhite) url = col;
  else if (white) url = white;
  else if (col) { url = col; plate = '#ffffff'; }
  if (url && !plate && busy && o.plate !== false) { plate = (url === white) ? '#111111' : '#ffffff'; }
  if (url && dark && url === col && !white && o.plate !== false) plate = '#ffffff';
  if (typeof o.plate === 'string') plate = o.plate;
  if (url) {
    const img = want(url);
    if (img === undefined) return { ok: false, pending: true };
    if (img) {
      const [w, h] = fitBox(inkAspect(img), bw, bh, o.hc, plate ? PLATE_PAD : 0);
      if (plate) drawPlate(ctx, w, h, plate, s0.L);
      drawInk(ctx, img, w, h);
      return { ok: true, w, h, plate };
    }
  }
  let color = onWhite ? '#ffffff' : '#111111';
  if (busy && o.plate !== false) { plate = onWhite ? '#111111' : '#ffffff'; color = onWhite ? '#ffffff' : '#111111'; }
  const str = brandName(brand);
  if (plate) {
    // measure first so the panel hugs the wordmark
    ctx.save(); ctx.globalAlpha = 0; const [tw, th] = drawWordmark(ctx, str, bw / (1 + 0.2), bh / (1 + 2 * PLATE_PAD), color); ctx.restore();
    drawPlate(ctx, tw, th, plate, s0.L);
    drawWordmark(ctx, str, bw / (1 + 0.2), bh / (1 + 2 * PLATE_PAD), color);
    return { ok: true, w: tw, h: th, plate, text: true };
  }
  const [tw, th] = drawWordmark(ctx, str, bw, bh * 0.86, color);
  return { ok: true, w: tw, h: th, text: true };
}
/** A colour that reads on a surface: the wanted one when it has contrast, otherwise white or near black. */
export function readableOn(color, surfL, min = 2.2) {
  if (color && ratio(lumHex(color), surfL) >= min) return color;
  return ratio(L_WHITE, surfL) >= ratio(L_BLACK, surfL) ? '#ffffff' : '#111111';
}

// ---------------------------------------------------------------------------------------------------------
// Painter
// ---------------------------------------------------------------------------------------------------------
let carbonTile = null;
function carbonPattern(ctx) {
  if (!carbonTile) {
    const c = document.createElement('canvas'); c.width = c.height = 16; const x = c.getContext('2d');
    x.fillStyle = '#0b0b0d'; x.fillRect(0, 0, 16, 16);
    for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
      const on = ((i + j) & 3) < 2;
      x.fillStyle = on ? '#18181c' : '#08080a'; x.fillRect(i * 4, j * 4, 4, 4);
      x.fillStyle = on ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.2)'; x.fillRect(i * 4, j * 4, 4, 1);
    }
    carbonTile = c;
  }
  return ctx.createPattern(carbonTile, 'repeat');
}

// Safe area of every car slot for a brand other than the real one: frame(s), centre, box [width, height, height for compact marks] in metres.
// f: 'S' both side views, 'T' top view, 'TB' top view on both sides of the centre line, 'W' rear wing from behind,
// 'HB' both halo arms, 'M' mirror housings. A team painter can move a slot to suit its paint (slot() call or TEAM_GEOM).
const GEOM = {
  sidepod: { f: 'S', at: [0.01, 0.382], box: [0.54, 0.105, 0.135], rot: 23 },          // prime position: flat outer CAD sidepod flank, following the downwash shoulder
  sidepodLower: { f: 'S', at: [0.319, 0.549], box: [0.176, 0.040, 0.054], mark: true },
  engineCover: { f: 'S', at: [-0.84, 0.661], box: [0.55, 0.101, 0.138], compact: { at: [-0.795, 0.658], box: [0.30, 0.094, 0.175] } },
  engineCoverRear: { f: 'S', at: [-0.93, 0.522], box: [0.268, 0.051, 0.058] },
  airbox: { f: 'S', at: [-0.639, 0.912], box: [0.272, 0.046, 0.057], compact: { at: [-0.605, 0.919], box: [0.19, 0.065, 0.099] } },
  chassis: { f: 'S', at: [1.151, 0.51], box: [0.355, 0.06, 0.118] },
  cockpit: { f: 'S', at: [-0.286, 0.642], box: [0.202, 0.051, 0.087] },
  noseSide: { f: 'S', at: [2.19, 0.352], box: [0.24, 0.042, 0.06], rot: -8, compact: { at: [2.17, 0.358], box: [0.10, 0.05, 0.07], rot: 0 } },
  rwEndplate: { f: 'S', at: [-2.25, 0.795], box: [0.462, 0.077, 0.179] },
  rwEndplateLower: { f: 'S', at: [-2.29, 0.624], box: [0.363, 0.044, 0.057] },
  fwEndplate: { f: 'S', at: [2.365, 0.167], box: [0.361, 0.061, 0.081] },
  floor: { f: 'S', at: [0.25, 0.165], box: [0.353, 0.034, 0.045] },
  // a long wordmark runs along the nose (wide); a compact logo sits across it and reads from the front
  nose: { f: 'T', at: [1.72, 0], box: [0.27, 0.065, 0.19], rot: 90, wide: { at: [1.74, 0], box: [0.70, 0.11, 0.11], rot: 0 },
    tight: { at: [1.82, 0], box: [0.58, 0.11, 0.11], rot: 0 } },     // tight: the long wordmark when noseUpper is filled behind it
  // The broad leading plane and first flap have separate, parallel runs of unbroken paint.
  frontWing: { f: 'TB', at: [2.725, 0.43], box: [0.43, 0.11, 0.125], rot: 90, sweep: 22 },
  rearWing: { f: 'W', at: [0, 0.916], box: [0.94, 0.065, 0.068] },
  halo: { f: 'HB', at: [0.128, 0.287], box: [0.27, 0.025, 0.026], mark: true },
  mirror: { f: 'M', at: [0, 0.004], box: [0.114, 0.021, 0.024], mark: true },
  // ---- update 2
  // Follow the fin with a wordmark. Keep badges upright on the flat patch just above the engine cover.
  engineFin: { f: 'S', at: [-1.115, 0.857], box: [0.255, 0.046, 0.062], rot: 17, compact: { at: [-1.115, 0.865], box: [0.062, 0.062], rot: 0 } },
  frontWingFlap: { f: 'TB', at: [2.546, 0.427], box: [0.422, 0.091, 0.098], rot: 90, sweep: 22 },
  rearWingBack: { f: 'W', at: [0, 0.835], box: [0.74, 0.049, 0.053] },
  // Deck partners read together from above the driver. Slots farther up the nose face forward.
  chassisTop: { f: 'T', at: [1.137, 0], box: [0.305, 0.058, 0.067], rot: -90 },
  headrest: { f: 'T', at: [-0.100, 0], box: [0.156, 0.029, 0.032], rot: 90 },            // between the helmet rim and the inlet supports
  // The two separate usable surfaces on each side: the tapered downwash ramp and flat inlet shoulder.
  sidepodTop: { f: 'TS', at: [-0.17, 0.479], box: [0.39, 0.091, 0.112], rot: 4 },
  sidepodShoulder: { f: 'TS', at: [0.301, 0.482], box: [0.46, 0.128, 0.164] },
  bargeboard: { f: 'B', at: [0, -0.025], box: [0.17, 0.05, 0.075], mark: true },       // outer floor fence ahead of the sidepod
  // ---- update 5. The spine of the nose from the tip back: noseTip, the race number, nose, noseUpper, the team's own mark, chassisTop.
  // The number is never moved or covered: the two new positions take the clear paint ahead of it and behind the main logo.
  noseTip: { f: 'T', at: [2.66, 0], box: [0.17, 0.05, 0.085], rot: 90, mark: true, wide: { at: [2.69, 0], box: [0.36, 0.06, 0.06], rot: 0 } },
  noseUpper: { f: 'T', at: [1.44, 0], box: [0.247, 0.05, 0.075], rot: 90, mark: true },
  // ---- update 11. Six more, each on paint no other position uses.
  noseFlank: { f: 'S', at: [1.90, 0.361], box: [0.206, 0.042, 0.055] },                   // flank of the nose behind noseSide, between the wishbone legs
  haloSide: { f: 'HS', at: [0.34, 0], box: [0.30, 0.028, 0.029], mark: true },
  sidepodInlet: { f: 'S', at: [0.508, 0.558], box: [0.126, 0.034, 0.04], mark: true },
  fwEndplateInner: { f: 'FI', at: [2.38, 0.232], box: [0.26, 0.045, 0.05] },            // inside of the endplate, above the flap tips (frame FI)
  rearCrash: { f: 'S', at: [-2.26, 0.455], box: [0.22, 0.045, 0.055] },                 // lower foot of the rear wing endplate (reads cleanly from TV rear 3/4)
  rearWingMain: { f: 'T', at: [-2.105, 0], box: [0.80, 0.09, 0.11], rot: 90 },          // upper surface of the main plane, ahead of the flaps
  // ---- update 16. Five positions the onboard camera reads, each on a surface no other position uses.
  // The front hoop of the halo, on the face towards the driver (frame HF): centre, and left and right of it as he sees them. The
  // halo position itself stays on top of the arms beside the cockpit, haloSide on their outer flanks.
  haloFront: { f: 'HF', at: [0, 0.0012], box: [0.168, 0.020, 0.020], mark: true },
  haloFrontLeft: { f: 'HF', at: [-0.158, 0], box: [0.096, 0.012, 0.015], mark: true },
  haloFrontRight: { f: 'HF', at: [0.158, 0], box: [0.096, 0.012, 0.015], mark: true },
  // The central halo foot divides the deck up to z=1.00. A single unbroken wordmark fits just ahead of it.
  cockpitFront: { f: 'T', at: [1.041, 0], box: [0.344, 0.078, 0.08], rot: -90 },
  steeringWheel: { f: 'SW', at: [0, 0], box: [0.104, 0.017, 0.018], mark: true },      // the flat top of the detailed wheel is 20 mm deep
};
// On schemes with a badge at z=1.30, centre its neighbour between the badge and the cockpit wordmark.
const OPEN_DECK = { at: [1.17, 0] };
// Two schemes share the flat lower strip between the duct and the sidepod. Leave a 32 mm gutter
// between the rear slot and a full-width secondary wordmark, even when the rear partner changes.
const LOWER_COVER = { rear: { at: [-1.02, 0.53] }, front: [-0.71, 0.53], width: 0.288 };
const TEAM_GEOM = {
  // Ferrari: the main logo sits back by the cockpit (hp roundel), then ZYN and the shield. A long wordmark runs along the clear red
  // between the shield and the number instead, and noseUpper then takes the roundel's place (ifWide).
  ferrari: { chassis: { at: [1.21, 0.52], box: [0.236, 0.05, 0.108] }, chassisTop: { at: [1.42, 0], box: [0.24, 0.055, 0.07], rot: 90 },
    nose: { wide: { at: [1.985, 0], box: [0.54, 0.10, 0.10], rot: 0 }, tight: { at: [1.985, 0], box: [0.54, 0.10, 0.10], rot: 0 } },
    noseUpper: { at: [1.89, 0], box: [0.22, 0.05, 0.08], ifWide: { at: [1.25, 0], box: [0.26, 0.06, 0.12] } },
    noseTip: { at: [2.655, 0], box: [0.15, 0.045, 0.08], wide: { at: [2.70, 0], box: [0.31, 0.055, 0.055], rot: 0 } } },
  // Mercedes: PETRONAS by the cockpit, the star ahead of it: noseUpper sits between the star and the number, the tip marks stay
  // between the teal lines
  mercedes: { chassis: { at: [1.138, 0.565], box: [0.37, 0.05, 0.09] },
    engineCoverRear: LOWER_COVER.rear,
    noseFlank: { at: [1.93, 0.385] },                                                  // on the silver above the teal line
    nose: { at: [1.25, 0], wide: { at: [1.38, 0], box: [0.54, 0.10, 0.10], rot: 0 }, tight: { at: [1.38, 0], box: [0.54, 0.10, 0.10], rot: 0 } }, chassisTop: { at: [1.80, 0], box: [0.20, 0.05, 0.07], rot: 90 },
    noseUpper: { at: [2.215, 0], box: [0.17, 0.045, 0.07] },
    noseTip: { at: [2.70, 0], box: [0.115, 0.04, 0.07], wide: { at: [2.735, 0], box: [0.31, 0.05, 0.05], rot: 0 } } },
  // Red Bull: a compact mark on the blue just ahead of the number, a long wordmark along the yellow tip
  redbull: { chassisTop: { ...OPEN_DECK, box: [0.27, 0.05, 0.062] },
    engineCoverRear: LOWER_COVER.rear,
    noseTip: { at: [2.495, 0], box: [0.17, 0.05, 0.075], wide: { at: [2.79, 0], box: [0.25, 0.055, 0.055], rot: 0 } } },
  mclaren: { chassisTop: { ...OPEN_DECK, box: [0.27, 0.048, 0.052] },
    noseTip: { at: [2.585, 0], box: [0.17, 0.05, 0.085], wide: { at: [2.615, 0], box: [0.31, 0.058, 0.058], rot: 0 } } },   // on the papaya, short of the anthracite tip
  alpine: { chassis: { at: [1.152, 0.568], box: [0.313, 0.049, 0.074] },
    chassisTop: { at: [1.29, 0], box: [0.24, 0.055, 0.07], rot: 90 } },                      // between the Alpine name and the nose partners
  // Gucci Racing Alpine (the look 'gucci'): every position stays clear of the web stripe, the pinstripe and the painted marks
  'alpine/gucci': {
    sidepod: { at: [0.01, 0.382], box: [0.54, 0.105, 0.135], rot: 23 },                // clean outer CAD sidepod flank
    engineCover: { at: [-1.018, 0.652], box: [0.264, 0.084, 0.114] },
    rwEndplate: { at: [-2.221, 0.795], box: [0.427, 0.075, 0.179] },
    chassisTop: { at: [1.29, 0], box: [0.24, 0.055, 0.07], rot: 90 },
    noseTip: { at: [2.535, 0], box: [0.16, 0.05, 0.078], wide: null },                 // across the nose between the stripe and the number
    rearWingMain: { f: 'TB', at: [-2.105, 0.27], box: [0.40, 0.085, 0.10] },           // either side of the web stripe on the centre line
  },
  audi: { chassisTop: OPEN_DECK },
  astonmartin: { chassisTop: OPEN_DECK,
    noseTip: { at: [2.66, 0], box: [0.15, 0.05, 0.08], wide: { at: [2.665, 0], box: [0.30, 0.058, 0.058], rot: 0 } } },     // inside the lime pinstripes
  williams: { chassisTop: OPEN_DECK, noseTip: { at: [2.66, 0], box: [0.145, 0.05, 0.08] },                   // inside the red pinstripes
    noseFlank: { at: [1.93, 0.39] } },                                                 // on the blue above the white and red lines
  // Haas runs its number further back (z 2.0): the long wordmark is shorter there, and shorter still with noseUpper behind it
  haas: { chassisTop: OPEN_DECK, noseFlank: { at: [1.93, 0.405], box: [0.18, 0.034, 0.05] },                  // on the white above the red line
    nose: { at: [1.66, 0], wide: { at: [1.64, 0], box: [0.50, 0.10, 0.10], rot: 0 }, tight: { at: [1.705, 0], box: [0.33, 0.10, 0.10], rot: 0 } } },
  // Racing Bulls: the bull has the yellow tip, so the partner sits across the white between the number and the yellow
  racingbulls: { noseTip: { at: [2.566, 0], box: [0.12, 0.05, 0.072], wide: null } },
  cadillac: { chassisTop: OPEN_DECK, noseFlank: { at: [1.93, 0.38] } },
};
// update 16: the car of a team named after a maker (a generic design with the badge on the tip of the nose, z 2.815 to 2.915).
// The compact noseTip logo (z 2.62 to 2.70) is clear of it as it is; the long one is shorter and ends at z 2.785, between the
// race number (to z 2.465) and the badge.
TEAM_GEOM.__badge = { noseTip: { wide: { at: [2.64, 0], box: [0.29, 0.06, 0.06], rot: 0 } } };
export const CAR_SLOT_IDS = SLOTS.filter(s => s.area === 'car').map(s => s.id);
// Supply copies for the mesh audit and editor rather than duplicating safe areas in those tools.
export function carSlotPatches(teamId) {
  const tg = TEAM_GEOM[teamId] || {};
  return Object.keys(GEOM).map(id => {
    const { f, at, box, rot = 0, sweep = 0 } = { ...GEOM[id], ...tg[id] };
    return { id, f, at: [...at], box: [...box], rot, sweep };
  });
}
// width / height of a brand's logo as far as it is known without the file (long text wordmark when there is no artwork)
function brandAspect(brand) { const b = brandId(brand), e = BRAND_LOGO[b]; if (e && WORDMARK[b]) return e.aspect * WORDMARK[b][2] / WORDMARK[b][3]; return e && e.aspect ? e.aspect : Math.max(2.2, brandName(brand).length * 0.62); }
// Shared CAD panels. A real paint scheme chooses the art and colour, not a different
// mesh: both the original and a replacement have to fit the same continuous patch.
const PANELS = new Set(['engineCover', 'engineCoverRear', 'airbox', 'fwEndplate', 'rwEndplate', 'rwEndplateLower',
  'sidepodLower', 'chassis', 'cockpit', 'noseSide', 'frontWing', 'frontWingFlap', 'rearWing', 'floor']);
// These patches can sit on either colour of a real two-tone scheme. Pick the
// variant against what is actually underneath, including for the initial partner.
const ADAPTIVE_INK = new Set(['engineCoverRear', 'floor', 'chassis', 'rwEndplateLower', 'frontWing', 'frontWingFlap']);
// Safe area of a slot for a brand on a team: { f, at, box, rot, mark }. o = what the team painter passed to slot().
function slotGeom(teamId, id, brand, o = {}, slots = null) {
  const g = GEOM[id] || {}, tg = (TEAM_GEOM[teamId] || {})[id] || {};
  const pick = k => (Object.prototype.hasOwnProperty.call(tg, k) ? tg[k] : g[k]) || null;
  const isWide = (sid, b) => { const G = GEOM[sid] || {}, TG = (TEAM_GEOM[teamId] || {})[sid] || {}; return !!(b && (Object.prototype.hasOwnProperty.call(TG, 'wide') ? TG.wide : G.wide) && brandAspect(b) > 2.7); };
  // the nose: a long wordmark gives way to a filled noseUpper behind it (tight); on a car whose long wordmark runs where
  // noseUpper would sit, noseUpper takes the place the compact logo leaves free (ifWide)
  const bA = g.mark && fineMark(brandId(brand), BRAND_LOGO[brandId(brand)]) ? (BRAND_LOGO[brandId(brand)].markAspect || 1) : brandAspect(brand);   // shape of what will be drawn
  if (PANELS.has(id)) {
    const patch = bA <= 1.6 && !tg.box && g.compact || tg;
    return { ...g, ...patch };
  }
  const wd = pick('wide'), wide = wd && bA > 2.7 ? Object.assign({}, g.wide, (id === 'nose' && slots && slots.noseUpper && pick('tight')) || wd) : null;
  if (wide) return { f: g.f, at: wide.at, box: wide.box, rot: wide.rot || 0, mark: g.mark };
  if (tg.ifWide && slots && isWide('nose', slots.nose)) return { f: g.f, at: tg.ifWide.at, box: tg.ifWide.box, rot: tg.ifWide.rot != null ? tg.ifWide.rot : g.rot || 0, mark: g.mark };
  // a roundel, shield or other compact logo may sit elsewhere in the slot, where the surface is tallest
  const cp = bA <= 1.6 ? (o.compact || (!o.box && !tg.box ? tg.compact || g.compact : null)) : null;
  if (cp) return { f: g.f, at: cp.at, box: cp.box, rot: cp.rot != null ? cp.rot : (o.rot != null ? o.rot : g.rot || 0), mark: g.mark };
  return { f: tg.f || g.f, at: o.at || tg.at || o.xy || g.at, box: o.box || tg.box || g.box, rot: o.rot != null ? o.rot : (tg.rot != null ? tg.rot : g.rot || 0), mark: g.mark, sweep: g.sweep || 0 };
}

// Top of the sidepod flank in the side views (metres, [z, y]): above this line the skin has rolled over into the top view (see POD_CHART
// in car.js), so side artwork ends here. A sidepod logo is lowered until its top edge clears the line.
const POD_TOP = [[-1.7, 0.204], [-1.5, 0.267], [-1.3, 0.305], [-1.1, 0.317], [-1.0, 0.342], [-0.9, 0.336], [-0.8, 0.358], [-0.7, 0.375], [-0.6, 0.393], [-0.5, 0.413], [-0.4, 0.428],
  [-0.3, 0.442], [-0.2, 0.456], [-0.1, 0.475], [0, 0.505], [0.1, 0.535], [0.2, 0.555], [0.3, 0.565], [0.5, 0.575], [0.62, 0.575]];
function podTopAt(z) {
  const T = POD_TOP; if (z <= T[0][0]) return T[0][1];
  for (let i = 1; i < T.length; i++) if (z <= T[i][0]) { const a = T[i - 1], b = T[i]; return a[1] + (b[1] - a[1]) * (z - a[0]) / (b[0] - a[0]); }
  return T[T.length - 1][1];
}
/** Centre height for a w x h logo at (X, Y), turned by rot degrees, so that its top edge stays 12 mm under the flank top. */
export function podFitY(X, Y, w, h, rot = 0) { return Y - Math.max(0, podOver(X, Y, w, h, rot)); }
function podOver(X, Y, w, h, rot) {
  const r = rot * Math.PI / 180, c = Math.cos(r), sn = Math.sin(r);
  let over = -1;
  for (const k of [-0.5, -0.25, 0, 0.25, 0.5]) over = Math.max(over, Y + k * w * sn + h / 2 * c - (podTopAt(X + k * w * c - h / 2 * sn) - 0.012));
  return over;
}
/**
 * Fits a w x h logo turned by rot degrees on the sidepod flank near (X, Y): under the roll-over line, above the floor edge (or above
 * the floor sponsor when there is one). Returns [centre height, scale]; the scale drops below 1 only when the flank is too shallow.
 */
export function podFit(X, Y, w, h, rot = 0, floorLogo = false) {
  const r = rot * Math.PI / 180, c = Math.cos(r), sn = Math.sin(r);
  const low = z => (floorLogo && z > 0.02 && z < 0.48) ? 0.198 : 0.156;
  let k = 1, y = Y;
  for (let i = 0; i < 16; i++) {
    const W = w * k, H = h * k;
    const yMax = Y - podOver(X, Y, W, H * 1.06, rot);
    let yMin = 0;
    for (const q of [-0.5, -0.3, -0.1, 0.1, 0.3, 0.5]) yMin = Math.max(yMin, low(X + q * W * c + H / 2 * sn) - q * W * sn + H / 2 * c);
    if (yMin <= yMax) { y = Math.min(yMax, Math.max(Y, yMin)); break; }
    y = (yMin + yMax) / 2; k *= 0.95;
  }
  return [y, k];
}

/**
 * Dev check (only when globalThis.__LIVERY_PROBE is set, see dev/fm_livery_artist-viewer mode=audit): how a mark stands out from the
 * paint under it. Returns { fx, fy, strong }: the share of the box width and height covered by clearly contrasting ink, and the
 * share of changed pixels that contrast clearly. A logo painted in the colour of its background scores low.
 */
function inkProbe(before, after, b) {
  const P = (x, y) => [b.m.a * x + b.m.c * y + b.m.e, b.m.b * x + b.m.d * y + b.m.f];
  const q = [P(b.x, b.y), P(b.x + b.w, b.y), P(b.x + b.w, b.y + b.h), P(b.x, b.y + b.h)], xs = q.map(p => p[0]), ys = q.map(p => p[1]);
  const x0 = Math.max(0, Math.floor(Math.min(...xs))), y0 = Math.max(0, Math.floor(Math.min(...ys)));
  const w = Math.min(after.width, Math.ceil(Math.max(...xs))) - x0, h = Math.min(after.height, Math.ceil(Math.max(...ys))) - y0;
  if (w < 2 || h < 2) return null;
  const A = before.getContext('2d').getImageData(x0, y0, w, h).data, B = after.getContext('2d').getImageData(x0, y0, w, h).data;
  let ch = 0, st = 0, ax = w, bx = -1, ay = h, by = -1;
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) {
    const d = Math.abs(A[i] - B[i]) + Math.abs(A[i + 1] - B[i + 1]) + Math.abs(A[i + 2] - B[i + 2]);
    if (d > 24) ch++;
    if (d > 130) { st++; if (x < ax) ax = x; if (x > bx) bx = x; if (y < ay) ay = y; if (y > by) by = y; }
  }
  return { fx: bx < 0 ? 0 : +((bx - ax + 1) / w).toFixed(2), fy: by < 0 ? 0 : +((by - ay + 1) / h).toFixed(2), strong: ch ? +(st / ch).toFixed(2) : 0 };
}

class Painter {
  constructor(canvas, team) {
    this.cv = canvas; this.ctx = canvas.getContext('2d', { willReadFrequently: true }); this.s = canvas.width / BASE; this.cur = null; this.name = '';
    this.ctx.imageSmoothingEnabled = true; this.ctx.imageSmoothingQuality = 'high';
    const lv = (team && team.livery) || {};
    this.team = team || {};
    this.slots = resolveSlots(team);
    this.partners = Array.isArray(lv.partners) ? new Set(lv.partners.map(b => brandId(b) || norm(b))) : null;
    // which paint: the design of the team's look while one applies (the default then), the 2026 car, or a generic design
    const pt = paintOf(this.team);
    this.look = pt === 'look' && LOOK_LIVERY[this.team.id] && LOOK_LIVERY[this.team.id][this.team.look] ? lookOf(this.team) : null;
    this.design = pt === 'look' || pt === 'real' ? null : pt;
    // custom = the paint is not the scheme as designed (colour override or a generic design): nothing hand-tuned to the real colours is trusted
    this.custom = !!(this.design || (lv.colors && (lv.colors.base || lv.colors.secondary || lv.colors.accent)));
    this.handled = new Set();
    // the per-team safe areas belong to the paint scheme they were laid out on, not to the generic designs
    this.geomId = this.design ? '' : this.look ? this.team.id + '/' + this.look.id : this.team.id;
    // update 16: with the maker's badge on the tip, a long wordmark in noseTip ends behind the badge
    if (!TEAM_GEOM[this.geomId] && noseBadge(NOTED.get(this.team.id) || this.team)) this.geomId = '__badge';
    this.boxes = [];        // where logos, numbers and lettering went (canvas space), so shut lines never cross them
  }
  /** Notes a box of the current drawing space as occupied by a logo. */
  mark(c, x, y, w, h) { if (w > 0 && h > 0) this.boxes.push({ m: c.getTransform(), x, y, w, h, tag: this.tag || '' }); }
  frame(name) {
    const c = this.ctx, f = FRAMES[name], s = this.s;
    if (this.cur) c.restore();
    c.save(); c.setTransform(s, 0, 0, s, 0, 0); c.beginPath(); c.rect(f.rect[0], f.rect[1], f.rect[2], f.rect[3]); c.clip();
    c.setTransform(s * f.m[0], s * f.m[1], s * f.m[2], s * f.m[3], s * f.m[4], s * f.m[5]);
    this.cur = f; this.name = name; this.mir = f.m[0] < 0 ? -1 : 1;
    return this;
  }
  done() { if (this.cur) { this.ctx.restore(); this.cur = null; } }
  style(col) { return col === 'carbon' ? carbonPattern(this.ctx) : col; }
  fill(col) {
    const c = this.ctx; c.save(); c.setTransform(this.s, 0, 0, this.s, 0, 0); c.fillStyle = this.style(col);
    const r = this.cur.rect; c.fillRect(r[0], r[1], r[2], r[3]); c.restore(); return this;
  }
  path(pts) { const c = this.ctx; c.beginPath(); c.moveTo(pts[0][0], pts[0][1]); for (let i = 1; i < pts.length; i++) c.lineTo(pts[i][0], pts[i][1]); c.closePath(); }
  /** Filled polygon. o.sym mirrors it across Y = 0 too (top view). */
  poly(pts, col, o = {}) {
    const c = this.ctx; c.fillStyle = this.style(col);
    this.path(pts); c.fill();
    if (o.sym) { this.path(pts.map(p => [p[0], -p[1]])); c.fill(); }
    return this;
  }
  /** Smooth closed shape through points (Catmull-Rom). */
  blob(pts, col, o = {}) {
    const draw = P => {
      const c = this.ctx, n = P.length; c.beginPath();
      for (let i = 0; i < n; i++) {
        const p0 = P[(i + n - 1) % n], p1 = P[i], p2 = P[(i + 1) % n], p3 = P[(i + 2) % n];
        if (i === 0) c.moveTo(p1[0], p1[1]);
        c.bezierCurveTo(p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6, p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6, p2[0], p2[1]);
      }
      c.closePath(); c.fillStyle = this.style(col); c.fill();
    };
    draw(pts); if (o.sym) draw(pts.map(p => [p[0], -p[1]]));
    return this;
  }
  rect(x0, y0, x1, y1, col, o = {}) { return this.poly([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], col, o); }
  line(pts, col, w = 0.012, o = {}) {
    const c = this.ctx; const draw = P => { c.beginPath(); c.moveTo(P[0][0], P[0][1]); for (let i = 1; i < P.length; i++) c.lineTo(P[i][0], P[i][1]); c.strokeStyle = col; c.lineWidth = w; c.lineJoin = 'round'; c.lineCap = o.cap || 'butt'; c.stroke(); };
    draw(pts); if (o.sym) draw(pts.map(p => [p[0], -p[1]]));
    return this;
  }
  /** Linear gradient fill of a polygon between two points. stops: [[t,col],...] */
  grad(pts, a, b, stops, o = {}) {
    const c = this.ctx; const g = c.createLinearGradient(a[0], a[1], b[0], b[1]); for (const s of stops) g.addColorStop(s[0], s[1]);
    c.fillStyle = g; this.path(pts); c.fill();
    if (o.sym) { const g2 = c.createLinearGradient(a[0], -a[1], b[0], -b[1]); for (const s of stops) g2.addColorStop(s[0], s[1]); c.fillStyle = g2; this.path(pts.map(p => [p[0], -p[1]])); c.fill(); }
    return this;
  }
  circle(x, y, r, col) { const c = this.ctx; c.beginPath(); c.arc(x, y, r, 0, 6.2832); c.fillStyle = col; c.fill(); return this; }
  // local upright drawing space at (X,Y): x right, y down, 1 unit = 1 metre, un-mirrored. rot (deg) is measured in car terms (from +X towards +Y of the frame).
  _local(X, Y, rot, fn) {
    const c = this.ctx, probe = typeof globalThis !== 'undefined' && globalThis.__LIVERY_PROBE, n0 = this.boxes.length;
    let before = null;
    if (probe) { before = document.createElement('canvas'); before.width = this.cv.width; before.height = this.cv.height; before.getContext('2d', { willReadFrequently: true }).drawImage(this.cv, 0, 0); }
    c.save(); c.translate(X, Y); c.scale(this.mir, -1); c.rotate(-this.mir * (rot || 0) * Math.PI / 180); fn(c); c.restore();
    if (before) for (let i = n0; i < this.boxes.length; i++) this.boxes[i].ink = inkProbe(before, this.cv, this.boxes[i]);
  }
  /** Text with cap height h (m), centred on (X,Y) by default. o: color, font, weight, italic, align, rot, maxW, outline, outlineW, skew, spacing */
  text(str, X, Y, h, o = {}) {
    str = String(str);
    this._local(X, Y, o.rot, c => {
      let color = o.color || '#fff';
      if (this.custom && !o.fixed) color = readableOn(color, sampleUnder(c, Math.min(o.maxW || h * 3, h * 3), h).L);
      const k = (h / 0.70) / 100; c.scale(k, k);
      if (o.skew || o.italic) c.transform(1, 0, -(o.skew != null ? o.skew : 0.18), 1, 0, 0);
      c.font = `${o.weight || 700} 100px ${o.font || FONT_TXT}`;
      try { c.letterSpacing = (o.spacing || 0) + 'px'; } catch (e) { /* older engines */ }
      let w = c.measureText(str).width; let sx = o.stretch || 1;
      if (o.maxW && w * k * sx > o.maxW) sx = o.maxW / (w * k);
      c.scale(sx, 1);
      c.textBaseline = 'alphabetic'; c.textAlign = o.align || 'center';
      const by = 35;                                   // baseline so the cap height is centred on Y
      if (o.outline) { c.lineWidth = (o.outlineW || 0.012) / k; c.strokeStyle = o.outline; c.lineJoin = 'round'; c.strokeText(str, 0, by); }
      c.fillStyle = color; c.fillText(str, 0, by);
      const al = o.align || 'center'; this.mark(c, al === 'left' ? 0 : al === 'right' ? -w : -w / 2, by - 78, w, 92);
    });
    return this;
  }
  /** Draws an image with ink height h (or fitted into maxW), centred. o: tint, rot, maxW, alpha, flat (ignore ink box) */
  image(img, X, Y, h, o = {}) {
    if (!img) return false;
    const box = o.crop || (o.flat ? [0, 0, 1, 1] : inkBox(img));
    const iw = (img.naturalWidth || img.width) * box[2], ih = (img.naturalHeight || img.height) * box[3];
    let w = h * iw / ih; if (o.maxW && w > o.maxW) { h *= o.maxW / w; w = o.maxW; }
    const src = o.tint ? tinted(img, o.tint) : img;
    const fw = src.naturalWidth || src.width, fh = src.naturalHeight || src.height;
    this._local(X, Y, o.rot, c => {
      if (o.alpha != null) c.globalAlpha = o.alpha;
      const ax = o.align === 'left' ? 0 : o.align === 'right' ? -w : -w / 2;
      c.drawImage(src, box[0] * fw, box[1] * fh, box[2] * fw, box[3] * fh, ax, -h / 2, w, h);
      this.mark(c, ax, -h / 2, w, h);
    });
    return true;
  }
  /** Real logo by key when the file exists, otherwise a text wordmark. o.text = fallback wordmark, o.color = wordmark colour, o.tint = recolour the logo file. */
  logo(key, X, Y, h, o = {}) {
    const img = o.img || findLogo(o.key || key, o.variant);
    // the on-dark artwork of some brands keeps a colour symbol next to white lettering: never flatten it
    if (img && o.tint && o.variant === 'white' && /-reversed\./.test(img.src || '') && !o.crop && /^#f{3}(f{3})?$/i.test(o.tint)) o = Object.assign({}, o, { tint: null });
    if (img && !o.forceText) { this.image(img, X, Y, h * (o.imgScale || 1), o); return this; }
    return this.text(o.text != null ? o.text : String(key).toUpperCase(), X, Y, h * (o.textScale || 0.82), Object.assign({ weight: 900, color: o.tint || o.color || '#fff' }, o));
  }
  num(n, X, Y, h, o = {}) { const t = this.tag; this.tag = 'num'; try { return this.text(n, X, Y, h, Object.assign({ font: FONT_NUM, weight: 800, skew: 0.16 }, o)); } finally { this.tag = t; } }

  /** A brand fitted into a box (metres) the way the paint shop would do it. See placeBrand(). */
  place(brand, X, Y, bw, bh, o = {}) {
    this._local(X, Y, o.rot, c => {
      const r = placeBrand(c, brand, bw, bh, o);
      if (r && r.ok) { const k = r.plate ? 1 + 2 * PLATE_PAD : 1; this.mark(c, -r.w * (r.plate ? 1 + 2.5 * PLATE_PAD * r.h / r.w : 1) / 2, -r.h * k / 2, r.w * (r.plate ? 1 + 2.5 * PLATE_PAD * r.h / r.w : 1), r.h * k); }
    });
    return this;
  }
  /**
   * A sponsor slot. def = the brand on the real 2026 car at this spot, drawn the hand-tuned way (X, Y, h, o as for logo(), or
   * o.draw / o.asText) while it is still there and the paint is the real scheme. Any other brand is fitted into the slot's safe
   * area: o.at (centre, default X,Y) and o.box ([w, h, compact h], default from GEOM). Empty slot: nothing, clean paint.
   */
  slot(id, def, X, Y, h, o = {}) {
    this.handled.add(id);
    const brand = this.slots[id];
    if (!brand) return this;
    this.tag = id;
    try { return this._slot(id, def, brand, X, Y, h, o); } finally { this.tag = ''; }
  }
  _slot(id, def, brand, X, Y, h, o) {
    const g = slotGeom(this.geomId, id, brand, Object.assign({ xy: [X, Y] }, o), this.slots);
    if (PANELS.has(id)) {
      const sd = Y < 0 ? -1 : 1;
      X = g.at[0]; Y = g.sweep ? sd * g.at[1] : g.at[1];
      h = Math.min(h, o.asText ? g.box[1] * 0.75 : g.box[2]);
      o = { ...o, rot: (g.rot || 0) + sd * (g.sweep || 0), maxW: Math.min(o.maxW || Infinity, g.box[0]) };
    }
    if (brand === def && !this.custom && !(ADAPTIVE_INK.has(id) && !o.asText)) {
      let k = 1;
      if (id === 'sidepod' && o.ink) {
        // the prime position: the real artwork (o.ink = its [width, height] at the height given) is scaled up to fill the flank
        const bx = o.box || GEOM.sidepod.box, [fw, fh] = fitBox(o.ink[0] / o.ink[1], bx[0], bx[1], bx[2]);
        const fit = podFit(X, Y, fw, fh, o.rot || 0, !!this.slots.floor);
        k = fh * fit[1] / o.ink[1]; Y = fit[0]; h *= k;
        if (o.maxW) o = Object.assign({}, o, { maxW: o.maxW * k * 1.03 });
      }
      if (o.draw) o.draw(this, Y, k); else if (o.asText) this.text(o.text, X, Y, h, o); else this.logo(def, X, Y, h, o);
      return this;
    }
    const box = g.box || [h * 4, h, h];
    let gy = g.at[1], rot = g.rot;
    if (id === 'sidepod') {   // follow the rising flank and stay under the line where the skin rolls over
      const asp = brandAspect(brand);
      let gx = g.at[0];
      if (asp <= 1.6) { rot = 0; gx = Math.max(gx, -0.40); }   // a roundel or shield stays upright, where the flank is deep enough for it
      else if (!rot) rot = gx < -0.1 ? 8 : GEOM.sidepod.rot;
      const [fw, fh] = fitBox(asp, box[0], box[1], box[2]);
      const [y, k] = podFit(gx, gy, fw, fh, rot, !!this.slots.floor);
      return this.place(brand, gx, y, box[0] * k, box[1] * k, { hc: box[2] * k, rot, mark: g.mark });
    }
    if (g.sweep) {   // a swept wing element: the painter's own spot gives the side, the safe area gives the line to follow
      const sd = Y < 0 ? -1 : 1, G = GEOM[id];
      return this.place(brand, G.at[0], sd * G.at[1], G.box[0], G.box[1], { hc: G.box[2], rot: (G.rot || 0) + sd * g.sweep, mark: g.mark });
    }
    return this.place(brand, g.at[0], gy, box[0], box[1], { hc: box[2], rot, mark: g.mark, surface: this.custom ? null : o.surface });
  }
  /** A small real partner logo with no slot of its own. It goes when the brand is no longer a partner of the team. */
  detail(brand, X, Y, h, o = {}) {
    if (this.partners && !this.partners.has(brandId(brand) || norm(brand))) return this;
    this.tag = 'detail:' + brand;
    try {
      if (this.custom) return this.place(brand, X, Y, o.maxW || h * 5, h, { rot: o.rot });
      return this.logo(brand, X, Y, h, o);
    } finally { this.tag = ''; }
  }
  /** The team's own mark (crest, rings, star, bull). o.kind: 'color' | 'white'; o.tint; o.img to pass the artwork. */
  ident(teamId, X, Y, h, o = {}) {
    let img = o.img || findTeamLogo(teamId, o.kind === 'white' ? 'white' : 'color'), tint = o.tint;
    if (this.custom && !o.img) {
      let L = 0.5; this._local(X, Y, o.rot, c => { L = sampleUnder(c, o.maxW || h * 2, h).L; });
      if (tint) tint = readableOn(tint, L);
      else img = findTeamLogo(teamId, ratio(L_WHITE, L) >= 3 ? 'white' : 'color') || img;
    } else if (this.custom && tint) {
      let L = 0.5; this._local(X, Y, o.rot, c => { L = sampleUnder(c, o.maxW || h * 2, h).L; });
      tint = readableOn(tint, L);
    }
    const tg = this.tag; this.tag = tg || 'ident';
    try { return this.logo(teamId, X, Y, h, Object.assign({}, o, { img, tint, text: o.text != null ? o.text : '' })); } finally { this.tag = tg; }
  }
  /**
   * The mark of the team's look fitted into a bw x bh box (metres): the full logo, or the symbol alone (o.symbol).
   * o: rot, kind ('gold' | 'white'), tint (recolour, for a repaint of the look).
   */
  emblem(look, X, Y, bw, bh, o = {}) {
    const m = lookMark(look, !!o.symbol, o.kind);
    if (!m) return this;
    let tint = o.tint || m.tint || null;
    if (this.custom) { let L = 0.5; this._local(X, Y, o.rot, c => { L = sampleUnder(c, bw, bh).L; }); tint = readableOn(tint || look.livery.accent, L); }
    const h = fitBox(m.aspect, bw, bh)[1], tg = this.tag;
    this.tag = tg || 'ident';
    try { this.image(m.img, X, Y, h, { rot: o.rot, tint }); } finally { this.tag = tg; }
    return this;
  }
  /** Colour of the paint at a point of a frame (metres), as painted so far. */
  paintAt(name, X, Y) {
    const f = FRAMES[name], s = this.s, px = Math.round(s * (f.m[0] * X + f.m[2] * Y + f.m[4])), py = Math.round(s * (f.m[1] * X + f.m[3] * Y + f.m[5]));
    const n = Math.max(1, Math.round(3 * s)), d = this.ctx.getImageData(Math.max(0, px - (n >> 1)), Math.max(0, py - (n >> 1)), n, n).data;
    let r = 0, g = 0, b = 0, k = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200) { r += d[i]; g += d[i + 1]; b += d[i + 2]; k++; }
    return k ? `rgb(${Math.round(r / k)},${Math.round(g / k)},${Math.round(b / k)})` : null;
  }
  /**
   * Auxiliary frames take the paint the part already has: the halo's flank, underside arch, and center pillar take the halo base coat,
   * and the inside of the front wing endplates takes the plain endplate paint they showed before (the point of patch FWR).
   */
  aux() {
    this.done();
    const halo = this.paintAt('H', 0.45, 0.30), plate = this.paintAt('R', 2.665, 0.135);
    if (halo) this.frame('HS').fill(halo);
    if (plate) this.frame('FI').fill(plate);
    this.done();
    this.hoopPaint(halo);
    this._haloCockpit(halo);
    this.frame('SW').fill(WHEEL_DECK); this.done();
  }
  /**
   * Paints native team halo livery trim and upright cockpit-visible branding across all three driver-facing halo surfaces:
   * upper inner eyebrow (HF), sweeping curved lower underside arch (HU), and upright center pillar + flared Y-junction (HP).
   * Explicit onboard slots (haloFront, haloFrontLeft, haloFrontRight) always retain strict priority and are drawn later by rest().
   */
  _haloCockpit(haloBase) {
    const cssToHex = (col, fb = '#16181c') => {
      if (!col || col === 'carbon') return '#151619';
      if (col[0] === '#') return col;
      const m = /^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/i.exec(String(col));
      return m ? hexOf(+m[1], +m[2], +m[3]) : fb;
    };
    const th = this.haloTheme || {};
    const baseHex = cssToHex(th.base || haloBase, '#16181c');
    const baseFill = haloBase || baseHex;
    const baseL = lumHex(baseHex);
    const rawAcc = cssToHex(th.accent || this.team.accent || this.team.color2, '#ffffff');
    const accent = ratio(lumHex(rawAcc), baseL) >= 2.2 ? rawAcc : readableOn(rawAcc, baseL, 3.0);
    const rawTrim = cssToHex(th.trim || this.team.color || accent, accent);
    const trim = ratio(lumHex(rawTrim), baseL) >= 2.2 ? rawTrim : accent;
    const ink = ratio(L_WHITE, baseL) >= ratio(L_BLACK, baseL) ? '#f7f8fa' : '#101216';
    const label = String((this.look && this.look.name) || this.team.short || this.team.name || this.team.id || '')
      .replace(/\s+F1\s+Team$/i, '').trim().toUpperCase();
    const prevTag = this.tag;
    this.tag = '';

    const drawTeamWordmark = (X, Y, maxW, h) => {
      if (this.look) {
        this.emblem(this.look, X, Y, maxW, h * 1.15);
        return;
      }
      if (!label) return;
      this.text(label, X, Y, h, { color: ink, weight: 800, spacing: 3, maxW, fixed: true });
    };

    try {
      const centerSponsor = this.slots.haloFront || this.slots.halo;
      // 1. Upper inner eyebrow (HF): crisp center sponsor (explicit haloFront, else halo fallback, else native team wordmark)
      //    plus clean side team wordmarks + tight wing underlines when explicit side slots are empty (never duplicating explicit side marks).
      this.frame('HF');
      this.line([[-0.204, -0.0112], [-0.112, -0.0112]], accent, 0.0022);
      this.line([[0.112, -0.0112], [0.204, -0.0112]], accent, 0.0022);
      if (!this.slots.haloFront) {
        if (this.slots.halo) this.place(this.slots.halo, 0, 0.0012, 0.168, 0.020, { hc: 0.020, mark: true, surface: baseHex });
        else drawTeamWordmark(0, 0.0012, 0.156, 0.018);
      }
      if (!this.slots.haloFrontLeft && centerSponsor) drawTeamWordmark(-0.158, 0.001, 0.092, 0.0115);
      if (!this.slots.haloFrontRight && centerSponsor) drawTeamWordmark(0.158, 0.001, 0.092, 0.0115);
      this.done();

      // 2. Curved lower underside arch (HU): clean native team-painted field with sleek unclipped curved accent linework
      //    (authentic Italian Tricolore ribbon for Ferrari; dual/single racing pinstripe for other teams) — zero repeated/clipped logos.
      this.frame('HU').fill(baseFill);
      if (th.tricolore) {
        // Green + white bands tucked cleanly along the smooth unclipped inner curve over the Rosso Corsa field -> clean Italian Tricolore
        this.line([[-0.224, 0.0184], [-0.088, 0.0184]], '#1a8f3c', 0.0040);
        this.line([[0.088, 0.0184], [0.224, 0.0184]], '#1a8f3c', 0.0040);
        this.line([[-0.220, 0.0144], [-0.088, 0.0144]], '#f5f5f3', 0.0040);
        this.line([[0.088, 0.0144], [0.220, 0.0144]], '#f5f5f3', 0.0040);
      } else {
        this.line([[-0.224, 0.0178], [-0.088, 0.0178]], accent, 0.0038);
        this.line([[0.088, 0.0178], [0.224, 0.0178]], accent, 0.0038);
        if (trim !== accent) {
          this.line([[-0.218, 0.0132], [-0.090, 0.0132]], trim, 0.0024);
          this.line([[0.090, 0.0132], [0.218, 0.0132]], trim, 0.0024);
        }
      }
      this.done();

      // 3. Center pillar & flared upper Y-junction (HP): clean vertical team racing spine stripe down the shaft
      //    capped cleanly at the base of the Y-junction, leaving the upper flare pure gloss team paint.
      this.frame('HP').fill(baseFill);
      this.line([[0, -0.096], [0, 0.014]], accent, 0.0085);
      if (trim !== accent) {
        this.line([[-0.008, -0.092], [-0.008, 0.008]], trim, 0.0024);
        this.line([[0.008, -0.092], [0.008, 0.008]], trim, 0.0024);
      }
      this.line([[-0.020, 0.018], [0.020, 0.018]], accent, 0.0032);
      this.done();
    } finally {
      this.tag = prevTag;
      this.done();
    }
  }
  /**
   * Frame HF (update 16) takes the paint the front hoop shows from above, column by column along the hoop, so the face towards
   * the driver looks as it did before the frame existed until one of the three positions on it is sold.
   */
  hoopPaint(fallback) {
    const f = FRAMES.H, s = this.s, c = this.ctx, r = f.rect, hf = FRAMES.HF.rect;
    const x0 = Math.floor(r[0] * s), y0 = Math.floor(r[1] * s), w = Math.ceil(r[2] * s), h = Math.ceil(r[3] * s);
    let d = null; try { d = c.getImageData(x0, y0, w, h).data; } catch (e) { d = null; }
    c.save(); c.setTransform(s, 0, 0, s, 0, 0);
    if (fallback) { c.fillStyle = fallback; c.fillRect(hf[0], hf[1], hf[2], hf[3]); }
    if (d) {
      const step = 4, q = {};
      for (let px = hf[0]; px < hf[0] + hf[2]; px += step) {
        // the point of the hoop this column shows: on the centre line, a little towards the driver
        const X = (px + step / 2 - FRAMES.HF.m[4]) / HALO_FRONT.ppm, L = hoop();
        let i = 0; while (i < L.length - 2 && L[i + 1].s < -X) i++;
        const a = L[i], b = L[i + 1], t = Math.max(0, Math.min(1, (-X - a.s) / ((b.s - a.s) || 1)));
        haloFrontAt(a.x + (b.x - a.x) * t, a.y, a.z + (b.z - a.z) * t, q);
        const z = q.cz - q.nz * 0.012, x = q.cx - q.nx * 0.012;
        const ix = Math.round(s * (f.m[0] * z + f.m[4])) - x0, iy = Math.round(s * (f.m[3] * x + f.m[5])) - y0;
        if (ix < 0 || iy < 0 || ix >= w || iy >= h) continue;
        const k = (iy * w + ix) * 4; if (d[k + 3] < 200) continue;
        c.fillStyle = `rgb(${d[k]},${d[k + 1]},${d[k + 2]})`; c.fillRect(px, hf[1], Math.min(step, hf[0] + hf[2] - px), hf[3]);
      }
    }
    c.restore();
  }
  /** Draws every filled car slot the team painter did not place itself, at the standard safe areas. */
  rest() {
    for (const id of CAR_SLOT_IDS) {
      if (this.handled.has(id)) continue;
      const brand = this.slots[id]; if (!brand) continue;
      const g = slotGeom(this.geomId, id, brand, {}, this.slots); if (!g.f) continue;
      const [X, Y] = g.at, [bw, bh, hc] = g.box, o = { hc, mark: g.mark };
      this.tag = id;
      if (g.f === 'S') { for (const f of ['R', 'L']) { this.frame(f); this.place(brand, X, Y, bw, bh, Object.assign({ rot: g.rot || 0 }, o)); } }
      else if (g.f === 'T') { this.frame('T'); this.place(brand, X, Y, bw, bh, Object.assign({ rot: g.rot || 0 }, o)); }
      else if (g.f === 'TB') { this.frame('T'); for (const s of [1, -1]) this.place(brand, X, s * Y, bw, bh, Object.assign({ rot: (g.rot || 0) + s * (g.sweep || 0) }, o)); }
      else if (g.f === 'TS') { this.frame('T'); this.place(brand, X, Y, bw, bh, Object.assign({ rot: 180 + (g.rot || 0) }, o)); this.place(brand, X, -Y, bw, bh, Object.assign({ rot: -(g.rot || 0) }, o)); }
      else if (g.f === 'B') { for (const f of ['BR', 'BL']) { this.frame(f); this.place(brand, X, Y, bw, bh, o); } }
      else if (g.f === 'W') { this.frame('W'); this.place(brand, X, Y, bw, bh, o); }
      else if (g.f === 'HB') { this.frame('H'); this.place(brand, X, Y, bw, bh, Object.assign({ rot: 180 }, o)); this.place(brand, X, -Y, bw, bh, Object.assign({ rot: 0 }, o)); }
      else if (g.f === 'M') { this.frame('M'); this.place(brand, X, Y, bw, bh, o); }
      else if (g.f === 'HS' || g.f === 'FI' || g.f === 'HF' || g.f === 'SW') { this.frame(g.f); this.place(brand, X, Y, bw, bh, Object.assign({ rot: g.rot || 0 }, o)); }
      this.done(); this.tag = '';
    }
  }
}

// ---------------------------------------------------------------------------------------------------------
// Team liveries (real 2026 schemes). Coordinates: side views (z forward, y up), top view (z forward, x to the car's left).
// Landmarks: nose 1.7..2.98, front axle 1.7, cockpit -0.35..0.6, sidepod -1.6..0.66 (top y 0.56 falling to 0.2),
// engine cover -2.0..-0.35 with fin up to y 0.93, rear axle -1.7, rear wing endplate z -2.52..-1.95 y 0.30..0.90,
// front wing endplate z 2.12..2.62 y 0.03..0.30, front wing in top view z 2.1..2.98.
// Every sponsor logo is a slot() (or a detail() for small partner marks without a slot); team marks are ident().
// ---------------------------------------------------------------------------------------------------------
const C = { carbon: 'carbon', black: '#0a0a0c', white: '#f4f4f2' };
const WHEEL_DECK = '#0c0c0e';        // the carbon of the steering wheel's top deck (frame SW)
// the team's three paints: the real ones, or the colour override of the livery (team.livery.colors)
function pal(t, d) {
  const c = (t.livery && t.livery.colors) || null;
  return c ? { base: c.base || d.base, secondary: c.secondary || d.secondary, accent: c.accent || d.accent } : d;
}
const rgba = (hex, a) => { const c = rgbOf(hex); return `rgba(${c[0]},${c[1]},${c[2]},${a})`; };

// One continuous coat, including the gutters between clipped frames. A transparent
// gutter turns into a black seam when filtered, especially on the smaller race maps.
function base(P, col, o = {}) {
  const c = P.ctx, s = P.s;
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.fillStyle = P.style(col);
  c.fillRect(0, 0, P.cv.width, P.cv.height);
  if (o.mirror) P.frame('M').fill(o.mirror);
  // cockpit opening and seat (top view) and the T-frame suit patch
  P.frame('T'); P.blob([[0.60, 0], [0.55, 0.15], [0.30, 0.215], [-0.05, 0.215], [-0.27, 0.16], [-0.33, 0], [-0.27, -0.16], [-0.05, -0.215], [0.30, -0.215], [0.55, -0.15]], '#070708');
  P.done();
  const patch = (name, col2) => { const p = PATCH[name]; c.setTransform(s, 0, 0, s, 0, 0); c.fillStyle = col2; c.fillRect(p[0] - 4, p[1] - 4, p[2] + 8, p[3] + 8); };
  const glove = o.suit2 || '#c9ccd2';
  patch('SUIT', o.suit || col); patch('SUIT2', glove);   // SUIT2 = gloves
  if (P.slots.gloves) {   // the gloves partner on the back of each hand (see gloveUV; the onboard camera looks straight at it)
    const p = PATCH.SUIT2; c.setTransform(s, 0, 0, s, s * (p[0] + p[2] / 2), s * (p[1] + p[3] / 2));
    placeBrand(c, P.slots.gloves, 70, 40, { hc: 60, surface: glove, mark: true });
  }
  patch('BLK', '#0b0b0c'); patch('WHT', '#ffffff');
}
// thin dark shut lines that every car has: nose joint, engine cover split, sidepod panel, floor shadow.
// They are painted on a layer of their own and cut away wherever a logo, number or lettering sits, so a seam never crosses artwork.
let SEAM_CV = null;
function seams(P, col = 'rgba(0,0,0,0.35)') {
  const main = P.ctx, cv = P.cv;
  let layer = null;
  if (P.boxes.length && typeof document !== 'undefined') {
    if (!SEAM_CV) SEAM_CV = document.createElement('canvas');
    if (SEAM_CV.width !== cv.width || SEAM_CV.height !== cv.height) { SEAM_CV.width = cv.width; SEAM_CV.height = cv.height; }
    layer = SEAM_CV.getContext('2d', { willReadFrequently: true }); layer.setTransform(1, 0, 0, 1, 0, 0); layer.globalCompositeOperation = 'source-over'; layer.clearRect(0, 0, cv.width, cv.height);
    P.ctx = layer;
  }
  try {
    for (const f of ['R', 'L']) {
      P.frame(f);
      P.line([[1.78, 0.2], [1.74, 0.56]], col, 0.006);
      P.line([[-0.42, 0.42], [-0.44, 0.98]], col, 0.006);
      P.line([[-1.05, 0.2], [-1.0, 0.86]], col, 0.005);
      P.line([[0.1, 0.1], [0.14, 0.56]], col, 0.005);
    }
    P.frame('T'); P.line([[1.78, -0.3], [1.78, 0.3]], col, 0.006); P.line([[-0.44, -0.3], [-0.44, 0.3]], col, 0.006);
    P.done();
    if (layer) {
      layer.globalCompositeOperation = 'destination-out'; layer.fillStyle = '#000';
      for (const b of P.boxes) { layer.setTransform(b.m); const px = b.h * 0.22, py = b.h * 0.18; layer.fillRect(b.x - px, b.y - py, b.w + 2 * px, b.h + 2 * py); }
      layer.setTransform(1, 0, 0, 1, 0, 0); layer.globalCompositeOperation = 'source-over';
    }
  } finally { P.cur = null; P.ctx = main; }
  if (layer) {
    main.save(); main.setTransform(1, 0, 0, 1, 0, 0); main.globalAlpha = 1; main.drawImage(SEAM_CV, 0, 0); main.restore();
    if (cv.width > 2048) { SEAM_CV.width = 1; SEAM_CV.height = 1; }     // do not keep a hero-size scratch canvas around
  }
}
function sides(P, fn) { P.frame('R'); fn(P, 'R'); P.frame('L'); fn(P, 'L'); P.done(); }
function top(P, fn) { P.frame('T'); fn(P); P.done(); }
function rearWing(P, fn) { P.frame('W'); fn(P); P.done(); }
function halo(P, fn, theme) { if (theme) P.haloTheme = theme; P.frame('H'); fn(P); P.done(); }

// shapes reused by several liveries (side view)
const SH = {
  rwEnd: [[-1.9, 0.26], [-1.9, 0.95], [-2.6, 0.95], [-2.6, 0.26]],
  // The outside endplate tops out at atlas Y 0.245. Leave the nose belly above it clear.
  fwEnd: [[2.08, 0.0], [2.08, 0.255], [2.68, 0.255], [2.68, 0.0]],
  floorBand: [[-2.6, 0], [3.05, 0], [3.05, 0.085], [-2.6, 0.085]],
  fin: [[-0.78, 0.86], [-0.70, 1.0], [-2.0, 1.0], [-2.0, 0.60], [-1.5, 0.66], [-1.0, 0.80]],
};
// The CAD nose deck is up to 162 mm wide per side here. The wing is below
// it, not a dark stripe tapering across the nose or over the tip badge.
export const FW_ROOT_X = 0.18;
const fwTop = [[2.05, 0.95], [2.05, FW_ROOT_X], [3.0, FW_ROOT_X], [3.0, 0.95]];   // one half of the front wing in top view (use sym)
const rwTop = [[-1.92, 0.56], [-2.6, 0.56], [-2.6, -0.56], [-1.92, -0.56]];

const COCKPIT = [[0.60, 0], [0.55, 0.15], [0.30, 0.215], [-0.05, 0.215], [-0.27, 0.16], [-0.33, 0], [-0.27, -0.16], [-0.05, -0.215], [0.30, -0.215], [0.55, -0.15]];
const hole = T => T.blob(COCKPIT, '#070708');
const AIRBOX = [[-0.36, 1.0], [-0.45, 0.85], [-0.86, 0.82], [-0.98, 1.0]];
const both = (T, fn) => { fn(1, 0); fn(-1, 180); };                 // top view: draw on both sides of the centre line (x sign, text rotation)
const teamImg = (id, kind) => findTeamLogo(id, kind);

const LIVERY = {
  // ---- Ferrari SF-26: gloss Rosso, white cockpit / airbox / front engine cover with the blue HP roundel, white number on the red tail, black wings
  ferrari(P, t, d) {
    const K = pal(t, { base: '#d80a14', secondary: '#f5f5f3', accent: '#0b0b0d' }), red = K.base, white = K.secondary, dark = K.accent;
    base(P, red, P.custom ? { suit: red, suit2: shade(red, 0.84) } : { suit: '#d30b14', suit2: '#b50d16' });
    sides(P, S => {
      S.poly([[0.62, 0.60], [0.3, 0.70], [-0.3, 0.80], [-0.45, 1.0], [-1.12, 1.0], [-1.34, 0.70], [-1.05, 0.52], [-0.45, 0.555], [0.25, 0.585]], white);
      S.line([[0.62, 0.595], [0.25, 0.578], [-0.45, 0.548], [-1.05, 0.512], [-1.345, 0.70], [-1.125, 1.0]], P.custom ? shade(red, 0.78) : '#a60710', 0.008);
      S.poly(SH.rwEnd, dark); S.poly(SH.fwEnd, dark); S.poly(SH.floorBand, dark);
      S.rect(-2.53, 0.895, -2.33, 0.93, '#1a8f3c'); S.rect(-2.33, 0.895, -2.13, 0.93, '#f5f5f3'); S.rect(-2.13, 0.895, -1.93, 0.93, '#d80a14');       // tricolore
      S.slot('engineCover', 'hp', -0.80, 0.735, 0.205, { text: 'hp', color: '#0096d6', weight: 900, italic: true, at: [-0.79, 0.74], box: [0.60, 0.10, 0.22] });
      S.num(d.num0, -1.52, 0.778, 0.12, { color: white });
      S.slot('sidepod', 'shell', 0.06, 0.395, 0.145, { ink: [0.16, 0.145], text: 'Shell', color: '#ffd500', at: [0.01, 0.382], box: [0.54, 0.105, 0.135], rot: 23 });
      S.slot('engineCoverRear', 'unicredit', -1.14, 0.46, 0.06, { text: 'UniCredit', color: white, variant: 'white', box: [0.32, 0.055, 0.08] });
      S.slot('sidepodLower', 'cevalogistics', 0.35, 0.545, 0.042, { text: 'ceva', color: white, tint: white, at: [0.35, 0.545], box: [0.22, 0.042, 0.065] });
      S.slot('cockpit', 'ibm', -0.30, 0.655, 0.045, { text: 'IBM', color: '#1c1c1c', tint: '#1c1c1c', at: [-0.29, 0.67], box: [0.24, 0.05, 0.13] });
      S.detail('zyn', -0.29, 0.80, 0.035, { text: 'ZYN', color: '#1c1c1c', tint: '#1c1c1c' });
      S.slot('noseSide', 'unicredit', 2.28, 0.335, 0.036, { text: 'UniCredit', color: white, variant: 'white', rot: -8 });
      S.ident('ferrari', 0.98, 0.47, 0.12, { img: teamImg('ferrari') });
      S.slot('rwEndplate', 'shell', -2.24, 0.78, 0.05, { asText: true, text: 'V-Power', color: white, maxW: 0.5, weight: 700 });
      S.slot('rwEndplateLower', 'peroni', -2.24, 0.65, 0.07, { text: 'PERONI', color: white, tint: white, maxW: 0.46 });
      S.slot('fwEndplate', 'unicredit', 2.31, 0.236, 0.035, { text: 'UniCredit', color: white, variant: 'white', maxW: 0.30 });
      S.slot('floor', 'ambipar', 0.26, 0.165, 0.035, { asText: true, text: 'ambipar', color: '#d8d8d8', weight: 700 });
    });
    top(P, T => {
      T.poly(fwTop, dark, { sym: true }); T.poly(rwTop, dark);
      T.poly([[0.62, 0.3], [0.62, -0.3], [-1.32, -0.24], [-1.32, 0.24]], white);
      hole(T);
      T.num(d.num0, 2.42, 0, 0.13, { color: white, rot: 90 });
      T.slot('nose', 'hp', 1.25, 0, 0.17, { text: 'hp', color: white, rot: 90, tint: white, box: [0.27, 0.07, 0.16] });
      T.ident('ferrari', 1.56, 0, 0.11, { img: teamImg('ferrari'), rot: 90 });
      both(T, s => T.slot('frontWing', 'hp', 2.54, s * 0.52, 0.11, { text: 'hp', color: white, tint: white, rot: 90 }));
    });
    rearWing(P, W => { W.fill(dark); W.slot('rearWing', 'hp', 0, 0.906, 0.086, { text: 'hp', color: white, tint: white }); });
    halo(P, H => { H.fill(red); }, { base: red, accent: white, trim: dark, tricolore: !P.custom });
  },

  // ---- McLaren MCL40: papaya with a wide anthracite band running from the airbox down across the sidepod, teal allwyn airbox
  mclaren(P, t, d) {
    const K = pal(t, { base: '#ff8000', secondary: '#1b1e27', accent: '#007a99' }), pap = K.base, anth = K.secondary, teal = K.accent, white = '#ffffff';
    base(P, pap, { suit: pap, suit2: P.custom ? mixHex(pap, '#ffffff', 0.15) : '#ff9a1f', mirror: anth });
    sides(P, S => {
      S.poly([[-0.36, 1.0], [0.05, 0.62], [0.66, 0.45], [0.66, 0.0], [-1.0, 0.0], [-0.62, 0.30], [-1.22, 0.62], [-1.62, 1.0]], anth);
      S.poly(AIRBOX, teal);
      S.poly([[3.05, 0.0], [3.05, 0.2], [2.78, 0.25], [2.78, 0.0]], anth);
      S.poly(SH.floorBand, '#0c0d10');
      S.slot('engineCover', 'googlegemini', -0.96, 0.69, 0.085, { text: 'Gemini', color: white, tint: white, maxW: 0.62, at: [-0.86, 0.70], box: [0.62, 0.085, 0.15] });
      S.slot('airbox', 'allwyn', -0.66, 0.90, 0.038, { asText: true, text: 'allwyn', color: white, weight: 700 });
      S.slot('sidepodLower', 'okx', 0.35, 0.545, 0.042, { text: 'OKX', color: white, tint: white, at: [0.35, 0.545], box: [0.22, 0.042, 0.065] });
      S.slot('sidepod', 'mastercard', 0.06, 0.395, 0.13, { ink: [0.205, 0.13], key: 'mastercard-symbol', text: '', at: [0.01, 0.382], box: [0.54, 0.105, 0.135], rot: 23 });
      S.slot('chassis', 'cisco', 1.02, 0.47, 0.06, { text: 'cisco', color: anth, tint: anth });
      S.detail('dpworld', 1.05, 0.585, 0.04, { text: 'DP WORLD', color: anth, tint: anth, maxW: 0.3 });
      S.slot('rwEndplate', 'dropbox', -2.24, 0.78, 0.055, { text: 'Dropbox', color: anth, tint: anth, maxW: 0.5 });
      S.slot('engineCoverRear', 'dell', -1.17, 0.535, 0.05, { text: 'DELL', color: anth, tint: anth, maxW: 0.28, at: [-1.15, 0.535] });
      S.slot('fwEndplate', 'workday', 2.31, 0.236, 0.045, { text: 'workday', color: anth, tint: anth, maxW: 0.30 });
      S.slot('floor', 'intel', 1.0, 0.30, 0.04, { text: 'intel', color: anth, tint: anth, box: [0.30, 0.04, 0.05] });
      if (!S.slots.noseSide) S.ident('mclaren', 2.3, 0.335, 0.05, { text: 'McLaren', color: anth, tint: anth, rot: -8 });
      S.num(d.num0, -1.70, 0.785, 0.105, { color: anth });
    });
    top(P, T => {
      T.poly(fwTop, anth, { sym: true }); T.poly(rwTop, pap);
      T.poly([[2.95, 0.9], [2.3, 0.9], [2.1, 0.6], [2.1, 0.95], [2.95, 0.95]], pap, { sym: true });
      T.poly([[-0.3, 0.24], [-0.3, -0.24], [-1.5, -0.22], [-1.5, 0.22]], anth);
      T.poly([[0.5, 0.95], [-0.2, 0.2], [-1.3, 0.2], [-0.9, 0.95]], anth, { sym: true });
      T.poly([[-0.36, 0.12], [-0.36, -0.12], [-0.9, -0.1], [-0.9, 0.1]], teal);
      T.poly([[3.05, 0.2], [2.78, 0.2], [2.78, -0.2], [3.05, -0.2]], anth);
      hole(T);
      T.num(d.num0, 2.3, 0, 0.12, { color: anth, rot: 90 });
      T.ident('mclaren', 1.3, 0, 0.07, { text: 'McLaren', color: anth, tint: anth, rot: 90, maxW: 0.34 });
    });
    rearWing(P, W => { W.fill(anth); W.slot('rearWing', 'mastercard', 0, 0.906, 0.08, { text: 'mastercard', color: pap }); });
    halo(P, H => { H.fill(anth); }, { base: anth, accent: pap, trim: teal });
  },

  // ---- Mercedes W17: silver nose top fading to gloss black, PETRONAS teal line sweeping down across the sidepod above white PETRONAS, silver AMG slashes
  mercedes(P, t, d) {
    const K = pal(t, { base: '#0b0d12', secondary: '#c9ced1', accent: '#00d2be' }), blk = K.base, sil = K.secondary, teal = K.accent, white = '#ffffff';
    base(P, blk, { suit: P.custom ? blk : '#101214', suit2: P.custom ? teal : '#12c7b2' });
    sides(P, S => {
      S.grad([[3.05, 0.22], [3.05, 0.66], [0.2, 0.84], [0.2, 0.50], [1.7, 0.37]], [2.0, 0], [0.35, 0], [[0, sil], [1, blk]]);
      S.grad([[0.66, 0.51], [0.25, 0.52], [-0.55, 0.37], [-1.6, 0.18], [-1.6, 0.10], [-0.5, 0.22], [0.66, 0.36]], [0.6, 0.5], [-1.5, 0.15], [[0, rgba(teal, 0.75)], [0.6, rgba(mixHex(teal, sil, 0.6), 0.25)], [1, rgba(teal, 0)]]);
      S.line([[3.0, 0.20], [1.7, 0.345], [0.66, 0.525], [0.25, 0.535], [-0.55, 0.385], [-1.62, 0.19]], teal, 0.028);
      for (let i = 0; i < 4; i++) { const z0 = 0.52 - i * 0.17; S.ctx.globalAlpha = 0.95 - i * 0.16; S.poly([[z0, 0.315], [z0 + 0.085, 0.415], [z0 - 0.02, 0.415], [z0 - 0.105, 0.315]], sil); }
      S.ctx.globalAlpha = 1;
      S.poly(SH.floorBand, blk);
      S.line([[2.1, 0.07], [2.66, 0.05]], teal, 0.014);
      S.slot('sidepod', 'petronas', -0.82, 0.290, 0.082, { ink: [0.58, 0.082], text: 'PETRONAS', color: white, variant: 'white', tint: white, crop: WORDMARK.petronas, rot: 0, maxW: 0.64, at: [0.01, 0.382], box: [0.54, 0.105, 0.135] });
      S.slot('airbox', 'microsoft', -0.68, 0.90, 0.04, { text: 'Microsoft', color: white, variant: 'white', maxW: 0.5 });
      S.detail('solera', ...LOWER_COVER.front, 0.035, { text: 'SOLERA', color: white, variant: 'white', tint: white, maxW: LOWER_COVER.width });
      S.slot('engineCover', 'teamviewer', -1.0, 0.65, 0.055, { text: 'TeamViewer', color: white, variant: 'white', tint: white, maxW: 0.5, box: [0.62, 0.07, 0.125] });
      S.detail('amg', 1.05, 0.47, 0.035, { text: 'AMG', color: blk, tint: blk, italic: true, maxW: 0.4 });
      S.slot('rwEndplate', 'qualcomm', -2.24, 0.80, 0.045, { asText: true, text: 'Snapdragon', color: white, maxW: 0.5, weight: 700 });
      S.slot('rwEndplateLower', 'crowdstrike', -2.24, 0.68, 0.035, { text: 'CROWDSTRIKE', color: white, variant: 'white', tint: white, maxW: 0.5 });
      S.slot('noseSide', 'iwc', 2.25, 0.335, 0.045, { text: 'IWC', color: blk, tint: blk, rot: -8 });
      S.slot('fwEndplate', 'microsoft', 2.31, 0.236, 0.035, { text: 'Microsoft', color: white, variant: 'white', maxW: 0.30 });
      S.slot('floor', 'signify', 0.2, 0.165, 0.035, { text: 'Signify', color: white, tint: white, box: [0.34, 0.035, 0.045] });
      S.num(d.num0, -1.66, 0.785, 0.105, { color: white });
    });
    top(P, T => {
      T.grad([[3.05, 0.3], [3.05, -0.3], [0.3, -0.3], [0.3, 0.3]], [2.0, 0], [0.35, 0], [[0, sil], [1, blk]]);
      T.poly(fwTop, blk, { sym: true }); T.poly(rwTop, blk);
      T.line([[2.95, 0.05], [1.7, 0.15], [0.65, 0.30]], teal, 0.02, { sym: true });
      T.line([[0.6, 0.40], [-0.4, 0.62], [-1.5, 0.80]], teal, 0.03, { sym: true });
      hole(T);
      T.num(d.num0, 2.42, 0, 0.12, { color: blk, rot: 90 });
      T.ident('mercedes', 2.02, 0, 0.11, { tint: blk, rot: 90 });
      // The metallic gradient reflects silver here, even where its unlit atlas reads dark grey.
      T.slot('nose', 'petronas', 1.38, 0, 0.07, { text: 'PETRONAS', color: blk, tint: blk, crop: WORDMARK.petronas, rot: 0, maxW: 0.54, surface: sil });
    });
    rearWing(P, W => { W.fill(blk); W.slot('rearWing', 'petronas', 0, 0.906, 0.082, { text: 'PETRONAS', color: teal, tint: teal, crop: WORDMARK.petronas, maxW: 0.9 }); });
    halo(P, H => { H.fill(blk); }, { base: blk, accent: teal, trim: sil });
  },

  // ---- Red Bull RB22: gloss deep blue, yellow nose tip and airbox sun with the bull, white ORACLE, white number on a red fin panel
  redbull(P, t, d) {
    const K = pal(t, { base: '#11205e', secondary: '#e2231a', accent: '#ffc20e' }), navy = K.base, red = K.secondary, yel = K.accent, white = '#ffffff', bull = teamImg('redbull');
    base(P, navy, { suit: P.custom ? navy : '#16224e', suit2: P.custom ? red : '#d21a34' });
    sides(P, S => {
      S.poly([[3.05, 0.0], [3.05, 0.4], [2.62, 0.4], [2.46, 0.0]], yel);
      S.poly(SH.floorBand, '#0b0d16');
      S.poly([[-1.50, 0.66], [-1.42, 0.84], [-1.86, 0.92], [-1.94, 0.70]], red);
      S.poly([[-1.94, 0.50], [-1.94, 0.925], [-2.53, 0.925], [-2.53, 0.66], [-2.05, 0.66]], white);
      S.slot('engineCover', 'redbull', -0.86, 0.80, 0.25, {
        draw: s => {
          // Both parts fit the flank below the cooling duct, clear of the airbox and rear partner.
          s.logo('redbull', -0.84, 0.659, 0.133, { text: '', img: bull, maxW: 0.52 });
          s.logo('redbull', ...LOWER_COVER.front, 0.076, { text: 'Red Bull', color: red, weight: 900, outline: white, maxW: 0.28 });
        }, at: [-0.92, 0.70], box: [0.72, 0.10, 0.24],
      });
      S.slot('sidepod', 'oracle', 0.01, 0.382, 0.074, { ink: [0.52, 0.074], text: 'ORACLE', color: white, variant: 'white', tint: white, maxW: 0.54, rot: 23, weight: 700, spacing: 6, at: [0.01, 0.382], box: [0.54, 0.105, 0.135] });
      S.slot('rwEndplate', 'mobil1', -2.24, 0.80, 0.07, { text: 'Mobil 1', color: navy, maxW: 0.5 });
      S.slot('engineCoverRear', 'ford', -1.15, 0.535, 0.06, { text: 'Ford', color: white, italic: true });
      S.slot('cockpit', 'rokt', -0.29, 0.665, 0.04, { asText: true, text: 'ROKT', color: white, weight: 900 });
      S.slot('fwEndplate', 'mobil1', 2.31, 0.236, 0.045, { text: 'Mobil 1', color: white, tint: white, maxW: 0.30 });
      S.slot('chassis', 'visa', 1.1, 0.45, 0.04, { text: 'VISA', color: white, variant: 'white', tint: white });
      S.num(d.num0, -1.68, 0.79, 0.105, { color: white });
    });
    top(P, T => {
      T.poly([[3.05, 0.25], [2.62, 0.25], [2.62, -0.25], [3.05, -0.25]], yel);
      T.circle(-0.72, 0, 0.11, yel);
      T.num(d.num0, 2.3, 0, 0.12, { color: white, rot: 90 });
      T.ident('redbull', 1.3, 0, 0.105, { img: bull, rot: 90, maxW: 0.30 });
      both(T, s => { T.slot('frontWing', 'oracle', 2.525, s * 0.52, 0.05, { text: 'ORACLE', color: white, variant: 'white', tint: white, rot: 90 + s * 23, maxW: 0.5, weight: 700 }); });
    });
    rearWing(P, W => { W.slot('rearWing', 'oracle', 0, 0.906, 0.082, { text: 'ORACLE', color: white, variant: 'white', tint: white, maxW: 0.9, weight: 700, spacing: 6 }); });
    halo(P, H => { H.fill(navy); }, { base: navy, accent: yel, trim: red });
  },

  // ---- Aston Martin AMR26: satin racing green, black lower sidepod, lime pinstripe, light blue upper rear flap
  astonmartin(P, t, d) {
    const K = pal(t, { base: '#00665e', secondary: '#0a1f1f', accent: '#cedc00' }), grn = K.base, deep = K.secondary, lime = K.accent, white = '#ffffff';
    base(P, grn, { suit: grn, suit2: P.custom ? lime : '#cfe04a' });
    sides(P, S => {
      S.poly([[0.70, 0.0], [0.62, 0.40], [-0.3, 0.262], [-0.9, 0.19], [-1.9, 0.125], [-1.9, 0.0]], deep);
      S.line([[2.95, 0.20], [1.7, 0.30], [0.66, 0.42], [-0.3, 0.277], [-0.9, 0.205], [-1.9, 0.14]], lime, 0.012);
      S.poly(AIRBOX, deep);
      S.poly(SH.floorBand, '#0a0d0c');
      S.slot('sidepod', 'aramco', 0.01, 0.382, 0.088, { ink: [0.52, 0.088], text: 'aramco', color: white, variant: 'white', tint: white, maxW: 0.54, rot: 23, at: [0.01, 0.382], box: [0.54, 0.105, 0.135] });
      S.slot('engineCover', 'maaden', -1.0, 0.70, 0.075, { text: "MA'ADEN", color: white, variant: 'white', tint: white, maxW: 0.6, at: [-0.98, 0.675], box: [0.62, 0.075, 0.16] });
      if (!S.slots.engineFin) S.text('ASTON MARTIN', -1.115, 0.857, 0.027, { color: white, weight: 600, maxW: 0.255, rot: 17, spacing: 4 });
      S.slot('airbox', 'coreweave', -0.64, 0.895, 0.032, { text: 'CoreWeave', color: white, variant: 'white', maxW: 0.32 });
      S.slot('rwEndplate', 'coinbase', -2.24, 0.80, 0.05, { text: 'coinbase', color: white, variant: 'white', tint: white, maxW: 0.52 });
      S.slot('rwEndplateLower', 'servicenow', -2.24, 0.66, 0.035, { text: 'servicenow', color: white, variant: 'white', tint: white, maxW: 0.5 });
      S.slot('floor', 'cognizant', 0.2, 0.165, 0.035, { text: 'cognizant', color: white, variant: 'white', tint: white, box: [0.36, 0.035, 0.045] });
      S.slot('engineCoverRear', 'honda', -1.15, 0.565, 0.035, { text: 'HONDA', color: white, variant: 'white', tint: white, box: [0.28, 0.045, 0.075] });
      S.detail('valvoline', -1.15, 0.49, 0.04, { text: 'Valvoline', color: white, tint: white });
      S.slot('cockpit', 'boss', -0.29, 0.665, 0.035, { text: 'BOSS', color: white, variant: 'white', tint: white });
      if (!S.slots.noseSide) S.ident('astonmartin', 2.3, 0.335, 0.04, { kind: 'white', rot: -8 });
      S.num(d.num0, -1.70, 0.785, 0.10, { color: lime });
    });
    top(P, T => {
      T.line([[2.95, 0.07], [1.7, 0.16], [0.65, 0.30]], lime, 0.012, { sym: true });
      T.poly([[-0.36, 0.12], [-0.36, -0.12], [-0.9, -0.1], [-0.9, 0.1]], deep);
      hole(T);
      T.num(d.num0, 2.35, 0, 0.12, { color: lime, rot: 90 });
      T.ident('astonmartin', 1.3, 0, 0.075, { text: 'ASTON MARTIN', color: white, kind: 'white', rot: 90, maxW: 0.34 });
    });
    rearWing(P, W => { W.rect(-0.6, 0.858, 0.6, 1.0, P.custom ? deep : '#0784d3'); W.slot('rearWing', 'aramco', 0, 0.906, 0.082, { text: 'aramco', color: white, variant: 'white', tint: white, maxW: 0.9 }); });
    halo(P, H => { H.fill(grn); }, { base: grn, accent: lime, trim: deep });
  },

  // ---- Williams FW48: Atlassian blue nose and engine cover, black chassis side, sidepod split light blue (Barclays) and white (Komatsu), navy rear endplate
  williams(P, t, d) {
    const K = pal(t, { base: '#0f6fd0', secondary: '#1d217c', accent: '#9fd3f2' }), blue = K.base, navy = K.secondary, lblue = K.accent, white = '#ffffff', blk = '#0d0e12', red = '#e2231a';
    base(P, blue, { suit: P.custom ? navy : '#0b2a80', suit2: '#dfe5ee', mirror: blk });
    sides(P, S => {
      S.poly([[1.9, 0.0], [1.9, 0.30], [0.66, 0.40], [0.66, 0.0]], blk);
      S.poly([[0.66, 0.57], [0.66, 0.48], [-0.30, 0.42], [-1.15, 0.43], [-0.55, 0.57]], lblue);
      S.poly([[0.66, 0.48], [0.45, 0.10], [-1.62, 0.10], [-1.75, 0.24], [-1.15, 0.43], [-0.30, 0.42]], white);
      S.poly([[0.7, 0.0], [0.45, 0.10], [-1.62, 0.10], [-1.9, 0.2], [-1.9, 0.0]], blk);
      S.poly(AIRBOX, blk);
      S.line([[3.0, 0.215], [1.9, 0.325], [0.7, 0.415]], white, 0.012); S.line([[3.0, 0.20], [1.9, 0.31], [0.7, 0.40]], red, 0.010);
      S.poly(SH.rwEnd, white); S.poly([[-1.9, 0.62], [-1.9, 0.95], [-2.6, 0.95], [-2.6, 0.62]], navy);
      S.poly(SH.floorBand, blk); S.poly(SH.fwEnd, blk);
      S.slot('sidepod', 'komatsu', -0.82, 0.295, 0.080, { ink: [0.42, 0.080], text: 'KOMATSU', color: navy, tint: navy, maxW: 0.60, rot: 0, at: [0.01, 0.382], box: [0.54, 0.105, 0.135] });
      S.slot('sidepodLower', 'barclays', 0.35, 0.545, 0.040, { text: 'BARCLAYS', color: navy, tint: navy, maxW: 0.36, weight: 700, at: [0.35, 0.545], box: [0.22, 0.042, 0.065] });
      S.slot('engineCover', 'atlassian', -1.05, 0.72, 0.075, { text: 'ATLASSIAN', color: white, variant: 'white', tint: white, maxW: 0.8, weight: 700, at: [-0.98, 0.71], box: [0.70, 0.085, 0.18] });
      S.slot('rwEndplate', 'komatsu', -2.24, 0.80, 0.05, { text: 'KOMATSU', color: white, tint: white, maxW: 0.5 });
      S.slot('rwEndplateLower', 'estrellagalicia', -2.24, 0.56, 0.065, { text: '', maxW: 0.3, box: [0.42, 0.05, 0.08] });
      S.slot('airbox', 'duracell', -0.66, 0.90, 0.03, { text: 'DURACELL', color: '#d9a05b', tint: '#d9a05b', maxW: 0.36 });
      S.slot('engineCoverRear', 'gulf', -1.16, 0.54, 0.09, { text: 'Gulf', color: '#f47b20', box: [0.28, 0.05, 0.09] });
      S.slot('chassis', 'stephens', 1.15, 0.22, 0.045, { asText: true, text: 'Stephens', color: white, weight: 600, italic: true, at: [1.08, 0.24], box: [0.40, 0.05, 0.075], compact: { at: [1.03, 0.275], box: [0.2, 0.06, 0.12] } });
      S.slot('cockpit', 'claude', -0.29, 0.705, 0.035, { text: 'Claude', color: white, variant: 'white', tint: white, at: [-0.29, 0.72], box: [0.24, 0.045, 0.12] });
      S.detail('kraken', -0.29, 0.568, 0.03, { text: 'kraken', color: white, variant: 'white', tint: white });
      S.slot('floor', 'keepersecurity', 0.24, 0.172, 0.048, { text: 'KEEPER', color: navy, tint: navy });
      if (!S.slots.noseSide) S.ident('williams', 2.3, 0.345, 0.045, { text: 'Williams', color: white, kind: 'white', rot: -8 });
      S.num(d.num0, -1.74, 0.76, 0.10, { color: white });
    });
    top(P, T => {
      T.poly(fwTop, blk, { sym: true }); T.poly(rwTop, navy);
      T.poly([[0.66, 0.95], [0.66, 0.26], [-0.5, 0.24], [-0.5, 0.95]], lblue, { sym: true });
      T.poly([[-0.5, 0.95], [-0.5, 0.24], [-1.7, 0.16], [-1.7, 0.95]], white, { sym: true });
      T.poly([[-0.36, 0.12], [-0.36, -0.12], [-0.9, -0.1], [-0.9, 0.1]], blk);
      T.line([[2.95, 0.06], [1.7, 0.17], [0.7, 0.29]], red, 0.01, { sym: true });
      hole(T);
      T.num(d.num0, 2.35, 0, 0.12, { color: white, rot: 90 });
      T.ident('williams', 1.3, 0, 0.06, { text: 'Williams', color: white, kind: 'white', rot: 90, maxW: 0.34 });
    });
    rearWing(P, W => { W.fill(blk); W.slot('rearWing', 'atlassian', 0, 0.906, 0.082, { text: 'ATLASSIAN', color: white, variant: 'white', tint: white, maxW: 0.9, weight: 700 }); });
    halo(P, H => { H.fill(blue); }, { base: blue, accent: lblue, trim: white });
  },

  // ---- Audi R26: matte titanium silver front, hard break to black behind the cockpit, lava red block on the rear sidepod
  audi(P, t, d) {
    const K = pal(t, { base: '#aeb0b2', secondary: '#141414', accent: '#ff2d00' }), ti = K.base, blk = K.secondary, red = K.accent, white = '#ffffff', rings = teamImg('audi');
    base(P, ti, { suit: P.custom ? ti : '#c4c6c8', suit2: P.custom ? red : '#e0301e' });
    sides(P, S => {
      S.poly([[-0.40, 0.52], [-0.30, 1.0], [-2.7, 1.0], [-2.7, 0.0], [-1.75, 0.0], [-1.6, 0.30], [-0.9, 0.46]], blk);
      S.poly(AIRBOX, ti);
      S.poly([[-0.62, 0.08], [-0.36, 0.50], [-0.9, 0.46], [-1.6, 0.30], [-1.75, 0.08]], red);
      S.poly(SH.floorBand, blk); S.poly(SH.fwEnd, blk);
      S.slot('sidepod', 'revolut', 0.01, 0.382, 0.084, { ink: [0.38, 0.084], text: 'Revolut', color: blk, tint: blk, maxW: 0.52, rot: 23, weight: 700, at: [0.01, 0.382], box: [0.54, 0.105, 0.135] });
      S.slot('engineCover', 'audi', -1.05, 0.77, 0.09, { text: 'OOOO', color: red, img: rings, tint: red, maxW: 0.5, at: [-1.02, 0.72], box: [0.66, 0.09, 0.20] });
      S.slot('engineCoverRear', 'bp', -1.15, 0.54, 0.09, { text: 'bp', color: '#9bd400', box: [0.26, 0.05, 0.09] });
      S.slot('airbox', 'visitqatar', -0.66, 0.90, 0.03, { asText: true, text: 'visit QATAR', color: blk, weight: 700, maxW: 0.4 });
      S.slot('fwEndplate', 'visitqatar', 2.31, 0.236, 0.04, { asText: true, text: 'visit QATAR', color: white, weight: 700, maxW: 0.30 });
      S.slot('cockpit', 'castrol', -0.29, 0.665, 0.045, { text: 'Castrol', color: '#0a8a3a' });
      S.slot('floor', 'ninjaone', 0.24, 0.168, 0.04, { text: 'ninjaOne', color: blk, tint: blk, box: [0.34, 0.04, 0.05] });
      S.slot('chassis', 'elevenlabs', 1.15, 0.45, 0.03, { text: 'ElevenLabs', color: blk, tint: blk });
      S.slot('rwEndplate', 'audi', -2.24, 0.78, 0.06, { text: 'OOOO', color: white, img: rings, tint: white, maxW: 0.46 });
      if (!S.slots.noseSide) S.ident('audi', 2.3, 0.335, 0.035, { text: 'OOOO', color: blk, img: P.custom ? null : rings, tint: blk, rot: -8 });
      S.num(d.num0, -1.70, 0.80, 0.10, { color: red });
    });
    top(P, T => {
      T.poly([[-0.42, 1.0], [-0.42, -1.0], [-2.7, -1.0], [-2.7, 1.0]], blk);
      T.poly([[-0.42, 0.95], [-0.42, 0.3], [-1.6, 0.2], [-1.6, 0.95]], red, { sym: true });
      T.poly([[-0.36, 0.12], [-0.36, -0.12], [-0.9, -0.1], [-0.9, 0.1]], ti);
      T.poly(fwTop, blk, { sym: true });
      hole(T);
      T.num(d.num0, 2.35, 0, 0.12, { color: red, rot: 90 });
      T.ident('audi', 1.3, 0, 0.07, { text: 'OOOO', color: blk, img: P.custom ? null : rings, tint: blk, rot: 90, maxW: 0.34 });
    });
    rearWing(P, W => { W.fill(blk); W.slot('rearWing', 'revolut', 0, 0.906, 0.082, { text: 'Revolut', color: white, tint: white, maxW: 0.9, weight: 700 }); });
    halo(P, H => { H.fill(ti); }, { base: ti, accent: red, trim: blk });
  },

  // ---- Alpine A526: metallic blue with BWT pink nose top, halo, endplates and sidepod panel
  alpine(P, t, d) {
    const K = pal(t, { base: '#0a5ea8', secondary: '#f08cb7', accent: '#06224f' }), blue = K.base, pink = K.secondary, dk = K.accent, white = '#ffffff';
    const hiBlue = P.custom ? mixHex(blue, '#ffffff', 0.12) : '#1272c8';
    base(P, blue, { suit: blue, suit2: P.custom ? pink : '#f58ac6' });
    sides(P, S => {
      S.grad([[3.05, 0.0], [3.05, 1.0], [-2.7, 1.0], [-2.7, 0.0]], [2.0, 0], [-2.0, 0], [[0, hiBlue], [0.5, blue], [1, dk]]);
      S.poly([[3.05, 0.26], [3.05, 0.66], [0.62, 0.80], [0.62, 0.60], [1.7, 0.40]], pink);
      S.poly([[0.60, 0.10], [0.50, 0.50], [-0.9, 0.44], [-1.6, 0.30], [-1.72, 0.10]], pink);
      S.poly([[-1.36, 0.50], [-1.24, 0.66], [-1.78, 0.60], [-1.90, 0.44]], pink);
      S.poly(SH.rwEnd, pink); S.poly(SH.fwEnd, pink); S.poly(SH.floorBand, '#07090f');
      S.slot('sidepod', 'bwt', -0.82, 0.285, 0.13, { ink: [0.39, 0.13], text: 'BWT', color: dk, tint: dk, weight: 900, maxW: 0.58, at: [0.01, 0.382], box: [0.54, 0.105, 0.135] });
      S.slot('sidepodLower', 'msccruises', 0.35, 0.545, 0.042, { asText: true, text: 'MSC', color: white, weight: 900, at: [0.35, 0.545], box: [0.22, 0.042, 0.065] });
      if (!S.slots.engineCoverRear) S.ident('alpine', -1.15, 0.54, 0.08, { text: 'A', color: white, kind: 'white', maxW: 0.34 });
      S.slot('engineCover', 'eni', -1.0, 0.74, 0.085, { text: 'enilive', color: white, tint: white, weight: 900, box: [0.62, 0.085, 0.17] });
      S.slot('rwEndplate', 'eni', -2.24, 0.78, 0.085, { text: 'enilive', color: dk, tint: dk, weight: 900 });
      S.slot('cockpit', 'etoro', -0.29, 0.665, 0.035, { text: 'eToro', color: white, variant: 'white', tint: white });
      S.slot('chassis', 'hmoser', 1.1, 0.31, 0.07, { text: 'H. Moser & Cie.', color: white, variant: 'white', tint: white, maxW: 0.4, box: [0.40, 0.05, 0.09] });
      S.slot('noseSide', 'bwt', 2.18, 0.356, 0.05, { text: 'BWT', color: dk, tint: dk, rot: -8 });
      S.slot('fwEndplate', 'bwt', 2.31, 0.236, 0.05, { text: 'BWT', color: dk, tint: dk, maxW: 0.30 });
      S.num(d.num0, -1.69, 0.795, 0.09, { color: white });
    });
    top(P, T => {
      T.grad([[3.05, 1.0], [3.05, -1.0], [-2.7, -1.0], [-2.7, 1.0]], [2.0, 0], [-2.0, 0], [[0, hiBlue], [0.5, blue], [1, dk]]);
      T.poly([[3.05, 0.34], [0.62, 0.34], [0.62, -0.34], [3.05, -0.34]], pink);
      T.poly(fwTop, blue, { sym: true }); T.poly([[2.95, 0.9], [2.1, 0.9], [2.1, 0.95], [2.95, 0.95]], pink, { sym: true });
      T.poly([[0.55, 0.95], [0.55, 0.45], [-1.6, 0.36], [-1.6, 0.95]], pink, { sym: true });
      T.poly(rwTop, blue);
      hole(T);
      T.num(d.num0, 2.35, 0, 0.11, { color: dk, rot: 90 });
      T.slot('nose', 'bwt', 1.75, 0, 0.07, { text: 'BWT', color: dk, tint: dk, rot: 90 });
      T.ident('alpine', 1.15, 0, 0.06, { text: 'ALPINE', color: white, kind: 'white', rot: 90, maxW: 0.34 });
    });
    rearWing(P, W => { W.fill(blue); W.slot('rearWing', 'bwt', 0, 0.906, 0.082, { text: 'BWT', color: pink, tint: pink, weight: 900 }); });
    halo(P, H => { H.fill(pink); }, { base: pink, accent: blue, trim: dk });
  },

  // ---- Haas VF-26: white, black lower chassis, red stripe with a black keyline, red airbox, oversized Toyota GR on the fin, red upper rear flap
  haas(P, t, d) {
    const K = pal(t, { base: '#f2f2f0', secondary: '#e00024', accent: '#0d0d0f' }), white = K.base, red = K.secondary, blk = K.accent, hl = teamImg('haas'), gr = findLogo('toyotagazooracing');
    base(P, white, { suit: P.custom ? white : '#f0f0f0', suit2: P.custom ? red : '#d8222a' });
    sides(P, S => {
      S.poly([[1.9, 0.0], [1.9, 0.26], [0.66, 0.30], [0.66, 0.0]], blk);
      S.poly([[0.7, 0.0], [0.45, 0.12], [-1.2, 0.12], [-1.9, 0.24], [-2.1, 0.5], [-2.1, 0.0]], blk);
      S.line([[3.0, 0.235], [1.9, 0.345], [0.66, 0.575], [-0.5, 0.53], [-1.5, 0.36]], blk, 0.052);
      S.line([[3.0, 0.24], [1.9, 0.35], [0.66, 0.58], [-0.5, 0.535], [-1.5, 0.365]], red, 0.034);
      S.poly([[3.05, 0.26], [3.05, 0.42], [2.3, 0.50], [2.3, 0.33]], red);
      S.poly(AIRBOX, red);
      S.poly(SH.floorBand, blk); S.poly(SH.fwEnd, white);
      S.line([[2.1, 0.06], [2.66, 0.04]], red, 0.02);
      // Haas Automation runs the Haas mark: official artwork from the brand manifest when it has a row, otherwise the team logo file
      S.slot('sidepod', 'haasautomation', 0.01, 0.382, 0.080, { ink: [0.32, 0.080], draw: (q, y, k) => q.place('haasautomation', 0.01, y, 0.54 * k, 0.080 * k, { hc: 0.105 * k, rot: 23, prefer: 'color' }), rot: 23, at: [0.01, 0.382], box: [0.54, 0.105, 0.135] });
      S.slot('engineCover', 'toyotagazooracing', -0.92, 0.722, 0.12, {
        draw: (s, y) => { if (gr) s.image(gr, -0.862, y, 0.12, { maxW: 0.55 }); else s.text('GR', -0.862, y, 0.12, { color: red, weight: 900, italic: true }); },
        at: [-0.95, 0.715], box: [0.70, 0.09, 0.20],
      });
      S.slot('airbox', 'ruckus', -0.66, 0.90, 0.035, { text: 'RUCKUS', color: white, tint: white, maxW: 0.4 });
      S.slot('rwEndplateLower', 'singha', -2.24, 0.57, 0.08, { text: 'SINGHA', color: blk, maxW: 0.36 });
      S.slot('rwEndplate', 'playngo', -2.24, 0.80, 0.045, { asText: true, text: "PLAY'N GO", color: red, weight: 900, italic: true, maxW: 0.5 });
      S.slot('floor', 'zoomex', 0.26, 0.165, 0.034, { asText: true, text: 'ZOOMEX', color: blk, weight: 900, italic: true });
      S.slot('chassis', 'orion180', 1.12, 0.40, 0.035, { asText: true, text: 'ORION180', color: blk, weight: 800 });
      S.slot('cockpit', 'mphasis', -0.29, 0.665, 0.03, { text: 'Mphasis', color: blk, tint: blk });
      if (!S.slots.fwEndplate) S.ident('haas', 2.365, 0.167, 0.055, { text: 'HAAS', color: red, img: hl, maxW: 0.2 });
      S.num(d.num0, -1.70, 0.795, 0.09, { color: blk });
    });
    top(P, T => {
      T.poly(fwTop, white, { sym: true }); T.poly(rwTop, white);
      T.poly([[3.05, 0.2], [2.3, 0.26], [2.3, -0.26], [3.05, -0.2]], red);
      T.line([[2.3, 0.12], [0.66, 0.30], [-0.5, 0.42], [-1.5, 0.5]], blk, 0.05, { sym: true });
      T.line([[2.3, 0.12], [0.66, 0.30], [-0.5, 0.42], [-1.5, 0.5]], red, 0.032, { sym: true });
      T.poly([[-0.36, 0.12], [-0.36, -0.12], [-0.9, -0.1], [-0.9, 0.1]], red);
      hole(T);
      T.num(d.num0, 2.0, 0, 0.12, { color: blk, rot: 90 });
      T.ident('haas', 1.3, 0, 0.11, { text: 'HAAS', color: red, img: hl, rot: 90, maxW: 0.3 });
    });
    rearWing(P, W => {
      W.fill(white); W.rect(-0.6, 0.858, 0.6, 1.0, red);
      W.slot('rearWing', 'haasautomation', 0, 0.906, 0.06, { draw: (q, y) => q.place('haasautomation', 0, y, 0.94, 0.067, { hc: 0.072 }) });
    });
    halo(P, H => { H.fill(white); }, { base: white, accent: red, trim: blk });
  },

  // ---- Racing Bulls VCARB 03: matte white, royal blue swooshes, yellow nose tip and airbox with the bull, blue VISA, carbon rear endplate
  racingbulls(P, t, d) {
    const K = pal(t, { base: '#fafafa', secondary: '#122a8a', accent: '#ffb81c' }), white = K.base, blue = K.secondary, yel = K.accent, navy = '#0b1440', red = '#e2231a', bull = teamImg('redbull');
    base(P, white, { suit: P.custom ? white : '#f4f5f7', suit2: P.custom ? blue : '#2740c8' });
    sides(P, S => {
      S.poly([[0.7, 0.0], [0.5, 0.15], [-0.6, 0.13], [-1.3, 0.24], [-1.9, 0.46], [-2.1, 0.58], [-2.1, 0.0]], blue);
      S.poly([[1.9, 0.0], [1.9, 0.20], [1.3, 0.22], [0.66, 0.34], [0.66, 0.0]], blue);
      S.line([[2.9, 0.20], [1.9, 0.29], [0.66, 0.42]], blue, 0.022);
      S.poly([[3.05, 0.0], [3.05, 0.4], [2.66, 0.4], [2.52, 0.0]], yel);
      S.poly([[-0.30, 1.0], [-0.42, 0.80], [-1.02, 0.78], [-1.20, 1.0]], yel);
      S.poly(SH.rwEnd, 'carbon'); S.poly([[-1.9, 0.90], [-1.9, 0.95], [-2.6, 0.95], [-2.6, 0.90]], blue);
      S.poly(SH.floorBand, '#0a0c14'); S.poly(SH.fwEnd, white);
      S.slot('airbox', 'redbull', -0.78, 0.885, 0.19, { text: '', img: bull, maxW: 0.8, at: [-0.66, 0.897] });
      S.slot('engineCover', 'redbull', -0.98, 0.62, 0.075, { text: 'Red Bull', color: red, weight: 900, maxW: 0.5, at: [-1.0, 0.62], box: [0.60, 0.075, 0.15] });
      S.slot('sidepod', 'visa', 0.01, 0.382, 0.105, { ink: [0.35, 0.105], text: 'VISA', color: blue, italic: true, weight: 900, rot: 23, at: [0.01, 0.382], box: [0.54, 0.105, 0.135] });
      S.slot('cockpit', 'cashapp', -0.29, 0.665, 0.06, { text: 'Cash App', color: '#00d632', maxW: 0.24 });
      S.slot('chassis', 'hugo', 1.15, 0.46, 0.055, { text: 'HUGO', color: red, tint: red, weight: 900 });
      S.slot('floor', 'mobil', 1.02, 0.265, 0.05, { text: 'Mobil', color: '#ffffff', tint: '#ffffff', box: [0.34, 0.045, 0.06] });
      S.slot('fwEndplate', 'cashapp', 2.31, 0.236, 0.05, { text: 'Cash App', color: navy, maxW: 0.30 });
      S.slot('rwEndplate', 'visa', -2.24, 0.78, 0.07, { text: 'VISA', color: '#ffffff', variant: 'white', tint: '#ffffff', italic: true, weight: 900 });
      S.slot('engineCoverRear', 'ford', -1.15, 0.535, 0.055, { text: 'Ford', color: blue, italic: true, box: [0.28, 0.05, 0.08] });
      S.ident('redbull', 2.80, 0.158, 0.07, { img: bull, maxW: 0.19 });
      S.num(d.num0, -1.70, 0.785, 0.105, { color: red });
    });
    top(P, T => {
      T.poly(rwTop, navy);
      T.poly([[3.05, 0.25], [2.66, 0.25], [2.66, -0.25], [3.05, -0.25]], yel);
      T.poly([[-0.34, 0.13], [-0.34, -0.13], [-1.15, -0.1], [-1.15, 0.1]], yel);
      T.poly([[-1.2, 0.95], [-1.2, 0.3], [-2.3, 0.16], [-2.3, 0.95]], blue, { sym: true });
      hole(T);
      T.ident('redbull', 2.84, 0, 0.11, { img: bull, rot: 90, maxW: 0.34 });
      T.num(d.num0, 2.35, 0, 0.12, { color: red, rot: 90 });
      T.slot('nose', 'visa', 1.3, 0, 0.07, { text: 'VISA', color: blue, rot: 90, italic: true, weight: 900, at: T.slots.noseUpper ? [1.72, 0] : [1.5, 0] });
      both(T, s => { T.slot('frontWing', 'cashapp', 2.525, s * 0.52, 0.066, { text: 'Cash App', color: '#00d632', rot: 90 + s * 23, maxW: 0.5 }); });
    });
    rearWing(P, W => { W.fill(navy); W.slot('rearWing', 'visa', 0, 0.906, 0.082, { text: 'VISA', color: '#ffffff', variant: 'white', tint: '#ffffff', italic: true, weight: 900 }); });
    halo(P, H => { H.fill(white); }, { base: white, accent: blue, trim: yel });
  },

  // ---- Cadillac (livery since Austria): symmetrical, white upper body over a black lower chassis, black bars fading forward at the engine cover tail
  cadillac(P, t, d) {
    const K = pal(t, { base: '#f2f4f5', secondary: '#111111', accent: '#9ea2a8' }), white = K.base, blk = K.secondary, crest = teamImg('cadillac');
    base(P, white, { suit: P.custom ? blk : '#111', suit2: '#e9e9eb' });
    sides(P, S => {
      S.poly([[3.05, 0.0], [3.05, 0.22], [1.9, 0.32], [0.66, 0.42], [0.66, 0.0]], blk);
      S.poly([[0.7, 0.0], [0.5, 0.14], [-1.2, 0.14], [-1.9, 0.26], [-2.1, 0.5], [-2.1, 0.0]], blk);
      for (let i = 0; i < 9; i++) {                                                          // bars at the engine cover tail, fading forward
        const y = 0.50 + i * 0.052, len = 0.55 + 0.75 * Math.pow(1 - Math.abs(i - 4) / 6, 2);
        S.grad([[-2.0, y], [-2.0, y + 0.032], [-2.0 + len, y + 0.032], [-2.0 + len, y]], [-2.0, 0], [-2.0 + len, 0], [[0, blk], [0.45, blk], [1, rgba(blk, 0)]]);
      }
      S.poly(SH.floorBand, blk);
      S.slot('sidepod', 'twgai', 0.01, 0.382, 0.088, { ink: [0.44, 0.11], asText: true, text: 'TWG AI', color: blk, weight: 900, maxW: 0.52, rot: 23, spacing: 4, at: [0.01, 0.382], box: [0.54, 0.105, 0.135] });
      S.text('Cadillac', 1.04, 0.24, 0.07, { color: white, weight: 600, italic: true, font: "Georgia,'Times New Roman',serif" });
      S.slot('airbox', 'cadillac', -0.555, 0.897, 0.085, { text: '', img: crest, maxW: 0.3, at: [-0.66, 0.897] });
      S.slot('cockpit', 'corescientific', -0.29, 0.665, 0.035, { text: 'CORE SCIENTIFIC', color: blk, tint: blk, maxW: 0.25 });
      S.slot('rwEndplate', 'ifs', -2.24, 0.76, 0.10, { text: 'IFS', color: '#7b3fe4', weight: 900, maxW: 0.44, at: [-2.24, 0.775], box: [0.48, 0.06, 0.10] });
      S.slot('sidepodLower', 'claro', 0.35, 0.545, 0.042, { text: 'Claro', color: '#d52b1e', at: [0.35, 0.545], box: [0.22, 0.042, 0.065] });
      S.slot('rwEndplateLower', 'jimbeam', -2.24, 0.56, 0.055, { text: 'JIM BEAM', color: blk, maxW: 0.36, box: [0.42, 0.05, 0.08] });
      S.slot('fwEndplate', 'tommyhilfiger', 2.36, 0.20, 0.04, { text: 'TOMMY HILFIGER', color: white, variant: 'white', tint: white, weight: 600, maxW: 0.44 });
      if (!S.slots.noseSide) S.ident('cadillac', 2.3, 0.345, 0.05, { img: P.custom ? null : crest, rot: -8 });
      S.num(d.num0, -1.70, 0.79, 0.08, { color: blk });
    });
    top(P, T => {
      for (let i = 0; i < 4; i++) T.grad([[-2.0, -0.11 + i * 0.062], [-2.0, -0.075 + i * 0.062], [-0.9, -0.075 + i * 0.062], [-0.9, -0.11 + i * 0.062]], [-2.0, 0], [-0.9, 0], [[0, blk], [0.45, blk], [1, rgba(blk, 0)]]);
      hole(T);
      T.num(d.num0, 2.35, 0, 0.12, { color: blk, rot: 90 });
      T.ident('cadillac', 1.3, 0, 0.11, { img: P.custom ? null : crest, rot: 90, maxW: 0.34 });
    });
    rearWing(P, W => { W.fill(white); W.slot('rearWing', 'cadillac', 0, 0.906, 0.082, { asText: true, text: 'Cadillac', color: blk, weight: 600, italic: true, font: "Georgia,'Times New Roman',serif" }); });
    halo(P, H => { H.fill(white); }, { base: white, accent: blk, trim: K.accent });
  },
};

// ---------------------------------------------------------------------------------------------------------
// Alternative designs (team.livery.design). They take the team's three paints (or the colour override) and leave every
// sponsor slot to the standard safe areas, so a new title partner can change the whole look of the car.
// ---------------------------------------------------------------------------------------------------------
// ---------------------------------------------------------------------------------------------------------
// Looks (update 10): the paint of a named identity a real team carries instead of its 2026 one. LOOK_LIVERY[teamId][lookId].
// ---------------------------------------------------------------------------------------------------------
// a stripe of three equal bands (outer, centre, outer) along a line, with a hairline of the accent on each edge
function webStripe(F, pts, w, web, edge, o) {
  if (edge) F.line(pts, edge, w * 1.28, o);
  F.line(pts, web[0], w, o); F.line(pts, web[1], w / 3, o);
}
const LOOK_LIVERY = {
  alpine: {
    // ---- Gucci Racing Alpine, 2027. No livery has been shown yet: this follows the one official image (the covered car: black, the gold
    // interlocking G over RACING, the green red green web stripe on the centre line) and the announced black and gold with a little
    // Alpine blue (docs/gucci-alpine-2027.md). Gloss black; the web stripe on the nose tip and from the roll hoop over the engine cover
    // to the tail, and a thinner run of it along the flank under a gold pinstripe that starts at the nose; the G over RACING on the
    // engine cover (the tallest panel) and across the nose; gold numbers; blue on the front wing endplates and the Alpine A.
    gucci(P, t, d, look) {
      const C0 = look.paint, K = pal(t, { base: C0.black, secondary: C0.carbon, accent: C0.gold });
      const blk = K.base, carbon = K.secondary, gold = K.accent, blue = C0.blue, web = C0.web;
      const own = P.custom ? gold : null;                              // a repaint recolours the team's marks with its accent
      const title = { variant: 'white', tint: gold, text: 'GUCCI', color: gold, weight: 700 };   // the partner's wordmark in the gold of the car
      base(P, blk, { suit: blk, suit2: P.custom ? carbon : '#121215' });
      sides(P, S => {
        S.poly([[0.70, 0.0], [0.66, 0.385], [-0.3, 0.242], [-0.9, 0.17], [-1.9, 0.105], [-1.9, 0.0]], carbon);   // the tuck under the flank
        S.poly(SH.floorBand, '#060607');
        S.line([[2.95, 0.185], [1.7, 0.285], [0.66, 0.40]], gold, 0.008);
        webStripe(S, [[0.66, 0.40], [-0.3, 0.257], [-0.9, 0.185], [-1.9, 0.12]], 0.026, web, gold);
        webStripe(S, [[-0.88, 0.895], [-1.80, 0.819]], 0.022, web, gold);                       // the centre line stripe on the edge of the fin
        // front wing endplate: a slim Alpine blue foot under a gold line (a little blue, not a blue panel).  Rear wing endplate: the web stripe down the trailing edge, the blue A
        S.rect(2.08, 0.0, 2.68, 0.05, blue); S.line([[2.08, 0.05], [2.68, 0.05]], gold, 0.006);
        webStripe(S, [[-2.513, 0.30], [-2.513, 0.95]], 0.024, web, gold);
        S.emblem(look, -0.70, 0.655, 0.36, 0.30, { tint: own });
        S.slot('sidepod', 'gucci', 0.01, 0.382, 0.086, Object.assign({ ink: [0.52, 0.086], rot: 23, maxW: 0.54, at: [0.01, 0.382], box: [0.54, 0.105, 0.135] }, title));
        S.slot('noseSide', 'gucci', 2.19, 0.352, 0.036, Object.assign({ rot: -8, maxW: 0.24 }, title));
        S.slot('fwEndplate', 'gucci', 2.36, 0.20, 0.05, Object.assign({ maxW: 0.40, at: [2.36, 0.198], box: [0.42, 0.06, 0.12] }, title));
        if (!S.slots.engineCoverRear) S.ident('alpine', -1.18, 0.50, 0.07, { kind: 'color' });
        S.ident('alpine', -2.34, 0.44, 0.07, { kind: 'color' });
        S.num(d.num0, -1.68, 0.742, 0.085, { color: gold });
      });
      top(P, T => {
        T.poly(fwTop, blk, { sym: true }); T.poly(rwTop, blk);
        T.poly([[2.67, 0.888], [2.09, 0.888], [2.09, 0.97], [2.67, 0.97]], blue, { sym: true });   // top edge and footplate of the front wing endplates
        webStripe(T, [[3.02, 0], [2.64, 0]], 0.058, web, gold);
        hole(T);
        webStripe(T, [[-0.15, 0], [-2.34, 0]], 0.058, web, gold);
        T.num(d.num0, 2.36, 0, 0.11, { color: gold, rot: 90 });
        T.slot('nose', 'gucci', 1.76, 0, 0.24, { draw: Q => Q.emblem(look, 1.76, 0, 0.30, 0.24, { rot: 90, tint: own }) });
        T.slot('frontWingFlap', 'gucci', 2.41, 0.50, 0.05, Object.assign({ rot: 113, maxW: 0.38 }, title));
        T.slot('frontWingFlap', 'gucci', 2.41, -0.50, 0.05, Object.assign({ rot: 67, maxW: 0.38 }, title));
        T.ident('alpine', 1.13, 0, 0.065, { kind: 'color', rot: 90 });
      });
      rearWing(P, W => { W.fill(blk); W.slot('rearWing', 'gucci', 0, 0.906, 0.07, Object.assign({ maxW: 0.9 }, title)); });
      halo(P, H => { H.fill(blk); }, { base: blk, accent: gold, trim: web });
    },
  },
};

function teamPaints(t) {
  const lv = t.livery || {};
  return pal(t, { base: lv.base || t.color || '#8a8d92', secondary: lv.secondary || t.color2 || '#111214', accent: lv.accent || t.color2 || '#e8e8e8' });
}
// accent that can be seen next to both paints
function accentFor(K) {
  let acc = K.accent;
  if (ratio(lumHex(acc), lumHex(K.base)) < 1.35 || ratio(lumHex(acc), lumHex(K.secondary)) < 1.35) acc = lumHex(K.base) + lumHex(K.secondary) > 0.6 ? '#111111' : '#f2f2f2';
  return acc;
}
// Update 16: a team named after a maker carries the maker's badge at the very tip of the nose, read from the front like the
// marks behind it. The nose is 0.26 m wide at the back of the badge and 0.20 m at its front; the sponsor position noseTip
// sits behind it (see NOSE_BADGE and TEAM_GEOM.__badge).
export const NOSE_BADGE = { at: [2.865, 0], box: [0.11, 0.10] };
function noseTipBadge(T, t) {
  const rec = NOTED.get(t.id) || t;
  if (!noseBadge(rec)) return;
  const tg = T.tag; T.tag = 'noseBadge';
  try { T.ident(t.id, NOSE_BADGE.at[0], NOSE_BADGE.at[1], NOSE_BADGE.box[1], { rot: 90, maxW: NOSE_BADGE.box[0] }); } finally { T.tag = tg; }
}
const DESIGN = {
  // two tone: base colour above, the second colour sweeping up from the floor to the tail, accent pinstripe on the break
  heritage(P, t, d) {
    const K = teamPaints(t), A = K.base, B = K.secondary, acc = accentFor(K);
    base(P, A, { suit: A, suit2: B, mirror: B });
    const sweep = [[3.05, 0.13], [1.9, 0.165], [0.5, 0.165], [-1.0, 0.175], [-1.62, 0.33], [-2.02, 0.64], [-2.7, 1.0]];
    sides(P, S => {
      S.poly([[3.05, 0], ...sweep, [-2.7, 0]], B);
      S.line(sweep, acc, 0.016);
      S.poly(SH.rwEnd, B); S.poly(SH.fwEnd, B);
      S.poly(SH.floorBand, '#0a0a0c');
      S.line([[-2.6, 0.925], [-1.9, 0.925]], acc, 0.03);
      S.line([[2.1, 0.06], [2.66, 0.04]], acc, 0.016);
      S.num(d.num0, -1.70, 0.79, 0.105, { color: acc });
      if (!S.slots.noseSide) S.ident(t.id, 2.3, 0.335, 0.045, { rot: -8, maxW: 0.3 });
    });
    top(P, T => {
      T.poly(fwTop, B, { sym: true }); T.poly(rwTop, B);
      T.poly([[-1.1, 0.95], [-1.1, 0.34], [-2.3, 0.18], [-2.3, 0.95]], B, { sym: true });
      T.line([[2.95, 0.06], [1.7, 0.17], [0.66, 0.29]], acc, 0.014, { sym: true });      // twin pinstripes that frame the marks on the spine
      T.line([[-1.1, 0.95], [-1.1, 0.34], [-2.3, 0.18]], acc, 0.014, { sym: true });
      hole(T);
      T.num(d.num0, 2.38, 0, 0.12, { color: acc, rot: 90 });
      T.ident(t.id, 1.22, 0, 0.09, { rot: 90, maxW: 0.3 });
      noseTipBadge(T, t);
    });
    rearWing(P, W => { W.fill(B); W.rect(-0.6, 0.975, 0.6, 1.0, acc); });
    halo(P, H => { H.fill(B); }, { base: B, accent: A, trim: acc });
  },
  // dark car: satin near-black with bare carbon wings and the team colour as a blade along the flank, nose tip and fin
  stealth(P, t, d) {
    const K = teamPaints(t), body = '#121317';
    let A = K.base; if (ratio(lumHex(A), lumHex(body)) < 2.2) A = ratio(lumHex(K.accent), lumHex(body)) >= 2.2 ? K.accent : ratio(lumHex(K.secondary), lumHex(body)) >= 2.2 ? K.secondary : '#d9dbe0';
    base(P, body, { suit: body, suit2: A, mirror: body });
    const blade = [[3.0, 0.205], [1.7, 0.335], [0.66, 0.50], [-0.5, 0.46], [-1.62, 0.20]];
    sides(P, S => {
      S.poly([[3.05, 0.0], [3.05, 0.4], [2.72, 0.4], [2.58, 0.0]], A);
      S.line(blade, A, 0.034);
      S.line(blade.map(p => [p[0], p[1] - 0.034]), rgba(A, 0.45), 0.008);
      S.poly([[-1.30, 0.905], [-1.22, 1.0], [-2.0, 1.0], [-2.0, 0.905]], A);
      S.poly(SH.rwEnd, 'carbon'); S.poly(SH.fwEnd, 'carbon');
      S.line([[-2.6, 0.925], [-1.9, 0.925]], A, 0.03);
      S.poly(SH.floorBand, '#08080a');
      S.line([[2.1, 0.06], [2.66, 0.04]], A, 0.016);
      S.num(d.num0, -1.70, 0.79, 0.105, { color: A, fixed: true });
      if (!S.slots.noseSide) S.ident(t.id, 2.26, 0.335, 0.045, { rot: -8, maxW: 0.3 });
    });
    top(P, T => {
      T.poly(fwTop, 'carbon', { sym: true }); T.poly(rwTop, 'carbon');
      T.poly([[3.05, 0.25], [2.72, 0.25], [2.72, -0.25], [3.05, -0.25]], A);
      T.line([[2.72, 0.088], [1.7, 0.17], [0.65, 0.30]], A, 0.02, { sym: true });        // clear of the number and the marks on the spine
      T.line([[0.6, 0.40], [-0.4, 0.62], [-1.5, 0.80]], A, 0.03, { sym: true });
      T.line([[-1.25, 0], [-2.0, 0]], A, 0.02);
      hole(T);
      T.num(d.num0, 2.38, 0, 0.12, { color: A, rot: 90, fixed: true });
      T.ident(t.id, 1.22, 0, 0.09, { rot: 90, maxW: 0.3 });
      noseTipBadge(T, t);
    });
    rearWing(P, W => { W.fill('carbon'); W.rect(-0.6, 0.975, 0.6, 1.0, A); });
    halo(P, H => { H.fill(body); H.line([[0.62, 0], [0.5, 0]], A, 0.08); }, { base: body, accent: A, trim: K.secondary });
  },
};

// The generic designs of update 12 are drawings: DESIGN_ART of js/livery-slots.js, the same table the design cards are drawn
// from. The race number and the team's mark keep the places they have on the other generic designs.
function artOps(F, ops, col, sym) {
  for (const op of ops || []) {
    if (op[0] === 'poly') F.poly(op[1], col[op[2]], { sym });
    else if (op[0] === 'line') F.line(op[1], col[op[2]], op[3], { sym });
    else if (op[0] === 'grad') F.grad(op[1], op[2], op[3], op[4].map(q => [q[0], col[q[1]]]), { sym });
  }
}
function artDesign(id) {
  return (P, t, d) => {
    const art = DESIGN_ART[id], col = Object.assign(designPaints(id, teamPaints(t)), { carbon: 'carbon' });
    base(P, col[art.body], { suit: col[art.body], suit2: col.B, mirror: col.B });
    sides(P, S => {
      artOps(S, art.side, col, false);
      S.num(d.num0, -1.70, art.numY || 0.79, 0.105, { color: col.C });
      if (!S.slots.noseSide) S.ident(t.id, 2.3, 0.335, 0.045, { rot: -8, maxW: 0.3 });
    });
    top(P, T => {
      T.poly(fwTop, col[art.fw], { sym: true }); T.poly(rwTop, col[art.wing]);
      artOps(T, art.top, col, true);
      hole(T);
      T.num(d.num0, 2.38, 0, 0.12, { color: col.C, rot: 90 });
      T.ident(t.id, 1.22, 0, 0.09, { rot: 90, maxW: 0.3 });
      noseTipBadge(T, t);
    });
    rearWing(P, W => { W.fill(col[art.wing]); W.rect(-0.6, 0.975, 0.6, 1.0, col[art.wingEdge]); });
    halo(P, H => { H.fill(col[art.halo]); }, { base: col[art.halo], accent: col.A, trim: col.B });
  };
}
for (const id of ['split', 'stripe', 'fade', 'band']) DESIGN[id] = artDesign(id);

// unknown team: two-tone scheme from team.color / color2
function genericLivery(P, t, d) { DESIGN.heritage(P, t, d); }

// paint finish per team (overridden by team.livery.finish)
const FINISH = {
  ferrari: { finish: 'gloss' }, mclaren: { finish: 'gloss' }, mercedes: { finish: 'gloss', metalness: 0.35 }, redbull: { finish: 'gloss' },
  astonmartin: { finish: 'matte', metalness: 0.3 }, williams: { finish: 'gloss' }, audi: { finish: 'matte', metalness: 0.4 }, alpine: { finish: 'gloss', metalness: 0.3 },
  haas: { finish: 'gloss' }, racingbulls: { finish: 'matte' }, cadillac: { finish: 'gloss' },
};
const DESIGN_FINISH = { stealth: { finish: 'matte', metalness: 0.25 }, heritage: { finish: 'gloss', metalness: 0.05 } };

// ---------------------------------------------------------------------------------------------------------
// Painting and the livery cache
// ---------------------------------------------------------------------------------------------------------
// Paints the atlas. Returns the set of logo files that were wanted but are not loaded yet (they are queued; load and paint again).
function paintInto(canvas, team, numbers) {
  const prev = MISSING, miss = new Set();
  MISSING = miss;
  noteTeam(team);
  const P = new Painter(canvas, team);
  try {
    P.ctx.setTransform(1, 0, 0, 1, 0, 0); P.ctx.globalAlpha = 1; P.ctx.clearRect(0, 0, canvas.width, canvas.height);
    const d = { num0: numbers && numbers[0] != null ? String(numbers[0]) : '' };
    const real = !P.design && (P.look || LIVERY[team.id]);
    const fn = (P.design && DESIGN[P.design]) || (P.look && LOOK_LIVERY[team.id][P.look.id]) || LIVERY[team.id] || genericLivery;
    if (!real) P.custom = true;
    try { fn(P, team, d, P.look); } catch (e) {
      console.warn('[livery] painter failed for', team.id, e); P.done();
      try { P.ctx.setTransform(1, 0, 0, 1, 0, 0); P.custom = true; P.handled.clear(); genericLivery(P, team, d); } catch (e2) { /* keep whatever is there */ }
    }
    P.done();
    try { P.aux(); } catch (e) { console.warn('[livery] halo and endplate frames failed for', team.id, e); P.done(); }
    try { P.rest(); } catch (e) { console.warn('[livery] slot placement failed for', team.id, e); }
    P.done();
    seams(P);
    P.ctx.setTransform(1, 0, 0, 1, 0, 0);
    BOXES.set(canvas, P.boxes);
  } finally { MISSING = prev; if (prev) for (const u of miss) prev.add(u); }      // a caller collecting with withMissing() sees them too
  return miss;
}

/** Paints a team visual's livery atlas onto a square canvas. numbers[0] is the car number. Logos still loading are skipped: await ensureLiveryAssets(teamVisual) first. */
export function paintLivery(canvas, team, numbers) { paintInto(canvas, team, numbers); return canvas; }
const BOXES = new WeakMap();
/**
 * Where the last paint of this canvas put logos, numbers and lettering: [{ tag, quad }] with quad = four [x, y] corners in canvas pixels
 * and tag = the slot id ('' for numbers, team marks and partner details). For checking placements (dev/fm_livery_artist-viewer mode=audit).
 */
export function liveryBoxes(canvas) {
  return (BOXES.get(canvas) || []).map(b => {
    const P = (x, y) => [b.m.a * x + b.m.c * y + b.m.e, b.m.b * x + b.m.d * y + b.m.f];
    return { tag: b.tag, ink: b.ink || null, quad: [P(b.x, b.y), P(b.x + b.w, b.y), P(b.x + b.w, b.y + b.h), P(b.x, b.y + b.h)] };
  });
}

function pointInQuadPad(px, py, q, pad) {
  let minX = q[0][0], maxX = q[0][0], minY = q[0][1], maxY = q[0][1];
  for (let i = 1; i < 4; i++) {
    if (q[i][0] < minX) minX = q[i][0]; if (q[i][0] > maxX) maxX = q[i][0];
    if (q[i][1] < minY) minY = q[i][1]; if (q[i][1] > maxY) maxY = q[i][1];
  }
  if (px < minX - pad || px > maxX + pad || py < minY - pad || py > maxY + pad) return null;
  let pos = 0, neg = 0, minDist = Infinity;
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) & 3];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1;
    const cross = dx * (py - a[1]) - dy * (px - a[0]);
    if (cross >= 0) pos++; if (cross <= 0) neg++;
    const t = Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / (len * len)));
    const dist = Math.hypot(px - (a[0] + dx * t), py - (a[1] + dy * t));
    if (dist < minDist) minDist = dist;
  }
  const inside = pos === 4 || neg === 4;
  if (!inside && minDist > pad) return null;
  const area = Math.abs(
    (q[0][0] * q[1][1] - q[1][0] * q[0][1]) +
    (q[1][0] * q[2][1] - q[2][0] * q[1][1]) +
    (q[2][0] * q[3][1] - q[3][0] * q[2][1]) +
    (q[3][0] * q[0][1] - q[0][0] * q[3][1])
  ) * 0.5;
  return { inside, dist: inside ? 0 : minDist, area };
}

function slotLogicalRects(teamId) {
  const rects = [];
  const addFrameRect = (slotId, fName, at, box, rotDeg = 0) => {
    const f = FRAMES[fName]; if (!f) return;
    const m = f.m;
    const cx = m[0] * at[0] + m[2] * at[1] + m[4];
    const cy = m[1] * at[0] + m[3] * at[1] + m[5];
    const sx = Math.abs(m[0]) || Math.abs(m[1]) || PPM;
    const sy = Math.abs(m[3]) || Math.abs(m[2]) || PPM;
    const rad = (m[0] < 0 ? rotDeg : -rotDeg) * Math.PI / 180;
    const hw = box[0] * sx / 2, hh = (box[2] || box[1]) * sy / 2;
    rects.push({ slotId, cx, cy, hw, hh, c: Math.cos(rad), s: Math.sin(rad), area: hw * hh * 4 });
  };
  for (const { id: slotId, f, at, box, rot, sweep } of carSlotPatches(teamId)) {
    if (f === 'S') { addFrameRect(slotId, 'R', at, box, rot); addFrameRect(slotId, 'L', at, box, rot); }
    else if (f === 'B') { addFrameRect(slotId, 'BR', at, box, rot); addFrameRect(slotId, 'BL', at, box, rot); }
    else if (f === 'TB' || f === 'TS') {
      addFrameRect(slotId, 'T', at, box, f === 'TB' ? rot + sweep : 180 + rot);
      addFrameRect(slotId, 'T', [at[0], -at[1]], box, f === 'TB' ? rot - sweep : -rot);
    } else if (f === 'HB') {
      addFrameRect(slotId, 'H', [at[0], at[1]], box, rot);
      addFrameRect(slotId, 'H', [at[0], -at[1]], box, -rot);
    } else if (FRAMES[f]) {
      addFrameRect(slotId, f, at, box, rot);
    }
  }
  return rects;
}

/**
 * Maps a WebGL UV2 coordinate (u in [0..1], v in [0..1] y-up) on a car body mesh to a car slot id.
 * First checks exact placed quads recorded on `canvas` by paintLivery(), then falls back to GEOM slot rects
 * so empty positions are equally clickable in the 3D Livery Editor.
 */
export function pickCarSlotAtUV(u, v, { canvas = null, teamId = null } = {}) {
  if (!Number.isFinite(u) || !Number.isFinite(v)) return null;
  let best = null;
  if (canvas && canvas.width > 0 && canvas.height > 0) {
    const px = u * canvas.width, py = (1 - v) * canvas.height;
    const pad = canvas.width * 12 / BASE;
    for (const b of liveryBoxes(canvas)) {
      if (!CAR_SLOT_IDS.includes(b.tag)) continue;
      const hit = pointInQuadPad(px, py, b.quad, pad);
      if (!hit) continue;
      if (!best || (hit.inside && !best.inside) || (hit.inside === best.inside && (hit.inside ? hit.area < best.area : hit.dist < best.dist))) {
        best = Object.assign({ slotId: b.tag }, hit);
      }
    }
    if (best && best.inside) return best.slotId;
    if (best) best.dist *= BASE / canvas.width;
  }
  const lx = u * BASE, ly = (1 - v) * BASE;
  const pad = 12;
  for (const r of slotLogicalRects(teamId)) {
    // Undo the panel rotation before measuring. A swept foil's bounding box crosses its neighbour.
    const x = lx - r.cx, y = ly - r.cy;
    const dx = Math.max(0, Math.abs(x * r.c + y * r.s) - r.hw);
    const dy = Math.max(0, Math.abs(y * r.c - x * r.s) - r.hh);
    const dist = Math.hypot(dx, dy);
    if (dist > pad) continue;
    const inside = dist === 0;
    if (!best || (inside && !best.inside) || (inside === best.inside && (inside ? r.area < best.area : dist < best.dist))) {
      best = { slotId: r.slotId, inside, dist, area: r.area };
    }
  }
  return best ? best.slotId : null;
}

const LIV = new Map();   // key -> { tex, refs, ... }
const SIZE = { hero: 4096, high: 2048, med: 1024, low: 768 };

/** Everything that changes the look of a team visual's car. Two visuals with the same key share one atlas. */
export function liveryKey(team, number = '') {
  const lv = (team && team.livery) || {}, c = lv.colors || {}, slots = resolveSlots(team);
  return [team.id, number, lv.rev != null ? lv.rev : '', (team.look ? team.look + '>' : '') + (lv.design || ''), c.base || '', c.secondary || '', c.accent || '', lv.finish || '',
    CAR_SLOT_IDS.map(id => slots[id] || '-').join(',') + ',' + (slots.gloves || '-'), Array.isArray(lv.partners) ? lv.partners.join(',') : '*', team.short || '', lv.base || team.color || ''].join('|') + (hasTeamLogo(team.id) ? '' : '|' + badgeKey(team));
}

/**
 * Livery texture + paint parameters for a car. One atlas per team visual (livery.rev, colours, design, slots) and car number,
 * shared by every LOD and by the showroom. hero: true (with quality 'high') paints a 4096 px atlas for the showroom.
 * player: true (the cars the player runs) keeps the atlas at 2048 px or more on every tier (1024 on med and 768 on low otherwise).
 * The handle repaints by itself when logo files arrive (handle.ready resolves when the atlas is complete). Call release() when
 * the car is disposed: the atlas and its materials are freed when the last user lets go.
 */
function fillBasePlaceholder(canvas, team) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const lv = (team && team.livery) || {};
  const col = (lv.colors && lv.colors.base) || lv.base || (team && team.color) || '#1c2028';
  ctx.fillStyle = col;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
}
export function getLivery(team, { quality = 'high', number = '', hero = false, player = false, deferInitialPaint = false } = {}) {
  let size = (hero && quality === 'high') ? SIZE.hero : (SIZE[quality] || 1024);
  const lowMem = typeof navigator !== 'undefined' && navigator.deviceMemory && navigator.deviceMemory < 4;
  if (size > 2048 && lowMem) size = 2048;
  // the player's own cars are the ones the cameras follow: their sponsors stay sharp on every quality tier
  if (player && size < 2048) size = lowMem ? 1536 : 2048;
  const key = liveryKey(team, number) + '|' + size;
  let L = LIV.get(key);
  if (!L) {
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = size;
    const skipPrePreload = !!(deferInitialPaint && !PRELOADED);
    let missing = new Set();
    if (skipPrePreload) {
      fillBasePlaceholder(canvas, team);
    } else {
      missing = paintInto(canvas, team, [number]);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = size > 2048 ? 16 : (player || quality !== 'low') ? 8 : 4; tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter;
    const lv = team.livery || {};
    const pt = paintOf(team), look = pt === 'look' ? lookOf(team) : null;
    const fin = Object.assign({ finish: 'gloss', metalness: 0.0 }, FINISH[team.id] || {}, look ? { finish: look.livery.finish || 'gloss', metalness: look.livery.metalness || 0 } : {}, DESIGN_FINISH[pt] || {});
    if (lv.finish) fin.finish = lv.finish;
    L = { key, tex, canvas, refs: 0, finish: fin.finish, metalness: fin.metalness, mats: new Map(), dead: false, ready: null };
    LIV.set(key, L);

    const pending = () => [...missing].some(u => !IMG.has(u));
    if (!skipPrePreload && PRELOADED && !pending()) L.ready = Promise.resolve(true);
    else L.ready = (async () => {
      let miss = missing;
      for (let pass = 0; pass < 4; pass++) {
        if (!PRELOADED) await preloadLiveryAssets();
        const todo = [...miss].filter(u => !IMG.has(u));
        if (todo.length) await Promise.race([Promise.all(todo.map(loadImg)), new Promise(r => setTimeout(r, 9000))]);
        if (L.dead) return false;
        miss = paintInto(L.canvas, team, [number]); L.tex.needsUpdate = true;
        if (![...miss].some(u => !IMG.has(u))) break;
      }
      return true;
    })().catch(e => { console.warn('[livery] repaint failed', e); return false; });
  }
  L.refs++;
  let released = false;
  return {
    key: L.key, map: L.tex, canvas: L.canvas, finish: L.finish, ready: L.ready,
    /** kind: 'physical' (near LOD) | 'standard' (mid) | 'far'. Materials are shared by all cars using this livery. */
    material(kind = 'physical', extra = {}) {
      const mk = kind + (extra.morphTargets ? '|m' : '');
      let m = L.mats.get(mk);
      if (!m) {
        const matte = L.finish === 'matte';
        // Tuned against the game's daylight sky: a bright sky dome in the clearcoat washes dark and saturated paint out,
        // so sky reflections are kept well below the direct sun highlight (see PAINT_ENV) and the tone map holds the hue.
        if (kind === 'physical') {
          m = new THREE.MeshPhysicalMaterial({ map: L.tex, roughness: matte ? 0.6 : 0.42, metalness: L.metalness, clearcoat: matte ? 0.2 : 1.0, clearcoatRoughness: matte ? 0.55 : 0.07,
            specularIntensity: matte ? 0.5 : 0.6, envMapIntensity: matte ? PAINT_ENV.matte : PAINT_ENV.gloss });
        } else if (kind === 'standard') {
          m = new THREE.MeshStandardMaterial({ map: L.tex, roughness: matte ? 0.55 : 0.3, metalness: L.metalness, envMapIntensity: matte ? PAINT_ENV.matte : PAINT_ENV.gloss });
        } else {
          m = new THREE.MeshStandardMaterial({ map: L.tex, roughness: 0.5, metalness: L.metalness * 0.5, envMapIntensity: PAINT_ENV.matte });
        }
        holdHue(m);
        m.name = 'livery-' + team.id + '-' + mk;
        L.mats.set(mk, m);
      }
      return m;
    },
    release() {
      if (released) return; released = true;
      if (--L.refs > 0) return;
      L.dead = true;
      for (const m of L.mats.values()) m.dispose();
      L.tex.dispose(); L.canvas.width = L.canvas.height = 1; LIV.delete(key);
    },
  };
}
/** Number of livery atlases alive (for leak checks). */
export function liveryCacheSize() { return LIV.size; }
// ---------------------------------------------------------------------------------------------------------
// Paint response shared by the car, helmet and wheel materials
// ---------------------------------------------------------------------------------------------------------
export const PAINT_ENV = { gloss: 0.32, matte: 0.22 };
const HOLD_CHUNK = `
#if defined( TONE_MAPPING )
  {
    vec3 hhC = max( gl_FragColor.rgb, vec3( 0.0 ) );
    hhC = max( mix( vec3( dot( hhC, vec3( 0.2126, 0.7152, 0.0722 ) ) ), hhC, 1.12 ), vec3( 0.0 ) );
    float hhM = max( hhC.r, max( hhC.g, hhC.b ) );
    vec3 hhStd = toneMapping( hhC );
    vec3 hhHue = hhM > 1e-5 ? hhC * ( toneMapping( vec3( hhM ) ).r / hhM ) : hhStd;
    gl_FragColor.rgb = mix( hhStd, hhHue, HOLD_AMOUNT );
  }
#endif
`;
/**
 * Keeps a paint colour's hue and saturation through the renderer's filmic tone mapping. ACES bleeds bright saturated
 * colours into the other channels (Ferrari red turns salmon, fluorescent yellow turns cream); this maps the brightest
 * channel through the same curve and scales the colour with it, so greys and highlights are unchanged.
 */
export function holdHue(mat, amount = 0.88) {
  const a = amount.toFixed(2);
  mat.onBeforeCompile = sh => { sh.fragmentShader = sh.fragmentShader.replace('#include <tonemapping_fragment>', HOLD_CHUNK.replace('HOLD_AMOUNT', a)); };
  mat.customProgramCacheKey = () => 'holdHue' + a;
  return mat;
}

// ---------------------------------------------------------------------------------------------------------
// Wheels: Pirelli tyre + rim textures. One colour map per compound, sharp and motion-blurred, plus a shared ORM map.
// Layout (1024 x 512): sidewall strip rows 0..192 (u = angle, v = bead -> shoulder), tread rows 192..256,
// rim face polar strip rows 256..416 (u = angle, v = hub -> lip), flat patches below.
// ---------------------------------------------------------------------------------------------------------
export const COMPOUND_COLOR = { S: '#ff2a2a', M: '#ffd21f', H: '#f2f2f2', I: '#2fc24a', W: '#2f7cf0' };
export const WHEEL_UV = {
  sidewall: [0, 0, 1, 192 / 512], tread: [0, 192 / 512, 1, 64 / 512], rim: [0, 256 / 512, 1, 160 / 512],
  metal: [40 / 1024, 452 / 512], lip: [140 / 1024, 452 / 512], nut: [240 / 1024, 452 / 512], dark: [340 / 1024, 452 / 512], rubber: [440 / 1024, 452 / 512],
};
const WHEELS = { maps: new Map(), orm: null, mats: new Map(), refs: 0 };

// The partner on the wheel cover (slot wheelCover): two logos opposite each other, each upright when it passes the top of the wheel.
// They are drawn flat on a picture of the disc and resampled into the polar strip, so the artwork keeps its shape on the car.
const COVER_R = 0.2066;        // radius of the cover disc in metres (car.js: rim radius less the lip)
function coverLogo(c, brand, cover) {
  const N = 512, d = document.createElement('canvas'); d.width = d.height = N;
  const x = d.getContext('2d', { willReadFrequently: true }), k = N / 2 / COVER_R;
  let ok = false;
  for (const a of [0, Math.PI]) {
    x.save(); x.translate(N / 2, N / 2); x.rotate(a); x.translate(0, -0.120 * k); x.scale(k, k);
    const r = placeBrand(x, brand, 0.140, 0.042, { hc: 0.060, surface: cover || '#18181b' });
    x.restore(); ok = ok || !!(r && r.ok);
  }
  if (!ok) return false;
  let src; try { src = x.getImageData(0, 0, N, N).data; } catch (e) { return false; }
  const Y0 = 270, Y1 = 392, W = 1024, out = c.getImageData(0, Y0, W, Y1 - Y0), o = out.data;
  const at = (fx, fy, ch) => {                                                       // bilinear, premultiplied by alpha
    const x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0; let v = 0;
    for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
      const px = x0 + i, py = y0 + j; if (px < 0 || py < 0 || px >= N || py >= N) continue;
      const q = (py * N + px) * 4, w = (i ? tx : 1 - tx) * (j ? ty : 1 - ty), al = src[q + 3] / 255;
      v += w * (ch === 3 ? al : src[q + ch] * al);
    }
    return v;
  };
  for (let row = Y0; row < Y1; row++) for (let px = 0; px < W; px++) {
    const ang = (px + 0.5) / W * Math.PI * 2, sn = Math.sin(ang), cs = Math.cos(ang);
    let r = 0, g = 0, b = 0, al = 0;
    for (const dy of [0.25, 0.75]) {                                                 // two taps across the row: the strip is coarser along the radius
      const rho = (row + dy - 256) / 160 * N / 2, fx = N / 2 - rho * sn - 0.5, fy = N / 2 - rho * cs - 0.5;
      const a1 = at(fx, fy, 3); if (a1 <= 0) continue;
      r += at(fx, fy, 0); g += at(fx, fy, 1); b += at(fx, fy, 2); al += a1;
    }
    if (al <= 0) continue;
    al /= 2; r /= 2; g /= 2; b /= 2;
    const q = ((row - Y0) * W + px) * 4;
    o[q] = r + o[q] * (1 - al); o[q + 1] = g + o[q + 1] * (1 - al); o[q + 2] = b + o[q + 2] * (1 - al);
  }
  c.putImageData(out, 0, Y0);
  d.width = d.height = 1;
  return true;
}
function paintWheel(compound, blur, cover, brand, ring) {
  const cv = document.createElement('canvas'); cv.width = 1024; cv.height = 512; const c = cv.getContext('2d', { willReadFrequently: true });
  const col = COMPOUND_COLOR[compound] || COMPOUND_COLOR.M;
  // --- sidewall (rows 0..192): v=0 bead (top of strip) .. v=1 shoulder (bottom)
  let g = c.createLinearGradient(0, 0, 0, 192); g.addColorStop(0, '#0c0c0d'); g.addColorStop(0.25, '#19191b'); g.addColorStop(0.7, '#151516'); g.addColorStop(1, '#0e0e0f');
  c.fillStyle = g; c.fillRect(0, 0, 1024, 192);
  // compound band: two thin rings with the lettering between them, as on the 18 inch Pirelli slicks
  c.fillStyle = col;
  for (let k = 0; k < 4; k++) { const x0 = k * 256 + 88; c.fillRect(x0, 138, 80, 12); }       // broken outer band segments
  c.fillRect(0, 56, 1024, 3);
  const logo = findLogo('pirelli-wordmark', 'white') || findLogo('pirelli');
  for (let k = 0; k < 2; k++) {
    const cx = k * 512 + 128;
    c.save(); c.translate(cx, 104); c.rotate(Math.PI); c.scale(0.36, 1);  // strip is squeezed along the circumference; letter tops point to the tread, as on the real tyre
    if (logo) { const b = inkBox(logo), t = tinted(logo, col); const h = 46, w = h * (logo.naturalWidth * b[2]) / (logo.naturalHeight * b[3]); c.drawImage(t, b[0] * t.width, b[1] * t.height, b[2] * t.width, b[3] * t.height, -w / 2, -h / 2, w, h); }
    else { c.font = `italic 900 52px ${FONT_TXT}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = col; c.fillText('PIRELLI', 0, 2); }
    c.restore();
    c.save(); c.translate(k * 512 + 384, 104); c.rotate(Math.PI); c.scale(0.36, 1); c.font = `italic 900 50px ${FONT_TXT}`; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillStyle = '#f3d21b'; c.fillText('P', -92, 2); c.fillStyle = col; c.fillText('ZERO', 14, 2); c.restore();
  }
  // --- tread (rows 192..256): slick, slightly lighter scrubbed centre
  g = c.createLinearGradient(0, 192, 0, 256); g.addColorStop(0, '#101011'); g.addColorStop(0.2, '#1c1c1d'); g.addColorStop(0.5, '#222224'); g.addColorStop(0.8, '#1c1c1d'); g.addColorStop(1, '#101011');
  c.fillStyle = g; c.fillRect(0, 192, 1024, 64);
  for (let i = 0; i < 160; i++) { c.fillStyle = `rgba(${i % 2 ? 255 : 0},${i % 2 ? 255 : 0},${i % 2 ? 255 : 0},0.035)`; c.fillRect((i * 97) % 1024, 196 + (i * 37) % 56, 14 + (i * 13) % 30, 2); }
  // --- wheel cover polar strip (rows 256..416): u = angle, v = centre -> rim lip. 2026 cars run flat carbon covers.
  g = c.createLinearGradient(0, 256, 0, 416); g.addColorStop(0, '#3a3a3e'); g.addColorStop(0.10, '#121214'); g.addColorStop(0.5, '#1a1a1d'); g.addColorStop(0.86, '#141416'); g.addColorStop(0.90, '#07070a'); g.addColorStop(0.93, '#34343a'); g.addColorStop(1, '#101012');
  c.fillStyle = g; c.fillRect(0, 256, 1024, 160);
  if (cover) {                                                                           // team coloured cover disc inside the dark rim lip
    const cc = new THREE.Color(cover), hx = k => '#' + cc.clone().multiplyScalar(k).getHexString();
    g = c.createLinearGradient(0, 268, 0, 394); g.addColorStop(0, hx(0.80)); g.addColorStop(0.35, hx(0.97)); g.addColorStop(0.85, hx(0.90)); g.addColorStop(1, hx(0.72));
    c.fillStyle = g; c.fillRect(0, 268, 1024, 126);
  }
  if (ring) { c.fillStyle = ring; c.fillRect(0, 386, 1024, 3.2); }                        // thin ring at the edge of the cover
  c.fillStyle = '#d6dc2a'; c.fillRect(0, 256, 1024, 9);                                   // wheel nut cap
  c.fillStyle = '#0a0a0b'; c.fillRect(0, 265, 1024, 3);
  c.fillStyle = cover ? 'rgba(0,0,0,0.16)' : 'rgba(255,255,255,0.10)'; c.fillRect(0, 310, 1024, 1.5); c.fillRect(0, 366, 1024, 1.5);
  for (let i = 0; i < 5; i++) { c.fillStyle = '#050506'; c.beginPath(); c.ellipse(i * 204.8 + 60, 292, 26, 7, 0, 0, 6.3); c.fill(); }      // cooling slots near the hub
  if (!brand || !coverLogo(c, brand, cover)) for (let i = 0; i < 3; i++) { c.fillStyle = cover ? 'rgba(0,0,0,0.30)' : 'rgba(255,255,255,0.16)'; c.fillRect(i * 341.3 + 150, 340, 46, 14); }   // scrutineering stickers on a cover without a partner
  c.fillStyle = col; c.fillRect(40, 384, 30, 9); c.fillStyle = '#e8e8e8'; c.fillRect(560, 382, 18, 12);                                    // compound dot, valve
  // --- flat patches
  const patch = (x, colr) => { c.fillStyle = colr; c.fillRect(x - 40, 420, 80, 88); };
  patch(40, '#1a1a1e'); patch(140, '#34343a'); patch(240, '#b8bcc4'); patch(340, '#060607'); patch(440, '#141415');
  if (blur) {
    // average every row along the rotation direction: lettering becomes rings, spokes a soft disc
    const t = document.createElement('canvas'); t.width = 8; t.height = 416; const x = t.getContext('2d');
    x.drawImage(cv, 0, 0, 1024, 416, 0, 0, 8, 416);
    c.imageSmoothingEnabled = true; c.drawImage(t, 2, 0, 4, 416, 0, 0, 1024, 416);
    c.save(); c.globalAlpha = 0.62; c.fillStyle = col; c.fillRect(0, 137, 1024, 14); c.globalAlpha = 0.5; c.fillRect(0, 56, 1024, 3); c.restore();   // the compound band stays a clear ring when spinning
    for (let i = 0; i < 3; i++) { c.fillStyle = cover ? 'rgba(0,0,0,0.05)' : 'rgba(255,255,255,0.035)'; c.fillRect(i * 341.3, 270, 120, 136); }   // faint streaks so the cover still reads as turning
  }
  return cv;
}
function paintWheelORM() {
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 128; const c = cv.getContext('2d');
  // G = roughness, B = metalness
  c.fillStyle = 'rgb(255,235,0)'; c.fillRect(0, 0, 256, 128);                    // rubber: rough, non metal
  c.fillStyle = 'rgb(255,215,0)'; c.fillRect(0, 48, 256, 16);                     // tread a touch smoother
  c.fillStyle = 'rgb(255,92,70)'; c.fillRect(0, 64, 256, 40);                     // wheel cover: satin carbon
  c.fillStyle = 'rgb(255,90,220)'; c.fillRect(0, 104, 60, 24);                    // metal, lip
  c.fillStyle = 'rgb(255,50,255)'; c.fillRect(48, 104, 30, 24);                   // nut: bright metal
  c.fillStyle = 'rgb(255,230,0)'; c.fillRect(74, 104, 182, 24);                   // dark, rubber
  return cv;
}
/**
 * Shared wheel materials. Returns { sharp, blur } MeshStandardMaterials for a compound, an optional team wheel cover colour and
 * an optional partner on the cover (slot wheelCover). Call releaseWheels() once per acquireWheels().
 */
/** cover: colour of the cover disc (null = bare carbon). brand: partner on the cover. ring: colour of a thin ring at the edge of the cover. */
export function getWheelMaterials(compound = 'M', cover = null, brand = null, ring = null) {
  const comp = COMPOUND_COLOR[compound] ? compound : 'M';
  let cov = null;
  if (cover) { const k = new THREE.Color(cover); cov = (Math.min(k.r, k.g, k.b) > 0.8 ? '#eceef0' : '#' + k.getHexString()); }   // every white cover shares one texture
  const bid = brand ? String(brand) : '';
  const rng = ring ? '#' + new THREE.Color(ring).getHexString() : null;
  const key = comp + (cov ? '|' + cov : '') + (bid ? '|' + bid.replace(/[^a-z0-9]/gi, '') : '') + (rng ? '|o' + rng : '');
  if (!WHEELS.orm) { WHEELS.orm = new THREE.CanvasTexture(paintWheelORM()); WHEELS.orm.colorSpace = THREE.NoColorSpace; WHEELS.orm.magFilter = THREE.NearestFilter; WHEELS.orm.minFilter = THREE.NearestFilter; WHEELS.orm.generateMipmaps = false; }
  let m = WHEELS.mats.get(key);
  if (!m) {
    let miss = new Set();
    const mk = blur => {
      let cv; const ms = withMissing(() => { cv = paintWheel(comp, blur, cov, bid, rng); }); for (const u of ms) miss.add(u);
      const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; t.wrapS = THREE.RepeatWrapping;
      return holdHue(new THREE.MeshStandardMaterial({ map: t, roughnessMap: WHEELS.orm, metalnessMap: WHEELS.orm, roughness: 1, metalness: 1, envMapIntensity: 0.6, name: 'wheel-' + key + (blur ? '-blur' : '') }));
    };
    m = { sharp: mk(false), blur: mk(true) };
    WHEELS.mats.set(key, m);
    if (bid && [...miss].some(u => !IMG.has(u))) (async () => {                          // the logo file was still on its way: paint again when it is in
      for (let pass = 0; pass < 3; pass++) {
        const todo = [...miss].filter(u => !IMG.has(u)); if (!todo.length) break;
        await Promise.race([Promise.all(todo.map(loadImg)), new Promise(r => setTimeout(r, 9000))]);
        if (WHEELS.mats.get(key) !== m) return;
        miss = new Set();
        for (const [mat, blur] of [[m.sharp, false], [m.blur, true]]) {
          let cv; const ms = withMissing(() => { cv = paintWheel(comp, blur, cov, bid, rng); }); for (const u of ms) miss.add(u);
          const old = mat.map.image; mat.map.image = cv; mat.map.needsUpdate = true; if (old && old.width) old.width = old.height = 1;
        }
      }
    })().catch(() => {});
  }
  return m;
}
export function acquireWheels() { WHEELS.refs++; }
export function releaseWheels() {
  if (--WHEELS.refs > 0) return;
  WHEELS.refs = 0;
  for (const m of WHEELS.mats.values()) { m.sharp.map.dispose(); m.sharp.dispose(); m.blur.map.dispose(); m.blur.dispose(); }
  WHEELS.mats.clear(); if (WHEELS.orm) { WHEELS.orm.dispose(); WHEELS.orm = null; }
}

export const LIVERY_TEAMS = Object.keys(LIVERY);
export { TEAMS, teamById, PPM as ATLAS_PPM, BASE as ATLAS_BASE };
export { SLOTS, SLOT_IDS, slotById, defaultSlots, realPlacements, realBrands, resolveSlots, DESIGNS, TEAM_DESIGNS, ENTRY_DESIGNS, designsFor, PAINTED_DETAIL, autoLivery, teamBadge, designThumb } from './livery-slots.js';
