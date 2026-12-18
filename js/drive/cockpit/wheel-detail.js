// Procedural precision F1 steering wheel hardware additions.
// Generates crisp CNC-machined motorsport detail (sculpted shift-light canopy & optical baffles,
// multi-tier PCU-8D display bezel & marshal louvers, 3D fluted rotary drums & T-wing billet spines,
// full 12-button tactile guard hardware, 3D toothed thumbwheel rollers, guarded toggle hardware,
// upper/lower carbon-titanium grip-clamping bridges, and rear Mil-Spec LEMO umbilical connector)
// directly into wheel.js's BucketMerger so visible cockpit draw calls stay at zero overhead.
//
// Wheel frame: +X = driver's left, +Y = up, -Z = towards driver (metres).
// Strictly honors all contracts:
//   - Zero movement of Grip_L/R, rubber grip surfaces, Paddle_Up/Down, Clutch_L/R
//   - Zero occlusion of Wheel_Screen (UV0 0..1) or any of the 26 Wheel_Decals quads
//   - All top brow hardware y <= 0.0898 (cleanly below SteeringPartner top deck at y = 0.0910)
//   - Button/shroud hardware strictly |x| <= 0.0882 and z >= -0.0237 (glove solidity contract)
//   - Thumbwheel rollers strictly r <= 0.0070 and windows clear of gloved thumbs

import * as THREE from 'three';

const _ID = new THREE.Matrix4();
const _M = new THREE.Matrix4();
const _Q = new THREE.Quaternion();
const _S = new THREE.Vector3(1, 1, 1);
const _P = new THREE.Vector3();

/** Guarantee clean non-interleaved unit-length normals & metric triplanar UVs on procedural hardware. */
export function prepHardwareGeo(geo) {
  if (!geo.attributes.normal) geo.computeVertexNormals();
  const pos = geo.attributes.position;
  const norm = geo.attributes.normal;
  const nArr = new Float32Array(norm.count * 3);
  const uvArr = new Float32Array(pos.count * 2);

  for (let i = 0; i < pos.count; i++) {
    let nx = norm.getX(i);
    let ny = norm.getY(i);
    let nz = norm.getZ(i);
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-6) {
      nx /= len; ny /= len; nz /= len;
    } else {
      nx = 0; ny = 0; nz = -1;
    }
    nArr[i * 3] = nx;
    nArr[i * 3 + 1] = ny;
    nArr[i * 3 + 2] = nz;

    // Metric triplanar projection (1 UV unit = 1 metre) matching tex.js carbon/metal/knurl maps
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
    if (az >= ax && az >= ay) {
      uvArr[i * 2] = x; uvArr[i * 2 + 1] = y;
    } else if (ax >= ay) {
      uvArr[i * 2] = z; uvArr[i * 2 + 1] = y;
    } else {
      uvArr[i * 2] = x; uvArr[i * 2 + 1] = z;
    }
  }
  geo.setAttribute('normal', new THREE.BufferAttribute(nArr, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
  return geo;
}

/**
 * Fix raw 0..1 normalized UVs on GLB procedural sub-parts (knurl drums, extruded/boxed metal & matte carbon)
 * so tex.js metric material maps (repeat = 1/size) resolve crisply instead of aliasing past Nyquist.
 */
export function normalizeMetricUVs(geo, roleKey) {
  if (roleKey === 'decal' || roleKey === 'screen' || roleKey === 'glass'
      || roleKey === 'led_merged' || roleKey === 'rubber' || roleKey === 'carbon') {
    return geo;
  }
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  if (!pos || !uv || pos.count === 0) return geo;

  // Compute physical span vs UV span
  let px0 = Infinity, px1 = -Infinity, py0 = Infinity, py1 = -Infinity, pz0 = Infinity, pz1 = -Infinity;
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    if (x < px0) px0 = x; if (x > px1) px1 = x;
    if (y < py0) py0 = y; if (y > py1) py1 = y;
    if (z < pz0) pz0 = z; if (z > pz1) pz1 = z;
    const u = uv.getX(i), v = uv.getY(i);
    if (u < u0) u0 = u; if (u > u1) u1 = u;
    if (v < v0) v0 = v; if (v > v1) v1 = v;
  }
  const pSpan = Math.max(px1 - px0, py1 - py0, pz1 - pz0, 1e-4);
  const uvSpan = Math.max(u1 - u0, v1 - v0);

  // Only remap parts whose UVs are wildly non-metric (0..1 on small parts -> uvSpan >> pSpan)
  if (uvSpan <= pSpan * 3.0) return geo;

  const out = new Float32Array(pos.count * 2);
  if (roleKey === 'knurl') {
    // Cylindrical true-circumference projection for rotary/thumb knurl drums (~1.2 mm CNC diamonds)
    const cx = (px0 + px1) * 0.5, cy = (py0 + py1) * 0.5, cz = (pz0 + pz1) * 0.5;
    const dx = px1 - px0, dy = py1 - py0, dz = pz1 - pz0;
    const alongX = dx < dy * 0.85 && dx < dz * 0.85; // thumbwheel rolls around local X
    const r = alongX ? Math.max(dy, dz) * 0.5 : Math.max(dx, dy) * 0.5;
    const circ = Math.max(0.012, 2 * Math.PI * r);
    for (let i = 0; i < pos.count; i++) {
      const u = (uv.getX(i) - u0) / Math.max(1e-5, u1 - u0);
      const v = (uv.getY(i) - v0) / Math.max(1e-5, v1 - v0);
      out[i * 2] = u * circ;
      out[i * 2 + 1] = v * (alongX ? dx : dz);
    }
  } else {
    const norm = geo.attributes.normal;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const nx = norm ? Math.abs(norm.getX(i)) : 0;
      const ny = norm ? Math.abs(norm.getY(i)) : 0;
      const nz = norm ? Math.abs(norm.getZ(i)) : 1;
      if (nz >= nx && nz >= ny) {
        out[i * 2] = x; out[i * 2 + 1] = y;
      } else if (nx >= ny) {
        out[i * 2] = z; out[i * 2 + 1] = y;
      } else {
        out[i * 2] = x; out[i * 2 + 1] = z;
      }
    }
  }
  const cloned = geo.clone();
  cloned.setAttribute('uv', new THREE.BufferAttribute(out, 2));
  return cloned;
}

function roundedRectShape(w, h, r) {
  const hw = w * 0.5, hh = h * 0.5;
  const cr = Math.min(r, hw * 0.9, hh * 0.9);
  const sh = new THREE.Shape();
  sh.moveTo(-hw + cr, -hh);
  sh.lineTo(hw - cr, -hh);
  sh.quadraticCurveTo(hw, -hh, hw, -hh + cr);
  sh.lineTo(hw, hh - cr);
  sh.quadraticCurveTo(hw, hh, hw - cr, hh);
  sh.lineTo(-hw + cr, hh);
  sh.quadraticCurveTo(-hw, hh, -hw, hh - cr);
  sh.lineTo(-hw, -hh + cr);
  sh.quadraticCurveTo(-hw, -hh, -hw + cr, -hh);
  return sh;
}

function makeRectFrameGeo(cx, cy, outW, outH, inW, inH, zBack, zFront, rOut = 0.003, rIn = 0.0012, bevel = 0.00035) {
  const sh = roundedRectShape(outW, outH, rOut);
  if (inW > 0 && inH > 0) {
    const hw = inW * 0.5, hh = inH * 0.5;
    const cr = Math.min(rIn, hw * 0.9, hh * 0.9);
    const hole = new THREE.Path();
    hole.moveTo(-hw + cr, -hh);
    hole.lineTo(-hw, -hh + cr);
    hole.lineTo(-hw, hh - cr);
    hole.quadraticCurveTo(-hw, hh, -hw + cr, hh);
    hole.lineTo(hw - cr, hh);
    hole.quadraticCurveTo(hw, hh, hw, hh - cr);
    hole.lineTo(hw, -hh + cr);
    hole.quadraticCurveTo(hw, -hh, hw - cr, -hh);
    hole.lineTo(-hw + cr, -hh);
    sh.holes.push(hole);
  }
  const depth = Math.max(0.0002, Math.abs(zBack - zFront));
  const useBevel = bevel > 0 && depth > bevel * 1.4;
  const g = new THREE.ExtrudeGeometry(sh, {
    depth: useBevel ? depth - bevel : depth,
    bevelEnabled: useBevel,
    bevelThickness: useBevel ? bevel : 0,
    bevelSize: useBevel ? bevel * 0.85 : 0,
    bevelSegments: 2,
    curveSegments: 8,
  });
  // Extrude runs 0..depth along +Z; seat front face at zFront and back at zBack
  g.translate(cx, cy, Math.min(zBack, zFront) + (useBevel ? bevel : 0));
  return prepHardwareGeo(g);
}

function makeArcCollarGeo(cx, cy, rIn, rOut, zBack, zFront, aStart = 0, aLen = Math.PI * 2, segs = 16, bevel = 0.00028) {
  const full = aLen >= Math.PI * 1.999;
  const sh = new THREE.Shape();
  if (full) {
    sh.absarc(0, 0, rOut, 0, Math.PI * 2, false);
    const hole = new THREE.Path();
    hole.absarc(0, 0, rIn, 0, Math.PI * 2, true);
    sh.holes.push(hole);
  } else {
    sh.absarc(0, 0, rOut, aStart, aStart + aLen, false);
    sh.absarc(0, 0, rIn, aStart + aLen, aStart, true);
    sh.closePath();
  }
  const depth = Math.max(0.0002, Math.abs(zBack - zFront));
  const useBevel = bevel > 0 && depth > bevel * 1.5 && (rOut - rIn) > bevel * 1.8;
  const g = new THREE.ExtrudeGeometry(sh, {
    depth: useBevel ? depth - bevel : depth,
    bevelEnabled: useBevel,
    bevelThickness: useBevel ? bevel : 0,
    bevelSize: useBevel ? bevel * 0.75 : 0,
    bevelSegments: 2,
    curveSegments: segs,
  });
  g.translate(cx, cy, Math.min(zBack, zFront) + (useBevel ? bevel : 0));
  return prepHardwareGeo(g);
}

function makeBoxGeo(cx, cy, cz, w, h, d) {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(cx, cy, cz);
  return prepHardwareGeo(g);
}

function makeCylZGeo(cx, cy, z0, z1, rTop, rBot, segs = 12) {
  const h = Math.max(0.0002, Math.abs(z1 - z0));
  const g = new THREE.CylinderGeometry(rTop, rBot, h, segs);
  g.rotateX(Math.PI / 2);
  g.translate(cx, cy, (z0 + z1) * 0.5);
  return prepHardwareGeo(g);
}

function addTorxBolt(emit, cx, cy, zSurf, r = 0.0019) {
  // Countersunk titanium flange + recessed dark hex/Torx socket
  const head = makeCylZGeo(cx, cy, zSurf + 0.0002, zSurf - 0.00055, r * 0.90, r, 10);
  const sock = makeCylZGeo(cx, cy, zSurf - 0.00035, zSurf - 0.00068, r * 0.48, r * 0.48, 6);
  emit(head, 'metal');
  emit(sock, 'metal_dark');
}

// Button geometry specs matching steering_wheel.glb exactly (|x| <= 0.0882, z >= -0.0237)
const BUTTON_SPECS = [
  { name: 'Button_OT',    x:  0.0785, y:  0.0620, z: -0.0185, r: 0.0069, shrouded: true,  openAng: -Math.PI * 0.25 },
  { name: 'Button_N',     x:  0.0795, y:  0.0405, z: -0.0184, r: 0.0059, shrouded: true,  openAng: -Math.PI * 0.50 },
  { name: 'Button_P10',   x:  0.0805, y:  0.0195, z: -0.0184, r: 0.0058, shrouded: false, openAng:  0.0 },
  { name: 'Button_RCH',   x:  0.0800, y: -0.0025, z: -0.0184, r: 0.0058, shrouded: false, openAng:  0.0 },
  { name: 'Button_MARK',  x:  0.0785, y: -0.0245, z: -0.0184, r: 0.0058, shrouded: false, openAng:  0.0 },
  { name: 'Button_AERO',  x:  0.0755, y: -0.0465, z: -0.0184, r: 0.0058, shrouded: false, openAng:  0.0 },
  { name: 'Button_PIT',   x: -0.0785, y:  0.0620, z: -0.0185, r: 0.0069, shrouded: true,  openAng:  Math.PI * 1.25 },
  { name: 'Button_RADIO', x: -0.0795, y:  0.0405, z: -0.0184, r: 0.0059, shrouded: true,  openAng:  Math.PI * 1.50 },
  { name: 'Button_OK',    x: -0.0805, y:  0.0195, z: -0.0184, r: 0.0058, shrouded: true,  openAng:  Math.PI * 1.50 },
  { name: 'Button_M1',    x: -0.0800, y: -0.0025, z: -0.0184, r: 0.0058, shrouded: false, openAng:  Math.PI },
  { name: 'Button_BOX',   x: -0.0785, y: -0.0245, z: -0.0184, r: 0.0058, shrouded: true,  openAng:  Math.PI * 1.50 },
  { name: 'Button_DRINK', x: -0.0755, y: -0.0465, z: -0.0184, r: 0.0058, shrouded: false, openAng:  Math.PI },
];

const ROTARY_SPECS = [
  { name: 'Rotary_0', x:  0.0000, y: -0.0470, z: -0.0236, rDrum: 0.0086, wingLen: 0.0228, wingW: 0.0068, zBack: 0.0086, zFront: -0.0076 },
  { name: 'Rotary_1', x:  0.0378, y: -0.0207, z: -0.0226, rDrum: 0.0072, wingLen: 0.0176, wingW: 0.0054, zBack: 0.0076, zFront: -0.0068 },
  { name: 'Rotary_2', x: -0.0378, y: -0.0207, z: -0.0226, rDrum: 0.0072, wingLen: 0.0176, wingW: 0.0054, zBack: 0.0076, zFront: -0.0068 },
  { name: 'Rotary_3', x:  0.0381, y: -0.0620, z: -0.0226, rDrum: 0.0072, wingLen: 0.0176, wingW: 0.0054, zBack: 0.0076, zFront: -0.0068 },
  { name: 'Rotary_4', x: -0.0381, y: -0.0620, z: -0.0226, rDrum: 0.0072, wingLen: 0.0176, wingW: 0.0054, zBack: 0.0076, zFront: -0.0068 },
];

const THUMB_SPECS = [
  { name: 'Thumb_0', x:  0.1104, y:  0.0642, z: -0.0110, rotZ: -0.60, r: 0.0069, w: 0.0088, side:  1 },
  { name: 'Thumb_1', x: -0.1104, y:  0.0642, z: -0.0110, rotZ:  0.60, r: 0.0069, w: 0.0088, side: -1 },
  { name: 'Thumb_2', x:  0.1152, y: -0.0143, z: -0.0088, rotZ:  0.00, r: 0.0069, w: 0.0088, side:  1 },
  { name: 'Thumb_3', x: -0.1152, y: -0.0143, z: -0.0088, rotZ:  0.00, r: 0.0069, w: 0.0088, side: -1 },
];

const TOGGLE_SPECS = [
  { name: 'Toggle_0', x:  0.0115, y: -0.0145, z: -0.0152, tilt:  0.32 },
  { name: 'Toggle_1', x: -0.0115, y: -0.0145, z: -0.0152, tilt: -0.32 },
];

/**
 * Append all precision procedural F1 wheel hardware directly into wheel.js's BucketMerger.
 * Adds 0 extra draw calls and disposes temporary geometries immediately after merging.
 */
export function appendWheelHardware(merger, controlMeta) {
  const emit = (geo, roleKey, opts = {}) => {
    const mat = opts.matrix || _ID;
    merger.addGeometry(geo, mat, _ID, roleKey, opts.controlKey ? { controlKey: opts.controlKey } : {});
    geo.dispose();
  };

  // -------------------------------------------------------------------------
  // 1. Sculpted Wrap-Around Carbon Shift-Light Canopy & Optical Zone Baffles
  //    Strictly y <= 0.0897 (below SteeringPartner top deck at y = 0.0910)
  // -------------------------------------------------------------------------
  {
    const canopy = new THREE.Shape();
    canopy.moveTo(-0.0564, 0.0752);
    canopy.lineTo(-0.0564, 0.0862);
    canopy.quadraticCurveTo(-0.0558, 0.0895, -0.0480, 0.0895);
    canopy.lineTo(0.0480, 0.0895);
    canopy.quadraticCurveTo(0.0558, 0.0895, 0.0564, 0.0862);
    canopy.lineTo(0.0564, 0.0752);
    canopy.lineTo(0.0536, 0.0752);
    canopy.lineTo(0.0536, 0.0856);
    canopy.quadraticCurveTo(0.0532, 0.0870, 0.0480, 0.0870);
    canopy.lineTo(-0.0480, 0.0870);
    canopy.quadraticCurveTo(-0.0532, 0.0870, -0.0536, 0.0856);
    canopy.lineTo(-0.0536, 0.0752);
    canopy.closePath();
    const g = new THREE.ExtrudeGeometry(canopy, {
      depth: 0.0086,
      bevelEnabled: true,
      bevelThickness: 0.00045,
      bevelSize: 0.00035,
      bevelSegments: 2,
      curveSegments: 8,
    });
    g.translate(0, 0, -0.0230);
    emit(prepHardwareGeo(g), 'carbon_matte');

    // Machined titanium lower optical sill bar (above led_strip y<=0.0771, below LEDs y>=0.0785)
    emit(makeBoxGeo(0, 0.07775, -0.0201, 0.1016, 0.00095, 0.0014), 'metal');

    // Subtle anodized brow crest chamfer highlight along front lip of visor
    emit(makeBoxGeo(0, 0.0884, -0.0232, 0.0950, 0.0009, 0.0008), 'metal_dark');

    // Two inter-zone optical divider baffles separating 5G / 5R / 5B shift zones (x = ±0.01614)
    for (const sx of [-1, 1]) {
      emit(makeBoxGeo(sx * 0.01614, 0.0820, -0.0206, 0.0011, 0.0074, 0.0032), 'metal_dark');
      emit(makeBoxGeo(sx * 0.01614, 0.0820, -0.02225, 0.00075, 0.0068, 0.00045), 'metal');
    }
  }

  // -------------------------------------------------------------------------
  // 2. Multi-Piece CNC PCU-8D Display Surround, Eyebrow Hood & Marshal Louvers
  //    Cleanly clears Wheel_Screen_Glass (-0.0164) and tag_PCU (-0.0188, y 0.0010..0.0044)
  // -------------------------------------------------------------------------
  {
    // Razor-crisp machined billet inner step-bezel framing the TFT display opening
    emit(makeRectFrameGeo(0, 0.0345, 0.1010, 0.0614, 0.0985, 0.0592, -0.0158, -0.0180, 0.0018, 0.0008, 0.00025), 'metal');

    // Sculpted matte-carbon angled display eyebrow shade (cleanly below led_strip y = 0.0721)
    emit(makeBoxGeo(0, 0.0686, -0.0204, 0.1030, 0.0024, 0.0042), 'carbon_matte');
    emit(makeBoxGeo(0, 0.0674, -0.0222, 0.0996, 0.0007, 0.0009), 'metal_dark');

    // 4 CNC anodized corner bezel clamping ears tying display frame into carbon monocoque
    for (const sx of [-1, 1]) {
      for (const sy of [0.0664, 0.0026]) {
        emit(makeBoxGeo(sx * 0.0534, sy, -0.0162, 0.0042, 0.0042, 0.0048), 'metal_dark');
      }
    }

    // Side marshal LED horizontal optical baffle louvers + anti-glare cheek fins
    // (Pods at x = ±0.0592, outer edge 0.0632 strictly inboard of marshal_L/R decals at |x| >= 0.0638)
    for (const sx of [-1, 1]) {
      for (const ly of [0.0558, 0.0440, 0.0320, 0.0202]) {
        emit(makeBoxGeo(sx * 0.0592, ly, -0.0191, 0.0076, 0.0010, 0.0026), 'metal_dark');
        emit(makeBoxGeo(sx * 0.0592, ly, -0.02045, 0.0068, 0.00055, 0.0004), 'metal');
      }
      // Slim outer cheek glare wall between marshal LEDs and marshal legend text
      emit(makeBoxGeo(sx * 0.0628, 0.0380, -0.0190, 0.0009, 0.0362, 0.0026), 'metal_dark');
    }
  }

  // -------------------------------------------------------------------------
  // 3. 3D Fluted CNC Rotaries (LIVE ANIMATED via controlKey) + Static Detent Pips
  // -------------------------------------------------------------------------
  for (const r of ROTARY_SPECS) {
    const meta = controlMeta.get(r.name);
    // Static: 12 micro-machined titanium index pips on outer mounting collar shoulder
    // (Strictly inside rotary decal ring blank center: rDrum * 1.15 -> 9.9mm on R0, 8.3mm on R1..4)
    const pipR = r.rDrum * 1.15;
    for (let k = 0; k < 12; k++) {
      const ang = k * (Math.PI / 6);
      const px = r.x + Math.cos(ang) * pipR;
      const py = r.y + Math.sin(ang) * pipR;
      emit(makeCylZGeo(px, py, -0.0154, -0.0167, 0.00042, 0.00052, 6), 'metal');
    }

    if (!meta) continue;
    // Build rotary local-to-wheel transform matching exact rest orientation from GLB
    const restAng = Math.atan2(meta.axisX.y, meta.axisX.x);
    _Q.setFromAxisAngle(new THREE.Vector3(0, 0, 1), restAng);
    _P.copy(meta.pivot);
    _M.compose(_P, _Q, _S);

    // 24 real 3D machined axial knurl flutes around the drum skirt (rotate live with setRotary!)
    const fluteZ0 = r.zBack * 0.62;
    const fluteZ1 = r.zFront * 0.34;
    const fluteD = Math.abs(fluteZ0 - fluteZ1);
    const fluteCz = (fluteZ0 + fluteZ1) * 0.5;
    const fluteW = (2 * Math.PI * r.rDrum) / 48;
    for (let k = 0; k < 24; k++) {
      const a = k * (Math.PI / 12);
      const fg = new THREE.BoxGeometry(0.00085, fluteW, fluteD);
      fg.translate(r.rDrum + 0.00008, 0, fluteCz);
      fg.rotateZ(a);
      emit(prepHardwareGeo(fg), 'knurl', { matrix: _M, controlKey: r.name });
    }

    // Machined billet titanium crown ridge along the wing lever + recessed central socket cap
    const spine = makeBoxGeo(0, 0, r.zFront - 0.00032, r.wingLen * 0.58, r.wingW * 0.24, 0.00065);
    emit(spine, 'metal', { matrix: _M, controlKey: r.name });

    const capOuter = makeCylZGeo(0, 0, r.zFront + 0.0002, r.zFront - 0.00072, r.rDrum * 0.24, r.rDrum * 0.28, 10);
    const capSock = makeCylZGeo(0, 0, r.zFront - 0.00048, r.zFront - 0.00088, r.rDrum * 0.13, r.rDrum * 0.13, 6);
    emit(capOuter, 'metal', { matrix: _M, controlKey: r.name });
    emit(capSock, 'metal_dark', { matrix: _M, controlKey: r.name });
  }

  // -------------------------------------------------------------------------
  // 4. Full 12-Button CNC Tactile Guard Hardware + Live Plunger Micro-Skirts
  //    Strictly |x| <= 0.0882, z >= -0.0237 (preserves glove solidity margin)
  // -------------------------------------------------------------------------
  for (const b of BUTTON_SPECS) {
    const collarOut = Math.min(b.r + 0.0015, 0.0881 - Math.abs(b.x));
    const shIn = collarOut - 0.00018;
    const shOut = Math.min(b.r + 0.0022, 0.0882 - Math.abs(b.x));

    if (b.shrouded) {
      // Crisp billet titanium chamfer crest strictly inside existing 270-degree shroud footprint
      if (shOut > shIn + 0.0003) {
        const aStart = b.openAng + Math.PI * 0.22;
        const aLen = Math.PI * 1.56;
        emit(makeArcCollarGeo(b.x, b.y, shIn + 0.00010, shOut - 0.00018, -0.0229, -0.02345, aStart, aLen, 14, 0), 'metal');
      }
    } else {
      // Low-profile CNC anodized horseshoe tactile finger-guide ridge on the 6 unshrouded buttons
      // Opens outboard toward the gloved thumb; guards inboard & vertical accidental hits
      if (shOut > shIn + 0.0003) {
        const aStart = b.openAng + Math.PI * 0.48;
        const aLen = Math.PI * 1.04;
        emit(makeArcCollarGeo(b.x, b.y, shIn, shOut - 0.00015, -0.0148, -0.0218, aStart, aLen, 12, 0.00022), 'metal_dark');
        emit(makeArcCollarGeo(b.x, b.y, shIn + 0.00008, shOut - 0.00020, -0.0215, -0.02200, aStart, aLen, 12, 0), 'metal');
      }
    }

    // Live animated micro-skirt collar strictly flush with existing button cap radius (0.0mm overhang)
    const meta = controlMeta.get(b.name);
    if (meta) {
      _M.makeTranslation(meta.pivot.x, meta.pivot.y, meta.pivot.z);
      // Sits below cap top decal (-0.00395) at z_local -0.0022..-0.00335
      const skirt = makeArcCollarGeo(0, 0, b.r * 0.87, b.r, -0.0022, -0.00335, 0, Math.PI * 2, 16, 0);
      emit(skirt, 'metal_dark', { matrix: _M, controlKey: b.name });
    }
  }

  // -------------------------------------------------------------------------
  // 5. 3D Toothed Thumbwheel Encoders (LIVE ANIMATED) + CNC Pocket Cheeks
  //    Strictly r <= 0.0069, clear of ALL 8 thumb decals & gloved thumbs!
  // -------------------------------------------------------------------------
  for (const th of THUMB_SPECS) {
    const meta = controlMeta.get(th.name);
    if (meta) {
      _Q.setFromAxisAngle(new THREE.Vector3(0, 0, 1), th.rotZ);
      _P.copy(meta.pivot);
      _M.compose(_P, _Q, _S);

      // 18 real 3D axial machined roller teeth (strictly inside existing r = 0.0069 envelope!)
      for (let k = 0; k < 18; k++) {
        const a = k * (Math.PI / 9);
        const tooth = new THREE.BoxGeometry(th.w * 0.54, 0.00060, 0.00050);
        tooth.translate(0, th.r - 0.00032, 0);
        tooth.rotateX(a);
        emit(prepHardwareGeo(tooth), k % 2 === 0 ? 'metal' : 'metal_dark', { matrix: _M, controlKey: th.name });
      }
    }

    // Static CNC anodized cheek rails framing top & bottom of thumbwheel slot
    // Seated cleanly behind the adjacent print decals (z <= -0.0148) & strictly clear of thumbs
    _Q.setFromAxisAngle(new THREE.Vector3(0, 0, 1), th.rotZ);
    _P.set(th.x, th.y, th.z);
    _M.compose(_P, _Q, _S);
    for (const sy of [-1, 1]) {
      const cheek = makeBoxGeo(0, sy * 0.0076, -0.0032, th.w * 0.62, 0.0010, 0.0020);
      emit(cheek, 'metal_dark', { matrix: _M });
    }
  }

  // -------------------------------------------------------------------------
  // 6. Upgraded Toggle Guard Hardware (LIVE knurled bat collars) + Center Port
  // -------------------------------------------------------------------------
  for (const tg of TOGGLE_SPECS) {
    // Anodized hex washer base plate (strictly y in [-0.0188..-0.0102], below tag_FAIL/RAIN at y=-0.0063)
    emit(makeCylZGeo(tg.x, tg.y, -0.0148, -0.0157, 0.0043, 0.0045, 6), 'metal_dark');
    // Top & bottom cross-ties linking twin guard rails into a rigid CNC U-cage
    for (const sy of [-1, 1]) {
      emit(makeBoxGeo(tg.x, tg.y + sy * 0.0039, -0.0160, 0.0096, 0.0010, 0.0022), 'metal_dark');
    }

    // Live animated knurled grip sleeve rings along the toggle bat
    const meta = controlMeta.get(tg.name);
    if (meta) {
      _Q.setFromAxisAngle(new THREE.Vector3(1, 0, 0), tg.tilt);
      _P.copy(meta.pivot);
      _M.compose(_P, _Q, _S);
      for (const rz of [-0.0028, -0.0044, -0.0060]) {
        emit(makeCylZGeo(0, 0, rz + 0.00055, rz - 0.00055, 0.00168, 0.00168, 10), 'knurl', {
          matrix: _M, controlKey: tg.name,
        });
      }
    }
  }

  // Center telemetry / diagnostic micro-port nestled cleanly between Toggle_0 and Toggle_1 at (0, -0.0145)
  {
    emit(makeCylZGeo(0, -0.0145, -0.0147, -0.0164, 0.0030, 0.0033, 6), 'metal_dark');
    emit(makeArcCollarGeo(0, -0.0145, 0.0015, 0.0025, -0.0160, -0.0168, 0, Math.PI * 2, 12, 0), 'metal');
    emit(makeCylZGeo(0, -0.0145, -0.0156, -0.0170, 0.00095, 0.00105, 8), 'gold');
  }

  // -------------------------------------------------------------------------
  // 7. Multi-Piece Autoclave Carbon Structural Bridges & Grip-Root Clamps
  //    Breaks up the flat faceplate / rubber transition WITHOUT moving grips!
  //    Checked clear of ALL 26 decals, SteeringPartner (y<=0.0910), & gloves!
  // -------------------------------------------------------------------------
  for (const sx of [-1, 1]) {
    // A. Upper brow-to-grip CNC clamping bridge
    //    x in [0.061..0.092], y in [0.0785..0.0878] (clear of LED bar <=0.056, Button_OT/PIT y=0.062, scale_ENTRY/BBAL x>=0.0967)
    const upSh = new THREE.Shape();
    upSh.moveTo(sx * 0.0610, 0.0790);
    upSh.lineTo(sx * 0.0915, 0.0795);
    upSh.lineTo(sx * 0.0935, 0.0865);
    upSh.lineTo(sx * 0.0625, 0.0875);
    upSh.closePath();
    if (sx < 0) upSh.curves.reverse(); // keep CCW winding on mirrored shape
    const upGusset = new THREE.ExtrudeGeometry(
      sx > 0 ? upSh : (() => {
        const m = new THREE.Shape();
        m.moveTo(-0.0625, 0.0875); m.lineTo(-0.0935, 0.0865);
        m.lineTo(-0.0915, 0.0795); m.lineTo(-0.0610, 0.0790);
        m.closePath(); return m;
      })(),
      { depth: 0.0030, bevelEnabled: true, bevelThickness: 0.0004, bevelSize: 0.00035, bevelSegments: 2 },
    );
    upGusset.translate(0, 0, -0.0165);
    emit(prepHardwareGeo(upGusset), 'carbon_matte');

    // Machined gunmetal clamping strap + silver chamfer edge + 2 M3 titanium Torx bolts
    emit(makeBoxGeo(sx * 0.0772, 0.0834, -0.0169, 0.0240, 0.0046, 0.0014), 'metal_dark');
    emit(makeBoxGeo(sx * 0.0772, 0.0812, -0.0174, 0.0215, 0.00075, 0.0007), 'metal');
    addTorxBolt(emit, sx * 0.0688, 0.0834, -0.0176, 0.00165);
    addTorxBolt(emit, sx * 0.0856, 0.0834, -0.0176, 0.00165);

    // B. Lower chin structural carbon-titanium grip-retention clamp
    //    x in [0.058..0.091], y in [-0.0812..-0.0695] (clear of rot_3/4 |x|<=0.0534, Button_AERO/DRINK y=-0.0465, tag_SPEC |x|<=0.0158)
    const loSh = new THREE.Shape();
    if (sx > 0) {
      loSh.moveTo(0.0585, -0.0810);
      loSh.lineTo(0.0895, -0.0792);
      loSh.lineTo(0.0915, -0.0702);
      loSh.lineTo(0.0600, -0.0702);
      loSh.closePath();
    } else {
      loSh.moveTo(-0.0600, -0.0702);
      loSh.lineTo(-0.0915, -0.0702);
      loSh.lineTo(-0.0895, -0.0792);
      loSh.lineTo(-0.0585, -0.0810);
      loSh.closePath();
    }
    const loGusset = new THREE.ExtrudeGeometry(loSh, {
      depth: 0.0040, bevelEnabled: true, bevelThickness: 0.00045, bevelSize: 0.0004, bevelSegments: 2,
    });
    loGusset.translate(0, 0, -0.0176);
    emit(prepHardwareGeo(loGusset), 'carbon_matte');

    emit(makeBoxGeo(sx * 0.0752, -0.0752, -0.0181, 0.0245, 0.0050, 0.0015), 'metal_dark');
    emit(makeBoxGeo(sx * 0.0752, -0.0728, -0.0187, 0.0220, 0.0008, 0.0007), 'metal');
    addTorxBolt(emit, sx * 0.0665, -0.0752, -0.0188, 0.00165);
    addTorxBolt(emit, sx * 0.0835, -0.0752, -0.0188, 0.00165);

    // C. Machined dark-anodized vertical chassis accent rib separating display/marshal channel from button bolsters
    //    Strictly at x = ±0.0698 (marshal_L/R decals end at 0.0692; button bolster inner edge is 0.0697)
    emit(makeBoxGeo(sx * 0.0698, 0.0085, -0.0151, 0.0011, 0.1220, 0.0014), 'metal_dark');
    emit(makeBoxGeo(sx * 0.0698, 0.0085, -0.01575, 0.00055, 0.1180, 0.00045), 'metal');
  }

  // D. Lower center sculpted chin edge trim bar (cleanly below tag_SPEC y = -0.0812..-0.0768)
  emit(makeBoxGeo(0, -0.0824, -0.0149, 0.1060, 0.0018, 0.0032), 'metal_dark');
  emit(makeBoxGeo(0, -0.0824, -0.01645, 0.0980, 0.0007, 0.00055), 'metal');

  // -------------------------------------------------------------------------
  // 8. Rear Mil-Spec LEMO 22-Pin Gold Umbilical Connector & Shifter Cam Caps
  //    Visible at full steering lock (±60°..140°) & T-cam; cleanly clear of paddles/clutches!
  // -------------------------------------------------------------------------
  {
    // Lower rear spine LEMO connector at (0, -0.056, z = 0.022..0.041) between Clutch_L/R (x = ±0.026)
    emit(makeCylZGeo(0, -0.0560, 0.0220, 0.0365, 0.0074, 0.0078, 16), 'knurl');
    emit(makeCylZGeo(0, -0.0560, 0.0355, 0.0382, 0.0076, 0.0076, 16), 'anodised_red');
    emit(makeCylZGeo(0, -0.0560, 0.0372, 0.0405, 0.0056, 0.0062, 14), 'gold');
    // 7 recessed gold Mil-Spec pin barrels
    emit(makeCylZGeo(0, -0.0560, 0.0400, 0.0414, 0.00075, 0.00075, 6), 'gold');
    for (let k = 0; k < 6; k++) {
      const a = k * (Math.PI / 3);
      emit(makeCylZGeo(Math.cos(a) * 0.0028, -0.0560 + Math.sin(a) * 0.0028, 0.0400, 0.0414, 0.00068, 0.00068, 6), 'gold');
    }

    // Rear magnetic shifter cam-housing preload end-caps (strictly inboard of Paddle_Up/Down clevis x = ±0.028)
    for (const sx of [-1, 1]) {
      emit(makeCylZGeo(sx * 0.0175, 0.0220, 0.0280, 0.0352, 0.0052, 0.0058, 12), 'metal');
      emit(makeCylZGeo(sx * 0.0175, 0.0220, 0.0345, 0.0362, 0.0024, 0.0024, 6), 'metal_dark');
    }
  }
}

/**
 * Collect all procedural wheel hardware triangles in wheel-local space for solidity/clearance tests.
 * Groups triangles by controlKey ('static' or 'Button_*'/'Rotary_*'/'Thumb_*'/'Toggle_*') so
 * tests/glove-wheel-solidity.mjs can include live procedural hardware alongside steering_wheel.glb.
 */
export function collectWheelHardwareTriangles(wheelRoot) {
  wheelRoot.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(wheelRoot.matrixWorld).invert();
  const controlMeta = new Map();
  wheelRoot.traverse((o) => {
    const n = o.name || '';
    if ((n.startsWith('Button_') || /^Rotary_\d+$/.test(n) || /^Thumb_\d+$/.test(n) || /^Toggle_\d+$/.test(n))
        && !controlMeta.has(o.parent?.name || '') && !controlMeta.has(n)) {
      const lm = new THREE.Matrix4().multiplyMatrices(invRoot, o.matrixWorld);
      const pivot = new THREE.Vector3().setFromMatrixPosition(lm);
      const axisX = new THREE.Vector3(1, 0, 0).transformDirection(lm).normalize();
      const axisZ = new THREE.Vector3(0, 0, 1).transformDirection(lm).normalize();
      controlMeta.set(n, { name: n, pivot, axisX, axisZ });
    }
  });
  const byGroup = new Map();
  const v0 = new THREE.Vector3(), v1 = new THREE.Vector3(), v2 = new THREE.Vector3();
  const m = new THREE.Matrix4();
  const mockMerger = {
    addGeometry(geo, worldMat, invR, _roleKey, opts = {}) {
      const key = opts.controlKey ? `Wheel_Detail_${opts.controlKey}` : 'Wheel_Detail_Static';
      let arr = byGroup.get(key);
      if (!arr) { arr = []; byGroup.set(key, arr); }
      m.multiplyMatrices(invR, worldMat);
      const pos = geo.attributes.position;
      const idx = geo.index;
      const count = idx ? idx.count : pos.count;
      for (let t = 0; t < count; t += 3) {
        const i0 = idx ? idx.getX(t) : t;
        const i1 = idx ? idx.getX(t + 1) : t + 1;
        const i2 = idx ? idx.getX(t + 2) : t + 2;
        v0.fromBufferAttribute(pos, i0).applyMatrix4(m);
        v1.fromBufferAttribute(pos, i1).applyMatrix4(m);
        v2.fromBufferAttribute(pos, i2).applyMatrix4(m);
        arr.push(v0.x, v0.y, v0.z, v1.x, v1.y, v1.z, v2.x, v2.y, v2.z);
      }
    },
  };
  appendWheelHardware(mockMerger, controlMeta);
  const out = [];
  for (const [name, arr] of byGroup) out.push({ name, tris: new Float32Array(arr) });
  return out;
}
