// Albert Park (Melbourne): sculpted CBD/Southbank/St Kilda tower crowns,
// wave-ribbed Melbourne Sports & Aquatic Pavilion, trackside lakeside rowing/yacht clubhouses,
// parkland hospitality pavilions, and pit-exit Race Control tower.
import { controlTower, canopyRoof, towerCrown, roofPlant, localFrame, matOf } from '../landmark-kit.js';
import { fanlights, gallery } from '../landmark-facades.js';

export default {
  id: 'albert-park',
  build(ctx) {
    const { kit, path, scn, quality, clearOfTrack, groundY } = ctx;
    const { groundRange } = kit;
    const isLow = quality === 'low';
    const hi = quality === 'high', med = !isLow;
    if (med) kit.setChunk(2400, 800);

    const dry = (x, z, r = 18) => {
      if (!clearOfTrack(x, z, r, 10)) return false;
      if (scn.water && scn.water(x, z, 200) > 0.05) return false;
      return true;
    };

    const reserveRect = (x, z, w, d, rot, pad = 12.5) => {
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

    const GLASS_PAL = ['#7cb0d4', '#6ab0b4', '#a8bed0', '#c2ae8a', '#647e96', '#88bcd4'];
    const STUCCO_PAL = ['#efe8dc', '#e4dccb', '#d9d3c6', '#ebdcca'];
    const STONE_PAL = ['#cac5bc', '#b8b5b0', '#d6cfc2'];

    // Sculpted Melbourne high-rise with limestone podium, setback tiers, vertical corner blades,
    // and diverse architectural crowns ('eureka' | 'sloped' | 'diagrid' | 'stepped')
    function addTower(x, z, w, d, h, rot, {
      style = 'glass', color, podiumH = 12, crown = true, crownKind = 'stepped',
      spire = 0, goldBand = false, accentColor = '#d4bc88',
    } = {}) {
      if (!dry(x, z, Math.hypot(w, d) * 0.55)) return;
      const g = groundRange(x, z, w + 4, d + 4, rot);
      const y0 = g.lo;
      const mMetal = matOf(kit, 'metal');
      const mGlass = matOf(kit, 'glass');

      // Limestone/bluestone street podium + stepped cornice cap
      const pw = w + 4.5, pd = d + 4.5;
      kit.box({ x, z, y: y0 - 2.5, w: pw, d: pd, h: podiumH + 2.5, rot, color: '#d8d3c8', topColor: '#b8b4aa', reserve: true });
      reserveRect(x, z, pw + 1, pd + 1, rot);
      if (med) {
        kit.box({ x, z, y: y0 + podiumH - 0.1, w: pw + 0.9, d: pd + 0.9, h: 0.7, rot, color: '#c4bfb4', mat: mMetal, reserve: false });
      }

      // Main tower shaft
      const b = kit.building({
        x, z, y: y0 + podiumH - 0.5, w, d, h: h - podiumH, rot,
        style, color: color || GLASS_PAL[0], roof: 'flat', roofColor: '#98a0a8', reserve: false,
      });
      const top = b.top;

      // Low-tier lean cap (keeps low strictly <= 3,106t / 5c baseline!)
      if (isLow) {
        if (crown && h >= 72) {
          const cw = Math.max(12, w * 0.72), cd = Math.max(12, d * 0.72), ch = Math.max(14, h * 0.16);
          const cb = kit.building({ x, z, y: top - 0.4, w: cw, d: cd, h: ch, rot, style, color: color || GLASS_PAL[0], roof: 'flat', roofColor: '#8e96a0', reserve: false });
          kit.box({ x, z, y: cb.top, w: cw * 0.56, d: cd * 0.56, h: 4.8, rot, color: '#a2aab2', reserve: false });
          if (spire > 0) {
            kit.beam({ from: [x, cb.top + 4.6, z], to: [x, cb.top + 4.6 + spire, z], thick: 1.0, color: '#cfd6de' });
          }
        } else {
          kit.box({ x, z, y: top, w: w * 0.52, d: d * 0.52, h: 3.8, rot, color: '#a8aeb4', reserve: false });
        }
        return;
      }

      // Med/High: Rich sculpted Melbourne architectural crowns (ZERO plain boxes!)
      const { pt } = localFrame(x, top, z, rot);
      const cw = Math.max(12, w * 0.74), cd = Math.max(12, d * 0.74);

      if (crown && h >= 72) {
        // Setback upper glass tier
        const ch = Math.max(14, h * 0.16);
        const cb = kit.building({
          x, z, y: top - 0.4, w: cw, d: cd, h: ch, rot,
          style, color: color || GLASS_PAL[0], roof: 'flat', roofColor: '#8c95a0', reserve: false,
        });
        const crownBase = cb.top;
        const { pt: ptC } = localFrame(x, crownBase, z, rot);
        const trimCol = goldBand ? accentColor : '#cfd6de';

        if (crownKind === 'eureka') {
          // Iconic gilded Melbourne sky-prism crown: cantilevered golden sky-deck + vertical sky-fins + prism lantern + needle
          const skyY = y0 + h * 0.76;
          kit.box({ x, z, y: skyY, w: w + 4.0, d: d + 4.0, h: 4.4, rot, color: accentColor, mat: mMetal, reserve: false });
          kit.box({ x, z, y: skyY + 1.0, w: w + 4.2, d: d + 4.2, h: 2.2, rot, color: '#395a74', mat: mGlass, reserve: false });
          // Sculpted stepped golden crown via towerCrown + rising diagonal sky-blade fin
          const cr = towerCrown(kit, {
            x, y: crownBase, z, w: cw, d: cd, rot,
            crownH: 9.5, finH: 0, baseY: y0 + podiumH,
            color: accentColor, glassColor: '#3f6e8e', accentColor: '#e8d08e',
            spireH: Math.max(18, spire),
          });
          // Tall soaring vertical signature gold prism blade climbing up one face of the crown
          const [bx, by, bz] = ptC(cw * 0.34, 0, 0);
          kit.box({ x: bx, y: by - 4.0, z: bz, w: 1.8, d: cd * 0.92, h: 17.5, rot, color: accentColor, mat: mMetal, reserve: false });
          kit.box({ x: bx, y: by + 13.5, z: bz, w: 1.4, d: cd * 0.56, h: 7.5, rot, color: '#ecd698', mat: mMetal, reserve: false });
          if (cr.top > 0) {
            // Secondary companion offset needle spire
            const [sx, , sz] = ptC(-cw * 0.24, 0, 0);
            kit.cylinder({ x: sx, y: crownBase + 10.5, z: sz, r: 0.48, rTop: 0.10, h: Math.max(10, spire * 0.62), sides: 8, color: '#dce2ea', mat: mMetal, reserve: false });
          }
        } else if (crownKind === 'sloped') {
          // Dramatic chamfered diagonal glass-blade crown (classic contemporary Melbourne skyline silhouette)
          const slopeH = Math.max(12, Math.min(20, h * 0.11));
          const rA = [ptC(-cw * 0.48, 0.4, -cd * 0.48), ptC(-cw * 0.48, 0.4, cd * 0.48)];
          const rB = [ptC(cw * 0.48, slopeH, -cd * 0.48), ptC(cw * 0.48, slopeH, cd * 0.48)];
          kit.ribbon({ a: rA, b: rB, color: '#6b9ab8', under: '#43586b', mat: mGlass });
          // Sculpted metallic side cheek-wall fins & glowing/brushed top blade edge
          kit.beam({ from: rB[0], to: rB[1], thick: 0.95, color: trimCol, mat: mMetal });
          kit.beam({ from: rA[0], to: rB[0], thick: 0.72, color: trimCol, mat: mMetal });
          kit.beam({ from: rA[1], to: rB[1], thick: 0.72, color: trimCol, mat: mMetal });
          // Recessed louvered mechanical penthouse tucked inside the sloped crown
          const [px, py, pz] = ptC(cw * 0.14, 0, 0);
          kit.box({ x: px, y: py, z: pz, w: cw * 0.56, d: cd * 0.78, h: slopeH * 0.68, rot, color: '#586778', mat: mMetal, reserve: false });
          // Diagonal steel mullion louvers across sloped face
          if (hi) {
            for (const fz of [-0.28, 0, 0.28]) {
              kit.beam({ from: ptC(-cw * 0.46, 0.5, fz * cd), to: ptC(cw * 0.46, slopeH, fz * cd), thick: 0.36, color: '#dce2e8', mat: mMetal });
            }
          }
          if (spire > 0) {
            const [sx, , sz] = ptC(cw * 0.36, 0, 0);
            kit.cylinder({ x: sx, y: crownBase + slopeH - 0.5, z: sz, r: 0.68, rTop: 0.12, h: spire, sides: 8, color: '#d8dfe6', mat: mMetal, reserve: false });
          }
        } else if (crownKind === 'diagrid') {
          // Overhanging architectural portal sky-frame + recessed illuminated lantern + louvered parapet
          const lanH = 9.0;
          kit.box({ x, y: crownBase, z, w: cw + 0.8, d: cd + 0.8, h: 0.9, rot, color: trimCol, mat: mMetal, reserve: false });
          kit.box({ x, y: crownBase + 0.9, z, w: cw * 0.78, d: cd * 0.78, h: lanH, rot, color: '#4c7a98', mat: mGlass, lit: 0.65, reserve: false });
          // Twin soaring perimeter portal frames spanning clear over the lantern
          for (const sz of [-1, 1]) {
            const [px1, , pz1] = ptC(-cw * 0.48, 0, sz * cd * 0.44);
            const [px2, , pz2] = ptC(cw * 0.48, 0, sz * cd * 0.44);
            kit.box({ x: px1, y: crownBase + 0.9, z: pz1, w: 1.4, d: 1.4, h: lanH + 4.2, rot, color: trimCol, mat: mMetal, reserve: false });
            kit.box({ x: px2, y: crownBase + 0.9, z: pz2, w: 1.4, d: 1.4, h: lanH + 4.2, rot, color: trimCol, mat: mMetal, reserve: false });
            const [bx, , bz] = ptC(0, 0, sz * cd * 0.44);
            kit.box({ x: bx, y: crownBase + lanH + 3.8, z: bz, w: cw + 1.4, d: 1.5, h: 1.5, rot, color: trimCol, mat: mMetal, reserve: false });
          }
          // Louvered rooftop crown slats
          for (let li = -2; li <= 2; li++) {
            const [lx, , lz] = ptC(li * (cw * 0.18), 0, 0);
            kit.box({ x: lx, y: crownBase + lanH + 4.4, z: lz, w: 0.55, d: cd * 0.92, h: 0.9, rot, color: '#b4bec8', mat: mMetal, reserve: false });
          }
          if (spire > 0) {
            kit.cylinder({ x, y: crownBase + lanH + 5.0, z, r: 0.72, rTop: 0.12, h: spire, sides: 8, color: '#d8dfe6', mat: mMetal, reserve: false });
          }
        } else {
          // 'stepped': Crisp tiered Melbourne corporate crown via shared towerCrown helper
          towerCrown(kit, {
            x, y: crownBase, z, w: cw, d: cd, rot,
            crownH: 7.5, finH: 0, baseY: y0 + podiumH,
            color: trimCol, glassColor: '#487694',
            accentColor: goldBand ? accentColor : '#9fb8cc',
            spireH: spire,
          });
        }
      } else {
        // Mid-rise tower (h < 72): articulated stepped parapet crown + louvered penthouse + sky cornice
        towerCrown(kit, {
          x, y: top, z, w: w * 0.92, d: d * 0.92, rot,
          crownH: 4.2, finH: 0, baseY: y0 + podiumH,
          color: '#c6ced6', glassColor: '#4d7692',
          accentColor: null, spireH: 0,
        });
      }

      // Gold mid-tower cantilevered sky-deck accent on featured towers
      if (goldBand && crownKind !== 'eureka') {
        const by = y0 + h * 0.73;
        kit.box({ x, z, y: by, w: w + 3.0, d: d + 3.0, h: 4.2, rot, color: accentColor, mat: mMetal, reserve: false });
      }
      // Full-height vertical corner architectural fins on high tier
      if (hi && h >= 68) {
        const finH = h - podiumH - 1.5, finY = y0 + podiumH + 0.8;
        const { pt: ptFin } = localFrame(x, finY, z, rot);
        for (const [ex, ez] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
          const [fx, fy, fz] = ptFin(ex * (w / 2 + 0.36), 0, ez * (d / 2 + 0.36));
          kit.box({ x: fx, z: fz, y: fy, w: 0.95, d: 0.95, h: finH, rot, color: goldBand ? accentColor : '#cbd3dc', mat: mMetal, reserve: false });
        }
      }
    }

    // Bespoke Melbourne Parkland & Lakeside Rowing / Sailing Clubhouse
    // Weathered ironbark timber deck, glazed clerestory boat-hall with vertical mullions,
    // cantilevered wrap-around verandah balconies, glass balustrades, pitched zinc butterfly/gable roof & rafters!
    function buildLakesideClubhouse(x, z, rot, {
      w = 28, d = 15, twoStorey = true, roofKind = 'butterfly', accent = '#1d5c78',
    } = {}) {
      if (!dry(x, z, Math.hypot(w, d) * 0.56)) return;
      const gr = groundRange(x, z, w + 8, d + 8, rot);
      const baseY = gr.lo;
      reserveRect(x, z, w + 7, d + 10, rot);

      if (isLow) {
        kit.building({ x, z, y: baseY, w, d, h: twoStorey ? 9.5 : 6.2, rot, style: 'stucco', color: '#f0ebe0', roof: 'hip', roofColor: '#5c6670', reserve: false });
        return;
      }

      const mMetal = matOf(kit, 'metal');
      const mGlass = matOf(kit, 'glass');
      const { pt } = localFrame(x, baseY, z, rot);

      // 1. Raised bluestone & ironbark timber lakeside boardwalk podium + front steps
      const deckH = Math.max(1.5, (gr.hi - gr.lo) + 1.1);
      kit.box({ x, y: baseY - 1.2, z, w: w + 6.4, d: d + 7.2, h: deckH + 1.2, rot, color: '#696c72', topColor: '#b58d60', reserve: false });
      const [stepX, stepY, stepZ] = pt(0, 0, d * 0.5 + 4.4);
      kit.box({ x: stepX, y: stepY - 0.6, z: stepZ, w: w * 0.62, d: 2.2, h: Math.max(0.7, deckH * 0.55 + 0.6), rot, color: '#8f6b46', topColor: '#be986c', reserve: false });

      // 2. Ground-floor timber-slatted boathouse bay & recessed panoramic glazing
      const f1Y = deckH;
      const f1H = 4.2;
      kit.box({ x, y: baseY + f1Y, z, w: w - 1.4, d: d - 1.2, h: f1H, rot, color: '#456f88', mat: mGlass, lit: 0.6, reserve: false });
      // Warm Australian spotted-gum timber flanking end piers & vertical timber louver screens
      for (const sx of [-1, 1]) {
        const [ex, ey, ez] = pt(sx * (w * 0.46), f1Y, 0);
        kit.box({ x: ex, y: ey, z: ez, w: 2.6, d: d - 0.6, h: f1H, rot, color: '#ad7c4a', reserve: false });
      }
      // Vertical dark-bronze window mullions on both long elevations
      const nMul = hi ? 9 : 6;
      for (let i = 0; i <= nMul; i++) {
        const lx = (i / nMul - 0.5) * (w - 3.4);
        for (const sz of [-1, 1]) {
          const [mx, my, mz] = pt(lx, f1Y, sz * (d * 0.5 - 0.52));
          kit.box({ x: mx, y: my, z: mz, w: 0.16, d: 0.18, h: f1H, rot, color: '#343b44', mat: mMetal, near: true, reserve: false });
        }
      }

      // 3. Cantilevered 2nd-storey verandah club deck + glazed members lounge + glass balustrades
      let roofY = f1Y + f1H;
      if (twoStorey) {
        // Broad cantilevered white fascia deck slab with warm timber soffit
        kit.box({ x, y: baseY + roofY, z, w: w + 4.8, d: d + 5.4, h: 0.44, rot, color: '#f2f0ea', mat: mMetal, bottom: true, reserve: false });
        kit.box({ x, y: baseY + roofY - 0.16, z, w: w + 4.4, d: d + 5.0, h: 0.16, rot, color: '#b58450', bottom: true, reserve: false });

        // Slim verandah columns around outer deck perimeter
        const nCol = 5;
        for (let i = 0; i < nCol; i++) {
          const lx = (i / (nCol - 1) - 0.5) * (w + 3.0);
          for (const sz of [-1, 1]) {
            const [cx, cy, cz] = pt(lx, f1Y, sz * (d * 0.5 + 2.1));
            kit.cylinder({ x: cx, y: cy, z: cz, r: 0.16, rTop: 0.16, h: f1H, sides: 8, color: '#e8e6e0', mat: mMetal, near: true, reserve: false });
          }
        }

        const f2Y = roofY + 0.44;
        const f2H = 4.1;
        // Upper glazed members lounge setback inside wrap-around balcony
        kit.box({ x, y: baseY + f2Y, z, w: w - 2.6, d: d - 2.2, h: f2H, rot, color: '#4c7e9b', mat: mGlass, lit: 0.65, reserve: false });
        // Cream Victorian-modern corner piers & upper spandrel band
        for (const sx of [-1, 1]) {
          for (const sz of [-1, 1]) {
            const [px, py, pz] = pt(sx * (w * 0.5 - 1.2), f2Y, sz * (d * 0.5 - 1.0));
            kit.box({ x: px, y: py, z: pz, w: 1.2, d: 1.2, h: f2H, rot, color: '#f0ece2', reserve: false });
          }
        }
        for (let i = 1; i < nMul; i++) {
          const lx = (i / nMul - 0.5) * (w - 4.0);
          for (const sz of [-1, 1]) {
            const [mx, my, mz] = pt(lx, f2Y, sz * (d * 0.5 - 1.05));
            kit.box({ x: mx, y: my, z: mz, w: 0.14, d: 0.18, h: f2H, rot, color: '#2f3640', mat: mMetal, near: true, reserve: false });
          }
        }
        // Perimeter glass balustrades & stainless top handrail around 2nd-floor balcony
        for (const sz of [-1, 1]) {
          const [bx, by, bz] = pt(0, f2Y + 0.1, sz * (d * 0.5 + 2.45));
          kit.box({ x: bx, y: by, z: bz, w: w + 4.4, d: 0.10, h: 0.96, rot, color: '#7ea8c2', mat: mGlass, near: true, reserve: false });
          kit.box({ x: bx, y: by + 0.96, z: bz, w: w + 4.6, d: 0.16, h: 0.09, rot, color: '#d8dee4', mat: mMetal, near: true, reserve: false });
        }
        for (const sx of [-1, 1]) {
          const [bx, by, bz] = pt(sx * (w * 0.5 + 2.2), f2Y + 0.1, 0);
          kit.box({ x: bx, y: by, z: bz, w: 0.10, d: d + 4.8, h: 0.96, rot, color: '#7ea8c2', mat: mGlass, near: true, reserve: false });
        }
        // Upper verandah posts carrying the overhanging butterfly/skillion roof
        for (let i = 0; i < nCol; i++) {
          const lx = (i / (nCol - 1) - 0.5) * (w + 3.0);
          for (const sz of [-1, 1]) {
            const [cx, cy, cz] = pt(lx, f2Y, sz * (d * 0.5 + 2.1));
            kit.cylinder({ x: cx, y: cy, z: cz, r: 0.14, rTop: 0.14, h: f2H + 0.6, sides: 8, color: '#39404a', mat: mMetal, near: true, reserve: false });
          }
        }
        roofY = f2Y + f2H;
      }

      // 4. Sculpted Overhanging Melbourne Butterfly / Gable Zinc Roof + Exposed Timber Rafters + Club Flagpole
      if (roofKind === 'butterfly') {
        // Dramatic upturned twin butterfly-wing roof blades hovering over a glazed clerestory band
        const rw = w + 7.2, rd = d + 7.4;
        const wingA = [pt(-rw * 0.5, roofY + 0.2, 0), pt(rw * 0.5, roofY + 0.2, 0)];
        const wingFront = [pt(-rw * 0.5, roofY + 2.4, rd * 0.5), pt(rw * 0.5, roofY + 2.4, rd * 0.5)];
        const wingBack = [pt(-rw * 0.5, roofY + 1.8, -rd * 0.5), pt(rw * 0.5, roofY + 1.8, -rd * 0.5)];
        kit.ribbon({ a: wingA, b: wingFront, color: '#4c5662', under: '#c4955e', mat: mMetal });
        kit.ribbon({ a: wingBack, b: wingA, color: '#56606d', under: '#b68750', mat: mMetal });
        // Crisp white/accent eaves edge beams + exposed transverse underside rafters
        kit.beam({ from: wingFront[0], to: wingFront[1], thick: 0.34, color: '#f2f3f5', mat: mMetal });
        kit.beam({ from: wingBack[0], to: wingBack[1], thick: 0.30, color: '#f2f3f5', mat: mMetal });
        kit.beam({ from: pt(-rw * 0.5, roofY + 0.25, 0), to: pt(rw * 0.5, roofY + 0.25, 0), thick: 0.36, color: accent, mat: mMetal });
        const nRaf = hi ? 7 : 5;
        for (let i = 0; i < nRaf; i++) {
          const lx = (i / (nRaf - 1) - 0.5) * (rw - 1.2);
          kit.beam({ from: pt(lx, roofY + 0.05, 0), to: pt(lx, roofY + 2.22, rd * 0.48), thick: 0.20, color: '#39404a', mat: mMetal, near: true });
          kit.beam({ from: pt(lx, roofY + 0.05, 0), to: pt(lx, roofY + 1.62, -rd * 0.48), thick: 0.20, color: '#39404a', mat: mMetal, near: true });
        }
      } else {
        // Steep heritage lakeside gable roof with generous overhanging eaves & bold accent fascia
        kit.box({ x, y: baseY + roofY, z, w: w + 6.4, d: d + 6.6, h: 0.32, rot, color: accent, mat: mMetal, reserve: false });
        kit.roof({ x, y: baseY + roofY + 0.32, z, w: w + 6.8, d: d + 6.8, rot, kind: 'gable', rise: 3.8, color: '#49535e' });
      }

      // Lakeside yachting / club burgee flagpole at front corner of boardwalk deck
      const [fx, fy, fz] = pt(w * 0.5 + 2.4, deckH, d * 0.5 + 2.6);
      kit.cylinder({ x: fx, y: fy, z: fz, r: 0.14, rTop: 0.06, h: 12.5, sides: 8, color: '#eceef2', mat: mMetal, reserve: false });
      kit.beam({ from: [fx, fy + 9.2, fz], to: [fx + Math.cos(rot) * 2.0, fy + 9.2, fz - Math.sin(rot) * 2.0], thick: 0.08, color: '#d4dae0', mat: mMetal });
    }

    // Trackside Parkland Hospitality Pavilion (two-storey glazed VIP pavilion + cantilevered canopyRoof + sun-louvers)
    function buildTracksidePavilion(x, z, rot, { w = 16, d = 32, h = 9.2, accent = '#1c6d82' } = {}) {
      if (!dry(x, z, Math.hypot(w, d) * 0.55)) return;
      if (isLow) return; // Zero low-tier footprint so low stays strictly <= baseline!
      const mMetal = matOf(kit, 'metal');
      const mGlass = matOf(kit, 'glass');
      const b = kit.building({ x, z, w, d, h, rot, style: 'glass', color: '#6ea4c2', roof: 'none', reserve: true });
      reserveRect(x, z, w + 5, d + 5, rot);
      const { pt } = localFrame(x, b.y, z, rot);
      // Limestone parkland terrace plinth
      kit.box({ x, y: b.y - 1.2, z, w: b.w + 4.4, d: b.d + 4.4, h: 2.0, rot, color: '#8a8c90', topColor: '#c4b8a4', reserve: false });
      // Mid-level projecting wrap-around balcony slab + horizontal cedar sun-louver screen
      kit.box({ x, y: b.y + b.h * 0.5, z, w: b.w + 3.2, d: b.d + 3.2, h: 0.42, rot, color: '#f0eee8', mat: mMetal, bottom: true, reserve: false });
      for (const sz of [-1, 1]) {
        const [bx, by, bz] = pt(0, b.h * 0.5 + 0.42, sz * (b.d * 0.5 + 1.45));
        kit.box({ x: bx, y: by, z: bz, w: b.w + 3.0, d: 0.10, h: 0.95, rot, color: '#78a2bc', mat: mGlass, near: true, reserve: false });
      }
      for (const sx of [-1, 1]) {
        const [bx, by, bz] = pt(sx * (b.w * 0.5 + 1.45), b.h * 0.5 + 0.42, 0);
        kit.box({ x: bx, y: by, z: bz, w: 0.10, d: b.d + 3.0, h: 0.95, rot, color: '#78a2bc', mat: mGlass, near: true, reserve: false });
      }
      // Vertical architectural dark-bronze mullions & timber shading fins along facades
      const nFin = hi ? 8 : 5;
      for (let i = 0; i <= nFin; i++) {
        const lz = (i / nFin - 0.5) * (b.d - 1.4);
        for (const sx of [-1, 1]) {
          const [fx, fy, fz] = pt(sx * (b.w * 0.5 + 0.24), 0.8, lz);
          kit.box({ x: fx, y: fy, z: fz, w: 0.36, d: 0.16, h: b.h - 0.8, rot, color: i % 2 === 0 ? '#a87a4a' : '#39404a', mat: i % 2 === 0 ? 'solid' : mMetal, near: true, reserve: false });
        }
      }
      // Dramatic cantilevered rooftop hospitality terrace canopy with V-columns & glass balustrades
      // roof:'none' leaves the building open above. Seat the column shoes and
      // the glass guardrail on a real terrace, visible from the chase crane.
      const hw = b.w/2, hd = b.d/2;
      kit.quad({points:[pt(-hw,b.h,-hd),pt(-hw,b.h,hd),pt(hw,b.h,hd),pt(hw,b.h,-hd)],
        normal:[0,1,0],color:'#a69a87',mat:mMetal});
      canopyRoof(kit, {
        x, y: b.top, z, w: b.w, d: b.d, rot,
        clearH: 3.6, overW: 4.8, overD: 4.2,
        roofColor: '#f2f2ee', soffitColor: '#b5844e', accentColor: accent,
        colColor: '#3a414a', railing: true, vColumns: true,
      });
    }

    // 1. Signature Melbourne CBD & Southbank skyline wall (north & northeast across the lake, framed from s=1400)
    const heroCBD = [
      { x: -135, z: -1155, w: 34, d: 30, h: 224, rot: 0.14, style: 'glass', color: '#6e9ec2', podiumH: 14, crown: true, crownKind: 'eureka',  spire: 34, goldBand: true, accentColor: '#d8be7c' },
      { x:   58, z: -1205, w: 36, d: 32, h: 210, rot: -0.10, style: 'glass', color: '#78acc8', podiumH: 14, crown: true, crownKind: 'diagrid', spire: 22, goldBand: true, accentColor: '#d4c094' },
      { x: -305, z: -1105, w: 32, d: 28, h: 178, rot: 0.18, style: 'glass', color: '#8ab4cc', podiumH: 12, crown: true, crownKind: 'sloped',  spire: 26 },
      { x:  225, z: -1140, w: 34, d: 28, h: 186, rot: -0.15, style: 'glass', color: '#6aaab0', podiumH: 12, crown: true, crownKind: 'stepped', spire: 18 },
      { x:  -38, z: -1095, w: 30, d: 28, h: 164, rot: 0.08, style: 'hotel', color: '#e2e6ea', podiumH: 12, crown: true, crownKind: 'diagrid', spire: 14 },
      { x: -220, z: -1235, w: 36, d: 30, h: 196, rot: 0.12, style: 'glass', color: '#6486a4', podiumH: 12, crown: true, crownKind: 'sloped',  spire: 28 },
      { x:  142, z: -1275, w: 34, d: 30, h: 192, rot: -0.06, style: 'glass', color: '#9ab4c8', podiumH: 12, crown: true, crownKind: 'stepped', spire: 20 },
      { x: -415, z: -1165, w: 30, d: 26, h: 152, rot: 0.22, style: 'glass', color: '#7ea8c4', podiumH: 10, crown: true, crownKind: 'sloped',  spire: 14 },
      { x: -355, z: -1245, w: 34, d: 30, h: 198, rot: 0.20, style: 'glass', color: '#6ea2c4', podiumH: 12, crown: true, crownKind: 'eureka',  spire: 28, goldBand: true, accentColor: '#d4be84' },
      { x: -255, z: -1310, w: 36, d: 30, h: 214, rot: 0.14, style: 'glass', color: '#86b2cc', podiumH: 14, crown: true, crownKind: 'diagrid', spire: 24 },
      { x: -395, z: -1065, w: 28, d: 24, h: 126, rot: 0.24, style: 'hotel', color: '#e4e2dc', podiumH: 10, crown: true, crownKind: 'stepped' },
      { x:  360, z: -1185, w: 32, d: 28, h: 158, rot: -0.18, style: 'glass', color: '#74a8b8', podiumH: 10, crown: true, crownKind: 'sloped',  spire: 16 },
      { x:  -95, z: -1310, w: 36, d: 32, h: 184, rot: 0.05, style: 'glass', color: '#b4c2ce', podiumH: 12, crown: true, crownKind: 'stepped', spire: 24 },
      { x:  475, z: -1120, w: 28, d: 26, h: 136, rot: -0.22, style: 'hotel', color: '#dce2e8', podiumH: 10, crown: true, crownKind: 'diagrid' },
      { x: -535, z: -1090, w: 28, d: 24, h: 128, rot: 0.25, style: 'glass', color: '#86b2cc', podiumH: 10, crown: true, crownKind: 'sloped' },
    ];
    for (let i = 0; i < heroCBD.length; i++) {
      if (!med && i > 7) break;
      addTower(heroCBD[i].x, heroCBD[i].z, heroCBD[i].w, heroCBD[i].d, heroCBD[i].h, heroCBD[i].rot, heroCBD[i]);
    }

    // 2. Queens Road / St Kilda Road mid-rise glass & hotel boulevard framing northern & eastern park rim
    const queensRd = [
      { x: -440, z: -960, w: 26, d: 20, h: 74,  rot: 0.35, style: 'glass', color: '#8ab6d0', ck: 'sloped' },
      { x: -335, z: -985, w: 28, d: 22, h: 92,  rot: 0.24, style: 'hotel', color: '#e6e4de', ck: 'diagrid' },
      { x: -230, z: -990, w: 26, d: 22, h: 108, rot: 0.16, style: 'glass', color: '#72a8bc', ck: 'sloped' },
      { x: -115, z: -995, w: 28, d: 22, h: 96,  rot: 0.10, style: 'glass', color: '#a8bac8', ck: 'stepped' },
      { x:    8, z: -1005, w: 26, d: 22, h: 112, rot: 0.04, style: 'hotel', color: '#dde3e8', ck: 'diagrid' },
      { x:  125, z: -1000, w: 28, d: 22, h: 102, rot: -0.06, style: 'glass', color: '#7eaed0', ck: 'sloped' },
      { x:  245, z: -985, w: 26, d: 20, h: 88,  rot: -0.14, style: 'glass', color: '#c0ae8c', ck: 'stepped' },
      { x:  360, z: -960, w: 26, d: 20, h: 78,  rot: -0.22, style: 'hotel', color: '#e4ded2', ck: 'stepped' },
      { x:  795, z: -720, w: 26, d: 22, h: 86,  rot: -0.18, style: 'glass', color: '#7caed0', ck: 'sloped' },
      { x:  830, z: -560, w: 28, d: 22, h: 98,  rot: -0.12, style: 'hotel', color: '#e4e2dc', ck: 'diagrid' },
      { x:  855, z: -380, w: 26, d: 22, h: 92,  rot: -0.06, style: 'glass', color: '#6eaab2', ck: 'stepped' },
      { x:  865, z: -190, w: 28, d: 22, h: 82,  rot: 0.02,  style: 'glass', color: '#9ab6c8', ck: 'sloped' },
      { x:  850, z:   20, w: 26, d: 20, h: 76,  rot: 0.08,  style: 'hotel', color: '#dfe4e8', ck: 'stepped' },
      { x:  820, z:  220, w: 26, d: 20, h: 68,  rot: 0.14,  style: 'glass', color: '#86b2ca', ck: 'stepped' },
    ];
    for (let i = 0; i < queensRd.length; i++) {
      if (!med && (i % 2 === 1)) continue;
      const b = queensRd[i];
      addTower(b.x, b.z, b.w, b.d, b.h, b.rot, { style: b.style, color: b.color, podiumH: 9, crown: b.h >= 84, crownKind: b.ck });
    }

    // 3. Melbourne Sports & Aquatic Pavilion (soaring wave-ribbed steel aquatic hall, Close-Up target [-465, 395])
    const aqX = -465, aqZ = 395, aqRot = 0.36;
    if (dry(aqX, aqZ, 48)) {
      const mMetal = matOf(kit, 'metal');
      const y0 = groundRange(aqX, aqZ, 94, 48, aqRot).lo;
      const { pt } = localFrame(aqX, y0, aqZ, aqRot);
      // Bluestone & limestone landscaped plinth + glazed curtain-wall hall
      kit.box({ x: aqX, z: aqZ, y: y0 - 2, w: 96, d: 48, h: 5.8, rot: aqRot, color: '#d8d3c6', topColor: '#b9b4a8', reserve: true });
      gallery(kit,{ x:aqX, y:y0, z:aqZ, rot:aqRot, w:96, d:48, h:3.8, bays:[17,8],
        gap:.87, bottom:.62, top:.45, entrance:true, glass:['#3a6476','#38576c'],
        frame:'#bbc5c7', returnColor:'#24566a', lit:.67 });
      reserveRect(aqX, aqZ, 98, 56, aqRot);
      kit.building({ x: aqX, z: aqZ, y: y0 + 3.6, w: 88, d: 40, h: 13.0, rot: aqRot, style: 'glass', color: '#6ea8c8', roof: 'none', reserve: false });
      // Sculptural parabolic ribbed white-steel arched roof canopy
      const sn = Math.sin(aqRot), cs = Math.cos(aqRot);
      const nRibs = hi ? 9 : med ? 7 : 3;
      const archRise = med ? 13.8 : 11.5;
      for (let i = 0; i < nRibs; i++) {
        const u = (i / (nRibs - 1) - 0.5) * 86;
        const rx = aqX + u * cs, rz = aqZ - u * sn;
        kit.arch({
          x: rx, z: rz, y: y0 + 15.8, span: 46, rise: archRise,
          thick: 1.45, depth: 1.65, rot: aqRot + Math.PI / 2,
          color: '#eef1f4', mat: mMetal, segs: hi ? 16 : 8,
        });
      }
      // Curved brushed-zinc roof shell with warm spotted-gum timber acoustic soffit
      const roofA = [], roofB = [];
      const segs = hi ? 14 : 8;
      for (let i = 0; i <= segs; i++) {
        const a = Math.PI * i / segs;
        const ld = Math.cos(a) * 22.8, ly = y0 + 16.0 + Math.sin(a) * (archRise - 0.8);
        roofA.push([aqX - 44 * cs + ld * sn, ly, aqZ + 44 * sn + ld * cs]);
        roofB.push([aqX + 44 * cs + ld * sn, ly, aqZ - 44 * sn + ld * cs]);
      }
      kit.ribbon({ a: roofA, b: roofB, color: '#e2e7ec', under: '#b68a58', mat: mMetal });

      if (med) {
        // Longitudinal ridge & mid-span structural steel purlins + turquoise aquatic fascia accent
        for (const aFrac of [0.25, 0.5, 0.75]) {
          const a = Math.PI * aFrac;
          const ld = Math.cos(a) * 23.0, ly = 16.3 + Math.sin(a) * (archRise - 0.5);
          kit.beam({ from: pt(-44, ly, ld), to: pt(44, ly, ld), thick: aFrac === 0.5 ? 0.55 : 0.34, color: aFrac === 0.5 ? '#1b7a8c' : '#cfd6de', mat: mMetal });
        }
        // Glazed vertical curtain-wall mullions & cantilevered entry canopy portico facing the circuit
        for (let i = 0; i <= (hi ? 14 : 8); i++) {
          const lx = (i / (hi ? 14 : 8) - 0.5) * 84;
          for (const sz of [-1, 1]) {
            const [mx, my, mz] = pt(lx, 3.8, sz * 20.1);
            kit.box({ x: mx, y: my, z: mz, w: 0.24, d: 0.28, h: 12.6, rot: aqRot, color: '#333b45', mat: mMetal, near: true, reserve: false });
          }
        }
        // Cantilevered forward entry portico with V-columns & skylight glass canopy
        const [ex, ey, ez] = pt(0, 3.8, 23.8);
        canopyRoof(kit, {
          x: ex, y: ey, z: ez, w: 32, d: 7.5, rot: aqRot,
          clearH: 5.2, overW: 3.4, overD: 2.8,
          roofColor: '#eef0f2', soffitColor: '#b88a56', accentColor: '#1b7a8c',
          colColor: '#3a414a', railing: false, vColumns: true,
        });
        fanlights(kit,{ pt:localFrame(aqX,y0+16,aqZ,aqRot).pt, halfWidth:44,
          span:45.6, rise:archRise-.8, segments:segs });
      }
    }

    // 4. South Melbourne, St Kilda West & Western Queens Rd skyline (framed from s=4520 & Close-Up)
    const southMelb = [
      { x:  -12, z: 812, w: 28, d: 22, h: 88,  rot: 0.24, style: 'glass', color: '#78acc8', spire: 12, ck: 'sloped' },
      { x: -165, z: 815, w: 32, d: 24, h: 118, rot: 0.28, style: 'glass', color: '#689ec0', spire: 18, goldBand: true, accentColor: '#d4be82', ck: 'eureka' },
      { x: -118, z: 845, w: 30, d: 24, h: 102, rot: 0.26, style: 'hotel', color: '#e6e2da', spire: 12, ck: 'diagrid' },
      { x: -245, z: 845, w: 32, d: 26, h: 126, rot: 0.30, style: 'glass', color: '#8ab4cc', spire: 16, ck: 'stepped' },
      { x: -865, z: -485, w: 38, d: 32, h: 196, rot: 0.24, style: 'glass', color: '#6e9ec2', spire: 24, goldBand: true, accentColor: '#d8be7c', ck: 'eureka' },
      { x: -805, z: -635, w: 40, d: 34, h: 214, rot: 0.22, style: 'glass', color: '#78acc8', spire: 28, ck: 'diagrid' },
      { x: -740, z: -785, w: 36, d: 30, h: 188, rot: 0.20, style: 'hotel', color: '#e2e6ea', spire: 20, ck: 'sloped' },
      { x: -335, z: 535, w: 30, d: 24, h: 118, rot: 0.34, style: 'glass', color: '#76acc8', spire: 16, ck: 'sloped' },
      { x: -390, z: 665, w: 32, d: 26, h: 138, rot: 0.36, style: 'glass', color: '#689ec0', spire: 22, goldBand: true, accentColor: '#d4be82', ck: 'eureka' },
      { x: -455, z: 815, w: 30, d: 24, h: 126, rot: 0.38, style: 'hotel', color: '#e6e2da', spire: 14, ck: 'diagrid' },
      { x: -425, z: 465, w: 32, d: 26, h: 148, rot: 0.34, style: 'glass', color: '#8ab4cc', spire: 20, ck: 'stepped' },
      { x: -540, z: 605, w: 34, d: 28, h: 162, rot: 0.36, style: 'glass', color: '#70a8bc', spire: 26, goldBand: true, accentColor: '#d8c28a', ck: 'diagrid' },
      { x: -640, z: 635, w: 32, d: 26, h: 144, rot: 0.38, style: 'hotel', color: '#dfe4e8', spire: 16, ck: 'sloped' },
      { x: -565, z: 470, w: 30, d: 24, h: 132, rot: 0.36, style: 'glass', color: '#9eb6ca', spire: 18, ck: 'stepped' },
      { x: -715, z: 785, w: 32, d: 26, h: 136, rot: 0.40, style: 'glass', color: '#7ea8c4', spire: 14, ck: 'sloped' },
      { x: -315, z: 455, w: 26, d: 22, h: 92,  rot: 0.32, style: 'hotel', color: '#e8e0d2', ck: 'stepped' },
      { x: -520, z: 310, w: 28, d: 22, h: 108, rot: 0.32, style: 'glass', color: '#84b4d0', ck: 'diagrid' },
      { x: -690, z: 325, w: 28, d: 22, h: 98,  rot: 0.36, style: 'glass', color: '#84b4d0', ck: 'sloped' },
      { x: -755, z: 220, w: 30, d: 24, h: 124, rot: 0.30, style: 'glass', color: '#6ea8c2', spire: 14, ck: 'diagrid' },
      { x: -820, z: 385, w: 28, d: 22, h: 112, rot: 0.38, style: 'hotel', color: '#e6e2da', ck: 'stepped' },
      { x: -865, z: 265, w: 32, d: 26, h: 138, rot: 0.28, style: 'glass', color: '#9eb6ca', goldBand: true, accentColor: '#cbb68e', ck: 'eureka' },
    ];
    for (let i = 0; i < southMelb.length; i++) {
      if (!med && (i % 2 === 1)) continue;
      const b = southMelb[i];
      addTower(b.x, b.z, b.w, b.d, b.h, b.rot, {
        style: b.style, color: b.color, podiumH: 8, crown: b.h >= 82, crownKind: b.ck || 'stepped',
        spire: b.spire || 0, goldBand: !!b.goldBand, accentColor: b.accentColor,
      });
    }

    // 5. Heritage South Melbourne / Middle Park Victorian Terraces (with parapet cornices & chimneys on med/high)
    const terraces = [
      [-515, 515, 22, 14, 14, 0.38, 'stucco', 0],
      [-565, 560, 24, 14, 17, 0.40, 'stone',  1],
      [-455, 575, 20, 14, 13, 0.36, 'stucco', 2],
      [-615, 390, 22, 14, 16, 0.35, 'stone',  0],
      [-645, 210, 24, 15, 18, 0.28, 'stucco', 3],
      [-355, 625, 22, 14, 14, 0.32, 'stucco', 1],
    ];
    for (let i = 0; i < terraces.length; i++) {
      if (!med && i >= 3) break;
      const [x, z, w, d, h, rot, st, ci] = terraces[i];
      if (!dry(x, z, 18)) continue;
      const col = st === 'stone' ? STONE_PAL[ci % STONE_PAL.length] : STUCCO_PAL[ci % STUCCO_PAL.length];
      const b = kit.building({ x, z, w, d, h, rot, style: st, color: col, roof: 'hip', roofColor: st === 'stone' ? '#58606a' : '#a85638' });
      reserveRect(x, z, w + 2, d + 2, rot);
      if (med) {
        kit.box({ x, y: b.top - 0.15, z, w: b.w + 0.9, d: b.d + 0.9, h: 0.55, rot, color: '#ede7db', reserve: false });
        kit.box({ x, y: b.y + b.h * 0.48, z, w: b.w + 2.0, d: b.d + 2.0, h: 0.26, rot, color: '#e6e0d4', bottom: true, reserve: false });
      }
    }

    // 6. Trackside Lakeside Rowing & Sailing Clubhouses + Parkland Pavilions (hero trackside presence in s=-75, s=1400, s=4520, TV & Heli!)
    // Upgraded shore rowing clubhouses
    buildLakesideClubhouse(165, -310, -0.45, { w: 28, d: 15, twoStorey: true, roofKind: 'butterfly', accent: '#1a687e' });
    buildLakesideClubhouse(-165, 225, 0.42,  { w: 28, d: 15, twoStorey: true, roofKind: 'gable',     accent: '#b84232' });

    if (med) {
      // Verified DRY trackside clubhouses & hospitality pavilions framing every key chase/TV/heli sector!
      // A. Lakeside Drive Chicane approach (s=1480..1560 Left bank — dead ahead in Chase s=1400 & Heli s=1400!)
      const p1480 = ctx.behindWall(1480, 'L', 38);
      buildLakesideClubhouse(p1480.x, p1480.z, p1480.h + Math.PI / 2, { w: 30, d: 15, twoStorey: true, roofKind: 'butterfly', accent: '#1b6d82' });
      const p1560 = ctx.behindWall(1560, 'L', 42);
      buildTracksidePavilion(p1560.x, p1560.z, p1560.h, { w: 15, d: 28, h: 8.8, accent: '#24728a' });

      // B. Final Sector St Kilda Foreshore Yacht Club & Parkland Pavilion (s=4580..4740 Left — in Close-Up, Chase s=4520 & TV s=4520!)
      const p4580 = ctx.behindWall(4580, 'L', 20);
      buildLakesideClubhouse(p4580.x, p4580.z, p4580.h + Math.PI / 2, { w: 28, d: 14, twoStorey: true, roofKind: 'butterfly', accent: '#b84634' });
      const p4740 = ctx.behindWall(4740, 'L', 36);
      buildTracksidePavilion(p4740.x, p4740.z, p4740.h, { w: 16, d: 30, h: 9.2, accent: '#1d697e' });
      // Western dry shoreline boathouse framing the foreground toward MSAC in Close-Up (offset clear of MSAC arches!)
      buildLakesideClubhouse(-335, 535, 0.36, { w: 26, d: 14, twoStorey: true, roofKind: 'gable', accent: '#1d6b80' });

      // C. Pit Exit Albert Park Race Control Tower & Turn 1 Parkland Hospitality Pavilions (dead ahead in Chase s=-75!)
      const pitSide = path.pit && path.pit.sign > 0 ? 'L' : 'R';
      const ct = ctx.behindWall(132, pitSide, 28);
      if (dry(ct.x, ct.z, 12)) {
        controlTower(kit, {
          x: ct.x, z: ct.z, rot: ct.h,
          w: 11, d: 13, h: 17.5,
          style: 'hotel',
          wallColor: '#eef0f2',
          glassColor: '#487998',
          roofColor: '#36414c',
          accentColor: '#1d7288',
          mastH: 10.5,
        });
        reserveRect(ct.x, ct.z, 13, 15, ct.h);
      }
      const p210 = ctx.behindWall(210, pitSide, 36);
      buildTracksidePavilion(p210.x, p210.z, p210.h, { w: 16, d: 32, h: 9.2, accent: '#c04432' });
      const p165L = ctx.behindWall(165, pitSide === 'R' ? 'L' : 'R', 38);
      buildLakesideClubhouse(p165L.x, p165L.z, p165L.h + Math.PI / 2, { w: 26, d: 14, twoStorey: true, roofKind: 'butterfly', accent: '#1c6d82' });
    }
  },
};
