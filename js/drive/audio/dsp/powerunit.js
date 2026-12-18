// Synthesised 2026-regulation 1.6L 90-degree V6 turbo-hybrid power unit.
//
// Acoustic architecture:
//   1. Six-cylinder even-firing combustion generator (120 deg crank spacing, firing order 1-4-2-5-3-6,
//      alternating left bank [0,1,2] and right bank [3,4,5]). Primary firing rate is 3rd crank order
//      (f = 3 * RPM / 60 = 200 Hz at 4,000 RPM idle up to 750 Hz at 15,000 RPM), with natural 1.5x
//      bank-pair sub-harmonics and crisp 6x, 9x, 12x, 15x, 18x harmonics.
//   2. Zero-mean / RPM-tracked high-passed combustion injection prevents sub-fundamental mud and
//      keeps the 1.6L V6 lean and taut below the 1.5x bank order.
//   3. Dual equal-length Inconel 3-into-1 bank headers feeding a central single-turbo collector
//      waveguide, turbine acoustic damping path, 2026 mechanical wastegate bypass (no MGU-H),
//      central tailpipe with shock-wave steepening, and open-mouth metallic radiation.
//   4. Separate on-throttle (loaded combustion, open carbon airbox intake, boost/wastegate bark)
//      vs off-throttle (fuel-cut hollow pumping resonance + overrun cylinder-cut crackle & pops).
//   5. 2026 turbocharger shaft with spool lag, narrowband compressor whistle, pressurized air rush,
//      and lift-off wastegate/compressor flutter.
//   6. 350 kW MGU-K electric motor whine (deploy pitch-tracked whine on throttle/overtake and
//      regenerative harvest whine on braking/overrun).
//   7. Straight-cut 8-speed seamless gearbox whine tracked by road speed and gear ratio, with
//      ~42 ms upshift ignition cuts, mechanical actuator clacks, and downshift rev-match blips.
//   8. High-rate rev limiter (~26 Hz) and staccato pit speed limiter (~14.5 Hz) cylinder-cut stutter,
//      plus choppy 4,000 RPM idle.
//   9. Smoothly cross-faded perspective mixer (chase, cockpit helmet, T-cam onboard, nose) matched
//      in integrated loudness so camera switches stay balanced.
//
// Packaging rule: see kernel.js.

export function definePowerUnit(K) {
  const {
    clamp, sat, lerp, smoothstep, coef, softClip, sin1,
    Rng, Pink, Wander, OnePole, Svf, DcBlock, Ramp, Delay, Ping, Burst,
  } = K;

  const CYL_COUNT = 6;
  const CYL_BANK = [0, 1, 0, 1, 0, 1]; // firing order 1-4-2-5-3-6 alternating L/R banks
  const CYL_GAIN = [1.025, 0.975, 1.015, 0.970, 1.030, 0.985];
  const CYL_PHASE_TRIM = [0.000, 0.0012, -0.0010, 0.0007, -0.0013, 0.0004];
  const GEAR_MESH = [1.46, 1.33, 1.22, 1.14, 1.07, 1.01, 0.96, 0.91];

  // Camera perspective mix presets: [chase, cockpit, tcam, nose]
  // Loudness-matched across views; cockpit attenuates raw exhaust treble via helmet LP while
  // lifting intake airbox, MGU-K, straight-cut gearbox, and tight body-borne chassis resonance.
  // Fields: [tailpipe, body, intake, turbo, mguk, gearbox, mech, helmetHz, helmetRes, stereoW, reverbSend]
  const PERSPECTIVES = [
    /* 0 chase   */ [1.00, 0.24, 0.26, 0.56, 0.36, 0.24, 0.54, 17500, 0.00, 0.72, 1.00],
    /* 1 cockpit */ [0.46, 0.62, 0.92, 0.58, 0.96, 1.02, 1.05,  2450, 0.32, 0.42, 0.44],
    /* 2 tcam    */ [0.76, 0.36, 0.94, 0.94, 0.88, 0.84, 0.88, 12200, 0.08, 0.62, 0.78],
    /* 3 nose    */ [0.58, 0.22, 0.38, 0.42, 0.44, 0.34, 0.56,  8600, 0.04, 0.68, 0.85],
  ];

  class PowerUnit {
    constructor(sr, seed = 101) {
      this.sr = sr;
      this.rng = new Rng(seed);
      this.pink = new Pink(seed + 7);
      this.pink2 = new Pink(seed + 23);

      const tickRate = sr / K.CHUNK;
      this.wIdle = new Wander(seed + 31, Math.round(tickRate * 0.22), -1, 1);
      this.wTurb = new Wander(seed + 41, Math.round(tickRate * 0.35), -1, 1);

      this.crankPhase = 0;
      this.cylSlow = new Float32Array(CYL_COUNT);
      this.cylFast = new Float32Array(CYL_COUNT);
      this.cylPumpS = new Float32Array(CYL_COUNT);
      this.cylPumpF = new Float32Array(CYL_COUNT);
      this.cylJitter = new Float32Array(CYL_COUNT);
      for (let c = 0; c < CYL_COUNT; c++) {
        this.cylJitter[c] = (this.rng.float() - 0.5) * 0.003;
      }

      this.inSlow = 0;
      this.inFast = 0;

      const maxDelay = Math.ceil(sr * 0.012);
      this.headerL = new Delay(maxDelay);
      this.headerR = new Delay(maxDelay);
      this.tailpipe = new Delay(maxDelay);
      this.intakePipe = new Delay(maxDelay);
      this.stereoDelay = new Delay(Math.ceil(sr * 0.004));

      // Exhaust filters (including RPM-tracking sub-fundamental high-pass to keep 1.6L V6 taut!).
      this.bankHpL = new OnePole();
      this.bankHpR = new OnePole();
      this.hdrLpL = new OnePole();
      this.hdrLpR = new OnePole();
      this.turbineLp = new OnePole();
      this.wastegateHp = new OnePole();
      this.wastegateLp = new OnePole();
      this.tailLp = new OnePole();
      this.mouthHp = new Svf();
      this.mouthRes1 = new Svf();
      this.mouthRes2 = new Svf();
      this.mouthRes3 = new Svf();
      this.tailDc = new DcBlock(sr, 28);
      this.bodyBp = new Svf();
      this.bodyHp = new OnePole();

      // Combustion flow turbulence & overrun crackle/pops.
      this.blowBp = new Svf();
      this.popSlow = 0;
      this.popFast = 0;
      this.popBp = new Svf();
      this.popCd = 0;
      this.crackleCd = 0;

      // Intake carbon airbox & plenum.
      this.airboxRes = new Svf();
      this.airboxRes2 = new Svf();
      this.throttleLp = new OnePole();
      this.intakeHp = new OnePole();

      // Turbocharger whistle, boost air rush & lift-off wastegate flutter.
      this.turboShaft = 0.12;
      this.turboPhase = 0;
      this.turboBp1 = new Svf();
      this.turboBp2 = new Svf();
      this.rushBp = new Svf();
      this.flutterEnv = 0;
      this.flutterPhase = 0;
      this.flutterBp = new Svf();

      // 2026 350 kW MGU-K electric motor whine.
      this.mgukPhase1 = 0;
      this.mgukPhase2 = 0;
      this.mgukPhase3 = 0;
      this.mgukBp = new Svf();
      this.mgukHarvBp = new Svf();

      // 8-speed straight-cut gearbox whine.
      this.gearPhase1 = 0;
      this.gearPhase2 = 0;
      this.gearBp = new Svf();

      // Mechanical shift transients.
      this.mechPings = [new Ping(), new Ping()];
      this.mechBursts = [new Burst(seed + 61), new Burst(seed + 71)];
      this.mechIdx = 0;

      // Cockpit helmet acoustic filter & warm enclosed cavity resonance.
      this.helmetLpL = new OnePole();
      this.helmetLpR = new OnePole();
      this.helmetLp2L = new OnePole();
      this.helmetLp2R = new OnePole();
      this.helmetCavL = new Svf();
      this.helmetCavR = new Svf();

      // Dynamic trackers.
      this.rpmSmooth = 4000;
      this.thrSmooth = 0;
      this.loadSmooth = 0.12;
      this.prevThr = 0;
      this.liftTimer = 0;
      this.cutTimer = 0;
      this.cutDepth = 0;
      this.reIgnTimer = 0;
      this.blipTimer = 0;
      this.blipDur = 0.075;
      this.limPhase = 0;
      this.pitLimPhase = 0;

      this.persp = Float32Array.from(PERSPECTIVES[0]);

      this.gTail = new Ramp(0);
      this.gBody = new Ramp(0);
      this.gIntake = new Ramp(0);
      this.gTurbo = new Ramp(0);
      this.gMguk = new Ramp(0);
      this.gGear = new Ramp(0);
      this.gMech = new Ramp(0);
      this.gMaster = new Ramp(0);
      this.gRevSend = new Ramp(0);

      this.kRpm = coef(0.016, tickRate);
      this.kThr = coef(0.018, tickRate);
      this.kLoad = coef(0.028, tickRate);
      this.kPersp = coef(0.085, tickRate);
      this.kTurboUp = coef(0.26, tickRate);
      this.kTurboDn = coef(0.52, tickRate);
    }

    triggerShift(dir, rpmNorm = 0.85, load = 0.8) {
      const sr = this.sr;
      const i = this.mechIdx;
      this.mechIdx = (this.mechIdx + 1) & 1;
      if (dir > 0) {
        this.cutTimer = 0.042;
        this.cutDepth = 0.80 + 0.15 * sat(load);
        this.reIgnTimer = 0.068;
        this.mechPings[i].start(460 + 140 * rpmNorm, 175, 0.036, 0.28, sr, 0, 0.0005);
        this.mechBursts[i].start(1650 + 500 * rpmNorm, 2.2, 0.024, 0.22, sr, 0, 0.0004);
      } else if (dir < 0) {
        this.blipDur = 0.078;
        this.blipTimer = this.blipDur;
        this.mechPings[i].start(320 + 95 * rpmNorm, 130, 0.044, 0.30, sr, 0, 0.0006);
        this.mechBursts[i].start(1250 + 380 * rpmNorm, 1.9, 0.030, 0.24, sr, 0, 0.0005);
        this.popSlow += 0.58 * (0.5 + 0.5 * rpmNorm);
        this.popFast += 0.58 * (0.5 + 0.5 * rpmNorm);
      }
    }

    reset() {
      this.headerL.clear();
      this.headerR.clear();
      this.tailpipe.clear();
      this.intakePipe.clear();
      this.stereoDelay.clear();
      this.cylSlow.fill(0); this.cylFast.fill(0);
      this.cylPumpS.fill(0); this.cylPumpF.fill(0);
      this.inSlow = 0; this.inFast = 0;
      this.popSlow = 0; this.popFast = 0;
      this.flutterEnv = 0;
      this.liftTimer = 0; this.cutTimer = 0; this.blipTimer = 0;
    }

    render(ctl, outL, outR, revSend, n) {
      const P = K.P;
      const sr = this.sr;
      const dt = n / sr;

      const gate = sat(ctl[P.ENGINE_LEVEL]);
      if (this.gMaster.silent(gate)) {
        this.gMaster.v = 0;
        return;
      }

      // ---- 1. Smooth control state
      const rawRpm = clamp(ctl[P.RPM] || 4000, 2600, 15800);
      const rawThr = sat(ctl[P.THROTTLE]);
      const rawLoad = sat(ctl[P.LOAD]);
      const gear = ctl[P.GEAR] | 0;
      const speed = Math.max(0, ctl[P.SPEED]);
      const brake = sat(ctl[P.BRAKE]);
      const deploy = sat(ctl[P.DEPLOY]);
      const harvest = sat(ctl[P.HARVEST]);
      const overtake = sat(ctl[P.OVERTAKE]);
      const revLim = sat(ctl[P.REV_LIMITER]);
      const pitLim = sat(ctl[P.PIT_LIMITER]);
      const cam = clamp(ctl[P.CAMERA] | 0, 0, 3);

      this.rpmSmooth += (rawRpm - this.rpmSmooth) * this.kRpm;
      this.thrSmooth += (rawThr - this.thrSmooth) * this.kThr;
      this.loadSmooth += (rawLoad - this.loadSmooth) * this.kLoad;

      const rpmNorm = sat((this.rpmSmooth - 4000) / 9200);
      const idleAmt = 1 - smoothstep(4150, 5600, this.rpmSmooth);
      const idleWob = this.wIdle.tick();
      const turbWob = this.wTurb.tick();

      const targetPersp = PERSPECTIVES[cam];
      const kp = this.kPersp;
      for (let k = 0; k < 11; k++) {
        this.persp[k] += (targetPersp[k] - this.persp[k]) * kp;
      }

      // ---- 2. Transients: lift-off, upshift cut, downshift blip, limiters
      const dThr = rawThr - this.prevThr;
      this.prevThr = rawThr;

      if (dThr < -0.14 && this.rpmSmooth > 6500 && this.cutTimer <= 0) {
        this.liftTimer = Math.max(this.liftTimer, 0.62 + 0.38 * rpmNorm);
        if (this.turboShaft > 0.34) {
          this.flutterEnv = Math.max(this.flutterEnv, clamp((this.turboShaft - 0.28) * 1.65, 0.35, 1.0));
        }
      }
      if (rawThr > 0.28) this.liftTimer = Math.max(0, this.liftTimer - dt * 5.0);
      else if (this.liftTimer > 0) this.liftTimer = Math.max(0, this.liftTimer - dt);

      let cutFactor = 1.0;
      if (this.cutTimer > 0) {
        this.cutTimer = Math.max(0, this.cutTimer - dt);
        cutFactor = 1.0 - this.cutDepth;
      }
      let reIgnBoost = 0;
      if (this.reIgnTimer > 0) {
        const prev = this.reIgnTimer;
        this.reIgnTimer = Math.max(0, this.reIgnTimer - dt);
        if (this.cutTimer <= 0 && prev > 0.005) {
          reIgnBoost = Math.min(0.28, 0.28 * (this.reIgnTimer / 0.028));
        }
      }

      let blipEnv = 0;
      if (this.blipTimer > 0) {
        this.blipTimer = Math.max(0, this.blipTimer - dt);
        blipEnv = Math.sin((1 - this.blipTimer / this.blipDur) * Math.PI);
      }

      const effThr = sat(Math.max(this.thrSmooth, blipEnv * 0.74));
      const effLoad = sat(Math.max(this.loadSmooth, effThr * (0.72 + 0.28 * rpmNorm), blipEnv * 0.80));
      const offThrottle = sat(1 - effThr * 4.5) * smoothstep(4800, 6600, this.rpmSmooth);

      let limiterMul = 1.0;
      let isLimiting = false;
      if (pitLim > 0.5) {
        isLimiting = true;
        this.pitLimPhase = (this.pitLimPhase + 15.2 * dt) % 1;
        // Flat, staccato F1 pit-lane speed-limiter cut: sharp alternating bank cut + crisp re-fire edge
        limiterMul = this.pitLimPhase < 0.54 ? 0.08 : 1.16;
      } else if (revLim > 0.5 || this.rpmSmooth > 14650) {
        isLimiting = true;
        this.limPhase = (this.limPhase + 25.5 * dt) % 1;
        limiterMul = this.limPhase < 0.44 ? 0.12 : 1.08;
      }
      const ignitionMul = cutFactor * limiterMul;

      // ---- 3. 2026 Turbocharger shaft & mechanical wastegate
      const boostDemand = sat(0.10 + 0.90 * Math.pow(effThr, 0.85) * (0.28 + 0.72 * rpmNorm) + 0.14 * overtake);
      this.turboShaft += (boostDemand - this.turboShaft) * (boostDemand > this.turboShaft ? this.kTurboUp : this.kTurboDn);
      const boost = this.turboShaft;
      const wgOpen = smoothstep(0.42, 0.90, boost * (0.35 + 0.65 * effThr) + 0.12 * overtake);

      // ---- 4. Constant-crank-angle blow-down pulse parameters
      const rpmInst = this.rpmSmooth + idleAmt * (idleWob * 32) + blipEnv * 620;
      const fCycle = rpmInst / 120; // 720 deg cycle Hz -> f_fire = 6 * fCycle = 3 * RPM / 60
      const fFire = fCycle * 6;
      const phaseInc = fCycle / sr;
      const cycleSec = 1 / Math.max(15, fCycle);

      // Tighter blow-down pulses give crisp 3x, 6x, 9x, 12x, 15x harmonic sheen typical of 1.6L F1 V6.
      const slowAngle = lerp(0.115, 0.068, effLoad);
      const fastAngle = lerp(0.020, 0.0085, effLoad);
      const tauSlow = clamp(cycleSec * slowAngle, 0.00026, 0.0034);
      const tauFast = clamp(cycleSec * fastAngle, 0.000046, 0.00072);
      const decSlow = Math.exp(-1 / (tauSlow * sr));
      const decFast = Math.exp(-1 / (tauFast * sr));

      // Bipolar (band-shaped) off-throttle pumping pulse avoids DC/sub-bass bloat.
      const decPumpS = Math.exp(-1 / (clamp(cycleSec * 0.16, 0.00055, 0.0046) * sr));
      const decPumpF = Math.exp(-1 / (clamp(cycleSec * 0.048, 0.00018, 0.0014) * sr));
      const decPopSlow = Math.exp(-1 / (0.0020 * sr));
      const decPopFast = Math.exp(-1 / (0.00020 * sr));
      const decInSlow = Math.exp(-1 / (clamp(cycleSec * 0.11, 0.00038, 0.0032) * sr));
      const decInFast = Math.exp(-1 / (clamp(cycleSec * 0.026, 0.00009, 0.00080) * sr));

      // ---- 5. Exhaust waveguide & acoustic filters
      const gasSpeed = 520 + 180 * rpmNorm + 160 * effLoad;
      const dHdrL = clamp((0.45 / gasSpeed) * sr, 8, 220);
      const dHdrR = clamp((0.49 / gasSpeed) * sr, 8, 220);
      const dTail = clamp((0.82 / gasSpeed) * sr, 14, 340);
      const dIntake = clamp((0.26 / 346) * sr, 10, 140);

      // RPM-tracked bank high-pass just below 1.5x bank order keeps low-end laser tight (no sub-200 Hz mud!).
      const subCut = clamp(fFire * 0.40, 88, 250);
      this.bankHpL.set(subCut, sr);
      this.bankHpR.set(subCut * 1.04, sr);

      const hdrCut = 2600 + 3200 * effLoad + 1400 * rpmNorm;
      this.hdrLpL.set(hdrCut, sr);
      this.hdrLpR.set(hdrCut * 0.94, sr);
      this.turbineLp.set(1450 + 1700 * effLoad + 650 * rpmNorm, sr);
      this.wastegateHp.set(950, sr);
      this.wastegateLp.set(5600 + 2200 * rpmNorm, sr);
      this.tailLp.set(4400 + 3800 * effLoad + 1600 * rpmNorm, sr);
      // 2-pole mouth radiation HP removes residual DC/sub-1.5x rumble while preserving punchy 1.5x/3x.
      this.mouthHp.set(clamp(fFire * 0.40, 82, 250), 0.72, sr);
      // Three Inconel exhaust formants (mid bark + raspy upper-mid + 2026 bright tailpipe edge).
      this.mouthRes1.set(740 + 520 * rpmNorm + 220 * effLoad, 1.9, sr);
      this.mouthRes2.set(1750 + 1150 * rpmNorm + 450 * effLoad, 2.2, sr);
      this.mouthRes3.set(3200 + 1400 * rpmNorm, 2.0, sr);
      // Tight, focused chassis/monocoque vibration band (140..280 Hz, NOT broadband sub-100 Hz fog!).
      this.bodyBp.set(165 + 115 * rpmNorm + 45 * effLoad, 1.55, sr);
      this.bodyHp.set(92, sr);
      this.blowBp.set(1150 + 2800 * rpmNorm + 1000 * effLoad, 1.25, sr);
      this.popBp.set(880 + 720 * rpmNorm, 1.2, sr);

      // Intake carbon airbox resonances & throttle butterfly LP.
      this.airboxRes.set(380 + 290 * rpmNorm + 100 * effThr, 2.3, sr);
      this.airboxRes2.set(1120 + 760 * rpmNorm, 1.8, sr);
      this.throttleLp.set(280 + 4200 * Math.pow(effThr, 0.70) + 520 * rpmNorm, sr);
      this.intakeHp.set(120 + 60 * rpmNorm, sr);

      // Turbocharger whistle, boost air rush & lift-off flutter.
      const turboHz = 2250 + 5400 * Math.pow(boost, 0.88) + 220 * turbWob;
      this.turboBp1.set(turboHz, 9.5, sr);
      this.turboBp2.set(Math.min(sr * 0.42, turboHz * 1.52), 7.5, sr);
      this.rushBp.set(1850 + 2600 * boost, 1.15, sr);
      this.flutterBp.set(1950 + 1600 * boost, 2.8, sr);
      const turboInc = turboHz / sr;

      // 2026 MGU-K electric motor whine.
      const mgukBaseHz = clamp(rpmInst * 0.232, 650, 3800);
      const mgukInc1 = mgukBaseHz / sr;
      const mgukInc2 = Math.min(sr * 0.44, mgukBaseHz * 1.5) / sr;
      const mgukInc3 = Math.min(sr * 0.44, mgukBaseHz * 2.0) / sr;
      this.mgukBp.set(mgukBaseHz * 1.18, 2.2, sr);
      this.mgukHarvBp.set(mgukBaseHz * 1.48, 2.8, sr);

      // Straight-cut 8-speed gearbox whine.
      const gIdx = clamp(Math.abs(gear) - 1, 0, 7);
      const gearMul = gear < 0 ? 1.62 : GEAR_MESH[gIdx];
      const gearHz = clamp((195 + speed * 25.5) * gearMul, 160, 4200);
      const gearInc1 = gearHz / sr;
      const gearInc2 = Math.min(sr * 0.44, gearHz * 2.0) / sr;
      this.gearBp.set(gearHz * 1.12, 3.0, sr);

      // Cockpit helmet acoustic 2-stage low-pass + warm enclosed cavity resonance.
      const helmetHz = this.persp[7];
      const helmetRes = this.persp[8];
      this.helmetLpL.set(helmetHz, sr);
      this.helmetLpR.set(helmetHz, sr);
      this.helmetLp2L.set(Math.min(sr * 0.45, helmetHz * 1.35), sr);
      this.helmetLp2R.set(Math.min(sr * 0.45, helmetHz * 1.35), sr);
      this.helmetCavL.set(440, 1.3, sr);
      this.helmetCavR.set(440, 1.3, sr);

      // ---- 6. Overrun crackle & limiter pop scheduling
      if (this.popCd > 0) this.popCd -= dt;
      if (this.crackleCd > 0) this.crackleCd -= dt;
      const crackleZone = (this.liftTimer > 0.02 || (offThrottle > 0.42 && this.rpmSmooth > 6000)) && this.cutTimer <= 0;
      if (crackleZone && this.crackleCd <= 0) {
        const rate = this.liftTimer > 0.02 ? 32 + 20 * rpmNorm : 16 + 14 * rpmNorm;
        if (this.rng.chance(clamp(rate * dt, 0.03, 0.72))) {
          const strength = (this.liftTimer > 0.02 ? 0.85 : 0.40) * (0.45 + 0.55 * this.rng.float()) * (0.45 + 0.55 * rpmNorm);
          this.popSlow += strength;
          this.popFast += strength;
          this.crackleCd = 0.014 + this.rng.float() * 0.036;
        }
      }
      if (isLimiting && limiterMul < 0.5 && this.popCd <= 0 && this.rng.chance(0.42)) {
        const strength = (pitLim > 0.5 ? 0.52 : 0.65) * (0.5 + 0.5 * this.rng.float());
        this.popSlow += strength;
        this.popFast += strength;
        this.popCd = 0.038 + this.rng.float() * 0.048;
      }

      // ---- 7. Calibrated subsystem mix gains (targeting -16 LUFS hot lap, loudness-matched cameras)
      const p = this.persp;
      const powerScale = (0.34 + 0.42 * effLoad + 0.28 * rpmNorm) * (1 + reIgnBoost);
      const offScale = offThrottle * (0.40 + 0.30 * rpmNorm);

      const mgukDeployLvl = sat(deploy * (0.55 + 0.45 * effThr) + overtake * 0.35) * smoothstep(2, 12, speed + effThr * 15);
      const mgukHarvestLvl = sat(harvest + (offThrottle * (0.30 + 0.70 * brake))) * smoothstep(6, 22, speed);
      const mgukTotal = Math.max(mgukDeployLvl * 0.95, mgukHarvestLvl * 1.15);

      const gearTorque = Math.max(effLoad, offThrottle * (0.55 + 0.45 * brake));
      const gearLvl = (gear !== 0 ? 1 : 0.08) * smoothstep(3, 28, speed) * (0.26 + 0.74 * gearTorque);
      const turboLvl = (0.14 + 0.86 * Math.pow(boost, 1.35)) * (0.35 + 0.65 * effThr) + this.flutterEnv * 1.15;

      this.gTail.aim(0.32 * powerScale * p[0], n);
      this.gBody.aim(0.18 * (0.45 + 0.55 * effLoad + 0.20 * offThrottle) * p[1], n);
      this.gIntake.aim(0.24 * (0.14 + 0.86 * effThr) * (0.35 + 0.65 * rpmNorm) * p[2], n);
      this.gTurbo.aim(0.105 * turboLvl * p[3], n);
      this.gMguk.aim(0.092 * mgukTotal * p[4], n);
      this.gGear.aim(0.092 * gearLvl * p[5], n);
      this.gMech.aim(0.28 * p[6], n);
      this.gMaster.aim(gate, n);
      this.gRevSend.aim(0.30 * p[10], n);

      const fireAmpBase = (0.24 + 0.76 * effLoad) * ignitionMul * (1 + reIgnBoost);
      const pumpAmpBase = offScale * 0.68 + idleAmt * 0.22;
      const shockAmt = 0.20 + 0.46 * effLoad * (0.4 + 0.6 * rpmNorm);
      const hdrFb = 0.24 + 0.12 * effLoad;
      const tailFb = 0.18 + 0.08 * rpmNorm;
      const wgMix = wgOpen * (0.44 + 0.36 * effLoad);
      const turbMix = 1.0 - wgMix * 0.30;
      const stereoW = p[9];
      const stereoTap = Math.max(4, Math.round(sr * 0.00055));
      const jitterAmt = lerp(0.0014, 0.0072, idleAmt);
      const cylVarAmt = lerp(0.024, 0.11, idleAmt);
      const blowMix = 0.10 + 0.22 * effLoad + 0.10 * wgOpen;
      const flutterDecay = Math.exp(-1 / (0.19 * sr));
      const flutterInc = (24 + 12 * boost) / sr;
      const harvBlend = mgukHarvestLvl > mgukDeployLvl ? sat(mgukHarvestLvl / (mgukTotal + 1e-4)) : 0;
      const invNormPulse = 1 / Math.max(0.10, decSlow - decFast);
      const invNormPump = 1 / Math.max(0.12, decPumpS - decPumpF);

      // ---- 8. Sample-accurate synthesis loop
      for (let i = 0; i < n; i++) {
        const prevPhase = this.crankPhase;
        let nextPhase = prevPhase + phaseInc;
        const wrapped = nextPhase >= 1;
        if (wrapped) nextPhase -= 1;
        this.crankPhase = nextPhase;

        let bank0 = 0;
        let bank1 = 0;
        let totalFlow = 0;

        for (let c = 0; c < CYL_COUNT; c++) {
          let slot = c / CYL_COUNT + CYL_PHASE_TRIM[c] + this.cylJitter[c];
          if (slot < 0) slot += 1;
          else if (slot >= 1) slot -= 1;

          let fired = false;
          let frac = 0;
          if (!wrapped) {
            if (prevPhase <= slot && nextPhase > slot) {
              fired = true;
              frac = (nextPhase - slot) / phaseInc;
            }
          } else {
            if (slot >= prevPhase) {
              fired = true;
              frac = (1 - slot + nextPhase) / phaseInc;
            } else if (slot < nextPhase) {
              fired = true;
              frac = (nextPhase - slot) / phaseInc;
            }
          }

          if (fired) {
            this.cylJitter[c] = (this.rng.float() - 0.5) * jitterAmt;
            const cylCut = (pitLim > 0.5 && (c & 1) === 1 && this.pitLimPhase < 0.52) ? 0.06 : 1.0;
            const cVar = CYL_GAIN[c] * (1 + (this.rng.float() - 0.5) * cylVarAmt);
            const amp = fireAmpBase * cVar * cylCut;
            this.cylSlow[c] += amp * Math.pow(decSlow, frac);
            this.cylFast[c] += amp * Math.pow(decFast, frac);

            const pAmp = pumpAmpBase * cVar * (CYL_BANK[c] === 0 ? 1.15 : 0.85);
            this.cylPumpS[c] += pAmp * Math.pow(decPumpS, frac);
            this.cylPumpF[c] += pAmp * Math.pow(decPumpF, frac);

            const iAmp = (0.35 + 0.65 * effThr) * cVar * (CYL_BANK[c] === 0 ? 1.08 : 0.92);
            this.inSlow += iAmp * Math.pow(decInSlow, frac);
            this.inFast += iAmp * Math.pow(decInFast, frac);
          }

          this.cylSlow[c] *= decSlow;
          this.cylFast[c] *= decFast;
          this.cylPumpS[c] *= decPumpS;
          this.cylPumpF[c] *= decPumpF;

          const firePulse = (this.cylSlow[c] - this.cylFast[c]) * invNormPulse;
          const pumpPulse = (this.cylPumpS[c] - this.cylPumpF[c]) * invNormPump * 0.55;
          const cylSig = firePulse + pumpPulse;
          totalFlow += (firePulse > 0 ? firePulse : 0) + (pumpPulse > 0 ? pumpPulse * 0.35 : 0);

          if (CYL_BANK[c] === 0) bank0 += cylSig;
          else bank1 += cylSig;
        }

        // Remove unipolar DC/sub-fundamental offset immediately per bank so the 1.6L V6 stays clean & taut.
        const b0Clean = this.bankHpL.hp(bank0);
        const b1Clean = this.bankHpR.hp(bank1);

        // Overrun crackle / pop pulse shaped into crisp exhaust bark.
        this.popSlow *= decPopSlow;
        this.popFast *= decPopFast;
        const popSig = this.popBp.bp((this.popSlow - this.popFast) * 2.8);

        const nWhite = this.rng.white();
        const blowNoise = this.blowBp.bp(nWhite) * totalFlow * blowMix;

        // Dual 3-into-1 bank headers -> single turbo collector.
        const hLRet = this.hdrLpL.lp(this.headerL.read(dHdrL));
        const hRRet = this.hdrLpR.lp(this.headerR.read(dHdrR));
        this.headerL.write(b0Clean + blowNoise * 0.55 - hLRet * hdrFb);
        this.headerR.write(b1Clean + blowNoise * 0.45 - hRRet * hdrFb);

        const collector = (hLRet + hRRet) * 0.56 + (b0Clean + b1Clean) * 0.38 + popSig;

        // Turbine damping vs 2026 mechanical wastegate bright bypass.
        const postTurbine = this.turbineLp.lp(collector);
        const postWg = this.wastegateLp.lp(this.wastegateHp.hp(collector));
        const downpipe = postTurbine * turbMix + postWg * wgMix;

        // Tailpipe waveguide + asymmetric shock steepening.
        const tRet = this.tailLp.lp(this.tailpipe.read(dTail));
        this.tailpipe.write(downpipe - tRet * tailFb);
        const tailRaw = tRet * 0.58 + downpipe * 0.58;
        const tailShock = tailRaw + shockAmt * tailRaw * (tailRaw < 0 ? -tailRaw : tailRaw);
        const tailClean = this.tailDc.run(softClip(tailShock * 1.18));

        // Open tailpipe mouth 2-pole HP + three metallic Inconel resonances.
        const mouth0 = this.mouthHp.hp(tailClean);
        const mouth1 = this.mouthRes1.bell(mouth0, 1.48);
        const mouth2 = this.mouthRes2.bell(mouth1, 1.42);
        const tailOut = this.mouthRes3.bell(mouth2, 1.28);

        // Tight monocoque body-borne vibration (focused 110..260 Hz punch, not sub-bass mud).
        const bodyOut = this.bodyHp.hp(this.bodyBp.bp(collector * 1.15 + tailClean * 0.35));

        // Carbon airbox intake.
        this.inSlow *= decInSlow;
        this.inFast *= decInFast;
        const suction = (this.inSlow - this.inFast) * 1.9 + this.pink.next() * (0.12 + 0.28 * effThr);
        const iRet = this.intakePipe.read(dIntake) * 0.36;
        this.intakePipe.write(suction - iRet);
        const plenum = this.throttleLp.lp(this.intakeHp.hp(suction * 0.65 + iRet * 0.55));
        const intakeOut = this.airboxRes.bell(this.airboxRes2.bell(plenum, 1.38), 1.55);

        // Turbocharger whistle, boost rush & lift-off flutter.
        this.turboPhase += turboInc;
        if (this.turboPhase >= 1) this.turboPhase -= 1;
        const nT = this.rng.white();
        const whistleNoise = this.turboBp1.bp(nT) * 1.35 + this.turboBp2.bp(nT) * 0.55;
        const whistleTone = sin1(this.turboPhase) * 0.14 * boost;
        const airRush = this.rushBp.bp(this.pink2.next()) * boost * effThr * 0.72;
        let flutter = 0;
        if (this.flutterEnv > 1e-4) {
          this.flutterPhase += flutterInc;
          if (this.flutterPhase >= 1) this.flutterPhase -= 1;
          const chop = 0.5 + 0.5 * sin1(this.flutterPhase);
          flutter = this.flutterBp.bp(nT) * chop * chop * this.flutterEnv * 1.85;
          this.flutterEnv *= flutterDecay;
        }
        const turboOut = whistleNoise * 0.64 + whistleTone + airRush + flutter;

        // 2026 MGU-K electric motor whine.
        this.mgukPhase1 += mgukInc1; if (this.mgukPhase1 >= 1) this.mgukPhase1 -= 1;
        this.mgukPhase2 += mgukInc2; if (this.mgukPhase2 >= 1) this.mgukPhase2 -= 1;
        this.mgukPhase3 += mgukInc3; if (this.mgukPhase3 >= 1) this.mgukPhase3 -= 1;
        const mDeploy = sin1(this.mgukPhase1) * 0.62 + sin1(this.mgukPhase2) * 0.24 + sin1(this.mgukPhase3) * 0.12;
        const mHarv = sin1(this.mgukPhase1) * 0.45 + sin1(this.mgukPhase2) * 0.42 + sin1(this.mgukPhase3) * 0.28;
        const mgukOut = this.mgukBp.bp(mDeploy) * (1 - harvBlend) * 1.35
          + this.mgukHarvBp.bp(mHarv) * harvBlend * 1.50;

        // Straight-cut 8-speed gearbox whine.
        this.gearPhase1 += gearInc1; if (this.gearPhase1 >= 1) this.gearPhase1 -= 1;
        this.gearPhase2 += gearInc2; if (this.gearPhase2 >= 1) this.gearPhase2 -= 1;
        const gearRaw = sin1(this.gearPhase1) * 0.64 + sin1(this.gearPhase2) * 0.30 + nWhite * 0.08;
        const gearOut = this.gearBp.bp(gearRaw) * 1.4;

        // Mechanical shift transients.
        let mechOut = 0;
        for (let m = 0; m < 2; m++) {
          if (this.mechPings[m].active) mechOut += this.mechPings[m].next();
          if (this.mechBursts[m].active) mechOut += this.mechBursts[m].next();
        }

        const gM = this.gMaster.next();
        const sTail = tailOut * this.gTail.next();
        const sBody = bodyOut * this.gBody.next();
        const sIntake = intakeOut * this.gIntake.next();
        const sTurbo = turboOut * this.gTurbo.next();
        const sMguk = mgukOut * this.gMguk.next();
        const sGear = gearOut * this.gGear.next();
        const sMech = mechOut * this.gMech.next();

        this.stereoDelay.write(sTail);
        const sTailD = this.stereoDelay.tap(stereoTap);
        const tailL = sTail * (1 - 0.28 * stereoW) + sTailD * (0.28 * stereoW);
        const tailR = sTailD * (1 - 0.28 * stereoW) + sTail * (0.28 * stereoW);

        // Apply helmet filter primarily to external tailpipe & high-frequency air, keeping
        // cockpit body/gearbox/MGU-K warm and cohesive inside the carbon helmet shell.
        let extL = tailL + sTurbo * 1.08;
        let extR = tailR + sTurbo * 0.92;
        if (helmetHz < 14500) {
          extL = this.helmetLp2L.lp(this.helmetLpL.lp(extL));
          extR = this.helmetLp2R.lp(this.helmetLpR.lp(extR));
        }

        let mixL = extL + sBody + sIntake + sMguk * 0.92 + sGear + sMech;
        let mixR = extR + sBody + sIntake + sMguk * 1.08 + sGear + sMech;
        if (helmetRes > 0.01) {
          const cavGain = 1 + helmetRes * 0.55;
          mixL = this.helmetCavL.bell(mixL, cavGain);
          mixR = this.helmetCavR.bell(mixR, cavGain);
        }

        outL[i] += mixL * gM;
        outR[i] += mixR * gM;
        revSend[i] += (sTail * 0.95 + sIntake * 0.25 + sTurbo * 0.35 + sMech * 0.2) * this.gRevSend.next() * gM;
      }
    }
  }

  K.PowerUnit = PowerUnit;
}
