// F1 26: TrackPath. Pure math over a circuit data module (see CONTRACT.md). No rendering, runs under Node.
// Owner: track_builder.
//
// Frame: world x = east, z = south, y = up. Heading h: forward = (sin h, 0, cos h). Left normal = (cos h, 0, -sin h).
// Lateral offset d > 0 is LEFT of the centreline. Curvature k > 0 is a LEFT turn.
//
// Lateral layout on each side, going outward from the centreline (all continuous in s):
//   [0 .. halfW] track | kerb | verge (grass strip in front of a gravel trap) | run (the runoff: gravel, asphalt or grass) | back (grass) | wall
// edge(s) reports the widths, surface(s, d) is the authoritative lookup and is exactly what js/track.js draws.

export const TRACK_CONFIG = {
  elevationScale: 1,   // root can flatten every circuit by setting this before a TrackPath is built
};

const TAU = Math.PI * 2;
const wrapPi = a => { a = (a + Math.PI) % TAU; if (a < 0) a += TAU; return a - Math.PI; };
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const smooth01 = t => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };

// circular [1 2 1]/4 smoothing, `passes` times
function smoothCirc(src, passes) {
  const n = src.length;
  let a = Float64Array.from(src), b = new Float64Array(n);
  for (let p = 0; p < passes; p++) {
    for (let i = 0; i < n; i++) b[i] = 0.25 * a[i === 0 ? n - 1 : i - 1] + 0.5 * a[i] + 0.25 * a[i === n - 1 ? 0 : i + 1];
    const t = a; a = b; b = t;
  }
  return a;
}
function minFilterCirc(src, r) {
  const n = src.length, out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let m = Infinity;
    for (let j = -r; j <= r; j++) { const v = src[((i + j) % n + n) % n]; if (v < m) m = v; }
    out[i] = m;
  }
  return out;
}
// largest array <= src whose change between neighbours is at most `slope`
function lipschitzCirc(src, slope) {
  const n = src.length, a = Float64Array.from(src);
  for (let pass = 0; pass < 2; pass++) {
    for (let c = 1; c <= n; c++) { const i = c % n, p = c - 1; if (a[i] > a[p] + slope) a[i] = a[p] + slope; }
    for (let c = n - 1; c >= 0; c--) { const i = c, p = (c + 1) % n; if (a[i] > a[p] + slope) a[i] = a[p] + slope; }
  }
  return a;
}
function hashStr(str) { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
function hash01(a, b) { let h = Math.imul(a ^ 0x9e3779b9, 2654435761) ^ Math.imul(b + 0x7f4a7c15, 2246822519); h ^= h >>> 15; h = Math.imul(h, 2246822519); h ^= h >>> 13; return (h >>> 0) / 4294967296; }

const RUN_TYPES = ['grass', 'gravel', 'asphalt'];
const GRASS = 0, GRAVEL = 1, ASPHALT = 2;

// grip: multiplier on tyre grip. drag: extra deceleration in m/s^2 while rolling on it. rumble: vibration 0..1.
const SURF = {
  track:   Object.freeze({ type: 'track',   grip: 1.00, drag: 0.0, rumble: 0.00, pit: false }),
  kerb:    Object.freeze({ type: 'kerb',    grip: 0.95, drag: 0.0, rumble: 0.60, pit: false }),
  asphalt: Object.freeze({ type: 'asphalt', grip: 0.96, drag: 0.0, rumble: 0.04, pit: false }),
  grass:   Object.freeze({ type: 'grass',   grip: 0.55, drag: 1.8, rumble: 0.30, pit: false }),
  gravel:  Object.freeze({ type: 'gravel',  grip: 0.45, drag: 7.0, rumble: 0.55, pit: false }),
  pit:     Object.freeze({ type: 'asphalt', grip: 1.00, drag: 0.0, rumble: 0.00, pit: true }),
};

// Pit lane cross-section, metres beyond the track edge on the pit side (full-width part of the lane).
export const PIT = Object.freeze({
  wallOffset: 1.5,     // centre of the pit wall
  wallHalf: 0.3,
  laneHalf: 2.25,      // half width of the fast lane (and of the working lane)
  fastOffset: 4.05,    // centre of the fast lane
  boxOffset: 8.55,     // centre of the working lane, where cars stop
  outerOffset: 11.8,   // garage front = outer wall
  ramp: 70,            // length of the entry and exit blends
});

export class TrackPath {
  constructor(circuit, opts = {}) {
    this.circuit = circuit;
    const n = this.n = circuit.n;
    const ds = this.ds = circuit.ds;
    this.length = n * ds;
    this.elevationScale = opts.elevationScale ?? TRACK_CONFIG.elevationScale;
    this.walls = !!(circuit.theme && circuit.theme.walls);

    const P = circuit.pts, es = this.elevationScale;
    const px = this.px = new Float64Array(n), py = this.py = new Float64Array(n), pz = this.pz = new Float64Array(n);
    for (let i = 0; i < n; i++) { px[i] = P[i * 3]; py[i] = (P[i * 3 + 1] || 0) * es; pz[i] = P[i * 3 + 2]; }
    // Hermite tangents per unit index
    const mx = this.mx = new Float64Array(n), my = this.my = new Float64Array(n), mz = this.mz = new Float64Array(n);
    const hh = this.hh = new Float64Array(n), dh = this.dh = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const a = i === 0 ? n - 1 : i - 1, b = i === n - 1 ? 0 : i + 1;
      mx[i] = 0.5 * (px[b] - px[a]); my[i] = 0.5 * (py[b] - py[a]); mz[i] = 0.5 * (pz[b] - pz[a]);
      hh[i] = Math.atan2(mx[i], mz[i]);
    }
    for (let i = 0; i < n; i++) dh[i] = wrapPi(hh[i === n - 1 ? 0 : i + 1] - hh[i]);
    const kraw = new Float64Array(n);
    for (let i = 0; i < n; i++) kraw[i] = (dh[i] + dh[i === 0 ? n - 1 : i - 1]) / (2 * ds);
    this.kk = smoothCirc(kraw, 2);
    this.sl = new Float64Array(n);
    for (let i = 0; i < n; i++) this.sl[i] = my[i] / ds;
    this.hw = Float64Array.from(circuit.halfW);

    this.bbox = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity, minY: Infinity, maxY: -Infinity };
    for (let i = 0; i < n; i++) {
      const b = this.bbox;
      if (px[i] < b.minX) b.minX = px[i]; if (px[i] > b.maxX) b.maxX = px[i];
      if (pz[i] < b.minZ) b.minZ = pz[i]; if (pz[i] > b.maxZ) b.maxZ = pz[i];
      if (py[i] < b.minY) b.minY = py[i]; if (py[i] > b.maxY) b.maxY = py[i];
    }

    this._a = { x: 0, y: 0, z: 0, h: 0, tx: 0, tz: 1, nx: 1, nz: 0, k: 0, slope: 0, halfW: 6 };   // scratch
    this._e = this._newEdge();
    this._buildBridgeMask();
    this._buildSpeed();
    this._buildCorners();
    this._buildFree();
    this._buildLayout();
    this._buildPit();
    this._finishLayout();
    this._buildRubberLine();
  }

  // ---------------------------------------------------------------- core queries
  wrap(s) { const L = this.length; s %= L; return s < 0 ? s + L : s; }
  // signed shortest distance along the track from a to b (positive = b is ahead)
  delta(a, b) { const L = this.length; let d = (b - a) % L; if (d > L / 2) d -= L; else if (d < -L / 2) d += L; return d; }

  // The race model samples the bend at several distances per car per step.
  // Same interpolation as at(), without producing a full 3D position/basis.
  curvatureAt(s, widthOut) {
    const n = this.n, L = this.length;
    if (s < 0 || s >= L) { s %= L; if (s < 0) s += L; }
    const u = s / this.ds; let i = u | 0; if (i >= n) i = n - 1;
    const f = u - i, j = i === n - 1 ? 0 : i + 1;
    if (widthOut) widthOut.halfW = this.hw[i] + f * (this.hw[j] - this.hw[i]);
    return this.kk[i] + f * (this.kk[j] - this.kk[i]);
  }

  at(s, out) {
    const o = out || {};
    const n = this.n, L = this.length;
    if (s < 0 || s >= L) { s %= L; if (s < 0) s += L; }
    const u = s / this.ds; let i = u | 0; if (i >= n) i = n - 1;
    const f = u - i, j = i === n - 1 ? 0 : i + 1;
    const f2 = f * f, f3 = f2 * f;
    const h00 = 2 * f3 - 3 * f2 + 1, h10 = f3 - 2 * f2 + f, h01 = -2 * f3 + 3 * f2, h11 = f3 - f2;
    o.x = h00 * this.px[i] + h10 * this.mx[i] + h01 * this.px[j] + h11 * this.mx[j];
    o.y = h00 * this.py[i] + h10 * this.my[i] + h01 * this.py[j] + h11 * this.my[j];
    o.z = h00 * this.pz[i] + h10 * this.mz[i] + h01 * this.pz[j] + h11 * this.mz[j];
    const h = this.hh[i] + f * this.dh[i];
    const sn = Math.sin(h), cs = Math.cos(h);
    o.h = h; o.tx = sn; o.tz = cs; o.nx = cs; o.nz = -sn;
    o.k = this.kk[i] + f * (this.kk[j] - this.kk[i]);
    o.slope = this.sl[i] + f * (this.sl[j] - this.sl[i]);
    o.halfW = this.hw[i] + f * (this.hw[j] - this.hw[i]);
    return o;
  }

  toWorld(s, d, out) {
    const o = out || {};
    const a = this.at(s, this._a);
    o.x = a.x + d * a.nx; o.y = a.y; o.z = a.z + d * a.nz; o.h = a.h;
    return o;
  }

  // Nearest point on the centreline. With hintS: walks downhill from the hint, so it stays on the hinted branch
  // where the track crosses or runs beside itself. Without: global scan. Optional `out` avoids the allocation.
  project(x, z, hintS, out) {
    const n = this.n, px = this.px, pz = this.pz, ds = this.ds;
    let bi = 0, bd = Infinity;
    if (hintS === undefined || hintS === null || hintS !== hintS) {
      for (let i = 0; i < n; i++) { const ex = px[i] - x, ez = pz[i] - z, q = ex * ex + ez * ez; if (q < bd) { bd = q; bi = i; } }
    } else {
      let s0 = hintS % this.length; if (s0 < 0) s0 += this.length;
      bi = Math.round(s0 / ds) % n;
      let ex = px[bi] - x, ez = pz[bi] - z; bd = ex * ex + ez * ez;
      // walk in whichever direction gets closer; look two points ahead so a single noisy point cannot stop the walk
      for (let dir = -1; dir <= 1; dir += 2) {
        let moved = false;
        for (let step = 0; step < n; step++) {
          let i1 = bi + dir; if (i1 < 0) i1 += n; else if (i1 >= n) i1 -= n;
          ex = px[i1] - x; ez = pz[i1] - z; let q = ex * ex + ez * ez;
          if (q < bd) { bd = q; bi = i1; moved = true; continue; }
          let i2 = i1 + dir; if (i2 < 0) i2 += n; else if (i2 >= n) i2 -= n;
          ex = px[i2] - x; ez = pz[i2] - z; q = ex * ex + ez * ez;
          if (q < bd) { bd = q; bi = i2; moved = true; continue; }
          break;
        }
        if (moved) break;
      }
      if (bd > 160 * 160) return this.project(x, z, undefined, out);   // hint was stale (teleport): fall back to a global search
    }
    // Newton on g(s) = (X - P(s)) . T(s) in the same frame toWorld uses, so project(toWorld(s, d)) returns (s, d)
    const a = this._a;
    let s = bi * ds, d = 0;
    for (let it = 0; it < 8; it++) {
      this.at(s, a);
      const rx = x - a.x, rz = z - a.z;
      const g = rx * a.tx + rz * a.tz;
      d = rx * a.nx + rz * a.nz;
      if (g > -1e-5 && g < 1e-5) break;
      let den = 1 - d * a.k; if (den < 0.3) den = 0.3;
      let step = g / den; if (step > ds) step = ds; else if (step < -ds) step = -ds;
      s += step;
    }
    const o = out || {};
    const L = this.length; s %= L; if (s < 0) s += L;
    o.s = s; o.d = d;
    return o;
  }

  // ---------------------------------------------------------------- layout queries
  _newEdge() {
    return { halfW: 0, kerbL: 0, kerbR: 0, vergeL: 0, vergeR: 0, runL: 0, runR: 0, typeL: 'grass', typeR: 'grass', backL: 0, backR: 0, wallL: 0, wallR: 0, pitWallD: null, pitLaneD: null };
  }

  // Lateral layout at s. kerb/verge/run/back are widths, wall is the distance of the barrier face from the centreline.
  // pitWallD: signed d of the pit wall centre where the pit lane is separated from the track, else null.
  edge(s, out) {
    const o = out || this._newEdge();
    const n = this.n, L = this.length;
    if (s < 0 || s >= L) { s %= L; if (s < 0) s += L; }
    const u = s / this.ds; let i = u | 0; if (i >= n) i = n - 1;
    const f = u - i, j = i === n - 1 ? 0 : i + 1, g = 1 - f;
    const A = this.lay;
    o.halfW = g * this.hw[i] + f * this.hw[j];
    o.kerbL = g * A.kerb[0][i] + f * A.kerb[0][j]; o.kerbR = g * A.kerb[1][i] + f * A.kerb[1][j];
    o.vergeL = g * A.verge[0][i] + f * A.verge[0][j]; o.vergeR = g * A.verge[1][i] + f * A.verge[1][j];
    o.runL = g * A.run[0][i] + f * A.run[0][j]; o.runR = g * A.run[1][i] + f * A.run[1][j];
    o.backL = g * A.back[0][i] + f * A.back[0][j]; o.backR = g * A.back[1][i] + f * A.back[1][j];
    o.wallL = g * A.wall[0][i] + f * A.wall[0][j]; o.wallR = g * A.wall[1][i] + f * A.wall[1][j];
    const m = f < 0.5 ? i : j;
    o.typeL = RUN_TYPES[A.type[0][m]]; o.typeR = RUN_TYPES[A.type[1][m]];
    const pw = this._pitWall, pl = this._laneD;
    o.pitWallD = (pw[i] === pw[i] && pw[j] === pw[j]) ? g * pw[i] + f * pw[j] : null;
    o.pitLaneD = (pl[i] === pl[i] && pl[j] === pl[j]) ? g * pl[i] + f * pl[j] : null;
    return o;
  }

  surface(s, d) {
    const e = this.edge(s, this._e);
    const left = d >= 0, a = left ? d : -d;
    if (a <= e.halfW) return SURF.track;
    let b = e.halfW + (left ? e.kerbL : e.kerbR);
    if (a <= b) return SURF.kerb;
    if (e.pitLaneD !== null && (e.pitLaneD > 0) === left) {
      // pit side inside the pit zone: lane, working lane and aprons are all asphalt
      const lane = left ? e.pitLaneD : -e.pitLaneD;
      return (a >= lane - PIT.laneHalf && a <= lane + PIT.laneHalf * 3 + 0.5) ? SURF.pit : SURF.asphalt;
    }
    b += left ? e.vergeL : e.vergeR;
    if (a <= b) return this.walls ? SURF.asphalt : SURF.grass;
    b += left ? e.runL : e.runR;
    if (a <= b) return SURF[left ? e.typeL : e.typeR];
    return this.walls ? SURF.asphalt : SURF.grass;
  }

  // i = 0 is pole. 8 m between consecutive slots, alternating sides. s is the car origin (middle of the wheelbase).
  gridSlot(i, out) {
    const o = out || {};
    const s = this.wrap(-(GRID_FIRST + GRID_STEP * i));
    const a = this.at(s, this._a);
    const sg = (this.circuit.grid && this.circuit.grid.poleSide === 'R') ? -1 : 1;
    o.s = s; o.d = (i % 2 === 0 ? sg : -sg) * Math.min(a.halfW * 0.48, a.halfW - 1.9); o.h = a.h;
    return o;
  }

  inBridge(s) { const n = this.n; let i = Math.round(this.wrap(s) / this.ds); if (i >= n) i -= n; return this.bridgeMask[i] === 1; }

  // ---------------------------------------------------------------- construction
  _idx(s) { const n = this.n; let i = Math.round(s / this.ds) % n; if (i < 0) i += n; return i; }

  _buildBridgeMask() {
    const n = this.n, m = this.bridgeMask = new Uint8Array(n);
    this.bridges = [];
    for (const b of (this.circuit.bridges || [])) {
      const from = this.wrap(b.from), len = this.wrap(b.to - b.from);
      this.bridges.push({ from, to: this.wrap(b.to), len });
      const i0 = this._idx(from), cnt = Math.round(len / this.ds);
      for (let c = 0; c <= cnt; c++) m[(i0 + c) % n] = 1;
    }
  }

  // Rough quasi-static speed profile (m/s), used to classify corners. Not the game's physics.
  _buildSpeed() {
    const n = this.n, ds = this.ds, ks = this.ks = smoothCirc(this.kk, 4);
    const vmax = new Float64Array(n), v = this.speed = new Float64Array(n);
    const C = 0.0055, VTOP = 94;
    for (let i = 0; i < n; i++) { const k = Math.abs(ks[i]); vmax[i] = k > C + 20 / (VTOP * VTOP) ? Math.sqrt(20 / (k - C)) : VTOP; v[i] = vmax[i]; }
    for (let pass = 0; pass < 2; pass++) {
      for (let c = 0; c < n; c++) { const i = c, j = (c + 1) % n; const a = Math.max(0, 14 - 0.0016 * v[i] * v[i]); const vn = Math.sqrt(v[i] * v[i] + 2 * a * ds); if (vn < v[j]) v[j] = vn; }
      for (let c = n; c > 0; c--) { const i = c % n, j = c - 1; const a = 20 + 0.004 * v[i] * v[i]; const vn = Math.sqrt(v[i] * v[i] + 2 * a * ds); if (vn < v[j]) v[j] = vn; }
    }
  }

  _buildCorners() {
    const n = this.n, ds = this.ds, ks = this.ks, v = this.speed, K0 = 1 / 300;
    let start = 0; for (let i = 0; i < n; i++) if (Math.abs(ks[i]) < K0 * 0.5) { start = i; break; }
    const runs = [];
    let cur = null;
    for (let c = 0; c <= n; c++) {
      const i = (start + c) % n, on = c < n && Math.abs(ks[i]) > K0, sg = ks[i] > 0 ? 1 : -1;
      if (on && cur && cur.sign === sg) { cur.b = start + c; }
      else { if (cur) { runs.push(cur); cur = null; } if (on) cur = { a: start + c, b: start + c, sign: sg }; }
    }
    // merge same-direction runs separated by a short gap
    const merged = [];
    for (const r of runs) { const p = merged[merged.length - 1]; if (p && p.sign === r.sign && (r.a - p.b) * ds < 20) p.b = r.b; else merged.push(r); }
    this.cornersGeo = [];
    for (const r of merged) {
      if ((r.b - r.a + 1) * ds < 10) continue;
      let apex = r.a, km = 0, vmin = Infinity, ang = 0;
      for (let c = r.a; c <= r.b; c++) { const i = c % n, k = Math.abs(ks[i]); if (k > km) { km = k; apex = c; } if (v[i] < vmin) vmin = v[i]; ang += k * ds; }
      let ventry = 0; for (let c = 1; c <= Math.round(260 / ds); c++) { const i = ((r.a - c) % n + n) % n; if (v[i] > ventry) ventry = v[i]; }
      ventry = Math.max(ventry, v[r.a % n]);
      this.cornersGeo.push({ a: r.a, b: r.b, apex, sign: r.sign, angle: ang, vMin: vmin, vEntry: ventry, drop: ventry - vmin, radius: 1 / km,
        sA: (r.a % n) * ds, sB: (r.b % n) * ds, sApex: (apex % n) * ds });
    }
  }

  // Free lateral space on each side: distance to the medial axis between this piece of track and every other piece
  // (and to its own centre of curvature). Layout never claims more than a share of it, so corridors cannot overlap.
  _buildFree() {
    const n = this.n, px = this.px, pz = this.pz, hh = this.hh, bm = this.bridgeMask;
    const raw = [new Float64Array(n), new Float64Array(n)];
    for (let i = 0; i < n; i++) {
      const nx = Math.cos(hh[i]), nz = -Math.sin(hh[i]);
      let mL = 400, mR = 400;
      if (!bm[i]) {
        for (let j = 0; j < n; j++) {
          if (j === i || bm[j]) continue;
          const ex = px[j] - px[i], ez = pz[j] - pz[i];
          const q = ex * ex + ez * ez; if (q > 640000) continue;
          const p = ex * nx + ez * nz;
          if (p > 1e-9) { const lim = q / (2 * p); if (lim < mL) mL = lim; }
          else if (p < -1e-9) { const lim = q / (-2 * p); if (lim < mR) mR = lim; }
        }
      }
      raw[0][i] = mL; raw[1][i] = mR;
    }
    this.freeRaw = raw;
    // Two pieces of track closer together than their widths (opposite carriageways of one road): narrow both so a
    // shared wall fits on the medial line. Changes at most 0.05 m of half width per metre. narrowedM = affected length.
    {
      const hw = this.hw, lim = new Float64Array(n), mL = minFilterCirc(raw[0], 2), mR = minFilterCirc(raw[1], 2);
      for (let i = 0; i < n; i++) lim[i] = Math.max(2.8, Math.min(mL[i], mR[i]) - 0.62);
      const ll = lipschitzCirc(lim, 0.05 * this.ds); let cnt = 0;
      for (let i = 0; i < n; i++) if (ll[i] < hw[i]) { hw[i] = ll[i]; cnt++; }
      this.narrowedM = cnt * this.ds;
    }
    this.free = raw.map(a => { const f = smoothCirc(lipschitzCirc(minFilterCirc(a, 3), 0.4 * this.ds), 2); for (let i = 0; i < n; i++) f[i] = 0.84 * f[i] - 0.4; return f; });
  }

  _buildLayout() {
    const n = this.n, ds = this.ds, walls = this.walls;
    const F = () => [new Float64Array(n), new Float64Array(n)];
    const kerb = F(), want = F(), kind = [new Uint8Array(n), new Uint8Array(n)];
    const seed = hashStr(this.circuit.id || 'x');
    const setting = (this.circuit.theme && this.circuit.theme.setting) || 'park';
    const stamp = (arr, side, sFrom, sTo, ramp, val, kindArr, kindVal) => {
      if (kindArr) { ramp = Math.max(ramp, val * 2.4); sFrom -= ramp * 0.35; sTo += ramp * 0.35; }
      const i0 = Math.floor(sFrom / ds), i1 = Math.ceil(sTo / ds);
      for (let c = i0; c <= i1; c++) {
        const s = c * ds, w = val * smooth01((s - sFrom) / ramp) * smooth01((sTo - s) / ramp), i = ((c % n) + n) % n;
        if (w > arr[side][i]) { arr[side][i] = w; if (kindArr) kindArr[side][i] = kindVal; }
      }
    };
    const kerbW = walls ? 1.1 : 1.6;
    this.cornersGeo.forEach((c, ci) => {
      const inside = c.sign > 0 ? 0 : 1, outside = 1 - inside;
      const sA = c.a * ds, sB = c.b * ds, sX = c.apex * ds, len = sB - sA;
      const sharp = c.angle > 0.2 || c.radius < 150;
      // kerbs: inside through the corner, outside on the exit, a short one on the outside at turn-in
      if (sharp) {
        stamp(kerb, inside, sA - 6, sB + 6, 6, kerbW);
        const exitLen = clamp(c.vMin * 0.9, 24, 70);
        stamp(kerb, outside, sX + (sB - sX) * 0.5, sB + exitLen, 8, kerbW);
        if (c.angle > 0.45 && !walls) stamp(kerb, outside, sA - 34, sA + Math.min(8, len * 0.2), 8, kerbW);
      } else if (c.angle > 0.08) {
        stamp(kerb, inside, sX - Math.min(30, len * 0.5), sX + Math.min(30, len * 0.5), 8, kerbW * 0.8);
      }
      // runoff on the outside
      const heavy = c.drop > 30 && c.vEntry > 68;
      const r = hash01(seed, ci);
      if (walls) {
        if (heavy) stamp(want, outside, sA - 70, sX + (sB - sX) * 0.5 + 10, 40, clamp(c.vEntry * 0.22, 8, 18), kind, ASPHALT);
      } else if (heavy) {
        const depth = clamp(c.vEntry * 0.5, 26, 48), k = (setting === 'desert' || r < 0.7) ? ASPHALT : GRAVEL;
        stamp(want, outside, sA - 90, sX + (sB - sX) * 0.7 + 25, 45, depth, kind, k);
      } else if (sharp || c.vMin < 80) {
        const depth = clamp(c.vMin * 0.42, 12, 34);
        const k = (setting === 'desert' ? r < 0.6 : r < 0.22) ? ASPHALT : GRAVEL;
        stamp(want, outside, sA - 25, sB + clamp(c.vMin * 0.8, 30, 70), 30, depth, kind, k);
      }
    });
    this._lay0 = { kerb, want, kind };
  }

  _buildPit() {
    const n = this.n, ds = this.ds, L = this.length, c = this.circuit, hw = this.hw;
    const laneD = this._laneD = new Float64Array(n).fill(NaN);
    const pitWall = this._pitWall = new Float64Array(n).fill(NaN);
    this._pitRamp = new Float64Array(n);          // 0 outside the pit zone, 1 on the full-width part
    const p = c.pit;
    if (!p) { this.pit = { entryS: 0, exitS: 0, side: 'R', sign: -1, zoneLen: 0, limit: 80 / 3.6, laneD: () => null, boxS: () => 0, boxD: 0, box: () => null, inZone: () => false }; return; }
    const sg = p.side === 'L' ? 1 : -1, side = sg > 0 ? 0 : 1;
    const entryS = this.wrap(p.entryS), exitS = this.wrap(p.exitS);
    const zoneLen = this.wrap(exitS - entryS);
    const ramp = Math.min(PIT.ramp, zoneLen * 0.22);
    const free = this.free[side];
    const i0 = Math.ceil(entryS / ds), cnt = Math.floor(zoneLen / ds);
    for (let cI = 0; cI <= cnt; cI++) {
      const i = (i0 + cI) % n, o = this.wrap(i * ds - entryS);
      const r = smooth01(o / ramp) * smooth01((zoneLen - o) / ramp);
      this._pitRamp[i] = r;
      const full = Math.max(hw[i] + 1.2, Math.min(hw[i] + PIT.fastOffset, free[i] - PIT.laneHalf - 0.8));
      const d = (hw[i] - 2.2) + r * (full - (hw[i] - 2.2));
      laneD[i] = sg * d;
      if (d - PIT.laneHalf >= hw[i] + PIT.wallOffset + PIT.wallHalf - 0.02) pitWall[i] = sg * (hw[i] + PIT.wallOffset);
    }
    // boxes: centred near the start/finish line when it is inside the zone
    const fullLen = zoneLen - 2 * ramp;
    const spacing = clamp((fullLen - 30) / 11, 9, 17), rowLen = spacing * 10;
    const lineO = this.wrap(-entryS);
    let centre = lineO < zoneLen ? lineO : zoneLen / 2;
    centre = clamp(centre, ramp + 15 + rowLen / 2, Math.max(ramp + 15 + rowLen / 2, zoneLen - ramp - 15 - rowLen / 2));
    const self = this;
    const boxS = i => self.wrap(entryS + centre - rowLen / 2 + clamp(i, 0, 11) * spacing);
    const laneAt = s => {
      s = self.wrap(s); const u = s / ds; let i = u | 0; if (i >= n) i = n - 1; const j = i === n - 1 ? 0 : i + 1, f = u - i;
      const a = laneD[i], b = laneD[j];
      if (a !== a) return b !== b ? null : b; if (b !== b) return a;
      return a + f * (b - a);
    };
    this.pit = {
      entryS, exitS, side: p.side, sign: sg, zoneLen, ramp,
      limit: (p.limitKmh || 80) / 3.6,
      limitStartS: this.wrap(entryS + ramp), limitEndS: this.wrap(exitS - ramp),   // speed limit applies between these
      laneD: laneAt,
      inZone: s => self.wrap(s - entryS) <= zoneLen,
      boxS, boxSpacing: spacing,
      boxD: s => { const l = laneAt(s === undefined ? boxS(5) : s); return l === null ? null : l + sg * (PIT.boxOffset - PIT.fastOffset); },
      box: (i, out) => { const o = out || {}; const s = boxS(i); const a = self.at(s, self._a); const l = laneAt(s); o.s = s; o.d = l + sg * (PIT.boxOffset - PIT.fastOffset); o.h = a.h; return o; },
    };
  }

  _finishLayout() {
    const n = this.n, hw = this.hw, walls = this.walls, bm = this.bridgeMask;
    const { kerb, want, kind } = this._lay0;
    const F = () => [new Float64Array(n), new Float64Array(n)];
    const verge = F(), run = F(), back = F(), wall = F(), type = [new Uint8Array(n), new Uint8Array(n)];
    const pitSide = this.pit.zoneLen > 0 ? (this.pit.sign > 0 ? 0 : 1) : -1;
    // shrink the strips on one side so they add up to `lim`: runoff first, then back strip, verge, kerb
    const fit = (side, i, lim) => {
      let kb = kerb[side][i], vg = verge[side][i], rn = run[side][i], bk = back[side][i];
      let over = hw[i] + kb + vg + rn + bk - lim;
      if (over > 1e-9) {
        let t = Math.min(over, rn); rn -= t; over -= t;
        t = Math.min(over, Math.max(0, bk - 0.6)); bk -= t; over -= t;
        t = Math.min(over, vg); vg -= t; over -= t;
        t = Math.min(over, kb); kb -= t; over -= t;
        t = Math.min(over, Math.max(0, bk - 0.3)); bk -= t; over -= t;
      }
      if (!walls && type[side][i] !== GRASS && rn < 1.2 && !(side === pitSide && this._pitRamp[i] > 0)) { bk += rn + vg; rn = 0; vg = 0; type[side][i] = GRASS; }
      if (kb < 0.25) { bk += kb; kb = 0; }
      kerb[side][i] = kb; verge[side][i] = vg; run[side][i] = rn; back[side][i] = bk;
      wall[side][i] = hw[i] + kb + vg + rn + bk;
    };
    for (let side = 0; side < 2; side++) {
      const free = this.free[side];
      for (let i = 0; i < n; i++) {
        let kb = kerb[side][i], vg = 0, rn = 0, bk = 0, tp = GRASS;
        const w = want[side][i];
        if (bm[i]) { kb = Math.min(kb, 0.6); bk = 0.9; tp = walls ? ASPHALT : GRASS; }
        else if (walls) { tp = ASPHALT; rn = w; bk = 0.9; }
        else if (w > 1.5) {
          tp = kind[side][i];
          if (tp === GRAVEL) vg = 1.8 * smooth01(w / 5);
          rn = w; bk = 7 - 4 * smooth01(w / 8);
        } else { bk = 7; }
        let lim = bm[i] ? Infinity : Math.max(free[i], hw[i] + 0.5);
        // pit side inside the pit zone: everything from the track edge to the garage front is asphalt
        if (side === pitSide && this._pitRamp[i] > 0) {
          const r = this._pitRamp[i], lane = Math.abs(this._laneD[i]);
          const wl = Math.min(lim, hw[i] + kb + vg + rn + bk);
          const fullWall = Math.max(lane + PIT.laneHalf + 0.6, Math.min(hw[i] + PIT.outerOffset, Math.max(free[i], lane + PIT.laneHalf + 0.6)));
          const target = Math.max(wl + smooth01(r * 1.6) * (fullWall - wl), lane + PIT.laneHalf + 0.6);
          kb *= 1 - smooth01(r * 4); if (kb < 0.25) kb = 0;
          vg = 0; bk = 0; tp = ASPHALT; rn = target - hw[i] - kb; lim = target;
        }
        kerb[side][i] = kb; verge[side][i] = vg; run[side][i] = rn; back[side][i] = bk; type[side][i] = tp;
        fit(side, i, lim);
      }
      // walls never swing faster than about 22 degrees to the track direction
      const lip = lipschitzCirc(wall[side], 0.4 * this.ds);
      for (let i = 0; i < n; i++) if (lip[i] < wall[side][i] - 1e-9) fit(side, i, Math.max(lip[i], hw[i] + 0.5));
    }
    this.lay = { kerb, verge, run, back, wall, type };
    delete this._lay0;
  }

  // Approximate racing line (d per point) used only to paint the rubbered groove. Gameplay computes its own line.
  _buildRubberLine() {
    const n = this.n, hw = this.hw;
    const near = smoothCirc(this.kk, 30), far = smoothCirc(this.kk, 400);
    const line = this.rubberLine = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const t = clamp((near[i] * 1.6 - far[i] * 1.2) * 90, -1, 1);
      line[i] = t * (hw[i] - 1.6);
    }
  }
}

export const GRID_FIRST = 9;   // pole car origin, metres behind the start line
export const GRID_STEP = 8;
export { SURF, RUN_TYPES, smoothCirc, smooth01, hash01, hashStr, lipschitzCirc };
