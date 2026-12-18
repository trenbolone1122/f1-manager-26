// Shared 11-team race-suit atlas & UV1 projection for both rival drivers (driver_lod1.glb)
// and the player's rigged driver (driver_body.glb).
//
// Budget: 11 shared 1024x512 atlases on high, 512x256 on med (~7.33 MB with mipmaps) or
// 256x128 on low (~1.83 MB total VRAM), zero per-car textures, zero per-frame work.
// Keeps existing UV0 normal/roughness maps and COLOR_0 ambient occlusion intact on every mesh.

import * as THREE from 'three';
import { lookOf, paintOf, resolveSlots } from '../../livery-slots.js';
import { placeBrand, placeLookMark, withMissing, loadMissing } from '../../livery.js';

// Per-team race suit palettes derived from the game's own team definitions.
// Distinct primary, secondary shoulder/side/stripe panel, accent piping, gloves, and harness.
const TEAM_SUIT_PALETTE = {
  ferrari:     { primary: '#d4001f', secondary: '#f4f5f7', accent: '#ffd500', cuff: '#16181f', glove: '#d4001f', harness: '#171920', boot: '#15171c', code: 'FER', label: 'FERRARI' },
  mercedes:    { primary: '#13161b', secondary: '#d8dee6', accent: '#00d2be', cuff: '#0d1014', glove: '#14171c', harness: '#1a1e24', boot: '#12151a', code: 'MER', label: 'MERCEDES' },
  redbull:     { primary: '#162144', secondary: '#e1062c', accent: '#ffd200', cuff: '#0f162e', glove: '#162144', harness: '#141822', boot: '#111624', code: 'RBR', label: 'RED BULL' },
  mclaren:     { primary: '#1d2129', secondary: '#ff7b00', accent: '#47c7fc', cuff: '#12151b', glove: '#1b1f27', harness: '#151820', boot: '#14171c', code: 'MCL', label: 'MCLAREN' },
  astonmartin: { primary: '#00594c', secondary: '#0e1918', accent: '#cedc00', cuff: '#0a1413', glove: '#004e42', harness: '#131819', boot: '#101516', code: 'AMR', label: 'ASTON MARTIN' },
  alpine:      { primary: '#0062c8', secondary: '#f363aa', accent: '#121722', cuff: '#0e1420', glove: '#141a28', harness: '#151922', boot: '#121620', code: 'ALP', label: 'ALPINE' },
  williams:    { primary: '#003e96', secondary: '#00a0e3', accent: '#f0f4f8', cuff: '#0c1628', glove: '#0f2042', harness: '#141924', boot: '#101520', code: 'WIL', label: 'WILLIAMS' },
  racingbulls: { primary: '#eef2f7', secondary: '#1546d4', accent: '#ffd200', cuff: '#111c3a', glove: '#1546d4', harness: '#151b2c', boot: '#121724', code: 'VCARB', label: 'RACING BULLS' },
  haas:        { primary: '#14161b', secondary: '#eef0f4', accent: '#e00024', cuff: '#111318', glove: '#181b22', harness: '#16181e', boot: '#121418', code: 'HAA', label: 'HAAS' },
  audi:        { primary: '#c8cdd4', secondary: '#16191f', accent: '#e52521', cuff: '#12151a', glove: '#171a20', harness: '#16181f', boot: '#14161b', code: 'AUD', label: 'AUDI' },
  cadillac:    { primary: '#12151c', secondary: '#e8ecf2', accent: '#d4a843', cuff: '#0e1117', glove: '#161a22', harness: '#151820', boot: '#11141a', code: 'CAD', label: 'CADILLAC' },
};

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function normalizeHex(col, fallback = '#242832') {
  if (!col) return fallback;
  if (typeof col === 'string') return col;
  if (col.isColor) return '#' + col.getHexString();
  if (typeof col === 'number') return '#' + (col >>> 0).toString(16).padStart(6, '0');
  return fallback;
}

function lumaOf(hex) {
  const h = normalizeHex(hex, '#404040').replace('#', '');
  if (h.length !== 6) return 0.35;
  const r = parseInt(h.slice(0, 2), 16) / 255;
  const g = parseInt(h.slice(2, 4), 16) / 255;
  const b = parseInt(h.slice(4, 6), 16) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function inkFor(bgHex) {
  return lumaOf(bgHex) > 0.56 ? '#12151c' : '#f4f6f9';
}

export function resolveSuitPalette(teamObj) {
  const id = (teamObj && teamObj.id) || '';
  const preset = TEAM_SUIT_PALETTE[id];
  const rawName = (teamObj && (teamObj.shortName || teamObj.name || id || 'TEAM')) || 'TEAM';
  const customLabel = String(rawName).toUpperCase().slice(0, 12);
  const customCode = customLabel.replace(/[^A-Z0-9]/g, '').slice(0, 3) || 'F1';

  const mode = teamObj ? paintOf(teamObj) : 'team';
  const lk = mode === 'look' && teamObj ? lookOf(teamObj) : null;
  if (lk) {
    const lc = (lk.livery && lk.livery.colors) || {};
    const primary = normalizeHex(lk.suit || lc.base || lk.color, '#183424');
    const secondary = normalizeHex(lk.suit2 || lc.secondary || lk.color2, '#14171d');
    const accent = normalizeHex(lk.suitAccent || lc.accent || lk.accent, '#d4a843');
    const label = String((lk.shortName || lk.name || customLabel)).toUpperCase().slice(0, 12);
    const code = label.replace(/[^A-Z0-9]/g, '').slice(0, 3) || customCode;
    return {
      primary,
      secondary,
      accent,
      cuff: '#151820',
      glove: primary,
      harness: '#171a22',
      boot: '#14171d',
      code,
      label,
    };
  }

  const lvCols = (teamObj && teamObj.livery && teamObj.livery.colors) || null;
  const hasCustomColors = !!(
    mode === 'design' ||
    (lvCols && (lvCols.base || lvCols.secondary || lvCols.accent))
  );

  if (preset && !hasCustomColors) {
    // Keep authentic 2026 suit colors while reflecting renamed teams cleanly
    if (teamObj && (teamObj.shortName || teamObj.name) && customLabel !== preset.label) {
      return Object.assign({}, preset, { label: customLabel, code: customCode });
    }
    return preset;
  }

  const primary = normalizeHex(
    (lvCols && lvCols.base) || (teamObj && teamObj.color),
    preset ? preset.primary : '#2a3346'
  );
  const secondary = normalizeHex(
    (lvCols && lvCols.secondary) || (teamObj && (teamObj.secondary || teamObj.color2)),
    lumaOf(primary) > 0.55 ? '#171b24' : '#f0f2f6'
  );
  const accent = normalizeHex(
    (lvCols && lvCols.accent) || (teamObj && teamObj.accent),
    preset ? preset.accent : '#e02424'
  );
  return {
    primary,
    secondary,
    accent,
    cuff: '#151820',
    glove: primary,
    harness: '#171a22',
    boot: '#14171d',
    code: customCode,
    label: customLabel,
  };
}

// ---------------------------------------------------------------------------
// Atlas layout (flipY = false, uv1 channel = 1, 1024x512 on high, 512x256 on med, 256x128 on low):
//
//   u in [0.00 .. 0.26] : RIGHT SLEEVE (x < 0)
//     - u = 0.00..0.09  : inner / underside sleeve (primary)
//     - u = 0.09..0.19  : OUTER / TOP sleeve panel -> bold secondary racing stripe + accent piping!
//     - u = 0.19..0.26  : front / inner sleeve (primary)
//     - v = 0.00..0.20  : shoulder epaulette (secondary yoke + accent seam)
//     - v = 0.20..0.64  : upper arm & forearm (primary base + clean longitudinal outer stripe)
//     - v = 0.64..0.72  : dark ribbed fireproof wrist cuff
//
//   u in [0.26 .. 0.74] : TORSO (center u = 0.50; viewer-left = right side u=0.26..0.50, viewer-right = left side u=0.50..0.74)
//     - u = 0.26..0.34 & 0.66..0.74 : side-rib waist contrast panels (secondary + accent piping)
//     - u = 0.34..0.66              : chest & abdomen (primary base + collar + chest emblem/wordmark + waist team-code band)
//     - v = 0.00..0.12              : shoulder yoke & FIA fireproof collar tab
//     - v = 0.14..0.36              : chest panel (team emblem + crisp upright wordmark between harness straps)
//     - v = 0.41..0.53              : driver/team waist belt & name/code band
//     - v = 0.53..0.72              : lower suit & legs (primary with side accent stripe)
//
//   u in [0.74 .. 1.00] : LEFT SLEEVE (x > 0) — exact mirror of right sleeve!
//     - u = 0.74..0.81  : front / inner sleeve (primary)
//     - u = 0.81..0.91  : OUTER / TOP sleeve panel -> bold secondary racing stripe + accent piping!
//     - u = 0.91..1.00  : inner / underside sleeve (primary)
//
//   v in [0.72 .. 1.00] : ZERO-BLEED PALETTE STRIP
//     - u in [0.00 .. 0.27] : Right glove swatch (directly below right wrist cuff -> zero wrist bleed!)
//     - u in [0.27 .. 0.44] : Seatbelt / harness webbing swatch
//     - u in [0.44 .. 0.58] : Dark carbon HANS collar / balaclava swatch
//     - u in [0.58 .. 0.73] : Racing boots swatch
//     - u in [0.73 .. 1.00] : Left glove swatch (directly below left wrist cuff -> zero wrist bleed!)
// ---------------------------------------------------------------------------

function drawTeamBadge(ctx, cx, cy, r, pal) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(SUIT_TORSO_STRETCH, 1);
  ctx.fillStyle = pal.secondary;
  ctx.strokeStyle = pal.accent;
  ctx.lineWidth = Math.max(1.5, r * 0.18);
  ctx.beginPath();
  ctx.moveTo(0, -r);
  ctx.lineTo(r * 0.95, -r * 0.32);
  ctx.lineTo(r * 0.62, r);
  ctx.lineTo(-r * 0.62, r);
  ctx.lineTo(-r * 0.95, -r * 0.32);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Inner speed bar
  ctx.fillStyle = pal.accent;
  ctx.fillRect(-r * 0.45, -r * 0.14, r * 0.90, r * 0.28);
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Partners on the suit of a seated driver (the suit positions of js/livery-slots.js)
// ---------------------------------------------------------------------------
// Only the top of the torso has a clean place on this atlas: [u, v, width, height] of the box as fractions of the atlas,
// and the panel colour the logo sits on. Everything else stays plain here and is shown on the standing driver of the
// livery screen (js/stage/driver-figure.js) instead:
//   - below the chest plate (v > 0.345) the seated rival body (driver_lod1.glb) also maps its thighs and knees, so a
//     logo there would smear over the legs;
//   - the sleeves fold on to the inside of the arm, where a logo would read mirrored from the cockpit;
//   - the back shares the texels of the front, and the legs are inside the car.
const SUIT_PARTNER_BOXES = {
  suitCollar:   [[0.500, 0.0460, 0.124, 0.056, 'cuff']],
  suitShoulder: [[0.335, 0.1040, 0.078, 0.069, 'secondary'], [0.665, 0.1040, 0.078, 0.069, 'secondary']],
  suitChest:    [[0.500, 0.2475, 0.244, 0.144, 'cuff']],
};
export const SUIT_PARTNER_SLOTS = Object.keys(SUIT_PARTNER_BOXES);
// The torso is mapped 1.67 times denser across than down (0.46 of the width over 0.43 m, the whole height over 0.78 m,
// on a 2:1 atlas): a logo is painted that much wider so it has its true shape on the body.
const SUIT_TORSO_STRETCH = 1.67;

/** The partners of a team that the seated suit shows: { slotId: brand } for the sold positions of SUIT_PARTNER_BOXES. */
export function suitPartnersOf(teamObj) {
  const out = {};
  if (!teamObj) return out;
  let slots = null;
  try { slots = resolveSlots(teamObj); } catch { slots = null; }
  if (!slots) return out;
  for (const id of SUIT_PARTNER_SLOTS) if (slots[id]) out[id] = slots[id];
  return out;
}

/** Atlas pixel boxes [x, y, w, h] of a suit position on a W x H atlas (for tests and tools). */
export function suitPartnerBoxes(id, W, H) {
  return (SUIT_PARTNER_BOXES[id] || []).map(([u, v, bw, bh]) => [Math.round((u - bw / 2) * W), Math.round((v - bh / 2) * H), Math.round(bw * W), Math.round(bh * H)]);
}

function paintSuitPartners(ctx, W, H, pal, partners, look) {
  for (const id of SUIT_PARTNER_SLOTS) {
    const brand = partners[id];
    if (!brand) continue;
    for (const [u, v, bw, bh, panel] of SUIT_PARTNER_BOXES[id]) {
      const surface = pal[panel] || pal.primary;
      const w = (bw * W) / SUIT_TORSO_STRETCH, h = bh * H;
      ctx.save();
      ctx.translate(u * W, v * H);
      ctx.scale(SUIT_TORSO_STRETCH, 1);
      const mark = id !== 'suitChest';
      if (look && brand === look.brand) placeLookMark(ctx, look, w, h, { symbol: mark, tint: lumaOf(surface) > 0.35 ? '#15161a' : null });
      else placeBrand(ctx, brand, w, h, { surface, mark });
      ctx.restore();
    }
  }
}

function paintSuitCanvas(W, H, pal, partners = null, look = null, into = null) {
  const cv = into || document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  const sold = partners || {};
  const suitH = Math.round(H * 0.72);
  const stripY = suitH;
  const stripH = H - stripY;

  // 1. Base fireproof Nomex primary fill across torso & sleeves
  ctx.fillStyle = pal.primary;
  ctx.fillRect(0, 0, W, suitH);

  // Subtle horizontal Nomex quilting seams
  const seamInk = lumaOf(pal.primary) > 0.55 ? 'rgba(0,0,0,0.065)' : 'rgba(255,255,255,0.055)';
  ctx.strokeStyle = seamInk;
  ctx.lineWidth = Math.max(1, Math.round(H * 0.005));
  for (let i = 1; i <= 9; i++) {
    const yy = Math.round((suitH * i) / 10);
    ctx.beginPath();
    ctx.moveTo(0, yy);
    ctx.lineTo(W, yy);
    ctx.stroke();
  }

  // 2. Bold shoulder yoke & collar epaulettes across torso shoulders & top of sleeves (v = 0.00..0.19)
  ctx.fillStyle = pal.secondary;
  // Right sleeve shoulder cap (u = 0.00..0.26, v = 0.00..0.21)
  ctx.fillRect(0, 0, Math.round(W * 0.26), Math.round(H * 0.20));
  // Left sleeve shoulder cap (u = 0.74..1.00, v = 0.00..0.21)
  ctx.fillRect(Math.round(W * 0.74), 0, Math.round(W * 0.26), Math.round(H * 0.20));
  // Torso shoulder epaulettes sweeping inward toward collar
  ctx.beginPath();
  ctx.moveTo(W * 0.26, 0);
  ctx.lineTo(W * 0.43, 0);
  ctx.lineTo(W * 0.37, H * 0.18);
  ctx.lineTo(W * 0.26, H * 0.20);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(W * 0.74, 0);
  ctx.lineTo(W * 0.57, 0);
  ctx.lineTo(W * 0.63, H * 0.18);
  ctx.lineTo(W * 0.74, H * 0.20);
  ctx.closePath();
  ctx.fill();

  // Accent seam piping bordering the shoulder epaulettes
  ctx.fillStyle = pal.accent;
  ctx.fillRect(0, Math.round(H * 0.192), Math.round(W * 0.26), Math.max(2, Math.round(H * 0.018)));
  ctx.fillRect(Math.round(W * 0.74), Math.round(H * 0.192), Math.round(W * 0.26), Math.max(2, Math.round(H * 0.018)));

  // 3. Longitudinal outer-arm racing stripes down BOTH sleeves (primary forearm + crisp secondary stripe + accent piping!)
  const stripeW = Math.round(W * 0.068);
  const pipeW = Math.max(2, Math.round(W * 0.012));
  const sleeveTop = Math.round(H * 0.20);
  const sleeveBot = Math.round(H * 0.60);
  // Right outer sleeve stripe centered at u = 0.135
  const rMid = Math.round(W * 0.135);
  ctx.fillStyle = pal.secondary;
  ctx.fillRect(rMid - Math.round(stripeW * 0.5), sleeveTop, stripeW, sleeveBot - sleeveTop);
  ctx.fillStyle = pal.accent;
  ctx.fillRect(rMid - Math.round(stripeW * 0.5) - pipeW, sleeveTop, pipeW, sleeveBot - sleeveTop);
  ctx.fillRect(rMid + Math.round(stripeW * 0.5), sleeveTop, pipeW, sleeveBot - sleeveTop);

  // Left outer sleeve stripe centered at u = 0.865
  const lMid = Math.round(W * 0.865);
  ctx.fillStyle = pal.secondary;
  ctx.fillRect(lMid - Math.round(stripeW * 0.5), sleeveTop, stripeW, sleeveBot - sleeveTop);
  ctx.fillStyle = pal.accent;
  ctx.fillRect(lMid - Math.round(stripeW * 0.5) - pipeW, sleeveTop, pipeW, sleeveBot - sleeveTop);
  ctx.fillRect(lMid + Math.round(stripeW * 0.5), sleeveTop, pipeW, sleeveBot - sleeveTop);

  // Subtle bicep / forearm accent bar on the outer stripe
  ctx.fillStyle = pal.accent;
  const tickY = Math.round(H * 0.40);
  const tickH = Math.max(3, Math.round(H * 0.022));
  ctx.fillRect(rMid - Math.round(stripeW * 0.5), tickY, stripeW, tickH);
  ctx.fillRect(lMid - Math.round(stripeW * 0.5), tickY, stripeW, tickH);

  // 4. Sculpted torso side-rib contrast panels (u = 0.26..0.35 & 0.65..0.74, v = 0.20..0.72)
  ctx.fillStyle = pal.secondary;
  ctx.beginPath();
  ctx.moveTo(W * 0.26, H * 0.20);
  ctx.lineTo(W * 0.355, H * 0.22);
  ctx.lineTo(W * 0.335, H * 0.52);
  ctx.lineTo(W * 0.355, suitH);
  ctx.lineTo(W * 0.26, suitH);
  ctx.closePath();
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(W * 0.74, H * 0.20);
  ctx.lineTo(W * 0.645, H * 0.22);
  ctx.lineTo(W * 0.665, H * 0.52);
  ctx.lineTo(W * 0.645, suitH);
  ctx.lineTo(W * 0.74, suitH);
  ctx.closePath();
  ctx.fill();

  // Accent piping lining torso side-rib panels
  ctx.strokeStyle = pal.accent;
  ctx.lineWidth = Math.max(2, Math.round(W * 0.008));
  ctx.beginPath();
  ctx.moveTo(W * 0.355, H * 0.20);
  ctx.lineTo(W * 0.335, H * 0.52);
  ctx.lineTo(W * 0.355, suitH);
  ctx.moveTo(W * 0.645, H * 0.20);
  ctx.lineTo(W * 0.665, H * 0.52);
  ctx.lineTo(W * 0.645, suitH);
  ctx.stroke();

  // 5. Center zip line & fireproof FIA collar strap (v = 0.00..0.095)
  ctx.fillStyle = pal.cuff;
  ctx.fillRect(Math.round(W * 0.42), 0, Math.round(W * 0.16), Math.round(H * 0.085));
  if (!sold.suitCollar) {
    ctx.fillStyle = pal.accent;
    ctx.fillRect(Math.round(W * 0.45), Math.round(H * 0.025), Math.round(W * 0.10), Math.max(2, Math.round(H * 0.022)));
  }
  // Vertical zipper seam
  ctx.fillStyle = lumaOf(pal.primary) > 0.55 ? 'rgba(0,0,0,0.22)' : 'rgba(255,255,255,0.16)';
  ctx.fillRect(Math.round(W * 0.498), Math.round(H * 0.085), Math.max(1, Math.round(W * 0.004)), suitH - Math.round(H * 0.085));

  // 6. Upper-chest team mark band & geometric emblem (v = 0.14..0.35, u = 0.36..0.64)
  //    Sits cleanly between the twin cockpit harness straps on both rival & player drivers!
  const chestX = Math.round(W * 0.365);
  const chestW = Math.round(W * 0.27);
  const chestY = Math.round(H * 0.15);
  const chestH = Math.round(H * 0.195);
  ctx.fillStyle = pal.cuff;
  ctx.fillRect(chestX, chestY, chestW, chestH);
  ctx.fillStyle = pal.accent;
  ctx.fillRect(chestX, chestY, chestW, Math.max(2, Math.round(H * 0.014)));
  ctx.fillRect(chestX, chestY + chestH - Math.max(2, Math.round(H * 0.014)), chestW, Math.max(2, Math.round(H * 0.014)));

  // Reserve the full plate for a signed partner, not a second badge above it.
  if (!sold.suitChest) {
    drawTeamBadge(ctx, W * 0.50, chestY + chestH * 0.36, Math.round(H * 0.044), pal);

    // Team wordmark centered cleanly inside the chest plate
    ctx.save();
    ctx.fillStyle = '#f6f8fa';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const chestFontPx = Math.max(8, Math.round(H * 0.056));
    ctx.font = `900 ${chestFontPx}px system-ui, -apple-system, sans-serif`;
    ctx.translate(W * 0.50, chestY + chestH * 0.77);
    const fit = Math.min(SUIT_TORSO_STRETCH, chestW * 0.90 / Math.max(1, ctx.measureText(pal.label).width));
    ctx.scale(fit, fit / SUIT_TORSO_STRETCH);
    ctx.fillText(pal.label, 0, 0);
    ctx.restore();
  }

  // 7. High-contrast waist belt & team-code band (v = 0.415..0.525, u = 0.335..0.665)
  const beltY = Math.round(H * 0.415);
  const beltH = Math.round(H * 0.110);
  ctx.fillStyle = pal.secondary;
  ctx.fillRect(Math.round(W * 0.335), beltY, Math.round(W * 0.33), beltH);
  ctx.fillStyle = pal.accent;
  ctx.fillRect(Math.round(W * 0.335), beltY, Math.round(W * 0.33), Math.max(2, Math.round(H * 0.014)));
  ctx.fillRect(Math.round(W * 0.335), beltY + beltH - Math.max(2, Math.round(H * 0.014)), Math.round(W * 0.33), Math.max(2, Math.round(H * 0.014)));

  // Team-code badge on the waist belt
  ctx.save();
  ctx.fillStyle = inkFor(pal.secondary);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const beltFontPx = Math.max(8, Math.round(H * 0.054));
  ctx.font = `900 ${beltFontPx}px system-ui, -apple-system, sans-serif`;
  ctx.translate(W * 0.50, beltY + beltH * 0.52);
  ctx.scale(SUIT_TORSO_STRETCH, 1);
  ctx.fillText(pal.code, 0, 0, W * 0.22 / SUIT_TORSO_STRETCH);
  ctx.restore();

  // 8. Dark ribbed Nomex wrist cuffs on both sleeves (v = 0.60..0.72)
  const cuffY = Math.round(H * 0.60);
  const cuffH = stripY - cuffY;
  ctx.fillStyle = pal.cuff;
  ctx.fillRect(0, cuffY, Math.round(W * 0.26), cuffH);
  ctx.fillRect(Math.round(W * 0.74), cuffY, Math.round(W * 0.26), cuffH);
  // Crisp accent piping above both wrist cuffs
  ctx.fillStyle = pal.accent;
  ctx.fillRect(0, cuffY, Math.round(W * 0.26), Math.max(2, Math.round(H * 0.015)));
  ctx.fillRect(Math.round(W * 0.74), cuffY, Math.round(W * 0.26), Math.max(2, Math.round(H * 0.015)));
  // Subtle ribbing lines inside the wrist cuffs
  ctx.fillStyle = 'rgba(255,255,255,0.08)';
  for (let k = 0; k < 2; k++) {
    const ry = cuffY + Math.round(cuffH * (0.38 + k * 0.30));
    ctx.fillRect(0, ry, Math.round(W * 0.26), Math.max(1, Math.round(H * 0.008)));
    ctx.fillRect(Math.round(W * 0.74), ry, Math.round(W * 0.26), Math.max(1, Math.round(H * 0.008)));
  }

  // 9. Lower zero-bleed palette strip (v = 0.72..1.00)
  // Right glove swatch directly below right wrist cuff (u = 0.00..0.27)
  ctx.fillStyle = pal.glove;
  ctx.fillRect(0, stripY, Math.round(W * 0.27), stripH);
  // Harness webbing swatch (u = 0.27..0.44)
  ctx.fillStyle = pal.harness;
  ctx.fillRect(Math.round(W * 0.27), stripY, Math.round(W * 0.17), stripH);
  // Carbon HANS / balaclava swatch (u = 0.44..0.58)
  ctx.fillStyle = '#14171e';
  ctx.fillRect(Math.round(W * 0.44), stripY, Math.round(W * 0.14), stripH);
  // Racing boots swatch (u = 0.58..0.73)
  ctx.fillStyle = pal.boot;
  ctx.fillRect(Math.round(W * 0.58), stripY, Math.round(W * 0.15), stripH);
  // Left glove swatch directly below left wrist cuff (u = 0.73..1.00)
  ctx.fillStyle = pal.glove;
  ctx.fillRect(Math.round(W * 0.73), stripY, W - Math.round(W * 0.73), stripH);

  // Subtle grip texture on glove swatches (kept cleanly away from the top wrist edge so cuff->glove seam stays pure!)
  ctx.fillStyle = lumaOf(pal.glove) > 0.50 ? 'rgba(0,0,0,0.10)' : 'rgba(255,255,255,0.08)';
  ctx.fillRect(Math.round(W * 0.04), stripY + Math.round(stripH * 0.48), Math.round(W * 0.19), Math.round(stripH * 0.14));
  ctx.fillRect(Math.round(W * 0.77), stripY + Math.round(stripH * 0.48), Math.round(W * 0.19), Math.round(stripH * 0.14));

  // 10. Partners on the collar, the shoulders and the chest plate
  if (partners) paintSuitPartners(ctx, W, H, pal, partners, look);

  return cv;
}

// ---------------------------------------------------------------------------
// Geometry UV1 generators (run once per shared geometry at load time)
// ---------------------------------------------------------------------------

// DriverExt_Body & DriverMid_Shoulders (assets/models/parts/driver_lod1.glb):
//   Existing uv1.x tags each watertight island cleanly:
//     0.125 = suit, 0.375 = gloves, 0.625 = harness, 0.875 = carbon HANS/balaclava
//   Seated bind pose: x in [-0.30, +0.30], y in [0.16, 0.82], z in [-0.28, +0.52] (driver faces +Z).
//   - Torso (|x| <= 0.165 || z <= 0.07): maps into u in [0.27..0.73], v in [0.02..0.70]
//   - Seated arms reaching forward (+Z, |x| > 0.12 && z > 0.05):
//     maps longitudinally along +Z from shoulder (z = 0.03) -> wrist (z = 0.44) onto v in [0.14..0.68],
//     and circumferentially around the sleeve using outward/top normal direction onto u in [0.02..0.24] / [0.76..0.98],
//     so the outer/top sleeve stripe runs arrow-straight down BOTH arms into the ribbed wrist cuff!
export function prepareExtSuitUv1(geo) {
  if (!geo || !geo.attributes || !geo.attributes.position) return;
  if (geo.attributes.uv1 && geo.userData && geo.userData._liverySuitUv1 === 3) return;

  const pos = geo.attributes.position;
  let uv1 = geo.attributes.uv1;
  if (!uv1) {
    uv1 = new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2);
    geo.setAttribute('uv1', uv1);
  }
  const orig = (geo.userData && geo.userData._origExtUv1) || new Float32Array(uv1.array);

  for (let i = 0; i < pos.count; i++) {
    const tag = orig[i * 2];
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);

    let u, v;
    if (tag < 0.25) {
      // Suit island
      const ax = Math.abs(x);
      const isArm = (ax > 0.13 && z > 0.06 && y > 0.34 && y < 0.68) || (ax > 0.205 && z > -0.02 && y > 0.34 && y < 0.68);
      if (isArm) {
        // Pure-position seated arm projection (zero wrinkle-normal distortion):
        // Shoulder z = 0.04 -> elbow z = 0.26 (cy = 0.455) -> wrist z = 0.51 (cy = 0.555)
        const tArm = clamp((z - 0.04) / 0.47, 0, 1);
        v = 0.14 + 0.55 * tArm;
        // Smooth seated arm vertical centerline cy(z)
        let cy;
        if (z <= 0.26) {
          cy = 0.520 - 0.065 * clamp((z - 0.04) / 0.22, 0, 1);
        } else {
          cy = 0.455 + 0.100 * clamp((z - 0.26) / 0.25, 0, 1);
        }
        // Smooth radial height offset from arm centerline -> arrow-straight racing stripe along outer midline!
        const localU = clamp(0.135 + ((y - cy) / 0.068) * 0.095, 0.02, 0.245);
        u = x < 0 ? localU : (1 - localU);
      } else {
        // Torso & shoulders: viewer-facing +Z maps right->left cleanly across u = 0.27..0.73
        const tx = clamp((x + 0.22) / 0.44, 0, 1);
        u = 0.27 + 0.46 * tx;
        v = clamp((0.79 - y) / 0.78, 0.015, 0.70);
      }
    } else if (tag < 0.50) {
      u = x < 0 ? 0.135 : 0.865;
      v = 0.86;
    } else if (tag < 0.75) {
      u = 0.355;
      v = 0.86;
    } else {
      u = 0.51;
      v = 0.86;
    }

    uv1.setXY(i, u, v);
  }
  uv1.needsUpdate = true;
  geo.userData = Object.assign({}, geo.userData, { _origExtUv1: orig, _liverySuitUv1: 3 });
}

export function prepareRigSuitUv1(skinnedMesh, colorMasks) {
  if (!skinnedMesh || !skinnedMesh.geometry) return;
  const geo = skinnedMesh.geometry;
  if (geo.attributes.uv1 && geo.userData && geo.userData._liveryRigSuitUv1 === 3) return;

  const pos = geo.attributes.position;
  const skinIdx = geo.attributes.skinIndex;
  const skinWgt = geo.attributes.skinWeight;
  const bones = skinnedMesh.skeleton && skinnedMesh.skeleton.bones ? skinnedMesh.skeleton.bones : [];

  const armBones = new Uint8Array(bones.length);
  const headBones = new Uint8Array(bones.length);
  for (let b = 0; b < bones.length; b++) {
    const nm = (bones[b] && bones[b].name) || '';
    if (/Arm|ForeArm/i.test(nm) && !/Shoulder|Hand/i.test(nm)) armBones[b] = 1;
    if (/head|neck/i.test(nm)) headBones[b] = 1;
  }

  const gloveMask = colorMasks && colorMasks.gloveMask ? colorMasks.gloveMask : null;
  const bootMask = colorMasks && colorMasks.bootMask ? colorMasks.bootMask : null;

  let uv1 = geo.attributes.uv1;
  if (!uv1) {
    uv1 = new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2);
    geo.setAttribute('uv1', uv1);
  }

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const ax = Math.abs(x);

    const gW = gloveMask ? gloveMask[i] : 0;
    const bW = bootMask ? bootMask[i] : 0;

    let armW = 0;
    let headW = 0;
    if (skinIdx && skinWgt && bones.length > 0) {
      const i0 = skinIdx.getX(i), i1 = skinIdx.getY(i), i2 = skinIdx.getZ(i), i3 = skinIdx.getW(i);
      const w0 = skinWgt.getX(i), w1 = skinWgt.getY(i), w2 = skinWgt.getZ(i), w3 = skinWgt.getW(i);
      if (armBones[i0]) armW += w0;
      if (armBones[i1]) armW += w1;
      if (armBones[i2]) armW += w2;
      if (armBones[i3]) armW += w3;
      if (headBones[i0]) headW += w0;
      if (headBones[i1]) headW += w1;
      if (headBones[i2]) headW += w2;
      if (headBones[i3]) headW += w3;
    }

    let u, v;
    if (gW > 0.5) {
      u = x < 0 ? 0.135 : 0.865;
      v = 0.86;
    } else if (bW > 0.5) {
      u = 0.655;
      v = 0.86;
    } else if (headW > 0.55 && y > 1.46) {
      u = 0.51;
      v = 0.86;
    } else if (armW > 0.42 || (ax > 0.215 && y > 0.90 && y < 1.48)) {
      // Pure-position A-pose arm axis projection (zero sculpted cloth-wrinkle normal distortion!):
      // Shoulder (±0.17, 1.35, -0.055) -> wrist (±0.46, 1.01, +0.050)
      const dx = ax - 0.165;
      const dy = 1.355 - y;
      const tArm = clamp((dx * 0.65 + dy * 0.76) / 0.435, 0, 1);
      v = 0.14 + 0.555 * tArm; // 0.14 shoulder -> 0.695 cleanly through ribbed cuff (0.60..0.72)!

      // Smooth front/back offset from arm centerline cz(tArm) -> arrow-straight racing stripe along outer ridge!
      const cz = -0.055 + 0.105 * tArm;
      const localU = clamp(0.135 + ((z - cz) / 0.068) * 0.105, 0.02, 0.245);
      u = x < 0 ? localU : (1 - localU);
    } else {
      const tx = clamp((x + 0.21) / 0.42, 0, 1);
      u = 0.27 + 0.46 * tx;
      v = clamp((1.49 - y) / 0.78, 0.015, 0.70);
    }

    uv1.setXY(i, u, v);
  }
  uv1.needsUpdate = true;
  geo.userData = Object.assign({}, geo.userData, { _liveryRigSuitUv1: 3 });
}

// ---------------------------------------------------------------------------
// Shared 11-team suit cache (1 texture + 2 ext materials + 1 rig material per team)
// ---------------------------------------------------------------------------

const suitCache = new Map();

function suitAtlasSizeFor(quality) {
  if (quality === 'low') return [256, 128];
  if (quality === 'med') return [512, 256];
  return [1024, 512];
}

export function sharedSuitFor(teamObj, opts = {}) {
  const tier = opts.quality === 'low' ? 'low' : (opts.quality === 'med' ? 'med' : 'high');
  const pal = resolveSuitPalette(teamObj);
  const teamId = (teamObj && teamObj.id) || 'generic';
  const partners = suitPartnersOf(teamObj);
  const look = teamObj ? lookOf(teamObj) : null;
  const partnerKey = SUIT_PARTNER_SLOTS.map(id => partners[id] || '').join(',') + (look ? `|${look.id || look.brand || ''}` : '');
  const cacheKey = `${teamId}|${tier}|${pal.primary}|${pal.secondary}|${pal.accent}|${pal.label}|${partnerKey}`;

  let entry = suitCache.get(cacheKey);
  if (!entry) {
    const [w, h] = suitAtlasSizeFor(tier);
    const canvas = document.createElement('canvas');
    // logo files still to be loaded are noted by withMissing(): the atlas is painted again when they are in (entry.ready)
    const paint = () => withMissing(() => { paintSuitCanvas(w, h, pal, partners, look, canvas); });
    let miss = paint();
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.flipY = false;
    tex.channel = 1;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    const maxAniso = tier === 'high' ? 8 : 4;
    if (opts.renderer && opts.renderer.capabilities && typeof opts.renderer.capabilities.getMaxAnisotropy === 'function') {
      tex.anisotropy = Math.min(maxAniso, opts.renderer.capabilities.getMaxAnisotropy());
    } else {
      tex.anisotropy = maxAniso;
    }
    tex.name = `suit-uv1-${teamId}-${w}x${h}`;
    tex.needsUpdate = true;

    entry = {
      key: cacheKey,
      teamId,
      tier,
      w,
      h,
      pal,
      tex,
      extMatWithNormal: null,
      extMatFlat: null,
      rigMat: null,
      refs: 0,
      dead: false,
      ready: null,
    };
    const made = entry;
    made.ready = !miss.size ? Promise.resolve(true) : (async () => {
      for (let pass = 0; pass < 3 && miss.size && !made.dead; pass++) {
        if (!(await loadMissing(miss))) break;
        if (made.dead) break;
        miss = paint();
        made.tex.needsUpdate = true;
      }
      return true;
    })().catch(() => false);
    suitCache.set(cacheKey, entry);
  }

  entry.refs += 1;
  let released = false;

  const getExtMaterial = (sourceMat, withNormal) => {
    if (withNormal) {
      if (!entry.extMatWithNormal) {
        const normalMap = sourceMat && sourceMat.normalMap ? sourceMat.normalMap : null;
        const normalScale = sourceMat && sourceMat.normalScale
          ? sourceMat.normalScale.clone()
          : new THREE.Vector2(0.85, 0.85);
        entry.extMatWithNormal = new THREE.MeshStandardMaterial({
          name: `SuitExtMat_${entry.teamId}_N`,
          color: 0xffffff,
          map: entry.tex,
          vertexColors: true, // preserves COLOR_0 ambient occlusion on DriverExt_Body
          normalMap,
          normalScale,
          roughness: 0.78,
          metalness: 0.04,
          envMapIntensity: 0.85,
        });
      }
      return entry.extMatWithNormal;
    }
    if (!entry.extMatFlat) {
      entry.extMatFlat = new THREE.MeshStandardMaterial({
        name: `SuitExtMat_${entry.teamId}_Flat`,
        color: 0xffffff,
        map: entry.tex,
        vertexColors: true,
        roughness: 0.80,
        metalness: 0.04,
        envMapIntensity: 0.85,
      });
    }
    return entry.extMatFlat;
  };

  return {
    suitKey: cacheKey,
    suitTexture: entry.tex,
    palette: pal,
    ready: entry.ready,
    applyExtSuit(mesh, withNormal = true) {
      if (!mesh || !mesh.geometry) return;
      prepareExtSuitUv1(mesh.geometry);
      mesh.material = getExtMaterial(mesh.material, withNormal);
    },
    applyRigSuit(skinnedMesh, colorMasks) {
      if (!skinnedMesh || !skinnedMesh.geometry) return;
      prepareRigSuitUv1(skinnedMesh, colorMasks);
      // Neutralize per-vertex albedo tint so vertexColors stays enabled with zero shader churn
      // while the shared UV1 suit atlas drives exact team panel colours.
      const colAttr = colorMasks && colorMasks.colorAttr;
      if (colAttr) {
        const arr = colAttr.array;
        for (let i = 0; i < arr.length; i++) arr[i] = 1.0;
        colAttr.needsUpdate = true;
      }
      const matOrArr = skinnedMesh.material;
      const mats = Array.isArray(matOrArr) ? matOrArr : (matOrArr ? [matOrArr] : []);
      for (let i = 0; i < mats.length; i++) {
        const mat = mats[i];
        if (!mat || !mat.isMaterial) continue;
        // Never overwrite dedicated glove shader material in [suitMat, gloveMat] arrays
        if (mats.length > 1 && (/glove/i.test(mat.name || '') || (mat.userData && mat.userData.isGlove))) continue;
        // Keep existing normalMap & roughnessMap untouched; only bind our shared UV1 albedo map!
        if (mat.map !== entry.tex) {
          mat.map = entry.tex;
          mat.needsUpdate = true;
        }
        if (mat.color) mat.color.setHex(0xffffff);
      }
    },
    release() {
      if (released) return;
      released = true;
      entry.refs -= 1;
      if (entry.refs <= 0 && !entry.dead) {
        entry.dead = true;
        suitCache.delete(entry.key);
        try { entry.tex.dispose(); } catch { /* ignore */ }
        if (entry.extMatWithNormal) {
          try { entry.extMatWithNormal.dispose(); } catch { /* ignore */ }
        }
        if (entry.extMatFlat) {
          try { entry.extMatFlat.dispose(); } catch { /* ignore */ }
        }
      }
    },
  };
}

export function suitAtlasStats() {
  let vramBytes = 0;
  for (const e of suitCache.values()) {
    vramBytes += e.w * e.h * 4 * 1.3333333;
  }
  const vramMB = +(vramBytes / (1024 * 1024)).toFixed(2);
  return {
    count: suitCache.size,
    vramMB,
    suits: suitCache.size,
    suitVramMB: vramMB,
  };
}
