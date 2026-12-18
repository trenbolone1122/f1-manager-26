// Sprung-mass 3-DOF heave/pitch/roll dynamics and 4-corner suspension kinematics.
// Computes per-wheel vertical loads Fz[4], suspension travel, kerb height kick,
// dynamic floor clearance (ride heights + rake), and titanium skid-block bottoming contact.

import { G, SPEC_2026, WHEEL_GEO, clamp } from './config.js';

const S = SPEC_2026;

// Deterministic spatial micro-bump hash for off-track grass/gravel surface roughness
function hash2(ix, iz) {
  let n = Math.imul(ix, 374761393) ^ Math.imul(iz, 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function noise2(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx), uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz), b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1), d = hash2(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

export function createSuspensionState() {
  return {
    heave: 0,     // m relative to static ride height (+ up, - compressed down)
    vHeave: 0,    // m/s
    pitch: 0,     // rad relative to road (+ nose down / dive, - nose up / squat)
    vPitch: 0,    // rad/s
    roll: 0,      // rad relative to road (+ right side down / left turn lean)
    vRoll: 0,     // rad/s
    travel: new Float64Array(4),      // compression (+ bump, - droop) m
    vel: new Float64Array(4),         // compression velocity m/s
    roadBump: new Float64Array(4),    // current wheel vertical input (kerb/roughness/flatspot) m
    roadBumpPrev: new Float64Array(4),
    fz: new Float64Array(4),          // vertical tyre normal load (N)
    rhF: S.floorYFront,
    rhR: S.floorYRear,
    rake: S.floorYRear - S.floorYFront,
    bottoming: 0,                     // 0..1 spark/audio intensity
    bottomingForce: 0,                // N vertical skid-block load
    kerbKick: new Float64Array(4),    // 0..1 kerb strike signal per wheel
  };
}

export function resetSuspension(susp, totalMass) {
  susp.heave = 0; susp.vHeave = 0;
  susp.pitch = 0; susp.vPitch = 0;
  susp.roll = 0; susp.vRoll = 0;
  susp.travel.fill(0);
  susp.vel.fill(0);
  susp.roadBump.fill(0);
  susp.roadBumpPrev.fill(0);
  susp.kerbKick.fill(0);
  const wf = totalMass * G * (S.b / S.wheelbase) * 0.5;
  const wr = totalMass * G * (S.a / S.wheelbase) * 0.5;
  susp.fz[0] = wf; susp.fz[1] = wf;
  susp.fz[2] = wr; susp.fz[3] = wr;
  susp.rhF = S.floorYFront;
  susp.rhR = S.floorYRear;
  susp.rake = S.floorYRear - S.floorYFront;
  susp.bottoming = 0;
  susp.bottomingForce = 0;
}

/**
 * Sample road height perturbation under each wheel from kerbs, off-track roughness, and tyre flat spots.
 */
export function sampleWheelRoadHeight(susp, wheels, speed, h) {
  for (let i = 0; i < 4; i++) {
    const wh = wheels[i];
    susp.roadBumpPrev[i] = susp.roadBump[i];
    let bump = 0;
    let kick = 0;

    if (wh.surface === 'kerb') {
      // Serrated F1 kerb profile: ~12 mm base step + ~7 mm ridges every 0.65 m along s
      const ridge = 0.5 + 0.5 * Math.sin(wh.trackS * (Math.PI * 2 / 0.65));
      bump = 0.012 + 0.007 * ridge;
      kick = (0.55 + 0.45 * ridge) * clamp(speed / 25, 0, 1);
    } else if (wh.surface === 'gravel') {
      const n = noise2(wh.worldX * 0.95, wh.worldZ * 0.95) - 0.5;
      bump = n * 0.018;
    } else if (wh.surface === 'grass') {
      const n = noise2(wh.worldX * 0.65, wh.worldZ * 0.65) - 0.5;
      bump = n * 0.012;
    } else {
      // Subtle tarmac micro-undulation at high speed so high-speed ride is alive without noise
      const n = noise2(wh.worldX * 0.25, wh.worldZ * 0.25) - 0.5;
      bump = n * 0.0020;
    }

    // Flat-spot periodic thump once per wheel revolution
    if (wh.flatSpot > 0.02 && speed > 5) {
      const thump = Math.max(0, Math.cos(wh.spinAngle));
      bump += wh.flatSpot * 0.0040 * thump * thump;
    }

    // Tyre contact-patch vertical enveloping (smooths abrupt kerb/bump edges)
    const alpha = Math.min(1, h * (26 + speed * 1.3));
    susp.roadBump[i] += (bump - susp.roadBump[i]) * alpha;
    susp.kerbKick[i] = kick;
  }
}

/**
 * Advance the 3-DOF sprung-mass suspension and compute 4-wheel vertical loads.
 * Uses symplectic Euler at 480 Hz (4 substeps per 120 Hz tick).
 */
export function stepSuspension(susp, h, p) {
  const {
    totalMass, dfFront, dfRear,
    fxTotal, fyFront, fyRear,
    vcurv, speed,
  } = p;

  const unsprungTot = 2 * (S.unsprungF + S.unsprungR);
  const mSprung = Math.max(400, totalMass - unsprungTot);
  const fzStaticF = mSprung * G * (S.b / S.wheelbase) * 0.5;
  const fzStaticR = mSprung * G * (S.a / S.wheelbase) * 0.5;
  const fzUnsprungF = S.unsprungF * G;
  const fzUnsprungR = S.unsprungR * G;

  // Vertical road curvature acceleration (positive in valley compression like Eau Rouge, negative over crests)
  const aVertRoad = clamp((vcurv || 0) * speed * speed, -0.55 * G, 0.75 * G);
  const crestScale = 1 + aVertRoad / G;

  // Corner travel & compression velocities
  // +travel = wheel pushed up into chassis (compression)
  const tr = susp.travel, tv = susp.vel;
  for (let i = 0; i < 4; i++) {
    const g = WHEEL_GEO[i];
    const bumpVel = (susp.roadBump[i] - susp.roadBumpPrev[i]) / Math.max(h, 1e-6);
    tr[i] = -susp.heave + g.z * susp.pitch - g.x * susp.roll + susp.roadBump[i];
    // Tyre sidewall vertical compliance attenuates high-frequency road-bump velocities into the chassis damper
    tv[i] = -susp.vHeave + g.z * susp.vPitch - g.x * susp.vRoll + 0.28 * clamp(bumpVel, -0.55, 0.55);
  }

  // Axle average heave for progressive third-spring packers
  const heaveF = 0.5 * (tr[0] + tr[1]);
  const heaveR = 0.5 * (tr[2] + tr[3]);
  const packF = heaveF > S.heavePackerF ? (heaveF - S.heavePackerF) * S.kHeaveAddF : 0;
  const packR = heaveR > S.heavePackerR ? (heaveR - S.heavePackerR) * S.kHeaveAddR : 0;

  // Anti-roll bar forces (+ on compressed side, - on extended side)
  const arbF = S.kArbF * (tr[0] - tr[1]);
  const arbR = S.kArbR * (tr[2] - tr[3]);

  // Geometric (instant wishbone) load transfer shares
  const fyTotal = fyFront + fyRear;
  const dFzLongGeom = (fxTotal * S.cgH * S.antiDive) / S.wheelbase; // >0 under accel (rear+), <0 under braking (front+)
  const dFzLatGeomF = (fyFront * S.rollCentreF) / S.trackF;        // >0 left turn -> right wheel (+)
  const dFzLatGeomR = (fyRear * S.rollCentreR) / S.trackR;

  let FzSprungSum = 0;
  let MpitchSusp = 0;
  let MrollSusp = 0;

  for (let i = 0; i < 4; i++) {
    const g = WHEEL_GEO[i];
    const isF = g.front;
    const kS = isF ? S.kSpringF : S.kSpringR;
    const cD = tv[i] >= 0 ? (isF ? S.cBumpF : S.cBumpR) : (isF ? S.cReboundF : S.cReboundR);

    // Digressive damper blow-off above 0.25 m/s so kerb hits stay composed
    const vAbs = Math.abs(tv[i]);
    const vEff = vAbs <= 0.25 ? tv[i] : Math.sign(tv[i]) * (0.25 + (vAbs - 0.25) * 0.45);

    let fCorner = kS * tr[i] + cD * vEff + (isF ? packF : packR);
    // ARB
    const arb = isF ? arbF : arbR;
    fCorner += g.left ? arb : -arb;

    // Progressive bump stop near full compression
    if (tr[i] > S.bumpStopStart) {
      const over = tr[i] - S.bumpStopStart;
      fCorner += S.kBumpStop * over * (1 + over * 40);
    } else if (tr[i] < S.maxDroop) {
      const over = tr[i] - S.maxDroop;
      fCorner += S.kBumpStop * 0.5 * over;
    }

    // Total vertical force transmitted up into chassis by this corner (relative to static preload)
    const fStatic = (isF ? fzStaticF : fzStaticR);
    const fGeomLong = (isF ? -0.5 : 0.5) * dFzLongGeom;
    const fGeomLat = (g.left ? -1 : 1) * (isF ? dFzLatGeomF : dFzLatGeomR);

    // Tyre cannot pull down on the road: total wheel vertical load >= 0
    const fWheelRaw = (fStatic + (isF ? fzUnsprungF : fzUnsprungR)) * crestScale + fCorner + fGeomLong + fGeomLat;
    const fWheel = Math.max(0, fWheelRaw);
    susp.fz[i] = fWheel;

    // Force applied by suspension to sprung mass (around equilibrium = 0)
    const fToBody = Math.max(-fStatic, fCorner);
    FzSprungSum += fToBody;
    // Pitch moment: positive front upward force pitches nose UP (-pitch)
    MpitchSusp -= g.z * fToBody;
    // Roll moment: positive left upward force rolls right side DOWN (+roll)
    MrollSusp += g.x * fToBody;
  }

  // Dynamic floor clearances at front & rear plank stations (including average local road bump)
  const bumpF = 0.5 * (susp.roadBump[0] + susp.roadBump[1]);
  const bumpR = 0.5 * (susp.roadBump[2] + susp.roadBump[3]);
  const rhF = S.floorYFront + susp.heave - S.plankZFront * susp.pitch - bumpF * 0.5;
  const rhR = S.floorYRear + susp.heave - S.plankZRear * susp.pitch - bumpR * 0.5;
  susp.rhF = rhF;
  susp.rhR = rhR;
  susp.rake = rhR - rhF;

  // Titanium skid-block / plank contact when floor touches tarmac
  let fPlankF = 0, fPlankR = 0;
  if (rhF < S.plankContactY) {
    const pen = S.plankContactY - rhF;
    const vPen = -susp.vHeave + S.plankZFront * susp.vPitch;
    fPlankF = Math.max(0, 1.4e6 * pen + 18000 * Math.max(0, vPen));
  }
  if (rhR < S.plankContactY) {
    const pen = S.plankContactY - rhR;
    const vPen = -susp.vHeave + S.plankZRear * susp.vPitch;
    fPlankR = Math.max(0, 1.4e6 * pen + 18000 * Math.max(0, vPen));
  }
  const fPlankTot = fPlankF + fPlankR;
  susp.bottomingForce = fPlankTot;
  // Sparks and skid-block audio intensity scale with contact load and forward speed
  const botInstant = clamp(fPlankTot / 6500, 0, 1) * clamp((speed - 35) / 45, 0, 1);
  susp.bottoming += (botInstant - susp.bottoming) * Math.min(1, h * (botInstant > susp.bottoming ? 40 : 10));

  // Offload tyres slightly when skid block carries vertical weight
  if (fPlankTot > 10) {
    const offloadF = fPlankF * 0.5, offloadR = fPlankR * 0.5;
    susp.fz[0] = Math.max(120, susp.fz[0] - offloadF);
    susp.fz[1] = Math.max(120, susp.fz[1] - offloadF);
    susp.fz[2] = Math.max(120, susp.fz[2] - offloadR);
    susp.fz[3] = Math.max(120, susp.fz[3] - offloadR);
  }

  // External forces & moments on sprung mass:
  // 1) Downforce pushes chassis DOWN (-heave); front/rear split creates pitch moment (+pitch = nose down)
  // 2) Road vertical curvature pushes chassis down in compressions
  const FzNet = FzSprungSum + fPlankTot - (dfFront + dfRear) - mSprung * aVertRoad;
  const MpitchAero = dfFront * S.a - dfRear * S.b;
  const MpitchLong = -fxTotal * S.cgH * (1 - S.antiDive);
  const MpitchPlank = -fPlankF * S.plankZFront - fPlankR * S.plankZRear;
  const MpitchNet = MpitchSusp + MpitchAero + MpitchLong + MpitchPlank;

  const hRollArm = S.cgH - 0.5 * (S.rollCentreF + S.rollCentreR);
  const MrollLat = fyTotal * hRollArm;
  const MrollNet = MrollSusp + MrollLat;

  // Symplectic Euler integration with safe velocity/position guards
  susp.vHeave += (FzNet / mSprung) * h;
  susp.vPitch += (MpitchNet / S.Iy) * h;
  susp.vRoll += (MrollNet / S.Ix) * h;

  // Light numerical structural damping for total rock-solid stability
  const damp = Math.exp(-1.5 * h);
  susp.vHeave *= damp; susp.vPitch *= damp; susp.vRoll *= damp;

  susp.heave = clamp(susp.heave + susp.vHeave * h, -0.042, 0.045);
  susp.pitch = clamp(susp.pitch + susp.vPitch * h, -0.045, 0.045);
  susp.roll = clamp(susp.roll + susp.vRoll * h, -0.065, 0.065);
}
