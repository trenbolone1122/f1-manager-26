// Suzuka International Racing Course: real 3D truss Circuit Wheel replacing the generic
// wireframe wheel, Japanese pit-exit race control tower, paddock hospitality campus with
// cantilevered canopies, Circuit Park hotel complex, and S-Curves timber-and-slate ridge lodge.

import {
  architecturalPodium,
  canopyRoof,
  controlTower,
  localFrame,
  matOf,
  observationWheel,
  roofPlant,
  towerCrown,
} from '../landmark-kit.js';

function safePlace(ctx, x, z, r) {
  return ctx.clearOfTrack(x, z, r, 4);
}

function reserveRect(kit, x, z, w, d, rot = 0, pad = 8.5) {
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

// Japanese modernist timber-and-slate S-Curves ridge lodge:
// stepped stone retaining terrace sunk into hillside, colonnaded ground gallery,
// deep double-tier cantilevered dark-slate hipped eaves with exposed rafter corbels,
// crimson architectural beam reveal, and track-facing viewing deck.
function buildJapaneseLodge(kit, x, z, w, d, h, rot, hero) {
  const isLow = kit.quality === 'low';
  const isHi = kit.quality === 'high';
  const mMetal = matOf(kit, 'metal');
  const mGlass = matOf(kit, 'glass');
  reserveRect(kit, x, z, w + 5.6, d + 5.0, rot, 8.5);

  if (isLow) {
    const b = kit.building({ x, z, w, d, h, rot, style: 'hotel', color: '#eeece4', roof: 'none' });
    kit.roof({ x, y: b.top, z, w: b.w + 2.8, d: b.d + 2.8, rot, kind: 'hip', rise: 3.8, color: '#45515e' });
    return;
  }

  // Stepped dark-stone hillside retaining plinth so the lodge sits firmly on the ridge slope
  const gr = kit.groundRange(x, z, w + 6, d + 6, rot);
  const plinthH = Math.max(2.4, gr.hi - gr.lo + 1.4);
  kit.box({
    x, y: gr.lo, z,
    w: w + 5.0, d: d + 4.4, h: plinthH, rot,
    color: '#6b6d70', lit: 0.42, reserve: false,
  });

  const b = architecturalPodium(kit, {
    x, z, w, d, h, rot,
    style: 'hotel', color: hero ? '#f0ede4' : '#e6e3da',
    trimColor: '#3a3734', accentColor: hero ? '#b82c26' : '#4a525c',
    roofColor: '#48525e', colonnade: hero, pilasters: true, canopy: false, lit: 0.46,
  });

  // Mid-level Japanese skirt eaves band wrapping the pavilion (distinctive layered silhouette)
  const midY = b.y + b.h * 0.52;
  kit.box({
    x, y: midY, z,
    w: b.w + 3.4, d: b.d + 3.0, h: 0.42, rot,
    color: '#3f4a56', mat: mMetal, lit: 0.45, reserve: false,
  });
  if (hero) {
    // Upper recessed glazed observation gallery beneath the deep overhanging roof
    const galH = 3.1;
    kit.box({ x, y: b.top, z, w: b.w * 0.86, d: b.d * 0.82, h: galH, rot, color: '#4c718c', mat: mGlass, lit: 0.56, reserve: false });
    const { pt } = localFrame(x, b.top, z, rot);
    // Vertical cedar-dark mullions & eaves rafter brackets on the upper gallery
    const nMul = isHi ? 8 : 5;
    for (const sz of [-1, 1]) {
      for (let i = 0; i <= nMul; i++) {
        const lx = (i / nMul - 0.5) * (b.w * 0.84);
        kit.beam({ from: pt(lx, 0, sz * b.d * 0.415), to: pt(lx, galH, sz * b.d * 0.415), thick: 0.16, color: '#383430', mat: mMetal, lit: 0.45 });
        // Exposed cantilevered eave bracket supporting the wide overhanging slate roof
        kit.beam({ from: pt(lx, galH - 0.6, sz * b.d * 0.41), to: pt(lx, galH + 0.15, sz * (b.d * 0.5 + 1.8)), thick: 0.18, color: '#3b3732', mat: mMetal, lit: 0.44 });
      }
    }
    // Wide cantilevered dark-slate Japanese hipped roof + metallic ridge crest
    const eaveY = b.top + galH;
    kit.box({ x, y: eaveY - 0.18, z, w: b.w + 4.4, d: b.d + 4.2, h: 0.34, rot, color: '#38424d', mat: mMetal, lit: 0.48, reserve: false });
    kit.roof({ x, y: eaveY + 0.14, z, w: b.w + 4.2, d: b.d + 4.0, rot, kind: 'hip', rise: 4.5, color: '#455260' });
    // Crisp metallic ridge beam + decorative Japanese gable finial caps
    const ridgeHalf = Math.max(1.5, (b.w - b.d) * 0.5);
    kit.beam({ from: pt(-ridgeHalf, galH + 4.65, 0), to: pt(ridgeHalf, galH + 4.65, 0), thick: 0.32, color: '#cbd1d8', mat: mMetal, lit: 0.55 });
    // Perimeter timber/glass viewing deck balustrade around the upper terrace
    kit.box({ x, y: b.top + 0.06, z, w: b.w + 0.6, d: b.d + 0.6, h: 1.05, rot, color: '#587c96', mat: mGlass, lit: 0.52, reserve: false });
  } else {
    kit.roof({ x, y: b.top + 0.15, z, w: b.w + 3.2, d: b.d + 3.2, rot, kind: 'hip', rise: 3.8, color: '#485462' });
  }
}

export default {
  id: 'suzuka',
  config() {
    // Real 3D truss Ferris wheel built directly below via observationWheel — no generic wireframe wheel
    return { genericLandmarks: false };
  },
  build(ctx) {
    const { kit, path } = ctx;
    const isLow = kit.quality === 'low';
    const isHi = kit.quality === 'high';
    const mMetal = matOf(kit, 'metal');
    const pitSide = path.pit.sign > 0 ? 'L' : 'R';
    const oppSide = pitSide === 'L' ? 'R' : 'L';
    const p0 = ctx.behindWall(0, pitSide, 42);
    const h0 = p0.h;

    // 1. Paddock tarmac courtyard behind pit building
    const padCenter = ctx.behindWall(5, pitSide, 40);
    if (safePlace(ctx, padCenter.x, padCenter.z, 18)) {
      kit.decal({ x: padCenter.x, z: padCenter.z, w: 46, d: 230, rot: h0, color: '#45484e' });
    }

    // 2. Iconic Suzuka Circuit Wheel — real 3D truss Ferris wheel behind the main grandstand / Turn 18
    //    (exact sightline previously occupied by the faint wireframe wheel, zero LineSegments!)
    const wheelSpot = ctx.behindWall(path.length - 170, oppSide, 66);
    if (safePlace(ctx, wheelSpot.x, wheelSpot.z, 28)) {
      observationWheel(kit, {
        x: wheelSpot.x,
        z: wheelSpot.z,
        r: 52,
        clear: 9,
        rot: wheelSpot.h,
        cabins: 28,
        rimColor: '#f2f4f7',
        spokeColor: '#c5ccd6',
        legColor: '#e4e8ee',
        cabinColor: '#f5f6f8',
        glassColor: '#3f6c8e',
        nightAccent: '#d6342c',
        speed: 0.032,
        station: true,
      });
      // Crimson Suzuka boarding-station fascia trim & Motopia entry plaza pavilion on Med/High
      if (!isLow) {
        const wy = kit.groundY(wheelSpot.x, wheelSpot.z);
        kit.box({
          x: wheelSpot.x, y: wy + 4.45, z: wheelSpot.z,
          w: 31.8, d: 13.6, h: 0.28, rot: wheelSpot.h,
          color: '#c42b26', mat: mMetal, lit: 0.55, reserve: false,
        });
        const { pt } = localFrame(wheelSpot.x, wy, wheelSpot.z, wheelSpot.h);
        const [px, , pz] = pt(40, 0, -14);
        if (safePlace(ctx, px, pz, 14)) {
          const mp = architecturalPodium(kit, {
            x: px, z: pz, w: 18, d: 14, h: 8.5, rot: wheelSpot.h,
            style: 'hotel', color: '#f0efe9', trimColor: '#cfd4dc',
            accentColor: '#c42b26', roofColor: '#4e5660',
            colonnade: true, pilasters: false, canopy: false, lit: 0.48,
          });
          canopyRoof(kit, {
            x: px, y: mp.top, z: pz, w: mp.w, d: mp.d, rot: wheelSpot.h,
            clearH: 3.0, overW: 2.8, overD: 2.4,
            roofColor: '#f4f5f7', soffitColor: '#454a52',
            accentColor: '#c42b26', colColor: '#3d424a',
            railing: true, vColumns: isHi, nightWash: false, lit: 0.48,
          });
        }
      }
    }

    // 3. Japanese motorsport hospitality & team paddock row behind the pit building
    const pavSpecs = [
      { s: -82, off: 38, w: 14, d: 28, h: 13.5, style: 'hotel', col: '#eeede8', canopy: true },
      { s: -44, off: 39, w: 15, d: 30, h: 15.0, style: 'glass', col: '#84a8c4', canopy: true },
      { s: -4,  off: 40, w: 16, d: 34, h: 16.5, style: 'hotel', col: '#f2f1ec', canopy: true },
      { s: 38,  off: 39, w: 15, d: 30, h: 14.8, style: 'glass', col: '#789cb8', canopy: true },
      { s: 76,  off: 38, w: 14, d: 28, h: 13.5, style: 'hotel', col: '#e8e7e1', canopy: false },
    ];
    for (const sp of pavSpecs) {
      const p = ctx.behindWall(sp.s, pitSide, sp.off);
      if (!safePlace(ctx, p.x, p.z, Math.max(sp.w, sp.d) * 0.52)) continue;
      reserveRect(kit, p.x, p.z, sp.w + 3.4, sp.d + 2.8, p.h, 8.5);
      if (isLow) {
        const b = kit.building({ x: p.x, z: p.z, w: sp.w, d: sp.d, h: sp.h, rot: p.h, style: sp.style, color: sp.col, roof: 'flat', roofColor: '#6f747c' });
        if (sp.canopy) {
          kit.box({ x: p.x, y: b.top + 3.4, z: p.z, w: b.w + 2.8, d: b.d + 2.4, h: 0.55, rot: p.h, color: '#f0f1f3', reserve: false });
        }
      } else {
        const b = architecturalPodium(kit, {
          x: p.x, z: p.z, w: sp.w, d: sp.d, h: sp.h, rot: p.h,
          style: sp.style, color: sp.col, trimColor: '#cfd3da',
          accentColor: '#c42b26', roofColor: '#6b7078',
          colonnade: true, pilasters: true, canopy: false, lit: 0.46,
        });
        if (sp.canopy) {
          canopyRoof(kit, {
            x: p.x, y: b.top, z: p.z, w: b.w, d: b.d, rot: p.h,
            clearH: 3.5, overW: 3.2, overD: 2.6,
            roofColor: '#f2f3f5', soffitColor: '#3f444c',
            accentColor: '#c42b26', colColor: '#383d45',
            railing: true, vColumns: true, nightWash: false, lit: 0.48,
          });
        } else {
          roofPlant(kit, { x: p.x, y: b.top, z: p.z, w: b.w, d: b.d, rot: p.h, parapetColor: '#d4d8de', plantColor: '#afb5be', accentColor: '#c42b26', lit: 0.35 });
        }
      }
    }

    // 4. Rear Paddock Hospitality Hall (second row, deeper behind paddock lane)
    const hall = ctx.behindWall(12, pitSide, 62);
    if (safePlace(ctx, hall.x, hall.z, 22)) {
      reserveRect(kit, hall.x, hall.z, 19.6, 49.6, hall.h, 8.5);
      if (isLow) {
        const b = kit.building({ x: hall.x, z: hall.z, w: 16, d: 46, h: 15.5, rot: hall.h, style: 'hotel', color: '#edece6', roof: 'none' });
        kit.roof({ x: hall.x, y: b.top, z: hall.z, w: b.w + 3.2, d: b.d + 3.2, rot: hall.h, kind: 'hip', rise: 4.2, color: '#475362' });
      } else {
        const b = architecturalPodium(kit, {
          x: hall.x, z: hall.z, w: 16, d: 46, h: 15.5, rot: hall.h,
          style: 'hotel', color: '#edece6', trimColor: '#cfd3da',
          accentColor: '#c42b26', roofColor: '#505a66',
          colonnade: true, pilasters: true, canopy: false, lit: 0.44,
        });
        kit.roof({ x: hall.x, y: b.top + 0.2, z: hall.z, w: b.w + 3.6, d: b.d + 3.6, rot: hall.h, kind: 'hip', rise: 4.4, color: '#475362' });
      }
    }

    // 5. Pit-Exit Japanese Race Control & Timing Tower (s = +132, commanding multi-eave silhouette)
    const tc = ctx.behindWall(132, pitSide, 26);
    if (safePlace(ctx, tc.x, tc.z, 10.5)) {
      reserveRect(kit, tc.x, tc.z, 16.0, 18.0, tc.h, 8.5);
      if (isLow) {
        const base = kit.building({ x: tc.x, z: tc.z, w: 11, d: 13, h: 18.0, rot: tc.h, style: 'hotel', color: '#f2f2ee', roof: 'flat', roofColor: '#5d636b' });
        kit.box({ x: tc.x, y: base.top + 0.8, z: tc.z, w: 13.0, d: 14.6, h: 3.8, rot: tc.h, color: '#5c829e', reserve: false });
        kit.box({ x: tc.x, y: base.top + 4.6, z: tc.z, w: 15.2, d: 16.8, h: 0.9, rot: tc.h, color: '#f3f4f6', reserve: false });
        kit.beam({ from: [tc.x, base.top + 5.5, tc.z], to: [tc.x, base.top + 15.5, tc.z], thick: 0.35, color: '#d0d4da' });
      } else {
        const t = controlTower(kit, {
          x: tc.x, z: tc.z, rot: tc.h,
          w: 12, d: 14, h: 19.5,
          style: 'hotel', wallColor: '#f2f1ec', glassColor: '#486e8a',
          roofColor: '#f3f4f6', accentColor: '#c42b26',
          mastH: 12.0, lit: 0.52,
        });
        // Deep secondary Japanese cantilevered sun-visor skirt + vertical dark louver fins on shaft
        kit.box({
          x: tc.x, y: t.deckTop - 5.15, z: tc.z,
          w: 15.2, d: 17.2, h: 0.42, rot: tc.h,
          color: '#3e444d', mat: mMetal, lit: 0.46, reserve: false,
        });
        if (isHi) {
          const { pt } = localFrame(tc.x, t.y, tc.z, tc.h);
          for (const sx of [-1, 1]) {
            for (let i = -2; i <= 2; i++) {
              kit.beam({
                from: pt(sx * 6.3, 4.2, i * 2.6),
                to: pt(sx * 6.3, 18.8, i * 2.6),
                thick: 0.16, width: 0.34, color: '#3b4048', mat: mMetal, lit: 0.45,
              });
            }
          }
        }
      }
    }

    // 6. Circuit Park Hotel & Resort Complex behind the Main Grandstands (opposite side)
    const hotelSpecs = [
      { s: -55, off: 54, w: 18, d: 44, h: 21, style: 'hotel', col: '#f0eee8', roof: 'hip',  rc: '#4a5766' },
      { s: 15,  off: 56, w: 20, d: 48, h: 25, style: 'hotel', col: '#ecebe4', roof: 'crown', rc: '#5d656e' },
      { s: 82,  off: 54, w: 16, d: 36, h: 17, style: 'glass', col: '#7ea2be', roof: 'plant', rc: '#586068' },
    ];
    for (const hs of hotelSpecs) {
      const p = ctx.behindWall(hs.s, oppSide, hs.off);
      if (!safePlace(ctx, p.x, p.z, Math.max(hs.w, hs.d) * 0.55)) continue;
      reserveRect(kit, p.x, p.z, hs.w + 3.0, hs.d + 3.0, p.h, 8.5);
      if (isLow) {
        const b = kit.building({ x: p.x, z: p.z, w: hs.w, d: hs.d, h: hs.h, rot: p.h, style: hs.style, color: hs.col, roof: hs.roof === 'hip' ? 'hip' : 'flat', roofColor: hs.rc });
        if (hs.roof !== 'hip') {
          kit.box({ x: p.x, y: b.top + 0.5, z: p.z, w: b.w * 0.45, d: b.d * 0.38, h: 2.6, rot: p.h, color: '#d4d7dc', reserve: false });
        }
      } else {
        const b = architecturalPodium(kit, {
          x: p.x, z: p.z, w: hs.w, d: hs.d, h: hs.h, rot: p.h,
          style: hs.style, color: hs.col, trimColor: '#d4d8de',
          accentColor: hs.roof === 'crown' ? '#c42b26' : null, roofColor: hs.rc,
          colonnade: hs.roof === 'crown', pilasters: true, canopy: false, lit: 0.46,
        });
        if (hs.roof === 'hip') {
          kit.roof({ x: p.x, y: b.top + 0.2, z: p.z, w: b.w + 2.8, d: b.d + 2.8, rot: p.h, kind: 'hip', rise: 4.2, color: hs.rc });
        } else if (hs.roof === 'crown') {
          towerCrown(kit, {
            x: p.x, y: b.top, z: p.z, w: b.w, d: b.d, rot: p.h,
            crownH: 4.2, finH: 14.0, baseY: b.y + 4.0,
            color: '#e8eaee', glassColor: '#4c728e', accentColor: '#c42b26', spireH: 6.5, lit: 0.48,
          });
        } else {
          roofPlant(kit, { x: p.x, y: b.top, z: p.z, w: b.w, d: b.d, rot: p.h, parapetColor: '#d0d4dc', plantColor: '#adb4be', lit: 0.38 });
        }
      }
    }

    // 7. S-Curves Japanese Hillside Lodge & Ridge Annex (exact hero landmark at 222, -48)
    const ridgePts = [
      { x: 222, z: -48, w: 28, d: 16, h: 12.2, rot: 0.45, hero: true },
      { x: 185, z: -22, w: 21, d: 14, h: 10.8, rot: 0.48, hero: false },
    ];
    for (const rp of ridgePts) {
      if (!safePlace(ctx, rp.x, rp.z, 19)) continue;
      buildJapaneseLodge(kit, rp.x, rp.z, rp.w, rp.d, rp.h, rp.rot, rp.hero);
    }
  },
};
