// Test the real projection / terrain fit and the lifetime of reflection
// targets with a spy renderer. GPU readbacks are a separate visual test.
import assert from 'node:assert/strict';
import * as T from 'three';
import { TrackPath } from '../js/trackpath.js';
import { CIRCUITS } from '../js/circuits/index.js';
import { createPlanarMirror } from '../js/drive/look/mirror.js';

const scene = new T.Scene(), sky = new T.Group(), rain = new T.Group();
sky.name = 'skyDome';
sky.position.set(27,11,8);
rain.userData.skipMirror = true;
scene.add(sky,rain);
const camera = new T.PerspectiveCamera(63,16/9,.5,9000);
let passes = 0, target = null, reach;
const r = {
  getContext: () => null, capabilities:{ isWebGL2:true }, extensions:{ has:()=>true },
  getDrawingBufferSize: size => size.set(1920,1080),
  getRenderTarget: () => target,
  setRenderTarget: rt => { target = rt; },
  autoClear:false, xr:{ enabled:false }, shadowMap:{ autoUpdate:true },
  render(sc,cam) {
    if (sc !== scene) return; // low tier separable blur
    assert.equal(rain.visible,false);
    assert.ok(target && !r.shadowMap.autoUpdate);
    assert.equal(cam.far,reach);
    assert.ok(cam.zoom < camera.zoom);
    assert.ok(cam.projectionMatrix.elements.every(Number.isFinite));
    assert.ok(cam.position.distanceTo(sky.position) < 1e-6);
    passes++;
  }
};
let swaps = 0;
for (const circuit of CIRCUITS) {
  const path = new TrackPath(await circuit.load());
  const mirror = createPlanarMirror({ renderer:r,track:{ path } });
  const before = passes;
  const a = {}, b = {};
  for (const [q,far] of [['low',180],['med',245],['high',315]]) {
    mirror.setQuality(q); reach = far;
    for (let i=0;i<360;i++) {
      const s=path.length-110+i*(82/60);
      path.at(path.wrap(s),a);
      path.at(path.wrap(s+17),b);
      camera.position.set(a.x,a.y+1.08,a.z);
      camera.lookAt(b.x,b.y+.98,b.z);
      const previous = mirror.texture;
      mirror.setBudget(Math.floor(i/40)%3);
      if(previous) assert.ok(mirror.ready && previous===mirror.texture);
      mirror.render(r,scene,camera,{frameIndex:i});
      if(previous && previous!==mirror.texture) swaps++;
      const n=mirror.plane;
      const height=n.x*camera.position.x+n.y*camera.position.y+n.z*camera.position.z+n.w;
      assert.ok(height>=.099 && n.y>.9,circuit.id);
      assert.ok(mirror.ready && mirror.matrix.elements.every(Number.isFinite));
      assert.equal(mirror.mips,q!=='low');
      assert.equal(mirror.lastRedrawFrame,i);
      assert.equal(target,null);
      assert.ok(rain.visible && r.shadowMap.autoUpdate && !r.autoClear);
      assert.deepEqual(sky.position.toArray(),[27,11,8]);
    }
    assert.deepEqual(mirror.getRedrawFrames(360),Array.from({length:360},(_,i)=>i));
  }
  assert.equal(passes-before,1080);
  mirror.dispose();
  assert.ok(!mirror.ready && !mirror.texture);
}
assert.ok(swaps>=600);
console.log('PASS', CIRCUITS.length, 'tracks,',passes,'mirror frames,',swaps,'target swaps');
