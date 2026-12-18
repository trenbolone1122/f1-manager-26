// node --expose-gc tests/track-specific.mjs [--quality=med] [albert-park monaco ...]
// --models-only checks all boat masters without baking the 25 circuit scenes.
import assert from 'node:assert/strict';
import { createCanvas, ImageData } from '@napi-rs/canvas';
import { Batch } from '../js/scenery/batch.js';
import { addWatercraft, clearBerth, fitsWater } from '../js/scenery/watercraft.js';
import { CIRCUITS } from '../js/circuits/index.js';
import { buildTrack } from '../js/track.js';

const args = process.argv.slice(2);
const quality = args.find(k => k.startsWith('--quality='))?.split('=')[1] ?? 'high';
const names = args.filter(k => !k.startsWith('--'));
assert.ok(['low','med','high'].includes(quality));
for (const id of names) assert.ok(CIRCUITS.some(c => c.id === id), id);

function checkModel(quality,len,mirror,night) {
  const batch = new Batch(), stats = {};
  for (const key of ['prop','pk_metal','pk_glass','emis']) batch.define(key,{color:true});
  const rgb = [.1,.2,.3], sail = len === 11;
  addWatercraft(batch,stats,{x:45,y:0,z:-72,len,rot:.83,quality,mirror,night,
    sail,pbr:true,hull:rgb,stripe:rgb,cloth:rgb,accent:rgb});
  let tris = 0, min = Infinity, max = -Infinity;
  for (const {idx,pos,nor,col,count} of batch.buckets.values()) {
    assert.equal(pos.length,count*3);
    assert.equal(nor.length,pos.length);
    assert.equal(col.length,pos.length);
    assert.ok(pos.every(Number.isFinite) && nor.every(Number.isFinite) && col.every(Number.isFinite));
    assert.ok(idx.every(i => i >= 0 && i < count));
    for (let i = 0; i < pos.length; i+=3) {
      min = Math.min(min,pos[i+1]);
      max = Math.max(max,pos[i+1]);
      assert.ok(Math.abs(Math.hypot(nor[i],nor[i+1],nor[i+2])-1) < 1e-5);
    }
    for (let i = 0; i < idx.length; i+=3) {
      const a = idx[i]*3, b = idx[i+1]*3, c = idx[i+2]*3;
      const ux = pos[b]-pos[a], uy = pos[b+1]-pos[a+1], uz = pos[b+2]-pos[a+2];
      const vx = pos[c]-pos[a], vy = pos[c+1]-pos[a+1], vz = pos[c+2]-pos[a+2];
      const area = (uy*vz-uz*vy)*nor[a]+(uz*vx-ux*vz)*nor[a+1]+(ux*vy-uy*vx)*nor[a+2];
      assert.ok(area > 1e-10, 'Collapsed face or winding opposed to its normal');
    }
    tris += idx.length/3;
  }
  assert.equal(tris,stats.watercraft[0].tris);
  assert.ok(min < 0 && max > len*(sail ? 1.25 : .12));
  return tris;
}

for (const len of [11,19,36,56]) {
  const counts = ['low','med','high'].map(t => {
    const n = checkModel(t,len,false,false);
    assert.equal(checkModel(t,len,true,true),n);
    return n;
  });
  assert.ok(counts[0] < counts[1] && counts[1] < counts[2] && counts[1] >= 800 && counts[2] >= 1700);
  console.log(len+'m', 'low/med/high', counts.join('/'));
}
if (args.includes('--models-only')) process.exit(0);

globalThis.document = {createElement: () => createCanvas(128,128), fonts:{ready:Promise.resolve()}};
globalThis.ImageData = ImageData;
const waterVenues = new Set(['albert-park','miami','montreal','monaco','jeddah','yas-marina','zandvoort']);
let places = 0, boats = 0;
for (const row of CIRCUITS) {
  const id = row.id;
  if (names.length && !names.includes(id)) continue;
  const track = await buildTrack(await row.load(),{quality});
  try {
    const place = track.place.stats, backdrop = track.stats.backdrop;
    assert.equal(track.place.id,id);
    assert.ok(place.ok && place.tris > 0 && place.calls > 0,id);
    const group = track.group.getObjectByName('place:'+id);
    let actual = 0;
    group.traverse(o => {
      if (!o.isMesh) return;
      const g = o.geometry, p = g.attributes.position;
      assert.ok(p.array.every(Number.isFinite),id);
      if (g.index) assert.ok(g.index.array.every(i => i < p.count),id);
      actual += (g.index?.count ?? p.count)/3 * (o.isInstancedMesh ? o.count : 1);
    });
    assert.equal(actual,place.tris,id);
    const fleet = [...place.watercraft ?? [],...backdrop.watercraft ?? []];
    assert.equal(fleet.length > 0,waterVenues.has(id),id);
    assert.equal(backdrop.yachts,backdrop.watercraft?.length ?? 0,id);
    const water = [];
    for (const b of fleet) {
      const {x,y,z,len,rot,dry,localWater,tris} = b;
      assert.ok([x,y,z,len,rot].every(Number.isFinite) && len > 0);
      assert.ok(tris >= (quality === 'low' ? 100 : 800));
      if (dry || localWater) {
        assert.equal(id,'miami');
        assert.ok(track.scenery.reserve.trackGap(x,z) > 0);
        continue;
      }
      assert.ok(fitsWater(track.terrain,track.scenery,x,z,rot,len),id+' runs ashore');
      assert.ok(clearBerth(water,x,z,rot,len),id+' intersecting hulls at '+x+','+z);
      assert.ok(Math.abs(y-track.scenery.waterY) < .15);
      water.push(b);
    }
    const sail = fleet.filter(b => b.sail).length;
    const afloat = fleet.filter(b => !b.localWater && !b.dry);
    if (afloat.length) {
      const contacts = track.group.getObjectByName('waterline-contacts');
      assert.equal(contacts.geometry.index.count,afloat.length*6,id);
      for (const a of Object.values(contacts.geometry.attributes)) assert.ok(a.array.every(Number.isFinite),id);
      assert.equal(contacts.material.depthWrite,false);
    }
    if (id === 'albert-park') {
      assert.equal(fleet.length,quality === 'low' ? 12 : 28);
      assert.equal(sail,fleet.length*.75);
      const zs = fleet.map(b=>b.z);
      assert.ok(Math.max(...zs)-Math.min(...zs) > 1200);
    }
    const tris = fleet.map(b=>b.tris);
    console.log(id,'place',actual,'calls',place.calls,'warnings',place.warnings.length,
      'sail/motor',sail+'/'+(fleet.length-sail),fleet.length ? 'tris/boat '+Math.min(...tris)+'–'+Math.max(...tris) : '');
    boats += fleet.length;
    places++;
  } finally {
    track.dispose();
    global.gc?.();
  }
}
assert.equal(places,names.length || 25);
console.log('Verified',quality,places,'places and',boats,'watercraft');
