// Madring (Madrid / Valdebebas / IFEMA): articulated IFEMA space-truss exhibition pavilions,
// trackside Valdebebas hospitality pavilions, pit-exit Race Control tower,
// sculpted Cuatro Torres business skyline quartet, and Castilian courtyard blocks.
import { controlTower, canopyRoof, towerCrown, roofPlant, localFrame, matOf } from '../landmark-kit.js';

export default {
  id: 'madring',

  build(ctx) {
    const { kit, path } = ctx;
    const isLow = ctx.quality === 'low';
    const hi = ctx.quality === 'high';
    if (!isLow) kit.setChunk(2400, 800);

    const mMetal = matOf(kit, 'metal');
    const mGlass = matOf(kit, 'glass');

    const safeClear = (x, z, r, pad = 5) => ctx.clearOfTrack(x, z, r, pad);

    const reserveRect = (x, z, w, d, rot = 0, pad = 10.0) => {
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
    };

    // 1. IFEMA-inspired Modern Spanish Exhibition Hall: travertine plinth, mullioned glazed concourse,
    //    overhanging limestone fascia, exterior exposed steel roof trusses, V-piers, clerestory skylight lantern & sun-louvers.
    function buildIfemaHall(x, z, w, d, h, rot) {
      const r = Math.hypot(w, d) * 0.54;
      if (!safeClear(x, z, r, 5)) return;
      const g = kit.groundRange(x, z, w + 4, d + 4, rot).lo;
      const { pt } = localFrame(x, g, z, rot);
      reserveRect(x, z, w + 10, d + 10, rot, 9.5);

      // Main glazed concourse hall
      kit.building({ x, z, y: g, w, d, h, rot, style: 'glass', color: '#8ab0cc', roof: 'flat', roofColor: '#d9d2c4', reserve: false });
      // Crisp overhanging pale Spanish travertine roof fascia
      kit.box({ x, z, y: g + h - 1.2, w: w + 4.4, d: d + 4.4, h: 2.2, rot, color: '#efe8da', topColor: '#dcd5c6', reserve: false });

      if (isLow) {
        kit.box({ x, z, y: g + h + 1.0, w: w * 0.72, d: d * 0.54, h: 2.4, rot, color: '#d8d2c6', reserve: false });
        const ribs = 4;
        for (let i = 0; i < ribs; i++) {
          const lx = ((i / (ribs - 1)) - 0.5) * (w - 6);
          const p0 = pt(lx, h + 1.2, -(d * 0.5 + 1.4));
          const p1 = pt(lx, h + 1.2, d * 0.5 + 1.4);
          kit.beam({ from: p0, to: p1, thick: 0.85, width: 0.65, color: '#c4bfb4', mat: mMetal });
        }
        return;
      }

      // Stepped limestone exhibition plaza plinth
      kit.box({ x, y: g - 1.5, z, w: w + 6.0, d: d + 6.4, h: 2.6, rot, color: '#cfc7b8', topColor: '#e2dacb', reserve: false });
      // Bold Madrid crimson structural accent band wrapping the overhanging fascia
      kit.box({ x, y: g + h + 0.82, z, w: w + 4.6, d: d + 4.6, h: 0.34, rot, color: '#c0342b', mat: mMetal, reserve: false });

      // Continuous pitched glazed clerestory skylight lantern crowning the hall spine
      const lanW = w * 0.80, lanD = d * 0.48, lanH = 4.4;
      kit.box({ x, y: g + h + 1.0, z, w: lanW, d: lanD, h: lanH, rot, color: '#588aa8', mat: mGlass, lit: 0.65, reserve: false });
      kit.roof({ x, y: g + h + 1.0 + lanH, z, w: lanW + 1.8, d: lanD + 2.0, rot: rot + Math.PI / 2, kind: 'gable', rise: 3.4, color: '#dce1e6' });

      // Exposed exterior steel space-trusses spanning over the hall + twin splayed steel V-piers & tension cables!
      const ribs = hi ? 7 : 5;
      for (let i = 0; i < ribs; i++) {
        const lx = ((i / (ribs - 1)) - 0.5) * (w - 6);
        const zSpan = d * 0.5 + 2.6;
        const p0 = pt(lx, h + 2.0, -zSpan);
        const p1 = pt(lx, h + 2.0, zSpan);
        // Open structural roof truss soaring clear over the fascia
        kit.truss({ from: p0, to: p1, depth: 2.8, width: 1.0, bays: hi ? 7 : 5, thick: 0.26, color: '#dce2e8', mat: mMetal });
        // Splayed architectural V-pier steel columns flanking both facades
        for (const sz of [-1, 1]) {
          const topOuter = pt(lx, h + 1.6, sz * zSpan);
          const topInner = pt(lx, h - 0.8, sz * (d * 0.5 + 0.6));
          const foot = pt(lx, 0.2, sz * (d * 0.5 + 1.8));
          kit.beam({ from: foot, to: topOuter, thick: 0.46, color: '#cfd6de', mat: mMetal });
          kit.beam({ from: foot, to: topInner, thick: 0.36, color: '#8f98a2', mat: mMetal });
        }
      }
      // Horizontal architectural brise-soleil aluminum sun-louvers along both long elevations
      for (const dy of [4.8, 9.6, 13.8]) {
        if (dy > h - 2.2) continue;
        for (const sz of [-1, 1]) {
          const [bx, by, bz] = pt(0, dy, sz * (d * 0.5 + 0.85));
          kit.box({ x: bx, y: by, z: bz, w: w - 1.5, d: 1.35, h: 0.22, rot, color: '#d8d2c6', mat: mMetal, bottom: true, near: true, reserve: false });
        }
      }
      // Vertical curtain-wall mullions on both long facades (near tier)
      const nMul = hi ? 12 : 7;
      for (let i = 0; i <= nMul; i++) {
        const lx = (i / nMul - 0.5) * (w - 2.4);
        for (const sz of [-1, 1]) {
          const [mx, my, mz] = pt(lx, 1.0, sz * (d * 0.5 + 0.14));
          kit.box({ x: mx, y: my, z: mz, w: 0.22, d: 0.24, h: h - 2.2, rot, color: '#39414b', mat: mMetal, near: true, reserve: false });
        }
      }
      // Cantilevered glazed entrance portico along track-facing facade
      const [ex, ey, ez] = pt(0, 1.0, d * 0.5 + 4.4);
      canopyRoof(kit, {
        x: ex, y: ey, z: ez, w: w * 0.44, d: 5.6, rot,
        clearH: 5.0, overW: 3.0, overD: 2.4,
        roofColor: '#f2efe8', soffitColor: '#b88854', accentColor: '#c0342b',
        colColor: '#3a414b', railing: false, vColumns: true,
      });
    }

    // 2. Trackside Madring Contemporary Hospitality Pavilion (glazed hall + brise-soleil fins + cantilevered canopyRoof)
    function buildTracksidePavilion(x, z, rot, { w = 16, d = 34, h = 9.4, accent = '#c0342b' } = {}) {
      if (isLow) return; // Zero low-tier footprint so low stays strictly <= 1,170t / 6c!
      if (!safeClear(x, z, Math.hypot(w, d) * 0.55, 5)) return;
      const b = kit.building({ x, z, w, d, h, rot, style: 'glass', color: '#78a4c2', roof: 'none', reserve: true });
      const { pt } = localFrame(x, b.y, z, rot);
      // Warm Spanish travertine plinth & projecting mid-level VIP balcony deck
      kit.box({ x, y: b.y - 1.2, z, w: b.w + 4.4, d: b.d + 4.4, h: 2.0, rot, color: '#cfc6b6', topColor: '#e4dccd', reserve: false });
      kit.box({ x, y: b.y + b.h * 0.5, z, w: b.w + 3.4, d: b.d + 3.4, h: 0.42, rot, color: '#f2eee6', mat: mMetal, bottom: true, reserve: false });
      for (const sx of [-1, 1]) {
        const [gx, gy, gz] = pt(sx * (b.w * 0.5 + 1.55), b.h * 0.5 + 0.42, 0);
        kit.box({ x: gx, y: gy, z: gz, w: 0.10, d: b.d + 3.0, h: 0.96, rot, color: '#78a2bc', mat: mGlass, near: true, reserve: false });
      }
      // Vertical Spanish terracotta & dark-steel brise-soleil sun-fins along long facades
      const nFin = hi ? 9 : 5;
      for (let i = 0; i <= nFin; i++) {
        const lz = (i / nFin - 0.5) * (b.d - 1.4);
        for (const sx of [-1, 1]) {
          const [fx, fy, fz] = pt(sx * (b.w * 0.5 + 0.24), 0.8, lz);
          kit.box({ x: fx, y: fy, z: fz, w: 0.36, d: 0.16, h: b.h - 0.8, rot, color: i % 2 === 0 ? '#c4764c' : '#3a414b', mat: i % 2 === 0 ? 'solid' : mMetal, near: true, reserve: false });
        }
      }
      canopyRoof(kit, {
        x, y: b.top, z, w: b.w, d: b.d, rot,
        clearH: 3.6, overW: 4.8, overD: 4.0,
        roofColor: '#f2f0ea', soffitColor: '#484f58', accentColor: accent,
        colColor: '#363d46', railing: true, vColumns: true,
      });
    }

    // 3. Sculpted Cuatro Torres Business Quartet (distinct iconic architectural crowns!)
    function buildCuatroTorre(t) {
      if (!safeClear(t.x, t.z, 26, 6)) return;
      reserveRect(t.x, t.z, t.w + 5.5, t.d + 5.5, t.rot, 10.0);
      const g = kit.groundRange(t.x, t.z, t.w + 4, t.d + 4, t.rot).lo;
      // Limestone corporate podium base
      if (!isLow) {
        kit.box({ x: t.x, y: g - 2.0, z: t.z, w: t.w + 5.0, d: t.d + 5.0, h: 12.0, rot: t.rot, color: '#d4cec2', topColor: '#bdb8ae', reserve: true });
      }
      const b = kit.building({
        x: t.x, z: t.z, y: isLow ? undefined : g + 9.5, w: t.w, d: t.d,
        h: isLow ? t.h : t.h - 9.5, rot: t.rot, style: 'glass', color: t.color, roof: 'flat', roofColor: '#d2d8de', reserve: isLow,
      });
      if (!b) return;
      const top = b.top;

      // Low-tier lean silhouettes (strictly <= baseline)
      if (isLow) {
        if (t.crown === 'portal') {
          kit.box({ x: t.x, z: t.z, y: top, w: t.w * 0.9, d: t.d * 0.85, h: 14, rot: t.rot, color: '#d8dee4', mat: mMetal, reserve: false });
        } else if (t.crown === 'stepped') {
          kit.building({ x: t.x, z: t.z, y: top, w: t.w * 0.72, d: t.d * 0.72, h: 20, rot: t.rot, style: 'glass', color: '#d0c4a8', roof: 'flat', roofColor: '#dcd6c8', reserve: false });
        } else if (t.crown === 'spire') {
          kit.box({ x: t.x, z: t.z, y: top, w: t.w * 0.6, d: t.d * 0.6, h: 9, rot: t.rot, color: '#cfd6dc', mat: mMetal, reserve: false });
          kit.beam({ from: [t.x, top + 9, t.z], to: [t.x, top + 30, t.z], thick: 0.9, color: '#dfe4e8', mat: mMetal });
        } else {
          kit.box({ x: t.x, z: t.z, y: top, w: t.w * 0.82, d: t.d * 0.76, h: 12, rot: t.rot, color: '#d5dde4', mat: mMetal, reserve: false });
        }
        return;
      }

      const { pt } = localFrame(t.x, top, t.z, t.rot);
      const { pt: ptBase } = localFrame(t.x, g + 9.5, t.z, t.rot);
      const shaftH = top - (g + 9.5);

      if (t.crown === 'portal') {
        // Iconic Open Twin-Portal Megacolumn Arch Skyscraper
        // Twin full-height vertical steel megacolumns running up the short ends + horizontal sky-beam bands
        for (const sx of [-1, 1]) {
          const [px, py, pz] = ptBase(sx * (t.w * 0.5 + 0.6), 0, 0);
          kit.box({ x: px, y: py, z: pz, w: 3.4, d: t.d * 0.88, h: shaftH + 28, rot: t.rot, color: '#dce2e8', mat: mMetal, reserve: false });
        }
        // Horizontal brushed-steel mechanical refuge bands dividing the tower into 3 dramatic vertical modules
        for (const frac of [0.34, 0.68]) {
          kit.box({ x: t.x, y: g + 9.5 + shaftH * frac, z: t.z, w: t.w + 1.4, d: t.d + 0.8, h: 3.4, rot: t.rot, color: '#c4ccd4', mat: mMetal, reserve: false });
        }
        // Soaring open rectangular sky-portal arch lintel spanning between the twin megacolumns (with true open sky window!)
        kit.box({ x: t.x, y: top + 21.5, z: t.z, w: t.w + 4.8, d: t.d * 0.90, h: 6.5, rot: t.rot, color: '#e4e8ee', mat: mMetal, bottom: true, reserve: false });
        // Recessed mechanical core box inside lower portion of portal + bold crimson arch inner stripe
        kit.box({ x: t.x, y: top, z: t.z, w: t.w * 0.56, d: t.d * 0.66, h: 7.5, rot: t.rot, color: '#586878', mat: mMetal, reserve: false });
        kit.box({ x: t.x, y: top + 20.8, z: t.z, w: t.w - 2.0, d: t.d * 0.84, h: 0.7, rot: t.rot, color: '#c4362c', mat: mMetal, bottom: true, reserve: false });
      } else if (t.crown === 'chamfer') {
        // Faceted Glass Crystal Crown: sweeping beveled prism peaks + glowing interior lantern + diagonal ribs
        const peakH = 26;
        // Full-height corner silver mullions
        for (const [sx, sz] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) {
          const [fx, fy, fz] = ptBase(sx * (t.w * 0.5 + 0.2), 0, sz * (t.d * 0.5 + 0.2));
          kit.box({ x: fx, y: fy, z: fz, w: 0.95, d: 0.95, h: shaftH, rot: t.rot, color: '#d4dce4', mat: mMetal, reserve: false });
        }
        // 4-sided faceted inward-tapering crystalline crown prism (4 trapezoidal glass ribbons + crisp silver ridges!)
        const hw0 = t.w * 0.5, hd0 = t.d * 0.5;
        const hw1 = t.w * 0.28, hd1 = t.d * 0.24;
        const c0 = [pt(-hw0, 0, -hd0), pt(hw0, 0, -hd0), pt(hw0, 0, hd0), pt(-hw0, 0, hd0)];
        const c1 = [pt(-hw1, peakH * 0.82, -hd1), pt(hw1, peakH, -hd1), pt(hw1, peakH, hd1), pt(-hw1, peakH * 0.82, hd1)];
        for (let k = 0; k < 4; k++) {
          const nk = (k + 1) % 4;
          kit.ribbon({ a: [c0[k], c0[nk]], b: [c1[k], c1[nk]], color: '#7eaed0', under: '#4c6d88', mat: mGlass });
          kit.beam({ from: c0[k], to: c1[k], thick: 0.72, color: '#e4eaf0', mat: mMetal });
          kit.beam({ from: c1[k], to: c1[nk], thick: 0.65, color: '#eef2f6', mat: mMetal });
        }
        // Illuminated vertical interior sky-garden atrium column inside crystal crown
        kit.box({ x: t.x, y: top, z: t.z, w: t.w * 0.44, d: t.d * 0.44, h: peakH * 0.74, rot: t.rot, color: '#608aa8', mat: mGlass, lit: 0.7, reserve: false });
      } else if (t.crown === 'stepped') {
        // Warm Champagne Stepped Sky-Crown with rhythmic horizontal louver rings & rooftop lantern
        for (const frac of [0.28, 0.56, 0.84]) {
          kit.box({ x: t.x, y: g + 9.5 + shaftH * frac, z: t.z, w: t.w + 1.2, d: t.d + 1.2, h: 1.8, rot: t.rot, color: '#d8cfb8', mat: mMetal, reserve: false });
        }
        const ub = kit.building({ x: t.x, z: t.z, y: top - 0.2, w: t.w * 0.78, d: t.d * 0.78, h: 20, rot: t.rot, style: 'glass', color: '#cfc2a6', roof: 'flat', roofColor: '#dcd6c8', reserve: false });
        towerCrown(kit, {
          x: t.x, y: ub.top, z: t.z, w: t.w * 0.78, d: t.d * 0.78, rot: t.rot,
          crownH: 8.5, finH: 0, baseY: top,
          color: '#e0d6be', glassColor: '#567e98', accentColor: '#d4b678', spireH: 14,
        });
      } else {
        // Tapered Dark-Steel Exoskeleton Tower + Sculpted Louvered Crown + 34m Needle Spire!
        for (const [sx, sz] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) {
          const [fx, fy, fz] = ptBase(sx * (t.w * 0.5 + 0.35), 0, sz * (t.d * 0.5 + 0.35));
          kit.box({ x: fx, y: fy, z: fz, w: 1.15, d: 1.15, h: shaftH + 4, rot: t.rot, color: '#586472', mat: mMetal, reserve: false });
        }
        const cr = towerCrown(kit, {
          x: t.x, y: top, z: t.z, w: t.w * 0.92, d: t.d * 0.92, rot: t.rot,
          crownH: 10.5, finH: 0, baseY: g + 9.5,
          color: '#cfd6de', glassColor: '#4c7490', accentColor: '#9fb8cc', spireH: 34,
        });
        // Twin antenna cross-arms near upper third of the 34m spire
        if (cr.top > top + 20) {
          for (const dy of [18, 26]) {
            kit.beam({ from: pt(-3.2, dy + 11, 0), to: pt(3.2, dy + 11, 0), thick: 0.24, color: '#dce2e8', mat: mMetal });
          }
        }
      }
    }

    // --- BUILD SCENE ---

    // 1. IFEMA Exhibition Campus Pavilions (hero of s=2840 Close-Up, Chase s=2840 & Hortaleza s=680!)
    buildIfemaHall(-185, -455, 78, 40, isLow ? 18 : 22.5, 0.22);
    buildIfemaHall(-102, -535, 56, 32, 17, 0.22);
    buildIfemaHall(-215,  620, 56, 32, 17, -0.62);
    // Keep the ceremonial approach plaza clear in front of the flagship IFEMA Hall so Close-Up s=2840 frames it unobstructed!
    if (!isLow) {
      kit.reserve({ x: -222, z: -572, r: 44 });
    }

    // 2. Warm Castilian Ochre Stone & Cream Stucco Courtyard Blocks flanking the IFEMA avenue (clear of central hall vista!)
    const castileBlocks = [
      [-318, -545, 34, 22, 19, 0.22, 'stone',  '#d8926a', 'hip', '#a85236'],
      [-105, -635, 28, 20, 16, 0.22, 'stucco', '#eeddc2', 'hip', '#b45c3c'],
      [-140, -610, 32, 22, 20, 0.22, 'stone',  '#e6c496', 'hip', '#a24e34'],
      [-285, -480, 30, 20, 21, 0.22, 'stucco', '#f0e6d4', 'hip', '#b0583a'],
      [ -85, -425, 34, 24, 24, 0.22, 'stone',  '#dfab7c', 'hip', '#a65438'],
      [-285,  540, 32, 22, 20, -0.62, 'stone', '#d68a64', 'hip', '#a65034'],
      [-455,  680, 30, 20, 22, -0.62, 'stucco', '#eddcc0', 'hip', '#b25a3a'],
    ];
    for (const [x, z, w, d, h, rot, style, color, roof, roofColor] of castileBlocks) {
      if (!safeClear(x, z, Math.hypot(w, d) * 0.55, 4)) continue;
      reserveRect(x, z, w + 1.4, d + 1.4, rot, 9.5);
      const b = kit.building({ x, z, w, d, h, rot, style, color, roof, roofColor });
      if (!isLow && b) {
        // Warm Castilian limestone cornice & mid-level wrought-iron balcony band
        kit.box({ x, y: b.top - 0.15, z, w: b.w + 1.1, d: b.d + 1.1, h: 0.52, rot, color: '#efe6d6', reserve: false });
        kit.box({ x, y: b.y + b.h * 0.52, z, w: b.w + 1.4, d: b.d + 1.4, h: 0.28, rot, color: '#e6dccb', bottom: true, reserve: false });
      }
    }

    // 3. Sculpted Cuatro Torres Business Skyline Quartet (dead center ahead down Hortaleza Straight in s=680!)
    const quartet = [
      { x: -640, z: 540, w: 30, d: 24, h: 158, rot: -0.58, color: '#9abbd6', crown: 'chamfer' },
      { x: -600, z: 485, w: 28, d: 26, h: 178, rot: -0.58, color: '#b4c6d6', crown: 'portal'  },
      { x: -565, z: 435, w: 28, d: 24, h: 168, rot: -0.58, color: '#c4b89c', crown: 'stepped' },
      { x: -678, z: 595, w: 26, d: 24, h: 146, rot: -0.58, color: '#8ab0cc', crown: 'spire'   },
    ];
    for (const t of quartet) buildCuatroTorre(t);

    // 4. North-Central Valdebebas Modern Towers rising behind IFEMA (framed in s=2840 Chase & Close-Up!)
    const northTowers = [
      [-145, -315, 26, 22, 86,  0.22, 'glass', '#9ec0d8', 12],
      [ -85, -335, 24, 22, 108, 0.22, 'hotel', '#eee8dc', 18],
      [-215, -305, 24, 20, 74,  0.22, 'glass', '#b8c8d6',  8],
    ];
    for (const [x, z, w, d, h, rot, style, color, spireH] of northTowers) {
      if (!safeClear(x, z, Math.hypot(w, d) * 0.55, 4)) continue;
      reserveRect(x, z, w, d, rot, 9.5);
      const b = kit.building({ x, z, w, d, h, rot, style, color, roof: 'flat', roofColor: '#dad4c8' });
      if (!isLow && b) {
        towerCrown(kit, {
          x, y: b.top, z, w: b.w, d: b.d, rot,
          crownH: 6.8, finH: hi ? b.h - 2 : 0, baseY: b.y + 2,
          color: '#d8dee4', glassColor: '#4c7996',
          accentColor: '#c0342b', spireH,
        });
      }
    }

    // 5. Trackside Madring Hospitality Pavilions & Pit-Exit Race Control Tower (med/high only, zero low-tier overhead!)
    if (!isLow) {
      const pitSide = path.pit && path.pit.sign > 0 ? 'L' : 'R';
      // A. Pit-Exit Madring Race Control & Media Tower (dead ahead right of pit exit in Chase s=-75!)
      const ct = ctx.behindWall(136, pitSide, 30);
      if (safeClear(ct.x, ct.z, 12, 5)) {
        controlTower(kit, {
          x: ct.x, z: ct.z, rot: ct.h,
          w: 11.5, d: 13.5, h: 18.5,
          style: 'hotel',
          wallColor: '#f0ebe0',
          glassColor: '#487996',
          roofColor: '#36414b',
          accentColor: '#c0342b',
          mastH: 11.0,
        });
      }
      // B. Turn 1 Pit-Straight Hospitality Pavilion (right behind Race Control in Chase s=-75!)
      const p215 = ctx.behindWall(215, pitSide, 38);
      buildTracksidePavilion(p215.x, p215.z, p215.h, { w: 16, d: 34, h: 9.4, accent: '#c0342b' });

      // C. Hortaleza Straight Trackside Exhibition Pavilions (foreground flanking Chase s=680 & Heli s=680!)
      buildTracksidePavilion(-324, 776, -0.58, { w: 15, d: 30, h: 9.6, accent: '#c0342b' });
      buildTracksidePavilion(-244, 766, -0.58, { w: 14, d: 28, h: 9.4, accent: '#d49a38' });

      // D. La Monumental -> IFEMA Trackside Exhibition Pavilions (DEAD AHEAD in Chase s=2840 & TV s=2840!)
      buildTracksidePavilion(-264, -702, 0.27, { w: 18, d: 34, h: 10.6, accent: '#c0342b' });
      buildTracksidePavilion(-248, -748, 0.27, { w: 15, d: 28, h: 9.4, accent: '#d49a38' });
      const p3020R = ctx.behindWall(3020, 'R', 30);
      buildTracksidePavilion(p3020R.x, p3020R.z, p3020R.h, { w: 15, d: 30, h: 9.2, accent: '#c0342b' });
    }

    // Tree accents flanking western exhibition plaza edge (clear of central IFEMA hall vista!)
    if (safeClear(-280, -560, 16, 4)) {
      kit.treeLine({ from: [-295, -515], to: [-255, -595], spacing: 14, kind: 'broadleaf', scale: 0.95 });
    }
  },
};
