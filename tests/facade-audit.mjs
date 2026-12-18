// Full-map architectural regression. Runs the real scene builders; excludes
// plinth, roof plant and props from the measured wall geometry. No WebGL.
// node --expose-gc tests/facade-audit.mjs [--report] [--quality=med] [monaco ...]
import assert from 'node:assert/strict';
import { createCanvas, ImageData } from '@napi-rs/canvas';
import { CIRCUITS } from '../js/circuits/index.js';
import { buildTrack } from '../js/track.js';
import { getSkinnedPitPieces } from '../js/drive/world/kit/pitcomplex.js';
import { getPitSkinForCircuit } from '../js/drive/world/kit/pit-skins.js';
import { getProceduralKit } from '../js/drive/world/kit/index.js';

globalThis.document = {createElement:()=>createCanvas(128,128),fonts:{ready:Promise.resolve()}};
globalThis.ImageData = ImageData;
const args=process.argv.slice(2),filter=args.filter(a=>!a.startsWith('--'));
const quality=args.find(a=>a.startsWith('--quality='))?.split('=')[1] || 'high';
const limit={high:125,med:60,low:24}[quality];
assert.ok(limit);
const kit=getProceduralKit(), fail=[];
let circuits=0;
for (const c of CIRCUITS) {
  if (filter.length && !filter.includes(c.id)) continue;
  const elevationAudit=[];
  const t=await buildTrack(await c.load(),{quality,elevationAudit});
  try {
    const place=t.place.stats,bg=t.stats.backdrop;
    assert.ok(place.ok && !place.warnings.length, c.id);
    const near=elevationAudit.filter(a=>a.range<=limit);
    const atRoad=near.filter(a=>a.range<=45);
    const minTris=a=>a.range<45 ? 72 : 32;
    const flat=near.filter(a=>!a.sides || a.relief===0 || a.projection<.04);
    const thin=near.filter(a=>a.wall+a.relief<minTris(a));
    const detail=near.map(a=>a.relief+a.wall).sort((a,b)=>a-b);
    const pick=new Map();
    for(const a of elevationAudit){
      for(const k of ['range','x','y','z','w','d','h','rot','wall','relief','projection']) {
        assert.ok(Number.isFinite(a[k]),c.id+' '+k);
      }
      assert.ok(a.wall>0 && a.bands>0 && a.relief>=0);
      if(a.range>limit)continue;
      const prev=pick.get(a.style), score=Math.min(8,a.h)*a.w/(a.range+20);
      if (!prev || prev.score<score) pick.set(a.style,{...a,score});
    }
    const skin=getSkinnedPitPieces(getPitSkinForCircuit(c.id));
    let pits=0,stands=0,venueTriangles=0;
    for (const item of t.scenery.propLayout.instances) {
      const key=item.piece;
      const crown=key==='pit_garage_bay'?'pit_bay_skin_crown':key==='pit_end_bay'?'pit_end_skin_crown':null;
      if(crown) pits++;
      if(key.startsWith('grandstand_bay_'))stands++;
      const f=(crown?skin[crown]:kit.pieces[key])?.frontage;
      if(f)venueTriangles+=f.triangles;
    }
    const mark=place.landmarkFacades || {faces:0,bays:0,tris:0};
    const result={id:c.id,quality,city:elevationAudit.length,near:near.length,atRoad:atRoad.length,
      authored:near.filter(a=>a.kind==='authored').length,podium:near.filter(a=>a.kind==='podium').length,
      flat:flat.length,thin:thin.length,wallTris:detail.reduce((a,b)=>a+b,0),min:detail[0],median:detail[detail.length>>1],
      materialStyles:[...pick.keys()],pits,stands,venueTriangles,customFaces:mark.faces,customBays:mark.bays,
      customTris:mark.tris,events:bg.eventGalleries||0,sceneTris:t.stats.tris,placeTris:place.tris,
      calls:place.calls,warning:place.over,examples:[...pick.values()],flagged:[...new Set([...flat,...thin])]};
    console.log('ELEVATION '+JSON.stringify(result));
    if(quality==='high'&&(flat.length||thin.length||!pits)) fail.push(c.id);
    circuits++;
  }finally{t.dispose();}
  globalThis.gc?.();
}
assert.equal(circuits,filter.length||CIRCUITS.length);
console.log('SUMMARY',JSON.stringify({circuits,quality,limit,fail}));
if(!args.includes('--report'))assert.deepEqual(fail,[]);
