// F1 Manager 26 helmets: Bell HP77 style shell with a painted design per driver (Three.js 0.160).
// Owner: fm_livery_artist (seeded from F1 26). Contract: createHelmet(driver, { detail: 'car' | 'hero', team: teamVisual }) -> THREE.Group
// Sponsor slots (js/livery-slots.js): helmetVisor = the logo on the visor strip, helmetSide = the logo on each side of the shell,
// helmetTop = the crown (read by the T-cam, top of the logo to the visor), helmetFront = the chin bar, helmetRear = the back of the shell,
// helmetChinSide = both sides of the chin bar (beside helmetFront), helmetLowerSide = each side under the main side logo, by the base edge.
// Hamilton's crown is not a team position: it always carries the official Perplexity symbol and wordmark (personalMark in
// js/livery-slots.js), on every team, design, colour override, detail level and quality tier. See crownArt() below.
//
// Helmet local frame: origin at the centre of the shell, +Z = front (visor), +X = the driver's left, +Y = up. Units are metres.
// One texture per driver, laid out as a polar map centred on the crown (front of the helmet at the top of the canvas),
// so the crown art (Hamilton's Perplexity logo) gets the most pixels and has no seam.
import * as THREE from 'three';
import { teamById } from './data/season.js';
import { findLogo, findTeamLogo, getImage, loadImageURL, registerLogos, preloadLiveryAssets, inkBox, holdHue, placeBrand, brandFit, withMissing, loadMissing, partnerActive, noteTeam, badgeKey } from './livery.js';
import { resolveSlots, defaultSlots, personalMark, dressOf } from './livery-slots.js';

const D2R = Math.PI / 180;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// ---------------------------------------------------------------------------------------------------------
// Shell shape
// ---------------------------------------------------------------------------------------------------------
const SH = { rx: 0.124, ryT: 0.136, ryB: 0.290, rzF: 0.160, rzR: 0.168, base: -0.116 };
/** Distance from the shell centre to the surface along azimuth th (0 = front, +90 deg = driver's left) and polar angle ph (0 = crown). */
function shellR(th, ph, mould = false) {
  const s = Math.sin(ph), c = Math.cos(ph), ct = Math.cos(th), st = Math.sin(th);
  const f = ct > 0 ? ct : 0, b = ct < 0 ? -ct : 0;
  const rz = SH.rzR + (SH.rzF - SH.rzR) * (0.5 + 0.5 * ct), ry = c >= 0 ? SH.ryT : SH.ryB;
  const rx = SH.rx * (1 - 0.07 * f * f);
  const dx = Math.abs(s * st / rx), dy = Math.abs(c / ry), dz = Math.abs(s * ct / rz), n = 2 + 0.55 * b + 0.25 * f;      // squarer tail, fuller chin
  const hxz = Math.pow(Math.pow(dx, n) + Math.pow(dz, n), 1 / n);
  let R = 1 / Math.sqrt(hxz * hxz + dy * dy);
  R *= 1 + 0.075 * f * Math.sqrt(f) * smooth(74 * D2R, 104 * D2R, ph);                 // chin bar stands proud of the visor
  R *= 1 - 0.035 * smooth(104 * D2R, 138 * D2R, ph) * (1 - 0.5 * f);                    // slight tuck under
  if (mould) return R; // no baked spoiler bulge in the continuous mould
  const q = (ph - 61 * D2R) / (5.5 * D2R); R += 0.0085 * Math.exp(-q * q) * b * b * b;  // rear spoiler lip
  const q2 = (ph - 86 * D2R) / (16 * D2R); R -= 0.004 * Math.exp(-q2 * q2) * b * b;     // waist under the lip
  return R;
}
function shellP(th, ph, out) { const R = shellR(th, ph), s = Math.sin(ph); out[0] = R * s * Math.sin(th); out[1] = R * Math.cos(ph); out[2] = R * s * Math.cos(th); return out; }
function phiForY(th, y) { let a = 0, b = 150 * D2R; for (let i = 0; i < 24; i++) { const m = (a + b) / 2; if (shellR(th, m) * Math.cos(m) > y) a = m; else b = m; } return (a + b) / 2; }
const phiEnd = th => phiForY(th, SH.base);
const dirOf = (x, y, z) => [Math.atan2(x, z), Math.acos(clamp(y / Math.hypot(x, y, z), -1, 1))];
const _p = [0, 0, 0];
/** Point of the upper shell seen from above at (x = driver's left, z = forward). Returns [th, ph]. */
function onTop(x, z) { const th = Math.atan2(x, z), h = Math.hypot(x, z); let a = 0, b = 96 * D2R; for (let i = 0; i < 24; i++) { const m = (a + b) / 2; if (shellR(th, m) * Math.sin(m) < h) a = m; else b = m; } return [th, (a + b) / 2]; }
/** Point of the shell seen in a side elevation (sgn +1 = driver's left) at (z forward, y up). */
function onSide(sgn, z, y) { let x = sgn * 0.11, tp = null; for (let i = 0; i < 16; i++) { tp = dirOf(x, y, z); shellP(tp[0], tp[1], _p); x = sgn * Math.max(0.004, Math.abs(_p[0])); } return tp; }
/** Point of the shell seen from the front (sgn +1) or rear (sgn -1) at (x = driver's left, y up). */
function onEnd(sgn, x, y) { let z = sgn * 0.14, tp = null; for (let i = 0; i < 16; i++) { tp = dirOf(x, y, z); shellP(tp[0], tp[1], _p); z = sgn * Math.max(0.004, Math.abs(_p[2])); } return tp; }

// visor aperture: > 0 inside (roughly metres from the edge)
const VIS_A = 80 * D2R;
function visorTop(a) { return 0.050 - 0.013 * a * a; }
function visorBot(a) { return -0.023 + 0.041 * a * a * a; }
function visorD(th, y) {
  const a = Math.abs(th) / VIS_A; if (a > 1.2) return -1;
  return Math.min(visorTop(a) - y, y - visorBot(a), (1 - a) * 0.11);
}
const STRIP_H = 0.019;

// ---------------------------------------------------------------------------------------------------------
// Texture mapping: polar (azimuthal) map, crown at the centre, extra resolution on the crown
// ---------------------------------------------------------------------------------------------------------
const P45 = 45 * D2R, PHMAX = 142 * D2R, RHO45 = 0.215, RHOK = (0.492 - RHO45) / (PHMAX - P45);
const rho = ph => ph <= P45 ? RHO45 * ph / P45 : RHO45 + (ph - P45) * RHOK;
const rhoInv = r => r <= RHO45 ? r / RHO45 * P45 : P45 + (r - RHO45) / RHOK;
/** Canvas position (0..1, y down) of a shell direction. */
function mapUV(th, ph, out) { const r = rho(ph); out[0] = 0.5 - r * Math.sin(th); out[1] = 0.5 - r * Math.cos(th); return out; }
const AUX_UV = [0.012, 0.012];        // black corner of the map: rubber trim, interior

// ---------------------------------------------------------------------------------------------------------
// Painting helpers
// ---------------------------------------------------------------------------------------------------------
const hex = c => { const v = new THREE.Color(c); return [Math.round(v.r * 255), Math.round(v.g * 255), Math.round(v.b * 255)]; };   // three keeps sRGB hex as linear, convert back below
function rgb(c) {
  if (Array.isArray(c)) return c;
  let s = String(c).trim();
  if (s[0] === '#') { if (s.length === 4) s = '#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3]; const n = parseInt(s.slice(1, 7), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
  return hex(s);
}
const lum = c => { const v = rgb(c); return (0.299 * v[0] + 0.587 * v[1] + 0.114 * v[2]) / 255; };
const css = c => { const v = rgb(c); return `rgb(${v[0]},${v[1]},${v[2]})`; };
const mixc = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
function hash3(i, j, k) { let h = (i * 374761393 + j * 668265263 + k * 2147483647) | 0; h = (h ^ (h >>> 13)) * 1274126177 | 0; return ((h ^ (h >>> 16)) >>> 0) / 4294967295; }
function noise3(x, y, z) {
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), fx = x - i, fy = y - j, fz = z - k;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy), w = fz * fz * (3 - 2 * fz);
  const L = (a, b, t) => a + (b - a) * t;
  return L(L(L(hash3(i, j, k), hash3(i + 1, j, k), u), L(hash3(i, j + 1, k), hash3(i + 1, j + 1, k), u), v), L(L(hash3(i, j, k + 1), hash3(i + 1, j, k + 1), u), L(hash3(i, j + 1, k + 1), hash3(i + 1, j + 1, k + 1), u), v), w);
}

// Base coat layers, evaluated per texel. Each returns a signed "inside" distance in metres (roughly), > 0 inside.
const LAYER = {
  crown: (L, x, y, z, th, ph) => (L[1] * D2R - ph) * 0.135,
  ring: (L, x, y, z, th, ph) => Math.min(ph - L[1] * D2R, L[2] * D2R - ph) * 0.135,
  band: (L, x, y, z) => { const v = y - (typeof L[3] === 'number' ? L[3] : 0) * z; return Math.min(v - L[1], L[2] - v); },
  xband: (L, x, y, z) => y < (L[4] != null ? L[4] : -0.02) ? -1 : Math.min(x - L[1], L[2] - x),
  stripe: (L, x, y) => y < (L[3] != null ? L[3] : -0.2) ? -1 : L[1] - Math.abs(x),
  lower: (L, x, y, z) => (L[1] + L[2] * z + (L[4] || 0) * z * z) - y,
  upper: (L, x, y, z) => y - (L[1] + L[2] * z + (L[4] || 0) * z * z),
  flash: (L, x, y, z) => { const t = clamp((0.16 - z) / 0.32, 0, 1), w = L[3] + (L[4] - L[3]) * t; return w - Math.abs(y - (L[1] + L[2] * z + (L[6] || 0) * z * z)); },
  blobs: (L, x, y, z) => (noise3(x * L[1] + 7.3, y * L[1] + 1.7, z * L[1] + 4.1) - L[2]) * 0.03,
  swirl: (L, x, y, z, th, ph) => (Math.sin(L[1] * th + L[2] * ph + (L[4] || 0)) - L[3]) * 0.02,
  lines: (L, x, y, z) => { const v = (y + (L[3] || 0) * z + (L[4] || 0) * Math.abs(x)) / L[1]; return L[2] - Math.abs(v - Math.round(v)) * L[1]; },
  rear: (L, x, y, z) => L[1] - z,
  chin: (L, x, y, z) => Math.min(z - 0.06, -0.03 - y),
  tris: (L, x, y, z, th, ph) => {                                       // triangle mosaic on the crown, L = [name, deg, cell, colours...]
    if (ph > L[1] * D2R) return -1;
    const v = z / L[2], u = x / L[2] + v * 0.5, i = Math.floor(u), j = Math.floor(v), up = (u - i) + (v - j) > 1 ? 1 : 0;
    L._pick = Math.floor(hash3(i, j, up + 5) * (L.length - 3 + 0.999));
    return 1;
  },
};
function colourOfLayer(L) { if (L[0] === 'tris') return L[3 + Math.min(L.length - 4, L._pick || 0)]; return L[L.length - 1]; }

// Designs from DRIVERS[].helmet notes (2026 season). base/accent/accent2 come from the data; these add the pattern.
// [layer, params..., colour]  A = accent, B = accent2, any '#hex' is literal.
const DESIGN = {
  norris: { layers: [['blobs', 46, 0.52, '#111111'], ['band', -0.075, -0.038, '#111111'], ['band', -0.036, -0.031, 'B']], num: 'side', star: true },
  piastri: { layers: [['flash', 0.035, 0.28, 0.020, 0.004, 'A'], ['flash', 0.005, 0.30, 0.012, 0.003, 'B'], ['band', -0.080, -0.045, '#111111']], num: 'crown' },
  leclerc: { layers: [['band', 0.030, 0.062, 0.18, 'A'], ['band', 0.064, 0.069, 0.18, 'B'], ['band', -0.060, -0.048, 'A'], ['ring', 20, 22.5, 'A']], side: 'unicredit', sideVariant: 'white' },
  verstappen: { layers: [['tris', 46, 0.024, '#22357f', '#16225a', '#1B2A6B', '#2a3f95'], ['band', -0.050, -0.022, 'A'], ['band', -0.076, -0.050, 'B'], ['ring', 46, 48, '#F5B800']], side: 'team', sun: true },
  hadjar: { layers: [['band', -0.004, 0.030, 0.25, 'A'], ['band', -0.022, -0.004, 0.25, 'B'], ['ring', 30, 35, 'A']], side: 'team' },
  russell: { layers: [['lower', -0.012, 0.42, '#101820'], ['flash', -0.006, 0.42, 0.007, 0.004, 'B'], ['ring', 44, 46, '#101820']], num: 'crown', numColor: '#101820' },
  antonelli: { layers: [['crown', 42, 'A'], ['flash', -0.030, 0.30, 0.012, 0.003, 'B'], ['flash', -0.054, 0.30, 0.012, 0.003, '#0B8E3F'], ['ring', 42, 44, '#C9CED1']] },
  alonso: { layers: [['band', -0.030, 0.004, 'A'], ['band', -0.056, -0.030, 'B'], ['band', -0.064, -0.056, 'A'], ['ring', 34, 36, 'A']] },
  stroll: { layers: [['lines', 0.022, 0.0016, 0.5, 0.4, 'A'], ['band', -0.060, -0.054, 'B'], ['ring', 36, 37.5, '#00665E']] },
  albon: { layers: [['crown', 48, 'A'], ['ring', 48, 54, 'B'], ['band', -0.070, -0.050, 'A']], side: 'atlassian', sideVariant: 'std' },
  sainz: { layers: [['band', -0.018, 0.034, 'A'], ['crown', 44, 'B'], ['ring', 44, 46, '#FFFFFF']], num: 'crown', numColor: '#FFFFFF' },
  hulkenberg: { layers: [['lower', -0.048, 0.10, 'B'], ['stripe', 0.024, 'A'], ['band', -0.046, -0.041, 0.10, 'A']] },
  bortoleto: { layers: [['crown', 52, 'A'], ['ring', 52, 58, 'B'], ['band', -0.062, -0.030, '#1E46C8'], ['band', -0.118, -0.062, 'B']] },
  gasly: { layers: [['xband', -0.033, -0.011, '#1B3FA0'], ['xband', -0.011, 0.011, '#FFFFFF'], ['xband', 0.011, 0.033, 'B'], ['band', -0.070, -0.064, 'A']], side: 'bwt', sideVariant: 'white' },
  colapinto: { layers: [['tris', 50, 0.030, '#74ACDF', '#E3364A', '#FFFFFF', '#74ACDF', '#FFFFFF'], ['band', -0.066, -0.040, '#111111'], ['band', -0.086, -0.066, 'B']] },
  ocon: { layers: [['lines', 0.030, 0.0012, 0.9, 0.0, 'A'], ['ring', 40, 41.5, 'A'], ['band', -0.074, -0.060, 'B']] },
  bearman: { layers: [['flash', 0.020, 0.36, 0.024, 0.004, 'A'], ['flash', -0.016, 0.36, 0.006, 0.002, 'B'], ['ring', 30, 32, 'A']] },
  lawson: { layers: [['swirl', 3, 5.5, 0.35, 0.6, 'A'], ['band', -0.076, -0.058, 'B']], side: 'team' },
  lindblad: { layers: [['flash', 0.030, 0.34, 0.020, 0.004, 'A'], ['flash', -0.004, 0.34, 0.008, 0.003, 'B']], num: 'crown', numColor: '#102030' },
  perez: { layers: [['lower', 0.004, 0.36, 'A'], ['flash', 0.008, 0.36, 0.004, 0.003, 'B'], ['ring', 40, 42, 'A']], strip: 'mexico' },
  bottas: { layers: [['swirl', 2, 4.2, 0.55, 1.2, 'A'], ['ring', 38, 40, 'B'], ['band', -0.066, -0.060, 'B']] },
  camara: { layers: [['band', -0.030, 0.006, 'A'], ['band', -0.060, -0.030, 'B'], ['ring', 36, 38, 'A']] },
  hirakawa: { layers: [['crown', 46, 'A'], ['flash', -0.020, 0.3, 0.010, 0.003, 'B']] },
  tsunoda: { layers: [['swirl', 2, 6.5, 0.6, 2.0, 'A'], ['band', -0.074, -0.056, 'B']], side: 'team' },
};
function designFor(driver) {
  const h = driver.helmet || {}; const d = DESIGN[driver.id];
  if (d) return d;
  return { layers: [['crown', 40, 'A'], ['ring', 40, 43, 'B'], ['band', -0.066, -0.046, 'B']] };      // custom drivers: crown panel and pinstripe in their colours
  void h;
}

const SIDE_KEYS = { mclaren: 'googlegemini', mercedes: 'petronas', astonmartin: 'aramco', williams: 'atlassian', audi: 'revolut', alpine: 'bwt', haas: 'toyotagazooracing', racingbulls: 'visa', cadillac: 'ifs', redbull: 'oracle', ferrari: 'unicredit' };
registerLogos([['hp'], ['unicredit'], ['unicredit', 'white'], ['bitdefender'], ['shell'], ['bell'], ['richardmille'], ['rayban'], ['vistajet'], ['bwt', 'white'], ['atlassian'], ['atlassian', 'white'],
  ...Object.values(SIDE_KEYS).flatMap(k => [[k], [k, 'white']]),
  ...Object.keys(SIDE_KEYS).flatMap(k => [[k, 'team'], [k, 'team-white']])]);

// ---------------------------------------------------------------------------------------------------------
// Hamilton's crown art. First choice: the official PNG files in assets/brand, loaded with the other livery assets.
// So that the crown never depends on a download (slow network, a helmet built before the preload has finished, a file that
// failed), the same two official files are also carried inside this module: the strings below are the bytes of
// assets/brand/perplexity-mark-offblack.svg and assets/brand/perplexity-wordmark-offblack.svg, base64, unmodified
// (tests/fm_livery_artist-slots.mjs compares them with the files). Nothing is redrawn or recoloured.
// ---------------------------------------------------------------------------------------------------------
const PPLX_MARK_URL = './assets/brand/perplexity-mark-offblack.png', PPLX_WORD_URL = './assets/brand/perplexity-wordmark-offblack.png';
const PPLX_MARK_SVG_B64 = 'PHN2ZyB3aWR0aD0iMzE0IiBoZWlnaHQ9IjMyNyIgdmlld0JveD0iMCAwIDMxNCAzMjciIGZpbGw9Im5vbmUiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyI+CjxnIGNsaXAtcGF0aD0idXJsKCNjbGlwMF8yMTI3XzIwMzEpIj4KPHBhdGggZD0iTTIyNy4wNzMgMTE4LjYxOFY2NC4yMDFDMjI3LjA3MyA2Mi40MzI1IDIyNS42NDQgNjEgMjIzLjg3OSA2MUgyMTYuODQ5QzIxNS4yMTIgNjEgMjEzLjYzNiA2MS42MzIyIDIxMi40NSA2Mi43NjA2TDE2My4xOTkgMTA5LjY1NVY2NC4yMDFDMTYzLjE5OSA2Mi40MzI1IDE2MS43NyA2MSAxNjAuMDA1IDYxSDE1My42MThDMTUxLjg1MyA2MSAxNTAuNDI0IDYyLjQzMjUgMTUwLjQyNCA2NC4yMDFWMTA5LjY1NUwxMDEuMTczIDYyLjc2MDZDOTkuOTg3MyA2MS42MzIyIDk4LjQxMDQgNjEgOTYuNzczNiA2MUg4OS43NDM0Qzg3Ljk3ODkgNjEgODYuNTQ5NyA2Mi40MzI1IDg2LjU0OTcgNjQuMjAxVjExOC42MThINjQuMTkzN0M2Mi40MjkyIDExOC42MTggNjEgMTIwLjA1MSA2MSAxMjEuODE5VjIxNy44NUM2MSAyMTkuNjE4IDYyLjQyOTIgMjIxLjA1MSA2NC4xOTM3IDIyMS4wNTFIODYuNTQ5N1YyNjIuNjY0Qzg2LjU0OTcgMjY0LjQzMyA4Ny45Nzg5IDI2NS44NjUgODkuNzQzNCAyNjUuODY1SDk2LjY3NzhDOTguMzcwNCAyNjUuODY1IDk5Ljk5NTIgMjY1LjE4OSAxMDEuMTkzIDI2My45ODhMMTUwLjQyIDIxNC42NDlWMjYyLjY2NEMxNTAuNDIgMjY0LjQzMyAxNTEuODQ5IDI2NS44NjUgMTUzLjYxNCAyNjUuODY1SDE2MC4wMDFDMTYxLjc2NiAyNjUuODY1IDE2My4xOTUgMjY0LjQzMyAxNjMuMTk1IDI2Mi42NjRWMjE0LjY0OUwyMTIuNDIyIDI2My45ODhDMjEzLjYyIDI2NS4xODkgMjE1LjI0NCAyNjUuODY1IDIxNi45MzcgMjY1Ljg2NUgyMjMuODcxQzIyNS42MzYgMjY1Ljg2NSAyMjcuMDY1IDI2NC40MzMgMjI3LjA2NSAyNjIuNjY0VjIyMS4wNTFIMjQ5LjQyMUMyNTEuMTg2IDIyMS4wNTEgMjUyLjYxNSAyMTkuNjE4IDI1Mi42MTUgMjE3Ljg1VjEyMS44MTlDMjUyLjYxNSAxMjAuMDUxIDI1MS4xODYgMTE4LjYxOCAyNDkuNDIxIDExOC42MThIMjI3LjA2NUgyMjcuMDczWk0yMTQuMjk4IDExOC42MThIMTczLjI4M0wyMTQuMjk4IDc5LjU2NTlWMTE4LjYxOFpNOTkuMzI0NiA3OS41NjU5TDE0MC4zNCAxMTguNjE4SDk5LjMyNDZWNzkuNTY1OVpNNzMuNzc0OSAyMDguMjQ3VjEzMS40MjJIMTQwLjM0TDg4LjUzNzggMTgwLjc0NkM4Ny4yNjgzIDE4MS45NTQgODYuNTQ5NyAxODMuNjMxIDg2LjU0OTcgMTg1LjM4N1YyMDguMjQ3SDczLjc3NDlaTTk5LjMyNDYgMTg5LjA0MUwxNTAuNDI0IDE0MC4zODVWMTk1LjQ0M0w5OS4zMjQ2IDI0Ni42NTlWMTg5LjA0MVpNMTYzLjE5OSAxOTUuNDQzVjE0MC4zODVMMjE0LjI5OCAxODkuMDQxVjI0Ni42NTlMMTYzLjE5OSAxOTUuNDQzWk0yMjcuMDczIDIwOC4yNDdWMTg1LjM4N0MyMjcuMDczIDE4My42MzEgMjI2LjM1NCAxODEuOTU0IDIyNS4wODUgMTgwLjc0NkwxNzMuMjgzIDEzMS40MjJIMjM5Ljg0OFYyMDguMjQ3SDIyNy4wNzNaIiBmaWxsPSIjMTIxNTE2Ii8+CjwvZz4KPGRlZnM+CjxjbGlwUGF0aCBpZD0iY2xpcDBfMjEyN18yMDMxIj4KPHJlY3Qgd2lkdGg9IjE5MS42MjMiIGhlaWdodD0iMjA0Ljg2NSIgZmlsbD0id2hpdGUiIHRyYW5zZm9ybT0idHJhbnNsYXRlKDYxIDYxKSIvPgo8L2NsaXBQYXRoPgo8L2RlZnM+Cjwvc3ZnPgo=';
const PPLX_WORD_SVG_B64 = 'PHN2ZyB3aWR0aD0iNjY4IiBoZWlnaHQ9IjI1MyIgdmlld0JveD0iMCAwIDY2OCAyNTMiIGZpbGw9Im5vbmUiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyI+CjxnIGNsaXAtcGF0aD0idXJsKCNjbGlwMF8yMTI3XzIwMzYpIj4KPHBhdGggZD0iTTUwNy42NCAxNTcuNzcyQzQ5Ny4xOTcgMTU3Ljc3MiA0OTAuOTA3IDE1Mi45NjMgNDkwLjkwNyAxNDEuODE4Vjc4SDUwMy42MDVWOTcuMzU2NUg1MzAuMTg3TDU0Ny4zOTQgMTM3LjcxMkw1NjIuNTg0IDk3LjM1NjVINTc3LjA2Mkw1NDQuNzg0IDE3NS4zNjlINTMwLjQyNEw1NDAuNjMgMTUxLjkwN0w1MjEuNDA2IDEwOC41MDFINTAzLjYwNVYxMzkuOTQxQzUwMy42MDUgMTQ0Ljc1MSA1MDUuNzQxIDE0Ni42MjggNTEwLjcyNSAxNDYuNjI4SDUyMi4yMzZWMTU3Ljc3Mkg1MDcuNjRaIiBmaWxsPSIjMTIxNTE2Ii8+CjxwYXRoIGQ9Ik00NjcuODQ1IDE1Ny43NzJWOTcuMzU2NUg0ODAuNTQzVjE1Ny43NzJINDY3Ljg0NVpNNDY3LjQ4OSA5MS4xMzlWNzhINDgwLjg5OVY5MS4xMzlINDY3LjQ4OVoiIGZpbGw9IiMxMjE1MTYiLz4KPHBhdGggZD0iTTQwNC4zNTYgMTU3Ljc3Mkw0MjUuMDA1IDEyNi4yMTVMNDA1Ljg5OSA5Ny4zNTY0SDQyMS4wODlMNDMzLjU0OSAxMTguMDAzTDQ0Ni4xMjggOTcuMzU2NEg0NjEuMzE4TDQ0Mi4yMTIgMTI2LjIxNUw0NjIuODYxIDE1Ny43NzJINDQ3LjY3MUw0MzMuNTQ5IDEzNC43NzlMNDE5LjU0NiAxNTcuNzcySDQwNC4zNTZaIiBmaWxsPSIjMTIxNTE2Ii8+CjxwYXRoIGQ9Ik0zNzcuODM0IDE1OS41MzJDMzU5LjkxNSAxNTkuNTMyIDM0OC4yODUgMTQ2Ljc0NSAzNDguMjg1IDEyNy4yNzFDMzQ4LjI4NSAxMDguNTAxIDM2MC4wMzQgOTUuNTk2NyAzNzcuMTIyIDk1LjU5NjdDMzk0LjMyOSA5NS41OTY3IDQwNS44NCAxMDcuNDQ1IDQwNS44NCAxMjUuMTU5QzQwNS44NCAxMjcuODU4IDQwNS43MjIgMTI5Ljg1MiA0MDUuMzY2IDEzMS40OTRIMzYxLjQ1OEMzNjIuMTcgMTQyLjg3NCAzNjcuNzQ3IDE0OC45NzQgMzc3Ljk1MyAxNDguOTc0QzM4NS4zMSAxNDguOTc0IDM5MC4xNzYgMTQ1LjY4OSAzOTEuOTU2IDEzOS4yMzdINDA0Ljg5MUM0MDIuMDQzIDE1MS45MDcgMzkxLjgzNyAxNTkuNTMyIDM3Ny44MzQgMTU5LjUzMlpNMzYxLjQ1OCAxMjEuNjRIMzkyLjkwNUMzOTIuMTkzIDExMS4zMTcgMzg2Ljg1MyAxMDYuMTU1IDM3Ny4xMjIgMTA2LjE1NUMzNjcuOTg0IDEwNi4xNTUgMzYyLjI4OCAxMTEuOTAzIDM2MS40NTggMTIxLjY0WiIgZmlsbD0iIzEyMTUxNiIvPgo8cGF0aCBkPSJNMzI4LjQzMSAxNTcuNzcyVjc4SDM0MS4xMjhWMTU3Ljc3MkgzMjguNDMxWiIgZmlsbD0iIzEyMTUxNiIvPgo8cGF0aCBkPSJNMjYzLjg4IDE3NS4zNjlWOTcuMzU2NEgyNzYuNTc4VjEwMy40NTdDMjgwLjM3NSA5OC40MTIyIDI4Ny4wMjEgOTUuNTk2NyAyOTQuODUzIDk1LjU5NjdDMzExLjExMSA5NS41OTY3IDMyMS4zMTYgMTA3LjkxNCAzMjEuMzE2IDEyNy41MDZDMzIxLjMxNiAxNDcuMDk3IDMxMS4xMTEgMTU5LjUzMiAyOTQuODUzIDE1OS41MzJDMjg3LjAyMSAxNTkuNTMyIDI4MC4zNzUgMTU2LjcxNiAyNzYuNTc4IDE1MS42NzJWMTc1LjM2OUgyNjMuODhaTTI5Mi4xMjMgMTQ4LjAzNUMzMDIuNjg1IDE0OC4wMzUgMzA4LjI2MyAxNDAuOTk3IDMwOC4yNjMgMTI3LjUwNkMzMDguMjYzIDExNC4xMzIgMzAyLjY4NSAxMDcuMDkzIDI5Mi4xMjMgMTA3LjA5M0MyODEuNDQzIDEwNy4wOTMgMjc1Ljg2NiAxMTQuMTMyIDI3NS44NjYgMTI3LjUwNkMyNzUuODY2IDE0MC45OTcgMjgxLjQ0MyAxNDguMDM1IDI5Mi4xMjMgMTQ4LjAzNVoiIGZpbGw9IiMxMjE1MTYiLz4KPHBhdGggZD0iTTIyNC40NzkgMTU3Ljc3MlY5Ny4zNTY0SDIzNy4xNzZWMTAzLjgwOUMyMzkuNTUgOTkuNzAyNyAyNDQuMTc4IDk3LjM1NjQgMjQ5Ljg3NCA5Ny4zNTY0SDI1OC4xODFWMTA5LjMyMkgyNDkuODc0QzI0MS4wOTIgMTA5LjMyMiAyMzcuMTc2IDExMy41NDYgMjM3LjE3NiAxMjIuOTMxVjE1Ny43NzJIMjI0LjQ3OVoiIGZpbGw9IiMxMjE1MTYiLz4KPHBhdGggZD0iTTE4OC44MiAxNTkuNTMyQzE3MC45IDE1OS41MzIgMTU5LjI3MSAxNDYuNzQ1IDE1OS4yNzEgMTI3LjI3MUMxNTkuMjcxIDEwOC41MDEgMTcxLjAxOSA5NS41OTY5IDE4OC4xMDcgOTUuNTk2OUMyMDUuMzE1IDk1LjU5NjkgMjE2LjgyNSAxMDcuNDQ1IDIxNi44MjUgMTI1LjE2QzIxNi44MjUgMTI3Ljg1OCAyMTYuNzA2IDEyOS44NTIgMjE2LjM1IDEzMS40OTVIMTcyLjQ0M0MxNzMuMTU1IDE0Mi44NzQgMTc4LjczMyAxNDguOTc0IDE4OC45MzggMTQ4Ljk3NEMxOTYuMjk2IDE0OC45NzQgMjAxLjE2MSAxNDUuNjg5IDIwMi45NDEgMTM5LjIzN0gyMTUuODc2QzIxMy4wMjggMTUxLjkwNyAyMDIuODIzIDE1OS41MzIgMTg4LjgyIDE1OS41MzJaTTE3Mi40NDMgMTIxLjY0SDIwMy44OTFDMjAzLjE3OSAxMTEuMzE3IDE5Ny44MzggMTA2LjE1NSAxODguMTA3IDEwNi4xNTVDMTc4Ljk3IDEwNi4xNTUgMTczLjI3NCAxMTEuOTAzIDE3Mi40NDMgMTIxLjY0WiIgZmlsbD0iIzEyMTUxNiIvPgo8cGF0aCBkPSJNOTcgMTc1LjM2OVY5Ny4zNTY2SDEwOS42OThWMTAzLjQ1N0MxMTMuNDk1IDk4LjQxMjQgMTIwLjE0MSA5NS41OTY5IDEyNy45NzMgOTUuNTk2OUMxNDQuMjMxIDk1LjU5NjkgMTU0LjQzNiAxMDcuOTE1IDE1NC40MzYgMTI3LjUwNkMxNTQuNDM2IDE0Ny4wOTcgMTQ0LjIzMSAxNTkuNTMyIDEyNy45NzMgMTU5LjUzMkMxMjAuMTQxIDE1OS41MzIgMTEzLjQ5NSAxNTYuNzE3IDEwOS42OTggMTUxLjY3MlYxNzUuMzY5SDk3Wk0xMjUuMjQ0IDE0OC4wMzZDMTM1LjgwNSAxNDguMDM2IDE0MS4zODMgMTQwLjk5NyAxNDEuMzgzIDEyNy41MDZDMTQxLjM4MyAxMTQuMTMyIDEzNS44MDUgMTA3LjA5NCAxMjUuMjQ0IDEwNy4wOTRDMTE0LjU2MyAxMDcuMDk0IDEwOC45ODYgMTE0LjEzMiAxMDguOTg2IDEyNy41MDZDMTA4Ljk4NiAxNDAuOTk3IDExNC41NjMgMTQ4LjAzNiAxMjUuMjQ0IDE0OC4wMzZaIiBmaWxsPSIjMTIxNTE2Ii8+CjwvZz4KPGRlZnM+CjxjbGlwUGF0aCBpZD0iY2xpcDBfMjEyN18yMDM2Ij4KPHJlY3Qgd2lkdGg9IjQ4MC42MTUiIGhlaWdodD0iOTcuMzY5MyIgZmlsbD0id2hpdGUiIHRyYW5zZm9ybT0idHJhbnNsYXRlKDk3IDc4KSIvPgo8L2NsaXBQYXRoPgo8L2RlZnM+Cjwvc3ZnPgo=';
const PPLX_EMBED = { mark: null, word: null, ready: null };
function embeddedCrown() {
  if (!PPLX_EMBED.ready) {
    const load = b64 => new Promise(res => {
      if (typeof Image === 'undefined') return res(null);
      const im = new Image(); im.onload = () => res(im.naturalWidth ? im : null); im.onerror = () => res(null); im.src = 'data:image/svg+xml;base64,' + b64;
    });
    PPLX_EMBED.ready = Promise.all([load(PPLX_MARK_SVG_B64), load(PPLX_WORD_SVG_B64)]).then(([m, w]) => { PPLX_EMBED.mark = m; PPLX_EMBED.word = w; return !!(m && w); });
  }
  return PPLX_EMBED.ready;
}
embeddedCrown();
/** The two official images for the crown: { mark, word, src: 'file' | 'embedded' }, or null in the first moments before either source has decoded. */
function crownArt() {
  const mark = getImage(PPLX_MARK_URL), word = getImage(PPLX_WORD_URL);
  if (mark && word) return { mark, word, src: 'file' };
  if (PPLX_EMBED.mark && PPLX_EMBED.word) return { mark: PPLX_EMBED.mark, word: PPLX_EMBED.word, src: 'embedded' };
  return null;
}
// Crown stack, from the Bell top view: wordmark 39 % of the shell width, symbol 0.31 x wordmark width, gap 0.06 x wordmark width,
// top of the symbol just ahead of the apex, the stack runs rearwards, the top of the logo points to the visor.
const CROWN = { wordW: 0.39 * 2 * 0.124, markK: 0.31, gapK: 0.06, zTop: 0.004 };

/** Logos are loaded together with the livery assets. The crown art is ready before this resolves. */
export function preloadHelmetAssets() { return Promise.all([preloadLiveryAssets(), embeddedCrown()]).then(() => undefined); }

// ---- texel sources for decals ----
const SRC = new Map();
function texels(src, key, tint) {
  const k = key + '|' + (tint || '');
  let s = SRC.get(k); if (s) return s;
  const box = src.naturalWidth ? inkBox(src) : [0, 0, 1, 1];
  const fw = src.naturalWidth || src.width, fh = src.naturalHeight || src.height;
  const vec = /^data:image\/svg/.test(src.src || '');                 // vector source: rasterise at full decal resolution
  const sw = fw * box[2], sh = fh * box[3], w = Math.max(2, vec ? 640 : Math.min(640, Math.round(sw))), h = Math.max(2, Math.round(w * sh / sw));
  const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d', { willReadFrequently: true });
  x.imageSmoothingQuality = 'high'; x.drawImage(src, box[0] * fw, box[1] * fh, sw, sh, 0, 0, w, h);
  if (tint) { x.globalCompositeOperation = 'source-in'; x.fillStyle = css(tint); x.fillRect(0, 0, w, h); }
  let data; try { data = x.getImageData(0, 0, w, h).data; } catch (e) { data = null; }
  s = { w, h, data, aspect: sw / sh }; SRC.set(k, s); return s;
}
const FONT_NUM = "'Saira Condensed','Titillium Web','Arial Narrow',Arial,sans-serif";
const FONT_TXT = "'Titillium Web','Saira Condensed',Arial,Helvetica,sans-serif";
/** Renders a line of text to a tight canvas (used as a decal source). */
function textSrc(str, o = {}) {
  const px = 120, font = `${o.italic ? 'italic ' : ''}${o.weight || 800} ${px}px ${o.font || FONT_TXT}`;
  const key = 'txt|' + str + '|' + font + '|' + (o.color || '') + '|' + (o.outline || '') + '|' + (o.outlineW || '') + '|' + (o.spacing || 0) + '|' + (o.skew || 0) + '|' + (o.outline2 || '');
  let s = SRC.get(key); if (s) return s;
  const c = document.createElement('canvas'); let x = c.getContext('2d', { willReadFrequently: true }); x.font = font; try { x.letterSpacing = (o.spacing || 0) + 'px'; } catch (e) { /* older engines */ }
  const ow = (o.outline ? (o.outlineW || 10) : 0) + (o.outline2 ? (o.outline2W || 8) : 0), pad = ow + 6 + (o.skew ? px * Math.abs(o.skew) : 0), m = x.measureText(str);
  const asc = m.actualBoundingBoxAscent || px * 0.75, desc = m.actualBoundingBoxDescent || 0;
  c.width = Math.ceil(m.width + pad * 2 + 4); c.height = Math.ceil(asc + desc + pad * 2);
  x = c.getContext('2d', { willReadFrequently: true }); x.font = font; try { x.letterSpacing = (o.spacing || 0) + 'px'; } catch (e) { /* older engines */ }
  x.textBaseline = 'alphabetic'; x.lineJoin = 'round';
  if (o.skew) x.transform(1, 0, -o.skew, 1, o.skew * (pad + asc), 0);
  if (o.outline2) { x.lineWidth = ((o.outline ? (o.outlineW || 10) : 0) + (o.outline2W || 8)) * 2; x.strokeStyle = css(o.outline2); x.strokeText(str, pad, pad + asc); }
  if (o.outline) { x.lineWidth = (o.outlineW || 10) * 2; x.strokeStyle = css(o.outline); x.strokeText(str, pad, pad + asc); }
  x.fillStyle = css(o.color || '#111'); x.fillText(str, pad, pad + asc);
  s = { w: c.width, h: c.height, data: x.getImageData(0, 0, c.width, c.height).data, aspect: c.width / c.height, capH: asc / c.height }; SRC.set(key, s); return s;
}

// A brand fitted into a box, rendered flat (the decal projector then wraps it onto the shell).
const STICKER_PPM = 5600;
function brandSticker(brand, bw, bh, hc, surface, plate, mark) {
  const key = 'brand|' + brand + '|' + bw + '|' + bh + '|' + hc + '|' + surface + '|' + (plate || '') + (mark ? '|mark' : '');
  let s = SRC.get(key); if (s) return s;
  const W = Math.max(8, Math.round(bw * 1.16 * STICKER_PPM)), H = Math.max(8, Math.round(Math.max(bh, hc) * 1.16 * STICKER_PPM));
  const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d', { willReadFrequently: true });
  x.imageSmoothingQuality = 'high'; x.translate(W / 2, H / 2); x.scale(STICKER_PPM, STICKER_PPM);
  // At strip height a colour gradient is only a few pixels high. Use the
  // high contrast version on the strip, keeping full-colour crests intact.
  const r = placeBrand(x, brand, bw, bh, { hc, surface, plate, mark, prefer: bh <= 0.012 ? 'mono' : undefined });
  if (!r || !r.ok) { c.width = c.height = 1; return null; }       // file still loading: the skin repaints when it is in
  let data; try { data = x.getImageData(0, 0, W, H).data; } catch (e) { data = null; }
  s = { w: W, h: H, data, aspect: W / H, mw: W / STICKER_PPM }; c.width = c.height = 1;
  SRC.set(key, s); return s;
}
// update 10: the partner behind a team's look as a plate in the look's base colour with the wordmark in its accent (gold Gucci on
// black), for paint the accent does not read on. Same record as brandSticker.
function lookSticker(look, id, bw, bh, hc, mark) {
  const key = 'lookplate|' + look.team + '|' + look.id + '|' + id + '|' + bw + '|' + bh + '|' + hc;
  let s = SRC.get(key); if (s) return s;
  const im = findLogo(id, 'white'); if (!im) return null;
  let [w, h] = brandFit(id, bw, bh, hc, mark);
  const k = Math.min(1, bw / (w + h * 1.5)); w *= k; h *= k;
  const pw = w + h * 1.5, ph = h * 2.3, W = Math.max(8, Math.round(pw * STICKER_PPM)), H = Math.max(8, Math.round(ph * STICKER_PPM));
  const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d', { willReadFrequently: true });
  x.imageSmoothingQuality = 'high';
  const r = H * 0.26, e = Math.max(1, H * 0.035), rr = (q, rad) => { x.beginPath(); x.moveTo(q + rad, q); x.arcTo(W - q, q, W - q, H - q, rad); x.arcTo(W - q, H - q, q, H - q, rad); x.arcTo(q, H - q, q, q, rad); x.arcTo(q, q, W - q, q, rad); x.closePath(); };
  rr(0, r); x.fillStyle = look.livery.accent; x.fill(); rr(e, r - e); x.fillStyle = look.livery.base; x.fill();
  const b = inkBox(im), fw = im.naturalWidth || im.width, fh = im.naturalHeight || im.height, dw = w * STICKER_PPM, dh = h * STICKER_PPM;
  const t = document.createElement('canvas'); t.width = Math.max(2, Math.round(dw)); t.height = Math.max(2, Math.round(dh)); const tx = t.getContext('2d');
  tx.imageSmoothingQuality = 'high'; tx.drawImage(im, b[0] * fw, b[1] * fh, b[2] * fw, b[3] * fh, 0, 0, t.width, t.height);
  tx.globalCompositeOperation = 'source-in'; tx.fillStyle = look.livery.accent; tx.fillRect(0, 0, t.width, t.height);
  x.drawImage(t, (W - t.width) / 2, (H - t.height) / 2); t.width = t.height = 1;
  let data; try { data = x.getImageData(0, 0, W, H).data; } catch (err) { data = null; }
  s = { w: W, h: H, data, aspect: W / H, mw: pw }; c.width = c.height = 1;
  SRC.set(key, s); return s;
}

// The model and the fallback share a polar UV chart but not the same shell.
// Inverse tangent scales, measured on the model at each sticker bed. The chin
// also shears towards the nose. The strip is unrolled onto separate glass.
function stickerFrame(at, p, o) {
  if (o.normal && o.normal[1] === 1) return [1.09, 0.85, 0];
  const a = Math.abs(at[0]);
  if (a < VIS_A && visorD(at[0], p[1]) > 0) return [1, 1, 0];
  if (a < 0.3) return [1.15, 0.93, 0];
  if (a < 1 && p[1] < 0) return [0.89, 1.05, 0.18 * Math.sign(at[0])];
  if (a > 2.85) return [1.08, 0.95, 0];
  if (a > 1.3 && a < 1.84) return p[1] < 0 ? [0.76, 1.05, 0] : [0.82, 1, 0];
  return [1, 1, 0];
}

class HelmetPainter {
  constructor(canvas, model) { this.model = model; this.cv = canvas; this.N = canvas.width; this.ctx = canvas.getContext('2d', { willReadFrequently: true }); this.ctx.lineJoin = 'round'; this.ctx.lineCap = 'round'; }
  px(tp) { const r = rho(tp[1]); return [(0.5 - r * Math.sin(tp[0])) * this.N, (0.5 - r * Math.cos(tp[0])) * this.N]; }
  /** Traces a path through shell points [[th, ph], ...], subdividing along the surface. */
  trace(pts, closed) {
    const c = this.ctx, a = [0, 0, 0], b = [0, 0, 0]; c.beginPath(); const n = pts.length, m = closed ? n : n - 1;
    for (let i = 0; i < m; i++) {
      const p = pts[i], q = pts[(i + 1) % n]; shellP(p[0], p[1], a); shellP(q[0], q[1], b);
      const steps = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / 0.004));
      for (let s = i === 0 ? 0 : 1; s <= steps; s++) {
        const t = s / steps, d = dirOf(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t), v = this.px(d);
        if (i === 0 && s === 0) c.moveTo(v[0], v[1]); else c.lineTo(v[0], v[1]);
      }
    }
    if (closed) c.closePath();
  }
  stroke(pts, w, col, closed) { this.trace(pts, closed); const c = this.ctx; c.strokeStyle = css(col); c.lineWidth = Math.max(1, w * 1.75 * this.N); c.stroke(); return this; }
  fill(pts, col, alpha = 1) { this.trace(pts, true); const c = this.ctx; c.globalAlpha = alpha; c.fillStyle = typeof col === 'string' || Array.isArray(col) ? css(col) : col; c.fill(); c.globalAlpha = 1; return this; }
  /**
   * Projects a flat sticker onto the shell. at = [th, ph] (centre), w = width in metres (or h = height), rot in degrees
   * (0 = top of the sticker towards the crown; positive turns it clockwise seen from outside).
   */
  decal(src, at, o = {}) {
    if (!src || !src.data) return this;
    const P0 = shellP(at[0], at[1], [0, 0, 0]);
    const [kx, ky, skew] = this.model ? stickerFrame(at, P0, o) : [1, 1, 0];
    const N = this.N, width = o.w != null ? o.w : o.h * src.aspect, w = kx * width, h = ky * width / src.aspect;
    // frame: normal, up (towards the crown), right
    const e = 0.02, A = shellP(at[0], Math.max(0.0005, at[1] - e), [0, 0, 0]), B = shellP(at[0], at[1] + e, [0, 0, 0]);
    let up = [A[0] - B[0], A[1] - B[1], A[2] - B[2]];
    const C = shellP(at[0] + e, Math.max(0.02, at[1]), [0, 0, 0]), Dq = shellP(at[0] - e, Math.max(0.02, at[1]), [0, 0, 0]);
    const tt = [C[0] - Dq[0], C[1] - Dq[1], C[2] - Dq[2]];
    let n = [up[1] * tt[2] - up[2] * tt[1], up[2] * tt[0] - up[0] * tt[2], up[0] * tt[1] - up[1] * tt[0]];
    let l = Math.hypot(n[0], n[1], n[2]) || 1; n = [n[0] / l, n[1] / l, n[2] / l];
    if (n[0] * P0[0] + n[1] * P0[1] + n[2] * P0[2] < 0) n = [-n[0], -n[1], -n[2]];
    if (o.normal) n = o.normal;
    if (o.up) up = o.up.slice();
    const dn = up[0] * n[0] + up[1] * n[1] + up[2] * n[2]; up = [up[0] - dn * n[0], up[1] - dn * n[1], up[2] - dn * n[2]]; l = Math.hypot(up[0], up[1], up[2]) || 1; up = [up[0] / l, up[1] / l, up[2] / l];
    let rt = [up[1] * n[2] - up[2] * n[1], up[2] * n[0] - up[0] * n[2], up[0] * n[1] - up[1] * n[0]];
    if (o.rot) { const a = -o.rot * D2R, ca = Math.cos(a), sa = Math.sin(a); const u2 = [up[0] * ca + rt[0] * sa, up[1] * ca + rt[1] * sa, up[2] * ca + rt[2] * sa]; rt = [rt[0] * ca - up[0] * sa, rt[1] * ca - up[1] * sa, rt[2] * ca - up[2] * sa]; up = u2; }
    // bounding box on the canvas
    let x0 = N, y0 = N, x1 = 0, y1 = 0;
    for (let i = -4; i <= 4; i++) for (let j = -4; j <= 4; j++) {
      const sy = j / 8 * h * 1.12, sx = i / 8 * w * 1.12 + skew * sy, d = dirOf(P0[0] + rt[0] * sx + up[0] * sy, P0[1] + rt[1] * sx + up[1] * sy, P0[2] + rt[2] * sx + up[2] * sy), v = this.px(d);
      if (v[0] < x0) x0 = v[0]; if (v[0] > x1) x1 = v[0]; if (v[1] < y0) y0 = v[1]; if (v[1] > y1) y1 = v[1];
    }
    x0 = Math.max(0, Math.floor(x0) - 3); y0 = Math.max(0, Math.floor(y0) - 3); x1 = Math.min(N, Math.ceil(x1) + 3); y1 = Math.min(N, Math.ceil(y1) + 3);
    if (x1 <= x0 || y1 <= y0) return this;
    const img = this.ctx.getImageData(x0, y0, x1 - x0, y1 - y0), dd = img.data, sd = src.data, SW = src.w, SHh = src.h, Rl = 0.14, alpha = o.alpha != null ? o.alpha : 1;
    const P = [0, 0, 0];
    for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) {
      const u = (i + 0.5) / N - 0.5, v = (j + 0.5) / N - 0.5, r = Math.hypot(u, v); if (r > 0.497) continue;
      const th = Math.atan2(-u, -v), ph = rhoInv(r); shellP(th, ph, P);
      const dx = P[0] - P0[0], dy = P[1] - P0[1], dz = P[2] - P0[2];
      if (Math.abs(dx * n[0] + dy * n[1] + dz * n[2]) > 0.07) continue;
      let sx = dx * rt[0] + dy * rt[1] + dz * rt[2], sy = dx * up[0] + dy * up[1] + dz * up[2];
      sx = Rl * Math.asin(clamp(sx / Rl, -1, 1)); sy = Rl * Math.asin(clamp(sy / Rl, -1, 1));
      const fu = ((sx - skew * sy) / w + 0.5) * SW - 0.5, fv = (0.5 - sy / h) * SHh - 0.5;
      if (fu < -1 || fv < -1 || fu > SW || fv > SHh) continue;
      const iu = Math.floor(fu), iv = Math.floor(fv), au = fu - iu, av = fv - iv;
      let R = 0, G = 0, Bc = 0, Aa = 0;
      for (let k = 0; k < 4; k++) {
        const xx = iu + (k & 1), yy = iv + (k >> 1); if (xx < 0 || yy < 0 || xx >= SW || yy >= SHh) continue;
        const wgt = ((k & 1) ? au : 1 - au) * ((k >> 1) ? av : 1 - av), q = (yy * SW + xx) * 4, a = sd[q + 3] / 255 * wgt;
        R += sd[q] * a; G += sd[q + 1] * a; Bc += sd[q + 2] * a; Aa += a;
      }
      if (Aa < 0.004) continue;
      const o4 = ((j - y0) * (x1 - x0) + (i - x0)) * 4, a = Aa * alpha;
      dd[o4] = dd[o4] * (1 - a) + (R / Aa) * a; dd[o4 + 1] = dd[o4 + 1] * (1 - a) + (G / Aa) * a; dd[o4 + 2] = dd[o4 + 2] * (1 - a) + (Bc / Aa) * a; dd[o4 + 3] = 255;
    }
    this.ctx.putImageData(img, x0, y0);
    return this;
  }
  /** Mean colour of the paint already on the shell around a point, as '#rrggbb'. */
  surfaceAt(tp, r = 4) {
    const v = this.px(tp), x0 = Math.max(0, Math.round(v[0]) - r), y0 = Math.max(0, Math.round(v[1]) - r), n = 2 * r + 1;
    try {
      const d = this.ctx.getImageData(x0, y0, n, n).data; let R = 0, G = 0, B = 0, c = 0;
      for (let i = 0; i < d.length; i += 4) { R += d[i]; G += d[i + 1]; B += d[i + 2]; c++; }
      return '#' + [R / c, G / c, B / c].map(q => Math.round(q).toString(16).padStart(2, '0')).join('');
    } catch (e) { return '#808080'; }
  }
  /**
   * The paint under a w x h sticker centred at a shell point (same frame as decal()): { hex (mean), busy, spread }.
   * busy = the sticker would straddle two paints (a band, a ring, a mosaic), so a logo there needs another spot or a panel.
   */
  sampleBox(at, w, h, o = {}) {
    const P0 = shellP(at[0], at[1], [0, 0, 0]);
    const [kx, ky, skew] = this.model ? stickerFrame(at, P0, o) : [1, 1, 0];
    let up = o.up ? o.up.slice() : null, n = o.normal || null;
    if (!up || !n) {
      const e = 0.02, A = shellP(at[0], Math.max(0.0005, at[1] - e), [0, 0, 0]), B = shellP(at[0], at[1] + e, [0, 0, 0]);
      if (!up) up = [A[0] - B[0], A[1] - B[1], A[2] - B[2]];
      if (!n) { const l0 = Math.hypot(P0[0], P0[1], P0[2]) || 1; n = [P0[0] / l0, P0[1] / l0, P0[2] / l0]; }
    }
    const dn = up[0] * n[0] + up[1] * n[1] + up[2] * n[2]; up = [up[0] - dn * n[0], up[1] - dn * n[1], up[2] - dn * n[2]];
    const l = Math.hypot(up[0], up[1], up[2]) || 1; up = [up[0] / l, up[1] / l, up[2] / l];
    const rt = [up[1] * n[2] - up[2] * n[1], up[2] * n[0] - up[0] * n[2], up[0] * n[1] - up[1] * n[0]];
    let R = 0, G = 0, B = 0, c = 0, lo = 1, hi = 0, cmax = 0; const cols = [];
    try {
      const pts = [];
      let x0 = this.N - 1, y0 = this.N - 1, x1 = 0, y1 = 0;
      for (let i = -3; i <= 3; i++) for (let j = -2; j <= 2; j++) {
        const sy = j / 2 * h * ky * 0.60, sx = i / 3 * w * kx * 0.53 + skew * sy, v = this.px(dirOf(P0[0] + rt[0] * sx + up[0] * sy, P0[1] + rt[1] * sx + up[1] * sy, P0[2] + rt[2] * sx + up[2] * sy));
        const px = clamp(Math.round(v[0]), 0, this.N - 1), py = clamp(Math.round(v[1]), 0, this.N - 1);
        pts.push(px, py);
        if (px < x0) x0 = px; if (px > x1) x1 = px;
        if (py < y0) y0 = py; if (py > y1) y1 = py;
      }
      const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
      const data = this.ctx.getImageData(x0, y0, bw, bh).data;
      for (let k = 0; k < pts.length; k += 2) {
        const off = ((pts[k + 1] - y0) * bw + (pts[k] - x0)) * 4;
        const r = data[off], g = data[off + 1], b = data[off + 2];
        R += r; G += g; B += b; c++; cols.push([r, g, b]);
        const L = lum([r, g, b]); if (L < lo) lo = L; if (L > hi) hi = L;
      }
    } catch (e) { return { hex: '#808080', busy: false, spread: 0 }; }
    const m = [R / c, G / c, B / c];
    for (const q of cols) cmax = Math.max(cmax, Math.abs(q[0] - m[0]) + Math.abs(q[1] - m[1]) + Math.abs(q[2] - m[2]));
    return { hex: '#' + m.map(q => Math.round(q).toString(16).padStart(2, '0')).join(''), busy: (hi + 0.05) / (lo + 0.05) > 1.6 || cmax > 150, spread: cmax };
  }
  /**
   * A sponsor's logo as the paint shop would apply it: fitted into a bw x bh box (metres; hc = taller box for compact marks),
   * artwork variant chosen for the paint under it. o.surface = the paint is known and plain there. Otherwise the paint under
   * the sticker is read: where it straddles a band, ring or mosaic the logo first tries the other spots in o.alt ([th, ph]
   * list), then a smaller size, and as the last resort it gets a plain panel so it always reads.
   */
  brand(id, at, bw, bh, o = {}) {
    const hc = o.hc || bh;
    if (o.surface) {
      const src = brandSticker(id, bw, bh, hc, o.surface, null, o.mark);
      if (src) this.decal(src, at, Object.assign({}, o, { w: src.mw, h: undefined }));
      return this;
    }
    let pick = null;
    for (const k of [1, 0.8, 0.64]) {
      const [w, h] = brandFit(id, bw * k, bh * k, hc * k, o.mark);
      for (const p of [at, ...(o.alt || [])]) { const sb = this.sampleBox(p, w, h, o); if (!sb.busy) { pick = { at: p, k, hex: sb.hex }; break; } }
      if (pick) break;
    }
    let src;
    if (pick) src = brandSticker(id, bw * pick.k, bh * pick.k, hc * pick.k, pick.hex, null, o.mark);
    else { const [w, h] = brandFit(id, bw, bh, hc, o.mark), sb = this.sampleBox(at, w, h, o); pick = { at }; src = brandSticker(id, bw, bh, hc, sb.hex, lum(sb.hex) > 0.30 ? '#111111' : '#ffffff', o.mark); }
    if (src) this.decal(src, pick.at, Object.assign({}, o, { w: src.mw, h: undefined }));
    return this;
  }
  logo(key, at, o = {}) { const im = o.img || findLogo(key, o.variant); if (im) return this.decal(texels(im, 'logo|' + key + '|' + (o.variant || '') + '|' + (im.src || ''), o.tint), at, o); if (o.text === '') return this; return this.text(o.text != null ? o.text : String(key).toUpperCase(), at, Object.assign({ color: o.tint || o.color || '#111' }, o)); }
  text(str, at, o = {}) { return this.decal(textSrc(String(str), o), at, o); }
}

// Shell position of every texel (x, y, z, th, ph, visor distance, trim), shared by all drivers of one map size.
const GRID = new Map();
function texelGrid(N) {
  let G = GRID.get(N); if (G) return G;
  const data = new Float32Array(N * N * 7), P = [0, 0, 0];
  const ends = new Float32Array(720); for (let k = 0; k < 720; k++) ends[k] = phiEnd((k / 720) * Math.PI * 2 - Math.PI);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const o = (j * N + i) * 7, u = (i + 0.5) / N - 0.5, v = (j + 0.5) / N - 0.5, r = Math.hypot(u, v);
    if (r > 0.4965) { data[o + 4] = -1; continue; }
    const th = Math.atan2(-u, -v), ph = rhoInv(r); shellP(th, ph, P);
    const pe = ends[Math.min(719, Math.floor((th + Math.PI) / (Math.PI * 2) * 720))];
    data[o] = P[0]; data[o + 1] = P[1]; data[o + 2] = P[2]; data[o + 3] = th; data[o + 4] = ph; data[o + 5] = visorD(th, P[1]); data[o + 6] = pe - ph;
  }
  G = { data }; GRID.set(N, G); return G;
}
/** Base coat, visor and trim, written texel by texel. */
function basePass(N, spec, model) {
  const cv = document.createElement('canvas'); cv.width = cv.height = N;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  const img = ctx.createImageData(N, N), d = img.data;
  const base = rgb(spec.base), bR = base[0], bG = base[1], bB = base[2];
  const eps = 1.2 * 0.26 / N;
  const layers = spec.layers.map(L => {
    const isTris = L[0] === 'tris';
    const soft = L[0] === 'blobs' || L[0] === 'swirl' ? 0.0012 : 0.0009;
    return {
      L,
      f: LAYER[L[0]],
      col: isTris ? null : rgb(L[L.length - 1]),
      trisCols: isTris ? L.slice(3).map(rgb) : null,
      alpha: L.alpha != null ? L.alpha : 1,
      lo: -soft - eps,
      hi: soft + eps,
    };
  });
  const nLayers = layers.length;
  const vTop = rgb(spec.visor[0]), vBot = rgb(spec.visor[1]);
  const vTopR = vTop[0], vTopG = vTop[1], vTopB = vTop[2];
  const vDR = vBot[0] - vTopR, vDG = vBot[1] - vTopG, vDB = vBot[2] - vTopB;
  const strip = spec.stripFn, gold = spec.shade;
  const G = texelGrid(N), gd = G.data;
  const total = N * N;
  const invVisA = 1 / VIS_A;
  // The seated model needs the full painted seal. The mould has a rolled rim.
  const trimStart = model ? 0.050 : 0.016;
  const vdLo = -0.0035 - eps, vdHi = -0.0035 + eps, eps2 = eps * 2;
  const shadeTmp = [0, 0, 0];
  for (let p = 0; p < total; p++) {
    const o = p * 4, g7 = p * 7;
    const ph = gd[g7 + 4];
    if (ph < 0) { d[o] = 10; d[o + 1] = 10; d[o + 2] = 11; d[o + 3] = 255; continue; }
    const x = gd[g7], y = gd[g7 + 1], z = gd[g7 + 2], th = gd[g7 + 3], vd = gd[g7 + 5];
    const trim = gd[g7 + 6] < trimStart ? smooth(trimStart, trimStart - 0.008, gd[g7 + 6]) : 0;
    let cR = bR, cG = bG, cB = bB;
    if (gold) {
      shadeTmp[0] = cR; shadeTmp[1] = cG; shadeTmp[2] = cB;
      const sc = gold(shadeTmp, x, y, z, th, ph);
      cR = sc[0]; cG = sc[1]; cB = sc[2];
    }
    for (let li = 0; li < nLayers; li++) {
      const l = layers[li];
      const dist = l.f(l.L, x, y, z, th, ph);
      if (dist <= l.lo) continue;
      const a = smooth(l.lo, l.hi, dist) * l.alpha;
      const tc = l.col || l.trisCols[Math.min(l.trisCols.length - 1, l.L._pick || 0)];
      cR += (tc[0] - cR) * a;
      cG += (tc[1] - cG) * a;
      cB += (tc[2] - cB) * a;
    }
    // visor: gasket, sun strip, tinted glass
    if (vd > vdLo) {
      const edge = smooth(vdLo, vdHi, vd);
      cR += (12 - cR) * edge;
      cG += (12 - cG) * edge;
      cB += (13 - cB) * edge;
      if (vd > 0) {
        const a = Math.abs(th) * invVisA, top = visorTop(a);
        let gR, gG, gB;
        if (top - y < STRIP_H) {
          const g = strip(th, (top - y) / STRIP_H);
          gR = g[0]; gG = g[1]; gB = g[2];
        } else {
          const t = clamp((top - STRIP_H - y) * 20, 0, 1);
          gR = vTopR + vDR * t; gG = vTopG + vDG * t; gB = vTopB + vDB * t;
        }
        const va = smooth(0, eps2, vd);
        cR += (gR - cR) * va;
        cG += (gG - cG) * va;
        cB += (gB - cB) * va;
      }
    }
    if (trim > 0) {
      cR += (14 - cR) * trim;
      cG += (14 - cG) * trim;
      cB += (15 - cB) * trim;
    }
    d[o] = cR; d[o + 1] = cG; d[o + 2] = cB; d[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return cv;
}

// ---- shared roughness map: the visor glass is glossy whatever the shell finish ----
let ROUGH = null, roughRefs = 0;
function roughnessMap() {
  if (ROUGH) return ROUGH;
  const N = 256, cv = document.createElement('canvas'); cv.width = cv.height = N; const ctx = cv.getContext('2d'), img = ctx.createImageData(N, N), d = img.data, P = [0, 0, 0];
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const o = (j * N + i) * 4, u = (i + 0.5) / N - 0.5, v = (j + 0.5) / N - 0.5, r = Math.hypot(u, v); let g = 255;
    if (r < 0.497) { const th = Math.atan2(-u, -v), ph = rhoInv(r); shellP(th, ph, P); const a = Math.abs(th) / VIS_A; if (visorD(th, P[1]) > 0.001 && visorTop(a) - P[1] > STRIP_H) g = 30; }
    d[o] = 255; d[o + 1] = g; d[o + 2] = g < 100 ? 150 : 0; d[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  ROUGH = new THREE.CanvasTexture(cv); ROUGH.colorSpace = THREE.NoColorSpace;
  return ROUGH;
}

// ---------------------------------------------------------------------------------------------------------
// Art
// ---------------------------------------------------------------------------------------------------------
const mirrorTP = pts => pts.map(p => [-p[0], p[1]]);
// side of the chin bar (sgn +1 = driver's left), 39 degrees round from the centre line, at height y
const chinSide = (sgn, y) => { const th = sgn * 39 * D2R; return [th, phiForY(th, y)]; };
function star(sgn, z, y, r) { const pts = []; for (let k = 0; k < 10; k++) { const a = k / 10 * Math.PI * 2 + Math.PI / 2, rr = k % 2 ? r * 0.42 : r; pts.push(onSide(sgn, z + Math.cos(a) * rr * sgn * -1, y + Math.sin(a) * rr)); } return pts; }

/** Lewis Hamilton, 2026 Ferrari season helmet (Bell HP77). Placement follows assets/brand/HAMILTON_HELMET.md. */
function paintHamilton(P, N, tv, slots) {
  const on = b => partnerActive(tv, b), moved = !!(tv && tv.id && tv.id !== 'ferrari');
  const red = '#D0142C', ink = '#121516', yellow = '#F8DE00';
  const T = (x, z) => onTop(x, z);
  // --- crown: red pinstripe teardrop with the two lightning strokes running to the forehead
  const tearL = [[0, -0.106], [0.030, -0.102], [0.058, -0.085], [0.076, -0.050], [0.082, -0.016], [0.080, 0.016], [0.069, 0.046], [0.053, 0.064]].map(p => T(p[0], p[1]));
  const boltL = [[0.053, 0.064], [0.043, 0.030], [0.041, 0.092], [0.031, 0.116]].map(p => T(p[0], p[1]));
  const outerL = [[0.060, -0.124], [0.086, -0.116], [0.104, -0.058], [0.106, 0.012], [0.094, 0.078]].map(p => T(p[0], p[1]));
  for (const s of [1, -1]) {
    const f = s > 0 ? (a => a) : mirrorTP;
    P.stroke(f(tearL), 0.0017, red); P.stroke(f(boltL), 0.0017, red); P.stroke(f(outerL), 0.0012, red);
  }
  // --- sides: three swept panels with the seven title stars, lower line work
  for (const s of [1, -1]) {
    const S = (z, y) => onSide(s, z, y);
    P.stroke([S(0.030, 0.052), S(-0.050, 0.056), S(-0.118, 0.062)], 0.0013, red);
    const panels = [[0.010, 0.046, -0.112, 0.022], [0.020, 0.012, -0.100, 0.022], [0.034, -0.022, -0.080, 0.022]];
    panels.forEach((q, k) => {
      const [zf, yt, zr, hgt] = q, pts = [S(zf, yt), S(zr, yt + 0.006), S(zr - 0.014, yt + 0.006 - hgt * 0.55), S(zr + 0.012, yt - hgt + 0.004), S(zf - 0.012, yt - hgt)];
      P.fill(pts, '#F0A91E', 0.30); P.stroke(pts, 0.0013, red, true);
      const ns = k === 2 ? 1 : 3;
      for (let i = 0; i < ns; i++) { const zs = (zf + zr) / 2 - 0.012 - (i - (ns - 1) / 2) * 0.017, st = star(s, zs, yt - hgt / 2 + 0.002, 0.0062); P.fill(st, yellow, 1); P.stroke(st, 0.0009, red, true); }
    });
    P.stroke([S(0.150, -0.050), S(0.095, -0.058), S(0.060, -0.046), S(-0.020, -0.046), S(-0.040, -0.058), S(-0.135, -0.058)], 0.0016, red);
    P.stroke([S(0.140, -0.084), S(0.070, -0.094), S(0.030, -0.080), S(-0.060, -0.080), S(-0.078, -0.092), S(-0.130, -0.092)], 0.0013, red);
    // sponsors
    if (slots.helmetSide === 'unicredit') P.logo('unicredit', S(-0.006, 0.100), { w: 0.128, rot: -2 * s });
    else if (slots.helmetSide) P.brand(slots.helmetSide, S(-0.006, 0.100), 0.124, 0.022, { hc: 0.027, rot: -2 * s, surface: '#F4CC00' });
    if (on('bitdefender')) P.logo('bitdefender', S(-0.004, 0.071), { w: 0.106, tint: ink, rot: -2 * s });
    P.text('44', S(-0.100, 0.076), { h: 0.027, font: FONT_NUM, weight: 800, color: yellow, outline: red, outlineW: 9, skew: 0.12 });
    // update 5: lower side and chin side partners, in the plain yellow between the two lower pinstripes
    if (slots.helmetLowerSide) P.brand(slots.helmetLowerSide, S(0.012, -0.064), 0.060, 0.016, { hc: 0.024, surface: '#F4CC00', mark: true });
    if (slots.helmetChinSide) P.brand(slots.helmetChinSide, chinSide(s, -0.072), 0.054, 0.015, { hc: 0.021, surface: '#F4CC00', mark: true });
  }
  // --- front: Ferrari shield on the forehead, chin marks, vents
  if (!moved) P.logo('ferrari', onEnd(1, 0, 0.096), { h: 0.046, img: findTeamLogo('ferrari', 'color'), text: 'SF', color: ink });
  else { const tl = findTeamLogo(tv.id, 'color'); if (tl) P.decal(texels(tl, 'team|' + tl.src), onEnd(1, 0, 0.096), { h: 0.040 }); }
  for (const s of [1, -1]) {
    P.stroke([onEnd(1, s * 0.030, 0.072), onEnd(1, s * 0.056, 0.076), onEnd(1, s * 0.068, 0.060)], 0.0013, red);
    P.fill([onEnd(1, s * 0.030, -0.030), onEnd(1, s * 0.064, -0.030), onEnd(1, s * 0.062, -0.037), onEnd(1, s * 0.032, -0.037)], '#2a2a2c');
    P.stroke([onEnd(1, s * 0.100, -0.046), onEnd(1, s * 0.060, -0.050), onEnd(1, s * 0.046, -0.100), onEnd(1, 0, -0.104)], 0.0014, red);
  }
  // A deal on another panel must not repopulate an empty chin or rear slot.
  const chin = slots.helmetFront, shellIm = findLogo('shell');
  if (chin && chin !== 'shell') P.brand(chin, onEnd(1, 0, -0.066), 0.086, 0.019, { hc: 0.027, surface: '#F4CC00' });
  else if (chin === 'shell') {
    if (shellIm) P.decal(texels(shellIm, 'logo|shell'), onEnd(1, 0.030, -0.066), { h: 0.015 });
    P.text('V-Power', onEnd(1, -0.008, -0.066), { h: 0.0125, weight: 700, color: ink });
  }
  if (on('vistajet')) P.text('VISTAJET', onEnd(1, 0, -0.086), { h: 0.0105, weight: 700, color: ink, spacing: 4 });
  // --- visor strip: HP roundel in the centre, RICHARD MILLE each side
  const stripY = a => visorTop(Math.abs(a) / VIS_A) - STRIP_H / 2;
  if (slots.helmetVisor === 'hp') P.logo('hp', [0, phiForY(0, stripY(0))], { h: 0.0135, text: 'hp', color: '#0096d6' });
  else if (slots.helmetVisor) P.brand(slots.helmetVisor, [0, phiForY(0, stripY(0))], 0.046, 0.0105, { hc: 0.0165, surface: '#fafaf8' });
  if (on('richardmille')) for (const s of [1, -1]) { const a = s * 37 * D2R; P.logo('richardmille', [a, phiForY(a, stripY(a))], { w: 0.050, tint: ink, text: 'RICHARD MILLE', weight: 700 }); }
  // --- rear, top to bottom: HP roundel on the spoiler lip, BingX, HAM, Peroni, Bell
  if (on('hp')) P.logo('hp', onEnd(-1, 0, 0.088), { h: 0.037, text: 'hp', color: '#4671CF' });
  const back = slots.helmetRear;
  if (back && back !== 'bingx') P.brand(back, onEnd(-1, 0, 0.029), 0.086, 0.016, { hc: 0.021, surface: '#E9BE1C' });
  else if (back === 'bingx') P.text('BingX', onEnd(-1, 0, 0.029), { h: 0.016, weight: 700, color: ink });
  const B = (x, y) => onEnd(-1, x, y);
  const hamPanel = [B(0.052, 0.012), B(0.034, 0.016), B(-0.034, 0.016), B(-0.052, 0.012), B(-0.070, -0.012), B(-0.050, -0.020), B(0.050, -0.020), B(0.070, -0.012)];
  P.fill(hamPanel, '#F0A91E', 0.40); P.stroke(hamPanel, 0.0016, red, true);
  P.text('HAM', B(0, -0.003), { h: 0.021, font: FONT_NUM, weight: 800, color: yellow, outline: ink, outlineW: 7, spacing: 6 });
  if (on('peroni')) {
    P.text('PERONI', B(0, -0.040), { h: 0.0165, font: "Georgia,'Times New Roman',serif", weight: 700, color: ink, spacing: 3 });
    P.text('NASTRO AZZURRO', B(0, -0.054), { h: 0.0062, weight: 700, color: ink, spacing: 6 });
    P.text('0.0%', B(0, -0.066), { h: 0.0105, weight: 700, color: ink });
  }
  P.logo('bell', B(0, -0.093), { w: 0.046, text: 'BELL', color: '#c00' });
  P.stroke([B(0.085, -0.080), B(0.040, -0.080), B(0.036, -0.104), B(-0.036, -0.104), B(-0.040, -0.080), B(-0.085, -0.080)], 0.0013, red);
  // --- the Perplexity logo: official symbol and wordmark, stacked, Off Black, centre of the crown, top of the logo to the visor.
  // Not a slot: the team's crown position is never read in this function.
  const art = crownArt();
  if (!art) return null;
  const wW = CROWN.wordW, mW = CROWN.markK * wW, gap = CROWN.gapK * wW;
  const ms = texels(art.mark, 'pplx-mark|' + art.src), ws = texels(art.word, 'pplx-word|' + art.src), mH = mW / ms.aspect, wH = wW / ws.aspect;
  if (!ms.data || !ws.data) return null;
  const k = P.model ? 0.85 : 1;
  P.decal(ms, T(0, CROWN.zTop - k * mH / 2), { w: mW, normal: [0, 1, 0], up: [0, 0, 1] });
  P.decal(ws, T(0, CROWN.zTop - k * (mH + gap + wH / 2)), { w: wW, normal: [0, 1, 0], up: [0, 0, 1] });
  return art.src;
}

function paintGeneric(P, N, driver, spec, team, slots, moved) {
  const h = driver.helmet || {}, base = spec.base, dark = lum(base) < 0.45, ink = dark ? '#ffffff' : '#111111';
  const numStr = driver.num != null ? String(driver.num) : '';
  // update 10: while the team wears a look (Gucci Racing Alpine) the partner behind it shows in the look's accent (gold) wherever
  // that reads on the paint under it; on a light or busy shell it sits on a plate in the look's base colour (gold on black)
  const look = dressOf(team);
  const lookBrand = (id, at, bw, bh, o = {}) => {
    if (!look || !id || id !== look.helmetSide) return false;
    const im = findLogo(id, 'white'); if (!im) return false;
    const [w, hh] = brandFit(id, bw, bh, o.hc || bh, o.mark);
    let hex = o.surface, busy = false;
    if (!hex) { const sb = P.sampleBox(at, w, hh, o); busy = sb.busy; hex = sb.hex; }
    const a = lum(look.livery.accent) + 0.05, b = lum(hex) + 0.05;
    if (!busy && (a > b ? a / b : b / a) >= 3) { P.decal(texels(im, 'look|' + id + '|' + im.src, look.livery.accent), at, Object.assign({}, o, { w, h: undefined })); return true; }
    if (o.surface) return false;                                    // a strip of known paint keeps the usual choice
    const src = lookSticker(look, id, bw, bh, o.hc || bh, o.mark); if (!src) return false;
    P.decal(src, at, Object.assign({}, o, { w: src.mw, h: undefined }));
    return true;
  };
  // team mark on the forehead
  const tl = findTeamLogo(team && team.id, dark || (team && ['mercedes', 'astonmartin', 'audi', 'cadillac'].includes(team.id) && !dark) ? (dark ? 'white' : 'color') : 'color');
  if (tl) {
    const art = texels(tl, 'team|' + tl.src);
    if (art) P.decal(art, onEnd(1, 0, 0.094), { w: Math.min(0.068, 0.036 * art.aspect) });
  }
  // sides: sponsor, number
  for (const s of [1, -1]) {
    const S = (z, y) => onSide(s, z, y);
    const sideBrand = slots.helmetSide;
    if (sideBrand) {
      // Pick ink against the finished stripes, not just the driver's base colour.
      const at = S(-0.004, 0.076), opts = { hc: 0.042 };
      if (!lookBrand(sideBrand, at, 0.106, 0.030, opts)) P.brand(sideBrand, at, 0.106, 0.030, opts);
    } else if (spec.side === 'team') {
      const im = findTeamLogo(team && team.id, 'color');
      if (spec.sun && !moved) { const c = S(0.0, 0.070), pts = []; for (let k = 0; k < 24; k++) { const a = k / 24 * 6.2832; pts.push(S(0.0 + Math.cos(a) * 0.030, 0.070 + Math.sin(a) * 0.030)); } P.fill(pts, '#FFC20E'); void c; }
      if (im) P.decal(texels(im, 'team|' + im.src), S(0.0, 0.070), { w: 0.105 });
    }
    if (numStr && spec.num !== 'crown') P.text(numStr, S(-0.096, 0.050), { h: 0.036, font: FONT_NUM, weight: 800, color: ink, outline: dark ? '#111111' : '#ffffff', outlineW: 6, skew: 0.12 });
  }
  if (numStr && spec.num === 'crown') P.text(numStr, onTop(0, -0.022), { h: 0.078, font: FONT_NUM, weight: 800, color: spec.numColor || ink, outline: lum(spec.numColor || ink) < 0.5 ? '#ffffff' : '#111111', outlineW: 5, skew: 0.10, normal: [0, 1, 0] });
  if (spec.star) P.text('\u2605', onTop(0, 0.0), { h: 0.05, color: '#E8B923', normal: [0, 1, 0], up: [0, 0, 1], font: 'Arial,sans-serif' });
  // crown partner (helmetTop): the top of the logo points to the visor so the T-cam reads it upright. It sits ahead of a crown
  // number and behind a crown star.
  if (slots.helmetTop) {
    const crownNum = !!(numStr && spec.num === 'crown'), z = crownNum ? 0.050 : spec.star ? -0.052 : -0.004;
    const box = crownNum ? [0.100, 0.024, 0.034] : spec.star ? [0.110, 0.028, 0.040] : [0.120, 0.034, 0.054];
    P.brand(slots.helmetTop, onTop(0, z), box[0], box[1], { hc: box[2], normal: [0, 1, 0], up: [0, 0, 1], alt: crownNum || spec.star ? [] : [onTop(0, -0.016), onTop(0, 0.008)] });
  }
  // rear: three letter code, on the first plain patch of paint below the spoiler lip
  let codeY = 0.004, codeBg = spec.rearBg || base;
  for (const y of [0.004, -0.010, 0.016]) { const sb = P.sampleBox(onEnd(-1, 0, y), 0.070, 0.027); if (!sb.busy) { codeY = y; codeBg = sb.hex; break; } }
  const rearDark = lum(codeBg) < 0.45;
  P.text(driver.code || '', onEnd(-1, 0, codeY), { h: 0.027, font: FONT_NUM, weight: 800, color: rearDark ? '#ffffff' : '#111111', outline: rearDark ? '#111111' : '#ffffff', outlineW: 7, spacing: 6 });
  // The spoiler covers the band just above the code. Keep rear art between the code and the base badge.
  if (slots.helmetFront) P.brand(slots.helmetFront, onEnd(1, 0, -0.068), 0.086, 0.019, { hc: 0.027, alt: [onEnd(1, 0, -0.060), onEnd(1, 0, -0.076), onEnd(1, 0, -0.084)] });
  if (slots.helmetRear) P.brand(slots.helmetRear, onEnd(-1, 0, -0.050), 0.092, 0.022, { hc: 0.030, alt: [onEnd(-1, 0, -0.059), onEnd(-1, 0, -0.043)] });
  // update 5: both sides of the chin bar, and each side under the main side logo towards the base edge
  for (const s of [1, -1]) {
    if (slots.helmetChinSide) P.brand(slots.helmetChinSide, chinSide(s, -0.070), 0.056, 0.016, { hc: 0.023, mark: true, alt: [chinSide(s, -0.062), chinSide(s, -0.079), chinSide(s, -0.087)] });
    if (slots.helmetLowerSide) P.brand(slots.helmetLowerSide, onSide(s, 0.010, -0.070), 0.066, 0.017, { hc: 0.026, mark: true, alt: [onSide(s, 0.010, -0.062), onSide(s, 0.010, -0.080), onSide(s, 0.004, -0.088)] });
  }
  const bell = findLogo('bell'); if (bell) P.decal(texels(bell, 'logo|bell'), onEnd(-1, 0, -0.093), { w: 0.042 });
  // visor strip wordmark
  const vis = slots.helmetVisor;
  const stripY = visorTop(0) - STRIP_H / 2, mex = spec.strip === 'mexico';
  if (vis) {
    const at = [0, phiForY(0, stripY)], o = { hc: 0.0155, surface: mex ? '#fafafa' : spec.stripHex };
    const w = mex ? 0.060 : 0.080;
    if (!lookBrand(vis, at, w, 0.0115, o)) P.brand(vis, at, w, 0.0115, o);
  }
  void N; void h;
}

function specFor(driver, team) {
  const h = driver.helmet || {}; team = team || teamById[driver.team];
  const base = h.base || (team && team.color) || '#cccccc', A = h.accent || '#ffffff', Bc = h.accent2 || '#111111';
  if (driver.id === 'hamilton') {
    const y1 = rgb('#F4CC00'), y2 = rgb('#F0C300'), gold = rgb('#DE930A');
    return {
      base: '#F4CC00', layers: [], visor: ['#3a070c', '#d98a2e'], matte: true, fluo: true,
      // warm gold fades: inside the crown teardrop towards the rear, and on the rear slope
      shade(c, x, y, z, th, ph) {
        let col = mixc(y1, y2, smooth(0.10, 0.02, y));
        const e = (x * x) / (0.082 * 0.082) + ((z + 0.020) * (z + 0.020)) / (0.088 * 0.088);
        if (y > 0.05 && e < 1.15) col = mixc(col, gold, smooth(0.035, -0.10, z) * 0.62 * smooth(1.15, 0.85, e));
        col = mixc(col, gold, smooth(-0.11, -0.165, z) * 0.35 * smooth(0.02, 0.09, y));
        return col;
      },
      stripFn(th, t) { const a = Math.abs(th) / D2R; return a < 20 ? [250, 250, 248] : mixc([250, 250, 248], [252, 238, 60], smooth(20, 24, a)); },
    };
  }
  const d = designFor(driver);
  const layers = d.layers.map(L => { const c = L[L.length - 1]; const out = L.slice(); if (L[0] !== 'tris') out[out.length - 1] = c === 'A' ? A : c === 'B' ? Bc : c; return out; });
  // a look paints the visor strip in its base colour (Gucci Racing Alpine: black) while the car wears its paint; with another
  // paint picked the strip goes back to the team's own colour
  const lk = dressOf(team), own = !lk && team && team.look && teamById[team.id] ? teamById[team.id].color : null;
  const teamCol = rgb(lk ? lk.livery.base : (own || (team && team.color) || '#888888')), stripDark = lum(teamCol) < 0.55;
  const mex = d.strip === 'mexico';
  return Object.assign({}, d, {
    base, layers, visor: d.visor || ['#07080b', '#262b38'], matte: h.finish === 'matte', stripDark,
    stripHex: '#' + teamCol.map(q => Math.round(q).toString(16).padStart(2, '0')).join(''),
    stripFn(th) { if (mex) { const a = th / D2R; return a > 14 ? [0, 104, 71] : a < -14 ? [206, 17, 38] : [250, 250, 250]; } return teamCol; },
  });
}

// ---------------------------------------------------------------------------------------------------------
// Texture and material cache (one per driver and size)
// ---------------------------------------------------------------------------------------------------------
const TEX = new Map();
const HAM_DETAIL = ['bitdefender', 'richardmille', 'vistajet', 'peroni', 'hp'];
// Base coat and art of one skin. Returns the logo files that were wanted but are not loaded yet.
function paintSkin(S) {
  const { driver, size, spec, team, slots, tv } = S, cv = S.canvas;
  noteTeam(tv || team);                              // a founded team's mark is its badge
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  // the showroom helmet is seen close up: its base coat is evaluated at 1024 px so stripe and visor edges stay smooth
  const baseN = driver.id === 'hamilton' || S.hero ? Math.min(size, 1024) : Math.min(size, 512);
  const b = basePass(baseN, spec, S.model); ctx.imageSmoothingQuality = 'high'; ctx.drawImage(b, 0, 0, size, size); b.width = b.height = 1;
  const P = new HelmetPainter(cv, S.model);
  const art = () => { try { if (driver.id === 'hamilton') S.crown = paintHamilton(P, size, tv, slots); else paintGeneric(P, size, driver, spec, team, slots, S.moved); } catch (e) { console.warn('[helmet] art failed for', driver.id, e); } };
  if (S.flat) { art(); return null; }               // 2D views: logo files still on their way are noted by the caller's withMissing()
  return withMissing(art);
}
// What decides a driver's skin on a team: the team visual's helmet slots, less the positions that are the driver's own.
function skinInputs(driver, tv) {
  const team = tv || teamById[driver.team], moved = !!(tv && driver.team && tv.id !== driver.team);
  const slots = Object.assign({}, tv ? resolveSlots(tv) : defaultSlots(team ? team.id : ''));
  // a driver's personal crown partner is not the team's to change: the team's helmetTop never reaches his helmet
  if (personalMark(driver.id, 'helmetTop')) slots.helmetTop = null;
  return { team, moved, slots };
}
function skinKey(driver, size, hero, tv, slots) {
  const h = driver.helmet || {};
  const sig = tv ? [tv.id, slots.helmetVisor || '-', slots.helmetSide || '-', slots.helmetTop || '-', slots.helmetFront || '-', slots.helmetRear || '-', slots.helmetChinSide || '-', slots.helmetLowerSide || '-', (tv.color || '') + (tv.look ? '>' + tv.look + (dressOf(tv) ? '' : '/' + ((tv.livery && tv.livery.design) || '')) : ''), driver.id === 'hamilton' ? HAM_DETAIL.map(b => partnerActive(tv, b) ? 1 : 0).join('') : ''].join(',') : '';
  return [driver.id, driver.team, driver.code, size, hero ? 'h' : 'c', h.base, h.accent, h.accent2, h.finish, driver.num, sig].join('|') + (tv ? badgeKey(tv) : '');
}
/** Identity of the paint a driver's helmet gets on a team visual: two calls with the same key give the same skin. */
export function helmetSkinKey(driver, teamVisual, size = 1024) {
  driver = driver || { id: 'custom', helmet: {} }; const tv = teamVisual && teamVisual.id ? teamVisual : null;
  return skinKey(driver, size, true, tv, skinInputs(driver, tv).slots);
}
function acquireSkin(driver, size, hero, tv) {
  const h = driver.helmet || {};
  const { team, moved, slots } = skinInputs(driver, tv);
  const key = skinKey(driver, size, hero, tv, slots);
  let S = TEX.get(key);
  if (!S) {
    const spec = specFor(driver, team);
    const cv = document.createElement('canvas'); cv.width = cv.height = size;
    S = { key, canvas: cv, refs: 0, spec, driver, size, hero, team, slots, tv: tv || null, moved, tex: null, mat: null, crown: null };
    const miss = paintSkin(S);
    const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
    const rough = roughnessMap(); roughRefs++;
    const matte = !!spec.matte;
    const mat = hero
      ? new THREE.MeshPhysicalMaterial({ map: tex, roughnessMap: rough, metalnessMap: rough, metalness: 1, roughness: matte ? 0.55 : 0.34, clearcoat: matte ? 0.0 : 1.0, clearcoatRoughness: 0.06, specularIntensity: 0.7, envMapIntensity: matte ? 0.45 : 0.62, name: 'helmet-' + driver.id })
      : new THREE.MeshStandardMaterial({ map: tex, roughnessMap: rough, metalnessMap: rough, metalness: 1, roughness: matte ? 0.55 : 0.32, envMapIntensity: matte ? 0.45 : 0.62, name: 'helmet-' + driver.id });
    // fluorescent paint: a little self-illumination from the art keeps the yellow vivid in shade and at night
    if (spec.fluo) { mat.emissiveMap = tex; mat.emissive.setScalar(0.14); mat.envMapIntensity = 0.5; if (hero) mat.specularIntensity = 0.5; }
    holdHue(mat);
    S.tex = tex; S.mat = mat;
    TEX.set(key, S);
    // logo files that were not in memory yet: load them, then paint the skin again
    S.ready = (async () => {
      let missing = miss;
      for (let i = 0; i < 3 && missing.size; ++i) {
        if (!await loadMissing(missing) || TEX.get(key) !== S) return;
        missing = paintSkin(S);
        S.tex.needsUpdate = true;
      }
    })();
    // Hamilton's crown: until it is painted from the official files, keep going. The art carried in this module decodes in
    // a few milliseconds, the PNG files follow with the livery assets; the skin is painted again when either arrives.
    if (driver.id === 'hamilton' && S.crown !== 'file') {
      const crownAgain = left => {
        const was = S.crown;
        Promise.all([embeddedCrown(), was ? Promise.all([loadImageURL(PPLX_MARK_URL), loadImageURL(PPLX_WORD_URL)]) : null]).then(() => {
          if (TEX.get(key) !== S) return;
          const art = crownArt();
          if (art && art.src !== was) { paintSkin(S); S.tex.needsUpdate = true; }
          if (S.crown !== 'file' && left > 0 && !(S.crown === 'embedded' && getImage(PPLX_MARK_URL) === null && was === 'embedded')) setTimeout(() => crownAgain(left - 1), S.crown ? 1500 : 60);
        });
      };
      crownAgain(8);
    }
  }
  S.refs++;
  return S;
}
function releaseSkin(S) {
  if (--S.refs > 0) return;
  S.mat.dispose(); S.tex.dispose(); S.canvas.width = S.canvas.height = 1; TEX.delete(S.key);
  if (--roughRefs <= 0 && ROUGH) { ROUGH.dispose(); ROUGH = null; roughRefs = 0; }
}

// ---------------------------------------------------------------------------------------------------------
// Geometry (shared by all helmets)
// ---------------------------------------------------------------------------------------------------------
const GEOS = new Map(); let geoRefs = 0;
// Keep the paint chart in its original coordinates (also used by the seated
// meshes). Shape the shell, glass, seal and fittings in one physical frame.
function mouldPoint(th, ph, out) {
  const r = shellR(th, ph, true), h = r * Math.sin(ph);
  const x = h * Math.sin(th), y = r * Math.cos(ph), z = h * Math.cos(th);
  const front = smooth(0.012, 0.151, z), back = smooth(-0.008, -0.149, z);
  const jaw = smooth(0.026, 0.116, -y);
  // Round temples, narrower lower cheeks, a sloped face shield above a
  // near-vertical chin and an undercut at the nape for the head restraint.
  out[0] = x * (0.943 + 0.022 * smooth(0, 0.1, y) - (0.061 + 0.038 * front) * jaw);
  const sill = smooth(-0.049, -0.023, y) * smooth(0.065, -0.008, y);
  out[1] = y + jaw * (0.004 * (1 - front) + 0.002 * back);
  out[2] = z * (0.986 - 0.031 * back) + 0.043 * smooth(0.031, 0.146, -y) * back
    + 0.014 * smooth(0.070, SH.ryT, y)
    + front * (0.004 * jaw - 0.019 * smooth(-0.043, 0.062, y) - 0.010 * sill);
  return out;
}
function normalAt(th, ph, out) {
  if (ph < 0.003) { out[0] = 0; out[1] = 1; out[2] = 0; return out; }
  const e = 0.004, a = mouldPoint(th, ph - e, []), b = mouldPoint(th, ph + e, []), c = mouldPoint(th + e, ph, []), d = mouldPoint(th - e, ph, []);
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - d[0], vy = c[1] - d[1], vz = c[2] - d[2];
  let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
  const p = mouldPoint(th, ph, []); if (nx * p[0] + ny * p[1] + nz * p[2] < 0) { nx = -nx; ny = -ny; nz = -nz; }
  out[0] = nx; out[1] = ny; out[2] = nz; return out;
}
function shellGeometry(nT, nP) {
  const pos = [], nor = [], uv = [], idx = [], P = [0, 0, 0], Nn = [0, 0, 0], U = [0, 0];
  pos.push(0, shellR(0, 0), 0); nor.push(0, 1, 0); uv.push(0.5, 0.5);
  for (let j = 0; j < nT; j++) {
    const th = j / nT * Math.PI * 2 - Math.PI, pe = phiEnd(th);
    for (let i = 1; i <= nP; i++) {
      const ph = pe * i / nP;
      mouldPoint(th, ph, P); normalAt(th, ph, Nn); mapUV(th, ph, U);
      pos.push(P[0], P[1], P[2]); nor.push(Nn[0], Nn[1], Nn[2]); uv.push(U[0], 1 - U[1]);
    }
  }
  const V = (j, i) => 1 + (j % nT) * nP + (i - 1);
  for (let j = 0; j < nT; j++) {
    idx.push(0, V(j, 1), V(j + 1, 1));
    for (let i = 1; i < nP; i++) idx.push(V(j, i), V(j, i + 1), V(j + 1, i), V(j + 1, i), V(j, i + 1), V(j + 1, i + 1));
  }
  // rubber edge roll and the dark interior (black corner of the map)
  const add = (x, y, z, nx, ny, nz) => { pos.push(x, y, z); nor.push(nx, ny, nz); uv.push(AUX_UV[0], 1 - AUX_UV[1]); return pos.length / 3 - 1; };
  const r0 = [], r1 = [], r2 = [];
  for (let j = 0; j < nT; j++) {
    const th = j / nT * Math.PI * 2 - Math.PI, pe = phiEnd(th); mouldPoint(th, pe, P); const hl = Math.hypot(P[0], P[2]), ox = P[0] / hl, oz = P[2] / hl;
    r0.push(add(P[0] + ox * 0.0008, P[1] + 0.0015, P[2] + oz * 0.0008, ox, 0, oz));
    r1.push(add(P[0] - ox * 0.0015, P[1] - 0.005, P[2] - oz * 0.0015, ox * 0.5, -0.86, oz * 0.5));
    r2.push(add(P[0] * 0.72, P[1] + 0.004, P[2] * 0.72 - 0.006, 0, -1, 0));
  }
  const c0 = add(0, SH.base + 0.012, -0.006, 0, -1, 0);
  for (let j = 0; j < nT; j++) { const k = (j + 1) % nT; idx.push(r0[j], r1[j], r0[k], r0[k], r1[j], r1[k], r1[j], r2[j], r1[k], r1[k], r2[j], r2[k], r2[j], c0, r2[k]); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeBoundingSphere();
  return g;
}
// Lower edge is almost level across the field of vision, turning up only
// behind the tear-off posts. The old polar UV still spans the entire tint.
const shieldSill = a => -0.0235 + 0.003 * a * a + 0.032 * smooth(0.73, 0.99, a);
function visorGeometry(nT, nY) {
  const pos = [], nor = [], uv = [], idx = [], P = [0, 0, 0], Nn = [0, 0, 0], U = [0, 0];
  for (let j = 0; j <= nT; j++) {
    const th = (j / nT * 2 - 1) * VIS_A * 0.985, a = Math.abs(th) / VIS_A;
    const top = visorTop(a) - STRIP_H + 0.0005, bot = shieldSill(a), tint = Math.min(top - 0.001, visorBot(a) + 0.0015);
    for (let i = 0; i <= nY; i++) {
      const t = i / nY, ph = phiForY(th, bot + (top - bot) * t);
      mouldPoint(th, ph, P); normalAt(th, ph, Nn);
      mapUV(th, phiForY(th, tint + (top - tint) * t), U);
      const lift = 0.0026;
      pos.push(P[0] + Nn[0] * lift, P[1] + Nn[1] * lift, P[2] + Nn[2] * lift);
      nor.push(Nn[0], Nn[1], Nn[2]); uv.push(U[0], 1 - U[1]);
    }
  }
  for (let j = 0; j < nT; j++) for (let i = 0; i < nY; i++) { const a = j * (nY + 1) + i, b = a + 1, c = a + nY + 1, d = c + 1; idx.push(a, c, b, b, c, d); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeBoundingSphere();
  return g;
}
/** Visor pivots, lock, HANS posts and vents for close-ups (vertex colours). accent = colour of the anodised parts. */
function hardwareGeometry(accent) {
  const pos = [], col = [], idx = [], cA = new THREE.Color(accent), cD = new THREE.Color('#0d0d0e'), cM = new THREE.Color('#9a9da3');
  const graphite = new THREE.Color('#414653'), steel = new THREE.Color('#b4bbc0'), shadow = new THREE.Color('#030509');
  const vertex = (tp, h, c) => {
    const p = mouldPoint(tp[0], tp[1], []), n = normalAt(tp[0], tp[1], []);
    pos.push(p[0] + n[0] * h, p[1] + n[1] * h, p[2] + n[2] * h);
    col.push(c.r, c.g, c.b);
    return pos.length / 3 - 1;
  };
  // One swept rubber gasket. A narrow glint follows the rolled edge of the
  // polycarbonate. The bevel and all the other hardware share one draw.
  const edge = [[-0.0035, -0.0003, cD], [-0.0024, 0.0023, shadow],
    [-0.0008, 0.0030, cD], [0.0001, 0.0031, graphite], [0.0007, 0.0021, cD]];
  for (let j = 0; j <= 88; j++) {
    const th = (j / 44 - 1) * VIS_A * 0.985, y = shieldSill(Math.abs(th) / VIS_A);
    for (const [dy, h, c] of edge) {
      const k = vertex([th, phiForY(th, y + dy)], h, c);
      if (j && k % edge.length) {
        const a = k - edge.length;
        idx.push(a - 1, k - 1, a, a, k - 1, k);
      }
    }
  }
  // Fit a bevelled inset to a curved panel. Outline coordinates are mm in
  // the selected elevation, wound toward the viewer on the positive side.
  const inset = (points, locate, sign, rise, rim, core) => {
    let mx = 0, my = 0;
    for (const [x, y] of points) { mx += x; my += y; }
    mx /= points.length; my /= points.length;
    const put = (x, y, h, c) => vertex(locate(x * 0.001, y * 0.001), h, c);
    const N = points.length, centre = put(mx, my, rise * 0.76, core);
    let prev = -1;
    for (const [scale, h, color] of [[0.62, 0.78, core], [0.76, 0.85, core], [0.83, 1, rim], [0.97, 0.78, cD], [1, -0.1, cD]]) {
      const ring = pos.length / 3;
      for (const [x, y] of points) put(mx + (x - mx) * scale, my + (y - my) * scale, rise * h, color);
      for (let k = 0; k < N; k++) {
        const j = (k + sign + N) % N;
        if (prev < 0) idx.push(centre, ring + k, ring + j);
        else idx.push(prev + k, ring + k, ring + j, prev + k, ring + j, prev + j);
      }
      prev = ring;
    }
  };
  const disc = (tp, r, h, c, seg = 20) => {
    const P0 = mouldPoint(tp[0], tp[1], []), n = normalAt(tp[0], tp[1], []);
    const l = Math.hypot(n[0], n[2]);
    const ux = l > 1e-4 ? -n[2] / l : 1, uy = 0, uz = l > 1e-4 ? n[0] / l : 0;
    const vx = n[1] * uz - n[2] * uy, vy = n[2] * ux - n[0] * uz, vz = n[0] * uy - n[1] * ux;
    const base = pos.length / 3, prof = [[r, -0.002, cD], [r, h * 0.65, c], [r * 0.87, h, c],
      [r * 0.63, h, c], [r * 0.55, h * 0.78, cD], [r * 0.43, h, cM], [r * 0.21, h, cM], [r * 0.18, h * 0.9, shadow], [0, h * 0.85, shadow]];
    // Share the ring seam and a single centre vertex. This keeps the bevel
    // normals continuous without a collapsed quad at every radial segment.
    for (let k = 0; k < prof.length; k++) for (let j = 0; j < (prof[k][0] ? seg : 1); j++) {
      const a = j / seg * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a), rr = prof[k][0], hh = prof[k][1];
      pos.push(P0[0] + (ux * ca + vx * sa) * rr + n[0] * hh, P0[1] + (uy * ca + vy * sa) * rr + n[1] * hh, P0[2] + (uz * ca + vz * sa) * rr + n[2] * hh);
      const cc = prof[k][2]; col.push(cc.r, cc.g, cc.b);
    }
    for (let k = 0; k < prof.length - 1; k++) for (let j = 0; j < seg; j++) {
      const ring = base + k * seg, a = ring + j, b = ring + (j + 1) % seg;
      if (k === prof.length - 2) idx.push(a, b, ring + seg);
      else idx.push(a, b, a + seg, b, b + seg, a + seg);
    }
  };
  for (const s of [1, -1]) {
    const side = (z, y) => onSide(s, z, y), front = (x, y) => onEnd(1, s * x, y);
    inset([[0, 4], [5, -3], [15, -4], [33, -3], [42, 3], [45, 15], [35, 31],
      [23, 43], [12, 44], [4, 39], [0, 28]], side, -s, 0.0044, graphite, cD);
    disc(side(0.016, 0.030), 0.0110, 0.0068, cA, 24);
    disc(side(0.024, 0.008), 0.0078, 0.0074, graphite);
    disc(side(0.053, -0.003), 0.0058, 0.009, cD);
    disc(side(0.058, -0.032), 0.004, 0.003, steel, 14);
    if (s > 0) {
      // Thumb catch on one side only, straddling the sill.
      inset([[79, -39], [86, -43], [92, -39], [94, -20], [90, -16],
        [80, -16], [76, -19]], side, -s, 0.0046, graphite, cD);
      disc(side(0.085, -0.022), 0.0054, 0.0062, cA, 16);
    }
    disc(side(-0.067, -0.066), 0.0165, 0.0058, steel, 28);
    disc(side(-0.067, -0.066), 0.0075, 0.011, cM);
    // Twin tapered chin inlets with a recessed, ribbed grille.
    inset([[25, -42], [28, -44], [46, -42], [63, -39], [67, -37], [67, -32],
      [63, -30], [44, -30], [28, -30], [25, -32]], front, s, 0.0027, graphite, shadow);
    for (let i = 0; i < 6; ++i) {
      const x = 32 + i * 5.1, y = -41 + i * 0.58;
      inset([[x, y], [x + 0.9, y], [x + 1.4, -33], [x + 0.5, -33]], front, s, 0.0032, graphite, graphite);
    }
    disc(onEnd(-1, s * 0.043, 0.052), 0.0035, 0.0009, cD, 12);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx); g.computeVertexNormals(); g.computeBoundingSphere();
  return g;
}
function geo(key, make) { let g = GEOS.get(key); if (!g) { g = make(); GEOS.set(key, g); } return g; }

// ---------------------------------------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------------------------------------
/**
 * The sun strip of a painted skin, unrolled into the canvas `out`: columns run across the visor from the driver's right to
 * the driver's left over `arc` metres, the top row is the top edge of the strip. For helmet models whose visor glass covers
 * the strip of the shell (the partner on the visor strip would not be seen). -> false when the skin cannot be read.
 */
export function unrollVisorStrip(skin, out, arc = 0.30) {
  const S = skin && skin.width, W = out.width, H = out.height;
  const sctx = S >= 8 && skin.getContext ? skin.getContext('2d') : null, octx = out.getContext('2d');
  if (!sctx || !octx) return false;
  shellP(0, phiForY(0, visorTop(0) - STRIP_H / 2), _p);
  const R0 = Math.hypot(_p[0], _p[2]), thMax = VIS_A * 0.94, U = [0, 0], at = new Float32Array(W * H * 2);
  let x0 = S, y0 = S, x1 = 0, y1 = 0;
  for (let i = 0; i < W; i++) {
    const th = clamp(((i + 0.5) / W - 0.5) * arc / R0, -thMax, thMax), top = visorTop(Math.abs(th) / VIS_A);
    for (let j = 0; j < H; j++) {
      // 6% in from both edges of the strip, clear of the gasket above and the glass below
      mapUV(th, phiForY(th, top - STRIP_H * (0.06 + 0.88 * (j + 0.5) / H)), U);
      const sx = clamp(U[0] * S - 0.5, 0, S - 1.001), sy = clamp(U[1] * S - 0.5, 0, S - 1.001), k = (j * W + i) * 2;
      at[k] = sx; at[k + 1] = sy;
      if (sx < x0) x0 = sx; if (sx > x1) x1 = sx; if (sy < y0) y0 = sy; if (sy > y1) y1 = sy;
    }
  }
  x0 = Math.floor(x0); y0 = Math.floor(y0);
  const w = Math.min(S, Math.ceil(x1) + 2) - x0, h = Math.min(S, Math.ceil(y1) + 2) - y0;
  let src;
  try { src = sctx.getImageData(x0, y0, w, h).data; } catch (e) { return false; }
  const img = octx.createImageData(W, H), d = img.data;
  for (let k = 0, n = W * H; k < n; k++) {
    const fx = at[k * 2] - x0, fy = at[k * 2 + 1] - y0, ix = Math.min(w - 2, fx | 0), iy = Math.min(h - 2, fy | 0), ax = fx - ix, ay = fy - iy;
    const a = (iy * w + ix) * 4, b = a + 4, c = a + w * 4, e = c + 4;
    for (let q = 0; q < 3; q++) d[k * 4 + q] = (src[a + q] * (1 - ax) + src[b + q] * ax) * (1 - ay) + (src[c + q] * (1 - ax) + src[e + q] * ax) * ay;
    d[k * 4 + 3] = 255;
  }
  octx.putImageData(img, 0, 0);
  return true;
}

// Outside cameras use a single mesh for the visor and wheel. Its glass starts
// 49 mm above the pivot. Sample the very same band as the detailed visor.
export function exteriorStripUV(x, y, z) {
  const th = Math.atan2(x, z), depth = (0.049 - y) / STRIP_H;
  const ph = phiForY(th, visorTop(Math.abs(th) / VIS_A) - STRIP_H * (0.06 + 0.88 * depth));
  return mapUV(th, ph, [0, 0, depth]);
}
/**
 * Crown paint coordinates (metres, x left, z forward) to texture [u, v] with v down.
 * For render checks, optionally write the corresponding shell [x, y, z] into surface.
 * The paint chart predates the reshaped shell, so its x/z are not screen coordinates.
 */
export function helmetTopUV(x, z, surface = null) {
  const [th, ph] = onTop(x, z), uv = [0, 0];
  mapUV(th, ph, uv);
  if (surface) mouldPoint(th, ph, surface);
  return uv;
}
export const HAMILTON_CROWN = { files: { mark: PPLX_MARK_URL, word: PPLX_WORD_URL }, wordW: CROWN.wordW, markW: CROWN.markK * CROWN.wordW, gap: CROWN.gapK * CROWN.wordW, zTop: CROWN.zTop };

/** Shell dimensions in metres (helmet frame), for camera framing. */
export const HELMET_DIMS = { width: 0.234, top: SH.ryT, base: SH.base, front: 0.169, rear: -0.160, rim: SH.base - 0.005 };

/**
 * Creates a helmet for a driver ({ id, code, num, team, helmet: { base, accent, accent2, notes } }).
 * options.detail: 'car' (one draw call, small texture; Hamilton's stays sharp so the crown logo reads from the T-cam)
 *                 'hero' (close-ups: high-res paint, separate mirrored visor, pivots and HANS posts)
 * options.quality 'low' | 'med' | 'high', options.lod 0 | 1 | 2 (mesh density for the in-car helmet).
 * options.team: the team visual the driver races for (its helmetVisor / helmetSide slots and active partners decide the sponsor logos).
 * The returned group carries userData.dispose().
 */
export function createHelmet(driver, { detail = 'car', quality = 'high', lod = 0, team = null } = {}) {
  driver = driver || { id: 'custom', code: '', num: '', helmet: {} };
  const hero = detail === 'hero', ham = driver.id === 'hamilton';
  const size = hero ? (quality === 'low' ? 1024 : 2048) : (ham ? (quality === 'low' ? 1024 : 2048) : (quality === 'high' ? 512 : 256));
  const skin = acquireSkin(driver, size, hero, team && team.id ? team : null);
  geoRefs++;
  const group = new THREE.Group(); group.name = 'helmet-' + (driver.code || driver.id);
  const dens = hero ? [112, 52] : lod >= 2 ? [8, 5] : lod === 1 ? [14, 8] : [28, 16];
  const shell = new THREE.Mesh(geo('shell|' + dens.join('x'), () => shellGeometry(dens[0], dens[1])), skin.mat); shell.name = 'helmet-shell'; shell.castShadow = hero; group.add(shell);
  const own = [];
  if (hero) {
    const vmat = new THREE.MeshPhysicalMaterial({ map: skin.tex, roughness: 0.085, metalness: 0.68, clearcoat: 1, clearcoatRoughness: 0.045, envMapIntensity: 1.6, name: 'helmet-visor' });
    const visor = new THREE.Mesh(geo('visor', () => visorGeometry(88, 12)), vmat); visor.name = 'helmet-visor'; group.add(visor); own.push(vmat);
    const accent = ham ? '#b3121f' : '#1a1a1c';
    const hmat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.30, metalness: 0.56, envMapIntensity: 1.05, name: 'helmet-hardware' });
    const hw = new THREE.Mesh(geo('hw|' + accent, () => hardwareGeometry(accent)), hmat); hw.name = 'helmet-hardware'; hw.castShadow = true; group.add(hw); own.push(hmat);
  }
  let disposed = false;
  group.userData.dispose = () => {
    if (disposed) return; disposed = true;
    if (group.parent) group.parent.remove(group);
    for (const m of own) m.dispose(); releaseSkin(skin);
    if (--geoRefs <= 0) { for (const g of GEOS.values()) g.dispose(); GEOS.clear(); GRID.clear(); SRC.clear(); geoRefs = 0; }
  };
  group.userData.texture = skin.tex; group.userData.dims = HELMET_DIMS; group.userData.skinKey = skin.key;
  group.userData.ready = skin.ready;
  /** 'file' | 'embedded' when the Perplexity crown is painted (Hamilton only), null otherwise. */
  Object.defineProperty(group.userData, 'crown', { get: () => skin.crown, enumerable: true });
  return group;
}

// ---------------------------------------------------------------------------------------------------------
// 2D views (livery screen, driver cards): the same shell, visor, hardware and paint, drawn by a small software renderer.
// No WebGL context is used, so a page can show them next to the 3D showroom on any device.
// ---------------------------------------------------------------------------------------------------------
/**
 * Paints a driver's helmet for a team visual into a canvas of its own and returns { canvas, crown, matte }.
 * crown is 'file' or 'embedded' when the driver's personal crown mark is on it (Hamilton), null otherwise; for Hamilton a
 * null crown means the official artwork is not decoded yet (await preloadHelmetAssets() first, never show that skin).
 * Call it inside withMissing() to learn which logo files were wanted but not loaded yet.
 */
export function helmetFinishInfo(driver, teamVisual) {
  driver = driver || { id: 'custom', code: '', num: '', helmet: {} };
  const tv = teamVisual && teamVisual.id ? teamVisual : null;
  const { team } = skinInputs(driver, tv);
  const spec = specFor(driver, team);
  return { base: spec.base || '#1d2028', matte: !!spec.matte, accent: driver.id === 'hamilton' ? '#b3121f' : '#1a1a1c' };
}
export function paintHelmetSkin(driver, teamVisual, size = 1024, opts = null) {
  driver = driver || { id: 'custom', code: '', num: '', helmet: {} };
  const tv = teamVisual && teamVisual.id ? teamVisual : null;
  const { team, moved, slots } = skinInputs(driver, tv);
  const cv = document.createElement('canvas'); cv.width = cv.height = size;
  const trackMissing = !!(opts && opts.trackMissing);
  const S = { canvas: cv, spec: specFor(driver, team), driver, size, hero: true, team, slots, tv, moved, crown: null, flat: !trackMissing, model: !!(opts && opts.model) };
  const miss = paintSkin(S);
  return {
    canvas: cv,
    crown: S.crown,
    matte: !!S.spec.matte,
    accent: driver.id === 'hamilton' ? '#b3121f' : '#1a1a1c',
    missing: miss ? miss.size : 0,
    data: null,
  };
}
/** True when the driver's personal crown artwork (Hamilton: the official Perplexity mark and wordmark) is decoded and can be painted. */
export function crownReady(driver) { return !(driver && personalMark(driver.id, 'helmetTop')) || !!crownArt(); }

// right, up and towards-the-viewer axes of each view in the helmet frame (x = driver's left, y up, z forward), and the window centre
const VIEW2D = {
  front: { r: [1, 0, 0], u: [0, 1, 0], d: [0, 0, 1], c: [0, 0.008] },
  rear: { r: [-1, 0, 0], u: [0, 1, 0], d: [0, 0, -1], c: [0, 0.008] },
  side: { r: [0, 0, -1], u: [0, 1, 0], d: [1, 0, 0], c: [-0.002, 0.008] },      // seen from the driver's left, facing left
  top: { r: [-1, 0, 0], u: [0, 0, 1], d: [0, 1, 0], c: [0, 0.002] },            // seen from above, visor at the top of the picture
};
/** Side of the square window every 2D view shows, in metres. A view drawn at size s px has s / HELMET_VIEW_SPAN px per metre. */
export const HELMET_VIEW_SPAN = 0.37;
const GEO2D = { shell: null, visor: null, hw: new Map() };
function meshOf(g) { return { p: g.getAttribute('position').array, n: g.getAttribute('normal').array, uv: g.getAttribute('uv') ? g.getAttribute('uv').array : null, c: g.getAttribute('color') ? g.getAttribute('color').array : null, i: g.getIndex().array }; }
function meshes2D(accent) {
  if (!GEO2D.shell) {
    const a = shellGeometry(96, 48), b = visorGeometry(48, 10);
    // Keep the pole inside its first ring so the software rasterizer does not fold the crown artwork.
    a.attributes.position.setXYZ(0, ...mouldPoint(0, 0, []));
    GEO2D.shell = meshOf(a); GEO2D.visor = meshOf(b); a.dispose(); b.dispose();
  }
  let hw = GEO2D.hw.get(accent); if (!hw) { const g = hardwareGeometry(accent); hw = meshOf(g); g.dispose(); GEO2D.hw.set(accent, hw); }
  return [[GEO2D.shell, 0], [GEO2D.visor, 1], [hw, 2]];
}
const srgb = v => { const c = v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055; return c * 255; };
/**
 * Renders one view ('front' | 'side' | 'top' | 'rear') of a painted skin (see paintHelmetSkin) into a new n x n canvas with a
 * transparent background. The window is HELMET_VIEW_SPAN metres square.
 */
export function rasterHelmet(skin, view, n) {
  const V = VIEW2D[view] || VIEW2D.front, k = n / HELMET_VIEW_SPAN, W = skin.canvas.width, H = skin.canvas.height;
  if (!skin.data) skin.data = skin.canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data;
  const tex = skin.data, out = document.createElement('canvas'); out.width = out.height = n;
  const ctx = out.getContext('2d'), img = ctx.createImageData(n, n), px = img.data, zb = new Float32Array(n * n).fill(-1e9);
  const r = V.r, u = V.u, d = V.d, cx = V.c[0], cy = V.c[1];
  // key light from the upper left towards the viewer, soft fill from the right; H = half vector to the viewer
  let L = [-0.42, 0.64, 0.64]; { const l = Math.hypot(L[0], L[1], L[2]); L = L.map(v => v / l); }
  let Hh = [L[0], L[1], L[2] + 1]; { const l = Math.hypot(Hh[0], Hh[1], Hh[2]); Hh = Hh.map(v => v / l); }
  const F = [0.70, 0.10, 0.70], gloss = skin.matte ? 0.0 : 1.0;
  for (const [m, kind] of meshes2D(skin.accent || '#1a1a1c')) {
    const P = m.p, N = m.n, UV = m.uv, C = m.c, I = m.i, nv = P.length / 3;
    const sx = new Float32Array(nv), sy = new Float32Array(nv), sz = new Float32Array(nv), nr = new Float32Array(nv), nu = new Float32Array(nv), nd = new Float32Array(nv);
    for (let v = 0; v < nv; v++) {
      const o = v * 3, x = P[o], y = P[o + 1], z = P[o + 2], a = N[o], b = N[o + 1], c = N[o + 2];
      sx[v] = (x * r[0] + y * r[1] + z * r[2] - cx) * k + n / 2; sy[v] = n / 2 - (x * u[0] + y * u[1] + z * u[2] - cy) * k; sz[v] = x * d[0] + y * d[1] + z * d[2];
      nr[v] = a * r[0] + b * r[1] + c * r[2]; nu[v] = a * u[0] + b * u[1] + c * u[2]; nd[v] = a * d[0] + b * d[1] + c * d[2];
    }
    for (let t = 0; t < I.length; t += 3) {
      const a = I[t], b = I[t + 1], c = I[t + 2];
      const x0 = sx[a], y0 = sy[a], x1 = sx[b], y1 = sy[b], x2 = sx[c], y2 = sy[c];
      const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0); if (Math.abs(area) < 1e-9) continue;
      if (nd[a] < -0.05 && nd[b] < -0.05 && nd[c] < -0.05) continue;                       // faces away from the viewer
      const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2))), maxX = Math.min(n - 1, Math.ceil(Math.max(x0, x1, x2)));
      const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2))), maxY = Math.min(n - 1, Math.ceil(Math.max(y0, y1, y2)));
      const ia = 1 / area;
      for (let Y = minY; Y <= maxY; Y++) for (let X = minX; X <= maxX; X++) {
        const fx = X + 0.5, fy = Y + 0.5;
        const w0 = ((x1 - fx) * (y2 - fy) - (x2 - fx) * (y1 - fy)) * ia, w1 = ((x2 - fx) * (y0 - fy) - (x0 - fx) * (y2 - fy)) * ia, w2 = 1 - w0 - w1;
        if (w0 < -1e-4 || w1 < -1e-4 || w2 < -1e-4) continue;
        const z = w0 * sz[a] + w1 * sz[b] + w2 * sz[c], q = Y * n + X; if (z <= zb[q]) continue; zb[q] = z;
        let nx = w0 * nr[a] + w1 * nr[b] + w2 * nr[c], ny = w0 * nu[a] + w1 * nu[b] + w2 * nu[c], nz = w0 * nd[a] + w1 * nd[b] + w2 * nd[c];
        const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl; if (nz < 0) nz = 0;
        let R, G, B;
        if (kind === 2) { R = srgb(w0 * C[a * 3] + w1 * C[b * 3] + w2 * C[c * 3]); G = srgb(w0 * C[a * 3 + 1] + w1 * C[b * 3 + 1] + w2 * C[c * 3 + 1]); B = srgb(w0 * C[a * 3 + 2] + w1 * C[b * 3 + 2] + w2 * C[c * 3 + 2]); }
        else {
          // bilinear sample of the skin (mesh v runs up, the canvas runs down)
          const tu = (w0 * UV[a * 2] + w1 * UV[b * 2] + w2 * UV[c * 2]) * W - 0.5, tv = (1 - (w0 * UV[a * 2 + 1] + w1 * UV[b * 2 + 1] + w2 * UV[c * 2 + 1])) * H - 0.5;
          const ix = Math.max(0, Math.min(W - 2, Math.floor(tu))), iy = Math.max(0, Math.min(H - 2, Math.floor(tv))), ax = Math.max(0, Math.min(1, tu - ix)), ay = Math.max(0, Math.min(1, tv - iy));
          const o = (iy * W + ix) * 4, o2 = o + W * 4, k00 = (1 - ax) * (1 - ay), k10 = ax * (1 - ay), k01 = (1 - ax) * ay, k11 = ax * ay;
          R = tex[o] * k00 + tex[o + 4] * k10 + tex[o2] * k01 + tex[o2 + 4] * k11; G = tex[o + 1] * k00 + tex[o + 5] * k10 + tex[o2 + 1] * k01 + tex[o2 + 5] * k11; B = tex[o + 2] * k00 + tex[o + 6] * k10 + tex[o2 + 2] * k01 + tex[o2 + 6] * k11;
        }
        const dif = Math.max(0, nx * L[0] + ny * L[1] + nz * L[2]), fil = Math.max(0, nx * F[0] + ny * F[1] + nz * F[2]), nh = Math.max(0, nx * Hh[0] + ny * Hh[1] + nz * Hh[2]);
        const edge = 1 - nz;                                                             // 0 facing the viewer, 1 at the outline
        let lit = 0.50 + 0.46 * dif + 0.10 * fil - 0.30 * edge * edge * edge, spec, sky = 0;
        if (kind === 1) { spec = 0.85 * Math.pow(nh, 220) + 0.16 * Math.pow(nh, 14); sky = 0.20 * Math.max(0, ny) + 0.05; lit = 0.86 + 0.2 * dif; }
        else if (kind === 2) spec = 0.5 * Math.pow(nh, 40);
        else spec = gloss * (0.55 * Math.pow(nh, 140) + 0.10 * Math.pow(nh, 10)) + (1 - gloss) * 0.07 * Math.pow(nh, 5) + 0.10 * edge * edge * edge * edge * Math.max(0, ny + 0.4);
        const o4 = q * 4;
        px[o4] = R * lit + 255 * spec + (150 - R) * sky; px[o4 + 1] = G * lit + 255 * spec + (176 - G) * sky; px[o4 + 2] = B * lit + 255 * spec + (220 - B) * sky; px[o4 + 3] = 255;
      }
    }
  }
  ctx.putImageData(img, 0, 0);
  return out;
}
