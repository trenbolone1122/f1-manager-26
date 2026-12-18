// Shared control vector layout and event codes between the main thread and the AudioWorklet.
// Fixed-size Float32Array avoids per-frame heap allocations on the game loop.
// Packaging rule: see kernel.js.

export function defineSchema(K) {
  K.CAMERA = Object.freeze({ CHASE: 0, COCKPIT: 1, TCAM: 2, NOSE: 3 });
  const cameraMap = { chase: 0, cockpit: 1, tcam: 2, onboard: 2, nose: 3 };
  K.cameraCode = (name) => (cameraMap[name] !== undefined ? cameraMap[name] : 0);

  K.SURFACE = Object.freeze({
    TRACK: 0,
    KERB: 1,
    ASPHALT: 2,
    GRASS: 3,
    GRAVEL: 4,
    PIT: 5,
    COUNT: 6,
  });
  const surfaceMap = {
    track: 0, tarmac: 0, road: 0,
    kerb: 1, curb: 1,
    asphalt: 2, runoff: 2, concrete: 2,
    grass: 3, turf: 3, astro: 3,
    gravel: 4, sand: 4, dirt: 4,
    pit: 5, pitlane: 5,
  };
  K.surfaceCode = (s) => {
    if (typeof s === 'number') return (s >= 0 && s < 6 ? s | 0 : 0);
    return surfaceMap[s] !== undefined ? surfaceMap[s] : 0;
  };

  /** Control state Float32Array indices. */
  K.P = Object.freeze({
    // --- Player power unit
    RPM: 0,             // actual engine RPM (3500..15500)
    THROTTLE: 1,        // pedal 0..1
    LOAD: 2,            // engine load 0..1
    GEAR: 3,            // -1 (R), 0 (N), 1..8
    SPEED: 4,           // m/s
    BRAKE: 5,           // pedal 0..1
    REV_LIMITER: 6,     // 0..1 (rev limit cut)
    PIT_LIMITER: 7,     // 0..1 (pit speed limiter stutter)
    DEPLOY: 8,          // MGU-K electric deploy 0..1
    HARVEST: 9,         // MGU-K regen harvest 0..1
    OVERTAKE: 10,       // overtake/push mode 0..1
    ENGINE_LEVEL: 11,   // session level gate 0..1 (0 = engine silent)
    CAMERA: 12,         // K.CAMERA (0 chase, 1 cockpit, 2 tcam, 3 nose)

    // --- Chassis / scalar fallback tyres & aero
    SLIP: 13,           // overall tyre slip 0..1
    SLIP_ANGLE: 14,     // signed lateral slip / yaw bias -1..1
    LOCKUP: 15,         // front/overall lockup 0..1
    WHEELSPIN: 16,      // rear wheelspin 0..1
    SURFACE: 17,        // K.SURFACE
    RUMBLE: 18,         // kerb/surface rumble 0..1
    BOTTOMING: 19,      // plank bottoming intensity 0..1
    WIND_MUL: 20,       // aero wind scale (default 1)
    SLIPSTREAM: 21,     // dirty air / tow behind car ahead 0..1
    LAT_G: 22,          // lateral accel in g (signed, +left)
    LON_G: 23,          // longitudinal accel in g
    WHEEL_TELEM: 24,    // 1 if 4-wheel per-corner data is populated, else 0

    // --- Weather
    RAIN: 25,           // rainfall intensity 0..1
    WET: 26,            // road wetness under car 0..1
    SPRAY_AHEAD: 27,    // spray wash from cars ahead 0..1
    SPRAY_PAN: 28,      // pan of spray ahead -1..1
    PUDDLE: 29,         // standing-water depth under tyres 0..1

    // --- Place / acoustics / crowd
    TUNNEL: 30,         // inside tunnel 0..1
    PIT_WALL: 31,       // beside concrete pit wall / close street walls 0..1
    UNDER_STAND: 32,    // under roofed stand / gantry / bridge 0..1
    IN_PIT_LANE: 33,    // driving in pit lane 0..1
    CROWD_PROX: 34,     // proximity to grandstands 0..1
    CROWD_PAN: 35,      // direction to nearest grandstand -1..1

    // --- Bus volumes & transport
    VOL_MASTER: 36,
    VOL_ENGINE: 37,
    VOL_SFX: 38,
    VOL_CROWD: 39,
    PAUSED: 40,
    ACTIVE: 41,         // 1 when driving session is running, 0 when stopped
    SCRAPE_LVL: 42,     // continuous carbon-fibre / barrier scrape 0..1
    SCRAPE_PAN: 43,     // stereo pan of scrape -1..1

    // --- Per-wheel telemetry: 4 corners (FL, FR, RL, RR) x 6 floats = 24 floats [44..67]
    // [slipRatio, slipAngle, loadNorm 0..2, surfaceCode, lockFlag 0..1, spinFlag 0..1]
    WHEELS: 44,
    WHEEL_STRIDE: 6,

    // --- Per-wheel flat-spot severity (0..1) [68..71]: FL, FR, RL, RR
    WHEEL_FLAT: 68,

    // --- Opponent cars: 6 full voices x 8 floats = 48 floats [72..119]
    // [gain 0..1, pan -1..1, doppler, rpm, distance m, behind 0..1 (occlusion), throttle 0..1, serial]
    OPPONENTS: 72,
    OPP_STRIDE: 8,
    OPP_VOICES: 6,

    // --- Far-field opponent pack (cars beyond nearest 6): [120..123]
    PACK_ENERGY: 120,   // summed distant pack loudness 0..1
    PACK_PAN: 121,      // weighted stereo centre -1..1
    PACK_RPM: 122,      // average pack RPM
    PACK_DOPPLER: 123,  // weighted Doppler factor

    // --- Per-wheel tyre wear (0..1) [124..127]: FL, FR, RL, RR
    WHEEL_WEAR: 124,
    SCRAPE_MAT: 128,    // 0 concrete, 1 car/carbon, 3 armco/steel, 4 tyre/tecpro

    SIZE: 132,
  });

  /** One-shot events forwarded to the worklet as [code, a, b, c, d]. */
  K.EV = Object.freeze({
    SHIFT: 1,           // a: dir (+1 up, -1 down), b: rpmNorm 0..1, c: load 0..1
    LIGHT: 2,           // a: gain, b: lightsOut (0 = red beep, 1 = go tone)
    COLLISION: 3,       // a: strength 0..1, b: pan -1..1, c: mat (0 concrete, 1 car, 2 scrape, 3 armco, 4 tyre/tecpro, 5 sign/foam), d: debris 0..1
    KERB_HIT: 4,        // a: strength 0..1, b: pan -1..1
    BOTTOM: 5,          // a: strength 0..1, b: speed m/s
    AERO: 6,            // a: 1 open (straight) / 0 close (corner), b: gain
    OVERTAKE_ON: 7,     // a: gain
    RADIO: 8,           // a: gain, b: duckSeconds
    THUNDER: 9,         // a: distance m, b: pan -1..1
    SPLASH: 10,         // a: strength 0..1, b: pan -1..1
    CROWD_CHEER: 11,    // a: level 0..1, b: pan -1..1
    WHEEL_GUN: 12,      // a: gain, b: pan -1..1, c: mode (0 ambient, 1 remove, 2 tighten), d: pitchMul
    CHIME: 13,          // a: kind (0 fastestLap, 1 chequered, 2 penalty, 3 pitLimiter), b: gain
    SUSP_THUMP: 14,     // a: strength 0..1, b: pan -1..1, c: speed m/s
    GRAVEL_PING: 15,    // a: strength 0..1, b: pan -1..1
    PIT_ACTION: 16,     // a: kind (0 jackLift, 1 jackDrop, 2 tyreThunk, 3 pitLaunch, 4 radioReq, 5 radioCancel, 6 radioConfirm), b: gain, c: pan, d: extra
  });
}
