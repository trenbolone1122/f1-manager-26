// The stitched suit atlas and PBR materials shared by service teams on the pit apron.
import * as THREE from 'three';
import {
  COMPOUND_COLOR,
  placeBrand,
  brandShape,
  findTeamLogo,
  inkBox,
  shade,
  mixHex,
  placeLookMark,
  withMissing,
  loadMissing,
} from '../livery.js';
import { lookOf, dressOf } from '../livery-slots.js';
import { acquireTeamwearMaps, paintPitCrewSuitTextures } from '../stage/teamwear.js';
import { TRACK_CREW_SUIT } from '../stage/apparel-layout.js';
import { clamp, smooth01 } from './pitstop-choreo.js';

const MAX_TEAMS_UNIFORM = 14;
// Pirelli compound sidewall colors (vivid in day & readable at night)
const COMP_COL = {
  S: new THREE.Color(COMPOUND_COLOR && COMPOUND_COLOR.S || '#eb2828'),
  M: new THREE.Color(COMPOUND_COLOR && COMPOUND_COLOR.M || '#f2c629'),
  H: new THREE.Color(COMPOUND_COLOR && COMPOUND_COLOR.H || '#f0f2f5'),
  I: new THREE.Color(COMPOUND_COLOR && COMPOUND_COLOR.I || '#29c458'),
  W: new THREE.Color(COMPOUND_COLOR && COMPOUND_COLOR.W || '#2586eb'),
};
export const compColor = id => COMP_COL[id] || COMP_COL.M;

// ------------------------------------------------------------------ menu-matched suit atlas & fabric/seam normal maps
const SUIT_FONT = "'Saira Condensed','Titillium Web','Arial Narrow',Arial,sans-serif";
const SUIT_WEAR = {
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

function rgbArrHex(h) {
  const s = String(h || '#808080').replace('#', '');
  const f = s.length === 3 ? s.replace(/./g, m => m + m) : s;
  return [0, 2, 4].map(i => parseInt(f.slice(i, i + 2), 16) || 0);
}
function linChan(v) { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }
function lumHex(h) { const c = rgbArrHex(h); return 0.2126 * linChan(c[0]) + 0.7152 * linChan(c[1]) + 0.0722 * linChan(c[2]); }
function contrastHex(a, b) { const x = lumHex(a) + 0.05, y = lumHex(b) + 0.05; return x > y ? x / y : y / x; }
function inkOnHex(bg) { return lumHex(bg) > 0.36 ? '#15161a' : '#ffffff'; }
function hexToRgba(h, a) { const c = rgbArrHex(h); return `rgba(${c[0]},${c[1]},${c[2]},${a})`; }

function wearOfCrewTeam(tv) {
  const lk = dressOf(tv);
  if (lk && lk.kit) return Object.assign({}, lk.kit);
  const lv = (tv && tv.livery) || {}, c = lv.colors;
  const d = SUIT_WEAR[tv && tv.id] || {
    body: lv.base || (tv && tv.color) || '#333640',
    side: lv.secondary || '#15161a',
    trim: lv.accent || '#ffffff',
    line: lv.accent || '#ffffff',
  };
  let w = d;
  if (c && c.base) {
    w = {
      body: c.base,
      side: c.secondary || shade(c.base, 0.6),
      trim: c.accent || inkOnHex(c.base),
      line: c.accent || c.secondary || inkOnHex(c.base),
    };
  }
  if (lv.design === 'stealth') {
    w = { body: '#15161A', side: '#0C0D10', trim: (c && c.base) || d.trim, line: (c && c.accent) || d.line };
  } else if (lv.design === 'heritage') {
    w = { body: w.body, side: shade(w.body, 0.62), trim: lumHex(w.body) > 0.5 ? '#15161a' : '#ffffff', line: w.trim };
  }
  if (contrastHex(w.trim, w.body) < 1.35) w = Object.assign({}, w, { trim: inkOnHex(w.body) });
  return w;
}

const _crewInkCol = new Map();
const _crewMonoImg = new Map();
function crewInkColor(im) {
  let v = _crewInkCol.get(im.src);
  if (v) return v;
  try {
    const n = 24, cv = document.createElement('canvas');
    cv.width = cv.height = n;
    const x = cv.getContext('2d', { willReadFrequently: true });
    x.drawImage(im, 0, 0, n, n);
    const d = x.getImageData(0, 0, n, n).data;
    let r = 0, g = 0, b = 0, a = 0;
    for (let i = 0; i < d.length; i += 4) {
      const w = d[i + 3] / 255;
      r += d[i] * w; g += d[i + 1] * w; b += d[i + 2] * w; a += w;
    }
    v = a > 0 ? '#' + [r / a, g / a, b / a].map(q => Math.round(q).toString(16).padStart(2, '0')).join('') : '#808080';
  } catch (_) { v = '#808080'; }
  _crewInkCol.set(im.src, v);
  return v;
}
function crewMonoImg(im, hex) {
  const key = im.src + '|' + hex;
  let cv = _crewMonoImg.get(key);
  if (cv) return cv;
  cv = document.createElement('canvas');
  cv.width = im.naturalWidth || im.width;
  cv.height = im.naturalHeight || im.height;
  const x = cv.getContext('2d');
  x.drawImage(im, 0, 0);
  x.globalCompositeOperation = 'source-in';
  x.fillStyle = hex;
  x.fillRect(0, 0, cv.width, cv.height);
  _crewMonoImg.set(key, cv);
  return cv;
}
function crewDrawTeamMark(c, tv, x, y, w, h, surface) {
  const look = lookOf(tv);
  if (look) {
    c.save(); c.translate(x, y);
    const ok = placeLookMark(c, look, w, h, { symbol: h <= 28, tint: lumHex(surface) < 0.3 ? null : '#15161a' });
    c.restore();
    return ok;
  }
  const col = findTeamLogo(tv.id, 'color'), white = findTeamLogo(tv.id, 'white');
  let im = lumHex(surface) < 0.3 ? (white || col) : col, src = im;
  if (!im) return false;
  if (!im.badge && im === col && contrastHex(crewInkColor(col), surface) < 1.4) {
    const dark = contrastHex('#15161a', surface) >= contrastHex('#ffffff', surface);
    if (!dark && white) { im = white; src = white; }
    else { im = white || col; src = crewMonoImg(im, dark ? '#15161a' : '#ffffff'); }
  }
  const b = inkBox(im);
  const fw = im.naturalWidth || im.width, fh = im.naturalHeight || im.height;
  const iw = fw * b[2], ih = fh * b[3];
  if (!iw || !ih) return false;
  const k = Math.min(w / iw, h / ih);
  c.drawImage(src, b[0] * fw, b[1] * fh, iw, ih, x - iw * k / 2, y - ih * k / 2, iw * k, ih * k);
  return true;
}
function crewDrawBrandWithLook(c, tv, look, brand, x, y, w, h, o = {}) {
  if (!brand) return false;
  if (look && brand === look.brand) {
    let rot = o.rot || 0, W = w, H = h;
    if (o.up && Math.abs(rot) > 45) { rot += rot < 0 ? 90 : -90; [W, H] = o.up; }
    c.save(); c.translate(x, y); if (rot) c.rotate(rot * Math.PI / 180);
    const ok = placeLookMark(c, look, W, H, {
      symbol: o.mark || W < 36,
      tint: o.surface && lumHex(o.surface) > 0.35 ? '#15161a' : null,
    });
    c.restore();
    return ok;
  }
  let rot = o.rot || 0, hc = o.hc || h, W = w, H = h;
  if (o.up && Math.abs(rot) > 45 && brandShape(brand, W, H, { hc, mark: o.mark }).aspect <= 1.7) {
    rot += rot < 0 ? 90 : -90;
    [W, H, hc] = o.up;
  }
  c.save(); c.translate(x, y); if (rot) c.rotate(rot * Math.PI / 180);
  placeBrand(c, brand, W, H, { hc, surface: o.surface, plate: o.plate, mark: o.mark });
  c.restore();
  return true;
}
function crewDrawWebBand(c, look, x, y, w, h, edge) {
  if (!look || !look.web) return;
  const web = look.web;
  if (edge) { c.fillStyle = look.kit.trim; c.fillRect(x, y - edge, w, h + 2 * edge); }
  for (let i = 0; i < 3; i++) {
    c.fillStyle = web[i];
    c.fillRect(x, y + h * i / 3 - (i ? 0.3 : 0), w, h / 3 + (i ? 0.3 : 0));
  }
}
function crewDrawWebBandV(c, look, x, y, w, h, edge) {
  if (!look || !look.web) return;
  const web = look.web;
  if (edge) { c.fillStyle = look.kit.trim; c.fillRect(x - edge, y, w + 2 * edge, h); }
  for (let i = 0; i < 3; i++) {
    c.fillStyle = web[i];
    c.fillRect(x + w * i / 3 - (i ? 0.3 : 0), y, w / 3 + (i ? 0.3 : 0), h);
  }
}
const CREW_TEAMWEAR_HELPERS = {
  drawBrandWithLook: crewDrawBrandWithLook,
  drawTeamMark: crewDrawTeamMark,
  drawWebBand: crewDrawWebBand,
  drawWebBandV: crewDrawWebBandV,
  inkOnHex,
  lumHex,
  hexToRgba,
  shade,
  mixHex,
  FONT: SUIT_FONT,
};

/**
 * Builds ONE shared 4x4 per-team pit-crew suit atlas painted by the exact menu
 * js/stage/teamwear.js paintPitCrewSuitTextures() painter (team colour blocks,
 * quilted shoulder yoke, panel seams, front zip placket, partner logos, boots).
 */
async function buildCrewSuitAtlas({ teamsHere, rawTeams, slotsOf, high, aniso }) {
  if (typeof document === 'undefined') return null;
  const halfW = high ? 512 : 256;
  const tileW = halfW * 2;
  const tileH = halfW;
  const atlasW = tileW * 4;
  const atlasH = tileH * 4;
  const atlasCv = document.createElement('canvas');
  atlasCv.width = atlasW;
  atlasCv.height = atlasH;
  const actx = atlasCv.getContext('2d');
  actx.imageSmoothingEnabled = true;
  actx.imageSmoothingQuality = 'high';

  // Paint onto 1024x1024 scratch canvases so pixel stroke widths match the menu Team view 1:1
  const frontCanvas = document.createElement('canvas');
  const backCanvas = document.createElement('canvas');
  frontCanvas.width = frontCanvas.height = 1024;
  backCanvas.width = backCanvas.height = 1024;
  const proxyRig = {
    frontCanvas,
    backCanvas,
    frontTex: { needsUpdate: false },
    backTex: { needsUpdate: false },
    isStatic: false,
  };

  const collarBody = new Float32Array(MAX_TEAMS_UNIFORM * 3);
  const collarTrim = new Float32Array(MAX_TEAMS_UNIFORM * 3);
  const tmpCol = new THREE.Color();

  const teamData = teamsHere.map((t, i) => {
    const raw = rawTeams && rawTeams[t.id];
    const tv = raw ? Object.assign({ id: t.id }, raw) : { id: t.id, color: t.color };
    const wear = wearOfCrewTeam(tv);
    const look = lookOf(tv);
    const slots = slotsOf[i] || {};
    if (i < MAX_TEAMS_UNIFORM) {
      tmpCol.set(wear.body);
      collarBody[i * 3] = tmpCol.r; collarBody[i * 3 + 1] = tmpCol.g; collarBody[i * 3 + 2] = tmpCol.b;
      tmpCol.set(wear.trim);
      collarTrim[i * 3] = tmpCol.r; collarTrim[i * 3 + 1] = tmpCol.g; collarTrim[i * 3 + 2] = tmpCol.b;
    }
    return { i, tv, wear, look, slots };
  });

  const paintAll = () => {
    // The standing outfit paints black rectangles on both sides of each knee.
    // Projected on the crouching poses these split across the folds. Continue
    // the trouser weave across that band; the pleated normal map stays intact.
    const yAt = y => TRACK_CREW_SUIT.px(halfW, tileH, 0, y, false)[1];
    const kneeTop = Math.floor(yAt(0.62)), kneeBottom = Math.ceil(yAt(0.45));
    const cloth = Math.floor(yAt(0.40) * frontCanvas.height / tileH);
    for (let k = 0; k < teamData.length && k < 16; k++) {
      const { tv, wear, look, slots } = teamData[k];
      paintPitCrewSuitTextures(proxyRig, tv, slots, wear, look, CREW_TEAMWEAR_HELPERS);
      const col = k & 3;
      const row = k >> 2;
      const dx = col * tileW;
      const dy = row * tileH;
      actx.drawImage(frontCanvas, 0, 0, 1024, 1024, dx, dy, halfW, tileH);
      actx.drawImage(backCanvas, 0, 0, 1024, 1024, dx + halfW, dy, halfW, tileH);
      actx.drawImage(frontCanvas, 0, cloth, 1024, 4, dx, dy + kneeTop, halfW, kneeBottom - kneeTop);
      actx.drawImage(backCanvas, 0, cloth, 1024, 4, dx + halfW, dy + kneeTop, halfW, kneeBottom - kneeTop);
    }
  };

  const miss = withMissing(paintAll);
  if (miss && miss.size > 0) {
    try { await loadMissing(miss); } catch (_) { /* best-effort logo load */ }
    paintAll();
  }

  const tex = new THREE.CanvasTexture(atlasCv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.flipY = false;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = aniso;
  tex.needsUpdate = true;

  return {
    tex,
    collarBody,
    collarTrim,
    width: atlasW,
    height: atlasH,
    dispose() { tex.dispose(); },
  };
}

/**
 * Builds ONE shared 512x256 (Front + Back) tangent-space normal map in the exact
 * planar suit coordinate system of paintPitCrewSuitTextures() for quilted shoulder
 * stitches, front zip placket, chest yoke seam, waist seam, leg cargo seams, knee
 * flex pleats, and boot ankle cuff / sole welt.
 */
function buildSuitSeamNormalMap(aniso) {
  const half = 256;
  const W = half * 2;
  const H = half;
  const hMap = new Float32Array(W * H);
  hMap.fill(0.5);

  const gauss = (d, s) => Math.exp(-(d * d) / (2 * s * s));
  for (let py = 0; py < H; py++) {
    const v = (py + 0.5) / H;
    const suitY = (1.0 - v) * 1.66 - 0.04;
    for (let px = 0; px < W; px++) {
      const isBack = px >= half;
      const uHalf = ((isBack ? px - half : px) + 0.5) / half;
      const suitX = isBack ? (0.5 - uHalf) * 1.18 : (uHalf - 0.5) * 1.18;
      const ax = Math.abs(suitX);
      let h = 0.5;

      // 1. Upper shoulder Nomex diamond quilting (y >= 1.385)
      if (suitY >= 1.382 && suitY <= 1.56) {
        const d1 = Math.abs(((suitX + suitY) * 28.0) - Math.round((suitX + suitY) * 28.0));
        const d2 = Math.abs(((suitX - suitY) * 28.0) - Math.round((suitX - suitY) * 28.0));
        const stitch = Math.min(d1, d2);
        const pillow = smooth01(stitch / 0.16);
        h += (pillow - 0.65) * 0.14;
      }

      // 2. Horizontal chest yoke seam + double stitching (y = 1.385)
      h += gauss(suitY - 1.385, 0.0045) * 0.16 - gauss(suitY - 1.377, 0.0025) * 0.08;

      // 3. Collar base stitch seam (y = 1.46)
      h += gauss(suitY - 1.460, 0.004) * 0.14;

      // 4. Front vertical zipper groove + twin raised placket welts (x = 0, y in [0.92, 1.46])
      if (!isBack && suitY >= 0.90 && suitY <= 1.46) {
        h -= gauss(ax, 0.0055) * 0.24;
        h += gauss(ax - 0.011, 0.0042) * 0.14;
        // Subtle zipper teeth micro-ridge inside groove
        if (ax < 0.006) h += Math.sin(suitY * 620.0) * 0.035;
      }

      // 5. Torso side panel seams (|x| = 0.145, between yoke and waist)
      if (suitY >= 0.96 && suitY <= 1.385) {
        h += gauss(ax - 0.145, 0.005) * 0.15 - gauss(ax - 0.140, 0.0025) * 0.07;
      }

      // 6. Waist belt channel border seams (y = 1.035 & y = 0.965)
      h += gauss(suitY - 1.035, 0.0045) * 0.14 + gauss(suitY - 0.965, 0.0045) * 0.14;

      // 7. Leg inseam & outer thigh/shin piping seams (y in [0.22, 0.96])
      if (suitY >= 0.22 && suitY <= 0.96) {
        h += gauss(ax - 0.052, 0.0048) * 0.10 + gauss(ax - 0.195, 0.0052) * 0.12;
      }

      // 8. Horizontal knee & lower-back Nomex flex pleats
      if (suitY >= 0.46 && suitY <= 0.61 && ax >= 0.05 && ax <= 0.19) {
        h += Math.sin((suitY - 0.46) * 260.0) * 0.055;
      }
      if (isBack && suitY >= 1.04 && suitY <= 1.15 && ax <= 0.15) {
        h += Math.sin((suitY - 1.04) * 240.0) * 0.050;
      }

      // 9. Boot ankle cuff ridge (y = 0.215), strap crease (y = 0.165), sole welt (y = 0.075)
      h += gauss(suitY - 0.215, 0.0055) * 0.18;
      h += gauss(suitY - 0.165, 0.0045) * 0.11;
      h += gauss(suitY - 0.075, 0.0050) * 0.20;

      hMap[py * W + px] = clamp(h, 0.0, 1.0);
    }
  }

  const rgba = new Uint8Array(W * H * 4);
  const str = 2.6;
  for (let py = 0; py < H; py++) {
    const ym = Math.max(0, py - 1);
    const yp = Math.min(H - 1, py + 1);
    for (let px = 0; px < W; px++) {
      const base = px >= half ? half : 0;
      const lx = px - base;
      const xm = base + Math.max(0, lx - 1);
      const xp = base + Math.min(half - 1, lx + 1);
      const dx = (hMap[py * W + xp] - hMap[py * W + xm]) * str;
      const dy = (hMap[yp * W + px] - hMap[ym * W + px]) * str;
      const len = Math.hypot(-dx, -dy, 1.0) || 1.0;
      const o = (py * W + px) * 4;
      rgba[o] = Math.round(((-dx / len) * 0.5 + 0.5) * 255);
      rgba[o + 1] = Math.round(((-dy / len) * 0.5 + 0.5) * 255);
      rgba[o + 2] = Math.round(((1.0 / len) * 0.5 + 0.5) * 255);
      rgba[o + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(rgba, W, H, THREE.RGBAFormat);
  tex.colorSpace = THREE.NoColorSpace;
  tex.flipY = false;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = aniso;
  tex.needsUpdate = true;
  return tex;
}

function makeDummyTex(r, g, b) {
  const tex = new THREE.DataTexture(new Uint8Array([r, g, b, 255]), 1, 1, THREE.RGBAFormat);
  tex.needsUpdate = true;
  return tex;
}

// Equipment is rigid. The mechanics have their own shared bone palette.
const EQUIPMENT_INPUTS = 'attribute vec4 iTeam;';

// ------------------------------------------------------------------ shared instanced PBR material
function createCrewMaterial({ palette, markTex, suitTex, fabricNormTex, suitNormTex, collarBody, collarTrim, rects, webA, webB, isNight }) {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.87,
    metalness: 0.0,
    envMapIntensity: isNight ? 0.98 : 0.78,
  });
  const fallbackColor = makeDummyTex(255, 255, 255);
  const fallbackNorm = makeDummyTex(128, 128, 255);
  const uniforms = {
    uPalette: { value: palette },
    tMark: { value: markTex || fallbackColor },
    tSuit: { value: suitTex || fallbackColor },
    tFabricNorm: { value: fabricNormTex || fallbackNorm },
    tSuitNorm: { value: suitNormTex || fallbackNorm },
    uMarkRect: { value: rects },
    uWebA: { value: webA },
    uWebB: { value: webB },
    uCollarBody: { value: collarBody },
    uCollarTrim: { value: collarTrim },
    uHasTex: { value: markTex ? 1.0 : 0.0 },
    uHasSuitTex: { value: suitTex ? 1.0 : 0.0 },
    uHasNormTex: { value: (fabricNormTex && suitNormTex) ? 1.0 : 0.0 },
    uWet: { value: 0.0 },
  };
  mat.userData.uniforms = uniforms;
  mat.userData.disposeExtra = () => { fallbackColor.dispose(); fallbackNorm.dispose(); };
  mat.customProgramCacheKey = () => 'pitcrew-service-pbr-v1';
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
attribute vec3 aCrewCol;
attribute vec2 aCrewUv;
attribute vec2 aCrewUv1;
uniform vec3 uPalette[${MAX_TEAMS_UNIFORM * 5}];
${EQUIPMENT_INPUTS}
varying vec3 vCrewCol;
varying vec2 vCrewUv;
varying vec2 vCrewUv1;
varying vec3 vLocalPos;
varying vec3 vKit;
varying vec3 vAccent;
varying vec3 vHelm;
varying vec3 vStripe;
varying vec3 vGlove;
varying float vTeam;
varying float vAlpha;
`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vCrewCol = aCrewCol;
vCrewUv = aCrewUv;
vCrewUv1 = aCrewUv1;
vLocalPos = position;
int team = int(iTeam.x + 0.5) * 5;
vKit = uPalette[team];
vAccent = uPalette[team + 1];
vHelm = uPalette[team + 2];
vStripe = uPalette[team + 3];
vGlove = uPalette[team + 4];
vTeam = iTeam.x;
vAlpha = iTeam.y;
`);

    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform sampler2D tMark;
uniform sampler2D tSuit;
uniform sampler2D tFabricNorm;
uniform sampler2D tSuitNorm;
uniform vec4 uMarkRect[${MAX_TEAMS_UNIFORM * 4}];
uniform vec4 uWebA[${MAX_TEAMS_UNIFORM}];
uniform vec3 uWebB[${MAX_TEAMS_UNIFORM}];
uniform vec3 uCollarBody[${MAX_TEAMS_UNIFORM}];
uniform vec3 uCollarTrim[${MAX_TEAMS_UNIFORM}];
uniform float uHasTex;
uniform float uHasSuitTex;
uniform float uHasNormTex;
uniform float uWet;
varying vec3 vCrewCol;
varying vec2 vCrewUv;
varying vec2 vCrewUv1;
varying vec3 vLocalPos;
varying vec3 vKit;
varying vec3 vAccent;
varying vec3 vHelm;
varying vec3 vStripe;
varying vec3 vGlove;
varying float vTeam;
varying float vAlpha;

vec3 crewPerturbNormal(vec3 eyePos, vec3 surfNorm, vec2 uv, vec3 mapN, float fade) {
  if (fade <= 0.005) return surfNorm;
  vec3 q0 = dFdx(eyePos);
  vec3 q1 = dFdy(eyePos);
  vec2 st0 = dFdx(uv);
  vec2 st1 = dFdy(uv);
  float det = st1.t * st0.s - st0.t * st1.s;
  float detOk = smoothstep(1e-8, 2e-6, abs(det));
  if (detOk <= 0.005) return surfNorm;
  float sgn = det < 0.0 ? -1.0 : 1.0;
  vec3 Sraw = (q0 * st1.t - q1 * st0.t) * sgn;
  vec3 Traw = (-q0 * st1.s + q1 * st0.s) * sgn;
  float sLen = length(Sraw);
  float tLen = length(Traw);
  if (sLen < 1e-7 || tLen < 1e-7) return surfNorm;
  vec3 N = normalize(surfNorm);
  vec3 S = Sraw / sLen;
  vec3 T = Traw / tLen;
  S = S - N * dot(S, N);
  float sOrtho = length(S);
  if (sOrtho < 1e-6) return surfNorm;
  S /= sOrtho;
  T = cross(N, S) * (dot(cross(N, S), T) < 0.0 ? -1.0 : 1.0);
  vec3 blended = normalize(vec3(mapN.xy * (fade * detOk), max(0.25, mapN.z)));
  return normalize(S * blended.x + T * blended.y + N * blended.z);
}
`)
      .replace('#include <color_fragment>', `#include <color_fragment>
// Per-instance Interleaved Gradient Noise screen-door dissolve (smooth 0.35 s enter/exit, opaque depth pipeline)
if (vAlpha < 0.999) {
  if (vAlpha <= 0.001) discard;
  float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  if (ign >= vAlpha) discard;
}
float foldAO = clamp(vCrewCol.r, 0.36, 1.0);
float wSec = clamp(vCrewCol.g, 0.0, 1.0);
float wDark = clamp(vCrewCol.b, 0.0, 1.0);
float mc = vCrewUv1.x;
float mk = vCrewUv1.y;
int ti = int(clamp(floor(vTeam + 0.5), 0.0, ${(MAX_TEAMS_UNIFORM - 1).toFixed(1)}));
bool isNearSuitTex = (uHasSuitTex > 0.5 && mk < 0.12 && mc > 0.04 && mc < 0.24 && (vCrewUv.x > 0.001 || vCrewUv.y > 0.001));

// Base team Nomex suit, team-colored FIA Nomex gloves, Kevlar, brushed metal, glossy FIA helmet & mirror smoked visor
vec3 darkMat = vec3(0.048, 0.052, 0.062);
vec3 suitBase = uHasSuitTex > 0.5 ? uCollarBody[ti] : vKit;
vec3 suitTrim = uHasSuitTex > 0.5 ? uCollarTrim[ti] : vAccent;
vec3 col = mix(mix(suitBase, suitTrim, wSec), darkMat, wDark);

if (isNearSuitTex) {
  // Sample shared menu-matched suit atlas (team blocks, quilted shoulder yoke, panel seams, partner logos, boots)
  float halfOff = vCrewUv.x >= 0.5 ? 0.5 : 0.0;
  float localU = clamp(vCrewUv.x - halfOff, 0.004, 0.496) + halfOff;
  float localV = clamp(vCrewUv.y, 0.006, 0.994);
  vec2 tileOrig = vec2(mod(float(ti), 4.0), floor(float(ti) * 0.25)) * 0.25;
  col = texture2D(tSuit, tileOrig + vec2(localU, localV) * 0.25).rgb;
  // Subtle rain dampening on Nomex fireproof fabric (darker saturated wet cloth)
  if (mc < 0.16) col *= mix(1.0, 0.82, uWet);
} else if (mc >= 0.94) {
  // Mirror smoked visor (deep optical tint; specular clear reflection comes from low roughness + metalness)
  col = vec3(0.024, 0.030, 0.046);
} else if (mc >= 0.87) {
  // Clearcoat helmet racing stripe (optional web stripe)
  vec4 wa = uWebA[ti];
  col = mix(vStripe, wa.rgb, wa.a * 0.85);
} else if (mc >= 0.77) {
  // Clearcoat FIA helmet shell
  col = vHelm;
} else if (mc >= 0.63) {
  // Brushed titanium / aluminium hardware (buckle, wheel gun nozzle, jack pivots, visor rivets)
  vec3 alu = vec3(0.68, 0.71, 0.76);
  col = mix(mix(alu, vAccent, wSec * 0.55), vec3(0.18, 0.19, 0.22), wDark * 0.75);
} else if (mc >= 0.48 && mc < 0.63) {
  // Heavy Kevlar knee pads, nylon utility belt, intercom transceiver, earcups, balaclava
  col = mix(vec3(0.056, 0.060, 0.072), suitTrim, wSec * 0.45);
} else if (mc >= 0.44 && mc < 0.48) {
  // Far-LOD FIA race boots (dark charcoal suede with subtle team piping)
  col = mix(vec3(0.044, 0.048, 0.056), vAccent, wSec * 0.55);
} else if (mc >= 0.33 && mc < 0.44) {
  // Team-colored FIA Nomex mechanic gloves matching driver glove v2 (dark charcoal grip palm, team dorsal back, accent cuff piping)
  if (mc < 0.38 || wDark > 0.72) {
    col = vec3(0.050, 0.054, 0.064);
  } else if (mc >= 0.41) {
    col = mix(vGlove, suitTrim, max(wSec, 0.65));
  } else {
    col = mix(vGlove, vec3(0.050, 0.054, 0.064), wDark * 0.5);
  }
}

// Antialiased Nomex twill micro-weave albedo modulation on suit & gloves
if (mc < 0.44 && mk < 0.12 && (mc < 0.18 || mc >= 0.28)) {
  float fpC = length(fwidth(vLocalPos));
  float weaveFade = 1.0 - smoothstep(0.0022, 0.013, fpC);
  vec3 wpC = vLocalPos * 175.0;
  float weave = sin(wpC.x + wpC.y * 1.35) * sin(wpC.z - wpC.y * 1.35) * 0.022 * weaveFade;
  col *= (1.0 + weave);
}

// Brand logo decal patches (mk buckets: 0.25 back mark, 0.50 chest partner, 0.75 helmet partner, 1.00 chest mark)
if (mk > 0.12) {
  int slot = mk < 0.37 ? 0 : (mk < 0.62 ? 1 : (mk < 0.87 ? 2 : 3));
  vec4 rect = uMarkRect[ti * 4 + slot];
  if (uHasTex < 0.5 || rect.z <= rect.x + 0.0001) {
    // Web stripe fallback on chest band (slot 3) when team uses a livery web stripe
    if (slot == 3 && uWebA[ti].a > 0.5) {
      float band = abs(vCrewUv.y - 0.5);
      col = band < 0.17 ? uWebB[ti] : uWebA[ti].rgb;
    } else {
      discard;
    }
  } else {
    vec2 muv = vec2(1.0 - vCrewUv.x, 1.0 - vCrewUv.y);
    vec2 suv = mix(rect.xy, rect.zw, clamp(muv, 0.002, 0.998));
    col = texture2D(tMark, suv).rgb;
  }
}

float aoApplied = isNearSuitTex ? mix(1.0, foldAO, 0.72) : foldAO;
diffuseColor.rgb = col * aoApplied;
`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
// High-definition Nomex diagonal twill normal map + suit seam/quilting normal map on near-LOD crew
float mcN = vCrewUv1.x;
bool isNearSuitN = (uHasSuitTex > 0.5 && uHasNormTex > 0.5 && vCrewUv1.y < 0.12 && mcN > 0.04 && mcN < 0.24 && (vCrewUv.x > 0.001 || vCrewUv.y > 0.001));
if (isNearSuitN) {
  float fpN = length(fwidth(vLocalPos));
  float detailFade = 1.0 - smoothstep(0.0020, 0.015, fpN);
  if (detailFade > 0.008) {
    float halfOffN = vCrewUv.x >= 0.5 ? 0.5 : 0.0;
    vec2 seamUv = vec2(clamp(vCrewUv.x - halfOffN, 0.004, 0.496) + halfOffN, clamp(vCrewUv.y, 0.006, 0.994));
    vec3 seamN = texture2D(tSuitNorm, seamUv).xyz * 2.0 - 1.0;
    vec2 fabUv = vec2((vCrewUv.x - halfOffN) * 44.0, vCrewUv.y * 28.0);
    vec3 fabN = texture2D(tFabricNorm, fabUv).xyz * 2.0 - 1.0;
    float fabAmp = mcN < 0.16 ? 0.58 : 0.26;
    float seamAmp = mcN < 0.16 ? 0.95 : 0.72;
    vec3 mapN = normalize(vec3(seamN.xy * seamAmp + fabN.xy * fabAmp, max(0.25, seamN.z * fabN.z)));
    normal = crewPerturbNormal(-vViewPosition, normal, vCrewUv, mapN, detailFade);
  }
} else if (mcN < 0.44 && vCrewUv1.y < 0.12) {
  // Subtle procedural Nomex twill & quilted cloth normal fallback for far-LOD & Nomex gloves
  float fpN = length(fwidth(vLocalPos));
  float clothFade = 1.0 - smoothstep(0.0018, 0.010, fpN);
  if (clothFade > 0.01) {
    vec3 wpN = vLocalPos * 165.0;
    float tw = sin(wpN.x + wpN.y * 1.35) * sin(wpN.z - wpN.y * 1.35) * 0.55
             + sin((wpN.x - wpN.z) * 0.90 + wpN.y * 1.10) * 0.30;
    float quilt = sin(vLocalPos.y * 118.0) * (mcN < 0.28 ? 0.34 : 0.08);
    float h = (tw * 0.0022 + quilt * 0.0010) * clothFade;
    vec3 dPosX = dFdx(-vViewPosition);
    vec3 dPosY = dFdy(-vViewPosition);
    vec3 r1 = cross(dPosY, normal);
    vec3 r2 = cross(normal, dPosX);
    float det = dot(dPosX, r1);
    if (abs(det) > 1e-8) {
      vec3 surfGrad = sign(det) * (dFdx(h) * r1 + dFdy(h) * r2);
      normal = normalize(abs(det) * normal - surfGrad);
    }
  }
}
`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
float rMc = vCrewUv1.x;
if (rMc >= 0.94) roughnessFactor = mix(0.045, 0.025, uWet);
else if (rMc >= 0.77) roughnessFactor = mix(0.11, 0.07, uWet);
else if (rMc >= 0.63) roughnessFactor = 0.22;
else if (rMc >= 0.48) roughnessFactor = mix(0.46, 0.28, uWet);
else if (rMc >= 0.44) roughnessFactor = mix(0.58, 0.32, uWet);
else if (rMc >= 0.28) roughnessFactor = mix(0.88, 0.72, uWet);
else if (rMc >= 0.18 && rMc < 0.24) roughnessFactor = mix(vLocalPos.y < 0.045 ? 0.64 : 0.44, 0.24, uWet);
else roughnessFactor = mix(0.87, 0.70, uWet);
`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
float mMc = vCrewUv1.x;
if (mMc >= 0.94) metalnessFactor = 0.56;
else if (mMc >= 0.77) metalnessFactor = 0.08;
else if (mMc >= 0.63) metalnessFactor = 0.88;
else if (mMc >= 0.48) metalnessFactor = 0.06;
else if (mMc >= 0.18 && mMc < 0.24) metalnessFactor = 0.05;
else metalnessFactor = 0.0;
`);
  };
  return mat;
}

function createWheelBodyMaterial(isNight) {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.76,
    metalness: 0.08,
    envMapIntensity: isNight ? 0.9 : 0.65,
  });
  mat.customProgramCacheKey = () => 'pitcrew-wheel-v2';
  mat.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
attribute vec3 aCrewCol;
attribute vec2 aCrewUv1;
attribute float iAlpha;
varying vec3 vCrewCol;
varying vec2 vCrewUv1;
varying float vAlpha;
`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vCrewCol = aCrewCol;
vCrewUv1 = aCrewUv1;
vAlpha = iAlpha;
`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vCrewCol;
varying vec2 vCrewUv1;
varying float vAlpha;
`)
      .replace('#include <color_fragment>', `#include <color_fragment>
if (vAlpha < 0.999) {
  if (vAlpha <= 0.001) discard;
  float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  if (ign >= vAlpha) discard;
}
float ao = clamp(vCrewCol.r, 0.40, 1.0);
float mc = vCrewUv1.x;
vec3 baseCol = mc >= 0.63 ? vec3(0.24, 0.26, 0.30) : vec3(0.042, 0.044, 0.048);
diffuseColor.rgb = baseCol * ao;
`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
roughnessFactor = vCrewUv1.x >= 0.63 ? 0.28 : 0.74;
`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
metalnessFactor = vCrewUv1.x >= 0.63 ? 0.82 : 0.02;
`);
  };
  return mat;
}

function createWheelBandMaterial(isNight) {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.36,
    metalness: 0.04,
    emissive: new THREE.Color(isNight ? 0x262626 : 0x0c0c0c),
    envMapIntensity: 0.7,
  });
  mat.customProgramCacheKey = () => 'pitcrew-band-v1';
  mat.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
attribute float iAlpha;
varying float vAlpha;
`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vAlpha = iAlpha;
`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying float vAlpha;
`)
      .replace('#include <color_fragment>', `#include <color_fragment>
if (vAlpha < 0.999) {
  if (vAlpha <= 0.001) discard;
  float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  if (ign >= vAlpha) discard;
}
`);
  };
  return mat;
}

function createDissolveDepthMaterial(isCrew = false) {
  const mat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  mat.customProgramCacheKey = () => (isCrew ? 'pitcrew-service-depth-v1' : 'pitcrew-depth-wheel-v1');
  mat.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', isCrew
        ? `#include <common>
${EQUIPMENT_INPUTS}
varying float vAlpha;
`
        : `#include <common>
attribute float iAlpha;
varying float vAlpha;
`)
      .replace('#include <begin_vertex>', isCrew
        ? `#include <begin_vertex>
vAlpha = iTeam.y;
`
        : `#include <begin_vertex>
vAlpha = iAlpha;
`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying float vAlpha;
`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
if (vAlpha < 0.999) {
  if (vAlpha <= 0.001) discard;
  float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  if (ign >= vAlpha) discard;
}
`);
  };
  return mat;
}

export async function createPitKit({ ctx, teamsHere, colsOf, slotsOf, brands, aniso, own, detailed }) {
  const { isNight, quality } = ctx;
  const high = quality === 'high';
  const signs = ctx.track && ctx.track.signs;
  let suitAtlas = null;
  let fabricNormTex = null;
  let suitNormTex = null;
  if (detailed && typeof document !== 'undefined') {
    try {
      suitAtlas = own(await buildCrewSuitAtlas({ teamsHere, rawTeams: ctx.teams, slotsOf, high, aniso }));
      const twMaps = acquireTeamwearMaps({ renderer: ctx.renderer });
      fabricNormTex = twMaps.twillNormal;
      for (const tex of Object.values(twMaps)) if (tex && tex.isTexture) own(tex);
      suitNormTex = own(buildSuitSeamNormalMap(aniso));
    } catch (e) {
      console.warn('[pit lane] suit atlas', e);
      suitAtlas = null;
    }
  }
  const fallbackCollarBody = new Float32Array(MAX_TEAMS_UNIFORM * 3);
  const fallbackCollarTrim = new Float32Array(MAX_TEAMS_UNIFORM * 3);
  colsOf.forEach((c, i) => {
    if (i >= MAX_TEAMS_UNIFORM) return;
    fallbackCollarBody[i * 3] = c.kit.r; fallbackCollarBody[i * 3 + 1] = c.kit.g; fallbackCollarBody[i * 3 + 2] = c.kit.b;
    fallbackCollarTrim[i * 3] = c.accent.r; fallbackCollarTrim[i * 3 + 1] = c.accent.g; fallbackCollarTrim[i * 3 + 2] = c.accent.b;
  });

  const markTex = brands ? brands.tex : (signs ? signs.tex : null);
  const rects = new Float32Array(MAX_TEAMS_UNIFORM * 16);
  const webA = new Float32Array(MAX_TEAMS_UNIFORM * 4);
  const webB = new Float32Array(MAX_TEAMS_UNIFORM * 3);
  teamsHere.forEach((t, i) => {
    if (i >= MAX_TEAMS_UNIFORM) return;
    const r = brands
      ? [brands.uv(i, 'mark'), brands.uv(i, 'crewSuit'), brands.uv(i, 'crewHelmet')]
      : [signs && signs.has('team:' + t.id) ? signs.uv('team:' + t.id) : null, null, null];
    r.push(colsOf[i].web ? null : r[0]);
    r.forEach((q, k) => { if (q) rects.set(q, i * 16 + k * 4); });
    const w = colsOf[i].web;
    if (w) {
      webA.set([w[0].r, w[0].g, w[0].b, 1], i * 4);
      webB.set([w[1].r, w[1].g, w[1].b], i * 3);
    }
  });
  const palette = new Float32Array(MAX_TEAMS_UNIFORM * 15);
  colsOf.forEach((c, i) => {
    if (i >= MAX_TEAMS_UNIFORM) return;
    [c.kit, c.accent, c.helm, c.stripe, c.glove].forEach((color, j) => color.toArray(palette, (i * 5 + j) * 3));
  });
  const crewMat = own(createCrewMaterial({
    palette,
    markTex,
    suitTex: suitAtlas ? suitAtlas.tex : null,
    fabricNormTex,
    suitNormTex,
    collarBody: suitAtlas ? suitAtlas.collarBody : fallbackCollarBody,
    collarTrim: suitAtlas ? suitAtlas.collarTrim : fallbackCollarTrim,
    rects,
    webA,
    webB,
    isNight,
  }));
  const wheelMat = own(createWheelBodyMaterial(isNight));
  const bandMat = own(createWheelBandMaterial(isNight));
  const crewDepthMat = (high && !isNight) ? own(createDissolveDepthMaterial(true)) : null;
  const wheelDepthMat = (high && !isNight) ? own(createDissolveDepthMaterial(false)) : null;
  crewMat.addEventListener('dispose', crewMat.userData.disposeExtra);
  return { crewMat, wheelMat, bandMat, crewDepthMat, wheelDepthMat };
}
