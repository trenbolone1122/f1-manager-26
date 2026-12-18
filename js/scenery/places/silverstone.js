// Silverstone Circuit: iconic folded-origami Silverstone Wing paddock & conference complex,
// chamfered race control tower, and Silverstone Technology Park F1 aero & wind-tunnel campus.
import { localFrame, matOf, roofPlant, canopyRoof, controlTower } from '../landmark-kit.js';

function safePlace(ctx, x, z, r) {
  return ctx.clearOfTrack(x, z, r, 4);
}

// Corner-exact rotated-rectangle reserve so no trunk (<3 m) or crown intersects walls, cantilevers, or stacks.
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

// One sculptural folded-origami Silverstone Wing sawtooth bay over a mullioned motorsport pavilion
function buildWingSawtoothBay(kit, x, z, w, d, h, rot, peakShift, tiltH, trackDir = 1) {
  const isLow = kit.quality === 'low';
  const isHi = kit.quality === 'high';
  const mMetal = matOf(kit, 'metal');
  const mGlass = matOf(kit, 'glass');

  const b = kit.building({ x, z, w, d, h, rot, style: 'glass', color: '#7094b0', roof: 'none' });
  // Reserve full cantilevered origami wing plane (hw=w/2+3.8, hd=d/2+2.0) + observation deck + crown clearance
  reserveRect(kit, x, z, w + 8.0, d + 4.4, rot, isLow ? 3.5 : 5.5);
  const { pt: toW } = localFrame(x, b.top, z, rot);
  const { pt: ptBase } = localFrame(x, b.y, z, rot);

  // Asymmetric dramatic angular titanium-silver roof plane canting boldly up on the track-facing side
  const hw = w * 0.5 + 3.8, hd = d * 0.5 + 2.0;
  const peakR = tiltH * (0.42 + peakShift);
  const pFL = toW(trackDir * hw, tiltH, -hd);
  const pFR = toW(trackDir * hw, peakR, hd);
  const pBL = toW(-trackDir * hw, 0.85, -hd);
  const pBR = toW(-trackDir * hw, 1.45, hd);
  kit.ribbon({ a: [pFL, pFR], b: [pBL, pBR], color: '#edf0f4', under: '#3d444e', mat: mMetal });

  // Vertical gable clerestory infill plates closing the sharp angular eaves
  kit.quad({ points: [toW(trackDir * (hw - 1.7), 0, -hd), toW(-trackDir * (hw - 1.2), 0, -hd), pBL, pFL], color: '#4c6e88', mat: mGlass, twoSided: true });
  kit.quad({ points: [toW(trackDir * (hw - 1.7), 0, hd), toW(-trackDir * (hw - 1.2), 0, hd), pBR, pFR], color: '#4c6e88', mat: mGlass, twoSided: true });

  // Crisp charcoal-steel fascia edge beams framing the sawtooth wing roof planes
  kit.beam({ from: pFL, to: pFR, thick: 0.54, color: '#262c34', mat: mMetal });
  kit.beam({ from: pFL, to: pBL, thick: 0.48, color: '#262c34', mat: mMetal });
  kit.beam({ from: pFR, to: pBR, thick: 0.48, color: '#262c34', mat: mMetal });
  kit.beam({ from: pBL, to: pBR, thick: 0.44, color: '#39414c', mat: mMetal });

  // Exposed diagonal dark-steel & crimson V-portal trusses supporting the cantilevered trackside wing nose
  const vFracs = isLow ? [-0.34, 0.34] : [-0.40, -0.13, 0.13, 0.40];
  for (const frac of vFracs) {
    const lz = frac * d;
    const u = (lz + hd) / (2 * hd);
    const yEdge = tiltH * (1 - u) + peakR * u;
    kit.beam({ from: toW(trackDir * w * 0.46, -2.2, lz), to: toW(trackDir * (hw - 0.55), yEdge - 0.15, lz), thick: 0.36, color: '#2c323b', mat: mMetal });
    kit.beam({ from: toW(trackDir * w * 0.46, 0.15, lz), to: toW(trackDir * (hw - 0.55), yEdge - 0.15, lz), thick: 0.25, color: '#c42e2e', mat: mMetal });
  }

  if (isLow) return b;

  // Crimson leading-edge origami nose flash beam just under the trackside wing edge
  const cFL = toW(trackDir * (hw - 0.2), tiltH - 0.45, -hd + 0.15);
  const cFR = toW(trackDir * (hw - 0.2), peakR - 0.45, hd - 0.15);
  kit.beam({ from: cFL, to: cFR, thick: 0.28, color: '#c82b2b', mat: mMetal });

  // Underside structural steel purlin ribs running across the cantilevered wing soffit
  const nRibs = isHi ? 6 : 4;
  for (let i = 1; i < nRibs; i++) {
    const u = i / nRibs;
    const lz = -hd + u * 2 * hd;
    const yF = tiltH * (1 - u) + peakR * u;
    const yB = 0.85 * (1 - u) + 1.45 * u;
    kit.beam({ from: toW(trackDir * (hw - 0.3), yF - 0.22, lz), to: toW(-trackDir * (hw - 0.3), yB - 0.15, lz), thick: 0.22, color: '#2a3038', mat: mMetal });
  }

  // Horizontal aluminum floor-plate brise-soleil ledges & cantilevered trackside observation deck
  for (const frac of [0.34, 0.68]) {
    kit.box({ x, y: b.y + b.h * frac, z, w: b.w + 1.25, d: b.d + 0.65, h: 0.34, rot, color: '#d8dee5', mat: mMetal, reserve: false });
  }
  const [balX, balY, balZ] = ptBase(trackDir * (w * 0.5 + 1.2), b.h * 0.68, 0);
  const [railX, railY, railZ] = ptBase(trackDir * (w * 0.5 + 2.25), b.h * 0.68 + 0.28, 0);
  kit.box({ x: balX, y: balY, z: balZ, w: 2.3, d: b.d - 1.2, h: 0.28, rot, color: '#c6cdd6', mat: mMetal, reserve: false });
  kit.box({ x: railX, y: railY, z: railZ, w: 0.10, d: b.d - 1.4, h: 0.96, rot, color: '#7ea2be', mat: mGlass, reserve: false });
  kit.box({ x: railX, y: railY + 0.96, z: railZ, w: 0.16, d: b.d - 1.3, h: 0.08, rot, color: '#dce2e8', mat: mMetal, reserve: false });

  // Vertical brushed-aluminum curtain-wall mullions dividing the glazed Wing facades
  const nMul = isHi ? 8 : 5;
  for (let i = 0; i <= nMul; i++) {
    const lz = (i / nMul - 0.5) * (b.d - 0.8);
    for (const sx of [-1, 1]) {
      const [mx, my, mz] = ptBase(sx * (b.w * 0.5 + 0.10), 0.3, lz);
      kit.box({ x: mx, y: my, z: mz, w: 0.24, d: 0.22, h: b.h - 0.3, rot, color: '#2f353e', mat: mMetal, reserve: false });
    }
  }
  return b;
}

// Upgraded Ribbed F1 Aero & Wind-Tunnel Hangar for Silverstone Technology Park
// (external arched steel bowstring ribs, longitudinal ridge skylight lantern, glazed end-gable lunettes,
// curtain-wall mullions, high-bay roller portals, glazed reception canopy, optional wind-tunnel stack)
function buildTechHangar(kit, x, z, w, d, h, rot, opts = {}) {
  const isLow = kit.quality === 'low';
  const isHi = kit.quality === 'high';
  const { hero = false, windTunnel = false } = opts;
  const mMetal = matOf(kit, 'metal');
  const mGlass = matOf(kit, 'glass');

  const b = kit.building({ x, z, w, d, h, rot, style: 'hotel', color: '#dae0e7', roof: 'none' });
  // Reserve barrel-vault eave footprint (w+3.2, d+3.0) + crown clearance
  reserveRect(kit, x, z, w + 3.2, d + 3.0, rot, isLow ? 3.5 : 5.5);
  const { pt: toW } = localFrame(x, b.top, z, rot);
  const { pt: ptBase } = localFrame(x, b.y, z, rot);

  // Barrel-vaulted brushed-aluminum curved hangar roof
  const segs = kit.q(6, 12, 16);
  const hw = w * 0.5 + 1.5, hd = d * 0.5 + 1.3;
  const archRise = w * 0.21;
  const sideA = [], sideB = [];
  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI;
    const lx = -Math.cos(a) * hw;
    const ly = Math.sin(a) * archRise;
    sideA.push(toW(lx, ly, -hd));
    sideB.push(toW(lx, ly, hd));
  }
  kit.ribbon({ a: sideA, b: sideB, color: '#d4dce4', under: '#434b56', mat: mMetal });
  // Dark structural eave fascia band
  kit.box({ x, y: b.top - 0.42, z, w: w + 0.7, d: d + 0.7, h: 0.88, rot, color: '#313842', mat: mMetal, reserve: false });

  if (isLow) return b;

  // 1. Concrete plinth collar + crisp eave box-gutters + crimson architectural racing stripe
  kit.box({ x, y: b.y, z, w: w + 1.0, d: d + 1.0, h: 0.9, rot, color: '#58606a', reserve: false });
  for (const sx of [-1, 1]) {
    kit.beam({ from: toW(sx * hw, 0.05, -hd), to: toW(sx * hw, 0.05, hd), thick: 0.42, color: '#2b313a', mat: mMetal });
  }
  kit.box({ x, y: b.top + 0.42, z, w: w + 0.95, d: d + 0.95, h: 0.26, rot, color: '#c42e2e', mat: mMetal, reserve: false });

  // 2. External Arched Structural Steel Bowstring Ribs spanning the barrel vault
  const nRibs = hero ? (isHi ? 7 : 5) : (isHi ? 5 : 3);
  const ribSegs = isHi ? 10 : 6;
  for (let r = 0; r < nRibs; r++) {
    const lz = nRibs <= 1 ? 0 : (r / (nRibs - 1) - 0.5) * (d + 1.4);
    for (let s = 0; s < ribSegs; s++) {
      const a0 = (s / ribSegs) * Math.PI, a1 = ((s + 1) / ribSegs) * Math.PI;
      const p0 = toW(-Math.cos(a0) * (hw + 0.22), Math.sin(a0) * (archRise + 0.36), lz);
      const p1 = toW(-Math.cos(a1) * (hw + 0.22), Math.sin(a1) * (archRise + 0.36), lz);
      kit.beam({ from: p0, to: p1, thick: hero ? 0.36 : 0.28, color: '#2c323b', mat: mMetal });
    }
  }

  // 3. Longitudinal Glazed Ridge Skylight Lantern running down the barrel spine
  kit.box({ x, y: b.top + archRise - 0.15, z, w: 3.4, d: d - 4.0, h: 1.05, rot, color: '#587c98', mat: mGlass, reserve: false });
  kit.box({ x, y: b.top + archRise + 0.90, z, w: 3.8, d: d - 3.6, h: 0.24, rot, color: '#2d333c', mat: mMetal, reserve: false });

  // 4. Glazed End-Gable Lunette Arches closing BOTH ends of the barrel vault (no dark hollow ends!)
  const lunSegs = isHi ? 8 : 5;
  for (const sz of [-1, 1]) {
    const lz = sz * (d * 0.5 + 0.08);
    for (let s = 0; s < lunSegs; s++) {
      const a0 = (s / lunSegs) * Math.PI, a1 = ((s + 1) / lunSegs) * Math.PI;
      const x0 = -Math.cos(a0) * (hw - 0.4), y0 = Math.sin(a0) * (archRise - 0.15);
      const x1 = -Math.cos(a1) * (hw - 0.4), y1 = Math.sin(a1) * (archRise - 0.15);
      kit.quad({
        points: [toW(x0, 0, lz), toW(x1, 0, lz), toW(x1, y1, lz), toW(x0, y0, lz)],
        color: '#4f738e', mat: mGlass, twoSided: true,
      });
      // Vertical mullion post inside glazed lunette
      if (s > 0 && s < lunSegs) {
        kit.beam({ from: toW(x0, 0, lz), to: toW(x0, y0, lz), thick: 0.18, color: '#2a3038', mat: mMetal });
      }
    }
  }

  // 5. Full-height Brushed-Aluminum Curtain-Wall Mullions + Horizontal Transoms + High-Bay Roller Portals
  const nMulD = hero ? (isHi ? 9 : 6) : 5;
  for (let i = 0; i <= nMulD; i++) {
    const lz = (i / nMulD - 0.5) * (d - 0.8);
    for (const sx of [-1, 1]) {
      const [mx, my, mz] = ptBase(sx * (w * 0.5 + 0.12), 0.9, lz);
      kit.box({ x: mx, y: my, z: mz, w: 0.26, d: 0.28, h: h - 1.2, rot, color: '#39404a', mat: mMetal, reserve: false });
    }
  }
  kit.box({ x, y: b.y + h * 0.48, z, w: w + 0.55, d: d + 0.55, h: 0.28, rot, color: '#39404a', mat: mMetal, reserve: false });

  // Ground-floor high-bay motorsport loading doors + cantilevered glazed reception entrance canopy on long face
  if (hero) {
    const nBays = 4;
    for (let i = 0; i < nBays; i++) {
      const lz = (i / (nBays - 1) - 0.5) * (d * 0.68);
      const [dx, dy, dz] = ptBase(w * 0.5 + 0.14, 0.9, lz);
      kit.box({ x: dx, y: dy, z: dz, w: 0.26, d: 4.4, h: 4.2, rot, color: '#2c323b', mat: mMetal, reserve: false });
      kit.box({ x: dx, y: dy + 4.2, z: dz, w: 0.55, d: 4.8, h: 0.28, rot, color: '#c42e2e', mat: mMetal, reserve: false });
    }
    // Cantilevered glazed reception entrance canopy projecting off track-facing / north-west entrance side
    const [cx, cy, cz] = ptBase(-(w * 0.5 + 2.8), 0, 0);
    reserveRect(kit, cx, cz, 5.8, 15.6, rot, 5.5);
    kit.box({ x: cx, y: cy + 4.4, z: cz, w: 5.4, d: 15.0, h: 0.34, rot, color: '#e8edf2', mat: mMetal, reserve: false });
    kit.box({ x: cx, y: cy + 4.74, z: cz, w: 5.5, d: 15.1, h: 0.20, rot, color: '#c42e2e', mat: mMetal, reserve: false });
    kit.box({ x: cx, y: cy + 4.28, z: cz, w: 4.4, d: 13.8, h: 0.12, rot, color: '#5b829e', mat: mGlass, reserve: false });
    for (const fz of [-6.0, 0, 6.0]) {
      const [px, py, pz] = ptBase(-(w * 0.5 + 5.1), 0, fz);
      kit.beam({ from: [px, py, pz], to: [px, py + 4.4, pz], thick: 0.26, color: '#2b313a', mat: mMetal });
    }
  }

  // 6. Iconic Silver-Clad F1 Wind-Tunnel Exhaust/Diffuser Stack & Louvred Chiller Compound (beside hero hangar!)
  if (windTunnel) {
    const [wx, wy, wz] = ptBase(w * 0.5 + 5.2, 0, -d * 0.22);
    reserveRect(kit, wx, wz, 8.2, 12.2, rot, 5.5);
    // Louvred mechanical acoustic enclosure
    kit.box({ x: wx, y: wy, z: wz, w: 7.4, d: 11.2, h: 5.6, rot, color: '#8e96a0', mat: mMetal, reserve: false });
    kit.box({ x: wx, y: wy + 5.6, z: wz, w: 7.8, d: 11.6, h: 0.32, rot, color: '#2c323b', mat: mMetal, reserve: false });
    // Tapered brushed-aluminum wind-tunnel vertical collector/diffuser duct & horizontal return elbow
    const [sx, sy, sz] = ptBase(w * 0.5 + 5.2, 5.6, -d * 0.22 - 2.4);
    kit.cylinder({ x: sx, y: sy, z: sz, r: 2.35, h: 7.6, sides: isHi ? 16 : 10, color: '#cfd7e0', mat: mMetal, reserve: false });
    kit.cylinder({ x: sx, y: sy + 7.6, z: sz, r: 2.65, h: 0.65, sides: isHi ? 16 : 10, color: '#2f3640', mat: mMetal, reserve: false });
    kit.cylinder({ x: sx, y: sy + 6.7, z: sz, r: 2.45, h: 0.34, sides: isHi ? 16 : 10, color: '#c42e2e', mat: mMetal, reserve: false });
    // Second twin chiller fan stack
    const [s2x, s2y, s2z] = ptBase(w * 0.5 + 5.2, 5.6, -d * 0.22 + 2.8);
    kit.cylinder({ x: s2x, y: s2y, z: s2z, r: 1.65, h: 3.4, sides: isHi ? 12 : 8, color: '#b4bcc6', mat: mMetal, reserve: false });
    kit.cylinder({ x: s2x, y: s2y + 3.4, z: s2z, r: 1.85, h: 0.38, sides: isHi ? 12 : 8, color: '#2c323b', mat: mMetal, reserve: false });
  }
  return b;
}

// Contemporary Silverstone Technology Park R&D Pavilion (curtain-wall mullions, brise-soleil, canopy, roof plant)
function buildTechLab(kit, x, z, w, d, h, rot, opts = {}) {
  const isLow = kit.quality === 'low';
  const isHi = kit.quality === 'high';
  const { style = 'glass', col = '#7498b4', accent = '#c42e2e', helipad = false, sawtooth = false } = opts;
  const mMetal = matOf(kit, 'metal');

  const b = kit.building({ x, z, w, d, h, rot, style, color: col, roof: 'flat', roofColor: '#48505a' });
  // Reserve full canopyRoof envelope (overW 2.8, overD 2.2) + crown clearance
  reserveRect(kit, x, z, w + 6.0, d + 4.8, rot, isLow ? 3.5 : 5.5);
  if (isLow) {
    kit.box({ x, y: b.top + 0.35, z, w: b.w + 1.2, d: b.d + 1.2, h: 0.6, rot, color: '#dce2e8', mat: mMetal, reserve: false });
    return b;
  }

  const { pt } = localFrame(x, b.y, z, rot);
  // Concrete plinth + projecting floor-slab sunshades + vertical aluminum brise-soleil fins
  kit.box({ x, y: b.y, z, w: b.w + 0.8, d: b.d + 0.8, h: 0.85, rot, color: '#5a616b', reserve: false });
  for (let fy = 4.5; fy < b.h - 1.5; fy += 4.5) {
    kit.box({ x, y: b.y + fy, z, w: b.w + 0.9, d: b.d + 0.9, h: 0.28, rot, color: '#d4dce4', mat: mMetal, reserve: false });
  }
  const nFins = Math.max(4, Math.min(isHi ? 8 : 5, Math.round(b.d / 4.8)));
  for (let i = 0; i <= nFins; i++) {
    const fz = (i / nFins - 0.5) * (b.d - 0.6);
    for (const sx of [-1, 1]) {
      const [fx, fy, fzW] = pt(sx * (b.w * 0.5 + 0.18), 0.9, fz);
      kit.box({ x: fx, y: fy, z: fzW, w: 0.34, d: 0.18, h: b.h - 0.9, rot, color: '#cfd7e0', mat: mMetal, reserve: false });
    }
  }

  if (sawtooth) {
    // Mini angular sawtooth north-light skylight monitors echoing Silverstone Wing's geometry
    const nMon = 3;
    const { pt: ptTop } = localFrame(x, b.top, z, rot);
    for (let i = 0; i < nMon; i++) {
      const lz = (i / (nMon - 1) - 0.5) * (b.d * 0.64);
      const mW = b.w * 0.84, mD = b.d * 0.24;
      const pFL = ptTop(-mW * 0.5, 2.6, lz - mD * 0.45);
      const pFR = ptTop(mW * 0.5, 2.6, lz - mD * 0.45);
      const pBL = ptTop(-mW * 0.5, 0.2, lz + mD * 0.45);
      const pBR = ptTop(mW * 0.5, 0.2, lz + mD * 0.45);
      kit.ribbon({ a: [pFL, pFR], b: [pBL, pBR], color: '#e8edf2', under: '#3d4550', mat: mMetal });
      kit.quad({
        points: [ptTop(-mW * 0.5, 0, lz - mD * 0.45), ptTop(mW * 0.5, 0, lz - mD * 0.45), pFR, pFL],
        color: '#557b98', mat: matOf(kit, 'glass'), twoSided: true,
      });
    }
    kit.box({ x, y: b.top + 0.1, z, w: b.w + 1.6, d: b.d + 1.6, h: 0.42, rot, color: '#2d333c', mat: mMetal, reserve: false });
    kit.box({ x, y: b.top + 0.52, z, w: b.w + 1.7, d: b.d + 1.7, h: 0.24, rot, color: accent, mat: mMetal, reserve: false });
  } else {
    canopyRoof(kit, {
      x, y: b.top, z, w: b.w, d: b.d, rot,
      clearH: 2.8, overW: 2.8, overD: 2.2,
      roofColor: '#e6ebf0', soffitColor: '#3c434d', accentColor: accent, colColor: '#2d333c',
      railing: true, vColumns: true, nightWash: false,
    });
    if (isHi) {
      roofPlant(kit, {
        x, y: b.top + 3.78, z, w: b.w + 0.8, d: b.d + 0.6, rot,
        parapet: false, plantColor: '#a2aab4', accentColor: accent, helipad,
      });
    }
  }
  return b;
}

// Elevated glazed structural-steel campus skybridge linking West CFD Lab <-> Hero Aero Hangar
function buildSkybridge(kit, pA, pB, yBase) {
  const mMetal = matOf(kit, 'metal');
  const mGlass = matOf(kit, 'glass');
  const dx = pB[0] - pA[0], dz = pB[1] - pA[1];
  const span = Math.hypot(dx, dz);
  if (span < 4) return;
  const rot = Math.atan2(dx, dz);
  const mx = (pA[0] + pB[0]) * 0.5, mz = (pA[1] + pB[1]) * 0.5;
  const bw = 4.6, bh = 3.5;
  reserveRect(kit, mx, mz, bw + 1.0, span + 1.0, rot, 5.0);

  // Floor & roof structural decks + panoramic tinted glazing
  kit.box({ x: mx, y: yBase, z: mz, w: bw, d: span, h: 0.42, rot, color: '#303741', mat: mMetal, reserve: false });
  kit.box({ x: mx, y: yBase + 0.42, z: mz, w: bw - 0.35, d: span - 0.2, h: bh - 0.72, rot, color: '#587d9a', mat: mGlass, reserve: false });
  kit.box({ x: mx, y: yBase + bh - 0.30, z: mz, w: bw + 0.35, d: span + 0.2, h: 0.34, rot, color: '#e6ebf0', mat: mMetal, reserve: false });
  kit.box({ x: mx, y: yBase + bh + 0.04, z: mz, w: bw + 0.42, d: span + 0.24, h: 0.16, rot, color: '#c42e2e', mat: mMetal, reserve: false });

  // External diagonal Pratt-truss steel chords & central V-pier support
  const { pt } = localFrame(mx, yBase, mz, rot);
  const bays = Math.max(3, Math.round(span / 4.5));
  for (let i = 0; i < bays; i++) {
    const z0 = (i / bays - 0.5) * span, z1 = ((i + 1) / bays - 0.5) * span;
    for (const sx of [-1, 1]) {
      const lx = sx * (bw * 0.5 + 0.06);
      kit.beam({ from: pt(lx, 0.2, z0), to: pt(lx, bh - 0.15, z1), thick: 0.16, color: '#2a3038', mat: mMetal });
      kit.beam({ from: pt(lx, 0.2, z0), to: pt(lx, bh - 0.15, z0), thick: 0.16, color: '#2a3038', mat: mMetal });
    }
  }
  // Mid-span slender steel V-pier down to tarmac apron
  const yG = kit.groundY(mx, mz);
  const { pt: ptG } = localFrame(mx, yG, mz, rot);
  for (const sx of [-1, 1]) {
    kit.beam({ from: ptG(sx * 1.1, 0, 0), to: pt(sx * 1.9, 0.05, -2.0), thick: 0.28, color: '#2f3640', mat: mMetal });
    kit.beam({ from: ptG(sx * 1.1, 0, 0), to: pt(sx * 1.9, 0.05, 2.0), thick: 0.28, color: '#2f3640', mat: mMetal });
  }
}

export default {
  id: 'silverstone',
  config() {
    return {};
  },
  build(ctx) {
    const { kit, path } = ctx;
    const isLow = kit.quality === 'low';
    const isHi = kit.quality === 'high';
    const pitSide = path.pit.sign > 0 ? 'L' : 'R';
    const trackDir = pitSide === 'R' ? 1 : -1;
    const p0 = ctx.behindWall(0, pitSide, 42);
    const mMetal = matOf(kit, 'metal');

    // 1. Paddock tarmac plaza behind the pit complex
    const padC = ctx.behindWall(10, pitSide, 46);
    if (safePlace(ctx, padC.x, padC.z, 22)) {
      kit.decal({ x: padC.x, z: padC.z, w: 54, d: 245, rot: p0.h, color: '#454950' });
    }

    // 2. Signature Silverstone Angular Folded-Origami Wing Complex (4 iconic bays spanning 190m)
    const wingBays = [
      { s: -74, off: 37, w: 18, d: 42, h: 14.0, peak: 0.52, tilt: 7.4 },
      { s: -26, off: 38, w: 20, d: 46, h: 15.8, peak: 0.65, tilt: 8.6 },
      { s: 26,  off: 38, w: 20, d: 46, h: 16.0, peak: 0.55, tilt: 8.2 },
      { s: 76,  off: 37, w: 18, d: 42, h: 14.2, peak: 0.48, tilt: 7.0 },
    ];
    for (const wb of wingBays) {
      const p = ctx.behindWall(wb.s, pitSide, wb.off);
      if (!safePlace(ctx, p.x, p.z, Math.max(wb.w, wb.d) * 0.52)) continue;
      buildWingSawtoothBay(kit, p.x, p.z, wb.w, wb.d, wb.h, p.h, wb.peak, wb.tilt, trackDir);
    }

    // 3. Second-row Paddock Team Hospitality & Conference Units (wallPit + 66m)
    for (const ds of [-55, 5, 65]) {
      const p = ctx.behindWall(ds, pitSide, 66);
      if (!safePlace(ctx, p.x, p.z, 20)) continue;
      buildTechLab(kit, p.x, p.z, 15, 38, 13.5, p.h, {
        style: 'hotel', col: '#e4e8ed', accent: '#c42e2e', helipad: ds === 5,
      });
    }

    // 4. Chamfered Silverstone Race Control & Timing Tower at pit exit (s = +136)
    const ct = ctx.behindWall(136, pitSide, 26);
    if (safePlace(ctx, ct.x, ct.z, 10)) {
      reserveRect(kit, ct.x, ct.z, 20.8, 20.0, ct.h, isLow ? 3.5 : 5.5);
      if (isLow) {
        const b = kit.building({ x: ct.x, z: ct.z, w: 12, d: 14, h: 17.0, rot: ct.h, style: 'hotel', color: '#e4e8ec', roof: 'flat', roofColor: '#48505a' });
        kit.box({ x: ct.x, y: b.top + 0.4, z: ct.z, w: 14.0, d: 15.8, h: 3.8, rot: ct.h, color: '#6086a4', mat: matOf(kit, 'glass'), reserve: false });
        kit.box({ x: ct.x, y: b.top + 4.2, z: ct.z, w: 16.4, d: 17.6, h: 0.85, rot: ct.h, color: '#eef2f5', mat: mMetal, reserve: false });
        kit.beam({ from: [ct.x, b.top + 5.1, ct.z], to: [ct.x, b.top + 14.0, ct.z], thick: 0.34, color: '#cdd3da', mat: mMetal });
      } else {
        const t = controlTower(kit, {
          x: ct.x, z: ct.z, rot: ct.h, w: 12.2, d: 14.2, h: 17.5,
          style: 'hotel', wallColor: '#e5e9ee', glassColor: '#486c88',
          roofColor: '#eef2f6', accentColor: '#c42e2e', mastH: 10.5,
        });
        // Signature Silverstone canted angular origami visor blade over the control deck
        const { pt: ptCT } = localFrame(ct.x, t.deckTop - 0.1, ct.z, ct.h);
        const pFL = ptCT(trackDir * 10.2, 2.8, -9.8);
        const pFR = ptCT(trackDir * 10.2, 1.9, 9.8);
        const pBL = ptCT(-trackDir * 9.0, 0.3, -9.8);
        const pBR = ptCT(-trackDir * 9.0, 0.5, 9.8);
        kit.ribbon({ a: [pFL, pFR], b: [pBL, pBR], color: '#eff3f7', under: '#38404a', mat: mMetal });
        kit.beam({ from: pFL, to: pFR, thick: 0.44, color: '#c42e2e', mat: mMetal });
        kit.beam({ from: pFL, to: pBL, thick: 0.38, color: '#2b313a', mat: mMetal });
        kit.beam({ from: pFR, to: pBR, thick: 0.38, color: '#2b313a', mat: mMetal });
      }
    }

    // 5. Silverstone Technology Park: Complete F1 Aero & Wind-Tunnel Engineering Campus!
    // Campus tarmac courtyard apron & paved plaza grounding the hero campus at (188, -748)
    // (rot=1.50 => w runs N-S, d runs E-W)
    if (!isLow && safePlace(ctx, 188, -732, 34)) {
      kit.decal({ x: 188, z: -732, w: 102, d: 158, rot: 1.50, color: '#474c54' });
      // Crisp light-grey pedestrian campus spine plaza between Hero Hangar & South HQ
      kit.decal({ x: 188, z: -718, w: 22, d: 92, rot: 1.50, color: '#6b717a' });
    }

    // Hero Centerpiece: Ribbed F1 Aero & Wind-Tunnel Hangar at (188, -748) + flanking Tech Park buildings
    const techCampus = [
      { x: 172, z: -962, w: 26, d: 44, h: 12.5, rot: 1.48, hangar: true, hero: false },
      { x: 268, z: -978, w: 24, d: 40, h: 11.8, rot: 1.48, hangar: true, hero: false },
      { x: 356, z: -992, w: 20, d: 34, h: 14.5, rot: 1.48, hangar: false },
      { x: 188, z: -748, w: 26, d: 42, h: 12.4, rot: 1.50, hangar: true, hero: true, windTunnel: true },
      { x: 286, z: -752, w: 22, d: 36, h: 14.8, rot: 1.50, hangar: false },
    ];
    let heroHangarY = 0;
    for (const tc of techCampus) {
      if (!safePlace(ctx, tc.x, tc.z, Math.max(tc.w, tc.d) * 0.55)) continue;
      if (tc.hangar) {
        const b = buildTechHangar(kit, tc.x, tc.z, tc.w, tc.d, tc.h, tc.rot, {
          hero: tc.hero, windTunnel: tc.windTunnel,
        });
        if (tc.hero) heroHangarY = b.y;
      } else {
        buildTechLab(kit, tc.x, tc.z, tc.w, tc.d, tc.h, tc.rot, {
          style: 'glass', col: '#769ab6', accent: '#c42e2e',
        });
      }
    }

    // Flanking Silverstone Technology Park Campus Wings framing (188, -748) on med/high!
    // (All verified 115m..163m clear of track; turns "the lonely barrel-roof box" into a true F1 campus!)
    if (!isLow) {
      // West Composite & CFD R&D Lab linked via elevated glazed skybridge to Hero Hangar
      if (safePlace(ctx, 136, -736, 20)) {
        buildTechLab(kit, 136, -736, 18, 30, 11.4, 1.50, {
          style: 'glass', col: '#6c90ac', accent: '#c42e2e',
        });
        buildSkybridge(kit, [148, -741], [169, -745], heroHangarY + 5.6);
      }
      // East Powertrain & Simulator Studio with angular sawtooth north-light monitors
      if (safePlace(ctx, 238, -740, 18)) {
        buildTechLab(kit, 238, -740, 18, 28, 10.8, 1.50, {
          style: 'hotel', col: '#e2e7ec', accent: '#c42e2e', sawtooth: true,
        });
      }
      // South Innovation HQ & Helipad Pavilion closing the campus courtyard
      if (safePlace(ctx, 188, -692, 22)) {
        buildTechLab(kit, 188, -692, 20, 44, 12.2, 1.50, {
          style: 'glass', col: '#7094b0', accent: '#c42e2e', helipad: isHi,
        });
      }
    }
  },
};
