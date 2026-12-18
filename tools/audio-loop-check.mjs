// Measures the seam of every loop in a sound pack after the same decode and cut the game does.
//
//   node tools/audio-loop-check.mjs [drive|menu|results] [--wav dir]
//
// Per loop: level around the wrap against the loop's own level (a dip or bump is audible as a pulse once per
// loop), and the largest sample-to-sample jump at the wrap against the jumps inside the loop (a click).
// --wav writes two seconds around each wrap for inspection. Exit code 1 if a loop is outside the limits.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const wa = require('node-web-audio-api');
const args = process.argv.slice(2), name = args[0] && !args[0].startsWith('--') ? args[0] : 'drive';
const wavDir = args.includes('--wav') ? args[args.indexOf('--wav') + 1] : null;
const pack = (await import(`../assets/audio/pack-${name}.js`)).default;
const ctx = new wa.OfflineAudioContext(1, 1, 44100);
const LIMIT_DB = 2.0, LIMIT_JUMP = 1.5;

// same cut as cutLoop() in js/drive/audio/sample-host.js and the loader in js/audio.js
function cut(d, m) {
  const len = m.len, pad = m.pad, xf = Math.min(384, pad - 8), start = Math.min(pad, Math.max(xf, d.length - len - 8));
  const o = new Float32Array(len);
  for (let i = 0; i < len; i++) o[i] = d[start + i];
  for (let i = 0; i < xf; i++) { const a = (i + 1) / (xf + 1), k = len - xf + i; o[k] = d[start + k] * (1 - a) + d[start + k - len] * a; }
  return o;
}
const rms = (x, a, b) => { let s = 0; for (let i = a; i < b; i++) { const v = x[((i % x.length) + x.length) % x.length]; s += v * v; } return Math.sqrt(s / (b - a)); };
let bad = 0;
if (wavDir) fs.mkdirSync(wavDir, { recursive: true });
console.log('loop         seconds  level at wrap dB (min..max)  jump at wrap / p99.9 inside');
for (const [key, m] of Object.entries(pack._meta.items)) {
  if (!m.loop || typeof pack[key] !== 'string') continue;
  const buf = await ctx.decodeAudioData(Uint8Array.from(Buffer.from(pack[key], 'base64')).buffer);
  const x = cut(buf.getChannelData(0), m), n = x.length, W = 882;                       // 20 ms windows
  const all = rms(x, 0, n);
  let lo = 99, hi = -99;
  for (let c = -8; c <= 8; c++) { const r = 20 * Math.log10(rms(x, n + c * 441 - W / 2, n + c * 441 + W / 2) / all); lo = Math.min(lo, r); hi = Math.max(hi, r); }
  // the same statistic away from the wrap, so a texture that is uneven everywhere is not blamed on the seam
  const ref = []; for (let p = W; p < n - W; p += 441) ref.push(20 * Math.log10(rms(x, p - W / 2, p + W / 2) / all));
  ref.sort((a, b) => a - b); const r05 = ref[Math.floor(ref.length * 0.02)], r95 = ref[Math.floor(ref.length * 0.98)];
  const jumps = new Float32Array(n - 1); for (let i = 1; i < n; i++) jumps[i - 1] = Math.abs(x[i] - x[i - 1]);
  const sorted = Float32Array.from(jumps).sort(), p999 = sorted[Math.floor(sorted.length * 0.999)];
  let seam = Math.abs(x[0] - x[n - 1]); for (let i = 1; i < 8; i++) seam = Math.max(seam, Math.abs(x[i] - x[i - 1]), Math.abs(x[n - i] - x[n - i - 1]));
  const worse = lo < r05 - LIMIT_DB || hi > r95 + LIMIT_DB || seam > p999 * LIMIT_JUMP;
  if (worse) bad++;
  console.log(`${key.padEnd(12)} ${(n / 44100).toFixed(2).padStart(6)}   ${lo.toFixed(1).padStart(5)} .. ${hi.toFixed(1).padStart(4)}  (inside ${r05.toFixed(1)} .. ${r95.toFixed(1)})   ${(seam / p999).toFixed(2)}${worse ? '   <-- CHECK' : ''}`);
  if (wavDir) {
    const N = 88200, out = Buffer.alloc(44 + N * 2);
    out.write('RIFF', 0); out.writeUInt32LE(36 + N * 2, 4); out.write('WAVEfmt ', 8); out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22);
    out.writeUInt32LE(44100, 24); out.writeUInt32LE(88200, 28); out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34); out.write('data', 36); out.writeUInt32LE(N * 2, 40);
    for (let i = 0; i < N; i++) out.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x[(((n - N / 2 + i) % n) + n) % n])) * 32767), 44 + i * 2);
    fs.writeFileSync(path.join(wavDir, `seam_${key}.wav`), out);
  }
}
process.exit(bad ? 1 : 0);
