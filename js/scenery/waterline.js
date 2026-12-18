import * as THREE from 'three';

// One batched patch at the water plane, independent of the road mirror.
// Project the hull and glazing towards the eye in hull space, then break the
// reflected colour up with the lake's own moving normal field. No per-boat
// cameras, render targets, or dependencies on the vehicle's distance.
export function buildWaterlines(group, fleet, level, own) {
  const water = group.getObjectByName('water');
  const u = water?.material?.uniforms;
  if (!u?.uWaveTex || !Number.isFinite(level)) return 0;
  const pos = [], uv = [], axis = [], colour = [], index = [];
  for (const b of fleet) {
    if (b.dry || b.localWater || Math.abs(b.y-level) > .15) continue;
    const sn = Math.sin(b.rot), cs = Math.cos(b.rot), i = pos.length / 3;
    for (const [x,z] of [[-.64,-1.05],[-.64,1.05],[.64,1.05],[.64,-1.05]]) {
      pos.push(b.x+b.len*(cs*x+sn*z),level,b.z+b.len*(cs*z-sn*x));
      uv.push(x,z);
      axis.push(cs,sn,b.sail ? 1 : 0,b.len);
      colour.push(...b.hull);
    }
    index.push(i,i+1,i+2,i,i+2,i+3);
  }
  if (!index.length) return 0;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  g.setAttribute('axis',new THREE.Float32BufferAttribute(axis,4));
  g.setAttribute('paint',new THREE.Float32BufferAttribute(colour,3));
  g.setIndex(index);
  const mat = own(new THREE.ShaderMaterial({
    uniforms: {uWaveTex:u.uWaveTex,uTime:u.uTime,uNight:u.uNight,uWindDir:u.uWindDir,uOptics:u.uOptics},
    transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1,
    vertexShader: `
      attribute vec4 axis;
      attribute vec3 paint;
      varying vec3 wp, tint;
      varying vec2 local;
      varying vec4 hull;
      void main(){
        local=uv; hull=axis; tint=paint; wp=position;
        gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);
      }`,
    fragmentShader: `
      uniform float uTime,uNight;
      uniform vec4 uOptics;
      uniform sampler2D uWaveTex;
      uniform vec2 uWindDir;
      varying vec3 wp,tint;
      varying vec2 local;
      varying vec4 hull;
      float envelope(vec2 p) {
        float t=clamp((p.y+.46)/.97,0.,1.);
        float beam=mix(.105,.155,hull.z)*(1.-.982*pow(t,3.45)-mix(.16,.4,hull.z)*pow(1.-t,3.));
        return max(abs(p.x)-.82*beam,max(-.46-p.y,p.y-.51));
      }
      void main(){
        vec3 eye=cameraPosition-wp;
        vec2 v=vec2(dot(eye.xz,vec2(hull.x,-hull.y)),dot(eye.xz,hull.yx));
        vec2 d=uWindDir;
        d=vec2(d.x*.799-d.y*.602,d.x*.602+d.y*.799);
        vec2 uv=vec2(dot(wp.xz,d),dot(wp.xz,vec2(-d.y,d.x)))*(.084*uOptics.z);
        vec4 w=texture2D(uWaveTex,uv+vec2(.068,-.036)*uTime);
        vec2 wave=w.rg*2.-1.;
        float chop=texture2D(uWaveTex,uv*3.1-vec2(.079,.12)*uTime).g-.5;
        float edge=envelope(local);
        float aa=clamp(fwidth(edge),.002,.08);
        float foot=1.-smoothstep(-.01,.095+aa,edge);
        float rim=(1.-smoothstep(.001,.012+aa,abs(edge-.008+.005*wave.x)))*smoothstep(.30,.80,w.a);
        vec2 ray=v/max(.18*length(v),eye.y);
        vec2 q=local+(wave+vec2(chop,-chop)*.65)*(.018+max(0.,edge)*.23);
        float side=1.-smoothstep(-.015,.032+aa,min(envelope(q-ray*.035),envelope(q-ray*.068)));
        vec2 upper=q-ray*.116;
        float deck=(1.-smoothstep(.048,.094+aa,abs(upper.x)))*(1.-smoothstep(.24,.34+aa,abs(upper.y+.09)));
        vec2 sail=q-ray*.33;
        float canvas=hull.z*(1.-smoothstep(.01,.09+aa,abs(sail.x)))*(1.-smoothstep(.22,.39+aa,abs(sail.y)));
        float reflected=max(max(side,deck*.7),canvas*.6);
        vec3 glass=mix(vec3(.043,.095,.15),vec3(.85,.49,.2),uNight);
        vec3 echo=mix(mix(glass,vec3(.6),canvas),tint*(1.-.86*uNight),side);
        float light=clamp(.40+.72*wave.y+.66*chop,.10,.88);
        vec3 c=mix(echo*light,vec3(.003,.015,.022),foot*.94);
        c=mix(c,vec3(.54,.63,.64)*(1.-.72*uNight),rim*.47);
        float a=max(.64*foot,.28*reflected)*(1.-smoothstep(.31,.52,edge));
        a*=1.-smoothstep(220.,720.,length(eye));
        gl_FragColor=vec4(c,a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  }));
  const mesh = new THREE.Mesh(g,mat);
  mesh.name = 'waterline-contacts';
  mesh.userData.skipMirror = true;
  group.add(mesh);
  return index.length / 3;
}
