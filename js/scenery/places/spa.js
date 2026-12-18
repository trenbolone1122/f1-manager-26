// Circuit de Spa-Francorchamps: iconic La Source timing & race control tower,
// Ardennes terraced paddock & hospitality complex, Endurance paddock terraces,
// authentic Belgian bluestone & dark-slate chalets, and Eau Rouge / Raidillon hillside surroundings.
import { localFrame, matOf, roofPlant, canopyRoof } from '../landmark-kit.js';

function safePlace(ctx, x, z, r) {
  return ctx.clearOfTrack(x, z, r, 4);
}

// Corner-exact rotated-rectangle reserve so no trunk (<3 m) or conifer/broadleaf crown intersects walls, eaves, or canopies.
function reserveRect(kit, x, z, w, d, rot, pad = 3) {
  const sn = Math.sin(rot), cs = Math.cos(rot);
  const cell = Math.max(8, Math.min(16, Math.min(w, d)));
  const nx = Math.max(1, Math.ceil(w / cell)), nz = Math.max(1, Math.ceil(d / cell));
  const sx = w / nx, sz = d / nz, r = 0.5 * Math.hypot(sx, sz) + pad;
  for (let ix = 0; ix < nx; ix++) {
    const lx = ((ix + 0.5) / nx - 0.5) * w;
    for (let iz = 0; iz < nz; iz++) {
      const lz = ((iz + 0.5) / nz - 0.5) * d;
      kit.reserve({ x: x + lx * cs + lz * sn, z: z - lx * sn + lz * cs, r });
    }
  }
}

// Authentic Belgian Ardennes bluestone & dark-slate hillside chalet
// (steep gable roof, stone plinth skirt for Ardennes slopes, corner quoins,
// cantilevered iron balcony, roof dormers, stone chimney stack with terracotta pots)
function addBelgianChalet(kit, x, z, w, d, h, rot, wallCol, roofCol, opts = {}) {
  const isLow = kit.quality === 'low';
  const isHi = kit.quality === 'high';
  const { timber = false, skirt = 2.8, dormerCount = 2 } = opts;

  const b = kit.building({ x, z, w, d, h, rot, style: timber ? 'stucco' : 'stone', color: wallCol, roof: 'none' });
  // Reserve full outer roof-eave + cantilevered balcony envelope with crown clearance for Ardennes conifers/oaks
  reserveRect(kit, x, z, b.w + 4.4, b.d + 4.4, rot, isLow ? 3.5 : 7.0);
  const { pt } = localFrame(x, b.y, z, rot);
  const mMetal = matOf(kit, 'metal');
  const mGlass = matOf(kit, 'glass');

  // Deep Belgian bluestone hillside foundation skirt (prevents floating on steep Ardennes slopes)
  if (!isLow) {
    kit.box({ x, y: b.y - skirt, z, w: b.w + 0.9, d: b.d + 0.9, h: skirt + 1.8, rot, color: '#5b616a', mat:'ashlar', reserve: false });
    kit.box({ x, y: b.y + 1.75, z, w: b.w + 1.15, d: b.d + 1.15, h: 0.28, rot, color: '#8e939b', reserve: false });
  }

  // Moulded cornice eaves slab + steep dark-slate Ardennes gable roof
  kit.box({ x, y: b.top - 0.12, z, w: b.w + 0.9, d: b.d + 0.9, h: 0.34, rot, color: '#d4d0c7', bottom:true, reserve: false });
  const rise = Math.min(5.6, Math.max(3.6, Math.min(b.w, b.d) * 0.28));
  kit.roof({ x, y: b.top + 0.22, z, w: b.w + 2.2, d: b.d + 2.2, rot, kind: 'gable', rise, color: roofCol });

  // Stone chimney stack on ridge (med/high keeps low <= baseline 798t)
  if (!isLow) {
    const [chX, , chZ] = pt(b.w * 0.22, 0, -b.d * 0.18);
    const chBase = b.top + rise * 0.52;
    kit.box({ x: chX, y: chBase, z: chZ, w: 1.45, d: 1.65, h: 3.1, rot, color: '#6f747c', reserve: false });
    kit.box({ x: chX, y: chBase + 3.05, z: chZ, w: 1.75, d: 1.95, h: 0.26, rot, color: '#9aa0a8', reserve: false });
    if (isHi) {
      for (const dz of [-0.36, 0.36]) {
        const [px, , pz] = pt(b.w * 0.22, 0, -b.d * 0.18 + dz);
        kit.cylinder({ x: px, y: chBase + 3.3, z: pz, r: 0.19, h: 0.55, sides: 6, color: '#a85a44', reserve: false });
      }
    }
  }

  if (isLow) return b;

  // Pale bluestone corner quoins or dark-oak half-timbering framing
  const quoinCol = timber ? '#3c3128' : '#c9c6be';
  const qw = timber ? 0.32 : 0.56;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const [qx, qy, qz] = pt(sx * (b.w * 0.5 + 0.04), 1.8, sz * (b.d * 0.5 + 0.04));
      kit.box({ x: qx, y: qy, z: qz, w: qw, d: qw, h: Math.max(2, b.h - 1.9), rot, color: quoinCol, reserve: false });
    }
  }
  if (timber) {
    // Classic Eau Rouge whitewashed chalet dark-oak horizontal stringcourses & vertical studs
    for (let fy = 4.6; fy < b.h - 0.8; fy += 3.2) {
      kit.box({ x, y: b.y + fy, z, w: b.w + 0.28, d: b.d + 0.28, h: 0.26, rot, color: '#3c3128', reserve: false });
    }
    const alongX = b.w >= b.d;
    const span = alongX ? b.w : b.d;
    const nStud = Math.max(3, Math.min(isHi ? 7 : 5, Math.round(span / 3.4)));
    for (let i = 1; i < nStud; i++) {
      const off = (i / nStud - 0.5) * span;
      for (const s of [-1, 1]) {
        const lx = alongX ? off : s * (b.w * 0.5 + 0.08);
        const lz = alongX ? s * (b.d * 0.5 + 0.08) : off;
        const [sx, sy, sz] = pt(lx, 2.0, lz);
        kit.box({ x: sx, y: sy, z: sz, w: 0.22, d: 0.22, h: b.h - 2.1, rot, color: '#3c3128', reserve: false });
      }
    }
  }

  // Timber roof bargeboards & crisp ridge beam (matches kit.roof's default over=0.5 & a>=bz ridge rule)
  const { pt: ptTop } = localFrame(x, b.top + 0.22, z, rot);
  const hwR = b.w * 0.5 + 1.6, hdR = b.d * 0.5 + 1.6;
  const ridgeAlongZ = b.d > b.w;
  if (ridgeAlongZ) {
    kit.beam({ from: ptTop(0, rise, -hdR), to: ptTop(0, rise, hdR), thick: 0.30, color: '#2b3038', mat: mMetal });
    for (const sz of [-1, 1]) {
      kit.beam({ from: ptTop(-hwR, 0.05, sz * hdR), to: ptTop(0, rise, sz * hdR), thick: 0.26, color: '#d8d4ca' });
      kit.beam({ from: ptTop(hwR, 0.05, sz * hdR), to: ptTop(0, rise, sz * hdR), thick: 0.26, color: '#d8d4ca' });
    }
  } else {
    kit.beam({ from: ptTop(-hwR, rise, 0), to: ptTop(hwR, rise, 0), thick: 0.30, color: '#2b3038', mat: mMetal });
    for (const sx of [-1, 1]) {
      kit.beam({ from: ptTop(sx * hwR, 0.05, -hdR), to: ptTop(sx * hwR, rise, 0), thick: 0.26, color: '#d8d4ca' });
      kit.beam({ from: ptTop(sx * hwR, 0.05, hdR), to: ptTop(sx * hwR, rise, 0), thick: 0.26, color: '#d8d4ca' });
    }
  }

  // Cantilevered chalet balcony with wrought-iron balustrade on track-facing side
  const balY = b.y + Math.max(4.0, b.h * 0.46);
  const balSide = ridgeAlongZ ? 1 : 0;
  const balW = balSide ? 2.1 : b.w * 0.62;
  const balD = balSide ? b.d * 0.56 : 2.1;
  const [bx, , bz] = pt(balSide ? -(b.w * 0.5 + 1.0) : 0, 0, balSide ? 0 : -(b.d * 0.5 + 1.0));
  kit.box({ x: bx, y: balY, z: bz, w: balW, d: balD, h: 0.28, rot, color: timber ? '#4a3a2d' : '#7c818a', reserve: false });
  kit.box({ x: bx, y: balY + 0.28, z: bz, w: balW - 0.14, d: balD - 0.14, h: 0.86, rot, color: '#6b8aa2', mat: mGlass, reserve: false });
  kit.box({ x: bx, y: balY + 1.14, z: bz, w: balW + 0.08, d: balD + 0.08, h: 0.10, rot, color: '#2c3138', mat: mMetal, reserve: false });

  // Slate pitched dormer windows along the long roof slopes (high)
  if (isHi && dormerCount > 0) {
    const nD = Math.min(3, dormerCount);
    const longSpan = ridgeAlongZ ? b.d : b.w;
    for (let i = 0; i < nD; i++) {
      const f = nD === 1 ? 0 : (i / (nD - 1) - 0.5) * 0.56;
      for (const side of [-1, 1]) {
        const lx = ridgeAlongZ ? side * (b.w * 0.28) : f * longSpan;
        const lz = ridgeAlongZ ? f * longSpan : side * (b.d * 0.28);
        const [dx, dy, dz] = ptTop(lx, rise * 0.34, lz);
        kit.box({ x: dx, y: dy, z: dz, w: 2.2, d: 2.2, h: 1.9, rot, color: '#d6d2c8', reserve: false });
        kit.box({ x: dx, y: dy + 0.35, z: dz, w: ridgeAlongZ ? 2.32 : 1.35, d: ridgeAlongZ ? 1.35 : 2.32, h: 1.1, rot, color: '#45647c', mat: mGlass, reserve: false });
        kit.roof({ x: dx, y: dy + 1.9, z: dz, w: 2.7, d: 2.7, rot, kind: 'gable', rise: 0.95, color: roofCol });
      }
    }
  }
  return b;
}

// Upgraded Ardennes Paddock & Endurance Hospitality Pavilion
// (pilastered glass/bluestone facade, horizontal sunshade floor plates, V-column canopy, glass balustrade, rooftop plant)
function addArdennesPavilion(kit, x, z, w, d, h, rot, style, col, accent, opts = {}) {
  const isLow = kit.quality === 'low';
  const isHi = kit.quality === 'high';
  const { skirt = 3.2, helipad = false } = opts;

  const b = kit.building({ x, z, w, d, h, rot, style, color: col, roof: 'flat', roofColor: '#424850' });
  // Reserve full cantilevered canopyRoof envelope (overW 3.6, overD 2.6) + Ardennes crown margin
  reserveRect(kit, x, z, b.w + 7.6, b.d + 5.6, rot, isLow ? 3.5 : 7.5);
  const mMetal = matOf(kit, 'metal');

  if (isLow) {
    // Lean low-tier overhang cap: stays strictly under baseline 798t / 6c on phone
    kit.box({ x, y: b.top + 0.3, z, w: b.w + 2.8, d: b.d + 2.2, h: 0.85, rot, color: accent, mat: mMetal, reserve: false });
    return b;
  }

  const { pt } = localFrame(x, b.y, z, rot);
  // Deep Belgian bluestone retaining plinth skirt so terraced paddock hugs Spa's slope
  kit.box({ x, y: b.y - skirt, z, w: b.w + 1.2, d: b.d + 1.2, h: skirt + 1.6, rot, color: '#565c66', reserve: false });

  // Horizontal projected floor-plate brise-soleil ledges & dark-steel vertical structural piers
  const nFloors = Math.max(2, Math.floor(b.h / 4.4));
  for (let f = 1; f < nFloors; f++) {
    const fy = (f / nFloors) * b.h;
    kit.box({ x, y: b.y + fy, z, w: b.w + 0.95, d: b.d + 0.65, h: 0.34, rot, color: '#363c44', mat: mMetal, reserve: false });
  }
  const nPiers = Math.max(3, Math.min(isHi ? 7 : 5, Math.round(b.d / 6.2) + 1));
  for (let i = 0; i < nPiers; i++) {
    const fz = nPiers <= 1 ? 0 : (i / (nPiers - 1) - 0.5) * (b.d - 0.8);
    for (const sx of [-1, 1]) {
      const [px, py, pz] = pt(sx * (b.w * 0.5 + 0.14), 1.4, fz);
      kit.box({ x: px, y: py, z: pz, w: 0.36, d: 0.42, h: b.h - 1.2, rot, color: '#2f353e', mat: mMetal, reserve: false });
    }
  }

  // Cantilevered Ardennes rain canopy terrace (V-braced steel columns, purlins, glass railing, crimson fascia)
  canopyRoof(kit, {
    x, y: b.top, z, w: b.w, d: b.d, rot,
    clearH: 3.2, overW: 3.6, overD: 2.6,
    roofColor: '#3c424c', soffitColor: '#282d35', accentColor: accent, colColor: '#2e343d',
    railing: true, vColumns: true, nightWash: false,
  });

  // Rooftop mechanical enclosures & HVAC chillers on top of canopy deck (high)
  if (isHi) {
    roofPlant(kit, {
      x, y: b.top + 4.18, z, w: b.w + 1.4, d: b.d + 0.8, rot,
      parapet: false, plantColor: '#8d949e', accentColor: accent, helipad,
    });
  }
  return b;
}

// Hero Landmark: Iconic La Source Pit-Exit Timing & Race Control Tower
// (stepped bluestone plinth, vertical pilasters & LED position board column, cantilevered 360°
// mullioned control bridge with wrap-around balcony & brise-soleil visors, steep slate dormer crown & lattice spire)
function buildLaSourceTower(kit, x, z, rot) {
  const isLow = kit.quality === 'low';
  const isHi = kit.quality === 'high';
  const mMetal = matOf(kit, 'metal');
  const mGlass = matOf(kit, 'glass');

  const w = 11.6, d = 13.6, h = 28.0;
  const b = kit.building({ x, z, w, d, h, rot, style: 'stone', color: '#9ca2aa', roof: 'flat', roofColor: '#363c44' });
  // Reserve full cantilevered control deck + slate eaves + entrance canopy envelope
  reserveRect(kit, x, z, 18.8, 20.4, rot, isLow ? 3.5 : 7.0);

  if (isLow) {
    kit.box({ x, y: b.top - 1.6, z, w: 12.6, d: 14.6, h: 1.8, rot, color: '#be2d28', mat: mMetal, reserve: false });
    kit.box({ x, y: b.top + 0.4, z, w: 14.8, d: 16.4, h: 4.6, rot, color: '#567c98', mat: mGlass, reserve: false });
    kit.roof({ x, y: b.top + 5.0, z, w: 16.0, d: 17.6, rot, kind: 'hip', rise: 4.0, color: '#343a43' });
    kit.beam({ from: [x, b.top + 8.8, z], to: [x, b.top + 18.0, z], thick: 0.38, color: '#cfd4dc', mat: mMetal });
    return b;
  }

  const { pt } = localFrame(x, b.y, z, rot);

  // 1. Heavy Belgian bluestone plinth skirt + chamfered reception base & cantilevered entrance canopy
  kit.box({ x, y: b.y - 3.0, z, w: w + 2.4, d: d + 2.4, h: 6.4, rot, color: '#565c66', reserve: false });
  kit.box({ x, y: b.y + 3.4, z, w: w + 2.8, d: d + 2.8, h: 0.42, rot, color: '#c8c4bc', reserve: false });
  const [enX, , enZ] = pt(-(w * 0.5 + 1.5), 0, 0);
  kit.box({ x: enX, y: b.y + 4.1, z: enZ, w: 2.8, d: 6.6, h: 0.34, rot, color: '#2c323a', mat: mMetal, reserve: false });
  kit.box({ x: enX, y: b.y + 4.44, z: enZ, w: 2.9, d: 6.7, h: 0.18, rot, color: '#c22b26', mat: mMetal, reserve: false });

  // 2. Corner chamfered bluestone pilasters + horizontal floor stringcourses + intermediate mullions
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const [px, py, pz] = pt(sx * (w * 0.5 + 0.12), 3.4, sz * (d * 0.5 + 0.12));
      kit.box({ x: px, y: py, z: pz, w: 0.92, d: 0.92, h: h - 3.2, rot, color: '#c6c9cf', reserve: false });
      if (isHi) {
        // Dark shadow-gap rib recessed alongside each corner pilaster
        const [rx, ry, rz] = pt(sx * (w * 0.5 + 0.05), 3.6, sz * (d * 0.5 - 0.65));
        kit.box({ x: rx, y: ry, z: rz, w: 0.24, d: 0.26, h: h - 3.6, rot, color: '#343a44', mat: mMetal, reserve: false });
      }
    }
  }
  for (let fy = 7.4; fy < h - 2.6; fy += 4.6) {
    kit.box({ x, y: b.y + fy, z, w: w + 0.72, d: d + 0.72, h: 0.36, rot, color: '#d0d3d8', reserve: false });
  }
  // Intermediate vertical stone ribs along all four shaft faces
  for (const f of [-0.22, 0.22]) {
    for (const sz of [-1, 1]) {
      const [rx, ry, rz] = pt(f * w, 3.6, sz * (d * 0.5 + 0.08));
      kit.box({ x: rx, y: ry, z: rz, w: 0.42, d: 0.34, h: h - 4.0, rot, color: '#b8bcc4', reserve: false });
    }
    for (const sx of [-1, 1]) {
      const [rx, ry, rz] = pt(sx * (w * 0.5 + 0.08), 3.6, f * d);
      kit.box({ x: rx, y: ry, z: rz, w: 0.34, d: 0.42, h: h - 4.0, rot, color: '#b8bcc4', reserve: false });
    }
  }

  // 3. Vertical Race Timing Position Tower Panel (iconic Spa digital timing strip on track-facing & front faces)
  for (const [lx, lz, bw, bd] of [[-(w * 0.5 + 0.28), 0, 0.42, 3.6], [0, d * 0.5 + 0.28, 3.6, 0.42]]) {
    const [tx, ty, tz] = pt(lx, 7.6, lz);
    kit.box({ x: tx, y: ty, z: tz, w: bw, d: bd, h: 17.4, rot, color: '#1d2229', mat: mMetal, reserve: false });
    if (isHi) {
      for (let k = 0; k < 8; k++) {
        const barCol = k < 3 ? '#e8c448' : (k === 3 ? '#d83a2e' : '#dfe4ea');
        const [bx, by, bz] = pt(lx + (lx ? Math.sign(lx) * 0.18 : 0), 8.6 + k * 2.0, lz + (lz ? Math.sign(lz) * 0.18 : 0));
        kit.box({ x: bx, y: by, z: bz, w: lx ? 0.14 : 2.5, d: lz ? 0.14 : 2.5, h: 0.62, rot, color: barCol, mat: mMetal, reserve: false });
      }
    }
  }

  // 4. Stepped Anthracite Shadow Reveal + Bold Belgian Crimson Architectural Collar
  kit.box({ x, y: b.top - 2.35, z, w: w + 1.1, d: d + 1.1, h: 0.52, rot, color: '#262b33', mat: mMetal, reserve: false });
  kit.box({ x, y: b.top - 1.83, z, w: w + 1.6, d: d + 1.6, h: 1.68, rot, color: '#be2a25', mat: mMetal, reserve: false });
  kit.box({ x, y: b.top - 0.15, z, w: w + 1.8, d: d + 1.8, h: 0.32, rot, color: '#ece9e2', mat: mMetal, reserve: false });

  // 5. Cantilevered 360° Race Control Observation Gallery + Diagonal Knee Braces + Wrap-Around Balcony
  const deckY = b.top + 0.17;
  const deckW = 15.8, deckD = 17.4;
  const glW = 14.2, glD = 15.8, glH = 4.9;
  kit.box({ x, y: deckY, z, w: deckW, d: deckD, h: 0.56, rot, color: '#d4d7dc', mat: mMetal, reserve: false });
  kit.box({ x, y: deckY - 0.24, z, w: deckW - 0.5, d: deckD - 0.5, h: 0.24, rot, color: '#2b313a', mat: mMetal, reserve: false });

  // 8 angled steel cantilever knee brackets under the gallery deck
  const { pt: ptDeck } = localFrame(x, deckY, z, rot);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      kit.beam({ from: ptDeck(sx * w * 0.48, -2.5, sz * d * 0.48), to: ptDeck(sx * deckW * 0.47, 0.0, sz * deckD * 0.47), thick: 0.30, color: '#2c323b', mat: mMetal });
    }
    kit.beam({ from: ptDeck(sx * w * 0.48, -2.2, 0), to: ptDeck(sx * deckW * 0.47, 0.0, 0), thick: 0.26, color: '#2c323b', mat: mMetal });
  }
  for (const sz of [-1, 1]) {
    kit.beam({ from: ptDeck(0, -2.2, sz * d * 0.48), to: ptDeck(0, 0.0, sz * deckD * 0.47), thick: 0.26, color: '#2c323b', mat: mMetal });
  }

  // Wrap-around glass observation balustrade + stainless top handrail
  const glY = deckY + 0.56;
  const { pt: ptGl } = localFrame(x, glY, z, rot);
  for (const side of [
    { cx: 0, cz: deckD * 0.48, rw: deckW * 0.96, rd: 0.10 },
    { cx: 0, cz: -deckD * 0.48, rw: deckW * 0.96, rd: 0.10 },
    { cx: deckW * 0.48, cz: 0, rw: 0.10, rd: deckD * 0.96 },
    { cx: -deckW * 0.48, cz: 0, rw: 0.10, rd: deckD * 0.96 },
  ]) {
    const [rx, ry, rz] = ptGl(side.cx, 0, side.cz);
    kit.box({ x: rx, y: ry + 0.10, z: rz, w: side.rw, d: side.rd, h: 0.94, rot, color: '#7ea2bc', mat: mGlass, reserve: false });
    kit.box({ x: rx, y: ry + 1.04, z: rz, w: side.rw + 0.05, d: side.rd + 0.05, h: 0.10, rot, color: '#d8dde4', mat: mMetal, reserve: false });
  }

  // Recessed tinted panoramic Race Control glass drum + crisp vertical mullions + brise-soleil sun visors
  kit.box({ x, y: glY, z, w: glW, d: glD, h: glH, rot, color: '#3f637f', mat: mGlass, reserve: false });
  const mw = isHi ? 6 : 4, md = isHi ? 7 : 4;
  for (let i = 0; i <= mw; i++) {
    const lx = (i / mw - 0.5) * glW;
    for (const sz of [-1, 1]) {
      const [mx, my, mz] = ptGl(lx, 0, sz * (glD * 0.5 + 0.04));
      kit.box({ x: mx, y: my, z: mz, w: 0.18, d: 0.26, h: glH, rot, color: '#242a32', mat: mMetal, reserve: false });
    }
  }
  for (let i = 1; i < md; i++) {
    const lz = (i / md - 0.5) * glD;
    for (const sx of [-1, 1]) {
      const [mx, my, mz] = ptGl(sx * (glW * 0.5 + 0.04), 0, lz);
      kit.box({ x: mx, y: my, z: mz, w: 0.26, d: 0.18, h: glH, rot, color: '#242a32', mat: mMetal, reserve: false });
    }
  }
  // Horizontal mid-transom + projecting sun-shading visor louvre blades around control bridge
  kit.box({ x, y: glY + glH * 0.58, z, w: glW + 0.28, d: glD + 0.28, h: 0.16, rot, color: '#242a32', mat: mMetal, reserve: false });
  kit.box({ x, y: glY + glH - 0.65, z, w: glW + 1.35, d: glD + 1.35, h: 0.14, rot, color: '#39404a', mat: mMetal, reserve: false });
  if (isHi) {
    kit.box({ x, y: glY + glH - 0.28, z, w: glW + 1.65, d: glD + 1.65, h: 0.12, rot, color: '#4c5460', mat: mMetal, reserve: false });
  }

  // 6. Steep Belgian Dark-Slate Crown with Overhanging Eaves, 4 Gables Dormers & Copper Cresting
  const roofY = glY + glH;
  kit.box({ x, y: roofY, z, w: deckW + 0.8, d: deckD + 0.8, h: 0.42, rot, color: '#272d35', mat: mMetal, reserve: false });
  kit.box({ x, y: roofY + 0.42, z, w: deckW + 1.1, d: deckD + 1.1, h: 0.26, rot, color: '#be2a25', mat: mMetal, reserve: false });
  const crownRise = 4.6;
  kit.roof({ x, y: roofY + 0.68, z, w: deckW + 1.0, d: deckD + 1.0, rot, kind: 'hip', rise: crownRise, color: '#313740' });

  // 4 projecting slate clock/ventilation dormers on the steep hipped crown (high)
  if (isHi) {
    const { pt: ptCr } = localFrame(x, roofY + 1.4, z, rot);
    for (const [lx, lz, dw, dd] of [
      [-(deckW * 0.28), 0, 2.2, 2.6],
      [deckW * 0.28, 0, 2.2, 2.6],
      [0, -(deckD * 0.28), 2.6, 2.2],
      [0, deckD * 0.28, 2.6, 2.2],
    ]) {
      const [dx, dy, dz] = ptCr(lx, 0, lz);
      kit.box({ x: dx, y: dy, z: dz, w: dw, d: dd, h: 2.1, rot, color: '#d4d0c6', reserve: false });
      kit.box({ x: dx, y: dy + 0.4, z: dz, w: dw + 0.12, d: dd + 0.12, h: 1.1, rot, color: '#3c5d76', mat: mGlass, reserve: false });
      kit.roof({ x: dx, y: dy + 2.1, z: dz, w: dw + 0.6, d: dd + 0.6, rot, kind: 'gable', rise: 0.95, color: '#2d333c' });
    }
  }

  // Flat copper-rimmed crest deck + Tapered 4-Legged Lattice Telemetry & Broadcast Mast
  const spireBase = roofY + 0.68 + crownRise - 0.15;
  kit.box({ x, y: spireBase, z, w: 3.4, d: 3.8, h: 0.42, rot, color: '#4e5660', mat: mMetal, reserve: false });
  const { pt: ptSp } = localFrame(x, spireBase + 0.42, z, rot);
  const mastH = 11.4;
  // 4 tapered steel lattice corner chords
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      kit.beam({ from: ptSp(sx * 1.15, 0, sz * 1.15), to: ptSp(sx * 0.22, mastH * 0.72, sz * 0.22), thick: 0.18, color: '#cfd4dc', mat: mMetal });
    }
  }
  // Horizontal lattice collar rings & diagonal bracing
  for (const frac of [0.24, 0.48, 0.70]) {
    const r = 1.15 * (1 - frac) + 0.22 * frac;
    const ly = frac * mastH * 0.72;
    kit.box({ x, y: spireBase + 0.42 + ly, z, w: r * 2.1, d: r * 2.1, h: 0.16, rot, color: '#9ca3ad', mat: mMetal, reserve: false });
  }
  // Upper needle pinnacle + microwave relay drums + crimson aviation beacon tip
  kit.beam({ from: ptSp(0, mastH * 0.68, 0), to: ptSp(0, mastH, 0), thick: 0.22, color: '#e2e6ec', mat: mMetal });
  kit.beam({ from: ptSp(-1.8, mastH * 0.56, 0), to: ptSp(1.8, mastH * 0.56, 0), thick: 0.14, color: '#cfd4dc', mat: mMetal });
  const [m1x, m1y, m1z] = ptSp(1.05, mastH * 0.42, 0);
  const [m2x, m2y, m2z] = ptSp(-1.05, mastH * 0.52, 0.3);
  kit.cylinder({ x: m1x, y: m1y, z: m1z, r: 0.52, h: 0.42, sides: 8, color: '#e6eaef', mat: mMetal, reserve: false });
  kit.cylinder({ x: m2x, y: m2y, z: m2z, r: 0.46, h: 0.38, sides: 8, color: '#e6eaef', mat: mMetal, reserve: false });
  kit.cylinder({ x, y: spireBase + 0.42 + mastH, z, r: 0.24, h: 0.45, sides: 8, color: '#e0352b', mat: mMetal, reserve: false });
  return b;
}

// Raidillon Hillside Terraced Viewing & Hospitality Pavilion
// (deep bluestone hillside retaining wall + glazed observation hall + cantilevered slate/crimson roof)
function addRaidillonPavilion(kit, x, z, w, d, h, rot) {
  const isLow = kit.quality === 'low';
  const mMetal = matOf(kit, 'metal');
  const b = kit.building({ x, z, w, d, h, rot, style: 'glass', color: '#6b8da8', roof: 'flat', roofColor: '#3a4048' });
  // Reserve bluestone retaining bastion (w+5.2, d+4.0) + cantilevered canopy (overW 4.4, overD 2.8) + conifer crown margin
  reserveRect(kit, x, z, w + 9.2, d + 6.0, rot, isLow ? 3.5 : 7.5);
  if (isLow) {
    kit.box({ x, y: b.top + 0.2, z, w: w + 2.4, d: d + 2.0, h: 0.6, rot, color: '#363c44', mat: mMetal, reserve: false });
    return b;
  }
  // Stepped Belgian bluestone retaining bastion hugging Raidillon's steep hillside
  kit.box({ x, y: b.y - 6.0, z, w: w + 4.8, d: d + 3.6, h: 7.8, rot, color: '#585e68', reserve: false });
  kit.box({ x, y: b.y + 1.8, z, w: w + 5.2, d: d + 4.0, h: 0.38, rot, color: '#b8b4aa', reserve: false });

  // Vertical dark-timber/steel facade fins
  const { pt } = localFrame(x, b.y, z, rot);
  const nFins = Math.max(4, Math.round(d / 4.2));
  for (let i = 0; i <= nFins; i++) {
    const fz = (i / nFins - 0.5) * (d - 0.6);
    for (const sx of [-1, 1]) {
      const [fx, fy, fzW] = pt(sx * (w * 0.5 + 0.14), 1.8, fz);
      kit.box({ x: fx, y: fy, z: fzW, w: 0.34, d: 0.28, h: h - 1.6, rot, color: '#303640', mat: mMetal, reserve: false });
    }
  }
  canopyRoof(kit, {
    x, y: b.top, z, w, d, rot,
    clearH: 3.0, overW: 4.4, overD: 2.8,
    roofColor: '#363c45', soffitColor: '#252a32', accentColor: '#c22e28', colColor: '#2c323a',
    railing: true, vColumns: true, nightWash: false,
  });
  return b;
}

export default {
  id: 'spa',
  config() {
    return {};
  },
  build(ctx) {
    const { kit, path } = ctx;
    const isLow = kit.quality === 'low';
    const pitSide = path.pit.sign > 0 ? 'L' : 'R';
    const oppSide = pitSide === 'L' ? 'R' : 'L';
    const p0 = ctx.behindWall(0, pitSide, 42);

    // 1. Paddock tarmac terrace behind pit building
    const padC = ctx.behindWall(5, pitSide, 42);
    if (safePlace(ctx, padC.x, padC.z, 18)) {
      kit.decal({ x: padC.x, z: padC.z, w: 46, d: 230, rot: p0.h, color: '#45484e' });
    }

    // 2. Terraced Ardennes Paddock Hospitality & Press Complex behind pit building
    const paddocks = [
      { s: -88, off: 37, w: 14, d: 28, h: 20.5, style: 'glass', col: '#7498b2', accent: '#b8322c' },
      { s: -46, off: 38, w: 16, d: 34, h: 23.0, style: 'stone', col: '#bcb8af', accent: '#3d434c' },
      { s: 0,   off: 39, w: 16, d: 36, h: 24.5, style: 'glass', col: '#6e90ac', accent: '#b8322c', heli: true },
      { s: 46,  off: 38, w: 15, d: 32, h: 22.5, style: 'stone', col: '#aeb2b8', accent: '#3d434c' },
      { s: 86,  off: 37, w: 14, d: 26, h: 20.5, style: 'glass', col: '#769ab4', accent: '#b8322c' },
    ];
    for (const pk of paddocks) {
      const p = ctx.behindWall(pk.s, pitSide, pk.off);
      if (!safePlace(ctx, p.x, p.z, Math.max(pk.w, pk.d) * 0.52)) continue;
      addArdennesPavilion(kit, p.x, p.z, pk.w, pk.d, pk.h, p.h, pk.style, pk.col, pk.accent, {
        skirt: 4.5, helipad: !!pk.heli,
      });
    }

    // 3. Rear Paddock Hospitality Chalets + Hillside Belgian Chalets behind opposite main stands
    for (const ds of [-35, 30]) {
      const p = ctx.behindWall(ds, pitSide, 62);
      if (!safePlace(ctx, p.x, p.z, 20)) continue;
      addBelgianChalet(kit, p.x, p.z, 16, 36, 18.0, p.h, '#b4b7bc', '#393f48', { skirt: 4.0, dormerCount: 3 });
    }
    for (const ds of [-45, 35]) {
      const p = ctx.behindWall(ds, oppSide, 56);
      if (!safePlace(ctx, p.x, p.z, 16)) continue;
      addBelgianChalet(kit, p.x, p.z, 14, 28, 15.0, p.h, '#bcb8ae', '#343a42', { skirt: 3.5, dormerCount: 2 });
    }

    // 4. Iconic Tall La Source Pit-Exit Timing & Race Control Tower (s = +128)
    const ct = ctx.behindWall(128, pitSide, 25);
    if (safePlace(ctx, ct.x, ct.z, 10)) {
      buildLaSourceTower(kit, ct.x, ct.z, ct.h);
    }

    // 5. Endurance Paddock & Media Terraces + Francorchamps Ridge Chalets (Bus Stop sightline)
    const busStopLeft = [
      { x: -212, z: -252, w: 18, d: 44, h: 14.0, rot: -2.84 },
      { x: -242, z: -342, w: 18, d: 40, h: 15.0, rot: -2.84 },
    ];
    for (const bs of busStopLeft) {
      if (!safePlace(ctx, bs.x, bs.z, 22)) continue;
      addArdennesPavilion(kit, bs.x, bs.z, bs.w, bs.d, bs.h, bs.rot, 'glass', '#7498b2', '#c4322b', { skirt: 3.5 });
    }

    // Francorchamps Belgian bluestone & dark-slate hillside chalets along the east ridge
    const chalets = [
      { x: -46, z: -310, w: 20, d: 14, h: 11.5, rot: -2.80, col: '#b8b4aa' },
      { x: -74, z: -408, w: 22, d: 15, h: 12.2, rot: -2.82, col: '#a9adb2' },
      { x: -32, z: -362, w: 18, d: 14, h: 11.0, rot: -2.75, col: '#c4bcb0' },
    ];
    for (const ch of chalets) {
      if (!safePlace(ctx, ch.x, ch.z, 16)) continue;
      addBelgianChalet(kit, ch.x, ch.z, ch.w, ch.d, ch.h, ch.rot, ch.col, '#373d46', { skirt: 3.2, dormerCount: 2 });
    }

    // 6. Iconic Eau Rouge & Raidillon Surroundings (med/high — keeps low strictly <= baseline 6c/798t!)
    if (!isLow) {
      // Historic whitewashed half-timbered Eau Rouge chalet overlooking the Eau Rouge valley dip (68m clear of s=1032)
      if (safePlace(ctx, 175, -675, 16)) {
        addBelgianChalet(kit, 175, -675, 18, 13, 10.8, 0.72, '#e6e1d6', '#333942', {
          timber: true, skirt: 5.2, dormerCount: 2,
        });
      }
      // Iconic inside-crest Raidillon terraced viewing pavilion directly in the Eau Rouge approach sightline (68m clear)
      if (safePlace(ctx, 150, -530, 18)) {
        addRaidillonPavilion(kit, 150, -530, 14, 30, 11.2, 0.52);
      }
      // Raidillon summit hospitality chalet & Kemmel ridge chalet (68m & 89m clear)
      if (safePlace(ctx, 175, -455, 15)) {
        addBelgianChalet(kit, 175, -455, 16, 22, 11.5, 0.20, '#ded9ce', '#343a43', {
          timber: true, skirt: 5.5, dormerCount: 2,
        });
      }
      if (safePlace(ctx, 195, -350, 15)) {
        addBelgianChalet(kit, 195, -350, 18, 14, 10.6, 0.45, '#b8b4aa', '#383e47', {
          skirt: 4.5, dormerCount: 2,
        });
      }
      // East hillside hospitality chalet above Raidillon crest (70m clear) + Eau Rouge west endurance chalet (61m clear)
      if (safePlace(ctx, 320, -450, 16)) {
        addBelgianChalet(kit, 320, -450, 20, 15, 11.4, -2.62, '#c2bdb2', '#353b44', {
          skirt: 5.0, dormerCount: 2,
        });
      }
      if (safePlace(ctx, 60, -610, 15)) {
        addBelgianChalet(kit, 60, -610, 15, 26, 10.8, 0.68, '#b4b8be', '#373d46', {
          skirt: 4.2, dormerCount: 2,
        });
      }
    }
  },
};
