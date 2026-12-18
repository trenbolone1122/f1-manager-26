import assert from 'node:assert/strict';
import { createCanvas, ImageData } from '@napi-rs/canvas';
import * as THREE from 'three';
import { CIRCUITS } from '../js/circuits/index.js';
import { buildTrack } from '../js/track.js';
import { createNature } from '../js/drive/world/nature.js';

globalThis.document = { createElement: () => createCanvas(128, 128), fonts: { ready: Promise.resolve() } };
globalThis.ImageData = ImageData;
const track = await buildTrack(await CIRCUITS.find(c => c.id === 'monza').load(), { quality: 'high' });
const camera = new THREE.PerspectiveCamera(56, 16 / 9, 0.15, 8000);
const sky = { nightFactor: 0, preset: 'clear' };
const scene = new THREE.Scene();
const nature = await createNature({ renderer: null, scene, sky, track, quality: 'high' });
const pools = nature.group.children.filter(m => m.isInstancedMesh && m.geometry.getAttribute('aInstFadeOut'));
assert.ok(pools.length > 0);
const uploaded = new Map();
let checks = 0, copied = 0, capacity = 0;
for (let f = 0; f < 135; f++) {
  const a = track.path.at(track.path.wrap(f * 1.8 + (f >= 65 ? 705 : -130)), {});
  sky.nightFactor = Math.min(1, Math.max(0, (f - 75) / 40));
  camera.position.set(a.x, a.y + 2.2, a.z);
  camera.lookAt(a.x + a.tx * 20, a.y + 2, a.z + a.tz * 20);
  nature.update(1 / 60, camera);
  if (f % 5 === 3) continue; // GPU skips a pass; next commit must include both ranges.
  for (const m of pools) {
    if (!m.visible || !m.count) continue;
    for (const att of [m.instanceMatrix, m.instanceColor, m.geometry.getAttribute('aInstFadeOut'), m.geometry.getAttribute('aDitherSign')]) {
      const src = att.array, size = m.count * att.itemSize;
      if (!uploaded.has(att)) uploaded.set(att, src.slice());
      const gpu = uploaded.get(att);
      for (const { start, count } of att.updateRanges) {
        assert.ok(start >= 0 && start + count <= src.length);
        gpu.set(src.subarray(start, start + count), start);
        copied += count;
      }
      att.clearUpdateRanges();
      capacity += src.length;
      assert.deepEqual(gpu.subarray(0, size), src.subarray(0, size));
      checks++;
    }
  }
}
assert.ok(checks > 100 && copied > 0 && copied < capacity * 0.5);
console.log('Vegetation: %d live attribute checks, %s%% of full-pool upload volume.', checks, (100 * copied / capacity).toFixed(2));
nature.dispose();
track.dispose();
