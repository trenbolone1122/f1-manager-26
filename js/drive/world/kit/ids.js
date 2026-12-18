// Material family enums, procedural surface IDs, facade style packing, and colour helpers
// for the procedural trackside architecture and prop system.

export const FAM = Object.freeze({
  SOLID: 0,
  FACADE: 1,
  GLASS: 2,
  FENCE: 3,
});

// Procedural SOLID material IDs (stored in aMat.x, 0..255).
export const SOLID = Object.freeze({
  PAINT: 0,          // p0 rough (0..255), p1 wear (0..255)
  CONCRETE: 1,       // p0 joint spacing in dm (0 none), p1 wear (0..255)
  METAL_PAINTED: 2,  // p0 rough, p1 rust/wear
  METAL_BARE: 3,     // p0 rough, p1 kind: 0 chrome, 1 alu, 2 galv, 3 brass, 4 stainless
  DARK_GLASS: 4,     // p0 rough, p1 tint strength
  PLASTIC: 5,        // p0 rough, p1 scuffs
  RUBBER: 6,         // p0 rough, p1 pattern: 0 plain, 1 fine ribs, 2 broad ribs, 3 studs
  ROOF: 7,           // p0 kind: 0 gravel, 1 standing seam, 2 membrane, 3 corrugated; p1 wear
  FABRIC: 8,         // p0 pattern: 0 plain, 1 wide stripe, 2 narrow stripe; p1 alt colour idx
  EPOXY: 9,          // p0 gloss rough, p1 wear (garage floors with saw-cuts & rubber marks)
  BLOCK: 10,         // p0 rough, p1 wear (painted concrete blockwork 400x200 running bond)
  EMISSIVE: 11,      // p0 radiance code, p1 channel (0 always, 1 night/dusk, 2 signal)
  LAMP_LENS: 12,     // p0 radiance code (0 unlit glass), p1 channel
  SKIN_CLOTH: 13,    // p0: skin, cloth, hair. p1: face (1 plain, 2 shades) or cloth (0..4 garment, 5 row)
  WOOD: 14,          // p0 rough, p1 wear
});

export const CHANNEL = Object.freeze({
  ALWAYS: 0,
  NIGHT: 1,
  DUSK: 2,
  BEACON: 3,
});

// Procedural FACADE style kinds (packed into aMat.x: kind*16 + variant*2 + flag).
export const FACADE = Object.freeze({
  PIT_CURTAIN: 0,    // hospitality / paddock club floor-to-ceiling curtain glazing + parallax lounges
  RACE_CONTROL: 1,   // angled panoramic control room glazing + telemetry monitors
  PADDOCK_MODERN: 2, // precast concrete / composite panels with ribbon glazing + louvres
  STADIUM_CLAD: 3,   // ribbed architectural metal grandstand cladding with seams & rain streaks
  STREET_RES: 4,     // street-circuit masonry / stucco with punched windows & recessed rooms
});

export function facadeStyle(kind, variant = 0, flag = false) {
  return ((kind & 0x0f) << 4) | ((variant & 0x07) << 1) | (flag ? 1 : 0);
}

// Instance tint keys: exact magenta -> iTintA.rgb (primary), exact cyan -> iTintB.rgb (secondary).
export const TINT_PRIMARY = Object.freeze([1, 0, 1]);
export const TINT_SECONDARY = Object.freeze([0, 1, 1]);

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a, b, t) => a + (b - a) * t;

// Encode radiance R (0.25..400+) into 0..255 byte: R = 0.25 * 2^(code/16).
export function radianceCode(r) {
  if (!(r > 0)) return 0;
  return clamp(Math.round(Math.log2(r * 4) * 16), 1, 255);
}

// Clamp outdoor sRGB colours so albedo stays physically plausible (value <= 0.88, saturation <= 0.82).
// Exact tint keys pass through untouched so the shader can detect them.
export function outdoor(c) {
  const r = c[0], g = c[1], b = c[2];
  if ((r > 0.99 && g < 0.01 && b > 0.99) || (r < 0.01 && g > 0.99 && b > 0.99)) return [r, g, b];
  const hi = Math.max(r, g, b, 1e-6);
  const lo = Math.min(r, g, b);
  const sat = (hi - lo) / hi;
  let rr = r, gg = g, bb = b;
  if (sat > 0.82) {
    const k = 0.82 / sat;
    rr = hi - (hi - rr) * k;
    gg = hi - (hi - gg) * k;
    bb = hi - (hi - bb) * k;
  }
  const scale = hi > 0.88 ? 0.88 / hi : 1;
  return [clamp(rr * scale, 0, 1), clamp(gg * scale, 0, 1), clamp(bb * scale, 0, 1)];
}

// Deterministic integer hash & [0, 1) generator.
export function hashU32(a, b = 0, c = 0) {
  let h = (Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(c | 0, 2147483647)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

export function hash01(a, b = 0, c = 0) {
  return hashU32(a, b, c) / 4294967296;
}

export function srgbByte(v) {
  return clamp(Math.round(v * 255), 0, 255);
}

export function hexToSrgb(hex) {
  const s = String(hex || '#888888').replace('#', '');
  const n = parseInt(s.length === 3 ? s[0] + s[0] + s[1] + s[1] + s[2] + s[2] : s.slice(0, 6), 16);
  if (!Number.isFinite(n)) return [0.5, 0.5, 0.5];
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
