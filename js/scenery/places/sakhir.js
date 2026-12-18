// Bahrain International Circuit (Sakhir): architectural Sakhir VIP Tower with colonnaded Bahraini sandstone
// base pavilion, mullioned sky-lounge gallery & ribbed crown dome, pit-exit hospitality pavilion,
// multi-bay Oasis tensile sail pavilions with tension guy cables, and floodlit Gulf skyline towers.
import {
  architecturalPodium,
  canopyRoof,
  geodesicDome,
  localFrame,
  matOf,
  roofPlant,
  towerCrown,
} from '../landmark-kit.js';
import { gallery } from '../landmark-facades.js';

export default {
  id: 'sakhir',
  build(ctx) {
    const { kit, scn, path, quality, clearOfTrack, behindWall } = ctx;
    const { groundRange } = kit;
    const hi = quality === 'high', med = quality !== 'low';
    const night = !!scn.night;
    if (med) kit.setChunk(2400, 640);

    const mMat = matOf(kit, 'metal');
    const gMat = matOf(kit, 'glass');

    // Deterministic hash for organic broken window-bay occupancy (never uniform neon bands)
    const hash = (a, b, c) => {
      const s = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453;
      return s - Math.floor(s);
    };

    // Restrained broken/staggered lit office window bands (mat:'emis' reads cleanly through desert night haze)
    const WIN_WARM = ['#ad8e5e', '#997d52', '#be9f6c', '#8a714a'];
    const WIN_COOL = ['#6f90a6', '#7ea0b5', '#5f7f94'];
    function addNightWindows(x, z, yBase, w, d, h, rot, seed, { coolBias = 0.35, dense = 1.0 } = {}) {
      if (!night || h < 12) return;
      const { pt: P } = localFrame(x, yBase, z, rot);
      const floorStep = hi ? 5.6 : med ? 7.8 : 11.5;
      const nFloors = Math.max(2, Math.floor((h - 4) / floorStep));
      const faces = med ? [0, 1, 2, 3] : [0, 2]; // 0:+Z, 1:-Z, 2:+X, 3:-X
      for (const f of faces) {
        const isZ = f < 2;
        const sign = (f % 2 === 0) ? 1 : -1;
        const span = isZ ? w : d;
        const out = (isZ ? d : w) * 0.5 + 0.38;
        const bays = Math.max(2, Math.min(hi ? 5 : 3, Math.floor(span / 6.5)));
        const bayW = (span - 3.0) / bays;
        for (let fl = 0; fl < nFloors; fl++) {
          const ly = 2.6 + fl * floorStep;
          if (ly > h - 2.2) break;
          if (hash(seed, fl + f * 17, 1) > 0.66 * dense) continue;
          for (let b = 0; b < bays; b++) {
            const r = hash(seed + f * 31, fl * 13 + b, 7);
            if (r > 0.54 * dense) continue;
            const u0 = -span * 0.5 + 1.5 + b * bayW + 0.55;
            const u1 = u0 + bayW * (0.52 + hash(seed, fl, b + 5) * 0.34);
            const pal = hash(seed + b, fl, f + 3) < coolBias ? WIN_COOL : WIN_WARM;
            const col = pal[Math.floor(hash(seed, b * 7 + fl, f + 11) * pal.length)];
            const p0 = isZ ? P(u0, ly, sign * out) : P(sign * out, ly, u0);
            const p1 = isZ ? P(u1, ly, sign * out) : P(sign * out, ly, u1);
            kit.lightStrip({ from: p0, to: p1, thick: 1.35, width: 0.22, color: col });
          }
        }
      }
    }

    const reserveRect = (x, z, w, d, rot = 0, pad = 6.5) => {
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

    // Helper: Sculpted Bahrain Oasis tensile sail-tent pavilion with colonnade podium,
    // brise-soleil louvers, tension masts, steel guy cables, and warm under-sail architectural lighting
    function addSailPavilion(x, z, w, d, h, rot, { bayCount = 3, lit = 0.90 } = {}) {
      if (!clearOfTrack(x, z, Math.hypot(w, d) * 0.58, 10)) return;
      reserveRect(x, z, w + 5.2, d + 5.2, rot, 6.5);
      const g = groundRange(x, z, w + 5, d + 5, rot);
      const y0 = g.lo;
      const { sn, cs, pt: P } = localFrame(x, y0, z, rot);

      // Stepped Bahrain sandstone podium plinth + terrace coping
      kit.box({ x, z, y: y0 - 2.0, w: w + 4.4, d: d + 4.4, h: 4.4, rot, color: '#eadcc2', topColor: '#dfd0b4', lit, reserve: true });
      if (med) {
        kit.box({ x, z, y: y0 + 2.35, w: w + 5.0, d: d + 5.0, h: 0.45, rot, color: '#d8c5a4', lit, reserve: false });
      }

      // Recessed glazed hospitality suites beneath the sails
      kit.building({
        x, z, y: y0 + 2.4, w: w * 0.86, d: d * 0.70, h: h * 0.62, rot,
        style: 'hotel', color: '#f0e6d4', roof: 'flat', roofColor: '#d8ccb4', lit: 0.72, plinth: false, reserve: false,
      });

      // Architectural sandstone colonnade piers & vertical champagne brise-soleil louver fins (med/hi)
      if (med) {
        const nPiers = Math.max(4, bayCount * 2 + 1);
        for (let i = 0; i < nPiers; i++) {
          const lx = (i / (nPiers - 1) - 0.5) * (w * 0.94);
          for (const sz of [-1, 1]) {
            const [px, py, pz] = P(lx, 2.4, sz * (d * 0.45));
            kit.box({ x: px, y: py, z: pz, w: 0.72, d: 0.72, h: h * 0.62, rot, color: '#e6d7bc', lit: 0.86, reserve: false });
          }
        }
        // Horizontal champagne cornice fascia + Bahrain crimson accent belt along suite eaves
        kit.box({ x, y: y0 + 2.4 + h * 0.60, z, w: w * 0.96, d: d * 0.94, h: 0.62, rot, color: '#e8dbc2', mat: mMat, lit: 0.88, reserve: false });
        kit.box({ x, y: y0 + 2.4 + h * 0.635, z, w: w * 0.97, d: d * 0.95, h: 0.28, rot, color: '#b42828', mat: mMat, lit: 0.72, reserve: false });

        if (hi) {
          // Vertical brise-soleil fins breaking up the glazed facade bays
          const nFins = Math.max(6, bayCount * 3);
          for (let i = 1; i < nFins; i++) {
            const lx = (i / nFins - 0.5) * (w * 0.82);
            for (const sz of [-1, 1]) {
              const [fx, fy, fz] = P(lx, 2.8, sz * (d * 0.365));
              kit.box({ x: fx, y: fy, z: fz, w: 0.18, d: 0.42, h: h * 0.54, rot, color: '#d4bd94', mat: mMat, lit: 0.82, reserve: false });
            }
          }
        }
      }

      // Sculpted peaked white-cream Arabian tensile sail canopies + tension masts + steel guy cables
      const bays = med ? bayCount : Math.max(2, bayCount - 1);
      const bw = w / bays;
      for (let i = 0; i < bays; i++) {
        const lx = ((i + 0.5) / bays - 0.5) * w;
        const bx = x + lx * cs, bz = z - lx * sn;
        const eaveY = y0 + h * 0.65;
        kit.arch({
          x: bx, z: bz, y: eaveY, span: bw * 0.96, rise: h * 0.44, thick: 0.82, depth: d * 0.94, rot,
          color: '#f6f2ea', lit: 0.94, segs: hi ? 12 : med ? 9 : 6,
        });
        // Tapered tensile mast finial rising through each sail crest
        const mTop = P(lx, h * 1.30, 0);
        kit.beam({ from: [mTop[0], eaveY + 1.0, mTop[2]], to: mTop, thick: 0.46, color: '#dcd8d0', mat: mMat, lit: 0.88 });
        // Diagonal tension cables from mast peak down to outer perimeter tie-down stanchions (med/hi)
        if (med) {
          const mCollar = P(lx, h * 1.24, 0);
          for (const sz of [-1, 1]) {
            kit.beam({ from: mCollar, to: P(lx, h * 0.66, sz * (d * 0.48)), thick: 0.14, color: '#c4bfb6', mat: mMat, lit: 0.80 });
            if (hi) {
              kit.beam({ from: mCollar, to: P(lx - bw * 0.44, h * 0.66, sz * (d * 0.47)), thick: 0.12, color: '#b8b4ac', mat: mMat, lit: 0.78 });
              kit.beam({ from: mCollar, to: P(lx + bw * 0.44, h * 0.66, sz * (d * 0.47)), thick: 0.12, color: '#b8b4ac', mat: mMat, lit: 0.78 });
            }
          }
          // Mast collar cap ring
          kit.cylinder({ x: mTop[0], y: y0 + h * 1.06, z: mTop[2], r: 1.05, rTop: 0.72, h: 0.65, sides: 8, color: '#d4be92', mat: mMat, lit: 0.86, reserve: false });
        }
        if (night) {
          kit.lightStrip({ from: P(lx - bw * 0.38, h * 0.64, d * 0.45), to: P(lx + bw * 0.38, h * 0.64, d * 0.45), thick: 0.36, width: 0.28, color: '#d8b87e' });
          kit.lightStrip({ from: P(lx - bw * 0.38, h * 0.64, -d * 0.45), to: P(lx + bw * 0.38, h * 0.64, -d * 0.45), thick: 0.36, width: 0.28, color: '#d8b87e' });
          kit.lightStrip({ from: P(lx - bw * 0.28, h * 0.99, d * 0.47), to: P(lx + bw * 0.28, h * 0.99, d * 0.47), thick: 0.54, width: 0.28, color: '#d2c2a2' });
          kit.lightStrip({ from: P(lx - bw * 0.28, h * 0.99, -d * 0.47), to: P(lx + bw * 0.28, h * 0.99, -d * 0.47), thick: 0.54, width: 0.28, color: '#d2c2a2' });
          kit.lightStrip({ from: P(lx - bw * 0.32, h * 0.38, d * 0.39), to: P(lx + bw * 0.32, h * 0.38, d * 0.39), thick: 2.0, width: 0.22, color: '#b89864' });
          kit.lightStrip({ from: P(lx - bw * 0.32, h * 0.38, -d * 0.39), to: P(lx + bw * 0.32, h * 0.38, -d * 0.39), thick: 2.0, width: 0.22, color: '#b89864' });
        }
      }
      if (night && med) {
        kit.glow({ at: P(0, h * 0.86, 0), color: '#f2d09c', size: 32 });
      }
    }

    // Helper: Floodlit Gulf sandstone & champagne-glass tower with colonnade podium,
    // mashrabiya-inspired vertical fins, sculpted towerCrown, and organic broken night windows
    function addGulfTower(x, z, w, d, h, rot, { style = 'glass', color = '#8cb4d0', podiumH = 12, lit = 0.66, spire = 0, warmCrown = true, seed = 1 } = {}) {
      if (!clearOfTrack(x, z, Math.hypot(w, d) * 0.56, 12)) return;
      reserveRect(x, z, w + 6.8, d + 6.8, rot, 6.5);
      const g = groundRange(x, z, w + 6, d + 6, rot);
      const y0 = g.lo;
      const { pt: P } = localFrame(x, y0, z, rot);

      // Broad floodlit Bahrain limestone podium + cornice
      kit.box({ x, z, y: y0 - 2.5, w: w + 6, d: d + 6, h: podiumH + 2.5, rot, color: '#ede0c6', topColor: '#dfd0b4', lit: 0.86, reserve: true });
      if (med) {
        kit.box({ x, z, y: y0 + podiumH - 0.35, w: w + 6.8, d: d + 6.8, h: 0.72, rot, color: '#decba8', mat: mMat, lit: 0.88, reserve: false });
      }

      // Main tower shaft
      const b = kit.building({
        x, z, y: y0 + podiumH - 0.5, w, d, h: h - podiumH, rot,
        style, color, roof: 'flat', roofColor: '#dfd6c4', lit, plinth: false, reserve: false,
      });
      // Hotel glazing already lights individual suites. Office strips would
      // run across the solid piers and float in front of the balconies.
      if (style === 'glass') addNightWindows(x, z, y0 + podiumH, w, d, b.top - (y0 + podiumH), rot, seed, { coolBias: 0.45 });
      let top = b.top;

      // Setback upper tier + sculpted crown
      if (h >= 54) {
        const cw = Math.max(12, w * 0.72), cd = Math.max(12, d * 0.72), ch = Math.max(12, h * 0.20);
        const cb = kit.building({
          x, z, y: top - 0.4, w: cw, d: cd, h: ch, rot,
          style, color, roof: 'flat', roofColor: '#d8ceb8', lit: Math.min(0.72, lit + 0.04), plinth: false, reserve: false,
        });
        if (style === 'glass') addNightWindows(x, z, top, cw, cd, cb.top - top, rot, seed + 53, { coolBias: 0.45, dense: 0.9 });
        top = cb.top;
        if (med) {
          towerCrown(kit, {
            x, y: top, z, w: cw, d: cd, rot,
            crownH: Math.max(4.5, h * 0.065),
            finH: (b.top - y0) - podiumH,
            baseY: y0 + podiumH,
            color: '#e6d8bc',
            glassColor: style === 'glass' ? '#5e88a6' : '#6c8aa0',
            accentColor: warmCrown ? '#d8b474' : '#88c4e4',
            spireH: spire,
            lit: 0.86,
          });
        } else {
          kit.box({ x, z, y: top, w: cw + 1.2, d: cd + 1.2, h: 2.2, rot, color: '#e6d8bc', mat: mMat, lit: 0.86, reserve: false });
          if (spire > 0) {
            kit.beam({ from: [x, top + 2, z], to: [x, top + 2 + spire, z], thick: 0.9, color: '#e4dac4', mat: mMat, lit: 0.85 });
          }
        }
        if (night && warmCrown) {
          const hw = cw * 0.46, hd = cd * 0.46;
          kit.lightStrip({ from: P(-hw, top - y0 + 1.1, hd + 0.55), to: P(hw, top - y0 + 1.1, hd + 0.55), thick: 0.42, width: 0.26, color: '#d4b074' });
          kit.lightStrip({ from: P(-hw, top - y0 + 1.1, -hd - 0.55), to: P(hw, top - y0 + 1.1, -hd - 0.55), thick: 0.42, width: 0.26, color: '#d4b074' });
          kit.lightStrip({ from: P(hw + 0.55, top - y0 + 1.1, -hd), to: P(hw + 0.55, top - y0 + 1.1, hd), thick: 0.42, width: 0.26, color: '#d4b074' });
          kit.lightStrip({ from: P(-hw - 0.55, top - y0 + 1.1, -hd), to: P(-hw - 0.55, top - y0 + 1.1, hd), thick: 0.42, width: 0.26, color: '#d4b074' });
        }
      } else if (med) {
        roofPlant(kit, { x, y: top, z, w, d, rot, parapet: true, parapetColor: '#e2d4b8', plantColor: '#c4b8a0', lit: 0.78 });
      }

      // Mid-height architectural mechanical louver ledge on high tier
      if (hi && h >= 44) {
        const finH = (b.top - y0) - podiumH;
        kit.box({ x, z, y: y0 + podiumH + finH * 0.5, w: w + 1.8, d: d + 1.8, h: 1.35, rot, color: '#e8dcc2', mat: mMat, lit: 0.85, reserve: false });
      }

      // Warm podium fascia wash at night (all 4 faces)
      if (night) {
        const pw = w * 0.46, pd = d * 0.46 + 3.1;
        kit.lightStrip({ from: P(-pw, podiumH - 0.6, pd), to: P(pw, podiumH - 0.6, pd), thick: 0.38, width: 0.26, color: '#c4a068' });
        kit.lightStrip({ from: P(-pw, podiumH - 0.6, -pd), to: P(pw, podiumH - 0.6, -pd), thick: 0.38, width: 0.26, color: '#c4a068' });
        kit.lightStrip({ from: P(pw + 3.1, podiumH - 0.6, -d * 0.46), to: P(pw + 3.1, podiumH - 0.6, d * 0.46), thick: 0.38, width: 0.26, color: '#c4a068' });
        kit.lightStrip({ from: P(-pw - 3.1, podiumH - 0.6, -d * 0.46), to: P(-pw - 3.1, podiumH - 0.6, d * 0.46), thick: 0.38, width: 0.26, color: '#c4a068' });
      }
    }

    // -------------------------------------------------------------------------
    // 1. ICONIC SAKHIR VIP TOWER & COLONNADED BASE PAVILION (d~306m from s=4760 T14)
    //    Rebuilt with stepped Bahraini sandstone base pavilion, arcade piers,
    //    cantilevered porte-cochere canopy, ribbed curtain-wall shaft, cantilevered
    //    mullioned sky-lounge gallery with knee trusses & catwalk balustrade,
    //    ribbed crown dome (geodesicDome), and braced telemetry spire.
    // -------------------------------------------------------------------------
    const twX = -530, twZ = 455, twRot = 0.14;
    if (clearOfTrack(twX, twZ, 38, 14)) {
      kit.reserve({ x: twX, z: twZ, r: 38.5 });
      const y0 = groundRange(twX, twZ, 66, 66, twRot).lo;
      const { pt: P } = localFrame(twX, y0, twZ, twRot);
      const cylSides = hi ? 28 : med ? 20 : 10;

      // A. Stepped Bahraini sandstone base plaza & radial colonnaded base pavilion
      kit.cylinder({ x: twX, z: twZ, y: y0 - 2.2, r: 32.0, rTop: 30.2, h: 4.8, sides: cylSides, color: '#e8dac0', capColor: '#ddd0b4', lit: 0.90, reserve: true });
      kit.cylinder({ x: twX, z: twZ, y: y0 + 2.6, r: 24.4, rTop: 23.6, h: 8.6, sides: cylSides, color: '#6b94ae', mat: gMat, lit: 0.72, reserve: false });
      kit.cylinder({ x: twX, z: twZ, y: y0 + 11.2, r: 26.8, rTop: 25.4, h: 1.8, sides: cylSides, color: '#f2e8d4', capColor: '#e2d5bc', lit: 0.92, reserve: false });
      // Upper stepped mezzanine drum
      kit.cylinder({ x: twX, z: twZ, y: y0 + 13.0, r: 20.6, rTop: 18.8, h: 4.2, sides: cylSides, color: '#eee2ca', capColor: '#dfd2b6', lit: 0.90, reserve: false });

      if (med) {
        // 16-bay circular sandstone arcade colonnade wrapping the glazed base pavilion
        const nCols = hi ? 20 : 14;
        for (let i = 0; i < nCols; i++) {
          const a = (i / nCols) * Math.PI * 2 + twRot;
          const ca = Math.cos(a), sa = Math.sin(a);
          const rCol = 25.6;
          kit.beam({
            from: [twX + ca * rCol, y0 + 2.4, twZ + sa * rCol],
            to: [twX + ca * (rCol - 0.4), y0 + 11.4, twZ + sa * (rCol - 0.4)],
            thick: 1.15, width: 1.5, color: '#efe5d0', lit: 0.90,
          });
          // Arched cornice spandrel lintel tying adjacent colonnade piers
          const aNext = ((i + 1) / nCols) * Math.PI * 2 + twRot;
          kit.beam({
            from: [twX + ca * rCol, y0 + 10.6, twZ + sa * rCol],
            to: [twX + Math.cos(aNext) * rCol, y0 + 10.6, twZ + Math.sin(aNext) * rCol],
            thick: 0.85, width: 1.1, color: '#e6d8be', lit: 0.88,
          });
        }
        // Bahrain crimson & champagne ceremonial frieze ring around base pavilion eave
        kit.cylinder({ x: twX, z: twZ, y: y0 + 12.6, r: 26.9, rTop: 26.7, h: 0.55, sides: cylSides, color: '#b42828', mat: mMat, lit: 0.78, reserve: false });

        // Projecting VIP entrance porte-cochere pavilion wing facing the circuit (east-southeast)
        const [px, py, pz] = P(26.5, 2.4, 8.5);
        kit.box({ x: px, y: py, z: pz, w: 18, d: 24, h: 7.4, rot: twRot + 0.30, color: '#f0e6d4', lit: 0.88, reserve: false });
        kit.box({ x: px, y: py + 1.2, z: pz, w: 18.4, d: 18.6, h: 4.8, rot: twRot + 0.30, color: '#5c8aa6', mat: gMat, lit: 0.74, reserve: false });
        // Only the outer glass wall is exposed; the reverse dies into the round tower.
        gallery(kit,{ x:px, y:py+1.2, z:pz, rot:twRot+.30, w:18.4, d:18.6, h:4.8,
          sides:[1], bays:[0,5], frame:'#d4b78b', returnColor:'#655643', shade:.76, lit:.9 });
        canopyRoof(kit, {
          x: px, y: py + 7.4, z: pz, w: 17.5, d: 23.0, rot: twRot + 0.30,
          clearH: 2.8, overW: 4.2, overD: 3.6,
          roofColor: '#f5efe2', soffitColor: '#484038', accentColor: '#c49f60', colColor: '#dfd2b8',
          railing: true, vColumns: true, nightWash: true, lit: 0.90,
        });

        // Mezzanine glass balustrade & vertical champagne sun-louvers on hi
        kit.cylinder({ x: twX, z: twZ, y: y0 + 13.0, r: 25.0, rTop: 25.0, h: 1.25, sides: cylSides, color: '#7ea8c2', mat: gMat, lit: 0.65, reserve: false });
        kit.cylinder({ x: twX, z: twZ, y: y0 + 14.25, r: 25.1, rTop: 25.1, h: 0.16, sides: cylSides, color: '#dcd4c4', mat: mMat, lit: 0.85, reserve: false });
      }

      // B. Tapering mullioned glass VIP tower shaft with twin-flange buttress ribs & spandrel rings
      kit.cylinder({ x: twX, z: twZ, y: y0 + 16.5, r: 15.6, rTop: 12.2, h: 35.5, sides: cylSides, color: '#70a0bc', mat: gMat, lit: 0.74, reserve: false });
      const nRibs = hi ? 12 : med ? 8 : 6;
      for (let i = 0; i < nRibs; i++) {
        const a = (i / nRibs) * Math.PI * 2 + twRot;
        const ca = Math.cos(a), sa = Math.sin(a);
        const r0 = 16.6, r1 = 13.0;
        kit.beam({
          from: [twX + ca * r0, y0 + 15.8, twZ + sa * r0],
          to: [twX + ca * r1, y0 + 52.2, twZ + sa * r1],
          thick: 1.35, width: 1.9, color: '#f0e6d2', mat: mMat, lit: 0.88,
        });
        if (hi) {
          // Slender intermediate curtain-wall mullion between major structural ribs
          const am = ((i + 0.5) / nRibs) * Math.PI * 2 + twRot;
          kit.beam({
            from: [twX + Math.cos(am) * 15.85, y0 + 16.5, twZ + Math.sin(am) * 15.85],
            to: [twX + Math.cos(am) * 12.45, y0 + 51.6, twZ + Math.sin(am) * 12.45],
            thick: 0.34, width: 0.48, color: '#3b4652', mat: mMat, lit: 0.60,
          });
        }
      }
      if (med) {
        // Horizontal architectural floor spandrel collar bands dividing the tapering shaft
        for (const frac of [0.22, 0.48, 0.74]) {
          const sy = y0 + 16.5 + 35.0 * frac;
          const sr = 15.6 + (12.2 - 15.6) * frac + 0.45;
          kit.cylinder({ x: twX, z: twZ, y: sy, r: sr, rTop: sr - 0.08, h: 0.85, sides: cylSides, color: '#e8dcc4', mat: mMat, lit: 0.86, reserve: false });
        }
      }

      // C. Cantilevered Sky-Lounge Observation Gallery (flaring cone + knee trusses + mullioned glazing + catwalk)
      kit.cylinder({ x: twX, z: twZ, y: y0 + 50.5, r: 13.4, rTop: 21.8, h: 5.4, sides: cylSides, color: '#f2ead8', capColor: '#dfd4be', lit: 0.92, reserve: false });
      kit.cylinder({ x: twX, z: twZ, y: y0 + 55.9, r: 20.2, rTop: 20.2, h: 5.6, sides: cylSides, color: '#6ea8c4', mat: gMat, lit: 0.78, reserve: false });
      kit.cylinder({ x: twX, z: twZ, y: y0 + 61.5, r: 23.0, rTop: 18.4, h: 3.8, sides: cylSides, color: '#f4eee0', capColor: '#e4dac4', lit: 0.94, reserve: false });

      if (med) {
        // Radial diagonal bronze cantilever knee brackets under sky-lounge cone
        const nBrk = hi ? 12 : 8;
        for (let i = 0; i < nBrk; i++) {
          const a = (i / nBrk) * Math.PI * 2 + twRot;
          const ca = Math.cos(a), sa = Math.sin(a);
          kit.beam({
            from: [twX + ca * 13.0, y0 + 48.2, twZ + sa * 13.0],
            to: [twX + ca * 21.8, y0 + 55.8, twZ + sa * 21.8],
            thick: 0.65, width: 0.85, color: '#cbb488', mat: mMat, lit: 0.86,
          });
        }
        // Vertical dark-bronze observation gallery mullions + horizontal mid-transom bar
        const nMul = hi ? 24 : 16;
        for (let i = 0; i < nMul; i++) {
          const a = (i / nMul) * Math.PI * 2 + twRot;
          const ca = Math.cos(a), sa = Math.sin(a);
          kit.beam({
            from: [twX + ca * 20.55, y0 + 55.8, twZ + sa * 20.55],
            to: [twX + ca * 20.55, y0 + 61.6, twZ + sa * 20.55],
            thick: 0.28, width: 0.42, color: '#363c44', mat: mMat, lit: 0.65,
          });
        }
        kit.cylinder({ x: twX, z: twZ, y: y0 + 59.0, r: 20.65, rTop: 20.65, h: 0.26, sides: cylSides, color: '#363c44', mat: mMat, lit: 0.65, reserve: false });
        // Wrap-around exterior viewing catwalk deck + glass balustrade + brushed metal rail
        kit.cylinder({ x: twX, z: twZ, y: y0 + 55.6, r: 22.8, rTop: 22.8, h: 0.45, sides: cylSides, color: '#e4d8c0', mat: mMat, lit: 0.90, reserve: false });
        kit.cylinder({ x: twX, z: twZ, y: y0 + 56.05, r: 22.6, rTop: 22.6, h: 1.25, sides: cylSides, color: '#7ea8c2', mat: gMat, lit: 0.68, reserve: false });
        kit.cylinder({ x: twX, z: twZ, y: y0 + 57.3, r: 22.68, rTop: 22.68, h: 0.16, sides: cylSides, color: '#ece6d8', mat: mMat, lit: 0.88, reserve: false });
        // Crimson-and-gold Bahrain trim band around crown fascia
        kit.cylinder({ x: twX, z: twZ, y: y0 + 61.9, r: 22.85, rTop: 22.4, h: 0.52, sides: cylSides, color: '#b42828', mat: mMat, lit: 0.80, reserve: false });
      }

      // D. Ribbed Crown Dome (geodesicDome on med/hi, lightweight dome on low) & braced telemetry spire
      if (med) {
        geodesicDome(kit, {
          x: twX, y: y0 + 65.1, z: twZ, r: 14.2, h: 8.8,
          shellColor: '#efe7d6', shellMat: 'metal',
          ribColor: '#bfa270', ribMat: 'metal',
          diagrid: hi, rings: 2, ribs: hi ? 16 : 10, oculus: true, lit: 0.90,
        });
      } else {
        kit.dome({ x: twX, z: twZ, y: y0 + 65.0, r: 13.6, h: 8.2, cut: 0.85, color: '#ece4d2', mat: mMat, lit: 0.90, sides: 10, rings: 4 });
      }
      // Tapered metallic telemetry spire + cross-arms + radar dish
      kit.cylinder({ x: twX, z: twZ, y: y0 + 73.5, r: 0.85, rTop: 0.20, h: 21.5, sides: med ? 10 : 6, color: '#f2ece0', mat: mMat, lit: 0.92, reserve: false });
      if (med) {
        for (const dy of [80.5, 86.5]) {
          kit.beam({ from: P(-3.4, dy, 0), to: P(3.4, dy, 0), thick: 0.22, color: '#d4ccbc', mat: mMat, lit: 0.84 });
          kit.beam({ from: P(0, dy, -3.4), to: P(0, dy, 3.4), thick: 0.22, color: '#d4ccbc', mat: mMat, lit: 0.84 });
        }
        kit.cylinder({ x: twX, z: twZ, y: y0 + 76.2, r: 3.0, rTop: 2.2, h: 0.85, sides: 12, color: '#e2d4b8', mat: mMat, lit: 0.88, reserve: false });
      }

      // E. Architectural Night Lighting on Sakhir VIP Tower & Base Pavilion
      if (night) {
        const ringSegs = hi ? 16 : med ? 12 : 8;
        for (let i = 0; i < ringSegs; i++) {
          const a0 = (i / ringSegs) * Math.PI * 2, a1 = ((i + 1) / ringSegs) * Math.PI * 2;
          const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
          // Warm champagne crown fascia wash
          kit.lightStrip({ from: [twX + c0 * 23.2, y0 + 62.6, twZ + s0 * 23.2], to: [twX + c1 * 23.2, y0 + 62.6, twZ + s1 * 23.2], thick: 0.42, color: '#f0cf92' });
          // Cool Bahrain cyan-blue under-gallery soffit ring
          kit.lightStrip({ from: [twX + c0 * 17.8, y0 + 52.6, twZ + s0 * 17.8], to: [twX + c1 * 17.8, y0 + 52.6, twZ + s1 * 17.8], thick: 0.34, color: '#8ac6e8' });
          if (med) {
            // Base pavilion colonnade cove glow
            kit.lightStrip({ from: [twX + c0 * 26.2, y0 + 11.4, twZ + s0 * 26.2], to: [twX + c1 * 26.2, y0 + 11.4, twZ + s1 * 26.2], thick: 0.38, color: '#dfb87a' });
            // Warm interior panoramic sky-lounge ceiling strip behind mullions
            kit.lightStrip({ from: [twX + c0 * 19.6, y0 + 60.4, twZ + s0 * 19.6], to: [twX + c1 * 19.6, y0 + 60.4, twZ + s1 * 19.6], thick: 0.44, color: '#e2bd80' });
            // Staggered warm hospitality windows along the tapering shaft
            if (i % 2 === 0) {
              kit.lightStrip({ from: [twX + c0 * 14.5, y0 + 31.0, twZ + s0 * 14.5], to: [twX + c1 * 14.5, y0 + 31.0, twZ + s1 * 14.5], thick: 1.4, color: '#b49460' });
            } else {
              kit.lightStrip({ from: [twX + c0 * 13.6, y0 + 41.0, twZ + s0 * 13.6], to: [twX + c1 * 13.6, y0 + 41.0, twZ + s1 * 13.6], thick: 1.4, color: '#7ea8c2' });
            }
          }
        }
        kit.glow({ at: [twX, y0 + 58, twZ], color: '#f4d49c', size: 32 });
        kit.glow({ at: [twX, y0 + 10, twZ], color: '#ebcb92', size: 32 });
        if (med) kit.glow({ at: [twX, y0 + 95.5, twZ], color: '#ff3428', size: 12 });
      }
    }

    // -------------------------------------------------------------------------
    // 1B. PIT-EXIT BAHRAIN HOSPITALITY PAVILION (med/hi only; frames Spot 1 & TV1!)
    // -------------------------------------------------------------------------
    if (med && path && behindWall) {
      const pitSide = path.pit ? path.pit.side : 'R';
      const pPav = behindWall(152, pitSide, 36);
      if (clearOfTrack(pPav.x, pPav.z, 26, 8)) {
        architecturalPodium(kit, {
          x: pPav.x, z: pPav.z, w: 36, d: 18, h: 12.5, rot: pPav.h,
          style: 'hotel', color: '#f0e6d2', trimColor: '#dfd0b4', accentColor: '#b42828',
          roofColor: '#d4c8b0', colonnade: true, pilasters: true, canopy: true, lit: 0.84,
        });
      }
    }

    // -------------------------------------------------------------------------
    // 2. NEAR-CORRIDOR FLOODLIT T14 SAIL PAVILIONS & PADDOCK BLOCKS
    //    Kept lower than the 95m Sakhir VIP Tower so the VIP Tower stays the silhouette hero
    // -------------------------------------------------------------------------
    addSailPavilion(-520, 588, 60, 24, 21, 0.17, { bayCount: 4, lit: 0.92 });
    addSailPavilion(-596, 674, 54, 24, 18, 0.21, { bayCount: 3, lit: 0.90 });
    addGulfTower(-564, 534, 26, 22, 42, 0.15, { style: 'hotel', color: '#f0e6d2', podiumH: 10, lit: 0.72, spire: 0, seed: 101 });
    if (med) {
      addGulfTower(-622, 604, 28, 24, 52, 0.18, { style: 'glass', color: '#8ab8d2', podiumH: 10, lit: 0.70, spire: 8, seed: 102 });
      kit.treeLine({ from: [-494, 515], to: [-552, 636], spacing: 18, kind: 'palm', scale: 1.05 });
    }

    // -------------------------------------------------------------------------
    // 3. WESTERN ZALLAQ / SAKHIR GULF HORIZON TOWERS
    // -------------------------------------------------------------------------
    const westTowers = [
      { x: -755, z: 540, w: 30, d: 24, h: 78, rot: 0.16, style: 'hotel', color: '#f0e6d2', spire: 12 },
      { x: -835, z: 625, w: 34, d: 26, h: 108, rot: 0.14, style: 'glass', color: '#8ab4ce', spire: 20 },
      { x: -775, z: 715, w: 28, d: 24, h: 86, rot: 0.20, style: 'glass', color: '#cfb284', spire: 14 },
      { x: -910, z: 555, w: 32, d: 26, h: 96, rot: 0.12, style: 'hotel', color: '#ece2cc' },
      { x: -935, z: 700, w: 34, d: 28, h: 118, rot: 0.18, style: 'glass', color: '#7ab6b4', spire: 24 },
      { x: -690, z: 425, w: 28, d: 22, h: 64, rot: 0.10, style: 'stucco', color: '#f2e8d4' },
      { x: -845, z: 445, w: 30, d: 24, h: 82, rot: 0.12, style: 'glass', color: '#96bcd4' },
      { x: -865, z: 810, w: 30, d: 24, h: 74, rot: 0.22, style: 'hotel', color: '#eadcc2' },
    ];
    for (let i = 0; i < westTowers.length; i++) {
      if (!med && (i % 2 === 1)) continue;
      const t = westTowers[i];
      addGulfTower(t.x, t.z, t.w, t.d, t.h, t.rot, { ...t, lit: 0.66, seed: 200 + i * 7 });
    }

    // -------------------------------------------------------------------------
    // 4. SOUTHEAST INFIELD OASIS SAIL PAVILIONS
    // -------------------------------------------------------------------------
    addSailPavilion(40, 504, 64, 26, 22, -0.58, { bayCount: 4, lit: 0.94 });
    addSailPavilion(-36, 560, 54, 24, 19, -0.62, { bayCount: 3, lit: 0.92 });
    addGulfTower(104, 448, 26, 22, 46, -0.54, { style: 'hotel', color: '#f2e8d4', podiumH: 10, lit: 0.74, spire: 8, seed: 301 });
    if (med) {
      addSailPavilion(145, 620, 56, 24, 16, -0.56, { bayCount: 3, lit: 0.88 });
      kit.treeLine({ from: [-10, 535], to: [105, 485], spacing: 18, kind: 'palm', scale: 1.05 });
    }

    // Southeast Gulf Resort Horizon Skyline
    const seTowers = [
      { x: 185, z: 760, w: 30, d: 24, h: 74, rot: -0.56, style: 'hotel', color: '#f2e8d4', spire: 12 },
      { x: 285, z: 830, w: 34, d: 26, h: 104, rot: -0.52, style: 'glass', color: '#8ab4ce', spire: 22 },
      { x: 360, z: 760, w: 28, d: 24, h: 82, rot: -0.48, style: 'glass', color: '#d0b488', spire: 14 },
      { x: 85, z: 790, w: 28, d: 22, h: 66, rot: -0.60, style: 'stucco', color: '#eee2ca' },
      { x: 215, z: 910, w: 32, d: 26, h: 92, rot: -0.54, style: 'hotel', color: '#ebe0ca', spire: 16 },
      { x: 385, z: 895, w: 34, d: 26, h: 112, rot: -0.50, style: 'glass', color: '#78b4b4', spire: 20 },
      { x: -15, z: 735, w: 26, d: 22, h: 56, rot: -0.64, style: 'hotel', color: '#f0e6d4' },
    ];
    for (let i = 0; i < seTowers.length; i++) {
      if (!med && (i % 2 === 1)) continue;
      const t = seTowers[i];
      addGulfTower(t.x, t.z, t.w, t.d, t.h, t.rot, { ...t, lit: 0.66, seed: 400 + i * 7 });
    }
  },
};
