// GPU-placed multi-cascade procedural 3D grass and ground-cover system shared by all 25 circuits
// in both driven (Drive) and watched (Watch) pipelines.
//
// Architecture:
//   - Zero per-frame CPU rebuilds or vertex-buffer uploads: static world-snapped GPU clipmap grids
//     with deterministic world-cell hashes so every tuft stays frozen at its world coordinate.
//   - Curvilinear (s, d) trackside mown verge cascades (C0 hero >=1,550 blades/m2 within 6 m of
//     track edge, C1 mid, C2 far out to 195-230 m+ scaled by FOV) driven by exact 1D ribbon bands
//     so zero blades ever land on asphalt, kerbs, painted run-off, gravel, pit lane, or bridges.
//   - World-space rough meadow (15-35 cm + seed heads) & clustered clover/broadleaf/wildflower
//     cascades driven by a one-time load-time GPU orthographic field bake + 3x3 obstacle erosion.
//   - Exact ground-shader colour, dry-patch, mowing-stripe, night-floodlight, and rain-wetness
//     parity via GRASS_FIELD_MATCH_GLSL, with strong upward-bent normals and backlit translucency.

import * as THREE from 'three';
import { groundProfileFor, GRASS_FIELD_MATCH_GLSL } from '../../../scenery/ground-shader.js';

const RIBBON_SAMPLES = 4096;

// Per-tier GPU clipmap configuration.
// Each layer uses one static InstancedBufferGeometry; switching quality updates uniforms & instanceCount only.
const TIER_CFG = {
  ultra: {
    fieldRes: 1536,
    vergeC0: { stepS: 0.076, stepD: 0.076, nS: 220, nD: 80, fadeIn0: 0,   fadeIn1: 0,   fadeOut0: 11.5, fadeOut1: 17.0 }, // ~3,115 blades/m2 (18 blades/tuft)
    vergeC1: { stepS: 0.20,  stepD: 0.20,  nS: 240, nD: 40, fadeIn0: 9.5, fadeIn1: 15.5, fadeOut0: 36.0, fadeOut1: 50.0 },
    vergeC2: { stepS: 0.56,  stepD: 0.58,  nS: 330, nD: 26, fadeIn0: 32.0, fadeIn1: 46.0, fadeOut0: 148.0, fadeOut1: 230.0 },
    roughC0: { step: 0.32, n: 154, fadeIn0: 0,    fadeIn1: 0,    fadeOut0: 33.0, fadeOut1: 48.0 },
    roughC1: { step: 1.05, n: 186, fadeIn0: 30.0, fadeIn1: 46.0, fadeOut0: 148.0, fadeOut1: 230.0 },
    plants:  { step: 0.80, n: 96,  fadeIn0: 0,    fadeIn1: 0,    fadeOut0: 46.0, fadeOut1: 78.0 },
  },
  high: {
    fieldRes: 1536,
    vergeC0: { stepS: 0.080, stepD: 0.080, nS: 190, nD: 76, fadeIn0: 0,   fadeIn1: 0,   fadeOut0: 10.5, fadeOut1: 15.8 }, // ~2,812 blades/m2 (18 blades/tuft)
    vergeC1: { stepS: 0.22,  stepD: 0.22,  nS: 216, nD: 36, fadeIn0: 8.8, fadeIn1: 14.5, fadeOut0: 34.0, fadeOut1: 47.0 },
    vergeC2: { stepS: 0.64,  stepD: 0.64,  nS: 280, nD: 22, fadeIn0: 30.0, fadeIn1: 44.0, fadeOut0: 126.0, fadeOut1: 196.0 },
    roughC0: { step: 0.36, n: 132, fadeIn0: 0,    fadeIn1: 0,    fadeOut0: 30.0, fadeOut1: 44.0 },
    roughC1: { step: 1.18, n: 156, fadeIn0: 28.0, fadeIn1: 42.0, fadeOut0: 126.0, fadeOut1: 196.0 },
    plants:  { step: 0.92, n: 80,  fadeIn0: 0,    fadeIn1: 0,    fadeOut0: 40.0, fadeOut1: 68.0 },
  },
  med: {
    fieldRes: 1024,
    vergeC0: { stepS: 0.125, stepD: 0.125, nS: 122, nD: 48, fadeIn0: 0,   fadeIn1: 0,   fadeOut0: 9.5,  fadeOut1: 14.5 },
    vergeC1: { stepS: 0.30,  stepD: 0.30,  nS: 148, nD: 26, fadeIn0: 8.0, fadeIn1: 13.5, fadeOut0: 30.0, fadeOut1: 42.0 },
    vergeC2: { stepS: 0.86,  stepD: 0.86,  nS: 188, nD: 16, fadeIn0: 27.0, fadeIn1: 39.0, fadeOut0: 94.0, fadeOut1: 146.0 },
    roughC0: { step: 0.52, n: 80,  fadeIn0: 0,    fadeIn1: 0,    fadeOut0: 27.0, fadeOut1: 40.0 },
    roughC1: { step: 1.56, n: 102, fadeIn0: 25.0, fadeIn1: 38.0, fadeOut0: 94.0, fadeOut1: 146.0 },
    plants:  { step: 1.28, n: 44,  fadeIn0: 0,    fadeIn1: 0,    fadeOut0: 32.0, fadeOut1: 54.0 },
  },
  low: {
    fieldRes: 1024,
    vergeC0: { stepS: 0.21,  stepD: 0.21,  nS: 64,  nD: 28, fadeIn0: 0,   fadeIn1: 0,   fadeOut0: 10.0, fadeOut1: 15.0 },
    vergeC1: { stepS: 0.52,  stepD: 0.52,  nS: 84,  nD: 14, fadeIn0: 8.5, fadeIn1: 14.0, fadeOut0: 32.0, fadeOut1: 48.0 },
    vergeC2: { stepS: 1.32,  stepD: 1.32,  nS: 96,  nD: 10, fadeIn0: 28.0, fadeIn1: 44.0, fadeOut0: 74.0, fadeOut1: 112.0 },
    roughC0: { step: 0.92, n: 42,  fadeIn0: 0,    fadeIn1: 0,    fadeOut0: 34.0, fadeOut1: 52.0 },
    roughC1: { step: 2.35, n: 50,  fadeIn0: 30.0, fadeIn1: 48.0, fadeOut0: 74.0, fadeOut1: 112.0 },
    plants:  { step: 1.80, n: 0,   fadeIn0: 0,    fadeIn1: 0,    fadeOut0: 0,    fadeOut1: 0 },
  },
};

function _tier(q) {
  return TIER_CFG[q] || TIER_CFG.high;
}

// A tuft must have sunk into the ground before the edge of its window passes over it: a window that ends inside a
// layer's fade distance makes tufts spring up at its edge as the car drives on. The fade distances above are what a
// layer is asked for; grassFadePlan() gives what its window can show, and each cascade starts where the one before ends.
const VERGE_BIAS = 0.42;          // share of a verge window pushed ahead of a camera that looks along the track
const ROUGH_FWD = 0.32;           // how far ahead of the camera a rough window is centred, in windows
const WIN_RAMP = 0.06;            // share of a window over which tufts sink at its edge (the fades end before it)
const FADE_SPREAD = 0.10;         // each tuft fades this much nearer or further than its neighbours
const DRIVE_ZOOM = 1.05;          // the longest driven lens against the 55 degree reference (T-cam, 53 degrees)
const VIEW_HALF = 47 * Math.PI / 180;   // half the horizontal field of view a rough window has to fill (16:9 at 62 degrees)
const WIN_SOFT = 0.72;            // the window bound of a fade starts at this share of the reach

/** How far from the camera a verge window is certain to reach along the track, short of its edge ramp. */
function _vergeReach(c, stepS = c.stepS) { return (0.5 + VERGE_BIAS - WIN_RAMP) * c.nS * stepS; }
/** The same for a rough window: the square is world aligned, so the side of the view reaches its flank first. */
function _roughReach(c) {
  const L = c.n * c.step;
  return Math.min((0.5 - WIN_RAMP) / Math.sin(VIEW_HALF), 0.5 + ROUGH_FWD - WIN_RAMP) * L;
}
/** Fade distances of one layer inside its reach. prev: the plan of the cascade it takes over from, or null. */
function _fadeFor(c, reach, prev) {
  const limit = reach / ((1 + FADE_SPREAD) * DRIVE_ZOOM);
  const k = c.fadeOut1 > 0 ? Math.min(1, limit / c.fadeOut1) : 1;
  const kIn = prev ? prev.k : 1;
  if (!(reach > 0)) reach = 1e6;      // a layer the tier does not draw
  return { reach, k, fadeIn0: c.fadeIn0 * kIn, fadeIn1: c.fadeIn1 * kIn, fadeOut0: c.fadeOut0 * k, fadeOut1: c.fadeOut1 * k, prevReach: prev && c.fadeIn1 > 0 ? prev.reach : 0 };
}
/**
 * What every layer of a tier shows: { [layer]: { reach, fadeIn0, fadeIn1, fadeOut0, fadeOut1, prevReach, k } } in metres.
 * stepS: the along-track cell of each verge layer once it is snapped to the lap length (createGrassSystem), else the nominal one.
 */
export function grassFadePlan(quality, stepS = {}) {
  const cfg = _tier(quality), out = {};
  out.vergeC0 = _fadeFor(cfg.vergeC0, _vergeReach(cfg.vergeC0, stepS.vergeC0), null);
  out.vergeC1 = _fadeFor(cfg.vergeC1, _vergeReach(cfg.vergeC1, stepS.vergeC1), out.vergeC0);
  out.vergeC2 = _fadeFor(cfg.vergeC2, _vergeReach(cfg.vergeC2, stepS.vergeC2), out.vergeC1);
  out.roughC0 = _fadeFor(cfg.roughC0, _roughReach(cfg.roughC0), null);
  out.roughC1 = _fadeFor(cfg.roughC1, _roughReach(cfg.roughC1), out.roughC0);
  out.plants = _fadeFor(cfg.plants, _roughReach(cfg.plants), null);
  return out;
}
/** The numbers the window and fade maths of the shaders use (tests/grass-window.mjs repeats that maths). */
export const GRASS_WINDOW = { VERGE_BIAS, ROUGH_FWD, WIN_RAMP, FADE_SPREAD, DRIVE_ZOOM, VIEW_HALF, WIN_SOFT, tiers: TIER_CFG };

function _mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ============================================================================
// 1. REAL CURVED TAPERED 3D BLADE & TUFT GEOMETRY BUILDERS (ZERO FLAT CARDS)
// ============================================================================

function _pushBlade(pos, norm, meta, idx, {
  ox, oz, yaw, height, width, lean, twist, segs, bladeType, bladeRand, rootSink = 0.005,
}) {
  const cY = Math.cos(yaw);
  const sY = Math.sin(yaw);
  // Blade forward lean direction (cY, sY), blade width axis (-sY, cY)
  const baseV = pos.length / 3;
  const rows = segs;

  for (let r = 0; r < rows; r++) {
    const t = r / rows;
    const wHalf = width * 0.5 * (1.0 - 0.58 * Math.pow(t, 1.35));
    const y = -rootSink * (1.0 - t) + height * Math.sin(t * Math.PI * 0.52);
    const bend = lean * t * t;
    const tw = twist * t;
    const cT = Math.cos(tw);
    const sT = Math.sin(tw);
    const rx = (-sY) * cT + cY * sT;
    const rz = cY * cT + sY * sT;
    const fx = cY;
    const fz = sY;

    // Slight V-fold along midrib for subtle blade highlight variation while staying strongly bent toward +Y
    const cx = ox + fx * bend;
    const cz = oz + fz * bend;
    const slopeTilt = Math.min(0.45, (lean / Math.max(0.02, height)) * t * 0.55);

    for (const side of [-1, 1]) {
      pos.push(cx + rx * (wHalf * side), y, cz + rz * (wHalf * side));
      // Blend blade normal strongly upward (80% up) with subtle fold across midrib
      const nx = fx * slopeTilt + rx * (side * 0.16);
      const ny = 0.94;
      const nz = fz * slopeTilt + rz * (side * 0.16);
      const inv = 1.0 / Math.hypot(nx, ny, nz);
      norm.push(nx * inv, ny * inv, nz * inv);
      meta.push(t, bladeType, bladeRand, side);
    }
  }

  // Pointed blade tip vertex (t = 1.0)
  const tipY = height;
  const tipX = ox + cY * lean;
  const tipZ = oz + sY * lean;
  const tipTilt = Math.min(0.55, (lean / Math.max(0.02, height)) * 0.65);
  const tInv = 1.0 / Math.hypot(cY * tipTilt, 0.92, sY * tipTilt);
  pos.push(tipX, tipY, tipZ);
  norm.push(cY * tipTilt * tInv, 0.92 * tInv, sY * tipTilt * tInv);
  meta.push(1.0, bladeType, bladeRand, 0.0);

  // Quad strips for lower segments + pointed triangle at the tip
  for (let r = 0; r < rows - 1; r++) {
    const a = baseV + r * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    idx.push(a, b, c, b, d, c);
  }
  const topL = baseV + (rows - 1) * 2;
  const topR = topL + 1;
  const tipV = baseV + rows * 2;
  idx.push(topL, topR, tipV);
}

// Feathery seed-head stalk tucked naturally inside rough meadow clumps (stem + tapered spikelet cluster)
function _pushSeedHead(pos, norm, meta, idx, { ox, oz, yaw, height, lean, bladeRand, compact = false }) {
  const cY = Math.cos(yaw);
  const sY = Math.sin(yaw);
  const rx = -sY;
  const rz = cY;
  const baseV = pos.length / 3;
  const profile = compact
    ? [
      { t: 0.00, w: 0.0040, b: 0.00 },
      { t: 0.76, w: 0.0110, b: 0.72 },
    ]
    : [
      { t: 0.00, w: 0.0022, b: 0.00 },
      { t: 0.62, w: 0.0020, b: 0.44 },
      { t: 0.82, w: 0.0076, b: 0.78 },
    ];
  for (let r = 0; r < profile.length; r++) {
    const p = profile[r];
    const y = -0.006 * (1.0 - p.t) + height * p.t;
    const cx = ox + cY * lean * p.b;
    const cz = oz + sY * lean * p.b;
    const bt = p.t >= 0.70 ? 2.0 : 1.0;
    for (const side of [-1, 1]) {
      pos.push(cx + rx * (p.w * side), y, cz + rz * (p.w * side));
      const nx = cY * 0.25 + rx * (side * 0.20);
      const ny = 0.93;
      const nz = sY * 0.25 + rz * (side * 0.20);
      const inv = 1.0 / Math.hypot(nx, ny, nz);
      norm.push(nx * inv, ny * inv, nz * inv);
      meta.push(p.t, bt, bladeRand, side);
    }
  }
  // Tip of spikelet
  pos.push(ox + cY * lean, height * 1.03, oz + sY * lean);
  norm.push(cY * 0.28, 0.96, sY * 0.28);
  meta.push(1.0, 2.0, bladeRand, 0.0);

  for (let r = 0; r < profile.length - 1; r++) {
    const a = baseV + r * 2;
    idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const topL = baseV + (profile.length - 1) * 2;
  idx.push(topL, topL + 1, baseV + profile.length * 2);
}

// Cupped broadleaf/clover leaf (3 tris per leaf) + optional small floret head
function _pushCuppedLeaf(pos, norm, meta, idx, { ox, oz, yaw, length, width, height, bladeRand }) {
  const cY = Math.cos(yaw);
  const sY = Math.sin(yaw);
  const rx = -sY;
  const rz = cY;
  const baseV = pos.length / 3;
  const rows = [
    { t: 0.00, w: width * 0.16, r: 0.00, y: -0.005 },
    { t: 0.50, w: width * 0.52, r: length * 0.52, y: height * 0.94 },
  ];
  for (let i = 0; i < rows.length; i++) {
    const rw = rows[i];
    const cx = ox + cY * rw.r;
    const cz = oz + sY * rw.r;
    for (const side of [-1, 1]) {
      pos.push(cx + rx * (rw.w * side), rw.y + 0.004, cz + rz * (rw.w * side));
      const nx = rx * (side * 0.22);
      const ny = 0.96;
      const nz = rz * (side * 0.22);
      const inv = 1.0 / Math.hypot(nx, ny, nz);
      norm.push(nx * inv, ny * inv, nz * inv);
      meta.push(rw.t, 3.0, bladeRand, side);
    }
  }
  pos.push(ox + cY * length, height * 0.74, oz + sY * length);
  norm.push(cY * 0.22, 0.97, sY * 0.22);
  meta.push(1.0, 3.0, bladeRand, 0.0);

  idx.push(baseV, baseV + 1, baseV + 2, baseV + 1, baseV + 3, baseV + 2);
  idx.push(baseV + 2, baseV + 3, baseV + 4);
}

function _pushFloret(pos, norm, meta, idx, { ox, oz, yaw, height, radius, bladeRand }) {
  const cY = Math.cos(yaw);
  const sY = Math.sin(yaw);
  const lean = 0.025;
  const cx = ox + cY * lean;
  const cz = oz + sY * lean;
  // Thin green stem (1 tapered triangle)
  const sv = pos.length / 3;
  pos.push(ox - sY * 0.0022, -0.004, oz + cY * 0.0022);
  norm.push(0, 1, 0);
  meta.push(0.0, 0.0, bladeRand, -1);
  pos.push(ox + sY * 0.0022, -0.004, oz - cY * 0.0022);
  norm.push(0, 1, 0);
  meta.push(0.0, 0.0, bladeRand, 1);
  pos.push(cx, height, cz);
  norm.push(0, 1, 0);
  meta.push(0.85, 0.0, bladeRand, 0);
  idx.push(sv, sv + 1, sv + 2);

  // Small 3-petal cupped floret crown (3 triangles around center)
  const fv = pos.length / 3;
  pos.push(cx, height - 0.002, cz);
  norm.push(0, 1, 0);
  meta.push(0.95, 4.0, bladeRand, 0);
  for (let p = 0; p < 3; p++) {
    const a0 = yaw + p * ((Math.PI * 2) / 3);
    const a1 = a0 + 0.82;
    pos.push(cx + Math.cos(a0) * radius, height + 0.006, cz + Math.sin(a0) * radius);
    norm.push(0, 1, 0);
    meta.push(1.0, 4.0, bladeRand, -1);
    pos.push(cx + Math.cos(a1) * radius, height + 0.005, cz + Math.sin(a1) * radius);
    norm.push(0, 1, 0);
    meta.push(1.0, 4.0, bladeRand, 1);
    idx.push(fv, fv + 1 + p * 2, fv + 2 + p * 2);
  }
}

function _buildGeometry(pos, norm, meta, idx, maxSlots) {
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  geo.setAttribute('aBlade', new THREE.Float32BufferAttribute(meta, 4));
  geo.setIndex(idx);

  // vec2(shuffledSlotIndex, normalizedRank) — filled once per tier for toroidal smooth-density tail trimming
  const slotArr = new Float32Array(maxSlots * 2);
  const slotAttr = new THREE.InstancedBufferAttribute(slotArr, 2);
  slotAttr.setUsage(THREE.StaticDrawUsage);
  geo.setAttribute('aSlot', slotAttr);
  geo.instanceCount = 0;
  return geo;
}

function _buildMownTuftGeo({
  bladeCount, underCount = 0, segs, hMin, hMax, wMin, wMax, crownR, leanMin, leanMax, maxSlots, seed,
}) {
  const rand = _mulberry(seed);
  const pos = [];
  const norm = [];
  const meta = [];
  const idx = [];
  const golden = 2.39996323;

  for (let i = 0; i < bladeCount; i++) {
    const frac = (i + 0.5) / bladeCount;
    // Uniform-disc root crown overlapping neighboring tufts so zero bare gaps appear at 0.40 m
    const r = crownR * Math.sqrt(frac) * (0.76 + 0.34 * rand());
    const ang = i * golden + (rand() - 0.5) * 0.58;
    const ox = Math.cos(ang) * r;
    const oz = Math.sin(ang) * r;
    const yaw = ang + (rand() - 0.5) * 0.85;
    const height = hMin + (hMax - hMin) * (0.20 + 0.80 * rand());
    const width = wMin + (wMax - wMin) * rand();
    const lean = (leanMin + (leanMax - leanMin) * (0.32 + 0.68 * frac)) * (0.75 + 0.5 * rand());
    const twist = (rand() - 0.5) * 0.42;
    _pushBlade(pos, norm, meta, idx, {
      ox, oz, yaw, height, width, lean, twist, segs, bladeType: 0.0, bladeRand: rand(),
    });
  }

  // Optional low 1-seg under-thatch base blades (only 1 tri each!) to seal close-up 0.40 m ground gaps
  for (let i = 0; i < underCount; i++) {
    const ang = ((i + 0.35) / Math.max(1, underCount)) * Math.PI * 2 + (rand() - 0.5) * 0.85;
    const r = crownR * (0.35 + 0.62 * rand());
    const ox = Math.cos(ang) * r;
    const oz = Math.sin(ang) * r;
    const yaw = ang + (rand() - 0.5) * 1.4;
    const height = hMin * (0.58 + 0.38 * rand());
    const width = wMin * (1.05 + 0.35 * rand());
    const lean = leanMin * (1.3 + 0.9 * rand());
    _pushBlade(pos, norm, meta, idx, {
      ox, oz, yaw, height, width, lean, twist: (rand() - 0.5) * 0.3, segs: 1, bladeType: 0.0, bladeRand: rand() * 0.6,
    });
  }

  return _buildGeometry(pos, norm, meta, idx, maxSlots);
}

function _buildRoughTuftGeo({
  bladeCount, seedHeads, heroSegs, baseSegs, compactSeeds = false, hMin, hMax, wMin, wMax, crownR, maxSlots, seed,
}) {
  const rand = _mulberry(seed);
  const pos = [];
  const norm = [];
  const meta = [];
  const idx = [];
  const golden = 2.39996323;

  for (let i = 0; i < bladeCount; i++) {
    const frac = (i + 0.5) / bladeCount;
    const isHero = i < Math.ceil(bladeCount * 0.40);
    const r = crownR * Math.sqrt(frac) * (0.65 + 0.45 * rand());
    const ang = i * golden + (rand() - 0.5) * 0.60;
    const ox = Math.cos(ang) * r;
    const oz = Math.sin(ang) * r;
    const yaw = ang + (rand() - 0.5) * 0.65;
    const hBias = isHero ? (0.52 + 0.48 * rand()) : (0.08 + 0.58 * rand());
    const height = hMin + (hMax - hMin) * hBias;
    const width = wMin + (wMax - wMin) * (0.3 + 0.7 * rand());
    const lean = height * (0.26 + 0.34 * frac + 0.16 * rand());
    const twist = (rand() - 0.5) * 0.50;
    // Tag ~28% of meadow blades as dry-patch responsive (only turn pale straw inside ground dry patches!)
    const bladeType = rand() < 0.28 ? 1.0 : 0.0;
    _pushBlade(pos, norm, meta, idx, {
      ox, oz, yaw, height, width, lean, twist,
      segs: isHero ? heroSegs : baseSegs,
      bladeType,
      bladeRand: rand(),
      rootSink: 0.012,
    });
  }

  for (let s = 0; s < seedHeads; s++) {
    const ang = (s * 2.4 + rand() * 1.4);
    const r = crownR * (0.18 + 0.32 * rand());
    _pushSeedHead(pos, norm, meta, idx, {
      ox: Math.cos(ang) * r,
      oz: Math.sin(ang) * r,
      yaw: ang + (rand() - 0.5) * 0.8,
      height: hMax * (0.86 + 0.22 * rand()),
      lean: 0.045 + 0.055 * rand(),
      bladeRand: rand(),
      compact: compactSeeds,
    });
  }

  return _buildGeometry(pos, norm, meta, idx, maxSlots);
}

function _buildPlantClusterGeo(maxSlots, seed) {
  const rand = _mulberry(seed);
  const pos = [];
  const norm = [];
  const meta = [];
  const idx = [];
  const golden = 2.39996323;

  // 5 cupped broadleaf/clover leaves radiating in a low rosette (3 tris each)
  for (let i = 0; i < 5; i++) {
    const ang = i * golden + (rand() - 0.5) * 0.45;
    const r = 0.02 + 0.05 * rand();
    _pushCuppedLeaf(pos, norm, meta, idx, {
      ox: Math.cos(ang) * r,
      oz: Math.sin(ang) * r,
      yaw: ang,
      length: (0.085 + 0.065 * rand()) * 1.08,
      width: (0.045 + 0.028 * rand()) * 1.08,
      height: 0.055 + 0.055 * rand(),
      bladeRand: rand(),
    });
  }

  // 3 small wildflower/clover florets rising naturally above the leaves (4 tris each)
  for (let f = 0; f < 3; f++) {
    const ang = f * 2.1 + rand() * 0.8;
    const r = 0.03 + 0.07 * rand();
    _pushFloret(pos, norm, meta, idx, {
      ox: Math.cos(ang) * r,
      oz: Math.sin(ang) * r,
      yaw: ang,
      height: 0.13 + 0.085 * rand(),
      radius: 0.015 + 0.008 * rand(),
      bladeRand: rand(),
    });
  }

  return _buildGeometry(pos, norm, meta, idx, maxSlots);
}

// ============================================================================
// 2. 1D TRACK RIBBON DATA TEXTURES (SUB-CENTIMETER EXACT VERGE INTERVALS)
// ============================================================================

function _isInTunnel(scn, s) {
  const tuns = scn?.tunnels;
  if (!tuns || !tuns.length) return false;
  for (let i = 0; i < tuns.length; i++) {
    const t = tuns[i];
    if (s >= t.from - 3.5 && s <= t.to + 3.5) return true;
  }
  return false;
}

function _shadeAt(scn, s) {
  const tuns = scn?.tunnels;
  if (!tuns || !tuns.length) return 1.0;
  let k = 1.0;
  for (let i = 0; i < tuns.length; i++) {
    const t = tuns[i];
    const a = Math.min(1, Math.max(0, (s - t.from + 5) / 5));
    const b = Math.min(1, Math.max(0, (t.to + 5 - s) / 5));
    k = Math.min(k, 1.0 - 0.56 * a * b);
  }
  return k;
}

function _computeSideGrassBand(path, scn, s, e, side, isArid) {
  // Returns [dMin1, dMax1, dMin2, dMax2]; empty interval encoded as dMin > dMax
  const EMPTY = [999, -1, 999, -1];
  if (isArid || path.walls || path.inBridge(s) || _isInTunnel(scn, s)) return EMPTY;

  const L = side > 0;
  const kb = L ? e.kerbL : e.kerbR;
  const vg = L ? e.vergeL : e.vergeR;
  const rn = L ? e.runL : e.runR;
  const bk = L ? e.backL : e.backR;
  const wall = L ? e.wallL : e.wallR;
  const type = L ? e.typeL : e.typeR;

  // Exclude pit side throughout the pit ramp/lane zone (matches ribbon.js sideColumns exact)
  const uIdx = Math.floor((s / path.ds)) % path.n;
  const pitRamp = path._pitRamp ? path._pitRamp[uIdx] : 0;
  if (e.pitLaneD !== null && (e.pitLaneD > 0) === L && pitRamp > 0) return EMPTY;

  const d1 = e.halfW + kb;
  const d2 = d1 + vg;
  const d3 = d2 + rn;
  const total = wall - d1;
  if (total < 0.65) return EMPTY;

  // Match ribbon.js artificial-turf backing strip behind kerbs (W_ASPH — zero real blades on astroturf!)
  const turf = kb > 0.05 ? Math.min(1.3, kb * 1.3, total * 0.4) : 0;
  const wallPad = 0.46; // keep short mown blades cleanly inside the barrier footing with zero metal clipping
  const dWallSafe = wall - wallPad;

  const hasV = vg > 0.01;
  const hasR = rn > 0.01;
  const hasB = bk > 0.01;

  // Start right past the kerb/astroturf backing (or past the 0.18 m asphalt edge blend)
  const startBase = turf > 0.05 ? (d1 + turf + 0.10) : (d1 + 0.22);

  let dMin1 = 999;
  let dMax1 = -1;
  let dMin2 = 999;
  let dMax2 = -1;

  if (hasV) {
    dMin1 = startBase;
    if (hasR && type !== 'grass') {
      dMax1 = Math.min(dWallSafe, d2 - 0.18);
    } else {
      // Continuous grass through verge (+ grass runoff + back) all the way to barrier
      dMax1 = dWallSafe;
    }
  } else if (hasR && type === 'grass') {
    dMin1 = startBase;
    dMax1 = dWallSafe;
  } else if (!hasR && hasB) {
    dMin1 = startBase;
    dMax1 = dWallSafe;
  }

  // Secondary grass strip behind asphalt/gravel runoff before barrier
  if (hasR && type !== 'grass' && hasB && bk > 0.55) {
    dMin2 = d3 + 0.24;
    dMax2 = dWallSafe;
  }

  // Double-verify both band endpoints against authoritative path.surface(s, d) so 0 blades EVER sit on asphalt/kerb/gravel
  const isGrassAt = (sPos, dPos) => {
    const sf = path.surface(sPos, dPos);
    return sf === 'grass' || (sf && sf.type === 'grass');
  };
  const verifyBand = (lo, hi) => {
    if (hi - lo < 0.16) return [999, -1];
    let a = lo;
    let b = hi;
    while (a < b && !isGrassAt(s, side * a)) a += 0.12;
    while (b > a && !isGrassAt(s, side * b)) b -= 0.12;
    if (b - a < 0.16) return [999, -1];
    // Verify midpoint as well
    if (!isGrassAt(s, side * (a + b) * 0.5)) return [999, -1];
    return [a, b];
  };

  [dMin1, dMax1] = verifyBand(dMin1, dMax1);
  [dMin2, dMax2] = verifyBand(dMin2, dMax2);
  return [dMin1, dMax1, dMin2, dMax2];
}

function _bakeRibbonTextures(path, scn, isArid) {
  const N = RIBBON_SAMPLES;
  const L = path.length;
  const geomData = new Float32Array(N * 2 * 4);
  const bandData = new Float32Array(N * 3 * 4);
  const edgeTmp = path._newEdge ? path._newEdge() : {};
  const ptTmp = {};

  for (let i = 0; i < N; i++) {
    const s = (i / N) * L;
    const pt = path.at(s, ptTmp);
    const e = path.edge(s, edgeTmp);
    const inv = 1.0 / Math.sqrt(1.0 + pt.slope * pt.slope);
    const gnx = -pt.slope * pt.tx * inv;
    const gnz = -pt.slope * pt.tz * inv;
    const shade = _shadeAt(scn, s);

    // Row 0 of tRibbonGeom: (cx, cy, cz, gnx)
    const g0 = i * 4;
    geomData[g0]     = pt.x;
    geomData[g0 + 1] = pt.y;
    geomData[g0 + 2] = pt.z;
    geomData[g0 + 3] = gnx;

    // Row 1 of tRibbonGeom: (nx, nz, gnz, shade)
    const g1 = (N + i) * 4;
    geomData[g1]     = pt.nx;
    geomData[g1 + 1] = pt.nz;
    geomData[g1 + 2] = gnz;
    geomData[g1 + 3] = shade;

    const bandL = _computeSideGrassBand(path, scn, s, e, 1, isArid);
    const bandR = _computeSideGrassBand(path, scn, s, e, -1, isArid);

    // Row 0 of tRibbonBand: Left (dMin1, dMax1, dMin2, dMax2)
    const b0 = i * 4;
    bandData[b0]     = bandL[0];
    bandData[b0 + 1] = bandL[1];
    bandData[b0 + 2] = bandL[2];
    bandData[b0 + 3] = bandL[3];

    // Row 1 of tRibbonBand: Right (dMin1, dMax1, dMin2, dMax2)
    const b1 = (N + i) * 4;
    bandData[b1]     = bandR[0];
    bandData[b1 + 1] = bandR[1];
    bandData[b1 + 2] = bandR[2];
    bandData[b1 + 3] = bandR[3];

    // Row 2 of tRibbonBand: (wallL, wallR, halfW, max(kerbL, kerbR))
    const b2 = (2 * N + i) * 4;
    bandData[b2]     = e.wallL;
    bandData[b2 + 1] = e.wallR;
    bandData[b2 + 2] = e.halfW;
    bandData[b2 + 3] = Math.max(e.kerbL, e.kerbR);
  }

  const tRibbonGeom = new THREE.DataTexture(geomData, N, 2, THREE.RGBAFormat, THREE.FloatType);
  tRibbonGeom.wrapS = THREE.RepeatWrapping;
  tRibbonGeom.wrapT = THREE.ClampToEdgeWrapping;
  tRibbonGeom.minFilter = THREE.LinearFilter;
  tRibbonGeom.magFilter = THREE.LinearFilter;
  tRibbonGeom.generateMipmaps = false;
  tRibbonGeom.needsUpdate = true;

  const tRibbonBand = new THREE.DataTexture(bandData, N, 3, THREE.RGBAFormat, THREE.FloatType);
  tRibbonBand.wrapS = THREE.RepeatWrapping;
  tRibbonBand.wrapT = THREE.ClampToEdgeWrapping;
  tRibbonBand.minFilter = THREE.NearestFilter;
  tRibbonBand.magFilter = THREE.NearestFilter;
  tRibbonBand.generateMipmaps = false;
  tRibbonBand.needsUpdate = true;

  return { tRibbonGeom, tRibbonBand, bandData };
}

// ============================================================================
// 3. ONE-TIME LOAD-TIME GPU ORTHOGRAPHIC CIRCUIT FIELD BAKE (ROUGH MEADOW)
// ============================================================================

function _computeFieldBounds(path) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  const n = path.n;
  for (let i = 0; i < n; i++) {
    const x = path.px[i];
    const y = path.py[i];
    const z = path.pz[i];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const margin = 240;
  minX -= margin;
  maxX += margin;
  minZ -= margin;
  maxZ += margin;
  const spanX = Math.max(400, maxX - minX);
  const spanZ = Math.max(400, maxZ - minZ);
  return {
    minX, maxX, minZ, maxZ, minY: minY - 40, maxY: maxY + 120,
    spanX, spanZ,
    boundsVec: new THREE.Vector4(minX, minZ, 1.0 / spanX, 1.0 / spanZ),
  };
}

function _bakeCpuExclusionTexture(bounds, scn, veg, standHit, underBridge) {
  const res = 256;
  const data = new Uint8Array(res * res * 4);
  const { minX, minZ, spanX, spanZ } = bounds;
  const blocked = veg?.blocked || null;
  const waterFn = scn?.water || null;
  const reserve = scn?.reserve || null;

  for (let iy = 0; iy < res; iy++) {
    const z = minZ + ((iy + 0.5) / res) * spanZ;
    for (let ix = 0; ix < res; ix++) {
      const x = minX + ((ix + 0.5) / res) * spanX;
      let allow = 255;
      if (
        (standHit && standHit(x, z, 3.5)) ||
        (blocked && blocked(x, z)) ||
        (waterFn && waterFn(x, z, 18) > 0.01) ||
        (reserve && typeof reserve.hit === 'function' && reserve.hit(x, z, 3.0)) ||
        (underBridge && underBridge(x, z))
      ) {
        allow = 0;
      }
      const o = (iy * res + ix) * 4;
      data[o] = allow;
      data[o + 1] = allow;
      data[o + 2] = allow;
      data[o + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, res, res, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

function _makeFallbackTex(r, g, b, a, isFloat = false) {
  if (isFloat) {
    const tex = new THREE.DataTexture(new Float32Array([r, g, b, a]), 1, 1, THREE.RGBAFormat, THREE.FloatType);
    tex.needsUpdate = true;
    return tex;
  }
  const tex = new THREE.DataTexture(new Uint8Array([r, g, b, a]), 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.needsUpdate = true;
  return tex;
}

function _bakeCircuitFieldGPU({ renderer, track, path, scn, veg, standHit, underBridge, fieldRes, isArid }) {
  const bounds = _computeFieldBounds(path);
  const disposables = [];

  // Headless Node or arid/desert circuit (no grass field needed)
  if (!renderer || !track?.group || !track?.materials?.ground || isArid) {
    const tA = _makeFallbackTex(0, 0, 0, 1, true);
    const tB = _makeFallbackTex(128, 128, 128, 0, false);
    const tC = _makeFallbackTex(0, 0, 0, 0, true);
    disposables.push(tA, tB, tC);
    return { tFieldA: tA, tFieldB: tB, tFieldC: tC, bounds, disposables };
  }

  const groundMat = track.materials.ground;
  const mats = track.materials || {};
  // Whitelist ONLY solid ground-level structures/barriers/buildings as grass blockers (never sky/backdrop/mountains!)
  const blockerMats = new Set([
    mats.concrete, mats.armco, mats.tecpro, mats.tyre, mats.pitfacade,
    mats.deck, mats.crowd, mats.prop, mats.tunnel, mats.pk_metal, mats.pk_glass, mats.bldtop,
  ].filter(Boolean));
  for (const [k, m] of Object.entries(mats)) {
    if (m && k.startsWith('bld_')) blockerMats.add(m);
  }

  // Collect exact ground meshes & solid structure blocker meshes from track.group
  const groundMeshes = [];
  const blockerMeshes = [];
  track.group.updateMatrixWorld(true);
  track.group.traverse((obj) => {
    if (!obj.isMesh || !obj.geometry || !obj.visible) return;
    if (obj.material === groundMat && obj.geometry.attributes.aW && obj.geometry.attributes.aM) {
      groundMeshes.push(obj);
    } else if (blockerMats.has(obj.material)) {
      blockerMeshes.push(obj);
    }
  });

  if (!groundMeshes.length) {
    const tA = _makeFallbackTex(0, 0, 0, 1, true);
    const tB = _makeFallbackTex(128, 128, 128, 0, false);
    const tC = _makeFallbackTex(0, 0, 0, 0, true);
    disposables.push(tA, tB, tC);
    return { tFieldA: tA, tFieldB: tB, tFieldC: tC, bounds, disposables };
  }

  const floatType = renderer.capabilities.isWebGL2 ? THREE.HalfFloatType : THREE.UnsignedByteType;
  const mkRT = (type) => new THREE.WebGLRenderTarget(fieldRes, fieldRes, {
    type,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: true,
    stencilBuffer: false,
    generateMipmaps: false,
  });

  const rtA = mkRT(floatType);
  const rtBRaw = mkRT(THREE.UnsignedByteType);
  const rtB = mkRT(THREE.UnsignedByteType);
  const rtC = mkRT(floatType);
  disposables.push(rtA, rtB, rtC);

  const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  orthoCam.position.set(0, 0, 5);
  orthoCam.lookAt(0, 0, 0);

  const uBounds = { value: bounds.boundsVec };
  const uYRange = { value: new THREE.Vector2(bounds.minY, 1.0 / Math.max(1.0, bounds.maxY - bounds.minY)) };

  const bakeVert = /* glsl */ `
    attribute vec3 aW;
    attribute vec4 aM;
    uniform vec4 uBounds;
    uniform vec2 uYRange;
    varying vec3 vWPos;
    varying vec3 vWNorm;
    varying vec3 vCol;
    varying vec3 vWAttr;
    varying vec4 vMAttr;
    void main() {
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vWPos = wp.xyz;
      vWNorm = normalize(mat3(modelMatrix) * normal);
      #ifdef USE_COLOR
        vCol = color.rgb;
      #else
        vCol = vec3(1.0);
      #endif
      vWAttr = aW;
      vMAttr = aM;
      vec2 uv = (wp.xz - uBounds.xy) * uBounds.zw;
      vec2 ndc = uv * 2.0 - 1.0;
      // Map higher world Y closer to camera (smaller depth); bias ribbon slightly above terrain beneath it
      float yAdj = wp.y + (aM.y > 0.5 ? 0.25 : 0.0);
      float zNorm = clamp((yAdj - uYRange.x) * uYRange.y, 0.0, 1.0);
      gl_Position = vec4(ndc.x, ndc.y, 1.0 - zNorm * 1.95, 1.0);
    }
  `;

  const matA = new THREE.ShaderMaterial({
    uniforms: { uBounds, uYRange },
    vertexShader: bakeVert,
    fragmentShader: /* glsl */ `
      varying vec3 vWPos;
      varying vec3 vWNorm;
      varying vec4 vMAttr;
      void main() {
        vec3 n = normalize(vWNorm);
        gl_FragColor = vec4(vWPos.y, n.x, n.z, vMAttr.y);
      }
    `,
    side: THREE.DoubleSide,
    depthTest: true,
    depthWrite: true,
  });

  const matB = new THREE.ShaderMaterial({
    uniforms: { uBounds, uYRange },
    vertexShader: bakeVert,
    fragmentShader: /* glsl */ `
      varying vec3 vCol;
      varying vec3 vWAttr;
      varying vec4 vMAttr;
      void main() {
        float wSum = max(1e-4, vWAttr.x + vWAttr.y + vWAttr.z);
        float gwY = vWAttr.y / wSum;
        float outsideGrass = (vMAttr.y < 0.5) ? gwY : 0.0;
        gl_FragColor = vec4(clamp(vCol * 0.5, 0.0, 1.0), clamp(outsideGrass, 0.0, 1.0));
      }
    `,
    vertexColors: true,
    side: THREE.DoubleSide,
    depthTest: true,
    depthWrite: true,
  });

  const matC = new THREE.ShaderMaterial({
    uniforms: { uBounds, uYRange },
    vertexShader: bakeVert,
    fragmentShader: /* glsl */ `
      varying vec4 vMAttr;
      void main() {
        gl_FragColor = vMAttr;
      }
    `,
    side: THREE.DoubleSide,
    depthTest: true,
    depthWrite: true,
  });

  // Obstacle stamp material: zeroes alpha channel in rtBRaw while keeping RGB (vColor) untouched
  const matBlocker = new THREE.ShaderMaterial({
    uniforms: { uBounds },
    vertexShader: /* glsl */ `
      uniform vec4 uBounds;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vec2 ndc = (wp.xz - uBounds.xy) * uBounds.zw * 2.0 - 1.0;
        gl_Position = vec4(ndc.x, ndc.y, 0.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      void main() {
        gl_FragColor = vec4(0.0, 0.0, 0.0, 0.0);
      }
    `,
    side: THREE.DoubleSide,
    depthTest: false,
    depthWrite: false,
    transparent: true,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.ZeroFactor,
    blendDst: THREE.OneFactor,
    blendEquationAlpha: THREE.AddEquation,
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.ZeroFactor,
  });

  // Build lightweight proxy bake scenes (reusing geometries, zero allocation of vertex data)
  const sceneGround = new THREE.Scene();
  const proxyGround = [];
  for (let i = 0; i < groundMeshes.length; i++) {
    const src = groundMeshes[i];
    const m = new THREE.Mesh(src.geometry, matA);
    m.matrixAutoUpdate = false;
    m.matrix.copy(src.matrixWorld);
    m.matrixWorld.copy(src.matrixWorld);
    m.frustumCulled = false;
    sceneGround.add(m);
    proxyGround.push(m);
  }

  const sceneBlock = new THREE.Scene();
  for (let i = 0; i < blockerMeshes.length; i++) {
    const src = blockerMeshes[i];
    if (src.isInstancedMesh) continue;
    const m = new THREE.Mesh(src.geometry, matBlocker);
    m.matrixAutoUpdate = false;
    m.matrix.copy(src.matrixWorld);
    m.matrixWorld.copy(src.matrixWorld);
    m.frustumCulled = false;
    sceneBlock.add(m);
  }

  // Save renderer state cleanly
  const prevTarget = renderer.getRenderTarget();
  const prevClearColor = new THREE.Color();
  renderer.getClearColor(prevClearColor);
  const prevClearAlpha = renderer.getClearAlpha();
  const prevAutoClear = renderer.autoClear;
  const prevShadow = renderer.shadowMap.enabled;
  const prevTone = renderer.toneMapping;

  renderer.shadowMap.enabled = false;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.autoClear = true;

  // Pass 1: Height, Normal, Inside flag -> rtA
  renderer.setRenderTarget(rtA);
  renderer.setClearColor(0x000000, 1);
  renderer.clear(true, true, false);
  renderer.render(sceneGround, orthoCam);

  // Pass 2: vColor + grass allow mask -> rtBRaw, then stamp all building/stand/wall blockers to alpha = 0
  for (let i = 0; i < proxyGround.length; i++) proxyGround[i].material = matB;
  renderer.setRenderTarget(rtBRaw);
  renderer.setClearColor(0x808080, 0);
  renderer.clear(true, true, false);
  renderer.render(sceneGround, orthoCam);

  renderer.autoClear = false;
  renderer.render(sceneBlock, orthoCam);
  renderer.autoClear = true;

  // Pass 3: vM (dOut, inside, shoreProx, wallProx) -> rtC
  for (let i = 0; i < proxyGround.length; i++) proxyGround[i].material = matC;
  renderer.setRenderTarget(rtC);
  renderer.setClearColor(0x000000, 0);
  renderer.clear(true, true, false);
  renderer.render(sceneGround, orthoCam);

  // Pass 4: conservative 3x3 erosion on rtBRaw.a * CPU exclusion mask * outside-only check -> rtB
  const tCpuBlock = _bakeCpuExclusionTexture(bounds, scn, veg, standHit, underBridge);
  const matErode = new THREE.ShaderMaterial({
    uniforms: {
      tRawB: { value: rtBRaw.texture },
      tFieldA: { value: rtA.texture },
      tCpuBlock: { value: tCpuBlock },
      uTexel: { value: new THREE.Vector2(0.85 / fieldRes, 0.85 / fieldRes) },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D tRawB;
      uniform sampler2D tFieldA;
      uniform sampler2D tCpuBlock;
      uniform vec2 uTexel;
      varying vec2 vUv;
      void main() {
        vec4 center = texture2D(tRawB, vUv);
        float minA = center.a;
        float maxIn = texture2D(tFieldA, vUv).a;
        for (int dy = -1; dy <= 1; dy++) {
          for (int dx = -1; dx <= 1; dx++) {
            vec2 o = vec2(float(dx), float(dy)) * uTexel;
            minA = min(minA, texture2D(tRawB, vUv + o).a);
            maxIn = max(maxIn, texture2D(tFieldA, vUv + o).a);
          }
        }
        float cpuOk = texture2D(tCpuBlock, vUv).r;
        float finalAllow = minA * cpuOk * (1.0 - step(0.05, maxIn));
        gl_FragColor = vec4(center.rgb, finalAllow);
      }
    `,
    depthTest: false,
    depthWrite: false,
  });

  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const quadScene = new THREE.Scene();
  quadScene.add(new THREE.Mesh(quadGeo, matErode));
  renderer.setRenderTarget(rtB);
  renderer.setClearColor(0x808080, 0);
  renderer.clear(true, false, false);
  renderer.render(quadScene, orthoCam);

  // Restore renderer state completely
  renderer.setRenderTarget(prevTarget);
  renderer.setClearColor(prevClearColor, prevClearAlpha);
  renderer.autoClear = prevAutoClear;
  renderer.shadowMap.enabled = prevShadow;
  renderer.toneMapping = prevTone;

  // Dispose temporary bake-only resources immediately (zero runtime overhead)
  matA.dispose();
  matB.dispose();
  matC.dispose();
  matBlocker.dispose();
  matErode.dispose();
  quadGeo.dispose();
  tCpuBlock.dispose();
  rtBRaw.dispose();

  return {
    tFieldA: rtA.texture,
    tFieldB: rtB.texture,
    tFieldC: rtC.texture,
    bounds,
    disposables,
  };
}

// ============================================================================
// 4. SHARED GPU PLACEMENT + SHADING MATERIALS (MeshStandardMaterial + onBeforeCompile)
// ============================================================================

const GRASS_VERTEX_HELPERS = /* glsl */ `
float gHash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float gNoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = gHash21(i);
  float b = gHash21(i + vec2(1.0, 0.0));
  float c = gHash21(i + vec2(0.0, 1.0));
  float d = gHash21(i + vec2(1.0, 1.0));
  return a + (b - a) * u.x + (c - a) * u.y + (a - b - c + d) * u.x * u.y;
}

// Apply travelling wind gusts + 4-car aero wake deflection to a blade vertex (roots pinned at hFrac = 0)
void applyWindAndWake(
  inout vec3 wp,
  vec3 rootPos,
  float hFrac,
  float windAmp,
  float uTime,
  vec4 uWake[4],
  float wakeMul
) {
  float bend = hFrac * hFrac;
  // Two-wave travelling gust field across the circuit
  float gustEnv = 0.45 + 0.55 * sin(dot(rootPos.xz, vec2(0.032, 0.024)) - uTime * 0.85);
  float wave1 = sin(dot(rootPos.xz, vec2(0.11, 0.07)) - uTime * 2.15);
  float wave2 = cos(dot(rootPos.xz, vec2(-0.06, 0.15)) - uTime * 1.45) * 0.45;
  float micro = sin(uTime * 3.7 + rootPos.x * 1.9 + rootPos.z * 2.3) * 0.18;
  float wX = (wave1 * 0.78 + wave2 * 0.35 + micro) * gustEnv * windAmp;
  float wZ = (wave1 * 0.48 - wave2 * 0.55 + micro * 0.7) * gustEnv * windAmp;
  wp.x += wX * bend;
  wp.z += wZ * bend;
  wp.y -= (wX * wX + wZ * wZ) * 0.45 * bend;

  // Aero car-wake deflection around up to 4 passing F1 cars
  if (wakeMul > 0.01) {
    for (int i = 0; i < 4; i++) {
      vec4 wk = uWake[i];
      if (wk.w <= 0.01) continue;
      vec2 d = rootPos.xz - wk.xz;
      float d2 = dot(d, d);
      if (d2 < 38.0 && d2 > 0.001) {
        float push = (1.0 - smoothstep(0.6, 38.0, d2)) * wk.w * wakeMul * bend;
        vec2 dir = d * inversesqrt(d2);
        wp.xz += dir * (push * 0.16);
        wp.y -= push * 0.065;
      }
    }
  }
}
`;

function _createGrassMaterial({
  mode, // 'verge' | 'rough' | 'plants'
  sharedUniforms,
  layerUniforms,
  tRibbonGeom,
  tRibbonBand,
  tFieldA,
  tFieldB,
  tFieldC,
  fieldBounds,
  trackLen,
  vergeTint,
  windAmp,
  wakeMul,
  isMownHero,
  allowBand2,
  maxMownWidth,
}) {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.90,
    metalness: 0.0,
    side: THREE.DoubleSide,
    envMapIntensity: 0.52,
  });

  const uniforms = {
    ...sharedUniforms,
    ...layerUniforms,
    uWindAmp: { value: windAmp },
    uWakeMul: { value: wakeMul },
    uIsMownHero: { value: isMownHero ? 1.0 : 0.0 },
    uAllowBand2: { value: allowBand2 ? 1.0 : 0.0 },
    uMaxMownW: { value: maxMownWidth },
    uTrackLen: { value: trackLen },
    uRibbonN: { value: RIBBON_SAMPLES },
    uVergeTint: { value: new THREE.Vector3(vergeTint[0], vergeTint[1], vergeTint[2]) },
    uFieldBounds: { value: fieldBounds },
    tRibbonGeom: { value: tRibbonGeom },
    tRibbonBand: { value: tRibbonBand },
    tFieldA: { value: tFieldA },
    tFieldB: { value: tFieldB },
    tFieldC: { value: tFieldC },
  };

  mat.userData.grassUniforms = uniforms;
  mat.customProgramCacheKey = () => `grass-gpu-v4-${mode}`;

  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);

    const vertCommon = /* glsl */ `
#include <common>
attribute vec4 aBlade;
attribute vec2 aSlot; // x=permuted grid slot index, y=stable normalized density rank [0,1)

uniform float uTime, uDensity, uZoomScale, uWindAmp, uWakeMul;
uniform float uIsMownHero, uAllowBand2, uMaxMownW, uTrackLen, uRibbonN;
uniform float uAnchorS, uTrackFwd;
uniform vec3 uCamPos, uCamFwdXZ, uVergeTint;
uniform mat4 uViewProj;
uniform vec4 uGridCfg;   // x=stepS/stepXZ, y=stepD/stepXZ, z=nS/nX, w=nD/nZ
uniform vec4 uFadeCfg;   // x=fadeIn0, y=fadeIn1, z=fadeOut0, w=fadeOut1
uniform vec2 uWinCfg;    // x=how far this layer's window is certain to reach, y=the same for the cascade it takes over from (0: none)
uniform vec4 uWake[4];
uniform vec4 uGroundCfg;
uniform vec4 uFieldBounds;
uniform sampler2D tRibbonGeom;
uniform sampler2D tRibbonBand;
uniform sampler2D tFieldA;
uniform sampler2D tFieldB;
uniform sampler2D tFieldC;

varying vec3 vWorldPos;
varying vec4 vMeta;
varying vec3 vGroundNorm;
varying vec3 vGroundNormView;
varying vec3 vTint;
varying vec4 vBladeInfo; // x=hFrac, y=bladeType, z=tuftRand, w=bladeRand
varying float vEdgeDirt;

${GRASS_VERTEX_HELPERS}
`;

    let vertPlacement = '';
    if (mode === 'verge') {
      vertPlacement = /* glsl */ `
  bool gCulled = false;
  vec3 gRoot = vec3(0.0);
  vec3 gNorm = vec3(0.0, 1.0, 0.0);
  vec4 gMeta = vec4(0.0, 1.0, 0.0, 0.0);
  vec3 gTint = uVergeTint;
  float gScaleXZ = 1.0;
  float gScaleY = 1.0;
  float gYaw = 0.0;
  float gTuftRand = 0.5;
  float gEdgeDirt = 0.0;
  float gMowLean = 0.0;
  vec2 gTrackTan = vec2(1.0, 0.0);

  {
    float stepS = uGridCfg.x;
    float stepD = uGridCfg.y;
    float nS = uGridCfg.z;
    float nD = uGridCfg.w;

    float slotIdx = aSlot.x;
    float slotRank = aSlot.y;
    float side = (mod(slotIdx, 2.0) < 0.5) ? 1.0 : -1.0;
    float pairIdx = floor(slotIdx * 0.5);
    float iD = mod(pairIdx, nD);
    float iS = floor(pairIdx / nD);

    // Toroidal clipmap wrap along s: every world cell keeps a permanent, lap-invariant slotRank
    float biasCells = uTrackFwd * (nS * ${VERGE_BIAS.toFixed(3)});
    float cellS0 = floor(uAnchorS / stepS + biasCells - nS * 0.5);
    float dS = floor(iS - cellS0 + 0.5);
    float rS = dS - nS * floor(dS / nS);
    if (rS >= nS - 0.5) rS -= nS;
    if (rS < -0.5) rS += nS;
    float cellS = cellS0 + rS;
    float edgeS = min(rS, (nS - 1.0) - rS);
    float winFade = smoothstep(0.0, max(2.0, nS * ${WIN_RAMP.toFixed(3)}), edgeS);
    float totalCellsS = max(1.0, floor(uTrackLen / stepS + 0.5));
    float cellSWrap = mod(mod(cellS, totalCellsS) + totalCellsS, totalCellsS);

    // First look up ribbon station using cellS center to find exact grass band for this side
    float sCenter = mod(mod((cellS + 0.5) * stepS, uTrackLen) + uTrackLen, uTrackLen);
    float uC = sCenter / uTrackLen;
    float du = 0.85 / uRibbonN;
    float bandRow = (side > 0.0) ? (0.5 / 3.0) : (1.5 / 3.0);

    vec4 b0 = texture2D(tRibbonBand, vec2(uC, bandRow));
    vec4 bP = texture2D(tRibbonBand, vec2(fract(uC + du), bandRow));
    vec4 bM = texture2D(tRibbonBand, vec2(fract(uC - du), bandRow));
    // Conservative intersection across adjacent stations prevents any leak at gravel/pit/bridge borders
    float dMin1 = max(b0.x, max(bP.x, bM.x));
    float dMax1 = min(b0.y, min(bP.y, bM.y));
    float dMin2 = max(b0.z, max(bP.z, bM.z));
    float dMax2 = min(b0.w, min(bP.w, bM.w));

    vec4 bInfo = texture2D(tRibbonBand, vec2(uC, 2.5 / 3.0));
    float wallDistSide = (side > 0.0) ? bInfo.x : bInfo.y;

    bool useBand2 = (uAllowBand2 > 0.5) && (iD >= nD - 5.5);
    float bandLo = useBand2 ? dMin2 : dMin1;
    float bandHi = useBand2 ? dMax2 : dMax1;
    float rowLocal = useBand2 ? (iD - (nD - 5.0)) : iD;

    if (bandHi <= bandLo + 0.08 || winFade < 0.01) {
      gCulled = true;
    } else {
      // Snap lateral cell to world integer stepD so tufts never slide across d
      float cellD = floor(bandLo / stepD) + rowLocal;
      vec2 cellKey = vec2(cellSWrap, cellD + (side > 0.0 ? 0.0 : 4096.0));
      float h0 = gHash21(cellKey);
      float h1 = gHash21(cellKey + vec2(17.3, 41.7));
      float h2 = gHash21(cellKey + vec2(83.1, 13.9));
      float h3 = gHash21(cellKey + vec2(29.7, 97.3));

      float jitterAmt = (uIsMownHero > 0.5) ? 0.68 : 0.88;
      float sVal = (cellS + 0.5 + (h0 - 0.5) * jitterAmt) * stepS;
      float sWrap = mod(mod(sVal, uTrackLen) + uTrackLen, uTrackLen);
      float dAbs = (cellD + 0.5 + (h1 - 0.5) * jitterAmt) * stepD;

      float dFromEdge = dAbs - dMin1;
      bool inHeroBand = (!useBand2) && (dFromEdge <= uMaxMownW);

      if (dAbs < bandLo || dAbs > bandHi || (uIsMownHero > 0.5 && !inHeroBand)) {
        gCulled = true;
      } else {
        float uTex = sWrap / uTrackLen;
        vec4 r0 = texture2D(tRibbonGeom, vec2(uTex, 0.25));
        vec4 r1 = texture2D(tRibbonGeom, vec2(uTex, 0.75));
        vec2 nLat = normalize(vec2(r1.x, r1.y));
        gTrackTan = vec2(-nLat.y, nLat.x);
        gRoot = vec3(r0.x + side * dAbs * nLat.x, r0.y, r0.z + side * dAbs * nLat.y);

        float gny = sqrt(max(0.08, 1.0 - r0.w * r0.w - r1.z * r1.z));
        gNorm = normalize(vec3(r0.w, gny, r1.z));

        float camDist = length(gRoot - uCamPos);
        // Never frustum-cull within 2.8 m of the lens so low 0.4 m close-ups keep 100% density right at the camera
        vec4 clipP = uViewProj * vec4(gRoot + vec3(0.0, 0.12, 0.0), 1.0);
        if (camDist > 2.8 && (clipP.w < -1.5 || abs(clipP.x) > clipP.w * 1.18 + 0.8 || abs(clipP.y) > clipP.w * 1.24 + 0.8)) {
          gCulled = true;
        } else {
          float effDist = camDist / uZoomScale;

          // Staggered distance fade: Verge C1 is active from 0 m outside C0's 6 m mown strip or on Band 2
          bool needFadeIn = (uFadeCfg.y > 0.01) && (inHeroBand || uIsMownHero < 0.0);
          float fadeK = ${(1 - FADE_SPREAD).toFixed(3)} + ${(2 * FADE_SPREAD).toFixed(3)} * h2;
          float fIn = needFadeIn
            ? smoothstep(uFadeCfg.x * fadeK, uFadeCfg.y * fadeK, effDist)
            : 1.0;
          float fOut = 1.0 - smoothstep(uFadeCfg.z * fadeK, uFadeCfg.w * fadeK, effDist);
          // Through a long lens the fades stretch: they still end inside the window, and the next cascade is up by then
          if (needFadeIn && uWinCfg.y > 0.0) fIn = max(fIn, smoothstep(uWinCfg.y * ${WIN_SOFT.toFixed(2)}, uWinCfg.y, camDist));
          fOut *= 1.0 - smoothstep(uWinCfg.x * ${WIN_SOFT.toFixed(2)}, uWinCfg.x, camDist);
          // Smooth governor density sink (100% full at uDensity==1.0; sinks blades into ground before tail trim)
          float densK = smoothstep(slotRank * 0.88, slotRank * 0.88 + 0.12, uDensity);
          float visH = fIn * fOut * densK * winFade;

          if (visH < 0.015) {
            gCulled = true;
          } else {
            // Feather height gently at the dirt verge border right next to kerb/asphalt
            float edgeFeather = 0.56 + 0.44 * smoothstep(0.0, 0.30, dAbs - bandLo);
            gEdgeDirt = 1.0 - smoothstep(0.0, 0.28, dAbs - bandLo);
            // Smooth natural height rise beyond the 6 m mown strip on wide grass corner run-offs
            float wideRough = smoothstep(5.6, 8.8, dFromEdge) * (1.0 - uIsMownHero);
            float hRand = 0.78 + 0.44 * h3;
            gScaleY = visH * edgeFeather * hRand * (1.0 + wideRough * 1.35);
            gScaleXZ = (0.84 + 0.34 * h1) * (0.55 + 0.45 * min(1.0, visH * 1.8));
            gYaw = h0 * 6.2831853;
            gTuftRand = h2;

            float wallProx = clamp(1.0 - max(0.0, wallDistSide - dAbs) / 2.8, 0.0, 1.0);
            gMeta = vec4(sWrap, 1.0, side * dAbs, wallProx);
            gTint = uVergeTint * r1.w;
            // Subtle directional blade-lay tilt matching ground mowing stripes
            gMowLean = (smoothstep(-0.22, 0.22, sin(sWrap * 0.5236)) * 2.0 - 1.0) * (1.0 - wideRough);
          }
        }
      }
    }
  }
`;
    } else {
      const isPlants = mode === 'plants';
      vertPlacement = /* glsl */ `
  bool gCulled = false;
  vec3 gRoot = vec3(0.0);
  vec3 gNorm = vec3(0.0, 1.0, 0.0);
  vec4 gMeta = vec4(0.0);
  vec3 gTint = vec3(1.0);
  float gScaleXZ = 1.0;
  float gScaleY = 1.0;
  float gYaw = 0.0;
  float gTuftRand = 0.5;
  float gEdgeDirt = 0.0;
  float gMowLean = 0.0;
  vec2 gTrackTan = vec2(1.0, 0.0);

  {
    float stepXZ = uGridCfg.x;
    float nX = uGridCfg.z;
    float nZ = uGridCfg.w;

    float slotIdx = aSlot.x;
    float slotRank = aSlot.y;
    float ix = mod(slotIdx, nX);
    float iz = floor(slotIdx / nX);

    // Toroidal world XZ clipmap window: every world cell keeps a permanent, motion-invariant slotRank
    vec2 centerXZ = uCamPos.xz + uCamFwdXZ.xz * (nX * stepXZ * ${ROUGH_FWD.toFixed(3)});
    vec2 cell0 = floor(centerXZ / stepXZ - vec2(nX, nZ) * 0.5);
    vec2 dXZ = floor(vec2(ix, iz) - cell0 + 0.5);
    vec2 rXZ = dXZ - vec2(nX, nZ) * floor(dXZ / vec2(nX, nZ));
    if (rXZ.x >= nX - 0.5) rXZ.x -= nX;
    if (rXZ.x < -0.5) rXZ.x += nX;
    if (rXZ.y >= nZ - 0.5) rXZ.y -= nZ;
    if (rXZ.y < -0.5) rXZ.y += nZ;
    vec2 cell = cell0 + rXZ;
    vec2 edgeXZ = min(rXZ, vec2(nX - 1.0, nZ - 1.0) - rXZ);
    float winFade = smoothstep(0.0, max(2.0, nX * ${WIN_RAMP.toFixed(3)}), min(edgeXZ.x, edgeXZ.y));

    float h0 = gHash21(cell);
    float h1 = gHash21(cell + vec2(19.7, 53.1));
    float h2 = gHash21(cell + vec2(71.3, 11.9));
    float h3 = gHash21(cell + vec2(37.1, 89.3));

    vec2 worldXZ = (cell + 0.5 + (vec2(h0, h1) - 0.5) * 0.88) * stepXZ;
    vec2 fuv = (worldXZ - uFieldBounds.xy) * uFieldBounds.zw;

    if (winFade < 0.01 || fuv.x < 0.004 || fuv.x > 0.996 || fuv.y < 0.004 || fuv.y > 0.996) {
      gCulled = true;
    } else {
      vec4 fA = texture2D(tFieldA, fuv);
      vec4 fB = texture2D(tFieldB, fuv);
      vec4 fC = texture2D(tFieldC, fuv);

      float inside = fA.a;
      float allowMask = fB.a;
      float dOut = fC.x;
      float shoreProx = fC.z;
      float ny = sqrt(max(0.05, 1.0 - fA.y * fA.y - fA.z * fA.z));

      // Keep outside meadow strictly off barriers, roads, buildings, water, and sheer cliffs
      bool badSurf = (inside > 0.08) || (allowMask < 0.55) || (dOut < 0.85) || (shoreProx > 0.25) || (ny < 0.68);
      // Exclude perimeter marshal service road (matches evalGrassGround exact band dOut ~ 8.0..13.2 m)
      if (!badSurf && uGroundCfg.w > 0.5 && ny > 0.84 && abs(dOut - 10.6) < 3.4) {
        badSurf = true;
      }
      ${isPlants ? `
      // Cluster clover/broadleaf/wildflower patches into organic meadow drifts away from barriers
      float driftN = gNoise2(worldXZ * 0.085 + vec2(4.2, 1.9));
      if (!badSurf && (uGroundCfg.y > 2.4 || dOut < 3.0 || driftN < 0.54)) {
        badSurf = true;
      }
      ` : ''}

      if (badSurf) {
        gCulled = true;
      } else {
        gRoot = vec3(worldXZ.x, fA.x, worldXZ.y);
        gNorm = normalize(vec3(fA.y, ny, fA.z));

        float camDist = length(gRoot - uCamPos);
        vec4 clipP = uViewProj * vec4(gRoot + vec3(0.0, 0.25, 0.0), 1.0);
        if (camDist > 3.2 && (clipP.w < -2.0 || abs(clipP.x) > clipP.w * 1.18 + 1.0 || abs(clipP.y) > clipP.w * 1.24 + 1.0)) {
          gCulled = true;
        } else {
          float effDist = camDist / uZoomScale;

          float fadeK = ${(1 - FADE_SPREAD).toFixed(3)} + ${(2 * FADE_SPREAD).toFixed(3)} * h2;
          float fIn = (uFadeCfg.y > 0.01)
            ? smoothstep(uFadeCfg.x * fadeK, uFadeCfg.y * fadeK, effDist)
            : 1.0;
          float fOut = 1.0 - smoothstep(uFadeCfg.z * fadeK, uFadeCfg.w * fadeK, effDist);
          // Through a long lens the fades stretch: they still end inside the window, and the next cascade is up by then
          if (uFadeCfg.y > 0.01 && uWinCfg.y > 0.0) fIn = max(fIn, smoothstep(uWinCfg.y * ${WIN_SOFT.toFixed(2)}, uWinCfg.y, camDist));
          fOut *= 1.0 - smoothstep(uWinCfg.x * ${WIN_SOFT.toFixed(2)}, uWinCfg.x, camDist);
          // Smooth governor density sink (100% full at uDensity==1.0; sinks blades into ground before tail trim)
          float densK = smoothstep(slotRank * 0.88, slotRank * 0.88 + 0.12, uDensity);
          // Smoothly taper height down near eroded edge & steep slopes
          float edgeMask = smoothstep(0.72, 0.96, allowMask) * smoothstep(1.65, 3.0, dOut);
          float visH = fIn * fOut * densK * winFade * (0.45 + 0.55 * edgeMask);

          if (visH < 0.015) {
            gCulled = true;
          } else {
            // Subtle organic meadow height undulation
            float patchH = 0.76 + 0.48 * gNoise2(worldXZ * 0.14 + vec2(2.7, 9.1));
            gScaleY = visH * (0.76 + 0.46 * h3) * patchH;
            gScaleXZ = (0.82 + 0.38 * h1) * (0.58 + 0.42 * min(1.0, visH * 1.8));
            gYaw = h0 * 6.2831853;
            gTuftRand = h2;
            gMeta = vec4(dOut, 0.0, shoreProx, 0.0);
            gTint = fB.rgb * 2.0;
          }
        }
      }
    }
  }
`;
    }

    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', vertCommon)
      .replace('#include <beginnormal_vertex>', /* glsl */ `
        ${vertPlacement}
        float cYw = cos(gYaw);
        float sYw = sin(gYaw);
        vec3 rotN = vec3(normal.x * cYw - normal.z * sYw, normal.y, normal.x * sYw + normal.z * cYw);
        // Bend blade normal strongly toward the underlying ground normal so the field shades as one surface
        vec3 objectNormal = normalize(mix(rotN, gNorm, 0.78));
      `)
      .replace('#include <begin_vertex>', /* glsl */ `
        vec3 transformed = vec3(0.0);
        if (!gCulled) {
          vec3 lp = vec3(position.x * gScaleXZ, position.y * gScaleY, position.z * gScaleXZ);
          vec3 wpLocal = vec3(lp.x * cYw - lp.z * sYw, lp.y, lp.x * sYw + lp.z * cYw);
          // Subtle directional blade-lay lean aligned with mowing stripes on mown verge
          wpLocal.xz += gTrackTan * (gMowLean * aBlade.x * 0.012 * gScaleY);
          // Align blade slightly with ground slope
          vec3 wp = gRoot + wpLocal;
          wp.y += dot(wpLocal.xz, vec2(-gNorm.x, -gNorm.z)) / max(0.35, gNorm.y);
          applyWindAndWake(wp, gRoot, aBlade.x, uWindAmp, uTime, uWake, uWakeMul);
          transformed = wp;
        }
        vWorldPos = transformed;
        vMeta = gMeta;
        vGroundNorm = gNorm;
        vGroundNormView = normalize((viewMatrix * vec4(gNorm, 0.0)).xyz);
        vTint = gTint;
        vBladeInfo = vec4(aBlade.x, aBlade.y, gTuftRand, aBlade.z);
        vEdgeDirt = gEdgeDirt;
      `)
      .replace('#include <project_vertex>', /* glsl */ `
        #include <project_vertex>
        if (gCulled) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        }
      `);

    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', /* glsl */ `
#include <common>
uniform sampler2D tN;
uniform sampler2D tG;
uniform float uPool;
uniform float uWet;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
varying vec3 vWorldPos;
varying vec4 vMeta;
varying vec3 vGroundNorm;
varying vec3 vGroundNormView;
varying vec3 vTint;
varying vec4 vBladeInfo;
varying float vEdgeDirt;
${GRASS_FIELD_MATCH_GLSL}
`)
      .replace('#include <map_fragment>', /* glsl */ `
        float viewDist = length(vViewPosition);
        vec3 gCol;
        float gMowSign;
        float gDryPatch;
        float gRough;
        evalGrassFieldMatch(vWorldPos.xz, vMeta, normalize(vGroundNorm), viewDist, tN, tG, gCol, gMowSign, gDryPatch, gRough);

        float hFrac = clamp(vBladeInfo.x, 0.0, 1.0);
        float bType = vBladeInfo.y;
        float tuftR = vBladeInfo.z;
        float bladeR = vBladeInfo.w;

        // Root takes exact ground-shader colour * vTint so blade base and ground thatch are indistinguishable
        vec3 baseCol = gCol * vTint;

        // Subtle dirt blending right at the kerb/asphalt transition edge
        if (vEdgeDirt > 0.01) {
          vec3 soilLin = uGroundTint.rgb * uGroundTint.rgb * 0.34;
          baseCol = mix(baseCol, soilLin, vEdgeDirt * 0.42 * (1.0 - hFrac * 0.6));
        }

        // Exact ground-matched root value + restrained tip gradient (zero pale/washed-out blades in 0.4 m close-up)
        float vertAO = mix(0.80, 1.02, smoothstep(0.0, 1.0, hFrac));
        vec3 col = baseCol * vertAO;
        // Subtle natural forest-olive tip harmony (matched to tree_engineer canopy palette, zero pale yellow wash)
        col *= mix(vec3(0.97, 1.00, 0.97), vec3(1.00, 1.02, 0.94), hFrac * 0.68);
        col *= (0.94 + 0.12 * tuftR) * (0.95 + 0.10 * bladeR);
        col *= mix(vec3(0.97, 1.01, 0.98), vec3(1.02, 1.01, 0.94), bladeR);

        // Rough meadow straw blades ONLY activate inside the exact same low-frequency dry patches as the ground
        if (bType > 0.5 && bType < 1.5) {
          float dryMix = smoothstep(0.28, 0.78, gDryPatch) * (0.40 + 0.60 * hFrac);
          vec3 strawCol = baseCol * vec3(1.18, 1.10, 0.72) * vertAO;
          col = mix(col, strawCol, dryMix * 0.78);
        } else if (bType > 1.5 && bType < 2.5) {
          // Feathery seed-head spikelet tip (soft wheat-sage, never chalky or orange)
          vec3 seedCol = mix(baseCol * vec3(1.02, 1.03, 0.88), baseCol * vec3(1.18, 1.12, 0.78), smoothstep(0.55, 0.95, hFrac));
          col = mix(col, seedCol * (0.82 + 0.22 * hFrac), smoothstep(0.55, 0.82, hFrac));
        } else if (bType > 2.5 && bType < 3.5) {
          // Broadleaf / clover rosette leaves: slightly deeper lush green
          col = baseCol * vec3(0.84, 0.96, 0.76) * mix(0.68, 1.04, hFrac);
        } else if (bType > 3.5) {
          // Natural meadow-daisy / white-clover florets (muted warm cream or occasional soft buttercup)
          float isYellow = step(0.76, tuftR) * (1.0 - step(1.5, uGroundCfg.y));
          vec3 petalCol = mix(vec3(0.60, 0.59, 0.52), vec3(0.64, 0.56, 0.24), isYellow);
          // Scale softly by ground luminance so florets sit naturally in shadow & sunlight
          float gLum = clamp(dot(baseCol, vec3(0.3, 0.6, 0.1)) * 4.2, 0.28, 1.02);
          col = petalCol * gLum;
        }

        float wetK = 0.0;
        evalGrassNightAndWet(col, vMeta, viewDist, uPool, uWet, wetK);
        diffuseColor.rgb = col;
      `)
      .replace('#include <roughnessmap_fragment>', /* glsl */ `
        #include <roughnessmap_fragment>
        // Matte dry turf (matching ground roughness, killing pale grazing tip sheen); glossy wet film in rain
        float tipSheen = smoothstep(0.25, 0.96, clamp(vBladeInfo.x, 0.0, 1.0));
        roughnessFactor = mix(max(gRough, 0.88), 0.82, tipSheen * 0.25);
        if (wetK > 0.004) {
          roughnessFactor = mix(roughnessFactor, mix(0.36, 0.22, tipSheen), wetK * 0.85);
        }
        roughnessFactor = clamp(roughnessFactor, 0.20, 0.97);
      `)
      .replace('#include <lights_physical_fragment>', /* glsl */ `
        #include <lights_physical_fragment>
        // Clamp grazing sky Fresnel on dry grass tips so blades never turn pale/silvery at 0.4 m; keep wet rain sheen
        material.specularColor = mix(vec3(0.012), vec3(0.048), wetK);
        material.specularF90 = mix(0.22, 0.88, wetK);
      `)
      .replace('#include <normal_fragment_begin>', /* glsl */ `
        #include <normal_fragment_begin>
        // Prevent DoubleSide back-face flip from turning grass blades dark; blend strongly to ground normal
        vec3 gNView = normalize(vGroundNormView);
        if (dot(normal, gNView) < 0.0) normal = -normal;
        normal = normalize(mix(normal, gNView, 0.78));
      `)
      .replace('#include <emissivemap_fragment>', /* glsl */ `
        #include <emissivemap_fragment>
        // Restrained sun translucency (warm sunlit olive-green glow when looking into the sun, never chalky)
        vec3 viewDirW = normalize(cameraPosition - vWorldPos);
        float backLit = pow(clamp(dot(-viewDirW, uSunDir), 0.0, 1.0), 4.5);
        float sssMask = smoothstep(0.24, 0.96, clamp(vBladeInfo.x, 0.0, 1.0));
        float sss = backLit * sssMask * (1.0 - wetK * 0.30) * (1.0 - uPool * 0.88);
        vec3 sunNorm = min(uSunColor, vec3(1.10));
        totalEmissiveRadiance += diffuseColor.rgb * sunNorm * vec3(0.84, 1.08, 0.34) * (sss * 0.22);
      `);
  };

  return mat;
}

// ============================================================================
// 5. PUBLIC FACTORY: createGrassSystem(...)
// ============================================================================

export function createGrassSystem({
  renderer = null,
  scene = null,
  group: parentGroup = null,
  track = null,
  scn: scnArg = null,
  path: pathArg = null,
  terrain: terrainArg = null,
  veg: vegArg = null,
  sky = null,
  uniforms: natureUniforms = null,
  quality = 'high',
  standHit = null,
  underBridge = null,
} = {}) {
  const veg = vegArg || track?.group?.userData?.vegetation || null;
  const scn = scnArg || veg?.scn || track?.scenery || {};
  const path = pathArg || veg?.path || track?.path || null;
  const terrain = terrainArg || veg?.terrain || track?.terrain || null;

  const group = new THREE.Group();
  group.name = 'grass_system';
  if (parentGroup) parentGroup.add(group);
  else if (scene) scene.add(group);

  const isArid = !!(scn && (scn.ground === 'sand' || scn.setting === 'desert' || scn.id === 'yas-marina'));
  const groundMat = track?.materials?.ground || null;
  const gU = groundMat?.userData?.uniforms || null;
  const groundProfile = groundMat?.userData?.groundProfile || groundProfileFor(scn, path, quality);

  // Fallback neutral 1x1 textures when running headless (e.g. Node unit tests without WebGL)
  const fallbackTexN = _makeFallbackTex(128, 128, 128, 255, false);
  const fallbackTexG = _makeFallbackTex(88, 118, 62, 255, false);

  const vergeGrass = (scn && scn.ground === 'grass' && Array.isArray(scn.groundTint))
    ? [scn.groundTint[0] * 0.85 + 0.144, scn.groundTint[1] * 0.85 + 0.153, scn.groundTint[2] * 0.85 + 0.132]
    : [1.0, 1.0, 1.0];

  const disposables = [fallbackTexN, fallbackTexG];

  if (!path) {
    const emptyStats = () => ({ instances: 0, tris: 0, calls: 0, totalPlaced: 0, chunksVisible: 0, quality, density: 1, targetDensity: 1, perLayer: {} });
    return {
      group,
      update() { return emptyStats(); },
      setQuality() {},
      setDensity() {},
      getDensity() { return { current: 1, target: 1 }; },
      setWake() {},
      setSun() {},
      markDirty() {},
      sampleAuditPositions() { return []; },
      stats: emptyStats,
      dispose() {
        for (const d of disposables) d.dispose && d.dispose();
        if (group.parent) group.parent.remove(group);
      },
    };
  }

  let curQuality = TIER_CFG[quality] ? quality : 'high';
  let curDensity = 1.0;
  let targetDensity = 1.0;
  let simTime = 0;

  // 1. Bake exact 1D track ribbon textures (takes ~5 ms in pure JS)
  const { tRibbonGeom, tRibbonBand, bandData } = _bakeRibbonTextures(path, scn, isArid);
  disposables.push(tRibbonGeom, tRibbonBand);

  // 2. Bake circuit field textures once on GPU (takes ~3-5 ms during load, zero runtime passes)
  const initCfg = _tier(curQuality);
  const { tFieldA, tFieldB, tFieldC, bounds, disposables: fieldDisp } = _bakeCircuitFieldGPU({
    renderer, track, path, scn, veg, standHit, underBridge, fieldRes: initCfg.fieldRes, isArid,
  });
  for (const d of fieldDisp) disposables.push(d);

  // 3. Shared uniforms updated cheaply once per frame (ZERO buffer uploads!)
  const wakeVecs = [
    new THREE.Vector4(0, 0, 0, 0),
    new THREE.Vector4(0, 0, 0, 0),
    new THREE.Vector4(0, 0, 0, 0),
    new THREE.Vector4(0, 0, 0, 0),
  ];

  const sharedUniforms = {
    uTime: natureUniforms?.uTime || { value: 0 },
    uDensity: { value: 1.0 },
    uZoomScale: { value: 1.0 },
    uAnchorS: { value: 0.0 },
    uTrackFwd: { value: 1.0 },
    uCamPos: { value: new THREE.Vector3() },
    uCamFwdXZ: { value: new THREE.Vector3(1, 0, 0) },
    uViewProj: { value: new THREE.Matrix4() },
    uWake: natureUniforms?.uCars || { value: wakeVecs },
    uSunDir: natureUniforms?.uSunDir || { value: new THREE.Vector3(0.45, 0.72, 0.52).normalize() },
    uSunColor: { value: new THREE.Vector3(1.0, 0.96, 0.88) },
    tN: gU?.tN || { value: fallbackTexN },
    tG: gU?.tG || { value: fallbackTexG },
    uPool: gU?.uPool || { value: scn?.night ? 1 : 0 },
    uWet: gU?.uWet || { value: 0 },
    uGroundCfg: gU?.uGroundCfg || { value: groundProfile.uGroundCfg },
    uGroundTint: gU?.uGroundTint || { value: groundProfile.uGroundTint },
    uRunoffCfg: gU?.uRunoffCfg || { value: groundProfile.uRunoffCfg },
  };

  // Helper to determine max slot capacity across all tiers so runtime setQuality never reallocates
  const maxVergeSlots = (key) => Math.max(
    ...Object.values(TIER_CFG).map((c) => c[key].nS * c[key].nD * 2),
  );
  const maxGridSlots = (key) => Math.max(
    ...Object.values(TIER_CFG).map((c) => c[key].n * c[key].n),
  );

  // 4. Build the 6 static InstancedBufferGeometry layers
  const layers = {};

  const addLayer = (name, mode, geo, { windAmp, wakeMul, isMownHero = false, allowBand2 = false, maxMownWidth = 6.2 }) => {
    const layerUniforms = {
      uGridCfg: { value: new THREE.Vector4(1, 1, 1, 1) },
      uFadeCfg: { value: new THREE.Vector4(0, 0, 50, 100) },
      uWinCfg: { value: new THREE.Vector2(1e6, 0) },
    };
    const mat = _createGrassMaterial({
      mode,
      sharedUniforms,
      layerUniforms,
      tRibbonGeom,
      tRibbonBand,
      tFieldA,
      tFieldB,
      tFieldC,
      fieldBounds: bounds.boundsVec,
      trackLen: path.length,
      vergeTint: vergeGrass,
      windAmp,
      wakeMul,
      isMownHero,
      allowBand2,
      maxMownWidth,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = name;
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.visible = !isArid;
    group.add(mesh);

    const trisPerInst = geo.index ? (geo.index.count / 3) : (geo.attributes.position.count / 3);
    disposables.push(geo, mat);
    layers[name] = { mesh, geo, mat, layerUniforms, trisPerInst, mode, baseCount: 0, shuffleSeed: 1009 + Object.keys(layers).length * 97 };
  };

  // Verge C0: Ultra-dense mown turf right beside track (4.4-7.8 cm tall, 4.0-6.5 mm wide, 12 hero 2-seg + 6 under-thatch = 18 blades/tuft -> ~2,812 blades/m^2!)
  addLayer('grass_verge_c0', 'verge', _buildMownTuftGeo({
    bladeCount: 12, underCount: 6, segs: 2, hMin: 0.044, hMax: 0.078, wMin: 0.0042, wMax: 0.0068,
    crownR: 0.068, leanMin: 0.014, leanMax: 0.038, maxSlots: maxVergeSlots('vergeC0'), seed: 101,
  }), { windAmp: 0.006, wakeMul: 0.85, isMownHero: true, allowBand2: false, maxMownWidth: 6.15 });

  // Verge C1: Mid mown verge + wide corner run-off transition (12 tapered 1-seg blades/tuft beyond nearest ring)
  addLayer('grass_verge_c1', 'verge', _buildMownTuftGeo({
    bladeCount: 12, segs: 1, hMin: 0.048, hMax: 0.084, wMin: 0.0092, wMax: 0.0145,
    crownR: 0.115, leanMin: 0.016, leanMax: 0.046, maxSlots: maxVergeSlots('vergeC1'), seed: 202,
  }), { windAmp: 0.009, wakeMul: 0.70, isMownHero: false, allowBand2: true, maxMownWidth: 6.15 });

  // Verge C2: Far mown verge fading seamlessly into procedural ground shader out to 195-230 m+
  addLayer('grass_verge_c2', 'verge', _buildMownTuftGeo({
    bladeCount: 5, segs: 1, hMin: 0.052, hMax: 0.088, wMin: 0.025, wMax: 0.036,
    crownR: 0.25, leanMin: 0.022, leanMax: 0.055, maxSlots: maxVergeSlots('vergeC2'), seed: 303,
  }), { windAmp: 0.012, wakeMul: 0.35, isMownHero: false, allowBand2: true, maxMownWidth: 6.15 });

  // Rough C0: Dense rough meadow grass on banks & infield (15-35 cm tall, 4 curved 2-seg hero + 6 base blades + 2 slender seed heads)
  addLayer('grass_rough_c0', 'rough', _buildRoughTuftGeo({
    bladeCount: 10, seedHeads: 2, heroSegs: 2, baseSegs: 1, compactSeeds: false,
    hMin: 0.15, hMax: 0.35, wMin: 0.0085, wMax: 0.0138,
    crownR: 0.175, maxSlots: maxGridSlots('roughC0'), seed: 404,
  }), { windAmp: 0.042, wakeMul: 1.0 });

  // Rough C1: Mid/far rough meadow fading seamlessly into terrain hills out to 195-230 m+ (6 1-seg blades + 1 compact seed head)
  addLayer('grass_rough_c1', 'rough', _buildRoughTuftGeo({
    bladeCount: 6, seedHeads: 1, heroSegs: 1, baseSegs: 1, compactSeeds: true,
    hMin: 0.17, hMax: 0.36, wMin: 0.026, wMax: 0.041,
    crownR: 0.44, maxSlots: maxGridSlots('roughC1'), seed: 505,
  }), { windAmp: 0.048, wakeMul: 0.45 });

  // Ground Plants: Clustered broadleaf / clover rosettes & small meadow wildflowers outside barriers
  addLayer('grass_plants', 'plants', _buildPlantClusterGeo(maxGridSlots('plants'), 606), {
    windAmp: 0.018, wakeMul: 0.40,
  });

  // Safe underground tail trim: every instance past activeCount already has slotRank*0.88 >= curDensity + 0.015 (densK === 0)
  function _activeCountFor(baseCount, density) {
    if (baseCount <= 0) return 0;
    if (density >= 0.999) return baseCount;
    const activeFrac = Math.min(1.0, Math.max(0.0, (density + 0.015) / 0.88));
    return Math.min(baseCount, Math.ceil(baseCount * activeFrac));
  }

  function _fillShuffledSlots(L, baseCount) {
    const slotAttr = L.geo.attributes.aSlot;
    if (!slotAttr || baseCount <= 0) return;
    const perm = new Int32Array(baseCount);
    for (let i = 0; i < baseCount; i++) perm[i] = i;
    const rand = _mulberry(L.shuffleSeed);
    for (let i = baseCount - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = perm[i];
      perm[i] = perm[j];
      perm[j] = tmp;
    }
    const arr = slotAttr.array;
    const inv = 1.0 / baseCount;
    for (let i = 0; i < baseCount; i++) {
      arr[i * 2] = perm[i];
      arr[i * 2 + 1] = (i + 0.5) * inv;
    }
    slotAttr.needsUpdate = true;
  }

  function _syncInstanceCounts(density) {
    for (const k in layers) {
      const L = layers[k];
      const active = _activeCountFor(L.baseCount, density);
      L.geo.instanceCount = active;
      L.mesh.visible = active > 0;
    }
  }

  function _applyTierConfig(q) {
    curQuality = TIER_CFG[q] ? q : 'high';
    const cfg = _tier(curQuality);
    const hasVerge = !isArid && !path.walls;
    const hasRough = !isArid;

    const setFade = (L, f) => {
      L.layerUniforms.uFadeCfg.value.set(f.fadeIn0, f.fadeIn1, f.fadeOut0, f.fadeOut1);
      L.layerUniforms.uWinCfg.value.set(f.reach, f.prevReach);
    };
    const snapStepS = (c) => path.length / (Math.max(1, Math.round(path.length / (c.stepS * c.nS))) * c.nS);
    const plan = grassFadePlan(curQuality, { vergeC0: snapStepS(cfg.vergeC0), vergeC1: snapStepS(cfg.vergeC1), vergeC2: snapStepS(cfg.vergeC2) });

    const applyVerge = (name, c, fade) => {
      const L = layers[name];
      const count = hasVerge ? (c.nS * c.nD * 2) : 0;
      L.baseCount = count;
      if (count > 0) _fillShuffledSlots(L, count);
      const active = _activeCountFor(count, curDensity);
      L.geo.instanceCount = active;
      L.mesh.visible = active > 0;
      // Snap stepS so totalCellsS is an exact integer multiple of nS (lap-invariant toroidal rank)
      L.layerUniforms.uGridCfg.value.set(snapStepS(c), c.stepD, c.nS, c.nD);
      setFade(L, fade);
    };

    const applyGrid = (name, c, enabled, fade) => {
      const L = layers[name];
      const count = (enabled && c.n > 0) ? (c.n * c.n) : 0;
      L.baseCount = count;
      if (count > 0) _fillShuffledSlots(L, count);
      const active = _activeCountFor(count, curDensity);
      L.geo.instanceCount = active;
      L.mesh.visible = active > 0;
      L.layerUniforms.uGridCfg.value.set(c.step, c.step, c.n, c.n);
      setFade(L, fade);
    };

    applyVerge('grass_verge_c0', cfg.vergeC0, plan.vergeC0);
    applyVerge('grass_verge_c1', cfg.vergeC1, plan.vergeC1);
    applyVerge('grass_verge_c2', cfg.vergeC2, plan.vergeC2);
    applyGrid('grass_rough_c0', cfg.roughC0, hasRough, plan.roughC0);
    applyGrid('grass_rough_c1', cfg.roughC1, hasRough, plan.roughC1);
    applyGrid('grass_plants', cfg.plants, hasRough && cfg.plants.n > 0, plan.plants);
  }

  _applyTierConfig(curQuality);

  // Sync live ground shader uniforms (wetness / night pool / textures) if road look updated after init
  function _syncGroundUniforms() {
    const u = track?.materials?.ground?.userData?.uniforms;
    if (!u) return;
    if (u.tN && sharedUniforms.tN.value !== u.tN.value) sharedUniforms.tN.value = u.tN.value;
    if (u.tG && sharedUniforms.tG.value !== u.tG.value) sharedUniforms.tG.value = u.tG.value;
    if (u.uPool) sharedUniforms.uPool.value = u.uPool.value;
    if (u.uWet) sharedUniforms.uWet.value = u.uWet.value;
    if (u.uGroundCfg) sharedUniforms.uGroundCfg.value.copy(u.uGroundCfg.value);
    if (u.uGroundTint) sharedUniforms.uGroundTint.value.copy(u.uGroundTint.value);
    if (u.uRunoffCfg) sharedUniforms.uRunoffCfg.value.copy(u.uRunoffCfg.value);
    const wetNow = sharedUniforms.uWet.value || 0;
    const targetEnv = 0.52 + 0.34 * wetNow;
    for (const k in layers) {
      if (Math.abs(layers[k].mat.envMapIntensity - targetEnv) > 0.005) {
        layers[k].mat.envMapIntensity = targetEnv;
      }
    }
  }

  const _camPos = new THREE.Vector3();
  const _camFwd = new THREE.Vector3();
  const _viewProj = new THREE.Matrix4();
  const _projTmp = {};
  const _atTmp = {};
  const _terrTmp = { y: 0, dist: 0 };

  // Rate-limited smooth governor ramp: 1.0 -> 0.45 takes >=3.67 s down, >=4.58 s up (zero pop/ring)
  const DENSITY_RATE_DOWN = 0.15;
  const DENSITY_RATE_UP = 0.12;

  function update(camera, opts = {}) {
    const dt = typeof opts === 'number' ? opts : (opts?.dt ?? 0.016);
    const safeDt = Math.min(0.05, Math.max(0, Number.isFinite(dt) ? dt : 0.016));
    if (opts && opts.quality && opts.quality !== curQuality && TIER_CFG[opts.quality]) {
      _applyTierConfig(opts.quality);
    }
    if (opts && typeof opts.density === 'number' && Number.isFinite(opts.density)) {
      targetDensity = Math.max(0.40, Math.min(1.0, opts.density));
    }

    if (!natureUniforms?.uTime) {
      simTime += safeDt;
      sharedUniforms.uTime.value = simTime;
    }

    // Rate-limited linear ramp so blades always sink/rise smoothly into ground over >=3.5 s
    const diff = targetDensity - curDensity;
    if (Math.abs(diff) > 1e-4 && safeDt > 0) {
      const maxStep = (diff < 0 ? DENSITY_RATE_DOWN : DENSITY_RATE_UP) * safeDt;
      curDensity = Math.abs(diff) <= maxStep ? targetDensity : curDensity + Math.sign(diff) * maxStep;
      _syncInstanceCounts(curDensity);
    } else if (Math.abs(diff) <= 1e-4 && curDensity !== targetDensity) {
      curDensity = targetDensity;
      _syncInstanceCounts(curDensity);
    }
    sharedUniforms.uDensity.value = curDensity;

    _syncGroundUniforms();

    // Sync sun direction & colour for backlit blade translucency
    if (!natureUniforms?.uSunDir && sky?.sun?.direction) {
      sharedUniforms.uSunDir.value.copy(sky.sun.direction).normalize();
    }
    if (natureUniforms?.uSunColor?.value) {
      const sc = natureUniforms.uSunColor.value;
      sharedUniforms.uSunColor.value.set(sc.r ?? 1, sc.g ?? 0.96, sc.b ?? 0.88);
    }

    if (camera) {
      camera.getWorldPosition(_camPos);
      camera.getWorldDirection(_camFwd);
      sharedUniforms.uCamPos.value.copy(_camPos);

      const fLen = Math.hypot(_camFwd.x, _camFwd.z);
      if (fLen > 1e-4) {
        sharedUniforms.uCamFwdXZ.value.set(_camFwd.x / fLen, 0, _camFwd.z / fLen);
      }

      _viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      sharedUniforms.uViewProj.value.copy(_viewProj);

      // Projected-blade-size FOV scaling for telephoto TV & helicopter cameras (55 deg nominal reference)
      const fov = camera.isPerspectiveCamera ? (camera.fov || 55) : 55;
      const zoomScale = Math.min(2.85, Math.max(0.85, Math.tan((55 * Math.PI) / 360) / Math.tan((fov * Math.PI) / 360)));
      sharedUniforms.uZoomScale.value = zoomScale;

      // Project camera (or look-point when camera is far off-track on a TV tower / helicopter) onto track ribbon
      const pCam = path.project(_camPos.x, _camPos.z, null, _projTmp);
      let anchorS = pCam.s;
      if (Math.abs(pCam.d) > 42 && _camFwd.y < -0.04) {
        const groundY = terrain && typeof terrain.sample === 'function' ? terrain.sample(_camPos.x, _camPos.z, _terrTmp).y : 0;
        const lookDist = Math.min(180, Math.max(18, (_camPos.y - groundY) / (-_camFwd.y)));
        const lx = _camPos.x + _camFwd.x * lookDist;
        const lz = _camPos.z + _camFwd.z * lookDist;
        const pLook = path.project(lx, lz, null, _projTmp);
        anchorS = pLook.s;
      }
      sharedUniforms.uAnchorS.value = anchorS;

      const pt = path.at(anchorS, _atTmp);
      const dotFwd = sharedUniforms.uCamFwdXZ.value.x * pt.tx + sharedUniforms.uCamFwdXZ.value.z * pt.tz;
      sharedUniforms.uTrackFwd.value = Math.max(-1, Math.min(1, dotFwd));
    }

    return stats();
  }

  function setQuality(q) {
    _applyTierConfig(q);
  }

  function setDensity(d) {
    targetDensity = Math.max(0.40, Math.min(1.0, Number.isFinite(d) ? d : 1.0));
  }

  function getDensity() {
    return {
      current: Math.round(curDensity * 1000) / 1000,
      target: Math.round(targetDensity * 1000) / 1000,
    };
  }

  function setWake(cars) {
    const arr = sharedUniforms.uWake.value;
    for (let i = 0; i < 4; i++) {
      const c = cars && cars[i];
      if (c && c.speed > 5) {
        arr[i].set(c.x, c.y || 0, c.z, Math.min(1.0, c.speed / 72.0));
      } else {
        arr[i].set(0, 0, 0, 0);
      }
    }
  }

  function setSun(dir, col) {
    if (dir) sharedUniforms.uSunDir.value.copy(dir).normalize();
    if (col) sharedUniforms.uSunColor.value.set(col.r ?? 1, col.g ?? 0.96, col.b ?? 0.88);
  }

  function markDirty() {
    // GPU clipmaps evaluate live per-frame with zero CPU rebuilds
  }

  // Deterministic CPU sampler matching the exact ribbon band intervals for Step 3 surface-classification audits
  function sampleAuditPositions(count = 2000) {
    const out = [];
    if (isArid || !path) return out;
    const rand = _mulberry(9001);
    const N = RIBBON_SAMPLES;
    const L = path.length;
    const ptTmp = {};
    let tries = 0;
    while (out.length < count && tries < count * 12) {
      tries++;
      const s = rand() * L;
      const side = rand() < 0.5 ? 1 : -1;
      const idx = Math.floor((s / L) * N) % N;
      const idxP = (idx + 1) % N;
      const idxM = (idx + N - 1) % N;
      const rowOff = side > 0 ? 0 : N;
      const dMin1 = Math.max(bandData[(rowOff + idx) * 4], bandData[(rowOff + idxP) * 4], bandData[(rowOff + idxM) * 4]);
      const dMax1 = Math.min(bandData[(rowOff + idx) * 4 + 1], bandData[(rowOff + idxP) * 4 + 1], bandData[(rowOff + idxM) * 4 + 1]);
      if (dMax1 <= dMin1 + 0.08) continue;
      const dAbs = dMin1 + rand() * (dMax1 - dMin1);
      const pt = path.at(s, ptTmp);
      out.push({
        x: pt.x + side * dAbs * pt.nx,
        z: pt.z + side * dAbs * pt.nz,
        s,
        d: side * dAbs,
        kind: dAbs - dMin1 <= 6.15 ? 'mown_verge' : 'wide_verge',
      });
    }
    return out;
  }

  function stats() {
    let calls = 0;
    let instances = 0;
    let tris = 0;
    const perLayer = {};
    for (const [name, L] of Object.entries(layers)) {
      const cnt = L.mesh.visible ? L.geo.instanceCount : 0;
      const t = Math.round(cnt * L.trisPerInst);
      perLayer[name] = { instances: cnt, tris: t, visible: L.mesh.visible };
      if (cnt > 0) {
        calls++;
        instances += cnt;
        tris += t;
      }
    }
    return {
      calls,
      instances,
      tris,
      totalPlaced: instances,
      chunksVisible: calls,
      grassMeshes: calls,
      grassInstances: instances,
      grassTris: tris,
      quality: curQuality,
      density: Math.round(curDensity * 1000) / 1000,
      targetDensity: Math.round(targetDensity * 1000) / 1000,
      perLayer,
    };
  }

  function dispose() {
    for (const d of disposables) {
      if (d && typeof d.dispose === 'function') d.dispose();
    }
    if (group.parent) group.parent.remove(group);
  }

  return {
    group,
    update,
    setQuality,
    setDensity,
    getDensity,
    setWake,
    setSun,
    markDirty,
    sampleAuditPositions,
    stats,
    dispose,
  };
}
