// Hungaroring (Mogyorod): modern rebuilt paddock hospitality terrace with cambered canopies,
// pit-exit race-control tower with Hungarian tri-tone architectural frieze, fan concourse
// pavilions behind the main stands, and ribbed Mogyorod crest belvedere rotunda & villas.

import {
  architecturalPodium,
  controlTower,
  geodesicDome,
  localFrame,
  matOf,
  roofPlant,
} from '../landmark-kit.js';

const TAU = Math.PI * 2;

function safePlace(ctx, x, z, r) {
  return ctx.clearOfTrack(x, z, r, 4);
}

// Contemporary cambered Hungaroring paddock terrace canopy:
// V-columns, curved structural arch ribs beneath a brushed-white shell,
// dark graphite soffit contrast, crisp tri-tone fascia reveal, and glass balustrade.
function addCamberedPaddockCanopy(kit, x, topY, z, w, d, rot, roofCol, trimCol) {
  const isLow = kit.quality === 'low';
  const isHi = kit.quality === 'high';
  const mMetal = matOf(kit, 'metal');
  const mGlass = matOf(kit, 'glass');
  const { pt } = localFrame(x, topY, z, rot);

  if (isLow) {
    kit.box({ x, y: topY + 3.2, z, w: w + 3.0, d: d + 2.2, h: 0.55, rot, color: roofCol, reserve: false });
    return;
  }

  // Sculpted V-columns along both sides
  const zStations = isHi ? [-0.42, -0.14, 0.14, 0.42] : [-0.38, 0, 0.38];
  for (const sx of [-1, 1]) {
    for (const fz of zStations) {
      const lx = sx * (w * 0.43);
      const lz = fz * d;
      kit.beam({ from: pt(lx, 0, lz), to: pt(lx + sx * 0.55, 3.35, lz - 0.45), thick: 0.22, color: trimCol, mat: mMetal, lit: 0.48 });
      kit.beam({ from: pt(lx, 0, lz), to: pt(lx + sx * 0.55, 3.35, lz + 0.45), thick: 0.22, color: trimCol, mat: mMetal, lit: 0.48 });
    }
  }

  // Gently cambered aerofoil roof ribbon
  const segs = isHi ? 12 : 8;
  const hw = w * 0.5 + 2.7, hd = d * 0.5 + 2.0;
  const edgeA = [], edgeB = [];
  for (let i = 0; i <= segs; i++) {
    const u = i / segs;
    const lx = (u * 2 - 1) * hw;
    const ly = 3.3 + Math.sin(u * Math.PI) * 1.95;
    edgeA.push(pt(lx, ly, -hd));
    edgeB.push(pt(lx, ly, hd));
  }
  kit.ribbon({ a: edgeA, b: edgeB, color: roofCol, under: '#454c54', mat: mMetal, lit: 0.52 });

  // Structural transverse curved arch ribs under the cambered shell
  const nRibs = isHi ? 5 : 3;
  for (let r = 0; r < nRibs; r++) {
    const lz = (r / (nRibs - 1) - 0.5) * (d + 2.8);
    for (let i = 0; i < segs; i++) {
      const u0 = i / segs, u1 = (i + 1) / segs;
      const x0 = (u0 * 2 - 1) * hw, y0 = 3.22 + Math.sin(u0 * Math.PI) * 1.92;
      const x1 = (u1 * 2 - 1) * hw, y1 = 3.22 + Math.sin(u1 * Math.PI) * 1.92;
      kit.beam({ from: pt(x0, y0, lz), to: pt(x1, y1, lz), thick: 0.22, color: trimCol, mat: mMetal, lit: 0.45 });
    }
  }

  // Crisp longitudinal edge fascia beams + red-white-green subtle accent trim
  for (const sx of [-1, 1]) {
    kit.beam({ from: pt(sx * hw, 3.32, -hd), to: pt(sx * hw, 3.32, hd), thick: 0.34, width: 0.24, color: '#f3f4f6', mat: mMetal, lit: 0.55 });
    kit.beam({ from: pt(sx * (hw + 0.08), 3.12, -hd), to: pt(sx * (hw + 0.08), 3.12, hd), thick: 0.14, color: '#be342e', mat: mMetal, lit: 0.55 });
  }

  // Perimeter glass terrace balustrade
  kit.box({ x, y: topY + 0.05, z, w: w + 0.35, d: d + 0.35, h: 1.1, rot, color: '#587c98', mat: mGlass, lit: 0.52, reserve: false });
}

// Ribbed Mogyorod hilltop crest belvedere rotunda:
// stepped circular travertine terrace plinth, colonnaded clerestory drum,
// 3D diagrid ribbed geodesic dome with compression rings, oculus lantern & spire,
// plus radial belvedere entry wing facing the valley.
function buildMogyorodRotunda(kit, rx, rz) {
  const isLow = kit.quality === 'low';
  const isHi = kit.quality === 'high';
  const mMetal = matOf(kit, 'metal');
  const mGlass = matOf(kit, 'glass');
  const rad = 13.4;
  const baseY = kit.groundRange(rx, rz, rad * 2.4, rad * 2.4).lo;

  // Stepped circular travertine terrace plinth sunk firmly into the hill slope
  const plinth1 = kit.cylinder({
    x: rx, y: baseY, z: rz,
    r: rad + 3.8, rTop: rad + 3.2, h: 1.8,
    sides: kit.q(12, 20, 28), color: '#ded4c2', lit: 0.45,
  });
  const plinth2 = kit.cylinder({
    x: rx, y: plinth1.top, z: rz,
    r: rad + 1.8, rTop: rad + 1.4, h: 1.1,
    sides: kit.q(12, 20, 28), color: '#ebe3d3', lit: 0.48, reserve: false,
  });

  // Main colonnaded drum + 3D diagrid ribbed geodesic dome via shared landmark-kit
  const domeRes = geodesicDome(kit, {
    x: rx, y: plinth2.top, z: rz,
    r: rad, h: 9.2, drumH: 8.2,
    shellColor: '#c8d1da', shellMat: 'metal',
    ribColor: '#454e59', ribMat: 'metal',
    drumColor: '#f0e7d6',
    diagrid: true, rings: isHi ? 4 : 3, ribs: kit.q(10, 16, 20),
    oculus: true, colonnade: true, lit: 0.5,
  });

  if (!isLow) {
    // Terracotta architectural cornice frieze belt around the top of the drum
    const drumTop = plinth2.top + 8.2;
    kit.cylinder({
      x: rx, y: drumTop - 1.05, z: rz,
      r: rad * 1.055, rTop: rad * 1.065, h: 0.72,
      sides: kit.q(14, 22, 30), color: '#b85134', lit: 0.5, reserve: false,
    });
    // Vertical mullions inside the clerestory glass band
    const nMul = isHi ? 24 : 16;
    for (let i = 0; i < nMul; i++) {
      const a = (i / nMul) * TAU;
      const mx = rx + Math.cos(a) * (rad * 1.03);
      const mz = rz + Math.sin(a) * (rad * 1.03);
      kit.beam({
        from: [mx, plinth2.top + 4.4, mz],
        to: [mx, plinth2.top + 7.1, mz],
        thick: 0.16, color: '#3e4650', mat: mMetal, lit: 0.45,
      });
    }
    // Perimeter terrace railing around the stepped travertine belvedere deck
    const railR = rad + 3.1;
    const nRail = isHi ? 24 : 14;
    for (let i = 0; i < nRail; i++) {
      const a0 = (i / nRail) * TAU;
      const a1 = ((i + 1) / nRail) * TAU;
      const x0 = rx + Math.cos(a0) * railR, z0 = rz + Math.sin(a0) * railR;
      const x1 = rx + Math.cos(a1) * railR, z1 = rz + Math.sin(a1) * railR;
      kit.beam({ from: [x0, plinth1.top, z0], to: [x0, plinth1.top + 1.05, z0], thick: 0.1, color: '#596068', mat: mMetal, lit: 0.45 });
      kit.beam({ from: [x0, plinth1.top + 1.02, z0], to: [x1, plinth1.top + 1.02, z1], thick: 0.1, color: '#596068', mat: mMetal, lit: 0.45 });
    }
    // Glazed entrance portico pavilion extending off the track-facing south-west flank
    const ang = 2.35;
    const px = rx + Math.cos(ang) * (rad + 2.8);
    const pz = rz + Math.sin(ang) * (rad + 2.8);
    kit.box({ x: px, y: plinth1.top, z: pz, w: 8.4, d: 5.2, h: 4.8, rot: ang, color: '#4c708a', mat: mGlass, lit: 0.55, reserve: false });
    kit.box({ x: px, y: plinth1.top + 4.8, z: pz, w: 9.8, d: 6.4, h: 0.52, rot: ang, color: '#f2ece0', mat: mMetal, lit: 0.52, reserve: false });
    kit.box({ x: px, y: plinth1.top + 5.32, z: pz, w: 9.9, d: 6.5, h: 0.2, rot: ang, color: '#b85134', mat: mMetal, lit: 0.5, reserve: false });

    // Crown finial spire rising cleanly above the oculus lantern
    kit.beam({
      from: [rx, domeRes.top + 1.1, rz],
      to: [rx, domeRes.top + 6.2, rz],
      thick: 0.24, color: '#cfd6de', mat: mMetal, lit: 0.55,
    });
  }
}

export default {
  id: 'hungaroring',
  config() {
    return {};
  },
  build(ctx) {
    const { kit, path } = ctx;
    const isLow = kit.quality === 'low';
    const mMetal = matOf(kit, 'metal');
    const pitSide = path.pit.sign > 0 ? 'L' : 'R';
    const oppSide = pitSide === 'L' ? 'R' : 'L';
    const p0 = ctx.behindWall(0, pitSide, 34);

    // 1. Compact modern paddock courtyard behind pit building
    const padC = ctx.behindWall(5, pitSide, 32);
    if (safePlace(ctx, padC.x, padC.z, 14)) {
      kit.decal({ x: padC.x, z: padC.z, w: 34, d: 225, rot: p0.h, color: '#4c4f54' });
    }

    const reserveRect = (x, z, w, d, rot = 0, pad = 12.5) => {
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

    // 2. Modern Hungaroring Paddock Hospitality & Media Row (s = -82..+82)
    const pavs = [
      { s: -82, off: 33, w: 12, d: 28, h: 13.8, style: 'glass',  col: '#7ea4c0', curved: true },
      { s: -42, off: 34, w: 13, d: 32, h: 15.2, style: 'stucco', col: '#f2ece0', curved: true },
      { s: 0,   off: 34, w: 13, d: 36, h: 16.5, style: 'glass',  col: '#769ab6', curved: true },
      { s: 44,  off: 33, w: 12, d: 32, h: 15.0, style: 'stucco', col: '#eee6d6', curved: true },
      { s: 82,  off: 33, w: 12, d: 26, h: 13.8, style: 'glass',  col: '#82a6c2', curved: false },
    ];
    for (const pv of pavs) {
      const p = ctx.behindWall(pv.s, pitSide, pv.off);
      if (!safePlace(ctx, p.x, p.z, Math.max(pv.w, pv.d) * 0.48)) continue;
      reserveRect(p.x, p.z, pv.w + 3.2, pv.d + 2.6, p.h, 12.5);
      if (isLow) {
        const b = kit.building({ x: p.x, z: p.z, w: pv.w, d: pv.d, h: pv.h, rot: p.h, style: pv.style, color: pv.col, roof: 'flat', roofColor: '#666c74' });
        if (pv.curved) addCamberedPaddockCanopy(kit, p.x, b.top, p.z, b.w, b.d, p.h, '#eef1f4', '#3d434c');
      } else {
        const b = architecturalPodium(kit, {
          x: p.x, z: p.z, w: pv.w, d: pv.d, h: pv.h, rot: p.h,
          style: pv.style, color: pv.col, trimColor: '#d4d8de',
          accentColor: '#be342e', roofColor: '#666c74',
          colonnade: true, pilasters: true, canopy: false, lit: 0.46,
        });
        if (pv.curved) {
          addCamberedPaddockCanopy(kit, p.x, b.top, p.z, b.w, b.d, p.h, '#eff2f5', '#3d434c');
        } else {
          roofPlant(kit, { x: p.x, y: b.top, z: p.z, w: b.w, d: b.d, rot: p.h, parapetColor: '#d8dce2', plantColor: '#a6adb6', accentColor: '#2e7d4a', lit: 0.35 });
        }
      }
    }

    // 3. Signature Pit-Exit Race Control Tower (s = +130, Hungarian crimson/white/green frieze)
    const ct = ctx.behindWall(130, pitSide, 24);
    if (safePlace(ctx, ct.x, ct.z, 9.5)) {
      reserveRect(ct.x, ct.z, 16.5, 18.5, ct.h, 12.5);
      if (isLow) {
        const b = kit.building({ x: ct.x, z: ct.z, w: 10, d: 12, h: 17.5, rot: ct.h, style: 'stucco', color: '#f3f1ea', roof: 'flat', roofColor: '#565d66' });
        kit.box({ x: ct.x, y: b.top + 0.4, z: ct.z, w: 12.6, d: 14.4, h: 4.0, rot: ct.h, color: '#5c84a2', reserve: false });
        kit.box({ x: ct.x, y: b.top + 4.4, z: ct.z, w: 14.8, d: 16.6, h: 0.8, rot: ct.h, color: '#f4f5f7', reserve: false });
        kit.beam({ from: [ct.x, b.top + 5.2, ct.z], to: [ct.x, b.top + 14.0, ct.z], thick: 0.32, color: '#cfd5dc' });
      } else {
        const t = controlTower(kit, {
          x: ct.x, z: ct.z, rot: ct.h,
          w: 11, d: 13, h: 18.0,
          style: 'stucco', wallColor: '#f2efe8', glassColor: '#4c728e',
          roofColor: '#f4f5f7', accentColor: '#be342e',
          mastH: 11.5, lit: 0.5,
        });
        // Forest-green companion architectural frieze band completing the Hungarian tri-tone trim
        kit.box({
          x: ct.x, y: t.deckTop - 0.52, z: ct.z,
          w: 11 + 5.1, d: 13 + 5.1, h: 0.24, rot: ct.h,
          color: '#2c7a48', mat: mMetal, lit: 0.55, reserve: false,
        });
      }
    }

    // 4. Fan Plaza & Welcome Pavilions behind the Main Grandstands (opposite side, off = 50m)
    for (const ds of [-40, 35]) {
      const p = ctx.behindWall(ds, oppSide, 50);
      if (!safePlace(ctx, p.x, p.z, 18)) continue;
      reserveRect(p.x, p.z, 17.5, 36.5, p.h, 12.5);
      if (isLow) {
        const b = kit.building({ x: p.x, z: p.z, w: 15, d: 34, h: 15.0, rot: p.h, style: 'stucco', color: '#f2e8d4', roof: 'none' });
        kit.roof({ x: p.x, y: b.top, z: p.z, w: b.w + 2.0, d: b.d + 2.0, rot: p.h, kind: 'hip', rise: 3.4, color: '#b85c3a' });
      } else {
        const b = architecturalPodium(kit, {
          x: p.x, z: p.z, w: 15, d: 34, h: 15.0, rot: p.h,
          style: 'stucco', color: '#f2e8d4', trimColor: '#ddd0ba',
          accentColor: '#b85c3a', roofColor: '#907d6c',
          colonnade: true, pilasters: true, canopy: false, lit: 0.44,
        });
        kit.roof({ x: p.x, y: b.top + 0.2, z: p.z, w: b.w + 2.4, d: b.d + 2.4, rot: p.h, kind: 'hip', rise: 3.6, color: '#b85c3a' });
      }
    }

    // 5. Mogyorod Bowl Crest Belvedere Rotunda & Terracotta Hillside Pavilions
    if (safePlace(ctx, 152, -407, 19)) {
      buildMogyorodRotunda(kit, 152, -407);
      kit.reserve({ x: 152, z: -407, r: 30 });
    }

    const bowlVillas = [
      { x: -115, z: -210, w: 22, d: 15, h: 12.5, rot: 0.42, col: '#f2e5cb', rc: '#b85b38' },
      { x: -65,  z: -310, w: 26, d: 16, h: 14.0, rot: 0.35, col: '#ebd7b4', rc: '#a84f30' },
      { x: 50,   z: -135, w: 20, d: 14, h: 11.8, rot: 0.48, col: '#f4ebd8', rc: '#be633f' },
    ];
    for (const bv of bowlVillas) {
      if (!safePlace(ctx, bv.x, bv.z, 17)) continue;
      reserveRect(bv.x, bv.z, bv.w + 2.6, bv.d + 2.6, bv.rot, 12.5);
      if (isLow) {
        const b = kit.building({ x: bv.x, z: bv.z, w: bv.w, d: bv.d, h: bv.h, rot: bv.rot, style: 'stucco', color: bv.col, roof: 'none' });
        kit.roof({ x: bv.x, y: b.top, z: bv.z, w: b.w + 2.2, d: b.d + 2.2, rot: bv.rot, kind: 'hip', rise: 3.8, color: bv.rc });
      } else {
        const b = architecturalPodium(kit, {
          x: bv.x, z: bv.z, w: bv.w, d: bv.d, h: bv.h, rot: bv.rot,
          style: 'stucco', color: bv.col, trimColor: '#dac8aa',
          accentColor: bv.rc, roofColor: '#8d7a69',
          colonnade: false, pilasters: true, canopy: false, lit: 0.44,
        });
        kit.roof({ x: bv.x, y: b.top + 0.2, z: bv.z, w: b.w + 2.6, d: b.d + 2.6, rot: bv.rot, kind: 'hip', rise: 4.0, color: bv.rc });
      }
    }
  },
};
