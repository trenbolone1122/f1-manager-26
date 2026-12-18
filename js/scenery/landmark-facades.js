// Explicitly authored elevations on the few architectural forms built without
// kit.building. Do not infer windows from box dimensions: those can equally
// well be piers, retaining walls, signs or the backs of existing glass walls.
import { localFrame } from './landmark-kit.js';

// Surface coordinates: the positive horizontal direction crossed with up
// always points out. Sides run +Z, +X, -Z, -X in the building's local frame.
function elevation(pt, w, d, side) {
  const sign = side < 2 ? 1 : -1;
  return side % 2
    ? (u, v, q) => pt(sign*(w/2+q), v, -sign*u)
    : (u, v, q) => pt(sign*u, v, sign*(d/2+q));
}

// Measure the actual index delta before the static batches are baked.
function record(kit, before, faces, bays) {
  const s = kit.stats.landmarkFacades ??= {faces:0, bays:0, tris:0};
  s.faces += faces;
  s.bays += bays;
  s.tris += kit.staticTriangles()-before;
}

// Extruded, bevelled surrounds, inset glazing and folded steel transoms.
// The jamb, fascia and reveal share edges, not overlapping coplanar boxes.
// For an existing unbroken glass core, leave the interior of each bay open.
export function gallery(kit, {
  x, y, z, w, d, h, rot = 0, sides = [0,1,2,3], bays = [4,2],
  span = [w-.6,d-.6], gap = .2, bottom = .24, top = .24,
  glass = null, frame = '#dce4e8', returnColor = '#31404b', shade = 0,
  inset = .09, cross = .73, entrance = false, lit = .75,
}) {
  if (kit.quality === 'low') return;
  const {pt} = localFrame(x,y,z,rot), hi = kit.quality === 'high';
  const before = kit.staticTriangles();
  for (const side of sides) {
    const P = elevation(pt,w,d,side), n = bays[side%2], pitch = span[side%2]/n;
    const face = (points,color,mat = 'metal') => kit.quad({points,color,mat,lit});
    for (let i = 0; i < n; i++) {
      const c = (i+.5-n*.5)*pitch, hw = (pitch-gap)*.5;
      const door = entrance && side%2 === 0 && Math.abs(c) < pitch*.6;
      const lo = door ? .075 : bottom, up = h-top;
      const b = Math.min(.12,hw*.12), sill = lo+b, lintel = up-b;
      const L = c-hw+b, R = c+hw-b;
      const ring = (u,q) => [P(c-hw+u,lo+u,q),P(c+hw-u,lo+u,q),
        P(c+hw-u,up-u,q),P(c-hw+u,up-u,q)];
      const join = (a,b,col) => {
        for (let j = 0; j < 4; j++) {
          const k = (j+1)%4;
          face([a[j],a[k],b[k],b[j]],col);
        }
      };
      const outside = ring(0,.315), inside = ring(b,.315);
      join(ring(0,0),outside,frame);
      join(outside,inside,frame);
      join(inside,ring(b,glass ? inset : 0),returnColor);
      if (glass) face(ring(b,inset),glass[(side+i)%glass.length],'glass');
      // Each dividing bar has three faces and no concealed end plates.
      const bars = (a,b,c,d) => {
        const back = glass ? inset : 0;
        const a0 = P(a,b,back), a1 = P(a,b,.245), b0 = P(c,d,back), b1 = P(c,d,.245);
        return {a0,a1,b0,b1};
      };
      const mullion = (u,start,stop) => {
        const l = bars(u-.047,start,u-.047,stop), r = bars(u+.047,start,u+.047,stop);
        face([l.a0,l.a1,l.b1,l.b0],returnColor);
        face([l.a1,r.a1,r.b1,l.b1],frame);
        face([r.a1,r.a0,r.b0,r.b1],returnColor);
      };
      const high = sill + (lintel-sill)*cross;
      if (hi || door) {
        const l = bars(L,high-.055,R,high-.055), r = bars(L,high+.055,R,high+.055);
        face([l.a0,l.b0,l.b1,l.a1],returnColor);
        face([l.a1,l.b1,r.b1,r.a1],frame);
        face([r.a1,r.b1,r.b0,r.a0],frame);
      }
      if (door || (hi && pitch > 3.5)) {
        mullion(c,sill,high-.055);
        if (door && hi) for (const s of [-1,1]) {
          const u = c+s*.17;
          kit.beam({from:P(u,.84,.245),to:P(u,1.46,.245),thick:.05,caps:true,color:frame,mat:'metal',lit});
        }
      }
      if (hi && shade) {
        // A sloped sun-breaker and folded leading edge, supported by the head.
        const u = c-hw, v = c+hw, y0 = up-.045, y1 = up-.16;
        const lip = .315+shade;
        const a = P(u,y0,.315), b = P(v,y0,.315), c1 = P(v,y1,lip), d1 = P(u,y1,lip);
        kit.quad({points:[a,d1,c1,b],color:frame,mat:'metal',lit,twoSided:true});
        face([P(u,y1-.085,lip),P(v,y1-.085,lip),c1,d1],frame);
      }
    }
  }
  record(kit,before,sides.length,sides.reduce((n,i)=>n+bays[i%2],0));
}

// Deep arched openings in masonry, with a continuous curved soffit, stone
// voussoirs, inset coloured glass and individual tilted belfry louvres.
export function lancets(kit, {
  x,y,z,w,d,rot=0, span,h, spring, centres, sides=[0,1,2,3],
  stone='#ede7d7', trim='#cabfa7', glass='#243949', pointed=false, slats=false,
}) {
  if (kit.quality === 'low') return;
  const {pt} = localFrame(x,y,z,rot), hi = kit.quality === 'high';
  const segments = hi ? 12 : 8, r = span/2, moulding = Math.min(.19,r*.2);
  const before = kit.staticTriangles();
  const face = (points,color) => kit.quad({points,color,lit:.86});
  for (const side of sides) for (const u of centres) {
    const P = elevation(pt,w,d,side);
    const ring = (extra,q) => {
      const pts = [P(u+r+extra,-extra,q)];
      for (let j=0;j<=segments;j++) {
        const a = j*Math.PI/segments, co = Math.cos(a), si = Math.sin(a);
        const t = pointed ? si*.62+.38*(1-Math.abs(co)) : si;
        pts.push(P(u+(r+extra)*co,spring+(h-spring+extra)*t,q));
      }
      pts.push(P(u-r-extra,-extra,q));
      return pts;
    };
    const outer = ring(moulding,.34), root = ring(moulding,0);
    const edge = ring(0,.34), recess = ring(0,.10);
    for (let j=0;j<outer.length;j++) {
      const k = (j+1)%outer.length;
      face([root[j],root[k],outer[k],outer[j]],trim);
      face([outer[j],outer[k],edge[k],edge[j]],j%3===1 ? trim : stone);
      face([edge[j],edge[k],recess[k],recess[j]],'#70695f');
    }
    for (let j=0;j<segments;j++) {
      const a = u+r*Math.cos(Math.PI*j/segments), b = u+r*Math.cos(Math.PI*(j+1)/segments);
      face([P(b,0,.1),P(a,0,.1),recess[j+1],recess[j+2]],glass);
    }
    if (slats) {
      const n = hi ? 7 : 4;
      for (let j=0;j<n;j++) {
        const v = spring*(j+.5)/n;
        kit.quad({points:[P(u-r,v,.29),P(u+r,v,.29),P(u+r,v+.16,.12),P(u-r,v+.16,.12)],
          color:'#67665d',lit:.68,twoSided:true});
      }
    } else {
      kit.beam({from:P(u,0,.245),to:P(u,h,.245),thick:.09,color:stone,lit:.85});
    }
  }
  record(kit,before,sides.length,sides.length*centres.length);
}

// Twin fanlights follow the same ellipse and stations as the barrel vault.
// Stop the radial divisions at a small central bow so the struts never cross.
export function fanlights(kit,{pt,halfWidth,span,rise,segments}) {
  if (kit.quality === 'low') return;
  const before = kit.staticTriangles();
  for (const sx of [-1,1]) {
    // The hall itself is rounded to full 2.1 m curtain-wall bays and
    // projects past the roof line. Return the raised rim to the vault.
    const P = (u,v,q) => pt(sx*(halfWidth+.32+q),v,-sx*u);
    const curve = (i,r,q) => {
      const a = Math.PI*i/segments;
      return P(r*span*.5*Math.cos(a),r*rise*Math.sin(a),q);
    };
    const face = (points,color,mat='metal') => kit.quad({points,color,mat,lit:.72});
    const mullion = (i,frac,radial) => {
      const point = (out,q) => radial ? curve(i+out*.032,frac,q) : curve(i,frac+out*.008,q);
      return [point(-1,.13),point(-1,.34),point(1,.34),point(1,.13)];
    };
    const link = (a,b,col) => {
      for (let k=0;k<3;k++) face([a[k],b[k],b[k+1],a[k+1]],k===1?col:'#374859');
    };
    for (let i=0;i<segments;i++) {
      const left = curve(i+1,1,.13),right = curve(i,1,.13);
      const base = j => P(span*.5*Math.cos(Math.PI*j/segments),-.18,.13);
      face([base(i+1),base(i),right,left],i%2 ? '#588aa8' : '#628faa','glass');
      face([left,right,curve(i,1,-.32),curve(i+1,1,-.32)],'#dae1e6');
      if (i) link(mullion(i,.3,true),mullion(i,.98,true),'#e6eced');
      for (const f of [.285,.996]) link(mullion(i+1,f,false),mullion(i,f,false),f>.5?'#dae1e6':'#277785');
    }
  }
  record(kit,before,2,2*segments);
}
