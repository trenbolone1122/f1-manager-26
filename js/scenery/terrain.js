// Terrain heightfield that meets the track corridor everywhere. Fine cells near the track, coarse cells beyond.
// Height rule: outside the walls the ground sits exactly at track level for one cell (the shelf), then may rise or fall
// at a limited grade towards the regional terrain; inside the walls it is pushed just under the ribbon. Where two
// pieces of track at different heights are close, the lower one wins and the higher one gets a retaining wall
// (see barriers.js). Bridge stretches are ignored, so the ground follows the lower track. Owner: track_builder.
import { fbm } from './batch.js';

const smooth01 = t => { t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); };
const smin = (a, b, k) => { if (k <= 1e-4) return a < b ? a : b; const h = Math.max(0, Math.min(1, 0.5 + 0.5 * (b - a) / k)); return b * (1 - h) + a * h - k * h * (1 - h); };
const smax = (a, b, k) => -smin(-a, -b, k);

export function buildTerrain(path, batch, scn, quality) {
  const C = 64, F = quality === 'low' ? 4 : 8, c = C / F, M = scn.margin || 640;
  const bb = path.bbox, n = path.n, ds = path.ds;
  const x0 = Math.floor((bb.minX - M) / C) * C, z0 = Math.floor((bb.minZ - M) / C) * C;
  const NX = Math.ceil((bb.maxX + M - x0) / C), NZ = Math.ceil((bb.maxZ + M - z0) / C);
  const flat = bb.maxY - bb.minY < 0.5;
  let baseLevel = 0; for (let i = 0; i < n; i++) baseLevel += path.py[i]; baseLevel /= n;
  const borderY = baseLevel;
  // level the terrain settles to at the edge of the grid: sea bed where there is open water, else land
  const borderAt = (x, z) => (scn.water && scn.water(x, z, 9999) > 0.5) ? scn.waterY - 6 : baseLevel + (scn.farShape ? scn.farShape(x, z, 9999) : 0);

  // spatial hash of centreline points (bridge points excluded)
  const HC = 40, hash = new Map();
  const tx = new Float64Array(n), tz = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    tx[i] = Math.sin(path.hh[i]); tz[i] = Math.cos(path.hh[i]);
    if (path.bridgeMask[i]) continue;
    const key = Math.floor(path.px[i] / HC) * 100003 + Math.floor(path.pz[i] / HC);
    let a = hash.get(key); if (!a) hash.set(key, a = []); a.push(i);
  }
  const sub = []; for (let i = 0; i < n; i += 6) sub.push(i);
  const WL = path.lay.wall[0], WR = path.lay.wall[1];
  const KL = path.lay.kerb[0], KR = path.lay.kerb[1], HW = path.hw;
  const shelf = c * 1.5, R = 3;      // search radius in hash cells (120 m)
  const UP = 0.5, DOWN = 0.36, QUAY = 4.5;       // harbour basins drop almost straight down from the quay
  const res = { y: 0, yn: 0, dist: 0 };

  // Fast exact track-corridor height test used to detect and conformally subdivide any terrain
  // triangle edge or interior that would cross inside the track corridor above road surface height.
  function corridorPointUnsafe(x, y, z) {
    const cx = Math.floor(x / HC), cz = Math.floor(z / HC);
    const halfDs = ds * 0.5;
    for (let ix = cx - 1; ix <= cx + 1; ix++) for (let iz = cz - 1; iz <= cz + 1; iz++) {
      const a = hash.get(ix * 100003 + iz); if (!a) continue;
      for (let q = 0; q < a.length; q++) {
        const j = a[q], ex = x - path.px[j], ez = z - path.pz[j];
        const al = ex * tx[j] + ez * tz[j], lat = ex * tz[j] - ez * tx[j];
        const abl = lat < 0 ? -lat : lat;
        if ((al < 0 ? -al : al) > ds * 0.8 + abl * 0.48) continue;
        const alC = al < -halfDs ? -halfDs : al > halfDs ? halfDs : al;
        const alRem = al - alC;
        const distC = alRem === 0 ? abl : Math.hypot(alRem, abl);
        const wall = lat > 0 ? WL[j] : WR[j];
        if (distC > wall - 0.08) continue;
        const yj = path.py[j] + path.sl[j] * al;
        const driveLim = Math.min(wall - 0.08, HW[j] + (lat > 0 ? KL[j] : KR[j]) + 2.0);
        const margin = distC <= driveLim ? 0.06 : 0.02;
        if (y > yj - margin) return true;
      }
    }
    return false;
  }

  // Symmetric segment check: canonicalize endpoint order so two adjacent triangles sharing edge (P, Q)
  // always agree bit-for-bit on whether to split (P, Q) at its evalAt midpoint (zero T-junctions/cracks).
  function edgeUnsafe(P, Q) {
    const len = Math.hypot(Q.x - P.x, Q.z - P.z);
    if (len < 0.7) return false;
    // Distance to corridor is 1-Lipschitz: if both endpoints are > len/2 outside, the chord cannot enter.
    if (P.d > len * 0.55 && Q.d > len * 0.55) return false;
    let A = P, B = Q;
    if (Q.x < P.x || (Q.x === P.x && Q.z < P.z)) { A = Q; B = P; }
    // Probe midpoint first (catches most chord crossings in 1 check)
    if (corridorPointUnsafe((A.x + B.x) * 0.5, (A.y + B.y) * 0.5, (A.z + B.z) * 0.5)) return true;
    const steps = Math.max(2, Math.ceil(len));
    for (let k = 1; k < steps; k++) {
      if (k * 2 === steps) continue;
      const f = k / steps;
      if (corridorPointUnsafe(A.x + (B.x - A.x) * f, A.y + (B.y - A.y) * f, A.z + (B.z - A.z) * f)) return true;
    }
    return false;
  }

  // constraints from the track near (x, z): lo/hi bounds and the distance to the nearest corridor edge (negative inside)
  function evalAt(x, z) {
    let lo = -Infinity, loQ = -Infinity, hi = Infinity, dmin = Infinity, found = false;
    const cx = Math.floor(x / HC), cz = Math.floor(z / HC);
    for (let ix = cx - R; ix <= cx + R; ix++) for (let iz = cz - R; iz <= cz + R; iz++) {
      const a = hash.get(ix * 100003 + iz); if (!a) continue;
      for (let q = 0; q < a.length; q++) {
        const j = a[q], ex = x - path.px[j], ez = z - path.pz[j];
        const al = ex * tx[j] + ez * tz[j], lat = ex * tz[j] - ez * tx[j];     // left normal = (tz, -tx)
        const abl = lat < 0 ? -lat : lat;
        if ((al < 0 ? -al : al) > ds * 0.8 + abl * 0.48) continue;
        const halfDs = ds * 0.5;
        const alC = al < -halfDs ? -halfDs : al > halfDs ? halfDs : al;
        const alRem = al - alC;
        const distC = alRem === 0 ? abl : Math.hypot(alRem, abl);
        const del = distC - (lat > 0 ? WL[j] : WR[j]);
        const yj = path.py[j] + path.sl[j] * al;
        // C1 smooth embankment ramp out of the flat barrier shelf (strictly <= linear over, zero shelf poke-through)
        const over = del - shelf;
        const softOver = over > 0 ? (over * over) / (over + 16) : 0;
        const up = softOver * UP, dn = softOver * DOWN, dnQ = over > 0 ? over * DOWN * QUAY : 0;
        if (yj + up < hi) hi = yj + up;
        if (yj - dn > lo) lo = yj - dn;
        if (yj - dnQ > loQ) loQ = yj - dnQ;
        if (del < dmin) dmin = del;
        found = true;
      }
    }
    // regional terrain
    let dTrack = dmin;
    let far = baseLevel;
    if (!flat || !found) {
      let sw = 0, sy = 0, dm = Infinity;
      for (let q = 0; q < sub.length; q++) { const j = sub[q], ex = x - path.px[j], ez = z - path.pz[j], d2 = ex * ex + ez * ez; if (d2 < dm) dm = d2; const w = 1 / ((d2 + 22500) * (d2 + 22500)); sw += w; sy += w * path.py[j]; }
      if (!flat) far = sy / sw;
      if (!found) dTrack = Math.sqrt(dm) - 12;
    }
    if (scn.relief) far += scn.relief * smooth01((dTrack - 30) / 420) * (fbm(x / 380 + 7.3, z / 380 - 2.1, 4, scn.seed) - 0.47) * 2;
    if (scn.farShape) far += scn.farShape(x, z, dTrack);
    let isQuay = false;
    if (scn.water) { const m = scn.water(x, z, dTrack); if (m > 0) { far += (scn.waterY - 6 - far) * m; if (scn.quay && m > 0.5) { lo = loQ; isQuay = true; } } }
    // flatten towards the border of the grid
    const bd = Math.min(x - x0, x0 + NX * C - x, z - z0, z0 + NZ * C - z);
    if (bd < 260) { const by = borderAt(x, z); far = by + (far - by) * smooth01(bd / 260); }
    let y = far;
    if (!isQuay && found && hi > lo) {
      // C1 smooth-clamp to [lo, hi] eliminates hard faceted embankment crests while strictly keeping lo <= y <= hi
      const sm = Math.min(5.0, (hi - lo) * 0.45);
      y = smin(smax(y, lo, sm), hi, sm);
    } else {
      if (y < lo) y = lo; if (y > hi) y = hi;
    }
    res.yn = y;
    if (dmin < 0) y -= 0.45;
    res.y = y; res.dist = dTrack;
    return res;
  }

  // lattice cache (cy = rendered height with under-ribbon drop, cn = un-stepped height for artifact-free barrier-edge normals)
  const GW = NX * F + 3, GH = NZ * F + 3;
  const cy = new Float32Array(GW * GH).fill(NaN), cn = new Float32Array(GW * GH), cd = new Float32Array(GW * GH);
  const hAt = (gi, gj) => {
    if (gi < -1 || gj < -1 || gi > NX * F + 1 || gj > NZ * F + 1) return evalAt(x0 + gi * c, z0 + gj * c).y;
    const k = (gj + 1) * GW + gi + 1;
    if (cy[k] !== cy[k]) { const r = evalAt(x0 + gi * c, z0 + gj * c); cy[k] = r.y; cn[k] = r.yn; cd[k] = r.dist; }
    return cy[k];
  };
  const nAt = (gi, gj) => {
    if (gi < -1 || gj < -1 || gi > NX * F + 1 || gj > NZ * F + 1) return evalAt(x0 + gi * c, z0 + gj * c).yn;
    hAt(gi, gj); return cn[(gj + 1) * GW + gi + 1];
  };
  const dAt = (gi, gj) => {
    if (gi < -1 || gj < -1 || gi > NX * F + 1 || gj > NZ * F + 1) return evalAt(x0 + gi * c, z0 + gj * c).dist;
    hAt(gi, gj); return cd[(gj + 1) * GW + gi + 1];
  };

  // which coarse cells are fine: any centreline point within reach
  const fine = new Uint8Array(NX * NZ), reach = 118;
  for (let i = 0; i < n; i += 2) {
    const ax = Math.floor((path.px[i] - reach - x0) / C), bx = Math.floor((path.px[i] + reach - x0) / C);
    const az = Math.floor((path.pz[i] - reach - z0) / C), bz = Math.floor((path.pz[i] + reach - z0) / C);
    for (let a = Math.max(0, ax); a <= Math.min(NX - 1, bx); a++) for (let b = Math.max(0, az); b <= Math.min(NZ - 1, bz); b++) fine[b * NX + a] = 1;
  }
  const isFine = (a, b) => a >= 0 && b >= 0 && a < NX && b < NZ && fine[b * NX + a] === 1;

  const W = scn.groundW, night = scn.night;
  const tintFor = (d, y, x, z, st) => {
    let t = st || scn.groundTint;
    if (scn.tint) t = scn.tint(x, z, d, t);
    if (scn.water && y < scn.waterY + 0.4) t = scn.shoreTint || t;
    const k = night ? (1 - 0.92 * smooth01((d - 34) / 80)) : 1;
    return [t[0] * k, t[1] * k, t[2] * k];
  };
  const vert = (buf, x, y, z, nx, ny, nz, d) => {
    const shore = scn.water && y < scn.waterY + 0.4, sf = !shore && scn.surface ? scn.surface(x, z, d, y) : null;
    const t = tintFor(d, y, x, z, sf && sf.t), i = buf.v(x, y, z, nx, ny, nz, 0, 0, t[0], t[1], t[2]);
    const w = shore ? (scn.shoreW || W) : sf ? sf.w : W;
    const dOut = d > 0 ? d : 0;
    const wm = scn.water ? scn.water(x, z, d) : 0;
    const shoreProx = scn.water ? (y <= scn.waterY + 0.45 ? 1 : wm > 0.01 && y < scn.waterY + 3.2 ? Math.max(wm, 1 - (y - scn.waterY - 0.45) / 2.75) : 0) : 0;
    buf.ex.aW.push(w[0], w[1], w[2]); buf.ex.aM.push(dOut, 0, shoreProx, 0);
    return i;
  };
  let tris = 0;
  const subCaches = new WeakMap();
  const subCacheFor = (buf) => {
    let m = subCaches.get(buf);
    if (!m) { m = new Map(); subCaches.set(buf, m); }
    return m;
  };
  function subVert(buf, vcache, x, z, nx, ny, nz) {
    const key = Math.round(x * 100) + ',' + Math.round(z * 100);
    let v = vcache.get(key);
    if (v) return v;
    const e = evalAt(x, z);
    const y = e.y, d = e.dist;
    const nl = Math.hypot(nx, ny, nz) || 1;
    const nnx = nx / nl, nny = ny / nl, nnz = nz / nl;
    const id = vert(buf, x, y, z, nnx, nny, nnz, d);
    v = { x, y, z, d, nx: nnx, ny: nny, nz: nnz, id };
    vcache.set(key, v);
    return v;
  }
  function pushUpTri(buf, A, B, C) {
    const cy = (B.z - A.z) * (C.x - A.x) - (B.x - A.x) * (C.z - A.z);
    if (cy >= 0) buf.tri(A.id, B.id, C.id);
    else buf.tri(A.id, C.id, B.id);
    tris++;
  }
  // Conformal recursive subdivision for corridor-adjacent triangles: splits only edges/interiors that
  // would cross inside the track corridor above road surface height, using symmetric evalAt midpoints
  // so neighboring triangles always match identically with zero T-junctions or cracks.
  function emitSafeTri(buf, vcache, A, B, C, depth) {
    if (depth >= 5) { pushUpTri(buf, A, B, C); return; }
    const uAB = edgeUnsafe(A, B), uBC = edgeUnsafe(B, C), uCA = edgeUnsafe(C, A);
    const nBad = (uAB ? 1 : 0) + (uBC ? 1 : 0) + (uCA ? 1 : 0);
    if (nBad === 0) {
      const maxEdge = Math.max(
        Math.hypot(B.x - A.x, B.z - A.z),
        Math.hypot(C.x - B.x, C.z - B.z),
        Math.hypot(A.x - C.x, A.z - C.z),
      );
      if (Math.min(A.d, B.d, C.d) > maxEdge * 0.6) { pushUpTri(buf, A, B, C); return; }
      const cx = (A.x + B.x + C.x) / 3, cy = (A.y + B.y + C.y) / 3, cz = (A.z + B.z + C.z) / 3;
      const inBad = corridorPointUnsafe(cx, cy, cz)
        || corridorPointUnsafe((cx + A.x) * 0.5, (cy + A.y) * 0.5, (cz + A.z) * 0.5)
        || corridorPointUnsafe((cx + B.x) * 0.5, (cy + B.y) * 0.5, (cz + B.z) * 0.5)
        || corridorPointUnsafe((cx + C.x) * 0.5, (cy + C.y) * 0.5, (cz + C.z) * 0.5);
      if (!inBad) { pushUpTri(buf, A, B, C); return; }
      const M = subVert(buf, vcache, cx, cz, A.nx + B.nx + C.nx, A.ny + B.ny + C.ny, A.nz + B.nz + C.nz);
      emitSafeTri(buf, vcache, A, B, M, depth + 1);
      emitSafeTri(buf, vcache, B, C, M, depth + 1);
      emitSafeTri(buf, vcache, C, A, M, depth + 1);
      return;
    }
    if (nBad === 3) {
      const M0 = subVert(buf, vcache, (A.x + B.x) * 0.5, (A.z + B.z) * 0.5, A.nx + B.nx, A.ny + B.ny, A.nz + B.nz);
      const M1 = subVert(buf, vcache, (B.x + C.x) * 0.5, (B.z + C.z) * 0.5, B.nx + C.nx, B.ny + C.ny, B.nz + C.nz);
      const M2 = subVert(buf, vcache, (C.x + A.x) * 0.5, (C.z + A.z) * 0.5, C.nx + A.nx, C.ny + A.ny, C.nz + A.nz);
      emitSafeTri(buf, vcache, A, M0, M2, depth + 1);
      emitSafeTri(buf, vcache, M0, B, M1, depth + 1);
      emitSafeTri(buf, vcache, M2, M1, C, depth + 1);
      emitSafeTri(buf, vcache, M0, M1, M2, depth + 1);
      return;
    }
    if (nBad === 1) {
      let P, Q, R;
      if (uAB) { P = A; Q = B; R = C; }
      else if (uBC) { P = B; Q = C; R = A; }
      else { P = C; Q = A; R = B; }
      const M = subVert(buf, vcache, (P.x + Q.x) * 0.5, (P.z + Q.z) * 0.5, P.nx + Q.nx, P.ny + Q.ny, P.nz + Q.nz);
      emitSafeTri(buf, vcache, P, M, R, depth + 1);
      emitSafeTri(buf, vcache, M, Q, R, depth + 1);
      return;
    }
    // nBad === 2: P is shared by the two unsafe edges (P-Q and P-R); Q-R is safe.
    let P, Q, R;
    if (!uBC) { P = A; Q = B; R = C; }
    else if (!uCA) { P = B; Q = C; R = A; }
    else { P = C; Q = A; R = B; }
    const MQ = subVert(buf, vcache, (P.x + Q.x) * 0.5, (P.z + Q.z) * 0.5, P.nx + Q.nx, P.ny + Q.ny, P.nz + Q.nz);
    const MR = subVert(buf, vcache, (P.x + R.x) * 0.5, (P.z + R.z) * 0.5, P.nx + R.nx, P.ny + R.ny, P.nz + R.nz);
    emitSafeTri(buf, vcache, P, MQ, MR, depth + 1);
    if (Math.hypot(MQ.x - R.x, MQ.z - R.z) <= Math.hypot(MR.x - Q.x, MR.z - Q.z)) {
      emitSafeTri(buf, vcache, MQ, Q, R, depth + 1);
      emitSafeTri(buf, vcache, MQ, R, MR, depth + 1);
    } else {
      emitSafeTri(buf, vcache, MQ, Q, MR, depth + 1);
      emitSafeTri(buf, vcache, Q, R, MR, depth + 1);
    }
  }
  const coarseSlope = (gi, gj) => [(nAt(gi + F, gj) - nAt(gi - F, gj)) / (2 * C), (nAt(gi, gj + F) - nAt(gi, gj - F)) / (2 * C)];
  for (let b = 0; b < NZ; b++) for (let a = 0; a < NX; a++) {
    const buf = batch.get('ground', x0 + (a + 0.5) * C, z0 + (b + 0.5) * C);
    if (!isFine(a, b)) {
      const id = [];
      for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
        const gi = (a + u) * F, gj = (b + v) * F, y = hAt(gi, gj);
        const [ax, az] = coarseSlope(gi, gj), inv = 1 / Math.sqrt(1 + ax * ax + az * az);
        id.push(vert(buf, x0 + gi * c, y, z0 + gj * c, -ax * inv, inv, -az * inv, dAt(gi, gj)));
      }
      buf.quad(id[0], id[1], id[2], id[3]); tris += 2;
      continue;
    }
    const sW = !isFine(a - 1, b), sE = !isFine(a + 1, b), sN = !isFine(a, b - 1), sS = !isFine(a, b + 1);
    const g0 = a * F, h0 = b * F;
    const c00 = hAt(g0, h0), c10 = hAt(g0 + F, h0), c01 = hAt(g0, h0 + F), c11 = hAt(g0 + F, h0 + F);
    const n00 = (sW || sN) ? coarseSlope(g0, h0) : null;
    const n10 = (sE || sN) ? coarseSlope(g0 + F, h0) : null;
    const n01 = (sW || sS) ? coarseSlope(g0, h0 + F) : null;
    const n11 = (sE || sS) ? coarseSlope(g0 + F, h0 + F) : null;
    const ids = new Array((F + 1) * (F + 1));
    const ys = new Float32Array((F + 1) * (F + 1));
    for (let v = 0; v <= F; v++) for (let u = 0; u <= F; u++) {
      const gi = g0 + u, gj = h0 + v;
      let y = hAt(gi, gj);
      const fu = u / F, fv = v / F;
      let ax, az;
      if (u === 0 && sW) { y = c00 + (c01 - c00) * fv; ax = n00[0] + (n01[0] - n00[0]) * fv; az = n00[1] + (n01[1] - n00[1]) * fv; }
      else if (u === F && sE) { y = c10 + (c11 - c10) * fv; ax = n10[0] + (n11[0] - n10[0]) * fv; az = n10[1] + (n11[1] - n10[1]) * fv; }
      if (v === 0 && sN) { y = c00 + (c10 - c00) * fu; ax = n00[0] + (n10[0] - n00[0]) * fu; az = n00[1] + (n10[1] - n00[1]) * fu; }
      else if (v === F && sS) { y = c01 + (c11 - c01) * fu; ax = n01[0] + (n11[0] - n01[0]) * fu; az = n01[1] + (n11[1] - n01[1]) * fu; }
      if (ax === undefined) {
        ax = (nAt(gi + 1, gj) - nAt(gi - 1, gj)) / (2 * c);
        az = (nAt(gi, gj + 1) - nAt(gi, gj - 1)) / (2 * c);
      }
      const inv = 1 / Math.sqrt(1 + ax * ax + az * az);
      const idx = v * (F + 1) + u;
      ys[idx] = y;
      ids[idx] = vert(buf, x0 + gi * c, y, z0 + gj * c, -ax * inv, inv, -az * inv, dAt(gi, gj));
    }
    for (let v = 0; v < F; v++) for (let u = 0; u < F; u++) {
      // skip cells that are entirely inside the corridor (hidden under the ribbon)
      const gi = g0 + u, gj = h0 + v;
      const d0 = dAt(gi, gj), d1 = dAt(gi + 1, gj), d2 = dAt(gi + 1, gj + 1), d3 = dAt(gi, gj + 1);
      if (d0 < -c * 1.6 && d1 < -c * 1.6 && d2 < -c * 1.6 && d3 < -c * 1.6) continue;
      const k0 = v * (F + 1) + u, k1 = k0 + 1, k3 = k0 + (F + 1), k2 = k3 + 1;
      const i0 = ids[k0], i1 = ids[k1], i2 = ids[k2], i3 = ids[k3];
      const nearCorridor = Math.min(d0, d1, d2, d3) < c * 0.85;
      let split13 = Math.abs(ys[k1] - ys[k3]) < Math.abs(ys[k0] - ys[k2]);
      if (nearCorridor) {
        // Prefer a diagonal that stays inside the corridor rather than bridging two outside-wall corners across it
        const d13Out = d1 >= 0 && d3 >= 0 && (d0 < 0 || d2 < 0);
        const d02Out = d0 >= 0 && d2 >= 0 && (d1 < 0 || d3 < 0);
        if (d13Out && !d02Out) split13 = false;
        else if (d02Out && !d13Out) split13 = true;
        const gx0 = x0 + gi * c, gx1 = gx0 + c, gz0 = z0 + gj * c, gz1 = gz0 + c;
        const nr = buf.nor;
        const mkP = (x, y, z, d, id) => ({ x, y, z, d, nx: nr ? nr[id * 3] : 0, ny: nr ? nr[id * 3 + 1] : 1, nz: nr ? nr[id * 3 + 2] : 0, id });
        const P0 = mkP(gx0, ys[k0], gz0, d0, i0);
        const P1 = mkP(gx1, ys[k1], gz0, d1, i1);
        const P2 = mkP(gx1, ys[k2], gz1, d2, i2);
        const P3 = mkP(gx0, ys[k3], gz1, d3, i3);
        const vc = subCacheFor(buf);
        if (split13) { emitSafeTri(buf, vc, P1, P2, P3, 0); emitSafeTri(buf, vc, P1, P3, P0, 0); }
        else { emitSafeTri(buf, vc, P0, P1, P2, 0); emitSafeTri(buf, vc, P0, P2, P3, 0); }
        continue;
      }
      // Split quad along the gentler height diagonal to follow curved embankment contours cleanly (zero saw-tooth facets)
      if (split13) buf.quad(i1, i2, i3, i0);
      else buf.quad(i0, i1, i2, i3);
      tris += 2;
    }
  }
  // apron out to the horizon: every border edge is extruded outwards at its own height, so there is no seam
  {
    const B = 14000, X1 = x0 + NX * C, Z1 = z0 + NZ * C;
    const q = (pts) => {
      const buf = batch.get('ground', (pts[0][0] + pts[2][0]) / 2, (pts[0][2] + pts[2][2]) / 2), id = [];
      for (const [x, y, z] of pts) id.push(vert(buf, x, y, z, 0, 1, 0, 9999));
      buf.quad(id[0], id[1], id[2], id[3]);
    };
    const hx = (a, b) => hAt(a * F, b * F);
    for (let a = 0; a < NX; a++) {
      const xa = x0 + a * C, xb = xa + C;
      q([[xa, hx(a, 0), z0 - B], [xb, hx(a + 1, 0), z0 - B], [xb, hx(a + 1, 0), z0], [xa, hx(a, 0), z0]]);
      q([[xa, hx(a, NZ), Z1], [xb, hx(a + 1, NZ), Z1], [xb, hx(a + 1, NZ), Z1 + B], [xa, hx(a, NZ), Z1 + B]]);
    }
    for (let b2 = 0; b2 < NZ; b2++) {
      const za = z0 + b2 * C, zb = za + C;
      q([[x0 - B, hx(0, b2), za], [x0, hx(0, b2), za], [x0, hx(0, b2 + 1), zb], [x0 - B, hx(0, b2 + 1), zb]]);
      q([[X1, hx(NX, b2), za], [X1 + B, hx(NX, b2), za], [X1 + B, hx(NX, b2 + 1), zb], [X1, hx(NX, b2 + 1), zb]]);
    }
    for (const [a, b2, sx, sz] of [[0, 0, -1, -1], [NX, 0, 1, -1], [NX, NZ, 1, 1], [0, NZ, -1, 1]]) {
      const x = x0 + a * C, z = z0 + b2 * C, y = hx(a, b2);
      q([[x, y, z], [x + sx * B, y, z], [x + sx * B, y, z + sz * B], [x, y, z + sz * B]]);
    }
  }
  return {
    x0, z0, x1: x0 + NX * C, z1: z0 + NZ * C, baseLevel, borderY, tris,
    // ground height and distance to the corridor at any point (bilinear on the lattice)
    sample(x, z, out = {}) {
      const u = (x - x0) / c, v = (z - z0) / c, gi = Math.floor(u), gj = Math.floor(v);
      if (gi < 0 || gj < 0 || gi >= NX * F || gj >= NZ * F) { out.y = borderY; out.dist = 9999; return out; }
      const ca = Math.floor(gi / F), cb = Math.floor(gj / F);
      if (!isFine(ca, cb)) {      // coarse cell: the mesh is one bilinear patch
        const fu = (u - ca * F) / F, fv = (v - cb * F) / F, g0 = ca * F, h0 = cb * F;
        const a = hAt(g0, h0), b = hAt(g0 + F, h0), d = hAt(g0, h0 + F), e = hAt(g0 + F, h0 + F);
        // triangles split along a-e (quad a,b,e,d)
        out.y = fu >= fv ? a + (b - a) * fu + (e - b) * fv : a + (e - d) * fu + (d - a) * fv;
        out.dist = Math.min(dAt(g0, h0), dAt(g0 + F, h0), dAt(g0, h0 + F), dAt(g0 + F, h0 + F));
        return out;
      }
      const fu = u - gi, fv = v - gj;
      const a = hAt(gi, gj), b = hAt(gi + 1, gj), d = hAt(gi, gj + 1), e = hAt(gi + 1, gj + 1);
      out.y = a + (b - a) * fu + (d - a) * fv + (a - b - d + e) * fu * fv;
      out.dist = Math.min(dAt(gi, gj), dAt(gi + 1, gj), dAt(gi, gj + 1), dAt(gi + 1, gj + 1));
      return out;
    },
  };
}
