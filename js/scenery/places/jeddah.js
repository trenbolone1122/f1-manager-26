// Jeddah Corniche Circuit: a floodlit strip of asphalt between the Red Sea and the city. The sea all along the west
// side, the corniche promenade with palms, the Al Rahma mosque standing over the water by the northern hairpin, the
// yacht club marina and its breakwater at the north end, the lagoon between the pit straight and the last sector, the
// long pit building and paddock on the lagoon shore, the roofed main grandstand, the hospitality bridges over the track,
// hotel and apartment towers to the east, the theme park, the Red Sea Mall and the city grid behind.
// Positions from OpenStreetMap and satellite imagery (world x = east, z = south, metres). Owner: f1_places_artist_a.
import {
  architecturalPodium, canopyRoof, geodesicDome,
  roofPlant, sculptedYacht, towerCrown, localFrame, matOf,
} from '../landmark-kit.js';

const hash2 = (a, b) => { let v = Math.imul(a, 374761393) ^ Math.imul(b, 668265263); v = Math.imul(v ^ (v >>> 13), 1274126177); return ((v ^ (v >>> 16)) >>> 0) / 4294967296; };
const inPoly = (p, x, z) => { let c = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) { const a = p[i], b = p[j]; if ((a[1] > z) !== (b[1] > z) && x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
const ell = (cx, cz, a, b, rot = 0, n = 16) => { const o = []; for (let i = 0; i < n; i++) { const t = i / n * Math.PI * 2, u = Math.cos(t) * a, v = Math.sin(t) * b; o.push([cx + u * Math.cos(rot) + v * Math.sin(rot), cz - u * Math.sin(rot) + v * Math.cos(rot)]); } return o; };
const s01 = v => (v < 0 ? 0 : v > 1 ? 1 : v);

// Red Sea shoreline as [z, x]: the sea is everything west of it. North of the hairpin the yacht club basin cuts in.
const COAST = [[-2200, -108], [-1462, -112], [-1452, -190], [-1440, -215], [-1432, -335], [-1290, -340], [-1240, -335], [-1205, -262], [-1100, -247], [-1000, -224], [-950, -250], [-900, -298], [-800, -328], [-700, -322], [-600, -330], [-500, -336], [-400, -322], [-300, -302], [-200, -292], [-100, -285], [0, -252], [100, -236], [200, -216], [300, -197], [400, -192], [500, -190], [600, -176], [700, -162], [800, -166], [900, -152], [1000, -136], [1100, -102], [1200, -62], [1300, -22], [1400, -2], [1600, -20], [2300, -40]];
const coastX = z => { if (z <= COAST[0][0]) return COAST[0][1]; for (let i = 1; i < COAST.length; i++) if (z <= COAST[i][0]) { const a = COAST[i - 1], b = COAST[i]; return a[1] + (b[1] - a[1]) * (z - a[0]) / (b[0] - a[0]); } return COAST[COAST.length - 1][1]; };
// the lagoon between the pit straight and the causeway of the last sector
const LAGOON = [[-92, 668], [-40, 650], [-5, 690], [15, 750], [40, 805], [50, 850], [85, 890], [140, 925], [172, 958], [158, 990], [110, 1005], [100, 1050], [85, 1100], [95, 1150], [140, 1178], [200, 1192], [212, 1230], [150, 1250], [60, 1240], [0, 1195], [-45, 1125], [-82, 1050], [-100, 960], [-104, 880], [-72, 850], [-78, 800], [-98, 770]];
// the inlet south of the last corner
const INLET = [[-2, 1404], [40, 1424], [118, 1446], [168, 1500], [160, 1620], [140, 2300], [-40, 2300], [-20, 1600]];
const MALL = [[559, 986], [600, 1069], [649, 1132], [593, 1196], [720, 1296], [773, 1226], [854, 1260], [935, 1272], [951, 1086], [935, 1043], [903, 992], [858, 951], [825, 934], [765, 921]];
const PARK = [[372, 368], [640, 368], [660, 660], [470, 668], [400, 520]];
// big empty sand lots east of the lap
const LOTS = [[60, -950, 230, -830], [270, -1350, 620, -1090], [250, -620, 760, -100], [250, 60, 420, 330], [330, 820, 470, 1000], [330, 1180, 470, 1420]];
const inLot = (x, z) => { for (const l of LOTS) if (x > l[0] && x < l[2] && z > l[1] && z < l[3]) return true; return false; };
const ROAD = [[236, -2100], [240, -200], [300, 100], [402, 420], [442, 800], [470, 1300], [500, 2100]];
const roadX = z => { for (let i = 1; i < ROAD.length; i++) if (z <= ROAD[i][1]) { const a = ROAD[i - 1], b = ROAD[i]; return a[0] + (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]); } return 500; };

export default {
  id: 'jeddah',
  sources: [
    { what: 'OpenStreetMap: Jeddah Corniche Circuit, corniche road, lagoon, Jeddah Yacht Club, Al Rahma mosque, Red Sea Mall, Shangri-La Jeddah', url: 'https://www.openstreetmap.org/#map=15/21.6340/39.1040' },
    { what: 'Esri World Imagery (satellite) with the game track drawn on it: shoreline, lagoon, marina breakwater, pit building, grandstand roof, towers, theme park', url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer' },
    { what: 'Jeddah Corniche Circuit: street circuit on the corniche beside the Red Sea, lagoon section, night race under floodlights', url: 'https://en.wikipedia.org/wiki/Jeddah_Corniche_Circuit' },
    { what: 'Al Rahma mosque, the white mosque built on stilts over the sea on the Jeddah corniche', url: 'https://en.wikipedia.org/wiki/Al-Rahma_Mosque' },
    { what: 'Formula 1 circuit page for onboard reference', url: 'https://www.formula1.com/en/racing/2025/saudi-arabia' },
  ],

  config: {
    relief: 0, curtain: 0, ground: 'urban', trees: 0.07, kinds: ['palm'], skyline: 0.35, mountains: 0, city: 0, margin: 720, yachts: false,
    water: { mode: 'custom', mask: (x, z, d) => {
      if (d < 16) return 0;
      if (x < coastX(z)) return s01((d - 16) / 10);
      if (z > 640 && z < 1260 && d > 30 && inPoly(LAGOON, x, z)) return s01((d - 30) / 8);
      if (z > 1400 && inPoly(INLET, x, z)) return 1;
      return 0;
    } },
    treeMask: (x, z) => (x < coastX(z) + 90 ? 0.5 : inLot(x, z) ? 0 : 0.2),
    // pale paving by the sea, bare sand lots, darker city blocks
    tint: (x, z, d, t) => {
      if (d < 12) return t;
      if (x < coastX(z) + 70) return [t[0] * 1.5, t[1] * 1.42, t[2] * 1.2];
      if (inLot(x, z)) return [t[0] * 1.7, t[1] * 1.5, t[2] * 1.12];
      const k = 0.9 + hash2(Math.floor(x / 80), Math.floor(z / 80)) * 0.3; return [t[0] * k * 1.12, t[1] * k * 1.06, t[2] * k * 0.96];
    },
    stands: false,
  },

  build(ctx) {
    const { kit, quality, rng, groundY, behindWall, clearOfTrack, path, isNight } = ctx;
    const isLow = quality === 'low', isHi = quality === 'high';
    const mMetal = isHi ? matOf(kit, 'metal') : 'prop', mGlass = isHi ? matOf(kit, 'glass') : 'prop';
    const Q = isLow ? 0.4 : quality === 'med' ? 0.65 : 1, PI = Math.PI, L = path.length;
    const gSz = (s) => (isHi ? s : 9);
    const free = (x, z, r, m = 4) => clearOfTrack(x, z, r, m);
    const wet = (x, z) => x < coastX(z) || inPoly(LAGOON, x, z) || inPoly(INLET, x, z);
    const reserveRect = (x, z, w, d, rot, pad = 7.5) => {
      const c = Math.cos(rot), s = Math.sin(rot);
      const cell = Math.max(10, Math.min(18, Math.min(w, d)));
      const nx = Math.max(1, Math.ceil(w / cell)), nz = Math.max(1, Math.ceil(d / cell));
      const r = 0.5 * Math.hypot(w / nx, d / nz) + pad;
      for (let i = 0; i < nx; i++) {
        const lx = ((i + 0.5) / nx - 0.5) * w;
        for (let j = 0; j < nz; j++) {
          const lz = ((j + 0.5) / nz - 0.5) * d;
          kit.reserve({ x: x + lx * c + lz * s, z: z - lx * s + lz * c, r });
        }
      }
    };
    const tower = (x, z, w, d, h, rot, style = 'glass', color = '#3a5068', lit = 0.6, accent = null, spireH = 0) => {
      if (!free(x, z, Math.hypot(w, d) / 2, 6)) return null;
      const b = kit.building({ style: isLow ? 'hotel' : style, x, z, w, d, h, rot, color, roof: 'flat', roofColor: '#c9c6bd', y: 0.2, lit, roofDetail: isHi && h >= 50 });
      reserveRect(x, z, w, d, rot);
      if (b && !isLow) {
        if (isHi && h >= 92) {
          towerCrown(kit, {
            x, y: b.top, z, w, d, rot, crownH: Math.min(10, h * 0.065),
            finH: h >= 110 ? h * 0.55 : 0, baseY: b.y + h * 0.45,
            color: '#d8d2c6', glassColor: '#3f627e', accentColor: accent || (isNight ? '#ffd996' : '#c6cdd6'),
            spireH, lit: 0.85,
          });
        } else if (h >= 70) {
          const ch = Math.min(8, h * 0.06);
          kit.box({ x, z, y: b.top, w: w * 0.72, d: d * 0.72, h: ch, rot, color: '#d8d2c6', lit: 0.82, reserve: false });
          if (isNight && accent) kit.box({ x, z, y: b.top + ch - 0.5, w: w * 0.75, d: d * 0.75, h: 0.45, rot, color: accent, mat: 'emis', reserve: false });
          if (spireH > 0) kit.cylinder({ x, z, y: b.top + ch, r: 0.65, rTop: 0.14, h: spireH, sides: 8, color: '#dfe4ec', lit: 0.85, reserve: false });
        }
      }
      return b;
    };

    // ---------------------------------------------------------------- grandstands: the roofed main stand east of the grid, then the corner stands
    for (const s of [L - 20, 70, 160, 250]) kit.trackStand({ s, side: 'R', len: 86, rows: 24, roof: true });
    for (const [s, side, len, rows] of [[455, 'R', 80, 16], [990, 'R', 70, 14], [2400, 'R', 70, 16], [2460, 'R', 60, 16], [3110, 'R', 70, 14], [4290, 'R', 70, 14], [5530, 'R', 70, 16], [5600, 'R', 70, 16]])
      kit.trackStand({ s, side, len, rows, roof: false });

    // ---------------------------------------------------------------- paddock on the lagoon shore: team buildings behind the long pit building
    for (let i = 0; i < 7; i++) {
      const s = (10 + i * 40) % L;
      for (const [off, w, d, h] of [[46, 34, 24, 13], [78, 34, 22, 10]]) {
        const p = behindWall(s, 'L', off);
        if (wet(p.x, p.z) || !free(p.x, p.z, 22, 4)) continue;
        kit.building({ style: 'glass', x: p.x, z: p.z, w, d, h, rot: p.h + PI / 2, color: '#e9e8e2', roof: 'flat', roofColor: i % 2 ? '#6f8a5c' : '#e8e4da', y: 0.2, lit: 0.8 });
        reserveRect(p.x, p.z, w, d, p.h + PI / 2);
      }
    }
    for (let s = L - 240; s < L + 300; s += 34 / Q) { const p = behindWall(s % L, 'L', 30); if (!wet(p.x, p.z) && free(p.x, p.z, 2, 3)) kit.tree(p.x, p.z, 'palm', 1.1); }

    // ---------------------------------------------------------------- engineered hospitality skybridges across the lap (turn 3 / 21 and turn 23 / 24)
    for (const [x0, x1, z, d] of [[-84, 26, 440, 20], [-132, -16, 206, 16]]) {
      const cx = (x0 + x1) / 2, w = x1 - x0, hd = d * 0.5;
      reserveRect(cx, z, w + 2, d + 2, 0);
      // Twin longitudinal steel underside girders + coffered soffit deck (closed bottom!)
      for (const sz of [-1, 1]) {
        kit.box({ x: cx, z: z + sz * (hd * 0.62), y: 6.75, w: w - 1, d: 0.9, h: 0.95, rot: 0, color: '#39424c', mat: mMetal, bottom: true, overTrack: true, lit: 0.7 });
      }
      kit.box({ x: cx, z, w, d: d * 0.94, h: 0.85, y: 7.45, rot: 0, color: '#8a929b', topColor: '#b5bcc4', mat: mMetal, bottom: true, overTrack: true, lit: 0.75 });
      // Underside transverse truss ribs & linear accent soffit strip
      const nRibs = isLow ? 6 : isHi ? 14 : 9;
      for (let i = 0; i <= nRibs; i++) {
        const rx = x0 + 2 + (i / nRibs) * (w - 4);
        kit.beam({ from: [rx, 7.0, z - hd * 0.68], to: [rx, 7.0, z + hd * 0.68], thick: 0.24, width: 0.30, color: '#45505c', mat: mMetal, caps: true, overTrack: true });
      }
      kit.beam({ from: [x0 + 3, 7.36, z], to: [x1 - 3, 7.36, z], thick: 0.16, width: 0.45, color: isNight ? '#ffe3a8' : '#d2dae2', mat: isNight ? 'emis' : mMetal, overTrack: true });
      // Sculpted spandrel fascia + dark recessed interior core + panoramic glazed hospitality lounge
      kit.box({ x: cx, z, w: w - 1.5, d: d * 0.78, h: 4.9, y: 8.3, rot: 0, color: '#242d38', overTrack: true, lit: 0.5 });
      kit.box({ x: cx, z, w, d, h: 1.05, y: 8.25, rot: 0, color: '#d4dadf', topColor: '#bcc3cb', mat: mMetal, bottom: true, overTrack: true, lit: 0.8 });
      kit.box({ x: cx, z, w: w - 1.6, d: d + 0.15, h: 2.75, y: 9.3, rot: 0, color: isNight ? '#ffe3a6' : '#2d4b62', mat: isNight ? 'emis' : mGlass, overTrack: true });
      // Cantilevered metal roof overhang, dark coping cornice & louver frieze
      kit.box({ x: cx, z, w: w + 1.4, d: d + 1.8, h: 0.75, y: 12.1, rot: 0, color: '#dfe4e8', topColor: '#a6aeb7', mat: mMetal, bottom: true, overTrack: true, lit: 0.85 });
      kit.box({ x: cx, z, w: w + 1.6, d: d + 2.0, h: 0.26, y: 12.85, rot: 0, color: '#39424c', mat: mMetal, overTrack: true, lit: 0.7 });
      // Vertical anodized aluminum mullions & sun-shading fins along both facades
      const nM = isLow ? 8 : isHi ? 20 : 12;
      for (const sz of [-1, 1]) {
        kit.beam({ from: [x0 + 1, 10.65, z + sz * (hd + 0.18)], to: [x1 - 1, 10.65, z + sz * (hd + 0.18)], thick: 0.12, width: 0.22, color: '#36404b', mat: mMetal, overTrack: true });
        for (let i = 0; i <= nM; i++) {
          const mx2 = x0 + 1 + (i / nM) * (w - 2);
          const maj = i % 3 === 0;
          if (isLow && !maj) continue;
          kit.beam({ from: [mx2, 8.3, z + sz * (hd + (maj ? 0.34 : 0.18))], to: [mx2, 12.75, z + sz * (hd + (maj ? 0.34 : 0.18))], thick: maj ? 0.24 : 0.12, width: maj ? 0.45 : 0.22, color: maj ? '#3c4652' : '#2f3842', mat: mMetal, near: isHi && !maj, overTrack: true });
        }
      }
      // Tapered chamfered support pier towers + inclined steel haunch struts
      for (const [x, dirIn] of [[x0 - 5, 1], [x1 + 5, -1]]) {
        if (!free(x, z, 9, 2)) continue;
        reserveRect(x, z, 12, d + 3.5, 0);
        kit.box({ x, z, w: 11.4, d: d + 3.2, h: 2.4, y: 0, color: '#838990', topColor: '#6f767e', lit: 0.6 });
        kit.box({ x, z, w: 9.8, d: d + 1.8, h: 11.2, y: 2.4, color: '#cfd5dc', topColor: '#98a1ab', mat: mMetal, lit: 0.7 });
        kit.box({ x, z, w: 4.8, d: d + 2.2, h: 10.0, y: 3.0, color: isNight ? '#ffdfa0' : '#2e4c64', mat: isNight ? 'emis' : mGlass });
        kit.box({ x, z, w: 10.2, d: d + 2.2, h: 0.45, y: 13.6, color: '#3a434e', mat: mMetal, lit: 0.7 });
        for (const sz of [-1, 1]) {
          kit.beam({ from: [x + dirIn * 4.5, 2.2, z + sz * (hd * 0.62)], to: [x + dirIn * 10.5, 6.95, z + sz * (hd * 0.62)], thick: 0.55, width: 0.55, color: '#39424c', mat: mMetal, caps: true, overTrack: true });
        }
      }
    }

    // ---------------------------------------------------------------- Al Rahma Floating Mosque over the Red Sea, west of the northern hairpin
    {
      const M = [-311, -1225], mRot = 0.2;
      const { pt: mPt } = localFrame(M[0], 0, M[1], mRot);
      // Stilted white limestone sea causeway linking shore to floating mosque courtyard
      kit.box({ x: -282, z: -1236, w: 66, d: 10.2, h: 1.5, y: 0.7, rot: 0.25, color: '#e6dfd0', topColor: '#f2ece0', lit: 0.85 });
      reserveRect(-282, -1236, 66, 10.5, 0.25);
      if (!isLow) {
        const { pt: cPt } = localFrame(-282, 0, -1236, 0.25);
        for (let i = -3; i <= 3; i++) {
          for (const sz of [-3.9, 3.9]) {
            const [px, , pz] = cPt(i * 9.5, 0, sz);
            kit.cylinder({ x: px, z: pz, y: -2.2, r: 0.58, h: 3.1, sides: 8, color: '#d8d2c2', lit: 0.75, reserve: false });
          }
        }
        for (const sz of [-4.7, 4.7]) {
          const [p0x, , p0z] = cPt(-31, 0, sz), [p1x, , p1z] = cPt(31, 0, sz);
          kit.beam({ from: [p0x, 2.85, p0z], to: [p1x, 2.85, p1z], thick: 0.34, width: 0.45, color: '#f2ece0', lit: 0.9 });
          if (isNight) kit.lightStrip({ from: [p0x, 2.35, p0z], to: [p1x, 2.35, p1z], thick: 0.16, color: '#ffdfa0' });
        }
      }

      // Elevated floating courtyard slab visibly standing on white sea-stilt pilings over the turquoise Red Sea
      kit.box({ x: M[0], z: M[1], w: 54, d: 54, h: 1.85, y: 0.95, rot: mRot, color: '#ebe4d6', topColor: '#f6f1e6', lit: 0.92 });
      reserveRect(M[0], M[1], 56, 56, mRot);
      // Visible sea-stilt pier columns beneath the cantilevered courtyard edges
      const nStilts = isLow ? 4 : 6;
      for (let i = 0; i < nStilts; i++) {
        const f = (i / (nStilts - 1) - 0.5) * 48;
        for (const [lx, lz] of [[f, -24.5], [f, 24.5], [-24.5, f], [24.5, f]]) {
          const [sx, , sz] = mPt(lx, 0, lz);
          kit.cylinder({ x: sx, z: sz, y: -2.4, r: 0.68, h: 3.6, sides: 8, color: '#dfd8c8', lit: 0.85, reserve: false });
        }
      }

      // Perimeter open cloister arcade framing the floating marble courtyard (med/high)
      if (!isLow) {
        const nArc = isHi ? 7 : 5;
        for (const [isX, sideSign] of [[true, -1], [true, 1], [false, -1], [false, 1]]) {
          const edge = sideSign * 24.8;
          for (let i = 0; i < nArc; i++) {
            const u = (i / (nArc - 1) - 0.5) * 46;
            const [ax, , az] = isX ? mPt(u, 0, edge) : mPt(edge, 0, u);
            kit.box({ x: ax, z: az, y: 2.8, w: 0.85, d: 0.85, h: 5.2, rot: mRot, color: '#f6f3ea', lit: 0.95, reserve: false });
          }
          // Continuous cloister arcade cornice & warm golden night soffit strip
          const [cx, , cz] = isX ? mPt(0, 0, edge) : mPt(edge, 0, 0);
          kit.box({ x: cx, z: cz, y: 8.0, w: isX ? 49.5 : 1.5, d: isX ? 1.5 : 49.5, h: 1.05, rot: mRot, color: '#f8f5ec', lit: 0.98, reserve: false });
          if (isNight) {
            kit.box({ x: cx, z: cz, y: 7.82, w: isX ? 47.5 : 0.35, d: isX ? 0.35 : 47.5, h: 0.22, rot: mRot, color: '#ffe4a8', mat: 'emis', reserve: false });
          }
        }
      }

      // Sculpted white-marble prayer hall with projecting pilasters, sapphire arched clerestory ribbon & grand entrance portico
      kit.box({ x: M[0], z: M[1], w: 34, d: 34, h: 9.6, y: 2.8, rot: mRot, color: '#f7f4ec', topColor: '#fbf9f3', lit: 1 });
      kit.box({ x: M[0], z: M[1], w: 34.8, d: 34.8, h: 1.65, y: 9.2, rot: mRot, color: '#2b6782', lit: 0.95, reserve: false });
      kit.box({ x: M[0], z: M[1], w: 35.6, d: 35.6, h: 1.05, y: 12.2, rot: mRot, color: '#f8f5ee', lit: 1, reserve: false });
      if (!isLow) {
        for (const sx of [-17.1, -6.2, 6.2, 17.1]) {
          for (const sz of [-17.1, 17.1]) {
            const [px, , pz] = mPt(sx, 0, sz);
            kit.box({ x: px, z: pz, y: 2.8, w: 0.95, d: 0.95, h: 10.6, rot: mRot, color: '#f2ede2', lit: 1, reserve: false });
          }
        }
        // Grand entrance iwan portico facing the shore causeway (+X)
        const [ex, , ez] = mPt(18.2, 0, 0);
        kit.box({ x: ex, z: ez, y: 2.8, w: 4.2, d: 11.5, h: 10.8, rot: mRot, color: '#f8f5ec', lit: 1, reserve: false });
        kit.box({ x: ex, z: ez, y: 3.4, w: 4.5, d: 6.4, h: 7.4, rot: mRot, color: isNight ? '#ffe6b0' : '#356c84', mat: isNight ? 'emis' : 'prop', reserve: false });
        if (isNight) {
          kit.box({ x: M[0], z: M[1], y: 11.85, w: 35.9, d: 35.9, h: 0.35, rot: mRot, color: '#ffe8b4', mat: 'emis', reserve: false });
        }
      }

      // Iconic turquoise-and-pearl ribbed Al Rahma central dome via geodesicDome + gilded crescent finial
      geodesicDome(kit, {
        x: M[0], y: 12.8, z: M[1], r: 10.8, h: 9.6, drumH: 3.8,
        shellColor: '#369cb0', shellMat: isHi ? 'metal' : 'prop', ribColor: '#f8f5ee', ribMat: 'prop',
        drumColor: '#f4f0e6', diagrid: false, rings: 3, ribs: isLow ? 10 : 18, oculus: false, colonnade: !isLow, lit: 1,
      });
      kit.cylinder({ x: M[0], z: M[1], y: 26.0, r: 0.34, rTop: 0.12, h: 4.6, sides: 8, color: '#e6c25a', mat: mMetal, lit: 1, reserve: false });
      kit.dome({ x: M[0], z: M[1], y: 27.2, r: 0.85, h: 0.85, cut: 2, sides: 8, rings: 4, color: '#f0ce68', mat: mMetal, lit: 1 });
      if (isNight) {
        kit.cylinder({ x: M[0], z: M[1], y: 16.3, r: 11.2, rTop: 11.2, h: 0.42, sides: isLow ? 12 : 24, color: '#ffe6ae', mat: 'emis', cap: false, reserve: false });
      }

      // Four corner turquoise-capped minor domes on raised octagonal marble drums
      for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const [dx, , dz] = mPt(a * 13.2, 0, b * 13.2);
        kit.cylinder({ x: dx, z: dz, y: 12.8, r: 3.6, rTop: 3.5, h: 1.8, sides: 8, color: '#f4f0e6', lit: 1, reserve: false });
        kit.dome({ x: dx, z: dz, y: 14.6, r: 3.5, h: 3.4, sides: isLow ? 8 : 14, rings: 6, color: '#3ea2b6', mat: mMetal, lit: 1 });
      }

      // Sculpted Octagonal Hijazi Minaret with dual corbelled balconies, emerald/gold night collars & turquoise spire
      const mx = M[0] + 21, mz = M[1] + 17;
      kit.box({ x: mx, z: mz, y: 2.6, w: 6.2, d: 6.2, h: 5.4, rot: mRot, color: '#f2eee4', lit: 1, reserve: false });
      kit.cylinder({ x: mx, z: mz, r: 2.55, rTop: 2.15, h: 21.5, y: 7.8, color: '#f7f4ec', sides: 8, lit: 1, reserve: false });
      // Lower & upper corbelled muezzin balconies with delicate architectural lantern collars
      for (const [by, br, glow] of [[19.2, 3.55, '#ffe2a4'], [28.6, 3.4, '#7cf2c4']]) {
        kit.cylinder({ x: mx, z: mz, r: br * 0.72, rTop: br, h: 1.2, y: by - 1.1, color: '#ece7db', sides: 8, lit: 1, reserve: false });
        kit.cylinder({ x: mx, z: mz, r: br, rTop: br, h: 1.15, y: by, color: '#f8f5ec', sides: 8, lit: 1, reserve: false });
        if (isNight) kit.cylinder({ x: mx, z: mz, r: br + 0.08, rTop: br + 0.08, h: 0.34, y: by + 0.85, color: glow, mat: 'emis', sides: 8, cap: false, reserve: false });
      }
      // Octagonal glazed lantern pavilion + slender turquoise conical spire & gilded finial
      kit.cylinder({ x: mx, z: mz, r: 1.85, rTop: 1.85, h: 3.4, y: 29.7, color: isNight ? '#d8ffe4' : '#3d8aa0', mat: isNight ? 'emis' : mGlass, sides: 8, reserve: false });
      kit.cylinder({ x: mx, z: mz, r: 2.1, rTop: 0.16, h: 7.8, y: 33.1, color: '#389cb0', mat: mMetal, sides: 8, lit: 1, reserve: false });
      kit.cylinder({ x: mx, z: mz, r: 0.22, rTop: 0.08, h: 2.6, y: 40.9, color: '#f0ce68', mat: mMetal, lit: 1, reserve: false });
      if (isNight) {
        kit.glow({ at: [M[0], 17, M[1]], color: '#fff0c8', size: gSz(46) });
        kit.glow({ at: [mx, 31.5, mz], color: '#d8ffe0', size: gSz(9) });
      }
      // The long fishing pier next to the mosque with stone coping & sea pilings
      kit.box({ x: -414, z: -1278, w: 7.5, d: 124, h: 2.4, y: -0.6, rot: 0, color: '#d4cebf', topColor: '#e4dfd2', lit: 0.65 });
      kit.box({ x: -372, z: -1338, w: 84, d: 7.5, h: 2.4, y: -0.6, rot: 0, color: '#d4cebf', topColor: '#e4dfd2', lit: 0.65 });
      reserveRect(-414, -1278, 8, 124, 0);
      reserveRect(-372, -1338, 84, 8, 0);
      if (isNight && !isLow) {
        kit.lightStrip({ from: [-414, 1.9, -1218], to: [-414, 1.9, -1338], thick: 0.18, color: '#ffd998' });
      }
    }

    // ---------------------------------------------------------------- yacht club marina north of the hairpin: breakwater, sculpted clubhouse, pontoons, superyachts
    {
      kit.box({ x: -434, z: -1560, w: 30, d: 430, h: 3.4, y: -0.8, rot: 0.03, color: '#b9b2a2', topColor: '#d2cbbd', lit: 0.55 });
      reserveRect(-434, -1560, 30, 430, 0.03);
      // Sculpted nautical Jeddah Yacht Club clubhouse with wrap-around colonnade, glazed gallery & twin sail canopies
      const yc = architecturalPodium(kit, {
        x: -262, z: -1392, w: 40, d: 110, h: 13.6, rot: -0.2,
        style: isHi ? 'glass' : 'hotel', color: '#f2efe8', trimColor: '#faf8f2', accentColor: '#48c8e8',
        roofColor: '#eae5da', colonnade: true, pilasters: true, lit: 0.9,
      });
      reserveRect(-262, -1392, 46, 118, -0.2);
      if (yc && isHi) {
        const { pt: ycPt } = localFrame(-262, yc.top + 0.45, -1392, -0.2);
        for (const dz of [-26, 26]) {
          const [cx, cy, cz] = ycPt(0, 0, dz);
          canopyRoof(kit, {
            x: cx, y: cy, z: cz, w: 32, d: 38, rot: -0.2, clearH: 3.8, overW: 6.5, overD: 5.5,
            roofColor: '#fbfaf6', soffitColor: '#b89b72', accentColor: '#56d4f0', colColor: '#e6e2d8',
            railing: true, vColumns: true, nightWash: isNight, lit: 0.92,
          });
        }
      }
      for (const [x, z, w, d, r] of [[-250, -1622, 8, 70, 0.5], [-330, -1500, 60, 5, 0.1], [-180, -1560, 5, 90, 0.05], [-150, -1700, 80, 6, 0]]) {
        kit.box({ x, z, w, d, h: 1.8, y: -0.6, rot: r, color: '#d8d2c4', topColor: '#c4a87e', lit: 0.65 });
        reserveRect(x, z, w, d, r);
      }
      // Sculpted multi-deck superyachts in the yacht club basin & offshore anchorage
      const nMarina = isLow ? 5 : isHi ? 12 : 8;
      for (let i = 0; i < nMarina; i++) {
        const x = -390 + rng() * 255, z = -1690 + rng() * 215, len = 24 + rng() * 34;
        if (x > coastX(z) - 18 || (Math.abs(x + 262) < 42 && z > -1465)) continue;
        if (isHi) sculptedYacht(kit, { x, z, y: ctx.scn.waterY + 0.12, len, rot: (rng() < 0.6 ? 0 : PI / 2) + (rng() - 0.5) * 0.2, navy: rng() < 0.28, lit: 0.72 });
        else kit.yacht({ x, z, len, rot: (rng() < 0.6 ? 0 : PI / 2) + (rng() - 0.5) * 0.2, navy: rng() < 0.28, lit: 0.72 });
      }
      for (const [x, z, len, r] of [[-520, -900, 54, 0.2], [-600, -300, 42, 2.9], [-470, 350, 62, 0.1], [-380, 900, 38, 0.4], [-640, 1200, 70, 2.7]]) {
        kit.yacht({ x, z, len, rot: r, navy: len > 60, lit: 0.7 });
      }
    }

    // ---------------------------------------------------------------- the hairpin plaza geodesic dome and the round water tanks east of it
    if (free(-135, -1318, 16, 3)) {
      kit.reserve({ x: -135, z: -1318, r: 25.5 });
      kit.cylinder({ x: -135, z: -1318, r: 17.5, rTop: 17.0, h: 1.1, y: 0, color: '#ebe4d6', sides: isLow ? 14 : 24, lit: 0.9, reserve: false });
      geodesicDome(kit, {
        x: -135, y: 1.1, z: -1318, r: 14.2, h: 9.2, drumH: 3.6,
        shellColor: '#c4d8e6', shellMat: isHi ? 'glass' : 'prop', ribColor: '#f6f2e8', ribMat: isHi ? 'metal' : 'prop',
        drumColor: '#efeae0', diagrid: true, rings: 3, ribs: isLow ? 10 : 18, oculus: isHi, colonnade: !isLow, lit: 1,
      });
      if (isNight) {
        kit.cylinder({ x: -135, z: -1318, y: 4.5, r: 14.9, rTop: 14.9, h: 0.42, sides: isLow ? 12 : 24, color: '#62dcf8', mat: 'emis', cap: false, reserve: false });
        kit.glow({ at: [-135, 13.5, -1318], color: '#ffe6b4', size: gSz(9) });
      }
    }
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { const x = -44 + i * 22, z = -1410 + j * 22; if ((i + j) % (isLow ? 2 : 1) === 0 && free(x, z, 10, 6)) { kit.cylinder({ x, z, r: 9, h: 6.5, y: 0, color: '#cfc7b4', capColor: '#ded7c6', sides: 10 }); kit.reserve({ x, z, r: 17 }); } }

    // ---------------------------------------------------------------- corniche promenade: paving, palms, lamps & sculpted waterfront pavilions
    {
      const pts = [];
      for (let z = -1180; z <= 1320; z += 50) pts.push([coastX(z) + 13, z]);
      for (let i = 0; i + 1 < pts.length; i++) {
        const a = pts[i], b = pts[i + 1];
        if (free((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 9, 2)) kit.decal({ points: [[a[0] - 6, a[1]], [b[0] - 6, b[1]], [b[0] + 6, b[1]], [a[0] + 6, a[1]]], color: '#d9cdb0', lift: 0.08 });
        const st = Math.max(1, Math.round(2 * Q));
        for (let k = 0; k < st; k++) { const f = (k + 0.5) / st, x = a[0] + (b[0] - a[0]) * f + 9, z = a[1] + (b[1] - a[1]) * f; if (free(x, z, 2, 3)) kit.tree(x, z, 'palm', 1.05 + rng() * 0.25); }
        if (isNight) kit.lightStrip({ from: [a[0] - 11, 1.1, a[1]], to: [b[0] - 11, 1.1, b[1]], thick: 0.22, color: '#ffcf8a' });   // the lit sea wall
        if (isNight && i % (isLow ? 2 : 1) === 0 && free(a[0], a[1], 1, 2)) { kit.beam({ from: [a[0], 0, a[1]], to: [a[0], 9, a[1]], thick: 0.25, color: '#8a8d90' }); kit.glow({ at: [a[0], 9.4, a[1]], color: '#ffd9a0', size: gSz(9) }); }
        if (isNight) {
          for (let t = 0; t <= 4; t++) {
            const f = t / 4;
            kit.reserve({ x: a[0] - 11 + (b[0] - a[0]) * f, z: a[1] + (b[1] - a[1]) * f, r: 10 });
          }
          kit.reserve({ x: a[0], z: a[1], r: 8.5 });
        }
      }
      // Sculpted Corniche waterfront resort pavilions with cantilevered colonnades & sun-visor canopies
      for (const [x, z, w, d, h, r] of [[-290, -1090, 30, 16, 7.2, 0.2], [-262, -960, 22, 14, 6.8, -0.4], [-316, -660, 26, 12, 6.8, 0], [-300, -330, 24, 14, 7.2, 0.1], [-268, -60, 20, 12, 6.6, 0.3], [-208, 430, 46, 30, 9.2, 0.1], [-200, 520, 24, 14, 6.8, 0.1]]) {
        if (!wet(x, z) && free(x, z, Math.hypot(w, d) / 2, 4)) {
          architecturalPodium(kit, {
            x, z, w, d, h, rot: r, style: isHi ? 'glass' : 'hotel',
            color: '#efe8d8', trimColor: '#f8f5ec', accentColor: w >= 30 ? '#4ecae8' : '#e6be78',
            roofColor: '#e4dfd2', colonnade: true, pilasters: w >= 24, canopy: false, lit: 0.9,
          });
          reserveRect(x, z, w + 4, d + 4, r);
        }
      }
    }

    // ---------------------------------------------------------------- lagoon resorts south east of the lagoon and sculptural white sail-tent pavilions by the last corner
    for (const [x, z, r, h, c] of [[132, 1042, 20, 9.5, '#d9a066'], [118, 1112, 26, 10.2, '#d88a4e'], [168, 1162, 20, 10.5, '#eee9de']]) if (free(x, z, r + 2, 4)) {
      kit.reserve({ x, z, r: r + 10 });
      // Tiered Arabian waterfront resort rotunda with glazed lobby ribbon, cantilevered veranda & ribbed dome roof
      kit.cylinder({ x, z, r: r + 2.4, rTop: r + 2.0, h: 1.2, y: 0, color: '#e6decb', sides: isLow ? 12 : 20, lit: 0.78, reserve: false });
      geodesicDome(kit, {
        x, y: 1.2, z, r: r * 0.96, h: 7.4, drumH: h - 1.2,
        shellColor: c, shellMat: 'prop', ribColor: '#f6f1e6', ribMat: 'prop',
        drumColor: '#f3ebd8', diagrid: false, rings: 2, ribs: isLow ? 8 : 14, oculus: isHi, colonnade: !isLow, lit: 0.85,
      });
      if (isNight && !isLow) {
        kit.cylinder({ x, z, y: h - 0.1, r: r * 1.03, rTop: r * 1.03, h: 0.42, sides: 20, color: '#ffdfa0', mat: 'emis', cap: false, reserve: false });
      }
      for (let k = 0; k < Math.round(5 * Q); k++) { const a = k * 1.3 + x; const px = x + Math.cos(a) * (r + 9.5), pz = z + Math.sin(a) * (r + 9.5); if (!wet(px, pz) && free(px, pz, 2, 3)) kit.tree(px, pz, 'palm', 1.1); }
    }
    kit.box({ x: 205, z: 1218, w: 60, d: 6, h: 1.6, y: -0.4, rot: 0.6, color: '#d8d2c4', topColor: '#c4a87e', lit: 0.65 });
    reserveRect(205, 1218, 60, 6, 0.6);

    // Six sculpted open-colonnade Saudi white tensile PTFE sail-tent pavilions by the last corner
    for (const [x, z, r] of [[40, 1322, 15], [70, 1352, 17], [104, 1384, 14], [58, 1392, 12], [20, 1366, 12], [96, 1330, 11]]) if (!wet(x, z) && free(x, z, r + 1, 4)) {
      kit.reserve({ x, z, r: r * 1.05 + 7.5 });
      const sides = isLow ? 8 : 12;
      kit.cylinder({ x, z, r: r * 1.04, rTop: r * 1.0, h: 0.9, y: 0, color: '#e8e2d4', sides, lit: 0.72, reserve: false });
      kit.cylinder({ x, z, r: r * 0.56, rTop: r * 0.56, h: 4.0, y: 0.9, color: '#38627c', sides, lit: 0.85, reserve: false });
      // Tensioned white PTFE conical sail canopy + central steel tension mast + perimeter structural cables/masts
      kit.cylinder({ x, z, r: r * 1.02, rTop: 0.7, h: 7.4, y: 4.5, color: '#fbfaf6', sides, lit: 0.94, reserve: false });
      kit.cylinder({ x, z, r: 0.34, rTop: 0.14, h: 13.8, y: 0.9, color: '#d8dee6', sides: 8, lit: 0.85, reserve: false });
      if (!isLow) {
        const nMasts = 6;
        for (let i = 0; i < nMasts; i++) {
          const a = (i / nMasts) * PI * 2;
          const ca = Math.cos(a), sa = Math.sin(a);
          kit.beam({ from: [x + ca * r * 0.95, 0.9, z + sa * r * 0.95], to: [x + ca * r * 1.02, 4.7, z + sa * r * 1.02], thick: 0.32, color: '#dfe4ea', lit: 0.85 });
          kit.beam({ from: [x + ca * r * 1.02, 4.6, z + sa * r * 1.02], to: [x, 12.1, z], thick: 0.22, color: '#dfe4ea', lit: 0.88 });
        }
        if (isNight) {
          kit.cylinder({ x, z, y: 4.35, r: r * 0.92, rTop: r * 0.92, h: 0.32, sides, color: '#ffe2a6', mat: 'emis', cap: false, reserve: false });
        }
      }
    }

    // ---------------------------------------------------------------- towers east of the lap (crowned with setback mechanical crowns, spires & dusk ribbons)
    for (let i = 0; i < 5; i++) tower(262 + i * 24, 716 - i * 8, 20, 30, 74 + (i % 2) * 6, 0.28, 'hotel', '#d9cdb8', 0.72, '#ffd996');
    for (const [x, z, w, d, h, st, c, accent, spireH] of [
      [300, 1092, 26, 26, 96, 'glass', '#34506b', '#5cd4f4', 12],
      [336, 1124, 24, 30, 118, 'glass', '#2f4660', '#ffd996', 18],
      [346, 1176, 28, 24, 84, 'hotel', '#e2d6c0', '#ffd996', 0],
      [298, 1152, 22, 22, 70, 'hotel', '#d8ccb6', '#ffd996', 0],
      [470, 1638, 34, 34, 196, 'glass', '#41607c', '#62dcf8', 34],
      [520, 1668, 30, 30, 150, 'glass', '#385470', '#ffd890', 22],
      [118, 262, 30, 30, 112, 'glass', '#2c4257', '#62dcf8', 16],
      [-6, -190, 30, 26, 92, 'hotel', '#efe9da', '#ffd890', 0],
      [-12, -1044, 26, 26, 104, 'glass', '#3d5a74', '#62dcf8', 14],
      [78, -700, 40, 30, 46, 'hotel', '#e6dcc8', null, 0],
      [56, -768, 34, 28, 38, 'hotel', '#dfd4bf', null, 0],
      [330, 262, 30, 24, 62, 'hotel', '#d9cdb8', '#ffd890', 0],
      [300, 420, 26, 26, 54, 'glass', '#3a5068', '#5cd4f4', 0],
    ]) tower(x, z, w, d, h, 0.1, st, c, 0.72, accent, spireH);
    if (isNight) for (const [x, z, h] of [[470, 1638, 232], [336, 1124, 140], [118, 262, 132], [-12, -1044, 122]]) kit.glow({ at: [x, h + 2, z], color: '#ff4a3a', size: gSz(9) });

    // ---------------------------------------------------------------- palace gardens east of turns 4 to 8: villas, lawns and palms
    {
      const G = [[-40, -420], [200, -430], [215, -190], [40, -170], [-20, -260]];
      kit.decal({ points: G, color: '#5d7f4c' });
      for (const [x, z, w, d, h, r] of [[60, -360, 50, 34, 12, 0.1], [140, -330, 44, 30, 11, -0.2], [110, -250, 60, 30, 13, 0.05], [20, -300, 30, 26, 9, 0.3], [170, -230, 30, 24, 9, 0]])
        if (free(x, z, Math.hypot(w, d) / 2, 6)) { kit.building({ style: 'hotel', x, z, w, d, h, rot: r, color: '#ead9c4', roof: 'hip', roofColor: '#c98f7a', y: 0.1, lit: 0.5 }); reserveRect(x, z, w, d, r); }
      kit.treesIn({ points: G, count: Math.round(46 * Q), kind: 'palm' });
    }

    // ---------------------------------------------------------------- theme park east of turn 1 (architectural pavilions, roller coaster, lagoon) and the Red Sea Mall
    {
      kit.decal({ points: PARK, color: '#586a73' });
      kit.reserve({ points: PARK, pad: 7.5 });
      kit.decal({ points: ell(560, 600, 46, 30, 0.3), color: '#2f7fa6', lift: 0.12 });
      // Park entertainment arena & illuminated exhibition pavilion (replaces the old raw 40x40x12 white box at 474,448!)
      if (free(392, 392, 34, 4)) {
        architecturalPodium(kit, {
          x: 392, z: 392, w: 62, d: 34, h: 14, rot: 0.1,
          style: isHi ? 'glass' : 'hotel', color: '#eae4d8', trimColor: '#f5f1e8', accentColor: '#3f88d0',
          roofColor: '#4c6684', colonnade: true, pilasters: true, canopy: false, lit: 0.82,
        });
        reserveRect(392, 392, 66, 38, 0.1);
      }
      if (free(474, 448, 28, 4)) {
        const pav = architecturalPodium(kit, {
          x: 474, z: 448, w: 38, d: 38, h: 10.5, rot: 0.1,
          style: isHi ? 'glass' : 'hotel', color: '#ece6da', trimColor: '#f7f4ec', accentColor: '#48c8e8',
          roofColor: '#566470', colonnade: true, pilasters: true, lit: 0.88,
        });
        reserveRect(474, 448, 42, 42, 0.1);
        if (pav) {
          geodesicDome(kit, {
            x: 474, y: pav.top + 0.45, z: 448, r: 14.2, h: 7.4, drumH: 2.2,
            shellColor: '#4a80a4', shellMat: 'prop', ribColor: '#f4efe6', ribMat: 'prop',
            drumColor: '#e8e2d6', diagrid: true, rings: 3, ribs: isLow ? 8 : 16, oculus: isHi, lit: 0.9,
          });
          if (isNight && !isLow) {
            kit.box({ x: 474, z: 448, y: pav.top + 0.32, w: 39.2, d: 39.2, h: 0.32, rot: 0.1, color: '#58d8f8', mat: 'emis', reserve: false });
          }
        }
      }
      // Sculpted festival midway pavilions around the park lagoon
      const cols = ['#d6423a', '#f0c23c', '#2f7fc4', '#e77fb0', '#49a86a'];
      for (let i = 0; i < Math.round(12 * Q + 3); i++) {
        const x = 425 + rng() * 205, z = 440 + rng() * 205, r = 6.5 + rng() * 7.5;
        if (!inPoly(PARK, x, z) || Math.hypot(x - 474, z - 448) < 34) continue;
        kit.cylinder({ x, z, r: r * 0.85, h: 3.2, y: 0, color: '#f1eee6', sides: 8, lit: 0.65, reserve: false });
        kit.cylinder({ x, z, r, rTop: 0.45, h: 4.8 + r * 0.45, y: 3.2, color: cols[i % 5], sides: 8, lit: 0.9, reserve: false });
        if (!isLow) kit.cylinder({ x, z, r: 0.22, rTop: 0.1, h: 9.5 + r * 0.45, y: 0, color: '#dfe4ea', sides: 6, lit: 0.75, reserve: false });
      }
      // Illuminated twin-rail steel roller coaster loop
      const C = [520, 530]; let prevA = null, prevB = null;
      const nRC = isLow ? 14 : 22;
      for (let i = 0; i <= nRC; i++) {
        const a = (i / nRC) * PI * 2;
        const ca = Math.cos(a), sa = Math.sin(a);
        const cx = C[0] + ca * 68, cz = C[1] + sa * 36, cy = 12.5 + Math.sin(a * 3) * 9.5;
        const pA = [cx + ca * 0.8, cy, cz + sa * 0.8];
        const pB = [cx - ca * 0.8, cy, cz - sa * 0.8];
        if (prevA) {
          kit.beam({ from: prevA, to: pA, thick: 0.75, color: '#e4483a', lit: 0.92 });
          if (!isLow) kit.beam({ from: prevB, to: pB, thick: 0.75, color: '#e4483a', lit: 0.92 });
          if (isNight && !isLow && i % 2 === 0) kit.lightStrip({ from: prevA, to: pA, thick: 0.22, color: '#ffd98a' });
        }
        if (i % 2 === 0) {
          kit.beam({ from: [cx, 0, cz], to: [cx, cy, cz], thick: 0.62, color: '#cfd4dc', lit: 0.6 });
        }
        prevA = pA; prevB = pB;
      }

      // Red Sea Mall: articulated travertine retail complex, track-facing glazed entrance portals, ribbed vaulted glass atrium spine & roof plant
      kit.extrude({ points: MALL, h: 17, y: 0.1, color: '#dfd6c4', topColor: '#c6bfb0', lit: 0.68 });
      kit.reserve({ points: MALL, pad: 7.5 });
      // Sculpted glazed entrance colonnade pavilions along the track-facing west facade of the mall
      for (const [ex, ez, erot] of [[605, 1020, -0.45], [645, 1145, -0.35], [715, 1255, -0.22]]) {
        if (free(ex, ez, 24, 4)) {
          architecturalPodium(kit, {
            x: ex, z: ez, w: 34, d: 18, h: 15.5, rot: erot,
            style: isHi ? 'glass' : 'hotel', color: '#ede6d8', trimColor: '#f7f4ec', accentColor: '#e8c068',
            roofColor: '#d0c8b8', colonnade: isHi, pilasters: isHi, lit: 0.85,
          });
          reserveRect(ex, ez, 38, 22, erot);
        }
      }
      // Sculpted vaulted skylight atrium gallery spine with rhythmic metallic arch ribs & glowing clerestory lantern
      const mallRot = -0.35;
      const { pt: mallPt } = localFrame(770, 17.1, 1100, mallRot);
      kit.box({ x: 770, z: 1100, w: 288, d: 28, h: 2.2, y: 17.0, rot: mallRot, color: '#e8e2d4', lit: 0.78, reserve: false });
      kit.box({ x: 770, z: 1100, w: 282, d: 22, h: 4.8, y: 19.2, rot: mallRot, color: isNight ? '#ffe6b4' : '#6e9ab4', mat: isNight ? 'emis' : 'prop', reserve: false });
      if (!isLow) {
        const nArches = isHi ? 13 : 9;
        for (let i = 0; i < nArches; i++) {
          const lx = (i / (nArches - 1) - 0.5) * 276;
          const [ax, ay, az] = mallPt(lx, 1.8, 0);
          kit.arch({ x: ax, y: ay, z: az, span: 25.5, rise: 7.4, thick: 0.75, depth: 0.85, rot: mallRot + PI / 2, segs: 10, color: '#ebe6dc', lit: 0.88 });
        }
        // Flanking rooftop mechanical chiller arrays & VIP helipad on the vast Red Sea Mall roof
        for (const [rx, rz, heli] of [[730, 1020, false], [840, 1140, true]]) {
          roofPlant(kit, { x: rx, y: 17.1, z: rz, w: 56, d: 44, rot: mallRot, parapet: false, accentColor: '#d8b468', helipad: heli, lit: 0.6 });
        }
      }
    }

    // ---------------------------------------------------------------- the main road east of the lap with its street lights, and the city grid behind it
    for (let i = 0; i + 1 < ROAD.length; i++) { const a = ROAD[i], b = ROAD[i + 1]; kit.decal({ points: [[a[0] - 17, a[1]], [b[0] - 17, b[1]], [b[0] + 17, b[1]], [a[0] + 17, a[1]]], color: '#35373a', lift: 0.06 }); }
    if (isNight) for (let z = -1900; z < 1900; z += 130 / Q) { const x = roadX(z); kit.glow({ at: [x, 11, z], color: '#ffc27a', size: 9 }); }
    {
      const cols = ['#e6dcc8', '#d9cdb8', '#efe9da', '#cfc4ae', '#e9d9c0'];
      const step = quality === 'low' ? 96 : quality === 'med' ? 76 : 62;
      for (let gx = 40; gx < 1000; gx += step) for (let gz = -2050; gz < 2050; gz += step) {
        const h0 = hash2(gx, gz), x = gx + (h0 - 0.5) * 18, z = gz + (hash2(gz, gx) - 0.5) * 18, rx = roadX(z);
        if (h0 < 0.16 || inLot(x, z) || inPoly(PARK, x, z) || inPoly(MALL, x, z) || Math.abs(x - rx) < 42 || wet(x, z)) continue;
        if (x < rx && (z > -430 && z < -170 && x < 220)) continue;
        if (!free(x, z, 32, 30)) continue;
        const tall = hash2(gx + 7, gz - 3), h = tall > 0.93 ? 44 + tall * 30 : 9 + hash2(gx - 5, gz + 9) * 14;
        const bw = 26 + h0 * 20, bd = 24 + tall * 18;
        kit.building({ style: isHi && tall > 0.93 && h0 > 0.55 ? 'glass' : 'hotel', x, z, w: bw, d: bd, h, rot: 0.06, color: tall > 0.93 && h0 > 0.55 ? '#3a5068' : cols[Math.floor(h0 * 5) % 5], roof: 'flat', roofColor: '#c9c3b6', y: 0, lit: tall > 0.93 ? 0.6 : 0.45, reserve: false, roofDetail: false });
        reserveRect(x, z, bw, bd, 0.06);
      }
    }

    // ---------------------------------------------------------------- the sea at night: floodlit turquoise shallows along the corniche, lit boats at anchor and their lights lying on the water
    {
      const wy = ctx.scn.waterY + 0.12, low = quality === 'low';
      const sea = (x, z) => ctx.scn.water(x, z, 60) > 0.6;
      // reflection: broken dashes on the water from (x, z) towards (dx, dz)
      const streak = (x, z, dx, dz, len, color, w = 1.5) => {
        const l = Math.hypot(dx, dz) || 1, ux = dx / l, uz = dz / l, nx = uz * w / 2, nz = -ux * w / 2; let t = 3;
        for (const f of low ? [0.55, 0.3] : [0.34, 0.24, 0.16, 0.1]) {
          const a = t, b = t + len * f; t = b + len * 0.05;
          if (!sea(x + ux * a, z + uz * a) || !sea(x + ux * b, z + uz * b)) continue;
          kit.quad({ points: [[x + ux * a + nx, wy, z + uz * a + nz], [x + ux * b + nx, wy, z + uz * b + nz], [x + ux * b - nx, wy, z + uz * b - nz], [x + ux * a - nx, wy, z + uz * a - nz]], color, mat: 'emis', twoSided: true });
        }
      };
      if (isNight) {
        for (let z = -1180; z < 1320; z += 50) {
          const a = coastX(z), b = coastX(z + 50);
          if (!sea(a - 30, z + 5) || !sea(b - 30, z + 45)) continue;
          kit.quad({ points: [[a - 3, wy - 0.04, z], [b - 3, wy - 0.04, z + 50], [b - 26, wy - 0.04, z + 50], [a - 26, wy - 0.04, z]], color: '#0f4f58', mat: 'emis', twoSided: true });
          kit.quad({ points: [[a - 26, wy - 0.04, z], [b - 26, wy - 0.04, z + 50], [b - 60, wy - 0.04, z + 50], [a - 60, wy - 0.04, z]], color: '#092e36', mat: 'emis', twoSided: true });
          // every lamp of the sea wall throws a short streak out over the shallows
          if (!low || (z / 50) % 2 === 0) streak(a - 6, z, -1, 0.15, 34, '#8a6a3c', 2);
        }
        // the floodlit mosque mirrored in the water round it
        for (const [dx, dz] of [[1, 0.5], [0.4, 1], [1, -0.3], [-0.3, 1]]) streak(-311 + dx * 26, -1225 + dz * 26, dx, dz, 70, '#b9b29a', 2.2);
      }
      // moonlight broken up on the swell: the band of glitter that tells the driver the dark strip beyond the palms is water
      if (isNight) for (let i = 0, n2 = low ? 70 : 190; i < n2; i++) {
        const z = -1500 + hash2(i, 11) * 3000, out = 70 + Math.pow(hash2(i, 23), 0.7) * 760, x = coastX(z) - out, len = 10 + hash2(i, 5) * 26 + out * 0.03, w = 1 + out * 0.004;
        if (!sea(x, z - len / 2) || !sea(x, z + len / 2)) continue;
        const c = hash2(i, 31) > 0.7 ? '#5a7a98' : out > 380 ? '#3a5672' : '#2a4660';
        kit.quad({ points: [[x - w, wy, z - len / 2], [x + w, wy, z - len / 2], [x + w, wy, z + len / 2], [x - w, wy, z + len / 2]], color: c, mat: 'emis', twoSided: true });
      }
      // boats at anchor off the corniche: dhows and motor yachts, every one lit
      const n = low ? 10 : 22;
      for (let i = 0; i < n; i++) {
        const z = -1150 + (i + rng() * 0.6) * (2450 / n), out = 75 + rng() * rng() * 360, x = coastX(z) - out, len = 18 + rng() * 34;
        if (!sea(x, z)) continue;
        if (!kit.yacht({ x, z, len, rot: 2.6 + rng() * 0.8, navy: rng() < 0.3, lit: 0.55 })) continue;
        if (isNight) {
          const warm = rng() < 0.7, h = len * 0.12 + 2.5;
          kit.glow({ at: [x, h, z], color: warm ? '#ffe2b0' : '#cfe6ff', size: 9 });
          streak(x + len * 0.3, z, 1, (rng() - 0.5) * 0.3, 40 + out * 0.3, warm ? '#c9a05e' : '#86a4c6', 3);
        }
      }
      // channel buoys further out
      if (isNight) for (let i = 0; i < (low ? 4 : 9); i++) { const z = -1100 + i * 290, x = coastX(z) - 520 - (i % 3) * 60; if (sea(x, z)) { kit.glow({ at: [x, 3, z], color: i % 2 ? '#ff4a3a' : '#5dff8a', size: gSz(9) }); streak(x + 2, z, 1, 0, 60, i % 2 ? '#7a2018' : '#1f6a38', 1.2); } }
      // the far side of the lagoon: the resort lights on the still water
      if (isNight) for (const [x, z] of [[108, 1040], [92, 1110], [150, 1178], [60, 960], [20, 800]]) { kit.glow({ at: [x, 5, z], color: '#ffd9a0', size: 9 }); streak(x - 6, z, -1, (rng() - 0.5) * 0.4, 44, '#9a7a48', 1.4); }
    }

    // ---------------------------------------------------------------- floodlight masts on the sea side of the lap
    for (let s = 60; s < L; s += kit.q(460, 330, 240)) { const p = behindWall(s, 'R', 4); if (!wet(p.x, p.z)) { kit.floodlight({ x: p.x, z: p.z, h: 30, rot: p.h + PI / 2 }); kit.reserve({ x: p.x, z: p.z, r: 8.5 }); } }
    void groundY;
  },
};
