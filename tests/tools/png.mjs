// Minimal PNG writer for the Node checks (RGBA or RGB bytes -> file).
import zlib from 'node:zlib';
import fs from 'node:fs';
const crcTable = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc = buf => { let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
export function writePNG(file, w, h, data, channels = 4) {
  const stride = w * channels, raw = Buffer.alloc((stride + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (stride + 1)] = 0; Buffer.from(data.buffer, data.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1); }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = channels === 4 ? 6 : 2;
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0))]));
}
/** Tiles an image n x n and optionally magnifies it (nearest), for looking at a seamless texture. */
export function tiled(img, n = 2, mag = 1) {
  const W = img.w * n * mag, H = img.h * n * mag, out = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const sx = Math.floor(x / mag) % img.w, sy = Math.floor(y / mag) % img.h, s = (sy * img.w + sx) * 4, o = (y * W + x) * 4; out[o] = img.data[s]; out[o + 1] = img.data[s + 1]; out[o + 2] = img.data[s + 2]; out[o + 3] = 255; }
  return { w: W, h: H, data: out };
}
/** Several images side by side. */
export function sheet(imgs, pad = 4) {
  const H = Math.max(...imgs.map(i => i.h)), W = imgs.reduce((a, i) => a + i.w + pad, -pad), out = new Uint8Array(W * H * 4).fill(40);
  let x0 = 0;
  for (const im of imgs) { for (let y = 0; y < im.h; y++) for (let x = 0; x < im.w; x++) { const s = (y * im.w + x) * 4, o = (y * W + x0 + x) * 4; out[o] = im.data[s]; out[o + 1] = im.data[s + 1]; out[o + 2] = im.data[s + 2]; out[o + 3] = 255; } x0 += im.w + pad; }
  for (let k = 3; k < out.length; k += 4) out[k] = 255;
  return { w: W, h: H, data: out };
}
