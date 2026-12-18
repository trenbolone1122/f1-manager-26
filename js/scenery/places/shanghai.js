// Shanghai place module: twin aero wing skybridges, lotus-petal lakeside campus pavilions and Pudong sculpted skyline.
import { geodesicDome, roofPlant, towerCrown, localFrame, matOf } from '../landmark-kit.js';

export default {
  id: 'shanghai',

  build(ctx) {
    const { kit } = ctx;
    const isLow = ctx.quality === 'low';
    const isHi = ctx.quality === 'high';
    const mMetal = matOf(kit, 'metal');
    const mGlass = matOf(kit, 'glass');

    // 1. Engineered aero-wing hospitality skybridges spanning over the track (overTrack: true, 13.8 m clearance)
    const wingBridge = (s, spanExtra = 18) => {
      const c = ctx.trackSide(s, 0);
      const L = ctx.behindWall(s, 'L', 8);
      // [physics_engineer] Along the main pit building (s=5351..100, 15 m deep), clear the open garage bays on R
      const rOff = (s >= 5320 || s <= 120) ? 20 : 8;
      const R = ctx.behindWall(s, 'R', rOff);
      const distLR = Math.hypot(L.x - R.x, L.z - R.z);
      const span = distLR + spanExtra;
      const halfSpan = span * 0.5;
      const mx = (L.x + R.x) * 0.5, mz = (L.z + R.z) * 0.5;
      const deckY = Math.max(c.y, L.y, R.y) + 13.8;
      const bridgeRot = Math.atan2(L.x - R.x, L.z - R.z);
      const sn = Math.sin(bridgeRot), cs = Math.cos(bridgeRot);
      // Local frame centered at (mx, deckY, mz): lx = along track (width), ly = +up, lz = along span (R -> L)
      const P = (lx, ly, lz) => [mx + lx * cs + lz * sn, deckY + ly, mz - lx * sn + lz * cs];
      const isHigh = ctx.quality === 'high';
      const isNight = !!ctx.night;

      // ---- A. Exposed structural steel underside box-girders, soffit ribs & space-frame belly truss
      for (const sx of [-1, 1]) {
        // Main longitudinal painted box-girder spine
        kit.box({ x: mx + sx * 2.85 * cs, z: mz - sx * 2.85 * sn, y: deckY - 1.05, w: 0.72, d: span * 0.96, h: 1.25, rot: bridgeRot, color: '#39414b', topColor: '#4a5460', mat: 'metal', bottom: true, overTrack: true, reserve: false });
        // Wide bolted bottom flange plate along each main girder
        kit.box({ x: mx + sx * 2.85 * cs, z: mz - sx * 2.85 * sn, y: deckY - 1.16, w: 1.06, d: span * 0.95, h: 0.14, rot: bridgeRot, color: '#2b323b', mat: 'metal', bottom: true, overTrack: true, reserve: false });
      }
      // Coffered architectural acoustic soffit deck (fully closed bottom!) + sculpted central crimson keel
      kit.box({ x: mx, z: mz, y: deckY - 0.18, w: 7.4, d: span * 0.95, h: 0.58, rot: bridgeRot, color: '#6b7580', topColor: '#8d97a2', mat: 'metal', bottom: true, overTrack: true, reserve: false });
      kit.box({ x: mx, z: mz, y: deckY - 0.92, w: 1.35, d: span * 0.90, h: 0.48, rot: bridgeRot, color: '#b82830', topColor: '#9a2028', mat: 'metal', bottom: true, overTrack: true, reserve: false });
      // Tapered aerodynamic lower aluminum belly fairings sloping cleanly from box-girders to facade fascia
      const fairingZ = isLow ? 4 : 8;
      for (const sx of [-1, 1]) {
        const edgeIn = [], edgeOut = [];
        for (let i = 0; i <= fairingZ; i++) {
          const t = (i / fairingZ) * 2 - 1;
          const zPos = t * (halfSpan * 0.96);
          const pinch = 1 - 0.08 * t * t;
          edgeIn.push(P(sx * 3.15 * pinch, -0.78, zPos));
          edgeOut.push(P(sx * 4.95 * pinch, 0.72, zPos));
        }
        kit.ribbon({ a: edgeIn, b: edgeOut, color: '#c4cdd6', under: '#7d8792', mat: 'metal', overTrack: true });
      }
      // Transverse structural steel belly cross-ribs & Warren diagrid K-bracing under the bridge
      const nRibs = isLow ? 7 : isHigh ? 17 : 11;
      for (let i = 0; i <= nRibs; i++) {
        const zPos = ((i / nRibs) - 0.5) * (span * 0.90);
        kit.beam({ from: P(-3.45, -0.82, zPos), to: P(3.45, -0.82, zPos), thick: 0.24, width: 0.34, color: '#434d59', mat: 'metal', caps: true, overTrack: true });
        if (!isLow) {
          // Outrigger gusset ribs connecting girders to curved belly fairing
          for (const sx of [-1, 1]) {
            kit.beam({ from: P(sx * 2.95, -0.72, zPos), to: P(sx * 4.78, 0.68, zPos), thick: 0.16, width: 0.22, color: '#505b68', mat: 'metal', near: true, overTrack: true });
          }
          // Diagonal plan K-bracing between twin main box girders
          if (i < nRibs) {
            const zNext = (((i + 1) / nRibs) - 0.5) * (span * 0.90);
            const zMid = 0.5 * (zPos + zNext);
            kit.beam({ from: P(-2.85, -0.88, zPos), to: P(0, -0.88, zMid), thick: 0.14, width: 0.14, color: '#353e48', mat: 'metal', near: true, overTrack: true });
            kit.beam({ from: P(2.85, -0.88, zPos), to: P(0, -0.88, zMid), thick: 0.14, width: 0.14, color: '#353e48', mat: 'metal', near: true, overTrack: true });
            if (isHigh) {
              kit.beam({ from: P(-2.85, -0.88, zNext), to: P(0, -0.88, zMid), thick: 0.14, width: 0.14, color: '#353e48', mat: 'metal', near: true, overTrack: true });
              kit.beam({ from: P(2.85, -0.88, zNext), to: P(0, -0.88, zMid), thick: 0.14, width: 0.14, color: '#353e48', mat: 'metal', near: true, overTrack: true });
            }
          }
        }
      }
      // Continuous recessed architectural linear LED strips flanking the crimson soffit spine
      for (const sx of [-1, 1]) {
        kit.beam({ from: P(sx * 1.18, -0.46, -halfSpan * 0.86), to: P(sx * 1.18, -0.46, halfSpan * 0.86), thick: 0.12, width: 0.18, color: isNight ? '#ffdba6' : '#d8e4f0', mat: isNight ? 'emis' : 'metal', overTrack: true });
      }

      // ---- B. Sculpted composite fascia, recessed panoramic curtain-wall glass & dark anodized mullions
      // Inner recessed hospitality floor & dark interior core (adds real architectural depth behind glazing)
      kit.box({ x: mx, z: mz, y: deckY + 0.4, w: 7.4, d: span * 0.92, h: 3.9, rot: bridgeRot, color: '#222a34', topColor: '#2d3744', bottom: true, overTrack: true, reserve: false });
      // Lower brushed pearl-titanium spandrel fascia + dark reveal shadow line
      kit.box({ x: mx, z: mz, y: deckY + 0.58, w: 9.75, d: span * 0.95, h: 0.72, rot: bridgeRot, color: '#e2e8ee', topColor: '#c4cdd6', mat: 'metal', bottom: true, overTrack: true, reserve: false });
      kit.box({ x: mx, z: mz, y: deckY + 1.28, w: 9.88, d: span * 0.95, h: 0.14, rot: bridgeRot, color: '#28303a', mat: 'metal', overTrack: true, reserve: false });
      // Panoramic reflective architectural glazing band (sloped/stepped curtain wall on both elevations)
      kit.box({ x: mx, z: mz, y: deckY + 1.40, w: 9.35, d: span * 0.91, h: 2.38, rot: bridgeRot, color: isNight ? '#ffd998' : '#2c5d7a', mat: isNight ? 'emis' : 'glass', overTrack: true, reserve: false });
      // Upper chamfered metallic frieze, crimson motorsport accent stripe & recessed louver band
      kit.box({ x: mx, z: mz, y: deckY + 3.78, w: 9.85, d: span * 0.95, h: 0.16, rot: bridgeRot, color: '#28303a', mat: 'metal', overTrack: true, reserve: false });
      kit.box({ x: mx, z: mz, y: deckY + 3.94, w: 10.1, d: span * 0.96, h: 0.24, rot: bridgeRot, color: '#c82b33', mat: 'metal', overTrack: true, reserve: false });
      kit.box({ x: mx, z: mz, y: deckY + 4.18, w: 10.35, d: span * 0.96, h: 0.56, rot: bridgeRot, color: '#e7edf2', topColor: '#c0cad4', mat: 'metal', bottom: true, overTrack: true, reserve: false });

      // Vertical anodized aluminum mullions, external aero shading fins & horizontal mid-transom rails
      const nMullions = isLow ? 8 : isHigh ? 22 : 14;
      for (const sx of [-1, 1]) {
        // Continuous horizontal mullion transoms + external sun-breaker louver blade above glass
        kit.beam({ from: P(sx * 4.80, 2.55, -halfSpan * 0.91), to: P(sx * 4.80, 2.55, halfSpan * 0.91), thick: 0.10, width: 0.18, color: '#323a44', mat: 'metal', overTrack: true });
        if (!isLow) {
          kit.beam({ from: P(sx * 5.25, 3.68, -halfSpan * 0.92), to: P(sx * 5.25, 3.68, halfSpan * 0.92), thick: 0.09, width: 0.55, color: '#46505c', mat: 'metal', near: true, overTrack: true });
        }
        for (let i = 0; i <= nMullions; i++) {
          const zPos = ((i / nMullions) - 0.5) * (span * 0.90);
          const isMajor = i % 3 === 0 || i === 0 || i === nMullions;
          if (isLow && !isMajor) continue;
          // Deep external structural fin at major bays, sleek glazing mullion between
          kit.beam({
            from: P(sx * (isMajor ? 4.92 : 4.76), 0.62, zPos),
            to: P(sx * (isMajor ? 5.18 : 4.82), 4.72, zPos),
            thick: isMajor ? 0.20 : 0.10,
            width: isMajor ? 0.44 : 0.20,
            color: isMajor ? '#38404a' : '#2b333c',
            mat: 'metal',
            near: !isLow && !isMajor,
            overTrack: true,
          });
        }
      }

      // ---- C. Cambered cantilevered aerodynamic wing roof shell + outrigger struts + rooftop skylight
      const wingProf = [[-6.85, 5.12], [-4.8, 5.68], [-2.2, 6.02], [0, 6.14], [2.2, 6.02], [4.8, 5.68], [6.85, 5.12]];
      const wingZSteps = isLow ? 4 : 8;
      for (let p = 0; p < wingProf.length - 1; p++) {
        const A = [], B = [];
        for (let i = 0; i <= wingZSteps; i++) {
          const t = (i / wingZSteps) * 2 - 1;
          const zPos = t * (halfSpan * 1.03);
          // Graceful tapered wingtip sweep in plan & slight upward dihedral camber at tips
          const chord = 1 - 0.14 * t * t;
          const lift = 0.26 * t * t;
          A.push(P(wingProf[p][0] * chord, wingProf[p][1] + lift, zPos));
          B.push(P(wingProf[p + 1][0] * chord, wingProf[p + 1][1] + lift, zPos));
        }
        kit.ribbon({ a: A, b: B, color: '#edf1f5', under: '#a5b0bc', mat: 'metal', overTrack: true });
      }
      // Sculpted roof fascia edge rails + central skylight glazing spine + standing-seam ribs (for heli & high TV shots!)
      for (const sx of [-1, 1]) {
        kit.beam({ from: P(sx * 6.55, 5.20, -halfSpan * 0.96), to: P(sx * 6.55, 5.20, halfSpan * 0.96), thick: 0.24, width: 0.36, color: '#b82830', mat: 'metal', caps: true, overTrack: true });
      }
      kit.box({ x: mx, z: mz, y: deckY + 6.06, w: 3.1, d: span * 0.78, h: 0.28, rot: bridgeRot, color: '#3b6d88', mat: 'glass', overTrack: true, reserve: false });
      if (!isLow) {
        // Angled structural outrigger struts supporting the floating aero wing canopy + transverse roof ribs
        const nOut = isHigh ? 11 : 7;
        for (let i = 0; i <= nOut; i++) {
          const zPos = ((i / nOut) - 0.5) * (span * 0.90);
          for (const sx of [-1, 1]) {
            kit.beam({ from: P(sx * 4.75, 4.66, zPos), to: P(sx * 6.25, 5.24, zPos), thick: 0.16, width: 0.20, color: '#3c4550', mat: 'metal', near: true, overTrack: true });
            kit.beam({ from: P(sx * 2.8, 4.70, zPos), to: P(sx * 4.5, 5.66, zPos), thick: 0.16, width: 0.20, color: '#45505c', mat: 'metal', near: true, overTrack: true });
          }
          // Roof standing-seam purlin ribs crossing the cambered wing
          kit.beam({ from: P(-6.3, 5.24, zPos), to: P(0, 6.22, zPos), thick: 0.10, width: 0.16, color: '#6b7582', mat: 'metal', near: true, overTrack: true });
          kit.beam({ from: P(6.3, 5.24, zPos), to: P(0, 6.22, zPos), thick: 0.10, width: 0.16, color: '#6b7582', mat: 'metal', near: true, overTrack: true });
        }
      }

      // ---- D. Engineered tapered concrete & steel-exoskeleton support towers with inclined V-strut haunches
      const towers = [{ pt: L, dirIn: -1, nearPit: false }, { pt: R, dirIn: 1, nearPit: rOff > 12 }];
      for (const { pt, dirIn, nearPit } of towers) {
        if (!ctx.clearOfTrack(pt.x, pt.z, 5.5, 1.5)) continue;
        const gy = kit.groundY(pt.x, pt.z);
        const totalH = (deckY - gy) + 5.6;
        const T = (lx, ly, lz) => [pt.x + lx * cs + lz * sn, gy + ly, pt.z - lx * sn + lz * cs];
        // Heavy stepped reinforced-concrete foundation plinth & crash podium
        kit.box({ x: pt.x, z: pt.z, y: gy, w: 9.2, d: 9.6, h: 1.55, rot: bridgeRot, color: '#7d838a', topColor: '#697078', reserve: false });
        kit.box({ x: pt.x, z: pt.z, y: gy + 1.55, w: 8.3, d: 8.6, h: 1.85, rot: bridgeRot, color: '#989fa6', topColor: '#828992', reserve: false });
        // Chamfered architectural concrete-and-composite core shaft (tapered in 2 tiers, NOT a plain white box)
        const midY = gy + 3.4;
        const midH = Math.max(4, (deckY - midY) * 0.55);
        kit.box({ x: pt.x, z: pt.z, y: midY, w: 7.2, d: 7.4, h: midH, rot: bridgeRot, color: '#cfd6de', topColor: '#b7c0ca', mat: 'metal', reserve: false });
        kit.box({ x: pt.x, z: pt.z, y: midY + midH, w: 6.7, d: 6.9, h: Math.max(2, totalH - (midY - gy) - midH), rot: bridgeRot, color: '#dde3e9', topColor: '#89939e', mat: 'metal', reserve: false });
        // Recessed vertical glass elevator shaft bays on both track-approach elevations + floor spandrel bands
        kit.box({ x: pt.x, z: pt.z, y: gy + 3.2, w: 7.55, d: 3.4, h: totalH - 4.4, rot: bridgeRot, color: isNight ? '#6086a2' : '#2d5870', mat: 'glass', reserve: false });
        // Architectural crimson vertical spine accent on outer tower face
        kit.box({ x: pt.x - dirIn * 3.55 * sn, z: pt.z - dirIn * 3.55 * cs, y: gy + 2.2, w: 1.15, d: 0.55, h: totalH - 2.4, rot: bridgeRot, color: '#b82830', mat: 'metal', reserve: false });
        // Rooftop louvered penthouse mechanical hood & dark coping parapet
        kit.box({ x: pt.x, z: pt.z, y: gy + totalH, w: 7.3, d: 7.5, h: 0.45, rot: bridgeRot, color: '#39414b', mat: 'metal', reserve: false });
        kit.box({ x: pt.x, z: pt.z, y: gy + totalH + 0.45, w: 5.2, d: 5.4, h: 1.25, rot: bridgeRot, color: '#616a75', topColor: '#7a838e', mat: 'metal', reserve: false });

        // Exposed structural steel corner exoskeleton columns, floor spandrel collars & cross-bracing
        const colH = totalH + 0.2;
        for (const sx of [-1, 1]) {
          for (const sz of [-1, 1]) {
            kit.beam({ from: T(sx * 3.75, 1.4, sz * 3.85), to: T(sx * 3.45, colH, sz * 3.55), thick: 0.42, width: 0.42, color: '#3a434e', mat: 'metal', caps: true });
          }
        }
        const nFloors = Math.max(3, Math.round((deckY - gy - 3) / 3.2));
        for (let f = 1; f <= nFloors; f++) {
          const fy = 3.4 + (f / nFloors) * (deckY - gy - 3.6);
          kit.box({ x: pt.x, z: pt.z, y: gy + fy, w: 7.8, d: 7.9, h: 0.32, rot: bridgeRot, color: '#3d4652', mat: 'metal', reserve: false });
          if (!isLow && f < nFloors) {
            const fyNext = 3.4 + ((f + 1) / nFloors) * (deckY - gy - 3.6);
            for (const sx of [-1, 1]) {
              kit.beam({ from: T(sx * 3.72, fy, -1.7), to: T(sx * 3.72, fyNext, 1.7), thick: 0.14, width: 0.14, color: '#4c5662', mat: 'metal', near: true });
            }
          }
        }
        // Dramatic paired inclined steel V-strut haunches transferring bridge girder loads into the tower podium!
        // On pit-building side, keep strut origin elevated so it clears pit roofs with zero clipping.
        const strutBaseY = nearPit ? Math.max(9.8, (deckY - gy) - 5.0) : 2.6;
        const strutReach = nearPit ? 4.6 : 6.4;
        for (const sx of [-1, 1]) {
          // Primary inclined compression haunch to twin bridge girders
          kit.beam({
            from: T(sx * 3.1, strutBaseY, dirIn * 2.8),
            to: T(sx * 2.85, (deckY - gy) - 1.05, dirIn * (2.8 + strutReach)),
            thick: 0.56, width: 0.62, color: '#353e48', mat: 'metal', caps: true, overTrack: true,
          });
          // Secondary upper tension/gusset tie back to the tower head
          kit.beam({
            from: T(sx * 3.2, (deckY - gy) - 0.9, dirIn * 2.6),
            to: T(sx * 2.85, (deckY - gy) - 1.05, dirIn * (2.8 + strutReach)),
            thick: 0.34, width: 0.38, color: '#485360', mat: 'metal', caps: true, overTrack: true,
          });
          // Gusset node collar block at girder junction
          const jx = pt.x + sx * 2.85 * cs + dirIn * (2.8 + strutReach) * sn;
          const jz = pt.z - sx * 2.85 * sn + dirIn * (2.8 + strutReach) * cs;
          kit.box({ x: jx, z: jz, y: deckY - 1.38, w: 1.05, d: 1.25, h: 0.55, rot: bridgeRot, color: '#2b323b', mat: 'metal', bottom: true, overTrack: true, reserve: false });
        }
        // Horizontal tie-beam joining the paired V-struts at mid-height
        if (!isLow) {
          const midSy = 0.5 * (strutBaseY + (deckY - gy) - 1.05);
          const midSz = dirIn * (2.8 + strutReach * 0.5);
          kit.beam({ from: T(-2.98, midSy, midSz), to: T(2.98, midSy, midSz), thick: 0.28, width: 0.28, color: '#45505c', mat: 'metal', caps: true, overTrack: true });
        }
        kit.reserve({ x: pt.x, z: pt.z, r: 13 });
      }
    };

    // Main straight twin aero wing bridges + back-straight wing bridge framing s=3480!
    wingBridge(5340, 14);
    wingBridge(5415, 14);
    wingBridge(3640, 14);

    // 2. Lotus-petal cantilevered canopy pavilions & stilted water-garden team villas
    // Placed in the vast clear eastern campus directly visible from BOTH s=3480 AND s=2280!
    const lakeX = 225, lakeZ = -430;
    if (ctx.clearOfTrack(lakeX, lakeZ, 95, 6)) {
      const gy = kit.groundY(lakeX, lakeZ);
      // Serene jade-blue reflecting water basin (decal on low to preserve DC budget, reflective water on med/high)
      const lakePts = [
        [140, -495], [295, -515], [335, -425], [290, -345], [160, -355], [125, -425],
      ];
      if (isLow) {
        kit.decal({ points: lakePts, color: '#247284', lift: 0.08 });
      } else {
        kit.water({ points: lakePts, y: gy + 0.14, color: '#1d6b80' });
        // Crisp dressed-granite waterside quay coping outlining the reflecting basin
        for (let i = 0; i < lakePts.length; i++) {
          const a = lakePts[i], b = lakePts[(i + 1) % lakePts.length];
          kit.beam({ from: [a[0], gy + 0.36, a[1]], to: [b[0], gy + 0.36, b[1]], thick: 0.72, width: 1.5, color: '#cfd4d8', lit: 0.55 });
        }
      }
      kit.reserve({ points: lakePts, pad: 4 });

      // Water-garden timber & granite pedestrian boardwalk footbridges linking the four lotus villas
      const villas = [
        [182, -455, 1.05, 0.15],
        [258, -468, 0.95, -0.08],
        [208, -388, 0.92, 0.22],
        [282, -395, 1.0, -0.14],
      ];
      if (!isLow) {
        const links = [[0, 1], [0, 2], [1, 3], [2, 3]];
        for (const [ia, ib] of links) {
          const [ax, az] = villas[ia], [bx, bz] = villas[ib];
          const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz);
          const mx = (ax + bx) * 0.5, mz = (az + bz) * 0.5;
          const rotB = Math.atan2(dx, dz);
          const deckY = gy + 1.05;
          kit.box({ x: mx, z: mz, y: deckY, w: 3.4, d: len - 22, h: 0.36, rot: rotB, color: '#a88a68', topColor: '#c4a682', lit: 0.65, reserve: false });
          // Low dark-bronze waterside bridge curbs & concrete water piers
          for (const sx of [-1.55, 1.55]) {
            const nx = Math.cos(rotB) * sx, nz = -Math.sin(rotB) * sx;
            const trim = 11;
            const ux = dx / len, uz = dz / len;
            kit.beam({
              from: [ax + ux * trim + nx, deckY + 0.78, az + uz * trim + nz],
              to: [bx - ux * trim + nx, deckY + 0.78, bz - uz * trim + nz],
              thick: 0.14, color: '#4c545c', mat: mMetal, lit: 0.6,
            });
          }
          for (const f of [0.35, 0.65]) {
            const px = ax + dx * f, pz = az + dz * f;
            kit.cylinder({ x: px, z: pz, y: gy - 0.5, r: 0.52, h: 1.6, sides: 8, color: '#7a8086', lit: 0.5, reserve: false });
          }
        }
      }

      // Four iconic sculptural lotus-petal cantilevered team pavilions rising over the water garden
      const lotusPavilion = (px, pz, scale = 1, rot = 0.15) => {
        const g = kit.groundY(px, pz);
        const { pt } = localFrame(px, g, pz, rot);
        const vw = 22 * scale, vd = 18 * scale, vh = 11.4 * scale;

        // Stilted waterside granite & teak quay terrace deck plunging cleanly into the jade basin
        kit.box({ x: px, z: pz, y: g + 0.65, w: vw + 7.5 * scale, d: vd + 7.5 * scale, h: 0.95, rot, color: '#d8d4cc', topColor: '#bfa27e', lit: 0.65, reserve: false });
        if (!isLow) {
          for (const sx of [-1, 0, 1]) {
            for (const sz of [-1, 1]) {
              const [sxw, , szw] = pt(sx * (vw * 0.5 + 2.4 * scale), 0, sz * (vd * 0.5 + 2.4 * scale));
              kit.cylinder({ x: sxw, z: szw, y: g - 0.8, r: 0.55 * scale, h: 1.6, sides: 8, color: '#6b727a', lit: 0.5, reserve: false });
            }
          }
        }

        // Double-height glazed Jiangnan team villa podium with vertical piers, balcony datum & crimson frieze
        const b = kit.building({ x: px, z: pz, y: g + 1.55, w: vw, d: vd, h: vh, rot, style: 'glass', color: '#84bcd6', roof: 'flat', roofColor: '#e8edf2', reserve: false });
        const topY = b ? b.top : g + 1.55 + vh;
        if (!isLow) {
          // Corner architectural limestone pilasters & overhanging mid-level hospitality terrace balcony
          for (const sx of [-1, 1]) {
            for (const sz of [-1, 1]) {
              const [cx, , cz] = pt(sx * (vw * 0.5 + 0.2), 0, sz * (vd * 0.5 + 0.2));
              kit.box({ x: cx, z: cz, y: g + 1.55, w: 0.95 * scale, d: 0.95 * scale, h: vh + 0.4, rot, color: '#eef0f2', lit: 0.65, reserve: false });
            }
          }
          kit.box({ x: px, z: pz, y: g + 1.55 + vh * 0.48, w: vw + 2.8 * scale, d: vd + 2.8 * scale, h: 0.55 * scale, rot, color: '#e8eaee', mat: mMetal, lit: 0.65, reserve: false });
          // Lakeside perimeter terrace glass balustrade
          const bw = vw + 7.1 * scale, bd = vd + 7.1 * scale;
          for (const [lx, lz, rw, rd] of [[0, bd * 0.5, bw, 0.12], [0, -bd * 0.5, bw, 0.12], [bw * 0.5, 0, 0.12, bd], [-bw * 0.5, 0, 0.12, bd]]) {
            const [rx, , rz] = pt(lx, 0, lz);
            kit.box({ x: rx, z: rz, y: g + 1.62, w: rw, d: rd, h: 0.92, rot, color: '#709cb4', mat: mGlass, lit: 0.55, reserve: false });
            kit.box({ x: rx, z: rz, y: g + 2.54, w: rw + 0.06, d: rd + 0.06, h: 0.1, rot, color: '#cfd6de', mat: mMetal, lit: 0.6, reserve: false });
          }
        }
        // Deep lacquered-crimson traditional-modern architectural frieze collar + brushed bronze fascia
        kit.box({ x: px, z: pz, y: topY - 0.1, w: vw + 1.4 * scale, d: vd + 1.4 * scale, h: 1.15 * scale, rot, color: '#bc2830', lit: 0.72, reserve: false });
        kit.box({ x: px, z: pz, y: topY + 1.05 * scale, w: vw + 2.2 * scale, d: vd + 2.2 * scale, h: 0.42 * scale, rot, color: '#dfe4ea', mat: mMetal, lit: 0.7, reserve: false });

        // Central sculpted steel tension ring drum & glazed skylight oculus anchoring the lotus canopy
        const hubY = topY + 1.45 * scale;
        kit.cylinder({ x: px, z: pz, y: hubY, r: 5.4 * scale, rTop: 4.8 * scale, h: 2.3 * scale, sides: isLow ? 10 : 18, color: '#e6ebf0', mat: mMetal, lit: 0.7, reserve: false });
        kit.dome({ x: px, z: pz, y: hubY + 2.2 * scale, r: 4.5 * scale, h: 2.1 * scale, sides: isLow ? 10 : 16, rings: isLow ? 4 : 7, color: '#78acc8', mat: mGlass, lit: 0.7 });

        // True multi-segment sweeping double-curved lotus-petal PTFE canopies with radial steel spine ribs & twin V-struts
        const petals = isLow ? 4 : isHi ? 8 : 6;
        const baseY = hubY + 0.6 * scale;
        const stR = [4.2, 9.2, 14.8, 19.6, 23.2];
        const stW = [2.1, 4.9, 6.2, 4.5, 1.05];
        const stH = [0.2, 1.05, 2.75, 5.25, 7.85];
        for (let i = 0; i < petals; i++) {
          const am = rot + (i / petals) * Math.PI * 2;
          const ca = Math.cos(am), sa = Math.sin(am);
          const tx = -sa, tz = ca;
          const A = [], B = [];
          for (let k = 0; k < stR.length; k++) {
            const rr = stR[k] * scale, ww = stW[k] * scale, hh = stH[k] * scale;
            A.push([px + ca * rr + tx * ww, baseY + hh, pz + sa * rr + tz * ww]);
            B.push([px + ca * rr - tx * ww, baseY + hh, pz + sa * rr - tz * ww]);
          }
          kit.ribbon({ a: A, b: B, color: '#f7f8fa', under: '#cad4df', lit: 0.75 });
          // Sculpted metallic central keel spine + twin splayed V-struts anchoring each petal cleanly into the roof cornice
          const tip = [px + ca * (22.6 * scale), baseY + 7.55 * scale, pz + sa * (22.6 * scale)];
          const mid = [px + ca * (14.4 * scale), baseY + 2.65 * scale, pz + sa * (14.4 * scale)];
          const root = [px + ca * (4.4 * scale), baseY + 0.15 * scale, pz + sa * (4.4 * scale)];
          if (!isLow) {
            kit.beam({ from: root, to: mid, thick: 0.42 * scale, color: '#cfd8e2', mat: mMetal, lit: 0.68 });
            kit.beam({ from: mid, to: tip, thick: 0.30 * scale, color: '#dce4ec', mat: mMetal, lit: 0.68 });
            // Twin V-splayed cantilevered steel piers from the roof ring to the petal belly
            for (const sv of [-1, 1]) {
              kit.beam({
                from: [px + ca * (7.6 * scale) + tx * (sv * 2.1 * scale), topY + 0.9 * scale, pz + sa * (7.6 * scale) + tz * (sv * 2.1 * scale)],
                to: [px + ca * (14.6 * scale) + tx * (sv * 1.4 * scale), baseY + 2.55 * scale, pz + sa * (14.6 * scale) + tz * (sv * 1.4 * scale)],
                thick: 0.34 * scale, color: '#bcc6d0', mat: mMetal, lit: 0.65,
              });
            }
          } else {
            kit.beam({ from: [px + ca * (7.6 * scale), topY + 0.8 * scale, pz + sa * (7.6 * scale)], to: mid, thick: 0.48 * scale, color: '#d4dce4', mat: mMetal });
          }
        }
      };

      for (const [vx, vz, vs, vr] of villas) lotusPavilion(vx, vz, vs, vr);
    }

    // 3. Pudong-inspired sculpted contemporary skyline rising along the eastern horizon (visible in s=3480 & s=2280)
    const reserveRect = (x, z, w, d, rot = 0, pad = 9.0) => {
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
    const safeBld = (o) => {
      const r = Math.hypot(o.w || 22, o.d || o.w || 22) * 0.55;
      if (!ctx.clearOfTrack(o.x, o.z, r, 5)) return null;
      reserveRect(o.x, o.z, o.w || 22, o.d || o.w || 22, o.rot || 0, 9.0);
      return kit.building(o);
    };

    // Shanghai World Financial Center ("Bottle Opener"): tapered glass shaft + chamfered megacolumns + open trapezoidal portal crown
    if (ctx.clearOfTrack(555, -455, 30, 6)) {
      const cx = 555, cz = -455, rot = 0.14;
      const b = kit.building({ x: cx, z: cz, w: 34, d: 28, h: 138, rot, style: 'glass', color: '#82bad6', roof: 'flat', roofColor: '#cfd8e0' });
      if (b) {
        const { pt } = localFrame(cx, b.top, cz, rot);
        // Sculpted corner vertical aluminum fins running up the tower shaft (med/high)
        if (!isLow) {
          for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
            const [fx, , fz] = pt(sx * 17.2, 0, sz * 14.2);
            kit.box({ x: fx, z: fz, y: b.y, w: 1.1, d: 1.1, h: b.h + 2, rot, color: '#d6e0ea', mat: mMetal, reserve: false });
          }
        }
        // Tapered twin flanking portal piers + inner dark-steel aperture jambs framing the iconic sky portal
        for (const sz of [-1, 1]) {
          const [px, py, pz] = pt(0, 0, sz * 10.6);
          kit.box({ x: px, z: pz, y: py, w: 29, d: 6.4, h: 32, rot, color: '#c4d4e2', mat: mMetal, reserve: false });
          const [jx, , jz] = pt(0, 0, sz * 7.2);
          kit.box({ x: jx, z: jz, y: py, w: 28, d: 0.7, h: 30, rot, color: '#3b4a58', mat: mMetal, reserve: false });
        }
        // Glazed upper observation sky-bridge spanning across the portal apex + cantilevered aluminum blade crown
        kit.box({ x: cx, z: cz, y: b.top + 28, w: 27, d: 27, h: 6.2, rot, color: '#6ea8c8', mat: mGlass, reserve: false });
        kit.box({ x: cx, z: cz, y: b.top + 34.2, w: 29, d: 28.5, h: 4.5, rot, color: '#dce4ec', mat: mMetal, reserve: false });
        if (!isLow) {
          // Crisp brushed-steel diagonal X-brace trusses on the upper mechanical transition band
          for (const sx of [-14.2, 14.2]) {
            kit.beam({ from: pt(sx, -14, -13), to: pt(sx, 0, 13), thick: 0.65, color: '#dce4ec', mat: mMetal });
            kit.beam({ from: pt(sx, -14, 13), to: pt(sx, 0, -13), thick: 0.65, color: '#dce4ec', mat: mMetal });
          }
        }
      }
    }

    // Shanghai Tower: 5-zone gracefully twisting spiral glass supertall with cantilevered mechanical refuge rings
    if (ctx.clearOfTrack(625, -515, 30, 6)) {
      const cx = 625, cz = -515;
      const tiers = [
        [36, 32, 56, 0.12, '#72aecf'],
        [32, 28, 44, 0.34, '#84bcd9'],
        [28, 25, 38, 0.56, '#9ac8e0'],
        [24, 21, 34, 0.78, '#b2d4e6'],
        [19, 17, 30, 1.00, '#c8e0ee'],
      ];
      let curY = undefined;
      let lastRot = 1.0;
      for (let i = 0; i < tiers.length; i++) {
        const [tw, td, th, tr, col] = tiers[i];
        const b = kit.building({ x: cx, z: cz, y: curY, w: tw, d: td, h: th, rot: tr, style: 'glass', color: col, roof: 'flat', roofColor: '#d8e0e6', reserve: i === 0 });
        if (!b) break;
        curY = b.top;
        lastRot = tr;
        // Cantilevered silver-white mechanical refuge-floor ring separating each twisting atrium zone
        kit.box({ x: cx, z: cz, y: curY - 0.8, w: tw + 1.4, d: td + 1.4, h: 1.4, rot: tr, color: '#dfe6ee', mat: mMetal, reserve: false });
      }
      if (curY) {
        // Sculpted asymmetric blade parapet crown
        kit.box({ x: cx, z: cz, y: curY + 0.6, w: 18, d: 5.5, h: 12, rot: lastRot, color: '#dce4ec', mat: mMetal, reserve: false });
      }
    }

    // Jin Mao Pagoda-Tiered Supertall at (585, -365): rhythmic 5-step silver-steel & sapphire pagoda silhouette + lattice spire
    if (ctx.clearOfTrack(585, -365, 26, 6)) {
      const cx = 585, cz = -365, rot = 0.14;
      const steps = [
        [30, 26, 46, '#6ca4c4'],
        [26, 22, 34, '#7cb2d0'],
        [22, 19, 26, '#8ec0dc'],
        [18, 16, 20, '#a2cce4'],
        [13.5, 13.5, 16, '#b8d8ec'],
      ];
      let curY = undefined;
      for (let i = 0; i < steps.length; i++) {
        const [sw, sd, sh, sc] = steps[i];
        const b = kit.building({ x: cx, z: cz, y: curY, w: sw, d: sd, h: sh, rot, style: 'glass', color: sc, roof: 'flat', roofColor: '#d6dee6', reserve: i === 0 });
        if (!b) break;
        curY = b.top;
        kit.box({ x: cx, z: cz, y: curY - 0.5, w: sw + 1.6, d: sd + 1.6, h: 0.95, rot, color: '#dfe6ee', mat: mMetal, reserve: false });
      }
      if (curY) {
        towerCrown(kit, { x: cx, y: curY + 0.45, z: cz, w: 12, d: 12, rot, crownH: 7.5, color: '#dfe6ee', glassColor: '#6ca4c4', spireH: 24 });
      }
    }

    // Oriental Pearl Broadcast Tower at (515, -365): glazed geodesic base, 3-tube core, tripod legs with mini-pearls, ribbed glass-belted spheres & broadcast spire
    if (ctx.clearOfTrack(515, -365, 26, 6)) {
      const nx = 515, nz = -365;
      const gy = kit.groundY(nx, nz);

      // Glazed geodesic atrium base pavilion + granite pedestal plinth
      geodesicDome(kit, {
        x: nx, y: gy, z: nz, r: 21, h: 7.5, drumH: 5.5,
        shellColor: '#7eb2ce', shellMat: 'glass', ribColor: '#dce2ea', ribMat: 'metal',
        drumColor: '#e2e6ea', diagrid: !isLow, rings: 2, ribs: isLow ? 8 : 14, oculus: false, colonnade: !isLow,
      });

      // Multi-tube vertical core shafts (3 equilateral tubes on med/high, single tapered shaft on low) + sky-brace collars
      if (isLow) {
        kit.cylinder({ x: nx, z: nz, y: gy + 6, r: 7.5, rTop: 5.2, h: 144, sides: 10, color: '#d8dfe6', mat: mMetal, reserve: false });
      } else {
        for (let i = 0; i < 3; i++) {
          const a = (i / 3) * Math.PI * 2 + 0.52;
          kit.cylinder({
            x: nx + Math.cos(a) * 4.4, z: nz + Math.sin(a) * 4.4, y: gy + 4,
            r: 3.1, rTop: 2.3, h: 146, sides: isHi ? 12 : 8, color: '#dde3ea', mat: mMetal, reserve: false,
          });
        }
        // Horizontal architectural steel tie-collars banding the triple-core shafts
        for (const cy of [28, 42, 78, 94, 108, 138]) {
          kit.cylinder({ x: nx, z: nz, y: gy + cy, r: 7.4, rTop: 7.4, h: 1.6, sides: 14, color: '#bfc8d2', mat: mMetal, reserve: false });
        }
      }

      // Three massive 60-degree tripod buttress legs anchored in sculpted concrete piers + mid-leg miniature accent pearls!
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2;
        const ca = Math.cos(a), sa = Math.sin(a);
        const fx = nx + ca * 25, fz = nz + sa * 25;
        const tx = nx + ca * 6.5, tz = nz + sa * 6.5;
        kit.box({ x: fx, z: fz, y: gy - 1, w: 6.2, d: 6.2, h: 5.5, rot: a, color: '#cfd6de', lit: 0.6, reserve: false });
        kit.beam({ from: [fx, gy + 2, fz], to: [tx, gy + 55, tz], thick: 2.75, color: '#d8e0e8', mat: mMetal });
        if (!isLow) {
          // Miniature mid-leg pearl spheres (signature Oriental Pearl silhouette!)
          const mx = fx + (tx - fx) * 0.52, mz = fz + (tz - fz) * 0.52;
          kit.dome({ x: mx, z: mz, y: gy + 29.5, r: 4.9, h: 4.9, cut: 2, sides: 12, rings: 6, color: '#d47492', mat: mMetal });
          kit.cylinder({ x: mx, z: mz, y: gy + 28.4, r: 5.1, rTop: 5.1, h: 1.3, sides: 12, color: '#588eac', mat: mGlass, reserve: false });
        }
      }

      // Helper for ribbed, panoramic-glass-belted Oriental Pearl observation spheres
      const pearlSphere = (sy, r, glassH) => {
        kit.dome({ x: nx, z: nz, y: gy + sy, r, h: r, cut: 2, sides: isLow ? 12 : 22, rings: isLow ? 6 : 10, color: '#cf6c8b', mat: mMetal });
        // Recessed sapphire panoramic observation window band at the sphere equator + silver gallery collars
        kit.cylinder({ x: nx, z: nz, y: gy + sy - glassH * 0.5, r: r * 1.015, rTop: r * 1.015, h: glassH, sides: isLow ? 12 : 22, color: '#4c86a8', mat: mGlass, reserve: false });
        kit.cylinder({ x: nx, z: nz, y: gy + sy + glassH * 0.5, r: r * 1.045, rTop: r * 1.02, h: 0.95, sides: isLow ? 12 : 22, color: '#e2e8ee', mat: mMetal, reserve: false });
        kit.cylinder({ x: nx, z: nz, y: gy + sy - glassH * 0.5 - 0.95, r: r * 1.02, rTop: r * 1.045, h: 0.95, sides: isLow ? 12 : 22, color: '#e2e8ee', mat: mMetal, reserve: false });
        if (!isLow) {
          // External metallic meridian structural ribs articulating the geodesic sphere
          const nMer = isHi ? 12 : 8;
          for (let i = 0; i < nMer; i++) {
            const a = (i / nMer) * Math.PI * 2;
            const ca = Math.cos(a), sa = Math.sin(a);
            const rOut = r * 1.025;
            kit.beam({ from: [nx + ca * rOut * 0.45, gy + sy + rOut * 0.89, nz + sa * rOut * 0.45], to: [nx + ca * rOut, gy + sy + glassH * 0.52, nz + sa * rOut], thick: 0.36, color: '#dce4ec', mat: mMetal });
            kit.beam({ from: [nx + ca * rOut * 0.45, gy + sy - rOut * 0.89, nz + sa * rOut * 0.45], to: [nx + ca * rOut, gy + sy - glassH * 0.52, nz + sa * rOut], thick: 0.36, color: '#dce4ec', mat: mMetal });
          }
        }
      };

      pearlSphere(58, 17.6, 4.6);
      pearlSphere(122, 12.6, 3.4);

      // Upper Space-Capsule miniature pearl + stepped broadcast antenna spire with microwave dish collars
      kit.dome({ x: nx, z: nz, y: gy + 150, r: 5.8, h: 5.8, cut: 2, sides: isLow ? 10 : 16, rings: isLow ? 5 : 8, color: '#d87e9a', mat: mMetal });
      kit.cylinder({ x: nx, z: nz, y: gy + 155, r: 2.4, rTop: 0.45, h: 52, sides: isLow ? 8 : 12, color: '#e4eaf0', mat: mMetal, reserve: false });
      for (const [dy, dr, dc] of [[168, 4.6, '#d03842'], [182, 3.6, '#e6ecf2'], [195, 2.4, '#d03842']]) {
        kit.cylinder({ x: nx, z: nz, y: gy + dy, r: dr, rTop: dr * 0.82, h: 1.5, sides: 12, color: dc, mat: mMetal, reserve: false });
      }
      kit.reserve({ x: nx, z: nz, r: 26 });
    }

    // Supporting Pudong glass & hotel mid-rise cluster crowned with mechanical penthouses & fins
    const supporting = [
      [430, -520, 28, 22, 78, 0.14, 'hotel', '#eef0f2', 14],
      [485, -565, 26, 22, 96, 0.14, 'glass', '#7cb6d2', 18],
      [455, -395, 26, 20, 72, 0.14, 'hotel', '#e4e8ec', 0],
      [375, -455, 24, 18, 42, 0.14, 'hotel', '#f0f2f4', 0],
    ];
    for (const [x, z, w, d, h, rot, style, color, spireH] of supporting) {
      const b = safeBld({ x, z, w, d, h, rot, style, color, roof: 'flat', roofColor: '#d4dce2' });
      if (b) {
        if (h >= 75) {
          towerCrown(kit, { x, y: b.top, z, w, d, rot, crownH: 6.2, finH: isHi ? b.h * 0.75 : 0, baseY: b.y + b.h * 0.25, color: '#dce2e8', glassColor: '#5c8aa8', spireH });
        } else {
          roofPlant(kit, { x, y: b.top, z, w, d, rot, parapet: true, parapetColor: '#d8dee4', helipad: h >= 70 });
        }
      }
    }
  },
};
