// Place, acoustics, crowd, pit lane, collisions, carbon scrape, and race/radio SFX:
// - 4-line Hadamard FDN reverb + stereo slapback early reflections morphed across
//   open track, tunnel, pit-wall / street canyon, and under-stand canopies.
// - Spatialized grandstand crowd formant beds & dynamic cheers.
// - Pit lane garage ambience & distant pneumatic wheel guns.
// - Collision carbon-fibre crunch + monocoque thud scaled by hit strength & continuous carbon scrape.
// - Start lights beeps, GO tone, team radio squelch chirp (unducked bus), active aero & overtake tones.
//
// Packaging rule: see kernel.js (no external imports, pure factory function).

export function definePlace(K) {
  const {
    clamp, sat, smoothstep, lerp, CHUNK,
    Rng, Pink, OnePole, Svf, Delay, Ramp, softClip, panL, panR, sin1,
  } = K;

  // Mutually prime FDN delay times (ms) for dense, non-metallic spatial decay
  const FDN_MS = [29.3, 37.1, 43.9, 53.7];
  const N_HITS = 4;
  const N_DEBRIS = 12;
  const N_GUNS = 4;
  const N_PIT = 6;
  const N_TONES = 8;

  class PlaceAudio {
    constructor(sr, seed = 50501) {
      this.sr = sr;
      this.invSr = 1 / sr;
      this.rng = new Rng(seed);

      // ---- 1. 4-line Hadamard FDN reverb + early slapback wall echoes
      this.fdn = [];
      this.fdnDelay = new Int32Array(4);
      this.fdnLp = [];
      for (let i = 0; i < 4; i++) {
        const dSamp = Math.max(32, Math.round((FDN_MS[i] * 0.001) * sr));
        this.fdnDelay[i] = dSamp;
        this.fdn.push(new Delay(dSamp + 64));
        this.fdnLp.push(new OnePole().set(4600, sr));
      }
      this.earlyL = new Delay(Math.ceil(0.06 * sr));
      this.earlyR = new Delay(Math.ceil(0.06 * sr));
      this.revHpL = new OnePole().set(110, sr);
      this.revHpR = new OnePole().set(110, sr);
      this.tubeRes = new Svf().set(235, 3.2, sr);

      this.curFb = 0.42;
      this.curLp = 4600;
      this.curWet = 0.08;
      this.curEarlyMs = 26.0;
      this.curEarlyG = 0.06;
      this.curTube = 0.0;
      this.kZone = 1 - Math.exp(-CHUNK / (0.14 * sr));

      // ---- 2. Grandstand crowd formant beds & cheers
      this.crowdPinkL = new Pink(seed + 31);
      this.crowdPinkR = new Pink(seed + 32);
      this.crowdF1L = new Svf().set(520, 1.8, sr);
      this.crowdF2L = new Svf().set(1240, 2.2, sr);
      this.crowdF3L = new Svf().set(2380, 2.5, sr);
      this.crowdF1R = new Svf().set(545, 1.8, sr);
      this.crowdF2R = new Svf().set(1290, 2.2, sr);
      this.crowdF3R = new Svf().set(2450, 2.5, sr);
      this.crowdModPh = 0;
      this.cheerEnv = 0;
      this.cheerPan = 0;
      this.gCrowdL = new Ramp(0);
      this.gCrowdR = new Ramp(0);

      // ---- 3. Pit lane ambience, 4-voice pneumatic wheel guns, & mechanical pit stop actions
      this.pitPink = new Pink(seed + 41);
      this.pitBp = new Svf().set(280, 0.9, sr);
      this.gPit = new Ramp(0);
      this.guns = [];
      for (let i = 0; i < N_GUNS; i++) {
        this.guns.push({
          active: false,
          t: 0,
          dur: 0.25,
          mode: 0, // 0 ambient distant, 1 remove, 2 tighten/torque
          ph: 0,
          pitchMul: 1,
          amp: 0.14,
          pL: 0.707,
          pR: 0.707,
          airBp: new Svf().set(3800, 1.5, sr),
        });
      }
      this.gunNext = 0;
      this.gunCd = 1.4;

      // Pit stop mechanical actions: jack lift/drop, tyre thunk on hub, pit-box launch chirp
      this.pitActs = [];
      for (let i = 0; i < N_PIT; i++) {
        this.pitActs.push({
          active: false,
          kind: 0, // 0 jackLift, 1 jackDrop, 2 tyreThunk, 3 pitLaunch
          t: 0,
          dur: 0.24,
          ph: 0,
          ph2: 0,
          amp: 0.25,
          extra: 0,
          pL: 0.707,
          pR: 0.707,
          bp1: new Svf().set(620, 4.0, sr),
          bp2: new Svf().set(1500, 3.2, sr),
        });
      }
      this.pitNext = 0;

      // ---- 4. Continuous carbon-fibre / barrier scrape + burst scrape envelope (material-colored)
      this.scrapeRng = new Rng(seed + 51);
      this.scrapeBp1 = new Svf().set(1680, 2.4, sr);
      this.scrapeBp2 = new Svf().set(3950, 2.8, sr);
      this.scrapeModPh = 0;
      this.scrapeBurst = 0;
      this.scrapeBurstPan = 0;
      this.scrapeBurstMat = 0;
      this.gScrapeL = new Ramp(0);
      this.gScrapeR = new Ramp(0);

      // ---- 5. Collision impact pool + preallocated delayed debris scatter pool
      this.hits = [];
      for (let i = 0; i < N_HITS; i++) {
        this.hits.push({
          active: false,
          t: 0,
          dur: 0.45,
          str: 0.5,
          mat: 0, // 0=concrete, 1=car/carbon, 3=armco/metal, 4=tecpro/tyre, 5=sign/foam
          pL: 0.707,
          pR: 0.707,
          thudPh: 0,
          crBp1: new Svf().set(1150, 1.8, sr),
          crBp2: new Svf().set(3450, 2.2, sr),
          metalBp: new Svf().set(540, 8.5, sr),
          metalBp2: new Svf().set(1220, 9.5, sr),
        });
      }
      this.hitNext = 0;

      this.debActive = new Uint8Array(N_DEBRIS);
      this.debDelay = new Int32Array(N_DEBRIS);
      this.debPh = new Float32Array(N_DEBRIS);
      this.debInc = new Float32Array(N_DEBRIS);
      this.debEnv = new Float32Array(N_DEBRIS);
      this.debDec = new Float32Array(N_DEBRIS);
      this.debPL = new Float32Array(N_DEBRIS);
      this.debPR = new Float32Array(N_DEBRIS);
      this.debNoise = new Float32Array(N_DEBRIS);
      this.debNext = 0;

      // ---- 6. Race / UI / radio / aero / overtake tones
      this.tones = [];
      for (let i = 0; i < N_TONES; i++) {
        this.tones.push({
          active: false,
          kind: 0, // 0=red-light, 1=go, 2=radio, 3=aero, 4=overtake, 5=chime
          t: 0,
          dur: 0.15,
          hz0: 440,
          hz1: 440,
          ph: 0,
          amp: 0.15,
          toRadioBus: false,
        });
      }
      this.toneNext = 0;
    }

    reset() {
      for (let i = 0; i < 4; i++) { this.fdn[i].clear(); this.fdnLp[i].reset(); }
      this.earlyL.clear(); this.earlyR.clear();
      this.revHpL.reset(); this.revHpR.reset(); this.tubeRes.reset();
      this.crowdF1L.reset(); this.crowdF2L.reset(); this.crowdF3L.reset();
      this.crowdF1R.reset(); this.crowdF2R.reset(); this.crowdF3R.reset();
      this.pitBp.reset(); this.scrapeBp1.reset(); this.scrapeBp2.reset();
      this.cheerEnv = 0; this.scrapeBurst = 0; this.scrapeBurstMat = 0;
      this.gCrowdL.v = 0; this.gCrowdR.v = 0; this.gPit.v = 0;
      this.gScrapeL.v = 0; this.gScrapeR.v = 0;
      for (let i = 0; i < N_GUNS; i++) { this.guns[i].active = false; this.guns[i].airBp.reset(); }
      for (let i = 0; i < N_PIT; i++) { this.pitActs[i].active = false; this.pitActs[i].bp1.reset(); this.pitActs[i].bp2.reset(); }
      for (let i = 0; i < N_HITS; i++) this.hits[i].active = false;
      this.debActive.fill(0);
      for (let i = 0; i < N_TONES; i++) this.tones[i].active = false;
    }

    _spawnTone(kind, hz0, hz1, dur, amp, toRadioBus) {
      const tn = this.tones[this.toneNext];
      this.toneNext = (this.toneNext + 1) % N_TONES;
      tn.active = true;
      tn.kind = kind;
      tn.t = 0;
      tn.dur = dur;
      tn.hz0 = hz0;
      tn.hz1 = hz1;
      tn.ph = 0;
      tn.amp = amp;
      tn.toRadioBus = !!toRadioBus;
    }

    _spawnDebris(strength, pan, delaySec, isMetallic) {
      const i = this.debNext;
      this.debNext = (i + 1) % N_DEBRIS;
      const str = clamp(strength, 0.08, 1.0);
      const hz = isMetallic ? (1450 + this.rng.float() * 3400) : (1800 + this.rng.float() * 3800);
      this.debActive[i] = 1;
      this.debDelay[i] = Math.max(0, Math.round(delaySec * this.sr));
      this.debPh[i] = 0;
      this.debInc[i] = hz * this.invSr;
      this.debEnv[i] = (0.10 + 0.18 * this.rng.float()) * Math.pow(str, 1.25);
      this.debDec[i] = Math.exp(-1 / ((0.008 + this.rng.float() * (isMetallic ? 0.032 : 0.018)) * this.sr));
      const p = clamp(pan + this.rng.white() * 0.42, -0.92, 0.92);
      this.debPL[i] = panL(p);
      this.debPR[i] = panR(p);
      this.debNoise[i] = isMetallic ? 0.25 : 0.65;
    }

    _spawnHit(strength, pan, matCode, debrisAmt = 0) {
      const h = this.hits[this.hitNext];
      this.hitNext = (this.hitNext + 1) % N_HITS;
      const str = clamp(strength || 0.25, 0.05, 1.0);
      const mat = matCode | 0;
      h.active = true;
      h.t = 0;
      if (mat === 5) {
        // Foam braking board / light sign breakaway: quick dry hollow plastic clatter (no heavy thump)
        h.dur = 0.16 + 0.08 * str;
      } else if (mat === 3) {
        // Armco steel barrier rings longer with impact energy
        h.dur = 0.20 + 0.44 * str;
      } else if (mat === 4) {
        // Tyre wall / TecPro: heavily damped absorption boom
        h.dur = 0.22 + 0.34 * str;
      } else {
        h.dur = 0.14 + 0.42 * str;
      }
      h.str = str;
      h.mat = mat;
      h.thudPh = 0;
      const p = clamp(pan || 0, -0.9, 0.9);
      h.pL = panL(p);
      h.pR = panR(p);
      if (mat === 5) {
        // Foam / corrugated plastic braking board: light hollow resonances, zero sub rumble
        h.crBp1.set(620 + 260 * str, 2.8, this.sr);
        h.crBp2.set(1680 + 520 * str, 3.2, this.sr);
        h.metalBp.set(980, 3.0, this.sr);
        h.metalBp2.set(2250, 2.5, this.sr);
      } else if (mat === 4) {
        // TecPro / tyre barrier: damped rubber-foam absorb thump
        h.crBp1.set(340 + 220 * str, 1.3, this.sr);
        h.crBp2.set(1120 + 480 * str, 1.5, this.sr);
        h.metalBp.set(220, 1.8, this.sr);
        h.metalBp2.set(420, 2.0, this.sr);
      } else if (mat === 3) {
        // Armco / steel fence / pole: unmistakable dual-mode metallic guardrail clang + carbon snap
        h.crBp1.set(1120 + 560 * str, 2.1, this.sr);
        h.crBp2.set(3350 + 1350 * str, 2.6, this.sr);
        h.metalBp.set(520 + 95 * str, 9.5, this.sr);
        h.metalBp2.set(1210 + 210 * str, 10.5, this.sr);
      } else if (mat === 1) {
        // Car-to-car / carbon tub crack / wheel knock
        h.crBp1.set(1240 + 540 * str, 2.3, this.sr);
        h.crBp2.set(3600 + 1400 * str, 2.7, this.sr);
        h.metalBp.set(410 + 120 * str, 4.8, this.sr);
        h.metalBp2.set(1580, 5.5, this.sr);
      } else {
        // Concrete / pitwall / building: dense hard shockwave + dry aggregate slap
        h.crBp1.set(920 + 520 * str, 1.8, this.sr);
        h.crBp2.set(2950 + 1250 * str, 2.2, this.sr);
        h.metalBp.set(460, 3.0, this.sr);
        h.metalBp2.set(980, 3.4, this.sr);
      }
      // Energy-scaled debris scatter & trailing scrape (never on light 5 km/h scuff or foam board)
      if (mat !== 5) {
        const debLvl = Math.max(sat(debrisAmt), sat((str - 0.34) / 0.62));
        if (debLvl > 0.14) {
          const count = Math.min(10, Math.max(2, Math.round(2 + debLvl * 8)));
          const isMet = mat === 3;
          for (let d = 0; d < count; d++) {
            const delaySec = 0.025 + d * 0.036 + this.rng.float() * 0.08;
            this._spawnDebris(debLvl * (1 - d * 0.07), p, delaySec, isMet);
          }
        }
        if (str > 0.32 && mat !== 4) {
          this.scrapeBurst = Math.max(this.scrapeBurst, Math.pow(str, 1.3) * 0.72);
          this.scrapeBurstPan = p;
          this.scrapeBurstMat = mat;
        }
      }
    }

    _spawnGun(gain, pan, mode = 0, pitchMul = 1) {
      const g = this.guns[this.gunNext];
      this.gunNext = (this.gunNext + 1) % N_GUNS;
      const m = mode | 0;
      g.active = true;
      g.t = 0;
      g.mode = m;
      g.dur = m === 2 ? 0.27 : (m === 1 ? 0.24 : (0.18 + this.rng.float() * 0.14));
      g.ph = 0;
      g.pitchMul = clamp(pitchMul || (0.94 + this.rng.float() * 0.12), 0.75, 1.35);
      // Pit stop guns (mode 1/2) are close-up crisp SFX; distant garage guns (mode 0) stay subtle
      const baseAmp = m > 0 ? 0.22 : 0.075;
      g.amp = baseAmp * clamp(gain || 0.85, 0.2, 1.3);
      const p = clamp(pan || 0, -0.88, 0.88);
      g.pL = panL(p);
      g.pR = panR(p);
      g.airBp.set(3600 * g.pitchMul, 1.6, this.sr);
    }

    _spawnPitAction(kind, gain = 0.9, pan = 0, extra = 0) {
      const k = kind | 0;
      const g = clamp(gain || 0.9, 0.15, 1.3);
      if (k === 4) {
        // Pit request radio confirm blip (short crisp 2-tone upward digital ack on unducked radio bus)
        this._spawnTone(2, 1180, 1640, 0.13, 0.21 * g, true);
        return;
      }
      if (k === 5) {
        // Pit cancel radio blip (short 2-tone downward ack)
        this._spawnTone(2, 1440, 960, 0.12, 0.19 * g, true);
        return;
      }
      if (k === 6) {
        // Pit tyre selection confirmed pip (single crisp ack)
        this._spawnTone(0, 1580, 1580, 0.07, 0.17 * g, true);
        return;
      }
      const act = this.pitActs[this.pitNext];
      this.pitNext = (this.pitNext + 1) % N_PIT;
      act.active = true;
      act.kind = k;
      act.t = 0;
      act.ph = 0;
      act.ph2 = 0;
      act.extra = extra || 0;
      const p = clamp(pan || 0, -0.85, 0.85);
      act.pL = panL(p);
      act.pR = panR(p);
      if (k === 0) {
        // Hydraulic / quick-jack lift: metallic engagement clank + rapid lift swoosh
        act.dur = 0.24;
        act.amp = 0.44 * g;
        act.bp1.set(590, 5.2, this.sr);
        act.bp2.set(1640, 4.4, this.sr);
      } else if (k === 1) {
        // Jack drop: extra < 0.5 = quick-release latch snap; extra >= 0.5 = four-tyre chassis tarmac drop thud
        act.dur = extra >= 0.5 ? 0.24 : 0.15;
        act.amp = (extra >= 0.5 ? 0.44 : 0.30) * g;
        act.bp1.set(extra >= 0.5 ? 185 : 1180, extra >= 0.5 ? 1.8 : 6.0, this.sr);
        act.bp2.set(extra >= 0.5 ? 460 : 2450, 3.0, this.sr);
      } else if (k === 2) {
        // Tyre rubber-on-hub thunk on fit
        act.dur = 0.14;
        act.amp = 0.36 * g;
        act.bp1.set(280, 2.4, this.sr);
        act.bp2.set(840, 3.5, this.sr);
      } else {
        // Pit-box launch: clutch bite + rear tyre chirp out of the marks
        act.dur = 0.30;
        act.amp = 0.32 * g;
        act.bp1.set(820, 3.6, this.sr);
        act.bp2.set(1480, 2.8, this.sr);
      }
    }

    handleEvent(code, a = 0, b = 0, c = 0, d = 0) {
      const EV = K.EV;
      if (code === EV.LIGHT) {
        const g = clamp(a || 0.9, 0.2, 1.2);
        if (b > 0.5) {
          // Lights out GO chirp (bright 880 Hz double-harmonic)
          this._spawnTone(1, 880, 886, 0.28, 0.25 * g, false);
        } else {
          // Red countdown beep (clean 440 Hz broadcast tone)
          this._spawnTone(0, 440, 440, 0.14, 0.22 * g, false);
        }
      } else if (code === EV.RADIO) {
        // Iconic F1 team-radio double squelch chirp routed to unducked radio bus
        this._spawnTone(2, 1220, 1680, 0.19, 0.22 * clamp(a || 0.9, 0.2, 1.2), true);
      } else if (code === EV.AERO) {
        const g = clamp(b || 0.72, 0.2, 1.2);
        this._spawnTone(3, a > 0.5 ? 540 : 780, a > 0.5 ? 880 : 440, 0.11, 0.042 * g, false);
      } else if (code === EV.OVERTAKE_ON) {
        this._spawnTone(4, 740, 1280, 0.16, 0.075 * clamp(a || 0.7, 0.2, 1.2), false);
      } else if (code === EV.CROWD_CHEER) {
        this.cheerEnv = Math.min(1.4, this.cheerEnv + clamp(a || 0.75, 0.15, 1.0));
        this.cheerPan = clamp(b || 0, -1, 1);
      } else if (code === EV.COLLISION) {
        if ((c | 0) === 2) {
          this.scrapeBurst = Math.min(1.2, this.scrapeBurst + clamp(a || 0.6, 0.06, 1.0));
          this.scrapeBurstPan = clamp(b || 0, -1, 1);
          this.scrapeBurstMat = d | 0;
        } else {
          this._spawnHit(a, b, c | 0, d);
        }
      } else if (code === EV.WHEEL_GUN) {
        this._spawnGun(a, b, c | 0, d || 1);
      } else if (code === EV.PIT_ACTION) {
        this._spawnPitAction(a | 0, b, c, d);
      } else if (code === EV.CHIME) {
        const kind = a | 0;
        const g = clamp(b || 0.85, 0.2, 1.2);
        if (kind === 0) this._spawnTone(5, 660, 990, 0.24, 0.14 * g, false);       // fastest lap
        else if (kind === 1) this._spawnTone(5, 587, 1175, 0.34, 0.16 * g, false); // chequered
        else if (kind === 2) this._spawnTone(5, 380, 290, 0.22, 0.15 * g, false);  // penalty
        else this._spawnTone(5, 920, 740, 0.12, 0.12 * g, false);                  // pit limiter toggle
      }
    }

    /** Process spatial FDN reverb, crowd beds/cheers, pit lane, scrape, collisions, and race/radio tones. */
    render(ctl, sfxL, sfxR, crdL, crdR, radL, radR, revIn, revL, revR, n) {
      const P = K.P;
      const sr = this.sr;
      const invSr = this.invSr;
      const dtChunk = n * invSr;

      // ---- 1. Blend architectural reverb zones continuously from schema controls:
      // TUNNEL (Monaco barrel), PIT_WALL (tight concrete slapback), UNDER_STAND (roofed canopy)
      const tunnel = sat(ctl[P.TUNNEL]);
      const pitWall = sat(ctl[P.PIT_WALL]);
      const under = sat(ctl[P.UNDER_STAND]);
      const openW = sat(1 - Math.max(tunnel, pitWall * 0.75, under * 0.85));
      const wSum = openW + tunnel + pitWall + under || 1;

      const tgtFb = (openW * 0.42 + tunnel * 0.84 + pitWall * 0.65 + under * 0.73) / wSum;
      const tgtLp = (openW * 4600 + tunnel * 6200 + pitWall * 7200 + under * 3400) / wSum;
      const tgtWet = clamp((openW * 0.08 + tunnel * 0.50 + pitWall * 0.26 + under * 0.35) / wSum, 0.05, 0.58);
      const tgtEarlyMs = (openW * 28.0 + tunnel * 13.5 + pitWall * 9.8 + under * 17.0) / wSum;
      const tgtEarlyG = clamp((openW * 0.05 + tunnel * 0.38 + pitWall * 0.30 + under * 0.25) / wSum, 0.04, 0.42);
      const tgtTube = clamp(tunnel * 0.25 + under * 0.08, 0, 0.28);

      this.curFb += (tgtFb - this.curFb) * this.kZone;
      this.curLp += (tgtLp - this.curLp) * this.kZone;
      this.curWet += (tgtWet - this.curWet) * this.kZone;
      this.curEarlyMs += (tgtEarlyMs - this.curEarlyMs) * this.kZone;
      this.curEarlyG += (tgtEarlyG - this.curEarlyG) * this.kZone;
      this.curTube += (tgtTube - this.curTube) * this.kZone;

      const fbGain = clamp(this.curFb, 0.10, 0.88);
      for (let i = 0; i < 4; i++) this.fdnLp[i].set(this.curLp * (0.94 + 0.04 * i), sr);
      const earlySampL = clamp(this.curEarlyMs * 0.001 * sr, 12, this.earlyL.mask - 2);
      const earlySampR = clamp(this.curEarlyMs * 1.37 * 0.001 * sr, 16, this.earlyR.mask - 2);

      // ---- 2. Grandstand crowd bed & cheers
      this.cheerEnv *= Math.exp(-dtChunk / 2.2);
      this.crowdModPh += 0.21 * dtChunk;
      if (this.crowdModPh >= 1) this.crowdModPh -= 1;
      const crowdProx = sat(ctl[P.CROWD_PROX]);
      const crowdPan = clamp(this.cheerEnv > 0.2 ? lerp(ctl[P.CROWD_PAN], this.cheerPan, 0.5) : ctl[P.CROWD_PAN], -1, 1);
      const cAmp = 0.095 * (crowdProx + this.cheerEnv * 0.72) * (0.88 + 0.12 * sin1(this.crowdModPh));
      this.gCrowdL.aim(cAmp * (0.35 + 0.65 * panL(crowdPan)), n);
      this.gCrowdR.aim(cAmp * (0.35 + 0.65 * panR(crowdPan)), n);
      const cheerBright = sat(0.25 + 0.75 * this.cheerEnv);

      // ---- 3. Pit lane garage ambience & distant ambient wheel guns (only while rolling past garages)
      const inPit = sat(ctl[P.IN_PIT_LANE]);
      this.gPit.aim(0.055 * inPit, n);
      let anyPitGun = false;
      for (let i = 0; i < N_GUNS; i++) if (this.guns[i].active) { anyPitGun = true; break; }
      if (inPit > 0.3 && ctl[P.SPEED] > 5) {
        this.gunCd -= dtChunk;
        if (this.gunCd <= 0 && !anyPitGun) {
          this._spawnGun(0.65, this.rng.white() * 0.78, 0, 0.92 + this.rng.float() * 0.16);
          this.gunCd = 1.6 + this.rng.float() * 2.2;
        }
      }

      // ---- 4. Continuous material-colored carbon/barrier scrape + transient scrape decay
      this.scrapeBurst *= Math.exp(-dtChunk / 0.26);
      const scrapeLvl = sat(Math.max(ctl[P.SCRAPE_LVL], this.scrapeBurst));
      const useCtlScrape = ctl[P.SCRAPE_LVL] >= this.scrapeBurst;
      const scrapePan = clamp(useCtlScrape ? ctl[P.SCRAPE_PAN] : this.scrapeBurstPan, -1, 1);
      const scrapeMat = (useCtlScrape ? ctl[P.SCRAPE_MAT] : this.scrapeBurstMat) | 0;
      if (scrapeLvl > 1e-4) {
        if (scrapeMat === 3) {
          // Armco steel guardrail screech
          this.scrapeBp1.set(1920, 4.2, sr);
          this.scrapeBp2.set(4550, 3.8, sr);
        } else if (scrapeMat === 4) {
          // Tyre wall / TecPro rubber drag
          this.scrapeBp1.set(460, 1.4, sr);
          this.scrapeBp2.set(1260, 1.6, sr);
        } else if (scrapeMat === 1) {
          // Car-to-car carbon bodywork rub
          this.scrapeBp1.set(1740, 2.8, sr);
          this.scrapeBp2.set(4050, 3.0, sr);
        } else {
          // Concrete / pitwall coarse stone scrape
          this.scrapeBp1.set(1420, 2.1, sr);
          this.scrapeBp2.set(3450, 2.4, sr);
        }
      }
      const scAmp = 0.24 * Math.pow(scrapeLvl, 1.15);
      this.gScrapeL.aim(scAmp * panL(scrapePan), n);
      this.gScrapeR.aim(scAmp * panR(scrapePan), n);

      const d0 = this.fdnDelay[0], d1 = this.fdnDelay[1], d2 = this.fdnDelay[2], d3 = this.fdnDelay[3];
      const f0 = this.fdn[0], f1 = this.fdn[1], f2 = this.fdn[2], f3 = this.fdn[3];
      const lp0 = this.fdnLp[0], lp1 = this.fdnLp[1], lp2 = this.fdnLp[2], lp3 = this.fdnLp[3];
      const wetG = this.curWet;
      const earlyG = this.curEarlyG;
      const tubeG = this.curTube;

      // ---- 5. Sample loop
      for (let i = 0; i < n; i++) {
        // --- A. Continuous carbon scrape + impacts first so their energy feeds the spatial reverb
        const gScL = this.gScrapeL.next();
        const gScR = this.gScrapeR.next();
        if (gScL > 1e-6 || gScR > 1e-6) {
          this.scrapeModPh += 47 * invSr;
          if (this.scrapeModPh >= 1) this.scrapeModPh -= 1;
          const wn = this.scrapeRng.white();
          const mod = 0.65 + 0.35 * sin1(this.scrapeModPh);
          const sc = softClip((this.scrapeBp1.bp(wn) * 0.72 + this.scrapeBp2.bp(wn) * 0.58) * mod * 1.4);
          sfxL[i] += sc * gScL;
          sfxR[i] += sc * gScR;
          revIn[i] += sc * (gScL + gScR) * 0.25;
        }

        for (let k = 0; k < N_HITS; k++) {
          const h = this.hits[k];
          if (!h.active) continue;
          const t = h.t;
          if (t >= h.dur) { h.active = false; continue; }
          const wn = this.rng.white();

          let sig = 0;
          if (h.mat === 5) {
            // Foam braking board / light sign break-away: dry hollow plastic 3-tap clatter, zero sub thump
            const tap1 = Math.exp(-t / 0.024);
            const tap2 = t > 0.036 ? Math.exp(-(t - 0.036) / 0.022) * 0.72 : 0;
            const tap3 = t > 0.082 ? Math.exp(-(t - 0.082) / 0.028) * 0.46 : 0;
            const env = tap1 + tap2 + tap3;
            const plastic = h.crBp1.bp(wn) * 0.78 + h.crBp2.bp(wn) * 0.62 + h.metalBp.bp(wn) * 0.34;
            sig = softClip(plastic * env * (0.26 + 0.30 * h.str));
          } else {
            const eScale = Math.pow(h.str, 1.32);
            const thudScale = Math.pow(h.str, 1.55);
            const thudEnv = Math.exp(-t / (0.036 + 0.068 * h.str));
            const thudBase = h.mat === 4 ? 30 : 42;
            const thudSpan = h.mat === 4 ? 46 : 95;
            const thudHz = thudBase + thudSpan * thudEnv;
            h.thudPh += thudHz * invSr;
            const thudW = h.mat === 4 ? 0.95 : (h.mat === 3 ? 0.58 : 0.72);
            const thud = sin1(h.thudPh) * thudEnv * thudW * thudScale;

            const cEnv1 = Math.exp(-t / (0.022 + 0.048 * h.str));
            const cEnv2 = t > 0.024 ? Math.exp(-(t - 0.024) / (0.038 + 0.075 * h.str)) * (0.45 + 0.45 * h.str) : 0;
            const crunchMul = h.mat === 4 ? 0.24 : (h.mat === 1 ? 0.85 : 0.72);
            const crunch = (h.crBp1.bp(wn) * (cEnv1 + cEnv2) + h.crBp2.bp(wn) * cEnv1 * 0.85) * crunchMul * eScale;

            const mDecay = h.mat === 3 ? (0.12 + 0.16 * h.str) : (0.045 + 0.075 * h.str);
            const mEnv = Math.exp(-t / mDecay);
            const mMul = h.mat === 3 ? 0.92 : (h.mat === 1 ? 0.52 : (h.mat === 4 ? 0.08 : 0.34));
            const metal = (h.metalBp.bp(wn) * 0.72 + h.metalBp2.bp(wn) * 0.52) * mEnv * mMul * eScale;
            // Immediate crisp contact brush for light scrapes/scuffs (5 km/h touch)
            const scuff = h.str < 0.32 ? h.crBp2.bp(wn) * Math.exp(-t / 0.014) * 0.14 * (0.45 + h.str) : 0;

            sig = softClip((thud + crunch + metal + scuff) * (0.38 + 0.78 * h.str));
          }

          sfxL[i] += sig * h.pL;
          sfxR[i] += sig * h.pR;
          revIn[i] += sig * (h.mat === 5 ? 0.15 : 0.48);
          h.t = t + invSr;
        }

        // Delayed carbon / metal debris scatter pings
        for (let k = 0; k < N_DEBRIS; k++) {
          if (!this.debActive[k]) continue;
          if (this.debDelay[k] > 0) { this.debDelay[k]--; continue; }
          const e = this.debEnv[k];
          if (e < 1e-4) { this.debActive[k] = 0; continue; }
          this.debPh[k] += this.debInc[k];
          const nMix = this.debNoise[k];
          const s = (sin1(this.debPh[k]) * (1 - nMix) + this.rng.white() * nMix) * e;
          this.debEnv[k] = e * this.debDec[k];
          sfxL[i] += s * this.debPL[k];
          sfxR[i] += s * this.debPR[k];
          revIn[i] += s * 0.25;
        }

        // --- B. Spatial reverb (early slapback + 4x4 Hadamard FDN + tunnel tube mode)
        const inp = revIn[i];
        const y0 = lp0.lp(f0.tap(d0));
        const y1 = lp1.lp(f1.tap(d1));
        const y2 = lp2.lp(f2.tap(d2));
        const y3 = lp3.lp(f3.tap(d3));

        const h0 = 0.5 * (y0 + y1 + y2 + y3);
        const h1 = 0.5 * (y0 - y1 + y2 - y3);
        const h2 = 0.5 * (y0 + y1 - y2 - y3);
        const h3 = 0.5 * (y0 - y1 - y2 + y3);

        const feed = inp * 0.42;
        f0.write(feed + h0 * fbGain);
        f1.write(-feed + h1 * fbGain);
        f2.write(feed + h2 * fbGain);
        f3.write(-feed + h3 * fbGain);

        this.earlyL.write(inp);
        this.earlyR.write(inp);
        const erL = this.earlyL.read(earlySampL) * earlyG;
        const erR = this.earlyR.read(earlySampR) * earlyG;

        const fdnL = (y0 - y1 + y2 - y3) * 0.40;
        const fdnR = (y0 + y1 - y2 - y3) * 0.40;
        const tube = tubeG > 0.005 ? this.tubeRes.bp(inp + (fdnL + fdnR) * 0.4) * tubeG : 0;

        revL[i] = this.revHpL.hp((fdnL + tube) * wetG + erL);
        revR[i] = this.revHpR.hp((fdnR + tube) * wetG + erR);

        // --- C. Grandstand crowd beds & cheers
        const gCL = this.gCrowdL.next();
        const gCR = this.gCrowdR.next();
        if (gCL > 1e-6 || gCR > 1e-6) {
          const pL = this.crowdPinkL.next();
          const pR = this.crowdPinkR.next();
          const cL = this.crowdF1L.bp(pL) * 0.58 + this.crowdF2L.bp(pL) * (0.42 + 0.55 * cheerBright) + this.crowdF3L.bp(pL) * (0.18 + 0.50 * cheerBright);
          const cR = this.crowdF1R.bp(pR) * 0.58 + this.crowdF2R.bp(pR) * (0.42 + 0.55 * cheerBright) + this.crowdF3R.bp(pR) * (0.18 + 0.50 * cheerBright);
          crdL[i] += cL * gCL;
          crdR[i] += cR * gCR;
        }

        // --- D. Pit lane ambience, 4-voice pneumatic wheel guns, & mechanical pit actions
        const gPit = this.gPit.next();
        if (gPit > 1e-6) {
          const pitSig = this.pitBp.bp(this.pitPink.next()) * gPit;
          crdL[i] += pitSig;
          crdR[i] += pitSig;
        }
        for (let k = 0; k < N_GUNS; k++) {
          const g = this.guns[k];
          if (!g.active) continue;
          const t = g.t;
          if (t >= g.dur) { g.active = false; continue; }
          const frac = t / g.dur;
          // Mode 1 (remove): sharp high-RPM nut breakaway + fast spin; Mode 2 (tighten): ramps up into final torque lock buzz
          const baseHz = g.mode === 2
            ? (1950 + 1350 * Math.pow(frac, 0.7))
            : (g.mode === 1 ? (2450 + 850 * sin1(frac * 0.5) - 500 * frac * frac) : (1650 + 1150 * sin1(frac * 0.5)));
          const hz = baseHz * g.pitchMul;
          g.ph += hz * invSr;
          const attack = smoothstep(0, 0.012, t);
          const release = 1 - smoothstep(g.dur - 0.032, g.dur, t);
          const env = attack * release * g.amp;
          // Pneumatic anvil impact hammer chatter (~34..42 Hz) + compressed-air exhaust hiss
          const hammerHz = g.mode === 2 ? (32 + 14 * frac) : 36;
          const rat = 0.42 + 0.58 * Math.pow(0.5 + 0.5 * sin1(hammerHz * t), 1.4);
          const motor = sin1(g.ph) * 0.55 + sin1(g.ph * 2.01) * 0.30 + sin1(g.ph * 3.03) * 0.15;
          const air = g.airBp.bp(this.rng.white()) * (g.mode > 0 ? 0.52 : 0.25);
          const gSig = (motor * rat + air) * env;
          if (g.mode > 0) {
            sfxL[i] += gSig * g.pL;
            sfxR[i] += gSig * g.pR;
            revIn[i] += gSig * 0.28;
          } else {
            crdL[i] += gSig * g.pL;
            crdR[i] += gSig * g.pR;
          }
          g.t = t + invSr;
        }

        for (let k = 0; k < N_PIT; k++) {
          const act = this.pitActs[k];
          if (!act.active) continue;
          const t = act.t;
          if (t >= act.dur) { act.active = false; continue; }
          const wn = this.rng.white();
          let pSig = 0;
          if (act.kind === 0) {
            // Jack lift: quick-jack steel bobbin clank + rising hydraulic/lever lift stroke
            const snapEnv = Math.exp(-t / 0.014);
            const clankEnv = Math.exp(-t / 0.032);
            const liftEnv = smoothstep(0.015, 0.05, t) * (1 - smoothstep(0.16, act.dur, t));
            act.ph += (85 + 75 * (t / act.dur)) * invSr;
            pSig = ((act.bp1.bp(wn) * 0.85 * clankEnv + act.bp2.bp(wn) * 1.15 * snapEnv)
                  + (sin1(act.ph) * 0.36 + act.bp1.bp(wn) * 0.32) * liftEnv) * act.amp;
          } else if (act.kind === 1) {
            // Jack drop: extra < 0.5 = quick-release metallic latch snap; extra >= 0.5 = 4-tyre chassis tarmac drop thump
            if (act.extra >= 0.5) {
              const thEnv = Math.exp(-t / 0.055);
              act.ph += (44 + 62 * thEnv) * invSr;
              const bounce = t > 0.075 ? Math.exp(-(t - 0.075) / 0.038) * 0.35 : 0;
              pSig = (sin1(act.ph) * (thEnv + bounce) * 0.85 + act.bp1.bp(wn) * thEnv * 0.55) * act.amp;
            } else {
              const snapEnv = Math.exp(-t / 0.022);
              pSig = (act.bp1.bp(wn) * 0.78 + act.bp2.bp(wn) * 0.55) * snapEnv * act.amp;
            }
          } else if (act.kind === 2) {
            // Tyre rubber-on-hub thunk on wheel fit
            const tEnv = Math.exp(-t / 0.032);
            const seat = t > 0.022 ? Math.exp(-(t - 0.022) / 0.018) * 0.48 : 0;
            act.ph += (56 + 68 * tEnv) * invSr;
            pSig = (sin1(act.ph) * tEnv * 0.78 + act.bp1.bp(wn) * tEnv * 0.45 + act.bp2.bp(wn) * seat * 0.52) * act.amp;
          } else {
            // Launch out of pit box: clutch engagement knock + rear tyre launch chirp
            const clEnv = Math.exp(-t / 0.024);
            const chEnv = smoothstep(0.012, 0.045, t) * Math.exp(-Math.max(0, t - 0.04) / 0.11);
            act.ph += (110 + 45 * clEnv) * invSr;
            act.ph2 += (680 + 720 * (t / act.dur)) * invSr;
            const mod = 0.65 + 0.35 * sin1(44 * t);
            pSig = (sin1(act.ph) * clEnv * 0.55
                  + (act.bp1.bp(wn) * 0.58 + act.bp2.bp(wn) * 0.38 + sin1(act.ph2) * 0.25) * mod * chEnv) * act.amp;
          }
          sfxL[i] += pSig * act.pL;
          sfxR[i] += pSig * act.pR;
          revIn[i] += pSig * 0.32;
          act.t = t + invSr;
        }

        // --- E. Race / UI / radio / aero / overtake tones
        for (let k = 0; k < N_TONES; k++) {
          const tn = this.tones[k];
          if (!tn.active) continue;
          const t = tn.t;
          if (t >= tn.dur) { tn.active = false; continue; }
          const frac = t / tn.dur;
          const env = smoothstep(0, 0.004, t) * (1 - smoothstep(tn.dur - 0.014, tn.dur, t));
          let sig = 0;

          if (tn.kind === 0) {
            tn.ph += tn.hz0 * invSr;
            sig = (sin1(tn.ph) * 0.88 + sin1(tn.ph * 2) * 0.12) * env * tn.amp;
          } else if (tn.kind === 1) {
            tn.ph += lerp(tn.hz0, tn.hz1, frac) * invSr;
            sig = (sin1(tn.ph) * 0.78 + sin1(tn.ph * 2) * 0.22) * env * tn.amp;
          } else if (tn.kind === 2) {
            const stepHz = frac < 0.42 ? tn.hz0 : (frac < 0.52 ? 0 : tn.hz1);
            if (stepHz > 0) {
              tn.ph += stepHz * invSr;
              sig = sin1(tn.ph) * env * tn.amp;
            }
            if (frac < 0.10 || frac > 0.90) sig += this.rng.white() * 0.05 * env;
          } else if (tn.kind === 3) {
            tn.ph += lerp(tn.hz0, tn.hz1, frac) * invSr;
            sig = (sin1(tn.ph) * 0.55 + sin1(tn.ph * 1.5) * 0.25 + this.rng.white() * 0.12) * env * tn.amp;
          } else {
            tn.ph += lerp(tn.hz0, tn.hz1, frac * frac) * invSr;
            sig = (sin1(tn.ph) * 0.72 + sin1(tn.ph * 2) * 0.28) * env * tn.amp;
          }

          if (tn.toRadioBus) {
            radL[i] += sig;
            radR[i] += sig;
          } else {
            sfxL[i] += sig;
            sfxR[i] += sig;
          }
          tn.t = t + invSr;
        }
      }
    }
  }

  K.PlaceAudio = PlaceAudio;
}
