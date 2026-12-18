import assert from 'node:assert/strict';
import { PerspectiveCamera } from 'three';
import { createDirector } from '../js/race/director.js';
import { createRace, config } from './fm_race_engineer-helpers.mjs';

// Use the director and actual box stations, including the wrapped pit straight.
for (const circuitId of ['monza', 'monaco', 'spa']) {
  const { path } = createRace(config({ circuitId })).R;
  const car = { id: 'a', teamId: 'ferrari', pos: 1, inPit: true, isPlayer: true };
  const camera = new PerspectiveCamera(44, 16 / 9, 0.1, 3000);
  const box = path.pit.box(0, {});
  const director = createDirector({ camera, path, cars: [car] });
  function frame(offset, timed = false) {
    const s = path.wrap(box.s + offset);
    const p = path.at(s, {});
    Object.assign(car, { s, d: box.d, h: p.h, x: p.x + p.nx * box.d, z: p.z + p.nz * box.d, y: p.y,
      v: offset ? 8 : 0, pitPhase: offset < 0 ? 'in' : offset ? 'out' : 'stop', pit: offset ? null : { dur: 2.6 } });
    director.update(1 / 60, { phase: 'racing', speed: 1, timed });
    assert.ok(camera.matrixWorld.elements.every(Number.isFinite));
    return director.shot.type;
  }
  for (const mode of ['auto', 'tv', 'pit']) {
    director.setCamera(mode);
    assert.equal(frame(-40), 'chase');
    assert.equal(frame(-10), 'pit');
    assert.equal(frame(0), 'pit');
    assert.ok(camera.position.y - car.y < 4, 'automatic service shot sees underneath the gantry');
    for (let i = 0; i < 150; i++) {
      assert.equal(frame(0), 'pit');
      assert.equal(director.cut, false, 'no repeated cuts with the car up on jacks');
    }
    assert.equal(frame(4), 'pit');
    assert.equal(frame(8), 'chase');
  }
  director.pitOverhead = true;
  assert.equal(frame(0), 'pit');
  assert.ok(camera.position.y - car.y > 8, 'explicit overhead still works');
  director.pitOverhead = null;
  director.setCamera('chase');
  assert.equal(frame(0), 'chase');
  director.setCamera('auto');
  assert.equal(frame(0, true), 'chase', 'practice release is not a tyre change');
  console.log('service camera:', circuitId, 'passed');
}
