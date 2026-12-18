// Permanent course: continue the catch mesh past the stands along the outside
// of fast bends. Mark the existing plan, not a second copy of the wall: the
// braking boards, retaining skirts and TV sight lines all need the same fence.
import { hash01, PIT } from '../trackpath.js';
import { addBox, addQuad } from './batch.js';

export function extendCatchFences(path, scn) {
  const plan = scn.plan;
  if (path.walls || !plan?.fence || !path.freeRaw) return;
  const { n, ds } = path;
  for (const c of path.cornersGeo) {
    if (c.angle < 0.28 || (c.vEntry < 45 && c.angle < 0.68)) continue;
    const side = c.sign > 0 ? 1 : 0;
    const start = c.a - Math.ceil(34 / ds);
    const end = start + Math.ceil((34 + path.wrap(c.sB - c.sA) + Math.min(110, c.vEntry * 1.4)) / ds);
    // Only install contiguous banks. Do not add isolated posts to narrow
    // medians, reserved landmarks, bridges or garage openings.
    let count = 0;
    for (let q = start; q <= end + 1; q++) {
      const i = (q + n) % n;
      if (q <= end && plan.occ[side][i] <= 1 && !path.bridgeMask[i]
        && path.freeRaw[side][i] - path.lay.wall[side][i] > 2.15) {
        count++;
        continue;
      }
      if (count * ds >= 40) {
        for (let j = q - count; j < q; j++) plan.fence[side][(j + n) % n] = 1;
      }
      count = 0;
    }
  }
}

const IRON = [0.055, 0.064, 0.080], ZINC = [0.275, 0.31, 0.34], EDGE = [0.57, 0.60, 0.62];
const ORANGE = [0.88, 0.12, 0.014], WHITE = [0.80, 0.80, 0.74];

// Feed a new panel at every change of wall direction. Split wide bays of the
// low tier to keep the cloth print at the same physical size on all devices.
function panels(batch, atlas, name, ax, ay, az, bx, by, bz, sg, pit) {
  const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz);
  if (len < 2.55) return;
  const pieces = Math.max(1, Math.round(len / (pit ? 3.75 : 4.4)));
  const nx = -sg * dz / len, nz = sg * dx / len;
  const y0 = pit ? 0.14 : 1.15;
  const h = Math.min(pit ? 0.79 : 1.04, len / (pieces * atlas.aspect));
  const off = pit ? PIT.wallHalf + 0.026 : 0.142;
  const p = (t, y, d = off) => [ax + dx * t + d * nx, ay + (by - ay) * t + y, az + dz * t + d * nz];
  const sb = batch.get('sign', bx, bz), pb = batch.get('prop', bx, bz);
  const n = [nx, 0, nz], u = atlas.uv(name);
  const uv = sg > 0 ? u : [u[2], u[1], u[0], u[3]];
  for (let i = 0; i < pieces; i++) {
    const f = i / pieces + 0.023 / len, g = (i + 1) / pieces - 0.023 / len;
    addQuad(sb, p(f, y0), p(g, y0), p(g, y0 + h), p(f, y0 + h), n, uv);
  }
  // Folded top seam and shadowed lower return. These join back into the
  // clamped wire or concrete instead of a billboard hovering in front of it.
  const back = pit ? 0.21 : 0.035;
  addQuad(pb, p(0, y0 + h), p(1, y0 + h), p(1, y0 + h + 0.012, back),
    p(0, y0 + h + 0.012, back), [0, 1, 0], undefined, EDGE);
  addQuad(pb, p(0, y0 - 0.035, back), p(1, y0 - 0.035, back), p(1, y0), p(0, y0),
    [nx * 0.6, -0.8, nz * 0.6], undefined, IRON);
}

// A paired high-visibility sleeve marks a service bay. At selected bays a
// camera looks up the approach from a steel stub mast behind the catch net.
function serviceBay(buf, x, y, z, h, sg, height, camera, low) {
  const sn = Math.sin(h), cs = Math.cos(h);
  const box = (d, dy, s, w, ht, l, color, yaw = 0) => {
    addBox(buf, x + sg * d * cs + s * sn, y + dy, z - sg * d * sn + s * cs,
      w / 2, ht / 2, l / 2, h + yaw, { color });
  };
  for (const s of [-0.93, 0.93]) {
    box(-0.11, 1.78, s, 0.14, 1.48, 0.19, ORANGE);
    for (const dy of [1.26, 2.30]) box(-0.118, dy, s, 0.16, 0.115, 0.215, WHITE);
  }
  if (!camera) return;
  const top = height + 0.76;
  box(0.15, top / 2, 0, 0.118, top, 0.118, ZINC);
  box(0.16, 1.63, 0, 0.27, 0.68, 0.44, IRON);
  box(0.16, 2.0, 0, 0.30, 0.065, 0.50, EDGE);
  box(-0.07, top - 0.20, 0, 0.65, 0.105, 0.155, ZINC);
  box(-0.29, top - 0.055, 0, 0.15, 0.21, 0.15, IRON);
  const yaw = sg * 0.38;
  const body = (ds, dy, w, ht, l, col) => box(-0.29 + ds * Math.sin(0.38),
    top + dy, ds * Math.cos(0.38), w, ht, l, col, yaw);
  body(0, 0.18, 0.335, 0.265, 0.64, WHITE);
  body(-0.055, 0.335, 0.385, 0.052, 0.83, EDGE);
  body(-0.343, 0.18, 0.298, 0.23, 0.068, IRON);
  if (low) return;
  body(-0.412, 0.18, 0.168, 0.168, 0.102, ZINC);
  body(-0.47, 0.18, 0.142, 0.142, 0.028, [0.01, 0.018, 0.028]);
  for (let j = 0; j < 4; j++) body(0.082 + j * 0.055, 0.18, 0.34, 0.088, 0.026, IRON);
  for (const dy of [1.18, 2.34, height - 0.18]) box(0.07, dy, 0, 0.33, 0.075, 0.22, EDGE);
}

// Runs already follow the actual stepped wall offsets, including the seam at
// lap zero. Draw once into existing static buckets, independent of LOD swaps.
export function dressBarrierRuns(path, scn, batch, runs, { atlas, low }) {
  if (!atlas?.seq?.length || !atlas.aspect || !batch.specs?.prop || !batch.specs.sign) return;
  const seed = scn.seed || 0, L = path.length;
  const busy = [new Uint8Array(path.n), new Uint8Array(path.n)];
  for (const c of path.cornersGeo) {
    if (c.drop < 20) continue;
    for (const d of [50, 100, 150]) {
      const i = Math.round(path.wrap(c.sA - d) / path.ds);
      for (let j = -2; j <= 2; j++) busy[c.sign > 0 ? 1 : 0][(i + j + path.n) % path.n] = 1;
    }
  }
  for (const { piece, sg, pts } of runs) {
    const pit = piece === 'pit_wall_2m', wall = piece === 'debris_fence_wall_3m';
    if (!pit && !wall && piece !== 'debris_fence_ground_3m') continue;
    const side = sg > 0 ? 0 : 1;
    // A partner holds a whole section, with stretches of bare steel between
    // campaigns. Opposite sides are staggered, never a mirrored corridor.
    const pitch = pit ? 76 : 156, offset = pit ? 16 : (side * 79 + seed % 47);
    let lastBay = null;
    for (let i = 4; i < pts.length; i += 4) {
      const s = pts[i + 3], idx = Math.round(s / path.ds) % path.n;
      const a = pts[i - 1], yOff = wall ? 1.08 : 0;
      const segS = path.wrap(a + path.wrap(s - a) / 2);
      if (!pit && (path.bridgeMask[idx] || busy[side][idx] || scn.plan?.occ[side][idx] >= 2
        || scn.inTunnel?.(s, 8))) continue;
      const pos = (segS > L - 330 ? segS - L : segS) + offset;
      const section = Math.floor(pos / pitch), phase = pos - section * pitch;
      const pick = hash01(section, seed ^ (pit ? 43 : side * 101));
      const onGrid = segS < 210 || segS > L - 285;
      const end = pit ? 62 : (onGrid ? 78 : 32) + 24 * hash01(section + side, seed + 7);
      const ax = pts[i - 4], ay = pts[i - 3] - yOff, az = pts[i - 2];
      const bx = pts[i], by = pts[i + 1] - yOff, bz = pts[i + 2];
      if (phase < end) {
        const name = atlas.seq[Math.floor(pick * atlas.seq.length)];
        panels(batch, atlas, name, ax, ay, az, bx, by, bz, sg, pit);
      } else if (!pit && phase > 111 && phase < 121 && lastBay !== section
        && Math.hypot(bx - ax, bz - az) > 2.4 && Math.abs(path.kk[idx]) < 0.02) {
        const x = (ax + bx) / 2, z = (az + bz) / 2;
        const room = path.freeRaw[side][idx] - path.lay.wall[side][idx];
        if (room < (wall ? 1.9 : 2.45) || scn.reserve?.hit(x, z, 1.5)) continue;
        serviceBay(batch.get('prop', x, z), x, (ay + by) / 2, z,
          Math.atan2(bx - ax, bz - az), sg, wall ? 4.36 : 3.48, pick > 0.42, low);
        lastBay = section;
      }
    }
  }
}
