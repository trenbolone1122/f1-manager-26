import assert from 'node:assert/strict';
import { Buf, addBox } from '../js/scenery/batch.js';
import { STYLE } from '../js/scenery/facades.js';
import { streetFront, addWallBand } from '../js/scenery/frontages.js';

const rot = 0.71, c = Math.cos(rot), s = Math.sin(rot);
const path = {
  project: () => ({ s: 0 }),
  at: () => ({ x: 20 * c, z: -20 * s, tx: s, tz: c }),
};
const color = [0.55, 0.62, 0.83], offsets = [0.25, 0.375, 0.75, 0];
const surface = () => new Buf({ color: true, uv: true });
const approx = (a, b) => Math.abs(a - b) < 1e-6;
function check(buf, w, d, height) {
  const { pos, nor, idx } = buf;
  for (const a of [pos, nor, buf.col, buf.uv || []]) assert.ok(a.every(Number.isFinite));
  for (let i = 0; i < pos.length; i += 3) {
    assert.ok(approx(Math.hypot(nor[i], nor[i + 1], nor[i + 2]), 1));
    const u = pos[i] * c - pos[i + 2] * s, v = pos[i] * s + pos[i + 2] * c;
    assert.ok(Math.abs(u) <= w / 2 + 0.25 && Math.abs(v) <= d / 2 + 0.25, 'outside allowance');
    assert.ok(pos[i + 1] >= -1e-6 && pos[i + 1] <= height + 1e-6, 'changed floor pitch');
  }
  for (let i = 0; i < idx.length; i += 3) {
    const a = 3 * idx[i], b = 3 * idx[i + 1], d = 3 * idx[i + 2];
    const x = pos[b] - pos[a], y = pos[b + 1] - pos[a + 1], z = pos[b + 2] - pos[a + 2];
    const u = pos[d] - pos[a], v = pos[d + 1] - pos[a + 1], w = pos[d + 2] - pos[a + 2];
    const dot = nor[a] * (y * w - z * v) + nor[a + 1] * (z * u - x * w) + nor[a + 2] * (x * v - y * u);
    assert.ok(dot > 1e-8, 'reversed or collapsed triangle ' + i / 3);
  }
}

for (const [style, st] of Object.entries(STYLE)) {
  const w = 5 * st.bay, d = 7 * st.bay, h = st.floor;
  const plan = streetFront(path, 0, 0, w, d, rot, style, 'high');
  assert.equal(plan.main, 0);
  assert.ok(approx(plan.distance, 20 - w / 2));
  for (const [quality, limit] of [['high', style === 'glass' ? 175 : 135], ['med', 60], ['low', 24]]) {
    const at = distance => streetFront(path, 0, 0, w, d, rot, style, quality, false, distance);
    assert.equal(at(limit + 0.1), null);
    assert.equal(at(limit).distance, limit);
    assert.ok(at(10).near);
    assert.ok(!at(limit).near);
  }
  assert.equal(streetFront(path, 0, 500, w, d, rot, style, 'high'), null);

  const wall = surface(), trim = new Buf({ color: true });
  const build = front => addWallBand(wall, trim, front, style, 0, h, 0, rot, 5, 7, offsets, 1, 3, 4, color);
  build(null);
  const base = surface(), faceUV = {};
  for (const [i, face] of [0, 1, 4, 5].entries()) {
    faceUV[face] = [offsets[i], 1 / st.rows, offsets[i] + (i < 2 ? 7 : 5) / st.cols, 4 / st.rows];
  }
  addBox(base, 0, h + 3 * h / 2, 0, w / 2, 3 * h / 2, d / 2, rot, { color, skip: [2, 3], faceUV });
  assert.deepEqual(wall, base, style + ': distant walls retain the original geometry and UVs');
  assert.equal(trim.count, 0);

  build(plan);
  assert.ok(trim.count > 0, style + ': close walls have physical relief');
  if (style === 'hotel') {
    // Starting at bay two: open, pier, three open, pier, open.
    const rails = wall.nor.filter((n, i) => i % 3 === 0 && Math.abs(n - c) < 1e-6).length - 8;
    assert.equal(rails, 3 * 3 * 4, 'three balcony runs per floor, no rails across piers');
  }
  for (const b of [wall, trim]) check(b, w, d, 4 * h);

  // Force the four UV directions, an oblique corner and different outer
  // dimensions and floor pitch than the material's nominal grid.
  const W = 15.7, D = 20.1, pitch = 3.49;
  for (const [sx, sz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, -1]]) {
    const pose = { ...path, at: () => ({ x: 23 * (sx * c + sz * s), z: 23 * (sz * c - sx * s), tx: s, tz: c }) };
    const front = streetFront(pose, 0, 0, W, D, rot, style, 'high', false, 11);
    if (sx) assert.ok(front.sides[sx < 0 ? 1 : 0]);
    if (sz) assert.ok(front.sides[sz < 0 ? 3 : 2]);
    const skin = surface(), detail = new Buf({ color: true });
    addWallBand(skin, detail, front, style, 0, 0, 0, rot, 5, 7, offsets, 0, 3, 3, color, color, W, D, pitch);
    for (const b of [skin, detail]) check(b, W, D, 3 * pitch);
    const top = skin.pos.filter((v, i) => i % 3 === 1);
    assert.ok(approx(Math.max(...top), pitch * 3) && approx(Math.min(...top), 0));
    assert.ok(detail.idx.length / 3 > 120 && detail.idx.length / 3 < 6000);
    if (style === 'stone' || style === 'stucco')
      assert.ok(detail.nor.some((v, i) => i % 3 === 1 && v < -0.2 && v > -0.96), 'curved intrados');
    for (let k = 0; k < 4; k++) {
      if (!front.sides[k]) continue;
      const sign = k % 2 ? -1 : 1, ax = sign * (k < 2 ? c : s), az = sign * (k < 2 ? -s : c);
      const radius = (k < 2 ? W : D) / 2, span = k < 2 ? D : W;
      let recess = 0;
      for (let v = 0; v < skin.count; v++) {
        const i = v * 3;
        if (!approx(skin.pos[i + 1], 0) || !approx(skin.nor[i], ax) || !approx(skin.nor[i + 2], az)) continue;
        const x = skin.pos[i], z = skin.pos[i + 2];
        const u = (z * ax - x * az) / span + 0.5;
        assert.ok(approx(skin.uv[v * 2], offsets[k] + u * (k < 2 ? 7 : 5) / st.cols), 'lobby atlas drift');
        recess = Math.max(recess, radius - (ax * x + az * z));
      }
      assert.ok(recess >= 0.15, style + ': real recessed lobby required');
    }
  }

  // Repeating structural profiles are bounded on a large distant frontage.
  const distant = streetFront(path, 0, 0, W, D, rot, style, 'high', false, 125);
  const far = surface(), farTrim = new Buf({ color: true });
  addWallBand(far, farTrim, distant, style, 0, 0, 0, rot, 10, 50, offsets, 0, 6, 6, color);
  assert.ok(farTrim.idx.length > 0 && farTrim.idx.length / 3 < 800, style + ': wide frontage budget');
}
console.log('ok  four street elevations: tier limits, facade UVs, curved reveals, podium pitch, winding, bounds and large-site budgets');
