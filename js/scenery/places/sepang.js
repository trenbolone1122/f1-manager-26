// Sepang International Circuit: soaring cable-stayed hibiscus-petal tensile canopies with
// radial tension masts, flying struts & cantilevered VIP mall balconies, iconic ribbed
// umbrella race-control tower with multi-tier glazed decks, and tropical modernist paddock villas.
import { localFrame, matOf, roofPlant } from '../landmark-kit.js';

function safePlace(ctx, x, z, r) {
  return ctx.clearOfTrack(x, z, r, 4);
}

function reserveRect(kit, x, z, w, d, rot, pad = 16.5) {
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
}

// -----------------------------------------------------------------------------
// 1. Sculpted double-curved white hibiscus-petal tensile canopy unit with:
//    - Twin soaring cable-stayed steel mast towers (39m) with spreader arms & crowns
//    - 3D radial stainless tension cables, ridge catenaries & scalloped edge cables
//    - Flying compression struts & collar rings lifting the sculpted PTFE petals
//    - Underside arched steel purlin ribs & central translucent skylight ridge
//    - Two-storey glazed concourse mall with projecting cantilevered VIP balconies,
//      glass balustrades, dark aluminium mullions, and tropical louver sun-shades
// -----------------------------------------------------------------------------
function buildHibiscusCanopyUnit(kit, x, z, spanAlong, spanAcross, rot) {
  const isLow = kit.quality === 'low';
  const isHi = kit.quality === 'high';
  const mMetal = matOf(kit, 'metal');
  const mGlass = matOf(kit, 'glass');

  const baseY = kit.groundRange(x, z, spanAcross * 0.6, spanAlong * 0.8, rot).lo;
  const { pt: toW } = localFrame(x, baseY, z, rot);
  reserveRect(kit, x, z, spanAcross * 1.06, spanAlong * 1.06, rot);

  // ---- A. Two-storey glazed concourse mall & cantilevered VIP balconies under the canopy ----
  const kioskD = spanAlong * 0.56;
  const kioskW = 7.4;

  if (isLow) {
    // Lean low-tier concourse matching baseline draw-call & tri budget
    kit.box({ x, y: baseY, z, w: 7.2, d: spanAlong * 0.44, h: 7.2, rot, color: '#e6e4dc', reserve: false });
    kit.box({ x, y: baseY + 3.6, z, w: 7.5, d: spanAlong * 0.42, h: 2.6, rot, color: '#4f7f90', mat: 'glass', reserve: false });
    kit.box({ x, y: baseY + 6.9, z, w: 8.8, d: spanAlong * 0.48, h: 0.65, rot, color: '#39414b', mat: 'metal', reserve: false });
  } else {
    // Ground-level stepped stone concourse plinth & shaded open arcade colonnade
    kit.box({ x, y: baseY, z, w: kioskW + 2.4, d: kioskD + 2.0, h: 0.75, rot, color: '#c4c0b8', topColor: '#d6d2ca', reserve: false });
    // Recessed dark storefront & lobby core
    kit.box({ x, y: baseY + 0.75, z, w: kioskW - 1.4, d: kioskD - 1.4, h: 4.0, rot, color: '#2b323b', reserve: false });
    kit.box({ x, y: baseY + 0.9, z, w: kioskW - 0.8, d: kioskD - 1.0, h: 3.4, rot, color: '#3b687c', mat: mGlass, lit: 0.6, reserve: false });
    // Structural arcade piers flanking both straight-facing elevations
    const nPiers = isHi ? 7 : 5;
    for (let i = 0; i < nPiers; i++) {
      const lz = ((i / (nPiers - 1)) - 0.5) * (kioskD - 1.0);
      for (const sx of [-1, 1]) {
        const [px, py, pz] = toW(sx * (kioskW * 0.5 + 0.3), 0.75, lz);
        kit.box({ x: px, y: py, z: pz, w: 0.58, d: 0.58, h: 4.0, rot, color: '#e6e4dc', reserve: false });
      }
    }

    // Cantilevered upper VIP Hospitality Balcony deck projecting toward BOTH straights!
    const balY = baseY + 4.75;
    const balW = kioskW + 4.6;
    const balD = kioskD + 1.8;
    // Warm teak soffit underside + crisp pearl-white slab fascia + dark anodized reveal
    kit.box({ x, y: balY - 0.14, z, w: balW - 0.3, d: balD - 0.3, h: 0.18, rot, color: '#8f6e4c', reserve: false });
    kit.box({ x, y: balY, z, w: balW, d: balD, h: 0.52, rot, color: '#eef0f2', topColor: '#c4b8a6', mat: mMetal, reserve: false });
    // Diagonal steel cantilever brackets supporting the projecting VIP balconies
    for (let i = 0; i < nPiers; i++) {
      const lz = ((i / (nPiers - 1)) - 0.5) * (kioskD - 1.4);
      for (const sx of [-1, 1]) {
        kit.beam({ from: toW(sx * (kioskW * 0.5 + 0.25), 3.3, lz), to: toW(sx * (balW * 0.48), 4.75, lz), thick: 0.22, color: '#3c444f', mat: mMetal, near: true });
      }
    }
    // Continuous wrap-around tinted glass balcony balustrades + brushed stainless handrails
    const railSides = [
      { cx: balW * 0.485, cz: 0, rw: 0.10, rd: balD - 0.4 },
      { cx: -balW * 0.485, cz: 0, rw: 0.10, rd: balD - 0.4 },
      { cx: 0, cz: balD * 0.485, rw: balW - 0.4, rd: 0.10 },
      { cx: 0, cz: -balD * 0.485, rw: balW - 0.4, rd: 0.10 },
    ];
    for (const s of railSides) {
      const [rx, ry, rz] = toW(s.cx, 5.27, s.cz);
      kit.box({ x: rx, y: ry, z: rz, w: s.rw, d: s.rd, h: 0.16, rot, color: '#3b424c', mat: mMetal, near: true, reserve: false });
      kit.box({ x: rx, y: ry + 0.16, z: rz, w: s.rw, d: s.rd, h: 0.92, rot, color: '#6b9db0', mat: mGlass, near: true, reserve: false });
      kit.box({ x: rx, y: ry + 1.08, z: rz, w: s.rw + 0.04, d: s.rd + 0.04, h: 0.09, rot, color: '#dce2e8', mat: mMetal, near: true, reserve: false });
    }

    // Upper panoramic glazed VIP suite enclosure + vertical anodized mullions + horizontal tropical sun-louvers
    const suiteY = balY + 0.52;
    const suiteH = 3.85;
    kit.box({ x, y: suiteY, z, w: kioskW - 0.8, d: kioskD - 0.8, h: suiteH, rot, color: '#26303a', reserve: false });
    kit.box({ x, y: suiteY + 0.1, z, w: kioskW + 0.4, d: kioskD - 0.2, h: suiteH - 0.2, rot, color: '#457b90', mat: mGlass, lit: 0.7, reserve: false });
    const nMul = isHi ? 11 : 7;
    for (let i = 0; i <= nMul; i++) {
      const lz = ((i / nMul) - 0.5) * (kioskD - 0.4);
      for (const sx of [-1, 1]) {
        const [mx, my, mz] = toW(sx * (kioskW * 0.5 + 0.24), suiteY - baseY, lz);
        kit.box({ x: mx, y: my, z: mz, w: 0.22, d: 0.16, h: suiteH, rot, color: '#2b323b', mat: mMetal, near: true, reserve: false });
      }
    }
    // Overhanging cantilevered upper eave + projecting horizontal sun-breaker louver blades
    const roofY = suiteY + suiteH;
    kit.box({ x, y: roofY, z, w: balW + 1.2, d: balD + 0.8, h: 0.52, rot, color: '#39414b', mat: mMetal, reserve: false });
    kit.box({ x, y: roofY + 0.52, z, w: balW + 1.4, d: balD + 1.0, h: 0.26, rot, color: '#f2f5f7', mat: mMetal, reserve: false });
    for (const sx of [-1, 1]) {
      for (let b = 0; b < (isHi ? 3 : 2); b++) {
        const lx = sx * (kioskW * 0.5 + 0.9 + b * 0.55);
        kit.beam({ from: toW(lx, roofY - baseY - 0.22, -kioskD * 0.48), to: toW(lx, roofY - baseY - 0.22, kioskD * 0.48), thick: 0.10, width: 0.26, color: '#cfd6de', mat: mMetal, near: true });
      }
    }
  }

  // ---- B. Twin Soaring Cable-Stayed Steel Mast Towers (rising ABOVE canopy peaks to 38.5m!) ----
  const mastH = isLow ? 31.5 : 38.5;
  const mastColor = '#dfe4ea';
  const mastDark = '#3a424d';
  const cableColor = '#9aa4b0';

  for (const sz of [-1, 1]) {
    const mz = sz * (spanAlong * 0.34);
    const peak = toW(0, mastH, mz);
    const [mx, , mzW] = toW(0, 0, mz);
    kit.reserve({ x: mx, z: mzW, r: 4.0 });

    if (isLow) {
      kit.beam({ from: toW(-4.8, -1.5, mz - sz * 2.2), to: peak, thick: 0.72, color: '#454e59', mat: 'metal' });
      kit.beam({ from: toW(4.8, -1.5, mz - sz * 2.2), to: peak, thick: 0.72, color: '#454e59', mat: 'metal' });
      kit.beam({ from: toW(0, -1.5, mz + sz * 3.6), to: peak, thick: 0.62, color: '#454e59', mat: 'metal' });
      for (const sx of [-1, 1]) {
        kit.beam({ from: peak, to: toW(sx * (spanAcross * 0.48), 21.5, mz), thick: 0.22, color: cableColor, mat: 'metal' });
      }
      continue;
    }

    // Concrete octagonal anchor plinths for tripod legs + dark steel pin-clevis shoes
    const legs = [
      [-5.2, mz - sz * 2.0, 0.68],
      [ 5.2, mz - sz * 2.0, 0.68],
      [ 0.0, mz + sz * 4.4, 0.58],
    ];
    for (const [lx, lz, thick] of legs) {
      const [fx, fy, fz] = toW(lx, 0, lz);
      kit.cylinder({ x: fx, y: fy - 0.6, z: fz, r: 1.05, rTop: 0.85, h: 1.8, sides: 8, color: '#9c9e9c', reserve: false });
      kit.cylinder({ x: fx, y: fy + 1.2, z: fz, r: 0.62, rTop: 0.48, h: 0.6, sides: 8, color: mastDark, mat: mMetal, reserve: false });
      // Main splayed tapered tubular mast chord converging toward high crown collar (33.5m)
      kit.beam({ from: toW(lx, 1.4, lz), to: toW(lx * 0.14, 33.5, mz), thick, color: mastColor, mat: mMetal });
    }
    // Horizontal triangular ring bracing diaphragms tying the 3 legs at 10m, 18.5m, 26.5m
    for (const hFrac of [0.28, 0.54, 0.78]) {
      const hy = 1.4 + (33.5 - 1.4) * hFrac;
      const s = 1 - hFrac * 0.86;
      const pL = toW(-5.2 * s, hy, mz - sz * 2.0 * s);
      const pR = toW( 5.2 * s, hy, mz - sz * 2.0 * s);
      const pB = toW(0, hy, mz + sz * 4.4 * s);
      kit.beam({ from: pL, to: pR, thick: 0.28, color: mastDark, mat: mMetal });
      kit.beam({ from: pL, to: pB, thick: 0.24, color: mastDark, mat: mMetal });
      kit.beam({ from: pR, to: pB, thick: 0.24, color: mastDark, mat: mMetal });
    }
    // Upper central tapered steel spire mast rising cleanly ABOVE the membrane canopy (28m -> 38.5m)
    const [spX, spY, spZ] = toW(0, 28.0, mz);
    kit.cylinder({ x: spX, y: spY, z: spZ, r: 0.62, rTop: 0.28, h: mastH - 28.0, sides: isHi ? 12 : 8, color: mastColor, mat: mMetal, reserve: false });
    // Sculpted tension crown collar rings at membrane apex (29.5m) & mast peak (37.6m) + finial needle
    kit.cylinder({ x: spX, y: baseY + 29.0, z: spZ, r: 1.55, rTop: 1.55, h: 0.65, sides: 10, color: mastDark, mat: mMetal, reserve: false });
    kit.cylinder({ x: spX, y: baseY + mastH - 1.2, z: spZ, r: 1.15, rTop: 0.95, h: 0.85, sides: 10, color: mastDark, mat: mMetal, reserve: false });
    kit.cylinder({ x: spX, y: baseY + mastH, z: spZ, r: 0.14, rTop: 0.04, h: 3.4, sides: 6, color: '#eef2f6', mat: mMetal, reserve: false });

    // Outrigger steel spreader arms at y=33.8m pushing tension cables wide over the hibiscus wings
    for (const sx of [-1, 1]) {
      const armTip = toW(sx * 4.4, 34.4, mz);
      kit.beam({ from: toW(0, 33.4, mz), to: armTip, thick: 0.30, color: mastDark, mat: mMetal });
      // Primary & secondary radial tension cables fanning from mast peak & spreader to hibiscus petal tips & ridges
      const tipOuter = toW(sx * (spanAcross * 0.50), 21.8, mz);
      const tipMid = toW(sx * (spanAcross * 0.44), 19.6, 0);
      const tipEnd = toW(sx * (spanAcross * 0.38), 18.6, sz * (spanAlong * 0.51));
      const midLobe = toW(sx * (spanAcross * 0.29), 20.6, mz);
      kit.beam({ from: peak, to: tipOuter, thick: 0.18, color: cableColor, mat: mMetal });
      kit.beam({ from: peak, to: tipMid,   thick: 0.16, color: cableColor, mat: mMetal });
      kit.beam({ from: peak, to: tipEnd,   thick: 0.16, color: cableColor, mat: mMetal });
      kit.beam({ from: armTip, to: midLobe, thick: 0.14, color: cableColor, mat: mMetal, near: true });
      // Backstay tie-down cable anchoring outer petal lobe tension back to mast base plinth
      kit.beam({ from: toW(sx * (spanAcross * 0.44), 19.8, mz), to: toW(sx * 5.2, 1.5, mz - sz * 2.0), thick: 0.14, color: '#78828e', mat: mMetal, near: true });
    }
  }
  // Longitudinal twin high ridge catenary cables connecting the two mast peaks along the mall spine
  if (!isLow) {
    const mzA = -spanAlong * 0.34, mzB = spanAlong * 0.34;
    kit.beam({ from: toW(0, mastH - 0.8, mzA), to: toW(0, mastH - 0.8, mzB), thick: 0.22, color: cableColor, mat: mMetal });
    kit.beam({ from: toW(0, 29.2, mzA), to: toW(0, 29.2, mzB), thick: 0.24, color: '#6b7480', mat: mMetal });
  }

  // ---- C. Sweeping Double-Curved Hibiscus-Petal PTFE Tensile Sails + Underside Structural Ribs ----
  const segs = kit.q(8, 20, 36);
  const hw = spanAcross * 0.52, hd = spanAlong * 0.52;

  for (const sx of [-1, 1]) {
    const spine = [], innerSail = [], midSail = [], outerTip = [];
    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      const lz = (u * 2 - 1) * hd;
      // Graceful double-lobe hibiscus-petal scalloped silhouette: arched peaks at the two mast bays,
      // taut catenary swoops in between & upturned aerodynamic tips!
      const lobe = Math.abs(Math.sin(u * Math.PI * 2));
      const archEnv = Math.sin(u * Math.PI);
      const ySpine = 22.8 + lobe * 4.8 + archEnv * 2.4;
      const yInner = 20.6 + lobe * 3.8 + archEnv * 1.8;
      const yMid   = 18.8 + lobe * 3.2 + archEnv * 1.2;
      const yTip   = 20.8 + lobe * 5.4 - (1 - archEnv) * 2.4;
      const outReach = hw * (0.72 + 0.28 * Math.pow(archEnv, 0.45) * (0.84 + 0.16 * lobe));
      spine.push(toW(sx * 1.1, ySpine, lz));
      innerSail.push(toW(sx * (outReach * 0.34), yInner, lz));
      midSail.push(toW(sx * (outReach * 0.68), yMid, lz));
      outerTip.push(toW(sx * outReach, yTip, lz));
    }
    if (isLow) {
      kit.ribbon({ a: spine, b: midSail, color: '#f7f8fa', under: '#d8e0e8' });
      kit.ribbon({ a: midSail, b: outerTip, color: '#fbfcfe', under: '#cfd8e2' });
    } else {
      // Three-band smooth curvature with crisp tonal shading + structural underside ribs & perimeter edge cables
      kit.ribbon({ a: spine, b: innerSail, color: '#f2f5f8', under: '#c8d2dc' });
      kit.ribbon({ a: innerSail, b: midSail, color: '#f7f9fb', under: '#cfd8e2' });
      kit.ribbon({ a: midSail, b: outerTip, color: '#fcfdfe', under: '#d6dfe8' });

      // Scalloped steel perimeter tension edge cable & dark aluminum cuff along the curving petal outer edge
      for (let i = 0; i < segs; i++) {
        kit.beam({ from: outerTip[i], to: outerTip[i + 1], thick: 0.24, color: '#4c5560', mat: mMetal });
        kit.beam({ from: spine[i], to: spine[i + 1], thick: 0.22, color: '#58626e', mat: mMetal });
      }

      // Transverse arched structural steel purlin ribs underneath the hibiscus petals (5–7 ribs per wing)
      const ribStep = isHi ? 3 : 4;
      for (let i = 1; i < segs; i += ribStep) {
        const drop = (p, dy) => [p[0], p[1] - dy, p[2]];
        kit.beam({ from: drop(spine[i], 0.25), to: drop(innerSail[i], 0.25), thick: 0.22, color: '#4f5966', mat: mMetal });
        kit.beam({ from: drop(innerSail[i], 0.25), to: drop(midSail[i], 0.25), thick: 0.20, color: '#5a6470', mat: mMetal });
        kit.beam({ from: drop(midSail[i], 0.25), to: drop(outerTip[i], 0.18), thick: 0.18, color: '#68727e', mat: mMetal, near: true });
      }

      // Flying compression push-struts rising from the mall roof edge to lift the mid-petal arches
      for (const sz of [-1, 0, 1]) {
        const idx = Math.round(((sz * 0.34 + 0.5)) * segs);
        const lz = sz * (spanAlong * 0.34);
        const foot = toW(sx * (kioskW * 0.5 + 1.8), 9.6, lz);
        const node = [midSail[idx][0], midSail[idx][1] - 0.3, midSail[idx][2]];
        kit.beam({ from: foot, to: node, thick: 0.34, color: '#d5dce4', mat: mMetal });
        kit.cylinder({ x: node[0], y: node[1] - 0.2, z: node[2], r: 0.58, rTop: 0.58, h: 0.38, sides: 8, color: mastDark, mat: mMetal, near: true, reserve: false });
      }
    }
  }

  // Translucent architectural glazed skylight ridge bridging the twin hibiscus wings along the central spine
  if (!isLow) {
    const skL = [], skR = [];
    for (let i = 0; i <= 6; i++) {
      const u = i / 6;
      const lz = (u * 2 - 1) * (hd * 0.94);
      const lobe = Math.abs(Math.sin(u * Math.PI * 2));
      const archEnv = Math.sin(u * Math.PI);
      const yR = 23.0 + lobe * 4.8 + archEnv * 2.4;
      skL.push(toW(-1.15, yR, lz));
      skR.push(toW( 1.15, yR, lz));
    }
    kit.ribbon({ a: skL, b: skR, color: '#78b0c4', under: '#4f7e90', mat: mGlass });
  }
}

// -----------------------------------------------------------------------------
// 2. Iconic Sepang Umbrella Race-Control & Welcome Tower:
//    - Stepped podium plinth & fluted tapered concrete/steel pedestal core
//    - Lower cantilevered VIP / Media glazed observation deck + wrap-around balcony
//    - Upper Race Control panoramic glazed deck with dark mullions & diagonal knee struts
//    - Louvered mechanical drum + dramatic 16-rib flared Hibiscus Umbrella Roof Canopy
//      with radial ceiling ribs, scalloped rim fascia, tension tie-rods & finial spire
// -----------------------------------------------------------------------------
function buildUmbrellaControlTower(kit, ctx, {
  x, z, rot = 0,
  shaftH = 22.0,
  umbrellaR = 15.8,
  twoDeck = true,
}) {
  if (!safePlace(ctx, x, z, umbrellaR * 0.72)) return;
  const isLow = kit.quality === 'low';
  const isHi = kit.quality === 'high';
  const mMetal = matOf(kit, 'metal');
  const mGlass = matOf(kit, 'glass');

  const baseY = kit.groundRange(x, z, 15, 15, rot).lo;
  const { pt } = localFrame(x, baseY, z, rot);

  if (isLow) {
    const b = kit.building({ x, z, w: 11, d: 13, h: shaftH * 0.82, rot, style: 'hotel', color: '#f4f3ee', roof: 'flat', roofColor: '#56606a' });
    kit.box({ x, y: b.top + 0.4, z, w: 13.4, d: 15.0, h: 4.2, rot, color: '#5ea0aa', mat: 'glass', reserve: false });
    kit.cylinder({ x, y: b.top + 4.6, z, r: umbrellaR * 0.62, rTop: umbrellaR * 0.84, h: 2.2, color: '#f5f7f9', sides: 10, reserve: false });
    kit.cylinder({ x, y: b.top + 6.8, z, r: umbrellaR * 0.84, rTop: 2.4, h: 2.4, color: '#dce2e8', sides: 10, reserve: false });
    kit.beam({ from: [x, b.top + 9.0, z], to: [x, b.top + 17.0, z], thick: 0.34, color: '#cfd6de', mat: 'metal' });
    kit.reserve({ x, z, r: Math.max(12, umbrellaR * 0.85) + 16.5 });
    return;
  }

  // 1. Stepped octagonal podium base & landscaped welcome terrace plinth
  kit.cylinder({ x, y: baseY, z, r: 10.6, rTop: 10.2, h: 1.6, sides: 12, color: '#cfc9be', capColor: '#d9d3c7', reserve: false });
  // The former full-height 8.6 m drum completely hid the 7.4 m glass atrium.
  kit.cylinder({ x, y: baseY + 1.6, z, r: 8.6, rTop: 8.4, h: .32, sides: isHi ? 32 : 24, color: '#39414a', reserve: false });
  // Ground-floor glazed circular welcome atrium with perimeter colonnade piers
  kit.cylinder({ x, y: baseY + 1.6, z, r: 7.4, rTop: 7.4, h: 3.6, sides: isHi ? 36 : 24, color: '#427488', mat: mGlass, lit: 0.65, reserve: false });
  const nBaseCols = isHi ? 12 : 8;
  for (let i = 0; i < nBaseCols; i++) {
    const a = (i / nBaseCols) * Math.PI * 2;
    kit.cylinder({
      x: x + Math.cos(a) * 8.4, y: baseY + 1.6, z: z + Math.sin(a) * 8.4,
      r: 0.38, rTop: 0.34, h: 3.8, sides: 6, color: '#eef0ec', reserve: false,
    });
  }
  kit.cylinder({ x, y: baseY + 5.2, z, r: 9.2, rTop: 9.0, h: 0.55, sides: 12, color: '#f2f3f0', mat: mMetal, reserve: false });

  // 2. Sculpted fluted tapered concrete/steel pedestal tower shaft (with vertical architectural fins)
  const coreY = baseY + 5.75;
  const coreH = shaftH - 5.75;
  kit.cylinder({ x, y: coreY, z, r: 5.6, rTop: 4.9, h: coreH, sides: isHi ? 18 : 12, color: '#edece6', reserve: false });
  // Vertical recessed tinted glass elevator-lobby slot facing the circuit + 10 radial vertical ribs
  const nFlutes = isHi ? 12 : 8;
  for (let i = 0; i < nFlutes; i++) {
    const a = (i / nFlutes) * Math.PI * 2;
    const ca = Math.cos(a), sa = Math.sin(a);
    kit.beam({
      from: [x + ca * 5.65, coreY, z + sa * 5.65],
      to:   [x + ca * 5.05, coreY + coreH, z + sa * 5.05],
      thick: 0.42, width: 0.68, color: i % 2 === 0 ? '#d8dce2' : '#4a5460', mat: mMetal,
    });
  }
  // Horizontal concrete datum collars around shaft
  for (const fy of [0.35, 0.70]) {
    const rr = 5.6 - (5.6 - 4.9) * fy + 0.35;
    kit.cylinder({ x, y: coreY + coreH * fy, z, r: rr, rTop: rr, h: 0.38, sides: 12, color: '#cfd4dc', mat: mMetal, reserve: false });
  }

  // Helper to build one cantilevered circular glazed observation deck with mullions, balcony & knee struts
  const buildGlazedDeck = (deckBaseY, innerR, outerR, deckH, accentCol) => {
    const sides = isHi ? 48 : 30;
    // Tapered flared underside soffit cone + cantilever steel knee brackets
    kit.cylinder({ x, y: deckBaseY - 1.8, z, r: innerR * 0.88, rTop: outerR, h: 1.8, sides, color: '#46505c', mat: mMetal, reserve: false });
    kit.cylinder({ x, y: deckBaseY, z, r: outerR + 0.45, rTop: outerR + 0.45, h: 0.52, sides, color: '#f0f2f4', mat: mMetal, reserve: false });
    if (accentCol) {
      kit.cylinder({ x, y: deckBaseY + 0.14, z, r: outerR + 0.56, rTop: outerR + 0.56, h: 0.22, sides, color: accentCol, mat: mMetal, reserve: false });
    }
    const nBrk = isHi ? 12 : 8;
    for (let i = 0; i < nBrk; i++) {
      const a = (i / nBrk) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      kit.beam({
        from: [x + ca * (innerR * 0.78), deckBaseY - 3.2, z + sa * (innerR * 0.78)],
        to:   [x + ca * (outerR - 0.15), deckBaseY - 0.05, z + sa * (outerR - 0.15)],
        thick: 0.28, color: '#39414b', mat: mMetal, near: true,
      });
    }
    // Recessed panoramic outward-canting tinted glazing (true Race Control anti-glare raked glass!)
    const glY = deckBaseY + 0.52;
    const glassR0 = outerR - 1.55, glassR1 = outerR - 0.75;
    kit.cylinder({ x, y: glY, z, r: glassR0 - 0.5, rTop: glassR0 - 0.5, h: deckH, sides: 12, cap: false, color: '#242e38', reserve: false });
    kit.cylinder({ x, y: glY, z, r: glassR0, rTop: glassR1, h: deckH, sides, color: '#3e778c', mat: mGlass, lit: 0.75, reserve: false });
    // External vertical dark-anodized curtain-wall mullions + mid horizontal transom ring
    const nMul = isHi ? 16 : 10;
    for (let i = 0; i < nMul; i++) {
      const a = (i / nMul) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      kit.beam({
        from: [x + ca * (glassR0 + 0.08), glY, z + sa * (glassR0 + 0.08)],
        to:   [x + ca * (glassR1 + 0.08), glY + deckH, z + sa * (glassR1 + 0.08)],
        thick: 0.14, width: 0.22, color: '#242b33', mat: mMetal, near: true,
      });
    }
    const midR = (glassR0 + glassR1) * 0.5 + 0.10;
    kit.cylinder({ x, y: glY + deckH * 0.62, z, r: midR, rTop: midR, h: 0.12, sides, color: '#252c35', mat: mMetal, cap: false, near: true, reserve: false });
    // Wrap-around observation balcony tinted glass balustrade & brushed stainless handrail
    kit.cylinder({ x, y: glY + 0.12, z, r: outerR + 0.24, rTop: outerR + 0.24, h: 0.92, sides, color: '#74a2b8', mat: mGlass, cap: false, near: true, reserve: false });
    kit.cylinder({ x, y: glY + 1.04, z, r: outerR + 0.30, rTop: outerR + 0.30, h: 0.10, sides, color: '#dce2e8', mat: mMetal, cap: false, near: true, reserve: false });
    // Overhanging visor slab capping the glazed pod
    kit.cylinder({ x, y: glY + deckH, z, r: outerR + 0.9, rTop: outerR + 1.1, h: 0.56, sides, color: '#f2f4f6', mat: mMetal, reserve: false });
    return glY + deckH + 0.56;
  };

  // 3. Lower VIP / Media Deck + Upper Race Control Deck (or single grand deck for secondary pavilion)
  let deckTop = baseY + shaftH;
  if (twoDeck) {
    deckTop = buildGlazedDeck(baseY + shaftH - 6.4, 5.4, 8.8, 3.6, '#c82a2a');
    // Recessed louvered mechanical waist drum between the two decks
    kit.cylinder({ x, y: deckTop, z, r: 6.2, rTop: 6.2, h: 2.2, sides: 14, color: '#404954', mat: mMetal, reserve: false });
    deckTop = buildGlazedDeck(deckTop + 2.2, 6.2, 10.6, 4.3, '#00a19b');
  } else {
    deckTop = buildGlazedDeck(baseY + shaftH - 1.2, 5.2, 9.6, 4.2, '#00a19b');
  }

  // 4. Sculpted Multi-Rib Flared Hibiscus Umbrella Roof Canopy (iconic Sepang silhouette!)
  const umbY = deckTop + 0.6;
  // Eight lobes with intermediate membrane samples, not alternating peaks
  // and valleys connected by long, straight facets.
  const nRibs = isHi ? 48 : 32;
  // Louvered clerestory drum lifting the umbrella canopy off the deck slab so light filters underneath
  kit.cylinder({ x, y: deckTop, z, r: 5.8, rTop: 6.6, h: 1.5, sides: nRibs, color: '#3b444f', mat: mMetal, reserve: false });
  // Flared sculptural umbrella membrane built as 3 sculpted radial ribbon rings with gentle scalloped petal peaks!
  const ring0 = [], ring1 = [], ring2 = [], ringTip = [];
  for (let i = 0; i <= nRibs; i++) {
    const a = (i / nRibs) * Math.PI * 2;
    const ca = Math.cos(a), sa = Math.sin(a);
    // Scalloped hibiscus-petal rim modulation (every 2nd rib is a high ridge, midpoint dips gracefully)
    const scallop = Math.cos(a * 8) * 0.5 + 0.5;
    ring0.push([x + ca * 2.2,               umbY + 5.6,                         z + sa * 2.2]);
    ring1.push([x + ca * (umbrellaR * 0.48), umbY + 3.9 + scallop * 0.45,       z + sa * (umbrellaR * 0.48)]);
    ring2.push([x + ca * (umbrellaR * 0.80), umbY + 2.1 + scallop * 0.65,       z + sa * (umbrellaR * 0.80)]);
    ringTip.push([x + ca * (umbrellaR * (0.96 + 0.06 * scallop)), umbY + 1.45 + scallop * 0.95, z + sa * (umbrellaR * (0.96 + 0.06 * scallop))]);
  }
  kit.ribbon({ a: ring0, b: ring1, color: '#e6ecf2', under: '#9ba8b6' });
  kit.ribbon({ a: ring1, b: ring2, color: '#eef3f7', under: '#aebbc8' });
  kit.ribbon({ a: ring2, b: ringTip, color: '#f5f8fa', under: '#bcc8d4' });

  // Exposed radial structural steel umbrella ribs underneath + perimeter scalloped tension edge beam + diagonal struts!
  for (let i = 0; i < nRibs; i++) {
    const a = (i / nRibs) * Math.PI * 2;
    const ca = Math.cos(a), sa = Math.sin(a);
    const drop = (p, dy) => [p[0], p[1] - dy, p[2]];
    // Curved radial ceiling rib from central hub to scalloped petal tip
    kit.beam({ from: drop(ring0[i], 0.25), to: drop(ring1[i], 0.25), thick: 0.30, color: '#39434f', mat: mMetal });
    // Stepped widths at the outer joint keep the rib and diagonal gusset
    // from presenting overlapping, almost flush steel faces.
    kit.beam({ from: drop(ring1[i], 0.25), to: drop(ring2[i], 0.25), thick: 0.26, width: .31, color: '#434d5a', mat: mMetal });
    kit.beam({ from: drop(ring2[i], 0.22), to: drop(ringTip[i], 0.14), thick: 0.22, width: .205, color: '#4d5866', mat: mMetal });
    // Bold charcoal-steel scalloped outer fascia rim & inner compression ring collar
    kit.beam({ from: ringTip[i], to: ringTip[i + 1], thick: 0.38, width: 0.32, color: '#2f3742', mat: mMetal });
    kit.beam({ from: drop(ring2[i], 0.28), to: drop(ring2[i + 1], 0.28), thick: 0.24, color: '#00a19b', mat: mMetal });
    // Angled tubular push-strut propping umbrella rib from upper deck perimeter
    if (i % (nRibs / 8) === 0) {
      kit.beam({
        from: [x + ca * 9.8, deckTop - 0.15, z + sa * 9.8],
        to:   drop(ring2[i], 0.25),
        thick: 0.22, width: .13, color: '#d8dfe6', mat: mMetal,
      });
    }
  }

  // Central tension cap oculus + soaring tapered comms mast + radial top stay cables + telemetry cross-arms
  const crownY = umbY + 5.4;
  kit.cylinder({ x, y: crownY - 0.3, z, r: 2.6, rTop: 1.5, h: 1.2, sides: 12, color: '#46505c', mat: mMetal, reserve: false });
  const spireH = twoDeck ? 12.5 : 9.0;
  kit.cylinder({ x, y: crownY + 0.9, z, r: 0.42, rTop: 0.12, h: spireH, sides: isHi ? 12 : 8, color: '#e2e7ed', mat: mMetal, reserve: false });
  const spireAnchor = [x, crownY + 0.9 + spireH * 0.62, z];
  for (let i = 0; i < nRibs; i += nRibs / 8) {
    // Upper stainless tension tie-rods suspending umbrella petal peaks from the central mast!
    kit.beam({ from: spireAnchor, to: ring2[i], thick: 0.12, color: '#a0aab6', mat: mMetal });
  }
  // Microwave / FIA timing cross-arms & transceiver dishes
  const { pt: ptM } = localFrame(x, crownY + 0.9, z, rot);
  for (const fy of [0.38, 0.72]) {
    kit.beam({ from: ptM(-1.9, spireH * fy, 0), to: ptM(1.9, spireH * fy, 0), thick: 0.12, color: '#9ca4b0', mat: mMetal, near: true });
    const [dx, dy, dz] = ptM(fy < 0.5 ? 1.35 : -1.35, spireH * fy - 0.3, 0.35);
    kit.cylinder({ x: dx, y: dy, z: dz, r: 0.52, rTop: 0.44, h: 0.22, sides: 10, color: '#eceff2', mat: mMetal, near: true, reserve: false });
  }
  // Subtle red aviation obstruction beacon at finial tip
  kit.box({ x, y: crownY + 0.9 + spireH, z, w: 0.32, d: 0.32, h: 0.36, rot, color: '#e62820', mat: kit.night ? 'emis' : mMetal, reserve: false });

  kit.reserve({ x, z, r: Math.max(12, umbrellaR) + 16.5 });
}

// -----------------------------------------------------------------------------
// 3. Tropical Modernist Paddock Hospitality Villa (behind pit building):
//    Stepped terrace plinth, shaded verandah colonnade, cantilevered upper balcony
//    with glass balustrades, vertical timber/bronze brise-soleil louver fins, and
//    two-tier vented Malaysian overhanging hip roof with clerestory lantern cap.
// -----------------------------------------------------------------------------
function buildTropicalVilla(kit, ctx, { x, z, w, d, h, rot, style, col }) {
  if (!safePlace(ctx, x, z, Math.max(w, d) * 0.54)) return;
  const isLow = kit.quality === 'low';
  const isHi = kit.quality === 'high';
  const mMetal = matOf(kit, 'metal');
  const mGlass = matOf(kit, 'glass');

  const b = kit.building({ x, z, w, d, h, rot, style, color: col, roof: 'none' });
  if (!b) return;
  reserveRect(kit, x, z, w + 5, d + 4.5, rot);

  // Deep tropical overhanging pitched shade roof with crisp dark metal fascia soffit
  kit.roof({ x, y: b.top, z, w: b.w + 4.8, d: b.d + 4.0, rot, kind: 'hip', rise: 3.6, color: '#e6eaee' });
  kit.box({ x, y: b.top - 0.36, z, w: b.w + 4.2, d: b.d + 3.4, h: 0.45, rot, color: '#3b444e', mat: mMetal, reserve: false });

  if (isLow) return;

  const { pt } = localFrame(x, b.y, z, rot);
  const hw = b.w * 0.5, hd = b.d * 0.5;

  // Raised vented Malaysian clerestory roof lantern crown on ridge
  const lanW = b.w * 0.42, lanD = b.d * 0.54;
  kit.box({ x, y: b.top + 2.6, z, w: lanW, d: lanD, h: 1.55, rot, color: '#3a434d', mat: mMetal, reserve: false });
  kit.roof({ x, y: b.top + 4.15, z, w: lanW + 2.4, d: lanD + 2.2, rot, kind: 'hip', rise: 1.45, color: '#f0f3f6' });

  // Ground-floor stepped terrace plinth & verandah colonnade piers along long elevation
  kit.box({ x, y: b.y, z, w: b.w + 2.8, d: b.d + 2.4, h: 0.85, rot, color: '#cfc9be', reserve: false });
  const nCols = isHi ? 6 : 4;
  for (let i = 0; i < nCols; i++) {
    const lz = ((i / (nCols - 1)) - 0.5) * (b.d - 1.6);
    for (const sx of [-1, 1]) {
      const [cx, cy, cz] = pt(sx * (hw + 1.05), 0.85, lz);
      kit.box({ x: cx, y: cy, z: cz, w: 0.52, d: 0.52, h: 4.2, rot, color: '#e8e5dc', near: true, reserve: false });
    }
  }

  // Mid-height cantilevered wrap-around hospitality terrace slab + glass balustrade + vertical bronze sun-louvers
  const balY = b.y + 5.05;
  kit.box({ x, y: balY, z, w: b.w + 3.0, d: b.d + 2.6, h: 0.44, rot, color: '#eceae3', mat: mMetal, reserve: false });
  for (const sx of [-1, 1]) {
    const [rx, ry, rz] = pt(sx * (hw + 1.42), 5.49, 0);
    kit.box({ x: rx, y: ry, z: rz, w: 0.10, d: b.d + 2.2, h: 0.94, rot, color: '#6b9db0', mat: mGlass, near: true, reserve: false });
    kit.box({ x: rx, y: ry + 0.94, z: rz, w: 0.14, d: b.d + 2.3, h: 0.09, rot, color: '#dce2e8', mat: mMetal, near: true, reserve: false });
  }
  // Vertical warm-bronze brise-soleil timber/metal shading fins along upper facade
  const nFins = isHi ? 7 : 4;
  for (let i = 0; i < nFins; i++) {
    const lz = ((i / (nFins - 1)) - 0.5) * (b.d - 2.0);
    for (const sx of [-1, 1]) {
      const [fx, fy, fz] = pt(sx * (hw + 0.22), 5.5, lz);
      kit.box({ x: fx, y: fy, z: fz, w: 0.42, d: 0.14, h: b.h - 5.9, rot, color: '#9c7854', near: true, reserve: false });
    }
  }
  // Exposed tropical eave rafter tails under overhanging canopy
  if (isHi) {
    for (let i = 0; i < 6; i++) {
      const lz = ((i / 5) - 0.5) * (b.d + 1.2);
      for (const sx of [-1, 1]) {
        kit.beam({ from: pt(sx * hw, b.h - 0.4, lz), to: pt(sx * (hw + 2.2), b.h - 0.1, lz), thick: 0.14, color: '#39414b', mat: mMetal, near: true });
      }
    }
  }
  roofPlant(kit, { x, y: b.top + 0.05, z, w: b.w * 0.3, d: b.d * 0.3, rot, parapet: false, lit: 0.35 });
}

export default {
  id: 'sepang',
  config() {
    return {};
  },
  build(ctx) {
    const { kit, path } = ctx;
    const isLow = kit.quality === 'low';
    if (!isLow) kit.setChunk(2400, 800);
    const pitSide = path.pit.sign > 0 ? 'L' : 'R';
    const p0 = ctx.behindWall(0, pitSide, 40);
    const h0 = p0.h;

    // 1. Signature Sepang Central Mall Hibiscus-Petal Tensile Canopies (5 articulated bays spanning between Main & Back Straights)
    const canopyCenters = [
      { x: 155,  z: 64, len: 58 },
      { x: 90,   z: 70, len: 60 },
      { x: 20,   z: 76, len: 62 },
      { x: -50,  z: 82, len: 60 },
      { x: -115, z: 88, len: 54 },
    ];
    for (const cc of canopyCenters) {
      if (!safePlace(ctx, cc.x, cc.z, 16)) continue;
      buildHibiscusCanopyUnit(kit, cc.x, cc.z, cc.len, 38, h0);
    }
    // Elevated glazed concourse sky-bridges uniting the 5 hibiscus mall bays into one continuous architectural spine
    if (!isLow) {
      const mMetal = matOf(kit, 'metal'), mGlass = matOf(kit, 'glass');
      for (let i = 0; i < canopyCenters.length - 1; i++) {
        const a = canopyCenters[i], b = canopyCenters[i + 1];
        const mx = (a.x + b.x) * 0.5, mz = (a.z + b.z) * 0.5;
        if (!safePlace(ctx, mx, mz, 8)) continue;
        const gapLen = Math.hypot(b.x - a.x, b.z - a.z) - (a.len + b.len) * 0.26;
        if (gapLen < 4) continue;
        const gy = kit.groundRange(mx, mz, 8, gapLen, h0).lo;
        reserveRect(kit, mx, mz, 7.5, gapLen + 2, h0);
        kit.box({ x: mx, y: gy + 4.75, z: mz, w: 6.2, d: gapLen, h: 0.48, rot: h0, color: '#eef0f2', mat: mMetal, bottom: true, reserve: false });
        kit.box({ x: mx, y: gy + 5.23, z: mz, w: 5.4, d: gapLen * 0.96, h: 3.65, rot: h0, color: '#457b90', mat: mGlass, lit: 0.65, reserve: false });
        kit.box({ x: mx, y: gy + 8.88, z: mz, w: 6.8, d: gapLen + 0.4, h: 0.52, rot: h0, color: '#39414b', mat: mMetal, bottom: true, reserve: false });
      }
    }

    // 2. Paddock tarmac plaza behind pit building
    const padC = ctx.behindWall(5, pitSide, 40);
    if (safePlace(ctx, padC.x, padC.z, 18)) {
      kit.decal({ x: padC.x, z: padC.z, w: 46, d: 235, rot: h0, color: '#464a50' });
    }

    // 3. Tropical Modernist Paddock Hospitality Villas behind pit building
    const villas = [
      { s: -85, off: 37, w: 14, d: 28, h: 13.5, style: 'hotel', col: '#f2f1eb' },
      { s: -44, off: 38, w: 15, d: 32, h: 14.8, style: 'glass', col: '#74b4ba' },
      { s: 0,   off: 39, w: 16, d: 36, h: 16.2, style: 'hotel', col: '#f5f4ef' },
      { s: 44,  off: 38, w: 15, d: 32, h: 14.8, style: 'glass', col: '#78b0be' },
      { s: 84,  off: 37, w: 14, d: 28, h: 13.5, style: 'hotel', col: '#eeede6' },
    ];
    for (const vl of villas) {
      const p = ctx.behindWall(vl.s, pitSide, vl.off);
      buildTropicalVilla(kit, ctx, { x: p.x, z: p.z, w: vl.w, d: vl.d, h: vl.h, rot: p.h, style: vl.style, col: vl.col });
    }

    // 4. Iconic Sepang Umbrella Race-Control & Welcome Towers:
    //    - Primary Pit-Exit / Turn-1 Approach Umbrella Race-Control Tower (s = +228, dead in Chase s=130 & Main Straight s=-75!)
    //    - Pit-Exit Welcome / Media Umbrella Pavilion (s = +134, directly beside cars in Watched Heli s=130!)
    const ctMain = ctx.behindWall(228, pitSide, 25);
    buildUmbrellaControlTower(kit, ctx, { x: ctMain.x, z: ctMain.z, rot: ctMain.h, shaftH: 23.0, umbrellaR: 16.2, twoDeck: true });

    if (!isLow) {
      const ctExit = ctx.behindWall(134, pitSide, 26);
      buildUmbrellaControlTower(kit, ctx, { x: ctExit.x, z: ctExit.z, rot: ctExit.h, shaftH: 18.0, umbrellaR: 13.0, twoDeck: false });
    }
  },
};
