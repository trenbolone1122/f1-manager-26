// Lusail International Circuit (Qatar): sculpted Qatari VIP & paddock hospitality pavilions with
// travertine colonnades, mashrabiya louver screens & V-column wing canopies, architectural Lusail
// Race Control Tower, broadside Twin-Crescent coastal arch landmark, and Lusail/Doha Gulf skyline.
import {
  architecturalPodium,
  localFrame,
  matOf,
  roofPlant,
  towerCrown,
} from '../landmark-kit.js';
import { gallery } from '../landmark-facades.js';

export default {
  id: 'lusail',
  build(ctx) {
    const { kit, scn, path, quality, clearOfTrack, behindWall } = ctx;
    const { groundRange } = kit;
    const hi = quality === 'high', med = quality !== 'low';
    const night = !!scn.night;
    if (med) kit.setChunk(2400, 640);

    const mMat = matOf(kit, 'metal');
    const gMat = matOf(kit, 'glass');

    // Deterministic hash for natural broken office/suite window occupancy
    const hash = (a, b, c) => {
      const s = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453;
      return s - Math.floor(s);
    };

    const WIN_WARM = ['#ad8e5e', '#9c8054', '#c0a26e', '#8e744c'];
    const WIN_COOL = ['#6f92a8', '#80a4ba', '#5e8096'];
    function addNightWindows(x, z, yBase, w, d, h, rot, seed, { coolBias = 0.42, dense = 1.0 } = {}) {
      if (!night || h < 12) return;
      const { pt: P } = localFrame(x, yBase, z, rot);
      const floorStep = hi ? 6.0 : med ? 8.2 : 12.0;
      const nFloors = Math.max(2, Math.floor((h - 4) / floorStep));
      const faces = med ? [0, 1, 2, 3] : [0, 2];
      for (const f of faces) {
        const isZ = f < 2;
        const sign = (f % 2 === 0) ? 1 : -1;
        const span = isZ ? w : d;
        const out = (isZ ? d : w) * 0.5 + 0.38;
        const bays = Math.max(2, Math.min(hi ? 5 : 3, Math.floor(span / 6.8)));
        const bayW = (span - 3.0) / bays;
        for (let fl = 0; fl < nFloors; fl++) {
          const ly = 2.8 + fl * floorStep;
          if (ly > h - 2.2) break;
          if (hash(seed, fl + f * 17, 1) > 0.65 * dense) continue;
          for (let b = 0; b < bays; b++) {
            const r = hash(seed + f * 31, fl * 13 + b, 7);
            if (r > 0.52 * dense) continue;
            const u0 = -span * 0.5 + 1.5 + b * bayW + 0.55;
            const u1 = u0 + bayW * (0.52 + hash(seed, fl, b + 5) * 0.34);
            const pal = hash(seed + b, fl, f + 3) < coolBias ? WIN_COOL : WIN_WARM;
            const col = pal[Math.floor(hash(seed, b * 7 + fl, f + 11) * pal.length)];
            const p0 = isZ ? P(u0, ly, sign * out) : P(sign * out, ly, u0);
            const p1 = isZ ? P(u1, ly, sign * out) : P(sign * out, ly, u1);
            kit.lightStrip({ from: p0, to: p1, thick: 1.4, width: 0.22, color: col });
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

    // Modern Qatari cantilevered VIP hospitality / media pavilion with travertine colonnade,
    // champagne mashrabiya vertical louver screens, V-columns, glass balustrades & winged canopy
    function addQatariPavilion(x, z, w, d, h, rot, { accent = '#d8b87c', seed = 1 } = {}) {
      if (!clearOfTrack(x, z, Math.hypot(w, d) * 0.58, 12)) return;
      reserveRect(x, z, w + 10.4, d + 7.0, rot, 6.5);
      const y0 = groundRange(x, z, w + 7, d + 7, rot).lo;
      const { pt: P } = localFrame(x, y0, z, rot);

      // Stepped floodlit white travertine podium
      kit.box({ x, z, y: y0 - 2.0, w: w + 4.4, d: d + 4.4, h: 4.5, rot, color: '#f2ece0', topColor: '#e4dccb', lit: 0.92, reserve: true });
      // Glazed hospitality lounge core
      kit.building({
        x, z, y: y0 + 2.2, w: w * 0.88, d: d * 0.72, h, rot,
        style: 'hotel', color: '#f2ece0', roof: 'flat', roofColor: '#e4ddd0', lit: 0.74, plinth: false, reserve: false,
      });

      const midY = h * 0.54 + 2.2;
      const roofY = h + 2.4;

      if (med) {
        // Perimeter stone colonnade piers supporting mid balcony & roof wing
        const nPiers = Math.max(4, Math.min(hi ? 8 : 6, Math.round(w / 9) + 1));
        for (let i = 0; i < nPiers; i++) {
          const lx = (i / (nPiers - 1) - 0.5) * (w * 0.94);
          for (const sz of [-1, 1]) {
            const [px, py, pz] = P(lx, 2.4, sz * (d * 0.45));
            kit.box({ x: px, y: py, z: pz, w: 0.78, d: 0.78, h: midY - 2.4, rot, color: '#eae2d2', lit: 0.88, reserve: false });
            // Angled V-columns rising from mid balcony up to the sweeping cantilevered roof wing
            const base = P(lx, midY + 1.0, sz * (d * 0.46));
            kit.beam({ from: base, to: P(lx - 1.1, roofY + 0.1, sz * (d * 0.52)), thick: 0.30, color: '#d8ceb8', mat: mMat, lit: 0.86 });
            kit.beam({ from: base, to: P(lx + 1.1, roofY + 0.1, sz * (d * 0.52)), thick: 0.30, color: '#d8ceb8', mat: mMat, lit: 0.86 });
          }
        }

        // Vertical champagne mashrabiya brise-soleil louver blades along upper & lower glazed faces
        const nFins = hi ? Math.max(8, Math.round(w / 3.8)) : Math.max(5, Math.round(w / 6.2));
        for (let i = 1; i < nFins; i++) {
          const lx = (i / nFins - 0.5) * (w * 0.84);
          for (const sz of [-1, 1]) {
            const [fx, fy, fz] = P(lx, 2.5, sz * (d * 0.375));
            kit.box({ x: fx, y: fy, z: fz, w: 0.22, d: 0.52, h: h - 0.4, rot, color: '#d8c39a', mat: mMat, lit: 0.84, reserve: false });
          }
        }

        // Mid-level cantilevered viewing balcony with recessed dark soffit & glass balustrade
        kit.box({ x, z, y: y0 + midY - 0.3, w: w + 4.4, d: d + 3.4, h: 0.32, rot, color: '#464a52', mat: mMat, lit: 0.55, reserve: false });
        kit.box({ x, z, y: y0 + midY, w: w + 5.6, d: d + 4.4, h: 1.05, rot, color: '#f6f3ec', mat: mMat, lit: 0.92, reserve: false });
        const bhw = (w + 5.0) * 0.5, bhd = (d + 3.8) * 0.5;
        for (const side of [
          { cx: 0, cz: bhd, rw: bhw * 2, rd: 0.12 },
          { cx: 0, cz: -bhd, rw: bhw * 2, rd: 0.12 },
          { cx: bhw, cz: 0, rw: 0.12, rd: bhd * 2 },
          { cx: -bhw, cz: 0, rw: 0.12, rd: bhd * 2 },
        ]) {
          const [rx, ry, rz] = P(side.cx, midY + 1.05, side.cz);
          kit.box({ x: rx, y: ry, z: rz, w: side.rw, d: side.rd, h: 1.05, rot, color: '#7aa6c0', mat: gMat, lit: 0.65, reserve: false });
          kit.box({ x: rx, y: ry + 1.05, z: rz, w: side.rw + 0.06, d: side.rd + 0.06, h: 0.10, rot, color: '#e6dfd0', mat: mMat, lit: 0.84, reserve: false });
        }

        // Sweeping double-tiered cantilevered wing roof canopy with recessed soffit & cross-purlin ribs
        kit.box({ x, z, y: y0 + roofY - 0.35, w: w + 7.4, d: d + 5.0, h: 0.38, rot, color: '#3f454d', mat: mMat, lit: 0.52, reserve: false });
        kit.box({ x, z, y: y0 + roofY, w: w + 10.2, d: d + 6.8, h: 1.25, rot, color: '#f8f5ee', mat: mMat, lit: 0.94, reserve: false });
        // Qatari maroon & champagne architectural cornice band
        kit.box({ x, z, y: y0 + roofY + 1.25, w: w + 10.4, d: d + 7.0, h: 0.38, rot, color: '#8a1c3c', mat: mMat, lit: 0.72, reserve: false });
        // Upper setback sun-cap + concealed rooftop HVAC plant
        roofPlant(kit, {
          x, y: y0 + roofY + 1.62, z, w: w * 0.86, d: d * 0.72, rot,
          parapet: true, parapetColor: '#e6dfd0', plantColor: '#c8c2b6', lit: 0.78,
        });
        if (hi) {
          // Structural underside steel purlin ribs across the roof cantilever soffit
          const nRibs = Math.max(4, Math.min(7, Math.round(w / 8)));
          for (let i = 0; i < nRibs; i++) {
            const lx = (i / (nRibs - 1) - 0.5) * (w + 6.0);
            kit.beam({ from: P(lx, roofY - 0.36, -(d * 0.5 + 2.4)), to: P(lx, roofY - 0.36, d * 0.5 + 2.4), thick: 0.26, color: '#2d323a', mat: mMat, lit: 0.50 });
          }
        }
      } else {
        kit.box({ x, z, y: y0 + midY, w: w + 5, d: d + 4, h: 1.1, rot, color: '#f6f3ec', mat: mMat, lit: 0.92, reserve: false });
        kit.box({ x, z, y: y0 + roofY, w: w + 9, d: d + 6, h: 1.6, rot, color: '#f6f3ec', mat: mMat, lit: 0.94, reserve: false });
      }

      if (night) {
        const hw = w * 0.48, hd = d * 0.5 + 3.1;
        kit.lightStrip({ from: P(-hw, roofY + 0.1, hd), to: P(hw, roofY + 0.1, hd), thick: 0.38, width: 0.26, color: accent });
        kit.lightStrip({ from: P(-hw, roofY + 0.1, -hd), to: P(hw, roofY + 0.1, -hd), thick: 0.38, width: 0.26, color: accent });
        kit.lightStrip({ from: P(hw + 4.6, roofY + 0.1, -d * 0.44), to: P(hw + 4.6, roofY + 0.1, d * 0.44), thick: 0.38, width: 0.26, color: accent });
        kit.lightStrip({ from: P(-hw - 4.6, roofY + 0.1, -d * 0.44), to: P(-hw - 4.6, roofY + 0.1, d * 0.44), thick: 0.38, width: 0.26, color: accent });
        if (med) {
          // Subtle warm cove wash under mid balcony deck + recessed canopy soffit wash
          kit.lightStrip({ from: P(-hw * 0.9, midY - 0.22, d * 0.5 + 1.8), to: P(hw * 0.9, midY - 0.22, d * 0.5 + 1.8), thick: 0.28, width: 0.24, color: '#e2c48c' });
          kit.lightStrip({ from: P(-hw * 0.9, midY - 0.22, -(d * 0.5 + 1.8)), to: P(hw * 0.9, midY - 0.22, -(d * 0.5 + 1.8)), thick: 0.28, width: 0.24, color: '#e2c48c' });
        }
        addNightWindows(x, z, y0 + 2.6, w * 0.88, d * 0.72, h - 1, rot, seed, { coolBias: 0.32, dense: 1.05 });
      }
    }

    // Sculpted Qatari Gulf skyscraper with limestone podium, champagne vertical fins,
    // sculpted towerCrown & organic broken night windows
    function addLusailTower(x, z, w, d, h, rot, { style = 'glass', color = '#84bcd6', podiumH = 13, lit = 0.68, spire = 0, accent = '#d8b87a', tapered = true, seed = 1 } = {}) {
      if (!clearOfTrack(x, z, Math.hypot(w, d) * 0.56, 12)) return;
      reserveRect(x, z, w + 6.8, d + 6.8, rot, 6.5);
      const g = groundRange(x, z, w + 6, d + 6, rot);
      const y0 = g.lo;
      const { pt: P } = localFrame(x, y0, z, rot);
      kit.box({ x, z, y: y0 - 2.5, w: w + 6, d: d + 6, h: podiumH + 2.5, rot, color: '#f2ece0', topColor: '#e4dccb', lit: 0.88, reserve: true });
      if (med) {
        kit.box({ x, z, y: y0 + podiumH - 0.35, w: w + 6.8, d: d + 6.8, h: 0.72, rot, color: '#e4d6bc', mat: mMat, lit: 0.88, reserve: false });
      }
      const b = kit.building({
        x, z, y: y0 + podiumH - 0.5, w, d, h: h - podiumH, rot,
        style, color, roof: 'flat', roofColor: '#e2dcd0', lit, plinth: false, reserve: false,
      });
      // Hotel rooms use their own window masks, not projecting office strips.
      if (style === 'glass') addNightWindows(x, z, y0 + podiumH, w, d, b.top - (y0 + podiumH), rot, seed, { coolBias: 0.48 });
      let top = b.top;

      if (tapered && h >= 64) {
        const cw = Math.max(12, w * 0.72), cd = Math.max(12, d * 0.72), ch = Math.max(15, h * 0.22);
        const cb = kit.building({
          x, z, y: top - 0.4, w: cw, d: cd, h: ch, rot,
          style, color, roof: 'flat', roofColor: '#dcd6ca', lit: Math.min(0.74, lit + 0.04), plinth: false, reserve: false,
        });
        if (style === 'glass') addNightWindows(x, z, top, cw, cd, cb.top - top, rot, seed + 61, { coolBias: 0.48, dense: 0.9 });
        top = cb.top;
        if (med) {
          towerCrown(kit, {
            x, y: top, z, w: cw, d: cd, rot,
            crownH: Math.max(5.0, h * 0.055),
            finH: (b.top - y0) - podiumH,
            baseY: y0 + podiumH,
            color: '#eae2d2',
            glassColor: '#5c8aa6',
            accentColor: accent,
            spireH: spire,
            lit: 0.88,
          });
        } else {
          kit.box({ x, z, y: top, w: cw + 1.4, d: cd + 1.4, h: 2.8, rot, color: '#eae2d2', mat: mMat, lit: 0.88, reserve: false });
          if (spire > 0) {
            kit.beam({ from: [x, top + 2.5, z], to: [x, top + 2.5 + spire, z], thick: 0.95, color: '#ece6da', mat: mMat, lit: 0.88 });
          }
        }
        if (night) {
          const hw = cw * 0.46, hd = cd * 0.46;
          kit.lightStrip({ from: P(-hw, top - y0 + 1.4, hd + 0.72), to: P(hw, top - y0 + 1.4, hd + 0.72), thick: 0.46, width: 0.26, color: accent });
          kit.lightStrip({ from: P(-hw, top - y0 + 1.4, -hd - 0.72), to: P(hw, top - y0 + 1.4, -hd - 0.72), thick: 0.46, width: 0.26, color: accent });
          kit.lightStrip({ from: P(hw + 0.72, top - y0 + 1.4, -hd), to: P(hw + 0.72, top - y0 + 1.4, hd), thick: 0.46, width: 0.26, color: accent });
          kit.lightStrip({ from: P(-hw - 0.72, top - y0 + 1.4, -hd), to: P(-hw - 0.72, top - y0 + 1.4, hd), thick: 0.46, width: 0.26, color: accent });
        }
      } else if (med) {
        roofPlant(kit, { x, y: top, z, w, d, rot, parapet: true, parapetColor: '#e4dcc8', plantColor: '#c4beb2', lit: 0.80 });
      }

      if (hi && h >= 52) {
        const finH = (b.top - y0) - podiumH;
        for (const frac of [0.36, 0.68]) {
          kit.box({ x, z, y: y0 + podiumH + finH * frac, w: w + 1.8, d: d + 1.8, h: 1.25, rot, color: '#ece0c8', mat: mMat, lit: 0.86, reserve: false });
        }
      }
      if (night) {
        const pw = w * 0.46, pd = d * 0.46 + 3.1;
        kit.lightStrip({ from: P(-pw, podiumH - 0.6, pd), to: P(pw, podiumH - 0.6, pd), thick: 0.36, width: 0.26, color: '#c4a26a' });
        kit.lightStrip({ from: P(-pw, podiumH - 0.6, -pd), to: P(pw, podiumH - 0.6, -pd), thick: 0.36, width: 0.26, color: '#c4a26a' });
      }
    }

    // -------------------------------------------------------------------------
    // 1. NEAR-CORRIDOR FLOODLIT T1 VIP & MEDIA PAVILIONS (foreground of Spot 2, CLOSEUP & TV!)
    // -------------------------------------------------------------------------
    addQatariPavilion(-416, -378, 54, 22, 16, 0.58, { accent: '#dfbe82', seed: 11 });
    addQatariPavilion(-458, -438, 48, 22, 18, 0.58, { accent: '#98cce6', seed: 19 });
    addQatariPavilion(-404, -482, 42, 20, 24, 0.58, { accent: '#dfbe82', seed: 27 });
    if (med) {
      addQatariPavilion(-432, -534, 44, 22, 30, 0.56, { accent: '#98cce6', seed: 35 });
    }

    // 1B. Pit-exit Qatari VIP Hospitality Block (med/hi only; frames Spot 1 Pit Straight!)
    if (med && path && behindWall) {
      const pitSide = path.pit ? path.pit.side : 'R';
      const pPav = behindWall(152, pitSide, 36);
      if (clearOfTrack(pPav.x, pPav.z, 26, 8)) {
        architecturalPodium(kit, {
          x: pPav.x, z: pPav.z, w: 38, d: 18, h: 13.0, rot: pPav.h,
          style: 'hotel', color: '#f2ece0', trimColor: '#e4d8c2', accentColor: '#8a1c3c',
          roofColor: '#d8d0c2', colonnade: true, pilasters: true, canopy: true, lit: 0.86,
        });
      }
    }

    // -------------------------------------------------------------------------
    // 2. ICONIC TWIN-CRESCENT COASTAL ARCH TOWERS (Katara-inspired dual scimitar arches)
    //    Oriented broadside (crRot = -0.98) directly facing s=680 T1, s=1500 & CLOSEUP
    //    instead of edge-on! Continuous swept champagne-bronze outer spines + diagrid
    //    bracing + stepped curved sky-terrace suites + triple-ribbed atrium arch bridge
    //    + unmistakable luminous scimitar edge ribbons cutting cleanly through night haze.
    // -------------------------------------------------------------------------
    const crX = 290, crZ = -840, crRot = -0.98;
    if (clearOfTrack(crX, crZ, 78, 14)) {
      reserveRect(crX, crZ, 152, 52, crRot, 6.5);
      const y0 = groundRange(crX, crZ, 148, 56, crRot).lo;
      const { sn, cs, pt: P } = localFrame(crX, y0, crZ, crRot);

      // Stepped white-travertine coastal waterfront podium with colonnade arcade
      kit.box({ x: crX, z: crZ, y: y0 - 2.5, w: 146, d: 48, h: 16.5, rot: crRot, color: '#f2ece0', topColor: '#e4dccb', lit: 0.90, reserve: true });
      if (med) {
        kit.box({ x: crX, z: crZ, y: y0 + 13.6, w: 148, d: 50, h: 1.0, rot: crRot, color: '#e6d6b8', mat: mMat, lit: 0.92, reserve: false });
        const nPiers = hi ? 15 : 10;
        for (let i = 0; i < nPiers; i++) {
          const lx = (i / (nPiers - 1) - 0.5) * 138;
          for (const sz of [-1, 1]) {
            const [px, py, pz] = P(lx, 0, sz * 24.4);
            kit.box({ x: px, y: py, z: pz, w: 1.8, d: 1.6, h: 14.0, rot: crRot, color: '#ece3d2', lit: 0.88, reserve: false });
          }
        }
      }

      // Twin sweeping upward-curving scimitar crescent horns (rise 162m above podium -> ~176m peak!)
      const steps = hi ? 12 : med ? 9 : 5;
      const arcH = 152;
      const hornPt = (side, f) => {
        // Bold authentic scimitar curve: wide sweeping outer base (lx=58) arching cleanly inward toward tip (lx=18)
        const angle = f * Math.PI * 0.56;
        const lx = side * (60 - Math.pow(f, 0.82) * 32 - Math.sin(angle) * 10);
        const ly = 13.5 + f * arcH;
        const segW = 28 - Math.pow(f, 1.15) * 18.5;
        const segD = 30 - f * 12;
        return { lx, ly, segW, segD };
      };

      for (const side of [-1, 1]) {
        const outerPts = [];
        const innerPts = [];
        for (let i = 0; i < steps; i++) {
          const f0 = i / steps;
          const f1 = (i + 1) / steps;
          const fm = (f0 + f1) * 0.5;
          const { lx, ly, segW, segD } = hornPt(side, fm);
          const segH = (arcH / steps) + 3.2;
          const bx = crX + lx * cs, bz = crZ - lx * sn;

          // Curved glazed hospitality suite tier
          kit.building({
            x: bx, z: bz, y: y0 + ly - (arcH / steps) * 0.5, w: segW, d: segD, h: segH, rot: crRot,
            style: 'glass', color: '#8ac2dc', roof: 'flat', roofColor: '#ece4d4', lit: 0.74, plinth: false, reserve: false,
          });

          // Cantilevered stepped champagne-stone terrace brow slab on each tier (med/hi)
          if (med) {
            kit.box({
              x: bx, z: bz, y: y0 + ly + segH * 0.45, w: segW + 2.4, d: segD + 1.8, h: 1.0, rot: crRot,
              color: '#f2e8d4', mat: mMat, lit: 0.90, reserve: false,
            });
          }

          // Sample outer scimitar spine & inner arch edge points for continuous swept 3D beams
          const pEdge0 = hornPt(side, f0);
          if (i === 0) {
            outerPts.push({ x: pEdge0.lx + side * (pEdge0.segW * 0.5 + 1.8), y: pEdge0.ly, d: pEdge0.segD });
            innerPts.push({ x: pEdge0.lx - side * (pEdge0.segW * 0.5 + 0.8), y: pEdge0.ly, d: pEdge0.segD });
          }
          const pEdge1 = hornPt(side, f1);
          outerPts.push({ x: pEdge1.lx + side * (pEdge1.segW * 0.5 + 1.8), y: pEdge1.ly, d: pEdge1.segD });
          innerPts.push({ x: pEdge1.lx - side * (pEdge1.segW * 0.5 + 0.8), y: pEdge1.ly, d: pEdge1.segD });

          if (night && med) {
            addNightWindows(bx, bz, y0 + ly - (arcH / steps) * 0.5, segW, segD, segH, crRot, 500 + (side > 0 ? 40 : 0) + i * 7, { coolBias: 0.30, dense: 1.15 });
          }
        }

        // Continuous sweeping 3D outer metallic scimitar spine chords, cross-ribs, diagrid & luminous strips
        for (let i = 0; i < outerPts.length - 1; i++) {
          const a = outerPts[i], b = outerPts[i + 1];
          const ia = innerPts[i], ib = innerPts[i + 1];
          const hdA = a.d * 0.5 + 0.6, hdB = b.d * 0.5 + 0.6;
          for (const sz of [-1, 1]) {
            // Swept heavy champagne-gold outer scimitar chord beam
            kit.beam({
              from: P(a.x, a.y, sz * hdA), to: P(b.x, b.y, sz * hdB),
              thick: med ? 2.6 : 2.2, width: 3.4, color: '#f2e6ce', mat: mMat, lit: 0.92,
            });
            // Swept crisp silver-champagne inner arch chord beam (med/hi)
            if (med) {
              kit.beam({
                from: P(ia.x, ia.y, sz * (ia.d * 0.48)), to: P(ib.x, ib.y, sz * (ib.d * 0.48)),
                thick: 1.35, width: 1.8, color: '#e8dfd0', mat: mMat, lit: 0.88,
              });
            }
          }
          if (med) {
            // Lateral tie-bar + diagonal diagrid structural web across the outer scimitar back
            kit.beam({ from: P(b.x, b.y, -hdB), to: P(b.x, b.y, hdB), thick: 1.1, color: '#dfd2b8', mat: mMat, lit: 0.86 });
            if (hi) {
              kit.beam({ from: P(a.x, a.y, -hdA), to: P(b.x, b.y, hdB), thick: 0.72, color: '#d4c29e', mat: mMat, lit: 0.82 });
              kit.beam({ from: P(a.x, a.y, hdA), to: P(b.x, b.y, -hdB), thick: 0.72, color: '#d4c29e', mat: mMat, lit: 0.82 });
            }
          }
          // Luminous sweeping scimitar night edge ribbons (cut cleanly through 1km desert night haze!)
          if (night) {
            const oxA = a.x + side * 1.4, oxB = b.x + side * 1.4;
            kit.lightStrip({ from: P(oxA, a.y, hdA + 0.35), to: P(oxB, b.y, hdB + 0.35), thick: 1.15, width: 0.65, color: '#ebd090' });
            if (med) {
              kit.lightStrip({ from: P(oxA, a.y, -(hdA + 0.35)), to: P(oxB, b.y, -(hdB + 0.35)), thick: 1.15, width: 0.65, color: '#ebd090' });
              kit.lightStrip({ from: P(ia.x - side * 0.5, ia.y, ia.d * 0.5), to: P(ib.x - side * 0.5, ib.y, ib.d * 0.5), thick: 0.78, width: 0.45, color: '#9cd2ee' });
              kit.lightStrip({ from: P(ia.x - side * 0.5, ia.y, -ia.d * 0.5), to: P(ib.x - side * 0.5, ib.y, -ib.d * 0.5), thick: 0.78, width: 0.45, color: '#9cd2ee' });
            }
          }
        }

        // Sculpted tapering scimitar crown finial rising gracefully from each crescent horn tip
        const tip = outerPts[outerPts.length - 1];
        const tipIn = innerPts[innerPts.length - 1];
        const peakX = (tip.x + tipIn.x) * 0.5 - side * 3.5;
        kit.beam({ from: P(tip.x, tip.y, 0), to: P(peakX, tip.y + 18, 0), thick: 2.2, width: 3.2, color: '#f4ead6', mat: mMat, lit: 0.94 });
        if (med) {
          kit.beam({ from: P(tipIn.x, tipIn.y, 0), to: P(peakX, tip.y + 18, 0), thick: 1.6, width: 2.4, color: '#e6dcc8', mat: mMat, lit: 0.90 });
        }
        if (night) {
          kit.lightStrip({ from: P(tip.x + side * 0.8, tip.y, 0), to: P(peakX, tip.y + 18.2, 0), thick: 1.0, width: 0.6, color: '#f2d99c' });
          kit.glow({ at: P(peakX, tip.y + 16, 0), color: '#bce0f6', size: 30 });
        }
      }

      // Grand connecting vaulted atrium arch bridge spanning between the twin crescents above podium
      kit.arch({ x: crX, z: crZ, y: y0 + 13.5, span: 78, rise: 42, thick: 5.2, depth: 26, rot: crRot, color: '#f0e6d2', lit: 0.90, segs: hi ? 18 : med ? 12 : 8 });
      if (med) {
        // Flanking twin sculpted structural arch ribs framing the bridge elevation
        for (const sz of [-13.6, 13.6]) {
          const [ax, ay, az] = P(0, 13.5, sz);
          kit.arch({ x: ax, z: az, y: ay, span: 82, rise: 45, thick: 1.6, depth: 1.6, rot: crRot, color: '#e2cca0', mat: mMat, lit: 0.92, segs: hi ? 18 : 12 });
        }
      }
      if (night) {
        kit.lightStrip({ from: P(-68, 13.8, 24.4), to: P(68, 13.8, 24.4), thick: 1.0, width: 0.36, color: '#d4b476' });
        kit.lightStrip({ from: P(-68, 13.8, -24.4), to: P(68, 13.8, -24.4), thick: 1.0, width: 0.36, color: '#d4b476' });
        // Curved luminous soffit segments tracing the grand connecting arch
        const aSegs = med ? 8 : 4;
        for (let k = 0; k < aSegs; k++) {
          const t0 = (k / aSegs) * Math.PI, t1 = ((k + 1) / aSegs) * Math.PI;
          const x0 = Math.cos(t0) * 38, yA0 = 13.5 + Math.sin(t0) * 40;
          const x1 = Math.cos(t1) * 38, yA1 = 13.5 + Math.sin(t1) * 40;
          kit.lightStrip({ from: P(x0, yA0, 13.8), to: P(x1, yA1, 13.8), thick: 0.9, width: 0.4, color: '#dfbe80' });
          kit.lightStrip({ from: P(x0, yA0, -13.8), to: P(x1, yA1, -13.8), thick: 0.9, width: 0.4, color: '#dfbe80' });
        }
        kit.glow({ at: P(0, 62, 0), color: '#ebd09a', size: 70 });
      }
    }

    // -------------------------------------------------------------------------
    // 3. LUSAIL PLAZA & MARINA COASTAL SKYSCRAPER CLUSTER
    // -------------------------------------------------------------------------
    const marinaSkyline = [
      { x: 130, z: -875, w: 34, d: 28, h: 156, rot: 0.52, style: 'glass', color: '#78b6cc', spire: 28, accent: '#9ccbe4' },
      { x: 435, z: -785, w: 36, d: 30, h: 172, rot: 0.62, style: 'glass', color: '#86bed8', spire: 32, accent: '#d8b878' },
      { x: 20, z: -815, w: 30, d: 26, h: 118, rot: 0.48, style: 'hotel', color: '#f0e8d6', spire: 16, accent: '#d6b474' },
      { x: 215, z: -960, w: 34, d: 28, h: 144, rot: 0.56, style: 'glass', color: '#d2b88a', spire: 20, accent: '#d8b878' },
      { x: 385, z: -960, w: 34, d: 28, h: 152, rot: 0.60, style: 'glass', color: '#70b8b6', spire: 24, accent: '#9ccbe4' },
      { x: 525, z: -690, w: 32, d: 26, h: 132, rot: 0.66, style: 'hotel', color: '#ede4d2', spire: 18, accent: '#d6b474' },
      { x: -95, z: -760, w: 28, d: 24, h: 92, rot: 0.44, style: 'glass', color: '#94c0d8', accent: '#d6b474' },
      { x: 565, z: -830, w: 34, d: 28, h: 138, rot: 0.64, style: 'glass', color: '#82b6ce', spire: 20, accent: '#9ccbe4' },
      { x: 70, z: -695, w: 26, d: 22, h: 74, rot: 0.50, style: 'stucco', color: '#f4eee2', tapered: false },
      { x: 465, z: -610, w: 28, d: 22, h: 86, rot: 0.68, style: 'hotel', color: '#efe6d6', accent: '#d6b474' },
      { x: -195, z: -710, w: 28, d: 22, h: 78, rot: 0.40, style: 'hotel', color: '#eee4d0', tapered: false },
    ];
    for (let i = 0; i < marinaSkyline.length; i++) {
      if (!med && (i % 2 === 1)) continue;
      const t = marinaSkyline[i];
      addLusailTower(t.x, t.z, t.w, t.d, t.h, t.rot, { ...t, lit: 0.68, seed: 600 + i * 11 });
    }

    // -------------------------------------------------------------------------
    // 4. LUSAIL CIRCUIT RACE CONTROL TOWER & PADDOCK PAVILIONS (dead center of Spot 3 & Heli!)
    //    Upgraded with travertine colonnade base, vertical champagne fins, diagonal
    //    cantilever knee struts under 3 tiered sunshade decks, perimeter glass balustrades,
    //    mullioned panoramic sky-lounge, winged visor roof, roofPlant & telemetry mast.
    // -------------------------------------------------------------------------
    const rcX = -152, rcZ = 52, rcRot = -0.62;
    if (clearOfTrack(rcX, rcZ, 30, 12)) {
      reserveRect(rcX, rcZ, 46, 32, rcRot, 6.5);
      const y0 = groundRange(rcX, rcZ, 48, 36, rcRot).lo;
      const { pt: P } = localFrame(rcX, y0, rcZ, rcRot);

      // Stepped white-travertine podium + ground colonnade
      kit.box({ x: rcX, z: rcZ, y: y0 - 2.0, w: 44, d: 30, h: 9.5, rot: rcRot, color: '#f4efe4', topColor: '#e6dfd0', lit: 0.92, reserve: true });
      if (med) {
        kit.box({ x: rcX, z: rcZ, y: y0 + 7.2, w: 45.2, d: 31.2, h: 0.65, rot: rcRot, color: '#e4d6bc', mat: mMat, lit: 0.92, reserve: false });
        // One opening between each adjacent pair of travertine piers.
        gallery(kit, { x:rcX, y:y0, z:rcZ, rot:rcRot, w:44, d:30, h:7.2, bays:[5,5],
          span:[40,28], gap:1.65, bottom:.8, top:.68, cross:.58, entrance:true,
          frame:'#d4bb90', glass:['#447488','#477886','#355f73'], returnColor:'#77644d', lit:.88 });
        for (let i = 0; i < 6; i++) {
          const lx = (i / 5 - 0.5) * 40;
          for (const sz of [-1, 1]) {
            const [px, py, pz] = P(lx, 0, sz * 15.2);
            kit.box({ x: px, y: py, z: pz, w: 0.95, d: 0.95, h: 7.4, rot: rcRot, color: '#eae2d2', lit: 0.90, reserve: false });
          }
        }
      }

      // Central glazed Race Control shaft with champagne structural corner fins
      kit.building({
        x: rcX, z: rcZ, y: y0 + 7.2, w: 24, d: 18, h: 28, rot: rcRot,
        style: 'glass', color: '#88c0d8', roof: 'flat', roofColor: '#f0ece2', lit: 0.76, plinth: false, reserve: false,
      });
      if (med) {
        for (const sx of [-1, 1]) {
          for (const sz of [-1, 1]) {
            const [fx, fy, fz] = P(sx * 12.2, 7.2, sz * 9.2);
            kit.box({ x: fx, y: fy, z: fz, w: 0.95, d: 0.95, h: 29.0, rot: rcRot, color: '#e8dcc4', mat: mMat, lit: 0.88, reserve: false });
          }
        }
      }
      addNightWindows(rcX, rcZ, y0 + 7.8, 24, 18, 27, rcRot, 701, { coolBias: 0.40, dense: 1.1 });

      // Three sweeping cantilevered white-aluminium sunshade decks + knee struts + balustrades
      for (const dy of [16, 25, 35]) {
        const dw = 34 + (dy - 16) * 0.42;
        const dd = 24 + (dy - 16) * 0.28;
        kit.box({ x: rcX, z: rcZ, y: y0 + dy, w: dw, d: dd, h: 1.5, rot: rcRot, color: '#f6f3ec', mat: mMat, lit: 0.94, reserve: false });
        if (med) {
          // Dark recessed underside soffit + diagonal structural knee struts
          kit.box({ x: rcX, z: rcZ, y: y0 + dy - 0.35, w: dw - 1.2, d: dd - 1.2, h: 0.35, rot: rcRot, color: '#424850', mat: mMat, lit: 0.55, reserve: false });
          for (const sx of [-1, 1]) {
            for (const sz of [-1, 1]) {
              kit.beam({
                from: P(sx * 11.6, dy - 3.6, sz * 8.6),
                to: P(sx * (dw * 0.47), dy - 0.1, sz * (dd * 0.47)),
                thick: 0.38, color: '#d8ccb4', mat: mMat, lit: 0.86,
              });
            }
          }
          // Perimeter tinted glass balcony balustrade & brushed stainless handrail
          const bhw = (dw - 0.5) * 0.5, bhd = (dd - 0.5) * 0.5;
          for (const side of [
            { cx: 0, cz: bhd, rw: bhw * 2, rd: 0.12 },
            { cx: 0, cz: -bhd, rw: bhw * 2, rd: 0.12 },
            { cx: bhw, cz: 0, rw: 0.12, rd: bhd * 2 },
            { cx: -bhw, cz: 0, rw: 0.12, rd: bhd * 2 },
          ]) {
            const [rx, ry, rz] = P(side.cx, dy + 1.5, side.cz);
            kit.box({ x: rx, y: ry, z: rz, w: side.rw, d: side.rd, h: 1.0, rot: rcRot, color: '#78a6c0', mat: gMat, lit: 0.65, reserve: false });
            kit.box({ x: rx, y: ry + 1.0, z: rz, w: side.rw + 0.06, d: side.rd + 0.06, h: 0.10, rot: rcRot, color: '#e6dfd0', mat: mMat, lit: 0.84, reserve: false });
          }
        }
        if (night) {
          const hw = dw * 0.48, hd = dd * 0.5 + 0.16;
          const col = dy === 35 ? '#9cd0ec' : '#dfc084';
          kit.lightStrip({ from: P(-hw, dy + 0.7, hd), to: P(hw, dy + 0.7, hd), thick: 0.36, width: 0.26, color: col });
          kit.lightStrip({ from: P(-hw, dy + 0.7, -hd), to: P(hw, dy + 0.7, -hd), thick: 0.36, width: 0.26, color: col });
          kit.lightStrip({ from: P(hw + 0.16, dy + 0.7, -hd), to: P(hw + 0.16, dy + 0.7, hd), thick: 0.36, width: 0.26, color: col });
          kit.lightStrip({ from: P(-hw - 0.16, dy + 0.7, -hd), to: P(-hw - 0.16, dy + 0.7, hd), thick: 0.36, width: 0.26, color: col });
        }
      }

      // Crown mullioned panoramic FIA sky-lounge + cantilevered winged roof + comms telemetry mast
      kit.box({ x: rcX, z: rcZ, y: y0 + 36.5, w: 28, d: 20, h: 6.4, rot: rcRot, color: '#6cb2ce', mat: gMat, lit: 0.82, reserve: false });
      if (med) {
        // Dark-bronze vertical mullions + horizontal transom bar wrapping the panoramic sky-lounge
        const nMW = hi ? 9 : 6, nMD = hi ? 6 : 4;
        for (let i = 0; i <= nMW; i++) {
          const lx = (i / nMW - 0.5) * 27.8;
          for (const sz of [-1, 1]) {
            const [mx, my, mz] = P(lx, 36.5, sz * 10.1);
            kit.box({ x: mx, y: my, z: mz, w: 0.22, d: 0.34, h: 6.4, rot: rcRot, color: '#2c323a', mat: mMat, lit: 0.60, reserve: false });
          }
        }
        for (let i = 1; i < nMD; i++) {
          const lz = (i / nMD - 0.5) * 19.8;
          for (const sx of [-1, 1]) {
            const [mx, my, mz] = P(sx * 14.1, 36.5, lz);
            kit.box({ x: mx, y: my, z: mz, w: 0.34, d: 0.22, h: 6.4, rot: rcRot, color: '#2c323a', mat: mMat, lit: 0.60, reserve: false });
          }
        }
        kit.box({ x: rcX, z: rcZ, y: y0 + 40.4, w: 28.4, d: 20.4, h: 0.22, rot: rcRot, color: '#2c323a', mat: mMat, lit: 0.60, reserve: false });
      }
      // Sculpted winged roof canopy + Qatari maroon fascia + rooftop mechanical penthouse & telemetry mast
      kit.box({ x: rcX, z: rcZ, y: y0 + 42.9, w: 45, d: 28, h: 1.75, rot: rcRot, color: '#f8f5ee', mat: mMat, lit: 0.94, reserve: false });
      if (med) {
        kit.box({ x: rcX, z: rcZ, y: y0 + 44.65, w: 45.4, d: 28.4, h: 0.45, rot: rcRot, color: '#8a1c3c', mat: mMat, lit: 0.74, reserve: false });
        roofPlant(kit, { x: rcX, y: y0 + 45.1, z: rcZ, w: 28, d: 20, rot: rcRot, parapet: true, parapetColor: '#e6dfd0', plantColor: '#b8bcc4', lit: 0.80 });
        // Tapered comms/radar mast + cross-arms
        kit.cylinder({ x: rcX, y: y0 + 47.4, z: rcZ, r: 0.62, rTop: 0.16, h: 15.5, sides: 10, color: '#dce0e8', mat: mMat, lit: 0.88, reserve: false });
        for (const dy of [54.0, 58.8]) {
          kit.beam({ from: P(-2.8, dy, 0), to: P(2.8, dy, 0), thick: 0.18, color: '#b4bcc6', mat: mMat, lit: 0.78 });
        }
      }
      if (night) {
        kit.lightStrip({ from: P(-12.5, 40.0, 10.35), to: P(12.5, 40.0, 10.35), thick: 2.2, width: 0.22, color: '#b89c6a' });
        kit.lightStrip({ from: P(-12.5, 40.0, -10.35), to: P(12.5, 40.0, -10.35), thick: 2.2, width: 0.22, color: '#b89c6a' });
        kit.lightStrip({ from: P(14.35, 40.0, -8.5), to: P(14.35, 40.0, 8.5), thick: 2.2, width: 0.22, color: '#b89c6a' });
        kit.lightStrip({ from: P(-14.35, 40.0, -8.5), to: P(-14.35, 40.0, 8.5), thick: 2.2, width: 0.22, color: '#b89c6a' });
        kit.glow({ at: P(0, 40, 0), color: '#f2d29c', size: 32 });
        if (med) kit.glow({ at: P(0, 63.2, 0), color: '#ff3024', size: 12 });
      }
    }

    // Flanking floodlit Qatari Hospitality & Media Pavilions inside 400m
    addQatariPavilion(-100, 112, 54, 24, 16, -0.62, { accent: '#dfbe82', seed: 711 });
    addQatariPavilion(-204, -18, 50, 22, 15, -0.62, { accent: '#98cce6', seed: 719 });
    addQatariPavilion(-218, 96, 46, 22, 22, -0.60, { accent: '#dfbe82', seed: 727 });
    if (med) {
      addQatariPavilion(-154, 174, 48, 22, 26, -0.62, { accent: '#98cce6', seed: 733 });
      kit.treeLine({ from: [-102, 22], to: [-176, 124], spacing: 18, kind: 'palm', scale: 1.05 });
    }

    // -------------------------------------------------------------------------
    // 5. SOUTHWEST LUSAIL / DOHA HORIZON GULF TOWERS
    // -------------------------------------------------------------------------
    const swTowers = [
      { x: -675, z: 435, w: 32, d: 26, h: 98, rot: -0.60, style: 'glass', color: '#82bad6', spire: 18, accent: '#d8b878' },
      { x: -755, z: 505, w: 36, d: 28, h: 138, rot: -0.58, style: 'glass', color: '#70b8b6', spire: 26, accent: '#9ccbe4' },
      { x: -610, z: 535, w: 30, d: 24, h: 86, rot: -0.64, style: 'hotel', color: '#f0e8d6', spire: 14, accent: '#d6b474' },
      { x: -790, z: 385, w: 34, d: 28, h: 122, rot: -0.56, style: 'glass', color: '#d0b688', spire: 22, accent: '#d8b878' },
      { x: -865, z: 480, w: 36, d: 28, h: 146, rot: -0.58, style: 'glass', color: '#88bed8', spire: 28, accent: '#9ccbe4' },
      { x: -700, z: 615, w: 32, d: 26, h: 108, rot: -0.62, style: 'hotel', color: '#ede4d2', spire: 16, accent: '#d6b474' },
      { x: -840, z: 625, w: 34, d: 26, h: 118, rot: -0.60, style: 'glass', color: '#7ab2cc', spire: 20, accent: '#d6b474' },
      { x: -640, z: 315, w: 28, d: 24, h: 76, rot: -0.54, style: 'stucco', color: '#f4eee2', tapered: false },
    ];
    for (let i = 0; i < swTowers.length; i++) {
      if (!med && (i % 2 === 1)) continue;
      const t = swTowers[i];
      addLusailTower(t.x, t.z, t.w, t.d, t.h, t.rot, { ...t, lit: 0.68, seed: 800 + i * 13 });
    }
  },
};
