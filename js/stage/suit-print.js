// Common bind-space paint and hit targets for the interactive and sheet
// versions of the standing driver. Coordinates are metres on the original
// mesh, not fractions of an atlas or estimates in screen pixels.
import * as GloveApi from '../drive/cockpit/glove.js';
import { printOnCloth, STANDING_SUIT } from './apparel-layout.js';
const { px: suitPx, sz: suitSizePx } = STANDING_SUIT;

function paintSuitDesignBase(c, W, H, tv, wear, look, back, helpers) {
  const { inkOnHex, hexToRgba, lumHex, drawWebBand, drawWebBandV } = helpers;
  const lv = (tv && tv.livery) || {};
  const design = lv.design || 'real';
  const body = wear.body, side = wear.side, trim = wear.trim, line = wear.line;
  const px = (x, y) => suitPx(W, H, x, y, back);
  const sz = (w, h) => suitSizePx(W, H, w, h);

  c.fillStyle = body;
  c.fillRect(0, 0, W, H);

  c.save();
  c.strokeStyle = hexToRgba(inkOnHex(body), 0.07);
  c.lineWidth = 2;
  const [cx0, yTop] = px(0, 1.48);
  const [, yCrotch] = px(0, 0.80);
  if (!back) {
    c.beginPath(); c.moveTo(cx0, yTop); c.lineTo(cx0, yCrotch); c.stroke();
  }
  c.restore();

  c.fillStyle = side;
  const drawSideBand = (xIn, xOut, yLo, yHi) => {
    const [ax, ay] = px(xIn, yHi);
    const [bx, by] = px(xOut, yLo);
    c.fillRect(Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax), Math.abs(by - ay));
  };
  drawSideBand(-0.20, -0.114, 0.96, 1.43);
  drawSideBand(0.114, 0.20, 0.96, 1.43);
  drawSideBand(-0.26, -0.175, 0.21, 0.96);
  drawSideBand(0.175, 0.26, 0.21, 0.96);

  c.save();
  if (look && look.web) {
    const [lx, ly] = px(-0.172, 1.355);
    const [rx] = px(0.172, 1.355);
    const [ww, wh] = sz(0.027, 1.13);
    drawWebBandV(c, look, lx - ww / 2, ly, ww, wh, 2.5);
    drawWebBandV(c, look, rx - ww / 2, ly, ww, wh, 2.5);
    const [bx0, by0] = px(0, back ? 1.154 : 1.232);
    const [bw, bh] = sz(0.34, 0.011);
    drawWebBand(c, look, bx0 - bw / 2, by0, bw, bh, 2);
  } else if (design === 'stripe' || design === 'stripe2' || design === 'heritage') {
    const [sx, sy] = px(0, 1.44);
    const [sw, sh] = sz(design === 'stripe2' ? 0.075 : 0.046, 0.44);
    c.fillStyle = trim;
    c.fillRect(sx - sw / 2, sy, sw, sh);
    if (design === 'stripe2') {
      c.fillStyle = line;
      c.fillRect(sx - sw * 0.16, sy, sw * 0.32, sh);
    }
  } else if (design === 'halves' || design === 'split') {
    const [mx, my] = px(0, 1.56);
    c.fillStyle = side;
    c.fillRect(back ? 0 : mx, my, W * 0.5, H * 0.86);
  } else if (design === 'chevron' || design === 'bolt' || design === 'diagonal') {
    c.fillStyle = trim;
    c.beginPath();
    const [p1x, p1y] = px(-0.22, 1.24);
    const [p2x, p2y] = px(0, 1.14);
    const [p3x, p3y] = px(0.22, 1.24);
    const [p4x, p4y] = px(0.22, 1.18);
    const [p5x, p5y] = px(0, 1.08);
    const [p6x, p6y] = px(-0.22, 1.18);
    c.moveTo(p1x, p1y); c.lineTo(p2x, p2y); c.lineTo(p3x, p3y);
    c.lineTo(p4x, p4y); c.lineTo(p5x, p5y); c.lineTo(p6x, p6y);
    c.closePath();
    c.fill();
  } else if (design === 'block') {
    const [bx, by] = px(0, 1.46);
    const [bw, bh] = sz(0.48, 0.22);
    c.fillStyle = side;
    c.fillRect(bx - bw / 2, by, bw, bh);
  } else {
    const [yx, yy] = px(0, 1.47);
    const [yw, yh] = sz(0.56, 0.07);
    c.fillStyle = side;
    c.fillRect(yx - yw / 2, yy, yw, yh);
  }
  c.restore();

  c.save();
  c.fillStyle = trim;
  const [pLx, pLy] = px(-0.114, 1.355);
  const [pRx] = px(0.114, 1.355);
  const [pw, ph] = sz(0.004, 0.39);
  c.fillRect(pLx - pw / 2, pLy, pw, ph);
  c.fillRect(pRx - pw / 2, pLy, pw, ph);
  c.strokeStyle = hexToRgba(inkOnHex(body), 0.16);
  c.lineWidth = 2;
  for (const ky of [0.54, 0.52, 0.50]) {
    const [k1, yk] = px(-0.18, ky);
    const [k2] = px(-0.06, ky);
    const [k3] = px(0.06, ky);
    const [k4] = px(0.18, ky);
    c.beginPath();
    c.moveTo(k1, yk); c.lineTo(k2, yk);
    c.moveTo(k3, yk); c.lineTo(k4, yk);
    c.stroke();
  }
  c.restore();

  // FIA high Nomex neck collar
  const [colX, colY] = px(0, 1.54);
  const [colW, colH] = sz(0.208, back ? 0.118 : 0.103);
  c.fillStyle = body;
  c.fillRect(colX - colW / 2, colY, colW, colH);
  const [, seam] = sz(0, 0.002);
  c.fillStyle = hexToRgba(trim, 0.82);
  c.fillRect(colX - colW / 2, colY + colH - seam, colW, seam);

  // FIA velcro waistband / belt
  const [bltX, bltY] = px(back ? 0.22 : -0.22, 1.035);
  const [bltW, bltH] = sz(0.44, 0.072);
  c.fillStyle = trim;
  c.fillRect(bltX, bltY, bltW, bltH);
  c.fillStyle = hexToRgba(line, 0.85);
  c.fillRect(bltX, bltY, bltW, 4);
  c.fillRect(bltX, bltY + bltH - 4, bltW, 4);

  // Racing boots
  const bootBg = lumHex(side) < 0.22 ? side : '#16181e';
  const [, bootTop] = px(0, 0.215);
  const [, soleTop] = px(0, 0.032);
  c.fillStyle = bootBg;
  c.fillRect(0, bootTop, W, H - bootTop);
  c.fillStyle = trim;
  c.fillRect(0, bootTop, W, 10);
  c.fillStyle = line;
  c.fillRect(0, bootTop + 10, W, 5);
  c.fillStyle = '#0c0d10';
  c.fillRect(0, soleTop, W, H - soleTop);

  // FIA shoulder extraction epaulettes
  c.fillStyle = line;
  const [epLx, epY] = px(-0.165, 1.43);
  const [epRx] = px(0.165, 1.43);
  const [epW, epH] = sz(0.068, 0.018);
  c.fillRect(epLx - epW / 2, epY, epW, epH);
  c.fillRect(epRx - epW / 2, epY, epW, epH);
}

// Long strips use their long dimension as width before rotating. The
// alternate upright box is reserved for roundels, crests and compact marks.
const pair = (id, bone, x, y, z, w, h, extra = {}) => [-1, 1].map(sign => ({
  id, bone: bone.startsWith('Spine') ? bone : (sign > 0 ? 'Left' : 'Right') + bone,
  x: sign * x, y, z, w, h, ...extra, rotDeg: (extra.rotDeg || 0) * sign,
}));
const collar = { id: 'suitCollar', bone: 'Spine', x: 0, y: 1.460, z: 0.090, w: 0.108, h: 0.036, surfaceKey: 'body', mark: true };
const belt = { id: 'suitBelt', bone: 'Hips', x: 0, y: 0.998, z: 0.135, w: 0.190, h: 0.048, surfaceKey: 'trim' };
const arm = (back, phone) => pair('suitArm', 'Arm', phone ? 0.230 : 0.262, phone ? 1.256 : 1.273,
  back ? -0.065 : 0.055, 0.135, 0.046,
  { rotDeg: (back ? -1 : 1) * (phone ? 83 : 54), up: [0.061, 0.061], projW: 0.058, projH: 0.130, mark: true });
const boots = back => pair('boots', 'Foot', 0.160, 0.126, back ? -0.115 : 0.095, 0.069, 0.042, { surfaceKey: 'boot', mark: true });

function frontSlots(phone) {
  return [
    collar,
    ...pair('suitShoulder', 'Shoulder', 0.153, 1.385, 0.085, 0.084, 0.037, { surfaceKey: 'side', mark: true }),
    { id: 'suitChest', bone: 'Spine', x: 0, y: 1.291, z: 0.125, w: 0.222, h: 0.104 },
    { id: 'suitChestLower', bone: 'Spine01', x: 0, y: 1.181, z: 0.130, w: 0.158, h: 0.064 },
    { id: 'suitAbdomen', bone: 'Spine02', x: 0, y: 1.092, z: 0.132, w: 0.156, h: 0.060 },
    // The outer rib panel folds under the arm on the compact driver. Keep
    // this vertical print on the front side of the piping at x = 0.114.
    ...pair('suitSide', 'Spine01', 0.098, 1.146, 0.1, 0.141, 0.024,
      { projW: 0.024, projH: 0.141, rotDeg: 90, up: [0.024, 0.035], mark: true }),
    belt,
    ...arm(false, phone),
    ...pair('suitForearm', 'ForeArm', phone ? 0.245 : 0.358, phone ? 1.086 : 1.114, 0.075, 0.116, 0.043,
      { projW: 0.052, projH: 0.122, rotDeg: phone ? 84 : 56, up: [0.054, 0.055], mark: true }),
    ...pair('suitHip', 'UpLeg', 0.085, 0.87, 0.115, 0.094, 0.054, { mark: true }),
    ...pair('suitLeg', 'UpLeg', 0.104, 0.707, 0.105, 0.161, 0.066,
      { projW: 0.078, projH: 0.16, rotDeg: 83, up: [0.092, 0.085] }),
    ...pair('suitKnee', 'Leg', 0.121, 0.574, 0.090, 0.090, 0.044, { mark: true }),
    ...pair('suitShin', 'Leg', 0.138, 0.37, 0.070, 0.160, 0.056,
      { projW: 0.06, projH: 0.16, rotDeg: 85, up: [0.063, 0.071], mark: true }),
    ...boots(false),
  ];
}
function backSlots(phone) {
  return [
    { ...collar, y: 1.439, z: -0.110, h: 0.024 },
    { id: 'suitBack', bone: 'Spine', x: 0, y: 1.219, z: -0.155, w: 0.220, h: 0.106 },
    ...arm(true, phone),
    { ...belt, z: -0.145 },
    ...boots(true),
  ];
}
export const DRIVER_FRONT_SLOTS = frontSlots(false);
export const DRIVER_BACK_SLOTS = backSlots(false);
export const PHONE_DRIVER_FRONT_SLOTS = frontSlots(true);
export const PHONE_DRIVER_BACK_SLOTS = backSlots(true);

export function resolveGlovePaletteSafe(tv, wear) {
  const fallbackPal = {
    primary: wear.body,
    secondary: wear.trim,
    accent: wear.line,
    glove: '#1a1e26',
  };
  return typeof GloveApi.resolveTeamGlovePalette === 'function'
    ? GloveApi.resolveTeamGlovePalette(tv, fallbackPal)
    : fallbackPal;
}

export function paintDriverSuitTextures(rig, tv, driver, slots, wear, look, helpers) {
  const { drawTeamMark, drawBrandWithLook, inkOnHex, lumHex, FONT } = helpers;
  const bootBg = lumHex(wear.side) < 0.22 ? wear.side : '#16181e';
  const surfOf = (k) => (k === 'trim' ? wear.trim : k === 'side' ? wear.side : k === 'boot' ? bootBg : wear.body);
  const glovePal = rig.isStatic ? resolveGlovePaletteSafe(tv, wear) : null;

  for (const isBack of [false, true]) {
    const cv = isBack ? rig.backCanvas : rig.frontCanvas;
    const c = cv.getContext('2d');
    const W = cv.width, H = cv.height;
    c.clearRect(0, 0, W, H);
    paintSuitDesignBase(c, W, H, tv, wear, look, isBack, helpers);

    const [pxX, pxY] = suitSizePx(W, H, 1, 1);
    const stamp = (x, y, w, h, draw) => {
      const [cx, cy] = suitPx(W, H, x, y, isBack);
      printOnCloth(c, cx, cy, pxX, pxY, w, h, draw);
    };
    if (rig.isStatic && glovePal) {
      const gBase = glovePal.baseHex || glovePal.primary || wear.body;
      const gPanel = glovePal.panelHex || wear.trim;
      const gAccent = glovePal.accentHex || wear.line;
      for (const sgn of [-1, 1]) {
        const [sx0, syTop] = suitPx(W, H, sgn * 0.174, 1.055, isBack);
        const [sx1, syBot] = suitPx(W, H, sgn * 0.315, 0.960, isBack);
        c.fillStyle = wear.body;
        c.fillRect(Math.min(sx0, sx1), Math.min(syTop, syBot), Math.abs(sx1 - sx0), Math.abs(syBot - syTop));

        const [gx0, gyTop] = suitPx(W, H, sgn * 0.190, 0.972, isBack);
        const [gx1, gyBot] = suitPx(W, H, sgn * 0.305, 0.720, isBack);
        const rx = Math.min(gx0, gx1), rw = Math.abs(gx1 - gx0);
        const ry = Math.min(gyTop, gyBot), rh = Math.abs(gyBot - gyTop);
        c.fillStyle = gBase;
        c.fillRect(rx, ry, rw, rh);
        c.fillStyle = '#20242c';
        c.fillRect(rx, ry, rw, Math.max(2, rh * 0.045));
        c.fillStyle = gAccent;
        c.fillRect(rx, ry + rh * 0.055, rw, Math.max(2, rh * 0.035));
        c.fillStyle = gPanel;
        c.fillRect(rx + rw * 0.22, ry + rh * 0.15, rw * 0.56, rh * 0.24);
        if (!isBack && slots.gloves) {
          stamp(sgn * 0.2475, 0.905, 0.056, 0.048, (w, h) => {
            drawBrandWithLook(c, tv, look, slots.gloves, 0, 0, w, h, { mark: true, surface: gPanel });
          });
        }
      }
    }

    const label = (text, x, y, maxWidth, size, surface) => {
      if (!text) return;
      const [cx, cy] = suitPx(W, H, x, y, isBack);
      c.save();
      c.font = '800 ' + Math.round(size * pxY) + 'px ' + FONT;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillStyle = inkOnHex(surface);
      const value = String(text).toUpperCase();
      const fit = Math.min(1, maxWidth * pxY / Math.max(1, c.measureText(value).width));
      c.translate(cx, cy);
      c.scale(fit * pxX / pxY, fit);
      c.fillText(value, 0, 0);
      c.restore();
    };
    const design = tv.livery?.design || 'real';
    const split = design === 'split' || design === 'halves';
    const top = design === 'block' ? wear.side : wear.body;
    if (!isBack) {
      const crestY = rig.isStatic ? 1.370 : 1.378;
      stamp(0.062, crestY, 0.073, rig.isStatic ? 0.037 : 0.044, (w, h) => drawTeamMark(c, tv, 0, 0, w, h, split ? wear.side : top));
      label(driver?.code || driver?.last, -0.062, crestY, 0.074, 0.028, top);
    } else {
      stamp(0, 1.381, 0.092, 0.038, (w, h) => drawTeamMark(c, tv, 0, 0, w, h, top));
      label(driver?.last || driver?.code, 0, 1.304, 0.214, 0.036, top);
      label(driver?.num, 0, 1.098, 0.18, 0.092, wear.body);
    }

    const list = rig.isStatic
      ? (isBack ? PHONE_DRIVER_BACK_SLOTS : PHONE_DRIVER_FRONT_SLOTS)
      : (isBack ? DRIVER_BACK_SLOTS : DRIVER_FRONT_SLOTS);
    for (const s of list) {
      const brand = slots[s.id];
      if (!brand) continue;
      // Only sample when a sponsor crosses two colours. Solid panels never
      // need a canvas readback, even on a fully sold kit.
      let surface = surfOf(s.surfaceKey);
      if (!s.surfaceKey && split && s.x > 0) surface = wear.side;
      if (s.x === 0 && !s.surfaceKey && !look?.web && design !== 'real') surface = undefined;
      stamp(s.x, s.y, s.w, s.h, (w, h) => {
        drawBrandWithLook(c, tv, look, brand, 0, 0, w, h, {
          rot: s.rotDeg || 0,
          up: s.up ? [s.up[0] * pxY, s.up[1] * pxY, s.up[1] * pxY] : null,
          mark: s.mark,
          surface,
        });
      });
    }
  }
  rig.frontTex.needsUpdate = true;
  rig.backTex.needsUpdate = true;
}
