// Weather & wet-road audio DSP: rain ambient bed, heavy downpour body, puddle plink chirps,
// halo/helmet visor & bodywork raindrop impacts, own-tyre & cars-ahead spray wash,
// wet-road tyre slip hiss (replacing dry squeal), standing-water splashes, and
// multi-lump distance-delayed close & distant thunder synced to lightning arrival.
//
// Packaging rule: see kernel.js (no external imports, pure factory function).

export function defineWeather(K) {
  const {
    clamp, sat, smoothstep,
    Rng, Pink, OnePole, Svf, Ramp, panL, panR, sin1,
  } = K;

  const N_PLINKS = 10;
  const N_DROPS = 6;
  const N_THUNDER = 3;
  const N_SPLASH = 3;

  class ThunderVoice {
    constructor(sr, seed) {
      this.sr = sr;
      this.rng = new Rng(seed);
      this.active = false;
      this.t = 0;
      this.dur = 3.5;
      this.pL = 0.707;
      this.pR = 0.707;
      this.gain = 0;
      this.crackGain = 0;
      this.crackEnv = 0;
      this.crackDec = Math.exp(-1 / (0.045 * sr));

      // Dual cascaded distance-attenuated LP + 22 Hz HP rumble path
      this.lp1 = new OnePole().set(1200, sr);
      this.lp2 = new OnePole().set(1200, sr);
      this.hp = new OnePole().set(22, sr);
      // Close lightning crack HP (2400 Hz)
      this.crackHp = new OnePole().set(2400, sr);
      this.crackBp = new Svf().set(1850, 1.2, sr);

      this.nLumps = 6;
      this.lumpT = new Float32Array(8);
      this.lumpW = new Float32Array(8);
      this.lumpA = new Float32Array(8);
    }

    reset() {
      this.active = false;
      this.lp1.reset(); this.lp2.reset(); this.hp.reset();
      this.crackHp.reset(); this.crackBp.reset();
    }

    trigger(dist, pan, intensity) {
      const d = clamp(dist || 600, 40, 8000);
      const inten = clamp(intensity || 0.85, 0.1, 1.0);
      this.active = true;
      this.t = 0;
      this.dur = clamp(2.6 + (d / 1800) * 2.4 + this.rng.float() * 1.1, 2.5, 6.2);

      // Distance attenuation: 1 / (1 + dist / 900)
      const atten = 1 / (1 + d / 900);
      this.gain = 0.56 * inten * atten;

      // Close snap/crack fades smoothly from 300 m to 1800 m
      const closeFactor = sat((1800 - d) / 1500);
      this.crackGain = 0.40 * inten * closeFactor * closeFactor;
      this.crackEnv = closeFactor > 0.01 ? 1.0 : 0.0;

      // Dual air-absorption LP: clamp(2600 * exp(-dist / 1400), 140, 2200) Hz
      const lpHz = clamp(2600 * Math.exp(-d / 1400), 140, 2200);
      this.lp1.set(lpHz, this.sr);
      this.lp2.set(lpHz * 1.08, this.sr);

      const p = clamp(pan || 0, -1, 1);
      this.pL = panL(p);
      this.pR = panR(p);

      // 5..8 staggered lumpy roll bursts across 2.5..6.0 s
      this.nLumps = 5 + this.rng.int(4);
      for (let k = 0; k < this.nLumps; k++) {
        const frac = k / this.nLumps;
        this.lumpT[k] = k === 0 ? 0.04 : (0.12 + frac * (this.dur - 0.85) + this.rng.float() * 0.25);
        this.lumpW[k] = 0.18 + this.rng.float() * 0.42 + frac * 0.28;
        this.lumpA[k] = (k === 0 ? 1.0 : (0.45 + 0.55 * this.rng.float())) * (1 - 0.45 * frac);
      }
    }
  }

  class WeatherAudio {
    constructor(sr, seed = 40401) {
      this.sr = sr;
      this.invSr = 1 / sr;
      this.rng = new Rng(seed);

      // Stereo ambient rain bed: HP 1700/1900 Hz + cover-damped LP (9500 - 5500*cover)
      this.rainRngL = new Rng(seed + 11);
      this.rainRngR = new Rng(seed + 12);
      this.rainHpL = new OnePole().set(1700, sr);
      this.rainHpR = new OnePole().set(1900, sr);
      this.rainLpL = new OnePole().set(9500, sr);
      this.rainLpR = new OnePole().set(9500, sr);
      this.swellPh = 0;

      // Heavy downpour pink-noise body around 650 Hz
      this.pourPinkL = new Pink(seed + 21);
      this.pourPinkR = new Pink(seed + 22);
      this.pourBpL = new Svf().set(650, 0.8, sr);
      this.pourBpR = new Svf().set(675, 0.8, sr);

      // Own-tyre spray wash + high-speed water-shear shimmer & wet tyre slip hiss
      this.sprayRngL = new Rng(seed + 31);
      this.sprayRngR = new Rng(seed + 32);
      this.sprayBpL = new Svf().set(3400, 0.6, sr);
      this.sprayBpR = new Svf().set(3550, 0.6, sr);
      this.sprayHiL = new Svf().set(6400, 0.85, sr);
      this.sprayHiR = new Svf().set(6680, 0.85, sr);
      this.wetSlipBpL = new Svf().set(5200, 0.6, sr);
      this.wetSlipBpR = new Svf().set(5320, 0.6, sr);

      // Rooster-tail spray from cars ahead (stereo panned toward spray source)
      this.aheadPink = new Pink(seed + 41);
      this.aheadBpH = new Svf().set(3200, 0.7, sr);
      this.aheadBpL = new Svf().set(920, 0.9, sr);

      this.gRain = new Ramp(0);
      this.gPour = new Ramp(0);
      this.gSpray = new Ramp(0);
      this.gSprayHi = new Ramp(0);
      this.gWetSlip = new Ramp(0);
      this.gAheadL = new Ramp(0);
      this.gAheadR = new Ramp(0);

      // 10-voice puddle plink chirp pool (1400..5200 Hz, 1.25x upward chirp, 8..30 ms)
      this.plActive = new Uint8Array(N_PLINKS);
      this.plPh = new Float32Array(N_PLINKS);
      this.plHz = new Float32Array(N_PLINKS);
      this.plHzEnd = new Float32Array(N_PLINKS);
      this.plT = new Float32Array(N_PLINKS);
      this.plDur = new Float32Array(N_PLINKS);
      this.plAmp = new Float32Array(N_PLINKS);
      this.plPL = new Float32Array(N_PLINKS);
      this.plPR = new Float32Array(N_PLINKS);
      this.plNext = 0;

      // 6-voice visor/halo/bodywork raindrop impact pool (BP 1700..4200 Hz, Q 2.2, 6..20 ms)
      this.drActive = new Uint8Array(N_DROPS);
      this.drBp = [];
      for (let i = 0; i < N_DROPS; i++) this.drBp.push(new Svf().set(2600, 2.2, sr));
      this.drEnv = new Float32Array(N_DROPS);
      this.drDec = new Float32Array(N_DROPS);
      this.drPL = new Float32Array(N_DROPS);
      this.drPR = new Float32Array(N_DROPS);
      this.drNext = 0;

      // 3-voice standing-water splash surge pool
      this.spActive = new Uint8Array(N_SPLASH);
      this.spT = new Float32Array(N_SPLASH);
      this.spDur = new Float32Array(N_SPLASH);
      this.spAmp = new Float32Array(N_SPLASH);
      this.spPL = new Float32Array(N_SPLASH);
      this.spPR = new Float32Array(N_SPLASH);
      this.spBp = [];
      this.spLow = [];
      for (let i = 0; i < N_SPLASH; i++) {
        this.spBp.push(new Svf().set(1200, 0.9, sr));
        this.spLow.push(new Svf().set(210, 1.1, sr));
      }
      this.spNext = 0;
      this.autoSplashCd = 0;

      // 3-voice thunder pool
      this.thunders = [];
      for (let i = 0; i < N_THUNDER; i++) this.thunders.push(new ThunderVoice(sr, seed + 501 + i * 37));
      this.thunderNext = 0;
    }

    reset() {
      this.rainHpL.reset(); this.rainHpR.reset(); this.rainLpL.reset(); this.rainLpR.reset();
      this.pourBpL.reset(); this.pourBpR.reset();
      this.sprayBpL.reset(); this.sprayBpR.reset();
      this.sprayHiL.reset(); this.sprayHiR.reset();
      this.wetSlipBpL.reset(); this.wetSlipBpR.reset();
      this.aheadBpH.reset(); this.aheadBpL.reset();
      this.gRain.v = 0; this.gPour.v = 0; this.gSpray.v = 0; this.gSprayHi.v = 0; this.gWetSlip.v = 0;
      this.gAheadL.v = 0; this.gAheadR.v = 0;
      this.plActive.fill(0);
      this.drActive.fill(0);
      this.spActive.fill(0);
      for (let i = 0; i < N_THUNDER; i++) this.thunders[i].reset();
      this.autoSplashCd = 0;
    }

    _spawnPlink(rain, cover) {
      const i = this.plNext;
      this.plNext = (i + 1) % N_PLINKS;
      const hz = 1400 + this.rng.float() * 3800;
      this.plActive[i] = 1;
      this.plPh[i] = 0;
      this.plHz[i] = hz;
      this.plHzEnd[i] = hz * 1.25;
      this.plT[i] = 0;
      this.plDur[i] = 0.008 + this.rng.float() * 0.022;
      this.plAmp[i] = (0.016 + 0.024 * this.rng.float()) * (0.5 + 0.5 * rain) * (1 - 0.65 * cover);
      const p = this.rng.white() * 0.85;
      this.plPL[i] = panL(p);
      this.plPR[i] = panR(p);
    }

    _spawnDrop(rain, camIdx, speed = 0) {
      const i = this.drNext;
      this.drNext = (i + 1) % N_DROPS;
      const spdBoost = 1 + 0.35 * sat(speed / 85);
      // In cockpit, alternate crisp polycarbonate helmet visor ticks (2400..5100 Hz) & carbon halo knocks (1100..1950 Hz)
      const isVisor = camIdx === 1 && this.rng.float() < 0.68;
      const hz = camIdx === 1
        ? (isVisor ? (2400 + this.rng.float() * 2700) : (1100 + this.rng.float() * 850))
        : (1700 + this.rng.float() * 2500);
      const q = isVisor ? 3.2 : (camIdx === 1 ? 2.6 : 2.1);
      this.drBp[i].set(hz, q, this.sr);
      this.drActive[i] = 1;
      const dur = isVisor ? (0.0045 + this.rng.float() * 0.009) : (0.006 + this.rng.float() * 0.014);
      // Cockpit helmet visor & onboard halo hear crisper, louder individual droplet strikes
      const camBoost = camIdx === 1 ? (isVisor ? 2.85 : 2.15) : (camIdx === 2 || camIdx === 3 ? 1.25 : 0.65);
      this.drEnv[i] = (0.046 + 0.058 * this.rng.float()) * (0.45 + 0.55 * rain) * camBoost * spdBoost;
      this.drDec[i] = Math.exp(-1 / (dur * 0.45 * this.sr));
      const panSpread = camIdx === 1 ? (isVisor ? 0.22 : 0.38) : 0.48;
      const p = this.rng.white() * panSpread;
      this.drPL[i] = panL(p);
      this.drPR[i] = panR(p);
    }

    _spawnSplash(strength, pan) {
      const i = this.spNext;
      this.spNext = (i + 1) % N_SPLASH;
      const str = clamp(strength || 0.65, 0.1, 1.0);
      this.spActive[i] = 1;
      this.spT[i] = 0;
      this.spDur[i] = 0.14 + 0.20 * str;
      this.spAmp[i] = 0.24 * str;
      const p = clamp(pan || 0, -0.85, 0.85);
      this.spPL[i] = panL(p);
      this.spPR[i] = panR(p);
    }

    handleEvent(code, a = 0, b = 0, c = 0) {
      const EV = K.EV;
      if (code === EV.THUNDER) {
        const idx = this.thunderNext;
        this.thunderNext = (idx + 1) % N_THUNDER;
        this.thunders[idx].trigger(a, b, c || 0.9);
      } else if (code === EV.SPLASH) {
        this._spawnSplash(a, b);
      }
    }

    render(ctl, outL, outR, revSend, n) {
      const P = K.P;
      const sr = this.sr;
      const invSr = this.invSr;
      const dtChunk = n * invSr;

      const rain = sat(ctl[P.RAIN]);
      const wet = sat(ctl[P.WET]);
      const puddle = sat(ctl[P.PUDDLE]);
      const cover = sat(Math.max(ctl[P.TUNNEL], ctl[P.UNDER_STAND]));
      const sprayAhead = sat(ctl[P.SPRAY_AHEAD]);
      const sprayPan = clamp(ctl[P.SPRAY_PAN], -1, 1);
      const speed = Math.max(0, ctl[P.SPEED]);
      const camIdx = clamp(ctl[P.CAMERA] | 0, 0, 3);
      const speed60 = sat(speed / 60);

      // Aggregate tyre slip & grounding from 4 wheels (or scalar fallback) for wet slip hiss
      let slipAvg = sat(ctl[P.SLIP]);
      let grounded = 1.0;
      if (ctl[P.WHEEL_TELEM] > 0.5) {
        let sAcc = 0;
        let gCnt = 0;
        for (let w = 0; w < 4; w++) {
          const o = P.WHEELS + w * P.WHEEL_STRIDE;
          const sLon = Math.abs(ctl[o + 0]);
          const sLat = Math.abs(ctl[o + 1]) * 3.0;
          const load = ctl[o + 2];
          if (load > 0.1) gCnt++;
          sAcc += Math.sqrt(sLon * sLon + sLat * sLat) * smoothstep(0.05, 0.3, load);
        }
        grounded = gCnt * 0.25;
        slipAvg = sat(sAcc * 0.38);
      }

      // ---- 1. Continuous rain & spray beds
      this.swellPh += 0.13 * dtChunk;
      if (this.swellPh >= 1) this.swellPh -= 1;
      const slowSwell = 0.86 + 0.14 * sin1(this.swellPh);

      const rainLpHz = clamp(9500 - 5500 * cover, 2400, 9500);
      this.rainLpL.set(rainLpHz, sr);
      this.rainLpR.set(rainLpHz * 0.96, sr);
      const rainBed = Math.pow(rain, 0.8) * (1 - 0.75 * cover) * slowSwell;
      const pourBed = rain * rain * (1 - 0.60 * cover);
      const rainCam = camIdx === 1 ? 0.68 : 1.0;
      this.gRain.aim(0.062 * rainBed * rainCam, n);
      this.gPour.aim(0.072 * pourBed * rainCam, n);

      // Continuous own-tyre spray wash rising cleanly through 100 / 200 / 300 km/h and with standing water
      const speed100 = sat(speed / 95); // full dynamic sweep up to 342 km/h (does not saturate at 216 km/h)
      const waterBoost = 1.0 + 0.85 * puddle;
      const sprayHz = clamp(2100 + 3600 * speed100 + 450 * puddle, 2000, 6200);
      this.sprayBpL.set(sprayHz, 0.58, sr);
      this.sprayBpR.set(sprayHz * 1.045, 0.58, sr);
      const sprayHiHz = clamp(5200 + 3400 * speed100, 4800, 8800);
      this.sprayHiL.set(sprayHiHz, 0.78, sr);
      this.sprayHiR.set(sprayHiHz * 1.035, 0.78, sr);
      const moveGate = smoothstep(2.0, 10.0, speed);
      const speedCurve = Math.pow(sat(speed / 88), 1.38);
      const ownSpray = wet * (0.14 + 0.86 * speedCurve) * waterBoost * grounded * moveGate;
      const hiSpray = wet * Math.pow(speed100, 1.55) * (0.75 + 1.05 * puddle) * grounded * moveGate;
      const sprayCam = camIdx === 1 ? 0.72 : 1.0;
      this.gSpray.aim(0.145 * ownSpray * sprayCam, n);
      this.gSprayHi.aim(0.115 * hiSpray * (camIdx === 1 ? 0.55 : 1.0), n);

      // Wet-road tyre slip hiss (replaces dry squeal): BP 5200 Hz, Q 0.6
      const wetSlip = wet * smoothstep(0.05, 0.35, slipAvg) * (0.85 + 0.45 * puddle) * grounded * moveGate;
      this.gWetSlip.aim(0.105 * wetSlip * (camIdx === 1 ? 0.74 : 1.0), n);

      // Rooster-tail spray wall from cars ahead
      const aheadAmt = sprayAhead * smoothstep(14, 55, speed) * (camIdx === 1 ? 1.12 : 1.0);
      this.aheadBpH.set(2800 + 2100 * speed100, 0.65, sr);
      this.aheadBpL.set(780 + 540 * speed100, 0.85, sr);
      this.gAheadL.aim(0.15 * aheadAmt * (0.35 + 0.65 * panL(sprayPan)), n);
      this.gAheadR.aim(0.15 * aheadAmt * (0.35 + 0.65 * panR(sprayPan)), n);

      // ---- 2. Stochastic puddle plinks & visor/halo/bodywork raindrop strikes
      if (rain > 0.03) {
        if (this.rng.chance(70 * rain * (1 - 0.60 * cover) * dtChunk)) {
          this._spawnPlink(rain, cover);
        }
        const dropRate = (camIdx === 1 ? 62 : 30) * rain * (1 + speed / 20) * (1 - cover);
        if (this.rng.chance(clamp(dropRate * dtChunk, 0, 0.95))) {
          this._spawnDrop(rain, camIdx, speed);
        }
      }

      // Standing-water splash surges when rolling through deep water
      if (this.autoSplashCd > 0) this.autoSplashCd -= dtChunk;
      const waterLevel = Math.max(puddle, wet > 0.62 ? (wet - 0.58) * 1.5 : 0);
      if (waterLevel > 0.20 && speed > 22 && grounded > 0.5 && this.autoSplashCd <= 0) {
        if (this.rng.chance(waterLevel * 1.8 * speed60 * dtChunk)) {
          this._spawnSplash(sat(0.35 + 0.65 * waterLevel * speed60), this.rng.white() * 0.7);
          this.autoSplashCd = 0.45 + this.rng.float() * 0.85;
        }
      }

      // Fast skip in dry, calm conditions
      let anyPool = false;
      for (let k = 0; k < N_PLINKS; k++) if (this.plActive[k]) { anyPool = true; break; }
      if (!anyPool) for (let k = 0; k < N_DROPS; k++) if (this.drActive[k]) { anyPool = true; break; }
      if (!anyPool) for (let k = 0; k < N_SPLASH; k++) if (this.spActive[k]) { anyPool = true; break; }
      if (!anyPool) for (let k = 0; k < N_THUNDER; k++) if (this.thunders[k].active) { anyPool = true; break; }

      const anyCont = (rain > 0.005 || wet > 0.005 || sprayAhead > 0.005
        || this.gRain.v > 1e-5 || this.gPour.v > 1e-5 || this.gSpray.v > 1e-5 || this.gSprayHi.v > 1e-5
        || this.gWetSlip.v > 1e-5 || this.gAheadL.v > 1e-5 || this.gAheadR.v > 1e-5);
      if (!anyPool && !anyCont) return;

      for (let k = 0; k < N_SPLASH; k++) {
        if (!this.spActive[k]) continue;
        const frac = sat(this.spT[k] / this.spDur[k]);
        this.spBp[k].set(520 + 2250 * Math.pow(frac, 0.65), 0.9, sr);
      }

      // ---- 3. Sample loop
      for (let i = 0; i < n; i++) {
        let sumL = 0;
        let sumR = 0;
        let revAdd = 0;

        const gRain = this.gRain.next();
        const gPour = this.gPour.next();
        const gSpray = this.gSpray.next();
        const gSprayHi = this.gSprayHi.next();
        const gWetSlip = this.gWetSlip.next();
        const gAheadL = this.gAheadL.next();
        const gAheadR = this.gAheadR.next();

        if (gRain > 1e-6) {
          sumL += this.rainLpL.lp(this.rainHpL.hp(this.rainRngL.white())) * gRain;
          sumR += this.rainLpR.lp(this.rainHpR.hp(this.rainRngR.white())) * gRain;
        }
        if (gPour > 1e-6) {
          sumL += this.pourBpL.bp(this.pourPinkL.next()) * gPour;
          sumR += this.pourBpR.bp(this.pourPinkR.next()) * gPour;
        }
        if (gSpray > 1e-6 || gSprayHi > 1e-6 || gWetSlip > 1e-6) {
          const nL = this.sprayRngL.white();
          const nR = this.sprayRngR.white();
          if (gSpray > 1e-6 || gSprayHi > 1e-6) {
            const sL = (gSpray > 1e-6 ? this.sprayBpL.bp(nL) * gSpray : 0)
                     + (gSprayHi > 1e-6 ? this.sprayHiL.bp(nL) * gSprayHi : 0);
            const sR = (gSpray > 1e-6 ? this.sprayBpR.bp(nR) * gSpray : 0)
                     + (gSprayHi > 1e-6 ? this.sprayHiR.bp(nR) * gSprayHi : 0);
            sumL += sL;
            sumR += sR;
            revAdd += (sL + sR) * 0.14;
          }
          if (gWetSlip > 1e-6) {
            sumL += this.wetSlipBpL.bp(nL) * gWetSlip;
            sumR += this.wetSlipBpR.bp(nR) * gWetSlip;
          }
        }
        if (gAheadL > 1e-6 || gAheadR > 1e-6) {
          const ap = this.aheadPink.next();
          const ah = this.aheadBpH.bp(ap) * 0.78 + this.aheadBpL.bp(ap) * 0.42;
          sumL += ah * gAheadL;
          sumR += ah * gAheadR;
        }

        // Puddle plink chirps
        for (let k = 0; k < N_PLINKS; k++) {
          if (!this.plActive[k]) continue;
          const t = this.plT[k];
          const dur = this.plDur[k];
          if (t >= dur) { this.plActive[k] = 0; continue; }
          const frac = t / dur;
          const hz = this.plHz[k] + (this.plHzEnd[k] - this.plHz[k]) * frac;
          this.plPh[k] += hz * invSr;
          const env = sin1(frac * 0.5) * (1 - frac) * this.plAmp[k];
          const s = sin1(this.plPh[k]) * env;
          this.plT[k] = t + invSr;
          sumL += s * this.plPL[k];
          sumR += s * this.plPR[k];
        }

        // Visor / halo / bodywork drops
        for (let k = 0; k < N_DROPS; k++) {
          if (!this.drActive[k]) continue;
          const e = this.drEnv[k];
          if (e < 1e-4) { this.drActive[k] = 0; continue; }
          const s = this.drBp[k].bp(this.rng.white()) * e;
          this.drEnv[k] = e * this.drDec[k];
          sumL += s * this.drPL[k];
          sumR += s * this.drPR[k];
        }

        // Standing-water splashes
        for (let k = 0; k < N_SPLASH; k++) {
          if (!this.spActive[k]) continue;
          const t = this.spT[k];
          const dur = this.spDur[k];
          if (t >= dur) { this.spActive[k] = 0; continue; }
          const frac = t / dur;
          const env = Math.pow(frac, 0.30) * Math.pow(1 - frac, 1.35) * 2.2 * this.spAmp[k];
          const wn = this.rng.white();
          const s = (this.spBp[k].bp(wn) * 0.78 + this.spLow[k].bp(wn) * 0.45) * env;
          this.spT[k] = t + invSr;
          sumL += s * this.spPL[k];
          sumR += s * this.spPR[k];
          revAdd += s * 0.25;
        }

        // Thunder (multi-lump roll + close crack + 0.5 reverb send)
        for (let k = 0; k < N_THUNDER; k++) {
          const th = this.thunders[k];
          if (!th.active) continue;
          const t = th.t;
          if (t >= th.dur) { th.active = false; continue; }

          let env = 0;
          for (let l = 0; l < th.nLumps; l++) {
            const d = (t - th.lumpT[l]) / th.lumpW[l];
            if (d > -3.0 && d < 3.5) env += th.lumpA[l] * Math.exp(-d * d);
          }
          const tailFade = 1 - smoothstep(th.dur - 0.65, th.dur, t);
          env = clamp(env, 0, 1.4) * tailFade;

          const wn = th.rng.white();
          let sig = th.hp.hp(th.lp2.lp(th.lp1.lp(wn))) * env * th.gain * 1.48;

          if (th.crackEnv > 1e-4) {
            const cr = (th.crackHp.hp(wn) * 0.65 + th.crackBp.bp(wn) * 0.55) * th.crackEnv * th.crackGain * 1.45;
            sig += cr;
            th.crackEnv *= th.crackDec;
          }

          th.t = t + invSr;
          sumL += sig * th.pL;
          sumR += sig * th.pR;
          revAdd += sig * 0.50;
        }

        outL[i] += sumL;
        outR[i] += sumR;
        revSend[i] += revAdd;
      }
    }
  }

  K.WeatherAudio = WeatherAudio;
}
