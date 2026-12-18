// Drive cockpit print: one canvas atlas with every small printed thing in the cockpit (button caps, rotary scales,
// tags, thumbwheel digits, tub decals) and the live steering wheel display.
//
// createLabels({ team }) -> { texture, rect(name) -> [u0, v0, u1, v1], names }
// createDisplay() -> { texture, draw(state) }
import * as THREE from 'three';
import { brakePercent, crankRpm, revFraction, shiftFraction, shiftNow } from './instruments.js';

const FONT = '"Saira Condensed", "Arial Narrow", "Helvetica Neue", Arial, sans-serif';
const FONT_B = '"Titillium Web", "Helvetica Neue", Arial, sans-serif';

/** Waits (briefly) for the two UI fonts so canvas text is drawn with them. */
export async function fontsReady(ms = 2500) {
  try {
    if (!document.fonts || !document.fonts.load) return false;
    await Promise.race([Promise.all([document.fonts.load('700 32px "Saira Condensed"'), document.fonts.load('800 32px "Saira Condensed"'), document.fonts.load('700 32px "Titillium Web"')]), new Promise(r => setTimeout(r, ms))]);
    return true;
  } catch (e) { return false; }
}

// Button caps: [name, text, cap colour, ink]
export const CAPS = [
  ['ot', 'OT', '#8e44ec', '#fff'], ['n', 'N', '#27c24c', '#06140a'], ['p10', '+10', '#e9eef2', '#0b0b0d'], ['rch', 'RCH', '#ff7a1a', '#160a02'], ['mrk', 'MRK', '#101114', '#7fd0ff'],
  ['pit', 'PIT', '#ffd60a', '#141000'], ['rad', 'R', '#e3262e', '#fff'], ['ok', 'OK', '#f2f2f2', '#0b0b0d'], ['p1', '+1', '#f0e24a', '#141000'], ['box', 'BOX', '#ff7a1a', '#160a02'], ['drk', 'DRK', '#101114', '#9df0b0'],
  ['aero', 'AERO', '#f4f6f8', '#0b0b0d'],
];
const RING_MAIN = [['TYRE', '#f2f2f2'], ['FAIL', '#e3262e'], ['EXIT', '#27c24c'], ['BBAL', '#f2f2f2'], ['DRY', '#ffd60a'], ['DISP', '#27c24c'], ['MODE', '#f2f2f2'], ['HS', '#27c24c'], ['GAIN', '#101114'], ['DAMP', '#f2f2f2'], ['AERO', '#2a8cff'], ['SLIP', '#5bd0ff'], ['SHFT', '#f2f2f2'], ['ERS', '#ff7a1a']];
const TAGS = [['tag-mode', 'MODE', '#b138dd', '#fff'], ['tag-torque', 'TORQUE', '#2a62d4', '#fff'], ['tag-soc', 'SOC', '#0b0b0d', '#fff'], ['tag-pu', 'PU', '#0b0b0d', '#fff'], ['tag-entry', 'ENTRY', '#27c24c', '#06140a'], ['tag-bbal', 'BRAKE BAL', '#0b0b0d', '#fff'], ['tag-diff', 'DIFF', '#0b0b0d', '#fff'], ['tag-eb', 'EB', '#0b0b0d', '#fff']];

export function createLabels(o = {}) {
  const S = 2048, cv = document.createElement('canvas'); cv.width = S; cv.height = S;
  const g = cv.getContext('2d');
  g.clearRect(0, 0, S, S);
  const rects = {};
  const put = (name, x, y, w, h) => { rects[name] = [x / S, 1 - (y + h) / S, (x + w) / S, 1 - y / S]; };
  g.textAlign = 'center'; g.textBaseline = 'middle';

  // ---- button caps: 160 px cells, row 0 and 1
  CAPS.forEach(([name, text, col, ink], k) => {
    const c = 160, x = (k % 12) * c, y = Math.floor(k / 12) * c, cx = x + c / 2, cy = y + c / 2, r = c / 2 - 6;
    const grd = g.createRadialGradient(cx - r * 0.3, cy - r * 0.35, r * 0.1, cx, cy, r);
    grd.addColorStop(0, shade(col, 1.18)); grd.addColorStop(0.7, col); grd.addColorStop(1, shade(col, 0.72));
    g.fillStyle = grd; g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fill();
    g.fillStyle = ink; g.font = `800 ${text.length > 3 ? 46 : text.length > 2 ? 56 : text.length > 1 ? 72 : 96}px ${FONT}`;
    g.fillText(text, cx, cy + 4);
    put('cap-' + name, x, y, c, c);
  });

  // ---- rotary scales: numbered ring (shared by the small rotaries) and the labelled main ring. 512 px cells at y = 200
  const ringNum = (x, y, n, name) => {
    const c = 512, cx = x + c / 2, cy = y + c / 2;
    g.save(); g.translate(cx, cy);
    g.strokeStyle = '#d8dde2'; g.lineWidth = 5; g.beginPath(); g.arc(0, 0, 246, 0, Math.PI * 2); g.stroke();
    for (let k = 0; k < n; k++) {
      const a = -Math.PI / 2 + k / n * Math.PI * 2;
      g.save(); g.rotate(a + Math.PI / 2);
      g.fillStyle = '#d8dde2'; g.fillRect(-4, -246, 8, 26);
      g.fillStyle = '#ffffff'; g.font = `700 64px ${FONT}`; g.fillText(String(k + 1), 0, -186);
      g.restore();
    }
    g.restore(); put(name, x, y, c, c);
  };
  ringNum(0, 330, 12, 'ring-12'); ringNum(512, 330, 14, 'ring-14');
  {
    const x = 1024, y = 330, c = 512, cx = x + c / 2, cy = y + c / 2, n = RING_MAIN.length;
    g.save(); g.translate(cx, cy);
    for (let k = 0; k < n; k++) {
      const a0 = -Math.PI / 2 + (k - 0.5) / n * Math.PI * 2, a1 = a0 + Math.PI * 2 / n, [text, col] = RING_MAIN[k];
      g.fillStyle = col; g.beginPath(); g.arc(0, 0, 250, a0 + 0.012, a1 - 0.012); g.arc(0, 0, 150, a1 - 0.02, a0 + 0.02, true); g.closePath(); g.fill();
      g.save(); g.rotate((a0 + a1) / 2 + Math.PI / 2);
      g.fillStyle = luma(col) > 0.5 ? '#0b0b0d' : '#ffffff'; g.font = `800 50px ${FONT}`; g.fillText(text, 0, -200);
      g.restore();
    }
    g.restore(); put('ring-main', x, y, c, c);
  }

  // ---- tags: 320 x 80 cells at y = 860
  TAGS.forEach(([name, text, col, ink], k) => {
    const w = 320, h = 80, x = (k % 6) * w, y = 860 + Math.floor(k / 6) * h;
    g.fillStyle = col; rr(g, x + 6, y + 8, w - 12, h - 16, 14); g.fill();
    g.fillStyle = ink; g.font = `800 ${text.length > 6 ? 44 : 52}px ${FONT}`; g.fillText(text, x + w / 2, y + h / 2 + 3);
    put(name, x, y, w, h);
  });

  // ---- thumbwheel digit strips: 96 x 256 cells at y = 1040 (four numbers each, read along the wheel)
  for (let k = 0; k < 6; k++) {
    const w = 96, h = 256, x = k * w, y = 1040;
    g.fillStyle = '#0c0c0e'; g.fillRect(x, y, w, h);
    for (let j = 0; j < 4; j++) {
      g.fillStyle = j === 1 ? '#ffffff' : '#8f969e'; g.font = `700 54px ${FONT}`; g.fillText(String((k * 3 + j) % 12 + 1), x + w / 2, y + 34 + j * 63);
      g.fillStyle = '#3a3d42'; g.fillRect(x + 8, y + 63 * (j + 1) - 2, w - 16, 3);
    }
    put('thumb-' + k, x, y, w, h);
  }

  // ---- marks and decals: 256 px cells at y = 1320
  const cell = (k, name, draw) => { const c = 256, x = (k % 8) * c, y = 1320 + Math.floor(k / 8) * c; g.save(); g.translate(x + c / 2, y + c / 2); draw(c); g.restore(); put(name, x, y, c, c); };
  cell(0, 'decal-e', c => {                       // fire extinguisher: red E in a white disc with a red border
    g.fillStyle = '#ffffff'; g.beginPath(); g.arc(0, 0, 118, 0, 7); g.fill(); g.strokeStyle = '#d0181f'; g.lineWidth = 16; g.beginPath(); g.arc(0, 0, 108, 0, 7); g.stroke();
    g.fillStyle = '#d0181f'; g.font = `800 170px ${FONT_B}`; g.fillText('E', 0, 10);
  });
  cell(1, 'decal-n', c => {                       // neutral: red N in a white disc
    g.fillStyle = '#ffffff'; g.beginPath(); g.arc(0, 0, 118, 0, 7); g.fill(); g.fillStyle = '#d0181f'; g.font = `800 170px ${FONT_B}`; g.fillText('N', 0, 10);
  });
  cell(2, 'decal-hv', c => {                      // high voltage warning triangle
    g.fillStyle = '#ffd60a'; g.strokeStyle = '#0b0b0d'; g.lineWidth = 14; g.lineJoin = 'round';
    g.beginPath(); g.moveTo(0, -104); g.lineTo(112, 92); g.lineTo(-112, 92); g.closePath(); g.fill(); g.stroke();
    g.fillStyle = '#0b0b0d'; g.beginPath(); g.moveTo(14, -52); g.lineTo(-30, 18); g.lineTo(-2, 18); g.lineTo(-16, 70); g.lineTo(32, -4); g.lineTo(4, -4); g.closePath(); g.fill();
  });
  cell(3, 'decal-lift', c => {                    // lifting point arrow
    g.fillStyle = '#ffffff'; g.beginPath(); g.moveTo(0, -110); g.lineTo(78, -10); g.lineTo(30, -10); g.lineTo(30, 100); g.lineTo(-30, 100); g.lineTo(-30, -10); g.lineTo(-78, -10); g.closePath(); g.fill();
  });
  cell(4, 'mark-pointer', c => { g.fillStyle = '#ffffff'; rr(g, -14, -118, 28, 150, 12); g.fill(); });
  cell(5, 'mark-team', c => {
    const text = String((o.team && (o.team.short || o.team.name)) || 'DRIVE').toUpperCase().slice(0, 12);
    g.fillStyle = '#ffffff'; let fs = 110; g.font = `800 ${fs}px ${FONT}`;
    while (g.measureText(text).width > 236 && fs > 30) { fs -= 6; g.font = `800 ${fs}px ${FONT}`; }
    g.fillText(text, 0, 6);
  });
  cell(6, 'mark-fia', c => {                      // homologation label: small white print block
    g.fillStyle = '#e8eaed'; rr(g, -120, -70, 240, 140, 10); g.fill();
    g.fillStyle = '#0b0b0d'; g.font = `700 40px ${FONT_B}`; g.fillText('FIA 8862-2009', 0, -30); g.font = `600 30px ${FONT_B}`; g.fillText('NOT VALID AFTER 2031', 0, 12); g.fillText('S/N 26-0417', 0, 46);
  });
  cell(7, 'mark-belt', c => {                     // harness maker tag
    g.fillStyle = '#d0181f'; rr(g, -120, -44, 240, 88, 8); g.fill(); g.fillStyle = '#ffffff'; g.font = `800 54px ${FONT}`; g.fillText('6-POINT FHR', 0, 4);
  });

  const texture = new THREE.CanvasTexture(cv);
  texture.colorSpace = THREE.SRGBColorSpace; texture.anisotropy = o.anisotropy || 8; texture.generateMipmaps = true; texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.needsUpdate = true;
  return { texture, canvas: cv, rect: name => rects[name] || [0, 0, 0.001, 0.001], names: Object.keys(rects), dispose() { texture.dispose(); } };
}
function rr(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
function hex(c) { const n = parseInt(c.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
function shade(c, k) { const [r, g, b] = hex(c); const f = v => Math.max(0, Math.min(255, Math.round(v * k + (k > 1 ? (k - 1) * 60 : 0)))); return `rgb(${f(r)},${f(g)},${f(b)})`; }
function luma(c) { const [r, g, b] = hex(c); return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255; }

// ---------------------------------------------------------------------------------------------------------
// Steering wheel display
// ---------------------------------------------------------------------------------------------------------
const fmtLap = t => { if (t == null || !isFinite(t)) return '-:--.---'; const m = Math.floor(t / 60), s = t - m * 60; return m + ':' + (s < 10 ? '0' : '') + s.toFixed(3); };
const TYRE_NAME = { S: 'SOFT', M: 'MED', H: 'HARD', I: 'INTER', W: 'WET' }, TYRE_COL = { S: '#ff3b30', M: '#ffd60a', H: '#f2f2f7', I: '#30d158', W: '#0a84ff' };

/** The 4.3 inch PCU-8D dash display on the wheel. draw(s): s = { speed (m/s), gear, rpm (0..1 or raw RPM), delta, cur, last, best, lap, laps, pos, cars, ers 0..1, ot, aero, temps[4], wear[4], compound, fuel, bias, limiter, flag, mode, status, energy, valid } */
export function createDisplay(o = {}) {
  const W = 1024, H = 614, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  const texture = new THREE.CanvasTexture(cv);
  texture.colorSpace = THREE.SRGBColorSpace; texture.anisotropy = o.anisotropy || 8; texture.generateMipmaps = true; texture.minFilter = THREE.LinearMipmapLinearFilter;

  const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const label = (t, x, y, a = 'left', col = '#8c9eb3', sz = 26) => {
    g.fillStyle = col; g.font = `700 ${sz}px ${FONT}`; g.textAlign = a; g.fillText(t, x, y);
  };
  const value = (t, x, y, size = 48, col = '#ffffff', a = 'left', w = 800, maxW) => {
    g.fillStyle = col; g.font = `${w} ${size}px ${FONT}`; g.textAlign = a;
    if (maxW != null) g.fillText(t, x, y, maxW); else g.fillText(t, x, y);
  };
  const tagBox = (x, y, w, h, bg, fg, txt, sz = 26, border = null) => {
    g.fillStyle = bg; g.fillRect(x, y, w, h);
    if (border) { g.strokeStyle = border; g.lineWidth = 2; g.strokeRect(x + 1, y + 1, w - 2, h - 2); }
    g.fillStyle = fg; g.font = `800 ${sz}px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(txt, x + w * 0.5, y + h * 0.5 + 1, w - 12);
    g.textBaseline = 'alphabetic';
  };
  const tempCol = (t) => (t < 70 ? '#38bdf8' : t < 105 ? '#22c55e' : t < 118 ? '#f59e0b' : '#ef4444');
  const lifeCol = (l) => (l > 0.45 ? '#22c55e' : l > 0.22 ? '#f59e0b' : '#ef4444');

  function draw(s = {}) {
    const rawRpm = Number.isFinite(s.rpm) ? s.rpm : 0;
    const rpmNorm = revFraction(rawRpm);
    const rpmVal = crankRpm(rawRpm);
    const shiftFrac = shiftFraction(rawRpm);
    const shiftPeak = shiftNow(rawRpm);
    const limiter = !!s.limiter;
    const ot = !!s.ot;
    const aero = s.aero === 'straight' ? 'straight' : 'corner';
    const ers = clamp01(Number.isFinite(s.ers) ? s.ers : 0);
    const flagCol = typeof s.flag === 'string' ? s.flag.toLowerCase() : '#2ee06a';
    const isYellow = flagCol === '#ffd60a' || flagCol === '#facc15' || flagCol === 'yellow';
    const isRed = flagCol === '#ff3b30' || flagCol === '#ff5a4f' || flagCol === 'red';
    const gridLine = '#233040';

    // Pure matte TFT black motorsport canvas
    g.fillStyle = '#05070a'; g.fillRect(0, 0, W, H);
    g.textBaseline = 'alphabetic';

    // 1. Top status header strip (y = 0..54): full-bleed sharp motorsport blocks, high legibility
    g.fillStyle = limiter ? '#331e04' : isRed ? '#300a0e' : isYellow ? '#2b2205' : '#0b1017';
    g.fillRect(0, 0, W, 54);
    g.fillStyle = limiter ? '#f59e0b' : isRed ? '#ef4444' : isYellow ? '#eab308' : gridLine;
    g.fillRect(0, 52, W, 2);

    const modeTxt = limiter ? 'PIT' : String(s.mode || 'RACE').toUpperCase();
    const modeBg = limiter ? '#f59e0b' : modeTxt === 'QUALI' ? '#9333ea' : modeTxt === 'PRACTICE' ? '#0284c7' : '#15803d';
    const modeFg = limiter ? '#090b0f' : '#ffffff';
    tagBox(0, 0, 152, 52, modeBg, modeFg, modeTxt === 'PRACTICE' ? 'PRAC' : modeTxt, 32);

    value('P' + (s.pos || 1), 172, 40, 40, '#facc15', 'left', 800, 96);

    const lapStr = s.laps && isFinite(s.laps) && s.laps > 0 ? `${s.lap || 1}/${s.laps}` : String(s.lap || 1);
    label('LAP', 286, 38, 'left', '#8c9eb3', 26);
    value(lapStr, 356, 40, 38, '#f8fafc', 'left', 800, 156);

    const statusTxt = limiter ? 'PIT LIMITER' : s.status || (isRed ? 'RED FLAG' : isYellow ? 'YELLOW FLAG' : 'TRACK CLEAR');
    const statusBg = limiter ? '#f59e0b' : isRed ? '#dc2626' : isYellow ? '#eab308' : '#0d2218';
    const statusFg = (limiter || isYellow) ? '#090b0f' : isRed ? '#ffffff' : '#4ade80';
    tagBox(680, 0, 344, 52, statusBg, statusFg, statusTxt, 32);

    // 2. Crisp slim linear RPM rev sweep bar (y = 58..70) - complements physical LEDs above with full rev range
    const barX = 16, barY = 58, barW = W - 32, barH = 12;
    g.fillStyle = '#0f1621'; g.fillRect(barX, barY, barW, barH);
    const revFillW = Math.round(barW * rpmNorm);
    if (revFillW > 0) {
      if (shiftPeak) {
        g.fillStyle = '#38bdf8'; g.fillRect(barX, barY, barW, barH);
      } else {
        const w1 = Math.min(revFillW, Math.round(barW * 0.68));
        const w2 = Math.max(0, Math.min(revFillW, Math.round(barW * 0.88)) - Math.round(barW * 0.68));
        const w3 = Math.max(0, revFillW - Math.round(barW * 0.88));
        if (w1 > 0) { g.fillStyle = '#22c55e'; g.fillRect(barX, barY, w1, barH); }
        if (w2 > 0) { g.fillStyle = '#f59e0b'; g.fillRect(barX + Math.round(barW * 0.68), barY, w2, barH); }
        if (w3 > 0) { g.fillStyle = '#ef4444'; g.fillRect(barX + Math.round(barW * 0.88), barY, w3, barH); }
      }
    }
    // Crisp reference ticks along the RPM bar
    g.fillStyle = '#05070a';
    for (let k = 1; k < 10; k++) g.fillRect(barX + Math.round((barW * k) / 10), barY, 2, barH);

    // 3. Core telemetry trio (y = 76..348): crisp orthogonal LCD grid, zero noisy boxes
    g.fillStyle = gridLine;
    g.fillRect(348, 76, 2, 272);
    g.fillRect(674, 76, 2, 272);

    // Left column (x = 16..336): SPEED + RPM
    label('SPEED', 18, 108, 'left', '#8c9eb3', 26);
    label('KM/H', 334, 108, 'right', '#8c9eb3', 26);
    value(String(Math.round(Math.abs(s.speed || 0) * 3.6)), 334, 240, 166, '#ffffff', 'right', 800, 316);
    g.fillStyle = gridLine; g.fillRect(18, 258, 316, 2);
    label('RPM', 18, 326, 'left', '#8c9eb3', 28);
    value(rpmVal.toLocaleString('en-US'), 334, 330, 62, shiftPeak ? '#38bdf8' : '#e8eef5', 'right', 800, 246);

    // Center hero bay (x = 358..666, y = 78..346): GEAR
    const gearAccent = limiter ? '#f59e0b' : shiftPeak ? '#38bdf8' : ot ? '#eab308' : '#2f4054';
    g.fillStyle = '#030508'; g.fillRect(358, 78, 308, 268);
    g.strokeStyle = gearAccent; g.lineWidth = (limiter || shiftPeak || ot) ? 4 : 2;
    g.strokeRect(359, 79, 306, 266);
    const gear = s.gearText != null ? String(s.gearText) : String(s.gear ?? 'N');
    const gearCol = limiter ? '#facc15' : (gear === 'N' || gear === 'R') ? '#38bdf8' : '#ffffff';
    value(gear, 512, 304, 274, gearCol, 'center', 800, 278);
    g.fillStyle = gearAccent; g.fillRect(360, 333, 304, 11);

    // Right column (x = 688..1006): DELTA + LAP TIME
    label('DELTA', 690, 108, 'left', '#8c9eb3', 26);
    const validLap = s.valid !== false;
    if (!validLap) tagBox(870, 80, 136, 34, '#b91c1c', '#ffffff', 'INVALID', 24);

    const hasDelta = s.delta != null && isFinite(s.delta);
    const deltaFast = hasDelta && s.delta < 0;
    const dTextCol = !hasDelta ? '#64748b' : deltaFast ? '#4ade80' : '#fb7185';
    const dStr = hasDelta ? ((s.delta >= 0 ? '+' : '-') + Math.abs(s.delta).toFixed(3)) : '--.---';
    value(dStr, 1006, 206, 98, dTextCol, 'right', 800, 316);

    // Zero-centered delta gain/loss bar (y = 222..238)
    const dbX = 690, dbW = 316, dbMid = dbX + dbW * 0.5;
    g.fillStyle = '#0f1722'; g.fillRect(dbX, 222, dbW, 16);
    if (hasDelta) {
      const frac = Math.max(-1, Math.min(1, s.delta / 1.5));
      const bw = Math.abs(frac) * (dbW * 0.5 - 3);
      if (bw > 1) {
        g.fillStyle = deltaFast ? '#22c55e' : '#ef4444';
        g.fillRect(deltaFast ? dbMid - bw : dbMid, 224, bw, 12);
      }
    }
    g.fillStyle = '#cbd5e1'; g.fillRect(dbMid - 1, 219, 2, 22);

    g.fillStyle = gridLine; g.fillRect(690, 258, 316, 2);
    label('LAP', 690, 326, 'left', '#8c9eb3', 28);
    value(fmtLap(s.cur), 1006, 330, 56, validLap ? '#f8fafc' : '#fb7185', 'right', 800, 244);

    // 4. ERS battery bar & active deployment/aero band (y = 356..430)
    g.fillStyle = '#080c12'; g.fillRect(0, 356, W, 74);
    g.fillStyle = gridLine; g.fillRect(0, 356, W, 2); g.fillRect(0, 428, W, 2);

    label('ERS', 16, 404, 'left', '#8c9eb3', 25);
    const ersCol = ot ? '#facc15' : ers < 0.16 ? '#ef4444' : '#22d3ee';
    value(Math.round(ers * 100) + '%', 208, 411, 50, ersCol, 'right', 800, 122);

    // Crisp 16-segment motorsport battery gauge (x = 224..672)
    const eSegs = 16, eX0 = 224, eW = 448, eGap = 5, eSW = (eW - eGap * (eSegs - 1)) / eSegs;
    const eLit = Math.round(ers * eSegs);
    for (let k = 0; k < eSegs; k++) {
      const sx = eX0 + k * (eSW + eGap);
      g.fillStyle = k < eLit ? ersCol : '#111924';
      g.fillRect(sx, 372, eSW, 42);
    }

    // Sharp clean mode indicators (quiet matte when standby, bold high-contrast when active)
    const energyLabel = ot ? 'OVERTAKE' : s.energy === 'harvest' ? 'HARVEST' : 'DEPLOY';
    const energyBg = ot ? '#f59e0b' : s.energy === 'harvest' ? '#0e2922' : '#121b27';
    const energyFg = ot ? '#090b0f' : s.energy === 'harvest' ? '#34d399' : '#93c5fd';
    const energyBd = ot ? null : s.energy === 'harvest' ? '#1e5b4b' : '#253549';
    tagBox(690, 370, 152, 46, energyBg, energyFg, energyLabel, 26, energyBd);

    const aeroBg = aero === 'straight' ? '#0284c7' : '#121b27';
    const aeroFg = aero === 'straight' ? '#ffffff' : '#94a3b8';
    const aeroBd = aero === 'straight' ? null : '#253549';
    tagBox(854, 370, 152, 46, aeroBg, aeroFg, aero === 'straight' ? 'STRAIGHT' : 'CORNER', 26, aeroBd);

    // 5. Bottom telemetry band (y = 434..610): 4-corner tyre thermal/life matrix + BBAL/FUEL/LAST/BEST
    g.fillStyle = gridLine; g.fillRect(602, 434, 2, 176);

    // Authentic Pirelli-style compound ring badge (x = 16..118)
    const compKey = TYRE_NAME[s.compound] ? s.compound : 'S';
    const compCol = TYRE_COL[compKey] || '#ffffff';
    g.beginPath(); g.arc(64, 502, 36, 0, Math.PI * 2);
    g.fillStyle = '#0a0f16'; g.fill();
    g.strokeStyle = compCol; g.lineWidth = 10; g.stroke();
    g.fillStyle = '#ffffff'; g.font = `800 40px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(compKey, 64, 504);
    g.textBaseline = 'alphabetic';
    value(TYRE_NAME[compKey], 64, 586, 28, compCol, 'center', 800, 102);

    // Clean hairline-divided 2x2 FL / FR / RL / RR tyre matrix (x = 122..594, y = 438..604)
    g.fillStyle = gridLine;
    g.fillRect(358, 442, 2, 160);
    g.fillRect(124, 521, 468, 2);

    const tp = s.temps || [0, 0, 0, 0], wr = s.wear || [0, 0, 0, 0];
    const tyrePos = [
      { tag: 'FL', x: 124, y: 440 },
      { tag: 'FR', x: 368, y: 440 },
      { tag: 'RL', x: 124, y: 528 },
      { tag: 'RR', x: 368, y: 528 },
    ];
    for (let k = 0; k < 4; k++) {
      const { tag, x, y } = tyrePos[k];
      const temp = Number.isFinite(tp[k]) ? tp[k] : 0;
      const life = clamp01(1 - (Number.isFinite(wr[k]) ? wr[k] : 0));
      // Vertical thermal state bar on left
      g.fillStyle = tempCol(temp); g.fillRect(x, y + 6, 10, 62);
      label(tag, x + 18, y + 40, 'left', '#8c9eb3', 22);
      value(Math.round(temp) + '°', x + 158, y + 47, 44, '#ffffff', 'right', 800, 92);
      value(Math.round(life * 100) + '%', x + 228, y + 45, 28, '#cbd5e1', 'right', 700, 62);
      // Clean horizontal tyre life bar along bottom
      g.fillStyle = '#141d29'; g.fillRect(x + 18, y + 60, 210, 8);
      if (life > 0.01) {
        g.fillStyle = lifeCol(life); g.fillRect(x + 18, y + 60, Math.max(6, Math.round(210 * life)), 8);
      }
    }

    // Right lower telemetry zone (x = 616..1006): BBAL + FUEL (top), LAST + BEST (bottom)
    g.fillStyle = gridLine;
    g.fillRect(812, 440, 2, 78);
    g.fillRect(616, 524, 390, 2);

    label('BBAL', 618, 464, 'left', '#8c9eb3', 24);
    const biasVal = brakePercent(s.bias);
    value(biasVal.toFixed(1) + '%', 800, 512, 50, '#38bdf8', 'right', 800, 178);

    label('FUEL', 826, 464, 'left', '#8c9eb3', 24);
    label('KG', 1006, 464, 'right', '#6e8096', 22);
    const fuelVal = Number.isFinite(s.fuel) ? s.fuel : 0;
    value(fuelVal.toFixed(1), 1006, 512, 50, fuelVal > 0 && fuelVal < 3 ? '#fb7185' : '#ffffff', 'right', 800, 176);

    label('LAST', 618, 560, 'left', '#8c9eb3', 24);
    value(fmtLap(s.last), 1006, 563, 36, '#e2e8f0', 'right', 700, 290);
    label('BEST', 618, 600, 'left', '#c084fc', 24);
    value(fmtLap(s.best), 1006, 603, 36, '#e9d5ff', 'right', 700, 290);

    // Subtle shift-bar pulse awareness on active high-RPM shift fraction when near shift
    if (shiftFrac > 0.99 && !limiter) {
      g.strokeStyle = '#38bdf8'; g.lineWidth = 3;
      g.strokeRect(1.5, 1.5, W - 3, H - 3);
    }

    texture.needsUpdate = true;
  }
  draw({ speed: 0, gear: 1, gearText: 'N', rpm: 0, delta: null, cur: 0, last: null, best: null, lap: 1, laps: 0, pos: 1, ers: 0.6, aero: 'corner', compound: 'S', temps: [80, 80, 80, 80], wear: [0, 0, 0, 0], fuel: 0 });
  return { texture, canvas: cv, draw, dispose() { texture.dispose(); } };
}
