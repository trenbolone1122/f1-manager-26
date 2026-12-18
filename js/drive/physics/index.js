// Four-wheel 2026 Formula 1 Vehicle Dynamics Engine.
// Pure math (zero DOM, zero three.js), deterministic fixed-step integration with 4 substeps per tick (480 Hz at 120 Hz).
// Drop-in superset of js/physics.js createPlayerCar() exposing full per-wheel, suspension, aero,
// brake, thermal, wet, and powertrain telemetry for vehicle visuals, FX, audio, and HUD.

import {
  G, SPEC_2026, WHEEL_GEO, CORNER_IDS, COMPOUNDS, getCompound,
  clamp, wrapAngle,
} from './config.js';
import { evalAero, stepActiveAero } from './aero.js';
import {
  createSuspensionState, resetSuspension, sampleWheelRoadHeight, stepSuspension,
} from './suspension.js';
import {
  createWheelState, resetWheelTyre, stepWheelTyre,
  updateTyreThermalAndWear, localWaterDepth,
} from './tyres.js';
import {
  createDrivetrainState, resetDrivetrain, stepDrivetrainLogic,
  evalDrivetrainSubstep, updateErsEnergy,
} from './drivetrain.js';
import { createBrakesState, resetBrakes, evalBrakesSubstep, updateBrakeTemps } from './brakes.js';
import {
  computeSteerLimit, evalSteering, applyWheelSteerAngles,
  evalPedalAssists, evalTractionControl,
} from './assists.js';
import { resolveBarrierContact, applyWorldImpulse } from './collision.js';
import { createDamageState, resetDamageState, syncDamageState } from './damage-state.js';
import { createCrashFeel } from './crash-feel.js';
import { initRapier, getRapier, isRapierReady } from './rapier-loader.js';
import { carOnFloor } from '../../pitfloor.js';
import { createSolidsRegistry, COLLISION_GROUPS, KIND_PROPS } from './solids.js';
import {
  buildTrackSolids, buildPitFrontClosureSolids, buildSceneryFallbackSolids, computePitBuildingBounds,
} from './track-solids.js';
import {
  createRapierWorld, CAR_COLLIDER_PARTS, eulerYXZToQuat, quatToEulerYXZ,
} from './rapier-world.js';

export {
  SPEC_2026, WHEEL_GEO, CORNER_IDS, COMPOUNDS, getCompound,
  initRapier, getRapier, isRapierReady,
  createSolidsRegistry, COLLISION_GROUPS, KIND_PROPS,
  buildTrackSolids, buildPitFrontClosureSolids, buildSceneryFallbackSolids, computePitBuildingBounds,
  createRapierWorld, CAR_COLLIDER_PARTS,
};

const S = SPEC_2026;
const SUBSTEPS = 4;

// [physics_engineer] True 3D local grade along a ruled track ribbon P(s, d) = C(s) + d * n(s):
// arc-length metric at lateral offset d is (1 - d * k), so on the inside of an uphill hairpin
// the true tarmac pitch is slope / (1 - d * k) rather than centerline slope.
function localRoadSlope(pt, d) {
  if (!pt) return 0;
  const den = clamp(1 - (d || 0) * (pt.k || 0), 0.35, 2.5);
  return (pt.slope || 0) / den;
}

const DEFAULT_PERF = {
  mass: 778,
  power: 1.0,
  drag: 1.0,
  df: 1.0,
  mu: 1.72,
  ersEff: 1.0,
  reliability: 1.0,
};

/**
 * Create a four-wheel 2026 F1 player car simulation instance.
 * Compatible with js/drive/world.js (`createPlayerCar({ path, perf, compound, fuelLaps, assists, ... })`).
 */
export function createDriveCar(opts = {}) {
  const defaultPath = opts.path || null;
  const perf = opts.perf ? Object.assign({}, DEFAULT_PERF, opts.perf) : Object.assign({}, DEFAULT_PERF);
  const startCompound = COMPOUNDS[opts.compound] ? opts.compound : 'M';
  const assistsDefault = Object.assign(
    { steering: 1, braking: 1, traction: 2, gears: 'auto', aero: 'auto' },
    opts.assists || {},
  );
  const fuelKgInit = opts.fuelKg != null
    ? opts.fuelKg
    : Math.max(2, (opts.fuelLaps != null ? opts.fuelLaps : 5) * S.fuelPerLapKg);

  const susp = createSuspensionState();
  const drive = createDrivetrainState();
  const brakes = createBrakesState(opts.brakeBias ?? S.brakes.defaultBias);
  const wheels = [0, 1, 2, 3].map(i => createWheelState(i));
  const tcState = { scale: 1.0, active: 0 };

  let weatherRef = opts.weather || { rain: 0, wet: 0, line: 0 };
  let lineRef = opts.line || null;
  const wearMul = opts.wearMul ?? 1.0;

  // Optional Rapier WASM 6-DOF rigid-body backend (gracefully null in analytic fallback mode)
  let rapierWorld = null;
  let rapierRec = null;
  const qTmp = [0, 0, 0, 1];
  const eulTmp = { pitch: 0, yaw: 0, roll: 0 };

  // Scratch buffers (zero per-step allocations)
  const atTmp = {};
  const atNextTmp = {};
  const floorTmp = { lift: 0, pitch: 0 };
  const edgeTmp = {};
  const aeroOut = {};
  const dtOut = {};

  // Previous-substep chassis forces feed into suspension load transfer
  let prevFxTotal = 0;
  let prevFyFront = 0;
  let prevFyRear = 0;

  const initComp = getCompound(startCompound);
  const initT0 = initComp.isWet ? (initComp.id === 'W' ? 56 : 74) : 82;

  const crashFeelCtrl = createCrashFeel();
  const flippedContactTmp = {
    scraping: false, vNorm: 0, speed: 0, energy: 0, scrapeSpeed: 0, normal: [0, 0, -1],
  };

  const car = {
    // World pose & velocities (legacy contract + Rapier 6-DOF quaternion)
    x: 0, y: 0, z: 0, h: 0,
    vx: 0, vy: 0, vz: 0,
    u: 0, w: 0, r: 0,
    s: opts.startS ?? 0, d: 0, sPrev: opts.startS ?? 0,
    rel: 0,
    pitch: 0, roll: 0,
    quat: [0, 0, 0, 1],
    airborne: false,
    rapierActive: false,

    // Sprung chassis vs road orientation (extended)
    roadPitch: 0, roadRoll: 0,
    bodyHeave: 0, bodyPitch: 0, bodyRoll: 0,
    rideHeightF: S.floorYFront, rideHeightR: S.floorYRear,
    rake: S.floorYRear - S.floorYFront,
    bottoming: 0, plankForce: 0,

    // Controls & drivetrain (legacy + extended)
    gear: 1, rpm: 0.18, rpmRaw: S.pu.idleRpm,
    ers: 0.65, deploy: 0, overtakeActive: false,
    iceKw: 0, deployKw: 0, harvestKw: 0,
    clutch: 0, antiStall: false, turboBoost: 0.2,
    aero: 'corner', aeroFlap: 0, aeroManual: false, aeroChanged: null,
    reverse: false, limiter: false,
    shiftT: 0, shifted: 0,
    steer: 0, steerAngle: 0,
    throttle: 0, brake: 0,

    // Aero forces (extended)
    downforceF: 0, downforceR: 0, downforce: 0,
    dragForce: 0, aeroBalanceF: S.aero.frontBalanceCorner, floorStall: 0,

    // Brakes & assists telemetry (extended)
    assists: assistsDefault,
    brakeBias: brakes.bias,
    bbwHarvestFrac: 0,
    absActive: 0,
    tcActive: 0,
    brakeGlowMax: 0,

    // Aggregate tyre & slip telemetry (legacy + extended)
    slip: 0, slipAngle: 0,
    lockup: 0, wheelspin: 0,
    lock: 0, spin: 0,
    wallHit: 0, lastImpact: 0,
    surface: 'track', grip: 1,
    onTrack: true, offTrack: false, offTrackAll: false,
    onKerb: false, inPitLane: false,
    rumble: 0, kerbIntensity: 0,
    fuelKg: fuelKgInit,
    tyres: {
      compound: startCompound,
      wear: [0, 0, 0, 0],
      temp: [initT0, initT0, initT0, initT0],
    },
    tyreWear: 0, tyreTemp: initT0, tyreAge: 0, compound: startCompound,
    flatSpotMax: 0,

    // Wet weather & track state (extended)
    wetUnder: 0,
    waterDepth: 0, aquaplane: 0, wetness: 0, onDryLine: 1,

    // Damage & aero wake (legacy + extended per-part Rapier crash damage)
    damage: 0, damageFront: 0, damageRear: 0, damageFloor: 0, damageBody: 0,
    damageWheels: [0, 0, 0, 0],
    damageState: createDamageState(),
    reliability: clamp(perf.reliability ?? 1.0, 0.30, 1.0),
    mechHealth: 1.0,
    crashFeel: crashFeelCtrl.state,
    steeringPull: 0,
    detachedParts: [],
    contacts: [],
    debris: [],
    puncturesEnabled: !!opts.punctures,
    dirtyAir: 0, slipstream: 0,

    // Accelerations & speed (legacy)
    ax: 0, ay: 0, az: 0,
    gx: 0, gy: 0, gz: 1,
    speed: 0,
    perf,
    pitSide: null,

    // Per-wheel state array [FL, FR, RL, RR] (extended)
    wheels,

    setWeather(w) { weatherRef = w || { rain: 0, wet: 0, line: 0 }; },
    setLine(l) { lineRef = l || null; },
    setBrakeBias(b) {
      brakes.bias = clamp(b, 0.48, 0.66);
      car.brakeBias = brakes.bias;
    },

    setCompound(c) {
      const comp = getCompound(c);
      car.compound = comp.id;
      car.tyres.compound = comp.id;
      for (let i = 0; i < 4; i++) {
        resetWheelTyre(wheels[i], comp);
        car.tyres.wear[i] = 0;
        car.tyres.temp[i] = wheels[i].tempSurface;
      }
      car.tyreWear = 0;
      car.tyreTemp = wheels[0].tempSurface;
      car.tyreAge = 0;
      car.flatSpotMax = 0;
    },

    gripNow() {
      return car.grip;
    },

    steerLimit(v, level) {
      const lv = level == null ? car.assists.steering : level;
      return computeSteerLimit(v, lv, car.perf.mu, Math.max(0.25, car.grip), car.perf.mass + car.fuelKg, car.perf.df ?? 1);
    },

    /**
     * Place the car on track.
     * Supports both `place(s, d, v, hOff)` (world.js) and `place(path, s, d, hOff, v)`.
     */
    place(a0, a1 = 0, a2 = 0, a3 = 0, a4 = 0) {
      let path, s, d, v, hOff;
      if (a0 && typeof a0 === 'object' && typeof a0.at === 'function') {
        path = a0; s = a1; d = a2; hOff = a3; v = a4;
      } else {
        path = defaultPath; s = a0; d = a1; v = a2; hOff = a3;
      }
      const a = path.at(s, atTmp);
      car.s = path.wrap(s);
      car.sPrev = car.s;
      car.d = d;
      car.x = a.x + a.nx * d;
      car.z = a.z + a.nz * d;
      car.y = a.y;
      car.h = wrapAngle(a.h + (hOff || 0));
      car.rel = wrapAngle(car.h - a.h);
      car.u = v;
      car.w = 0;
      car.r = 0;
      car.vx = Math.sin(car.h) * v;
      car.vz = Math.cos(car.h) * v;
      car.speed = Math.abs(v);
      car.v = car.speed;
      car.offTrack = false;
      car.ax = 0; car.ay = 0; car.az = 0;
      car.gx = 0; car.gy = 0; car.gz = 1;
      car.slip = 0; car.slipAngle = 0;
      car.lockup = 0; car.wheelspin = 0;
      car.lock = 0; car.spin = 0;
      car.wallHit = 0; car.lastImpact = 0;
      car.steer = 0; car.steerAngle = 0;
      applyWheelSteerAngles(wheels, 0);
      car.throttle = 0; car.brake = 0;
      car.pitSide = null;
      prevFxTotal = 0; prevFyFront = 0; prevFyRear = 0;

      const slInit = localRoadSlope(a, car.d);
      car.roadPitch = -Math.atan(slInit) * Math.cos(car.rel);
      car.roadRoll = Math.atan(slInit) * Math.sin(car.rel);
      car.bodyHeave = 0; car.bodyPitch = 0; car.bodyRoll = 0;
      car.pitch = car.roadPitch; car.roll = car.roadRoll;
      car.rideHeightF = S.floorYFront; car.rideHeightR = S.floorYRear;
      car.rake = S.floorYRear - S.floorYFront;
      car.bottoming = 0; car.plankForce = 0;

      const totalMass = car.perf.mass + car.fuelKg;
      resetSuspension(susp, totalMass);
      resetDrivetrain(drive, v);
      resetBrakes(brakes, wheels);
      tcState.scale = 1.0; tcState.active = 0; tcState.wash = 0; car.steerSat = 0;
      car.aero = 'corner'; car.aeroFlap = 0; car.aeroManual = false; car.aeroChanged = null;

      const cmp = getCompound(car.tyres.compound);
      for (let i = 0; i < 4; i++) {
        resetWheelTyre(wheels[i], cmp);
        wheels[i].omega = v / WHEEL_GEO[i].R;
        wheels[i].spinAngle = 0;
        wheels[i].load = susp.fz[i];
        car.tyres.wear[i] = wheels[i].wear;
        car.tyres.temp[i] = wheels[i].tempSurface;
      }

      car.gear = drive.gear;
      car.rpm = drive.rpm;
      car.rpmRaw = drive.rpmRaw;
      car.reverse = false;
      car.limiter = false;
      car.shiftT = 0; car.shifted = 0;
      car.tyreWear = 0;
      car.tyreTemp = wheels[0].tempSurface;
      car.flatSpotMax = 0;
      car.brakeGlowMax = 0;
      car.vy = v * (a.slope || 0);
      car.airborne = false;
      car.damage = 0; car.damageFront = 0; car.damageRear = 0; car.damageFloor = 0; car.damageBody = 0;
      car.damageWheels[0] = 0; car.damageWheels[1] = 0; car.damageWheels[2] = 0; car.damageWheels[3] = 0;
      resetDamageState(car.damageState);
      car.mechHealth = 1.0;
      crashFeelCtrl.reset();
      car.steeringPull = 0;
      car.detachedParts.length = 0;
      car.contacts.length = 0;
      eulerYXZToQuat(car.pitch, car.h, car.roll, car.quat);

      if (rapierRec) {
        const rb = rapierRec.rb;
        rapierWorld.resetCarParts(rapierRec);
        rb.setTranslation({ x: car.x, y: car.y, z: car.z }, true);
        rb.setRotation({ x: car.quat[0], y: car.quat[1], z: car.quat[2], w: car.quat[3] }, true);
        rb.setLinvel({ x: car.vx, y: car.vy, z: car.vz }, true);
        rb.setAngvel({ x: 0, y: 0, z: 0 }, true);
        rapierRec.prevPos[0] = car.x; rapierRec.prevPos[1] = car.y; rapierRec.prevPos[2] = car.z;
        rapierRec.currPos[0] = car.x; rapierRec.currPos[1] = car.y; rapierRec.currPos[2] = car.z;
        for (let k = 0; k < 4; k++) { rapierRec.prevQuat[k] = car.quat[k]; rapierRec.currQuat[k] = car.quat[k]; }
        rapierRec.preVel[0] = car.vx; rapierRec.preVel[1] = car.vy; rapierRec.preVel[2] = car.vz;
        rapierRec.lastS = car.s;
      }
      return car;
    },

    pitStop(newCompound, repair = true) {
      if (newCompound && COMPOUNDS[newCompound]) car.setCompound(newCompound);
      else car.setCompound(car.tyres.compound);
      if (repair) {
        car.damage = 0;
        car.damageFront = 0;
        car.damageRear = 0;
        car.damageFloor = 0;
        car.damageBody = 0;
        car.damageWheels[0] = 0; car.damageWheels[1] = 0; car.damageWheels[2] = 0; car.damageWheels[3] = 0;
        resetDamageState(car.damageState);
        car.steeringPull = 0;
        car.detachedParts.length = 0;
        if (rapierRec && rapierWorld) rapierWorld.resetCarParts(rapierRec);
      }
    },

    attachRapier(rw, carId = 'player') {
      if (!rw) {
        rapierWorld = null;
        rapierRec = null;
        car.rapierActive = false;
        return car;
      }
      rapierWorld = rw;
      rapierRec = rw.createPlayerBody(carId, { mass: car.perf.mass + car.fuelKg });
      car.rapierActive = true;
      car.debris = rw.debris;
      eulerYXZToQuat(car.pitch, car.h, car.roll, car.quat);
      const rb = rapierRec.rb;
      rb.setTranslation({ x: car.x, y: car.y, z: car.z }, true);
      rb.setRotation({ x: car.quat[0], y: car.quat[1], z: car.quat[2], w: car.quat[3] }, true);
      rb.setLinvel({ x: car.vx, y: car.vy || 0, z: car.vz }, true);
      rb.setAngvel({ x: 0, y: car.r, z: 0 }, true);
      return car;
    },

    /**
     * Read back post-collision 6-DOF pose, velocities, energy-based damage, contacts & debris
     * after rapierWorld.step(dt) finishes.
     */
    syncFromRapier(pathArg, dtArg = 1 / 120) {
      if (!rapierRec || !rapierWorld) return car;
      const path = pathArg || defaultPath;
      const rb = rapierRec.rb;
      const t = rb.translation();
      const rot = rb.rotation();
      const v = rb.linvel();
      const av = rb.angvel();

      // Anti-explosion sanity guard (keeps velocities & pose strictly finite and physically bounded)
      let vx = Number.isFinite(v.x) ? v.x : 0;
      let vy = Number.isFinite(v.y) ? v.y : 0;
      let vz = Number.isFinite(v.z) ? v.z : 0;
      const spd3 = Math.hypot(vx, vy, vz);
      if (spd3 > 135) {
        const s = 135 / spd3;
        vx *= s; vy *= s; vz *= s;
        rb.setLinvel({ x: vx, y: vy, z: vz }, true);
      }
      let axv = Number.isFinite(av.x) ? av.x : 0;
      let ayv = Number.isFinite(av.y) ? av.y : 0;
      let azv = Number.isFinite(av.z) ? av.z : 0;
      let avClamped = false;
      if (Math.abs(ayv) > 3.8) { ayv = clamp(ayv, -3.8, 3.8); avClamped = true; }
      const avMag = Math.hypot(axv, ayv, azv);
      if (avMag > 5.0) {
        const s = 5.0 / avMag;
        axv *= s; ayv *= s; azv *= s;
        avClamped = true;
      }
      if (avClamped) rb.setAngvel({ x: axv, y: ayv, z: azv }, true);

      const px = Number.isFinite(t.x) ? t.x : car.x;
      const py = Number.isFinite(t.y) ? t.y : car.y;
      const pz = Number.isFinite(t.z) ? t.z : car.z;
      const qx = Number.isFinite(rot.x) ? rot.x : 0;
      const qy = Number.isFinite(rot.y) ? rot.y : 0;
      const qz = Number.isFinite(rot.z) ? rot.z : 0;
      const qw = Number.isFinite(rot.w) ? rot.w : 1;

      car.x = px; car.y = py; car.z = pz;
      car.vx = vx; car.vy = vy; car.vz = vz;
      car.quat[0] = qx; car.quat[1] = qy; car.quat[2] = qz; car.quat[3] = qw;
      rapierRec.currPos[0] = px; rapierRec.currPos[1] = py; rapierRec.currPos[2] = pz;
      rapierRec.currQuat[0] = qx; rapierRec.currQuat[1] = qy; rapierRec.currQuat[2] = qz; rapierRec.currQuat[3] = qw;

      const eul = quatToEulerYXZ(qx, qy, qz, qw, eulTmp);
      car.h = wrapAngle(eul.yaw);
      car.pitch = eul.pitch;
      car.roll = eul.roll;

      const fx = Math.sin(car.h), fz = Math.cos(car.h);
      car.u = clamp(vx * fx + vz * fz, -40, 135);
      car.w = clamp(vx * fz - vz * fx, -55, 55);
      // Preserve exact end-of-step yaw rate from 480 Hz tyre integration when no collision impulse altered angvel.y
      const cmdWy = rapierRec.cmdWy;
      if (cmdWy != null && rapierRec.crashTimer <= 0 && Math.abs(ayv - cmdWy) < 0.08) {
        car.r = clamp(rapierRec.endR ?? ayv, -3.8, 3.8);
      } else {
        car.r = clamp(ayv, -3.8, 3.8);
      }
      car.speed = Math.hypot(vx, vz);

      if (path) {
        const pr = path.project(car.x, car.z, car.s);
        car.s = pr.s;
        car.d = pr.d;
        const pb = path.at(car.s, atTmp);
        // Hard solid-road invariant: chassis reference can never rest beneath the road surface
        const slSync = localRoadSlope(pb, car.d);
        if (car.y < pb.y - 0.015 || !Number.isFinite(car.y)) {
          car.y = pb.y;
          car.vy = Math.max(car.vy, (car.vx * pb.tx + car.vz * pb.tz) * slSync);
          rb.setTranslation({ x: car.x, y: pb.y, z: car.z }, true);
          rb.setLinvel({ x: car.vx, y: car.vy, z: car.vz }, true);
          rapierRec.currPos[1] = pb.y;
          if (rapierWorld && rapierWorld.stats) rapierWorld.stats.belowGroundFixes = (rapierWorld.stats.belowGroundFixes || 0) + 1;
        }
        car.rel = wrapAngle(car.h - pb.h);
        car.roadPitch = -Math.atan(slSync) * Math.cos(car.rel);
        car.roadRoll = Math.atan(slSync) * Math.sin(car.rel);
        car.airborne = (car.y - pb.y) > 0.24
          || Math.abs(car.pitch - car.roadPitch) > 0.70
          || Math.abs(car.roll - car.roadRoll) > 0.70;
      }

      // Sync per-part energy-based damage & detached part list (weighted structural total, never saturating at 0.88)
      const dm = rapierRec.damage;
      car.damageFront = dm.front;
      car.damageRear = dm.rear;
      car.damageFloor = dm.floor;
      car.damageBody = dm.body;
      car.damageWheels[0] = dm.wheels[0];
      car.damageWheels[1] = dm.wheels[1];
      car.damageWheels[2] = dm.wheels[2];
      car.damageWheels[3] = dm.wheels[3];
      const maxWhDmg = Math.max(dm.wheels[0], dm.wheels[1], dm.wheels[2], dm.wheels[3]);
      const avgWhDmg = (dm.wheels[0] + dm.wheels[1] + dm.wheels[2] + dm.wheels[3]) * 0.25;
      car.damage = clamp(
        dm.front * 0.28 + dm.rear * 0.22 + dm.floor * 0.16 + dm.body * 0.40 + maxWhDmg * 0.20 + avgWhDmg * 0.08,
        0, 1
      );

      car.detachedParts.length = 0;
      for (const pName of rapierRec.detached) car.detachedParts.push(pName);

      // Publish zero-GC per-part visual damage state (wheelBend, wingState, detached, 4 dent spots)
      syncDamageState(car.damageState, {
        overall: car.damage,
        front: dm.front,
        rear: dm.rear,
        floor: dm.floor,
        body: dm.body,
        wheels: dm.wheels,
        frontWingDetached: rapierRec.detached.has('front_wing'),
        rearWingDetached: rapierRec.detached.has('rear_wing'),
        wingTiltFront: rapierRec.wingTilt ? rapierRec.wingTilt.front : 0,
        wingTiltRear: rapierRec.wingTilt ? rapierRec.wingTilt.rear : 0,
        wheelSign: rapierRec.wheelSign,
        spots: rapierRec.spots,
      });

      // Collect player contacts from this step, update crashFeel + dual-rumble, and populate legacy wallHit / lastImpact
      car.contacts.length = 0;
      let maxHitSpd = 0;
      const allC = rapierWorld.contacts;
      for (let i = 0; i < allC.length; i++) {
        const c = allC[i];
        const isA = c.carA === rapierRec.id;
        const isB = c.carB === rapierRec.id;
        if (isA || isB) {
          car.contacts.push(c);
          if (!c.scraping && c.impulse > 550 && c.speed > maxHitSpd) maxHitSpd = c.speed;
          // Feed directional contact impulse into crashFeel (flip normal if player is carB)
          let cfIn = c;
          if (!isA && isB && Array.isArray(c.normal)) {
            flippedContactTmp.scraping = !!c.scraping;
            flippedContactTmp.vNorm = c.vNorm;
            flippedContactTmp.speed = c.speed;
            flippedContactTmp.energy = c.energy;
            flippedContactTmp.scrapeSpeed = c.scrapeSpeed;
            flippedContactTmp.normal[0] = -(c.normal[0] || 0);
            flippedContactTmp.normal[1] = -(c.normal[1] || 0);
            flippedContactTmp.normal[2] = -(c.normal[2] || 0);
            cfIn = flippedContactTmp;
          }
          const rEvt = crashFeelCtrl.applyContact(cfIn, car.h);
          if (rEvt) {
            c.rumbleStrong = rEvt.strong;
            c.rumbleWeak = rEvt.weak;
            c.rumbleMs = rEvt.durationMs;
          }
        }
      }
      crashFeelCtrl.step(dtArg);
      car.wallHit = maxHitSpd;
      if (maxHitSpd > 0) car.lastImpact = maxHitSpd;
      car.debris = rapierWorld.debris;
      rapierRec.crashTimer = Math.max(0, rapierRec.crashTimer - dtArg);
      rapierRec.lastWallImpulse = 0;
      return car;
    },

    /**
     * Kinematic pose override for pit-lane autopilot / jack lift without triggering Rapier step fighting.
     * Clears offTrack, preserves inPitLane, updates wheel spin, and syncs Rapier body + spatial window.
     */
    setKinematicPose(pose = {}, stepDt = 1 / 120) {
      const yOff = Number.isFinite(pose.yOffset) ? pose.yOffset : 0;
      if (Number.isFinite(pose.s)) { car.sPrev = car.s; car.s = pose.s; }
      if (Number.isFinite(pose.d)) car.d = pose.d;
      if (Number.isFinite(pose.x)) car.x = pose.x;
      if (Number.isFinite(pose.y)) car.y = pose.y + yOff;
      if (Number.isFinite(pose.z)) car.z = pose.z;
      if (Number.isFinite(pose.h)) car.h = wrapAngle(pose.h);
      if (Number.isFinite(pose.pitch)) car.pitch = pose.pitch;
      if (Number.isFinite(pose.roll)) car.roll = pose.roll;
      const spd = Number.isFinite(pose.speed) ? Math.max(0, pose.speed) : car.speed;
      car.speed = spd;
      car.u = spd;
      car.w = 0;
      car.r = 0;
      car.vx = Number.isFinite(pose.vx) ? pose.vx : Math.sin(car.h) * spd;
      car.vz = Number.isFinite(pose.vz) ? pose.vz : Math.cos(car.h) * spd;
      car.vy = 0;
      if (Number.isFinite(pose.steerAngle)) {
        car.steerAngle = pose.steerAngle;
        applyWheelSteerAngles(wheels, car.steerAngle);
      }
      if (Number.isFinite(pose.throttle)) car.throttle = pose.throttle;
      if (Number.isFinite(pose.brake)) car.brake = pose.brake;
      if (pose.limiter != null) { car.limiter = !!pose.limiter; drive.limiter = car.limiter; }
      if (Number.isFinite(pose.gear)) { car.gear = pose.gear; drive.gear = pose.gear; }
      if (Number.isFinite(pose.rpm)) { car.rpm = pose.rpm; drive.rpm = pose.rpm; }
      car.inPitLane = !!pose.inPitLane;
      car.offTrack = false;
      car.onTrack = true;
      car.airborne = false;
      car.surface = 'track';
      crashFeelCtrl.step(stepDt);
      eulerYXZToQuat(car.pitch, car.h, car.roll, car.quat);
      const rEff = S.tyre.radius || 0.36;
      const wOmega = spd / rEff;
      for (let i = 0; i < 4; i++) {
        wheels[i].omega = wOmega;
        wheels[i].spinAngle = (wheels[i].spinAngle + wOmega * stepDt) % (Math.PI * 2);
      }
      if (rapierRec) {
        const rb = rapierRec.rb;
        rb.setTranslation({ x: car.x, y: car.y, z: car.z }, true);
        rb.setRotation({ x: car.quat[0], y: car.quat[1], z: car.quat[2], w: car.quat[3] }, true);
        rb.setLinvel({ x: car.vx, y: 0, z: car.vz }, true);
        rb.setAngvel({ x: 0, y: 0, z: 0 }, true);
        rapierRec.prevPos[0] = car.x; rapierRec.prevPos[1] = car.y; rapierRec.prevPos[2] = car.z;
        rapierRec.currPos[0] = car.x; rapierRec.currPos[1] = car.y; rapierRec.currPos[2] = car.z;
        rapierRec.prevQuat[0] = car.quat[0]; rapierRec.prevQuat[1] = car.quat[1]; rapierRec.prevQuat[2] = car.quat[2]; rapierRec.prevQuat[3] = car.quat[3];
        rapierRec.currQuat[0] = car.quat[0]; rapierRec.currQuat[1] = car.quat[1]; rapierRec.currQuat[2] = car.quat[2]; rapierRec.currQuat[3] = car.quat[3];
        rapierRec.crashTimer = 0;
        if (Number.isFinite(car.s)) rapierRec.lastS = car.s;
        if (rapierWorld && rapierWorld.syncSpatialWindow) {
          rapierWorld.syncSpatialWindow(car.x, car.z, false);
        }
      }
      return car;
    },

    applyImpulse(jx, jz, px, pz) {
      if (rapierRec) {
        const rb = rapierRec.rb;
        const t = rb.translation();
        if (px != null && pz != null) {
          rb.applyImpulseAtPoint({ x: jx, y: 0, z: jz }, { x: px, y: t.y + 0.35, z: pz }, true);
        } else {
          rb.applyImpulse({ x: jx, y: 0, z: jz }, true);
        }
        return;
      }
      applyWorldImpulse(car, jx, jz, px, pz, susp);
    },

    /**
     * Advance physics by dt (normally 1/120 s; executes 4 internal substeps at 480 Hz).
     * Supports `step(dt, ctl, env)` (world.js) and `step(dt, ctl, path, assists, env)`.
     */
    step(dt, ctl = {}, a2 = {}, a3 = null, a4 = null) {
      if (!(dt > 0)) return car;
      let path = defaultPath;
      let assists = car.assists;
      let env = a2 || {};
      if (a2 && typeof a2 === 'object' && typeof a2.project === 'function') {
        path = a2;
        assists = a3 || car.assists;
        env = a4 || {};
      } else {
        if (env.path) path = env.path;
        if (env.assists) assists = env.assists;
      }

      const dtClamped = Math.min(dt, 0.025);
      const totalMass = car.perf.mass + car.fuelKg;
      const cmp = getCompound(car.tyres.compound);
      const muScale = car.perf.mu / S.tyre.baseMu;

      if (env.weather) weatherRef = env.weather;
      if (env.line) lineRef = env.line;
      if (ctl.brakeBias != null) car.setBrakeBias(ctl.brakeBias);

      const wx = weatherRef || { rain: 0, wet: 0, line: 0 };
      const wet = clamp(wx.wet || 0, 0, 1);
      const rain = clamp(wx.rain || 0, 0, 1);
      car.wetness = wet;

      // --- 0. If Rapier dynamic body is attached, read live pre-step pose & velocities from Rapier
      let rapierPosY = car.y;
      let rapierVelY = car.vy;
      let rapierAvX = 0, rapierAvY = car.r, rapierAvZ = 0;
      let isAirborne = false, isFlipped = false;
      if (rapierRec) {
        const rb = rapierRec.rb;
        const t0 = rb.translation();
        const r0 = rb.rotation();
        const v0 = rb.linvel();
        const av0 = rb.angvel();
        rapierRec.prevPos[0] = t0.x; rapierRec.prevPos[1] = t0.y; rapierRec.prevPos[2] = t0.z;
        rapierRec.prevQuat[0] = r0.x; rapierRec.prevQuat[1] = r0.y; rapierRec.prevQuat[2] = r0.z; rapierRec.prevQuat[3] = r0.w;
        rapierRec.preVel[0] = v0.x; rapierRec.preVel[1] = v0.y; rapierRec.preVel[2] = v0.z;

        const e0 = quatToEulerYXZ(r0.x, r0.y, r0.z, r0.w, eulTmp);
        car.x = t0.x; car.y = t0.y; car.z = t0.z;
        car.h = wrapAngle(e0.yaw);
        car.pitch = e0.pitch;
        car.roll = e0.roll;
        car.vx = v0.x; car.vy = v0.y; car.vz = v0.z;
        const fxR = Math.sin(car.h), fzR = Math.cos(car.h);
        car.u = clamp(v0.x * fxR + v0.z * fzR, -40, 135);
        car.w = clamp(v0.x * fzR - v0.z * fxR, -55, 55);
        if (rapierRec.cmdWy != null && rapierRec.crashTimer <= 0 && Math.abs(av0.y - rapierRec.cmdWy) < 0.08) {
          car.r = clamp(rapierRec.endR ?? av0.y, -12, 12);
        } else {
          car.r = clamp(av0.y, -12, 12);
        }
        car.speed = Math.hypot(v0.x, v0.z);
        rapierPosY = t0.y;
        rapierVelY = v0.y;
        rapierAvX = av0.x; rapierAvY = av0.y; rapierAvZ = av0.z;
      }

      // --- 1. Sample track geometry & per-wheel surfaces once per tick
      const pr0 = path.project(car.x, car.z, car.s);
      car.sPrev = car.s;
      car.s = pr0.s;
      car.d = pr0.d;
      const pa = path.at(car.s, atTmp);
      const edge = path.edge(car.s, edgeTmp);
      car.rel = wrapAngle(car.h - pa.h);
      if (rapierRec) {
        const rp0 = -Math.atan(pa.slope || 0) * Math.cos(car.rel);
        const rr0 = Math.atan(pa.slope || 0) * Math.sin(car.rel);
        isAirborne = (rapierPosY - pa.y) > 0.24;
        isFlipped = Math.abs(car.pitch - rp0) > 0.70 || Math.abs(car.roll - rr0) > 0.70;
        car.airborne = isAirborne || isFlipped;
      }
      const fx0 = Math.sin(car.h), fz0 = Math.cos(car.h);
      const lx0 = fz0, lz0 = -fx0;
      const lineD = lineRef ? lineRef.at(car.s, 'd') : 0;

      let waterSum = 0, kerbN = 0, offN = 0, rumbleMax = 0, dryLineSum = 0;
      let worstSurf = 'track';

      for (let i = 0; i < 4; i++) {
        const g = WHEEL_GEO[i];
        const dx = lx0 * g.x + fx0 * g.z;
        const dz = lz0 * g.x + fz0 * g.z;
        const dsW = dx * pa.tx + dz * pa.tz;
        const ddW = dx * pa.nx + dz * pa.nz;
        const sW = path.wrap(car.s + dsW);
        const dW = car.d + ddW;
        const srf = path.surface(sW, dW);

        if (i === 0) car.inPitLane = !!srf.pit;

        const wh = wheels[i];
        wh.worldX = car.x + dx;
        wh.worldY = car.y;
        wh.worldZ = car.z + dz;
        wh.trackS = sW;
        wh.trackD = dW;
        wh.surface = srf.type;
        wh.surfaceGrip = srf.grip;
        wh.surfaceDrag = srf.drag;
        wh.surfaceRumble = srf.rumble;
        wh.onKerb = srf.type === 'kerb';
        wh.rumble = srf.rumble * clamp(car.speed / 30, 0, 1);
        wh.water = localWaterDepth(wx, dW, lineD, srf.type);

        waterSum += wh.water;
        dryLineSum += clamp(1 - Math.abs(dW - lineD) / 2.6, 0, 1);
        if (srf.rumble > rumbleMax) rumbleMax = srf.rumble;
        if (srf.type === 'kerb') kerbN++;
        if (srf.type !== 'track' && srf.type !== 'kerb' && !srf.pit) {
          offN++;
          worstSurf = srf.type;
        }
      }

      car.surface = offN >= 2 ? worstSurf : kerbN >= 1 ? 'kerb' : 'track';
      car.onKerb = kerbN > 0;
      car.rumble = rumbleMax * clamp(car.speed / 30, 0, 1);
      car.kerbIntensity = car.onKerb ? car.rumble : 0;
      car.offTrack = !car.inPitLane && Math.abs(car.d) > (pa.halfW || edge.halfW || 6) + 1.0;
      car.onTrack = !car.offTrack;
      car.offTrackAll = offN === 4;
      car.waterDepth = waterSum * 0.25;
      car.wetUnder = car.waterDepth;
      car.onDryLine = dryLineSum * 0.25;

      // --- 2. Pedals, Steering, Active Aero, Drivetrain Logic (120 Hz)
      const thrIn = clamp(ctl.throttle || 0, 0, 1);
      const { throttle: thr, brake: brk } = evalPedalAssists(ctl, env, car.speed, car.u, assists.braking);
      car.throttle = env.launchHold ? thrIn : thr;
      car.brake = brk;

      // Aero wake from cars ahead (world.js passes slipstream; dirtyAir mirrors it unless overridden)
      car.slipstream = clamp(env.slipstream || 0, 0, 1);
      car.dirtyAir = clamp(env.dirtyAir != null ? env.dirtyAir : car.slipstream, 0, 1);

      const sLim = car.steerLimit(car.speed, assists.steering);
      const delta = evalSteering(car, dtClamped, {
        steerIn: ctl.steer,
        speed: car.speed,
        u: car.u,
        w: car.w,
        r: car.r,
        level: assists.steering,
        steerLimitVal: sLim,
        lineSteer: env.lineSteer,
        lineSteerWeight: env.lineSteerWeight,
      });
      car.steerAngle = delta;
      applyWheelSteerAngles(wheels, delta);

      // Active Aero mode & smooth flap actuator
      const straightZone = env.straightZone != null ? !!env.straightZone : !!(path.inAero && path.inAero(car.s));
      const aeroChanged = stepActiveAero(car, dtClamped, {
        straightZone: straightZone && wet < 0.55,
        brake: brk,
        steerAngle: delta,
        speed: car.speed,
        surface: car.surface,
        throttle: thr,
        aeroAssist: assists.aero,
        aeroToggle: ctl.aeroToggle,
      });
      if (aeroChanged) car.aeroChanged = aeroChanged;

      // Pit lane limiter speed (m/s): accepts explicit env.limiter, boolean env.pitLimiter, or inPitLane
      const limiterSpeed = env.limiter != null
        ? env.limiter
        : ((env.pitLimiter || car.inPitLane) ? (80 / 3.6) : 0);

      // Drivetrain logic (gear shifts, reverse, ERS deploy curve, turbo spool)
      const omegaRearTick = 0.5 * (wheels[2].omega + wheels[3].omega);
      stepDrivetrainLogic(drive, dtClamped, {
        u: car.u,
        speed: car.speed,
        throttle: thr,
        brake: brk,
        omegaRear: omegaRearTick,
        gearsAssist: assists.gears,
        gearUp: ctl.gearUp,
        gearDown: ctl.gearDown,
        overtake: ctl.overtake,
        overtakeArmed: env.overtakeArmed,
        energyMode: env.energyMode,
        launchHold: env.launchHold,
        noReverse: env.noReverse,
        limiterSpeed,
      });
      const brakeDrivesReverse = drive.reverse && !drive.revManual;

      // --- 3. Substepped 4-Wheel Vehicle Dynamics Integration (480 Hz)
      const h = dtClamped / SUBSTEPS;
      let axAccum = 0, ayAccum = 0, azAccum = 0;
      let iceWAccum = 0, deployWAccum = 0, harvestWAccum = 0;
      let bottomingMax = 0;

      const slope = localRoadSlope(pa, car.d);
      const vcurv = env.vcurv != null ? env.vcurv : (pa.vcurv || 0);
      const dfScale = car.perf.df ?? 1.0;
      const dragScale = car.perf.drag ?? 1.0;
      let hSim = car.h;

      for (let sub = 0; sub < SUBSTEPS; sub++) {
        const speed = Math.hypot(car.u, car.w);
        const relH = wrapAngle(hSim - pa.h);
        const gradeForward = slope * Math.cos(relH);
        const gradeLeft = -slope * Math.sin(relH);

        // 3a. Evaluate aerodynamics from current ride heights, yaw, flap, wake & per-part damage
        evalAero({
          u: car.u,
          w: car.w,
          flap: car.aeroFlap,
          rhF: susp.rhF,
          rhR: susp.rhR,
          slipstream: car.slipstream,
          dirtyAir: car.dirtyAir,
          damageFront: car.damageFront,
          damageRear: car.damageRear,
          damageFloor: car.damageFloor,
          damageBody: car.damageBody,
        }, aeroOut);
        aeroOut.dfFront *= dfScale;
        aeroOut.dfRear *= dfScale;
        aeroOut.dfTotal *= dfScale;
        aeroOut.drag *= dragScale;

        // 3b. Sample wheel road profile (kerb serrations, grass/gravel bumps, tyre flat spots)
        sampleWheelRoadHeight(susp, wheels, speed, h);

        // 3c. Step 3-DOF sprung chassis (heave, pitch, roll) & 4-corner wheel vertical loads
        stepSuspension(susp, h, {
          totalMass,
          dfFront: aeroOut.dfFront,
          dfRear: aeroOut.dfRear,
          fxTotal: prevFxTotal,
          fyFront: prevFyFront,
          fyRear: prevFyRear,
          vcurv,
          speed: car.u,
        });
        bottomingMax = Math.max(bottomingMax, susp.bottoming);

        // 3d. Traction Control & Drivetrain axle torques (ICE + MGU-K + LSD)
        const tcScale = evalTractionControl(tcState, h, {
          level: assists.traction,
          wheels,
          throttle: thr,
          speed,
          reverse: drive.reverse,
          frontSat: car.steerSat,
        });
        // [physics_engineer] Severe/terminal chassis damage reduces powertrain output (limp mode above 65% damage)
        const dmgPowerMul = car.damage > 0.65
          ? clamp(1 - ((car.damage - 0.65) / 0.35) * 0.62, 0.35, 1)
          : 1;
        // Fragile car/PU reliability (< 0.88) requires conservative thermal/mechanical headroom under sustained full load.
        // Healthy cars (>= 0.88) and default baseline cars (1.0) run at exact 1.0 with zero degradation.
        const relVal = clamp(car.perf.reliability ?? 1.0, 0.30, 1.0);
        car.reliability = relVal;
        const relBaseMargin = relVal < 0.88 ? (0.88 - relVal) * 0.025 : 0;
        const relPowerMul = clamp(1 - relBaseMargin - (1 - car.mechHealth) * 0.12, 0.85, 1.0);
        evalDrivetrainSubstep(drive, h, {
          omegaRL: wheels[2].omega,
          omegaRR: wheels[3].omega,
          u: car.u,
          throttle: env.launchHold ? thrIn : thr,
          brake: brk,
          powerScale: car.perf.power * dmgPowerMul * relPowerMul,
          tcScale,
          launchHold: env.launchHold,
          limiterSpeed,
        }, dtOut);

        // 3e. Brakes + rear BBW MGU-K harvest + per-wheel ABS modulation
        evalBrakesSubstep(brakes, h, {
          brake: brakeDrivesReverse ? 0 : brk,
          wheels,
          speed,
          ers: drive.ers,
          reverse: drive.reverse,
          absLevel: assists.braking,
          muScale,
          perfMass: totalMass,
          downforceTotal: aeroOut.dfTotal,
        });

        // 3f. Evaluate all 4 tyres & implicitly update wheel spin speeds
        // [physics_engineer] Real handling consequences of damage:
        // - Asymmetric front/rear suspension damage induces steering pull toward the damaged side
        // - Damaged corners lose tyre grip & add mechanical rolling drag; heavy body damage degrades overall grip
        const pullRaw = ((car.damageWheels[0] - car.damageWheels[1]) * 0.80
          + (car.damageWheels[2] - car.damageWheels[3]) * 0.25) * 0.052;
        const pullRamp = clamp((speed - 2.0) / 6.0, 0, 1);
        const pullSteer = clamp(pullRaw, -0.052, 0.052) * pullRamp;
        car.steeringPull = pullSteer;

        let FxCar = 0, FyCar = 0, MzCar = 0;
        let FyFrontSum = 0, FyRearSum = 0;

        for (let i = 0; i < 4; i++) {
          const wh = wheels[i];
          const g = WHEEL_GEO[i];
          const whDmg = car.damageWheels[i] || 0;
          const wheelMu = muScale * (1 - 0.32 * whDmg) * (1 - 0.18 * (car.damageBody || 0));
          wh.load = susp.fz[i];
          wh.suspTravel = susp.travel[i];
          wh.suspVel = susp.vel[i];

          // Wheel hub velocity in car frame (+Z forward, +X left)
          const vxHub = car.u - car.r * g.x;
          const vyHub = car.w + car.r * g.z;

          // Rotate hub velocity into wheel local frame (+steerAngle = LEFT turn; front wheels carry bent-toe pull)
          const effSteer = g.front ? (wh.steerAngle + pullSteer) : wh.steerAngle;
          const cosD = Math.cos(effSteer);
          const sinD = Math.sin(effSteer);
          const vxWheel = vxHub * cosD + vyHub * sinD;
          const vyWheel = -vxHub * sinD + vyHub * cosD;

          stepWheelTyre(wh, h, {
            vxWheel,
            vyWheel,
            fz: wh.load,
            comp: cmp,
            muScale: wheelMu,
            roll: susp.roll,
            speed,
          });

          // Bent suspension / rubbed upright adds asymmetric mechanical drag on the damaged corner
          const dmgDragCorner = whDmg > 0.02 && Math.abs(car.u) > 0.5
            ? -Math.sign(car.u) * whDmg * 420
            : 0;

          // Rotate wheel forces back to car frame
          const fxC = wh.fx * cosD - wh.fy * sinD + dmgDragCorner;
          const fyC = wh.fx * sinD + wh.fy * cosD;
          FxCar += fxC;
          FyCar += fyC;
          MzCar += g.z * fyC - g.x * fxC + wh.mzAlign;
          if (g.front) FyFrontSum += fyC;
          else FyRearSum += fyC;

          // Implicit wheel spin Euler update:
          // Traction reaction torque on wheel is -(wh.fx + wh.fRoll) * R,
          // while rolling resistance opposes wheel spin cleanly via -fRoll * R * spinSign.
          const tDrive = i === 2 ? dtOut.torqueRL : i === 3 ? dtOut.torqueRR : 0;
          const tBrake = brakes.totalTorque[i];
          const fxTraction = wh.fx + (wh.fRoll || 0);
          const spinSign = Math.abs(wh.omega) > 0.05 ? Math.sign(wh.omega) : (car.u >= 0 ? 1 : -1);
          const tRoll = Math.abs(wh.fRoll || 0) * g.R * 0.25 * spinSign;

          const denom = g.I + h * g.R * wh.dFx_dOmega;
          const tNet = tDrive - tBrake * spinSign - fxTraction * g.R - tRoll;
          let omegaNext = wh.omega + (h * tNet) / Math.max(denom, 0.25);

          // Brake caliper cannot reverse wheel rotation direction
          if (tBrake > 1) {
            if (wh.omega >= 0 && omegaNext < 0) omegaNext = 0;
            else if (wh.omega <= 0 && omegaNext > 0) omegaNext = 0;
          }
          wh.omega = clamp(omegaNext, -80, 420);
          wh.spinAngle += wh.omega * h;
          if (wh.spinAngle > 1e6 || wh.spinAngle < -1e6) wh.spinAngle %= (Math.PI * 2);
        }

        // Feed tyre forces into next substep's suspension load transfer
        prevFxTotal = FxCar - aeroOut.drag * Math.sign(car.u || 0);
        prevFyFront = FyFrontSum;
        prevFyRear = FyRearSum;

        // 3g. Aero drag, plank bottoming scrape drag, & road gravity slope forces
        const fAeroDrag = aeroOut.drag * Math.sign(car.u || 0);
        const fPlankDrag = susp.bottomingForce * 0.08 * Math.sign(car.u || 0);
        const fSlopeLon = -totalMass * G * gradeForward;
        const fSlopeLat = -totalMass * G * gradeLeft;
        const MzAeroDamp = -car.r * (140 + 4.8 * speed);

        const ax = (FxCar - fAeroDrag - fPlankDrag + fSlopeLon) / totalMass;
        const ay = (FyCar + fSlopeLat) / totalMass;
        const rDot = (MzCar + MzAeroDamp) / S.Iz;

        // 3h. Integrate rigid body velocities in car frame
        let uNext = car.u + (ax + car.w * car.r) * h;
        let wNext = car.w + (ay - car.u * car.r) * h;
        let rNext = car.r + rDot * h;

        // Low-speed static-friction & standstill hold stabilization
        const nextSpeed = Math.hypot(uNext, wNext);
        if (nextSpeed < 2.5) {
          const dampLat = Math.exp(-h * (nextSpeed < 0.8 ? 14 : 5));
          wNext *= dampLat;
          if (nextSpeed < 0.8) rNext *= dampLat;
        }
        if (!drive.reverse && uNext < 0 && brk > 0 && thr < 0.05 && car.u >= 0) uNext = 0;
        if (env.launchHold || (!brakeDrivesReverse && thr < 0.02 && nextSpeed < 0.6 && (brk > 0.05 || env.hold))) {
          uNext = 0; wNext = 0; rNext = 0;
          for (let i = 0; i < 4; i++) wheels[i].omega = 0;
        } else if (!brakeDrivesReverse && thr < 0.02 && nextSpeed < 0.15 && Math.abs(gradeForward) < 0.03) {
          uNext *= Math.exp(-h * 10);
        }

        car.u = Number.isFinite(uNext) ? clamp(uNext, -35, 130) : 0;
        car.w = Number.isFinite(wNext) ? clamp(wNext, -45, 45) : 0;
        car.r = Number.isFinite(rNext) ? clamp(rNext, -7.5, 7.5) : 0;

        // Transform to world frame & advance pose (only advance x/z/h directly in analytic fallback mode;
        // when Rapier is attached, advance hSim so end-of-step (vx, vz) aligns with post-step yaw hSim
        // with zero Coriolis double-counting when syncFromRapier reads back the Rapier rigid body).
        const hMid = hSim + 0.5 * car.r * h;
        const fxM = Math.sin(hMid), fzM = Math.cos(hMid);
        car.vx = car.u * fxM + car.w * fzM;
        car.vz = car.u * fzM - car.w * fxM;
        hSim = wrapAngle(hSim + car.r * h);
        if (!rapierRec) {
          car.x += car.vx * h;
          car.z += car.vz * h;
          car.h = hSim;
        }

        const az = vcurv * car.u * car.u;
        axAccum += ax;
        ayAccum += ay;
        azAccum += az;

        iceWAccum += dtOut.iceW;
        deployWAccum += dtOut.deployW;
        harvestWAccum += brakes.harvestW + dtOut.liftHarvestW;
      }

      // --- 4. Rigid-Body Integration & Collision Resolution (Rapier WASM or analytic fallback)
      if (rapierRec) {
        const rb = rapierRec.rb;
        car.bodyHeave = susp.heave;
        car.bodyPitch = susp.pitch;
        car.bodyRoll = susp.roll;
        car.rideHeightF = susp.rhF;
        car.rideHeightR = susp.rhR;
        car.rake = susp.rake;
        car.bottoming = bottomingMax;
        car.plankForce = susp.bottomingForce;

        if (isAirborne || isFlipped) {
          // Wheel-lift recovery: settle back onto the road quickly while damping roll/pitch/yaw hard (no ragdoll tumble)
          rapierRec.cmdWy = null;
          rapierRec.endR = null;
          const airDrag = Math.exp(-dtClamped * 0.45);
          const vySettle = clamp(rapierVelY - G * dtClamped * 1.4, -8.0, 1.8);
          rb.setLinvel({ x: rapierRec.preVel[0] * airDrag, y: vySettle, z: rapierRec.preVel[2] * airDrag }, true);
          const lxA = Math.cos(car.h), lzA = -Math.sin(car.h);
          const fxA = Math.sin(car.h), fzA = Math.cos(car.h);
          const wxA = clamp((car.roadPitch - car.pitch) * 14 - (rapierAvX * lxA + rapierAvZ * lzA) * 0.75, -2.0, 2.0);
          const wzA = clamp((car.roadRoll - car.roll) * 14 - (rapierAvX * fxA + rapierAvZ * fzA) * 0.75, -2.0, 2.0);
          const wyA = clamp(rapierAvY * Math.exp(-dtClamped * 4.5), -3.7, 3.7);
          rb.setAngvel({ x: wxA * lxA + wzA * fxA, y: wyA, z: wxA * lzA + wzA * fzA }, true);
        } else {
          // Grounded 4-wheel driving: feed tyre/aero/drivetrain velocities & exact slope-compensated
          // suspension elevation into the Rapier dynamic body (zero tracking lag on Eau Rouge / steep grades).
          const holdStill = env.launchHold
            || (!brakeDrivesReverse && thr < 0.02 && car.speed < 0.5 && (brk > 0.05 || env.hold))
            || (!brakeDrivesReverse && thr < 0.01 && brk < 0.01 && car.speed < 0.08 && Math.abs(pa.slope || 0) < 0.04);

          // Rotate end-of-step body velocity (u, w) into world frame at end-of-step yaw hSim so Rapier's
          // constant-velocity step lands at the exact post-step (u, w) in the rotated frame when free of contacts.
          const sinEnd = Math.sin(hSim), cosEnd = Math.cos(hSim);
          const vxEnd = car.u * sinEnd + car.w * cosEnd;
          const vzEnd = car.u * cosEnd - car.w * sinEnd;
          car.vx = vxEnd;
          car.vz = vzEnd;

          const denA = clamp(1 - (car.d || 0) * (pa.k || 0), 0.35, 2.5);
          const dsEst = holdStill ? 0 : (vxEnd * pa.tx + vzEnd * pa.tz) * dtClamped / denA;
          const pNext = dsEst !== 0 ? path.at(car.s + dsEst, atNextTmp) : pa;
          const yRoadNext = pNext.y;
          const vyRoad = (yRoadNext - pa.y) / dtClamped;
          // Keep ground-contact body reference strictly on/above tarmac (never sink on Eau Rouge / RBR grades)
          // Over a pit garage the wheels stand on its apron and floor, which are higher than the lane (js/pitfloor.js)
          const onFloor = carOnFloor(path.pit && path.pit.floor, car.x + vxEnd * dtClamped, car.z + vzEnd * dtClamped, hSim, yRoadNext, floorTmp);
          const yTargetNext = yRoadNext + onFloor.lift + Math.max(-0.006, susp.heave);
          // Slope-relative vertical tracking: tracks steep uphill climbs (+15 m/s at Eau Rouge) without clipping
          // while capping upward hops to small grounded kerb lifts (<= 1.6 m/s above road slope).
          let vyCmd = clamp((yTargetNext - rapierPosY) / dtClamped + G * dtClamped, vyRoad - 10, vyRoad + 8);
          if (!holdStill && rapierVelY > vyRoad + 0.8) {
            vyCmd = Math.max(vyCmd, clamp(rapierVelY - G * dtClamped * 1.2, vyRoad, vyRoad + 1.6));
          }

          if (holdStill) {
            rb.setLinvel({ x: 0, y: vyCmd, z: 0 }, true);
          } else {
            // Wheel suspension damage adds slight drag & asymmetric steering pull (never locks car immobile)
            const wDmgSum = car.damageWheels[0] + car.damageWheels[1] + car.damageWheels[2] + car.damageWheels[3];
            const dmgDrag = wDmgSum > 0.05 ? Math.exp(-dtClamped * wDmgSum * 0.16) : 1.0;
            rb.setLinvel({ x: vxEnd * dmgDrag, y: vyCmd, z: vzEnd * dmgDrag }, true);
          }

          // Drive pitch & roll cleanly to next-step true helicoid road slope + 3-DOF sprung pitch/roll with strong post-hit damping
          const relEnd = wrapAngle(hSim - pNext.h);
          const slNext = localRoadSlope(pNext, car.d);
          const targetPitch = -Math.atan(slNext) * Math.cos(relEnd) + susp.pitch + onFloor.pitch;
          const targetRoll = Math.atan(slNext) * Math.sin(relEnd) + susp.roll;
          const pErr = targetPitch - car.pitch;
          const rErr = targetRoll - car.roll;
          const crashBlend = rapierRec.crashTimer > 0 ? clamp(1 - rapierRec.crashTimer * 1.1, 0.30, 1.0) : 1.0;

          // Local pitch (about +X left) & roll (about +Z forward) rates -> world frame
          const lxW = cosEnd, lzW = -sinEnd;
          const fxW = sinEnd, fzW = cosEnd;
          const wxLoc = rapierRec.crashTimer > 0
            ? clamp(pErr * 22 - (rapierAvX * lxW + rapierAvZ * lzW) * 0.65, -2.2, 2.2)
            : clamp(pErr / dtClamped, -6, 6);
          const wzLoc = rapierRec.crashTimer > 0
            ? clamp(rErr * 22 - (rapierAvX * fxW + rapierAvZ * fzW) * 0.65, -2.2, 2.2)
            : clamp(rErr / dtClamped, -6, 6);
          const wxTarget = wxLoc * lxW + wzLoc * fxW;
          const wzTarget = wxLoc * lzW + wzLoc * fzW;
          const wyTarget = holdStill ? 0 : wrapAngle(hSim - car.h) / dtClamped;
          const wyScrub = rapierRec.crashTimer > 0 ? Math.exp(-dtClamped * 3.5) : 1.0;
          const wyCmd = clamp(
            rapierAvY * wyScrub + (wyTarget - rapierAvY * wyScrub) * (rapierRec.crashTimer > 0 ? Math.max(0.35, crashBlend) : 1.0),
            -3.7, 3.7,
          );
          rapierRec.cmdWy = wyCmd;
          rapierRec.endR = holdStill ? 0 : clamp(car.r, -3.7, 3.7);

          rb.setAngvel({
            x: rapierAvX + (wxTarget - rapierAvX) * crashBlend,
            y: wyCmd,
            z: rapierAvZ + (wzTarget - rapierAvZ) * crashBlend,
          }, true);
        }

        // If standalone (not orchestrated by world.js), step Rapier & sync back right now
        if (!env.deferRapierStep) {
          rapierWorld.step(dtClamped);
          car.syncFromRapier(path, dtClamped);
        }
      } else {
        car.wallHit = env.noWalls ? 0 : resolveBarrierContact(car, path, dtClamped, susp);
        if (car.wallHit > 0) {
          syncDamageState(car.damageState, {
            overall: car.damage,
            front: car.damageFront,
            rear: car.damageRear,
            floor: car.damageFloor,
            body: car.damageBody,
            wheels: car.damageWheels,
          });
          flippedContactTmp.scraping = false;
          flippedContactTmp.vNorm = car.wallHit;
          flippedContactTmp.speed = car.wallHit;
          flippedContactTmp.energy = 0.5 * 790 * car.wallHit * car.wallHit;
          flippedContactTmp.scrapeSpeed = 0;
          flippedContactTmp.normal[0] = 0; flippedContactTmp.normal[1] = 0; flippedContactTmp.normal[2] = -1;
          crashFeelCtrl.applyContact(flippedContactTmp, car.h);
        }
        crashFeelCtrl.step(dtClamped);

        // --- 5. Project onto track spline & update road + sprung chassis pose (analytic mode)
        const pr = path.project(car.x, car.z, car.s);
        car.s = pr.s;
        car.d = pr.d;
        const pb = path.at(car.s, atTmp);
        const relEnd = wrapAngle(car.h - pb.h);
        const slAna = localRoadSlope(pb, car.d);
        car.rel = relEnd;
        car.roadPitch = -Math.atan(slAna) * Math.cos(relEnd);
        car.roadRoll = Math.atan(slAna) * Math.sin(relEnd);
        car.bodyHeave = susp.heave;
        car.bodyPitch = susp.pitch;
        car.bodyRoll = susp.roll;
        const onFloor = carOnFloor(path.pit && path.pit.floor, car.x, car.z, car.h, pb.y, floorTmp);
        car.pitch = car.roadPitch + susp.pitch + onFloor.pitch;
        car.roll = car.roadRoll + susp.roll;
        car.y = pb.y + onFloor.lift + Math.max(-0.006, susp.heave);
        car.rideHeightF = susp.rhF;
        car.rideHeightR = susp.rhR;
        car.rake = susp.rake;
        car.bottoming = bottomingMax;
        car.plankForce = susp.bottomingForce;
        eulerYXZToQuat(car.pitch, car.h, car.roll, car.quat);
      }

      // --- 6. Update thermal, wear, flat spots, brakes, ERS energy, and fuel (120 Hz)
      const invSub = 1 / SUBSTEPS;
      const avgIceW = iceWAccum * invSub;
      const avgDeployW = deployWAccum * invSub;
      const avgHarvestW = harvestWAccum * invSub;
      const spdNow = Math.hypot(car.vx, car.vz);

      updateErsEnergy(drive, dtClamped, {
        deployW: avgDeployW,
        harvestW: avgHarvestW,
        overtakeArmed: env.overtakeArmed,
        energyMode: env.energyMode,
        throttle: thr,
        speed: spdNow,
        ersEff: car.perf.ersEff ?? 1.0,
      });

      // Mechanical/thermal wear under sustained full load on low-reliability cars (< 0.88).
      const relStep = clamp(car.perf.reliability ?? 1.0, 0.30, 1.0);
      if (relStep < 0.88 && thr > 0.5 && drive.rpm > 0.65 && !env.launchHold) {
        const deficit = (0.88 - relStep) / 0.58;
        const load = clamp((thr - 0.5) * 2, 0, 1) * clamp((drive.rpm - 0.65) / 0.35, 0, 1);
        car.mechHealth = clamp(car.mechHealth - deficit * load * 0.0018 * dtClamped, 0.72, 1.0);
      }

      updateBrakeTemps(brakes, wheels, dtClamped, spdNow, car.waterDepth);

      // Fuel burn proportional to distance & ICE throttle (matches ~1.25 kg/lap)
      const lapLen = path.length || 5500;
      const distTick = spdNow * dtClamped;
      car.fuelKg = Math.max(0.5, car.fuelKg - S.fuelPerLapKg * (distTick / lapLen) * (0.4 + 0.6 * thr));

      const ambientTemp = rain > 0.2 ? 18 : 24;
      const trackTemp = rain > 0.2 ? 21 : 36;
      let wearSum = 0, tempSum = 0, lockMax = 0, spinMax = 0;
      let slipMax = 0, aquaMax = 0, flatMax = 0, glowMax = 0, muSum = 0;

      for (let i = 0; i < 4; i++) {
        const wh = wheels[i];
        updateTyreThermalAndWear(wh, dtClamped, {
          comp: cmp,
          speed: spdNow,
          ambientTemp,
          trackTemp,
          lapLen,
          wearMul,
          punctures: car.puncturesEnabled,
        });
        car.tyres.wear[i] = wh.wear;
        car.tyres.temp[i] = wh.tempSurface;
        wearSum += wh.wear;
        tempSum += wh.tempSurface;
        lockMax = Math.max(lockMax, wh.lockIntensity);
        spinMax = Math.max(spinMax, wh.spinIntensity);
        slipMax = Math.max(
          slipMax,
          Math.abs(wh.slipRatio) / (i < 2 ? S.tyre.kappaPeakF : S.tyre.kappaPeakR),
          Math.abs(wh.slipAngle) / (i < 2 ? S.tyre.alphaPeakF : S.tyre.alphaPeakR),
        );
        aquaMax = Math.max(aquaMax, wh.aquaplane);
        flatMax = Math.max(flatMax, wh.flatSpot);
        glowMax = Math.max(glowMax, wh.brakeGlow);
        muSum += wh.effectiveMu / Math.max(0.5, S.tyre.baseMu * muScale);
      }

      // --- 7. Publish aggregate legacy + extended state fields
      car.speed = spdNow;
      car.ax = axAccum * invSub;
      car.ay = ayAccum * invSub;
      car.az = azAccum * invSub;
      car.gx = car.ax / G;
      car.gy = car.ay / G;
      car.gz = 1 + car.az / G;

      car.gear = drive.gear;
      car.rpm = drive.rpm;
      car.rpmRaw = drive.rpmRaw;
      car.ers = drive.ers;
      car.deploy = drive.deploy;
      car.overtakeActive = drive.overtakeActive;
      car.iceKw = avgIceW * 0.001;
      car.deployKw = drive.deployKw;
      car.harvestKw = drive.harvestKw;
      car.clutch = drive.clutch;
      car.antiStall = drive.antiStall;
      car.turboBoost = drive.turboBoost;
      car.reverse = drive.reverse;
      car.limiter = drive.limiter;
      car.shiftT = drive.shiftT;
      car.shifted = drive.shifted;

      car.downforceF = aeroOut.dfFront;
      car.downforceR = aeroOut.dfRear;
      car.downforce = aeroOut.dfTotal;
      car.dragForce = aeroOut.drag;
      car.aeroBalanceF = aeroOut.frontShare;
      car.floorStall = aeroOut.stall;

      car.brakeBias = brakes.bias;
      car.bbwHarvestFrac = brakes.bbwHarvestFrac;
      car.absActive = brakes.absActive;
      car.tcActive = tcState.active;
      car.brakeGlowMax = glowMax;

      car.tyreWear = clamp(wearSum * 0.25, 0, 1);
      car.tyreTemp = tempSum * 0.25;
      car.tyreAge += dtClamped;
      car.flatSpotMax = flatMax;
      car.lockup = lockMax;
      car.wheelspin = spinMax;
      car.lock = lockMax;
      car.spin = spinMax;
      car.slip = clamp((slipMax - 0.85) / 1.15, 0, 1) * clamp(spdNow / 12, 0, 1);
      car.slipAngle = spdNow > 2 ? Math.atan2(car.w, Math.max(Math.abs(car.u), 1)) : 0;
      car.aquaplane = aquaMax;
      car.grip = clamp(muSum * 0.25, 0.12, 1.35);

      return car;
    },
  };

  resetSuspension(susp, perf.mass + fuelKgInit);
  for (let i = 0; i < 4; i++) {
    resetWheelTyre(wheels[i], initComp);
    wheels[i].load = susp.fz[i];
  }
  if (opts.rapierWorld) {
    car.attachRapier(opts.rapierWorld, opts.carId || 'player');
  }

  return car;
}

export { createDriveCar as createPlayerCar };
