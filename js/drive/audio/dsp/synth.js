// Master drive audio synthesis graph: mixes power unit, chassis/tyres, opponents, weather,
// and place/reverb onto category buses with radio ducking, pause gating, glue compression,
// and look-ahead peak limiting calibrated for -16 LUFS integrated on a hot lap.
//
// Packaging rule: see kernel.js.

export function defineSynth(K) {
  const { sat, clamp, CHUNK, Ramp, DcBlock, Compressor, Limiter } = K;

  class DriveSynth {
    constructor(sr, seed = 2026) {
      this.sr = sr;
      this.ctl = new Float32Array(K.P.SIZE);
      this.ctl[K.P.RPM] = 4000;
      this.ctl[K.P.WIND_MUL] = 1;
      this.ctl[K.P.VOL_MASTER] = 0.85;
      this.ctl[K.P.VOL_ENGINE] = 1.0;
      this.ctl[K.P.VOL_SFX] = 1.0;
      this.ctl[K.P.VOL_CROWD] = 0.8;

      // Subsystems (optional modules plug in automatically when loaded).
      this.powerUnit = new K.PowerUnit(sr, seed + 1);
      this.chassis = K.ChassisAudio ? new K.ChassisAudio(sr, seed + 101) : null;
      this.opponents = K.OpponentsAudio ? new K.OpponentsAudio(sr, seed + 201) : null;
      this.weather = K.WeatherAudio ? new K.WeatherAudio(sr, seed + 301) : null;
      this.place = K.PlaceAudio ? new K.PlaceAudio(sr, seed + 401) : null;

      // Master bus conditioning.
      this.dcL = new DcBlock(sr, 16);
      this.dcR = new DcBlock(sr, 16);
      this.comp = new Compressor(sr, -13.5, 2.2, 0.012, 0.14, 8, 1.6);
      this.limiter = new Limiter(sr, 0.88, 0.0018, 0.085);

      // Scratch buffers (allocated once, zero GC in process()).
      this.engL = new Float32Array(CHUNK);
      this.engR = new Float32Array(CHUNK);
      this.sfxL = new Float32Array(CHUNK);
      this.sfxR = new Float32Array(CHUNK);
      this.crdL = new Float32Array(CHUNK);
      this.crdR = new Float32Array(CHUNK);
      this.radL = new Float32Array(CHUNK);
      this.radR = new Float32Array(CHUNK);
      this.revIn = new Float32Array(CHUNK);
      this.revL = new Float32Array(CHUNK);
      this.revR = new Float32Array(CHUNK);
      this.mixL = new Float32Array(CHUNK);
      this.mixR = new Float32Array(CHUNK);

      // Click-free ramps for bus volumes, pause gate, and radio ducking.
      this.gMaster = new Ramp(0);
      this.gEngine = new Ramp(1);
      this.gSfx = new Ramp(1);
      this.gCrowd = new Ramp(0.8);
      this.gPause = new Ramp(1);
      this.gDuck = new Ramp(1);
      this.radioDuckTimer = 0;

      // Telemetry / diagnostics.
      this.peak = 0;
      this.rmsAcc = 0;
      this.rmsCount = 0;
      this.rms = 0;
      this.clipped = 0;
    }

    /** Copy incoming control vector (or subset) into internal typed array. */
    setState(arr) {
      const n = Math.min(arr.length, this.ctl.length);
      for (let i = 0; i < n; i++) {
        const v = arr[i];
        this.ctl[i] = v === v ? v : 0; // NaN guard
      }
    }

    /** Dispatch a one-shot event [code, a, b, c, d]. */
    handleEvent(code, a = 0, b = 0, c = 0, d = 0) {
      const EV = K.EV;
      switch (code | 0) {
        case EV.SHIFT:
          this.powerUnit.triggerShift(a, b, c);
          break;
        case EV.RADIO:
          this.radioDuckTimer = Math.max(this.radioDuckTimer, clamp(b || 1.4, 0.4, 4.0));
          if (this.place) this.place.handleEvent(code, a, b, c, d);
          break;
        case EV.PIT_ACTION:
          // Pit radio confirmation blips (kinds 4,5,6) apply a brief gentle duck; physical pit actions don't
          if ((a | 0) >= 4 && (a | 0) <= 6) {
            this.radioDuckTimer = Math.max(this.radioDuckTimer, 0.28);
          }
          if (this.place) this.place.handleEvent(code, a, b, c, d);
          break;
        case EV.KERB_HIT:
        case EV.BOTTOM:
        case EV.SUSP_THUMP:
        case EV.GRAVEL_PING:
          if (this.chassis) this.chassis.handleEvent(code, a, b, c, d);
          break;
        case EV.THUNDER:
        case EV.SPLASH:
          if (this.weather) this.weather.handleEvent(code, a, b, c, d);
          break;
        default:
          if (this.place) this.place.handleEvent(code, a, b, c, d);
          break;
      }
    }

    reset() {
      this.powerUnit.reset();
      if (this.chassis && this.chassis.reset) this.chassis.reset();
      if (this.opponents && this.opponents.reset) this.opponents.reset();
      if (this.weather && this.weather.reset) this.weather.reset();
      if (this.place && this.place.reset) this.place.reset();
      this.dcL.reset();
      this.dcR.reset();
      this.radioDuckTimer = 0;
      this.peak = 0;
      this.clipped = 0;
    }

    /** Render `n` samples (n <= CHUNK) into destination stereo buffers at `offset`. */
    _renderChunk(outL, outR, offset, n) {
      const P = K.P;
      const ctl = this.ctl;
      const sr = this.sr;
      const dt = n / sr;

      const active = ctl[P.ACTIVE] > 0.5;
      const paused = ctl[P.PAUSED] > 0.5;
      const targetPause = active && !paused ? 1 : 0;

      // Click-free slew: ~45 ms fade-out on pause/stop, ~110 ms fade-in on start/resume.
      const fadeFrames = targetPause < this.gPause.v ? sr * 0.045 : sr * 0.11;
      this.gPause.slew(targetPause, n, fadeFrames);

      if (this.gPause.silent(targetPause)) {
        this.gPause.v = 0;
        for (let i = 0; i < n; i++) {
          outL[offset + i] = 0;
          outR[offset + i] = 0;
        }
        return;
      }

      // Radio sidechain ducking envelope (~6.5 dB attenuation while team radio plays).
      if (this.radioDuckTimer > 0) {
        this.radioDuckTimer = Math.max(0, this.radioDuckTimer - dt);
      }
      const targetDuck = this.radioDuckTimer > 0 ? 0.48 : 1.0;
      const duckFrames = targetDuck < this.gDuck.v ? sr * 0.035 : sr * 0.24;
      this.gDuck.slew(targetDuck, n, duckFrames);

      // Bus gain ramps.
      this.gMaster.aim(sat(ctl[P.VOL_MASTER]), n);
      this.gEngine.aim(sat(ctl[P.VOL_ENGINE]), n);
      this.gSfx.aim(sat(ctl[P.VOL_SFX]), n);
      this.gCrowd.aim(sat(ctl[P.VOL_CROWD]), n);

      // Zero chunk scratch buffers.
      const engL = this.engL, engR = this.engR;
      const sfxL = this.sfxL, sfxR = this.sfxR;
      const crdL = this.crdL, crdR = this.crdR;
      const radL = this.radL, radR = this.radR;
      const revIn = this.revIn, revL = this.revL, revR = this.revR;
      const mixL = this.mixL, mixR = this.mixR;
      for (let i = 0; i < n; i++) {
        engL[i] = 0; engR[i] = 0;
        sfxL[i] = 0; sfxR[i] = 0;
        crdL[i] = 0; crdR[i] = 0;
        radL[i] = 0; radR[i] = 0;
        revIn[i] = 0; revL[i] = 0; revR[i] = 0;
      }

      // 1. Power unit -> engine bus + reverb send
      this.powerUnit.render(ctl, engL, engR, revIn, n);

      // 2. Opponents -> engine bus + reverb send
      if (this.opponents) this.opponents.render(ctl, engL, engR, revIn, n);

      // 3. Tyres, chassis & aero wind -> sfx bus + reverb send
      if (this.chassis) this.chassis.render(ctl, sfxL, sfxR, revIn, n);

      // 4. Weather (rain, spray, splashes, thunder) -> sfx bus + reverb send
      if (this.weather) this.weather.render(ctl, sfxL, sfxR, revIn, n);

      // 5. Place (crowd bed/cheers, pit ambience, start lights, radio, impacts, FDN reverb)
      if (this.place) this.place.render(ctl, sfxL, sfxR, crdL, crdR, radL, radR, revIn, revL, revR, n);

      // 6. Bus summation with radio ducking (radio itself is not ducked!) & pause gate
      for (let i = 0; i < n; i++) {
        const gm = this.gMaster.next() * this.gPause.next();
        const ge = this.gEngine.next();
        const gs = this.gSfx.next();
        const gc = this.gCrowd.next();
        const dk = this.gDuck.next();

        const worldL = (engL[i] * ge + sfxL[i] * gs + crdL[i] * gc + revL[i] * (0.55 * ge + 0.45 * gs)) * dk;
        const worldR = (engR[i] * ge + sfxR[i] * gs + crdR[i] * gc + revR[i] * (0.55 * ge + 0.45 * gs)) * dk;

        mixL[i] = this.dcL.run((worldL + radL[i] * gs) * gm);
        mixR[i] = this.dcR.run((worldR + radR[i] * gs) * gm);
      }

      // 7. Master glue compression & look-ahead true-peak-safe limiting
      this.comp.process(mixL, mixR, n);
      this.limiter.process(mixL, mixR, n);

      // 8. Copy out + metering
      let pk = this.peak;
      let rmsAcc = this.rmsAcc;
      for (let i = 0; i < n; i++) {
        let yl = mixL[i];
        let yr = mixR[i];
        if (!(yl === yl)) yl = 0;
        if (!(yr === yr)) yr = 0;
        const al = yl < 0 ? -yl : yl;
        const ar = yr < 0 ? -yr : yr;
        if (al > pk) pk = al;
        if (ar > pk) pk = ar;
        if (al >= 0.999 || ar >= 0.999) this.clipped++;
        rmsAcc += 0.5 * (yl * yl + yr * yr);
        outL[offset + i] = yl;
        outR[offset + i] = yr;
      }
      this.peak = pk;
      this.rmsAcc = rmsAcc;
      this.rmsCount += n;
      if (this.rmsCount >= (sr >> 3)) {
        this.rms = Math.sqrt(this.rmsAcc / this.rmsCount);
        this.rmsAcc = 0;
        this.rmsCount = 0;
      }
    }

    /** Render an arbitrary block (e.g. 128 samples in AudioWorklet) chunked to CHUNK=32. */
    render(outL, outR, frames) {
      let off = 0;
      while (off < frames) {
        const n = frames - off > CHUNK ? CHUNK : frames - off;
        this._renderChunk(outL, outR, off, n);
        off += n;
      }
    }

    stats() {
      return {
        peak: this.peak,
        rms: this.rms,
        clipped: this.clipped,
        compDb: this.comp.reduction,
        limGain: this.limiter.minGain,
      };
    }
  }

  K.DriveSynth = DriveSynth;
}
