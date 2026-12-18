import { canvas, toTex } from './textures.js';

// One still for the venue screens. The outline, sector breaks and distances
// come from the same lap as the car, not a fabricated live timing feed.
export function videoBoard(path, atlas, quality) {
  const low = quality === 'low', c = canvas(low ? 384 : 768, low ? 208 : 416);
  const g = c.getContext('2d'), route = path.circuit, b = path.bbox;
  if (low) g.scale(0.5, 0.5);
  const stops = [0, ...route.sectors, route.lengthM];
  const ink = ['#ff4853', '#ffcf50', '#45dcdb'];
  function rect(x, y, w, h, color) {
    g.fillStyle = color;
    g.fillRect(x, y, w, h);
  }
  function label(txt, x, y, size, maxWidth, color = '#f3f7fd') {
    g.fillStyle = color;
    g.font = '800 ' + size + 'px Arial, sans-serif';
    g.textBaseline = 'middle';
    g.fillText(txt, x, y, maxWidth);
  }

  const bg = g.createLinearGradient(0, 0, 768, 416);
  bg.addColorStop(0, '#18283d'); bg.addColorStop(1, '#0a111c');
  rect(0, 0, 768, 416, bg);
  rect(0, 0, 768, 82, '#10131c');
  rect(0, 0, 14, 82, ink[0]);
  label(route.short.toUpperCase(), 34, 44, 54, 445);
  const src = atlas.canvas, [u0, v0, u1, v1] = atlas.uv('board:series');
  g.drawImage(src, u0 * src.width, (1 - v1) * src.height, (u1 - u0) * src.width, (v1 - v0) * src.height, 483, 10, 278, 62);
  label('LAP LENGTH', 32, 136, 22, 179, '#acbed5');
  label((route.lengthM / 1000).toFixed(3), 29, 183, 57, 144);
  label('KM', 182, 192, 23, 50, '#acbed5');
  label('TURNS', 32, 251, 22, 179, '#acbed5');
  label(String(route.corners.length), 30, 298, 57, 179);

  // Uniform scale and north up, including for tall street circuits.
  for (let x = 252; x < 768; x += 38) rect(x, 82, 1, 271, '#22314a');
  for (let y = 103; y < 353; y += 38) rect(252, y, 516, 1, '#22314a');
  const scale = Math.min(446 / (b.maxX - b.minX), 216 / (b.maxZ - b.minZ));
  const X = i => 510 + (path.px[i] - (b.minX + b.maxX) / 2) * scale;
  const Y = i => 217 + (path.pz[i] - (b.minZ + b.maxZ) / 2) * scale;
  g.lineCap = g.lineJoin = 'round';
  for (let n = 0; n < 3; n++) {
    const from = Math.round(stops[n] / path.ds), to = n === 2 ? path.n : Math.round(stops[n + 1] / path.ds);
    g.beginPath(); g.moveTo(X(from), Y(from));
    for (let i = from + 1; i <= to; i++) g.lineTo(X(i % path.n), Y(i % path.n));
    g.strokeStyle = ink[n]; g.lineWidth = 8; g.stroke();

    const x = n * 256;
    rect(x, 353, 256, 63, '#10131c');
    rect(x, 353, 256, 6, ink[n]);
    label('S' + (n + 1), x + 32, 390, 30, 56, ink[n]);
    label((stops[n + 1] - stops[n]) + ' m', x + 94, 390, 28, 146);
  }
  g.fillStyle = '#fff';
  g.beginPath(); g.arc(X(0), Y(0), 9, 0, 2 * Math.PI); g.fill();
  g.strokeStyle = '#0a111c'; g.lineWidth = 4; g.stroke();
  for (let y = 0; y < 416; y += 4) rect(0, y, 768, 1, 'rgba(0,0,0,0.13)');
  return toTex(c, { repeat: false, aniso: low ? 2 : 4 });
}
