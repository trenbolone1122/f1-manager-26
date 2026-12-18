// Monaco: Port Hercule with its quays, piers, breakwater, cruise liner and sculpted superyachts, the Rock
// (Monaco-Ville) with the Prince's Palace, cathedral, Oceanographic Museum and Fort Antoine, Casino square,
// Hotel de Paris, Cafe de Paris, Fairmont, Yacht Club de Monaco, Stade Nautique Rainier III swimming pool,
// and the apartment towers on the hillside. World frame: x = east, z = south, metres.
import {
  matOf, localFrame, sculptedYacht, roofPlant, canopyRoof, geodesicDome, towerCrown,
} from '../landmark-kit.js';

const s01 = t => { t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); };
// Corner-exact rotated-rectangle reserve so no scatter trunk (<3 m) or crown intersects landmark facades or canopies.
function reserveRect(kit, x, z, w, d, rot, pad = 3) {
  const sn = Math.sin(rot), cs = Math.cos(rot);
  const cell = Math.max(8, Math.min(16, Math.min(w, d)));
  const nx = Math.max(1, Math.ceil(w / cell)), nz = Math.max(1, Math.ceil(d / cell));
  const sx = w / nx, sz = d / nz, r = 0.5 * Math.hypot(sx, sz) + pad;
  for (let ix = 0; ix < nx; ix++) {
    const lx = ((ix + 0.5) / nx - 0.5) * w;
    for (let iz = 0; iz < nz; iz++) {
      const lz = ((iz + 0.5) / nz - 0.5) * d;
      kit.reserve({ x: x + lx * cs + lz * sn, z: z - lx * sn + lz * cs, r });
    }
  }
}
const inPoly = (pts, x, z) => {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const zi = pts[i][1], zj = pts[j][1];
    if ((zi > z) !== (zj > z) && x < (pts[j][0] - pts[i][0]) * (z - zi) / (zj - zi) + pts[i][0]) inside = !inside;
  }
  return inside;
};
const edgeDist = (pts, x, z) => {
  let m = Infinity;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const ax = pts[j][0], az = pts[j][1], bx = pts[i][0] - ax, bz = pts[i][1] - az, l2 = bx * bx + bz * bz || 1;
    let t = ((x - ax) * bx + (z - az) * bz) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t;
    m = Math.min(m, Math.hypot(x - ax - bx * t, z - az - bz * t));
  }
  return m;
};

// the Rock: plateau about 60 m above the sea, south of La Rascasse
const ROCK = [[-540, 560], [-480, 500], [-330, 486], [-200, 492], [-40, 470], [100, 462], [185, 474], [218, 540], [160, 640], [70, 705], [-60, 728], [-250, 768], [-400, 748], [-530, 660]];
const ROCK_H = 56;
const rockY = (x, z) => inPoly(ROCK, x, z) ? ROCK_H * s01(edgeDist(ROCK, x, z) / 62) : 0;

export default {
  id: 'monaco',
  sources: [
    { what: 'OpenStreetMap: Port Hercule quays, Casino, Hotel de Paris, Cafe de Paris, Fairmont, Stade Nautique Rainier III, Yacht Club, Palais Princier, cathedral, Musee Oceanographique', url: 'https://www.openstreetmap.org/#map=16/43.7370/7.4250' },
    { what: 'Esri World Imagery (satellite) with the game track drawn on it: harbour outline, piers, breakwater, Casino square footprints', url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer' },
    { what: 'Circuit de Monaco: corner names, Fairmont hairpin, tunnel, swimming pool section', url: 'https://en.wikipedia.org/wiki/Circuit_de_Monaco' },
    { what: 'Port Hercule: semi-floating breakwater (digue) with the cruise berth, Quai Rainier III', url: 'https://en.wikipedia.org/wiki/Port_Hercules' },
    { what: 'Monte Carlo Casino (Garnier, twin towers, copper roofs)', url: 'https://en.wikipedia.org/wiki/Monte_Carlo_Casino' },
    { what: 'Tour Odeon (170 m) and Le Millefiori (111 m) on the hillside', url: 'https://en.wikipedia.org/wiki/Tour_Od%C3%A9on' },
    { what: 'Formula 1 circuit page for onboard reference', url: 'https://www.formula1.com/en/racing/2025/monaco' },
  ],

  config: env => {
    const { path } = env, quay = [], p = {};
    // west quay: the pool section itself (the water keeps `margin` metres off the walls)
    for (let s = 2330; s <= 2880; s += 22) { path.toWorld(s, 0, p); quay.push([p.x, p.z]); }
    const sea = [
      ...quay,
      // south quay, Quai Rainier III block, coast round the Rock
      [-168, 440], [-23, 417], [119, 389], [119, 193], [147, 186], [262, 281], [278, 308], [200, 416], [226, 470], [236, 545], [178, 652], [84, 722], [-52, 748], [-250, 790], [-410, 772], [-560, 690], [-760, 760],
      [-760, 1500], [1600, 1500], [1600, -1500],
      // Mareterra and Larvotto, then down the coast past the Fairmont to the north quay
      [575, -1500], [600, -760], [630, -650], [620, -520], [560, -400], [480, -345], [388, -350], [372, -300], [353, -240], [338, -194], [318, -140], [296, -104], [262, -85], [140, -52], [88, -55], [31, -38], [-91, -11], [-270, -2],
    ];
    return {
      water: { mode: 'poly', points: sea, margin: 8, edge: 7, quay: true },
      yachts: false, stands: false,
      margin: 820,
      terrain: (x, z) => rockY(x, z),
      // the north face of the Rock is wooded, the top is the old town
      treeMask: (x, z) => (inPoly(ROCK, x, z) && z < 545 && rockY(x, z) < ROCK_H * 0.93 ? 1 : 0),
    };
  },

  build(ctx) {
    const { kit, quality, rng, groundY, scn, behindWall, path } = ctx;
    const PI = Math.PI, L = path.length, low = quality === 'low', hi = quality === 'high';
    const Q = low ? 0.3 : quality === 'med' ? 0.55 : 1;
    const wy = scn.waterY;
    const mMetal = matOf(kit, 'metal'), mGlass = matOf(kit, 'glass');
    const frame = (x, z, rot) => (lx, lz) => [x + lx * Math.cos(rot) + lz * Math.sin(rot), z - lx * Math.sin(rot) + lz * Math.cos(rot)];
    const headingOf = (dx, dz) => Math.atan2(dx, dz);

    // Local architectural helper: classic Belle Epoque / Riviera balustrade row along a local-frame segment
    const balustrade = (F, x0, z0, x1, z1, yBase, h = 1.05, col = '#ede2c9', capCol = '#f5eedc', step = 3.2) => {
      if (low) return;
      const p0 = F(x0, z0), p1 = F(x1, z1), dx = p1[0] - p0[0], dz = p1[1] - p0[1], dist = Math.hypot(dx, dz);
      if (dist < 1.2) return;
      const rot = headingOf(dx, dz), mx = (p0[0] + p1[0]) / 2, mz = (p0[1] + p1[1]) / 2;
      kit.box({ x: mx, y: yBase, z: mz, w: 0.42, d: dist, h: 0.22, rot, color: col, reserve: false });
      kit.box({ x: mx, y: yBase + h - 0.18, z: mz, w: 0.52, d: dist + 0.12, h: 0.2, rot, color: capCol, reserve: false });
      const n = Math.max(2, Math.round(dist / (hi ? step : step * 1.6)));
      for (let i = 0; i <= n; i++) {
        const f = i / n;
        kit.box({ x: p0[0] + dx * f, y: yBase + 0.22, z: p0[1] + dz * f, w: 0.34, d: 0.34, h: h - 0.4, rot, color: col, reserve: false });
      }
    };

    // Sculpted Belle Epoque / Renaissance cupola tower (square shaft, pilasters, arched openings, cornice, ribbed dome, lantern)
    const belleTower = (x, z, yBase, rot, { w = 6.6, h = 27.5, domeR = 3.8, domeH = 5.6, spireH = 4.6, stone = '#f3e9d2', trim = '#dfd1b2', copper = '#6fa896' } = {}) => {
      const F = frame(x, z, rot);
      kit.building({ style: 'stone', x, z, w, d: w, h, y: yBase, rot, color: stone, roof: 'none', reserve: false });
      // Molded cornice collar & attic pedestal
      kit.box({ x, z, y: yBase + h - 0.4, w: w + 1.1, d: w + 1.1, h: 0.9, rot, color: trim, reserve: false });
      kit.box({ x, z, y: yBase + h + 0.5, w: w + 1.5, d: w + 1.5, h: 1.0, rot, color: stone, reserve: false });
      if (!low) {
        // Corner quoined pilasters & upper arched belfry niches on all 4 faces
        const hw = w * 0.5;
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
          const p = F(sx * (hw + 0.08), sz * (hw + 0.08));
          kit.box({ x: p[0], z: p[1], y: yBase, w: 0.85, d: 0.85, h: h + 0.4, rot, color: '#f7f0de', reserve: false });
        }
        // Horizontal stone belt course mid-height
        kit.box({ x, z, y: yBase + h * 0.54, w: w + 0.6, d: w + 0.6, h: 0.55, rot, color: trim, reserve: false });
        // Recessed glazed belfry niches near top of tower
        for (const s of [-1, 1]) {
          const pf = F(0, s * (hw + 0.08)), ps = F(s * (hw + 0.08), 0);
          kit.box({ x: pf[0], z: pf[1], y: yBase + h - 6.2, w: w * 0.44, d: 0.35, h: 4.4, rot, color: '#2b3944', mat: mGlass, reserve: false });
          kit.box({ x: ps[0], z: ps[1], y: yBase + h - 6.2, w: 0.35, d: w * 0.44, h: 4.4, rot, color: '#2b3944', mat: mGlass, reserve: false });
        }
        // Ribbed verdigris copper cupola via landmark-kit geodesicDome
        geodesicDome(kit, {
          x, y: yBase + h + 1.4, z, r: domeR, h: domeH, drumH: 1.1,
          shellColor: copper, shellMat: 'metal', ribColor: '#487467', ribMat: 'metal',
          drumColor: stone, diagrid: false, rings: 2, ribs: hi ? 8 : 6, oculus: false, lit: 0.4,
        });
        // Lantern finial & gilded pinnacle
        const topY = yBase + h + 1.4 + 1.1 + domeH;
        kit.cylinder({ x, z, y: topY - 0.3, r: domeR * 0.28, rTop: domeR * 0.24, h: 1.5, sides: 8, color: stone, reserve: false });
        kit.cylinder({ x, z, y: topY + 1.1, r: domeR * 0.3, rTop: 0.12, h: spireH, sides: 8, color: copper, mat: mMetal, reserve: false });
        kit.dome({ x, z, y: topY + 1.0 + spireH, r: 0.42, h: 0.42, cut: 1.8, sides: 8, rings: 3, color: '#d8b45c', mat: mMetal, reserve: false });
      } else {
        kit.dome({ x, z, y: yBase + h + 1.4, r: domeR, h: domeH, color: copper, sides: 8, rings: 4, reserve: false });
        kit.cylinder({ x, z, y: yBase + h + 1.4 + domeH - 0.4, r: 0.75, rTop: 0.1, h: spireH, color: copper, sides: 6, reserve: false });
      }
    };

    // ---------------------------------------------------------------- harbour: piers, pontoons, breakwater
    const CONC = '#cfc9bb';
    const rectGap = (x, z, w, d, rot) => {
      const c = Math.cos(rot), sn = Math.sin(rot), nw = Math.ceil(w / 2.5), nd = Math.ceil(d / 2.5); let m = 1e9;
      const P = (lx, lz) => { const g = kit.trackGap(x + lx * c + lz * sn, z - lx * sn + lz * c); if (g < m) m = g; };
      for (let i = 0; i <= nw; i++) { P(-w / 2 + w * i / nw, -d / 2); P(-w / 2 + w * i / nw, d / 2); }
      for (let i = 1; i < nd; i++) { P(-w / 2, -d / 2 + d * i / nd); P(w / 2, -d / 2 + d * i / nd); }
      P(0, 0);
      return m;
    };
    const pier = (a, b, w, o = {}) => {
      const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz), nx = -dz / l * w / 2, nz = dx / l * w / 2;
      kit.extrude({ points: [[a[0] + nx, a[1] + nz], [b[0] + nx, b[1] + nz], [b[0] - nx, b[1] - nz], [a[0] - nx, a[1] - nz]], y: wy - 3, h: 3 + (o.top || 1.5), color: o.color || CONC, topColor: o.topColor || '#d9d4c8' });
    };

    // Sleek sculpted Riviera harbour yachts along piers & pontoons
    const YACHT_HULLS = ['#f6f6f4', '#f2f3f5', '#eceae4', '#d8dde3'];
    const moor = (a, b, side, n, l0, l1, navyP = 0.15) => {
      const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz), nx = dz / l * side, nz = -dx / l * side;
      n = Math.max(1, Math.round(n * Q));
      for (let i = 0; i < n; i++) {
        const f = (i + 0.5) / n, len = l0 + rng() * (l1 - l0);
        const qx = a[0] + dx*f, qz = a[1] + dz*f;
        const rot = headingOf(nx, nz) + (rng() - 0.5) * 0.05, navy = rng() < navyP;
        // Keep vessel colour selection tied to the nominal berth, not the
        // water-side setback: otherwise moving a hull reshuffles the city.
        const berth = len*.5 + 1.5;
        const clear = rectGap(qx + nx*berth, qz + nz*berth, len*.22 + 1, len + 1, rot) >= 2.5;
        const tint = clear && !low && len >= 20 ? rng() : 0;
        const off = len*.51 + (len < 24 ? 2.25 : 10.5);
        const x = qx + nx*off, z = qz + nz*off;
        if (rectGap(x, z, len * 0.22 + 1, len + 1, rot) < 2.5) continue;
        if (low || len < 20) {
          kit.yacht({ x, z, len, rot, navy });
        } else {
          sculptedYacht(kit, {
            x, z, y: wy, len, rot, navy,
            hullColor: YACHT_HULLS[Math.floor(tint * YACHT_HULLS.length)],
            stripeColor: navy ? '#c8a65a' : '#1b2d4a',
            lit: 0.5,
          });
        }
      }
    };

    // Semi-floating breakwater (Digue) with sea wall, parapet, promenade bollards, and Port Hercule lighthouse
    const dA = [262, 292], dB = [495, 24];
    pier(dA, dB, 28, { top: 4.2, color: '#c4beb0', topColor: '#bdb8ad' });
    const dh = headingOf(dB[0] - dA[0], dB[1] - dA[1]), DF = frame((dA[0] + dB[0]) / 2, (dA[1] + dB[1]) / 2, dh);
    kit.box({ x: DF(6, 0)[0], z: DF(6, 0)[1], w: 9, d: 300, h: 4.5, y: wy + 4.2, rot: dh, color: '#e4dfd2', topColor: '#d4cfc2', reserve: false });
    if (!low) {
      // Breakwater sea-wall parapet coping, curved outer wave-deflector ledge, and mooring bollards
      const sw = DF(9.8, 0);
      kit.box({ x: sw[0], z: sw[1], w: 1.6, d: 300, h: 1.4, y: wy + 8.6, rot: dh, color: '#eee9dc', reserve: false });
      for (let dz = -130; dz <= 130; dz += 26) {
        const bp = DF(-11.5, dz);
        kit.cylinder({ x: bp[0], z: bp[1], y: wy + 4.2, r: 0.55, rTop: 0.68, h: 1.05, sides: 8, color: '#3b4048', mat: mMetal, reserve: false });
      }
    }
    // Port Hercule Breakwater Lighthouse (tapered shaft, cantilevered gallery, glazed lantern, red cupola)
    {
      const t = DF(0, 172), ly = wy + 4.2;
      kit.cylinder({ x: t[0], z: t[1], r: 3.1, rTop: 2.5, h: 2.6, y: ly, sides: low ? 8 : 12, color: '#d4cfc2', reserve: false });
      kit.cylinder({ x: t[0], z: t[1], r: 2.3, rTop: 1.65, h: 11.2, y: ly + 2.6, sides: low ? 8 : 14, color: '#f4f2ec', reserve: false });
      if (!low) {
        kit.cylinder({ x: t[0], z: t[1], r: 2.55, rTop: 2.55, h: 0.55, y: ly + 13.7, sides: 14, color: '#c42b23', reserve: false });
        kit.cylinder({ x: t[0], z: t[1], r: 2.45, rTop: 2.45, h: 0.9, y: ly + 14.25, sides: 14, color: '#d8dce0', mat: mMetal, cap: false, reserve: false });
        kit.cylinder({ x: t[0], z: t[1], r: 1.45, rTop: 1.45, h: 2.2, y: ly + 14.25, sides: 12, color: '#6ba8c8', mat: mGlass, lit: 0.85, reserve: false });
        kit.dome({ x: t[0], z: t[1], y: ly + 16.4, r: 1.68, h: 2.2, sides: 12, rings: 5, color: '#b3261e', mat: mMetal, reserve: false });
        kit.cylinder({ x: t[0], z: t[1], y: ly + 18.5, r: 0.14, rTop: 0.05, h: 2.2, sides: 6, color: '#d8dce0', mat: mMetal, reserve: false });
      } else {
        kit.cylinder({ x: t[0], z: t[1], r: 2.3, rTop: 0.2, h: 3, y: ly + 13.8, sides: 8, color: '#b3261e', reserve: false });
      }
    }

    // ---------------------------------------------------------------- Cruise Ship alongside Digue breakwater
    {
      const c = DF(-33, -10), SL = 205, SB = 28, y0 = wy - 0.6;
      const S = frame(c[0], c[1], dh), { pt } = localFrame(c[0], y0, c[1], dh);

      // Sculpted lower dark navy boot hull + flared clipper bow & rounded amphitheatre stern
      const hullPts = (kLen, kBeam) => [
        [-SB * 0.34 * kBeam, -SL * 0.49 * kLen],
        [SB * 0.34 * kBeam, -SL * 0.49 * kLen],
        [SB * 0.50 * kBeam, -SL * 0.37 * kLen],
        [SB * 0.50 * kBeam, SL * 0.25 * kLen],
        [SB * 0.41 * kBeam, SL * 0.38 * kLen],
        [SB * 0.20 * kBeam, SL * 0.46 * kLen],
        [0, SL * 0.52 * kLen],
        [-SB * 0.20 * kBeam, SL * 0.46 * kLen],
        [-SB * 0.41 * kBeam, SL * 0.38 * kLen],
        [-SB * 0.50 * kBeam, SL * 0.25 * kLen],
        [-SB * 0.50 * kBeam, -SL * 0.37 * kLen],
      ].map(([lx, lz]) => S(lx, lz));

      // Dark navy waterline boot-top + lower hull + white upper sheer flare
      kit.extrude({ points: hullPts(0.97, 0.96), y: y0, h: 4.4, color: '#1a2f56', topColor: '#243c69', reserve: false });
      kit.extrude({ points: hullPts(1.0, 1.0), y: y0 + 4.3, h: 8.8, color: '#f3f4f6', topColor: '#d9d5ca', reserve: false });

      if (!low) {
        // Red anti-fouling waterline boot stripe & sculpted navy accent sheer ribbon
        kit.extrude({ points: hullPts(0.985, 0.975), y: y0 + 0.3, h: 1.0, color: '#8f2520', cap: false, reserve: false });
        kit.extrude({ points: hullPts(1.004, 1.004), y: y0 + 11.4, h: 1.05, color: '#1f3b6e', cap: false, reserve: false });
        // Recessed lower hull porthole glass gallery & forward bow mooring deck coaming
        kit.box({ x: c[0], z: c[1], y: y0 + 8.6, w: SB + 0.16, d: SL * 0.58, h: 1.25, rot: dh, color: '#1b2b3d', mat: mGlass, reserve: false });
        const fDeck = S(0, SL * 0.39);
        kit.box({ x: fDeck[0], z: fDeck[1], y: y0 + 13.1, w: SB * 0.44, d: SL * 0.12, h: 0.7, rot: dh, color: '#c4ab80', reserve: false });
        // Promenade deck with rows of bright orange-and-white tender lifeboats under white davits on both flanks
        const promY = y0 + 13.1;
        kit.box({ x: c[0], z: c[1], y: promY, w: SB - 3.2, d: SL * 0.76, h: 3.1, rot: dh, color: '#243444', mat: mGlass, reserve: false });
        kit.box({ x: c[0], z: c[1], y: promY + 3.0, w: SB + 0.4, d: SL * 0.78, h: 0.55, rot: dh, color: '#f7f8fa', reserve: false });
        const boatStep = hi ? 13 : 19;
        for (const sx of [-1, 1]) {
          for (let lz = -SL * 0.28; lz <= SL * 0.24; lz += boatStep) {
            const bp = S(sx * (SB * 0.5 - 1.15), lz);
            kit.box({ x: bp[0], z: bp[1], y: promY + 0.55, w: 2.3, d: 8.6, h: 1.05, rot: dh, color: '#e4621d', reserve: false });
            kit.box({ x: bp[0], z: bp[1], y: promY + 1.6, w: 2.1, d: 7.4, h: 0.85, rot: dh, color: '#f5f6f8', reserve: false });
          }
        }
      }

      // Tiered balcony cabin superstructure decks (6 decks on med/high, 4 on low)
      const nDecks = low ? 4 : 6;
      const baseDeckY = low ? y0 + 13.0 : y0 + 16.5;
      const deckH = 2.85;
      for (let k = 0; k < nDecks; k++) {
        const dLen = SL * (0.74 - k * 0.048);
        const zOff = -SL * 0.045 - k * 1.9;
        const dW = SB - 1.2 - k * 0.95;
        const q = S(0, zOff), dy = baseDeckY + k * deckH;
        // Recessed glazed cabin wall core
        kit.box({ x: q[0], z: q[1], y: dy + 0.45, w: dW - 1.1, d: dLen - 2.0, h: deckH - 0.6, rot: dh, color: '#1c2d3f', mat: mGlass, lit: 0.65, reserve: false });
        // Crisp white cantilevered balcony floor spandrel & solid white forward/aft sculpted cowls
        kit.box({ x: q[0], z: q[1], y: dy, w: dW + 0.5, d: dLen, h: 0.55, rot: dh, color: '#f8f9fb', reserve: false });
        kit.box({ x: q[0], z: q[1], y: dy + 0.55, w: dW + 0.35, d: dLen - 0.6, h: 0.72, rot: dh, color: '#dfe5ec', mat: mGlass, reserve: false });
        // Stepped white terraced stern & swept bow bulkhead ends
        const aft = S(0, zOff - dLen * 0.49), fwd = S(0, zOff + dLen * 0.48);
        kit.box({ x: aft[0], z: aft[1], y: dy + 0.4, w: dW - 0.6, d: 2.2, h: deckH - 0.4, rot: dh, color: '#f2f3f5', reserve: false });
        kit.box({ x: fwd[0], z: fwd[1], y: dy + 0.4, w: dW - 1.2, d: 3.4, h: deckH - 0.4, rot: dh, color: '#f4f5f7', reserve: false });
        // Rhythmic vertical balcony partition mullions on high tier so staterooms read crisp up close
        if (hi && k < 5) {
          const span = dLen * 0.44;
          for (const sx of [-1, 1]) {
            for (let lz = -span; lz <= span; lz += 11.5) {
              const mp = S(sx * (dW * 0.5 - 0.15), zOff + lz);
              kit.box({ x: mp[0], z: mp[1], y: dy + 0.5, w: 0.85, d: 0.24, h: deckH - 0.5, rot: dh, color: '#eceef2', reserve: false });
            }
          }
        }
      }

      const lidoY = baseDeckY + nDecks * deckH;
      // Wide cantilevered Navigation Bridge & Bridge Wings projecting cleanly past the hull beam!
      {
        const brY = baseDeckY + (nDecks - 2) * deckH, brZ = SL * 0.27;
        const bp = S(0, brZ);
        kit.box({ x: bp[0], z: bp[1], y: brY, w: SB + 7.6, d: 6.4, h: 2.9, rot: dh, color: '#f6f7f9', reserve: false });
        const bg = S(0, brZ + 2.4);
        kit.box({ x: bg[0], z: bg[1], y: brY + 0.85, w: SB + 7.2, d: 2.2, h: 1.35, rot: dh, color: '#162535', mat: mGlass, lit: 0.7, reserve: false });
        if (!low) {
          for (const sx of [-1, 1]) {
            kit.beam({ from: pt(sx * (SB * 0.44), brY - y0 - 2.6, brZ), to: pt(sx * (SB * 0.5 + 3.4), brY - y0 + 0.1, brZ), thick: 0.55, color: '#eceef2' });
          }
        }
      }

      // Lido Sun Deck: turquoise pool basin, teak deck surround, arched magrodome canopy, sculpted winged funnel & lattice mast
      if (!low) {
        const sunP = S(0, -SL * 0.08);
        kit.box({ x: sunP[0], z: sunP[1], y: lidoY, w: SB - 6.6, d: SL * 0.46, h: 0.45, rot: dh, color: '#c7a474', reserve: false });
        const poolP = S(0, SL * 0.02);
        kit.box({ x: poolP[0], z: poolP[1], y: lidoY + 0.35, w: 9.2, d: 24, h: 0.35, rot: dh, color: '#2cb6dc', mat: mGlass, lit: 0.5, reserve: false });
        // Glazed magrodome skylight canopy ribs over the midship pool
        for (let lz = -10; lz <= 10; lz += 5) {
          const ap = S(0, SL * 0.02 + lz);
          kit.arch({ x: ap[0], z: ap[1], y: lidoY + 0.4, span: 15.5, rise: 4.8, thick: 0.45, depth: 0.55, rot: dh, color: '#eef1f5', mat: mMetal });
        }
        // Forward twin-stay radar mast & twin satcom radomes
        const mZ = SL * 0.21;
        kit.beam({ from: pt(-3.2, lidoY - y0, mZ - 2), to: pt(-0.8, lidoY - y0 + 13.5, mZ - 5.5), thick: 0.65, color: '#f3f4f6', mat: mMetal });
        kit.beam({ from: pt(3.2, lidoY - y0, mZ - 2), to: pt(0.8, lidoY - y0 + 13.5, mZ - 5.5), thick: 0.65, color: '#f3f4f6', mat: mMetal });
        kit.beam({ from: pt(-5.5, lidoY - y0 + 9.5, mZ - 4.4), to: pt(5.5, lidoY - y0 + 9.5, mZ - 4.4), thick: 0.35, color: '#dfe3e8', mat: mMetal });
        kit.beam({ from: pt(0, lidoY - y0 + 13.2, mZ - 5.5), to: pt(0, lidoY - y0 + 21, mZ - 6.8), thick: 0.25, color: '#dfe3e8', mat: mMetal });
        for (const sx of [-4.2, 4.2]) {
          const dp = S(sx, mZ - 11);
          kit.dome({ x: dp[0], z: dp[1], y: lidoY + 0.5, r: 2.1, h: 2.1, cut: 1.6, sides: 10, rings: 5, color: '#f5f6f8', reserve: false });
        }
      }
      // Sculpted aerodynamic winged cruise funnel
      {
        const fZ = -SL * 0.16, f0 = S(0, fZ), f1 = S(0, fZ - 2.6);
        kit.box({ x: f0[0], z: f0[1], y: lidoY, w: 9.2, d: 18, h: 3.4, rot: dh, color: '#f2f3f5', reserve: false });
        kit.box({ x: f1[0], z: f1[1], y: lidoY + 3.2, w: 7.8, d: 13.5, h: 8.6, rot: dh, color: '#1b386c', reserve: false });
        kit.box({ x: f1[0], z: f1[1], y: lidoY + 9.6, w: 8.4, d: 14.2, h: 1.4, rot: dh, color: '#c83428', reserve: false });
        if (!low) {
          // Winged funnel fin tips & twin stainless exhaust pipes
          const wf = S(0, fZ - 3.4);
          kit.box({ x: wf[0], z: wf[1], y: lidoY + 10.9, w: 16.5, d: 5.2, h: 0.9, rot: dh, color: '#1b386c', reserve: false });
          for (const sx of [-1.8, 1.8]) {
            const ep = S(sx, fZ - 3.6);
            kit.cylinder({ x: ep[0], z: ep[1], y: lidoY + 11.4, r: 1.05, rTop: 0.95, h: 2.2, sides: 10, color: '#464d56', mat: mMetal, reserve: false });
          }
        }
      }
    }

    // Jetee Lucciana (short eastern jetty by the Yacht Club)
    pier([291, -104], [336, 37], 24, { top: 2.2 }); moor([296, -70], [330, 30], +1, 5, 30, 46);
    // Two concrete piers from the north quay
    pier([-91, -14], [-70, 84], 9); pier([-98, 84], [-44, 92], 9);
    moor([-90, 2], [-72, 78], +1, 5, 24, 34); moor([-90, 2], [-72, 78], -1, 5, 22, 32);
    pier([88, -58], [110, 98], 20); pier([64, 90], [154, 100], 22);
    moor([92, -30], [108, 76], +1, 4, 40, 62, 0.4); moor([92, -30], [108, 76], -1, 4, 36, 55, 0.3);
    // North quay: the biggest boats
    moor([-250, -1], [-108, -8], -1, 7, 34, 50, 0.3); moor([-62, -14], [70, -44], -1, 5, 30, 44); moor([126, -50], [258, -82], -1, 5, 45, 70, 0.4);
    // Floating pontoons with smaller boats
    const pontoon = (a, b, n, l0 = 11, l1 = 19) => { pier(a, b, 3.2, { top: 0.6, color: '#b9b4a6', topColor: '#c9b28a' }); moor(a, b, +1, n, l0, l1); moor(a, b, -1, n, l0, l1); };
    pontoon([-214, 66], [-204, 196], 9, 14, 24); pontoon([-216, 236], [-200, 378], 10);
    pontoon([-150, 418], [-158, 300], 8); pontoon([-64, 410], [-72, 318], 7); pontoon([-16, 404], [-24, 316], 7); pontoon([40, 396], [33, 322], 6, 14, 22); pontoon([90, 388], [84, 326], 5, 14, 22);
    // West quay and the pool section
    for (const [s0, s1, n] of [[2410, 2500, 6], [2560, 2640, 5], [2710, 2790, 5]]) { const a = behindWall(s0, 'L', 15), b = behindWall(s1, 'L', 15); moor([a.x, a.z], [b.x, b.z], +1, n, 12, 20); }
    moor([-140, 428], [100, 394], +1, 9, 16, 28);
    // Hero superyachts at anchor outside Port Hercule
    for (const [x, z, len, r] of [[560, 180, 62, 2.2], [640, -120, 46, 0.6], [520, 420, 38, 4], [700, 330, 54, 1.1], [430, -230, 32, 2.6]]) {
      if (low) kit.yacht({ x, z, len, rot: r, navy: len > 50 });
      else sculptedYacht(kit, { x, z, y: wy, len, rot: r, navy: len > 50, lit: 0.55 });
    }

    // ---------------------------------------------------------------- swimming pool (Stade Nautique Rainier III)
    {
      const px = -309, pz = 224, y = groundY(px, pz) + 0.1;
      kit.reserve({ x: px, z: pz, w: 30, d: 66 });
      kit.decal({ x: px, z: pz, w: 28, d: 62, color: '#e6e1d4' });
      kit.decal({ points: [[px - 10.5, pz - 25], [px + 10.5, pz - 25], [px + 10.5, pz + 25], [px - 10.5, pz + 25]], color: '#24b4dc', lift: 0.2 });
      for (let i = 1; i < 8; i++) kit.decal({ x: px - 10.5 + i * 2.625, z: pz, w: 0.22, d: 49, color: '#1366a0', lift: 0.26 });

      if (!low) {
        // Raised pale travertine pool coping rim around the 50 m Olympic basin
        for (const sx of [-11.1, 11.1]) kit.box({ x: px + sx, z: pz, y, w: 1.2, d: 52.4, h: 0.38, color: '#efeae0', reserve: false });
        for (const sz of [-25.6, 25.6]) kit.box({ x: px, z: pz + sz, y, w: 23.4, d: 1.2, h: 0.38, color: '#efeae0', reserve: false });
        // Starting blocks along the north & south pool walls
        for (let i = 0; i < 8; i++) {
          const bx = px - 9.18 + i * 2.625;
          kit.box({ x: bx, z: pz + 25.4, y: y + 0.38, w: 0.65, d: 0.8, h: 0.62, color: '#f6f6f4', topColor: '#256fa8', reserve: false });
          if (hi) kit.box({ x: bx, z: pz - 25.4, y: y + 0.38, w: 0.65, d: 0.8, h: 0.62, color: '#f6f6f4', topColor: '#256fa8', reserve: false });
        }
        // Sculpted cantilevered multi-tier concrete diving tower (3m, 5m, 7.5m, 10m platforms + stair spine & handrails)
        const dz = pz - 28.2;
        kit.box({ x: px - 1.6, z: dz, y, w: 1.0, d: 2.6, h: 10.3, color: '#f2f1ec', reserve: false });
        kit.box({ x: px + 1.6, z: dz, y, w: 1.0, d: 2.6, h: 10.3, color: '#f2f1ec', reserve: false });
        kit.box({ x: px, z: dz - 0.8, y, w: 4.2, d: 0.9, h: 10.3, color: '#e6e4dc', reserve: false });
        for (const [py, pw, pd, ox] of [[3.2, 1.4, 3.6, -2.5], [5.2, 1.6, 4.2, 2.5], [7.5, 2.4, 4.6, 0], [10.1, 4.6, 5.4, 0]]) {
          kit.box({ x: px + ox, z: dz + pd * 0.45, y: y + py, w: pw, d: pd, h: 0.38, color: '#f7f7f4', topColor: '#2d7fb8', reserve: false });
          // Chrome side guardrails on upper platforms
          if (py >= 5) {
            for (const rs of [-1, 1]) {
              const rx = px + ox + rs * (pw * 0.46);
              kit.beam({ from: [rx, y + py + 0.38, dz + 0.2], to: [rx, y + py + 1.25, dz + 0.2], thick: 0.1, color: '#cfd6de', mat: mMetal });
              kit.beam({ from: [rx, y + py + 1.25, dz + 0.2], to: [rx, y + py + 1.25, dz + pd * 0.72], thick: 0.1, color: '#cfd6de', mat: mMetal });
            }
          }
        }
        // Rear diagonal access stair flights with safety stringers
        kit.beam({ from: [px - 1.4, y + 0.2, dz - 4.4], to: [px - 1.4, y + 5.3, dz - 1.0], thick: 0.36, color: '#dfddd4' });
        kit.beam({ from: [px + 1.4, y + 5.2, dz - 1.0], to: [px + 1.4, y + 10.2, dz - 1.0], thick: 0.36, color: '#dfddd4' });
        // Riviera striped poolside cabanas / sun parasols along the far east edge if clear of track
        for (let iz = -18; iz <= 18; iz += 9) {
          const ux = px - 13.8, uz = pz + iz;
          if (ctx.clearOfTrack(ux, uz, 2.2, 1.5)) {
            kit.cylinder({ x: ux, z: uz, y, r: 0.08, rTop: 0.08, h: 2.5, sides: 6, color: '#d4d8de', mat: mMetal, reserve: false });
            kit.cylinder({ x: ux, z: uz, y: y + 2.35, r: 1.75, rTop: 0.12, h: 0.72, sides: 8, color: iz % 18 === 0 ? '#f6f4ee' : '#1f649c', reserve: false });
          }
        }
      } else {
        kit.box({ x: px, z: pz - 28, w: 5, d: 2, h: 10, y, color: '#f2f2f2', reserve: false });
        kit.box({ x: px, z: pz - 26.2, w: 5, d: 4.5, h: 0.5, y: y + 9.5, color: '#f2f2f2', reserve: false });
      }
    }

    // ---------------------------------------------------------------- Casino square (Monte Carlo Casino, Hotel de Paris, Cafe de Paris)
    const C0 = [186, -322];
    const HOTEL = [];
    {
      // Casino de Monte-Carlo: Belle Epoque Garnier masterpiece facing NW onto Place du Casino
      const R = -2.10, C = C0, F = frame(C[0], C[1], R), STONE = '#efe3c8', LIGHT = '#f6eedc', TRIM = '#dfd1b2', COPPER = '#6fa896';
      const podium = (x, z, w, d, rot, y, color) => { const lo = kit.groundRange(x, z, w, d, rot).lo; if (lo < y - 0.5) kit.box({ x, z, w: w + 3, d: d + 3, h: y - lo + 2, y: lo - 2, rot, color, reserve: false }); };
      const y = ctx.trackSide(800).y;
      podium(C[0], C[1], 96, 60, R, y, '#d9ccb0');
      kit.reserve({ x: C[0], z: C[1], w: 96, d: 60, rot: R });

      // Main Casino Beaux-Arts body with recessed copper mansard roof & projecting side wing pavilions
      kit.building({ style: 'stone', x: C[0], z: C[1], w: 92, d: 42, h: 17.2, rot: R, color: STONE, roof: 'hip', roofColor: COPPER, y });
      // Projecting Belle Epoque central avant-corps portico (front facade onto Place du Casino)
      let q = F(0, 24);
      kit.building({ style: 'stone', x: q[0], z: q[1], w: 30, d: 8.6, h: 21.2, y, rot: R, color: LIGHT, roof: 'none', reserve: false });
      kit.roof({ x: q[0], y: y + 21.2, z: q[1], w: 31, d: 9.2, rot: R, kind: 'hip', color: COPPER, rise: 4.4 });

      // Iconic twin front tourelles & rear Salle Garnier twin domes
      for (const sx of [-1, 1]) {
        q = F(sx * 13.4, 27.2);
        belleTower(q[0], q[1], y, R, { w: 6.6, h: 27.3, domeR: 3.8, domeH: 5.6, spireH: 4.8, stone: LIGHT, trim: TRIM, copper: COPPER });
        q = F(sx * 26, -22);
        belleTower(q[0], q[1], y, R, { w: 7.2, h: 25.6, domeR: 4.1, domeH: 6.0, spireH: 4.0, stone: STONE, trim: TRIM, copper: COPPER });
      }

      if (!low) {
        // Grand projecting Corinthian colonnade across the central front facade + pediment crown
        const entY = y + 17.6;
        // Stepped approach limestone staircase at base of portico
        for (let st = 0; st < 3; st++) {
          const sp = F(0, 29.2 + st * 0.9);
          kit.box({ x: sp[0], z: sp[1], y: y + (2 - st) * 0.32, w: 22 + st * 2.2, d: 1.0, h: 0.34, rot: R, color: '#e5dac2', reserve: false });
        }
        // Deep recessed arched triple entrance portal & tall glazed Belle Epoque arched windows
        for (const lx of [-5.8, 0, 5.8]) {
          const ep = F(lx, 28.45);
          kit.box({ x: ep[0], z: ep[1], y: y + 1.0, w: 3.6, d: 0.65, h: 5.8, rot: R, color: '#24313a', mat: mGlass, lit: 0.7, reserve: false });
          kit.arch({ x: ep[0], z: ep[1], y: y + 6.7, span: 3.8, rise: 1.9, thick: 0.55, depth: 0.9, rot: R, color: LIGHT });
          // Upper grand piano-nobile arched tall windows
          kit.box({ x: ep[0], z: ep[1], y: y + 10.6, w: 3.4, d: 0.65, h: 6.2, rot: R, color: '#293a48', mat: mGlass, lit: 0.65, reserve: false });
          kit.arch({ x: ep[0], z: ep[1], y: y + 16.7, span: 3.6, rise: 1.6, thick: 0.5, depth: 0.85, rot: R, color: LIGHT });
        }
        // 6 Fluted Corinthian facade columns with bases & capitals framing the portals
        for (const lx of [-9.4, -3.1, 3.1, 9.4]) {
          const cp = F(lx, 28.85);
          kit.box({ x: cp[0], z: cp[1], y: y + 1.0, w: 1.3, d: 1.3, h: 1.1, rot: R, color: TRIM, reserve: false });
          kit.cylinder({ x: cp[0], z: cp[1], y: y + 2.1, r: 0.48, rTop: 0.42, h: 15.2, sides: 10, color: '#faf3e3', reserve: false });
          kit.box({ x: cp[0], z: cp[1], y: y + 17.2, w: 1.35, d: 1.35, h: 0.75, rot: R, color: '#e6d8b8', reserve: false });
        }
        // Classical projecting entablature cornice & sculpted triangular pediment with gilded crest
        const pedP = F(0, 28.8);
        kit.box({ x: pedP[0], z: pedP[1], y: entY, w: 23.6, d: 1.8, h: 1.1, rot: R, color: LIGHT, reserve: false });
        kit.box({ x: pedP[0], z: pedP[1], y: entY + 1.1, w: 24.4, d: 2.2, h: 0.65, rot: R, color: '#faf4e6', reserve: false });
        kit.roof({ x: pedP[0], y: entY + 1.75, z: pedP[1], w: 22.8, d: 2.4, rot: R, kind: 'gable', color: TRIM, rise: 3.4 });
        // Ornate Belle Epoque glass-and-iron arched marquee porte-cochere over entrance steps
        const mq = F(0, 30.8);
        kit.box({ x: mq[0], z: mq[1], y: y + 5.5, w: 17.2, d: 5.0, h: 0.32, rot: R, color: '#394f47', mat: mMetal, reserve: false });
        kit.box({ x: mq[0], z: mq[1], y: y + 5.82, w: 16.0, d: 4.1, h: 0.22, rot: R, color: '#7ea8b4', mat: mGlass, lit: 0.65, reserve: false });
        if (kit.night) kit.box({ x: mq[0], z: mq[1], y: y + 5.32, w: 14.4, d: 3.2, h: 0.14, rot: R, color: '#ffdf9e', mat: 'emis', reserve: false });
        for (const lx of [-7.6, -2.5, 2.5, 7.6]) {
          const pp = F(lx, 32.8);
          kit.cylinder({ x: pp[0], z: pp[1], y: y + 0.3, r: 0.16, rTop: 0.14, h: 5.2, sides: 8, color: '#344740', mat: mMetal, reserve: false });
        }
        // Side wing cornice ledges, projecting corner pavilions, pilaster bays, and rooftop stone balustrades
        for (const sx of [-1, 1]) {
          const wp = F(sx * 39, 1.5);
          kit.building({ style: 'stone', x: wp[0], z: wp[1], w: 14, d: 45, h: 18.6, y, rot: R, color: LIGHT, roof: 'hip', roofColor: COPPER, reserve: false });
          // Standing-seam mansard cornice & classical pilasters along main side facade
          for (const lx of [sx * 20, sx * 25.5, sx * 31, sx * 36.5, sx * 42]) {
            const pil = F(lx, 21.35);
            kit.box({ x: pil[0], z: pil[1], y: y + 0.5, w: 1.05, d: 0.65, h: 16.8, rot: R, color: '#f8f1e0', reserve: false });
          }
          // Mansard rooftop dormer bays
          if (hi) {
            for (const lx of [sx * 23, sx * 29.5]) {
              const dm = F(lx, 18.4);
              kit.box({ x: dm[0], z: dm[1], y: y + 17.5, w: 2.6, d: 2.4, h: 3.1, rot: R, color: LIGHT, reserve: false });
              kit.roof({ x: dm[0], y: y + 20.6, z: dm[1], w: 2.8, d: 2.6, rot: R, kind: 'gable', color: COPPER, rise: 1.2 });
            }
          }
        }
        balustrade(F, -45, 21.2, -17, 21.2, y + 17.2, 1.15);
        balustrade(F, 17, 21.2, 45, 21.2, y + 17.2, 1.15);
        balustrade(F, -45, -21.2, 45, -21.2, y + 17.2, 1.15);
      } else {
        q = F(0, 29.5); kit.box({ x: q[0], z: q[1], w: 16, d: 4, h: 0.5, y: y + 5.2, rot: R, color: '#3c4a44', mat: mMetal, reserve: false });
      }

      // Place du Casino: stone paving, circular manicured garden, sculpted fountain & reflective sky-mirror dish, palms
      const reach = lx => { let lz = 26; while (lz < 60 && ctx.clearOfTrack(F(lx, lz + 2)[0], F(lx, lz + 2)[1], 0.5, 1)) lz += 2; return lz; };
      const LX = [-46, -30, -15, 0, 15, 30, 42], pl = [...LX.map(lx => F(lx, 24)), ...LX.slice().reverse().map(lx => F(lx, reach(lx)))];
      kit.decal({ points: pl, color: '#e2d6bc' }); kit.reserve({ points: pl });
      q = F(2, 38);
      if (ctx.clearOfTrack(q[0], q[1], 9, 2)) {
        const fy = groundY(q[0], q[1]) + 0.1;
        kit.decal({ points: Array.from({ length: 16 }, (_, i) => [q[0] + Math.cos(i / 16 * 6.283) * 8.2, q[1] + Math.sin(i / 16 * 6.283) * 8.2]), color: '#5c9a49', lift: 0.14 });
        kit.cylinder({ x: q[0], z: q[1], r: 5.4, h: 0.55, y: fy, color: '#e7ddc6', sides: low ? 12 : 18, reserve: false });
        kit.cylinder({ x: q[0], z: q[1], r: 4.6, h: 0.62, y: fy, color: '#4ea7bd', mat: mGlass, sides: low ? 12 : 16, reserve: false });
        kit.cylinder({ x: q[0], z: q[1], r: 2.4, rTop: 2.8, h: 0.52, y: fy + 0.45, color: '#d7e0e6', mat: mMetal, sides: low ? 10 : 16, reserve: false });
      }
      for (const [lx, lz] of [[-40, 30], [-28, 30], [-16, 31], [16, 31], [28, 30], [40, 30], [-34, 42], [34, 40]]) { const t = F(lx, lz); if (ctx.clearOfTrack(t[0], t[1], 2, 2)) kit.tree(t[0], t[1], 'palm', 1.15); }

      // Hotel de Paris on the inside of Massenet: white Belle Epoque curved wings with mansard crowns, corner rotundas, canopies
      {
        const WW = 21, WD = 22, wings = [];
        for (const s of [703, 727, 750]) {
          for (let off = 3; off < 40; off += 0.5) {
            const a = behindWall(s, 'L', off + WD / 2), r = a.h - PI / 2, c = frame(a.x, a.z, r)(0, 1);
            if (rectGap(c[0], c[1], WW + 2, WD + 4, r) >= 1.5) { wings.push({ a, r }); break; }
          }
        }
        wings.forEach(({ a, r }, k) => {
          const yb = a.y, HF = frame(a.x, a.z, r), mid = k === 1;
          podium(a.x, a.z, WW - 2, WD - 2, r, yb, '#d6cdb8');
          const hb = kit.building({ style: 'hotel', x: a.x, z: a.z, w: WW, d: WD, h: 30, rot: r, color: '#f6f1e6', roof: 'hip', roofColor: '#767c84', y: yb });
          kit.reserve({ x: a.x, z: a.z, w: WW + 4, d: WD + 4, rot: r });
          HOTEL.push([a.x, a.z, WW + 4, WD + 4, r]);
          if (!mid) {
            q = HF((k ? 1 : -1) * (WW / 2 - 4.4), WD / 2 - 4.4);
            kit.cylinder({ x: q[0], z: q[1], y: hb.top, r: 4.3, h: 3.1, color: '#f2ece0', sides: low ? 10 : 14, reserve: false });
            if (!low) {
              geodesicDome(kit, { x: q[0], y: hb.top + 3.1, z: q[1], r: 4.3, h: 5.4, shellColor: '#6f7780', shellMat: 'metal', ribColor: '#98a0a8', ribMat: 'metal', diagrid: false, rings: 2, ribs: 8, oculus: false });
              kit.cylinder({ x: q[0], z: q[1], y: hb.top + 8.3, r: 0.45, rTop: 0.08, h: 2.8, sides: 8, color: '#d8b45c', mat: mMetal, reserve: false });
            } else {
              kit.dome({ x: q[0], z: q[1], y: hb.top + 3.1, r: 4.2, h: 5.2, color: '#7d8288', sides: 10, rings: 4, reserve: false });
            }
          }
          if (!low) {
            // Projecting limestone stringcourse & upper Belle Epoque terrace balustrade
            kit.box({ x: a.x, z: a.z, y: yb + 6.2, w: WW + 0.8, d: WD + 0.8, h: 0.55, rot: r, color: '#efe7d6', reserve: false });
            kit.box({ x: a.x, z: a.z, y: yb + 29.4, w: WW + 1.0, d: WD + 1.0, h: 0.75, rot: r, color: '#f4eee0', reserve: false });
            balustrade(HF, -WW * 0.48, WD * 0.48, WW * 0.48, WD * 0.48, yb + 30.1, 1.05);
          }
          // Glass and iron entrance canopy on middle wing, awnings along ground floor
          if (mid) {
            q = HF(0, WD / 2 + 1.2);
            kit.box({ x: q[0], z: q[1], w: 12.6, d: 2.6, h: 0.36, y: yb + 4.7, rot: r, color: '#374741', mat: mMetal, reserve: false });
            if (!low) kit.box({ x: q[0], z: q[1], w: 11.4, d: 2.0, h: 0.18, y: yb + 5.06, rot: r, color: '#789eaa', mat: mGlass, reserve: false });
          }
          for (const lx of mid ? [-8.4, 8.4] : [-6.4, 0, 6.4]) {
            const hw = mid ? 1.8 : 2.4, u = HF(lx - hw, WD / 2 + 0.1), v = HF(lx + hw, WD / 2 + 0.1), u2 = HF(lx - hw, WD / 2 + 1.4), v2 = HF(lx + hw, WD / 2 + 1.4);
            kit.quad({ points: [[u[0], yb + 3.6, u[1]], [v[0], yb + 3.6, v[1]], [v2[0], yb + 2.8, v2[1]], [u2[0], yb + 2.8, u2[1]]], color: '#f4f1e8', twoSided: true });
          }
        });
      }

      // Cafe de Paris on the outside of Casino corner: glazed Belle Epoque brasserie under ribbed green copper roof
      {
        const a = behindWall(912, 'L', 16), CR = a.h - PI / 2;
        if (ctx.clearOfTrack(a.x, a.z, 20, 2)) {
          kit.building({ style: 'glass', x: a.x, z: a.z, w: 44, d: 22, h: 10.2, rot: CR, color: '#e2dac8', roof: 'hip', roofColor: COPPER, y: a.y });
          if (!low) {
            const CF = frame(a.x, a.z, CR);
            kit.box({ x: a.x, z: a.z, y: a.y + 9.8, w: 45.2, d: 23.2, h: 0.7, rot: CR, color: '#f0e7d4', reserve: false });
            // Bronze brasserie terrace canopy + colonnade mullions along square-facing facade
            const cp = CF(0, 12.6);
            kit.box({ x: cp[0], z: cp[1], y: a.y + 3.8, w: 38, d: 3.4, h: 0.34, rot: CR, color: '#394d45', mat: mMetal, reserve: false });
            for (let lx = -18; lx <= 18; lx += 6) {
              const mp = CF(lx, 11.2);
              kit.box({ x: mp[0], z: mp[1], y: a.y, w: 0.55, d: 0.55, h: 9.8, rot: CR, color: '#e8dec8', reserve: false });
            }
          }
          kit.reserve({ x: a.x, z: a.z, w: 48, d: 26, rot: CR });
        }
      }

      // Hotel Hermitage above Beau Rivage
      {
        const hb = kit.building({ style: 'hotel', x: 12, z: -196, w: 84, d: 22, h: 25, rot: 0.2, color: '#f4eedd', roof: 'flat', roofColor: '#8a8f96' });
        if (!low) roofPlant(kit, { x: 12, y: hb.top, z: -196, w: 80, d: 19, rot: 0.2, parapetColor: '#ece4d0', plantColor: '#a8adb4' });
      }
      // Boulingrins gardens on the left after the square
      kit.trees({ x: 70, z: -345, r: 34, count: Math.round(26 * Q), kind: ['palm', 'broadleaf'] });
    }

    // ---------------------------------------------------------------- Fairmont Monte Carlo: outside the hairpin, over the tunnel
    {
      const R = -0.22;
      const f1 = kit.building({ style: 'hotel', x: 315, z: -326, w: 30, d: 84, h: 30, rot: R, color: '#e9e3d5', roof: 'flat', roofColor: '#b9b4a6' });
      const f2 = kit.building({ style: 'hotel', x: 286, z: -262, w: 30, d: 34, h: 22, rot: R - 0.5, color: '#e4decf', roof: 'flat', roofColor: '#b9b4a6' });
      if (!low) {
        roofPlant(kit, { x: 315, y: f1.top, z: -326, w: 28, d: 80, rot: R, parapetColor: '#e2dcca', plantColor: '#b4b8bc' });
        roofPlant(kit, { x: 286, y: f2.top, z: -262, w: 28, d: 30, rot: R - 0.5, parapetColor: '#dcd6c4', plantColor: '#b4b8bc' });
      }
    }

    // ---------------------------------------------------------------- Yacht Club de Monaco: sculptural liner terraces, diagrid ribs & stayed mast
    {
      const a = behindWall(1900, 'L', 26), b = behindWall(1770, 'L', 30);
      const cx = (a.x + b.x) / 2, cz = (a.z + b.z) / 2, rot = headingOf(b.x - a.x, b.z - a.z), YL = Math.hypot(b.x - a.x, b.z - a.z);
      const y = Math.max(groundY(cx, cz), wy + 1.5);
      const { pt } = localFrame(cx, y, cz, rot);
      const YF = frame(cx, cz, rot);
      const decks = low ? 4 : 5;
      for (let k = 0; k < decks; k++) {
        const zc = -k * 6.8, dw = 23.5 - k * 1.6, dl = YL - k * 14.5, dy = y + k * 3.9;
        const c = YF(0, zc);
        // Deep reflective nautical glazed wall
        kit.box({ x: c[0], z: c[1], w: dw, d: dl, h: 3.35, y: dy, rot, color: '#213545', mat: mGlass, lit: 0.65, reserve: false });
        // Crisp cantilevered white overhanging liner terrace deck slab + tapered soffit fascia
        kit.box({ x: c[0], z: c[1], w: dw + 6.4, d: dl + 7.2, h: 0.52, y: dy + 3.35, rot, color: '#f7f7f5', reserve: false });
        if (!low) {
          // Teak terrace floor border & glass balustrade rail along the overhanging eaves
          kit.box({ x: c[0], z: c[1], w: dw + 5.6, d: dl + 6.2, h: 0.14, y: dy + 3.86, rot, color: '#c4a678', reserve: false });
          for (const sx of [-1, 1]) {
            const rp = YF(sx * (dw * 0.5 + 2.9), zc);
            kit.box({ x: rp[0], z: rp[1], y: dy + 4.0, w: 0.14, d: dl + 5.8, h: 0.95, rot, color: '#8ab4ca', mat: mGlass, reserve: false });
          }
          // Diagonal sculptural white steel V-struts supporting the wide liner overhangs (Norman Foster signature!)
          const nStrut = Math.max(3, Math.floor(dl / 22));
          for (let i = 0; i < nStrut; i++) {
            const lz = zc - dl * 0.42 + (i + 0.5) * (dl * 0.84 / nStrut);
            for (const sx of [-1, 1]) {
              kit.beam({ from: pt(sx * (dw * 0.5), k * 3.9, lz - 3.6), to: pt(sx * (dw * 0.5 + 2.7), k * 3.9 + 3.4, lz), thick: 0.34, color: '#eef0f2', mat: mMetal });
              kit.beam({ from: pt(sx * (dw * 0.5), k * 3.9, lz + 3.6), to: pt(sx * (dw * 0.5 + 2.7), k * 3.9 + 3.4, lz), thick: 0.34, color: '#eef0f2', mat: mMetal });
            }
          }
        }
      }
      // Iconic stay-rigged sailboat observation mast with spreaders & crow's-nest platform
      const m = YF(0, -28);
      kit.cylinder({ x: m[0], z: m[1], y: y + 19, r: 0.48, rTop: 0.16, h: 27, sides: low ? 6 : 10, color: '#f3f4f6', mat: mMetal, reserve: false });
      if (!low) {
        kit.cylinder({ x: m[0], z: m[1], y: y + 32, r: 2.8, rTop: 2.5, h: 0.65, sides: 12, color: '#eef0f2', mat: mMetal, reserve: false });
        kit.beam({ from: pt(-7.5, 36.5, -28), to: pt(7.5, 36.5, -28), thick: 0.24, color: '#e4e8ec', mat: mMetal });
        kit.beam({ from: pt(-5.2, 41.0, -28), to: pt(5.2, 41.0, -28), thick: 0.2, color: '#e4e8ec', mat: mMetal });
        // Diagonal stainless shroud stays down to the top liner deck
        for (const [sx, sz] of [[-8.5, -24], [8.5, -24], [0, -8], [0, -46]]) {
          kit.beam({ from: pt(0, 44.5, -28), to: pt(sx, 19.6, sz), thick: 0.12, color: '#cfd6de', mat: mMetal });
        }
      }
      kit.reserve({ x: cx, z: cz, w: 34, d: YL + 10, rot });
      reserveRect(kit, cx, cz, 31, YL + 8, rot, 3.0);
    }

    // ---------------------------------------------------------------- Sainte-Devote chapel, behind the first corner
    {
      const x = -398, z = -92, y = groundY(x, z), rot = 0.5, SF = frame(x, z, rot);
      kit.box({ x, z, w: 9.2, d: 16.4, h: 8.2, y: y - 1, rot, color: '#efe6cf', reserve: false });
      kit.roof({ x, y: y + 7.2, z, w: 9.6, d: 16.8, rot, kind: 'gable', color: '#b5613c' });
      const t = SF(0, 9.2);
      kit.box({ x: t[0], z: t[1], w: 4.3, d: 4.3, h: 17.2, y: y - 1, rot, color: '#f3ecd9', reserve: false });
      kit.roof({ x: t[0], y: y + 16.2, z: t[1], w: 4.6, d: 4.6, rot, kind: 'hip', color: '#b5613c', rise: 3.6 });
      if (!low) {
        const door = SF(0, -8.3);
        kit.arch({ x: door[0], z: door[1], y: y + 1.8, span: 2.8, rise: 1.5, thick: 0.45, depth: 0.7, rot, color: '#e0d3b6' });
        kit.box({ x: door[0], z: door[1], y: y - 0.5, w: 2.2, d: 0.5, h: 3.1, rot, color: '#4c3424', reserve: false });
        kit.cylinder({ x: t[0], z: t[1], y: y + 19.7, r: 0.12, rTop: 0.08, h: 1.8, sides: 6, color: '#c4a65a', mat: mMetal, reserve: false });
      }
      kit.reserve({ x, z, r: 16 });
    }

    // ---------------------------------------------------------------- the Rock (Monaco-Ville): Palace, Old Town, Cathedral, Oceanographic Museum, Fort Antoine
    kit.reserve({ points: ROCK, pad: 6 });
    {
      const top = (x, z) => groundY(x, z);

      // 1) Prince's Palace (Palais Princier) — Genoese Renaissance fortified palace with machicolations, crenellations & arched loggia
      {
        const PX = -392, PZ = 600, pr = PI / 2, y = top(PX, PZ) - 1, PAL = '#ecdcb8', TRIM = '#d7c59d', PF = frame(PX, PZ, pr);
        // Main east-facing fortified front curtain & cornice
        kit.building({ style: 'stone', x: PX, z: PZ, w: 96, d: 22, h: 17, y, rot: pr, color: PAL, roof: 'none', reserve: false });
        kit.box({ x: PX, z: PZ, w: 97.4, d: 23.4, h: 1.1, y: y + 16.8, rot: pr, color: TRIM, reserve: false });
        // Flanking courtyard wings under terracotta hip roofs
        for (const lx of [-40, 40]) {
          const q = PF(lx, -24);
          kit.building({ style: 'stone', x: q[0], z: q[1], w: 17, d: 31, h: 14.5, y, rot: pr, color: PAL, roof: 'hip', roofColor: '#b56744', reserve: false });
        }
        // Fortified Renaissance watchtowers with corbelled crowns & crenellated battlements
        for (const [lx, hh, tw] of [[-48, 25, 11.4], [-16, 21.5, 8.4], [18, 27.5, 9.4], [48, 22.5, 11.4]]) {
          const q = PF(lx, 9.2), TF = frame(q[0], q[1], pr);
          kit.building({ style: 'stone', x: q[0], z: q[1], w: tw, d: tw, h: hh, y, rot: pr, color: '#e5d3ac', roof: 'none', reserve: false });
          kit.box({ x: q[0], z: q[1], w: tw + 1.5, d: tw + 1.5, h: 1.6, y: y + hh - 0.2, rot: pr, color: TRIM, reserve: false });
          if (!low) {
            // Corbel brackets & crenellated merlons around all 4 edges of each tower
            const hw = tw * 0.5 + 0.5;
            for (let m = -1; m <= 1; m++) {
              const sp = tw * 0.34;
              for (const s of [-1, 1]) {
                const a = TF(m * sp, s * hw), b = TF(s * hw, m * sp);
                kit.box({ x: a[0], z: a[1], y: y + hh + 1.35, w: 1.8, d: 0.75, h: 1.35, rot: pr, color: '#efe0be', reserve: false });
                kit.box({ x: b[0], z: b[1], y: y + hh + 1.35, w: 0.75, d: 1.8, h: 1.35, rot: pr, color: '#efe0be', reserve: false });
              }
            }
          }
        }
        if (!low) {
          // Arched Renaissance courtyard loggia arcade + grand entry gate along the Palace front
          for (let lx = -38; lx <= 38; lx += 7.6) {
            if (Math.abs(lx + 16) < 4.5 || Math.abs(lx - 18) < 5) continue;
            const ap = PF(lx, 11.2);
            kit.arch({ x: ap[0], z: ap[1], y: y + 4.4, span: 4.8, rise: 2.2, thick: 0.55, depth: 1.0, rot: pr, color: '#f4e6c6' });
            kit.box({ x: ap[0], z: ap[1], y: y + 0.4, w: 4.2, d: 0.55, h: 4.8, rot: pr, color: '#3b3328', reserve: false });
          }
          // Continuous crenellated parapet merlons & machicolation corbels across the 96 m curtain roofline
          for (let lx = -43; lx <= 43; lx += 4.3) {
            const mp = PF(lx, 11.3);
            kit.box({ x: mp[0], z: mp[1], y: y + 17.8, w: 2.1, d: 0.85, h: 1.45, rot: pr, color: '#f2e4c4', reserve: false });
            if (hi) kit.box({ x: mp[0], z: mp[1], y: y + 15.8, w: 0.65, d: 1.05, h: 1.1, rot: pr, color: '#cbb992', reserve: false });
          }
          // Hipped terracotta roof over the central main wing behind the battlements
          kit.roof({ x: PX, y: y + 17.4, z: PZ, w: 92, d: 18, rot: pr, kind: 'hip', color: '#b56744', rise: 4.2 });
        }
        // Monegasque red-over-white flag on the Sainte-Marie tower
        {
          const q = PF(18, 9.2);
          kit.beam({ from: [q[0], y + 29, q[1]], to: [q[0], y + 39, q[1]], thick: 0.25, color: '#e2e2e2', mat: mMetal });
          kit.quad({ points: [[q[0], y + 36.2, q[1]], [q[0] + 4.4, y + 36.2, q[1]], [q[0] + 4.4, y + 37.6, q[1]], [q[0], y + 37.6, q[1]]], color: '#f6f6f6', twoSided: true });
          kit.quad({ points: [[q[0], y + 37.6, q[1]], [q[0] + 4.4, y + 37.6, q[1]], [q[0] + 4.4, y + 39.0, q[1]], [q[0], y + 39.0, q[1]]], color: '#ce1126', twoSided: true });
        }
        const sq = [[-376, 566], [-318, 566], [-318, 634], [-376, 634]]; kit.decal({ points: sq, color: '#d8ccb2' });
      }

      // Old Town: tight rows of stone houses under tiled roofs along the east-west lanes
      const tones = ['#f0dcae', '#e8c9a0', '#f2e6c8', '#e3b98f', '#eed3b6', '#f5e9cf'];
      for (const rz of [528, 553, 578, 603, 628, 653, 678, 703]) {
        let x = -305 + rng() * 10;
        while (x < 196) {
          const w = 13 + rng() * 12, d = 14 + rng() * 5, cx = x + w / 2, cz = rz + (rng() - 0.5) * 4; x += w + (rng() < 0.2 ? 5 : 0.4);
          if (rng() > Q + 0.15) continue;
          if (!inPoly(ROCK, cx, cz) || edgeDist(ROCK, cx, cz) < 34) continue;
          if (Math.hypot(cx + 250, cz - 716) < 46 || (Math.abs(cx + 24) < 62 && Math.abs(cz - 672) < 24)) continue;
          kit.building({ style: 'stone', x: cx, z: cz, w, d, h: 9 + rng() * 7, rot: (rng() - 0.5) * 0.3 + (rng() < 0.3 ? PI / 2 : 0), color: tones[Math.floor(rng() * tones.length)], roof: 'hip', reserve: false });
        }
      }

      // 2) Monaco Cathedral (Romanesque-Byzantine white La Turbie stone: triple portal, rose window, twin belfries, crossing dome & apse)
      {
        const x = -250, z = 716, y2 = top(x, z) - 1, r = PI / 2 + 0.25, F = frame(x, z, r);
        const LIM = '#f0ebe0', TRIM = '#dfd8ca', SLATE = '#8d867e';
        // Tall clerestory nave + pitched roof
        kit.box({ x, z, w: 18, d: 56, h: 19.5, y: y2, rot: r, color: LIM, reserve: false });
        kit.roof({ x, y: y2 + 19.5, z, w: 18.6, d: 56.4, rot: r, kind: 'gable', color: SLATE, rise: 6.5 });
        // Stepped flanking side aisles & semicircular eastern apse
        for (const sx of [-1, 1]) {
          const ap = F(sx * 11.4, 2);
          kit.box({ x: ap[0], z: ap[1], w: 5.4, d: 46, h: 11.5, y: y2, rot: r, color: '#e8e2d5', reserve: false });
          kit.roof({ x: ap[0], y: y2 + 11.5, z: ap[1], w: 5.8, d: 46.4, rot: r, kind: 'hip', color: SLATE, rise: 2.6 });
        }
        const apse = F(0, 29.5);
        kit.cylinder({ x: apse[0], z: apse[1], y: y2, r: 8.6, h: 15.5, sides: low ? 10 : 14, color: LIM, reserve: false });
        kit.dome({ x: apse[0], z: apse[1], y: y2 + 15.5, r: 8.8, h: 4.5, sides: low ? 10 : 14, rings: 4, color: SLATE, reserve: false });
        // Twin west Romanesque belfry towers
        for (const sx of [-1, 1]) {
          const q = F(sx * 9.8, -29.5);
          kit.box({ x: q[0], z: q[1], w: 7.2, d: 7.2, h: 30.5, y: y2, rot: r, color: '#f3efe6', reserve: false });
          kit.box({ x: q[0], z: q[1], w: 8.0, d: 8.0, h: 1.0, y: y2 + 30.0, rot: r, color: TRIM, reserve: false });
          kit.roof({ x: q[0], y: y2 + 31.0, z: q[1], w: 7.4, d: 7.4, rot: r, kind: 'hip', color: SLATE, rise: 6.2 });
          if (!low) {
            // Paired arched belfry openings on tower crown
            const bf = F(sx * 9.8, -33.25);
            kit.box({ x: bf[0], z: bf[1], y: y2 + 23.2, w: 3.4, d: 0.45, h: 5.0, rot: r, color: '#2b2a28', reserve: false });
            kit.arch({ x: bf[0], z: bf[1], y: y2 + 28.0, span: 3.6, rise: 1.6, thick: 0.45, depth: 0.7, rot: r, color: LIM });
          }
        }
        // Crossing drum & ribbed Byzantine dome + lantern
        const cd = F(0, 14);
        if (!low) {
          geodesicDome(kit, {
            x: cd[0], y: y2 + 19.2, z: cd[1], r: 7.0, h: 6.8, drumH: 6.4,
            shellColor: SLATE, shellMat: 'metal', ribColor: '#b5afa6', ribMat: 'metal',
            drumColor: LIM, diagrid: false, rings: 2, ribs: hi ? 10 : 8, oculus: false,
          });
          kit.cylinder({ x: cd[0], z: cd[1], y: y2 + 32.0, r: 1.6, rTop: 1.4, h: 2.2, sides: 8, color: LIM, reserve: false });
          kit.cylinder({ x: cd[0], z: cd[1], y: y2 + 34.2, r: 0.16, rTop: 0.1, h: 3.0, sides: 6, color: '#d8b45c', mat: mMetal, reserve: false });
          // West facade triple arched portal, recessed circular rose window, and side-wall buttress pilasters
          for (const lx of [-5.2, 0, 5.2]) {
            const pp = F(lx, -28.4);
            const sp = lx === 0 ? 4.4 : 3.0;
            kit.box({ x: pp[0], z: pp[1], y: y2, w: sp * 0.85, d: 0.7, h: lx === 0 ? 5.6 : 4.2, rot: r, color: '#382a20', reserve: false });
            kit.arch({ x: pp[0], z: pp[1], y: y2 + (lx === 0 ? 5.4 : 4.1), span: sp, rise: sp * 0.5, thick: 0.55, depth: 0.9, rot: r, color: '#f6f2e8' });
          }
          // Recessed Rose Window ring on west gable
          const rw = F(0, -28.35);
          kit.box({ x: rw[0], z: rw[1], y: y2 + 12.2, w: 5.2, d: 0.7, h: 5.2, rot: r, color: '#2b3e54', mat: mGlass, lit: 0.5, reserve: false });
          kit.arch({ x: rw[0], z: rw[1], y: y2 + 14.8, span: 5.8, rise: 2.8, thick: 0.65, depth: 0.9, rot: r, color: '#f6f2e8' });
          // Nave exterior buttress pilasters
          for (let lz = -18; lz <= 18; lz += 7.2) {
            for (const sx of [-1, 1]) {
              const bp = F(sx * 14.2, lz);
              kit.box({ x: bp[0], z: bp[1], y: y2, w: 0.9, d: 1.1, h: 11.4, rot: r, color: '#f3efe6', reserve: false });
            }
          }
        } else {
          kit.cylinder({ x: cd[0], z: cd[1], y: y2 + 19, r: 6.2, h: 6, color: LIM, sides: 10, reserve: false });
          kit.dome({ x: cd[0], z: cd[1], y: y2 + 25, r: 6.2, h: 5.5, color: SLATE, sides: 10, rings: 4, reserve: false });
        }
      }

      // 3) Oceanographic Museum (Musée Océanographique) — monumental Beaux-Arts palace rising sheer from cliff viaduct arches
      {
        const x = -24, z = 676, y2 = top(x, z) - 1, rot = 0.14, OF = frame(x, z, rot);
        const STONE = '#e5d9be', PALE = '#efe5cf', TRIM = '#cbbba0';
        // Monumental cliff-hugging viaduct sub-structure descending the vertical Rock cliff face
        kit.box({ x, z, w: 100, d: 22, h: 18, y: y2 - 20, rot, color: '#d5c7a8', reserve: false });
        // Main Beaux-Arts wing & projecting central ceremonial pavilion
        kit.building({ style: 'stone', x, z, w: 100, d: 22, h: 20, y: y2 - 2, rot, color: STONE, roof: 'none', reserve: false });
        kit.building({ style: 'stone', x, z, w: 30, d: 26, h: 25, y: y2 - 2, rot, color: PALE, roof: 'none', reserve: false });
        kit.box({ x, z, w: 102.4, d: 23.8, h: 1.4, y: y2 + 17.8, rot, color: TRIM, reserve: false });
        kit.box({ x, z, w: 31.8, d: 27.6, h: 1.5, y: y2 + 22.8, rot, color: TRIM, reserve: false });
        if (!low) {
          // Tall blind viaduct cliff-face Romanesque arches & tapered buttress piers along the sheer seaward face
          for (let lx = -44; lx <= 44; lx += 8.8) {
            const pS = OF(lx, 11.4), pN = OF(lx, -11.4);
            // Sea-facing buttress piers descending down the Rock cliff
            kit.box({ x: pS[0], z: pS[1], y: y2 - 20, w: 2.1, d: 1.6, h: 38.2, rot, color: PALE, reserve: false });
            if (lx < 42) {
              const midA = OF(lx + 4.4, 11.3);
              kit.arch({ x: midA[0], z: midA[1], y: y2 - 4.5, span: 6.8, rise: 3.4, thick: 0.8, depth: 1.4, rot, color: PALE });
              kit.box({ x: midA[0], z: midA[1], y: y2 - 19, w: 6.2, d: 0.7, h: 15.2, rot, color: '#9c8f76', reserve: false });
            }
            // North/harbour-facing Corinthian pilasters
            kit.box({ x: pN[0], z: pN[1], y: y2 - 2, w: 1.3, d: 0.9, h: 19.8, rot, color: PALE, reserve: false });
          }
          // Central pavilion double-height Corinthian colonnade & sculptural pediment crest
          for (const lx of [-10, -3.5, 3.5, 10]) {
            for (const sz of [-13.4, 13.4]) {
              const cp = OF(lx, sz);
              kit.cylinder({ x: cp[0], z: cp[1], y: y2 + 2, r: 0.65, rTop: 0.56, h: 19.5, sides: 10, color: '#f6efe0', reserve: false });
            }
          }
          kit.roof({ x, y: y2 + 24.3, z, w: 30, d: 26, rot, kind: 'hip', color: '#8f8b84', rise: 4.0 });
          // Continuous rooftop conservatory balustrade & skylight
          balustrade(OF, -50, -11.2, 50, -11.2, y2 + 19.2, 1.25);
          balustrade(OF, -50, 11.2, 50, 11.2, y2 + 19.2, 1.25);
          for (const sx of [-32, 32]) {
            const sk = OF(sx, 0);
            kit.box({ x: sk[0], z: sk[1], y: y2 + 19.2, w: 24, d: 8, h: 2.2, rot, color: '#6b8fa6', mat: mGlass, reserve: false });
          }
        }
      }

      // 4) Fort Antoine Bastion at the eastern tip of the Rock (exact hero of Closeup1!)
      {
        const fx = 176, fz = 505, fy = top(fx, fz) - 2;
        // Battered lower stone rampart drum + projecting cordon molding
        kit.cylinder({ x: fx, z: fz, y: fy - 4, r: 16.5, rTop: 15.2, h: 9.5, sides: low ? 12 : 18, color: '#cbb996', capColor: '#dcd0b4', reserve: false });
        kit.cylinder({ x: fx, z: fz, y: fy + 5.2, r: 15.6, rTop: 15.6, h: 0.85, sides: low ? 12 : 18, color: '#e5d8bc', reserve: false });
        if (!low) {
          // Crenellated fortress parapet merlons all around the circular bastion rim
          const nMer = hi ? 18 : 12;
          for (let i = 0; i < nMer; i++) {
            const a = (i / nMer) * PI * 2;
            const mx = fx + Math.cos(a) * 14.5, mz = fz + Math.sin(a) * 14.5;
            kit.box({ x: mx, z: mz, y: fy + 6.0, w: 2.4, d: 1.15, h: 1.6, rot: PI / 2 - a, color: '#dfd1b2', topColor: '#c7b592', reserve: false });
          }
          // Terraced curved stone amphitheatre benches inside Fort Antoine
          for (let r = 0; r < 3; r++) {
            kit.cylinder({ x: fx - 2.5, z: fz + 2.5, y: fy + 5.4 + r * 0.55, r: 9.5 - r * 2.2, h: 0.55, sides: 14, color: r % 2 ? '#e3d8c0' : '#d5c8ae', reserve: false });
          }
          // Corner stone watch-turret bartizan (echauguette) overhanging the seaward cliff edge
          const bx = fx + 14.6, bz = fz - 3.8;
          kit.cylinder({ x: bx, z: bz, y: fy + 1.0, r: 1.2, rTop: 2.3, h: 2.6, sides: 10, color: '#d5c4a2', reserve: false });
          kit.cylinder({ x: bx, z: bz, y: fy + 3.6, r: 2.3, rTop: 2.3, h: 4.8, sides: 10, color: '#ebe0c6', reserve: false });
          kit.dome({ x: bx, z: bz, y: fy + 8.4, r: 2.45, h: 2.6, sides: 10, rings: 4, color: '#c4b18e', reserve: false });
          // Bastion flagpole
          kit.beam({ from: [fx + 6, fy + 5.6, fz - 8], to: [fx + 6, fy + 15.6, fz - 8], thick: 0.2, color: '#e6e6e6', mat: mMetal });
          kit.quad({ points: [[fx + 6, fy + 13.6, fz - 8], [fx + 9.2, fy + 13.6, fz - 8], [fx + 9.2, fy + 14.6, fz - 8], [fx + 6, fy + 14.6, fz - 8]], color: '#f6f6f6', twoSided: true });
          kit.quad({ points: [[fx + 6, fy + 14.6, fz - 8], [fx + 9.2, fy + 14.6, fz - 8], [fx + 9.2, fy + 15.6, fz - 8], [fx + 6, fy + 15.6, fz - 8]], color: '#ce1126', twoSided: true });
        }
      }
    }

    // Quai Rainier III: harbour buildings and car park at the root of the breakwater
    {
      const blk = [[122, 196], [147, 189], [258, 282], [272, 308], [198, 412], [122, 386]];
      kit.reserve({ points: blk, pad: 4 }); kit.decal({ points: [[130, 205], [150, 200], [250, 284], [196, 380], [130, 372]], color: '#b9b6ae' });
      for (const [x, z, w, d, h, r] of [[150, 240, 16, 40, 7, 0], [176, 300, 18, 46, 9, 0.1], [214, 300, 14, 30, 6, -0.7], [160, 356, 30, 14, 8, 0.15]]) {
        const qb = kit.building({ style: 'stucco', x, z, w, d, h, rot: r, color: '#ece4d2', roof: 'flat', reserve: false });
        if (!low) roofPlant(kit, { x, y: qb.top, z, w: w - 2, d: d - 2, rot: r, parapetColor: '#dfd7c4', plantColor: '#a8aeb4' });
      }
    }
    // Wooded north face of the Rock above the pits
    kit.treesIn({ points: [[-470, 506], [-330, 494], [-200, 500], [-40, 478], [100, 470], [180, 484], [196, 520], [100, 512], [-40, 520], [-200, 534], [-330, 530], [-470, 548]], count: Math.round(150 * Q), kind: ['broadleaf', 'conifer'] });

    // ---------------------------------------------------------------- the street canyon: houses shoulder to shoulder right behind the barriers
    const PASTEL = ['#f3e2c0', '#efd3a8', '#f6ead2', '#e9bf9a', '#f0d9c4', '#f7efe0', '#e8c7b0', '#f2e0a8', '#e6d2c0', '#f4d8b8'];
    const TILE = ['#b5613c', '#c0704a', '#a85a3a'], AWN = ['#b3261e', '#1f6b4a', '#d9a521', '#2a4f8a', '#f2efe6', '#8a2a3a'];
    const tn = (scn.tunnels && scn.tunnels[0]) || { from: 1420, to: 1940 };
    const keep = [[C0[0], C0[1], 66], [-398, -92, 17], [-309, 224, 40]];
    const fits = (x, z, w, d, rot) => {
      const c = Math.cos(rot), sn = Math.sin(rot);
      for (const [lx, lz] of [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, -1], [0, 1], [-0.5, 1], [0.5, 1], [-0.5, -1], [0.5, -1], [0, 0]]) {
        const px = x + lx * w / 2 * c + lz * d / 2 * sn, pz = z - lx * w / 2 * sn + lz * d / 2 * c;
        if (!ctx.clearOfTrack(px, pz, 0.6, 1.2) || scn.water(px, pz, 30) > 0.02) return false;
      }
      for (const k of keep) if (Math.hypot(x - k[0], z - k[1]) < k[2] + Math.min(w, d) / 2) return false;
      for (const [hx, hz, hw, hd, hr] of HOTEL) {
        const hc = Math.cos(hr), hs = Math.sin(hr);
        for (const [lx, lz] of [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, -1], [0, 1], [-1, 0], [1, 0], [0, 0]]) {
          const ex = x + lx * w / 2 * c + lz * d / 2 * sn - hx, ez = z - lx * w / 2 * sn + lz * d / 2 * c - hz;
          if (Math.abs(ex * hc - ez * hs) < hw / 2 && Math.abs(ex * hs + ez * hc) < hd / 2) return false;
        }
      }
      return true;
    };
    const row = (s0, s1, side, o = {}) => {
      const sg = side === 'L' ? 1 : -1, d = o.d || 14, off0 = o.off === undefined ? 2.6 : o.off, styles = o.styles || ['stucco', 'stucco', 'stone', 'hotel'];
      let s = s0;
      while (s < s1) {
        const w = (o.w0 || 13) + rng() * ((o.w1 || 24) - (o.w0 || 13)), sm = ((s + w / 2) % L + L) % L, t = ctx.trackSide(sm, 0), rot = t.h - sg * PI / 2;
        s += w + (rng() < (o.gapP === undefined ? 0.06 : o.gapP) ? 5 + rng() * 9 : 0.4);
        if (sm > tn.from - 14 && sm < tn.to + 14) continue;
        let p = null;
        for (let off = off0; off < off0 + 10; off += 1.6) { const q = behindWall(sm, side, off + d / 2 + 1.6); if (fits(q.x, q.z, w + 3.4, d + 3.4, rot)) { p = q; break; } }
        if (!p) continue;
        const style = styles[Math.floor(rng() * styles.length)];
        let h = o.h0 + rng() * (o.h1 - o.h0); const back = groundY(p.x - Math.sin(rot) * d / 2, p.z - Math.cos(rot) * d / 2);
        if (back < t.y - 1) h += Math.min(30, t.y - back);
        const old = h < 25 && style !== 'hotel';
        const b = kit.building({ style, x: p.x, z: p.z, w, d, h, rot, color: PASTEL[Math.floor(rng() * PASTEL.length)], roof: old ? 'hip' : 'flat', roofColor: old ? TILE[Math.floor(rng() * 3)] : '#9a958a' });
        if (rng() < (o.awn === undefined ? 0.55 : o.awn)) {
          const fx = Math.sin(rot), fz = Math.cos(rot), ax = Math.cos(rot), az = -Math.sin(rot), a = b.w * (0.25 + rng() * 0.2), c = (rng() - 0.5) * b.w * 0.3, y0 = t.y + 0.3;
          const P = (u, v, y) => [p.x + fx * (b.d / 2 + v) + ax * (c + u), y, p.z + fz * (b.d / 2 + v) + az * (c + u)];
          kit.quad({ points: [P(-a, 0.05, y0 + 3.4), P(a, 0.05, y0 + 3.4), P(a, 1.7, y0 + 2.6), P(-a, 1.7, y0 + 2.6)], color: AWN[Math.floor(rng() * AWN.length)], twoSided: true });
        }
      }
    };
    const stand = (s, side, len, rows, off0 = 4) => {
      const t = ctx.trackSide(s, 0), f = t.h + (side === 'L' ? -PI / 2 : PI / 2);
      for (let r = rows; r >= 6; r -= 3) for (let off = off0; off < off0 + 9; off += 2) {
        const q = behindWall(s, side, off), dp = 1.9 + r * 0.8, cx = q.x - Math.sin(f) * dp / 2, cz = q.z - Math.cos(f) * dp / 2;
        if (fits(cx, cz, len + 2, dp + 2, f)) { kit.grandstand({ x: q.x, z: q.z, facing: f, len, rows: r }); return true; }
      }
      return false;
    };
    for (const [s, side, len, rows] of [[150, 'L', 44, 14], [832, 'L', 46, 12], [2140, 'R', 50, 12], [2196, 'R', 50, 12], [2252, 'R', 50, 12], [2308, 'R', 50, 12], [2420, 'R', 56, 12], [2600, 'R', 44, 10], [2725, 'R', 50, 12]])
      stand(s, side, len, rows);

    row(3012, L + 96, 'L', { h0: 27, h1: 40, w0: 18, w1: 28, d: 16, styles: ['hotel', 'stucco', 'hotel', 'stucco'], awn: 0.35 });
    row(96, 222, 'L', { h0: 22, h1: 34, off: 22, d: 16, styles: ['stucco', 'hotel'], awn: 0.2 });
    row(222, 700, 'L', { h0: 19, h1: 31, w0: 12, w1: 22 });
    row(462, 600, 'R', { h0: 10, h1: 17, w0: 12, w1: 22, gapP: 0.3, awn: 0.2, styles: ['stucco', 'stone'] });
    row(604, 700, 'R', { h0: 14, h1: 20, styles: ['stone', 'stucco'], awn: 0.2 });
    row(940, 1088, 'L', { h0: 17, h1: 27, w0: 12, w1: 20, awn: 0.8 });
    row(985, 1085, 'R', { h0: 9, h1: 14, gapP: 0.4, styles: ['stone', 'stucco'], awn: 0.3 });
    row(1104, 1168, 'L', { h0: 14, h1: 22, awn: 0.3 });
    row(1104, 1160, 'R', { h0: 16, h1: 24, awn: 0.3 });
    row(1262, 1296, 'R', { h0: 14, h1: 20, awn: 0 });
    row(1296, 1418, 'L', { h0: 20, h1: 30, styles: ['stucco', 'hotel'], awn: 0.4 });
    row(1332, 1410, 'R', { h0: 14, h1: 22, awn: 0.2 });
    row(tn.to + 16, 2100, 'R', { h0: 18, h1: 26, styles: ['stone', 'stucco', 'hotel'], awn: 0.2 });
    row(2905, 3012, 'L', { h0: 9, h1: 14, w0: 11, w1: 17, d: 11, gapP: 0.35, styles: ['stone', 'stucco'], awn: 0.6 });

    // Le Mirabeau tower on the outside of Mirabeau Haute
    {
      const a = behindWall(1094, 'L', 19);
      if (fits(a.x, a.z, 28, 24, a.h - PI / 2)) {
        const mb = kit.building({ style: 'hotel', x: a.x, z: a.z, w: 26, d: 22, h: 62, rot: a.h - PI / 2, color: '#ece4d2' });
        if (!low) roofPlant(kit, { x: a.x, y: mb.top, z: a.z, w: 24, d: 20, rot: a.h - PI / 2, parapetColor: '#e4dbc6', plantColor: '#a8aeb4' });
      }
    }
    // Salle Garnier: the opera end of the Casino, cream stone under ribbed green copper, on the outside of Massenet
    {
      const a = behindWall(742, 'R', 18), rot = a.h + PI / 2;
      if (fits(a.x, a.z, 40, 26, rot)) {
        reserveRect(kit, a.x, a.z, 38, 24, rot, 3.0);
        kit.building({ style: 'stone', x: a.x, z: a.z, w: 36, d: 22, h: 19, rot, color: '#efe3c8', roof: 'hip', roofColor: '#6fa896', y: a.y });
        const F = frame(a.x, a.z, rot);
        for (const lx of [-15, 15]) {
          const q = F(lx, 9);
          belleTower(q[0], q[1], a.y, rot, { w: 5.8, h: 25, domeR: 3.4, domeH: 4.8, spireH: 3.4, stone: '#f3e9d2', trim: '#dfd1b2', copper: '#6fa896' });
        }
        if (!low) balustrade(F, -14, 11.1, 14, 11.1, a.y + 19.0, 1.1);
      }
    }
    // The Fairmont wrapping the outside of the hairpin: a fan of hotel wings
    for (const [s, h] of [[1178, 24], [1196, 27], [1214, 30], [1232, 30], [1250, 27]]) {
      const t = ctx.trackSide(s, 0), rot = t.h + PI / 2;
      for (let off = 3; off < 14; off += 1.6) { const q = behindWall(s, 'R', off + 9); if (fits(q.x, q.z, 25, 19, rot)) { reserveRect(kit, q.x, q.z, 23, 17, rot, 3.0); kit.building({ style: 'hotel', x: q.x, z: q.z, w: 22, d: 16, h, rot, color: '#e9e3d5', roof: 'flat', roofColor: '#b9b4a6', y: t.y - 1 }); break; } }
    }

    // ---------------------------------------------------------------- Hero Mega-Yachts stern-to right behind the harbour barrier (Chicane, Tabac, Pool)
    {
      const megaYacht = (x, z, len, rot, livery) => {
        const navy = livery === 1, hullColor = livery === 2 ? '#d6dce2' : '#f6f6f4';
        const stripeColor = navy ? '#c8a65a' : (livery === 2 ? '#2c3d52' : '#1b2d4a');
        const b = sculptedYacht(kit, { x, z, y:wy, len, rot, navy, hullColor, stripeColor, lit:.55 });
        // The shared master now includes the raked bridge and mullions. Seat
        // the flagship landing pad on top of its foredeck sunpad, clear of the rails.
        if (!b || low || len < 54) return;
        const { pt } = localFrame(x,wy,z,rot);
        const padY = wy + len*.0865, r = len*.054;
        const [px,,pz] = pt(0,0,len*.293);
        for (const [radius,h,col] of [[r,.12,'#424952'],[r*.89,.16,'#d8b448'],[r*.82,.20,'#424952']])
          kit.cylinder({x:px,z:pz,y:padY,r:radius,h,sides:hi ? 24 : 16,color:col,reserve:false});
        for (const s of [-1,1]) {
          const [hx,,hz] = pt(s*r*.24,0,len*.293);
          kit.box({x:hx,z:hz,y:padY+.20,w:r*.12,d:r,h:.035,rot,color:'#f2f2ed',reserve:false});
        }
        kit.box({x:px,z:pz,y:padY+.20,w:r*.36,d:r*.12,h:.035,rot,color:'#f2f2ed',reserve:false});
        const [sx,,sz] = pt(0,0,-len*.192);
        kit.box({x:sx,z:sz,y:b.top,w:len*.062,d:len*.072,h:.24,rot,color:'#27a4ca',mat:mGlass,reserve:false});
      };
      const boat = (s, len) => {
        const t = ctx.trackSide(s, 0), rot = t.h + PI / 2; let q = null;
        for (let ex = 0; ex <= 22 && !q; ex += 2) {
          const c = behindWall(s, 'L', 9.5 + ex + len / 2);
          if (rectGap(c.x,c.z,len*.21+1,len+1,rot) >= 2.5 && kit.validBerth(c.x,c.z,rot,len)) q = c;
        }
        if (!q) return 0;
        if (scn.water(q.x, q.z, 30) < 0.5 || scn.water(q.x - Math.sin(rot) * len * 0.4, q.z - Math.cos(rot) * len * 0.4, 30) < 0.5) return 0;
        const rv = rng();
        megaYacht(q.x, q.z, len, rot, rv < 0.2 ? 1 : rv < 0.38 ? 2 : 0);
        return len * 0.21 + 2.6;
      };
      const line = (s0, s1, l0, l1) => { let s = s0; while (s < s1) { const len = l0 + rng() * (l1 - l0), stp = boat(s + len * 0.11, len); s += stp || 8; } };
      line(1960, 2090, 36, 52); line(2118, 2345, 54, 80); line(2372, 2530, 38, 54); line(2545, 2700, 30, 44); line(2715, 2850, 32, 46);
      // Stern-to berths along the open southern face of the north jetty.
      // Leave the 9 m pier, its bollards and the approach fairway clear.
      if (hi) {
        const rot = headingOf(-8,54);
        for (const [i,len] of [28,23,31,26,24,29].entries()) {
          const f = (i+.5)/6, off = 6.5 + len*.51;
          const x = -98 + 54*f + Math.sin(rot)*off, z = 84 + 8*f + Math.cos(rot)*off;
          kit.yacht({x,z,len,rot,navy:i===2});
        }
      }
    }

    // ---------------------------------------------------------------- pool complex hospitality pavilions & cantilevered canopy terraces
    {
      const px = -309, pz = 224;
      for (const [x, z, w, d, h] of [[px - 19, pz, 8, 62, 6.5], [px, pz + 38, 34, 10, 5]]) {
        if (!ctx.clearOfTrack(x, z, Math.min(w, d) / 2, 2)) continue;
        reserveRect(kit, x, z, w + 3.2, d + 2.8, 0, 3.0);
        const gy = groundY(x, z);
        kit.box({ x, z, w, d, h, y: gy, color: '#f4f3ee', topColor: '#d9ccb2', reserve: false });
        kit.box({ x, z, w: w + 0.3, d: d + 0.3, h: 1.8, y: gy + 2.3, color: '#213545', mat: mGlass, lit: 0.55, reserve: false });
        if (!low) {
          // Cantilevered white VIP roof canopy with slender steel columns & glass rooftop terrace railings
          canopyRoof(kit, {
            x, y: gy + h, z, w: w - 0.6, d: d - 1.2, rot: 0,
            clearH: 3.1, overW: 1.6, overD: 1.4,
            roofColor: '#f6f6f3', soffitColor: '#b99c74', accentColor: '#c42b26', colColor: '#d4d8de',
            railing: true, vColumns: false, nightWash: true, lit: 0.45,
          });
        }
      }
    }

    // ---------------------------------------------------------------- La Rascasse: restaurant on the inside of the corner, terrace under red awning
    {
      const a = behindWall(2886, 'R', 11), rot = a.h + PI / 2;
      if (fits(a.x, a.z, 20, 14, rot)) {
        reserveRect(kit, a.x, a.z, 18.5, 17.5, rot, 3.0);
        kit.building({ style: 'stucco', x: a.x, z: a.z, w: 17, d: 11, h: 7, rot, color: '#f3ead6', roof: 'hip', roofColor: '#b5613c', y: a.y });
        const F = frame(a.x, a.z, rot), u = F(-8, 5.6), v = F(8, 5.6), u2 = F(-8, 8.4), v2 = F(8, 8.4);
        kit.quad({ points: [[u[0], a.y + 3.5, u[1]], [v[0], a.y + 3.5, v[1]], [v2[0], a.y + 2.7, v2[1]], [u2[0], a.y + 2.7, u2[1]]], color: '#b3261e', twoSided: true });
      }
    }

    // ---------------------------------------------------------------- ramparts along the crest of the Rock above the last corners
    {
      const R = [[-470, 558], [-400, 552], [-330, 548], [-262, 551], [-200, 554], [-120, 545], [-40, 533], [40, 528], [100, 524]];
      for (let i = 0; i + 1 < R.length; i++) {
        const a = R[i], b = R[i + 1], ya = groundY(a[0], a[1]), yb = groundY(b[0], b[1]);
        kit.beam({ from: [a[0], ya + 1.5, a[1]], to: [b[0], yb + 1.5, b[1]], thick: 9, width: 2.2, color: '#d9c8a2' });
        if (!low) {
          // Crenellated stone merlons along the cliff rampart wall
          const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz), rot = headingOf(dx, dz);
          const nM = Math.max(2, Math.round(len / (hi ? 5.5 : 8.5)));
          for (let m = 0; m < nM; m++) {
            const f = (m + 0.5) / nM;
            kit.box({ x: a[0] + dx * f, z: a[1] + dz * f, y: ya + (yb - ya) * f + 6.0, w: 1.5, d: 2.3, h: 1.35, rot, color: '#e4d5b2', topColor: '#cbb992', reserve: false });
          }
        }
        if (i % 2 === 0) {
          kit.cylinder({ x: a[0], z: a[1], r: 5.0, h: 13, y: ya - 4, color: '#e0cfa8', capColor: '#cdbb92', sides: low ? 8 : 12, reserve: false });
          if (!low) {
            kit.cylinder({ x: a[0], z: a[1], r: 5.4, h: 0.9, y: ya + 8.6, color: '#cbb992', sides: 12, reserve: false });
            kit.dome({ x: a[0], z: a[1], y: ya + 9.4, r: 4.4, h: 2.4, sides: 10, rings: 4, color: '#b96d4a', reserve: false });
          }
        }
      }
    }

    // ---------------------------------------------------------------- hillside towers (including crowned Tour Odeon & Le Millefiori)
    for (const [x, z, w, h, style, color] of [
      [-190, -478, 26, 111, 'hotel', '#e8dcc4'],          // Le Millefiori
      [353, -1247, 30, 170, 'glass', '#8fb6cf'],          // Tour Odeon
      [430, -1010, 30, 108, 'hotel', '#e2d6c0'],          // L'Annonciade
      [-420, -260, 24, 62, 'stucco', '#eadfc8'], [-560, 120, 26, 70, 'hotel', '#e6d9c2'], [-110, -330, 24, 60, 'stucco', '#efe2cc'],
      [-640, -420, 28, 84, 'hotel', '#ddd2bd'], [120, -700, 26, 76, 'hotel', '#e9e0cf'], [-330, -760, 28, 90, 'hotel', '#e3d8c3'],
      [-470, 30, 24, 58, 'hotel', '#eadfc8'], [-500, 230, 24, 66, 'stucco', '#efe2cc'], [-470, 330, 22, 50, 'hotel', '#e6d9c2'], [-520, -80, 26, 74, 'hotel', '#e9e0cf'],
      [-250, -150, 22, 48, 'hotel', '#efe6d4'], [-130, -190, 24, 58, 'stucco', '#ead9c0'], [-40, -260, 24, 66, 'hotel', '#e6dcc8'], [60, -420, 24, 54, 'hotel', '#ece2cf'], [200, -560, 26, 60, 'hotel', '#e9dfcc'], [330, -560, 24, 52, 'stucco', '#efe4d0'],
    ]) {
      if (!ctx.clearOfTrack(x, z, w, 6)) continue;
      const tb = kit.building({ style, x, z, w, d: w * 0.8, h, rot: 0.5, color });
      if (!low && h >= 108) {
        if (h >= 160) {
          // Tour Odeon twin stepped glazed crown + sculptural spire
          towerCrown(kit, { x, y: tb.top, z, w, d: w * 0.8, rot: 0.5, crownH: 10, finH: 50, baseY: tb.top - 50, color: '#dce4ec', glassColor: '#56809e', spireH: 14, lit: 0.55 });
        } else {
          roofPlant(kit, { x, y: tb.top, z, w: w - 2, d: w * 0.8 - 2, rot: 0.5, parapetColor: '#e2d7c2', plantColor: '#b0b5bc' });
        }
      }
    }
  },
};
