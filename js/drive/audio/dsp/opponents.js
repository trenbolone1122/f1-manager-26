// Opponent cars spatial audio: 6 full-LOD physical 2026 V6 turbo-hybrid voices with
// Doppler pitch shift, distance attenuation, equal-power stereo panning, behind-car
// occlusion low-pass, click-free handover, plus a summed far-field pack bed (cars 7..22).
//
// Packaging rule: see kernel.js (no external imports, pure factory function).

export function defineOpponents(K) {
  const {
    TAU, clamp, sat, CHUNK,
    Rng, OnePole, Svf, Ramp, softClip, panL, panR, sin1,
  } = K;

  const N_VOICES = 6;

  // Precomputed 1.6L V6 harmonic wavetable indexed by bank-cycle turns (1.5x fundamental)
  const WT_SIZE = 1024;
  const WT_MASK = WT_SIZE - 1;
  const V6_WT = new Float32Array(WT_SIZE);
  {
    const harms = [
      [1, 0.28, 0.0],
      [2, 1.00, 0.0],
      [3, 0.16, 0.4],
      [4, 0.64, 0.25],
      [5, 0.12, 1.1],
      [6, 0.40, 0.5],
      [8, 0.24, 0.9],
      [10, 0.13, 1.4],
    ];
    let peak = 0;
    for (let i = 0; i < WT_SIZE; i++) {
      const th = (i / WT_SIZE) * TAU;
      let v = 0;
      for (let h = 0; h < harms.length; h++) {
        v += harms[h][1] * Math.sin(th * harms[h][0] + harms[h][2]);
      }
      V6_WT[i] = v;
      const a = Math.abs(v);
      if (a > peak) peak = a;
    }
    const inv = 1 / (peak || 1);
    for (let i = 0; i < WT_SIZE; i++) V6_WT[i] *= inv;
  }

  class OppVoice {
    constructor(sr, idx, seed) {
      this.sr = sr;
      this.invSr = 1 / sr;
      this.idx = idx;
      this.rng = new Rng(seed);

      // Slight exhaust & whine trim per car so multi-car packs sound organically varied
      this.formantMul = 0.93 + 0.14 * this.rng.float();
      this.whineMul = 0.96 + 0.08 * this.rng.float();

      this.bankPh = this.rng.float();
      this.whinePh = this.rng.float();
      this.lastSerial = -1;

      this.exhBp = new Svf().set(1100 * this.formantMul, 1.45, sr);
      this.occLp1 = new OnePole().set(12000, sr);
      this.occLp2 = new OnePole().set(12000, sr);
      this.hp = new OnePole().set(110, sr);

      this.rpmSmooth = 6000;
      this.dopplerSmooth = 1.0;
      this.loadSmooth = 0.5;
      this.occSmooth = 12000;
      this.gL = new Ramp(0);
      this.gR = new Ramp(0);
      this.gRev = new Ramp(0);
      this.kFast = 1 - Math.exp(-CHUNK / (0.024 * sr));
      this.kSlow = 1 - Math.exp(-CHUNK / (0.045 * sr));

      this._skip = true;
      this._bankInc = 0;
      this._whineInc = 0;
      this._whineMix = 0.1;
      this._drive = 1.5;
    }

    reset() {
      this.exhBp.reset();
      this.occLp1.reset();
      this.occLp2.reset();
      this.hp.reset();
      this.gL.v = 0; this.gR.v = 0; this.gRev.v = 0;
      this.lastSerial = -1;
    }
  }

  class OpponentsAudio {
    constructor(sr, seed = 30301) {
      this.sr = sr;
      this.invSr = 1 / sr;
      this.voices = [];
      for (let i = 0; i < N_VOICES; i++) {
        this.voices.push(new OppVoice(sr, i, seed + i * 79 + 17));
      }

      // Far-field summed pack bed (cars 7..22 -> 3 detuned distant V6 chorus voices)
      this.packPh = new Float64Array([0.11, 0.43, 0.77]);
      this.packRng = new Rng(seed + 901);
      this.packBp = new Svf().set(850, 1.0, sr);
      this.packLp = new OnePole().set(2200, sr);
      this.packHp = new OnePole().set(140, sr);
      this.packRpm = 8500;
      this.packDop = 1.0;
      this.gPackL = new Ramp(0);
      this.gPackR = new Ramp(0);
      this.kPack = 1 - Math.exp(-CHUNK / (0.08 * sr));
    }

    reset() {
      for (let i = 0; i < N_VOICES; i++) this.voices[i].reset();
      this.packBp.reset(); this.packLp.reset(); this.packHp.reset();
      this.gPackL.v = 0; this.gPackR.v = 0;
    }

    render(ctl, outL, outR, revSend, n) {
      const P = K.P;
      const sr = this.sr;
      const invSr = this.invSr;
      const camIdx = clamp(ctl[P.CAMERA] | 0, 0, 3);
      const camLpCap = camIdx === 1 ? 4200 : 14500;
      const camGain = camIdx === 1 ? 0.76 : 1.0;

      // ---- 1. Control update for 6 full-LOD voices
      // Schema layout per opponent slot: [gain, pan, doppler, rpm, distance, behind, throttle, serial]
      let anyActive = false;
      for (let v = 0; v < N_VOICES; v++) {
        const vc = this.voices[v];
        const o = P.OPPONENTS + v * P.OPP_STRIDE;
        const gain = clamp(ctl[o + 0], 0, 1.5);
        const pan = clamp(ctl[o + 1], -1, 1);
        const doppler = clamp(ctl[o + 2] || 1, 0.55, 1.85);
        const rpm = clamp(ctl[o + 3] || 6000, 3000, 15800);
        const dist = Math.max(1.5, ctl[o + 4] || 80);
        const behind = sat(ctl[o + 5]);
        const load = sat(ctl[o + 6] || 0.5);
        const serial = ctl[o + 7] | 0;
        const active = gain > 0.002;

        if (!active && vc.gL.v < 1e-5 && vc.gR.v < 1e-5) {
          vc._skip = true;
          continue;
        }
        vc._skip = false;
        anyActive = true;

        // Occlusion low-pass: bright (~13.5 kHz) alongside/ahead, damped (~1.1..3.2 kHz) behind chassis
        const occTarget = clamp((13500 - 11800 * behind) / (1 + dist * 0.011), 420, camLpCap);

        // Snap pitch/Doppler cleanly on silent wake or car handover to prevent unnatural glide
        const newCar = serial !== vc.lastSerial && vc.gL.v < 0.004 && vc.gR.v < 0.004;
        if (active && (newCar || (vc.gL.v < 1e-4 && vc.gR.v < 1e-4))) {
          vc.rpmSmooth = rpm;
          vc.dopplerSmooth = doppler;
          vc.loadSmooth = load;
          vc.occSmooth = occTarget;
          vc.lastSerial = serial;
        } else {
          vc.rpmSmooth += (rpm - vc.rpmSmooth) * vc.kFast;
          vc.dopplerSmooth += (doppler - vc.dopplerSmooth) * vc.kFast;
          vc.loadSmooth += (load - vc.loadSmooth) * vc.kSlow;
          vc.occSmooth += (occTarget - vc.occSmooth) * vc.kSlow;
          vc.lastSerial = serial;
        }

        // Apparent V6 firing & MGU-K whine shifted by Doppler ratio
        const fBank = (vc.rpmSmooth / 60) * 1.5 * vc.dopplerSmooth;
        vc._bankInc = fBank * invSr;
        const fWhine = clamp(fBank * 5.2 * vc.whineMul, 420, 6800);
        vc._whineInc = fWhine * invSr;
        vc._whineMix = 0.09 + 0.14 * vc.loadSmooth;

        const rpmNorm = sat((vc.rpmSmooth - 4000) / 9500);
        vc.exhBp.set(clamp((780 + 1150 * rpmNorm) * vc.dopplerSmooth * vc.formantMul, 320, 4800), 1.45, sr);
        vc.occLp1.set(vc.occSmooth, sr);
        vc.occLp2.set(Math.min(camLpCap, vc.occSmooth * 1.18), sr);
        vc.hp.set(clamp(fBank * 0.55, 85, 260), sr);

        const amp = 0.36 * gain * camGain * (0.48 + 0.52 * vc.loadSmooth);
        vc.gL.aim(amp * panL(pan), n);
        vc.gR.aim(amp * panR(pan), n);
        const distRev = clamp(0.18 + 0.55 * sat(dist / 55), 0.18, 0.72);
        vc.gRev.aim(amp * distRev, n);
        vc._drive = 1.15 + 1.45 * vc.loadSmooth;
      }

      // ---- 2. Far-field summed pack bed (cars 7..22)
      const packLvl = sat(ctl[P.PACK_ENERGY]);
      const packPan = clamp(ctl[P.PACK_PAN], -1, 1);
      const packRpmTgt = clamp(ctl[P.PACK_RPM] || 8500, 3500, 15000);
      const packDopTgt = clamp(ctl[P.PACK_DOPPLER] || 1, 0.7, 1.4);
      this.packRpm += (packRpmTgt - this.packRpm) * this.kPack;
      this.packDop += (packDopTgt - this.packDop) * this.kPack;

      const pAmp = 0.20 * packLvl * camGain;
      this.gPackL.aim(pAmp * panL(packPan), n);
      this.gPackR.aim(pAmp * panR(packPan), n);
      const packSkip = packLvl < 1e-4 && this.gPackL.v < 1e-5 && this.gPackR.v < 1e-5;
      const pBankHz = (this.packRpm / 60) * 1.5 * this.packDop;
      const pInc0 = pBankHz * 0.962 * invSr;
      const pInc1 = pBankHz * 1.000 * invSr;
      const pInc2 = pBankHz * 1.044 * invSr;
      if (!packSkip) {
        this.packBp.set(clamp(pBankHz * 3.0, 420, 2100), 1.1, sr);
        this.packLp.set(camIdx === 1 ? 1400 : 2500, sr);
      }

      if (!anyActive && packSkip) return;

      // ---- 3. Sample loop
      for (let i = 0; i < n; i++) {
        let sumL = 0;
        let sumR = 0;
        let revAdd = 0;

        if (anyActive) {
          for (let v = 0; v < N_VOICES; v++) {
            const vc = this.voices[v];
            if (vc._skip) continue;
            const gL = vc.gL.next();
            const gR = vc.gR.next();
            const gRev = vc.gRev.next();

            vc.bankPh += vc._bankInc;
            if (vc.bankPh >= 1) vc.bankPh -= Math.floor(vc.bankPh);
            vc.whinePh += vc._whineInc;
            if (vc.whinePh >= 1) vc.whinePh -= Math.floor(vc.whinePh);

            const pos = vc.bankPh * WT_SIZE;
            const i0 = pos | 0;
            const fr = pos - i0;
            const s0 = V6_WT[i0 & WT_MASK];
            const s1 = V6_WT[(i0 + 1) & WT_MASK];
            const raw = s0 + (s1 - s0) * fr;

            const rasp = softClip(raw * vc._drive + vc.rng.white() * 0.08);
            const formed = vc.exhBp.bp(rasp) * 0.72 + rasp * 0.34 + sin1(vc.whinePh) * vc._whineMix;
            const sig = vc.hp.hp(vc.occLp2.lp(vc.occLp1.lp(formed)));

            sumL += sig * gL;
            sumR += sig * gR;
            revAdd += sig * gRev;
          }
        }

        if (!packSkip) {
          const gPL = this.gPackL.next();
          const gPR = this.gPackR.next();
          this.packPh[0] = (this.packPh[0] + pInc0) % 1;
          this.packPh[1] = (this.packPh[1] + pInc1) % 1;
          this.packPh[2] = (this.packPh[2] + pInc2) % 1;
          const sA = V6_WT[(this.packPh[0] * WT_SIZE) & WT_MASK];
          const sB = V6_WT[(this.packPh[1] * WT_SIZE) & WT_MASK];
          const sC = V6_WT[(this.packPh[2] * WT_SIZE) & WT_MASK];
          const packRaw = (sA + sB + sC) * 0.30 + this.packRng.white() * 0.14;
          const pSig = this.packHp.hp(this.packLp.lp(this.packBp.bp(packRaw) * 0.7 + packRaw * 0.3));
          sumL += pSig * gPL;
          sumR += pSig * gPR;
          revAdd += pSig * (gPL + gPR) * 0.35;
        }

        outL[i] += sumL;
        outR[i] += sumR;
        revSend[i] += revAdd;
      }
    }
  }

  K.OpponentsAudio = OpponentsAudio;
}
