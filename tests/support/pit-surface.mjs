// Evaluate the instanced vertex inputs, not only the analytic IK targets.
import * as T from 'three';
import { BONE_COUNT } from '../../js/race/mechanic-rig.js';
import { strict as assert } from 'node:assert';
const rot = new T.Quaternion(), d = new T.Quaternion(), shift = new T.Vector3();
const m=new T.Matrix4();
const transforms=new Float32Array(16*BONE_COUNT);
const parts = new WeakMap();
const clamp=x=>Math.max(0,Math.min(1,x));
const ramp=(x,a,b)=>{const u=clamp((x-a)/(b-a));return u*u*(3-2*u);};
function sets(p) {
  if(parts.has(p))return parts.get(p);
  const sheet={boot:[],pad:[],hand:[]};
  for(let j=0;j<p.count;j++){
    const y=p.getY(j),x=Math.abs(p.getX(j));
    if(y<.147)sheet.boot.push(j);
    if(y>.352&&y<.682)sheet.pad.push(j);
    if(y<.988&&y>.78&&x>.402)sheet.hand.push(j);
  }
  parts.set(p,sheet);return sheet;
}
export function inspectSurfaces() {
  const ledger={};
  function record(key,val){
    const r=ledger[key]??={lo:Infinity,hi:-Infinity,n:0};
    r.lo=Math.min(r.lo,val);r.hi=Math.max(r.hi,val);r.n++;
  }
  function evaluate(pool,i,role){
    const {position:p,_mix:weights,_link:joints,_shape:shape}=pool.geometry.attributes;
    const {team,tread,motion}=pool.userData;
    const data=pool.material.userData.uniforms.uJoints.value.image.data;
    const row=team.getZ(i);
    const flex=team.getW(i),hold=Math.abs(tread.getW(i)),rear=tread.getW(i)<0;
    const ax=motion.getX(i),az=motion.getY(i);
    for(let k=0;k<BONE_COUNT;k++){
      const j=(row*BONE_COUNT+k)*8;
      rot.fromArray(data,j);
      d.fromArray(data,j+4).multiply(rot.clone().conjugate());
      shift.set(d.x*2,d.y*2,d.z*2);
      m.makeRotationFromQuaternion(rot).setPosition(shift).toArray(transforms,16*k);
    }
    const idx=sets(p);
    const kneel=role.startsWith('Gunner'),carrier=role.startsWith('Tyre');
    for(const part of ['boot','pad','hand']){
      if(part==='pad'&&!kneel || part==='hand'&&(!carrier||hold<.99999))continue;
      let l=Infinity,r=Infinity;
      for(const j of idx[part]){
        const ix=4*j,coef=(shape.array[ix+3]>.5?hold:flex)/32767;
        const x=p.getX(j)+shape.array[ix]*coef,y=p.getY(j)+shape.array[ix+1]*coef,z=p.getZ(j)+shape.array[ix+2]*coef;
        let X=0,Y=0,Z=0;
        for(let k=0;k<4;k++){
          const weight=weights.array[ix+k]/255;
          if(!weight)continue;
          const off=joints.array[ix+k]*16;
          X+=weight*(transforms[off]*x+transforms[off+4]*y+transforms[off+8]*z+transforms[off+12]);
          Y+=weight*(transforms[off+1]*x+transforms[off+5]*y+transforms[off+9]*z+transforms[off+13]);
          Z+=weight*(transforms[off+2]*x+transforms[off+6]*y+transforms[off+10]*z+transforms[off+14]);
        }
        let sep=Y-motion.getZ(i)*ramp(p.getY(j),.355,.465)*(1-ramp(p.getY(j),.538,.663))*ramp(p.getZ(j),-.079,.007);
        if(part==='hand'){
          const dx=X-tread.getX(i),dy=Y-tread.getY(i),dz=Z-tread.getZ(i);
          const a=Math.abs(dx*ax+dz*az)*(rear?.786:1);
          if(a>.15)continue;
          const rr=Math.hypot(dy,dz*ax-dx*az);
          const skin=.361-.007*clamp((a-.022)/.075)-.008*clamp((a-.097)/.032)-.031*clamp((a-.129)/.029);
          const gap=rr-skin;
          const delta=.0018+Math.max(0,gap-.004)*.90;
          const final=rr+(delta-gap)*(1-ramp(gap,.012,.063));
          // The tread is not a sphere. Check against the outer envelope of
          // the crown, shoulder and sidewall in the extracted equipment mesh.
          const surface=a<=.023?.36062:a<=.098?.36062-(a-.023)*.0067/.075:
            a<=.129?.35392-(a-.098)*.0074/.031:.34652-(a-.129)*.0305/.03;
          sep=final-surface;
        }
        if(x>0)l=Math.min(l,sep);else r=Math.min(r,sep);
      }
      const key=part==='hand'?(rear?'rear':'front')+' tread':part==='pad'?'pads':kneel?'kneeling toes':role==='StandReady'?'standing soles':'moving soles';
      record(key,l);record(key,r);
    }
  }
  function verify(){
    for(const [name,x] of Object.entries(ledger))console.log(name, x.n, 'samples', (x.lo*1000).toFixed(2),'to',(x.hi*1000).toFixed(2),'mm');
    for(const name of ['front tread','rear tread','pads','standing soles','kneeling toes','moving soles']){
      const x=ledger[name];
      assert(x?.n>0,name+' not sampled');
      assert(x.lo>=-1e-5,name+' penetration: '+x.lo);
      if(name!=='moving soles')assert(x.hi<.006,name+' separated: '+x.hi);
    }
  }
  return {evaluate,verify};
}
