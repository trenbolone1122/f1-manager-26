#!/usr/bin/env node
// Automated driver collision verifier & offline pose-table baker.
//
// Usage:
//   node tools/driver-collision.mjs                 # Audit the baked pose table (entries + blends) at 1° step
//   node tools/driver-collision.mjs --bake          # Solve all table entries against solid GLBs & write into driver.js, then verify
//   node tools/driver-collision.mjs --step 2        # Sweep steering at 2° step
//   node tools/driver-collision.mjs --car-only      # Audit against car_body.glb + steering_wheel.glb only
//   node tools/driver-collision.mjs --tol-mm 2.0    # Pass budget in mm (default 2.0 mm, target 0.0 mm)
//   node tools/driver-collision.mjs --json          # Emit machine-readable JSON summary
//
// Exit code 0 if every body part and finger capsule is <= tol-mm, 1 otherwise.

globalThis.self = globalThis;
if (typeof globalThis.createImageBitmap === 'undefined') {
  globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });
}

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from '../js/vendor/meshopt/meshopt_decoder.module.js';
import {
  buildSolidCollider,
  createHitResult,
  createRuntimeBodyRig,
  DRIVER_CAPSULE_SPECS,
  GRIP_KNUCKLE_OFFSET,
  queryCapsuleBVH,
  TRI_FLAG_GRIP_L,
  TRI_FLAG_GRIP_R,
  BAKED_POSE_TABLE_B64,
} from '../js/drive/cockpit/driver.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const MODELS = path.join(ROOT, 'assets/models/parts');
const DRIVER_JS = path.join(ROOT, 'js/drive/cockpit/driver.js');

// Parse CLI flags
const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const flagVal = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && i + 1 < args.length ? Number(args[i + 1]) : def;
};

const DO_BAKE = flag('bake');
const STEP_DEG = flagVal('step', 1); // 1° tests EVERY 2° table entry AND every 1° blend midpoint between entries!
const MAX_DEG = flagVal('max-deg', 140);
const TOL_MM = flagVal('tol-mm', 2.0);
const CAR_ONLY = flag('car-only');
const AS_JSON = flag('json');
const DEG = Math.PI / 180;

// Exact canonical anchors from js/drive/vehicle.js & js/drive/cockpit/index.js
const STEER_POS = new THREE.Vector3(0, 0.602, 0.632);
const WHEEL_TILT = 0.22;
const GRIP_L = new THREE.Vector3(0.1412, -0.0080, -0.0015);
const GRIP_R = new THREE.Vector3(-0.1412, -0.0080, -0.0015);
const COCKPIT_BOUNDS = { minX: -0.36, maxX: 0.36, minY: 0.05, maxY: 1.02, minZ: -0.22, maxZ: 1.24 };

async function loadGLB(filePath) {
  await MeshoptDecoder.ready;
  return new Promise((resolve, reject) => {
    const buf = fs.readFileSync(filePath);
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    loader.register((parser) => ({
      name: 'KHR_texture_basisu',
      loadTexture: () => Promise.resolve(new THREE.Texture()),
    }));
    loader.parse(ab, '', resolve, reject);
  });
}

function encodePoseTableBase64(tbl) {
  const armCount = tbl.arm.length;
  const legCount = tbl.legL.length;
  const totalShorts = armCount + legCount * 2;
  const buf = Buffer.allocUnsafe(totalShorts * 2);
  let off = 0;
  const writeArr = (arr) => {
    for (let i = 0; i < arr.length; i++) {
      const clamped = Math.max(-1, Math.min(1, arr[i]));
      const q = Math.max(-32767, Math.min(32767, Math.round(clamped * 32767)));
      buf.writeInt16LE(q, off);
      off += 2;
    }
  };
  writeArr(tbl.arm);
  writeArr(tbl.legL);
  writeArr(tbl.legR);
  return buf.toString('base64');
}

function writeBakedTableToDriverJs(tbl, b64) {
  const src = fs.readFileSync(DRIVER_JS, 'utf8');
  const startMarker = '/* BEGIN BAKED_POSE_TABLE */';
  const endMarker = '/* END BAKED_POSE_TABLE */';
  const i0 = src.indexOf(startMarker);
  const i1 = src.indexOf(endMarker);
  if (i0 < 0 || i1 < 0 || i1 <= i0) {
    throw new Error('Could not find BEGIN/END BAKED_POSE_TABLE markers in js/drive/cockpit/driver.js');
  }
  // Wrap base64 neatly at 120 chars/line for clean diffs
  const chunks = [];
  for (let p = 0; p < b64.length; p += 120) chunks.push(`  '${b64.slice(p, p + 120)}'`);
  const block = [
    startMarker,
    `export const BAKED_POSE_TABLE_META = { armBins: ${tbl.armBins}, armMaxRad: ${tbl.armMaxRad}, legBins: ${tbl.legBins} };`,
    'export const BAKED_POSE_TABLE_B64 =',
    chunks.join(' +\n') + ';',
    endMarker,
  ].join('\n');
  const next = src.slice(0, i0) + block + src.slice(i1 + endMarker.length);
  fs.writeFileSync(DRIVER_JS, next, 'utf8');
}

async function main() {
  const tStart = performance.now();

  // Load real project meshes (strictly read-only)
  const bodyG = await loadGLB(path.join(MODELS, 'driver_body.glb'));
  const carG = await loadGLB(path.join(MODELS, 'car_body.glb'));
  const wheelG = await loadGLB(path.join(MODELS, 'steering_wheel.glb'));
  let tubG = null;
  let ctlG = null;
  if (!CAR_ONLY) {
    if (fs.existsSync(path.join(MODELS, 'cockpit.glb'))) tubG = await loadGLB(path.join(MODELS, 'cockpit.glb'));
    if (fs.existsSync(path.join(MODELS, 'cockpit_controls.glb'))) ctlG = await loadGLB(path.join(MODELS, 'cockpit_controls.glb'));
  }

  // Assemble car-local static group (car chassis + tub + controls, excluding moving pedals)
  const staticRoot = new THREE.Group();
  staticRoot.name = 'car-static-root';
  staticRoot.add(carG.scene);
  if (tubG) staticRoot.add(tubG.scene);
  if (ctlG) staticRoot.add(ctlG.scene);

  // Resolve real pedal anchors & separate moving pedal nodes
  const pedalBrake = new THREE.Vector3(0.042, 0.315, 1.068);
  const pedalThrottle = new THREE.Vector3(-0.044, 0.315, 1.072);
  let brakeNode = null;
  let throtNode = null;
  if (ctlG) {
    ctlG.scene.updateMatrixWorld(true);
    brakeNode = ctlG.scene.getObjectByName('Pedal_Brake');
    throtNode = ctlG.scene.getObjectByName('Pedal_Throttle');
    const p = new THREE.Vector3();
    if (brakeNode) { brakeNode.getWorldPosition(p); if (p.lengthSq() > 0.01) pedalBrake.copy(p); }
    if (throtNode) { throtNode.getWorldPosition(p); if (p.lengthSq() > 0.01) pedalThrottle.copy(p); }
  }

  // Build exact car-local staticBVH, wheel-local wheelBVH, and moving pedal BVHs
  const staticBVH = buildSolidCollider(staticRoot, {
    excludeRoots: [brakeNode, throtNode].filter(Boolean),
    bounds: COCKPIT_BOUNDS,
    isWheelSpace: false,
    detectShellFront: false,
  });
  const wheelBVH = buildSolidCollider(wheelG.scene, { isWheelSpace: true });
  const pedalBrakeBVH = brakeNode ? buildSolidCollider(brakeNode, { isWheelSpace: true }) : null;
  const pedalThrottleBVH = throtNode ? buildSolidCollider(throtNode, { isWheelSpace: true }) : null;

  // Assemble steering wheel group + driver body rig
  const steer = new THREE.Group();
  steer.position.copy(STEER_POS);
  steer.rotation.order = 'XZY';
  steer.rotation.x = WHEEL_TILT;
  steer.add(wheelG.scene);

  const driverGroup = new THREE.Group();
  driverGroup.add(bodyG.scene);
  const rig = createRuntimeBodyRig(bodyG.scene, driverGroup, {
    staticBVH,
    wheelBVH,
    pedalBrakeBVH,
    pedalBrakePos: pedalBrake,
    pedalThrottleBVH,
    pedalThrottlePos: pedalThrottle,
    ignoreShellFront: false,
  });

  // If --bake requested, solve all entries against exact BVHs & write compact Int16 table into driver.js
  let bakeMs = 0;
  let bakedBytes = 0;
  if (DO_BAKE || !BAKED_POSE_TABLE_B64) {
    const tb0 = performance.now();
    rig.prewarmLUT(steer, GRIP_L, GRIP_R, pedalBrake, pedalThrottle);
    bakeMs = performance.now() - tb0;
    const tbl = rig.exportPoseTableArrays();
    const b64 = encodePoseTableBase64(tbl);
    bakedBytes = Buffer.from(b64, 'base64').byteLength;
    writeBakedTableToDriverJs(tbl, b64);
  } else {
    bakedBytes = Buffer.from(BAKED_POSE_TABLE_B64, 'base64').byteLength;
  }

  // Load the EXACT runtime baked table into a fresh collider-free rig on a pristine skeleton (zero solver fallback!)
  const freshMod = DO_BAKE || !BAKED_POSE_TABLE_B64
    ? await import(`../js/drive/cockpit/driver.js?baked=${Date.now()}`)
    : null;
  const makeRig = freshMod ? freshMod.createRuntimeBodyRig : createRuntimeBodyRig;
  const bodyAuditG = await loadGLB(path.join(MODELS, 'driver_body.glb'));
  const auditGroup = new THREE.Group();
  auditGroup.add(bodyAuditG.scene);
  const auditRig = makeRig(bodyAuditG.scene, auditGroup, null);
  if (!auditRig.loadBakedPoseTable()) {
    throw new Error('Failed to load BAKED_POSE_TABLE_B64 from js/drive/cockpit/driver.js');
  }

  // Helper: evaluate a car-local capsule against ALL solid BVHs (static + rotating wheel + animated moving pedals)
  const hitS = createHitResult();
  const hitW = createHitResult();
  const hitP = createHitResult();
  const qSteer = new THREE.Quaternion();
  const qSteerInv = new THREE.Quaternion();
  const eSteer = new THREE.Euler(WHEEL_TILT, 0, 0, 'XZY');
  const wA = new THREE.Vector3();
  const wB = new THREE.Vector3();

  function evalCapsuleFull(ax, ay, az, bx, by, bz, r, ignoreWheelFlags, brake, throttle) {
    let pen = 0;
    let mesh = '-';
    const pS = queryCapsuleBVH(staticBVH, ax, ay, az, bx, by, bz, r, hitS, 0);
    if (pS > pen) { pen = pS; mesh = hitS.meshName; }

    // Wheel BVH
    const mx = (ax + bx) * 0.5 - STEER_POS.x;
    const my = (ay + by) * 0.5 - STEER_POS.y;
    const mz = (az + bz) * 0.5 - STEER_POS.z;
    const hx = (bx - ax) * 0.5, hy = (by - ay) * 0.5, hz = (bz - az) * 0.5;
    const reach = 0.215 + r + Math.sqrt(hx * hx + hy * hy + hz * hz);
    if (mx * mx + my * my + mz * mz <= reach * reach) {
      wA.set(ax - STEER_POS.x, ay - STEER_POS.y, az - STEER_POS.z).applyQuaternion(qSteerInv);
      wB.set(bx - STEER_POS.x, by - STEER_POS.y, bz - STEER_POS.z).applyQuaternion(qSteerInv);
      const pW = queryCapsuleBVH(wheelBVH, wA.x, wA.y, wA.z, wB.x, wB.y, wB.z, r, hitW, ignoreWheelFlags);
      if (pW > pen) { pen = pW; mesh = hitW.meshName; }
    }

    // Moving pedal BVHs (exact controls.js rotation.x = brake*0.14 / throttle*0.24)
    if (az + r > 0.90 || bz + r > 0.90) {
      for (const [pbvh, pPos, rotX] of [
        [pedalBrakeBVH, pedalBrake, brake * 0.14],
        [pedalThrottleBVH, pedalThrottle, throttle * 0.24],
      ]) {
        if (!pbvh) continue;
        const c = Math.cos(rotX), s = Math.sin(rotX);
        const dax = ax - pPos.x, day = ay - pPos.y, daz = az - pPos.z;
        const dbx = bx - pPos.x, dby = by - pPos.y, dbz = bz - pPos.z;
        const lay = c * day + s * daz, laz = -s * day + c * daz;
        const lby = c * dby + s * dbz, lbz = -s * dby + c * dbz;
        const pP = queryCapsuleBVH(pbvh, dax, lay, laz, dbx, lby, lbz, r, hitP, 0);
        if (pP > pen) { pen = pP; mesh = hitP.meshName; }
      }
    }
    return { pen, mesh };
  }

  // Track worst penetration per body part across EVERY table entry AND blend!
  const worst = {};
  for (const s of DRIVER_CAPSULE_SPECS) {
    worst[s.name] = { penMm: 0, deg: 0, brake: 0, throttle: 0, flick: 0, mesh: '-' };
  }
  const worstFingers = { penMm: 0, deg: 0, flick: 0, bone: '-', mesh: '-' };

  const capsules = [];
  const pKnL = new THREE.Vector3(), pKnR = new THREE.Vector3();
  const targetKnL = new THREE.Vector3(), targetKnR = new THREE.Vector3();
  const pElbL = new THREE.Vector3(), pElbR = new THREE.Vector3();
  const pKnLegL = new THREE.Vector3(), pKnLegR = new THREE.Vector3();
  const pFA = new THREE.Vector3(), pFB = new THREE.Vector3();
  const qTmp = new THREE.Quaternion();

  let maxGripErrMm = 0;
  let maxElbowY = -9;
  let maxKneeTopY = -9;
  let handOuterAtZero = 0;
  let poseCount = 0;

  const angles = [];
  for (let d = -MAX_DEG; d <= MAX_DEG + 1e-6; d += STEP_DEG) angles.push(Math.round(d * 100) / 100);

  // Test BOTH exact pedal entries (0, 1) AND mid-bin blend (0.5, 0.375)
  const pedalCombosFull = [
    [0, 0], [0.5, 0], [1, 0], [0, 0.5], [0, 1], [1, 1],
  ];

  const fingerGroups = ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'];

  for (let ai = 0; ai < angles.length; ai++) {
    const deg = angles[ai];
    const rad = deg * DEG;
    eSteer.set(WHEEL_TILT, 0, -rad, 'XZY');
    qSteer.setFromEuler(eSteer);
    qSteerInv.copy(qSteer).invert();
    steer.rotation.copy(eSteer);

    const isKeyAngle = (Math.abs(deg) % 15 === 0) || Math.abs(deg) === MAX_DEG;
    const combos = isKeyAngle ? pedalCombosFull : [[0, 0]];
    const flicks = isKeyAngle ? [0, 0.5, 1] : [0];

    for (const [brake, throttle] of combos) {
      auditRig.sampleLegLUT('Left', pedalBrake, brake);
      auditRig.sampleLegLUT('Right', pedalThrottle, throttle);

      for (const flick of flicks) {
        auditRig.sampleArmLUT(steer, GRIP_L, GRIP_R, rad, flick, flick, true);
        poseCount++;

        auditRig.sampleCapsules(capsules);

        // Grip lock error
        auditRig.getLocalTransformIn(auditRig.bones.LeftHandMiddle1, pKnL, qTmp);
        auditRig.getLocalTransformIn(auditRig.bones.RightHandMiddle1, pKnR, qTmp);
        targetKnL.set(
          GRIP_L.x + GRIP_KNUCKLE_OFFSET.Left.x,
          GRIP_L.y + GRIP_KNUCKLE_OFFSET.Left.y,
          GRIP_L.z + GRIP_KNUCKLE_OFFSET.Left.z
        ).applyQuaternion(qSteer).add(STEER_POS);
        targetKnR.set(
          GRIP_R.x + GRIP_KNUCKLE_OFFSET.Right.x,
          GRIP_R.y + GRIP_KNUCKLE_OFFSET.Right.y,
          GRIP_R.z + GRIP_KNUCKLE_OFFSET.Right.z
        ).applyQuaternion(qSteer).add(STEER_POS);
        const gErr = Math.max(pKnL.distanceTo(targetKnL), pKnR.distanceTo(targetKnR)) * 1000;
        if (gErr > maxGripErrMm) maxGripErrMm = gErr;

        // Check all 16 limb capsules
        for (let ci = 0; ci < capsules.length; ci++) {
          const c = capsules[ci];
          const res = evalCapsuleFull(c.ax, c.ay, c.az, c.bx, c.by, c.bz, c.radius, c.ignoreFlags, brake, throttle);
          const penMm = res.pen * 1000;
          const rec = worst[c.name];
          if (penMm > rec.penMm) {
            rec.penMm = penMm;
            rec.deg = deg;
            rec.brake = brake;
            rec.throttle = throttle;
            rec.flick = flick;
            rec.mesh = res.mesh;
          }
        }

        // Check all 30 finger capsules (including all 10 distal fingertip segments) at key angles & all flick states (0, 0.5, 1)
        if (isKeyAngle && brake === 0 && throttle === 0) {
          for (const side of ['Left', 'Right']) {
            const ignoreW = side === 'Left' ? TRI_FLAG_GRIP_L : TRI_FLAG_GRIP_R;
            for (const f of fingerGroups) {
              const tipBone = f === 'Middle' ? `${side}Hand_End` : `mixamorig${side}Hand${f}4`;
              for (const [b0, b1, r] of [
                [`${side}Hand${f}1`, `${side}Hand${f}2`, 0.009],
                [`${side}Hand${f}2`, `${side}Hand${f}3`, 0.008],
                [`${side}Hand${f}3`, tipBone, 0.007],
              ]) {
                if (!auditRig.bones[b0] || !auditRig.bones[b1]) {
                  throw new Error(`Missing finger bone in driver skeleton: ${b0} or ${b1}`);
                }
                auditRig.getLocalTransformIn(auditRig.bones[b0], pFA, qTmp);
                auditRig.getLocalTransformIn(auditRig.bones[b1], pFB, qTmp);
                wA.set(pFA.x - STEER_POS.x, pFA.y - STEER_POS.y, pFA.z - STEER_POS.z).applyQuaternion(qSteerInv);
                wB.set(pFB.x - STEER_POS.x, pFB.y - STEER_POS.y, pFB.z - STEER_POS.z).applyQuaternion(qSteerInv);
                const penF = queryCapsuleBVH(wheelBVH, wA.x, wA.y, wA.z, wB.x, wB.y, wB.z, r, hitW, ignoreW) * 1000;
                if (penF > worstFingers.penMm) {
                  worstFingers.penMm = penF;
                  worstFingers.deg = deg;
                  worstFingers.flick = flick;
                  worstFingers.bone = `${b0}->${b1}`;
                  worstFingers.mesh = hitW.meshName;
                }
              }
            }
          }
        }

        // Kinematic bounds
        auditRig.getLocalTransformIn(auditRig.bones.LeftForeArm, pElbL, qTmp);
        auditRig.getLocalTransformIn(auditRig.bones.RightForeArm, pElbR, qTmp);
        maxElbowY = Math.max(maxElbowY, pElbL.y, pElbR.y);
        auditRig.getLocalTransformIn(auditRig.bones.LeftLeg, pKnLegL, qTmp);
        auditRig.getLocalTransformIn(auditRig.bones.RightLeg, pKnLegR, qTmp);
        maxKneeTopY = Math.max(maxKneeTopY, pKnLegL.y + 0.054, pKnLegR.y + 0.054);
        if (Math.abs(deg) < 0.01 && brake === 0 && throttle === 0 && flick === 0) {
          handOuterAtZero = Math.max(Math.abs(pKnL.x), Math.abs(pKnR.x)) + 0.025;
        }
      }
    }
  }

  // Microbenchmark the exact O(1) baked-table runtime update (cockpit & chase, 5,000 frames)
  const benchSamples = new Float64Array(2000);
  for (let i = 0; i < 2000; i++) {
    const a = Math.sin(i * 0.07) * 2.4;
    const brk = 0.5 + 0.5 * Math.sin(i * 0.11);
    const thr = 0.5 + 0.5 * Math.cos(i * 0.13);
    const fl = (i % 120 === 0) ? 0.8 : 0;
    const t0 = performance.now();
    auditRig.sampleArmLUT(steer, GRIP_L, GRIP_R, a, fl, 0, fl > 0);
    auditRig.sampleLegLUT('Left', pedalBrake, brk);
    auditRig.sampleLegLUT('Right', pedalThrottle, thr);
    benchSamples[i] = performance.now() - t0;
  }
  const sorted = Array.from(benchSamples).sort((a, b) => a - b);
  const benchAvgMs = sorted.reduce((s, x) => s + x, 0) / sorted.length;
  const benchP95Ms = sorted[Math.floor(sorted.length * 0.95)];
  const benchMaxMs = sorted[sorted.length - 1];

  const totalMs = performance.now() - tStart;
  const overallWorstMm = Math.max(
    ...Object.values(worst).map((w) => w.penMm),
    worstFingers.penMm
  );
  const passed = overallWorstMm <= TOL_MM;

  if (AS_JSON) {
    console.log(JSON.stringify({
      passed,
      tolMm: TOL_MM,
      overallWorstMm: Number(overallWorstMm.toFixed(2)),
      bakedBytes,
      bakeMs: Number(bakeMs.toFixed(1)),
      stepDeg: STEP_DEG,
      anglesTested: angles.length,
      posesTested: poseCount,
      runtimeBenchMs: {
        avg: Number(benchAvgMs.toFixed(4)),
        p95: Number(benchP95Ms.toFixed(4)),
        max: Number(benchMaxMs.toFixed(4)),
      },
      kinematics: {
        maxGripErrMm: Number(maxGripErrMm.toFixed(2)),
        maxElbowY: Number(maxElbowY.toFixed(3)),
        maxKneeTopY: Number(maxKneeTopY.toFixed(3)),
        handOuterXAtZero: Number(handOuterAtZero.toFixed(3)),
      },
      fingers30: {
        worstMm: Number(worstFingers.penMm.toFixed(2)),
        deg: worstFingers.deg,
        flick: worstFingers.flick,
        bone: worstFingers.bone,
        mesh: worstFingers.mesh,
      },
      parts: worst,
    }, null, 2));
  } else {
    const modeLabel = CAR_ONLY ? ' (--car-only)' : '';
    console.log(
      `Baked pose-table collision sweep${modeLabel}: ${angles.length} angles (-${MAX_DEG}°..+${MAX_DEG}° step ${STEP_DEG}°, entries+blends), ` +
      `${poseCount} poses in ${totalMs.toFixed(0)} ms` +
      (bakeMs > 0 ? ` (offline bake ${bakeMs.toFixed(0)} ms, table ${bakedBytes} B)` : ` (table ${bakedBytes} B)`)
    );
    console.log(
      `BVHs: static=${staticBVH.triCount} tris (${staticBVH.meshNames.length} meshes), ` +
      `wheel=${wheelBVH.triCount} tris (${wheelBVH.meshNames.length} meshes), ` +
      `pedals=${(pedalBrakeBVH?.triCount || 0) + (pedalThrottleBVH?.triCount || 0)} tris`
    );
    console.log(
      `Runtime LUT blend (2000 frames, arms+legs+flick): avg=${benchAvgMs.toFixed(4)} ms | p95=${benchP95Ms.toFixed(4)} ms | max=${benchMaxMs.toFixed(4)} ms`
    );
    console.log(
      `Kinematics: maxGripErr=${maxGripErrMm.toFixed(2)} mm | maxElbowY=${maxElbowY.toFixed(3)} m | ` +
      `maxKneeTopY=${maxKneeTopY.toFixed(3)} m | handOuter|x|@0°=${handOuterAtZero.toFixed(3)} m`
    );
    console.log('');
    console.log('Body Part       | Worst (mm) | Status | Angle  | Pedals     | Flick | Offending Mesh');
    console.log('----------------|------------|--------|--------|------------|-------|-----------------------------');
    for (const s of DRIVER_CAPSULE_SPECS) {
      const w = worst[s.name];
      const st = w.penMm <= TOL_MM ? 'PASS' : 'FAIL';
      const ang = `${w.deg >= 0 ? '+' : ''}${w.deg.toFixed(0)}°`.padStart(6);
      const ped = `B${w.brake}/T${w.throttle}`.padEnd(10);
      console.log(
        `${s.name.padEnd(15)} | ${w.penMm.toFixed(2).padStart(10)} | ${st.padEnd(6)} | ${ang} | ${ped} | ${String(w.flick).padEnd(5)} | ${w.mesh}`
      );
    }
    const fSt = worstFingers.penMm <= TOL_MM ? 'PASS' : 'FAIL';
    const fAng = `${worstFingers.deg >= 0 ? '+' : ''}${worstFingers.deg.toFixed(0)}°`.padStart(6);
    console.log(
      `${'Fingers (x30)'.padEnd(15)} | ${worstFingers.penMm.toFixed(2).padStart(10)} | ${fSt.padEnd(6)} | ${fAng} | ${'B0/T0'.padEnd(10)} | ${String(worstFingers.flick).padEnd(5)} | ${worstFingers.mesh}` +
      (worstFingers.penMm > 0 ? ` (${worstFingers.bone})` : '')
    );
    console.log('');
    console.log(`Result: ${passed ? 'PASS' : 'FAIL'} (worst=${overallWorstMm.toFixed(2)} mm, budget<=${TOL_MM.toFixed(1)} mm)`);
  }

  process.exit(passed ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(2);
});
