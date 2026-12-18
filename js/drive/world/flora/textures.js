// Procedural foliage branchlet atlas (albedo + tangent normals + coverage-preserving mipmaps)
// and seamlessly tileable procedural bark textures (broadleaf & conifer).
// Original procedural synthesis — zero external image assets, Node-safe when canvas is stubbed.

function makeRng(seed) {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function rgbCss(r, g, b, a = 1) {
  const rr = clamp(Math.round(r), 0, 255);
  const gg = clamp(Math.round(g), 0, 255);
  const bb = clamp(Math.round(b), 0, 255);
  return a >= 0.999 ? `rgb(${rr},${gg},${bb})` : `rgba(${rr},${gg},${bb},${a.toFixed(3)})`;
}

function encodeNormCss(nx, ny, nz) {
  const len = Math.hypot(nx, ny, nz) || 1;
  const r = clamp(Math.round(((nx / len) * 0.5 + 0.5) * 255), 0, 255);
  const g = clamp(Math.round(((ny / len) * 0.5 + 0.5) * 255), 0, 255);
  const b = clamp(Math.round(((nz / len) * 0.5 + 0.5) * 255), 0, 255);
  return `rgb(${r},${g},${b})`;
}

// ---------------------------------------------------------------------------
// 2D procedural canvas helpers for painting crisp organic twigs, leaves, needles
// ---------------------------------------------------------------------------

function drawTaperedTwig(aCtx, nCtx, pts, r0, r1, colA, colB) {
  if (pts.length < 2) return;
  for (let i = 0; i < pts.length - 1; i++) {
    const t0 = i / (pts.length - 1);
    const t1 = (i + 1) / (pts.length - 1);
    const tm = 0.5 * (t0 + t1);
    const rad = Math.max(0.7, lerp(r0, r1, tm));
    const x0 = pts[i][0], y0 = pts[i][1];
    const x1 = pts[i + 1][0], y1 = pts[i + 1][1];
    const dx = x1 - x0, dy = y1 - y0;
    const len = Math.hypot(dx, dy) || 1;
    // Perpendicular in canvas coords (y down) -> tangent normal (+x right, +y up)
    const px = -dy / len, py = dx / len;

    const r = lerp(colA[0], colB[0], tm);
    const g = lerp(colA[1], colB[1], tm);
    const b = lerp(colA[2], colB[2], tm);

    aCtx.strokeStyle = rgbCss(r, g, b);
    aCtx.lineWidth = rad * 2.0;
    aCtx.lineCap = 'round';
    aCtx.beginPath();
    aCtx.moveTo(x0, y0);
    aCtx.lineTo(x1, y1);
    aCtx.stroke();

    // Subtle sunlit ridge along one edge of twig
    aCtx.strokeStyle = rgbCss(r + 24, g + 22, b + 14, 0.55);
    aCtx.lineWidth = Math.max(0.6, rad * 0.7);
    aCtx.beginPath();
    aCtx.moveTo(x0 + px * rad * 0.35, y0 + py * rad * 0.35);
    aCtx.lineTo(x1 + px * rad * 0.35, y1 + py * rad * 0.35);
    aCtx.stroke();

    // Rounded cylinder normal along twig
    const nx = clamp(px * 0.35, -0.7, 0.7);
    const ny = clamp(-py * 0.35, -0.7, 0.7);
    nCtx.strokeStyle = encodeNormCss(nx, ny, 0.92);
    nCtx.lineWidth = rad * 2.0;
    nCtx.lineCap = 'round';
    nCtx.beginPath();
    nCtx.moveTo(x0, y0);
    nCtx.lineTo(x1, y1);
    nCtx.stroke();
  }
}

/**
 * Paints a single organically shaped leaf blade into both albedo and tangent-space normal
 * contexts: curved asymmetric outline (smooth, serrated, or oak-lobed), two-tone folded
 * halves across the midrib, midrib + lateral veins, and matching folded tangent normals.
 */
function paintLeafBlade(aCtx, nCtx, opts) {
  const {
    x, y, angle, length, width, curve,
    style, // 'ovate' | 'lobed' | 'lance' | 'boxwood' | 'birch'
    baseRgb, tipRgb, veinRgb,
    tiltX, tiltY, foldStrength,
    rng,
  } = opts;

  const petiole = Math.max(1.2, length * (style === 'boxwood' ? 0.08 : 0.16));
  const L = length;
  const W = width;

  // Build left and right perimeter points in local leaf space (u along stem, v across width)
  const steps = style === 'lobed' ? 14 : (style === 'birch' ? 10 : 8);
  const leftPts = [];
  const rightPts = [];
  const spinePts = [];
  const asymL = 0.92 + rng() * 0.16;
  const asymR = 0.92 + rng() * 0.16;
  const notchSide = rng() < 0.14 ? (rng() < 0.5 ? -1 : 1) : 0;
  const notchPos = 0.35 + rng() * 0.35;

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const u = petiole + t * L;
    const cOff = curve * L * t * t;
    let profile;
    if (style === 'lobed') {
      // Oak-like deep organic undulating lobes
      const env = Math.sin(Math.pow(t, 0.78) * Math.PI);
      const lobe = 0.74 + 0.28 * Math.sin(t * Math.PI * 5.2 - 0.35);
      profile = env * lobe;
    } else if (style === 'lance') {
      profile = Math.sin(Math.pow(t, 0.68) * Math.PI) * (1.0 - 0.12 * t);
    } else if (style === 'boxwood') {
      profile = Math.sin(Math.pow(t, 0.85) * Math.PI) * (0.94 + 0.1 * Math.sin(t * Math.PI));
    } else if (style === 'birch') {
      const env = Math.sin(Math.pow(t, 0.62) * Math.PI);
      const tooth = (i > 1 && i < steps) ? (i % 2 === 0 ? 1.07 : 0.92) : 1.0;
      profile = env * tooth;
    } else {
      // Classic woodland ovate-elliptic
      const env = Math.sin(Math.pow(t, 0.74) * Math.PI);
      const wave = 1.0 + 0.05 * Math.sin(t * Math.PI * 4.0);
      profile = env * wave;
    }

    let wL = W * 0.5 * profile * asymL;
    let wR = W * 0.5 * profile * asymR;
    if (notchSide !== 0 && Math.abs(t - notchPos) < 0.11) {
      const d = 1.0 - Math.abs(t - notchPos) / 0.11;
      if (notchSide < 0) wL *= (1.0 - 0.42 * d);
      else wR *= (1.0 - 0.42 * d);
    }
    spinePts.push([u, cOff]);
    leftPts.push([u, cOff - wL]);
    rightPts.push([u, cOff + wR]);
  }

  const drawHalfPath = (ctx, sidePts) => {
    ctx.beginPath();
    ctx.moveTo(spinePts[0][0], spinePts[0][1]);
    for (let i = 1; i < sidePts.length; i++) {
      ctx.lineTo(sidePts[i][0], sidePts[i][1]);
    }
    for (let i = spinePts.length - 1; i >= 0; i--) {
      ctx.lineTo(spinePts[i][0], spinePts[i][1]);
    }
    ctx.closePath();
  };

  const drawFullPath = (ctx) => {
    ctx.beginPath();
    ctx.moveTo(spinePts[0][0], spinePts[0][1]);
    for (let i = 1; i < leftPts.length; i++) ctx.lineTo(leftPts[i][0], leftPts[i][1]);
    for (let i = rightPts.length - 1; i >= 0; i--) ctx.lineTo(rightPts[i][0], rightPts[i][1]);
    ctx.closePath();
  };

  // --- Albedo pass ---
  aCtx.save();
  aCtx.translate(x, y);
  aCtx.rotate(angle);

  // Subtle dark contact shadow / petiole under base
  aCtx.strokeStyle = rgbCss(baseRgb[0] * 0.55, baseRgb[1] * 0.58, baseRgb[2] * 0.48);
  aCtx.lineWidth = Math.max(0.8, W * 0.085);
  aCtx.lineCap = 'round';
  aCtx.beginPath();
  aCtx.moveTo(0, 0);
  aCtx.lineTo(petiole * 1.15, 0);
  aCtx.stroke();

  // Left half (catches slightly cooler/brighter sky light across midrib fold)
  const gradL = aCtx.createLinearGradient(petiole, 0, petiole + L, 0);
  gradL.addColorStop(0.0, rgbCss(baseRgb[0] * 0.96, baseRgb[1] * 0.98, baseRgb[2] * 0.96));
  gradL.addColorStop(0.65, rgbCss(lerp(baseRgb[0], tipRgb[0], 0.65) * 1.07, lerp(baseRgb[1], tipRgb[1], 0.65) * 1.06, lerp(baseRgb[2], tipRgb[2], 0.65) * 1.03));
  gradL.addColorStop(1.0, rgbCss(tipRgb[0] * 1.09, tipRgb[1] * 1.08, tipRgb[2] * 1.02));
  drawHalfPath(aCtx, leftPts);
  aCtx.fillStyle = gradL;
  aCtx.fill();

  // Right half (angled slightly away -> natural shade fold)
  const gradR = aCtx.createLinearGradient(petiole, 0, petiole + L, 0);
  gradR.addColorStop(0.0, rgbCss(baseRgb[0] * 0.80, baseRgb[1] * 0.83, baseRgb[2] * 0.80));
  gradR.addColorStop(0.65, rgbCss(lerp(baseRgb[0], tipRgb[0], 0.65) * 0.88, lerp(baseRgb[1], tipRgb[1], 0.65) * 0.90, lerp(baseRgb[2], tipRgb[2], 0.65) * 0.86));
  gradR.addColorStop(1.0, rgbCss(tipRgb[0] * 0.95, tipRgb[1] * 0.96, tipRgb[2] * 0.92));
  drawHalfPath(aCtx, rightPts);
  aCtx.fillStyle = gradR;
  aCtx.fill();

  // Crisp subtle sunlit rim on upper outline + midrib & lateral veins
  aCtx.strokeStyle = rgbCss(baseRgb[0] * 0.72, baseRgb[1] * 0.76, baseRgb[2] * 0.68, 0.45);
  aCtx.lineWidth = Math.max(0.55, L * 0.018);
  drawFullPath(aCtx);
  aCtx.stroke();

  // Midrib vein
  aCtx.strokeStyle = rgbCss(veinRgb[0], veinRgb[1], veinRgb[2], 0.72);
  aCtx.lineWidth = Math.max(0.65, W * 0.055);
  aCtx.beginPath();
  aCtx.moveTo(spinePts[0][0], spinePts[0][1]);
  for (let i = 1; i < spinePts.length - 1; i++) {
    aCtx.lineTo(spinePts[i][0], spinePts[i][1]);
  }
  aCtx.stroke();

  // Lateral veins
  if (L >= 11) {
    const nVeins = style === 'boxwood' ? 3 : 5;
    aCtx.lineWidth = Math.max(0.45, W * 0.028);
    aCtx.strokeStyle = rgbCss(veinRgb[0], veinRgb[1], veinRgb[2], 0.46);
    for (let v = 1; v <= nVeins; v++) {
      const idx = Math.min(spinePts.length - 2, Math.max(1, Math.round((v / (nVeins + 1)) * (spinePts.length - 1))));
      const idxTip = Math.min(spinePts.length - 1, idx + 1);
      const sx = spinePts[idx][0], sy = spinePts[idx][1];
      aCtx.beginPath();
      aCtx.moveTo(sx, sy);
      aCtx.lineTo(lerp(sx, leftPts[idxTip][0], 0.78), lerp(sy, leftPts[idxTip][1], 0.78));
      aCtx.moveTo(sx, sy);
      aCtx.lineTo(lerp(sx, rightPts[idxTip][0], 0.78), lerp(sy, rightPts[idxTip][1], 0.78));
      aCtx.stroke();
    }
  }
  aCtx.restore();

  // --- Matching Tangent-Space Normal Pass ---
  // Canvas rotate(angle) maps local +u to (cos a, sin a) in canvas coords -> (cos a, -sin a) in GL UV (+Y up)
  // Local +v (right) maps to (-sin a, cos a) in canvas coords -> (-sin a, -cos a) in GL UV
  const ca = Math.cos(angle);
  const sa = Math.sin(angle);
  const ux = ca, uy = -sa;
  const vx = -sa, vy = -ca;

  // Left blade tilts toward -v; right blade tilts toward +v
  const f = foldStrength;
  const nLx = tiltX - vx * f + ux * 0.12;
  const nLy = tiltY - vy * f + uy * 0.12;
  const nLz = Math.sqrt(Math.max(0.25, 1.0 - clamp(nLx * nLx + nLy * nLy, 0, 0.75)));

  const nRx = tiltX + vx * f + ux * 0.12;
  const nRy = tiltY + vy * f + uy * 0.12;
  const nRz = Math.sqrt(Math.max(0.25, 1.0 - clamp(nRx * nRx + nRy * nRy, 0, 0.75)));

  nCtx.save();
  nCtx.translate(x, y);
  nCtx.rotate(angle);
  drawHalfPath(nCtx, leftPts);
  nCtx.fillStyle = encodeNormCss(nLx, nLy, nLz);
  nCtx.fill();

  drawHalfPath(nCtx, rightPts);
  nCtx.fillStyle = encodeNormCss(nRx, nRy, nRz);
  nCtx.fill();
  nCtx.restore();
}

/**
 * Draws a single broadleaf forked branchlet tile into [ox, oy, S, S].
 * Stem originates near bottom-center (oy + 0.96*S) and branches upward to ~0.05*S.
 */
function paintBroadleafTile(aCtx, nCtx, ox, oy, S, cfg) {
  const rng = makeRng(cfg.seed);
  aCtx.save();
  nCtx.save();
  aCtx.beginPath(); aCtx.rect(ox, oy, S, S); aCtx.clip();
  nCtx.beginPath(); nCtx.rect(ox, oy, S, S); nCtx.clip();

  // Generate main curved woody stem from bottom to top
  const stemSegs = 7;
  const stemPts = [];
  const leanX = (rng() - 0.5) * 0.10 * S;
  const bowX = (rng() - 0.5) * 0.12 * S;
  for (let i = 0; i <= stemSegs; i++) {
    const t = i / stemSegs;
    const px = ox + S * 0.5 + leanX * t + bowX * Math.sin(t * Math.PI);
    const py = oy + S * (0.97 - t * 0.85);
    stemPts.push([px, py]);
  }

  const twigBaseCol = cfg.twigBase || [78, 60, 44];
  const twigTipCol = cfg.twigTip || [102, 92, 58];

  // Generate lateral forked sub-twigs + secondary spurs filling a lush, wide botanical fan
  const shoots = [];
  const nForks = cfg.forks || 8;
  for (let f = 0; f < nForks; f++) {
    const tf = 0.08 + (f / Math.max(1, nForks - 1)) * 0.78 + (rng() - 0.5) * 0.04;
    const clampedT = clamp(tf, 0.07, 0.90);
    const idxF = clampedT * stemSegs;
    const i0 = Math.min(stemSegs - 1, Math.floor(idxF));
    const frac = idxF - i0;
    const sx = lerp(stemPts[i0][0], stemPts[i0 + 1][0], frac);
    const sy = lerp(stemPts[i0][1], stemPts[i0 + 1][1], frac);

    const side = (f % 2 === 0 ? -1 : 1) * (cfg.flipSide ? -1 : 1);
    const baseAngle = -Math.PI * 0.5 + side * (0.58 + rng() * 0.44 + (1.0 - clampedT) * 0.32);
    const shootLen = S * (cfg.shootLen || 0.44) * (1.12 - clampedT * 0.40) * (0.86 + rng() * 0.28);

    const sPts = [[sx, sy]];
    let cx = sx, cy = sy, ang = baseAngle;
    const subSegs = 4;
    for (let k = 1; k <= subSegs; k++) {
      ang += side * (0.03 - 0.10 * (k / subSegs)) + (rng() - 0.5) * 0.14;
      const step = shootLen / subSegs;
      cx += Math.cos(ang) * step;
      cy += Math.sin(ang) * step;
      cx = clamp(cx, ox + S * 0.06, ox + S * 0.94);
      cy = clamp(cy, oy + S * 0.06, oy + S * 0.94);
      sPts.push([cx, cy]);
    }
    shoots.push({ pts: sPts, depth: clampedT, side });

    // Fork a secondary spur off lower/mid lateral twigs to build wide, overlapping leafy bough fans
    if (clampedT < 0.68 && shootLen > S * 0.22) {
      const mPt = sPts[2];
      const spAng = ang + (-side) * (0.38 + rng() * 0.28);
      const spLen = shootLen * (0.48 + rng() * 0.16);
      const spPts = [mPt];
      let px = mPt[0], py = mPt[1];
      for (let k = 1; k <= 2; k++) {
        px = clamp(px + Math.cos(spAng) * (spLen * 0.5), ox + S * 0.06, ox + S * 0.94);
        py = clamp(py + Math.sin(spAng) * (spLen * 0.5), oy + S * 0.06, oy + S * 0.94);
        spPts.push([px, py]);
      }
      shoots.push({ pts: spPts, depth: clamp(clampedT + 0.12, 0, 1), side: -side, isSpur: true });
    }
  }
  // Terminal upper leader shoot
  shoots.push({ pts: stemPts.slice(Math.floor(stemSegs * 0.35)), depth: 0.92, side: 0 });

  // Collect all leaves so we paint deeper/darker leaves first, then twigs, then sunlit outer leaves
  const backLeaves = [];
  const frontLeaves = [];

  const pal = cfg.palette;
  const pickLeafColors = (depthT) => {
    const p = pal[Math.floor(rng() * pal.length)];
    // ~4% warm olive-gold sun-kissed accent leaves
    const warm = rng() < 0.045;
    const lum = (0.82 + depthT * 0.24) * (0.88 + rng() * 0.24);
    const bR = (warm ? p[0] * 1.24 + 14 : p[0]) * lum;
    const bG = (warm ? p[1] * 1.06 + 6 : p[1]) * lum;
    const bB = (warm ? p[2] * 0.78 : p[2]) * lum;
    const tR = bR * 1.14 + 8;
    const tG = bG * 1.15 + 10;
    const tB = bB * 1.02 + 2;
    const vR = tR * 1.12 + 12;
    const vG = tG * 1.12 + 14;
    const vB = tB * 0.95 + 6;
    return { baseRgb: [bR, bG, bB], tipRgb: [tR, tG, tB], veinRgb: [vR, vG, vB] };
  };

  const addShootLeaves = (pts, baseDepth, countPerShoot) => {
    for (let k = 0; k < countPerShoot; k++) {
      const t = (k + 0.25 + rng() * 0.55) / countPerShoot;
      const clamped = clamp(t, 0.08, 0.99);
      const segF = clamped * (pts.length - 1);
      const i0 = Math.min(pts.length - 2, Math.floor(segF));
      const f = segF - i0;
      const px = lerp(pts[i0][0], pts[i0 + 1][0], f);
      const py = lerp(pts[i0][1], pts[i0 + 1][1], f);
      const tx = pts[i0 + 1][0] - pts[i0][0];
      const ty = pts[i0 + 1][1] - pts[i0][1];
      const sAng = Math.atan2(ty, tx);

      // Pair or alternating leaf attachment
      const side = (k % 2 === 0 ? -1 : 1);
      const spread = clamped > 0.88 ? (rng() - 0.5) * 0.65 : side * (0.45 + rng() * 0.72);
      const leafAng = sAng + spread;

      const sizeFade = 0.78 + 0.36 * Math.sin(clamped * Math.PI * 0.85 + 0.25);
      const leafLen = S * cfg.leafLen * sizeFade * (0.82 + rng() * 0.38);
      const leafWid = leafLen * cfg.leafAspect * (0.88 + rng() * 0.28);

      // Keep leaf fully inside tile boundary with safe mip padding
      const tipX = px + Math.cos(leafAng) * (leafLen * 1.08);
      const tipY = py + Math.sin(leafAng) * (leafLen * 1.08);
      const pad = S * 0.020;
      if (tipX < ox + pad || tipX > ox + S - pad || tipY < oy + pad || tipY > oy + S - pad) continue;

      const isFront = rng() < 0.56;
      const depthVal = clamp(baseDepth * 0.55 + clamped * 0.45 + (isFront ? 0.14 : -0.14), 0.08, 1.0);
      const cols = pickLeafColors(depthVal);
      const leaf = {
        x: px + (rng() - 0.5) * S * 0.015,
        y: py + (rng() - 0.5) * S * 0.015,
        angle: leafAng,
        length: leafLen,
        width: leafWid,
        curve: (rng() - 0.5) * 0.26,
        style: cfg.style,
        ...cols,
        tiltX: (rng() - 0.5) * 0.68,
        tiltY: (rng() - 0.5) * 0.68,
        foldStrength: 0.44 + rng() * 0.22,
        rng,
      };
      if (isFront) frontLeaves.push(leaf);
      else backLeaves.push(leaf);
    }
  };

  for (const sh of shoots) {
    const cnt = sh.isSpur ? Math.max(5, Math.round((cfg.leavesPerShoot || 14) * 0.62)) : (cfg.leavesPerShoot || 14);
    addShootLeaves(sh.pts, sh.depth, cnt);
  }
  // Leaves directly along main stem to bridge base and forks richly
  addShootLeaves(stemPts, 0.48, Math.round((cfg.leavesPerShoot || 14) * 0.80));

  // Paint order: deeper back leaves -> woody main stem & forks -> sunlit front leaves
  for (const lf of backLeaves) paintLeafBlade(aCtx, nCtx, lf);
  drawTaperedTwig(aCtx, nCtx, stemPts, S * 0.014, S * 0.004, twigBaseCol, twigTipCol);
  for (const sh of shoots) {
    drawTaperedTwig(aCtx, nCtx, sh.pts, S * 0.0075, S * 0.0028, twigBaseCol, twigTipCol);
  }
  for (const lf of frontLeaves) paintLeafBlade(aCtx, nCtx, lf);

  aCtx.restore();
  nCtx.restore();
}

/**
 * Paints a feathery conifer needle-spray branchlet (spruce drooping plume or pine tufted fascicles).
 * Built from hundreds of individually painted fine needles along forked reddish-brown shoots.
 */
function paintConiferTile(aCtx, nCtx, ox, oy, S, cfg) {
  const rng = makeRng(cfg.seed);
  aCtx.save();
  nCtx.save();
  aCtx.beginPath(); aCtx.rect(ox, oy, S, S); aCtx.clip();
  nCtx.beginPath(); nCtx.rect(ox, oy, S, S); nCtx.clip();

  const isPine = cfg.coniferKind === 'pine';
  const barkA = isPine ? [108, 68, 46] : [88, 60, 42];
  const barkB = isPine ? [126, 86, 56] : [108, 82, 54];

  const stemSegs = 6;
  const stemPts = [];
  const curveX = (rng() - 0.5) * 0.09 * S;
  for (let i = 0; i <= stemSegs; i++) {
    const t = i / stemSegs;
    const px = ox + S * 0.5 + curveX * Math.sin(t * Math.PI);
    const py = oy + S * (0.97 - t * 0.87);
    stemPts.push([px, py]);
  }

  // Generate paired lateral conifer shoots filling a rich, wide feathery bough fan
  const subShoots = [];
  const nPairs = isPine ? 5 : 8;
  for (let p = 0; p < nPairs; p++) {
    const tBase = 0.08 + (p / Math.max(1, nPairs - 1)) * 0.74;
    for (const side of [-1, 1]) {
      const t = clamp(tBase + (rng() - 0.5) * 0.06, 0.06, 0.88);
      const idxF = t * stemSegs;
      const i0 = Math.min(stemSegs - 1, Math.floor(idxF));
      const frac = idxF - i0;
      const sx = lerp(stemPts[i0][0], stemPts[i0 + 1][0], frac);
      const sy = lerp(stemPts[i0][1], stemPts[i0 + 1][1], frac);

      const splay = isPine
        ? (0.58 + rng() * 0.42)
        : (0.48 + (1.0 - t) * 0.42 + rng() * 0.16);
      const ang0 = -Math.PI * 0.5 + side * splay;
      const sLen = S * (isPine ? 0.42 : 0.46) * (1.12 - t * 0.46) * (0.86 + rng() * 0.24);

      const pts = [[sx, sy]];
      let cx = sx, cy = sy, ang = ang0;
      for (let k = 1; k <= 3; k++) {
        ang += side * (isPine ? 0.02 : -0.04) + (rng() - 0.5) * 0.10;
        cx = clamp(cx + Math.cos(ang) * (sLen / 3), ox + S * 0.05, ox + S * 0.95);
        cy = clamp(cy + Math.sin(ang) * (sLen / 3), oy + S * 0.05, oy + S * 0.95);
        pts.push([cx, cy]);
      }
      subShoots.push({ pts, depth: t, side });
    }
  }

  const paintNeedleStroke = (x0, y0, ang, len, width, rgb, nx, ny, nz) => {
    const x1 = x0 + Math.cos(ang) * len;
    const y1 = y0 + Math.sin(ang) * len;
    const pad = S * 0.018;
    if (x1 < ox + pad || x1 > ox + S - pad || y1 < oy + pad || y1 > oy + S - pad) return;

    aCtx.strokeStyle = rgbCss(rgb[0], rgb[1], rgb[2]);
    aCtx.lineWidth = width;
    aCtx.lineCap = 'round';
    aCtx.beginPath();
    aCtx.moveTo(x0, y0);
    aCtx.lineTo(x1, y1);
    aCtx.stroke();

    nCtx.strokeStyle = encodeNormCss(nx, ny, nz);
    nCtx.lineWidth = width * 1.1;
    nCtx.lineCap = 'round';
    nCtx.beginPath();
    nCtx.moveTo(x0, y0);
    nCtx.lineTo(x1, y1);
    nCtx.stroke();
  };

  const innerCol = cfg.innerCol || [48, 82, 46];
  const midCol = cfg.midCol || [74, 114, 58];
  const tipCol = cfg.tipCol || [108, 148, 68];

  const dressShootWithNeedles = (pts, shootDepth, isMain, pass) => {
    // pass 0 = deep underside needles (behind twig), pass 1 = sunlit upper flank needles (over twig)
    const totalLen = Math.hypot(pts[pts.length - 1][0] - pts[0][0], pts[pts.length - 1][1] - pts[0][1]);
    if (isPine) {
      // Pine: rich bushy starburst needle fascicles clustered thickly along outer 80% of each shoot
      const nClusters = Math.max(5, Math.round((totalLen / S) * 24));
      for (let c = 0; c < nClusters; c++) {
        const tc = 0.18 + (c / Math.max(1, nClusters - 1)) * 0.81;
        const idxF = tc * (pts.length - 1);
        const i0 = Math.min(pts.length - 2, Math.floor(idxF));
        const f = idxF - i0;
        const cx = lerp(pts[i0][0], pts[i0 + 1][0], f);
        const cy = lerp(pts[i0][1], pts[i0 + 1][1], f);
        const sAng = Math.atan2(pts[i0 + 1][1] - pts[i0][1], pts[i0 + 1][0] - pts[i0][0]);

        const nNeedles = pass === 0 ? 15 : 17;
        for (let n = 0; n < nNeedles; n++) {
          const fan = ((n / (nNeedles - 1)) - 0.5) * 2.85 + (rng() - 0.5) * 0.28;
          const nAng = sAng + fan;
          const nLen = S * (0.105 + rng() * 0.065) * (0.85 + tc * 0.25);
          const nWid = Math.max(1.5, S * 0.0072);
          const tBright = clamp(tc * 0.62 + shootDepth * 0.35 + (pass ? 0.18 : -0.14), 0, 1);
          const j = 0.88 + rng() * 0.24;
          const col = [
            lerp(innerCol[0], tipCol[0], tBright) * j,
            lerp(innerCol[1], tipCol[1], tBright) * j,
            lerp(innerCol[2], tipCol[2], tBright) * j,
          ];
          const nx = Math.cos(nAng) * 0.58 + (rng() - 0.5) * 0.22;
          const ny = -Math.sin(nAng) * 0.58 + (rng() - 0.5) * 0.22;
          paintNeedleStroke(cx, cy, nAng, nLen, nWid, col, nx, ny, 0.76);
        }
      }
      return;
    }

    // Spruce / fir: lush dense feathery comb of forward-swept needles on both flanks + top ridge
    const nSteps = Math.max(14, Math.round((totalLen / S) * (isMain ? 68 : 62)));
    for (let k = 0; k < nSteps; k++) {
      const t = (k + rng() * 0.5) / nSteps;
      const idxF = t * (pts.length - 1);
      const i0 = Math.min(pts.length - 2, Math.floor(idxF));
      const f = idxF - i0;
      const bx = lerp(pts[i0][0], pts[i0 + 1][0], f);
      const by = lerp(pts[i0][1], pts[i0 + 1][1], f);
      const sAng = Math.atan2(pts[i0 + 1][1] - pts[i0][1], pts[i0 + 1][0] - pts[i0][0]);

      const taper = 1.0 - 0.38 * Math.pow(t, 1.5);
      const nLen = S * (isMain ? 0.088 : 0.082) * taper * (0.80 + rng() * 0.42);
      const nWid = Math.max(1.5, S * 0.0078);
      const bright = clamp(shootDepth * 0.35 + t * 0.55 + (pass ? 0.18 : -0.16), 0, 1);

      for (const side of [-1, 1]) {
        const sweep = side * (0.50 + (1.0 - t) * 0.40 + (rng() - 0.5) * 0.24);
        const nAng = sAng + sweep;
        const j = 0.88 + rng() * 0.24;
        const base = pass === 0 ? innerCol : lerpRgb(midCol, tipCol, bright);
        const col = [base[0] * j, base[1] * j, base[2] * j];
        const nx = Math.cos(nAng) * 0.62;
        const ny = -Math.sin(nAng) * 0.62;
        paintNeedleStroke(bx, by, nAng, nLen, nWid, col, nx, ny, 0.74);
      }

      // Upper spine needles on pass 1 give lush 3D needle-plume thickness
      if (pass === 1 && k % 2 === 0) {
        const nAng = sAng + (rng() - 0.5) * 0.55;
        const j = 0.94 + rng() * 0.20;
        const base = lerpRgb(midCol, tipCol, Math.min(1, bright + 0.22));
        paintNeedleStroke(bx, by, nAng, nLen * 0.88, nWid * 1.05, [base[0] * j, base[1] * j, base[2] * j], (rng() - 0.5) * 0.38, 0.32, 0.86);
      }
    }
  };

  // Pass 0: deeper needles behind woody stems
  dressShootWithNeedles(stemPts, 0.45, true, 0);
  for (const sh of subShoots) dressShootWithNeedles(sh.pts, sh.depth, false, 0);

  // Woody shoots
  drawTaperedTwig(aCtx, nCtx, stemPts, S * 0.015, S * 0.005, barkA, barkB);
  for (const sh of subShoots) {
    drawTaperedTwig(aCtx, nCtx, sh.pts, S * 0.0085, S * 0.0032, barkA, barkB);
  }

  // Pass 1: sunlit top needles over stems
  dressShootWithNeedles(stemPts, 0.55, true, 1);
  for (const sh of subShoots) dressShootWithNeedles(sh.pts, sh.depth, false, 1);

  aCtx.restore();
  nCtx.restore();
}

function lerpRgb(a, b, t) {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

// ---------------------------------------------------------------------------
// Edge color dilation + Castano coverage-preserving custom mipmap pyramid
// ---------------------------------------------------------------------------

function dilateRgbaEdges(data, w, h, passes, isNormal) {
  // Fast BFS frontier RGB dilation into transparent pixels (only visits boundary pixels, 10x faster!)
  const n = w * h;
  const dst = new Uint8Array(data);
  const valid = new Uint8Array(n);
  let frontier = [];
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const pi = row + x;
      if (data[pi * 4 + 3] > 16) {
        valid[pi] = 1;
      }
    }
  }
  // Seed initial frontier: invalid pixels adjacent to a valid pixel
  const queued = new Uint8Array(n);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const pi = row + x;
      if (valid[pi]) continue;
      if (
        (x > 0 && valid[pi - 1]) || (x + 1 < w && valid[pi + 1]) ||
        (y > 0 && valid[pi - w]) || (y + 1 < h && valid[pi + w])
      ) {
        queued[pi] = 1;
        frontier.push(pi);
      }
    }
  }
  const offs = [-w - 1, -w, -w + 1, -1, 1, w - 1, w, w + 1];
  for (let p = 0; p < passes && frontier.length > 0; p++) {
    const nextFrontier = [];
    const filled = [];
    for (let fi = 0; fi < frontier.length; fi++) {
      const pi = frontier[fi];
      const y = (pi / w) | 0;
      const x = pi - y * w;
      let r = 0, g = 0, b = 0, cnt = 0;
      for (let oi = 0; oi < 8; oi++) {
        const dx = (oi === 0 || oi === 3 || oi === 5) ? -1 : ((oi === 2 || oi === 4 || oi === 7) ? 1 : 0);
        const dy = oi < 3 ? -1 : (oi > 4 ? 1 : 0);
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
        const npi = pi + offs[oi];
        if (valid[npi]) {
          const ni = npi * 4;
          r += dst[ni];
          g += dst[ni + 1];
          b += dst[ni + 2];
          cnt++;
        } else if (!queued[npi]) {
          queued[npi] = 1;
          nextFrontier.push(npi);
        }
      }
      if (cnt > 0) {
        const i = pi * 4;
        dst[i] = (r / cnt + 0.5) | 0;
        dst[i + 1] = (g / cnt + 0.5) | 0;
        dst[i + 2] = (b / cnt + 0.5) | 0;
        filled.push(pi);
      }
    }
    for (let i = 0; i < filled.length; i++) valid[filled[i]] = 1;
    frontier = nextFrontier;
  }
  // Fill any remaining distant transparent pixels with sensible neutral
  const fr = isNormal ? 128 : 82;
  const fg = isNormal ? 128 : 114;
  const fb = isNormal ? 255 : 48;
  for (let pi = 0; pi < n; pi++) {
    if (!valid[pi]) {
      const i = pi * 4;
      dst[i] = fr;
      dst[i + 1] = fg;
      dst[i + 2] = fb;
    }
  }
  return dst;
}

function flipRowsRgba(src, w, h) {
  const out = new Uint8Array(w * h * 4);
  const rowBytes = w * 4;
  for (let y = 0; y < h; y++) {
    const sOff = (h - 1 - y) * rowBytes;
    const dOff = y * rowBytes;
    out.set(src.subarray(sOff, sOff + rowBytes), dOff);
  }
  return out;
}

function tileCoverage(rgba, w, tx, ty, tileW, alphaRef) {
  let pass = 0;
  const total = tileW * tileW;
  const x0 = tx * tileW;
  const y0 = ty * tileW;
  for (let y = y0; y < y0 + tileW; y++) {
    const row = y * w;
    for (let x = x0; x < x0 + tileW; x++) {
      if (rgba[(row + x) * 4 + 3] >= alphaRef) pass++;
    }
  }
  return pass / Math.max(1, total);
}

function scaleTileAlphaCoverage(rgba, w, tx, ty, tileW, targetCov, alphaRef) {
  if (targetCov <= 0.001) return;
  const x0 = tx * tileW;
  const y0 = ty * tileW;
  const total = tileW * tileW;
  let lo = 0.65, hi = 2.6;
  for (let it = 0; it < 7; it++) {
    const mid = 0.5 * (lo + hi);
    let pass = 0;
    const thresh = alphaRef / mid;
    for (let y = y0; y < y0 + tileW; y++) {
      const row = y * w;
      for (let x = x0; x < x0 + tileW; x++) {
        if (rgba[(row + x) * 4 + 3] >= thresh) pass++;
      }
    }
    if (pass / total < targetCov) lo = mid;
    else hi = mid;
  }
  const k = 0.5 * (lo + hi);
  for (let y = y0; y < y0 + tileW; y++) {
    const row = y * w;
    for (let x = x0; x < x0 + tileW; x++) {
      const idx = (row + x) * 4 + 3;
      rgba[idx] = clamp(Math.round(rgba[idx] * k), 0, 255);
    }
  }
}

function buildAtlasMipmaps(baseAlbedo, baseNormal, size, gridN, alphaRef) {
  // Compute mip-0 reference coverage per tile
  const baseTileW = size / gridN;
  const refCov = new Float32Array(gridN * gridN);
  for (let ty = 0; ty < gridN; ty++) {
    for (let tx = 0; tx < gridN; tx++) {
      refCov[ty * gridN + tx] = tileCoverage(baseAlbedo, size, tx, ty, baseTileW, alphaRef);
    }
  }

  const albedoMips = [{ data: baseAlbedo, width: size, height: size }];
  const normalMips = [{ data: baseNormal, width: size, height: size }];

  let prevA = baseAlbedo;
  let prevN = baseNormal;
  let prevW = size;

  while (prevW > 1) {
    const w = prevW >> 1;
    const nextA = new Uint8Array(w * w * 4);
    const nextN = new Uint8Array(w * w * 4);

    for (let y = 0; y < w; y++) {
      const sy = y << 1;
      for (let x = 0; x < w; x++) {
        const sx = x << 1;
        const i00 = (sy * prevW + sx) * 4;
        const i10 = (sy * prevW + sx + 1) * 4;
        const i01 = ((sy + 1) * prevW + sx) * 4;
        const i11 = ((sy + 1) * prevW + sx + 1) * 4;

        const a00 = prevA[i00 + 3], a10 = prevA[i10 + 3], a01 = prevA[i01 + 3], a11 = prevA[i11 + 3];
        const aSum = a00 + a10 + a01 + a11;
        const di = (y * w + x) * 4;

        if (aSum > 0) {
          // Alpha-weighted RGB downsample (no sky bleed!)
          nextA[di] = Math.round((prevA[i00] * a00 + prevA[i10] * a10 + prevA[i01] * a01 + prevA[i11] * a11) / aSum);
          nextA[di + 1] = Math.round((prevA[i00 + 1] * a00 + prevA[i10 + 1] * a10 + prevA[i01 + 1] * a01 + prevA[i11 + 1] * a11) / aSum);
          nextA[di + 2] = Math.round((prevA[i00 + 2] * a00 + prevA[i10 + 2] * a10 + prevA[i01 + 2] * a01 + prevA[i11 + 2] * a11) / aSum);
          nextA[di + 3] = Math.round(aSum * 0.25);

          // Alpha-weighted normal vector downsample + renormalize
          let nx = ((prevN[i00] - 127.5) * a00 + (prevN[i10] - 127.5) * a10 + (prevN[i01] - 127.5) * a01 + (prevN[i11] - 127.5) * a11) / aSum;
          let ny = ((prevN[i00 + 1] - 127.5) * a00 + (prevN[i10 + 1] - 127.5) * a10 + (prevN[i01 + 1] - 127.5) * a01 + (prevN[i11 + 1] - 127.5) * a11) / aSum;
          let nz = ((prevN[i00 + 2] - 127.5) * a00 + (prevN[i10 + 2] - 127.5) * a10 + (prevN[i01 + 2] - 127.5) * a01 + (prevN[i11 + 2] - 127.5) * a11) / aSum;
          const nLen = Math.hypot(nx, ny, nz) || 1;
          nx /= nLen; ny /= nLen; nz /= nLen;
          nextN[di] = clamp(Math.round((nx * 0.5 + 0.5) * 255), 0, 255);
          nextN[di + 1] = clamp(Math.round((ny * 0.5 + 0.5) * 255), 0, 255);
          nextN[di + 2] = clamp(Math.round((nz * 0.5 + 0.5) * 255), 0, 255);
          nextN[di + 3] = 255;
        } else {
          nextA[di] = (prevA[i00] + prevA[i10] + prevA[i01] + prevA[i11]) >> 2;
          nextA[di + 1] = (prevA[i00 + 1] + prevA[i10 + 1] + prevA[i01 + 1] + prevA[i11 + 1]) >> 2;
          nextA[di + 2] = (prevA[i00 + 2] + prevA[i10 + 2] + prevA[i01 + 2] + prevA[i11 + 2]) >> 2;
          nextA[di + 3] = 0;

          nextN[di] = 128;
          nextN[di + 1] = 128;
          nextN[di + 2] = 255;
          nextN[di + 3] = 255;
        }
      }
    }

    // Preserve per-tile alpha coverage down to 4x4 per tile so trees never thin out at distance
    const curTileW = w / gridN;
    if (curTileW >= 4) {
      for (let ty = 0; ty < gridN; ty++) {
        for (let tx = 0; tx < gridN; tx++) {
          scaleTileAlphaCoverage(nextA, w, tx, ty, curTileW, refCov[ty * gridN + tx], alphaRef);
        }
      }
    }

    albedoMips.push({ data: nextA, width: w, height: w });
    normalMips.push({ data: nextN, width: w, height: w });
    prevA = nextA;
    prevN = nextN;
    prevW = w;
  }

  return { albedoMips, normalMips };
}

// ---------------------------------------------------------------------------
// 4x4 (16-tile) Branchlet & Needle Atlas specification
//   Row 0 (0..3): Broadleaf primary sprays (oak-lobed, woodland-ovate, airy-birch, sunlit-terminal)
//   Row 1 (4..7): Broadleaf secondary sprays (wide fan, slender swept, young bright, lush mid-crown)
//   Row 2 (8..11): Conifer sprays (spruce primary, spruce airy lateral, pine needle cluster, spruce leader)
//   Row 3 (12..15): Shrub & hedge sprays (woodland shrub, roadside scrub, clipped boxwood hedge, lacy accent)
// ---------------------------------------------------------------------------

// Natural broadcast European forest chlorophyll palette (sRGB, matched to olive-emerald grass #455e2c..#5c753a, zero neon yellow)
const BROAD_PAL_RICH = [
  [78, 114, 62],
  [88, 124, 68],
  [96, 132, 74],
  [70, 106, 58],
  [100, 132, 76],
];
const BROAD_PAL_BRIGHT = [
  [86, 122, 66],
  [96, 132, 74],
  [104, 140, 80],
  [80, 116, 66],
  [108, 140, 84],
];
const BROAD_PAL_DEEP = [
  [60, 96, 54],
  [70, 106, 60],
  [78, 114, 66],
  [54, 88, 50],
];

const TILE_SPECS = [
  // Row 0: Broadleaf primary — crisp 26..40-leaf botanical branchlets on forked woody twigs
  { kind: 'broad', seed: 101, style: 'lobed', forks: 5, shootLen: 0.48, leavesPerShoot: 6, leafLen: 0.235, leafAspect: 0.64, palette: BROAD_PAL_RICH },
  { kind: 'broad', seed: 102, style: 'ovate', forks: 5, shootLen: 0.47, leavesPerShoot: 7, leafLen: 0.218, leafAspect: 0.60, palette: BROAD_PAL_RICH, flipSide: true },
  { kind: 'broad', seed: 103, style: 'birch', forks: 6, shootLen: 0.46, leavesPerShoot: 7, leafLen: 0.185, leafAspect: 0.72, palette: BROAD_PAL_BRIGHT },
  { kind: 'broad', seed: 104, style: 'ovate', forks: 5, shootLen: 0.46, leavesPerShoot: 6, leafLen: 0.228, leafAspect: 0.62, palette: BROAD_PAL_BRIGHT, flipSide: true },
  // Row 1: Broadleaf secondary — generous spreading fans & sunlit outer bough sprays
  { kind: 'broad', seed: 201, style: 'lobed', forks: 6, shootLen: 0.49, leavesPerShoot: 6, leafLen: 0.226, leafAspect: 0.66, palette: BROAD_PAL_RICH, flipSide: true },
  { kind: 'broad', seed: 202, style: 'lance', forks: 5, shootLen: 0.48, leavesPerShoot: 7, leafLen: 0.220, leafAspect: 0.45, palette: BROAD_PAL_RICH },
  { kind: 'broad', seed: 203, style: 'birch', forks: 5, shootLen: 0.47, leavesPerShoot: 7, leafLen: 0.195, leafAspect: 0.66, palette: BROAD_PAL_BRIGHT, flipSide: true },
  { kind: 'broad', seed: 204, style: 'ovate', forks: 6, shootLen: 0.48, leavesPerShoot: 7, leafLen: 0.222, leafAspect: 0.65, palette: BROAD_PAL_DEEP },
  // Row 2: Conifer sprays — cool alpine spruce & pine needle fans (desaturated blue-emerald, zero yellow cast)
  { kind: 'conifer', seed: 301, coniferKind: 'spruce', innerCol: [38, 68, 46], midCol: [56, 94, 60], tipCol: [78, 116, 74] },
  { kind: 'conifer', seed: 302, coniferKind: 'spruce', innerCol: [42, 72, 50], midCol: [60, 98, 64], tipCol: [84, 122, 78] },
  { kind: 'conifer', seed: 303, coniferKind: 'pine', innerCol: [44, 74, 48], midCol: [64, 100, 62], tipCol: [88, 122, 76] },
  { kind: 'conifer', seed: 304, coniferKind: 'spruce', innerCol: [40, 70, 48], midCol: [60, 98, 62], tipCol: [86, 124, 78] },
  // Row 3: Shrub & clipped boxwood hedge sprays
  { kind: 'broad', seed: 401, style: 'ovate', forks: 6, shootLen: 0.48, leavesPerShoot: 7, leafLen: 0.205, leafAspect: 0.64, palette: BROAD_PAL_RICH },
  { kind: 'broad', seed: 402, style: 'birch', forks: 5, shootLen: 0.46, leavesPerShoot: 7, leafLen: 0.185, leafAspect: 0.62, palette: BROAD_PAL_DEEP, flipSide: true },
  { kind: 'broad', seed: 403, style: 'boxwood', forks: 7, shootLen: 0.50, leavesPerShoot: 9, leafLen: 0.155, leafAspect: 0.78, palette: BROAD_PAL_RICH },
  { kind: 'broad', seed: 404, style: 'ovate', forks: 5, shootLen: 0.46, leavesPerShoot: 6, leafLen: 0.198, leafAspect: 0.62, palette: BROAD_PAL_BRIGHT },
];

export const ATLAS_GRID = 4;

// Note on UV coordinates after flipRowsRgba:
// Canvas tile row `r` (0=top..3=bottom) is flipped vertically into GL V space:
// GL row `vr = (GRID - 1 - r)`. Use `tileUvRect(tileIndex)` everywhere so UVs match 100%!
export function tileUvRect(tileIndex) {
  const col = tileIndex % ATLAS_GRID;
  const canvasRow = Math.floor(tileIndex / ATLAS_GRID);
  const glRow = (ATLAS_GRID - 1) - canvasRow;
  const step = 1 / ATLAS_GRID;
  const pad = 0.0025;
  return {
    u0: col * step + pad,
    u1: (col + 1) * step - pad,
    v0: glRow * step + pad,
    v1: (glRow + 1) * step - pad,
  };
}

function createCanvas2d(size) {
  if (typeof document === 'undefined' || !document.createElement) return null;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext && c.getContext('2d');
  return ctx ? { canvas: c, ctx } : null;
}

export function createSprayAtlas(THREE, { size = 2048 } = {}) {
  const tileSize = size / ATLAS_GRID;
  const aObj = createCanvas2d(size);
  const nObj = createCanvas2d(size);

  // Headless Node fallback when canvas is missing or stubbed
  if (!aObj || !nObj) {
    const dummyA = new THREE.DataTexture(new Uint8Array([72, 108, 48, 255]), 1, 1, THREE.RGBAFormat);
    dummyA.colorSpace = THREE.SRGBColorSpace;
    dummyA.needsUpdate = true;
    const dummyN = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1, THREE.RGBAFormat);
    dummyN.needsUpdate = true;
    return { albedoMap: dummyA, normalMap: dummyN, size: 1 };
  }

  const aCtx = aObj.ctx;
  const nCtx = nObj.ctx;
  aCtx.clearRect(0, 0, size, size);
  nCtx.fillStyle = 'rgb(128,128,255)';
  nCtx.fillRect(0, 0, size, size);

  for (let i = 0; i < TILE_SPECS.length; i++) {
    const col = i % ATLAS_GRID;
    const row = Math.floor(i / ATLAS_GRID);
    const ox = col * tileSize;
    const oy = row * tileSize;
    const spec = TILE_SPECS[i];
    if (spec.kind === 'conifer') {
      paintConiferTile(aCtx, nCtx, ox, oy, tileSize, spec);
    } else {
      paintBroadleafTile(aCtx, nCtx, ox, oy, tileSize, spec);
    }
  }

  const rawA = aCtx.getImageData(0, 0, size, size).data;
  const rawN = nCtx.getImageData(0, 0, size, size).data;

  // Check for Node stub canvas (all zeros)
  let nonZeroAlpha = 0;
  for (let i = 3; i < rawA.length; i += 64) {
    if (rawA[i] > 0) { nonZeroAlpha = 1; break; }
  }
  if (!nonZeroAlpha) {
    const dummyA = new THREE.DataTexture(new Uint8Array([72, 108, 48, 255]), 1, 1, THREE.RGBAFormat);
    dummyA.colorSpace = THREE.SRGBColorSpace;
    dummyA.needsUpdate = true;
    const dummyN = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1, THREE.RGBAFormat);
    dummyN.needsUpdate = true;
    return { albedoMap: dummyA, normalMap: dummyN, size: 1 };
  }

  // Copy alpha mask onto normal image for clean dilation, flip rows into GL UV space (+V upward)
  const normWithAlpha = new Uint8Array(rawN);
  for (let i = 3; i < normWithAlpha.length; i += 4) normWithAlpha[i] = rawA[i];

  const dilatedA = flipRowsRgba(dilateRgbaEdges(rawA, size, size, 6, false), size, size);
  const dilatedN = flipRowsRgba(dilateRgbaEdges(normWithAlpha, size, size, 6, true), size, size);
  for (let i = 3; i < dilatedN.length; i += 4) dilatedN[i] = 255;

  const { albedoMips, normalMips } = buildAtlasMipmaps(dilatedA, dilatedN, size, ATLAS_GRID, 108);

  const albedoMap = new THREE.DataTexture(albedoMips[0].data, size, size, THREE.RGBAFormat);
  albedoMap.mipmaps = albedoMips;
  albedoMap.generateMipmaps = false;
  albedoMap.colorSpace = THREE.SRGBColorSpace;
  albedoMap.minFilter = THREE.LinearMipmapLinearFilter;
  albedoMap.magFilter = THREE.LinearFilter;
  albedoMap.wrapS = THREE.ClampToEdgeWrapping;
  albedoMap.wrapT = THREE.ClampToEdgeWrapping;
  albedoMap.anisotropy = 4;
  albedoMap.flipY = false;
  albedoMap.needsUpdate = true;

  const normalMap = new THREE.DataTexture(normalMips[0].data, size, size, THREE.RGBAFormat);
  normalMap.mipmaps = normalMips;
  normalMap.generateMipmaps = false;
  normalMap.minFilter = THREE.LinearMipmapLinearFilter;
  normalMap.magFilter = THREE.LinearFilter;
  normalMap.wrapS = THREE.ClampToEdgeWrapping;
  normalMap.wrapT = THREE.ClampToEdgeWrapping;
  normalMap.anisotropy = 4;
  normalMap.flipY = false;
  normalMap.needsUpdate = true;

  return { albedoMap, normalMap, size };
}

// ---------------------------------------------------------------------------
// Seamlessly tileable procedural bark generator (albedo + height-derived normals)
// ---------------------------------------------------------------------------

function hash2Periodic(ix, iy, px, py, seed) {
  const x = ((ix % px) + px) % px;
  const y = ((iy % py) + py) % py;
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function periodicValueNoise(u, v, px, py, seed) {
  const fx = u * px;
  const fy = v * py;
  const ix = Math.floor(fx);
  const iy = Math.floor(fy);
  const tx = fx - ix;
  const ty = fy - iy;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);
  const n00 = hash2Periodic(ix, iy, px, py, seed);
  const n10 = hash2Periodic(ix + 1, iy, px, py, seed);
  const n01 = hash2Periodic(ix, iy + 1, px, py, seed);
  const n11 = hash2Periodic(ix + 1, iy + 1, px, py, seed);
  return lerp(lerp(n00, n10, sx), lerp(n01, n11, sx), sy);
}

function fbmPeriodic(u, v, px, py, octaves, seed) {
  let sum = 0, amp = 0.5, norm = 0;
  let fx = px, fy = py;
  for (let o = 0; o < octaves; o++) {
    sum += amp * periodicValueNoise(u, v, fx, fy, seed + o * 37);
    norm += amp;
    amp *= 0.5;
    fx <<= 1;
    fy <<= 1;
  }
  return sum / norm;
}

function synthesizeBarkPair(THREE, size, kind) {
  const height = new Float32Array(size * size);
  const albedo = new Uint8Array(size * size * 4);
  const normal = new Uint8Array(size * size * 4);
  const rough = new Uint8Array(size * size * 4);
  const isConifer = kind === 'conifer';

  // Weathered European oak/beech & spruce/pine bark (fissured dark grooves + legible warm grey-brown ridges)
  const deepCol = isConifer ? [72, 52, 38] : [68, 58, 48];
  const plateCol = isConifer ? [146, 108, 80] : [138, 122, 104];
  const hiCol = isConifer ? [176, 134, 102] : [168, 152, 134];
  const mossCol = [80, 102, 66];

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      // Domain-warped vertical bark fissures
      const warpU = u + (fbmPeriodic(u, v, 4, 4, 3, isConifer ? 701 : 501) - 0.5) * (isConifer ? 0.08 : 0.11);
      const warpV = v + (fbmPeriodic(u, v, 4, 4, 2, isConifer ? 709 : 509) - 0.5) * 0.04;

      const primaryRidge = fbmPeriodic(warpU, warpV, 16, 4, 4, isConifer ? 719 : 519);
      const fineFiber = fbmPeriodic(warpU, warpV, 32, 8, 3, isConifer ? 733 : 533);
      const plateBreak = fbmPeriodic(u, v, 8, 12, 3, isConifer ? 743 : 543);

      // Sharp dark fissures carved between raised bark plates
      const ridgeVal = Math.abs(primaryRidge * 2.0 - 1.0);
      const plate = clamp(Math.pow(1.0 - ridgeVal, isConifer ? 0.65 : 0.72), 0, 1);
      const horizontalCrack = isConifer
        ? clamp(1.0 - Math.pow(Math.max(0, 0.24 - Math.abs(plateBreak - 0.5)) / 0.24, 1.8) * 0.65, 0.35, 1.0)
        : clamp(1.0 - Math.pow(Math.max(0, 0.14 - Math.abs(plateBreak - 0.5)) / 0.14, 2.0) * 0.45, 0.55, 1.0);

      const h = clamp(plate * horizontalCrack * 0.75 + fineFiber * 0.25, 0, 1);
      height[y * size + x] = h;

      // Color blend from deep dark fissure -> warm plate -> weathered outer ridge
      let r, g, b;
      if (h < 0.5) {
        const t = h * 2.0;
        r = lerp(deepCol[0], plateCol[0], t);
        g = lerp(deepCol[1], plateCol[1], t);
        b = lerp(deepCol[2], plateCol[2], t);
      } else {
        const t = (h - 0.5) * 2.0;
        r = lerp(plateCol[0], hiCol[0], t);
        g = lerp(plateCol[1], hiCol[1], t);
        b = lerp(plateCol[2], hiCol[2], t);
      }

      // Subtle natural moss/lichen flecks on raised plates
      const lichen = fbmPeriodic(u, v, 6, 6, 3, isConifer ? 811 : 611);
      if (lichen > 0.66 && h > 0.45) {
        const m = clamp((lichen - 0.66) * 1.4, 0, 0.34);
        r = lerp(r, mossCol[0], m);
        g = lerp(g, mossCol[1], m);
        b = lerp(b, mossCol[2], m);
      }

      const i = (y * size + x) * 4;
      albedo[i] = clamp(Math.round(r), 0, 255);
      albedo[i + 1] = clamp(Math.round(g), 0, 255);
      albedo[i + 2] = clamp(Math.round(b), 0, 255);
      albedo[i + 3] = 255;

      // Bark roughness: deep fissures & lichen are matte (~0.97), raised bark ridges subtly smoother (~0.76)
      const rVal = clamp(Math.round((0.97 - h * 0.21 + (lichen > 0.66 ? 0.08 : 0.0)) * 255), 175, 252);
      rough[i] = rVal;
      rough[i + 1] = rVal;
      rough[i + 2] = rVal;
      rough[i + 3] = 255;
    }
  }

  // Sobel tangent normal map from heightfield (seamless wrap)
  const strength = isConifer ? 3.8 : 4.4;
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const dx = (height[y * size + xp] - height[y * size + xm]) * strength;
      const dy = (height[yp * size + x] - height[ym * size + x]) * strength;
      const nx = -dx;
      const ny = -dy;
      const nz = 1.0;
      const len = Math.hypot(nx, ny, nz) || 1;
      const i = (y * size + x) * 4;
      normal[i] = clamp(Math.round(((nx / len) * 0.5 + 0.5) * 255), 0, 255);
      normal[i + 1] = clamp(Math.round(((ny / len) * 0.5 + 0.5) * 255), 0, 255);
      normal[i + 2] = clamp(Math.round(((nz / len) * 0.5 + 0.5) * 255), 0, 255);
      normal[i + 3] = 255;
    }
  }

  const albedoMap = new THREE.DataTexture(albedo, size, size, THREE.RGBAFormat);
  albedoMap.colorSpace = THREE.SRGBColorSpace;
  albedoMap.wrapS = THREE.RepeatWrapping;
  albedoMap.wrapT = THREE.RepeatWrapping;
  albedoMap.minFilter = THREE.LinearMipmapLinearFilter;
  albedoMap.magFilter = THREE.LinearFilter;
  albedoMap.generateMipmaps = true;
  albedoMap.anisotropy = 4;
  albedoMap.needsUpdate = true;

  const normalMap = new THREE.DataTexture(normal, size, size, THREE.RGBAFormat);
  normalMap.wrapS = THREE.RepeatWrapping;
  normalMap.wrapT = THREE.RepeatWrapping;
  normalMap.minFilter = THREE.LinearMipmapLinearFilter;
  normalMap.magFilter = THREE.LinearFilter;
  normalMap.generateMipmaps = true;
  normalMap.anisotropy = 4;
  normalMap.needsUpdate = true;

  const roughnessMap = new THREE.DataTexture(rough, size, size, THREE.RGBAFormat);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.minFilter = THREE.LinearMipmapLinearFilter;
  roughnessMap.magFilter = THREE.LinearFilter;
  roughnessMap.generateMipmaps = true;
  roughnessMap.anisotropy = 4;
  roughnessMap.needsUpdate = true;

  return { albedoMap, normalMap, roughnessMap };
}

let _cachedTexturePack = null;

export function getProceduralFloraTextures(THREE, { atlasSize = 1024, barkSize = 256 } = {}) {
  if (_cachedTexturePack && _cachedTexturePack.atlasSize === atlasSize && _cachedTexturePack.barkSize === barkSize) {
    return _cachedTexturePack;
  }
  const atlas = createSprayAtlas(THREE, { size: atlasSize });
  const barkBroadleaf = synthesizeBarkPair(THREE, barkSize, 'broadleaf');
  const barkConifer = synthesizeBarkPair(THREE, barkSize, 'conifer');
  _cachedTexturePack = {
    atlasSize,
    barkSize,
    foliageAlbedo: atlas.albedoMap,
    foliageNormal: atlas.normalMap,
    barkBroadleafAlbedo: barkBroadleaf.albedoMap,
    barkBroadleafNormal: barkBroadleaf.normalMap,
    barkBroadleafRoughness: barkBroadleaf.roughnessMap,
    barkConiferAlbedo: barkConifer.albedoMap,
    barkConiferNormal: barkConifer.normalMap,
    barkConiferRoughness: barkConifer.roughnessMap,
    dispose() {
      atlas.albedoMap.dispose();
      atlas.normalMap.dispose();
      barkBroadleaf.albedoMap.dispose();
      barkBroadleaf.normalMap.dispose();
      barkBroadleaf.roughnessMap.dispose();
      barkConifer.albedoMap.dispose();
      barkConifer.normalMap.dispose();
      barkConifer.roughnessMap.dispose();
      _cachedTexturePack = null;
    },
  };
  return _cachedTexturePack;
}
