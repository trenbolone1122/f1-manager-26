// Red Bull Ring (Spielberg): sculpted cantilevered aerodynamic Wing paddock pavilion,
// monumental faceted stainless-steel Bull on a tiered alpine stone amphitheatre plinth,
// Styrian timber-and-slate hillside chalets, and contemporary Alpine Race Control tower.
import * as THREE from 'three';
import { controlTower, roofPlant, localFrame, matOf } from '../landmark-kit.js';

function safePlace(ctx, x, z, r) {
  return ctx.clearOfTrack(x, z, r, 4);
}

// Build a non-indexed faceted lofted sculpture geometry from elliptical cross-sections
// Each section: { x, y, z, rx, ry, tilt? } in local bull space (+z forward, +y up).
// Non-indexed faces + computeVertexNormals() produce razor-sharp sculptural metallic facets.
function buildFacetedLoft(sections, sides = 8, closeFront = true, closeBack = true) {
  const rings = sections.map((s) => {
    const pts = [];
    const tilt = s.tilt || 0;
    const ct = Math.cos(tilt), st = Math.sin(tilt);
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      const lx = Math.cos(a) * s.rx;
      const ly = Math.sin(a) * s.ry;
      // Rotate cross-section slightly in YZ plane for natural spine curvature
      const wy = ly * ct;
      const wz = -ly * st;
      pts.push([s.x + lx, s.y + wy, s.z + wz]);
    }
    return pts;
  });

  const pos = [];
  const pushTri = (a, b, c) => {
    pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  };

  for (let r = 0; r < rings.length - 1; r++) {
    const r0 = rings[r], r1 = rings[r + 1];
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      pushTri(r0[i], r0[j], r1[j]);
      pushTri(r0[i], r1[j], r1[i]);
    }
  }
  if (closeBack && rings.length > 0) {
    const s = sections[0], r0 = rings[0];
    const ctr = [s.x, s.y, s.z];
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      pushTri(ctr, r0[j], r0[i]);
    }
  }
  if (closeFront && rings.length > 0) {
    const s = sections[sections.length - 1], rN = rings[rings.length - 1];
    const ctr = [s.x, s.y, s.z];
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      pushTri(ctr, rN[i], rN[j]);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  return geo;
}

// Sculptural faceted stainless-steel Bull Monument standing on a tiered Styrian limestone amphitheatre plinth
function buildSteelBullMonument(kit, x, z, rot) {
  const isLow = kit.quality === 'low';
  const hi = kit.quality === 'high';
  const mMetal = matOf(kit, 'metal');
  const mGlass = matOf(kit, 'glass');
  const sn = Math.sin(rot), cs = Math.cos(rot);
  const gr = kit.groundRange(x, z, 52, 52, rot);
  const baseY = gr.lo;
  const plinthRise = isLow ? 4.6 : 15.2;

  // Reserve a generous tree-free alpine meadow amphitheatre so the monument reads cleanly across the entire valley
  kit.reserve({ x, z, r: isLow ? 28 : 58 });

  // 1. Stepped Circular Alpine Stone Amphitheatre Plinth
  if (isLow) {
    kit.cylinder({ x, y: baseY, z, r: 17.5, rTop: 16.5, h: 2.2, color: '#b8b4ac', sides: 10, reserve: false });
    kit.cylinder({ x, y: baseY + 2.2, z, r: 12.6, rTop: 11.8, h: 2.4, color: '#8f8d88', sides: 10, reserve: false });
  } else {
    const cylSides = hi ? 28 : 20;
    // Lower battered granite retaining drum anchored deeply into hillside
    kit.cylinder({ x, y: baseY - 2.5, z, r: 35.0, rTop: 32.8, h: 7.4, color: '#6e6d68', sides: cylSides, reserve: false });
    // Tier 1 wide Styrian limestone promenade ring + contrasting dark basalt coping band
    kit.cylinder({ x, y: baseY + 4.9, z, r: 31.4, rTop: 30.6, h: 2.8, color: '#c8c2b6', sides: cylSides, reserve: false });
    kit.cylinder({ x, y: baseY + 7.7, z, r: 31.0, rTop: 31.0, h: 0.45, color: '#464b52', mat: mMetal, sides: cylSides, reserve: false });
    // Tier 2 elevated stone rotunda drum
    kit.cylinder({ x, y: baseY + 7.7, z, r: 26.2, rTop: 25.0, h: 4.6, color: '#ada89d', sides: cylSides, reserve: false });
    // Tier 3 central ceremonial podium + bold Spielberg crimson collar ring
    kit.cylinder({ x, y: baseY + 12.3, z, r: 22.8, rTop: 22.2, h: 2.2, color: '#5c616a', mat: mMetal, sides: cylSides, reserve: false });
    kit.cylinder({ x, y: baseY + 13.0, z, r: 23.05, rTop: 23.05, h: 0.92, color: '#c82a20', mat: mMetal, sides: cylSides, reserve: false });
    // Circular dark basalt plinth cap cleanly supporting all four hooves
    kit.cylinder({ x, y: baseY + 14.5, z, r: 22.2, rTop: 22.0, h: 0.72, color: '#474c54', mat: mMetal, sides: cylSides, reserve: false });

    // Radial ceremonial limestone stair flights + perimeter viewing terrace balusters
    const stairAngles = [rot, rot + Math.PI, rot + Math.PI * 0.5, rot - Math.PI * 0.5];
    for (let si = 0; si < (hi ? 4 : 2); si++) {
      const sa = stairAngles[si];
      const sc = Math.cos(sa), ss = Math.sin(sa);
      for (let st = 0; st < 6; st++) {
        const rr = 29.8 - st * 1.32;
        const sy = baseY + 4.9 + st * 1.3;
        kit.box({
          x: x + ss * rr, y: sy, z: z + sc * rr,
          w: 6.8, d: 1.5, h: 1.35, rot: sa,
          color: st % 2 === 0 ? '#cbc5b8' : '#bab4a8', reserve: false,
        });
      }
    }
    // Perimeter viewing gallery glass balustrade & slim steel posts around Tier 1 terrace
    const nPosts = hi ? 24 : 16;
    for (let i = 0; i < nPosts; i++) {
      const a = (i / nPosts) * Math.PI * 2;
      const aNext = ((i + 1) / nPosts) * Math.PI * 2;
      const rBal = 29.9;
      const p0 = [x + Math.cos(a) * rBal, baseY + 8.15, z + Math.sin(a) * rBal];
      const p1 = [x + Math.cos(aNext) * rBal, baseY + 8.15, z + Math.sin(aNext) * rBal];
      kit.beam({ from: p0, to: [p0[0], p0[1] + 1.25, p0[2]], thick: 0.18, color: '#454c56', mat: mMetal, near: true });
      kit.beam({ from: [p0[0], p0[1] + 1.2, p0[2]], to: [p1[0], p1[1] + 1.2, p1[2]], thick: 0.16, color: '#c2cbd4', mat: mMetal, near: true });
      if (hi && i % 2 === 0) {
        // Glass railing panel chord
        const mx = (p0[0] + p1[0]) * 0.5, mz = (p0[2] + p1[2]) * 0.5;
        const chord = Math.hypot(p1[0] - p0[0], p1[2] - p0[2]);
        const segRot = Math.atan2(p1[0] - p0[0], p1[2] - p0[2]);
        kit.box({ x: mx, y: baseY + 8.22, z: mz, w: 0.14, d: chord * 0.92, h: 1.05, rot: segRot, color: '#7ca4bd', mat: mGlass, near: true, reserve: false });
      }
    }
  }

  const py = baseY + plinthRise;
  const toP = (lx, ly, lz) => [x + lx * cs + lz * sn, py + ly, z - lx * sn + lz * cs];
  const steel = '#8a95a4';
  const brightSteel = '#e6edf6';
  const darkSteel = '#464f5c';
  const accent = '#c82a20';

  // 2. Sculpted Monumental Charging Bull (original procedural faceted geometry on med/high, lean beams on low)
  if (isLow) {
    kit.beam({ from: toP(0, 7.6, -8.4), to: toP(0, 10.8, 2.2), thick: 5.4, width: 5.0, color: steel, mat: mMetal, caps: true });
    kit.beam({ from: toP(0, 10.0, 0.8), to: toP(0, 13.0, 6.2), thick: 7.0, width: 6.0, color: steel, mat: mMetal, caps: true });
    kit.beam({ from: toP(0, 12.2, 5.2), to: toP(0, 9.6, 11.2), thick: 4.4, width: 4.0, color: steel, mat: mMetal, caps: true });
    kit.beam({ from: toP(0, 9.6, 10.8), to: toP(0, 7.4, 14.8), thick: 3.0, width: 2.8, color: darkSteel, mat: mMetal, caps: true });
    for (const sx of [-1, 1]) {
      kit.beam({ from: toP(sx * 1.6, 10.4, 11.0), to: toP(sx * 6.8, 16.5, 16.0), thick: 0.9, color: brightSteel, mat: mMetal, caps: true });
    }
    const lowLegs = [
      [toP(-2.5, 9.6, 4.8), toP(-2.7, -0.4, 5.8)],
      [toP(2.5, 9.6, 4.8), toP(3.0, -0.4, 1.6)],
      [toP(-2.3, 7.8, -6.8), toP(-2.5, -0.4, -10.8)],
      [toP(2.3, 7.8, -6.8), toP(2.6, -0.4, -6.4)],
    ];
    for (const [top, foot] of lowLegs) {
      kit.beam({ from: top, to: foot, thick: 1.6, color: darkSteel, mat: mMetal, caps: true });
    }
    return;
  }

  // Heroic 2.25x monumental scale faceted burnished titanium-steel torso, shoulder crest, neck, and angular head
  // Centered longitudinally (+1.8 local Z shift) so all four hooves sit solidly inside the circular basalt plinth cap
  const S = 2.25;
  const zC = 1.8;
  const torsoSections = [
    { x: 0, y: 7.8 * S,  z: (-10.2 + zC) * S, rx: 1.6 * S, ry: 1.8 * S, tilt: -0.20 },
    { x: 0, y: 8.8 * S,  z: (-7.8 + zC) * S,  rx: 2.8 * S, ry: 3.0 * S, tilt: -0.10 },
    { x: 0, y: 9.5 * S,  z: (-4.2 + zC) * S,  rx: 3.0 * S, ry: 3.2 * S, tilt: 0.05 },
    { x: 0, y: 10.7 * S, z: (-0.4 + zC) * S,  rx: 3.6 * S, ry: 3.9 * S, tilt: 0.14 },
    { x: 0, y: 12.4 * S, z: (3.2 + zC) * S,   rx: 4.4 * S, ry: 4.7 * S, tilt: 0.18 }, // massive muscular shoulder hump
    { x: 0, y: 12.8 * S, z: (6.2 + zC) * S,   rx: 3.8 * S, ry: 4.2 * S, tilt: -0.10 },
    { x: 0, y: 11.3 * S, z: (9.2 + zC) * S,   rx: 2.9 * S, ry: 3.2 * S, tilt: -0.32 }, // lowered charging neck
    { x: 0, y: 9.6 * S,  z: (11.8 + zC) * S,  rx: 2.4 * S, ry: 2.5 * S, tilt: -0.45 }, // broad brow
    { x: 0, y: 8.2 * S,  z: (14.2 + zC) * S,  rx: 1.65 * S, ry: 1.65 * S, tilt: -0.48 }, // chiseled muzzle
    { x: 0, y: 7.2 * S,  z: (15.8 + zC) * S,  rx: 0.95 * S, ry: 0.90 * S, tilt: -0.48 },
  ];
  const bodyGeo = buildFacetedLoft(torsoSections, hi ? 10 : 8, true, true);
  kit.mesh({ geometry: bodyGeo, x, y: py, z, rot, color: steel, mat: mMetal });

  // Sculpted dark-graphite muscular chest keel / brisket under-ridge
  const chestSections = [
    { x: 0, y: 6.7 * S, z: (1.0 + zC) * S, rx: 1.8 * S, ry: 1.3 * S },
    { x: 0, y: 7.3 * S, z: (5.4 + zC) * S, rx: 2.4 * S, ry: 1.7 * S },
    { x: 0, y: 8.1 * S, z: (8.8 + zC) * S, rx: 1.5 * S, ry: 1.1 * S },
  ];
  kit.mesh({ geometry: buildFacetedLoft(chestSections, 6, true, true), x, y: py, z, rot, color: darkSteel, mat: mMetal });

  // Sculptural sweeping crimson dorsal rib-fins arching dramatically across the shoulder hump
  const ribZ = [-5.0, -2.2, 0.8, 3.6, 6.2];
  for (let ri = 0; ri < ribZ.length; ri++) {
    const dz = (ribZ[ri] + zC) * S;
    const hBase = (10.3 + ri * 0.74) * S;
    const wSpread = (2.9 + (ri === 3 ? 1.5 : ri === 2 ? 1.2 : 0.65)) * S;
    const crestY = hBase + (ri === 3 ? 3.5 : 2.5) * S;
    for (const sx of [-1, 1]) {
      kit.beam({
        from: toP(sx * wSpread, hBase - 1.9 * S, dz),
        to: toP(sx * (wSpread * 0.55), crestY - 0.5 * S, dz + 0.5 * S),
        thick: 0.92, color: accent, mat: mMetal, caps: true,
      });
      kit.beam({
        from: toP(sx * (wSpread * 0.55), crestY - 0.5 * S, dz + 0.5 * S),
        to: toP(0, crestY + 0.8 * S, dz + 1.0 * S),
        thick: 0.84, color: accent, mat: mMetal, caps: true,
      });
    }
  }
  // Bold crimson dorsal crest spine uniting the arched ribs into a single high-contrast silhouette ridge
  kit.beam({
    from: toP(0, 12.2 * S, (-4.2 + zC) * S),
    to: toP(0, 16.5 * S, (4.4 + zC) * S),
    thick: 1.15, width: 1.0, color: accent, mat: mMetal, caps: true,
  });

  // Sweeping twin faceted stainless-steel horns curving wide, forward, and triumphantly upward
  for (const sx of [-1, 1]) {
    const hornPts = [
      toP(sx * 1.6 * S, 10.2 * S, (11.4 + zC) * S),
      toP(sx * 4.5 * S, 11.5 * S, (13.1 + zC) * S),
      toP(sx * 7.0 * S, 14.3 * S, (15.4 + zC) * S),
      toP(sx * 8.4 * S, 18.2 * S, (17.4 + zC) * S),
      toP(sx * 8.8 * S, 21.4 * S, (18.2 + zC) * S),
    ];
    const th = [1.75, 1.40, 1.05, 0.65];
    for (let k = 0; k < th.length; k++) {
      kit.beam({ from: hornPts[k], to: hornPts[k + 1], thick: th[k], color: k >= 1 ? brightSteel : steel, mat: mMetal, caps: true });
    }
    // Sculpted angular ear blades
    kit.beam({ from: toP(sx * 1.9 * S, 9.8 * S, (10.6 + zC) * S), to: toP(sx * 3.9 * S, 9.2 * S, (9.6 + zC) * S), thick: 0.88, color: darkSteel, mat: mMetal, caps: true });
  }

  // Four powerful striding faceted steel legs with upper thigh, knee joint, lower cannon & sculpted hooves
  const legSpecs = [
    // Front left (charging forward)
    [[-2.7, 10.6, 4.8], [-3.4, 6.2, 7.6], [-3.1, 2.4, 8.2], [-2.9, -0.3, 6.8]],
    // Front right (planted powerfully back)
    [[2.7, 10.6, 4.4], [3.5, 6.0, 2.4], [3.2, 2.2, 1.0], [3.0, -0.3, 1.8]],
    // Rear left (driving thrust)
    [[-2.4, 8.6, -7.2], [-3.1, 5.2, -10.2], [-2.7, 2.2, -11.4], [-2.5, -0.3, -10.6]],
    // Rear right (striding forward)
    [[2.4, 8.6, -6.8], [3.0, 5.0, -4.8], [2.7, 2.1, -6.2], [2.6, -0.3, -5.6]],
  ];
  for (const pts of legSpecs) {
    const wPts = pts.map(([lx, ly, lz]) => toP(lx * S, ly * S, (lz + zC) * S));
    kit.beam({ from: wPts[0], to: wPts[1], thick: 3.1, width: 2.7, color: darkSteel, mat: mMetal, caps: true });
    kit.beam({ from: wPts[1], to: wPts[2], thick: 2.2, width: 2.0, color: steel, mat: mMetal, caps: true });
    kit.beam({ from: wPts[2], to: wPts[3], thick: 1.8, width: 1.65, color: darkSteel, mat: mMetal, caps: true });
    // Hoof pedestal block
    const hf = wPts[3];
    kit.box({ x: hf[0], y: py - 0.1, z: hf[2], w: 3.0, d: 3.4, h: 1.1, rot, color: '#333840', mat: mMetal, reserve: false });
  }

  // Dynamic S-curved whipped stainless-steel tail with crimson crest tuft
  const tailPts = [
    toP(0, 8.8 * S, (-9.8 + zC) * S),
    toP(0.6 * S, 12.6 * S, (-12.8 + zC) * S),
    toP(1.5 * S, 15.2 * S, (-15.2 + zC) * S),
    toP(2.1 * S, 12.8 * S, (-17.6 + zC) * S),
  ];
  kit.beam({ from: tailPts[0], to: tailPts[1], thick: 1.15, color: darkSteel, mat: mMetal, caps: true });
  kit.beam({ from: tailPts[1], to: tailPts[2], thick: 0.92, color: steel, mat: mMetal, caps: true });
  kit.beam({ from: tailPts[2], to: tailPts[3], thick: 1.25, color: accent, mat: mMetal, caps: true });
}

// Spielberg Cantilevered Aerodynamic Wing Welcome & Paddock Pavilion
function buildSpielbergWingPavilion(kit, wingC, pitSide) {
  const isLow = kit.quality === 'low';
  const hi = kit.quality === 'high';
  const mMetal = matOf(kit, 'metal');
  const mGlass = matOf(kit, 'glass');
  const trackDir = pitSide === 'R' ? 1 : -1;
  const x = wingC.x, z = wingC.z, rot = wingC.h;

  // Main two-storey glazed paddock hall
  const hallW = 19, hallD = 96, hallH = 15.2;
  const base = kit.building({
    x, z, w: hallW, d: hallD, h: hallH, rot,
    style: 'glass', color: '#709ab8', roof: 'none', reserve: true,
  });
  const baseY = base.y;
  const { pt } = localFrame(x, baseY, z, rot);
  const toTop = (lx, ly, lz) => pt(lx, hallH + ly, lz);

  // Sweeping double-curved aerodynamic Wing Canopy rising heroically above the pit roof
  const segs = kit.q(10, 16, 22);
  const wingLen = 116;
  const edgeFront = [], edgeMid = [], edgeBack = [];
  for (let i = 0; i <= segs; i++) {
    const u = i / segs;
    const lz = (u - 0.5) * wingLen;
    // Signature sweeping asymmetrical gull-wing arch curving higher toward the track
    const arch = Math.sin(u * Math.PI);
    const wave = Math.sin(u * Math.PI * 2) * 0.65;
    const yFront = 3.2 + arch * 9.8 + wave;
    const yMid = 2.6 + arch * 7.8 + wave * 0.5;
    const yBack = 1.4 + arch * 4.4;
    edgeFront.push(toTop(trackDir * 18.2, yFront, lz));
    edgeMid.push(toTop(trackDir * 1.5, yMid, lz));
    edgeBack.push(toTop(-trackDir * 15.0, yBack, lz));
  }
  // Upper sculpted brushed-titanium skin + warm Austrian larch slatted timber soffit underside
  kit.ribbon({ a: edgeFront, b: edgeMid, color: '#e4e9ef', under: '#c6965c', mat: mMetal });
  kit.ribbon({ a: edgeMid, b: edgeBack, color: '#d8dfe7', under: '#b6864e', mat: mMetal });

  // Bold crimson aerodynamic leading-edge spar & graphite trailing fascia
  for (let i = 0; i < segs; i++) {
    kit.beam({ from: edgeFront[i], to: edgeFront[i + 1], thick: 0.62, width: 0.48, color: '#c4322b', mat: mMetal });
    if (!isLow) {
      kit.beam({ from: edgeBack[i], to: edgeBack[i + 1], thick: 0.42, color: '#39404a', mat: mMetal });
      kit.beam({ from: edgeMid[i], to: edgeMid[i + 1], thick: 0.34, color: '#aeb7c2', mat: mMetal });
    }
  }

  // Tapered steel wing struts supporting the sweeping cantilever
  const strutStep = isLow ? 3 : 2;
  for (let i = 1; i < segs; i += strutStep) {
    const u = i / segs;
    const lz = (u - 0.5) * wingLen;
    const arch = Math.sin(u * Math.PI);
    const wave = Math.sin(u * Math.PI * 2) * 0.65;
    const yFront = 3.0 + arch * 9.6 + wave;
    const topP = toTop(trackDir * 15.4, yFront - 0.4, lz);
    const botP = toTop(trackDir * 9.4, -3.6, lz);
    kit.beam({ from: botP, to: topP, thick: 0.46, color: '#39404a', mat: mMetal });
    if (!isLow) {
      // V-brace companion strut + exposed underside chordwise wing rib!
      const botP2 = toTop(trackDir * 6.5, -0.4, lz);
      kit.beam({ from: botP2, to: topP, thick: 0.30, color: '#586270', mat: mMetal });
      const drop = (p, dy) => [p[0], p[1] - dy, p[2]];
      kit.beam({ from: drop(edgeFront[i], 0.3), to: drop(edgeMid[i], 0.3), thick: 0.28, color: '#4c5562', mat: mMetal });
      kit.beam({ from: drop(edgeMid[i], 0.3), to: drop(edgeBack[i], 0.3), thick: 0.24, color: '#4c5562', mat: mMetal });
    }
  }

  if (isLow) return;

  // Articulated granite street plinth, cantilevered VIP viewing balconies, glass balustrades & vertical mullions
  kit.box({ x, y: baseY - 1.5, z, w: hallW + 5.2, d: hallD + 4.4, h: 3.2, rot, color: '#8a8984', topColor: '#bab6ac', reserve: false });
  // Continuous cantilevered track-side VIP balcony decks at Level 2 (y=7.2) and Level 3 (y=13.4)
  for (const dy of [7.2, 13.4]) {
    const [bx, by, bz] = pt(trackDir * (hallW * 0.5 + 2.4), dy, 0);
    kit.box({ x: bx, y: by, z: bz, w: 5.2, d: hallD + 1.8, h: 0.48, rot, color: '#e6eaee', mat: mMetal, bottom: true, reserve: false });
    // Warm larch balcony soffit
    kit.box({ x: bx, y: by - 0.16, z: bz, w: 4.8, d: hallD + 1.2, h: 0.16, rot, color: '#b88850', bottom: true, reserve: false });
    // Glass balustrade & top rail along balcony edge
    const [gx, gy, gz] = pt(trackDir * (hallW * 0.5 + 4.75), dy + 0.48, 0);
    kit.box({ x: gx, y: gy, z: gz, w: 0.12, d: hallD + 1.2, h: 1.05, rot, color: '#7ea8c2', mat: mGlass, near: true, reserve: false });
    kit.box({ x: gx, y: gy + 1.04, z: gz, w: 0.16, d: hallD + 1.4, h: 0.10, rot, color: '#39404a', mat: mMetal, near: true, reserve: false });
  }
  // Vertical dark-aluminum curtain-wall mullions on both long facades (near tier)
  const nMul = hi ? 16 : 10;
  for (let i = 0; i <= nMul; i++) {
    const lz = (i / nMul - 0.5) * (hallD - 2);
    for (const sgn of [-1, 1]) {
      const [mx, my, mz] = pt(sgn * (hallW * 0.5 + 0.12), 1.6, lz);
      kit.box({ x: mx, y: my, z: mz, w: 0.24, d: 0.22, h: hallH - 1.8, rot, color: '#363d47', mat: mMetal, near: true, reserve: false });
    }
  }
  // Rooftop mechanical service plant tucked cleanly under the wing spine
  roofPlant(kit, { x, y: base.top, z, w: hallW * 0.72, d: hallD * 0.72, rot, plantColor: '#8d939b', accentColor: '#c4322b' });
}

// Authentic Styrian Alpine Hillside Chalet: stone retaining plinth, lime-plaster & larch timber storeys,
// cantilevered timber balconies with knee braces, steep overhanging slate gable roof with exposed rafters & dormers.
function buildStyrianChalet(kit, ctx, { x, z, w, d, h, rot, col = '#f0eadc', roofColor = '#3c434d', twoBalconies = true }) {
  const isLow = kit.quality === 'low';
  const hi = kit.quality === 'high';
  const mMetal = matOf(kit, 'metal');
  const mGlass = matOf(kit, 'glass');

  const gr = kit.groundRange(x, z, w + 4, d + 4, rot);
  const baseY = gr.lo;
  const plinthH = Math.max(2.2, (gr.hi - gr.lo) + 1.2);

  // Reserve footprint
  kit.reserve({ x, z, r: Math.hypot(w, d) * 0.55 + 2.5 });

  if (isLow) {
    const b = kit.building({ x, z, y: baseY, w, d, h, rot, style: 'stucco', color: col, roof: 'none', reserve: false });
    kit.box({ x, y: b.top - 2.4, z, w: b.w + 0.4, d: b.d + 0.4, h: 2.4, rot, color: '#9c7248', reserve: false });
    kit.roof({ x, y: b.top, z, w: b.w + 2.8, d: b.d + 2.8, rot, kind: 'gable', rise: 4.5, color: roofColor });
    return;
  }

  const { pt } = localFrame(x, baseY, z, rot);

  // 1. Battered quarry-stone alpine retaining foundation plinth (absorbs hillside slope naturally)
  kit.box({ x, y: baseY - 1.5, z, w: w + 2.2, d: d + 2.2, h: plinthH + 1.5, rot, color: '#7e7c76', topColor: '#96938c', reserve: false });

  // 2. Main lime-plaster body + warm weathered Austrian larch upper timber chalet storey
  const bodyH = Math.max(7.2, h - 1.6);
  const b = kit.building({ x, z, y: baseY + plinthH - 0.2, w, d, h: bodyH, rot, style: 'stucco', color: col, roof: 'none', reserve: false });
  const timberH = Math.min(3.6, bodyH * 0.36);
  kit.box({ x, y: b.top - timberH, z, w: b.w + 0.55, d: b.d + 0.55, h: timberH, rot, color: '#a37547', reserve: false });

  // Vertical dark-timber corner pilasters framing the plaster facade
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const [px, py, pz] = pt(sx * (b.w * 0.5 + 0.14), plinthH, sz * (b.d * 0.5 + 0.14));
      kit.box({ x: px, y: py, z: pz, w: 0.46, d: 0.46, h: bodyH, rot, color: '#694a2d', near: true, reserve: false });
    }
  }

  // 3. Cantilevered wrap-around carved larch timber balconies + diagonal timber knee braces
  const balLevels = twoBalconies ? [plinthH + bodyH * 0.44, plinthH + bodyH - timberH - 0.15] : [plinthH + bodyH - timberH - 0.15];
  for (const byOff of balLevels) {
    // Projecting timber floor deck + slatted timber guardrail
    kit.box({ x, y: baseY + byOff, z, w: b.w + 3.0, d: b.d + 3.0, h: 0.34, rot, color: '#8f6338', bottom: true, reserve: false });
    // Continuous front & back slatted balustrade panels
    for (const sz of [-1, 1]) {
      const [gx, gy, gz] = pt(0, byOff + 0.34, sz * (b.d * 0.5 + 1.38));
      kit.box({ x: gx, y: gy, z: gz, w: b.w + 2.9, d: 0.14, h: 0.96, rot, color: '#7a522e', near: true, reserve: false });
      // Crisp white/cream fascia trim bar along rail top
      kit.box({ x: gx, y: gy + 0.95, z: gz, w: b.w + 3.0, d: 0.22, h: 0.12, rot, color: '#b58656', near: true, reserve: false });
    }
    for (const sx of [-1, 1]) {
      const [gx, gy, gz] = pt(sx * (b.w * 0.5 + 1.38), byOff + 0.34, 0);
      kit.box({ x: gx, y: gy, z: gz, w: 0.14, d: b.d + 2.8, h: 0.96, rot, color: '#7a522e', near: true, reserve: false });
    }
    // Diagonal timber knee braces under the overhanging balconies
    if (hi) {
      const nBr = Math.max(3, Math.round(b.d / 5.5));
      for (let i = 0; i <= nBr; i++) {
        const lz = (i / nBr - 0.5) * (b.d - 1.6);
        for (const sx of [-1, 1]) {
          kit.beam({
            from: pt(sx * b.w * 0.5, byOff - 1.35, lz),
            to: pt(sx * (b.w * 0.5 + 1.35), byOff + 0.05, lz),
            thick: 0.20, color: '#6b492b', near: true,
          });
        }
      }
    }
  }

  // Panoramic glazed alpine veranda windows on the lower storey
  for (const sx of [-1, 1]) {
    const [wx, wy, wz] = pt(sx * (b.w * 0.5 + 0.10), plinthH + 0.6, 0);
    kit.box({ x: wx, y: wy, z: wz, w: 0.14, d: b.d * 0.68, h: 2.7, rot, color: '#58829e', mat: mGlass, lit: 0.55, near: true, reserve: false });
  }

  // 4. Steep overhanging dark-slate Austrian gable roof + projecting timber ridge purlins + pitched dormers + chimney
  const rise = Math.max(4.4, b.w * 0.30);
  kit.roof({ x, y: b.top, z, w: b.w + 3.8, d: b.d + 3.8, rot, kind: 'gable', rise, color: roofColor });
  // Projecting larch gable ridge beam & eave purlins
  for (const [ox, oy] of [[0, rise - 0.35], [-b.w * 0.34, rise * 0.42], [b.w * 0.34, rise * 0.42]]) {
    kit.beam({
      from: pt(ox, b.top - baseY + oy, -(b.d * 0.5 + 2.3)),
      to: pt(ox, b.top - baseY + oy, b.d * 0.5 + 2.3),
      thick: 0.34, color: '#724d2c', near: true,
    });
  }
  // Pitched alpine roof dormers on both long slopes
  const nDorm = Math.max(2, Math.round(b.d / 9.5));
  for (let i = 0; i < nDorm; i++) {
    const lz = (nDorm === 1 ? 0 : (i / (nDorm - 1) - 0.5) * (b.d * 0.62));
    for (const sx of [-1, 1]) {
      const [dx, dy, dz] = pt(sx * (b.w * 0.28), b.top - baseY + rise * 0.34, lz);
      kit.box({ x: dx, y: dy, z: dz, w: 2.6, d: 2.4, h: 1.9, rot, color: '#ede6d8', reserve: false });
      kit.box({ x: dx + sx * Math.cos(rot) * 1.32, y: dy + 0.35, z: dz - sx * Math.sin(rot) * 1.32, w: 0.16, d: 1.4, h: 1.15, rot, color: '#4d7692', mat: mGlass, lit: 0.6, near: true, reserve: false });
      kit.roof({ x: dx, y: dy + 1.9, z: dz, w: 3.1, d: 2.9, rot: rot + Math.PI / 2, kind: 'gable', rise: 1.0, color: roofColor });
    }
  }
  // Stone hearth chimney stack with copper cap
  const [cx, cy, cz] = pt(b.w * 0.16, b.top - baseY + rise * 0.55, -b.d * 0.26);
  kit.box({ x: cx, y: cy, z: cz, w: 1.3, d: 1.3, h: 3.1, rot, color: '#7d7a74', reserve: false });
  kit.box({ x: cx, y: cy + 3.1, z: cz, w: 1.6, d: 1.6, h: 0.24, rot, color: '#39404a', mat: mMetal, reserve: false });
}

export default {
  id: 'red-bull-ring',
  config() {
    return {};
  },
  build(ctx) {
    const { kit, path } = ctx;
    const isLow = kit.quality === 'low';
    if (!isLow) kit.setChunk(2400, 800);
    const pitSide = path.pit.sign > 0 ? 'L' : 'R';
    const p0 = ctx.behindWall(0, pitSide, 42);
    const h0 = p0.h;

    // 1. Paddock tarmac plaza behind pit building
    const padC = ctx.behindWall(10, pitSide, 44);
    if (safePlace(ctx, padC.x, padC.z, 20)) {
      kit.decal({ x: padC.x, z: padC.z, w: 50, d: 240, rot: h0, color: '#46494f' });
    }

    // 2. Signature Spielberg Cantilevered Aerodynamic Wing Paddock & Welcome Pavilion
    const wingC = ctx.behindWall(32, pitSide, 38);
    if (safePlace(ctx, wingC.x, wingC.z, 28)) {
      buildSpielbergWingPavilion(kit, wingC, pitSide);
    }

    // 3. Contemporary Alpine Race Control & Timing Tower at pit exit (framed prominently in BOTH s=-75 & s=120!)
    const ct = ctx.behindWall(220, pitSide, 28);
    if (safePlace(ctx, ct.x, ct.z, 11)) {
      if (isLow) {
        const b = kit.building({ x: ct.x, z: ct.z, w: 11, d: 13, h: 16.5, rot: ct.h, style: 'stucco', color: '#f0ebe0', roof: 'flat', roofColor: '#414750' });
        kit.box({ x: ct.x, y: b.top + 0.4, z: ct.z, w: 13.4, d: 15.0, h: 3.8, rot: ct.h, color: '#587b96', mat: matOf(kit, 'glass'), reserve: false });
        kit.box({ x: ct.x, y: b.top + 4.2, z: ct.z, w: 15.2, d: 17.0, h: 0.75, rot: ct.h, color: '#393e46', mat: matOf(kit, 'metal'), reserve: false });
      } else {
        const res = controlTower(kit, {
          x: ct.x, z: ct.z, rot: ct.h,
          w: 11.8, d: 13.8, h: 19.5,
          style: 'stucco',
          wallColor: '#eee8dc',
          glassColor: '#4c7a98',
          roofColor: '#3a414b',
          accentColor: '#c4322b',
          mastH: 11.5,
        });
        // Warm Austrian larch timber underside frieze beneath the Race Control deck sun-visor
        kit.box({ x: ct.x, y: res.deckTop - 1.18, z: ct.z, w: 16.8, d: 18.8, h: 0.24, rot: ct.h, color: '#b4844e', bottom: true, reserve: false });
      }
    }

    // 4. Monumental Sculpted Steel Bull & Circular Stone Amphitheatre Plinth (Close-Up target [-80, 158])
    // Oriented 3/4 front-broadside (-2.25 rad) charging left-to-right across the Alpine valley for Chase 3, Close-Up & infield TV!
    if (safePlace(ctx, -80, 158, 35)) {
      buildSteelBullMonument(kit, -80, 158, -2.25);
    }
    // Keep the real Spielberg infield alpine meadow open across the valley sightline from Turn 4 (s=2250) to the Bull!
    if (!isLow) {
      for (const [vx, vz, vr] of [[104, -157, 36], [67, -94, 44], [31, -31, 34], [-12, 45, 48], [-50, 108, 48]]) {
        kit.reserve({ x: vx, z: vz, r: vr });
      }
    }

    // 5. Styrian Alpine Paddock & Turn 1 Hospitality Chalets (visible in s=-75, s=120 & Heli!)
    const paddockChalets = [
      { s: -90, off: 38, w: 15, d: 24, h: 12.5, col: '#f2ece0', side: pitSide },
      { s: -56, off: 39, w: 16, d: 26, h: 13.5, col: '#ebe3d3', side: pitSide },
      { s: 12,  off: 68, w: 16, d: 34, h: 14.0, col: '#f0eadc', side: pitSide },
      { s: 60,  off: 68, w: 15, d: 30, h: 13.2, col: '#e8e0ce', side: pitSide },
    ];
    for (const ch of paddockChalets) {
      const p = ctx.behindWall(ch.s, ch.side, ch.off);
      if (!safePlace(ctx, p.x, p.z, Math.max(ch.w, ch.d) * 0.52)) continue;
      buildStyrianChalet(kit, ctx, { x: p.x, z: p.z, w: ch.w, d: ch.d, h: ch.h, rot: p.h, col: ch.col });
    }

    // Additional Turn 1 & Upper Hillside Styrian Chalet Clusters (med/high only, zero low-tier overhead!)
    // Verified clear pockets framing Chase s=120, Chase s=2350, TV s=2350, and Close-Up hillside!
    if (!isLow) {
      const hillsideChalets = [
        // Turn 1 uphill approach right & left (visible dead ahead in Chase s=120!)
        { x: 56,   z: 317,  w: 17, d: 24, h: 12.8, rot: -1.30, col: '#f2ece0', roofColor: '#3a424c' },
        { x: 22,   z: 420,  w: 18, d: 26, h: 13.4, rot: -1.32, col: '#eae2d2', roofColor: '#424952' },
        // High hillside alpine village framing Chase s=2350 & TV s=2350 dead center!
        { x: -34,  z: -130, w: 21, d: 28, h: 14.2, rot: -1.05, col: '#f5efe3', roofColor: '#39414b' },
        { x: -57,  z: -125, w: 20, d: 26, h: 13.6, rot: -1.10, col: '#f3ede1', roofColor: '#39414b' },
        { x: -5,   z: -102, w: 17, d: 22, h: 12.8, rot: -0.95, col: '#ebe3d3', roofColor: '#414750' },
        { x: -65,  z: -66,  w: 22, d: 15, h: 12.6, rot: -0.60, col: '#efe8da', roofColor: '#3b424c' },
        { x: -94,  z: -221, w: 18, d: 24, h: 12.5, rot: -1.20, col: '#e8e0ce', roofColor: '#3d444e' },
      ];
      for (const hc of hillsideChalets) {
        if (!safePlace(ctx, hc.x, hc.z, Math.max(hc.w, hc.d) * 0.56)) continue;
        buildStyrianChalet(kit, ctx, hc);
      }
      // Open lawn clearing directly in front of the s=2350 chalet village so trees don't hide the balconies
      kit.reserve({ x: 8, z: -132, r: 28 });
    }

    // 6. Infield Alpine Hospitality Lodges framing the meadow around the Steel Bull Monument
    const meadowLodges = [
      { x: 24,   z: 166, w: 22, d: 14, h: 11.5, rot: 0.72, col: '#f2ece0' },
      { x: -116, z: 236, w: 24, d: 15, h: 12.0, rot: 0.65, col: '#eae2d2' },
    ];
    for (const ml of meadowLodges) {
      if (!safePlace(ctx, ml.x, ml.z, 18)) continue;
      buildStyrianChalet(kit, ctx, { ...ml, twoBalconies: false });
    }
  },
};
