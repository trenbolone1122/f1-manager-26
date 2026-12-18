// Circuit de Barcelona-Catalunya: sculpted Catalan UFO scoreboard & race control tower,
// Mediterranean paddock hospitality pavilions with louvered canopies, press centre,
// and Montmelo ridge VIP club & terraced hillside villas.

import {
  architecturalPodium,
  canopyRoof,
  localFrame,
  matOf,
  roofPlant,
} from '../landmark-kit.js';

const TAU = Math.PI * 2;

function safePlace(ctx, x, z, r) {
  return ctx.clearOfTrack(x, z, r, 4);
}

function reserveRect(kit, x, z, w, d, rot = 0, pad = 9.5) {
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
}

// Iconic pit-exit Catalan UFO scoreboard & race control tower:
// stepped masonry plinth, fluted core with flaring radial cantilever gusset ribs,
// 360-degree mullioned glass control drum, cantilevered catwalk, segmented
// Catalan crimson/gold scoreboard fascia, double-tier saucer visor, and braced mast.
function buildCatalanUfoTower(kit, x, z, rot) {
  const isLow = kit.quality === 'low';
  const isHi = kit.quality === 'high';
  const mMetal = matOf(kit, 'metal');
  const mGlass = matOf(kit, 'glass');
  const sides = kit.q(10, 18, 28);
  const baseY = kit.groundRange(x, z, 18, 18).lo;

  // 1. Stepped architectural limestone podium + bronze reveal collar
  const pod1 = kit.cylinder({
    x, y: baseY, z,
    r: 9.0, rTop: 8.6, h: 2.2,
    sides, color: '#dfd6c4', lit: 0.45,
  });
  const pod2 = kit.cylinder({
    x, y: pod1.top, z,
    r: 7.4, rTop: 6.9, h: 2.4,
    sides, color: '#ebe3d3', lit: 0.48, reserve: false,
  });
  if (!isLow) {
    // Dark bronze shadow reveal + perimeter podium balustrade ring
    kit.cylinder({
      x, y: pod1.top - 0.15, z,
      r: 8.72, rTop: 8.72, h: 0.3,
      sides, color: '#4d443c', mat: mMetal, lit: 0.4, reserve: false,
    });
    const nCol = isHi ? 12 : 8;
    for (let i = 0; i < nCol; i++) {
      const a = (i / nCol) * TAU + rot;
      const px = x + Math.cos(a) * 7.85;
      const pz = z + Math.sin(a) * 7.85;
      kit.beam({
        from: [px, pod1.top, pz],
        to: [px, pod2.top, pz],
        thick: 0.34, color: '#d5cbb8', lit: 0.45,
      });
    }
    // Recessed entry vestibule facing the paddock
    const { pt } = localFrame(x, baseY, z, rot);
    const [vx, , vz] = pt(7.2, 0, 0);
    kit.box({ x: vx, y: baseY, z: vz, w: 3.6, d: 5.2, h: 3.6, rot, color: '#4a687e', mat: mGlass, lit: 0.5, reserve: false });
    kit.box({ x: vx, y: baseY + 3.6, z: vz, w: 4.4, d: 6.0, h: 0.45, rot, color: '#f0eadc', mat: mMetal, lit: 0.5, reserve: false });
  }

  // 2. Fluted central structural shaft + radial flaring steel cantilever ribs
  const shaftH = 15.2;
  const shaft = kit.cylinder({
    x, y: pod2.top, z,
    r: 4.6, rTop: 4.3, h: shaftH,
    sides, color: '#f1ebe0', lit: 0.5, reserve: false,
  });
  // Lower tapered saucer soffit cone flaring from shaft to UFO underside
  const soffit = kit.cylinder({
    x, y: shaft.top - 0.4, z,
    r: 4.5, rTop: 9.0, h: 2.3,
    sides, color: '#43474e', mat: mMetal, lit: 0.42, reserve: false,
  });

  if (!isLow) {
    const nRibs = isHi ? 12 : 8;
    for (let i = 0; i < nRibs; i++) {
      const a = (i / nRibs) * TAU + rot;
      const ca = Math.cos(a), sa = Math.sin(a);
      // Vertical structural pilaster fin along the core shaft
      kit.beam({
        from: [x + ca * 4.75, pod2.top, z + sa * 4.75],
        to: [x + ca * 4.48, shaft.top - 0.3, z + sa * 4.48],
        thick: 0.38, width: 0.55, color: '#544a42', mat: mMetal, lit: 0.45,
      });
      // Dramatic diagonal cantilever gusset bracket supporting the saucer floor
      kit.beam({
        from: [x + ca * 4.45, shaft.top - 2.6, z + sa * 4.45],
        to: [x + ca * 8.95, soffit.top - 0.1, z + sa * 8.95],
        thick: 0.36, width: 0.48, color: '#5c524a', mat: mMetal, lit: 0.48,
      });
    }
    // Mid-shaft architectural collar rings
    for (const f of [0.34, 0.68]) {
      kit.cylinder({
        x, y: pod2.top + shaftH * f, z,
        r: 4.72, rTop: 4.72, h: 0.34,
        sides, color: '#c45b38', mat: mMetal, lit: 0.5, reserve: false,
      });
    }
  }

  // 3. Cantilevered saucer deck ring + 360-degree mullioned glass control drum
  const deck = kit.cylinder({
    x, y: soffit.top, z,
    r: 9.25, rTop: 9.5, h: 0.78,
    sides, color: '#efe8da', lit: 0.52, reserve: false,
  });
  const drumH = 4.1;
  const drum = kit.cylinder({
    x, y: deck.top, z,
    r: 8.15, rTop: 8.5, h: drumH,
    sides, color: '#4d7390', mat: mGlass, lit: 0.62, reserve: false,
  });

  if (!isLow) {
    // Crisp aluminum vertical mullions around the glazed race-control drum
    const nMul = isHi ? 24 : 16;
    for (let i = 0; i < nMul; i++) {
      const a = (i / nMul) * TAU + rot;
      const ca = Math.cos(a), sa = Math.sin(a);
      kit.beam({
        from: [x + ca * 8.22, deck.top, z + sa * 8.22],
        to: [x + ca * 8.56, drum.top, z + sa * 8.56],
        thick: 0.16, color: '#3b414a', mat: mMetal, lit: 0.5,
      });
    }
    // Horizontal mid-transom band + exterior observation catwalk railing
    kit.cylinder({
      x, y: deck.top + drumH * 0.52, z,
      r: 8.42, rTop: 8.42, h: 0.16,
      sides, color: '#3b414a', mat: mMetal, lit: 0.45, reserve: false,
    });
    const railR = 9.35;
    const nPost = isHi ? 20 : 12;
    for (let i = 0; i < nPost; i++) {
      const a0 = (i / nPost) * TAU + rot;
      const a1 = ((i + 1) / nPost) * TAU + rot;
      const x0 = x + Math.cos(a0) * railR, z0 = z + Math.sin(a0) * railR;
      const x1 = x + Math.cos(a1) * railR, z1 = z + Math.sin(a1) * railR;
      kit.beam({ from: [x0, deck.top, z0], to: [x0, deck.top + 1.15, z0], thick: 0.1, color: '#cfd4dc', mat: mMetal, lit: 0.5 });
      kit.beam({ from: [x0, deck.top + 1.12, z0], to: [x1, deck.top + 1.12, z1], thick: 0.1, color: '#cfd4dc', mat: mMetal, lit: 0.5 });
    }
  }

  // 4. Sculpted UFO saucer visor + Catalan scoreboard crown bezel (crimson & gold architectural bands)
  const visor = kit.cylinder({
    x, y: drum.top, z,
    r: 10.9, rTop: 10.4, h: 0.85,
    sides, color: '#f4f0e6', lit: 0.55, reserve: false,
  });
  const fascia = kit.cylinder({
    x, y: visor.top, z,
    r: 9.75, rTop: 9.45, h: 1.85,
    sides, color: '#2b3038', mat: mMetal, lit: 0.48, reserve: false,
  });
  // Catalan red-gold architectural timing crown bands (purely geometric, brand-free)
  kit.cylinder({
    x, y: visor.top + 0.18, z,
    r: 9.86, rTop: 9.82, h: 0.34,
    sides, color: '#c43228', mat: mMetal, lit: 0.55, reserve: false,
  });
  kit.cylinder({
    x, y: visor.top + 1.38, z,
    r: 9.64, rTop: 9.6, h: 0.26,
    sides, color: '#d8a22e', mat: mMetal, lit: 0.55, reserve: false,
  });
  if (isHi) {
    // Vertical louvered scoreboard fins around the dark crown bezel
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * TAU + rot;
      const ca = Math.cos(a), sa = Math.sin(a);
      kit.beam({
        from: [x + ca * 9.76, visor.top + 0.54, z + sa * 9.76],
        to: [x + ca * 9.62, visor.top + 1.36, z + sa * 9.62],
        thick: 0.14, color: '#464d57', mat: mMetal, lit: 0.45,
      });
    }
  }

  // 5. Recessed upper UFO mechanical cap + braced telemetry antenna spire
  const cap = kit.cylinder({
    x, y: fascia.top, z,
    r: 9.55, rTop: 5.6, h: 0.95,
    sides, color: '#ede7da', lit: 0.52, reserve: false,
  });
  const cup = kit.cylinder({
    x, y: cap.top, z,
    r: 4.5, rTop: 3.9, h: 1.65,
    sides: kit.q(10, 14, 18), color: '#c45b38', mat: mMetal, lit: 0.5, reserve: false,
  });
  const mastBase = cup.top;
  const mastTop = mastBase + 11.8;
  kit.beam({ from: [x, mastBase, z], to: [x, mastTop, z], thick: 0.32, color: '#d6dae0', mat: mMetal, lit: 0.55 });
  if (!isLow) {
    // Three inclined mast guy-struts + dual horizontal telemetry yardarms + aviation tip
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * TAU + rot;
      kit.beam({
        from: [x + Math.cos(a) * 3.1, mastBase - 0.1, z + Math.sin(a) * 3.1],
        to: [x, mastBase + 5.8, z],
        thick: 0.16, color: '#b4bac4', mat: mMetal, lit: 0.5,
      });
    }
    const { pt } = localFrame(x, mastBase, z, rot);
    kit.beam({ from: pt(-2.4, 7.6, 0), to: pt(2.4, 7.6, 0), thick: 0.14, color: '#cfd4dc', mat: mMetal, lit: 0.5 });
    kit.beam({ from: pt(0, 9.6, -1.7), to: pt(0, 9.6, 1.7), thick: 0.12, color: '#cfd4dc', mat: mMetal, lit: 0.5 });
    kit.cylinder({ x, y: mastTop - 0.2, z, r: 0.24, rTop: 0.12, h: 0.65, sides: 8, color: '#cc2c24', mat: mMetal, lit: 0.6, reserve: false });
  }
}

// Vertical Mediterranean brise-soleil sun-louver screen along glass paddock facades (High only)
function addSunLouvers(kit, x, baseY, z, w, d, h, rot, color) {
  if (kit.quality !== 'high') return;
  const { pt } = localFrame(x, baseY, z, rot);
  const count = Math.max(4, Math.round(d / 3.4));
  for (const sx of [-1, 1]) {
    for (let i = 0; i <= count; i++) {
      const lz = (i / count - 0.5) * (d - 2.4);
      const lx = sx * (w * 0.5 + 0.34);
      kit.beam({
        from: pt(lx, 3.6, lz),
        to: pt(lx, h - 0.8, lz),
        thick: 0.14, width: 0.38, color, mat: 'metal', lit: 0.48,
      });
    }
  }
}

export default {
  id: 'barcelona',
  config() {
    return {};
  },
  build(ctx) {
    const { kit, path } = ctx;
    const isLow = kit.quality === 'low';
    const isHi = kit.quality === 'high';
    const mMetal = matOf(kit, 'metal');
    const pitSide = path.pit.sign > 0 ? 'L' : 'R';
    const oppSide = pitSide === 'L' ? 'R' : 'L';
    const p0 = ctx.behindWall(0, pitSide, 40);

    // 1. Warm Mediterranean stone-grey paddock courtyard
    const padC = ctx.behindWall(5, pitSide, 40);
    if (safePlace(ctx, padC.x, padC.z, 18)) {
      kit.decal({ x: padC.x, z: padC.z, w: 46, d: 235, rot: p0.h, color: '#53514c' });
    }

    // 2. Iconic Cylindrical Catalan Pit-Exit UFO Scoreboard & Control Tower (s = +130)
    const ct = ctx.behindWall(130, pitSide, 26);
    if (safePlace(ctx, ct.x, ct.z, 11.5)) {
      buildCatalanUfoTower(kit, ct.x, ct.z, ct.h);
      kit.reserve({ x: ct.x, z: ct.z, r: 21 });
    }

    // 3. Mediterranean Paddock Hospitality Club & Team Pavilions behind pit building
    const pavs = [
      { s: -95, off: 34, w: 14, d: 30, h: 14.0, style: 'stucco', col: '#efe2c8', canopy: true, louvers: false },
      { s: -52, off: 38, w: 15, d: 32, h: 15.2, style: 'glass',  col: '#7ea6c0', canopy: true, louvers: true },
      { s: -8,  off: 39, w: 16, d: 36, h: 16.8, style: 'stucco', col: '#f3e9d6', canopy: true, louvers: false },
      { s: 38,  off: 38, w: 15, d: 32, h: 15.0, style: 'glass',  col: '#769cb8', canopy: true, louvers: true },
      { s: 80,  off: 37, w: 14, d: 28, h: 13.8, style: 'stucco', col: '#ead7b8', canopy: false, louvers: false },
    ];
    for (const pv of pavs) {
      const p = ctx.behindWall(pv.s, pitSide, pv.off);
      if (!safePlace(ctx, p.x, p.z, Math.max(pv.w, pv.d) * 0.52)) continue;
      reserveRect(kit, p.x, p.z, pv.w + 3.4, pv.d + 2.6, p.h, 9.5);
      if (isLow) {
        const b = kit.building({ x: p.x, z: p.z, w: pv.w, d: pv.d, h: pv.h, rot: p.h, style: pv.style, color: pv.col, roof: 'flat', roofColor: '#b98f70' });
        if (pv.canopy) {
          kit.box({ x: p.x, y: b.top + 3.4, z: p.z, w: b.w + 3.0, d: b.d + 2.4, h: 0.55, rot: p.h, color: '#f4eee2', reserve: false });
        } else {
          kit.roof({ x: p.x, y: b.top + 0.4, z: p.z, w: b.w, d: b.d, rot: p.h, kind: 'hip', rise: 3.0, color: '#b85c3a' });
        }
      } else {
        const b = architecturalPodium(kit, {
          x: p.x, z: p.z, w: pv.w, d: pv.d, h: pv.h, rot: p.h,
          style: pv.style, color: pv.col, trimColor: '#d9cbb4',
          accentColor: '#c45b38', roofColor: '#9c7e66',
          colonnade: true, pilasters: true, canopy: false, lit: 0.45,
        });
        if (pv.louvers) addSunLouvers(kit, p.x, b.y, p.z, b.w, b.d, b.h, p.h, '#d5c7b0');
        if (pv.canopy) {
          canopyRoof(kit, {
            x: p.x, y: b.top, z: p.z, w: b.w, d: b.d, rot: p.h,
            clearH: 3.6, overW: 3.4, overD: 2.6,
            roofColor: '#f5f0e4', soffitColor: '#544a42',
            accentColor: '#c45b38', colColor: '#48433e',
            railing: true, vColumns: true, nightWash: false, lit: 0.45,
          });
        } else {
          kit.roof({ x: p.x, y: b.top + 0.3, z: p.z, w: b.w + 1.4, d: b.d + 1.4, rot: p.h, kind: 'hip', rise: 3.2, color: '#b85c3a' });
          roofPlant(kit, { x: p.x, y: b.top, z: p.z, w: b.w * 0.4, d: b.d * 0.4, rot: p.h, parapet: false, plantColor: '#b9b4aa', lit: 0.35 });
        }
      }
    }

    // 4. Rear Hospitality Courtyard Building (second tier behind paddock)
    const rear = ctx.behindWall(6, pitSide, 62);
    if (safePlace(ctx, rear.x, rear.z, 22)) {
      reserveRect(kit, rear.x, rear.z, 18.8, 48.8, rear.h, 9.5);
      if (isLow) {
        const b = kit.building({ x: rear.x, z: rear.z, w: 16, d: 46, h: 15.0, rot: rear.h, style: 'stucco', color: '#ebd8b8', roof: 'none' });
        kit.roof({ x: rear.x, y: b.top, z: rear.z, w: b.w + 2.4, d: b.d + 2.4, rot: rear.h, kind: 'hip', rise: 3.8, color: '#b55a38' });
      } else {
        const b = architecturalPodium(kit, {
          x: rear.x, z: rear.z, w: 16, d: 46, h: 15.0, rot: rear.h,
          style: 'stucco', color: '#ebd8b8', trimColor: '#d8c5a6',
          accentColor: '#b85836', roofColor: '#8d7a68',
          colonnade: true, pilasters: true, canopy: false, lit: 0.42,
        });
        kit.roof({ x: rear.x, y: b.top + 0.2, z: rear.z, w: b.w + 2.8, d: b.d + 2.8, rot: rear.h, kind: 'hip', rise: 4.0, color: '#b55a38' });
      }
    }

    // 5. Rear Main-Stand Welcome & Fan Plaza Pavilions (opposite side behind main stands)
    for (const ds of [-45, 35]) {
      const p = ctx.behindWall(ds, oppSide, 54);
      if (!safePlace(ctx, p.x, p.z, 20)) continue;
      reserveRect(kit, p.x, p.z, 18.4, 36.4, p.h, 9.5);
      if (isLow) {
        const b = kit.building({ x: p.x, z: p.z, w: 16, d: 34, h: 15.5, rot: p.h, style: 'stucco', color: '#f0e2c6', roof: 'none' });
        kit.roof({ x: p.x, y: b.top, z: p.z, w: b.w + 2.0, d: b.d + 2.0, rot: p.h, kind: 'hip', rise: 3.4, color: '#be633f' });
      } else {
        const b = architecturalPodium(kit, {
          x: p.x, z: p.z, w: 16, d: 34, h: 15.5, rot: p.h,
          style: 'stucco', color: '#f0e2c6', trimColor: '#dccbb0',
          accentColor: '#c45b38', roofColor: '#987c64',
          colonnade: true, pilasters: true, canopy: false, lit: 0.42,
        });
        kit.roof({ x: p.x, y: b.top + 0.2, z: p.z, w: b.w + 2.4, d: b.d + 2.4, rot: p.h, kind: 'hip', rise: 3.6, color: '#be633f' });
      }
    }

    // 6. Stadium / Montmelo Ridge VIP Pavilion & Catalan Hillside Villas
    const ridgeSites = [
      { x: 472, z: -562, w: 28, d: 18, h: 14.5, rot: -0.42, style: 'stucco', col: '#f2e6cf', vip: true },
      { x: 518, z: -535, w: 22, d: 15, h: 11.5, rot: -0.35, style: 'stucco', col: '#e7c99f', vip: false },
      { x: 428, z: -590, w: 20, d: 14, h: 12.0, rot: -0.45, style: 'stucco', col: '#eedcc0', vip: false },
      { x: 552, z: -485, w: 24, d: 16, h: 13.0, rot: -0.38, style: 'stucco', col: '#e8d0ad', vip: false },
    ];
    for (const rs of ridgeSites) {
      if (!safePlace(ctx, rs.x, rs.z, 18)) continue;
      reserveRect(kit, rs.x, rs.z, rs.w + 3.0, rs.d + 2.4, rs.rot, 10.0);
      if (isLow) {
        const b = kit.building({ x: rs.x, z: rs.z, w: rs.w, d: rs.d, h: rs.h, rot: rs.rot, style: rs.style, color: rs.col, roof: 'none' });
        if (rs.vip) {
          kit.box({ x: rs.x, y: b.top + 3.4, z: rs.z, w: b.w + 2.4, d: b.d + 2.0, h: 0.6, rot: rs.rot, color: '#f6f3ec', reserve: false });
          kit.arch({ x: rs.x, y: b.top + 4.0, z: rs.z, span: b.w * 0.9, rise: 4.4, thick: 0.7, depth: b.d * 0.8, rot: rs.rot, color: '#f3efe6' });
        } else {
          kit.roof({ x: rs.x, y: b.top, z: rs.z, w: b.w + 1.8, d: b.d + 1.8, rot: rs.rot, kind: 'hip', rise: 3.6, color: '#ba5d39' });
        }
      } else {
        const b = architecturalPodium(kit, {
          x: rs.x, z: rs.z, w: rs.w, d: rs.d, h: rs.h, rot: rs.rot,
          style: rs.style, color: rs.col, trimColor: '#d9c6a8',
          accentColor: rs.vip ? '#c45b38' : null, roofColor: '#9c846e',
          colonnade: rs.vip, pilasters: true, canopy: false, lit: 0.45,
        });
        if (rs.vip) {
          canopyRoof(kit, {
            x: rs.x, y: b.top, z: rs.z, w: b.w, d: b.d, rot: rs.rot,
            clearH: 3.6, overW: 3.0, overD: 2.4,
            roofColor: '#f6f3ec', soffitColor: '#564d46',
            accentColor: '#c45b38', colColor: '#4c4540',
            railing: true, vColumns: true, nightWash: false, lit: 0.48,
          });
          // Multi-ribbed Catalan vaulted roof canopy spanning the VIP terrace
          const { pt } = localFrame(rs.x, b.top + 4.15, rs.z, rs.rot);
          const nArch = isHi ? 5 : 3;
          for (let i = 0; i < nArch; i++) {
            const lz = (i / (nArch - 1) - 0.5) * (b.d * 0.86);
            const [ax, ay, az] = pt(0, 0, lz);
            kit.arch({
              x: ax, y: ay, z: az,
              span: b.w * 0.94, rise: 4.8, thick: 0.52, depth: 0.55,
              rot: rs.rot, color: '#ede7dc', mat: mMetal,
            });
          }
          // Translucent vaulted skylight canopy shell + longitudinal purlins
          kit.arch({
            x: rs.x, y: b.top + 4.2, z: rs.z,
            span: b.w * 0.9, rise: 4.55, thick: 0.22, depth: b.d * 0.82,
            rot: rs.rot, color: '#f5f2eb',
          });
          if (isHi) {
            for (const f of [-0.6, 0, 0.6]) {
              const ang = Math.PI * 0.5 + f * 0.72;
              const lx = Math.cos(ang) * (b.w * 0.47);
              const ly = Math.sin(ang) * 4.8;
              kit.beam({
                from: pt(lx, ly, -b.d * 0.44),
                to: pt(lx, ly, b.d * 0.44),
                thick: 0.2, color: '#c45b38', mat: mMetal, lit: 0.45,
              });
            }
          }
        } else {
          kit.roof({ x: rs.x, y: b.top + 0.2, z: rs.z, w: b.w + 2.2, d: b.d + 2.2, rot: rs.rot, kind: 'hip', rise: 3.8, color: '#ba5d39' });
        }
      }
    }
  },
};
