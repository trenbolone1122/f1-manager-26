// Print dimensions in metres. The same panel centres drive the ink and the
// click targets. Keep all marks in the planar part of the chest, clear of
// the centre placket, yoke, zip and pocket trim.
export const GARMENT_X = 0.965; // fraction of texture width per metre
export const GARMENT_Y = 1 / 0.710;
export const hemY = isJacket => isJacket ? -0.362 : -0.352;

// The showroom crew wears a standing driver's body. The on-track crew
// instead has baked-in UVs and a matching normal atlas in race/pitcrew-kit.
function suitPattern(width, height, offsetY) {
  return {
    px: (W, H, x, y, back) => [
      (0.5 + (back ? -x : x) / width) * W,
      (1 - (y + offsetY) / height) * H,
    ],
    sz: (W, H, w, h) => [W * w / width, H * h / height],
  };
}
export const STANDING_SUIT = suitPattern(1.12, 1.56, 0);
export const TRACK_CREW_SUIT = suitPattern(1.18, 1.66, 0.04);

export const POLO_PRINTS = [
  { crest: true, x: 0.094, y: 0.138, w: 0.114, h: 0.074 },
  { id: 'teamShirtUpper', x: -0.094, y: 0.138, w: 0.124, h: 0.074, mark: true },
  { id: 'teamShirt', x: 0, y: 0.008, w: 0.294, h: 0.124 },
  { id: 'teamShirtLower', x: 0, y: -0.127, w: 0.234, h: 0.084, mark: true },
  { crest: true, back: true, x: 0, y: 0.139, w: 0.154, h: 0.074 },
  { id: 'teamShirtBack', back: true, x: 0, y: -0.012, w: 0.294, h: 0.148 },
];
export const JACKET_PRINTS = [
  { crest: true, x: 0.092, y: 0.132, w: 0.120, h: 0.071 },
  { id: 'teamJacketUpper', x: -0.092, y: 0.132, w: 0.126, h: 0.071, mark: true },
  { id: 'teamJacket', x: -0.092, y: 0.018, w: 0.136, h: 0.094 },
  { id: 'teamJacketLower', x: 0.092, y: 0.018, w: 0.128, h: 0.082, mark: true },
  { crest: true, back: true, x: 0, y: 0.118, w: 0.178, h: 0.084 },
];

// Fit the logo before transforming into atlas pixels. Otherwise a 1:1
// roundel becomes an ellipse whenever texels per metre differ in U and V.
export function printOnCloth(c, x, y, pixelsX, pixelsY, w, h, draw) {
  c.save();
  c.translate(x, y);
  c.scale(pixelsX / pixelsY, 1);
  c.imageSmoothingQuality = 'high';
  draw(w * pixelsY, h * pixelsY);
  c.restore();
}

// Metres per UV unit at a curved patch, measured on the actual cut of the
// garment. Sample a finite arc, not a single stitch or a panel seam.
export function clothMetric(at, u, v, du = 0.02, dv = 0.04) {
  const distance = (a, b) => Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
  return {
    width: distance(at(u - du, v), at(u + du, v)) / (2 * du),
    height: distance(at(u, v - dv), at(u, v + dv)) / (2 * dv),
  };
}
