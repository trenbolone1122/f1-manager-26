// Mexico City (Autodromo / Magdalena Mixhuca) place module: tight enclosing Foro Sol stadium
// amphitheatre wrapping Turns 12-15 with stepped crowd bleachers, detailed architectural exterior,
// cantilevered roof canopy & lighting, copper diagrid geodesic sports palace, and Reforma skyline.
import { geodesicDome, roofPlant, towerCrown, localFrame, matOf } from '../landmark-kit.js';
import { gallery } from '../landmark-facades.js';

export default {
  id: 'mexico-city',

  build(ctx) {
    const { kit } = ctx;
    const isLow = ctx.quality === 'low';
    const isHi = ctx.quality === 'high';
    const mMetal = matOf(kit, 'metal'), mGlass = matOf(kit, 'glass');

    const reserveRect = (x, z, w, d, rot = 0, pad = 8.5) => {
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
      const r = Math.hypot(o.w || 20, o.d || o.w || 20) * 0.56;
      if (!ctx.clearOfTrack(o.x, o.z, r, 4)) return null;
      reserveRect(o.x, o.z, o.w || 20, o.d || o.w || 20, o.rot || 0, 8.0);
      return kit.building(o);
    };

    // -------------------------------------------------------------------------
    // 1. Tightly Enclosing Foro Sol Stadium Amphitheatre wrapping Turns 12-15
    //    Local +Z faces the track (spectator sightline). Concrete stepped bowl
    //    with continuous seat banks, fine-grain multi-tone seated crowd clusters,
    //    vomitory tunnels, ribbed concrete-and-steel exterior concourse facade,
    //    glazed VIP hospitality suites, and cantilevered canopy roof with masts.
    // -------------------------------------------------------------------------
    const CROWD_PALETTE = [
      '#343a42', '#e4dfd6', '#28425c', '#9e2e28', '#2a5a44',
      '#4e5660', '#c88c38', '#24666c', '#d8d0c4', '#7e2a28',
      '#3c4c5c', '#b84836',
    ];

    const stadiumBowlWing = ({ x, z, len, depth = 26, rot = 0, roof = true, exteriorRibs = false, seed = 1 }) => {
      const g = kit.groundY(x, z);
      const { pt } = localFrame(x, g, z, rot);
      const halfD = depth * 0.5;
      const frontZ = halfD;
      const backZ = -halfD;

      // Trackside architectural concrete retaining wall + dark circuit sponsor fascia + teal/ochre trim
      const [fwx, , fwz] = pt(0, 0, frontZ - 0.75);
      kit.box({ x: fwx, z: fwz, y: g, w: len, d: 1.6, h: 3.0, rot, color: '#b4aba0', topColor: '#c8c0b4', reserve: false });
      kit.box({ x: fwx, z: fwz, y: g + 1.15, w: len + 0.25, d: 1.72, h: 1.15, rot, color: '#242b33', reserve: false });
      kit.box({ x: fwx, z: fwz, y: g + 2.30, w: len + 0.35, d: 1.78, h: 0.42, rot, color: '#1d787e', reserve: false });
      if (!isLow) {
        const [rlx, , rlz] = pt(0, 0, frontZ - 0.12);
        kit.box({ x: rlx, z: rlz, y: g + 3.55, w: len, d: 0.20, h: 0.24, rot, color: '#384048', mat: mMetal, reserve: false });
      }

      // Structural rear concourse core (dark recessed shadow core if exteriorRibs enabled for P14 view)
      const rearD = depth * 0.40;
      const rearZ = backZ + rearD * 0.5;
      const [bx, , bz] = pt(0, 0, rearZ);
      kit.box({
        x: bx, z: bz, y: g, w: len, d: rearD, h: 17.6, rot,
        color: exteriorRibs && !isLow ? '#3e444c' : '#b8aea0', topColor: '#9e9588', reserve: false,
      });

      // Architectural ribbed Mexican stadium exterior (horizontal cantilevered concourse walkways,
      // vertical concrete structural pier buttresses, and warm terracotta/teal fascia bands)
      if (exteriorRibs && !isLow) {
        const [exZ] = [backZ - 0.45];
        for (const cy of [5.4, 11.2, 16.8]) {
          const [cx, , cz] = pt(0, 0, exZ);
          kit.box({ x: cx, z: cz, y: g + cy, w: len + 1.2, d: 1.6, h: 0.85, rot, color: '#dad2c4', reserve: false });
          kit.box({ x: cx, z: cz, y: g + cy + 0.85, w: len + 0.8, d: 0.45, h: 0.95, rot, color: '#283038', mat: mMetal, reserve: false });
        }
        // Subtle architectural accent band along the upper mezzanine parapet
        const [tx0, , tz0] = pt(0, 0, backZ - 0.85);
        kit.box({ x: tx0, z: tz0, y: g + 17.6, w: len + 1.4, d: 0.75, h: 1.35, rot, color: '#1d787e', reserve: false });
        const nPiers = Math.max(6, Math.floor(len / 13));
        for (let i = 0; i <= nPiers; i++) {
          const px = ((i / nPiers) - 0.5) * (len - 2.0);
          const [cpx, , cpz] = pt(px, 0, backZ - 0.55);
          kit.box({ x: cpx, z: cpz, y: g, w: 1.45, d: 1.85, h: 24.4, rot, color: '#cfc6b8', reserve: false });
        }
      }

      // Steep multi-tier precast concrete bleacher bowl facing +local Z
      const tierCount = isLow ? 2 : isHi ? 8 : 5;
      const bowlSpan = depth - 4.4;
      const stepD = bowlSpan / tierCount;
      const aisleCount = isLow ? 0 : Math.max(2, Math.floor(len / 22));
      const seatDeckCols = ['#2a4e56', '#33424d', '#483b38', '#2a565c'];

      for (let t = 0; t < tierCount; t++) {
        const f = t / Math.max(1, tierCount - 1);
        const ty = 3.1 + f * 14.3;
        const tz = (frontZ - 1.85) - (t + 0.5) * stepD;
        const [tx, , tzz] = pt(0, 0, tz);
        // Sun-weathered precast concrete step with continuous dark stadium seat-bench deck
        kit.box({
          x: tx, z: tzz, y: g, w: len - 0.8, d: stepD + 0.35, h: ty, rot,
          color: '#9c958b', topColor: seatDeckCols[t % seatDeckCols.length], reserve: false,
        });
        if (!isLow) {
          // Subtle concrete tread nosing & shadow kick-riser
          const [nx, , nz] = pt(0, 0, tz + stepD * 0.46);
          kit.box({ x: nx, z: nz, y: g + ty - 0.32, w: len - 0.6, d: 0.34, h: 0.32, rot, color: '#c4bcb0', reserve: false });
          // Continuous seat backrest strip along the back of every row (eliminates bare concrete voids)
          const [sbx, , sbz] = pt(0, 0, tz - stepD * 0.24);
          kit.box({
            x: sbx, z: sbz, y: g + ty, w: len - 1.6, d: 0.32, h: 0.52, rot,
            color: t % 2 === 0 ? '#2b5962' : '#3a4652', reserve: false,
          });
          // Dense, fine-grain spectator crowd clusters along every tier (natural scale & varied tones)
          const secW = (len - 2.6) / (aisleCount + 1);
          const clustersPerSec = isHi ? 6 : 3;
          for (let sec = 0; sec <= aisleCount; sec++) {
            const secStart = -len * 0.5 + 1.3 + sec * secW;
            const cSpan = (secW - 1.3) / clustersPerSec;
            for (let k = 0; k < clustersPerSec; k++) {
              const hash = ((seed * 37 + t * 23 + sec * 17 + k * 11) & 1023);
              const cw = cSpan * (0.68 + (hash % 5) * 0.055);
              const ch = 0.58 + ((hash >> 3) % 4) * 0.11;
              const zJit = (((hash >> 6) % 3) - 1) * 0.16;
              const cx = secStart + 0.65 + (k + 0.5) * cSpan;
              const [px, , pz] = pt(cx, 0, tz + zJit);
              kit.box({
                x: px, z: pz, y: g + ty, w: cw, d: Math.min(0.88, stepD * 0.42), h: ch, rot,
                color: CROWD_PALETTE[hash % CROWD_PALETTE.length], reserve: false,
              });
            }
          }
        }
      }

      // Vertical concrete aisle stairways, recessed dark vomitory portals & parapet pilasters
      if (!isLow) {
        for (let a = 1; a <= aisleCount; a++) {
          const ax = -len * 0.5 + (a / (aisleCount + 1)) * len;
          kit.beam({
            from: pt(ax, 3.2, frontZ - 1.5),
            to: pt(ax, 17.6, backZ + 2.6),
            thick: 0.42, width: 1.45, color: '#cbc3b6',
          });
          const [vx, , vz] = pt(ax, 0, 0.35);
          kit.box({ x: vx, z: vz, y: g + 8.6, w: 3.2, d: 2.0, h: 3.1, rot, color: '#202226', reserve: false });
          kit.box({ x: vx, z: vz, y: g + 11.65, w: 3.9, d: 2.3, h: 0.52, rot, color: '#dad2c4', reserve: false });
          // Trackside front-wall concrete pilaster aligned to aisle
          const [plx, , plz] = pt(ax, 0, frontZ - 0.15);
          kit.box({ x: plx, z: plz, y: g, w: 0.72, d: 0.42, h: 3.15, rot, color: '#d0c8ba', reserve: false });
        }
      }

      // Upper recessed glazed VIP Hospitality Suites + architectural penthouse loggia (y = 17.6..24.4)
      const [ux, , uz] = pt(0, 0, backZ + rearD * 0.48);
      if (!isLow) {
        kit.box({ x: ux, z: uz, y: g + 17.6, w: len + 0.6, d: rearD + 0.8, h: 1.25, rot, color: '#1d787e', reserve: false });
      }
      kit.box({ x: ux, z: uz, y: g + (isLow ? 17.6 : 18.85), w: len * 0.98, d: rearD * 0.92, h: isLow ? 6.4 : 5.1, rot, color: '#b45a40', reserve: false });
      const [gx, , gz] = pt(0, 0, backZ + rearD - 0.75);
      kit.box({ x: gx, z: gz, y: g + 19.5, w: len * 0.95, d: 2.6, h: 3.7, rot, color: '#1b3144', mat: mGlass, lit: 0.68, reserve: false });
      if (!isLow) {
        kit.box({ x: ux, z: uz, y: g + 23.6, w: len + 0.8, d: rearD + 1.2, h: 0.90, rot, color: '#d6993d', reserve: false });
      }

      // Cantilevered steel-truss canopy roof overhanging the seating bowl
      if (roof) {
        const roofD = depth * 0.90;
        const roofZ = backZ + roofD * 0.5 + 1.0;
        const [rx, , rz] = pt(0, 0, roofZ);
        kit.box({ x: rx, z: rz, y: g + 25.0, w: len + 4.4, d: roofD, h: 0.95, rot, color: '#f0ece4', mat: mMetal, reserve: false });
        if (!isLow) {
          kit.box({ x: rx, z: rz, y: g + 24.35, w: len + 3.6, d: roofD - 1.2, h: 0.65, rot, color: '#6b737c', mat: mMetal, reserve: false });
        }
        // Bold layered canopy leading edge: charcoal steel fascia + Talavera teal aerodynamic trim
        const lipZ = roofZ + roofD * 0.5;
        const [lx0, , lz0] = pt(0, 0, lipZ);
        kit.box({ x: lx0, z: lz0, y: g + 24.5, w: len + 4.8, d: 0.85, h: 1.45, rot, color: '#2b343e', mat: mMetal, reserve: false });
        if (!isLow) {
          kit.box({ x: lx0, z: lz0, y: g + 25.45, w: len + 5.0, d: 0.92, h: 0.52, rot, color: '#1f848a', mat: mMetal, reserve: false });
        }

        // Exposed rear pylon masts, cantilevered truss rafters, tension tie-back stays & roof floodlights
        const nBays = isLow ? 2 : isHi ? 10 : 6;
        for (let i = 0; i < nBays; i++) {
          const lx = ((i / (nBays - 1)) - 0.5) * (len - 4);
          kit.beam({ from: pt(lx, 0, backZ + 0.5), to: pt(lx, 31.4, backZ + 0.5), thick: 1.05, width: 1.2, color: '#e2ded6', mat: mMetal });
          if (!isLow) {
            kit.beam({ from: pt(lx, 24.4, backZ + 0.5), to: pt(lx, 25.3, lipZ), thick: 0.72, color: '#4c555f', mat: mMetal });
            kit.beam({ from: pt(lx, 31.2, backZ + 0.5), to: pt(lx, 25.9, lipZ - 2.5), thick: 0.38, color: '#cfd6de', mat: mMetal });
            kit.beam({ from: pt(lx, 17.6, backZ + 1.8), to: pt(lx, 24.3, lipZ - 1.2), thick: 0.44, color: '#6e7680', mat: mMetal });
            if (i % 2 === 1) {
              const [flx, , flz] = pt(lx, 0, lipZ + 0.55);
              kit.box({
                x: flx, z: flz, y: g + 26.1, w: 3.4, d: 0.78, h: 1.1, rot,
                color: ctx.isNight ? '#fff2d2' : '#e6ebf0', mat: ctx.isNight ? 'emis' : mMetal, reserve: false,
              });
            }
          }
        }
      }

      if (ctx.isNight) {
        const [ex, , ez] = pt(0, 0, 2.0);
        kit.box({ x: ex, z: ez, y: g + 24.25, w: len * 0.92, d: 0.55, h: 0.28, rot, color: '#ffe4b0', mat: 'emis', reserve: false });
      }
      reserveRect(x, z, len + 7, depth + 6, rot, 9.0);
    };

    // Enclose Turns 12-15 tightly on ALL SIDES cleanly outside the real run-off barriers:
    // 1A. North Main Foro Sol Bowl — directly ahead of P15, front parapet cleanly behind Turn 14 run-off wall
    stadiumBowlWing({ x: -566, z: -450, len: 112, depth: 26, rot: 0.0, roof: true, seed: 11 });
    // 1B. North-West Exit Bowl — hugs Turn 15 sweep seamlessly from North Main Bowl toward Peraltada
    stadiumBowlWing({ x: -656, z: -426, len: 78, depth: 24, rot: 0.14, roof: true, seed: 23 });
    // 1C. West Entry Bleacher Wall — tight on left of T13-14 straight, framing right of TV4 & ahead of P14
    stadiumBowlWing({ x: -582.5, z: -294, len: 108, depth: 26, rot: Math.PI / 2 - 0.06, roof: true, seed: 37 });
    // 1D. East Entry Bleacher Wall — right outside T13-14's eastern run-off wall (x=-490.6) to NE corner
    //     with full ribbed Mexican stadium exterior facade seen straight ahead-right in P14!
    stadiumBowlWing({ x: -475, z: -340, len: 146, depth: 20, rot: -Math.PI / 2 - 0.03, roof: true, exteriorRibs: true, seed: 53 });
    // 1E. South-West Turn 12 Stadium Portal Wing — wraps the left/outside of Turn 12 approaching P14
    //     AND closes the southern background directly behind the oncoming cars in TV4!
    if (!isLow && ctx.clearOfTrack(-518, -175, 16, 3)) {
      stadiumBowlWing({ x: -518, z: -175, len: 78, depth: 22, rot: Math.PI - 0.14, roof: true, seed: 71 });
    }

    // 1F. Iconic South-Infield Foro Sol F1 Podium Stage & VIP Hospitality Deck inside Turns 14-15
    if (ctx.clearOfTrack(-608, -332, 12, 3)) {
      const gx = -608, gz = -332, rot = Math.PI + 0.16;
      const g = kit.groundY(gx, gz);
      const { pt } = localFrame(gx, g, gz, rot);
      kit.box({ x: gx, z: gz, y: g, w: 30, d: 13, h: 4.5, rot, color: '#d4cab8', topColor: '#bfb5a4', reserve: false });
      kit.box({ x: gx, z: gz, y: g + 4.5, w: 28, d: 11, h: 4.8, rot, color: '#1d3448', mat: mGlass, lit: 0.65, reserve: false });
      kit.box({ x: gx, z: gz, y: g + 9.3, w: 31, d: 13.8, h: 1.2, rot, color: '#1d787e', reserve: false });
      // Ground concourse and setback open-view judges' gallery aligned with the canopy.
      gallery(kit, { x:gx, y:g, z:gz, rot, w:30, d:13, h:4.5, bays:[7,3], gap:.51,
        entrance:true, bottom:.56, glass:['#244856','#305969'], frame:'#f0e2ce', returnColor:'#965342' });
      gallery(kit, { x:gx, y:g+4.5, z:gz, rot, w:28, d:11, h:4.8, bays:[7,3], gap:.13,
        frame:'#c5cec6', returnColor:'#1f5f64', shade:.64, cross:.82 });
      const [rx, , rz] = pt(0, 0, 2.0);
      kit.box({ x: rx, z: rz, y: g + 14.8, w: 32, d: 15, h: 0.9, rot, color: '#f2eee6', mat: mMetal, reserve: false });
      if (!isLow) {
        kit.box({ x: rx, z: rz, y: g + 14.3, w: 32.4, d: 15.4, h: 0.55, rot, color: '#b84634', mat: mMetal, reserve: false });
        for (const lx of [-13, -4.5, 4.5, 13]) {
          kit.beam({ from: pt(lx, 10.2, -5.0), to: pt(lx, 15.0, -5.0), thick: 0.72, color: '#e6e2da', mat: mMetal });
          kit.beam({ from: pt(lx, 10.2, 4.2), to: pt(lx, 14.6, 8.2), thick: 0.55, color: '#cdd4dc', mat: mMetal });
        }
      }
      reserveRect(gx, gz, 34, 17, rot, 8.5);
    }

    // 1G. Tall Stadium Corner Floodlight Masts framing the Foro Sol arena skyline
    if (!isLow) {
      for (const [fx, fz, frot] of [
        [-498, -448, -0.7],
        [-622, -454, 0.2],
        [-598, -240, 1.3],
      ]) {
        if (ctx.clearOfTrack(fx, fz, 8, 4)) {
          kit.floodlight({ x: fx, z: fz, h: 38, rot: frot });
          kit.reserve({ x: fx, z: fz, r: 10 });
        }
      }
    }

    // -------------------------------------------------------------------------
    // 2. Iconic Copper-Ribbed Geodesic Sports Palace Dome (Palacio de los Deportes)
    // -------------------------------------------------------------------------
    const dx = -28, dz = -268;
    if (ctx.clearOfTrack(dx, dz, 58, 5)) {
      const g = kit.groundY(dx, dz);
      const R = 50;
      const pSides = kit.q(14, 24, 32);
      kit.cylinder({ x: dx, z: dz, y: g, r: R + 6.5, rTop: R + 4.8, h: 3.2, sides: pSides, color: '#c4b4a0', capColor: '#d4c6b2', reserve: false });
      geodesicDome(kit, {
        x: dx, y: g + 3.2, z: dz, r: R, h: 25.5, drumH: 10.8,
        shellColor: '#a6764c', shellMat: 'metal',
        ribColor: '#664a32', ribMat: 'metal',
        drumColor: '#d6ccbc', diagrid: true,
        rings: 4, ribs: kit.q(10, 18, 22), oculus: true, colonnade: true, lit: 0.55,
      });
      const piers = kit.q(8, 16, 20);
      for (let i = 0; i < piers; i++) {
        const a = (i / piers) * Math.PI * 2;
        const c = Math.cos(a), s = Math.sin(a);
        kit.beam({
          from: [dx + c * (R + 5.8), g, dz + s * (R + 5.8)],
          to: [dx + c * (R * 0.96), g + 14.6, dz + s * (R * 0.96)],
          thick: 1.45, width: 1.2, color: '#cfc4b2',
        });
      }
      kit.reserve({ x: dx, z: dz, r: R + 12 });
    }

    // -------------------------------------------------------------------------
    // 3. Warm terracotta, ochre, coral & cantera Mexico City urban pavilions
    // -------------------------------------------------------------------------
    const cdmxBlocks = [
      [-132, -268, 32, 22, 22, -0.25, 'stucco', '#e29e78'],
      [68, -252, 34, 22, 24, -0.25, 'stucco', '#ecc898'],
      [-105, -352, 30, 20, 28, -0.25, 'stone', '#c8b29a'],
      [25, -335, 32, 22, 32, -0.25, 'hotel', '#ebe2d4'],
      [-495, -622, 38, 22, 20, -0.56, 'stucco', '#dc8c6c'],
      [-430, -660, 34, 22, 26, -0.56, 'stucco', '#ebd6ae'],
      [-555, -665, 32, 20, 22, -0.56, 'stone', '#c4aa90'],
      [-365, -630, 36, 22, 28, -0.56, 'stucco', '#e6c294'],
      [-460, -720, 32, 24, 44, -0.56, 'hotel', '#e8dfd0'],
    ];
    for (const [x, z, w, d, h, rot, style, color] of cdmxBlocks) {
      const b = safeBld({ x, z, w, d, h, rot, style, color, roof: 'flat', roofColor: '#cbbda8' });
      if (b && !isLow) {
        roofPlant(kit, {
          x, y: b.top, z, w, d, rot,
          parapet: true, parapetColor: '#e2d8c8',
          plantColor: '#989ca2', lit: 0.4,
        });
      }
    }

    // -------------------------------------------------------------------------
    // 4. Paseo de la Reforma contemporary skyscraper cluster rising in front of the mountains
    // -------------------------------------------------------------------------
    const reformaTowers = [
      [-375, -735, 28, 24, 118, -0.56, 'glass', '#6ca4b6', '#c8aa7e', 16],
      [-310, -775, 30, 24, 142, -0.56, 'glass', '#88b6c8', '#dcd4c4', 22],
      [-245, -715, 26, 22, 98, -0.56, 'hotel', '#e6dfd0', '#7ca8b8', 0],
      [-425, -795, 26, 22, 92, -0.56, 'glass', '#b49872', '#ded6c8', 0],
      [-190, -765, 28, 22, 112, -0.56, 'glass', '#7aa698', '#e6dfd0', 14],
    ];
    for (const [x, z, w, d, h, rot, style, color, crownCol, spireH] of reformaTowers) {
      const b = safeBld({ x, z, w, d, h, rot, style, color, roof: 'flat', roofColor: '#d0c8bc' });
      if (b) {
        towerCrown(kit, {
          x, y: b.top, z, w, d, rot,
          crownH: 8.5, finH: isLow ? 0 : h * 0.92, baseY: b.y,
          color: crownCol, glassColor: '#3a5d74',
          accentColor: '#f2e4c4', spireH, lit: 0.55,
        });
      }
    }

    // Park tree belt around Magdalena Mixhuca sports park
    if (ctx.clearOfTrack(-95, -210, 12, 4)) {
      kit.treeLine({ from: [-150, -225], to: [85, -205], spacing: 18, kind: 'broadleaf', scale: 1.0 });
    }
  },
};
