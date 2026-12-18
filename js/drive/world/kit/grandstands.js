// Procedural grandstands (22-row roofed, 12-row roofed, 12-row open, closed structural end wings)
// and sculpted 3D stadium crowd blocks with varied fan attire, poses, caps, and cheering sway.
// Local frame:
//   +X = along grandstand length (bay spans [-5.0, +5.0], 10 m wide)
//   +Y = up (track deck y = 0; foundation skirt extends to y = -9.5 m for steep cliffside/hillside tracks)
//   +Z = outward away from track (front fascia at z = 0.02, leaving z = -0.04 clear for front banner)
import { FACADE, CHANNEL, TINT_PRIMARY, TINT_SECONDARY, facadeStyle, hash01, lerp } from './ids.js';
import { PropKit, PAL, iBeam, warrenTruss, railingRun } from './propkit.js';
import { standFrontage } from './venue-frontage.js';

export const STAND_GEO = Object.freeze({
  bayW: 10.0,
  tread: 0.80,
  rise: 0.46,
  front: 1.70,
  walk: 1.30,
  skirtDrop: 9.5,
  aisleHalf: 0.68,
});

// Shared 12-seat-per-bay X coordinates (6 per wing across 10 m bay, 0.67 m pitch, leaving central ±0.78 m stair aisle clear)
const SEAT_XS = Object.freeze([
  -4.46, -3.79, -3.12, -2.45, -1.78, -1.11,
   1.11,  1.78,  2.45,  3.12,  3.79,  4.46,
]);

// Muted architectural molded HDPE stadium bucket-seat palette (charcoal / graphite / slate / deep navy-slate)
// Replaces loud orange/red continuous slabs so empty seats read like realistic modern F1 grandstands and let spectators pop.
const SEAT_TONES = Object.freeze([
  [0.21, 0.24, 0.29], // architectural charcoal-slate
  [0.25, 0.28, 0.33], // weathered cool graphite
  [0.18, 0.21, 0.26], // deep anthracite
  [0.28, 0.31, 0.36], // muted steel-slate
  [0.19, 0.23, 0.31], // understated deep stadium navy-slate
  [0.26, 0.26, 0.25], // warm muted stone-grey
]);

// Emit one individual contoured 3D stadium bucket seat at (cx, yTread, zSeat) facing track (-Z).
// 12 tris per seat: pan top + rolled knee lip + curved 3-panel wraparound backrest + solid backrest rear shell.
function emitBucketSeat(k, cx, yTread, zSeat, occRow, tone) {
  const hw = 0.255;       // 0.51 m shell width -> crisp 0.16 m gap between adjacent seats (clear of ±0.82 vomitory wall!)
  const yPan = yTread + 0.265;
  const yTop = yTread + 0.635;
  const zFront = zSeat - 0.21;
  const zBack = zSeat + 0.10;
  const zTop = zSeat + 0.175;
  const wingZ = -0.042;   // ergonomic forward bolster wrap on backrest sides

  // Molded UV-stabilized matte-satin HDPE bucket shell in muted stadium slate/charcoal
  k.plastic(tone, 0.44, 0.14);
  // Seat pan top (+Y) + front rolled knee lip (-Z)
  k.occ(occRow * 0.94);
  k.quadFacing([cx - hw, yPan, zFront], [cx + hw, yPan, zFront], [cx + hw, yPan + 0.015, zBack], [cx - hw, yPan + 0.015, zBack], [0, 1, 0]);
  k.occ(occRow * 0.78);
  k.quadFacing([cx - hw, yPan - 0.055, zFront + 0.01], [cx + hw, yPan - 0.055, zFront + 0.01], [cx + hw, yPan, zFront], [cx - hw, yPan, zFront], [0, -0.25, -0.97]);
  // 3-panel curved ergonomic backrest front (left bolster, center lumbar, right bolster)
  const wMid = hw * 0.54;
  k.occ(occRow * 0.98);
  k.quadFacing([cx - wMid, yPan + 0.01, zBack], [cx + wMid, yPan + 0.01, zBack], [cx + wMid * 0.94, yTop, zTop], [cx - wMid * 0.94, yTop, zTop], [0, 0.18, -0.98]);
  k.occ(occRow * 0.88);
  k.quadFacing([cx - hw, yPan + 0.02, zBack + wingZ], [cx - wMid, yPan + 0.01, zBack], [cx - wMid * 0.94, yTop, zTop], [cx - hw * 0.92, yTop - 0.025, zTop + wingZ], [0.34, 0.18, -0.92]);
  k.quadFacing([cx + wMid, yPan + 0.01, zBack], [cx + hw, yPan + 0.02, zBack + wingZ], [cx + hw * 0.92, yTop - 0.025, zTop + wingZ], [cx + wMid * 0.94, yTop, zTop], [-0.34, 0.18, -0.92]);
  // Solid rear backrest shell (+Z) so bucket backs read closed from oblique/side/elevated cameras
  k.occ(occRow * 0.74);
  k.quadFacing([cx + hw * 0.94, yPan + 0.01, zBack + 0.025], [cx - hw * 0.94, yPan + 0.01, zBack + 0.025], [cx - hw * 0.90, yTop - 0.015, zTop + 0.025], [cx + hw * 0.90, yTop - 0.015, zTop + 0.025], [0, -0.18, 0.98]);
}

// Emit a recessed concrete vomitory tunnel portal in the central aisle (outer cheek at ±0.82, 3.5 cm clear of ±0.855 seat edge).
function emitVomitoryPortal(k, rStart, rEnd) {
  const { tread, rise, front, walk } = STAND_GEO;
  const vx = 0.68;      // matches aisleHalf cleanly
  const wallT = 0.14;   // outer cheek at ±0.82 -> strictly clear of SEAT_XS (±1.11 - 0.255 = ±0.855) & seated torsos!
  const z0 = walk + rStart * tread;
  const z1 = walk + rEnd * tread;
  const y0 = front + rStart * rise;
  const y1 = front + rEnd * rise;
  const headY = y1 + 0.56;

  // Sloped precast concrete U-shaped side cheek parapets tracking the seating rake cleanly
  k.concrete(PAL.concreteLight, 18, 0.28).occ(0.92);
  const cheekPoly = [
    [z0, y0],
    [z1 + 0.06, y0],
    [z1 + 0.06, y1 + 0.98],
    [z0, y0 + 0.98],
  ];
  for (const sx of [-1, 1]) {
    const xInner = sx < 0 ? -vx - wallT : vx;
    const xMid = sx < 0 ? -vx - wallT * 0.5 : vx + wallT * 0.5;
    k.extrude(cheekPoly, [xInner + wallT, 0, 0], [0, 0, 1], [0, 1, 0], wallT, { crease: 45 });
    // Sloped stainless steel crowd-crush top rail along each vomitory cheek parapet
    k.bare(4, 0.30, PAL.alu).occ(0.98);
    k.bar([xMid, y0 + 1.24, z0 + 0.06], [xMid, y1 + 1.24, z1 - 0.04], 0.042, 0.042, { r: 0 });
    for (let pi = 0; pi < 3; pi++) {
      const f = pi === 0 ? 0.08 : pi === 1 ? 0.50 : 0.92;
      const pz = lerp(z0, z1, f);
      const py = lerp(y0, y1, f);
      k.bar([xMid, py + 0.96, pz], [xMid, py + 1.24, pz], 0.034, 0.034, { r: 0 });
    }
    k.concrete(PAL.concreteLight, 18, 0.28).occ(0.92);
  }
  // Overhead concrete lintel header beam spanning across the vomitory throat
  k.box(-vx - wallT, headY, z1 - 0.62, vx + wallT, headY + 0.42, z1 + 0.08, { r: 0.008 });
  // Dark shadowed recessed tunnel throat back wall behind the lintel (cheek parapets & lintel soffit already close sides/ceiling cleanly)
  k.concrete(PAL.concreteDark, 24, 0.46).occ(0.24);
  k.quadFacing([-vx + 0.02, y0, z1 - 0.04], [vx - 0.02, y0, z1 - 0.04], [vx - 0.02, headY - 0.01, z1 - 0.04], [-vx + 0.02, headY - 0.01, z1 - 0.04], [0, 0, -1]);
  // Recessed flat concrete concourse landing deck inside the vomitory entrance (zero steps slicing across!)
  k.concrete(PAL.concreteDark, 20, 0.36).occ(0.68);
  k.quadFacing([-vx + 0.01, y0 + 0.025, z0], [vx - 0.01, y0 + 0.025, z0], [vx - 0.01, y0 + 0.025, z1 - 0.04], [-vx + 0.01, y0 + 0.025, z1 - 0.04], [0, 1, 0]);
  // Subtle warm concourse interior tunnel light strip glowing inside the vomitory throat at dusk/night
  k.emissive([1.0, 0.88, 0.68], 3.0, CHANNEL.NIGHT).occ(1.0);
  k.quadFacing([-vx + 0.14, headY - 0.035, z1 - 0.50], [vx - 0.14, headY - 0.035, z1 - 0.50], [vx - 0.14, headY - 0.035, z1 - 0.30], [-vx + 0.14, headY - 0.035, z1 - 0.30], [0, -1, 0]);
  // Stadium exit / block wayfinding sign mounted on lintel face (-Z, 25 mm clear of graphite housing)
  k.steel(PAL.graphite, 0.38, 0.12).occ(0.94);
  k.box(-0.56, headY + 0.06, z1 - 0.68, 0.56, headY + 0.36, z1 - 0.61, { r: 0.004 });
  k.paint([0.10, 0.54, 0.26], 0.40, 0.12).occ(1.0);
  k.quadFacing([-0.50, headY + 0.10, z1 - 0.705], [0.50, headY + 0.10, z1 - 0.705], [0.50, headY + 0.32, z1 - 0.705], [-0.50, headY + 0.32, z1 - 0.705], [0, 0, -1]);
  // Downstairs pictogram and two arrows on the existing sign, one material.
  k.paint(PAL.offWhite, 0.38, 0);
  const mark = (x, y) => [x, headY + 0.21 + y, z1 - 0.708];
  const bar = (l, r, b, t) => k.quad(mark(l, b), mark(l, t), mark(r, t), mark(r, b));
  for (const x of [-0.31, 0.31]) {
    bar(x - 0.019, x + 0.019, 0, 0.069);
    k.tri(mark(x - 0.072, 0), mark(x + 0.072, 0), mark(x, -0.073));
  }
  for (let i = 0; i < 4; i++) {
    const x = -0.132 + i * 0.066;
    bar(x, x + 0.066, -0.072, -0.036 + i * 0.036);
  }
}

// Emit a continuous mid-level rear mezzanine concourse gallery walkway + tucked steel access stair run
// (strictly y <= 5.75 m so it connects cleanly bay-to-bay below the 6.50 m louver band and 11.34 m rear sponsor banner!).
// Emits simplified mezzanine slab, top concrete deck, handrail & rear paved concourse apron at LOD1 (k.mid) so
// helicopter rear/oblique views read cleanly at 100-260 m, with full outriggers, stair treads & downlights at LOD0.
function emitRearMezzanineAndStairs(k, hw, depth, skirtDrop, rows) {
  // Ground-level paved rear concourse service apron + curb strip (z = depth+0.42..depth+2.20, zero collision impact)
  k.concrete(PAL.concreteDark, 24, 0.36).occ(0.84);
  k.quadFacing(
    [-hw, 0.025, depth + 0.42],
    [hw, 0.025, depth + 0.42],
    [hw, 0.025, depth + 2.18],
    [-hw, 0.025, depth + 2.18],
    [0, 1, 0],
    [0, 0, hw * 2, 0, hw * 2, 1.76, 0, 1.76],
  );
  k.concrete(PAL.concreteLight, 0, 0.24).occ(0.94);
  k.box(-hw, 0.0, depth + 2.14, hw, 0.12, depth + 2.28, { r: 0 });

  if (rows <= 16) return; // 12-row stands use ground-level rear concourse portals only (keeps low sponsor banner unobstructed!)
  const deckY = 4.65;
  const zWall = depth + 0.34;
  const zOut = depth + 1.68;

  // Continuous precast/steel mezzanine concourse gallery slab spanning full 10 m bay width (LOD0 + LOD1)
  k.steel(PAL.steelDark, 0.46, 0.16).occ(0.86);
  k.box(-hw, deckY - 0.18, zWall, hw, deckY, zOut, { r: 0.004 });
  // Lighter anti-slip concrete walking deck top surface so mezzanine shelf reads crisply from helicopter altitude
  k.concrete(PAL.concreteLight, 20, 0.26).occ(0.95);
  k.quadFacing(
    [-hw, deckY + 0.024, zWall + 0.04],
    [hw, deckY + 0.024, zWall + 0.04],
    [hw, deckY + 0.024, zOut - 0.08],
    [-hw, deckY + 0.024, zOut - 0.08],
    [0, 1, 0],
  );

  // Outer stainless balustrade top rail (LOD0 + LOD1)
  k.bare(4, 0.32, PAL.alu).occ(0.96);
  k.bar([-hw, deckY + 1.04, zOut - 0.04], [hw, deckY + 1.04, zOut - 0.04], 0.045, 0.045, { r: 0 });
  if (!k.near) {
    // LOD1 simplified end stanchions + dark stair stringer silhouette
    for (const px of [-hw + 0.25, 0.0, hw - 0.25]) {
      k.bar([px, deckY, zOut - 0.04], [px, deckY + 1.04, zOut - 0.04], 0.04, 0.04, { r: 0 });
    }
    k.steel(PAL.graphite, 0.48, 0.16).occ(0.84);
    k.bar([4.45, 0.08, zOut - 0.40], [1.65, deckY - 0.06, zOut - 0.40], 0.72, 0.16, { r: 0 });
    return;
  }

  // Cantilevered structural steel I-beam outrigger brackets & angled knee braces anchoring gallery to rear columns
  k.steel(PAL.graphite, 0.38, 0.14).occ(0.90);
  for (const bx of [-hw + 0.20, -1.65, 1.65, hw - 0.20]) {
    k.box(bx - 0.09, deckY - 0.34, zWall, bx + 0.09, deckY - 0.18, zOut - 0.06, { r: 0 });
    k.bar([bx, deckY - 1.25, zWall + 0.06], [bx, deckY - 0.22, zOut - 0.18], 0.09, 0.09, { r: 0 });
  }
  // Sleek stainless + horizontal cable architectural balustrade along outer mezzanine edge (max y = 5.70 m!)
  k.bare(4, 0.32, PAL.alu).occ(0.96);
  k.bar([-hw, deckY + 0.68, zOut - 0.04], [hw, deckY + 0.68, zOut - 0.04], 0.024, 0.024, { r: 0 });
  k.bar([-hw, deckY + 0.34, zOut - 0.04], [hw, deckY + 0.34, zOut - 0.04], 0.024, 0.024, { r: 0 });
  for (let px = -hw + 0.20; px <= hw - 0.15; px += 1.92) {
    k.bar([px, deckY, zOut - 0.04], [px, deckY + 1.04, zOut - 0.04], 0.036, 0.036, { r: 0 });
  }
  // Recessed warm soffit downlights tucked underneath mezzanine deck illuminating rear ground concourse at night
  k.emissive([1.0, 0.90, 0.72], 2.8, CHANNEL.NIGHT).occ(1.0);
  for (const lx of [-2.8, 0.0, 2.8]) {
    k.quadFacing([lx + 0.45, deckY - 0.188, zWall + 0.48], [lx - 0.45, deckY - 0.188, zWall + 0.48], [lx - 0.45, deckY - 0.188, zWall + 0.70], [lx + 0.45, deckY - 0.188, zWall + 0.70], [0, -1, 0]);
  }

  // Single tucked steel access stair flight climbing smoothly from ground (x = 4.35, y = 0) to mezzanine (x = 1.65, y = deckY)
  const xBot = 4.45, xTop = 1.65;
  const zSt0 = zWall + 0.26, zSt1 = zOut - 0.18;
  // Ground anchor steel support post at stair toe
  k.bare(2, 0.40, PAL.galv).occ(0.90);
  k.bar([xBot, -skirtDrop, zSt1], [xBot, 1.05, zSt1], 0.11, 0.11, { r: 0 });
  k.bar([xTop, -skirtDrop, zSt1], [xTop, deckY, zSt1], 0.12, 0.12, { r: 0 });
  // Twin sloped galvanized steel stair stringer channels
  k.bar([xBot, 0.06, zSt0], [xTop, deckY - 0.06, zSt0], 0.07, 0.18, { r: 0 });
  k.bar([xBot, 0.06, zSt1], [xTop, deckY - 0.06, zSt1], 0.07, 0.18, { r: 0 });
  // Perforated galvanized/dark steel stair treads along the flight
  k.steel(PAL.graphite, 0.54, 0.16).occ(0.86);
  const nSteps = 9;
  for (let s = 1; s < nSteps; s++) {
    const t = s / nSteps;
    const sx = lerp(xBot, xTop, t);
    const sy = lerp(0.06, deckY - 0.06, t);
    k.box(sx - 0.15, sy - 0.04, zSt0, sx + 0.15, sy + 0.01, zSt1, { r: 0 });
  }
  // Sloped stainless outer stair handrail & mid-rail connecting smoothly into mezzanine balustrade
  k.bare(4, 0.34, PAL.alu).occ(0.96);
  k.bar([xBot, 1.02, zSt1], [xTop, deckY + 1.04, zSt1], 0.042, 0.042, { r: 0 });
  k.bar([xBot, 0.52, zSt1], [xTop, deckY + 0.54, zSt1], 0.026, 0.026, { r: 0 });
}

// Build one 10 m modular grandstand bay with real stepped precast concrete tiers, accessible wheelchair viewing deck,
// yellow safety stair aisle, individual sculpted muted-slate stadium bucket seats, recessed concrete vomitories,
// raked steel frame, external rear stair core, 3D louvered concourse galleries, rear service portals,
// and ribbed standing-seam Warren-truss cantilevered roof with rear gutters & suspended PA speaker pods.
function buildGrandstandBay(lod, { rows = 22, roof = true, seed = 41 } = {}) {
  const k = new PropKit(lod, seed);
  const { bayW, tread, rise, front, walk, skirtDrop, aisleHalf } = STAND_GEO;
  const hw = bayW * 0.5;
  const depth = walk + rows * tread;
  const top = front + rows * rise;

  // ---- 1. Concrete foundation plinth, front concourse parapet, accessible wheelchair deck & glass balustrade
  const baseMark = k.mark();
  // Front concrete plinth wall (z = 0.02..0.42, y = -skirtDrop..2.42) backing the front sponsor quad (z = -0.04, y = 1.4..2.4)
  k.concrete(PAL.concrete, 25, 0.36).occ(0.95);
  k.box(-hw, -skirtDrop, 0.02, hw, 2.42, 0.42, { axis: 'z', r: 0, capA: false });
  k.frontage = standFrontage(k, hw, skirtDrop);
  // Projecting precast concrete coping cap along top of front parapet
  k.concrete(PAL.concreteLight, 0, 0.2).occ(1.0);
  k.box(-hw, 2.42, 0.00, hw, 2.52, 0.48, { r: 0.006 });

  // Front concourse & accessible wheelchair viewing deck slab (z = 0.42..walk, y = front - 0.24..front)
  k.concrete(PAL.concreteDark, 20, 0.32).occ(0.92);
  k.box(-hw, front - 0.24, 0.42, hw, front, walk, { r: 0 });
  if (k.near) {
    // Non-slip accessible wheelchair viewing deck pads flanking central aisle + blue bay marking & tactile yellow kerb strip
    for (const [wx0, wx1] of [[-hw + 0.35, -aisleHalf - 0.35], [aisleHalf + 0.35, hw - 0.35]]) {
      k.rubber(PAL.asphalt, 0.78, 0.08).occ(0.90);
      k.quadFacing([wx0, front + 0.022, 0.46], [wx1, front + 0.022, 0.46], [wx1, front + 0.022, walk - 0.10], [wx0, front + 0.022, walk - 0.10], [0, 1, 0]);
      // Muted blue accessible-zone floor bay marking (20 mm clear of rubber pad)
      k.paint([0.16, 0.34, 0.62], 0.54, 0.14).occ(0.94);
      const cx = 0.5 * (wx0 + wx1);
      k.quadFacing([cx - 0.65, front + 0.042, 0.56], [cx + 0.65, front + 0.042, 0.56], [cx + 0.65, front + 0.042, walk - 0.22], [cx - 0.65, front + 0.042, walk - 0.22], [0, 1, 0]);
      // High-visibility tactile yellow edge border along accessible deck rear lip (non-overlapping with rubber pad)
      k.paint(PAL.yellowSafety, 0.55, 0.20).occ(0.96);
      k.quadFacing([wx0, front + 0.022, walk - 0.10], [wx1, front + 0.022, walk - 0.10], [wx1, front + 0.022, walk - 0.01], [wx0, front + 0.022, walk - 0.01], [0, 1, 0]);
      // Low stainless wheel-stop kick rail along front concrete curb
      k.bare(4, 0.30, PAL.alu).occ(0.96);
      k.bar([wx0, front + 0.14, 0.48], [wx1, front + 0.14, 0.48], 0.036, 0.036, { r: 0 });
    }
  }
  k.ground(baseMark, 1.1, 0.44, 0);

  // Front stainless/glass safety balustrade on top of parapet (y = 2.52..3.02; LOD0 glass+posts, LOD1 steel rail)
  if (k.near) {
    railingRun(k, [[-hw + 0.05, 2.52, 0.24], [hw - 0.05, 2.52, 0.24]], 0.50, {
      glass: true,
      glassColor: PAL.clearGlass,
      glassOpacity: 0.32,
      postGap: 2.0,
      color: PAL.alu,
    });
  } else if (k.mid) {
    k.bare(4, 0.32, PAL.alu).occ(0.96);
    k.bar([-hw, 2.98, 0.24], [hw, 2.98, 0.24], 0.05, 0.04, { r: 0 });
  }

  // ---- 2. Stepped precast concrete seating deck (exact silhouette, with hollow central vomitory opening at LOD0!)
  const deckMark = k.mark();
  const vomLo = rows >= 20 ? 8 : 4;
  const vomHi = rows >= 20 ? 12 : 7;
  if (k.mid) {
    k.concrete(PAL.concrete, 25, 0.28).occ(0.96);
    const stepStr = k.near ? 1 : 2;
    for (let r = 0; r < rows; r += stepStr) {
      const rEnd = Math.min(rows, r + stepStr);
      const z0 = walk + r * tread;
      const z1 = walk + rEnd * tread;
      const y0 = front + r * rise;
      const y1 = front + rEnd * rise;
      const occR = lerp(0.84, 0.96, r / rows);
      // At LOD0 the central stair aisle [-aisleHalf, aisleHalf] is built by dedicated half-step boxes (and recessed vomitory):
      // never emit the main concrete deck through the aisle so half-steps and seating treads cannot be coplanar.
      const xSpans = k.near
        ? [[-hw, -aisleHalf], [aisleHalf, hw]]
        : [[-hw, hw]];
      for (const [xa, xb] of xSpans) {
        const wSpan = xb - xa;
        k.occ(occR * 0.88);
        k.quadFacing([xa, y0, z0], [xb, y0, z0], [xb, y1, z0], [xa, y1, z0], [0, 0, -1], [0, 0, wSpan, 0, wSpan, y1 - y0, 0, y1 - y0]);
        k.occ(occR);
        k.quadFacing([xa, y1, z0], [xb, y1, z0], [xb, y1, z1], [xa, y1, z1], [0, 1, 0], [0, 0, wSpan, 0, wSpan, z1 - z0, 0, z1 - z0]);
      }
    }
    // Sloped precast soffit underneath the seating deck
    k.concrete(PAL.concreteDark, 30, 0.35).occ(0.46);
    const sofA0 = [-hw, front - 0.24, walk], sofA1 = [hw, front - 0.24, walk];
    const sofB1 = [hw, top - 0.38, depth], sofB0 = [-hw, top - 0.38, depth];
    k.quadFacing(sofA0, sofB0, sofB1, sofA1, [0, -1, 0.5], [0, 0, depth, 0, depth, bayW, 0, bayW]);
  } else {
    // LOD2: clean sloped muted-slate seating deck matching LOD1/LOD0 colour & silhouette (strictly <= 112/82 tris -> 0% heavier on low/phone!)
    k.plastic([0.22, 0.25, 0.30], 0.52, 0.12).occ(0.88);
    k.quadFacing([-hw, front, walk], [hw, front, walk], [hw, top, depth], [-hw, top, depth], [0, 1, -0.5]);
    k.paint(PAL.yellowSafety, 0.55, 0.25).occ(0.96);
    k.quadFacing(
      [-aisleHalf, front + 0.10, walk - 0.05],
      [aisleHalf, front + 0.10, walk - 0.05],
      [aisleHalf, top + 0.10, depth - 0.05],
      [-aisleHalf, top + 0.10, depth - 0.05],
      [0, 1, -0.5],
    );
    k.concrete(PAL.concreteDark, 0, 0.35).occ(0.45);
    k.quadFacing([-hw, front - 0.3, walk], [-hw, top - 0.4, depth], [hw, top - 0.4, depth], [hw, front - 0.3, walk], [0, -1, 0.5]);
  }

  // ---- 3. Central stepped stair aisle with yellow safety nosings, stainless handrail & recessed concrete vomitories
  if (k.mid) {
    const stepStr = k.near ? 1 : 2;
    for (let r = 0; r < rows; r += stepStr) {
      if (k.near && r >= vomLo && r < vomHi) continue; // clear opening inside recessed vomitory throat
      const rEnd = Math.min(rows, r + stepStr);
      const z0 = walk + r * tread;
      const y0 = front + r * rise;
      const y1 = front + rEnd * rise;
      const yMid = y0 + rise * 0.5;
      const zMid = z0 + tread * 0.5;
      if (k.near) {
        k.concrete(PAL.concreteDark, 0, 0.3).occ(0.86);
        k.box(-aisleHalf, y0, z0, aisleHalf, yMid, zMid, { r: 0 });
        k.box(-aisleHalf, yMid, zMid, aisleHalf, y0 + rise, z0 + tread, { r: 0 });
        // Yellow safety nosing seated cleanly 20 mm above the upper half-step tread (zero concrete coplanarity)
        k.paint(PAL.yellowSafety, 0.55, 0.25).occ(0.98);
        k.quadFacing(
          [-aisleHalf + 0.02, y0 + rise + 0.020, zMid + 0.01],
          [aisleHalf - 0.02, y0 + rise + 0.020, zMid + 0.01],
          [aisleHalf - 0.02, y0 + rise + 0.020, zMid + 0.11],
          [-aisleHalf + 0.02, y0 + rise + 0.020, zMid + 0.11],
          [0, 1, 0],
        );
      } else {
        // LOD1 (stepStr = 2): sit 42 mm proud of the actual LOD1 tread height y1 (never slicing mid-riser!)
        k.paint(PAL.yellowSafety, 0.55, 0.25).occ(0.98);
        k.quadFacing(
          [-aisleHalf + 0.02, y1 + 0.042, z0 + 0.02],
          [aisleHalf - 0.02, y1 + 0.042, z0 + 0.02],
          [aisleHalf - 0.02, y1 + 0.042, z0 + 0.16],
          [-aisleHalf + 0.02, y1 + 0.042, z0 + 0.16],
          [0, 1, 0],
        );
      }
    }
    if (k.near) {
      // Recessed concrete vomitory tunnel portal with sloped cheek walls, stainless guardrails, dark throat & exit sign
      emitVomitoryPortal(k, vomLo, vomHi);
      // Central tubular brushed-stainless aisle handrail (split cleanly around vomitory portal!)
      k.bare(4, 0.32, PAL.alu).occ(0.96);
      const railSegs = [[0.2, vomLo - 0.35], [vomHi + 0.35, rows - 0.4]];
      for (const [rA, rB] of railSegs) {
        if (rB - rA < 1.5) continue;
        const zA = walk + rA * tread + 0.2, yA = front + rA * rise;
        const zB = walk + rB * tread + 0.2, yB = front + rB * rise;
        k.tube([[0, yA + 0.92, zA], [0, yB + 0.92, zB]], 0.024, 6, { capA: true, capB: true });
        for (let r = Math.ceil(rA); r <= Math.floor(rB); r += 3) {
          const z = walk + r * tread + 0.2, y = front + r * rise;
          k.bar([0, y, z], [0, y + 0.92, z], 0.036, 0.036, { r: 0, capA: false, capB: false });
        }
      }
      // Upper rear accessible concourse guardrail along top row behind seating bowl
      if (rows >= 20) {
        railingRun(k, [[-hw + 0.15, top, depth - 0.14], [hw - 0.15, top, depth - 0.14]], 1.05, {
          glass: false,
          postGap: 2.4,
          color: PAL.alu,
        });
      }
    }
  }

  // ---- 4. Individual sculpted muted-colour stadium bucket seats (LOD0: 12 contoured bucket shells/row aligned 1:1 with SEAT_XS!)
  if (k.near) {
    for (let r = 0; r < rows; r++) {
      const zSeat = walk + r * tread + 0.44;
      const yTread = front + (r + 1) * rise;
      const occR = lerp(0.84, 0.96, r / rows);
      // Subtle stadium tier banding (lower/mid/upper bowl) plus restrained per-seat mosaic tone variation
      const bandIdx = r < Math.floor(rows * 0.35) ? 0 : r < Math.floor(rows * 0.72) ? 1 : 2;
      for (let i = 0; i < SEAT_XS.length; i++) {
        const sh = hash01(seed * 23 + r * 41 + i * 17, 5);
        const baseTone = sh < 0.72 ? SEAT_TONES[bandIdx] : SEAT_TONES[3 + (Math.floor(sh * 29) % 3)];
        const jitter = 0.94 + hash01(seed * 13 + r * 19 + i * 7, 11) * 0.12;
        const tone = [baseTone[0] * jitter, baseTone[1] * jitter, baseTone[2] * jitter];
        emitBucketSeat(k, SEAT_XS[i], yTread, zSeat, occR, tone);
      }
      // Continuous galvanized steel seat-support carrier beam + aisle end-stanchion caps on every row
      k.bare(2, 0.44, PAL.galv).occ(0.76);
      k.bar([-hw + 0.22, yTread + 0.16, zSeat + 0.05], [-aisleHalf - 0.18, yTread + 0.16, zSeat + 0.05], 0.045, 0.045, { r: 0, capA: false, capB: false });
      k.bar([aisleHalf + 0.18, yTread + 0.16, zSeat + 0.05], [hw - 0.22, yTread + 0.16, zSeat + 0.05], 0.045, 0.045, { r: 0, capA: false, capB: false });
    }
  } else if (k.mid) {
    // LOD1: sculpted continuous contoured muted-slate rows matching LOD0 colour seamlessly
    for (let r = 0; r < rows; r += 2) {
      const z = walk + r * tread + 0.44;
      const y = front + (r + 1) * rise;
      const bandTone = r < Math.floor(rows * 0.35) ? SEAT_TONES[0] : r < Math.floor(rows * 0.72) ? SEAT_TONES[1] : SEAT_TONES[2];
      for (const [x0, x1] of [[-hw + 0.14, -aisleHalf - 0.14], [aisleHalf + 0.14, hw - 0.14]]) {
        k.plastic(bandTone, 0.46, 0.14).occ(0.92);
        k.quadFacing([x0, y + 0.26, z - 0.22], [x1, y + 0.26, z - 0.22], [x1, y + 0.28, z + 0.10], [x0, y + 0.28, z + 0.10], [0, 1, 0]);
        k.quadFacing([x0, y + 0.27, z + 0.10], [x1, y + 0.27, z + 0.10], [x1, y + 0.62, z + 0.17], [x0, y + 0.62, z + 0.17], [0, 0.18, -1]);
      }
    }
  }

  // ---- 5. Rear architectural elevation: concourse portals, service doors, 3D louvers, external stair core & exposed steel frame
  const structMark = k.mark();
  const rearTop = roof ? top + 3.75 : top + 1.18;
  const plinthH = 3.25;
  // Ribbed architectural metal cladding backdrop wall (z = depth + 0.24; stays <= depth + 0.37 across rear banner band top-0.65..top+0.95)
  k.facade(facadeStyle(FACADE.STADIUM_CLAD, 0, false), PAL.steelMid, 36, 30, (seed + 5) & 255).occ(0.92);
  k.quadFacing(
    [hw, -skirtDrop, depth + 0.24],
    [-hw, -skirtDrop, depth + 0.24],
    [-hw, rearTop, depth + 0.24],
    [hw, rearTop, depth + 0.24],
    [0, 0, 1],
    [0, 0, bayW, 0, bayW, rearTop + skirtDrop, 0, rearTop + skirtDrop],
  );
  if (k.mid) {
    // Ground-level precast concrete concourse plinth piers + projecting cornice ledge (y = -skirtDrop..plinthH)
    k.concrete(PAL.concreteDark, 24, 0.34).occ(0.88);
    k.box(-hw, -skirtDrop, depth + 0.24, hw, plinthH, depth + 0.44, { r: 0 });
    k.concrete(PAL.concreteLight, 0, 0.22).occ(0.98);
    k.box(-hw, plinthH, depth + 0.24, hw, plinthH + 0.18, depth + 0.56, { r: 0 });

    // External structural steel buttress H-columns dividing rear facade cleanly into architectural bays (z <= depth + 0.37!)
    k.steel(PAL.graphite, 0.38, 0.14).occ(0.92);
    const ribXs = k.near ? [-hw + 0.18, -1.65, 1.65, hw - 0.18] : [-hw + 0.18, hw - 0.18];
    for (const rx of ribXs) {
      k.box(rx - 0.16, plinthH + 0.18, depth + 0.24, rx + 0.16, rearTop - 0.08, depth + 0.37, { r: 0 });
    }

    // Mid-height 3D louvered mechanical & concourse ventilation gallery (strictly above mezzanine rail & below rear sponsor banner!)
    const ventY0 = rows > 16 ? 6.60 : 3.70;
    const ventY1 = ventY0 + 1.35;
    if (ventY1 < top - 0.90) {
      // Recessed dark louver plenum back
      k.steel(PAL.graphite, 0.58, 0.14).occ(0.62);
      k.box(-hw + 0.34, ventY0, depth + 0.25, hw - 0.34, ventY1, depth + 0.36, { r: 0 });
      // Projecting aluminum header drip flashing & angled sill
      k.bare(1, 0.34, PAL.alu).occ(0.98);
      k.box(-hw, ventY1, depth + 0.24, hw, ventY1 + 0.13, depth + 0.52, { r: 0 });
      k.box(-hw, ventY0 - 0.12, depth + 0.24, hw, ventY0, depth + 0.50, { r: 0 });
      // Real 3D horizontal louver blades at LOD0
      if (k.near) {
        k.steel(PAL.steelLight, 0.42, 0.12).occ(0.90);
        const nSlats = 5;
        for (let sl = 0; sl < nSlats; sl++) {
          const sy = ventY0 + 0.14 + (sl / (nSlats - 1)) * (ventY1 - ventY0 - 0.28);
          k.quadFacing(
            [hw - 0.34, sy - 0.05, depth + 0.45],
            [-hw + 0.34, sy - 0.05, depth + 0.45],
            [-hw + 0.34, sy + 0.05, depth + 0.37],
            [hw - 0.34, sy + 0.05, depth + 0.37],
            [0, -0.58, 0.81],
          );
        }
      }
      // Exposed rear diagonal structural steel cross-bracing in upper panel (LOD0 + LOD1 for crisp heli back-of-house!)
      if (rows > 16) {
        k.steel(PAL.steelDark, 0.40, 0.14).occ(0.86);
        const brY0 = ventY1 + 0.18, brY1 = top - 0.82;
        if (brY1 - brY0 > 1.2) {
          k.bar([-hw + 0.20, brY0, depth + 0.32], [-1.65, brY1, depth + 0.32], 0.11, 0.11, { r: 0 });
          k.bar([-1.65, brY0, depth + 0.32], [-hw + 0.20, brY1, depth + 0.32], 0.11, 0.11, { r: 0 });
          k.bar([1.65, brY0, depth + 0.32], [hw - 0.20, brY1, depth + 0.32], 0.11, 0.11, { r: 0 });
          k.bar([hw - 0.20, brY0, depth + 0.32], [1.65, brY1, depth + 0.32], 0.11, 0.11, { r: 0 });
        }
      }
    }

    // Upper rear architectural cornice fascia + restrained circuit-tinted accent stripe cleanly above rear sponsor banner band
    const fasY0 = roof ? rearTop - 0.82 : rearTop - 0.32;
    k.steel(PAL.graphite, 0.36, 0.12).occ(0.98);
    k.box(-hw, fasY0, depth + 0.24, hw, rearTop + 0.12, depth + 0.56, { r: 0 });
    if (roof) {
      k.paint(TINT_PRIMARY, 0.44, 0.14).occ(0.96);
      k.quadFacing(
        [hw, fasY0 + 0.18, depth + 0.592],
        [-hw, fasY0 + 0.18, depth + 0.592],
        [-hw, fasY0 + 0.42, depth + 0.592],
        [hw, fasY0 + 0.42, depth + 0.592],
        [0, 0, 1],
      );
    }

    // Ground concourse service/vomitory portals & projecting canopies (dark frames + canopies at LOD0/LOD1; full doors/mullions at LOD0)
    const dx0 = -4.15, dx1 = -2.05;
    k.steel(PAL.graphite, 0.54, 0.14).occ(0.55);
    k.box(dx0 - 0.10, 0.0, depth + 0.42, dx1 + 0.10, 2.74, depth + 0.52, { r: 0.004 });
    k.box(-1.38, 0.0, depth + 0.42, 1.38, 2.82, depth + 0.54, { r: 0.004 });
    k.darkGlass(PAL.darkGlass, 0.14, 0.55).occ(0.76);
    k.quadFacing([1.26, 0.06, depth + 0.562], [-1.26, 0.06, depth + 0.562], [-1.26, 2.70, depth + 0.562], [1.26, 2.70, depth + 0.562], [0, 0, 1]);
    // Cantilevered brushed-aluminum entrance canopies over both rear concourse portals (LOD0 + LOD1!)
    k.bare(2, 0.34, PAL.alu).occ(0.98);
    k.box(dx0 - 0.30, 2.82, depth + 0.44, dx1 + 0.30, 2.96, depth + 1.32, { r: 0.004 });
    k.box(-1.54, 2.82, depth + 0.44, 1.54, 2.96, depth + 1.32, { r: 0.004 });

    // Continuous mid-level rear mezzanine concourse gallery + rear paved service apron (LOD0 + simplified LOD1!)
    emitRearMezzanineAndStairs(k, hw, depth, skirtDrop, rows);

    if (k.near) {
      // Twin steel service door leaves, transom glass, stainless panic bars & canopy tension tie rods
      k.steel(PAL.steelMid, 0.46, 0.16).occ(0.84);
      k.box(dx0, 0.04, depth + 0.44, -3.14, 2.34, depth + 0.50, { r: 0.004 });
      k.box(-3.06, 0.04, depth + 0.44, dx1, 2.34, depth + 0.50, { r: 0.004 });
      k.darkGlass(PAL.darkGlass, 0.12, 0.60).occ(0.88);
      k.quadFacing([dx1, 2.38, depth + 0.542], [dx0, 2.38, depth + 0.542], [dx0, 2.66, depth + 0.542], [dx1, 2.66, depth + 0.542], [0, 0, 1]);
      k.bare(4, 0.28, PAL.alu).occ(0.98);
      k.box(dx0 + 0.14, 1.04, depth + 0.50, -3.26, 1.12, depth + 0.56, { r: 0.002 });
      k.box(-2.94, 1.04, depth + 0.50, dx1 - 0.14, 1.12, depth + 0.56, { r: 0.002 });
      k.bare(2, 0.34, PAL.alu).occ(0.98);
      k.bar([dx0 - 0.12, 2.94, depth + 1.24], [dx0 - 0.12, 3.65, depth + 0.44], 0.032, 0.032, { r: 0 });
      k.bar([dx1 + 0.12, 2.94, depth + 1.24], [dx1 + 0.12, 3.65, depth + 0.44], 0.032, 0.032, { r: 0 });

      // Central public concourse glazed entry portal mullions + gate sign plaque
      k.bare(4, 0.30, PAL.alu).occ(0.96);
      for (const mx of [-0.62, 0.0, 0.62]) {
        k.box(mx - 0.03, 0.06, depth + 0.55, mx + 0.03, 2.70, depth + 0.60, { r: 0 });
      }
      k.box(-1.26, 2.18, depth + 0.55, 1.26, 2.24, depth + 0.60, { r: 0 });
      k.paint([0.10, 0.52, 0.26], 0.42, 0.12).occ(0.98);
      k.quadFacing([0.65, 2.84, depth + 1.345], [-0.65, 2.84, depth + 1.345], [-0.65, 2.94, depth + 1.345], [0.65, 2.94, depth + 1.345], [0, 0, 1]);

      // Vertical galvanized rainwater downspout recessed cleanly behind rear sponsor banner plane (z = depth + 0.30 < depth + 0.40)
      k.bare(2, 0.36, PAL.galv).occ(0.92);
      const pipeTop = roof ? top + 3.65 : rearTop - 0.10;
      k.cyl([-4.62, -0.4, depth + 0.30], [-4.62, pipeTop, depth + 0.30], 0.068, 0.068, 6, { capB: true });
      for (let py = 1.5; py < pipeTop - 0.6; py += 3.0) {
        if (py > top - 0.70 && py < top + 0.98) continue;
        k.box(-4.72, py - 0.03, depth + 0.24, -4.52, py + 0.03, depth + 0.37, { r: 0 });
      }
    }
  }

  // Inner upper back wall facing spectators (-Z, closes sky gap behind top seating row!)
  k.steel(PAL.steelMid, 0.50, 0.14).occ(0.76);
  k.quadFacing(
    [-hw, top, depth + 0.04],
    [hw, top, depth + 0.04],
    [hw, rearTop, depth + 0.04],
    [-hw, rearTop, depth + 0.04],
    [0, 0, -1],
  );
  if (!roof) {
    k.bare(1, 0.36, PAL.alu).occ(1.0);
    k.box(-hw, rearTop, depth - 0.02, hw, rearTop + 0.14, depth + 0.38, { r: 0.004 });
    // Cantilevered rear steward & broadcast walkway deck cleanly between louver band (5.05 m) and rear banner (top - 0.65 m)
    if (k.mid) {
      const catY = top - 1.74;
      k.steel(PAL.graphite, 0.46, 0.16).occ(0.88);
      k.box(-hw, catY - 0.14, depth + 0.24, hw, catY, depth + 1.18, { r: 0.004 });
      k.concrete(PAL.concreteLight, 18, 0.28).occ(0.94);
      k.quadFacing(
        [-hw, catY + 0.024, depth + 0.28],
        [hw, catY + 0.024, depth + 0.28],
        [hw, catY + 0.024, depth + 1.12],
        [-hw, catY + 0.024, depth + 1.12],
        [0, 1, 0],
      );
      k.bare(4, 0.32, PAL.alu).occ(0.96);
      k.bar([-hw, catY + 0.94, depth + 1.14], [hw, catY + 0.94, depth + 1.14], 0.042, 0.042, { r: 0 });
      if (k.near) {
        k.bar([-hw, catY + 0.48, depth + 1.14], [hw, catY + 0.48, depth + 1.14], 0.024, 0.024, { r: 0 });
        for (const px of [-hw + 0.22, -1.65, 1.65, hw - 0.22]) {
          k.bar([px, catY, depth + 1.14], [px, catY + 0.94, depth + 1.14], 0.036, 0.036, { r: 0 });
          k.bar([px, catY - 0.72, depth + 0.28], [px, catY - 0.10, depth + 1.08], 0.08, 0.08, { r: 0 });
        }
      }
    }
  }

  // Structural raked steel portal frame: sloped I-beam rakers, H-columns, under-deck tie beams & X-bracing
  k.steel(PAL.steelDark, 0.42, 0.16).occ(0.84);
  const colXs = [-hw + 0.18, hw - 0.18];
  const midZ = walk + depth * 0.48;
  const midY = front + (midZ - walk) / tread * rise - 0.34;
  for (const cx of colXs) {
    if (k.mid) {
      iBeam(k, [cx, front - 0.34, 0.32], [cx, top - 0.46, depth + 0.12], 0.40, 0.24, 0.034, 0.040);
      k.bar([cx, -skirtDrop, midZ], [cx, midY, midZ], 0.28, 0.28, { r: 0.005 });
      if (k.near) {
        // Secondary raked steel knee brace from mid-column up to sloped raker beam
        const knZ = lerp(midZ, depth, 0.45);
        const knY = lerp(midY, top - 0.46, 0.45);
        k.bar([cx, midY - 2.6, midZ], [cx, knY, knZ], 0.14, 0.14, { r: 0 });
      }
    }
    const mastTop = roof ? top + 4.95 : rearTop;
    k.bar([cx, -skirtDrop, depth + 0.06], [cx, mastTop, depth + 0.06], 0.36, 0.36, { r: 0 });
  }
  if (k.mid) {
    k.steel(PAL.steelMid, 0.46, 0.18).occ(0.70);
    k.bar([-hw, midY - 0.3, midZ], [hw, midY - 0.3, midZ], 0.18, 0.24, { r: 0 });
    k.bar([-hw, 0.5, midZ], [hw, midY - 0.4, midZ], 0.10, 0.10, { r: 0 });
    k.bar([hw, 0.5, midZ], [-hw, midY - 0.4, midZ], 0.10, 0.10, { r: 0 });
  }
  k.ground(structMark, 1.4, 0.45, 0);

  // ---- 6. Cantilevered Warren-truss stadium roof: trusses, purlins, standing-seam ribs, gutters, deep fascia & PA pods
  if (roof) {
    const zRear = depth + 0.65;
    const zFront = -1.45;
    const yRear = top + 3.65;
    const yFront = top + (rows > 16 ? 5.15 : 4.55);
    const trussH = rows > 16 ? 1.12 : 0.90;

    if (k.near) {
      k.steel(PAL.steelLight, 0.38, 0.12).occ(0.95);
      const nBays = rows > 16 ? 6 : 4;
      for (const cx of colXs) {
        warrenTruss(
          k,
          [cx, yRear + trussH * 0.5, zRear],
          [cx, yFront + trussH * 0.5, zFront],
          0.26,
          trussH,
          nBays,
          { chordR: 0.072, webR: 0.036, squareChords: true, planBracing: false },
        );
        // Heavy rear steel tension backstay strut + gusseted roof mast head
        const stayMidZ = lerp(zRear, zFront, 0.52);
        const stayMidY = lerp(yRear, yFront, 0.52) + trussH;
        k.steel(PAL.steelDark, 0.4, 0.12).occ(0.96);
        k.bar([cx, top + 4.92, depth + 0.06], [cx, stayMidY, stayMidZ], 0.095, 0.095, { r: 0 });
      }
      // Cross-bay underside wind-bracing X-rods between the two cantilevered roof trusses
      k.bare(2, 0.40, PAL.galv).occ(0.86);
      for (const [t0, t1] of [[0.20, 0.55], [0.55, 0.88]]) {
        const za = lerp(zRear, zFront, t0), ya = lerp(yRear, yFront, t0) + trussH * 0.12;
        const zb = lerp(zRear, zFront, t1), yb = lerp(yRear, yFront, t1) + trussH * 0.12;
        k.bar([-hw + 0.25, ya, za], [hw - 0.25, yb, zb], 0.042, 0.042, { r: 0 });
        k.bar([hw - 0.25, ya, za], [-hw + 0.25, yb, zb], 0.042, 0.042, { r: 0 });
      }
    } else if (k.mid) {
      k.steel(PAL.steelLight, 0.40, 0.12).occ(0.94);
      for (const cx of colXs) {
        k.bar([cx, yRear + trussH, zRear], [cx, yFront + trussH, zFront], 0.22, 0.18, { r: 0 });
        k.bar([cx, yRear, zRear], [cx, yFront, zFront], 0.22, 0.18, { r: 0 });
        const stayMidZ = lerp(zRear, zFront, 0.52);
        const stayMidY = lerp(yRear, yFront, 0.52) + trussH;
        k.bar([cx, top + 4.92, depth + 0.06], [cx, stayMidY, stayMidZ], 0.09, 0.09, { r: 0 });
      }
    } else {
      k.steel(PAL.steelLight, 0.42, 0.14).occ(0.92);
      for (const cx of colXs) {
        k.bar([cx, yRear + trussH * 0.5, zRear], [cx, yFront + trussH * 0.5, zFront], 0.28, trussH * 0.8, { r: 0 });
      }
    }

    // Longitudinal roof Z-purlins
    if (k.mid) {
      const nPur = k.near ? 6 : 3;
      k.steel(PAL.steelMid, 0.44, 0.14).occ(0.84);
      for (let i = 0; i <= nPur; i++) {
        const t = i / nPur;
        const pz = lerp(zRear, zFront, t);
        const py = lerp(yRear, yFront, t) + trussH + 0.06;
        k.bar([-hw, py, pz], [hw, py, pz], 0.11, 0.15, { r: 0 });
      }
    }

    // Multi-zone architectural standing-seam stadium roof (+Y top skin), recessed skylight strip,
    // external structural roof-truss spine battens, above-deck mast pylons + tension stays, rear technical
    // slate apron, maintenance catwalk, perimeter fall-arrest rail & rooftop HVAC/hatch units (LOD0 + LOD1;
    // LOD2 keeps 3 crisp material zones for +4 tris total so low/phone stays lightweight while eliminating bare slabs!).
    const topOff = trussH + 0.16;
    const zDeck0 = zFront - 0.15;
    const zDeck1 = zRear + 0.15;
    const yDeck0 = yFront + topOff;
    const yDeck1 = yRear + topOff;
    const yRoofAt = (z) => lerp(yDeck0, yDeck1, (z - zDeck0) / (zDeck1 - zDeck0));
    const zSky0 = lerp(zDeck0, zDeck1, 0.34);
    const zSky1 = lerp(zDeck0, zDeck1, 0.49);
    const zTech = lerp(zDeck0, zDeck1, 0.72);
    const chord = zDeck1 - zDeck0;

    // 1. Front architectural titanium-silver standing-seam canopy zone (zDeck0 .. zSky0)
    k.roofing(1, [0.76, 0.79, 0.83], 0.32).occ(1.0);
    k.quadFacing(
      [-hw, yDeck0, zDeck0],
      [hw, yDeck0, zDeck0],
      [hw, yRoofAt(zSky0), zSky0],
      [-hw, yRoofAt(zSky0), zSky0],
      [0, 1, 0],
      [0, 0, bayW, 0, bayW, chord * 0.34, 0, chord * 0.34],
    );
    // 2. Mid-chord dark-tinted polycarbonate daylighting skylight band (zSky0 .. zSky1)
    const skyPad = k.mid ? 0.34 : 0.0;
    if (k.mid) {
      // Narrow silver side margin panels framing the recessed skylight within each 10 m bay
      k.quadFacing([-hw, yRoofAt(zSky0), zSky0], [-hw + skyPad, yRoofAt(zSky0), zSky0], [-hw + skyPad, yRoofAt(zSky1), zSky1], [-hw, yRoofAt(zSky1), zSky1], [0, 1, 0]);
      k.quadFacing([hw - skyPad, yRoofAt(zSky0), zSky0], [hw, yRoofAt(zSky0), zSky0], [hw, yRoofAt(zSky1), zSky1], [hw - skyPad, yRoofAt(zSky1), zSky1], [0, 1, 0]);
    }
    k.darkGlass([0.13, 0.19, 0.26], 0.10, 0.56).occ(0.92);
    k.quadFacing(
      [-hw + skyPad, yRoofAt(zSky0) + 0.012, zSky0],
      [hw - skyPad, yRoofAt(zSky0) + 0.012, zSky0],
      [hw - skyPad, yRoofAt(zSky1) + 0.012, zSky1],
      [-hw + skyPad, yRoofAt(zSky1) + 0.012, zSky1],
      [0, 1, 0],
    );
    // 3. Secondary mid-canopy standing-seam deck (zSky1 .. zTech) — subtle cool architectural tone step
    k.roofing(1, [0.70, 0.73, 0.78], 0.36).occ(0.98);
    k.quadFacing(
      [-hw, yRoofAt(zSky1), zSky1],
      [hw, yRoofAt(zSky1), zSky1],
      [hw, yRoofAt(zTech), zTech],
      [-hw, yRoofAt(zTech), zTech],
      [0, 1, 0],
      [0, 0, bayW, 0, bayW, chord * 0.23, 0, chord * 0.23],
    );
    // 4. Rear dark-slate weathered technical equipment & maintenance roof apron (zTech .. zDeck1)
    k.roofing(2, [0.32, 0.35, 0.39], 0.42).occ(0.92);
    k.quadFacing(
      [-hw, yRoofAt(zTech), zTech],
      [hw, yRoofAt(zTech), zTech],
      [hw, yDeck1, zDeck1],
      [-hw, yDeck1, zDeck1],
      [0, 1, 0],
      [0, 0, bayW, 0, bayW, chord * 0.28, 0, chord * 0.28],
    );

    // LOD0 + LOD1 Helicopter-distance roof architecture: structural spine battens, transverse curbs,
    // skylight mullions, above-deck steel mast pylons + tension stay cables, rear catwalk & HVAC/hatch units!
    if (k.mid) {
      // Bold dark-graphite above-roof structural truss spine battens dividing every 10 m bay into crisp 5 m bays
      k.steel(PAL.graphite, 0.36, 0.14).occ(0.96);
      for (const [rx, rw, rh] of [[-hw + 0.18, 0.34, 0.24], [0.0, 0.22, 0.16], [hw - 0.18, 0.34, 0.24]]) {
        k.bar([rx, yDeck0 + rh * 0.5, zDeck0 + 0.04], [rx, yDeck1 + rh * 0.5, zDeck1 - 0.04], rw, rh, { r: 0 });
      }
      // Transverse structural expansion curbs framing skylight window & rear technical deck transition
      k.steel(PAL.steelDark, 0.38, 0.14).occ(0.96);
      for (const zc of [zSky0, zSky1, zTech]) {
        const yc = yRoofAt(zc);
        k.bar([-hw, yc + 0.09, zc], [hw, yc + 0.09, zc], 0.16, 0.16, { r: 0 });
      }
      // Skylight anodized aluminum glazing mullions
      const nMul = k.near ? 5 : 3;
      k.bare(1, 0.32, PAL.alu).occ(0.98);
      for (let i = 1; i <= nMul; i++) {
        const mx = lerp(-hw + skyPad, hw - skyPad, i / (nMul + 1));
        k.bar([mx, yRoofAt(zSky0) + 0.05, zSky0], [mx, yRoofAt(zSky1) + 0.05, zSky1], 0.075, 0.08, { r: 0 });
      }

      // External tapered steel stadium mast pylons rising above rear roof deck + tension stay cables to roof spines!
      const mastZ = depth + 0.06;
      const mastBaseY = yRoofAt(mastZ) - 0.08;
      const mastTopY = yDeck1 + (rows > 16 ? 2.65 : 1.80);
      const zAnc1 = lerp(zDeck1, zDeck0, 0.44);
      const zAnc2 = lerp(zDeck1, zDeck0, 0.76);
      for (const cx of colXs) {
        // Tapered steel mast spire above rear roof
        k.steel(PAL.steelLight, 0.36, 0.12).occ(0.98);
        k.bar([cx, mastBaseY, mastZ], [cx, mastTopY, mastZ], 0.26, 0.26, { r: 0 });
        // Dark-graphite mast head anchor clevis + collar flange
        k.steel(PAL.graphite, 0.34, 0.12).occ(1.0);
        k.box(cx - 0.20, mastTopY - 0.24, mastZ - 0.20, cx + 0.20, mastTopY + 0.08, mastZ + 0.20, { r: 0 });
        // Primary & secondary galvanized tension stay cables fanning forward from mast apex to roof spine saddles
        k.bare(2, 0.34, PAL.galv).occ(0.98);
        k.bar([cx, mastTopY - 0.12, mastZ - 0.10], [cx, yRoofAt(zAnc1) + 0.20, zAnc1], 0.065, 0.065, { r: 0 });
        if (rows > 16) {
          k.bar([cx, mastTopY - 0.08, mastZ - 0.10], [cx, yRoofAt(zAnc2) + 0.20, zAnc2], 0.058, 0.058, { r: 0 });
        }
        // Short rear tie-down strut anchoring mast apex back to rear gutter pier
        k.bar([cx, mastTopY - 0.14, mastZ + 0.10], [cx, yDeck1 + 0.08, zDeck1 - 0.12], 0.06, 0.06, { r: 0 });
        // Raised graphite cable anchor saddle plates on roof spine
        k.steel(PAL.graphite, 0.36, 0.12).occ(0.96);
        k.box(cx - 0.22, yRoofAt(zAnc1) + 0.02, zAnc1 - 0.22, cx + 0.22, yRoofAt(zAnc1) + 0.30, zAnc1 + 0.22, { r: 0 });
        if (rows > 16) {
          k.box(cx - 0.22, yRoofAt(zAnc2) + 0.02, zAnc2 - 0.22, cx + 0.22, yRoofAt(zAnc2) + 0.30, zAnc2 + 0.22, { r: 0 });
        }
      }

      // Continuous rear anti-slip steel maintenance catwalk + perimeter galvanized fall-arrest safety rail
      const zCat0 = zDeck1 - 1.12;
      const zCat1 = zDeck1 - 0.22;
      k.steel(PAL.graphite, 0.56, 0.18).occ(0.90);
      k.quadFacing(
        [-hw + 0.35, yRoofAt(zCat0) + 0.04, zCat0],
        [hw - 0.35, yRoofAt(zCat0) + 0.04, zCat0],
        [hw - 0.35, yRoofAt(zCat1) + 0.04, zCat1],
        [-hw + 0.35, yRoofAt(zCat1) + 0.04, zCat1],
        [0, 1, 0],
      );
      if (k.near) {
        // High-visibility safety-yellow inner catwalk edge curb strip (22 mm clear of catwalk surface)
        k.paint(PAL.yellowSafety, 0.50, 0.20).occ(0.98);
        k.quadFacing(
          [-hw + 0.35, yRoofAt(zCat0) + 0.062, zCat0],
          [hw - 0.35, yRoofAt(zCat0) + 0.062, zCat0],
          [hw - 0.35, yRoofAt(zCat0 + 0.12) + 0.062, zCat0 + 0.12],
          [-hw + 0.35, yRoofAt(zCat0 + 0.12) + 0.062, zCat0 + 0.12],
          [0, 1, 0],
        );
      }
      const railZ = zDeck1 - 0.16;
      const railBaseY = yRoofAt(railZ);
      k.bare(2, 0.36, PAL.galv).occ(0.96);
      k.bar([-hw + 0.22, railBaseY + 0.96, railZ], [hw - 0.22, railBaseY + 0.96, railZ], 0.045, 0.045, { r: 0 });
      if (k.near) {
        k.bar([-hw + 0.22, railBaseY + 0.48, railZ], [hw - 0.22, railBaseY + 0.48, railZ], 0.026, 0.026, { r: 0 });
        for (let px = -hw + 0.45; px <= hw - 0.40; px += 2.25) {
          k.bar([px, railBaseY, railZ], [px, railBaseY + 0.96, railZ], 0.036, 0.036, { r: 0 });
        }
      } else {
        for (const px of [-hw + 0.45, 0.0, hw - 0.45]) {
          k.bar([px, railBaseY, railZ], [px, railBaseY + 0.96, railZ], 0.04, 0.04, { r: 0 });
        }
      }

      // Rooftop HVAC air-handling chiller cabinet (left sub-bay) + cable penthouse / roof access hatch (right sub-bay)
      const zEq0 = zTech + 0.42;
      const zEq1 = Math.min(zCat0 - 0.26, zTech + (rows > 16 ? 2.25 : 1.55));
      if (zEq1 - zEq0 > 0.75) {
        const yEqBase = Math.min(yRoofAt(zEq0), yRoofAt(zEq1));
        const hvacH = rows > 16 ? 1.12 : 0.74;
        const hx0 = -3.75, hx1 = -1.15;
        // Raised steel dunnage support skids leveling HVAC cabinet cleanly onto sloped roof deck
        k.steel(PAL.graphite, 0.44, 0.16).occ(0.84);
        k.box(hx0 - 0.08, yEqBase - 0.16, zEq0 + 0.12, hx1 + 0.08, yEqBase + 0.14, zEq0 + 0.28, { r: 0 });
        k.box(hx0 - 0.08, yEqBase - 0.16, zEq1 - 0.28, hx1 + 0.08, yEqBase + 0.14, zEq1 - 0.12, { r: 0 });
        // Weathered powder-coated HVAC unit cabinet body + dark top bezel lid
        k.steel(PAL.steelMid, 0.46, 0.18).occ(0.94);
        k.box(hx0, yEqBase + 0.12, zEq0, hx1, yEqBase + 0.12 + hvacH, zEq1, { r: 0.008 });
        k.steel(PAL.graphite, 0.50, 0.16).occ(0.86);
        k.box(hx0 + 0.10, yEqBase + 0.12 + hvacH, zEq0 + 0.10, hx1 - 0.10, yEqBase + 0.18 + hvacH, zEq1 - 0.10, { r: 0 });
        // Recessed dark intake louver grilles on front & rear faces of chiller cabinet (22 mm clear)
        k.quadFacing([hx0 + 0.16, yEqBase + 0.24, zEq0 - 0.022], [hx1 - 0.16, yEqBase + 0.24, zEq0 - 0.022], [hx1 - 0.16, yEqBase + hvacH - 0.06, zEq0 - 0.022], [hx0 + 0.16, yEqBase + hvacH - 0.06, zEq0 - 0.022], [0, 0, -1]);
        k.quadFacing([hx1 - 0.16, yEqBase + 0.24, zEq1 + 0.022], [hx0 + 0.16, yEqBase + 0.24, zEq1 + 0.022], [hx0 + 0.16, yEqBase + hvacH - 0.06, zEq1 + 0.022], [hx1 - 0.16, yEqBase + hvacH - 0.06, zEq1 + 0.022], [0, 0, 1]);
        if (k.near) {
          // Twin circular rooftop exhaust fan shrouds + dark recessed fan openings
          const fanR = Math.min(0.42, (zEq1 - zEq0) * 0.34);
          const fanZ = (zEq0 + zEq1) * 0.5;
          const fanY0 = yEqBase + 0.16 + hvacH;
          for (const fx of [hx0 + 0.72, hx1 - 0.72]) {
            k.bare(2, 0.38, PAL.galv).occ(0.96);
            k.cyl([fx, fanY0, fanZ], [fx, fanY0 + 0.24, fanZ], fanR, fanR * 0.94, 8, { capB: true });
            k.steel(PAL.graphite, 0.70, 0.18).occ(0.55);
            k.cyl([fx, fanY0 + 0.22, fanZ], [fx, fanY0 + 0.255, fanZ], fanR * 0.80, fanR * 0.80, 8, { capB: true });
          }
        }

        // Right sub-bay galvanized roof access hatch + electrical junction penthouse
        const px0 = 1.65, px1 = 3.45;
        const pH = rows > 16 ? 0.54 : 0.42;
        k.steel(PAL.steelDark, 0.44, 0.16).occ(0.92);
        k.box(px0, yEqBase - 0.12, zEq0 + 0.10, px1, yEqBase + pH, zEq1 - 0.12, { r: 0.006 });
        k.bare(2, 0.34, PAL.alu).occ(0.98);
        k.box(px0 - 0.06, yEqBase + pH, zEq0 + 0.04, px1 + 0.06, yEqBase + pH + 0.08, zEq1 - 0.06, { r: 0.004 });
        if (k.near) {
          // Galvanized cable conduit tray linking rooftop HVAC cabinet to electrical penthouse across center spine
          const cz = (zEq0 + zEq1) * 0.5;
          k.bare(2, 0.36, PAL.galv).occ(0.90);
          k.box(hx1, yRoofAt(cz) + 0.06, cz - 0.14, px0, yRoofAt(cz) + 0.16, cz + 0.14, { r: 0 });
        }
      }
    }

    if (k.near) {
      // Fine architectural standing-seam corrugation ribs across front & mid canopy zones (skipping skylight window!)
      k.steel(PAL.steelMid, 0.38, 0.14).occ(0.94);
      for (let i = 1; i <= 7; i++) {
        if (i === 4) continue; // centerline already carries bold structural spine batten
        const rx = -hw + 0.18 + (i / 8) * (bayW - 0.36);
        k.bar([rx, yDeck0 + 0.045, zDeck0 + 0.06], [rx, yRoofAt(zSky0) + 0.045, zSky0 - 0.04], 0.07, 0.09, { r: 0 });
        k.bar([rx, yRoofAt(zSky1) + 0.045, zSky1 + 0.04], [rx, yRoofAt(zTech) + 0.045, zTech - 0.04], 0.07, 0.09, { r: 0 });
      }
    }

    // Acoustic underside roof soffit (-Y)
    k.steel(PAL.steelMid, 0.52, 0.12).occ(0.64);
    k.quadFacing(
      [hw, yFront + topOff - 0.10, zFront - 0.10],
      [-hw, yFront + topOff - 0.10, zFront - 0.10],
      [-hw, yRear + topOff - 0.10, zRear + 0.10],
      [hw, yRear + topOff - 0.10, zRear + 0.10],
      [0, -1, 0],
    );

    // Deep stepped architectural front nose fascia board (multi-plane graphite + aluminum top drip flashing + restrained accent stripe)
    k.steel(PAL.graphite, 0.36, 0.10).occ(1.0);
    k.box(-hw, yFront + topOff - 0.56, zFront - 0.28, hw, yFront + topOff + 0.12, zFront - 0.06, { r: 0.008 });
    if (k.mid) {
      // Projecting anodized aluminum top drip coping & lower fascia soffit lip
      k.bare(1, 0.30, PAL.alu).occ(1.0);
      k.box(-hw, yFront + topOff + 0.12, zFront - 0.34, hw, yFront + topOff + 0.19, zFront - 0.04, { r: 0.004 });
      k.box(-hw, yFront + topOff - 0.62, zFront - 0.32, hw, yFront + topOff - 0.56, zFront - 0.04, { r: 0.004 });
    }
    k.paint(TINT_PRIMARY, 0.44, 0.14).occ(0.96);
    k.quadFacing(
      [-hw, yFront + topOff - 0.36, zFront - 0.308],
      [hw, yFront + topOff - 0.36, zFront - 0.308],
      [hw, yFront + topOff - 0.20, zFront - 0.308],
      [-hw, yFront + topOff - 0.20, zFront - 0.308],
      [0, 0, -1],
    );

    // Real 3D Rear Rainwater Box Gutter & Scupper Collector Box feeding directly into vertical rear downspout (-4.62)
    if (k.mid) {
      k.bare(2, 0.36, PAL.galv).occ(0.94);
      k.box(-hw, yRear + topOff - 0.28, zRear + 0.08, hw, yRear + topOff + 0.04, zRear + 0.40, { r: 0.004 });
      if (k.near) {
        // Scupper hopper box + diagonal elbow pipe linking rear gutter cleanly to vertical downspout at z = depth + 0.30
        k.box(-4.84, yRear + topOff - 0.62, zRear + 0.06, -4.40, yRear + topOff - 0.24, zRear + 0.42, { r: 0.004 });
        k.cyl([-4.62, yRear + topOff - 0.56, zRear + 0.20], [-4.62, top + 3.62, depth + 0.30], 0.072, 0.068, 6);
      }
    }

    // Under-canopy PA line-array speaker pods (LOD0) & recessed linear soffit LED wash fixtures (LOD0/LOD1)
    if (k.mid) {
      const ly = lerp(yRear, yFront, 0.80) + topOff - 0.16;
      const lz = lerp(zRear, zFront, 0.80);
      k.emissive(PAL.coolLight, 4.5, CHANNEL.NIGHT).occ(1.0);
      k.quadFacing([hw - 0.8, ly, lz - 0.10], [-hw + 0.8, ly, lz - 0.10], [-hw + 0.8, ly, lz + 0.10], [hw - 0.8, ly, lz + 0.10], [0, -1, 0]);
      if (k.near) {
        // Twin downward-angled stadium PA line-array speaker clusters suspended beneath front roof truss
        const paZ = lerp(zRear, zFront, 0.72);
        const paY = lerp(yRear, yFront, 0.72) + 0.18;
        for (const px of [-2.6, 2.6]) {
          k.bare(2, 0.38, PAL.galv).occ(0.86);
          k.bar([px, paY + 0.20, paZ], [px, paY + trussH, paZ], 0.05, 0.05, { r: 0 });
          k.steel(PAL.graphite, 0.48, 0.14).occ(0.90);
          k.box(px - 0.28, paY - 0.34, paZ - 0.24, px + 0.28, paY + 0.22, paZ + 0.22, { r: 0.008 });
          // Acoustic mesh grille front face (24 mm clear of cabinet front)
          k.steel(PAL.steelDark, 0.62, 0.18).occ(0.72);
          k.quadFacing([px - 0.24, paY - 0.30, paZ - 0.264], [px + 0.24, paY - 0.30, paZ - 0.264], [px + 0.24, paY + 0.18, paZ - 0.264], [px - 0.24, paY + 0.18, paZ - 0.264], [0, 0, -1]);
        }
      }
    }
    k.under(deckMark, yRear, 5.2, 0.28);
  }

  return k;
}

// Architectural closed structural end-cap wing closing off both ends of a grandstand block.
// Replaces flat triangular concrete wedges with exposed raked steel portal exoskeleton, vertical H-pilasters,
// diagonal bay cross-bracing, recessed 3D louver vents, side concourse service door, raked glass/stainless
// cheek balustrade, and profiled cantilevered roof end bargeboard + tension backstay strut.
// Footprint strictly preserved (solid cheek x in [-0.26..+0.26], z in [0.02..depth+0.26]); LOD2 <= 32 tris.
function buildGrandstandEnd(lod, { rows = 22, roof = true, seed = 67 } = {}) {
  const k = new PropKit(lod, seed);
  const { tread, rise, front, walk, skirtDrop } = STAND_GEO;
  const depth = walk + rows * tread;
  const top = front + rows * rise;
  const ht = 0.22; // half-thickness along X

  // Core solid raked architectural concrete cheek wall (present at all LODs; front/rear extended 2-4 cm past bay planes to prevent end-cap coplanarity)
  const poly = [
    [0.00, -skirtDrop],
    [depth + 0.28, -skirtDrop],
    [depth + 0.28, roof ? top + 3.85 : top + 1.25],
    [depth, top + 1.05],
    [walk, front + 1.05],
    [0.00, 2.50],
  ];
  const m = k.mark();
  k.concrete(PAL.concrete, 24, 0.30).occ(0.92);
  k.extrude(poly, [ht, 0, 0], [0, 0, 1], [0, 1, 0], ht * 2, { crease: 45 });
  k.ground(m, 1.4, 0.42, 0);

  // Heavy graphite sloped rake coping beam along the top edge of the cheek wall
  k.steel(PAL.graphite, 0.38, 0.12).occ(1.0);
  k.bar([0, front + 1.08, walk], [0, top + 1.08, depth], ht * 2 + 0.18, 0.22, { r: 0.005 });

  if (!k.mid) {
    // LOD2: exact <= 32 tris (0% heavier on low/phone!)
    return k;
  }

  // Ground-level dark precast concrete water-table plinth + crisp concrete drip ledge along both cheek faces (2 cm proud of cheek wall)
  k.concrete(PAL.concreteDark, 18, 0.36).occ(0.86);
  k.box(-ht - 0.06, -skirtDrop, -0.02, ht + 0.06, 1.65, depth + 0.30, { r: 0 });
  k.concrete(PAL.concreteLight, 0, 0.22).occ(0.98);
  k.box(-ht - 0.11, 1.65, -0.04, ht + 0.11, 1.82, depth + 0.34, { r: 0.004 });

  // Vertical structural steel H-pilasters projecting out both faces + horizontal transom & exposed diagonal X-bracing
  const nPil = rows > 16 ? 5 : 3;
  const pilZs = [walk + 0.15];
  for (let i = 1; i <= nPil; i++) pilZs.push(lerp(walk + 0.15, depth + 0.14, i / nPil));
  const topAtZ = (z) => lerp(front + 1.02, top + 1.02, Math.max(0, Math.min(1, (z - walk) / Math.max(1, depth - walk))));

  k.steel(PAL.graphite, 0.38, 0.14).occ(0.94);
  for (let i = 0; i < pilZs.length; i++) {
    const pz = pilZs[i];
    const py = i === pilZs.length - 1 && roof ? top + 3.88 : topAtZ(pz);
    k.box(-ht - 0.12, 1.80, pz - 0.16, ht + 0.12, py, pz + 0.16, { r: 0.004 });
    if (i > 0) {
      const zPrev = pilZs[i - 1];
      const bayTop = Math.min(topAtZ(zPrev), topAtZ(pz)) - 0.30;
      if (bayTop > 4.2) {
        const transY = 1.82 + (bayTop - 1.82) * 0.48;
        k.steel(PAL.steelMid, 0.40, 0.14).occ(0.92);
        k.box(-ht - 0.09, transY - 0.12, zPrev + 0.14, ht + 0.09, transY + 0.12, pz - 0.14, { r: 0.003 });
        if (k.near) {
          k.steel(PAL.steelDark, 0.44, 0.16).occ(0.86);
          for (const sx of [-1, 1]) {
            const ox = sx * (ht + 0.06);
            k.bar([ox, 1.92, zPrev + 0.22], [ox, transY - 0.14, pz - 0.22], 0.08, 0.08, { r: 0 });
            k.bar([ox, 1.92, pz - 0.22], [ox, transY - 0.14, zPrev + 0.22], 0.08, 0.08, { r: 0 });
          }
          if (bayTop - transY > 1.45) {
            const ly0 = transY + 0.26, ly1 = bayTop - 0.28;
            k.bare(1, 0.36, PAL.alu).occ(0.92);
            for (let sl = 0; sl < 4; sl++) {
              const sy = ly0 + (sl / 3) * (ly1 - ly0);
              k.box(-ht - 0.08, sy - 0.04, zPrev + 0.22, ht + 0.08, sy + 0.04, pz - 0.22, { r: 0 });
            }
          }
        }
      }
      k.steel(PAL.graphite, 0.38, 0.14).occ(0.94);
    }
  }

  // Raked stainless-steel + laminated glass cheek balustrade along full seating slope (LOD0 glass, LOD1 rail)
  if (k.near) {
    railingRun(k, [[0, front + 1.18, walk + 0.10], [0, top + 1.18, depth - 0.10]], 0.56, {
      glass: true,
      glassColor: PAL.clearGlass,
      glassOpacity: 0.30,
      postGap: 2.2,
      color: PAL.alu,
    });
    // Ground-level side concourse maintenance door & rain hood on both cheek faces (near rear half)
    const doorZ = depth - 2.4;
    k.steel(PAL.graphite, 0.50, 0.14).occ(0.68);
    k.box(-ht - 0.09, 0.04, doorZ - 0.62, ht + 0.09, 2.38, doorZ + 0.62, { r: 0.004 });
    k.steel(PAL.steelMid, 0.44, 0.16).occ(0.86);
    k.box(-ht - 0.11, 0.08, doorZ - 0.54, ht + 0.11, 2.28, doorZ + 0.54, { r: 0.003 });
    k.bare(2, 0.34, PAL.alu).occ(0.98);
    k.box(-ht - 0.42, 2.40, doorZ - 0.85, ht + 0.42, 2.52, doorZ + 0.85, { r: 0.004 });
    // Restrained circuit-tinted upper fascia corner return matching rear cornice band (no tall garish stripe down side wall)
    if (roof) {
      k.steel(PAL.graphite, 0.36, 0.12).occ(0.98);
      k.box(-ht - 0.14, top + 2.95, depth - 0.10, ht + 0.14, top + 3.88, depth + 0.32, { r: 0.004 });
      k.paint(TINT_PRIMARY, 0.44, 0.14).occ(0.96);
      k.box(-ht - 0.16, top + 3.10, depth - 0.08, ht + 0.16, top + 3.36, depth + 0.34, { r: 0.003 });
    }
  }

  // Roofed end-cap cantilevered tapered steel bargeboard fascia & rear mast column (closes cantilevered roof truss side!)
  if (roof) {
    const zRear = depth + 0.65;
    const zFront = -1.45;
    const yRear = top + 3.65;
    const yFront = top + (rows > 16 ? 5.15 : 4.55);
    const trussH = rows > 16 ? 1.12 : 0.90;
    const topOff = trussH + 0.16;

    // Rear mast tower post extending cleanly above roof deck to match bay roof mast pylons
    const mastTopY = yRear + topOff + (rows > 16 ? 2.65 : 1.80);
    const zDeck0 = zFront - 0.15;
    const zDeck1 = zRear + 0.15;
    const yRoofEndAt = (z) => lerp(yFront + topOff, yRear + topOff, (z - zDeck0) / (zDeck1 - zDeck0));
    k.steel(PAL.steelLight, 0.38, 0.12).occ(0.96);
    k.bar([0, top + 1.12, depth + 0.06], [0, mastTopY, depth + 0.06], 0.34, 0.34, { r: 0 });
    k.steel(PAL.graphite, 0.34, 0.12).occ(1.0);
    k.box(-0.22, mastTopY - 0.24, depth - 0.14, 0.22, mastTopY + 0.08, depth + 0.26, { r: 0 });
    // Profiled cantilevered roof bargeboard enclosing the side of the roof overhang (zFront..zRear)
    k.steel(PAL.graphite, 0.36, 0.12).occ(0.98);
    k.bar([0, yRear + topOff - 0.24, zRear + 0.16], [0, yFront + topOff - 0.24, zFront - 0.24], ht * 2 + 0.14, 0.64, { r: 0.006 });
    // Crisp top aluminum drip coping & restrained accent stripe along the sloped bargeboard
    k.bare(1, 0.30, PAL.alu).occ(1.0);
    k.bar([0, yRear + topOff + 0.14, zRear + 0.18], [0, yFront + topOff + 0.14, zFront - 0.28], ht * 2 + 0.22, 0.09, { r: 0.004 });
    // Matching external tension stay cables from end mast apex down to bargeboard roof saddles (LOD0 + LOD1)
    k.bare(2, 0.34, PAL.galv).occ(0.98);
    const zEndAnc1 = lerp(zDeck1, zDeck0, 0.44);
    k.bar([0, mastTopY - 0.12, depth - 0.04], [0, yRoofEndAt(zEndAnc1) + 0.18, zEndAnc1], 0.075, 0.075, { r: 0 });
    if (rows > 16) {
      const zEndAnc2 = lerp(zDeck1, zDeck0, 0.76);
      k.bar([0, mastTopY - 0.08, depth - 0.04], [0, yRoofEndAt(zEndAnc2) + 0.18, zEndAnc2], 0.068, 0.068, { r: 0 });
    }
    k.bar([0, mastTopY - 0.14, depth + 0.16], [0, yRear + topOff + 0.08, zDeck1 - 0.12], 0.065, 0.065, { r: 0 });
    if (k.near) {
      k.paint(TINT_PRIMARY, 0.44, 0.14).occ(0.96);
      k.bar([0, yRear + topOff - 0.22, zRear + 0.10], [0, yFront + topOff - 0.22, zFront - 0.24], ht * 2 + 0.18, 0.15, { r: 0 });
      // Under-truss diagonal roof tension backstay strut matching bay roof truss
      const stayMidZ = lerp(zRear, zFront, 0.52);
      const stayMidY = lerp(yRear, yFront, 0.52) + trussH;
      k.steel(PAL.steelDark, 0.40, 0.12).occ(0.96);
      k.bar([0, top + 4.92, depth + 0.06], [0, stayMidY, stayMidZ], 0.11, 0.11, { r: 0 });
    }
  }
  return k;
}

// ---- Sculpted 3D stadium spectator crowd blocks (4 rows x 10 m bay, ~38-42 sculpted people per instance)
// Every LOD0 spectator is full 3D anatomical geometry: twin seated/standing legs, contoured tapered torso
// with shoulders & collar, articulated two-segment arms (long-sleeve & short-sleeve with skin forearms),
// neck, sculpted ovoid head with independent gaze yaw/pitch, 5 varied hairstyles/headwear (baseball caps
// with curved peak, short hair, draped long hair, knit beanies, bucket hats), sunglasses, scarves, phones,
// and small team hand-flags. All parts share SKIN_CLOTH + pSeed so GPU cheering sway moves each person
// coherently as one body. LOD2 stays strictly 32 tris so low/phone tiers add zero cost.

const SKIN_TONES = [
  [0.83, 0.67, 0.56],
  [0.77, 0.59, 0.47],
  [0.70, 0.51, 0.39],
  [0.57, 0.40, 0.29],
  [0.43, 0.29, 0.21],
  [0.32, 0.21, 0.16],
];

const HAIR_TONES = [
  [0.09, 0.08, 0.08], // jet black
  [0.20, 0.14, 0.10], // dark espresso brown
  [0.34, 0.23, 0.15], // chestnut brown
  [0.54, 0.42, 0.27], // warm dark blonde
  [0.45, 0.22, 0.13], // auburn
  [0.56, 0.56, 0.58], // silver grey
];

// Grounded everyday race-day attire (~75% neutrals: denim, off-white, greys, khaki, charcoal, black, navy, olive)
const NEUTRAL_SHIRTS = [
  [0.10, 0.11, 0.13], // matte black zip jacket
  [0.15, 0.17, 0.20], // soft obsidian hoodie
  [0.14, 0.19, 0.29], // deep navy jacket
  [0.21, 0.30, 0.44], // dark indigo denim overshirt
  [0.31, 0.44, 0.60], // mid-wash denim shirt
  [0.45, 0.56, 0.68], // light washed denim
  [0.23, 0.26, 0.30], // dark charcoal fleece
  [0.38, 0.41, 0.45], // mid slate grey pullover
  [0.57, 0.59, 0.62], // light marl grey tee
  [0.74, 0.73, 0.70], // crisp off-white polo
  [0.66, 0.64, 0.59], // oatmeal crewneck
  [0.54, 0.49, 0.40], // warm khaki windbreaker
  [0.64, 0.59, 0.49], // sand stone overshirt
  [0.25, 0.29, 0.22], // olive field jacket
  [0.31, 0.36, 0.32], // muted sage sweatshirt
  [0.29, 0.23, 0.20], // warm espresso cotton jacket
];

// Restraint-tuned neutral headwear (caps/beanies/bucket hats: black, navy, grey, white, denim, khaki)
const NEUTRAL_CAPS = [
  [0.11, 0.12, 0.14], // matte black cap
  [0.14, 0.19, 0.29], // deep navy cap
  [0.28, 0.31, 0.36], // charcoal cap
  [0.56, 0.58, 0.60], // stone grey cap
  [0.72, 0.71, 0.68], // off-white cap
  [0.25, 0.36, 0.50], // denim cap
  [0.52, 0.47, 0.38], // khaki cap
];

// Motorsport supporter jerseys & team jackets (~25% total across the full grid, keeping home-hero accents restrained)
const TEAM_SHIRTS = [
  [0.13, 0.24, 0.48], // royal racing navy/cobalt
  [0.12, 0.34, 0.28], // British racing green
  [0.15, 0.42, 0.43], // teal team polo
  [0.20, 0.32, 0.56], // paddock blue jacket
  [0.52, 0.13, 0.14], // muted racing crimson
  [0.60, 0.48, 0.16], // warm racing ochre
  TINT_PRIMARY,       // circuit primary supporter colour (~3% base + modest cluster share)
  TINT_SECONDARY,     // circuit secondary supporter colour
];

// Distance-averaged crowd row tones for 32-tri LOD2 strips (averages 6 mixed spectators: ~75% neutrals + ~25% team gear)
const LOD2_CROWD_TONES = [
  [0.24, 0.27, 0.32], // dark slate-denim mix
  [0.36, 0.37, 0.39], // heather grey spectator mix
  [0.29, 0.33, 0.39], // muted denim-navy mix
  [0.44, 0.41, 0.36], // warm khaki-stone mix
  [0.34, 0.26, 0.26], // subtle team-accented charcoal-burgundy mix
  [0.21, 0.24, 0.28], // deep charcoal jacket mix
  [0.48, 0.48, 0.47], // sunlit light-tee/grey mix
  [0.26, 0.32, 0.31], // muted olive-teal crowd mix
];

const PANTS_COLS = [
  [0.13, 0.17, 0.25], // dark indigo jeans
  [0.11, 0.11, 0.13], // black trousers
  [0.27, 0.25, 0.21], // khaki chinos
  [0.21, 0.28, 0.38], // medium-wash denim
  [0.19, 0.20, 0.22], // charcoal joggers
];

const SHOE_COLS = [
  [0.12, 0.12, 0.13],
  [0.58, 0.58, 0.56],
  [0.22, 0.17, 0.14],
];

// Emit a smooth closed elliptical loft along rings: [[cx, cy, cz, rx, rz, occ], ...],
// transformed into spectator local frame via xform(lx, ly, lz) and xformN(nx, ny, nz).
function emitBodyLoft(k, rings, segs, xform, xformN, capBot = false, capTop = true) {
  const nR = rings.length;
  const vRows = new Array(nR);
  for (let r = 0; r < nR; r++) {
    const [cx, cy, cz, rx, rz, occ] = rings[r];
    // Approximate axial normal slope from neighbouring rings for soft rounded lighting
    const rPrev = rings[Math.max(0, r - 1)];
    const rNext = rings[Math.min(nR - 1, r + 1)];
    const dy = (rNext[1] - rPrev[1]) || 0.1;
    const drAvg = 0.5 * ((rNext[3] - rPrev[3]) + (rNext[4] - rPrev[4]));
    const nySlope = -drAvg / Math.max(Math.abs(dy), 0.04);
    const row = new Array(segs);
    for (let s = 0; s < segs; s++) {
      const a = (s / segs) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      const p = xform(cx + ca * rx, cy, cz + sa * rz);
      // Radial outward normal on ellipse + axial slope
      const nx = ca / Math.max(rx, 0.01);
      const nz = sa / Math.max(rz, 0.01);
      const len = Math.hypot(nx, nySlope * 0.45, nz) || 1;
      const n = xformN(nx / len, (nySlope * 0.45) / len, nz / len);
      row[s] = k._v(p, n, s / segs, r / Math.max(1, nR - 1), occ);
    }
    vRows[r] = row;
  }
  for (let r = 0; r < nR - 1; r++) {
    const a = vRows[r], b = vRows[r + 1];
    for (let s = 0; s < segs; s++) {
      const s1 = (s + 1) % segs;
      k.b.quad(a[s], b[s], b[s1], a[s1], k._fam);
    }
  }
  if (capTop) {
    const top = rings[nR - 1];
    const pC = xform(top[0], top[1] + 0.012, top[2]);
    const nC = xformN(0, 1, 0);
    const ic = k._v(pC, nC, 0.5, 1, top[5]);
    const row = vRows[nR - 1];
    for (let s = 0; s < segs; s++) {
      k.b.tri(row[(s + 1) % segs], row[s], ic, k._fam);
    }
  }
  if (capBot) {
    const bot = rings[0];
    const pC = xform(bot[0], bot[1] - 0.008, bot[2]);
    const nC = xformN(0, -1, 0);
    const ic = k._v(pC, nC, 0.5, 0, bot[5] * 0.85);
    const row = vRows[0];
    for (let s = 0; s < segs; s++) {
      k.b.tri(row[s], row[(s + 1) % segs], ic, k._fam);
    }
  }
}

// Emit a smooth rounded cranial cap (upper/rear hair shell, baseball cap crown, or knit beanie)
// around local head center (0, 0, 0) with custom yaw/pitch transform hXf / hXfN.
function emitHeadShell(k, rx, ry, rz, segs, phiStart, phiEnd, hXf, hXfN, occTop = 0.98, occEdge = 0.88, rearDip = 0) {
  const rings = 3;
  const vRows = [];
  for (let j = 0; j <= rings; j++) {
    const t = j / rings;
    const occ = lerp(occTop, occEdge, t);
    const row = [];
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      // Optional nape extension on back (+Z -> sa > 0) so hair frames face cleanly while covering back of head
      const phiMax = phiEnd + Math.max(0, sa) * rearDip;
      const phi = phiStart + (phiMax - phiStart) * t;
      const sp = Math.sin(phi), cp = Math.cos(phi);
      const lx = sp * ca * rx;
      const ly = cp * ry;
      const lz = sp * sa * rz;
      const p = hXf(lx, ly, lz);
      const n = hXfN(sp * ca, cp, sp * sa);
      row.push(k._v(p, n, i / segs, t, occ));
    }
    vRows.push(row);
  }
  const apex = k._v(hXf(0, ry * Math.cos(phiStart) + 0.006, 0), hXfN(0, 1, 0), 0.5, 0, occTop);
  for (let i = 0; i < segs; i++) {
    const i1 = (i + 1) % segs;
    k.b.tri(apex, vRows[0][i1], vRows[0][i], k._fam);
  }
  for (let j = 0; j < rings; j++) {
    const r0 = vRows[j], r1 = vRows[j + 1];
    for (let i = 0; i < segs; i++) {
      const i1 = (i + 1) % segs;
      k.b.quad(r0[i], r0[i1], r1[i1], r1[i], k._fam);
    }
  }
}

// Emit a clean tapered limb segment from point A to B with smooth-ish cross-section.
function emitLimbTube(k, pts, rads, segs, occBase = 0.90, capA = false, capB = true) {
  k.occ(occBase);
  k.tube(pts, rads, segs, { capA, capB });
}

// The circuit-wide crowd uses one continuous outline from collar to crown.
// Split the brow vertices for the hair material, not the geometry, so a tilted
// cap can never uncover a gap or tint the face beneath it.
function emitCrowdHead(k, xf, normal, scale, style, skin, hair, hat, seed, glasses) {
  const hatOn = style === 'cap' || style === 'beanie' || style === 'bucket';
  const ring = (y, rx, rz, slope, dip = 0, shift = 0) => {
    const verts = [], l = Math.hypot(1, slope);
    for (let i = 0; i <= 6; i++) {
      const angle = (i - 3) * Math.PI / 3;
      const x = Math.sin(angle), z = -Math.cos(angle);
      const h = y - dip * Math.max(0, z);
      verts.push(k._v(xf(x * rx, h, z * rz + shift), normal(x / l, slope / l, z / l), angle, h, 0.83 + h));
    }
    return verts;
  };
  const strip = (a, b) => {
    for (let i = 0; i < 6; i++) k.b.quad(a[i], b[i], b[i + 1], a[i + 1]);
  };
  const brow = () => ring(0.038, 0.103, 0.101, 0.08, hatOn ? 0.026 : 0.078);
  k.skin(skin); k._mat[2] = glasses ? 2 : 1; k._mat[3] = seed;
  const neck = ring(-0.193 * scale, 0.058, 0.052, -0.2, 0, 0.01);
  const jaw = ring(-0.069, 0.084, 0.082, -0.35, 0, -0.011);
  strip(neck, jaw); strip(jaw, brow());
  if (hatOn) k.cloth(hat, 0);
  else k.hair(hair);
  k._mat[3] = seed;
  const crown = ring(style === 'beanie' ? 0.105 : 0.085, 0.081, 0.080, 0.72);
  strip(brow(), crown);
  const apex = k._v(xf(0, style === 'beanie' ? 0.139 : 0.11, 0), normal(0, 1, 0), 0, 0, 0.94);
  for (let i = 0; i < 6; i++) k.b.tri(crown[i + 1], crown[i], apex);
  if (style === 'cap' || style === 'bucket') {
    const a = xf(-0.085, 0.038, -0.04), b = xf(0.085, 0.038, -0.04);
    const c = xf(0.069, 0.013, -0.176), d = xf(-0.069, 0.013, -0.176);
    k.occ(0.86).quadFacing(a, b, c, d, normal(0, 1, 0));
    k.occ(0.58).quadFacing(d, c, b, a, normal(0, -1, 0));
  }
}

// Emit one sculpted 3D spectator centered at (x, ySeat, zSeat), facing -Z (toward track).
function emitSpectator(k, x, ySeat, zSeat, personSeed, lod, rowIdx = 0, clusterShirt = null) {
  const h1 = hash01(personSeed, 11);
  const h2 = hash01(personSeed, 23);
  const h3 = hash01(personSeed, 37);
  const h4 = hash01(personSeed, 53);
  const h5 = hash01(personSeed, 71);
  const h6 = hash01(personSeed, 83);
  const h7 = hash01(personSeed, 101);
  const h8 = hash01(personSeed, 139);

  // Five seated poses and two standing poses.
  const standing = h1 > 0.87;
  const pose = standing
    ? (h2 > 0.32 ? 'stand_cheer' : 'stand_watch')
    : h1 > 0.77 ? 'seat_cheer'
    : h1 > 0.65 ? 'seat_clap'
    : h1 > 0.54 ? 'seat_film'
    : h1 > 0.36 ? 'seat_lean'
    : 'seat_relax';

  const scaleH = 0.91 + h3 * 0.17;
  const scaleW = 0.88 + h6 * 0.24;
  const bodyYaw = (h2 - 0.5) * 0.44; // +-12.5 deg natural body angle
  const leanFwd = pose === 'seat_lean' ? 0.20 : pose === 'seat_film' ? 0.10 : (h7 - 0.5) * 0.10;
  const headYaw = bodyYaw + (h8 - 0.5) * 0.48; // looking toward apex or neighbouring fan
  const headPitch = pose === 'seat_cheer' || pose === 'stand_cheer' ? -0.10 : (h5 - 0.45) * 0.18;

  // Natural attire selection (~75% everyday neutrals, ~25% team supporter colours across the full grid)
  // Inside a 2-seat supporter pocket: 30% wear cluster team colour; outside: 16% wear a team jersey -> ~24.5% total.
  let shirtCol;
  let isTeamJersey = false;
  if (clusterShirt) {
    if (h4 < 0.30) {
      shirtCol = clusterShirt;
      isTeamJersey = true;
    } else {
      shirtCol = NEUTRAL_SHIRTS[Math.floor(hash01(personSeed, 41) * NEUTRAL_SHIRTS.length) % NEUTRAL_SHIRTS.length];
    }
  } else if (h4 < 0.16) {
    shirtCol = TEAM_SHIRTS[Math.floor(hash01(personSeed, 47) * TEAM_SHIRTS.length) % TEAM_SHIRTS.length];
    isTeamJersey = true;
  } else {
    shirtCol = NEUTRAL_SHIRTS[Math.floor(hash01(personSeed, 41) * NEUTRAL_SHIRTS.length) % NEUTRAL_SHIRTS.length];
  }
  const pantsCol = PANTS_COLS[Math.floor(h5 * PANTS_COLS.length) % PANTS_COLS.length];
  const shoeCol = SHOE_COLS[Math.floor(h7 * SHOE_COLS.length) % SHOE_COLS.length];
  const skinCol = SKIN_TONES[Math.floor(hash01(personSeed, 89) * SKIN_TONES.length) % SKIN_TONES.length];
  const hairCol = HAIR_TONES[Math.floor(hash01(personSeed, 97) * HAIR_TONES.length) % HAIR_TONES.length];

  // Keep cloth patterns restrained: plain/denim weave on all neutral outerwear (never tints with instB),
  // subtle hoops/yokes on only a subset of team supporter jerseys
  const clothPat = isTeamJersey
    ? (h6 < 0.62 ? 0 : h6 < 0.78 ? 1 : h6 < 0.90 ? 3 : 2)
    : (h6 < 0.66 ? 0 : 4);
  const shortSleeves = h7 > 0.54;
  const pSeed = personSeed & 255;

  // Headwear variety: 38% baseball cap, 24% short hair, 16% draped long hair, 12% knit beanie, 10% bucket hat
  const hwRoll = hash01(personSeed, 113);
  const headStyle = hwRoll < 0.38 ? 'cap'
    : hwRoll < 0.62 ? 'short'
    : hwRoll < 0.78 ? 'long'
    : hwRoll < 0.90 ? 'beanie'
    : 'bucket';
  const capRoll = hash01(personSeed, 131);
  const capCol = capRoll < 0.10
    ? TINT_PRIMARY
    : capRoll < 0.24 ? shirtCol : NEUTRAL_CAPS[Math.floor(h3 * NEUTRAL_CAPS.length) % NEUTRAL_CAPS.length];

  const hipY = ySeat + (standing ? 0.72 : 0.33) * scaleH;
  const torsoH = 0.47 * scaleH;
  const tz = zSeat + (standing ? -0.06 : 0.03) + (h6 - 0.5) * 0.05;

  const cyaw = Math.cos(bodyYaw), syaw = Math.sin(bodyYaw);
  const cpit = Math.cos(leanFwd), spit = Math.sin(leanFwd);
  // Local torso transform anchored at pelvis (x, hipY, tz)
  const bXf = (lx, ly, lz) => {
    const py = ly * cpit + lz * spit;
    const pz = -ly * spit + lz * cpit;
    return [x + lx * cyaw + pz * syaw, hipY + py, tz - lx * syaw + pz * cyaw];
  };
  const bXfNFixed = (nx, ny, nz) => {
    const py = ny * cpit + nz * spit;
    const pz = -ny * spit + nz * cpit;
    return [nx * cyaw + pz * syaw, py, -nx * syaw + pz * cyaw];
  };

  // Both 3D tiers share the same pose and seating anchors. Compact figures
  // keep the full-lap pool affordable without swapping to a different person.
  const compact = lod === 1;

  // 1. Twin sculpted seated or standing legs (denim/chinos/trousers) + shoes when standing
  k.cloth(pantsCol, 4); k._mat[3] = pSeed;
  const hipSep = 0.092 * scaleW;
  for (const sx of [-1, 1]) {
    const splay = sx * (0.02 + h5 * 0.025);
    if (standing) {
      const pHip = [x + sx * hipSep * cyaw, hipY + 0.02, tz - sx * hipSep * syaw];
      const pKnee = [x + (sx * hipSep + splay) * cyaw - 0.03 * syaw, ySeat + 0.37 * scaleH, tz - (sx * hipSep + splay) * syaw - 0.03 * cyaw];
      const pAnkle = [x + (sx * hipSep + splay * 1.2) * cyaw, ySeat + 0.07, tz - (sx * hipSep + splay * 1.2) * syaw];
      if (compact) {
        pAnkle[1] = ySeat;
        emitLimbTube(k, [pHip, pAnkle], [0.096 * scaleW, 0.058], 3, 0.60, false, false);
        continue;
      }
      emitLimbTube(k, [pHip, pKnee, pAnkle], [0.078 * scaleW, 0.062, 0.048], 4, 0.64);
      // Sneaker / shoe planted on concrete step
      k.cloth(shoeCol, 0); k._mat[3] = pSeed;
      const pToe = [pAnkle[0] - 0.15 * syaw, ySeat + 0.035, pAnkle[2] - 0.15 * cyaw];
      emitLimbTube(k, [[pAnkle[0], ySeat + 0.04, pAnkle[2]], pToe], [0.048, 0.042], 4, 0.54);
      k.cloth(pantsCol, 4); k._mat[3] = pSeed;
    } else {
      // Seated twin thighs + knees + lower shins dropping cleanly to concrete step tread
      const pHip = [x + sx * hipSep * cyaw, hipY + 0.01, tz - sx * hipSep * syaw];
      const kneeZ = -0.30 * scaleH;
      const pKnee = [
        x + (sx * (hipSep + 0.015) + splay) * cyaw + kneeZ * syaw,
        ySeat + 0.31 * scaleH,
        tz - (sx * (hipSep + 0.015) + splay) * syaw + kneeZ * cyaw,
      ];
      const pShin = [
        pKnee[0] - 0.02 * syaw,
        ySeat + (compact ? 0 : 0.04),
        pKnee[2] - 0.02 * cyaw,
      ];
      emitLimbTube(k, [pHip, pKnee, pShin], [0.076 * scaleW, 0.064, 0.048], compact ? 3 : 4, rowIdx === 0 ? 0.66 : 0.54, false, !compact);
    }
  }

  // 2. Sculpted organic torso (smooth 6-sided contoured hips -> waist -> chest -> rounded shoulders -> collar)
  k.cloth(shirtCol, clothPat); k._mat[3] = pSeed;
  emitBodyLoft(k, compact ? [
    [0, -0.042, 0, 0.173 * scaleW, 0.115, 0.54],
    [0, torsoH * 0.84, -0.006, 0.214 * scaleW, 0.128, 0.83],
    [0, torsoH * 1.035, 0, 0.075, 0.062, 0.81],
  ] : [
    [0, -0.02, 0.00, 0.168 * scaleW, 0.104, 0.54],
    [0, torsoH * 0.28, -0.005, 0.154 * scaleW, 0.098, 0.68],
    [0, torsoH * 0.64, -0.012, 0.194 * scaleW, 0.118, 0.82],
    [0, torsoH * 0.90, -0.004, 0.212 * scaleW, 0.102, 0.88],
    [0, torsoH * 1.03,  0.004, 0.088, 0.074, 0.82],
  ], 6, bXf, bXfNFixed, false, true);

  // Optional draped motorsport scarf around collar (~10% of fans)
  if (!compact && h8 > 0.90) {
    const scarfCol = isTeamJersey ? shirtCol : NEUTRAL_CAPS[Math.floor(h3 * NEUTRAL_CAPS.length) % NEUTRAL_CAPS.length];
    k.cloth(scarfCol, isTeamJersey ? 1 : 0); k._mat[3] = pSeed;
    const scL = bXf(-0.085, torsoH * 0.95, -0.075);
    const scM = bXf(0, torsoH * 0.98, -0.095);
    const scR = bXf(0.085, torsoH * 0.95, -0.075);
    const scTail = bXf(0.075, torsoH * 0.44, -0.125);
    emitLimbTube(k, [scL, scM, scR, scTail], [0.036, 0.040, 0.038, 0.032], 4, 0.84);
  }

  // 3. Articulated 3D arms (BOTH arms on EVERY spectator, with pose-driven shoulder -> elbow -> wrist + bare skin forearms on short-sleeve shirts)
  for (const sx of [-1, 1]) {
    const pSh = bXf(sx * (compact ? 0.165 : 0.205) * scaleW, torsoH * 0.86, 0.0);
    let pElb, pWri;
    if (pose === 'seat_cheer' || pose === 'stand_cheer') {
      const raiseBoth = h5 > 0.36;
      if (raiseBoth || sx > 0) {
        pElb = bXf(sx * (0.28 + h6 * 0.04) * scaleW, torsoH * 1.06, -0.07);
        pWri = bXf(sx * (0.25 + h7 * 0.08) * scaleW, torsoH + 0.36 * scaleH, -0.12);
      } else {
        pElb = bXf(sx * 0.24 * scaleW, torsoH * 0.48, -0.03);
        pWri = bXf(sx * 0.16 * scaleW, torsoH * 0.24, -0.16);
      }
    } else if (pose === 'seat_clap') {
      pElb = bXf(sx * 0.23 * scaleW, torsoH * 0.46, -0.10);
      pWri = bXf(sx * 0.055, torsoH * 0.62, -0.26);
    } else if (pose === 'seat_film') {
      pElb = bXf(sx * 0.21 * scaleW, torsoH * 0.56, -0.14);
      pWri = bXf(sx * 0.075, torsoH * 0.94, -0.32);
    } else if (pose === 'seat_lean') {
      pElb = bXf(sx * 0.22 * scaleW, torsoH * 0.34, -0.16);
      pWri = bXf(sx * 0.10 * scaleW, torsoH * 0.14, -0.32);
    } else if (pose === 'stand_watch') {
      pElb = bXf(sx * 0.25 * scaleW, torsoH * 0.48, 0.01);
      pWri = bXf(sx * 0.17 * scaleW, torsoH * 0.14, -0.06);
    } else {
      // seat_relax: upper arm resting naturally at side, forearm resting forward across lap/thigh
      pElb = bXf(sx * 0.225 * scaleW, torsoH * 0.40, -0.02);
      pWri = bXf(sx * 0.135 * scaleW, torsoH * 0.12, -0.25);
    }

    if (compact) {
      if (shortSleeves) k.skin(skinCol);
      else k.cloth(shirtCol, 0);
      k._mat[3] = pSeed;
      emitLimbTube(k, [pSh, pElb, pWri], [0.07 * scaleW, 0.058, 0.04], 3, 0.81, false, false);
      // Each three-sided tube ends with a four-vertex ring including its seam.
      const tip = k.b.count - 4;
      k.b.tri(tip, tip + 1, tip + 2);
      continue;
    }
    const pMidSleeve = [
      lerp(pSh[0], pElb[0], 0.72),
      lerp(pSh[1], pElb[1], 0.72),
      lerp(pSh[2], pElb[2], 0.72),
    ];
    if (shortSleeves) {
      // Short shirt sleeve over upper arm + bare skin forearm & hand
      k.cloth(shirtCol, 0); k._mat[3] = pSeed;
      emitLimbTube(k, [pSh, pMidSleeve], [0.064 * scaleW, 0.056 * scaleW], 4, 0.80);
      k.skin(skinCol); k._mat[3] = pSeed;
      emitLimbTube(k, [pMidSleeve, pElb, pWri], [0.048, 0.044, 0.036], 4, 0.84);
    } else {
      // Full sleeve to wrist + subtle skin hand nub
      k.cloth(shirtCol, 0); k._mat[3] = pSeed;
      emitLimbTube(k, [pSh, pElb, pWri], [0.064 * scaleW, 0.052, 0.042], 4, 0.80);
      k.skin(skinCol); k._mat[3] = pSeed;
      const pHand = [
        pWri[0] + (pWri[0] - pElb[0]) * 0.22,
        pWri[1] + (pWri[1] - pElb[1]) * 0.22,
        pWri[2] + (pWri[2] - pElb[2]) * 0.22,
      ];
      emitLimbTube(k, [pWri, pHand], [0.036, 0.028], 4, 0.84);
    }

    // Small curved fluttering hand-flag held by ~22% of cheering right hands (2-segment S-wave cloth pennant)
    if (sx > 0 && (pose === 'seat_cheer' || pose === 'stand_cheer') && h8 < 0.22) {
      const fPoleBot = [pWri[0], pWri[1] - 0.06, pWri[2]];
      const fPoleTop = [pWri[0] + 0.06, pWri[1] + 0.44, pWri[2] - 0.05];
      k.cloth(PAL.alu, 0); k._mat[3] = pSeed;
      emitLimbTube(k, [fPoleBot, fPoleTop], [0.011, 0.009], 3, 0.86);
      const flagCol = isTeamJersey ? shirtCol : TEAM_SHIRTS[Math.floor(h3 * TEAM_SHIRTS.length) % TEAM_SHIRTS.length];
      const wave = (h5 - 0.5) * 0.06;
      k.cloth(flagCol, 0); k._mat[3] = pSeed; k.occ(0.88);
      const t0 = fPoleTop;
      const b0 = [fPoleTop[0], fPoleTop[1] - 0.24, fPoleTop[2]];
      const t1 = [fPoleTop[0] + 0.20, fPoleTop[1] + 0.02, fPoleTop[2] + 0.06 + wave];
      const b1 = [fPoleTop[0] + 0.19, fPoleTop[1] - 0.21, fPoleTop[2] + 0.09 + wave];
      const t2 = [fPoleTop[0] + 0.39, fPoleTop[1] - 0.02, fPoleTop[2] + 0.02 - wave * 0.7];
      const b2 = [fPoleTop[0] + 0.38, fPoleTop[1] - 0.23, fPoleTop[2] + 0.04 - wave * 0.7];
      k.quadFacing(b0, b1, t1, t0, [0, 0, -1]);
      k.quadFacing(b1, b2, t2, t1, [0, 0, -1]);
      k.occ(0.76);
      k.quadFacing(b1, b0, t0, t1, [0, 0, 1]);
      k.quadFacing(b2, b1, t1, t2, [0, 0, 1]);
    }
  }

  // Smartphone held up by filming spectators
  if (pose === 'seat_film') {
    const pL = bXf(-0.07, torsoH * 0.95, -0.34);
    const pR = bXf( 0.07, torsoH * 0.95, -0.34);
    const pL2 = bXf(-0.07, torsoH * 1.04, -0.35);
    const pR2 = bXf( 0.07, torsoH * 1.04, -0.35);
    k.cloth([0.10, 0.11, 0.13], 0); k._mat[3] = pSeed; k.occ(0.86);
    k.quadFacing(pL, pR, pR2, pL2, [0, 0, -1]);
    k.cloth([0.48, 0.56, 0.66], 0); k._mat[3] = pSeed; k.occ(0.90);
    k.quadFacing(pR, pL, pL2, pR2, [0, 0, 1]);
  }

  // 4. Neck + sculpted 8-sided ovoid head with independent gaze yaw & pitch
  const neckBot = bXf(0, torsoH * 0.98, 0.0);
  const headCtr = bXf(0, torsoH + 0.165 * scaleH, -0.012);
  k.skin(skinCol); k._mat[3] = pSeed;
  if (!compact) emitLimbTube(k, [neckBot, [headCtr[0], headCtr[1] - 0.06, headCtr[2]]], [0.054, 0.048], 5, 0.72);

  const chy = Math.cos(headYaw), shy = Math.sin(headYaw);
  const chp = Math.cos(headPitch), shp = Math.sin(headPitch);
  const hXf = (lx, ly, lz) => {
    const py = ly * chp + lz * shp;
    const pz = -ly * shp + lz * chp;
    return [headCtr[0] + lx * chy + pz * shy, headCtr[1] + py, headCtr[2] - lx * shy + pz * chy];
  };
  const hXfN = (nx, ny, nz) => {
    const py = ny * chp + nz * shp;
    const pz = -ny * shp + nz * chp;
    return [nx * chy + pz * shy, py, -nx * shy + pz * chy];
  };
  if (compact) {
    emitCrowdHead(k, hXf, hXfN, scaleH, headStyle, skinCol, hairCol, capCol, pSeed, h3 > 0.76);
    return;
  }
  // Headwear transform seated 1.5 cm lower so cap crowns, beanies, and hairlines hug the brow cleanly
  const hCapXf = (lx, ly, lz) => hXf(lx, ly - 0.015, lz);

  // Sculpted 8-sided ovoid skull (chin -> cheekbones -> brow -> crown)
  k.skin(skinCol); k._mat[3] = pSeed;
  emitBodyLoft(k, [
    [0, -0.102, -0.008, 0.058, 0.066, 0.70],
    [0, -0.045, -0.004, 0.080, 0.088, 0.84],
    [0,  0.025,  0.000, 0.086, 0.095, 0.90],
    [0,  0.085,  0.002, 0.068, 0.076, 0.88],
  ], 8, hXf, hXfN, true, true);

  // Subtle dark wraparound sunglasses on ~24% of spectators
  if (h3 > 0.76) {
    k.cloth([0.07, 0.08, 0.10], 0); k._mat[3] = pSeed; k.occ(0.84);
    const gL = hXf(-0.072, 0.005, -0.084);
    const gM = hXf( 0.000, 0.006, -0.098);
    const gR = hXf( 0.072, 0.005, -0.084);
    const gL2 = hXf(-0.072, 0.036, -0.085);
    const gM2 = hXf( 0.000, 0.038, -0.099);
    const gR2 = hXf( 0.072, 0.036, -0.085);
    k.quadFacing(gL, gM, gM2, gL2, hXfN(-0.35, 0, -0.93));
    k.quadFacing(gM, gR, gR2, gM2, hXfN( 0.35, 0, -0.93));
  }

  // 5. Hair / Headwear (5 distinct sculpted 8-sided styles snugly seated over brow & nape)
  if (headStyle === 'cap') {
    // Motorsport baseball cap: domed 8-sided crown + curved 2-panel projecting visor peak
    k.cloth(capCol, 0); k._mat[3] = pSeed;
    emitHeadShell(k, 0.093, 0.116, 0.103, 8, 0.14, 1.38, hCapXf, hXfN, 0.90, 0.80);
    // Curved duckbill peak projecting forward (-Z in head space)
    k.occ(0.88);
    const vL0 = hCapXf(-0.080, 0.032, -0.078), vM0 = hCapXf(0, 0.042, -0.096), vR0 = hCapXf(0.080, 0.032, -0.078);
    const vL1 = hCapXf(-0.068, 0.020, -0.172), vM1 = hCapXf(0, 0.028, -0.190), vR1 = hCapXf(0.068, 0.020, -0.172);
    const nUp = hXfN(0, 0.96, -0.26);
    const nDn = hXfN(0, -0.96, 0.26);
    k.quadFacing(vL1, vM1, vM0, vL0, nUp);
    k.quadFacing(vM1, vR1, vR0, vM0, nUp);
    k.occ(0.60);
    k.quadFacing(vM1, vL1, vL0, vM0, nDn);
    k.quadFacing(vR1, vM1, vM0, vR0, nDn);
  } else if (headStyle === 'beanie') {
    // Snug knit beanie dome + folded cuff band
    k.cloth(capCol, 4); k._mat[3] = pSeed;
    emitHeadShell(k, 0.095, 0.124, 0.104, 8, 0.14, 1.40, hCapXf, hXfN, 0.88, 0.78);
    emitBodyLoft(k, [
      [0, 0.016, 0.002, 0.099, 0.107, 0.76],
      [0, 0.054, 0.002, 0.098, 0.106, 0.84],
    ], 8, hCapXf, hXfN, false, false);
  } else if (headStyle === 'bucket') {
    // Wide-brim motorsport bucket hat
    k.cloth(capCol, 0); k._mat[3] = pSeed;
    emitHeadShell(k, 0.093, 0.116, 0.101, 8, 0.18, 1.32, hCapXf, hXfN, 0.88, 0.82);
    emitBodyLoft(k, [
      [0, 0.012, 0, 0.156, 0.162, 0.74],
      [0, 0.042, 0, 0.095, 0.103, 0.86],
    ], 8, hCapXf, hXfN, false, false);
  } else {
    // Sculpted 8-sided hair shell (short or draped long hair) hugging brow with nape coverage down back of head
    k.hair(hairCol); k._mat[3] = pSeed;
    emitHeadShell(k, 0.094, 0.114, 0.103, 8, 0.16, 1.30, hCapXf, hXfN, 0.86, 0.72, 0.48);
    if (headStyle === 'long') {
      // Draped hair cascading down back/sides of neck over upper shoulders
      const hBackTop = hCapXf(0, 0.01, 0.068);
      const hBackBot = hCapXf(0, -0.175, 0.072);
      emitLimbTube(k, [hBackTop, hBackBot], [0.088, 0.074], 5, 0.72);
    }
  }
}

// Build a 4-row x 10 m tiered 3D spectator block aligned 1:1 with STAND_GEO tread/rise & 12-seat pitch.
// LOD0 and LOD1 share seated poses. LOD2 keeps the exact 32-triangle budget.
function buildCrowdBlock(lod, { seed = 131, occupancy = 0.85 } = {}) {
  const k = new PropKit(lod, seed);
  const { bayW, tread, rise, aisleHalf } = STAND_GEO;
  const hw = bayW * 0.5;

  if (lod >= 2) {
    // LOD2 (> 125 m out to 1,650+ m & all low/phone tiers): exact 32 tris!
    // Matches the ~75% neutral / ~25% team palette and seated-bowl AO so distant stands never read as a red carpet or self-lit block
    for (let r = 0; r < 4; r++) {
      const ySeat = r * rise;
      const zSeat = r * tread + 0.36;
      for (const [xStart, xEnd] of [[-hw + 0.25, -aisleHalf - 0.20], [aisleHalf + 0.20, hw - 0.25]]) {
        const pSeed = (seed * 31 + r * 97 + (xStart > 0 ? 509 : 13)) & 255;
        const h = hash01(pSeed, 1);
        const col = LOD2_CROWD_TONES[(pSeed + r * 3) % LOD2_CROWD_TONES.length];
        const yBot = ySeat + 0.28;
        const yTop = ySeat + 1.04 + (h - 0.5) * 0.14;
        const zF = zSeat - 0.13;
        const zB = zSeat + 0.12;
        // Six seat intervals, continuing across the top of the strip.
        k.cloth(col, 5); k._mat[3] = pSeed; k.occ(0.66);
        k.quadFacing([xStart, yBot, zF], [xEnd, yBot, zF], [xEnd, yTop, zF], [xStart, yTop, zF], [0, 0.12, -1], [0, 0, 6, 0, 6, 1, 0, 1]);
        k.occ(0.78);
        k.quadFacing([xStart, yTop, zF], [xEnd, yTop, zF], [xEnd, yTop, zB], [xStart, yTop, zB], [0, 1, 0], [0, 1, 6, 1, 6, 1.3, 0, 1.3]);
      }
    }
    return k;
  }

  for (let r = 0; r < 4; r++) {
    const ySeat = r * rise;
    const zSeat = r * tread + 0.38;
    // Small friend-cluster team colour per wing/row pocket so 2-3 adjacent seats occasionally share supporter gear
    const clusterL = TEAM_SHIRTS[Math.floor(hash01(seed + r * 17, 3) * TEAM_SHIRTS.length) % TEAM_SHIRTS.length];
    const clusterR = TEAM_SHIRTS[Math.floor(hash01(seed + r * 29, 9) * TEAM_SHIRTS.length) % TEAM_SHIRTS.length];
    for (let sIdx = 0; sIdx < SEAT_XS.length; sIdx++) {
      const x = SEAT_XS[sIdx];
      const pSeed = seed * 31 + r * 97 + sIdx * 13 + (x > 0 ? 509 : 0);
      if (hash01(pSeed, 7) > occupancy) continue;
      const jx = (hash01(pSeed, 19) - 0.5) * 0.09;
      const cluster = (sIdx % 3 !== 2) ? (x < 0 ? clusterL : clusterR) : null;
      emitSpectator(k, x + jx, ySeat, zSeat, pSeed, lod, r, cluster);
    }
  }
  return k;
}

export const GRANDSTAND_SPECS = {
  grandstand_bay_22: {
    category: 'grandstands',
    build: (lod) => buildGrandstandBay(lod, { rows: 22, roof: true, seed: 41 }),
  },
  grandstand_bay_12_roof: {
    category: 'grandstands',
    build: (lod) => buildGrandstandBay(lod, { rows: 12, roof: true, seed: 53 }),
  },
  grandstand_bay_12: {
    category: 'grandstands',
    build: (lod) => buildGrandstandBay(lod, { rows: 12, roof: false, seed: 59 }),
  },
  grandstand_end_22: {
    category: 'grandstands',
    build: (lod) => buildGrandstandEnd(lod, { rows: 22, roof: true, seed: 67 }),
  },
  grandstand_end_12: {
    category: 'grandstands',
    build: (lod) => buildGrandstandEnd(lod, { rows: 12, roof: false, seed: 73 }),
  },
  grandstand_end_12_roof: {
    category: 'grandstands',
    build: (lod) => buildGrandstandEnd(lod, { rows: 12, roof: true, seed: 79 }),
  },
  crowd_block_a: {
    category: 'crowd',
    build: (lod) => buildCrowdBlock(lod, { seed: 131, occupancy: 0.86 }),
  },
  crowd_block_b: {
    category: 'crowd',
    build: (lod) => buildCrowdBlock(lod, { seed: 257, occupancy: 0.80 }),
  },
};
