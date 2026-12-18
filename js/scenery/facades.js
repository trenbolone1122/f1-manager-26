// Facade tiles and WebGL2 interior-parallax/PBR material enhancement for city blocks.
// Four parametrised architectural styles drawn on canvas (curtain-wall glass tower, stucco residential
// with shutters and balconies, banded hotel/resort tower, dressed stone old-town house) with real
// 3.2-3.55 m floor heights, matching procedural normal & PBR mask maps, recessed masonry reveals,
// 3D interior-mapped parallax rooms, per-pane glass reflection warp, and dynamic day/night response.
import * as THREE from 'three';
import { mulberry } from './batch.js';
import { canvas, toTex } from './textures.js';

// cols x rows cells per tile; bay and floor in metres (real 3.2-3.55 m storeys); unit = drawing cell size
export const STYLE = {
  glass:  { cols: 16, rows: 16, bay: 2.1, floor: 3.55, unit: 32, rough: 0.24, metal: 0.28, env: 1.15 },
  stucco: { cols: 8,  rows: 8,  bay: 3.3, floor: 3.20, unit: 64, rough: 0.88, metal: 0.0,  env: 0.65 },
  hotel:  { cols: 8,  rows: 8,  bay: 3.8, floor: 3.35, unit: 64, rough: 0.50, metal: 0.08, env: 0.95 },
  stone:  { cols: 8,  rows: 8,  bay: 3.3, floor: 3.45, unit: 64, rough: 0.90, metal: 0.0,  env: 0.55 },
};
export const FACADE_KEYS = Object.keys(STYLE).map(k => 'bld_' + k);

const BAL = [true, true, false, true, false, false, true, true];          // stucco: bays with a balcony
const HB = [true, true, true, false, true, true, true, false];            // hotel: glazed bays, every 4th is a solid pier
export const BALCONY_BAYS = { stucco: BAL, hotel: HB };
const AWN = ['#c96234', '#b8923c', '#e6ddc4', '#3f6d58', '#9e3e34', '#365a7e'];
const SHUTTERS = ['#3c5d4c', '#4c6654', '#375062', '#644f3d', '#3e5344'];

// Multi-temperature interior light palette (2600K amber -> 3000K tungsten -> 3600K soft white -> 4500K neutral -> 5600K cool office)
const LAMP = [
  [255, 190, 112],
  [255, 214, 152],
  [248, 228, 198],
  [226, 236, 248],
  [192, 216, 252],
];
const lampRGB = (idx, k) => {
  const c = LAMP[idx];
  return `rgb(${Math.min(255, c[0] * k) | 0},${Math.min(255, c[1] * k) | 0},${Math.min(255, c[2] * k) | 0})`;
};
const WARM = k => lampRGB(1, k);
function pickLamp(r, warmBias) {
  const u = r();
  if (u < warmBias * 0.42) return 0;
  if (u < warmBias * 0.82) return 1;
  if (u < warmBias) return 2;
  return r() < 0.55 ? 3 : 4;
}
function pierWash(eg, x, y, w, h, k = 0.22) {
  if (!eg) return;
  const gr = eg.createLinearGradient(0, y + h, 0, y);
  gr.addColorStop(0, `rgba(255,204,132,${k})`);
  gr.addColorStop(0.45, `rgba(255,198,124,${k * 0.35})`);
  gr.addColorStop(1, 'rgba(255,192,118,0)');
  eg.fillStyle = gr; eg.fillRect(x, y, w, h);
}

// Mask canvas helpers: R = vision glass (0..255), G = roughness (0..255), B = metalness (0..255), A = architectural trim (preserve crisp tone).
// Uses two opaque Canvas2D surfaces (rgb + trim) packed into an exact RGBA DataTexture so Canvas2D alpha premultiplication never zeroes RGB when trim=0.
function maskRect(mg, x, y, w, h, r, gr, b, a = 255) {
  if (!mg) return;
  mg.rgb.fillStyle = `rgb(${r | 0},${gr | 0},${b | 0})`;
  mg.rgb.fillRect(x, y, w, h);
  mg.trim.fillStyle = `rgb(${a | 0},${a | 0},${a | 0})`;
  mg.trim.fillRect(x, y, w, h);
}
function maskArch(mg, x, y, w, h, r, gr, b, a = 255) {
  if (!mg) return;
  mg.rgb.fillStyle = `rgb(${r | 0},${gr | 0},${b | 0})`;
  arch(mg.rgb, x, y, w, h);
  mg.trim.fillStyle = `rgb(${a | 0},${a | 0},${a | 0})`;
  arch(mg.trim, x, y, w, h);
}
function hRect(hg, x, y, w, h, v) {
  if (!hg) return;
  const c = Math.max(0, Math.min(255, v | 0));
  hg.fillStyle = `rgb(${c},${c},${c})`;
  hg.fillRect(x, y, w, h);
}
function hArch(hg, x, y, w, h, v) {
  if (!hg) return;
  const c = Math.max(0, Math.min(255, v | 0));
  hg.fillStyle = `rgb(${c},${c},${c})`;
  arch(hg, x, y, w, h);
}

function glassGrad(g, x, y, w, h, top, bot) {
  const gr = g.createLinearGradient(0, y, 0, y + h); gr.addColorStop(0, top); gr.addColorStop(1, bot);
  g.fillStyle = gr; g.fillRect(x, y, w, h);
}
// Fabric is behind the glass. Vary its folds in the albedo, not the surface normal.
function drape(g, x, y, w, h, opacity) {
  g.fillStyle = `rgba(235,229,215,${opacity})`;
  g.fillRect(x, y, w, h);
  const fold = w / Math.max(2, Math.round(w / 2.9));
  for (let dx = 0; dx < w - 0.5; dx += fold) {
    g.fillStyle = 'rgba(38,34,30,0.22)'; g.fillRect(x + dx, y, fold * 0.38, h);
    g.fillStyle = 'rgba(255,247,231,0.15)'; g.fillRect(x + dx + fold * 0.4, y, fold * 0.3, h);
  }
}
// Painted iron must interrupt the glazing mask as well as the colour, or the
// room shader paints straight over it. Keep the same footprints at every tier.
function grille(g, hg, mg, x, y, w, h) {
  g.fillStyle = '#262a2e'; g.fillRect(x, y, w, h);
  hRect(hg, x, y, w, h, 154);
  maskRect(mg, x, y, w, h, 0, 115, 45, 218);
}
function arch(g, x, y, w, h) {
  g.beginPath(); g.moveTo(x, y + h); g.lineTo(x, y + w / 2); g.arc(x + w / 2, y + w / 2, w / 2, Math.PI, 0); g.lineTo(x + w, y + h); g.closePath(); g.fill();
}
function louvre(g, hg, mg, x, y, w, h, col) {
  g.fillStyle = col; g.fillRect(x, y, w, h);
  g.fillStyle = 'rgba(0,0,0,0.28)'; for (let yy = y + 1.5; yy < y + h - 1; yy += 2.2) g.fillRect(x + 0.8, yy, w - 1.6, 0.85);
  g.fillStyle = 'rgba(255,255,255,0.22)'; g.fillRect(x, y, w, 0.8); g.fillRect(x, y, 0.8, h);
  g.fillStyle = 'rgba(0,0,0,0.28)'; g.fillRect(x + w - 0.7, y, 0.7, h);
  if (hg) {
    hRect(hg, x, y, w, h, 166);
    for (let yy = y + 1.5; yy < y + h - 1; yy += 2.2) hRect(hg, x + 0.8, yy, w - 1.6, 0.8, 134);
  }
  maskRect(mg, x, y, w, h, 0, 150, 0, 210);
}
function lit(eg, r, x, y, w, h, p, warmBias = 0.85, mullions = 0) {
  if (!eg || r() > p) return false;
  const idx = pickLamp(r, warmBias), k = 0.34 + r() * 0.62;
  const gr = eg.createLinearGradient(0, y, 0, y + h);
  gr.addColorStop(0, lampRGB(idx, k * 1.08));
  gr.addColorStop(0.42, lampRGB(idx, k * 0.86));
  gr.addColorStop(0.76, lampRGB(idx, k * 0.56));
  gr.addColorStop(1, lampRGB(idx, k * 0.28));
  eg.fillStyle = gr; eg.fillRect(x, y, w, h);
  const m = r();
  if (m < 0.32) {
    const cw = w * (0.24 + r() * 0.3);
    eg.fillStyle = `rgba(0,0,0,${0.48 + r() * 0.28})`;
    eg.fillRect(r() < 0.5 ? x : x + w - cw, y, cw, h);
  } else if (m < 0.56) {
    const bh = h * (0.22 + r() * 0.32);
    eg.fillStyle = `rgba(0,0,0,${0.42 + r() * 0.28})`;
    eg.fillRect(x, y, w, bh);
  }
  if (mullions > 0) {
    eg.fillStyle = 'rgba(0,0,0,0.75)';
    for (let i = 1; i <= mullions; i++) eg.fillRect(x + w * i / (mullions + 1) - 0.55, y, 1.1, h);
  }
  return true;
}

const DRAW = {
  // ---------------------------------------------------------------- stucco residential (Riviera, Mediterranean, Art Deco pastel)
  stucco: {
    base(g, hg, mg, S, r) {
      g.fillStyle = '#efe9dd'; g.fillRect(0, 0, S, S);
      hRect(hg, 0, 0, S, S, 128);
      maskRect(mg, 0, 0, S, S, 0, 224, 0, 0);
      for (let i = 0; i < 1800; i++) {
        const x = r() * S, y = r() * S, ww = (1 + r() * 4) * S / 512, hh = (4 + r() * 38) * S / 512;
        g.fillStyle = `rgba(${r() < 0.58 ? '75,58,42' : '255,252,244'},${0.014 + r() * 0.032})`;
        g.fillRect(x, y, ww, hh);
        if ((i & 3) === 0) hRect(hg, x, y, ww * 1.4, hh * 0.35, r() < 0.5 ? 120 : 136);
      }
    },
    cell(g, eg, hg, mg, fx, fy, r, st, act, fw) {
      const U = 64, shut = SHUTTERS[(fx + fy * 3) % SHUTTERS.length];
      if (fy === 0) {
        // Rusticated stone/stucco base plinth + projecting ground cornice
        g.fillStyle = 'rgba(92,82,68,0.42)'; g.fillRect(0, 54, U, 10);
        g.fillStyle = '#f5efe2'; g.fillRect(0, 0, U, 3.6);
        g.fillStyle = 'rgba(0,0,0,0.28)'; g.fillRect(0, 3.6, U, 1.8);
        hRect(hg, 0, 0, U, 3.6, 216); hRect(hg, 0, 54, U, 10, 152);
        maskRect(mg, 0, 0, U, 3.8, 0, 200, 0, 195);
        // Pilasters framing each ground-floor bay
        g.fillStyle = 'rgba(255,250,240,0.34)'; g.fillRect(0, 5, 4.2, 50); g.fillRect(U - 4.2, 5, 4.2, 50);
        hRect(hg, 0, 5, 4.2, 50, 162); hRect(hg, U - 4.2, 5, 4.2, 50, 162);
        const type = fx % 4;
        if (type === 0 || type === 2) {
          // Recessed boutique / cafe shopfront with awning & mullions
          g.fillStyle = '#f8f4ea'; g.fillRect(4.5, 13, 55, 46);
          hRect(hg, 4.5, 13, 55, 46, 168); maskRect(mg, 4.5, 13, 55, 46, 0, 196, 0, 185);
          // Deep recessed shopfront reveal shadow
          g.fillStyle = '#1b1d20'; g.fillRect(6, 15, 52, 42);
          glassGrad(g, 7, 16.5, 50, 39.5, '#2d3b46', '#11161b');
          hRect(hg, 6.5, 15.5, 51, 41, 24);
          maskRect(mg, 7, 16.5, 50, 39.5, 255, 18, 28, 0);
          g.fillStyle = 'rgba(255,214,150,0.18)'; g.fillRect(7, 30, 50, 26);
          // Crisp timber/brass shopfront transom & vertical mullions
          g.fillStyle = '#ece6d8';
          g.fillRect(23.2, 16, 1.8, 40); g.fillRect(39.0, 16, 1.8, 40); g.fillRect(6.5, 24.5, 51, 1.6);
          hRect(hg, 23.2, 16, 1.8, 40, 135); hRect(hg, 39.0, 16, 1.8, 40, 135); hRect(hg, 6.5, 24.5, 51, 1.6, 135);
          maskRect(mg, 23.2, 16, 1.8, 40, 0, 140, 40, 220); maskRect(mg, 39.0, 16, 1.8, 40, 0, 140, 40, 220);
          maskRect(mg, 6.5, 24.5, 51, 1.6, 0, 140, 40, 220);
          // Kickplate & stallriser below display glass
          g.fillStyle = '#4e473e'; g.fillRect(6.5, 51, 17, 5.5); g.fillRect(40.5, 51, 17, 5.5);
          hRect(hg, 6.5, 51, 17, 5.5, 148); hRect(hg, 40.5, 51, 17, 5.5, 148);
          maskRect(mg, 6.5, 51, 17, 5.5, 0, 195, 0, 170); maskRect(mg, 40.5, 51, 17, 5.5, 0, 195, 0, 170);
          if (r() < 0.72) {
            const ac = AWN[Math.floor(r() * AWN.length)];
            g.fillStyle = ac; g.beginPath(); g.moveTo(3.5, 9); g.lineTo(60.5, 9); g.lineTo(63, 21.5); g.lineTo(1, 21.5); g.closePath(); g.fill();
            g.fillStyle = 'rgba(255,252,244,0.36)'; for (let x = 4.5; x < 60; x += 6.8) g.fillRect(x, 9, 2.8, 12.5);
            g.fillStyle = 'rgba(0,0,0,0.38)'; g.fillRect(1, 21.5, 62, 2.6);
            hRect(hg, 1, 9, 62, 12.5, 228);
            maskRect(mg, 1, 9, 62, 12.5, 0, 215, 0, 235);
          } else {
            g.fillStyle = ['#2a4236', '#522628', '#23344a', '#323438'][Math.floor(r() * 4)];
            g.fillRect(5, 6, 54, 7.8); g.fillStyle = 'rgba(255,244,216,0.3)'; g.fillRect(5, 6, 54, 1.0);
            hRect(hg, 5, 6, 54, 7.8, 192);
            maskRect(mg, 5, 6, 54, 7.8, 0, 125, 30, 235);
          }
          if (eg) {
            if (r() < 0.74) {
              lit(eg, r, 7, 26, 50, 26, 1, 0.9, 2);
              eg.fillStyle = 'rgba(0,0,0,0.8)'; eg.fillRect(23.2, 24.5, 2.0, 32); eg.fillRect(39.0, 24.5, 2.0, 32);
            }
            pierWash(eg, 0, 14, 4.5, 48, 0.16); pierWash(eg, 59.5, 14, 4.5, 48, 0.16);
          }
        } else if (type === 1) {
          // Arched paneled entry door + glazed fanlight
          g.fillStyle = '#f6f1e4'; arch(g, 18.5, 10.5, 27, 50.5);
          hArch(hg, 18.5, 10.5, 27, 50.5, 184); maskArch(mg, 18.5, 10.5, 27, 50.5, 0, 200, 0, 195);
          g.fillStyle = '#4e3726'; arch(g, 21.5, 13.5, 21, 47.5);
          hArch(hg, 21.5, 13.5, 21, 47.5, 86); maskArch(mg, 21.5, 13.5, 21, 47.5, 0, 145, 0, 215);
          g.fillStyle = 'rgba(0,0,0,0.38)'; g.fillRect(31.4, 22, 1.2, 39);
          g.fillStyle = 'rgba(255,255,255,0.12)';
          g.fillRect(24, 30, 6, 12); g.fillRect(34, 30, 6, 12); g.fillRect(24, 45, 6, 12); g.fillRect(34, 45, 6, 12);
          glassGrad(g, 25, 16, 14, 6, '#34444f', '#151c22');
          hRect(hg, 25, 16, 14, 6, 30); maskRect(mg, 25, 16, 14, 6, 255, 18, 25, 0);
          if (eg) { lit(eg, r, 25, 16, 14, 6, 0.55, 0.95); pierWash(eg, 6, 18, 12, 44, 0.14); pierWash(eg, 46, 18, 12, 44, 0.14); }
        } else {
          // Recessed ground-floor window with stone sill & wrought-iron grille
          g.fillStyle = '#f6f1e4'; g.fillRect(18.5, 14.5, 27, 35);
          hRect(hg, 18.5, 14.5, 27, 35, 178); maskRect(mg, 18.5, 14.5, 27, 35, 0, 200, 0, 195);
          g.fillStyle = '#181c20'; g.fillRect(21, 17, 22, 30);
          glassGrad(g, 22, 18.5, 20, 27.5, '#33424d', '#141a1f');
          hRect(hg, 21.5, 17.5, 21, 29, 26); maskRect(mg, 22, 18.5, 20, 27.5, 255, 18, 26, 0);
          for (let x = 23.5; x < 42; x += 3.2) grille(g, hg, mg, x, 18, 0.8, 28);
          grille(g, hg, mg, 22, 26, 20, 0.8); grille(g, hg, mg, 22, 38, 20, 0.8);
          g.fillStyle = '#f7f2e6'; g.fillRect(17, 48.5, 30, 3.0); g.fillStyle = 'rgba(0,0,0,0.28)'; g.fillRect(17, 51.5, 30, 1.8);
          hRect(hg, 17, 48.5, 30, 3.0, 232); maskRect(mg, 17, 48.5, 30, 3.0, 0, 196, 0, 220);
          lit(eg, r, 22, 18.5, 20, 27.5, 0.28, 0.9, 1);
          pierWash(eg, 3, 20, 14, 42, 0.12); pierWash(eg, 47, 20, 14, 42, 0.12);
        }
        return;
      }
      // Upper floor: subtle stringcourse, recessed window with moulded stone surround, shutters, sills & balconies
      const bal = BAL[fx];
      g.fillStyle = 'rgba(255,252,245,0.34)'; g.fillRect(0, 61.0, U, 3.0);
      g.fillStyle = 'rgba(0,0,0,0.22)'; g.fillRect(0, 0, U, 1.6);
      hRect(hg, 0, 61.0, U, 3.0, 170);
      const wx = 22.5, ww = 19, wy = bal ? 12.5 : 14.5, wh = bal ? 44.5 : 33.5, closed = r() < 0.14;
      // Moulded plaster/stone surround + projecting head lintel
      g.fillStyle = '#f8f3e8'; g.fillRect(wx - 2.8, wy - 3.0, ww + 5.6, wh + (bal ? 3.0 : 5.4));
      g.fillStyle = '#fcf8ef'; g.fillRect(wx - 4.4, wy - 5.2, ww + 8.8, 2.4);
      g.fillStyle = 'rgba(0,0,0,0.26)'; g.fillRect(wx - 4.4, wy - 2.8, ww + 8.8, 1.1);
      hRect(hg, wx - 2.8, wy - 3.0, ww + 5.6, wh + (bal ? 3.0 : 5.4), 178);
      hRect(hg, wx - 4.4, wy - 5.2, ww + 8.8, 2.4, 224);
      maskRect(mg, wx - 4.4, wy - 5.2, ww + 8.8, wh + (bal ? 5.2 : 7.6), 0, 198, 0, 200);
      // Dark window recess reveal shadow along top & left jambs
      g.fillStyle = '#12161b'; g.fillRect(wx - 0.6, wy - 0.6, ww + 1.2, wh + 1.2);
      glassGrad(g, wx + 0.5, wy + 1.0, ww - 1.0, wh - 1.5, '#283540', '#0e1419');
      hRect(hg, wx, wy, ww, wh, 22);
      if (r() < 0.45) {
        const cw = ww * (0.22 + r() * 0.24);
        const opacity = 0.30 + r() * 0.32;
        drape(g, r() < 0.5 ? wx + 0.5 : wx + ww - 0.5 - cw, wy + 1, cw, wh - 1.5, opacity);
      }
      if (!closed) {
        maskRect(mg, wx + 0.5, wy + 1.0, ww - 1.0, wh - 1.5, 255, 16, 26, 0);
      }
      // Crisp wooden window casement sash + crossbars (breaks up flat pane)
      g.fillStyle = '#f2ede2';
      g.fillRect(wx + ww / 2 - 0.7, wy, 1.4, wh);
      g.fillRect(wx, wy + wh * 0.30, ww, 1.1);
      if (bal) {
        g.fillRect(wx, wy + wh * 0.66, ww, 1.0);
        hRect(hg, wx, wy + wh * 0.66, ww, 1.0, 118);
        maskRect(mg, wx, wy + wh * 0.66, ww, 1.0, 0, 145, 0, 225);
      }
      hRect(hg, wx + ww / 2 - 0.7, wy, 1.4, wh, 118);
      hRect(hg, wx, wy + wh * 0.30, ww, 1.1, 118);
      maskRect(mg, wx + ww / 2 - 0.7, wy, 1.4, wh, 0, 145, 0, 225);
      maskRect(mg, wx, wy + wh * 0.30, ww, 1.1, 0, 145, 0, 225);
      if (closed) {
        louvre(g, hg, mg, wx, wy, ww / 2 - 0.3, wh, shut);
        louvre(g, hg, mg, wx + ww / 2 + 0.3, wy, ww / 2 - 0.3, wh, shut);
      } else {
        louvre(g, hg, mg, wx - 11.8, wy, 9.0, wh, shut);
        louvre(g, hg, mg, wx + ww + 2.8, wy, 9.0, wh, shut);
        g.fillStyle = 'rgba(0,0,0,0.18)'; g.fillRect(wx - 13.0, wy + 1, 1.2, wh); g.fillRect(wx + ww + 11.8, wy + 1, 1.2, wh);
      }
      if (!bal) {
        // Projecting stone sill + under-sill brackets & cast shadow
        g.fillStyle = '#faf5ea'; g.fillRect(wx - 5.0, wy + wh + 2.0, ww + 10.0, 2.8);
        g.fillStyle = 'rgba(0,0,0,0.28)'; g.fillRect(wx - 5.0, wy + wh + 4.8, ww + 10.0, 1.8);
        hRect(hg, wx - 5.0, wy + wh + 2.0, ww + 10.0, 2.8, 236);
        maskRect(mg, wx - 5.0, wy + wh + 2.0, ww + 10.0, 2.8, 0, 198, 0, 220);
      }
      if (r() < (bal ? 0.28 : 0.08)) {
        const ac = AWN[Math.floor(r() * AWN.length)];
        g.fillStyle = ac; g.beginPath(); g.moveTo(wx - 4, wy - 4.5); g.lineTo(wx + ww + 4, wy - 4.5); g.lineTo(wx + ww + 7, wy + 7); g.lineTo(wx - 7, wy + 7); g.closePath(); g.fill();
        g.fillStyle = 'rgba(255,252,244,0.34)'; for (let x = wx - 4; x < wx + ww + 3; x += 5.0) g.fillRect(x, wy - 4.5, 2.2, 11.5);
        g.fillStyle = 'rgba(0,0,0,0.32)'; g.fillRect(wx - 7, wy + 7, ww + 14, 2.4);
        hRect(hg, wx - 7, wy - 4.5, ww + 14, 11.5, 226);
        maskRect(mg, wx - 7, wy - 4.5, ww + 14, 11.5, 0, 215, 0, 235);
      }
      if (bal) {
        const x0 = BAL[(fx + 7) % 8] ? 0 : 4.5, x1 = BAL[(fx + 1) % 8] ? U : U - 4.5;
        // Wrought-iron balcony railing + flower boxes + thick projecting stone deck slab
        for (let x = x0 + 1; x < x1 - 0.5; x += 2.6) grille(g, hg, mg, x, 44.5, 0.85, 12.5);
        grille(g, hg, mg, x0, 50.0, x1 - x0, 0.7);
        g.fillRect(x0, 43.0, x1 - x0, 1.7);
        hRect(hg, x0, 43.0, x1 - x0, 1.8, 215);
        maskRect(mg, x0, 43.0, x1 - x0, 1.8, 0, 105, 185, 230);
        if (r() < 0.42) {
          for (let i = 0; i < 6; i++) {
            g.fillStyle = ['#467236', '#618f40', '#396230', '#bc4558', '#d6ae3a'][Math.floor(r() * 5)];
            g.beginPath(); g.arc(x0 + 5 + r() * (x1 - x0 - 10), 42.4 + r() * 1.5, 1.5 + r() * 1.4, 0, 6.3); g.fill();
          }
        }
        const bx = x0 - (x0 ? 1.5 : 0), bw = x1 - x0 + (x0 ? 1.5 : 0) + (x1 < U ? 1.5 : 0);
        g.fillStyle = '#f8f3e8'; g.fillRect(bx, 56.8, bw, 3.6);
        g.fillStyle = 'rgba(0,0,0,0.36)'; g.fillRect(bx, 60.4, bw, 2.8);
        hRect(hg, bx, 56.8, bw, 3.6, 244);
        maskRect(mg, bx, 56.8, bw, 3.6, 0, 198, 0, 220);
      }
      if (!closed) lit(eg, r, wx + 0.6, wy + 1.0, ww - 1.2, wh - 1.5, act, fw, 1);
    },
  },

  // ---------------------------------------------------------------- dressed stone old-town house (Baku, Castile, Monaco Old Town)
  stone: {
    base(g, hg, mg, S, r) {
      g.fillStyle = '#d9d0be'; g.fillRect(0, 0, S, S);
      hRect(hg, 0, 0, S, S, 134);
      maskRect(mg, 0, 0, S, S, 0, 232, 0, 0);
      for (let i = 0; i < 2400; i++) {
        const x = r() * S, y = r() * S, ww = (2 + r() * 9) * S / 512, hh = (1 + r() * 4) * S / 512;
        g.fillStyle = `rgba(${r() < 0.55 ? '58,46,28' : '255,248,232'},${0.018 + r() * 0.038})`;
        g.fillRect(x, y, ww, hh);
      }
    },
    cell(g, eg, hg, mg, fx, fy, r, st, act, fw) {
      const U = 64, gf = fy === 0, ja = gf ? 0.22 : 0.11, jw = gf ? 1.05 : 0.62;
      // Dressed ashlar masonry blocks with genuine height-mapped mortar channels
      for (let y = 0; y < U; y += 8) {
        const off = (y / 8) % 2 ? 8 : 0;
        for (let x = off - 16; x < U; x += 16) {
          const bv = r();
          if (bv < 0.65) {
            g.fillStyle = `rgba(${bv < 0.32 ? '255,248,230' : '64,48,28'},${0.03 + r() * 0.065})`;
            g.fillRect(x, y, 16, 8);
            hRect(hg, x + jw, y + jw, 16 - jw, 8 - jw, gf ? 156 + ((bv * 18) | 0) : 138 + ((bv * 12) | 0));
          }
          g.fillStyle = `rgba(52,40,24,${ja})`; g.fillRect(x, y, jw, 8);
          hRect(hg, x, y, jw, 8, gf ? 124 : 126);
        }
        g.fillStyle = `rgba(52,40,24,${ja})`; g.fillRect(0, y, U, jw);
        hRect(hg, 0, y, U, jw, gf ? 120 : 124);
        if (gf) { g.fillStyle = 'rgba(255,250,236,0.20)'; g.fillRect(0, y + jw, U, 1.0); }
      }
      if (gf) {
        g.fillStyle = 'rgba(65,55,40,0.36)'; g.fillRect(0, 56, U, 8);
        g.fillStyle = '#efe7d6'; g.fillRect(0, 0, U, 3.6); g.fillStyle = 'rgba(0,0,0,0.30)'; g.fillRect(0, 3.6, U, 1.8);
        hRect(hg, 0, 0, U, 3.6, 224); maskRect(mg, 0, 0, U, 3.6, 0, 210, 0, 195);
        g.fillStyle = '#ece4d0'; arch(g, 14.5, 9.5, 35, fx % 2 ? 45 : 54.5);
        hArch(hg, 14.5, 9.5, 35, fx % 2 ? 45 : 54.5, 192);
        maskArch(mg, 14.5, 9.5, 35, fx % 2 ? 45 : 54.5, 0, 212, 0, 185);
        if (fx % 2 === 0) {
          g.fillStyle = '#473221'; arch(g, 18, 13, 28, 51);
          hArch(hg, 18, 13, 28, 51, 80); maskArch(mg, 18, 13, 28, 51, 0, 152, 0, 215);
          g.fillStyle = 'rgba(0,0,0,0.40)'; g.fillRect(31.4, 14, 1.3, 50);
          g.fillStyle = 'rgba(255,255,255,0.09)';
          for (const [x, y] of [[21, 30], [34.5, 30], [21, 46], [34.5, 46]]) g.fillRect(x, y, 8.5, 12);
          g.fillStyle = '#181f24'; g.beginPath(); g.arc(32, 27, 11, Math.PI, 0); g.closePath(); g.fill();
          hRect(hg, 21, 16, 22, 11, 26); maskRect(mg, 22, 17, 20, 10, 255, 18, 25, 0);
          g.fillStyle = 'rgba(218,208,186,0.75)';
          for (let a = 0; a <= 4; a++) { const an = Math.PI + a * Math.PI / 4; g.save(); g.translate(32, 27); g.rotate(an); g.fillRect(0, -0.45, 11, 0.9); g.restore(); }
          if (eg) { pierWash(eg, 2, 16, 12, 46, 0.16); pierWash(eg, 50, 16, 12, 46, 0.16); }
        } else {
          g.fillStyle = '#1a2228'; arch(g, 18, 13, 28, 38);
          hArch(hg, 18, 13, 28, 38, 24); maskArch(mg, 18.5, 14, 27, 36.5, 255, 18, 25, 0);
          for (let x = 20; x < 45; x += 3.4) {
            const top = 27 - Math.sqrt(196 - (x - 32) ** 2);
            grille(g, hg, mg, x, top, 0.85, 51 - top);
          }
          grille(g, hg, mg, 18, 27, 28, 0.85); grille(g, hg, mg, 18, 39, 28, 0.85);
          g.fillStyle = '#efe7d6'; g.fillRect(12.5, 51, 39, 3.2); g.fillStyle = 'rgba(0,0,0,0.28)'; g.fillRect(12.5, 54.2, 39, 1.8);
          hRect(hg, 12.5, 51, 39, 3.2, 232); maskRect(mg, 12.5, 51, 39, 3.2, 0, 210, 0, 210);
          lit(eg, r, 18.5, 20, 27, 30, 0.36, 0.92, 1);
          pierWash(eg, 2, 18, 12, 44, 0.14); pierWash(eg, 50, 18, 12, 44, 0.14);
        }
        return;
      }
      // Corner stone quoin pilaster strip every 4th bay
      if (fx % 4 === 0) {
        g.fillStyle = 'rgba(255,250,236,0.34)'; g.fillRect(0, 0, 5.8, U);
        g.fillStyle = 'rgba(0,0,0,0.20)'; g.fillRect(5.8, 0, 1.4, U);
        hRect(hg, 0, 0, 5.8, U, 178);
      }
      // Projecting floor-line stone belt course
      g.fillStyle = '#eee6d4'; g.fillRect(0, 59.2, U, 4.8);
      g.fillStyle = 'rgba(0,0,0,0.28)'; g.fillRect(0, 0, U, 2.2);
      hRect(hg, 0, 59.2, U, 4.8, 224); maskRect(mg, 0, 59.2, U, 4.8, 0, 210, 0, 190);
      const wx = 21.5, ww = 21, wy = 14.5, wh = 35.5, arched = fy % 4 === 1;
      g.fillStyle = '#efe8d6';
      if (arched) {
        arch(g, wx - 3.8, wy - 3.8, ww + 7.6, wh + 5.4);
        hArch(hg, wx - 3.8, wy - 3.8, ww + 7.6, wh + 5.4, 196);
        maskArch(mg, wx - 3.8, wy - 3.8, ww + 7.6, wh + 5.4, 0, 208, 0, 195);
      } else {
        g.fillRect(wx - 3.8, wy - 3.8, ww + 7.6, wh + 5.4);
        hRect(hg, wx - 3.8, wy - 3.8, ww + 7.6, wh + 5.4, 194);
        maskRect(mg, wx - 3.8, wy - 3.8, ww + 7.6, wh + 5.4, 0, 208, 0, 195);
        if (fy % 2 === 0) {
          g.beginPath(); g.moveTo(wx - 7.5, wy - 4.0); g.lineTo(wx + ww / 2, wy - 12.2); g.lineTo(wx + ww + 7.5, wy - 4.0); g.closePath(); g.fill();
          hRect(hg, wx - 7, wy - 10, ww + 14, 6.2, 232);
        } else {
          g.fillRect(wx - 7.5, wy - 7.8, ww + 15, 3.8);
          hRect(hg, wx - 7.5, wy - 7.8, ww + 15, 3.8, 234);
        }
        g.fillStyle = 'rgba(0,0,0,0.32)'; g.fillRect(wx - 7.5, wy - 4.0, ww + 15, 1.8);
      }
      // Deep recessed opening + glass pane
      g.fillStyle = '#181e24';
      if (arched) {
        arch(g, wx, wy, ww, wh);
        hArch(hg, wx, wy, ww, wh, 20);
        maskArch(mg, wx + 0.6, wy + 1.0, ww - 1.2, wh - 1.6, 255, 16, 28, 0);
      } else {
        g.fillRect(wx - 0.6, wy - 0.6, ww + 1.2, wh + 1.2);
        glassGrad(g, wx + 0.6, wy + 1.0, ww - 1.2, wh - 1.6, '#394752', '#141a20');
        hRect(hg, wx, wy, ww, wh, 20);
        maskRect(mg, wx + 0.6, wy + 1.0, ww - 1.2, wh - 1.6, 255, 16, 28, 0);
      }
      if (r() < 0.38) {
        const opacity = 0.26 + r() * 0.30;
        drape(g, wx + 0.6, wy + (arched ? 10 : 1), ww * (0.28 + r() * 0.2), wh - (arched ? 10.6 : 1.6), opacity);
      }
      g.fillStyle = '#ece5d4';
      g.fillRect(wx + ww / 2 - 0.65, wy, 1.3, wh);
      g.fillRect(wx, wy + wh * 0.34, ww, 1.0);
      g.fillRect(wx, wy + wh * 0.67, ww, 1.0);
      hRect(hg, wx + ww / 2 - 0.65, wy, 1.3, wh, 120);
      hRect(hg, wx, wy + wh * 0.34, ww, 1.0, 120);
      hRect(hg, wx, wy + wh * 0.67, ww, 1.0, 120);
      maskRect(mg, wx + ww / 2 - 0.65, wy, 1.3, wh, 0, 155, 0, 220);
      maskRect(mg, wx, wy + wh * 0.34, ww, 1.0, 0, 155, 0, 220);
      maskRect(mg, wx, wy + wh * 0.67, ww, 1.0, 0, 155, 0, 220);
      // Stone window sill on corbel brackets
      g.fillStyle = '#f2ead9'; g.fillRect(wx - 5.8, wy + wh + 1.4, ww + 11.6, 3.2);
      g.fillStyle = 'rgba(0,0,0,0.30)'; g.fillRect(wx - 5.8, wy + wh + 4.6, ww + 11.6, 1.8);
      hRect(hg, wx - 5.8, wy + wh + 1.4, ww + 11.6, 3.2, 238);
      maskRect(mg, wx - 5.8, wy + wh + 1.4, ww + 11.6, 3.2, 0, 206, 0, 220);
      if (arched || r() < 0.24) {
        for (let x = wx - 5; x < wx + ww + 5.5; x += 2.5) grille(g, hg, mg, x, wy + wh - 11, 0.75, 12);
        grille(g, hg, mg, wx - 6, wy + wh - 12, ww + 12, 1.4);
        grille(g, hg, mg, wx - 6, wy + wh - 5, ww + 12, 0.7);
      }
      lit(eg, r, wx + 0.6, wy + (arched ? 8 : 1), ww - 1.2, wh - (arched ? 8.6 : 1.6), act, fw, 1);
    },
  },

  // ---------------------------------------------------------------- banded luxury hotel / casino-resort / apartment tower
  hotel: {
    base(g, hg, mg, S, r) {
      g.fillStyle = '#ece8df'; g.fillRect(0, 0, S, S);
      hRect(hg, 0, 0, S, S, 134);
      maskRect(mg, 0, 0, S, S, 0, 188, 0, 0);
      for (let i = 0; i < 1000; i++) {
        g.fillStyle = `rgba(${r() < 0.58 ? '45,42,38' : '255,252,246'},${0.012 + r() * 0.025})`;
        g.fillRect(r() * S, r() * S, (3 + r() * 14) * S / 512, (1 + r() * 3) * S / 512);
      }
    },
    cell(g, eg, hg, mg, fx, fy, r, st, act, fw) {
      const U = 64;
      if (fy === 0) {
        // Grand glazed hotel lobby / retail arcade with recessed warm interior & structural stone piers
        glassGrad(g, 0, 12, U, 48, '#2b3946', '#10161c');
        hRect(hg, 0, 12, U, 48, 28);
        maskRect(mg, 0, 12, U, 48, 255, 16, 32, 0);
        g.fillStyle = 'rgba(255,214,150,0.22)'; g.fillRect(0, 26, U, 34);
        // Dark anodized mullions & transom
        g.fillStyle = '#32363c';
        for (let x = 0; x <= U; x += 16) {
          g.fillRect(x - 1.2, 12, 2.4, 48);
          hRect(hg, x - 1.2, 12, 2.4, 48, 178);
          maskRect(mg, x - 1.2, 12, 2.4, 48, 0, 92, 185, 225);
        }
        g.fillRect(0, 29.5, U, 1.8);
        hRect(hg, 0, 29.5, U, 1.8, 174); maskRect(mg, 0, 29.5, U, 1.8, 0, 92, 185, 225);
        // Heavy dark bronze/charcoal fascia entablature & warm gold architectural trim line
        g.fillStyle = '#2d3036'; g.fillRect(0, 0, U, 12.2);
        g.fillStyle = '#e4cfa2'; g.fillRect(0, 10.4, U, 1.8);
        g.fillStyle = 'rgba(0,0,0,0.38)'; g.fillRect(0, 12.2, U, 2.8);
        hRect(hg, 0, 0, U, 12.2, 226); maskRect(mg, 0, 0, U, 12.2, 0, 105, 120, 225);
        // Stone plinth curb
        g.fillStyle = '#7f7b74'; g.fillRect(0, 59.5, U, 4.5);
        hRect(hg, 0, 59.5, U, 4.5, 195); maskRect(mg, 0, 59.5, U, 4.5, 0, 210, 0, 190);
        if (!HB[fx]) {
          // Solid structural limestone column bay at lobby level
          g.fillStyle = '#e8e2d6'; g.fillRect(2, 12.2, U - 4, 47.5);
          g.fillStyle = 'rgba(0,0,0,0.16)'; g.fillRect(2, 12.2, 2.5, 47.5); g.fillRect(U - 4.5, 12.2, 2.5, 47.5);
          hRect(hg, 2, 12.2, U - 4, 47.5, 212);
          maskRect(mg, 2, 12.2, U - 4, 47.5, 0, 196, 0, 120);
        }
        if (eg) {
          if (!HB[fx]) {
            pierWash(eg, 4, 14, U - 8, 46, 0.24);
          } else {
            const bayLit = r() < 0.74;
            if (bayLit) {
              lit(eg, r, 5, 16, U - 10, 40, 1, 0.88, 2);
              eg.fillStyle = 'rgba(0,0,0,0.82)'; eg.fillRect(0, 29.2, U, 2.2);
              eg.fillStyle = WARM(0.65); for (let lx = 11; lx < U - 10; lx += 16) eg.fillRect(lx, 13.5, 4, 1.6);
            } else {
              lit(eg, r, 6, 22, U - 12, 32, 0.35, 0.8, 2);
              eg.fillStyle = 'rgba(0,0,0,0.55)'; eg.fillRect(5, 15, U - 10, 42);
            }
            eg.fillStyle = '#000'; eg.fillRect(0, 0, 4.5, U); eg.fillRect(U - 4.5, 0, 4.5, U); eg.fillRect(0, 0, U, 12.5); eg.fillRect(0, 58, U, 6);
            pierWash(eg, 0, 16, 4.5, 44, 0.16); pierWash(eg, U - 4.5, 16, 4.5, 44, 0.16);
          }
        }
        return;
      }
      // Upper floor: deep architectural precast slab bands + crisp recessed glazing + glass balcony rails
      g.fillStyle = 'rgba(0,0,0,0.20)'; g.fillRect(0, 0, U, 1.8);
      const b = 0.82 + r() * 0.36;
      const top = `rgb(${84 * b | 0},${106 * b | 0},${128 * b | 0})`, bot = `rgb(${30 * b | 0},${42 * b | 0},${54 * b | 0})`;
      if (!HB[fx]) {
        // Architectural solid stone/precast pier bay with chamfered panel joints & recessed slot window
        g.fillStyle = 'rgba(255,253,248,0.28)'; g.fillRect(0, 0, U, U);
        g.fillStyle = 'rgba(0,0,0,0.16)'; g.fillRect(0, 0, 1.8, U); g.fillRect(U - 1.8, 0, 1.8, U); g.fillRect(0, 31.4, U, 1.0);
        hRect(hg, 2, 0, U - 4, U, 186); hRect(hg, 0, 31.4, U, 1.0, 122);
        maskRect(mg, 0, 0, U, U, 0, 198, 0, 60);
        g.fillStyle = '#181c20'; g.fillRect(23.5, 10.5, 17, 45);
        glassGrad(g, 24.8, 12, 14.4, 42.5, top, bot);
        hRect(hg, 24, 11, 16, 44, 24); maskRect(mg, 24.8, 12, 14.4, 42.5, 255, 16, 30, 0);
        lit(eg, r, 24.8, 12, 14.4, 42.5, act * 0.72, fw);
        return;
      }
      // Recessed glazed suite bay
      g.fillStyle = '#181c20'; g.fillRect(1.5, 11.5, 61, 46);
      glassGrad(g, 2.5, 13, 59, 43.5, top, bot);
      hRect(hg, 2, 12, 60, 44.5, 24);
      maskRect(mg, 2.5, 13, 59, 27, 255, 16, 32, 0);
      if (r() < 0.45) {
        const cw = 8 + r() * 14;
        const opacity = 0.32 + r() * 0.28;
        drape(g, r() < 0.5 ? 2.5 : 61.5 - cw, 13, cw, 43.5, opacity);
      }
      // Crisp vertical sliding-door mullion
      g.fillStyle = '#d4d8dc'; g.fillRect(31.0, 13, 2.0, 44);
      hRect(hg, 31.0, 13, 2.0, 44, 126); maskRect(mg, 31.0, 13, 2.0, 44, 0, 96, 180, 225);
      // Deep shadow under projecting slab above
      g.fillStyle = 'rgba(0,0,0,0.34)'; g.fillRect(2, 12.2, 60, 2.6);
      const joinL = HB[(fx + 7) % 8], joinR = HB[(fx + 1) % 8];
      // Frosted tinted glass balustrade rail + stainless cap rail + thick projecting slab fascia
      g.fillStyle = 'rgba(182,208,220,0.48)'; g.fillRect(0, 40.5, U, 16);
      g.fillStyle = 'rgba(255,255,255,0.22)'; g.fillRect(0, 40.5, U, 4.2);
      hRect(hg, 0, 40.5, U, 16, 152);
      // Balustrade is glossy frosted rail (R=0 so zero night interior glow ever leaks onto balconies, smooth G=52 roughness)
      maskRect(mg, 0, 40.5, U, 16, 0, 52, 58, 175);
      g.fillStyle = '#e8ecee'; g.fillRect(0, 39.2, U, 1.8);
      hRect(hg, 0, 39.2, U, 1.8, 212); maskRect(mg, 0, 39.2, U, 1.8, 0, 72, 210, 235);
      // Thick projecting slab edge + under-slab shadow band
      g.fillStyle = '#f5f2ea'; g.fillRect(0, 56.2, U, 4.4);
      g.fillStyle = 'rgba(0,0,0,0.38)'; g.fillRect(0, 60.6, U, 3.0);
      hRect(hg, 0, 56.2, U, 4.4, 242); maskRect(mg, 0, 56.2, U, 4.4, 0, 186, 0, 180);
      // Vertical divider fins between balcony suites
      g.fillStyle = '#eae6dd';
      if (!joinL) { g.fillRect(0, 12, 2.6, 48); hRect(hg, 0, 12, 2.6, 48, 198); maskRect(mg, 0, 12, 2.6, 48, 0, 188, 0, 175); }
      if (!joinR) { g.fillRect(U - 2.6, 12, 2.6, 48); hRect(hg, U - 2.6, 12, 2.6, 48, 198); maskRect(mg, U - 2.6, 12, 2.6, 48, 0, 188, 0, 175); }
      if (joinL) { g.fillStyle = 'rgba(235,235,232,0.82)'; g.fillRect(-0.7, 12, 1.4, 44.5); }
      lit(eg, r, 2.5, 14.5, 59, 25.5, act * 0.55, fw, 1);
    },
  },

  // ---------------------------------------------------------------- curtain-wall glass tower (Gulf, Singapore, Baku modern, Las Vegas)
  glass: {
    base(g, hg, mg, S) {
      g.fillStyle = '#384654'; g.fillRect(0, 0, S, S);
      hRect(hg, 0, 0, S, S, 72);
      maskRect(mg, 0, 0, S, S, 0, 94, 138, 140);
    },
    cell(g, eg, hg, mg, fx, fy, r, st, act, fw) {
      const U = 32;
      if (fy === 0) {
        // Double-height glazed lobby with dark structural aluminum piers & steel canopy frieze
        glassGrad(g, 0, 6, U, 24, '#243442', '#0d141a');
        hRect(hg, 0, 6, U, 24, 34); maskRect(mg, 0, 6, U, 24, 255, 14, 36, 0);
        g.fillStyle = 'rgba(255,220,168,0.16)'; g.fillRect(0, 14, U, 16);
        g.fillStyle = '#525b64'; g.fillRect(0, 2.0, U, 4.0);
        g.fillStyle = 'rgba(0,0,0,0.48)'; g.fillRect(0, 6.0, U, 1.8);
        hRect(hg, 0, 2.0, U, 4.0, 218); maskRect(mg, 0, 2.0, U, 4.0, 0, 88, 195, 225);
        g.fillStyle = '#48525c';
        for (const x of [0, U - 1]) {
          g.fillRect(x, 6, 1, 24);
          hRect(hg, x, 6, 1, 24, 200); maskRect(mg, x, 6, 1, 24, 0, 84, 205, 225);
        }
        g.fillStyle = '#3c4248'; g.fillRect(0, 29.8, U, 2.2);
        hRect(hg, 0, 29.8, U, 2.2, 180); maskRect(mg, 0, 29.8, U, 2.2, 0, 175, 40, 200);
        if (eg) {
          if (fx % 4 === 0) {
            pierWash(eg, 1, 7, U - 2, 23, 0.18);
          } else if (r() < 0.72) {
            lit(eg, r, 2.5, 8, U - 5, 20.5, 1, 0.72, 1);
            eg.fillStyle = 'rgba(0,0,0,0.82)'; eg.fillRect(0, 16.5, U, 1.4);
          }
          eg.fillStyle = '#000'; eg.fillRect(0, 0, 2.2, U); eg.fillRect(U - 2.2, 0, 2.2, U); eg.fillRect(0, 0, U, 6.8); eg.fillRect(0, 29.5, U, 2.5);
        }
        return;
      }
      // Deep architectural curtain-wall glazing with sleek anodized gunmetal/charcoal mullions & shadow-box spandrels
      const wave = 0.5 + 0.5 * Math.sin(fy / st.rows * 6.2832 + 1.3) * Math.sin(fx / st.cols * 12.566 + fy * 0.4);
      const b = (0.86 + 0.22 * wave) * (0.91 + r() * 0.18);
      // Deep architectural vision glass (upper 72% of floor height — Fresnel reflection carries sky sheen in shader)
      glassGrad(
        g, 0, 0, U, 23.0,
        `rgb(${Math.min(255, 96 * b) | 0},${Math.min(255, 118 * b) | 0},${Math.min(255, 138 * b) | 0})`,
        `rgb(${44 * b | 0},${58 * b | 0},${72 * b | 0})`,
      );
      hRect(hg, 1.2, 0.8, U - 2.4, 21.8, 52);
      maskRect(mg, 1.2, 0.8, U - 2.4, 21.8, 255, 22 + 44 * (b - 0.75), 0, 0);
      // Recessed dark satin metallic shadow-box spandrel panel (lower 28% = floor slab edge, matte-satin charcoal-slate)
      g.fillStyle = `rgb(${36 * b | 0},${44 * b | 0},${54 * b | 0})`;
      g.fillRect(0, 23.0, U, 9.0);
      g.fillStyle = 'rgba(170,186,202,0.18)'; g.fillRect(0, 23.2, U, 0.9);
      g.fillStyle = 'rgba(0,0,0,0.34)'; g.fillRect(0, 24.1, U, 1.2);
      hRect(hg, 0, 23.0, U, 9.0, 128);
      maskRect(mg, 0, 23.0, U, 9.0, 0, 118, 138, 110);
      // Occasional subtle interior solar shade (neutral mid-grey, never chalky white)
      if (r() < 0.30) {
        const bh = 3.5 + r() * 10.5;
        g.fillStyle = `rgba(176,179,178,${0.36 + r() * 0.27})`;
        g.fillRect(1.2, 0.8, U - 2.4, bh);
        g.fillStyle = 'rgba(36,45,54,0.34)';
        for (let y = 2; y < bh; y += 2.2) g.fillRect(1.2, y, U - 2.4, 0.7);
        g.fillRect(1.2, bh + 0.8, U - 2.4, 1.0);
      }
      // Each cell is clipped. Paint the two halves of each mullion from its
      // adjoining panes, including the return across the atlas repeat seam.
      for (let side = 0; side < 2; side++) {
        const heavy = (fx + side) % 4 === 0, half = heavy ? 1.0 : 0.6, x = side ? U - half : 0;
        g.fillStyle = side ? '#596574' : '#33404c';
        g.fillRect(x, 0, half, U);
        hRect(hg, x, 0, half, U, heavy ? 232 : 186);
        maskRect(mg, x, 0, half, U, 0, 74, 218, 195);
        if (heavy && side) {
          g.fillStyle = 'rgba(164,176,188,0.44)'; g.fillRect(x, 0, 0.55, U);
        }
        g.fillStyle = 'rgba(12,16,22,0.52)'; g.fillRect(side ? x - 0.65 : half, 0, 0.65, U);
      }
      // Subtle dark anodized horizontal transom bars
      g.fillStyle = 'rgba(72,82,94,0.82)';
      g.fillRect(0, 22.4, U, 1.1); g.fillRect(0, 31.0, U, 1.0);
      hRect(hg, 0, 22.4, U, 1.1, 186); hRect(hg, 0, 31.0, U, 1.0, 178);
      maskRect(mg, 0, 22.4, U, 1.1, 0, 82, 205, 190);
      maskRect(mg, 0, 31.0, U, 1.0, 0, 82, 205, 190);
      if (eg) {
        lit(eg, r, 1.5, 1.2, U - 3.0, 20.4, act * 0.45, fw, 1);
      }
    },
  },
};

// Convert height canvas (0..255) into a seamless tangent-space normalMap CanvasTexture via Sobel gradients.
function heightToNormalTex(hc, strength, aniso) {
  const S = hc.width;
  const src = hc.getContext('2d').getImageData(0, 0, S, S).data;
  const out = canvas(S), og = out.getContext('2d'), img = og.createImageData(S, S), dst = img.data;
  const hAt = (x, y) => src[(((y + S) % S) * S + ((x + S) % S)) * 4] / 255;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const tl = hAt(x - 1, y - 1), tc = hAt(x, y - 1), tr = hAt(x + 1, y - 1);
      const ml = hAt(x - 1, y),                          mr = hAt(x + 1, y);
      const bl = hAt(x - 1, y + 1), bc = hAt(x, y + 1), br = hAt(x + 1, y + 1);
      const dx = (tr + 2 * mr + br - (tl + 2 * ml + bl)) * strength;
      const dy = (bl + 2 * bc + br - (tl + 2 * tc + tr)) * strength;
      // Tangent-space normal (Three.js flipY=true -> +Y is up on wall, -dy matches canvas-down -> uv-up)
      const nx = -dx, ny = dy, nz = 1.0;
      const inv = 1 / Math.hypot(nx, ny, nz);
      const p = (y * S + x) * 4;
      dst[p]     = Math.max(0, Math.min(255, Math.round((nx * inv * 0.5 + 0.5) * 255)));
      dst[p + 1] = Math.max(0, Math.min(255, Math.round((ny * inv * 0.5 + 0.5) * 255)));
      dst[p + 2] = Math.max(0, Math.min(255, Math.round((nz * inv * 0.5 + 0.5) * 255)));
      dst[p + 3] = 255;
    }
  }
  og.putImageData(img, 0, 0);
  return toTex(out, { srgb: false, aniso });
}

// Pack opaque RGB mask canvas + opaque Trim canvas into a bit-exact RGBA DataTexture (v=0 at canvas bottom, matching CanvasTexture).
function packMaskDataTex(mc, tc, aniso) {
  const S = mc.width;
  const cd = mc.getContext('2d').getImageData(0, 0, S, S).data;
  const ad = tc.getContext('2d').getImageData(0, 0, S, S).data;
  const out = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) {
    const src = (S - 1 - y) * S * 4, dst = y * S * 4;
    for (let x = 0; x < S * 4; x += 4) {
      out[dst + x]     = cd[src + x];
      out[dst + x + 1] = cd[src + x + 1];
      out[dst + x + 2] = cd[src + x + 2];
      out[dst + x + 3] = ad[src + x];
    }
  }
  const t = new THREE.DataTexture(out, S, S, THREE.RGBAFormat);
  t.colorSpace = THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = aniso;
  t.needsUpdate = true;
  return t;
}

// { map, emissive } for one style. Also stores metadata on map.userData for enhanceFacadeMaterials().
export function facadeTextures(style, { size = 512, aniso = 4, night = false, seed = 7, buildMaps = false, buildNormals = buildMaps } = {}) {
  const st = STYLE[style], D = DRAW[style], S = size, cw = S / st.cols, ch = S / st.rows, k = cw / st.unit;
  const cellSeed = seed * 31 + style.length * 977 + 3;
  const c = canvas(S), g = c.getContext('2d'), r = mulberry(cellSeed);
  let em = null, eg = null;
  if (night) { em = canvas(S); eg = em.getContext('2d'); eg.fillStyle = '#000'; eg.fillRect(0, 0, S, S); }
  let hc = null, hg = null, mc = null, tc = null, mg = null;
  if (buildMaps) {
    if (buildNormals) { hc = canvas(S); hg = hc.getContext('2d'); }
    mc = canvas(S); tc = canvas(S);
    mg = { rgb: mc.getContext('2d'), trim: tc.getContext('2d') };
  }
  D.base(g, hg, mg, S, r);
  const baseWarm = style === 'glass' ? 0.56 : style === 'hotel' ? 0.84 : 0.9;
  for (let fy = 0; fy < st.rows; fy++) {
    let act = 0;
    if (night) {
      if (style === 'glass') {
        act = (fy === 7 || fy === 13) ? 0.03 : (r() < 0.22 ? 0.42 + r() * 0.36 : r() < 0.56 ? 0.14 + r() * 0.18 : 0.02 + r() * 0.06);
      } else if (style === 'hotel') {
        act = r() < 0.24 ? 0.52 + r() * 0.28 : r() < 0.62 ? 0.22 + r() * 0.22 : 0.06 + r() * 0.09;
      } else {
        act = r() < 0.25 ? 0.38 + r() * 0.24 : r() < 0.65 ? 0.16 + r() * 0.16 : 0.04 + r() * 0.08;
      }
    }
    const fw = Math.max(0.18, Math.min(0.96, baseWarm + (r() - 0.5) * 0.34));
    for (let fx = 0; fx < st.cols; fx++) {
      const ctxs = [g, eg, hg, mg && mg.rgb, mg && mg.trim];
      for (const q of ctxs) {
        if (!q) continue;
        q.save();
        q.translate(fx * cw, S - (fy + 1) * ch);
        q.scale(k, k);
        q.beginPath();
        q.rect(0, 0, st.unit, st.unit);
        q.clip();
      }
      // Window layout must match when a separate pass bakes masks without the night lights.
      D.cell(g, eg, hg, mg, fx, fy, mulberry(cellSeed + 1 + fy * st.cols + fx), st, act, fw);
      for (const q of ctxs) if (q) q.restore();
    }
  }
  const map = toTex(c, { aniso });
  map.userData = { style, size: S, aniso, night, seed };
  const out = { map, emissive: em ? toTex(em, { aniso }) : null };
  if (hc) {
    const nStr = style === 'stone' ? 1.85 : style === 'stucco' ? 1.55 : style === 'hotel' ? 1.45 : 1.15;
    out.normalMap = heightToNormalTex(hc, nStr, aniso);
  }
  if (buildMaps) out.maskMap = packMaskDataTex(mc, tc, aniso);
  return out;
}

// The map chunk has already decoded the glass gradient, blinds and fabric to
// linear light. Keep that layer behind reflections on both shader paths.
const GLAZING = /* glsl */ `
  vec3 glassBaseTint = mix( vec3( 0.022, 0.035, 0.050 ), rawCol * 0.10, uFacStyleId > 2.5 ? 0.55 : 0.20 );
  glassBaseTint = mix( glassBaseTint, diffuseColor.rgb, uFacStyleId > 2.5 ? 0.23 : 0.34 );
  // One coating per building, not a different tint at each atlas repeat.
  float coatingMix = fract( dot( facBldKey, vec2(0.375, 0.21875) ) );
  vec3 facCoating = mix( vec3(0.82, 1.01, 1.07), vec3(1.12, 1.00, 0.82), coatingMix );
`;

const GLSL_FACADE_HELPERS = /* glsl */ `
uniform sampler2D tFacMask;
uniform vec2 uFacGrid;
uniform float uFacFloorH;
uniform float uFacStyleId;   // 0=stucco, 1=stone, 2=hotel, 3=glass
uniform float uFacNight;     // 0=day, 1=night
uniform float uFacDusk;      // 0..1 dusk warm-up
uniform float uFacDayLift;   // >1 when daylight override renders natively night-darkened building vertex colors
uniform float uFacHasBakeEm; // 1 if emissiveMap is active from native night bake
varying vec3 vFacWPos;
varying vec3 vFacWNrm;
varying vec2 vFacUv;
varying vec3 vFacCol;

float facHash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
vec2 facHash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

// Ray-traced 3D parallax room interior + recessed reveal jambs + suite-coherent multi-Kelvin night lighting.
void evalFacadeInterior(
  vec2 cellF, vec2 cellCoord, vec2 bldKey, float faceSeed, vec3 vt, float styleId, float nightAmt, float gridY,
  out vec3 roomDayCol, out vec3 roomEmisNear, out vec3 roomEmisFar, out float revealShade, out float isMech
) {
  // Match the opening rather than stretching a room across a whole bay.
  // A street shop is much wider than an upstairs sash; every fourth hotel
  // bay is a narrow slot window rather than a suite behind a balustrade.
  vec2 wMin = vec2(0.345, 0.22), wMax = vec2(0.655, 0.765);
  if (gridY < 1.0) {
    if (styleId > 1.5) {
      wMin = vec2(0.02, 0.07); wMax = vec2(0.98, 0.81);
    } else if (styleId < 0.5 && mod(cellCoord.x, 2.0) < 0.5) {
      wMin = vec2(0.11, 0.125); wMax = vec2(0.89, 0.74);
    }
  } else if (styleId > 2.5) {
    wMin = vec2(0.038, 0.30); wMax = vec2(0.962, 0.975);
  } else if (styleId > 1.5) {
    bool slotBay = mod(cellCoord.x, 4.0) > 2.5;
    wMin = slotBay ? vec2(0.388, 0.15) : vec2(0.04, 0.39);
    wMax = slotBay ? vec2(0.612, 0.81) : vec2(0.96, 0.797);
  } else if (styleId < 0.5) {
    wMin = vec2(0.36, 0.12); wMax = vec2(0.64, 0.79);
  }
  vec2 wuv = clamp((cellF - wMin) / (wMax - wMin), 0.0, 1.0);

  // 1. Recessed masonry reveal thickness for stucco/stone/hotel (windows visibly sink INTO wall at oblique angles)
  vec2 revDepth = styleId > 2.5 ? vec2(0.027, 0.022) : (styleId > 1.5 || gridY < 1.0 ? vec2(0.055, 0.09) : vec2(0.16, 0.09));
  vec2 revStep = -(vt.xy / max(vt.z, 0.16)) * revDepth;
  vec2 revHit = wuv + revStep;
  vec2 jamb = min(revHit, 1.0 - revHit);
  float inOpen = smoothstep(-0.012, 0.052, min(jamb.x, jamb.y));
  revealShade = mix(0.38, 1.0, inOpen);

  vec2 cellId = cellCoord + bldKey * 7.0 + vec2(faceSeed * 3.0, 0.0);
  float floorIdx = cellCoord.y;

  // 2. Building-level architectural personality + dark mechanical/refuge floors every 11-14 storeys wrapping continuously 360 deg around glass towers
  float bldPersonality = facHash12(bldKey + vec2(4.1, 13.7));
  float mechOffset = floor(facHash12(bldKey + vec2(19.3, 2.9)) * 7.0);
  float mechPeriod = 11.0 + floor(facHash12(bldKey + vec2(8.7, 27.1)) * 4.0);
  isMech = step(2.5, styleId) * step(1.0, gridY) * step(4.5, floorIdx) * step(mod(floorIdx + mechOffset, mechPeriod), 0.5);

  // 3. Contiguous tenant suite / office wing grouping (eliminates random pixel confetti AND uniform horizontal stripes)
  float flHash = facHash12(vec2(floorIdx, bldKey.x * 1.37 + bldKey.y * 0.73));
  float suiteW = styleId > 2.5 ? (3.0 + floor(flHash * 4.0)) : (styleId > 1.5 ? (2.0 + step(0.55, flHash)) : (1.0 + step(0.68, flHash)));
  float suiteIdx = floor(cellCoord.x / suiteW);
  vec2 suiteId = vec2(suiteIdx + bldKey.x * 3.1 + faceSeed * 5.7, floorIdx + bldKey.y * 5.3);
  float sLitR = facHash12(suiteId + vec2(11.3, 23.9));
  float sKelR = facHash12(suiteId + vec2(37.7, 5.1));
  float sBriR = facHash12(suiteId + vec2(17.9, 41.3));

  // Randomized roller blind / curtain drop per unique (building + window) cell
  float r1 = facHash12(cellId + vec2(1.7, 9.3));
  float r2 = facHash12(cellId + vec2(14.3, 3.1));
  float r3 = facHash12(cellId + vec2(7.9, 21.5));
  float blindDrop = r1 > 0.58 ? (0.16 + 0.48 * r2) : 0.0;
  float sideCurtain = (styleId < 2.5 && r1 < 0.36) ? (0.18 + 0.20 * r2) : 0.0;
  float inTopBlind = smoothstep(1.0 - blindDrop - 0.03, 1.0 - blindDrop + 0.02, wuv.y) * step(0.01, blindDrop);
  float inSideCurt = (1.0 - smoothstep(sideCurtain - 0.02, sideCurtain + 0.03, min(wuv.x, 1.0 - wuv.x))) * step(0.01, sideCurtain);
  float blindMask = max(inTopBlind, inSideCurt);

  // 4. 3D Parallax Room Box intersection (depth = 0.82 room widths)
  vec2 p = clamp(revHit, 0.02, 0.98);
  vec2 par = -(vt.xy / max(vt.z, 0.14)) * 0.82;
  float tx = par.x > 0.0 ? (1.0 - p.x) / max(par.x, 1e-4) : (par.x < 0.0 ? -p.x / min(par.x, -1e-4) : 99.0);
  float ty = par.y > 0.0 ? (1.0 - p.y) / max(par.y, 1e-4) : (par.y < 0.0 ? -p.y / min(par.y, -1e-4) : 99.0);
  float tHit = min(1.0, min(tx, ty));
  vec2 hit = clamp(p + par * tHit, 0.0, 1.0);

  vec3 wallCol = mix(vec3(0.36, 0.32, 0.27), vec3(0.24, 0.27, 0.31), r3);
  vec3 ceilCol = vec3(0.50, 0.48, 0.44);
  vec3 floorCol = vec3(0.11, 0.10, 0.09);

  // Suite-coherent Kelvin lamp temperature palette (2700K amber / 3400K warm / 4400K neutral / 5600K cool office)
  float coolShift = styleId > 2.5 ? 0.34 : (styleId > 1.5 ? 0.08 : 0.02);
  float kMix = clamp(sKelR + coolShift * (bldPersonality - 0.35), 0.0, 1.0);
  vec3 lampWarm = mix(vec3(1.00, 0.72, 0.40), vec3(1.00, 0.86, 0.65), smoothstep(0.0, 0.55, kMix));
  vec3 lampCool = mix(vec3(0.94, 0.96, 1.00), vec3(0.74, 0.87, 1.00), smoothstep(0.55, 1.0, kMix));
  vec3 lampTint = mix(lampWarm, lampCool, smoothstep(0.46, 0.66, kMix));
  // Subtle monitor/lounge cool-cyan tint in ~5% of office/hotel rooms
  if (sKelR > 0.95 && styleId > 1.5) lampTint = vec3(0.58, 0.82, 0.96);

  vec3 roomRaw;
  float fixture = 0.0;
  if (tHit >= 0.998) {
    float furn = (1.0 - smoothstep(0.28, 0.34, hit.y)) * smoothstep(0.12, 0.22, min(hit.x, 1.0 - hit.x));
    roomRaw = wallCol * (0.48 + 0.52 * hit.y) * (1.0 - furn * 0.58);
    float art = smoothstep(0.32, 0.38, min(hit.x, 1.0 - hit.x)) * smoothstep(0.46, 0.52, min(hit.y, 1.22 - hit.y));
    roomRaw += wallCol * 0.22 * art * step(0.55, r3);
  } else if (ty < tx) {
    if (par.y > 0.0) {
      float gx = smoothstep(0.18, 0.25, min(hit.x, 1.0 - hit.x));
      float gz = smoothstep(0.14, 0.24, min(tHit, 1.0 - tHit));
      fixture = gx * gz;
      roomRaw = mix(ceilCol * 0.55, vec3(1.35), fixture);
    } else {
      roomRaw = floorCol * (0.65 + 0.35 * (1.0 - tHit));
    }
  } else {
    roomRaw = wallCol * (0.38 + 0.36 * hit.y) * (1.0 - 0.32 * tHit);
  }
  roomRaw *= mix(1.0, 0.65, tHit * 0.65);

  // Suite occupancy: ~24% of floors completely dark/unleased, per-building density variation, plus rare unlit meeting bay inside a lit suite
  float floorActive = step(0.24, flHash) * (1.0 - isMech);
  float baseOcc = styleId > 2.5 ? mix(0.26, 0.56, bldPersonality) : (styleId > 1.5 ? mix(0.28, 0.52, bldPersonality) : mix(0.20, 0.42, bldPersonality));
  float suiteOn = step(1.0 - baseOcc, sLitR) * floorActive;
  float bayBreak = styleId > 2.5 ? step(0.13, r3) : step(0.08, r3);
  float litStrength = suiteOn * bayBreak * (0.48 + 0.72 * sBriR) * (0.80 + 0.32 * r2) * (1.0 - blindMask * 0.52);

  // Daytime interior seen subtly behind dark reflective glazing + blind tint
  vec3 blindCol = mix(vec3(0.42, 0.40, 0.36), vec3(0.24, 0.27, 0.31), step(2.5, styleId));
  roomDayCol = mix(roomRaw * 0.19, blindCol * 0.28, blindMask * 0.80) * (1.0 - isMech);
  // Near/mid full 3D illuminated room radiance calibrated cleanly against ACES tone-mapping
  vec3 litInterior = (roomRaw * 1.65 + vec3(0.16)) * lampTint * (0.82 + 0.68 * fixture);
  roomEmisNear = litInterior * litStrength * nightAmt * mix(0.32, 1.0, inOpen);
  // Crisp distance-stable suite radiance (eliminates baked emissive stripe artifacts on mid/far skylines)
  float verticalGrad = 0.74 + 0.34 * smoothstep(0.15, 0.92, wuv.y);
  roomEmisFar = lampTint * verticalGrad * litStrength * 0.90 * nightAmt;
}
`;

// Patch every active bld_* and bldtop material on a track with procedural normalMap, PBR maskMap,
// and WebGL2 3D interior-mapping / recessed reveal / Fresnel glass shader (zero extra tris or draw calls).
export function enhanceFacadeMaterials(track, { isNight = false, isDusk = false, explicitDay = false, quality = 'high' } = {}) {
  const disposables = [];
  const uniformsList = [];
  const restored = [];
  const mats = track && track.materials;
  if (!mats) return { setEnv() {}, dispose() {} };

  const nativeNight = !!(track.scenery && track.scenery.night);
  const ntArr = track.scenery && track.scenery.facades && track.scenery.facades.night;
  const avgNightScale = (ntArr ? (ntArr[0] + ntArr[1] * 0.5) : 0.36) * 0.44;
  const dayLiftVal = nativeNight ? Math.min(5.6, 0.88 / Math.max(0.14, avgNightScale)) : 1.0;
  const styleIdOf = { stucco: 0, stone: 1, hotel: 2, glass: 3 };
  const seen = new Set();

  for (const key of [...FACADE_KEYS, 'bldtop']) {
    const mat = mats[key];
    if (!mat || seen.has(mat) || !mat.isMeshStandardMaterial) continue;
    seen.add(mat);

    const meta = (mat.map && mat.map.userData) || {};
    const style = meta.style || key.replace(/^bld_/, '');
    if (!STYLE[style]) continue;
    const S = STYLE[style];
    const isLow = quality === 'low';
    const mapSize = isLow ? 256 : 512;
    const aniso = Math.min(4, meta.aniso || 4);

    // Build matching procedural normalMap + PBR/window maskMap for this exact style + seed
    const gen = facadeTextures(style, {
      size: mapSize,
      aniso,
      night: false,
      seed: meta.seed ?? ((track.scenery?.seed ?? 7) + 7),
      buildMaps: true,
      buildNormals: !isLow,
    });
    if (gen.map) gen.map.dispose(); // keep existing track.js albedo map; only attach normal + mask
    if (gen.normalMap) disposables.push(gen.normalMap);
    disposables.push(gen.maskMap);

    const prevNormal = mat.normalMap;
    const prevNormalScale = mat.normalScale ? mat.normalScale.clone() : new THREE.Vector2(1, 1);
    const prevEnv = mat.envMapIntensity;
    const prevEmisInt = mat.emissiveIntensity;
    const prevCompile = mat.onBeforeCompile;
    const prevCacheKey = mat.customProgramCacheKey;

    if (!isLow) {
      mat.normalMap = gen.normalMap;
      mat.normalScale = new THREE.Vector2(
        style === 'stone' ? 0.95 : style === 'stucco' ? 0.82 : style === 'hotel' ? 0.74 : 0.65,
        style === 'stone' ? 0.95 : style === 'stucco' ? 0.82 : style === 'hotel' ? 0.74 : 0.65,
      );
    }
    mat.envMapIntensity = S.env;

    const u = {
      tFacMask:      { value: gen.maskMap },
      uFacGrid:      { value: new THREE.Vector2(S.cols, S.rows) },
      uFacFloorH:    { value: S.floor },
      uFacStyleId:   { value: styleIdOf[style] ?? 0 },
      uFacNight:     { value: explicitDay ? 0.0 : (isNight ? 1.0 : 0.0) },
      uFacDusk:      { value: explicitDay ? 0.0 : (isDusk ? 1.0 : 0.0) },
      uFacDayLift:   { value: (explicitDay && nativeNight) ? dayLiftVal : 1.0 },
      uFacHasBakeEm: { value: mat.emissiveMap ? 1.0 : 0.0 },
    };
    uniformsList.push({ mat, u, baseEmis: prevEmisInt, style });

    if (explicitDay && mat.emissiveMap) {
      mat.emissiveIntensity = 0.0;
    }

    if (isLow) {
      mat.customProgramCacheKey = () => `bld-facade-low-v4-${style}-${mat.emissiveMap ? 1 : 0}`;
      mat.onBeforeCompile = (sh) => {
        Object.assign(sh.uniforms, u);
        sh.vertexShader = sh.vertexShader
          .replace('#include <common>', /* glsl */ `
            #include <common>
            varying vec3 vFacWPos;
            varying vec3 vFacWNrm;
            varying vec2 vFacUv;
            varying vec3 vFacCol;
          `)
          .replace('#include <worldpos_vertex>', /* glsl */ `
            #include <worldpos_vertex>
            vec4 facWp = modelMatrix * vec4( transformed, 1.0 );
            vFacWPos = facWp.xyz;
            vFacWNrm = normalize( mat3( modelMatrix ) * objectNormal );
            vFacUv = uv;
            #if defined( USE_COLOR )
              vFacCol = color.rgb;
            #else
              vFacCol = vec3( 1.0 );
            #endif
          `);
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <common>', /* glsl */ `
            #include <common>
            uniform sampler2D tFacMask;
            uniform vec2 uFacGrid;
            uniform float uFacFloorH;
            uniform float uFacStyleId;
            uniform float uFacNight;
            uniform float uFacDusk;
            uniform float uFacDayLift;
            uniform float uFacHasBakeEm;
            varying vec3 vFacWPos;
            varying vec3 vFacWNrm;
            varying vec2 vFacUv;
            varying vec3 vFacCol;
            float facHashLow(vec2 p) {
              vec3 p3 = fract(vec3(p.xyx) * 0.1031);
              p3 += dot(p3, p3.yzx + 33.33);
              return fract((p3.x + p3.y) * p3.z);
            }
          `)
          .replace('#include <color_fragment>', /* glsl */ `
            vec4 facMask = texture2D( tFacMask, vFacUv );
            float facGlass = facMask.r;
            float facTrim = facMask.a;
            vec2 facGridUv = vFacUv * uFacGrid;
            vec2 facCellF = fract( facGridUv );
            float facWorldFloor = floor( ( vFacWPos.y - facCellF.y * uFacFloorH ) / max( uFacFloorH, 1.0 ) + 0.5 );
            vec2 facCellCoord = vec2( floor( facGridUv.x ), facWorldFloor );
            float facColSum = max( vFacCol.r + vFacCol.g + vFacCol.b, 0.015 );
            vec2 facBldKey = floor( ( vFacCol.rb / facColSum ) * 197.0 );
            float facFaceSeed = floor( dot( vFacWNrm.xz, vec2( 2.3, 5.7 ) ) + 9.5 );
            vec3 facN = normalize( vFacWNrm );
            vec3 facV = normalize( cameraPosition - vFacWPos );
            float rawLumIn = dot( vFacCol, vec3( 0.299, 0.587, 0.114 ) );
            float adaptiveLift = uFacDayLift > 1.05 ? mix( uFacDayLift, 1.38, smoothstep( 0.22, 0.60, rawLumIn ) ) : uFacDayLift;
            vec3 rawCol = min( vec3( 1.08 ), vFacCol * adaptiveLift );
            float colLum = max( 0.18, dot( rawCol, vec3( 0.299, 0.587, 0.114 ) ) );
            vec3 trimTint = mix( rawCol, vec3( colLum * 1.12 ) * vec3( 1.02, 1.0, 0.96 ), 0.58 );
            vec3 wallTint = mix( rawCol, trimTint, facTrim );
            float facNdotV = clamp( dot( facN, facV ), 0.0, 1.0 );
            float facFres = ( 1.0 - facNdotV ) * ( 1.0 - facNdotV );
            vec3 facR = reflect( -facV, facN );
            float horzBand = exp( -abs( facR.y - 0.06 ) * 5.5 );
            vec3 skyRefl = mix( vec3( 0.12, 0.18, 0.26 ), vec3( 0.28, 0.42, 0.60 ), clamp( facR.y * 1.4 + 0.2, 0.0, 1.0 ) );
            skyRefl = mix( skyRefl, vec3( 0.66, 0.73, 0.80 ), horzBand * 0.52 ) * ( 1.0 - uFacNight * 0.88 )
              + mix( vec3( 0.025, 0.036, 0.056 ), vec3( 0.13, 0.16, 0.22 ), facFres ) * uFacNight;
            ${GLAZING}
            float reflW = uFacStyleId > 2.5 ? ( 0.16 + 0.34 * facFres ) : ( 0.10 + 0.28 * facFres );
            vec3 glassCol = glassBaseTint + skyRefl * reflW * facCoating;
            diffuseColor.rgb = mix( diffuseColor.rgb * wallTint, glassCol, facGlass );
          `)
          .replace('#include <roughnessmap_fragment>', /* glsl */ `
            #include <roughnessmap_fragment>
            roughnessFactor = clamp( facMask.g + 0.05 * facGlass, 0.10, 0.96 );
          `)
          .replace('#include <metalnessmap_fragment>', /* glsl */ `
            #include <metalnessmap_fragment>
            metalnessFactor = clamp( facMask.b * ( 1.0 - facGlass ), 0.0, 0.90 );
          `)
          .replace('#include <emissivemap_fragment>', /* glsl */ `
            #include <emissivemap_fragment>
            float facGlowActive = max( uFacNight, uFacDusk * 0.72 );
            if ( facGlowActive > 0.01 ) {
              float facIsUpper = step( 0.95, facGridUv.y );
              float flH = facHashLow( vec2( facCellCoord.y, facBldKey.x * 1.3 + facBldKey.y * 0.7 ) );
              float sW = uFacStyleId > 2.5 ? 4.0 : ( uFacStyleId > 1.5 ? 2.0 : 1.0 );
              vec2 sId = vec2( floor( facCellCoord.x / sW ) + facBldKey.x * 3.1 + facFaceSeed * 5.7, facCellCoord.y + facBldKey.y * 5.3 );
              float rLit = facHashLow( sId + vec2( 11.3, 23.9 ) );
              float rCol = facHashLow( sId + vec2( 37.7, 5.1 ) );
              float rBay = facHashLow( facCellCoord + facBldKey * 7.0 + vec2( facFaceSeed * 3.0, 0.0 ) );
              float litOn = step( 0.60, rLit ) * step( 0.24, flH ) * step( 0.12, rBay );
              vec3 lampCol = mix( vec3( 1.00, 0.74, 0.42 ), vec3( 0.82, 0.92, 1.02 ), smoothstep( 0.48, 0.78, rCol ) );
              vec3 lowRoomEmis = lampCol * litOn * ( 0.68 + 0.72 * rBay ) * facGlowActive;
              float nightPunch = mix( 1.0, 1.48, uFacNight );
              if ( uFacHasBakeEm > 0.5 ) {
                vec3 lobbyEm = totalEmissiveRadiance * uFacNight * 1.15;
                totalEmissiveRadiance = mix( lobbyEm, lowRoomEmis * 1.15 * nightPunch * facGlass, facIsUpper );
              } else {
                totalEmissiveRadiance += lowRoomEmis * 1.15 * nightPunch * facGlass;
              }
            }
          `);
      };
      mat.needsUpdate = true;
      restored.push(() => {
        mat.normalMap = prevNormal;
        mat.normalScale.copy(prevNormalScale);
        mat.envMapIntensity = prevEnv;
        mat.emissiveIntensity = prevEmisInt;
        mat.onBeforeCompile = prevCompile;
        mat.customProgramCacheKey = prevCacheKey;
        mat.needsUpdate = true;
      });
      continue;
    }

    mat.customProgramCacheKey = () => `bld-facade-v5-${style}-${mat.emissiveMap ? 1 : 0}`;
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, u);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', /* glsl */ `
          #include <common>
          varying vec3 vFacWPos;
          varying vec3 vFacWNrm;
          varying vec2 vFacUv;
          varying vec3 vFacCol;
        `)
        .replace('#include <worldpos_vertex>', /* glsl */ `
          #include <worldpos_vertex>
          vec4 facWp = modelMatrix * vec4( transformed, 1.0 );
          vFacWPos = facWp.xyz;
          vFacWNrm = normalize( mat3( modelMatrix ) * objectNormal );
          vFacUv = uv;
          #if defined( USE_COLOR )
            vFacCol = color.rgb;
          #else
            vFacCol = vec3( 1.0 );
          #endif
        `);

      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', /* glsl */ `
          #include <common>
          ${GLSL_FACADE_HELPERS}
        `)
        .replace('#include <color_fragment>', /* glsl */ `
          vec4 facMask = texture2D( tFacMask, vFacUv );
          float facGlass = facMask.r;
          float facTrim = facMask.a;
          vec2 facGridUv = vFacUv * uFacGrid;
          vec2 facCellF = fract( facGridUv );
          // True monotonic world floor index (eliminates vertical UV-segment repetition on tall 15-60 storey towers!)
          float facWorldFloor = floor( ( vFacWPos.y - facCellF.y * uFacFloorH ) / max( uFacFloorH, 1.0 ) + 0.5 );
          vec2 facCellCoord = vec2( floor( facGridUv.x ), facWorldFloor );
          // Pure chromaticity building key (invariant to vertical night floodlight luminance falloff; zero mid-facade seams; wraps 360 deg around corners!)
          float facColSum = max( vFacCol.r + vFacCol.g + vFacCol.b, 0.015 );
          vec2 facBldKey = floor( ( vFacCol.rb / facColSum ) * 197.0 );
          float facFaceSeed = floor( dot( vFacWNrm.xz, vec2( 2.3, 5.7 ) ) + 9.5 );
          vec2 facCellId = facCellCoord + facBldKey * 7.0 + vec2( facFaceSeed * 3.0, 0.0 );
          float facFw = max( length( fwidth( facGridUv ) ), 1e-4 );
          float facNearFade = 1.0 - smoothstep( 0.22, 1.05, facFw );

          // Wall UVs run along N cross up, with V upwards. This frame stays
          // put at grazing angles and close range, unlike a UV determinant cutoff.
          vec3 facN = normalize( vFacWNrm );
          vec3 facUp = abs( facN.y ) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(0.0, 0.0, 1.0);
          vec3 facT = normalize( cross( facN, facUp ) );
          vec3 facB = cross( facT, facN );
          vec3 facV = normalize( cameraPosition - vFacWPos );
          vec3 facVt = vec3( dot( facV, facT ), dot( facV, facB ), max( dot( facV, facN ), 0.08 ) );

          // Subtle per-floor & per-bay weathering + gentle sunlit height gradient (breaks flat-color wallpaper blocks)
          float facFloorVar = 0.93 + 0.14 * facHash12( vec2( facCellCoord.y, facBldKey.x ) );
          float facBayVar = 0.95 + 0.10 * facHash12( facCellId );
          float facGroundAO = mix( 0.82, 1.0, max( uFacNight * 0.90, smoothstep( 0.0, 1.5, facGridUv.y ) ) );

          float rawLumIn = dot( vFacCol, vec3( 0.299, 0.587, 0.114 ) );
          float adaptiveLift = uFacDayLift > 1.05
            ? mix( uFacDayLift, 1.38, smoothstep( 0.22, 0.60, rawLumIn ) )
            : uFacDayLift;
          vec3 rawCol = min( vec3( 1.08 ), vFacCol * adaptiveLift );
          float colLum = max( 0.18, dot( rawCol, vec3( 0.299, 0.587, 0.114 ) ) );
          vec3 trimTint = mix( rawCol, vec3( colLum * 1.12 ) * vec3( 1.02, 1.0, 0.96 ), 0.58 );
          // Smooth stucco should read as continuous plaster between windows.
          float facWallVar = mix( 1.0, facFloorVar * facBayVar, uFacStyleId < 0.5 ? 0.28 : 0.68 );
          vec3 wallTint = mix( rawCol, trimTint, facTrim ) * facWallVar * facGroundAO;

          // Evaluate recessed reveal + 3D parallax interior room + suite-coherent lighting + mechanical louver floor detection
          vec3 facRoomDay = vec3( 0.0 );
          vec3 facRoomEmisNear = vec3( 0.0 );
          vec3 facRoomEmisFar = vec3( 0.0 );
          float facReveal = 1.0;
          float facIsMech = 0.0;
          if ( facGlass > 0.10 ) {
            float nightMix = max( uFacNight, uFacDusk * 0.72 );
            evalFacadeInterior( facCellF, facCellCoord, facBldKey, facFaceSeed, facVt, uFacStyleId, nightMix, facGridUv.y,
              facRoomDay, facRoomEmisNear, facRoomEmisFar, facReveal, facIsMech );
            facReveal = mix( 1.0, facReveal, facNearFade );
          }

          // Glass albedo: deep architectural glazing harmonized with Three.js IBL sky reflections + subtle pane oil-canning
          vec2 paneWarp = ( facHash22( facCellId + vec2( 3.1, 8.7 ) ) - 0.5 ) * ( uFacStyleId > 2.5 ? 0.070 : 0.040 );
          paneWarp = ( paneWarp + (facCellF - 0.5) * 0.018 ) * facNearFade;
          vec3 facPaneOffset = facT * paneWarp.x + facB * paneWarp.y;
          vec3 facNPane = normalize( facN + facPaneOffset );
          float facNdotV = clamp( dot( facNPane, facV ), 0.0, 1.0 );
          float facFres = pow( 1.0 - facNdotV, 3.6 );
          vec3 facR = reflect( -facV, facNPane );
          // Crisp daytime sky-to-horizon-to-urban reflection gradient (works cleanly alongside real PMREM sky envMap)
          float cloudStreak = 0.5 + 0.5 * sin( facR.x * 5.2 + vFacWPos.x * 0.0055 ) * cos( facR.z * 4.6 + vFacWPos.z * 0.0055 + facR.y * 6.0 );
          vec3 zenithSky = vec3( 0.16, 0.30, 0.52 );
          vec3 horizGlow = vec3( 0.66, 0.74, 0.82 );
          vec3 groundDark = vec3( 0.08, 0.10, 0.13 );
          float skyT = smoothstep( -0.06, 0.10, facR.y );
          vec3 upperSky = mix( horizGlow, zenithSky, smoothstep( 0.04, 0.52, facR.y ) );
          upperSky = mix( upperSky, vec3( 0.80, 0.85, 0.90 ), smoothstep( 0.62, 0.94, cloudStreak ) * smoothstep( 0.08, 0.35, facR.y ) * 0.35 );
          float paneMod = 0.86 + 0.28 * facHash12( facCellId + vec2( 5.3, 19.7 ) );
          vec3 skyReflDay = mix( groundDark, upperSky, skyT ) * paneMod * ( 1.0 - uFacNight * 0.90 );
          // Dusk warm horizon reflection tint on glass curtain walls
          vec3 duskRefl = mix( vec3( 0.14, 0.12, 0.18 ), vec3( 0.86, 0.46, 0.26 ), exp( -abs( facR.y - 0.05 ) * 5.0 ) ) * uFacDusk * ( 1.0 - uFacNight );
          // Cool night-sky & city grazing sheen on unlit glass panes
          vec3 skyReflNight = mix( vec3( 0.022, 0.032, 0.048 ), vec3( 0.12, 0.15, 0.21 ), facFres ) * paneMod * uFacNight;

          ${GLAZING}
          float reflWeight = uFacStyleId > 2.5 ? ( 0.16 + 0.34 * facFres ) : ( 0.10 + 0.28 * facFres );
          vec3 glassCol = ( glassBaseTint + facRoomDay * facNearFade + ( skyReflDay + duskRefl * 0.55 + skyReflNight ) * reflWeight * facCoating ) * facReveal;

          // Recessed dark mechanical louver floor bands on tall glass skyscrapers
          if ( facIsMech > 0.5 ) {
            float louver = 0.60 + 0.40 * sin( facCellF.y * 56.0 ) * (1.0 - smoothstep(0.02, 0.065, facFw));
            glassCol = vec3( 0.050, 0.058, 0.070 ) * louver * ( 1.0 - uFacNight * 0.55 );
          }

          diffuseColor.rgb = mix( diffuseColor.rgb * wallTint, glassCol, facGlass );
        `)
        .replace('#include <roughnessmap_fragment>', /* glsl */ `
          #include <roughnessmap_fragment>
          // The outside surface stays glossy when a blind is lowered behind it.
          float facFinish = facMask.g + (facBayVar - 1.0) * 0.52 + facGlass * (0.105 - 0.062 * facNearFade);
          roughnessFactor = clamp( mix( facFinish, 0.66, facIsMech * facGlass ), 0.085, 0.96 );
        `)
        .replace('#include <metalnessmap_fragment>', /* glsl */ `
          #include <metalnessmap_fragment>
          metalnessFactor = clamp( mix( facMask.b, 0.42 * facIsMech, facGlass ), 0.0, 0.90 );
        `)
        .replace('#include <normal_fragment_maps>', /* glsl */ `
          #include <normal_fragment_maps>
          // The normal chunk works in view space. Use the very same wall-space
          // deflection as the sky gradient, never a screen-aligned tilt.
          normal = normalize( normal + (mat3(viewMatrix) * facPaneOffset) * facGlass * (1.0 - facIsMech) );
        `)
        .replace('#include <emissivemap_fragment>', /* glsl */ `
          #include <emissivemap_fragment>
          float facGlowActive = max( uFacNight, uFacDusk * 0.72 );
          if ( facGlowActive > 0.01 ) {
            float nightPunch = mix( 1.0, 1.55, uFacNight );
            float facIsUpper = smoothstep( 0.92, 1.02, facGridUv.y );
            vec3 procSuiteEmis = mix( facRoomEmisFar, facRoomEmisNear, facNearFade ) * ( 1.22 * nightPunch );
            if ( uFacHasBakeEm > 0.5 ) {
              // Keep rich baked ground-floor lobby/shopfront glow; replace repetitive tiled upper-floor baked stripes with suite-coherent lighting!
              vec3 lobbyEmis = totalEmissiveRadiance * uFacNight * 1.15;
              totalEmissiveRadiance = mix( lobbyEmis, procSuiteEmis * facGlass, facIsUpper );
            } else {
              totalEmissiveRadiance += procSuiteEmis * facGlass;
            }
          } else {
            totalEmissiveRadiance = facRoomDay * 0.12 * facGlass * facNearFade;
          }
        `);
    };
    mat.needsUpdate = true;

    restored.push(() => {
      mat.normalMap = prevNormal;
      mat.normalScale.copy(prevNormalScale);
      mat.envMapIntensity = prevEnv;
      mat.emissiveIntensity = prevEmisInt;
      mat.onBeforeCompile = prevCompile;
      mat.customProgramCacheKey = prevCacheKey;
      mat.needsUpdate = true;
    });
  }

  function setEnv({ night = 0, dusk = 0, explicitDay: exDay = false } = {}) {
    const nVal = exDay ? 0.0 : night;
    const dVal = exDay ? 0.0 : dusk;
    const lift = (exDay && nativeNight) ? dayLiftVal : 1.0;
    for (const item of uniformsList) {
      item.u.uFacNight.value = nVal;
      item.u.uFacDusk.value = dVal;
      item.u.uFacDayLift.value = lift;
      if (item.mat.emissiveMap) {
        item.mat.emissiveIntensity = exDay ? 0.0 : (item.baseEmis || 1.25) * Math.max(nVal, dVal * 0.7);
      }
    }
  }

  function dispose() {
    for (const fn of restored) fn();
    restored.length = 0;
    for (const d of disposables) d && d.dispose && d.dispose();
    disposables.length = 0;
  }

  return { setEnv, dispose, count: uniformsList.length };
}
