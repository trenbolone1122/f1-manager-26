// Drive and Watch import the same module object. Decode it once, even when the
// second session starts before the first decode is finished. AudioBuffers can
// be used by either context; the voices and automation remain session-local.
const decoded = new WeakMap();

export function decodeSamplePack(data, context) {
  if (!decoded.has(data)) {
    decoded.set(data, decodeAll(data, context).catch(err => {
      decoded.delete(data);
      throw err;
    }));
  }
  return decoded.get(data);
}

async function decodeAll(data, context) {
  const ctx = context || new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(1, 2, 44100);
  const keys = Object.keys(data).filter(k => k !== '_meta');
  const items = data._meta?.items || {}, buffers = new Map();
  let next = 0;
  async function worker() {
    while (next < keys.length) {
      const k = keys[next++];
      try {
        const bin = atob(data[k]), bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const buf = await new Promise((resolve, reject) => {
          const p = ctx.decodeAudioData(bytes.buffer, resolve, reject);
          if (p && p.catch) p.catch(reject);
        });
        const m = items[k];
        buffers.set(k, m?.loop ? cutLoop(ctx, buf, m) : trimShot(ctx, buf));
      } catch (error) { console.warn('[audio] decode ' + k, error); }
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()]);
  if (!buffers.size) throw new Error('No samples decoded');
  return buffers;
}

// Records carry a repeated tail and head to tolerate MP3 decoder delay. Cut a
// single period using the actual decoded sample rate, then feather its seam.
function cutLoop(ctx, buf, m) {
  const scale = buf.sampleRate / 44100;
  const len = Math.round(m.len * scale), pad = Math.round(m.pad * scale);
  const xf = Math.min(384, pad - 8);
  if (buf.length < len + xf + 8) return buf;
  const start = Math.min(pad, Math.max(xf, buf.length - len - 8));
  const out = ctx.createBuffer(buf.numberOfChannels, len, buf.sampleRate);
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c), o = out.getChannelData(c);
    o.set(d.subarray(start, start + len));
    for (let i = 0; i < xf; i++) {
      const a = (i + 1) / (xf + 1), k = len - xf + i;
      o[k] = o[k] * (1 - a) + d[start + k - len] * a;
    }
  }
  return out;
}

// Drop decoder silence so transients land with the shift or impact.
function trimShot(ctx, buf) {
  const d = buf.getChannelData(0), n = d.length, lim = Math.min(n, 4000);
  let i = 0;
  while (i < lim && Math.abs(d[i]) < 0.0015) i++;
  i = Math.max(0, i - 24);
  if (i < 64) return buf;
  const out = ctx.createBuffer(buf.numberOfChannels, n - i, buf.sampleRate);
  for (let c = 0; c < buf.numberOfChannels; c++) out.getChannelData(c).set(buf.getChannelData(c).subarray(i));
  return out;
}
