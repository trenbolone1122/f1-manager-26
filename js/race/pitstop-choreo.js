// Pure snapshot-driven F1 pit-stop choreography & team-box state machine.
// Zero DOM and zero Three.js imports: runs under Node 20 for tests and is shared
// by watched manager sessions (js/race/pitcrew.js) and drive mode (js/drive/pit.js).

/**
 * Rapier solid descriptors for the static pit apron dressing drawn by pitcrew.js (the tyre sets
 * flanking every bay, plus the legacy light posts when the pit kit is absent). Same box-local
 * coordinates as the drawn meshes, so what is seen is what is solid when the lane is driven by hand.
 */
export function buildPitApronSolids(boxes, { sg = 1, low = false, hasPitKit = true, spacing: laneSpacing = 17 } = {}) {
  const out = [];
  if (!boxes || !boxes.length) return out;
  const gSide = sg >= 0 ? 1 : -1;
  const wx = (b, lat, fwd) => b.x + lat * b.ch + fwd * b.sh;
  const wz = (b, lat, fwd) => b.z - lat * b.sh + fwd * b.ch;
  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i];
    if (!b) continue;
    const spacing = b.spacing || laneSpacing;
    const front = b.front != null ? b.front : 3.25;
    const hHalf = b.h * 0.5;
    const quat = [0, Math.sin(hHalf), 0, Math.cos(hHalf)];
    for (const zz of [-(spacing / 2 - 1.5), spacing / 2 - 1.5]) {
      const nStacks = low ? 1 : 2;
      for (let k = 0; k < nStacks; k++) {
        const xx = gSide * (front - 0.55);
        const z2 = zz + (zz > 0 ? -1 : 1) * k * 0.82;
        out.push({
          shape: 'cylinder',
          pos: [wx(b, xx, z2), b.y + 0.82, wz(b, xx, z2)],
          quat,
          r: 0.40,
          h: 1.56,
          kind: 'pit_equip',
          id: `pit_trolley_b${i}_${zz > 0 ? 'f' : 'r'}_${k}`,
        });
      }
    }
    if (!hasPitKit && !low) {
      for (const zz of [1.7, -1.7]) {
        const xx = gSide * 1.95;
        out.push({
          shape: 'box',
          pos: [wx(b, xx, zz), b.y + 2.05, wz(b, xx, zz)],
          quat,
          half: [0.05, 1.15, 0.05],
          kind: 'gantry',
          id: `pit_legacy_post_b${i}_${zz > 0 ? 'f' : 'r'}`,
        });
      }
    }
  }
  return out;
}

export const CHOREO_DEFAULTS = Object.freeze({
  dissolveDur: 0.35,
  walkDur: 0.35,
  crewReadyDistM: 25,
  holdDur: 1.55,
  stackHoldDur: 0.38,
  readyTimeout: 7.5,
  callInDistM: 1150,
  jackLiftM: 0.068,
  driveJackLiftM: 0.050,
  wheelOutM: 0.56,
  normalStopDur: 2.5,
  slowStopThreshold: 3.65,
  wingRepairDamage: 0.15,
  wingRepairDurThreshold: 7.6,
});

export const LAMP_STATE = Object.freeze({
  OFF: 0,
  RED: 1,
  GREEN: 2,
  AMBER: 3,
  AMBER_FLASH: 4,
  UNSAFE_FLASH: 5,
});

export const COMPOUND_IDS = Object.freeze(['S', 'M', 'H', 'I', 'W']);

export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function smooth01(t) {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
}

/**
 * Create a reusable zero-allocation choreography result object.
 */
export function createStopChoreoOut() {
  return {
    u: 0,
    active: false,
    phase: 'idle',        // 'idle' | 'penalty' | 'jack_up' | 'off' | 'swap' | 'on' | 'jack_down' | 'hold_traffic' | 'release'
    jackLift: 0,
    jackPitch: 0,
    frontJackAngle: 0,    // 0 = upright ready, 1 = lever down (car lifted)
    rearJackAngle: 0,     // 0 = upright ready, 1 = lever down (car lifted)
    frontJackAside: 0,    // 0 = centered on nose, 1 = rolled clear for release
    rearJackIn: 0,        // 0 = parked back, 1 = engaged under rear crash structure
    wheelOut: [0, 0, 0, 0],
    wheelSpinOff: [0, 0, 0, 0],
    wheelInHands: [false, false, false, false],
    transfer: [0, 0, 0, 0],       // carried wheels pass each other fore/aft, clear of the hubs
    newWheelT: [0, 0, 0, 0],     // 0 = at Tyre-ON station, 1 = at outer hub handoff point
    newWheelShow: [0, 0, 0, 0],  // 1 while instanced new wheel is visible (before swapCommitW)
    newWheelAlpha: [0, 0, 0, 0], // far-end dissolve alpha (used in 'none' mode)
    oldWheelT: [0, 0, 0, 0],     // 0 = at outer hub handoff point, 1 = at Tyre-OFF station
    oldWheelShow: [0, 0, 0, 0],  // 1 while instanced old wheel is visible (after swapCommitW)
    oldWheelAlpha: [0, 0, 0, 0], // far-end dissolve alpha (used in 'none' mode)
    gunIn: [0, 0, 0, 0],         // 0 = clear, 1 = engaged on nut
    gunBuzz: [0, 0, 0, 0],       // 0..1 pneumatic trigger vibration intensity
    gunReady: [0, 0, 0, 0],      // 0 = red/working, 1 = green nut torqued
    offIn: [0, 0, 0, 0],         // kept for API compatibility
    offBack: [0, 0, 0, 0],
    offHasTyre: [0, 0, 0, 0],
    onIn: [0, 0, 0, 0],
    onBack: [0, 0, 0, 0],
    onHasTyre: [0, 0, 0, 0],
    steadyIn: 0,
    wingIn: 0,
    wingSwap: 0,                 // 0..1 spare front-wing carry/fit progress
    hasWingSwap: false,
    slowStop: false,
    stuckCorner: -1,
    heldForTraffic: false,
    servingPenalty: false,
    swapCommitted: false,
    displayCompound: 'M',
    swapStage: 'none',
    lamp: LAMP_STATE.OFF,
  };
}

/**
 * Evaluate deterministic pit-stop choreography at stationary time `t` within `dur`.
 * Writes into `out` (reusable object) and returns it. Zero allocations.
 *
 * Every rigid move (jacks, car lift, old wheels off, new wheels on, wheel guns, wing swap)
 * is smooth, continuous, >= 0.25 s, and plateau-free with exact zero-teleport handoffs.
 * Corner index order matches js/drive/vehicle.js: 0=FL, 1=FR, 2=RL, 3=RR.
 */
export function evaluateStopChoreography({
  t = 0,
  dur = CHOREO_DEFAULTS.normalStopDur,
  fromCompound = 'M',
  toCompound = 'H',
  damage = 0,
  penalty = 0,
  waiting = false,
  slowStop = false,
  stuckCorner = -1,
  heldForTraffic = false,
  unsafeRelease = false,
  isDriveMode = false,
  simTime = 0,
} = {}, out = createStopChoreoOut()) {
  const safeDur = dur > 0.25 ? dur : CHOREO_DEFAULTS.normalStopDur;
  const elapsed = Math.max(0, t);
  const rawU = elapsed / safeDur;
  const u = clamp(rawU, 0, 1);

  // Determine stop modifiers strictly from snapshot facts
  const penDur = (penalty > 0) ? Math.min(penalty, Math.max(0, safeDur - 1.9)) : 0;
  const hasWingSwap = !isDriveMode && penDur <= 0 && (
    damage > CHOREO_DEFAULTS.wingRepairDamage ||
    safeDur >= CHOREO_DEFAULTS.wingRepairDurThreshold
  );
  const isSlow = !isDriveMode && !hasWingSwap && penDur <= 0 && (
    slowStop || safeDur >= CHOREO_DEFAULTS.slowStopThreshold
  );
  const badCorner = isSlow ? (stuckCorner >= 0 && stuckCorner < 4 ? stuckCorner : 1) : -1;
  const held = !!heldForTraffic || (!isDriveMode && rawU > 1.06);

  out.u = u;
  out.active = true;
  out.hasWingSwap = hasWingSwap;
  out.slowStop = isSlow;
  out.stuckCorner = badCorner;
  out.heldForTraffic = held;

  const liftMax = isDriveMode ? CHOREO_DEFAULTS.driveJackLiftM : CHOREO_DEFAULTS.jackLiftM;
  const wheelMax = CHOREO_DEFAULTS.wheelOutM;

  // Penalty hold before anyone touches the car (FIA rules)
  const workDur = Math.max(1.2, safeDur - penDur);
  const workT = elapsed - penDur;
  const servingPenalty = waiting || (penDur > 0.05 && workT < 0);
  out.servingPenalty = servingPenalty;

  if (servingPenalty) {
    out.phase = 'penalty';
    out.jackLift = 0;
    out.jackPitch = 0;
    out.frontJackAngle = 0;
    out.rearJackAngle = 0;
    out.frontJackAside = 0;
    out.rearJackIn = 0;
    out.steadyIn = 0;
    out.wingIn = 0;
    out.wingSwap = 0;
    out.swapCommitted = false;
    out.displayCompound = fromCompound;
    out.swapStage = 'penalty';
    for (let i = 0; i < 4; i++) {
      out.wheelOut[i] = 0;
      out.wheelSpinOff[i] = 0;
      out.wheelInHands[i] = false;
      out.transfer[i] = 0;
      out.newWheelT[i] = 0;
      out.newWheelShow[i] = 1;
      out.newWheelAlpha[i] = 0;
      out.oldWheelT[i] = 0;
      out.oldWheelShow[i] = 0;
      out.oldWheelAlpha[i] = 0;
      out.gunIn[i] = 0;
      out.gunBuzz[i] = 0;
      out.gunReady[i] = 0;
      out.offIn[i] = 0;
      out.offBack[i] = 0;
      out.offHasTyre[i] = 0;
      out.onIn[i] = 0;
      out.onBack[i] = 0;
      out.onHasTyre[i] = 1;
    }
    out.lamp = LAMP_STATE.RED;
    return out;
  }

  // Normalized active mechanical work progress w in [0, 1]
  const w = clamp(workT / workDur, 0, 1);

  // Swap commit point: matches drive STOP_TIMING (1.05 / 2.40 = 0.4375)
  const swapCommitW = isDriveMode ? (1.05 / 2.40) : (isSlow ? 0.56 : 0.46);
  const swapCommitted = w >= swapCommitW;
  out.swapCommitted = swapCommitted;
  out.displayCompound = swapCommitted ? toCompound : fromCompound;

  // Front & rear jack actuation (scaled to workDur so 1.85..4.20 s drive stops stay smooth and plateau-free)
  const driveT = w * 2.40;
  const jackUp = isDriveMode
    ? smooth01(driveT / 0.30)
    : smooth01(w / 0.13);
  const jackDown = isDriveMode
    ? smooth01((driveT - 2.02) / 0.30)
    : smooth01((w - 0.82) / 0.13);
  const jackUpRear = isDriveMode
    ? smooth01((driveT - 0.04) / 0.30)
    : smooth01((w - 0.02) / 0.13);
  const jackDownRear = isDriveMode
    ? smooth01((driveT - 1.98) / 0.30)
    : smooth01((w - 0.80) / 0.13);

  const frontLift = held ? 0 : jackUp * (1 - jackDown);
  const rearLift = held ? 0 : jackUpRear * (1 - jackDownRear);

  out.jackLift = liftMax * (0.52 * frontLift + 0.48 * rearLift);
  out.jackPitch = (rearLift - frontLift) * 0.011;
  out.frontJackAngle = frontLift;
  out.rearJackAngle = rearLift;
  out.rearJackIn = held
    ? 0
    : (isDriveMode
      ? smooth01(driveT / 0.30) * (1 - smooth01((driveT - 2.02) / 0.28))
      : smooth01(w / 0.12) * (1 - smooth01((w - 0.84) / 0.12)));
  out.frontJackAside = held
    ? 1
    : (isDriveMode ? smooth01((driveT - 2.02) / 0.28) : smooth01((w - 0.84) / 0.12));

  // Sidepod stabilizers & front-wing mechanics
  out.steadyIn = held ? 0 : (smooth01(w / 0.12) * (1 - smooth01((w - 0.86) / 0.12)));
  out.wingIn = held ? 0 : (smooth01(w / 0.12) * (1 - smooth01((w - 0.86) / 0.12)));
  if (hasWingSwap) {
    // Asymmetric single-peak carry/fit stroke (zero plateau)
    if (w < 0.44) out.wingSwap = smooth01((w - 0.14) / 0.30);
    else out.wingSwap = 1 - smooth01((w - 0.44) / 0.44);
  } else {
    out.wingSwap = 0;
  }

  // Per-corner wheel gun + rigid old/new wheels + CAD wheelOut handoff.
  // outEnd === swapCommitW === inStart with unequal outDur !== inDur so:
  //   - every wheel move is >= 0.40 s (> 0.25 s)
  //   - zero plateau at wheelMax and zero symmetric peak collisions
  //   - instanced new/old wheels meet the CAD wheel at the exact outer hub handoff point (zero teleport)
  for (let i = 0; i < 4; i++) {
    const isFront = i < 2;
    const isStuck = i === badCorner;

    let outStart, inEnd, gunDoneW;
    if (isDriveMode) {
      outStart = (isFront ? 0.42 : 0.50) / 2.40;
      inEnd    = (isFront ? 1.62 : 1.70) / 2.40;
      gunDoneW = (isFront ? 1.98 : 2.04) / 2.40;
    } else if (isStuck) {
      outStart = 0.28;
      inEnd    = 0.82;
      gunDoneW = 0.90;
    } else if (isSlow) {
      outStart = isFront ? 0.16 : 0.20;
      inEnd    = isFront ? 0.66 : 0.70;
      gunDoneW = isFront ? 0.76 : 0.80;
    } else {
      outStart = isFront ? 0.20 : 0.24;
      inEnd    = isFront ? 0.69 : 0.73;
      gunDoneW = isFront ? 0.80 : 0.84;
    }
    const outEnd = swapCommitW;
    const inStart = swapCommitW;

    // CAD car wheel hub excursion (0 -> wheelMax -> 0):
    // Before swapCommitW, car's wheel is the OLD compound sliding OUT.
    // After swapCommitW, car's wheel is the NEW compound sliding IN.
    let wOut = 0;
    let spinOff = 0;
    if (w < swapCommitW) {
      const kOut = smooth01((w - outStart) / Math.max(0.05, outEnd - outStart));
      wOut = wheelMax * kOut;
      spinOff = kOut * 1.45;
    } else if (!held) {
      const kIn = smooth01((w - inStart) / Math.max(0.05, inEnd - inStart));
      wOut = wheelMax * (1 - kIn);
      spinOff = (1 - kIn) * -1.45;
    }
    out.wheelOut[i] = wOut;
    out.wheelSpinOff[i] = spinOff;

    // A single-axis wheel rig can do the slide, not the pass. After clearance
    // the carriers translate both wheels in parallel one tyre diameter apart.
    // At each boundary exactly one wheel coincides with the sliding car part.
    const detach = lerp(outStart, swapCommitW, 0.55);
    const attach = lerp(swapCommitW, inEnd, 0.45);
    out.wheelInHands[i] = !held && w >= detach && w < attach;
    out.transfer[i] = held ? 1 : smooth01((w - detach) / (attach - detach));

    // Instanced NEW wheel: smoothly moves from Tyre-ON station to outer hub handoff point
    // arriving at swapCommitW (duration >= 0.40 s; short far-end dissolve for 'none' mode)
    const newDurW = isFront ? 0.18 : 0.16;
    const newStartW = Math.max(0.06, swapCommitW - newDurW);
    const newT = swapCommitted ? 1 : smooth01((w - newStartW) / Math.max(0.05, swapCommitW - newStartW));
    out.newWheelT[i] = newT;
    out.newWheelShow[i] = swapCommitted ? 0 : 1;
    out.newWheelAlpha[i] = swapCommitted ? 0 : smooth01((w - newStartW) / 0.08);

    // Instanced OLD wheel: starts at exact outer hub handoff point at swapCommitW and moves
    // smoothly to Tyre-OFF station (duration >= 0.45 s; short far-end dissolve for 'none' mode)
    const oldDurW = isFront ? 0.18 : 0.20;
    const oldEndW = Math.min(0.96, swapCommitW + oldDurW);
    const oldT = !swapCommitted ? 0 : smooth01((w - swapCommitW) / Math.max(0.05, oldEndW - swapCommitW));
    out.oldWheelT[i] = oldT;
    out.oldWheelShow[i] = swapCommitted ? 1 : 0;
    out.oldWheelAlpha[i] = !swapCommitted ? 0 : (1 - smooth01((w - (oldEndW - 0.08)) / 0.08));

    // Wheel gun: asymmetric single-peak undo stroke (0.02..outStart) and torque stroke (inEnd..torqueEnd)
    // so the wheel gun glides continuously with zero plateau during every active stroke.
    const undoStart = 0.02;
    const undoPeak = undoStart + (outStart - undoStart) * 0.56;
    let gunUndo = 0;
    if (w > undoStart && w < outStart) {
      gunUndo = w <= undoPeak
        ? smooth01((w - undoStart) / Math.max(0.02, undoPeak - undoStart))
        : 1 - smooth01((w - undoPeak) / Math.max(0.02, outStart - undoPeak));
    }
    const torqueStart = inEnd;
    const torqueEnd = Math.min(0.95, gunDoneW + 0.06);
    const torquePeak = torqueStart + (torqueEnd - torqueStart) * 0.44;
    let gunTorque = 0;
    if (w > torqueStart && w < torqueEnd) {
      gunTorque = w <= torquePeak
        ? smooth01((w - torqueStart) / Math.max(0.02, torquePeak - torqueStart))
        : 1 - smooth01((w - torquePeak) / Math.max(0.02, torqueEnd - torquePeak));
    }
    let gunStuckJam = 0;
    if (isStuck && w > 0.14 && w < 0.28) {
      gunStuckJam = 0.55 + 0.45 * Math.sin(w * 95);
    }
    out.gunIn[i] = held ? 0 : clamp(Math.max(gunUndo, gunTorque, gunStuckJam), 0, 1);
    out.gunBuzz[i] = held ? 0 : (
      (w > 0.05 && w < outStart) || (w > inEnd && w < gunDoneW) || (isStuck && w > 0.14 && w < 0.28)
        ? 1 : 0
    );
    out.gunReady[i] = (w >= gunDoneW || held) ? 1 : 0;

    // Compatibility channels
    out.offIn[i] = smooth01((w - (outStart - 0.05)) / 0.12);
    out.offBack[i] = held ? 1 : oldT;
    out.offHasTyre[i] = out.oldWheelShow[i];
    out.onIn[i] = newT;
    out.onBack[i] = held ? 1 : smooth01((w - inEnd) / 0.14);
    out.onHasTyre[i] = out.newWheelShow[i];
  }

  // Stage label & overhead release gantry light state
  if (held) {
    out.phase = 'hold_traffic';
    out.swapStage = 'hold';
    out.lamp = LAMP_STATE.AMBER_FLASH;
  } else if (w >= 0.94) {
    out.phase = 'release';
    out.swapStage = 'release';
    out.lamp = unsafeRelease ? LAMP_STATE.UNSAFE_FLASH : LAMP_STATE.GREEN;
  } else if (w < 0.14) {
    out.phase = 'jack_up';
    out.swapStage = 'jack_up';
    out.lamp = LAMP_STATE.RED;
  } else if (!swapCommitted) {
    out.phase = 'off';
    out.swapStage = 'off';
    out.lamp = isSlow && w > 0.25 ? LAMP_STATE.AMBER : LAMP_STATE.RED;
  } else if (w < 0.84) {
    out.phase = 'on';
    out.swapStage = 'on';
    out.lamp = isSlow ? LAMP_STATE.AMBER : LAMP_STATE.RED;
  } else {
    out.phase = 'jack_down';
    out.swapStage = 'jack_down';
    out.lamp = LAMP_STATE.RED;
  }

  void simTime;
  return out;
}

/**
 * Determine whether a car on track has been called into the pits and is close enough
 * for its pit crew to dissolve into position around the box.
 */
export function isCarCalledInNearPit(car, path, callInDistM = CHOREO_DEFAULTS.callInDistM) {
  if (!car || car.out || car.hidden || car.inPit || car.timed) return false;
  if (!car.box) return false;
  if (car.box.when && car.box.when !== 'now') return false;
  if (!path || !path.pit || typeof path.delta !== 'function') return true;
  const distToEntry = path.delta(car.s, path.pit.entryS);
  const L = path.length || 5000;
  const fwdDist = distToEntry >= 0 ? distToEntry : distToEntry + L;
  return fwdDist <= callInDistM || fwdDist >= L - 40;
}

/**
 * Infer target tyre compound for a car approaching or in the pit box.
 */
export function resolveTargetCompound(car, snapshot) {
  if (car) {
    if (car.pit && car.pit.to && COMPOUND_IDS.includes(car.pit.to)) return car.pit.to;
    if (car.box && car.box.compound && COMPOUND_IDS.includes(car.box.compound)) return car.box.compound;
    if (car.pitTo && COMPOUND_IDS.includes(car.pitTo)) return car.pitTo;
  }
  const w = snapshot && snapshot.weather;
  if (w) {
    const wet = w.wetness != null ? w.wetness : (w.wet || 0);
    if (wet > 0.6 || (w.rain || 0) >= 0.65) return 'W';
    if (wet > 0.15 || (w.rain || 0) >= 0.14) return 'I';
  }
  const cur = (car && (car.compound || (car.tyre && car.tyre.compound))) || 'M';
  return cur === 'H' ? 'M' : 'H';
}

/**
 * Check snapshot events for a recent unsafe-release penalty on `driverId`.
 */
export function hasRecentUnsafeRelease(snapshot, driverId, windowSec = 4.5) {
  if (!snapshot || !Array.isArray(snapshot.events) || !driverId) return false;
  const now = snapshot.t || 0;
  const evs = snapshot.events;
  for (let i = evs.length - 1; i >= 0 && i >= evs.length - 16; i--) {
    const ev = evs[i];
    if (!ev) continue;
    if (now - (ev.t || 0) > windowSec) break;
    if (ev.driverId === driverId && typeof ev.text === 'string' && /unsafe release/i.test(ev.text)) {
      return true;
    }
  }
  return false;
}

/**
 * Create per-team pit-box runtime state.
 */
export function createTeamBoxState(index, teamId) {
  return {
    i: index,
    teamId,
    stage: 'idle',        // 'idle' | 'out' | 'ready' | 'work' | 'hold' | 'back'
    t: 0,
    own: 0,
    lastSimPitT: -1,
    car: null,
    carId: null,
    u: 0,
    old: 'M',
    to: 'H',
    pendingPenalty: 0,
    doubleStack: false,
    stackCar: null,
    stackTo: 'H',
    unsafeFlashT: 0,
    lastReleaseDriver: null,
    lamp: LAMP_STATE.OFF,
    walkK: 0,             // compatibility alias for crewAlpha (0 = idle, 1 = fully dissolved in)
    crewAlpha: 0,         // 0..1 per-instance dissolve alpha for active pit-box crew
    idleAlpha: 1,         // 0..1 per-instance dissolve alpha for idle doorway mechanics
    stackAlpha: 0,        // 0..1 per-instance dissolve alpha for double-stack standby pod
    nearestDistM: 1e9,    // distance in metres from approaching team car to this pit box
    lift: 0,
    pitch: 0,
    frontAside: 0,        // 0 = centreline beyond stop mark, 1 = stepped aside onto garage side
    choreo: createStopChoreoOut(),
  };
}

/**
 * Step one team's pit-box state machine purely from the current snapshot + car array.
 * Drives stop choreography from render time (`dts` / `dtReal`) with a smooth PLL locked to
 * `atBox.pit.t` so every rendered 60 fps frame advances cleanly with zero 10 Hz simulation
 * plateaus, while remaining 100% frozen on pause and stable up to 16x speed.
 */
export function stepTeamBoxState(S, {
  box,
  cars,
  snapshot,
  path,
  seenIn,
  dts,
  dtReal = 0,
  isDriveMode = false,
} = {}) {
  const team = S.teamId;
  let atBox = null;
  let queued = null;
  let coming = null;
  let calledIn = null;
  let cd = 1e9;
  let callDist = 1e9;
  let departingFront = false;

  for (let i = 0; i < cars.length; i++) {
    const c = cars[i];
    if (!c || c.teamId !== team || c.out || c.hidden || c.timed) continue;
    if (c.inPit) {
      const to = path && typeof path.delta === 'function' ? path.delta(c.s, box.s) : 0;
      const hasActiveDur = !!(c.pit && c.pit.dur > 0);
      if (c.pitPhase === 'stop' && (hasActiveDur || Math.abs(to) < 2.1)) {
        if (!atBox && (hasActiveDur || Math.abs(to) < 1.6)) {
          atBox = c;
        } else {
          queued = c;
        }
      } else if (c.pitPhase === 'out') {
        const past = path && typeof path.delta === 'function' ? path.delta(box.s, c.s) : 99;
        if (past > -1.0 && past < 9.5) departingFront = true;
      } else if (to > -1.5 && to < cd) {
        cd = to;
        coming = c;
      }
    } else if (isCarCalledInNearPit(c, path)) {
      const L = (path && path.length) || 5000;
      const d = path && path.pit ? ((path.delta(c.s, path.pit.entryS) % L) + L) % L : 0;
      if (d < callDist) {
        callDist = d;
        calledIn = c;
      }
    }
  }

  // Track closest approaching car distance to this pit box
  S.nearestDistM = atBox ? 0 : (queued ? 7.5 : (coming ? Math.max(0, cd) : (calledIn ? callDist + 80 : 1e9)));

  // Secondary teammate behind an active stop -> double stack
  const secondCar = queued || (atBox && coming && coming !== atBox ? coming : null) ||
    (atBox && calledIn && calledIn !== atBox ? calledIn : null);
  S.doubleStack = !!(atBox && secondCar) || !!(coming && queued && coming !== queued);
  S.stackCar = secondCar;
  S.stackTo = secondCar ? resolveTargetCompound(secondCar, snapshot) : S.to;

  const nextIncoming = queued || coming || calledIn;
  if (!atBox && nextIncoming) S.pendingPenalty = nextIncoming.penalty || 0;

  // Render-time clocks: 0 when paused; smooth real/sim step otherwise
  const dtStep = dts > 0 ? dts : 0;
  const dtDissolve = dtStep > 0 ? Math.max(dtReal > 0 ? dtReal : 0, dtStep) : 0;
  S.t += dtStep;
  if (S.unsafeFlashT > 0) S.unsafeFlashT = Math.max(0, S.unsafeFlashT - dtStep);

  const DISSOLVE_T = CHOREO_DEFAULTS.dissolveDur;
  const READY_DIST = CHOREO_DEFAULTS.crewReadyDistM;
  const HOLD_T = S.doubleStack || nextIncoming ? CHOREO_DEFAULTS.stackHoldDur : CHOREO_DEFAULTS.holdDur;

  // Hard readiness guarantee: figures are fully dissolved in before any car is within 25 m of box
  const mustBeFullyInPlace = !!(atBox || queued || (coming && cd <= READY_DIST + 2));

  if (atBox) {
    const atBoxId = atBox.id || atBox.driverId;
    const newCar = S.stage !== 'work' || S.carId !== atBoxId;
    const hasSimPit = !!(atBox.pit && atBox.pit.dur > 0);
    const simPitT = hasSimPit ? Math.max(0, atBox.pit.t || 0) : null;
    const workClock = !!(atBox.pit && atBox.pit.workClock);
    const handsOff = !!(atBox.pit && atBox.pit.waiting);
    S.car = atBox;
    if (newCar) {
      S.stage = 'work';
      S.t = 0;
      S.own = simPitT != null ? simPitT : 0;
      S.lastSimPitT = simPitT != null ? simPitT : -1;
      S.carId = atBoxId;
      S.old = (seenIn && seenIn.get(atBox.id)) || atBox.fromCompound || atBox.compound || 'M';
      S.to = resolveTargetCompound(atBox, snapshot);
    } else if (dtStep > 0) {
      if (isDriveMode && simPitT != null) {
        // Drive exposes a continuous physics clock. In particular, workElapsed
        // stays at zero for the entire penalty or double-stack wait.
        S.own = simPitT;
        S.lastSimPitT = simPitT;
      } else if (simPitT != null) {
        // Render-time PLL locked to simPitT (+0.05 s midpoint of 10 Hz model.js bucket in watched mode).
        // Eliminates 10 Hz plateaus at 60 fps while staying synced across 1x..16x and freezing on pause.
        const targetT = simPitT + 0.05;
        const err = targetT - S.own;
        if (Math.abs(err) > 0.35) {
          S.own = simPitT;
        } else {
          const rate = clamp(1 + err * 2.2, 0.78, 1.25);
          S.own = Math.max(0, S.own + dtStep * rate);
        }
        S.lastSimPitT = simPitT;
      } else {
        S.own += dtStep;
      }
    }
    if (atBox.pit && atBox.pit.to) S.to = atBox.pit.to;

    const dur = hasSimPit ? atBox.pit.dur : CHOREO_DEFAULTS.normalStopDur;
    const unsafe = hasRecentUnsafeRelease(snapshot, atBox.driverId || atBox.id);
    if (unsafe) S.unsafeFlashT = 3.2;

    const stuckSeed = (S.i + (atBox.stops || 0)) & 3;
    evaluateStopChoreography({
      t: S.own,
      dur,
      fromCompound: S.old,
      toCompound: S.to,
      damage: atBox.damage || 0,
      waiting: handsOff,
      penalty: workClock ? 0 : (atBox.penalty || S.pendingPenalty),
      slowStop: !!(atBox.pit && atBox.pit.slow),
      stuckCorner: stuckSeed,
      heldForTraffic: hasSimPit && !handsOff && (atBox.pit.t > dur + 0.08 || (atBox.pit.hold && atBox.pit.t >= dur)),
      unsafeRelease: unsafe,
      isDriveMode,
      simTime: snapshot ? (snapshot.t || 0) : 0,
    }, S.choreo);

    S.u = S.choreo.u;
    S.lift = S.choreo.jackLift;
    S.pitch = S.choreo.jackPitch;
    S.crewAlpha = 1;
    S.idleAlpha = 0;
    S.walkK = 1;
    S.frontAside = S.choreo.frontJackAside;
    S.lamp = S.choreo.lamp;
  } else {
    if (S.stage === 'work') {
      const prevId = S.car ? (S.car.driverId || S.car.id) : S.carId;
      S.lastReleaseDriver = prevId;
      S.pendingPenalty = nextIncoming ? (nextIncoming.penalty || 0) : 0;
      if (hasRecentUnsafeRelease(snapshot, prevId)) S.unsafeFlashT = 3.2;
      S.stage = 'hold';
      S.t = 0;
      S.frontAside = 1;
    } else if (S.stage === 'idle' && nextIncoming) {
      S.stage = mustBeFullyInPlace ? 'ready' : 'out';
      S.t = mustBeFullyInPlace ? 0 : dtDissolve;
      S.car = nextIncoming;
      S.carId = nextIncoming.id || nextIncoming.driverId;
      S.to = resolveTargetCompound(nextIncoming, snapshot);
      if (S.stage === 'out' && S.t >= DISSOLVE_T) { S.stage = 'ready'; S.t = 0; }
    } else if (S.stage === 'out') {
      if (mustBeFullyInPlace) {
        S.stage = 'ready';
        S.t = 0;
      } else if (!nextIncoming && S.t > 0.25) {
        S.stage = 'back';
        S.t = Math.max(0, DISSOLVE_T - S.t);
      } else if (S.t >= DISSOLVE_T) {
        S.stage = 'ready';
        S.t = 0;
      }
    } else if (S.stage === 'hold') {
      const prevId = S.lastReleaseDriver;
      if (prevId && hasRecentUnsafeRelease(snapshot, prevId)) S.unsafeFlashT = Math.max(S.unsafeFlashT, 2.5);
      if (S.t >= HOLD_T) {
        if (nextIncoming) {
          S.stage = 'ready';
          S.car = nextIncoming;
          S.carId = nextIncoming.id || nextIncoming.driverId;
          S.to = resolveTargetCompound(nextIncoming, snapshot);
        } else {
          S.stage = 'back';
        }
        S.t = 0;
      }
    } else if (S.stage === 'ready') {
      if (!nextIncoming && S.t > CHOREO_DEFAULTS.readyTimeout) {
        S.stage = 'back';
        S.t = 0;
      } else if (nextIncoming) {
        S.t = 0;
        if (nextIncoming !== S.car) {
          S.car = nextIncoming;
          S.carId = nextIncoming.id || nextIncoming.driverId;
        }
        S.to = resolveTargetCompound(nextIncoming, snapshot);
      }
    } else if (S.stage === 'back') {
      if (nextIncoming) {
        S.stage = mustBeFullyInPlace ? 'ready' : 'out';
        S.car = nextIncoming;
        S.carId = nextIncoming.id || nextIncoming.driverId;
        S.to = resolveTargetCompound(nextIncoming, snapshot);
        S.t = mustBeFullyInPlace ? 0 : Math.max(0, DISSOLVE_T - S.t);
      } else if (S.t >= DISSOLVE_T) {
        S.stage = 'idle';
        S.car = null;
        S.carId = null;
        S.t = 0;
      }
    }

    if (S.stage === 'out' && nextIncoming) {
      S.car = nextIncoming;
      S.carId = nextIncoming.id || nextIncoming.driverId;
      S.to = resolveTargetCompound(nextIncoming, snapshot);
    }

    S.u = 0;
    S.lift = 0;
    S.pitch = 0;
    S.choreo.active = false;
    S.choreo.jackLift = 0;
    S.choreo.jackPitch = 0;
    S.choreo.swapStage = 'none';
    for (let i = 0; i < 4; i++) {
      S.choreo.wheelOut[i] = 0;
      S.choreo.wheelSpinOff[i] = 0;
      S.choreo.wheelInHands[i] = false;
      S.choreo.transfer[i] = 0;
      S.choreo.newWheelT[i] = 0;
      S.choreo.newWheelShow[i] = 0;
      S.choreo.newWheelAlpha[i] = 0;
      S.choreo.oldWheelT[i] = 0;
      S.choreo.oldWheelShow[i] = 0;
      S.choreo.oldWheelAlpha[i] = 0;
    }

    if (mustBeFullyInPlace) {
      S.crewAlpha = 1;
    } else if (S.stage === 'out') {
      S.crewAlpha = smooth01(S.t / DISSOLVE_T);
    } else if (S.stage === 'back') {
      S.crewAlpha = 1 - smooth01(S.t / DISSOLVE_T);
    } else if (S.stage === 'idle') {
      S.crewAlpha = 0;
    } else {
      S.crewAlpha = 1;
    }
    S.idleAlpha = 1 - S.crewAlpha;
    S.walkK = S.crewAlpha;
    if (S.stage === 'idle') {
      S.frontAside = 0;
    } else {
      const asideTarget = (S.stage === 'hold' || S.stage === 'back' || departingFront) ? 1 : 0;
      if (dtStep > 0) {
        const maxStep = 3.2 * dtStep;
        if (S.frontAside < asideTarget) S.frontAside = Math.min(asideTarget, S.frontAside + maxStep);
        else if (S.frontAside > asideTarget) S.frontAside = Math.max(asideTarget, S.frontAside - maxStep);
      } else if (S.stage === 'hold') {
        S.frontAside = 1;
      }
    }

    if (S.stage === 'hold') {
      if (S.unsafeFlashT > 0) S.lamp = LAMP_STATE.UNSAFE_FLASH;
      else if (S.t < 1.25 && !S.doubleStack) S.lamp = LAMP_STATE.GREEN;
      else if (S.doubleStack || nextIncoming) S.lamp = LAMP_STATE.RED;
      else S.lamp = LAMP_STATE.OFF;
    } else if (S.stage === 'ready' || S.stage === 'out') {
      S.lamp = LAMP_STATE.RED;
    } else {
      S.lamp = LAMP_STATE.OFF;
    }
  }

  // Smooth 0.35 s dissolve for the double-stack standby carrier pod
  const stackTarget = (S.doubleStack && S.crewAlpha > 0.5) ? 1 : 0;
  if (dtDissolve > 0) {
    const stepA = dtDissolve / DISSOLVE_T;
    if (S.stackAlpha < stackTarget) S.stackAlpha = Math.min(stackTarget, S.stackAlpha + stepA);
    else if (S.stackAlpha > stackTarget) S.stackAlpha = Math.max(stackTarget, S.stackAlpha - stepA);
  } else if (mustBeFullyInPlace && stackTarget > 0.5) {
    S.stackAlpha = 1;
  }

  return S;
}

/**
 * Project a live Drive-mode `world` (js/drive/world.js + js/drive/pit.js) onto
 * normalized car entries + snapshot compatible with `stepTeamBoxState` so Drive
 * mode and Watched mode share the exact same `createPitCrew` implementation.
 * Zero DOM / zero Three.js; mutates `out` in place when supplied.
 */
export function buildDrivePitSnapshot(world, cars, out = null) {
  const res = out || { cars: [], snapshot: { t: 0, weather: { rain: 0, wetness: 0 }, events: [] } };
  const list = res.cars;
  const snap = res.snapshot;
  if (!world) { list.length = 0; return res; }
  snap.t = world.time || 0;
  const ww = world.weather;
  if (ww) {
    snap.weather.rain = ww.rain || 0;
    snap.weather.wetness = ww.wet != null ? ww.wet : (ww.wetness || 0);
  }
  const pit = world.pit || null;
  const src = Array.isArray(cars) ? cars : [];
  let n = 0;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (!c) continue;
    const w = c.w || c;
    const isPlayer = !!w.isPlayer;
    let dst = list[n];
    if (!dst) {
      dst = {
        id: '', driverId: '', teamId: '', s: 0, d: 0, v: 0,
        inPit: false, pitPhase: null, pit: null, box: null,
        compound: 'M', fromCompound: 'M', wear: 0, damage: 0, penalty: 0, stops: 0,
        out: false, hidden: false, timed: false,
      };
      list[n] = dst;
    }
    n++;
    dst.slot = i;
    dst.id = c.id || (w.driver && w.driver.id) || (isPlayer ? 'player' : 'ai_' + i);
    dst.driverId = dst.id;
    dst.teamId = c.teamId || (w.team && w.team.id) || '';
    dst.s = c.s != null ? c.s : (w.s || 0);
    dst.d = c.d != null ? c.d : (w.d || 0);
    dst.v = c.v != null ? c.v : (w.speed || 0);
    dst.out = !!w.retired;
    dst.hidden = !!c.hidden;
    dst.timed = false;
    if (isPlayer && pit) {
      const rawPh = pit.phase || 'idle';
      const ph = rawPh === 'track' ? 'idle' : rawPh;
      const targetComp = pit.selected || pit.toCompound || (w.tyres && w.tyres.compound) || 'M';
      dst.inPit = ph === 'in' || ph === 'stop' || ph === 'out';
      dst.pitPhase = dst.inPit ? ph : null;
      dst.compound = (w.tyres && w.tyres.compound) || targetComp;
      dst.fromCompound = pit.fromCompound || dst.compound;
      dst.wear = (w.tyres && w.tyres.wear) ? (Array.isArray(w.tyres.wear) ? w.tyres.wear[0] : w.tyres.wear) : 0;
      dst.penalty = pit.penaltyRemaining != null ? pit.penaltyRemaining : (pit.penalty || 0);
      dst.damage = (w.damageState && w.damageState.frontWing) || 0;
      dst.stops = pit.stopsCompleted != null ? pit.stopsCompleted : (pit.stops || 0);
      if (ph === 'stop' || ph === 'in') {
        if (!dst.pit) dst.pit = { t: 0, dur: 2.4, to: 'M', slow: false };
        const penTotal = pit.penaltySec || 0;
        const rawDur = pit.baseStopDuration != null
          ? Math.max(1.8, pit.baseStopDuration)
          : (pit.stopDuration != null ? Math.max(1.8, pit.stopDuration - penTotal) : (pit.dur || 2.4));
        dst.pit.t = pit.workElapsed != null ? pit.workElapsed : (pit.t || 0);
        dst.pit.dur = ph === 'stop' ? rawDur : 0;
        dst.pit.to = targetComp;
        dst.pit.slow = false;
        dst.pit.workClock = pit.workElapsed != null;
        dst.pit.waiting = dst.pit.workClock && dst.pit.t <= 0 && (pit.boxHold || dst.penalty > 0);
        dst.pit.hold = !!(pit.boxHold || pit.holdTraffic);
      } else {
        dst.pit = null;
      }
      const armed = !!(pit.requested || pit.calledIn || ph === 'approach');
      dst.box = armed ? { when: 'now', compound: targetComp } : null;
    } else {
      const wp = w.pit || c.pit || null;
      dst.inPit = !!(w.inPit || c.inPit || (wp && wp.phase && wp.phase !== 'done'));
      dst.pitPhase = (wp && wp.phase) || w.pitPhase || c.pitPhase || (dst.inPit ? 'in' : null);
      dst.compound = w.compound || c.compound || 'M';
      dst.fromCompound = dst.compound;
      dst.wear = w.wear != null ? w.wear : (c.wear || 0);
      dst.penalty = w.penalty || 0;
      dst.damage = w.damage || 0;
      dst.stops = w.stops || 0;
      if (wp && (wp.phase === 'stop' || wp.phase === 'in')) {
        if (!dst.pit) dst.pit = { t: 0, dur: 2.5, to: 'M', slow: false };
        dst.pit.t = wp.t || 0;
        dst.pit.dur = wp.phase === 'stop' ? (wp.stopT || wp.dur || 2.5) : 0;
        dst.pit.to = wp.to || dst.compound;
        dst.pit.slow = !!wp.slow;
        dst.pit.hold = !!wp.hold;
        dst.pit.workClock = false;
        dst.pit.waiting = false;
      } else {
        dst.pit = null;
      }
      dst.box = w.box || c.box || (w.wantPit ? { when: 'now', compound: w.wantPit } : null);
    }
  }
  list.length = n;
  return res;
}
