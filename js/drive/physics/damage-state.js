// Zero-allocation per-part visual damage state for open-wheel F1 cars.
// Consumed by:
//   - js/drive/vehicle.js (Wheel_FL/FR/RL/RR toe/camber/sag/wobble + Light_Endplate_L/R visibility)
//   - js/drive/look/materials.js (single pre-warmed uniform shader: wing droop/collapse + 4 crush/scuff spots)
//   - js/drive/hud.js (per-part damage schematic keyed on version)
// Pure ES module (no DOM/Three.js); safe in Node 20 and browsers.

const DEFAULT_WHEEL_SIGN = [1, -1, 1, -1]; // FL(+X), FR(-X), RL(+X), RR(-X)

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function createDamageState() {
  return {
    version: 0,
    overall: 0,
    parts: {
      front: 0,
      rear: 0,
      floor: 0,
      body: 0,
      wheels: [0, 0, 0, 0],
    },
    detached: {
      frontWing: false,
      rearWing: false,
      wheels: [false, false, false, false],
    },
    wheelBend: [
      { toe: 0, camber: 0, sag: 0, wobble: 0 },
      { toe: 0, camber: 0, sag: 0, wobble: 0 },
      { toe: 0, camber: 0, sag: 0, wobble: 0 },
      { toe: 0, camber: 0, sag: 0, wobble: 0 },
    ],
    wingState: {
      frontDroop: 0,
      frontTilt: 0,
      rearDroop: 0,
      rearTilt: 0,
    },
    spots: [
      { x: 0, y: 0, z: 0, radius: 0, depth: 0, scuff: 0, kind: 0 },
      { x: 0, y: 0, z: 0, radius: 0, depth: 0, scuff: 0, kind: 0 },
      { x: 0, y: 0, z: 0, radius: 0, depth: 0, scuff: 0, kind: 0 },
      { x: 0, y: 0, z: 0, radius: 0, depth: 0, scuff: 0, kind: 0 },
    ],
  };
}

export function createSpotSlots() {
  return [
    { x: 0, y: 0, z: 0, radius: 0, depth: 0, scuff: 0, kind: 0, stamp: 0 },
    { x: 0, y: 0, z: 0, radius: 0, depth: 0, scuff: 0, kind: 0, stamp: 0 },
    { x: 0, y: 0, z: 0, radius: 0, depth: 0, scuff: 0, kind: 0, stamp: 0 },
    { x: 0, y: 0, z: 0, radius: 0, depth: 0, scuff: 0, kind: 0, stamp: 0 },
  ];
}

export function resetSpotSlots(slots) {
  for (let i = 0; i < 4; i++) {
    const s = slots[i];
    s.x = 0; s.y = 0; s.z = 0;
    s.radius = 0; s.depth = 0; s.scuff = 0; s.kind = 0; s.stamp = 0;
  }
}

export function kindToSpotCode(bKind) {
  if (bKind === 'tyre' || bKind === 'tecpro') return 2;
  if (bKind === 'car' || bKind === 'wheel') return 3;
  return 1; // armco, concrete, pitwall, barrier, grandstand, gantry, tree, wall
}

// Record a local-space crush/scuff impact spot into 4 fixed zero-GC slots.
// Car-local axes: +X left, +Y up, +Z forward (origin mid-wheelbase on ground).
export function recordImpactSpot(slots, lx, ly, lz, depthIn, scuffIn, kindCode, stamp) {
  const depth = clamp(depthIn, 0, 1);
  const scuff = clamp(scuffIn, 0, 1);
  if (depth < 0.025 && scuff < 0.04) return false;

  // Clamp coordinates onto car Body_shell envelope so shader spots always land on visible panels
  const cx = clamp(lx, -0.90, 0.90);
  const cy = clamp(ly, 0.10, 0.92);
  const cz = clamp(lz, -2.35, 2.95);
  const rad = clamp(0.24 + depth * 0.42 + scuff * 0.22, 0.22, 0.72);
  const kCode = kindCode || 1;

  // 1) Merge into an existing spot within 0.45 m so repeated rubs deepen rather than flood slots
  let mergeIdx = -1;
  let bestD2 = 0.45 * 0.45;
  for (let i = 0; i < 4; i++) {
    const s = slots[i];
    if (s.radius <= 0) continue;
    const dx = s.x - cx, dy = s.y - cy, dz = s.z - cz;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 < bestD2) {
      bestD2 = d2;
      mergeIdx = i;
    }
  }
  if (mergeIdx >= 0) {
    const s = slots[mergeIdx];
    const wNew = (depth + scuff) > (s.depth + s.scuff) ? 0.45 : 0.20;
    s.x = s.x + (cx - s.x) * wNew;
    s.y = s.y + (cy - s.y) * wNew;
    s.z = s.z + (cz - s.z) * wNew;
    s.radius = Math.max(s.radius, rad);
    s.depth = Math.max(s.depth, depth);
    s.scuff = Math.max(s.scuff, scuff);
    if (depth >= s.depth * 0.85) s.kind = kCode;
    s.stamp = stamp;
    return true;
  }

  // 2) Take first empty slot, or evict the shallowest/oldest slot so big dents stay visible
  let slotIdx = -1;
  for (let i = 0; i < 4; i++) {
    if (slots[i].radius <= 0) { slotIdx = i; break; }
  }
  if (slotIdx < 0) {
    let worstScore = Infinity;
    slotIdx = 0;
    for (let i = 0; i < 4; i++) {
      const s = slots[i];
      const score = s.depth * 1.4 + s.scuff * 0.6 + (s.stamp || 0) * 0.001;
      if (score < worstScore) { worstScore = score; slotIdx = i; }
    }
  }

  const dst = slots[slotIdx];
  dst.x = cx;
  dst.y = cy;
  dst.z = cz;
  dst.radius = rad;
  dst.depth = depth;
  dst.scuff = scuff;
  dst.kind = kCode;
  dst.stamp = stamp;
  return true;
}

export function resetDamageState(ds) {
  const hadAnything = ds.overall > 0 || ds.parts.front > 0 || ds.parts.rear > 0 ||
    ds.parts.floor > 0 || ds.parts.body > 0 ||
    ds.detached.frontWing || ds.detached.rearWing ||
    ds.parts.wheels[0] > 0 || ds.parts.wheels[1] > 0 || ds.parts.wheels[2] > 0 || ds.parts.wheels[3] > 0 ||
    ds.spots[0].radius > 0 || ds.spots[1].radius > 0 || ds.spots[2].radius > 0 || ds.spots[3].radius > 0;

  ds.overall = 0;
  ds.parts.front = 0;
  ds.parts.rear = 0;
  ds.parts.floor = 0;
  ds.parts.body = 0;
  for (let i = 0; i < 4; i++) {
    ds.parts.wheels[i] = 0;
    ds.detached.wheels[i] = false;
    const wb = ds.wheelBend[i];
    wb.toe = 0; wb.camber = 0; wb.sag = 0; wb.wobble = 0;
    const sp = ds.spots[i];
    sp.x = 0; sp.y = 0; sp.z = 0; sp.radius = 0; sp.depth = 0; sp.scuff = 0; sp.kind = 0;
  }
  ds.detached.frontWing = false;
  ds.detached.rearWing = false;
  ds.wingState.frontDroop = 0;
  ds.wingState.frontTilt = 0;
  ds.wingState.rearDroop = 0;
  ds.wingState.rearTilt = 0;
  if (hadAnything || ds.version === 0) ds.version++;
  return ds;
}

// Compute wheelBend, wingState, detached flags & spots into pre-allocated `ds` with zero allocations.
export function syncDamageState(ds, {
  overall = 0,
  front = 0,
  rear = 0,
  floor = 0,
  body = 0,
  wheels = null,
  frontWingDetached = false,
  rearWingDetached = false,
  wingTiltFront = 0,
  wingTiltRear = 0,
  wheelSign = null,
  spots = null,
  dirty = false,
}) {
  let changed = !!dirty;

  const ov = clamp(overall, 0, 1);
  const f = clamp(front, 0, 1);
  const r = clamp(rear, 0, 1);
  const fl = clamp(floor, 0, 1);
  const bd = clamp(body, 0, 1);

  if (Math.abs(ds.overall - ov) > 1e-4) { ds.overall = ov; changed = true; }
  if (Math.abs(ds.parts.front - f) > 1e-4) { ds.parts.front = f; changed = true; }
  if (Math.abs(ds.parts.rear - r) > 1e-4) { ds.parts.rear = r; changed = true; }
  if (Math.abs(ds.parts.floor - fl) > 1e-4) { ds.parts.floor = fl; changed = true; }
  if (Math.abs(ds.parts.body - bd) > 1e-4) { ds.parts.body = bd; changed = true; }

  const fwDet = !!frontWingDetached;
  const rwDet = !!rearWingDetached;
  if (ds.detached.frontWing !== fwDet) { ds.detached.frontWing = fwDet; changed = true; }
  if (ds.detached.rearWing !== rwDet) { ds.detached.rearWing = rwDet; changed = true; }

  for (let i = 0; i < 4; i++) {
    const w = wheels ? clamp(wheels[i] || 0, 0, 1) : 0;
    if (Math.abs(ds.parts.wheels[i] - w) > 1e-4) {
      ds.parts.wheels[i] = w;
      changed = true;
    }
    const wb = ds.wheelBend[i];
    if (w <= 0.05) {
      if (wb.toe !== 0 || wb.camber !== 0 || wb.sag !== 0 || wb.wobble !== 0) {
        wb.toe = 0; wb.camber = 0; wb.sag = 0; wb.wobble = 0;
        changed = true;
      }
    } else {
      const t = Math.pow(clamp((w - 0.05) / 0.95, 0, 1), 0.85);
      const sgn = (wheelSign && wheelSign[i]) ? wheelSign[i] : DEFAULT_WHEEL_SIGN[i];
      const toe = sgn * t * 0.16;     // up to ~9.2 deg bent toe
      const camber = sgn * t * 0.18;  // up to ~10.3 deg bent camber
      const sag = t * 0.042;          // up to 4.2 cm broken-wishbone sag
      const wobble = t * 0.042;       // up to 2.4 deg spin-coupled rim wobble
      if (Math.abs(wb.toe - toe) > 1e-4 || Math.abs(wb.camber - camber) > 1e-4 || Math.abs(wb.sag - sag) > 1e-4) {
        wb.toe = toe;
        wb.camber = camber;
        wb.sag = sag;
        wb.wobble = wobble;
        changed = true;
      }
    }
  }

  const fDroop = f > 0.08 ? clamp((f - 0.08) / 0.80, 0, 1) : 0;
  const fTilt = clamp(wingTiltFront, -1, 1) * fDroop;
  const rDroop = r > 0.08 ? clamp((r - 0.08) / 0.82, 0, 1) : 0;
  const rTilt = clamp(wingTiltRear, -1, 1) * rDroop;
  const ws = ds.wingState;
  if (Math.abs(ws.frontDroop - fDroop) > 1e-4 || Math.abs(ws.frontTilt - fTilt) > 1e-4 ||
      Math.abs(ws.rearDroop - rDroop) > 1e-4 || Math.abs(ws.rearTilt - rTilt) > 1e-4) {
    ws.frontDroop = fDroop;
    ws.frontTilt = fTilt;
    ws.rearDroop = rDroop;
    ws.rearTilt = rTilt;
    changed = true;
  }

  if (spots) {
    for (let i = 0; i < 4; i++) {
      const src = spots[i];
      const dst = ds.spots[i];
      if (!src || src.radius <= 0) {
        if (dst.radius !== 0 || dst.depth !== 0 || dst.scuff !== 0) {
          dst.x = 0; dst.y = 0; dst.z = 0; dst.radius = 0; dst.depth = 0; dst.scuff = 0; dst.kind = 0;
          changed = true;
        }
      } else if (
        Math.abs(dst.x - src.x) > 1e-3 || Math.abs(dst.y - src.y) > 1e-3 || Math.abs(dst.z - src.z) > 1e-3 ||
        Math.abs(dst.radius - src.radius) > 1e-3 || Math.abs(dst.depth - src.depth) > 1e-3 ||
        Math.abs(dst.scuff - src.scuff) > 1e-3 || dst.kind !== src.kind
      ) {
        dst.x = src.x; dst.y = src.y; dst.z = src.z;
        dst.radius = src.radius; dst.depth = src.depth; dst.scuff = src.scuff; dst.kind = src.kind;
        changed = true;
      }
    }
  }

  if (changed) ds.version++;
  return ds;
}
