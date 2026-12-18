// Only the path and its foreground geometry. No renderer, car or physics world.
import assert from 'node:assert/strict';
import { CIRCUITS } from '../js/circuits/index.js';
import { TrackPath } from '../js/trackpath.js';
import { Batch } from '../js/scenery/batch.js';
import { buildStations, buildKerbs } from '../js/scenery/ribbon.js';
import { planScenery } from '../js/scenery/plan.js';
import { buildBarriers } from '../js/scenery/barriers.js';
import { dressBarrierRuns } from '../js/scenery/edge-furniture.js';
import { sceneryFor } from '../js/scenery/themes.js';
import { BARRIER_SPECS } from '../js/drive/world/kit/barriers.js';

// All nine laptop-tier models share the same static, dual-material zone budget.
for (const [id, spec] of Object.entries(BARRIER_SPECS)) {
  const prim = spec.build(1).b.toPrimitives();
  const tris = prim.reduce((sum, p) => sum + p.tris, 0);
  assert(tris > 0 && tris <= 52 && prim.length <= 2, id + ': ' + tris);
  for (const p of prim) {
    const { position, normal } = p.geometry.attributes;
    assert(position.array.every(Number.isFinite) && normal.array.every(Number.isFinite), id);
    assert(p.geometry.index.array.every(i => i < position.count), id);
    p.geometry.dispose();
  }
}

const atlas = { aspect: 512 / 113, seq: ['board:a', 'board:b'],
  uv: name => name === 'board:a' ? [0, 0, 0.5, 0.125] : [0.5, 0.25, 1, 0.375] };
const makeBatch = () => new Batch().define('sign', { uv: true }).define('prop', { color: true })
  .define('paint', { color: true }).define('kerb', { uv: true }).define('rail', { uv: true });
let panels = 0, metres = 0, variants = 0;
for (const entry of CIRCUITS) {
  const circuit = await entry.load(), path = new TrackPath(circuit);
  const walls = path.lay.wall.map(w => Float64Array.from(w));
  for (const quality of ['med', ...(['suzuka', 'monaco'].includes(entry.id) ? ['low'] : [])]) {
    const scn = sceneryFor(circuit, path, quality);
    const plan = planScenery(path, scn, quality);
    const prev = plan.fence.map(f => Uint8Array.from(f));
    const stations = buildStations(path, quality), batch = makeBatch();
    const opts = { low: quality === 'low', atlas, kerbTile: scn.kerb.length * 1.8 };
    buildBarriers(path, stations, batch, scn, null, opts);
    const runs = scn.propLayout.barriers;
    assert(runs.some(r => r.piece === 'pit_wall_2m'), entry.id);
    assert.equal(scn.propLayout.extraSolids, undefined);
    for (const side of [0, 1]) {
      assert.deepEqual(path.lay.wall[side], walls[side]);
      for (let i = 0; i < path.n; i++) {
        if (prev[side][i] === plan.fence[side][i]) continue;
        assert(!path.walls && !prev[side][i] && !path.bridgeMask[i] && plan.occ[side][i] <= 1);
        assert(path.freeRaw[side][i] - walls[side][i] > 2.15);
        if (!opts.low) metres += path.ds;
      }
    }
    const repeat = makeBatch();
    dressBarrierRuns(path, scn, repeat, runs, opts);
    let count = 0;
    for (const [id, b] of repeat.buckets) {
      assert(['sign', 'prop'].includes(b.key));
      assert.deepEqual(b.pos, batch.buckets.get(id).pos);
      assert.deepEqual(b.uv, batch.buckets.get(id).uv);
      assert(b.pos.every(Number.isFinite) && b.nor.every(Number.isFinite));
      assert(b.idx.every(v => v >= 0 && v < b.count));
      if (b.key !== 'sign') continue;
      count += b.count / 4;
      assert(b.uv.every(v => v >= 0 && v <= 1));
      for (let i = 0; i < b.pos.length; i += 12) {
        const width = Math.hypot(b.pos[i] - b.pos[i + 3], b.pos[i + 2] - b.pos[i + 5]);
        const height = b.pos[i + 10] - b.pos[i + 1];
        assert(width > 2.4 && width < 7 && height > 0.5 && height < 1.05, entry.id);
      }
    }
    assert(count > 25, entry.id);
    if (!opts.low) panels += count;
    buildKerbs(path, stations, batch, { low: opts.low, blocks: scn.kerb.length });
    for (const b of batch.buckets.values()) if (b.key === 'paint') {
      assert(b.pos.every(Number.isFinite) && b.col.every(Number.isFinite));
      assert(b.idx.every(v => v >= 0 && v < b.count));
    }
    variants++;
  }
}
console.log('Foreground:', CIRCUITS.length, 'circuits,', variants, 'builds;', panels,
  'medium panels,', Math.round(metres), 'm extended fencing');
