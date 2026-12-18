// Where the big trackside objects go: pit building, grandstands, fence zones, overhead banners. Decided before the
// barriers are built (they need the fence zones and the pit building gap), from geometry only. Owner: track_builder.
import { hash01 } from '../trackpath.js';

export const STAND = { tread: 0.8, rise: 0.46, front: 1.7, walk: 1.3, gap: 5 };

export function planScenery(path, scn, quality) {
  const n = path.n, ds = path.ds, L = path.length, W = path.lay.wall, free = path.freeRaw;
  const idx = s => { let i = Math.round(path.wrap(s) / ds); if (i >= n) i -= n; return i; };
  // occ: 1 stand, 2 pit building, 3 tunnel, 4 kept clear by the circuit's place module (scn.reserve)
  const rsv = scn.reserve || null;
  const occ = [rsv ? Uint8Array.from(rsv.occ[0]) : new Uint8Array(n), rsv ? Uint8Array.from(rsv.occ[1]) : new Uint8Array(n)], fence = [new Uint8Array(n), new Uint8Array(n)];
  const plan = { stands: [], pitBuilding: null, occ, fence, banners: [], gantryS: 11 };
  const mark = (arr, side, s0, s1, v) => { const c = Math.ceil((s1 - s0) / ds); for (let q = 0; q <= c; q++) arr[side][idx(s0 + q * ds)] = v; };
  const a = {}, pr = {};

  // ---- pit building beside the boxes
  const pit = path.pit, pitSide = pit.zoneLen > 0 ? (pit.sign > 0 ? 0 : 1) : -1;
  if (pit.zoneLen > 0) {
    // the building covers every pit box: eleven, or twelve when a team founded in the career races (scn.pitBoxes)
    const ob0 = path.wrap(pit.boxS(0) - pit.entryS), ob1 = path.wrap(pit.boxS(Math.max(11, Math.min(12, scn.pitBoxes | 0)) - 1) - pit.entryS);
    const o0 = Math.max(pit.ramp + 2, ob0 - 15), o1 = Math.min(pit.zoneLen - pit.ramp - 2, ob1 + 15);
    plan.pitBuilding = scn.pitBuilding = { o0, o1, ob0, depth: 15, height: 9.6 };
    mark(occ, pitSide, pit.entryS, pit.entryS + pit.zoneLen, 2);
  }

  // tunnels: nothing stands beside or above them
  for (const tn of scn.tunnels || []) for (const side of [0, 1]) mark(occ, side, tn.from - 12, tn.to + 12, 3);

  // ---- grandstand modules
  // a module is a straight block tangent to the track at its centre; dF = offset of its front line
  const tryStand = (sc, side, len, rows, roof, asked = false) => {
    const sg = side === 0 ? 1 : -1, depth = STAND.walk + rows * STAND.tread + 0.6;
    const i0 = idx(sc);
    if (path.bridgeMask[i0]) return false;
    const half = len / 2, steps = Math.ceil(half / ds);
    let need = 0;
    for (let q = -steps - 2; q <= steps + 2; q++) {
      const i = ((i0 + q) % n + n) % n;
      if ((occ[side][i] && !(asked && occ[side][i] === 4)) || path.bridgeMask[i]) return false;
      need = Math.max(need, W[side][i]);
      if (free[side][i] < W[side][i] + STAND.gap + depth + 7) return false;
    }
    path.at(sc, a);
    const tx = a.tx, tz = a.tz, bx = sg * a.nx, bz = sg * a.nz;
    let dF = need + STAND.gap;
    // push back until every front sample clears the wall (inside of a bend)
    for (let it = 0; it < 6; it++) {
      let ok = true;
      for (let q = -2; q <= 2; q++) {
        const al = q * half / 2, x = a.x + al * tx + dF * bx, z = a.z + al * tz + dF * bz;
        path.project(x, z, sc + al, pr);
        const e = path.edge(pr.s), wl = sg > 0 ? e.wallL : e.wallR;
        if (sg * pr.d < wl + STAND.gap - 0.5) { ok = false; break; }
      }
      if (ok) break;
      dF += 2.5;
      if (it === 5) return false;
    }
    // the whole footprint must be clear of every other piece of track
    for (const al of [-half, 0, half]) for (const b of [dF, dF + depth * 0.5, dF + depth + 2]) {
      const x = a.x + al * tx + b * bx, z = a.z + al * tz + b * bz;
      path.project(x, z, undefined, pr);
      const e = path.edge(pr.s), wl = pr.d > 0 ? e.wallL : e.wallR;
      if (Math.abs(pr.d) < wl + 3) return false;
      if (scn.water && scn.water(x, z, Math.abs(pr.d) - wl) > 0.05) return false;
      if (rsv && !asked && rsv.hit(x, z, 4)) return false;
    }
    plan.stands.push({ s: path.wrap(sc), side, sg, dF, len, rows, roof, depth, x: a.x + dF * bx, y: a.y, z: a.z + dF * bz, tx, tz, bx, bz, h: a.h });
    mark(occ, side, sc - half - 4, sc + half + 4, 1);
    mark(fence, side, sc - half - 14, sc + half + 14, 1);
    return true;
  };
  // stands the place module asked for: beside the track (placed like the generic ones) and free-standing
  for (const q of scn.placeTrackStands || []) { const m = Math.max(1, Math.round(q.len / 32.5)); for (let k = 0; k < m; k++) tryStand(q.s + (k - (m - 1) / 2) * 32.5, q.side, Math.min(30, q.len), q.rows, q.roof, true); }
  for (const q of scn.placeStands || []) plan.stands.push(q);
  const SO = scn.stands === false ? { main: false, corners: false, straights: false } : (scn.stands || {});
  const maxStands = plan.stands.length + (SO.max !== undefined ? SO.max : quality === 'low' ? 26 : 44);
  const MOD = 30, PITCH = 32.5;
  // main grandstand opposite the pits, along the grid
  const mainSide = pitSide === 0 ? 1 : 0;
  const before = plan.stands.length;
  if (SO.main !== false) for (let q = -9; q <= 5; q++) tryStand(q * PITCH - 10, mainSide, MOD, 22, true);
  const mainCount = plan.stands.length - before;
  // corner stands on the outside of slow and medium corners, biggest corners first
  const corners = path.cornersGeo.map((c, ci) => ({ c, ci, score: c.angle * (c.drop + 12) })).sort((p, q) => q.score - p.score);
  for (const { c, ci } of corners) {
    if (SO.corners === false || plan.stands.length >= maxStands) break;
    if (c.vMin > 66 || c.angle < 0.45) continue;
    const side = c.sign > 0 ? 1 : 0;                 // outside: right of a left turn
    const span = Math.min(3, Math.max(1, Math.round(c.angle / 0.6)));
    const roof = hash01(ci, scn.seed) > 0.62, rows = 12 + Math.floor(hash01(ci, 77) * 3) * 2;
    let placed = 0;
    for (let q = -span; q <= span && placed < 4; q++) if (tryStand(c.sApex + q * PITCH * 0.92, side, MOD, rows, roof)) placed++;
  }
  // a few along the longest straights if there is still budget
  let run = 0;
  for (let i = 0; i < n && SO.straights !== false && plan.stands.length < maxStands; i++) {
    run = Math.abs(path.ks[i]) < 1 / 900 ? run + ds : 0;
    if (run > 420 && hash01(i, scn.seed) > 0.985) { const side = hash01(i, 5) > 0.5 ? 0 : 1; if (tryStand(i * ds - 60, side, MOD, 12, false)) tryStand(i * ds - 60 - PITCH, side, MOD, 12, false); }
  }
  plan.mainStands = mainCount;

  // fences: both sides of the grid, and wherever people stand
  mark(fence, mainSide, -330, 240, 1);
  scn.fenceZones = (st, sg) => path.walls || fence[sg > 0 ? 0 : 1][st.i] === 1;

  // ---- overhead sponsor banners on straights (not near the start gantry)
  let s0 = -1;
  const stretches = [];
  for (let c = 0; c <= n; c++) {
    const i = c % n, str = c < n && Math.abs(path.ks[i]) < 1 / 700 && !path.bridgeMask[i];
    if (str && s0 < 0) s0 = c; else if (!str && s0 >= 0) { if ((c - s0) * ds > 260) stretches.push([s0 * ds, c * ds]); s0 = -1; }
  }
  stretches.sort((p, q) => (q[1] - q[0]) - (p[1] - p[0]));
  for (const [p, q] of stretches.slice(0, quality === 'low' ? 2 : 4)) {
    const s = path.wrap(p + (q - p) * 0.45), i = idx(s);
    if (path.wrap(s + 200) < 420) continue;                         // too close to the start line
    if (pit.zoneLen > 0 && pit.inZone(s)) continue;
    if (W[0][i] + W[1][i] > 46 || (scn.inTunnel && scn.inTunnel(s, 40))) continue;
    plan.banners.push({ s });
  }
  scn.plan = plan;
  return plan;
}
