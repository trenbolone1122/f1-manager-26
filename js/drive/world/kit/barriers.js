// Procedural FIA trackside barrier & catch-fence kit (all 9 modular pieces, LOD 0/1/2).
// Local coordinate convention (matches js/scenery/barriers.js & sampleRunMatrices):
//   +X : outward away from track (0 = track-facing front for front_ground_center pieces;
//        0 = centreline for pit_wall_2m and fence pieces)
//   +Y : plumb up (0 = ground or concrete-wall mount crown)
//    Z : along track, centred on [-L/2, +L/2]
// LOD tiering: LOD0 (near <= 36 m solid / <= 88 m fence, high/ultra only) carries full structural detail
// (flanged I-beams, W-beam lap-splices & bolts, recessed concrete lifting slots, moulded TecPro ribs/knuckles/buckles,
// multi-tier stacked tyres & bolted conveyor straps, clamped catch-fence cables).
// LOD1 (med/low & mid-distance <= 145 m) stays <= 52 tris and LOD2 (horizon) <= 12 tris so phone/low tiers never get heavier.
import { TINT_PRIMARY, TINT_SECONDARY } from './ids.js';
import { PropKit, PAL, vnorm } from './propkit.js';

// Calibrated weathered trackside barrier tones (avoid sterile chalky grey concrete & cyan sky-glare steel)
const CONC_FIA = [0.57, 0.56, 0.53];
const CONC_STAIN = [0.36, 0.35, 0.33];
const CONC_SCUFF = [0.22, 0.22, 0.23];
const GALV_MATTE = [0.58, 0.60, 0.62];
const GALV_POST = [0.46, 0.48, 0.50];
const FENCE_WIRE = [0.38, 0.40, 0.42];

// ---- Shared low-poly extrusion helpers (exact right-handed winding, predictable tri counts)

// Extrude a 2D (x, y) profile along Z from z0 to z1 (z1 > z0).
// Profile entries: [x, y] or [x, y, occ].
// For outward-facing normals, walk CCW when viewed from +Z:
//   bottom (+X), back (+Y), top (-X), front (-Y).
function extrudeZ(k, profile, z0, z1, { closed = false, capA = false, capB = false, smooth = false, vScale = 1 } = {}) {
  const n = profile.length;
  if (n < 2) return;
  const segCount = closed ? n : n - 1;
  const lenZ = z1 - z0;

  // Compute segment normals & perimeter coordinates
  const segN = new Array(segCount);
  const perim = new Float32Array(n + 1);
  for (let i = 0; i < segCount; i++) {
    const a = profile[i];
    const b = profile[(i + 1) % n];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const l = Math.hypot(dx, dy) || 1;
    segN[i] = [dy / l, -dx / l, 0];
    perim[i + 1] = perim[i] + l * vScale;
  }

  if (smooth) {
    // Shared vertices across profile segments for smooth cylindrical/ribbed shading
    const ring0 = new Int32Array(n);
    const ring1 = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      let nx = 0, ny = 0;
      if (closed || i > 0) {
        const pn = segN[(i - 1 + segCount) % segCount];
        nx += pn[0]; ny += pn[1];
      }
      if (closed || i < n - 1) {
        const nn = segN[i % segCount];
        nx += nn[0]; ny += nn[1];
      }
      const nrm = vnorm([nx, ny, 0], [0, 1, 0]);
      const occ = profile[i][2] !== undefined ? profile[i][2] : k._occ;
      const v = perim[i];
      ring0[i] = k._v([profile[i][0], profile[i][1], z0], nrm, 0, v, occ);
      ring1[i] = k._v([profile[i][0], profile[i][1], z1], nrm, lenZ, v, occ);
    }
    for (let i = 0; i < segCount; i++) {
      const j = (i + 1) % n;
      k.b.quad(ring0[i], ring0[j], ring1[j], ring1[i], k._fam);
    }
  } else {
    // Hard-edged facets (crisp concrete chamfers, W-beam creases, TecPro shoulders)
    for (let i = 0; i < segCount; i++) {
      const a = profile[i];
      const b = profile[(i + 1) % n];
      const nrm = segN[i];
      const occA = a[2] !== undefined ? a[2] : k._occ;
      const occB = b[2] !== undefined ? b[2] : k._occ;
      const v0 = perim[i], v1 = perim[i + 1];
      const i0 = k._v([a[0], a[1], z0], nrm, 0, v0, occA);
      const i1 = k._v([b[0], b[1], z0], nrm, 0, v1, occB);
      const i2 = k._v([b[0], b[1], z1], nrm, lenZ, v1, occB);
      const i3 = k._v([a[0], a[1], z1], nrm, lenZ, v0, occA);
      k.b.quad(i0, i1, i2, i3, k._fam);
    }
  }

  // Optional star-shaped end caps at z0 (-Z) and z1 (+Z) fanned from bounding-box center
  if ((capA || capB) && n >= 3) {
    let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9, cOcc = 0;
    for (let i = 0; i < n; i++) {
      const px = profile[i][0], py = profile[i][1];
      if (px < minX) minX = px; if (px > maxX) maxX = px;
      if (py < minY) minY = py; if (py > maxY) maxY = py;
      cOcc += profile[i][2] !== undefined ? profile[i][2] : k._occ;
    }
    const cx = 0.5 * (minX + maxX), cy = 0.5 * (minY + maxY);
    cOcc /= n;
    if (capA) {
      const cId = k._v([cx, cy, z0], [0, 0, -1], cx, cy, cOcc);
      const ids = [];
      for (let i = 0; i < n; i++) {
        const occ = profile[i][2] !== undefined ? profile[i][2] : k._occ;
        ids.push(k._v([profile[i][0], profile[i][1], z0], [0, 0, -1], profile[i][0], profile[i][1], occ));
      }
      for (let i = 0; i < n; i++) k.b.tri(cId, ids[(i + 1) % n], ids[i], k._fam);
    }
    if (capB) {
      const cId = k._v([cx, cy, z1], [0, 0, 1], cx, cy, cOcc);
      const ids = [];
      for (let i = 0; i < n; i++) {
        const occ = profile[i][2] !== undefined ? profile[i][2] : k._occ;
        ids.push(k._v([profile[i][0], profile[i][1], z1], [0, 0, 1], profile[i][0], profile[i][1], occ));
      }
      for (let i = 0; i < n; i++) k.b.tri(cId, ids[i], ids[(i + 1) % n], k._fam);
    }
  }
}

// Crisp axis-aligned box with zero bevel overhead (exact 10 tris if open bottom, 12 if closed).
function sharpBox(k, x0, y0, z0, x1, y1, z1, { bottom = true, top = true, capZ = true, occBot = null, occTop = null } = {}) {
  const ob = occBot !== null ? occBot : k._occ;
  const ot = occTop !== null ? occTop : k._occ;
  const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0;
  // -X (front)
  {
    const n = [-1, 0, 0];
    const i0 = k._v([x0, y0, z0], n, 0, 0, ob);
    const i1 = k._v([x0, y0, z1], n, dz, 0, ob);
    const i2 = k._v([x0, y1, z1], n, dz, dy, ot);
    const i3 = k._v([x0, y1, z0], n, 0, dy, ot);
    k.b.quad(i0, i1, i2, i3, k._fam);
  }
  // +X (back)
  {
    const n = [1, 0, 0];
    const i0 = k._v([x1, y0, z1], n, 0, 0, ob);
    const i1 = k._v([x1, y0, z0], n, dz, 0, ob);
    const i2 = k._v([x1, y1, z0], n, dz, dy, ot);
    const i3 = k._v([x1, y1, z1], n, 0, dy, ot);
    k.b.quad(i0, i1, i2, i3, k._fam);
  }
  // +Y (top)
  if (top) {
    const n = [0, 1, 0];
    const i0 = k._v([x0, y1, z1], n, 0, dz, ot);
    const i1 = k._v([x1, y1, z1], n, dx, dz, ot);
    const i2 = k._v([x1, y1, z0], n, dx, 0, ot);
    const i3 = k._v([x0, y1, z0], n, 0, 0, ot);
    k.b.quad(i0, i1, i2, i3, k._fam);
  }
  // -Y (bottom)
  if (bottom) {
    const n = [0, -1, 0];
    const i0 = k._v([x0, y0, z0], n, 0, 0, ob);
    const i1 = k._v([x1, y0, z0], n, dx, 0, ob);
    const i2 = k._v([x1, y0, z1], n, dx, dz, ob);
    const i3 = k._v([x0, y0, z1], n, 0, dz, ob);
    k.b.quad(i0, i1, i2, i3, k._fam);
  }
  if (capZ) {
    // -Z
    {
      const n = [0, 0, -1];
      const i0 = k._v([x1, y0, z0], n, dx, 0, ob);
      const i1 = k._v([x0, y0, z0], n, 0, 0, ob);
      const i2 = k._v([x0, y1, z0], n, 0, dy, ot);
      const i3 = k._v([x1, y1, z0], n, dx, dy, ot);
      k.b.quad(i0, i1, i2, i3, k._fam);
    }
    // +Z
    {
      const n = [0, 0, 1];
      const i0 = k._v([x0, y0, z1], n, 0, 0, ob);
      const i1 = k._v([x1, y0, z1], n, dx, 0, ob);
      const i2 = k._v([x1, y1, z1], n, dx, dy, ot);
      const i3 = k._v([x0, y1, z1], n, 0, dy, ot);
      k.b.quad(i0, i1, i2, i3, k._fam);
    }
  }
}

// Horizontal wire-rope tension cable spanning Z in [z0, z1] (3-sided for LOD1, 5-sided smooth for LOD0).
function cableZ(k, x, y, r, z0, z1, segs = 3) {
  const S = Math.max(3, segs | 0);
  const prof = [];
  for (let i = 0; i < S; i++) {
    const a = (i / S) * Math.PI * 2;
    const ca = Math.cos(a), sa = Math.sin(a);
    prof.push([x + ca * r, y + sa * r, 0.78 + 0.22 * (0.5 + 0.5 * sa)]);
  }
  extrudeZ(k, prof, z0, z1, { closed: true, smooth: true });
}

// Raised 3D bolt/washer head protruding along -X (track-facing) from xBase to xBase - depth
function boltHeadX(k, xBase, cy, cz, r, depth) {
  sharpBox(k, xBase - depth, cy - r, cz - r, xBase, cy + r, cz + r, { occBot: 0.72, occTop: 1.0 });
}

// Raised 3D anchor bolt nut protruding along +Y from yBase to yBase + height
function boltHeadY(k, cx, yBase, cz, r, height) {
  sharpBox(k, cx - r, yBase, cz - r, cx + r, yBase + height, cz + r, { bottom: false, occBot: 0.76, occTop: 1.0 });
}

// Vertical smooth cylinder at (cx, cz), y in [y0, y1] (used for TecPro hinge knuckles, steel coupling pins, fill caps)
function cylY(k, cx, cz, y0, y1, r, segs = 8, { capTop = true, capBot = false, occBot = 0.65, occTop = 0.96 } = {}) {
  const S = Math.max(5, segs | 0);
  const bRow = new Int32Array(S + 1);
  const tRow = new Int32Array(S + 1);
  for (let j = 0; j <= S; j++) {
    const a = (j / S) * Math.PI * 2;
    const ca = Math.cos(a), sa = Math.sin(a);
    bRow[j] = k._v([cx + ca * r, y0, cz + sa * r], [ca, 0, sa], (j / S) * 2 * Math.PI * r, 0, occBot);
    tRow[j] = k._v([cx + ca * r, y1, cz + sa * r], [ca, 0, sa], (j / S) * 2 * Math.PI * r, y1 - y0, occTop);
  }
  for (let j = 0; j < S; j++) k.b.quad(bRow[j], tRow[j], tRow[j + 1], bRow[j + 1], k._fam);
  if (capTop) {
    const cId = k._v([cx, y1, cz], [0, 1, 0], 0, 0, occTop);
    const rim = new Int32Array(S);
    for (let j = 0; j < S; j++) {
      const a = (j / S) * Math.PI * 2;
      rim[j] = k._v([cx + Math.cos(a) * r, y1, cz + Math.sin(a) * r], [0, 1, 0], Math.cos(a) * r, Math.sin(a) * r, occTop);
    }
    for (let j = 0; j < S; j++) k.b.tri(cId, rim[(j + 1) % S], rim[j], k._fam);
  }
  if (capBot) {
    const cId = k._v([cx, y0, cz], [0, -1, 0], 0, 0, occBot);
    const rim = new Int32Array(S);
    for (let j = 0; j < S; j++) {
      const a = (j / S) * Math.PI * 2;
      rim[j] = k._v([cx + Math.cos(a) * r, y0, cz + Math.sin(a) * r], [0, -1, 0], Math.cos(a) * r, Math.sin(a) * r, occBot);
    }
    for (let j = 0; j < S; j++) k.b.tri(cId, rim[j], rim[(j + 1) % S], k._fam);
  }
}

// Slanted rectangular steel post segment from (x0,y0) to (x1,y1) with width wX (in XY plane) and depth dZ.
function slantedPost(k, x0, y0, x1, y1, wX, dZ, { capTop = false, occBot = 0.78, occTop = 0.96 } = {}) {
  const dx = x1 - x0, dy = y1 - y0;
  const len = Math.hypot(dx, dy) || 1;
  const tx = dx / len, ty = dy / len;
  // Perpendicular in XY pointing roughly +X
  const px = ty, py = -tx;
  const hx = wX * 0.5, hz = dZ * 0.5;

  const p = (t, sx, sz) => [
    x0 + dx * t + px * sx,
    y0 + dy * t + py * sx,
    sz,
  ];
  const quad4 = (a, b, c, d, n, oA, oB) => {
    const i0 = k._v(a, n, 0, 0, oA);
    const i1 = k._v(b, n, dZ, 0, oA);
    const i2 = k._v(c, n, dZ, len, oB);
    const i3 = k._v(d, n, 0, len, oB);
    k.b.quad(i0, i1, i2, i3, k._fam);
  };
  // Track-facing (-perp), Back (+perp), -Z, +Z
  quad4(p(0, -hx, -hz), p(0, -hx, hz), p(1, -hx, hz), p(1, -hx, -hz), [-px, -py, 0], occBot, occTop);
  quad4(p(0, hx, hz), p(0, hx, -hz), p(1, hx, -hz), p(1, hx, hz), [px, py, 0], occBot, occTop);
  quad4(p(0, hx, -hz), p(0, -hx, -hz), p(1, -hx, -hz), p(1, hx, -hz), [0, 0, -1], occBot, occTop);
  quad4(p(0, -hx, hz), p(0, hx, hz), p(1, hx, hz), p(1, -hx, hz), [0, 0, 1], occBot, occTop);
  if (capTop) {
    const i0 = k._v(p(1, -hx, hz), [tx, ty, 0], 0, dZ, occTop);
    const i1 = k._v(p(1, hx, hz), [tx, ty, 0], wX, dZ, occTop);
    const i2 = k._v(p(1, hx, -hz), [tx, ty, 0], wX, 0, occTop);
    const i3 = k._v(p(1, -hx, -hz), [tx, ty, 0], 0, 0, occTop);
    k.b.quad(i0, i1, i2, i3, k._fam);
  }
}

// Flanged structural steel I-beam post from (x0,y0) to (x1,y1): front flange, rear flange, recessed darkened web.
function slantedIBeam(k, x0, y0, x1, y1, depthX, flangeZ, { capTop = false, occBot = 0.72, occTop = 0.96 } = {}) {
  const dx = x1 - x0, dy = y1 - y0;
  const len = Math.hypot(dx, dy) || 1;
  const px = dy / len, py = -dx / len;
  const flT = depthX * 0.22;
  const off = depthX * 0.5 - flT * 0.5;
  // Front flange (-perp)
  slantedPost(k, x0 - px * off, y0 - py * off, x1 - px * off, y1 - py * off, flT, flangeZ, { capTop, occBot, occTop });
  // Rear flange (+perp)
  slantedPost(k, x0 + px * off, y0 + py * off, x1 + px * off, y1 + py * off, flT, flangeZ, { capTop, occBot: occBot * 0.92, occTop: occTop * 0.95 });
  // Recessed central web (darker AO inside the I-beam channels, stopping cleanly at inner flange faces)
  slantedPost(k, x0, y0, x1, y1, depthX - flT * 2.04, flangeZ * 0.26, { capTop: false, occBot: occBot * 0.72, occTop: occTop * 0.78 });
}

// Sculpted stacked-tyre column: flat-tread square-shouldered racing slicks with crisp inter-tyre pinch seams,
// visible chamfered tread shoulder, and deep recessed hollow bore. Optional topCol paints the exposed top tyre tier (FIA white/red)
// while keeping the exact section radius and tread shoulder of the stack tyres underneath.
function tyreStack(k, cx, cz, radius, height, segs, { tiers = 3, hollowTop = true, topCap = true, topCol = null } = {}) {
  const S = Math.max(6, segs | 0);
  const y0 = -0.32;
  const rInner = radius * 0.52;
  const rStack = radius * 0.992;
  const rTopTread = topCol ? radius * 0.978 : rStack;
  const rShoulder = rTopTread * 0.955;
  const rCrown = rTopTread * 0.905;
  const baseCol = k._col ? k._col.slice() : [0.28, 0.28, 0.29];
  // Slightly weathered/scuffed vertical tread shade on painted top tyres so the crisp tread shoulder separates from the flat top sidewall
  const topTreadCol = topCol ? [topCol[0] * 0.88, topCol[1] * 0.88, topCol[2] * 0.88] : null;

  // Build stacked racing-slick profile rings: buried base + `tiers` uniform flat-tread tyres with crisp shoulders & pinch seams
  const ringsY = [y0, 0.0];
  const ringsR = [radius * 0.95, radius * 0.93];
  const ringsOcc = [0.40, 0.54];
  const ringsNy = [0.0, -0.14];
  const ringsRole = [0, 0]; // 0 = base rubber, 1 = painted top tread, 2 = painted top shoulder/sidewall

  const tierH = height / tiers;
  for (let ti = 0; ti < tiers; ti++) {
    const ya = ti * tierH;
    const yb = (ti + 1) * tierH;
    const isTop = ti === tiers - 1;
    const rT = isTop ? rTopTread : rStack;
    const baseOcc = 0.68 + 0.26 * (ti / Math.max(1, tiers - 1));
    // Lower sidewall bevel -> flat vertical racing tread wall (zero balloon bulge) -> crisp upper tread shoulder
    ringsY.push(ya + tierH * 0.14, ya + tierH * 0.26, ya + tierH * 0.78);
    ringsR.push(rT * 0.962, rT, rT);
    ringsOcc.push(baseOcc * 0.80, baseOcc * 0.96, Math.min(0.99, baseOcc * 1.02));
    ringsNy.push(-0.42, 0.0, 0.0);
    ringsRole.push(isTop ? 1 : 0, isTop ? 1 : 0, isTop ? 1 : 0);
    if (!isTop) {
      // Crisp upper shoulder chamfer dropping into deep inter-tyre pinch seam
      ringsY.push(yb);
      ringsR.push(radius * 0.88);
      ringsOcc.push(0.26);
      ringsNy.push(0.0);
      ringsRole.push(0);
    } else {
      // Distinct chamfered top tread shoulder (keeps visible tread shoulder instead of inflated donut curve)
      ringsY.push(height - 0.026, height);
      ringsR.push(rShoulder, rCrown);
      ringsOcc.push(0.88, 0.98);
      ringsNy.push(0.45, 0.95);
      ringsRole.push(1, 2);
    }
  }

  const emitBand = (riA, riB, role) => {
    if (topCol) {
      const col = role === 2 ? topCol : (role === 1 ? topTreadCol : baseCol);
      k.rubber(col, role ? 0.82 : 0.78, 2);
    }
    const yA = ringsY[riA], rA = ringsR[riA], oA = ringsOcc[riA], nyA = ringsNy[riA];
    const yB = ringsY[riB], rB = ringsR[riB], oB = ringsOcc[riB], nyB = ringsNy[riB];
    const rowA = new Int32Array(S + 1);
    const rowB = new Int32Array(S + 1);
    for (let j = 0; j <= S; j++) {
      const a = (j / S) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      const nA = vnorm([ca, nyA, sa], [0, 1, 0]);
      const nB = vnorm([ca, nyB, sa], [0, 1, 0]);
      rowA[j] = k._v([cx + ca * rA, yA, cz + sa * rA], nA, (j / S) * Math.PI * 2 * rA, yA, oA);
      rowB[j] = k._v([cx + ca * rB, yB, cz + sa * rB], nB, (j / S) * Math.PI * 2 * rB, yB, oB);
    }
    for (let j = 0; j < S; j++) {
      k.b.quad(rowA[j], rowB[j], rowB[j + 1], rowA[j + 1], k._fam);
    }
  };

  for (let ri = 0; ri < ringsY.length - 1; ri++) {
    emitBand(ri, ri + 1, topCol ? ringsRole[ri + 1] : 0);
  }

  if (topCap) {
    if (topCol) k.rubber(topCol, 0.80, 2);
    if (hollowTop) {
      // Flat painted racing sidewall annulus from crisp tread shoulder inward to wide realistic wheel bore
      const outer = new Int32Array(S + 1);
      const inner = new Int32Array(S + 1);
      for (let j = 0; j <= S; j++) {
        const a = (j / S) * Math.PI * 2;
        const ca = Math.cos(a), sa = Math.sin(a);
        outer[j] = k._v([cx + ca * rCrown, height, cz + sa * rCrown], [ca * 0.06, 0.998, sa * 0.06], ca * rCrown, sa * rCrown, 0.98);
        inner[j] = k._v([cx + ca * rInner, height - 0.012, cz + sa * rInner], [-ca * 0.14, 0.99, -sa * 0.14], ca * rInner, sa * rInner, 0.56);
      }
      for (let j = 0; j < S; j++) {
        k.b.quad(outer[j], inner[j], inner[j + 1], outer[j + 1], k._fam);
      }
      // Crisp dark rubber wheel-bead lip dropping into deep hollow centre bore
      k.rubber([0.14, 0.14, 0.15], 0.86, 2);
      const innerDk = new Int32Array(S + 1);
      const well = new Int32Array(S + 1);
      for (let j = 0; j <= S; j++) {
        const a = (j / S) * Math.PI * 2;
        const ca = Math.cos(a), sa = Math.sin(a);
        innerDk[j] = k._v([cx + ca * rInner, height - 0.012, cz + sa * rInner], [-ca * 0.30, 0.95, -sa * 0.30], ca * rInner, sa * rInner, 0.36);
        well[j] = k._v([cx + ca * (rInner * 0.93), height - 0.18, cz + sa * (rInner * 0.93)], [-ca, 0.10, -sa], ca * rInner, sa * rInner, 0.14);
      }
      for (let j = 0; j < S; j++) {
        k.b.quad(innerDk[j], well[j], well[j + 1], innerDk[j + 1], k._fam);
      }
      const cIdx = k._v([cx, height - 0.19, cz], [0, 1, 0], 0, 0, 0.10);
      for (let j = 0; j < S; j++) k.b.tri(cIdx, well[j + 1], well[j], k._fam);
    } else {
      const cIdx = k._v([cx, height - 0.06, cz], [0, 1, 0], 0, 0, 0.26);
      const rim = new Int32Array(S);
      for (let j = 0; j < S; j++) {
        const a = (j / S) * Math.PI * 2;
        const ca = Math.cos(a), sa = Math.sin(a);
        rim[j] = k._v([cx + ca * rCrown, height, cz + sa * rCrown], [0, 1, 0], ca * rCrown, sa * rCrown, 0.90);
      }
      for (let j = 0; j < S; j++) k.b.tri(cIdx, rim[(j + 1) % S], rim[j], k._fam);
    }
  }
}

// ---- 1. concrete_wall_2m (L = 2.0 m, x in [0, 0.52], y in [0, 1.08])

function buildConcreteWall(lod) {
  const k = new PropKit(lod, 201);
  const half = 1.0;

  if (lod === 2) {
    // 3-face open-bottom ribbon (6 tris) — weathered cast mineral tone (never sterile chalky grey)
    k.concrete(CONC_FIA, 20, 0.92).occ(0.90);
    extrudeZ(k, [
      [0.52, -0.50, 0.46],
      [0.48, 1.08, 0.94],
      [0.04, 1.08, 0.94],
      [0.00, -0.50, 0.44],
    ], -half + 0.008, half - 0.008);
    return k;
  }

  if (lod === 1) {
    // Chamfered FIA concrete wall (lean for med/low & mid distance) with expansion joints & split painted coping
    const zA = -half + 0.018, zB = half - 0.018;
    k.concrete(CONC_FIA, 20, 0.96).occ(0.92);
    extrudeZ(k, [
      [0.52, -0.55, 0.36],
      [0.52, 0.16, 0.72],
      [0.48, 1.01, 0.94],
      [0.42, 1.08, 0.98],
      [0.10, 1.08, 0.98],
    ], zA, zB, { capA: false, capB: false });
    // Split the actual face rather than layering decals over it. Carry the
    // tyre rub and the paired lifting pockets through to the static mesh.
    extrudeZ(k, [[0.04, 0.92, 0.92], [0.04, 0.48, 0.86]], zA, zB);
    extrudeZ(k, [[0.04, 0.27, 0.78], [0.00, 0.12, 0.60]], zA, zB);
    for (const [a, b] of [[zA, -0.66], [-0.40, 0.40], [0.66, zB]]) {
      extrudeZ(k, [[0, 0.12, 0.60], [0, -0.55, 0.32]], a, b);
    }
    k.concrete(CONC_SCUFF, 0, 0.9).occ(0.78);
    extrudeZ(k, [[0.04, 0.48, 0.87], [0.04, 0.27, 0.74]], zA, zB);
    k.concrete(CONC_STAIN, 0, 0.72).occ(0.34);
    for (const a of [-0.66, 0.40]) {
      const b = a + 0.26;
      extrudeZ(k, [[0, 0.12, 0.44], [0.12, 0.12, 0.19], [0.12, -0.55, 0.12]], a, b);
      for (const z of [a, b]) {
        k.quadFacing([0, -0.55, z], [0.12, -0.55, z], [0.12, 0.12, z], [0, 0.12, z], [0, 0, z === a ? 1 : -1]);
      }
    }
    // Painted FIA off-white top coping bevel (replaces concrete bevel face — zero double faces!)
    k.paint([0.74, 0.74, 0.71], 0.68, 0.42).occ(0.92);
    extrudeZ(k, [
      [0.10, 1.08, 0.98],
      [0.04, 1.01, 0.94],
      [0.04, 0.92, 0.90],
    ], zA, zB, { capA: false, capB: false });
    // Dark precast vertical expansion joint grooves at segment ends (non-overlapping with main body & neighbors)
    k.concrete(CONC_STAIN, 0, 0.76).occ(0.36);
    const jProf = [
      [0.49, 0.02, 0.36],
      [0.44, 1.04, 0.66],
      [0.08, 1.04, 0.66],
      [0.02, 0.02, 0.36],
    ];
    extrudeZ(k, jProf, -half + 0.008, zA);
    extrudeZ(k, jProf, zB, half - 0.008);
    return k;
  }

  // LOD0: Weathered FIA precast concrete barrier with chamfered crown, split rubber scuff & painted coping bands,
  // TRUE recessed forklift/lifting slots with internal steel lifting bars, precast expansion joints, and top alignment hardware!
  const zA = -half + 0.020, zB = half - 0.020;
  k.concrete(CONC_FIA, 20, 0.98).occ(0.94);

  // Upper wall main body (y >= 0.12), split cleanly around the track-facing scuff band (y = 0.27..0.48) and coping bevel (y >= 0.915)
  const upperBackTopProf = [
    [0.52, 0.12, 0.66],
    [0.48, 0.24, 0.80],
    [0.46, 0.99, 0.94],
    [0.40, 1.08, 0.98],
    [0.12, 1.08, 0.98],
  ];
  extrudeZ(k, upperBackTopProf, zA, zB, { capA: false, capB: false });
  // Track face concrete below scuff (0.12..0.27) and above scuff (0.48..0.915)
  extrudeZ(k, [
    [0.049, 0.915, 0.92],
    [0.043, 0.48, 0.86],
  ], zA, zB);
  extrudeZ(k, [
    [0.041, 0.27, 0.78],
    [0.040, 0.22, 0.76],
    [0.00, 0.12, 0.60],
  ], zA, zB);
  // End-cap closure for upper body (single polygon per end, cleanly at zA / zB)
  const upperCapProf = [
    [0.52, 0.12, 0.66],
    [0.48, 0.24, 0.80],
    [0.46, 0.99, 0.94],
    [0.40, 1.08, 0.98],
    [0.12, 1.08, 0.98],
    [0.05, 0.99, 0.94],
    [0.04, 0.22, 0.76],
    [0.00, 0.12, 0.60],
  ];
  // Rubber tire-rub scuff band integrated into track face profile (y = 0.27..0.48 — zero double faces!)
  k.concrete(CONC_SCUFF, 0, 0.90).occ(0.76);
  extrudeZ(k, [
    [0.043, 0.48, 0.88],
    [0.042, 0.38, 0.70],
    [0.041, 0.27, 0.78],
  ], zA, zB);
  // Weathered painted FIA off-white top coping bevel integrated into profile (y = 0.915..1.08 — zero double faces!)
  k.paint([0.74, 0.74, 0.71], 0.68, 0.42).occ(0.92);
  extrudeZ(k, [
    [0.12, 1.08, 0.98],
    [0.05, 0.99, 0.94],
    [0.049, 0.915, 0.88],
  ], zA, zB);
  k.concrete(CONC_FIA, 20, 0.98).occ(0.94);

  // Lower concrete skirt (y in [-0.55, 0.12]) split around the two TRUE recessed forklift/lifting slots at [-0.66..-0.40] and [0.40..0.66]!
  const lowerProf = [
    [0.52, -0.55, 0.32],
    [0.52, 0.12, 0.66],
    [0.00, 0.12, 0.60],
    [0.00, -0.55, 0.30],
  ];
  const slotSpans = [[zA, -0.66], [-0.40, 0.40], [0.66, zB]];
  for (const [za, zb] of slotSpans) {
    extrudeZ(k, lowerProf, za, zb, { capA: za !== zA, capB: zb !== zB });
  }
  // Recessed dark interior pocket behind both lifting slots (floor at y = 0.052 clears track:ground & track:paint cleanly!)
  k.concrete(CONC_STAIN, 0, 0.72).occ(0.28);
  for (const [sa, sb] of [[-0.66, -0.40], [0.40, 0.66]]) {
    extrudeZ(k, [
      [0.52, -0.55, 0.30],
      [0.52, 0.12, 0.50],
      [0.18, 0.12, 0.20],
      [0.18, 0.052, 0.16],
      [0.00, 0.052, 0.28],
      [0.00, -0.55, 0.26],
    ], sa, sb, { capA: false, capB: false });
  }

  // Deep precast elastomeric vertical expansion joint reveals at module ends (non-overlapping with main body or neighbor!)
  k.concrete(CONC_STAIN, 0, 0.80).occ(0.38);
  const jointProf = [
    [0.495, 0.052, 0.38],
    [0.445, 1.045, 0.68],
    [0.075, 1.045, 0.68],
    [0.020, 0.052, 0.38],
  ];
  extrudeZ(k, jointProf, -half + 0.008, zA);
  extrudeZ(k, jointProf, zB, half - 0.008);
  // Subtle cap faces closing upper concrete at zA/zB
  k.concrete(CONC_FIA, 20, 0.98).occ(0.94);
  void upperCapProf;

  // Galvanized steel lifting pins inside both base slots + bolted top alignment dowel plate & pin-and-loop joint hardware
  k.bare(2, 0.54, GALV_MATTE).occ(0.84);
  for (const sc of [-0.53, 0.53]) {
    cableZ(k, 0.10, 0.068, 0.018, sc - 0.12, sc + 0.12, 5);
  }
  // Central top crown steel tie-plate + 4 raised 3D hex anchor bolts
  sharpBox(k, 0.14, 1.08, -0.14, 0.38, 1.106, 0.14, { bottom: false, occBot: 0.68, occTop: 0.92 });
  for (const bx of [0.19, 0.33]) {
    for (const bz of [-0.09, 0.09]) boltHeadY(k, bx, 1.106, bz, 0.016, 0.015);
  }
  // End interlock steel pin-and-loop bridge cleats cleanly inside [zA, zB]
  for (const ez of [-0.90, 0.90]) {
    sharpBox(k, 0.20, 1.08, ez - 0.055, 0.32, 1.102, ez + 0.055, { bottom: false, occBot: 0.62, occTop: 0.88 });
  }
  return k;
}

// ---- 2. pit_wall_2m (L = 2.0 m, x in [-0.30, +0.30], y in [0, 1.08])

function buildPitWall(lod) {
  const k = new PropKit(lod, 202);
  const half = 1.0;

  if (lod === 2) {
    k.concrete(CONC_FIA, 20, 0.90).occ(0.90);
    extrudeZ(k, [
      [0.30, -0.14, 0.46],
      [0.24, 1.08, 0.94],
      [-0.24, 1.08, 0.94],
      [-0.30, -0.14, 0.46],
    ], -half + 0.008, half - 0.008);
    return k;
  }

  if (lod === 1) {
    k.concrete(CONC_FIA, 20, 0.94).occ(0.92);
    const a = -half + 0.010, b = half - 0.010;
    extrudeZ(k, [[0.30, -0.18, 0.38], [0.25, 0.16, 0.74], [0.241, 0.90, 0.89]], a, b);
    extrudeZ(k, [[-0.241, 0.90, 0.89], [-0.25, 0.16, 0.74], [-0.30, -0.18, 0.38]], a, b);
    extrudeZ(k, [[0.19, 1.08, 0.98], [-0.19, 1.08, 0.98]], a, b);
    k.paint([0.74, 0.74, 0.71], 0.64, 0.36);
    extrudeZ(k, [[0.241, 0.90, 0.88], [0.24, 0.99, 0.94], [0.19, 1.08, 0.98]], a, b);
    extrudeZ(k, [[-0.19, 1.08, 0.98], [-0.24, 0.99, 0.94], [-0.241, 0.90, 0.88]], a, b);
    k.bare(2, 0.56, PAL.steelDark).occ(0.74);
    sharpBox(k, 0.142, 1.08, a, 0.186, 1.105, b, { bottom: false, capZ: false });
    return k;
  }

  // LOD0: Symmetrical weathered FIA concrete pit wall with double-sided chamfered toes, recessed drainage/lifting slots
  // (floor raised to y = 0.025 above track:ground), split painted coping shoulders (zero overlapping faces!),
  // non-overlapping expansion joints, fence-mount saddle, and separated telemetry cable duct!
  const zA = -half + 0.020, zB = half - 0.020;
  k.concrete(CONC_FIA, 20, 0.98).occ(0.94);
  // Pit-lane and track concrete side slopes stop cleanly at y = 0.90 where painted coping starts; flat crown spans [-0.19, +0.19]
  extrudeZ(k, [
    [0.30, 0.10, 0.66],
    [0.25, 0.21, 0.80],
    [0.241, 0.90, 0.92],
  ], zA, zB);
  extrudeZ(k, [
    [0.19, 1.08, 0.98],
    [-0.19, 1.08, 0.98],
  ], zA, zB);
  extrudeZ(k, [
    [-0.241, 0.90, 0.92],
    [-0.25, 0.21, 0.80],
    [-0.30, 0.10, 0.66],
  ], zA, zB);

  // Double-sided weathered FIA off-white coping shoulders integrated cleanly into wall profile (y = 0.90..1.08 — zero double faces!)
  k.paint([0.74, 0.74, 0.71], 0.64, 0.36).occ(0.92);
  extrudeZ(k, [
    [0.241, 0.90, 0.88],
    [0.24, 0.99, 0.94],
    [0.19, 1.08, 0.98],
  ], zA, zB);
  extrudeZ(k, [
    [-0.19, 1.08, 0.98],
    [-0.24, 0.99, 0.94],
    [-0.241, 0.90, 0.88],
  ], zA, zB);

  // Lower base split cleanly around twin double-sided drainage/forklift slots at [-0.62..-0.42] and [0.42..0.62]
  k.concrete(CONC_FIA, 20, 0.98).occ(0.94);
  const lowerProf = [
    [0.30, -0.18, 0.36],
    [0.30, 0.10, 0.66],
    [-0.30, 0.10, 0.66],
    [-0.30, -0.18, 0.36],
  ];
  for (const [za, zb] of [[zA, -0.62], [-0.42, 0.42], [0.62, zB]]) {
    extrudeZ(k, lowerProf, za, zb, { capA: za !== zA, capB: zb !== zB });
  }
  // Drainage slot floors raised to y = 0.052 (52 mm clear of track:ground and 18+ mm clear of track:paint!)
  k.concrete(CONC_STAIN, 0, 0.70).occ(0.30);
  for (const [sa, sb] of [[-0.62, -0.42], [0.42, 0.62]]) {
    extrudeZ(k, [
      [0.30, -0.18, 0.32],
      [0.30, 0.052, 0.34],
      [0.14, 0.052, 0.18],
      [0.14, 0.10, 0.22],
      [-0.14, 0.10, 0.22],
      [-0.14, 0.052, 0.18],
      [-0.30, 0.052, 0.34],
      [-0.30, -0.18, 0.32],
    ], sa, sb);
  }

  // Deep precast expansion joint reveals at module ends (inset from ±half and stopping cleanly at zA / zB)
  k.concrete(CONC_STAIN, 0, 0.78).occ(0.40);
  const jointProf = [
    [0.275, 0.052, 0.40],
    [0.225, 1.045, 0.70],
    [-0.225, 1.045, 0.70],
    [-0.275, 0.052, 0.40],
  ];
  extrudeZ(k, jointProf, -half + 0.008, zA);
  extrudeZ(k, jointProf, zB, half - 0.008);

  // Top pit-wall galvanized fence-mount anchor saddle + 4 hex bolts + separated longitudinal cable-tray rail
  k.bare(2, 0.54, GALV_MATTE).occ(0.86);
  sharpBox(k, -0.125, 1.08, -0.15, 0.125, 1.106, 0.15, { bottom: false, occBot: 0.70, occTop: 0.92 });
  for (const bx of [-0.085, 0.085]) {
    for (const bz of [-0.10, 0.10]) boltHeadY(k, bx, 1.106, bz, 0.015, 0.014);
  }
  // Recessed dark anodized telemetry cable duct shifted cleanly outside the anchor saddle (x = 0.142..0.186)
  k.bare(2, 0.56, PAL.steelDark).occ(0.74);
  sharpBox(k, 0.142, 1.08, -half + 0.025, 0.186, 1.102, half - 0.025, { bottom: false, capZ: false });
  return k;
}

// ---- 3. armco_2rail_4m (L = 4.0 m, x in [0, 0.28], y in [0, 0.87])

// Authentic corrugated W-beam cross-section profile (CCW viewed from +Z, front faces -X).
// xShift allows overlapping outer lap-splice rail sections cleanly forward by a few mm.
function wBeamProfile(yLo, yHi, detailed, xShift = 0) {
  const h = yHi - yLo;
  if (!detailed) {
    return [
      [0.085 + xShift, yLo, 0.62],
      [0.085 + xShift, yHi, 0.88],
      [0.010 + xShift, yHi - h * 0.14, 0.98],
      [0.055 + xShift, yLo + h * 0.50, 0.62],
      [0.010 + xShift, yLo + h * 0.14, 0.94],
    ];
  }
  // 11-point razor-sharp FIA corrugated W-beam profile catching bright upper/lower crown highlights & deep valley AO
  return [
    [0.088 + xShift, yLo + h * 0.04, 0.56],
    [0.088 + xShift, yHi - h * 0.04, 0.78],
    [0.054 + xShift, yHi, 0.96],
    [0.012 + xShift, yHi - h * 0.11, 1.00],
    [0.000 + xShift, yHi - h * 0.22, 1.00],
    [0.020 + xShift, yHi - h * 0.34, 0.84],
    [0.072 + xShift, yLo + h * 0.50, 0.46], // deep crisp central corrugation valley
    [0.020 + xShift, yLo + h * 0.34, 0.86],
    [0.000 + xShift, yLo + h * 0.22, 0.98],
    [0.012 + xShift, yLo + h * 0.11, 0.92],
    [0.054 + xShift, yLo, 0.68],
  ];
}

// Emit one overlapping W-beam rail with real lap-splice step + 6 dome-head splice bolts + 2 valley post bolts
function emitWBeamRail(k, yLo, yHi, half) {
  const ym = 0.5 * (yLo + yHi);
  const h = yHi - yLo;
  // Trailing sheet [-half, +0.07] and overlapping leading sheet [-0.07, +half] stepped cleanly by 8 mm!
  // Matte-satin galvanized zinc (rough 0.56) prevents mirror-cyan sky glare at TV broadcast angles
  k.bare(2, 0.56, GALV_MATTE).occ(0.92);
  extrudeZ(k, wBeamProfile(yLo, yHi, true, 0.0), -half, 0.05, { closed: true });
  extrudeZ(k, wBeamProfile(yLo, yHi, true, -0.008), -0.06, half, { closed: true, capA: true });

  // 3D galvanized dome-head splice bolts (2 columns x 3 rows at lap joint z = -0.035, +0.025) + central valley post bolts
  k.bare(4, 0.42, PAL.steelLight).occ(0.94);
  for (const bz of [-0.038, 0.028]) {
    boltHeadX(k, -0.008, yHi - h * 0.22, bz, 0.012, 0.012);
    boltHeadX(k, 0.064, ym, bz, 0.012, 0.014);
    boltHeadX(k, -0.008, yLo + h * 0.22, bz, 0.012, 0.012);
  }
  // Post-mounting carriage bolts seated inside the W-beam central trough at z = -1.0, +1.0
  for (const pz of [-1.0, 1.0]) {
    boltHeadX(k, 0.066, ym, pz, 0.015, 0.016);
  }
}

function buildArmco2Rail(lod) {
  const k = new PropKit(lod, 203);
  const half = 2.0;

  if (lod === 2) {
    k.bare(2, 0.62, GALV_MATTE).occ(0.86);
    extrudeZ(k, [
      [0.18, -0.22, 0.44],
      [0.16, 0.84, 0.88],
      [0.00, 0.84, 0.90],
      [0.00, -0.22, 0.48],
    ], -half, half);
    return k;
  }

  if (lod === 1) {
    k.bare(2, 0.58, GALV_MATTE).occ(0.90);
    extrudeZ(k, wBeamProfile(0.14, 0.45, false), -half, half, { closed: true });
    extrudeZ(k, wBeamProfile(0.51, 0.82, false), -half, half, { closed: true });
    k.bare(2, 0.58, GALV_POST).occ(0.82);
    for (const pz of [-1.0, 1.0]) {
      sharpBox(k, 0.12, -0.75, pz - 0.045, 0.27, 0.87, pz + 0.045, { bottom: false, occBot: 0.46, occTop: 0.90 });
    }
    k.paint(PAL.offWhite, 0.38, 0.14).occ(0.96);
    sharpBox(k, 0.165, 0.87, 0.96, 0.235, 0.96, 1.04, { bottom: false });
    k.paint([0.82, 0.34, 0.08], 0.36, 0.12);
    extrudeZ(k, [[0.158, 0.948], [0.158, 0.885]], 0.968, 1.032);
    return k;
  }

  // LOD0: 2 sharp corrugated W-beam rails with real lap-splice overlap & 3D dome-head bolts
  //       + 2 flanged steel I-beam posts + offset C-channel spacer blockouts + reflective top delineator marker!
  emitWBeamRail(k, 0.14, 0.45, half);
  emitWBeamRail(k, 0.51, 0.82, half);

  // Flanged I-beam posts + C-channel offset spacer blockouts at FIA 2.0 m spacing (z = -1.0, +1.0)
  for (const pz of [-1.0, 1.0]) {
    k.bare(2, 0.56, GALV_POST).occ(0.86);
    // True 3-part flanged I-beam post (front flange, rear flange, recessed darkened web)
    sharpBox(k, 0.155, -0.75, pz - 0.055, 0.182, 0.87, pz + 0.055, { bottom: false, occBot: 0.42, occTop: 0.90 });
    sharpBox(k, 0.248, -0.75, pz - 0.055, 0.275, 0.87, pz + 0.055, { bottom: false, occBot: 0.38, occTop: 0.86 });
    sharpBox(k, 0.182, -0.75, pz - 0.015, 0.248, 0.865, pz + 0.015, { bottom: false, top: false, occBot: 0.32, occTop: 0.72 });

    // Lower & upper offset C-channel spacer blockouts with top/bottom return lips connecting post to W-beam valley
    k.bare(2, 0.56, GALV_MATTE).occ(0.82);
    for (const [by0, by1] of [[0.18, 0.41], [0.55, 0.78]]) {
      sharpBox(k, 0.072, by0, pz - 0.044, 0.158, by1, pz + 0.044, { occBot: 0.60, occTop: 0.80 });
      // Spacer-to-post flange bolt heads on side
      sharpBox(k, 0.152, by0 + 0.08, pz - 0.062, 0.190, by1 - 0.08, pz + 0.062, { occBot: 0.70, occTop: 0.86 });
    }
  }

  // FIA reflective orange/white post-top delineator cap on z = +1.0 (helps read barrier line cleanly at speed)
  k.paint(PAL.offWhite, 0.38, 0.14).occ(0.96);
  sharpBox(k, 0.165, 0.87, 0.96, 0.235, 0.96, 1.04, { bottom: false });
  k.paint([0.82, 0.34, 0.08], 0.36, 0.12).occ(0.98);
  sharpBox(k, 0.158, 0.885, 0.968, 0.170, 0.948, 1.032, { bottom: false });
  return k;
}

// ---- 4. guardrail_3rail_4m (L = 4.0 m, x in [0, 0.28], y in [0, 1.10])

function buildGuardrail3Rail(lod) {
  const k = new PropKit(lod, 204);
  const half = 2.0;

  if (lod === 2) {
    k.bare(2, 0.62, GALV_MATTE).occ(0.86);
    extrudeZ(k, [
      [0.18, -0.22, 0.44],
      [0.16, 1.06, 0.88],
      [0.00, 1.06, 0.90],
      [0.00, -0.22, 0.48],
    ], -half, half);
    return k;
  }

  if (lod === 1) {
    k.bare(2, 0.58, GALV_MATTE).occ(0.90);
    extrudeZ(k, wBeamProfile(0.10, 0.37, false), -half, half, { closed: true });
    extrudeZ(k, wBeamProfile(0.42, 0.69, false), -half, half, { closed: true });
    extrudeZ(k, wBeamProfile(0.74, 1.01, false), -half, half, { closed: true });
    k.bare(2, 0.58, GALV_POST).occ(0.82);
    for (const pz of [-1.0, 1.0]) {
      sharpBox(k, 0.12, -0.65, pz - 0.045, 0.27, 1.10, pz + 0.045, { bottom: false, occBot: 0.46, occTop: 0.90 });
    }
    return k;
  }

  // LOD0: 3 full corrugated W-beam rails (Monaco / street standard) with lap-splice overlaps & 3D dome-head bolts
  //       + flanged H-beam steel posts + 3 offset spacer blockouts + bolted asphalt base plates w/ 4 anchor nuts!
  emitWBeamRail(k, 0.10, 0.37, half);
  emitWBeamRail(k, 0.42, 0.69, half);
  emitWBeamRail(k, 0.74, 1.01, half);

  for (const pz of [-1.0, 1.0]) {
    k.bare(2, 0.56, GALV_POST).occ(0.86);
    // Flanged H-beam street post (front flange, rear flange, recessed central web)
    sharpBox(k, 0.150, -0.65, pz - 0.060, 0.178, 1.10, pz + 0.060, { bottom: false, occBot: 0.40, occTop: 0.92 });
    sharpBox(k, 0.252, -0.65, pz - 0.060, 0.280, 1.10, pz + 0.060, { bottom: false, occBot: 0.38, occTop: 0.86 });
    sharpBox(k, 0.178, -0.65, pz - 0.016, 0.252, 1.095, pz + 0.016, { bottom: false, top: false, occBot: 0.32, occTop: 0.72 });

    // Bolted street-asphalt anchor base plate + 4 raised 3D hex anchor bolts
    k.bare(2, 0.56, GALV_MATTE).occ(0.84);
    sharpBox(k, 0.055, 0.0, pz - 0.125, 0.315, 0.032, pz + 0.125, { bottom: false, occBot: 0.48, occTop: 0.86 });
    for (const bx of [0.095, 0.275]) {
      for (const bz of [pz - 0.085, pz + 0.085]) boltHeadY(k, bx, 0.032, bz, 0.015, 0.018);
    }

    // Individual offset spacer blockouts behind all 3 corrugated rails
    for (const [by0, by1] of [[0.14, 0.33], [0.46, 0.65], [0.78, 0.97]]) {
      sharpBox(k, 0.072, by0, pz - 0.044, 0.154, by1, pz + 0.044, { occBot: 0.60, occTop: 0.82 });
    }
  }
  return k;
}

// ---- 5. tecpro_2m4 (L = 2.4 m, x in [0, 0.96], y in [0, 1.05])

const TECPRO_RED = [0.76, 0.13, 0.12];
const TECPRO_WHITE = [0.85, 0.85, 0.83];

function buildTecpro(lod) {
  const k = new PropKit(lod, 205);

  if (lod === 2) {
    // Two simple alternating red/white blocks (open bottom, 12 tris total)
    const prof = [
      [0.96, -0.35, 0.58],
      [0.92, 1.05, 0.96],
      [0.02, 1.05, 0.98],
      [0.00, -0.35, 0.60],
    ];
    k.plastic(TECPRO_RED, 0.36, 0.55).occ(0.94);
    extrudeZ(k, prof, -1.20, 0.0);
    k.plastic(TECPRO_WHITE, 0.36, 0.55).occ(0.94);
    extrudeZ(k, prof, 0.0, 1.20);
    return k;
  }

  if (lod === 1) {
    // Convex end caps need only four triangles. Spend the saved geometry
    // on the twin tension straps and clasps that define the track face.
    const prof = [
      [0.96, -0.35, 0.48],
      [0.96, 0.96, 0.92],
      [0.86, 1.05, 1.00],
      [0.10, 1.05, 1.00],
      [0.00, 0.96, 0.94],
      [0.00, 0.744, 0.80],
    ];
    for (const [col, a, b] of [[TECPRO_RED, -1.19, -0.01], [TECPRO_WHITE, 0.01, 1.19]]) {
      k.plastic(col, 0.34, 0.62).occ(0.94);
      extrudeZ(k, prof, a, b);
      extrudeZ(k, [[0, 0.676, 0.90], [0, 0.344, 0.84]], a, b);
      extrudeZ(k, [[0, 0.276, 0.80], [0, -0.35, 0.52]], a, b);
      k.occ(0.65);
      for (const z of [a, b]) {
        const n = [0, 0, z === a ? -1 : 1];
        k.quadFacing([0, -0.35, z], [0.96, -0.35, z], [0.96, 0.96, z], [0, 0.96, z], n);
        k.quadFacing([0, 0.96, z], [0.96, 0.96, z], [0.86, 1.05, z], [0.10, 1.05, z], n);
      }
    }
    for (const y of [0.31, 0.71]) {
      k.rubber(PAL.graphite, 0.60, 0).occ(0.78);
      extrudeZ(k, [[0, y + 0.034], [0, y - 0.034]], -1.20, 1.20);
      k.bare(4, 0.28, PAL.alu).occ(0.96);
      extrudeZ(k, [[-0.008, y + 0.044], [-0.008, y - 0.044]], -0.068, 0.068);
    }
    return k;
  }

  // LOD0: High-detail rotomoulded FIA TecPro polyethylene blocks with deep horizontal strap channels,
  // moulded vertical stiffening ribs, interleaved vertical hinge knuckles + galvanized steel coupling pins,
  // woven black nylon straps with metallic ratchet tension buckles, circular fill-cap ports & rubber scuffs!
  const prof = [
    [0.96, -0.35, 0.38],
    [0.96, 0.94, 0.90],
    [0.85, 1.05, 1.00],
    [0.11, 1.05, 1.00],
    [0.00, 0.94, 0.96],
    [0.00, 0.79, 0.96],
    [0.068, 0.75, 0.56], // deep upper recessed strap channel
    [0.068, 0.67, 0.56],
    [0.00, 0.63, 0.95],
    [0.00, 0.39, 0.92],
    [0.068, 0.35, 0.54], // deep lower recessed strap channel
    [0.068, 0.27, 0.54],
    [0.00, 0.23, 0.88],
    [0.00, -0.35, 0.42],
  ];

  const blocks = [
    { col: TECPRO_RED, z0: -1.165, z1: -0.035, zMid: -0.60 },
    { col: TECPRO_WHITE, z0: 0.035, z1: 1.165, zMid: 0.60 },
  ];
  for (const bl of blocks) {
    k.plastic(bl.col, 0.30, 0.78).occ(0.96);
    extrudeZ(k, prof, bl.z0, bl.z1, { capA: true, capB: true });

    // Moulded vertical structural stiffening ribs across front face (3 per block, interrupted cleanly by strap channels)
    for (const rz of [bl.zMid - 0.30, bl.zMid, bl.zMid + 0.30]) {
      sharpBox(k, -0.018, 0.04, rz - 0.038, 0.012, 0.22, rz + 0.038, { bottom: false, occBot: 0.68, occTop: 0.92 });
      sharpBox(k, -0.018, 0.40, rz - 0.038, 0.012, 0.62, rz + 0.038, { occBot: 0.82, occTop: 0.96 });
      sharpBox(k, -0.018, 0.80, rz - 0.038, 0.012, 0.94, rz + 0.038, { occBot: 0.88, occTop: 0.98 });
      // Matching moulded top deck stiffening flutes
      sharpBox(k, 0.14, 1.045, rz - 0.034, 0.34, 1.066, rz + 0.034, { bottom: false, occBot: 0.86, occTop: 1.0 });
      sharpBox(k, 0.62, 1.045, rz - 0.034, 0.82, 1.066, rz + 0.034, { bottom: false, occBot: 0.86, occTop: 1.0 });
    }
  }

  // Interleaving rotomoulded hinge knuckles at the module joints (z = 0 and z = -1.20/+1.20)
  k.plastic(TECPRO_RED, 0.32, 0.65).occ(0.86);
  cylY(k, 0.48, 0.0, 0.10, 0.36, 0.078, 8, { capTop: true, capBot: true });
  cylY(k, 0.48, 0.0, 0.68, 0.94, 0.078, 8, { capTop: true, capBot: true });
  k.plastic(TECPRO_WHITE, 0.32, 0.65).occ(0.86);
  cylY(k, 0.48, 0.0, 0.38, 0.66, 0.078, 8, { capTop: true, capBot: true });
  // Vertical galvanized steel interlocking coupling pin passing through all knuckles + top drop-pin collar
  k.bare(2, 0.36, PAL.galv).occ(0.94);
  cylY(k, 0.48, 0.0, 0.04, 1.09, 0.028, 6, { capTop: true });
  sharpBox(k, 0.43, 1.07, -0.055, 0.53, 1.11, 0.055, { bottom: false });
  // End-joint coupling pin at z = -1.185 (clears adjacent module's +1.20 boundary cleanly)
  cylY(k, 0.48, -1.185, 0.04, 1.09, 0.025, 6, { capTop: true });

  // Heavy-duty black woven nylon tensioning straps seated cleanly inside upper & lower recessed channels
  k.rubber(PAL.graphite, 0.60, 0).occ(0.76);
  for (const sy of [0.31, 0.71]) {
    extrudeZ(k, [
      [0.976, sy - 0.034, 0.68],
      [0.976, sy + 0.034, 0.78],
      [0.018, sy + 0.034, 0.84],
      [0.018, sy - 0.034, 0.74],
    ], -1.20, 1.20, { closed: true });
  }
  // Brushed stainless ratchet tension buckles clamping both straps across the block faces & centre joint
  k.bare(4, 0.28, PAL.alu).occ(0.96);
  for (const sy of [0.31, 0.71]) {
    for (const bz of [-1.12, 0.0]) {
      sharpBox(k, 0.002, sy - 0.044, bz - 0.068, 0.052, sy + 0.044, bz + 0.068, { occBot: 0.76, occTop: 0.98 });
      // Ratchet lever arm catch
      sharpBox(k, -0.008, sy - 0.020, bz - 0.042, 0.006, sy + 0.020, bz + 0.042, { occBot: 0.82, occTop: 1.0 });
    }
  }

  // Moulded circular recessed water/foam fill-cap collars + dark central screw plugs on both block tops
  for (const fz of [-0.60, 0.60]) {
    k.plastic(PAL.charcoal, 0.44, 0.22).occ(0.76);
    cylY(k, 0.48, fz, 1.045, 1.078, 0.095, 8, { capTop: true });
    k.rubber(PAL.graphite, 0.64, 0).occ(0.45);
    cylY(k, 0.48, fz, 1.072, 1.084, 0.062, 8, { capTop: true });
  }
  return k;
}

// ---- 6. tyre_wall_2m4 (L = 2.4 m, x in [0, 1.06], y in [0, 0.96])

function buildTyreWall(lod) {
  const k = new PropKit(lod, 206);
  const TYRE_RUB = [0.30, 0.30, 0.31];
  const TYRE_BACK = [0.25, 0.25, 0.26];
  const TYRE_WHT = [0.78, 0.77, 0.74];
  const TYRE_RED = [0.68, 0.14, 0.14];
  const BELT_SLATE = [0.24, 0.24, 0.25];

  if (lod === 2) {
    k.rubber(TYRE_RUB, 0.78, 2).occ(0.88);
    extrudeZ(k, [
      [1.04, -0.32, 0.48],
      [1.00, 0.96, 0.92],
      [0.02, 0.96, 0.94],
      [0.00, -0.32, 0.54],
    ], -1.20, 1.20);
    return k;
  }

  if (lod === 1) {
    // Conveyor apron across front + 3 clean 6-sided front tyre columns with painted FIA white/red top read (52 tris)
    k.rubber(BELT_SLATE, 0.70, 1).occ(0.88);
    extrudeZ(k, [
      [0.06, 0.56, 0.94],
      [0.00, 0.56, 0.92],
      [0.00, -0.30, 0.52],
    ], -1.20, 1.20);
    const cols1 = [TYRE_WHT, TYRE_RED, TYRE_WHT];
    const tzs1 = [-0.80, 0.0, 0.80];
    for (let ci = 0; ci < 3; ci++) {
      const tz = tzs1[ci];
      k.rubber(cols1[ci], 0.80, 2).occ(0.92);
      const S = 6, r = 0.38, cx = 0.44, h = 0.96;
      const bRow = new Int32Array(S + 1);
      const tRow = new Int32Array(S + 1);
      for (let j = 0; j <= S; j++) {
        const a = (j / S) * Math.PI * 2;
        const ca = Math.cos(a), sa = Math.sin(a);
        bRow[j] = k._v([cx + ca * r, -0.32, tz + sa * r], [ca, 0.1, sa], j, 0, 0.50);
        tRow[j] = k._v([cx + ca * r, h, tz + sa * r], [ca, 0.1, sa], j, h, 0.94);
      }
      for (let j = 0; j < S; j++) k.b.quad(bRow[j], tRow[j], tRow[j + 1], bRow[j + 1], k._fam);
      const topIds = [];
      for (let j = 0; j < S; j++) {
        const a = (j / S) * Math.PI * 2;
        topIds.push(k._v([cx + Math.cos(a) * r, h, tz + Math.sin(a) * r], [0, 1, 0], Math.cos(a), Math.sin(a), 0.84));
      }
      for (let j = 1; j < S - 1; j++) k.b.tri(topIds[0], topIds[j + 1], topIds[j], k._fam);
    }
    return k;
  }

  // LOD0: High-effort sculptural FIA tyre wall:
  //   - Mid-height deeply scalloped conveyor-belt impact band (y in [0.08, 0.64], depth 0..0.112 m) with
  //     crisp weathered white FIA safety stencil band hugging the belt curve so it reads unmistakably even in shade
  //   - Compact weathered galvanized steel vertical retaining clamp bars + twin washers & hex bolts per column
  //   - 3 front 10-sided stacked 3-tier racing tyre columns with alternating FIA painted white/red/white top tyres
  //     (dark charcoal hollow bores + lifted weathered rubber lower tiers so individual tyres separate cleanly in shade)
  //   - 2 staggered back-row 8-sided 2-tier dusty-rubber tyre stacks filling full 1.06 m FIA depth
  k.rubber(BELT_SLATE, 0.62, 1).occ(0.92);
  const segB = 12;
  const beltPts = [];
  for (let i = 0; i <= segB; i++) {
    const z = -1.20 + (i / segB) * 2.40;
    // Deep cosine scallop hugging the 3 front tyre stacks at z = -0.80, 0.0, +0.80 (period = 0.80 m)
    const phase = (z / 0.80) * Math.PI * 2;
    const x = 0.056 - 0.056 * Math.cos(phase); // 0.0 at tyre crests, 0.112 m deep in valleys between columns
    beltPts.push([x, z]);
  }
  const beltY0 = 0.08, beltY1 = 0.56, beltT = 0.022;
  for (let i = 0; i < segB; i++) {
    const [xA, zA] = beltPts[i], [xB, zB] = beltPts[i + 1];
    const dz = zB - zA, dx = xB - xA;
    const len = Math.hypot(dx, dz) || 1;
    const nx = -dz / len, nz = dx / len;
    // Front conveyor belt face (track-facing)
    const f0 = k._v([xA, beltY0, zA], [nx, 0, nz], zA + 1.2, beltY0, 0.68);
    const f1 = k._v([xB, beltY0, zB], [nx, 0, nz], zB + 1.2, beltY0, 0.68);
    const f2 = k._v([xB, beltY1, zB], [nx, 0, nz], zB + 1.2, beltY1, 0.96);
    const f3 = k._v([xA, beltY1, zA], [nx, 0, nz], zA + 1.2, beltY1, 0.96);
    k.b.quad(f0, f1, f2, f3, k._fam);
    // Thick beveled rubber top edge of mid-height belt
    const t0 = k._v([xA, beltY1, zA], [0, 1, 0], zA + 1.2, 0, 0.96);
    const t1 = k._v([xB, beltY1, zB], [0, 1, 0], zB + 1.2, 0, 0.96);
    const t2 = k._v([xB + beltT, beltY1, zB], [0, 1, 0], zB + 1.2, beltT, 0.74);
    const t3 = k._v([xA + beltT, beltY1, zA], [0, 1, 0], zA + 1.2, beltT, 0.74);
    k.b.quad(t0, t1, t2, t3, k._fam);
    // Bottom rubber edge soffit revealing lower tyre crown underneath
    const b0 = k._v([xA + beltT, beltY0, zA], [0, -1, 0], zA + 1.2, beltT, 0.50);
    const b1 = k._v([xB + beltT, beltY0, zB], [0, -1, 0], zB + 1.2, beltT, 0.50);
    const b2 = k._v([xB, beltY0, zB], [0, -1, 0], zB + 1.2, 0, 0.60);
    const b3 = k._v([xA, beltY0, zA], [0, -1, 0], zA + 1.2, 0, 0.60);
    k.b.quad(b0, b1, b2, b3, k._fam);
  }

  // Painted weathered FIA horizontal safety band hugging the scalloped belt (breaks up dark belt silhouette in shade)
  const bandY0 = 0.25, bandY1 = 0.39;
  for (let i = 0; i < segB; i++) {
    const [xA, zA] = beltPts[i], [xB, zB] = beltPts[i + 1];
    const dz = zB - zA, dx = xB - xA;
    const len = Math.hypot(dx, dz) || 1;
    const nx = -dz / len, nz = dx / len;
    const isRedDash = (i === 5 || i === 6);
    k.paint(isRedDash ? TYRE_RED : TYRE_WHT, 0.74, 0.35).occ(0.92);
    const s0 = k._v([xA + nx * 0.005, bandY0, zA + nz * 0.005], [nx, 0, nz], zA + 1.2, bandY0, 0.88);
    const s1 = k._v([xB + nx * 0.005, bandY0, zB + nz * 0.005], [nx, 0, nz], zB + 1.2, bandY0, 0.88);
    const s2 = k._v([xB + nx * 0.005, bandY1, zB + nz * 0.005], [nx, 0, nz], zB + 1.2, bandY1, 0.94);
    const s3 = k._v([xA + nx * 0.005, bandY1, zA + nz * 0.005], [nx, 0, nz], zA + 1.2, bandY1, 0.94);
    k.b.quad(s0, s1, s2, s3, k._fam);
  }

  // Compact weathered galvanized steel clamping plates + twin washers & hex bolt heads at each front tyre column
  for (const cz of [-0.80, 0.0, 0.80]) {
    k.bare(2, 0.48, [0.58, 0.60, 0.63]).occ(0.92);
    sharpBox(k, -0.012, 0.12, cz - 0.026, 0.014, 0.53, cz + 0.026, { occBot: 0.72, occTop: 0.96 });
    k.bare(4, 0.38, [0.72, 0.74, 0.76]).occ(0.98);
    for (const by of [0.20, 0.45]) {
      sharpBox(k, -0.017, by - 0.026, cz - 0.026, -0.008, by + 0.026, cz + 0.026, { occBot: 0.80, occTop: 0.98 });
      boltHeadX(k, -0.017, by, cz, 0.014, 0.014);
    }
  }

  // 3 front-row 10-sided stacked 3-tier racing tyre columns with alternating FIA painted white/red/white top tyres
  const frontCols = [
    { z: -0.80, topCol: TYRE_WHT },
    { z:  0.00, topCol: TYRE_RED },
    { z:  0.80, topCol: TYRE_WHT },
  ];
  for (const fc of frontCols) {
    k.rubber(TYRE_RUB, 0.78, 2).occ(0.96);
    tyreStack(k, 0.415, fc.z, 0.392, 0.96, 10, { tiers: 3, hollowTop: true, topCap: true, topCol: fc.topCol });
  }
  // 2 staggered back-row 8-sided stacked 2-tier dusty-rubber tyre columns filling full 1.06 m FIA depth
  k.rubber(TYRE_BACK, 0.80, 2).occ(0.90);
  for (const tz of [-0.40, 0.40]) {
    tyreStack(k, 0.73, tz, 0.34, 0.94, 8, { tiers: 2, hollowTop: true, topCap: true });
  }
  return k;
}

// ---- Shared woven catch-fence sheet builder (exact meter UVs, FAM.FENCE)

function emitFencePanels(k, halfL, xLo, yLo, xMid, yMid, xTop, yTop, pitchMm = 56, cableCm = 55) {
  const lenZ = halfL * 2;
  const h1 = Math.hypot(xMid - xLo, yMid - yLo);
  const h2 = Math.hypot(xTop - xMid, yTop - yMid);
  // Dark weathered galvanized wire tone prevents icy sky-blue fence glare against grass & tarmac
  k.fenceMesh(FENCE_WIRE, pitchMm, cableCm).occ(0.84);
  // Lower vertical panel (track-facing normal -X)
  {
    const nx = -(yMid - yLo) / (h1 || 1), ny = (xMid - xLo) / (h1 || 1);
    const i0 = k._v([xLo, yLo, -halfL], [nx, ny, 0], 0, 0, 0.84);
    const i1 = k._v([xLo, yLo, halfL], [nx, ny, 0], lenZ, 0, 0.84);
    const i2 = k._v([xMid, yMid, halfL], [nx, ny, 0], lenZ, h1, 0.88);
    const i3 = k._v([xMid, yMid, -halfL], [nx, ny, 0], 0, h1, 0.88);
    k.b.quad(i0, i1, i2, i3, k._fam);
  }
  // Upper canted overhang panel leaning inward over the track (-X)
  if (h2 > 0.02) {
    const nx = -(yTop - yMid) / (h2 || 1), ny = (xTop - xMid) / (h2 || 1);
    const i0 = k._v([xMid, yMid, -halfL], [nx, ny, 0], 0, h1, 0.88);
    const i1 = k._v([xMid, yMid, halfL], [nx, ny, 0], lenZ, h1, 0.88);
    const i2 = k._v([xTop, yTop, halfL], [nx, ny, 0], lenZ, h1 + h2, 0.90);
    const i3 = k._v([xTop, yTop, -halfL], [nx, ny, 0], 0, h1 + h2, 0.90);
    k.b.quad(i0, i1, i2, i3, k._fam);
  }
}

// Lightweight 3-sided open triangular-prism fence post for LOD2 (6 tris total)
function emitLod2FencePost(k, x0, y0, x1, y1, x2, y2, r) {
  k.bare(2, 0.56, GALV_POST).occ(0.86);
  const xt = 0.55 * x1 + 0.45 * x2;
  const p00 = [x0 - r, y0, 0], p01 = [x0 + r * 0.7, y0, -r], p02 = [x0 + r * 0.7, y0, r];
  const p10 = [xt - r, y2, 0], p11 = [xt + r * 0.7, y2, -r], p12 = [xt + r * 0.7, y2, r];
  k.quadFacing(p01, p00, p10, p11, [-0.5, 0, -0.86]);
  k.quadFacing(p00, p02, p12, p10, [-0.5, 0, 0.86]);
  k.quadFacing(p02, p01, p11, p12, [1, 0, 0]);
}

// Emit one horizontal braided steel tension cable (5-sided smooth) + 3D bolted U-saddle clamp tying it to the post
function emitClampedCable(k, xCable, yCable, rCable, half, postFrontX) {
  k.bare(4, 0.42, PAL.steelLight).occ(0.90);
  cableZ(k, xCable, yCable, rCable, -half + 0.004, half - 0.004, 5);
  // 3D galvanized U-saddle clamp bracket terminating cleanly at postFrontX (no overlap into I-beam flange!)
  k.bare(2, 0.54, GALV_MATTE).occ(0.84);
  const clampFront = xCable - rCable * 1.45;
  const clampBack = Math.min(postFrontX, xCable + rCable * 0.9);
  sharpBox(k, clampFront, yCable - 0.030, -0.050, clampBack, yCable + 0.030, 0.050, { occBot: 0.72, occTop: 0.90 });
  boltHeadX(k, clampFront, yCable, -0.028, 0.009, 0.010);
  boltHeadX(k, clampFront, yCable, 0.028, 0.009, 0.010);
}

// ---- 7. debris_fence_wall_3m (L = 3.0 m, h = 3.30 m, pivot wall_top_center y = 0)

function buildDebrisFenceWall(lod) {
  const k = new PropKit(lod, 207);
  const half = 1.5;

  // Woven galvanized chain-link sheet (4 tris across all LODs — anti-shimmer fwidth FENCE shader)
  emitFencePanels(k, half, -0.055, 0.02, -0.055, 2.45, -0.435, 3.28, 56, 58);

  if (lod === 2) {
    emitLod2FencePost(k, 0.02, 0.0, 0.02, 2.45, -0.40, 3.28, 0.055);
    return k;
  }

  k.bare(2, 0.54, GALV_MATTE).occ(0.88);
  if (lod === 1) {
    // Keep the knee brace silhouette at all racing distances.
    slantedPost(k, 0.02, 0.0, 0.02, 2.45, 0.09, 0.09);
    slantedPost(k, 0.02, 2.45, -0.40, 3.28, 0.08, 0.08, { capTop: true });
    slantedPost(k, 0.04, 2.12, -0.22, 2.92, 0.048, 0.048);
    sharpBox(k, -0.115, 0.0, -0.145, 0.155, 0.038, 0.145, { bottom: false, occBot: 0.60, occTop: 0.88 });
    cableZ(k, -0.42, 3.26, 0.024, -half, half, 3);
    return k;
  }

  // LOD0: Flanged FIA I-beam catch-fence post + bolted base plate w/ 4 anchor nuts + twin side gusset webs
  //       + elbow knee-brace + 6-sided top overhang pipe rail + 5 clamped braided wire-rope cables!
  slantedIBeam(k, 0.02, 0.03, 0.02, 2.45, 0.105, 0.10, { occBot: 0.70, occTop: 0.92 });
  slantedIBeam(k, 0.02, 2.45, -0.41, 3.28, 0.092, 0.092, { capTop: true, occBot: 0.86, occTop: 0.94 });

  // Heavy bolted steel wall-mount base shoe + 4 anchor bolts + twin triangular stiffening collars
  sharpBox(k, -0.115, 0.0, -0.145, 0.155, 0.038, 0.145, { bottom: false, occBot: 0.60, occTop: 0.88 });
  for (const bx of [-0.075, 0.115]) {
    for (const bz of [-0.10, 0.10]) boltHeadY(k, bx, 0.038, bz, 0.014, 0.018);
  }
  sharpBox(k, -0.065, 0.038, -0.075, 0.105, 0.24, -0.048, { bottom: false, occBot: 0.66, occTop: 0.88 });
  sharpBox(k, -0.065, 0.038, 0.048, 0.105, 0.24, 0.075, { bottom: false, occBot: 0.66, occTop: 0.88 });

  // Bend-reinforcement elbow collar + angled diagonal knee brace across canted overhang
  sharpBox(k, -0.045, 2.38, -0.060, 0.085, 2.52, 0.060, { occBot: 0.82, occTop: 0.94 });
  slantedPost(k, 0.04, 2.12, -0.22, 2.92, 0.048, 0.048, { occBot: 0.80, occTop: 0.92 });

  // Continuous 6-sided galvanized top overhang tube rail + joiner sleeve at post
  cableZ(k, -0.42, 3.27, 0.034, -half, half, 6);
  sharpBox(k, -0.465, 3.22, -0.08, -0.375, 3.315, 0.08, { occBot: 0.84, occTop: 0.94 });

  // 4 vertical-zone + 1 overhang-zone braided FIA wire-rope impact cables with 3D post saddle clamps
  for (const cy of [0.58, 1.18, 1.78, 2.38]) {
    emitClampedCable(k, -0.058, cy, 0.015, half, -0.032);
  }
  emitClampedCable(k, -0.245, 2.86, 0.014, half, -0.195);
  return k;
}

// ---- 8. debris_fence_ground_3m (L = 3.0 m, h = 3.50 m, pivot ground_center y = 0)

function buildDebrisFenceGround(lod) {
  const k = new PropKit(lod, 208);
  const half = 1.5;

  // Woven galvanized chain-link sheet (4 tris across all LODs) clamped cleanly into the 0.56 m FIA concrete base wall
  emitFencePanels(k, half, -0.055, 0.52, -0.055, 2.65, -0.435, 3.48, 56, 58);

  if (lod === 2) {
    // Continuous grounded FIA concrete base wall (6 tris, same count as before) + triangular post (6 tris) so distant fences never float
    k.concrete(CONC_FIA, 20, 0.84).occ(0.84);
    extrudeZ(k, [
      [0.26, -1.65, 0.32],
      [0.22, 0.56, 0.88],
      [-0.14, 0.56, 0.88],
      [-0.18, -1.65, 0.32],
    ], -half, half);
    emitLod2FencePost(k, 0.02, 0.54, 0.02, 2.65, -0.40, 3.48, 0.058);
    return k;
  }

  if (lod === 1) {
    // Continuous chamfered precast FIA concrete base plinth buried to -1.65 m + bottom rail + canted post + top rail
    k.concrete(CONC_FIA, 20, 0.88).occ(0.86);
    extrudeZ(k, [
      [0.26, -1.65, 0.32],
      [0.24, 0.48, 0.84],
      [0.18, 0.56, 0.92],
      [-0.10, 0.56, 0.92],
      [-0.16, 0.48, 0.84],
      [-0.18, -1.65, 0.32],
    ], -half, half);
    k.bare(2, 0.54, GALV_MATTE).occ(0.88);
    cableZ(k, -0.055, 0.585, 0.022, -half, half, 3);
    slantedPost(k, 0.02, 0.56, 0.02, 2.65, 0.095, 0.095);
    slantedPost(k, 0.02, 2.65, -0.40, 3.48, 0.085, 0.085, { capTop: true });
    slantedPost(k, 0.04, 2.32, -0.22, 3.12, 0.048, 0.048);
    cableZ(k, -0.42, 3.46, 0.024, -half, half, 3);
    return k;
  }

  // LOD0: Continuous chamfered precast FIA concrete base plinth/wall (y in [-1.65, 0.56], x in [-0.18, 0.26])
  //       with precast panel expansion joints, base drain slot, top coping highlight, integrated rear buttress haunch,
  //       bolted steel base plate w/ 4 anchor bolts, continuous bottom tension rail, flanged I-beam post,
  //       rear raking stay anchored into the plinth haunch, elbow knee brace, 6-sided top rail & 5 clamped cables.
  const zA = -half + 0.016, zB = half - 0.016;
  k.concrete(CONC_FIA, 20, 0.92).occ(0.88);
  extrudeZ(k, [
    [0.26, -1.65, 0.28],
    [0.25, 0.14, 0.70],
    [0.22, 0.48, 0.86],
    [0.16, 0.56, 0.94],
    [-0.10, 0.56, 0.94],
    [-0.15, 0.48, 0.86],
    [-0.17, 0.14, 0.70],
    [-0.18, -1.65, 0.28],
  ], zA, zB, { capA: true, capB: true });
  // Precast vertical expansion joint reveals at bay ends + recessed lower drainage slot
  k.concrete(CONC_STAIN, 0, 0.78).occ(0.38);
  const jointProf = [
    [0.23, -0.25, 0.38],
    [0.19, 0.53, 0.68],
    [-0.13, 0.53, 0.68],
    [-0.16, -0.25, 0.38],
  ];
  extrudeZ(k, jointProf, -half, zA + 0.003);
  extrudeZ(k, jointProf, zB - 0.003, half);
  sharpBox(k, -0.182, -0.02, -0.18, -0.135, 0.11, 0.18, { bottom: false, occBot: 0.24, occTop: 0.44 });
  sharpBox(k,  0.215, -0.02, -0.18,  0.262, 0.11, 0.18, { bottom: false, occBot: 0.24, occTop: 0.44 });
  // Raised socket plinth collar on top of concrete wall + integrated continuous rear footing haunch for raking stay
  k.concrete(CONC_FIA, 20, 0.90).occ(0.86);
  sharpBox(k, -0.14, 0.55, -0.18, 0.19, 0.60, 0.18, { bottom: false, occBot: 0.76, occTop: 0.92 });
  sharpBox(k, 0.24, -1.65, -0.15, 0.44, 0.28, 0.15, { bottom: false, occBot: 0.34, occTop: 0.86 });
  // Subtle weathered off-white top coping edge on the concrete plinth bevel
  k.paint([0.74, 0.74, 0.71], 0.68, 0.42).occ(0.92);
  extrudeZ(k, [
    [-0.095, 0.562, 0.95],
    [-0.152, 0.482, 0.90],
    [-0.160, 0.420, 0.84],
  ], zA + 0.01, zB - 0.01);

  k.bare(2, 0.54, GALV_MATTE).occ(0.88);
  // Bolted steel footing plate + 4 raised anchor nuts atop concrete plinth
  sharpBox(k, -0.12, 0.60, -0.145, 0.16, 0.638, 0.145, { bottom: false, occBot: 0.66, occTop: 0.90 });
  for (const bx of [-0.08, 0.12]) {
    for (const bz of [-0.10, 0.10]) boltHeadY(k, bx, 0.638, bz, 0.014, 0.018);
  }
  // Continuous galvanized bottom mesh retention rail clamped cleanly along plinth top
  cableZ(k, -0.055, 0.585, 0.024, -half, half, 5);
  slantedIBeam(k, 0.02, 0.62, 0.02, 2.65, 0.11, 0.105, { occBot: 0.70, occTop: 0.92 });
  slantedIBeam(k, 0.02, 2.65, -0.41, 3.48, 0.092, 0.092, { capTop: true, occBot: 0.86, occTop: 0.94 });

  // Angled rear raking steel stay bracing the vertical post back into the integrated rear plinth haunch
  slantedPost(k, 0.34, 0.26, 0.06, 1.62, 0.045, 0.045, { occBot: 0.70, occTop: 0.88 });
  sharpBox(k, 0.27, 0.28, -0.08, 0.41, 0.31, 0.08, { bottom: false, occBot: 0.64, occTop: 0.86 });

  // Elbow gusset collar + canted overhang knee brace
  sharpBox(k, -0.045, 2.58, -0.062, 0.085, 2.72, 0.062, { occBot: 0.82, occTop: 0.94 });
  slantedPost(k, 0.04, 2.32, -0.22, 3.12, 0.048, 0.048, { occBot: 0.80, occTop: 0.92 });

  // 6-sided galvanized top overhang pipe rail + joiner clamp
  cableZ(k, -0.42, 3.47, 0.034, -half, half, 6);
  sharpBox(k, -0.465, 3.42, -0.08, -0.375, 3.515, 0.08, { occBot: 0.84, occTop: 0.94 });

  // 5 braided wire-rope impact cables with 3D post U-saddle clamps
  for (const cy of [0.92, 1.46, 2.00, 2.56]) {
    emitClampedCable(k, -0.058, cy, 0.015, half, -0.034);
  }
  emitClampedCable(k, -0.245, 3.06, 0.014, half, -0.195);
  return k;
}

// ---- 9. pit_fence_3m (L = 3.0 m, h = 1.94 m, pivot wall_top_center y = 0)

function buildPitFence(lod) {
  const k = new PropKit(lod, 209);
  const half = 1.5;

  // Woven galvanized pit-wall catch fence mesh (4 tris across all LODs)
  emitFencePanels(k, half, -0.04, 0.03, -0.04, 1.62, -0.16, 1.93, 52, 54);

  if (lod === 2) {
    emitLod2FencePost(k, 0.01, 0.0, 0.01, 1.62, -0.14, 1.94, 0.046);
    return k;
  }

  k.bare(2, 0.54, GALV_MATTE).occ(0.88);
  if (lod === 1) {
    slantedPost(k, 0.01, 0.0, 0.01, 1.62, 0.075, 0.075);
    slantedPost(k, 0.01, 1.62, -0.14, 1.94, 0.068, 0.068, { capTop: true });
    sharpBox(k, -0.10, 0.0, -0.125, 0.10, 0.058, 0.125, { bottom: false, occBot: 0.60, occTop: 0.88 });
    cableZ(k, -0.15, 1.92, 0.022, -half, half, 3);
    return k;
  }

  // LOD0: Flanged FIA pit-wall I-beam post + bolted wall-mount base plate seated cleanly above pit_wall_2m saddle
  //       + gussets + 6-sided top handrail tube + 3 clamped braided wire-rope impact cables!
  slantedIBeam(k, 0.01, 0.058, 0.01, 1.62, 0.088, 0.084, { occBot: 0.70, occTop: 0.92 });
  slantedIBeam(k, 0.01, 1.62, -0.135, 1.874, 0.076, 0.076, { capTop: false, occBot: 0.86, occTop: 0.94 });

  // Base plate rests cleanly at y = 0.028..0.058 (above pit_wall_2m saddle 0..0.026 & inside stand clearance x <= 0.10)
  sharpBox(k, -0.10, 0.028, -0.125, 0.10, 0.058, 0.125, { bottom: false, occBot: 0.60, occTop: 0.88 });
  for (const bx of [-0.065, 0.070]) {
    for (const bz of [-0.085, 0.085]) boltHeadY(k, bx, 0.058, bz, 0.012, 0.016);
  }
  sharpBox(k, -0.055, 0.058, -0.065, 0.075, 0.21, -0.042, { bottom: false, occBot: 0.66, occTop: 0.88 });
  sharpBox(k, -0.055, 0.058, 0.042, 0.075, 0.21, 0.065, { bottom: false, occBot: 0.66, occTop: 0.88 });

  // 6-sided smooth top overhang tube rail + joiner bracket (walls >= 18 mm clear of rail facets & seated atop I-beam)
  cableZ(k, -0.15, 1.92, 0.028, -half + 0.004, half - 0.004, 6);
  sharpBox(k, -0.196, 1.874, -0.065, -0.104, 1.966, 0.065, { occBot: 0.84, occTop: 0.94 });

  // 3 braided wire-rope impact cables with 3D post saddle clamps clear of fence mesh & I-beam flange
  for (const cy of [0.54, 1.08, 1.60]) {
    emitClampedCable(k, -0.058, cy, 0.014, half, -0.036);
  }
  return k;
}

// ---- Shared ultra-low-draw-call horizon LOD2 proxies (1 SOLID + 1 FENCE draw call for ALL 9 pieces!)

// Unit barrier ribbon: X in [0, 1], Y in [0, 1], Z in [-0.5, +0.5], split at Z = 0 so
// TINT_PRIMARY colours [-0.5, 0] and TINT_SECONDARY colours [0, +0.5] (TecPro stays red/white at 500 m!).
export function buildBarrierLod2SolidProxy() {
  const k = new PropKit(2, 220);
  const prof = [
    [1.0, 0.0, 0.48],
    [0.95, 1.0, 0.90],
    [0.05, 1.0, 0.92],
    [0.0, 0.0, 0.50],
  ];
  k.paint(TINT_PRIMARY, 0.72, 0.22).occ(0.90);
  extrudeZ(k, prof, -0.5, 0.0);
  k.paint(TINT_SECONDARY, 0.72, 0.22).occ(0.90);
  extrudeZ(k, prof, 0.0, 0.5);
  return k.b.toPrimitives()[0];
}

// Unit catch-fence LOD2 proxy: spans Z in [-1.5, +1.5], Y in [0, 1] (scaled to exact fence height in matrix).
export function buildBarrierLod2FenceProxy() {
  const k = new PropKit(2, 221);
  // Dark matte weathered wire mesh prevents icy cyan horizon ribbon against grass
  k.fenceMesh(FENCE_WIRE, 56, 58).occ(0.84);
  // Vertical 0..0.76 + canted overhang 0.76..1.0
  {
    const i0 = k._v([-0.05, 0.0, -1.5], [-1, 0, 0], 0, 0, 0.84);
    const i1 = k._v([-0.05, 0.0, 1.5], [-1, 0, 0], 3.0, 0, 0.84);
    const i2 = k._v([-0.05, 0.76, 1.5], [-1, 0, 0], 3.0, 2.45, 0.88);
    const i3 = k._v([-0.05, 0.76, -1.5], [-1, 0, 0], 0, 2.45, 0.88);
    k.b.quad(i0, i1, i2, i3, k._fam);
  }
  {
    const i0 = k._v([-0.05, 0.76, -1.5], [-0.90, -0.43, 0], 0, 2.45, 0.88);
    const i1 = k._v([-0.05, 0.76, 1.5], [-0.90, -0.43, 0], 3.0, 2.45, 0.88);
    const i2 = k._v([-0.40, 1.0, 1.5], [-0.90, -0.43, 0], 3.0, 3.30, 0.90);
    const i3 = k._v([-0.40, 1.0, -1.5], [-0.90, -0.43, 0], 0, 3.30, 0.90);
    k.b.quad(i0, i1, i2, i3, k._fam);
  }
  return k.b.toPrimitives()[0];
}

// Per-piece LOD2 proxy placement & linear-RGB tint specs (calibrated to weathered mineral/galvanized tones!)
export const BARRIER_LOD2_PROXY = Object.freeze({
  concrete_wall_2m: {
    kind: 'solid', x0: 0.0, w: 0.52, y0: -0.55, h: 1.63, len: 2.0,
    tintA: [0.29, 0.28, 0.25], tintB: [0.29, 0.28, 0.25],
  },
  pit_wall_2m: {
    kind: 'solid', x0: -0.30, w: 0.60, y0: -0.18, h: 1.26, len: 2.0,
    tintA: [0.29, 0.28, 0.25], tintB: [0.29, 0.28, 0.25],
  },
  armco_2rail_4m: {
    kind: 'solid', x0: 0.0, w: 0.18, y0: -0.22, h: 1.06, len: 4.0,
    tintA: [0.28, 0.29, 0.29], tintB: [0.28, 0.29, 0.29],
  },
  guardrail_3rail_4m: {
    kind: 'solid', x0: 0.0, w: 0.18, y0: -0.22, h: 1.28, len: 4.0,
    tintA: [0.28, 0.29, 0.29], tintB: [0.28, 0.29, 0.29],
  },
  tecpro_2m4: {
    kind: 'solid', x0: 0.0, w: 0.96, y0: -0.35, h: 1.40, len: 2.4,
    tintA: [0.46, 0.022, 0.020], tintB: [0.66, 0.66, 0.62],
  },
  tyre_wall_2m4: {
    kind: 'solid', x0: 0.0, w: 1.04, y0: -0.32, h: 1.28, len: 2.4,
    tintA: [0.16, 0.16, 0.16], tintB: [0.32, 0.08, 0.08],
  },
  debris_fence_wall_3m: {
    kind: 'fence', y0: 0.02, h: 3.26, len: 3.0, sx: 1.0,
  },
  debris_fence_ground_3m: {
    kind: 'fence', y0: 0.52, h: 2.96, len: 3.0, sx: 1.0,
  },
  pit_fence_3m: {
    kind: 'fence', y0: 0.03, h: 1.90, len: 3.0, sx: 0.42,
  },
});

export const BARRIER_SPECS = Object.freeze({
  concrete_wall_2m:       { category: 'barriers', length: 2.0, width: 0.52, height: 1.08, pivot: 'front_ground_center', build: buildConcreteWall },
  pit_wall_2m:            { category: 'barriers', length: 2.0, width: 0.60, height: 1.08, pivot: 'center_ground',       build: buildPitWall },
  armco_2rail_4m:         { category: 'barriers', length: 4.0, width: 0.28, height: 0.87, pivot: 'front_ground_center', build: buildArmco2Rail },
  guardrail_3rail_4m:     { category: 'barriers', length: 4.0, width: 0.28, height: 1.10, pivot: 'front_ground_center', build: buildGuardrail3Rail },
  tecpro_2m4:             { category: 'barriers', length: 2.4, width: 0.96, height: 1.05, pivot: 'front_ground_center', build: buildTecpro },
  tyre_wall_2m4:          { category: 'barriers', length: 2.4, width: 1.06, height: 0.96, pivot: 'front_ground_center', build: buildTyreWall },
  debris_fence_wall_3m:   { category: 'barriers', length: 3.0, width: 0.58, height: 3.30, pivot: 'wall_top_center',     build: buildDebrisFenceWall },
  debris_fence_ground_3m: { category: 'barriers', length: 3.0, width: 0.64, height: 3.50, pivot: 'ground_center',       build: buildDebrisFenceGround },
  pit_fence_3m:           { category: 'barriers', length: 3.0, width: 0.34, height: 1.94, pivot: 'wall_top_center',     build: buildPitFence },
});

export const BARRIER_PIECE_NAMES = Object.freeze(Object.keys(BARRIER_SPECS));
