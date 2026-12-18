// Local u follows the facade tile. All dimensions are metres unless reading
// the drawing grid: 64 units down from the head, including glass at 2x.
// No new materials, meshes, camera state or random stream.
import { addQuad } from './batch.js';
import { BALCONY_BAYS } from './facades.js';

const up = [0, 1, 0], down = [0, -1, 0];
const shade = (c, k) => [c[0] * k, c[1] * k, c[2] * k];

export function frontageRelief({ wall, trim, plan, st, style, first, rows, normal, point: p, face, shelf,
  half, count, width, start, u0, col, trimLight: light, edge, soffit, metal, iron, primary }) {
  const glass = style === 'glass', hotel = style === 'hotel', stone = style === 'stone';
  const modern = glass || hotel, lobby = first === 0;
  const { near, close, low, high } = plan;
  if (!lobby && !glass && (!near || low || first > (close && high ? 5 : 2))) return;
  const H = st.floor, unit = width / 64, rise = H / 64;
  const back = !lobby ? 0 : -(near ? (modern ? 0.29 : 0.16) : 0.105);
  const bronze = [light[0] * 0.78, light[1] * 0.52, light[2] * 0.25];
  const alloy = [edge[0] * 0.58, edge[1] * 0.66, edge[2] * 0.74];
  const dark = shade(iron, 1.42), shadow = shade(soffit, 0.65);
  const axis = (u, y = 0) => [-normal[2] * u, y, normal[0] * u];
  const left = axis(-1), right = axis(1);
  const jamb = (u, lo, hi, from, to, n, color) =>
    addQuad(trim, p(u, lo, from), p(u, lo, to), p(u, hi, to), p(u, hi, from), n, undefined, color);
  // Open backs and buried ends are omitted. The remaining returns are real
  // thickness, including the dark side and warm light off the street.
  const post = (u, w, lo, hi, dep, color, from = back) => {
    const a = u - w / 2, b = u + w / 2;
    face(a, b, lo, hi, dep, color);
    jamb(a, lo, hi, from, dep, left, shadow);
    jamb(b, lo, hi, from, dep, right, soffit);
  };
  const rail = (a, b, lo, hi, dep, color, from = back, ends = false) => {
    face(a, b, lo, hi, dep, color);
    shelf(a, b, lo, dep, down, shadow, from);
    shelf(a, b, hi, dep, up, edge, from);
    if (ends) {
      jamb(a, lo, hi, from, dep, left, soffit);
      jamb(b, lo, hi, from, dep, right, soffit);
    }
  };
  const pulls = (m, lowY, highY) => {
    for (const sign of [-1, 1]) {
      const u = m + sign * 0.113;
      post(u, 0.038, lowY, highY, back + 0.133, bronze, back + 0.101);
      for (const h of [lowY + 0.055, highY - 0.085]) {
        shelf(u - 0.018, u + 0.018, h, back + 0.109, down, metal, back);
        jamb(u, h, h + 0.034, back, back + 0.108, sign > 0 ? right : left, bronze);
      }
    }
  };

  if (lobby) {
    // The side faces meet at their original corners. Fold in the middle
    // while keeping the unwrapped U at each boundary, even on narrow bays.
    const insetU = Math.min(0.36, width * 0.21), q = half - insetU;
    const skin = (a, b, dep) => addQuad(wall, p(a, 0, dep), p(b, 0, dep), p(b, H, dep), p(a, H, dep), normal,
      [u0 + (a + half) / (width * st.cols), 0, u0 + (b + half) / (width * st.cols), 1 / st.rows], col);
    skin(-half, -q, 0); skin(-q, q, back); skin(q, half, 0);
    jamb(-q, 0, H, back, 0, right, shadow);
    jamb(q, 0, H, back, 0, left, shadow);
    if (!modern) shelf(-q, q, 0, 0, down, shadow, back);
    if (modern) shelf(-q, q, H, 0, up, edge, back);
    // Terminate the returns at the fold, never behind the adjacent face.
    // Across a corner this also keeps the two horizontal soffits disjoint.
    const course = (lo, hi, d, color) => {
      face(-half, half, lo, hi, d, color);
      jamb(-half, lo, hi, 0, d, left, soffit);
      jamb(half, lo, hi, 0, d, right, soffit);
      // Share short edges rather than terminating a long, oblique soffit
      // in a T junction. Otherwise float rounding creates thin slivers.
      for (const [h, n, tint] of [[lo, down, shadow], [hi, up, edge]]) {
        shelf(-half, -q, h, d, n, tint);
        shelf(-q, q, h, d, n, tint, back);
        shelf(q, half, h, d, n, tint);
      }
    };
    const head = modern ? H - 12 * rise : H - 3.6 * rise;
    // On stepped residential blocks the slab above already covers the
    // upper 93 mm. Elsewhere this course itself closes the masonry head.
    const headTop = modern ? H - 4.2 * rise : !stone && near ? H - 0.093 : H;
    const fascia = 0.143;
    course(head, headTop, fascia, modern ? dark : light);
    if (near) rail(-half, half, head + 0.017, head + 0.071, 0.226,
      hotel ? bronze : glass ? alloy : edge, fascia, true);
    if (modern) {
      const curb = H - 59.5 * rise, bar = H - (hotel ? 31.3 : 35.8) * rise;
      course(0, curb, 0.128, glass ? alloy : edge);
      rail(-q, q, bar, bar + 0.078, back + 0.086, dark);
      for (let i = 0; i <= count; i++) {
        const heavy = hotel || (start + i) % 4 === 0;
        const w = heavy ? 0.212 : 0.115;
        const m = i * width - half + (i === 0 ? w / 2 : i === count ? -w / 2 : 0);
        post(m, w, curb, head, heavy ? 0.135 : 0.094, hotel ? edge : alloy, i === 0 || i === count ? 0 : back);
        if (heavy && near && !low) {
          post(m, w * 0.55, curb, head - 0.15, 0.175, hotel ? light : metal, 0.135);
          rail(m - w * 0.6, m + w * 0.6, head - 0.15, head - 0.014, 0.222, hotel ? bronze : alloy, 0.135);
        }
      }
    }
    if (low || (!near && modern)) return;
  } else if (glass) {
    // Continuous pressure plate at the top of the dark spandrel. A heavier
    // four-bay fin gets its own stepped cap and floor anchor cleats.
    for (let f = 0; f < rows; f++) {
      const h = f * H + 17 * rise;
      if (near || first + f <= 4) rail(-half, half, h, h + 2.2 * rise, 0.095, alloy);
    }
    for (let i = 1; i < count; i++) {
      if ((start + i) % 4) continue;
      const u = i * width - half;
      if (close) for (let f = 0; f < rows && first + f <= 4; f++) {
        const h = f * H + 0.56;
        // Pair of brackets flanking the mullion, no plate behind its nose.
        rail(u - 0.113, u - 0.0675, h, h + 0.086, 0.198, dark, 0, true);
        rail(u + 0.0675, u + 0.113, h, h + 0.086, 0.198, dark, 0, true);
      }
    }
    return;
  }

  // The source tile draws circular arches in pixel space. Scale horizontal
  // and vertical radii independently, including the intrados normals.
  function arch(m, spring, r, outer, dep, fine) {
    const n = fine ? 11 : near ? 7 : 5;
    const arc = (a, size, d) => p(m + Math.cos(a) * size * unit, spring + Math.sin(a) * size * rise, d);
    for (let i = 0; i < n; i++) {
      const a = Math.PI * i / n, b = Math.PI * (i + 1) / n, mid = (a + b) / 2;
      const keystone = i === (n - 1) / 2;
      const u = Math.cos(mid) / unit, v = Math.sin(mid) / rise, len = Math.hypot(u, v);
      const ring = keystone ? light : i & 1 ? edge : shade(light, 0.88);
      const ia = arc(a, r, dep), ib = arc(b, r, dep), oa = arc(a, outer, dep), ob = arc(b, outer, dep);
      addQuad(trim, ia, ib, ob, oa, normal, undefined, ring);
      addQuad(trim, ia, ib, arc(b, r, back), arc(a, r, back), axis(-u / len, -v / len), undefined, shadow);
      addQuad(trim, oa, ob, arc(b, outer, back), arc(a, outer, back), axis(u / len, v / len), undefined, soffit);
      if (keystone && fine) {
        const capA = arc(a, outer + 1.35, dep + 0.046), capB = arc(b, outer + 1.35, dep + 0.046);
        addQuad(trim, arc(a, r, dep + 0.046), arc(b, r, dep + 0.046), capB, capA, normal, undefined, light);
        addQuad(trim, ia, ib, arc(b, r, dep + 0.046), arc(a, r, dep + 0.046), down, undefined, edge);
        addQuad(trim, capA, capB, arc(b, outer + 1.35, back), arc(a, outer + 1.35, back), up, undefined, edge);
      }
    }
  }

  // Limit fine joinery by real frontage length and floor, never by camera.
  // Long elevations keep the repeating major structural rhythm throughout.
  for (let f = 0; f < rows; f++) {
    const floor = first + f, fy = lobby ? 0 : f + 1;
    if (floor > (close && high ? 5 : 2)) break;
    const y = px => (f + 1) * H - px * rise;
    for (let i = 0; i < count; i++) {
      const fx = (start + i) % st.cols, m = (i + 0.5) * width - half;
      const fine = close && floor <= (primary && high ? 3 : 1) && Math.abs(m) < 18;
      const detailed = near && (Math.abs(m) < 25 || i === 0 || i === count - 1);
      const x = px => m + (px - 32) * unit;
      if (lobby && modern) {
        const lo = y(59.5), hi = y(12);
        if (hotel && !BALCONY_BAYS.hotel[fx]) {
          const w = width * 0.88;
          post(m, w, lo, hi, 0.088, edge);
          if (detailed) for (const sign of [-1, 1]) post(m + sign * w * 0.427, 0.089, lo, hi, 0.143, light, 0.088);
        } else if (detailed) {
          const entry = fine && (hotel ? fx % 4 === 1 : fx % 3 === 1);
          for (const xx of hotel ? [16, 32, 48] : [32]) {
            const foot = entry && xx === 32 ? lo + 0.12 : lo;
            post(x(xx), 0.074, foot, hi, back + 0.173, dark);
          }
          if (entry) {
            pulls(m, 0.91, 1.55);
            rail(m - 0.82, m + 0.82, lo, lo + 0.12, back + 0.084, alloy);
          }
        }
        continue;
      }
      if (!lobby && hotel) {
        if (!detailed) continue;
        if (BALCONY_BAYS.hotel[fx]) {
          post(m, 2 * unit, y(56.2), y(12), 0.086, alloy);
          if (fine) {
            rail(x(2), x(62), y(12), y(10.4), 0.192, light, 0, true);
            post(m + 0.101, 0.038, y(38), y(29), 0.114, metal);
          }
        } else {
          for (const xx of [22, 42]) post(x(xx), 3 * unit, y(55.5), y(10.5), 0.182, edge);
          rail(x(20.5), x(43.5), y(57.5), y(55.5), 0.208, light);
        }
        continue;
      }
      if (lobby && !stone && fx % 2 === 0) {
        // Three-panel boutiques: recessed display, transom and stallrisers.
        for (const xx of [5, 59]) {
          const corner = (i === 0 && xx === 5) || (i === count - 1 && xx === 59);
          post(x(xx), 2 * unit, y(59), y(13), 0.101, light, corner ? 0 : back);
        }
        if (!detailed) continue;
        for (const xx of [24, 40]) post(x(xx), 1.7 * unit, y(57), y(21.5), back + 0.152, edge);
        rail(x(6), x(58), y(26.1), y(24.5), back + 0.106, light);
        rail(x(5), x(59), y(59.5), y(57), 0.195, edge, back, true);
        if (fine) {
          for (const xx of [6.5, 40.5]) rail(x(xx), x(xx + 17), y(56.5), y(51), back + 0.053, metal);
          post(x(37.5), 0.041, 1.08, 1.46, back + 0.127, bronze);
        }
        continue;
      }
      const balcony = !stone && !lobby && BALCONY_BAYS.stucco[fx];
      const door = lobby && (stone ? fx % 2 === 0 : fx % 4 === 1);
      const arched = lobby ? stone || door : stone && fy % 4 === 1;
      const r = lobby ? stone ? 14 : door ? 10.5 : 11 : stone ? 10.5 : 9.5;
      const outer = r + (stone ? lobby ? 3.5 : 3.8 : door ? 3 : 2.8);
      const top = lobby ? stone ? 13 : door ? 13.5 : 17 : balcony ? 12.5 : 14.5;
      const bottom = lobby ? stone ? door ? 64 : 51 : door ? 61 : 47 : balcony ? 57 : stone ? 50 : 48;
      const spring = y(top + (arched ? r : 0)), lo = y(bottom);
      const a = m - outer * unit, b = m + outer * unit;
      if (lobby && !detailed) {
        if (i % 2 === 0) post(x(5), 0.22, 0.08, y(3.6), 0.113, edge, i === 0 ? 0 : back);
        if (!door || Math.abs(m) > width) continue;
      }
      if (!lobby && !detailed) continue;
      if (arched) arch(m, spring, r, outer, 0.156, fine);
      else rail(a, b, spring, y(top - 2.8), 0.156, light);
      for (const sign of [-1, 1]) {
        const u = m + sign * (r + outer) * 0.5 * unit;
        post(u, (outer - r) * unit, lo, fine && arched ? spring - 0.11 : spring, 0.156, edge);
        if (fine && arched) {
          const inner = m + sign * r * unit, outside = m + sign * (outer * unit + 0.063);
          rail(Math.min(inner, outside), Math.max(inner, outside), spring - 0.11, spring, 0.204, light, back, true);
        }
      }
      if (!door && !balcony) {
        const sill = lobby ? stone ? 51 : 48.5 : stone ? 51.4 : 50;
        rail(a - 0.089, b + 0.089, y(sill + 3.1), y(sill), 0.227, light, back, true);
        if (fine) for (const sign of [-1, 1]) {
          post(m + sign * r * unit, 0.145, y(sill + 6.3), y(sill + 3.1), 0.139, edge);
        }
      }
      if (!fine) continue;
      if (door) {
        rail(m - r * unit, m + r * unit, spring - 0.065, spring - 0.016, back + 0.085, metal);
        post(m, 0.069, lo, spring - 0.065, back + 0.058, dark);
        pulls(m, 0.94, 1.23);
      } else {
        const sash = lobby ? iron : light;
        post(m, 0.062, lo, y(top), back + 0.064, sash);
        for (const t of [0.34, 0.67]) {
          const bar = y(top + (bottom - top) * t);
          // Tenon into the stile on each side, not through its front.
          rail(m - r * unit, m - 0.031, bar - 0.046, bar, back + 0.042, sash);
          rail(m + 0.031, m + r * unit, bar - 0.046, bar, back + 0.042, sash);
        }
        if (!arched) rail(a - 0.098, b + 0.098, y(top - 2.8), y(top - 5.2), 0.21, light, back, true);
      }
    }
  }
}
