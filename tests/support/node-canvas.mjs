// A 2D canvas and image loader for Node, so the livery painters (js/livery.js, js/helmet.js and the wear painters) run and
// can be checked pixel by pixel without a browser and without a GPU. Uses @napi-rs/canvas (Skia on the CPU).
//   npm install --no-save @napi-rs/canvas
// Import this file before any game module that paints.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
let NC;
try { NC = require('@napi-rs/canvas'); } catch (e) { console.error('needs @napi-rs/canvas: npm install --no-save @napi-rs/canvas'); process.exit(2); }

export const createCanvas = (w = 300, h = 150) => NC.createCanvas(w, h);
globalThis.Path2D = NC.Path2D;
globalThis.ImageData = NC.ImageData;

/** The browser's Image, as far as the painters use it: src (a file: URL or a path), onload, onerror, naturalWidth, naturalHeight. */
class NodeImage {
  constructor() { this.onload = null; this.onerror = null; this._src = ''; this._img = null; }
  get src() { return this._src; }
  set src(url) {
    this._src = String(url);
    queueMicrotask(() => {
      try {
        const file = this._src.startsWith('file:') ? fileURLToPath(this._src.split('?')[0]) : this._src.split('?')[0];
        const im = new NC.Image(); im.src = fs.readFileSync(file);
        if (!im.width || !im.height) throw new Error('not an image: ' + file);
        this._img = im;
        if (this.onload) this.onload();
      } catch (e) { if (this.onerror) this.onerror(e); }
    });
  }
  get naturalWidth() { return this._img ? this._img.width : 0; }
  get naturalHeight() { return this._img ? this._img.height : 0; }
  get width() { return this.naturalWidth; }
  get height() { return this.naturalHeight; }
  get complete() { return !!this._img; }
}
globalThis.Image = NodeImage;

// drawImage and createPattern accept the wrapper: hand Skia the decoded image behind it
const unwrap = (x) => (x instanceof NodeImage ? x._img : x);
const proto = Object.getPrototypeOf(createCanvas(1, 1).getContext('2d'));
for (const name of ['drawImage', 'createPattern']) {
  const orig = proto[name];
  proto[name] = function (img, ...rest) { return orig.call(this, unwrap(img), ...rest); };
}

globalThis.document = globalThis.document || {
  createElement(tag) {
    if (tag === 'canvas') return createCanvas(300, 150);
    throw new Error('node-canvas: no element ' + tag);
  },
};

/** RGBA bytes of a canvas (a copy). */
export const pixels = (cv) => cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
/** Where two pixel arrays of one w x h picture differ by more than `tol` in a channel: { n (pixels), x0, y0, x1, y1 } (n = 0: the same). */
export function diff(A, B, w, h, tol = 10) {
  let n = 0, x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) {
    if (Math.abs(A[i] - B[i]) > tol || Math.abs(A[i + 1] - B[i + 1]) > tol || Math.abs(A[i + 2] - B[i + 2]) > tol || Math.abs(A[i + 3] - B[i + 3]) > tol) { n++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  return { n, x0, y0, x1, y1 };
}
export const savePNG = (cv, file) => fs.writeFileSync(file, cv.toBuffer('image/png'));
