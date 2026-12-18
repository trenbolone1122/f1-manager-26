#!/usr/bin/env node
/**
 * Build-time 3D-geometry leaf-spray & bough baker (procedural JS + Three.js WebGL2 on headless GPU).
 *
 * Procedurally constructs real 3D branching woody twigs + 500-1800 individual 3D folded/curled
 * botanical leaf meshes (or ~7500 3D whorled conifer needles) with genuine Z-depth thickness,
 * computes 16-direction ray-projected 3D micro-AO on the GPU, renders 2x supersampled orthographic
 * G-buffer passes (Albedo+Alpha, Tangent-Space 3D Normal, Micro-AO/Thickness/Roughness), applies
 * frontier-BFS RGB dilation into transparent pixels, and packs static 2048x2048 WebP maps under:
 *   assets/textures/flora/hero_spray_albedo.webp
 *   assets/textures/flora/hero_spray_normal.webp
 *   assets/textures/flora/hero_spray_aothick.webp
 *
 * 2x2 Tile layout (1024x1024 per tile, 48-58% opaque alpha coverage with genuine sky holes):
 *   (0,0) Tile 0: Hero Broadleaf L0 Twig Spray A (~620 3D folded oak/ovate leaves + 3D woody forks)
 *   (1,0) Tile 1: Hero Broadleaf L0 Twig Spray B (~650 3D folded plane/ovate leaves, distinct silhouette)
 *   (0,1) Tile 2: Hero Broadleaf L1 Bough Bake   (9 clustered 3D twig sprays on a forked bough, ~1,750 3D leaves)
 *   (1,1) Tile 3: Hero Norway Spruce Bough Spray (arching woody bough + 22 shoots + ~7,500 3D needles)
 */

import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
import { execSync, spawnSync } from 'node:child_process';

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'assets', 'textures', 'flora');
const PALM_MODE = process.argv.includes('--palm');
const PREVIEW_PATH = process.argv.includes('--preview')
  ? process.argv[process.argv.indexOf('--preview') + 1]
  : (PALM_MODE ? '/tmp/hero_palm_preview.jpg' : '/tmp/hero_baked_preview.jpg');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

function startServer() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      if (urlPath === '/__baker__.html') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<!doctype html><html><head><meta charset="utf-8"></head>
<body style="margin:0;background:#000"><canvas id="c"></canvas>
<script type="module" src="/__baker_client__.mjs"></script>
</body></html>`);
        return;
      }
      if (urlPath === '/__baker_client__.mjs') {
        res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
        res.end(`const PALM_MODE = ${PALM_MODE ? 'true' : 'false'};\n` + BAKER_CLIENT_SRC);
        return;
      }
      const p = path.join(ROOT, urlPath);
      if (fs.existsSync(p) && !fs.statSync(p).isDirectory()) {
        res.writeHead(200, { 'Content-Type': MIME[path.extname(p)] || 'application/octet-stream' });
        fs.createReadStream(p).pipe(res);
      } else {
        res.writeHead(404);
        res.end('not found');
      }
    });
    srv.listen(0, '127.0.0.1', () => resolve({ srv, port: srv.address().port }));
  });
}

const BAKER_CLIENT_SRC = /* js */ `
import * as THREE from '/js/vendor/three/three.module.js';

const TILE_OUT = PALM_MODE ? 512 : 1024;
const TILE_SS  = TILE_OUT * 2; // 2x supersampled G-buffer per tile -> ultra-clean edges & normals
const ATLAS_PX = TILE_OUT * 2; // 2048x2048 (hero_spray) or 1024x1024 (hero_palm)

function makeRng(seed) {
  let s = (seed >>> 0) || 1;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    range: (a, b) => a + (b - a) * next(),
    int: (a, b) => Math.floor(a + (b - a + 1) * next()),
    sign: () => (next() < 0.5 ? -1 : 1),
  };
}

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const lerp = (a, b, t) => a + (b - a) * t;
const srgbToLin = (c) => Math.pow(clamp(c / 255, 0, 1), 2.2);
const linToSrgbByte = (c) => Math.round(clamp(Math.pow(clamp(c, 0, 1), 1 / 2.2) * 255, 0, 255));

class BotMeshBuilder {
  constructor() {
    this.pos = [];
    this.nrm = [];
    this.uv  = [];
    this.cf  = [];
    this.cb  = [];
    this.pr  = [];
    this.idx = [];
  }
  get count() { return this.pos.length / 3; }
  addVertex(x, y, z, nx, ny, nz, u, v, cf, cb, props) {
    this.pos.push(x, y, z);
    this.nrm.push(nx, ny, nz);
    this.uv.push(u, v);
    this.cf.push(cf[0], cf[1], cf[2]);
    this.cb.push(cb[0], cb[1], cb[2]);
    this.pr.push(props[0], props[1], props[2], props[3]);
    return this.count - 1;
  }
  tri(a, b, c) { this.idx.push(a, b, c); }
  quad(a, b, c, d) { this.idx.push(a, b, c, a, c, d); }
  toGeometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('aColFront', new THREE.Float32BufferAttribute(this.cf, 3));
    g.setAttribute('aColBack', new THREE.Float32BufferAttribute(this.cb, 3));
    g.setAttribute('aProps', new THREE.Float32BufferAttribute(this.pr, 4));
    g.setIndex(this.idx);
    g.computeVertexNormals();
    return g;
  }
}

function addTube(mb, pts, radii, sides, colSrgb, rough = 0.90) {
  const cf = [srgbToLin(colSrgb[0]), srgbToLin(colSrgb[1]), srgbToLin(colSrgb[2])];
  const cb = [cf[0] * 0.88, cf[1] * 0.88, cf[2] * 0.88];
  const props = [0.0, rough, rough, 1.0]; // wood: thickness=0, kind=1
  const nPts = pts.length;
  const ringStarts = [];
  let prevU = null;

  for (let i = 0; i < nPts; i++) {
    const p = pts[i];
    const pPrev = pts[Math.max(0, i - 1)];
    const pNext = pts[Math.min(nPts - 1, i + 1)];
    const t = new THREE.Vector3().subVectors(pNext, pPrev).normalize();
    let u;
    if (!prevU) {
      const ref = Math.abs(t.z) < 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0);
      u = new THREE.Vector3().crossVectors(ref, t).normalize();
    } else {
      u = prevU.clone().addScaledVector(t, -prevU.dot(t));
      if (u.lengthSq() < 1e-6) u = new THREE.Vector3(1, 0, 0).cross(t);
      u.normalize();
    }
    const v = new THREE.Vector3().crossVectors(t, u).normalize();
    prevU = u;

    const r = radii[i];
    const start = mb.count;
    ringStarts.push(start);
    const vCoord = i / Math.max(1, nPts - 1);
    for (let s = 0; s <= sides; s++) {
      const ang = (s / sides) * Math.PI * 2;
      const ca = Math.cos(ang), sa = Math.sin(ang);
      const nx = u.x * ca + v.x * sa;
      const ny = u.y * ca + v.y * sa;
      const nz = u.z * ca + v.z * sa;
      const barkJit = 0.90 + 0.20 * Math.sin(ang * 3.0 + vCoord * 9.0);
      mb.addVertex(
        p.x + nx * r, p.y + ny * r, p.z + nz * r,
        nx, ny, nz,
        s / sides, vCoord,
        [cf[0] * barkJit, cf[1] * barkJit, cf[2] * barkJit],
        [cb[0] * barkJit, cb[1] * barkJit, cb[2] * barkJit],
        props
      );
    }
  }
  for (let i = 0; i < nPts - 1; i++) {
    const r0 = ringStarts[i], r1 = ringStarts[i + 1];
    for (let s = 0; s < sides; s++) mb.quad(r0 + s, r0 + s + 1, r1 + s + 1, r1 + s);
  }
  const tip = pts[nPts - 1];
  const tipStart = ringStarts[nPts - 1];
  const tDir = new THREE.Vector3().subVectors(pts[nPts - 1], pts[nPts - 2]).normalize();
  const cIdx = mb.addVertex(tip.x, tip.y, tip.z, tDir.x, tDir.y, tDir.z, 0.5, 1.0, cf, cb, props);
  for (let s = 0; s < sides; s++) mb.tri(tipStart + s, tipStart + s + 1, cIdx);
}

function leafProfileWidth(kind, t) {
  if (t <= 0 || t >= 1) return 0;
  if (kind === 'oak_lobed') {
    const env = Math.pow(Math.sin(Math.pow(t, 0.82) * Math.PI), 0.72) * (0.68 + 0.42 * Math.sin(t * Math.PI * 0.85));
    const lobes = 1.0 + 0.27 * Math.sin(t * Math.PI * 6.0 - 1.15) * Math.sin(t * Math.PI);
    return Math.max(0.02, env * lobes);
  }
  if (kind === 'plane_maple') {
    const base = Math.sin(Math.pow(t, 0.72) * Math.PI);
    const lobe3 = 1.0 + 0.23 * Math.cos((t - 0.36) * Math.PI * 5.2) * Math.sin(t * Math.PI);
    return Math.max(0.02, Math.pow(base, 0.62) * lobe3 * 1.08);
  }
  const base = Math.sin(Math.pow(t, 0.86) * Math.PI);
  const serrate = 1.0 + 0.055 * Math.sin(t * Math.PI * 10.0) * Math.sin(t * Math.PI);
  return Math.max(0.02, Math.pow(base, 0.76) * serrate);
}

function add3DBroadleaf(mb, spec) {
  const {
    basePos, quat, len, wid, kind,
    foldRad, archRad, twistRad,
    frontSrgb, backSrgb, petioleSrgb,
    thickness = 0.84, roughFront = 0.56, roughBack = 0.82,
  } = spec;

  const cf = [srgbToLin(frontSrgb[0]), srgbToLin(frontSrgb[1]), srgbToLin(frontSrgb[2])];
  const cb = [srgbToLin(backSrgb[0]), srgbToLin(backSrgb[1]), srgbToLin(backSrgb[2])];
  const pCol = [srgbToLin(petioleSrgb[0]), srgbToLin(petioleSrgb[1]), srgbToLin(petioleSrgb[2])];
  const propsLeaf = [thickness, roughFront, roughBack, 0.0];
  const propsStem = [0.16, 0.86, 0.88, 1.0];

  const vTmp = new THREE.Vector3();
  const xform = (lx, ly, lz) => {
    vTmp.set(lx, ly, lz).applyQuaternion(quat).add(basePos);
    return [vTmp.x, vTmp.y, vTmp.z];
  };

  // Petiole stem
  const petLen = len * 0.15;
  const petW = Math.max(0.0020, wid * 0.055);
  const p0 = xform(-petW, 0, 0), p1 = xform(petW, 0, 0);
  const p2 = xform(petW * 0.75, petLen, 0.001), p3 = xform(-petW * 0.75, petLen, 0.001);
  const i0 = mb.addVertex(p0[0], p0[1], p0[2], 0,0,1, 0.45, 0.0, pCol, pCol, propsStem);
  const i1 = mb.addVertex(p1[0], p1[1], p1[2], 0,0,1, 0.55, 0.0, pCol, pCol, propsStem);
  const i2 = mb.addVertex(p2[0], p2[1], p2[2], 0,0,1, 0.55, 0.05, pCol, pCol, propsStem);
  const i3 = mb.addVertex(p3[0], p3[1], p3[2], 0,0,1, 0.45, 0.05, pCol, pCol, propsStem);
  mb.quad(i0, i1, i2, i3);

  const SEGS = 6;
  const rows = [];
  const foldSin = Math.sin(foldRad);
  const foldCos = Math.cos(foldRad);

  for (let s = 0; s <= SEGS; s++) {
    const t = s / SEGS;
    const hw = leafProfileWidth(kind, t) * wid * 0.5;
    const archTheta = archRad * t * t;
    const cy = petLen + len * (t - 0.16 * archTheta * archTheta * t);
    const cz = -len * 0.34 * Math.sin(archTheta) * t;
    const tw = twistRad * t;
    const cTw = Math.cos(tw), sTw = Math.sin(tw);
    const cupLift = hw * foldSin * (0.75 + 0.25 * Math.sin(t * Math.PI));
    const horiz = hw * foldCos;

    const ptL = xform(-horiz * cTw, cy, cz + cupLift - horiz * sTw);
    const ptM = xform(0, cy, cz - hw * 0.05);
    const ptR = xform( horiz * cTw, cy, cz + cupLift + horiz * sTw);

    const tipK = lerp(0.90, 1.07, t);
    const cfRow = [cf[0] * tipK, cf[1] * tipK, cf[2] * lerp(0.92, 1.02, t)];
    const cbRow = [cb[0] * tipK, cb[1] * tipK, cb[2] * tipK];

    if (s === 0 || s === SEGS) {
      const idx = mb.addVertex(ptM[0], ptM[1], ptM[2], 0,0,1, 0.5, t, cfRow, cbRow, propsLeaf);
      rows.push([idx, idx, idx]);
    } else {
      const iL = mb.addVertex(ptL[0], ptL[1], ptL[2], 0,0,1, 0.0, t, cfRow, cbRow, propsLeaf);
      const iM = mb.addVertex(ptM[0], ptM[1], ptM[2], 0,0,1, 0.5, t, cfRow, cbRow, propsLeaf);
      const iR = mb.addVertex(ptR[0], ptR[1], ptR[2], 0,0,1, 1.0, t, cfRow, cbRow, propsLeaf);
      rows.push([iL, iM, iR]);
    }
  }

  for (let s = 0; s < SEGS; s++) {
    const a = rows[s], b = rows[s + 1];
    if (s === 0) {
      mb.tri(a[1], b[1], b[0]); mb.tri(a[1], b[2], b[1]);
    } else if (s === SEGS - 1) {
      mb.tri(a[0], a[1], b[1]); mb.tri(a[1], a[2], b[1]);
    } else {
      mb.quad(a[0], a[1], b[1], b[0]); mb.quad(a[1], a[2], b[2], b[1]);
    }
  }
}

function add3DNeedle(mb, basePos, dir, upRef, len, wid, frontSrgb, backSrgb) {
  const cf = [srgbToLin(frontSrgb[0]), srgbToLin(frontSrgb[1]), srgbToLin(frontSrgb[2])];
  const cb = [srgbToLin(backSrgb[0]), srgbToLin(backSrgb[1]), srgbToLin(backSrgb[2])];
  const props = [0.42, 0.62, 0.74, 2.0];

  const fwd = dir.clone().normalize();
  const side = new THREE.Vector3().crossVectors(upRef, fwd);
  if (side.lengthSq() < 1e-6) side.set(1, 0, 0).cross(fwd);
  side.normalize();
  const up = new THREE.Vector3().crossVectors(fwd, side).normalize();

  const mid = basePos.clone().addScaledVector(fwd, len * 0.55).addScaledVector(up, len * 0.05);
  const tip = basePos.clone().addScaledVector(fwd, len).addScaledVector(up, len * 0.09);
  const ridge = up.clone().multiplyScalar(wid * 0.42);

  const bL = basePos.clone().addScaledVector(side, -wid * 0.48);
  const bR = basePos.clone().addScaledVector(side,  wid * 0.48);
  const mL = mid.clone().addScaledVector(side, -wid * 0.54);
  const mC = mid.clone().add(ridge);
  const mR = mid.clone().addScaledVector(side,  wid * 0.54);

  const cfTip = [cf[0] * 1.14, cf[1] * 1.13, cf[2] * 1.04];
  const iBL = mb.addVertex(bL.x, bL.y, bL.z, 0,0,1, 0.0, 0.0, cf, cb, props);
  const iBR = mb.addVertex(bR.x, bR.y, bR.z, 0,0,1, 1.0, 0.0, cf, cb, props);
  const iML = mb.addVertex(mL.x, mL.y, mL.z, 0,0,1, 0.0, 0.55, cf, cb, props);
  const iMC = mb.addVertex(mC.x, mC.y, mC.z, 0,0,1, 0.5, 0.55, cf, cb, props);
  const iMR = mb.addVertex(mR.x, mR.y, mR.z, 0,0,1, 1.0, 0.55, cf, cb, props);
  const iT  = mb.addVertex(tip.x, tip.y, tip.z, 0,0,1, 0.5, 1.0, cfTip, cb, props);

  mb.tri(iBL, iMC, iML);
  mb.tri(iBL, iBR, iMC);
  mb.tri(iBR, iMR, iMC);
  mb.tri(iML, iMC, iT);
  mb.tri(iMC, iMR, iT);
}

/**
 * Natural temperate summer broadleaf sRGB palette centered at ~(60, 82, 39):
 * strictly within (42,60,28)..(76,98,50) — authentic oak / London plane / summer camphor,
 * slightly desaturated & cooler on sunlit leaves so sunlit sides never lean lime!
 */
function sampleBroadleafColors(rng, tipness, zDepth) {
  const vJit = rng.range(-1.0, 1.0);
  const warm = rng.range(-1.0, 1.0);
  const depthFactor = clamp((zDepth + 0.24) / 0.48, 0, 1);
  const young = clamp(tipness * 0.40 + depthFactor * 0.60, 0, 1);

  // Calibrated to real summer Quercus robur / Fagus / Platanus foliage with restrained sunlit chroma:
  let r = lerp(42, 70, young) + vJit * 5.0 + warm * 3.4;
  let g = lerp(60, 90, young) + vJit * 5.8 + warm * 1.6;
  let b = lerp(28, 48, young) + vJit * 3.6 - warm * 1.8;

  // ~5% subtly sun-warmed olive leaves for organic micro-variety
  if (rng.next() < 0.05) { r += 5; g += 2; b -= 1; }
  r = clamp(r, 36, 76);
  g = clamp(g, 52, 96);
  b = clamp(b, 24, 52);

  const back = [
    clamp(r * 1.14 + 9, 46, 86),
    clamp(g * 1.10 + 8, 60, 98),
    clamp(b * 1.22 + 11, 36, 66),
  ];
  const petiole = [clamp(r * 1.02 + 12, 46, 82), clamp(g * 0.88 + 4, 46, 76), clamp(b * 0.90 + 9, 28, 52)];
  return { front: [r, g, b], back, petiole };
}

/**
 * Build Tile 0 or Tile 1: Hero Broadleaf L0 Twig Spray (Batch A — RAGGED ASYMMETRIC SILHOUETTE!).
 * Strongly irregular, deeply notched botanical branchlet with uneven projecting shoots and concave
 * sky bays — ZERO circular clip, NEVER reads as a round disc even when seen near face-on!
 */
function buildBroadleafSprayTile(seed, variant) {
  const rng = makeRng(seed);
  const mb = new BotMeshBuilder();
  const isB = variant === 1;
  const leafKindPrimary = isB ? 'plane_maple' : 'oak_lobed';
  const leafKindSecondary = 'ovate_camphor';
  const barkCol = isB ? [118, 106, 90] : [110, 98, 82];

  const twigNodes = [];

  // 1. Gnarled asymmetric central woody shoot (bottom attachment y=-0.92 -> upper irregular apex)
  const mainPts = [], mainRad = [];
  const mainSegs = 10;
  const leanX = isB ? rng.range(-0.14, -0.06) : rng.range(0.06, 0.14);
  for (let i = 0; i <= mainSegs; i++) {
    const t = i / mainSegs;
    const x = leanX * Math.sin(t * Math.PI * 1.15) + (isB ? -0.06 : 0.05) * t * t + rng.range(-0.022, 0.022) * t;
    const y = lerp(-0.92, isB ? 0.72 : 0.68, t);
    const z = Math.sin(t * Math.PI) * 0.06 - 0.03;
    mainPts.push(new THREE.Vector3(x, y, z));
    mainRad.push(lerp(0.024, 0.0052, Math.pow(t, 0.68)));
  }
  addTube(mb, mainPts, mainRad, 7, barkCol, 0.92);

  const mainAt = (t) => {
    const f = clamp(t, 0, 1) * mainSegs;
    const i = Math.min(mainSegs - 1, Math.floor(f));
    return mainPts[i].clone().lerp(mainPts[i + 1], f - i);
  };

  // 2. Strongly uneven asymmetric radiating sub-twigs (alternating long reaching fingers & short recessed
  // inner spurs -> deeply ragged scalloped outline with genuine concave sky notches, ZERO circular contour!)
  const subSpecs = isB
    ? [
        { t: 0.14, side: -1, ang: 1.32, len: 0.84, zOff: -0.15 }, // long lower-left reaching prong
        { t: 0.22, side:  1, ang: 1.10, len: 0.54, zOff:  0.14 }, // short right spur -> deep bay!
        { t: 0.34, side:  1, ang: 0.96, len: 0.88, zOff: -0.14 }, // long mid-right finger
        { t: 0.40, side: -1, ang: 0.84, len: 0.48, zOff:  0.18 }, // recessed mid-left bay
        { t: 0.46, side:  1, ang: 0.36, len: 0.36, zOff:  0.22 }, // front interior depth tuft
        { t: 0.56, side: -1, ang: 0.74, len: 0.80, zOff: -0.12 }, // long upper-left prong
        { t: 0.64, side:  1, ang: 0.58, len: 0.58, zOff:  0.14 }, // mid-upper right
        { t: 0.74, side:  1, ang: 0.38, len: 0.72, zOff: -0.10 }, // tall upper-right spike
        { t: 0.84, side: -1, ang: 0.28, len: 0.46, zOff:  0.09 }, // asymmetric top-left tuft
        { t: 0.95, side: -1, ang: 0.08, len: 0.28, zOff: -0.05 }, // ragged apical shoot
      ]
    : [
        { t: 0.13, side:  1, ang: 1.28, len: 0.86, zOff: -0.15 }, // long lower-right prong
        { t: 0.21, side: -1, ang: 1.06, len: 0.56, zOff:  0.14 }, // short left spur -> deep bay!
        { t: 0.33, side: -1, ang: 0.94, len: 0.86, zOff:  0.16 }, // long mid-left finger
        { t: 0.42, side:  1, ang: 0.82, len: 0.50, zOff: -0.14 }, // recessed mid-right bay
        { t: 0.48, side: -1, ang: 0.34, len: 0.36, zOff:  0.20 }, // front interior depth tuft
        { t: 0.57, side:  1, ang: 0.72, len: 0.80, zOff: -0.12 }, // long upper-right prong
        { t: 0.66, side: -1, ang: 0.56, len: 0.52, zOff:  0.14 }, // mid-upper left
        { t: 0.76, side: -1, ang: 0.34, len: 0.68, zOff:  0.10 }, // tall upper-left finger
        { t: 0.86, side:  1, ang: 0.24, len: 0.42, zOff: -0.08 }, // asymmetric upper-right
        { t: 0.96, side:  1, ang: 0.10, len: 0.28, zOff: -0.04 }, // apical tip
      ];

  subSpecs.forEach((sp) => {
    const start = mainAt(sp.t);
    const baseA = Math.PI * 0.5 - sp.side * sp.ang + rng.range(-0.08, 0.08);
    const segs = 5;
    const pts = [start.clone()];
    const rads = [lerp(0.014, 0.0062, sp.t)];
    let cur = start.clone();
    for (let k = 1; k <= segs; k++) {
      const f = k / segs;
      const a = baseA + sp.side * 0.12 * f + rng.range(-0.09, 0.09);
      const step = sp.len / segs;
      cur = cur.clone().add(new THREE.Vector3(
        Math.cos(a) * step,
        Math.sin(a) * step,
        (sp.zOff / segs) + rng.range(-0.025, 0.025)
      ));
      cur.x = clamp(cur.x, -0.86, 0.86);
      cur.y = clamp(cur.y, -0.72, 0.86);
      pts.push(cur.clone());
      rads.push(lerp(rads[0], 0.0030, f));
    }
    addTube(mb, pts, rads, 5, barkCol, 0.92);

    // 2–3 fine terminal twiglets on outer reach (keeps forks & inter-prong bays genuinely open!)
    const nTerm = sp.len > 0.60 ? 3 : 2;
    for (let ti = 0; ti < nTerm; ti++) {
      const idxF = lerp(0.42, 0.90, ti / Math.max(1, nTerm - 1));
      const pIdx = Math.min(segs - 1, Math.floor(idxF * segs));
      const tStart = pts[pIdx].clone().lerp(pts[pIdx + 1], idxF * segs - pIdx);
      const tSide = (ti % 2 === 0 ? 1 : -1) * (sp.side || 1);
      const tAng = baseA - tSide * rng.range(0.42, 0.86);
      const tLen = rng.range(0.14, 0.24);
      const tMid = tStart.clone().add(new THREE.Vector3(
        Math.cos(tAng) * tLen * 0.5, Math.sin(tAng) * tLen * 0.5, rng.range(-0.06, 0.07)
      ));
      const tEnd = tMid.clone().add(new THREE.Vector3(
        Math.cos(tAng + tSide * 0.14) * tLen * 0.5, Math.sin(tAng + tSide * 0.14) * tLen * 0.5, rng.range(-0.07, 0.08)
      ));
      tEnd.x = clamp(tEnd.x, -0.87, 0.87);
      tEnd.y = clamp(tEnd.y, -0.74, 0.87);
      addTube(mb, [tStart, tMid, tEnd], [0.0044, 0.0030, 0.0020], 4, barkCol, 0.92);

      const dir = new THREE.Vector3().subVectors(tEnd, tStart).normalize();
      twigNodes.push({ pos: tEnd, dir, tipness: 1.0, weight: 1.38 });
      twigNodes.push({ pos: tMid, dir, tipness: 0.55, weight: 0.84 });
    }

    const tipDir = new THREE.Vector3().subVectors(pts[segs], pts[segs - 1]).normalize();
    twigNodes.push({ pos: pts[segs], dir: tipDir, tipness: 1.0, weight: 1.55 });
  });

  // 3. Populate crisp individual 3D botanical leaves tightly hugging the irregular twig prongs
  // (NO circular clip! Only square tile safety margin -> jagged asymmetric botanical perimeter!)
  let leafCount = 0;
  const euler = new THREE.Euler();
  const quat = new THREE.Quaternion();

  for (const node of twigNodes) {
    const nLeaves = Math.max(11, Math.round(lerp(14.0, 20.5, rng.next()) * node.weight));
    for (let li = 0; li < nLeaves; li++) {
      const radialAng = (li / nLeaves) * Math.PI * 2 + rng.range(-0.46, 0.46);
      const radialDist = rng.range(0.006, 0.098);
      const basePos = node.pos.clone().add(new THREE.Vector3(
        Math.cos(radialAng) * radialDist,
        Math.sin(radialAng) * radialDist,
        rng.range(-0.12, 0.12)
      ));

      if (Math.abs(basePos.x) > 0.88 || Math.abs(basePos.y) > 0.88) continue;

      const nodeAng = Math.atan2(node.dir.y, node.dir.x) - Math.PI * 0.5;
      const spreadYaw = nodeAng + rng.range(-1.70, 1.70);
      const pitchX = rng.range(-0.58, 0.66);
      const rollY  = rng.range(-0.74, 0.74);
      const flipUnder = rng.next() < 0.16 ? Math.PI : 0;
      euler.set(pitchX, rollY + flipUnder, spreadYaw, 'ZXY');
      quat.setFromEuler(euler);

      const len = rng.range(0.086, 0.132) * lerp(0.88, 1.08, node.tipness);
      const kind = rng.next() < 0.78 ? leafKindPrimary : leafKindSecondary;
      const aspect = kind === 'plane_maple' ? rng.range(0.72, 0.88) : kind === 'oak_lobed' ? rng.range(0.55, 0.69) : rng.range(0.54, 0.66);
      const wid = len * aspect;

      const tipApprox = new THREE.Vector3(0, len * 1.12, 0).applyQuaternion(quat).add(basePos);
      if (Math.abs(tipApprox.x) > 0.94 || Math.abs(tipApprox.y) > 0.94) continue;

      const cols = sampleBroadleafColors(rng, node.tipness, basePos.z);
      add3DBroadleaf(mb, {
        basePos, quat, len, wid, kind,
        foldRad: rng.range(0.24, 0.50),
        archRad: rng.range(0.24, 0.60),
        twistRad: rng.range(-0.30, 0.30),
        frontSrgb: cols.front, backSrgb: cols.back, petioleSrgb: cols.petiole,
        thickness: rng.range(0.78, 0.94),
        roughFront: rng.range(0.50, 0.66),
        roughBack: rng.range(0.78, 0.86),
      });
      leafCount++;
    }
  }

  return { geometry: mb.toGeometry(), leafCount };
}

/**
 * Build Tile (0,1): Hero Broadleaf L1 Bough Bake (Batch A — RAGGED MULTI-PRONG FILIGREE!).
 * Deeply irregular asymmetric woody sub-boughs with uneven projecting leafy tufts and concave
 * sky channels (ZERO circular clip, NEVER reads as a round paper disc at 80 m!).
 */
function buildBroadleafBoughL1Tile(seed) {
  const rng = makeRng(seed);
  const mb = new BotMeshBuilder();
  const barkCol = [114, 102, 86];

  const trunkPts = [
    new THREE.Vector3(0.0, -0.92, -0.06),
    new THREE.Vector3(-0.06, -0.46, -0.02),
    new THREE.Vector3(0.05, -0.02, 0.03),
    new THREE.Vector3(-0.03, 0.38, 0.05),
  ];
  addTube(mb, trunkPts, [0.030, 0.020, 0.013, 0.0065], 7, barkCol, 0.92);

  // Strongly asymmetric multi-pronged sub-boughs leaving deep irregular outer sky bays
  const boughs = [
    { start: trunkPts[1], end: new THREE.Vector3(-0.78, -0.36, -0.12), r0: 0.016 },
    { start: trunkPts[1], end: new THREE.Vector3( 0.54, -0.30,  0.12), r0: 0.015 },
    { start: trunkPts[2], end: new THREE.Vector3(-0.56,  0.10,  0.14), r0: 0.014 },
    { start: trunkPts[2], end: new THREE.Vector3( 0.80,  0.16, -0.14), r0: 0.015 },
    { start: trunkPts[2], end: new THREE.Vector3(-0.18,  0.02,  0.22), r0: 0.012 },
    { start: trunkPts[2], end: new THREE.Vector3( 0.24,  0.26, -0.18), r0: 0.012 },
    { start: trunkPts[2], end: new THREE.Vector3(-0.64,  0.60, -0.10), r0: 0.014 },
    { start: trunkPts[3], end: new THREE.Vector3( 0.44,  0.62,  0.12), r0: 0.013 },
    { start: trunkPts[3], end: new THREE.Vector3( 0.06,  0.80,  0.04), r0: 0.011 },
  ];

  let leafCount = 0;
  const euler = new THREE.Euler();
  const quat = new THREE.Quaternion();

  for (const bg of boughs) {
    const mid = bg.start.clone().lerp(bg.end, 0.52).add(new THREE.Vector3(
      rng.range(-0.05, 0.05), rng.range(-0.04, 0.05), rng.range(-0.05, 0.05)
    ));
    addTube(mb, [bg.start, mid, bg.end], [bg.r0, bg.r0 * 0.60, 0.0040], 5, barkCol, 0.92);

    for (let st = 0; st < 4; st++) {
      const frac = lerp(0.42, 1.0, st / 3);
      const anchor = mid.clone().lerp(bg.end, clamp((frac - 0.42) / 0.58, 0, 1));
      const bDir = new THREE.Vector3().subVectors(bg.end, bg.start).normalize();
      const baseA = Math.atan2(bDir.y, bDir.x) + ((st % 2 === 0 ? 1 : -1) * rng.range(0.32, 0.92));
      const tLen = rng.range(0.14, 0.24);
      const tip = anchor.clone().add(new THREE.Vector3(
        Math.cos(baseA) * tLen, Math.sin(baseA) * tLen, rng.range(-0.12, 0.12)
      ));
      tip.x = clamp(tip.x, -0.87, 0.87);
      tip.y = clamp(tip.y, -0.74, 0.87);
      addTube(mb, [anchor, tip], [0.0046, 0.0020], 4, barkCol, 0.92);

      const nL = rng.int(44, 58);
      for (let li = 0; li < nL; li++) {
        const u = lerp(0.24, 1.0, rng.next());
        const lp = anchor.clone().lerp(tip, u).add(new THREE.Vector3(
          rng.range(-0.092, 0.092), rng.range(-0.092, 0.092), rng.range(-0.12, 0.12)
        ));
        if (Math.abs(lp.x) > 0.88 || Math.abs(lp.y) > 0.88) continue;

        const yaw = baseA - Math.PI * 0.5 + rng.range(-1.7, 1.7);
        const pitch = rng.range(-0.56, 0.64);
        const roll = rng.range(-0.72, 0.72) + (rng.next() < 0.15 ? Math.PI : 0);
        euler.set(pitch, roll, yaw, 'ZXY');
        quat.setFromEuler(euler);

        const len = rng.range(0.066, 0.102);
        const kind = rng.next() < 0.58 ? 'oak_lobed' : 'plane_maple';
        const wid = len * (kind === 'plane_maple' ? rng.range(0.72, 0.86) : rng.range(0.55, 0.69));

        const tipApprox = new THREE.Vector3(0, len * 1.12, 0).applyQuaternion(quat).add(lp);
        if (Math.abs(tipApprox.x) > 0.94 || Math.abs(tipApprox.y) > 0.94) continue;

        const cols = sampleBroadleafColors(rng, u, lp.z);
        add3DBroadleaf(mb, {
          basePos: lp, quat, len, wid, kind,
          foldRad: rng.range(0.22, 0.48),
          archRad: rng.range(0.22, 0.56),
          twistRad: rng.range(-0.28, 0.28),
          frontSrgb: cols.front, backSrgb: cols.back, petioleSrgb: cols.petiole,
          thickness: rng.range(0.76, 0.94),
          roughFront: rng.range(0.50, 0.66),
          roughBack: rng.range(0.78, 0.86),
        });
        leafCount++;
      }
    }
  }

  return { geometry: mb.toGeometry(), leafCount };
}

/**
 * Build Tile (1,1): Slender Feathery Norway Spruce Bough Spray (Batch A — ZERO TRIANGULAR PAPER SHEET!).
 * Elongated narrow curving woody central shoot with deeply serrated, uneven feathery lateral needle-sprigs
 * (~30-36% lacy coverage with deep notches between feathery sub-shoots so overlapping crossed spruce boughs
 * read as genuine individual evergreen branchlets, NEVER wide triangular flat cutouts!).
 */
function buildSpruceBoughTile(seed) {
  const rng = makeRng(seed);
  const mb = new BotMeshBuilder();
  const woodMain = [112, 84, 62];
  const woodShoot = [122, 92, 66];

  function populateNeedlesAlongShoot(p0, p1, density, needleLenScale, tipness) {
    const dir = new THREE.Vector3().subVectors(p1, p0);
    const segLen = dir.length();
    if (segLen < 0.01) return 0;
    dir.normalize();
    const ref = Math.abs(dir.z) < 0.85 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0);
    const side = new THREE.Vector3().crossVectors(ref, dir).normalize();
    const up = new THREE.Vector3().crossVectors(dir, side).normalize();

    const count = Math.max(10, Math.round(segLen * density));
    let added = 0;
    for (let i = 0; i < count; i++) {
      const f = (i + rng.range(0.08, 0.92)) / count;
      const base = p0.clone().lerp(p1, f);
      const phi = (i * 2.39996 + rng.range(-0.25, 0.25)) % (Math.PI * 2);
      const combCos = Math.cos(phi);
      const combSin = Math.sin(phi) * 0.68;
      const outDir = side.clone().multiplyScalar(combCos).addScaledVector(up, combSin).normalize();
      const fwdBias = lerp(0.58, 0.84, f);
      const nDir = dir.clone().multiplyScalar(fwdBias).addScaledVector(outDir, 1.0 - fwdBias * 0.42).normalize();

      const nLen = rng.range(0.056, 0.088) * needleLenScale * lerp(1.06, 0.80, f);
      const nWid = nLen * rng.range(0.25, 0.33);

      const tipApprox = base.clone().addScaledVector(nDir, nLen);
      if (Math.abs(tipApprox.x) > 0.91 || Math.abs(tipApprox.y) > 0.91) continue;

      // Authentic Alpine/Ardennes Norway spruce deep cool-evergreen (restrained saturation, rich dark interior)
      const depthK = clamp((base.z + 0.16) / 0.32, 0, 1);
      const fresh = clamp(tipness * 0.44 + f * 0.30 + depthK * 0.26, 0, 1);
      const jit = rng.range(-1, 1);
      const r = clamp(lerp(22, 50, fresh) + jit * 4.5, 16, 60);
      const g = clamp(lerp(38, 74, fresh) + jit * 5.5, 30, 84);
      const b = clamp(lerp(20, 36, fresh) + jit * 3.5, 16, 44);
      const back = [r * 0.90 + 4, g * 0.94 + 4, b * 1.02 + 5];

      add3DNeedle(mb, base, nDir, up, nLen, nWid, [r, g, b], back);
      added++;
    }
    return added;
  }

  const mainPts = [], mainRad = [];
  const segs = 12;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const x = Math.sin(t * Math.PI * 1.25) * 0.048 - 0.02 * t;
    const y = lerp(-0.88, 0.86, t);
    const z = Math.sin(t * Math.PI) * 0.06 - 0.02;
    mainPts.push(new THREE.Vector3(x, y, z));
    mainRad.push(lerp(0.022, 0.0042, Math.pow(t, 0.68)));
  }
  addTube(mb, mainPts, mainRad, 6, woodMain, 0.92);

  let needleCount = 0;
  for (let i = 1; i < segs; i++) {
    needleCount += populateNeedlesAlongShoot(mainPts[i], mainPts[i + 1], 215, 1.02, i / segs);
  }

  // 16 deeply serrated, slender feathery lateral shoots (irregular alternating reaches -> feathery pine/spruce
  // plume with deep notches between branchlets, NEVER a wide flat triangle!)
  const nLaterals = 16;
  for (let k = 0; k < nLaterals; k++) {
    const t = lerp(0.10, 0.93, k / (nLaterals - 1));
    const idxF = t * segs;
    const idx = Math.min(segs - 1, Math.floor(idxF));
    const base = mainPts[idx].clone().lerp(mainPts[idx + 1], idxF - idx);
    const side = (k % 2 === 0 ? 1 : -1);
    // Slender asymmetric plume envelope with strong tooth-to-tooth notch modulation
    const env = Math.sin(Math.pow(clamp((t - 0.04) / 0.93, 0, 1), 0.58) * Math.PI) * lerp(1.06, 0.28, Math.pow(t, 1.25));
    const toothPulse = (k % 3 === 0 ? 1.22 : k % 3 === 1 ? 0.72 : 0.98);
    const len = lerp(0.14, 0.62, clamp(env, 0, 1)) * toothPulse * rng.range(0.84, 1.14);
    const ang = Math.PI * 0.5 - side * lerp(1.02, 0.36, t) + rng.range(-0.14, 0.14);
    const zLayer = ((k % 3) - 1) * 0.12;

    const mid = base.clone().add(new THREE.Vector3(
      Math.cos(ang) * len * 0.52,
      Math.sin(ang) * len * 0.52,
      zLayer * 0.6 + rng.range(-0.04, 0.04)
    ));
    const tip = mid.clone().add(new THREE.Vector3(
      Math.cos(ang + side * 0.18) * len * 0.48,
      Math.sin(ang + side * 0.18) * len * 0.48,
      zLayer * 0.4 + rng.range(-0.04, 0.04)
    ));
    tip.x = clamp(tip.x, -0.84, 0.84);
    tip.y = clamp(tip.y, -0.78, 0.86);
    addTube(mb, [base, mid, tip], [lerp(0.010, 0.0042, t), 0.0048, 0.0020], 4, woodShoot, 0.90);

    needleCount += populateNeedlesAlongShoot(base, mid, 240, 1.00, t * 0.58);
    needleCount += populateNeedlesAlongShoot(mid, tip, 275, 1.06, clamp(t + 0.28, 0, 1));

    // 2–3 fine feathery sub-sprigs per lateral shoot creating authentic combed spruce needles & notches
    if (len > 0.20) {
      const nSub = len > 0.42 ? 3 : 2;
      for (let s = 0; s < nSub; s++) {
        const sf = lerp(0.32, 0.82, s / Math.max(1, nSub - 1));
        const sb = base.clone().lerp(tip, sf);
        const sSign = s % 2 === 0 ? side : -side;
        const sAng = ang - sSign * rng.range(0.42, 0.74);
        const sLen = len * rng.range(0.30, 0.46);
        const st = sb.clone().add(new THREE.Vector3(
          Math.cos(sAng) * sLen, Math.sin(sAng) * sLen, rng.range(-0.07, 0.07)
        ));
        st.x = clamp(st.x, -0.86, 0.86);
        st.y = clamp(st.y, -0.80, 0.87);
        addTube(mb, [sb, st], [0.0038, 0.0016], 4, woodShoot, 0.90);
        needleCount += populateNeedlesAlongShoot(sb, st, 255, 0.98, clamp(t + 0.34, 0, 1));
      }
    }
  }

  return { geometry: mb.toGeometry(), leafCount: needleCount };
}

function createShadowAtlasDirs() {
  const dirs = [];
  dirs.push(new THREE.Vector3(0, 0.08, 1).normalize());
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2 + 0.2;
    const tilt = 0.56;
    dirs.push(new THREE.Vector3(Math.cos(a) * Math.sin(tilt), Math.sin(a) * Math.sin(tilt) + 0.14, Math.cos(tilt)).normalize());
  }
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + 0.45;
    const tilt = 1.04;
    dirs.push(new THREE.Vector3(Math.cos(a) * Math.sin(tilt), Math.sin(a) * Math.sin(tilt) + 0.16, Math.cos(tilt)).normalize());
  }
  return dirs;
}

const DEPTH_VERT = /* glsl */ \`
  varying float vDepth;
  void main() {
    vec4 clip = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    vDepth = clip.z * 0.5 + 0.5;
    gl_Position = clip;
  }
\`;
const DEPTH_FRAG = /* glsl */ \`
  varying float vDepth;
  void main() {
    float d = clamp(vDepth, 0.0, 0.9999);
    float hi = floor(d * 255.0) / 255.0;
    float lo = fract(d * 255.0);
    gl_FragColor = vec4(hi, lo, 0.0, 1.0);
  }
\`;

const GBUF_VERT = /* glsl */ \`
  attribute vec3 aColFront;
  attribute vec3 aColBack;
  attribute vec4 aProps;
  varying vec3 vWPos;
  varying vec3 vWNrm;
  varying vec2 vUv;
  varying vec3 vColFront;
  varying vec3 vColBack;
  varying vec4 vProps;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWPos = wp.xyz;
    vWNrm = normalize(mat3(modelMatrix) * normal);
    vUv = uv;
    vColFront = aColFront;
    vColBack = aColBack;
    vProps = aProps;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
\`;

const GBUF_FRAG = /* glsl */ \`
  uniform int uPass;
  uniform sampler2D uShadowAtlas;
  uniform mat4 uLightVP[16];
  varying vec3 vWPos;
  varying vec3 vWNrm;
  varying vec2 vUv;
  varying vec3 vColFront;
  varying vec3 vColBack;
  varying vec4 vProps;

  float unpackDepth(vec2 rg) { return rg.x + rg.y / 255.0; }
  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  void main() {
    float kind = vProps.w;
    bool front = gl_FrontFacing;
    vec3 n = normalize(vWNrm);
    if (!front) n = -n;

    float midrib = 0.0, latVein = 0.0, veinSlopeX = 0.0;
    if (kind < 0.5) {
      float dx = abs(vUv.x - 0.5) * 2.0;
      float ribW = mix(0.085, 0.020, vUv.y);
      midrib = (1.0 - smoothstep(0.0, ribW, dx)) * (1.0 - smoothstep(0.84, 0.98, vUv.y));
      float vPhase = fract((vUv.y - dx * 0.34) * 7.5);
      float vDist = min(vPhase, 1.0 - vPhase);
      latVein = (1.0 - smoothstep(0.0, 0.075, vDist)) * (1.0 - dx * 0.65) * smoothstep(0.08, 0.24, vUv.y) * (1.0 - smoothstep(0.86, 0.98, vUv.y));
      veinSlopeX = sign(vUv.x - 0.5) * midrib * 0.22;
    }

    if (uPass == 0) {
      vec3 col = front ? vColFront : vColBack;
      if (kind < 0.5) {
        float grain = 0.96 + 0.08 * hash12(floor(vUv * vec2(18.0, 28.0)));
        vec3 veinCol = col * (front ? vec3(1.22, 1.20, 1.06) : vec3(1.15, 1.14, 1.06));
        col = mix(col * grain, veinCol, clamp(midrib * 0.50 + latVein * 0.20, 0.0, 0.62));
      } else if (kind < 1.5) {
        float bark = 0.86 + 0.26 * sin(vUv.x * 24.0 + sin(vUv.y * 12.0) * 1.4);
        col *= bark;
      }
      vec3 srgb = pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2));
      gl_FragColor = vec4(srgb, 1.0);
      return;
    }

    if (uPass == 1) {
      vec3 tn = normalize(n + vec3(veinSlopeX, latVein * 0.08, 0.0));
      tn.z = max(tn.z, 0.10);
      tn = normalize(tn);
      gl_FragColor = vec4(tn * 0.5 + 0.5, 1.0);
      return;
    }

    // Pass 2: 16-direction ray-cast 3D micro-AO with genuine front-to-back depth contrast
    float occ = 0.0;
    for (int i = 0; i < 16; i++) {
      vec4 lp = uLightVP[i] * vec4(vWPos, 1.0);
      vec3 ndc = lp.xyz / max(lp.w, 1e-5);
      vec2 luv = ndc.xy * 0.5 + 0.5;
      float curD = ndc.z * 0.5 + 0.5;
      if (luv.x > 0.01 && luv.x < 0.99 && luv.y > 0.01 && luv.y < 0.99) {
        float colIdx = mod(float(i), 4.0);
        float rowIdx = floor(float(i) / 4.0);
        vec2 auv = (vec2(colIdx, rowIdx) + clamp(luv, 0.004, 0.996)) * 0.25;
        float mapD = unpackDepth(texture2D(uShadowAtlas, auv).rg);
        occ += smoothstep(0.006, 0.026, curD - mapD);
      }
    }
    float rayAo = 1.0 - (occ / 16.0) * 0.88;
    // Z-layer & central twig-crotch cavity gives rich clumped light-and-dark structure at 10-25m!
    float zTerm = clamp(0.46 + (vWPos.z + 0.24) * 1.25, 0.34, 1.0);
    float radCore = clamp(0.76 + length(vWPos.xy) * 0.28, 0.72, 1.0);
    float ao = clamp(rayAo * zTerm * radCore, 0.18, 1.0);

    float thick = vProps.x * (1.0 - midrib * 0.45 - latVein * 0.15);
    float rough = front ? vProps.y : vProps.z;
    gl_FragColor = vec4(ao, clamp(thick, 0.0, 1.0), clamp(rough, 0.0, 1.0), 1.0);
  }
\`;

function dilateTileRGB(rgba, W, H, alphaMask) {
  const N = W * H;
  const dist = new Int16Array(N);
  const q = new Int32Array(N);
  let head = 0, tail = 0;

  for (let i = 0; i < N; i++) {
    if (alphaMask[i] > 10) { dist[i] = 0; q[tail++] = i; }
    else dist[i] = -1;
  }
  const dx = [1, -1, 0, 0, 1, -1, 1, -1];
  const dy = [0, 0, 1, -1, 1, 1, -1, -1];
  while (head < tail) {
    const idx = q[head++];
    const d0 = dist[idx];
    if (d0 >= 48) continue;
    const x = idx % W;
    const y = (idx - x) / W;
    const i4 = idx * 4;
    const r = rgba[i4], g = rgba[i4 + 1], b = rgba[i4 + 2];
    for (let k = 0; k < 8; k++) {
      const nx = x + dx[k], ny = y + dy[k];
      if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
      const nIdx = ny * W + nx;
      if (dist[nIdx] !== -1) continue;
      dist[nIdx] = d0 + 1;
      const n4 = nIdx * 4;
      rgba[n4] = r; rgba[n4 + 1] = g; rgba[n4 + 2] = b;
      q[tail++] = nIdx;
    }
  }
}

function downsample2x(albSS, nrmSS, aotSS) {
  const albOut = new Uint8Array(TILE_OUT * TILE_OUT * 4);
  const nrmOut = new Uint8Array(TILE_OUT * TILE_OUT * 4);
  const aotOut = new Uint8Array(TILE_OUT * TILE_OUT * 4);
  const aMask  = new Uint8Array(TILE_OUT * TILE_OUT);

  let covSum = 0, covHalf = 0;
  let leafR = 0, leafG = 0, leafB = 0, leafN = 0;
  let aoSum = 0, aoN = 0;

  for (let y = 0; y < TILE_OUT; y++) {
    const dstRow = TILE_OUT - 1 - y;
    for (let x = 0; x < TILE_OUT; x++) {
      let aSum = 0, lr = 0, lg = 0, lb = 0, nx = 0, ny = 0, nz = 0, ao = 0, th = 0, rg = 0;
      for (let oy = 0; oy < 2; oy++) {
        for (let ox = 0; ox < 2; ox++) {
          const si = ((y * 2 + oy) * TILE_SS + (x * 2 + ox)) * 4;
          const a = albSS[si + 3] / 255;
          aSum += a;
          if (a > 0.001) {
            lr += srgbToLin(albSS[si])     * a;
            lg += srgbToLin(albSS[si + 1]) * a;
            lb += srgbToLin(albSS[si + 2]) * a;
            nx += (nrmSS[si]     / 255 * 2 - 1) * a;
            ny += (nrmSS[si + 1] / 255 * 2 - 1) * a;
            nz += (nrmSS[si + 2] / 255 * 2 - 1) * a;
            ao += (aotSS[si]     / 255) * a;
            th += (aotSS[si + 1] / 255) * a;
            rg += (aotSS[si + 2] / 255) * a;
          }
        }
      }
      const di = dstRow * TILE_OUT + x;
      const d4 = di * 4;
      const alpha = aSum * 0.25;
      const aByte = Math.round(clamp(alpha * 255, 0, 255));
      aMask[di] = aByte;
      covSum += alpha;
      if (alpha >= 0.5) covHalf++;

      if (aSum > 0.001) {
        const inv = 1 / aSum;
        const rB = linToSrgbByte(lr * inv);
        const gB = linToSrgbByte(lg * inv);
        const bB = linToSrgbByte(lb * inv);
        albOut[d4] = rB; albOut[d4 + 1] = gB; albOut[d4 + 2] = bB; albOut[d4 + 3] = aByte;

        const nLen = Math.hypot(nx, ny, nz) || 1;
        nrmOut[d4]     = Math.round(clamp((nx / nLen * 0.5 + 0.5) * 255, 0, 255));
        nrmOut[d4 + 1] = Math.round(clamp((ny / nLen * 0.5 + 0.5) * 255, 0, 255));
        nrmOut[d4 + 2] = Math.round(clamp((nz / nLen * 0.5 + 0.5) * 255, 0, 255));
        nrmOut[d4 + 3] = 255;

        const aoVal = ao * inv;
        const thVal = th * inv;
        aotOut[d4]     = Math.round(clamp(aoVal * 255, 0, 255));
        aotOut[d4 + 1] = Math.round(clamp(thVal * 255, 0, 255));
        aotOut[d4 + 2] = Math.round(clamp((rg * inv) * 255, 0, 255));
        aotOut[d4 + 3] = 255;

        if (alpha >= 0.5) {
          aoSum += aoVal; aoN++;
          if (thVal > 0.25) { leafR += rB; leafG += gB; leafB += bB; leafN++; }
        }
      } else {
        albOut[d4] = 52; albOut[d4 + 1] = 74; albOut[d4 + 2] = 30; albOut[d4 + 3] = 0;
        nrmOut[d4] = 128; nrmOut[d4 + 1] = 128; nrmOut[d4 + 2] = 255; nrmOut[d4 + 3] = 255;
        aotOut[d4] = 160; aotOut[d4 + 1] = 200; aotOut[d4 + 2] = 155; aotOut[d4 + 3] = 255;
      }
    }
  }

  dilateTileRGB(albOut, TILE_OUT, TILE_OUT, aMask);
  dilateTileRGB(nrmOut, TILE_OUT, TILE_OUT, aMask);
  dilateTileRGB(aotOut, TILE_OUT, TILE_OUT, aMask);

  const totalPx = TILE_OUT * TILE_OUT;
  return {
    albOut, nrmOut, aotOut,
    metrics: {
      coverageMeanPct: +(covSum / totalPx * 100).toFixed(2),
      coverageOpaquePct: +(covHalf / totalPx * 100).toFixed(2),
      meanLeafSrgb: leafN ? [
        Math.round(leafR / leafN), Math.round(leafG / leafN), Math.round(leafB / leafN)
      ] : [0, 0, 0],
      meanAo: aoN ? +(aoSum / aoN).toFixed(3) : 0,
    },
  };
}

// ---------------------------------------------------------------------------
// Batch B 3D Palm Frond + Pleated Fan + Slender Lanceolate Spray Builders
// ---------------------------------------------------------------------------
function add3DPalmPinna(mb, basePos, dirX, dirY, len, wid, zShift, zArch, foldZ, frontSrgb, backSrgb, rough = 0.62) {
  const cf = [srgbToLin(frontSrgb[0]), srgbToLin(frontSrgb[1]), srgbToLin(frontSrgb[2])];
  const cb = [srgbToLin(backSrgb[0]), srgbToLin(backSrgb[1]), srgbToLin(backSrgb[2])];
  const props = [0.68, rough, Math.min(0.92, rough + 0.14), 0.0];
  const SEGS = 5;
  const sideX = -dirY, sideY = dirX;
  const rows = [];
  for (let s = 0; s <= SEGS; s++) {
    const t = s / SEGS;
    // Sword/lanceolate palm leaflet profile: narrow base -> widest at 26% -> long sharp tapered point
    const wFrac = t < 0.25
      ? 0.35 + 0.65 * Math.sin((t / 0.25) * Math.PI * 0.5)
      : Math.pow(Math.max(0, 1.0 - (t - 0.25) / 0.75), 0.82);
    const hw = wid * 0.5 * wFrac;
    const sweep = t * t * 0.14 * len; // subtle graceful curve toward frond apex (+x)
    const cx = basePos.x + dirX * (t * len) + sweep;
    const cy = basePos.y + dirY * (t * len);
    const cz = zShift + Math.sin(t * Math.PI * 0.85) * zArch - t * t * Math.abs(zArch) * 0.55;
    const tipK = lerp(0.84, 1.12, t);
    const cfR = [cf[0] * tipK, cf[1] * tipK, cf[2] * lerp(0.86, 1.04, t)];
    const cbR = [cb[0] * tipK, cb[1] * tipK, cb[2] * tipK];
    if (s === SEGS) {
      const it = mb.addVertex(cx, cy, cz, 0, 0, 1, 0.5, 1.0, cfR, cbR, props);
      rows.push([it, it, it]);
    } else {
      const iL = mb.addVertex(cx - sideX * hw, cy - sideY * hw, cz - foldZ * wFrac, 0, 0, 1, 0.0, t, cfR, cbR, props);
      const iM = mb.addVertex(cx,              cy,              cz + foldZ * wFrac, 0, 0, 1, 0.5, t, cfR, cbR, props);
      const iR = mb.addVertex(cx + sideX * hw, cy + sideY * hw, cz - foldZ * wFrac, 0, 0, 1, 1.0, t, cfR, cbR, props);
      rows.push([iL, iM, iR]);
    }
  }
  for (let s = 0; s < SEGS; s++) {
    const a = rows[s], b = rows[s + 1];
    if (s === SEGS - 1) {
      mb.tri(a[0], a[1], b[1]);
      mb.tri(a[1], a[2], b[1]);
    } else {
      mb.quad(a[0], a[1], b[1], b[0]);
      mb.quad(a[1], a[2], b[2], b[1]);
    }
  }
}

function buildPalmPinnateTile(seed, isRoyal) {
  const rng = makeRng(seed);
  const mb = new BotMeshBuilder();
  const rachisCol = isRoyal ? [92, 108, 56] : [118, 108, 72];
  // Woody tapered rachis running along bottom edge y = -0.92 (maps to uv.y = 0 spine)
  const rPts = [];
  const rRad = [];
  for (let i = 0; i <= 10; i++) {
    const u = i / 10;
    rPts.push(new THREE.Vector3(lerp(-0.96, 0.96, u), -0.92 + Math.sin(u * Math.PI) * 0.015, -0.02));
    rRad.push(lerp(isRoyal ? 0.022 : 0.024, 0.005, Math.pow(u, 0.85)));
  }
  addTube(mb, rPts, rRad, 6, rachisCol, 0.86);

  const nPinnae = isRoyal ? 66 : 54;
  let count = 0;
  for (let i = 0; i < nPinnae; i++) {
    const u = lerp(0.03, 0.97, (i + rng.range(0.15, 0.85)) / nPinnae);
    const x0 = lerp(-0.95, 0.95, u);
    const y0 = -0.91 + Math.sin(u * Math.PI) * 0.015;
    // Realistic pinnate length envelope: tapers near petiole base and sharpens at apex
    const env = Math.pow(Math.sin(Math.pow(u, 0.78) * Math.PI), 0.62);
    const len = clamp((isRoyal ? 1.66 : 1.58) * (0.28 + 0.72 * env) * rng.range(0.90, 1.07), 0.28, 1.78);
    // Forward angle along rachis increases toward tip (stiffer on date palm, plumose dual-rank on royal)
    const sweepAng = lerp(isRoyal ? 0.36 : 0.30, isRoyal ? 0.92 : 0.82, Math.pow(u, 1.15)) + rng.range(-0.08, 0.08);
    const dirX = Math.sin(sweepAng);
    const dirY = Math.cos(sweepAng);
    // Clip length so leaflet stays cleanly inside [-0.95, 0.95] ortho cell
    const maxLenX = dirX > 0.02 ? (0.95 - x0) / dirX : 9;
    const maxLenY = dirY > 0.02 ? (0.94 - y0) / dirY : 9;
    const effLen = Math.min(len, maxLenX * 0.96, maxLenY * 0.98);
    if (effLen < 0.16) continue;

    const rank = (i % 2 === 0) ? 1 : -1;
    const wid = (isRoyal ? 0.068 : 0.062) * (0.65 + 0.35 * env) * rng.range(0.88, 1.14);
    const zShift = rank * (isRoyal ? 0.065 : 0.048) + rng.range(-0.018, 0.018);
    const zArch = rank * (isRoyal ? 0.11 : 0.075) + rng.range(-0.02, 0.02);
    const foldZ = wid * (isRoyal ? 0.28 : 0.36);

    const dryTouch = (!isRoyal && rng.next() < 0.14) ? rng.range(0.15, 0.42) : 0;
    const vJit = rng.range(-1, 1);
    const baseR = isRoyal ? (44 + vJit * 5) : (58 + vJit * 6 + dryTouch * 42);
    const baseG = isRoyal ? (74 + vJit * 6) : (78 + vJit * 6 + dryTouch * 18);
    const baseB = isRoyal ? (32 + vJit * 4) : (46 + vJit * 5 - dryTouch * 8);
    const front = [clamp(baseR, 30, 128), clamp(baseG, 44, 118), clamp(baseB, 22, 72)];
    const back = [front[0] * 0.88, front[1] * 0.92, front[2] * 0.94];
    add3DPalmPinna(
      mb, new THREE.Vector3(x0, y0, zShift * 0.4), dirX, dirY, effLen, wid,
      zShift, zArch, foldZ, front, back, isRoyal ? 0.56 : 0.66
    );
    count++;
  }
  return { geometry: mb.toGeometry(), leafCount: count };
}

function buildFanBladeTile(seed) {
  const rng = makeRng(seed);
  const mb = new BotMeshBuilder();
  // Woody petiole stub + hastula crest at bottom center (0, -0.88)
  const petCol = [126, 114, 78];
  addTube(mb, [
    new THREE.Vector3(0, -0.96, -0.02),
    new THREE.Vector3(0, -0.64,  0.01),
    new THREE.Vector3(0, -0.34,  0.04),
  ], [0.042, 0.034, 0.020], 7, petCol, 0.88);

  const cx = 0.0, cy = -0.32;
  const nSegs = 28;
  const halfSpan = 2.02; // ~231 deg circular palmate fan
  const SEGS = 6;
  for (let i = 0; i < nSegs; i++) {
    const f0 = i / nSegs;
    const f1 = (i + 1) / nSegs;
    const fm = (f0 + f1) * 0.5;
    const a0 = lerp(-halfSpan, halfSpan, f0);
    const a1 = lerp(-halfSpan, halfSpan, f1);
    const am = (a0 + a1) * 0.5;
    const edgeFall = 1.0 - 0.24 * Math.pow(Math.abs(fm * 2 - 1), 1.6);
    const maxR = Math.min(1.16 * edgeFall * rng.range(0.92, 1.04), 1.18);

    const vJit = rng.range(-1, 1);
    const dryK = rng.next() < 0.14 ? 0.28 : 0.0;
    const fSrgb = [
      clamp(58 + vJit * 5 + dryK * 36, 36, 116),
      clamp(79 + vJit * 6 + dryK * 14, 48, 108),
      clamp(42 + vJit * 4 - dryK * 8, 24, 66),
    ];
    const cf = [srgbToLin(fSrgb[0]), srgbToLin(fSrgb[1]), srgbToLin(fSrgb[2])];
    const cb = [cf[0] * 0.86, cf[1] * 0.90, cf[2] * 0.92];
    const props = [0.64, 0.64, 0.78, 0.0];

    const rows = [];
    for (let s = 0; s <= SEGS; s++) {
      const t = s / SEGS;
      // Fused pleated body up to t=0.52, then splits into discrete tapering finger tips with clean sky gaps!
      const split = t > 0.52 ? clamp((t - 0.52) / 0.48, 0, 1) : 0;
      const shrink = 1.0 - split * 0.78;
      const al = lerp(am, a0, shrink);
      const ar = lerp(am, a1, shrink);
      const r = maxR * t;
      // Accordion V-pleat depth: ridge at center am, valley at edges a0/a1 -> strong 3D normal & AO ribs!
      const pleatH = 0.072 * Math.sin(t * Math.PI * 0.85) * (1.0 - split * 0.35);
      const droopZ = -0.14 * t * t;
      const tipK = lerp(0.86, 1.12, t);
      const cfR = [cf[0] * tipK, cf[1] * tipK, cf[2] * lerp(0.88, 1.04, t)];
      const cbR = [cb[0] * tipK, cb[1] * tipK, cb[2] * tipK];

      const clampPt = (ang, rad, z) => [
        clamp(cx + Math.sin(ang) * rad, -0.96, 0.96),
        clamp(cy + Math.cos(ang) * rad, -0.95, 0.95),
        z,
      ];
      const pL = clampPt(al, r, droopZ - pleatH);
      const pM = clampPt(am, r, droopZ + pleatH);
      const pR = clampPt(ar, r, droopZ - pleatH);

      if (s === 0 || s === SEGS) {
        const ic = mb.addVertex(pM[0], pM[1], pM[2], 0, 0, 1, 0.5, t, cfR, cbR, props);
        rows.push([ic, ic, ic]);
      } else {
        const iL = mb.addVertex(pL[0], pL[1], pL[2], 0, 0, 1, 0.0, t, cfR, cbR, props);
        const iM = mb.addVertex(pM[0], pM[1], pM[2], 0, 0, 1, 0.5, t, cfR, cbR, props);
        const iR = mb.addVertex(pR[0], pR[1], pR[2], 0, 0, 1, 1.0, t, cfR, cbR, props);
        rows.push([iL, iM, iR]);
      }
    }
    for (let s = 0; s < SEGS; s++) {
      const a = rows[s], b = rows[s + 1];
      if (s === 0) { mb.tri(a[1], b[1], b[0]); mb.tri(a[1], b[2], b[1]); }
      else if (s === SEGS - 1) { mb.tri(a[0], a[1], b[1]); mb.tri(a[1], a[2], b[1]); }
      else { mb.quad(a[0], a[1], b[1], b[0]); mb.quad(a[1], a[2], b[2], b[1]); }
    }
  }
  return { geometry: mb.toGeometry(), leafCount: nSegs };
}

function buildSlenderSprayTile(seed) {
  const rng = makeRng(seed);
  const mb = new BotMeshBuilder();
  const barkCol = [112, 104, 92];
  // Slender sinuous woody stem + asymmetric feathery sub-twigs with deep ragged sky bays
  const trunkPts = [
    new THREE.Vector3(0.0, -0.92, -0.05),
    new THREE.Vector3(-0.05, -0.44, -0.01),
    new THREE.Vector3(0.06,  0.04,  0.03),
    new THREE.Vector3(-0.03, 0.48,  0.04),
  ];
  addTube(mb, trunkPts, [0.022, 0.015, 0.010, 0.0045], 6, barkCol, 0.90);

  const boughs = [
    { start: trunkPts[1], end: new THREE.Vector3(-0.76, -0.26, -0.10), r0: 0.012 },
    { start: trunkPts[1], end: new THREE.Vector3( 0.62, -0.24,  0.10), r0: 0.011 },
    { start: trunkPts[2], end: new THREE.Vector3(-0.66,  0.22,  0.12), r0: 0.010 },
    { start: trunkPts[2], end: new THREE.Vector3( 0.78,  0.24, -0.12), r0: 0.011 },
    { start: trunkPts[2], end: new THREE.Vector3(-0.14,  0.08,  0.18), r0: 0.009 },
    { start: trunkPts[2], end: new THREE.Vector3( 0.22,  0.34, -0.14), r0: 0.009 },
    { start: trunkPts[3], end: new THREE.Vector3(-0.58,  0.68, -0.08), r0: 0.010 },
    { start: trunkPts[3], end: new THREE.Vector3( 0.50,  0.66,  0.10), r0: 0.009 },
    { start: trunkPts[3], end: new THREE.Vector3( 0.04,  0.84,  0.03), r0: 0.008 },
  ];

  let leafCount = 0;
  for (const bg of boughs) {
    const mid = bg.start.clone().lerp(bg.end, 0.50).add(new THREE.Vector3(
      rng.range(-0.05, 0.05), rng.range(-0.04, 0.05), rng.range(-0.05, 0.05)
    ));
    addTube(mb, [bg.start, mid, bg.end], [bg.r0, bg.r0 * 0.58, 0.0032], 5, barkCol, 0.90);

    for (let st = 0; st < 4; st++) {
      const frac = lerp(0.32, 1.0, st / 3);
      const anchor = mid.clone().lerp(bg.end, clamp((frac - 0.32) / 0.68, 0, 1));
      const bDir = new THREE.Vector3().subVectors(bg.end, bg.start).normalize();
      const baseA = Math.atan2(bDir.y, bDir.x) + ((st % 2 === 0 ? 1 : -1) * rng.range(0.30, 0.92));
      const tLen = rng.range(0.16, 0.26);
      const tip = anchor.clone().add(new THREE.Vector3(
        Math.cos(baseA) * tLen, Math.sin(baseA) * tLen, rng.range(-0.10, 0.10)
      ));
      tip.x = clamp(tip.x, -0.88, 0.88);
      tip.y = clamp(tip.y, -0.76, 0.88);
      addTube(mb, [anchor, tip], [0.0038, 0.0018], 4, barkCol, 0.90);

      // 20-26 narrow lanceolate sickle leaves per sub-twig -> feathery olive / eucalyptus / jacaranda / ghaf texture
      const nL = rng.int(19, 25);
      for (let li = 0; li < nL; li++) {
        const u = lerp(0.14, 1.0, rng.next());
        const lp = anchor.clone().lerp(tip, u).add(new THREE.Vector3(
          rng.range(-0.075, 0.075), rng.range(-0.075, 0.075), rng.range(-0.11, 0.11)
        ));
        if (Math.abs(lp.x) > 0.89 || Math.abs(lp.y) > 0.89) continue;
        const lang = baseA + rng.range(-1.45, 1.45);
        const dx = Math.cos(lang), dy = Math.sin(lang);
        const len = rng.range(0.14, 0.24);
        const wid = rng.range(0.026, 0.044);
        const vJit = rng.range(-1, 1);
        const yK = clamp((lp.z + 0.20) / 0.40, 0, 1);
        const front = [
          clamp(lerp(50, 74, yK) + vJit * 5, 36, 92),
          clamp(lerp(66, 92, yK) + vJit * 6, 48, 108),
          clamp(lerp(42, 62, yK) + vJit * 4, 30, 76),
        ];
        const back = [front[0] * 1.06, front[1] * 1.08, front[2] * 1.10]; // silvery underside for olive/eucalyptus
        add3DPalmPinna(
          mb, lp, dx, dy, len, wid,
          lp.z, rng.range(-0.06, 0.07), wid * 0.22,
          front, back, 0.66
        );
        leafCount++;
      }
    }
  }
  return { geometry: mb.toGeometry(), leafCount };
}

async function runBake() {
  const canvas = document.getElementById('c');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, preserveDrawingBuffer: true });
  renderer.setSize(64, 64, false);
  renderer.autoClear = false;
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;

  const shadowRT = new THREE.WebGLRenderTarget(1024, 1024, {
    format: THREE.RGBAFormat, type: THREE.UnsignedByteType,
    minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
    depthBuffer: true, stencilBuffer: false,
  });
  const gbufRT = new THREE.WebGLRenderTarget(TILE_SS, TILE_SS, {
    format: THREE.RGBAFormat, type: THREE.UnsignedByteType,
    minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
    depthBuffer: true, stencilBuffer: false,
  });

  const depthMat = new THREE.ShaderMaterial({
    vertexShader: DEPTH_VERT, fragmentShader: DEPTH_FRAG,
    side: THREE.DoubleSide, depthTest: true, depthWrite: true,
  });

  const lightDirs = createShadowAtlasDirs();
  const lightVPs = [], lightCams = [];
  for (let i = 0; i < 16; i++) {
    const lc = new THREE.OrthographicCamera(-1.22, 1.22, 1.22, -1.22, 0.1, 6.0);
    lc.position.copy(lightDirs[i]).multiplyScalar(2.4);
    lc.lookAt(0, 0, 0);
    lc.updateMatrixWorld(true);
    lc.updateProjectionMatrix();
    lightCams.push(lc);
    lightVPs.push(new THREE.Matrix4().multiplyMatrices(lc.projectionMatrix, lc.matrixWorldInverse));
  }

  const gbufMat = new THREE.ShaderMaterial({
    uniforms: {
      uPass: { value: 0 },
      uShadowAtlas: { value: shadowRT.texture },
      uLightVP: { value: lightVPs },
    },
    vertexShader: GBUF_VERT, fragmentShader: GBUF_FRAG,
    side: THREE.DoubleSide, depthTest: true, depthWrite: true,
  });

  const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 6.0);
  orthoCam.position.set(0, 0, 2.2);
  orthoCam.lookAt(0, 0, 0);
  orthoCam.updateMatrixWorld(true);

  const tiles = PALM_MODE ? [
    { name: 'date_frond',    tx: 0, ty: 0, build: () => buildPalmPinnateTile(6101, false) },
    { name: 'royal_frond',   tx: 1, ty: 0, build: () => buildPalmPinnateTile(7309, true)  },
    { name: 'fan_blade',     tx: 0, ty: 1, build: () => buildFanBladeTile(8419)           },
    { name: 'slender_spray', tx: 1, ty: 1, build: () => buildSlenderSprayTile(9521)       },
  ] : [
    { name: 'broadleaf_spray_a', tx: 0, ty: 0, build: () => buildBroadleafSprayTile(4109, 0) },
    { name: 'broadleaf_spray_b', tx: 1, ty: 0, build: () => buildBroadleafSprayTile(7823, 1) },
    { name: 'broadleaf_bough_l1', tx: 0, ty: 1, build: () => buildBroadleafBoughL1Tile(5519) },
    { name: 'spruce_bough',      tx: 1, ty: 1, build: () => buildSpruceBoughTile(9341) },
  ];

  const albAtlas = new Uint8Array(ATLAS_PX * ATLAS_PX * 4);
  const nrmAtlas = new Uint8Array(ATLAS_PX * ATLAS_PX * 4);
  const aotAtlas = new Uint8Array(ATLAS_PX * ATLAS_PX * 4);
  const albSS = new Uint8Array(TILE_SS * TILE_SS * 4);
  const nrmSS = new Uint8Array(TILE_SS * TILE_SS * 4);
  const aotSS = new Uint8Array(TILE_SS * TILE_SS * 4);

  const report = [];

  for (const t of tiles) {
    const built = t.build();
    const scene = new THREE.Scene();
    const mesh = new THREE.Mesh(built.geometry, depthMat);
    mesh.frustumCulled = false;
    scene.add(mesh);

    renderer.setRenderTarget(shadowRT);
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, 1024, 1024);
    renderer.setClearColor(0xffffff, 1);
    renderer.clear(true, true, false);
    renderer.setScissorTest(true);
    for (let i = 0; i < 16; i++) {
      const cx = (i % 4) * 256, cy = Math.floor(i / 4) * 256;
      renderer.setViewport(cx, cy, 256, 256);
      renderer.setScissor(cx, cy, 256, 256);
      renderer.clear(false, true, false);
      renderer.render(scene, lightCams[i]);
    }
    renderer.setScissorTest(false);

    mesh.material = gbufMat;
    renderer.setRenderTarget(gbufRT);
    renderer.setViewport(0, 0, TILE_SS, TILE_SS);

    gbufMat.uniforms.uPass.value = 0;
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, true, false);
    renderer.render(scene, orthoCam);
    renderer.readRenderTargetPixels(gbufRT, 0, 0, TILE_SS, TILE_SS, albSS);

    gbufMat.uniforms.uPass.value = 1;
    renderer.setClearColor(0x8080ff, 1);
    renderer.clear(true, true, false);
    renderer.render(scene, orthoCam);
    renderer.readRenderTargetPixels(gbufRT, 0, 0, TILE_SS, TILE_SS, nrmSS);

    gbufMat.uniforms.uPass.value = 2;
    renderer.setClearColor(0xa0c89b, 1);
    renderer.clear(true, true, false);
    renderer.render(scene, orthoCam);
    renderer.readRenderTargetPixels(gbufRT, 0, 0, TILE_SS, TILE_SS, aotSS);

    const ds = downsample2x(albSS, nrmSS, aotSS);
    const tris = built.geometry.index ? built.geometry.index.count / 3 : 0;

    const xOff = t.tx * TILE_OUT, yOff = t.ty * TILE_OUT;
    for (let y = 0; y < TILE_OUT; y++) {
      const srcOff = y * TILE_OUT * 4;
      const dstOff = ((yOff + y) * ATLAS_PX + xOff) * 4;
      albAtlas.set(ds.albOut.subarray(srcOff, srcOff + TILE_OUT * 4), dstOff);
      nrmAtlas.set(ds.nrmOut.subarray(srcOff, srcOff + TILE_OUT * 4), dstOff);
      aotAtlas.set(ds.aotOut.subarray(srcOff, srcOff + TILE_OUT * 4), dstOff);
    }

    report.push({
      name: t.name,
      tile: [t.tx, t.ty],
      leafOrNeedleCount: built.leafCount,
      sourceTris: tris,
      ...ds.metrics,
    });
    built.geometry.dispose();
  }

  const toPngDataUrl = (bytes) => {
    const cv = document.createElement('canvas');
    cv.width = ATLAS_PX; cv.height = ATLAS_PX;
    const ctx = cv.getContext('2d');
    const img = ctx.createImageData(ATLAS_PX, ATLAS_PX);
    img.data.set(bytes);
    ctx.putImageData(img, 0, 0);
    return cv.toDataURL('image/png');
  };

  window.__BAKE_RESULT__ = {
    report,
    albedoPng: toPngDataUrl(albAtlas),
    normalPng: toPngDataUrl(nrmAtlas),
    aothickPng: toPngDataUrl(aotAtlas),
  };
}

runBake().catch((e) => {
  window.__BAKE_ERROR__ = String(e && e.stack || e);
});
`;

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const { srv, port } = await startServer();

  const globalRoot = execSync('npm root -g').toString().trim();
  const { chromium } = createRequire(globalRoot + '/')('playwright-core');
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN || '/usr/bin/google-chrome',
    headless: true,
    args: ['--use-angle=gl-egl', '--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--no-sandbox'],
  });

  try {
    const page = await browser.newPage({ viewport: { width: 256, height: 256 } });
    page.on('console', (m) => { if (m.type() === 'error') console.error('[chrome]', m.text()); });
    page.on('pageerror', (e) => console.error('[pageerror]', e));

    await page.goto(`http://127.0.0.1:${port}/__baker__.html`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!(window.__BAKE_RESULT__ || window.__BAKE_ERROR__), { timeout: 60000 });

    const err = await page.evaluate(() => window.__BAKE_ERROR__ || null);
    if (err) throw new Error('Bake failed in browser:\n' + err);

    const res = await page.evaluate(() => window.__BAKE_RESULT__);
    console.log('=== 3D Spray Bake Telemetry ===');
    console.log(JSON.stringify(res.report, null, 2));

    const savePng = (dataUrl, filePath) => {
      const b64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
      fs.writeFileSync(filePath, Buffer.from(b64, 'base64'));
    };

    const tmpAlb = '/tmp/_bake_albedo.png';
    const tmpNrm = '/tmp/_bake_normal.png';
    const tmpAot = '/tmp/_bake_aothick.png';
    savePng(res.albedoPng, tmpAlb);
    savePng(res.normalPng, tmpNrm);
    savePng(res.aothickPng, tmpAot);

    const pyScript = `
import os, numpy as np
from PIL import Image, ImageDraw

out_dir = ${JSON.stringify(OUT_DIR)}
preview_path = ${JSON.stringify(PREVIEW_PATH)}
palm_mode = ${PALM_MODE ? 'True' : 'False'}
prefix = 'hero_palm' if palm_mode else 'hero_spray'
tile_px = 512 if palm_mode else 1024

alb = Image.open(${JSON.stringify(tmpAlb)}).convert('RGBA')
nrm = Image.open(${JSON.stringify(tmpNrm)}).convert('RGB')
aot = Image.open(${JSON.stringify(tmpAot)}).convert('RGB')

p_alb = os.path.join(out_dir, f'{prefix}_albedo.webp')
p_nrm = os.path.join(out_dir, f'{prefix}_normal.webp')
p_aot = os.path.join(out_dir, f'{prefix}_aothick.webp')

alb.save(p_alb, 'WEBP', quality=90, alpha_quality=95, method=6)
nrm.save(p_nrm, 'WEBP', quality=90, method=6)
aot.save(p_aot, 'WEBP', quality=90, method=6)

sizes = {os.path.basename(p): os.path.getsize(p) for p in [p_alb, p_nrm, p_aot]}
print('WebP sizes (bytes):', sizes, 'TOTAL KB:', round(sum(sizes.values()) / 1024, 1))

alb_np = np.asarray(alb, dtype=np.float32) / 255.0
nrm_np = np.asarray(nrm, dtype=np.float32) / 255.0
aot_np = np.asarray(aot, dtype=np.float32) / 255.0

C = 440
PAD = 10
HDR = 30
sheet = Image.new('RGB', (5 * C + 6 * PAD, 4 * (C + HDR) + 5 * PAD), (22, 24, 28))
draw = ImageDraw.Draw(sheet)

tile_defs = [
  ('Tile (0,0): Date/Coconut Pinnate Frond', 0, 0),
  ('Tile (1,0): Royal Tropical Frond',       1, 0),
  ('Tile (0,1): Pleated Washingtonia Fan',   0, 1),
  ('Tile (1,1): Slender Lanceolate Spray',   1, 1),
] if palm_mode else [
  ('Tile (0,0): Broadleaf Spray A (L0)', 0, 0),
  ('Tile (1,0): Broadleaf Spray B (L0)', 1, 0),
  ('Tile (0,1): Broadleaf Bough (L1)',   0, 1),
  ('Tile (1,1): Norway Spruce Bough',    1, 1),
]
col_titles = ['Albedo on Sky', 'Alpha Silhouette', '3D Tangent Normal', '16-Dir Ray-Cast AO', 'Lit 3D Sun+Sky Preview']

sun = np.array([0.55, 0.65, 0.52], dtype=np.float32)
sun /= np.linalg.norm(sun)
sky_col = np.array([0.46, 0.68, 0.92], dtype=np.float32)

for row_i, (label, tx, ty) in enumerate(tile_defs):
  y0, y1 = ty * tile_px, (ty + 1) * tile_px
  x0, x1 = tx * tile_px, (tx + 1) * tile_px
  ta = alb_np[y0:y1, x0:x1]
  tn = nrm_np[y0:y1, x0:x1]
  to = aot_np[y0:y1, x0:x1]
  alpha = ta[..., 3:4]

  col0 = ta[..., :3] * alpha + sky_col * (1.0 - alpha)
  col1 = np.repeat(alpha, 3, axis=-1)
  col2 = tn * alpha + np.array([0.12, 0.12, 0.15]) * (1.0 - alpha)
  col3 = np.repeat(to[..., 0:1], 3, axis=-1) * alpha + np.array([0.16, 0.22, 0.30]) * (1.0 - alpha)
  lin_alb = np.power(np.clip(ta[..., :3], 1e-4, 1.0), 2.2)
  N = tn * 2.0 - 1.0
  N /= np.maximum(np.linalg.norm(N, axis=-1, keepdims=True), 1e-5)
  ndl = np.clip(np.sum(N * sun, axis=-1, keepdims=True), 0.0, 1.0)
  ao = to[..., 0:1]
  lit = lin_alb * (ndl * 2.8 * (0.25 + 0.75 * ao) + 0.52 * ao)
  lit_tm = lit / (lit + 0.45) * 1.15
  lit_srgb = np.power(np.clip(lit_tm, 0.0, 1.0), 1.0 / 2.2)
  col4 = lit_srgb * alpha + sky_col * (1.0 - alpha)

  panels = [col0, col1, col2, col3, col4]
  ry = PAD + row_i * (C + HDR + PAD)
  for ci, arr in enumerate(panels):
    im = Image.fromarray(np.clip(arr * 255.0, 0, 255).astype(np.uint8)).resize((C, C), Image.Resampling.LANCZOS)
    rx = PAD + ci * (C + PAD)
    sheet.paste(im, (rx, ry + HDR))
    t_str = f'{label} | {col_titles[ci]}' if ci == 0 else col_titles[ci]
    draw.text((rx + 6, ry + 8), t_str, fill=(235, 238, 242))

sheet.save(preview_path, 'JPEG', quality=90)
print('Saved preview:', preview_path)
`;
    const py = spawnSync('python3', ['-c', pyScript], { stdio: 'inherit' });
    if (py.status !== 0) throw new Error('Python WebP encoding failed');

    for (const f of [tmpAlb, tmpNrm, tmpAot]) {
      try { fs.unlinkSync(f); } catch {}
    }
  } finally {
    await browser.close();
    srv.close();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
