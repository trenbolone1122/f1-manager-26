// Shared helpers for the place modules written by f1_places_artist_b (zandvoort, monza, madring, baku, marina-bay, cota,
// mexico-city, interlagos, las-vegas, lusail, yas-marina, sepang). Not a place module itself.
// World frame: x = east, z = south, y = up, metres. heading h: forward = (sin h, cos h).

const s01 = t => { t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); };
export { s01 };

// Bit grid written by dev/f1_places_artist_b-pick.py (mask): { x0, z0, cell, w, h, bits } with 6 bits per character
// from '0'. Returns (x, z) -> 0..1, smoothed between cell centres. Outside the grid: `outside` (default 0).
export function gridMask(m, outside = 0) {
  const { x0, z0, cell, w, h, bits } = m, a = new Uint8Array(w * h);
  for (let k = 0; k < w * h; k++) a[k] = ((bits.charCodeAt((k / 6) | 0) - 48) >> (k % 6)) & 1;
  const at = (i, j) => (i < 0 || j < 0 || i >= w || j >= h) ? outside : a[j * w + i];
  const f = (x, z) => {
    const u = (x - x0) / cell - 0.5, v = (z - z0) / cell - 0.5, i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j;
    return (at(i, j) * (1 - fu) + at(i + 1, j) * fu) * (1 - fv) + (at(i, j + 1) * (1 - fu) + at(i + 1, j + 1) * fu) * fv;
  };
  f.cell = (x, z) => at(Math.floor((x - x0) / cell), Math.floor((z - z0) / cell));
  return f;
}

export function inPoly(pts, x, z) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const zi = pts[i][1], zj = pts[j][1];
    if ((zi > z) !== (zj > z) && x < (pts[j][0] - pts[i][0]) * (z - zi) / (zj - zi) + pts[i][0]) inside = !inside;
  }
  return inside;
}

// distance from (x, z) to a polyline [[x, z], ...]
export function distToLine(pts, x, z) {
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const ax = pts[i][0], az = pts[i][1], bx = pts[i + 1][0] - ax, bz = pts[i + 1][1] - az, l2 = bx * bx + bz * bz || 1;
    let t = ((x - ax) * bx + (z - az) * bz) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t;
    const d = Math.hypot(x - ax - bx * t, z - az - bz * t); if (d < best) best = d;
  }
  return best;
}

// points along a polyline every `step` metres: [{ x, z, h, s }]
export function walk(pts, step) {
  const out = []; let acc = 0, next = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const ax = pts[i][0], az = pts[i][1], dx = pts[i + 1][0] - ax, dz = pts[i + 1][1] - az, L = Math.hypot(dx, dz); if (L < 1e-6) continue;
    const h = Math.atan2(dx, dz);
    while (next <= acc + L) { const t = (next - acc) / L; out.push({ x: ax + dx * t, z: az + dz * t, h, s: next }); next += step; }
    acc += L;
  }
  return out;
}

// corners of a rectangle: w across the heading, d along it
export function rect(x, z, w, d, rot) {
  const sn = Math.sin(rot), cs = Math.cos(rot);
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [x + a * w / 2 * cs + b * d / 2 * sn, z - a * w / 2 * sn + b * d / 2 * cs]);
}

// true when the rectangle (and the middle of its edges) keeps `margin` metres outside every wall
export function rectClear(ctx, x, z, w, d, rot, margin = 2) {
  if (!ctx.clearOfTrack(x, z, 0, margin)) return false;
  const c = rect(x, z, w, d, rot);
  for (let i = 0; i < 4; i++) {
    const a = c[i], b = c[(i + 1) % 4], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 12));
    for (let k = 0; k < n; k++) if (!ctx.clearOfTrack(a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n, 0, margin)) return false;
  }
  return true;
}

// The real building fabric of a place. rows: [x, z, across, along, heading, height, name] from OpenStreetMap footprints
// (dev/f1_places_artist_b-pick.py). Everything that would touch the walls is left out. opts:
//   style(row, area) -> 'glass' | 'stucco' | 'hotel' | 'stone' | 'box' (plain painted volume) | null (skip)
//   color(row, style, rnd) -> colour;  roof(row, style) -> 'flat' | 'hip' | 'gable';  lit(row) -> 0..1 or true
//   keep: share of the rows built on low / med / high (largest and tallest first), default [0.3, 0.6, 1]
//   skip: Set or array of names that the module builds by hand
// Returns the list built: [{ r (the row), x, z, w, d, rot, y, top, style }].
export function fabric(ctx, rows, opts = {}) {
  const { kit, quality } = ctx, keep = opts.keep || [0.3, 0.6, 1], share = quality === 'low' ? keep[0] : quality === 'med' ? keep[1] : keep[2];
  const skip = new Set(opts.skip || []);
  const list = rows.filter(r => !skip.has(r[6])).map((r, i) => ({ r, i, w: r[2] * r[3] * (1 + r[5] / 25) }));
  list.sort((a, b) => b.w - a.w);
  const n = Math.round(list.length * share), built = [];
  for (let k = 0; k < n; k++) {
    const r = list[k].r, [x, z, ac, al, hd, hgt] = r, area = ac * al;
    const style = opts.style ? opts.style(r, area) : (hgt > 40 ? 'glass' : 'hotel');
    if (!style) continue;
    // Skip OSM building/building:part duplicates enclosed inside or coplanar with an already-built taller/larger block
    let shadowed = false;
    for (let bi = 0; bi < built.length; bi++) {
      const p = built[bi];
      if (Math.hypot(x - p.x, z - p.z) > 3.5) continue;
      if (hgt > p.r[5] + 2.0) continue;
      if (Math.abs(Math.sin(2 * (hd - p.rot))) > 0.14) continue;
      const swap = Math.abs(Math.sin(hd - p.rot)) > 0.7;
      const pw = swap ? p.d : p.w, pd = swap ? p.w : p.d;
      if (ac <= pw + 2.0 && al <= pd + 2.0) { shadowed = true; break; }
    }
    if (shadowed) continue;
    if (!rectClear(ctx, x, z, ac + 2, al + 2, hd, opts.margin === undefined ? 2.5 : opts.margin)) continue;
    const rnd = ctx.rng(), color = opts.color ? opts.color(r, style, rnd) : undefined, lit = opts.lit ? opts.lit(r) : 0;
    if (style === 'box') {
      const b = kit.box({ x, z, w: ac, d: al, h: hgt, rot: hd, color: color || '#bdbab2', topColor: opts.top ? opts.top(r) : '#8f8f8c', lit });
      built.push({ r, x, z, w: ac, d: al, rot: hd, y: b.y, top: b.top, style });
      if (opts.roof && opts.roof(r, style) !== 'flat') kit.roof({ x, y: b.top, z, w: ac, d: al, rot: hd, kind: opts.roof(r, style), color: opts.roofColor ? opts.roofColor(r, rnd) : '#a85b3c', lit });
    } else {
      const b = kit.building({ x, z, w: ac, d: al, h: hgt, rot: hd, style, color, lit, roof: opts.roof ? opts.roof(r, style) : 'flat', roofColor: opts.roofColor ? opts.roofColor(r, rnd) : undefined });
      built.push({ r, x, z, w: b.w, d: b.d, rot: hd, y: b.y, top: b.top, style });
    }
  }
  return built;
}

// A strip of surface that follows a ground polyline, raised and tilted: old bankings, flyovers, monorail beams, elevated roads.
// line: [[x, z], ...]; width; y(i, p) -> height of the inner edge above datum; bank = extra height of the outer edge
// (outer = left of travel when side > 0). Adds the deck, a parapet on each edge and columns every `pier` metres.
export function elevated(ctx, line, o) {
  const { kit } = ctx, step = o.step || 12, P = walk(line, step), A = [], B = [], W = o.width || 9, side = o.side || 1;
  const col = o.color || '#b8b4aa', under = o.under || '#6f6c66';
  for (let i = 0; i < P.length; i++) {
    const p = P[i], nx = Math.cos(p.h) * side, nz = -Math.sin(p.h) * side;       // towards the outer (raised) edge
    const g = o.datum !== undefined ? o.datum : ctx.groundY(p.x, p.z), y0 = g + (typeof o.y === 'function' ? o.y(p.s, p) : o.y || 0), bank = typeof o.bank === 'function' ? o.bank(p.s, p) : o.bank || 0;
    A.push([p.x - nx * W / 2, y0, p.z - nz * W / 2]); B.push([p.x + nx * W / 2, y0 + bank, p.z + nz * W / 2]);
  }
  if (A.length < 2) return { A, B, P };
  kit.ribbon({ a: A, b: B, color: col, under, lit: o.lit, overTrack: true });
  const para = o.parapet === undefined ? 0.9 : o.parapet;
  if (para > 0) {
    kit.ribbon({ a: A, b: A.map(p => [p[0], p[1] + para, p[2]]), color: o.railColor || col, under: o.railColor || col, lit: o.lit, overTrack: true });
    kit.ribbon({ a: B, b: B.map(p => [p[0], p[1] + para, p[2]]), color: o.railColor || col, under: o.railColor || col, lit: o.lit, overTrack: true });
  }
  if (o.skirt) {      // solid wall under the outer and inner edge down to the ground (earth or concrete bank)
    kit.ribbon({ a: B, b: B.map(p => [p[0], ctx.groundY(p[0], p[2]) - 1, p[2]]), color: o.skirt, under: o.skirt, lit: o.lit });
    kit.ribbon({ a: A, b: A.map(p => [p[0], ctx.groundY(p[0], p[2]) - 1, p[2]]), color: o.skirt, under: o.skirt, lit: o.lit });
  }
  if (o.pier) {
    // piers: a row of columns (pierCols) or one wall (pierWidth) across the deck, square to it. Every piece is tested
    // against the walls on its own, so nothing ever stands in the road: a column that would is left out, a wall is cut back
    const every = Math.max(1, Math.round(o.pier / step)), T = o.pierThick || 1.4, gapOK = o.pierGap === undefined ? 1.5 : o.pierGap;
    const free = (x, z) => kit.trackGap(x, z) > gapOK;
    for (let i = 0; i < P.length; i += every) {
      const a = A[i], b = B[i], mx = (a[0] + b[0]) / 2, mz = (a[2] + b[2]) / 2, top = Math.min(a[1], b[1]) - 0.2, h = P[i].h, ax = Math.cos(h), az = -Math.sin(h), fx = Math.sin(h), fz = Math.cos(h);
      if (top - ctx.groundY(mx, mz) < 1.2) continue;
      const piece = (t0, t1, y0, y1, th) => { const t = (t0 + t1) / 2; kit.box({ x: mx + ax * t, z: mz + az * t, y: y0, w: t1 - t0, d: th, h: y1 - y0, rot: h, color: o.pierColor || under, lit: o.lit, reserve: false, overTrack: true, bottom: y0 > ctx.groundY(mx, mz) + 2 }); };
      const clear = (t, half) => [-1, 0, 1].every(k => [-1, 1].every(q => free(mx + ax * (t + k * half) + fx * q * T / 2, mz + az * (t + k * half) + fz * q * T / 2)));
      if (o.pierCols) {
        const n = o.pierCols, span = (o.pierWidth || W * 0.8), head = o.pierHead === undefined ? 1.1 : o.pierHead; let run = null;
        const flush = () => { if (run && run[1] > run[0] && head > 0) piece(run[0] - T * 0.9, run[1] + T * 0.9, top - head, top, T * 1.25); run = null; };
        for (let k = 0; k < n; k++) {
          const t = n === 1 ? 0 : -span / 2 + span * k / (n - 1), g = ctx.groundY(mx + ax * t, mz + az * t);
          if (!clear(t, T / 2)) { flush(); continue; }
          piece(t - T / 2, t + T / 2, g - 1, top - (head > 0 ? head : 0), T);
          if (run) run[1] = t; else run = [t, t];
        }
        flush();
      } else {
        const wide = o.pierWidth || T, cells = Math.max(1, Math.round(wide)), cw = wide / cells; let k0 = -1;
        for (let k = 0; k <= cells; k++) {                      // keep the stretches of the wall that are clear
          const ok = k < cells && clear(-wide / 2 + (k + 0.5) * cw, cw / 2);
          if (ok && k0 < 0) k0 = k;
          if (!ok && k0 >= 0) { const t0 = -wide / 2 + k0 * cw, t1 = -wide / 2 + k * cw; if (t1 - t0 >= Math.min(2, wide) - 1e-6) piece(t0, t1, ctx.groundY(mx + ax * (t0 + t1) / 2, mz + az * (t0 + t1) / 2) - 1, top, T); k0 = -1; }
        }
      }
    }
  }
  return { A, B, P };
}

// rows of parked cars' worth of colour is too much detail; a car park is a dark decal with white bay lines left out.
export function lot(ctx, pts, color = '#55565a') { ctx.kit.decal({ points: pts, color, lift: 0.05 }); }

// ring of points (for lathe-like shapes built from ribbons): n points of radius r at height y around (x, z)
export function ring(x, y, z, r, n, a0 = 0) { const out = []; for (let i = 0; i <= n; i++) { const a = a0 + i / n * Math.PI * 2; out.push([x + Math.cos(a) * r, y, z + Math.sin(a) * r]); } return out; }

// stack of rings joined by ribbons: profile = [[radius, height above y0], ...] from the bottom up. For towers, domes, cooling
// shapes, minarets, spires. opts: color | colors[], sides, mat, lit
export function lathe(ctx, x, z, profile, o = {}) {
  const { kit } = ctx, n = o.sides || kit.q(10, 14, 20), y0 = o.y !== undefined ? o.y : ctx.groundY(x, z) - 1.5;
  let prev = null;
  profile.forEach(([r, h], i) => {
    const cur = ring(x, y0 + h, z, Math.max(0.01, r), n, o.a0 || 0);
    const c = o.colors ? o.colors[(i - 1) % o.colors.length] : o.color || "#cfcbc0";
    if (prev) kit.ribbon({ a: prev, b: cur, color: c, under: o.under || c, mat: o.mat, lit: o.lit, near: o.near });
    prev = cur;
  });
  return { y: y0, top: y0 + profile[profile.length - 1][1] };
}

// nearest point of the centreline to (x, z): { s, d (m, + = left), side: 'L' | 'R', h }
export function nearest(path, x, z) {
  let best = Infinity, bi = 0;
  for (let i = 0; i < path.n; i++) { const dx = x - path.px[i], dz = z - path.pz[i], q = dx * dx + dz * dz; if (q < best) { best = q; bi = i; } }
  const h = path.hh[bi], d = (x - path.px[bi]) * Math.cos(h) - (z - path.pz[bi]) * Math.sin(h);
  return { s: bi * path.ds, d, side: d >= 0 ? 'L' : 'R', h };
}

// real grandstands given by the centre of their footprint: [x, z, length, rows, roofed]. Each becomes a stand beside the
// track at the nearest track distance, on the side it really stands on (the planner sets it back from the wall).
export function standsAt(ctx, list) {
  for (const [x, z, len, rows, roof] of list) { const q = nearest(ctx.path, x, z); ctx.kit.trackStand({ s: q.s, side: q.side, len, rows: rows || 14, roof: !!roof }); }
}

// the face of a built block (from fabric) that looks most towards (tx, tz): { x, z, rot, len } of the middle of that wall
export function faceTowards(b, tx, tz) {
  const fx = Math.sin(b.rot), fz = Math.cos(b.rot), lx = Math.cos(b.rot), lz = -Math.sin(b.rot), dx = tx - b.x, dz = tz - b.z;
  const f = dx * fx + dz * fz, l = dx * lx + dz * lz;
  if (Math.abs(f) * b.w >= Math.abs(l) * b.d) { const s = f >= 0 ? 1 : -1; return { x: b.x + fx * s * (b.d / 2 + 0.35), z: b.z + fz * s * (b.d / 2 + 0.35), rot: b.rot + (s > 0 ? 0 : Math.PI), len: b.w }; }
  const s = l >= 0 ? 1 : -1; return { x: b.x + lx * s * (b.w / 2 + 0.35), z: b.z + lz * s * (b.w / 2 + 0.35), rot: b.rot + s * Math.PI / 2, len: b.d };
}

// name in lights near the top of the tallest built block whose OSM name contains `match`, on the face towards the track
// (or towards `to`: [x, z]). opts: color, h (letter panel height), glow (default at night), drop (metres below the roof), crown: colour of a lit band round the roof edge
export function nameOn(ctx, built, match, text, o = {}) {
  let best = null;
  for (const b of built) if (b.r[6] && b.r[6].includes(match) && (!best || (b.top - b.y) * b.w * b.d > (best.top - best.y) * best.w * best.d)) best = b;
  if (!best) return null;
  let to = o.to;
  if (!to) { const q = nearest(ctx.path, best.x, best.z); to = [ctx.path.px[Math.round(q.s / ctx.path.ds) % ctx.path.n], ctx.path.pz[Math.round(q.s / ctx.path.ds) % ctx.path.n]]; }
  const f = faceTowards(best, to[0], to[1]), h = o.h || Math.max(4, Math.min(13, (best.top - best.y) * 0.09)), w = Math.min(f.len * 0.9, h * Math.max(3, text.length * 0.62));
  if (text) ctx.kit.label({ text, x: f.x, z: f.z, y: best.top - (o.drop === undefined ? 2 : o.drop) - h, rot: f.rot, w, h, color: o.color || '#ffffff', bg: o.bg === undefined ? null : o.bg, glow: o.glow === undefined ? ctx.isNight : o.glow });
  if (o.crown && ctx.isNight) {
    const c = rect(best.x, best.z, best.w + 0.5, best.d + 0.5, best.rot), y = best.top + 0.3;
    for (let i = 0; i < 4; i++) ctx.kit.lightStrip({ from: [c[i][0], y, c[i][1]], to: [c[(i + 1) % 4][0], y, c[(i + 1) % 4][1]], thick: o.crownThick || 1.1, color: o.crown });
  }
  return best;
}

// closed polygon round a centre line: the line widened to `width` metres (rivers, canals, quays)
export function stripPoly(line, width, step = 30) {
  const P = walk(line, step), L = [], R = [];
  for (const p of P) { const nx = Math.cos(p.h) * width / 2, nz = -Math.sin(p.h) * width / 2; L.push([p.x + nx, p.z + nz]); R.unshift([p.x - nx, p.z - nz]); }
  return L.concat(R);
}

// largest radius up to `max` that keeps a round object at (x, z) clear of the walls by `margin`; 0 when even `min` does not fit
export function fitRadius(ctx, x, z, max, min = 6, margin = 3) {
  for (let r = max; r >= min; r -= 2) if (ctx.clearOfTrack(x, z, r, margin)) return r;
  return 0;
}

// overrides the height of rows by (part of) their name: { 'Tower 1': 181, ... }. Returns new rows.
export function heights(rows, map) {
  const keys = Object.keys(map);
  return rows.map(r => { const k = r[6] && keys.find(q => r[6].includes(q)); return k ? [r[0], r[1], r[2], r[3], r[4], map[k], r[6]] : r; });
}

// keeps the generic town out of the infield: reserves the polygon of the centre line (place stands and landmarks are not affected)
export function reserveInfield(ctx, every = 6) {
  const p = ctx.path, pts = [];
  for (let i = 0; i < p.n; i += every) pts.push([p.px[i], p.pz[i]]);
  ctx.kit.reserve({ points: pts });
}

// smooth 0..1 patches (cheap, deterministic) for mixing ground cover
export const patches = (x, z, sc = 60) => 0.5 + 0.25 * Math.sin(x / (0.62 * sc) + z / (0.88 * sc)) + 0.25 * Math.sin(x / (0.32 * sc) - z / (0.38 * sc) + 1.7);

// ground cover for dry country: grass with bare sandy patches. o.sand = share of bare ground, o.tint = colour multiplier,
// o.paved(x, z) -> 0..1 optional paved areas (car parks, fairground aprons), o.pave = paving colour multiplier
export function dryGround(o = {}) {
  const sand = o.sand === undefined ? 0.4 : o.sand, t = o.tint || [1.1, 1.0, 0.78], pv = o.pave || [1.5, 1.48, 1.42], out = { w: [0, 1, 0], t: [1, 1, 1] };
  return (x, z, d) => {
    const p = o.paved ? o.paved(x, z, d) : 0, s = Math.max(0, Math.min(1, sand + (patches(x, z, o.scale || 70) - 0.5) * 0.9)) * (1 - p);
    out.w[0] = p; out.w[1] = (1 - p) * (1 - s) + 0; out.w[2] = s;
    for (let q = 0; q < 3; q++) out.t[q] = p * pv[q] + (1 - p) * t[q];
    return out;
  };
}

// 0..1 closeness to any of a list of rectangles [x, z, w, d] (rotation ignored, padded): for paving around big halls
export function nearRects(list, pad = 45, fade = 30) {
  return (x, z) => { let m = 0; for (const r of list) { const e = Math.max(Math.abs(x - r[0]) - r[2], Math.abs(z - r[1]) - r[2]) - pad; if (e < fade) { const v = e <= 0 ? 1 : 1 - e / fade; if (v > m) m = v; if (m >= 1) break; } } return m; };
}

// Exact distance from (x, z) to the nearest track wall (negative inside the walls), from the path itself. The terrain's
// own figure is the minimum of the four corners of a 64 m cell wherever the ground mesh is coarse (most of the map on
// low), which reads as "at the wall" up to a cell away from it and silently dropped landmarks on phones.
const GAPS = new WeakMap();
export function trackGap(ctx) {
  const path = ctx.path; let g = GAPS.get(path); if (g) return g;
  const n = path.n, px = path.px, pz = path.pz, ds = path.ds, WL = path.lay.wall[0], WR = path.lay.wall[1];
  const tx = new Float32Array(n), tz = new Float32Array(n);
  for (let i = 0; i < n; i++) { const a = (i + n - 1) % n, b = (i + 1) % n, dx = px[b] - px[a], dz = pz[b] - pz[a], l = Math.hypot(dx, dz) || 1; tx[i] = dx / l; tz[i] = dz / l; }
  g = (x, z) => {
    let dmin = Infinity, pmin = Infinity;
    for (let j = 0; j < n; j++) {
      const ex = x - px[j], ez = z - pz[j], d2 = ex * ex + ez * ez; if (d2 < pmin) pmin = d2;
      if (d2 > 640000) continue;
      const al = ex * tx[j] + ez * tz[j], lat = ex * tz[j] - ez * tx[j], abl = Math.abs(lat);       // left normal = (tz, -tx)
      if (Math.abs(al) > ds * 0.8 + abl * 0.14) continue;
      const del = abl - (lat > 0 ? WL[j] : WR[j]); if (del < dmin) dmin = del;
    }
    return dmin < Infinity ? dmin : Math.sqrt(pmin) - 14;
  };
  GAPS.set(path, g); return g;
}
// make ctx.clearOfTrack exact (same meaning as the kit's: the centre keeps radius / 2 + margin, eight points on the ring keep the margin)
export function exactClear(ctx) {
  const gap = trackGap(ctx);
  ctx.clearOfTrack = (x, z, radius = 0, margin = 2) => {
    if (gap(x, z) < radius * 0.5 + margin) return false;
    if (radius > 0) for (let a = 0; a < 8; a++) if (gap(x + Math.cos(a * 0.7854) * radius, z + Math.sin(a * 0.7854) * radius) < margin) return false;
    return true;
  };
  return ctx;
}

// Dress the blank back wall of the pit building (the paddock side) where the lap passes close behind it: dark plinth,
// a glazed upper floor, roller doors and an optional venue name. Returns the s range it covers.
export function pitBack(ctx, o = {}) {
  const { kit, path, scn } = ctx, pit = path.pit; if (!pit || !(pit.zoneLen > 0) || !pit.boxS) return null;
  // the planner decides the pit building after the place is built, from the pit boxes alone; this is the same sum
  let pb = scn && scn.pitBuilding;
  if (!pb) { const ob0 = path.wrap(pit.boxS(0) - pit.entryS), ob1 = path.wrap(pit.boxS(Math.max(11, Math.min(12, (scn && scn.pitBoxes) | 0)) - 1) - pit.entryS); pb = { o0: Math.max(pit.ramp + 2, ob0 - 15), o1: Math.min(pit.zoneLen - pit.ramp - 2, ob1 + 15), depth: 15 }; }
  if (!(pb.o1 > pb.o0)) return null;
  const side = pit.sign > 0 ? 'L' : 'R', D = pb.depth + 0.3, step = 8.5, n = Math.max(2, Math.round((pb.o1 - pb.o0) / step)), P = [];
  for (let i = 0; i <= n; i++) P.push(ctx.behindWall(pit.entryS + pb.o0 + (pb.o1 - pb.o0) * i / n, side, D));
  const line = y => P.map(q => [q.x, q.y + y, q.z]), band = (y0, y1, color, extra) => kit.ribbon(Object.assign({ a: line(y0), b: line(y1), color, under: color, reserve: false }, extra || {}));
  band(-1, 1.0, o.plinth || '#4f5257');
  band(4.7, 7.6, o.glass || '#3a4e63', { mat: 'glass' });
  band(9.3, 10.2, o.fascia || '#e9e9e6');
  for (let i = 1; i + 1 < n; i += 2) {                       // a roller door to each pair of bays
    const a = P[i], b = P[i + 1], m = k => [a.x + (b.x - a.x) * k, 0, a.z + (b.z - a.z) * k], p0 = m(0.18), p1 = m(0.82), nx = (side === 'L' ? 1 : -1) * Math.cos(a.h), nz = (side === 'L' ? -1 : 1) * Math.sin(a.h);
    kit.quad({ points: [[p0[0] + nx * 0.06, a.y + 1.0, p0[2] + nz * 0.06], [p1[0] + nx * 0.06, a.y + 1.0, p1[2] + nz * 0.06], [p1[0] + nx * 0.06, a.y + 4.1, p1[2] + nz * 0.06], [p0[0] + nx * 0.06, a.y + 4.1, p0[2] + nz * 0.06]], normal: [nx, 0, nz], color: o.door || '#8d9299', twoSided: true, reserve: false });
  }
  if (o.name && ctx.quality !== 'low') {
    const q = P[Math.round(n * (o.at === undefined ? 0.5 : o.at))], h = q.h + (side === 'L' ? 1 : -1) * Math.PI / 2;
    kit.label({ text: o.name, x: q.x + Math.sin(h) * 0.15, z: q.z + Math.cos(h) * 0.15, y: q.y + 7.75, rot: h, w: o.w || 26, h: o.h || 1.5, color: o.color || '#ffffff', bg: o.bg || '#e8641b' });
  }
  return { s0: path.wrap(pit.entryS + pb.o0), s1: path.wrap(pit.entryS + pb.o1), side };
}
