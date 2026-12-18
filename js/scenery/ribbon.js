// Track ribbon: racing surface, runoff strips, kerbs and paint, built from TrackPath.edge() so the mesh is exactly
// what physics sees. Owner: track_builder.
import { PIT, GRID_FIRST, GRID_STEP } from '../trackpath.js';

const clamp01 = v => v < 0 ? 0 : v > 1 ? 1 : v;
// Where rubber goes down, per path point (0..1): braking zones (from the rough speed profile), slow-corner exits under
// power, and cornering load. Only paint: nothing here feeds physics.
function wearArrays(path, gridSlots = 22) {
  const n = path.n, ds = path.ds, v = path.speed, ks = path.ks || path.kk;
  const brake = new Float64Array(n), exit = new Float64Array(n), corner = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, dec = (v[i] * v[i] - v[j] * v[j]) / (2 * ds);
    brake[i] = clamp01((dec - 7) / 20);                                   // real braking, not a lift
    exit[i] = dec < -3 && v[i] < 60 ? clamp01((60 - v[i]) / 26) : 0;      // traction zone out of a slow corner
    corner[i] = clamp01(Math.abs(ks[i]) * 60);
  }
  const blur = (a, m) => { const out = new Float64Array(n), r = Math.max(1, Math.round(m / ds)); for (let i = 0; i < n; i++) { let t = 0; for (let q = -r; q <= r; q++) t += a[(i + q + n) % n]; out[i] = t / (2 * r + 1); } return out; };
  // launch marks: wheelspin streaks through the grid slots
  const grid = new Float64Array(n), L = n * ds, g0 = GRID_FIRST + GRID_STEP * gridSlots;
  for (let i = 0; i < n; i++) { const back = L - i * ds; grid[i] = back < g0 ? 1 : i * ds < 30 ? 1 - i * ds / 30 : 0; }
  return { brake: blur(brake, 10), exit: blur(exit, 14), corner: blur(corner, 12), grid: blur(grid, 8) };
}

const W_ASPH = [1, 0, 0], W_GRASS = [0, 1, 0], W_GRAVEL = [0, 0, 1];
const WEIGHT = { asphalt: W_ASPH, grass: W_GRASS, gravel: W_GRAVEL };

export function buildStations(path, quality, { gridSlots = 22 } = {}) {
  const st = [], n = path.n, ds = path.ds, W = path.lay.wall, wr = path._wear || (path._wear = wearArrays(path, gridSlots));
  const make = (s, sOut) => {
    const a = path.at(s), e = path.edge(s);
    const u = s / ds, i = Math.floor(u) % n, f = u - Math.floor(u), j = (i + 1) % n;
    const inv = 1 / Math.sqrt(1 + a.slope * a.slope);
    return { s: sOut === undefined ? s : sOut, x: a.x, y: a.y, z: a.z, h: a.h, tx: a.tx, tz: a.tz, nx: a.nx, nz: a.nz, k: a.k, slope: a.slope,
      gnx: -a.slope * a.tx * inv, gny: inv, gnz: -a.slope * a.tz * inv, e, i,
      line: path.rubberLine[i] + f * (path.rubberLine[j] - path.rubberLine[i]),
      brake: wr.brake[i] + f * (wr.brake[j] - wr.brake[i]), exit: wr.exit[i] + f * (wr.exit[j] - wr.exit[i]), corner: wr.corner[i] + f * (wr.corner[j] - wr.corner[i]), grid: wr.grid[i] + f * (wr.grid[j] - wr.grid[i]),
      pitRamp: path._pitRamp[i] + f * (path._pitRamp[j] - path._pitRamp[i]), bridge: path.bridgeMask[i] === 1 && path.bridgeMask[j] === 1 };
  };
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, p = (i + n - 1) % n, k = Math.max(Math.abs(path.kk[i]), Math.abs(path.kk[j]));
    let sub = k > 0.05 ? 4 : k > 0.018 ? 2 : 1;
    if (quality === 'low') {
      sub = Math.min(sub, 2);
      const flat = side => Math.abs(W[side][p] - 2 * W[side][i] + W[side][j]) < 0.05 && Math.abs(path.lay.kerb[side][p] - 2 * path.lay.kerb[side][i] + path.lay.kerb[side][j]) < 0.02;
      if (i % 2 === 1 && k < 0.002 && flat(0) && flat(1) && Math.abs(path.py[p] - 2 * path.py[i] + path.py[j]) < 0.02 && path.bridgeMask[p] === path.bridgeMask[j]) continue;
    }
    for (let q = 0; q < sub; q++) st.push(make((i + q / sub) * ds));
  }
  st.push(make(0, path.length));
  return st;
}

// lateral columns on one side, outward from the kerb's outer edge: [d, weights, tint, wallProx?] x 12
function sideColumns(st, sg, path, pal) {
  const e = st.e, L = sg > 0;
  const kb = L ? e.kerbL : e.kerbR, vg = L ? e.vergeL : e.vergeR, rn = L ? e.runL : e.runR, bk = L ? e.backL : e.backR, wall = L ? e.wallL : e.wallR, type = L ? e.typeL : e.typeR;
  const street = path.walls;
  const d1 = e.halfW + kb, d2 = d1 + vg, d3 = d2 + rn, total = wall - d1;
  const inPit = e.pitLaneD !== null && (e.pitLaneD > 0) === L && st.pitRamp > 0;
  const zV = street ? W_ASPH : W_GRASS, zB = street ? W_ASPH : W_GRASS, zR = WEIGHT[type];
  const tV = street ? pal.street : pal.grass, tB = street ? pal.street : pal.grass;
  let tR = type === 'asphalt' ? (street ? pal.street : pal.runAsphalt) : type === 'gravel' ? pal.gravel : pal.grass;
  const hasV = vg > 0.01, hasR = rn > 0.01, hasB = bk > 0.01;
  const wB = hasV ? zV : hasR ? zR : zB, tB0 = hasV ? tV : hasR ? tR : tB;
  const wC = hasV ? zV : wB, tC = hasV ? tV : tB0;
  const wD = hasR ? zR : wC, tD = hasR ? tR : tC;
  const wF = hasB ? zB : wD;
  // phone tier: no soft blend strips (the white line and the kerb hide the track edge; verge to run-off is a hard edge)
  const pA = d1, pB = pal.low ? d1 : d1 + Math.min(0.42, total / 3);
  const pC = Math.max(pB, d2 - Math.min(0.28, rn / 3));
  const pD = Math.max(pC, d2 + Math.min(0.28, rn / 3));
  const pE = Math.max(pD, d3 - Math.min(0.28, bk / 3));
  const pF = Math.max(pE, Math.min(wall, d3 + Math.min(0.28, bk / 3)));
  // inner tint band inside the runoff zone: astro strip behind the kerb on asphalt runoff, lighter concrete on the pit lane
  let p1 = pD, p2 = pD, tR1 = tD, tR2 = tD, tF = hasB ? tB : tD;
  if (inPit) {
    // Keep the fast lane clean racing asphalt (pal.track, vLum=1.0 -> zero edgeDust) and switch to jointed concrete (pal.pit) across the fast/working line
    const lane = Math.abs(e.pitLaneD) + PIT.laneHalf;
    p1 = Math.min(pE, Math.max(pD, lane - 0.15)); p2 = Math.min(pE, Math.max(pD, lane));
    tR = pal.street; tR1 = pal.track; tR2 = pal.pit; tF = pal.pit;
    return [[pA, W_ASPH, pal.track], [pB, W_ASPH, tR1], [pC, W_ASPH, tR1], [pD, W_ASPH, tR1], [p1, W_ASPH, tR1], [p2, W_ASPH, tR2], [p2, W_ASPH, tR2], [p2, W_ASPH, tR2], [pE, W_ASPH, tR2], [pF, W_ASPH, tR2], [wall, W_ASPH, tR2], [wall, W_ASPH, tR2]];
  }
  // artificial-grass or desert-concrete kerb backing strip behind kerbs on permanent circuits
  const turf = !street && kb > 0.05 ? Math.min(1.3, kb * 1.3, total * 0.4) : 0;
  const cA = turf > 0.05 ? [pA, W_ASPH, pal.turf] : [pA, kb > 0.05 ? wB : W_ASPH, kb > 0.05 ? tB0 : pal.track];
  const cB = turf > 0.05 ? [Math.min(pC, pA + turf), W_ASPH, pal.turf] : [pB, wB, tB0];
  // Barrier-base contact AO ramp (high/med only, strictly on non-asphalt outer verge/runoff so asphalt wear vM.w is untouched)
  const wallAO = !pal.low && wF !== W_ASPH;
  if (hasR && type === 'asphalt' && (!street || pal.hasRunoff) && rn > 4.5) {
    // painted asphalt run-off: a band behind the verge, and where the circuit paints the whole area (COTA/Miami/Yas/Shanghai) a field and optional far band
    const bw = pal.runField ? Math.min(4.2, rn * 0.34) : Math.min(3.4, rn * 0.32);
    p1 = Math.min(pE, pD + bw); p2 = Math.min(pE, p1 + (pal.low ? 0 : 0.35)); tR1 = pal.astro; tR2 = pal.runField || tR;
    let p3 = p2, p4 = p2, tR3 = tR2;
    if (pal.runFar && pE - p2 > 4.5) {
      const fw = Math.min(4.0, (pE - p2) * 0.34);
      p4 = pE - fw; p3 = pal.low ? p4 : Math.max(p2, p4 - 0.35); tR3 = pal.runFar;
    }
    const tEnd = hasB ? tF : tR3;
    const pW = wallAO ? Math.max(pF, wall - 2.8) : wall;
    return [cA, cB, [pC, wC, tC], [pD, wD, tR1], [p1, wD, tR1], [p2, wD, tR2], [p3, wD, tR2], [p4, wD, tR3], [pE, wD, tR3], [pF, wF, tEnd], [pW, wF, tEnd], [wall, wF, tEnd, wallAO ? 1 : 0]];
  }
  let pC2 = pC, pD2 = pD, pE2 = pE, pF2 = pF, pW = wall;
  if (wallAO) {
    if (!hasR && !hasB) {
      pC2 = pD2 = p1 = p2 = pE2 = pF2 = pW = Math.max(cB[0], wall - 2.8);
    } else if (!hasB) {
      pE2 = pF2 = pW = Math.max(pD, wall - 2.8);
    } else {
      pW = Math.max(pF, wall - 2.8);
    }
  }
  return [cA, cB, [pC2, wC, tC], [pD2, wD, tD], [p1, wD, tD], [p2, wD, tD], [p2, wD, tD], [p2, wD, tD], [pE2, wD, tD], [pF2, wF, tF], [pW, wF, tF], [wall, wF, tF, wallAO ? 1 : 0]];
}


// Racing surface, six columns: weathered edge, clean asphalt, rubbered groove (two columns), clean, edge.
// Column = [d, weights, tint, wear]; wear (0..1) drives the tyre marks in the ground shader.
function trackColumns(st, pal) {
  const hw = st.e.halfW, l = Math.max(-hw + 2.2, Math.min(hw - 2.2, st.line));
  const rub = clamp01(0.38 + 0.62 * Math.max(st.corner, st.brake * 0.95, st.exit * 0.8)), wear = clamp01(Math.max(st.brake, st.exit * 0.75, st.corner * 0.52)), gw = (st.grid || 0) * 0.5;
  const g = pal.groove, t = pal.track, e = pal.trackEdge, k = 0.95 + (1 - 0.95) * (1 - rub);
  const gr = [t[0] * k + (g[0] - t[0] * k) * rub, t[1] * k + (g[1] - t[1] * k) * rub, t[2] * k + (g[2] - t[2] * k) * rub];
  const ed = [e[0] * (1 + 0.05 * st.corner), e[1] * (1 + 0.05 * st.corner), e[2] * (1 + 0.045 * st.corner)];      // dust and marbles off line in corners
  const half = 0.75 + 0.45 * rub, out = 2.7 + 0.6 * rub;
  return [[-hw, W_ASPH, ed, Math.max(wear * 0.1, gw * 0.5)], [Math.max(-hw + 0.3, l - out), W_ASPH, t, Math.max(wear * 0.4, gw)], [l - half, W_ASPH, gr, Math.max(wear, gw)], [l + half, W_ASPH, gr, Math.max(wear, gw)], [Math.min(hw - 0.3, l + out), W_ASPH, t, Math.max(wear * 0.4, gw)], [hw, W_ASPH, ed, Math.max(wear * 0.1, gw * 0.5)]];
}

const same = (p, q) => p[1] === q[1] && p[2] === q[2] && (p[3] || 0) === (q[3] || 0);

export function buildGround(path, stations, batch, pal) {
  let prev = null;
  const mow = path.walls ? 0 : 1;
  for (const st of stations) {
    st.shade = pal.shade ? pal.shade(st.s) : 1;
    const cols = { t: trackColumns(st, pal), l: sideColumns(st, 1, path, pal), r: sideColumns(st, -1, path, pal) };
    if (prev) {
      const buf = batch.get('ground', st.x, st.z);
      const strip = (A, B, sg) => {
        for (let c = 0; c + 1 < A.length; c++) {
          // phone tier: neighbouring columns with the same surface and tint become one quad (same picture, fewer triangles)
          let e = c + 1;
          if (pal.low) while (e + 1 < A.length && same(A[c], A[e]) && same(A[e], A[e + 1]) && same(B[c], B[e]) && same(B[e], B[e + 1])) e++;
          const c0 = c; c = e - 1;
          if (Math.abs(A[e][0] - A[c0][0]) < 1e-3 && Math.abs(B[e][0] - B[c0][0]) < 1e-3) continue;
          const id = [];
          for (const [S, col] of [[prev, A[c0]], [prev, A[e]], [st, B[e]], [st, B[c0]]]) {
            const d = col[0] * sg, t = col[2], k = S.shade;
            id.push(buf.v(S.x + d * S.nx, S.y, S.z + d * S.nz, S.gnx, S.gny, S.gnz, 0, 0, t[0] * k, t[1] * k, t[2] * k));
            buf.ex.aW.push(col[1][0], col[1][1], col[1][2]); buf.ex.aM.push(S.s, 1, d, col[3] || 0);
          }
          buf.quad(id[0], id[1], id[2], id[3]);
        }
      };
      strip(prev.cols.t, cols.t, 1); strip(prev.cols.l, cols.l, 1); strip(prev.cols.r, cols.r, -1);
    }
    st.cols = cols; prev = st;
  }
  void mow;
}

// Flush channel in the painted surface batch. The ground ribbon is continuous
// under the kerb, so a below-grade trough would be entirely occluded. A dark
// bed, two bevelled lips and inset crossbars give depth without a raised edge.
const LIP = [0.32, 0.325, 0.31], CHANNEL = [0.085, 0.09, 0.095], SLOT = [0.028, 0.032, 0.036];
const BAR = [0.19, 0.205, 0.22];
function drainStrip(batch, A, B, sg, dA, dB, grate) {
  const buf = batch.get('paint', B.x, B.z);
  const point = (f, off, y, c) => {
    const a = sg * (dA + off), b = sg * (dB + off);
    const x = (A.x + A.nx * a) * (1 - f) + (B.x + B.nx * b) * f;
    const z = (A.z + A.nz * a) * (1 - f) + (B.z + B.nz * b) * f;
    return buf.v(x, A.y * (1 - f) + B.y * f + y, z,
      A.gnx * (1 - f) + B.gnx * f, A.gny * (1 - f) + B.gny * f, A.gnz * (1 - f) + B.gnz * f,
      0, 0, c[0], c[1], c[2]);
  };
  const strip = (a, b, y0, y1, c, u = 0, v = 1) => buf.quad(point(u, a, y0, c),
    point(u, b, y1, c), point(v, b, y1, c), point(v, a, y0, c));
  strip(0, 0.046, 0.012, 0.006, LIP);
  strip(0.214, 0.26, 0.006, 0.012, LIP);
  if (!grate) return strip(0.046, 0.214, 0.006, 0.006, CHANNEL);
  const w = Math.min(0.42, 0.46 / (B.s - A.s));
  strip(0.046, 0.214, 0.006, 0.006, CHANNEL, 0, 0.5 - w);
  strip(0.046, 0.214, 0.006, 0.006, CHANNEL, 0.5 + w, 1);
  for (let j = 0; j < 15; j++) {
    strip(0.046, 0.214, 0.006, 0.006, j % 2 ? SLOT : BAR,
      0.5 - w + 2 * w * j / 15, 0.5 - w + 2 * w * (j + 1) / 15);
  }
}

// blocks: how many painted blocks one texture tile holds (2 = red/white). sausage: yellow anti-cut humps behind tight apex kerbs.
export function buildKerbs(path, stations, batch, { blocks = 2, sausage = true, low = false } = {}) {
  const hiKerb = !(low || batch.chunk > 400);
  const tile = 1.8 * blocks;
  const YEL = [0.86, 0.66, 0.07], YEL2 = [0.6, 0.45, 0.05];
  const YEL_TOP = [0.92, 0.66, 0.07], YEL_SHD = [0.78, 0.54, 0.06], YEL_LOW = [0.54, 0.38, 0.05], SAUS_BASE = [0.16, 0.16, 0.17], BOLT_DK = [0.14, 0.15, 0.17];

  const isSausageSeg = (idx, sg) => {
    if (!sausage || path.walls || idx < 1 || idx >= stations.length) return false;
    const A = stations[idx - 1], B = stations[idx];
    const ka = sg > 0 ? A.e.kerbL : A.e.kerbR, kb = sg > 0 ? B.e.kerbL : B.e.kerbR;
    if (!(ka > 0.5 && kb > 0.5 && B.corner > 0.985 && Math.abs(B.k) > 0.034 && B.line * sg > B.e.halfW * 0.35 && (B.s % 3) < 2 && (A.s % 3) < 2 && B.s > A.s)) return false;
    const room = (sg > 0 ? B.e.wallL : B.e.wallR) - B.e.halfW - kb;
    return room > 1.4;
  };

  for (let q = 1; q < stations.length; q++) {
    const A = stations[q - 1], B = stations[q];
    for (const sg of [1, -1]) {
      const ka = sg > 0 ? A.e.kerbL : A.e.kerbR, kb = sg > 0 ? B.e.kerbL : B.e.kerbR;
      const wa = sg > 0 ? A.e.wallL : A.e.wallR, wb = sg > 0 ? B.e.wallL : B.e.wallR;
      const clear = Math.min(wa - A.e.halfW - ka, wb - B.e.halfW - kb);
      const drain = hiKerb && Math.floor(A.s / 24) !== Math.floor(B.s / 24);
      const pitSide = (A.e.pitLaneD ?? 0) * sg > 0 || (B.e.pitLaneD ?? 0) * sg > 0;
      if (path.walls && !pitSide && clear > 0.56 && !A.bridge && !B.bridge) {
        drainStrip(batch, A, B, sg, wa - 0.28, wb - 0.28, drain);
      }
      if (ka < 0.02 && kb < 0.02) continue;
      const buf = batch.get('kerb', B.x, B.z);
      const emitPropQuad = (pb, i0, i1, i2, i3) => {
        if (sg > 0) pb.quad(i0, i1, i2, i3); else pb.quad(i0, i3, i2, i1);
      };
      if (hiKerb) {
        // Sculpted 4-strip FIA beveled kerb cross-section: pronounced inner asphalt-lip rise catching light,
        // angled painted deck (tilted trackward normal so kerbs read as 3D precast blocks rather than flat paint!),
        // beveled outer crown shoulder, and steep shaded outer concrete drop into the drainage channel.
        const row = (S, kw) => {
          const h = 0.085 * Math.min(1, kw / 1.0), v = S.s / tile;
          const bw = Math.min(0.08, kw * 0.16), cw = Math.min(0.07, kw * 0.16);
          const d0 = S.e.halfW * sg;
          const dIn = (S.e.halfW + bw) * sg;
          const dCr = (S.e.halfW + Math.max(bw, kw - cw)) * sg;
          const d1 = (S.e.halfW + kw + 0.02) * sg;
          const d2 = (S.e.halfW + kw + 0.15) * sg;
          const nxIn = -sg * S.nx * 0.50, nzIn = -sg * S.nz * 0.50;
          const nxDeck = -sg * S.nx * 0.14 + S.gnx * 0.98, nzDeck = -sg * S.nz * 0.14 + S.gnz * 0.98;
          const nxOut = sg * S.nx * 0.78, nzOut = sg * S.nz * 0.78;
          return [
            buf.v(S.x + d0 * S.nx,  S.y + 0.008,            S.z + d0 * S.nz,  nxIn,   0.86, nzIn,   0.00, v),
            buf.v(S.x + dIn * S.nx, S.y + 0.028 + h * 0.18, S.z + dIn * S.nz, nxDeck, 0.98, nzDeck, 0.09, v),
            buf.v(S.x + dCr * S.nx, S.y + 0.015 + h,        S.z + dCr * S.nz, nxDeck, 0.98, nzDeck, 0.87, v),
            buf.v(S.x + d1 * S.nx,  S.y + 0.010 + h * 0.92, S.z + d1 * S.nz,  nxOut * 0.36, 0.93, nzOut * 0.36, 0.95, v),
            buf.v(S.x + d2 * S.nx,  S.y - 0.028,            S.z + d2 * S.nz,  nxOut,  0.62, nzOut,  1.00, v),
          ];
        };
        const rA = row(A, ka), rB = row(B, kb);
        for (let s = 0; s < 4; s++) buf.quad(rA[s], rA[s + 1], rB[s + 1], rB[s]);

        if (!path.walls && !pitSide && ka > 0.55 && kb > 0.55 && clear > 0.55 && !isSausageSeg(q, sg)) {
          drainStrip(batch, A, B, sg, A.e.halfW + ka + 0.14, B.e.halfW + kb + 0.14, drain);
        }
      } else {
        const id = [], sk = [];
        for (const [S, kw] of [[A, ka], [B, kb]]) {
          const h = 0.075 * Math.min(1, kw / 1.0), d0 = S.e.halfW * sg, d1 = (S.e.halfW + kw) * sg, v = S.s / tile;
          id.push(buf.v(S.x + d0 * S.nx, S.y + 0.012, S.z + d0 * S.nz, S.gnx, S.gny, S.gnz, 0, v),
                  buf.v(S.x + d1 * S.nx, S.y + 0.012 + h, S.z + d1 * S.nz, S.gnx, S.gny, S.gnz, 1, v));
          const d2 = d1 + 0.14 * sg;
          sk.push(buf.v(S.x + d1 * S.nx, S.y + 0.012 + h, S.z + d1 * S.nz, sg * S.nx * 0.7, 0.7, sg * S.nz * 0.7, 0.9, v),
                  buf.v(S.x + d2 * S.nx, S.y - 0.03, S.z + d2 * S.nz, sg * S.nx * 0.7, 0.7, sg * S.nz * 0.7, 1, v));
        }
        buf.quad(id[0], id[1], id[3], id[2]); buf.quad(sk[0], sk[1], sk[3], sk[2]);
      }

      // sausage kerb: 2 m domed anti-cut humps with 1 m gaps on the inside of a tight apex, just behind the kerb
      if (isSausageSeg(q, sg)) {
        const pb = batch.get('prop', B.x, B.z), P = (S, kw, off, y) => { const d = (S.e.halfW + kw + off) * sg; return [S.x + d * S.nx, S.y + y, S.z + d * S.nz]; };
        if (hiKerb) {
          // Sculpted 7-point rounded domed FIA sausage kerb (peak y = 0.112 m matching FIA collider)
          // with tapered beveled bullet-nose/tail end ramps closing every hump + recessed crest anchor bolts
          const prof = [
            [0.18, 0.000, -0.92, 0.38, SAUS_BASE],
            [0.21, 0.048, -0.78, 0.62, YEL_LOW],
            [0.27, 0.096, -0.42, 0.91, YEL_SHD],
            [0.39, 0.112,  0.00, 1.00, YEL_TOP],
            [0.51, 0.096,  0.42, 0.91, YEL_SHD],
            [0.57, 0.048,  0.78, 0.62, YEL_LOW],
            [0.60, 0.000,  0.92, 0.38, SAUS_BASE],
          ];
          const emitRing = (S, kw, shiftS = 0, scaleY = 1.0, capTan = 0) => {
            const ids = [];
            for (const [off, y, nLat, nUp, c] of prof) {
              const p = P(S, kw, off, y * scaleY);
              const px = p[0] + shiftS * S.tx, py = p[1] + shiftS * S.slope, pz = p[2] + shiftS * S.tz;
              const nx = sg * nLat * S.nx + capTan * S.tx;
              const ny = nUp;
              const nz = sg * nLat * S.nz + capTan * S.tz;
              const nl = Math.hypot(nx, ny, nz) || 1;
              ids.push(pb.v(px, py, pz, nx / nl, ny / nl, nz / nl, 0, 0, c[0], c[1], c[2]));
            }
            return ids;
          };
          const segLen = Math.hypot(B.x - A.x, B.z - A.z);
          const capLen = Math.min(0.24, segLen * 0.28);
          const hasPrev = isSausageSeg(q - 1, sg);
          const hasNext = isSausageSeg(q + 1, sg);
          const rA = emitRing(A, ka, hasPrev ? 0 : capLen, 1.0, 0);
          const rB = emitRing(B, kb, hasNext ? 0 : -capLen, 1.0, 0);
          for (let k = 0; k < prof.length - 1; k++) emitPropQuad(pb, rA[k], rA[k + 1], rB[k + 1], rB[k]);

          // Closed tapered 3D nose cone at the leading edge of each sausage hump
          if (!hasPrev) {
            const rNose = emitRing(A, ka, 0, 0.02, -0.78);
            for (let k = 0; k < prof.length - 1; k++) emitPropQuad(pb, rNose[k], rNose[k + 1], rA[k + 1], rA[k]);
          }
          // Closed tapered 3D tail cone at the trailing edge of each sausage hump
          if (!hasNext) {
            const rTail = emitRing(B, kb, 0, 0.02, 0.78);
            for (let k = 0; k < prof.length - 1; k++) emitPropQuad(pb, rB[k], rB[k + 1], rTail[k + 1], rTail[k]);
          }

          // Twin flush steel anchor-bolt countersinks along the sloped top crown (0.002 m above y = 0.112)
          const pA = P(A, ka, 0.39, 0.114), pB = P(B, kb, 0.39, 0.114);
          const shA = hasPrev ? 0 : capLen, shB = hasNext ? 0 : -capLen;
          const cAx = pA[0] + shA * A.tx, cAy = pA[1] + shA * A.slope, cAz = pA[2] + shA * A.tz;
          const cBx = pB[0] + shB * B.tx, cBy = pB[1] + shB * B.slope, cBz = pB[2] + shB * B.tz;
          const cdx = cBx - cAx, cdy = cBy - cAy, cdz = cBz - cAz;
          const crownLen = Math.hypot(cdx, cdy, cdz);
          if (crownLen > 0.16) {
            const ctx = cdx / crownLen, cty = cdy / crownLen, ctz = cdz / crownLen;
            let lnx = (A.nx + B.nx) * 0.5, lnz = (A.nz + B.nz) * 0.5;
            const lnl = Math.hypot(lnx, lnz) || 1;
            lnx /= lnl; lnz /= lnl;
            let gnx = (A.gnx + B.gnx) * 0.5, gny = (A.gny + B.gny) * 0.5, gnz = (A.gnz + B.gnz) * 0.5;
            const gnl = Math.hypot(gnx, gny, gnz) || 1;
            gnx /= gnl; gny /= gnl; gnz /= gnl;
            const off = Math.min(0.36, crownLen * 0.30);
            const ts = crownLen >= 0.34 ? [0.5 - off / crownLen, 0.5 + off / crownLen] : [0.5];
            const br = 0.036;
            for (const t of ts) {
              const bx = cAx + cdx * t, by = cAy + cdy * t, bz = cAz + cdz * t;
              const b0 = pb.v(bx - br * lnx - br * ctx, by - br * cty, bz - br * lnz - br * ctz, gnx, gny, gnz, 0, 0, BOLT_DK[0], BOLT_DK[1], BOLT_DK[2]);
              const b1 = pb.v(bx + br * lnx - br * ctx, by - br * cty, bz + br * lnz - br * ctz, gnx, gny, gnz, 0, 0, BOLT_DK[0], BOLT_DK[1], BOLT_DK[2]);
              const b2 = pb.v(bx + br * lnx + br * ctx, by + br * cty, bz + br * lnz + br * ctz, gnx, gny, gnz, 0, 0, BOLT_DK[0], BOLT_DK[1], BOLT_DK[2]);
              const b3 = pb.v(bx - br * lnx + br * ctx, by + br * cty, bz - br * lnz + br * ctz, gnx, gny, gnz, 0, 0, BOLT_DK[0], BOLT_DK[1], BOLT_DK[2]);
              pb.quad(b0, b1, b2, b3);
            }
          }
        } else {
          const q4 = (pts, n, c) => { const i4 = pts.map(p => pb.v(p[0], p[1], p[2], n[0], n[1], n[2], 0, 0, c[0], c[1], c[2])); pb.quad(i4[0], i4[1], i4[2], i4[3]); };
          const a0 = P(A, ka, 0.2, 0.0), a1 = P(A, ka, 0.28, 0.13), a2 = P(A, ka, 0.5, 0.13), a3 = P(A, ka, 0.58, 0.0), b0 = P(B, kb, 0.2, 0.0), b1 = P(B, kb, 0.28, 0.13), b2 = P(B, kb, 0.5, 0.13), b3 = P(B, kb, 0.58, 0.0);
          q4([a1, a2, b2, b1], [0, 1, 0], YEL); q4([a0, a1, b1, b0], [-sg * B.nx, 0.3, -sg * B.nz], YEL2); q4([a2, a3, b3, b2], [sg * B.nx, 0.3, sg * B.nz], YEL2);
        }
      }
    }
  }
}

// ---- paint: thin decals 2 cm above the surface
export function buildPaint(path, stations, batch, opts = {}) {
  const WHITE = [0.92, 0.92, 0.9], YELLOW = [0.95, 0.78, 0.12], RED = [0.8, 0.1, 0.08], BLACK = [0.03, 0.03, 0.03];
  const Y = 0.022, a = {};
  const pt = (s, d, y = Y) => { path.at(s, a); const inv = 1 / Math.sqrt(1 + a.slope * a.slope); return [a.x + d * a.nx, a.y + y, a.z + d * a.nz, -a.slope * a.tx * inv, inv, -a.slope * a.tz * inv]; };
  // rectangle in (s, d) space following the track; dA/dB may be functions of s; always ordered upward-facing (+Y)
  const rect = (s0, s1, dA, dB, col, step = 2, y = Y) => {
    if (s1 < s0) { const t = s0; s0 = s1; s1 = t; }
    const len = s1 - s0, nseg = Math.max(1, Math.ceil(len / step));
    const fa = typeof dA === 'function' ? dA : () => dA, fb = typeof dB === 'function' ? dB : () => dB;
    const lo = s => Math.min(fa(s), fb(s)), hi = s => Math.max(fa(s), fb(s));
    let p0 = pt(s0, lo(s0), y), p1 = pt(s0, hi(s0), y);
    for (let q = 1; q <= nseg; q++) {
      const s = s0 + len * q / nseg, q0 = pt(s, lo(s), y), q1 = pt(s, hi(s), y);
      const buf = batch.get('paint', q0[0], q0[2]);
      const id = [p0, p1, q1, q0].map(p => buf.v(p[0], p[1], p[2], p[3], p[4], p[5], 0, 0, col[0], col[1], col[2]));
      buf.quad(id[0], id[1], id[2], id[3]);
      p0 = q0; p1 = q1;
    }
  };
  // edge lines from the station list (so they follow the mesh exactly)
  for (let q = 1; q < stations.length; q++) {
    const A = stations[q - 1], B = stations[q], buf = batch.get('paint', B.x, B.z);
    for (const sg of [1, -1]) {
      const id = [];
      for (const [S, off] of [[A, 0.2], [A, 0.04], [B, 0.04], [B, 0.2]]) { const d = sg * (S.e.halfW - off); const k = opts.shade ? opts.shade(S.s) : 1; id.push(buf.v(S.x + d * S.nx, S.y + Y, S.z + d * S.nz, S.gnx, S.gny, S.gnz, 0, 0, WHITE[0] * k, WHITE[1] * k, WHITE[2] * k)); }
      buf.quad(id[0], id[1], id[2], id[3]);
    }
  }
  const L = path.length, hw0 = path.at(0).halfW;
  // start/finish: white line and a chequered band behind it
  rect(-0.2, 0.2, -hw0 + 0.2, hw0 - 0.2, WHITE);
  const sq = 0.6, cols = Math.floor((hw0 * 2 - 0.4) / sq);
  for (let r = 0; r < 3; r++) for (let c = 0; c < cols; c++) {
    const d0 = -cols * sq / 2 + c * sq;
    rect(L - 0.25 - (r + 1) * sq, L - 0.25 - r * sq, d0, d0 + sq, (r + c) % 2 ? BLACK : WHITE);
  }
  // grid boxes: a bracket in front of each car, the slot number stencilled ahead of it (read from behind, as the driver sees it)
  // Vertical 7-segment strokes (f, e, b, c) sit cleanly between horizontal bars (a, g, d) so corners never double-draw!
  const SEG = {
    a: [0, 1, 0.88, 1],
    d: [0, 1, 0, 0.12],
    g: [0, 1, 0.44, 0.56],
    f: [0, 0.24, 0.56, 0.88],
    e: [0, 0.24, 0.12, 0.44],
    b: [0.76, 1, 0.56, 0.88],
    c: [0.76, 1, 0.12, 0.44],
    ml: [0, 0.24, 0.44, 0.56],
    mr: [0.76, 1, 0.44, 0.56],
  };
  const DIG = [
    ['a', 'b', 'mr', 'c', 'd', 'e', 'ml', 'f'],
    ['b', 'mr', 'c'],
    ['a', 'b', 'g', 'e', 'd'],
    ['a', 'b', 'g', 'c', 'd'],
    ['f', 'g', 'b', 'c'],
    ['a', 'f', 'g', 'c', 'd'],
    ['a', 'f', 'g', 'e', 'd', 'c'],
    ['a', 'b', 'mr', 'c'],
    ['a', 'b', 'c', 'd', 'e', 'f', 'g'],
    ['a', 'b', 'f', 'g', 'c', 'd'],
  ];
  const number = (txt, s0, dc, h, wd, col = WHITE, y = Y) => {
    const gap = wd * 0.38, total = txt.length * wd + (txt.length - 1) * gap;
    for (let c = 0; c < txt.length; c++) {
      const x0 = -total / 2 + c * (wd + gap);                       // x to the driver's right = towards negative d
      const segs = DIG[+txt[c]] || [];
      for (const k of segs) { const q = SEG[k]; rect(s0 + q[2] * h, s0 + q[3] * h, dc - (x0 + q[1] * wd), dc - (x0 + q[0] * wd), col, 2, y); }
    }
  };
  // 22 slots, or 24 when a twelfth team races (opts.gridSlots)
  const nGrid = Math.max(22, Math.min(26, opts.gridSlots | 0)), nBox = Math.max(11, Math.min(12, (opts.teamColors && opts.teamColors.length) | 0));
  for (let i = 0; i < nGrid; i++) {
    const g = path.gridSlot(i), sf = L - (GRID_FIRST + GRID_STEP * i) + 3.05, w = 1.3;
    rect(sf, sf + 0.2, g.d - w, g.d + w, WHITE);
    rect(sf - 1.7, sf, g.d - w, g.d - w + 0.16, WHITE); rect(sf - 1.7, sf, g.d + w - 0.16, g.d + w, WHITE);
    rect(sf - 2.9, sf - 2.5, g.d - 0.06, g.d + 0.06, YELLOW);
    number(String(i + 1), sf + 0.75, g.d, 1.25, 0.6);
  }
  // pit lane: slope-conforming markings, drain channels, speed-limit lines/stencils, and precision team pit boxes
  const pit = path.pit;
  if (pit.zoneLen > 0) {
    const sgn = pit.sign, e0 = pit.entryS, Z = pit.zoneLen;
    const lane = s => pit.laneD(path.wrap(s)) ?? pit.laneD(path.wrap(s + 0.01)) ?? 0;
    const sLim0 = e0 + pit.ramp, sLim1 = e0 + Z - pit.ramp;
    const DRAIN_DARK = [0.09, 0.10, 0.11], DRAIN_BAR = [0.36, 0.38, 0.41], CURB_DARK = [0.16, 0.17, 0.19];
    const RUBBER_HI = [0.055, 0.055, 0.06], RUBBER_LO = [0.125, 0.125, 0.132];
    const Y_PAD = 0.017, Y_MARK = 0.034; // 17 mm clear of asphalt, 17 mm between pad and markings!

    // Fast-lane pit-wall boundary line: only draw once it clears the track edge line (never crossing racing surface or transverse speed lines)
    let sLine0 = sLim0, sLine1 = sLim1;
    for (let s = sLim0; s >= e0; s -= 0.5) {
      if (Math.abs(lane(s)) - PIT.laneHalf < path.at(path.wrap(s), a).halfW - 0.04) break;
      sLine0 = s;
    }
    for (let s = sLim1; s <= e0 + Z; s += 0.5) {
      if (Math.abs(lane(s)) - PIT.laneHalf < path.at(path.wrap(s), a).halfW - 0.04) break;
      sLine1 = s;
    }
    const splitLine = (sA, sB, dA, dB, col, step, y) => {
      const cuts = [sLim0, sLim1].filter(sc => sc - 0.30 > sA && sc + 0.30 < sB);
      let cur = sA;
      for (const sc of cuts) {
        if (sc - 0.30 > cur + 0.05) rect(cur, sc - 0.30, dA, dB, col, step, y);
        cur = sc + 0.30;
      }
      if (sB > cur + 0.05) rect(cur, sB, dA, dB, col, step, y);
    };
    splitLine(sLine0, sLine1, s => lane(s) - sgn * (PIT.laneHalf + 0.14), s => lane(s) - sgn * PIT.laneHalf, WHITE, 3, Y_MARK);
    // Pit-wall curb edge strip trimmed strictly clear of pit_wall_2m footing (|d| <= pitWallD + 0.32)
    splitLine(sLim0 + 0.30, sLim1 - 0.30, s => lane(s) - sgn * (PIT.laneHalf + 0.30), s => lane(s) - sgn * (PIT.laneHalf + 0.15), CURB_DARK, 4, Y_PAD);

    // Fast-lane / working-lane dividing line (solid white) + segmented cast-iron drain channel (strictly clear of pit-box yellow border)
    rect(sLim0 + 0.30, sLim1 - 0.30, s => lane(s) + sgn * PIT.laneHalf, s => lane(s) + sgn * (PIT.laneHalf + 0.14), WHITE, 3, Y_MARK);
    const drainD0 = s => lane(s) + sgn * (PIT.laneHalf + 0.17);
    const drainD1 = s => lane(s) + sgn * (PIT.laneHalf + 0.30);
    let dsCur = sLim0 + 0.30;
    for (let s = sLim0 + 0.6; s < sLim1 - 0.6; s += 1.4) {
      if (s > dsCur + 0.02) rect(dsCur, s, drainD0, drainD1, DRAIN_DARK, 2, Y_MARK);
      rect(s, s + 0.12, drainD0, drainD1, DRAIN_BAR, 1, Y_MARK);
      dsCur = s + 0.12;
    }
    if (sLim1 - 0.30 > dsCur + 0.02) rect(dsCur, sLim1 - 0.30, drainD0, drainD1, DRAIN_DARK, 2, Y_MARK);

    // Pit entry & exit transverse speed-limit lines (non-overlapping dark framing strips flanking white center bar!)
    for (const s of [sLim0, sLim1]) {
      const dIn = lane(s) - sgn * PIT.laneHalf, dOut = lane(s) + sgn * (PIT.laneHalf + 4.30);
      rect(s - 0.30, s - 0.21, dIn, dOut, CURB_DARK, 2, Y_MARK);
      rect(s - 0.21, s + 0.21, dIn, dOut, WHITE, 2, Y_MARK);
      rect(s + 0.21, s + 0.30, dIn, dOut, CURB_DARK, 2, Y_MARK);
    }
    // High-visibility warning stripe + stencilled pit speed limit (80 or 60) ahead of pit-entry line
    const limitKph = Math.round((pit.limit || (80 / 3.6)) * 3.6);
    rect(sLim0 - 1.35, sLim0 - 1.05, lane(sLim0 - 1.2) - sgn * (PIT.laneHalf - 0.25), lane(sLim0 - 1.2) + sgn * (PIT.laneHalf - 0.25), YELLOW, 2, Y_MARK);
    number(String(limitKph), sLim0 - 4.6, lane(sLim0 - 3.6), 2.1, 0.88, WHITE, Y_MARK);

    // Fast-lane center directional chevrons every ~52 m (stem butts cleanly at s + 0.35 -> zero self-overlap!)
    for (let s = sLim0 + 18; s < sLim1 - 18; s += 52) {
      const dc = lane(s);
      rect(s - 1.2, s + 0.35, dc - 0.07, dc + 0.07, WHITE, 2, Y_MARK);
      rect(s + 0.35, s + 0.85, dc - 0.34, dc + 0.34, WHITE, 1, Y_MARK);
      rect(s + 0.85, s + 1.25, dc - 0.18, dc + 0.18, WHITE, 1, Y_MARK);
    }

    // Per-team pit boxes (aligned exactly to js/car.js & TrackPath.pit.box(i): car origin = wheelbase midpoint at (b.s, b.d),
    // front axle +1.70 m at track +/-0.81 m, rear axle -1.70 m at track +/-0.763 m, front wing nose +2.88 m)
    const wheelBracket = (ws, wd, hw = 0.28) => {
      // Non-overlapping crisp white wheel-target rectangle with open center for the vulcanized rubber stop patch
      rect(ws - 0.44, ws - 0.34, wd - hw, wd + hw, WHITE, 1, Y_MARK);
      rect(ws + 0.34, ws + 0.44, wd - hw, wd + hw, WHITE, 1, Y_MARK);
      rect(ws - 0.34, ws + 0.34, wd - hw, wd - hw + 0.075, WHITE, 1, Y_MARK);
      rect(ws - 0.34, ws + 0.34, wd + hw - 0.075, wd + hw, WHITE, 1, Y_MARK);
    };

    const boxStep = nBox > 1 ? Math.abs(path.wrap(pit.box(1).s - pit.box(0).s)) : 16;
    const maxLead = Math.min(7.4, Math.max(4.6, boxStep * 0.48 - 0.15));
    const maxExit = Math.min(6.8, Math.max(4.6, boxStep * 0.48 - 0.15));

    for (let i = 0; i < nBox; i++) {
      const b = pit.box(i), sb = e0 + path.wrap(b.s - e0);
      const eb = path.edge(b.s), wallB = sgn > 0 ? eb.wallL : eb.wallR;
      const gapB = Math.max(2.0, wallB - Math.abs(b.d));
      const outerHalf = Math.min(1.92, Math.max(1.36, gapB - 0.62));
      // Keep pit-box inner yellow border >= 6 cm clear of the fast-lane drain channel (drainD1 = lane + sgn*(laneHalf + 0.30)) even on curved pit lanes
      const d0Raw = b.d - sgn * 1.88;
      const d0 = s => {
        const dMin = lane(s) + sgn * (PIT.laneHalf + 0.36);
        return sgn > 0 ? Math.max(d0Raw, dMin) : Math.min(d0Raw, dMin);
      };
      const d1 = b.d + sgn * outerHalf;
      const dInPad = s => d0(s) + sgn * 0.16, dOutPad = d1 - sgn * 0.22;
      const col = (opts.teamColors && opts.teamColors[i]) || WHITE;
      // Muted team-coloured epoxy apron pad strictly inside perimeter stripes at Y_PAD (11 mm under Y_MARK!)
      const padCol = [col[0] * 0.28 + 0.34, col[1] * 0.28 + 0.35, col[2] * 0.28 + 0.35];
      rect(sb - 3.20, sb + 3.20, dInPad, dOutPad, padCol, 2, Y_PAD);
      // Darker anti-slip garage-apron mat strip behind the pit box (strictly outside box border and clear of garage apron curb)
      if (gapB >= 3.05) {
        rect(sb - 4.4, sb + 4.4, b.d + sgn * 1.96, b.d + sgn * Math.min(2.10, gapB - 1.15), CURB_DARK, 3, Y_PAD);
      }

      // Non-overlapping rubber approach tracks, 4-wheel stop patches (nested inside wheelBracket), and launch exit streaks
      // Clamped laterally so streaks never overlap the fast-lane drain channel or adjacent boxes' markings!
      const clampFast = (s, dVal) => {
        const dLim = lane(s) + sgn * (PIT.laneHalf + 0.45);
        return sgn > 0 ? Math.max(dVal, dLim) : Math.min(dVal, dLim);
      };
      for (const sd of [-1, 1]) {
        const wD = b.d + sd * 0.80, wF = b.d + sd * 0.81, wR = b.d + sd * 0.763;
        const appStart = Math.max(sLim0 + 0.40, sb - maxLead);
        const appMid = sb - 3.39;
        const appLo = s => { const u = (sb - 2.16 - s) / 5.6; return clampFast(s, wD - sgn * (0.95 * u * u) - 0.19); };
        const appHi = s => { const u = (sb - 2.16 - s) / 5.6; return clampFast(s, wD - sgn * (0.95 * u * u) + 0.19); };
        // Approach scrub split cleanly around rear box perimeter [sb-3.38, sb-3.20] & number stencil [sb-5.25, sb-4.20]
        if (appMid > sb - 4.12) rect(sb - 4.12, appMid, appLo, appHi, RUBBER_LO, 1.5, Y_MARK);
        if (appStart < sb - 5.32) rect(appStart, sb - 5.32, appLo, appHi, RUBBER_LO, 1.5, Y_MARK);
        rect(sb - 3.19, sb - 2.15, wR - 0.19, wR + 0.19, RUBBER_LO, 1, Y_MARK);
        // Heavy vulcanized stop-mark patches seated cleanly inside each open wheelBracket center (zero bracket overlap!)
        rect(sb + 1.36, sb + 2.04, wF - 0.18, wF + 0.18, RUBBER_HI, 1, Y_MARK);
        rect(sb - 2.04, sb - 1.36, wR - 0.20, wR + 0.20, RUBBER_HI, 1, Y_MARK);
        // Dark clutch-dump wheelspin exit tracks split cleanly around wheel brackets, nose stop line [2.80..3.12], & front border [3.20..3.38]
        rect(sb - 1.25, sb + 1.25, wD - 0.20, wD + 0.20, RUBBER_HI, 1.5, Y_MARK);
        rect(sb + 2.15, sb + 2.79, wF - 0.18, wF + 0.18, RUBBER_HI, 1, Y_MARK);
        const exEnd = Math.min(sLim1 - 0.40, sb + maxExit);
        if (exEnd > sb + 3.40) {
          const exLo = s => { const u = Math.max(0, (s - sb - 2.2) / 5.0); return clampFast(s, wD - sgn * (1.15 * u * u) - 0.20); };
          const exHi = s => { const u = Math.max(0, (s - sb - 2.2) / 5.0); return clampFast(s, wD - sgn * (1.15 * u * u) + 0.20); };
          rect(sb + 3.40, exEnd, exLo, exHi, RUBBER_HI, 1.5, Y_MARK);
        }
      }

      // Non-overlapping box perimeter: white front/rear bars trimmed cleanly between yellow & team side stripes!
      rect(sb - 3.38, sb - 3.20, dInPad, dOutPad, WHITE, 2, Y_MARK);
      rect(sb + 3.20, sb + 3.38, dInPad, dOutPad, WHITE, 2, Y_MARK);
      rect(sb - 3.38, sb + 3.38, d0, dInPad, YELLOW, 2, Y_MARK);
      rect(sb - 3.38, sb + 3.38, dOutPad, d1, col, 2, Y_MARK);
      // Corner entry/exit lead-in chevrons on fast-lane side (strictly clear of drain channel & approach/exit rubber streaks)
      rect(sb - 4.35, sb - 3.55, d0, s => d0(s) + sgn * 0.40, YELLOW, 1, Y_MARK);
      rect(sb + 3.55, sb + 4.35, d0, s => d0(s) + sgn * 0.40, WHITE, 1, Y_MARK);

      // Front wing nose stop line (+2.80..+3.04) + leading white edge (+3.04..+3.12) + center sightline stopping cleanly at +2.80
      rect(sb + 2.80, sb + 3.04, b.d - 1.18, b.d + 1.18, col, 1, Y_MARK);
      rect(sb + 3.04, sb + 3.12, b.d - 1.18, b.d + 1.18, WHITE, 1, Y_MARK);
      rect(sb + 1.82, sb + 2.80, b.d - 0.055, b.d + 0.055, YELLOW, 1, Y_MARK);

      // Exact 4-wheel stop position brackets (js/car.js: front axle +1.70 @ +/-0.81, rear axle -1.70 @ +/-0.763)
      wheelBracket(sb + 1.70, b.d - 0.81, 0.26);
      wheelBracket(sb + 1.70, b.d + 0.81, 0.26);
      wheelBracket(sb - 1.70, b.d - 0.763, 0.28);
      wheelBracket(sb - 1.70, b.d + 0.763, 0.28);

      // Front & rear quick-lift jack staging ticks
      rect(sb + 3.52, sb + 3.64, b.d - 0.26, b.d + 0.26, WHITE, 1, Y_MARK);
      rect(sb - 3.64, sb - 3.52, b.d - 0.26, b.d + 0.26, WHITE, 1, Y_MARK);

      // Stencilled pit box number (1..12) on the approach concrete cleanly separated from the rear jack staging tick
      number(String(i + 1), sb - 5.25, b.d, 1.05, 0.50, WHITE, Y_MARK);
    }

    // pit exit line: solid white from the end of the lane to the blend (starts 0.30 m past sLim1 so it clears transverse exit bar)
    rect(sLim1 + 0.30, e0 + Z - 6, s => sgn * (path.at(s).halfW - 0.04), s => sgn * (path.at(s).halfW + 0.12), WHITE, 3, Y_MARK);
  }
  void RED;
}
