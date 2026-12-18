// Pure deterministic procedural geometry builders for trees, conifers, and shrubs:
//   - Parallel-transport fluted wood tubes with root-flare buttresses (zero twist seams)
//   - Curved 3D multi-quad botanical spray patches (lateral camber, arch, droop, crown AO)
//   - Shared-vertex L0 / L1 geometry output (L1 reuses the exact L0 vertex buffers with
//     coarser indices for zero silhouette pop and zero extra vertex memory).

import { tileUvRect } from './textures.js';

export function makeRng(seed) {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function v3Len(v) {
  return Math.hypot(v[0], v[1], v[2]) || 1e-8;
}

export function v3Norm(v) {
  const l = v3Len(v);
  return [v[0] / l, v[1] / l, v[2] / l];
}

export function v3Add(a, b) {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

export function v3Sub(a, b) {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

export function v3Scale(a, s) {
  return [a[0] * s, a[1] * s, a[2] * s];
}

export function v3Cross(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

export function v3Dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function createMeshBuilder() {
  return {
    positions: [],
    normals: [],
    uvs: [],
    colors: [],
    flex: [],
    idxL0: [],
    idxL1: [],
    vertCount: 0,
  };
}

function pushVert(b, px, py, pz, nx, ny, nz, u, v, cr, cg, cb, flexAmp, flexPhase) {
  const idx = b.vertCount++;
  b.positions.push(px, py, pz);
  b.normals.push(nx, ny, nz);
  b.uvs.push(u, v);
  b.colors.push(cr, cg, cb);
  b.flex.push(flexAmp, flexPhase);
  return idx;
}

/**
 * Rotates vector `v` by the minimal rotation mapping unit vector `fromT` to unit vector `toT`.
 * Keeps parallel-transport frames smooth and twist-free along arbitrarily curved 3D boughs.
 */
function transportFrameVector(v, fromT, toT) {
  const dot = clamp(v3Dot(fromT, toT), -1, 1);
  if (dot > 0.99995) return v;
  const axis = v3Cross(fromT, toT);
  const sinA = Math.hypot(axis[0], axis[1], axis[2]);
  if (sinA < 1e-6) return v;
  const k = [axis[0] / sinA, axis[1] / sinA, axis[2] / sinA];
  const cosA = dot;
  // Rodrigues' rotation formula
  const kxv = v3Cross(k, v);
  const kdv = v3Dot(k, v);
  return [
    v[0] * cosA + kxv[0] * sinA + k[0] * kdv * (1 - cosA),
    v[1] * cosA + kxv[1] * sinA + k[1] * kdv * (1 - cosA),
    v[2] * cosA + kxv[2] * sinA + k[2] * kdv * (1 - cosA),
  ];
}

/**
 * Appends a smooth parallel-transport swept wood tube (trunk, bough, or twig) to `builder`.
 * Produces both L0 (full ring/radial resolution) and L1 (strided rings & sides sharing exact verts).
 */
export function appendWoodTube(builder, opts) {
  const {
    nodes, // Array<{ p:[x,y,z], r:number, flex?:number, ao?:number }>
    sides = 8, // must be even >= 4 for clean L1 half-stride
    uvScaleU = 1.0,
    uvScaleV = 0.55,
    fluteAmp = 0.0,
    flutePhase = 0.0,
    rootFlare = 0.0,
    rootButtresses = 5,
    tint = [1.0, 1.0, 1.0],
    phase = 0.0,
    includeInL1 = true,
    capTip = true,
  } = opts;

  const nNodes = nodes.length;
  if (nNodes < 2) return;
  const evenSides = Math.max(4, sides & ~1);
  const stride = evenSides + 1;

  // Compute tangents & parallel-transport frames
  const tangents = new Array(nNodes);
  for (let i = 0; i < nNodes; i++) {
    const pPrev = nodes[Math.max(0, i - 1)].p;
    const pNext = nodes[Math.min(nNodes - 1, i + 1)].p;
    tangents[i] = v3Norm(v3Sub(pNext, pPrev));
  }

  const refAxis = Math.abs(tangents[0][1]) < 0.92 ? [0, 1, 0] : [1, 0, 0];
  let curN = v3Norm(v3Cross(refAxis, tangents[0]));
  let curB = v3Cross(tangents[0], curN);

  const ringBaseVerts = new Array(nNodes);
  let accumLen = 0;

  for (let i = 0; i < nNodes; i++) {
    if (i > 0) {
      accumLen += v3Len(v3Sub(nodes[i].p, nodes[i - 1].p));
      curN = v3Norm(transportFrameVector(curN, tangents[i - 1], tangents[i]));
      // Gram-Schmidt re-orthogonalize against tangent
      const proj = v3Dot(curN, tangents[i]);
      curN = v3Norm([
        curN[0] - tangents[i][0] * proj,
        curN[1] - tangents[i][1] * proj,
        curN[2] - tangents[i][2] * proj,
      ]);
      curB = v3Cross(tangents[i], curN);
    }

    const t = i / (nNodes - 1);
    const node = nodes[i];
    const baseR = Math.max(0.006, node.r);
    const flexAmp = node.flex != null ? node.flex : 0.0;
    const nodeAo = node.ao != null ? node.ao : 1.0;

    // Subtle ground contact AO near base of trunk (never crushes bark to black under canopy shadow)
    const yAo = clamp(0.78 + Math.max(0, node.p[1]) * 0.14, 0.76, 1.0);
    const ao = nodeAo * yAo;

    // Exponential root flare near bottom of trunk
    const flareFactor = rootFlare > 0 ? Math.exp(-t * 8.5) * rootFlare : 0.0;

    ringBaseVerts[i] = builder.vertCount;
    const vCoord = accumLen * uvScaleV;

    for (let s = 0; s <= evenSides; s++) {
      const uFrac = s / evenSides;
      const theta = uFrac * Math.PI * 2;
      const cT = Math.cos(theta);
      const sT = Math.sin(theta);

      // Multi-harmonic organic trunk fluting + buttress lobes near root collar
      let rMod = 1.0;
      if (fluteAmp > 0) {
        const harmonic = 0.65 * Math.cos(3 * theta + flutePhase + t * 1.4) +
                         0.35 * Math.cos(5 * theta - flutePhase * 0.7);
        rMod += fluteAmp * (1.0 - 0.55 * t) * harmonic;
      }
      if (flareFactor > 0.002) {
        const buttress = 0.52 + 0.48 * Math.cos(rootButtresses * theta + flutePhase);
        rMod += flareFactor * (0.45 + 0.95 * buttress);
      }

      const rad = baseR * rMod;
      const dirX = curN[0] * cT + curB[0] * sT;
      const dirY = curN[1] * cT + curB[1] * sT;
      const dirZ = curN[2] * cT + curB[2] * sT;

      const px = node.p[0] + dirX * rad;
      const py = node.p[1] + dirY * rad;
      const pz = node.p[2] + dirZ * rad;

      // Subtle groove shading in root buttress valleys
      const grooveShade = flareFactor > 0.01 ? (0.86 + 0.14 * Math.cos(rootButtresses * theta + flutePhase)) : 1.0;
      const cVal = ao * grooveShade;

      pushVert(
        builder,
        px, py, pz,
        dirX, dirY, dirZ,
        uFrac * uvScaleU, vCoord,
        tint[0] * cVal, tint[1] * cVal, tint[2] * cVal,
        flexAmp, phase
      );
    }
  }

  // L0 indices: every ring, every side
  for (let i = 0; i < nNodes - 1; i++) {
    const r0 = ringBaseVerts[i];
    const r1 = ringBaseVerts[i + 1];
    for (let s = 0; s < evenSides; s++) {
      const a = r0 + s;
      const b = r0 + s + 1;
      const c = r1 + s;
      const d = r1 + s + 1;
      builder.idxL0.push(a, b, d, a, d, c);
    }
  }

  // Optional tiny tip cap on L0
  if (capTip && nodes[nNodes - 1].r > 0.012) {
    const last = nodes[nNodes - 1];
    const tipIdx = pushVert(
      builder,
      last.p[0], last.p[1], last.p[2],
      tangents[nNodes - 1][0], tangents[nNodes - 1][1], tangents[nNodes - 1][2],
      0.5, accumLen * uvScaleV,
      tint[0] * 0.88, tint[1] * 0.88, tint[2] * 0.88,
      last.flex || 0, phase
    );
    const rLast = ringBaseVerts[nNodes - 1];
    for (let s = 0; s < evenSides; s++) {
      builder.idxL0.push(rLast + s, rLast + s + 1, tipIdx);
    }
  }

  // L1 indices: exact same vertex buffer, strided rings (step 2) and strided sides (step 2)
  if (includeInL1) {
    const l1Rings = [];
    for (let i = 0; i < nNodes; i += 2) l1Rings.push(i);
    if (l1Rings[l1Rings.length - 1] !== nNodes - 1) l1Rings.push(nNodes - 1);

    const sideStep = evenSides >= 8 ? 2 : (evenSides >= 6 ? 2 : 1);
    for (let ri = 0; ri < l1Rings.length - 1; ri++) {
      const r0 = ringBaseVerts[l1Rings[ri]];
      const r1 = ringBaseVerts[l1Rings[ri + 1]];
      for (let s = 0; s < evenSides; s += sideStep) {
        const sNext = Math.min(evenSides, s + sideStep);
        const a = r0 + s;
        const b = r0 + sNext;
        const c = r1 + s;
        const d = r1 + sNext;
        builder.idxL1.push(a, b, d, a, d, c);
      }
    }
  }
}

/**
 * Appends a curved 3D multi-quad botanical spray patch (3 columns x 5 rows = 15 verts).
 * - L0 uses all 2 x 4 = 8 quads (16 tris) capturing lateral cupping/camber, arch rise,
 *   gravity tip droop, and subtle sideways sweep.
 * - L1 reuses the EXACT SAME 15 vertices with coarse indices (cols 0 & 2 x rows 0, 2, 4 = 4 tris,
 *   or 8 tris for hero sprays), preserving lengthwise arch & silhouette with 75% fewer tris!
 */
export function appendSprayPatch(builder, opts) {
  const {
    origin,
    dir,
    upHint = [0, 1, 0],
    length,
    width,
    tileIndex,
    camber = 0.16,
    rise = 0.11,
    droop = 0.22,
    sweep = 0.0,
    roll = 0.0,
    crownCenter = [0, 8, 0],
    crownRadii = [5, 5, 5],
    crownBottom = 2,
    crownHeight = 10,
    flexBase = 0.25,
    flexTip = 0.85,
    phase = 0.0,
    tint = [1.0, 1.0, 1.0],
    l1Mode = 'coarse', // 'coarse' (4 tris) | 'medium' (8 tris) | 'skip'
    flipU = false,
  } = opts;

  const fwd = v3Norm(dir);
  // Build orthonormal local frame (right, up, fwd) then apply roll around fwd
  let right = v3Cross(fwd, upHint);
  if (v3Len(right) < 1e-4) right = v3Cross(fwd, [1, 0, 0]);
  right = v3Norm(right);
  let up = v3Norm(v3Cross(right, fwd));

  if (Math.abs(roll) > 1e-4) {
    const cr = Math.cos(roll), sr = Math.sin(roll);
    const nRight = [
      right[0] * cr + up[0] * sr,
      right[1] * cr + up[1] * sr,
      right[2] * cr + up[2] * sr,
    ];
    const nUp = [
      up[0] * cr - right[0] * sr,
      up[1] * cr - right[1] * sr,
      up[2] * cr - right[2] * sr,
    ];
    right = nRight;
    up = nUp;
  }

  const rect = tileUvRect(tileIndex);
  const COLS = 2; // 3 verts across: 0 (left), 1 (midrib), 2 (right)
  const ROWS = 4; // 5 verts along length: 0 (base) .. 4 (tip)

  // First evaluate 3D positions so we can compute exact bent surface normals
  const pts = new Array((ROWS + 1) * (COLS + 1));
  for (let r = 0; r <= ROWS; r++) {
    const v = r / ROWS;
    // Lengthwise arch (rises gently then droops with gravity toward tip)
    const archY = length * (rise * Math.sin(v * Math.PI) - droop * v * v);
    const sweepX = length * sweep * v * v;
    const along = length * v;
    // Slight envelope tapering at the very base so attachment hides neatly on twig
    const widthScale = 0.82 + 0.24 * Math.sin(v * Math.PI * 0.82 + 0.18);

    for (let c = 0; c <= COLS; c++) {
      const uSigned = c - 1; // -1, 0, +1
      const lat = uSigned * width * 0.5 * widthScale;
      // Centered cupping: midrib lifts +0.5*camber, edges drop -0.5*camber -> mean surface height stays
      // aligned between L0 (3-col) and L1 (2-col) so there is zero pop during LOD cross-fade!
      const cupY = (0.5 - uSigned * uSigned) * width * camber * (0.35 + 0.65 * Math.sin(v * Math.PI * 0.85 + 0.15));

      const px = origin[0] + fwd[0] * along + right[0] * (lat + sweepX) + up[0] * (archY + cupY);
      const py = origin[1] + fwd[1] * along + right[1] * (lat + sweepX) + up[1] * (archY + cupY);
      const pz = origin[2] + fwd[2] * along + right[2] * (lat + sweepX) + up[2] * (archY + cupY);
      pts[r * (COLS + 1) + c] = [px, py, pz];
    }
  }

  const baseVert = builder.vertCount;
  const rx = Math.max(0.5, crownRadii[0]);
  const ry = Math.max(0.5, crownRadii[1]);
  const rz = Math.max(0.5, crownRadii[2]);
  const cH = Math.max(0.5, crownHeight);

  for (let r = 0; r <= ROWS; r++) {
    const v = r / ROWS;
    const uvV = lerp(rect.v0, rect.v1, v);
    const flexAmp = lerp(flexBase, flexTip, v * v * 0.75 + v * 0.25);

    for (let c = 0; c <= COLS; c++) {
      const uFrac = c / COLS;
      const uvU = flipU ? lerp(rect.u1, rect.u0, uFrac) : lerp(rect.u0, rect.u1, uFrac);
      const p = pts[r * (COLS + 1) + c];

      // Local finite-difference patch normal
      const pL = pts[r * (COLS + 1) + Math.max(0, c - 1)];
      const pR = pts[r * (COLS + 1) + Math.min(COLS, c + 1)];
      const pD = pts[Math.max(0, r - 1) * (COLS + 1) + c];
      const pU = pts[Math.min(ROWS, r + 1) * (COLS + 1) + c];
      const dU = v3Sub(pR, pL);
      const dV = v3Sub(pU, pD);
      let patchN = v3Cross(dU, dV);
      if (v3Dot(patchN, up) < 0) patchN = [-patchN[0], -patchN[1], -patchN[2]];
      patchN = v3Norm(patchN);

      // Outward crown-volume normal (makes the entire canopy light like coherent 3D volume
      // instead of noisy faceted cards, while preserving curved-frond self-relief)
      const dx = (p[0] - crownCenter[0]) / rx;
      const dy = (p[1] - crownCenter[1]) / ry;
      const dz = (p[2] - crownCenter[2]) / rz;
      const outN = v3Norm([dx, dy * 0.85 + 0.24, dz]);

      const blendN = v3Norm([
        outN[0] * 0.72 + patchN[0] * 0.28,
        outN[1] * 0.72 + patchN[1] * 0.28,
        outN[2] * 0.72 + patchN[2] * 0.28,
      ]);

      // Rich crown interior & underside AO + gentle warm outer-tip lift (linear RGB multiplier)
      const radDist = Math.hypot(dx, dy * 0.9, dz);
      const hFrac = clamp((p[1] - crownBottom) / cH, 0, 1);
      const radialAo = clamp(0.36 + 0.70 * clamp(radDist / 0.95, 0, 1.08), 0.34, 1.10);
      const heightAo = clamp(0.62 + 0.44 * Math.pow(hFrac, 0.75), 0.60, 1.08);
      const tipLift = 0.94 + 0.12 * v;
      const ao = clamp(radialAo * heightAo * tipLift, 0.34, 1.14);

      // Subtle warm sunlight lift on upper-outer tips, cooler shadow depth inside
      const warmShift = clamp((radDist - 0.50) * hFrac, 0, 0.55);
      const cr = ao * tint[0] * (1.0 + warmShift * 0.10);
      const cg = ao * tint[1] * (1.0 + warmShift * 0.06);
      const cb = ao * tint[2] * (1.0 - warmShift * 0.07);

      pushVert(
        builder,
        p[0], p[1], p[2],
        blendN[0], blendN[1], blendN[2],
        uvU, uvV,
        cr, cg, cb,
        flexAmp, phase
      );
    }
  }

  const rowStride = COLS + 1;
  // L0: full 2 x 4 quads = 16 triangles
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const a = baseVert + r * rowStride + c;
      const b = a + 1;
      const d = a + rowStride;
      const e = d + 1;
      builder.idxL0.push(a, b, e, a, e, d);
    }
  }

  // L1: exact same vertex buffer with coarser indices
  if (l1Mode === 'coarse') {
    // 1 col (0 -> 2) x 2 rows (0 -> 2 -> 4) = 4 triangles (75% tri reduction, preserves lengthwise arch!)
    const rowsL1 = [0, 2, 4];
    for (let ri = 0; ri < rowsL1.length - 1; ri++) {
      const rA = baseVert + rowsL1[ri] * rowStride;
      const rB = baseVert + rowsL1[ri + 1] * rowStride;
      builder.idxL1.push(rA, rA + 2, rB + 2, rA, rB + 2, rB);
    }
  } else if (l1Mode === 'medium') {
    // 2 cols (0,1,2) x 2 rows (0,2,4) = 8 triangles
    const rowsL1 = [0, 2, 4];
    for (let ri = 0; ri < rowsL1.length - 1; ri++) {
      const rA = baseVert + rowsL1[ri] * rowStride;
      const rB = baseVert + rowsL1[ri + 1] * rowStride;
      for (let c = 0; c < COLS; c++) {
        builder.idxL1.push(rA + c, rA + c + 1, rB + c + 1, rA + c, rB + c + 1, rB + c);
      }
    }
  }
}

/**
 * High-density curved 3D botanical spray card (3x3 = 9 verts: 8 tris L0, 2 tris L1).
 * Designed for mature multi-thousand-card canopies (20k-45k tris L0 -> 4k-8k tris L1):
 *   - Bent lengthwise (arch + tip droop) and laterally cupped (camber) so cards never look flat at 4 m
 *   - L1 shares the exact 4 outer corner vertices (2 tris) for pixel-matched silhouette across LOD
 *   - Dual crown-volume + bough-lobe normal blending makes the whole canopy read as one sculptural
 *     sunlit/shaded volume with billowing individual bough clouds
 *   - Multi-scale baked interior occlusion darkens core & inter-lobe cavities while lifting outer tips
 */
export function appendCurvedSprayCard(builder, opts) {
  const {
    origin,
    dir,
    upHint = [0, 1, 0],
    length,
    width,
    tileIndex,
    camber = 0.18,
    rise = 0.11,
    droop = 0.18,
    sweep = 0.0,
    roll = 0.0,
    crownCenter = [0, 8, 0],
    crownRadii = [5, 5, 5],
    crownBottom = 2,
    crownHeight = 10,
    lobeCenter = null,
    lobeRadii = null,
    aoScale = 1.0,
    flexBase = 0.25,
    flexTip = 0.85,
    phase = 0.0,
    tint = [1.0, 1.0, 1.0],
    l1Mode = 'quad', // 'quad' (2 tris) | 'skip'
    flipU = false,
  } = opts;

  const fwd = v3Norm(dir);
  let right = v3Cross(fwd, upHint);
  if (v3Len(right) < 1e-4) right = v3Cross(fwd, [1, 0, 0]);
  right = v3Norm(right);
  let up = v3Norm(v3Cross(right, fwd));

  if (Math.abs(roll) > 1e-4) {
    const cr = Math.cos(roll), sr = Math.sin(roll);
    const nRight = [
      right[0] * cr + up[0] * sr,
      right[1] * cr + up[1] * sr,
      right[2] * cr + up[2] * sr,
    ];
    const nUp = [
      up[0] * cr - right[0] * sr,
      up[1] * cr - right[1] * sr,
      up[2] * cr - right[2] * sr,
    ];
    right = nRight;
    up = nUp;
  }

  const rect = tileUvRect(tileIndex);
  const COLS = 2; // 0, 1, 2
  const ROWS = 2; // 0, 1, 2

  const pts = new Array(9);
  for (let r = 0; r <= ROWS; r++) {
    const v = r * 0.5;
    const archY = length * (rise * Math.sin(v * Math.PI) - droop * v * v);
    const sweepX = length * sweep * v * v;
    const along = length * v;
    const widthScale = r === 1 ? 1.05 : 0.90;

    for (let c = 0; c <= COLS; c++) {
      const uSigned = c - 1; // -1, 0, +1
      const lat = uSigned * width * 0.5 * widthScale;
      const cupY = (0.5 - uSigned * uSigned) * width * camber * (r === 1 ? 1.0 : 0.45);
      pts[r * 3 + c] = [
        origin[0] + fwd[0] * along + right[0] * (lat + sweepX) + up[0] * (archY + cupY),
        origin[1] + fwd[1] * along + right[1] * (lat + sweepX) + up[1] * (archY + cupY),
        origin[2] + fwd[2] * along + right[2] * (lat + sweepX) + up[2] * (archY + cupY),
      ];
    }
  }

  const baseVert = builder.vertCount;
  const rx = Math.max(0.5, crownRadii[0]);
  const ry = Math.max(0.5, crownRadii[1]);
  const rz = Math.max(0.5, crownRadii[2]);
  const cH = Math.max(0.5, crownHeight);
  const lrx = lobeRadii ? Math.max(0.35, lobeRadii[0]) : rx;
  const lry = lobeRadii ? Math.max(0.35, lobeRadii[1]) : ry;
  const lrz = lobeRadii ? Math.max(0.35, lobeRadii[2]) : rz;

  for (let r = 0; r <= ROWS; r++) {
    const v = r * 0.5;
    const uvV = lerp(rect.v0, rect.v1, v);
    const flexAmp = lerp(flexBase, flexTip, v * v * 0.72 + v * 0.28);

    for (let c = 0; c <= COLS; c++) {
      const uFrac = c * 0.5;
      const uvU = flipU ? lerp(rect.u1, rect.u0, uFrac) : lerp(rect.u0, rect.u1, uFrac);
      const p = pts[r * 3 + c];

      // Local curved card normal
      const pL = pts[r * 3 + Math.max(0, c - 1)];
      const pR = pts[r * 3 + Math.min(2, c + 1)];
      const pD = pts[Math.max(0, r - 1) * 3 + c];
      const pU = pts[Math.min(2, r + 1) * 3 + c];
      let patchN = v3Cross(v3Sub(pR, pL), v3Sub(pU, pD));
      if (v3Dot(patchN, up) < 0) patchN = [-patchN[0], -patchN[1], -patchN[2]];
      patchN = v3Norm(patchN);

      // Overall crown outward normal
      const dx = (p[0] - crownCenter[0]) / rx;
      const dy = (p[1] - crownCenter[1]) / ry;
      const dz = (p[2] - crownCenter[2]) / rz;
      const crownOutN = v3Norm([dx, dy * 0.85 + 0.24, dz]);

      // Local bough-lobe outward normal for sculptural sunlit/shaded cloud clumps
      let lobeOutN = crownOutN;
      let lobeRadDist = Math.hypot(dx, dy * 0.9, dz);
      if (lobeCenter) {
        const ldx = (p[0] - lobeCenter[0]) / lrx;
        const ldy = (p[1] - lobeCenter[1]) / lry;
        const ldz = (p[2] - lobeCenter[2]) / lrz;
        lobeRadDist = Math.hypot(ldx, ldy, ldz);
        lobeOutN = v3Norm([ldx, ldy * 0.88 + 0.18, ldz]);
      }

      const blendN = v3Norm([
        crownOutN[0] * 0.52 + lobeOutN[0] * 0.28 + patchN[0] * 0.20,
        crownOutN[1] * 0.52 + lobeOutN[1] * 0.28 + patchN[1] * 0.20,
        crownOutN[2] * 0.52 + lobeOutN[2] * 0.28 + patchN[2] * 0.20,
      ]);

      // Deep baked interior occlusion + lobe crevice shading + upper-outer sunlight lift
      const crownRadDist = Math.hypot(dx, dy * 0.9, dz);
      const hFrac = clamp((p[1] - crownBottom) / cH, 0, 1);
      const crownAo = clamp(0.30 + 0.74 * clamp(crownRadDist / 0.92, 0, 1.08), 0.28, 1.08);
      const lobeAo = clamp(0.54 + 0.50 * clamp(lobeRadDist / 0.95, 0, 1.06), 0.50, 1.06);
      const heightAo = clamp(0.58 + 0.46 * Math.pow(hFrac, 0.72), 0.56, 1.06);
      const tipLift = 0.93 + 0.14 * v;
      const ao = clamp(crownAo * (0.45 + 0.55 * lobeAo) * heightAo * aoScale * tipLift, 0.26, 1.14);

      // Subtle warm golden-green lift on outer sunlit upper shell, cooler shadow depth inside
      const warmShift = clamp((crownRadDist - 0.52) * hFrac, 0, 0.55);
      const cr = ao * tint[0] * (1.0 + warmShift * 0.11);
      const cg = ao * tint[1] * (1.0 + warmShift * 0.07);
      const cb = ao * tint[2] * (1.0 - warmShift * 0.08);

      pushVert(
        builder,
        p[0], p[1], p[2],
        blendN[0], blendN[1], blendN[2],
        uvU, uvV,
        cr, cg, cb,
        flexAmp, phase
      );
    }
  }

  // L0: 2x2 quads = 8 triangles
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const a = baseVert + r * 3 + c;
      const b = a + 1;
      const d = a + 3;
      const e = d + 1;
      builder.idxL0.push(a, b, e, a, e, d);
    }
  }

  // L1: exact 4 corner vertices = 2 triangles (identical outer silhouette, 75% fewer tris!)
  if (l1Mode === 'quad') {
    builder.idxL1.push(
      baseVert + 0, baseVert + 2, baseVert + 8,
      baseVert + 0, baseVert + 8, baseVert + 6
    );
  }
}

/**
 * Frame that turns a tree-local position into two fractions: distance from the trunk axis and
 * height. The far card stores both per texel and the mesh carries both per vertex, so every
 * level of detail feeds the same crown self-shadow.
 */
export function crownFrame(bounds) {
  const halfW = Math.max(
    Math.abs(bounds.minX), Math.abs(bounds.maxX), Math.abs(bounds.minZ), Math.abs(bounds.maxZ)
  ) * 1.10;
  const rawMinY = Math.min(-0.45, bounds.minY);
  const rawSpanY = Math.max(2.0, bounds.maxY - rawMinY);
  const padY = Math.max(0.55, rawSpanY * 0.045);
  const minY = rawMinY - padY;
  const maxY = bounds.maxY + padY;
  return { halfW, minY, maxY, midY: 0.5 * (minY + maxY), spanY: maxY - minY };
}

/** Per-vertex (trunk-axis fraction, height fraction) as `aCrown`, shared by geometries that share positions. */
export function addCrownAttribute(THREE, geometries, frame) {
  const byPosition = new Map();
  const invW = 1 / Math.max(0.5, frame.halfW);
  const invH = 1 / Math.max(0.5, frame.spanY);
  for (const g of geometries) {
    if (!g) continue;
    const pos = g.getAttribute('position');
    let attr = byPosition.get(pos);
    if (!attr) {
      const arr = new Float32Array(pos.count * 2);
      for (let i = 0; i < pos.count; i++) {
        arr[i * 2] = clamp(Math.hypot(pos.getX(i), pos.getZ(i)) * invW, 0, 1);
        arr[i * 2 + 1] = clamp((pos.getY(i) - frame.minY) * invH, 0, 1);
      }
      attr = new THREE.BufferAttribute(arr, 2);
      byPosition.set(pos, attr);
    }
    g.setAttribute('aCrown', attr);
  }
}

/**
 * Converts a MeshBuilder into two Three.js BufferGeometries (L0 and L1) that SHARE the exact
 * same vertex BufferAttribute objects and differ only in their index buffers.
 */
export function finalizeSharedLodGeometries(THREE, builder) {
  if (!builder || builder.vertCount === 0) return { l0: null, l1: null, trisL0: 0, trisL1: 0 };

  const posAttr = new THREE.BufferAttribute(new Float32Array(builder.positions), 3);
  const normAttr = new THREE.BufferAttribute(new Float32Array(builder.normals), 3);
  const uvAttr = new THREE.BufferAttribute(new Float32Array(builder.uvs), 2);
  const colAttr = new THREE.BufferAttribute(new Float32Array(builder.colors), 3);
  const flexAttr = new THREE.BufferAttribute(new Float32Array(builder.flex), 2);

  const IndexArray = builder.vertCount > 65535 ? Uint32Array : Uint16Array;

  const makeGeo = (idxArr) => {
    if (!idxArr || idxArr.length === 0) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', posAttr);
    g.setAttribute('normal', normAttr);
    g.setAttribute('uv', uvAttr);
    g.setAttribute('color', colAttr);
    g.setAttribute('aFlex', flexAttr);
    g.setIndex(new THREE.BufferAttribute(new IndexArray(idxArr), 1));
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  };

  const l0 = makeGeo(builder.idxL0);
  const l1 = makeGeo(builder.idxL1.length > 0 ? builder.idxL1 : builder.idxL0);
  if (l0 && l1) {
    // Share exact bounds so frustum culling & LOD matching agree 100%
    l1.boundingBox = l0.boundingBox.clone();
    l1.boundingSphere = l0.boundingSphere.clone();
  }
  return {
    l0,
    l1,
    verts: builder.vertCount,
    trisL0: Math.floor(builder.idxL0.length / 3),
    trisL1: Math.floor((builder.idxL1.length > 0 ? builder.idxL1.length : builder.idxL0.length) / 3),
  };
}
