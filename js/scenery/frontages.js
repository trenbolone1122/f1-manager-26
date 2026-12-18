// Street elevations for both authored footprints and the generated city. Detail is
// decided at construction time, never by camera distance while driving.
import { addBox, addQuad, mulberry } from './batch.js';
import { STYLE, BALCONY_BAYS } from './facades.js';
import { frontageRelief } from './frontage-relief.js';

export function streetFront(path, x, z, w, d, rot, style, quality, street = false, actualDistance) {
  const high = quality === 'high' || quality === 'ultra';
  const low = quality === 'low';
  const limit = high ? (style === 'glass' ? 175 : 135) : low ? (street && BALCONY_BAYS[style] ? 38 : 24) : 60;
  if (Number.isFinite(actualDistance) && actualDistance > limit) return null;
  const a = path.at(path.project(x, z).s, {});
  const c = Math.cos(rot), s = Math.sin(rot);
  const u = (a.x - x) * c - (a.z - z) * s, v = (a.z - z) * c + (a.x - x) * s;
  const dx = Math.abs(u) - w / 2, dz = Math.abs(v) - d / 2;
  const range = Number.isFinite(actualDistance) ? Math.max(0, actualDistance) : Math.hypot(Math.max(0, dx), Math.max(0, dz));
  if (range > limit) return null;
  const close = !low && range < (high ? 27 : 16), near = range < (high ? 56 : low ? (street ? 25 : 14) : 32);
  // Face order and texture directions follow addBox (+X, -X, +Z, -Z).
  const sides = [false, false, false, false];
  if (dx >= dz || dx > 0) sides[u < 0 ? 1 : 0] = true;
  if (dz >= dx || dz > 0) sides[v < 0 ? 3 : 2] = true;
  if (high && range < 27) {
    // Also detail the end wall seen on approach along a straight street.
    if (dx > dz && dz <= 0) sides[a.tz * c + a.tx * s > 0 ? 3 : 2] = true;
    if (dz > dx && dx <= 0) sides[a.tx * c - a.tz * s > 0 ? 1 : 0] = true;
  }
  const main = dx > dz ? (u < 0 ? 1 : 0) : (v < 0 ? 3 : 2);
  return { sides, main, close, near, distance: range, high, low };
}

const tint = (rgb, k) => rgb.map(v => v * k);
const UP = [0, 1, 0], DOWN = [0, -1, 0];

// nx/nz count whole bays. Each band repeats only the upper rows of the tile
// above the lobby. Recess the upper wall, not the collider or the ground floor.
export function addWallBand(wall, trim, plan, style, x, y, z, rot, nx, nz, off, first, rows, floors, col,
  trimCol = col, totalWidthX, totalDepthZ, customFloorHeight) {
  const st = customFloorHeight == null ? STYLE[style] : { ...STYLE[style], floor: customFloorHeight };
  const height = rows * st.floor;
  // A podium can span multiple storeys with a non-integer physical bay pitch.
  if (plan && first === 0 && rows > 1) {
    addWallBand(wall, trim, plan, style, x, y, z, rot, nx, nz, off, 0, 1, floors, col, trimCol, totalWidthX, totalDepthZ, customFloorHeight);
    addWallBand(wall, trim, plan, style, x, y + st.floor, z, rot, nx, nz, off, 1, rows - 1, floors, col, trimCol, totalWidthX, totalDepthZ, customFloorHeight);
    return;
  }
  const v0 = first === 0 ? 0 : 1 / st.rows, v1 = v0 + rows / st.rows;
  const faceUV = {};
  for (let i = 0; i < 4; i++) faceUV[i < 2 ? i : i + 2] = [off[i], v0, off[i] + (i < 2 ? nz : nx) / st.cols, v1];
  const bays = BALCONY_BAYS[style];
  const inset = plan?.near && bays && first > 0 ? (style === 'hotel' ? 0.62 : 0.45) : 0;
  const hx = (totalWidthX ?? nx * st.bay) / 2 - inset, hz = (totalDepthZ ?? nz * st.bay) / 2 - inset;
  const skip = [2, 3];
  // Cut these faces out of the box. The lobby builder folds the actual
  // textured surface behind the street line, including both corner returns.
  if (plan && !first) for (let i = 0; i < 4; i++) if (plan.sides[i]) skip.push(i < 2 ? i : i + 2);
  addBox(wall, x, y + height / 2, z, hx, height / 2, hz, rot, {
    color: inset ? tint(col, 0.84) : col, skip, faceUV,
  });
  if (!plan) return;
  const stone = style === 'stone', glass = style === 'glass';
  const trimLight = tint(trimCol, stone ? 1.04 : 1.12), edge = tint(trimCol, 0.72);
  const soffit = tint(trimCol, 0.46), metal = tint(trimCol, glass ? 0.45 : 0.22);
  const iron = tint(trimCol, 0.078);
  const reach = inset + 0.21;
  if (inset) {
    // Seal the step over the full-size lobby and under the roof overhang.
    if (first === 1) addBox(trim, x, y + 0.012, z, hx + reach, 0.105, hz + reach, rot, { color: edge });
    if (first + rows === floors) addBox(trim, x, y + height - 0.15, z, hx + inset, 0.14, hz + inset, rot, { color: edge });
  }
  const c = Math.cos(rot), s = Math.sin(rot);
  for (let side = 0; side < 4; side++) {
    if (!plan.sides[side]) continue;
    const sign = side % 2 ? -1 : 1, alongZ = side < 2;
    const ax = sign * (alongZ ? c : s), az = sign * (alongZ ? -s : c);
    const normal = [ax, 0, az], turn = Math.atan2(ax, az);
    const half = alongZ ? hz : hx, radius = alongZ ? hx : hz;
    const count = alongZ ? nz : nx, width = half * 2 / count;
    const u0 = off[side], start = Math.round(u0 * st.cols);
    const point = (u, h, depth) => [x + ax * (radius + depth) - az * u, y + h, z + az * (radius + depth) + ax * u];
    const face = (a, b, lo, hi, dep, color) =>
      addQuad(trim, point(a, lo, dep), point(b, lo, dep), point(b, hi, dep), point(a, hi, dep), normal, undefined, color);
    const shelf = (a, b, h, dep, n, color, from = 0) =>
      addQuad(trim, point(a, h, from), point(b, h, from), point(b, h, dep), point(a, h, dep), n, undefined, color);
    const end = (u, dir, lo, hi, dep, color) =>
      addQuad(trim, point(u, lo, 0), point(u, lo, dep), point(u, hi, dep), point(u, hi, 0), [-az * dir, 0, ax * dir], undefined, color);
    const fin = (u, w, dep, color) => {
      const p = point(u, height / 2, dep / 2);
      addBox(trim, p[0], p[1], p[2], w / 2, height / 2, dep / 2, turn, { color, skip: [2, 3, 5] });
    };

    const primary = side === plan.main;
    const step = plan.near ? 1 : plan.high ? 2 : 4;
    frontageRelief({ wall, trim, plan, st, style, first, rows, normal, point, face, shelf, half,
      count, width, start, u0, col, trimLight, edge, soffit, metal, iron, primary });
    if (!first) continue;
    if (glass || stone || !inset) {
      // Projecting fins at the curtain-wall mullions, pilasters on dressed masonry.
      if (glass) {
        for (let i = 1; i < count; i++) if ((start + i) % step === 0) {
          const heavy = (start + i) % 4 === 0;
          const u = i * width - half;
          if (!heavy) fin(u, 0.075, plan.near ? 0.13 : 0.18, metal);
          else {
            // One chamfered extrusion, with no buried face behind the narrow nose.
            const inv = 1 / Math.hypot(0.0345, 0.037);
            for (const dir of [-1, 1]) {
              const outer = u + dir * 0.0675, inner = u + dir * 0.033;
              end(outer, dir, 0, height, 0.21, metal);
              const bevel = [(ax * 0.0345 - dir * az * 0.037) * inv, 0, (az * 0.0345 + dir * ax * 0.037) * inv];
              addQuad(trim, point(outer, 0, 0.21), point(inner, 0, 0.247),
                point(inner, height, 0.247), point(outer, height, 0.21), bevel, undefined, metal);
            }
            face(u - 0.033, u + 0.033, 0, height, 0.247, edge);
          }
        }
      } else if (plan.near || !plan.low) {
        for (const dir of [-1, 1]) fin(dir * (half - 0.24), 0.30, 0.12, edge);
      }
      for (let f = 0; f < rows; f++) {
        if (!plan.near && first + f > 3 && (first + f) % 2 === 0) continue;
        const base = f * st.floor;
        const h = base + (glass ? 0.02 : 0.04);
        const dep = glass ? (plan.near ? 0.17 : 0.095) : 0.21, thick = glass ? 0.086 : 0.15;
        face(-half, half, h, h + thick, dep, glass ? metal : trimLight);
        shelf(-half, half, h, dep, DOWN, soffit);
        shelf(-half, half, h + thick, dep, UP, edge);
      }
      continue;
    }

    // Group adjacent doors exactly as the atlas does. Solid hotel piers stay
    // unbroken, and balcony slabs stop short of shutter-only residential bays.
    for (let i = 0; i < count;) {
      if (!bays[(start + i) % st.cols]) {
        if (style === 'hotel') {
          for (const k of [0.09, 0.91]) fin(-half + (i + k) * width, 0.25, reach - 0.12, edge);
        }
        i++; continue;
      }
      let j = i + 1;
      while (j < count && bays[(start + j) % st.cols]) j++;
      const a = i * width - half + 0.12, b = j * width - half - 0.12;
      const hotel = style === 'hotel';
      for (let f = 0; f < rows; f++) {
        const h = f * st.floor + 0.17, top = h + (hotel ? 1.13 : 1.02);
        let flagL = 0, flagR = 0;
        if (primary && plan.guests && first + f <= 5) {
          // Small groups behind the *existing* balcony rails. Keep open
          // windows between clusters, rather than a continuous crowd band.
          const rng = mulberry(Math.round(x * 451 + z * 913) + (first + f) * 7691 + i * 809);
          if (rng() < 0.42) {
            const span = Math.min(b - a - 0.28, 1.6 + rng() * 3.3);
            const l = a + 0.12 + (b - a - span - 0.24) * rng(), r = l + span;
            const u = rng(), v = Math.floor(rng() * 4) / 4;
            const dep = reach - 0.26, y0 = h + 0.55, y1 = y0 + 1.16 + rng() * 0.13;
            addQuad(plan.guests(), point(l, y0, dep), point(r, y0, dep), point(r, y1, dep), point(l, y1, dep),
              normal, [u, v + 0.005, u + span / 17.5, v + 0.245], [0.94, 0.94, 0.94]);
            if (!hotel || rng() < 0.24) {
              const cloth = rng() < 0.5 ? plan.event.stripe : plan.event.paint;
              // A woven stripe in the cloth itself, not a second plane.
              flagL = l - 0.07; flagR = r + 0.07;
              face(flagL, flagR, h + 0.11, h + 0.19, reach + 0.038, cloth);
              face(flagL, flagR, h + 0.19, h + 0.31, reach + 0.038, trimLight);
              face(flagL, flagR, h + 0.31, top - 0.04, reach + 0.038, cloth);
            }
          }
        }
        shelf(a, b, h, reach, DOWN, soffit);
        if (hotel) {
          // Reuse the tile's frosted glass and bright cap on a real outer leaf.
          const uv = [u0 + (i + 0.03) / st.cols, v0 + (f + 0.052) / st.rows, u0 + (j - 0.03) / st.cols, v0 + (f + 0.393) / st.rows];
          addQuad(wall, point(a, h, reach), point(b, h, reach), point(b, top, reach), point(a, top, reach), normal, uv, col);
          end(a, -1, h, top, reach, metal);
          end(b, 1, h, top, reach, metal);
          if (plan.close && primary) shelf(a, b, top, reach, UP, trimLight, reach - 0.075);
          for (let k = i + 1; plan.close && primary && k < j; k++) {
            const u = k * width - half;
            const covered = flagL < flagR && u + 0.024 > flagL && u - 0.024 < flagR;
            face(u - 0.024, u + 0.024, covered ? top - 0.04 : h + 0.22, top, reach + 0.036, edge);
          }
        } else {
          const deck = h + 0.17;
          face(a, b, h, deck, reach, trimLight);
          shelf(a, b, deck, reach, UP, edge);
          end(a, -1, h, deck, reach, edge);
          end(b, 1, h, deck, reach, edge);
          face(a, b, top - 0.057, top, reach, iron);
          const fine = plan.close && primary && first + f <= 4;
          if (fine) {
            shelf(a, b, top, reach, UP, metal, reach - 0.055);
            for (const dir of [-1, 1]) end(dir < 0 ? a : b, dir, top - 0.057, top, reach, iron);
          }
          const posts = (j - i) * (fine ? 3 : 1);
          for (let n = 0; n <= posts; n++) {
            const u = a + 0.025 + n * (b - a - 0.05) / posts;
            face(u - 0.025, u + 0.025, deck, top - 0.057, reach, iron);
          }
        }
      }
      i = j;
    }
  }
}
