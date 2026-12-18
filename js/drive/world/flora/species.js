// Unified high-density procedural flora family reused across all circuits:
//   - 6 Broadleaf tree species (mature 12-22 m, 4 branch orders, ~30-35k tris L0 / ~5.5-6.8k tris L1)
//   - 2 Conifer tree species (mature 16-22 m, dense needle boughs from ~2 m to tip, ~30-34k tris L0)
//   - 3 Shrub / clipped hedge species
// Every species supports deterministic seeded variants (3-4 distinct silhouettes per species)
// and shares exact vertex buffers between L0 and L1 for invisible LOD transitions.

import {
  makeRng,
  clamp,
  lerp,
  v3Norm,
  v3Add,
  v3Sub,
  v3Scale,
  v3Cross,
  createMeshBuilder,
  appendWoodTube,
  appendSprayPatch,
  appendCurvedSprayCard,
  crownFrame,
  addCrownAttribute,
  finalizeSharedLodGeometries,
} from './geometry.js';

const GOLDEN_ANGLE = 2.399963229728653;

// ---------------------------------------------------------------------------
// Spline / branch path generator helpers
// ---------------------------------------------------------------------------

function buildCurvedBranchNodes({
  start,
  dir,
  length,
  r0,
  r1,
  segs,
  lift = 0.0,
  droop = 0.0,
  wiggle = 0.08,
  flex0 = 0.0,
  flex1 = 0.7,
  ao0 = 0.85,
  ao1 = 0.95,
  rng,
}) {
  const fwd = v3Norm(dir);
  let side = v3Cross(fwd, [0, 1, 0]);
  if (Math.hypot(side[0], side[1], side[2]) < 1e-4) side = [1, 0, 0];
  else side = v3Norm(side);
  const up = v3Norm(v3Cross(side, fwd));

  const wPhase = rng() * Math.PI * 2;
  const wSign = rng() < 0.5 ? -1 : 1;
  const nodes = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const along = length * t;
    const arch = length * (lift * Math.sin(t * Math.PI) - droop * t * t);
    const lat = length * wiggle * wSign * Math.sin(t * Math.PI * 1.35 + wPhase) * t;
    const p = [
      start[0] + fwd[0] * along + up[0] * arch + side[0] * lat,
      start[1] + fwd[1] * along + up[1] * arch + side[1] * lat,
      start[2] + fwd[2] * along + up[2] * arch + side[2] * lat,
    ];
    const r = lerp(r0, r1, Math.pow(t, 0.80));
    nodes.push({
      p,
      r,
      flex: lerp(flex0, flex1, t * t),
      ao: lerp(ao0, ao1, t),
    });
  }
  return nodes;
}

function samplePolyline(nodes, t) {
  const n = nodes.length;
  const ft = clamp(t, 0, 1) * (n - 1);
  const i0 = Math.min(n - 2, Math.floor(ft));
  const f = ft - i0;
  const a = nodes[i0];
  const b = nodes[i0 + 1];
  const p = [
    lerp(a.p[0], b.p[0], f),
    lerp(a.p[1], b.p[1], f),
    lerp(a.p[2], b.p[2], f),
  ];
  const tan = v3Norm(v3Sub(b.p, a.p));
  return {
    p,
    tan,
    r: lerp(a.r, b.r, f),
    flex: lerp(a.flex || 0, b.flex || 0, f),
  };
}

// ---------------------------------------------------------------------------
// High-density 3-layer botanical bough-lobe foliage dresser (broadleaf trees)
// ---------------------------------------------------------------------------

/**
 * Dresses one organic bough-lobe cloud with 3 concentric layers of bent 3x3 spray cards:
 *   - Inner shadow-core cards (dark interior depth; prevents sky punching through the canopy)
 *   - Mid-volume branchlet cards (full 3D parallax & close-up density from every viewing angle)
 *   - Outer sunlit botanical shell (Fibonacci-distributed feathery leaf clusters, 100% kept in L1)
 */
function populateBroadleafLobe(fol, opts) {
  const {
    center,
    radii, // [rx, ry, rz]
    growthDir,
    cardCount,
    cardLenRange,
    cardWidRange,
    tiles,
    outerTiles,
    crownCenter,
    crownRadii,
    crownBottom,
    crownHeight,
    flexBase,
    tint,
    droopBase = 0.20,
    riseBase = 0.12,
    windBias = null,
    rng,
  } = opts;

  const [rx, ry, rz] = radii;
  const nInner = Math.max(4, Math.round(cardCount * 0.21));
  const nMid = Math.max(8, Math.round(cardCount * 0.35));
  const nOuter = Math.max(10, cardCount - nInner - nMid);

  const gDir = v3Norm(growthDir);

  // Per-clump (per-bough lobe) hue & value variation so each crown reads as distinct foliage clouds
  const lobeVal = 0.91 + rng() * 0.19;
  const lobeHue = (rng() - 0.5) * 0.14; // negative = cooler deep forest emerald, positive = muted warm olive
  const lobeTint = [
    tint[0] * lobeVal * (1.0 + lobeHue * 0.65),
    tint[1] * lobeVal * (1.0 + lobeHue * 0.18),
    tint[2] * lobeVal * (1.0 - lobeHue * 0.55),
  ];

  const emitCard = (shellIdx, totalInShell, layer) => {
    // Fibonacci sphere direction + organic jitter -> zero bald patches on any side of the lobe
    const yFib = 1.0 - (2.0 * (shellIdx + 0.5)) / totalInShell;
    const radXZ = Math.sqrt(Math.max(0.0, 1.0 - yFib * yFib));
    const phi = shellIdx * GOLDEN_ANGLE + (rng() - 0.5) * 0.55;
    const sx = Math.cos(phi) * radXZ;
    const sy = yFib;
    const sz = Math.sin(phi) * radXZ;

    let rFrac, lenMul, widMul, aoScale, l1Mode, tilePool;
    if (layer === 'inner') {
      rFrac = 0.14 + Math.pow(rng(), 0.72) * 0.42;
      lenMul = 1.12;
      widMul = 1.12;
      aoScale = 0.68 + rng() * 0.14;
      l1Mode = (shellIdx % 2 === 0) ? 'quad' : 'skip';
      tilePool = tiles;
    } else if (layer === 'mid') {
      rFrac = 0.48 + rng() * 0.36;
      lenMul = 1.02;
      widMul = 1.02;
      aoScale = 0.86 + rng() * 0.14;
      l1Mode = (shellIdx % 4 === 0) ? 'skip' : 'quad';
      tilePool = tiles;
    } else {
      // Outer sunlit shell — 100% preserved on L1 for identical silhouette across LODs
      rFrac = 0.76 + rng() * 0.28;
      lenMul = 0.90 + rng() * 0.14;
      widMul = 0.90 + rng() * 0.14;
      aoScale = 0.98 + rng() * 0.12;
      l1Mode = 'quad';
      tilePool = outerTiles;
    }

    // Center card anchor slightly inward so the arched branchlet fans outward across the lobe surface
    const px = center[0] + sx * rx * rFrac;
    const py = center[1] + sy * ry * rFrac;
    const pz = center[2] + sz * rz * rFrac;

    // Orient branchlet cards along outward growth direction blended with tangential spread
    // so horizontal, elevated, and close-up cameras always see lush leafy faces (never razor edges)
    const tangX = -sz;
    const tangZ = sx;
    const tangSign = (shellIdx % 2 === 0 ? 1 : -1) * (0.28 + rng() * 0.45);
    let d = [
      sx * 0.66 + gDir[0] * 0.26 + tangX * tangSign + (rng() - 0.5) * 0.32,
      sy * 0.48 + gDir[1] * 0.18 + 0.12 + (rng() - 0.5) * 0.42,
      sz * 0.66 + gDir[2] * 0.26 + tangZ * tangSign + (rng() - 0.5) * 0.32,
    ];
    if (windBias) d = v3Add(d, v3Scale(windBias, 0.45));
    d = v3Norm(d);

    const len = lerp(cardLenRange[0], cardLenRange[1], rng()) * lenMul;
    const wid = lerp(cardWidRange[0], cardWidRange[1], rng()) * widMul;

    // Anchor stem slightly back inside the lobe so branchlets grow naturally outward
    const origin = [
      px - d[0] * len * 0.36,
      py - d[1] * len * 0.36,
      pz - d[2] * len * 0.36,
    ];

    // Varied axial roll (incl. tilted vertical/diagonal cards) guarantees >=90% view-angle fill
    const roll = (shellIdx % 3 === 0 ? 0.0 : (shellIdx % 3 === 1 ? 0.72 : -0.72)) + (rng() - 0.5) * 0.85;
    const tileIndex = tilePool[Math.floor(rng() * tilePool.length)];

    // Subtle organic leaf cluster hue & brightness variation layered atop per-clump lobe tint
    const lj = 0.93 + rng() * 0.14;
    const warm = 0.97 + rng() * 0.06;
    const spTint = [lobeTint[0] * lj * warm, lobeTint[1] * lj, lobeTint[2] * lj * (1.02 - (warm - 0.97) * 0.5)];

    appendCurvedSprayCard(fol, {
      origin,
      dir: d,
      upHint: [0, 1, 0],
      length: len,
      width: wid,
      tileIndex,
      camber: 0.16 + rng() * 0.11,
      rise: riseBase + (rng() - 0.5) * 0.06,
      droop: droopBase + (rng() - 0.5) * 0.08,
      sweep: (rng() - 0.5) * 0.18,
      roll,
      crownCenter,
      crownRadii,
      crownBottom,
      crownHeight,
      lobeCenter: center,
      lobeRadii: radii,
      aoScale,
      flexBase: clamp(flexBase, 0.16, 0.72),
      flexTip: clamp(flexBase + 0.36 + rng() * 0.18, 0.38, 1.0),
      phase: rng() * Math.PI * 2,
      tint: spTint,
      l1Mode,
      flipU: rng() < 0.5,
    });
  };

  for (let i = 0; i < nInner; i++) emitCard(i, nInner, 'inner');
  for (let i = 0; i < nMid; i++) emitCard(i, nMid, 'mid');
  for (let i = 0; i < nOuter; i++) emitCard(i, nOuter, 'outer');
}

/**
 * Dresses fine tertiary wooden twigs with close-hugging curved branchlet cards so 4 m
 * close-up views show every leaf cluster sprouting organically off real barked twigs.
 */
function dressTwigTip(fol, opts) {
  const {
    origin,
    dir,
    count,
    cardLenRange,
    cardWidRange,
    tiles,
    crownCenter,
    crownRadii,
    crownBottom,
    crownHeight,
    lobeCenter,
    lobeRadii,
    flexBase,
    tint,
    droopBase,
    riseBase,
    rng,
  } = opts;

  const baseDir = v3Norm(dir);
  let side = v3Cross(baseDir, [0, 1, 0]);
  if (Math.hypot(side[0], side[1], side[2]) < 1e-4) side = [1, 0, 0];
  else side = v3Norm(side);
  const up = v3Norm(v3Cross(side, baseDir));

  for (let i = 0; i < count; i++) {
    const frac = count === 1 ? 0 : (i / (count - 1)) * 2 - 1;
    const azOff = frac * 0.85 + (rng() - 0.5) * 0.42;
    const pitchOff = (i % 2 === 0 ? 0.24 : -0.18) + (rng() - 0.5) * 0.34;
    const d = v3Norm([
      baseDir[0] * Math.cos(azOff) + side[0] * Math.sin(azOff) + up[0] * pitchOff,
      baseDir[1] * Math.cos(azOff) + side[1] * Math.sin(azOff) + up[1] * pitchOff + 0.08,
      baseDir[2] * Math.cos(azOff) + side[2] * Math.sin(azOff) + up[2] * pitchOff,
    ]);
    const len = lerp(cardLenRange[0], cardLenRange[1], rng()) * 0.88;
    const wid = lerp(cardWidRange[0], cardWidRange[1], rng()) * 0.88;
    const lj = 0.94 + rng() * 0.14;
    appendCurvedSprayCard(fol, {
      origin: [
        origin[0] - d[0] * len * 0.18,
        origin[1] - d[1] * len * 0.18,
        origin[2] - d[2] * len * 0.18,
      ],
      dir: d,
      upHint: [0, 1, 0],
      length: len,
      width: wid,
      tileIndex: tiles[Math.floor(rng() * tiles.length)],
      camber: 0.18 + rng() * 0.09,
      rise: riseBase,
      droop: droopBase,
      sweep: (rng() - 0.5) * 0.16,
      roll: (rng() - 0.5) * 1.1,
      crownCenter,
      crownRadii,
      crownBottom,
      crownHeight,
      lobeCenter,
      lobeRadii,
      aoScale: 0.96,
      flexBase: clamp(flexBase, 0.22, 0.78),
      flexTip: clamp(flexBase + 0.35, 0.45, 1.0),
      phase: rng() * Math.PI * 2,
      tint: [tint[0] * lj, tint[1] * lj, tint[2] * lj],
      l1Mode: i % 2 === 0 ? 'quad' : 'skip',
      flipU: rng() < 0.5,
    });
  }
}

/**
 * Mature 4-order broadleaf tree generator (trunk -> primary scaffold -> secondary forked boughs ->
 * tertiary twigs + 3-layer dense botanical bough-lobe clouds).
 * Produces ~28k-36k tris L0, ~5.2k-6.8k tris L1, and >=88% measured crown coverage.
 */
function buildBroadleafTree(cfg, variantIdx = 0) {
  const varSeed = cfg.seed + variantIdx * 7919;
  const rng = makeRng(varSeed);
  const wood = createMeshBuilder();
  const fol = createMeshBuilder();

  // Natural per-variant morphological variation (height/width/lean/azimuth)
  const hVar = variantIdx === 0 ? 1.0 : (0.94 + rng() * 0.12);
  const rVar = variantIdx === 0 ? 1.0 : (0.93 + rng() * 0.14);
  const H = cfg.height * hVar;
  const R = cfg.radius * rVar;
  const crownBottom = cfg.crownBottom * lerp(1.0, hVar, 0.65);
  const crownHeight = H - crownBottom;
  const leanX = (cfg.leanX || 0) + (variantIdx === 0 ? 0 : (rng() - 0.5) * 0.65);
  const leanZ = (cfg.leanZ || 0) + (variantIdx === 0 ? 0 : (rng() - 0.5) * 0.65);
  const crownCenter = [leanX * 0.65, crownBottom + crownHeight * 0.52, leanZ * 0.65];
  const crownRadii = [R, crownHeight * 0.54, R];
  const barkTint = cfg.barkTint || [1.0, 1.0, 1.0];
  const folTint = cfg.folTint || [1.0, 1.0, 1.0];
  const windBias = cfg.windBias || null;
  const outerTiles = cfg.outerTiles || cfg.tiles;

  const stems = cfg.stems || [{
    yaw: variantIdx * 1.37,
    tilt: cfg.trunkLean || 0,
    lenFrac: cfg.trunkTopFrac || 0.46,
    rBase: cfg.trunkRadius,
    boughCount: cfg.primaryCount,
  }];

  const primaryBoughs = [];
  const lobes = [];

  // Order 0: Fluted trunk(s) with buttressed root flare
  for (let si = 0; si < stems.length; si++) {
    const st = stems[si];
    const stemTopH = H * st.lenFrac;
    const stemSegs = cfg.trunkSegs || 14;
    const stemNodes = [];
    const sCos = Math.cos(st.yaw);
    const sSin = Math.sin(st.yaw);
    const bendPhase = rng() * Math.PI * 2;

    for (let i = 0; i <= stemSegs; i++) {
      const t = i / stemSegs;
      const y = lerp(-0.45, stemTopH, t);
      const leanDist = Math.pow(Math.max(0, t), 1.35) * stemTopH * Math.tan(st.tilt);
      const sinu = Math.sin(t * Math.PI * 1.45 + bendPhase) * cfg.trunkSinuosity * t;
      const x = sCos * leanDist + leanX * Math.pow(t, 1.5) + (-sSin) * sinu;
      const z = sSin * leanDist + leanZ * Math.pow(t, 1.5) + (sCos) * sinu;
      const rad = lerp(st.rBase, st.rBase * (cfg.trunkTipTap || 0.36), Math.pow(t, 0.74));
      stemNodes.push({
        p: [x, y, z],
        r: rad,
        flex: Math.pow(Math.max(0, t - 0.15), 1.8) * 0.28,
        ao: lerp(0.88, 1.0, t),
      });
    }

    appendWoodTube(wood, {
      nodes: stemNodes,
      sides: stems.length > 1 ? 8 : 12,
      uvScaleU: 1.8,
      uvScaleV: 0.45,
      fluteAmp: cfg.fluteAmp != null ? cfg.fluteAmp : 0.10,
      flutePhase: rng() * Math.PI * 2,
      rootFlare: si === 0 ? (cfg.rootFlare != null ? cfg.rootFlare : 0.58) : 0.36,
      rootButtresses: 6,
      tint: barkTint,
      phase: si * 1.7,
      includeInL1: true,
      capTip: false,
    });

    // Order 1: Heavy primary scaffold limbs radiating outward & upward
    const nPrim = st.boughCount;
    const azStart = rng() * Math.PI * 2;

    for (let b = 0; b < nPrim; b++) {
      const frac = nPrim === 1 ? 1.0 : b / (nPrim - 1);
      const tAttach = lerp(cfg.boughStartT, 0.98, frac);
      const att = samplePolyline(stemNodes, tAttach);

      let az = azStart + b * GOLDEN_ANGLE + (rng() - 0.5) * 0.36;
      if (stems.length > 1) {
        const spread = ((b / Math.max(1, nPrim - 1)) - 0.5) * 2.4 + (rng() - 0.5) * 0.38;
        az = st.yaw + spread;
      }

      const elev = lerp(cfg.boughElevLow, cfg.boughElevHigh, frac) + (rng() - 0.5) * 0.16;
      let bDir = [
        Math.cos(az) * Math.cos(elev),
        Math.sin(elev),
        Math.sin(az) * Math.cos(elev),
      ];
      if (windBias) bDir = v3Norm(v3Add(bDir, v3Scale(windBias, 0.72)));

      const asymReach = 0.80 + rng() * 0.34;
      const heightEnvelope = Math.sin(lerp(0.24, 0.84, frac) * Math.PI);
      const bLen = R * cfg.boughLenScale * (0.56 + 0.46 * heightEnvelope) * asymReach;
      const bR0 = Math.min(att.r * 0.72, st.rBase * lerp(0.46, 0.28, frac));
      const bR1 = Math.max(0.030, bR0 * 0.28);

      const bNodes = buildCurvedBranchNodes({
        start: att.p,
        dir: bDir,
        length: bLen,
        r0: bR0,
        r1: bR1,
        segs: 8,
        lift: cfg.boughLift + (rng() - 0.5) * 0.06,
        droop: cfg.boughDroop + (rng() - 0.5) * 0.05,
        wiggle: 0.10,
        flex0: att.flex,
        flex1: clamp(att.flex + 0.42, 0.20, 0.80),
        ao0: 0.74,
        ao1: 0.92,
        rng,
      });

      appendWoodTube(wood, {
        nodes: bNodes,
        sides: 8,
        uvScaleU: 1.1,
        uvScaleV: 0.52,
        fluteAmp: 0.04,
        flutePhase: rng() * 6.28,
        tint: barkTint,
        phase: rng() * 6.28,
        includeInL1: true,
        capTip: true,
      });

      primaryBoughs.push({ nodes: bNodes, frac, stemIdx: si, isLeader: false });
    }

    // Central ascending upper leader(s) crowning the canopy naturally
    if (cfg.addUpperLeader !== false) {
      const tip = stemNodes[stemNodes.length - 1];
      const leadLen = Math.max(2.4, (H - stemTopH) * (0.64 + rng() * 0.12));
      let lDir = [
        (rng() - 0.5) * 0.20 + (leanX / H) * 0.4,
        1.0,
        (rng() - 0.5) * 0.20 + (leanZ / H) * 0.4,
      ];
      if (windBias) lDir = v3Add(lDir, v3Scale(windBias, 0.40));
      const leadNodes = buildCurvedBranchNodes({
        start: tip.p,
        dir: lDir,
        length: leadLen,
        r0: tip.r * 0.84,
        r1: 0.028,
        segs: 8,
        lift: 0.04,
        droop: 0.02,
        wiggle: 0.09,
        flex0: tip.flex,
        flex1: 0.75,
        ao0: 0.82,
        ao1: 0.96,
        rng,
      });
      appendWoodTube(wood, {
        nodes: leadNodes,
        sides: 8,
        uvScaleU: 1.0,
        uvScaleV: 0.52,
        tint: barkTint,
        phase: rng() * 6.28,
        includeInL1: true,
        capTip: true,
      });
      primaryBoughs.push({ nodes: leadNodes, frac: 1.0, stemIdx: si, isLeader: true });
    }
  }

  // Order 2 (Secondary Forked Boughs) + Order 3 (Tertiary Woody Twigs) + Lobe Collection
  const lobeBaseR = R * (cfg.lobeRadiusScale || 0.36);

  for (let bi = 0; bi < primaryBoughs.length; bi++) {
    const pb = primaryBoughs[bi];
    const nSec = pb.isLeader ? (cfg.leaderSubCount || 4) : (cfg.subBoughsPerPrimary || 3);

    for (let s = 0; s < nSec; s++) {
      const tFork = lerp(0.32, 0.84, (s + 0.5) / nSec) + (rng() - 0.5) * 0.07;
      const fork = samplePolyline(pb.nodes, clamp(tFork, 0.28, 0.88));
      const sideSign = s % 2 === 0 ? -1 : 1;
      let perp = v3Cross(fork.tan, [0, 1, 0]);
      if (Math.hypot(perp[0], perp[1], perp[2]) < 1e-4) perp = [1, 0, 0];
      else perp = v3Norm(perp);

      const azSpread = pb.isLeader ? (s * GOLDEN_ANGLE + rng() * 0.4) : 0;
      let sDir;
      if (pb.isLeader) {
        const elev = lerp(0.30, 0.82, s / Math.max(1, nSec - 1)) + (rng() - 0.5) * 0.16;
        sDir = v3Norm([Math.cos(azSpread) * Math.cos(elev), Math.sin(elev), Math.sin(azSpread) * Math.cos(elev)]);
      } else {
        sDir = v3Norm([
          fork.tan[0] * 0.68 + perp[0] * sideSign * (0.56 + rng() * 0.30),
          fork.tan[1] * 0.62 + 0.22 + (rng() - 0.5) * 0.26,
          fork.tan[2] * 0.68 + perp[2] * sideSign * (0.56 + rng() * 0.30),
        ]);
      }
      if (windBias) sDir = v3Norm(v3Add(sDir, v3Scale(windBias, 0.42)));

      const sLen = R * cfg.subLenScale * (0.72 + rng() * 0.38);
      const sNodes = buildCurvedBranchNodes({
        start: fork.p,
        dir: sDir,
        length: sLen,
        r0: Math.max(0.028, fork.r * 0.70),
        r1: 0.016,
        segs: 5,
        lift: 0.09,
        droop: cfg.boughDroop * 0.75,
        wiggle: 0.10,
        flex0: fork.flex,
        flex1: clamp(fork.flex + 0.34, 0.28, 0.90),
        ao0: 0.76,
        ao1: 0.94,
        rng,
      });

      appendWoodTube(wood, {
        nodes: sNodes,
        sides: 6,
        uvScaleU: 0.9,
        uvScaleV: 0.60,
        tint: barkTint,
        phase: rng() * 6.28,
        includeInL1: s < 2, // Preserve main secondary boughs in L1
        capTip: true,
      });

      const secTip = samplePolyline(sNodes, 0.92);
      const lScale = (0.82 + rng() * 0.34) * (pb.isLeader ? 0.94 : 1.0);
      const lobeRad = [
        lobeBaseR * lScale * (cfg.lobeAspectXZ || 1.04),
        lobeBaseR * lScale * (cfg.lobeAspectY || 0.84),
        lobeBaseR * lScale * (cfg.lobeAspectXZ || 1.04),
      ];
      const lobePos = [
        secTip.p[0] + secTip.tan[0] * lobeRad[0] * 0.22,
        Math.max(crownBottom + lobeRad[1] * 0.55, secTip.p[1] + 0.18),
        secTip.p[2] + secTip.tan[2] * lobeRad[2] * 0.22,
      ];
      lobes.push({
        center: lobePos,
        radii: lobeRad,
        growthDir: secTip.tan,
        flexBase: secTip.flex,
        weight: 1.0,
      });

      // Order 3: Tertiary woody twigs branching into the foliage cloud (L0 close-up detail)
      const nTwigs = cfg.twigsPerSecondary || 2;
      for (let tw = 0; tw < nTwigs; tw++) {
        const tTw = lerp(0.45, 0.88, (tw + 0.5) / nTwigs);
        const twAtt = samplePolyline(sNodes, tTw);
        const twSign = tw % 2 === 0 ? 1 : -1;
        let twPerp = v3Cross(twAtt.tan, [0, 1, 0]);
        if (Math.hypot(twPerp[0], twPerp[1], twPerp[2]) < 1e-4) twPerp = [0, 0, 1];
        else twPerp = v3Norm(twPerp);

        const twDir = v3Norm([
          twAtt.tan[0] * 0.65 + twPerp[0] * twSign * (0.55 + rng() * 0.28),
          twAtt.tan[1] * 0.55 + 0.22 + (rng() - 0.5) * 0.30,
          twAtt.tan[2] * 0.65 + twPerp[2] * twSign * (0.55 + rng() * 0.28),
        ]);
        const twNodes = buildCurvedBranchNodes({
          start: twAtt.p,
          dir: twDir,
          length: sLen * (0.44 + rng() * 0.24),
          r0: Math.max(0.015, twAtt.r * 0.68),
          r1: 0.008,
          segs: 4,
          lift: 0.08,
          droop: 0.12,
          wiggle: 0.12,
          flex0: twAtt.flex,
          flex1: clamp(twAtt.flex + 0.25, 0.40, 0.96),
          ao0: 0.78,
          ao1: 0.95,
          rng,
        });
        appendWoodTube(wood, {
          nodes: twNodes,
          sides: 4,
          uvScaleU: 0.7,
          uvScaleV: 0.70,
          tint: barkTint,
          phase: rng() * 6.28,
          includeInL1: false,
          capTip: true,
        });

        const twTip = samplePolyline(twNodes, 0.92);
        dressTwigTip(fol, {
          origin: twTip.p,
          dir: twTip.tan,
          count: 4,
          cardLenRange: cfg.cardLen,
          cardWidRange: cfg.cardWid,
          tiles: outerTiles,
          crownCenter,
          crownRadii,
          crownBottom,
          crownHeight,
          lobeCenter: lobePos,
          lobeRadii: lobeRad,
          flexBase: twTip.flex,
          tint: folTint,
          droopBase: cfg.sprayDroop,
          riseBase: cfg.sprayRise,
          rng,
        });
      }
    }

    // Terminal outer bough-lobe right at the tip of every primary limb & leader
    const pTip = samplePolyline(pb.nodes, 0.94);
    const pScale = pb.isLeader ? 1.12 : (0.94 + rng() * 0.26);
    const pLobeRad = [
      lobeBaseR * pScale * (cfg.lobeAspectXZ || 1.05),
      lobeBaseR * pScale * (cfg.lobeAspectY || 0.86),
      lobeBaseR * pScale * (cfg.lobeAspectXZ || 1.05),
    ];
    lobes.push({
      center: [
        pTip.p[0] + pTip.tan[0] * pLobeRad[0] * 0.16,
        Math.max(crownBottom + pLobeRad[1] * 0.60, pTip.p[1] + 0.15),
        pTip.p[2] + pTip.tan[2] * pLobeRad[2] * 0.16,
      ],
      radii: pLobeRad,
      growthDir: pTip.tan,
      flexBase: pTip.flex,
      weight: pb.isLeader ? 1.35 : 1.12,
    });
  }

  // Interior heart-of-crown bridge lobes eliminate any hollow gaps through the center of the tree
  const nCoreLobes = cfg.coreLobes || 3;
  for (let c = 0; c < nCoreLobes; c++) {
    const cf = nCoreLobes === 1 ? 0.5 : c / (nCoreLobes - 1);
    const cy = lerp(crownBottom + crownHeight * 0.34, crownBottom + crownHeight * 0.76, cf);
    const cRad = [R * 0.48, crownHeight * 0.26, R * 0.48];
    lobes.push({
      center: [
        crownCenter[0] + (rng() - 0.5) * R * 0.28,
        cy,
        crownCenter[2] + (rng() - 0.5) * R * 0.28,
      ],
      radii: cRad,
      growthDir: [0, 1, 0],
      flexBase: 0.36,
      weight: 0.92,
    });
  }

  // Distribute target spray-card budget proportionally across all organic bough-lobes
  const targetCards = cfg.targetCards || 3100;
  let weightSum = 0;
  for (let i = 0; i < lobes.length; i++) weightSum += lobes[i].weight;

  for (let i = 0; i < lobes.length; i++) {
    const lb = lobes[i];
    const cardCount = Math.max(24, Math.round((targetCards * lb.weight) / weightSum));
    populateBroadleafLobe(fol, {
      center: lb.center,
      radii: lb.radii,
      growthDir: lb.growthDir,
      cardCount,
      cardLenRange: cfg.cardLen,
      cardWidRange: cfg.cardWid,
      tiles: cfg.tiles,
      outerTiles,
      crownCenter,
      crownRadii,
      crownBottom,
      crownHeight,
      flexBase: lb.flexBase,
      tint: folTint,
      droopBase: cfg.sprayDroop,
      riseBase: cfg.sprayRise,
      windBias,
      rng,
    });
  }

  return { wood, fol };
}

// ---------------------------------------------------------------------------
// Conifer 1: Mature Dense European Spruce (21.4 m tall, lush from ~1.9 m to tip)
// ---------------------------------------------------------------------------

function buildSpruceTree(seed, variantIdx = 0) {
  const rng = makeRng(seed + variantIdx * 7919);
  const wood = createMeshBuilder();
  const fol = createMeshBuilder();

  const hVar = variantIdx === 0 ? 1.0 : (0.94 + rng() * 0.13);
  const rVar = variantIdx === 0 ? 1.0 : (0.93 + rng() * 0.14);
  const H = 21.4 * hVar;
  const baseR = 4.6 * rVar;
  const crownBottom = 1.85;
  const crownHeight = H - crownBottom;
  const crownCenter = [0, crownBottom + crownHeight * 0.40, 0];
  const crownRadii = [baseR * 0.95, crownHeight * 0.52, baseR * 0.95];
  const barkTint = [0.94, 0.88, 0.82];
  const folTint = [0.94, 1.02, 0.94];

  // Mature straight fluted trunk with buttressed root flare ascending cleanly to spire apex
  const trunkSegs = 16;
  const trunkNodes = [];
  const swayX = (rng() - 0.5) * 0.36;
  const swayZ = (rng() - 0.5) * 0.36;
  for (let i = 0; i <= trunkSegs; i++) {
    const t = i / trunkSegs;
    const y = lerp(-0.45, H - 0.30, t);
    const x = swayX * Math.sin(t * Math.PI * 1.1) * t;
    const z = swayZ * Math.sin(t * Math.PI * 0.9) * t;
    const r = lerp(0.48, 0.025, Math.pow(t, 0.84));
    trunkNodes.push({
      p: [x, y, z],
      r,
      flex: Math.pow(t, 2.0) * 0.42,
      ao: lerp(0.86, 0.99, t),
    });
  }
  appendWoodTube(wood, {
    nodes: trunkNodes,
    sides: 12,
    uvScaleU: 1.5,
    uvScaleV: 0.44,
    fluteAmp: 0.08,
    flutePhase: rng() * 6.28,
    rootFlare: 0.54,
    rootButtresses: 6,
    tint: barkTint,
    phase: 0.5,
    includeInL1: true,
    capTip: true,
  });

  // 24 tightly stacked irregular whorls of drooping J-curved boughs (dense from 1.9 m to tip!)
  const nWhorls = 24;
  const tiles = [8, 9, 11];
  for (let w = 0; w < nWhorls; w++) {
    const wf = w / (nWhorls - 1); // 0 = bottom skirt .. 1 = near apex
    const yWhorl = lerp(1.95, H - 1.65, Math.pow(wf, 0.95));
    const tTrunk = clamp((yWhorl + 0.45) / (H + 0.15), 0.07, 0.96);
    const att = samplePolyline(trunkNodes, tTrunk);

    // Classic ragged mature spruce silhouette: wide lush skirt tapering unevenly to a feathered spire
    const skirtFactor = wf < 0.08 ? lerp(0.86, 1.0, wf / 0.08) : 1.0;
    const reachEnv = Math.pow(1.0 - wf * 0.88, 0.84) * skirtFactor;
    const nBoughs = wf < 0.45 ? 7 : (wf < 0.78 ? 6 : 5);
    const azOff = w * 1.32 + rng() * 0.45;

    for (let b = 0; b < nBoughs; b++) {
      const az = azOff + (b / nBoughs) * Math.PI * 2 + (rng() - 0.5) * 0.36;
      const asym = 0.88 + rng() * 0.24;
      const bLen = Math.max(0.65, baseR * reachEnv * asym);
      // Lower boughs sweep gently down then turn up at tips; upper boughs angle slightly up
      const pitch0 = lerp(-0.28, 0.28, wf) + (rng() - 0.5) * 0.10;
      const bDir = [
        Math.cos(az) * Math.cos(pitch0),
        Math.sin(pitch0),
        Math.sin(az) * Math.cos(pitch0),
      ];

      const bSegs = 4;
      const bNodes = [];
      for (let k = 0; k <= bSegs; k++) {
        const tk = k / bSegs;
        const sag = -bLen * lerp(0.22, 0.04, wf) * Math.sin(tk * Math.PI * 0.82)
                    + bLen * 0.11 * Math.pow(tk, 2.5);
        bNodes.push({
          p: [
            att.p[0] + bDir[0] * bLen * tk,
            att.p[1] + bDir[1] * bLen * tk + sag,
            att.p[2] + bDir[2] * bLen * tk,
          ],
          r: lerp(Math.max(0.036, att.r * 0.38), 0.012, tk),
          flex: clamp(att.flex + tk * 0.40, 0.14, 0.92),
          ao: lerp(0.62, 0.90, tk),
        });
      }

      appendWoodTube(wood, {
        nodes: bNodes,
        sides: 4,
        uvScaleU: 0.7,
        uvScaleV: 0.65,
        tint: barkTint,
        phase: rng() * 6.28,
        includeInL1: wf < 0.70 && (w % 2 === 0) && (b % 2 === 0),
        capTip: true,
      });

      const bTipPos = bNodes[bNodes.length - 1].p;
      const lobeCenter = [
        lerp(att.p[0], bTipPos[0], 0.65),
        lerp(att.p[1], bTipPos[1], 0.65) + 0.10,
        lerp(att.p[2], bTipPos[2], 0.65),
      ];
      const lobeRadii = [Math.max(0.6, bLen * 0.55), Math.max(0.5, bLen * 0.34), Math.max(0.6, bLen * 0.55)];

      // Per-bough clump hue & value variation (subtle alpine blue-spruce vs rich forest emerald)
      const bVal = 0.90 + rng() * 0.20;
      const bCool = (rng() - 0.5) * 0.14;
      const bTint = [
        folTint[0] * bVal * (1.0 + bCool * 0.50),
        folTint[1] * bVal * (1.0 + bCool * 0.14),
        folTint[2] * bVal * (1.0 - bCool * 0.60),
      ];

      // Dress the entire bough from inner collar to outer tip with thick overlapping needle curtains
      const nStations = bLen > 2.8 ? 6 : (bLen > 1.7 ? 5 : (bLen > 1.0 ? 4 : 3));
      for (let st = 0; st < nStations; st++) {
        const stFrac = nStations === 1 ? 0.6 : st / (nStations - 1);
        const tSt = lerp(0.16, 0.90, stFrac);
        const sp = samplePolyline(bNodes, tSt);
        let side = v3Cross(sp.tan, [0, 1, 0]);
        if (Math.hypot(side[0], side[1], side[2]) < 1e-4) side = [1, 0, 0];
        else side = v3Norm(side);

        const isOuterHalf = stFrac >= 0.36;
        // Left & right lateral hanging needle fans + upper ridge shoot + lower curtain shoot
        const subModes = stFrac < 0.35 ? [-1, 1, 0] : [-1, 1, 0, 2];
        for (let mi = 0; mi < subModes.length; mi++) {
          const mode = subModes[mi];
          let sDir;
          let roll;
          let droopVal;
          let yOff = 0.04;
          if (mode === -1 || mode === 1) {
            // Lateral feathered hanging curtains fanning out from both sides of the bough
            sDir = v3Norm([
              sp.tan[0] * 0.62 + side[0] * mode * (0.68 + rng() * 0.26),
              sp.tan[1] * 0.42 - lerp(0.32, 0.06, wf) + (rng() - 0.5) * 0.16,
              sp.tan[2] * 0.62 + side[2] * mode * (0.68 + rng() * 0.26),
            ]);
            roll = mode * (0.42 + rng() * 0.45);
            droopVal = lerp(0.34, 0.16, wf) + rng() * 0.08;
          } else if (mode === 0) {
            // Upper ridge foliage pad (fills top surface & gives full volume from elevated views)
            sDir = v3Norm([
              sp.tan[0] * 0.85 + side[0] * (rng() - 0.5) * 0.45,
              sp.tan[1] * 0.55 + 0.18 + rng() * 0.18,
              sp.tan[2] * 0.85 + side[2] * (rng() - 0.5) * 0.45,
            ]);
            roll = (rng() - 0.5) * 0.45;
            droopVal = lerp(0.24, 0.12, wf);
            yOff = 0.12;
          } else {
            // Hanging under-curtain (gives heavy layered Alpine spruce boughs with zero see-through!)
            sDir = v3Norm([
              sp.tan[0] * 0.58 + side[0] * (rng() - 0.5) * 0.72,
              -0.46 - rng() * 0.22,
              sp.tan[2] * 0.58 + side[2] * (rng() - 0.5) * 0.72,
            ]);
            roll = (rng() - 0.5) * 0.85;
            droopVal = 0.28 + rng() * 0.10;
            yOff = -0.06;
          }

          const sLen = clamp(bLen * lerp(0.46, 0.38, stFrac) + 0.56 + rng() * 0.24, 0.78, 1.82);
          const sWid = sLen * (0.86 + rng() * 0.22);
          const innerShade = lerp(0.68, 1.02, stFrac) * (mode === 2 ? 0.84 : 1.0);
          const keepL1 = isOuterHalf || mode === 0 || (st % 2 === 0 && (mode === -1 || mode === 1));

          const lj = 0.92 + rng() * 0.15;
          appendCurvedSprayCard(fol, {
            origin: [
              sp.p[0] - sDir[0] * sLen * 0.18 + (rng() - 0.5) * 0.10,
              sp.p[1] + yOff + (rng() - 0.5) * 0.08,
              sp.p[2] - sDir[2] * sLen * 0.18 + (rng() - 0.5) * 0.10,
            ],
            dir: sDir,
            upHint: [0, 1, 0],
            length: sLen,
            width: sWid,
            tileIndex: tiles[Math.floor(rng() * tiles.length)],
            camber: 0.22 + rng() * 0.08,
            rise: 0.08,
            droop: droopVal,
            sweep: (mode === -1 || mode === 1 ? mode : 0) * (0.08 + rng() * 0.08),
            roll,
            crownCenter,
            crownRadii,
            crownBottom,
            crownHeight,
            lobeCenter,
            lobeRadii,
            aoScale: innerShade,
            flexBase: sp.flex,
            flexTip: clamp(sp.flex + 0.32, 0.24, 0.98),
            phase: rng() * 6.28,
            tint: [bTint[0] * lj, bTint[1] * lj, bTint[2] * lj],
            l1Mode: keepL1 ? 'quad' : 'skip',
            flipU: mode < 0 || rng() < 0.5,
          });
        }
      }

      // 3 fanned upturned outer bough-tip plumes (crisp sunlit spruce bough tips)
      const tip = samplePolyline(bNodes, 0.96);
      let tipSide = v3Cross(tip.tan, [0, 1, 0]);
      if (Math.hypot(tipSide[0], tipSide[1], tipSide[2]) < 1e-4) tipSide = [1, 0, 0];
      else tipSide = v3Norm(tipSide);

      for (let ti = -1; ti <= 1; ti++) {
        const tipDir = v3Norm([
          tip.tan[0] + tipSide[0] * ti * 0.44,
          tip.tan[1] + 0.22 + (ti === 0 ? 0.10 : 0.0),
          tip.tan[2] + tipSide[2] * ti * 0.44,
        ]);
        const tipLen = clamp(bLen * 0.36 + 0.56, 0.72, 1.50);
        appendCurvedSprayCard(fol, {
          origin: [tip.p[0] - tipDir[0] * 0.20, tip.p[1], tip.p[2] - tipDir[2] * 0.20],
          dir: tipDir,
          upHint: [0, 1, 0],
          length: tipLen,
          width: tipLen * 0.84,
          tileIndex: ti === 0 ? 11 : tiles[Math.floor(rng() * tiles.length)],
          camber: 0.22,
          rise: 0.11,
          droop: 0.20,
          sweep: ti * 0.08,
          roll: ti * 0.35 + (rng() - 0.5) * 0.30,
          crownCenter,
          crownRadii,
          crownBottom,
          crownHeight,
          lobeCenter,
          lobeRadii,
          aoScale: 1.04,
          flexBase: tip.flex,
          flexTip: clamp(tip.flex + 0.34, 0.38, 1.0),
          phase: rng() * 6.28,
          tint: [bTint[0] * 1.04, bTint[1] * 1.06, bTint[2]],
          l1Mode: 'quad',
          flipU: ti < 0,
        });
      }
    }
  }

  // Dense feathered upper spire leader shoots (top 2.4 m right up to the pointed spruce apex!)
  for (let i = 0; i < 64; i++) {
    const tf = i / 63;
    const y = lerp(H - 2.6, H - 0.15, tf);
    const az = i * GOLDEN_ANGLE + rng() * 0.35;
    const elev = lerp(0.18, 1.24, Math.pow(tf, 0.85));
    const d = v3Norm([Math.cos(az) * Math.cos(elev), Math.sin(elev), Math.sin(az) * Math.cos(elev)]);
    const sLen = lerp(1.18, 0.52, tf);
    appendCurvedSprayCard(fol, {
      origin: [swayX * 0.35, y, swayZ * 0.35],
      dir: d,
      upHint: [0, 1, 0],
      length: sLen,
      width: sLen * 0.76,
      tileIndex: tiles[i % tiles.length],
      camber: 0.22,
      rise: 0.10,
      droop: lerp(0.22, 0.08, tf),
      roll: (rng() - 0.5) * 0.65,
      crownCenter,
      crownRadii,
      crownBottom,
      crownHeight,
      aoScale: 1.02,
      flexBase: 0.55,
      flexTip: 1.0,
      phase: rng() * 6.28,
      tint: [0.98, 1.06, 0.96],
      l1Mode: i % 2 === 0 ? 'quad' : 'skip',
      flipU: i % 2 === 1,
    });
  }

  return { wood, fol };
}

// ---------------------------------------------------------------------------
// Conifer 2: Mature Dense Alpine / Scots Pine (18.4 m, dense layered pine needle pads)
// ---------------------------------------------------------------------------

function buildPineTree(seed, variantIdx = 0) {
  const rng = makeRng(seed + variantIdx * 7919);
  const wood = createMeshBuilder();
  const fol = createMeshBuilder();

  const hVar = variantIdx === 0 ? 1.0 : (0.94 + rng() * 0.12);
  const rVar = variantIdx === 0 ? 1.0 : (0.93 + rng() * 0.14);
  const H = 18.4 * hVar;
  const R = 5.1 * rVar;
  const crownBottom = 2.6;
  const crownHeight = H - crownBottom;
  const crownCenter = [0.2, crownBottom + crownHeight * 0.54, 0.1];
  const crownRadii = [R, crownHeight * 0.52, R];
  const barkTint = [1.04, 0.88, 0.78]; // grounded fissured pine bark
  const folTint = [0.92, 1.00, 0.90];

  // Mature curved pine trunk with root flare
  const trunkSegs = 14;
  const trunkNodes = [];
  for (let i = 0; i <= trunkSegs; i++) {
    const t = i / trunkSegs;
    const y = lerp(-0.45, H * 0.86, t);
    const x = Math.sin(t * Math.PI * 1.15) * 0.42 + t * 0.25;
    const z = Math.cos(t * Math.PI * 0.85) * 0.20 - 0.20;
    const r = lerp(0.46, 0.08, Math.pow(t, 0.80));
    trunkNodes.push({
      p: [x, y, z],
      r,
      flex: Math.pow(Math.max(0, t - 0.18), 1.8) * 0.36,
      ao: lerp(0.80, 0.96, t),
    });
  }
  appendWoodTube(wood, {
    nodes: trunkNodes,
    sides: 12,
    uvScaleU: 1.5,
    uvScaleV: 0.46,
    fluteAmp: 0.08,
    flutePhase: rng() * 6.28,
    rootFlare: 0.50,
    rootButtresses: 6,
    tint: barkTint,
    phase: 0.9,
    includeInL1: true,
    capTip: false,
  });

  // 14 tiers of gnarled horizontal/ascending pine boughs from y=2.8m to apex carrying lush pine needle pads
  const nBoughs = 18;
  const tiles = [10, 10, 11, 9];
  const lobes = [];
  const azBase = rng() * Math.PI * 2;
  for (let b = 0; b < nBoughs; b++) {
    const frac = b / (nBoughs - 1);
    const tAtt = lerp(0.22, 0.99, frac);
    const att = samplePolyline(trunkNodes, tAtt);
    const az = azBase + b * GOLDEN_ANGLE + (rng() - 0.5) * 0.34;
    const elev = lerp(-0.08, 0.52, frac) + (rng() - 0.5) * 0.14;
    const bDir = [Math.cos(az) * Math.cos(elev), Math.sin(elev), Math.sin(az) * Math.cos(elev)];
    const env = Math.sin(lerp(0.22, 0.82, frac) * Math.PI);
    const bLen = R * (0.48 + 0.56 * env) * (0.80 + rng() * 0.36);

    const bNodes = buildCurvedBranchNodes({
      start: att.p,
      dir: bDir,
      length: bLen,
      r0: Math.min(att.r * 0.65, lerp(0.18, 0.08, frac)),
      r1: 0.022,
      segs: 6,
      lift: 0.12,
      droop: 0.15,
      wiggle: 0.13,
      flex0: att.flex,
      flex1: clamp(att.flex + 0.42, 0.25, 0.86),
      ao0: 0.78,
      ao1: 0.95,
      rng,
    });
    appendWoodTube(wood, {
      nodes: bNodes,
      sides: 6,
      uvScaleU: 1.0,
      uvScaleV: 0.55,
      tint: barkTint,
      phase: rng() * 6.28,
      includeInL1: b % 2 === 0,
      capTip: true,
    });

    for (let s = 0; s < 2; s++) {
      const fk = samplePolyline(bNodes, s === 0 ? 0.50 : 0.80);
      const sgn = s === 0 ? -1 : 1;
      let perp = v3Cross(fk.tan, [0, 1, 0]);
      if (Math.hypot(perp[0], perp[1], perp[2]) < 1e-4) perp = [1, 0, 0];
      else perp = v3Norm(perp);
      const sDir = v3Norm([
        fk.tan[0] * 0.62 + perp[0] * sgn * 0.68,
        0.18 + rng() * 0.22,
        fk.tan[2] * 0.62 + perp[2] * sgn * 0.68,
      ]);
      const sNodes = buildCurvedBranchNodes({
        start: fk.p,
        dir: sDir,
        length: bLen * (0.42 + rng() * 0.18),
        r0: fk.r * 0.68,
        r1: 0.014,
        segs: 4,
        lift: 0.14,
        droop: 0.08,
        wiggle: 0.11,
        flex0: fk.flex,
        flex1: clamp(fk.flex + 0.30, 0.35, 0.92),
        rng,
      });
      appendWoodTube(wood, { nodes: sNodes, sides: 4, tint: barkTint, includeInL1: false, capTip: true });
      const st = samplePolyline(sNodes, 0.92);
      lobes.push({
        center: [st.p[0], st.p[1] + 0.18, st.p[2]],
        radii: [1.55 + rng() * 0.45, 0.88 + rng() * 0.28, 1.55 + rng() * 0.45],
        growthDir: st.tan,
        flexBase: st.flex,
        weight: 0.9,
      });
    }

    const pTip = samplePolyline(bNodes, 0.94);
    lobes.push({
      center: [pTip.p[0], pTip.p[1] + 0.20, pTip.p[2]],
      radii: [1.75 + rng() * 0.45, 0.96 + rng() * 0.30, 1.75 + rng() * 0.45],
      growthDir: pTip.tan,
      flexBase: pTip.flex,
      weight: 1.1,
    });
  }

  // Crowning pine umbrella apex pad
  const apex = trunkNodes[trunkNodes.length - 1];
  lobes.push({
    center: [apex.p[0], H - 1.25, apex.p[2]],
    radii: [R * 0.56, 1.35, R * 0.56],
    growthDir: [0, 1, 0],
    flexBase: 0.78,
    weight: 1.5,
  });

  let wSum = 0;
  for (let i = 0; i < lobes.length; i++) wSum += lobes[i].weight;
  const targetCards = 3200;
  for (let i = 0; i < lobes.length; i++) {
    const lb = lobes[i];
    populateBroadleafLobe(fol, {
      center: lb.center,
      radii: lb.radii,
      growthDir: lb.growthDir,
      cardCount: Math.max(24, Math.round((targetCards * lb.weight) / wSum)),
      cardLenRange: [0.95, 1.50],
      cardWidRange: [0.80, 1.25],
      tiles,
      outerTiles: [10, 11, 9],
      crownCenter,
      crownRadii,
      crownBottom,
      crownHeight,
      flexBase: lb.flexBase,
      tint: folTint,
      droopBase: 0.16,
      riseBase: 0.14,
      rng,
    });
  }

  return { wood, fol };
}

// ---------------------------------------------------------------------------
// Shrubs & Structured Clipped Hedge (3 distinct dense understory forms)
// ---------------------------------------------------------------------------

function buildShrubWoodland(seed, variantIdx = 0) {
  const rng = makeRng(seed + variantIdx * 7919);
  const wood = createMeshBuilder();
  const fol = createMeshBuilder();
  const H = 1.95;
  const R = 1.85;
  const crownCenter = [0, H * 0.52, 0];
  const crownRadii = [R, H * 0.55, R];
  const tiles = [12, 13, 15, 2];

  const nStems = 8;
  for (let s = 0; s < nStems; s++) {
    const az = (s / nStems) * Math.PI * 2 + (rng() - 0.5) * 0.45;
    const elev = 0.46 + rng() * 0.54;
    const d = [Math.cos(az) * Math.cos(elev), Math.sin(elev), Math.sin(az) * Math.cos(elev)];
    const sLen = 1.10 + rng() * 0.55;
    const sNodes = buildCurvedBranchNodes({
      start: [(rng() - 0.5) * 0.16, -0.15, (rng() - 0.5) * 0.16],
      dir: d,
      length: sLen,
      r0: 0.045,
      r1: 0.010,
      segs: 4,
      lift: 0.12,
      droop: 0.24,
      wiggle: 0.12,
      flex0: 0.02,
      flex1: 0.42,
      rng,
    });
    appendWoodTube(wood, {
      nodes: sNodes,
      sides: 4,
      tint: [0.88, 0.85, 0.80],
      includeInL1: s % 2 === 0,
      capTip: true,
    });
    const sp = samplePolyline(sNodes, 0.86);
    populateBroadleafLobe(fol, {
      center: sp.p,
      radii: [0.76, 0.62, 0.76],
      growthDir: sp.tan,
      cardCount: 38,
      cardLenRange: [0.56, 0.88],
      cardWidRange: [0.48, 0.76],
      tiles,
      outerTiles: tiles,
      crownCenter,
      crownRadii,
      crownBottom: 0.05,
      crownHeight: H,
      flexBase: sp.flex,
      tint: [0.98, 1.02, 0.94],
      droopBase: 0.22,
      riseBase: 0.12,
      rng,
    });
  }
  return { wood, fol };
}

function buildShrubLowScrub(seed, variantIdx = 0) {
  const rng = makeRng(seed + variantIdx * 7919);
  const wood = createMeshBuilder();
  const fol = createMeshBuilder();
  const H = 1.15;
  const R = 1.65;
  const crownCenter = [0, H * 0.48, 0];
  const crownRadii = [R, H * 0.58, R];
  const tiles = [13, 12, 15, 5];

  const nStems = 7;
  for (let s = 0; s < nStems; s++) {
    const az = (s / nStems) * Math.PI * 2 + (rng() - 0.5) * 0.50;
    const elev = 0.24 + rng() * 0.42;
    const d = [Math.cos(az) * Math.cos(elev), Math.sin(elev), Math.sin(az) * Math.cos(elev)];
    const sLen = 0.90 + rng() * 0.48;
    const sNodes = buildCurvedBranchNodes({
      start: [(rng() - 0.5) * 0.18, -0.14, (rng() - 0.5) * 0.18],
      dir: d,
      length: sLen,
      r0: 0.035,
      r1: 0.008,
      segs: 4,
      lift: 0.10,
      droop: 0.26,
      wiggle: 0.14,
      flex0: 0.02,
      flex1: 0.35,
      rng,
    });
    appendWoodTube(wood, {
      nodes: sNodes,
      sides: 4,
      tint: [0.86, 0.82, 0.74],
      includeInL1: s % 2 === 0,
      capTip: true,
    });
    const sp = samplePolyline(sNodes, 0.85);
    populateBroadleafLobe(fol, {
      center: sp.p,
      radii: [0.68, 0.44, 0.68],
      growthDir: sp.tan,
      cardCount: 30,
      cardLenRange: [0.48, 0.78],
      cardWidRange: [0.42, 0.68],
      tiles,
      outerTiles: tiles,
      crownCenter,
      crownRadii,
      crownBottom: 0.02,
      crownHeight: H,
      flexBase: sp.flex,
      tint: [0.96, 0.98, 0.88],
      droopBase: 0.20,
      riseBase: 0.12,
      rng,
    });
  }
  return { wood, fol };
}

/**
 * Structured modular clipped hedge segment (~2.15 m x 0.96 m x 1.36 m), compatible with the
 * solid hedge collider box ([1.0, 0.66, 0.44]). Built from woody interior stems + densely
 * layered curved boxwood/privet cards so edges read as crisp real leaves.
 */
function buildShrubHedge(seed, variantIdx = 0) {
  const rng = makeRng(seed + variantIdx * 7919);
  const wood = createMeshBuilder();
  const fol = createMeshBuilder();

  const halfX = 1.02;
  const halfZ = 0.44;
  const H = 1.34;
  const crownCenter = [0, H * 0.52, 0];
  const crownRadii = [halfX * 1.15, H * 0.56, halfZ * 1.25];
  const tiles = [14, 14, 14, 12];

  for (let i = 0; i < 5; i++) {
    const sx = lerp(-halfX * 0.76, halfX * 0.76, i / 4);
    const sNodes = buildCurvedBranchNodes({
      start: [sx, -0.15, (rng() - 0.5) * 0.14],
      dir: [(rng() - 0.5) * 0.16, 1.0, (rng() - 0.5) * 0.16],
      length: H * 0.86,
      r0: 0.036,
      r1: 0.012,
      segs: 4,
      lift: 0.04,
      droop: 0.04,
      wiggle: 0.08,
      flex0: 0.0,
      flex1: 0.18,
      rng,
    });
    appendWoodTube(wood, {
      nodes: sNodes,
      sides: 4,
      tint: [0.76, 0.72, 0.66],
      includeInL1: i % 2 === 0,
      capTip: true,
    });
  }

  const placeHedgeCard = (origin, dir, len, wid, roll, l1Mode) => {
    const lj = 0.92 + rng() * 0.16;
    appendCurvedSprayCard(fol, {
      origin,
      dir: v3Norm(dir),
      upHint: [0, 1, 0],
      length: len,
      width: wid,
      tileIndex: tiles[Math.floor(rng() * tiles.length)],
      camber: 0.18 + rng() * 0.08,
      rise: 0.09,
      droop: 0.14 + rng() * 0.06,
      sweep: (rng() - 0.5) * 0.10,
      roll,
      crownCenter,
      crownRadii,
      crownBottom: 0.04,
      crownHeight: H,
      flexBase: 0.04,
      flexTip: 0.18,
      phase: rng() * 6.28,
      tint: [0.94 * lj, 1.00 * lj, 0.90 * lj],
      l1Mode,
      flipU: rng() < 0.5,
    });
  };

  for (const sideZ of [-1, 1]) {
    for (let r = 0; r < 3; r++) {
      const y = lerp(0.12, 0.86, r / 2);
      for (let c = 0; c < 7; c++) {
        const x = lerp(-halfX * 0.90, halfX * 0.90, c / 6) + (rng() - 0.5) * 0.08;
        const z = sideZ * (halfZ * 0.56 + rng() * 0.08);
        placeHedgeCard([x, y, z], [(rng() - 0.5) * 0.34, 0.72 + rng() * 0.22, sideZ * (0.50 + rng() * 0.22)], 0.58 + rng() * 0.14, 0.54 + rng() * 0.12, (rng() - 0.5) * 0.55, (c % 2 === 1 && r === 1) ? 'skip' : 'quad');
      }
    }
  }
  for (let c = 0; c < 7; c++) {
    const x = lerp(-halfX * 0.86, halfX * 0.86, c / 6) + (rng() - 0.5) * 0.07;
    for (const sgn of [-1, 1]) {
      placeHedgeCard([x, H * 0.80, -sgn * 0.08], [(rng() - 0.5) * 0.36, 0.44 + rng() * 0.18, sgn * (0.74 + rng() * 0.20)], 0.58 + rng() * 0.12, 0.54 + rng() * 0.12, (rng() - 0.5) * 0.35, 'quad');
    }
  }
  for (const endX of [-1, 1]) {
    for (let r = 0; r < 3; r++) {
      const y = lerp(0.16, 0.88, r / 2);
      placeHedgeCard([endX * (halfX * 0.66), y, (rng() - 0.5) * 0.16], [endX * 0.68, 0.64, (rng() - 0.5) * 0.32], 0.58, 0.54, (rng() - 0.5) * 0.45, 'quad');
    }
  }

  return { wood, fol };
}

// Keep unused import lint-clean while preserving appendSprayPatch export availability
void appendSprayPatch;

// ---------------------------------------------------------------------------
// The 11-species unified procedural flora catalog
// ---------------------------------------------------------------------------

export const FLORA_FAMILY_SPECS = [
  // 1. Broadleaf: Large Spreading (mature grand European oak / parkland plane)
  {
    id: 'tree_broad_spreading',
    label: 'Broadleaf 1 — Large Spreading Oak',
    category: 'tree',
    barkKind: 'broadleaf',
    height: 17.0,
    radius: 5.8,
    trunkRadius: 0.56,
    canopyBaseY: 3.9,
    build(variantIdx = 0) {
      return buildBroadleafTree({
        seed: 1101,
        height: 17.0,
        radius: 5.8,
        trunkRadius: 0.56,
        crownBottom: 3.9,
        trunkTopFrac: 0.44,
        trunkTipTap: 0.44,
        trunkSinuosity: 0.24,
        rootFlare: 0.60,
        leanX: 0.28,
        leanZ: -0.16,
        fluteAmp: 0.11,
        primaryCount: 8,
        boughStartT: 0.50,
        boughElevLow: 0.24,
        boughElevHigh: 0.78,
        boughLenScale: 0.70,
        boughLift: 0.14,
        boughDroop: 0.14,
        subBoughsPerPrimary: 3,
        leaderSubCount: 4,
        subLenScale: 0.36,
        twigsPerSecondary: 2,
        lobeRadiusScale: 0.35,
        lobeAspectXZ: 1.06,
        lobeAspectY: 0.84,
        coreLobes: 4,
        targetCards: 3350,
        cardLen: [1.02, 1.54],
        cardWid: [0.88, 1.32],
        sprayDroop: 0.20,
        sprayRise: 0.13,
        tiles: [0, 4, 1, 7],
        outerTiles: [0, 3, 4, 1],
        barkTint: [0.95, 0.92, 0.88],
        folTint: [1.00, 1.03, 0.96],
      }, variantIdx);
    },
  },

  // 2. Broadleaf: Tall Upright (mature stately European beech / elm / ash)
  {
    id: 'tree_broad_tall',
    label: 'Broadleaf 2 — Tall Upright Beech',
    category: 'tree',
    barkKind: 'broadleaf',
    height: 20.4,
    radius: 4.7,
    trunkRadius: 0.49,
    canopyBaseY: 4.5,
    build(variantIdx = 0) {
      return buildBroadleafTree({
        seed: 1202,
        height: 20.4,
        radius: 4.7,
        trunkRadius: 0.49,
        crownBottom: 4.5,
        trunkTopFrac: 0.72,
        trunkTipTap: 0.26,
        trunkSinuosity: 0.18,
        rootFlare: 0.52,
        leanX: -0.14,
        leanZ: 0.16,
        fluteAmp: 0.08,
        primaryCount: 10,
        boughStartT: 0.30,
        boughElevLow: 0.56,
        boughElevHigh: 1.06,
        boughLenScale: 0.74,
        boughLift: 0.16,
        boughDroop: 0.08,
        subBoughsPerPrimary: 3,
        leaderSubCount: 3,
        subLenScale: 0.36,
        twigsPerSecondary: 2,
        lobeRadiusScale: 0.44,
        lobeAspectXZ: 1.00,
        lobeAspectY: 0.98,
        coreLobes: 5,
        targetCards: 3450,
        cardLen: [1.00, 1.48],
        cardWid: [0.86, 1.28],
        sprayDroop: 0.16,
        sprayRise: 0.15,
        tiles: [1, 2, 3, 6],
        outerTiles: [2, 3, 6, 1],
        barkTint: [0.98, 0.96, 0.92],
        folTint: [0.96, 1.04, 0.95],
      }, variantIdx);
    },
  },

  // 3. Broadleaf: Medium Round (classic parkland maple / linden dome)
  {
    id: 'tree_broad_round',
    label: 'Broadleaf 3 — Medium Round',
    category: 'tree',
    barkKind: 'broadleaf',
    height: 15.2,
    radius: 5.6,
    trunkRadius: 0.47,
    canopyBaseY: 3.7,
    build(variantIdx = 0) {
      return buildBroadleafTree({
        seed: 1303,
        height: 15.2,
        radius: 5.6,
        trunkRadius: 0.47,
        crownBottom: 3.7,
        trunkTopFrac: 0.48,
        trunkTipTap: 0.38,
        trunkSinuosity: 0.22,
        rootFlare: 0.52,
        leanX: 0.14,
        leanZ: 0.16,
        fluteAmp: 0.09,
        primaryCount: 7,
        boughStartT: 0.52,
        boughElevLow: 0.32,
        boughElevHigh: 0.86,
        boughLenScale: 0.76,
        boughLift: 0.14,
        boughDroop: 0.12,
        subBoughsPerPrimary: 3,
        leaderSubCount: 3,
        subLenScale: 0.38,
        twigsPerSecondary: 2,
        lobeRadiusScale: 0.38,
        lobeAspectXZ: 1.02,
        lobeAspectY: 0.90,
        coreLobes: 3,
        targetCards: 3000,
        cardLen: [0.98, 1.46],
        cardWid: [0.84, 1.24],
        sprayDroop: 0.19,
        sprayRise: 0.14,
        tiles: [1, 0, 7, 3],
        outerTiles: [1, 3, 0, 6],
        barkTint: [0.95, 0.93, 0.90],
        folTint: [1.02, 1.04, 0.94],
      }, variantIdx);
    },
  },

  // 4. Broadleaf: Graceful Birch / Hornbeam (mature slender woodland broadleaf)
  {
    id: 'tree_broad_slender',
    label: 'Broadleaf 4 — Woodland Birch',
    category: 'tree',
    barkKind: 'broadleaf',
    height: 14.4,
    radius: 4.1,
    trunkRadius: 0.45,
    canopyBaseY: 3.5,
    build(variantIdx = 0) {
      return buildBroadleafTree({
        seed: 1404,
        height: 14.4,
        radius: 4.1,
        trunkRadius: 0.45,
        crownBottom: 3.5,
        trunkTopFrac: 0.66,
        trunkTipTap: 0.26,
        trunkSinuosity: 0.28,
        rootFlare: 0.46,
        leanX: 0.36,
        leanZ: -0.18,
        fluteAmp: 0.06,
        primaryCount: 8,
        boughStartT: 0.36,
        boughElevLow: 0.42,
        boughElevHigh: 0.94,
        boughLenScale: 0.74,
        boughLift: 0.12,
        boughDroop: 0.18,
        subBoughsPerPrimary: 3,
        leaderSubCount: 3,
        subLenScale: 0.36,
        twigsPerSecondary: 2,
        lobeRadiusScale: 0.40,
        lobeAspectXZ: 0.98,
        lobeAspectY: 0.92,
        coreLobes: 3,
        targetCards: 2700,
        cardLen: [0.86, 1.30],
        cardWid: [0.74, 1.12],
        sprayDroop: 0.24,
        sprayRise: 0.11,
        tiles: [2, 6, 5, 3],
        outerTiles: [2, 6, 3],
        barkTint: [1.14, 1.10, 1.04],
        folTint: [1.04, 1.08, 0.94],
      }, variantIdx);
    },
  },

  // 5. Broadleaf: Multi-Stem (3 diverging fluted trunks from shared root collar)
  {
    id: 'tree_broad_multistem',
    label: 'Broadleaf 5 — Multi-Stem',
    category: 'tree',
    barkKind: 'broadleaf',
    height: 14.2,
    radius: 6.2,
    trunkRadius: 0.48,
    canopyBaseY: 3.4,
    build(variantIdx = 0) {
      return buildBroadleafTree({
        seed: 1505,
        height: 14.2,
        radius: 6.2,
        trunkRadius: 0.48,
        crownBottom: 3.4,
        trunkTipTap: 0.40,
        trunkSinuosity: 0.24,
        leanX: 0.0,
        leanZ: 0.0,
        fluteAmp: 0.09,
        stems: [
          { yaw: 0.25, tilt: 0.28, lenFrac: 0.56, rBase: 0.34, boughCount: 3 },
          { yaw: 2.38, tilt: 0.32, lenFrac: 0.50, rBase: 0.30, boughCount: 3 },
          { yaw: 4.50, tilt: 0.26, lenFrac: 0.54, rBase: 0.32, boughCount: 3 },
        ],
        addUpperLeader: true,
        boughStartT: 0.50,
        boughElevLow: 0.28,
        boughElevHigh: 0.78,
        boughLenScale: 0.62,
        boughLift: 0.14,
        boughDroop: 0.15,
        subBoughsPerPrimary: 2,
        leaderSubCount: 3,
        subLenScale: 0.34,
        twigsPerSecondary: 2,
        lobeRadiusScale: 0.36,
        lobeAspectXZ: 1.04,
        lobeAspectY: 0.84,
        coreLobes: 3,
        targetCards: 3100,
        cardLen: [0.96, 1.44],
        cardWid: [0.82, 1.24],
        sprayDroop: 0.20,
        sprayRise: 0.13,
        tiles: [0, 1, 4, 6],
        outerTiles: [3, 6, 1, 4],
        barkTint: [0.94, 0.92, 0.88],
        folTint: [0.99, 1.03, 0.95],
      }, variantIdx);
    },
  },

  // 6. Broadleaf: Wind-Leaning (swept hillside/coastal broadleaf)
  {
    id: 'tree_broad_leaning',
    label: 'Broadleaf 6 — Wind-Leaning',
    category: 'tree',
    barkKind: 'broadleaf',
    height: 14.8,
    radius: 5.5,
    trunkRadius: 0.47,
    canopyBaseY: 3.6,
    build(variantIdx = 0) {
      return buildBroadleafTree({
        seed: 1606,
        height: 14.8,
        radius: 5.5,
        trunkRadius: 0.47,
        crownBottom: 3.6,
        trunkTopFrac: 0.52,
        trunkTipTap: 0.34,
        trunkSinuosity: 0.28,
        trunkLean: 0.24,
        rootFlare: 0.54,
        leanX: 1.45,
        leanZ: 0.32,
        windBias: [0.44, 0.02, 0.10],
        fluteAmp: 0.09,
        primaryCount: 7,
        boughStartT: 0.48,
        boughElevLow: 0.24,
        boughElevHigh: 0.74,
        boughLenScale: 0.76,
        boughLift: 0.11,
        boughDroop: 0.18,
        subBoughsPerPrimary: 3,
        leaderSubCount: 3,
        subLenScale: 0.36,
        twigsPerSecondary: 2,
        lobeRadiusScale: 0.38,
        lobeAspectXZ: 1.04,
        lobeAspectY: 0.84,
        coreLobes: 3,
        targetCards: 2950,
        cardLen: [0.94, 1.42],
        cardWid: [0.80, 1.20],
        sprayDroop: 0.22,
        sprayRise: 0.11,
        tiles: [5, 1, 2, 4],
        outerTiles: [5, 3, 2, 6],
        barkTint: [0.92, 0.90, 0.86],
        folTint: [0.98, 1.02, 0.92],
      }, variantIdx);
    },
  },

  // 7. Conifer: Mature Dense European Spruce (21.4 m, dense from 1.9 m to tip)
  {
    id: 'tree_conifer_spruce',
    label: 'Conifer 1 — European Spruce',
    category: 'tree',
    barkKind: 'conifer',
    height: 21.4,
    radius: 4.6,
    trunkRadius: 0.48,
    canopyBaseY: 1.85,
    build(variantIdx = 0) {
      return buildSpruceTree(2107, variantIdx);
    },
  },

  // 8. Conifer: Mature Dense Alpine / Scots Pine
  {
    id: 'tree_conifer_pine',
    label: 'Conifer 2 — Alpine Pine',
    category: 'tree',
    barkKind: 'conifer',
    height: 18.4,
    radius: 5.1,
    trunkRadius: 0.46,
    canopyBaseY: 2.6,
    build(variantIdx = 0) {
      return buildPineTree(2208, variantIdx);
    },
  },

  // 9. Shrub: Spreading Woodland Shrub
  {
    id: 'shrub_woodland',
    label: 'Shrub 1 — Woodland Shrub',
    category: 'bush',
    barkKind: 'broadleaf',
    height: 1.95,
    radius: 1.85,
    trunkRadius: 0.08,
    canopyBaseY: 0.05,
    build(variantIdx = 0) {
      return buildShrubWoodland(3109, variantIdx);
    },
  },

  // 10. Shrub: Low Roadside Scrub
  {
    id: 'shrub_low_scrub',
    label: 'Shrub 2 — Low Scrub',
    category: 'bush',
    barkKind: 'broadleaf',
    height: 1.15,
    radius: 1.65,
    trunkRadius: 0.06,
    canopyBaseY: 0.02,
    build(variantIdx = 0) {
      return buildShrubLowScrub(3210, variantIdx);
    },
  },

  // 11. Shrub: Structured Clipped Hedge
  {
    id: 'shrub_hedge',
    label: 'Shrub 3 — Clipped Hedge',
    category: 'bush',
    barkKind: 'broadleaf',
    height: 1.34,
    radius: 1.15,
    trunkRadius: 0.12,
    canopyBaseY: 0.04,
    build(variantIdx = 0) {
      return buildShrubHedge(3311, variantIdx);
    },
  },
];

export const TREE_IDS = FLORA_FAMILY_SPECS.filter(s => s.category === 'tree').map(s => s.id);
export const BROADLEAF_IDS = TREE_IDS.filter(id => id.startsWith('tree_broad_'));
export const CONIFER_IDS = TREE_IDS.filter(id => id.startsWith('tree_conifer_'));
export const SHRUB_IDS = FLORA_FAMILY_SPECS.filter(s => s.category === 'bush').map(s => s.id);

function finalizeSpeciesVariant(THREE, spec, variantIdx = 0) {
  const { wood, fol } = spec.build(variantIdx);
  const woodLod = finalizeSharedLodGeometries(THREE, wood);
  const folLod = finalizeSharedLodGeometries(THREE, fol);

  const box = new THREE.Box3();
  if (woodLod.l0 && woodLod.l0.boundingBox) box.union(woodLod.l0.boundingBox);
  if (folLod.l0 && folLod.l0.boundingBox) box.union(folLod.l0.boundingBox);
  const actualHeight = Math.max(spec.height * 0.7, box.max.y);
  const actualRadius = Math.max(
    Math.abs(box.min.x),
    Math.abs(box.max.x),
    Math.abs(box.min.z),
    Math.abs(box.max.z),
    spec.radius * 0.6
  );

  const bounds = {
    minX: box.min.x, maxX: box.max.x,
    minY: Math.max(-0.45, box.min.y), maxY: box.max.y,
    minZ: box.min.z, maxZ: box.max.z,
  };
  addCrownAttribute(THREE, [woodLod.l0, woodLod.l1, folLod.l0, folLod.l1], crownFrame(bounds));

  return {
    id: spec.id,
    variantIdx,
    name: spec.id,
    label: spec.label,
    category: spec.category,
    barkKind: spec.barkKind,
    height: actualHeight,
    radius: actualRadius,
    trunkRadius: spec.trunkRadius,
    canopyBaseY: spec.canopyBaseY,
    bounds,
    lods: [
      { wood: woodLod.l0, foliage: folLod.l0 },
      { wood: woodLod.l1, foliage: folLod.l1 },
    ],
    metrics: {
      woodVerts: woodLod.verts || 0,
      folVerts: folLod.verts || 0,
      woodTrisL0: woodLod.trisL0,
      folTrisL0: folLod.trisL0,
      trisL0: woodLod.trisL0 + folLod.trisL0,
      woodTrisL1: woodLod.trisL1,
      folTrisL1: folLod.trisL1,
      trisL1: woodLod.trisL1 + folLod.trisL1,
      trisL2: spec.category === 'tree' ? 2 : 0,
    },
  };
}

/**
 * Builds procedural flora prototypes (shared-vertex L0 & L1 BufferGeometries) for all specs
 * (or a requested subset `speciesIds`) plus optional seeded `variantsPerSpecies` (1..4).
 */
export function buildProceduralFloraFamily(THREE, { speciesIds = null, variantsPerSpecies = 1 } = {}) {
  const filterSet = speciesIds ? new Set(speciesIds) : null;
  const species = {};
  const builtIds = [];

  for (let i = 0; i < FLORA_FAMILY_SPECS.length; i++) {
    const spec = FLORA_FAMILY_SPECS[i];
    if (filterSet && !filterSet.has(spec.id)) continue;
    const primary = finalizeSpeciesVariant(THREE, spec, 0);
    if (variantsPerSpecies > 1) {
      primary.variants = [primary];
      for (let v = 1; v < variantsPerSpecies; v++) {
        primary.variants.push(finalizeSpeciesVariant(THREE, spec, v));
      }
    }
    species[spec.id] = primary;
    builtIds.push(spec.id);
  }

  return {
    species,
    ids: builtIds,
    treeIds: builtIds.filter(id => species[id].category === 'tree'),
    shrubIds: builtIds.filter(id => species[id].category === 'bush'),
    dispose() {
      for (const id of Object.keys(species)) {
        const sp = species[id];
        const allVars = sp.variants || [sp];
        for (const v of allVars) {
          for (const lod of v.lods) {
            if (lod.wood) lod.wood.dispose();
            if (lod.foliage) lod.foliage.dispose();
          }
        }
      }
    },
  };
}
