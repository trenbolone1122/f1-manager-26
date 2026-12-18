// Miami place module: true-scale cable-stayed infield stadium with spiral corner ramps and
// lattice spires, trackside dry-marina yacht basins with superyachts on dry-dock cradle stands,
// Snake Creek canal seawall, footbridges & cruisers, Streamline Moderne Art Deco towers, and campus plazas.
import { sculptedYacht, roofPlant, localFrame, matOf } from '../landmark-kit.js';
import { gallery } from '../landmark-facades.js';

export default {
  id: 'miami',

  build(ctx) {
    const { kit } = ctx;
    const isLow = ctx.quality === 'low';
    const isHi = ctx.quality === 'high';
    const mMetal = matOf(kit, 'metal'), mGlass = matOf(kit, 'glass');

    const reserveRect = (x, z, w, d, rot = 0, pad = 9.5) => {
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

    // -------------------------------------------------------------------------
    // 1. True-Scale Open-Air Cable-Stayed Infield Stadium
    //    Centered in the central infield (375, -5) — >= 56m clear of every track
    //    wall so the full bowl, floating canopy roof ring, and all four corner
    //    spires frame heroically in P01, P02, TV1, P06, P07, P10, P12, and TV4.
    // -------------------------------------------------------------------------
    const sx = 375, sz = -5;
    const rx = 104, rz = 72;
    if (ctx.clearOfTrack(sx, sz, 108, 4)) {
      const g = kit.groundY(sx, sz);
      const roofY = g + 44.0;
      const segs = kit.q(10, 24, 32);
      const sPow = (v, e) => Math.sign(v) * Math.pow(Math.abs(v), e);
      const superPoly = (rX, rZ, exp = 0.78) => {
        const pts = [];
        for (let i = 0; i < segs; i++) {
          const a = (i / segs) * Math.PI * 2;
          pts.push([sx + sPow(Math.cos(a), exp) * rX, sz + sPow(Math.sin(a), exp) * rZ]);
        }
        return pts;
      };

      // Surrounding paved concourse apron, pedestrian plaza ring & campus parking lots
      if (!isLow) {
        kit.decal({ x: sx, z: sz, w: rx * 2.48, d: rz * 2.44, color: '#697077', lift: 0.08 });
        kit.decal({ x: sx, z: sz, w: rx * 2.26, d: rz * 2.20, color: '#c8c3b8', lift: 0.13 });
        for (const [px, pz, pw, pd] of [
          [sx, sz + rz * 1.48, 188, 42],
          [sx + rx * 1.40, sz - 6, 46, 124],
        ]) {
          if (ctx.clearOfTrack(px, pz, Math.hypot(pw, pd) * 0.42, 3)) {
            kit.decal({ x: px, z: pz, w: pw, d: pd, color: '#585f66', lift: 0.07 });
            for (let k = -2; k <= 2; k++) {
              kit.decal({ x: px, z: pz + k * (pd * 0.18), w: pw * 0.88, d: 0.55, color: '#d6dade', lift: 0.11 });
            }
          }
        }
      }

      // Multi-tier stadium bowl facade: limestone plinth, glazed concourse, Miami aqua mid-deck,
      // club-suite curtain glass, and louvered white upper fascia ring
      kit.extrude({ points: superPoly(rx * 1.02, rz * 1.02), y: g, h: 6.2, color: '#e4e0d8', topColor: '#d5d2ca', reserve: false });
      kit.extrude({ points: superPoly(rx * 0.965, rz * 0.965), y: g + 6.2, h: 9.0, color: '#2b4b64', mat: mGlass, cap: false, lit: 0.62, reserve: false });
      if (!isLow) {
        kit.extrude({ points: superPoly(rx * 1.015, rz * 1.015), y: g + 15.2, h: 2.6, color: '#27b4c2', topColor: '#dfe4e8', reserve: false });
        kit.extrude({ points: superPoly(rx * 0.945, rz * 0.945), y: g + 17.8, h: 11.4, color: '#213f56', mat: mGlass, cap: false, lit: 0.65, reserve: false });
      }
      kit.extrude({ points: superPoly(rx * 0.985, rz * 0.985), y: g + (isLow ? 15.2 : 29.2), h: isLow ? 19.0 : 4.8, color: '#f4f2ec', topColor: '#cdd5dc', reserve: false });

      // Interior aqua/coral seating tiers + emerald gridiron pitch with crisp white yard lines
      if (!isLow) {
        kit.extrude({ points: superPoly(rx * 0.86, rz * 0.86), y: g + 24.0, h: 7.2, color: '#247f94', topColor: '#e4724a', reserve: false });
      }
      kit.extrude({ points: superPoly(rx * 0.72, rz * 0.70, 0.86), y: g + 18.0, h: 6.8, color: '#297248', topColor: '#368a56', reserve: false });
      if (!isLow) {
        kit.box({ x: sx, z: sz, y: g + 24.82, w: 86, d: 44, h: 0.16, color: '#338c52', reserve: false });
        for (const ez of [-1, 1]) {
          kit.box({ x: sx + ez * 38, z: sz, y: g + 24.86, w: 10, d: 44, h: 0.18, color: '#1fa2b0', reserve: false });
        }
        for (let yd = -32; yd <= 32; yd += 16) {
          kit.box({ x: sx + yd, z: sz, y: g + 24.90, w: 0.7, d: 42, h: 0.18, color: '#f2f4f6', reserve: false });
        }
      }

      // Four exterior cylindrical pedestrian spiral-ramp towers at the stadium corners
      const spireCoords = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
      if (!isLow) {
        for (const [cx, cz] of spireCoords) {
          const rpx = sx + cx * (rx * 0.82), rpz = sz + cz * (rz * 0.80);
          kit.cylinder({ x: rpx, z: rpz, y: g, r: 10.0, rTop: 9.6, h: 33.5, sides: 14, color: '#ece9e2', capColor: '#d8dde2', lit: 0.55, reserve: false });
          for (const ry of [8.5, 17.0, 25.5]) {
            kit.cylinder({ x: rpx, z: rpz, y: g + ry, r: 10.5, rTop: 10.5, h: 1.25, sides: 14, color: '#29b4c2', cap: false, reserve: false });
          }
        }
      }

      // Gleaming white cantilevered open-air canopy roof ring
      const outerA = [], innerB = [];
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        const cs = Math.cos(a), sn = Math.sin(a);
        const cx = sPow(cs, 0.74), cz = sPow(sn, 0.74);
        const cornerBoost = 1 + 0.06 * Math.pow(Math.abs(cs * sn) * 2, 1.4);
        outerA.push([sx + cx * rx * 1.11 * cornerBoost, roofY + 3.2, sz + cz * rz * 1.11 * cornerBoost]);
        innerB.push([sx + sPow(cs, 0.84) * rx * 0.56, roofY - 1.6, sz + sPow(sn, 0.84) * rz * 0.56]);
      }
      kit.ribbon({ a: outerA, b: innerB, color: '#f8f9fa', under: '#c4d0da' });

      // 3D outer canopy fascia edge, inner oculus truss, and radial steel ceiling ribs
      if (!isLow) {
        for (let i = 0; i < segs; i++) {
          kit.beam({ from: outerA[i], to: outerA[i + 1], thick: 1.65, width: 1.15, color: '#f0f3f6', mat: mMetal });
          kit.beam({ from: innerB[i], to: innerB[i + 1], thick: 1.55, width: 1.1, color: '#d0dae4', mat: mMetal });
          if (i % (isHi ? 2 : 3) === 0) {
            kit.beam({ from: outerA[i], to: innerB[i], thick: 0.85, color: '#cbd4de', mat: mMetal });
          }
        }
      }

      // Perimeter structural columns supporting the floating canopy ring
      const nCols = kit.q(6, 18, 26);
      for (let i = 0; i < nCols; i++) {
        const a = (i / nCols) * Math.PI * 2;
        const px = sx + sPow(Math.cos(a), 0.76) * rx * 1.045;
        const pz = sz + sPow(Math.sin(a), 0.76) * rz * 1.045;
        kit.beam({ from: [px, g, pz], to: [px, roofY + 2.8, pz], thick: 1.35, color: '#eef1f4', mat: mMetal });
      }

      // Four towering tilted white cable-stay corner spires (y = 96m) + fan stay arrays
      for (const [cx, cz] of spireCoords) {
        const bx = sx + cx * (rx * 0.95), bz = sz + cz * (rz * 0.93);
        const tx = sx + cx * (rx * 0.67), tz = sz + cz * (rz * 0.63), ty = g + 96.0;
        if (!isLow) {
          kit.box({ x: bx, z: bz, y: g - 1, w: 6.2, d: 6.2, h: 7.2, color: '#d8dce2', reserve: false });
        }
        kit.beam({ from: [bx, g + 1, bz], to: [tx, ty, tz], thick: 3.0, width: 3.0, color: '#f7f8fa', mat: mMetal, caps: true });
        if (!isLow) {
          const bx2 = sx + cx * (rx * 1.04), bz2 = sz + cz * (rz * 1.02);
          kit.beam({ from: [bx2, g + 2, bz2], to: [tx, ty - 3.5, tz], thick: 1.6, color: '#dfe5ec', mat: mMetal });
          for (const f of [0.26, 0.52, 0.76]) {
            const p1 = [bx + (tx - bx) * f, g + 1 + (ty - g - 1) * f, bz + (tz - bz) * f];
            const p2 = [bx2 + (tx - bx2) * f, g + 2 + (ty - 3.5 - g - 2) * f, bz2 + (tz - bz2) * f];
            kit.beam({ from: p1, to: p2, thick: 0.72, color: '#ced6df', mat: mMetal });
          }
          if (ctx.isNight) {
            kit.box({ x: tx, z: tz, y: ty + 0.6, w: 1.4, d: 1.4, h: 1.4, color: '#a8f0ff', mat: 'emis', reserve: false });
          }
        }
        const anchors = isLow ? [
          [sx + cx * rx * 0.56, roofY - 1.2, sz + cz * rz * 0.14],
          [sx + cx * rx * 0.16, roofY - 1.2, sz + cz * rz * 0.56],
        ] : [
          [sx + cx * rx * 0.56, roofY - 1.2, sz + cz * rz * 0.14],
          [sx + cx * rx * 0.16, roofY - 1.2, sz + cz * rz * 0.56],
          [sx + cx * rx * 1.02, roofY + 3.0, sz + cz * rz * 0.44],
          [sx + cx * rx * 0.44, roofY + 3.0, sz + cz * rz * 1.02],
          [sx + cx * rx * 0.44, roofY - 1.4, sz + cz * rz * 0.38],
          [sx + cx * rx * 0.86, roofY + 2.4, sz + cz * rz * 0.76],
        ];
        for (const p of anchors) {
          kit.beam({ from: [tx, ty - 3.0, tz], to: p, thick: 0.52, color: '#edf1f5', mat: mMetal });
        }
      }

      reserveRect(sx, sz, rx * 2.24, rz * 2.24, 0, 9.5);
    }

    // -------------------------------------------------------------------------
    // 2. Miami Dry-Marina Yacht Club Basins tightly flanking Turns 6-7-8
    //    Superyachts visibly perched on exposed white-steel & timber dry-dock
    //    cradle stands over vibrant turquoise fake-water vinyl decks, teak finger
    //    piers, and Marina Club VIP hospitality cabanas.
    // -------------------------------------------------------------------------
    const dryMarinaYacht = (x, z, len, rot, navy, gy) => {
      const standH = 2.35;
      const B = len * 0.22;
      const { pt } = localFrame(x, gy, z, rot);
      const [kx, , kz] = pt(0, 0, -len * 0.04);
      if (isLow) {
        for (const zf of [-0.26, 0.24]) {
          const [bx, , bz] = pt(0, 0, zf * len);
          kit.box({ x: bx, z: bz, y: gy, w: B * 0.80, d: 1.05, h: standH, rot, color: '#dfe4ea', mat: mMetal, reserve: false });
        }
        sculptedYacht(kit, { x, z, y: gy + standH + .014*len, len, rot, navy, dry:true, stripeColor:'#1ab8c8' });
        return;
      }
      // Dark under-hull shadow + longitudinal steel keel runner + 3 pairs of angled dry-dock cradle props
      kit.decal({ x: kx, z: kz, w: B * 0.92, d: len * 0.78, rot, color: '#0d6e7e', lift: 0.05 });
      kit.box({ x: kx, z: kz, y: gy, w: 0.95, d: len * 0.70, h: 0.72, rot, color: '#e4e9ee', mat: mMetal, reserve: false });
      for (const zf of [-0.30, 0.0, 0.28]) {
        const [bx, , bz] = pt(0, 0, zf * len);
        kit.box({ x: bx, z: bz, y: gy, w: B * 0.90, d: 1.05, h: 0.48, rot, color: '#2e3842', mat: mMetal, reserve: false });
        for (const sf of [-1, 1]) {
          kit.beam({
            from: pt(sf * B * 0.42, 0.40, zf * len),
            to: pt(sf * B * 0.28, standH + 0.18, zf * len),
            thick: 0.42, color: '#eef2f6', mat: mMetal,
          });
        }
        // Timber keel chock & cross-beam clearly bridging stand to hull bottom
        kit.box({ x: bx, z: bz, y: gy + standH - 0.18, w: B * 0.68, d: 0.88, h: 0.44, rot, color: '#8f653c', reserve: false });
      }
      sculptedYacht(kit, { x, z, y: gy + standH + .26 + .014*len, len, rot, navy, dry:true, stripeColor: '#1ab8c8' });
    };

    const buildDryMarinaBasin = ({ x, z, w, d, rot, yachts, cabanaSlots, clubSide = -1, piers = true }) => {
      const gy = kit.groundY(x, z);
      const fr = localFrame(x, gy, z, rot);
      // Raised white-limestone promenade coping + vivid Miami turquoise fake-water vinyl deck
      kit.box({ x, z, y: gy, w, d, h: 0.52, rot, color: '#f2ece2', reserve: false });
      kit.decal({ x, z, w: w - 4.4, d: d - 4.4, rot, color: '#14b4c8', lift: 0.56 });
      if (!isLow) {
        // Painted glossy wave-sheen ripple bands across the dry-marina vinyl deck
        for (const f of [-0.32, -0.08, 0.16, 0.36]) {
          const [rx2, , rz2] = fr.pt(0, 0, f * (d - 9));
          kit.decal({ x: rx2, z: rz2, w: w - 10, d: 2.0, rot, color: '#58d8e4', lift: 0.60 });
        }
        // Teak boardwalk finger piers with white mooring bollards
        if (piers) {
          const nPiers = Math.max(2, Math.floor(w / 22));
          for (let i = 0; i < nPiers; i++) {
            const lx = ((i + 0.5) / nPiers - 0.5) * (w - 14);
            const [px, , pz] = fr.pt(lx, 0, clubSide * (d * 0.20));
            kit.box({ x: px, z: pz, y: gy + 0.52, w: 2.6, d: d * 0.42, h: 0.55, rot, color: '#c49b6c', reserve: false });
          }
        }
        // Marina Club white-and-aqua VIP hospitality cabanas & elevated shade canopies along the back quay
        const nCab = cabanaSlots?.length ?? Math.max(3, Math.floor(w / 20));
        for (let i = 0; i < nCab; i++) {
          const lx = cabanaSlots?.[i] ?? ((i + 0.5) / nCab - 0.5) * (w - 14);
          const [cx, , cz] = fr.pt(lx, 0, clubSide * (d * 0.5 - 3.0));
          kit.box({ x: cx, z: cz, y: gy + 0.52, w: 7.2, d: 4.8, h: 3.6, rot, color: '#f8f6f0', reserve: false });
          kit.box({ x: cx, z: cz, y: gy + 4.12, w: 8.2, d: 5.8, h: 0.52, rot, color: '#22b8c6', reserve: false });
          // Three folding marina-side doors; preserve the plain service rear.
          gallery(kit, { x:cx, y:gy+.52, z:cz, rot, w:7.2, d:4.8, h:3.6,
            sides:[clubSide<0?0:2,1,3], bays:[3,2], bottom:.53, entrance:true,
            glass:['#33657a','#427d90'], frame:'#e0f1ec', returnColor:'#1b6976', shade:.35 });
        }
      }
      for (const [lx, lz, len, yRotOff, navy] of yachts) {
        const [yx, , yz] = fr.pt(lx, 0, lz);
        dryMarinaYacht(yx, yz, len, rot + yRotOff, navy, gy + 0.54);
      }
      reserveRect(x, z, w + 4, d + 4, rot, 9.5);
    };

    // 2A. Outer Turns 6-7 Trackside Dry-Marina Quay — hugs Z=+32 right behind the TV2 barrier
    //     and dead ahead of P05! Two staggered rows of 26-34m yachts on visible dry-dock cradles.
    if (ctx.clearOfTrack(-644, 6, 22, 3)) {
      buildDryMarinaBasin({
        x: -644, z: 6, w: 122, d: 50, rot: 0.04, clubSide: -1,
        // Keep the second and fourth cabanas clear of the inner row's
        // angled transoms, boarding platforms and cradle braces.
        cabanaSlots: [-45,-23,-9,2,27,45],
        yachts: isLow ? [
          [-32, 8, 28, 0.35, false],
          [0, 6, 32, 0.30, true],
          [32, 8, 26, 0.38, false],
        ] : [
          [-44, 11, 26, 0.38, false],
          [-20, 12, 30, 0.32, true],
          [4, 11, 28, 0.36, false],
          [28, 12, 32, 0.30, true],
          [48, 10, 24, 0.42, false],
          [-30, -9, 28, 0.34, true],
          [16, -9, 30, 0.36, false],
        ],
      });
    }

    // 2B. Inner Turns 6-7-8 Trackside Dry-Marina Lagoon — right outside P06 left catch fence!
    if (ctx.clearOfTrack(-614, 148, 20, 3)) {
      buildDryMarinaBasin({
        x: -614, z: 148, w: 112, d: 38, rot: -0.18, clubSide: -1, piers: true,
        yachts: isLow ? [
          [-26, 5, 26, 0.45, false],
          [22, 5, 28, 0.40, true],
        ] : [
          [-40, 6, 26, 0.48, false],
          [-16, 7, 30, 0.42, true],
          [10, 6, 28, 0.45, false],
          [34, 7, 26, 0.40, true],
        ],
      });
    }

    // 2C. Inner Turns 5-8 East Dry-Marina Plaza — beside P04 & P07, straight ahead-left of P06!
    if (ctx.clearOfTrack(-380, 162, 22, 3)) {
      buildDryMarinaBasin({
        x: -380, z: 162, w: 108, d: 42, rot: 0.04, clubSide: -1, piers: true,
        yachts: isLow ? [
          [-24, 4, 28, 0.35, true],
          [22, 4, 30, 0.32, false],
        ] : [
          [-34, 6, 28, 0.38, true],
          [-8, 7, 34, 0.32, false],
          [18, 6, 30, 0.36, true],
          [40, 5, 26, 0.40, false],
        ],
      });
    }

    // -------------------------------------------------------------------------
    // 3. Snake Creek Canal Waterfront along the entire Back Straight (P12-P15, TV4, HELI1)
    //    Continuous seawall quay + western HELI1 canal channel, 4 white steel tied-arch
    //    pedestrian canal footbridges, and moored pleasure cruisers rising above the fence.
    // -------------------------------------------------------------------------
    const canalBridge = (bx, zA, zB) => {
      const zMid = (zA + zB) * 0.5;
      const span = Math.abs(zB - zA);
      if (!ctx.clearOfTrack(bx, zMid, 12, 4)) return;
      const gy = kit.groundY(bx, zA);
      kit.box({ x: bx, z: zA, y: gy - 0.5, w: 6.8, d: 4.4, h: 3.6, color: '#e6e1d6', reserve: false });
      kit.box({ x: bx, z: zB, y: gy - 0.5, w: 6.8, d: 4.4, h: 3.6, color: '#e6e1d6', reserve: false });
      kit.box({ x: bx, z: zMid, y: gy + 2.45, w: 5.6, d: span, h: 0.72, color: '#c49e72', reserve: false });
      kit.box({ x: bx - 2.7, z: zMid, y: gy + 3.05, w: 0.36, d: span, h: 1.1, color: '#eef2f5', mat: mMetal, reserve: false });
      kit.box({ x: bx + 2.7, z: zMid, y: gy + 3.05, w: 0.36, d: span, h: 1.1, color: '#eef2f5', mat: mMetal, reserve: false });
      const nArch = 10;
      for (const sideX of [-2.45, 2.45]) {
        for (let i = 0; i < nArch; i++) {
          const t0 = i / nArch, t1 = (i + 1) / nArch;
          const y0 = gy + 2.8 + Math.sin(t0 * Math.PI) * 11.8;
          const y1 = gy + 2.8 + Math.sin(t1 * Math.PI) * 11.8;
          const zz0 = zA + (zB - zA) * t0, zz1 = zA + (zB - zA) * t1;
          kit.beam({ from: [bx + sideX, y0, zz0], to: [bx + sideX, y1, zz1], thick: 0.82, color: '#f6f8fa', mat: mMetal });
          if (i > 0 && i < nArch) {
            kit.beam({ from: [bx + sideX, gy + 2.8, zz0], to: [bx + sideX, y0, zz0], thick: 0.20, color: '#29bcc8', mat: mMetal });
          }
        }
      }
      for (const f of [0.3, 0.5, 0.7]) {
        const yT = gy + 2.8 + Math.sin(f * Math.PI) * 11.8;
        const zz = zA + (zB - zA) * f;
        kit.beam({ from: [bx - 2.45, yT, zz], to: [bx + 2.45, yT, zz], thick: 0.45, color: '#dce2e8', mat: mMetal });
      }
      reserveRect(bx, zMid, 14, span + 8, 0, 9.0);
    };

    if (!isLow) {
      // 3A. Western Snake Creek Canal extension hugging the north edge of HELI1 (Turn 17 straight!)
      //     South seawall at Z=-325.5 (safely outside the Turn 17-18 north run-off barrier at Z=-322.2)
      //     so the deep-teal canal, concrete seawall, ripples, moored cruiser & arch bridge sit cleanly in HELI1.
      if (ctx.clearOfTrack(-552, -342.5, 16, 3)) {
        const gy = kit.groundY(-552, -342.5);
        kit.box({ x: -552, z: -342.5, y: gy - 0.15, w: 158, d: 34, h: 0.65, color: '#e6e0d4', reserve: false });
        kit.decal({ x: -552, z: -342.5, w: 152, d: 28, color: '#146f8c', lift: 0.54 });
        kit.decal({ x: -552, z: -338.5, w: 144, d: 3.0, color: '#39a4bc', lift: 0.58 });
        kit.decal({ x: -552, z: -348.5, w: 144, d: 2.2, color: '#2b90aa', lift: 0.58 });
        // Limestone south promenade railing + timber jetty + moored canal motor cruiser
        kit.box({ x: -552, z: -326.3, y: gy + 0.50, w: 156, d: 0.45, h: 1.05, color: '#eef2f5', mat: mMetal, reserve: false });
        kit.box({ x: -512, z: -330.5, y: gy + 0.52, w: 22, d: 3.4, h: 0.42, color: '#c49b6c', reserve: false });
        sculptedYacht(kit, { x: -562, z: -338.5, y: gy + 0.56, len: 24, rot: Math.PI / 2, navy: false, stripeColor: '#28b8c8' });
        reserveRect(-552, -342.5, 160, 36, 0, 8.5);
      }

      // 3B. Eastern Snake Creek Canal waterfront embankment visible right beside TV4 & P12!
      //     Aligned parallel to the back straight (rot=-0.045) with >= 8m barrier clearance.
      if (ctx.clearOfTrack(480, -306, 14, 3)) {
        const gy = kit.groundY(480, -306);
        const cf = localFrame(480, gy, -306, -0.045);
        kit.box({ x: 480, z: -306, y: gy - 0.15, w: 260, d: 34, h: 0.60, rot: -0.045, color: '#e6e0d4', reserve: false });
        kit.decal({ x: 480, z: -306, w: 252, d: 28, rot: -0.045, color: '#157492', lift: 0.48 });
        const [rx1, , rz1] = cf.pt(0, 0, 5);
        kit.decal({ x: rx1, z: rz1, w: 240, d: 2.6, rot: -0.045, color: '#42b0c6', lift: 0.52 });
        const [rlx, , rlz] = cf.pt(0, 0, 16.2);
        kit.box({ x: rlx, z: rlz, y: gy + 0.45, w: 256, d: 0.42, h: 1.05, rot: -0.045, color: '#eef2f5', mat: mMetal, reserve: false });
        reserveRect(480, -306, 262, 36, -0.045, 9.0);
      }

      // 3C. Four white steel tied-arch pedestrian canal footbridges along the full back straight
      canalBridge(438, -290, -338);   // Dead ahead-right in TV4 & P12!
      canalBridge(135, -304, -352);   // Framed ahead-right in P13!
      canalBridge(-225, -318, -364);  // Framed ahead-right in P14 & P15!
      canalBridge(-516, -328, -362);  // Framed at the eastern canal entry of HELI1!

      // 3D. Moored canal pleasure cruisers rising cleanly above the back-straight seawall
      for (const [cx, cz, len, navy, yBase] of [
        [530, -296, 22, false, 0.52],
        [380, -298, 24, true, 0.52],
        [200, -320, 22, false, 0.15],
        [-130, -328, 24, true, 0.15],
        [-345, -338, 22, false, 0.15],
      ]) {
        if (ctx.clearOfTrack(cx, cz, 12, 4)) {
          sculptedYacht(kit, { x: cx, z: cz, y: yBase, len, rot: Math.PI / 2, navy, stripeColor: '#26b8c8' });
          reserveRect(cx, cz, len + 4, 10, 0, 8.0);
        }
      }

      // 3E. Paved Miami Gardens hospitality aprons & campus pavilions for TV3 & HELI2
      for (const [hx, hz, hw, hd, hrot] of [
        [240, 125, 110, 56, -0.32],
        [435, 108, 86, 46, -0.45],
        [-415, -142, 74, 34, -0.26],
      ]) {
        if (ctx.clearOfTrack(hx, hz, Math.hypot(hw, hd) * 0.45, 4)) {
          const gy = kit.groundY(hx, hz);
          const hf = localFrame(hx, gy, hz, hrot);
          kit.decal({ x: hx, z: hz, w: hw, d: hd, rot: hrot, color: '#5c646c', lift: 0.08 });
          for (const f of [-0.28, 0.28]) {
            const [lx, , lz] = hf.pt(0, 0, f * hd);
            kit.decal({ x: lx, z: lz, w: hw * 0.86, d: 0.65, rot: hrot, color: '#dce0e4', lift: 0.12 });
          }
          const [tx1, , tz1] = hf.pt(-hw * 0.24, 0, 0);
          const [tx2, , tz2] = hf.pt(hw * 0.24, 0, 0);
          for (const [tx, tz] of [[tx1, tz1], [tx2, tz2]]) {
            kit.box({ x: tx, z: tz, y: gy, w: 14, d: 9, h: 3.4, rot: hrot, color: '#f4f2ec', reserve: false });
            kit.box({ x: tx, z: tz, y: gy + 3.4, w: 15.2, d: 10.2, h: 0.45, rot: hrot, color: '#29b4c2', reserve: false });
            gallery(kit, { x:tx, y:gy, z:tz, rot:hrot, w:14, d:9, h:3.4,
              bays:[5,3], bottom:.6, entrance:true, glass:['#376a81','#416d7e','#436f84'],
              frame:'#d7eeee', returnColor:'#2c6472', shade:.58 });
          }
          reserveRect(hx, hz, hw * 0.78, hd * 0.55, hrot, 9.0);
        }
      }
    }

    // -------------------------------------------------------------------------
    // 4. Miami Streamline Moderne / Art Deco Coastal Resort Skyline
    // -------------------------------------------------------------------------
    const decoBuilding = (x, z, w, d, h, rot, style, color, accent) => {
      const r = Math.hypot(w, d) * 0.56;
      if (!ctx.clearOfTrack(x, z, r, 4)) return;
      reserveRect(x, z, w + 1.8, d + 1.8, rot, 9.0);
      const b = kit.building({ x, z, w, d, h, rot, style, color, roof: 'flat', roofColor: '#ece7dc' });
      if (!b) return;
      const { pt } = localFrame(x, b.y, z, rot);
      const ac = accent || '#5ec4c8';

      const c1H = Math.min(5.5, h * 0.13);
      const c2H = Math.min(4.2, h * 0.09);
      kit.box({ x, z, y: b.top, w: w + 0.8, d: d + 0.8, h: 0.65, rot, color: '#faf8f2', reserve: false });
      kit.box({ x, z, y: b.top + 0.65, w: w * 0.74, d: d * 0.74, h: c1H, rot, color: '#f8f5ee', reserve: false });
      kit.box({ x, z, y: b.top + 0.65 + c1H, w: w * 0.42, d: d * 0.46, h: c2H, rot, color: ac, mat: mMetal, reserve: false });
      if (!isLow) {
        for (const szf of [-1, 1]) {
          const [fx, , fz] = pt(0, 0, szf * (d / 2 + 0.42));
          kit.box({ x: fx, z: fz, y: b.y + 3.5, w: Math.min(3.4, w * 0.14), d: 0.85, h: h - 3.5 + c1H + c2H * 0.7, rot, color: '#faf8f2', reserve: false });
          const [ax, , az] = pt(0, 0, szf * (d / 2 + 0.86));
          kit.box({ x: ax, z: az, y: b.y + 5.5, w: Math.min(1.1, w * 0.05), d: 0.24, h: h - 6.0 + c1H, rot, color: ac, mat: ctx.isNight ? 'emis' : mMetal, reserve: false });
        }
        if (h >= 18) {
          const bands = h > 44 ? [0.25, 0.52, 0.78] : h > 28 ? [0.38, 0.72] : [0.55];
          for (const f of bands) {
            kit.box({ x, z, y: b.y + h * f, w: w + 1.8, d: d + 1.8, h: 0.62, rot, color: '#faf8f2', reserve: false });
          }
        }
        if (w * d >= 600) {
          roofPlant(kit, { x, y: b.top + 0.65, z, w: w * 0.68, d: d * 0.68, rot, parapet: false, plantColor: '#c8ccd0', lit: 0.4 });
        }
      }
    };

    // Western Art Deco plaza backdrop framing P05 behind the outer dry-marina quay
    decoBuilding(-765, -75, 36, 22, 48, 0.64, 'hotel', '#f8f4ec', '#5ec8cc');
    decoBuilding(-810, -20, 28, 20, 34, 0.64, 'stucco', '#a4e0cf', '#f7b6c4');
    decoBuilding(-720, -130, 30, 20, 38, 0.64, 'stucco', '#f7beca', '#64c6cc');
    decoBuilding(-845, -105, 34, 24, 66, 0.64, 'glass', '#74c4d4', '#f8f4ec');
    decoBuilding(-795, -165, 28, 22, 54, 0.64, 'hotel', '#e4f2f4', '#f6c896');
    decoBuilding(-705, -88, 22, 16, 17, 0.64, 'stucco', '#f8e6a4', '#5ec4c8');
    decoBuilding(-748, -28, 22, 16, 15, 0.64, 'stucco', '#f7f3eb', '#f5a6b8');

    // North Art Deco Boulevard & Biscayne Glass Resort Row beyond Snake Creek Canal
    const northDeco = [
      [115, -405, 28, 18, 24, 0, 'stucco', '#a6e2d0', '#f7b8c4'],
      [55, -408, 32, 20, 38, 0, 'hotel', '#f7f4ee', '#5cc4c8'],
      [-15, -415, 30, 22, 56, 0, 'glass', '#72c2d4', '#f8f4ec'],
      [-85, -408, 28, 18, 28, 0, 'stucco', '#f7bcc8', '#f8e6a2'],
      [-160, -415, 34, 22, 46, 0, 'hotel', '#e0f0f2', '#f6c496'],
      [-235, -422, 32, 22, 68, 0, 'glass', '#5eb6c0', '#f7f4ee'],
      [-655, -325, 34, 24, 74, 0.12, 'hotel', '#f7f4ee', '#56c6cc'],
      [-695, -265, 32, 22, 58, 0.12, 'stucco', '#f7b8c6', '#60c8cc'],
      [-615, -385, 34, 24, 88, 0.12, 'glass', '#66c2d4', '#f8e6a2'],
      [-545, -395, 30, 22, 62, 0.12, 'stucco', '#a2e2d0', '#f7b8c4'],
    ];
    for (const [x, z, w, d, h, rot, style, color, accent] of northDeco) {
      decoBuilding(x, z, w, d, h, rot, style, color, accent);
    }

    // Palm promenade accents framing the Art Deco plazas (safely clear of dry marina & canal)
    if (ctx.clearOfTrack(-698, -58, 12, 3)) {
      kit.treeLine({ from: [-725, -42], to: [-680, -112], spacing: 12, kind: 'palm', scale: 1.05 });
    }
    if (ctx.clearOfTrack(30, -372, 12, 3)) {
      kit.treeLine({ from: [140, -372], to: [-175, -378], spacing: 15, kind: 'palm', scale: 1.05 });
    }
  },
};
