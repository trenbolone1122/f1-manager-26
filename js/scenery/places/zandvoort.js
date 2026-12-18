// Zandvoort place module: Belle-Epoque North Sea Grand Hotel with belvedere cupola,
// stepped-gable Dutch coastal townhouses, dune-crest timber & glass hospitality clubs,
// and slatted-pergola North Sea beach pavilions.
import { localFrame, matOf, roofPlant, canopyRoof, geodesicDome } from '../landmark-kit.js';

// Shared helper: Dutch coastal townhouse with stepped gable (trapgevel), pilasters,
// dormer bays, hooded entrance porch, and brick chimney stack.
function reserveRect(kit, x, z, w, d, rot = 0, pad = 8.5) {
  const sn = Math.sin(rot), cs = Math.cos(rot);
  const cell = Math.max(10, Math.min(18, Math.min(w, d)));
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

function buildDutchTownhouse(kit, ctx, {
  x, z, w, d, h, rot = 0,
  style = 'stone',
  color = '#be6e54',
  roof = 'gable',
  roofColor = '#a8543a',
  trimColor = '#f4f0e6',
  steppedGable = true,
  balcony = false,
}) {
  const r = Math.hypot(w, d) * 0.6;
  if (!ctx.clearOfTrack(x, z, r, 4)) return null;
  reserveRect(kit, x, z, w + 1.0, d + 2.2, rot, 8.5);
  const isLow = kit.quality === 'low';
  const isHi = kit.quality === 'high';

  const b = kit.building({ x, z, w, d, h, rot, style, color, roof, roofColor });
  if (!b || isLow) return b;

  const { pt } = localFrame(x, b.y, z, rot);
  const mMetal = matOf(kit, 'metal');
  const mGlass = matOf(kit, 'glass');
  const hw = b.w * 0.5, hd = b.d * 0.5;
  const roofRise = Math.min(hw, hd) * 0.46;

  // Ground limestone plinth band & mid-storey Dutch datum stringcourse
  kit.box({ x, y: b.y + 0.05, z, w: b.w + 0.42, d: b.d + 0.42, h: 1.25, rot, color: '#cfc8bc', reserve: false });
  kit.box({ x, y: b.y + b.h * 0.48, z, w: b.w + 0.34, d: b.d + 0.34, h: 0.28, rot, color: trimColor, reserve: false });
  // Crisp overhanging Dutch white cornice frieze under the eaves
  kit.box({ x, y: b.top - 0.16, z, w: b.w + 0.68, d: b.d + 0.68, h: 0.36, rot, color: trimColor, reserve: false });

  // Vertical corner brick/stone quoins & facade piers
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const [px, py, pz] = pt(sx * (hw + 0.06), 0, sz * (hd + 0.06));
      kit.box({ x: px, y: py, z: pz, w: 0.42, d: 0.42, h: b.h + 0.2, rot, color: trimColor, near: true, reserve: false });
    }
  }

  // Authentic Dutch stepped gable (trapgevel) parapet with white stone coping on both ends
  if (roof === 'gable' && steppedGable) {
    const alongX = b.w >= b.d;
    const span = alongX ? b.d : b.w;
    const endDist = (alongX ? hw : hd) + 0.18;
    const steps = isHi ? 4 : 3;
    const stepH = (roofRise + 1.1) / steps;
    for (const side of [-1, 1]) {
      for (let st = 0; st < steps; st++) {
        const frac = 1 - st / (steps + 0.35);
        const sw = span * frac;
        const sy = b.h + 0.25 + st * stepH;
        const [gx, gy, gz] = alongX ? pt(side * endDist, sy, 0) : pt(0, sy, side * endDist);
        // Brick/stucco gable step tier
        kit.box({
          x: gx, y: gy, z: gz,
          w: alongX ? 0.56 : sw,
          d: alongX ? sw : 0.56,
          h: stepH + 0.12,
          rot, color, reserve: false,
        });
        // Crisp white limestone coping cap on each step
        kit.box({
          x: gx, y: gy + stepH + 0.06, z: gz,
          w: alongX ? 0.72 : sw + 0.34,
          d: alongX ? sw + 0.34 : 0.72,
          h: 0.20,
          rot, color: trimColor, reserve: false,
        });
      }
      // Central oculus / hoist beam peak detail on high tier
      if (isHi) {
        const [hx, hy, hz] = alongX ? pt(side * (endDist + 0.25), b.h + roofRise + 0.65, 0) : pt(0, b.h + roofRise + 0.65, side * (endDist + 0.25));
        kit.box({ x: hx, y: hy, z: hz, w: alongX ? 0.75 : 0.24, d: alongX ? 0.24 : 0.75, h: 0.22, rot, color: '#39414a', mat: mMetal, near: true, reserve: false });
      }
    }
  }

  // Projecting roof dormer bays with mullioned glass & mini-gable hood
  const alongX = b.w >= b.d;
  const nDormers = isHi ? 2 : 1;
  for (const side of [-1, 1]) {
    for (let i = 0; i < nDormers; i++) {
      const f = nDormers === 1 ? 0 : (i === 0 ? -0.26 : 0.26);
      const lx = alongX ? f * b.w : side * (hw * 0.56);
      const lz = alongX ? side * (hd * 0.56) : f * b.d;
      const [dx, dy, dz] = pt(lx, b.h + 0.45, lz);
      const dw = alongX ? 2.6 : 2.2, dd = alongX ? 2.2 : 2.6;
      kit.box({ x: dx, y: dy, z: dz, w: dw, d: dd, h: 2.1, rot, color: trimColor, near: true, reserve: false });
      kit.box({ x: dx, y: dy + 0.32, z: dz, w: dw + (alongX ? -0.35 : 0.14), d: dd + (alongX ? 0.14 : -0.35), h: 1.35, rot, color: '#335266', mat: mGlass, near: true, reserve: false });
      kit.roof({ x: dx, y: dy + 2.1, z: dz, w: dw + 0.35, d: dd + 0.35, rot, kind: 'gable', rise: 0.9, color: roofColor, near: true });
    }
  }

  // Brick chimney stack with terracotta pots rising above ridge
  const [cx, cy, cz] = pt(alongX ? hw * 0.32 : 0, b.h + roofRise * 0.68, alongX ? 0 : hd * 0.32);
  kit.box({ x: cx, y: cy, z: cz, w: 1.35, d: 1.15, h: 2.8, rot, color: '#9f4e39', reserve: false });
  kit.box({ x: cx, y: cy + 2.8, z: cz, w: 1.58, d: 1.38, h: 0.22, rot, color: trimColor, reserve: false });
  if (isHi) {
    for (const o of [-0.28, 0.28]) {
      const [px, py, pz] = pt((alongX ? hw * 0.32 : 0) + o, b.h + roofRise * 0.68 + 3.0, alongX ? 0 : hd * 0.32);
      kit.cylinder({ x: px, y: py, z: pz, r: 0.15, rTop: 0.12, h: 0.55, sides: 8, color: '#b85a3a', near: true, reserve: false });
    }
  }

  // Front entrance porch canopy + optional cantilevered coastal timber balcony
  const frontZ = hd + 0.85;
  const [ex, ey, ez] = pt(0, 3.2, frontZ);
  kit.box({ x: ex, y: ey, z: ez, w: Math.min(6.4, b.w * 0.36), d: 1.85, h: 0.26, rot, color: trimColor, near: true, reserve: false });
  for (const sx of [-1, 1]) {
    const pxOff = sx * Math.min(2.8, b.w * 0.16);
    kit.beam({ from: pt(pxOff, 0, hd + 1.55), to: pt(pxOff, 3.25, hd + 1.55), thick: 0.22, color: trimColor, near: true });
  }
  if (balcony && b.h >= 11) {
    const by = b.h * 0.52;
    const bw = b.w * 0.62;
    const [bx, bwy, bz] = pt(0, by, hd + 0.95);
    kit.box({ x: bx, y: bwy, z: bz, w: bw, d: 1.9, h: 0.24, rot, color: '#b59066', near: true, reserve: false });
    kit.box({ x: bx, y: bwy + 0.24, z: bz + Math.cos(rot) * 0.88, w: bw, d: 0.09, h: 0.92, rot, color: '#6f97b0', mat: mGlass, near: true, reserve: false });
    kit.box({ x: bx, y: bwy + 1.16, z: bz + Math.cos(rot) * 0.88, w: bw + 0.08, d: 0.12, h: 0.09, rot, color: trimColor, mat: mMetal, near: true, reserve: false });
  }
  return b;
}

// Hero landmark 1: North Sea Belle-Epoque Grand Boulevard Hotel (-645, 325)
// Tripartite massing, colonnaded promenade terrace, 3 balcony tiers, slate mansard wings
// with dormers, and a glazed colonnaded Belvedere observatory cupola with ribbed dome.
function buildNorthSeaGrandHotel(kit, ctx, x, z, rot) {
  if (!ctx.clearOfTrack(x, z, 36, 5)) return;
  const isLow = kit.quality === 'low';
  const isHi = kit.quality === 'high';
  const mMetal = matOf(kit, 'metal');
  const mGlass = matOf(kit, 'glass');

  if (isLow) {
    const b = kit.building({ x, z, w: 46, d: 18, h: 24, rot, style: 'hotel', color: '#f2f0ea', roof: 'hip', roofColor: '#465463' });
    if (b) {
      kit.box({ x, z, y: b.top - 0.4, w: 47.2, d: 19.2, h: 0.85, rot, color: '#f6f3ec', reserve: false });
      kit.box({ x, z, y: b.top + 3.0, w: 14, d: 12, h: 4.4, rot, color: '#e8e4da', reserve: false });
      kit.roof({ x, z, y: b.top + 7.4, w: 14, d: 12, rot, kind: 'hip', color: '#3f4d5c' });
    }
    return;
  }

  const baseY = kit.groundRange(x, z, 54, 24, rot).lo;
  const { pt } = localFrame(x, baseY, z, rot);

  // 1. Wide stepped coastal limestone & warm timber promenade plinth
  kit.box({ x, y: baseY, z, w: 55, d: 24.5, h: 2.2, rot, color: '#d8d2c6', topColor: '#bfa078', reserve: false });
  kit.box({ x, y: baseY + 2.2, z, w: 53.5, d: 23.0, h: 0.45, rot, color: '#f4f0e8', reserve: false });

  // 2. Central grand hotel pavilion + twin forward-projecting flanking wings (real 3D facade relief)
  const center = kit.building({ x, y: baseY + 2.2, z, w: 24, d: 18, h: 22.4, rot, style: 'hotel', color: '#f4f0e8', roof: 'flat', roofColor: '#485460', reserve: false });
  const wingOffsets = [-17.5, 17.5];
  const wings = [];
  for (const wxOff of wingOffsets) {
    const [wx, wy, wz] = pt(wxOff, 2.2, 1.0);
    const wb = kit.building({ x: wx, y: wy, z: wz, w: 13.5, d: 19.5, h: 19.2, rot, style: 'hotel', color: '#efeae0', roof: 'hip', roofColor: '#435160', reserve: false });
    wings.push({ b: wb, wxOff });
    // Steep coastal cornice + front/back wing pilasters + projecting dormer windows on mansard slope
    kit.box({ x: wx, y: wb.top - 0.18, z: wz, w: wb.w + 0.9, d: wb.d + 0.9, h: 0.56, rot, color: '#faf7f0', reserve: false });
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const [px, py, pz] = pt(wxOff + sx * (wb.w * 0.5 + 0.14), 2.2, 1.0 + sz * (wb.d * 0.5 + 0.14));
        kit.box({ x: px, y: py, z: pz, w: 0.72, d: 0.72, h: wb.h + 0.35, rot, color: '#f8f5ee', reserve: false });
      }
    }
    // Mansard roof dormers facing both sea & circuit
    for (const sz of [-1, 1]) {
      const [dx, dy, dz] = pt(wxOff, 2.2 + wb.h + 0.55, 1.0 + sz * (wb.d * 0.28));
      kit.box({ x: dx, y: dy, z: dz, w: 3.8, d: 2.6, h: 2.35, rot, color: '#f6f3eb', near: true, reserve: false });
      kit.box({ x: dx, y: dy + 0.38, z: dz, w: 3.1, d: 2.74, h: 1.45, rot, color: '#395c74', mat: mGlass, near: true, reserve: false });
      kit.roof({ x: dx, y: dy + 2.35, z: dz, w: 4.2, d: 2.9, rot, kind: 'gable', rise: 1.05, color: '#3b4856', near: true });
    }
  }

  // 3. Ground-floor colonnaded veranda & entrance porte-cochere along both long elevations
  for (const sz of [-1, 1]) {
    const colZ = sz * 10.6;
    const nCols = isHi ? 11 : 7;
    for (let i = 0; i < nCols; i++) {
      const lx = ((i / (nCols - 1)) - 0.5) * 48;
      const [cx, cy, cz] = pt(lx, 2.2, colZ);
      kit.cylinder({ x: cx, y: cy, z: cz, r: 0.34, rTop: 0.30, h: 4.5, sides: 8, color: '#f4f0e8', near: true, reserve: false });
    }
    // Deep veranda frieze & glazed lobby storefront behind colonnade
    const [fx, fy, fz] = pt(0, 6.7, sz * 10.2);
    kit.box({ x: fx, y: fy, z: fz, w: 50.2, d: 2.2, h: 0.62, rot, color: '#faf8f2', reserve: false });
    const [gx, gy, gz] = pt(0, 2.6, sz * 9.05);
    kit.box({ x: gx, y: gy, z: gz, w: 22.0, d: 0.35, h: 3.9, rot, color: '#3c6680', mat: mGlass, reserve: false });
  }

  // 4. Three continuous cantilevered sea-view balcony tiers across the central pavilion
  const balconyHeights = [6.9, 13.4, 19.6];
  for (const bh of balconyHeights) {
    const [bx, by, bz] = pt(0, bh, 0);
    kit.box({ x: bx, y: by, z: bz, w: 25.8, d: 21.8, h: 0.42, rot, color: '#f8f5ee', reserve: false });
    kit.box({ x: bx, y: by - 0.14, z: bz, w: 25.4, d: 21.4, h: 0.16, rot, color: '#5b6672', mat: mMetal, reserve: false });
    for (const sz of [-1, 1]) {
      const [rx, ry, rz] = pt(0, bh + 0.42, sz * 10.75);
      kit.box({ x: rx, y: ry, z: rz, w: 25.2, d: 0.10, h: 0.98, rot, color: '#6c96b2', mat: mGlass, near: true, reserve: false });
      kit.box({ x: rx, y: ry + 0.98, z: rz, w: 25.4, d: 0.15, h: 0.10, rot, color: '#e6e8ec', mat: mMetal, near: true, reserve: false });
    }
    // Wing wrap-around corner balconies at lower two tiers
    if (bh < 18) {
      for (const wxOff of wingOffsets) {
        const [wbx, wby, wbz] = pt(wxOff, bh, 1.0);
        kit.box({ x: wbx, y: wby, z: wbz, w: 15.2, d: 21.2, h: 0.36, rot, color: '#f6f2ea', reserve: false });
      }
    }
  }

  // 5. Vertical architectural facade pilasters + top entablature & balustraded rooftop terrace
  for (const lx of [-11.8, -5.8, 5.8, 11.8]) {
    for (const sz of [-1, 1]) {
      const [px, py, pz] = pt(lx, 2.2, sz * 9.25);
      kit.box({ x: px, y: py, z: pz, w: 0.72, d: 0.56, h: center.h + 0.5, rot, color: '#faf7f0', reserve: false });
    }
  }
  const roofTop = center.top;
  kit.box({ x, y: roofTop - 0.15, z, w: 25.8, d: 19.8, h: 0.72, rot, color: '#faf7f0', reserve: false });
  kit.box({ x, y: roofTop + 0.57, z, w: 24.8, d: 18.8, h: 0.95, rot, color: '#e9e4da', reserve: false });

  // 6. Iconic Central Belvedere Observatory Rotunda & Ribbed Coastal Copper/Slate Dome
  const belY = roofTop + 1.45;
  // Square chamfered belvedere podium with corner pedestals
  kit.box({ x, y: belY, z, w: 14.6, d: 13.4, h: 1.2, rot, color: '#f2ede2', reserve: false });
  // Cylindrical glazed panoramic seaside observatory drum + 12 colonnade mullions
  const drumR = 5.8, drumH = 4.6;
  kit.cylinder({ x, y: belY + 1.2, z, r: drumR, rTop: drumR, h: drumH, sides: isHi ? 18 : 12, color: '#39627a', mat: mGlass, lit: 0.7, reserve: false });
  const nDrumCols = isHi ? 12 : 8;
  for (let i = 0; i < nDrumCols; i++) {
    const a = (i / nDrumCols) * Math.PI * 2;
    const cx = x + Math.cos(a) * (drumR + 0.22);
    const cz = z + Math.sin(a) * (drumR + 0.22);
    kit.cylinder({ x: cx, y: belY + 1.2, z: cz, r: 0.24, rTop: 0.22, h: drumH + 0.2, sides: 6, color: '#f8f5ee', reserve: false });
  }
  // Overhanging circular cornice ring + ribbed slate-verdigris belvedere dome (`geodesicDome`) + finial spire
  kit.cylinder({ x, y: belY + 1.2 + drumH, z, r: drumR + 0.95, rTop: drumR + 0.75, h: 0.62, sides: isHi ? 18 : 12, color: '#faf7f0', reserve: false });
  const domeTop = geodesicDome(kit, {
    x, y: belY + 1.82 + drumH, z,
    r: drumR + 0.35, h: 5.4,
    shellColor: '#486a74', shellMat: 'metal',
    ribColor: '#dce2e6', ribMat: 'metal',
    diagrid: false, rings: 2, ribs: isHi ? 12 : 8, oculus: true,
    lit: 0.55,
  }).top;
  kit.cylinder({ x, y: domeTop, z, r: 0.20, rTop: 0.06, h: 4.8, sides: 8, color: '#cfd6de', mat: mMetal, reserve: false });
  // Subtle coastal architectural banner bar on front eaves (warm Dutch orange trim line)
  const [ax, ay, az] = pt(0, 7.32, 10.65);
  kit.box({ x: ax, y: ay, z: az, w: 23.6, d: 0.16, h: 0.24, rot, color: '#e66c1a', mat: mMetal, reserve: false });
  // Classical Belle-Epoque stepped central pediment gables on both long facades under the belvedere
  for (const sz of [-1, 1]) {
    const [gx, gy, gz] = pt(0, roofTop - baseY + 0.55, sz * 9.5);
    kit.box({ x: gx, y: gy, z: gz, w: 11.4, d: 0.65, h: 1.85, rot, color: '#f8f5ee', reserve: false });
    kit.roof({ x: gx, y: gy + 1.85, z: gz, w: 12.2, d: 1.2, rot, kind: 'gable', rise: 2.2, color: '#435160' });
  }

  // Perimeter terrace glass wind-rail on main promenade deck
  const [px, py, pz] = pt(0, 2.2, 11.95);
  kit.box({ x: px, y: py + 0.12, z: pz, w: 52.0, d: 0.10, h: 0.95, rot, color: '#78a0b8', mat: mGlass, near: true, reserve: false });
  kit.box({ x: px, y: py + 1.07, z: pz, w: 52.4, d: 0.14, h: 0.09, rot, color: '#dce0e6', mat: mMetal, near: true, reserve: false });

  kit.reserve({ x, z, w: 58, d: 28, rot, pad: 3 });
}

// Hero landmark 2: Dune-Crest Timber & Glass Hospitality Club
// Stepped sand-retaining terrace decks, two-level mullioned glazed lounge, cantilevered cedar-slatted
// pergola canopy with exposed ribs, V-struts, glass balustrades, Dutch orange fascia, and twin flagpoles.
function buildDuneCrestClub(kit, ctx, {
  x, z, rot = 0,
  w = 34, d = 15,
  twoStorey = true,
  accentColor = '#e86f18',
}) {
  const r = Math.hypot(w + 10, d + 10) * 0.56;
  if (!ctx.clearOfTrack(x, z, r, 4)) return false;
  const isLow = kit.quality === 'low';
  const isHi = kit.quality === 'high';
  const mMetal = matOf(kit, 'metal');
  const mGlass = matOf(kit, 'glass');

  const gr = kit.groundRange(x, z, w + 8, d + 8, rot);
  const baseY = gr.lo;
  const { pt } = localFrame(x, baseY, z, rot);

  if (isLow) {
    const h = twoStorey ? 9.6 : 5.4;
    kit.box({ x, y: baseY, z, w: w + 5, d: d + 5, h: 1.6, rot, color: '#b89468', reserve: false });
    kit.box({ x, y: baseY + 1.6, z, w, d, h, rot, color: '#f2ede2', topColor: '#dfd8cc', reserve: false });
    kit.box({ x, y: baseY + 2.4, z, w: w + 0.28, d: d * 0.72, h: h * 0.62, rot, color: '#5c8aa4', mat: 'glass', reserve: false });
    kit.box({ x, y: baseY + 1.6 + h, z, w: w + 3.6, d: d + 3.6, h: 0.68, rot, color: accentColor, reserve: false });
    kit.reserve({ x, z, w: w + 7, d: d + 7, rot, pad: 2 });
    return true;
  }

  // 1. Stepped stone retaining wall + broad cantilevered weathered-teak timber dune deck
  const deckH = Math.max(twoStorey ? 3.2 : 1.8, (gr.hi - gr.lo) + (twoStorey ? 2.2 : 1.2));
  kit.box({ x, y: baseY, z, w: w + 7.5, d: d + 8.5, h: deckH, rot, color: '#6f6c66', topColor: '#c09c72', reserve: false });
  // Lower forward stepped timber sun-terrace cascading down the dune slope
  const [stX, stY, stZ] = pt(0, 0, d * 0.5 + 5.6);
  kit.box({ x: stX, y: stY, z: stZ, w: w + 4.0, d: 3.4, h: Math.max(0.9, deckH - 0.65), rot, color: '#8d7254', topColor: '#c6a278', reserve: false });
  // Timber fascia plank trim & warm cedar deck battens along terrace rim
  kit.box({ x, y: baseY + deckH - 0.24, z, w: w + 8.0, d: d + 9.0, h: 0.30, rot, color: '#9c7850', reserve: false });

  // Ground-terrace wrap-around glass balustrade & brushed stainless top rail
  const railSides = [
    { cx: 0, cz: d * 0.5 + 4.15, rw: w + 7.4, rd: 0.10 },
    { cx: 0, cz: -(d * 0.5 + 4.15), rw: w + 7.4, rd: 0.10 },
    { cx: w * 0.5 + 3.7, cz: 0, rw: 0.10, rd: d + 8.2 },
    { cx: -(w * 0.5 + 3.7), cz: 0, rw: 0.10, rd: d + 8.2 },
  ];
  for (const s of railSides) {
    const [rx, ry, rz] = pt(s.cx, deckH, s.cz);
    kit.box({ x: rx, y: ry, z: rz, w: s.rw, d: s.rd, h: 0.18, rot, color: '#424850', mat: mMetal, near: true, reserve: false });
    kit.box({ x: rx, y: ry + 0.18, z: rz, w: s.rw, d: s.rd, h: 0.88, rot, color: '#78a2ba', mat: mGlass, near: true, reserve: false });
    kit.box({ x: rx, y: ry + 1.06, z: rz, w: s.rw + 0.04, d: s.rd + 0.04, h: 0.09, rot, color: '#d8dde4', mat: mMetal, near: true, reserve: false });
  }

  // 2. Ground-storey panoramic glazed pavilion core with timber cladding & structural steel portal frames
  const f1Y = baseY + deckH;
  const f1H = 4.4;
  // Inner architectural warm timber/dark lounge core for realistic depth behind glass
  kit.box({ x, y: f1Y, z, w: w * 0.86, d: d * 0.72, h: f1H, rot, color: '#39322b', reserve: false });
  // Recessed timber end-walls (warm horizontal Dutch larch cladding) + panoramic sea-glass glazing
  kit.box({ x, y: f1Y + 0.12, z, w: w - 0.6, d: d - 0.4, h: f1H - 0.25, rot, color: '#3d6d86', mat: mGlass, lit: 0.65, reserve: false });
  for (const sx of [-1, 1]) {
    const [ex, ey, ez] = pt(sx * (w * 0.5 - 0.9), deckH, 0);
    kit.box({ x: ex, y: ey, z: ez, w: 2.0, d: d + 0.15, h: f1H, rot, color: '#b4875a', reserve: false });
  }
  // Vertical dark-anodized curtain-wall mullions + horizontal transom bar on ground storey
  const nM = isHi ? Math.max(8, Math.round(w / 2.8)) : Math.max(6, Math.round(w / 4.2));
  for (let i = 0; i <= nM; i++) {
    const lx = ((i / nM) - 0.5) * (w - 1.2);
    for (const sz of [-1, 1]) {
      const [mx, my, mz] = pt(lx, deckH, sz * (d * 0.5 - 0.12));
      kit.box({ x: mx, y: my, z: mz, w: 0.15, d: 0.24, h: f1H, rot, color: '#2b313a', mat: mMetal, near: true, reserve: false });
    }
  }
  kit.box({ x, y: f1Y + f1H * 0.66, z, w: w - 0.4, d: d - 0.12, h: 0.12, rot, color: '#2b313a', mat: mMetal, near: true, reserve: false });

  // 3. Cantilevered 2nd-floor timber viewing terrace deck + upper VIP glass pavilion (if twoStorey)
  let topSlabY = f1Y + f1H;
  if (twoStorey) {
    // Cantilevered upper floor slab with warm cedar soffit & crisp white architectural fascia + orange accent line
    kit.box({ x, y: topSlabY - 0.12, z, w: w + 4.6, d: d + 5.2, h: 0.24, rot, color: '#b58a5c', reserve: false });
    kit.box({ x, y: topSlabY + 0.12, z, w: w + 5.0, d: d + 5.6, h: 0.54, rot, color: '#f6f3ec', reserve: false });
    kit.box({ x, y: topSlabY + 0.30, z, w: w + 5.14, d: d + 5.74, h: 0.22, rot, color: accentColor, mat: mMetal, reserve: false });

    // Angled V-columns supporting the cantilevered upper terrace along front & back
    const nV = isHi ? 5 : 3;
    for (let i = 0; i < nV; i++) {
      const lx = ((i / (nV - 1)) - 0.5) * (w + 1.2);
      for (const sz of [-1, 1]) {
        const footZ = sz * (d * 0.5 + 1.1);
        const topZ = sz * (d * 0.5 + 2.35);
        kit.beam({ from: pt(lx, deckH, footZ), to: pt(lx - 0.65, deckH + f1H, topZ), thick: 0.22, color: '#383e47', mat: mMetal });
        kit.beam({ from: pt(lx, deckH, footZ), to: pt(lx + 0.65, deckH + f1H, topZ), thick: 0.22, color: '#383e47', mat: mMetal });
      }
    }

    // Upper-terrace perimeter glass balustrade
    const uDeckY = topSlabY + 0.66;
    for (const side of [
      { cx: 0, cz: d * 0.5 + 2.68, rw: w + 4.7, rd: 0.10 },
      { cx: 0, cz: -(d * 0.5 + 2.68), rw: w + 4.7, rd: 0.10 },
      { cx: w * 0.5 + 2.35, cz: 0, rw: 0.10, rd: d + 5.2 },
      { cx: -(w * 0.5 + 2.35), cz: 0, rw: 0.10, rd: d + 5.2 },
    ]) {
      const [rx, ry, rz] = pt(side.cx, uDeckY - baseY, side.cz);
      kit.box({ x: rx, y: ry, z: rz, w: side.rw, d: side.rd, h: 0.96, rot, color: '#78a2ba', mat: mGlass, near: true, reserve: false });
      kit.box({ x: rx, y: ry + 0.96, z: rz, w: side.rw + 0.04, d: side.rd + 0.04, h: 0.09, rot, color: '#dce0e6', mat: mMetal, near: true, reserve: false });
    }

    // Setback upper panoramic VIP lounge pavilion (glazed + slatted vertical cedar sun-louvers)
    const uW = w * 0.78, uD = d * 0.78, uH = 3.85;
    kit.box({ x, y: uDeckY, z, w: uW * 0.85, d: uD * 0.72, h: uH, rot, color: '#362f29', reserve: false });
    kit.box({ x, y: uDeckY, z, w: uW, d: uD, h: uH, rot, color: '#42728e', mat: mGlass, lit: 0.7, reserve: false });
    // Vertical cedar architectural louver fins shading the upper pavilion corners
    const nL = isHi ? 12 : 8;
    for (let i = 0; i <= nL; i++) {
      const lx = ((i / nL) - 0.5) * (uW - 0.4);
      for (const sz of [-1, 1]) {
        const [mx, my, mz] = pt(lx, uDeckY - baseY, sz * (uD * 0.5 + 0.08));
        kit.box({ x: mx, y: my, z: mz, w: 0.14, d: 0.34, h: uH, rot, color: i % 3 === 0 ? '#b68654' : '#2d333c', mat: i % 3 === 0 ? 'solid' : mMetal, near: true, reserve: false });
      }
    }
    topSlabY = uDeckY + uH;

    // 4. Sweeping cantilevered roof canopy + exposed cedar pergola shade slats extending over upper terrace
    canopyRoof(kit, {
      x, y: topSlabY - 3.6, z,
      w: uW + 1.8, d: uD + 1.4, rot,
      clearH: 3.6, overW: 4.8, overD: 3.6,
      roofColor: '#f6f4ee', soffitColor: '#b58758',
      accentColor, colColor: '#353c45',
      railing: false, vColumns: true, nightWash: false, lit: 0.55,
    });

    // Open-air slatted cedar pergola trellis flanking BOTH terrace ends
    const pergolaSpan = 4.6;
    const pergolaRafters = isHi ? 6 : 4;
    for (const sx of [-1, 1]) {
      const baseX = sx * (uW * 0.5 + 0.4);
      const outX = sx * (uW * 0.5 + pergolaSpan);
      // Outer pergola header beam + vertical timber posts
      kit.beam({ from: pt(outX, topSlabY - baseY - 0.1, -(uD * 0.5 + 1.6)), to: pt(outX, topSlabY - baseY - 0.1, uD * 0.5 + 1.6), thick: 0.24, color: '#9e7246' });
      for (const sz of [-1, 1]) {
        kit.beam({ from: pt(outX, uDeckY - baseY, sz * (uD * 0.5 + 1.4)), to: pt(outX, topSlabY - baseY, sz * (uD * 0.5 + 1.4)), thick: 0.22, color: '#3b424c', mat: mMetal });
      }
      for (let r = 0; r < pergolaRafters; r++) {
        const lz = ((r / (pergolaRafters - 1)) - 0.5) * (uD + 2.8);
        kit.beam({ from: pt(baseX, topSlabY - baseY + 0.05, lz), to: pt(outX, topSlabY - baseY + 0.05, lz), thick: 0.14, width: 0.24, color: '#bc8d5c', near: true });
      }
    }

    // Rooftop screened plant + coastal wind-sock / twin flagpoles on high/med
    roofPlant(kit, { x, y: topSlabY + 0.85, z, w: uW * 0.62, d: uD * 0.62, rot, parapet: true, parapetColor: '#e4dfd6', accentColor, lit: 0.4 });
  } else {
    // Single-storey beach club pavilion: cantilevered timber-soffit pergola canopy with orange blade & V-struts
    canopyRoof(kit, {
      x, y: f1Y, z,
      w: w + 1.0, d: d + 1.0, rot,
      clearH: f1H, overW: 3.8, overD: 3.4,
      roofColor: '#f7f5ef', soffitColor: '#b88b5d',
      accentColor, colColor: '#3a414a',
      railing: false, vColumns: true, nightWash: false, lit: 0.55,
    });
    // Extending slatted cedar shade pergola along front sea-terrace
    const nSlats = isHi ? 12 : 7;
    const pZ0 = d * 0.5 + 0.6, pZ1 = d * 0.5 + 3.9;
    kit.beam({ from: pt(-(w * 0.5 + 1.6), deckH + f1H - 0.25, pZ1), to: pt(w * 0.5 + 1.6, deckH + f1H - 0.25, pZ1), thick: 0.22, color: '#9c7148' });
    for (let i = 0; i < nSlats; i++) {
      const lx = ((i / (nSlats - 1)) - 0.5) * (w + 2.4);
      kit.beam({ from: pt(lx, deckH + f1H - 0.15, pZ0), to: pt(lx, deckH + f1H - 0.15, pZ1), thick: 0.13, width: 0.22, color: '#be9160', near: true });
    }
    for (const sx of [-1, 0, 1]) {
      const lx = sx * (w * 0.45);
      kit.beam({ from: pt(lx, deckH, pZ1), to: pt(lx, deckH + f1H - 0.2, pZ1), thick: 0.20, color: '#394048', mat: mMetal });
    }
  }

  // Twin coastal aluminium flagpoles with Dutch-orange pennants flanking the terrace
  for (const sx of [-1, 1]) {
    const [fx, fy, fz] = pt(sx * (w * 0.5 + 3.2), deckH, d * 0.5 + 3.4);
    const poleH = twoStorey ? 11.5 : 8.5;
    kit.cylinder({ x: fx, y: fy, z: fz, r: 0.11, rTop: 0.05, h: poleH, sides: 6, color: '#d8dde4', mat: mMetal, near: true, reserve: false });
    kit.box({ x: fx + Math.cos(rot) * 0.9, y: fy + poleH - 1.25, z: fz - Math.sin(rot) * 0.9, w: 1.7, d: 0.06, h: 0.95, rot, color: accentColor, near: true, reserve: false });
  }

  kit.reserve({ x, z, w: w + 10, d: d + 12, rot, pad: 3 });
  return true;
}

export default {
  id: 'zandvoort',

  build(ctx) {
    const { kit } = ctx;
    const isLow = ctx.quality === 'low';
    if (!isLow) kit.setChunk(2400, 800);

    // 1. North Sea Belle-Epoque Grand Boulevard Hotel (hero of s=3640 Chase, Close-Up & TV)
    buildNorthSeaGrandHotel(kit, ctx, -645, 325, -0.28);

    // 2. Zandvoort Dutch Stepped-Gable Brick & Whitewash Coastal Townhouse Quarter framing s=3640 seafront
    const townBlocks = [
      // Foreground / midground row along the coastal boulevard west of Arie Luyendykbocht
      { x: -592, z: 396, w: 22, d: 13, h: 13, rot: -0.28, style: 'stone',  color: '#be6a50', roof: 'gable', roofColor: '#a65036', steppedGable: true,  balcony: true },
      { x: -566, z: 365, w: 20, d: 13, h: 11, rot: -0.28, style: 'stucco', color: '#f2ece0', roof: 'gable', roofColor: '#465462', steppedGable: true,  balcony: true },
      { x: -590, z: 272, w: 24, d: 14, h: 14, rot: -0.28, style: 'stone',  color: '#c97c60', roof: 'hip',   roofColor: '#ae573b', steppedGable: false, balcony: true },
      { x: -618, z: 226, w: 22, d: 14, h: 13, rot: -0.28, style: 'stucco', color: '#ece4d6', roof: 'gable', roofColor: '#a44d35', steppedGable: true,  balcony: false },
      { x: -686, z: 385, w: 26, d: 15, h: 16, rot: -0.28, style: 'stone',  color: '#b2604a', roof: 'hip',   roofColor: '#9c4934', steppedGable: false, balcony: true },
      { x: -712, z: 336, w: 24, d: 14, h: 14, rot: -0.28, style: 'stucco', color: '#f0e9dc', roof: 'gable', roofColor: '#435160', steppedGable: true,  balcony: true },
      { x: -700, z: 276, w: 26, d: 15, h: 17, rot: -0.28, style: 'hotel',  color: '#eae8e2', roof: 'hip',   roofColor: '#4a5766', steppedGable: false, balcony: true },
      { x: -665, z: 218, w: 22, d: 14, h: 12, rot: -0.28, style: 'stone',  color: '#c47558', roof: 'gable', roofColor: '#a85339', steppedGable: true,  balcony: false },
      { x: -645, z: 428, w: 24, d: 14, h: 14, rot: -0.28, style: 'stucco', color: '#e8e0d2', roof: 'hip',   roofColor: '#b05b3e', steppedGable: false, balcony: false },
      { x: -755, z: 368, w: 22, d: 14, h: 11, rot: -0.28, style: 'stone',  color: '#ba684e', roof: 'gable', roofColor: '#a24e35', steppedGable: true,  balcony: false },
    ];
    for (const tb of townBlocks) {
      buildDutchTownhouse(kit, ctx, tb);
    }

    // 3. Timber-and-glass North Sea Beach Pavilions with slatted cedar pergolas & Dutch orange fascia
    buildDuneCrestClub(kit, ctx, { x: -765, z: 305, w: 22, d: 11, rot: -0.28, twoStorey: false });
    buildDuneCrestClub(kit, ctx, { x: -742, z: 418, w: 20, d: 10, rot: -0.28, twoStorey: false });

    // 4. Hero Infield Dune-Crest Hospitality Clubs & Coastal Dutch Cottages (visible in s=2680 Chase & Heli!)
    // Primary two-storey Dune-Crest Club on the open central ridge straight ahead of s=2680 (44m clear of all track walls)
    buildDuneCrestClub(kit, ctx, { x: -125, z: 15, w: 36, d: 15, rot: 1.56, twoStorey: true });
    // Close left ridge Dune-Crest Club right on the foreground sandy ridge visible in s=2680 Chase & Heli (58m clear)
    buildDuneCrestClub(kit, ctx, { x: -22, z: 116, w: 28, d: 13, rot: 0.08, twoStorey: true });

    // Coastal Dutch stepped-gable brick cottages framing the infield dune pockets
    const duneCottages = [
      { x: 18,   z: 136,  w: 20, d: 12, h: 10, rot: 0.08,  style: 'stone',  color: '#c27256', roof: 'gable', roofColor: '#a85339', steppedGable: true,  balcony: true },
      { x: -14,  z: 152,  w: 18, d: 12, h: 9,  rot: 0.08,  style: 'stucco', color: '#f2ebe0', roof: 'hip',   roofColor: '#4a5766', steppedGable: false, balcony: false },
      { x: -80,  z: -135, w: 22, d: 13, h: 11, rot: -0.05, style: 'stone',  color: '#ba694f', roof: 'gable', roofColor: '#a44e36', steppedGable: true,  balcony: true },
      { x: -45,  z: -148, w: 18, d: 12, h: 10, rot: -0.05, style: 'stucco', color: '#eee6d8', roof: 'hip',   roofColor: '#b05b3e', steppedGable: false, balcony: false },
      { x: -335, z: 120,  w: 20, d: 12, h: 11, rot: 0.08,  style: 'stone',  color: '#c67a5e', roof: 'gable', roofColor: '#a65238', steppedGable: true,  balcony: false },
    ];
    for (const dc of duneCottages) {
      buildDutchTownhouse(kit, ctx, dc);
    }

    // 5. Tarzanbocht Dune Hospitality Pavilion visible beyond Turn 1 along Pit Straight (s=-75 sightline, med/high)
    if (!isLow) {
      const tp = ctx.behindWall(170, 'L', 40);
      buildDuneCrestClub(kit, ctx, { x: tp.x, z: tp.z, w: 26, d: 12, rot: tp.h + Math.PI * 0.5, twoStorey: true });
    }

    // 6. Sparse wind-swept coastal conifers tucked behind boulevard villas
    if (!isLow && ctx.clearOfTrack(-605, 330, 10, 3)) {
      kit.treeLine({ from: [-615, 285], to: [-588, 372], spacing: 18, kind: 'conifer', scale: 0.85 });
    }
  },
};
