// Sign atlas: procedural brand-free trackside boards, gantry banners, team garage banners and distance boards
// drawn directly onto a single CanvasTexture. No external sponsor image assets are loaded.
import * as THREE from 'three';
import * as ASSETS from '../data/assets.js';
import { TEAMS } from '../data/season.js';
import { canvas } from './textures.js';
import { teamPaint, teamBoardLogo, drawWeb } from './teamlook.js';

// Original invented motorsport partner & series boards for trackside hoardings and overhead gantries.
// w = frequency weight in the deterministic trackside sequence.
// 22 boards + up to 12 teams + 2 misc/plain = 36 cells (exact 4x9 grid fit, preserves all existing keys & aspect).
export const BOARDS = [
  { key: 'corvax',     name: 'CORVAX',      sub: 'TYRES',     bg: '#d4b132', bg2: '#c29e26', fg: '#1a1b20', accent: '#a82a2c', emblem: 'tread',    reps: 2, w: 3 },
  { key: 'veridian',   name: 'VERIDIAN',    sub: 'ENERGY',    bg: '#dcdfdc', bg2: '#cfd4d0', fg: '#182b24', accent: '#1b7352', accent2: '#237f96', emblem: 'turbine',  reps: 1, w: 3 },
  { key: 'stratox',    name: 'STRATOX',     sub: 'FREIGHT',   bg: '#d6ae2c', bg2: '#c49b20', fg: '#9c2228', accent: '#9c2228', emblem: 'chevrons', reps: 2, w: 3 },
  { key: 'nordvale',   name: 'NORDVALE',    sub: '0.0',       bg: '#dddfdc', bg2: '#cfd5d0', fg: '#1a5e39', accent: '#a82d32', emblem: 'star',     reps: 1, w: 3 },
  { key: 'meridia',    name: 'MERIDIA',     sub: 'AIRWAYS',   bg: '#561b36', bg2: '#421228', fg: '#e2dfe0', accent: '#bda0ae', emblem: 'wing',     reps: 1, w: 3 },
  { key: 'nuvogrid',   name: 'NUVOGRID',    sub: 'CLOUD',     bg: '#1f2b3d', bg2: '#151e2c', fg: '#dfe2e6', accent: '#c97e2a', emblem: 'arc',      reps: 1, w: 3 },
  { key: 'krontek',    name: 'KRONTEK',     sub: '',          bg: '#a82d28', bg2: '#8e231f', fg: '#e6e4e2', accent: '#202126', emblem: 'bracket',  reps: 1, w: 3 },
  { key: 'valtrix',    name: 'VALTRIX',     sub: 'SYSTEMS',   bg: '#172d59', bg2: '#102145', fg: '#dfe4ec', accent: '#3d99bd', emblem: 'hex',      reps: 1, w: 3 },
  { key: 'dataline',   name: 'DATALINE',    sub: 'TELEMETRY', bg: '#dce0e6', bg2: '#cdd4dc', fg: '#1c4a78', accent: '#2c7eb5', emblem: 'wave',     reps: 1, w: 2 },
  { key: 'torreon',    name: 'TORREON',     sub: 'GROUP',     bg: '#ab282e', bg2: '#902025', fg: '#e6e4e4', accent: '#d8b6b9', emblem: 'spire',    reps: 1, w: 2 },
  { key: 'bluestone',  name: 'BLUESTONE',   sub: 'GLOBAL',    bg: '#235c96', bg2: '#1b4a7a', fg: '#e4e7ec', accent: '#9bbad6', emblem: 'grid',     reps: 1, w: 2 },
  { key: 'maisonlore', name: 'MAISON LORE', sub: '',          bg: '#211913', bg2: '#16110c', fg: '#d6c6a2', accent: '#b39458', emblem: 'diamond',  reps: 1, w: 2 },
  { key: 'horologe',   name: 'HOROLOGE',    sub: 'GENEVE',    bg: '#191b21', bg2: '#111217', fg: '#dfe1e4', accent: '#b02d32', emblem: 'dial',     reps: 2, w: 2 },
  { key: 'lumivex',    name: 'LUMIVEX',     sub: 'OPTICS',    bg: '#dadcd9', bg2: '#ccd0cd', fg: '#223b5c', accent: '#24757c', emblem: 'prism',    reps: 1, w: 2 },
  { key: 'czero',      name: 'C-ZERO',      sub: 'SLICK',     bg: '#cfb036', bg2: '#bd9d2a', fg: '#191a1f', accent: '#191a1f', emblem: 'ring',     reps: 2, w: 2 },
  { key: 'velodyn',    name: 'VELODYN',     sub: 'MOTORS',    bg: '#262b33', bg2: '#1b1f26', fg: '#dfe2e5', accent: '#c46432', emblem: 'piston',   reps: 1, w: 2 },
  { key: 'series',     name: 'CIRCUIT GP',  sub: 'WORLD',     bg: '#1a1c24', bg2: '#111319', fg: '#e4e5e8', accent: '#b82934', emblem: 'series',   reps: 1, w: 3 },
  { key: 'aether',     name: 'AETHER',      sub: 'AERO',      bg: '#194752', bg2: '#12363f', fg: '#dfe3e2', accent: '#c28836', emblem: 'wing',     reps: 1, w: 3 },
  { key: 'solaris',    name: 'SOLARIS',     sub: 'FUELS',     bg: '#dcdad3', bg2: '#ceccc4', fg: '#21242a', accent: '#b34c2c', emblem: 'dial',     reps: 1, w: 3 },
  { key: 'kinetix',    name: 'KINETIX',     sub: 'BRAKES',    bg: '#282c34', bg2: '#1d2027', fg: '#e0e2e5', accent: '#bd5c2e', emblem: 'hex',      reps: 1, w: 3 },
  { key: 'bellmont',   name: 'BELLMONT',    sub: 'EST. 1928', bg: '#1d4734', bg2: '#143526', fg: '#dcd2b4', accent: '#b3985a', emblem: 'diamond',  reps: 1, w: 3 },
  { key: 'orion',      name: 'ORION',       sub: 'TIMING',    bg: '#ccd1d5', bg2: '#bcc2c7', fg: '#1c2b40', accent: '#a32e33', emblem: 'wave',     reps: 1, w: 3 },
];

const COLS = 4, ROWS = 9;
const FONT_SANS = '"Helvetica Neue", Arial, sans-serif';
const FONT_SERIF = 'Georgia, "Times New Roman", serif';
const cellTeams = (list, id) => list.some(p => p.id === id);

function hashKey(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

function drawTrackedText(g, text, x, y, tracking, maxW) {
  const chars = Array.from(text);
  let total = 0;
  const widths = chars.map(ch => {
    const w = g.measureText(ch).width;
    total += w;
    return w;
  });
  total += Math.max(0, chars.length - 1) * tracking;
  const scale = total > maxW && total > 0 ? maxW / total : 1;
  g.save();
  g.translate(x, y);
  g.scale(scale, 1);
  let cx = -total * 0.5;
  g.textAlign = 'left';
  for (let i = 0; i < chars.length; i++) {
    g.fillText(chars[i], cx, 0);
    cx += widths[i] + tracking;
  }
  g.restore();
}

function drawEmblem(g, kind, cx, cy, r, fg, accent, accent2) {
  g.save();
  g.translate(cx, cy);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  switch (kind) {
    case 'series': {
      // Twin slanted speed ribbons (crimson + bright white)
      g.fillStyle = accent;
      g.beginPath();
      g.moveTo(-r * 1.35, r * 0.65);
      g.lineTo(-r * 0.45, -r * 0.68);
      g.lineTo(r * 0.95, -r * 0.68);
      g.lineTo(r * 0.65, -r * 0.24);
      g.lineTo(-r * 0.18, -r * 0.24);
      g.lineTo(-r * 0.80, r * 0.65);
      g.closePath();
      g.fill();
      g.fillStyle = fg;
      g.beginPath();
      g.moveTo(-r * 0.42, r * 0.65);
      g.lineTo(r * 0.08, -r * 0.08);
      g.lineTo(r * 1.15, -r * 0.08);
      g.lineTo(r * 0.88, r * 0.30);
      g.lineTo(r * 0.30, r * 0.30);
      g.lineTo(r * 0.05, r * 0.65);
      g.closePath();
      g.fill();
      break;
    }
    case 'tread': {
      // Crimson radial-tread arc badge
      g.strokeStyle = accent;
      g.lineWidth = r * 0.30;
      g.beginPath();
      g.arc(0, 0, r * 0.78, -Math.PI * 0.82, Math.PI * 0.68);
      g.stroke();
      g.fillStyle = fg;
      g.beginPath();
      g.arc(0, 0, r * 0.36, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = accent;
      g.fillRect(-r * 0.16, -r * 0.98, r * 1.12, r * 0.24);
      break;
    }
    case 'turbine': {
      // Three-blade geometric energy rosette
      for (let i = 0; i < 3; i++) {
        g.save();
        g.rotate((i * Math.PI * 2) / 3 - Math.PI / 6);
        g.fillStyle = i % 2 === 0 ? accent : (accent2 || accent);
        g.beginPath();
        g.moveTo(0, 0);
        g.quadraticCurveTo(r * 0.55, -r * 0.35, r * 0.92, -r * 0.05);
        g.quadraticCurveTo(r * 0.55, r * 0.42, 0, 0);
        g.fill();
        g.restore();
      }
      g.fillStyle = fg;
      g.beginPath();
      g.arc(0, 0, r * 0.22, 0, Math.PI * 2);
      g.fill();
      break;
    }
    case 'chevrons': {
      // Forward triple speed chevrons
      g.fillStyle = accent;
      for (let i = -1; i <= 1; i++) {
        const ox = i * r * 0.52;
        g.beginPath();
        g.moveTo(ox - r * 0.22, -r * 0.65);
        g.lineTo(ox + r * 0.12, -r * 0.65);
        g.lineTo(ox + r * 0.44, 0);
        g.lineTo(ox + r * 0.12, r * 0.65);
        g.lineTo(ox - r * 0.22, r * 0.65);
        g.lineTo(ox + r * 0.10, 0);
        g.closePath();
        g.fill();
      }
      break;
    }
    case 'star': {
      // Crisp 5-point compass star + thin outer ring
      g.strokeStyle = fg;
      g.lineWidth = r * 0.12;
      g.beginPath();
      g.arc(0, 0, r * 0.88, 0, Math.PI * 2);
      g.stroke();
      g.fillStyle = accent;
      g.beginPath();
      for (let i = 0; i < 10; i++) {
        const ang = -Math.PI / 2 + (i * Math.PI) / 5;
        const rad = i % 2 === 0 ? r * 0.72 : r * 0.30;
        const px = Math.cos(ang) * rad, py = Math.sin(ang) * rad;
        if (i === 0) g.moveTo(px, py); else g.lineTo(px, py);
      }
      g.closePath();
      g.fill();
      break;
    }
    case 'wing': {
      // Swept aviation wing-crescent
      g.fillStyle = fg;
      g.beginPath();
      g.moveTo(-r * 1.05, r * 0.45);
      g.quadraticCurveTo(-r * 0.15, -r * 0.88, r * 1.05, -r * 0.55);
      g.quadraticCurveTo(r * 0.15, -r * 0.18, -r * 0.55, r * 0.55);
      g.closePath();
      g.fill();
      g.fillStyle = accent;
      g.beginPath();
      g.moveTo(-r * 0.55, r * 0.62);
      g.quadraticCurveTo(r * 0.15, r * 0.08, r * 0.92, 0.05 * r);
      g.quadraticCurveTo(r * 0.20, r * 0.44, -r * 0.35, r * 0.72);
      g.closePath();
      g.fill();
      break;
    }
    case 'arc': {
      // Luminous sweep arc + dual telemetry nodes
      g.strokeStyle = accent;
      g.lineWidth = r * 0.22;
      g.beginPath();
      g.arc(0, r * 0.22, r * 0.86, Math.PI * 1.12, Math.PI * 1.88);
      g.stroke();
      g.fillStyle = fg;
      g.fillRect(-r * 0.52, -r * 0.16, r * 0.30, r * 0.68);
      g.fillRect(-r * 0.08, -r * 0.44, r * 0.30, r * 0.96);
      g.fillRect(r * 0.36, -r * 0.04, r * 0.30, r * 0.56);
      break;
    }
    case 'bracket': {
      // Geometric tech square bracket mark
      g.strokeStyle = fg;
      g.lineWidth = r * 0.24;
      g.beginPath();
      g.moveTo(-r * 0.18, -r * 0.72);
      g.lineTo(-r * 0.72, -r * 0.72);
      g.lineTo(-r * 0.72, r * 0.72);
      g.lineTo(-r * 0.18, r * 0.72);
      g.moveTo(r * 0.18, -r * 0.72);
      g.lineTo(r * 0.72, -r * 0.72);
      g.lineTo(r * 0.72, r * 0.72);
      g.lineTo(r * 0.18, r * 0.72);
      g.stroke();
      g.fillStyle = accent;
      g.fillRect(-r * 0.22, -r * 0.22, r * 0.44, r * 0.44);
      break;
    }
    case 'hex': {
      // Faceted hexagonal vault
      g.strokeStyle = accent;
      g.lineWidth = r * 0.20;
      g.beginPath();
      for (let i = 0; i < 6; i++) {
        const ang = (i * Math.PI) / 3 - Math.PI / 6;
        const px = Math.cos(ang) * r * 0.84, py = Math.sin(ang) * r * 0.84;
        if (i === 0) g.moveTo(px, py); else g.lineTo(px, py);
      }
      g.closePath();
      g.stroke();
      g.fillStyle = fg;
      g.beginPath();
      g.moveTo(0, -r * 0.45);
      g.lineTo(r * 0.42, 0);
      g.lineTo(0, r * 0.45);
      g.lineTo(-r * 0.42, 0);
      g.closePath();
      g.fill();
      break;
    }
    case 'wave': {
      // Dual telemetry waveform
      g.strokeStyle = accent;
      g.lineWidth = r * 0.22;
      g.beginPath();
      g.moveTo(-r * 0.95, r * 0.15);
      g.bezierCurveTo(-r * 0.45, -r * 0.85, -r * 0.05, r * 0.85, r * 0.45, -r * 0.35);
      g.lineTo(r * 0.95, 0);
      g.stroke();
      g.fillStyle = fg;
      g.beginPath();
      g.arc(r * 0.92, 0, r * 0.20, 0, Math.PI * 2);
      g.fill();
      break;
    }
    case 'spire': {
      // Rising twin flame/spire arcs
      g.fillStyle = fg;
      g.beginPath();
      g.moveTo(0, -r * 0.86);
      g.quadraticCurveTo(r * 0.72, -r * 0.15, r * 0.48, r * 0.72);
      g.lineTo(r * 0.08, r * 0.72);
      g.quadraticCurveTo(r * 0.22, 0, -r * 0.12, -r * 0.52);
      g.closePath();
      g.fill();
      g.fillStyle = accent;
      g.beginPath();
      g.moveTo(-r * 0.46, -r * 0.35);
      g.quadraticCurveTo(-r * 0.10, r * 0.12, -r * 0.22, r * 0.72);
      g.lineTo(-r * 0.64, r * 0.72);
      g.quadraticCurveTo(-r * 0.76, r * 0.15, -r * 0.46, -r * 0.35);
      g.closePath();
      g.fill();
      break;
    }
    case 'grid': {
      // Architectural 2x2 framed grid mark
      g.strokeStyle = fg;
      g.lineWidth = r * 0.16;
      g.strokeRect(-r * 0.76, -r * 0.76, r * 1.52, r * 1.52);
      g.fillStyle = accent;
      g.fillRect(-r * 0.54, -r * 0.54, r * 0.46, r * 0.46);
      g.fillRect(r * 0.08, r * 0.08, r * 0.46, r * 0.46);
      g.fillStyle = fg;
      g.fillRect(r * 0.08, -r * 0.54, r * 0.46, r * 0.46);
      g.fillRect(-r * 0.54, r * 0.08, r * 0.46, r * 0.46);
      break;
    }
    case 'diamond': {
      // Interlocked couture diamond monogram
      g.strokeStyle = accent;
      g.lineWidth = r * 0.14;
      g.beginPath();
      g.moveTo(0, -r * 0.85);
      g.lineTo(r * 0.85, 0);
      g.lineTo(0, r * 0.85);
      g.lineTo(-r * 0.85, 0);
      g.closePath();
      g.stroke();
      g.strokeStyle = fg;
      g.lineWidth = r * 0.10;
      g.strokeRect(-r * 0.40, -r * 0.40, r * 0.80, r * 0.80);
      break;
    }
    case 'dial': {
      // Chronograph split-second shield dial
      g.strokeStyle = fg;
      g.lineWidth = r * 0.15;
      g.beginPath();
      g.arc(0, 0, r * 0.82, 0, Math.PI * 2);
      g.stroke();
      for (let i = 0; i < 4; i++) {
        const ang = (i * Math.PI) / 2;
        g.beginPath();
        g.moveTo(Math.cos(ang) * r * 0.58, Math.sin(ang) * r * 0.58);
        g.lineTo(Math.cos(ang) * r * 0.80, Math.sin(ang) * r * 0.80);
        g.stroke();
      }
      g.strokeStyle = accent;
      g.lineWidth = r * 0.18;
      g.beginPath();
      g.moveTo(0, 0);
      g.lineTo(r * 0.44, -r * 0.42);
      g.stroke();
      g.fillStyle = fg;
      g.beginPath();
      g.arc(0, 0, r * 0.16, 0, Math.PI * 2);
      g.fill();
      break;
    }
    case 'prism': {
      // Twin-prism optical shutter
      g.fillStyle = accent;
      g.beginPath();
      g.moveTo(-r * 0.86, r * 0.58);
      g.lineTo(-r * 0.12, -r * 0.72);
      g.lineTo(r * 0.42, r * 0.58);
      g.closePath();
      g.fill();
      g.fillStyle = fg;
      g.beginPath();
      g.moveTo(-r * 0.18, r * 0.58);
      g.lineTo(r * 0.34, -r * 0.44);
      g.lineTo(r * 0.86, r * 0.58);
      g.closePath();
      g.fill();
      break;
    }
    case 'ring': {
      // Bold tire sidewall stencil ring
      g.strokeStyle = fg;
      g.lineWidth = r * 0.28;
      g.beginPath();
      g.arc(0, 0, r * 0.72, 0, Math.PI * 2);
      g.stroke();
      g.strokeStyle = '#cfb036';
      g.lineWidth = r * 0.14;
      g.beginPath();
      g.moveTo(-r * 0.96, -r * 0.28);
      g.lineTo(r * 0.96, -r * 0.28);
      g.moveTo(-r * 0.96, r * 0.28);
      g.lineTo(r * 0.96, r * 0.28);
      g.stroke();
      break;
    }
    default: {
      // Twin-piston angled chevron
      g.fillStyle = accent;
      g.beginPath();
      g.moveTo(-r * 0.82, -r * 0.55);
      g.lineTo(0, r * 0.68);
      g.lineTo(r * 0.82, -r * 0.55);
      g.lineTo(r * 0.38, -r * 0.55);
      g.lineTo(0, r * 0.10);
      g.lineTo(-r * 0.38, -r * 0.55);
      g.closePath();
      g.fill();
      g.fillStyle = fg;
      g.fillRect(-r * 0.54, -r * 0.80, r * 1.08, r * 0.16);
      break;
    }
  }
  g.restore();
}

function drawProceduralBoard(g, b, r) {
  const { x, y, w, h } = r;
  g.save();
  g.beginPath();
  g.rect(x, y, w, h);
  g.clip();

  // 1. Matte broadcast-vinyl laminated gradient across composite hoarding panel
  const grad = g.createLinearGradient(x, y, x, y + h);
  grad.addColorStop(0, b.bg);
  grad.addColorStop(1, b.bg2 || b.bg);
  g.fillStyle = grad;
  g.fillRect(x, y, w, h);

  // 2. Signature graphic trim bars (varied architectural bands per brand)
  if (b.key === 'series') {
    g.fillStyle = b.accent;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + w * 0.068, y);
    g.lineTo(x + w * 0.038, y + h);
    g.lineTo(x, y + h);
    g.closePath();
    g.fill();
    g.beginPath();
    g.moveTo(x + w * 0.962, y);
    g.lineTo(x + w, y);
    g.lineTo(x + w, y + h);
    g.lineTo(x + w * 0.932, y + h);
    g.closePath();
    g.fill();
    g.fillRect(x, y + h - 5, w, 5);
  } else if (b.key === 'corvax' || b.key === 'czero') {
    g.fillStyle = b.accent;
    g.fillRect(x, y, w, Math.max(4, h * 0.075));
    g.fillRect(x, y + h - Math.max(4, h * 0.075), w, Math.max(4, h * 0.075));
  } else if (b.key === 'aether' || b.key === 'kinetix' || b.key === 'orion') {
    // Architectural left-edge accent stripe + thin top rule
    g.fillStyle = b.accent;
    g.fillRect(x, y, Math.max(6, w * 0.022), h);
    g.fillRect(x, y, w, 3);
  } else if (b.key === 'bellmont' || b.key === 'maisonlore') {
    // Classic double-hairline motorsport hospitality rule
    g.fillStyle = b.accent;
    g.fillRect(x + w * 0.03, y + h * 0.08, w * 0.94, 1.5);
    g.fillRect(x + w * 0.03, y + h * 0.92 - 1.5, w * 0.94, 1.5);
  } else {
    g.fillStyle = b.accent;
    g.fillRect(x, y + h - 4, w, 4);
  }

  // 3. Emblem + broadcast-scale typographic lockup with generous physical margins
  const reps = b.reps || 1;
  const slotW = w / reps;
  const isSerif = b.key === 'maisonlore' || b.key === 'bellmont';
  const fontFam = isSerif ? FONT_SERIF : FONT_SANS;

  for (let k = 0; k < reps; k++) {
    const sx = x + k * slotW;
    const cy = y + h * 0.50;
    const emblemR = h * (reps === 1 ? 0.255 : 0.215);
    const padX = slotW * (reps === 1 ? 0.13 : 0.095);
    const emX = sx + padX + emblemR * 1.05;
    drawEmblem(g, b.emblem, emX, cy, emblemR, b.fg, b.accent, b.accent2);

    // Wordmark box to the right of the emblem
    const textLeft = emX + emblemR * 1.45;
    const textRight = sx + slotW - padX;
    const textMaxW = Math.max(20, textRight - textLeft);
    const textCx = (textLeft + textRight) * 0.5;
    const hasSub = Boolean(b.sub);

    const mainFs = Math.round(h * (reps === 1 ? (hasSub ? 0.37 : 0.42) : (hasSub ? 0.30 : 0.35)));
    const mainWeight = isSerif ? '600' : '800';
    const mainStyle = b.key === 'stratox' || b.key === 'corvax' || b.key === 'series' ? 'italic ' : '';
    g.font = `${mainStyle}${mainWeight} ${mainFs}px ${fontFam}`;
    g.fillStyle = b.fg;
    g.textBaseline = 'middle';
    const mainY = hasSub ? cy - h * 0.095 : cy + h * 0.01;
    drawTrackedText(g, b.name, textCx, mainY, isSerif ? mainFs * 0.14 : mainFs * 0.06, textMaxW);

    if (hasSub) {
      const subFs = Math.round(h * (reps === 1 ? 0.145 : 0.125));
      g.font = `700 ${subFs}px ${FONT_SANS}`;
      g.fillStyle = b.key === 'krontek' || b.key === 'torreon' || b.key === 'bluestone' ? b.fg : b.accent;
      if (b.key === 'corvax' || b.key === 'czero') g.fillStyle = b.fg;
      if (b.key === 'series') g.fillStyle = '#c8ccd4';
      drawTrackedText(g, b.sub, textCx, cy + h * 0.22, subFs * 0.26, textMaxW * 0.84);
    }
  }

  // 4. Physical composite aluminum hoarding panel seams (25%, 50%, 75%) + micro corner rivets
  for (const frac of [0.25, 0.5, 0.75]) {
    const px = Math.round(x + w * frac);
    g.fillStyle = 'rgba(0,0,0,0.22)';
    g.fillRect(px, y, 1, h);
    g.fillStyle = 'rgba(255,255,255,0.08)';
    g.fillRect(px + 1, y, 1, h);
  }
  g.fillStyle = 'rgba(0,0,0,0.26)';
  for (const fx of [0.02, 0.27, 0.52, 0.77, 0.98]) {
    g.fillRect(x + w * fx - 1, y + 5, 2, 2);
    g.fillRect(x + w * fx - 1, y + h - 7, 2, 2);
  }

  // 5. Subtle upper rail shadow + lower-edge track dust / rubber-marbles weathering fade
  const topShd = g.createLinearGradient(x, y, x, y + h * 0.12);
  topShd.addColorStop(0, 'rgba(0,0,0,0.24)');
  topShd.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = topShd;
  g.fillRect(x, y, w, h * 0.12);

  const botDust = g.createLinearGradient(x, y + h * 0.74, x, y + h);
  botDust.addColorStop(0, 'rgba(34,32,30,0)');
  botDust.addColorStop(1, 'rgba(34,32,30,0.26)');
  g.fillStyle = botDust;
  g.fillRect(x, y + h * 0.74, w, h * 0.26);

  // Dark aluminum top & bottom clamping flange shadow
  g.fillStyle = 'rgba(0,0,0,0.30)';
  g.fillRect(x, y, w, 2);
  g.fillRect(x, y + h - 2, w, 2);

  g.restore();
}

// paints: the teams' paint in the order of TEAMS (js/scenery/teamlook.js teamPaints); the season data when missing
export async function buildSignAtlas(quality, aniso = 4, paints = null) {
  const W = 2048, H = W / 2, cw = W / COLS, ch = Math.floor(H / ROWS);
  const c = canvas(W, H), g = c.getContext('2d');
  g.fillStyle = '#777'; g.fillRect(0, 0, W, H);
  const cells = {};
  let slot = 0;
  const next = (name, wFrac = 1) => {
    const x = (slot % COLS) * cw, y = Math.floor(slot / COLS) * ch; slot++;
    const r = { x, y, w: cw * wFrac, h: ch };
    cells[name] = r; return r;
  };
  const load = async url => { if (!url || !ASSETS.loadImage) return null; try { return await ASSETS.loadImage(url); } catch (e) { return null; } };
  const paintOf = TEAMS.map((t, i) => (paints && paints[i] && paints[i].id === t.id ? paints[i] : teamPaint(t.id, null)));
  // a team founded in the career follows the season teams (the twelfth pit box); the sheet has cells to spare
  if (paints) for (let i = TEAMS.length; i < paints.length && i < 12; i++) if (paints[i] && paints[i].id && !cellTeams(paintOf, paints[i].id)) paintOf.push(paints[i]);
  const timgs = await Promise.all(paintOf.map(p => load(teamBoardLogo(p))));

  // Procedural brand-free trackside & gantry signage
  BOARDS.forEach(b => {
    const r = next('board:' + b.key);
    drawProceduralBoard(g, b, r);
  });

  // team garage banners
  const lum = hex => { const v = parseInt(hex.slice(1), 16); return (0.299 * (v >> 16 & 255) + 0.587 * (v >> 8 & 255) + 0.114 * (v & 255)) / 255; };
  paintOf.forEach((p, i) => {
    const t = TEAMS[i] || p, r = next('team:' + p.id), img = timgs[i];
    const light = lum(p.main) > 0.62, bg = light ? p.second : p.main, bar = light ? p.main : p.second;
    g.fillStyle = bg; g.fillRect(r.x, r.y, r.w, r.h);
    // the bar along the bottom: the team's second colour, or the web stripe of its look between two hairlines
    if (p.web) drawWeb(g, p.web, r.x, r.y + r.h * 0.84, r.w, r.h * 0.16, bar);
    else { g.fillStyle = bar; g.fillRect(r.x, r.y + r.h * 0.88, r.w, r.h * 0.12); }
    const ih = r.h * (p.web ? 0.66 : 0.74), cy = p.web ? 0.42 : 0.44; let tx = r.x + r.w * 0.06;
    if (img) { const iw = ih * img.width / img.height; g.drawImage(img, tx, r.y + r.h * cy - ih / 2, iw, ih); tx += iw + r.w * 0.04; }
    g.fillStyle = p.ink && !light ? p.ink : lum(bg) > 0.62 ? '#111' : '#fff'; g.textBaseline = 'middle'; g.textAlign = 'left';
    let fs = r.h * 0.42; g.font = `700 ${fs}px ${FONT_SANS}`;
    // a team with no mark to show (a founded team before its badge is there) has its name in the middle of the banner
    const name = String(p.short || t.short || t.name || '').toUpperCase(), maxW = img ? r.x + r.w * 0.95 - tx : r.w * 0.88, m = g.measureText(name).width;
    if (m > maxW) { fs *= maxW / m; g.font = `700 ${fs}px ${FONT_SANS}`; }
    if (!img) { g.textAlign = 'center'; tx = r.x + r.w / 2; }
    g.fillText(name, tx, r.y + r.h * (cy + 0.01));
  });

  // distance boards and plain panels share the last cells
  const misc = next('misc');
  const dw = misc.w / 4;
  ['150', '100', '50'].forEach((txt, i) => {
    const x = misc.x + i * dw; cells['dist:' + txt] = { x, y: misc.y, w: dw, h: misc.h };
    const dg = g.createLinearGradient(x, misc.y, x, misc.y + misc.h);
    dg.addColorStop(0, '#e3e2dc'); dg.addColorStop(1, '#d2d0c9');
    g.fillStyle = dg; g.fillRect(x, misc.y, dw, misc.h);
    g.strokeStyle = '#181a1f'; g.lineWidth = Math.max(2, misc.h * 0.048);
    g.strokeRect(x + g.lineWidth, misc.y + g.lineWidth, dw - 2 * g.lineWidth, misc.h - 2 * g.lineWidth);
    g.strokeStyle = 'rgba(24,26,31,0.35)'; g.lineWidth = 1;
    g.strokeRect(x + g.lineWidth * 2.4, misc.y + g.lineWidth * 2.4, dw - 4.8 * g.lineWidth, misc.h - 4.8 * g.lineWidth);
    g.fillStyle = '#16181d'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `800 ${misc.h * 0.56}px ${FONT_SANS}`;
    g.fillText(txt, x + dw / 2, misc.y + misc.h * 0.54);
    // Subtle corner mounting bolts & lower road-dust shade
    g.fillStyle = 'rgba(20,22,26,0.35)';
    g.fillRect(x + 8, misc.y + 8, 3, 3); g.fillRect(x + dw - 11, misc.y + 8, 3, 3);
    g.fillRect(x + 8, misc.y + misc.h - 11, 3, 3); g.fillRect(x + dw - 11, misc.y + misc.h - 11, 3, 3);
  });
  cells['plain:white'] = { x: misc.x + 3 * dw + 4, y: misc.y + 4, w: dw - 8, h: misc.h - 8 };
  g.fillStyle = '#dfded8'; g.fillRect(misc.x + 3 * dw, misc.y, dw, misc.h);
  const pl = next('plain');
  ['#a82832', '#234c82', '#cfa92c', '#1e1f24'].forEach((col, i) => { const x = pl.x + i * pl.w / 4; g.fillStyle = col; g.fillRect(x, pl.y, pl.w / 4, pl.h); cells['plain:' + i] = { x: x + 4, y: pl.y + 4, w: pl.w / 4 - 8, h: pl.h - 8 }; });

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = aniso; tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter;
  const pad = 2;
  const resolveCell = name => {
    if (cells[name]) return cells[name];
    if (typeof name === 'string' && name.startsWith('board:')) {
      const k = name.slice(6);
      if (k.length <= 2) return cells['board:series'];
      const b = BOARDS[hashKey(k) % BOARDS.length];
      return cells['board:' + b.key];
    }
    return cells['plain:white'];
  };
  const uv = name => {
    const r = resolveCell(name);
    return [(r.x + pad) / W, 1 - (r.y + r.h - pad) / H, (r.x + r.w - pad) / W, 1 - (r.y + pad) / H];
  };
  const has = name => Boolean(cells[name] || (typeof name === 'string' && name.startsWith('board:')));
  // weighted sponsor sequence (deterministic)
  const seq = [];
  BOARDS.forEach(b => { for (let k = 0; k < b.w; k++) seq.push('board:' + b.key); });
  return { tex, uv, seq, has, canvas: c, aspect: cw / ch };
}
