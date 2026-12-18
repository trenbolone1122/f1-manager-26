// Four-wheel tyres, kerb rumble (tooth frequency from speed), off-track surfaces
// (grass, gravel + floor pebble pings, run-off), titanium plank scraping (bottoming),
// wheelbase-delayed suspension thumps, low-speed carbon brake squeal, and aero wind + slipstream buffeting.
//
// Packaging rule: see kernel.js (no external imports, pure factory function).

export function defineChassis(K) {
  const {
    TAU, clamp, sat, smoothstep, CHUNK,
    Rng, Pink, OnePole, Svf, Ramp, panL, panR, sin1,
  } = K;

  // Per-wheel stereo pan positions: FL, FR, RL, RR
  const WHEEL_PAN = [-0.56, 0.56, -0.46, 0.46];
  // Slight natural pitch spread across corners so squeals never phase-lock
  const WHEEL_DETUNE = [1.00, 1.038, 0.942, 0.980];

  // Camera mix weights: [tyreScrub, tyreSqueal, kerb, plank, wind, brake, susp]
  const CAM_MIX = [
    [1.00, 1.00, 1.00, 1.00, 0.90, 0.95, 0.90], // 0 chase
    [0.72, 0.65, 1.25, 1.32, 1.15, 0.65, 1.35], // 1 cockpit (stronger chassis/plank/kerb/helmet wind)
    [0.95, 0.92, 1.08, 1.12, 1.22, 0.90, 1.05], // 2 tcam (roll-hoop wind + exterior tyres)
    [1.12, 1.05, 1.10, 1.18, 1.28, 1.08, 1.00], // 3 nose (front tyres, brakes & nose wind)
  ];

  const N_PINGS = 8;
  const N_THUMPS = 4;

  class WheelVoice {
    constructor(sr, idx, seed) {
      this.sr = sr;
      this.idx = idx;
      this.isFront = idx < 2;
      this.pan = WHEEL_PAN[idx];
      this.pL = panL(this.pan);
      this.pR = panR(this.pan);
      this.detune = WHEEL_DETUNE[idx];
      this.rng = new Rng(seed);
      this.pink = new Pink(seed + 13);

      // Rolling tarmac, dry scrub, dual-mode stick-slip squeal, lock-up howl, kerb & off-track filters
      this.rollBp = new Svf().set(180, 0.85, sr);
      this.scrubBp = new Svf().set(1150, 1.35, sr);
      this.squealBp1 = new Svf().set(920 * this.detune, 10.5, sr);
      this.squealBp2 = new Svf().set(1520 * this.detune, 8.8, sr);
      this.lockBp = new Svf().set(690 * this.detune, 11.5, sr);
      this.surfBp = new Svf().set(850, 1.1, sr);
      this.surfHp = new OnePole().set(240, sr);
      this.kerbBp = new Svf().set(160, 1.75, sr);
      this.kerbSmack = new Svf().set(620, 1.35, sr);
      this.flatBp = new Svf().set(98, 1.9, sr);
      this.flatSlapBp = new Svf().set(340, 1.4, sr);

      // Oscillators (stored in turns 0..1 for fast sin1 lookup)
      this.sqPh = this.rng.float();
      this.wobPh = this.rng.float();
      this.flatPh = this.rng.float();
      this.kerbPh = this.rng.float();

      this.gRoll = new Ramp(0);
      this.gScrub = new Ramp(0);
      this.gSqueal = new Ramp(0);
      this.gLock = new Ramp(0);
      this.gSpin = new Ramp(0);
      this.gKerb = new Ramp(0);
      this.gSurf = new Ramp(0);
      this.gFlat = new Ramp(0);

      this.prevLoad = 0.75;
      this._surfCode = 0;
      this._toothInc = 0;
      this._flatInc = 0;
      this._sqInc = 0;
    }

    reset() {
      this.rollBp.reset();
      this.scrubBp.reset();
      this.squealBp1.reset();
      this.squealBp2.reset();
      this.lockBp.reset();
      this.surfBp.reset();
      this.surfHp.reset();
      this.kerbBp.reset();
      this.kerbSmack.reset();
      this.flatBp.reset();
      this.flatSlapBp.reset();
      this.gRoll.v = 0; this.gScrub.v = 0; this.gSqueal.v = 0;
      this.gLock.v = 0; this.gSpin.v = 0; this.gKerb.v = 0; this.gSurf.v = 0; this.gFlat.v = 0;
      this.prevLoad = 0.75;
    }
  }

  class ChassisAudio {
    constructor(sr, seed = 20261) {
      this.sr = sr;
      this.invSr = 1 / sr;
      this.rng = new Rng(seed);

      this.wheels = [
        new WheelVoice(sr, 0, seed + 101),
        new WheelVoice(sr, 1, seed + 202),
        new WheelVoice(sr, 2, seed + 303),
        new WheelVoice(sr, 3, seed + 404),
      ];

      // Titanium plank / floor bottoming scraper
      this.plankRng = new Rng(seed + 505);
      this.plankBp1 = new Svf().set(2450, 3.6, sr);
      this.plankBp2 = new Svf().set(5100, 3.0, sr);
      this.plankRing = new Svf().set(3160, 11.0, sr);
      this.plankFloor = new Svf().set(155, 1.8, sr);
      this.plankChatter = 0;
      this.plankEnv = 0;
      this.gPlank = new Ramp(0);

      // Low-speed glazed carbon-carbon brake squeal (dual narrow harmonic whistle)
      this.brakeRng = new Rng(seed + 606);
      this.brakePh1 = 0;
      this.brakePh2 = 0;
      this.brakeModPh = 0;
      this.brakeBp1 = new Svf().set(2680, 20.0, sr);
      this.brakeBp2 = new Svf().set(4210, 16.0, sr);
      this.gBrake = new Ramp(0);

      // Aerodynamic wind roar + slipstream dirty-air buffeting
      this.windPinkL = new Pink(seed + 707);
      this.windPinkR = new Pink(seed + 708);
      this.windLpL = new Svf().set(480, 0.68, sr);
      this.windLpR = new Svf().set(510, 0.68, sr);
      this.windWhistleL = new Svf().set(780, 2.5, sr);
      this.windWhistleR = new Svf().set(830, 2.5, sr);
      this.buffetBpL = new Svf().set(260, 1.15, sr);
      this.buffetBpR = new Svf().set(295, 1.15, sr);
      this.bufPh1 = 0;
      this.bufPh2 = 0.27;
      this.gWind = new Ramp(0);
      this.gBuffet = new Ramp(0);

      // Helmet exterior LP for cockpit view
      this.camLpL = new OnePole().set(16500, sr);
      this.camLpR = new OnePole().set(16500, sr);

      // Gravel pebble ping pool (carbon floor strikes)
      this.pingActive = new Uint8Array(N_PINGS);
      this.pingPh = new Float32Array(N_PINGS);
      this.pingInc = new Float32Array(N_PINGS);
      this.pingEnv = new Float32Array(N_PINGS);
      this.pingDec = new Float32Array(N_PINGS);
      this.pingPL = new Float32Array(N_PINGS);
      this.pingPR = new Float32Array(N_PINGS);
      this.pingNext = 0;

      // Wheelbase-delayed suspension thump pool
      this.thumpActive = new Uint8Array(N_THUMPS);
      this.thumpDelay = new Int32Array(N_THUMPS);
      this.thumpPh = new Float32Array(N_THUMPS);
      this.thumpHz = new Float32Array(N_THUMPS);
      this.thumpEnv = new Float32Array(N_THUMPS);
      this.thumpDec = new Float32Array(N_THUMPS);
      this.thumpAmp = new Float32Array(N_THUMPS);
      this.thumpPL = new Float32Array(N_THUMPS);
      this.thumpPR = new Float32Array(N_THUMPS);
      this.thumpNext = 0;

      this.camW = new Float32Array(7);
      for (let i = 0; i < 7; i++) this.camW[i] = CAM_MIX[0][i];
      this.kCam = 1 - Math.exp(-CHUNK / (0.045 * sr));
    }

    reset() {
      for (let w = 0; w < 4; w++) this.wheels[w].reset();
      this.plankBp1.reset(); this.plankBp2.reset(); this.plankRing.reset(); this.plankFloor.reset();
      this.brakeBp1.reset(); this.brakeBp2.reset();
      this.windLpL.reset(); this.windLpR.reset();
      this.windWhistleL.reset(); this.windWhistleR.reset();
      this.buffetBpL.reset(); this.buffetBpR.reset();
      this.camLpL.reset(); this.camLpR.reset();
      this.plankEnv = 0;
      this.gPlank.v = 0; this.gBrake.v = 0; this.gWind.v = 0; this.gBuffet.v = 0;
      this.pingActive.fill(0);
      this.thumpActive.fill(0);
    }

    _spawnPing(strength, pan) {
      const i = this.pingNext;
      this.pingNext = (i + 1) % N_PINGS;
      const hz = 1850 + this.rng.float() * 3400;
      this.pingActive[i] = 1;
      this.pingPh[i] = 0;
      this.pingInc[i] = hz * this.invSr;
      this.pingEnv[i] = clamp(strength, 0.05, 1.0) * (0.14 + 0.16 * this.rng.float());
      this.pingDec[i] = Math.exp(-1 / ((0.010 + this.rng.float() * 0.024) * this.sr));
      this.pingPL[i] = panL(clamp(pan, -0.9, 0.9));
      this.pingPR[i] = panR(clamp(pan, -0.9, 0.9));
    }

    _spawnThump(strength, pan, delaySamples) {
      const i = this.thumpNext;
      this.thumpNext = (i + 1) % N_THUMPS;
      this.thumpActive[i] = 1;
      this.thumpDelay[i] = Math.max(0, delaySamples | 0);
      this.thumpPh[i] = 0;
      this.thumpHz[i] = 112 + 36 * clamp(strength, 0, 1);
      this.thumpEnv[i] = 1.0;
      this.thumpDec[i] = Math.exp(-1 / ((0.042 + 0.036 * strength) * this.sr));
      this.thumpAmp[i] = clamp(strength, 0.05, 1.0) * 0.34;
      this.thumpPL[i] = panL(clamp(pan, -0.8, 0.8));
      this.thumpPR[i] = panR(clamp(pan, -0.8, 0.8));
    }

    handleEvent(code, a = 0, b = 0, c = 0) {
      const EV = K.EV;
      if (code === EV.SUSP_THUMP || code === EV.KERB_HIT) {
        const str = clamp(a || 0.5, 0.08, 1.0);
        const pan = clamp(b || 0, -0.8, 0.8);
        const speed = Math.max(12, c || 45);
        this._spawnThump(str, pan, 0);
        // Rear axle strikes the same bump ~3.40 m / speed later
        const rearDelay = Math.round((3.40 / speed) * this.sr);
        this._spawnThump(str * 0.82, pan * 0.85, rearDelay);
      } else if (code === EV.BOTTOM) {
        this.plankEnv = Math.min(1.4, this.plankEnv + clamp(a || 0.7, 0.15, 1.0));
      } else if (code === EV.GRAVEL_PING) {
        this._spawnPing(a || 0.5, b || (this.rng.white() * 0.75));
      }
    }

    render(ctl, outL, outR, revSend, n) {
      const P = K.P;
      const SURF = K.SURFACE;
      const sr = this.sr;
      const invSr = this.invSr;

      const speed = Math.max(0, ctl[P.SPEED]);
      const speedNorm = sat(speed / 95);
      const speedKerb = sat(speed / 65);
      const brake = sat(ctl[P.BRAKE]);
      const wet = sat(ctl[P.WET]);
      const slipstream = sat(ctl[P.SLIPSTREAM]);
      const bottoming = sat(ctl[P.BOTTOMING]);
      const windMul = clamp(ctl[P.WIND_MUL] || 1, 0, 2);
      const camIdx = clamp(ctl[P.CAMERA] | 0, 0, 3);
      const hasWheels = ctl[P.WHEEL_TELEM] > 0.5;
      const surfGlobal = ctl[P.SURFACE] | 0;
      const rumbleGlobal = sat(ctl[P.RUMBLE]);
      const slipGlobal = sat(ctl[P.SLIP]);
      const slipAngGlobal = clamp(ctl[P.SLIP_ANGLE], -1, 1);
      const lockGlobal = sat(ctl[P.LOCKUP]);
      const spinGlobal = sat(ctl[P.WHEELSPIN]);

      const tgt = CAM_MIX[camIdx];
      for (let i = 0; i < 7; i++) this.camW[i] += (tgt[i] - this.camW[i]) * this.kCam;
      const wScrub = this.camW[0];
      const wSqueal = this.camW[1];
      const wKerb = this.camW[2];
      const wPlank = this.camW[3];
      const wWind = this.camW[4];
      const wBrake = this.camW[5];
      const wSusp = this.camW[6];

      const camLpHz = camIdx === 1 ? 4600 : (camIdx === 2 ? 12500 : 16500);
      this.camLpL.set(camLpHz, sr);
      this.camLpR.set(camLpHz, sr);

      // Wet-road attenuation: wipe out dry tarmac roar, scrub, and squeal as standing water builds
      // (replaced cleanly by water-shearing spray hiss and wet slip hiss in weather.js).
      const dryRollMul = Math.max(0.02, (1 - wet) * (1 - 0.85 * wet));
      const dryScrubMul = (1 - wet) * (1 - wet);
      const drySquealMul = Math.pow(1 - wet, 2.5);
      // Physical FIA concrete kerb tooth spacing ~0.42 m -> tooth frequency = speed / 0.42 Hz
      const toothHz = clamp(speed / 0.42, 16, 260);
      const flatCamMul = camIdx === 1 ? 1.42 : (camIdx === 2 ? 1.12 : 0.96);

      let gravelSpeedSum = 0;
      let gravelPanSum = 0;
      let gravelCount = 0;

      for (let w = 0; w < 4; w++) {
        const wh = this.wheels[w];
        let slipRatio, slipAngle, load, surf, locked, spinning;
        if (hasWheels) {
          const o = P.WHEELS + w * P.WHEEL_STRIDE;
          slipRatio = ctl[o + 0];
          slipAngle = ctl[o + 1];
          load = clamp(ctl[o + 2], 0, 2.5);
          surf = ctl[o + 3] | 0;
          locked = sat(ctl[o + 4]);
          spinning = sat(ctl[o + 5]);
        } else {
          // Scalar fallback when driving without per-wheel telemetry
          slipRatio = wh.isFront ? -lockGlobal * 0.6 : spinGlobal * 0.6;
          slipAngle = slipAngGlobal * 0.25 + slipGlobal * 0.16;
          load = 0.85;
          surf = surfGlobal;
          locked = wh.isFront ? lockGlobal : lockGlobal * 0.25;
          spinning = wh.isFront ? 0 : spinGlobal;
        }
        const flatSpot = sat(ctl[P.WHEEL_FLAT + w]);
        const wear = sat(ctl[P.WHEEL_WEAR + w]);

        // Sharp vertical load spike on front corners -> suspension thump
        const dLoad = load - wh.prevLoad;
        wh.prevLoad = load;
        if (dLoad > 0.72 && speed > 14 && wh.isFront) {
          this._spawnThump(sat((dLoad - 0.65) * 0.9), wh.pan, 0);
        }

        const grounded = smoothstep(0.05, 0.25, load);
        const loadGain = clamp(0.35 + 0.65 * Math.sqrt(Math.max(0, load)), 0, 1.5) * grounded;
        const moveGate = smoothstep(1.2, 10.0, speed);

        const sLat = Math.abs(slipAngle) * 3.4;
        const sLon = Math.abs(slipRatio) * 1.15;
        const sMag = Math.sqrt(sLat * sLat + sLon * sLon);

        const onHard = (surf === SURF.TRACK || surf === SURF.KERB || surf === SURF.ASPHALT || surf === SURF.PIT) ? 1 : 0.25;
        wh.rollBp.set(110 + 240 * speedNorm, 0.82, sr);
        wh.gRoll.aim(0.044 * onHard * dryRollMul * Math.pow(speedNorm, 0.85) * loadGain * moveGate, n);

        // Worn tyres lose tread compliance and break into scrub and stick-slip squeal earlier
        const scrubLo = 0.045 - 0.023 * wear;
        const scrubHi = 0.26 - 0.095 * wear;
        const scrubLvl = smoothstep(scrubLo, scrubHi, sMag) * (1 - 0.35 * locked) * dryScrubMul * onHard * (1 + 0.28 * wear);
        wh.scrubBp.set(780 + 960 * speedNorm + 420 * sat(sMag) + 180 * wear, 1.35 + 0.35 * wear, sr);
        wh.gScrub.aim(0.092 * scrubLvl * loadGain * moveGate * wScrub, n);

        const squealLo = 0.14 - 0.082 * wear;
        const squealHi = 0.42 - 0.185 * wear;
        const squealLvl = smoothstep(squealLo, squealHi, sMag) * (1 - 0.55 * locked) * drySquealMul * onHard * (1 + 0.75 * wear);
        const sqHz = (760 + 360 * sat(sMag) + 180 * speedNorm) * (1 + 0.11 * wear) * wh.detune;
        wh.squealBp1.set(sqHz, 9.5 + 2.5 * wear, sr);
        wh.squealBp2.set(sqHz * 1.61, 8.2 + 2.0 * wear, sr);
        wh.gSqueal.aim(0.085 * squealLvl * loadGain * moveGate * wSqueal, n);

        // Speed-synchronous flat-spot vibration / thump (exact wheel rotation frequency speed / 2.262 Hz)
        const flatGate = smoothstep(2.5, 14.0, speed) * grounded * onHard;
        const flatLvl = flatSpot * loadGain * flatGate * (0.78 + 0.32 * speedNorm) * flatCamMul;
        wh.flatBp.set(66 + 56 * speedNorm, 1.65, sr);
        wh.flatSlapBp.set(260 + 230 * speedNorm, 1.45, sr);
        wh.gFlat.aim(0.32 * flatLvl, n);

        // Front lock-up howl + flat-spot throb
        const lockLvl = locked * drySquealMul * (0.45 + 0.55 * onHard) * smoothstep(3.0, 14.0, speed);
        wh.lockBp.set((580 + 210 * speedNorm) * wh.detune, 11.0, sr);
        wh.gLock.aim(0.125 * lockLvl * loadGain * wSqueal, n);

        // Rear wheelspin chirp/howl
        const spinLvl = spinning * dryScrubMul * onHard * smoothstep(1.5, 10.0, speed);
        wh.gSpin.aim(0.088 * spinLvl * loadGain * wScrub, n);

        // Kerb rumble with tooth frequency from speed
        const onKerb = surf === SURF.KERB ? 1.0 : (surfGlobal === SURF.KERB ? Math.max(0.5, rumbleGlobal) : 0);
        wh.kerbBp.set(clamp(toothHz * 1.35, 90, 340), 1.75, sr);
        wh.kerbSmack.set(clamp(380 + speed * 6.5, 420, 1050), 1.35, sr);
        wh.gKerb.aim(0.145 * onKerb * grounded * smoothstep(3.0, 14.0, speed) * (0.45 + 0.55 * speedKerb) * wKerb, n);

        // Off-track surfaces: ASPHALT/runoff(2), GRASS(3), GRAVEL(4)
        let surfGain = 0;
        if (surf === SURF.GRASS) {
          wh.surfBp.set(580 + 380 * speedNorm, 0.9, sr);
          surfGain = 0.095 * moveGate * loadGain;
        } else if (surf === SURF.GRAVEL) {
          wh.surfBp.set(1150 + 950 * speedNorm, 1.0, sr);
          surfGain = 0.155 * moveGate * loadGain;
          gravelSpeedSum += speed;
          gravelPanSum += wh.pan;
          gravelCount++;
        } else if (surf === SURF.ASPHALT) {
          wh.surfBp.set(1380 + 620 * speedNorm, 1.8, sr);
          surfGain = 0.055 * moveGate * loadGain * dryRollMul;
        }
        wh.gSurf.aim(surfGain, n);
        wh._surfCode = surf;
        wh._toothInc = toothHz * invSr;
        wh._flatInc = clamp(speed / 2.262, 1.5, 52) * invSr;
        wh._sqInc = (sqHz * 0.5) * invSr;
      }

      // Stochastic gravel stones rattling under the carbon floor
      if (gravelCount > 0 && speed > 4) {
        const avgSpd = gravelSpeedSum / gravelCount;
        const rate = clamp(avgSpd * 1.8 * gravelCount, 4, 140);
        if (this.rng.chance(rate * n * invSr)) {
          const pan = (gravelPanSum / gravelCount) + this.rng.white() * 0.35;
          this._spawnPing(sat(0.25 + 0.75 * (avgSpd / 45)), pan);
        }
      }

      // Titanium plank scraping (bottoming)
      this.plankEnv *= Math.exp(-n / (0.09 * sr));
      const plankAmt = Math.max(bottoming, this.plankEnv) * smoothstep(18, 45, speed);
      this.plankBp1.set(2250 + 650 * speedNorm, 3.6, sr);
      this.plankBp2.set(4800 + 1200 * speedNorm, 3.0, sr);
      this.plankRing.set(3120 + 240 * speedNorm, 11.0, sr);
      this.gPlank.aim(0.19 * plankAmt * wPlank, n);
      const chatterInc = (38 + 34 * speedNorm) * invSr;

      // Low-speed glazed carbon-carbon brake squeal (2..26 m/s)
      const brakeSpeedWindow = smoothstep(1.5, 5.5, speed) * (1 - smoothstep(18.0, 29.0, speed));
      const brakeLvl = smoothstep(0.15, 0.55, brake) * brakeSpeedWindow * (1 - 0.5 * wet);
      const brkHz1 = 2620 + 240 * (1 - sat(speed / 26));
      const brkHz2 = brkHz1 * 1.565;
      this.brakeBp1.set(brkHz1, 20.0, sr);
      this.brakeBp2.set(brkHz2, 16.0, sr);
      this.gBrake.aim(0.056 * brakeLvl * wBrake, n);
      const brkInc1 = brkHz1 * invSr;
      const brkInc2 = brkHz2 * invSr;
      const brkModInc = (14.5 + 8.0 * brake) * invSr;

      // Aero wind roar + slipstream wake buffeting
      const windPower = Math.pow(speedNorm, 2.15) * windMul;
      const windCut = camIdx === 1 ? (240 + 780 * speedNorm) : (320 + 1350 * speedNorm);
      this.windLpL.set(windCut, 0.68, sr);
      this.windLpR.set(windCut * 1.05, 0.68, sr);
      this.windWhistleL.set(520 + 1350 * speedNorm, 2.6, sr);
      this.windWhistleR.set(555 + 1390 * speedNorm, 2.6, sr);
      this.gWind.aim(0.115 * windPower * wWind, n);

      const buffetAmt = slipstream * smoothstep(22, 65, speed) * windMul;
      this.buffetBpL.set(220 + 360 * speedNorm, 1.15, sr);
      this.buffetBpR.set(255 + 390 * speedNorm, 1.15, sr);
      this.gBuffet.aim(0.140 * buffetAmt * wWind, n);
      const bufInc1 = (10.5 + 9.5 * speedNorm) * invSr;
      const bufInc2 = (16.3 + 11.0 * speedNorm) * invSr;

      // Sample loop
      for (let i = 0; i < n; i++) {
        let sumL = 0;
        let sumR = 0;
        let revAdd = 0;

        for (let w = 0; w < 4; w++) {
          const wh = this.wheels[w];
          const gRoll = wh.gRoll.next();
          const gScrub = wh.gScrub.next();
          const gSqueal = wh.gSqueal.next();
          const gLock = wh.gLock.next();
          const gSpin = wh.gSpin.next();
          const gKerb = wh.gKerb.next();
          const gSurf = wh.gSurf.next();
          const gFlat = wh.gFlat.next();

          if (gRoll + gScrub + gSqueal + gLock + gSpin + gKerb + gSurf + gFlat < 1e-6) continue;

          const white = wh.rng.white();
          const pink = wh.pink.next();
          let sig = 0;
          let chThump = 0;

          if (gRoll > 1e-6) sig += wh.rollBp.bp(pink) * gRoll;
          if (gScrub > 1e-6) sig += wh.scrubBp.bp(white * 0.7 + pink * 0.3) * gScrub;
          if (gSqueal > 1e-6) {
            wh.wobPh += 0.00035;
            if (wh.wobPh >= 1) wh.wobPh -= 1;
            wh.sqPh += wh._sqInc * (1 + 0.035 * sin1(wh.wobPh));
            if (wh.sqPh >= 1) wh.sqPh -= 1;
            const exc = white * 0.55 + sin1(wh.sqPh) * 0.45;
            sig += (wh.squealBp1.bp(exc) * 0.72 + wh.squealBp2.bp(exc) * 0.36) * gSqueal;
          }
          if (gLock > 1e-6 || gFlat > 1e-6) {
            wh.flatPh += wh._flatInc;
            if (wh.flatPh >= 1) wh.flatPh -= 1;
          }
          if (gFlat > 1e-6) {
            // Sharp once-per-revolution tyre patch contact pulse -> steering/tub vibration + rubber slap
            const fp = wh.flatPh;
            const patch = fp < 0.22 ? sin1(fp / 0.44) : 0;
            const pulse = patch * patch;
            const thumpExc = (pulse - 0.14) * 1.45 + 0.35 * sin1(fp) + 0.22 * sin1(fp * 2) + pink * 0.35 * pulse;
            const thumpSig = wh.flatBp.bp(thumpExc) * 1.15;
            const slapSig = wh.flatSlapBp.bp(white * 0.55 * pulse + pink * 0.45 * pulse) * 0.72;
            chThump += thumpSig * gFlat;
            sig += slapSig * gFlat;
          }
          if (gLock > 1e-6) {
            const throb = 0.72 + 0.28 * sin1(wh.flatPh);
            const lk = wh.lockBp.bp(white * 0.6 + pink * 0.4) * throb;
            sig += lk * gLock;
            revAdd += lk * gLock * 0.35;
          }
          if (gSpin > 1e-6) {
            sig += wh.scrubBp.bp(white) * (0.75 + 0.25 * sin1(wh.flatPh * 1.9)) * gSpin;
          }
          if (gKerb > 1e-6) {
            wh.kerbPh += wh._toothInc;
            if (wh.kerbPh >= 1) wh.kerbPh -= 1;
            const p = wh.kerbPh;
            const tooth = (1 - 2 * p) * 0.52 + sin1(p) * 0.46 + 0.34 * sin1(p * 2) + 0.18 * sin1(p * 3);
            const pulse = p < 0.18 ? (1 - p / 0.18) : 0;
            const kSig = wh.kerbBp.bp(tooth * 0.75 + pink * 0.35 * pulse) * 0.78
                       + wh.kerbSmack.bp(white * pulse) * 0.45;
            sig += kSig * gKerb;
            revAdd += kSig * gKerb * 0.22;
          }
          if (gSurf > 1e-6) {
            const grain = wh._surfCode === SURF.GRAVEL ? (0.55 + 0.75 * Math.abs(pink)) : 1.0;
            sig += wh.surfHp.hp(wh.surfBp.bp(white * 0.65 + pink * 0.35)) * grain * gSurf;
          }

          sumL += (sig + chThump) * wh.pL;
          sumR += (sig + chThump) * wh.pR;
        }

        // Titanium plank scrape
        const gPlank = this.gPlank.next();
        if (gPlank > 1e-6) {
          this.plankChatter += chatterInc;
          if (this.plankChatter >= 1) this.plankChatter -= 1;
          const chat = 0.50 + 0.50 * sin1(this.plankChatter);
          const n1 = this.plankRng.white();
          const n2 = this.plankRng.white();
          const pCore = this.plankBp1.bp(n1) * 0.65
                      + this.plankBp2.bp(n2) * 0.55
                      + this.plankRing.bp(n1 * (0.4 + 0.6 * chat)) * 0.48
                      + this.plankFloor.bp(n1) * 0.55;
          sumL += pCore * gPlank * (0.85 + 0.15 * chat);
          sumR += (pCore * 0.85 + this.plankBp2.bp(n1) * 0.22) * gPlank;
          revAdd += pCore * gPlank * 0.45;
        }

        // Low-speed carbon brake squeal
        const gBrake = this.gBrake.next();
        if (gBrake > 1e-6) {
          this.brakePh1 += brkInc1;
          this.brakePh2 += brkInc2;
          this.brakeModPh += brkModInc;
          if (this.brakePh1 >= 1) this.brakePh1 -= 1;
          if (this.brakePh2 >= 1) this.brakePh2 -= 1;
          if (this.brakeModPh >= 1) this.brakeModPh -= 1;
          const bMod = 0.70 + 0.30 * sin1(this.brakeModPh);
          const bNoise = this.brakeRng.white();
          const bSig = (sin1(this.brakePh1) * 0.38 + sin1(this.brakePh2) * 0.24
                      + this.brakeBp1.bp(bNoise) * 0.48 + this.brakeBp2.bp(bNoise) * 0.32) * bMod * gBrake;
          sumL += bSig * 0.96;
          sumR += bSig * 1.04;
          revAdd += bSig * 0.30;
        }

        // Helmet exterior LP for tyres/brakes, plus wind & chassis-borne thumps
        let extL = this.camLpL.lp(sumL);
        let extR = this.camLpR.lp(sumR);

        const gWind = this.gWind.next();
        const gBuf = this.gBuffet.next();
        if (gWind > 1e-6 || gBuf > 1e-6) {
          const pL = this.windPinkL.next();
          const pR = this.windPinkR.next();
          if (gWind > 1e-6) {
            extL += (this.windLpL.lp(pL) * 0.85 + this.windWhistleL.bp(pL) * 0.22) * gWind;
            extR += (this.windLpR.lp(pR) * 0.85 + this.windWhistleR.bp(pR) * 0.22) * gWind;
          }
          if (gBuf > 1e-6) {
            this.bufPh1 += bufInc1;
            this.bufPh2 += bufInc2;
            if (this.bufPh1 >= 1) this.bufPh1 -= 1;
            if (this.bufPh2 >= 1) this.bufPh2 -= 1;
            const modL = 0.45 + 0.55 * sin1(this.bufPh1) * sin1(this.bufPh2 + 0.25);
            const modR = 0.45 + 0.55 * sin1(this.bufPh1 + 0.28) * sin1(this.bufPh2);
            extL += this.buffetBpL.bp(pL) * modL * gBuf;
            extR += this.buffetBpR.bp(pR) * modR * gBuf;
          }
        }

        // Gravel floor pings
        for (let k = 0; k < N_PINGS; k++) {
          if (!this.pingActive[k]) continue;
          const e = this.pingEnv[k];
          if (e < 1e-4) { this.pingActive[k] = 0; continue; }
          this.pingPh[k] += this.pingInc[k];
          const s = sin1(this.pingPh[k]) * e;
          this.pingEnv[k] = e * this.pingDec[k];
          extL += s * this.pingPL[k];
          extR += s * this.pingPR[k];
        }

        // Wheelbase-delayed suspension thumps
        for (let k = 0; k < N_THUMPS; k++) {
          if (!this.thumpActive[k]) continue;
          if (this.thumpDelay[k] > 0) { this.thumpDelay[k]--; continue; }
          const e = this.thumpEnv[k];
          if (e < 5e-4) { this.thumpActive[k] = 0; continue; }
          const hz = this.thumpHz[k] * (0.48 + 0.52 * e);
          this.thumpPh[k] += hz * invSr;
          const s = sin1(this.thumpPh[k]) * e * this.thumpAmp[k] * wSusp;
          this.thumpEnv[k] = e * this.thumpDec[k];
          extL += s * this.thumpPL[k];
          extR += s * this.thumpPR[k];
        }

        outL[i] += extL;
        outR[i] += extR;
        revSend[i] += revAdd;
      }
    }
  }

  K.ChassisAudio = ChassisAudio;
}
