// One close-mic voice for a driven or televised car. No audio work on the render
// thread: native Web Audio nodes interpolate targets between telemetry frames.
import { RPM_IDLE, RPM_SPAN } from './engine.js';

const clamp = (x, lo, hi) => Math.max(lo, Math.min(x, hi));
const sat = x => clamp(x, 0, 1);

// The upper loaded take pulses at 207.1 Hz (pack anchor 7352.9). Tune the
// recording to one bank: three pulses every two revolutions. The even harmonic
// of that bank is the six-cylinder firing order, not an independent oscillator.
const BANK_TUNE = 7352.9 / (40 * 207.1);
export const bankRate = (rpm, anchor) => clamp(BANK_TUNE * rpm / anchor, 0.3, 3.2);
export const micCutoff = camera => camera === 'cockpit' ? 4850 : camera === 'nose' ? 6300 : camera === 'tcam' ? 7600 : 10200;

export function createRecordedEngine(ctx, bus, meta, loopSource) {
  function gain(value, dest) {
    const n = ctx.createGain(); n.gain.value = value; n.connect(dest); return n;
  }
  function filter(type, hz, q, dest) {
    const n = ctx.createBiquadFilter(); n.type = type; n.frequency.value = hz;
    n.Q.value = q; n.connect(dest); return n;
  }
  function follow(param, time, epsilon = 0.001) {
    let last = NaN;
    return (v, tc = time) => {
      if (Math.abs(last - v) < epsilon || !Number.isFinite(v)) return;
      if (tc === 0) param.setValueAtTime(v, ctx.currentTime);
      else param.setTargetAtTime(v, ctx.currentTime, tc);
      last = v;
    };
  }

  const stereo = ctx.createStereoPanner ? ctx.createStereoPanner() : ctx.createGain();
  stereo.connect(bus);
  const output = gain(0, stereo);
  const camera = filter('lowpass', 9000, 0.35, output);
  const presence = filter('peaking', 420, 1.8, camera);
  const dc = filter('highpass', 62, 0.1, presence);
  // Slight asymmetry makes the second order follow the timing and texture of
  // each recorded pulse. The high-pass removes its DC component.
  const exhaust = ctx.createWaveShaper(), curve = new Float32Array(1025);
  for (let i = 0; i < curve.length; i++) {
    const x = i / 512 - 1;
    curve[i] = x < 0 ? x / (1 - 0.62 * x) : Math.tanh(x + 0.62 * x * x);
  }
  exhaust.curve = curve; exhaust.connect(dc);
  const cut = gain(1, exhaust), core = gain(1, cut);
  const mod = gain(0, core.gain), smooth = filter('lowpass', 115, 0, mod);
  const limiter = ctx.createOscillator(); limiter.type = 'square';
  limiter.frequency.value = 15; limiter.connect(smooth); limiter.start();
  const level = follow(output.gain, 0.045);
  const pan = stereo.pan ? follow(stereo.pan, 0.043, 0.003) : null;
  const cutoff = follow(camera.frequency, 0.078, 20);
  const order = follow(presence.frequency, 0.016, 1.2);
  const bark = follow(presence.gain, 0.04, 0.07);
  const depth = follow(mod.gain, 0.015), average = follow(core.gain, 0.015);
  const pulse = follow(limiter.frequency, 0.03);

  function layer(a) {
    const volume = gain(0, core), src = loopSource(a.key, volume);
    return { rpm: a.rpm, src, volume: follow(volume.gain, 0.017),
      rate: src && follow(src.playbackRate, 0.013, 0.0005) };
  }
  const on = meta.on.map(layer), off = meta.off.map(layer);
  let last = -1, load = 0, shiftTime = -1, blip = -1;
  function mix(list, rpm, heard, amplitude) {
    let i = 0;
    while (i < list.length - 2 && rpm > list[i + 1].rpm) i++;
    const a = list[i], b = list[i + 1];
    const u = b ? sat(Math.log(rpm / a.rpm) / Math.log(b.rpm / a.rpm)) * Math.PI / 2 : 0;
    for (const l of list) {
      const w = l === a ? Math.cos(u) : l === b ? Math.sin(u) : 0;
      l.volume(w * amplitude);
      if (l.rate && (w > 0 || last < 0)) l.rate(bankRate(heard, l.rpm), last < 0 ? 0 : 0.013);
    }
  }

  function update(p) {
    const t = ctx.currentTime, dt = clamp(t - last, 0, 0.1);
    const rpm = clamp(p.rpm, 2600, 15800), rn = sat((rpm - RPM_IDLE) / RPM_SPAN);
    const heard = rpm * clamp(p.doppler ?? 1, 0.74, 1.34);
    // A blip of throttle on the downshift lets the loaded recording briefly
    // through on overrun. The tachometer itself still follows the gearbox.
    const target = Math.pow(Math.max(sat(p.throttle), 0.72 * sat(1 - (t - blip) / 0.072)), 0.62);
    const tau = t - blip < 0.045 ? 0.009 : target > load ? 0.035 : 0.058;
    load = last < 0 ? target : load + (target - load) * (1 - Math.exp(-dt / tau));
    mix(on, rpm, heard, 0.60 * Math.sqrt(load) * (0.42 + 0.58 * Math.pow(rn, 0.8)) * (p.overtake ? 1.06 : 1));
    mix(off, rpm, heard, 0.50 * Math.sqrt(1 - load) * (0.32 + 0.5 * rn));
    order(heard / 20); bark(2.3 + 3.6 * load);
    const d = p.limiter ? 0.39 : 0;
    depth(d); average(1 - d); if (d) pulse(p.limiter === 'pit' ? 15 : 23);
    cutoff(p.cutoff || 9500);
    if (pan) pan(clamp(p.pan || 0, -1, 1));
    level(sat(p.level)); last = t;
  }
  function shift(direction, throttle) {
    const t = ctx.currentTime;
    if (t - shiftTime < 0.068) return false;
    shiftTime = t;
    if (direction < 0) blip = t;
    else if (throttle > 0.26) {
      const g = cut.gain;
      g.cancelScheduledValues(t); g.setValueAtTime(1, t);
      g.linearRampToValueAtTime(0.19, t + 0.006); g.setValueAtTime(0.19, t + 0.029);
      g.linearRampToValueAtTime(1, t + 0.049);
    }
    return true;
  }
  function stop() {
    level(0, 0.016);
    const end = ctx.currentTime + 0.12;
    for (const l of [...on, ...off]) if (l.src) l.src.stop(end);
    limiter.onended = () => stereo.disconnect();
    limiter.stop(end);
  }
  return { update, shift, stop, fade: () => level(0), get load() { return load; } };
}
