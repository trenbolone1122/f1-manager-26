// Yas Marina place module: illuminated lattice-shell bridge hotel, fluted Sun Tower, crimson tri-wing pavilion and lit marina promenade.
import { canopyRoof, roofPlant, sculptedYacht, towerCrown, localFrame, matOf } from '../landmark-kit.js';
import { gallery } from '../landmark-facades.js';

export default {
  id: 'yas-marina',

  build(ctx) {
    const { kit } = ctx;
    const isLow = ctx.quality === 'low';
    const isHi = ctx.quality === 'high';
    const mMetal = matOf(kit, 'metal');
    const mGlass = matOf(kit, 'glass');
    // Yas Marina runs native dusk and is also previewed at night; keep architectural illumination lit-friendly for both!
    const litEvening = ctx.isNight || ctx.isDusk || true;
    const reserveRect = (x, z, w, d, rot = 0, pad = 7.5) => {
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

    // 1. W Abu Dhabi Illuminated Billowing Gridshell Bridge Hotel spanning across Turn 12 (s=4354)
    {
      // West / Land Wing (dry ground outside Turn 12 outer wall, 39 m behind TV4 cam) &
      // East / Marina Island Wing (raised travertine harbour island podium beside Turn 12 inner marina)
      const L = { x: -62, z: 420 };
      const R = { x: 30, z: 528 };
      const mx = (L.x + R.x) * 0.5, mz = (L.z + R.z) * 0.5;
      const centerSpan = Math.hypot(L.x - R.x, L.z - R.z);
      const span = centerSpan + 16;
      const rot = Math.atan2(L.x - R.x, L.z - R.z);
      const sn = Math.sin(rot), cs = Math.cos(rot);
      let maxTrackY = -Infinity;
      for (let s = 4310; s <= 4400; s += 4) {
        const pt = ctx.trackSide(s, 0);
        if (pt && pt.y > maxTrackY) maxTrackY = pt.y;
      }
      const baseTrackY = Number.isFinite(maxTrackY) ? maxTrackY : 0.8;
      // Safe overhead clearance: lowest underside girder sits > 11.7 m above the Turn 12 racing surface
      const deckY = baseTrackY + 12.6;
      const wy = ctx.scn.waterY;

      // The rounded ends have their own taper, so build the actual room bays
      // between the slabs instead of wrapping a rectangular facade around them.
      const hotelDrum = (x, y, z, sides, r, rTop, h, balcony, floors) => {
        const radius = v => r + (rTop - r) * v / h;
        const ring = (v, width, height) => kit.cylinder({ x, z, sides, y: y + v, r: width, h: height, color: '#f4efe4', mat: mMetal, lit: 0.94, reserve: false });
        for (const v of floors) ring(v, balcony, 0.54);
        ring(h - 0.16, rTop + 0.08, 0.16);
        const blues = ['#356e91', '#477f9f', '#386988', '#254f71', '#498aac'];
        const node = i => {
          const a = 2 * Math.PI * i / sides, dx = Math.cos(a), dz = Math.sin(a);
          return (v, width = radius(v)) => [x + dx * width, y + v, z + dz * width];
        };
        for (let i = 0; i < sides; i++) {
          const a = node(i), b = node(i + 1);
          kit.beam({ from: a(2.17), to: a(h - 0.12), thick: i % 2 ? 0.105 : 0.17, mat: mMetal, color: '#adbcc4', lit: 0.84 });
          let sill = 2.2;
          for (let f = 0; f <= floors.length; f++) {
            const v = floors[f] ?? h - 0.16;
            if (v > sill) {
              const k = i * 7 + f * 13 + i * f, warm = litEvening && k % 11 === 3;
              const head = v - 0.32;
              kit.quad({ points: [a(sill), a(head), b(head), b(sill)], mat: warm ? 'emis' : mGlass, color: warm ? '#986f48' : blues[k % blues.length], lit: 0.94 });
              kit.quad({ points: [a(head), a(v), b(v), b(head)], mat: mGlass, color: '#183955', lit: 0.75 });
            }
            if (f === floors.length) break;
            // Closed soffit, inboard posts and two concentric handrails.
            kit.quad({ points: [a(v), b(v), b(v, balcony), a(v, balcony)], normal: [0, -1, 0], mat: mMetal, color: '#a9a395', lit: 0.6 });
            const rail = balcony - 0.11;
            kit.beam({ from: a(v + 0.54, rail), to: a(v + 1.24, rail), thick: 0.075, mat: mMetal, color: '#b7c7d0', lit: 0.9 });
            kit.beam({ from: a(v + 1.24, rail), to: b(v + 1.24, rail), thick: 0.085, mat: mMetal, color: '#e6e9e6', lit: 0.97 });
            kit.quad({ points: [a(v + 0.86, rail), a(v + 0.92, rail), b(v + 0.92, rail), b(v + 0.86, rail)], mat: mMetal, color: '#9eacb2', lit: 0.85 });
            sill = v + 0.54;
          }
        }
      };

      // Sculpted twin curved ovoid hotel wings flanking Turn 12 outside both walls
      const buildHotelWing = (wx, wz, isMarinaIsland) => {
        if (!ctx.clearOfTrack(wx, wz, 14, 2)) return;
        const rawGy = kit.groundY(wx, wz);
        let baseY = rawGy;
        if (isMarinaIsland) {
          // Dressed-travertine marina island caisson podium rising cleanly out of the harbour water
          baseY = 1.2;
          const podBase = wy - 1.6;
          const podH = baseY - podBase;
          kit.cylinder({ x: wx, z: wz, y: podBase, r: 21.5, rTop: 20.6, h: podH, sides: isLow ? 8 : 20, color: '#ddd4c4', capColor: '#e8e0d2', lit: 0.9, reserve: false });
          if (!isLow && litEvening) {
            kit.cylinder({ x: wx, z: wz, y: wy + 0.35, r: 21.2, rTop: 21.2, h: 0.35, sides: 20, color: '#44e6f8', mat: 'emis', cap: false, reserve: false });
          }
        }
        const wingH = 22.8;
        const sides = kit.q(8, 20, 36);
        // Elongated ovoid silhouette: twin end drums with alternating sapphire-glass & ivory balcony storeys
        const b = kit.building({ x: wx, z: wz, y: baseY, w: 26, d: 18, h: wingH, rot, style: 'hotel', color: '#f6f2e8', roof: 'flat', roofColor: '#eae3d6', lit: 0.92, reserve: false });
        for (const off of (isLow ? [0] : [-7.2, 7.2])) {
          const cx = wx + cs * off, cz = wz - sn * off;
          if (isLow) {
            kit.cylinder({ x: cx, z: cz, y: baseY, r: 10.6, rTop: 10.1, h: wingH + 0.4, sides, color: '#f4efe4', lit: 0.9, reserve: false });
          } else {
            // Recessed deep-sapphire glass curtain-wall core + sculpted ivory balcony floor bands
            hotelDrum(cx, baseY, cz, sides, 10.4, 9.9, wingH + 0.4, 11.4, [5.4, 10.2, 15.0, 19.6]);
            kit.cylinder({ x: cx, z: cz, y: baseY, r: 11.2, rTop: 11.1, h: 2.2, sides, color: '#efe8da', lit: 0.92, reserve: false });
            if (litEvening) {
              kit.cylinder({ x: cx, z: cz, y: baseY + 9.9, r: 10.9, rTop: 10.9, h: 0.30, sides, color: '#ffd588', mat: 'emis', cap: false, reserve: false });
              kit.cylinder({ x: cx, z: cz, y: baseY + 19.3, r: 10.9, rTop: 10.9, h: 0.30, sides, color: '#ffd588', mat: 'emis', cap: false, reserve: false });
              kit.cylinder({ x: cx, z: cz, y: baseY + wingH + 0.1, r: 10.8, rTop: 10.8, h: 0.48, sides, color: '#4ee6ff', mat: 'emis', cap: false, reserve: false });
            }
          }
        }
        if (!isLow) {
          // Upper glazed penthouse lounge drum + cantilevered pearl crown cornice
          kit.cylinder({ x: wx, z: wz, y: baseY + wingH + 0.4, r: 11.0, rTop: 10.5, h: 3.4, sides: 20, color: '#3c86aa', mat: mGlass, lit: 0.95, reserve: false });
          kit.cylinder({ x: wx, z: wz, y: baseY + wingH + 3.8, r: 12.4, rTop: 11.8, h: 0.72, sides: 20, color: '#f6f1e6', mat: mMetal, lit: 0.95, reserve: false });
          if (b) roofPlant(kit, { x: wx, y: b.top, z: wz, w: 24, d: 16, rot, parapet: true, parapetColor: '#ece5d8', accentColor: '#48dcff', lit: 0.72 });
        }
        reserveRect(wx, wz, 34, 24, rot, 7.5);
        kit.reserve({ x: wx, z: wz, r: isMarinaIsland ? 24 : 19 });
      };
      buildHotelWing(L.x, L.z, false);
      buildHotelWing(R.x, R.z, true);

      // Connected North Marina Hotel Pavilion Wing framing the right background of Turn 12 in P14 (med/high)
      if (!isLow && ctx.clearOfTrack(38, 404, 15, 3)) {
        const nx = 38, nz = 404, ngy = kit.groundY(nx, nz);
        // Deep sapphire panoramic glass drum wrapped by bold pearl-ivory cantilevered balcony slabs + glowing lattice crest
        const sides = kit.q(8, 24, 40);
        hotelDrum(nx, ngy, nz, sides, 13.8, 13.1, 20.5, 15.1, [5.2, 10.0, 14.8, 19.2]);
        kit.cylinder({ x: nx, z: nz, y: ngy, r: 14.8, rTop: 14.6, h: 2.2, sides, color: '#efe8da', lit: 0.92, reserve: false });
        kit.cylinder({ x: nx, z: nz, y: ngy + 20.5, r: 11.4, rTop: 10.8, h: 3.4, sides: 20, color: '#3e88ac', mat: mGlass, lit: 0.95, reserve: false });
        kit.cylinder({ x: nx, z: nz, y: ngy + 23.9, r: 13.4, rTop: 12.6, h: 0.75, sides: 20, color: '#f6f1e6', mat: mMetal, lit: 0.95, reserve: false });
        // Mini glowing gridshell crown arches tying the North Pavilion visually into the W Hotel bridge
        for (const aRot of [rot, rot + Math.PI * 0.5]) {
          kit.arch({ x: nx, z: nz, y: ngy + 20.4, span: 27, rise: 6.2, thick: 0.45, depth: 0.48, rot: aRot, segs: 10, color: '#eef2f6', mat: mMetal, lit: 0.95 });
        }
        if (litEvening) {
          kit.cylinder({ x: nx, z: nz, y: ngy + 19.0, r: 14.6, rTop: 14.6, h: 0.48, sides, color: '#46dcff', mat: 'emis', cap: false, reserve: false });
          kit.cylinder({ x: nx, z: nz, y: ngy + 9.7, r: 14.5, rTop: 14.5, h: 0.34, sides, color: '#ffd588', mat: 'emis', cap: false, reserve: false });
          kit.cylinder({ x: nx, z: nz, y: ngy + 23.6, r: 13.5, rTop: 13.5, h: 0.42, sides: 20, color: '#9a78ff', mat: 'emis', cap: false, reserve: false });
          kit.glow({ at: [nx, ngy + 25.5, nz], size: 20, color: '#5ad4ff' });
        }
        kit.reserve({ x: nx, z: nz, r: 19 });
      }

      // Overhead glazed hotel skybridge deck + exposed coffered soffit girders spanning cleanly over Turn 12
      const P = (lx, ly, lz) => [mx + lx * cs + lz * sn, deckY + ly, mz - lx * sn + lz * cs];
      for (const sx of [-1, 1]) {
        kit.box({ x: mx + sx * 4.5 * cs, z: mz - sx * 4.5 * sn, y: deckY - 0.85, w: 0.95, d: span * 0.96, h: 0.95, rot, color: '#464e58', mat: mMetal, bottom: true, lit: 0.85, overTrack: true, reserve: false });
      }
      kit.box({ x: mx, z: mz, y: deckY - 0.15, w: 13.2, d: span * 0.96, h: 0.72, rot, color: '#c4bfb4', topColor: '#dfd9cc', mat: mMetal, bottom: true, lit: 0.9, overTrack: true, reserve: false });
      kit.box({ x: mx, z: mz, y: deckY + 0.55, w: 14.6, d: span, h: 0.95, rot, color: '#f2ede2', topColor: '#e4ddd0', mat: mMetal, bottom: true, lit: 0.92, overTrack: true, reserve: false });
      kit.box({ x: mx, z: mz, y: deckY + 1.5, w: 13.8, d: span * 0.94, h: 2.85, rot, color: '#4696b8', mat: mGlass, lit: 0.95, overTrack: true, reserve: false });
      kit.box({ x: mx, z: mz, y: deckY + 4.35, w: 15.0, d: span, h: 0.95, rot, color: '#f4efe4', topColor: '#dfd8ca', mat: mMetal, bottom: true, lit: 0.92, overTrack: true, reserve: false });

      // Underside transverse coffer ribs & curtain-wall vertical mullions (strictly overTrack)
      const nBay = isLow ? 4 : 16;
      for (let i = 0; i <= nBay; i++) {
        const zPos = ((i / nBay) - 0.5) * (span * 0.90);
        kit.beam({ from: P(-5.8, -0.58, zPos), to: P(5.8, -0.58, zPos), thick: 0.24, width: 0.30, color: '#58606a', mat: mMetal, caps: !isLow, overTrack: true });
        if (!isLow) {
          for (const sx of [-1, 1]) {
            kit.beam({ from: P(sx * 7.2, 0.7, zPos), to: P(sx * 7.2, 5.0, zPos), thick: 0.16, width: 0.32, color: '#4e5660', mat: mMetal, near: i % 2 === 1, overTrack: true });
          }
        }
      }

      // Billowing double-curved W Abu Dhabi Gridshell Canopy draping fully over BOTH flanking hotel wings & Turn 12
      const shellSpan = span * 1.08;
      const shellHalfW = (f) => 13.4 + 4.0 * Math.pow(Math.min(1, Math.abs(f) * 2.05), 1.5);
      const shellRise = (f) => 13.6 + 3.6 * Math.pow(Math.min(1, Math.abs(f) * 2.05), 1.5);
      const shellY0 = -1.1;
      const shellPt = (f, rad) => {
        const zPos = f * shellSpan;
        const rx = Math.cos(rad) * shellHalfW(f);
        const ry = shellY0 + Math.sin(rad) * shellRise(f);
        return P(rx, ry, zPos);
      };
      // Yas Marina signature dusk LED wave palette (cyan -> electric azure -> cobalt-violet -> twilight magenta)
      const ledPalette = ['#38ecff', '#48b8ff', '#6c88ff', '#a86eff', '#d468ff', '#8094ff', '#44d8ff'];
      const ledColorAt = (u) => ledPalette[Math.min(ledPalette.length - 1, Math.max(0, Math.floor(u * ledPalette.length)))];

      // Primary sculpted white-steel curved gridshell ribs
      const ribs = isLow ? 5 : 13;
      for (let i = 0; i < ribs; i++) {
        const f = (i / (ribs - 1)) - 0.5;
        const ax = mx + sn * f * shellSpan;
        const az = mz + cs * f * shellSpan;
        kit.arch({
          x: ax, z: az, y: deckY + shellY0,
          span: shellHalfW(f) * 2, rise: shellRise(f),
          thick: isLow ? 0.62 : 0.58, depth: 0.65,
          rot, segs: isLow ? 7 : 14, color: '#f2f0ec', mat: mMetal, lit: 0.95,
        });
      }

      // Longitudinal brushed-steel purlins + TRUE 3D glowing LED diagrid diamond lattice (med/high)
      if (!isLow) {
        const angList = [18, 44, 70, 90, 110, 136, 162];
        const nSeg = 12;
        for (let i = 0; i < nSeg; i++) {
          const f0 = (i / nSeg) - 0.5, f1 = ((i + 1) / nSeg) - 0.5;
          const colA = ledColorAt((i + 0.25) / nSeg);
          const colB = ledColorAt((i + 0.75) / nSeg);
          for (let k = 0; k < angList.length; k++) {
            const rad = (angList[k] * Math.PI) / 180;
            // Structural purlin chord along the billowing wave
            kit.beam({
              from: shellPt(f0, rad), to: shellPt(f1, rad),
              thick: 0.22, width: 0.22, color: '#d8d6d0', mat: mMetal, near: k === 1 || k === 5, overTrack: true,
            });
            // Criss-crossing glowing LED diamond diagrid struts between adjacent angular bands
            if (litEvening && k < angList.length - 1) {
              const radN = (angList[k + 1] * Math.PI) / 180;
              const p00 = shellPt(f0, rad), p10 = shellPt(f1, rad);
              const p01 = shellPt(f0, radN), p11 = shellPt(f1, radN);
              kit.lightStrip({ from: p00, to: p11, thick: 0.34, color: colA, overTrack: true });
              kit.lightStrip({ from: p01, to: p10, thick: 0.34, color: colB, overTrack: true });
            }
          }
        }
      }

      // Continuous glowing architectural LED wave ribbons along crest, shoulders & warm-gold bridge soffit
      if (litEvening) {
        const waveSegs = isLow ? 2 : 8;
        const crestBands = isLow
          ? [[90, 0.60, '#40e8ff'], [42, 0.44, '#7898ff'], [138, 0.44, '#7898ff']]
          : [[90, 0.62, null], [52, 0.46, null], [128, 0.46, null], [22, 0.40, '#44d8ff'], [158, 0.40, '#44d8ff']];
        for (const [deg, th, fixedCol] of crestBands) {
          const rad = (deg * Math.PI) / 180;
          for (let i = 0; i < waveSegs; i++) {
            const f0 = (i / waveSegs) - 0.5, f1 = ((i + 1) / waveSegs) - 0.5;
            const col = fixedCol || ledColorAt((i + 0.5) / waveSegs);
            kit.lightStrip({ from: shellPt(f0, rad), to: shellPt(f1, rad), thick: th, color: col, overTrack: true });
          }
        }
        // Lightweight glowing X-diagrid accent on low tier directly above Turn 12 so low reads clearly too
        if (isLow) {
          for (const fC of [-0.08, 0.08]) {
            const f0 = fC - 0.08, f1 = fC + 0.08;
            const r0 = (38 * Math.PI) / 180, r1 = (142 * Math.PI) / 180;
            kit.lightStrip({ from: shellPt(f0, r0), to: shellPt(f1, r1), thick: 0.38, color: '#4ce0ff', overTrack: true });
            kit.lightStrip({ from: shellPt(f0, r1), to: shellPt(f1, r0), thick: 0.38, color: '#9c78ff', overTrack: true });
          }
        }
        // Warm golden soffit downlight strips illuminating the bridge belly above the asphalt
        for (const side of [-1, 1]) {
          kit.lightStrip({
            from: P(side * 7.5, -0.22, -span * 0.46),
            to: P(side * 7.5, -0.22, span * 0.46),
            thick: 0.42, color: '#ffd284', overTrack: true,
          });
        }
        // Soft luminous dusk aura halos along the billowing gridshell crest
        kit.glow({ at: P(0, shellRise(0) + 0.5, 0), size: 28, color: '#5ce4ff' });
        if (!isLow) {
          kit.glow({ at: P(0, shellRise(-0.34) + 0.5, -span * 0.34), size: 24, color: '#a878ff' });
          kit.glow({ at: P(0, shellRise(0.34) + 0.5, span * 0.34), size: 24, color: '#4ec6ff' });
        }
      }
    }

    // 2. Fluted Cylindrical Yas Sun Tower directly ahead in s=920 (Turn 3-4 sightline!)
    const tx = 172, tz = -705;
    if (ctx.clearOfTrack(tx, tz, 26, 5)) {
      const gy = kit.groundY(tx, tz);
      const sides = isLow ? 12 : isHi ? 24 : 18;

      // Stepped desert-limestone circular podium plinth + sapphire glass lobby atrium + cantilevered colonnade terrace
      kit.cylinder({ x: tx, z: tz, y: gy, r: 22.2, rTop: 21.4, h: 2.2, sides, color: '#e8decb', lit: 0.88, reserve: false });
      kit.cylinder({ x: tx, z: tz, y: gy + 2.2, r: 17.6, rTop: 17.2, h: 9.8, sides, color: '#4c8ca6', mat: mGlass, lit: 0.92, reserve: false });
      kit.cylinder({ x: tx, z: tz, y: gy + 12.0, r: 22.6, rTop: 21.8, h: 1.4, sides, color: '#f4ede0', mat: mMetal, lit: 0.92, reserve: false });
      if (!isLow) {
        // Perimeter limestone colonnade piers around the glazed podium + subtle bronze balustrade collar
        const nPodCols = isHi ? 16 : 12;
        for (let i = 0; i < nPodCols; i++) {
          const a = (i / nPodCols) * Math.PI * 2;
          const cx = tx + Math.cos(a) * 20.4, cz = tz + Math.sin(a) * 20.4;
          kit.beam({ from: [cx, gy + 2.0, cz], to: [cx, gy + 12.2, cz], thick: 0.82, color: '#efe7d8', lit: 0.9 });
        }
        if (litEvening) {
          kit.cylinder({ x: tx, z: tz, y: gy + 11.7, r: 21.2, rTop: 21.2, h: 0.45, sides, color: '#ffdca0', mat: 'emis', cap: false, reserve: false });
        }
      }

      // Recessed sapphire-turquoise glazed tower core banded by rhythmic limestone floor-slab datum rings
      kit.cylinder({ x: tx, z: tz, y: gy + 13.4, r: 11.6, rTop: 9.8, h: 46.2, sides, color: '#4e92ac', mat: mGlass, lit: 0.92, reserve: false });
      for (const fy of [21.5, 30.0, 38.5, 47.0, 55.5]) {
        const f = (fy - 13.4) / 46.2;
        const rr = 11.9 - f * 1.8;
        kit.cylinder({ x: tx, z: tz, y: gy + fy, r: rr, rTop: rr, h: 0.72, sides, color: '#f2eadc', mat: mMetal, lit: 0.92, reserve: false });
      }
      // Sculpted projecting vertical champagne-gold architectural fins wrapping the entire glazed shaft
      const flutes = isLow ? 8 : isHi ? 16 : 12;
      for (let i = 0; i < flutes; i++) {
        const a = (i / flutes) * Math.PI * 2;
        const ca = Math.cos(a), sa = Math.sin(a);
        kit.beam({
          from: [tx + ca * 12.3, gy + 13.2, tz + sa * 12.3],
          to: [tx + ca * 10.4, gy + 60.2, tz + sa * 10.4],
          thick: 0.88, width: 1.25, color: '#dec89a', mat: mMetal, lit: 0.95,
        });
      }

      // Iconic flared VIP sky-lounge observation crown with sloped diagrid glazing, cantilevered roof overhang & spire
      kit.cylinder({ x: tx, z: tz, y: gy + 59.2, r: 10.6, rTop: 18.4, h: 8.6, sides, color: '#58a8c2', mat: mGlass, lit: 0.96, reserve: false });
      if (!isLow) {
        for (let i = 0; i < flutes; i++) {
          const a0 = (i / flutes) * Math.PI * 2;
          const a1 = ((i + 0.5) / flutes) * Math.PI * 2;
          kit.beam({
            from: [tx + Math.cos(a0) * 10.8, gy + 59.4, tz + Math.sin(a0) * 10.8],
            to: [tx + Math.cos(a1) * 18.7, gy + 67.8, tz + Math.sin(a1) * 18.7],
            thick: 0.36, color: '#e6d6b4', mat: mMetal, lit: 0.95,
          });
        }
      }
      // Cantilevered pearl-ivory tensile sun-visor crown ring + recessed penthouse lantern drum + stainless finial spire
      kit.cylinder({ x: tx, z: tz, y: gy + 67.8, r: 21.4, rTop: 19.6, h: 1.8, sides, color: '#f6f1e6', mat: mMetal, lit: 0.96, reserve: false });
      kit.cylinder({ x: tx, z: tz, y: gy + 69.6, r: 13.4, rTop: 11.2, h: 4.8, sides, color: '#f4eee2', lit: 0.94, reserve: false });
      kit.cylinder({ x: tx, z: tz, y: gy + 74.4, r: 1.2, rTop: 0.16, h: 14.5, sides: isLow ? 6 : 10, color: '#e2e6ee', mat: mMetal, lit: 0.95, reserve: false });
      if (litEvening) {
        kit.cylinder({ x: tx, z: tz, y: gy + 67.2, r: 21.6, rTop: 21.6, h: 0.78, sides, color: '#ffd990', mat: 'emis', cap: false, reserve: false });
        kit.cylinder({ x: tx, z: tz, y: gy + 58.8, r: 11.4, rTop: 11.4, h: 0.78, sides, color: '#5ce0f8', mat: 'emis', cap: false, reserve: false });
        kit.box({ x: tx, z: tz, y: gy + 89.0, w: 0.55, d: 0.55, h: 0.55, rot: 0, color: '#ff2a1a', mat: 'emis', reserve: false });
        kit.glow({ at: [tx, gy + 71, tz], size: 22, color: '#ffe09c' });
      }
      kit.reserve({ x: tx, z: tz, r: 25 });
    }

    // 3. Sculptural Crimson Tri-Wing Theme Pavilion Roof (right midground of s=920!)
    const wx = 215, wz = -605;
    if (ctx.clearOfTrack(wx, wz, 54, 5)) {
      const gy = kit.groundY(wx, wz);
      const sides = isLow ? 14 : isHi ? 28 : 20;

      // Stepped circular plaza plinth + dark-sapphire panoramic glazed showroom drum + perimeter white colonnade
      kit.cylinder({ x: wx, z: wz, y: gy, r: 32.5, rTop: 31.8, h: 1.4, sides, color: '#e8e1d2', lit: 0.88, reserve: false });
      kit.cylinder({ x: wx, z: wz, y: gy + 1.4, r: 27.2, rTop: 28.4, h: 13.2, sides, color: '#385870', mat: mGlass, lit: 0.9, reserve: false });
      kit.cylinder({ x: wx, z: wz, y: gy + 14.2, r: 30.2, rTop: 29.6, h: 1.4, sides, color: '#f4efe6', mat: mMetal, lit: 0.92, reserve: false });
      if (!isLow) {
        const nPiers = isHi ? 18 : 12;
        for (let i = 0; i < nPiers; i++) {
          const a = (i / nPiers) * Math.PI * 2;
          kit.beam({
            from: [wx + Math.cos(a) * 29.0, gy + 1.2, wz + Math.sin(a) * 29.0],
            to: [wx + Math.cos(a) * 29.8, gy + 14.4, wz + Math.sin(a) * 29.8],
            thick: 0.78, color: '#f2ede4', lit: 0.9,
          });
        }
      }

      // Iconic crystalline glazed central vortex funnel oculus piercing the tri-wing roof
      kit.cylinder({ x: wx, z: wz, y: gy + 6.5, r: 10.2, rTop: 18.8, h: 15.2, sides, color: '#6cb2cc', mat: mGlass, lit: 0.95, reserve: false });
      kit.cylinder({ x: wx, z: wz, y: gy + 21.4, r: 19.6, rTop: 18.8, h: 1.1, sides, color: '#e8ecf0', mat: mMetal, lit: 0.95, reserve: false });
      if (litEvening) {
        kit.cylinder({ x: wx, z: wz, y: gy + 21.0, r: 19.2, rTop: 19.2, h: 0.55, sides, color: '#ffd894', mat: 'emis', cap: false, reserve: false });
        kit.glow({ at: [wx, gy + 22, wz], size: 22, color: '#ffcb86' });
      }

      // Three sweeping double-curved crimson aerodynamic wings radiating from the central oculus with crisp silver edge fascia & splayed tip piers
      const stR = [14, 26, 40, 54, 66, 74];
      const stW = [17.5, 16.5, 13.8, 9.6, 5.2, 1.4];
      const stH = [16.8, 19.4, 19.8, 17.6, 14.8, 12.6];
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2 + 0.35;
        const ca = Math.cos(a), sa = Math.sin(a);
        const px = -sa, pz = ca;
        const A = [], B = [];
        for (let k = 0; k < stR.length; k++) {
          const rr = stR[k], ww = stW[k], hh = stH[k];
          A.push([wx + ca * rr + px * ww, gy + hh, wz + sa * rr + pz * ww]);
          B.push([wx + ca * rr - px * ww, gy + hh, wz + sa * rr - pz * ww]);
        }
        kit.ribbon({ a: A, b: B, color: '#d02228', under: '#58161a', lit: 0.94 });
        // Crisp brushed-aluminum swept edge fascia ribs along both aerodynamic wing profiles (med/high)
        if (!isLow) {
          for (let k = 0; k < stR.length - 1; k++) {
            kit.beam({ from: A[k], to: A[k + 1], thick: 0.55, color: '#e8eaee', mat: mMetal, lit: 0.94 });
            kit.beam({ from: B[k], to: B[k + 1], thick: 0.55, color: '#e8eaee', mat: mMetal, lit: 0.94 });
          }
          // Twin splayed structural steel V-legs grounding each sweeping 74 m crimson wingtip cleanly onto the plaza
          const midPt = [wx + ca * 56, gy + 16.5, wz + sa * 56];
          for (const sv of [-1, 1]) {
            const foot = [wx + ca * 52 + px * (sv * 7.5), gy - 0.6, wz + sa * 52 + pz * (sv * 7.5)];
            kit.beam({ from: foot, to: midPt, thick: 0.72, color: '#cfd6de', mat: mMetal, lit: 0.88 });
          }
        }
      }
      kit.reserve({ x: wx, z: wz, r: 84 });
    }

    // 4. Lit Yas Waterfront Promenade & Marina Resort Quarter — DIRECTLY AHEAD in s=3720 dusk AND night!
    // Keeps lower and mid storeys luminous and lit-friendly, avoiding dark silhouetted boxes at night
    const litTower = (x, z, w, d, h, rot, style, color, glowCol, spireH = 0) => {
      const r = Math.hypot(w, d) * 0.56;
      if (!ctx.clearOfTrack(x, z, r, 5)) return;
      reserveRect(x, z, w, d, rot, 7.5);
      const safeStyle = isLow ? 'hotel' : style;
      const b = kit.building({ x, z, w, d, h, rot, style: safeStyle, color, roof: 'flat', roofColor: '#ece4d6', lit: 0.72 });
      if (!b) return;
      if (h >= 46) {
        towerCrown(kit, {
          x, y: b.top, z, w, d, rot, crownH: 5.5, finH: isHi ? b.h * 0.65 : 0, baseY: b.y + b.h * 0.35,
          color: '#f4eee2', glassColor: '#569cb6', accentColor: glowCol || '#ffd88e', spireH, lit: 0.85,
        });
      } else {
        roofPlant(kit, {
          x, y: b.top, z, w, d, rot, parapet: true, parapetColor: '#f2eadc', accentColor: glowCol || '#ffd88e',
          helipad: h >= 38, lit: 0.75,
        });
      }
      if (litEvening) {
        const sn = Math.sin(rot), cs = Math.cos(rot);
        const halfW = w * 0.48, offD = d * 0.52;
        // Recessed horizontal cornice light bar on front & back facades
        kit.lightStrip({
          from: [x - cs * halfW - sn * offD, b.top - 0.6, z + sn * halfW - cs * offD],
          to: [x + cs * halfW - sn * offD, b.top - 0.6, z - sn * halfW - cs * offD],
          thick: 0.42, color: glowCol || '#ffd996',
        });
        kit.lightStrip({
          from: [x - cs * halfW + sn * offD, b.top - 0.6, z + sn * halfW + cs * offD],
          to: [x + cs * halfW + sn * offD, b.top - 0.6, z - sn * halfW + cs * offD],
          thick: 0.42, color: glowCol || '#ffd996',
        });
      }
    };

    // Waterfront resort & marina skyline framing Turn 9 / s=3720 sightline (dusk + night!)
    litTower(385, 595, 34, 20, 26, -0.22, 'hotel', '#f6f1e6', '#ffd88e', 0);
    litTower(452, 565, 36, 22, 42, -0.22, 'hotel', '#f4ede0', '#66d8f2', 0);
    litTower(328, 525, 32, 22, 34, -0.22, 'stucco', '#f5eee2', '#ffd88e', 0);
    litTower(415, 480, 34, 24, 58, -0.22, 'glass', '#92c4dc', '#78daf4', 12);
    litTower(505, 495, 32, 22, 48, -0.22, 'hotel', '#f2e8d6', '#ffd48a', 0);
    litTower(355, 415, 34, 24, 68, -0.22, 'glass', '#7ec4c8', '#70d8f2', 14);
    litTower(465, 395, 36, 24, 78, -0.22, 'hotel', '#f6f2e8', '#ffd88e', 18);
    litTower(545, 625, 30, 20, 30, -0.22, 'stucco', '#f4ece0', '#ffd88e', 0);

    // Supporting illuminated towers framing s=920 background beside Sun Tower
    litTower(118, -785, 30, 22, 52, 0.24, 'hotel', '#f5efe4', '#ffd88e', 10);
    litTower(245, -755, 32, 22, 64, 0.24, 'glass', '#8cc2dc', '#68d8f2', 14);

    // Sculptural white tensile marina shade canopies & illuminated waterfront promenade decks along s=3720
    const canopies = [
      [412, 650, 28, 14, -0.22, '#62daf4'],
      [485, 655, 26, 14, -0.22, '#ffd890'],
      [345, 610, 24, 14, -0.22, '#62daf4'],
    ];
    for (const [cx, cz, cw, cd, rot, accent] of canopies) {
      if (!ctx.clearOfTrack(cx, cz, cw * 0.6, 4)) continue;
      const gy = kit.groundY(cx, cz);
      // Raised dressed-travertine waterside quay promenade terrace + glazed pavilion core beneath cantilevered wave canopy
      kit.box({ x: cx, z: cz, y: gy, w: cw + 2.5, d: cd + 2.5, h: 1.35, rot, color: '#ece5d8', topColor: '#d9cbb4', lit: 0.9, reserve: false });
      if (!isLow) {
        kit.box({ x: cx, z: cz, y: gy + 1.35, w: cw * 0.56, d: cd * 0.52, h: 4.2, rot, color: '#4c88a2', mat: mGlass, lit: 0.88, reserve: false });
        gallery(kit,{ x:cx, y:gy+1.35, z:cz, rot, w:cw*.56, d:cd*.52, h:4.2, bays:[5,2],
          entrance:true, gap:.14, frame:'#e7d7bf', returnColor:'#74604b', lit:.94 });
      }
      canopyRoof(kit, {
        x: cx, y: gy + 1.35, z: cz, w: cw, d: cd, rot,
        clearH: 5.8, overW: 4.0, overD: 3.2,
        roofColor: '#f8f6f0', soffitColor: '#b89a72', accentColor: accent,
        colColor: '#e2dcd0', railing: !isLow, vColumns: !isLow, nightWash: litEvening, lit: 0.92,
      });
      // Sculpted tensile wave-sail crest arching gracefully above each marina canopy (med/high)
      if (!isLow) {
        const { pt } = localFrame(cx, gy + 7.9, cz, rot);
        const sailA = [pt(-cw * 0.54, 0.2, -cd * 0.52), pt(0, 2.2, -cd * 0.52), pt(cw * 0.54, 0.2, -cd * 0.52)];
        const sailB = [pt(-cw * 0.54, 0.2, cd * 0.52), pt(0, 2.2, cd * 0.52), pt(cw * 0.54, 0.2, cd * 0.52)];
        kit.ribbon({ a: sailA, b: sailB, color: '#faf8f4', under: '#d6d0c4', lit: 0.95 });
      }
      if (litEvening) {
        kit.glow({ at: [cx, gy + 7.2, cz], size: 20, color: '#ffe2a8' });
      }
      kit.reserve({ x: cx, z: cz, w: cw + 4, d: cd + 4, rot, pad: 2 });
    }

    // 5. Yas Marina Superyacht Basin & Yas Bay Fleet: illuminated floating teak pontoons & sculpted dusk-lit superyachts
    {
      const wy = ctx.scn.waterY + 0.10;
      const inHarborPt = (x, z, r = 5, margin = 3) => ctx.scn.water && ctx.scn.water(x, z, 60) > 0.35 && ctx.clearOfTrack(x, z, r, margin);
      const inHarborYacht = (x, z, len, rot) => {
        const sn = Math.sin(rot), cs = Math.cos(rot);
        const half = len * 0.46;
        return inHarborPt(x, z, Math.max(5.5, len * 0.14), 3)
          && inHarborPt(x + sn * half, z + cs * half, 4.5, 3)
          && inHarborPt(x - sn * half, z - cs * half, 4.5, 3);
      };

      // Illuminated floating teak marina pontoons framing P13 & TV4 foreground slips (set slightly off-quay so open water reads in front!)
      const pontoons = [
        [82, 594, 206, 596, 4.6], // South Marina Promenade Pontoon (P13 open-water foreground)
        [48, 548, 112, 544, 4.2], // West Basin Finger Pier leading from W Hotel Island (TV4 + P13)
      ];
      for (let pi = 0; pi < (isLow ? 1 : pontoons.length); pi++) {
        const [x0, z0, x1, z1, pw] = pontoons[pi];
        const px = (x0 + x1) * 0.5, pz = (z0 + z1) * 0.5;
        const plen = Math.hypot(x1 - x0, z1 - z0);
        const prot = Math.atan2(x1 - x0, z1 - z0);
        if (!inHarborPt(px, pz, 6, 4) || !inHarborPt(x0, z0, 5, 4) || !inHarborPt(x1, z1, 5, 4)) continue;
        kit.box({ x: px, z: pz, y: wy - 0.32, w: pw, d: plen, h: 0.92, rot: prot, color: '#dfd7c8', topColor: '#c2a074', lit: 0.9, reserve: false });
        if (litEvening && !isLow) {
          kit.lightStrip({ from: [x0, wy + 0.72, z0], to: [x1, wy + 0.72, z1], thick: 0.24, color: '#ffd994' });
          const nBoll = Math.max(3, Math.round(plen / 22));
          for (let b = 0; b <= nBoll; b++) {
            const t = b / nBoll;
            const bx = x0 + (x1 - x0) * t, bz = z0 + (z1 - z0) * t;
            kit.cylinder({ x: bx, z: bz, y: wy + 0.60, r: 0.24, rTop: 0.20, h: 1.05, sides: 6, color: '#ece8df', lit: 0.9, near: true, reserve: false });
            if (b % 2 === 0) kit.glow({ at: [bx, wy + 1.85, bz], size: 7.5, color: '#ffd896' });
          }
        }
        kit.reserve({ x: px, z: pz, w: pw + 6, d: plen + 6, rot: prot, pad: 2 });
      }

      // Camera-framed superyacht berths: predominantly gleaming pearl-white hulls set cleanly inside open dusk harbour water
      // (top 4 cover TV4, P13, and P11 on low tier as well!)
      const yachts = [
        // 1-4: Hero berths rendered on ALL quality tiers (TV4 inner marina, P13 open-water foreground/midground, P11 Yas Bay)
        [34, 574, 30, 0.48, false],  // West Marina Quay close slip (uncropped in TV4 left-center + P13)
        [108, 608, 44, 1.54, false], // South Marina Quay W (P13 with open water channel in front!)
        [94, 562, 54, 1.72, false],  // Inner Marina Center Flagship (P13 right before W Hotel)
        [86, 818, 52, 0.95, false],  // Yas Bay Mid Flagship (P11 ahead-right on open Gulf water + TV4 top)
        // 5-13: Full marina basin & Yas Bay fleet (med/high)
        [62, 606, 36, 1.18, false],  // West-South Quay (TV4 + P13)
        [162, 610, 44, 1.55, false], // South Marina Quay Mid (P13 with sparkling water channel in front)
        [214, 612, 42, 1.65, true],  // South Marina Quay E (P13 approach navy accent)
        [152, 572, 50, 1.62, false], // Inner Marina Center-East (P13 midground)
        [212, 552, 48, 1.78, true],  // East Basin Flagship (Turn 10-12 panorama navy accent)
        [34, 774, 44, 0.92, false],  // Yas Bay West (TV4 top-right + P13 left)
        [150, 848, 50, 0.92, true],  // Yas Bay East (P11 right-center navy flagship + TV4 top)
        [442, 924, 48, 0.85, false], // Turn 9 Outer Bay W (P12 right-center gleaming white)
        [488, 870, 52, 0.35, false], // Turn 9 Outer Bay E (P12 dead ahead-right on gleaming bay water)
      ];
      const maxYachts = isLow ? 4 : yachts.length;
      for (let i = 0; i < maxYachts; i++) {
        const [yx, yz, ylen, yrot, navy] = yachts[i];
        if (!inHarborYacht(yx, yz, ylen, yrot) || !kit.validBerth(yx,yz,yrot,ylen)) continue;
        sculptedYacht(kit, { x: yx, z: yz, y: wy, len: ylen, rot: yrot, navy, lit: 0.95 });
        kit.reserve({ x: yx, z: yz, w: ylen * 0.36, d: ylen * 1.08, rot: yrot, pad: 4 });
        // Refined dusk superyacht lighting (warm champagne cabin glow + Yas turquoise hull waterline accent)
        if (litEvening && !isLow) {
          const { pt } = localFrame(yx, wy, yz, yrot);
          const B = ylen * 0.21;
          const fr = Math.max(1.5, ylen * 0.064);
          for (const sx of [-1, 1]) {
            const x1 = sx * (B * 0.43), x2 = sx * (B * 0.34);
            kit.lightStrip({ from: pt(x1, fr + ylen * 0.022, -ylen * 0.23), to: pt(x1, fr + ylen * 0.022, ylen * 0.12), thick: 0.22, color: '#ffcf7a' });
            kit.lightStrip({ from: pt(x2, fr + ylen * 0.066, -ylen * 0.18), to: pt(x2, fr + ylen * 0.066, ylen * 0.05), thick: 0.18, color: '#ffdc96' });
          }
          // Signature Yas Marina turquoise underwater hull-side & stern glow reflecting off the evening water
          for (const sx of [-1, 1]) {
            kit.lightStrip({ from: pt(sx * (B * 0.48), 0.22, -ylen * 0.34), to: pt(sx * (B * 0.44), 0.22, ylen * 0.22), thick: 0.22, color: '#3ae6f5' });
          }
          kit.lightStrip({ from: pt(-B * 0.38, 0.24, -ylen * 0.45), to: pt(B * 0.38, 0.24, -ylen * 0.45), thick: 0.26, color: '#3ee8f5' });
          kit.glow({ at: pt(0, fr + ylen * 0.11, -ylen * 0.04), size: Math.min(11, ylen * 0.20), color: '#ffd996' });
        }
      }
    }

    // Marina floodlights & warm waterfront palm avenue
    if (ctx.clearOfTrack(465, 695, 10, 4)) kit.floodlight({ x: 465, z: 695, h: 32, rot: -1.6 });
    if (ctx.clearOfTrack(320, 565, 10, 4)) kit.floodlight({ x: 320, z: 565, h: 34, rot: 0.4 });
    if (ctx.clearOfTrack(440, 620, 10, 3)) {
      kit.treeLine({ from: [350, 635], to: [525, 605], spacing: 16, kind: 'palm', scale: 1.0 });
    }
  },
};
