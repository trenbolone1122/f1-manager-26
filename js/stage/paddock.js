/**
 * High-detail procedural 3D Paddock assets for F1 Manager 26 Liveries views:
 *   1. Media Backdrop ('backdrop') — 4-chord box-truss portal with corner node plates,
 *      diagonals, steel baseplates & concrete ballast, tensioned step-and-repeat banner
 *      with metallic eyelets & ball-bungee cords, 4 overhead barn-door LED fixtures with
 *      C-clamps & cables, broadcast floor mat, weighted microphone stand with boom/flag,
 *      and low stanchion media barrier.
 *   2. Race Transporter ('transporter') — Articulated European COE tractor unit with
 *      sculpted grille, LED headlamps/DRLs, dual-stalk mirrors, framed tinted glass with
 *      wipers & cab interior, recessed entry steps, curved mudguards, cylindrical aluminum
 *      fuel tanks, articulated fifth wheel with coiled air suzie lines; double-deck race
 *      trailer with aerodynamic side skirts & belly lockers, pop-out awning cassette rail,
 *      crank-down landing gear, twin rear doors with 8 stainless hinges & 4 vertical locking
 *      bars, rear LED light clusters; real lathe-profiled treaded tyres, perforated alloy
 *      rims with 10 ventilation holes & instanced lug nuts across steer, twin-tyre drive,
 *      and twin rear trailer axles; full sharp team livery & partner branding.
 *   3. Hospitality Unit ('hospitality') — Two-storey architectural F1 motorhome pavilion
 *      with curtain-wall tinted reflective glass facade, anodized mullions/transoms & double
 *      glass entrance doors with tubular stainless handles; entrance steps with stainless
 *      handrails & greenery planters; deep warm-lit interior visible through glass (bar
 *      counter, backlit bottle shelf, stools, bistro tables, staircase, warm PointLights);
 *      cantilevered timber-decked upper terrace with glass balustrade, sculpted patio
 *      parasols & terrace furniture; bold cantilevered roof fascia with lit team signage.
 *
 * Original procedural geometry & textures generated at runtime. Zero external downloads.
 * Supports 'full' and 'phone' quality tiers with cached static geometries and instancing.
 */
import * as THREE from 'three';
import {
  getCarbonTextures,
  getBrushedMetalTextures,
  getDeckRubberTextures,
  getFabricTextures,
  getTruckTreadTextures,
  getTimberDeckTextures,
  createBeveledBox,
  createHollowFrame,
  createTubeSweep,
  matrixBetweenPoints,
  addInstanced,
  matTRS,
  createContactShadow,
  createCanvasPanel,
  disposeList,
} from './stage-kit.js';

const FONT = '"Barlow Condensed","DIN Alternate","Arial Narrow",sans-serif';

function hexColor(hex) {
  return new THREE.Color(hex || '#222630');
}

function inkOnHex(hex) {
  const c = new THREE.Color(hex || '#222630');
  const lum = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  return lum > 0.42 ? '#11141c' : '#f4f7fc';
}

// ============================================================================
// CACHED PROCEDURAL GEOMETRY POOLS (per tier: 'full' | 'phone')
// ============================================================================
const _paddockGeoCache = {
  backdrop: new Map(),
  transporter: new Map(),
  hospitality: new Map(),
};

// ----------------------------------------------------------------------------
// Helper: Lathe-profiled commercial truck tyre with realistic crown & sidewall
// ----------------------------------------------------------------------------
function buildTruckTyreGeo(outerR, rimR, width, tier) {
  const hw = width * 0.5;
  const rSh = outerR - 0.035;
  const rSw = rimR + (outerR - rimR) * 0.48;
  const pts = [
    new THREE.Vector2(rimR, -hw * 0.86),
    new THREE.Vector2(rimR + 0.018, -hw * 0.94),
    new THREE.Vector2(rSw, -hw * 1.03),
    new THREE.Vector2(rSh, -hw * 0.98),
    new THREE.Vector2(outerR - 0.008, -hw * 0.84),
    new THREE.Vector2(outerR, -hw * 0.62),
    new THREE.Vector2(outerR, hw * 0.62),
    new THREE.Vector2(outerR - 0.008, hw * 0.84),
    new THREE.Vector2(rSh, hw * 0.98),
    new THREE.Vector2(rSw, hw * 1.03),
    new THREE.Vector2(rimR + 0.018, hw * 0.94),
    new THREE.Vector2(rimR, hw * 0.86),
  ];
  const radialSegs = tier === 'phone' ? 22 : 34;
  const geo = new THREE.LatheGeometry(pts, radialSegs);
  // Swap Lathe UVs (u=angle, v=profile) -> (u=profile width, v=circumference) so tread grooves run circumferentially!
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i);
    const v = uv.getY(i);
    uv.setXY(i, v, u);
  }
  uv.needsUpdate = true;
  // Rotate so wheel axis is Z (matching standard truck side orientation)
  geo.rotateX(Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

// ----------------------------------------------------------------------------
// Helper: Perforated commercial alloy wheel disc with 10 true cut-out vent holes
// ----------------------------------------------------------------------------
function buildPerforatedRimDiscGeo(rimR, hubR, thickness, holeCount, tier) {
  const s = new THREE.Shape();
  s.absarc(0, 0, rimR, 0, Math.PI * 2, false);

  // Center axle bore
  const bore = new THREE.Path();
  bore.absarc(0, 0, hubR * 0.62, 0, Math.PI * 2, true);
  s.holes.push(bore);

  // Real radial ventilation holes punched through the alloy face!
  const ringR = (rimR + hubR) * 0.53;
  const holeR = Math.min((rimR - hubR) * 0.25, (Math.PI * ringR / holeCount) * 0.48);
  for (let i = 0; i < holeCount; i++) {
    const a = (i / holeCount) * Math.PI * 2;
    const cx = Math.cos(a) * ringR;
    const cy = Math.sin(a) * ringR;
    const h = new THREE.Path();
    h.absarc(cx, cy, holeR, 0, Math.PI * 2, true);
    s.holes.push(h);
  }

  const geo = new THREE.ExtrudeGeometry(s, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: 0.008,
    bevelSize: 0.006,
    bevelSegments: tier === 'phone' ? 1 : 2,
    curveSegments: tier === 'phone' ? 12 : 18,
  });
  geo.translate(0, 0, -thickness * 0.5);
  geo.computeVertexNormals();
  return geo;
}

// ----------------------------------------------------------------------------
// Helper: Curved wheel-arch mudguard shell
// ----------------------------------------------------------------------------
function buildMudguardGeo(radius, width, thickness, arcStart, arcLen, tier) {
  const segs = tier === 'phone' ? 12 : 20;
  const s = new THREE.Shape();
  for (let i = 0; i <= segs; i++) {
    const a = arcStart + (i / segs) * arcLen;
    const x = Math.cos(a) * (radius + thickness);
    const y = Math.sin(a) * (radius + thickness);
    if (i === 0) s.moveTo(x, y);
    else s.lineTo(x, y);
  }
  for (let i = segs; i >= 0; i--) {
    const a = arcStart + (i / segs) * arcLen;
    s.lineTo(Math.cos(a) * radius, Math.sin(a) * radius);
  }
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, {
    depth: width,
    bevelEnabled: true,
    bevelThickness: 0.006,
    bevelSize: 0.005,
    bevelSegments: 1,
  });
  geo.translate(0, 0, -width * 0.5);
  geo.computeVertexNormals();
  return geo;
}

// ----------------------------------------------------------------------------
// Helper: Sculpted European COE tractor cab side profile
// ----------------------------------------------------------------------------
function buildTractorCabGeo(tier) {
  const s = new THREE.Shape();
  // Local coordinates: x=0 rear wall -> x=1.78 front nose; y=0 lower sill -> y=2.04 roof crown
  s.moveTo(0.0, 0.08);
  s.lineTo(1.66, 0.08);
  s.quadraticCurveTo(1.78, 0.09, 1.78, 0.22);
  s.lineTo(1.76, 1.04); // vertical aero grille nose
  s.quadraticCurveTo(1.75, 1.18, 1.70, 1.28); // lower windshield cowl
  s.lineTo(1.56, 1.88); // raked windshield A-pillar
  s.quadraticCurveTo(1.50, 2.04, 1.30, 2.05); // sculpted roof brow
  s.lineTo(0.10, 2.05);
  s.quadraticCurveTo(0.0, 2.05, 0.0, 1.94);
  s.closePath();

  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 1.46,
    bevelEnabled: true,
    bevelThickness: 0.055,
    bevelSize: 0.05,
    bevelSegments: tier === 'phone' ? 2 : 3,
    curveSegments: tier === 'phone' ? 8 : 14,
  });
  geo.translate(0, 0, -0.73);
  geo.computeVertexNormals();
  return geo;
}

// ----------------------------------------------------------------------------
// Helper: Swept cab roof aerodynamic deflector
// ----------------------------------------------------------------------------
function buildCabRoofDeflectorGeo(tier) {
  const s = new THREE.Shape();
  s.moveTo(0.0, 0.0);
  s.lineTo(1.36, 0.0);
  s.bezierCurveTo(0.95, 0.26, 0.45, 0.44, 0.0, 0.50);
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 1.36,
    bevelEnabled: true,
    bevelThickness: 0.035,
    bevelSize: 0.03,
    bevelSegments: tier === 'phone' ? 1 : 2,
    curveSegments: tier === 'phone' ? 8 : 14,
  });
  geo.translate(0, 0, -0.68);
  geo.computeVertexNormals();
  return geo;
}

// ----------------------------------------------------------------------------
// Helper: Double-deck race trailer contoured shell
// ----------------------------------------------------------------------------
function buildTrailerBodyGeo(length, height, depth, tier) {
  const hl = length * 0.5;
  const r = 0.09;
  const s = new THREE.Shape();
  s.moveTo(-hl, 0);
  s.lineTo(hl, 0);
  s.lineTo(hl, height - r);
  s.quadraticCurveTo(hl, height, hl - r, height);
  s.lineTo(-hl + r, height);
  s.quadraticCurveTo(-hl, height, -hl, height - r);
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.035,
    bevelSize: 0.03,
    bevelSegments: tier === 'phone' ? 1 : 2,
    curveSegments: 8,
  });
  geo.translate(0, 0, -depth * 0.5);
  geo.computeVertexNormals();
  return geo;
}

// ----------------------------------------------------------------------------
// Helper: Sculpted 8-panel architectural patio parasol canopy
// ----------------------------------------------------------------------------
function buildParasolCanopyGeo(radius, height) {
  // Lathe with 8 radial segments produces crisp architectural octagonal fabric panels
  const pts = [
    new THREE.Vector2(0.01, height),
    new THREE.Vector2(radius * 0.14, height * 0.88),
    new THREE.Vector2(radius * 0.52, height * 0.52),
    new THREE.Vector2(radius * 0.92, height * 0.14),
    new THREE.Vector2(radius, 0.0),
    new THREE.Vector2(radius * 0.985, -0.045), // crisp perimeter valance drop
  ];
  const geo = new THREE.LatheGeometry(pts, 8);
  geo.computeVertexNormals();
  return geo;
}

// ----------------------------------------------------------------------------
// Helper: Build coiled pneumatic suzie hose curve between cab and trailer
// ----------------------------------------------------------------------------
function buildSuzieCoilGeo(x0, y0, z0, x1, y1, z1, coils, coilR, tubeR, tier) {
  const pts = [];
  const steps = tier === 'phone' ? coils * 8 : coils * 12;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const baseX = x0 + (x1 - x0) * t;
    const sag = Math.sin(t * Math.PI) * 0.24;
    const baseY = y0 + (y1 - y0) * t - sag;
    const baseZ = z0 + (z1 - z0) * t;
    // Fade coil radius cleanly at both connector ends
    const env = Math.sin(t * Math.PI);
    const a = t * coils * Math.PI * 2;
    const dy = Math.sin(a) * coilR * env;
    const dz = Math.cos(a) * coilR * env;
    pts.push([baseX, baseY + dy, baseZ + dz]);
  }
  return createTubeSweep(pts, tubeR, tier === 'phone' ? 42 : 76, tier === 'phone' ? 5 : 6, false);
}

// ============================================================================
// 1. MEDIA BACKDROP BUILDER
// ============================================================================
function getBackdropGeos(tier) {
  if (_paddockGeoCache.backdrop.has(tier)) return _paddockGeoCache.backdrop.get(tier);
  const seg = tier === 'phone' ? 6 : 10;
  const bs = tier === 'phone' ? 1 : 2;
  const geos = {
    unitCyl: new THREE.CylinderGeometry(1, 1, 1, seg),
    spigotCollar: new THREE.CylinderGeometry(0.025, 0.025, 0.048, seg),
    nodeCube: createBeveledBox(0.275, 0.275, 0.275, 0.018, 0.008, bs),
    nodePlate: createBeveledBox(0.245, 0.245, 0.022, 0.012, 0.004, 1),
    boltHex: new THREE.CylinderGeometry(0.009, 0.009, 0.014, 6),
    basePlate: createBeveledBox(0.68, 0.036, 0.88, 0.024, 0.008, bs),
    levelFoot: new THREE.CylinderGeometry(0.032, 0.038, 0.026, 10),
    ballastBlock: createBeveledBox(0.56, 0.145, 0.34, 0.018, 0.010, bs),
    ballastGrip: createBeveledBox(0.18, 0.038, 0.352, 0.008, 0.004, 1),
    ballastStrap: createBeveledBox(0.055, 0.32, 0.365, 0.006, 0.003, 1),
    bannerHemFrame: createHollowFrame(4.24, 2.30, 0.058, 0.022, 0.004, 1),
    bannerBack: new THREE.BoxGeometry(4.18, 2.24, 0.012),
    eyeletRing: new THREE.TorusGeometry(0.017, 0.0055, 7, 14),
    bungeeBall: new THREE.SphereGeometry(0.015, 8, 6),
    // Overhead LED Fresnel lights with C-clamps, yoke, finned housing & 4 barn doors
    clampBody: createBeveledBox(0.055, 0.068, 0.055, 0.008, 0.004, 1),
    clampArm: new THREE.CylinderGeometry(0.015, 0.015, 0.56, seg),
    lampYokeSide: createBeveledBox(0.014, 0.14, 0.024, 0.004, 0.002, 1),
    lampYokeTop: createBeveledBox(0.28, 0.018, 0.026, 0.004, 0.002, 1),
    lampBody: createBeveledBox(0.26, 0.14, 0.175, 0.014, 0.007, bs),
    lampFin: createBeveledBox(0.24, 0.009, 0.155, 0.003, 0.002, 1),
    lampLens: new THREE.PlaneGeometry(0.21, 0.10),
    barnHoriz: createBeveledBox(0.245, 0.082, 0.009, 0.004, 0.002, 1),
    barnVert: createBeveledBox(0.075, 0.135, 0.009, 0.004, 0.002, 1),
    lampCable: createTubeSweep([
      [0, -0.01, -0.07],
      [0.04, -0.08, -0.20],
      [0.03, -0.02, -0.38],
      [0.0, 0.04, -0.50],
    ], 0.0065, 14, 6, false),
    // Broadcast floor mat with bevelled rubber ramp edges
    matMain: createBeveledBox(4.86, 0.028, 1.62, 0.035, 0.012, bs),
    matTrim: createBeveledBox(4.64, 0.008, 0.035, 0.004, 0.002, 1),
    matMarkBar: createBeveledBox(0.42, 0.005, 0.035, 0.004, 0.001, 1),
    // Broadcast microphone stand
    micBase: new THREE.CylinderGeometry(0.145, 0.165, 0.032, tier === 'phone' ? 16 : 24),
    micStemLower: new THREE.CylinderGeometry(0.014, 0.016, 0.74, seg),
    micClutch: new THREE.CylinderGeometry(0.024, 0.024, 0.056, 10),
    micStemUpper: new THREE.CylinderGeometry(0.010, 0.010, 0.44, seg),
    micBoom: new THREE.CylinderGeometry(0.008, 0.008, 0.52, seg),
    micCounterwt: new THREE.CylinderGeometry(0.022, 0.022, 0.045, 10),
    micShockRing: new THREE.TorusGeometry(0.028, 0.0045, 7, 14),
    micBody: new THREE.CylinderGeometry(0.015, 0.013, 0.13, 10),
    micCapsule: new THREE.SphereGeometry(0.021, 12, 10),
    micFlagBox: createBeveledBox(0.084, 0.074, 0.084, 0.008, 0.003, 1),
    micCable: createTubeSweep([
      [0.02, 1.18, 0.08],
      [0.04, 0.96, 0.02],
      [0.03, 0.52, -0.02],
      [0.04, 0.10, 0.02],
      [0.16, 0.02, -0.14],
      [0.32, 0.02, -0.34],
    ], 0.0055, 20, 6, false),
    // Low media stanchion barrier
    stBase: new THREE.CylinderGeometry(0.125, 0.145, 0.028, tier === 'phone' ? 14 : 20),
    stBaseRing: new THREE.TorusGeometry(0.138, 0.008, 6, 18),
    stPost: new THREE.CylinderGeometry(0.026, 0.028, 0.82, tier === 'phone' ? 10 : 14),
    stCap: new THREE.CylinderGeometry(0.030, 0.030, 0.045, 12),
    stBeltBox: createBeveledBox(0.012, 0.055, 1.0, 0.002, 0.001, 1),
  };
  geos.clampArm.rotateX(Math.PI / 2);
  geos.micBoom.rotateZ(Math.PI / 2);
  geos.micCounterwt.rotateZ(Math.PI / 2);
  geos.stBaseRing.rotateX(Math.PI / 2);
  _paddockGeoCache.backdrop.set(tier, geos);
  return geos;
}

/**
 * Helper to collect instanced strut matrices for a 4-chord aluminum box-truss span
 * oriented along local Y (length L, centered at origin) then transformed by `xform`.
 */
function appendBoxTrussMatrices(chordOut, diagOut, collarOut, length, width, chordR, diagR, xform) {
  const hw = width * 0.5;
  const nBays = Math.max(4, Math.round(length / (width * 1.05)));
  const bayH = length / nBays;
  const _m = new THREE.Matrix4();

  const pushStrut = (arr, ax, ay, az, bx, by, bz, r) => {
    const m = matrixBetweenPoints(ax, ay, az, bx, by, bz, r);
    if (!m) return;
    arr.push(_m.copy(xform).multiply(m).clone());
  };

  // 4 longitudinal main chords + end spigot collars
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      pushStrut(chordOut, sx * hw, -length * 0.5, sz * hw, sx * hw, length * 0.5, sz * hw, chordR);
      if (collarOut) {
        for (const ey of [-length * 0.5 + 0.03, length * 0.5 - 0.03]) {
          collarOut.push(_m.copy(xform).multiply(matTRS(sx * hw, ey, sz * hw)).clone());
        }
      }
    }
  }

  // Full 4-sided zigzag diagonals + horizontal end rungs
  for (let i = 0; i < nBays; i++) {
    const y0 = -length * 0.5 + i * bayH;
    const y1 = y0 + bayH;
    const flip = (i % 2 === 0);
    // Front & back faces (Z = ±hw)
    for (const sz of [-1, 1]) {
      if (flip) pushStrut(diagOut, -hw, y0, sz * hw, hw, y1, sz * hw, diagR);
      else pushStrut(diagOut, hw, y0, sz * hw, -hw, y1, sz * hw, diagR);
      pushStrut(diagOut, -hw, y0, sz * hw, hw, y0, sz * hw, diagR);
    }
    // Left & right faces (X = ±hw)
    for (const sx of [-1, 1]) {
      if (flip) pushStrut(diagOut, sx * hw, y0, -hw, sx * hw, y1, hw, diagR);
      else pushStrut(diagOut, sx * hw, y0, hw, sx * hw, y1, -hw, diagR);
      pushStrut(diagOut, sx * hw, y0, -hw, sx * hw, y0, hw, diagR);
    }
  }
  // Top closing rungs
  const yTop = length * 0.5;
  for (const sz of [-1, 1]) pushStrut(diagOut, -hw, yTop, sz * hw, hw, yTop, sz * hw, diagR);
  for (const sx of [-1, 1]) pushStrut(diagOut, sx * hw, yTop, -hw, sx * hw, yTop, hw, diagR);
}

function buildMediaBackdrop(params) {
  const { tv, slots, wear, look, tier, helpers } = params;
  const { drawBrandWithLook, drawTeamMark, drawWebBand } = helpers;
  const geos = getBackdropGeos(tier);
  const owned = [];
  const root = new THREE.Group();

  // Contact shadow disc
  const shadow = createContactShadow(6.8, 3.6, 0.76);
  shadow.position.set(0, 0.003, 0.35);
  root.add(shadow);
  owned.push(shadow);

  // Shared PBR material textures
  const brushed = getBrushedMetalTextures(2, 2);
  const fabric = getFabricTextures(4, 3);
  const darkMetal = new THREE.MeshStandardMaterial({
    color: 0x1a1e26, roughness: 0.42, metalness: 0.72,
  });
  const aluTruss = new THREE.MeshStandardMaterial({
    color: 0xc8d0dc, roughness: 0.26, metalness: 0.88,
    roughnessMap: brushed.roughnessMap, bumpMap: brushed.bumpMap, bumpScale: 0.004,
  });
  const chromeMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f2, roughness: 0.14, metalness: 0.95,
  });
  const concreteMat = new THREE.MeshStandardMaterial({
    color: 0x3b3f48, roughness: 0.92, metalness: 0.04,
    bumpMap: fabric.bumpMap, bumpScale: 0.012,
  });
  const rubberMat = new THREE.MeshStandardMaterial({
    color: 0x15171d, roughness: 0.88, metalness: 0.04,
  });
  const matCarpetMat = new THREE.MeshStandardMaterial({
    color: 0x191c24, roughness: 0.92, metalness: 0.02,
    bumpMap: fabric.bumpMap, bumpScale: 0.008,
  });
  const teamTrimMat = new THREE.MeshStandardMaterial({
    color: hexColor(wear.body), roughness: 0.34, metalness: 0.16,
  });
  const teamBeltMat = new THREE.MeshStandardMaterial({
    color: hexColor(wear.body), roughness: 0.74, metalness: 0.04,
    bumpMap: fabric.bumpMap, bumpScale: 0.005,
  });
  const teamAccentMat = new THREE.MeshStandardMaterial({
    color: hexColor(wear.trim), roughness: 0.32, metalness: 0.22,
  });
  const ledLensMat = new THREE.MeshBasicMaterial({ color: 0xfff8ec });
  const micMeshMat = new THREE.MeshStandardMaterial({
    color: 0x9fa7b5, roughness: 0.35, metalness: 0.82,
    bumpMap: fabric.bumpMap, bumpScale: 0.014,
  });
  owned.push(
    darkMetal, aluTruss, chromeMat, concreteMat, rubberMat, matCarpetMat,
    teamTrimMat, teamBeltMat, teamAccentMat, ledLensMat, micMeshMat
  );

  // --------------------------------------------------------------------------
  // 1. 4-Chord Box-Truss Portal Frame (Left Tower, Right Tower, Overhead Span)
  //    All chords, diagonals, rungs & spigot collars batched into 3 InstancedMeshes!
  // --------------------------------------------------------------------------
  const trussW = 0.23;
  const towerX = 2.38;
  const towerH = 2.74;
  const topY = 2.88;
  const chordMats = [];
  const diagMats = [];
  const collarMats = [];

  appendBoxTrussMatrices(
    chordMats, diagMats, collarMats, towerH, trussW, 0.0165, 0.009,
    matTRS(-towerX, 0.04 + towerH * 0.5, 0)
  );
  appendBoxTrussMatrices(
    chordMats, diagMats, collarMats, towerH, trussW, 0.0165, 0.009,
    matTRS(towerX, 0.04 + towerH * 0.5, 0)
  );
  appendBoxTrussMatrices(
    chordMats, diagMats, collarMats, towerX * 2 - 0.28, trussW, 0.0165, 0.009,
    matTRS(0, topY, 0, 0, 0, Math.PI / 2)
  );

  addInstanced(root, geos.unitCyl, aluTruss, chordMats);
  addInstanced(root, geos.unitCyl, aluTruss, diagMats);
  addInstanced(root, geos.spigotCollar, chromeMat, collarMats);

  // Machined 6-way corner cube node blocks with bolted node plates & coupling pins
  const boltMats = [];
  for (const sx of [-1, 1]) {
    const cx = sx * towerX;
    const cube = new THREE.Mesh(geos.nodeCube, aluTruss);
    cube.position.set(cx, topY, 0);
    root.add(cube);

    // Front & side bolted truss node plates
    const pFront = new THREE.Mesh(geos.nodePlate, darkMetal);
    pFront.position.set(cx, topY, 0.135);
    root.add(pFront);
    const pSide = new THREE.Mesh(geos.nodePlate, darkMetal);
    pSide.position.set(cx + sx * 0.135, topY, 0);
    pSide.rotation.y = Math.PI / 2;
    root.add(pSide);
    for (const bx of [-0.088, 0.088]) {
      for (const by of [-0.088, 0.088]) {
        boltMats.push(matTRS(cx + bx, topY + by, 0.148, Math.PI / 2, 0, 0));
      }
    }

    // Heavy steel baseplate + 4 corner leveling feet + 2 stacked concrete ballast weights + tie-down straps
    const bp = new THREE.Mesh(geos.basePlate, darkMetal);
    bp.position.set(cx, 0.032, -0.06);
    root.add(bp);
    for (const fx of [-0.27, 0.27]) {
      for (const fz of [-0.36, 0.36]) {
        const ft = new THREE.Mesh(geos.levelFoot, rubberMat);
        ft.position.set(cx + fx, 0.013, -0.06 + fz);
        root.add(ft);
        boltMats.push(matTRS(cx + fx, 0.054, -0.06 + fz));
      }
    }
    // 2 stacked interlocking concrete ballast blocks seated behind/outer side of the truss tower
    for (let bi = 0; bi < 2; bi++) {
      const by = 0.125 + bi * 0.152;
      const blk = new THREE.Mesh(geos.ballastBlock, concreteMat);
      blk.position.set(cx + sx * 0.08, by, -0.24);
      root.add(blk);
      const grip = new THREE.Mesh(geos.ballastGrip, darkMetal);
      grip.position.set(cx + sx * 0.08, by + 0.035, -0.24);
      root.add(grip);
    }
    // Dual ratchet tie-down straps securing ballast to baseplate
    for (const stx of [-0.17, 0.17]) {
      const strap = new THREE.Mesh(geos.ballastStrap, teamTrimMat);
      strap.position.set(cx + sx * 0.08 + stx, 0.21, -0.24);
      root.add(strap);
    }
  }
  addInstanced(root, geos.boltHex, chromeMat, boltMats);

  // --------------------------------------------------------------------------
  // 2. Tensioned Printed Media Banner + Eyelets + Elastic Ball-Bungee Cords
  // --------------------------------------------------------------------------
  const bw = 4.14;
  const bh = 2.24;
  const bannerY = 1.48;
  const bannerZ = 0.032;

  // Perimeter welded vinyl hem frame + matte dark rear backing
  const hem = new THREE.Mesh(geos.bannerHemFrame, darkMetal);
  hem.position.set(0, bannerY, bannerZ - 0.008);
  root.add(hem);
  const back = new THREE.Mesh(geos.bannerBack, rubberMat);
  back.position.set(0, bannerY, bannerZ - 0.016);
  root.add(back);

  // High-res 1:1 square-texel printed matte fabric banner ('backdrop' spot)
  const bannerPW = tier === 'phone' ? 960 : 1536;
  const bannerPH = Math.round(bannerPW * (bh / bw));
  const spotMesh = createCanvasPanel(bw, bh, (c, pw, ph) => {
    const bg = wear.body;
    c.fillStyle = bg;
    c.fillRect(0, 0, pw, ph);

    // Subtle overhead LED Fresnel studio light falloff across matte tensioned fabric
    const wash = c.createLinearGradient(0, 0, 0, ph);
    wash.addColorStop(0, 'rgba(255,255,255,0.12)');
    wash.addColorStop(0.35, 'rgba(255,255,255,0.02)');
    wash.addColorStop(0.78, 'rgba(0,0,0,0.06)');
    wash.addColorStop(1, 'rgba(0,0,0,0.18)');
    c.fillStyle = wash;
    c.fillRect(0, 0, pw, ph);

    // Subtle fabric tension edge vignette near perimeter hem
    c.strokeStyle = 'rgba(0,0,0,0.22)';
    c.lineWidth = Math.max(8, Math.round(ph * 0.02));
    c.strokeRect(0, 0, pw, ph);

    // Top team web stripe & bottom accent rail
    if (look && look.web) {
      drawWebBand(c, look, 0, Math.round(ph * 0.022), pw, Math.round(ph * 0.044), 0);
    }
    c.fillStyle = wear.trim;
    c.fillRect(0, ph - Math.round(ph * 0.036), pw, Math.round(ph * 0.036));
    c.fillStyle = wear.side;
    c.fillRect(0, ph - Math.round(ph * 0.056), pw, Math.round(ph * 0.020));

    // Staggered 4 x 3 step-and-repeat sponsor & team crest layout (exact square pixels!)
    const cols = 4;
    const rows = 3;
    const padX = Math.round(pw * 0.045);
    const padTop = Math.round(ph * 0.09);
    const padBot = Math.round(ph * 0.095);
    const cw = (pw - padX * 2) / cols;
    const ch = (ph - padTop - padBot) / rows;

    for (let r = 0; r < rows; r++) {
      for (let col = 0; col < cols; col++) {
        const stagger = (r % 2 === 0 ? -0.07 : 0.07) * cw;
        const cx = padX + (col + 0.5) * cw + stagger;
        const cy = padTop + (r + 0.5) * ch;
        if ((r + col) % 2 === 0 && slots.backdrop) {
          drawBrandWithLook(c, tv, look, slots.backdrop, cx, cy, cw * 0.78, ch * 0.58, {
            hc: ch * 0.66,
            surface: bg,
          });
        } else {
          drawTeamMark(c, tv, cx, cy, cw * 0.62, ch * 0.54, bg);
        }
      }
    }
  }, {
    pw: bannerPW,
    ph: bannerPH,
    roughness: 0.78,
    metalness: 0.04,
  });
  spotMesh.position.set(0, bannerY, bannerZ);
  root.add(spotMesh);
  owned.push(spotMesh);

  // Instanced metallic grommet eyelets + stretched rubber bungee cords + toggle balls
  const eyeletMats = [];
  const bungeeCordMats = [];
  const bungeeBallMats = [];

  const innerChordTopY = topY - trussW * 0.5;
  const innerChordBotY = 0.20;
  const innerChordSideX = towerX - trussW * 0.5;
  const bungeeZ = 0.075;
  const nTopEye = tier === 'phone' ? 9 : 13;
  const nSideEye = tier === 'phone' ? 5 : 7;

  // Top & bottom edges
  for (let i = 0; i < nTopEye; i++) {
    const t = (i + 0.5) / nTopEye;
    const ex = -bw * 0.485 + t * bw * 0.97;
    // Top eyelet + bungee up to overhead truss front-bottom chord
    const topEY = bannerY + bh * 0.5 + 0.008;
    eyeletMats.push(matTRS(ex, topEY, bannerZ + 0.006));
    const bmTop = matrixBetweenPoints(ex, topEY, bannerZ + 0.006, ex, innerChordTopY, bungeeZ, 0.0055);
    if (bmTop) bungeeCordMats.push(bmTop);
    bungeeBallMats.push(matTRS(ex, topEY + (innerChordTopY - topEY) * 0.46, (bannerZ + bungeeZ) * 0.5 + 0.012));

    // Bottom eyelet + bungee down to lower tension rail
    const botEY = bannerY - bh * 0.5 - 0.008;
    eyeletMats.push(matTRS(ex, botEY, bannerZ + 0.006));
    const bmBot = matrixBetweenPoints(ex, botEY, bannerZ + 0.006, ex, innerChordBotY, 0.04, 0.0055);
    if (bmBot) bungeeCordMats.push(bmBot);
    bungeeBallMats.push(matTRS(ex, botEY - (botEY - innerChordBotY) * 0.45, bannerZ + 0.015));
  }

  // Left & right vertical edges
  for (let i = 0; i < nSideEye; i++) {
    const t = (i + 0.5) / nSideEye;
    const ey = bannerY - bh * 0.47 + t * bh * 0.94;
    for (const sx of [-1, 1]) {
      const ex = sx * (bw * 0.5 + 0.008);
      eyeletMats.push(matTRS(ex, ey, bannerZ + 0.006));
      const bmSide = matrixBetweenPoints(ex, ey, bannerZ + 0.006, sx * innerChordSideX, ey, bungeeZ, 0.0055);
      if (bmSide) bungeeCordMats.push(bmSide);
      bungeeBallMats.push(matTRS(ex + sx * (innerChordSideX - Math.abs(ex)) * 0.45, ey, (bannerZ + bungeeZ) * 0.5 + 0.012));
    }
  }

  // Lower horizontal tension bar connecting the two towers so bottom bungees visibly tie onto aluminum pipe!
  const lowerBarMat = matrixBetweenPoints(-towerX + 0.12, innerChordBotY, 0.04, towerX - 0.12, innerChordBotY, 0.04, 0.014);
  if (lowerBarMat) addInstanced(root, geos.unitCyl, aluTruss, [lowerBarMat]);

  addInstanced(root, geos.eyeletRing, chromeMat, eyeletMats);
  addInstanced(root, geos.unitCyl, rubberMat, bungeeCordMats);
  addInstanced(root, geos.bungeeBall, rubberMat, bungeeBallMats);

  // --------------------------------------------------------------------------
  // 3. 4 Overhead Studio LED Fresnel Wash Fixtures with C-Clamps & Barn Doors
  // --------------------------------------------------------------------------
  for (const lx of [-1.52, -0.52, 0.52, 1.52]) {
    const fix = new THREE.Group();
    fix.position.set(lx, topY + trussW * 0.5 + 0.02, 0.115);

    // Truss C-clamp + forward boom arm
    const clamp = new THREE.Mesh(geos.clampBody, darkMetal);
    fix.add(clamp);
    const arm = new THREE.Mesh(geos.clampArm, darkMetal);
    arm.position.set(0, 0.01, 0.27);
    fix.add(arm);

    // Tilted fixture head with U-yoke, cooling fins, glowing Fresnel lens & 4 hinged barn doors
    const head = new THREE.Group();
    head.position.set(0, -0.06, 0.53);
    head.rotation.x = 0.58;

    const yokeTop = new THREE.Mesh(geos.lampYokeTop, aluTruss);
    yokeTop.position.set(0, 0.075, 0);
    head.add(yokeTop);
    for (const sy of [-0.135, 0.135]) {
      const ys = new THREE.Mesh(geos.lampYokeSide, aluTruss);
      ys.position.set(sy, 0.01, 0);
      head.add(ys);
    }
    const body = new THREE.Mesh(geos.lampBody, darkMetal);
    head.add(body);
    for (let fi = -2; fi <= 2; fi++) {
      const fin = new THREE.Mesh(geos.lampFin, aluTruss);
      fin.position.set(0, fi * 0.024, -0.015);
      head.add(fin);
    }
    const lens = new THREE.Mesh(geos.lampLens, ledLensMat);
    lens.position.set(0, 0, 0.088);
    head.add(lens);

    // 4 angled barn-door flaps framing the lens
    const bdTop = new THREE.Mesh(geos.barnHoriz, darkMetal);
    bdTop.position.set(0, 0.082, 0.112);
    bdTop.rotation.x = -0.55;
    head.add(bdTop);
    const bdBot = new THREE.Mesh(geos.barnHoriz, darkMetal);
    bdBot.position.set(0, -0.082, 0.112);
    bdBot.rotation.x = 0.55;
    head.add(bdBot);
    for (const sb of [-1, 1]) {
      const bdv = new THREE.Mesh(geos.barnVert, darkMetal);
      bdv.position.set(sb * 0.138, 0, 0.112);
      bdv.rotation.y = sb * 0.58;
      head.add(bdv);
    }
    fix.add(head);

    // DMX / power jumper cable sweeping back to top truss
    const cable = new THREE.Mesh(geos.lampCable, rubberMat);
    cable.position.set(0, -0.03, 0.44);
    fix.add(cable);

    root.add(fix);
  }

  // --------------------------------------------------------------------------
  // 4. Broadcast Interview Floor Mat with Bevelled Edge & Broadcast Marks
  // --------------------------------------------------------------------------
  const matMesh = new THREE.Mesh(geos.matMain, matCarpetMat);
  matMesh.position.set(0, 0.015, 0.62);
  root.add(matMesh);
  // Crisp team accent trim along front lip of interview mat
  const matFrontTrim = new THREE.Mesh(geos.matTrim, teamTrimMat);
  matFrontTrim.position.set(0, 0.030, 1.38);
  root.add(matFrontTrim);
  const matAccentTrim = new THREE.Mesh(geos.matTrim, teamAccentMat);
  matAccentTrim.position.set(0, 0.030, 1.33);
  root.add(matAccentTrim);
  // Subtle broadcast talent T-mark centered on mat
  const tHoriz = new THREE.Mesh(geos.matMarkBar, aluTruss);
  tHoriz.position.set(0, 0.031, 0.86);
  root.add(tHoriz);

  // --------------------------------------------------------------------------
  // 5. Broadcast Microphone Stand with Boom Arm, Shock Mount & Team Mic Flag
  // --------------------------------------------------------------------------
  const micGrp = new THREE.Group();
  micGrp.position.set(1.66, 0.030, 1.06);
  micGrp.rotation.y = -0.30;

  const mBase = new THREE.Mesh(geos.micBase, darkMetal);
  mBase.position.y = 0.016;
  micGrp.add(mBase);
  const mStemL = new THREE.Mesh(geos.micStemLower, darkMetal);
  mStemL.position.y = 0.39;
  micGrp.add(mStemL);
  const mClutch = new THREE.Mesh(geos.micClutch, chromeMat);
  mClutch.position.y = 0.76;
  micGrp.add(mClutch);
  const mStemU = new THREE.Mesh(geos.micStemUpper, chromeMat);
  mStemU.position.y = 0.99;
  micGrp.add(mStemU);

  // Boom pivot clutch & tilted boom arm reaching cleanly inward without blocking central shields
  const boomPivot = new THREE.Group();
  boomPivot.position.set(0, 1.21, 0);
  boomPivot.rotation.z = 0.28;
  const pivotKnob = new THREE.Mesh(geos.micClutch, darkMetal);
  pivotKnob.rotation.x = Math.PI / 2;
  boomPivot.add(pivotKnob);
  const boomArm = new THREE.Mesh(geos.micBoom, darkMetal);
  boomArm.position.x = -0.14;
  boomPivot.add(boomArm);
  const cwt = new THREE.Mesh(geos.micCounterwt, darkMetal);
  cwt.position.x = 0.14;
  boomPivot.add(cwt);

  // Shock mount + microphone + team-branded broadcast mic flag
  const micHead = new THREE.Group();
  micHead.position.set(-0.39, 0.01, 0);
  micHead.rotation.z = -0.50;
  const shock = new THREE.Mesh(geos.micShockRing, darkMetal);
  shock.position.y = 0.02;
  micHead.add(shock);
  const mBody = new THREE.Mesh(geos.micBody, darkMetal);
  mBody.position.y = 0.07;
  micHead.add(mBody);
  const mCap = new THREE.Mesh(geos.micCapsule, micMeshMat);
  mCap.position.y = 0.145;
  micHead.add(mCap);

  // Branded team cube mic flag (front + left face painted for 3/4 readability)
  const flagCore = new THREE.Mesh(geos.micFlagBox, teamTrimMat);
  flagCore.position.y = 0.088;
  micHead.add(flagCore);
  const flagPanel = createCanvasPanel(0.072, 0.064, (c, pw, ph) => {
    c.fillStyle = wear.body;
    c.fillRect(0, 0, pw, ph);
    c.fillStyle = wear.trim;
    c.fillRect(0, ph - 10, pw, 10);
    drawTeamMark(c, tv, pw * 0.5, ph * 0.45, pw * 0.72, ph * 0.66, wear.body);
  }, { pw: 128, ph: 112, roughness: 0.35 });
  flagPanel.position.set(0, 0.088, 0.044);
  micHead.add(flagPanel);
  owned.push(flagPanel);
  boomPivot.add(micHead);
  micGrp.add(boomPivot);

  const micCab = new THREE.Mesh(geos.micCable, rubberMat);
  micGrp.add(micCab);
  root.add(micGrp);

  // --------------------------------------------------------------------------
  // 6. Low Stanchion Media Crowd Barrier (Front-Left Pen Barrier)
  // --------------------------------------------------------------------------
  const barrierPosts = [
    [-2.06, 1.24],
    [-1.18, 1.24],
    [-2.06, 0.52],
  ];
  for (const [px, pz] of barrierPosts) {
    const sb = new THREE.Mesh(geos.stBase, chromeMat);
    sb.position.set(px, 0.044, pz);
    root.add(sb);
    const sr = new THREE.Mesh(geos.stBaseRing, rubberMat);
    sr.position.set(px, 0.034, pz);
    root.add(sr);
    const sp = new THREE.Mesh(geos.stPost, chromeMat);
    sp.position.set(px, 0.45, pz);
    root.add(sp);
    const sc = new THREE.Mesh(geos.stCap, darkMetal);
    sc.position.set(px, 0.87, pz);
    root.add(sc);
  }
  // Taut team-colored retractable barrier belts linking the 3 posts
  const beltFront = new THREE.Mesh(geos.stBeltBox, teamBeltMat);
  beltFront.scale.set(1, 1, 0.84);
  beltFront.rotation.y = Math.PI / 2;
  beltFront.position.set(-1.62, 0.81, 1.24);
  root.add(beltFront);

  const beltSide = new THREE.Mesh(geos.stBeltBox, teamBeltMat);
  beltSide.scale.set(1, 1, 0.68);
  beltSide.position.set(-2.06, 0.81, 0.88);
  root.add(beltSide);

  // Right-side single chrome stanchion bookend balancing the microphone stand
  const rsb = new THREE.Mesh(geos.stBase, chromeMat);
  rsb.position.set(2.06, 0.044, 1.24);
  root.add(rsb);
  const rsr = new THREE.Mesh(geos.stBaseRing, rubberMat);
  rsr.position.set(2.06, 0.034, 1.24);
  root.add(rsr);
  const rsp = new THREE.Mesh(geos.stPost, chromeMat);
  rsp.position.set(2.06, 0.45, 1.24);
  root.add(rsp);
  const rsc = new THREE.Mesh(geos.stCap, darkMetal);
  rsc.position.set(2.06, 0.87, 1.24);
  root.add(rsc);

  return {
    root,
    spotMesh,
    sw: bw,
    sh: bh,
    spotId: 'backdrop',
    cameraPreset: {
      fov: 28,
      fitW: 5.55,
      fitH: 3.35,
      margin: 1.13,
      minDist: 6.4,
      camOffsetX: 1.05,
      camY: 1.54,
      target: [0, 1.40, 0.18],
    },
    dispose: () => disposeList(owned),
  };
}

// ============================================================================
// 2. ARTICULATED F1 RACE TRANSPORTER BUILDER
// ============================================================================
function getTransporterGeos(tier) {
  if (_paddockGeoCache.transporter.has(tier)) return _paddockGeoCache.transporter.get(tier);
  const seg = tier === 'phone' ? 8 : 14;
  const bs = tier === 'phone' ? 1 : 2;
  const geos = {
    // Trailer main shell & external hardware
    trailerBody: buildTrailerBodyGeo(5.88, 2.14, 1.54, tier),
    roofCornice: createBeveledBox(5.96, 0.075, 1.62, 0.014, 0.008, bs),
    awningCassette: createBeveledBox(5.78, 0.095, 0.105, 0.014, 0.006, bs),
    awningEndcap: createBeveledBox(0.06, 0.11, 0.125, 0.010, 0.005, 1),
    roofHvac: createBeveledBox(1.18, 0.14, 0.96, 0.045, 0.018, bs),
    // Side skirts & belly lockers (shortened cleanly ahead of landing gear so crank-down legs show!)
    sideSkirtLong: createBeveledBox(2.44, 0.44, 0.055, 0.014, 0.006, bs),
    sideSkirtRear: createBeveledBox(0.68, 0.44, 0.055, 0.014, 0.006, bs),
    lockerLatch: createBeveledBox(0.095, 0.045, 0.020, 0.005, 0.003, 1),
    sideMarker: createBeveledBox(0.095, 0.028, 0.018, 0.004, 0.002, 1),
    // Crank-down landing gear
    lgLegUpper: createBeveledBox(0.11, 0.44, 0.11, 0.010, 0.005, 1),
    lgLegLower: createBeveledBox(0.085, 0.30, 0.085, 0.008, 0.004, 1),
    lgFootPad: createBeveledBox(0.24, 0.036, 0.22, 0.012, 0.005, 1),
    lgCrossBar: new THREE.CylinderGeometry(0.022, 0.022, 1.14, 8),
    lgCrankArm: createBeveledBox(0.024, 0.16, 0.024, 0.004, 0.002, 1),
    // Rear doors, hinges, locking bars, handles, bumper & light clusters
    rearDoorPanel: createBeveledBox(0.044, 2.02, 0.72, 0.012, 0.005, bs),
    rearSeam: new THREE.BoxGeometry(0.054, 2.04, 0.026),
    rearHinge: createBeveledBox(0.052, 0.062, 0.18, 0.006, 0.003, 1),
    rearLockBar: new THREE.CylinderGeometry(0.016, 0.016, 1.98, 8),
    rearLockCam: createBeveledBox(0.048, 0.058, 0.048, 0.006, 0.003, 1),
    rearLockHandle: createBeveledBox(0.042, 0.034, 0.22, 0.006, 0.003, 1),
    rearBumper: createBeveledBox(0.15, 0.18, 1.58, 0.016, 0.008, bs),
    rearClusterBox: createBeveledBox(0.058, 0.115, 0.38, 0.010, 0.005, 1),
    rearLensSeg: createBeveledBox(0.026, 0.078, 0.10, 0.005, 0.002, 1),
    rearReflector: createBeveledBox(0.024, 0.082, 0.082, 0.004, 0.002, 1),
    // Tractor chassis, fifth wheel, fuel tanks, catwalk & mudguards
    chassisRail: createBeveledBox(3.62, 0.18, 0.11, 0.010, 0.005, 1),
    chassisCross: createBeveledBox(0.16, 0.14, 0.88, 0.008, 0.004, 1),
    catwalkDeck: createBeveledBox(0.86, 0.032, 1.12, 0.010, 0.004, 1),
    fifthWheelPlate: new THREE.CylinderGeometry(0.38, 0.36, 0.085, tier === 'phone' ? 14 : 20),
    fifthWheelSaddle: createBeveledBox(0.32, 0.16, 0.56, 0.015, 0.006, 1),
    kingpinApron: createBeveledBox(0.95, 0.075, 1.18, 0.014, 0.005, 1),
    fuelTankCyl: new THREE.CylinderGeometry(0.24, 0.24, 0.96, tier === 'phone' ? 14 : 22),
    fuelTankStrap: new THREE.TorusGeometry(0.246, 0.014, 6, tier === 'phone' ? 16 : 24),
    fuelCap: new THREE.CylinderGeometry(0.048, 0.048, 0.038, 10),
    airTankCyl: new THREE.CylinderGeometry(0.105, 0.105, 0.72, 12),
    suzieRed: buildSuzieCoilGeo(2.34, 1.66, 0.26, 1.90, 1.56, 0.24, 9, 0.036, 0.009, tier),
    suzieYellow: buildSuzieCoilGeo(2.34, 1.56, 0.06, 1.90, 1.48, 0.06, 9, 0.036, 0.009, tier),
    suzieBlack: buildSuzieCoilGeo(2.34, 1.62, -0.16, 1.90, 1.54, -0.16, 8, 0.032, 0.0085, tier),
    mudguardSingle: buildMudguardGeo(0.455, 0.34, 0.036, Math.PI * 0.06, Math.PI * 0.88, tier),
    mudguardDual: buildMudguardGeo(0.455, 0.52, 0.036, Math.PI * 0.08, Math.PI * 0.84, tier),
    mudFlap: createBeveledBox(0.022, 0.34, 0.42, 0.005, 0.002, 1),
    // Tractor cab & sculpted front/side details
    cabBody: buildTractorCabGeo(tier),
    cabDeflector: buildCabRoofDeflectorGeo(tier),
    cabSideExtender: createBeveledBox(0.32, 1.88, 0.055, 0.018, 0.008, 1),
    frontBumper: createBeveledBox(0.28, 0.34, 1.58, 0.032, 0.014, bs),
    bumperSplitter: createBeveledBox(0.24, 0.055, 1.56, 0.014, 0.006, 1),
    grilleRecess: createBeveledBox(0.07, 0.72, 1.24, 0.024, 0.010, bs),
    grilleFrame: createHollowFrame(1.26, 0.74, 0.048, 0.06, 0.008, bs),
    grilleSlat: createBeveledBox(0.048, 0.036, 1.12, 0.008, 0.004, 1),
    headlampHousing: createBeveledBox(0.095, 0.165, 0.34, 0.018, 0.008, bs),
    drlStrip: createBeveledBox(0.035, 0.026, 0.28, 0.005, 0.002, 1),
    projectorLens: new THREE.CylinderGeometry(0.038, 0.038, 0.035, 12),
    fogLamp: new THREE.CylinderGeometry(0.032, 0.032, 0.032, 10),
    sunVisor: createBeveledBox(0.18, 0.11, 1.44, 0.018, 0.008, bs),
    roofMarker: createBeveledBox(0.042, 0.028, 0.068, 0.006, 0.003, 1),
    // Windshield, side windows, wipers & cab interior hint
    wsFrame: createHollowFrame(1.42, 0.76, 0.045, 0.052, 0.006, bs),
    wsBack: new THREE.BoxGeometry(0.016, 0.70, 1.34),
    wsGlass: new THREE.BoxGeometry(0.020, 0.71, 1.35),
    wiperArm: createBeveledBox(0.016, 0.020, 0.44, 0.004, 0.002, 1),
    sideWinFrame: createHollowFrame(0.88, 0.62, 0.042, 0.038, 0.006, 1),
    sideWinBack: new THREE.BoxGeometry(0.82, 0.56, 0.014),
    sideWinGlass: new THREE.BoxGeometry(0.82, 0.56, 0.018),
    doorHandle: createBeveledBox(0.14, 0.038, 0.036, 0.008, 0.004, 1),
    stepRecess: createBeveledBox(0.56, 0.38, 0.08, 0.014, 0.006, 1),
    stepGrate: createBeveledBox(0.48, 0.032, 0.12, 0.006, 0.003, 1),
    grabBar: new THREE.CylinderGeometry(0.012, 0.012, 0.48, 8),
    cabSeatBack: createBeveledBox(0.14, 0.54, 0.38, 0.032, 0.014, 1),
    steeringWheel: new THREE.TorusGeometry(0.15, 0.018, 7, 16),
    // Dual-stalk commercial wing mirrors + kerb mirror
    mirrorArm: new THREE.CylinderGeometry(0.012, 0.012, 0.24, 8),
    mirrorMain: createBeveledBox(0.085, 0.38, 0.14, 0.022, 0.010, bs),
    mirrorWide: createBeveledBox(0.075, 0.14, 0.13, 0.018, 0.008, 1),
    mirrorGlass: new THREE.PlaneGeometry(0.11, 0.33),
    kerbMirror: createBeveledBox(0.075, 0.11, 0.14, 0.016, 0.006, 1),
    // Real truck tyres, perforated rims with 10 holes, hubs, brake drums & lug nuts
    tyreSteer: buildTruckTyreGeo(0.415, 0.232, 0.28, tier),
    tyreDual: buildTruckTyreGeo(0.415, 0.232, 0.235, tier),
    rimOuterDisc: buildPerforatedRimDiscGeo(0.242, 0.115, 0.036, 10, tier),
    rimBarrel: new THREE.CylinderGeometry(0.238, 0.238, 0.24, tier === 'phone' ? 18 : 26, 1, true),
    rimLip: new THREE.TorusGeometry(0.238, 0.014, 8, tier === 'phone' ? 20 : 28),
    brakeDrum: new THREE.CylinderGeometry(0.185, 0.185, 0.20, 14),
    hubCapSteer: new THREE.CylinderGeometry(0.095, 0.112, 0.11, 14),
    hubCapDrive: new THREE.CylinderGeometry(0.088, 0.105, 0.14, 14),
    lugNut: new THREE.CylinderGeometry(0.013, 0.013, 0.028, 6),
  };

  // Orient axis-aligned primitives cleanly
  geos.lgCrossBar.rotateX(Math.PI / 2);
  geos.fuelTankCyl.rotateZ(Math.PI / 2);
  geos.fuelTankStrap.rotateY(Math.PI / 2);
  geos.airTankCyl.rotateZ(Math.PI / 2);
  geos.grilleFrame.rotateY(Math.PI / 2);
  geos.wsFrame.rotateY(Math.PI / 2);
  geos.projectorLens.rotateZ(Math.PI / 2);
  geos.fogLamp.rotateZ(Math.PI / 2);
  geos.mirrorArm.rotateX(Math.PI / 2);
  geos.steeringWheel.rotateY(Math.PI / 2);
  geos.rimBarrel.rotateX(Math.PI / 2);
  geos.brakeDrum.rotateX(Math.PI / 2);
  geos.hubCapSteer.rotateX(Math.PI / 2);
  geos.hubCapDrive.rotateX(Math.PI / 2);
  geos.lugNut.rotateX(Math.PI / 2);

  _paddockGeoCache.transporter.set(tier, geos);
  return geos;
}

function buildTransporter(params) {
  const { tv, slots, wear, look, tier, helpers } = params;
  const { drawBrandWithLook, drawTeamMark, drawWebBand } = helpers;
  const geos = getTransporterGeos(tier);
  const owned = [];
  const root = new THREE.Group();

  const truck = new THREE.Group();
  truck.rotation.y = -0.35; // Heroic 3/4 view showing cab nose, mirrors, fifth wheel, livery trailer & twin rear axles
  root.add(truck);

  // Studio contact shadow disc
  const shadow = createContactShadow(9.8, 3.4, 0.80);
  shadow.position.set(0.15, 0.003, 0);
  truck.add(shadow);
  owned.push(shadow);

  // Shared PBR maps & materials
  const brushed = getBrushedMetalTextures(3, 2);
  const diamond = getDeckRubberTextures(4, 2);
  const tread = getTruckTreadTextures();
  const carbon = getCarbonTextures(4, 2);

  const bodyPaint = new THREE.MeshPhysicalMaterial({
    color: hexColor(wear.body), roughness: 0.22, metalness: 0.16, clearcoat: 0.82, clearcoatRoughness: 0.14,
  });
  const sidePaint = new THREE.MeshPhysicalMaterial({
    color: hexColor(wear.side), roughness: 0.25, metalness: 0.18, clearcoat: 0.72, clearcoatRoughness: 0.18,
  });
  const trimPaint = new THREE.MeshStandardMaterial({
    color: hexColor(wear.trim), roughness: 0.26, metalness: 0.24,
  });
  const carbonMat = new THREE.MeshStandardMaterial({
    color: 0x20242c, map: carbon.map, bumpMap: carbon.bumpMap, bumpScale: 0.006, roughness: 0.38, metalness: 0.32,
  });
  const chassisMat = new THREE.MeshStandardMaterial({
    color: 0x1a1e25, roughness: 0.48, metalness: 0.62,
  });
  const darkPlastic = new THREE.MeshStandardMaterial({
    color: 0x161920, roughness: 0.62, metalness: 0.14,
  });
  const aluMat = new THREE.MeshStandardMaterial({
    color: 0xd4dbe6, roughness: 0.22, metalness: 0.90,
    roughnessMap: brushed.roughnessMap, bumpMap: brushed.bumpMap, bumpScale: 0.004,
  });
  const drumDarkMat = new THREE.MeshStandardMaterial({
    color: 0x0b0d12, roughness: 0.72, metalness: 0.30,
  });
  const diamondMat = new THREE.MeshStandardMaterial({
    color: 0xbac2cf, roughness: 0.34, metalness: 0.85,
    map: diamond.map, bumpMap: diamond.bumpMap, bumpScale: 0.010,
  });
  const chromeMat = new THREE.MeshStandardMaterial({
    color: 0xe6ecf6, roughness: 0.10, metalness: 0.96,
  });
  const cabGlassMat = new THREE.MeshPhysicalMaterial({
    color: 0x102238, roughness: 0.05, metalness: 0.16,
    transparent: true, opacity: 0.66, clearcoat: 1.0, clearcoatRoughness: 0.04,
  });
  const cabIntMat = new THREE.MeshStandardMaterial({
    color: 0x0d1016, roughness: 0.85, metalness: 0.08,
  });
  const tyreMat = new THREE.MeshStandardMaterial({
    color: 0x1d2026, map: tread.map, bumpMap: tread.bumpMap, bumpScale: 0.018,
    roughness: 0.84, metalness: 0.04,
  });
  const drlMat = new THREE.MeshBasicMaterial({ color: 0xf6faff });
  const amberMat = new THREE.MeshBasicMaterial({ color: 0xffa81c });
  const redTailMat = new THREE.MeshBasicMaterial({ color: 0xff2218 });
  const whiteRevMat = new THREE.MeshBasicMaterial({ color: 0xeaf0f8 });
  const redHoseMat = new THREE.MeshStandardMaterial({ color: 0xc82222, roughness: 0.48, metalness: 0.08 });
  const yellowHoseMat = new THREE.MeshStandardMaterial({ color: 0xe2b218, roughness: 0.48, metalness: 0.08 });
  const blackHoseMat = new THREE.MeshStandardMaterial({ color: 0x181b22, roughness: 0.56, metalness: 0.08 });

  owned.push(
    bodyPaint, sidePaint, trimPaint, carbonMat, chassisMat, darkPlastic,
    aluMat, drumDarkMat, diamondMat, chromeMat, cabGlassMat, cabIntMat, tyreMat,
    drlMat, amberMat, redTailMat, whiteRevMat, redHoseMat, yellowHoseMat, blackHoseMat
  );

  // ==========================================================================
  // A. DOUBLE-DECK RACE SEMI-TRAILER (x = -3.96 .. +1.92, center x = -1.02)
  // ==========================================================================
  const trX = -1.02;
  const trailer = new THREE.Mesh(geos.trailerBody, bodyPaint);
  trailer.position.set(trX, 0.78, 0);
  truck.add(trailer);

  // Brushed aluminum upper cornice rail + roof HVAC climate unit
  const cornice = new THREE.Mesh(geos.roofCornice, aluMat);
  cornice.position.set(trX, 2.91, 0);
  truck.add(cornice);
  const hvac = new THREE.Mesh(geos.roofHvac, aluMat);
  hvac.position.set(trX + 1.85, 2.98, 0);
  truck.add(hvac);

  // Full-length Pop-Out Awning Cassette Rail along BOTH upper trailer flanks!
  for (const sz of [-1, 1]) {
    const awning = new THREE.Mesh(geos.awningCassette, aluMat);
    awning.position.set(trX, 2.86, sz * 0.82);
    truck.add(awning);
    for (const ex of [-2.91, 2.91]) {
      const cap = new THREE.Mesh(geos.awningEndcap, darkPlastic);
      cap.position.set(trX + ex, 2.86, sz * 0.82);
      truck.add(cap);
    }
  }

  // Aerodynamic Under-Body Side Skirts with Belly Locker Latches & Amber Marker Lights
  // Stops cleanly behind landing gear (x=+0.78) so crank-down landing gear legs & crank are visible!
  for (const sz of [-1, 1]) {
    const skMid = new THREE.Mesh(geos.sideSkirtLong, sidePaint);
    skMid.position.set(-0.46, 0.55, sz * 0.775);
    truck.add(skMid);

    // Lower team accent trim along skirt
    const skRear = new THREE.Mesh(geos.sideSkirtRear, sidePaint);
    skRear.position.set(-3.62, 0.55, sz * 0.775);
    truck.add(skRear);

    // 4 recessed chrome belly-locker paddle latches along the side skirt
    for (const lx of [-1.40, -0.78, -0.16, 0.46]) {
      const latch = new THREE.Mesh(geos.lockerLatch, chromeMat);
      latch.position.set(lx, 0.62, sz * 0.806);
      truck.add(latch);
    }
    // 5 amber LED side-marker lights along lower skirt rail
    for (const mx of [-3.62, -1.48, -0.62, 0.24, 0.68]) {
      const mk = new THREE.Mesh(geos.sideMarker, amberMat);
      mk.position.set(mx, 0.37, sz * 0.808);
      truck.add(mk);
    }
  }

  // Crank-Down Telescoping Landing Gear (visibly framed cleanly ahead of the side skirt!)
  const lgX = 1.04;
  for (const sz of [-0.56, 0.56]) {
    const uLeg = new THREE.Mesh(geos.lgLegUpper, chassisMat);
    uLeg.position.set(lgX, 0.56, sz);
    truck.add(uLeg);
    const lLeg = new THREE.Mesh(geos.lgLegLower, darkPlastic);
    lLeg.position.set(lgX, 0.30, sz);
    truck.add(lLeg);
    const pad = new THREE.Mesh(geos.lgFootPad, aluMat);
    pad.position.set(lgX, 0.16, sz);
    truck.add(pad);
  }
  const lgCross = new THREE.Mesh(geos.lgCrossBar, chassisMat);
  lgCross.position.set(lgX, 0.44, 0);
  truck.add(lgCross);
  // Folded steel hand-crank handle on camera-facing side
  const crank = new THREE.Mesh(geos.lgCrankArm, chromeMat);
  crank.position.set(lgX + 0.08, 0.52, 0.64);
  truck.add(crank);

  // Trailer Kingpin Apron resting on Fifth Wheel
  const apron = new THREE.Mesh(geos.kingpinApron, chassisMat);
  apron.position.set(1.52, 0.80, 0);
  truck.add(apron);

  // Twin Rear Doors (cleanly proud of bevelled trailer rear!) with Livery, 8 Hinges, 4 Locking Bars & Light Clusters
  const rearX = trX - 2.97;
  for (const sz of [-0.375, 0.375]) {
    const door = new THREE.Mesh(geos.rearDoorPanel, bodyPaint);
    door.position.set(rearX - 0.022, 1.84, sz);
    truck.add(door);
  }
  // Rear door painted livery + team crest + hazard chevron strips (faces -X)
  const rearLivery = createCanvasPanel(1.44, 1.94, (c, pw, ph) => {
    const bg = wear.body;
    c.fillStyle = bg;
    c.fillRect(0, 0, pw, ph);
    c.fillStyle = wear.side;
    c.fillRect(0, ph * 0.76, pw, ph * 0.24);
    c.fillStyle = wear.trim;
    c.fillRect(0, ph * 0.72, pw, Math.round(ph * 0.04));
    // Center vertical door split line
    c.fillStyle = 'rgba(0,0,0,0.45)';
    c.fillRect(pw * 0.5 - 3, 0, 6, ph);
    drawTeamMark(c, tv, pw * 0.5, ph * 0.36, pw * 0.44, ph * 0.34, bg);
    c.font = `800 ${Math.round(ph * 0.07)}px ${FONT}`;
    c.fillStyle = inkOnHex(wear.side);
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText((tv.short || tv.name || 'F1 TEAM').toUpperCase(), pw * 0.5, ph * 0.87, pw * 0.84);
  }, { pw: 480, ph: 646, roughness: 0.28, metalness: 0.14 });
  rearLivery.rotation.y = -Math.PI / 2;
  rearLivery.position.set(rearX - 0.046, 1.84, 0);
  truck.add(rearLivery);
  owned.push(rearLivery);

  const rSeam = new THREE.Mesh(geos.rearSeam, darkPlastic);
  rSeam.position.set(rearX - 0.050, 1.84, 0);
  truck.add(rSeam);

  // 8 heavy stainless strap hinges (4 left edge, 4 right edge)
  for (const hy of [1.05, 1.56, 2.08, 2.60]) {
    for (const sz of [-0.70, 0.70]) {
      const hg = new THREE.Mesh(geos.rearHinge, chromeMat);
      hg.position.set(rearX - 0.062, hy, sz);
      truck.add(hg);
    }
  }
  // 4 vertical stainless cam-locking bars + top/bottom cams + rubber-gripped handles
  for (const lz of [-0.46, -0.18, 0.18, 0.46]) {
    const bar = new THREE.Mesh(geos.rearLockBar, chromeMat);
    bar.position.set(rearX - 0.076, 1.84, lz);
    truck.add(bar);
    for (const cy of [0.89, 1.48, 2.22, 2.79]) {
      const cam = new THREE.Mesh(geos.rearLockCam, aluMat);
      cam.position.set(rearX - 0.072, cy, lz);
      truck.add(cam);
    }
    const hdl = new THREE.Mesh(geos.rearLockHandle, darkPlastic);
    hdl.position.set(rearX - 0.092, 1.24, lz + (lz < 0 ? -0.08 : 0.08));
    truck.add(hdl);
  }
  // Rear under-run safety bumper + multi-chamber LED tail/brake/turn/reverse light clusters
  const rBump = new THREE.Mesh(geos.rearBumper, chassisMat);
  rBump.position.set(rearX - 0.05, 0.50, 0);
  truck.add(rBump);
  for (const sz of [-0.52, 0.52]) {
    const clBox = new THREE.Mesh(geos.rearClusterBox, darkPlastic);
    clBox.position.set(rearX - 0.115, 0.52, sz);
    truck.add(clBox);
    // Red tail/brake, amber turn, white reverse lenses
    const lRed = new THREE.Mesh(geos.rearLensSeg, redTailMat);
    lRed.position.set(rearX - 0.145, 0.52, sz + Math.sign(sz) * 0.105);
    truck.add(lRed);
    const lAmb = new THREE.Mesh(geos.rearLensSeg, amberMat);
    lAmb.position.set(rearX - 0.145, 0.52, sz);
    truck.add(lAmb);
    const lRev = new THREE.Mesh(geos.rearLensSeg, whiteRevMat);
    lRev.position.set(rearX - 0.145, 0.52, sz - Math.sign(sz) * 0.105);
    truck.add(lRev);
    // Upper red roof outline marker light
    const uMk = new THREE.Mesh(geos.rearReflector, redTailMat);
    uMk.position.set(rearX - 0.055, 2.86, sz * 1.32);
    truck.add(uMk);
  }

  // ==========================================================================
  // B. TRACTOR CHASSIS, FIFTH WHEEL, FUEL TANKS, SUZIE COILS & MUDGUARDS
  // ==========================================================================
  for (const sz of [-0.42, 0.42]) {
    const rail = new THREE.Mesh(geos.chassisRail, chassisMat);
    rail.position.set(2.36, 0.56, sz);
    truck.add(rail);
  }
  for (const cx of [1.20, 2.18, 3.22]) {
    const cr = new THREE.Mesh(geos.chassisCross, chassisMat);
    cr.position.set(cx, 0.56, 0);
    truck.add(cr);
  }
  // Diamond-plate service catwalk deck behind cab (visibly exposed across cab-trailer gap!)
  const catwalk = new THREE.Mesh(geos.catwalkDeck, diamondMat);
  catwalk.position.set(2.14, 0.72, 0);
  truck.add(catwalk);

  // Articulated Fifth-Wheel Saddle Coupling over Tractor Drive Axle (x = +1.55)
  const fwSaddle = new THREE.Mesh(geos.fifthWheelSaddle, chassisMat);
  fwSaddle.position.set(1.55, 0.67, 0);
  truck.add(fwSaddle);
  const fwPlate = new THREE.Mesh(geos.fifthWheelPlate, darkPlastic);
  fwPlate.position.set(1.55, 0.76, 0);
  truck.add(fwPlate);

  // Cylindrical Brushed-Aluminum Fuel Tank (starboard/camera side, between steer & drive axles)
  const ftX = 2.48;
  const ftY = 0.50;
  const ftZ = 0.62;
  const fTank = new THREE.Mesh(geos.fuelTankCyl, aluMat);
  fTank.position.set(ftX, ftY, ftZ);
  truck.add(fTank);
  for (const sx of [-0.32, 0.0, 0.32]) {
    const strap = new THREE.Mesh(geos.fuelTankStrap, darkPlastic);
    strap.position.set(ftX + sx, ftY, ftZ);
    truck.add(strap);
  }
  const fCap = new THREE.Mesh(geos.fuelCap, chromeMat);
  fCap.position.set(ftX + 0.34, ftY + 0.24, ftZ + 0.04);
  truck.add(fCap);

  // Twin Air Reservoir Tanks on port side
  for (const ay of [0.42, 0.62]) {
    const aTank = new THREE.Mesh(geos.airTankCyl, chassisMat);
    aTank.position.set(2.48, ay, -0.58);
    truck.add(aTank);
  }

  // Coiled Red, Yellow & Black Pneumatic/Electrical Suzie Air Lines across Cab-Trailer Gap!
  truck.add(new THREE.Mesh(geos.suzieRed, redHoseMat));
  truck.add(new THREE.Mesh(geos.suzieYellow, yellowHoseMat));
  truck.add(new THREE.Mesh(geos.suzieBlack, blackHoseMat));

  // Curved Wheel-Arch Mudguards & Rubber Mudflaps
  for (const sz of [-1, 1]) {
    // Tractor steer wheel arch
    const mgSteer = new THREE.Mesh(geos.mudguardSingle, darkPlastic);
    mgSteer.position.set(3.40, 0.42, sz * 0.72);
    truck.add(mgSteer);
    // Tractor dual-drive wheel arch + rear mudflap
    const mgDrive = new THREE.Mesh(geos.mudguardDual, darkPlastic);
    mgDrive.position.set(1.55, 0.42, sz * 0.62);
    truck.add(mgDrive);
    const mfDrive = new THREE.Mesh(geos.mudFlap, darkPlastic);
    mfDrive.position.set(1.06, 0.28, sz * 0.62);
    truck.add(mfDrive);
    // Twin rear trailer axles mudguards + mudflaps
    for (const tx of [-2.12, -3.08]) {
      const mgTr = new THREE.Mesh(geos.mudguardDual, darkPlastic);
      mgTr.position.set(tx, 0.42, sz * 0.64);
      truck.add(mgTr);
    }
    const mfRear = new THREE.Mesh(geos.mudFlap, darkPlastic);
    mfRear.position.set(-3.56, 0.26, sz * 0.64);
    truck.add(mfRear);
  }

  // ==========================================================================
  // C. SCULPTED EUROPEAN COE TRACTOR CAB (x = +2.38 .. +4.16, clear articulated gap!)
  // ==========================================================================
  const cabX = 2.38;
  const cabY = 0.44;
  const cab = new THREE.Mesh(geos.cabBody, sidePaint);
  cab.position.set(cabX, cabY, 0);
  truck.add(cab);

  // Sculpted aero roof wind fairing smoothly blending cab roof to trailer roofline
  const defl = new THREE.Mesh(geos.cabDeflector, bodyPaint);
  defl.position.set(cabX + 0.04, cabY + 2.02, 0);
  truck.add(defl);

  // Side cab-extender aero fairings framing the rear edge of cab (leaves articulated gap cleanly readable!)
  for (const sz of [-0.75, 0.75]) {
    const ext = new THREE.Mesh(geos.cabSideExtender, bodyPaint);
    ext.position.set(cabX - 0.08, cabY + 1.06, sz);
    truck.add(ext);
  }

  // Lower sculpted aerodynamic bumper + splitter
  const fBump = new THREE.Mesh(geos.frontBumper, carbonMat);
  fBump.position.set(cabX + 1.72, cabY + 0.16, 0);
  truck.add(fBump);
  const fSplit = new THREE.Mesh(geos.bumperSplitter, trimPaint);
  fSplit.position.set(cabX + 1.75, cabY + 0.01, 0);
  truck.add(fSplit);

  // Recessed Matte-Carbon Radiator Grille + Sleek Anodized Surround + 5 Chrome Louvers + Team Crest Badge
  const gRec = new THREE.Mesh(geos.grilleRecess, carbonMat);
  gRec.position.set(cabX + 1.79, cabY + 0.72, 0);
  truck.add(gRec);
  const gFrm = new THREE.Mesh(geos.grilleFrame, chassisMat);
  gFrm.position.set(cabX + 1.81, cabY + 0.72, 0);
  truck.add(gFrm);
  for (let si = 0; si < 5; si++) {
    const slat = new THREE.Mesh(geos.grilleSlat, si === 2 ? aluMat : chromeMat);
    slat.position.set(cabX + 1.825, cabY + 0.46 + si * 0.125, 0);
    truck.add(slat);
  }
  // Team crest emblem centered on front grille
  const noseBadge = createCanvasPanel(0.24, 0.18, (c, pw, ph) => {
    c.fillStyle = wear.body;
    c.fillRect(0, 0, pw, ph);
    drawTeamMark(c, tv, pw * 0.5, ph * 0.5, pw * 0.74, ph * 0.78, wear.body);
  }, { pw: 160, ph: 120, roughness: 0.24, metalness: 0.18 });
  noseBadge.rotation.y = Math.PI / 2;
  noseBadge.position.set(cabX + 1.858, cabY + 0.86, 0);
  truck.add(noseBadge);
  owned.push(noseBadge);

  // Multi-Element LED Headlamps (Housing + C-DRL Strip + Twin Projectors + Fog Lamp)
  for (const sz of [-0.54, 0.54]) {
    const hlBox = new THREE.Mesh(geos.headlampHousing, darkPlastic);
    hlBox.position.set(cabX + 1.82, cabY + 0.22, sz);
    truck.add(hlBox);
    const drl = new THREE.Mesh(geos.drlStrip, drlMat);
    drl.position.set(cabX + 1.872, cabY + 0.275, sz);
    truck.add(drl);
    for (const pz of [-0.075, 0.075]) {
      const proj = new THREE.Mesh(geos.projectorLens, drlMat);
      proj.position.set(cabX + 1.868, cabY + 0.20, sz + pz);
      truck.add(proj);
    }
    const fog = new THREE.Mesh(geos.fogLamp, whiteRevMat);
    fog.position.set(cabX + 1.868, cabY + 0.085, sz + Math.sign(sz) * 0.04);
    truck.add(fog);
  }

  // Sun Visor & 5 Roof Clearance Marker Lights
  const visor = new THREE.Mesh(geos.sunVisor, carbonMat);
  visor.position.set(cabX + 1.59, cabY + 1.97, 0);
  visor.rotation.z = 0.26;
  truck.add(visor);
  for (const mz of [-0.56, -0.28, 0, 0.28, 0.56]) {
    const rm = new THREE.Mesh(geos.roofMarker, Math.abs(mz) > 0.4 ? amberMat : drlMat);
    rm.position.set(cabX + 1.59, cabY + 2.05, mz);
    truck.add(rm);
  }

  // Framed Tinted Raked Windshield (cleanly proud of bevelled cab nose!) + Dark Backing + Twin Wipers
  const wsGrp = new THREE.Group();
  wsGrp.position.set(cabX + 1.712, cabY + 1.57, 0);
  wsGrp.rotation.z = 0.228;
  wsGrp.add(new THREE.Mesh(geos.wsFrame, darkPlastic));
  const wsBk = new THREE.Mesh(geos.wsBack, cabIntMat);
  wsBk.position.x = -0.008;
  wsGrp.add(wsBk);
  const wsGl = new THREE.Mesh(geos.wsGlass, cabGlassMat);
  wsGl.position.x = 0.012;
  wsGrp.add(wsGl);
  // Twin windshield wipers parked neatly at lower cowl
  for (const wz of [-0.34, 0.22]) {
    const wp = new THREE.Mesh(geos.wiperArm, darkPlastic);
    wp.position.set(0.030, -0.27, wz);
    wp.rotation.x = 0.15;
    wsGrp.add(wp);
  }
  truck.add(wsGrp);

  // Framed Side Cab Windows (cleanly outside 0.785 bevelled cab wall!) + Steps + Grab Bars + Mirrors
  for (const sz of [-1, 1]) {
    const swFrm = new THREE.Mesh(geos.sideWinFrame, darkPlastic);
    swFrm.position.set(cabX + 1.06, cabY + 1.54, sz * 0.790);
    truck.add(swFrm);
    const swBk = new THREE.Mesh(geos.sideWinBack, cabIntMat);
    swBk.position.set(cabX + 1.06, cabY + 1.54, sz * 0.786);
    truck.add(swBk);
    const swGl = new THREE.Mesh(geos.sideWinGlass, cabGlassMat);
    swGl.position.set(cabX + 1.06, cabY + 1.54, sz * 0.798);
    truck.add(swGl);

    // Door pull handle
    const dHdl = new THREE.Mesh(geos.doorHandle, darkPlastic);
    dHdl.position.set(cabX + 0.72, cabY + 0.92, sz * 0.804);
    truck.add(dHdl);

    // Recessed 2-step cab entry footwell with serrated aluminum grates & vertical grab bar
    const rec = new THREE.Mesh(geos.stepRecess, darkPlastic);
    rec.position.set(cabX + 1.02, cabY + 0.34, sz * 0.768);
    truck.add(rec);
    for (const sy of [0.22, 0.42]) {
      const grate = new THREE.Mesh(geos.stepGrate, diamondMat);
      grate.position.set(cabX + 1.02, cabY + sy, sz * 0.796);
      truck.add(grate);
    }
    const grab = new THREE.Mesh(geos.grabBar, chromeMat);
    grab.position.set(cabX + 0.62, cabY + 0.72, sz * 0.808);
    truck.add(grab);

    // Multi-stalk European Commercial Wing Mirrors (main + wide-angle + arms)
    for (const ay of [1.74, 1.38]) {
      const arm = new THREE.Mesh(geos.mirrorArm, darkPlastic);
      arm.position.set(cabX + 1.54, cabY + ay, sz * 0.88);
      arm.rotation.y = sz * -0.22;
      truck.add(arm);
    }
    const mMain = new THREE.Mesh(geos.mirrorMain, darkPlastic);
    mMain.position.set(cabX + 1.58, cabY + 1.56, sz * 0.98);
    truck.add(mMain);
    const mWide = new THREE.Mesh(geos.mirrorWide, darkPlastic);
    mWide.position.set(cabX + 1.58, cabY + 1.26, sz * 0.98);
    truck.add(mWide);
    const mGl = new THREE.Mesh(geos.mirrorGlass, chromeMat);
    mGl.rotation.y = -Math.PI / 2;
    mGl.position.set(cabX + 1.535, cabY + 1.56, sz * 0.98);
    truck.add(mGl);

    // Subtle team crest badge on cab door (cleanly outside 0.785 cab side wall!)
    const doorBadge = createCanvasPanel(0.32, 0.24, (c, pw, ph) => {
      c.fillStyle = wear.side;
      c.fillRect(0, 0, pw, ph);
      c.fillStyle = wear.trim;
      c.fillRect(0, ph - 12, pw, 12);
      drawTeamMark(c, tv, pw * 0.5, ph * 0.45, pw * 0.68, ph * 0.70, wear.side);
    }, { pw: 192, ph: 144, roughness: 0.26, metalness: 0.14 });
    doorBadge.position.set(cabX + 1.12, cabY + 0.94, sz * 0.802);
    if (sz < 0) doorBadge.rotation.y = Math.PI;
    truck.add(doorBadge);
    owned.push(doorBadge);
  }
  // Overhead kerb-view mirror on passenger top-right corner
  const kerb = new THREE.Mesh(geos.kerbMirror, darkPlastic);
  kerb.position.set(cabX + 1.68, cabY + 1.94, 0.82);
  kerb.rotation.z = -0.35;
  truck.add(kerb);

  // ==========================================================================
  // D. REAL TRUCK WHEELS: Steer Front + Twin-Tyre Drive + Twin Rear Trailer Axles
  //    Lathe grooved tyres + perforated 10-hole alloy rims + instanced lug nuts!
  // ==========================================================================
  const lugMats = [];
  const mountWheelAssembly = (wx, sideSign, isDual, isSteer) => {
    const wg = new THREE.Group();
    const outerZ = sideSign * (isDual ? 0.71 : 0.72);
    wg.position.set(wx, 0.415, outerZ);

    if (isDual) {
      // Twin side-by-side commercial tyres on drive & rear tandem axles!
      const tOut = new THREE.Mesh(geos.tyreDual, tyreMat);
      wg.add(tOut);
      const tIn = new THREE.Mesh(geos.tyreDual, tyreMat);
      tIn.position.z = -sideSign * 0.265;
      wg.add(tIn);
    } else {
      wg.add(new THREE.Mesh(geos.tyreSteer, tyreMat));
    }

    // Alloy rim barrel + lip + very dark inner brake drum (high contrast behind the 10 rim holes!)
    wg.add(new THREE.Mesh(geos.rimBarrel, aluMat));
    const drum = new THREE.Mesh(geos.brakeDrum, drumDarkMat);
    drum.position.z = -sideSign * 0.04;
    wg.add(drum);
    const lip = new THREE.Mesh(geos.rimLip, chromeMat);
    lip.position.z = sideSign * (isDual ? 0.112 : 0.132);
    wg.add(lip);

    // Perforated 10-hole alloy face disc (recessed deep-dish on dual axles, proud on steer!)
    const discZ = sideSign * (isSteer ? 0.088 : 0.032);
    const disc = new THREE.Mesh(geos.rimOuterDisc, aluMat);
    disc.position.z = discZ;
    wg.add(disc);

    // Central axle hub dome
    const hub = new THREE.Mesh(isSteer ? geos.hubCapSteer : geos.hubCapDrive, isSteer ? aluMat : chassisMat);
    hub.position.z = sideSign * (isSteer ? 0.118 : 0.082);
    wg.add(hub);

    // 10 Instanced chrome hex lug nuts around the hub bolt circle
    const boltR = 0.118;
    const lugZ = outerZ + discZ + sideSign * 0.022;
    for (let li = 0; li < 10; li++) {
      const a = (li / 10) * Math.PI * 2;
      lugMats.push(matTRS(wx + Math.cos(a) * boltR, 0.415 + Math.sin(a) * boltR, lugZ));
    }

    truck.add(wg);
  };

  // Tractor front steer axle (x = +3.40)
  for (const sz of [-1, 1]) mountWheelAssembly(3.40, sz, false, true);
  // Tractor dual-tyre drive axle (x = +1.55)
  for (const sz of [-1, 1]) mountWheelAssembly(1.55, sz, true, false);
  // Trailer twin rear axles (x = -2.12, -3.08) — twin tandem dual-tyre rear axles!
  for (const wx of [-2.12, -3.08]) {
    for (const sz of [-1, 1]) mountWheelAssembly(wx, sz, true, false);
  }
  addInstanced(truck, geos.lugNut, chromeMat, lugMats);

  // ==========================================================================
  // E. FULL TEAM LIVERY & PARTNER LOGOS ON TRAILER SIDES (Exact 1:1 square texels!)
  // ==========================================================================
  const lw = 5.72;
  const lh = 1.98;
  const livPW = tier === 'phone' ? 1152 : 1728;
  const livPH = Math.round(livPW * (lh / lw));

  const paintTrailerLivery = (c, pw, ph) => {
    const bg = wear.body;
    c.fillStyle = bg;
    c.fillRect(0, 0, pw, ph);

    // Dynamic diagonal F1 aero livery slash across rear & lower flank
    c.save();
    c.fillStyle = wear.side;
    c.beginPath();
    c.moveTo(0, ph * 0.72);
    c.lineTo(pw, ph * 0.72);
    c.lineTo(pw, ph);
    c.lineTo(0, ph);
    c.closePath();
    c.fill();

    // Forward sweeping team accent slash
    c.fillStyle = wear.trim;
    c.beginPath();
    c.moveTo(pw * 0.0, ph * 0.68);
    c.lineTo(pw * 0.86, ph * 0.68);
    c.lineTo(pw * 0.93, ph * 0.44);
    c.lineTo(pw * 0.96, ph * 0.44);
    c.lineTo(pw * 0.89, ph * 0.73);
    c.lineTo(pw * 0.0, ph * 0.73);
    c.closePath();
    c.fill();

    if (look && look.web) {
      drawWebBand(c, look, 0, Math.round(ph * 0.625), pw, Math.round(ph * 0.045), 0);
    }
    c.restore();

    // Subtle metallic studio sheen & vertical composite trailer panel seams
    const sheen = c.createLinearGradient(0, 0, 0, ph);
    sheen.addColorStop(0.0, 'rgba(255,255,255,0.16)');
    sheen.addColorStop(0.18, 'rgba(255,255,255,0.03)');
    sheen.addColorStop(0.55, 'rgba(0,0,0,0.0)');
    sheen.addColorStop(1.0, 'rgba(0,0,0,0.20)');
    c.fillStyle = sheen;
    c.fillRect(0, 0, pw, ph);

    c.strokeStyle = 'rgba(0,0,0,0.14)';
    c.lineWidth = Math.max(1.5, pw / 900);
    for (let pi = 1; pi < 6; pi++) {
      const sx = (pi / 6) * pw;
      c.beginPath();
      c.moveTo(sx, 0);
      c.lineTo(sx, ph);
      c.stroke();
    }

    // Hero Team Crest (left-rear)
    drawTeamMark(c, tv, pw * 0.145, ph * 0.34, pw * 0.20, ph * 0.50, bg);

    // Hero Transporter Sponsor Slot (center-right) or bold team name fallback
    if (slots.transporter) {
      drawBrandWithLook(c, tv, look, slots.transporter, pw * 0.56, ph * 0.34, pw * 0.54, ph * 0.48, {
        hc: ph * 0.56,
        surface: bg,
      });
    } else {
      const nameStr = (tv.name || 'F1 RACING TEAM').toUpperCase();
      const szFactor = nameStr.length > 28 ? 0.135 : (nameStr.length > 20 ? 0.175 : 0.215);
      c.font = `800 ${Math.round(ph * szFactor)}px ${FONT}`;
      c.fillStyle = inkOnHex(bg);
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(nameStr, pw * 0.56, ph * 0.34, pw * 0.62);
    }

    // Lower partner logo strip on the lower flank band (reusing other active team sponsors!)
    const secondary = [slots.pitWall, slots.hospitality, slots.backdrop].filter(Boolean);
    const lowerTextInk = inkOnHex(wear.side);
    if (secondary.length > 0) {
      const n = Math.min(3, secondary.length);
      for (let i = 0; i < n; i++) {
        const lx = pw * (0.22 + i * 0.28);
        drawBrandWithLook(c, tv, look, secondary[i], lx, ph * 0.86, pw * 0.20, ph * 0.17, {
          hc: ph * 0.20,
          surface: wear.side,
        });
      }
    } else {
      c.font = `700 ${Math.round(ph * 0.085)}px ${FONT}`;
      c.fillStyle = lowerTextInk;
      c.textAlign = 'left';
      c.textBaseline = 'middle';
      c.fillText(`${(tv.short || tv.name || 'TEAM').toUpperCase()} RACE OPERATIONS // MOBILE GARAGE UNIT`, pw * 0.04, ph * 0.86, pw * 0.80);
    }
  };

  // Starboard (camera-facing) trailer livery panel — tracked for 'transporter' spot!
  const spotMesh = createCanvasPanel(lw, lh, paintTrailerLivery, {
    pw: livPW,
    ph: livPH,
    roughness: 0.24,
    metalness: 0.14,
  });
  spotMesh.position.set(trX, 1.84, 0.806);
  truck.add(spotMesh);
  owned.push(spotMesh);

  // Port (opposite) trailer livery panel for rear/360 inspections
  const portPanel = createCanvasPanel(lw, lh, paintTrailerLivery, {
    pw: Math.round(livPW * 0.6),
    ph: Math.round(livPH * 0.6),
    roughness: 0.24,
    metalness: 0.14,
  });
  portPanel.rotation.y = Math.PI;
  portPanel.position.set(trX, 1.84, -0.806);
  truck.add(portPanel);
  owned.push(portPanel);

  return {
    root,
    spotMesh,
    sw: lw,
    sh: lh,
    spotId: 'transporter',
    cameraPreset: {
      fov: 27,
      fitW: 8.85,
      fitH: 3.35,
      margin: 1.14,
      minDist: 9.4,
      camOffsetX: 0.48,
      camY: 2.02,
      target: [0.10, 1.44, 0],
    },
    dispose: () => disposeList(owned),
  };
}

// ============================================================================
// 3. TWO-STOREY PADDOCK HOSPITALITY PAVILION BUILDER
// ============================================================================
function getHospitalityGeos(tier) {
  if (_paddockGeoCache.hospitality.has(tier)) return _paddockGeoCache.hospitality.get(tier);
  const seg = tier === 'phone' ? 8 : 14;
  const bs = tier === 'phone' ? 1 : 2;
  const geos = {
    // Structural foundation, shell, columns & cantilevered terrace/roof
    plinthBase: createBeveledBox(6.48, 0.14, 3.48, 0.032, 0.012, bs),
    plinthTop: createBeveledBox(6.28, 0.14, 3.28, 0.028, 0.010, bs),
    backWall: createBeveledBox(5.96, 3.30, 0.16, 0.018, 0.008, 1),
    sideWall: createBeveledBox(0.18, 3.30, 2.95, 0.018, 0.008, bs),
    sideFin: createBeveledBox(0.055, 3.16, 0.14, 0.008, 0.004, 1),
    cornerCol: createBeveledBox(0.24, 3.44, 0.24, 0.022, 0.010, bs),
    // Interior slabs & ceilings
    intFloor: new THREE.BoxGeometry(5.80, 0.04, 2.72),
    mezzSlab: createBeveledBox(6.34, 0.20, 3.58, 0.024, 0.010, bs),
    terraceDeck: new THREE.BoxGeometry(5.96, 0.035, 1.38),
    roofCrown: createBeveledBox(6.54, 0.56, 3.74, 0.032, 0.014, bs),
    roofLip: createBeveledBox(6.62, 0.068, 3.82, 0.014, 0.006, 1),
    roofFasciaFrame: createHollowFrame(6.06, 0.50, 0.036, 0.045, 0.006, bs),
    roofSoffitSpot: new THREE.CylinderGeometry(0.055, 0.055, 0.014, 10),
    // Curtain-wall mullions, transoms, glass & double entrance doors with tubular handles
    groundGlass: new THREE.PlaneGeometry(5.68, 1.56),
    upperGlass: new THREE.PlaneGeometry(5.68, 1.38),
    mullionGround: createBeveledBox(0.058, 1.62, 0.085, 0.008, 0.004, 1),
    mullionUpper: createBeveledBox(0.058, 1.44, 0.085, 0.008, 0.004, 1),
    transomBar: createBeveledBox(5.78, 0.055, 0.085, 0.008, 0.004, 1),
    doorFrameStile: createBeveledBox(0.048, 1.48, 0.068, 0.006, 0.003, 1),
    doorHeader: createBeveledBox(1.48, 0.075, 0.095, 0.008, 0.004, 1),
    doorKickPlate: createBeveledBox(0.64, 0.14, 0.045, 0.005, 0.002, 1),
    doorHandleBar: new THREE.CylinderGeometry(0.014, 0.014, 0.58, seg),
    doorHandleStandoff: new THREE.CylinderGeometry(0.010, 0.010, 0.065, 8),
    // Entrance staircase with handrails & architectural planters
    step1: createBeveledBox(2.24, 0.09, 0.92, 0.014, 0.006, bs),
    step2: createBeveledBox(2.12, 0.09, 0.62, 0.014, 0.006, bs),
    step3: createBeveledBox(2.00, 0.09, 0.34, 0.014, 0.006, bs),
    stepNosing: createBeveledBox(2.18, 0.014, 0.026, 0.003, 0.001, 1),
    welcomeMat: createBeveledBox(1.46, 0.018, 0.72, 0.014, 0.005, 1),
    railPost: new THREE.CylinderGeometry(0.018, 0.018, 0.72, seg),
    railFlange: new THREE.CylinderGeometry(0.042, 0.045, 0.016, 10),
    stairHandrail: createTubeSweep([
      [0, 0.72, 0.0],
      [0, 0.72, 0.24],
      [0, 0.48, 0.88],
      [0, 0.44, 0.96],
    ], 0.020, 16, 8, false),
    planterBox: createBeveledBox(0.56, 0.48, 0.52, 0.022, 0.010, bs),
    planterRim: createHollowFrame(0.58, 0.54, 0.042, 0.045, 0.006, 1),
    planterSoil: new THREE.BoxGeometry(0.48, 0.06, 0.44),
    shrubLobe: new THREE.DodecahedronGeometry(0.17, 1),
    shrubStem: new THREE.CylinderGeometry(0.016, 0.022, 0.22, 6),
    // Upper terrace glass balustrade + stainless posts & top handrail
    balGlassFront: new THREE.BoxGeometry(5.96, 0.68, 0.024),
    balGlassSide: new THREE.BoxGeometry(0.024, 0.68, 1.32),
    balPost: createBeveledBox(0.042, 0.72, 0.042, 0.006, 0.003, 1),
    balRailFront: new THREE.CylinderGeometry(0.022, 0.022, 6.04, seg),
    balRailSide: new THREE.CylinderGeometry(0.022, 0.022, 1.36, seg),
    // Sculpted upper terrace patio parasols & lounge furniture
    parasolCanopy: buildParasolCanopyGeo(0.76, 0.24),
    parasolPole: new THREE.CylinderGeometry(0.024, 0.026, 1.32, seg),
    parasolBase: new THREE.CylinderGeometry(0.22, 0.25, 0.045, 14),
    parasolFinial: new THREE.SphereGeometry(0.036, 10, 8),
    parasolRib: new THREE.CylinderGeometry(0.006, 0.006, 0.74, 5),
    terraceTableTop: new THREE.CylinderGeometry(0.28, 0.28, 0.030, tier === 'phone' ? 14 : 20),
    terraceTableLeg: new THREE.CylinderGeometry(0.026, 0.032, 0.52, 8),
    terraceTableFoot: new THREE.CylinderGeometry(0.16, 0.18, 0.022, 12),
    chairSeat: createBeveledBox(0.32, 0.045, 0.30, 0.025, 0.010, 1),
    chairBack: createBeveledBox(0.30, 0.28, 0.042, 0.025, 0.010, 1),
    chairLeg: new THREE.CylinderGeometry(0.012, 0.012, 0.32, 6),
    // Interior hospitality furniture (bar, bottle shelf, stools, bistro tables, stairs, cove lights)
    barCounter: createBeveledBox(2.25, 0.76, 0.54, 0.020, 0.008, bs),
    barTop: createBeveledBox(2.32, 0.055, 0.62, 0.016, 0.008, 1),
    barBackUnit: createBeveledBox(2.18, 1.38, 0.28, 0.016, 0.008, 1),
    barShelf: createBeveledBox(2.04, 0.025, 0.18, 0.005, 0.002, 1),
    bottleCyl: new THREE.CylinderGeometry(0.022, 0.025, 0.17, 7),
    barStoolSeat: new THREE.CylinderGeometry(0.125, 0.115, 0.045, 12),
    barStoolStem: new THREE.CylinderGeometry(0.018, 0.022, 0.54, 8),
    barStoolFoot: new THREE.CylinderGeometry(0.12, 0.13, 0.020, 10),
    intCeilingStrip: new THREE.BoxGeometry(5.12, 0.035, 0.14),
    stairTread: createBeveledBox(0.68, 0.04, 0.22, 0.006, 0.003, 1),
    sofaBase: createBeveledBox(1.55, 0.30, 0.62, 0.030, 0.012, 1),
    sofaBack: createBeveledBox(1.55, 0.44, 0.14, 0.030, 0.012, 1),
  };

  geos.doorHandleStandoff.rotateX(Math.PI / 2);
  geos.planterRim.rotateX(Math.PI / 2);
  geos.balRailFront.rotateZ(Math.PI / 2);
  geos.balRailSide.rotateX(Math.PI / 2);

  _paddockGeoCache.hospitality.set(tier, geos);
  return geos;
}

function buildHospitality(params) {
  const { tv, slots, wear, look, tier, helpers } = params;
  const { drawBrandWithLook, drawTeamMark, drawWebBand } = helpers;
  const geos = getHospitalityGeos(tier);
  const owned = [];
  const root = new THREE.Group();

  const hosp = new THREE.Group();
  hosp.rotation.y = 0.28; // Architectural 3/4 view revealing facade, steps, terrace depth & roof signage
  root.add(hosp);

  // Studio contact shadow disc
  const shadow = createContactShadow(8.8, 5.2, 0.78);
  shadow.position.set(0, 0.003, 0.30);
  hosp.add(shadow);
  owned.push(shadow);

  // Shared PBR maps & materials
  const timber = getTimberDeckTextures(4, 2);
  const brushed = getBrushedMetalTextures(2, 2);
  const fabric = getFabricTextures(3, 3);
  const carbon = getCarbonTextures(3, 3);

  const archDarkMat = new THREE.MeshStandardMaterial({
    color: 0x1b1f29, roughness: 0.36, metalness: 0.54,
  });
  const archCladMat = new THREE.MeshStandardMaterial({
    color: 0x262c38, map: carbon.map, bumpMap: carbon.bumpMap, bumpScale: 0.004,
    roughness: 0.40, metalness: 0.36,
  });
  const aluMat = new THREE.MeshStandardMaterial({
    color: 0xc2cad8, roughness: 0.24, metalness: 0.88,
    roughnessMap: brushed.roughnessMap, bumpMap: brushed.bumpMap, bumpScale: 0.004,
  });
  const steelMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f2, roughness: 0.14, metalness: 0.94,
  });
  const timberMat = new THREE.MeshStandardMaterial({
    color: 0x9b7454, map: timber.map, bumpMap: timber.bumpMap, bumpScale: 0.012,
    roughness: 0.66, metalness: 0.04,
  });
  const warmWallMat = new THREE.MeshStandardMaterial({
    color: 0x564638, roughness: 0.68, metalness: 0.06,
  });
  const intFloorMat = new THREE.MeshStandardMaterial({
    color: 0x3b3530, roughness: 0.42, metalness: 0.12,
  });
  const barStoneMat = new THREE.MeshStandardMaterial({
    color: 0xd8d2c8, roughness: 0.22, metalness: 0.08,
  });
  const teamBandMat = new THREE.MeshStandardMaterial({
    color: hexColor(wear.body), roughness: 0.28, metalness: 0.18,
  });
  const teamTrimMat = new THREE.MeshStandardMaterial({
    color: hexColor(wear.trim), roughness: 0.30, metalness: 0.24,
  });
  const parasolFabricMat = new THREE.MeshStandardMaterial({
    color: 0xf0eee8, roughness: 0.84, metalness: 0.02,
    bumpMap: fabric.bumpMap, bumpScale: 0.006, side: THREE.DoubleSide,
  });
  const warmGlowMat = new THREE.MeshBasicMaterial({ color: 0xffe4b4 });
  const warmBottleMat = new THREE.MeshStandardMaterial({
    color: 0xc4954a, roughness: 0.18, metalness: 0.22, emissive: 0x5c3610, emissiveIntensity: 0.45,
  });
  const curtainGlassMat = new THREE.MeshPhysicalMaterial({
    color: 0x203a54, roughness: 0.06, metalness: 0.12,
    transparent: true, opacity: 0.34, clearcoat: 1.0, clearcoatRoughness: 0.04,
    depthWrite: false,
  });
  const balGlassMat = new THREE.MeshPhysicalMaterial({
    color: 0x7cb0d8, roughness: 0.07, metalness: 0.10,
    transparent: true, opacity: 0.32, clearcoat: 1.0, clearcoatRoughness: 0.04,
    depthWrite: false,
  });
  const stepStoneMat = new THREE.MeshStandardMaterial({
    color: 0x2d323e, roughness: 0.62, metalness: 0.18,
  });
  const soilMat = new THREE.MeshStandardMaterial({ color: 0x2c2218, roughness: 0.95 });
  const foliageDark = new THREE.MeshStandardMaterial({ color: 0x234c2b, roughness: 0.82 });
  const foliageMid = new THREE.MeshStandardMaterial({ color: 0x2f6838, roughness: 0.80 });
  const foliageLight = new THREE.MeshStandardMaterial({ color: 0x458048, roughness: 0.78 });

  owned.push(
    archDarkMat, archCladMat, aluMat, steelMat, timberMat, warmWallMat, intFloorMat,
    barStoneMat, teamBandMat, teamTrimMat, parasolFabricMat, warmGlowMat, warmBottleMat,
    curtainGlassMat, balGlassMat, stepStoneMat, soilMat, foliageDark, foliageMid, foliageLight
  );

  // ==========================================================================
  // A. TWO-TIER PLINTH, STRUCTURAL SHELL & CANTILEVERED SLABS
  // ==========================================================================
  const plBase = new THREE.Mesh(geos.plinthBase, archDarkMat);
  plBase.position.set(0, 0.07, 0.14);
  hosp.add(plBase);
  const plTop = new THREE.Mesh(geos.plinthTop, stepStoneMat);
  plTop.position.set(0, 0.21, 0.12);
  hosp.add(plTop);

  // Rear & side architectural walls enclosing genuine 2-storey open interior rooms!
  const backW = new THREE.Mesh(geos.backWall, warmWallMat);
  backW.position.set(0, 1.94, -1.36);
  hosp.add(backW);

  for (const sx of [-1, 1]) {
    const sw = new THREE.Mesh(geos.sideWall, archCladMat);
    sw.position.set(sx * 2.98, 1.94, 0.04);
    hosp.add(sw);
    // Exterior architectural vertical louver fins along both side elevations
    for (let fi = 0; fi < 5; fi++) {
      const fin = new THREE.Mesh(geos.sideFin, fi === 0 ? teamBandMat : aluMat);
      fin.position.set(sx * 3.09, 1.94, -1.10 + fi * 0.56);
      hosp.add(fin);
    }
    // Structural steel corner columns
    for (const sz of [-1.36, 1.46]) {
      const col = new THREE.Mesh(geos.cornerCol, archDarkMat);
      col.position.set(sx * 2.96, 1.98, sz);
      hosp.add(col);
    }
  }

  // Ground interior floor + cantilevered mezzanine slab + teak timber upper terrace deck!
  const gFloor = new THREE.Mesh(geos.intFloor, intFloorMat);
  gFloor.position.set(0, 0.30, 0.08);
  hosp.add(gFloor);
  const mezz = new THREE.Mesh(geos.mezzSlab, archDarkMat);
  mezz.position.set(0, 1.94, 0.22);
  hosp.add(mezz);
  // Subtle sleek team trim pinstripe running across the mezzanine slab edge
  const mezzStripeGeo = createBeveledBox(6.38, 0.042, 0.045, 0.008, 0.003, 1);
  owned.push(mezzStripeGeo);
  const mezzStripe = new THREE.Mesh(mezzStripeGeo, teamBandMat);
  mezzStripe.position.set(0, 1.94, 2.02);
  hosp.add(mezzStripe);

  // Teak timber decking on upper open VIP terrace!
  const tDeck = new THREE.Mesh(geos.terraceDeck, timberMat);
  tDeck.position.set(0, 2.05, 1.24);
  hosp.add(tDeck);
  const uFloor = new THREE.Mesh(geos.intFloor, timberMat);
  uFloor.position.set(0, 2.05, -0.30);
  hosp.add(uFloor);

  // ==========================================================================
  // B. DEEP WARM-LIT INTERIOR (BAR, BACKLIT BOTTLES, TABLES, STOOLS, STAIRS)
  // ==========================================================================
  // Real warm golden interior lighting illuminating the rooms through the glass!
  const warmLightL = new THREE.PointLight(0xffcb82, 4.2, 6.2, 1.4);
  warmLightL.position.set(-1.35, 1.62, 0.32);
  hosp.add(warmLightL);
  const warmLightR = new THREE.PointLight(0xffcb82, 3.8, 6.2, 1.4);
  warmLightR.position.set(1.35, 1.62, 0.32);
  hosp.add(warmLightR);
  const warmLightUp = new THREE.PointLight(0xffd292, 3.6, 5.8, 1.5);
  warmLightUp.position.set(0, 3.22, -0.25);
  hosp.add(warmLightUp);

  // Recessed warm ceiling LED coves on BOTH floors
  for (const [cy, cz] of [[1.80, 0.55], [1.80, -0.45], [3.42, -0.35]]) {
    const strip = new THREE.Mesh(geos.intCeilingStrip, warmGlowMat);
    strip.position.set(0, cy, cz);
    hosp.add(strip);
  }

  // Ground-Floor Back Feature Wall Team Branding Accent
  const intWallArt = createCanvasPanel(1.90, 0.92, (c, pw, ph) => {
    c.fillStyle = '#2d251e';
    c.fillRect(0, 0, pw, ph);
    c.fillStyle = wear.body;
    c.fillRect(0, 0, pw, 16);
    c.fillRect(0, ph - 16, pw, 16);
    drawTeamMark(c, tv, pw * 0.5, ph * 0.5, pw * 0.45, ph * 0.68, '#2d251e');
  }, { pw: 384, ph: 186, roughness: 0.45, emissive: '#ffdfaa', emissiveIntensity: 0.18 });
  intWallArt.position.set(0, 1.18, -1.26);
  hosp.add(intWallArt);
  owned.push(intWallArt);

    // Ground-Floor Hospitality Bar Counter (left bay) + Glowing Backlit Bottle Shelf + Espresso Machine + 4 Bar Stools
  const barBack = new THREE.Mesh(geos.barBackUnit, archDarkMat);
  barBack.position.set(-1.62, 1.00, -1.16);
  hosp.add(barBack);
  // Warm golden backlit bar backsplash behind the shelves
  const backGlowGeo = new THREE.PlaneGeometry(2.04, 1.08);
  const backGlowMat = new THREE.MeshBasicMaterial({ color: 0xffe0a4 });
  owned.push(backGlowGeo, backGlowMat);
  const backGlow = new THREE.Mesh(backGlowGeo, backGlowMat);
  backGlow.position.set(-1.62, 1.06, -1.01);
  hosp.add(backGlow);

  const bottleMats = [];
  for (let si = 0; si < 3; si++) {
    const sy = 0.74 + si * 0.30;
    const shelf = new THREE.Mesh(geos.barShelf, archDarkMat);
    shelf.position.set(-1.62, sy, -0.92);
    hosp.add(shelf);
    for (let bi = 0; bi < 8; bi++) {
      bottleMats.push(matTRS(-2.46 + bi * 0.24, sy + 0.10, -0.90));
    }
  }
  addInstanced(hosp, geos.bottleCyl, warmBottleMat, bottleMats);

  const barCtr = new THREE.Mesh(geos.barCounter, archCladMat);
  barCtr.position.set(-1.60, 0.70, 0.08);
  hosp.add(barCtr);
  const barTop = new THREE.Mesh(geos.barTop, barStoneMat);
  barTop.position.set(-1.60, 1.10, 0.08);
  hosp.add(barTop);
  // Sleek stainless commercial espresso machine & cups on bar counter
  const espGeo = createBeveledBox(0.46, 0.24, 0.28, 0.016, 0.008, 1);
  owned.push(espGeo);
  const esp = new THREE.Mesh(espGeo, steelMat);
  esp.position.set(-2.22, 1.24, 0.02);
  hosp.add(esp);
  // Warm under-counter bar LED accent strip
  const barLedGeo = new THREE.BoxGeometry(2.16, 0.026, 0.03);
  owned.push(barLedGeo);
  const barLed = new THREE.Mesh(barLedGeo, warmGlowMat);
  barLed.position.set(-1.60, 1.04, 0.365);
  hosp.add(barLed);

  // 4 Chrome & Team-Upholstered Bar Stools along the bar front
  for (let si = 0; si < 4; si++) {
    const sx = -2.35 + si * 0.50;
    const sz = 0.62;
    const ft = new THREE.Mesh(geos.barStoolFoot, steelMat);
    ft.position.set(sx, 0.33, sz);
    hosp.add(ft);
    const st = new THREE.Mesh(geos.barStoolStem, steelMat);
    st.position.set(sx, 0.60, sz);
    hosp.add(st);
    const seat = new THREE.Mesh(geos.barStoolSeat, teamBandMat);
    seat.position.set(sx, 0.89, sz);
    hosp.add(seat);
  }

  // Ground-Floor VIP Bistro Tables & Stools (right bay)
  for (const [tx, tz] of [[1.10, 0.52], [2.12, 0.52], [1.55, -0.35]]) {
    const tf = new THREE.Mesh(geos.terraceTableFoot, steelMat);
    tf.position.set(tx, 0.33, tz);
    hosp.add(tf);
    const tl = new THREE.Mesh(geos.terraceTableLeg, archDarkMat);
    tl.position.set(tx, 0.59, tz);
    hosp.add(tl);
    const tt = new THREE.Mesh(geos.terraceTableTop, barStoneMat);
    tt.position.set(tx, 0.86, tz);
    hosp.add(tt);
    for (const cs of [-0.36, 0.36]) {
      const cf = new THREE.Mesh(geos.barStoolFoot, steelMat);
      cf.position.set(tx + cs, 0.33, tz);
      hosp.add(cf);
      const cst = new THREE.Mesh(geos.barStoolStem, steelMat);
      cst.position.set(tx + cs, 0.52, tz);
      cst.scale.y = 0.72;
      hosp.add(cst);
      const cse = new THREE.Mesh(geos.barStoolSeat, archDarkMat);
      cse.position.set(tx + cs, 0.72, tz);
      hosp.add(cse);
    }
  }

  // Interior Open-Riser Architectural Staircase (rear right corner ascending to upper lounge)
  for (let st = 0; st < 7; st++) {
    const tr = new THREE.Mesh(geos.stairTread, timberMat);
    tr.position.set(2.42, 0.44 + st * 0.21, -0.98 + st * 0.16);
    hosp.add(tr);
  }

  // Upper-Floor Interior Lounge Sofas & Dining Table (behind upper sliding glass wall)
  for (const sx of [-1.45, 1.45]) {
    const sb = new THREE.Mesh(geos.sofaBase, archDarkMat);
    sb.position.set(sx, 2.22, -0.78);
    hosp.add(sb);
    const sBk = new THREE.Mesh(geos.sofaBack, teamBandMat);
    sBk.position.set(sx, 2.48, -1.04);
    hosp.add(sBk);
  }
  const uTblTop = new THREE.Mesh(geos.terraceTableTop, barStoneMat);
  uTblTop.scale.set(1.5, 1, 1.5);
  uTblTop.position.set(0, 2.66, -0.45);
  hosp.add(uTblTop);
  const uTblLeg = new THREE.Mesh(geos.terraceTableLeg, steelMat);
  uTblLeg.position.set(0, 2.38, -0.45);
  hosp.add(uTblLeg);

  // ==========================================================================
  // C. FRAMED TINTED GLASS FACADE WITH MULLIONS, TRANSOMS & ENTRANCE DOORS
  // ==========================================================================
  // Ground-floor curtain wall (z = 1.46)
  const gGlass = new THREE.Mesh(geos.groundGlass, curtainGlassMat);
  gGlass.position.set(0, 1.09, 1.45);
  hosp.add(gGlass);

  // Vertical anodized mullions framing glass bays & center double entrance door
  for (const mx of [-2.82, -1.78, -0.74, 0.74, 1.78, 2.82]) {
    const mul = new THREE.Mesh(geos.mullionGround, aluMat);
    mul.position.set(mx, 1.09, 1.47);
    hosp.add(mul);
  }
  // Horizontal curtain-wall transoms (top, door-head, and lower sill rail)
  for (const ty of [0.31, 1.84]) {
    const tr = new THREE.Mesh(geos.transomBar, aluMat);
    tr.position.set(0, ty, 1.47);
    hosp.add(tr);
  }

  // Double-Leaf Glazed Entrance Doors (centered x = -0.72 .. +0.72) with Tubular Stainless Pull Handles!
  const dHead = new THREE.Mesh(geos.doorHeader, archDarkMat);
  dHead.position.set(0, 1.82, 1.49);
  hosp.add(dHead);
  for (const dx of [-0.70, -0.028, 0.028, 0.70]) {
    const stile = new THREE.Mesh(geos.doorFrameStile, aluMat);
    stile.position.set(dx, 1.06, 1.49);
    hosp.add(stile);
  }
  for (const sx of [-1, 1]) {
    const kick = new THREE.Mesh(geos.doorKickPlate, aluMat);
    kick.position.set(sx * 0.36, 0.38, 1.49);
    hosp.add(kick);
    // Tall vertical stainless tubular pull handle + upper/lower standoffs!
    const hBar = new THREE.Mesh(geos.doorHandleBar, steelMat);
    hBar.position.set(sx * 0.11, 1.06, 1.565);
    hosp.add(hBar);
    for (const hy of [0.84, 1.28]) {
      const so = new THREE.Mesh(geos.doorHandleStandoff, steelMat);
      so.position.set(sx * 0.11, hy, 1.525);
      hosp.add(so);
    }
  }

  // Upper-Floor Recessed Curtain-Wall Glass & Mullions (set back at z = 0.56 behind open terrace!)
  const uGlass = new THREE.Mesh(geos.upperGlass, curtainGlassMat);
  uGlass.position.set(0, 2.75, 0.56);
  hosp.add(uGlass);
  for (const mx of [-2.82, -1.70, -0.58, 0.58, 1.70, 2.82]) {
    const mul = new THREE.Mesh(geos.mullionUpper, aluMat);
    mul.position.set(mx, 2.75, 0.58);
    hosp.add(mul);
  }
  for (const ty of [2.06, 3.44]) {
    const tr = new THREE.Mesh(geos.transomBar, aluMat);
    tr.position.set(0, ty, 0.58);
    hosp.add(tr);
  }

  // ==========================================================================
  // D. ENTRANCE STEPS WITH STAINLESS HANDRAILS & ARCHITECTURAL PLANTERS
  // ==========================================================================
  const st1 = new THREE.Mesh(geos.step1, stepStoneMat);
  st1.position.set(0, 0.045, 1.98);
  hosp.add(st1);
  const st2 = new THREE.Mesh(geos.step2, stepStoneMat);
  st2.position.set(0, 0.135, 1.84);
  hosp.add(st2);
  const st3 = new THREE.Mesh(geos.step3, stepStoneMat);
  st3.position.set(0, 0.225, 1.70);
  hosp.add(st3);

  // Brushed aluminum stair-nosing strips + team welcome carpet
  for (const [ny, nz] of [[0.092, 2.43], [0.182, 2.14], [0.272, 1.86]]) {
    const nos = new THREE.Mesh(geos.stepNosing, aluMat);
    nos.position.set(0, ny, nz);
    hosp.add(nos);
  }
  const wMat = new THREE.Mesh(geos.welcomeMat, teamBandMat);
  wMat.position.set(0, 0.012, 2.82);
  hosp.add(wMat);

  // Brushed-stainless entrance handrails on both sides of the steps
  for (const sx of [-1.02, 1.02]) {
    const hr = new THREE.Mesh(geos.stairHandrail, steelMat);
    hr.position.set(sx, 0.26, 1.54);
    hosp.add(hr);
    // Upper & lower vertical handrail posts with bolted floor flanges
    const pTop = new THREE.Mesh(geos.railPost, steelMat);
    pTop.position.set(sx, 0.62, 1.72);
    hosp.add(pTop);
    const pBot = new THREE.Mesh(geos.railPost, steelMat);
    pBot.scale.y = 0.88;
    pBot.position.set(sx, 0.36, 2.38);
    hosp.add(pBot);
    const flTop = new THREE.Mesh(geos.railFlange, steelMat);
    flTop.position.set(sx, 0.275, 1.72);
    hosp.add(flTop);
    const flBot = new THREE.Mesh(geos.railFlange, steelMat);
    flBot.position.set(sx, 0.095, 2.38);
    hosp.add(flBot);
  }

  // Architectural Planters with Multi-Tone Sculpted Ornamental Greenery flanking the entrance!
  const shrubMatsDark = [];
  const shrubMatsMid = [];
  const shrubMatsLight = [];
  const planterPositions = [
    [-1.58, 0.24, 1.98],
    [1.58, 0.24, 1.98],
    [-2.78, 0.24, 1.92],
    [2.78, 0.24, 1.92],
  ];
  for (const [px, py, pz] of planterPositions) {
    const pBox = new THREE.Mesh(geos.planterBox, archCladMat);
    pBox.position.set(px, py, pz);
    hosp.add(pBox);
    const pRim = new THREE.Mesh(geos.planterRim, teamBandMat);
    pRim.position.set(px, py + 0.245, pz);
    hosp.add(pRim);
    const pSoil = new THREE.Mesh(geos.planterSoil, soilMat);
    pSoil.position.set(px, py + 0.21, pz);
    hosp.add(pSoil);
    const stem = new THREE.Mesh(geos.shrubStem, soilMat);
    stem.position.set(px, py + 0.31, pz);
    hosp.add(stem);

    // Crisp sculpted multi-cluster boxwood/olive foliage (16 varied organic leaf clusters per planter)
    shrubMatsDark.push(
      matTRS(px - 0.13, py + 0.36, pz - 0.08, 0.2, 0.4, 0, 0.62),
      matTRS(px + 0.13, py + 0.35, pz + 0.08, 0.5, 1.1, 0, 0.60),
      matTRS(px, py + 0.38, pz - 0.12, 0.1, 2.0, 0, 0.58),
      matTRS(px - 0.14, py + 0.40, pz + 0.09, 0.3, 2.7, 0, 0.54),
      matTRS(px + 0.11, py + 0.39, pz - 0.11, 0.4, 0.9, 0, 0.56)
    );
    shrubMatsMid.push(
      matTRS(px, py + 0.46, pz, 0.3, 0.7, 0.2, 0.72),
      matTRS(px - 0.12, py + 0.46, pz + 0.07, 0.4, 1.5, 0, 0.56),
      matTRS(px + 0.13, py + 0.47, pz - 0.04, 0.2, 2.4, 0, 0.58),
      matTRS(px + 0.02, py + 0.45, pz + 0.12, 0.6, 0.5, 0, 0.52),
      matTRS(px - 0.09, py + 0.49, pz - 0.09, 0.1, 1.2, 0, 0.52),
      matTRS(px + 0.09, py + 0.51, pz + 0.08, 0.3, 2.9, 0, 0.48)
    );
    shrubMatsLight.push(
      matTRS(px + 0.02, py + 0.58, pz + 0.03, 0.1, 0.9, 0.3, 0.52),
      matTRS(px - 0.09, py + 0.55, pz + 0.04, 0.6, 1.8, 0, 0.44),
      matTRS(px + 0.10, py + 0.54, pz - 0.03, 0.2, 2.6, 0, 0.44),
      matTRS(px - 0.03, py + 0.56, pz - 0.08, 0.5, 0.3, 0, 0.42),
      matTRS(px + 0.05, py + 0.61, pz - 0.02, 0.3, 1.4, 0, 0.38)
    );
  }
  addInstanced(hosp, geos.shrubLobe, foliageDark, shrubMatsDark);
  addInstanced(hosp, geos.shrubLobe, foliageMid, shrubMatsMid);
  addInstanced(hosp, geos.shrubLobe, foliageLight, shrubMatsLight);

  // ==========================================================================
  // E. UPPER VIP TERRACE: GLASS BALUSTRADE, SCULPTED PARASOLS & LOUNGE FURNITURE
  // ==========================================================================
  const balY = 2.40;
  const balFrontZ = 1.94;
  // Translucent smoked safety glass panels (front + left/right returns)
  const bgF = new THREE.Mesh(geos.balGlassFront, balGlassMat);
  bgF.position.set(0, balY, balFrontZ);
  hosp.add(bgF);
  for (const sx of [-2.98, 2.98]) {
    const bgS = new THREE.Mesh(geos.balGlassSide, balGlassMat);
    bgS.position.set(sx, balY, 1.26);
    hosp.add(bgS);
    const brS = new THREE.Mesh(geos.balRailSide, steelMat);
    brS.position.set(sx, balY + 0.36, 1.26);
    hosp.add(brS);
  }
  // Brushed stainless vertical balustrade posts & continuous top tubular handrail
  for (const bx of [-2.98, -1.98, -0.99, 0, 0.99, 1.98, 2.98]) {
    const bp = new THREE.Mesh(geos.balPost, steelMat);
    bp.position.set(bx, balY, balFrontZ);
    hosp.add(bp);
  }
  const brF = new THREE.Mesh(geos.balRailFront, steelMat);
  brF.position.set(0, balY + 0.36, balFrontZ);
  hosp.add(brF);

  // 2 Sculpted Octagonal Architectural Patio Parasols + Terrace Bistro Tables & Chairs!
  for (const px of [-1.62, 1.62]) {
    const pz = 1.24;
    const pBase = new THREE.Mesh(geos.parasolBase, archDarkMat);
    pBase.position.set(px, 2.08, pz);
    hosp.add(pBase);
    const pPole = new THREE.Mesh(geos.parasolPole, steelMat);
    pPole.position.set(px, 2.74, pz);
    hosp.add(pPole);
    const canopy = new THREE.Mesh(geos.parasolCanopy, parasolFabricMat);
    canopy.position.set(px, 3.16, pz);
    hosp.add(canopy);
    const fin = new THREE.Mesh(geos.parasolFinial, teamBandMat);
    fin.position.set(px, 3.41, pz);
    hosp.add(fin);

    // 8 underside structural parasol ribs
    for (let ri = 0; ri < 8; ri++) {
      const a = (ri / 8) * Math.PI * 2;
      const rib = new THREE.Mesh(geos.parasolRib, aluMat);
      rib.position.set(px + Math.cos(a) * 0.34, 3.24, pz + Math.sin(a) * 0.34);
      rib.rotation.z = Math.PI * 0.38;
      rib.rotation.y = -a;
      hosp.add(rib);
    }

    // Terrace lounge table & 2 chairs flanking each parasol
    const tFoot = new THREE.Mesh(geos.terraceTableFoot, steelMat);
    tFoot.position.set(px, 2.08, pz + 0.24);
    hosp.add(tFoot);
    const tLeg = new THREE.Mesh(geos.terraceTableLeg, steelMat);
    tLeg.position.set(px, 2.34, pz + 0.24);
    hosp.add(tLeg);
    const tTop = new THREE.Mesh(geos.terraceTableTop, barStoneMat);
    tTop.position.set(px, 2.61, pz + 0.24);
    hosp.add(tTop);

    for (const cs of [-0.46, 0.46]) {
      const ch = new THREE.Group();
      ch.position.set(px + cs, 2.07, pz + 0.24);
      ch.rotation.y = cs < 0 ? Math.PI * 0.42 : -Math.PI * 0.42;
      const cSeat = new THREE.Mesh(geos.chairSeat, teamBandMat);
      cSeat.position.y = 0.32;
      ch.add(cSeat);
      const cBack = new THREE.Mesh(geos.chairBack, archDarkMat);
      cBack.position.set(0, 0.48, -0.14);
      cBack.rotation.x = -0.12;
      ch.add(cBack);
      for (const lx of [-0.12, 0.12]) {
        for (const lz of [-0.11, 0.11]) {
          const leg = new THREE.Mesh(geos.chairLeg, steelMat);
          leg.position.set(lx, 0.16, lz);
          ch.add(leg);
        }
      }
      hosp.add(ch);
    }
  }

  // Center terrace cocktail bistro table between the two parasols
  const cFoot = new THREE.Mesh(geos.terraceTableFoot, steelMat);
  cFoot.position.set(0, 2.08, 1.32);
  hosp.add(cFoot);
  const cLeg = new THREE.Mesh(geos.terraceTableLeg, steelMat);
  cLeg.scale.y = 1.25;
  cLeg.position.set(0, 2.40, 1.32);
  hosp.add(cLeg);
  const cTop = new THREE.Mesh(geos.terraceTableTop, barStoneMat);
  cTop.position.set(0, 2.74, 1.32);
  hosp.add(cTop);

  // ==========================================================================
  // F. CANTILEVERED ARCHITECTURAL ROOF FASCIA WITH LIT TEAM SIGNAGE ('hospitality')
  // ==========================================================================
  const roofY = 3.74;
  const roofCrown = new THREE.Mesh(geos.roofCrown, archDarkMat);
  roofCrown.position.set(0, roofY, 0.26);
  hosp.add(roofCrown);

  // Crisp upper architectural team-trim cornice lip
  const roofLip = new THREE.Mesh(geos.roofLip, teamTrimMat);
  roofLip.position.set(0, roofY + 0.31, 0.26);
  hosp.add(roofLip);

  // 7 Recessed Warm Down-Firing Soffit Spotlights under the Roof Overhang
  for (let si = -3; si <= 3; si++) {
    const spot = new THREE.Mesh(geos.roofSoffitSpot, warmGlowMat);
    spot.position.set(si * 0.88, roofY - 0.285, 1.72);
    hosp.add(spot);
  }

  // Brushed aluminum architectural light-box bezel framing the lit roof fascia signage
  const fFrame = new THREE.Mesh(geos.roofFasciaFrame, aluMat);
  fFrame.position.set(0, roofY, 2.13);
  hosp.add(fFrame);

  // Lit Roof Fascia Team Signage Panel (Exact 1:1 square texels, backlit emissive glow!)
  const sw = 5.98;
  const sh = 0.46;
  const signPW = tier === 'phone' ? 1200 : 1800;
  const signPH = Math.round(signPW * (sh / sw));

  const spotMesh = createCanvasPanel(sw, sh, (c, pw, ph) => {
    const bg = wear.body;
    c.fillStyle = bg;
    c.fillRect(0, 0, pw, ph);

    // Subtle illuminated light-box center glow + architectural metallic gradient
    const gl = c.createLinearGradient(0, 0, 0, ph);
    gl.addColorStop(0, 'rgba(255,255,255,0.22)');
    gl.addColorStop(0.5, 'rgba(255,255,255,0.04)');
    gl.addColorStop(1, 'rgba(0,0,0,0.20)');
    c.fillStyle = gl;
    c.fillRect(0, 0, pw, ph);

    c.fillStyle = wear.trim;
    c.fillRect(0, 0, pw, Math.round(ph * 0.08));
    if (look && look.web) {
      drawWebBand(c, look, 0, ph - Math.round(ph * 0.14), pw, Math.round(ph * 0.12), 0);
    }

    // Left illuminated team emblem
    drawTeamMark(c, tv, pw * 0.11, ph * 0.52, pw * 0.15, ph * 0.72, bg);

    // Main hospitality partner logo OR bold lit team hospitality wordmark (auto-fit maxWidth!)
    if (slots.hospitality) {
      drawBrandWithLook(c, tv, look, slots.hospitality, pw * 0.56, ph * 0.52, pw * 0.66, ph * 0.68, {
        hc: ph * 0.74,
        surface: bg,
      });
    } else {
      c.font = `800 ${Math.round(ph * 0.54)}px ${FONT}`;
      c.fillStyle = inkOnHex(bg);
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      const label = `${String(tv.short || tv.name || 'F1 TEAM').toUpperCase()} HOSPITALITY`;
      c.fillText(label, pw * 0.56, ph * 0.52, pw * 0.72);
    }
  }, {
    pw: signPW,
    ph: signPH,
    roughness: 0.24,
    metalness: 0.12,
    emissive: '#ffffff',
    emissiveIntensity: 0.24,
  });
  spotMesh.position.set(0, roofY, 2.155);
  hosp.add(spotMesh);
  owned.push(spotMesh);

  return {
    root,
    spotMesh,
    sw,
    sh,
    spotId: 'hospitality',
    cameraPreset: {
      fov: 27,
      fitW: 7.55,
      fitH: 4.35,
      margin: 1.13,
      minDist: 9.4,
      camOffsetX: -0.78,
      camY: 2.38,
      target: [0.0, 1.92, 0.30],
    },
    dispose: () => disposeList(owned),
  };
}

// ============================================================================
// PUBLIC ENTRY POINT
// ============================================================================
export function buildPaddockItem(kind, params) {
  const tier = params.tier === 'phone' ? 'phone' : 'full';
  const opts = { ...params, tier };
  if (kind === 'backdrop') return buildMediaBackdrop(opts);
  if (kind === 'transporter') return buildTransporter(opts);
  return buildHospitality(opts);
}
