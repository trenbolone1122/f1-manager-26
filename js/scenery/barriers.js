// Barriers along the wall line reported by TrackPath.edge(): concrete + catch fence on street circuits, Armco on
// permanent ones with Tecpro/tyre walls in front where there is a runoff trap, pit wall, bridge parapets, and
// retaining skirts where the ground outside is lower than the track. Owner: track_builder.
import { PIT } from '../trackpath.js';
import { extendCatchFences, dressBarrierRuns } from './edge-furniture.js';

// kind at a station and side: 'concrete' | 'armco' | 'tecpro' | 'tyre' | 'none'
export function barrierKind(path, st, sg, scn) {
  const e = st.e, L = sg > 0;
  if (st.bridge) return 'concrete';
  if (scn.pitBuilding && e.pitLaneD !== null && (e.pitLaneD > 0) === L) {
    const o = path.wrap(st.s - path.pit.entryS);
    if (o > scn.pitBuilding.o0 + 4.0 && o < scn.pitBuilding.o1 - 0.5) return 'none';
    return 'concrete';
  }
  if (path.walls) {
    // [physics_engineer] Only place 1.65 m thick TecPro blocks behind street corners when behind-wall room exceeds 1.8 m
    // so narrow two-way street medians (e.g. Baku s=2489 vs s=4691) never poke TecPro into the opposing lane.
    const w = L ? e.wallL : e.wallR;
    const freeIdx = L ? 0 : 1;
    const freeBehind = path.freeRaw && path.freeRaw[freeIdx]
      ? path.freeRaw[freeIdx][Math.round(path.wrap(st.s) / path.ds) % path.n] - w
      : 99;
    return Math.abs(st.k) > 0.032 && st.k * sg < 0 && freeBehind > 1.8 && !(scn.inTunnel && scn.inTunnel(st.s, 12)) ? 'tecwall' : 'concrete';   // TecPro on the outside of tight street corners
  }
  const rn = L ? e.runL : e.runR, type = L ? e.typeL : e.typeR;
  const blk = Math.floor(st.s / 36);
  if (rn > 4 && type !== 'grass') return (blk * 7 + (L ? 3 : 0)) % 5 < 3 || type === 'asphalt' ? 'tecpro' : 'tyre';
  return 'armco';
}

export function buildBarriers(path, stations, batch, scn, terrain, opts = {}) {
  extendCatchFences(path, scn);
  const rail = !!(scn.rail && batch.specs && batch.specs.rail);
  const FENCE_H = 3.2;            // debris fence above the wall: about 4.2 m to the top cable
  const tmp = {};
  const fenceZones = scn.fenceZones || (() => path.walls);
  const rawFence = (S, sg) => !!(fenceZones(S, sg) || S.bridge);
  const wantFenceAt = (idx, sg) => {
    const S = stations[idx];
    if (rawFence(S, sg)) return true;
    // Bridge 1- or 2-station (4-8 m) micro-holes between adjacent fenced runs
    const p1 = idx > 0 && rawFence(stations[idx - 1], sg);
    const p2 = idx > 1 && rawFence(stations[idx - 2], sg);
    const n1 = idx + 1 < stations.length && rawFence(stations[idx + 1], sg);
    const n2 = idx + 2 < stations.length && rawFence(stations[idx + 2], sg);
    return (p1 && (n1 || n2)) || (p2 && n1);
  };
  const fenceSpecAt = (S, sg) => {
    const k = barrierKind(path, S, sg, scn);
    if (k === 'none' || (scn.inTunnel && scn.inTunnel(S.s, 0.01))) return null;
    if (k === 'concrete') {
      const hasRail = rail && !S.bridge && (S.e.pitLaneD === null || (S.e.pitLaneD > 0) !== (sg > 0));
      return hasRail
        ? { piece: 'debris_fence_ground_3m', dOff: 0.42, yOff: 0.0, fD: 0.225, fY0: 1.05, fY1: 1.05 + FENCE_H }
        : { piece: 'debris_fence_wall_3m',   dOff: 0.26, yOff: 1.08, fD: 0.225, fY0: 1.05, fY1: 1.05 + FENCE_H };
    }
    if (k === 'tecwall') {
      const fD = opts.low ? 0.8 : 1.22, fY0 = opts.low ? 1.05 : 1.2;
      return { piece: 'debris_fence_wall_3m', dOff: 1.26, yOff: 1.08, fD, fY0, fY1: fY0 + FENCE_H };
    }
    if (k === 'armco') return { piece: 'debris_fence_ground_3m', dOff: 0.52, yOff: 0.0, fD: 0.5, fY0: 0, fY1: 3.4 };
    const backOff = k === 'tecpro' ? 1.05 : 1.12;
    return { piece: 'debris_fence_ground_3m', dOff: backOff + 0.50, yOff: 0.0, fD: 1.6, fY0: 0, fY1: 3.4 };
  };
  // Ground-mounted fence vertex offset: flare smoothly on the narrower Armco segment before a wider Tecpro/tyre run
  // starts so the catchfence stays continuous without clipping the front corner of Tecpro or tyre stacks.
  const fenceOffAt = (idx, sg) => {
    const f = fenceSpecAt(stations[idx], sg);
    if (!f) return null;
    let dOff = f.dOff, fD = f.fD;
    if (f.piece === 'debris_fence_ground_3m' && idx + 1 < stations.length && wantFenceAt(idx + 1, sg)) {
      const fn = fenceSpecAt(stations[idx + 1], sg);
      if (fn && fn.piece === f.piece && fn.dOff > dOff) { dOff = fn.dOff; fD = Math.max(fD, fn.fD); }
    }
    return { piece: f.piece, dOff, yOff: f.yOff, fD, fY0: f.fY0, fY1: f.fY1 };
  };

  // Record replaceable legacy index ranges (excluding retaining skirts) and world-space runs for modular 3D props
  const legacyByBuf = new Map();
  const recLegacy = (buf, i0, i1) => {
    if (i1 <= i0) return;
    let rec = legacyByBuf.get(buf);
    if (!rec) { rec = { buf, ranges: [] }; legacyByBuf.set(buf, rec); }
    const rs = rec.ranges, prev = rs.length ? rs[rs.length - 1] : null;
    if (prev && prev[1] === i0) prev[1] = i1; else rs.push([i0, i1]);
  };
  const runsBySlot = new Map();
  const addRunSeg = (slot, piece, sg, q, pA, sA, pB, sB) => {
    let list = runsBySlot.get(slot);
    if (!list) { list = []; runsBySlot.set(slot, list); }
    const last = list.length ? list[list.length - 1] : null;
    if (last && last.lastQ === q - 1) {
      const pts = last.pts, n = pts.length;
      const dx = pts[n - 4] - pA[0], dy = pts[n - 3] - pA[1], dz = pts[n - 2] - pA[2];
      if (dx * dx + dy * dy + dz * dz < 0.04) {
        pts.push(pB[0], pB[1], pB[2], sB);
        last.lastQ = q;
        return;
      }
    }
    list.push({ piece, sg, pts: [pA[0], pA[1], pA[2], sA, pB[0], pB[1], pB[2], sB], firstQ: q, lastQ: q });
  };

  for (let q = 1; q < stations.length; q++) {
    const A = stations[q - 1], B = stations[q];
    for (const sg of [1, -1]) {
      const kind = barrierKind(path, B, sg, scn);
      const wa = sg > 0 ? A.e.wallL : A.e.wallR, wb = sg > 0 ? B.e.wallL : B.e.wallR;
      const P = (S, d, y) => [S.x + sg * d * S.nx, S.y + y, S.z + sg * d * S.nz];
      const emitRun = (role, piece, dOff, yOff, dOffA = dOff, yOffA = yOff) => {
        addRunSeg(piece + '|' + sg + '|' + role, piece, sg, q, P(A, wa + dOffA, yOffA), A.s, P(B, wb + dOff, yOff), B.s);
      };
      const emitFence = (wantFence) => {
        if (!wantFence) return;
        const fB = fenceOffAt(q, sg);
        if (!fB) return;
        const fA = wantFenceAt(q - 1, sg) ? fenceOffAt(q - 1, sg) : null;
        const dA = fA ? fA.dOff : fB.dOff;
        const yA = fA && fA.piece === fB.piece ? fA.yOff : fB.yOff;
        const fdA = fA ? fA.fD : fB.fD;
        const fy0A = fA && fA.piece === fB.piece ? fA.fY0 : fB.fY0;
        const fy1A = fA && fA.piece === fB.piece ? fA.fY1 : fB.fY1;
        const buf = batch.get('fence', B.x, B.z), i0 = buf.idx.length;
        const pts = [[A, wa + fdA, fy0A, A.s / 2.5, 0], [B, wb + fB.fD, fB.fY0, B.s / 2.5, 0], [B, wb + fB.fD, fB.fY1, B.s / 2.5, 1], [A, wa + fdA, fy1A, A.s / 2.5, 1]];
        const id = pts.map(([S, d, y, u, v]) => { const p = P(S, d, y); return buf.v(p[0], p[1], p[2], -sg * S.nx, 0, -sg * S.nz, u, v); });
        buf.quad(id[0], id[1], id[2], id[3]);
        recLegacy(buf, i0, buf.idx.length);
        emitRun('fence', fB.piece, fB.dOff, fB.yOff, dA, yA);
      };
      const face = (key, d0, y0, d1, y1, nx, ny, uA, uB, v0, v1, swap) => {
        const buf = batch.get(key, B.x, B.z);
        const i0 = buf.idx.length;
        const pts = [[A, wa + d0, y0, uA, v0], [B, wb + d0, y0, uB, v0], [B, wb + d1, y1, uB, v1], [A, wa + d1, y1, uA, v1]];
        const id = pts.map(([S, d, y, u, v]) => { const p = P(S, d, y); return buf.v(p[0], p[1], p[2], sg * nx * S.nx, ny, sg * nx * S.nz, swap ? v : u, swap ? u : v); });
        buf.quad(id[0], id[1], id[2], id[3]);
        recLegacy(buf, i0, buf.idx.length);
      };
      // ground level just outside the wall (retaining skirt when it is lower than the track — kept by props)
      const wantFence = wantFenceAt(q, sg);
      const fCur = wantFence ? fenceOffAt(q, sg) : null;
      const fPrev = wantFenceAt(q - 1, sg) ? fenceOffAt(q - 1, sg) : null;
      let drop = 0;
      if (terrain && !B.bridge) {
        const p = P(B, wb + 1.2, 0); terrain.sample(p[0], p[2], tmp); drop = Math.max(0, B.y - tmp.y);
        // Also sample terrain directly beneath any ground-mounted catch fence so sloped banks never leave a fence floating
        if (fCur && fCur.piece === 'debris_fence_ground_3m') {
          const pf = P(B, wb + fCur.dOff, 0); terrain.sample(pf[0], pf[2], tmp);
          drop = Math.max(drop, B.y - tmp.y);
          const pb = P(B, wb + fCur.dOff + 0.44, 0); terrain.sample(pb[0], pb[2], tmp);
          drop = Math.max(drop, B.y - tmp.y);
        }
      }
      B['_drop' + sg] = drop;
      const dA = A['_drop' + sg] ?? drop;
      const cliff = drop > 2.5 || dA > 2.5;
      let ledgeW = kind === 'tecwall' ? 1.65 : (cliff ? 1.16 : 0.45);
      // Widen the concrete retaining parapet ledge wherever a ground catch fence runs along an embankment
      if (fCur && fCur.piece === 'debris_fence_ground_3m') ledgeW = Math.max(ledgeW, fCur.dOff + 0.48);
      if (fPrev && fPrev.piece === 'debris_fence_ground_3m') ledgeW = Math.max(ledgeW, fPrev.dOff + 0.48);
      B['_ledge' + sg] = ledgeW;
      const ledgeWA = A['_ledge' + sg] ?? ledgeW;
      if (!B.bridge && (drop > 0.3 || dA > 0.3)) {
        const buf = batch.get('concrete', B.x, B.z);
        // Horizontal concrete parapet coping ledge closing the gap under tecwall / embankment catch-fence & floodlight bases
        const topPts = [[A, wa + 0.05, 0.01, A.s / 10, 0], [B, wb + 0.05, 0.01, B.s / 10, 0], [B, wb + ledgeW, 0.01, B.s / 10, ledgeW / 2.4], [A, wa + ledgeWA, 0.01, A.s / 10, ledgeWA / 2.4]];
        const topId = topPts.map(([S, d, y, u, v]) => { const p = P(S, d, y); return buf.v(p[0], p[1], p[2], 0, 1, 0, u, v); });
        buf.quad(topId[0], topId[1], topId[2], topId[3]);
        const pts = [[A, wa + ledgeWA, 0.01, A.s / 9.5, 1], [B, wb + ledgeW, 0.01, B.s / 9.5, 1], [B, wb + ledgeW + 0.20, -(drop + 0.8), B.s / 9.5, 1 - (drop + 0.8) / 2.4], [A, wa + ledgeWA + 0.20, -(dA + 0.8), A.s / 9.5, 1 - (dA + 0.8) / 2.4]];
        const id = pts.map(([S, d, y, u, v]) => { const p = P(S, d, y); return buf.v(p[0], p[1], p[2], sg * S.nx, 0, sg * S.nz, u, v); });
        buf.quad(id[0], id[1], id[2], id[3]);

        // Architectural retaining-wall detailing for embankments (non-low tier, zero extra draw calls):
        // weathered linear-RGB coping beam + cast shadow soffit + service conduit rail, crisp 4 m vertical precast
        // expansion joints, battered 8 m counterfort pilasters, horizontal pour-lift grooves, recessed base & mid-wall
        // drainage weep slots with rain weathering, darkened ground-splash plinth, and rhythmic framed sponsor boards.
        if (!opts.low && (drop > 0.85 || dA > 0.85)) {
          const pbuf = batch.get('prop', B.x, B.z);
          const minDrop = Math.min(drop, dA);
          const oNx = sg * B.nx, oNz = sg * B.nz;
          const rQuad = (q0, q1, q2, q3, nx, ny, nz, c) => {
            const e1x = q1[0] - q0[0], e1y = q1[1] - q0[1], e1z = q1[2] - q0[2];
            const e2x = q2[0] - q0[0], e2y = q2[1] - q0[1], e2z = q2[2] - q0[2];
            const cx = e1y * e2z - e1z * e2y, cy = e1z * e2x - e1x * e2z, cz = e1x * e2y - e1y * e2x;
            const rev = cx * nx + cy * ny + cz * nz < 0;
            const i0 = pbuf.v(q0[0], q0[1], q0[2], nx, ny, nz, 0, 0, c[0], c[1], c[2]);
            const i1 = pbuf.v(q1[0], q1[1], q1[2], nx, ny, nz, 0, 0, c[0], c[1], c[2]);
            const i2 = pbuf.v(q2[0], q2[1], q2[2], nx, ny, nz, 0, 0, c[0], c[1], c[2]);
            const i3 = pbuf.v(q3[0], q3[1], q3[2], nx, ny, nz, 0, 0, c[0], c[1], c[2]);
            if (rev) pbuf.quad(i0, i3, i2, i1); else pbuf.quad(i0, i1, i2, i3);
          };
          const slopeD = (y, dr) => 0.20 * Math.max(0, Math.min(1, (0.01 - y) / Math.max(0.8, dr + 0.8)));

          // 1. Projecting weathered cast-concrete coping cornice (y = +0.04..-0.36, +0.26 m proud) + deep shadow soffit + cast shadow band
          const cCopTop = [0.33, 0.32, 0.30], cCopFace = [0.22, 0.215, 0.20], cSof = [0.055, 0.055, 0.06];
          const cA0 = P(A, wa + ledgeWA, 0.04), cB0 = P(B, wb + ledgeW, 0.04);
          const cA1 = P(A, wa + ledgeWA + 0.26, 0.04), cB1 = P(B, wb + ledgeW + 0.26, 0.04);
          const cA2 = P(A, wa + ledgeWA + 0.23, -0.36), cB2 = P(B, wb + ledgeW + 0.23, -0.36);
          const cA3 = P(A, wa + ledgeWA + 0.02, -0.36), cB3 = P(B, wb + ledgeW + 0.02, -0.36);
          rQuad(cA0, cB0, cB1, cA1, 0, 1, 0, cCopTop);
          rQuad(cA1, cB1, cB2, cA2, oNx, 0, oNz, cCopFace);
          rQuad(cA2, cB2, cB3, cA3, 0, -1, 0, cSof);
          // Cast shadow strip directly under coping overhang + slim dark steel cable-duct rail
          const shA = ledgeWA + slopeD(-0.56, dA) + 0.028, shB = ledgeW + slopeD(-0.56, drop) + 0.028;
          rQuad(
            P(A, wa + ledgeWA + 0.032, -0.36), P(B, wb + ledgeW + 0.032, -0.36),
            P(B, wb + shB, -0.60), P(A, wa + shA, -0.60),
            oNx, 0, oNz, [0.11, 0.11, 0.115]
          );
          rQuad(
            P(A, wa + ledgeWA + 0.09, -0.44), P(B, wb + ledgeW + 0.09, -0.44),
            P(B, wb + ledgeW + 0.09, -0.52), P(A, wa + ledgeWA + 0.09, -0.52),
            oNx, 0, oNz, [0.085, 0.09, 0.10]
          );

          // 2. Horizontal cast-concrete pour-lift expansion grooves every 1.8 m vertically
          const cReveal = [0.085, 0.085, 0.09];
          for (let ry = -1.8; ry > -minDrop + 0.50; ry -= 1.8) {
            const oA = ledgeWA + slopeD(ry, dA) + 0.032, oB = ledgeW + slopeD(ry, drop) + 0.032;
            rQuad(
              P(A, wa + oA, ry + 0.055), P(B, wb + oB, ry + 0.055),
              P(B, wb + oB, ry - 0.055), P(A, wa + oA, ry - 0.055),
              oNx, 0, oNz, cReveal
            );
          }

          // 3. Darkened soil/rain splash plinth along bottom 1.05 m meeting embankment terrain
          const baseH = Math.min(1.10, minDrop * 0.42);
          const yBotA = -(dA + 0.8), yBotB = -(drop + 0.8);
          const yTopA = -Math.max(0.46, dA - baseH), yTopB = -Math.max(0.46, drop - baseH);
          const dTopA = ledgeWA + slopeD(yTopA, dA) + 0.038, dTopB = ledgeW + slopeD(yTopB, drop) + 0.038;
          rQuad(
            P(A, wa + dTopA, yTopA), P(B, wb + dTopB, yTopB),
            P(B, wb + ledgeW + 0.25, yBotB), P(A, wa + ledgeWA + 0.25, yBotA),
            oNx, 0, oNz, [0.135, 0.132, 0.125]
          );

          const tx = B.tx, tz = B.tz;
          const bp = (dt, dd, y) => [B.x + dt * tx + sg * dd * B.nx, B.y + y, B.z + dt * tz + sg * dd * B.nz];

          // 4. Battered counterfort buttress pilasters every 2 stations (~8 m), or crisp vertical panel joint every station (~4 m)
          if (q % 2 === 0 && drop > 1.35) {
            const halfW = 0.34, yTop = -0.36, yBot = -(drop + 0.8);
            const dBackT = wb + ledgeW + 0.02, dFrontT = wb + ledgeW + 0.34;
            const dBackB = wb + ledgeW + 0.18, dFrontB = wb + ledgeW + 0.56;
            const fTL = bp(-halfW, dFrontT, yTop), fTR = bp(halfW, dFrontT, yTop);
            const fBL = bp(-halfW, dFrontB, yBot), fBR = bp(halfW, dFrontB, yBot);
            const bTL = bp(-halfW, dBackT, yTop),  bTR = bp(halfW, dBackT, yTop);
            const bBL = bp(-halfW, dBackB, yBot),  bBR = bp(halfW, dBackB, yBot);
            rQuad(fTL, fTR, fBR, fBL, oNx, 0.06, oNz, [0.23, 0.225, 0.21]);
            rQuad(bTL, fTL, fBL, bBL, -tx, 0, -tz, [0.095, 0.095, 0.10]);
            rQuad(fTR, bTR, bBR, fBR,  tx, 0,  tz, [0.095, 0.095, 0.10]);
            rQuad(bTL, bTR, fTR, fTL, 0, 1, 0, [0.31, 0.30, 0.28]);
          } else if (drop > 0.90) {
            // Crisp dark precast vertical expansion joint groove dividing every 4 m panel cleanly
            const jTop = -0.36, jBot = -(drop + 0.4);
            const dJT = wb + ledgeW + slopeD(jTop, drop) + 0.036;
            const dJB = wb + ledgeW + slopeD(jBot, drop) + 0.036;
            rQuad(
              bp(-0.045, dJT, jTop), bp(0.045, dJT, jTop),
              bp(0.045, dJB, jBot), bp(-0.045, dJB, jBot),
              oNx, 0, oNz, [0.065, 0.065, 0.07]
            );
          }

          // 5. Lower recessed cast-iron drainage culvert slots along the base splash plinth every 8 m bay
          if (q % 2 === 1 && drop > 1.10) {
            const dyBase = -(drop - 0.38);
            const dSlot = wb + ledgeW + slopeD(dyBase, drop) + 0.052;
            rQuad(
              bp(-0.32, dSlot - 0.008, dyBase + 0.14), bp(0.32, dSlot - 0.008, dyBase + 0.14),
              bp(0.32, dSlot - 0.008, dyBase - 0.12), bp(-0.32, dSlot - 0.008, dyBase - 0.12),
              oNx, 0, oNz, [0.16, 0.155, 0.145]
            );
            rQuad(
              bp(-0.26, dSlot, dyBase + 0.09), bp(0.26, dSlot, dyBase + 0.09),
              bp(0.26, dSlot, dyBase - 0.09), bp(-0.26, dSlot, dyBase - 0.09),
              oNx, 0, oNz, [0.032, 0.032, 0.036]
            );
          }

          // 6. Rhythmic framed motorsport sponsor/circuit boards on tall retaining walls (> 2.5 m) alternating with
          //    recessed mid-wall cast-iron drainage weep-slots & vertical weathering streaks so no long wall reads blank.
          const bayIdx = Math.floor(q / 2);
          const wantWallBoard = !!(
            opts.atlas && opts.atlas.seq && opts.atlas.seq.length &&
            q % 2 === 1 && drop > 2.55 && dA > 2.55 && Math.abs(B.k) < 0.028 &&
            (bayIdx % 5 === 1 || bayIdx % 5 === 2 || bayIdx % 5 === 4)
          );
          if (wantWallBoard) {
            const aspect = opts.atlas.aspect || 4.0;
            const bh = Math.min(1.42, Math.max(0.95, (minDrop - 1.65) * 0.52));
            const bw = Math.min(5.6, bh * aspect);
            const halfBW = bw * 0.5;
            const yTop = -0.92;
            const yBot = yTop - bh;
            const dWall = wb + ledgeW + slopeD(0.5 * (yTop + yBot), drop);
            const dFace = dWall + 0.14;
            const dBack = dWall + 0.05;
            // Viewer-facing left-to-right unit tangent: viewForward × up = (oNz, 0, -oNx) so sponsor text is never mirrored
            const rx = oNz, rz = -oNx;
            const wp = (lr, dd, y) => [B.x + lr * rx + sg * dd * B.nx, B.y + y, B.z + lr * rz + sg * dd * B.nz];
            // 3D dark-anodized perimeter channel frame + shadow backing box + 4 wall-mount standoff brackets
            const fm = 0.065;
            const cFrm = [0.065, 0.072, 0.082], cFrmHi = [0.12, 0.13, 0.145], cBrk = [0.05, 0.055, 0.062];
            // Top, bottom, left, right front bezel bars
            rQuad(wp(-halfBW - fm, dFace + 0.015, yTop + fm), wp(halfBW + fm, dFace + 0.015, yTop + fm), wp(halfBW + fm, dFace + 0.015, yTop - 0.01), wp(-halfBW - fm, dFace + 0.015, yTop - 0.01), oNx, 0, oNz, cFrm);
            rQuad(wp(-halfBW - fm, dFace + 0.015, yBot + 0.01), wp(halfBW + fm, dFace + 0.015, yBot + 0.01), wp(halfBW + fm, dFace + 0.015, yBot - fm), wp(-halfBW - fm, dFace + 0.015, yBot - fm), oNx, 0, oNz, cFrm);
            rQuad(wp(-halfBW - fm, dFace + 0.015, yTop), wp(-halfBW + 0.01, dFace + 0.015, yTop), wp(-halfBW + 0.01, dFace + 0.015, yBot), wp(-halfBW - fm, dFace + 0.015, yBot), oNx, 0, oNz, cFrm);
            rQuad(wp(halfBW - 0.01, dFace + 0.015, yTop), wp(halfBW + fm, dFace + 0.015, yTop), wp(halfBW + fm, dFace + 0.015, yBot), wp(halfBW - 0.01, dFace + 0.015, yBot), oNx, 0, oNz, cFrm);
            // Top & bottom frame return depth edges + cast wall shadow strip directly below board
            rQuad(wp(-halfBW - fm, dBack, yTop + fm), wp(halfBW + fm, dBack, yTop + fm), wp(halfBW + fm, dFace + 0.015, yTop + fm), wp(-halfBW - fm, dFace + 0.015, yTop + fm), 0, 1, 0, cFrmHi);
            rQuad(wp(-halfBW - fm, dFace + 0.015, yBot - fm), wp(halfBW + fm, dFace + 0.015, yBot - fm), wp(halfBW + fm, dBack, yBot - fm), wp(-halfBW - fm, dBack, yBot - fm), 0, -1, 0, cBrk);
            rQuad(wp(-halfBW, dWall + 0.032, yBot - fm), wp(halfBW, dWall + 0.032, yBot - fm), wp(halfBW, dWall + 0.036, yBot - fm - 0.22), wp(-halfBW, dWall + 0.036, yBot - fm - 0.22), oNx, 0, oNz, [0.09, 0.09, 0.095]);
            // Bolted wall-mount brackets at ±0.35*bw
            for (const bx of [-halfBW * 0.72, halfBW * 0.72]) {
              rQuad(wp(bx - 0.07, dWall + 0.035, yTop + 0.16), wp(bx + 0.07, dWall + 0.035, yTop + 0.16), wp(bx + 0.07, dWall + 0.035, yBot - 0.16), wp(bx - 0.07, dWall + 0.035, yBot - 0.16), oNx, 0, oNz, cBrk);
            }
            // Sponsor graphic panel in existing static sign batch (zero extra draw calls!)
            const seq = opts.atlas.seq;
            const sIdx = ((bayIdx * 5 + (sg > 0 ? 3 : 11)) % seq.length + seq.length) % seq.length;
            const uv = opts.atlas.uv(seq[sIdx]);
            const sbuf = batch.get('sign', B.x, B.z);
            const pBL = wp(-halfBW, dFace, yBot), pBR = wp(halfBW, dFace, yBot);
            const pTR = wp(halfBW, dFace, yTop),  pTL = wp(-halfBW, dFace, yTop);
            const sid = [
              sbuf.v(pBL[0], pBL[1], pBL[2], oNx, 0, oNz, uv[0], uv[1]),
              sbuf.v(pBR[0], pBR[1], pBR[2], oNx, 0, oNz, uv[2], uv[1]),
              sbuf.v(pTR[0], pTR[1], pTR[2], oNx, 0, oNz, uv[2], uv[3]),
              sbuf.v(pTL[0], pTL[1], pTL[2], oNx, 0, oNz, uv[0], uv[3]),
            ];
            sbuf.quad(sid[0], sid[1], sid[2], sid[3]);
          } else if (q % 2 === 1 && drop > 1.85) {
            // Recessed mid-wall cast-iron drainage weep-hole vents + realistic vertical water runoff stains
            const wyLevels = drop > 4.0 ? [-1.35, -3.15] : [-1.35];
            for (const wy of wyLevels) {
              const dw = wb + ledgeW + slopeD(wy, drop) + 0.042;
              // Bevelled concrete surround + twin dark recessed louver drain ports
              for (const dxOff of [-0.95, 0.95]) {
                rQuad(
                  bp(dxOff - 0.22, dw - 0.006, wy + 0.12), bp(dxOff + 0.22, dw - 0.006, wy + 0.12),
                  bp(dxOff + 0.22, dw - 0.006, wy - 0.12), bp(dxOff - 0.22, dw - 0.006, wy - 0.12),
                  oNx, 0, oNz, [0.16, 0.155, 0.15]
                );
                rQuad(
                  bp(dxOff - 0.17, dw, wy + 0.085), bp(dxOff + 0.17, dw, wy + 0.085),
                  bp(dxOff + 0.17, dw, wy - 0.085), bp(dxOff - 0.17, dw, wy - 0.085),
                  oNx, 0, oNz, [0.035, 0.035, 0.04]
                );
                const stEnd = Math.max(-(drop + 0.2), wy - 1.35);
                const dw2 = wb + ledgeW + slopeD(stEnd, drop) + 0.032;
                rQuad(
                  bp(dxOff - 0.13, dw - 0.008, wy - 0.085), bp(dxOff + 0.13, dw - 0.008, wy - 0.085),
                  bp(dxOff + 0.19, dw2, stEnd), bp(dxOff - 0.19, dw2, stEnd),
                  oNx, 0, oNz, [0.15, 0.145, 0.138]
                );
              }
            }
          }
        }
      }
      if (kind === 'none' || (scn.inTunnel && scn.inTunnel(A.s, 0.01) && scn.inTunnel(B.s, 0.01))) continue;   // tunnel walls are the barrier
      if (kind === 'concrete') {
        const h = 1.05, t = 0.45, uA = A.s / 16, uB = B.s / 16;
        const hasRail = rail && !B.bridge && (B.e.pitLaneD === null || (B.e.pitLaneD > 0) !== (sg > 0));
        if (hasRail) face('rail', 0, -0.3, 0.03, h, -1, 0.05, A.s / 8, B.s / 8, 0, 1); else face('concrete', 0, -0.3, 0.06, h, -1, 0.05, uA, uB, 0, 1);
        face('concrete', 0.06, h, t - 0.06, h, 0, 1, uA, uB, 0.9, 1);
        face('concrete', t, -1.0, t - 0.06, h, 1, 0.05, uA, uB, 0, 1);
        emitRun('main', hasRail ? 'guardrail_3rail_4m' : 'concrete_wall_2m', 0.0, 0.0);
        emitFence(wantFence);
      } else if (kind === 'tecwall' && opts.low) {
        // phone tier: same triangle count as the plain wall and no extra material. The blocks borrow the kerb texture
        // (painted blocks along v), so they come out in the circuit's kerb colours.
        const h = 1.05, t = 0.7, vA = A.s / opts.kerbTile, vB = B.s / opts.kerbTile;
        face('kerb', 0, -0.1, 0, h, -1, 0, vA, vB, 0.5, 0.95, true);
        face('kerb', 0, h, t + 0.3, h, 0, 1, vA, vB, 0.62, 0.98, true);
        face('concrete', t + 0.36, -1.0, t + 0.3, h, 1, 0.05, A.s / 16, B.s / 16, 0, 1);
        emitRun('main', 'tecpro_2m4', 0.0, 0.0);
        emitRun('back', 'concrete_wall_2m', 1.0, 0.0);
        emitFence(wantFence);
      } else if (kind === 'tecwall') {
        // TecPro blocks against the concrete wall and its debris fence
        const h = 1.05, t = 1.0, uA = A.s / 3.0, uB = B.s / 3.0;
        face('tecpro', 0, -0.1, 0, h, -1, 0, uA, uB, 0.02, 0.98);
        face('tecpro', 0, h, t, h, 0, 1, uA, uB, 0.86, 0.99);
        face('concrete', t, 0.6, t + 0.06, 1.2, -1, 0.05, A.s / 16, B.s / 16, 0.5, 1);
        face('concrete', t + 0.06, 1.2, t + 0.39, 1.2, 0, 1, A.s / 16, B.s / 16, 0.9, 1);
        face('concrete', t + 0.45, -1.0, t + 0.39, 1.2, 1, 0.05, A.s / 16, B.s / 16, 0, 1);
        emitRun('main', 'tecpro_2m4', 0.0, 0.0);
        emitRun('back', 'concrete_wall_2m', 1.0, 0.0);
        emitFence(wantFence);
      } else if (kind === 'armco') {
        face('armco', 0, 0.0, 0, 0.82, -1, 0, A.s / 4, B.s / 4, 0, 1);
        emitRun('main', 'armco_2rail_4m', 0.0, 0.0);
        emitFence(wantFence);
      } else {
        const key = kind, h = kind === 'tecpro' ? 1.05 : 0.95, t = 1.0, uA = A.s / (kind === 'tecpro' ? 3.0 : 8), uB = B.s / (kind === 'tecpro' ? 3.0 : 8);
        face(key, 0, -0.1, 0, h, -1, 0, uA, uB, 0.02, 0.98);
        face(key, 0, h, t, h, 0, 1, uA, uB, 0.86, 0.99);
        face('armco', t + 0.15, 0, t + 0.15, 0.95, -1, 0, A.s / 4, B.s / 4, 0, 1);
        emitRun('main', kind === 'tecpro' ? 'tecpro_2m4' : 'tyre_wall_2m4', 0.0, 0.0);
        const backOff = kind === 'tecpro' ? 1.05 : 1.12;
        emitRun('back', 'armco_2rail_4m', backOff, 0.0);
        emitFence(wantFence);
      }
    }
  }
  // pit wall between the track and the pit lane — emit every canonical TrackPath._pitWall run
  // from exact start to exact end so visual pit_wall_2m / edge-furniture panels match Rapier
  // pitwall colliders 1:1 across all quality tiers with zero end gaps or overhangs.
  {
    const pw = path._pitWall, nPath = path.n, dsPath = path.ds, hw = PIT.wallHalf;
    const aTmp = {};
    const pitRuns = [];
    if (pw && nPath >= 2) {
      for (let i = 0; i < nPath; i++) {
        if (!Number.isFinite(pw[i]) || Number.isFinite(pw[(i - 1 + nPath) % nPath])) continue;
        let len = 1;
        while (len < nPath && Number.isFinite(pw[(i + len) % nPath])) len++;
        if (len >= 2) pitRuns.push({ i0: i, len });
      }
    }
    const samplePitPt = (i0, len, sStart, o, st) => {
      const s = st ? st.s : path.wrap(sStart + o);
      const a = st || path.at(s, aTmp);
      const u = o / dsPath;
      const ki = Math.min(len - 2, Math.floor(u));
      const f = u - ki;
      const ia = (i0 + ki) % nPath;
      const ib = (i0 + ki + 1) % nPath;
      const pitWallD = pw[ia] + f * (pw[ib] - pw[ia]);
      return { s, x: a.x, y: a.y, z: a.z, tx: a.tx, tz: a.tz, nx: a.nx, nz: a.nz, pitWallD };
    };
    const emitEndCap = (S, dir) => {
      const sg = S.pitWallD > 0 ? 1 : -1, d = Math.abs(S.pitWallD), buf = batch.get('concrete', S.x, S.z);
      const i0 = buf.idx.length;
      const pts = [[d - hw, -0.1], [d + hw, -0.1], [d + hw - 0.05, 1.05], [d - hw + 0.05, 1.05]];
      const id = pts.map(([dd, y], i) => buf.v(S.x + sg * dd * S.nx, S.y + y, S.z + sg * dd * S.nz, dir * S.tx, 0, dir * S.tz, i === 0 || i === 3 ? 0 : 0.04, y > 0.5 ? 1 : 0));
      buf.quad(id[0], id[1], id[2], id[3]);
      recLegacy(buf, i0, buf.idx.length);
    };
    for (let r = 0; r < pitRuns.length; r++) {
      const { i0, len } = pitRuns[r];
      const sStart = i0 * dsPath, spanLen = (len - 1) * dsPath;
      const inner = [];
      for (let q = 0; q < stations.length - 1; q++) {
        const st = stations[q];
        const o = path.wrap(st.s - sStart);
        if (o > 0.25 && o < spanLen - 0.25) inner.push({ o, st });
      }
      inner.sort((a, b) => a.o - b.o);
      const pts = [samplePitPt(i0, len, sStart, 0, null)];
      for (let k = 0; k < inner.length; k++) pts.push(samplePitPt(i0, len, sStart, inner[k].o, inner[k].st));
      pts.push(samplePitPt(i0, len, sStart, spanLen, null));
      for (let k = 1; k < pts.length; k++) {
        const A = pts[k - 1], B = pts[k];
        const sg = B.pitWallD > 0 ? 1 : -1, buf = batch.get('concrete', B.x, B.z);
        const quadAt = (d0, y0, d1, y1, nx, ny, v0, v1, key) => {
          const b = key ? batch.get(key, B.x, B.z) : buf;
          const b0 = b.idx.length;
          const qpts = [[A, d0, y0, v0], [B, d0, y0, v0], [B, d1, y1, v1], [A, d1, y1, v1]];
          const id = qpts.map(([S, d, y, v]) => { const dd = Math.abs(S.pitWallD) + d; return b.v(S.x + sg * dd * S.nx, S.y + y, S.z + sg * dd * S.nz, sg * nx * S.nx, ny, sg * nx * S.nz, S.s / (key ? 2.5 : 16), v); });
          b.quad(id[0], id[1], id[2], id[3]);
          recLegacy(b, b0, b.idx.length);
        };
        quadAt(-hw, -0.1, -hw + 0.05, 1.05, -1, 0.05, 0, 1); quadAt(-hw + 0.05, 1.05, hw - 0.05, 1.05, 0, 1, 0.9, 1); quadAt(hw, -0.1, hw - 0.05, 1.05, 1, 0.05, 0, 1);
        quadAt(0, 1.05, 0, 2.9, -1, 0, 0, 1, 'fence');
        const dA = Math.abs(A.pitWallD), dB = Math.abs(B.pitWallD);
        const pA0 = [A.x + sg * dA * A.nx, A.y, A.z + sg * dA * A.nz];
        const pB0 = [B.x + sg * dB * B.nx, B.y, B.z + sg * dB * B.nz];
        addRunSeg('pit_wall_2m|' + sg + '|pit|' + r, 'pit_wall_2m', sg, k, pA0, A.s, pB0, B.s);
        addRunSeg('pit_fence_3m|' + sg + '|pit|' + r, 'pit_fence_3m', sg, k, [pA0[0], pA0[1] + 1.08, pA0[2]], A.s, [pB0[0], pB0[1] + 1.08, pB0[2]], B.s);
      }
      emitEndCap(pts[0], -1);
      emitEndCap(pts[pts.length - 1], 1);
    }
  }

  // Merge wrap-around runs at the start/finish seam and publish metadata for 3D props
  const lastQ = stations.length - 1;
  const barrierRuns = [];
  for (const list of runsBySlot.values()) {
    if (list.length >= 2) {
      const first = list[0], last = list[list.length - 1];
      if (first.firstQ === 1 && last.lastQ === lastQ) {
        const lp = last.pts, fp = first.pts, ln = lp.length;
        const dx = lp[ln - 4] - fp[0], dy = lp[ln - 3] - fp[1], dz = lp[ln - 2] - fp[2];
        if (dx * dx + dy * dy + dz * dz < 0.04) {
          for (let i = 4; i < fp.length; i++) lp.push(fp[i]);
          list.shift();
        }
      }
    }
    for (const r of list) barrierRuns.push({ piece: r.piece, sg: r.sg, pts: r.pts });
  }
  const legacyRanges = [];
  for (const { buf, ranges } of legacyByBuf.values()) {
    const fi = buf.idx[ranges[0][0]];
    legacyRanges.push({
      key: buf.key,
      v0: [buf.pos[0], buf.pos[1], buf.pos[2]],
      firstIdx: fi,
      vFirst: [buf.pos[fi * 3], buf.pos[fi * 3 + 1], buf.pos[fi * 3 + 2]],
      ranges,
    });
  }
  scn.propLayout = scn.propLayout || {};
  dressBarrierRuns(path, scn, batch, barrierRuns, opts);
  scn.propLayout.barriers = barrierRuns;
  scn.propLegacy = scn.propLegacy || {};
  scn.propLegacy.barriers = legacyRanges;
}
