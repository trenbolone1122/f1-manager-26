// F1 Manager 26: broadcast grade. Owner: fm_graphics_engineer.
//
// createPostFX(renderer, { quality, night }) -> { render(scene, camera), setSize(w, h, pixelRatio), setQuality(q), set(o), info(), dispose() }
//
// low:  the scene is drawn straight to the canvas (renderer tone mapping, canvas anti-aliasing). Nothing extra per frame.
// med:  the scene is drawn into a multisampled half-float target; highlights bloom through a four-level blur chain at a
//       quarter of the pixels, then one pass does exposure, filmic tone mapping, a light grade, vignette and dither.
// high: the same with one more bloom level and a full-size target at up to 2x pixel ratio.
// Lens rain (droplets that bend the picture on the onboard camera) lives in the same final pass, so it costs nothing
// when it is off. set({ drops: 0..1, exposure, bloom, saturation, contrast, vignette, lift: [r,g,b], gain: [r,g,b] }).
import * as THREE from 'three';

const VERT = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const PREFILTER = `
uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uThreshold, uKnee; varying vec2 vUv;
float luma(vec3 c){ return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
void main(){
  // four taps weighted against the brightest one, so a single hot pixel on a wing edge does not flicker
  // (a sun glint on glass can overflow the half float buffer: clamp before it reaches the weights)
  vec3 a = min(texture2D(tSrc, vUv + uTexel * vec2(-1.0, -1.0)).rgb, vec3(64.0)), b = min(texture2D(tSrc, vUv + uTexel * vec2(1.0, -1.0)).rgb, vec3(64.0));
  vec3 c = min(texture2D(tSrc, vUv + uTexel * vec2(-1.0, 1.0)).rgb, vec3(64.0)), d = min(texture2D(tSrc, vUv + uTexel * vec2(1.0, 1.0)).rgb, vec3(64.0));
  float wa = 1.0 / (1.0 + luma(a)), wb = 1.0 / (1.0 + luma(b)), wc = 1.0 / (1.0 + luma(c)), wd = 1.0 / (1.0 + luma(d));
  vec3 col = (a * wa + b * wb + c * wc + d * wd) / (wa + wb + wc + wd);
  col = clamp(col, vec3(0.0), vec3(9.0));
  float l = luma(col), soft = clamp(l - uThreshold + uKnee, 0.0, 2.0 * uKnee);
  soft = soft * soft / (4.0 * uKnee + 1e-4);
  gl_FragColor = vec4(col * max(soft, l - uThreshold) / max(l, 1e-4), 1.0);
}`;
const DOWN = `
uniform sampler2D tSrc; uniform vec2 uTexel; varying vec2 vUv;
void main(){
  vec3 s = texture2D(tSrc, vUv).rgb * 4.0;
  s += texture2D(tSrc, vUv + uTexel * vec2(-1.0, -1.0)).rgb + texture2D(tSrc, vUv + uTexel * vec2(1.0, -1.0)).rgb + texture2D(tSrc, vUv + uTexel * vec2(-1.0, 1.0)).rgb + texture2D(tSrc, vUv + uTexel * vec2(1.0, 1.0)).rgb;
  gl_FragColor = vec4(s / 8.0, 1.0);
}`;
const UP = `
uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uGain; varying vec2 vUv;
void main(){
  vec3 s = texture2D(tSrc, vUv + uTexel * vec2(-2.0, 0.0)).rgb + texture2D(tSrc, vUv + uTexel * vec2(2.0, 0.0)).rgb + texture2D(tSrc, vUv + uTexel * vec2(0.0, -2.0)).rgb + texture2D(tSrc, vUv + uTexel * vec2(0.0, 2.0)).rgb;
  s += (texture2D(tSrc, vUv + uTexel * vec2(-1.0, 1.0)).rgb + texture2D(tSrc, vUv + uTexel * vec2(1.0, 1.0)).rgb + texture2D(tSrc, vUv + uTexel * vec2(-1.0, -1.0)).rgb + texture2D(tSrc, vUv + uTexel * vec2(1.0, -1.0)).rgb) * 2.0;
  gl_FragColor = vec4(s / 12.0 * uGain, 1.0);
}`;
const FINAL = `
uniform sampler2D tScene, tBloom;
uniform float uExposure, uBloom, uSat, uContrast, uVignette, uDrops, uTime, uAspect, uStreak;
uniform vec3 uLift, uGain;
varying vec2 vUv;
vec3 RRTAndODTFit(vec3 v){ vec3 a = v * (v + 0.0245786) - 0.000090537; vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081; return a / b; }
vec3 aces(vec3 color){
  const mat3 I = mat3(vec3(0.59719, 0.07600, 0.02840), vec3(0.35458, 0.90834, 0.13383), vec3(0.04823, 0.01566, 0.83777));
  const mat3 O = mat3(vec3(1.60475, -0.10208, -0.00327), vec3(-0.53108, 1.10813, -0.07276), vec3(-0.07367, -0.00605, 1.07602));
  color *= uExposure / 0.6; color = I * color; color = RRTAndODTFit(color); color = O * color; return clamp(color, 0.0, 1.0);
}
vec3 toSRGB(vec3 c){ return mix(pow(c, vec3(0.41666)) * 1.055 - 0.055, c * 12.92, vec3(lessThanEqual(c, vec3(0.0031308)))); }
float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
#ifdef DROPS
// water on the lens: small beads that form, hang and sometimes run down. Returns the position inside the bead (-1..1) and its mask.
vec3 beads(vec2 uv, float scale, float t){
  vec2 g = uv * vec2(scale * uAspect, scale);
  vec2 id = floor(g); float n = h21(id), n2 = h21(id + 17.3);
  float life = fract(t * (0.05 + 0.09 * n2) + n * 9.0);
  g.y += life * life * (0.35 + 0.9 * n2) * step(0.72, n);
  id = floor(g); n = h21(id); n2 = h21(id + 17.3);
  vec2 c = fract(g) - 0.5 - (vec2(n, n2) - 0.5) * 0.6;
  float r = 0.075 + 0.14 * n2 * n2, d = length(c * vec2(1.0, 0.86));
  float m = smoothstep(r, r * 0.82, d) * step(1.0 - uDrops * 0.5, h21(id + 3.1)) * smoothstep(1.0, 0.85, life) * smoothstep(0.0, 0.05, life);
  return vec3(c * vec2(1.0, 0.86) / r, m);
}
#endif
void main(){
  vec2 uv = vUv, bead = vec2(0.0);
  float wet = 0.0;
  #ifdef DROPS
  if (uDrops > 0.003) {
    vec3 b = beads(uv, 24.0, uTime), b2 = beads(uv + 0.37, 43.0, uTime * 1.3);
    if (b2.z > b.z) b = b2;
    wet = clamp(b.z, 0.0, 1.0); bead = b.xy;
    // a bead is a small lens: it shows the scene behind it upside down and wide
    uv -= bead * wet * (0.03 + 0.03 * dot(bead, bead));
  }
  #endif
  vec3 col = clamp(texture2D(tScene, uv).rgb, vec3(0.0), vec3(64.0));
  vec3 bl = texture2D(tBloom, uv).rgb;
  col += bl * uBloom;
  col = aces(col);
  vec2 q = vUv - 0.5; q.x *= mix(1.0, uAspect, 0.35);
  col *= 1.0 - uVignette * smoothstep(0.38, 0.98, length(q) * 1.25);
  // dark towards the rim, a small highlight where the sky catches the top of the bead
  float rim = dot(bead, bead);
  col *= 1.0 - wet * (0.06 + 0.3 * rim * rim);
  col += wet * 0.45 * pow(max(0.0, 1.0 - length(bead - vec2(-0.4, 0.48)) * 1.9), 2.0);
  col = toSRGB(clamp(col, 0.0, 1.0));
  // grade in display space (after the transfer curve, so the shadows keep their colour): a touch of contrast around
  // mid grey, saturation, cool lift and warm gain
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(l), col, uSat);
  col = (col - 0.45) * uContrast + 0.45;
  col = col * uGain + uLift * (1.0 - col);
  col += (h21(gl_FragCoord.xy + fract(uTime) * 61.0) - 0.5) / 255.0;
  gl_FragColor = vec4(col, 1.0);
}`;

const LOOK = {
  day:   { bloom: 0.34, threshold: 1.25, knee: 0.5, sat: 1.07, contrast: 1.045, vignette: 0.2, lift: [0.0, 0.004, 0.012], gain: [1.012, 1.0, 0.985] },
  night: { bloom: 0.62, threshold: 0.95, knee: 0.55, sat: 1.05, contrast: 1.05, vignette: 0.26, lift: [0.0, 0.003, 0.014], gain: [1.0, 1.0, 1.0] },
};

export function createPostFX(renderer, { quality = 'med', night = false, samples = 4 } = {}) {
  const gl2 = renderer.capabilities.isWebGL2;
  const canHDR = gl2 && (renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float'));
  const look = { ...(night ? LOOK.night : LOOK.day) };
  const tri = new THREE.BufferGeometry();
  tri.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  tri.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 2, 0, 0, 2]), 2));
  const quad = new THREE.Mesh(tri, null); quad.frustumCulled = false;
  const qscene = new THREE.Scene(); qscene.add(quad);
  const qcam = new THREE.Camera();
  const mk = (frag, uniforms, extra = {}) => new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false, toneMapped: false, ...extra });
  const mats = {
    pre: mk(PREFILTER, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uThreshold: { value: look.threshold }, uKnee: { value: look.knee } }),
    down: mk(DOWN, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() } }),
    up: mk(UP, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uGain: { value: 1 } }, { blending: THREE.AdditiveBlending, transparent: true }),
    fin: mk(FINAL, {
      tScene: { value: null }, tBloom: { value: null }, uExposure: { value: 1 }, uBloom: { value: look.bloom }, uSat: { value: look.sat }, uContrast: { value: look.contrast },
      uVignette: { value: look.vignette }, uDrops: { value: 0 }, uTime: { value: 0 }, uAspect: { value: 1.6 }, uStreak: { value: 0 },
      uLift: { value: new THREE.Vector3(...look.lift) }, uGain: { value: new THREE.Vector3(...look.gain) },
    }, { defines: { DROPS: 1 } }),
  };
  let tier = 'low', sceneRT = null, chain = [], W = 2, H = 2, PR = 1, t0 = performance.now(), exposureMul = 1, drops = 0, timeOverride = null;
  const fx = { lastCalls: 0, lastTris: 0 };
  const freeTargets = () => { if (sceneRT) { sceneRT.dispose(); sceneRT = null; } for (const t of chain) t.dispose(); chain = []; };
  function build() {
    freeTargets();
    if (tier === 'low') return;
    const w = Math.max(2, Math.round(W * PR)), h = Math.max(2, Math.round(H * PR));
    sceneRT = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: true, stencilBuffer: false, samples, generateMipmaps: false });
    sceneRT.texture.name = 'race-scene';
    const levels = tier === 'high' ? 5 : 4;
    let cw = w >> 1, ch = h >> 1;
    for (let i = 0; i < levels && cw >= 4 && ch >= 4; i++) {
      const t = new THREE.WebGLRenderTarget(cw, ch, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, stencilBuffer: false, generateMipmaps: false });
      chain.push(t); cw >>= 1; ch >>= 1;
    }
  }
  const pass = (mat, target) => { quad.material = mat; renderer.setRenderTarget(target); renderer.render(qscene, qcam); };
  function setQuality(q) {
    const norm = q === 'ultra' ? 'high' : q;
    const want = (norm === 'med' || norm === 'high') && canHDR ? norm : 'low';
    if (want === tier) return;
    tier = want; build();
  }
  fx.setQuality = setQuality;
  fx.setSize = (w, h, pr) => { if (w === W && h === H && pr === PR) return; W = w; H = h; PR = pr; mats.fin.uniforms.uAspect.value = w / h; build(); };
  fx.set = (o = {}) => {
    const u = mats.fin.uniforms;
    if (o.drops != null) drops = o.drops;
    if (o.time !== undefined) timeOverride = o.time == null ? null : (o.time % 3600);
    if (o.exposure != null) exposureMul = o.exposure;
    if (o.bloom != null) u.uBloom.value = look.bloom * o.bloom;
    if (o.saturation != null) u.uSat.value = look.sat * o.saturation;
    if (o.contrast != null) u.uContrast.value = look.contrast * o.contrast;
    if (o.vignette != null) u.uVignette.value = o.vignette;
    if (o.threshold != null) mats.pre.uniforms.uThreshold.value = look.threshold * o.threshold;
  };
  fx.info = () => ({ tier, hdr: canHDR, bloomLevels: chain.length, target: sceneRT ? [sceneRT.width, sceneRT.height] : null, drops });
  // fx.draw(scene, camera): optional. A view that draws the scene in more than one pass (the driving view draws the
  // player's own car in a second pass with a close near plane) sets it; the target is already bound when it is called.
  const draw = (scene, camera) => renderer.render(scene, camera);
  fx.render = (scene, camera) => {
    if (tier === 'low' || !sceneRT) {
      const e0 = renderer.toneMappingExposure; renderer.toneMappingExposure = e0 * exposureMul;
      renderer.setRenderTarget(null); (fx.draw || draw)(scene, camera);
      renderer.toneMappingExposure = e0;
      fx.lastCalls = renderer.info.render.calls; fx.lastTris = renderer.info.render.triangles;
      return;
    }
    const exp = renderer.toneMappingExposure;
    renderer.setRenderTarget(sceneRT); (fx.draw || draw)(scene, camera);
    fx.lastCalls = renderer.info.render.calls; fx.lastTris = renderer.info.render.triangles;
    const sh = renderer.shadowMap.autoUpdate; renderer.shadowMap.autoUpdate = false;
    // bloom: bright parts down the chain, then back up adding each level
    let src = sceneRT;
    mats.pre.uniforms.tSrc.value = src.texture; mats.pre.uniforms.uTexel.value.set(0.5 / chain[0].width, 0.5 / chain[0].height);
    pass(mats.pre, chain[0]);
    for (let i = 1; i < chain.length; i++) {
      mats.down.uniforms.tSrc.value = chain[i - 1].texture; mats.down.uniforms.uTexel.value.set(1 / chain[i - 1].width, 1 / chain[i - 1].height);
      pass(mats.down, chain[i]);
    }
    const ac = renderer.autoClear; renderer.autoClear = false;
    for (let i = chain.length - 1; i > 0; i--) {
      mats.up.uniforms.tSrc.value = chain[i].texture; mats.up.uniforms.uTexel.value.set(0.5 / chain[i].width, 0.5 / chain[i].height);
      mats.up.uniforms.uGain.value = 1;
      pass(mats.up, chain[i - 1]);
    }
    renderer.autoClear = ac;
    const u = mats.fin.uniforms;
    u.tScene.value = sceneRT.texture; u.tBloom.value = chain[0].texture; u.uExposure.value = exp * exposureMul; u.uDrops.value = drops;
    u.uTime.value = timeOverride != null ? timeOverride : ((performance.now() - t0) / 1000) % 3600;
    pass(mats.fin, null);
    renderer.shadowMap.autoUpdate = sh;
  };
  fx.dispose = () => { freeTargets(); tri.dispose(); for (const m of Object.values(mats)) m.dispose(); };
  setQuality(quality);
  return fx;
}
