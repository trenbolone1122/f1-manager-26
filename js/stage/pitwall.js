/**
 * pitwall.js — High-detail procedural 3D F1 Pit Wall Command Stand ("Prat Perch")
 * and Pole-Mounted Pit Board for the Liveries 3D Studio stage.
 *
 * Static geometries are cached once per tier ('full' | 'phone') so repeated team
 * renders only build team-tinted materials and crisp 1:1-aspect sRGB branding textures.
 */
import * as THREE from 'three';
import {
  getCarbonTextures,
  getBrushedMetalTextures,
  getVentTextures,
  getFabricTextures,
  getDeckRubberTextures,
  createBeveledBox,
  createHollowFrame,
  createTubeSweep,
  addInstanced,
  matTRS,
  createContactShadow,
  createCanvasPanel,
  disposeList,
} from './stage-kit.js';

const FONT = 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
const LIGHT = '#f2f4f8';

const _geoCache = new Map();

function buildSideCheekGeo(tier) {
  // Aerodynamic forward-raked C-profile structural cheek upright (extruded in X)
  const s = new THREE.Shape();
  s.moveTo(-0.82, 0.14);
  s.lineTo(0.76, 0.14);
  s.lineTo(0.84, 0.28);
  s.lineTo(0.82, 1.02);
  s.quadraticCurveTo(0.78, 1.08, 0.66, 1.08);
  s.lineTo(0.56, 1.08);
  s.lineTo(0.58, 2.28);
  s.quadraticCurveTo(0.62, 2.40, 0.80, 2.44);
  s.lineTo(0.88, 2.48);
  s.lineTo(0.86, 2.58);
  s.lineTo(-0.74, 2.66);
  s.quadraticCurveTo(-0.88, 2.64, -0.88, 2.48);
  s.lineTo(-0.84, 0.22);
  s.closePath();

  // Glazed side wind-screen aperture cut cleanly through the upper cheek
  const win = new THREE.Path();
  win.moveTo(-0.62, 1.12);
  win.lineTo(0.38, 1.12);
  win.lineTo(0.42, 2.28);
  win.lineTo(-0.60, 2.34);
  win.closePath();
  s.holes.push(win);

  const bevel = tier === 'phone' ? 0.008 : 0.014;
  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 0.088,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: tier === 'phone' ? 1 : 3,
    curveSegments: tier === 'phone' ? 4 : 10,
  });
  geo.translate(0, 0, -0.044);
  geo.rotateY(Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

function buildCanopyAirfoilGeo(width, tier) {
  // Swept curved cantilevered canopy roof shell extruded across stand width (X)
  const s = new THREE.Shape();
  s.moveTo(-0.92, 0.08);
  s.quadraticCurveTo(0.05, 0.22, 1.02, 0.02);
  s.lineTo(1.06, -0.06);
  s.lineTo(0.92, -0.14);
  s.quadraticCurveTo(0.08, 0.04, -0.86, -0.04);
  s.lineTo(-0.94, 0.02);
  s.closePath();

  const b = tier === 'phone' ? 0.007 : 0.014;
  const geo = new THREE.ExtrudeGeometry(s, {
    depth: width - 2 * b,
    bevelEnabled: true,
    bevelThickness: b,
    bevelSize: b * 0.7,
    bevelSegments: tier === 'phone' ? 1 : 2,
    curveSegments: tier === 'phone' ? 5 : 14,
  });
  geo.translate(0, 0, -(width - 2 * b) * 0.5);
  geo.rotateY(Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

function buildSeatPedestalGeo(tier) {
  const segs = tier === 'phone' ? 12 : 28;
  const pts = [
    new THREE.Vector2(0.002, 0.000),
    new THREE.Vector2(0.165, 0.000),
    new THREE.Vector2(0.165, 0.016),
    new THREE.Vector2(0.142, 0.024),
    new THREE.Vector2(0.068, 0.042),
    new THREE.Vector2(0.036, 0.055),
    new THREE.Vector2(0.034, 0.285),
    new THREE.Vector2(0.024, 0.292),
    new THREE.Vector2(0.022, 0.445),
    new THREE.Vector2(0.060, 0.460),
    new THREE.Vector2(0.002, 0.465),
  ];
  const geo = new THREE.LatheGeometry(pts, segs);
  geo.computeVertexNormals();
  return geo;
}

function buildBucketBackrestGeo(tier) {
  // Ergonomic contoured racing bucket backrest profile
  const s = new THREE.Shape();
  s.moveTo(-0.175, 0.00);
  s.lineTo(0.175, 0.00);
  s.quadraticCurveTo(0.205, 0.20, 0.185, 0.42);
  s.quadraticCurveTo(0.165, 0.56, 0.115, 0.61);
  s.quadraticCurveTo(0.0, 0.65, -0.115, 0.61);
  s.quadraticCurveTo(-0.165, 0.56, -0.185, 0.42);
  s.quadraticCurveTo(-0.205, 0.20, -0.175, 0.00);
  s.closePath();

  const slot = new THREE.Path();
  slot.moveTo(-0.075, 0.43);
  slot.lineTo(0.075, 0.43);
  slot.lineTo(0.070, 0.475);
  slot.lineTo(-0.070, 0.475);
  slot.closePath();
  s.holes.push(slot);

  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 0.038,
    bevelEnabled: true,
    bevelThickness: 0.011,
    bevelSize: 0.009,
    bevelSegments: tier === 'phone' ? 1 : 2,
    curveSegments: tier === 'phone' ? 4 : 10,
  });
  geo.translate(0, 0, -0.019);
  geo.computeVertexNormals();
  return geo;
}

function buildMonitorHoodGeo(w, h, depth, tier) {
  const s = new THREE.Shape();
  const hw = w * 0.5, hh = h * 0.5;
  const t = 0.012;
  s.moveTo(-hw, -hh * 0.15);
  s.lineTo(-hw, hh);
  s.lineTo(hw, hh);
  s.lineTo(hw, -hh * 0.15);
  s.lineTo(hw - t, -hh * 0.15);
  s.lineTo(hw - t, hh - t);
  s.lineTo(-hw + t, hh - t);
  s.lineTo(-hw + t, -hh * 0.15);
  s.closePath();

  const geo = new THREE.ExtrudeGeometry(s, {
    depth,
    bevelEnabled: tier !== 'phone',
    bevelThickness: 0.003,
    bevelSize: 0.002,
    bevelSegments: 1,
  });
  geo.computeVertexNormals();
  return geo;
}

function buildRadiationShieldGeo(tier) {
  const segs = tier === 'phone' ? 10 : 22;
  const pts = [new THREE.Vector2(0.002, 0.0)];
  const plates = 6;
  for (let i = 0; i < plates; i++) {
    const y0 = i * 0.024;
    pts.push(new THREE.Vector2(0.044, y0));
    pts.push(new THREE.Vector2(0.056, y0 + 0.006));
    pts.push(new THREE.Vector2(0.056, y0 + 0.012));
    pts.push(new THREE.Vector2(0.036, y0 + 0.018));
  }
  pts.push(new THREE.Vector2(0.058, plates * 0.024));
  pts.push(new THREE.Vector2(0.046, plates * 0.024 + 0.014));
  pts.push(new THREE.Vector2(0.002, plates * 0.024 + 0.018));
  const geo = new THREE.LatheGeometry(pts, segs);
  geo.computeVertexNormals();
  return geo;
}

function buildSculptedTorsoGeo(tier) {
  // Anatomically tapered softshell jacket torso (broad shoulders tapering smoothly to waist)
  const segs = tier === 'phone' ? 12 : 22;
  const pts = [
    new THREE.Vector2(0.002, 0.00),
    new THREE.Vector2(0.145, 0.00),
    new THREE.Vector2(0.155, 0.06),
    new THREE.Vector2(0.165, 0.18),
    new THREE.Vector2(0.190, 0.32),
    new THREE.Vector2(0.208, 0.42),
    new THREE.Vector2(0.175, 0.475),
    new THREE.Vector2(0.082, 0.505),
    new THREE.Vector2(0.002, 0.510),
  ];
  const geo = new THREE.LatheGeometry(pts, segs);
  geo.scale(1.06, 1.0, 0.60); // Realistic human chest aspect (wider across shoulders than depth)
  geo.computeVertexNormals();
  return geo;
}

function buildSculptedHeadGeo(tier) {
  // Natural oval head with tapered chin/jaw (NOT a plain sphere)
  const segs = tier === 'phone' ? 12 : 22;
  const pts = [
    new THREE.Vector2(0.002, -0.108),
    new THREE.Vector2(0.044, -0.095),
    new THREE.Vector2(0.068, -0.055),
    new THREE.Vector2(0.082, -0.005),
    new THREE.Vector2(0.088, 0.042),
    new THREE.Vector2(0.080, 0.084),
    new THREE.Vector2(0.050, 0.112),
    new THREE.Vector2(0.002, 0.120),
  ];
  const geo = new THREE.LatheGeometry(pts, segs);
  geo.scale(0.94, 1.0, 1.06);
  geo.computeVertexNormals();
  return geo;
}

function getTierGeos(tier) {
  if (_geoCache.has(tier)) return _geoCache.get(tier);
  const lo = tier === 'phone';
  const bs = lo ? 1 : 2;
  const rSeg = lo ? 8 : 18;

  const g = {
    // Plinth & deck
    plinthLower: createBeveledBox(4.92, 0.115, 1.72, 0.025, 0.010, bs),
    plinthStep: createBeveledBox(4.78, 0.042, 1.56, 0.018, 0.008, bs),
    deckMat: createBeveledBox(4.56, 0.016, 1.12, 0.010, 0.004, 1),
    forkPocket: new THREE.BoxGeometry(0.28, 0.068, 0.05),
    footPad: new THREE.CylinderGeometry(0.052, 0.062, 0.024, rSeg),
    cornerGuard: createBeveledBox(0.14, 0.155, 0.14, 0.014, 0.006, 1),

    // Lower front structural chassis & cabinet bays
    frontChassis: createBeveledBox(4.60, 0.80, 0.44, 0.018, 0.010, bs),
    fasciaSurround: createHollowFrame(4.54, 0.52, 0.032, 0.036, 0.005, bs),
    fasciaBack: createBeveledBox(4.48, 0.47, 0.020, 0.010, 0.004, 1),
    cabDoor: createBeveledBox(0.98, 0.250, 0.028, 0.010, 0.005, bs),
    cabVentPlate: new THREE.PlaneGeometry(0.84, 0.160),
    cabHandleBar: createTubeSweep([
      [-0.088, 0, -0.012],
      [-0.082, 0, 0.020],
      [0.082, 0, 0.020],
      [0.088, 0, -0.012],
    ], 0.007, lo ? 8 : 16, lo ? 5 : 10),
    ledDot: new THREE.CylinderGeometry(0.0055, 0.0055, 0.006, 8),

    // Side structural cheeks, left branding wing & glass windscreens
    sideCheek: buildSideCheekGeo(tier),
    sideWingFrame: createHollowFrame(0.60, 1.10, 0.028, 0.040, 0.005, bs),
    sideWingBack: createBeveledBox(0.540, 1.040, 0.016, 0.010, 0.004, 1),
    glassPane: new THREE.BoxGeometry(0.014, 1.24, 1.04),
    glassFritBorder: createHollowFrame(1.04, 1.24, 0.034, 0.044, 0.002, 1),
    spiderClamp: new THREE.CylinderGeometry(0.024, 0.024, 0.056, rSeg),

    // Strategy desk, wrist pad, keyboards & intercoms
    deskSlab: createBeveledBox(4.66, 0.056, 0.94, 0.022, 0.010, bs),
    deskFrontTrim: createBeveledBox(4.64, 0.034, 0.042, 0.008, 0.005, bs),
    wristPad: createBeveledBox(4.44, 0.026, 0.072, 0.012, 0.008, bs),
    cableTrough: new THREE.BoxGeometry(4.36, 0.018, 0.068),
    kbTray: createBeveledBox(0.42, 0.016, 0.175, 0.008, 0.004, 1),
    kbBlockMain: createBeveledBox(0.28, 0.016, 0.115, 0.004, 0.003, 1),
    kbBlockNum: createBeveledBox(0.075, 0.016, 0.115, 0.004, 0.003, 1),
    mouseBody: createBeveledBox(0.062, 0.026, 0.105, 0.024, 0.008, 1),
    intercomWedge: createBeveledBox(0.235, 0.046, 0.135, 0.008, 0.005, 1),
    intercomBtn: createBeveledBox(0.022, 0.016, 0.018, 0.003, 0.002, 1),
    intercomKnob: new THREE.CylinderGeometry(0.011, 0.013, 0.022, lo ? 7 : 14),
    intercomCord: createTubeSweep([
      [0.095, 0.018, -0.02],
      [0.145, 0.014, -0.08],
      [0.125, -0.012, -0.17],
      [0.055, -0.055, -0.24],
    ], 0.0045, lo ? 8 : 20, 5),

    // Canopy, overhead LEDs & structural stanchions
    canopyShell: buildCanopyAirfoilGeo(5.16, tier),
    canopyTopSkin: createBeveledBox(4.92, 0.024, 1.54, 0.025, 0.008, bs),
    canopyRib: createBeveledBox(0.045, 0.056, 1.48, 0.008, 0.004, 1),
    canopyFasciaFrame: createHollowFrame(4.98, 0.275, 0.022, 0.036, 0.005, bs),
    canopyFasciaBack: createBeveledBox(4.90, 0.225, 0.018, 0.008, 0.004, 1),
    canopyLedBar: createBeveledBox(4.42, 0.018, 0.052, 0.006, 0.003, 1),
    gantryPost: createBeveledBox(0.058, 1.54, 0.068, 0.012, 0.006, bs),
    gantryRail: createBeveledBox(4.62, 0.042, 0.048, 0.008, 0.004, 1),

    // Monitors (lower row 5x + upper row 5x) + articulated arms + cable looms (hoods clear bezels by >= 20 mm!)
    monLowerChassis: createBeveledBox(0.77, 0.275, 0.042, 0.012, 0.006, 1),
    monLowerBezel: createHollowFrame(0.77, 0.275, 0.018, 0.016, 0.003, 1),
    monLowerHood: buildMonitorHoodGeo(0.812, 0.316, 0.066, tier),
    monUpperChassis: createBeveledBox(0.81, 0.345, 0.044, 0.012, 0.006, 1),
    monUpperBezel: createHollowFrame(0.81, 0.345, 0.019, 0.018, 0.003, 1),
    monUpperHood: buildMonitorHoodGeo(0.852, 0.386, 0.076, tier),
    monScreenHeaderFrame: createHollowFrame(4.44, 0.168, 0.014, 0.026, 0.004, 1),
    monArmClamp: new THREE.CylinderGeometry(0.024, 0.024, 0.058, rSeg),
    monArmStemLower: createTubeSweep([
      [0, -0.22, -0.02],
      [0, -0.10, -0.04],
      [0, 0.0, -0.02],
    ], 0.014, lo ? 6 : 12, lo ? 5 : 9),
    monArmStemUpper: createTubeSweep([
      [0, 0.28, -0.04],
      [0, 0.14, -0.07],
      [0, 0.0, -0.02],
    ], 0.014, lo ? 6 : 12, lo ? 5 : 9),
    monCableLoom: createTubeSweep([
      [0.04, 0.0, -0.03],
      [0.06, -0.11, -0.06],
      [0.05, -0.22, -0.03],
      [0.03, -0.34, 0.01],
    ], 0.008, lo ? 8 : 16, 5),

    // Swivel strategy stools (5x)
    stoolPedestal: buildSeatPedestalGeo(tier),
    stoolFootRing: new THREE.TorusGeometry(0.185, 0.011, lo ? 6 : 10, lo ? 16 : 32),
    stoolFootSpoke: new THREE.CylinderGeometry(0.008, 0.008, 0.37, 7),
    stoolSeatPan: createBeveledBox(0.42, 0.068, 0.40, 0.045, 0.014, 1),
    stoolBolster: createBeveledBox(0.068, 0.088, 0.36, 0.024, 0.010, 1),
    stoolBackShell: buildBucketBackrestGeo(tier),
    stoolArmrest: createTubeSweep([
      [0, 0.0, -0.12],
      [0, 0.16, -0.11],
      [0, 0.19, 0.04],
      [0, 0.18, 0.16],
    ], 0.014, lo ? 8 : 16, lo ? 5 : 9),

    // Weather mast & radio antenna farm
    mastPole: new THREE.CylinderGeometry(0.018, 0.026, 0.78, rSeg),
    mastBracket: createBeveledBox(0.095, 0.075, 0.095, 0.010, 0.005, 1),
    mastCrossArm: new THREE.CylinderGeometry(0.010, 0.010, 0.44, lo ? 7 : 12),
    radShield: buildRadiationShieldGeo(tier),
    anemoHub: new THREE.CylinderGeometry(0.016, 0.016, 0.032, lo ? 7 : 12),
    anemoArm: new THREE.CylinderGeometry(0.0035, 0.0035, 0.082, 6),
    anemoCup: new THREE.SphereGeometry(0.019, lo ? 7 : 12, lo ? 5 : 9, 0, Math.PI * 2, 0, Math.PI * 0.55),
    vaneFin: createBeveledBox(0.006, 0.055, 0.095, 0.004, 0.002, 1),
    gpsDome: new THREE.SphereGeometry(0.042, lo ? 8 : 16, lo ? 6 : 10, 0, Math.PI * 2, 0, Math.PI * 0.55),
    mimoDish: createBeveledBox(0.24, 0.19, 0.032, 0.016, 0.007, 1),
    whipBase: new THREE.CylinderGeometry(0.012, 0.018, 0.055, lo ? 7 : 12),
    whipCoil: new THREE.CylinderGeometry(0.011, 0.011, 0.042, lo ? 7 : 12),
    whipRod: new THREE.CylinderGeometry(0.0032, 0.0075, 0.58, 7),
    whipTip: new THREE.SphereGeometry(0.0085, 7, 6),
    beaconDome: new THREE.CylinderGeometry(0.022, 0.028, 0.052, rSeg),

    // Instanced fasteners (hex bolts & dome rivets)
    hexBolt: new THREE.CylinderGeometry(0.009, 0.009, 0.010, 6),
    rivetHead: new THREE.SphereGeometry(0.0055, 6, 4, 0, Math.PI * 2, 0, Math.PI * 0.55),

    // Anatomically tapered seated engineer upper figure (paired with upgraded createHeadsetObject!)
    engTorso: buildSculptedTorsoGeo(tier),
    engYoke: createBeveledBox(0.36, 0.095, 0.165, 0.045, 0.025, 1),
    engArm: createTubeSweep([
      [0.0, 0.0, -0.01],
      [0.045, -0.15, 0.05],
      [0.015, -0.24, 0.24],
      [-0.02, -0.25, 0.34],
    ], 0.042, lo ? 8 : 16, lo ? 7 : 12),
    engNeck: new THREE.CylinderGeometry(0.044, 0.052, 0.095, lo ? 8 : 14),
    engHead: buildSculptedHeadGeo(tier),
    engCollar: new THREE.CylinderGeometry(0.072, 0.088, 0.048, lo ? 10 : 18, 1, true),

    // Pole-mounted Pit Board (extruded frame, corner gussets, hand grips, tripod stand, slotted cards)
    pbFrameOuter: createHollowFrame(1.06, 1.32, 0.048, 0.052, 0.007, bs),
    pbBackPlate: createBeveledBox(0.960, 1.220, 0.016, 0.012, 0.004, 1),
    pbHeaderPlate: createBeveledBox(0.93, 0.305, 0.014, 0.008, 0.003, 1),
    pbCornerGusset: createBeveledBox(0.105, 0.105, 0.084, 0.008, 0.004, 1),
    pbGripBar: createTubeSweep([
      [0, 0.16, 0],
      [0.072, 0.145, 0],
      [0.078, 0.0, 0],
      [0.072, -0.145, 0],
      [0, -0.16, 0],
    ], 0.011, lo ? 10 : 20, lo ? 6 : 10),
    pbGripSleeve: new THREE.CylinderGeometry(0.018, 0.018, 0.22, lo ? 8 : 16),
    pbRailBar: createBeveledBox(0.94, 0.022, 0.022, 0.004, 0.003, 1),
    pbCardTile: createBeveledBox(0.88, 0.168, 0.014, 0.006, 0.003, 1),
    pbPoleLower: new THREE.CylinderGeometry(0.030, 0.032, 0.48, rSeg),
    pbPoleUpper: new THREE.CylinderGeometry(0.022, 0.024, 0.40, rSeg), // Ends cleanly at y=0.90!
    pbCollar: new THREE.CylinderGeometry(0.042, 0.042, 0.062, rSeg),
    pbClampBlock: createBeveledBox(0.11, 0.056, 0.068, 0.008, 0.004, 1),
    pbTripodHub: new THREE.CylinderGeometry(0.056, 0.064, 0.072, rSeg),
    pbTripodLeg: createBeveledBox(0.036, 0.028, 0.34, 0.006, 0.004, 1),
    pbTripodFoot: new THREE.CylinderGeometry(0.030, 0.034, 0.022, rSeg),
  };

  _geoCache.set(tier, g);
  return g;
}

// ---------------------------------------------------------------------------
// High-Resolution Believable F1 Telemetry / Timing Screen Canvas Painters
// ---------------------------------------------------------------------------
function paintLowerMonitorScreen(c, w, h, idx, wear, tv, dCode) {
  c.fillStyle = '#080c13';
  c.fillRect(0, 0, w, h);

  c.strokeStyle = 'rgba(130,165,220,0.08)';
  c.lineWidth = 1;
  for (let gx = 0; gx < w; gx += 32) { c.beginPath(); c.moveTo(gx, 0); c.lineTo(gx, h); c.stroke(); }
  for (let gy = 26; gy < h; gy += 28) { c.beginPath(); c.moveTo(0, gy); c.lineTo(w, gy); c.stroke(); }

  c.fillStyle = '#111827';
  c.fillRect(0, 0, w, 24);
  c.fillStyle = wear.body;
  c.fillRect(0, 0, 8, 24);
  c.fillRect(0, 22, w, 2);
  const titles = [
    `${dCode} LIVE TIMING`,
    'TELEMETRY CH 1-4',
    'TYRE THERMAL & WEAR',
    'PIT WINDOW / DELTA',
    'ERS / PU / FUEL MAP',
  ];
  c.font = `700 12px ${FONT}`;
  c.fillStyle = '#dbe7fa';
  c.textAlign = 'left';
  c.textBaseline = 'middle';
  c.fillText(titles[idx % titles.length], 16, 12);
  c.textAlign = 'right';
  c.fillStyle = '#4ade80';
  c.fillText('LIVE  LAP 24/58', w - 12, 12);

  if (idx === 0) {
    const drivers = [
      [1, dCode, '#a855f7', '#22c55e', '#22c55e', 'M', '1:18.412'],
      [2, 'VER', '#22c55e', '#facc15', '#22c55e', 'M', '+0.418'],
      [3, 'NOR', '#facc15', '#22c55e', '#a855f7', 'H', '+1.192'],
      [4, 'RUS', '#22c55e', '#22c55e', '#facc15', 'M', '+2.065'],
      [5, 'PIA', '#facc15', '#facc15', '#22c55e', 'H', '+3.404'],
    ];
    for (let r = 0; r < drivers.length; r++) {
      const [pos, code, s1, s2, s3, cmp, gap] = drivers[r];
      const ry = 32 + r * 24;
      c.fillStyle = r === 0 ? 'rgba(255,255,255,0.09)' : (r % 2 ? 'rgba(255,255,255,0.03)' : 'transparent');
      c.fillRect(8, ry, w - 16, 20);
      c.fillStyle = r === 0 ? wear.body : '#334155';
      c.fillRect(10, ry + 2, 20, 16);
      c.fillStyle = '#ffffff';
      c.font = `800 11px ${FONT}`;
      c.textAlign = 'center';
      c.fillText(String(pos), 20, ry + 10);
      c.textAlign = 'left';
      c.fillStyle = '#f1f5f9';
      c.fillText(code, 38, ry + 10);
      [s1, s2, s3].forEach((col, si) => {
        c.fillStyle = col;
        c.fillRect(92 + si * 28, ry + 5, 22, 10);
      });
      c.strokeStyle = cmp === 'M' ? '#facc15' : (cmp === 'S' ? '#ef4444' : '#e2e8f0');
      c.lineWidth = 2;
      c.beginPath(); c.arc(204, ry + 10, 7, 0, Math.PI * 2); c.stroke();
      c.fillStyle = '#f8fafc';
      c.font = `700 9px ${FONT}`;
      c.textAlign = 'center';
      c.fillText(cmp, 204, ry + 10);
      c.textAlign = 'right';
      c.font = `600 11px monospace`;
      c.fillStyle = r === 0 ? '#a855f7' : '#cbd5e1';
      c.fillText(gap, w - 14, ry + 10);
    }
  } else if (idx === 1) {
    const drawWave = (col, fn, lw = 2.2) => {
      c.strokeStyle = col;
      c.lineWidth = lw;
      c.beginPath();
      for (let x = 14; x < w - 14; x += 4) {
        const t = (x - 14) / (w - 28);
        const y = fn(t);
        if (x === 14) c.moveTo(x, y);
        else c.lineTo(x, y);
      }
      c.stroke();
    };
    drawWave('#38bdf8', t => 42 + 44 * (0.5 - 0.45 * Math.sin(t * 14.5) * Math.cos(t * 3.1)), 2.4);
    drawWave('#22c55e', t => 98 + 20 * (Math.sin(t * 14.5) > -0.25 ? -0.8 : 0.7), 2.0);
    drawWave('#ef4444', t => 128 + 16 * (Math.sin(t * 14.5) < -0.55 ? -0.9 : 0.65), 1.8);
    c.font = `700 10px monospace`;
    c.textAlign = 'left';
    c.fillStyle = '#38bdf8'; c.fillText('SPD 318 KM/H', 16, 36);
    c.fillStyle = '#22c55e'; c.fillText('THR 98%', 132, 36);
    c.fillStyle = '#ef4444'; c.fillText('BRK 0 BAR', 210, 36);
  } else if (idx === 2) {
    const tyres = [
      ['FL', 0.24, 0.44, '104°C', '#f97316', 78],
      ['FR', 0.50, 0.44, '108°C', '#ef4444', 73],
      ['RL', 0.24, 0.78, '99°C', '#eab308', 81],
      ['RR', 0.50, 0.78, '101°C', '#f59e0b', 79],
    ];
    c.strokeStyle = 'rgba(148,163,184,0.35)';
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(w * 0.37, h * 0.28); c.lineTo(w * 0.37, h * 0.88);
    c.moveTo(w * 0.24, h * 0.44); c.lineTo(w * 0.50, h * 0.44);
    c.moveTo(w * 0.24, h * 0.78); c.lineTo(w * 0.50, h * 0.78);
    c.stroke();
    for (const [lbl, fx, fy, temp, col, life] of tyres) {
      const cx = w * fx, cy = h * fy;
      c.fillStyle = col;
      c.fillRect(cx - 14, cy - 17, 28, 34);
      c.strokeStyle = '#e2e8f0';
      c.lineWidth = 1.5;
      c.strokeRect(cx - 14, cy - 17, 28, 34);
      c.fillStyle = '#090d14';
      c.font = `800 10px ${FONT}`;
      c.textAlign = 'center';
      c.fillText(lbl, cx, cy);
      c.fillStyle = '#f8fafc';
      c.font = `600 10px monospace`;
      c.textAlign = fx < 0.35 ? 'right' : 'left';
      c.fillText(`${temp}`, fx < 0.35 ? cx - 18 : cx + 18, cy - 4);
      c.fillStyle = '#4ade80';
      c.fillText(`${life}%`, fx < 0.35 ? cx - 18 : cx + 18, cy + 8);
    }
    const g = c.createLinearGradient(0, 36, 0, h - 16);
    g.addColorStop(0, '#ef4444'); g.addColorStop(0.5, '#facc15'); g.addColorStop(1, '#38bdf8');
    c.fillStyle = g;
    c.fillRect(w - 42, 36, 12, h - 52);
    c.fillStyle = '#cbd5e1';
    c.font = `600 9px monospace`;
    c.textAlign = 'right';
    c.fillText('115°', w - 46, 42);
    c.fillText('80°', w - 46, h - 18);
  } else if (idx === 3) {
    const stints = [
      ['PLAN A', [['S', 0.28, '#ef4444'], ['M', 0.38, '#facc15'], ['H', 0.34, '#e2e8f0']]],
      ['PLAN B', [['M', 0.44, '#facc15'], ['H', 0.56, '#e2e8f0']]],
      ['TARGET', [['M', 0.36, '#facc15'], ['M', 0.34, '#facc15'], ['S', 0.30, '#ef4444']]],
    ];
    stints.forEach(([name, segs], i) => {
      const y = 38 + i * 34;
      c.fillStyle = '#cbd5e1';
      c.font = `700 10px ${FONT}`;
      c.textAlign = 'left';
      c.fillText(name, 14, y + 9);
      let x = 72;
      const barW = w - 90;
      for (const [cmp, frac, col] of segs) {
        const sw = barW * frac - 3;
        c.fillStyle = col;
        c.fillRect(x, y, sw, 17);
        c.fillStyle = '#090c12';
        c.font = `800 10px ${FONT}`;
        c.textAlign = 'center';
        c.fillText(cmp, x + sw * 0.5, y + 8);
        x += sw + 3;
      }
    });
    const curX = 72 + (w - 90) * 0.41;
    c.strokeStyle = '#38bdf8';
    c.lineWidth = 2;
    c.beginPath(); c.moveTo(curX, 30); c.lineTo(curX, h - 14); c.stroke();
    c.fillStyle = '#38bdf8';
    c.font = `700 10px monospace`;
    c.textAlign = 'center';
    c.fillText('WINDOW +1.8s', curX, h - 8);
  } else {
    const bars = [
      ['ERS SOC', 0.82, '#22c55e', '82%'],
      ['DEPLOY', 0.64, '#38bdf8', '2.8 MJ'],
      ['FUEL', 0.56, '#facc15', '+0.9 LAP'],
      ['ICE TMP', 0.71, '#f97316', '106°C'],
    ];
    bars.forEach(([lbl, v, col, txt], i) => {
      const y = 36 + i * 26;
      c.fillStyle = '#94a3b8';
      c.font = `700 10px monospace`;
      c.textAlign = 'left';
      c.fillText(lbl, 14, y + 9);
      c.fillStyle = '#1e293b';
      c.fillRect(82, y + 2, w - 166, 13);
      c.fillStyle = col;
      c.fillRect(82, y + 2, (w - 166) * v, 13);
      c.fillStyle = '#f8fafc';
      c.textAlign = 'right';
      c.fillText(txt, w - 14, y + 9);
    });
  }
}

function paintUpperMonitorScreen(c, w, h, idx, wear, tv, dCode) {
  c.fillStyle = '#070b12';
  c.fillRect(0, 0, w, h);

  c.fillStyle = '#101725';
  c.fillRect(0, 0, w, 28);
  c.fillStyle = wear.body;
  c.fillRect(0, 0, w, 4);
  const hdrs = ['TRACK MAP & DRS', 'SECTOR SPLIT MATRIX', 'WEATHER RADAR 15M', 'CAR 1 / CAR 2 GAP', 'PIT LANE CAM 02'];
  c.font = `700 13px ${FONT}`;
  c.fillStyle = '#e2ecfb';
  c.textAlign = 'left';
  c.textBaseline = 'middle';
  c.fillText(hdrs[idx % hdrs.length], 14, 16);

  if (idx === 0) {
    const pts = [
      [0.18, 0.72], [0.56, 0.76], [0.80, 0.68], [0.84, 0.44],
      [0.64, 0.34], [0.52, 0.50], [0.36, 0.30], [0.16, 0.40],
    ];
    c.strokeStyle = '#334155';
    c.lineWidth = 10;
    c.lineJoin = 'round';
    c.beginPath();
    pts.forEach(([fx, fy], i) => (i ? c.lineTo(w * fx, h * fy) : c.moveTo(w * fx, h * fy)));
    c.closePath();
    c.stroke();
    c.strokeStyle = '#94a3b8';
    c.lineWidth = 3;
    c.stroke();
    c.strokeStyle = '#22c55e';
    c.lineWidth = 4;
    c.beginPath();
    c.moveTo(w * 0.22, h * 0.725);
    c.lineTo(w * 0.54, h * 0.758);
    c.stroke();
    const cars = [[0.56, 0.76, wear.body, dCode], [0.80, 0.65, '#38bdf8', 'VER'], [0.36, 0.30, '#f97316', 'NOR']];
    for (const [fx, fy, col, tag] of cars) {
      c.fillStyle = col;
      c.beginPath(); c.arc(w * fx, h * fy, 7, 0, Math.PI * 2); c.fill();
      c.strokeStyle = '#ffffff'; c.lineWidth = 1.5; c.stroke();
      c.fillStyle = '#f8fafc'; c.font = `800 10px ${FONT}`; c.textAlign = 'center';
      c.fillText(tag, w * fx, h * fy - 13);
    }
  } else if (idx === 1) {
    const rows = [
      ['S1', '26.412', '-0.18', '#a855f7', 0.88],
      ['S2', '31.904', '-0.06', '#22c55e', 0.76],
      ['S3', '20.096', '+0.02', '#facc15', 0.68],
      ['LAP', '1:18.412', 'PB', '#38bdf8', 0.94],
    ];
    rows.forEach(([k, val, dlt, col, f], i) => {
      const y = 40 + i * 32;
      c.fillStyle = '#94a3b8'; c.font = `700 12px monospace`; c.textAlign = 'left';
      c.fillText(k, 16, y + 10);
      c.fillStyle = '#1e293b'; c.fillRect(58, y + 3, w - 172, 14);
      c.fillStyle = col; c.fillRect(58, y + 3, (w - 172) * f, 14);
      c.fillStyle = '#f8fafc'; c.textAlign = 'right';
      c.fillText(val, w - 58, y + 10);
      c.fillStyle = col;
      c.fillText(dlt, w - 12, y + 10);
    });
  } else if (idx === 2) {
    const cx = w * 0.34, cy = h * 0.58;
    for (const r of [20, 42, 64]) {
      c.strokeStyle = 'rgba(56,189,248,0.28)';
      c.lineWidth = 1.2;
      c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2); c.stroke();
    }
    c.beginPath(); c.moveTo(cx - 68, cy); c.lineTo(cx + 68, cy); c.moveTo(cx, cy - 68); c.lineTo(cx, cy + 68); c.stroke();
    const rg = c.createRadialGradient(cx + 22, cy - 16, 4, cx + 22, cy - 16, 38);
    rg.addColorStop(0, 'rgba(34,197,94,0.75)');
    rg.addColorStop(0.55, 'rgba(56,189,248,0.45)');
    rg.addColorStop(1, 'rgba(56,189,248,0)');
    c.fillStyle = rg;
    c.beginPath(); c.arc(cx + 22, cy - 16, 38, 0, Math.PI * 2); c.fill();
    c.font = `700 11px monospace`; c.textAlign = 'left';
    c.fillStyle = '#f8fafc'; c.fillText('TRACK  39.4°C', w * 0.62, 56);
    c.fillStyle = '#94a3b8'; c.fillText('AIR    24.1°C', w * 0.62, 80);
    c.fillStyle = '#38bdf8'; c.fillText('WIND   12 KPH', w * 0.62, 104);
    c.fillStyle = '#4ade80'; c.fillText('RAIN    10%', w * 0.62, 128);
  } else if (idx === 3) {
    c.strokeStyle = 'rgba(148,163,184,0.15)';
    c.lineWidth = 1;
    for (let y = 42; y < h - 14; y += 24) { c.beginPath(); c.moveTo(16, y); c.lineTo(w - 16, y); c.stroke(); }
    const series = [
      [wear.body, t => 50 + 12 * Math.sin(t * 4) + t * 8],
      ['#38bdf8', t => 72 + 15 * Math.cos(t * 5) + t * 14],
      ['#f97316', t => 98 + 10 * Math.sin(t * 6 + 1) + t * 18],
    ];
    for (const [col, fn] of series) {
      c.strokeStyle = col; c.lineWidth = 2.6; c.beginPath();
      for (let i = 0; i <= 24; i++) {
        const t = i / 24;
        const x = 18 + t * (w - 36), y = fn(t);
        if (i === 0) c.moveTo(x, y); else c.lineTo(x, y);
      }
      c.stroke();
    }
    c.fillStyle = '#e2e8f0'; c.font = `700 11px monospace`; c.textAlign = 'right';
    c.fillText('DELTA -0.418s', w - 14, 40);
  } else {
    const sky = c.createLinearGradient(0, 28, 0, h * 0.55);
    sky.addColorStop(0, '#1e293b'); sky.addColorStop(1, '#334155');
    c.fillStyle = sky; c.fillRect(0, 28, w, h * 0.35);
    c.fillStyle = '#181c24'; c.fillRect(0, h * 0.52, w, h * 0.48);
    c.strokeStyle = '#e2e8f0'; c.lineWidth = 2;
    c.beginPath(); c.moveTo(w * 0.42, h * 0.52); c.lineTo(w * 0.08, h); c.stroke();
    c.beginPath(); c.moveTo(w * 0.58, h * 0.52); c.lineTo(w * 0.92, h); c.stroke();
    c.strokeStyle = wear.body; c.lineWidth = 3;
    c.beginPath(); c.moveTo(w * 0.50, h * 0.52); c.lineTo(w * 0.50, h); c.stroke();
    c.fillStyle = '#ef4444'; c.beginPath(); c.arc(24, 46, 5, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#f8fafc'; c.font = `700 11px monospace`; c.textAlign = 'left';
    c.fillText('REC  PIT BOX 01  80 KPH', 36, 46);
  }
}

// ---------------------------------------------------------------------------
// Seated Race Engineer with Sculpted Softshell Jacket & Upgraded Headset
// ---------------------------------------------------------------------------
function buildSeatedEngineer(geos, mats, st, tv, wear, look, slots, helpers, owned) {
  const g = new THREE.Group();

  // Anatomically tapered team softshell jacket torso (clean silhouette from front & rear!)
  const torso = new THREE.Mesh(geos.engTorso, mats.teamFabric);
  torso.position.set(0, 0.02, 0.01);
  torso.rotation.x = 0.07;
  g.add(torso);

  // Dark carbon-grey technical shoulder yoke + zip collar (realistic F1 teamwear detail)
  const yoke = new THREE.Mesh(geos.engYoke, mats.darkTrim);
  yoke.position.set(0, 0.44, 0.032);
  yoke.rotation.x = 0.07;
  g.add(yoke);

  const collar = new THREE.Mesh(geos.engCollar, mats.darkTrim);
  collar.position.set(0, 0.515, 0.038);
  g.add(collar);

  const neck = new THREE.Mesh(geos.engNeck, mats.skin);
  neck.position.set(0, 0.56, 0.042);
  g.add(neck);

  // Sculpted natural head + short dark hair cap
  const head = new THREE.Mesh(geos.engHead, mats.skin);
  head.position.set(0, 0.675, 0.046);
  g.add(head);

  const hairGeo = new THREE.SphereGeometry(0.091, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.56);
  const hair = new THREE.Mesh(hairGeo, mats.hair);
  hair.scale.set(0.96, 1.06, 1.10);
  hair.position.set(0, 0.698, 0.036);
  hair.rotation.x = -0.22;
  g.add(hair);
  owned.push(hairGeo);

  // Subtle sculpted wraparound engineer eyewear + nose bridge (prevents blank-mannequin face read!)
  const glassesGeo = new THREE.CylinderGeometry(0.088, 0.086, 0.030, 16, 1, true, -0.68, 1.36);
  const glasses = new THREE.Mesh(glassesGeo, mats.darkMetal);
  glasses.position.set(0, 0.684, 0.052);
  g.add(glasses);
  const frameBarGeo = new THREE.CylinderGeometry(0.090, 0.090, 0.007, 16, 1, true, -0.74, 1.48);
  const frameBar = new THREE.Mesh(frameBarGeo, mats.brushedAlu);
  frameBar.position.set(0, 0.700, 0.052);
  g.add(frameBar);
  owned.push(glassesGeo, frameBarGeo);

  // Draped jacket sleeves reaching smoothly down toward desk keyboards
  for (const s of [-1, 1]) {
    const arm = new THREE.Mesh(geos.engArm, mats.teamFabric);
    arm.position.set(s * 0.195, 0.44, 0.035);
    arm.scale.x = s;
    g.add(arm);
  }

  // Mount the live studio headset builder (automatically inherits driver_modeler's upgraded headset!)
  if (helpers && typeof helpers.createHeadsetObject === 'function') {
    const hs = helpers.createHeadsetObject(st, tv, wear, look, slots.headset || slots.pitWall);
    hs.position.set(0, 0.695, 0.046);
    hs.scale.setScalar(0.96);
    g.add(hs);
    if (hs.userData && hs.userData.dispose) owned.push(hs.userData);
  }

  return g;
}

// ---------------------------------------------------------------------------
// Pole-Mounted Handheld F1 Pit Board
// ---------------------------------------------------------------------------
function buildPitBoardAssembly(geos, mats, tv, wear, look, slots, helpers, tier, owned) {
  const pb = new THREE.Group();
  const { drawBrandWithLook, drawTeamMark, driverById } = helpers;

  // Heavy weighted 3-leg machined tripod paddock base (y = 0..0.11)
  const hub = new THREE.Mesh(geos.pbTripodHub, mats.darkMetal);
  hub.position.set(0, 0.055, 0);
  pb.add(hub);

  for (let i = 0; i < 3; i++) {
    const ang = (i * Math.PI * 2) / 3 + Math.PI / 6;
    const leg = new THREE.Mesh(geos.pbTripodLeg, mats.brushedAlu);
    leg.position.set(Math.sin(ang) * 0.175, 0.034, Math.cos(ang) * 0.175);
    leg.rotation.y = ang;
    leg.rotation.x = 0.08;
    pb.add(leg);
    const foot = new THREE.Mesh(geos.pbTripodFoot, mats.rubber);
    foot.position.set(Math.sin(ang) * 0.33, 0.011, Math.cos(ang) * 0.33);
    pb.add(foot);
  }

  // Telescoping anodized aluminum stanchion pole terminating cleanly at bottom clamp (y = 0.90!)
  const pLo = new THREE.Mesh(geos.pbPoleLower, mats.darkMetal);
  pLo.position.set(0, 0.29, 0);
  pb.add(pLo);
  const collarMid = new THREE.Mesh(geos.pbCollar, mats.brushedAlu);
  collarMid.position.set(0, 0.52, 0);
  pb.add(collarMid);
  const pHi = new THREE.Mesh(geos.pbPoleUpper, mats.brushedAlu);
  pHi.position.set(0, 0.70, 0); // top = 0.70 + 0.20 = 0.90 (exact bottom of board frame!)
  pb.add(pHi);
  const clamp = new THREE.Mesh(geos.pbClampBlock, mats.teamPaint);
  clamp.position.set(0, 0.885, 0);
  pb.add(clamp);

  // Main extruded aluminum frame board assembly centered at y = 1.56 (bottom at y = 0.90!)
  const board = new THREE.Group();
  board.position.set(0, 1.56, 0);
  pb.add(board);

  board.add(new THREE.Mesh(geos.pbFrameOuter, mats.brushedAlu));
  const back = new THREE.Mesh(geos.pbBackPlate, mats.carbon);
  back.position.z = -0.016;
  board.add(back);

  // Mitered corner reinforcement gussets + instanced pop rivets (proud of frame by >= 16 mm on all faces!)
  const rivetMats = [];
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      const gus = new THREE.Mesh(geos.pbCornerGusset, mats.darkMetal);
      gus.position.set(sx * 0.495, sy * 0.625, 0.0);
      board.add(gus);
      rivetMats.push(
        matTRS(sx * 0.515, sy * 0.645, 0.044, Math.PI / 2, 0, 0),
        matTRS(sx * 0.470, sy * 0.645, 0.044, Math.PI / 2, 0, 0),
        matTRS(sx * 0.515, sy * 0.600, 0.044, Math.PI / 2, 0, 0),
      );
    }
  }
  addInstanced(board, geos.rivetHead, mats.chrome, rivetMats);

  // Twin ergonomic side hand-grips with knurled dark rubber sleeves
  for (const sx of [-1, 1]) {
    const grip = new THREE.Mesh(geos.pbGripBar, mats.brushedAlu);
    grip.position.set(sx * 0.525, 0.0, 0.0);
    grip.scale.x = sx;
    board.add(grip);

    const sleeve = new THREE.Mesh(geos.pbGripSleeve, mats.rubber);
    sleeve.position.set(sx * 0.603, 0.0, 0.0);
    board.add(sleeve);
  }

  // Physical bevelled top Team & Sponsor Header Panel (exact 1:1 square-texel canvas; 17 mm proud of backing!)
  const headerBacking = new THREE.Mesh(geos.pbHeaderPlate, mats.whiteShield);
  headerBacking.position.set(0, 0.445, 0.006);
  board.add(headerBacking);

  const headerMesh = createCanvasPanel(0.91, 0.295, (c, pw, ph) => {
    c.fillStyle = LIGHT;
    c.fillRect(0, 0, pw, ph);
    c.fillStyle = wear.body;
    c.fillRect(0, ph - 16, pw, 16);
    c.fillStyle = wear.trim;
    c.fillRect(0, ph - 22, pw, 6);
    if (slots.pitBoard) {
      drawBrandWithLook(c, tv, look, slots.pitBoard, pw * 0.5, ph * 0.43, pw * 0.80, ph * 0.62, { hc: ph * 0.68, surface: LIGHT });
    } else {
      drawTeamMark(c, tv, pw * 0.5, ph * 0.43, pw * 0.52, ph * 0.62, LIGHT);
    }
  }, { pw: tier === 'phone' ? 384 : 512, ph: tier === 'phone' ? 124 : 166, roughness: 0.28, metalness: 0.06 });
  headerMesh.position.set(0, 0.445, 0.030);
  board.add(headerMesh);
  owned.push(headerMesh);

  // 4 Physical Slotted Aluminum Card Channels + Proud Removable Number Cards
  const drv0 = driverById && driverById[(tv.drivers || [])[0]];
  const dCode = (drv0 && drv0.code) || tv.code || 'F1';
  const cardRows = [
    { txt: dCode, fg: '#F5E714', bg: '#12151c' },
    { txt: 'P 1', fg: '#ffffff', bg: '#11141b' },
    { txt: '+1.4', fg: '#4ade80', bg: '#11141b' },
    { txt: 'L 24', fg: '#f1f5f9', bg: '#11141b' },
  ];

  const railYs = [0.278, 0.068, -0.142, -0.352, -0.562];
  for (const ry of railYs) {
    const rail = new THREE.Mesh(geos.pbRailBar, mats.brushedAlu);
    rail.position.set(0, ry, 0.016);
    board.add(rail);
  }

  for (let i = 0; i < cardRows.length; i++) {
    const cy = 0.173 - i * 0.210;
    const row = cardRows[i];
    const tile = new THREE.Mesh(geos.pbCardTile, mats.darkMetal);
    tile.position.set(0, cy, 0.006);
    board.add(tile);

    const cardFace = createCanvasPanel(0.86, 0.158, (c, pw, ph) => {
      c.fillStyle = row.bg;
      c.fillRect(0, 0, pw, ph);
      c.strokeStyle = 'rgba(255,255,255,0.09)';
      c.lineWidth = 2;
      for (let k = 1; k < 4; k++) {
        const sx = (pw / 4) * k;
        c.beginPath(); c.moveTo(sx, 4); c.lineTo(sx, ph - 4); c.stroke();
      }
      c.fillStyle = 'rgba(255,255,255,0.12)';
      c.fillRect(8, ph * 0.34, 8, ph * 0.32);
      c.fillRect(pw - 16, ph * 0.34, 8, ph * 0.32);

      c.font = `900 ${Math.round(ph * 0.72)}px ${FONT}`;
      c.fillStyle = row.fg;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(row.txt, pw * 0.5, ph * 0.53);
    }, { pw: tier === 'phone' ? 288 : 448, ph: tier === 'phone' ? 54 : 82, roughness: 0.40, metalness: 0.04 });
    cardFace.position.set(0, cy, 0.030);
    board.add(cardFace);
    owned.push(cardFace);
  }

  const slotProxy = new THREE.Mesh(
    new THREE.PlaneGeometry(0.98, 1.24),
    new THREE.MeshBasicMaterial({ visible: false })
  );
  slotProxy.position.set(0, 0.0, 0.025);
  board.add(slotProxy);
  owned.push(slotProxy.geometry, slotProxy.material);

  return { group: pb, slotMesh: slotProxy, slotW: 0.98, slotH: 1.24 };
}

// ---------------------------------------------------------------------------
// Main Pit Wall Command Stand Builder
// ---------------------------------------------------------------------------
export function buildPitWallScene(st, tv, slots, wear, look, opts, helpers) {
  const { isPhone = false, includeU11Spots = true, crewPack = null, crewMat = null } = opts;
  const tier = isPhone ? 'phone' : 'full';
  const geos = getTierGeos(tier);
  const owned = [];
  const root = new THREE.Group();
  const trackPanels = [];

  const { drawBrandWithLook, drawTeamMark, drawWebBand, inkOnHex, driverById } = helpers;
  const drv0 = driverById && driverById[(tv.drivers || [])[0]];
  const dCode = (drv0 && drv0.code) || tv.code || 'F1';

  const carbonTex = getCarbonTextures(6, 4);
  const brushedTex = getBrushedMetalTextures(3, 2);
  const ventTex = getVentTextures(2, 1);
  const fabricTex = getFabricTextures(10, 6);
  const deckTex = getDeckRubberTextures(10, 4);

  const teamCol = new THREE.Color(wear.body);
  const trimCol = new THREE.Color(wear.trim || '#d8dee9');
  const mats = {
    teamPaint: new THREE.MeshPhysicalMaterial({
      color: teamCol,
      roughness: 0.24,
      metalness: 0.16,
      clearcoat: 0.82,
      clearcoatRoughness: 0.12,
    }),
    teamFabric: new THREE.MeshStandardMaterial({
      color: teamCol,
      bumpMap: fabricTex.bumpMap,
      bumpScale: 0.008,
      roughness: 0.76,
      metalness: 0.02,
    }),
    trimAccent: new THREE.MeshPhysicalMaterial({
      color: trimCol,
      roughness: 0.26,
      metalness: 0.28,
      clearcoat: 0.65,
    }),
    carbon: new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      map: carbonTex.map,
      bumpMap: carbonTex.bumpMap,
      bumpScale: 0.006,
      roughnessMap: carbonTex.roughnessMap,
      roughness: 0.38,
      metalness: 0.14,
      clearcoat: 0.55,
      clearcoatRoughness: 0.18,
    }),
    brushedAlu: new THREE.MeshStandardMaterial({
      color: 0xc4cedd,
      bumpMap: brushedTex.bumpMap,
      bumpScale: 0.004,
      roughnessMap: brushedTex.roughnessMap,
      roughness: 0.28,
      metalness: 0.88,
    }),
    titaniumWhip: new THREE.MeshStandardMaterial({
      color: 0x6f7b91,
      roughness: 0.26,
      metalness: 0.85,
    }),
    chrome: new THREE.MeshStandardMaterial({
      color: 0xe6ecf5,
      roughness: 0.14,
      metalness: 0.96,
    }),
    brass: new THREE.MeshStandardMaterial({
      color: 0xd4a94e,
      roughness: 0.26,
      metalness: 0.90,
    }),
    darkMetal: new THREE.MeshStandardMaterial({
      color: 0x242a36,
      bumpMap: brushedTex.bumpMap,
      bumpScale: 0.003,
      roughness: 0.40,
      metalness: 0.66,
    }),
    darkTrim: new THREE.MeshStandardMaterial({
      color: 0x161a23,
      roughness: 0.56,
      metalness: 0.22,
    }),
    rubber: new THREE.MeshStandardMaterial({
      color: 0x12141a,
      roughness: 0.88,
      metalness: 0.04,
    }),
    deckRubber: new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: deckTex.map,
      bumpMap: deckTex.bumpMap,
      bumpScale: 0.009,
      roughness: 0.80,
      metalness: 0.06,
    }),
    vent: new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: ventTex.map,
      bumpMap: ventTex.bumpMap,
      bumpScale: 0.012,
      roughness: 0.48,
      metalness: 0.52,
    }),
    canopyFabric: new THREE.MeshStandardMaterial({
      color: teamCol.clone().multiplyScalar(0.86),
      bumpMap: fabricTex.bumpMap,
      bumpScale: 0.010,
      roughness: 0.72,
      metalness: 0.05,
    }),
    glass: new THREE.MeshPhysicalMaterial({
      color: 0x9ec8ed,
      roughness: 0.06,
      metalness: 0.08,
      transparent: true,
      opacity: 0.26,
      reflectivity: 0.95,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
    ledCool: new THREE.MeshStandardMaterial({
      color: 0xf4f8ff,
      emissive: new THREE.Color(0xdbeafe),
      emissiveIntensity: 2.2,
      roughness: 0.2,
    }),
    ledGreen: new THREE.MeshStandardMaterial({
      color: 0x4ade80,
      emissive: new THREE.Color(0x22c55e),
      emissiveIntensity: 2.4,
      roughness: 0.2,
    }),
    ledAmber: new THREE.MeshStandardMaterial({
      color: 0xfbbf24,
      emissive: new THREE.Color(0xf59e0b),
      emissiveIntensity: 2.4,
      roughness: 0.2,
    }),
    ledRed: new THREE.MeshStandardMaterial({
      color: 0xf87171,
      emissive: new THREE.Color(0xef4444),
      emissiveIntensity: 2.2,
      roughness: 0.2,
    }),
    ledCyan: new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: new THREE.Color(0x0ea5e9),
      emissiveIntensity: 2.2,
      roughness: 0.2,
    }),
    whiteShield: new THREE.MeshStandardMaterial({
      color: 0xeaf0f7,
      roughness: 0.32,
      metalness: 0.08,
    }),
    skin: new THREE.MeshStandardMaterial({
      color: 0xd9a88c,
      roughness: 0.62,
      metalness: 0.02,
    }),
    hair: new THREE.MeshStandardMaterial({
      color: 0x1d1b1a,
      roughness: 0.85,
      metalness: 0.02,
    }),
  };
  for (const m of Object.values(mats)) owned.push(m);

  // Studio soft contact shadow under entire command stand + pit board
  const sh = createContactShadow(9.8, 5.0, 0.74);
  sh.position.set(0.05, 0.003, 0.14);
  root.add(sh);
  owned.push(sh);

  // Overhead LED task lights illuminating strategy desk, keyboards, intercoms & headsets
  const taskL = new THREE.PointLight(0xeef6ff, 1.55, 5.4, 1.5);
  taskL.position.set(-1.55, 2.24, 0.06);
  root.add(taskL);
  const taskR = new THREE.PointLight(0xeef6ff, 1.55, 5.4, 1.5);
  taskR.position.set(0.55, 2.24, 0.06);
  root.add(taskR);

  // -------------------------------------------------------------------------
  // A. PIT WALL COMMAND STAND GROUP (centered at x = -0.52, y = 0, z = 0)
  // -------------------------------------------------------------------------
  const stand = new THREE.Group();
  stand.position.set(-0.52, 0, 0);
  root.add(stand);

  // 1. Heavy Bolted Base Plinth (y = 0..0.202, >= 20 mm step separation for zero coplanar deck/plinth overlap!)
  const plinthLo = new THREE.Mesh(geos.plinthLower, mats.darkMetal);
  plinthLo.position.set(0, 0.082, 0);
  stand.add(plinthLo);

  const plinthStep = new THREE.Mesh(geos.plinthStep, mats.carbon);
  plinthStep.position.set(0, 0.161, -0.04);
  stand.add(plinthStep);

  const deckMat = new THREE.Mesh(geos.deckMat, mats.deckRubber);
  deckMat.position.set(0, 0.194, -0.22);
  stand.add(deckMat);

  for (const fx of [-2.26, -0.85, 0.85, 2.26]) {
    for (const fz of [-0.74, 0.74]) {
      const pad = new THREE.Mesh(geos.footPad, mats.rubber);
      pad.position.set(fx, 0.012, fz);
      stand.add(pad);
    }
  }
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const cg = new THREE.Mesh(geos.cornerGuard, mats.brushedAlu);
      cg.position.set(sx * 2.41, 0.082, sz * 0.81);
      stand.add(cg);
    }
  }
  for (const fx of [-1.25, 1.25]) {
    const fp = new THREE.Mesh(geos.forkPocket, mats.rubber);
    fp.position.set(fx, 0.068, 0.854);
    stand.add(fp);
  }

  // Instanced M12 hex anchor bolts around plinth flange + front fascia Dzus fasteners
  const boltMatrices = [];
  const nBolts = tier === 'phone' ? 8 : 14;
  for (let i = 0; i <= nBolts; i++) {
    const bx = -2.30 + (4.60 * i) / nBolts;
    boltMatrices.push(matTRS(bx, 0.146, 0.815, 0, 0, 0, 1.05));
    boltMatrices.push(matTRS(bx, 0.146, -0.815, 0, 0, 0, 1.05));
  }
  const nDzus = tier === 'phone' ? 6 : 12;
  for (let i = 0; i <= nDzus; i++) {
    const bx = -2.20 + (4.40 * i) / nDzus;
    boltMatrices.push(matTRS(bx, 0.922, 0.828, Math.PI / 2, 0, 0, 0.72));
    boltMatrices.push(matTRS(bx, 0.442, 0.828, Math.PI / 2, 0, 0, 0.72));
  }
  addInstanced(stand, geos.hexBolt, mats.chrome, boltMatrices);

  // 2. Lower Equipment Spine & 4 Recessed Vented Telemetry Cabinets (y = 0.17..0.95)
  const frontChassis = new THREE.Mesh(geos.frontChassis, mats.carbon);
  frontChassis.position.set(0, 0.56, 0.56);
  stand.add(frontChassis);

  const cabXs = [-1.62, -0.54, 0.54, 1.62];
  for (let i = 0; i < cabXs.length; i++) {
    const cx = cabXs[i];
    const door = new THREE.Mesh(geos.cabDoor, mats.darkMetal);
    door.position.set(cx, 0.300, 0.782);
    stand.add(door);

    const vp = new THREE.Mesh(geos.cabVentPlate, mats.vent);
    vp.position.set(cx, 0.290, 0.814);
    stand.add(vp);

    const hdl = new THREE.Mesh(geos.cabHandleBar, mats.chrome);
    hdl.position.set(cx, 0.392, 0.808);
    stand.add(hdl);

    const led1 = new THREE.Mesh(geos.ledDot, mats.ledGreen);
    led1.rotation.x = Math.PI / 2;
    led1.position.set(cx + 0.39, 0.392, 0.805);
    stand.add(led1);
    const led2 = new THREE.Mesh(geos.ledDot, i % 2 === 0 ? mats.ledCyan : mats.ledAmber);
    led2.rotation.x = Math.PI / 2;
    led2.position.set(cx + 0.425, 0.392, 0.805);
    stand.add(led2);
  }

  // 3. Sculpted Front Team & Sponsor Branding Fascia ('pitWall' slot — exact 1:1 square texels!)
  const fasciaFrame = new THREE.Mesh(geos.fasciaSurround, mats.brushedAlu);
  fasciaFrame.position.set(0, 0.682, 0.808);
  stand.add(fasciaFrame);

  const fasciaBack = new THREE.Mesh(geos.fasciaBack, mats.teamPaint);
  fasciaBack.position.set(0, 0.682, 0.786);
  stand.add(fasciaBack);

  const frontBrandMesh = createCanvasPanel(4.44, 0.45, (c, pw, ph) => {
    c.fillStyle = wear.body;
    c.fillRect(0, 0, pw, ph);
    const g = c.createLinearGradient(0, 0, 0, ph);
    g.addColorStop(0, 'rgba(255,255,255,0.14)');
    g.addColorStop(0.45, 'rgba(255,255,255,0)');
    g.addColorStop(1, 'rgba(0,0,0,0.20)');
    c.fillStyle = g;
    c.fillRect(0, 0, pw, ph);
    c.fillStyle = wear.trim;
    c.fillRect(0, 0, pw, Math.round(ph * 0.065));
    c.fillRect(0, ph - Math.round(ph * 0.045), pw, Math.round(ph * 0.045));
    if (look && look.web) {
      drawWebBand(c, look, 0, Math.round(ph * 0.07), pw, Math.round(ph * 0.06), 1);
    }
    // Recessed vertical composite panel seams
    c.strokeStyle = 'rgba(0,0,0,0.28)';
    c.lineWidth = 2;
    for (const fx of [0.33, 0.67]) {
      c.beginPath(); c.moveTo(pw * fx, ph * 0.07); c.lineTo(pw * fx, ph * 0.95); c.stroke();
    }
    // Square-texel unstretched center team crest + flanking main 'pitWall' partner logos
    drawTeamMark(c, tv, pw * 0.5, ph * 0.53, pw * 0.14, ph * 0.68, wear.body);
    if (slots.pitWall) {
      for (const fx of [0.175, 0.825]) {
        drawBrandWithLook(c, tv, look, slots.pitWall, pw * fx, ph * 0.53, pw * 0.24, ph * 0.64, {
          hc: ph * 0.72,
          surface: wear.body,
        });
      }
    }
  }, {
    pw: tier === 'phone' ? 960 : 1536,
    ph: tier === 'phone' ? 98 : 156, // Exact 9.85:1 matching 4.44/0.45 -> ZERO oval stretching!
    roughness: 0.22,
    metalness: 0.14,
  });
  frontBrandMesh.position.set(0, 0.682, 0.814);
  stand.add(frontBrandMesh);
  owned.push(frontBrandMesh);
  trackPanels.push({ id: 'pitWall', mesh: frontBrandMesh, w: 4.44, h: 0.45 });

  // 4. Swept Carbon End Cheeks, Tinted Tempered Glass Windscreens & Left Cheek Wing ('pitWallSide')
  for (const sx of [-1, 1]) {
    const cheek = new THREE.Mesh(geos.sideCheek, mats.carbon);
    cheek.position.set(sx * 2.34, 0, 0);
    stand.add(cheek);

    // Tinted reflective tempered glass wind-screen inset inside BOTH side cheek apertures
    const glass = new THREE.Mesh(geos.glassPane, mats.glass);
    glass.position.set(sx * 2.34, 1.72, -0.10);
    stand.add(glass);

    const frit = new THREE.Mesh(geos.glassFritBorder, mats.darkTrim);
    frit.rotation.y = Math.PI / 2;
    frit.position.set(sx * 2.34, 1.72, -0.10);
    stand.add(frit);

    for (const cy of [1.22, 2.22]) {
      for (const cz of [-0.52, 0.32]) {
        const cl = new THREE.Mesh(geos.spiderClamp, mats.chrome);
        cl.rotation.z = Math.PI / 2;
        cl.position.set(sx * 2.34, cy, cz);
        stand.add(cl);
      }
    }
  }

  // Aerodynamic left cheek branding pylon ('pitWallSide') mounted cleanly FORWARD of left gantry column
  // (leaving the right glazed side windscreen 100% open & visible from our 3/4 camera!)
  const wingGrp = new THREE.Group();
  wingGrp.position.set(-2.54, 1.62, 0.70);
  wingGrp.rotation.y = 0.26;
  stand.add(wingGrp);

  wingGrp.add(new THREE.Mesh(geos.sideWingFrame, mats.brushedAlu));
  const wBack = new THREE.Mesh(geos.sideWingBack, mats.teamPaint);
  wBack.position.z = -0.010;
  wingGrp.add(wBack);

  const sideBrandMesh = createCanvasPanel(0.535, 1.03, (c, pw, ph) => {
    c.fillStyle = wear.body;
    c.fillRect(0, 0, pw, ph);
    const sg = c.createLinearGradient(0, 0, pw, ph);
    sg.addColorStop(0, 'rgba(255,255,255,0.14)');
    sg.addColorStop(1, 'rgba(0,0,0,0.18)');
    c.fillStyle = sg;
    c.fillRect(0, 0, pw, ph);
    c.fillStyle = wear.trim;
    c.fillRect(0, 0, 12, ph);
    c.fillRect(pw - 12, 0, 12, ph);
    if (slots.pitWallSide) {
      drawBrandWithLook(c, tv, look, slots.pitWallSide, pw * 0.5, ph * 0.50, pw * 0.78, ph * 0.34, {
        hc: ph * 0.40,
        surface: wear.body,
      });
    } else {
      drawTeamMark(c, tv, pw * 0.5, ph * 0.50, pw * 0.68, ph * 0.34, wear.body);
    }
  }, {
    pw: tier === 'phone' ? 192 : 288,
    ph: tier === 'phone' ? 366 : 548, // Exact 0.524:1 square texels!
    roughness: 0.22,
    metalness: 0.14,
  });
  sideBrandMesh.position.z = 0.018;
  wingGrp.add(sideBrandMesh);
  owned.push(sideBrandMesh);
  if (includeU11Spots) {
    trackPanels.push({ id: 'pitWallSide', mesh: sideBrandMesh, w: 0.535, h: 1.03 });
  }

  // 5. Strategy Carbon Desk, 5 Keyboards & 5 Glowing Push-To-Talk Intercom Consoles (y = 0.96..1.06)
  const desk = new THREE.Mesh(geos.deskSlab, mats.carbon);
  desk.position.set(0, 0.985, 0.28);
  stand.add(desk);

  const deskFront = new THREE.Mesh(geos.deskFrontTrim, mats.brushedAlu);
  deskFront.position.set(0, 0.985, 0.768);
  stand.add(deskFront);

  const wrist = new THREE.Mesh(geos.wristPad, mats.rubber);
  wrist.position.set(0, 1.028, -0.175);
  stand.add(wrist);

  const trough = new THREE.Mesh(geos.cableTrough, mats.darkMetal);
  trough.position.set(0, 1.024, 0.38);
  stand.add(trough);

  const stationXs = [-1.76, -0.88, 0.00, 0.88, 1.76];
  const ledMats = [mats.ledGreen, mats.ledCyan, mats.ledAmber, mats.ledRed, mats.ledGreen, mats.ledCyan];

  for (let i = 0; i < stationXs.length; i++) {
    const sx = stationXs[i];

    const kbGrp = new THREE.Group();
    kbGrp.position.set(sx - 0.12, 1.028, 0.04);
    kbGrp.rotation.x = 0.10;
    stand.add(kbGrp);

    kbGrp.add(new THREE.Mesh(geos.kbTray, mats.darkMetal));
    const kbM = new THREE.Mesh(geos.kbBlockMain, mats.rubber);
    kbM.position.set(-0.045, 0.018, 0.005);
    kbGrp.add(kbM);
    const kbN = new THREE.Mesh(geos.kbBlockNum, mats.rubber);
    kbN.position.set(0.148, 0.018, 0.005);
    kbGrp.add(kbN);

    const mouse = new THREE.Mesh(geos.mouseBody, mats.darkMetal);
    mouse.position.set(sx + 0.16, 1.032, 0.04);
    stand.add(mouse);

    const ic = new THREE.Group();
    ic.position.set(sx + 0.14, 1.034, 0.24);
    ic.rotation.x = 0.32;
    stand.add(ic);

    ic.add(new THREE.Mesh(geos.intercomWedge, mats.brushedAlu));
    for (let b = 0; b < 6; b++) {
      const btn = new THREE.Mesh(geos.intercomBtn, ledMats[(i + b) % ledMats.length]);
      btn.position.set(-0.082 + b * 0.032, 0.032, 0.018);
      ic.add(btn);
    }
    for (const kx of [-0.055, 0.055]) {
      const kn = new THREE.Mesh(geos.intercomKnob, mats.darkMetal);
      kn.position.set(kx, 0.032, -0.032);
      ic.add(kn);
    }
    ic.add(new THREE.Mesh(geos.intercomCord, mats.rubber));
  }

  // 6. Structural Twin-Rail Gantry & TWO ROWS of Bezelled Monitors + Arms + Cable Looms
  for (const px of [-2.22, -0.74, 0.74, 2.22]) {
    const post = new THREE.Mesh(geos.gantryPost, mats.darkMetal);
    post.position.set(px, 1.72, 0.52);
    stand.add(post);
  }
  const railLo = new THREE.Mesh(geos.gantryRail, mats.brushedAlu);
  railLo.position.set(0, 1.15, 0.50);
  stand.add(railLo);
  const railHi = new THREE.Mesh(geos.gantryRail, mats.brushedAlu);
  railHi.position.set(0, 2.18, 0.50);
  stand.add(railHi);

  // LOWER ROW: 5 angled ultrawide strategy monitors
  for (let i = 0; i < 5; i++) {
    const mx = stationXs[i];
    const mGrp = new THREE.Group();
    mGrp.position.set(mx, 1.255, 0.54);
    mGrp.rotation.x = -0.14;
    stand.add(mGrp);

    const chassis = new THREE.Mesh(geos.monLowerChassis, mats.darkMetal);
    chassis.position.z = -0.020;
    mGrp.add(chassis);
    const bez = new THREE.Mesh(geos.monLowerBezel, mats.darkTrim);
    bez.position.z = 0.017;
    mGrp.add(bez);
    const hood = new THREE.Mesh(geos.monLowerHood, mats.carbon);
    hood.position.z = 0.017;
    mGrp.add(hood);

    const arm = new THREE.Mesh(geos.monArmStemLower, mats.brushedAlu);
    arm.position.set(0, 0.0, -0.026);
    mGrp.add(arm);
    const clamp = new THREE.Mesh(geos.monArmClamp, mats.darkMetal);
    clamp.rotation.z = Math.PI / 2;
    clamp.position.set(0, -0.11, -0.04);
    mGrp.add(clamp);
    const cable = new THREE.Mesh(geos.monCableLoom, mats.rubber);
    cable.position.set(0, 0.0, -0.028);
    mGrp.add(cable);

    const scr = createCanvasPanel(0.73, 0.236, (c, pw, ph) => {
      paintLowerMonitorScreen(c, pw, ph, i, wear, tv, dCode);
    }, {
      pw: tier === 'phone' ? 288 : 448,
      ph: tier === 'phone' ? 94 : 146,
      emissive: '#ffffff',
      emissiveIntensity: 0.72,
      roughness: 0.14,
      metalness: 0.05,
    });
    scr.position.z = 0.019;
    mGrp.add(scr);
    owned.push(scr);
  }

  // UPPER ROW: 5 suspended broadcast/timing monitors
  for (let i = 0; i < 5; i++) {
    const mx = stationXs[i];
    const uGrp = new THREE.Group();
    uGrp.position.set(mx, 1.91, 0.56);
    uGrp.rotation.x = 0.10;
    stand.add(uGrp);

    const chassis = new THREE.Mesh(geos.monUpperChassis, mats.darkMetal);
    chassis.position.z = -0.021;
    uGrp.add(chassis);
    const bez = new THREE.Mesh(geos.monUpperBezel, mats.darkTrim);
    bez.position.z = 0.018;
    uGrp.add(bez);
    const hood = new THREE.Mesh(geos.monUpperHood, mats.carbon);
    hood.position.z = 0.018;
    uGrp.add(hood);

    const arm = new THREE.Mesh(geos.monArmStemUpper, mats.brushedAlu);
    arm.position.set(0, 0.0, -0.028);
    uGrp.add(arm);
    const clamp = new THREE.Mesh(geos.monArmClamp, mats.darkMetal);
    clamp.rotation.z = Math.PI / 2;
    clamp.position.set(0, 0.26, -0.06);
    uGrp.add(clamp);

    const scr = createCanvasPanel(0.77, 0.305, (c, pw, ph) => {
      paintUpperMonitorScreen(c, pw, ph, i, wear, tv, dCode);
    }, {
      pw: tier === 'phone' ? 288 : 448,
      ph: tier === 'phone' ? 114 : 178,
      emissive: '#ffffff',
      emissiveIntensity: 0.78,
      roughness: 0.14,
      metalness: 0.05,
    });
    scr.position.z = 0.020;
    uGrp.add(scr);
    owned.push(scr);
  }

  // Overhead Screen Header Branding Strip ('pitWallScreens' — exact square texels + maxWidth auto-fit!)
  const hdrFrame = new THREE.Mesh(geos.monScreenHeaderFrame, mats.brushedAlu);
  hdrFrame.position.set(0, 2.172, 0.595);
  stand.add(hdrFrame);

  const scrHeaderMesh = createCanvasPanel(4.40, 0.136, (c, pw, ph) => {
    c.fillStyle = '#0c1018';
    c.fillRect(0, 0, pw, ph);
    c.fillStyle = wear.body;
    c.fillRect(0, ph - 6, pw, 6);
    if (slots.pitWallScreens) {
      for (const fx of [0.19, 0.50, 0.81]) {
        drawBrandWithLook(c, tv, look, slots.pitWallScreens, pw * fx, ph * 0.46, pw * 0.22, ph * 0.68, {
          hc: ph * 0.74,
          surface: '#0c1018',
        });
      }
    } else {
      const label = `${(tv.name || 'F1 TEAM').toUpperCase()}  //  PIT WALL TELEMETRY`;
      c.font = `700 ${Math.round(ph * 0.54)}px ${FONT}`;
      c.fillStyle = '#dbe7fa';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(label, pw * 0.5, ph * 0.46, pw * 0.90);
    }
  }, {
    pw: tier === 'phone' ? 1024 : 1792,
    ph: tier === 'phone' ? 34 : 58, // Exact ~31:1 square texels -> ZERO horizontal text stretch!
    roughness: 0.28,
    metalness: 0.16,
  });
  scrHeaderMesh.position.set(0, 2.172, 0.614);
  stand.add(scrHeaderMesh);
  owned.push(scrHeaderMesh);
  if (includeU11Spots) {
    trackPanels.push({ id: 'pitWallScreens', mesh: scrHeaderMesh, w: 4.40, h: 0.136 });
  }

  // 7. Row of 5 Sculpted Ergonomic Strategy Stools with Backrests & Chrome Footrests + 2 Seated Engineers
  const seatedIndices = new Set([1, 3]);
  for (let i = 0; i < stationXs.length; i++) {
    const sx = stationXs[i];
    const chair = new THREE.Group();
    chair.position.set(sx, 0.202, -0.54);
    chair.rotation.y = (i - 2) * -0.05;
    stand.add(chair);

    chair.add(new THREE.Mesh(geos.stoolPedestal, mats.chrome));

    const ring = new THREE.Mesh(geos.stoolFootRing, mats.chrome);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.22;
    chair.add(ring);
    for (let s = 0; s < 2; s++) {
      const sp = new THREE.Mesh(geos.stoolFootSpoke, mats.brushedAlu);
      sp.rotation.z = Math.PI / 2;
      sp.rotation.y = (s * Math.PI) / 2;
      sp.position.y = 0.22;
      chair.add(sp);
    }

    const pan = new THREE.Mesh(geos.stoolSeatPan, mats.darkTrim);
    pan.position.set(0, 0.495, 0.02);
    chair.add(pan);
    for (const bx of [-0.19, 0.19]) {
      const bol = new THREE.Mesh(geos.stoolBolster, mats.teamFabric);
      bol.position.set(bx, 0.52, 0.01);
      chair.add(bol);
    }

    const back = new THREE.Mesh(geos.stoolBackShell, mats.carbon);
    back.position.set(0, 0.52, -0.17);
    back.rotation.x = -0.15;
    chair.add(back);
    for (const ax of [-0.22, 0.22]) {
      const arm = new THREE.Mesh(geos.stoolArmrest, mats.darkMetal);
      arm.position.set(ax, 0.51, -0.04);
      chair.add(arm);
    }

    if (seatedIndices.has(i)) {
      const eng = buildSeatedEngineer(geos, mats, st, tv, wear, look, slots, helpers, owned);
      eng.position.set(0, 0.56, 0.01);
      chair.add(eng);
    }
  }

  // 8. Curved Cantilevered Canopy with Tensile Skin, Underside Ribs, LED Bars & Fascia ('pitWallCanopy')
  const canopy = new THREE.Group();
  canopy.position.set(0, 2.52, 0.08);
  stand.add(canopy);

  canopy.add(new THREE.Mesh(geos.canopyShell, mats.carbon));

  const topSkin = new THREE.Mesh(geos.canopyTopSkin, mats.canopyFabric);
  topSkin.position.set(0, 0.172, -0.02);
  topSkin.rotation.x = 0.045;
  canopy.add(topSkin);

  for (const rx of [-2.15, -1.08, 0, 1.08, 2.15]) {
    const rib = new THREE.Mesh(geos.canopyRib, mats.darkMetal);
    rib.position.set(rx, -0.056, -0.04);
    canopy.add(rib);
  }

  for (const lz of [-0.22, 0.24]) {
    const led = new THREE.Mesh(geos.canopyLedBar, mats.ledCool);
    led.position.set(0, -0.104, lz);
    canopy.add(led);
  }

  // Contoured front canopy fascia + physical backing + branded 'pitWallCanopy' slot (exact square texels!)
  const canFrame = new THREE.Mesh(geos.canopyFasciaFrame, mats.brushedAlu);
  canFrame.position.set(0, -0.015, 0.962);
  canopy.add(canFrame);
  const canBack = new THREE.Mesh(geos.canopyFasciaBack, mats.teamPaint);
  canBack.position.set(0, -0.015, 0.946);
  canopy.add(canBack);

  const canBrandMesh = createCanvasPanel(4.88, 0.222, (c, pw, ph) => {
    c.fillStyle = wear.body;
    c.fillRect(0, 0, pw, ph);
    const cg = c.createLinearGradient(0, 0, 0, ph);
    cg.addColorStop(0, 'rgba(255,255,255,0.22)');
    cg.addColorStop(0.5, 'rgba(255,255,255,0)');
    cg.addColorStop(1, 'rgba(0,0,0,0.22)');
    c.fillStyle = cg;
    c.fillRect(0, 0, pw, ph);
    c.fillStyle = wear.trim;
    c.fillRect(0, ph - Math.round(ph * 0.10), pw, Math.round(ph * 0.10));
    if (look && look.web) {
      drawWebBand(c, look, 0, 0, pw, Math.round(ph * 0.09), 1);
    }
    if (slots.pitWallCanopy) {
      for (const fx of [0.19, 0.50, 0.81]) {
        drawBrandWithLook(c, tv, look, slots.pitWallCanopy, pw * fx, ph * 0.47, pw * 0.24, ph * 0.66, {
          hc: ph * 0.72,
          surface: wear.body,
        });
      }
    } else {
      c.font = `800 ${Math.round(ph * 0.56)}px ${FONT}`;
      c.fillStyle = inkOnHex(wear.body);
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText((tv.name || 'F1 TEAM').toUpperCase(), pw * 0.5, ph * 0.47, pw * 0.90);
    }
  }, {
    pw: tier === 'phone' ? 1200 : 2048,
    ph: tier === 'phone' ? 60 : 102, // Exact 20.08:1 matching 4.92/0.245 -> ZERO clip or stretch!
    roughness: 0.22,
    metalness: 0.14,
  });
  canBrandMesh.position.set(0, -0.015, 0.974);
  canopy.add(canBrandMesh);
  owned.push(canBrandMesh);
  if (includeU11Spots) {
    trackPanels.push({ id: 'pitWallCanopy', mesh: canBrandMesh, w: 4.88, h: 0.222 });
  }

  // 9. Roof Telemetry Weather Mast & 4 Satin-Titanium VHF/UHF Radio Whip Antennas
  const mast = new THREE.Group();
  mast.position.set(1.78, 2.64, -0.18);
  stand.add(mast);

  mast.add(new THREE.Mesh(geos.mastBracket, mats.darkMetal));
  const pole = new THREE.Mesh(geos.mastPole, mats.brushedAlu);
  pole.position.y = 0.39;
  mast.add(pole);

  const cross = new THREE.Mesh(geos.mastCrossArm, mats.brushedAlu);
  cross.rotation.z = Math.PI / 2;
  cross.position.y = 0.68;
  mast.add(cross);

  const shield = new THREE.Mesh(geos.radShield, mats.whiteShield);
  shield.position.set(-0.20, 0.53, 0);
  mast.add(shield);

  const anemo = new THREE.Group();
  anemo.position.set(0.21, 0.73, 0);
  mast.add(anemo);
  anemo.add(new THREE.Mesh(geos.anemoHub, mats.darkMetal));
  for (let k = 0; k < 3; k++) {
    const ang = (k * Math.PI * 2) / 3 + 0.4;
    const arm = new THREE.Mesh(geos.anemoArm, mats.chrome);
    arm.rotation.z = Math.PI / 2;
    arm.rotation.y = ang;
    arm.position.set(Math.cos(ang) * 0.042, 0.008, Math.sin(ang) * 0.042);
    anemo.add(arm);
    const cup = new THREE.Mesh(geos.anemoCup, mats.darkMetal);
    cup.position.set(Math.cos(ang) * 0.082, 0.008, Math.sin(ang) * 0.082);
    cup.rotation.z = Math.PI / 2;
    cup.rotation.y = ang + Math.PI / 2;
    anemo.add(cup);
  }

  const vane = new THREE.Mesh(geos.vaneFin, mats.teamPaint);
  vane.position.set(0, 0.76, -0.05);
  mast.add(vane);
  const gps = new THREE.Mesh(geos.gpsDome, mats.whiteShield);
  gps.position.set(-0.20, 0.71, 0);
  mast.add(gps);
  const beacon = new THREE.Mesh(geos.beaconDome, mats.ledAmber);
  beacon.position.set(0, 0.80, 0);
  mast.add(beacon);

  const mimo = new THREE.Mesh(geos.mimoDish, mats.whiteShield);
  mimo.position.set(-1.58, 2.76, -0.04);
  mimo.rotation.x = -0.18;
  mimo.rotation.y = 0.25;
  stand.add(mimo);

  for (const ax of [-2.05, -0.95, 0.18, 1.12]) {
    const base = new THREE.Mesh(geos.whipBase, mats.brass);
    base.position.set(ax, 2.66, -0.14);
    stand.add(base);
    const coil = new THREE.Mesh(geos.whipCoil, mats.chrome);
    coil.position.set(ax, 2.86, -0.15);
    stand.add(coil);
    const whip = new THREE.Mesh(geos.whipRod, mats.titaniumWhip);
    whip.position.set(ax, 2.96, -0.15);
    whip.rotation.x = -0.04;
    stand.add(whip);
    const tip = new THREE.Mesh(geos.whipTip, mats.chrome);
    tip.position.set(ax, 3.25, -0.16);
    stand.add(tip);
  }

  // -------------------------------------------------------------------------
  // B. STANDING PIT CREW FIGURE (existing crewPack helper, clear separation!)
  // -------------------------------------------------------------------------
  if (crewPack && crewMat) {
    const crewGeo = crewPack.meshes.Crew_StandIdle || Object.values(crewPack.meshes)[0];
    if (crewGeo) {
      const m = new THREE.Mesh(crewGeo, crewMat);
      m.position.set(-4.02, 0.0, 0.52);
      m.rotation.y = 0.34;
      root.add(m);
    }
  }

  // -------------------------------------------------------------------------
  // C. POLE-MOUNTED HANDHELD F1 PIT BOARD ('pitBoard' slot!)
  // -------------------------------------------------------------------------
  if (includeU11Spots) {
    const pb = buildPitBoardAssembly(geos, mats, tv, wear, look, slots, helpers, tier, owned);
    pb.group.position.set(2.86, 0.0, 0.56);
    pb.group.rotation.y = -0.26;
    root.add(pb.group);
    trackPanels.push({ id: 'pitBoard', mesh: pb.slotMesh, w: pb.slotW, h: pb.slotH });
  }

  return {
    root,
    trackPanels,
    dispose: () => disposeList(owned),
  };
}
