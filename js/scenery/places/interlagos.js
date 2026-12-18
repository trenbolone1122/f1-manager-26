// Interlagos (Sao Paulo): stepped Paulista paddock & hillside retaining terraces,
// pit-exit Race Control tower, and dense Paulista residential high-rise bowl with
// sculpted modernist crowns, caixa d'agua mechanical penthouses & rooftop helipads.
import { controlTower, canopyRoof, towerCrown, roofPlant, localFrame, matOf } from '../landmark-kit.js';

export default {
  id: 'interlagos',
  build(ctx) {
    const { kit, path, quality, clearOfTrack } = ctx;
    const { groundRange } = kit;
    const isLow = quality === 'low';
    const hi = quality === 'high', med = !isLow;
    if (med) kit.setChunk(2400, 800);

    const reserveRect = (x, z, w, d, rot, pad = 22.5) => {
      const c = Math.cos(rot), s = Math.sin(rot);
      const cell = Math.max(10, Math.min(18, Math.min(w, d)));
      const nx = Math.max(1, Math.ceil(w / cell)), nz = Math.max(1, Math.ceil(d / cell));
      const r = 0.5 * Math.hypot(w / nx, d / nz) + pad;
      for (let i = 0; i < nx; i++) {
        const lx = ((i + 0.5) / nx - 0.5) * w;
        for (let j = 0; j < nz; j++) {
          const lz = ((j + 0.5) / nz - 0.5) * d;
          kit.reserve({ x: x + lx * c + lz * s, z: z - lx * s + lz * c, r });
        }
      }
    };

    const HOTEL_PAL = ['#f0ebe0', '#e4dccb', '#d4dade', '#e8ccb0', '#dfd9ce', '#cbd4dc', '#eadac2'];
    const STUCCO_PAL = ['#efe6d6', '#e0b898', '#e6cfa2', '#d8d2c6', '#dfb294', '#e8dfd0'];
    const GLASS_PAL = ['#7aa4be', '#8cb4c2', '#a8b8c4', '#b89e7c'];

    // Paulista residential apartment slab (predio) anchored into steep Interlagos slopes
    // with buttressed concrete retaining plinth, wrap-around balcony slabs, and sculpted tower crowns
    function addPredio(x, z, w, d, h, rot, style, color, {
      waterTower = true, balconies = true, crownType = 0, helipad = false,
    } = {}) {
      if (!clearOfTrack(x, z, Math.hypot(w, d) * 0.56, 12)) return;
      const g = groundRange(x, z, w + 2, d + 2, rot);
      const slope = Math.max(0, g.hi - g.lo);
      const yBase = g.hi - Math.min(2.5, slope * 0.4);
      const plH = Math.max(4.5, slope + 5.0);
      const mMetal = matOf(kit, 'metal');
      const mGlass = matOf(kit, 'glass');

      // Concrete retaining foundation plinth so zero corners float on steep hillside embankments
      kit.box({ x, z, y: yBase - plH, w: w + 1.2, d: d + 1.2, h: plH + 0.6, rot, color: '#8e8a82', topColor: '#a8a49c', reserve: true });
      reserveRect(x, z, w + 2, d + 2, rot);
      const b = kit.building({ x, z, y: yBase, w, d, h, rot, style, color, roof: 'flat', roofColor: '#bfb8aa', plinth: false, reserve: false });
      const top = b.top;

      // Low-tier lean cap (strictly <= 1,996t / 4c baseline — ZERO pk_metal / pk_glass!)
      if (isLow) {
        if (waterTower && h >= 28) {
          const pw = Math.min(w * 0.44, 10.5), pd = Math.min(d * 0.44, 9.5), ph = 5.0 + (h > 55 ? 2.4 : 0);
          kit.box({ x, z, y: top, w: pw, d: pd, h: ph, rot, color: '#d8d2c6', topColor: '#b8b2a6', reserve: false });
        }
        return;
      }

      const { pt } = localFrame(x, yBase, z, rot);

      // Rhythmic concrete retaining buttresses & podium stringcourse on steep embankments
      if (hi && plH >= 6.0) {
        const nBut = Math.max(3, Math.round(w / 8));
        for (let i = 0; i < nBut; i++) {
          const lx = (i / (nBut - 1) - 0.5) * (w - 2.4);
          for (const sz of [-1, 1]) {
            const [bx, , bz] = pt(lx, 0, sz * (d * 0.5 + 0.85));
            kit.box({ x: bx, y: yBase - plH, z: bz, w: 0.95, d: 0.95, h: plH + 0.5, rot, color: '#7d7970', reserve: false });
          }
        }
      }
      // Subtle horizontal precast concrete balcony slab bands & corner pilasters on prominent towers
      if (balconies && hi && h >= 48) {
        const step = 14.0;
        for (let by = yBase + 11; by < top - 5; by += step) {
          kit.box({ x, z, y: by, w: w + 1.35, d: d + 1.35, h: 0.46, rot, color: '#e2dcd0', reserve: false });
        }
        for (const [sx, sz] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) {
          const [fx, , fz] = pt(sx * (w * 0.5 + 0.18), 0, sz * (d * 0.5 + 0.18));
          kit.box({ x: fx, y: yBase, z: fz, w: 0.72, d: 0.72, h: h + 0.8, rot, color: '#d6d0c4', reserve: false });
        }
      }

      // Sculpted Paulista Rooftop Tower Crowns (4 distinct architectural idioms across the Sao Paulo skyline!)
      if (!waterTower || h < 28) {
        kit.box({ x, z, y: top, w: w + 0.6, d: d + 0.6, h: 0.75, rot, color: '#cdc6b8', reserve: false });
        return;
      }

      const { pt: ptTop } = localFrame(x, top, z, rot);
      const kind = crownType % 4;
      if (kind === 0) {
        // Type A: Iconic Sao Paulo Brutalist Caixa d'Agua + cantilevered sun-hood + optional rooftop helipad
        kit.box({ x, z, y: top, w: w + 0.9, d: d + 0.9, h: 1.0, rot, color: '#d8d2c6', reserve: false });
        const pw = Math.min(w * 0.50, 12.2), pd = Math.min(d * 0.52, 10.6), ph = 5.6 + (h > 75 ? 3.0 : 0);
        // Recessed glazed sky-lounge collar beneath concrete water-tank tower
        kit.box({ x, z, y: top + 1.0, w: pw + 1.2, d: pd + 1.2, h: 2.2, rot, color: '#4c728a', mat: mGlass, lit: 0.55, reserve: false });
        kit.box({ x, z, y: top + 3.2, w: pw, d: pd, h: ph, rot, color: '#dcd6ca', topColor: '#bab4a8', reserve: false });
        // Overhanging modernist brise-soleil concrete roof canopy + twin slender aerial masts
        kit.box({ x, z, y: top + 3.2 + ph, w: pw + 2.2, d: pd + 2.2, h: 0.72, rot, color: '#c4bdb0', mat: mMetal, reserve: false });
        for (const sx of [-0.32, 0.32]) {
          const [mx, , mz] = ptTop(sx * pw, 0, 0);
          kit.cylinder({ x: mx, y: top + 3.9 + ph, z: mz, r: 0.22, rTop: 0.06, h: h > 85 ? 11.0 : 6.5, sides: 6, color: '#cfd6de', mat: mMetal, reserve: false });
        }
        if (helipad && h >= 92) {
          roofPlant(kit, { x, y: top + 3.9 + ph, z, w: pw + 2.0, d: pd + 2.0, rot, parapet: false, helipad: true });
        }
      } else if (kind === 1) {
        // Type B: Modernist Paulista Glass & Steel Crown via shared towerCrown helper
        towerCrown(kit, {
          x, y: top, z, w, d, rot,
          crownH: h > 80 ? 7.8 : 5.4,
          finH: 0, baseY: yBase,
          color: '#d4d8de',
          glassColor: '#4c7692',
          accentColor: h > 95 ? '#d4b86a' : null,
          spireH: h > 90 ? 14 : 6,
        });
      } else if (kind === 2) {
        // Type C: Stepped Paulista Pergola Terrace Crown with concrete brise-soleil ribs & mechanical core
        kit.box({ x, z, y: top, w: w + 0.8, d: d + 0.8, h: 0.9, rot, color: '#d8d2c6', reserve: false });
        const cw = w * 0.74, cd = d * 0.74, ch = h > 70 ? 5.6 : 4.0;
        kit.box({ x, z, y: top + 0.9, w: cw, d: cd, h: ch, rot, color: '#537994', mat: mGlass, lit: 0.55, reserve: false });
        // Overhanging open concrete pergola frame + 4 longitudinal brise-soleil beams
        const py = top + 0.9 + ch;
        for (const sz of [-1, 1]) {
          const [bx, , bz] = ptTop(0, 0, sz * cd * 0.52);
          kit.box({ x: bx, y: py, z: bz, w: cw + 2.4, d: 0.65, h: 0.85, rot, color: '#e2dcd0', reserve: false });
        }
        for (let bi = -2; bi <= 2; bi++) {
          const [bx, , bz] = ptTop(bi * (cw * 0.22), 0, 0);
          kit.box({ x: bx, y: py + 0.15, z: bz, w: 0.52, d: cd + 2.2, h: 0.55, rot, color: '#d0c9bc', reserve: false });
        }
        // Central sculptural water-tank drum rising cleanly from pergola center
        kit.cylinder({ x, y: py + 0.6, z, r: Math.min(w, d) * 0.18, rTop: Math.min(w, d) * 0.16, h: 4.4, sides: hi ? 12 : 8, color: '#d8d2c6', reserve: false });
      } else {
        // Type D: Sloped Contemporary Glass & Aluminum Louvered Crown (signature corporate/condo towers)
        const cw = w * 0.84, cd = d * 0.84, slH = h > 80 ? 9.5 : 6.4;
        kit.box({ x, z, y: top, w: w + 0.7, d: d + 0.7, h: 0.8, rot, color: '#c6cdd6', mat: mMetal, reserve: false });
        const rA = [ptTop(-cw * 0.5, 0.8, -cd * 0.5), ptTop(-cw * 0.5, 0.8, cd * 0.5)];
        const rB = [ptTop(cw * 0.5, slH, -cd * 0.5), ptTop(cw * 0.5, slH, cd * 0.5)];
        kit.ribbon({ a: rA, b: rB, color: '#6b9ab8', under: '#43586b', mat: mGlass });
        kit.beam({ from: rB[0], to: rB[1], thick: 0.72, color: '#dce2e8', mat: mMetal });
        const [mx, , mz] = ptTop(cw * 0.16, 0, 0);
        kit.box({ x: mx, y: top + 0.8, z: mz, w: cw * 0.54, d: cd * 0.82, h: slH * 0.65, rot, color: '#687482', mat: mMetal, reserve: false });
        if (h > 85) {
          const [sx, , sz] = ptTop(cw * 0.36, 0, 0);
          kit.cylinder({ x: sx, y: top + slH - 0.3, z: sz, r: 0.45, rTop: 0.08, h: 12.0, sides: 8, color: '#d6dde4', mat: mMetal, reserve: false });
        }
      }
    }

    // Stepped Concrete Retaining-Wall Hospitality Terrace & Viewing Deck (authentic Interlagos bowl architecture!)
    // Rhythmic vertical concrete buttresses, cantilevered viewing decks with glass balustrades, and cantilevered steel canopy.
    function buildRetainingTerrace(x, z, rot, { w = 16, d = 44, tiers = 2, minWallH = 4.6, accent = '#1c7c4a', canopy = true } = {}) {
      if (isLow) return; // Zero low-tier footprint so low stays strictly <= 1,996t / 4c!
      if (!clearOfTrack(x, z, Math.hypot(w, d) * 0.54, 8)) return;
      const mMetal = matOf(kit, 'metal');
      const mGlass = matOf(kit, 'glass');
      const gr = groundRange(x, z, w + 4, d + 4, rot);
      const baseY = gr.lo;
      const slope = Math.max(0, gr.hi - gr.lo);
      const wallH = Math.max(minWallH, slope + 3.4);
      const { pt } = localFrame(x, baseY, z, rot);
      reserveRect(x, z, w + 4, d + 4, rot);

      // 1. Primary battered architectural concrete retaining wall anchored firmly below slope
      kit.box({ x, y: baseY - 2.0, z, w, d, h: wallH + 2.0, rot, color: '#9c9890', topColor: '#c2bdb2', reserve: false });
      // Bold rhythmic vertical modernist concrete buttress piers along both long retaining faces
      const nBut = Math.max(4, Math.round(d / 6.5));
      for (let i = 0; i < nBut; i++) {
        const lz = (i / (nBut - 1) - 0.5) * (d - 2.4);
        for (const sx of [-1, 1]) {
          const [bx, by, bz] = pt(sx * (w * 0.5 + 0.55), -1.2, lz);
          kit.box({ x: bx, y: by, z: bz, w: 1.2, d: 0.95, h: wallH + 1.3, rot, color: '#7f7b73', reserve: false });
        }
      }
      // Crisp projecting concrete coping cornice & Brazilian emerald/gold architectural accent stripe
      kit.box({ x, y: baseY + wallH - 0.15, z, w: w + 1.8, d: d + 1.4, h: 0.55, rot, color: '#e6e2d8', mat: mMetal, bottom: true, reserve: false });
      kit.box({ x, y: baseY + wallH - 0.45, z, w: w + 1.9, d: d + 1.5, h: 0.28, rot, color: accent, mat: mMetal, reserve: false });

      // Glass balustrade along primary terrace perimeter
      for (const sx of [-1, 1]) {
        const [gx, gy, gz] = pt(sx * (w * 0.5 + 0.72), wallH + 0.4, 0);
        kit.box({ x: gx, y: gy, z: gz, w: 0.10, d: d + 0.8, h: 1.02, rot, color: '#7ea8c2', mat: mGlass, near: true, reserve: false });
        kit.box({ x: gx, y: gy + 1.02, z: gz, w: 0.16, d: d + 1.0, h: 0.09, rot, color: '#d8dee4', mat: mMetal, near: true, reserve: false });
      }

      // 2. Stepped Upper VIP Glazed Hospitality Terrace Tier (on 2-tier terraces)
      let topDeckY = baseY + wallH + 0.4;
      let topW = w - 1.2, topD = d - 2.0;
      if (tiers >= 2) {
        const uW = w * 0.72, uD = d * 0.86, uH = 4.2;
        kit.box({ x, y: topDeckY, z, w: uW, d: uD, h: uH, rot, color: '#4d7c99', mat: mGlass, lit: 0.65, reserve: false });
        // Structural vertical dark-steel mullions on upper VIP glazing
        const nMul = hi ? 8 : 5;
        for (let i = 0; i <= nMul; i++) {
          const lz = (i / nMul - 0.5) * (uD - 0.4);
          for (const sx of [-1, 1]) {
            const [mx, my, mz] = pt(sx * (uW * 0.5 + 0.08), wallH + 0.4, lz);
            kit.box({ x: mx, y: my, z: mz, w: 0.18, d: 0.16, h: uH, rot, color: '#2e353e', mat: mMetal, near: true, reserve: false });
          }
        }
        // Cantilevered upper VIP viewing balcony slab
        kit.box({ x, y: topDeckY + uH, z, w: uW + 3.4, d: uD + 2.4, h: 0.46, rot, color: '#ece9e0', mat: mMetal, bottom: true, reserve: false });
        topDeckY += uH + 0.46;
        topW = uW + 2.4;
        topD = uD + 1.4;
      }

      // 3. Sweeping Cantilevered Hospitality Canopy crowning the terrace
      if (canopy) {
        canopyRoof(kit, {
          x, y: topDeckY, z, w: topW, d: topD, rot,
          clearH: 3.5, overW: 3.8, overD: 3.0,
          roofColor: '#f2f1ec', soffitColor: '#484f58', accentColor: accent,
          colColor: '#363d46', railing: true, vColumns: true,
        });
      }
    }

    // 1. West & Northwest Juncao / Reta Oposta Ridge — directly framed ahead & sweeping wide from s=3240!
    const juncaoRidge = [
      [-365, -625, 28, 16, 56,  0.34, 'hotel',  0],
      [-430, -665, 32, 18, 72,  0.32, 'hotel',  3],
      [-515, -705, 30, 18, 84,  0.30, 'hotel',  1],
      [-605, -745, 34, 18, 96,  0.28, 'glass',  0],
      [-460, -565, 26, 16, 62,  0.38, 'stucco', 1],
      [-545, -605, 30, 16, 76,  0.34, 'hotel',  2],
      [-635, -650, 32, 18, 88,  0.30, 'hotel',  4],
      [-725, -715, 34, 20, 102, 0.26, 'hotel',  5],
      [-285, -695, 26, 16, 54,  0.22, 'hotel',  6],
      [-380, -745, 30, 18, 74,  0.26, 'stucco', 2],
      [-485, -795, 32, 18, 86,  0.24, 'hotel',  0],
      [-685, -830, 34, 20, 94,  0.22, 'glass',  1],
      [-520, -490, 28, 16, 58,  0.42, 'hotel',  3],
      [-610, -535, 30, 18, 70,  0.38, 'stucco', 4],
      [-715, -595, 32, 18, 82,  0.34, 'hotel',  1],
      [-465, -405, 26, 16, 52,  0.48, 'stucco', 0],
      [-560, -430, 28, 18, 66,  0.44, 'hotel',  5],
      [-205, -745, 28, 16, 64,  0.14, 'hotel',  2],
      [-110, -785, 30, 18, 72,  0.10, 'stucco', 5],
      [ -15, -790, 28, 16, 60,  0.04, 'hotel',  4],
    ];
    for (let i = 0; i < juncaoRidge.length; i++) {
      if (!med && (i % 2 === 1)) continue;
      const [x, z, w, d, h, rot, st, ci] = juncaoRidge[i];
      const pal = st === 'glass' ? GLASS_PAL : st === 'stucco' ? STUCCO_PAL : HOTEL_PAL;
      addPredio(x, z, w, d, h, rot, st, pal[ci % pal.length], {
        waterTower: true, balconies: i < 12,
        crownType: st === 'glass' ? 3 : i, helipad: i === 7,
      });
    }

    // 2. East & Northeast Bowl Rim (Socorro / Veleiros) — dense Paulista apartment amphitheatre framed from s=2280!
    const eastRidge = [
      [410, -465, 32, 18, 92,  -0.28, 'hotel',  0],
      [442, -328, 34, 18, 102, -0.24, 'hotel',  3],
      [472, -182, 34, 18, 98,  -0.18, 'stucco', 1],
      [505,  -42, 32, 18, 94,  -0.12, 'hotel',  4],
      [545,  130, 32, 18, 88,  -0.06, 'stucco', 2],
      [485, -245, 30, 18, 86,  -0.24, 'hotel',  1],
      [515, -115, 30, 18, 88,  -0.16, 'hotel',  2],
      [475, -395, 30, 18, 94,  -0.30, 'stucco', 4],
      [545, -310, 34, 20, 118, -0.22, 'hotel',  3],
      [615, -560, 36, 20, 126, -0.26, 'hotel',  0],
      [660, -395, 36, 20, 134, -0.22, 'glass',  2],
      [595, -210, 34, 20, 114, -0.20, 'hotel',  0],
      [705, -215, 36, 20, 138, -0.18, 'hotel',  5],
      [630, -115, 34, 20, 116, -0.14, 'stucco', 2],
      [750,  -25, 36, 20, 128, -0.12, 'hotel',  6],
      [560, -445, 34, 18, 112, -0.28, 'hotel',  1],
      [655, -485, 36, 20, 122, -0.26, 'glass',  3],
      [615,   35, 32, 18, 106, -0.08, 'stucco', 0],
      [710,  110, 34, 18, 118, -0.06, 'hotel',  3],
      [585,  205, 32, 18, 96,  -0.04, 'hotel',  2],
    ];
    for (let i = 0; i < eastRidge.length; i++) {
      if (!med && (i % 2 === 1)) continue;
      const [x, z, w, d, h, rot, st, ci] = eastRidge[i];
      const pal = st === 'glass' ? GLASS_PAL : st === 'stucco' ? STUCCO_PAL : HOTEL_PAL;
      addPredio(x, z, w, d, h, rot, st, pal[ci % pal.length], {
        waterTower: true, balconies: i < 10,
        crownType: st === 'glass' ? 3 : (i + 1), helipad: i === 9 || i === 12,
      });
    }

    // 3. Lower Hillside Terracotta-Roofed Neighborhood Blocks cascading along both rims
    const hillBlocks = [
      [-310, -565, 20, 14, 15, 0.34, 0],
      [-385, -555, 18, 13, 18, 0.36, 1],
      [-435, -605, 22, 14, 21, 0.32, 2],
      [-235, -625, 20, 14, 16, 0.24, 3],
      [-155, -660, 22, 14, 19, 0.16, 4],
      [-425, -480, 18, 13, 15, 0.42, 5],
      [425, -265, 20, 14, 16, -0.24, 1],
      [445, -190, 22, 14, 18, -0.20, 2],
      [455, -105, 18, 14, 15, -0.14, 0],
      [470,  -20, 20, 14, 17, -0.10, 4],
      [430, -340, 22, 14, 19, -0.28, 3],
      [-340, 645, 26, 16, 44, 0.08, 0],
      [-210, 680, 28, 16, 56, 0.05, 2],
      [ -60, 690, 26, 16, 48, 0.02, 1],
      [  95, 675, 28, 16, 52, -0.04, 3],
    ];
    for (let i = 0; i < hillBlocks.length; i++) {
      if (!med && (i % 2 === 1)) continue;
      const [x, z, w, d, h, rot, ci] = hillBlocks[i];
      if (!clearOfTrack(x, z, 18, 10)) continue;
      if (h >= 34) {
        addPredio(x, z, w, d, h, rot, 'hotel', HOTEL_PAL[ci % HOTEL_PAL.length], { waterTower: true, balconies: false, crownType: i });
      } else {
        const g = groundRange(x, z, w, d, rot);
        const plH = Math.max(4.0, (g.hi - g.lo) + 4.0);
        kit.box({ x, z, y: g.hi - plH - 1, w: w + 0.8, d: d + 0.8, h: plH + 1.2, rot, color: '#948e84', reserve: true });
        reserveRect(x, z, w + 1.5, d + 1.5, rot);
        const b = kit.building({ x, z, y: g.hi - 1.2, w, d, h, rot, style: 'stucco', color: STUCCO_PAL[ci % STUCCO_PAL.length], roof: 'hip', roofColor: '#b4623e', plinth: false, reserve: false });
        if (med) {
          // Overhanging terracotta eave cornice + concrete terrace balcony ledge
          kit.box({ x, y: b.top - 0.15, z, w: b.w + 1.0, d: b.d + 1.0, h: 0.42, rot, color: '#e6ded0', reserve: false });
        }
      }
    }

    // 4. Stepped Paddock & Retaining Terraces + Interlagos Race Control Tower (med/high only, zero low-tier overhead!)
    if (med) {
      const pitSide = path.pit && path.pit.sign > 0 ? 'L' : 'R';
      // A. Elevated 3-Level Paddock Hospitality & Concrete Retaining Terraces towering behind pit complex (Chase s=-75!)
      const pPad1 = ctx.behindWall(-10, pitSide, 38);
      buildRetainingTerrace(pPad1.x, pPad1.z, pPad1.h, { w: 17, d: 54, tiers: 2, minWallH: 9.5, accent: '#1b7a48', canopy: true });
      const pPad2 = ctx.behindWall(66, pitSide, 38);
      buildRetainingTerrace(pPad2.x, pPad2.z, pPad2.h, { w: 17, d: 48, tiers: 2, minWallH: 9.5, accent: '#d6a428', canopy: true });

      // B. Pit-Exit Interlagos Race Control & Timing Tower (framed dead ahead left of straight in Chase s=-75!)
      const ct = ctx.behindWall(152, pitSide, 34);
      if (clearOfTrack(ct.x, ct.z, 12, 6)) {
        controlTower(kit, {
          x: ct.x, z: ct.z, rot: ct.h,
          w: 11.5, d: 13.5, h: 18.5,
          style: 'hotel',
          wallColor: '#eee9df',
          glassColor: '#487996',
          roofColor: '#36414b',
          accentColor: '#1b7a48',
          mastH: 11.0,
        });
        reserveRect(ct.x, ct.z, 14, 16, ct.h);
      }

      // C. Hillside Retaining-Wall VIP Terraces in the Juncao Bowl (DEAD AHEAD in Chase s=3240, Close-Up & TV s=3240!)
      buildRetainingTerrace(115, -573, 1.56, { w: 16, d: 44, tiers: 2, minWallH: 7.0, accent: '#1b7a48', canopy: true });
      buildRetainingTerrace(66, -574, 1.50, { w: 15, d: 36, tiers: 2, minWallH: 6.2, accent: '#d6a428', canopy: true });
      buildRetainingTerrace(133, -643, 1.48, { w: 15, d: 40, tiers: 1, minWallH: 5.5, accent: '#d6a428', canopy: true });
      // Uphill Subida dos Boxes retaining terrace visible ahead of s=3440 Close-Up!
      const p3560 = ctx.behindWall(3560, 'R', 40);
      buildRetainingTerrace(p3560.x, p3560.z, p3560.h, { w: 14, d: 38, tiers: 2, minWallH: 6.5, accent: '#1b7a48', canopy: true });

      // D. Infield Socorro / Bico de Pato Retaining Terraces framing Chase s=2280 & Heli s=2280 DEAD AHEAD!
      buildRetainingTerrace(-263, -196, 0.14, { w: 16, d: 40, tiers: 2, minWallH: 6.5, accent: '#1b7a48', canopy: true });
      buildRetainingTerrace(-336, -280, 0.24, { w: 15, d: 36, tiers: 2, minWallH: 6.0, accent: '#d6a428', canopy: true });
      buildRetainingTerrace(-104, -89, 0.35, { w: 15, d: 36, tiers: 2, minWallH: 5.5, accent: '#d6a428', canopy: true });
    }
  },
};
