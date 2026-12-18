import assert from 'node:assert/strict';
import { fittedAssetURL, normalizeAssetKey } from '../js/drive/perf/loaders.js';
const asset = p => new URL('../assets/' + p, import.meta.url).href;
for (const path of [
  'models/parts/mechanic_close.glb','models/parts/mechanic_medium.glb',
  'models/parts/mechanic_distance.glb','models/parts/mechanic_cloth.webp',
  'models/parts/steering_wheel.glb','textures/controls/wheel_print.ktx2',
  'textures/controls/wheel_print_1024.png'
]) {
  const base = asset(path) + '?quality=high#shape';
  const prev = fittedAssetURL(base,'0011223344');
  const next = fittedAssetURL(prev,'ff22556677');
  assert.notEqual(next,prev);
  assert.equal(fittedAssetURL(base),base);
  assert.equal(normalizeAssetKey(next),normalizeAssetKey(base));
  assert.equal(next,asset(path)+'?quality=high&fit=ff22556677#shape');
}
for (const url of [asset('models/parts/driver_body.glb.p01.bin'), asset('models/parts/car_body.glb'),
  'data:application/octet-stream;base64,AA==', 'textures/controls/wheel_print.png']) {
  assert.equal(fittedAssetURL(url,'aa00bb11cc'),url);
}
console.log('Fit cache: new mesh and print URLs, unchanged cache keys and unrelated downloads passed.');
