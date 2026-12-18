// Damped crash-feel spring-damper + dual-rumble event generator for driven crashes.
// Produces a single zero-allocation `crashFeel` state object on the player physics body,
// read by the camera layer (js/drive/view.js) and gamepad haptics (js/drive/input.js).
// Pure math (zero DOM / Three.js imports), deterministic, strictly capped for comfort.

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

// Strict physical comfort caps (agreed with view.js & input.js)
export const CRASH_FEEL_CAPS = {
  jolt: 0.14,       // max car-local camera displacement per axis (m)
  headPos: 0.055,   // max cockpit head displacement X/Z (m)
  headPitch: 0.065, // max cockpit head pitch kick (rad, ~3.7 deg)
  headRoll: 0.075,  // max cockpit head roll kick (rad, ~4.3 deg)
  fovMin: -4.5,     // max FOV compression (deg, always <= 0)
  traumaMax: 1.0,
};

// Damped second-order spring-damper (exact semi-implicit step with sub-stepping for stability)
function stepSpring(pos, vel, omega, zeta, dt, cap) {
  const acc = -omega * omega * pos - 2 * zeta * omega * vel;
  let v = vel + acc * dt;
  let p = pos + v * dt;
  if (p > cap) { p = cap; if (v > 0) v = 0; }
  else if (p < -cap) { p = -cap; if (v < 0) v = 0; }
  if (Math.abs(p) < 1e-5 && Math.abs(v) < 1e-4) { p = 0; v = 0; }
  return [p, v];
}

/**
 * Create a mutable crashFeel state + internal spring controller.
 * The returned `.state` object is exposed directly as `body.crashFeel`.
 */
export function createCrashFeel() {
  const state = {
    joltX: 0, joltY: 0, joltZ: 0,
    headPitch: 0, headRoll: 0,
    headX: 0, headZ: 0,
    fovDelta: 0,
    trauma: 0,
    rumble: { seq: 0, strong: 0, weak: 0, durationMs: 0 },
  };

  // Spring velocities (stored privately so state stays clean)
  const vel = {
    joltX: 0, joltY: 0, joltZ: 0,
    headPitch: 0, headRoll: 0,
    headX: 0, headZ: 0,
  };
  let simTime = 0;
  let lastRumbleTime = -10;
  let activeRumbleStrength = 0;
  let activeRumbleUntil = -1;

  function reset() {
    state.joltX = 0; state.joltY = 0; state.joltZ = 0;
    state.headPitch = 0; state.headRoll = 0;
    state.headX = 0; state.headZ = 0;
    state.fovDelta = 0;
    state.trauma = 0;
    // Preserve rumble.seq monotonically so input.js never misses post-reset events
    state.rumble.strong = 0;
    state.rumble.weak = 0;
    state.rumble.durationMs = 0;
    vel.joltX = 0; vel.joltY = 0; vel.joltZ = 0;
    vel.headPitch = 0; vel.headRoll = 0;
    vel.headX = 0; vel.headZ = 0;
    activeRumbleStrength = 0;
    activeRumbleUntil = -1;
    lastRumbleTime = -10;
  }

  /**
   * Inject a crash / contact impulse in world coordinates.
   * @param {object} contact  Rapier contact event or analytic hit descriptor
   * @param {number} carHeading  Car heading yaw (rad; +Z fwd = (sin h, cos h), +X left = (cos h, -sin h))
   * @returns {{ strong: number, weak: number, durationMs: number } | null}
   */
  function applyContact(contact, carHeading) {
    if (!contact) return null;
    const scraping = !!contact.scraping;
    const vNorm = Math.max(0, Number(contact.vNorm ?? contact.speed ?? 0));
    const energy = Math.max(0, Number(contact.energy ?? (0.5 * 790 * vNorm * vNorm)));
    const scrapeSpd = Math.max(0, Number(contact.scrapeSpeed ?? contact.speed ?? 0));

    // Filter micro-contacts & harmless terrain ticks
    if (!scraping && energy < 1800 && vNorm < 2.0) return null;
    if (scraping && scrapeSpd < 4.5) return null;

    // World contact normal (pushes car away from obstacle) -> car-local frame (+X left, +Y up, +Z fwd)
    let nLocX = 0, nLocY = 0, nLocZ = -1;
    if (Array.isArray(contact.normal) && contact.normal.length >= 3) {
      const nx = contact.normal[0] || 0;
      const ny = contact.normal[1] || 0;
      const nz = contact.normal[2] || 0;
      const sh = Math.sin(carHeading || 0);
      const ch = Math.cos(carHeading || 0);
      nLocX = ch * nx - sh * nz;
      nLocY = ny;
      nLocZ = sh * nx + ch * nz;
      const mag = Math.hypot(nLocX, nLocY, nLocZ);
      if (mag > 1e-4) {
        nLocX /= mag; nLocY /= mag; nLocZ /= mag;
      } else {
        nLocX = 0; nLocY = 0; nLocZ = -1;
      }
    }

    // Energy scaling: distinguishes 30 km/h (~28 kJ), 80 km/h (~195 kJ), 160 km/h (~780 kJ), 250 km/h (~1.9 MJ)
    const eScale = clamp(Math.pow(energy / 900000, 0.42), 0, 1);

    if (scraping) {
      const sScale = clamp((scrapeSpd - 4.5) / 55, 0, 1);
      // Light lateral jolt + continuous textured trauma + high-freq rumble
      vel.joltX += -nLocX * sScale * 0.55;
      vel.headRoll += nLocX * sScale * 0.25;
      state.trauma = clamp(Math.max(state.trauma, sScale * 0.34), 0, CRASH_FEEL_CAPS.traumaMax);

      const strong = clamp(0.06 + sScale * 0.22, 0, 0.35);
      const weak = clamp(0.18 + sScale * 0.52, 0, 0.78);
      const durationMs = Math.round(60 + sScale * 40);
      if ((simTime - lastRumbleTime) >= 0.065 && (simTime >= activeRumbleUntil || weak > activeRumbleStrength)) {
        state.rumble.seq += 1;
        state.rumble.strong = strong;
        state.rumble.weak = weak;
        state.rumble.durationMs = durationMs;
        lastRumbleTime = simTime;
        activeRumbleStrength = Math.max(strong, weak * 0.7);
        activeRumbleUntil = simTime + durationMs * 0.001;
      }
      return { strong, weak, durationMs };
    }

    // Structural impact: inertial head lunge & camera jolt opposite the barrier push (-nLoc)
    const ix = -nLocX;
    const iz = -nLocZ;

    // Velocity kick on critically/slightly-underdamped spring (omega ~ 22 rad/s -> peak ~ v0 / (omega * 1.9))
    const joltK = (0.85 + 2.75 * eScale);
    vel.joltX = clamp(vel.joltX + ix * joltK, -4.2, 4.2);
    vel.joltZ = clamp(vel.joltZ + iz * joltK, -4.2, 4.2);
    // Subtle vertical compression dip on impact (never launches upward)
    vel.joltY = clamp(vel.joltY - (0.35 + 1.15 * eScale) + clamp(nLocY, -0.3, 0.3) * 0.5 * eScale, -2.8, 1.8);

    // Cockpit head kick (inertial throw toward the impact side)
    const headK = 0.55 + 1.55 * eScale;
    vel.headX = clamp(vel.headX + ix * headK, -2.0, 2.0);
    vel.headZ = clamp(vel.headZ + iz * headK, -2.0, 2.0);
    // Frontal impact (iz > 0): head nods forward/down (+headPitch); side impact: head rolls toward wall
    vel.headPitch = clamp(vel.headPitch + iz * (0.45 + 1.65 * eScale) + 0.15 * eScale, -2.2, 2.2);
    vel.headRoll = clamp(vel.headRoll - ix * (0.55 + 1.85 * eScale), -2.4, 2.4);

    // FOV compression (punch negative, always capped within [-4.5, 0] deg)
    const fovPunch = -4.5 * clamp(Math.pow(eScale, 1.15), 0, 1);
    if (fovPunch < state.fovDelta) {
      state.fovDelta = clamp(fovPunch, CRASH_FEEL_CAPS.fovMin, 0);
    }

    // High-frequency trauma tremor
    state.trauma = clamp(Math.max(state.trauma, 0.12 + 0.88 * eScale), 0, CRASH_FEEL_CAPS.traumaMax);

    // Gamepad dual-rumble pulse (strong low-freq thud + weak high-freq shatter)
    const strong = clamp(0.16 + 0.84 * eScale, 0, 1);
    const weak = clamp(0.22 + 0.78 * eScale, 0, 1);
    const durationMs = clamp(Math.round(70 + 210 * eScale), 55, 290);

    // Override active rumble immediately if this hit is stronger, else respect short cooldown
    if (strong > activeRumbleStrength + 0.08 || (simTime - lastRumbleTime) >= 0.055) {
      state.rumble.seq += 1;
      state.rumble.strong = strong;
      state.rumble.weak = weak;
      state.rumble.durationMs = durationMs;
      lastRumbleTime = simTime;
      activeRumbleStrength = strong;
      activeRumbleUntil = simTime + durationMs * 0.001;
    }

    return { strong, weak, durationMs };
  }

  /**
   * Advance the spring-dampers, FOV recovery, and trauma decay by dt seconds.
   */
  function step(dt) {
    if (!(dt > 0)) return;
    const clampedDt = Math.min(dt, 0.05);
    simTime += clampedDt;

    // 2 substeps keeps springs rock-solid even at 20-30 fps
    const sub = clampedDt > 0.012 ? 2 : 1;
    const h = clampedDt / sub;

    for (let i = 0; i < sub; i++) {
      // Camera jolt: stiff, cleanly damped (omega=21, zeta=0.76 -> settles in ~0.35s)
      [state.joltX, vel.joltX] = stepSpring(state.joltX, vel.joltX, 21, 0.76, h, CRASH_FEEL_CAPS.jolt);
      [state.joltY, vel.joltY] = stepSpring(state.joltY, vel.joltY, 24, 0.80, h, CRASH_FEEL_CAPS.jolt);
      [state.joltZ, vel.joltZ] = stepSpring(state.joltZ, vel.joltZ, 21, 0.76, h, CRASH_FEEL_CAPS.jolt);

      // Cockpit head kick: slightly slower neck/HANS response (omega=17, zeta=0.72)
      [state.headX, vel.headX] = stepSpring(state.headX, vel.headX, 17, 0.72, h, CRASH_FEEL_CAPS.headPos);
      [state.headZ, vel.headZ] = stepSpring(state.headZ, vel.headZ, 17, 0.72, h, CRASH_FEEL_CAPS.headPos);
      [state.headPitch, vel.headPitch] = stepSpring(state.headPitch, vel.headPitch, 16, 0.74, h, CRASH_FEEL_CAPS.headPitch);
      [state.headRoll, vel.headRoll] = stepSpring(state.headRoll, vel.headRoll, 16, 0.74, h, CRASH_FEEL_CAPS.headRoll);
    }

    // FOV compression recovers smoothly back to 0 (~0.24s time constant)
    if (state.fovDelta < 0) {
      state.fovDelta *= Math.exp(-clampedDt / 0.24);
      if (state.fovDelta > -0.01) state.fovDelta = 0;
    }

    // Trauma decays smoothly back to 0 within ~0.55s
    if (state.trauma > 0) {
      state.trauma = Math.max(0, state.trauma - clampedDt * 1.85);
    }

    if (simTime >= activeRumbleUntil) {
      activeRumbleStrength = 0;
    }
  }

  return { state, applyContact, step, reset };
}
