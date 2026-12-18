// Blind limestone arcades under the hillside blocks. The outer face of each
// arch is the original edge of the foundation, all reveals step inwards.
// Bake into the foundation's existing vertex-coloured batch, including the
// shadow under the coping, without varying the neighbourhood's seed.
import { addQuad, mulberry } from './batch.js';

const stone = [0.383, 0.334, 0.267], trim = [0.575, 0.513, 0.416];
const umber = [0.113, 0.099, 0.085], iron = [0.037, 0.042, 0.047];
const shade = (c, k) => [c[0] * k, c[1] * k, c[2] * k];

export function retainingArcade(buf, terrain, { x, z, y, hx, hz, rot, drop, low }) {
  const cs = Math.cos(rot), sn = Math.sin(rot), g = {};
  const rng = mulberry(Math.round(x * 87 - z * 39));
  let arches = 0;
  for (const [nx, nz, depth, half] of [[cs, -sn, hx, hz], [-cs, sn, hx, hz], [sn, cs, hz, hx], [-sn, -cs, hz, hx]]) {
    // Local u runs along the wall, v descends from ground-floor level.
    const P = (u, v, inset = 0) =>
      [x + nx * (depth - inset) + nz * u, y - v, z + nz * (depth - inset) - nx * u];
    const out = [nx, 0, nz];
    const quad = (a, b, c, d, tone, n = out) => addQuad(buf, a, b, c, d, n, undefined, tone);
    const slab = (l, r, t, b, d, col) => quad(P(l, t, d), P(r, t, d), P(r, b, d), P(l, b, d), col);
    const bays = Math.max(1, Math.round(2 * half / 6.15)), pitch = 2 * half / bays;
    const radius = pitch * 0.325, outer = radius + 0.41, spring = outer + 0.97;
    const back = 0.68, n = low ? 7 : 11;
    const relief = [];
    for (let i = 0; i <= 2 * bays; i++) {
      const p = P(i * pitch / 2 - half, 0);
      relief.push(y - terrain.sample(p[0], p[2], g).y);
    }
    if (Math.max(...relief) < 1.6) {
      slab(-half, half, 0, drop, 0, stone);
      continue;
    }
    slab(-half, half, 0, 0.58, 0, shade(umber, 1.3));
    slab(-half, half, 0.58, 0.8, 0, trim);
    for (let j = 0; j < bays; j++) {
      const l = j * pitch - half, r = l + pitch, mid = (l + r) * 0.5;
      const expose = Math.max(relief[2 * j], relief[2 * j + 1], relief[2 * j + 2]);
      if (expose < 2.6) {
        slab(l, r, 0.8, drop, 0, shade(stone, 0.83));
        continue;
      }
      arches++;
      // The blind niche is deeper than the arch ring. Its backing falls
      // into shadow at the crown; the lower courses catch reflected light.
      slab(mid - radius, mid + radius, 0.97, spring, back, shade(umber, 0.48));
      slab(mid - radius, mid + radius, spring, drop, back, shade(umber, 1.13));
      const courses = Math.min(10, Math.ceil((Math.min(drop, expose + 0.2) - spring) / 0.77));
      for (let i = 0; i < courses; i++) {
        const v = spring + i * 0.77;
        slab(mid - radius, mid + radius, v, Math.min(drop, v + 0.7), back - 0.055, shade(stone, 0.40 + rng() * 0.19));
      }
      // Fanlight bars are inset behind the stone and meet the intrados.
      for (const k of (low ? [-1, 0, 1] : [-2, -1, 0, 1, 2])) {
        const u = k * radius * (low ? 0.45 : 0.30);
        slab(mid + u - 0.051, mid + u + 0.051, spring - Math.sqrt(radius * radius - u * u), spring, back - 0.14, iron);
      }
      slab(mid - radius, mid + radius, spring - 0.09, spring + 0.10, back - 0.22, shade(trim, 0.56));
      // Cut voussoirs, pale keystone, solid spandrels and a true soffit.
      const arc = (a, rad, d = 0) => P(mid + rad * Math.cos(a), spring - rad * Math.sin(a), d);
      for (let i = 0; i < n; i++) {
        const a = i * Math.PI / n, b = (i + 1) * Math.PI / n, m = (a + b) / 2;
        const cap = t => P(mid + outer * Math.cos(t), 0.8);
        const tone = i === (n - 1) / 2 ? 1.18 : 0.77 + rng() * 0.24;
        quad(cap(a), cap(b), arc(b, outer), arc(a, outer), shade(stone, 0.86 + rng() * 0.13));
        quad(arc(a, outer), arc(b, outer), arc(b, radius), arc(a, radius), shade(trim, tone));
        quad(arc(a, radius), arc(b, radius), arc(b, radius, back), arc(a, radius, back), umber,
          [-nz * Math.cos(m), -Math.sin(m), nx * Math.cos(m)]);
      }
      for (const side of [-1, 1]) {
        const u = mid + side * radius;
        quad(P(u, spring), P(u, drop), P(u, drop, back), P(u, spring, back), shade(stone, 0.5),
          [-side * nz, 0, side * nx]);
        const pier = (a, t, b, c) => slab(mid + side * a, mid + side * pitch / 2, t, b, 0, c);
        pier(outer, 0.8, spring, stone);
        pier(radius, spring, spring + 0.14, shade(trim, 1.09));
        pier(radius, spring + 0.14, spring + 0.36, shade(trim, 0.79));
        pier(radius, spring + 0.36, spring + 0.47, umber);
        pier(radius, spring + 0.47, drop, shade(stone, 0.84));
      }
    }
  }
  return arches;
}
