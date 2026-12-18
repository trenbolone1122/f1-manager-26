// Procedural Start Gantry, FIA 5-Pod Start Light Rig, and Overhead Sponsor Banner Gantries.
//
// Alignment with js/scenery/structures.js and js/drive/world/kit/colliders.js:
//   Start gantry frame F: X = +N across track, Y = +up, Z = -T (facing oncoming cars on the grid).
//   - start_gantry_tower:  0..7.56 m tapered 4-chord open-web steel lattice mast on bolted base plate,
//                          chamfered concrete footing with crash protection, IP66 control cabinet & caged ladder
//   - start_gantry_span:   4.0 m modular Warren steel box truss (X in [-2, +2], Y in [6.38, 7.44], Z in [-0.27, +0.27]),
//                          node gussets, bolted end splice flanges, drip coping, soffit rail, cable tray, catwalk & LED wash lights,
//                          leaving Z = ±0.33, Y = 6.47..7.33 clear for framed partner fascia panels
//   - start_light_rig:     5-pod FIA start light assembly suspended on braced hanger truss (X pitch 1.12 m),
//                          aligned so structures.js dynamic red lamps at Z = +0.435, Y = 5.35 & 5.94 glow
//                          inside machined bezel rings & sculpted double-sided anti-glare visors
//   - banner_gantry_tower / banner_gantry_span: 6.66..8.76 m overhead straight sponsor bridge.
import { CHANNEL } from './ids.js';
import {
  PropKit, PAL, basePlate, ladder,
  taperedTruss, gussetPlate, cableTray, fasciaWashLight,
} from './propkit.js';

function buildGantryTower(lod, { topY = 7.56, widthX = 0.78, depthZ = 0.74, isStart = false, seed = 191 } = {}) {
  const k = new PropKit(lod, seed);
  const m = k.mark();

  // Keep base concrete plinth & lower pier strictly inside colliders.js emitGantryTower envelope
  // (<= widthX * 0.64) so Albert Park pit-lane clearance and wall margins remain unchanged.
  const fx = widthX * 0.64;
  const fz = depthZ * 0.64;
  const crownTop = topY + (isStart ? 0.92 : 1.20);

  // Stepped chamfered reinforced-concrete foundation plinth extending to y = -2.8 m for sloped circuit verges
  k.concrete(PAL.concrete, 0, 0.36).occ(0.90);
  k.box(-fx, -2.8, -fz, fx, 0.42, fz, { r: 0.015 });
  // Grouted chamfered cap collar & reveal groove
  k.concrete(PAL.concreteLight, 0, 0.24).occ(0.95);
  k.box(-fx * 0.92, 0.42, -fz * 0.92, fx * 0.92, 0.52, fz * 0.92, { r: 0.012 });

  // High-visibility FIA crash-protection corner bumper guards bolted to the plinth (LOD0/LOD1)
  if (k.mid) {
    const gx = fx + 0.012, gz = fz + 0.012;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        k.steel(PAL.yellow, 0.46, 0.14).occ(0.92);
        k.box(sx * (fx - 0.14), 0.08, sz * (fz - 0.03), sx * gx, 0.24, sz * gz, { r: 0.004 });
        k.box(sx * (fx - 0.03), 0.08, sz * (fz - 0.14), sx * gx, 0.24, sz * gz, { r: 0.004 });
        k.steel(PAL.charcoal, 0.50, 0.10).occ(0.86);
        k.box(sx * (fx - 0.14), 0.24, sz * (fz - 0.03), sx * gx, 0.38, sz * gz, { r: 0.004 });
        k.box(sx * (fx - 0.03), 0.24, sz * (fz - 0.14), sx * gx, 0.38, sz * gz, { r: 0.004 });
      }
    }
  }

  // Heavy galvanized steel bolted base plate
  k.bare(2, 0.42, PAL.galv).occ(0.94);
  const bpW = Math.max(widthX, depthZ) * 1.12;
  basePlate(k, 0, 0.52, 0, bpW, 0.048);

  // Solid architectural dark-anthracite clad lower tower pier shroud (y = 0.56..2.62 m)
  // Strictly inside collider bounds; grounds the tower visually at 150-400 m across LOD0/LOD1/LOD2.
  const pierX = widthX * 0.59, pierZ = depthZ * 0.58;
  const pierTop = 2.62;
  k.steel(PAL.graphite, 0.38, 0.14).occ(0.92);
  k.box(-pierX, 0.56, -pierZ, pierX, pierTop, pierZ, { r: 0.012 });
  // Brushed metallic architectural collar & horizontal reveal bands on lower pier
  k.bare(2, 0.42, PAL.galv).occ(0.94);
  k.box(-pierX * 1.04, pierTop - 0.12, -pierZ * 1.04, pierX * 1.04, pierTop + 0.04, pierZ * 1.04, { r: 0.006 });
  if (k.mid) {
    k.steel(PAL.steelMid, 0.42, 0.14).occ(0.90);
    k.box(-pierX * 1.02, 1.48, -pierZ * 1.02, pierX * 1.02, 1.56, pierZ * 1.02, { r: 0.004 });
    // Corner vertical flange bumper ribs framing the lower pier
    k.steel(PAL.steelDark, 0.44, 0.12).occ(0.88);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        k.box(sx * (pierX - 0.08), 0.58, sz * (pierZ - 0.08), sx * (pierX + 0.025), pierTop - 0.12, sz * (pierZ + 0.025), { r: 0.004 });
      }
    }
  }

  // Full-width muscular upper steel portal lattice shaft (y = 2.66..topY - 0.16)
  // Two-tone industrial contrast: dark-anthracite outer portal H-flanges (pop against bright sky)
  // + satin-metallic inner Warren lattice & diaphragm collars (pop against dark forest & night!).
  const w0 = widthX * 1.16, d0 = depthZ * 1.12;
  const w1 = widthX * 1.12, d1 = depthZ * 1.08;
  const shaftY0 = pierTop + 0.04;
  const shaftY1 = topY - 0.16;

  k.steel(PAL.steelLight, 0.34, 0.14).occ(0.95);
  if (k.mid) {
    const nBays = k.near ? Math.max(5, Math.round((shaftY1 - shaftY0) / 0.92)) : 4;
    taperedTruss(k, [0, shaftY0, 0], [0, shaftY1, 0], w0, d0, w1, d1, nBays, {
      up: [0, 0, 1],
      chordR0: 0.090,
      chordR1: 0.084,
      webR: 0.052,
      nodePlates: k.near,
      bolts: k.near,
    });
    // Heavy dark-anthracite outer vertical steel H-flange plates along left/right portal edges + satin metallic collars
    k.steel(PAL.graphite, 0.36, 0.14).occ(0.92);
    for (const sx of [-1, 1]) {
      k.bar(
        [sx * w0 * 0.49, shaftY0, 0],
        [sx * w1 * 0.49, shaftY1, 0],
        0.16, d0 * 0.78, { r: 0.004 },
      );
    }
    const nCollars = k.near ? 3 : 2;
    k.bare(2, 0.38, PAL.steelBright).occ(0.94);
    for (let ci = 1; ci <= nCollars; ci++) {
      const t = ci / (nCollars + 1);
      const cy = shaftY0 + (shaftY1 - shaftY0) * t;
      const cw = (w0 + (w1 - w0) * t) * 0.58;
      const cd = (d0 + (d1 - d0) * t) * 0.56;
      k.box(-cw, cy - 0.10, -cd, cw, cy + 0.10, cd, { r: 0.004 });
    }
  } else {
    // LOD2: bold twin-column dark steel portal pylon + satin metallic collars & X-bracing (<= 180 tris total!)
    k.steel(PAL.graphite, 0.38, 0.14).occ(0.94);
    for (const sx of [-1, 1]) {
      k.bar(
        [sx * w0 * 0.43, shaftY0, 0],
        [sx * w1 * 0.43, shaftY1, 0],
        0.24, d0 * 0.86, { r: 0 },
      );
    }
    k.steel(PAL.steelLight, 0.36, 0.14).occ(0.94);
    for (const t of [0.30, 0.65]) {
      const cy = shaftY0 + (shaftY1 - shaftY0) * t;
      const cw = (w0 + (w1 - w0) * t) * 0.54;
      const cd = (d0 + (d1 - d0) * t) * 0.50;
      k.box(-cw, cy - 0.11, -cd, cw, cy + 0.11, cd, { r: 0 });
    }
    k.bar([-w0 * 0.38, shaftY0 + 0.15, 0], [w1 * 0.38, shaftY1 - 0.25, 0], 0.14, d0 * 0.46, { r: 0 });
    k.bar([w0 * 0.38, shaftY0 + 0.15, 0], [-w1 * 0.38, shaftY1 - 0.25, 0], 0.14, d0 * 0.46, { r: 0 });
  }

  // Deep architectural portal head-frame capital & crown pylon framing the span's upper crown truss
  // Strictly overhead (y >= topY - 2.35 m, >= 5.2 m above ground)
  const capX = w1 * 0.72, capZ = d1 * 0.68;
  k.steel(PAL.graphite, 0.36, 0.14).occ(0.95);
  k.box(-capX, topY - 0.30, -capZ, capX, crownTop + 0.08, capZ, { r: 0.010 });
  // Satin metallic architectural crown cornice cap
  k.bare(2, 0.38, PAL.galv).occ(0.96);
  k.box(-capX * 1.08, crownTop + 0.08, -capZ * 1.08, capX * 1.08, crownTop + 0.18, capZ * 1.08, { r: 0.005 });

  // Bold 45-degree flared steel portal knee-brace haunches extending ±1.28 m into the span underside (ALL LODs!)
  // Gives unmistakable architectural GP portal silhouette at 150-400 m in chase and telephoto TV cams.
  const haunchY0 = topY - (isStart ? 1.85 : 2.30);
  const haunchY1 = topY - (isStart ? 0.18 : 0.26);
  const haunchOut = isStart ? 1.08 : 1.28;
  k.steel(PAL.graphite, 0.38, 0.14).occ(0.92);
  for (const sx of [-1, 1]) {
    if (k.mid) {
      // Twin diagonal steel box-section haunch struts front & rear + central solid web gusset rib
      k.bar([sx * w1 * 0.42, haunchY0, -d1 * 0.32], [sx * haunchOut, haunchY1, -d1 * 0.32], 0.14, 0.14, { r: 0.004 });
      k.bar([sx * w1 * 0.42, haunchY0, d1 * 0.32], [sx * haunchOut, haunchY1, d1 * 0.32], 0.14, 0.14, { r: 0.004 });
      k.steel(PAL.steelMid, 0.40, 0.14).occ(0.88);
      k.bar([sx * w1 * 0.45, haunchY0 + 0.35, 0], [sx * (haunchOut * 0.84), haunchY1, 0], 0.10, d1 * 0.56, { r: 0 });
      k.steel(PAL.graphite, 0.38, 0.14).occ(0.92);
    } else {
      // LOD2: single solid dark-steel portal knee-brace haunch beam per side (12 tris each)
      k.bar([sx * w1 * 0.40, haunchY0, 0], [sx * haunchOut, haunchY1, 0], 0.20, d1 * 0.68, { r: 0 });
    }
  }

  if (k.mid) {
    // Bolted front & rear head-frame splice gusset plates
    k.bare(2, 0.42, PAL.galv).occ(0.92);
    gussetPlate(k, 0, topY + 0.10, capZ + 0.018, capX * 1.62, 0.42, 0.032, { bolts: k.near, boltAxis: 'z', boltSign: 1 });
    gussetPlate(k, 0, topY + 0.10, -capZ - 0.018, capX * 1.62, 0.42, 0.032, { bolts: k.near, boltAxis: 'z', boltSign: -1 });

    // Trackside IP66 weatherproof electrical / timing control cabinet & armored vertical cable conduit
    // Tucked flush onto the rear face of the lower pier (strictly within X footprint!)
    const cabY0 = 0.88, cabY1 = 1.98;
    const cabZ0 = pierZ - 0.02, cabZ1 = pierZ + 0.18;
    k.steel(PAL.steelLight, 0.42, 0.12).occ(0.90);
    k.box(-0.26, cabY0, cabZ0, 0.26, cabY1, cabZ1, { r: 0.008 });
    if (k.near) {
      k.steel(PAL.steelDark, 0.48, 0.10).occ(0.84);
      k.box(-0.22, cabY0 + 0.06, cabZ1 - 0.004, 0.22, cabY1 - 0.06, cabZ1 + 0.014, { r: 0.003 });
      k.bare(2, 0.34, PAL.steelBright).occ(0.96);
      k.box(0.14, cabY0 + 0.42, cabZ1 + 0.012, 0.18, cabY0 + 0.60, cabZ1 + 0.036, { r: 0.002 });
      k.steel(PAL.yellow, 0.44, 0.08).occ(0.95);
      k.box(-0.07, cabY1 - 0.26, cabZ1 + 0.012, 0.07, cabY1 - 0.15, cabZ1 + 0.022, { r: 0 });
      k.bare(2, 0.46, PAL.galv).occ(0.88);
      for (const cx of [-0.12, 0.12]) {
        k.cyl([cx, cabY1, cabZ0 + 0.04], [cx, topY - 0.24, d1 * 0.44], 0.024, 0.024, 6);
      }
      // Rooftop safety access grab-rails & compact amber warning beacon atop crown
      k.bare(2, 0.44, PAL.galv).occ(0.94);
      for (const sx of [-1, 1]) {
        k.bar([sx * (capX * 0.82), crownTop + 0.16, -capZ * 0.72], [sx * (capX * 0.82), crownTop + 0.88, -capZ * 0.72], 0.028, 0.028, { r: 0 });
        k.bar([sx * (capX * 0.82), crownTop + 0.88, -capZ * 0.72], [sx * (capX * 0.82), crownTop + 0.88, capZ * 0.15], 0.028, 0.028, { r: 0 });
      }
      k.steel(PAL.graphite, 0.40, 0.08).occ(0.92);
      k.cyl([0, crownTop + 0.17, 0], [0, crownTop + 0.29, 0], 0.085, 0.076, 8, { capB: true });
      k.lens([1.0, 0.56, 0.08], 0.48, CHANNEL.ALWAYS).occ(1.0);
      k.cyl([0, crownTop + 0.29, 0], [0, crownTop + 0.44, 0], 0.068, 0.052, 8, { capB: true });
    }

    // Vertical galvanized maintenance ladder with safety cage on rear face (-Z)
    const ladZ = -d0 * 0.54;
    ladder(k, 0, 0.52, topY + 0.15, ladZ, [0, 0, -1], { width: 0.40, cage: true });
    if (k.near) {
      k.bare(2, 0.48, PAL.galv).occ(0.90);
      for (let by = 1.6; by < topY - 0.5; by += 1.6) {
        const curZ = by < pierTop ? -pierZ : -d0 * 0.50;
        for (const sx of [-0.20, 0.20]) {
          k.bar([sx, by, curZ], [sx, by, ladZ], 0.022, 0.026, { r: 0 });
        }
      }
      const cY0 = 2.80, cY1 = topY - 0.05;
      if (cY1 > cY0 + 1.0) {
        for (const ang of [-Math.PI * 0.34, 0, Math.PI * 0.34]) {
          const sx = 0.38 * Math.sin(ang);
          const sz = ladZ - (0.38 * Math.cos(ang) + 0.32);
          k.bar([sx, cY0, sz], [sx, cY1, sz], 0.018, 0.010, { r: 0 });
        }
      }
    }
  }

  // Ground-contact AO & splash grime at concrete base
  k.ground(m, 1.35, 0.46, 0);
  return k;
}

// 4.0 m modular open-web Warren box truss cross-track bridge span (scales cleanly along X).
// Deep lower box-girder soffit + exposed sky-lit overhead crown truss above the sponsor fascia
// preserve unmistakable 3D bridge depth & steel truss silhouette at 150-400 m across LOD0/LOD1/LOD2.
function buildGantrySpan(lod, { y0 = 6.38, y1 = 7.44, depthZ = 0.54, isStart = false, seed = 197 } = {}) {
  const k = new PropKit(lod, seed);
  const span = 4.0, hw = span * 0.5;
  const ym = 0.5 * (y0 + y1), h = y1 - y0;
  const hz = depthZ * 0.5;

  // Exposed overhead crown truss height above sign fascia (clears sign boards at Z = ±0.34 completely!)
  const crownH = isStart ? 0.90 : 1.18;
  const crownY0 = y1 + 0.02;
  const crownY1 = y1 + crownH;
  const hoodZ = isStart ? 0.48 : 0.54;   // 0.96..1.08 m deep architectural girder & crown hood!
  const soffitY0 = isStart ? y0 - 0.04 : y0 - 0.44; // banner belly 6.22..6.68 m; start stays >= 6.34 m above light rig!

  // 1. Main 3D open-web Warren steel truss core (Z in [-depthZ/2, +depthZ/2], behind sign panels at ±0.33 / ±0.34)
  k.steel(PAL.steelDark, 0.38, 0.14).occ(0.94);
  if (k.mid) {
    taperedTruss(k, [-hw, ym, 0], [hw, ym, 0], depthZ, h, depthZ, h, k.near ? 3 : 2, {
      up: [0, 1, 0],
      chordR0: 0.078,
      chordR1: 0.078,
      webR: 0.050,
      nodePlates: k.near,
      bolts: k.near,
    });

    // Module-end heavy bolted splice portal collars (x = ±1.95 m) spanning full girder + crown height
    k.steel(PAL.graphite, 0.36, 0.14).occ(0.92);
    for (const sx of [-1, 1]) {
      const ex = sx * (hw - 0.04);
      k.box(ex - 0.045, soffitY0, -hz - 0.04, ex + 0.045, crownY1, hz + 0.04, { r: 0.003 });
      if (k.near) {
        k.bare(2, 0.44, PAL.galv).occ(0.90);
        for (const sy of [y0 + 0.10, y1 - 0.10]) {
          gussetPlate(k, ex, sy, hz + 0.042, 0.16, 0.16, 0.022, { bolts: true, boltAxis: 'z', boltSign: 1 });
          gussetPlate(k, ex, sy, -hz - 0.042, 0.16, 0.16, 0.022, { bolts: true, boltAxis: 'z', boltSign: -1 });
        }
      }
    }

    // Horizontal dark-steel sign-support Z-purlin rails on front & rear faces (strictly inside sign planes)
    const pz = hz + 0.024;
    k.steel(PAL.graphite, 0.44, 0.10).occ(0.84);
    for (const py of [y0 + h * 0.25, y0 + h * 0.75]) {
      k.box(-hw, py - 0.036, pz - 0.018, hw, py + 0.036, pz + 0.018, { r: 0 });
      k.box(-hw, py - 0.036, -pz - 0.018, hw, py + 0.036, -pz + 0.018, { r: 0 });
    }
  } else {
    // LOD2 central truss core: thick dark-steel end vertical frames + bold Warren diagonals
    k.steel(PAL.steelDark, 0.40, 0.14).occ(0.92);
    for (const sx of [-1, 1]) {
      const ex = sx * (hw - 0.06);
      k.box(ex - 0.07, soffitY0, -hz * 0.92, ex + 0.07, crownY1, hz * 0.92, { r: 0 });
    }
    k.bar([-hw, y0 + 0.08, 0], [0, y1 - 0.08, 0], 0.15, depthZ * 0.78, { r: 0 });
    k.bar([0, y1 - 0.08, 0], [hw, y0 + 0.08, 0], 0.15, depthZ * 0.78, { r: 0 });
  }

  // 2. Deep Dark-Anthracite Lower Structural Box-Girder Belly (1.04 m deep on banner, ALL LODs!)
  // Replaces thin underside plank with solid shadowed box-girder mass readable from 150-400 m.
  k.steel(PAL.graphite, 0.40, 0.12).occ(0.72);
  k.box(-hw, soffitY0, -hoodZ, hw, y0 + 0.04, hoodZ, { r: 0.006 });
  // Crisp satin metallic lower accent bead & underside structural coffer ribs
  if (k.mid) {
    k.bare(2, 0.40, PAL.galv).occ(0.86);
    k.box(-hw, soffitY0 - 0.028, -hoodZ * 1.03, hw, soffitY0 + 0.032, hoodZ * 1.03, { r: 0.003 });
    if (k.near) {
      k.steel(PAL.charcoal, 0.48, 0.08).occ(0.58);
      for (const rx of [-1.5, -0.5, 0.5, 1.5]) {
        k.box(rx - 0.055, soffitY0 - 0.07, -hoodZ * 0.94, rx + 0.055, soffitY0, hoodZ * 0.94, { r: 0 });
      }
      if (isStart) {
        k.steel(PAL.steelMid, 0.40, 0.10).occ(0.84);
        k.box(-0.32, soffitY0 - 0.06, -0.10, 0.32, soffitY0, 0.10, { r: 0.003 });
      }
    }
  }

  // 3. Exposed Sky-Lit Overhead Architectural Crown Truss ABOVE the banner fascia (ALL LODs!)
  // Projects cleanly to ±hoodZ (1.0 m deep) and rises +0.84..1.00 m above the sponsor board so
  // even a full-width yellow/red sponsor panel ALWAYS carries a deep open steel bridge truss crown.
  const midHoodTop = crownY0 + 0.20;
  const topChordBot = crownY1 - 0.20;
  const crownZ = hoodZ * 0.88;

  // Lower crown visor hood overhang (casts strong shadow reveal across top of sponsor boards)
  k.steel(PAL.graphite, 0.34, 0.12).occ(0.95);
  k.box(-hw, crownY0, -hoodZ, hw, midHoodTop, hoodZ, { r: 0.005 });

  // Continuous heavy upper portal crown chord beam + brushed aluminum weather cap
  k.steel(PAL.graphite, 0.34, 0.14).occ(0.96);
  k.box(-hw, topChordBot, -crownZ, hw, crownY1, crownZ, { r: 0.005 });
  if (k.mid) {
    k.bare(2, 0.36, PAL.steelBright).occ(0.98);
    k.box(-hw, crownY1, -crownZ * 0.92, hw, crownY1 + 0.045, crownZ * 0.92, { r: 0.003 });
  }

  // Open sky-lit Warren diagonal truss web bars inside the exposed crown bay (midHoodTop .. topChordBot)
  // Two-tone satin steel diagonals against dark-anthracite chords read against BOTH bright sky & dark foliage/night!
  k.steel(PAL.steelMid, 0.34, 0.14).occ(0.94);
  if (k.mid) {
    const cBays = k.near ? 3 : 2;
    const step = span / cBays;
    for (let i = 0; i < cBays; i++) {
      const x0 = -hw + i * step;
      const x1 = x0 + step;
      const upDir = (i % 2) === 0;
      const ya = upDir ? midHoodTop - 0.02 : topChordBot + 0.02;
      const yb = upDir ? topChordBot + 0.02 : midHoodTop - 0.02;
      // Front & rear exposed diagonal steel struts
      for (const cz of [-crownZ * 0.82, crownZ * 0.82]) {
        k.bar([x0, ya, cz], [x1, yb, cz], 0.132, 0.132, { r: 0.003 });
      }
      // Intermediate transverse tie portal vertical + cross-strut
      if (i > 0) {
        k.bar([x0, midHoodTop, -crownZ * 0.82], [x0, topChordBot, -crownZ * 0.82], 0.115, 0.115, { r: 0 });
        k.bar([x0, midHoodTop, crownZ * 0.82], [x0, topChordBot, crownZ * 0.82], 0.115, 0.115, { r: 0 });
        if (k.near) {
          k.bar([x0, topChordBot - 0.02, -crownZ * 0.82], [x0, topChordBot - 0.02, crownZ * 0.82], 0.085, 0.085, { r: 0 });
        }
      }
    }
  } else {
    // LOD2: bold twin V-diagonals spanning the full exposed crown bay (24 tris, crisp at 400 m!)
    k.bar([-hw, midHoodTop, 0], [0, topChordBot, 0], 0.165, crownZ * 1.48, { r: 0 });
    k.bar([0, topChordBot, 0], [hw, midHoodTop, 0], 0.165, crownZ * 1.48, { r: 0 });
  }

  // 4. Full-length galvanized technician catwalk, outrigger brackets, kickplate, railings & cable tray (rear -Z)
  if (k.mid) {
    const walkZ0 = -hoodZ - 0.62;
    const walkZ1 = -hoodZ - 0.04;
    const railZ = walkZ0 + 0.03;

    k.bare(2, 0.44, PAL.galv).occ(0.86);
    for (const bx of [-1.45, 0.0, 1.45]) {
      k.bar([bx, y0 + 0.02, -hoodZ], [bx, y0 + 0.02, walkZ0], 0.052, 0.060, { r: 0 });
      if (k.near) {
        k.bar([bx, soffitY0 + 0.06, -hoodZ], [bx, y0 + 0.02, walkZ0 + 0.10], 0.036, 0.036, { r: 0 });
      }
    }

    k.bare(2, 0.52, PAL.galv).occ(0.82);
    k.box(-hw, y0 + 0.04, walkZ0, hw, y0 + 0.088, walkZ1, { r: 0 });
    k.steel(PAL.steelMid, 0.46, 0.14).occ(0.88);
    k.box(-hw, y0 + 0.088, walkZ0, hw, y0 + 0.20, walkZ0 + 0.026, { r: 0 });

    if (k.near) {
      k.bare(2, 0.44, PAL.galv).occ(0.92);
      k.cyl([-hw, y0 + 1.06, railZ], [hw, y0 + 1.06, railZ], 0.022, 0.022, 6);
      k.cyl([-hw, y0 + 0.58, railZ], [hw, y0 + 0.58, railZ], 0.018, 0.018, 6);
      for (const px of [-1.80, -0.60, 0.60, 1.80]) {
        k.bar([px, y0 + 0.08, railZ], [px, y0 + 1.08, railZ], 0.034, 0.034, { r: 0 });
      }
    }

    cableTray(k, [-hw, y0 + 0.18, -hoodZ - 0.16], [hw, y0 + 0.18, -hoodZ - 0.16], 0.22);

    // Overhead cantilevered LED fascia wash luminaires illuminating front (+Z) & rear (-Z) sponsor boards
    for (const lx of [-1.05, 1.05]) {
      fasciaWashLight(k, lx, midHoodTop - 0.02, hoodZ - 0.02, 1, { reach: 0.62, width: 0.48, drop: 0.07 });
    }
    if (k.near) {
      fasciaWashLight(k, 0, midHoodTop - 0.02, -hoodZ + 0.02, -1, { reach: 0.58, width: 0.46, drop: 0.07 });
    }
  }

  return k;
}

// FIA 5-Pod Start Light Rig suspended beneath the start gantry truss.
// Exact alignment with structures.js setStartLights() and colliders.js emitStartLightRig():
//   - 5 pods at x = (p - 2) * 1.12 (p = 0..4), total X inside [-2.82, +2.82]
//   - Housing spans y = 5.00..6.34, z = -0.22..+0.36 (leaving dynamic red lamps at z = +0.435, y = 5.35 & 5.94 clear)
//   - Machined circular lamp bezels + sculpted double-sided anti-glare visors projecting to z = +0.66.
function buildStartLightRig(lod, seed = 211) {
  const k = new PropKit(lod, seed);
  const pitch = 1.12, pw = 0.66, y0 = 5.00, y1 = 6.34;
  const barX0 = -2 * pitch - 0.56, barX1 = 2 * pitch + 0.56; // [-2.80, +2.80] inside collider [-2.82, +2.82]

  // Upper structural tubular steel carrier cradle & heavy bolted truss hanger clamps
  k.steel(PAL.steelDark, 0.36, 0.12).occ(0.92);
  k.box(barX0, y1 - 0.04, -0.18, barX1, y1 + 0.08, 0.14, { r: 0.005 });
  k.bare(2, 0.42, PAL.galv).occ(0.95);
  for (const sx of [barX0 + 0.22, -pitch, 0, pitch, barX1 - 0.22]) {
    k.cyl([sx, y1 + 0.06, -0.08], [sx, 6.42, -0.08], 0.030, 0.030, k.n(6, 4));
    k.cyl([sx, y1 + 0.06, 0.08], [sx, 6.42, 0.08], 0.030, 0.030, k.n(6, 4));
    if (k.near) {
      // Bolted U-clamp saddle gripping start gantry underside
      k.box(sx - 0.09, 6.34, -0.16, sx + 0.09, 6.42, 0.16, { r: 0.003 });
    }
  }
  // Diagonal sway-brace struts stabilizing the hanging cradle against wind load
  if (k.mid) {
    k.bare(2, 0.46, PAL.galv).occ(0.90);
    for (const sx of [-1, 1]) {
      k.bar([sx * (pitch * 1.5), y1 + 0.06, 0], [sx * (pitch * 1.15), 6.42, 0], 0.024, 0.024, { r: 0 });
      k.bar([sx * (pitch * 0.5), y1 + 0.06, 0], [sx * (pitch * 0.85), 6.42, 0], 0.024, 0.024, { r: 0 });
    }
  }
  // Lower horizontal structural tie-bar linking all 5 pods cleanly behind the rear face
  if (k.mid) {
    k.steel(PAL.steelMid, 0.40, 0.12).occ(0.88);
    k.box(barX0 + 0.20, y0 + 0.12, -0.26, barX1 - 0.20, y0 + 0.20, -0.20, { r: 0.003 });
  }

  // 5 sculpted FIA start-light pods
  for (let p = 0; p < 5; p++) {
    const cx = (p - 2) * pitch;

    // Chamfered matte-graphite carbon/aluminum weatherproof pod enclosure
    k.steel(PAL.graphite, 0.42, 0.10).occ(0.92);
    k.box(cx - pw * 0.5, y0, -0.22, cx + pw * 0.5, y1, 0.36, { r: 0.014 });

    // Anodized satin-aluminum front perimeter flange frame around optical faceplate (LOD0/LOD1)
    if (k.mid) {
      k.bare(2, 0.36, PAL.steelBright).occ(0.94);
      const bx0 = cx - pw * 0.48, bx1 = cx + pw * 0.48;
      k.box(bx0, y1 - 0.045, 0.355, bx1, y1 - 0.005, 0.382, { r: 0.002 });
      k.box(bx0, y0 + 0.005, 0.355, bx1, y0 + 0.045, 0.382, { r: 0.002 });
      k.box(bx0, y0 + 0.04, 0.355, bx0 + 0.04, y1 - 0.04, 0.382, { r: 0.002 });
      k.box(bx1 - 0.04, y0 + 0.04, 0.355, bx1, y1 - 0.04, 0.382, { r: 0.002 });
    }

    // Matte-black recessed anti-reflective optical faceplate (z = 0.366) behind dynamic red lamps (z = 0.435)
    k.rubber(PAL.rubber, 0.88, 0).occ(0.70);
    k.quad(
      [cx - pw * 0.43, y0 + 0.045, 0.366],
      [cx + pw * 0.43, y0 + 0.045, 0.366],
      [cx + pw * 0.43, y1 - 0.045, 0.366],
      [cx - pw * 0.43, y1 - 0.045, 0.366],
    );

    // Sculpted double-sided anti-glare sun visors & machined circular lamp retainer bezels
    if (k.mid) {
      const rHood = 0.242;
      const segs = k.n(12, 6);
      for (const ly of [5.35, 5.94]) {
        // Machined dark-metallic circular lens bezel ring + deep dark unlit LED matrix dish (LOD0)
        // Sits at z = 0.368..0.398 so dynamic red lamps at z = 0.435 stay 100% proud & visible!
        if (k.near) {
          k.steel(PAL.steelMid, 0.38, 0.08).occ(0.86);
          const ringSegs = 12;
          const rIn = 0.185, rOut = 0.222;
          const rA = [], rB = [];
          for (let i = 0; i <= ringSegs; i++) {
            const a = (i / ringSegs) * Math.PI * 2;
            rA.push([cx + Math.cos(a) * rOut, ly + Math.sin(a) * rOut, 0.370]);
            rB.push([cx + Math.cos(a) * rIn, ly + Math.sin(a) * rIn, 0.394]);
          }
          k.loft([rA, rB], { crease: 60 });
        }

        // Half-cylindrical upper anti-glare visor hood (open underneath so driver sightline is 100% clear)
        k.steel(PAL.charcoal, 0.46, 0.08).occ(0.84);
        const zBack = 0.35, zTipTop = 0.66, zTipSide = 0.48;
        const row0 = [], row1 = [];
        for (let i = 0; i <= segs; i++) {
          const ang = (i / segs) * Math.PI;
          const ca = Math.cos(ang), sa = Math.sin(ang);
          const zTip = zTipSide + (zTipTop - zTipSide) * sa;
          row0.push([cx + ca * rHood, ly + sa * rHood, zBack]);
          row1.push([cx + ca * rHood, ly + sa * rHood, zTip]);
        }
        const hm = k.mark();
        k.loft([row0, row1], { crease: 50 });
        if (k.near) k.twoSided(hm, (kk) => kk.rubber(PAL.rubber, 0.88, 0).occ(0.52), 0.013);
      }

      // FIA green/blue abort-start LED matrix strip bar & top brow lip at crown of each pod
      if (k.near) {
        k.steel(PAL.charcoal, 0.48, 0.08).occ(0.82);
        k.box(cx - 0.22, y1 - 0.065, 0.36, cx + 0.22, y1 - 0.045, 0.44, { r: 0 });
        k.lens([0.14, 0.36, 0.22], 0.15, CHANNEL.ALWAYS).occ(0.88);
        k.box(cx - 0.20, y1 - 0.115, 0.365, cx + 0.20, y1 - 0.065, 0.392, { r: 0.002 });
        // Rear inspection hatch cover + bolted vertical side cooling ribs
        k.steel(PAL.steelDark, 0.46, 0.10).occ(0.84);
        k.box(cx - 0.22, y0 + 0.18, -0.245, cx + 0.22, y1 - 0.18, -0.215, { r: 0.004 });
      }
    }
  }

  // Rear waterproof IP66 start-control junction cabinets, armored cable harness & broadcast start-line cameras
  if (k.near) {
    // Central IP66 control cabinet with vertical heat-sink cooling fins
    k.steel(PAL.steelMid, 0.44, 0.14).occ(0.88);
    k.box(-0.46, y0 + 0.32, -0.44, 0.46, y1 - 0.32, -0.22, { r: 0.008 });
    k.steel(PAL.steelDark, 0.48, 0.10).occ(0.80);
    for (let fx = -0.36; fx <= 0.361; fx += 0.12) {
      k.box(fx - 0.012, y0 + 0.38, -0.465, fx + 0.012, y1 - 0.38, -0.435, { r: 0 });
    }
    // Armored horizontal telemetry conduit + vertical riser harness up to gantry cable tray
    k.bare(2, 0.46, PAL.galv).occ(0.86);
    k.cyl([barX0 + 0.32, y1 - 0.16, -0.26], [barX1 - 0.32, y1 - 0.16, -0.26], 0.026, 0.026, 6);
    k.cyl([0.22, y1 - 0.32, -0.30], [0.22, 6.42, -0.30], 0.024, 0.024, 6);
    k.cyl([-0.22, y1 - 0.32, -0.30], [-0.22, 6.42, -0.30], 0.024, 0.024, 6);

    // Twin overhead broadcast start-line camera pods mounted on the outer cradle wings (inside ±2.80 m!)
    for (const sx of [-1, 1]) {
      const camX = sx * (2 * pitch + 0.44); // ±2.68 m
      k.steel(PAL.white, 0.34, 0.06).occ(0.94);
      k.box(camX - 0.09, y1 - 0.24, -0.14, camX + 0.09, y1 - 0.04, 0.22, { r: 0.008 });
      k.steel(PAL.charcoal, 0.40, 0.06).occ(0.84);
      k.cyl([camX, y1 - 0.14, 0.21], [camX, y1 - 0.14, 0.30], 0.056, 0.064, 8, { capB: true });
      // Telemetry whip antenna
      k.bare(2, 0.36, PAL.steelBright).occ(0.96);
      k.cyl([camX, y1 - 0.04, -0.06], [camX, y1 + 0.36, -0.06], 0.007, 0.004, 5);
    }
  }

  return k;
}

export const GANTRY_SPECS = {
  start_gantry_tower: {
    category: 'gantries',
    build: (lod) => buildGantryTower(lod, { topY: 7.56, widthX: 0.78, depthZ: 0.74, isStart: true, seed: 191 }),
  },
  start_gantry_span: {
    category: 'gantries',
    length: 4.0,
    build: (lod) => buildGantrySpan(lod, { y0: 6.38, y1: 7.44, depthZ: 0.54, isStart: true, seed: 197 }),
  },
  start_light_rig: {
    category: 'gantries',
    build: (lod) => buildStartLightRig(lod, 211),
  },
  banner_gantry_tower: {
    category: 'gantries',
    build: (lod) => buildGantryTower(lod, { topY: 8.85, widthX: 0.72, depthZ: 0.68, seed: 223 }),
  },
  banner_gantry_span: {
    category: 'gantries',
    length: 4.0,
    build: (lod) => buildGantrySpan(lod, { y0: 6.66, y1: 8.76, depthZ: 0.56, isStart: false, seed: 229 }),
  },
};
