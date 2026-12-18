// Spectator architecture, in metres. a follows the frontage, b points into
// the building, y is height above its platform. All surfaces go into the
// track's static buffers. Nothing is generated or switched during a lap.
import { Color } from 'three';
import { addBox, addQuad, mulberry } from './batch.js';

// Roof section, painted steel, trim and local supporter colours. Keep the
// section legible against the sky even on the lowest geometry tier.
const VENUES = {
  'albert-park':    ['visor', 0x153d72, 0x29acb5, 0xf7b831],
  shanghai:         ['petal', 0x344958, 0xdb3038, 0xf4be30],
  suzuka:           ['visor', 0x22364a, 0xcd333f, 0xf7f1e6],
  miami:            ['petal', 0x13567a, 0x21c6ba, 0xfb608e],
  montreal:         ['fold',  0x394555, 0xc43337, 0xf1eee5],
  monaco:           ['visor', 0x434853, 0xbf3039, 0xfff7e0],
  barcelona:        ['vault', 0x263c56, 0xd63826, 0xf2ae23],
  'red-bull-ring':  ['fold',  0x254467, 0xd33b36, 0xf5eedc],
  silverstone:      ['fold',  0x2c3443, 0xc7313b, 0xe9edf0],
  spa:              ['vault', 0x354644, 0xaf372e, 0xeba826],
  hungaroring:      ['fold',  0x435361, 0xbe4246, 0x198356],
  zandvoort:        ['visor', 0x184572, 0xff6a0b, 0xec7336],
  monza:            ['visor', 0x244e70, 0xd91d2a, 0x098459],
  madring:          ['fold',  0x2d4660, 0xb7242c, 0xeabb2b],
  baku:             ['petal', 0x203957, 0x16a8c3, 0xd83744],
  sepang:           ['petal', 0x214c4c, 0x3b9882, 0xedd838],
  'marina-bay':     ['sail',  0x254165, 0xe03347, 0xf2ebdc],
  cota:             ['vault', 0x223856, 0xce2f2f, 0xeeeae9],
  'mexico-city':    ['visor', 0x193d42, 0x078855, 0xda303b],
  interlagos:       ['visor', 0x19486d, 0xf0be2d, 0x0a9359],
  'las-vegas':      ['fold',  0x282939, 0xb176ce, 0xf8b959],
  lusail:           ['sail',  0x542c45, 0xa9355d, 0xf5ead8],
  'yas-marina':     ['petal', 0x1e4451, 0x0fb6b7, 0xededde],
  sakhir:           ['sail',  0x57473e, 0xc52c37, 0xf1cea0],
  jeddah:           ['sail',  0x144859, 0x1aaaa7, 0x098c5b],
};

const rgb = hex => new Color(hex).toArray();
const shade = (c, t) => [c[0] * t, c[1] * t, c[2] * t];
const pale = rgb(0xebece6), steel = rgb(0xa8b2b7), dark = rgb(0x252e36);
const glass = rgb(0x4f758b), soffit = rgb(0x606a74);
const out = [0, -1, 0];

export function eventPalette(id) {
  const [section, paint, stripe, flash] = VENUES[id] || VENUES.suzuka;
  return { section, paint: rgb(paint), stripe: rgb(stripe), flash: rgb(flash) };
}

function architecture(F, solid) {
  const rot = Math.atan2(F.bx, F.bz);
  const panel = (p, q, r, s, n, c, buf = solid, uv) =>
    addQuad(buf, F.p(...p), F.p(...q), F.p(...r), F.p(...s), F.n(...n), uv, c);
  const face = (l, r, b, y, h, c, buf, uv) =>
    panel([l, b, y], [r, b, y], [r, b, y + h], [l, b, y + h], out, c, buf, uv);
  const box = (a, b, y, w, d, h, c, buf = solid) =>
    addBox(buf, ...F.p(a, b, y + h / 2), w / 2, h / 2, d / 2, rot, { color: c, faceColor: { 3: shade(c, 0.57) } });
  // A rectangular hollow section between joints. Use actual side normals
  // rather than view-facing strips on diagonals that cross the skyline.
  function strut(p, q, w, c) {
    const x = q[0] - p[0], z = q[1] - p[1], y = q[2] - p[2];
    const d = Math.hypot(x, z), l = Math.hypot(d, y);
    const u = d ? [z / d, -x / d, 0] : [1, 0, 0];
    const v = d ? [-x / d * y / l, -z / d * y / l, d / l] : [0, 1, 0];
    const pt = (a, i, j) => a.map((t, k) => t + (u[k] * i + v[k] * j) * w * 0.5);
    for (const s of [-1, 1]) {
      panel(pt(p, s, -1), pt(p, s, 1), pt(q, s, 1), pt(q, s, -1), shade(u, s), c);
      panel(pt(p, -1, s), pt(p, 1, s), pt(q, 1, s), pt(q, -1, s), shade(v, s), c);
    }
  }
  return { panel, face, box, strut };
}

// Standing groups are sunk behind the parapet. Use the venue's existing
// masked spectator strips and vary the span and the breaks along the rails.
function audience(A, crowd, rng, l, r, b, floor) {
  const n = Math.max(1, Math.round((r - l) / 6));
  for (let i = 0; i < n; i++) {
    const a0 = l + (r - l) * i / n + rng() * 0.95;
    const a1 = l + (r - l) * (i + 1) / n - rng() * 0.75;
    const v = Math.floor(rng() * 4) / 4, u = rng();
    A.face(a0, a1, b + rng() * 0.17, floor + 0.69, 1.18 + rng() * 0.15, pale, crowd,
      [u, v + 0.005, u + (a1 - a0) / 17.5, v + 0.245]);
  }
}

// Cloth with a sewn hoist, shallow catenary and a curled fly. Both faces
// have their own normals for spectators looking back down the straight.
function flag(A, a, b, y, h, w, colours, phase) {
  A.box(a, b, y, 0.082, 0.082, h + 0.08, steel);
  const pt = (u, v) => [a + w * u, b + w * 0.15 * Math.sin(u * 6.2 + phase) * u,
    y + h - w * (v * 0.56 + 0.13 * u + 0.044 * Math.sin(u * 7.1))];
  for (let i = 0; i < 6; i++) {
    const l = i / 6, r = (i + 1) / 6;
    const p = pt(l, 0), q = pt(r, 0), slope = (q[1] - p[1]) / (q[0] - p[0]);
    const c = colours[Math.floor(i * colours.length / 6)];
    for (const side of [-1, 1]) A.panel(p, q, pt(r, 1), pt(l, 1), [slope * side, -side, 0], c);
  }
}

// Each eave is a ruled surface between a shaped nose and the back beam.
// Split the return and soffit as well: the underside is the driver's view.
function eave(A, palette, section, l, r, b0, b1, y0, y1, rise, night, low, first, last) {
  const { paint, stripe } = palette;
  const cloth = section === 'sail', smooth = cloth || section === 'petal' || section === 'vault';
  const n = smooth ? (low ? 6 : 12) : section === 'fold' ? 4 : 2;
  const tint = night && cloth ? [0.99, 0.68, 0.32] : pale;
  const underside = cloth ? shade(tint, 0.78) : steel;
  const profile = t => {
    if (cloth) return Math.pow(Math.abs(t * 2 - 1), 2.4);
    if (section === 'petal') return 1 - Math.pow(2 * t - 1, 2);
    if (section === 'vault') return Math.sin(t * Math.PI);
    if (section === 'fold') return [0.14, 0, 1, 0.8, 0.14][Math.round(t * 4)];
    return 0.12;
  };
  const node = t => {
    const v = profile(t), x = l + (r - l) * t;
    return [[x, b0 - (section === 'petal' ? v * 1.15 : 0), y0 + v * rise],
      [x, b1, y1 + v * rise * (cloth ? 0.62 : 0.14)]];
  };
  const under = (p, h) => [p[0], p[1], p[2] - h];
  const thick = cloth ? 0.14 : 0.42;
  for (let i = 0; i < n; i++) {
    const [p, q] = node(i / n), [s, r] = node((i + 1) / n);
    const sx = (p[2] - s[2]) / (s[0] - p[0]), sz = (p[2] - q[2]) / (q[1] - p[1]);
    A.panel(p, s, r, q, [sx, sz, 1], tint);
    A.panel(under(p, thick), under(s, thick), under(r, thick), under(q, thick), [-sx, -sz, -1], underside);
    const edge = [(s[1] - p[1]) / (s[0] - p[0]), -1, 0];
    A.panel(under(p, thick), under(s, thick), s, p, edge, cloth ? tint : paint);
    A.panel(under(q, thick), under(r, thick), r, q, [0, 1, 0], steel);
    if (!cloth) A.panel(under(p, thick + 0.12), under(s, thick + 0.12), under(s, thick), under(p, thick), edge, stripe);
    if (i === 0 && first) A.panel(p, q, under(q, thick), under(p, thick), [-1, 0, 0], steel);
    if (i === n - 1 && last) A.panel(s, r, under(r, thick), under(s, thick), [1, 0, 0], steel);
    if (!low && i && i % (smooth ? 3 : 1) === 0) A.strut(under(p, thick), under(q, thick), 0.15, soffit);
  }
  // Angled steel knees bolt to the deck and pick up the projecting nose.
  // Stop short of the outermost end to avoid pairs of coplanar caps.
  for (const t of (last ? [0.02, 0.98] : [0.02])) {
    const [p, q] = node(t);
    A.strut([p[0], b0 + 1.15, y0 - 1.21], under(p, thick * 0.5), 0.21, steel);
    A.strut([q[0], b1 - 0.86, y1 - 0.79], under(q, thick * 0.5), 0.19, steel);
  }
}

export function dressGrandstand(F, buf, stand, palette, index, night, low) {
  const { len, rows } = stand;
  const { stripe, flash, paint, section } = palette;
  const A = architecture(F, buf), half = len * 0.5;
  const ref = rows >= 18 ? 22 : 12;
  const top = 1.7 + rows * 0.46, depth = 1.3 + rows * 0.8;
  const sy = top / (1.7 + ref * 0.46), sz = depth / (1.3 + ref * 0.8);
  const roof = stand.roof || rows >= 18;
  const bays = Math.max(1, Math.round(len / 15));
  const front = top + (ref === 22 ? 6.43 : 5.61) * sy;
  if (roof) {
    const rise = (section === 'sail' ? 3.1 : section === 'fold' ? 2.45 : 1.7) * sy;
    for (let i = 0; i < bays; i++) {
      const l = -half + i * len / bays, r = l + len / bays;
      // Front lip wraps the cantilever. Kept inside the front parapet's
      // wall setback, above the existing trusses and seating rake.
      eave(A, palette, section, l, r, -2.18 * sz, 3.5 * sz, front + 0.53, front + 0.04, rise, night, low, i === 0, i === bays - 1);
      if (section === 'sail') {
        A.strut([l, -1.55 * sz, front - 0.4], [l, -2.18 * sz, front + rise + 0.83], 0.17, pale);
        A.strut([l, -2.18 * sz, front + rise + 0.53], [l, 4.4 * sz, front - 0.38], 0.11, pale);
      }
    }
    if (section === 'sail') A.strut([half, -1.55 * sz, front - 0.4], [half, -2.18 * sz, front + rise + 0.83], 0.17, pale);
    // Brace the exposed end sections. The diagonals are read edge-on long
    // before a car draws level with the front of the building.
    for (const sign of [-1, 1]) {
      const a = sign * (half - 0.13);
      A.strut([a, -1.55 * sz, front - 0.31], [a, depth, top + 3.5 * sy], 0.28, paint);
      A.strut([a, depth, top + 3.5 * sy], [a, depth * 0.64, top + 4.8 * sy], 0.17, steel);
    }
  }
  const n = Math.max(1, Math.round(len / (roof ? 19 : 12)));
  for (let j = 0; j < n; j++) {
    const a = -half + (j + 0.27) * len / n;
    const colours = (j + index) % 3 ? [stripe, pale, flash] : [stripe];
    // Open stands fly flags from the rear railing, roofed ones at the
    // edge of the crowd, well below the canopy.
    const f = roof ? 0.29 + ((index + j * 3) % 5) * 0.10 : 1;
    flag(A, a, depth * f, 1.7 * sy + (top - 1.7 * sy) * f, roof ? 3.9 : 5.4, roof ? 2.25 : 3.3, colours, j + index);
  }
}

// Use the same scaled bay frame as the garage, including short and curved
// pit lanes. Nothing hangs below the existing balcony slab.
export function pitTerraces(F, buf, crowd, half, index, sz, accent, palette) {
  const A = architecture(F, buf), rng = mulberry(8000 + index * 29);
  const sy = index & 1 ? 1.0024 : 1;
  for (const upper of [false, true]) {
    const floor = (upper ? 10.17 : 5.9) * sy;
    const b = (upper ? -2.52 : -2.19) * sz;
    const end = half - 0.22;
    const band = upper ? palette.paint : dark;
    A.box(0, b, floor, end * 2, 0.09, 0.77, band);
    A.face(-end, end, b - 0.065, floor + 0.05, 0.16, upper ? palette.stripe : accent);
    A.box(0, b - 0.028, floor + 0.78, 2 * end, 0.105, 0.067, steel);
    const gap = rng() * 1.2;
    audience(A, crowd, rng, -end + 0.22, end - gap, b + 0.36 * sz, floor);
    if (upper && index % 3 !== 1) audience(A, crowd, rng, -end + 0.4, end - 0.4, b + 1.16 * sz, floor + 0.12);
    for (const x of [-end + 0.08, 0, end - 0.08]) {
      A.box(x, b, floor + 0.77, 0.08, 0.08, 0.26, steel);
    }
    A.box(0, b - 0.03, floor + 1.03, end * 2, 0.086, 0.061, pale);
  }
}

// Trackside lounges have a recessed curtain wall behind the people, broad
// chamfered return balconies and a shaded ground-floor service arcade.
export function buildGallery(site, palette, buffers, night, low) {
  const { x, z, y, h, sg, width, depth, levels, seed, skirt } = site;
  const tx = Math.sin(h), tz = Math.cos(h), bx = sg * tz, bz = -sg * tx;
  const F = {
    bx, bz,
    p: (a, b, v) => [x + tx * a + bx * b, y + v, z + tz * a + bz * b],
    n: (a, b, v) => { const d = Math.hypot(a, b, v); return [(a * tx + b * bx) / d, v / d, (a * tz + b * bz) / d]; },
  };
  const { solid, windows, crowd } = buffers;
  const A = architecture(F, solid), rng = mulberry(seed);
  const half = width / 2, front = -depth / 2, back = depth / 2 - 0.5;
  const bays = Math.max(2, Math.round(width / 10)), step = width / bays;
  const { paint, stripe, flash } = palette;
  const section = seed % 4 === 0 ? 'sail' : palette.section;
  const plinth = 3.75, pitch = 3.87, roof = plinth + levels * pitch;
  const inner = half - 1.65;
  A.box(0, 0, -skirt, width - 1, depth - 1, skirt + 0.52, soffit);
  A.box(0, 0.68, 0.5, width - 2.3, depth - 2.46, plinth - 0.55, paint);
  for (let i = 0; i < bays; i++) {
    const a = (i + 0.5) * step - half;
    A.box(a, front + 1.81, 0.52, step * 0.72, 0.34, 2.76, dark);
    A.face(a - step * 0.33, a + step * 0.33, front + 1.6, 0.62, 2.37, glass, windows);
    if (!low) for (const side of [-1, 1]) A.box(a + side * 1.1, front + 1.53, 0.56, 0.1, 0.18, 2.54, steel);
  }
  // Core and side elevations behind the cantilever. Alternate warm suites
  // and reflected sky, with a dark continuous transom below each slab.
  A.box(0, 1, plinth - 0.26, inner * 2, depth - 3.14, levels * pitch - 0.15, glass, windows);
  const line = front + 2.53;
  for (let k = 0; k < levels; k++) {
    const y0 = plinth + k * pitch;
    A.box(0, 0, y0 - 0.4, width - 0.26, depth - 0.33, 0.4, pale);
    A.box(0, front + 0.08, y0 - 0.32, width - 0.23, 0.26, 0.19, paint);
    A.box(0, front + 0.22, y0, width - 0.45, 0.2, 0.84, k ? steel : pale);
    A.face(-half + 0.22, half - 0.22, front + 0.09, y0 + 0.06, 0.25, k ? paint : stripe);
    A.box(0, front + 0.17, y0 + 1.05, width - 0.36, 0.095, 0.08, dark);
    audience(A, crowd, rng, -inner, inner, front + 0.57, y0);
    A.face(-inner, inner, line, y0 + 2.92, 0.56, dark);
    for (let i = 0; i < bays * 3; i++) {
      const a = -inner + 2 * inner * i / (bays * 3), w = 2 * inner / (bays * 3);
      const lit = night && rng() < 0.45;
      A.face(a + 0.04, a + w - 0.04, line - 0.035, y0, 2.91,
        lit ? shade([0.66, 0.44, 0.21], 0.5 + rng() * 0.46) : shade(glass, 0.36 + rng() * 0.78), lit ? buffers.lamps : windows);
      if (!low) A.box(a, line - 0.1, y0, 0.102, 0.2, 3.36, steel);
      A.face(a - 0.035, a + 0.035, front + 0.103, y0 + 0.81, 0.27, dark);
    }
    for (const side of [-1, 1]) {
      const x = side * (half - 0.32);
      A.box(x, 0, y0, 0.19, depth - 0.45, 0.84, pale);
      A.box(x, 0, y0 + 1.05, 0.095, depth - 0.45, 0.08, dark);
      A.box(x, back - 0.52, y0, 0.33, 1.28, pitch, paint);
      // Braced end wall seen on approach; the glazing continues behind
      // it instead of a blank gable.
      A.strut([x, back - 0.44, y0], [x, front + 0.62, y0 + pitch - 0.41], 0.22, steel);
      for (let j = 1; j < 5; j++) A.box(x, front + j * (depth - 0.5) / 5, y0 + 0.84, 0.09, 0.09, 0.22, dark);
    }
  }
  A.box(0, 0.4, roof - 0.44, width - 0.15, depth - 0.53, 0.38, paint);
  for (let i = 0; i <= bays; i++) {
    const a = -half + 0.45 + (width - 0.9) * i / bays;
    A.box(a, front + 0.64, 0.51, 0.3, 0.38, roof - 0.52, pale);
    A.box(a, back, 0.52, 0.3, 0.32, roof - 0.58, steel);
    for (const side of [-1, 1]) if (i + side >= 0 && i + side <= bays) {
      A.strut([a, front + 0.64, roof - 2.45], [a + side * 1.65, front + 0.12, roof - 0.21], 0.16, pale);
    }
  }
  const units = section === 'sail' ? bays : Math.max(1, Math.round(width / 26));
  const rise = section === 'sail' ? 2.65 : 1.97;
  for (let i = 0; i < units; i++) {
    const l = -half + width * i / units, r = l + width / units;
    eave(A, palette, section, l, r, front - 0.5, back + 0.5, roof + 0.53, roof + 0.24, rise, night, low, i === 0, i === units - 1);
    if (section === 'sail') {
      A.strut([l + 0.2, front + 0.62, roof - 0.41], [l, front - 0.5, roof + rise + 0.94], 0.13, pale);
      A.strut([l, front - 0.5, roof + rise + 0.53], [l, back + 0.5, roof + rise * 0.62 + 0.24], 0.15, steel);
    }
  }
  if (section === 'sail') A.strut([half - 0.2, front + 0.62, roof - 0.41], [half, front - 0.5, roof + rise + 0.94], 0.13, pale);
  if (section !== 'sail' && seed % 3) for (let i = 0; i < 3; i++) {
    flag(A, -half + 1.3 + i * 3.8, back - 0.5, roof - 0.15, 4.1, 2.6, [[stripe], [pale], [flash]][i], i + seed);
  }
  return roof + (section === 'sail' ? 3.7 : 4.1);
}
