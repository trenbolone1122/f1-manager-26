// Reproducible offline Node builder for:
//   1) assets/textures/controls/wheel_print.png (2048x2048) + wheel_print_1024.png (1024x1024)
//   2) assets/models/parts/steering_wheel.glb (pure glTF 2.0 binary, zero external extensions)
//
// Preserves exact structural grips, rear hub, paddles, exterior proxy LOD, Grip_L/R anchors,
// top-deck SteeringPartner slot (y = 0.0910), and driver_modeler clearance envelopes while
// substantially revamping front-face F1 switchgear geometry, shrouds, rotaries, bezel, LED brow,
// toggles, thumbwheels, and high-contrast pad-printed motorsport artwork.

globalThis.self = globalThis;
// Minimal FileReader shim for Three.js GLTFExporter binary export in Node
if (typeof globalThis.FileReader === 'undefined') {
  globalThis.FileReader = class FileReader {
    readAsArrayBuffer(blob) {
      blob.arrayBuffer().then((ab) => {
        this.result = ab;
        if (this.onloadend) this.onloadend({ target: this });
        else if (this.onload) this.onload({ target: this });
      });
    }
  };
}
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MeshoptDecoder } from '../js/vendor/meshopt/meshopt_decoder.module.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const NC = require('@napi-rs/canvas');

const OUT_GLB = path.join(ROOT, 'assets/models/parts/steering_wheel.glb');
const SRC_GLB = process.env.SRC_WHEEL_GLB ? path.resolve(process.env.SRC_WHEEL_GLB) : OUT_GLB;
const OUT_PNG_2K = path.join(ROOT, 'assets/textures/controls/wheel_print.png');
const OUT_PNG_1K = path.join(ROOT, 'assets/textures/controls/wheel_print_1024.png');

const FONT = 'sans-serif';
const MONO = 'monospace';

// ---------------------------------------------------------------------------
// 1. ATLAS LAYOUT REGISTRY (Normalized UV0 rects [u0, v0, u1, v1], flipY=false)
// ---------------------------------------------------------------------------
const ATLAS_SIZE = 2048;
const uvRect = (px, py, pw, ph, pad = 2) => [
  (px + pad) / ATLAS_SIZE,
  (py + pad) / ATLAS_SIZE,
  (px + pw - pad) / ATLAS_SIZE,
  (py + ph - pad) / ATLAS_SIZE,
];

const UV = {
  // Row 0 & 1: 12 Button cap decals (256x256 each)
  btn_OT:    uvRect(0,    0, 256, 256, 4),
  btn_N:     uvRect(256,  0, 256, 256, 4),
  btn_P10:   uvRect(512,  0, 256, 256, 4),
  btn_RCH:   uvRect(768,  0, 256, 256, 4),
  btn_MARK:  uvRect(1024, 0, 256, 256, 4),
  btn_AERO:  uvRect(1280, 0, 256, 256, 4),
  btn_PIT:   uvRect(1536, 0, 256, 256, 4),
  btn_RADIO: uvRect(1792, 0, 256, 256, 4),
  btn_OK:    uvRect(0,    256, 256, 256, 4),
  btn_M1:    uvRect(256,  256, 256, 256, 4),
  btn_BOX:   uvRect(512,  256, 256, 256, 4),
  btn_DRINK: uvRect(768,  256, 256, 256, 4),

  // Row 2: 5 Rotary detent dial rings (v = 512..1024)
  rot_0:     uvRect(0,    512, 512, 512, 2), // STRAT 12-pos central dial
  rot_1:     uvRect(512,  512, 384, 384, 2), // DIFF blue 1..12
  rot_2:     uvRect(896,  512, 384, 384, 2), // SOC orange 1..12
  rot_3:     uvRect(1280, 512, 384, 384, 2), // TORQUE green 1..12
  rot_4:     uvRect(1664, 512, 384, 384, 2), // PU MAP red 1..12

  // Row 3: Motorsport framed control nameplates (256x80 each, v = 1024..1184)
  tag_DIFF:   uvRect(0,    1024, 256, 80, 3),
  tag_SOC:    uvRect(256,  1024, 256, 80, 3),
  tag_TORQUE: uvRect(512,  1024, 256, 80, 3),
  tag_PUMAP:  uvRect(768,  1024, 256, 80, 3),
  tag_STRAT:  uvRect(1024, 1024, 256, 80, 3),
  tag_ENTRY:  uvRect(1280, 1024, 256, 80, 3),
  tag_BBAL:   uvRect(1536, 1024, 256, 80, 3),
  tag_MID:    uvRect(1792, 1024, 256, 80, 3),

  tag_EXIT:   uvRect(0,    1104, 256, 80, 3),
  tag_FAIL:   uvRect(256,  1104, 256, 80, 3),
  tag_RAIN:   uvRect(512,  1104, 256, 80, 3),
  tag_SPEC:   uvRect(768,  1104, 512, 80, 3),
  tag_PCU:    uvRect(1280, 1104, 512, 80, 3),

  // Row 4: Thumbwheel scales, rear homologation plate, paddles, LED strip (v = 1280..1536)
  scale_ENTRY: uvRect(0,    1280, 128, 256, 2),
  scale_BBAL:  uvRect(128,  1280, 128, 256, 2),
  scale_MID:   uvRect(256,  1280, 128, 256, 2),
  scale_EXIT:  uvRect(384,  1280, 128, 256, 2),
  rear_plate:  uvRect(512,  1280, 512, 256, 3),
  pad_plus:    uvRect(1024, 1280, 128, 128, 3),
  pad_minus:   uvRect(1152, 1280, 128, 128, 3),
  led_strip:   uvRect(1280, 1280, 640, 88,  2),

  // Row 5: New F1 cockpit silkscreen micro-legends (v = 1568..1824)
  marshal_L:   uvRect(0,    1568, 128, 320, 2),
  marshal_R:   uvRect(128,  1568, 128, 320, 2),
  tgl_pos:     uvRect(256,  1568, 128, 160, 2),
  bezel_top:   uvRect(384,  1568, 512, 64,  2),
  side_rail_L: uvRect(960,  1568, 96,  384, 2),
  side_rail_R: uvRect(1088, 1568, 96,  384, 2),
};

function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// ---------------------------------------------------------------------------
// 2. GENERATE ULTRA-CRISP 2048x2048 & 1024x1024 WHEEL PRINT ATLAS
// ---------------------------------------------------------------------------
function buildPrintAtlas() {
  const cv = NC.createCanvas(ATLAS_SIZE, ATLAS_SIZE);
  const g = cv.getContext('2d');
  g.clearRect(0, 0, ATLAS_SIZE, ATLAS_SIZE);
  g.textAlign = 'center';
  g.textBaseline = 'middle';

  // --- A. 12 Button Cap Decals (clean bold pad-printed motorsport typography, zero bullseye ring clutter) ---
  const drawButtonCap = (px, py, { text, sub = '', fg = '#f8fafc', subCol = null, fontSz = 96, rim = null }) => {
    const cx = px + 128, cy = py + 128;
    g.save();
    // Subtle precision tactile bevel tick only (no thick candy bullseye rings)
    if (rim) {
      g.beginPath(); g.arc(cx, cy, 98, 0, Math.PI * 2);
      g.strokeStyle = rim; g.lineWidth = 3; g.stroke();
    }
    g.font = `900 ${fontSz}px ${FONT}`;
    g.fillStyle = fg;
    g.fillText(text, cx, sub ? cy - 14 : cy + 3, 186);
    if (sub) {
      g.font = `800 32px ${FONT}`;
      g.fillStyle = subCol || fg;
      g.fillText(sub, cx, cy + 48, 146);
    }
    g.restore();
  };

  drawButtonCap(0,    0,   { text: 'OT',    sub: 'ERS', fg: '#f8fafc', subCol: '#e2e8f0', fontSz: 108, rim: 'rgba(255,255,255,0.28)' });
  drawButtonCap(256,  0,   { text: 'N',     fg: '#090b0f', fontSz: 132, rim: 'rgba(9,11,15,0.28)' });
  drawButtonCap(512,  0,   { text: '+10',   fg: '#090b0f', fontSz: 94,  rim: 'rgba(9,11,15,0.24)' });
  drawButtonCap(768,  0,   { text: 'RCH',   fg: '#090b0f', fontSz: 86,  rim: 'rgba(9,11,15,0.26)' });
  drawButtonCap(1024, 0,   { text: 'MARK',  fg: '#f8fafc', fontSz: 70,  rim: 'rgba(248,250,252,0.26)' });
  drawButtonCap(1280, 0,   { text: 'AERO',  sub: 'X/Z', fg: '#f8fafc', subCol: '#7dd3fc', fontSz: 66, rim: 'rgba(125,211,252,0.34)' });
  drawButtonCap(1536, 0,   { text: 'PIT',   sub: 'LIM', fg: '#090b0f', subCol: '#1e293b', fontSz: 96, rim: 'rgba(9,11,15,0.28)' });
  drawButtonCap(1792, 0,   { text: 'RADIO', fg: '#f8fafc', fontSz: 64,  rim: 'rgba(255,255,255,0.28)' });
  drawButtonCap(0,    256, { text: 'OK',    fg: '#090b0f', fontSz: 108, rim: 'rgba(9,11,15,0.26)' });
  drawButtonCap(256,  256, { text: '-1',    fg: '#090b0f', fontSz: 112, rim: 'rgba(9,11,15,0.28)' });
  drawButtonCap(512,  256, { text: 'BOX',   fg: '#090b0f', fontSz: 90,  rim: 'rgba(9,11,15,0.28)' });
  drawButtonCap(768,  256, { text: 'DRINK', fg: '#f8fafc', fontSz: 62,  rim: 'rgba(248,250,252,0.26)' });

  // --- B. Central STRAT 12-Position Rotary Dial (512x512 at 0, 512) ---
  // Preserves exact 12 detent indices for instruments.js (0=TYRE, 6=MODE, 10=AERO, 11=ERS)
  {
    const cx = 256, cy = 512 + 256;
    const rOut = 248, rPipIn = 232, rText = 178, rIn = 118;
    const items = [
      { lbl: 'TYRE', col: '#d8dee6' },
      { lbl: 'FAIL', col: '#dc2626' },
      { lbl: 'EXIT', col: '#16a34a' },
      { lbl: 'BBAL', col: '#d8dee6' },
      { lbl: 'DRY',  col: '#eab308' },
      { lbl: 'DISP', col: '#22c55e' },
      { lbl: 'MODE', col: '#d8dee6' },
      { lbl: 'HS',   col: '#16a34a' },
      { lbl: 'GAIN', col: '#94a3b8' },
      { lbl: 'DAMP', col: '#d8dee6' },
      { lbl: 'AERO', col: '#0ea5e9' },
      { lbl: 'ERS',  col: '#ea580c' },
    ];
    g.save();
    // Matte carbon-black anodized ring backing (transparent center hole for rotary shaft)
    g.beginPath();
    g.arc(cx, cy, rOut, 0, Math.PI * 2);
    g.arc(cx, cy, rIn, 0, Math.PI * 2, true);
    g.fillStyle = '#090c11';
    g.fill();

    // Precision machined outer & inner bezel hairlines
    g.beginPath(); g.arc(cx, cy, rOut - 2, 0, Math.PI * 2);
    g.strokeStyle = '#475569'; g.lineWidth = 3; g.stroke();
    g.beginPath(); g.arc(cx, cy, rIn + 3, 0, Math.PI * 2);
    g.strokeStyle = '#b5913c'; g.lineWidth = 4; g.stroke();

    for (let i = 0; i < 12; i++) {
      const a = -Math.PI / 2 + (i * Math.PI * 2) / 12;
      const a0 = a - Math.PI / 16;
      const a1 = a + Math.PI / 16;

      // Refined slim motorsport outer color-code arc (replaces garish carnival wedges)
      g.beginPath();
      g.arc(cx, cy, rOut - 5, a0, a1);
      g.arc(cx, cy, rPipIn, a1, a0, true);
      g.closePath();
      g.fillStyle = items[i].col;
      g.fill();

      // Fine radial divider line between detents
      const sepA = a - Math.PI / 12;
      g.beginPath();
      g.moveTo(cx + Math.cos(sepA) * (rIn + 7), cy + Math.sin(sepA) * (rIn + 7));
      g.lineTo(cx + Math.cos(sepA) * (rPipIn - 4), cy + Math.sin(sepA) * (rPipIn - 4));
      g.strokeStyle = 'rgba(148,163,184,0.28)';
      g.lineWidth = 2;
      g.stroke();

      // Crisp inner index tick aligned to rotary wing pointer
      g.beginPath();
      g.moveTo(cx + Math.cos(a) * (rIn + 6), cy + Math.sin(a) * (rIn + 6));
      g.lineTo(cx + Math.cos(a) * (rIn + 20), cy + Math.sin(a) * (rIn + 20));
      g.strokeStyle = items[i].col;
      g.lineWidth = 5;
      g.stroke();

      // Crisp upright high-contrast motorsport silkscreen legends
      const tx = cx + Math.cos(a) * rText;
      const ty = cy + Math.sin(a) * rText;
      g.fillStyle = '#f8fafc';
      g.font = `900 24px ${FONT}`;
      g.fillText(items[i].lbl, tx, ty + 1, 66);
    }
    g.restore();
  }

  // --- C. 4 Corner 12-Position Numbered Rotary Rings (384x384 each) ---
  // Precision matte-black engraved rings with slim color datum key (no thick plastic candy hoops)
  const drawNumberedRotary = (ox, oy, accentCol, hiNumCol = '#ffffff') => {
    const cx = ox + 192, cy = oy + 192;
    const rOut = 186, rIn = 108, rNum = 143;
    g.save();
    g.beginPath();
    g.arc(cx, cy, rOut, 0, Math.PI * 2);
    g.arc(cx, cy, rIn, 0, Math.PI * 2, true);
    g.fillStyle = '#090c11';
    g.fill();

    // Precision satin titanium outer rim & slim functional inner color band
    g.beginPath(); g.arc(cx, cy, rOut - 2.5, 0, Math.PI * 2);
    g.strokeStyle = '#526072'; g.lineWidth = 3; g.stroke();
    g.beginPath(); g.arc(cx, cy, rIn + 4, 0, Math.PI * 2);
    g.strokeStyle = accentCol; g.lineWidth = 5; g.stroke();

    // Top 12-o'clock datum index bar
    g.fillStyle = accentCol;
    g.fillRect(cx - 8, cy - rOut + 4, 16, 10);

    for (let i = 0; i < 12; i++) {
      const num = i === 0 ? 12 : i; // 12 at top, 1..11 clockwise
      const a = -Math.PI / 2 + (i * Math.PI * 2) / 12;
      const isMajor = (num === 12 || num === 3 || num === 6 || num === 9);

      // Crisp radial outer detent graduation tick
      g.beginPath();
      g.moveTo(cx + Math.cos(a) * (rOut - 6), cy + Math.sin(a) * (rOut - 6));
      g.lineTo(cx + Math.cos(a) * (rOut - (isMajor ? 18 : 13)), cy + Math.sin(a) * (rOut - (isMajor ? 18 : 13)));
      g.strokeStyle = isMajor ? '#f8fafc' : '#8b9cb0';
      g.lineWidth = isMajor ? 4 : 2.5;
      g.stroke();

      // Inner detent index dot
      g.beginPath();
      g.arc(cx + Math.cos(a) * (rIn + 12), cy + Math.sin(a) * (rIn + 12), isMajor ? 3.5 : 2.2, 0, Math.PI * 2);
      g.fillStyle = isMajor ? accentCol : '#94a3b8';
      g.fill();

      // Bold enlarged upright numerals for cockpit legibility
      const tx = cx + Math.cos(a) * rNum;
      const ty = cy + Math.sin(a) * rNum;
      g.fillStyle = num === 12 ? hiNumCol : '#f8fafc';
      g.font = `900 ${num >= 10 ? 33 : 37}px ${FONT}`;
      g.fillText(String(num), tx, ty + 1);
    }
    g.restore();
  };

  drawNumberedRotary(512,  512, '#3b82f6', '#93c5fd'); // DIFF
  drawNumberedRotary(896,  512, '#ea580c', '#fdba74'); // SOC
  drawNumberedRotary(1280, 512, '#16a34a', '#86efac'); // TORQUE
  drawNumberedRotary(1664, 512, '#dc2626', '#fca5a5'); // PU MAP

  // --- D. Precision Motorsport Engraved Switchgear Nameplates (Row 3: v = 1024..1184) ---
  // Sharp low-profile matte-black plaques with slim left color key (eliminates neon toy borders)
  const drawTag = (x, y, w, h, text, accentCol, fontSz = 48) => {
    g.save();
    rr(g, x + 6, y + 6, w - 12, h - 12, 4);
    g.fillStyle = '#090c11'; g.fill();
    g.strokeStyle = '#334155'; g.lineWidth = 2.5; g.stroke();
    // Crisp slim left functional color-key bar
    g.fillStyle = accentCol;
    g.fillRect(x + 9, y + 10, 12, h - 20);
    g.fillStyle = '#f8fafc';
    g.font = `900 ${fontSz}px ${FONT}`;
    g.fillText(text, x + w * 0.5 + 6, y + h * 0.5 + 2, w - 44);
    g.restore();
  };

  drawTag(0,    1024, 256, 80, 'DIFF',   '#3b82f6', 50);
  drawTag(256,  1024, 256, 80, 'SOC',    '#ea580c', 50);
  drawTag(512,  1024, 256, 80, 'TORQUE', '#16a34a', 42);
  drawTag(768,  1024, 256, 80, 'PU MAP', '#dc2626', 42);
  drawTag(1024, 1024, 256, 80, 'STRAT',  '#ca9a2e', 46);
  drawTag(1280, 1024, 256, 80, 'ENTRY',  '#22c55e', 44);
  drawTag(1536, 1024, 256, 80, 'BBAL',   '#eab308', 48);
  drawTag(1792, 1024, 256, 80, 'MID',    '#3b82f6', 50);

  drawTag(0,    1104, 256, 80, 'EXIT',   '#ea580c', 50);
  drawTag(256,  1104, 256, 80, 'FAIL',   '#dc2626', 50);
  drawTag(512,  1104, 256, 80, 'RAIN',   '#0ea5e9', 50);

  // SPEC-26 technical serial strip (512x80 at 768, 1104)
  {
    const x = 768, y = 1104, w = 512, h = 80;
    rr(g, x + 6, y + 10, w - 12, h - 20, 4);
    g.fillStyle = '#090c11'; g.fill();
    g.strokeStyle = '#334155'; g.lineWidth = 2.5; g.stroke();
    g.fillStyle = '#cbd5e1';
    g.font = `800 30px ${MONO}`;
    g.fillText('SPEC-26  //  SW-26F  S/N 014', x + w / 2, y + h / 2 + 1, w - 34);
  }
  // PCU-8D display bezel micro-strip (512x80 at 1280, 1104)
  {
    const x = 1280, y = 1104, w = 512, h = 80;
    g.fillStyle = '#94a3b8';
    g.font = `700 28px ${MONO}`;
    g.fillText('FIA PCU-8D  //  TELEMETRY', x + w / 2, y + h / 2 + 1, w - 24);
  }

  // --- E. 4 Thumbwheel Index Scales (128x256 each at v = 1280..1536) ---
  const drawThumbScale = (ox, oy, accentCol, ticks) => {
    g.save();
    rr(g, ox + 6, oy + 6, 116, 244, 4);
    g.fillStyle = '#090c11'; g.fill();
    g.strokeStyle = '#334155'; g.lineWidth = 2.5; g.stroke();
    const n = ticks.length;
    for (let i = 0; i < n; i++) {
      const yy = oy + 32 + (i * 192) / (n - 1);
      const isMid = i === Math.floor(n / 2);
      g.strokeStyle = isMid ? accentCol : '#94a3b8';
      g.lineWidth = isMid ? 6 : 3;
      g.beginPath(); g.moveTo(ox + 16, yy); g.lineTo(ox + (isMid ? 44 : 34), yy); g.stroke();
      g.fillStyle = isMid ? accentCol : '#f8fafc';
      g.font = `900 ${isMid ? 36 : 30}px ${FONT}`;
      g.fillText(ticks[i], ox + 78, yy + 1, 64);
    }
    g.restore();
  };
  drawThumbScale(0,   1280, '#22c55e', ['+', '5', '3', '1', '-']);
  drawThumbScale(128, 1280, '#eab308', ['F', '58', '56', '54', 'R']);
  drawThumbScale(256, 1280, '#3b82f6', ['+', '6', '4', '2', '-']);
  drawThumbScale(384, 1280, '#ea580c', ['+', '6', '4', '2', '-']);

  // --- F. Rear Homologation Spec Plate (512x256 at 512, 1280) ---
  {
    const x = 512, y = 1280, w = 512, h = 256;
    rr(g, x + 8, y + 8, w - 16, h - 16, 6);
    g.fillStyle = '#090c11'; g.fill();
    g.strokeStyle = '#64748b'; g.lineWidth = 4; g.stroke();
    g.fillStyle = '#e2e8f0'; g.fillRect(x + 16, y + 16, w - 32, 44);
    g.fillStyle = '#090c11'; g.font = `900 26px ${FONT}`;
    g.fillText('COMPOSITE STEERING ASSEMBLY', x + w / 2, y + 39, w - 48);
    g.fillStyle = '#f8fafc'; g.font = `700 24px ${MONO}`; g.textAlign = 'left';
    g.fillText('MODEL  : SW-26F  REV 4.2', x + 30, y + 96);
    g.fillText('SPEC   : FIA 2026 CARBON', x + 30, y + 132);
    g.fillText('TORQUE : QR LOCK 4.5 Nm', x + 30, y + 168);
    g.fillStyle = '#eab308';
    g.fillText('SERIAL : 26-014 // HOMOL', x + 30, y + 206);
    g.fillStyle = '#e2e8f0';
    const bars = [4, 2, 6, 3, 2, 5, 2, 4, 6, 2, 3, 5];
    let bx = x + 392;
    for (let i = 0; i < bars.length; i++) {
      g.fillRect(bx, y + 84, bars[i], 130);
      bx += bars[i] + 3;
    }
    g.textAlign = 'center';
  }

  // --- G. Rear Shift Paddle '+' and '-' Laser-Etched Badges ---
  const drawPaddleBadge = (ox, oy, sym) => {
    const cx = ox + 64, cy = oy + 64;
    g.beginPath(); g.arc(cx, cy, 46, 0, Math.PI * 2);
    g.fillStyle = 'rgba(9,12,17,0.72)'; g.fill();
    g.strokeStyle = '#cbd5e1'; g.lineWidth = 4; g.stroke();
    g.fillStyle = '#f8fafc'; g.font = `900 72px ${FONT}`;
    g.fillText(sym, cx, cy + 3);
  };
  drawPaddleBadge(1024, 1280, '+');
  drawPaddleBadge(1152, 1280, '-');

  // --- H. Shift-LED Precision Silkscreen RPM Scale (640x88 at 1280, 1280) ---
  // Clean engraved scale ticks & RPM markings underneath the real 15 physical LEDs (NO fake painted rainbow LED boxes!)
  {
    const x = 1280, y = 1280, w = 640, h = 88;
    const x0 = x + 22, span = w - 44;
    // Subtle slim zone hairlines aligned to the 5 green / 5 red / 5 blue physical LEDs above
    g.fillStyle = 'rgba(34,197,94,0.72)';  g.fillRect(x0, y + 18, span * (5 / 15) - 6, 4);
    g.fillStyle = 'rgba(239,68,68,0.78)';  g.fillRect(x0 + span * (5 / 15) + 3, y + 18, span * (5 / 15) - 6, 4);
    g.fillStyle = 'rgba(59,130,246,0.82)'; g.fillRect(x0 + span * (10 / 15) + 6, y + 18, span * (5 / 15) - 6, 4);
    // 15 crisp white graduation ticks aligned directly beneath each LED reflector
    for (let i = 0; i < 15; i++) {
      const tx = x0 + (i / 14) * span;
      const major = i === 0 || i === 4 || i === 9 || i === 14;
      g.fillStyle = major ? '#f8fafc' : '#94a3b8';
      g.fillRect(tx - (major ? 2 : 1), y + 8, major ? 4 : 2, major ? 26 : 16);
    }
    // Crisp motorsport RPM numerals matching SPEC_2026 shift window (~9K..12.2K)
    g.fillStyle = '#f1f5f9'; g.font = `800 24px ${MONO}`;
    const marks = [
      [0.04, '9K'],
      [0.27, '10K'],
      [0.50, '11K'],
      [0.72, '11.5K'],
      [0.93, 'SHIFT'],
    ];
    for (const [f, txt] of marks) {
      g.fillText(txt, x0 + f * span, y + 60);
    }
  }

  // --- I. Marshal Side-LED Precision Micro Legends (128x320 at 0, 1568 & 128, 1568) ---
  const drawMarshalStrip = (ox, oy, labels) => {
    const ys = [oy + 56, oy + 160, oy + 264];
    const cols = ['#eab308', '#38bdf8', '#dc2626'];
    for (let i = 0; i < 3; i++) {
      rr(g, ox + 10, ys[i] - 25, 108, 50, 4);
      g.fillStyle = '#090c11'; g.fill();
      g.strokeStyle = '#334155'; g.lineWidth = 2; g.stroke();
      g.fillStyle = cols[i];
      g.fillRect(ox + 13, ys[i] - 20, 8, 40);
      g.fillStyle = '#f8fafc'; g.font = `900 30px ${FONT}`;
      g.fillText(labels[i], ox + 68, ys[i] + 2, 86);
    }
  };
  drawMarshalStrip(0,   1568, ['YEL', 'DRS', 'RED']);
  drawMarshalStrip(128, 1568, ['VSC', 'OT',  'PIT']);

  // --- J. Toggle UP/DN position micro markers (128x160 at 256, 1568) ---
  {
    g.fillStyle = '#e2e8f0'; g.font = `900 32px ${FONT}`;
    g.fillText('▲ ON', 256 + 64, 1568 + 34);
    g.fillStyle = '#94a3b8'; g.font = `800 28px ${FONT}`;
    g.fillText('▼ OFF', 256 + 64, 1568 + 126);
  }

  // Save 2048x2048
  fs.writeFileSync(OUT_PNG_2K, cv.toBuffer('image/png'));

  // Downscale crisply to 1024x1024 for med/low tier
  const cv1k = NC.createCanvas(1024, 1024);
  const g1 = cv1k.getContext('2d');
  g1.imageSmoothingEnabled = true;
  g1.imageSmoothingQuality = 'high';
  g1.drawImage(cv, 0, 0, 1024, 1024);
  fs.writeFileSync(OUT_PNG_1K, cv1k.toBuffer('image/png'));

  console.log('Wrote wheel_print.png & wheel_print_1024.png');
}

// ---------------------------------------------------------------------------
// 3. GEOMETRY HELPERS FOR SCULPTED F1 SWITCHGEAR
// ---------------------------------------------------------------------------
function prepGeo(geo) {
  let g = geo.index ? geo.toNonIndexed() : geo.clone();
  if (!g.attributes.normal) g.computeVertexNormals();
  // Ensure every normal is strictly unit length (zero GLTFExporter warnings)
  const nAttr = g.attributes.normal;
  for (let i = 0; i < nAttr.count; i++) {
    const nx = nAttr.getX(i), ny = nAttr.getY(i), nz = nAttr.getZ(i);
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-6) nAttr.setXYZ(i, nx / len, ny / len, nz / len);
    else nAttr.setXYZ(i, 0, 0, -1);
  }
  if (!g.attributes.uv) {
    const n = g.attributes.position.count;
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  }
  for (const k of Object.keys(g.attributes)) {
    if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
  }
  return g;
}

function mergeList(geos) {
  const prepped = geos.filter(Boolean).map(prepGeo);
  if (prepped.length === 0) return null;
  const merged = mergeGeometries(prepped, false);
  for (const g of prepped) g.dispose();
  // Weld identical vertices into indexed geometry -> ~3x smaller GLB binary size!
  const indexed = mergeVertices(merged, 1e-5);
  merged.dispose();
  return indexed;
}

// Filter triangles of a mesh by centroid predicate in world space (returns BufferGeometry in world space)
function filterMeshTriangles(mesh, pred) {
  mesh.updateMatrixWorld(true);
  const src = mesh.geometry;
  const pos = src.attributes.position;
  const norm = src.attributes.normal;
  const uv = src.attributes.uv;
  const idx = src.index;
  const nTri = idx ? idx.count / 3 : pos.count / 3;
  const nmat = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);
  const v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const n = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const outP = [], outN = [], outU = [];

  for (let t = 0; t < nTri; t++) {
    for (let k = 0; k < 3; k++) {
      const vi = idx ? idx.getX(t * 3 + k) : t * 3 + k;
      v[k].fromBufferAttribute(pos, vi).applyMatrix4(mesh.matrixWorld);
      if (norm) n[k].fromBufferAttribute(norm, vi).applyMatrix3(nmat).normalize();
      else n[k].set(0, 0, -1);
    }
    const cx = (v[0].x + v[1].x + v[2].x) / 3;
    const cy = (v[0].y + v[1].y + v[2].y) / 3;
    const cz = (v[0].z + v[1].z + v[2].z) / 3;
    if (!pred(cx, cy, cz)) continue;
    for (let k = 0; k < 3; k++) {
      const vi = idx ? idx.getX(t * 3 + k) : t * 3 + k;
      outP.push(v[k].x, v[k].y, v[k].z);
      outN.push(n[k].x, n[k].y, n[k].z);
      outU.push(uv ? uv.getX(vi) : 0, uv ? uv.getY(vi) : 0);
    }
  }
  if (outP.length === 0) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(outP, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(outN, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(outU, 2));
  return g;
}

// Create a front-facing quad (normal -Z, facing driver; driver-left is +X -> u0 at +X, u1 at -X!)
// Wait: VERIFY UV orientation from existing wheel!
// In driver view (looking along +Z), +X is LEFT on screen, -X is RIGHT on screen, +Y is UP, -Y is DOWN.
// With flipY=false: v=0 is TOP of PNG, v=1 is BOTTOM of PNG; u=0 is LEFT of PNG, u=1 is RIGHT of PNG!
// So top-left corner of quad in driver view is (+X, +Y) -> (u0, v0), top-right is (-X, +Y) -> (u1, v0),
// bottom-left is (+X, -Y) -> (u0, v1), bottom-right is (-X, -Y) -> (u1, v1)!
function makeFrontDecalQuad(cx, cy, z, w, h, rect, rotZ = 0) {
  const [u0, v0, u1, v1] = rect;
  const hw = w * 0.5, hh = h * 0.5;
  const pts = [
    [ hw,  hh, u0, v0], // driver top-left
    [-hw,  hh, u1, v0], // driver top-right
    [-hw, -hh, u1, v1], // driver bottom-right
    [ hw, -hh, u0, v1], // driver bottom-left
  ];
  const c = Math.cos(rotZ), s = Math.sin(rotZ);
  const tr = pts.map(([lx, ly, u, v]) => [cx + lx * c - ly * s, cy + lx * s + ly * c, z, u, v]);
  // Winding for normal -Z: (TL -> BL -> BR) & (TL -> BR -> TR)
  const p = [
    ...tr[0].slice(0, 3), ...tr[3].slice(0, 3), ...tr[2].slice(0, 3),
    ...tr[0].slice(0, 3), ...tr[2].slice(0, 3), ...tr[1].slice(0, 3),
  ];
  const uvs = [
    tr[0][3], tr[0][4], tr[3][3], tr[3][4], tr[2][3], tr[2][4],
    tr[0][3], tr[0][4], tr[2][3], tr[2][4], tr[1][3], tr[1][4],
  ];
  const norms = [0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(norms, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  return g;
}

// Rear-facing decal quad (normal +Z, looking at rear from +Z: -X is LEFT, +X is RIGHT!)
function makeRearDecalQuad(cx, cy, z, w, h, rect) {
  const [u0, v0, u1, v1] = rect;
  const hw = w * 0.5, hh = h * 0.5;
  const pts = [
    [-hw,  hh, u0, v0],
    [ hw,  hh, u1, v0],
    [ hw, -hh, u1, v1],
    [-hw, -hh, u0, v1],
  ];
  const tr = pts.map(([lx, ly, u, v]) => [cx + lx, cy + ly, z, u, v]);
  const p = [
    ...tr[0].slice(0, 3), ...tr[3].slice(0, 3), ...tr[2].slice(0, 3),
    ...tr[0].slice(0, 3), ...tr[2].slice(0, 3), ...tr[1].slice(0, 3),
  ];
  const uvs = [
    tr[0][3], tr[0][4], tr[3][3], tr[3][4], tr[2][3], tr[2][4],
    tr[0][3], tr[0][4], tr[2][3], tr[2][4], tr[1][3], tr[1][4],
  ];
  const norms = [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(norms, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  return g;
}

// Extrude a ring/arc wall along Z from zBack to zFront (zFront < zBack toward driver)
function makeArcCollar(cx, cy, rIn, rOut, zBack, zFront, aStart = 0, aLen = Math.PI * 2, segs = 14, bevel = true) {
  const shape = new THREE.Shape();
  if (aLen >= Math.PI * 2 - 1e-4) {
    shape.absarc(0, 0, rOut, 0, Math.PI * 2, false);
    const hole = new THREE.Path();
    hole.absarc(0, 0, rIn, 0, Math.PI * 2, true);
    shape.holes.push(hole);
  } else {
    shape.absarc(0, 0, rOut, aStart, aStart + aLen, false);
    shape.absarc(0, 0, rIn, aStart + aLen, aStart, true);
    shape.closePath();
  }
  const depth = Math.max(0.0005, zBack - zFront);
  const g = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: bevel,
    bevelThickness: bevel ? Math.min(0.0004, depth * 0.16) : 0,
    bevelSize: bevel ? Math.min(0.00035, (rOut - rIn) * 0.18) : 0,
    bevelSegments: 1,
    curveSegments: Math.min(segs, 16),
  });
  g.translate(cx, cy, zFront);
  return g;
}

// Extrude rounded rectangular frame (outer box with inner rectangular cutout)
function makeRectFrame(cx, cy, outW, outH, inW, inH, zBack, zFront, rOut = 0.004, rIn = 0.002) {
  const roundedRect = (w, h, r, ccw = false) => {
    const p = ccw ? new THREE.Path() : new THREE.Shape();
    const hw = w / 2, hh = h / 2;
    p.moveTo(-hw + r, -hh);
    p.lineTo(hw - r, -hh); p.quadraticCurveTo(hw, -hh, hw, -hh + r);
    p.lineTo(hw, hh - r);  p.quadraticCurveTo(hw, hh, hw - r, hh);
    p.lineTo(-hw + r, hh); p.quadraticCurveTo(-hw, hh, -hw, hh - r);
    p.lineTo(-hw, -hh + r); p.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
    return p;
  };
  const sh = roundedRect(outW, outH, rOut, false);
  if (inW > 0 && inH > 0) sh.holes.push(roundedRect(inW, inH, rIn, true));
  const depth = Math.max(0.0005, zBack - zFront);
  const g = new THREE.ExtrudeGeometry(sh, {
    depth,
    bevelEnabled: true,
    bevelThickness: Math.min(0.00045, depth * 0.18),
    bevelSize: 0.00045,
    bevelSegments: 1,
    curveSegments: 6,
  });
  g.translate(cx, cy, zFront);
  return g;
}

// Sculpted concave/chamfered motorsport button plunger centered at (0,0,0), axis along Z
function makeButtonPlunger(r, zBack, zFront) {
  const pts = [
    new THREE.Vector2(0.0001, zFront + 0.0003),
    new THREE.Vector2(r * 0.78, zFront + 0.0001),
    new THREE.Vector2(r * 0.90, zFront),
    new THREE.Vector2(r * 1.00, zFront + 0.0009),
    new THREE.Vector2(r * 0.94, zBack),
    new THREE.Vector2(0.0001, zBack),
  ];
  const g = new THREE.LatheGeometry(pts, 18);
  g.rotateX(Math.PI / 2);
  return g;
}

// Countersunk titanium Torx fastener at (cx, cy, zSurf) facing -Z
function makeTorxScrew(cx, cy, zSurf, r = 0.0021) {
  const head = new THREE.CylinderGeometry(r, r * 1.08, 0.0012, 10);
  head.rotateX(Math.PI / 2);
  head.translate(cx, cy, zSurf - 0.0005);
  const sock = new THREE.CylinderGeometry(r * 0.48, r * 0.48, 0.0009, 6);
  sock.rotateX(Math.PI / 2);
  sock.translate(cx, cy, zSurf - 0.00085);
  return { head, sock };
}

// Sculpted F1 T-wing rotary switch centered at local (0,0,0), z in [zFront..zBack]
function makeSculptedRotary(rDrum, wingLen, wingW, zBack, zFront, accentRole) {
  const knurlParts = [];
  const plasticParts = [];
  const whiteParts = [];
  const metalParts = [];
  const accentParts = [];

  // 1. Fluted CNC knurled drum barrel (16 crisp teeth)
  const drumLen = Math.max(0.005, zBack - zFront - 0.0055);
  const drumZ0 = zBack;
  const drumZ1 = zBack - drumLen;
  const drum = new THREE.CylinderGeometry(rDrum * 0.96, rDrum, drumLen, 18);
  drum.rotateX(Math.PI / 2);
  drum.translate(0, 0, (drumZ0 + drumZ1) * 0.5);
  knurlParts.push(drum);

  const toothN = 16;
  for (let i = 0; i < toothN; i++) {
    const a = (i / toothN) * Math.PI * 2;
    const rib = new THREE.BoxGeometry(0.0009, 0.0012, drumLen * 0.88);
    rib.rotateZ(a);
    rib.translate(Math.cos(a) * (rDrum * 0.98), Math.sin(a) * (rDrum * 0.98), (drumZ0 + drumZ1) * 0.5);
    knurlParts.push(rib);
  }

  // 2. Colored anodized stepped collar at base of knob
  const collar = makeArcCollar(0, 0, rDrum * 0.92, rDrum * 1.12, zBack + 0.0005, zBack - 0.0028, 0, Math.PI * 2, 16, false);
  accentParts.push(collar);

  // 3. Sculpted pinched F1 wing-bar pointer lever (pointing toward +Y in local space before rotZ)
  const wingDepth = Math.max(0.0042, drumZ1 - zFront);
  const sh = new THREE.Shape();
  const hw = wingW * 0.5;
  const hl = wingLen * 0.5;
  sh.moveTo(0, hl + 0.0016);
  sh.lineTo(hw * 0.72, hl * 0.62);
  sh.lineTo(hw, 0);
  sh.lineTo(hw * 0.82, -hl * 0.85);
  sh.quadraticCurveTo(0, -hl * 1.05, -hw * 0.82, -hl * 0.85);
  sh.lineTo(-hw, 0);
  sh.lineTo(-hw * 0.72, hl * 0.62);
  sh.closePath();
  const wing = new THREE.ExtrudeGeometry(sh, {
    depth: wingDepth,
    bevelEnabled: true,
    bevelThickness: 0.00045,
    bevelSize: 0.0004,
    bevelSegments: 1,
    curveSegments: 6,
  });
  wing.translate(0, 0, zFront + 0.0005);
  plasticParts.push(wing);

  // 4. High-contrast luminous white pointer blade inlay running from center to tip (+Y)
  const ptrSh = new THREE.Shape();
  const pw = wingW * 0.24;
  ptrSh.moveTo(0, hl + 0.0015);
  ptrSh.lineTo(pw, hl * 0.22);
  ptrSh.lineTo(pw * 0.75, -hl * 0.12);
  ptrSh.lineTo(-pw * 0.75, -hl * 0.12);
  ptrSh.lineTo(-pw, hl * 0.22);
  ptrSh.closePath();
  const ptr = new THREE.ExtrudeGeometry(ptrSh, { depth: 0.0008, bevelEnabled: false });
  ptr.translate(0, 0, zFront - 0.00015);
  whiteParts.push(ptr);

  // 5. Center machined titanium retention hub & hex cap
  const hub = new THREE.CylinderGeometry(wingW * 0.34, wingW * 0.38, 0.0012, 12);
  hub.rotateX(Math.PI / 2);
  hub.translate(0, -hl * 0.28, zFront - 0.0001);
  metalParts.push(hub);

  return {
    knurl: mergeList(knurlParts),
    plastic: mergeList(plasticParts),
    white: mergeList(whiteParts),
    metal: mergeList(metalParts),
    accent: mergeList(accentParts),
    accentRole,
  };
}

// Sculpted knurled thumbwheel roller centered at local (0,0,0), axis along X
function makeSculptedThumbwheel(r, width, accentRole) {
  const knurlParts = [];
  const accentParts = [];
  const core = new THREE.CylinderGeometry(r * 0.94, r * 0.94, width * 0.76, 16);
  core.rotateZ(Math.PI / 2);
  knurlParts.push(core);

  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const rib = new THREE.BoxGeometry(width * 0.74, 0.00095, 0.00085);
    rib.rotateX(a);
    rib.translate(0, Math.cos(a) * r * 0.96, Math.sin(a) * r * 0.96);
    knurlParts.push(rib);
  }

  for (const sx of [-1, 1]) {
    const fl = new THREE.CylinderGeometry(r * 1.03, r * 1.03, width * 0.13, 16);
    fl.rotateZ(Math.PI / 2);
    fl.translate(sx * width * 0.43, 0, 0);
    accentParts.push(fl);
  }
  return { knurl: mergeList(knurlParts), accent: mergeList(accentParts), accentRole };
}

// ---------------------------------------------------------------------------
// 4. ASSEMBLE & EXPORT REVAMPED steering_wheel.glb
// ---------------------------------------------------------------------------
async function buildWheelGLB() {
  await MeshoptDecoder.ready;
  const buf = fs.readFileSync(SRC_GLB);
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  loader.register(() => ({ name: 'noop', loadTexture: async () => null }));
  const orig = await new Promise((res, rej) =>
    loader.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '', res, rej)
  );
  orig.scene.updateMatrixWorld(true);

  // Canonical named placeholder materials (matched by wheel.js mapRawRole via mat.name)
  const M = {};
  const mkMat = (name, hex, rough = 0.45, metal = 0.0, extra = {}) => {
    const m = new THREE.MeshStandardMaterial({ name, color: hex, roughness: rough, metalness: metal, ...extra });
    M[name] = m;
    return m;
  };
  mkMat('carbon',        0x191c22, 0.30, 0.0);
  mkMat('carbon_matte',  0x22262e, 0.62, 0.0);
  mkMat('rubber',        0x121317, 0.85, 0.0);
  mkMat('plastic',       0x16181e, 0.48, 0.0);
  mkMat('metal',         0xc4cbd6, 0.28, 0.92);
  mkMat('metal_dark',    0x2c313b, 0.38, 0.86);
  mkMat('knurl',         0x5c6370, 0.42, 0.90);
  mkMat('gold',          0xd4a438, 0.26, 0.95);
  mkMat('anodised_red',  0xc81c26, 0.32, 0.88);
  mkMat('button_red',    0xdc2620, 0.34, 0.0);
  mkMat('button_green',  0x20b848, 0.34, 0.0);
  mkMat('button_blue',   0x1e6ee6, 0.34, 0.0);
  mkMat('button_yellow', 0xf2c418, 0.34, 0.0);
  mkMat('button_white',  0xe8ecf0, 0.34, 0.0);
  mkMat('button_orange', 0xf26e16, 0.34, 0.0);
  mkMat('button_purple', 0x9038e2, 0.34, 0.0);
  mkMat('button_black',  0x181a20, 0.34, 0.0);
  mkMat('led',           0x141a20, 0.14, 0.0);
  mkMat('decal',         0xffffff, 0.40, 0.0, { transparent: true });
  mkMat('screen',        0x04060a, 0.35, 0.0);
  mkMat('glass',         0x080c12, 0.05, 0.0, { transparent: true, opacity: 0.12 });

  const root = new THREE.Group();
  root.name = 'Steering_Wheel_Root';

  const normalizeNormals = (g) => {
    const nAttr = g.attributes.normal;
    if (!nAttr) { g.computeVertexNormals(); return g; }
    const out = new Float32Array(nAttr.count * 3);
    for (let i = 0; i < nAttr.count; i++) {
      const nx = nAttr.getX(i), ny = nAttr.getY(i), nz = nAttr.getZ(i);
      const len = Math.hypot(nx, ny, nz);
      if (len > 1e-6) { out[i * 3] = nx / len; out[i * 3 + 1] = ny / len; out[i * 3 + 2] = nz / len; }
      else { out[i * 3] = 0; out[i * 3 + 1] = 0; out[i * 3 + 2] = -1; }
    }
    g.setAttribute('normal', new THREE.BufferAttribute(out, 3));
    // Also de-interleave position & uv cleanly if interleaved
    for (const attr of ['position', 'uv']) {
      const a = g.attributes[attr];
      if (a && a.isInterleavedBufferAttribute) {
        const arr = new Float32Array(a.count * a.itemSize);
        for (let i = 0; i < a.count; i++) {
          for (let j = 0; j < a.itemSize; j++) {
            arr[i * a.itemSize + j] = a.itemSize === 2 ? (j === 0 ? a.getX(i) : a.getY(i)) : (j === 0 ? a.getX(i) : j === 1 ? a.getY(i) : a.getZ(i));
          }
        }
        g.setAttribute(attr, new THREE.BufferAttribute(arr, a.itemSize));
      }
    }
    return g;
  };

  const getOrig = (name) => orig.scene.getObjectByName(name);
  const cloneMeshClean = (origMesh, matName, outName) => {
    origMesh.updateMatrixWorld(true);
    const g = origMesh.geometry.clone();
    for (const k of Object.keys(g.attributes)) {
      if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
    }
    normalizeNormals(g);
    g.applyMatrix4(origMesh.matrixWorld);
    normalizeNormals(g);
    const m = new THREE.Mesh(g, M[matName]);
    m.name = outName || origMesh.name;
    return m;
  };

  // --- 1. PRESERVED ANCHORS: Grip_L & Grip_R (exact coordinates!) ---
  const gripL = new THREE.Object3D(); gripL.name = 'Grip_L'; gripL.position.set(0.1412, -0.0080, -0.0015);
  const gripR = new THREE.Object3D(); gripR.name = 'Grip_R'; gripR.position.set(-0.1412, -0.0080, -0.0015);
  root.add(gripL, gripR);

  // --- 2. PRESERVED EXTERIOR LOD PROXY ---
  const proxyGrp = new THREE.Group(); proxyGrp.name = 'Wheel_ExteriorProxy';
  proxyGrp.add(cloneMeshClean(getOrig('Wheel_ExteriorProxy_1'), 'carbon', 'Wheel_ExteriorProxy_1'));
  proxyGrp.add(cloneMeshClean(getOrig('Wheel_ExteriorProxy_2'), 'rubber', 'Wheel_ExteriorProxy_2'));
  root.add(proxyGrp);

  // --- 3. PRESERVED LIVE DISPLAY & AR GLASS ---
  root.add(cloneMeshClean(getOrig('Wheel_Screen'), 'screen', 'Wheel_Screen'));
  root.add(cloneMeshClean(getOrig('Wheel_Screen_Glass'), 'glass', 'Wheel_Screen_Glass'));

  // --- 4. PRESERVED 21 SHIFT + MARSHAL LED LENSES ---
  for (let i = 0; i < 15; i++) {
    const nm = `Wheel_LED_${String(i).padStart(2, '0')}`;
    root.add(cloneMeshClean(getOrig(nm), 'led', nm));
  }
  for (const side of ['L', 'R']) {
    for (let i = 0; i < 3; i++) {
      const nm = `Wheel_LED_${side}${i}`;
      root.add(cloneMeshClean(getOrig(nm), 'led', nm));
    }
  }

  // --- 5. PRESERVED LIVE REAR PADDLES & CLUTCHES (with crisp new '+'/'-' UV mapping!) ---
  const cloneLiveGroup = (name, decalRect = null) => {
    const src = getOrig(name);
    src.updateMatrixWorld(true);
    const grp = new THREE.Group();
    grp.name = name;
    grp.position.copy(src.position);
    grp.rotation.copy(src.rotation);
    grp.scale.copy(src.scale);
    for (const c of src.children) {
      if (!c.isMesh) continue;
      const mn = ((Array.isArray(c.material) ? c.material[0]?.name : c.material?.name) || '').split('.')[0];
      const g = c.geometry.clone();
      for (const k of Object.keys(g.attributes)) {
        if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
      }
      normalizeNormals(g);
      if (mn === 'decal' && decalRect) {
        const uv = g.attributes.uv;
        let uMin = 9, uMax = -9, vMin = 9, vMax = -9;
        for (let i = 0; i < uv.count; i++) {
          uMin = Math.min(uMin, uv.getX(i)); uMax = Math.max(uMax, uv.getX(i));
          vMin = Math.min(vMin, uv.getY(i)); vMax = Math.max(vMax, uv.getY(i));
        }
        const [nu0, nv0, nu1, nv1] = decalRect;
        for (let i = 0; i < uv.count; i++) {
          const tu = (uv.getX(i) - uMin) / Math.max(1e-6, uMax - uMin);
          const tv = (uv.getY(i) - vMin) / Math.max(1e-6, vMax - vMin);
          uv.setXY(i, nu0 + tu * (nu1 - nu0), nv0 + tv * (nv1 - nv0));
        }
      }
      const m = new THREE.Mesh(g, M[mn] || M.carbon);
      m.name = c.name;
      grp.add(m);
    }
    return grp;
  };
  root.add(
    cloneLiveGroup('Paddle_Up', UV.pad_plus),
    cloneLiveGroup('Paddle_Down', UV.pad_minus),
    cloneLiveGroup('Clutch_L'),
    cloneLiveGroup('Clutch_R')
  );

  // --- 6. SCULPTED STATIC BODY & FRONT HARDWARE ---
  const staticGrp = new THREE.Group();
  staticGrp.name = 'Wheel_Static_Body';

  // Keep untouched base carbon shell, rubber grips, rear matte housing, rear QR red ring
  // All filters are strict Z/X partitions so re-running this script against its own output is 100% idempotent.
  const carbonParts = [filterMeshTriangles(getOrig('Wheel_Static_Body_1'), () => true)];
  const carbonMatteParts = [filterMeshTriangles(getOrig('Wheel_Static_Body_11'), (_x, _y, cz) => cz >= 0.0)];
  const rubberParts = [filterMeshTriangles(getOrig('Wheel_Static_Body_3'), () => true)];
  // Keep thumbwheel side pods from original plastic (|x| > 0.090) so grip junction stays 100% seamless
  const plasticParts = [filterMeshTriangles(getOrig('Wheel_Static_Body_2'), (cx) => Math.abs(cx) > 0.090)];
  // Keep rear parts (cz >= -0.002) of metal_dark, metal, gold (rear shifter housings, QR pins, screws)
  const metalDarkParts = [filterMeshTriangles(getOrig('Wheel_Static_Body_4'), (_x, _y, cz) => cz >= -0.002)];
  const metalParts = [filterMeshTriangles(getOrig('Wheel_Static_Body_5'), (_x, _y, cz) => cz >= -0.002)];
  const goldParts = [filterMeshTriangles(getOrig('Wheel_Static_Body_6'), (_x, _y, cz) => cz >= -0.002)];
  const anodRedParts = [filterMeshTriangles(getOrig('Wheel_Static_Body_12'), () => true)];

  // A. Sculpted Recessed Display Bezel + Subtle Anti-Glare Hood Brow
  // Screen is 0.0975 x 0.0585 centered at (0, 0.0345, -0.0142) -> y in [0.00525..0.06375]
  carbonMatteParts.push(makeRectFrame(0, 0.0345, 0.1086, 0.0668, 0.0992, 0.0602, -0.0135, -0.0185, 0.0040, 0.0016));
  metalDarkParts.push(makeRectFrame(0, 0.0345, 0.1020, 0.0626, 0.0976, 0.0586, -0.0140, -0.0176, 0.0020, 0.0008));
  // Subtle sculpted upper display anti-glare visor lip (y = 0.0672..0.0694, cleanly below LED strip at 0.0735)
  {
    const hood = new THREE.BoxGeometry(0.102, 0.0022, 0.0040);
    hood.translate(0, 0.0678, -0.0191);
    carbonMatteParts.push(hood);
  }

  // B. Sculpted Stepped Shift-LED Bridge (Wheel_LED_Bar) + 21 Machined Optical Reflector Cups
  const ledBarParts = [];
  {
    // Main bridge housing around 15 shift LEDs (y = 0.0748..0.0868, x = -0.0535..+0.0535)
    const barBody = makeRectFrame(0, 0.0808, 0.1070, 0.0124, 0, 0, -0.0136, -0.0194, 0.0032, 0);
    ledBarParts.push(barBody);
    // Subtle top glare-baffle visor lip over the 15 LEDs (y = 0.0866, z = -0.0216, still below y=0.0910 top deck!)
    const baffle = new THREE.BoxGeometry(0.1010, 0.0020, 0.0036);
    baffle.translate(0, 0.0864, -0.0204);
    ledBarParts.push(baffle);
  }
  const ledBarMesh = new THREE.Mesh(mergeList(ledBarParts), M.plastic);
  ledBarMesh.name = 'Wheel_LED_Bar';
  root.add(ledBarMesh);

  // Side marshal LED vertical chamfered pods (flanking screen at x = ±0.0592, width 0.0084 -> outer edge 0.0634)
  for (const sx of [1, -1]) {
    const pod = makeRectFrame(sx * 0.0592, 0.0380, 0.0084, 0.0366, 0, 0, -0.0136, -0.0180, 0.0024, 0);
    carbonMatteParts.push(pod);
  }

  // 21 Individual recessed chamfered aluminum optical reflector cups (Wheel_LED_Reflectors)
  const reflParts = [];
  for (let i = 0; i < 15; i++) {
    const x = 0.0452 - i * (0.0904 / 14);
    reflParts.push(makeArcCollar(x, 0.0808, 0.00215, 0.00295, -0.0184, -0.0200, 0, Math.PI * 2, 12, false));
  }
  for (const sx of [1, -1]) {
    for (const y of [0.0500, 0.0380, 0.0260]) {
      reflParts.push(makeArcCollar(sx * 0.0592, y, 0.00205, 0.00295, -0.0176, -0.0191, 0, Math.PI * 2, 12, false));
    }
  }
  const reflMesh = new THREE.Mesh(mergeList(reflParts), M.metal);
  reflMesh.name = 'Wheel_LED_Reflectors';
  root.add(reflMesh);

  // C. Layered Sculpted Carbon Control Deck Relief Sub-Plates (depth & motorsport craftsmanship!)
  // Lower rotary console sub-plate (cleanly inset behind rotary dial decals at z = -0.0150)
  carbonMatteParts.push(makeRectFrame(0, -0.0432, 0.1190, 0.0750, 0, 0, -0.0134, -0.0148, 0.0075, 0));
  // Left & right button bank chamfered bolster plates (inner edge 0.0696 leaves clean channel for marshal labels; outer edge <= 0.0882!)
  for (const sx of [1, -1]) {
    const bolster = makeRectFrame(sx * 0.0786, 0.0085, 0.0178, 0.1300, 0, 0, -0.0134, -0.0149, 0.0065, 0);
    carbonMatteParts.push(bolster);
  }

  // D. 16 Countersunk Machined Titanium Torx Perimeter Bolts
  const screwCoords = [
    // Display bezel 4 corners
    [ 0.0510,  0.0650, -0.0185], [-0.0510,  0.0650, -0.0185],
    [ 0.0510,  0.0040, -0.0185], [-0.0510,  0.0040, -0.0185],
    // Upper brow flanking LED bar
    [ 0.0595,  0.0810, -0.0140], [-0.0595,  0.0810, -0.0140],
    // Outer switch bank top/mid/bottom mounts
    [ 0.0642,  0.0715, -0.0140], [-0.0642,  0.0715, -0.0140],
    [ 0.0642, -0.0055, -0.0140], [-0.0642, -0.0055, -0.0140],
    [ 0.0630, -0.0615, -0.0140], [-0.0630, -0.0615, -0.0140],
    // Lower carbon chassis perimeter
    [ 0.0240, -0.0772, -0.0148], [-0.0240, -0.0772, -0.0148],
    [ 0.0555, -0.0748, -0.0148], [-0.0555, -0.0748, -0.0148],
  ];
  for (const [sx, sy, sz] of screwCoords) {
    const { head, sock } = makeTorxScrew(sx, sy, sz, 0.0019);
    metalParts.push(head);
    metalDarkParts.push(sock);
  }

  // E. 12 Precision Sculpted Buttons + CNC Anodized Collars + Anti-Accident 3D Protective Shrouds
  // Strictly respects driver_modeler clearance: outer edge |x| <= 0.0890, front z >= -0.0245!
  const BUTTON_SPECS = [
    // Left bank (+X, driver's left)
    { name: 'Button_OT',    pos: [ 0.0785,  0.0620, -0.0185], r: 0.0069, role: 'button_purple', uv: UV.btn_OT,    shroud: true,  shroudOpenAngle: -Math.PI * 0.25 },
    { name: 'Button_N',     pos: [ 0.0795,  0.0405, -0.0184], r: 0.0059, role: 'button_green',  uv: UV.btn_N,     shroud: true,  shroudOpenAngle: -Math.PI * 0.50 },
    { name: 'Button_P10',   pos: [ 0.0805,  0.0195, -0.0184], r: 0.0058, role: 'button_white',  uv: UV.btn_P10,   shroud: false },
    { name: 'Button_RCH',   pos: [ 0.0800, -0.0025, -0.0184], r: 0.0058, role: 'button_orange', uv: UV.btn_RCH,   shroud: false },
    { name: 'Button_MARK',  pos: [ 0.0785, -0.0245, -0.0184], r: 0.0058, role: 'button_blue',   uv: UV.btn_MARK,  shroud: false },
    { name: 'Button_AERO',  pos: [ 0.0755, -0.0465, -0.0184], r: 0.0058, role: 'button_black',  uv: UV.btn_AERO,  shroud: false },
    // Right bank (-X, driver's right)
    { name: 'Button_PIT',   pos: [-0.0785,  0.0620, -0.0185], r: 0.0069, role: 'button_yellow', uv: UV.btn_PIT,   shroud: true,  shroudOpenAngle: Math.PI * 1.25 },
    { name: 'Button_RADIO', pos: [-0.0795,  0.0405, -0.0184], r: 0.0059, role: 'button_red',    uv: UV.btn_RADIO, shroud: true,  shroudOpenAngle: Math.PI * 1.50 },
    { name: 'Button_OK',    pos: [-0.0805,  0.0195, -0.0184], r: 0.0058, role: 'button_white',  uv: UV.btn_OK,    shroud: true,  shroudOpenAngle: Math.PI * 1.50 },
    { name: 'Button_M1',    pos: [-0.0800, -0.0025, -0.0184], r: 0.0058, role: 'button_yellow', uv: UV.btn_M1,    shroud: false },
    { name: 'Button_BOX',   pos: [-0.0785, -0.0245, -0.0184], r: 0.0058, role: 'button_orange', uv: UV.btn_BOX,   shroud: true,  shroudOpenAngle: Math.PI * 1.50 },
    { name: 'Button_DRINK', pos: [-0.0755, -0.0465, -0.0184], r: 0.0058, role: 'button_blue',   uv: UV.btn_DRINK, shroud: false },
  ];

  for (const b of BUTTON_SPECS) {
    const [bx, by, bz] = b.pos;
    // Static machined bezel socket around button plunger (strict |x| <= 0.0882 + bevel <= 0.0887 < 0.0890)
    const collarOut = Math.min(b.r + 0.0015, 0.0881 - Math.abs(bx));
    metalDarkParts.push(makeArcCollar(bx, by, b.r + 0.00035, collarOut, -0.0145, -0.0196, 0, Math.PI * 2, 16));
    // Machined silver micro-chamfer ring on top of bezel
    metalParts.push(makeArcCollar(bx, by, b.r + 0.00045, Math.min(b.r + 0.0010, collarOut), -0.0190, -0.0199, 0, Math.PI * 2, 14, false));

    // Sculpted 3D protective F1 anti-accident horseshoe shroud on critical buttons (matte milled carbon)
    if (b.shroud) {
      const shIn = collarOut - 0.0002;
      const shOut = Math.min(b.r + 0.0023, 0.0882 - Math.abs(bx));
      if (shOut > shIn + 0.00035) {
        // 270-degree guard wall rising to z = -0.0233 (with bevel -0.0237 >= -0.0245 limit!)
        const aStart = (b.shroudOpenAngle || 0) + Math.PI * 0.22;
        const aLen = Math.PI * 1.56;
        carbonMatteParts.push(makeArcCollar(bx, by, shIn, shOut, -0.0145, -0.0233, aStart, aLen, 14));
      }
    }

    // Live animated Button_* group (moves along +Z on wheel.press(name, true))
    const grp = new THREE.Group();
    grp.name = b.name;
    grp.position.set(bx, by, bz);
    // Local plunger from zFront = -0.0038 (world -0.0223) to zBack = +0.0036 (world -0.0148)
    const capGeo = makeButtonPlunger(b.r, 0.0036, -0.0038);
    const capMesh = new THREE.Mesh(capGeo, M[b.role]);
    capMesh.name = `${b.name}_1`;
    // Crisp high-res legend quad sitting 0.16mm off the flat concave center
    const dSize = b.r * 1.88;
    const decGeo = makeFrontDecalQuad(0, 0, -0.00395, dSize, dSize, b.uv);
    const decMesh = new THREE.Mesh(decGeo, M.decal);
    decMesh.name = `${b.name}_2`;
    grp.add(capMesh, decMesh);
    root.add(grp);
  }

  // F. 5 Authentic F1 Wing-Lever Multi-Position Rotaries (Rotary_0..4)
  // Sleeker drum diameters keep EVERY dial legend & numeral 100% unobstructed from driver eye!
  const ROTARY_SPECS = [
    { name: 'Rotary_0', pos: [ 0.0000, -0.0470, -0.0236], rotZ:  Math.PI / 6,      rDrum: 0.0086, wingLen: 0.0228, wingW: 0.0068, zBack: 0.0086, zFront: -0.0076, accent: 'gold' },
    { name: 'Rotary_1', pos: [ 0.0378, -0.0207, -0.0226], rotZ: -Math.PI / 3,      rDrum: 0.0072, wingLen: 0.0176, wingW: 0.0054, zBack: 0.0076, zFront: -0.0068, accent: 'button_blue' },
    { name: 'Rotary_2', pos: [-0.0378, -0.0207, -0.0226], rotZ:  Math.PI / 6,      rDrum: 0.0072, wingLen: 0.0176, wingW: 0.0054, zBack: 0.0076, zFront: -0.0068, accent: 'button_orange' },
    { name: 'Rotary_3', pos: [ 0.0381, -0.0620, -0.0226], rotZ:  Math.PI / 2,      rDrum: 0.0072, wingLen: 0.0176, wingW: 0.0054, zBack: 0.0076, zFront: -0.0068, accent: 'button_green' },
    { name: 'Rotary_4', pos: [-0.0381, -0.0620, -0.0226], rotZ: -Math.PI * 2 / 3,  rDrum: 0.0072, wingLen: 0.0176, wingW: 0.0054, zBack: 0.0076, zFront: -0.0068, accent: 'button_red' },
  ];
  const staticRotAccents = { button_blue: [], button_orange: [], button_green: [], button_red: [] };

  for (const r of ROTARY_SPECS) {
    const [rx, ry, rz] = r.pos;
    // Recessed CNC mounting well around rotary base on lower console plate (cleanly inside dial inner ring!)
    metalDarkParts.push(makeArcCollar(rx, ry, r.rDrum * 1.02, r.rDrum * 1.18, -0.0144, -0.0160, 0, Math.PI * 2, 16, false));
    if (r.accent === 'gold') {
      goldParts.push(makeArcCollar(rx, ry, r.rDrum * 1.00, r.rDrum * 1.14, -0.0154, -0.0168, 0, Math.PI * 2, 16, false));
    } else {
      staticRotAccents[r.accent].push(makeArcCollar(rx, ry, r.rDrum * 1.00, r.rDrum * 1.14, -0.0152, -0.0164, 0, Math.PI * 2, 16, false));
    }

    const parts = makeSculptedRotary(r.rDrum, r.wingLen, r.wingW, r.zBack, r.zFront, r.accent);
    const grp = new THREE.Group();
    grp.name = r.name;
    grp.position.set(rx, ry, rz);
    grp.rotation.set(0, 0, r.rotZ);
    const m1 = new THREE.Mesh(parts.knurl, M.knurl);          m1.name = `${r.name}_1`;
    const m2 = new THREE.Mesh(parts.plastic, M.plastic);      m2.name = `${r.name}_2`;
    const m3 = new THREE.Mesh(parts.white, M.button_white);   m3.name = `${r.name}_3`;
    const m4 = new THREE.Mesh(parts.metal, M.metal);          m4.name = `${r.name}_4`;
    const m5 = new THREE.Mesh(parts.accent, M[r.accent]);     m5.name = `${r.name}_5`;
    grp.add(m1, m2, m3, m4, m5);
    root.add(grp);
  }

  // G. 2 Machined Aircraft Toggle Switches with Twin Metal Flip-Guards (Toggle_0 FAIL, Toggle_1 RAIN)
  const TOGGLE_SPECS = [
    { name: 'Toggle_0', pos: [ 0.0115, -0.0145, -0.0152], tilt:  0.32, tipRole: 'button_red' },
    { name: 'Toggle_1', pos: [-0.0115, -0.0145, -0.0152], tilt: -0.32, tipRole: 'button_blue' },
  ];
  for (const tg of TOGGLE_SPECS) {
    const [tx, ty, tz] = tg.pos;
    // Hex mounting nut + threaded collar seated cleanly on console
    const hexNut = new THREE.CylinderGeometry(0.0036, 0.0036, 0.0022, 6);
    hexNut.rotateX(Math.PI / 2); hexNut.translate(tx, ty, tz - 0.0010);
    metalParts.push(hexNut);
    const bush = new THREE.CylinderGeometry(0.0022, 0.0024, 0.0030, 14);
    bush.rotateX(Math.PI / 2); bush.translate(tx, ty, tz - 0.0024);
    metalDarkParts.push(bush);

    // Twin protective vertical metal U-guard rails flanking toggle lever (prevents accidental bump!)
    for (const sx of [-1, 1]) {
      const rail = new THREE.BoxGeometry(0.0011, 0.0076, 0.0086);
      rail.translate(tx + sx * 0.0044, ty, tz - 0.0044);
      metalDarkParts.push(rail);
      const cap = new THREE.BoxGeometry(0.0011, 0.0078, 0.0012);
      cap.translate(tx + sx * 0.0044, ty, tz - 0.0088);
      metalParts.push(cap);
    }

    // Live Toggle_0/1 group (tilts around local X)
    const grp = new THREE.Group();
    grp.name = tg.name;
    grp.position.set(tx, ty, tz - 0.0022);
    grp.rotation.set(tg.tilt, 0, 0);
    const bat = new THREE.CylinderGeometry(0.0015, 0.0009, 0.0082, 14);
    bat.rotateX(Math.PI / 2); bat.translate(0, 0, -0.0041);
    const batMesh = new THREE.Mesh(bat, M.metal); batMesh.name = `${tg.name}_1`;
    const tip = new THREE.SphereGeometry(0.00165, 14, 10);
    tip.translate(0, 0, -0.0084);
    const tipMesh = new THREE.Mesh(tip, M[tg.tipRole]); tipMesh.name = `${tg.name}_2`;
    grp.add(batMesh, tipMesh);
    root.add(grp);
  }

  // H. 4 Sculpted Knurled Anodized Thumbwheels (Thumb_0..3) + CNC Windows & 3D Index Pointers
  // Strictly inside clearance bounds: Thumb_0/1 |x|<=0.1185, y>=0.054; Thumb_2/3 |x|<=0.121, z<=0.000!
  const THUMB_SPECS = [
    { name: 'Thumb_0', pos: [ 0.1104,  0.0642, -0.0110], rotZ: -0.60, r: 0.0069, w: 0.0088, accent: 'button_green',  side:  1 },
    { name: 'Thumb_1', pos: [-0.1104,  0.0642, -0.0110], rotZ:  0.60, r: 0.0069, w: 0.0088, accent: 'button_yellow', side: -1 },
    { name: 'Thumb_2', pos: [ 0.1152, -0.0143, -0.0088], rotZ:  0.00, r: 0.0069, w: 0.0088, accent: 'button_blue',   side:  1 },
    { name: 'Thumb_3', pos: [-0.1152, -0.0143, -0.0088], rotZ:  0.00, r: 0.0069, w: 0.0088, accent: 'button_orange', side: -1 },
  ];

  for (const th of THUMB_SPECS) {
    const parts = makeSculptedThumbwheel(th.r, th.w, th.accent);
    const grp = new THREE.Group();
    grp.name = th.name;
    grp.position.set(...th.pos);
    grp.rotation.set(0, 0, th.rotZ);
    const m1 = new THREE.Mesh(parts.knurl, M.knurl);      m1.name = `${th.name}_1`;
    const m2 = new THREE.Mesh(parts.accent, M[th.accent]); m2.name = `${th.name}_2`;
    grp.add(m1, m2);
    root.add(grp);

    // Sculpted 3D machined triangular index pointer arrow adjacent to the thumbwheel (inboard side)
    const ptrSh = new THREE.Shape();
    const s = th.side; // +1 = left side (+X), pointer sits inboard (-s) pointing outboard (+s)
    ptrSh.moveTo(s * 0.0016, 0);
    ptrSh.lineTo(-s * 0.0016, 0.0015);
    ptrSh.lineTo(-s * 0.0016, -0.0015);
    ptrSh.closePath();
    const ptrG = new THREE.ExtrudeGeometry(ptrSh, { depth: 0.0014, bevelEnabled: false });
    ptrG.rotateZ(th.rotZ);
    const px = th.pos[0] - s * Math.cos(th.rotZ) * 0.0060;
    const py = th.pos[1] - s * Math.sin(th.rotZ) * 0.0060;
    ptrG.translate(px, py, th.pos[2] - 0.0052);
    metalParts.push(ptrG);
  }

  // Assemble consolidated Wheel_Static_Body submeshes by role
  const addStaticRole = (idx, role, geos) => {
    const g = mergeList(geos);
    if (!g) return;
    const m = new THREE.Mesh(g, M[role]);
    m.name = `Wheel_Static_Body_${idx}`;
    staticGrp.add(m);
  };
  addStaticRole(1,  'carbon',        carbonParts);
  addStaticRole(2,  'plastic',       plasticParts);
  addStaticRole(3,  'rubber',        rubberParts);
  addStaticRole(4,  'metal_dark',    metalDarkParts);
  addStaticRole(5,  'metal',         metalParts);
  addStaticRole(6,  'gold',          goldParts);
  addStaticRole(7,  'button_blue',   staticRotAccents.button_blue);
  addStaticRole(8,  'button_orange', staticRotAccents.button_orange);
  addStaticRole(9,  'button_green',  staticRotAccents.button_green);
  addStaticRole(10, 'button_red',    staticRotAccents.button_red);
  addStaticRole(11, 'carbon_matte',  carbonMatteParts);
  addStaticRole(12, 'anodised_red',  anodRedParts);
  root.add(staticGrp);

  // --- 7. HIGH-CONTRAST MOTORSPORT FACEPLATE & REAR DECALS (Wheel_Decals) ---
  // Note: Lower console front face is at z = -0.0148 -> decals sit cleanly at z = -0.01515!
  const decalQuads = [
    // 5 Enlarged crisp rotary detent scale rings (zero clipping under knob skirts!)
    makeFrontDecalQuad( 0.0000, -0.0470, -0.01515, 0.0474, 0.0474, UV.rot_0), // STRAT 47.4mm
    makeFrontDecalQuad( 0.0378, -0.0207, -0.01515, 0.0306, 0.0306, UV.rot_1), // DIFF 30.6mm
    makeFrontDecalQuad(-0.0378, -0.0207, -0.01515, 0.0306, 0.0306, UV.rot_2), // SOC 30.6mm
    makeFrontDecalQuad( 0.0381, -0.0620, -0.01515, 0.0306, 0.0306, UV.rot_3), // TORQUE 30.6mm
    makeFrontDecalQuad(-0.0381, -0.0620, -0.01515, 0.0306, 0.0306, UV.rot_4), // PU MAP 30.6mm

    // Rotary framed motorsport nameplates (cleanly clear of display bezel & rotary rings!)
    makeFrontDecalQuad( 0.0378, -0.0029, -0.01515, 0.0176, 0.0046, UV.tag_DIFF),
    makeFrontDecalQuad(-0.0378, -0.0029, -0.01515, 0.0176, 0.0046, UV.tag_SOC),
    makeFrontDecalQuad( 0.0381, -0.0414, -0.01515, 0.0188, 0.0050, UV.tag_TORQUE),
    makeFrontDecalQuad(-0.0381, -0.0414, -0.01515, 0.0188, 0.0050, UV.tag_PUMAP),
    makeFrontDecalQuad( 0.0000, -0.0734, -0.01515, 0.0188, 0.0050, UV.tag_STRAT),

    // Enlarged high-contrast Toggle nameplates (FAIL & RAIN) aligned cleanly with DIFF / SOC
    makeFrontDecalQuad( 0.0115, -0.0038, -0.01515, 0.0160, 0.0050, UV.tag_FAIL),
    makeFrontDecalQuad(-0.0115, -0.0038, -0.01515, 0.0160, 0.0050, UV.tag_RAIN),

    // Bottom technical chassis serial plate & Display PCU-8D micro-print
    makeFrontDecalQuad( 0.0000, -0.0790, -0.01515, 0.0315, 0.0045, UV.tag_SPEC),
    makeFrontDecalQuad( 0.0000,  0.0027, -0.01875, 0.0330, 0.0035, UV.tag_PCU),

    // Shift-LED color zone indicator bar cleanly under the 15 shift LEDs
    makeFrontDecalQuad( 0.0000,  0.0746, -0.01975, 0.0980, 0.0050, UV.led_strip),

    // Side marshal LED micro-legends in clean flat carbon channel between LED pods (0.0634) & bolsters (0.0696)
    makeFrontDecalQuad( 0.0665,  0.0380, -0.01445, 0.0054, 0.0306, UV.marshal_L),
    makeFrontDecalQuad(-0.0665,  0.0380, -0.01445, 0.0054, 0.0306, UV.marshal_R),

    // Upper thumbwheel angled nameplates + readable index scales (cleanly outside wheel bezel!)
    makeFrontDecalQuad( 0.1056,  0.0522, -0.0158,  0.0142, 0.0044, UV.tag_ENTRY, -0.60),
    makeFrontDecalQuad(-0.1056,  0.0522, -0.0158,  0.0142, 0.0044, UV.tag_BBAL,   0.60),
    makeFrontDecalQuad( 0.1028,  0.0715, -0.0158,  0.0062, 0.0124, UV.scale_ENTRY, -0.60),
    makeFrontDecalQuad(-0.1028,  0.0715, -0.0158,  0.0062, 0.0124, UV.scale_BBAL,   0.60),

    // Lower thumbwheel nameplates + readable index scales (MID & EXIT)
    makeFrontDecalQuad( 0.1110, -0.0018, -0.0124,  0.0155, 0.0050, UV.tag_MID),
    makeFrontDecalQuad(-0.1110, -0.0018, -0.0124,  0.0155, 0.0050, UV.tag_EXIT),
    makeFrontDecalQuad( 0.1030, -0.0143, -0.0124,  0.0064, 0.0128, UV.scale_MID),
    makeFrontDecalQuad(-0.1030, -0.0143, -0.0124,  0.0064, 0.0128, UV.scale_EXIT),

    // Rear FIA composite steering assembly homologation spec plate
    makeRearDecalQuad(  0.0000,  0.0422,  0.0298,  0.0360, 0.0160, UV.rear_plate),
  ];

  const decalsMesh = new THREE.Mesh(mergeList(decalQuads), M.decal);
  decalsMesh.name = 'Wheel_Decals';
  root.add(decalsMesh);

  // Verify triangle count & export pure glTF 2.0 binary GLB
  let totalTris = 0, detailTris = 0, proxyTris = 0;
  root.traverse((o) => {
    if (!o.isMesh || !o.geometry) return;
    const g = o.geometry;
    const t = g.index ? g.index.count / 3 : g.attributes.position.count / 3;
    totalTris += t;
    if (o.name.startsWith('Wheel_ExteriorProxy')) proxyTris += t;
    else detailTris += t;
  });
  console.log(`Built revamped scene: detailTris=${Math.round(detailTris)}, proxyTris=${Math.round(proxyTris)}, totalTris=${Math.round(totalTris)}`);

  const exporter = new GLTFExporter();
  const glbArr = await new Promise((res, rej) => {
    exporter.parse(root, res, rej, { binary: true, onlyVisible: false });
  });
  fs.writeFileSync(OUT_GLB, Buffer.from(glbArr));
  console.log(`Wrote ${OUT_GLB} (${(glbArr.byteLength / 1024).toFixed(1)} KB, pure glTF 2.0 binary)`);
}

buildPrintAtlas();
if (!process.argv.includes('--print-only')) {
  await buildWheelGLB();
}
