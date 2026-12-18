// Only the static spectator geometry, no renderer, textures or simulation.
import assert from 'node:assert/strict';
import { CIRCUITS } from '../js/circuits/index.js';
import { Buf } from '../js/scenery/batch.js';
import { buildGallery, dressGrandstand, eventPalette, pitTerraces } from '../js/scenery/event-architecture.js';
import { addWallBand, streetFront } from '../js/scenery/frontages.js';
import { STYLE } from '../js/scenery/facades.js';
import { retainingArcade } from '../js/scenery/monaco-retaining.js';

const make = () => new Buf({ color: true, uv: true });
function check(buf, bounds) {
  const { pos: p, nor: n, idx, uv, col, count } = buf;
  assert.equal(p.length, count * 3);
  assert.equal(n.length, p.length);
  assert.equal(uv.length, count * 2);
  assert.equal(col.length, p.length);
  assert.ok([p, n, uv, col].every(v => v.every(Number.isFinite)));
  for (let i = 0; i < p.length; i += 3) {
    assert.ok(Math.abs(Math.hypot(n[i], n[i + 1], n[i + 2]) - 1) < 0.00001);
    bounds(p[i], p[i + 1], p[i + 2]);
  }
  // Reject zero area or back-facing triangles even in mirrored frames.
  for (let i = 0; i < idx.length; i += 3) {
    const a = 3 * idx[i], b = 3 * idx[i + 1], c = 3 * idx[i + 2];
    const x = p[b] - p[a], y = p[b + 1] - p[a + 1], z = p[b + 2] - p[a + 2];
    const u = p[c] - p[a], v = p[c + 1] - p[a + 1], w = p[c + 2] - p[a + 2];
    assert.ok((y * w - z * v) * n[a] + (z * u - x * w) * n[a + 1] + (x * v - y * u) * n[a + 2] > 1e-8);
  }
}

function gallery(id, sg, low, night, seed, levels, width) {
  const h = 1.708, c = Math.cos(h), s = Math.sin(h);
  const depth = levels === 2 ? 13.5 : 10.5;
  const buffers = { solid: make(), windows: make(), lamps: make(), crowd: make() };
  const top = buildGallery({ x: 86, y: 4, z: 213, width, depth, h, sg, levels, seed, skirt: 1.7 },
    eventPalette(id), buffers, night, low);
  let tris = 0;
  for (const buf of Object.values(buffers)) {
    tris += buf.idx.length / 3;
    check(buf, (x, y, z) => {
      assert.ok(y > 2 && y <= top + 4.001);
      assert.ok(Math.abs((x - 86) * s + (z - 213) * c) < width / 2 + 1.5);
      assert.ok(Math.abs((x - 86) * c - (z - 213) * s) < depth / 2 + 2);
    });
  }
  assert.ok(tris < (low ? 1750 : 2600));
  assert.ok(buffers.crowd.count >= 4 * levels && buffers.windows.count > 0);
  assert.equal(buffers.lamps.count > 0, night);
  return buffers;
}

const palettes = new Set(), profiles = new Set();
for (const { id } of CIRCUITS) {
  const palette = eventPalette(id);
  palettes.add(JSON.stringify(palette));
  profiles.add(palette.section);
  for (const sg of [-1, 1]) {
    const frame = {
      bx: sg, bz: 0, p: (a, b, y) => [sg * b, y, a],
      n: (a, b, y) => { const d = Math.hypot(a, b, y); return [sg * b / d, y / d, a / d]; },
    };
    const pit = make(), crowd = make();
    pitTerraces(frame, pit, crowd, 8.5, 3, sg === 1 ? 0.36 : 1, palette.stripe, palette);
    for (const buf of [pit, crowd]) check(buf, (x, y, z) => {
      assert.ok(y >= 5.9 && Math.abs(z) <= 8.5 && x * sg > -2.63);
    });
    for (const [rows, roof] of [[12, false], [14, true], [22, true]]) {
      const buf = make();
      dressGrandstand(frame, buf, { rows, roof, len: 30 }, palette, 1, sg < 0, sg === 1);
      check(buf, (x, y, z) => {
        assert.ok(y > 2.8 && Math.abs(z) < 15.2);
        if (x * sg < 0) assert.ok(y > 11);
      });
    }
    gallery(id, sg, true, false, 145, 2, 18);
    gallery(id, sg, false, true, 145, 2, 51);
  }
}
assert.equal(palettes.size, CIRCUITS.length);
assert.equal(profiles.size, 5);
for (const low of [false, true]) {
  const q = { x: -335, z: -97, hx: 9.98, hz: 9.98, rot: 0.84, y: 23.5, drop: 13.5, low };
  const b = make(), c = Math.cos(q.rot), s = Math.sin(q.rot);
  const all = retainingArcade(b, { sample: () => ({ y: 6 }) }, q);
  assert.equal(all, 12);
  check(b, (x, y, z) => {
    const u = Math.abs((x - q.x) * c - (z - q.z) * s);
    const v = Math.abs((x - q.x) * s + (z - q.z) * c);
    assert.ok(y >= q.y - q.drop && y <= q.y);
    assert.ok(u <= q.hx + 1e-6 && v <= q.hz + 1e-6);
    assert.ok(u >= q.hx - 0.681 || v >= q.hz - 0.681);
  });
  const buried = make();
  assert.equal(retainingArcade(buried, { sample: () => ({ y: q.y }) }, q), 0);
  assert.equal(buried.idx.length / 3, 8);
}
const original = gallery('sakhir', 1, true, true, 1192, 1, 42);
gallery('monza', -1, false, false, 331, 2, 36);
assert.deepEqual(original, gallery('sakhir', 1, true, true, 1192, 1, 42));
for (const style of ['hotel', 'stucco']) {
  const path = { project: () => ({ s: 0 }), at: () => ({ x: 22, z: 0, tx: 0, tz: 1 }) };
  const { bay, floor } = STYLE[style], side = 6 * bay;
  const front = streetFront(path, 0, 0, side, side, 0, style, 'low', true);
  assert.ok(front.near);
  const wall = make(), trim = make(), spectators = make();
  front.guests = () => spectators;
  front.event = eventPalette('monaco');
  addWallBand(wall, trim, front, style, 0, floor, 0, 0, 6, 6, [0, 0, 0, 0], 1, 5, 6, [0.7, 0.7, 0.7]);
  assert.ok(spectators.count > 0);
  for (const buf of [trim, wall, spectators]) check(buf, (x, y, z) => {
    assert.ok(Math.max(Math.abs(x), Math.abs(z)) <= side / 2 + 0.25);
    assert.ok(y > 3 && y < floor * 6 + 0.1);
  });
}
console.log(`Spectator architecture passed: ${palettes.size} venues, ${profiles.size} profiles, both sides, low/detailed tiers, day/night.`);

// Optional focused integration case, e.g. --track albert-park low
const request = process.argv.indexOf('--track');
if (request >= 0) {
  const id = process.argv[request + 1], quality = process.argv[request + 2] || 'low';
  const { createCanvas, ImageData } = await import('@napi-rs/canvas');
  globalThis.document = { createElement: () => createCanvas(128, 128), fonts: { ready: Promise.resolve() } };
  globalThis.ImageData = ImageData;
  const { buildTrack } = await import('../js/track.js');
  const track = await buildTrack(await CIRCUITS.find(c => c.id === id).load(), { quality });
  try {
    const { path, scenery, stats } = track;
    const { gridSuites, eventGalleries, eventFrontage, streetBlocks, balconyGroups } = stats.backdrop;
    assert.ok(Number.isInteger(eventGalleries) && eventGalleries >= gridSuites);
    if (id === 'albert-park') assert.ok(gridSuites >= 3 && eventGalleries >= 12);
    const boxes = eventGalleries ? scenery.backdropBuildings.slice(-eventGalleries) : [];
    assert.equal(boxes.length, eventGalleries);
    let minClearance = Infinity;
    for (const q of boxes) {
      const s = Math.sin(q.rot), c = Math.cos(q.rot);
      for (let i = -4; i <= 4; i++) for (let j = -2; j <= 2; j++) {
        const a = q.hz * i / 4, b = q.hx * j / 2;
        const x = q.x + s * a + c * b, z = q.z + c * a - s * b;
        const p = path.project(x, z), e = path.edge(p.s);
        const clearance = Math.abs(p.d) - (p.d > 0 ? e.wallL : e.wallR);
        assert.ok(clearance >= 5, `wall intrusion at ${p.s}`);
        if (scenery.water) assert.ok(scenery.water(x, z, clearance) <= 0.05, `wet ground at ${p.s}`);
        minClearance = Math.min(minClearance, clearance);
      }
    }
    const retainingArches = stats.backdrop.retainingArches || 0;
    if (id === 'monaco' && quality === 'high') assert.ok(retainingArches > 0);
    if (id !== 'monaco') assert.equal(retainingArches, 0);
    console.log({ id, quality, gridSuites, eventGalleries, eventFrontage, minClearance, streetBlocks, balconyGroups, retainingArches });
  } finally {
    track.dispose();
  }
}
