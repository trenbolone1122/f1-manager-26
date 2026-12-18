// Watertight solid-world collider builder for circuit geometry (barriers, tyre walls, TecPro,
// Armco, concrete walls, catch fences, pit wall, pit buildings, kerbs, sausage kerbs, road &
// run-off terrain, plus optional fallback extraction from track.scenery).
// Pure math (zero DOM, zero three.js) — runs identically in Node tests and browser sessions.

import { PIT } from '../../trackpath.js';

const WALL_THICK = 1.4;       // Thick outward backing prevents any tunnelling at 350 km/h
const WALL_MIN_THICK = 0.12;  // Thin median barrier floor where two opposite lanes run side-by-side
const WALL_BASE_DROP = 2.2;   // Extends below track deck so cars can never slip under barriers
const WALL_HEIGHT = 4.2;      // Wall + debris catch fence height (cars cannot vault the envelope)
const PIT_WALL_HEIGHT = 3.0;  // Pit wall + pit catch fence
const SEG_OVERLAP = 0.04;     // Tiny overlap on recessed backing boxes (smooth welded ribbons seal the inner face)
const WALL_BACK_RECESS = 0.16; // Recess backing boxes behind continuous welded inner wall ribbon (zero seam snags)

/**
 * Compute world-space unit quaternion [x, y, z, w] for an oriented box whose local axes are:
 *   +X = right/outward vector (rx, ry, rz)
 *   +Y = up vector (ux, uy, uz)
 *   +Z = forward/along-wall tangent (fx, fy, fz)
 */
function basisQuat(rx, ry, rz, ux, uy, uz, fx, fy, fz) {
  // Standard rotation matrix (columns = R, U, F) -> unit quaternion [x, y, z, w]
  const m00 = rx, m01 = ux, m02 = fx;
  const m10 = ry, m11 = uy, m12 = fy;
  const m20 = rz, m21 = uz, m22 = fz;
  const tr = m00 + m11 + m22;
  let x, y, z, w;
  if (tr > 0) {
    const s = Math.sqrt(tr + 1.0) * 2;
    w = 0.25 * s;
    x = (m21 - m12) / s;
    y = (m02 - m20) / s;
    z = (m10 - m01) / s;
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1.0 + m00 - m11 - m22) * 2;
    w = (m21 - m12) / s;
    x = 0.25 * s;
    y = (m01 + m10) / s;
    z = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = Math.sqrt(1.0 + m11 - m00 - m22) * 2;
    w = (m02 - m20) / s;
    x = (m01 + m10) / s;
    y = 0.25 * s;
    z = (m12 + m21) / s;
  } else {
    const s = Math.sqrt(1.0 + m22 - m00 - m11) * 2;
    w = (m10 - m01) / s;
    x = (m02 + m20) / s;
    y = (m12 + m21) / s;
    z = 0.25 * s;
  }
  const len = Math.hypot(x, y, z, w) || 1;
  return [x / len, y / len, z / len, w / len];
}

/**
 * Compute horizontal unit outward normal perpendicular to segment A -> B in XZ,
 * oriented consistently with the approximate track outward normal (hintNx, hintNz).
 */
function segOutNormalXZ(ax, az, bx, bz, hintNx, hintNz) {
  const dx = bx - ax, dz = bz - az;
  const len = Math.hypot(dx, dz);
  if (len < 1e-4) {
    const hl = Math.hypot(hintNx, hintNz) || 1;
    return [hintNx / hl, hintNz / hl];
  }
  let nx = -dz / len, nz = dx / len;
  if (nx * hintNx + nz * hintNz < 0) { nx = -nx; nz = -nz; }
  return [nx, nz];
}

/**
 * Build an oriented box collider spanning world points A -> B with outward normal `outN`,
 * thickness `thick` (going in the true perpendicular outward direction from the inner face),
 * bottom `yBot`, top `yTop`.
 */
function makeWallSpan(ax, ay, az, bx, by, bz, outNx, outNz, thick, yBot, yTop, kind, id, overlap = SEG_OVERLAP) {
  const dx = bx - ax, dy = by - ay, dz = bz - az;
  const segLen = Math.hypot(dx, dy, dz);
  if (segLen < 0.05) return null;

  // Forward unit vector along segment
  const fx = dx / segLen, fy = dy / segLen, fz = dz / segLen;
  // True horizontal outward unit vector perpendicular to segment chord in XZ
  const [pOutX, pOutZ] = segOutNormalXZ(ax, az, bx, bz, outNx, outNz);
  let rx = pOutX, ry = 0, rz = pOutZ;
  // Orthogonalize against 3D F (Gram-Schmidt) while preserving strict outward orientation
  const dotRF = rx * fx + ry * fy + rz * fz;
  rx -= dotRF * fx; ry -= dotRF * fy; rz -= dotRF * fz;
  const rLen = Math.hypot(rx, ry, rz);
  if (rLen < 1e-4) return null;
  rx /= rLen; ry /= rLen; rz /= rLen;
  // Preserve true outward unit direction before any right-handed axis sign flip
  const ox = rx, oy = ry, oz = rz;

  // Up vector U = F x R (right-handed basis: R x U = F); ensure uy > 0
  let ux = fy * rz - fz * ry;
  let uy = fz * rx - fx * rz;
  let uz = fx * ry - fy * rx;
  if (uy < 0) {
    ux = -ux; uy = -uy; uz = -uz;
    rx = -rx; ry = -ry; rz = -rz;
  }
  const uLen = Math.hypot(ux, uy, uz) || 1;
  ux /= uLen; uy /= uLen; uz /= uLen;

  // Inner face lies strictly on A..B; offset box center by +thick*0.5 along true outward normal (ox, oy, oz)
  const halfH = (yTop - yBot) * 0.5;
  const midY = 0.5 * (ay + by) + 0.5 * (yBot + yTop);
  const cx = 0.5 * (ax + bx) + ox * (thick * 0.5);
  const cy = midY + oy * (thick * 0.5);
  const cz = 0.5 * (az + bz) + oz * (thick * 0.5);

  return {
    shape: 'box',
    pos: [cx, cy, cz],
    quat: basisQuat(rx, ry, rz, ux, uy, uz, fx, fy, fz),
    half: [thick * 0.5, halfH, segLen * 0.5 + overlap],
    kind,
    breakable: false,
    id,
  };
}

/**
 * Determine barrier material kind matching js/scenery/barriers.js barrierKind().
 */
export function inferBarrierKind(path, a, e, sg, idx = 0) {
  const L = sg > 0;
  if (path.walls) {
    return (Math.abs(a.k) > 0.032 && a.k * sg < 0) ? 'tecpro' : 'concrete';
  }
  const rn = L ? e.runL : e.runR;
  const type = L ? e.typeL : e.typeR;
  if (rn > 4 && type !== 'grass') {
    const blk = Math.floor((a.s || idx * 6) / 36);
    return ((blk * 7 + (L ? 3 : 0)) % 5 < 3 || type === 'asphalt') ? 'tecpro' : 'tyre';
  }
  return 'armco';
}

/**
 * Compute pit building span [o0, o1] and open garage-front span [openStart, openEnd]
 * along the pit lane (in metres from path.pit.entryS), matching js/scenery/plan.js:18-24
 * and js/scenery/barriers.js:10-14 exactly (pure math, zero scenery dependency).
 */
export function computePitBuildingBounds(path, pitBuilding = null, pitBoxes = 11) {
  const pit = path && path.pit;
  if (!pit || !(pit.zoneLen > 0)) return null;
  let o0, o1;
  if (pitBuilding && Number.isFinite(pitBuilding.o0) && Number.isFinite(pitBuilding.o1)) {
    o0 = pitBuilding.o0;
    o1 = pitBuilding.o1;
  } else {
    const nBoxes = Math.max(11, Math.min(12, pitBoxes | 0));
    const ob0 = path.wrap(pit.boxS(0) - pit.entryS);
    const ob1 = path.wrap(pit.boxS(nBoxes - 1) - pit.entryS);
    o0 = Math.max(pit.ramp + 2, ob0 - 15);
    o1 = Math.min(pit.zoneLen - pit.ramp - 2, ob1 + 15);
  }
  const openStart = o0 + 4.0;
  const openEnd = o1 - 0.5;
  if (!(openEnd > openStart + 1.0)) return null;
  return {
    sign: pit.sign,
    entryS: pit.entryS,
    zoneLen: pit.zoneLen,
    o0,
    o1,
    openStart,
    openEnd,
  };
}

/**
 * Emit welded quad-strip trimesh(es) for a wall polyline that may be a closed 360-deg loop
 * or have one or more open gaps (e.g. open pit garage frontage). Contiguous runs wrap cleanly
 * across station n-1 -> 0 so there is never an internal seam on the start/finish straight.
 */
function emitWallRibbons(solids, segs, { sg, baseOff, height, kind, id }) {
  const n = segs.length;
  if (n < 1) return;
  // Check if all n segments are present and closed around the full loop
  let allPresent = n >= 3;
  if (allPresent) {
    for (let i = 0; i < n; i++) {
      if (!segs[i]) { allPresent = false; break; }
      const next = segs[(i + 1) % n];
      if (!next || Math.hypot(next.ax - segs[i].bx, next.az - segs[i].bz) > 0.25) {
        allPresent = false;
        break;
      }
    }
  }
  if (allPresent) {
    emitClosedWallRibbon(solids, segs, { sg, baseOff, height, kind, id });
    return;
  }

  // Split non-null segments into contiguous runs
  const runs = [];
  let cur = null;
  for (let i = 0; i < n; i++) {
    const seg = segs[i];
    if (!seg) {
      if (cur && cur.length) { runs.push(cur); cur = null; }
      continue;
    }
    if (!cur) {
      cur = [seg];
    } else {
      const prev = cur[cur.length - 1];
      if (Math.hypot(seg.ax - prev.bx, seg.az - prev.bz) <= 0.25) {
        cur.push(seg);
      } else {
        runs.push(cur);
        cur = [seg];
      }
    }
  }
  if (cur && cur.length) runs.push(cur);

  // Merge last run into first run if they join seamlessly across lap wrap (n-1 -> 0)
  if (runs.length > 1) {
    const first = runs[0], last = runs[runs.length - 1];
    const lastSeg = last[last.length - 1], firstSeg = first[0];
    if (Math.hypot(firstSeg.ax - lastSeg.bx, firstSeg.az - lastSeg.bz) <= 0.25) {
      runs[0] = last.concat(first);
      runs.pop();
    }
  }

  for (let r = 0; r < runs.length; r++) {
    const run = runs[r];
    const m = run.length;
    if (m < 1) continue;
    const positions = new Float32Array((m + 1) * 2 * 3);
    const indices = new Uint32Array(m * 6);
    for (let k = 0; k <= m; k++) {
      const seg = k < m ? run[k] : run[m - 1];
      const x = k < m ? seg.ax : seg.bx;
      const y = k < m ? seg.ay : seg.by;
      const z = k < m ? seg.az : seg.bz;
      const b0 = k * 6;
      positions[b0 + 0] = x; positions[b0 + 1] = y + baseOff; positions[b0 + 2] = z;
      positions[b0 + 3] = x; positions[b0 + 4] = y + height;  positions[b0 + 5] = z;
    }
    let ptr = 0;
    for (let k = 0; k < m; k++) {
      const p0 = k * 2, p1 = p0 + 1, q0 = (k + 1) * 2, q1 = q0 + 1;
      if (sg > 0) {
        indices[ptr++] = p0; indices[ptr++] = q0; indices[ptr++] = q1;
        indices[ptr++] = p0; indices[ptr++] = q1; indices[ptr++] = p1;
      } else {
        indices[ptr++] = p0; indices[ptr++] = q1; indices[ptr++] = q0;
        indices[ptr++] = p0; indices[ptr++] = p1; indices[ptr++] = q1;
      }
    }
    solids.push({
      shape: 'trimesh',
      pos: [0, 0, 0],
      quat: [0, 0, 0, 1],
      positions,
      indices,
      kind,
      breakable: false,
      id: runs.length === 1 ? id : `${id}_${r}`,
    });
  }
}

/**
 * Emit a continuous welded quad-strip trimesh for a closed track-barrier loop (wall_L / wall_R).
 * Zero segment end-caps and zero internal seam steps: when materialized with Rapier
 * TriMeshFlags.FIX_INTERNAL_EDGES_TWO_SIDED, glancing scrapes at 150-320 km/h glide smoothly
 * instead of catching backward-facing box end-cap normals.
 */
function emitClosedWallRibbon(solids, segs, { sg, baseOff, height, kind, id }) {
  const n = segs.length;
  if (n < 3) return;
  const positions = new Float32Array(n * 2 * 3);
  const indices = new Uint32Array(n * 6);
  for (let i = 0; i < n; i++) {
    const s = segs[i];
    const b0 = i * 6;
    positions[b0 + 0] = s.ax;
    positions[b0 + 1] = s.ay + baseOff;
    positions[b0 + 2] = s.az;
    positions[b0 + 3] = s.ax;
    positions[b0 + 4] = s.ay + height;
    positions[b0 + 5] = s.az;
  }
  let ptr = 0;
  for (let i = 0; i < n; i++) {
    const iNext = (i + 1) % n;
    const p0 = i * 2, p1 = p0 + 1;
    const q0 = iNext * 2, q1 = q0 + 1;
    if (sg > 0) {
      // Left wall (+nx): inward normal is F x U (-nx)
      indices[ptr++] = p0; indices[ptr++] = q0; indices[ptr++] = q1;
      indices[ptr++] = p0; indices[ptr++] = q1; indices[ptr++] = p1;
    } else {
      // Right wall (-nx): inward normal is U x F (+nx)
      indices[ptr++] = p0; indices[ptr++] = q1; indices[ptr++] = q0;
      indices[ptr++] = p0; indices[ptr++] = p1; indices[ptr++] = q1;
    }
  }
  solids.push({
    shape: 'trimesh',
    pos: [0, 0, 0],
    quat: [0, 0, 0, 1],
    positions,
    indices,
    kind,
    breakable: false,
    id,
  });
}

/**
 * Return every contiguous circular pit-wall run [i0 .. i0 + len - 1] (mod path.n)
 * from TrackPath._pitWall so visual barriers and Rapier colliders share exact endpoints.
 */
function pitWallRuns(path) {
  const pw = path && path._pitWall;
  const n = path ? path.n : 0;
  if (!pw || n < 2) return [];
  const runs = [];
  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(pw[i]) || Number.isFinite(pw[(i - 1 + n) % n])) continue;
    let len = 1;
    while (len < n && Number.isFinite(pw[(i + len) % n])) len++;
    if (len >= 2) runs.push({ i0: i, len });
  }
  return runs;
}

/**
 * Emit welded continuous ribbons for both faces of each contiguous pit-wall run (already ordered
 * contiguously across S/F wrap so there is never an internal seam on the start/finish straight).
 */
function emitPitWallRibbons(solids, pitSegs, _nStations, { baseOff, height }) {
  if (!pitSegs.length) return;
  // Split non-null segments into contiguous runs by world-space endpoint continuity
  const runs = [];
  let cur = null;
  for (let i = 0; i < pitSegs.length; i++) {
    const seg = pitSegs[i];
    if (!seg) {
      if (cur && cur.length) { runs.push(cur); cur = null; }
      continue;
    }
    if (!cur) {
      cur = [seg];
    } else {
      const prev = cur[cur.length - 1];
      if (Math.hypot(seg.ax - prev.bx, seg.az - prev.bz) <= 0.25) cur.push(seg);
      else { runs.push(cur); cur = [seg]; }
    }
  }
  if (cur && cur.length) runs.push(cur);
  // Join last run with first run if they connect seamlessly across lap wrap
  if (runs.length > 1) {
    const first = runs[0], last = runs[runs.length - 1];
    const lastSeg = last[last.length - 1], firstSeg = first[0];
    if (Math.hypot(firstSeg.ax - lastSeg.bx, firstSeg.az - lastSeg.bz) <= 0.25) {
      runs[0] = last.concat(first);
      runs.pop();
    }
  }
  for (let r = 0; r < runs.length; r++) {
    const run = runs[r];
    const m = run.length;
    if (m < 1) continue;
    // Build track-facing ribbon (offset 0) and pit-lane-facing ribbon (offset +thick along onx/onz)
    for (let side = 0; side < 2; side++) {
      const positions = new Float32Array((m + 1) * 2 * 3);
      const indices = new Uint32Array(m * 6);
      for (let k = 0; k <= m; k++) {
        const seg = k < m ? run[k] : run[m - 1];
        const x0 = k < m ? seg.ax : seg.bx;
        const y0 = k < m ? seg.ay : seg.by;
        const z0 = k < m ? seg.az : seg.bz;
        const off = side === 0 ? 0 : seg.thick;
        const x = x0 + seg.onx * off;
        const z = z0 + seg.onz * off;
        const b = k * 6;
        positions[b + 0] = x; positions[b + 1] = y0 + baseOff; positions[b + 2] = z;
        positions[b + 3] = x; positions[b + 4] = y0 + height;  positions[b + 5] = z;
      }
      let ptr = 0;
      const flip = side === 1;
      for (let k = 0; k < m; k++) {
        const p0 = k * 2, p1 = p0 + 1, q0 = (k + 1) * 2, q1 = q0 + 1;
        if (!flip) {
          indices[ptr++] = p0; indices[ptr++] = q0; indices[ptr++] = q1;
          indices[ptr++] = p0; indices[ptr++] = q1; indices[ptr++] = p1;
        } else {
          indices[ptr++] = p0; indices[ptr++] = q1; indices[ptr++] = q0;
          indices[ptr++] = p0; indices[ptr++] = p1; indices[ptr++] = q1;
        }
      }
      solids.push({
        shape: 'trimesh',
        pos: [0, 0, 0],
        quat: [0, 0, 0, 1],
        positions,
        indices,
        kind: 'pitwall',
        breakable: false,
        id: `pitwall_ribbon_${side === 0 ? 'in' : 'out'}_${r}`,
      });
    }
  }
}

function recessBackingSegs(segs, maxRecess, minRemain = 0.12, symmetric = false) {
  return segs.map(s => {
    if (!s) return null;
    const rec = Math.min(maxRecess, Math.max(0, (s.thick - minRemain) * (symmetric ? 0.5 : 1)));
    // Shift strictly along true perpendicular outward normal of segment A->B so flared walls never pull inward
    const [snx, snz] = segOutNormalXZ(s.ax, s.az, s.bx, s.bz, s.onx, s.onz);
    return {
      ...s,
      ax: s.ax + snx * rec,
      az: s.az + snz * rec,
      bx: s.bx + snx * rec,
      bz: s.bz + snz * rec,
      onx: snx,
      onz: snz,
      thick: Math.max(minRemain, s.thick - rec * (symmetric ? 2 : 1)),
    };
  });
}

/**
 * Greedily merge consecutive collinear / low-curvature spans along a polyline into long wall boxes.
 * Guarantees zero gaps (exact shared vertices + SEG_OVERLAP) and never encroaches inward on apexes.
 */
function emitMergedSpans(solids, segs, {
  maxRun = 10,
  maxLen = 58,
  maxErrOut = 0.14,
  maxErrIn = 0.05,
  maxErrY = 0.24,
  minNormDot = 0.94,
  baseOff,
  height,
  idPrefix,
}) {
  const m = segs.length;
  let i = 0;
  while (i < m) {
    const S0 = segs[i];
    if (!S0) { i++; continue; }
    let end = i;
    let minThick = S0.thick;
    let maxThick = S0.thick;

    for (let cand = i + 1; cand < m && (cand - i) < maxRun; cand++) {
      const SC = segs[cand];
      if (!SC) break;
      if (SC.kind !== S0.kind) break;
      // Contiguity check (prevents bridging across gaps in pitwall/kerb runs)
      const prev = segs[cand - 1];
      if (Math.hypot(SC.ax - prev.bx, SC.az - prev.bz) > 0.25) break;

      const nextMinT = Math.min(minThick, SC.thick);
      const nextMaxT = Math.max(maxThick, SC.thick);
      if (nextMaxT - nextMinT > 0.30) break;

      const dx = SC.bx - S0.ax;
      const dz = SC.bz - S0.az;
      const lenXZ = Math.hypot(dx, dz);
      if (lenXZ < 0.05 || lenXZ > maxLen) break;

      // Chord outward normal oriented consistently with S0's outward normal
      let cnx = -dz / lenXZ, cnz = dx / lenXZ;
      if (cnx * S0.onx + cnz * S0.onz < 0) { cnx = -cnx; cnz = -cnz; }

      let ok = true;
      for (let k = i; k <= cand; k++) {
        const SK = segs[k];
        if (SK.onx * cnx + SK.onz * cnz < minNormDot) { ok = false; break; }
        // Test intermediate vertices (end of every segment k < cand)
        if (k < cand) {
          const vx = SK.bx - S0.ax;
          const vz = SK.bz - S0.az;
          const u = (vx * dx + vz * dz) / (lenXZ * lenXZ);
          if (u < -0.02 || u > 1.02) { ok = false; break; }
          // Signed deviation along outward normal: >0 means true vertex is outward of chord (chord pulls INWARD!)
          const devOut = vx * cnx + vz * cnz;
          if (devOut > maxErrIn || devOut < -maxErrOut) { ok = false; break; }
          const yInterp = S0.ay + (SC.by - S0.ay) * u;
          if (Math.abs(SK.by - yInterp) > maxErrY) { ok = false; break; }
        }
      }
      if (!ok) break;
      end = cand;
      minThick = nextMinT;
      maxThick = nextMaxT;
    }

    const SE = segs[end];
    let onx = S0.onx + SE.onx;
    let onz = S0.onz + SE.onz;
    const olen = Math.hypot(onx, onz) || 1;
    onx /= olen; onz /= olen;

    // Trim gap-adjacent endpoints (e.g. open pit-garage boundary) so backing boxes never overhang into open bays.
    // Pit-wall backing boxes are already recessed 0.06 m laterally inside the visual concrete faces, so keep
    // their nose/tail longitudinally flush (zero overhang into pit entry/exit and zero nose gap).
    const gapBefore = i > 0 && !segs[i - 1];
    const gapAfter = end + 1 < m && !segs[end + 1];
    let ax = S0.ax, ay = S0.ay, az = S0.az;
    let bx = SE.bx, by = SE.by, bz = SE.bz;
    if ((gapBefore || gapAfter) && S0.kind !== 'pitwall') {
      const dx = bx - ax, dy = by - ay, dz = bz - az;
      const len = Math.hypot(dx, dy, dz);
      if (len > 0.25) {
        const trim = 0.06 / len;
        if (gapBefore) { ax += dx * trim; ay += dy * trim; az += dz * trim; }
        if (gapAfter)  { bx -= dx * trim; by -= dy * trim; bz -= dz * trim; }
      }
    }

    const span = makeWallSpan(
      ax, ay, az,
      bx, by, bz,
      onx, onz,
      minThick,
      baseOff,
      height,
      S0.kind,
      `${idPrefix}_${S0.idx}`,
      (gapBefore || gapAfter) ? 0 : SEG_OVERLAP,
    );
    if (span) solids.push(span);
    i = end + 1;
  }
}

/**
 * Internal helper: sample track wall segments + split out open pit-garage frontage [openStart, openEnd]
 * cleanly at exact station coordinates.
 */
function buildTrackWallPartitions(path, opts = {}) {
  const stepM = opts.stepM || 6.0;
  const n = Math.max(48, Math.round(path.length / stepM));
  const ds = path.length / n;

  const stations = new Array(n);
  for (let i = 0; i < n; i++) {
    const s = i * ds;
    const a = path.at(s, {});
    const e = path.edge(s, {});
    stations[i] = { i, s, a, e };
  }

  const pitBounds = opts.openPitGarages === false
    ? null
    : computePitBuildingBounds(path, opts.pitBuilding || null, opts.pitBoxes ?? 11);

  // Helper: evaluate exact wall point at arbitrary s on side sg
  const wallPtAt = (sRaw, sg) => {
    const s = path.wrap(sRaw);
    const a = path.at(s, {});
    const e = path.edge(s, {});
    const w = sg > 0 ? e.wallL : e.wallR;
    return {
      s, a, e,
      x: a.x + sg * w * a.nx,
      y: a.y,
      z: a.z + sg * w * a.nz,
      nx: sg * a.nx,
      nz: sg * a.nz,
    };
  };

  // Trim wall backing thickness wherever a non-adjacent lane runs right behind the barrier
  // (e.g. narrow two-way medians on street circuits like Baku), testing A, mid, and B along true segment normal.
  const trimMedianThick = (sRef, ax, ay, az, bx, by, bz, snx, snz) => {
    let spanThick = WALL_THICK;
    const pts = [
      [ax, ay, az],
      [0.5 * (ax + bx), 0.5 * (ay + by), 0.5 * (az + bz)],
      [bx, by, bz],
    ];
    for (let j = 0; j < n; j++) {
      let dsWrap = Math.abs(stations[j].s - sRef);
      if (dsWrap > path.length * 0.5) dsWrap = path.length - dsWrap;
      if (dsWrap < 42) continue;
      const J = stations[j].a;
      const wmy = pts[1][1];
      if (Math.abs(J.y - wmy) > 3.5) continue;
      const dxM = pts[1][0] - J.x, dzM = pts[1][2] - J.z;
      if (dxM * dxM + dzM * dzM > 32 * 32) continue;
      for (let p = 0; p < 3; p++) {
        const dx = pts[p][0] - J.x, dz = pts[p][2] - J.z;
        const tJ = dx * J.tx + dz * J.tz;
        if (Math.abs(tJ) > stepM * 1.25) continue;
        const dJ = dx * J.nx + dz * J.nz;
        const sgJ = dJ >= 0 ? 1 : -1;
        const approach = -(snx * J.nx + snz * J.nz) * sgJ;
        if (approach > 0.10) {
          const safeJ = sgJ > 0 ? stations[j].e.wallL : stations[j].e.wallR;
          // Leave 0.12 m safety clearance before the opposing visible wall face
          const avail = (Math.abs(dJ) - safeJ - 0.12) / approach;
          if (avail < spanThick) spanThick = Math.max(WALL_MIN_THICK, avail);
        }
      }
    }
    return spanThick;
  };

  const makeSeg = (idx, pA, pB, sg, kind) => {
    let hx = pA.nx + pB.nx, hz = pA.nz + pB.nz;
    const hl = Math.hypot(hx, hz) || 1;
    hx /= hl; hz /= hl;
    const [snx, snz] = segOutNormalXZ(pA.x, pA.z, pB.x, pB.z, hx, hz);
    const thick = trimMedianThick(pA.s, pA.x, pA.y, pA.z, pB.x, pB.y, pB.z, snx, snz);
    return {
      idx,
      ax: pA.x, ay: pA.y, az: pA.z,
      bx: pB.x, by: pB.y, bz: pB.z,
      onx: snx, onz: snz,
      thick,
      kind,
    };
  };

  const pushWallSubdivided = (outArr, idx, s0, sSpan, pA, pB, sg, kind) => {
    const chord = Math.hypot(pB.x - pA.x, pB.z - pA.z);
    if (chord <= 7.5 || sSpan <= 0.1) {
      outArr.push(makeSeg(idx, pA, pB, sg, kind));
      return;
    }
    // Wide-runoff outer hairpins sweep 15-35 m of outer barrier in one 6 m centerline step;
    // subdivide so straight chord sagitta never cuts inside the curved outer barrier.
    const sub = Math.min(8, Math.ceil(chord / 7.0));
    let prev = pA;
    for (let k = 1; k <= sub; k++) {
      const next = k === sub ? pB : wallPtAt(s0 + (sSpan * k) / sub, sg);
      outArr.push(makeSeg(k === 1 ? idx : `${idx}_${k}`, prev, next, sg, kind));
      prev = next;
    }
  };

  const wallSegsL = [];
  const wallSegsR = [];
  const pitFrontSegs = [];
  const pitSegs = [];
  const kerbSegsL = [];
  const kerbSegsR = [];
  const sausageSegsL = [];
  const sausageSegsR = [];

  for (let i = 0; i < n; i++) {
    const A = stations[i];
    const B = stations[(i + 1) % n];
    const sSpan = ds;

    for (const sg of [1, -1]) {
      const wA = sg > 0 ? A.e.wallL : A.e.wallR;
      const wB = sg > 0 ? B.e.wallL : B.e.wallR;
      const pA = {
        s: A.s, a: A.a, e: A.e,
        x: A.a.x + sg * wA * A.a.nx, y: A.a.y, z: A.a.z + sg * wA * A.a.nz,
        nx: sg * A.a.nx, nz: sg * A.a.nz,
      };
      const pB = {
        s: B.s, a: B.a, e: B.e,
        x: B.a.x + sg * wB * B.a.nx, y: B.a.y, z: B.a.z + sg * wB * B.a.nz,
        nx: sg * B.a.nx, nz: sg * B.a.nz,
      };
      const kind = inferBarrierKind(path, B.a, B.e, sg, i);
      const outArr = sg > 0 ? wallSegsL : wallSegsR;

      // Split pit-building open garage frontage [openStart, openEnd] matching barriers.js:10-14
      let handledByPitOpen = false;
      if (pitBounds && sg === pitBounds.sign && (A.e.pitLaneD !== null || B.e.pitLaneD !== null)) {
        const oA = path.wrap(A.s - pitBounds.entryS);
        const oB = path.wrap(B.s - pitBounds.entryS);
        if (oA <= pitBounds.zoneLen + 12 && oB <= pitBounds.zoneLen + 12 && oB > oA) {
          const { openStart, openEnd } = pitBounds;
          if (oA >= openStart && oB <= openEnd) {
            outArr.push(null);
            pitFrontSegs.push(makeSeg(i, pA, pB, sg, 'concrete'));
            handledByPitOpen = true;
          } else if (oA < openStart && oB > openStart) {
            const p0 = wallPtAt(pitBounds.entryS + openStart, sg);
            if (Math.hypot(p0.x - pA.x, p0.z - pA.z) > 0.05) {
              pushWallSubdivided(outArr, i, A.s, openStart - oA, pA, p0, sg, kind);
            }
            outArr.push(null);
            if (oB <= openEnd) {
              if (Math.hypot(pB.x - p0.x, pB.z - p0.z) > 0.05) {
                pitFrontSegs.push(makeSeg(i, p0, pB, sg, 'concrete'));
              }
            } else {
              const p1 = wallPtAt(pitBounds.entryS + openEnd, sg);
              pitFrontSegs.push(makeSeg(i, p0, p1, sg, 'concrete'));
              if (Math.hypot(pB.x - p1.x, pB.z - p1.z) > 0.05) {
                pushWallSubdivided(outArr, `${i}_e`, pitBounds.entryS + openEnd, oB - openEnd, p1, pB, sg, kind);
              }
            }
            handledByPitOpen = true;
          } else if (oA < openEnd && oB > openEnd) {
            const p1 = wallPtAt(pitBounds.entryS + openEnd, sg);
            if (Math.hypot(p1.x - pA.x, p1.z - pA.z) > 0.05) {
              pitFrontSegs.push(makeSeg(i, pA, p1, sg, 'concrete'));
            }
            outArr.push(null);
            if (Math.hypot(pB.x - p1.x, pB.z - p1.z) > 0.05) {
              pushWallSubdivided(outArr, i, pitBounds.entryS + openEnd, oB - openEnd, p1, pB, sg, kind);
            }
            handledByPitOpen = true;
          }
        }
      }
      if (!handledByPitOpen) {
        pushWallSubdivided(outArr, i, A.s, sSpan, pA, pB, sg, kind);
      }
    }

    // --- 2. Kerbs & raised inner-apex sausage kerbs (exact 1:1 parity with js/scenery/ribbon.js:166)
    for (const sg of [1, -1]) {
      const kA = sg > 0 ? A.e.kerbL : A.e.kerbR;
      const kB = sg > 0 ? B.e.kerbL : B.e.kerbR;
      if (kA <= 0.05 || kB <= 0.05) continue;

      const dA = A.e.halfW + 0.02;
      const dB = B.e.halfW + 0.02;
      const kW = 0.5 * (kA + kB);
      const ax = A.a.x + sg * dA * A.a.nx;
      const az = A.a.z + sg * dA * A.a.nz;
      const bx = B.a.x + sg * dB * B.a.nx;
      const bz = B.a.z + sg * dB * B.a.nz;
      let hx = sg * (A.a.nx + B.a.nx);
      let hz = sg * (A.a.nz + B.a.nz);
      const [onx, onz] = segOutNormalXZ(ax, az, bx, bz, hx, hz);

      const kSeg = { idx: i, ax, ay: A.a.y, az, bx, by: B.a.y, bz, onx, onz, thick: kW, kind: 'kerb' };
      if (sg > 0) kerbSegsL.push(kSeg); else kerbSegsR.push(kSeg);

      // Raised yellow sausage kerb behind tight apex kerbs ONLY on permanent circuits (!path.walls)
      // matching ribbon.js:166 exactly so zero invisible sausage kerbs exist on street or gentle corners.
      const room = (sg > 0 ? B.e.wallL : B.e.wallR) - B.e.halfW - kB;
      const lineB = B.a.line || 0;
      const cornerB = B.a.corner || 0;
      const hasVisualSausage = !path.walls
        && kA > 0.5 && kB > 0.5
        && cornerB > 0.985
        && Math.abs(B.a.k) > 0.034
        && lineB * sg > B.e.halfW * 0.35
        && room > 1.4;
      if (hasVisualSausage) {
        const sOffA = A.e.halfW + kA + 0.24;
        const sOffB = B.e.halfW + kB + 0.24;
        const sax = A.a.x + sg * sOffA * A.a.nx;
        const saz = A.a.z + sg * sOffA * A.a.nz;
        const sbx = B.a.x + sg * sOffB * B.a.nx;
        const sbz = B.a.z + sg * sOffB * B.a.nz;
        const sSeg = { idx: i, ax: sax, ay: A.a.y, az: saz, bx: sbx, by: B.a.y, bz: sbz, onx, onz, thick: 0.34, kind: 'sausage_kerb' };
        if (sg > 0) sausageSegsL.push(sSeg); else sausageSegsR.push(sSeg);
      }
    }
  }

  // --- 3. Pit wall separating main track and pit lane
  // Sample every canonical TrackPath._pitWall run from exact start to exact end so visual
  // pit_wall_2m / edge-furniture panels and Rapier pitwall colliders align 1:1 with zero
  // missing-collider gaps and zero invisible overhang into pit entry or exit.
  {
    const pw = path._pitWall;
    const hw = PIT.wallHalf || 0.3;
    const runs = pitWallRuns(path);
    const aTmp = {};
    for (let r = 0; r < runs.length; r++) {
      const { i0, len } = runs[r];
      const sStart = i0 * path.ds;
      const spanLen = (len - 1) * path.ds;
      const segCount = Math.max(1, Math.ceil(spanLen / stepM));
      const segStep = spanLen / segCount;
      const pts = new Array(segCount + 1);
      for (let k = 0; k <= segCount; k++) {
        const o = k === segCount ? spanLen : k * segStep;
        const s = path.wrap(sStart + o);
        const a = path.at(s, aTmp);
        const u = o / path.ds;
        const ki = Math.min(len - 2, Math.floor(u));
        const f = u - ki;
        const ia = (i0 + ki) % path.n;
        const ib = (i0 + ki + 1) % path.n;
        const pwD = pw[ia] + f * (pw[ib] - pw[ia]);
        const sg = pwD > 0 ? 1 : -1;
        const dIn = Math.abs(pwD) - hw;
        pts[k] = {
          s,
          sg,
          x: a.x + sg * dIn * a.nx,
          y: a.y,
          z: a.z + sg * dIn * a.nz,
          nx: a.nx,
          nz: a.nz,
        };
      }
      // Bracket each run with null sentinels so emitMergedSpans applies zero longitudinal overhang
      // at the pit-entry nose and pit-exit tail while keeping internal joins overlapped.
      if (!pitSegs.length) pitSegs.push(null);
      for (let k = 0; k < segCount; k++) {
        const A = pts[k];
        const B = pts[k + 1];
        const sg = B.sg;
        const hx = sg * (A.nx + B.nx);
        const hz = sg * (A.nz + B.nz);
        const [onx, onz] = segOutNormalXZ(A.x, A.z, B.x, B.z, hx, hz);
        const idx = Math.floor(A.s / ds) % n;
        pitSegs.push({
          idx,
          ax: A.x, ay: A.y, az: A.z,
          bx: B.x, by: B.y, bz: B.z,
          onx, onz,
          thick: hw * 2.0,
          kind: 'pitwall',
        });
      }
      pitSegs.push(null);
    }
  }

  return { n, stations, pitBounds, wallSegsL, wallSegsR, pitFrontSegs, pitSegs, kerbSegsL, kerbSegsR, sausageSegsL, sausageSegsR };
}

/**
 * Build temporary closure barrier solids spanning ONLY the open pit-garage frontage [o0+4.0, o1-0.5].
 * Registered under tag 'track-pit-front' by world.js so headless worlds without procedural props stay
 * 100% enclosed, and removed by props.js as soon as real open pit_garage_bay colliders are mounted.
 */
export function buildPitFrontClosureSolids(path, opts = {}) {
  const solids = [];
  if (!path || !path.length) return solids;
  const part = buildTrackWallPartitions(path, opts);
  if (!part.pitBounds || !part.pitFrontSegs.length) return solids;
  const sg = part.pitBounds.sign;
  emitWallRibbons(solids, part.pitFrontSegs, {
    sg,
    baseOff: -WALL_BASE_DROP,
    height: WALL_HEIGHT,
    kind: 'concrete',
    id: sg > 0 ? 'wall_L_pitfront_ribbon' : 'wall_R_pitfront_ribbon',
  });
  const back = recessBackingSegs(part.pitFrontSegs, WALL_BACK_RECESS, 0.12, false);
  emitMergedSpans(solids, back, {
    maxRun: 16, maxLen: 96, maxErrOut: 0.20, maxErrIn: 0.04, maxErrY: 0.45, minNormDot: 0.90,
    baseOff: -WALL_BASE_DROP, height: WALL_HEIGHT,
    idPrefix: sg > 0 ? 'wall_L_pitfront' : 'wall_R_pitfront',
  });
  return solids;
}

/**
 * Build the complete watertight solid collider list for a TrackPath:
 * - Outer left & right continuous barriers (concrete / armco / tecpro / tyre + catch fence height)
 *   with exact barriers.js opening along pit garage fronts when openPitGarages !== false
 * - Pit wall separating track and pit lane (with pit entry / exit openings)
 * - Track deck + run-off + pit lane + open pit garage apron terrain trimesh
 * - Kerbs ('kerb') and apex sausage kerbs ('sausage_kerb') matching ribbon.js 1:1
 *
 * Pure math — works identically headless in Node and in browser sessions.
 */
export function buildTrackSolids(path, opts = {}) {
  const solids = [];
  if (!path || !path.length) return solids;

  const {
    n, stations, pitBounds,
    wallSegsL, wallSegsR, pitSegs,
    kerbSegsL, kerbSegsR, sausageSegsL, sausageSegsR,
  } = buildTrackWallPartitions(path, opts);

  // Emit continuous welded inner wall ribbons (zero segment end-caps, zero internal seam snags)
  // backed 0.16 m behind by thick solid volumetric boxes (zero tunnelling at 350 km/h).
  emitWallRibbons(solids, wallSegsL, { sg: +1, baseOff: -WALL_BASE_DROP, height: WALL_HEIGHT, kind: path.walls ? 'concrete' : 'armco', id: 'wall_L_ribbon' });
  emitWallRibbons(solids, wallSegsR, { sg: -1, baseOff: -WALL_BASE_DROP, height: WALL_HEIGHT, kind: path.walls ? 'concrete' : 'armco', id: 'wall_R_ribbon' });
  emitPitWallRibbons(solids, pitSegs, n, { baseOff: -0.8, height: PIT_WALL_HEIGHT });

  const wallBackL = recessBackingSegs(wallSegsL, WALL_BACK_RECESS, 0.12, false);
  const wallBackR = recessBackingSegs(wallSegsR, WALL_BACK_RECESS, 0.12, false);
  const pitBack   = recessBackingSegs(pitSegs, 0.06, 0.12, true);

  // Emit merged long wall, pitwall, kerb & sausage spans (5-6x fewer shapes, zero inward protrusions)
  emitMergedSpans(solids, wallBackL, { maxRun: 16, maxLen: 96, maxErrOut: 0.22, maxErrIn: 0.04, maxErrY: 0.45, minNormDot: 0.90, baseOff: -WALL_BASE_DROP, height: WALL_HEIGHT, idPrefix: 'wall_L' });
  emitMergedSpans(solids, wallBackR, { maxRun: 16, maxLen: 96, maxErrOut: 0.22, maxErrIn: 0.04, maxErrY: 0.45, minNormDot: 0.90, baseOff: -WALL_BASE_DROP, height: WALL_HEIGHT, idPrefix: 'wall_R' });
  emitMergedSpans(solids, pitBack,   { maxRun: 12, maxLen: 72, maxErrOut: 0.10, maxErrIn: 0.04, maxErrY: 0.25, minNormDot: 0.95, baseOff: -0.8, height: PIT_WALL_HEIGHT, idPrefix: 'pitwall' });
  emitMergedSpans(solids, kerbSegsL, { maxRun: 10, maxLen: 56, maxErrOut: 0.12, maxErrIn: 0.05, maxErrY: 0.10, minNormDot: 0.94, baseOff: -0.14, height: 0.020, idPrefix: 'kerb_L' });
  emitMergedSpans(solids, kerbSegsR, { maxRun: 10, maxLen: 56, maxErrOut: 0.12, maxErrIn: 0.05, maxErrY: 0.10, minNormDot: 0.94, baseOff: -0.14, height: 0.020, idPrefix: 'kerb_R' });
  emitMergedSpans(solids, sausageSegsL, { maxRun: 5, maxLen: 26, maxErrOut: 0.06, maxErrIn: 0.04, maxErrY: 0.05, minNormDot: 0.96, baseOff: -0.08, height: 0.065, idPrefix: 'sausage_L' });
  emitMergedSpans(solids, sausageSegsR, { maxRun: 5, maxLen: 26, maxErrOut: 0.06, maxErrIn: 0.04, maxErrY: 0.05, minNormDot: 0.96, baseOff: -0.08, height: 0.065, idPrefix: 'sausage_R' });

  // --- 4. Continuous Watertight Track Deck + Run-off + Pit-Lane + Open Pit-Garage Floor Trimesh
  // Upward-facing (+Y) normals across 5 columns (+limL, +halfW, 0, -halfW, -limR) covering
  // road, kerbs, grass, gravel, run-off, and full pit lane + open garage bays on every circuit.
  // Clamping inner-bend offsets by curvature radius prevents ribbon self-intersection at hairpins & chicanes.
  const COLS = 5;
  const positions = new Float32Array(n * COLS * 3);
  const indices = new Uint32Array(n * (COLS - 1) * 6);
  const pitInfo = path.pit;

  for (let i = 0; i < n; i++) {
    const { a, e } = stations[i];
    const absK = Math.abs(a.k || 0);
    const maxIn = absK > 1e-4 ? Math.max(e.halfW + 1.2, 0.86 / absK) : 1e6;
    let extL = e.wallL + 2.5;
    let extR = e.wallR + 2.5;
    if (pitInfo && typeof pitInfo.laneD === 'function') {
      const ld = pitInfo.laneD(a.s);
      if (ld != null && Number.isFinite(ld)) {
        const pitSpan = Math.abs(ld) + 6.5;
        if (ld > 0) extL = Math.max(extL, pitSpan);
        else extR = Math.max(extR, pitSpan);
      }
    }
    // Extend solid floor across entire 7.4 m open pit garage bay depth (clamped to adjacent free space)
    if (pitBounds && e.pitLaneD !== null) {
      const o = path.wrap(a.s - pitBounds.entryS);
      if (o >= pitBounds.o0 - 4 && o <= pitBounds.o1 + 4) {
        const sideIdx = pitBounds.sign > 0 ? 0 : 1;
        const wPit = pitBounds.sign > 0 ? e.wallL : e.wallR;
        const rawFree = path.freeRaw && path.freeRaw[sideIdx]
          ? path.freeRaw[sideIdx][Math.round(path.wrap(a.s) / path.ds) % path.n]
          : (wPit + 12.0);
        const garageFloorSpan = Math.min(wPit + 9.2, Math.max(wPit + 3.5, rawFree - 0.5));
        if (pitBounds.sign > 0) extL = Math.max(extL, garageFloorSpan);
        else extR = Math.max(extR, garageFloorSpan);
      }
    }
    const limL = a.k > 0 ? Math.min(extL, maxIn) : extL;
    const limR = a.k < 0 ? Math.min(extR, maxIn) : extR;
    const dCols = [
      +limL,
      +e.halfW,
      0,
      -e.halfW,
      -limR,
    ];
    for (let c = 0; c < COLS; c++) {
      const d = dCols[c];
      const base = (i * COLS + c) * 3;
      positions[base + 0] = a.x + d * a.nx;
      // 0.02 m downward recess clears normal chassis bottoms (y = +0.12 m) & Eau Rouge chord sag
      // while keeping roads, kerbs, pit lane, and run-off 100% solid for every dynamic body.
      positions[base + 1] = a.y - 0.02;
      positions[base + 2] = a.z + d * a.nz;
    }
  }

  let ptr = 0;
  for (let i = 0; i < n; i++) {
    const iNext = (i + 1) % n;
    for (let c = 0; c < COLS - 1; c++) {
      const v00 = i * COLS + c;
      const v01 = i * COLS + c + 1;
      const v10 = iNext * COLS + c;
      const v11 = iNext * COLS + c + 1;
      // Upward (+Y) counter-clockwise winding: (v11 - v00) x (v10 - v00) -> +Y
      indices[ptr++] = v00; indices[ptr++] = v11; indices[ptr++] = v10;
      indices[ptr++] = v00; indices[ptr++] = v01; indices[ptr++] = v11;
    }
  }

  solids.push({
    shape: 'trimesh',
    pos: [0, 0, 0],
    quat: [0, 0, 0, 1],
    positions,
    indices,
    kind: 'terrain',
    id: 'track_terrain_ribbon',
  });

  return solids;
}

/**
 * Fallback extractor for legacy scenery structures (bridges, tunnels, pit building, gantry legs,
 * grandstands, marshal huts, signs, trees) present in track.scenery.propLayout when modular
 * builders are disabled or haven't emitted colliders for a category yet.
 */
export function buildSceneryFallbackSolids(scn, path, existingTags = new Set()) {
  const solids = [];
  if (!scn) return solids;

  // Tunnel roofs & inner walls (solid concrete shells so cars can never leave tunnels)
  if (Array.isArray(scn.tunnels) && path) {
    for (let ti = 0; ti < scn.tunnels.length; ti++) {
      const tun = scn.tunnels[ti];
      const s0 = tun.s0 ?? tun.from ?? tun.start ?? 0;
      const s1 = tun.s1 ?? tun.to ?? tun.end ?? 0;
      const spanLen = s1 > s0 ? s1 - s0 : (s0 > s1 ? path.wrap(s1 - s0) : 0);
      if (spanLen < 4) continue;
      const roofY = (tun.height ?? 6.0) + 0.3;
      const segs = Math.max(2, Math.ceil(spanLen / 6));
      const ds = spanLen / segs;
      for (let k = 0; k < segs; k++) {
        const A = path.at(path.wrap(s0 + k * ds), {});
        const B = path.at(path.wrap(s0 + (k + 1) * ds), {});
        const eA = path.edge(path.wrap(s0 + k * ds), {});
        const roofW = eA.wallL + eA.wallR + 1.5;
        const dMid = 0.5 * (eA.wallL - eA.wallR);
        const ax = A.x + dMid * A.nx, az = A.z + dMid * A.nz;
        const bx = B.x + dMid * B.nx, bz = B.z + dMid * B.nz;
        const seg = Math.hypot(bx - ax, B.y - A.y, bz - az);
        if (seg < 0.5) continue;
        const fx = (bx - ax) / seg, fy = (B.y - A.y) / seg, fz = (bz - az) / seg;
        let rx = A.nx, ry = 0, rz = A.nz;
        const dotRF = rx * fx + ry * fy + rz * fz;
        rx -= dotRF * fx; ry -= dotRF * fy; rz -= dotRF * fz;
        const rl = Math.hypot(rx, ry, rz) || 1;
        rx /= rl; ry /= rl; rz /= rl;
        let ux = fy * rz - fz * ry, uy = fz * rx - fx * rz, uz = fx * ry - fy * rx;
        if (uy < 0) { ux = -ux; uy = -uy; uz = -uz; rx = -rx; ry = -ry; rz = -rz; }
        const ul = Math.hypot(ux, uy, uz) || 1;
        solids.push({
          shape: 'box',
          pos: [0.5 * (ax + bx), 0.5 * (A.y + B.y) + roofY, 0.5 * (az + bz)],
          quat: basisQuat(rx, ry, rz, ux / ul, uy / ul, uz / ul, fx, fy, fz),
          half: [roofW * 0.5, 0.5, seg * 0.5 + 0.25],
          kind: 'concrete',
          id: `tunnel_roof_${ti}_${k}`,
        });
      }
    }
  }

  // Fallback propLayout instances ONLY if 'props' builder hasn't registered them
  const layout = scn.propLayout;
  if (layout && Array.isArray(layout.instances) && !existingTags.has('props')) {
    const KIND_MAP = {
      grandstands: { kind: 'grandstand', half: [9.0, 5.5, 5.0] },
      pitBuilding: { kind: 'building',   half: [8.0, 4.5, 5.0] },
      raceControl: { kind: 'building',   half: [4.5, 6.0, 4.5] },
      marshal:     { kind: 'marshal',    half: [1.4, 1.5, 1.4] },
      signs:       { kind: 'sign',       half: [0.6, 0.7, 0.15], breakable: true },
      poles:       { kind: 'pole',       r: 0.16, h: 6.0, breakable: true },
    };
    for (let i = 0; i < layout.instances.length; i++) {
      const inst = layout.instances[i];
      if (!inst || !inst.pos) continue;
      if (inst.category === 'gantries' || (inst.piece && inst.piece.includes('gantry'))) {
        // Two gantry legs + high overhead span (never block road underneath!)
        const yaw = inst.yaw || 0;
        const spanHalf = (inst.span || 16) * 0.5;
        const cx = inst.pos[0], cy = inst.pos[1], cz = inst.pos[2];
        const rx = Math.cos(yaw), rz = -Math.sin(yaw);
        const q = [0, Math.sin(yaw * 0.5), 0, Math.cos(yaw * 0.5)];
        for (const side of [-1, 1]) {
          solids.push({
            shape: 'box',
            pos: [cx + side * spanHalf * rx, cy + 3.2, cz + side * spanHalf * rz],
            quat: q,
            half: [0.45, 3.2, 0.45],
            kind: 'gantry',
            id: `gantry_leg_${i}_${side > 0 ? 'L' : 'R'}`,
          });
        }
        solids.push({
          shape: 'box',
          pos: [cx, cy + 6.4, cz],
          quat: q,
          half: [spanHalf + 0.5, 0.65, 0.6],
          kind: 'gantry',
          id: `gantry_deck_${i}`,
        });
        continue;
      }
      const spec = KIND_MAP[inst.category];
      if (!spec) continue;
      const yaw = inst.yaw || 0;
      const q = [0, Math.sin(yaw * 0.5), 0, Math.cos(yaw * 0.5)];
      const sx = inst.scale ? (Array.isArray(inst.scale) ? inst.scale[0] : inst.scale) : 1;
      const sy = inst.scale ? (Array.isArray(inst.scale) ? inst.scale[1] : inst.scale) : 1;
      const sz = inst.scale ? (Array.isArray(inst.scale) ? inst.scale[2] : inst.scale) : 1;
      if (spec.r) {
        solids.push({
          shape: 'cylinder',
          pos: [inst.pos[0], inst.pos[1] + spec.h * sy * 0.5, inst.pos[2]],
          quat: q,
          r: spec.r * sx,
          h: spec.h * sy,
          kind: spec.kind,
          breakable: !!spec.breakable,
          id: `${spec.kind}_${i}`,
        });
      } else {
        const hx = (inst.half ? inst.half[0] : spec.half[0]) * sx;
        const hy = (inst.half ? inst.half[1] : spec.half[1]) * sy;
        const hz = (inst.half ? inst.half[2] : spec.half[2]) * sz;
        solids.push({
          shape: 'box',
          pos: [inst.pos[0], inst.pos[1] + hy, inst.pos[2]],
          quat: q,
          half: [hx, hy, hz],
          kind: spec.kind,
          breakable: !!spec.breakable,
          id: `${spec.kind}_${i}`,
        });
      }
    }
  }

  return solids;
}
