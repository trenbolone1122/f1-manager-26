// Pure procedural trackside stadium floodlight masts (3 LODs + chunked WebGL2 InstancedMesh runtime).
//   - floodlight_mast: full ground-mounted 15.15 m cantilevered galvanized steel stadium tower with
//     concrete foundation plinth, gusseted anchor baseplate & bolts, multi-stage flanged tubular shaft,
//     switchgear cabinet, caged climbing ladder, top maintenance basket, triangulated davit truss boom,
//     twin luminaire crossbars, aviation warning beacon, and 6 articulated die-cast LED luminaire heads.
//   - floodlight_roof: pit-building parapet cantilevered floodlight rack with twin I-beam stanchions,
//     X-bracing, access ladder, catwalk rail, twin booms, and 6 articulated LED luminaire heads.
// Shares the kit's existing FAM.SOLID WebGL2 shader program and 0.25 MB noise DataTexture (0 extra
// programs, 0 extra VRAM, castShadow = false -> 0 shadow tris, 0 calls / 0 CPU during daytime).
import * as THREE from 'three';
import { FAM, CHANNEL } from './ids.js';
import { PropKit, PAL, iBeam, railingRun, ladder } from './propkit.js';
import { mergeBakedPrims, makeSingleInstancedMesh } from './merge.js';
import { createZoneStreamer } from './streamer.js';

export const FLOODLIGHT_GEO = Object.freeze({
  spacing: 36,          // matches road.js cos(s * 2*PI / 36) pool period (phase 0)
  mastHeight: 15.15,    // track-side cantilevered luminaire elevation (m)
  roofHeight: 10.14,    // pit building roof deck elevation (PIT_GEO.height + 0.56 = 10.16 m)
  roofStanchionH: 6.85, // luminaire height above pit roof deck (m) -> ~17.0 m total
  cantileverZ: -2.85,   // inward reach toward track centerline (-Z in local frame)
  roofCantileverZ: -2.95,
  bankWidth: 3.64,      // stadium LED bank width along track (m)
  tiltRad: 0.62,        // ~35.5 deg downward tilt toward track (visor frames optics from cockpit)
  baseHalf: 0.38,       // concrete foundation pedestal half-width (m)
  baseBotY: -6.50,      // deep foundation drop so embankments & cliff retaining parapets never expose floating bases
  baseTopY: 0.44,       // concrete pedestal crown elevation (m)
  poleRadius: 0.25,     // lower galvanized steel shaft radius (m)
});

// PBR & luminaire palettes (physical galvanized steel, anodized die-cast aluminum, subtle hood bounce)
const C_DARK_HOUSING = [0.18, 0.20, 0.23]; // charcoal-anodized die-cast luminaire housing
const C_DRIVER_BOX   = [0.28, 0.30, 0.34]; // weatherproof ballast/driver enclosure & heatsinks
const C_GALV_BRIGHT  = [0.78, 0.80, 0.83]; // hot-dip galvanized structural shaft & crossbars
const C_GALV_MID     = [0.64, 0.67, 0.71]; // galvanized brackets, U-yokes, flanges & ladder
const C_CABINET      = [0.46, 0.49, 0.53]; // powder-coated lower switchgear enclosure
const C_VISOR_INNER  = [0.95, 0.90, 0.80]; // warm inner reflector lip under top glare-hood visor
const C_LAMP_LED     = [1.0, 0.96, 0.88];  // warm-white stadium LED optics (discrete multi-cell grid)
const C_BEACON_RED   = [0.96, 0.14, 0.10]; // masthead aviation obstruction warning beacon

// Emit a tilted rectangular box around center (cx, cy, cz) rotated around local X by tiltRad.
function addTiltedBox(k, cx, cy, cz, hx, hy, hz, tiltRad, faces = 63) {
  const ct = Math.cos(tiltRad);
  const st = Math.sin(tiltRad);
  const rot = (x, y, z) => [cx + x, cy + y * ct - z * st, cz + y * st + z * ct];
  const rnrm = (nx, ny, nz) => [nx, ny * ct - nz * st, ny * st + nz * ct];

  const p000 = rot(-hx, -hy, -hz);
  const p100 = rot( hx, -hy, -hz);
  const p110 = rot( hx,  hy, -hz);
  const p010 = rot(-hx,  hy, -hz);
  const p001 = rot(-hx, -hy,  hz);
  const p101 = rot( hx, -hy,  hz);
  const p111 = rot( hx,  hy,  hz);
  const p011 = rot(-hx,  hy,  hz);

  const uW = hx * 2, uH = hy * 2, uD = hz * 2;
  if (faces & 1)  k.quadFacing(p101, p100, p110, p111, rnrm(1, 0, 0),  [0, 0, uD, uH]);
  if (faces & 2)  k.quadFacing(p000, p001, p011, p010, rnrm(-1, 0, 0), [0, 0, uD, uH]);
  if (faces & 4)  k.quadFacing(p011, p111, p110, p010, rnrm(0, 1, 0),  [0, 0, uW, uD]);
  if (faces & 8)  k.quadFacing(p000, p100, p101, p001, rnrm(0, -1, 0), [0, 0, uW, uD]);
  if (faces & 16) k.quadFacing(p001, p101, p111, p011, rnrm(0, 0, 1),  [0, 0, uW, uH]);
  if (faces & 32) k.quadFacing(p100, p000, p010, p110, rnrm(0, 0, -1), [0, 0, uW, uH]);
}

// Transform head-local point (lx, ly, lz) around origin (ox, oy, oz) rotated by tiltRad about X.
function headPt(ox, oy, oz, lx, ly, lz, tiltRad) {
  const ct = Math.cos(tiltRad);
  const st = Math.sin(tiltRad);
  return [ox + lx, oy + ly * ct - lz * st, oz + ly * st + lz * ct];
}

// Emit a box positioned at local offset (lx, ly, lz) in the tilted head frame around (ox, oy, oz).
function addHeadBox(k, ox, oy, oz, lx, ly, lz, hx, hy, hz, tiltRad, faces = 63) {
  const p = headPt(ox, oy, oz, lx, ly, lz, tiltRad);
  addTiltedBox(k, p[0], p[1], p[2], hx, hy, hz, tiltRad, faces);
}

// Emit a tapered n-sided shaft along +Y (used for LOD1/LOD2 compact masts).
function addTaperedPole(k, cx, cz, y0, y1, r0, r1, sides) {
  const step = (Math.PI * 2) / sides;
  const dy = y1 - y0;
  for (let i = 0; i < sides; i++) {
    const a0 = i * step;
    const a1 = (i + 1) * step;
    const c0 = Math.cos(a0), s0 = Math.sin(a0);
    const c1 = Math.cos(a1), s1 = Math.sin(a1);
    const am = 0.5 * (a0 + a1);
    k.quadFacing(
      [cx + c1 * r0, y0, cz + s1 * r0],
      [cx + c0 * r0, y0, cz + s0 * r0],
      [cx + c0 * r1, y1, cz + s0 * r1],
      [cx + c1 * r1, y1, cz + s1 * r1],
      [Math.cos(am), 0, Math.sin(am)],
      [0, 0, r0 * step, dy],
    );
  }
}

// Emit a straight rectangular steel strut connecting (cx, y0, z0) -> (cx, y1, z1).
function addStrut(k, y0, z0, y1, z1, hx, hy, cx = 0) {
  const dy = y1 - y0;
  const dz = z1 - z0;
  const len = Math.hypot(dy, dz) || 1;
  const angle = Math.atan2(-dy, dz);
  addTiltedBox(k, cx, 0.5 * (y0 + y1), 0.5 * (z0 + z1), hx, hy, len * 0.5, angle, 1 | 2 | 4 | 8);
}

// Emit a bolted circular splice flange collar at elevation y on the tapered pole.
function emitSpliceCollar(k, y, poleR) {
  const rFlange = poleR + 0.055;
  k.bare(2, 0.36, C_GALV_MID).occ(0.92);
  k.cyl([0, y - 0.032, 0], [0, y + 0.032, 0], rFlange, rFlange, 12, { capA: true, capB: true });
  // 6 perimeter flange bolts
  k.bare(4, 0.28, PAL.alu).occ(0.96);
  const br = poleR + 0.036;
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.26;
    const bx = Math.cos(a) * br;
    const bz = Math.sin(a) * br;
    k.cyl([bx, y - 0.052, bz], [bx, y + 0.052, bz], 0.014, 0.014, 5, { capA: true, capB: true });
  }
}

// Emit 8 radial triangular weld gusset plates + 8 anchor bolts around the mast baseplate.
function emitBaseplateAssembly(k, yTop, poleR) {
  // Heavy beveled square steel baseplate (0.68 x 0.048 x 0.68 m)
  k.bare(2, 0.36, C_GALV_MID).occ(0.90);
  k.box(-0.34, yTop, -0.34, 0.34, yTop + 0.048, 0.34, { r: 0.006 });
  // Secondary circular weld collar at shaft root
  k.cyl([0, yTop + 0.048, 0], [0, yTop + 0.095, 0], poleR + 0.038, poleR + 0.022, 12, { capB: true });

  // 8 radial triangular weld gussets stiffener ribs
  k.bare(2, 0.40, C_GALV_MID).occ(0.84);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const ca = Math.cos(a), sa = Math.sin(a);
    const tx = -sa * 0.011, tz = ca * 0.011;
    const rIn = poleR - 0.01;
    const rOut = 0.325;
    const y0 = yTop + 0.048;
    const y1 = yTop + 0.36;
    const pInB0 = [ca * rIn - tx, y0, sa * rIn - tz];
    const pInB1 = [ca * rIn + tx, y0, sa * rIn + tz];
    const pOut0 = [ca * rOut - tx, y0, sa * rOut - tz];
    const pOut1 = [ca * rOut + tx, y0, sa * rOut + tz];
    const pTop0 = [ca * rIn - tx, y1, sa * rIn - tz];
    const pTop1 = [ca * rIn + tx, y1, sa * rIn + tz];
    // Side faces + sloped chamfer spine
    k.tri(pInB0, pOut0, pTop0);
    k.tri(pInB1, pTop1, pOut1);
    k.quadFacing(pOut0, pOut1, pTop1, pTop0, [ca * 0.85, 0.52, sa * 0.85]);
  }

  // 8 anchor bolts with hex nuts & washers around the baseplate perimeter
  k.bare(4, 0.28, PAL.alu).occ(0.96);
  const boltOffsets = [
    [-0.27, -0.27], [0, -0.285], [0.27, -0.27],
    [0.285, 0], [0.27, 0.27], [0, 0.285],
    [-0.27, 0.27], [-0.285, 0],
  ];
  for (const [bx, bz] of boltOffsets) {
    k.bolt([bx, yTop + 0.048, bz], [0, 1, 0], 0.022, 0.036);
  }
}

// Emit one sculpted die-cast stadium LED luminaire pod with U-yoke stirrup, trunnion knuckles,
// rear extruded heatsink cooling fins, driver pack, tapered glare-control snoot hood & recessed optics.
function emitSingleLuminairePod(k, ox, oy, oz, podW, podH, podD, tiltRad, detailed) {
  const negT = -tiltRad;
  const hw = podW * 0.5;
  const hh = podH * 0.5;
  const hd = podD * 0.5;
  const nFront = [0, -Math.sin(tiltRad), -Math.cos(tiltRad)];
  const nUnder = [0, -Math.cos(tiltRad),  Math.sin(tiltRad)];

  // 1. Galvanized U-yoke stirrup bracket + trunnion pivot knuckles clamping both sides
  k.bare(2, 0.34, C_GALV_MID).occ(0.92);
  // Rear yoke spine bar (bolts to crossbar)
  addHeadBox(k, ox, oy, oz, 0, 0, hd + 0.16, hw + 0.045, 0.042, 0.022, negT);
  // Left & right U-yoke arms reaching forward to housing trunnion pivots
  addHeadBox(k, ox, oy, oz, -hw - 0.032, 0, hd * 0.5 + 0.06, 0.018, 0.044, hd * 0.5 + 0.11, negT);
  addHeadBox(k, ox, oy, oz,  hw + 0.032, 0, hd * 0.5 + 0.06, 0.018, 0.044, hd * 0.5 + 0.11, negT);
  if (detailed) {
    // Trunnion angle-indexing pivot bolts on left & right sides
    const pL = headPt(ox, oy, oz, -hw - 0.056, 0, 0.02, negT);
    const pR = headPt(ox, oy, oz,  hw + 0.056, 0, 0.02, negT);
    k.bare(4, 0.26, PAL.alu).occ(0.98);
    k.cyl([pL[0], pL[1], pL[2]], [pL[0] + 0.05, pL[1], pL[2]], 0.036, 0.036, 6, { capA: true });
    k.cyl([pR[0] - 0.05, pR[1], pR[2]], [pR[0], pR[1], pR[2]], 0.036, 0.036, 6, { capB: true });
  }

  // 2. Die-cast charcoal-anodized luminaire housing body
  k.steel(C_DARK_HOUSING, 0.36, 0.10).occ(0.88);
  addHeadBox(k, ox, oy, oz, 0, 0, 0, hw, hh, hd, negT, 1 | 2 | 4 | 8 | 16);

  // 3. Rear extruded aluminum cooling heatsink fins + weatherproof LED driver pack (LOD0)
  if (detailed) {
    k.steel(C_DRIVER_BOX, 0.40, 0.08).occ(0.84);
    for (let f = -1.5; f <= 1.5; f += 1.0) {
      addHeadBox(k, ox, oy, oz, 0, f * (hh * 0.44), hd + 0.035, hw * 0.90, 0.014, 0.036, negT, 1 | 2 | 4 | 8 | 16);
    }
    // Separate sealed rear power driver pod mounted behind central spine
    k.steel(C_CABINET, 0.42, 0.10).occ(0.86);
    addHeadBox(k, ox, oy, oz, 0, 0, hd + 0.095, hw * 0.46, hh * 0.62, 0.052, negT, 1 | 2 | 4 | 8 | 16);
  }

  // 4. Deep overhanging glare-control snoot visor + angled side cheek shields + dark optical bezel frame
  const hoodDepth = detailed ? 0.25 : 0.19;
  k.steel(C_DARK_HOUSING, 0.34, 0.08).occ(0.92);
  // Top visor plate projecting forward past the lenses
  addHeadBox(k, ox, oy, oz, 0, hh + 0.015, -hd - hoodDepth * 0.5, hw + 0.018, 0.018, hoodDepth * 0.5 + 0.02, negT, 1 | 2 | 4 | 32);
  // Bottom trim bezel lip
  addHeadBox(k, ox, oy, oz, 0, -hh - 0.006, -hd - 0.03, hw + 0.014, 0.018, 0.04, negT, 1 | 2 | 8 | 32);
  // Left & right glare cheek shields
  addHeadBox(k, ox, oy, oz, -hw - 0.008, 0.01, -hd - hoodDepth * 0.38, 0.016, hh + 0.018, hoodDepth * 0.38 + 0.02, negT, 1 | 2 | 4 | 8 | 32);
  addHeadBox(k, ox, oy, oz,  hw + 0.008, 0.01, -hd - hoodDepth * 0.38, 0.016, hh + 0.018, hoodDepth * 0.38 + 0.02, negT, 1 | 2 | 4 | 8 | 32);
  // Central vertical optical louver baffle dividing each pod into twin reflector chambers
  if (detailed) {
    addHeadBox(k, ox, oy, oz, 0, 0, -hd - 0.045, 0.016, hh - 0.015, 0.048, negT, 1 | 2 | 32);
  }

  // 5. Subtle warm bounce on inner underside of overhanging glare-hood visor (reads cleanly at night)
  if (detailed) {
    k.emissive(C_VISOR_INNER, 0.34, CHANNEL.NIGHT).occ(1.0);
    const iz0 = -hd - hoodDepth + 0.02;
    const iz1 = -hd - 0.01;
    const iy = hh - 0.004;
    k.quadFacing(
      headPt(ox, oy, oz, -hw + 0.02, iy, iz0, negT),
      headPt(ox, oy, oz,  hw - 0.02, iy, iz0, negT),
      headPt(ox, oy, oz,  hw - 0.02, iy, iz1, negT),
      headPt(ox, oy, oz, -hw + 0.02, iy, iz1, negT),
      nUnder,
      [0, 0, 1, 1],
    );
  }

  // 6. Recessed multi-optic stadium LED lens face (3x2 discrete LED reflector modules per pod)
  k.lens(C_LAMP_LED, detailed ? 5.1 : 4.8, CHANNEL.NIGHT).occ(1.0);
  const fz = -hd - 0.008;
  const lw = hw - 0.032;
  const lh = hh - 0.028;
  k.quadFacing(
    headPt(ox, oy, oz,  lw, -lh, fz, negT),
    headPt(ox, oy, oz, -lw, -lh, fz, negT),
    headPt(ox, oy, oz, -lw,  lh, fz, negT),
    headPt(ox, oy, oz,  lw,  lh, fz, negT),
    nFront,
    detailed ? [0, 0, 3, 2] : [0, 0, 2, 2],
  );
}

// Emit the full articulated luminaire rack & crossbar mounting frame centered at (0, headY, headZ).
function emitLuminaireBank(k, headY, headZ, lod, mastTopY, mastTopZ = 0) {
  const tilt = FLOODLIGHT_GEO.tiltRad;
  const hw = FLOODLIGHT_GEO.bankWidth * 0.5;
  const negT = -tilt;

  if (lod === 0) {
    // 1. Twin horizontal galvanized tubular mounting crossbars + 4 vertical frame stanchions
    const barZ = 0.34;
    const rowOffY = [0.27, -0.25];
    k.bare(2, 0.34, C_GALV_BRIGHT).occ(0.96);
    for (const ry of rowOffY) {
      const pL = headPt(0, headY, headZ, -hw - 0.06, ry, barZ, negT);
      const pR = headPt(0, headY, headZ,  hw + 0.06, ry, barZ, negT);
      k.cyl(pL, pR, 0.044, 0.044, 8, { capA: true, capB: true });
    }
    // 4 vertical rectangular stanchions binding upper & lower crossbars
    for (const sx of [-1.22, -0.44, 0.44, 1.22]) {
      const pLo = headPt(0, headY, headZ, sx, -0.34, barZ, negT);
      const pHi = headPt(0, headY, headZ, sx,  0.36, barZ, negT);
      k.bar(pLo, pHi, 0.062, 0.056, { up: [0, 0, 1], r: 0.004 });
    }
    // Diagonal wind-brace tie rods from outer crossbar shoulders back to masthead crown
    k.bare(2, 0.38, C_GALV_MID).occ(0.90);
    for (const sx of [-1, 1]) {
      const pOuter = headPt(0, headY, headZ, sx * (hw - 0.16), 0.25, barZ, negT);
      const pCrown = [sx * 0.18, mastTopY - 0.10, mastTopZ - 0.10];
      k.cyl(pCrown, pOuter, 0.026, 0.026, 6);
    }

    // 2. Central IP66 rear driver distribution junction box + lateral power feeder conduits
    k.steel(C_CABINET, 0.42, 0.12).occ(0.88);
    addHeadBox(k, 0, headY, headZ, 0, 0.01, barZ + 0.11, 0.28, 0.22, 0.095, negT);
    k.steel(C_DARK_HOUSING, 0.45, 0.10).occ(0.85);
    const cL = headPt(0, headY, headZ, -1.25, 0.01, barZ + 0.07, negT);
    const cR = headPt(0, headY, headZ,  1.25, 0.01, barZ + 0.07, negT);
    k.cyl(cL, cR, 0.020, 0.020, 6);

    // 3. 6 individual sculpted stadium LED luminaire heads (2 tiers x 3 columns, multi-zone aim)
    const colXs = [-1.22, 0.0, 1.22];
    const rowConfigs = [
      { ly:  0.27, aimTilt: tilt - 0.07 }, // upper row reaches across far track lanes
      { ly: -0.25, aimTilt: tilt + 0.05 }, // lower row illuminates near track edge & kerbs
    ];
    for (const rc of rowConfigs) {
      for (const cx of colXs) {
        const podCenter = headPt(0, headY, headZ, cx, rc.ly, 0.0, negT);
        emitSingleLuminairePod(k, podCenter[0], podCenter[1], podCenter[2], 1.02, 0.38, 0.26, rc.aimTilt, true);
      }
    }
  } else if (lod === 1) {
    // LOD1 (med): galvanized crossbar + 3 individual hooded stadium luminaire pods with U-yokes & optics
    const barZ = 0.29;
    k.bare(2, 0.36, C_GALV_BRIGHT).occ(0.94);
    const pL = headPt(0, headY, headZ, -hw - 0.04, 0, barZ, negT);
    const pR = headPt(0, headY, headZ,  hw + 0.04, 0, barZ, negT);
    k.bar(pL, pR, 0.075, 0.075, { up: [0, 1, 0], r: 0 });
    for (const cx of [-1.20, 0.0, 1.20]) {
      const pc = headPt(0, headY, headZ, cx, 0, 0, negT);
      emitSingleLuminairePod(k, pc[0], pc[1], pc[2], 1.06, 0.58, 0.24, tilt, false);
    }
  } else {
    // LOD2 (low/phone): exact <= 40-tri mast / <= 32-tri roof budget (0% heavier than baseline!)
    const nFront = [0, -Math.sin(tilt), -Math.cos(tilt)];
    k.steel(C_DARK_HOUSING, 0.38, 0.12).occ(0.88);
    addTiltedBox(k, 0, headY, headZ, hw, 0.38, 0.22, negT, 1 | 2 | 4 | 8 | 16);
    const vp = headPt(0, headY, headZ, 0, 0.39, -0.26, negT);
    addTiltedBox(k, vp[0], vp[1], vp[2], hw + 0.03, 0.04, 0.20, negT, 4 | 32);
    k.lens(C_LAMP_LED, 4.6, CHANNEL.NIGHT).occ(1.0);
    k.quadFacing(
      headPt(0, headY, headZ,  hw - 0.08, -0.28, -0.23, negT),
      headPt(0, headY, headZ, -hw + 0.08, -0.28, -0.23, negT),
      headPt(0, headY, headZ, -hw + 0.08,  0.28, -0.23, negT),
      headPt(0, headY, headZ,  hw - 0.08,  0.28, -0.23, negT),
      nFront,
      [0, 0, 6, 2],
    );
  }
}

// Emit a triangulated cantilevered davit boom & twin knee braces reaching from masthead to luminaire crossbar.
function emitDavitBoom(k, H, cz, zStart = 0.08, withBeacon = true) {
  const zEnd = cz + 0.34;
  // Upper & lower twin boom chords forming a 3D triangulated truss cantilever
  k.bare(2, 0.34, C_GALV_BRIGHT).occ(0.96);
  for (const sx of [-0.15, 0.15]) {
    k.cyl([sx, H + 0.14, zStart], [sx, H + 0.30, zEnd], 0.048, 0.042, 8, { capA: true, capB: true });
    k.cyl([sx, H - 0.56, zStart], [sx, H - 0.16, zEnd], 0.046, 0.040, 8, { capA: true, capB: true });
  }
  // Truss verticals, transverse ties & alternating web diagonals along the boom
  k.bare(2, 0.38, C_GALV_MID).occ(0.90);
  const steps = 3;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const zi = zStart + (zEnd - zStart) * t;
    const yLo = (H - 0.56) + 0.40 * t;
    const yHi = (H + 0.14) + 0.16 * t;
    for (const sx of [-0.15, 0.15]) {
      k.bar([sx, yLo, zi], [sx, yHi, zi], 0.036, 0.036, { up: [0, 0, 1], r: 0 });
    }
    k.bar([-0.15, yHi, zi], [0.15, yHi, zi], 0.036, 0.036, { up: [0, 1, 0], r: 0 });
    k.bar([-0.15, yLo, zi], [0.15, yLo, zi], 0.036, 0.036, { up: [0, 1, 0], r: 0 });
    if (i < steps) {
      const t1 = (i + 1) / steps;
      const z1 = zStart + (zEnd - zStart) * t1;
      const yLo1 = (H - 0.56) + 0.40 * t1;
      const yHi1 = (H + 0.14) + 0.16 * t1;
      for (const sx of [-0.15, 0.15]) {
        k.bar([sx, yLo, zi], [sx, yHi1, z1], 0.032, 0.032, { up: [1, 0, 0], r: 0 });
      }
    }
  }
  // Twin diagonal tubular knee braces tying lower shaft collar up to mid-boom
  k.bare(2, 0.36, C_GALV_BRIGHT).occ(0.94);
  for (const sx of [-0.17, 0.17]) {
    k.cyl([sx, H - 2.68, zStart - 0.18], [sx, H - 0.32, zStart + (zEnd - zStart) * 0.64], 0.044, 0.042, 8, { capA: true, capB: true });
  }
  // Crossbar tie collar on shaft where knee braces land
  k.bare(2, 0.38, C_GALV_MID).occ(0.90);
  k.cyl([0, H - 2.78, zStart - 0.08], [0, H - 2.58, zStart - 0.08], 0.21, 0.21, 10, { capA: true, capB: true });

  // Masthead aviation obstruction warning beacon & lightning finial
  if (withBeacon) {
    k.bare(4, 0.30, PAL.alu).occ(0.96);
    k.cyl([0, H + 0.14, zStart - 0.08], [0, H + 0.52, zStart - 0.08], 0.022, 0.018, 6);
    k.steel(C_DARK_HOUSING, 0.38, 0.10).occ(0.92);
    k.cyl([0, H + 0.48, zStart - 0.08], [0, H + 0.55, zStart - 0.08], 0.055, 0.055, 8, { capA: true, capB: true });
    k.emissive(C_BEACON_RED, 2.6, CHANNEL.NIGHT).occ(1.0);
    k.cyl([0, H + 0.55, zStart - 0.08], [0, H + 0.65, zStart - 0.08], 0.046, 0.032, 8, { capB: true });
    // Slender lightning rod finial beside beacon
    k.bare(4, 0.28, PAL.alu).occ(0.98);
    k.cyl([0.14, H + 0.14, zStart - 0.08], [0.14, H + 0.88, zStart - 0.08], 0.012, 0.004, 4, { capB: true });
  }
}

export function buildFloodlightMast(lod) {
  const k = new PropKit(lod, 731);
  const { mastHeight: H, cantileverZ: cz, baseHalf: bh, baseBotY, baseTopY, poleRadius } = FLOODLIGHT_GEO;
  const midY = H - 5.2;

  if (lod === 0) {
    // 1. Deep poured concrete foundation pier + chamfered upper grout cap (-6.50 .. 0.44 m)
    const baseMark = k.mark();
    k.concrete(PAL.concrete, 18, 0.38).occ(0.90);
    addTiltedBox(k, 0, 0.5 * (baseBotY + 0.22), 0, bh, 0.5 * (0.22 - baseBotY), bh, 0, 1 | 2 | 4 | 16 | 32);
    k.concrete(PAL.concreteLight, 0, 0.25).occ(0.96);
    k.box(-bh + 0.03, 0.22, -bh + 0.03, bh - 0.03, baseTopY, bh - 0.03, { r: 0.012 });
    k.ground(baseMark, 0.65, 0.42, 0.0);
    k.grime(baseMark, (_x, y) => Math.max(0, 1 - Math.max(0, y) / 0.55) * 0.26);

    // 2. Heavy anchor baseplate, 8 triangular radial weld gussets & 8 hex anchor bolts
    emitBaseplateAssembly(k, baseTopY, poleRadius);

    // 3. Multi-section 12-sided smoothly tapered galvanized steel shaft with 2 bolted splice flanges
    const shaftMark = k.mark();
    k.bare(2, 0.34, C_GALV_BRIGHT).occ(0.96);
    k.tube(
      [[0, baseTopY + 0.05, 0], [0, 5.40, 0], [0, 10.20, 0], [0, H + 0.14, 0]],
      [poleRadius, 0.202, 0.172, 0.148],
      12,
      { capB: true },
    );
    emitSpliceCollar(k, 5.40, 0.202);
    emitSpliceCollar(k, 10.20, 0.172);
    k.ground(shaftMark, 1.4, 0.26, baseTopY);

    // 4. Lower electrical switchgear & ballast control cabinet on rear (+Z) with standoffs, rain hood & HV plaque
    const cabZ = 0.38;
    const cabY0 = baseTopY + 0.62;
    const cabY1 = cabY0 + 1.24;
    // Standoff channel brackets clamping cabinet to pole
    k.bare(2, 0.40, C_GALV_MID).occ(0.86);
    k.box(-0.22, cabY0 + 0.18, 0.16, 0.22, cabY0 + 0.26, cabZ - 0.06, { r: 0.003 });
    k.box(-0.22, cabY1 - 0.26, 0.16, 0.22, cabY1 - 0.18, cabZ - 0.06, { r: 0.003 });
    // Main chamfered IP65 enclosure + sloped rain-drip top hood
    k.steel(C_CABINET, 0.42, 0.14).occ(0.90);
    k.box(-0.23, cabY0, cabZ - 0.12, 0.23, cabY1, cabZ + 0.14, { r: 0.010 });
    k.steel(C_DARK_HOUSING, 0.40, 0.12).occ(0.92);
    k.box(-0.25, cabY1, cabZ - 0.13, 0.25, cabY1 + 0.045, cabZ + 0.17, { r: 0.006 });
    // Recessed door seam frame, stainless locking handle, and yellow high-voltage safety plaque
    k.bare(4, 0.28, PAL.alu).occ(0.98);
    k.box(0.14, cabY0 + 0.48, cabZ + 0.14, 0.17, cabY0 + 0.72, cabZ + 0.175, { r: 0.003 });
    k.paint(PAL.yellowSafety, 0.44, 0.12).occ(0.98);
    k.box(-0.11, cabY1 - 0.34, cabZ + 0.14, 0.09, cabY1 - 0.16, cabZ + 0.152, { r: 0.002 });
    // Armored HV underground riser conduits entering cabinet bottom + cable conduit running up rear shaft
    k.rubber(PAL.rubber, 0.68, 0).occ(0.82);
    for (const cx of [-0.09, 0.09]) {
      k.cyl([cx, baseTopY, cabZ - 0.02], [cx, cabY0 + 0.02, cabZ - 0.02], 0.024, 0.024, 6);
    }
    k.steel(PAL.steelMid, 0.44, 0.12).occ(0.86);
    for (const cx of [-0.14, 0.14]) {
      k.cyl([cx, cabY1, 0.20], [cx, H - 0.65, 0.14], 0.020, 0.020, 6);
    }

    // 5. Rear galvanized climbing maintenance ladder + safety cage hoops + standoff clamps & vertical cage straps
    const ladY0 = cabY1 + 0.18;
    const ladY1 = H - 1.72;
    const ladZ = 0.34;
    ladder(k, 0, ladY0, ladY1, ladZ, [0, 0, 1], { width: 0.40, cage: true });
    k.bare(2, 0.40, C_GALV_MID).occ(0.88);
    for (let y = ladY0 + 0.4; y < ladY1 - 0.3; y += 2.2) {
      for (const sx of [-0.20, 0.20]) {
        k.bar([sx, y, 0.14], [sx, y, ladZ], 0.026, 0.024, { up: [0, 1, 0], r: 0 });
      }
    }
    // 3 vertical flat-bar cage spine straps tying safety hoops together
    const cageY0 = ladY0 + 2.3;
    if (ladY1 - cageY0 > 1.0) {
      const rCage = 0.38;
      for (const ang of [-Math.PI * 0.28, 0, Math.PI * 0.28]) {
        const cx = rCage * Math.sin(ang);
        const czBar = ladZ + rCage * Math.cos(ang) + 0.32;
        k.bar([cx, cageY0, czBar], [cx, ladY1 - 0.2, czBar], 0.024, 0.012, { up: [0, 0, 1], r: 0 });
      }
    }

    // 6. Elevated technician maintenance platform / basket at y = H - 1.76 m
    const platY = H - 1.76;
    k.steel(C_DARK_HOUSING, 0.56, 0.16).occ(0.86);
    k.box(-0.62, platY - 0.045, -0.10, 0.62, platY, 0.78, { r: 0.004 }); // grating deck
    // Perimeter steel kickboard / toe-plate + twin diagonal underside support brackets
    k.bare(2, 0.38, C_GALV_MID).occ(0.92);
    k.box(-0.63, platY, 0.75, 0.63, platY + 0.12, 0.79, { r: 0.002 });
    k.box(-0.63, platY, -0.10, -0.59, platY + 0.12, 0.78, { r: 0.002 });
    k.box( 0.59, platY, -0.10,  0.63, platY + 0.12, 0.78, { r: 0.002 });
    for (const sx of [-0.46, 0.46]) {
      k.bar([sx * 0.32, platY - 0.68, 0.14], [sx, platY - 0.04, 0.68], 0.042, 0.042, { up: [1, 0, 0], r: 0 });
    }
    // 3-sided tubular safety guardrail around platform
    railingRun(
      k,
      [
        [-0.60, platY, -0.06],
        [-0.60, platY,  0.76],
        [ 0.60, platY,  0.76],
        [ 0.60, platY, -0.06],
      ],
      1.04,
      { postGap: 0.85, color: C_GALV_BRIGHT, rTop: 0.022, rails: [0.54] },
    );

    // 7. Cantilevered 3D triangulated davit truss boom + twin knee braces + aviation beacon
    emitDavitBoom(k, H, cz, 0.08, true);

    // 8. Twin horizontal mounting crossbars + 6 individual articulated die-cast LED luminaire heads
    emitLuminaireBank(k, H, cz, 0, H, 0);
  } else if (lod === 1) {
    // LOD1 (med): clean architectural silhouette (~420 tris)
    k.concrete(PAL.concrete, 0, 0.35).occ(0.88);
    addTiltedBox(k, 0, 0.5 * (baseBotY + baseTopY), 0, bh, 0.5 * (baseTopY - baseBotY), bh, 0, 1 | 2 | 4 | 16 | 32);
    k.bare(2, 0.36, C_GALV_BRIGHT).occ(0.94);
    addTiltedBox(k, 0, baseTopY + 0.03, 0, 0.33, 0.03, 0.33, 0, 1 | 2 | 4 | 16 | 32);
    addTaperedPole(k, 0, 0, baseTopY + 0.06, midY, poleRadius, 0.19, 8);
    addTaperedPole(k, 0, 0, midY, H + 0.08, 0.19, 0.15, 8);
    // Switchgear box + simplified ladder stiles
    k.steel(C_CABINET, 0.44, 0.14).occ(0.88);
    addTiltedBox(k, 0, baseTopY + 1.20, 0.34, 0.22, 0.58, 0.13, 0, 1 | 2 | 4 | 8 | 16);
    k.bare(2, 0.42, C_GALV_MID).occ(0.88);
    addTiltedBox(k, -0.18, 0.5 * (2.5 + H - 1.8), 0.32, 0.02, 0.5 * (H - 4.3), 0.02, 0, 1 | 2 | 16 | 32);
    addTiltedBox(k,  0.18, 0.5 * (2.5 + H - 1.8), 0.32, 0.02, 0.5 * (H - 4.3), 0.02, 0, 1 | 2 | 16 | 32);
    // Cantilever boom + twin knee braces
    k.bare(2, 0.36, C_GALV_BRIGHT).occ(0.95);
    addStrut(k, H - 0.56, 0.10, H + 0.06, cz + 0.24, 0.11, 0.12);
    addStrut(k, H - 2.60, -0.14, H - 0.24, cz * 0.64, 0.055, 0.055, -0.16);
    addStrut(k, H - 2.60, -0.14, H - 0.24, cz * 0.64, 0.055, 0.055,  0.16);
    emitLuminaireBank(k, H, cz, 1, H, 0);
  } else {
    // LOD2 (low/phone): exact <= 40 tris budget (zero regression for low/phone tiers)
    k.bare(2, 0.38, C_GALV_MID).occ(0.94);
    addTaperedPole(k, 0, 0, baseBotY, midY, 0.23, 0.18, 4);
    k.bare(2, 0.36, C_GALV_BRIGHT).occ(0.96);
    addTaperedPole(k, 0, 0, midY, H - 0.35, 0.18, 0.15, 4);
    addStrut(k, H - 0.58, 0.10, H + 0.04, cz + 0.18, 0.11, 0.12);
    emitLuminaireBank(k, H, cz, 2, H, 0);
  }

  return k;
}

export function buildFloodlightRoof(lod) {
  const k = new PropKit(lod, 739);
  const H = FLOODLIGHT_GEO.roofStanchionH;
  const cz = FLOODLIGHT_GEO.roofCantileverZ;

  if (lod === 0) {
    // 1. Twin bolted roof parapet anchor baseplates + weld gussets + hex anchor bolts
    for (const sx of [-1.05, 1.05]) {
      k.bare(2, 0.36, C_GALV_MID).occ(0.92);
      k.box(sx - 0.24, -0.02, -0.24, sx + 0.24, 0.032, 0.24, { r: 0.004 });
      k.bare(4, 0.28, PAL.alu).occ(0.96);
      for (const [bx, bz] of [[-0.17, -0.17], [0.17, -0.17], [0.17, 0.17], [-0.17, 0.17]]) {
        k.bolt([sx + bx, 0.032, bz], [0, 1, 0], 0.018, 0.028);
      }
      // Real structural I-beam stanchion rising from roof deck (-0.25 .. H + 0.10)
      k.bare(2, 0.34, C_GALV_BRIGHT).occ(0.96);
      iBeam(k, [sx, -0.25, 0], [sx, H + 0.10, 0], 0.24, 0.18, 0.024, 0.028, [0, 0, 1]);
    }

    // 2. Horizontal structural cross-girts & diagonal X-bracing between twin stanchions
    k.bare(2, 0.36, C_GALV_MID).occ(0.92);
    const girtYs = [1.85, 4.15, H - 0.56, H + 0.06];
    for (const gy of girtYs) {
      k.bar([-1.05, gy, 0], [1.05, gy, 0], 0.11, 0.10, { up: [0, 1, 0], r: 0.004 });
    }
    // Two tiers of X-bracing rods
    for (const [y0, y1] of [[0.15, 1.85], [1.85, 4.15], [4.15, H - 0.56]]) {
      k.cyl([-0.98, y0, 0], [ 0.98, y1, 0], 0.024, 0.024, 6);
      k.cyl([ 0.98, y0, 0], [-0.98, y1, 0], 0.024, 0.024, 6);
    }

    // 3. Roof switchgear enclosure + right-stanchion access ladder + top maintenance catwalk shelf
    k.steel(C_CABINET, 0.42, 0.12).occ(0.90);
    k.box(-0.74, 0.35, 0.10, -0.26, 1.45, 0.34, { r: 0.008 });
    k.paint(PAL.yellowSafety, 0.44, 0.12).occ(0.98);
    k.box(-0.62, 1.08, 0.34, -0.40, 1.28, 0.352, { r: 0.002 });
    ladder(k, 1.05, 0.15, H - 1.45, 0.28, [0, 0, 1], { width: 0.38, cage: false });

    // Top technician catwalk deck + rear handrail at y = H - 1.50
    const catY = H - 1.50;
    k.steel(C_DARK_HOUSING, 0.54, 0.16).occ(0.86);
    k.box(-1.12, catY - 0.04, 0.04, 1.12, catY, 0.68, { r: 0.004 });
    railingRun(
      k,
      [[-1.10, catY, 0.08], [-1.10, catY, 0.66], [1.10, catY, 0.66], [1.10, catY, 0.08]],
      1.02,
      { postGap: 1.05, color: C_GALV_BRIGHT, rTop: 0.022, rails: [0.52] },
    );

    // 4. Twin cantilevered truss booms + angled knee braces from both stanchions out to crossbar
    const zEnd = cz + 0.34;
    k.bare(2, 0.34, C_GALV_BRIGHT).occ(0.96);
    for (const sx of [-1.05, 1.05]) {
      k.cyl([sx, H + 0.08, 0.08], [sx, H + 0.28, zEnd], 0.052, 0.044, 8, { capA: true, capB: true });
      k.cyl([sx, H - 0.54, 0.08], [sx, H - 0.18, zEnd], 0.048, 0.042, 8, { capA: true, capB: true });
      k.cyl([sx, H - 2.35, -0.10], [sx, H - 0.30, zEnd * 0.66], 0.046, 0.042, 8, { capA: true, capB: true });
      // Web diagonals inside each boom
      k.bare(2, 0.38, C_GALV_MID).occ(0.90);
      for (let i = 0; i < 3; i++) {
        const t0 = i / 3, t1 = (i + 1) / 3;
        const z0 = 0.08 + (zEnd - 0.08) * t0;
        const z1 = 0.08 + (zEnd - 0.08) * t1;
        k.bar([sx, H - 0.54 + 0.36 * t0, z0], [sx, H + 0.08 + 0.20 * t1, z1], 0.032, 0.032, { up: [1, 0, 0], r: 0 });
      }
      k.bare(2, 0.34, C_GALV_BRIGHT).occ(0.96);
    }

    // Central aviation obstruction beacon on top cross-girt
    k.steel(C_DARK_HOUSING, 0.38, 0.10).occ(0.92);
    k.cyl([0, H + 0.12, 0], [0, H + 0.42, 0], 0.022, 0.018, 6);
    k.emissive(C_BEACON_RED, 2.6, CHANNEL.NIGHT).occ(1.0);
    k.cyl([0, H + 0.42, 0], [0, H + 0.52, 0], 0.044, 0.030, 8, { capB: true });

    // 5. Full 6-pod articulated luminaire bank
    emitLuminaireBank(k, H, cz, 0, H, 0);
  } else if (lod === 1) {
    k.bare(2, 0.36, C_GALV_BRIGHT).occ(0.94);
    addTiltedBox(k, -1.05, 0.5 * (H - 0.35), 0, 0.11, 0.5 * (H + 0.15), 0.12, 0, 1 | 2 | 16 | 32);
    addTiltedBox(k,  1.05, 0.5 * (H - 0.35), 0, 0.11, 0.5 * (H + 0.15), 0.12, 0, 1 | 2 | 16 | 32);
    addTiltedBox(k, 0, H - 0.52, 0, 1.15, 0.09, 0.10, 0, 1 | 2 | 4 | 8 | 16 | 32);
    addStrut(k, H - 0.48, 0.08, H + 0.04, cz + 0.24, 0.09, 0.10, -1.05);
    addStrut(k, H - 0.48, 0.08, H + 0.04, cz + 0.24, 0.09, 0.10,  1.05);
    emitLuminaireBank(k, H, cz, 1, H, 0);
  } else {
    // LOD2 (low/phone): exact <= 32 tris budget (zero regression for low/phone tiers)
    k.bare(2, 0.36, C_GALV_BRIGHT).occ(0.94);
    addTiltedBox(k, 0, 0.5 * (H - 0.35), 0, 0.14, 0.5 * (H + 0.15), 0.14, 0, 1 | 2 | 16 | 32);
    addStrut(k, H - 0.48, 0.08, H + 0.04, cz + 0.18, 0.11, 0.12);
    emitLuminaireBank(k, H, cz, 2, H, 0);
  }

  return k;
}

export const FLOODLIGHT_SPECS = Object.freeze({
  floodlight_mast: { category: 'floodlights', length: 3.8, build: buildFloodlightMast },
  floodlight_roof: { category: 'floodlights', length: 3.8, build: buildFloodlightRoof },
});

// ---- Streamed GPU-Resident Zone Runtime for Stadium Floodlights

// Single consistent non-switching LOD per quality tier across the entire circuit (zero pop-in):
//   - ultra/high render full LOD0 across every zone (frustumCulled = true, ~150k tris in view at night).
//   - med renders crisp LOD1 across every zone (~18k tris in view).
//   - low renders strictly LOD2 across every zone (~2k tris in view, 0% heavier than baseline).
export const FLOOD_TIERS = Object.freeze({
  ultra: { lod: 0, lod0Dist: Infinity, lod1Dist: Infinity, ahead: 6000, behind: 6000, maxDist: 6000, useRoof: true },
  high:  { lod: 0, lod0Dist: Infinity, lod1Dist: Infinity, ahead: 6000, behind: 6000, maxDist: 6000, useRoof: true },
  med:   { lod: 1, lod0Dist: -1,       lod1Dist: Infinity, ahead: 6000, behind: 6000, maxDist: 6000, useRoof: true },
  low:   { lod: 2, lod0Dist: -1,       lod1Dist: -1,       ahead: 6000, behind: 6000, maxDist: 6000, useRoof: true },
});

const FLOOD_ZONE_LEN = 480; // ~12-14 masts per GPU-resident zone -> <= 3-4 calls in frustum, 0 repacking

const DEF_TINT_B = [0, 0, 0, 0];

// Fallback placement generator when propLayout.structures.floodlights is absent
function generateFallbackPlacements(track) {
  const out = [];
  const path = track && track.path;
  if (!path) return out;
  const scn = track.scenery;
  const SP = FLOODLIGHT_GEO.spacing;
  const L = path.length;
  const a = {};
  for (let k = 0; k * SP < L - SP * 0.5; k++) {
    const s = k * SP;
    const sg = k % 2 ? 1 : -1;
    const i = Math.round(s / path.ds) % path.n;
    if (path.bridgeMask && path.bridgeMask[i]) continue;
    if (scn && scn.inTunnel && scn.inTunnel(s, 10)) continue;
    path.at(s, a);
    const e = path.edge(path.wrap(s));
    const w = (sg > 0 ? e.wallL : e.wallR) + 1.45;
    const ox = a.x + sg * w * a.nx;
    const oy = a.y;
    const oz = a.z + sg * w * a.nz;
    const zx = sg * a.nx, zz = sg * a.nz;
    const zl = Math.hypot(zx, zz) || 1;
    const nzx = zx / zl, nzz = zz / zl;
    // Right-handed frame (det = +1): X = (+nzz, 0, -nzx), Y = (0, 1, 0), Z = (nzx, 0, nzz) outward
    const xx = nzz, xz = -nzx;
    const cz = FLOODLIGHT_GEO.cantileverZ;
    out.push({
      s,
      roofMount: false,
      matrix: [xx, 0, xz, 0,  0, 1, 0, 0,  nzx, 0, nzz, 0,  ox, oy, oz, 1],
      lampPos: [ox + nzx * cz, oy + FLOODLIGHT_GEO.mastHeight - 0.15, oz + nzz * cz],
      seed: ((k * 0.6180339887) % 1),
    });
  }
  return out;
}

export function createFloodlightsRuntime({
  track = null,
  materials,
  group = null,
  quality = 'high',
  active = false,
  kitPieces = null,
  gpuUploader = null,
} = {}) {
  const root = new THREE.Group();
  root.name = 'kit-floodlights';
  root.visible = !!active;
  if (group) group.add(root);

  const layoutList = track && track.scenery && track.scenery.propLayout &&
    track.scenery.propLayout.structures && track.scenery.propLayout.structures.floodlights;
  const placements = (layoutList && layoutList.length) ? layoutList : generateFallbackPlacements(track);

  // World positions of every mast luminaire head (used by rain.js floodlight cones)
  const lampPositions = new Float32Array(placements.length * 3);
  for (let i = 0; i < placements.length; i++) {
    const lp = placements[i].lampPos;
    lampPositions[i * 3]     = lp[0];
    lampPositions[i * 3 + 1] = lp[1];
    lampPositions[i * 3 + 2] = lp[2];
  }

  // Prototype geometries (reuse kitPieces when provided, else build once)
  const ownedGeos = [];
  const getGeos = (name, builder) => {
    if (kitPieces && kitPieces[name]) return kitPieces[name].lods.map((l) => l[0].geometry);
    const arr = [0, 1, 2].map((lod) => builder(lod).b.toPrimitives()[0].geometry);
    ownedGeos.push(...arr);
    return arr;
  };
  const mastGeos = getGeos('floodlight_mast', buildFloodlightMast);
  const roofGeos = getGeos('floodlight_roof', buildFloodlightRoof);
  const solidMat = materials.get(FAM.SOLID);

  // 1-draw-call distance-scaled luminaire lens flare / bloom sprite directly over each lamp head.
  // Preserves exact mesh name 'kit_flood_halo' and aPos/aDir attributes read by sky.js (which owns the
  // single unified volumetric plume beneath each head).
  let haloMesh = null;
  if (placements.length) {
    const n = placements.length;
    const haloGeo = new THREE.InstancedBufferGeometry();
    haloGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
      -1, -1, 0,  1, -1, 0,  1, 1, 0,  -1, 1, 0,
    ]), 3));
    haloGeo.setIndex([0, 1, 2, 0, 2, 3]);
    const aPos = new Float32Array(n * 3);
    const aDir = new Float32Array(n * 3);
    const ct = Math.cos(FLOODLIGHT_GEO.tiltRad);
    const st = Math.sin(FLOODLIGHT_GEO.tiltRad);
    for (let i = 0; i < n; i++) {
      const p = placements[i];
      const m = p.matrix;
      const lp = p.lampPos;
      let dx = -m[4] * st - m[8] * ct;
      let dy = -m[5] * st - m[9] * ct;
      let dz = -m[6] * st - m[10] * ct;
      const dl = Math.hypot(dx, dy, dz) || 1;
      dx /= dl; dy /= dl; dz /= dl;
      aPos[i * 3]     = lp[0] + dx * 0.42;
      aPos[i * 3 + 1] = lp[1] + dy * 0.42;
      aPos[i * 3 + 2] = lp[2] + dz * 0.42;
      aDir[i * 3]     = dx;
      aDir[i * 3 + 1] = dy;
      aDir[i * 3 + 2] = dz;
    }
    const attrPos = new THREE.InstancedBufferAttribute(aPos, 3);
    const attrDir = new THREE.InstancedBufferAttribute(aDir, 3);
    haloGeo.setAttribute('aPos', attrPos);
    haloGeo.setAttribute('aDir', attrDir);
    haloGeo.instanceCount = n;

    const uNight = (materials && materials.uniforms && materials.uniforms.uKitNight) || { value: 1 };
    const uDusk  = (materials && materials.uniforms && materials.uniforms.uKitDusk)  || { value: 0 };
    const haloMat = new THREE.ShaderMaterial({
      uniforms: { uNight, uDusk },
      vertexShader: /* glsl */ `
        attribute vec3 aPos;
        attribute vec3 aDir;
        uniform float uNight;
        uniform float uDusk;
        varying vec2 vUv;
        varying float vGain;
        varying float vDirect;
        varying float vDistNorm;
        void main() {
          vUv = position.xy;
          vec3 toCam = cameraPosition - aPos;
          float dist = length(toCam);
          vec3 viewDir = toCam / max(dist, 0.001);
          float facing = dot(viewDir, normalize(aDir));
          // Keep omnidirectional atmospheric head scatter visible from TV oblique & high heli angles
          float dirGain = mix(0.46, 1.0, smoothstep(-0.65, 0.45, facing));
          vDirect = smoothstep(0.05, 0.72, facing);
          float nearFade = smoothstep(4.0, 12.0, dist);
          float farFade = 1.0 - smoothstep(460.0, 980.0, dist);
          float nightAmt = max(uNight, uDusk * 0.65);
          vGain = dirGain * nearFade * farFade * nightAmt;
          vDistNorm = smoothstep(35.0, 260.0, dist);
          vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
          vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
          // Distance-compensated flare/bloom quad so TV (80-350 m) & heli (150-550 m) never collapse to pin-dots
          float distGrow = 1.0 + clamp((dist - 35.0) * 0.012, 0.0, 4.6);
          float halfW = 3.8 * distGrow;
          float halfH = 2.6 * distGrow;
          vec3 wPos = aPos + camRight * (position.x * halfW) + camUp * (position.y * halfH);
          gl_Position = projectionMatrix * viewMatrix * vec4(wPos, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        varying float vGain;
        varying float vDirect;
        varying float vDistNorm;
        void main() {
          if (vGain < 0.004) discard;
          float edge = smoothstep(1.0, 0.24, max(abs(vUv.x), abs(vUv.y)));
          if (edge <= 0.001) discard;
          vec2 ec = vec2(vUv.x * 1.18, vUv.y * 1.42);
          float r2 = dot(ec, ec);
          // Multi-lobe broadcast luminaire core + inner bloom + soft atmospheric corona
          float core   = exp(-r2 * 24.0) * mix(0.48, 0.98, vDistNorm);
          float inner  = exp(-r2 * 5.8)  * mix(0.22, 0.42, vDistNorm);
          float corona = exp(-r2 * 1.8)  * mix(0.055, 0.115, vDistNorm);
          // Subtle broadcast horizontal anamorphic lens flare streak + restrained 4-point aperture glint
          float streakH = exp(-abs(vUv.x) * 3.0) * exp(-vUv.y * vUv.y * 170.0)
                        * (0.26 + 0.34 * vDirect) * mix(0.35, 1.0, vDistNorm);
          vec2 dUv = vec2(vUv.x + vUv.y, vUv.x - vUv.y) * 0.7071;
          float star = (exp(-abs(dUv.x) * 15.0) * exp(-abs(dUv.y) * 4.5)
                      + exp(-abs(dUv.y) * 15.0) * exp(-abs(dUv.x) * 4.5)) * 0.08 * vDistNorm;
          // Warm-white stadium metal-halide gradient matching sky.js cones & road.js light pools
          vec3 haloCol = mix(vec3(1.0, 0.86, 0.66), vec3(1.0, 0.98, 0.93), clamp(exp(-r2 * 6.0) + core * 0.5, 0.0, 1.0));
          vec3 streakCol = vec3(1.0, 0.96, 0.88);
          vec3 rgb = (haloCol * (core + inner + corona) + streakCol * (streakH + star)) * edge * vGain;
          gl_FragColor = vec4(rgb, 1.0);
        }
      `,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
    });
    haloMesh = new THREE.Mesh(haloGeo, haloMat);
    haloMesh.name = 'kit_flood_halo';
    haloMesh.renderOrder = 6;
    haloMesh.frustumCulled = false;
    root.add(haloMesh);
    ownedGeos.push(haloGeo, haloMat);
  }

  // Partition placements into ~480 m spatial streaming zones along track s
  const zoneMap = new Map();
  for (let i = 0; i < placements.length; i++) {
    const p = placements[i];
    const s = p.s || 0;
    const zid = Math.floor(s / FLOOD_ZONE_LEN);
    let z = zoneMap.get(zid);
    if (!z) {
      z = {
        id: zid,
        items: [],
        minS: Infinity, maxS: -Infinity,
        minX: Infinity, minY: Infinity, minZ: Infinity,
        maxX: -Infinity, maxY: -Infinity, maxZ: -Infinity,
        sCenter: 0, halfS: FLOOD_ZONE_LEN * 0.5,
        sphere: new THREE.Sphere(),
        meshes: [null, null, null],
        uploaded: [false, false, false],
        streamState: 0,
      };
      zoneMap.set(zid, z);
    }
    z.items.push(p);
    if (s < z.minS) z.minS = s;
    if (s > z.maxS) z.maxS = s;
    const m = p.matrix;
    const x = m[12], y = m[13], zc = m[14];
    if (x - 4 < z.minX) z.minX = x - 4;
    if (x + 4 > z.maxX) z.maxX = x + 4;
    if (y - 7 < z.minY) z.minY = y - 7;
    if (y + 18 > z.maxY) z.maxY = y + 18;
    if (zc - 4 < z.minZ) z.minZ = zc - 4;
    if (zc + 4 > z.maxZ) z.maxZ = zc + 4;
  }

  const zones = Array.from(zoneMap.values());
  const boxTmp = new THREE.Box3();
  for (let i = 0; i < zones.length; i++) {
    const z = zones[i];
    boxTmp.min.set(z.minX, z.minY, z.minZ);
    boxTmp.max.set(z.maxX, z.maxY, z.maxZ);
    boxTmp.getBoundingSphere(z.sphere);
    z.sCenter = 0.5 * (z.minS + z.maxS);
    z.halfS = Math.max(40, 0.5 * (z.maxS - z.minS));
  }

  const disposables = [];
  let curQuality = FLOOD_TIERS[quality] ? quality : 'high';
  let isActive = !!active;
  let dirty = true;

  function buildZoneForLod(z, lod) {
    if (z.meshes[lod]) return z.meshes[lod];
    const prims = [];
    for (let i = 0; i < z.items.length; i++) {
      const it = z.items[i];
      const geo = it.roofMount ? roofGeos[lod] : mastGeos[lod];
      if (!geo) continue;
      prims.push({
        geo,
        matrix: it.matrix,
        tintA: [1, 1, 1, it.seed || 0.37],
        tintB: DEF_TINT_B,
      });
    }
    const baked = mergeBakedPrims(prims);
    if (!baked) return null;
    const mesh = makeSingleInstancedMesh(baked, solidMat, `kit_flood_z${z.id}_L${lod}`, {
      receiveShadow: false,
      castShadow: false,
      frustumCulled: true,
    });
    mesh.visible = false;
    root.add(mesh);
    disposables.push(baked.geometry, mesh);
    z.meshes[lod] = mesh;
    return mesh;
  }

  function uploadZoneForLod(z, lod) {
    const m = z.meshes[lod];
    if (m && !z.uploaded[lod]) {
      if (gpuUploader) gpuUploader.uploadGeometry(m.geometry);
      z.uploaded[lod] = true;
    }
  }

  function makeStreamerForLod(lod) {
    const proxyZones = zones.map((z) => ({
      zone: z,
      sCenter: z.sCenter,
      halfS: z.halfS,
      sphere: z.sphere,
      streamState: z.uploaded[lod] ? 2 : z.meshes[lod] ? 1 : 0,
    }));
    return createZoneStreamer({
      zones: proxyZones,
      buildZone: (pz) => buildZoneForLod(pz.zone, lod),
      uploadZone: (pz) => uploadZoneForLod(pz.zone, lod),
      budgetMs: 1.5,
      maxOpsPerFrame: 2,
    });
  }

  const streamers = [null, null, null];
  function getStreamer(lod) {
    if (!streamers[lod]) streamers[lod] = makeStreamerForLod(lod);
    return streamers[lod];
  }

  const frustum = new THREE.Frustum();
  const projScreen = new THREE.Matrix4();

  let stCalls = 0, stTris = 0, stInst = 0, stChunksVis = 0;
  const stLod = [0, 0, 0];

  function hideAll() {
    for (let i = 0; i < zones.length; i++) {
      const ms = zones[i].meshes;
      if (ms[0]) ms[0].visible = false;
      if (ms[1]) ms[1].visible = false;
      if (ms[2]) ms[2].visible = false;
    }
    stCalls = 0; stTris = 0; stInst = 0; stChunksVis = 0;
    stLod[0] = 0; stLod[1] = 0; stLod[2] = 0;
  }

  function syncZoneVisibility() {
    const tier = FLOOD_TIERS[curQuality] || FLOOD_TIERS.high;
    const lod = tier.lod;
    for (let i = 0; i < zones.length; i++) {
      const ms = zones[i].meshes;
      for (let l = 0; l < 3; l++) {
        if (ms[l]) ms[l].visible = isActive && l === lod;
      }
    }
  }

  function prebuildAll() {
    if (!isActive || !zones.length) return;
    const tier = FLOOD_TIERS[curQuality] || FLOOD_TIERS.high;
    getStreamer(tier.lod).buildAll();
    if (gpuUploader && haloMesh) gpuUploader.uploadGeometry(haloMesh.geometry);
    syncZoneVisibility();
    dirty = false;
  }

  function setActive(flag) {
    const next = !!flag;
    if (next === isActive) return;
    isActive = next;
    root.visible = isActive;
    if (!isActive) hideAll();
    else prebuildAll();
  }

  function setQuality(q) {
    const next = FLOOD_TIERS[q] ? q : curQuality;
    if (next === curQuality) return;
    curQuality = next;
    if (isActive) prebuildAll();
    else dirty = true;
  }

  function update(_dt, cam) {
    if (!isActive || !cam || !zones.length) return;
    if (dirty) prebuildAll();
    const tier = FLOOD_TIERS[curQuality] || FLOOD_TIERS.high;
    const activeLod = tier.lod;

    cam.updateMatrixWorld();
    projScreen.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    frustum.setFromProjectionMatrix(projScreen);

    stCalls = 0; stTris = 0; stInst = 0; stChunksVis = 0;
    stLod[0] = 0; stLod[1] = 0; stLod[2] = 0;

    for (let i = 0; i < zones.length; i++) {
      const z = zones[i];
      const activeMesh = z.meshes[activeLod];
      if (activeMesh && activeMesh.visible && frustum.intersectsSphere(z.sphere)) {
        stChunksVis++;
        stCalls++;
        stInst += z.items.length;
        stTris += activeMesh.userData.kitTris;
        stLod[activeLod] += z.items.length;
      }
    }
    if (haloMesh) {
      stCalls += 1;
      stTris += placements.length * 2;
    }
  }

  function stats() {
    const lod = (FLOOD_TIERS[curQuality] || FLOOD_TIERS.high).lod;
    return {
      active: isActive,
      calls: stCalls,
      tris: stTris,
      shadowTris: 0,
      instances: stInst,
      instancesTotal: placements.length,
      chunksVisible: stChunksVis,
      chunksTotal: zones.length,
      lodCounts: [stLod[0], stLod[1], stLod[2]],
      quality: curQuality,
      streaming: streamers[lod] ? streamers[lod].stats() : { zonesTotal: zones.length, zonesBuilt: 0, zonesUploaded: 0, lastStepMs: 0 },
    };
  }

  function dispose() {
    for (let i = 0; i < disposables.length; i++) {
      if (disposables[i] && typeof disposables[i].dispose === 'function') disposables[i].dispose();
    }
    for (let i = 0; i < ownedGeos.length; i++) ownedGeos[i].dispose();
    root.removeFromParent();
  }

  return {
    group: root,
    placements,
    lampPositions,
    prebuildAll,
    update,
    setActive,
    setQuality,
    stats,
    dispose,
  };
}
