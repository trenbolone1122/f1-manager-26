// Physically refractive water droplets and aerodynamic speed-driven running streaks
// on the camera lens (chase) and helmet visor (cockpit).
// Export: createLensRain({ renderer, post, quality, night })
//   -> { update(dt, state), render(renderer), setQuality(q), stats(), dispose() }
import * as THREE from 'three';
import {
  clamp,
  createVisorRainState,
  stepVisorDropletState,
} from './rain-motion.js';

const FULLSCREEN_VS = /* glsl */`
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

// True optical screen-space droplet refraction + gravity rivulets + radial high-speed aero streaks
const REFRACT_FS = /* glsl */`
precision highp float;
uniform sampler2D tScreen;
uniform float uIntensity;   // 0..1 overall wetness on lens
uniform float uSpeed;       // 0..1 normalized car airspeed magnitude (0 = stopped, 1 = 280+ km/h)
uniform float uCockpit;     // 1 = helmet visor, 0 = chase lens
uniform float uTime;
uniform float uAeroPhase;   // CPU-integrated monotone airflow phase (never reverses under braking)
uniform float uGravPhase;   // CPU-integrated gravity slide clock
uniform float uFlowDir;     // signed airflow direction: +1 forward, 0 standstill, -1 reversing
uniform float uAspect;
uniform float uNight;
uniform float uTier;        // 1 = med (2 layers), 2 = high (3 layers + trail soften)
uniform vec2 uTexel;
varying vec2 vUv;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

// Single animated sliding-drop layer (isotropic square grid cells) with teardrop head,
// stick-slip motion, wet trail, and tiny clinging residual micro-beads.
// Returns vec4(nx, ny, dropMask, trailMask)
vec4 dropLayer(vec2 uvA, float t, float gridN, float seedOff, float speedStretch) {
  vec2 st = uvA * gridN;
  vec2 id = floor(st);
  vec2 gv = fract(st) - 0.5;
  vec2 rnd = hash22(id + seedOff);
  float isOn = step(0.42, rnd.x);
  if (isOn < 0.5) return vec4(0.0);

  // Staggered vertical gravity slide with realistic surface-tension stick-slip hesitation
  float cycle = t * (0.26 + 0.38 * rnd.y) + rnd.x * 6.28318;
  float slide = -0.34 + 0.68 * fract(cycle * 0.24 + rnd.y);
  float stick = sin(cycle * 2.4 + sin(cycle * 2.4) * 0.58) * 0.05;
  float y = slide + stick;

  float xWiggle = (rnd.x - 0.5) * 0.48 + sin(st.y * 2.6 + rnd.y * 12.0) * 0.06;
  vec2 p = gv - vec2(xWiggle, -y);
  // Subtle natural teardrop elongation (fatter bottom meniscus, tapered upper tail)
  float taper = 1.0 + smoothstep(-0.08, 0.14, p.y) * (0.35 + 0.55 * speedStretch);
  vec2 ps = vec2(p.x * taper, p.y / (1.12 + 0.55 * speedStretch));
  float dropR = 0.072 + 0.048 * rnd.y;
  float d = length(ps);

  float dropMask = smoothstep(dropR, dropR * 0.58, d);
  vec2 n = (d < dropR) ? (ps / max(dropR, 1e-4)) * dropMask : vec2(0.0);

  // Wet condensation trail behind the sliding droplet
  float behind = step(0.0, p.y) * smoothstep(0.44, 0.0, p.y);
  float trailW = dropR * mix(0.32, 0.56, smoothstep(0.42, 0.0, p.y));
  float trailMask = smoothstep(trailW, trailW * 0.2, abs(p.x)) * behind * smoothstep(0.02, 0.08, p.y);

  // Tiny clinging micro-beads left inside the trail
  float beadPhase = fract(st.y * 5.8 + rnd.x * 19.0) - 0.5;
  vec2 bp = vec2(p.x * 1.25, beadPhase * 0.17);
  float br = 0.036 * (0.55 + 0.45 * hash12(id + floor(st.y * 5.8)));
  float bd = length(bp);
  float beadMask = smoothstep(br, br * 0.5, bd) * behind * smoothstep(0.06, 0.16, p.y);
  vec2 bn = (bd < br) ? (bp / max(br, 1e-4)) * beadMask : vec2(0.0);

  float edgeFade = smoothstep(-0.47, -0.30, y) * smoothstep(0.47, 0.28, y);
  return vec4((n + bn * 0.72) * edgeFade, max(dropMask, beadMask * 0.85) * edgeFade, trailMask * edgeFade);
}

// Radial high-speed visor/lens aero streaks whipping up and back along the visor at speed.
// Uses CPU-integrated monotone uAeroPhase (never totalTime * speed) so braking only slows motion
// and never reverses droplet travel; direction flips only when genuinely reversing (flowDir < 0).
vec4 aeroStreakLayer(vec2 aeroCenter, float aeroPhase, float speedK, float flowDir, float seedOff) {
  if (speedK < 0.04 || abs(flowDir) < 0.02) return vec4(0.0);
  float r = length(aeroCenter);
  float ang = atan(aeroCenter.y, aeroCenter.x);
  const float SECTORS = 24.0;
  const float RAD_FREQ = 3.0;
  float aNorm = (ang + 3.14159265) / 6.2831853 * SECTORS;
  float aCell = floor(aNorm);
  float aFrac = fract(aNorm) - 0.5;
  float rSeed = hash12(vec2(aCell, seedOff));
  if (rSeed < 0.32) return vec4(0.0);

  // Constant per-sector speed multiplier times CPU-integrated phase -> dr/dt = (seedScale / RAD_FREQ) * aeroRate
  float seedScale = 0.55 + 0.55 * rSeed;
  float rFlow = r * RAD_FREQ - aeroPhase * seedScale + rSeed * 7.3;
  float rCell = floor(rFlow);
  float rFrac = fract(rFlow) - 0.5;
  float dropSeed = hash12(vec2(aCell * 13.7 + seedOff, rCell));
  if (dropSeed < 0.38) return vec4(0.0);

  // True isotropic screen-height coordinates (dx = arc length, dy = radial offset)
  float radialGate = smoothstep(0.12, 0.36, r);
  float tangOff = (dropSeed - 0.5) * 0.46;
  float dx = (aFrac - tangOff) * r * (6.2831853 / SECTORS);
  float dy = rFrac / RAD_FREQ;

  // Crisp fast-moving teardrop (~14..24px long at 720p) stretched along airflow
  float dropR = 0.0115 + 0.0085 * dropSeed;
  float headDist = length(vec2(dx * 1.42, dy * 0.52));
  float headMask = smoothstep(dropR, dropR * 0.46, headDist) * radialGate;

  // Thin glossy wet streak trailing behind the rushing head (flips only when flowDir < 0)
  float dirSign = (flowDir < 0.0) ? -1.0 : 1.0;
  float dyFlow = dy * dirSign;
  float inTrail = step(dyFlow, 0.0) * smoothstep(-0.115, 0.0, dyFlow);
  float streakMask = smoothstep(dropR * 0.44, dropR * 0.10, abs(dx)) * inTrail * radialGate;

  vec2 radDir = aeroCenter / max(r, 1e-4);
  vec2 tanDir = vec2(-radDir.y, radDir.x);
  vec2 headN = (radDir * (dy * 0.52 / max(dropR, 1e-4)) + tanDir * (dx * 1.45 / max(dropR, 1e-4))) * headMask;
  vec2 streakN = tanDir * clamp(dx / max(dropR * 0.40, 1e-4), -1.0, 1.0) * streakMask * 0.42;
  return vec4(headN + streakN, max(headMask, streakMask * 0.45), streakMask);
}

// Fine static mist beads clinging to the glass (isotropic)
vec3 staticBeads(vec2 uvA, float t, float scale, float density) {
  vec2 st = uvA * scale;
  vec2 id = floor(st);
  vec2 gv = fract(st) - 0.5;
  vec2 rnd = hash22(id + 71.3);
  if (rnd.x > density) return vec3(0.0);
  float life = sin(t * (0.25 + 0.35 * rnd.y) + rnd.x * 31.4) * 0.5 + 0.5;
  float on = smoothstep(0.16, 0.44, life);
  vec2 p = gv - (rnd - 0.5) * 0.52;
  float rad = (0.085 + 0.055 * rnd.y) * (0.75 + 0.25 * on);
  float d = length(p);
  float m = smoothstep(rad, rad * 0.52, d) * on;
  vec2 n = (d < rad) ? (p / max(rad, 1e-4)) * m : vec2(0.0);
  return vec3(n, m);
}

void main() {
  vec3 baseCol = texture2D(tScreen, vUv).rgb;
  if (uIntensity < 0.008) {
    gl_FragColor = vec4(baseCol, 1.0);
    return;
  }

  vec2 centered = (vUv - 0.5) * vec2(uAspect, 1.0);
  float rCenter = length(centered);

  // Spatial framing:
  // - Cockpit visor: droplets across the visor, keeping dead-center apex clear enough to race
  // - Chase camera: clean peripheral lens droplets/streaks keeping the player car sharp
  float frameMask = mix(
    smoothstep(0.28, 0.74, rCenter),
    0.38 + 0.62 * smoothstep(0.12, 0.56, rCenter),
    uCockpit
  );
  float eff = clamp(uIntensity * frameMask, 0.0, 1.0);
  if (eff < 0.005) {
    gl_FragColor = vec4(baseCol, 1.0);
    return;
  }

  vec2 uvA = vec2(vUv.x * uAspect, vUv.y);
  // At standstill pure gravity runs droplets down; at speed airflow dominates and sweeps up/back along the visor
  float gravWeight = mix(1.0, 0.18, smoothstep(0.16, 0.68, uSpeed));
  float aeroWeight = smoothstep(0.05, 0.42, uSpeed) * abs(uFlowDir);
  // Shift stagnation point slightly below eye line in cockpit so beads sweep UP and OUTWARD over the curved visor
  vec2 aeroCenter = centered - vec2(0.0, -0.12 * uCockpit);

  // Lean 3-layer optical pass (fine natural visor micro-beads + high-speed radial streaks)
  // Layer 1: Primary gravity-sliding droplets (fine ~8..14px diameter)
  vec4 d1 = dropLayer(uvA, uGravPhase, 9.2, 11.7, uSpeed * 0.72);
  // Layer 2: High-speed radial aerodynamic visor/lens streaks driven by monotone integrated phase
  vec4 aero1 = aeroStreakLayer(aeroCenter, uAeroPhase, uSpeed, uFlowDir, 3.7);
  // Layer 3: Fine clinging micro-beads (high tier)
  vec3 micro = uTier > 1.5 ? staticBeads(uvA, uTime, 22.0, 0.36 * uIntensity) : vec3(0.0);

  vec2 nDrop = d1.xy * (0.30 + 0.70 * gravWeight)
             + aero1.xy * aeroWeight
             + micro.xy * 0.55;
  float nLen = length(nDrop);
  if (nLen > 1.0) nDrop /= nLen;
  float dropMask = clamp(
    max(d1.z * (0.30 + 0.70 * gravWeight), aero1.z * aeroWeight),
    0.0, 1.0
  );
  dropMask = max(dropMask, micro.z * 0.68) * smoothstep(0.04, 0.28, eff);

  float trailMask = clamp(
    d1.w * (0.25 + 0.75 * gravWeight) + aero1.w * aeroWeight,
    0.0, 1.0
  ) * eff;

  // Optical lens refraction with minimal dispersion so dark cockpit surfaces stay clean
  float refractAmt = mix(0.014, 0.022, uCockpit) * (0.68 + 0.32 * uIntensity);
  vec2 refractUv = clamp(vUv - nDrop * refractAmt, vec2(0.002), vec2(0.998));

  vec3 refrCol;
  if (dropMask > 0.02) {
    vec2 disp = nDrop * (refractAmt * 0.025);
    float rC = texture2D(tScreen, clamp(refractUv + disp, vec2(0.002), vec2(0.998))).r;
    float gC = texture2D(tScreen, refractUv).g;
    float bC = texture2D(tScreen, clamp(refractUv - disp, vec2(0.002), vec2(0.998))).b;
    refrCol = vec3(rC, gC, bC);
  } else {
    refrCol = baseCol;
  }

  // Wet trail slight condensation softening on high tier (only evaluated on visible trail pixels)
  vec3 col = baseCol;
  if (uTier > 1.5 && trailMask > 0.06) {
    vec2 o = uTexel * 2.0;
    vec3 blurCol = 0.25 * (
      texture2D(tScreen, clamp(vUv + vec2( o.x,  o.y), vec2(0.002), vec2(0.998))).rgb +
      texture2D(tScreen, clamp(vUv + vec2(-o.x,  o.y), vec2(0.002), vec2(0.998))).rgb +
      texture2D(tScreen, clamp(vUv + vec2( o.x, -o.y), vec2(0.002), vec2(0.998))).rgb +
      texture2D(tScreen, clamp(vUv + vec2(-o.x, -o.y), vec2(0.002), vec2(0.998))).rgb
    );
    col = mix(col, blurCol * 1.03, trailMask * 0.52);
  }

  // Composite refracted crystal droplet over base/trail
  col = mix(col, refrCol, dropMask);

  // Crisp meniscus dark rim + upper-left sky/floodlight crescent specular highlight
  float slope = length(nDrop);
  float rimDark = smoothstep(0.58, 0.96, slope) * dropMask * mix(0.28, 0.34, uCockpit);
  vec2 lightDir = normalize(vec2(-0.45, 0.85));
  float spec = pow(max(dot(normalize(nDrop + vec2(1e-5)), lightDir), 0.0), 7.0)
             * smoothstep(0.28, 0.86, slope) * dropMask;
  float lowerCaustic = pow(max(dot(normalize(nDrop + vec2(1e-5)), -lightDir), 0.0), 4.0)
                     * smoothstep(0.24, 0.84, slope) * dropMask;

  col *= (1.0 - rimDark);
  vec3 specTint = uNight > 0.5 ? vec3(1.12, 1.06, 0.96) : vec3(0.96, 0.98, 1.0);
  col += specTint * spec * (uNight > 0.5 ? 0.65 : mix(0.44, 0.60, uCockpit));
  col += refrCol * lowerCaustic * mix(0.20, 0.26, uCockpit);

  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

// Ultra-cheap low-tier glint-only shader (no framebuffer copy!)
const LOW_GLINT_FS = /* glsl */`
precision mediump float;
uniform float uIntensity, uSpeed, uCockpit, uTime, uAspect;
varying vec2 vUv;
vec2 h22(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(vec2(p.x * p.y, p.x + p.y)); }
void main() {
  if (uIntensity < 0.05) discard;
  vec2 c = (vUv - 0.5) * vec2(uAspect, 1.0);
  float mask = mix(smoothstep(0.35, 0.78, length(c)), 0.35 + 0.65 * smoothstep(0.15, 0.62, length(c)), uCockpit);
  vec2 st = vec2(vUv.x * uAspect, vUv.y) * vec2(5.2, 2.8);
  vec2 id = floor(st), gv = fract(st) - 0.5;
  vec2 rnd = h22(id + 7.1);
  if (rnd.x < 0.48) discard;
  float y = -0.35 + 0.70 * fract(uTime * (0.24 + 0.35 * rnd.y) + rnd.x);
  vec2 p = gv - vec2((rnd.x - 0.5) * 0.42, -y);
  float r = 0.095 + 0.045 * rnd.y;
  float d = length(vec2(p.x, p.y / (1.0 + 0.7 * uSpeed)));
  float ring = smoothstep(r, r * 0.72, d) * smoothstep(r * 0.35, r * 0.85, d);
  float spec = smoothstep(0.15, 0.9, p.y / max(r, 1e-3)) * ring;
  float a = spec * uIntensity * mask * 0.28;
  if (a < 0.005) discard;
  gl_FragColor = vec4(0.92, 0.95, 1.0, a);
}
`;

export function createLensRain({ renderer, post = null, quality = 'high', night = false } = {}) {
  let curQuality = (quality === 'low' || quality === 'med' || quality === 'high') ? quality : 'high';
  let enabled = true;
  let intensity = 0;
  let cockpitMode = 0;
  const visorState = createVisorRainState();
  let emaCpuMs = 0;
  let emaGpuMs = 0;

  // WebGL2 GPU timer query for exact cost reporting
  const gl = renderer ? renderer.getContext() : null;
  const timerExt = (gl && renderer.capabilities.isWebGL2)
    ? gl.getExtension('EXT_disjoint_timer_query_webgl2')
    : null;
  const pendingQueries = [];

  const tri = new THREE.BufferGeometry();
  tri.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  tri.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 2, 0, 0, 2]), 2));

  const refractMat = new THREE.ShaderMaterial({
    vertexShader: FULLSCREEN_VS,
    fragmentShader: REFRACT_FS,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    uniforms: {
      tScreen: { value: null },
      uIntensity: { value: 0 },
      uSpeed: { value: 0 },
      uCockpit: { value: 0 },
      uTime: { value: 0 },
      uAeroPhase: { value: 0 },
      uGravPhase: { value: 0 },
      uFlowDir: { value: 0 },
      uAspect: { value: 16 / 9 },
      uNight: { value: night ? 1 : 0 },
      uTier: { value: 2 },
      uTexel: { value: new THREE.Vector2(1 / 1280, 1 / 720) },
    },
  });

  const lowMat = new THREE.ShaderMaterial({
    vertexShader: FULLSCREEN_VS,
    fragmentShader: LOW_GLINT_FS,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    uniforms: {
      uIntensity: { value: 0 },
      uSpeed: { value: 0 },
      uCockpit: { value: 0 },
      uTime: { value: 0 },
      uAspect: { value: 16 / 9 },
    },
  });

  const quad = new THREE.Mesh(tri, refractMat);
  quad.frustumCulled = false;
  const qScene = new THREE.Scene();
  qScene.add(quad);
  const qCam = new THREE.Camera();

  let fbTex = null;
  let fbW = 0, fbH = 0;
  const drawSize = new THREE.Vector2();
  const zeroVec = new THREE.Vector2(0, 0);

  function ensureFbTex(r) {
    r.getDrawingBufferSize(drawSize);
    const w = Math.max(2, Math.floor(drawSize.x));
    const h = Math.max(2, Math.floor(drawSize.y));
    if (fbTex && fbW === w && fbH === h) return;
    if (fbTex) fbTex.dispose();
    fbW = w; fbH = h;
    fbTex = new THREE.FramebufferTexture(w, h);
    fbTex.minFilter = THREE.LinearFilter;
    fbTex.magFilter = THREE.LinearFilter;
    fbTex.wrapS = THREE.ClampToEdgeWrapping;
    fbTex.wrapT = THREE.ClampToEdgeWrapping;
    fbTex.generateMipmaps = false;
    fbTex.colorSpace = THREE.NoColorSpace;
    refractMat.uniforms.tScreen.value = fbTex;
    refractMat.uniforms.uTexel.value.set(1 / w, 1 / h);
    refractMat.uniforms.uAspect.value = w / h;
    lowMat.uniforms.uAspect.value = w / h;
  }

  function pollGpuQueries() {
    if (!timerExt || !gl || pendingQueries.length === 0) return;
    const disjoint = gl.getParameter(timerExt.GPU_DISJOINT_EXT);
    while (pendingQueries.length > 0) {
      const q = pendingQueries[0];
      const avail = gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE);
      if (!avail) break;
      pendingQueries.shift();
      if (!disjoint) {
        const ns = gl.getQueryParameter(q, gl.QUERY_RESULT);
        const ms = ns / 1e6;
        emaGpuMs = emaGpuMs === 0 ? ms : emaGpuMs * 0.85 + ms * 0.15;
      }
      gl.deleteQuery(q);
    }
  }

  function update(dt, { rain = 0, spray = 0, carSpeed = 0, signedSpeed = undefined, speed = 1, shot = null, focus = null, cut = false, paused = false } = {}) {
    const rawDt = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.1);
    const st = shot && shot.type;
    const isCockpit = !!(shot && (shot.onboard || st === 'onboard' || st === 'cockpit' || st === 'tcam' || st === 'hood' || st === 'nose'));
    const isChase = st === 'chase';

    stepVisorDropletState(visorState, {
      dt: rawDt,
      speed,
      paused,
      cut,
      focus,
      signedSpeed,
      carSpeed,
    });

    const absV = Math.abs(visorState.vSmooth);
    let target = 0;
    if (isCockpit) {
      target = rain * 0.92 + spray * (absV > 14 ? 0.35 : 0.08);
    } else if (isChase) {
      target = rain * 0.58 + spray * (absV > 18 ? 0.18 : 0.0);
    }
    if (focus && (focus.garage || (focus.gar || 0) > 0.5)) target = 0;
    target = clamp(target, 0, 1);

    const k = cut ? 1 : (paused ? 0 : 1 - Math.exp(-rawDt * 1.4));
    intensity += (target - intensity) * k;
    cockpitMode += ((isCockpit ? 1 : 0) - cockpitMode) * (cut ? 1 : (paused ? 0 : 1 - Math.exp(-rawDt * 8)));
  }

  function render(r = renderer) {
    if (!r || !enabled || intensity < 0.01) {
      if (!enabled || intensity < 0.01) { emaCpuMs = 0; emaGpuMs = 0; }
      return;
    }
    pollGpuQueries();
    const t0 = performance.now();

    let gpuQ = null;
    if (timerExt && gl && pendingQueries.length < 4) {
      try {
        if (gl.getQuery(timerExt.TIME_ELAPSED_EXT, gl.CURRENT_QUERY) === null) {
          gpuQ = gl.createQuery();
          gl.beginQuery(timerExt.TIME_ELAPSED_EXT, gpuQ);
        }
      } catch (_) { gpuQ = null; }
    }

    const prevTarget = r.getRenderTarget();
    const prevAutoClear = r.autoClear;
    const prevShadowAuto = r.shadowMap.autoUpdate;
    r.shadowMap.autoUpdate = false;
    r.setRenderTarget(null);
    r.autoClear = false;

    if (curQuality === 'low') {
      r.getDrawingBufferSize(drawSize);
      lowMat.uniforms.uAspect.value = drawSize.x / Math.max(1, drawSize.y);
      lowMat.uniforms.uIntensity.value = intensity;
      lowMat.uniforms.uSpeed.value = visorState.speedNorm;
      lowMat.uniforms.uCockpit.value = cockpitMode;
      lowMat.uniforms.uTime.value = visorState.simTime;
      quad.material = lowMat;
      r.render(qScene, qCam);
    } else {
      ensureFbTex(r);
      r.copyFramebufferToTexture(zeroVec, fbTex);
      refractMat.uniforms.uIntensity.value = intensity;
      refractMat.uniforms.uSpeed.value = visorState.speedNorm;
      refractMat.uniforms.uCockpit.value = cockpitMode;
      refractMat.uniforms.uTime.value = visorState.simTime;
      refractMat.uniforms.uAeroPhase.value = visorState.aeroPhase;
      refractMat.uniforms.uGravPhase.value = visorState.gravPhase;
      refractMat.uniforms.uFlowDir.value = visorState.flowDir;
      refractMat.uniforms.uTier.value = curQuality === 'high' ? 2 : 1;
      quad.material = refractMat;
      r.render(qScene, qCam);
    }

    r.autoClear = prevAutoClear;
    r.shadowMap.autoUpdate = prevShadowAuto;
    if (prevTarget) r.setRenderTarget(prevTarget);

    if (gpuQ) {
      gl.endQuery(timerExt.TIME_ELAPSED_EXT);
      pendingQueries.push(gpuQ);
    }

    const ms = performance.now() - t0;
    emaCpuMs = emaCpuMs === 0 ? ms : emaCpuMs * 0.85 + ms * 0.15;
  }

  // Automatically chain onto post.render when provided (works seamlessly for Drive & Race views!)
  let origPostRender = null;
  if (post && typeof post.render === 'function') {
    origPostRender = post.render;
    post.render = (s, c) => {
      origPostRender(s, c);
      render(renderer);
    };
  }

  function setQuality(q) {
    if (q !== 'low' && q !== 'med' && q !== 'high') return;
    curQuality = q;
    if (q === 'low' && fbTex) { fbTex.dispose(); fbTex = null; fbW = 0; fbH = 0; }
  }

  function dispose() {
    if (post && origPostRender) { post.render = origPostRender; origPostRender = null; }
    if (gl) {
      for (const q of pendingQueries) gl.deleteQuery(q);
      pendingQueries.length = 0;
    }
    if (fbTex) { fbTex.dispose(); fbTex = null; }
    tri.dispose();
    refractMat.dispose();
    lowMat.dispose();
  }

  return {
    update,
    render,
    setQuality,
    setEnabled(on) { enabled = !!on; },
    dispose,
    stats() {
      return {
        quality: curQuality,
        intensity: Math.round(intensity * 100) / 100,
        cockpit: cockpitMode > 0.5,
        refractive: curQuality !== 'low',
        cpuMs: Math.round(emaCpuMs * 100) / 100,
        gpuMs: Math.round(emaGpuMs * 100) / 100,
      };
    },
    debugState() {
      return {
        intensity,
        cockpitMode,
        simTime: visorState.simTime,
        gravPhase: visorState.gravPhase,
        aeroPhase: visorState.aeroPhase,
        flowDir: visorState.flowDir,
        aeroRate: visorState.aeroRate,
        vSmooth: visorState.vSmooth,
        speedNorm: visorState.speedNorm,
      };
    },
  };
}
