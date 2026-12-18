// Camera-wrapped optical rain streaks (1/30 s shutter velocity stretch, sub-pixel energy
// conservation, sky/floodlight/lightning lens shading), camera-centred grid ground splashes
// mapped onto local road elevation, and 3D forked storm lightning with acoustic thunder delay.
// Original implementation for Three.js r160 (WebGL2).
import * as THREE from 'three';
import { RAIN_COVER_GLSL } from './mirror.js';
import {
  createRainCamVelState,
  resolveRainCameraVelocity,
} from './rain-motion.js';

const BOX_W = 26.0;
const BOX_H = 16.0;
const BOX_D = 26.0;
const BOX_FORWARD_SHIFT = 7.0;
const WRAP_PERIOD = 32.0;        // seconds; speeds are multiples of BOX_H / WRAP_PERIOD = 0.5 m/s
const WIND_DRIFT_SHARE = 0.40;
const SHUTTER_SEC = 1.0 / 30.0;
const MAX_STREAK_LEN = 2.4;
const SPLASH_CELL = 0.55;        // metres per splash grid cell
const MAX_LAMPS = 8;
const MAX_BOLT_SEGS = 96;
const SPEED_OF_SOUND = 343.0;    // m/s for delayed thunder

const STREAK_TIERS = { low: 5000, med: 14000, high: 26000 };
const SPLASH_SIDE  = { low: 44,   med: 72,    high: 96 };

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function posMod(v, m) {
  const r = v % m;
  return r < 0 ? r + m : r;
}

// ---------------------------------------------------------------------------
// 1. Optical Rain Streaks (camera-local wrapped box, 1/30 s shutter stretch)
// ---------------------------------------------------------------------------

const STREAK_VERT = /* glsl */ `
attribute vec4 aDrop;       // xyz in [0,1]^3 box coords, w = optical seed
attribute float aDropSpeed; // fall speed (7..10 m/s, exact wrap harmonic)

uniform vec3 uBoxSize;
uniform vec3 uBoxCenter;
uniform vec3 uWrapOff;
uniform float uFallClock;
uniform vec2 uWind;
uniform vec3 uCamVel;
uniform float uPixelScale;   // 2.0 * tan(0.5 * fovY) / viewportHeight
uniform float uRain;
uniform float uNearFadeMin;
uniform float uNearFadeMax;
uniform vec3 uSkyGlow;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uLightning;
uniform float uFogNear;
uniform float uFogFar;
uniform int uLampCount;
uniform vec4 uLampPos[${MAX_LAMPS}]; // xyz = world pos, w = distance falloff coeff
uniform vec3 uLampCol[${MAX_LAMPS}];

${RAIN_COVER_GLSL}

varying vec2 vUv;
varying float vFade;
varying float vFogA;
varying vec3 vLight;

void main() {
  // Wrap drop inside camera-local air box with zero large-world-coordinate jitter
  vec3 raw = aDrop.xyz * uBoxSize + vec3(
    uWrapOff.x,
    uWrapOff.y - aDropSpeed * uFallClock,
    uWrapOff.z
  );
  vec3 local = mod(raw, uBoxSize) - 0.5 * uBoxSize;
  vec3 midPos = uBoxCenter + local;

  // True 1/30 s shutter streak vector combining fall speed, wind drift, and camera velocity
  vec3 relVel = vec3(uWind.x * ${WIND_DRIFT_SHARE.toFixed(2)}, -aDropSpeed, uWind.y * ${WIND_DRIFT_SHARE.toFixed(2)}) - uCamVel;
  vec3 travel = relVel * ${SHUTTER_SEC.toFixed(6)};
  float tLen = length(travel);
  if (tLen > ${MAX_STREAK_LEN.toFixed(2)}) {
    travel *= ${MAX_STREAK_LEN.toFixed(2)} / tLen;
    tLen = ${MAX_STREAK_LEN.toFixed(2)};
  }

  // Kill drops sheltered under bridges, tunnels, gantries, or grandstand roofs.
  // Compensate for the +0.70 m road self-occlusion offset in sampleRainCover() and test
  // both streak endpoints so drops cannot leak through the upper ~1 m of low tunnel ceilings.
  vec3 covBias = vec3(0.0, -0.65, 0.0);
  float openSky = min(
    sampleRainCover(midPos + covBias),
    min(
      sampleRainCover(midPos - 0.5 * travel + covBias),
      sampleRainCover(midPos + 0.5 * travel + covBias)
    )
  );
  if (openSky < 0.04) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  // Stop drops cleanly below local asphalt/ground surface
  float gValid = 0.0;
  float gY = sampleGroundHeight(midPos.xz, midPos.y - 4.0, gValid);
  float aboveGround = gValid > 0.5 ? smoothstep(-0.08, 0.35, midPos.y - gY) : 1.0;
  if (aboveGround < 0.01) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  // Soft fade near box edges so drops never pop in/out of the air box
  vec3 margin = 0.5 * uBoxSize - abs(local);
  float edgeFade = smoothstep(0.0, 2.4, min(min(margin.x, margin.z), margin.y * 1.4));

  vec3 toCam = cameraPosition - midPos;
  float dist = length(toCam);
  float nearFade = smoothstep(uNearFadeMin, uNearFadeMax, dist);
  float farFade = 1.0 - smoothstep(13.5, 22.0, dist);

  float rainRamp = smoothstep(0.005, 0.14, uRain);
  float baseFade = openSky * aboveGround * edgeFade * nearFade * farFade * (0.45 + 0.55 * uRain) * rainRamp;
  if (baseFade < 0.002) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  vec3 axis = tLen > 1e-4 ? (travel / tLen) : vec3(0.0, -1.0, 0.0);
  vec3 viewDir = toCam / max(dist, 1e-4);

  // Camera-facing ribbon cross-axis; gracefully stays visible when drop moves nearly straight at lens
  vec3 side = cross(axis, viewDir);
  float sideLen = length(side);
  if (sideLen < 0.02) {
    vec3 upRef = abs(viewDir.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    side = normalize(cross(upRef, viewDir));
  } else {
    side /= sideLen;
  }

  // Full anti-aliased sub-pixel width (~1.84 px total ribbon) + true 2D shutter energy conservation:
  // a drop widened to prevent aliasing AND stretched across more pixels at 300 km/h spreads its fixed
  // photon budget inversely with both width and streak length.
  float pixelSize = dist * uPixelScale;
  float physW = 0.0017;
  float halfW = max(physW, 0.92 * pixelSize);
  float energy = physW / halfW;
  float stretchEnergy = 0.28 / max(0.28, tLen);

  // Quad corners: position.x in [-0.5, 0.5] -> span [-halfW, +halfW], position.y in [0, 1]
  vec3 worldPos = midPos + travel * (position.y - 0.5) + side * (position.x * 2.0 * halfW);

  // Optical water-lens drop illumination: sky dome + sun forward scatter + nearby floodlights + lightning
  float sunFwd = pow(max(dot(-viewDir, normalize(uSunDir)), 0.0), 5.0);
  float fres = 0.55 + 0.45 * aDrop.w;
  vec3 lightCol = uSkyGlow * fres + uSunColor * (0.14 + 1.15 * sunFwd);
  lightCol += vec3(2.2, 2.55, 3.2) * uLightning * (0.60 + 0.45 * aDrop.w);

  // Nearby floodlight masts and pulsing car rain-lights catch the falling rain curtain
  for (int i = 0; i < ${MAX_LAMPS}; i++) {
    if (i >= uLampCount) break;
    vec3 dl = uLampPos[i].xyz - midPos;
    float d2 = dot(dl, dl);
    float att = 1.0 / (1.0 + d2 * uLampPos[i].w);
    // Directional optical lens backlight lobe: streaks glow brightly inside/backlit by floodlight cones
    float back = 0.28 + 0.72 * pow(max(dot(-viewDir, dl * inversesqrt(max(d2, 0.01))), 0.0), 2.5);
    lightCol += uLampCol[i] * (att * back);
  }

  float fogFactor = clamp((dist - uFogNear) / max(uFogFar - uFogNear, 1.0), 0.0, 1.0);
  vFogA = 1.0 - fogFactor;
  vLight = lightCol;
  vFade = baseFade * energy * stretchEnergy * (0.58 + 0.48 * aDrop.w);
  vUv = vec2(position.x + 0.5, position.y);

  gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
}
`;

const STREAK_FRAG = /* glsl */ `
uniform vec3 uFogColor;

varying vec2 vUv;
varying float vFade;
varying float vFogA;
varying vec3 vLight;

void main() {
  float across = 1.0 - abs(vUv.x * 2.0 - 1.0);
  across = across * across * (3.0 - 2.0 * across);
  float along = smoothstep(0.0, 0.35, vUv.y) * (1.0 - smoothstep(0.65, 1.0, vUv.y));
  float a = min(vFade * across * 3.8, 0.24) * along;
  if (a < 0.0025) discard;

  // Premultiplied output (blendSrc = One, blendDst = OneMinusSrcAlpha)
  vec3 col = vLight * (a * 0.46 * vFogA) + uFogColor * (a * 0.09);
  gl_FragColor = vec4(col, a * 0.16);
}
`;

// ---------------------------------------------------------------------------
// 2. Camera-Centred Grid Ground Splashes (one splash alive per cell)
// ---------------------------------------------------------------------------

const SPLASH_VERT = /* glsl */ `
attribute vec2 aCellOffset; // integer cell offsets around camera-centred grid

uniform vec2 uGridOrigin;
uniform float uCellSize;
uniform float uTime;
uniform float uRain;
uniform float uFallbackY;
uniform vec3 uSkyGlow;
uniform float uLightning;
uniform float uFogNear;
uniform float uFogFar;
uniform int uLampCount;
uniform vec4 uLampPos[${MAX_LAMPS}]; // xyz = world pos, w = distance falloff coeff
uniform vec3 uLampCol[${MAX_LAMPS}];

${RAIN_COVER_GLSL}

varying vec2 vUv;
varying float vLife;
varying float vAlpha;
varying float vSeed;
varying vec3 vLight;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

void main() {
  vec2 cellId = uGridOrigin + aCellOffset;
  vec2 rnd = hash22(cellId);
  float rate = 1.65 + 1.15 * rnd.x;
  float phase = uTime * rate + rnd.y * 17.3;
  float cycle = floor(phase);
  float tCycle = fract(phase);

  // Active duty window: splash lives during first 62.5% of cycle, rests between drops
  float life = tCycle * 1.6;
  if (life >= 1.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  // Per-cycle jitter inside cell and rain-rate activation gate
  vec2 cRnd = hash22(cellId + cycle * vec2(19.7, 31.3));
  if (cRnd.x > uRain * 0.92 + 0.04) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  vec2 xz = (cellId + 0.12 + 0.76 * cRnd) * uCellSize;
  float gValid = 0.0;
  float gY = sampleGroundHeight(xz, uFallbackY, gValid);
  // Skip cells outside ground height map when cover/ground map is active
  if (uRainCoverCfg.y > 0.5 && gValid < 0.5) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  vec3 basePos = vec3(xz.x, gY + 0.008, xz.y);

  // Stop splashes underneath bridges, tunnels, gantries, and roof overhangs
  float openSky = sampleRainCover(basePos);
  if (openSky < 0.25) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  vec3 toCam = cameraPosition - basePos;
  float dist = length(toCam);
  float distFade = (1.0 - smoothstep(10.0, 25.0, dist)) * smoothstep(0.9, 2.2, dist);
  if (distFade < 0.01) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  // Crisp physical tarmac impact splash (~4-8 cm wide, low mist crown hugging the wet surface)
  float sizeBase = 0.014 + 0.013 * cRnd.y;
  float width = sizeBase * (0.65 + 1.05 * life);
  float height = sizeBase * (0.42 + 0.85 * sin(life * 3.14159265));

  // Cylindrical vertical billboard around world +Y anchored flush on road surface
  vec2 flatDir = normalize(vec2(toCam.x, toCam.z) + vec2(1e-5, 0.0));
  vec3 right = vec3(-flatDir.y, 0.0, flatDir.x);
  vec3 worldPos = basePos + right * (position.x * width * 1.65) + vec3(0.0, position.y * height * 1.15, 0.0);

  // Illumination from sky, lightning, and nearby floodlights / rain-lights (per-lamp falloff in .w)
  vec3 lightCol = uSkyGlow * 0.82 + vec3(2.0, 2.35, 3.0) * uLightning;
  for (int i = 0; i < ${MAX_LAMPS}; i++) {
    if (i >= uLampCount) break;
    vec3 dl = uLampPos[i].xyz - basePos;
    float d2 = dot(dl, dl);
    lightCol += uLampCol[i] * (0.72 / (1.0 + d2 * uLampPos[i].w));
  }

  float fogFactor = clamp((dist - uFogNear) / max(uFogFar - uFogNear, 1.0), 0.0, 1.0);
  vUv = vec2(position.x + 0.5, position.y);
  vLife = life;
  vSeed = hash21(cellId + cycle);
  float splashRamp = smoothstep(0.01, 0.16, uRain);
  vAlpha = distFade * openSky * (1.0 - fogFactor) * smoothstep(0.0, 0.14, life) * (1.0 - smoothstep(0.55, 1.0, life)) * splashRamp;
  vLight = lightCol;

  gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
}
`;

const SPLASH_FRAG = /* glsl */ `
varying vec2 vUv;
varying float vLife;
varying float vAlpha;
varying float vSeed;
varying vec3 vLight;

void main() {
  vec2 p = vec2(vUv.x * 2.0 - 1.0, vUv.y);
  float r = abs(p.x);

  // Low delicate expanding micro-spray burst + faint central rebound droplet
  float crownR = mix(0.22, 0.85, vLife);
  float crownY = mix(0.14, 0.48, sin(vLife * 3.14159265));
  float rim  = exp(-pow((r - crownR) / 0.24, 2.0)) * exp(-pow((p.y - crownY * (0.4 + 0.6 * r)) / 0.22, 2.0)) * 0.68;
  float mist = exp(-(r * r * 2.8 + pow((p.y - 0.18) / 0.28, 2.0))) * 0.48;
  float jet  = exp(-pow(r / 0.10, 2.0)) * smoothstep(0.18, 0.45, vLife) * (1.0 - smoothstep(0.65, 1.0, vLife))
             * exp(-pow((p.y - mix(0.12, 0.72, vLife)) / 0.20, 2.0)) * 0.55;

  float window = smoothstep(1.0, 0.42, length(vec2(p.x, (p.y - 0.30) * 1.45)));
  float shape = (rim + mist + jet) * window;

  float a = clamp(shape * vAlpha * 0.58, 0.0, 0.36);
  if (a < 0.004) discard;

  vec3 col = vLight * (a * 0.66);
  gl_FragColor = vec4(col, a * 0.22);
}
`;

// ---------------------------------------------------------------------------
// 3. Storm Lightning (scheduler + forked 3D bolt ribbon mesh + thunder delay)
// ---------------------------------------------------------------------------

const BOLT_VERT = /* glsl */ `
attribute vec3 aSegA;
attribute vec3 aSegB;
attribute float aSegWidth;

uniform float uBoltFlash;

varying vec2 vUv;
varying float vWidth;

void main() {
  if (uBoltFlash < 0.01 || aSegWidth <= 0.001) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec3 pos = mix(aSegA, aSegB, position.y);
  vec3 dir = normalize(aSegB - aSegA + vec3(0.0, 1e-4, 0.0));
  vec3 toCam = normalize(cameraPosition - pos);
  vec3 side = cross(dir, toCam);
  float sLen = length(side);
  side = sLen > 1e-4 ? (side / sLen) : vec3(1.0, 0.0, 0.0);

  // Wide outer glow envelope; fragment shader carves blazing thin core + broad halo
  float dist = length(cameraPosition - pos);
  float w = max(aSegWidth, dist * 0.0042) * 3.8;
  vec3 worldPos = pos + side * (position.x * w);

  vUv = vec2(position.x + 0.5, position.y);
  vWidth = aSegWidth;
  gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
}
`;

const BOLT_FRAG = /* glsl */ `
uniform float uBoltFlash;

varying vec2 vUv;
varying float vWidth;

void main() {
  float d = abs(vUv.x * 2.0 - 1.0);
  float core = exp(-d * d * 42.0);
  float halo = exp(-d * d * 4.5) * 0.48;
  float endCap = smoothstep(0.0, 0.08, vUv.y) * smoothstep(1.0, 0.92, vUv.y);
  float energy = (core * 2.4 + halo) * uBoltFlash * (0.45 + 0.55 * min(vWidth * 0.5, 1.0)) * (0.75 + 0.25 * endCap);
  if (energy < 0.005) discard;
  vec3 col = mix(vec3(0.48, 0.68, 1.0), vec3(1.0, 0.98, 1.0), clamp(core, 0.0, 1.0)) * energy;
  gl_FragColor = vec4(col, 1.0);
}
`;

export function createStormLightning({ scene, seed = 0x42a9d311 } = {}) {
  const rand = mulberry32(seed);
  const range = (a, b) => a + (b - a) * rand();

  // Instanced quad geometry for up to MAX_BOLT_SEGS forked lightning segments
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([
    -0.5, 0, 0,
     0.5, 0, 0,
     0.5, 1, 0,
    -0.5, 1, 0,
  ], 3));
  geo.setIndex([0, 1, 2, 0, 2, 3]);

  const segA = new Float32Array(MAX_BOLT_SEGS * 3);
  const segB = new Float32Array(MAX_BOLT_SEGS * 3);
  const segW = new Float32Array(MAX_BOLT_SEGS);
  const attrA = new THREE.InstancedBufferAttribute(segA, 3);
  const attrB = new THREE.InstancedBufferAttribute(segB, 3);
  const attrW = new THREE.InstancedBufferAttribute(segW, 1);
  attrA.setUsage(THREE.DynamicDrawUsage);
  attrB.setUsage(THREE.DynamicDrawUsage);
  attrW.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('aSegA', attrA);
  geo.setAttribute('aSegB', attrB);
  geo.setAttribute('aSegWidth', attrW);
  geo.instanceCount = 0;

  const mat = new THREE.ShaderMaterial({
    vertexShader: BOLT_VERT,
    fragmentShader: BOLT_FRAG,
    uniforms: {
      uBoltFlash: { value: 0 },
    },
    transparent: true,
    depthTest: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    fog: false,
    toneMapped: false,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'weather-lightning-bolt';
  mesh.frustumCulled = false;
  mesh.renderOrder = 14;
  mesh.visible = false;
  // Intentionally NOT setting skipMirror so lightning strikes reflect in wet road puddles
  if (scene) scene.add(mesh);

  const MAX_STROKES = 4;
  const strokes = new Float32Array(MAX_STROKES * 3); // [onset, peak, decay]
  let strokeCount = 0;
  let strikeAge = -1;
  let strikeDist = 1400;
  let strikeBearing = 0.6;
  let waitTimer = 3.5;
  let flash = 0;
  let boltFlash = 0;

  // Pending acoustic thunder queue: [{ delay, distance, dirX, dirZ, intensity }]
  const thunderQueue = [];
  const thunderListeners = new Set();

  const vCamRight = new THREE.Vector3();

  function buildBoltSegments(originX, originY, originZ) {
    let count = 0;
    const pushSeg = (ax, ay, az, bx, by, bz, w) => {
      if (count >= MAX_BOLT_SEGS) return;
      const i3 = count * 3;
      segA[i3] = ax; segA[i3 + 1] = ay; segA[i3 + 2] = az;
      segB[i3] = bx; segB[i3 + 1] = by; segB[i3 + 2] = bz;
      segW[count] = w;
      count++;
    };

    // Trunk descends from storm cloud deck (~620 m above ground) to horizon/ground
    const topY = originY + range(520, 680);
    const botY = originY - 25;
    const steps = 22;
    let cx = originX + range(-35, 35);
    let cy = topY;
    let cz = originZ + range(-35, 35);

    const branchSeeds = [];
    for (let i = 0; i < steps && count < MAX_BOLT_SEGS - 12; i++) {
      const f = (i + 1) / steps;
      const ny = topY + (botY - topY) * f;
      const jag = (1 - 0.45 * f) * 26.0;
      const nx = cx + range(-jag, jag);
      const nz = cz + range(-jag, jag);
      pushSeg(cx, cy, cz, nx, ny, nz, 1.85 - 0.55 * f);
      if (i > 2 && i < steps - 4 && rand() < 0.28 && branchSeeds.length < 4) {
        branchSeeds.push([nx, ny, nz, 1.0 - f * 0.4]);
      }
      cx = nx; cy = ny; cz = nz;
    }

    // Tapered secondary branches forking outward
    for (const [bx0, by0, bz0, w0] of branchSeeds) {
      let bx = bx0, by = by0, bz = bz0;
      const dirAngle = range(0, Math.PI * 2);
      const dx = Math.cos(dirAngle) * range(18, 36);
      const dz = Math.sin(dirAngle) * range(18, 36);
      const bSteps = Math.floor(range(5, 10));
      for (let k = 0; k < bSteps && count < MAX_BOLT_SEGS; k++) {
        const bf = (k + 1) / bSteps;
        const nbx = bx + dx * 0.55 + range(-14, 14);
        const nby = by - range(22, 40);
        const nbz = bz + dz * 0.55 + range(-14, 14);
        pushSeg(bx, by, bz, nbx, nby, nbz, Math.max(0.35, w0 * (1.0 - bf * 0.72)));
        bx = nbx; by = nby; bz = nbz;
      }
    }

    attrA.needsUpdate = true;
    attrB.needsUpdate = true;
    attrW.needsUpdate = true;
    geo.instanceCount = count;
  }

  function trigger(bearingRad = range(0, Math.PI * 2), dist = range(420, 1800), camera = null, sky = null) {
    strikeBearing = bearingRad;
    strikeDist = Math.max(250, dist);
    strikeAge = 0;

    // 2 to 4 rapid return-stroke peaks (classic multi-flicker lightning cadence)
    strokeCount = 2 + Math.floor(rand() * (MAX_STROKES - 1));
    let onset = 0;
    for (let i = 0; i < strokeCount; i++) {
      strokes[i * 3] = onset;
      strokes[i * 3 + 1] = i === 0 ? 1.0 : range(0.42, 0.90);
      strokes[i * 3 + 2] = range(0.032, 0.082);
      onset += range(0.048, 0.115);
    }

    const dirX = Math.cos(strikeBearing);
    const dirZ = Math.sin(strikeBearing);
    const baseX = camera ? camera.position.x : 0;
    const baseY = camera ? camera.position.y : 0;
    const baseZ = camera ? camera.position.z : 0;
    buildBoltSegments(baseX + dirX * strikeDist, baseY, baseZ + dirZ * strikeDist);

    // Sync cloud-deck illumination if procedural sky is active
    if (sky && typeof sky.triggerLightning === 'function') {
      try { sky.triggerLightning(strikeBearing, strikeDist); } catch (_) {}
    }

    // Queue delayed acoustic thunder wave (distance / 343 m/s)
    const intensity = Math.min(1, 0.45 + 0.55 / (1 + (strikeDist / 1600) * (strikeDist / 1600)));
    thunderQueue.push({
      delay: strikeDist / SPEED_OF_SOUND,
      distance: strikeDist,
      dirX,
      dirZ,
      intensity,
    });
    if (thunderQueue.length > 6) thunderQueue.shift();
  }

  function update(dt, stormRate, camera = null, sky = null) {
    const d = Math.max(0, Math.min(0.1, dt || 0));

    // Advance pending thunder waves and notify audio listeners at exact arrival time
    if (thunderQueue.length > 0 && d > 0) {
      if (camera) vCamRight.set(1, 0, 0).transformDirection(camera.matrixWorld).normalize();
      else vCamRight.set(1, 0, 0);
      for (let i = thunderQueue.length - 1; i >= 0; i--) {
        const th = thunderQueue[i];
        th.delay -= d;
        if (th.delay <= 0) {
          thunderQueue.splice(i, 1);
          const pan = Math.max(-1, Math.min(1, th.dirX * vCamRight.x + th.dirZ * vCamRight.z));
          const ev = { distance: th.distance, pan, intensity: th.intensity };
          for (const fn of thunderListeners) {
            try { fn(ev); } catch (_) {}
          }
        }
      }
    }

    if (strikeAge >= 0) strikeAge += d;
    if (stormRate > 0.08 && d > 0) {
      waitTimer -= d * (0.28 + 1.35 * stormRate);
      if (waitTimer <= 0) {
        waitTimer = range(5.5, 15.0);
        // Bias strikes into the forward 140-deg view cone when camera is present so bolts are visible
        let bearing = range(0, Math.PI * 2);
        if (camera && rand() < 0.72) {
          const fwdX = -camera.matrixWorld.elements[8];
          const fwdZ = -camera.matrixWorld.elements[10];
          bearing = Math.atan2(fwdZ, fwdX) + range(-1.1, 1.1);
        }
        const dist = rand() < 0.35 ? range(450, 1050) : range(1050, 2400);
        trigger(bearing, dist, camera, sky);
      }
    }

    let level = 0;
    if (strikeAge >= 0 && strikeAge < 1.15) {
      for (let i = 0; i < strokeCount; i++) {
        const since = strikeAge - strokes[i * 3];
        if (since >= 0) level += strokes[i * 3 + 1] * Math.exp(-since / strokes[i * 3 + 2]);
      }
      level *= 0.42 + 0.58 / (1 + (strikeDist / 1800) * (strikeDist / 1800));
    }

    // Blend with sky.lightningFlash so cloud flash and raindrop illumination never disagree
    const skyFlash = sky && typeof sky.lightningFlash === 'number' ? sky.lightningFlash : 0;
    boltFlash = Math.min(1.0, level);
    flash = Math.min(1.0, Math.max(boltFlash, skyFlash));
    mat.uniforms.uBoltFlash.value = boltFlash;
    mesh.visible = boltFlash > 0.015 && geo.instanceCount > 0;
    return flash;
  }

  function onThunder(fn) {
    if (typeof fn !== 'function') return () => {};
    thunderListeners.add(fn);
    return () => thunderListeners.delete(fn);
  }

  function dispose() {
    mesh.removeFromParent();
    geo.dispose();
    mat.dispose();
    thunderListeners.clear();
    thunderQueue.length = 0;
  }

  return {
    mesh,
    get flash() { return flash; },
    get boltFlash() { return boltFlash; },
    trigger,
    update,
    onThunder,
    dispose,
  };
}

// ---------------------------------------------------------------------------
// 4. Unified Optical Rain + Ground Splashes Controller
// ---------------------------------------------------------------------------

export function createRain({ scene, quality = 'high', isNight = false, rainCover = null, track = null } = {}) {
  let curQuality = STREAK_TIERS[quality] ? quality : 'high';
  const maxStreaks = STREAK_TIERS.high;
  const maxSplashSide = SPLASH_SIDE.high;

  const group = new THREE.Group();
  group.name = 'weather-precipitation';
  group.userData.skipMirror = true;
  if (scene) scene.add(group);

  const coverUniforms = rainCover ? rainCover.uniforms : {
    tRainCover: { value: null },
    tGroundDepth: { value: null },
    uRainCoverBox: { value: new THREE.Vector4(0, 0, 115, 1 / 160) },
    uRainCoverCfg: { value: new THREE.Vector2(1 / 88, 0) },
  };

  // Shared lamp uniform arrays (xyz = world pos, w = distance falloff; populated with floodlights + car rain-lights)
  const lampPosArr = Array.from({ length: MAX_LAMPS }, () => new THREE.Vector4(0, 0, 0, 0.004));
  const lampColArr = Array.from({ length: MAX_LAMPS }, () => new THREE.Vector3());
  const lampCountU = { value: 0 };

  // Pre-extract static night floodlight positions from track scenery ('floodGlow' Points)
  let floodPositions = null;
  let scannedFlood = false;
  function ensureFloodlights() {
    if (scannedFlood || !track || !track.group) return;
    const pts = track.group.getObjectByName('floodGlow');
    if (pts && pts.geometry && pts.geometry.attributes && pts.geometry.attributes.position) {
      floodPositions = pts.geometry.attributes.position.array;
      scannedFlood = true;
    } else if (track.group.children.length > 0) {
      scannedFlood = true;
    }
  }

  // ---- Build Streak InstancedMesh ----
  const streakGeo = new THREE.InstancedBufferGeometry();
  streakGeo.setAttribute('position', new THREE.Float32BufferAttribute([
    -0.5, 0, 0,
     0.5, 0, 0,
     0.5, 1, 0,
    -0.5, 1, 0,
  ], 3));
  streakGeo.setIndex([0, 1, 2, 0, 2, 3]);

  const dropData = new Float32Array(maxStreaks * 4);
  const dropSpeeds = new Float32Array(maxStreaks);
  const rng = mulberry32(0x71c3a905);
  for (let i = 0; i < maxStreaks; i++) {
    const i4 = i * 4;
    dropData[i4]     = rng();
    dropData[i4 + 1] = rng();
    dropData[i4 + 2] = rng();
    dropData[i4 + 3] = rng();
    // Quantize to 0.5 m/s harmonics in [7.0, 10.0] so BOX_H / WRAP_PERIOD wraps seamlessly
    dropSpeeds[i] = 7.0 + 0.5 * Math.floor(rng() * 7);
  }
  streakGeo.setAttribute('aDrop', new THREE.InstancedBufferAttribute(dropData, 4));
  streakGeo.setAttribute('aDropSpeed', new THREE.InstancedBufferAttribute(dropSpeeds, 1));
  streakGeo.instanceCount = 0;

  const streakMat = new THREE.ShaderMaterial({
    vertexShader: STREAK_VERT,
    fragmentShader: STREAK_FRAG,
    uniforms: {
      uBoxSize: { value: new THREE.Vector3(BOX_W, BOX_H, BOX_D) },
      uBoxCenter: { value: new THREE.Vector3() },
      uWrapOff: { value: new THREE.Vector3() },
      uFallClock: { value: 0 },
      uWind: { value: new THREE.Vector2(1.4, -0.6) },
      uCamVel: { value: new THREE.Vector3() },
      uPixelScale: { value: 0.0014 },
      uRain: { value: 0 },
      uNearFadeMin: { value: 0.72 },
      uNearFadeMax: { value: 1.65 },
      uSkyGlow: { value: new THREE.Vector3(0.55, 0.62, 0.68) },
      uSunDir: { value: new THREE.Vector3(0.3, 0.85, 0.4) },
      uSunColor: { value: new THREE.Vector3(0.4, 0.45, 0.48) },
      uLightning: { value: 0 },
      uFogNear: { value: 60 },
      uFogFar: { value: 650 },
      uFogColor: { value: new THREE.Color(0x6d7b82) },
      uLampCount: lampCountU,
      uLampPos: { value: lampPosArr },
      uLampCol: { value: lampColArr },
      tRainCover: coverUniforms.tRainCover,
      tGroundDepth: coverUniforms.tGroundDepth,
      uRainCoverBox: coverUniforms.uRainCoverBox,
      uRainCoverCfg: coverUniforms.uRainCoverCfg,
    },
    transparent: true,
    depthTest: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    side: THREE.DoubleSide,
    fog: false,
  });

  const streakMesh = new THREE.Mesh(streakGeo, streakMat);
  streakMesh.name = 'weather-rain-streaks';
  streakMesh.frustumCulled = false;
  streakMesh.renderOrder = 11;
  streakMesh.userData.skipMirror = true;
  group.add(streakMesh);

  // ---- Build Camera-Centred Grid Splashes InstancedMesh ----
  const splashGeo = new THREE.InstancedBufferGeometry();
  splashGeo.setAttribute('position', new THREE.Float32BufferAttribute([
    -0.5, 0, 0,
     0.5, 0, 0,
     0.5, 1, 0,
    -0.5, 1, 0,
  ], 3));
  splashGeo.setIndex([0, 1, 2, 0, 2, 3]);

  const maxCells = maxSplashSide * maxSplashSide;
  const cellOffsets = new Float32Array(maxCells * 2);
  const cellAttr = new THREE.InstancedBufferAttribute(cellOffsets, 2);
  splashGeo.setAttribute('aCellOffset', cellAttr);

  let activeSplashSide = 0;
  function fillSplashGrid(side) {
    if (side === activeSplashSide) return;
    activeSplashSide = side;
    const half = (side - 1) * 0.5;
    let k = 0;
    for (let z = 0; z < side; z++) {
      for (let x = 0; x < side; x++) {
        cellOffsets[k++] = x - half;
        cellOffsets[k++] = z - half;
      }
    }
    cellAttr.needsUpdate = true;
    splashGeo.instanceCount = side * side;
  }
  fillSplashGrid(SPLASH_SIDE[curQuality]);

  const splashMat = new THREE.ShaderMaterial({
    vertexShader: SPLASH_VERT,
    fragmentShader: SPLASH_FRAG,
    uniforms: {
      uGridOrigin: { value: new THREE.Vector2() },
      uCellSize: { value: SPLASH_CELL },
      uTime: { value: 0 },
      uRain: { value: 0 },
      uFallbackY: { value: 0 },
      uSkyGlow: streakMat.uniforms.uSkyGlow,
      uLightning: streakMat.uniforms.uLightning,
      uFogNear: streakMat.uniforms.uFogNear,
      uFogFar: streakMat.uniforms.uFogFar,
      uLampCount: lampCountU,
      uLampPos: { value: lampPosArr },
      uLampCol: { value: lampColArr },
      tRainCover: coverUniforms.tRainCover,
      tGroundDepth: coverUniforms.tGroundDepth,
      uRainCoverBox: coverUniforms.uRainCoverBox,
      uRainCoverCfg: coverUniforms.uRainCoverCfg,
    },
    transparent: true,
    depthTest: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    side: THREE.DoubleSide,
    fog: false,
  });

  const splashMesh = new THREE.Mesh(splashGeo, splashMat);
  splashMesh.name = 'weather-rain-splashes';
  splashMesh.frustumCulled = false;
  splashMesh.renderOrder = 10;
  splashMesh.userData.skipMirror = true;
  group.add(splashMesh);

  // Double-precision drift & wrap accumulators (prevents distant-track float jitter)
  const accum = new Float64Array(4); // [driftX, driftZ, fallClock, splashClock]
  const camVelState = createRainCamVelState();
  const smoothCamVel = new THREE.Vector3();

  const vCamPos = new THREE.Vector3();
  const vCamFwd = new THREE.Vector3();
  const vBoxCenter = new THREE.Vector3();
  const bestD2 = new Float64Array(MAX_LAMPS);

  function gatherNearbyLamps(camPos, cars, rain) {
    ensureFloodlights();
    let count = 0;

    // Pick closest overhead floodlights (up to 6 at night/dusk)
    const maxFlood = floodPositions && floodPositions.length ? 6 : 0;
    if (maxFlood > 0) {
      for (let i = 0; i < maxFlood; i++) bestD2[i] = 1e12;
      const bestIdx = [-1, -1, -1, -1, -1, -1];
      const n = floodPositions.length;
      for (let i = 0; i < n; i += 3) {
        const dx = floodPositions[i] - camPos.x;
        const dy = floodPositions[i + 1] - camPos.y;
        const dz = floodPositions[i + 2] - camPos.z;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > 110 * 110) continue;
        // Insertion into tiny sorted top-6 list (zero allocations)
        for (let k = 0; k < maxFlood; k++) {
          if (d2 < bestD2[k]) {
            for (let m = maxFlood - 1; m > k; m--) {
              bestD2[m] = bestD2[m - 1];
              bestIdx[m] = bestIdx[m - 1];
            }
            bestD2[k] = d2;
            bestIdx[k] = i;
            break;
          }
        }
      }
      const boost = isNight ? 1.15 : 0.32;
      for (let k = 0; k < maxFlood; k++) {
        const idx = bestIdx[k];
        if (idx < 0) break;
        // Focused stadium floodlight beam pool (~10-24 m throw so dark night sky stays crisp)
        lampPosArr[count].set(floodPositions[idx], floodPositions[idx + 1], floodPositions[idx + 2], 0.012);
        lampColArr[count].set(1.0 * boost, 0.94 * boost, 0.84 * boost);
        count++;
      }
    }

    // Add up to 2 closest active red rear rain-lights from cars in wet conditions
    if (cars && cars.length && rain > 0.15) {
      let c1 = -1, d1 = 42 * 42;
      let c2 = -1, d2min = 42 * 42;
      for (let i = 0; i < cars.length; i++) {
        const c = cars[i];
        if (!c || c.hidden || c.out) continue;
        const dx = c.x - camPos.x;
        const dy = (c.y || 0) - camPos.y;
        const dz = c.z - camPos.z;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < 2.2 * 2.2 || d2 > d2min) continue;
        if (d2 < d1) {
          c2 = c1; d2min = d1;
          c1 = i; d1 = d2;
        } else {
          c2 = i; d2min = d2;
        }
      }
      const pulse = 0.55 + 0.45 * (Math.sin(accum[3] * 25.0) > 0 ? 1.0 : 0.25);
      const rGain = (isNight ? 1.55 : 0.72) * pulse;
      for (const idx of [c1, c2]) {
        if (idx < 0 || count >= MAX_LAMPS) break;
        const c = cars[idx];
        const h = c.h || 0;
        // Tight rear rain-light halo (~1.5-3.2 m behind diffuser; never stains distant ground/grass)
        lampPosArr[count].set(c.x - Math.sin(h) * 2.65, (c.y || 0) + 0.34, c.z - Math.cos(h) * 2.65, 0.55);
        lampColArr[count].set(rGain, 0.07 * rGain, 0.05 * rGain);
        count++;
      }
    }

    lampCountU.value = count;
  }

  function update(dt, o = {}) {
    const rain = Math.max(0, Math.min(1, o.rain || 0));
    const camera = o.camera;
    const visible = rain > 0.01 && !!camera;
    group.visible = visible;
    if (!visible) {
      camVelState.hasPrev = false;
      return;
    }

    const windX = o.windX != null ? o.windX : 1.8;
    const windZ = o.windZ != null ? o.windZ : -0.9;

    camera.updateMatrixWorld();
    vCamPos.setFromMatrixPosition(camera.matrixWorld);
    vCamFwd.set(0, 0, -1).transformDirection(camera.matrixWorld);
    const flatLen = Math.hypot(vCamFwd.x, vCamFwd.z) || 1;
    const fx = vCamFwd.x / flatLen;
    const fz = vCamFwd.z / flatLen;

    // Resolve true airflow/camera velocity (m/s) and clamped simDt (pause/FPS-drop/16x safe)
    resolveRainCameraVelocity(camVelState, {
      dt,
      speed: o.speed != null ? o.speed : 1,
      paused: !!o.paused,
      cut: !!o.cut,
      camPos: vCamPos,
      shot: o.shot || null,
      onboard: !!o.onboard,
      focus: o.focus || null,
    });
    const d = camVelState.simDt;
    smoothCamVel.set(camVelState.vx, camVelState.vy, camVelState.vz);

    // Advance double-precision wind drift & wrap clocks
    accum[0] = posMod(accum[0] + windX * WIND_DRIFT_SHARE * d, BOX_W);
    accum[1] = posMod(accum[1] + windZ * WIND_DRIFT_SHARE * d, BOX_D);
    accum[2] = posMod(accum[2] + d, WRAP_PERIOD);
    accum[3] += d;

    // Shift box ahead of camera to invest density in front of the lens
    vBoxCenter.set(
      vCamPos.x + fx * BOX_FORWARD_SHIFT,
      vCamPos.y + 1.5,
      vCamPos.z + fz * BOX_FORWARD_SHIFT
    );

    const su = streakMat.uniforms;
    su.uBoxCenter.value.copy(vBoxCenter);
    su.uWrapOff.value.set(
      posMod(accum[0] - vBoxCenter.x, BOX_W),
      posMod(-vBoxCenter.y, BOX_H),
      posMod(accum[1] - vBoxCenter.z, BOX_D)
    );
    su.uFallClock.value = accum[2];
    su.uWind.value.set(windX, windZ);
    su.uCamVel.value.copy(smoothCamVel);
    su.uRain.value = rain;

    const fovRad = ((camera.fov || 56) * Math.PI) / 180;
    const viewH = Math.max(240, o.viewHeight || 720);
    su.uPixelScale.value = (2.0 * Math.tan(0.5 * fovRad)) / viewH;

    // Smooth near-camera clearance so drops stream cleanly past the lens without lens-edge clutter
    const isOnboard = !!o.onboard;
    su.uNearFadeMin.value = isOnboard ? 0.90 : 1.55;
    su.uNearFadeMax.value = isOnboard ? 2.40 : 4.20;

    // Sky / sun / lightning / fog lighting for optical raindrop lens shading
    const flash = o.lightningFlash || 0;
    su.uLightning.value = flash;
    if (o.skyGlow) su.uSkyGlow.value.copy(o.skyGlow);
    else if (isNight) su.uSkyGlow.value.set(0.14, 0.17, 0.24);
    else su.uSkyGlow.value.set(0.58, 0.67, 0.72);

    if (o.sunDir) su.uSunDir.value.copy(o.sunDir);
    if (o.sunColor) su.uSunColor.value.copy(o.sunColor);
    else if (isNight) su.uSunColor.value.set(0.12, 0.14, 0.18);
    else su.uSunColor.value.set(0.32, 0.38, 0.42);

    if (o.fogColor) su.uFogColor.value.copy(o.fogColor);
    su.uFogNear.value = o.fogNear != null ? o.fogNear : 45;
    su.uFogFar.value = o.fogFar != null ? o.fogFar : 550;

    gatherNearbyLamps(vCamPos, o.cars, rain);

    // Active drop count ramps smoothly from zero so mid-session rain onset has no sudden streak pop
    const tierMax = STREAK_TIERS[curQuality] || STREAK_TIERS.high;
    streakGeo.instanceCount = Math.max(0, Math.min(maxStreaks, Math.round(tierMax * Math.pow(rain, 0.76))));

    // Camera-centred ground splash grid snapped to cell lattice
    const spu = splashMat.uniforms;
    const gridX = Math.floor((vCamPos.x + fx * 6.0) / SPLASH_CELL);
    const gridZ = Math.floor((vCamPos.z + fz * 6.0) / SPLASH_CELL);
    spu.uGridOrigin.value.set(gridX, gridZ);
    spu.uTime.value = accum[3];
    spu.uRain.value = rain;
    spu.uFallbackY.value = o.focus && o.focus.y != null ? o.focus.y : (vCamPos.y - 1.3);
    splashMesh.visible = rain > 0.012;
  }

  function setQuality(q) {
    if (!STREAK_TIERS[q] || q === curQuality) return;
    curQuality = q;
    fillSplashGrid(SPLASH_SIDE[curQuality]);
  }

  function dispose() {
    group.removeFromParent();
    streakGeo.dispose();
    streakMat.dispose();
    splashGeo.dispose();
    splashMat.dispose();
  }

  return {
    group,
    setQuality,
    update,
    dispose,
    stats() {
      return {
        quality: curQuality,
        streaks: streakGeo.instanceCount,
        splashes: splashMesh.visible ? splashGeo.instanceCount : 0,
        lamps: lampCountU.value,
      };
    },
    debugState() {
      return {
        camVel: [smoothCamVel.x, smoothCamVel.y, smoothCamVel.z],
        wind: [streakMat.uniforms.uWind.value.x, streakMat.uniforms.uWind.value.y],
        fallClock: accum[2],
        splashClock: accum[3],
        rain: streakMat.uniforms.uRain.value,
      };
    },
  };
}
