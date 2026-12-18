// Real-time DSP primitives shared by every drive audio synthesis module.
//
// Packaging rule (all files in js/drive/audio/dsp/):
// Each module exports a single `defineX(K)` function whose body only references `K`
// and standard JS built-ins. This allows direct ES-module execution in Node for
// offline testing and stringification into an AudioWorklet Blob URL with no build step.

export function defineKernel(K) {
  const TAU = Math.PI * 2;
  const PI = Math.PI;
  const TINY = 1e-25; // anti-denormal offset for recursive filters

  K.TAU = TAU;
  K.PI = PI;
  /** Frames per internal control chunk (32 frames at 48 kHz = 1.5 kHz control rate). */
  K.CHUNK = 32;

  K.clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);
  K.sat = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
  K.lerp = (a, b, t) => a + (b - a) * t;
  K.smoothstep = (a, b, x) => {
    const t = K.sat((x - a) / (b - a));
    return t * t * (3 - 2 * t);
  };
  K.dbToGain = (db) => Math.pow(10, db / 20);
  /** One-pole smoothing coefficient reaching 63.2% of a step in `sec` seconds at `rate` Hz. */
  K.coef = (sec, rate) => 1 - Math.exp(-1 / (Math.max(1e-5, sec) * rate));
  /** Smooth odd sigmoid for soft saturation, unit slope at origin. */
  K.softClip = (x) => x / (1 + (x < 0 ? -x : x));
  /** Equal-power stereo pan gains for p in [-1, 1]. */
  K.panL = (p) => Math.cos((K.clamp(p, -1, 1) + 1) * 0.7853981634);
  K.panR = (p) => Math.sin((K.clamp(p, -1, 1) + 1) * 0.7853981634);

  // ------------------------------------------------------------------ sine table
  const SIN_N = 4096;
  const sinTab = new Float32Array(SIN_N + 1);
  for (let i = 0; i <= SIN_N; i++) sinTab[i] = Math.sin((i / SIN_N) * TAU);
  /** Fast interpolated sin(2*pi*turns) for arbitrary real turns. */
  K.sin1 = (turns) => {
    const x = (turns - Math.floor(turns)) * SIN_N;
    const i = x | 0;
    return sinTab[i] + (sinTab[i + 1] - sinTab[i]) * (x - i);
  };

  // ------------------------------------------------------------------ deterministic PRNG & noise
  K.hash = (a, b = 0, c = 0) => {
    let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1) ^ Math.imul(c | 0, 0x9e3779b1);
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };

  class Rng {
    constructor(seed) {
      this.s = (Math.imul(seed | 0, 0x9e3779b1) ^ 0x5bd1e995) | 0 || 0x2545f491;
    }
    _next() {
      let s = this.s;
      s ^= s << 13;
      s ^= s >>> 17;
      s ^= s << 5;
      this.s = s;
      return s;
    }
    white() { return this._next() / 2147483648; }
    float() { return (this._next() >>> 0) / 4294967296; }
    range(a, b) { return a + (b - a) * this.float(); }
    int(n) { return (this.float() * n) | 0; }
    chance(p) { return this.float() < p; }
  }
  K.Rng = Rng;

  /** Economy 3-stage pink noise filter (~ -3 dB/octave), approximately unit peak. */
  class Pink {
    constructor(seed) {
      this.rng = new Rng(seed);
      this.b0 = 0; this.b1 = 0; this.b2 = 0;
    }
    next() {
      const w = this.rng.white();
      this.b0 = 0.99765 * this.b0 + w * 0.0990460;
      this.b1 = 0.96300 * this.b1 + w * 0.2965164;
      this.b2 = 0.57000 * this.b2 + w * 1.0526913;
      return (this.b0 + this.b1 + this.b2 + w * 0.1848) * 0.25;
    }
  }
  K.Pink = Pink;

  /** Smooth slowly wandering random control signal (tick once per control chunk). */
  class Wander {
    constructor(seed, periodTicks, lo = -1, hi = 1) {
      this.rng = new Rng(seed);
      this.period = Math.max(1, periodTicks | 0);
      this.lo = lo; this.hi = hi;
      this.count = this.rng.int(this.period);
      this.target = this.rng.range(lo, hi);
      this.value = this.target;
      this.k = 2.5 / this.period;
    }
    tick() {
      if (--this.count <= 0) {
        this.count = this.period;
        this.target = this.rng.range(this.lo, this.hi);
      }
      this.value += (this.target - this.value) * this.k;
      return this.value;
    }
  }
  K.Wander = Wander;

  // ------------------------------------------------------------------ filters
  class OnePole {
    constructor() { this.a = 1; this.z = 0; }
    set(hz, sr) {
      this.a = 1 - Math.exp(-TAU * Math.min(Math.max(hz, 1), sr * 0.49) / sr);
      return this;
    }
    lp(x) { this.z += (x - this.z) * this.a + TINY; return this.z; }
    hp(x) { this.z += (x - this.z) * this.a + TINY; return x - this.z; }
    reset() { this.z = 0; }
  }
  K.OnePole = OnePole;

  /** Trapezoidal state-variable filter (modulation-stable). */
  class Svf {
    constructor() {
      this.a1 = 0; this.a2 = 0; this.a3 = 0; this.k = 1;
      this.s1 = 0; this.s2 = 0;
    }
    set(hz, q, sr) {
      const g = Math.tan(PI * K.clamp(hz, 10, sr * 0.45) / sr);
      this.k = 1 / Math.max(0.15, q);
      this.a1 = 1 / (1 + g * (g + this.k));
      this.a2 = g * this.a1;
      this.a3 = g * this.a2;
      return this;
    }
    lp(x) {
      const v3 = x - this.s2;
      const v1 = this.a1 * this.s1 + this.a2 * v3;
      const v2 = this.s2 + this.a2 * this.s1 + this.a3 * v3;
      this.s1 = 2 * v1 - this.s1 + TINY;
      this.s2 = 2 * v2 - this.s2 + TINY;
      return v2;
    }
    bp(x) {
      const v3 = x - this.s2;
      const v1 = this.a1 * this.s1 + this.a2 * v3;
      const v2 = this.s2 + this.a2 * this.s1 + this.a3 * v3;
      this.s1 = 2 * v1 - this.s1 + TINY;
      this.s2 = 2 * v2 - this.s2 + TINY;
      return v1 * this.k;
    }
    hp(x) {
      const v3 = x - this.s2;
      const v1 = this.a1 * this.s1 + this.a2 * v3;
      const v2 = this.s2 + this.a2 * this.s1 + this.a3 * v3;
      this.s1 = 2 * v1 - this.s1 + TINY;
      this.s2 = 2 * v2 - this.s2 + TINY;
      return x - this.k * v1 - v2;
    }
    /** Peaking / bell response using SVF states: gainDb boosts/cuts around centre frequency. */
    bell(x, gainLin) {
      const v3 = x - this.s2;
      const v1 = this.a1 * this.s1 + this.a2 * v3;
      const v2 = this.s2 + this.a2 * this.s1 + this.a3 * v3;
      this.s1 = 2 * v1 - this.s1 + TINY;
      this.s2 = 2 * v2 - this.s2 + TINY;
      return x + (gainLin - 1) * this.k * v1;
    }
    reset() { this.s1 = 0; this.s2 = 0; }
  }
  K.Svf = Svf;

  class DcBlock {
    constructor(sr, hz = 14) {
      this.r = Math.exp(-TAU * hz / sr);
      this.x1 = 0; this.y1 = 0;
    }
    run(x) {
      const y = x - this.x1 + this.r * this.y1 + TINY;
      this.x1 = x; this.y1 = y;
      return y;
    }
    reset() { this.x1 = 0; this.y1 = 0; }
  }
  K.DcBlock = DcBlock;

  /** Linear per-sample ramp for click-free parameter modulation across a chunk. */
  class Ramp {
    constructor(v = 0) { this.v = v; this.d = 0; }
    aim(target, frames) { this.d = (target - this.v) / frames; return this; }
    slew(target, frames, fadeFrames) {
      const step = frames / Math.max(1, fadeFrames);
      const delta = target - this.v;
      const next = this.v + (delta > step ? step : delta < -step ? -step : delta);
      return this.aim(next, frames);
    }
    next() { return (this.v += this.d); }
    silent(target) { return this.v < 1e-5 && target < 1e-5; }
  }
  K.Ramp = Ramp;

  // ------------------------------------------------------------------ circular delay
  class Delay {
    constructor(maxSamples) {
      let n = 4;
      while (n < maxSamples + 6) n <<= 1;
      this.buf = new Float32Array(n);
      this.mask = n - 1;
      this.w = 0;
    }
    write(x) {
      this.buf[this.w] = x;
      this.w = (this.w + 1) & this.mask;
    }
    tap(d) {
      return this.buf[(this.w - (d | 0)) & this.mask];
    }
    read(d) {
      const dd = d < 1 ? 1 : d;
      const i = dd | 0;
      const f = dd - i;
      const a = this.buf[(this.w - i) & this.mask];
      const b = this.buf[(this.w - i - 1) & this.mask];
      return a + (b - a) * f;
    }
    clear() { this.buf.fill(0); }
  }
  K.Delay = Delay;

  // ------------------------------------------------------------------ band-limited waveforms
  K.blep = (t, dt) => {
    if (t < dt) { const x = t / dt; return x + x - x * x - 1; }
    if (t > 1 - dt) { const x = (t - 1) / dt; return x * x + x + x + 1; }
    return 0;
  };
  K.saw = (t, dt) => 2 * t - 1 - K.blep(t, dt);
  K.pulse = (t, dt, pw) => {
    let t2 = t + 1 - pw;
    if (t2 >= 1) t2 -= 1;
    return (t < pw ? 1 : -1) + K.blep(t, dt) - K.blep(t2, dt);
  };

  // ------------------------------------------------------------------ mipmapped wavetable
  K.ifft = (re, im) => {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        const tr = re[i]; re[i] = re[j]; re[j] = tr;
        const ti = im[i]; im[i] = im[j]; im[j] = ti;
      }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = TAU / len, wr = Math.cos(ang), wi = Math.sin(ang), half = len >> 1;
      for (let i = 0; i < n; i += len) {
        let cr = 1, ci = 0;
        for (let k = 0; k < half; k++) {
          const a = i + k, b = a + half;
          const xr = re[b] * cr - im[b] * ci;
          const xi = re[b] * ci + im[b] * cr;
          re[b] = re[a] - xr; im[b] = im[a] - xi;
          re[a] += xr; im[a] += xi;
          const t = cr * wr - ci * wi;
          ci = cr * wi + ci * wr;
          cr = t;
        }
      }
    }
  };

  class Wavetable {
    constructor(maxHarmonics, levels, ampFn, phaseFn) {
      const size = 2048;
      this.size = size;
      this.maxHarmonics = maxHarmonics;
      this.levels = levels;
      this.tables = [];
      const amps = new Float64Array(maxHarmonics + 1);
      const phases = new Float64Array(maxHarmonics + 1);
      let power = 0;
      for (let h = 1; h <= maxHarmonics; h++) {
        amps[h] = ampFn(h);
        phases[h] = phaseFn(h);
        power += 0.5 * amps[h] * amps[h];
      }
      const norm = 1 / Math.sqrt(power || 1);
      const re = new Float64Array(size), im = new Float64Array(size);
      for (let level = 0; level < levels; level++) {
        re.fill(0); im.fill(0);
        const top = Math.max(1, maxHarmonics >> level);
        for (let h = 1; h <= top; h++) {
          const a = 0.5 * amps[h] * norm;
          const c = Math.cos(TAU * phases[h]), s = Math.sin(TAU * phases[h]);
          re[h] = a * c; im[h] = a * s;
          re[size - h] = a * c; im[size - h] = -a * s;
        }
        K.ifft(re, im);
        const tab = new Float32Array(size + 1);
        for (let i = 0; i < size; i++) tab[i] = re[i];
        tab[size] = tab[0];
        this.tables.push(tab);
      }
    }
    levelFor(f0, limitHz) {
      const l = Math.log2(Math.max(1e-6, (f0 * this.maxHarmonics) / limitHz));
      return K.clamp(l, 0, this.levels - 1);
    }
    read(phase, level) {
      const x = (phase - Math.floor(phase)) * this.size;
      const i = x | 0, f = x - i;
      const l0 = level | 0, lf = level - l0;
      const t0 = this.tables[l0];
      const a = t0[i] + (t0[i + 1] - t0[i]) * f;
      if (lf <= 1e-4 || l0 + 1 >= this.levels) return a;
      const t1 = this.tables[l0 + 1];
      return a + (t1[i] + (t1[i + 1] - t1[i]) * f - a) * lf;
    }
  }
  K.Wavetable = Wavetable;

  // ------------------------------------------------------------------ transient primitives
  class Ping {
    constructor() {
      this.env = 0; this.decay = 0; this.phase = 0;
      this.inc = 0; this.incEnd = 0; this.slide = 0;
      this.delay = 0; this.rise = 0; this.att = 1;
    }
    start(f0, f1, seconds, amp, sr, delaySamples = 0, attackSeconds = 0.0008) {
      this.env = amp;
      this.decay = Math.exp(-6.9 / (Math.max(0.002, seconds) * sr));
      this.phase = 0;
      this.inc = f0 / sr;
      this.incEnd = f1 / sr;
      this.slide = K.coef(seconds * 0.25, sr);
      this.delay = Math.max(0, delaySamples | 0);
      this.rise = 0;
      this.att = 1 / Math.max(1, attackSeconds * sr);
    }
    get active() { return this.env > 1e-5; }
    next() {
      if (this.delay > 0) { this.delay--; return 0; }
      if (this.env <= 1e-5) { this.env = 0; return 0; }
      if (this.rise < 1) this.rise = Math.min(1, this.rise + this.att);
      this.inc += (this.incEnd - this.inc) * this.slide;
      this.phase += this.inc;
      if (this.phase >= 1) this.phase -= 1;
      const y = K.sin1(this.phase) * this.env * this.rise;
      this.env *= this.decay;
      return y;
    }
  }
  K.Ping = Ping;

  class Burst {
    constructor(seed) {
      this.rng = new Rng(seed);
      this.f = new Svf();
      this.env = 0; this.decay = 0;
      this.rise = 0; this.att = 1; this.delay = 0;
    }
    start(hz, q, seconds, amp, sr, delaySamples = 0, attackSeconds = 0.0005) {
      this.f.set(hz, q, sr);
      this.env = amp;
      this.decay = Math.exp(-6.9 / (Math.max(0.002, seconds) * sr));
      this.delay = Math.max(0, delaySamples | 0);
      this.rise = 0;
      this.att = 1 / Math.max(1, attackSeconds * sr);
    }
    get active() { return this.env > 1e-5; }
    next() {
      if (this.delay > 0) { this.delay--; return 0; }
      if (this.env <= 1e-5) { this.env = 0; return 0; }
      if (this.rise < 1) this.rise = Math.min(1, this.rise + this.att);
      const y = this.f.bp(this.rng.white()) * this.env * this.rise;
      this.env *= this.decay;
      return y;
    }
  }
  K.Burst = Burst;

  // ------------------------------------------------------------------ dynamics & reverb
  class Compressor {
    constructor(sr, thresholdDb, ratio, attackSec, releaseSec, kneeDb = 8, makeupDb = 0) {
      this.threshold = thresholdDb;
      this.slope = 1 - 1 / ratio;
      this.knee = kneeDb;
      this.makeup = K.dbToGain(makeupDb);
      this.att = K.coef(attackSec, sr);
      this.rel = K.coef(releaseSec, sr);
      this.env = 0;
      this.reduction = 0;
    }
    process(l, r, n) {
      const th = this.threshold, knee = this.knee, slope = this.slope, half = knee * 0.5;
      for (let i = 0; i < n; i++) {
        const a = l[i] < 0 ? -l[i] : l[i];
        const b = r[i] < 0 ? -r[i] : r[i];
        const x = a > b ? a : b;
        this.env += (x - this.env) * (x > this.env ? this.att : this.rel);
        const over = 8.685889638 * Math.log(this.env + 1e-9) - th;
        let cut = 0;
        if (over > half) cut = over * slope;
        else if (over > -half) {
          const t = over + half;
          cut = (slope * t * t) / (2 * knee);
        }
        this.reduction = cut;
        const g = Math.exp(-0.1151292546 * cut) * this.makeup;
        l[i] *= g;
        r[i] *= g;
      }
    }
  }
  K.Compressor = Compressor;

  /** Look-ahead peak limiter with monotonic sliding minimum queue and soft safety ceiling. */
  class Limiter {
    constructor(sr, ceiling = 0.89, lookaheadSec = 0.0018, releaseSec = 0.085) {
      this.ceiling = ceiling;
      this.n = Math.max(8, Math.round(lookaheadSec * sr));
      this.dl = new Delay(this.n + 4);
      this.dr = new Delay(this.n + 4);
      let cap = 1;
      while (cap < this.n + 4) cap <<= 1;
      this.cap = cap;
      this.qGain = new Float32Array(cap);
      this.qIndex = new Int32Array(cap);
      this.head = 0; this.tail = 0; this.index = 0;
      this.gain = 1;
      this.att = 1 - Math.exp(-5.5 / this.n);
      this.rel = K.coef(releaseSec, sr);
      this.minGain = 1;
    }
    process(l, r, n) {
      const c = this.ceiling, mask = this.cap - 1, win = this.n;
      const hard = c * 1.005;
      for (let i = 0; i < n; i++) {
        const a = l[i] < 0 ? -l[i] : l[i];
        const b = r[i] < 0 ? -r[i] : r[i];
        const peak = a > b ? a : b;
        const need = peak > c ? c / peak : 1;
        while (this.head !== this.tail && this.qGain[(this.tail - 1) & mask] >= need) {
          this.tail = (this.tail - 1) & mask;
        }
        this.qGain[this.tail] = need;
        this.qIndex[this.tail] = this.index;
        this.tail = (this.tail + 1) & mask;
        if (((this.index - this.qIndex[this.head]) | 0) >= win) {
          this.head = (this.head + 1) & mask;
        }
        this.index = (this.index + 1) | 0;
        const target = this.qGain[this.head];
        this.gain += (target - this.gain) * (target < this.gain ? this.att : this.rel);
        if (this.gain < this.minGain) this.minGain = this.gain;
        this.dl.write(l[i]);
        this.dr.write(r[i]);
        let yl = this.dl.tap(win) * this.gain;
        let yr = this.dr.tap(win) * this.gain;
        if (yl > hard) yl = hard; else if (yl < -hard) yl = -hard;
        if (yr > hard) yr = hard; else if (yr < -hard) yr = -hard;
        l[i] = yl;
        r[i] = yr;
      }
    }
  }
  K.Limiter = Limiter;
}
