import assert from 'node:assert/strict';
import { TrackPath } from '../js/trackpath.js';
import { PLACE_IDS } from '../js/scenery/places/index.js';
import { videoBoard } from '../js/scenery/video-board.js';

const labels = [], points = [];
const noop = () => {};
const ctx = {
  createLinearGradient: () => ({ addColorStop: noop }),
  drawImage: noop, fillRect: noop, stroke: noop, scale: noop, beginPath: noop, fill: noop, arc: noop,
  fillText: text => labels.push(text),
  lineTo: (x, y) => points.push([x, y]), moveTo: noop,
};
globalThis.document = { createElement: () => ({ getContext: () => ctx }) };
const atlas = { canvas: { width: 512, height: 128 }, uv: () => [0, 0, 1, 1] };
for (const id of PLACE_IDS) {
  const circuit = (await import('../js/circuits/' + id + '.js')).default;
  const path = new TrackPath(circuit);
  for (const quality of ['low', 'high']) {
    labels.length = points.length = 0;
    const screen = videoBoard(path, atlas, quality);
    assert.equal(screen.image.width, quality === 'low' ? 384 : 768);
    assert.equal(labels[0], circuit.short.toUpperCase());
    assert.equal(Number(labels[2]), circuit.lengthM / 1000);
    assert.equal(Number(labels[5]), circuit.corners.length);
    const sectors = labels.filter(t => t.endsWith(' m'));
    assert.equal(sectors.length, 3);
    assert.equal(sectors.reduce((length, t) => length + parseInt(t, 10), 0), circuit.lengthM);
    assert.equal(points.length, path.n);
    assert.ok(points.every(([x, y]) => 286 <= x && x <= 734 && 108 <= y && y <= 326));
    screen.dispose();
  }
}
console.log('ok  venue display: labels, sector lengths and full route fit for ' + PLACE_IDS.size + ' circuits');
