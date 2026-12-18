// Montreal Island Circuit: St Lawrence riverfront downtown skyline, stepped modular cubic
// riverfront residences, open-air 3D triangulated steel geodesic Biosphere lattice on Ile Sainte-Helene,
// sculpted Island Casino pavilion, Olympic Rowing Basin finish tower & boathouse, and paddock hospitality blocks.
import {
  canopyRoof,
  localFrame,
  matOf,
  roofPlant,
  towerCrown,
} from '../landmark-kit.js';
import { gallery } from '../landmark-facades.js';

export default {
  id: 'montreal',
  build(ctx) {
    const { kit, scn, path, quality, clearOfTrack, behindWall, groundY } = ctx;
    const hi = quality === 'high', med = quality !== 'low';
    if (med) kit.setChunk(2400, 640);

    const mMat = matOf(kit, 'metal');
    const gMat = matOf(kit, 'glass');
    const wy = scn.waterY;
    const quayY = wy + 3.2;

    // Helper: stepped downtown tower standing on a raised riverfront embankment (never floats over water)
    function addRiverTower(x, z, w, d, h, rot, { style = 'glass', color, podiumH = 11, spire = 0, copperCap = false, cruciform = false } = {}) {
      const y0 = quayY;
      // Granite/stone podium base anchored into quay
      kit.box({ x, z, y: y0 - 1.5, w: w + 4, d: d + 4, h: podiumH + 1.5, rot, color: '#cbc4b8', topColor: '#9a968e', reserve: false });
      if (med) {
        kit.box({ x, z, y: y0 + podiumH - 0.35, w: w + 4.8, d: d + 4.8, h: 0.65, rot, color: '#b8b2a6', mat: mMat, reserve: false });
      }
      if (cruciform) {
        // Iconic four-wing cruciform limestone-and-glass Montreal tower
        kit.building({ x, z, y: y0 + podiumH - 0.5, w: w * 1.25, d: d * 0.48, h: h - podiumH, rot, style, color, roof: 'flat', roofColor: '#8c9298', reserve: false });
        kit.building({ x, z, y: y0 + podiumH - 0.5, w: w * 0.48, d: d * 1.25, h: h - podiumH, rot, style, color, roof: 'flat', roofColor: '#8c9298', reserve: false });
        if (med) {
          towerCrown(kit, {
            x, y: y0 + h, z, w: w * 0.54, d: d * 0.54, rot,
            crownH: 6.5, color: '#b4bac0', glassColor: '#56748a', spireH: 14, lit: 0.55,
          });
        } else {
          kit.box({ x, z, y: y0 + h, w: w * 0.44, d: d * 0.44, h: 6, rot, color: '#a4aab0', mat: mMat, reserve: false });
        }
        return;
      }
      const b = kit.building({ x, z, y: y0 + podiumH - 0.5, w, d, h: h - podiumH, rot, style, color, roof: 'flat', roofColor: '#8a9098', reserve: false });
      let top = b.top;
      if (copperCap) {
        // Distinctive Montreal patinated green-copper gable crown + dormer ribs + tall mast
        kit.roof({ x, z, y: top, w: w + 1.2, d: d + 1.2, rot, kind: 'gable', rise: 22, color: '#5c8c7c', over: 0.4 });
        if (med) {
          kit.box({ x, z, y: top - 0.3, w: w + 2.0, d: d + 2.0, h: 1.2, rot, color: '#c4bfb4', mat: mMat, reserve: false });
        }
        top += 22;
        if (spire > 0) {
          kit.cylinder({ x, z, y: top + 0.5, r: 0.9, rTop: 0.14, h: spire, sides: med ? 8 : 6, color: '#cfd6de', mat: mMat, reserve: false });
        }
      } else if (h >= 82) {
        const cw = Math.max(12, w * 0.7), cd = Math.max(12, d * 0.7), ch = Math.max(12, h * 0.16);
        const cb = kit.building({ x, z, y: top - 0.4, w: cw, d: cd, h: ch, rot, style, color, roof: 'flat', roofColor: '#828890', reserve: false });
        top = cb.top;
        if (med) {
          towerCrown(kit, {
            x, y: top, z, w: cw, d: cd, rot,
            crownH: Math.max(4.5, h * 0.04),
            finH: hi && h >= 150 ? (b.top - (y0 + podiumH)) : 0,
            baseY: y0 + podiumH,
            color: '#c2c8ce',
            glassColor: '#567892',
            spireH: spire,
            lit: 0.55,
          });
        } else {
          kit.box({ x, z, y: top, w: cw * 0.56, d: cd * 0.56, h: 4.5, rot, color: '#9ea4ac', reserve: false });
          if (spire > 0) {
            kit.beam({ from: [x, top + 1, z], to: [x, top + 1 + spire, z], thick: 1.0, color: '#cfd6de', mat: mMat });
          }
        }
      } else if (spire > 0) {
        kit.beam({ from: [x, top + 1, z], to: [x, top + 1 + spire, z], thick: 1.0, color: '#cfd6de', mat: mMat });
      }
    }

    // 1. West Riverbank Quay & Seawall (Old Port / Downtown Montreal shore across St Lawrence)
    kit.box({ x: -780, z: 320, y: wy - 6.0, w: 580, d: 2450, h: 9.2, rot: -0.06, color: '#9a958c', topColor: '#6c7c5e', reserve: false });
    kit.box({ x: -494, z: 320, y: wy - 2.0, w: 14, d: 2420, h: 5.8, rot: -0.06, color: '#b4afa4', topColor: '#c8c3b8', reserve: false });

    // 2. Stepped Modular Cubic Riverfront Residences on a projecting quay peninsula (Turn 1/2 s=280 sightline!)
    const habX = -430, habZ = 1045, habRot = -0.32;
    kit.box({ x: habX, z: habZ, y: wy - 6.0, w: 120, d: 185, h: 9.2, rot: habRot, color: '#a8a298', topColor: '#768466', reserve: false });
    const cubeTiers = [
      { ox: -16, oz: -44, y: 0, w: 22, d: 28, h: 16 },
      { ox: 10, oz: -30, y: 12, w: 20, d: 26, h: 16 },
      { ox: -6, oz: -10, y: 24, w: 22, d: 24, h: 16 },
      { ox: 14, oz: 8, y: 0, w: 24, d: 30, h: 20 },
      { ox: -8, oz: 20, y: 18, w: 20, d: 24, h: 18 },
      { ox: 6, oz: 38, y: 0, w: 24, d: 28, h: 16 },
      { ox: -12, oz: 48, y: 14, w: 20, d: 22, h: 18 },
      { ox: 2, oz: 12, y: 34, w: 18, d: 20, h: 14 },
    ];
    const snH = Math.sin(habRot), csH = Math.cos(habRot);
    for (let i = 0; i < cubeTiers.length; i++) {
      if (!med && i >= 5) break;
      const c = cubeTiers[i];
      const cx = habX + c.ox * csH + c.oz * snH;
      const cz = habZ - c.ox * snH + c.oz * csH;
      const crot = habRot + (i % 2 ? 0.14 : -0.10);
      kit.building({ x: cx, z: cz, y: quayY + c.y, w: c.w, d: c.d, h: c.h, rot: crot, style: 'hotel', color: '#dcd5c8', roof: 'flat', roofColor: '#b8b2a6', reserve: false });
      if (med) {
        // Cantilevered brutalist concrete terrace brow & parapet balustrade on each stepped module
        kit.box({ x: cx, z: cz, y: quayY + c.y + c.h - 0.2, w: c.w + 2.4, d: c.d + 2.4, h: 0.95, rot: crot, color: '#d0c8ba', reserve: false });
        kit.box({ x: cx, z: cz, y: quayY + c.y + c.h + 0.75, w: c.w + 2.0, d: c.d + 2.0, h: 1.0, rot: crot, color: '#b4aca0', reserve: false });
      }
    }
    if (med) {
      // Vertical concrete elevator/stair cores anchoring the stacked residence clusters
      for (const [ox, oz, ch] of [[-4, -22, 42], [2, 16, 52], [-4, 42, 34]]) {
        const cx = habX + ox * csH + oz * snH;
        const cz = habZ - ox * snH + oz * csH;
        kit.box({ x: cx, z: cz, y: quayY, w: 6.5, d: 6.5, h: ch, rot: habRot, color: '#c4bdb0', reserve: false });
      }
    }

    // 3. Old Port Historic Limestone, Brick & Mid-Rise Griffintown Fabric
    const oldPort = [
      [-545, 880, 54, 24, 38, -0.06, 'stone', '#c4bbb0'],
      [-555, 995, 50, 24, 44, -0.06, 'stone', '#a6725e'],
      [-565, 1140, 56, 26, 48, -0.08, 'stone', '#cec6b8'],
      [-575, 1255, 52, 24, 42, -0.08, 'stone', '#b88a72'],
      [-540, 710, 52, 24, 46, -0.05, 'stone', '#c8c0b4'],
      [-535, 540, 48, 22, 36, -0.05, 'stone', '#a8745e'],
      [-615, 810, 46, 30, 74, -0.05, 'hotel', '#d8d2c6'],
      [-625, 905, 48, 30, 86, -0.06, 'glass', '#7c9eb6'],
      [-630, 1005, 46, 30, 94, -0.06, 'hotel', '#e0dad0'],
      [-635, 1085, 48, 30, 82, -0.08, 'stone', '#c8c0b2'],
      [-645, 1175, 50, 30, 98, -0.08, 'glass', '#6e94b0'],
      [-655, 1280, 46, 28, 78, -0.10, 'hotel', '#d6d2c8'],
      [-710, 900, 44, 28, 108, -0.05, 'glass', '#88a8bc'],
      [-705, 1075, 46, 28, 114, -0.07, 'hotel', '#dcd6cc'],
      [-725, 1165, 44, 28, 102, -0.08, 'glass', '#6c90aa'],
      [-695, 675, 44, 28, 84, -0.04, 'hotel', '#d8d4ca'],
    ];
    for (let i = 0; i < oldPort.length; i++) {
      if (!med && (i % 2 === 1)) continue;
      const [x, z, w, d, h, rot, st, col] = oldPort[i];
      kit.building({ x, z, y: quayY, w, d, h, rot, style: st, color: col, roof: h > 55 ? 'flat' : 'hip', roofColor: h > 55 ? '#8a9096' : '#66747a', reserve: false });
    }

    // 4. Downtown Montreal Skyline Towers
    const downtown = [
      { x: -660, z: 1120, w: 38, d: 32, h: 184, rot: -0.08, style: 'glass', color: '#6e96b6', spire: 22 },
      { x: -735, z: 1035, w: 40, d: 34, h: 212, rot: -0.06, style: 'glass', color: '#7ea2bc', copperCap: true, spire: 28 },
      { x: -690, z: 1215, w: 36, d: 30, h: 154, rot: -0.10, style: 'hotel', color: '#d8d4cc' },
      { x: -795, z: 1165, w: 40, d: 34, h: 194, rot: -0.06, style: 'glass', color: '#58728c', spire: 26 },
      { x: -840, z: 965, w: 42, d: 36, h: 198, rot: -0.05, style: 'glass', color: '#9eb0be', cruciform: true },
      { x: -645, z: 945, w: 34, d: 28, h: 136, rot: -0.06, style: 'hotel', color: '#e0dad0' },
      { x: -745, z: 845, w: 38, d: 32, h: 172, rot: -0.04, style: 'glass', color: '#729eb0', spire: 16 },
      { x: -670, z: 760, w: 34, d: 28, h: 132, rot: -0.04, style: 'stone', color: '#ccc4b6' },
      { x: -815, z: 720, w: 38, d: 32, h: 164, rot: -0.05, style: 'glass', color: '#8aa4b8' },
      { x: -735, z: 1320, w: 36, d: 30, h: 146, rot: -0.12, style: 'glass', color: '#88acc2' },
      { x: -885, z: 1265, w: 38, d: 32, h: 156, rot: -0.10, style: 'hotel', color: '#cfd4d8' },
      { x: -495, z: 720, w: 34, d: 28, h: 148, rot: -0.06, style: 'glass', color: '#789eb8', spire: 18 },
      { x: -435, z: 610, w: 32, d: 28, h: 132, rot: -0.06, style: 'hotel', color: '#ded8ce' },
      { x: -665, z: 520, w: 34, d: 28, h: 156, rot: -0.04, style: 'glass', color: '#7c9eb8' },
      { x: -775, z: 410, w: 36, d: 30, h: 174, rot: -0.04, style: 'glass', color: '#6488a2', spire: 18 },
      { x: -680, z: 240, w: 32, d: 26, h: 138, rot: -0.04, style: 'hotel', color: '#ded8ce' },
      { x: -790, z: 110, w: 34, d: 28, h: 158, rot: -0.04, style: 'glass', color: '#8aaec4' },
    ];
    for (let i = 0; i < downtown.length; i++) {
      if (!med && i > 10) break;
      const t = downtown[i];
      addRiverTower(t.x, t.z, t.w, t.d, t.h, t.rot, t);
    }

    // Projecting Old Montreal pier terrace
    kit.box({ x: -465, z: 665, y: wy - 6.0, w: 120, d: 210, h: 9.2, rot: -0.06, color: '#9c968c', topColor: '#6c7c5e', reserve: false });

    // -------------------------------------------------------------------------
    // 5. GEODESIC BIOSPHERE LATTICE ON ILE SAINTE-HELENE ((-360, 505))
    //    Rebuilt from a bald smooth dome on a square green box into a sculpted
    //    circular limestone parkland bluff topped by a TRUE 3D open-air triangulated
    //    steel geodesic space-frame 3/4 sphere housing stepped interior museum
    //    exhibition terraces & skybridges!
    // -------------------------------------------------------------------------
    const bioX = -360, bioZ = 505;
    const bioBaseY = wy + 18.0;
    if (med) {
      // Sculpted tiered parkland & limestone circular island bluff (no raw square box!)
      const bSides = hi ? 28 : 20;
      kit.cylinder({ x: bioX, z: bioZ, y: wy - 5.5, r: 82, rTop: 72, h: 15.0, sides: bSides, color: '#7b876a', capColor: '#697a58', lit: 0.45, reserve: false });
      kit.cylinder({ x: bioX, z: bioZ, y: wy + 9.5, r: 68, rTop: 60, h: 8.5, sides: bSides, color: '#b4afa4', capColor: '#cec8bc', lit: 0.55, reserve: false });
      kit.cylinder({ x: bioX, z: bioZ, y: bioBaseY, r: 54, rTop: 52, h: 1.4, sides: bSides, color: '#d4cec2', capColor: '#ddd8cc', lit: 0.60, reserve: false });

      // True 3D open-air triangulated steel geodesic space-frame 3/4 sphere!
      // Center sits at y = bioBaseY + 33, radius R = 50 -> extends from phi=0.06*PI (crown)
      // down to phi=0.73*PI (undercut below equator, resting cleanly on base anchor tripods!)
      const R = 50;
      const cy = bioBaseY + 34.5;
      const nRings = hi ? 7 : 5;
      const nSegs = hi ? 20 : 14;
      const phiMin = 0.08 * Math.PI;
      const phiMax = 0.72 * Math.PI;
      const strutCol = '#8a96a4';
      const innerCol = '#5c6874';
      const strutTh = hi ? 0.88 : 1.05;

      // Compute staggered geodesic latitude rings (half-step offset per ring -> equilateral-like triangulation!)
      const ringPts = [];
      for (let r = 0; r <= nRings; r++) {
        const phi = phiMin + (r / nRings) * (phiMax - phiMin);
        const rr = Math.sin(phi) * R;
        const ry = cy + Math.cos(phi) * R;
        const halfShift = (r % 2) * (Math.PI / nSegs);
        const pts = [];
        for (let i = 0; i < nSegs; i++) {
          const th = (i / nSegs) * Math.PI * 2 + halfShift;
          pts.push([bioX + Math.cos(th) * rr, ry, bioZ + Math.sin(th) * rr]);
        }
        ringPts.push(pts);
      }

      // Emit triangulated 3D metallic geodesic lattice struts (horizontal rings + twin diagonals per bay!)
      for (let r = 0; r <= nRings; r++) {
        const pts = ringPts[r];
        for (let i = 0; i < nSegs; i++) {
          const p0 = pts[i], p1 = pts[(i + 1) % nSegs];
          // Horizontal latitude ring chord
          kit.beam({ from: p0, to: p1, thick: strutTh, color: strutCol, mat: mMat, lit: 0.68 });
          if (r < nRings) {
            const next = ringPts[r + 1];
            const jLeft = r % 2 === 0 ? i : (i + nSegs - 1) % nSegs;
            const jRight = (jLeft + 1) % nSegs;
            // Left and right triangulated diagonal struts linking ring r to ring r+1
            kit.beam({ from: p0, to: next[jLeft], thick: strutTh * 0.92, color: strutCol, mat: mMat, lit: 0.65 });
            kit.beam({ from: p0, to: next[jRight], thick: strutTh * 0.92, color: innerCol, mat: mMat, lit: 0.62 });
          }
        }
      }

      // Crown star cap struts closing the zenith oculus ring
      const crownY = cy + R * 1.005;
      const topRing = ringPts[0];
      for (let i = 0; i < nSegs; i += 2) {
        kit.beam({ from: topRing[i], to: [bioX, crownY, bioZ], thick: strutTh * 0.85, color: strutCol, mat: mMat, lit: 0.68 });
      }
      kit.cylinder({ x: bioX, z: bioZ, y: crownY - 0.5, r: 3.4, rTop: 2.8, h: 1.0, sides: 12, color: '#aeb8c2', mat: mMat, lit: 0.72, reserve: false });

      // Base anchor structural tripod piers tying bottom undercut ring down into circular limestone plaza
      const botRing = ringPts[nRings];
      for (let i = 0; i < nSegs; i++) {
        const bp = botRing[i];
        const dx = bp[0] - bioX, dz = bp[2] - bioZ;
        const dist = Math.hypot(dx, dz) || 1;
        const footR = dist + 4.5;
        const fx = bioX + (dx / dist) * footR, fz = bioZ + (dz / dist) * footR;
        kit.beam({ from: bp, to: [fx, bioBaseY + 0.8, fz], thick: strutTh * 1.15, color: '#6b7580', mat: mMat, lit: 0.58 });
      }

      // Iconic multi-level stepped concrete & glass museum pavilions visible INSIDE the open geodesic lattice!
      kit.building({ x: bioX - 6, z: bioZ + 4, y: bioBaseY + 1.2, w: 38, d: 34, h: 16, rot: 0.35, style: 'hotel', color: '#e2ded6', roof: 'flat', roofColor: '#c4c0b8', lit: 0.60, plinth: false, reserve: false });
      kit.box({ x: bioX - 6, z: bioZ + 4, y: bioBaseY + 17.0, w: 41, d: 37, h: 1.2, rot: 0.35, color: '#dcd7ce', lit: 0.65, reserve: false });
      kit.building({ x: bioX + 9, z: bioZ - 7, y: bioBaseY + 16.5, w: 28, d: 24, h: 14, rot: 0.92, style: 'glass', color: '#78a6be', roof: 'flat', roofColor: '#d0ccc4', lit: 0.65, plinth: false, reserve: false });
      kit.box({ x: bioX + 9, z: bioZ - 7, y: bioBaseY + 30.2, w: 31, d: 27, h: 1.1, rot: 0.92, color: '#e0dcd4', lit: 0.68, reserve: false });
      // Upper observation terrace & glazed elevator core shaft inside dome center
      kit.building({ x: bioX - 4, z: bioZ - 4, y: bioBaseY + 29.5, w: 18, d: 18, h: 14, rot: 0.15, style: 'glass', color: '#86b2c8', roof: 'flat', roofColor: '#d8d4cc', lit: 0.68, plinth: false, reserve: false });
      kit.box({ x: bioX, z: bioZ, y: bioBaseY + 1.2, w: 9, d: 9, h: 48, rot: 0.2, color: '#d0cbc2', lit: 0.58, reserve: false });
    } else {
      // Lean Low-tier Biosphere preserving 4-call & <=2,478-tri phone budget
      kit.cylinder({ x: bioX, z: bioZ, y: wy - 5.5, r: 74, rTop: 64, h: 23.5, sides: 8, color: '#9c988e', capColor: '#667a58', reserve: false });
      kit.dome({ x: bioX, z: bioZ, y: bioBaseY, r: 48, h: 48, cut: 1.25, color: '#b4c8d8', mat: 'solid', sides: 10, rings: 4 });
      kit.building({ x: bioX, z: bioZ, y: wy + 16.5, w: 32, d: 32, h: 26, rot: 0.4, style: 'hotel', color: '#dcd8d0', roof: 'flat', reserve: false });
    }

    // -------------------------------------------------------------------------
    // 6. ISLAND CASINO PAVILION (Ile Notre-Dame east side, framed from Hairpin s=2680!)
    //    Rebuilt with terraced waterfront promenade, vertical aluminium facade fins,
    //    cantilevered multi-tier winged canopies with V-struts & soffit purlins,
    //    glass terrace balustrades & roofPlant mechanical screens.
    // -------------------------------------------------------------------------
    const casX = 335, casZ = -305, casRot = -0.26;
    kit.box({ x: casX, z: casZ, y: wy - 6.0, w: 175, d: 220, h: 9.4, rot: casRot, color: '#aca89e', topColor: '#78846a', reserve: false });
    // Three cascading geometric white-aluminium & turquoise-glass Casino pavilion tiers
    kit.building({ x: casX, z: casZ, y: quayY, w: 78, d: 56, h: 38, rot: casRot, style: 'glass', color: '#78b4c4', roof: 'flat', roofColor: '#dce0e4', reserve: false });
    kit.building({ x: casX + 14, z: casZ - 16, y: quayY + 37.5, w: 54, d: 42, h: 32, rot: casRot + 0.35, style: 'glass', color: '#8ac2d0', roof: 'flat', roofColor: '#e4e8ec', reserve: false });
    kit.building({ x: casX - 20, z: casZ + 24, y: quayY, w: 50, d: 38, h: 52, rot: casRot - 0.18, style: 'hotel', color: '#eceae4', roof: 'flat', roofColor: '#d4d8dc', reserve: false });

    // Structural overhanging roof canopies
    kit.box({ x: casX + 14, z: casZ - 16, y: quayY + 69.2, w: 62, d: 50, h: 2.4, rot: casRot + 0.35, color: '#f0f2f4', mat: mMat, reserve: false });
    kit.box({ x: casX, z: casZ, y: quayY + 37.2, w: 86, d: 64, h: 2.2, rot: casRot, color: '#e8ecef', mat: mMat, reserve: false });

    if (med) {
      // Sculpted Casino facade fins, cantilevered soffit purlins, corner struts & rooftop plant
      const { pt: Pc } = localFrame(casX, quayY, casZ, casRot);
      // Dark recessed soffits + vertical white-aluminium facade fins along lower Casino wing
      kit.box({ x: casX, z: casZ, y: quayY + 36.8, w: 83, d: 61, h: 0.45, rot: casRot, color: '#3b424a', mat: mMat, reserve: false });
      kit.box({ x: casX + 14, z: casZ - 16, y: quayY + 68.7, w: 59, d: 47, h: 0.50, rot: casRot + 0.35, color: '#3b424a', mat: mMat, reserve: false });
      const nCFins = hi ? 9 : 6;
      for (let i = 0; i < nCFins; i++) {
        const lx = (i / (nCFins - 1) - 0.5) * 76;
        for (const sz of [-1, 1]) {
          const [fx, fy, fz] = Pc(lx, 0, sz * 28.4);
          kit.box({ x: fx, y: fy, z: fz, w: 0.72, d: 1.1, h: 38, rot: casRot, color: '#eaedf0', mat: mMat, lit: 0.65, reserve: false });
        }
      }
      // Diagonal cantilever support struts under upper & lower Casino wings
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          kit.beam({ from: Pc(sx * 36, 30, sz * 26), to: Pc(sx * 41, 37.1, sz * 30.5), thick: 0.65, color: '#d4dae0', mat: mMat, lit: 0.60 });
        }
      }
      // Waterfront colonnade arcade along the Casino base terrace + roofPlant on top wing & hotel wing
      roofPlant(kit, { x: casX + 14, y: quayY + 71.6, z: casZ - 16, w: 52, d: 40, rot: casRot + 0.35, parapet: true, parapetColor: '#dce2e8', plantColor: '#aeb4bc', helipad: hi, lit: 0.55 });
      roofPlant(kit, { x: casX - 20, y: quayY + 52.0, z: casZ + 24, w: 48, d: 36, rot: casRot - 0.18, parapet: true, parapetColor: '#d8dce0', plantColor: '#b4bac0', lit: 0.55 });
    }

    // -------------------------------------------------------------------------
    // 7. OLYMPIC ROWING BASIN FINISH TOWER, TIMING PAVILION & BOATHOUSE ((225, -495))
    //    Rebuilt into a crisp 1976 Olympic architectural complex: granite quay,
    //    cantilevered multi-deck judges' finish tower with mullioned glazing & visors,
    //    ribbed-canopy rowing boathouse, and lakeside spectator promenade pavilion.
    // -------------------------------------------------------------------------
    // Helper: crisp waterfront hospitality pavilion explicitly seated at yBase (flush on granite quay/terrace)
    function addWaterfrontPavilion(px, pz, yBase, pw, pd, ph, prot, {
      style = 'hotel', color = '#eae6de', trimColor = '#d0ccc2', accentColor = '#c4262e', roofColor = '#66747e',
    } = {}) {
      const { pt } = localFrame(px, yBase, pz, prot);
      kit.building({ x: px, z: pz, y: yBase, w: pw, d: pd, h: ph, rot: prot, style, color, roof: 'flat', roofColor, lit: 0.58, plinth: false, reserve: false });
      // Projecting cornice molding + Montreal crimson accent trim
      kit.box({ x: px, y: yBase + ph - 0.15, z: pz, w: pw + 1.0, d: pd + 1.0, h: 0.65, rot: prot, color: trimColor, lit: 0.60, reserve: false });
      kit.box({ x: px, y: yBase + ph + 0.50, z: pz, w: pw + 1.15, d: pd + 1.15, h: 0.34, rot: prot, color: accentColor, mat: mMat, lit: 0.62, reserve: false });
      // Ground-floor waterfront colonnade piers + recessed shadow soffit beam along front & back long faces
      const colH = Math.min(4.8, ph * 0.44);
      const longAlongD = pd >= pw;
      const span = longAlongD ? pd : pw;
      const nCols = Math.max(4, Math.min(hi ? 8 : 6, Math.round(span / 7.5) + 1));
      for (const sideSgn of [-1, 1]) {
        for (let i = 0; i < nCols; i++) {
          const u = ((i / (nCols - 1)) - 0.5) * (span * 0.88);
          const [cx, , cz] = longAlongD ? pt(sideSgn * (pw * 0.5 + 1.05), 0, u) : pt(u, 0, sideSgn * (pd * 0.5 + 1.05));
          kit.box({ x: cx, y: yBase, z: cz, w: 0.72, d: 0.72, h: colH, rot: prot, color: trimColor, lit: 0.58, reserve: false });
        }
        const [lx, , lz] = longAlongD ? pt(sideSgn * (pw * 0.5 + 1.05), 0, 0) : pt(0, 0, sideSgn * (pd * 0.5 + 1.05));
        kit.box({
          x: lx, y: yBase + colH, z: lz,
          w: longAlongD ? 2.4 : pw + 1.2, d: longAlongD ? pd + 1.2 : 2.4, h: 0.65,
          rot: prot, color: trimColor, mat: mMat, lit: 0.60, reserve: false,
        });
      }
      // Vertical architectural pilasters dividing facade bays
      const nPil = Math.max(3, Math.min(hi ? 7 : 5, Math.round(span / 9.5) + 1));
      for (const sideSgn of [-1, 1]) {
        for (let i = 0; i < nPil; i++) {
          const u = ((i / (nPil - 1)) - 0.5) * (span * 0.84);
          const [fx, , fz] = longAlongD ? pt(sideSgn * (pw * 0.5 + 0.16), 0, u) : pt(u, 0, sideSgn * (pd * 0.5 + 0.16));
          kit.box({ x: fx, y: yBase, z: fz, w: 0.45, d: 0.45, h: ph, rot: prot, color: trimColor, lit: 0.56, reserve: false });
        }
      }
      // Cantilevered rooftop viewing terrace canopy with V-columns & glass parapet balustrade
      canopyRoof(kit, {
        x: px, y: yBase + ph + 0.84, z: pz,
        w: pw * 0.88, d: pd * 0.88, rot: prot,
        clearH: 3.3, overW: 3.0, overD: 3.0,
        roofColor: '#f2f4f6', soffitColor: '#3c424a', accentColor, colColor: '#485058',
        railing: true, vColumns: true, nightWash: false, lit: 0.60,
      });
    }

    // Helper: architectural granite planter with limestone curb, mulch bed, layered sculpted greenery & optional cedar benches
    function addQuayPlanter(ptFn, lx, lz, pw, pd, yBase, rot, { bench = false, benchSide = 1 } = {}) {
      const [px, , pz] = ptFn(lx, 0, lz);
      const curbH = 0.68;
      // Stepped limestone planter basin + overhanging top coping collar
      kit.box({ x: px, y: yBase, z: pz, w: pw, d: pd, h: curbH, rot, color: '#d4cfc4', lit: 0.58, reserve: false });
      kit.box({ x: px, y: yBase + curbH, z: pz, w: pw + 0.28, d: pd + 0.28, h: 0.14, rot, color: '#e4dfd4', lit: 0.64, reserve: false });
      // Dark soil/mulch bed recessed inside coping
      kit.box({ x: px, y: yBase + curbH + 0.06, z: pz, w: Math.max(0.6, pw - 0.52), d: Math.max(0.6, pd - 0.52), h: 0.12, rot, color: '#4c4137', lit: 0.42, reserve: false });
      // Sculpted clipped evergreen hedge plinth + varied shrub clusters & ornamental accent stems
      const longAlongD = pd >= pw;
      const span = longAlongD ? pd : pw;
      const cross = longAlongD ? pw : pd;
      // Low trimmed cedar hedge spine running inside the mulch bed
      kit.box({
        x: px, y: yBase + curbH + 0.14, z: pz,
        w: Math.max(0.45, pw - 0.88), d: Math.max(0.45, pd - 0.88), h: 0.44, rot,
        color: '#3c6236', topColor: '#487040', lit: 0.52, reserve: false,
      });
      const nShrubs = Math.max(2, Math.min(hi ? 6 : 4, Math.round(span / 2.0)));
      const greens = ['#44693d', '#527846', '#365830', '#5d814c'];
      const rVar = [0.95, 0.72, 1.06, 0.80, 0.90, 0.76];
      const hVar = [0.68, 0.48, 0.82, 0.56, 0.72, 0.52];
      for (let i = 0; i < nShrubs; i++) {
        const u = nShrubs === 1 ? 0 : ((i / (nShrubs - 1)) - 0.5) * Math.max(0.4, span - 1.5);
        const jitter = ((i % 2) ? 1 : -1) * Math.min(0.26, cross * 0.14);
        const [sx, , sz] = longAlongD ? ptFn(lx + jitter, 0, lz + u) : ptFn(lx + u, 0, lz + jitter);
        const sr = Math.min(cross * 0.40, 0.88) * rVar[i % rVar.length];
        const sh = hVar[i % hVar.length] * (hi ? 1.05 : 0.95);
        kit.dome({ x: sx, y: yBase + curbH + 0.34, z: sz, r: sr, h: sh, cut: 1.02, sides: hi ? 7 : 5, rings: hi ? 3 : 2, color: greens[i % greens.length], lit: 0.55 });
      }
      // Slender ornamental birch/maple planter accent trees on long plaza planters (breaks flat box silhouette!)
      if (hi && span >= 8.5) {
        const treeOffs = span >= 10 ? [-span * 0.27, span * 0.27] : [0];
        for (let ti = 0; ti < treeOffs.length; ti++) {
          const u = treeOffs[ti];
          const [tx, , tz] = longAlongD ? ptFn(lx, 0, lz + u) : ptFn(lx + u, 0, lz);
          const trH = 2.05 + (ti % 2) * 0.30;
          kit.cylinder({ x: tx, y: yBase + curbH + 0.14, z: tz, r: 0.11, rTop: 0.075, h: trH, sides: 5, color: '#cbc4b8', lit: 0.58, reserve: false });
          kit.dome({ x: tx, y: yBase + curbH + trH - 0.10, z: tz, r: 1.25, h: 1.30, cut: 1.15, sides: 7, rings: 3, color: ti % 2 ? '#4d7843' : '#426b3b', lit: 0.58 });
          kit.dome({ x: tx + 0.25, y: yBase + curbH + trH + 0.52, z: tz - 0.18, r: 0.86, h: 0.92, cut: 1.10, sides: 6, rings: 3, color: '#5b864d', lit: 0.62 });
        }
      }
      // Optional cedar timber bench slats tucked cleanly along one long face of the planter
      if (bench && hi) {
        const bOff = benchSide * ((cross * 0.5) + 0.52);
        const [bx, , bz] = longAlongD ? ptFn(lx + bOff, 0, lz) : ptFn(lx, 0, lz + bOff);
        kit.box({
          x: bx, y: yBase + 0.44, z: bz,
          w: longAlongD ? 0.58 : Math.max(1.8, span * 0.62),
          d: longAlongD ? Math.max(1.8, span * 0.62) : 0.58,
          h: 0.10, rot, color: '#8f6444', lit: 0.56, reserve: false,
        });
        for (const sgn of [-0.32, 0.32]) {
          const [kx, , kz] = longAlongD
            ? ptFn(lx + bOff, 0, lz + sgn * span * 0.62)
            : ptFn(lx + sgn * span * 0.62, 0, lz + bOff);
          kit.box({ x: kx, y: yBase, z: kz, w: 0.16, d: 0.16, h: 0.44, rot, color: '#3b424a', mat: mMat, lit: 0.50, reserve: false });
        }
      }
    }

    // Helper: cast-iron maritime mooring bollard (base flange + tapered barrel + mushroom cap + safety collar)
    function addQuayBollard(ptFn, lx, lz, yBase, rot) {
      const [bx, , bz] = ptFn(lx, 0, lz);
      kit.box({ x: bx, y: yBase, z: bz, w: 0.70, d: 0.70, h: 0.08, rot, color: '#363c42', mat: mMat, lit: 0.48, reserve: false });
      kit.cylinder({ x: bx, y: yBase + 0.08, z: bz, r: 0.23, rTop: 0.19, h: 0.64, sides: hi ? 8 : 6, color: '#2f353c', mat: mMat, lit: 0.50, reserve: false });
      kit.cylinder({ x: bx, y: yBase + 0.46, z: bz, r: 0.215, rTop: 0.215, h: 0.11, sides: hi ? 8 : 6, color: '#d8a62a', lit: 0.66, reserve: false });
      kit.cylinder({ x: bx, y: yBase + 0.72, z: bz, r: 0.29, rTop: 0.26, h: 0.14, sides: hi ? 8 : 6, color: '#424a52', mat: mMat, lit: 0.56, reserve: false });
    }

    // Helper: cast-iron double-horn maritime mooring cleat along a quay edge (alongZ = edge runs along local Z)
    function addQuayCleat(ptFn, lx, lz, yBase, rot, alongZ) {
      const [cx, , cz] = ptFn(lx, 0, lz);
      kit.box({ x: cx, y: yBase, z: cz, w: alongZ ? 0.36 : 0.96, d: alongZ ? 0.96 : 0.36, h: 0.07, rot, color: '#333940', mat: mMat, lit: 0.48, reserve: false });
      for (const s of [-0.24, 0.24]) {
        const [nx, , nz] = alongZ ? ptFn(lx, 0, lz + s) : ptFn(lx + s, 0, lz);
        kit.box({ x: nx, y: yBase + 0.07, z: nz, w: 0.16, d: 0.16, h: 0.22, rot, color: '#3c434b', mat: mMat, lit: 0.50, reserve: false });
      }
      kit.box({ x: cx, y: yBase + 0.28, z: cz, w: alongZ ? 0.22 : 1.28, d: alongZ ? 1.28 : 0.22, h: 0.13, rot, color: '#4c545e', mat: mMat, lit: 0.58, reserve: false });
    }

    // Helper: open post-and-rail harbour safety balustrade segment between two local points on the quay
    function addQuayRailingSegment(ptFn, x0, z0, x1, z1, yBase, rot, { step = 5.0 } = {}) {
      const len = Math.hypot(x1 - x0, z1 - z0);
      if (len < 1.0) return;
      const nPosts = Math.max(2, Math.round(len / step) + 1);
      for (let i = 0; i < nPosts; i++) {
        const t = i / (nPosts - 1);
        const [px, , pz] = ptFn(x0 + (x1 - x0) * t, 0, z0 + (z1 - z0) * t);
        kit.box({ x: px, y: yBase, z: pz, w: 0.13, d: 0.13, h: 1.12, rot, color: '#49525c', mat: mMat, lit: 0.54, reserve: false });
      }
      // Brushed stainless top handrail + crisp dark-steel intermediate horizontal rails + toe kick bar
      kit.beam({ from: ptFn(x0, 1.12, z0), to: ptFn(x1, 1.12, z1), thick: 0.11, width: 0.13, color: '#dce2e8', mat: mMat, lit: 0.68 });
      if (hi) {
        kit.beam({ from: ptFn(x0, 0.74, z0), to: ptFn(x1, 0.74, z1), thick: 0.055, width: 0.055, color: '#8a949e', mat: mMat, lit: 0.56 });
        kit.beam({ from: ptFn(x0, 0.38, z0), to: ptFn(x1, 0.38, z1), thick: 0.055, width: 0.055, color: '#8a949e', mat: mMat, lit: 0.56 });
      } else {
        kit.beam({ from: ptFn(x0, 0.58, z0), to: ptFn(x1, 0.58, z1), thick: 0.065, width: 0.065, color: '#8a949e', mat: mMat, lit: 0.56 });
      }
      kit.beam({ from: ptFn(x0, 0.08, z0), to: ptFn(x1, 0.08, z1), thick: 0.14, width: 0.16, color: '#788088', lit: 0.50 });
    }

    // Helper: full architectural waterfront quay builder (replaces plain grey slab with seawall tide band,
    // granite bullnose edge coping, tonal paving bays & crisp expansion joints, marine rub-fenders,
    // cast-iron bollards & double-horn mooring cleats, and open post-and-rail harbour railings).
    function buildDetailedQuay(qx, qz, yTop, qw, qd, rot, {
      waterEdges = { west: true, east: true, north: true, south: true },
      markerPiersEast = null, // optional [z0, z1] architectural bay piers on +x railing framing central courtyard
      bayStepZ = 10,
      bayStepX = 9,
      fenderStep = 14,
      bollardStep = 18,
    } = {}) {
      const yBot = wy - 5.0;
      const { pt } = localFrame(qx, yTop, qz, rot);
      const hw = qw * 0.5, hd = qd * 0.5;

      // 1. Structural seawall concrete/granite block stopping 0.08m below finished deck elevation
      kit.box({
        x: qx, z: qz, y: yBot,
        w: qw, d: qd, h: (yTop - 0.08) - yBot, rot,
        color: '#8e8a82', topColor: '#9c9990', lit: 0.52, reserve: false,
      });

      // 2. Dark waterline tide/splash apron band hugging water level around seawall base
      const tideH = Math.min(1.15, Math.max(0.5, (yTop - wy) * 0.34));
      kit.box({
        x: qx, z: qz, y: wy - 0.35,
        w: qw + 0.18, d: qd + 0.18, h: tideH + 0.35, rot,
        color: '#5a5f62', lit: 0.42, reserve: false,
      });

      // 3. Contrasting charcoal-granite outer promenade border & alternating tonal granite paving bays
      const copeW = 1.40;
      const apronW = Math.min(3.4, qw * 0.14);
      const innerW = Math.max(2, qw - (copeW + apronW) * 2);
      const innerD = Math.max(2, qd - (copeW + apronW) * 2);

      // Dark granite outer apron slab (sits at yTop - 0.08 .. yTop + 0.004)
      kit.box({
        x: qx, z: qz, y: yTop - 0.08,
        w: qw - copeW * 1.85, d: qd - copeW * 1.85, h: 0.084, rot,
        color: '#6d7379', topColor: '#72787e', lit: 0.54, reserve: false,
      });

      // Alternating warm/cool Laurentian granite plaza paving bays inside the promenade apron
      const nBZ = Math.max(2, Math.round(innerD / bayStepZ));
      const nBX = Math.max(2, Math.round(innerW / bayStepX));
      const cellD = innerD / nBZ;
      const cellW = innerW / nBX;
      const slabTones = ['#bcb7ad', '#a3a097', '#b2aea4', '#9c9990'];
      for (let iz = 0; iz < nBZ; iz++) {
        const cz = -innerD * 0.5 + (iz + 0.5) * cellD;
        for (let ix = 0; ix < nBX; ix++) {
          const cx = -innerW * 0.5 + (ix + 0.5) * cellW;
          const [px, , pz] = pt(cx, 0, cz);
          const tone = slabTones[(ix + iz * 2) % slabTones.length];
          kit.box({
            x: px, z: pz, y: yTop - 0.05,
            w: Math.max(0.5, cellW - 0.24), d: Math.max(0.5, cellD - 0.24), h: 0.072, rot,
            color: tone, topColor: tone, lit: 0.58, reserve: false,
          });
        }
      }

      // 4. Crisp dark-mortar expansion joints aligned EXACTLY to paving bay boundaries (carrying out across apron to coping!)
      const jointCol = '#50555a';
      for (let iz = 0; iz <= nBZ; iz++) {
        const lz = -innerD * 0.5 + iz * cellD;
        const [jx, , jz] = pt(0, 0, lz);
        kit.box({ x: jx, z: jz, y: yTop + 0.008, w: qw - copeW * 1.75, d: 0.24, h: 0.022, rot, color: jointCol, topColor: jointCol, lit: 0.48, reserve: false });
      }
      for (let ix = 0; ix <= nBX; ix++) {
        const lx = -innerW * 0.5 + ix * cellW;
        const [jx, , jz] = pt(lx, 0, 0);
        kit.box({ x: jx, z: jz, y: yTop + 0.011, w: 0.24, d: qd - copeW * 1.75, h: 0.022, rot, color: jointCol, topColor: jointCol, lit: 0.48, reserve: false });
      }

      // 5. Raised pale Laurentian granite bullnose edge coping strips around all four perimeter edges
      const copeH = 0.24;
      const copeY = yTop - 0.08;
      // West (-x) and East (+x) coping ledges + subtle segmented stone seam notches
      for (const sx of [-1, 1]) {
        const [cx, , cz] = pt(sx * (hw - copeW * 0.45), 0, 0);
        kit.box({ x: cx, z: cz, y: copeY, w: copeW + 0.16, d: qd + 0.16, h: copeH, rot, color: '#c4beb0', topColor: '#dcd7cb', lit: 0.65, reserve: false });
        if (hi) {
          const nSeams = Math.max(2, Math.round(qd / 8));
          for (let i = 1; i < nSeams; i++) {
            const lz = -hd + (i / nSeams) * qd;
            const [nx, , nz] = pt(sx * (hw - copeW * 0.45), 0, lz);
            kit.box({ x: nx, z: nz, y: copeY + copeH - 0.02, w: copeW + 0.20, d: 0.16, h: 0.035, rot, color: '#726e66', topColor: '#726e66', lit: 0.48, reserve: false });
          }
        }
      }
      // North (-z) and South (+z) coping ledges
      for (const sz of [-1, 1]) {
        const [cx, , cz] = pt(0, 0, sz * (hd - copeW * 0.45));
        kit.box({ x: cx, z: cz, y: copeY, w: qw - copeW * 1.6, d: copeW + 0.16, h: copeH, rot, color: '#c4beb0', topColor: '#dcd7cb', lit: 0.65, reserve: false });
        if (hi) {
          const nSeams = Math.max(2, Math.round(qw / 8));
          for (let i = 1; i < nSeams; i++) {
            const lx = -hw + (i / nSeams) * qw;
            const [nx, , nz] = pt(lx, 0, sz * (hd - copeW * 0.45));
            kit.box({ x: nx, z: nz, y: copeY + copeH - 0.02, w: 0.16, d: copeW + 0.20, h: 0.035, rot, color: '#726e66', topColor: '#726e66', lit: 0.48, reserve: false });
          }
        }
      }

      const copeTopY = copeY + copeH;
      const railInset = copeW + 0.55;

      // 6. Vertical dark rubber/timber marine rub-fenders + cast-iron bollards + alternating mooring cleats
      const edgeFendH = Math.max(1.2, (yTop - wy) - 0.35);
      // Long edges (west: -x, east: +x)
      for (const [key, sx] of [['west', -1], ['east', 1]]) {
        if (!waterEdges[key]) continue;
        const nF = Math.max(2, Math.floor((qd - 8) / fenderStep) + 1);
        for (let i = 0; i < nF; i++) {
          const lz = nF === 1 ? 0 : -hd + 5 + (i / (nF - 1)) * (qd - 10);
          const [fx, , fz] = pt(sx * (hw + 0.22), 0, lz);
          kit.box({ x: fx, z: fz, y: wy + 0.15, w: 0.42, d: 0.68, h: edgeFendH, rot, color: '#2b3036', mat: mMat, lit: 0.42, reserve: false });
        }
        // Bollards + alternating twin-horn cleats right on the outer stone coping
        const nB = Math.max(2, Math.floor((qd - 10) / bollardStep) + 1);
        const spanZ = qd - 12;
        for (let i = 0; i < nB; i++) {
          const lz = nB === 1 ? 0 : -spanZ * 0.5 + (i / (nB - 1)) * spanZ;
          addQuayBollard(pt, sx * (hw - copeW * 0.52), lz, copeTopY, rot);
          if (i < nB - 1) {
            const mz = -spanZ * 0.5 + ((i + 0.5) / (nB - 1)) * spanZ;
            addQuayCleat(pt, sx * (hw - copeW * 0.46), mz, copeTopY, rot, true);
          }
        }
        // Continuous open post-and-rail harbour railings around water edges (with optional stone accent piers)
        const rx = sx * (hw - railInset);
        const zA = -(hd - railInset), zB = hd - railInset;
        addQuayRailingSegment(pt, rx, zA, rx, zB, yTop + 0.02, rot, { step: hi ? 4.8 : 6.4 });
        if (key === 'east' && markerPiersEast) {
          for (const gz of markerPiersEast) {
            const [gx, , gzz] = pt(rx, 0, gz);
            kit.box({ x: gx, y: yTop + 0.02, z: gzz, w: 0.72, d: 0.72, h: 1.24, rot, color: '#d0cbc0', lit: 0.60, reserve: false });
            kit.box({ x: gx, y: yTop + 1.26, z: gzz, w: 0.80, d: 0.80, h: 0.12, rot, color: '#c4262e', mat: mMat, lit: 0.64, reserve: false });
          }
        }
      }

      // Short end edges (north: -z, south: +z)
      for (const [key, sz] of [['north', -1], ['south', 1]]) {
        if (!waterEdges[key]) continue;
        const nF = Math.max(2, Math.floor((qw - 6) / Math.min(fenderStep, 12)) + 1);
        for (let i = 0; i < nF; i++) {
          const lx = nF === 1 ? 0 : -hw + 4 + (i / (nF - 1)) * (qw - 8);
          const [fx, , fz] = pt(lx, 0, sz * (hd + 0.22));
          kit.box({ x: fx, z: fz, y: wy + 0.15, w: 0.68, d: 0.42, h: edgeFendH, rot, color: '#2b3036', mat: mMat, lit: 0.42, reserve: false });
        }
        if (qw >= 24) {
          addQuayBollard(pt, -hw * 0.42, sz * (hd - copeW * 0.52), copeTopY, rot);
          addQuayCleat(pt, 0, sz * (hd - copeW * 0.46), copeTopY, rot, false);
          addQuayBollard(pt, hw * 0.42, sz * (hd - copeW * 0.52), copeTopY, rot);
        } else {
          addQuayCleat(pt, 0, sz * (hd - copeW * 0.46), copeTopY, rot, false);
        }
        const rz = sz * (hd - railInset);
        addQuayRailingSegment(pt, -(hw - railInset), rz, hw - railInset, rz, yTop + 0.02, rot, { step: hi ? 4.6 : 6.0 });
      }

      return { pt, copeTopY };
    }

    const rowX = 225, rowZ = -495, rowRot = -0.32;
    if (clearOfTrack(rowX, rowZ, 30, 12)) {
      if (med) {
        const { pt: Pr } = buildDetailedQuay(rowX, rowZ, quayY, 54, 98, rowRot, {
          waterEdges: { west: true, east: true, north: true, south: true },
          bayStepZ: 11, bayStepX: 10, fenderStep: 16, bollardStep: 20,
        });

        // Architectural Olympic Finish-Line Judges' Tower (stepped cantilevered decks + mullions + visors)
        const [tx, , tz] = Pr(8, 0, -22);
        kit.building({ x: tx, z: tz, y: quayY, w: 18, d: 16, h: 30, rot: rowRot, style: 'glass', color: '#7eaec4', roof: 'flat', roofColor: '#e2e6ea', lit: 0.58, plinth: false, reserve: false });
        // 3 cantilevered white concrete judges' decks with dark glass mullions & diagonal brace ribs
        for (const dy of [10, 19, 29]) {
          const dw = 23 + (dy - 10) * 0.25, dd = 20 + (dy - 10) * 0.20;
          kit.box({ x: tx, z: tz, y: quayY + dy, w: dw, d: dd, h: 1.15, rot: rowRot, color: '#eef0f2', mat: mMat, lit: 0.62, reserve: false });
          kit.box({ x: tx, z: tz, y: quayY + dy - 0.3, w: dw - 1.0, d: dd - 1.0, h: 0.3, rot: rowRot, color: '#3c424a', mat: mMat, reserve: false });
          // Glass deck parapet balustrade
          kit.box({ x: tx, z: tz, y: quayY + dy + 1.15, w: dw - 0.6, d: dd - 0.6, h: 0.95, rot: rowRot, color: '#74a0b8', mat: gMat, lit: 0.55, reserve: false });
        }
        // Crown panoramic timing booth + angled sun-visor roof + anodized red Olympic accent & timing mast
        kit.box({ x: tx, z: tz, y: quayY + 30.2, w: 20, d: 18, h: 4.8, rot: rowRot, color: '#54829c', mat: gMat, lit: 0.65, reserve: false });
        gallery(kit, { x:tx, y:quayY+30.2, z:tz, rot:rowRot, w:20, d:18, h:4.8,
          bottom:1.1, bays:[7,6], cross:.82, frame:'#dde3e7', returnColor:'#233447', shade:.85 });
        kit.box({ x: tx, z: tz, y: quayY + 35.0, w: 29, d: 25, h: 1.2, rot: rowRot, color: '#f2f4f6', mat: mMat, lit: 0.68, reserve: false });
        kit.box({ x: tx, z: tz, y: quayY + 36.2, w: 29.2, d: 25.2, h: 0.36, rot: rowRot, color: '#c4262e', mat: mMat, lit: 0.62, reserve: false });
        kit.cylinder({ x: tx, z: tz, y: quayY + 36.6, r: 0.42, rTop: 0.12, h: 11.5, sides: 8, color: '#cfd6de', mat: mMat, lit: 0.65, reserve: false });

        // Olympic Rowing Boathouse & Timing Hall explicitly seated at quayY (flush on the granite rowing quay!)
        const [bx, , bz] = Pr(-4, 0, 20);
        addWaterfrontPavilion(bx, bz, quayY, 24, 48, 13.5, rowRot, {
          style: 'hotel', color: '#eae6de', trimColor: '#d4cfc5', accentColor: '#c4262e', roofColor: '#66747e',
        });

        // Waterfront planters dressing the exposed Olympic Basin north plaza & lakeside promenade
        addQuayPlanter(Pr, -14, -39, 10.5, 3.2, quayY + 0.03, rowRot, { bench: true });
        addQuayPlanter(Pr, 10, -39, 10.5, 3.2, quayY + 0.03, rowRot, { bench: true });
        addQuayPlanter(Pr, -21.5, -14, 2.8, 9.0, quayY + 0.03, rowRot, { bench: false });
        addQuayPlanter(Pr, -21.5, 18, 2.8, 10.0, quayY + 0.03, rowRot, { bench: false });
      } else {
        kit.box({ x: rowX, z: rowZ, y: wy - 5.0, w: 54, d: 98, h: 8.2, rot: rowRot, color: '#a8a49c', topColor: '#888c82', reserve: false });
        kit.building({ x: rowX + 6, z: rowZ - 18, y: quayY, w: 18, d: 16, h: 32, rot: rowRot, style: 'glass', color: '#88b8cc', roof: 'flat', roofColor: '#e2e6ea', reserve: false });
        kit.building({ x: rowX - 4, z: rowZ + 22, y: quayY, w: 22, d: 42, h: 14, rot: rowRot, style: 'hotel', color: '#e6e2da', roof: 'hip', roofColor: '#76828a', reserve: false });
      }
    }

    // -------------------------------------------------------------------------
    // 7B. MONTREAL WATERFRONT PADDOCK CLUB PAVILIONS & HAIRPIN PARK PAVILION
    //     Seated on a grounded granite waterfront quay behind the pit garages
    //     (clear of pit-kit's Race Control Tower at s=112!) and strictly med/hi
    //     + clearOfTrack-verified so Low stays <= 2,478 tris / 4 calls!
    // -------------------------------------------------------------------------
    if (med && path && behindWall) {
      const pitSide = path.pit ? path.pit.side : 'L';
      // Grounded granite waterfront Paddock Quay behind pit garages (s = -165 .. -25, clear of pit-exit RC tower!)
      const quayPos = behindWall(-96, pitSide, 56);
      if (clearOfTrack(quayPos.x, quayPos.z, 24, 6)) {
        const { pt: Pq } = buildDetailedQuay(quayPos.x, quayPos.z, quayY, 36, 158, quayPos.h, {
          waterEdges: { west: true, east: true, north: true, south: true },
          markerPiersEast: [-16, 16],
          bayStepZ: 9.5, bayStepX: 7.5, fenderStep: 14, bollardStep: 18,
        });

        // Contrasting slate-granite feature courtyard inlay under the skybridge between the two pavilions
        kit.box({
          x: quayPos.x, y: quayY + 0.02, z: quayPos.z,
          w: 25.5, d: 39.0, h: 0.03, rot: quayPos.h,
          color: '#6b7278', topColor: '#6f777d', lit: 0.52, reserve: false,
        });
        // Pale limestone cross-axial pedestrian plaza runners framing the central courtyard
        kit.box({
          x: quayPos.x, y: quayY + 0.032, z: quayPos.z,
          w: 26.2, d: 3.6, h: 0.025, rot: quayPos.h,
          color: '#cdc7bb', topColor: '#d4cfc3', lit: 0.62, reserve: false,
        });

        // Twin Montreal Paddock Club Hospitality Pavilions seated flush on the granite paddock quay
        const [p1x, , p1z] = Pq(0, 0, -44);
        const [p2x, , p2z] = Pq(0, 0, 44);
        if (clearOfTrack(p1x, p1z, 22, 6)) {
          addWaterfrontPavilion(p1x, p1z, quayY, 24, 44, 12.5, quayPos.h, {
            style: 'hotel', color: '#eae6de', trimColor: '#d0cac0', accentColor: '#c4262e', roofColor: '#5e646c',
          });
        }
        if (clearOfTrack(p2x, p2z, 22, 6)) {
          addWaterfrontPavilion(p2x, p2z, quayY, 24, 44, 12.5, quayPos.h, {
            style: 'glass', color: '#7ea8be', trimColor: '#d6d2ca', accentColor: '#c4262e', roofColor: '#5e646c',
          });
        }
        // Elevated glazed media skybridge gallery linking the two Paddock Club pavilions over the quay
        if (clearOfTrack(quayPos.x, quayPos.z, 18, 6)) {
          kit.box({ x: quayPos.x, y: quayY + 5.6, z: quayPos.z, w: 9.5, d: 44, h: 4.2, rot: quayPos.h, color: '#6492ac', mat: gMat, lit: 0.62, reserve: false });
          gallery(kit, { x:quayPos.x, y:quayY+5.6, z:quayPos.z, rot:quayPos.h,
            w:9.5, d:44, h:4.2, sides:[1,3], bays:[0,14], span:[0,40],
            frame:'#c9d2d9', returnColor:'#3f556c', gap:.14, cross:.78 });
          kit.box({ x: quayPos.x, y: quayY + 5.1, z: quayPos.z, w: 10.6, d: 44, h: 0.55, rot: quayPos.h, color: '#e2ded6', mat: mMat, lit: 0.58, reserve: false });
          kit.box({ x: quayPos.x, y: quayY + 9.8, z: quayPos.z, w: 11.0, d: 44, h: 0.65, rot: quayPos.h, color: '#eef0f2', mat: mMat, lit: 0.62, reserve: false });
          kit.box({ x: quayPos.x, y: quayY + 10.45, z: quayPos.z, w: 11.2, d: 44, h: 0.28, rot: quayPos.h, color: '#c4262e', mat: mMat, lit: 0.62, reserve: false });
          for (const dz of [-12, 0, 12]) {
            const [sx, , sz] = Pq(0, 0, dz);
            kit.box({ x: sx, y: quayY, z: sz, w: 6.4, d: 1.2, h: 5.2, rot: quayPos.h, color: '#c8c4bc', lit: 0.54, reserve: false });
          }
        }

        // Architectural waterfront planters + sculpted greenery + benches dressing all open quay plazas!
        // South end plaza (z = -72.5, foreground from Pit/Heli) and North end plaza (z = +72.5)
        for (const ez of [-72.5, 72.5]) {
          const inward = ez < 0 ? 1 : -1;
          addQuayPlanter(Pq, -8.2, ez, 9.6, 3.0, quayY + 0.03, quayPos.h, { bench: true, benchSide: inward });
          addQuayPlanter(Pq, 8.2, ez, 9.6, 3.0, quayY + 0.03, quayPos.h, { bench: true, benchSide: inward });
        }
        // Central skybridge courtyard planters flanking both sides of the central walkway
        for (const cx of [-10.2, 10.2]) {
          const inward = cx < 0 ? 1 : -1;
          addQuayPlanter(Pq, cx, -11.5, 3.0, 8.8, quayY + 0.03, quayPos.h, { bench: true, benchSide: inward });
          addQuayPlanter(Pq, cx, 11.5, 3.0, 8.8, quayY + 0.03, quayPos.h, { bench: true, benchSide: inward });
        }
        // Promenade pedestrian light columns along the central spine edges (subtle architectural vertical scale!)
        if (hi) {
          for (const lz of [-68, -20, 20, 68]) {
            for (const lx of [-14.6, 14.6]) {
              const [px, , pz] = Pq(lx, 0, lz);
              kit.cylinder({ x: px, y: quayY + 0.02, z: pz, r: 0.14, rTop: 0.09, h: 4.4, sides: 6, color: '#3b434c', mat: mMat, lit: 0.52, reserve: false });
              kit.box({ x: px, y: quayY + 4.42, z: pz, w: 0.55, d: 0.55, h: 0.18, rot: quayPos.h, color: '#e6e8ec', mat: mMat, lit: 0.72, reserve: false });
            }
          }
        }
      }

      // Ile Notre-Dame Park Pavilion near the Hairpin / Casino approach (visible from Hairpin TV & Heli!)
      const hpPos = behindWall(2790, 'L', 44);
      if (clearOfTrack(hpPos.x, hpPos.z, 22, 8)) {
        const hpG = groundY ? groundY(hpPos.x, hpPos.z) : quayY;
        const hpBase = Math.max(quayY, hpG);
        buildDetailedQuay(hpPos.x, hpPos.z, hpBase, 40, 28, hpPos.h, {
          waterEdges: { west: true, east: true, north: true, south: true },
          bayStepZ: 8, bayStepX: 9, fenderStep: 12, bollardStep: 16,
        });
        addWaterfrontPavilion(hpPos.x, hpPos.z, hpBase, 30, 18, 11.0, hpPos.h, {
          style: 'glass', color: '#7ea8be', trimColor: '#dcd8d0', accentColor: '#c4262e', roofColor: '#68727a',
        });
      }
    }

    // -------------------------------------------------------------------------
    // 8. South Shore (Saint-Lambert / Longueuil) Riverfront Embankment & Skyline
    // -------------------------------------------------------------------------
    kit.box({ x: 640, z: 40, y: wy - 6.0, w: 460, d: 2150, h: 9.2, rot: -0.05, color: '#9c968c', topColor: '#6a7a5c', reserve: false });
    const southShore = [
      { x: 460, z: -340, w: 34, d: 28, h: 124, rot: -0.08, style: 'hotel', color: '#dfd9ce', spire: 14 },
      { x: 520, z: -210, w: 38, d: 32, h: 158, rot: -0.06, style: 'glass', color: '#7ea8c2', spire: 22 },
      { x: 495, z: -50, w: 36, d: 30, h: 144, rot: -0.05, style: 'glass', color: '#8cb4c0', copperCap: true, spire: 18 },
      { x: 575, z: 45, w: 38, d: 32, h: 172, rot: -0.06, style: 'glass', color: '#6e98b4', spire: 24 },
      { x: 435, z: 110, w: 34, d: 28, h: 132, rot: -0.06, style: 'hotel', color: '#e2ded6' },
      { x: 545, z: 220, w: 36, d: 30, h: 148, rot: -0.06, style: 'glass', color: '#96aec0', spire: 16 },
      { x: 615, z: -135, w: 36, d: 30, h: 138, rot: -0.08, style: 'stone', color: '#cbc3b6' },
      { x: 585, z: -395, w: 34, d: 28, h: 118, rot: -0.10, style: 'glass', color: '#7ea6ba' },
      { x: 560, z: 410, w: 34, d: 28, h: 126, rot: -0.06, style: 'hotel', color: '#dcd8d0' },
      { x: 645, z: 575, w: 34, d: 28, h: 114, rot: -0.08, style: 'glass', color: '#8aa4b8' },
    ];
    for (let i = 0; i < southShore.length; i++) {
      if (!med && (i % 2 === 1)) continue;
      const t = southShore[i];
      addRiverTower(t.x, t.z, t.w, t.d, t.h, t.rot, t);
    }

    // -------------------------------------------------------------------------
    // 9. Steel Cantilever River Bridge silhouette spanning St Lawrence far horizon (high/med)
    // -------------------------------------------------------------------------
    if (med) {
      const bz = 1360, by = quayY + 26;
      const piers = [-460, -180, 120, 420];
      for (const px of piers) {
        kit.box({ x: px, z: bz, y: wy - 5, w: 12, d: 18, h: 36, color: '#9c9a94', reserve: false });
        // Sculpted twin cantilever truss pylon peaks rising over each river pier
        kit.beam({ from: [px - 10, by, bz - 6], to: [px, by + 34, bz - 5], thick: 1.6, color: '#7a848e', mat: 'metal', lit: 0.5 });
        kit.beam({ from: [px + 10, by, bz - 6], to: [px, by + 34, bz - 5], thick: 1.6, color: '#7a848e', mat: 'metal', lit: 0.5 });
        kit.beam({ from: [px - 10, by, bz + 6], to: [px, by + 34, bz + 5], thick: 1.6, color: '#7a848e', mat: 'metal', lit: 0.5 });
        kit.beam({ from: [px + 10, by, bz + 6], to: [px, by + 34, bz + 5], thick: 1.6, color: '#7a848e', mat: 'metal', lit: 0.5 });
        kit.beam({ from: [px, by + 34, bz - 5], to: [px, by + 34, bz + 5], thick: 1.4, color: '#86909a', mat: 'metal', lit: 0.55 });
        // Diagonal cantilever tension chords sweeping down to deck mid-spans
        kit.beam({ from: [px, by + 34, bz - 5], to: [px - 115, by + 3, bz - 5], thick: 1.15, color: '#7a848e', mat: 'metal', lit: 0.5 });
        kit.beam({ from: [px, by + 34, bz - 5], to: [px + 115, by + 3, bz - 5], thick: 1.15, color: '#7a848e', mat: 'metal', lit: 0.5 });
        kit.beam({ from: [px, by + 34, bz + 5], to: [px - 115, by + 3, bz + 5], thick: 1.15, color: '#7a848e', mat: 'metal', lit: 0.5 });
        kit.beam({ from: [px, by + 34, bz + 5], to: [px + 115, by + 3, bz + 5], thick: 1.15, color: '#7a848e', mat: 'metal', lit: 0.5 });
      }
      kit.truss({ from: [-540, by, bz], to: [540, by, bz], size: 5.5, thick: 0.75, color: '#7c8690', mat: 'metal' });
    }
  },
};
