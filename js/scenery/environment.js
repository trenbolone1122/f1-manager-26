// Sky, sun or floodlight key, ambient, haze and the PMREM environment used for reflections.
// The sky (gradient, haze band, two cloud layers lit from the sun side) is painted once into a texture when the track
// loads, so every quality tier including the phone one gets the full sky for the price of one texture lookup.
// Owner: track_builder (v1), f1_graphics_engineer (v2 look).
import * as THREE from 'three';

// cover: cloud threshold (lower = more cloud). fog: [near, far] metres. elev: sun height in degrees.
const SKY = {
  day:   { zenith: [0.085, 0.25, 0.72], mid: [0.30, 0.52, 0.88], horizon: [0.66, 0.79, 0.93], haze: [0.72, 0.80, 0.88], sun: [1.0, 0.945, 0.85], sunI: 3.35, hemiSky: [0.7, 0.78, 0.95], hemiGnd: [0.34, 0.31, 0.25], hemiI: 0.5, elev: 46,
           cloud: [1.0, 0.99, 0.97], cloudDark: [0.50, 0.56, 0.68], cover: 0.5, cirrus: 0.35, fog: [300, 5200], envI: 0.9, exposure: 1.04 },
  dusk:  { zenith: [0.06, 0.12, 0.36], mid: [0.30, 0.30, 0.52], horizon: [0.98, 0.55, 0.26], haze: [0.62, 0.44, 0.36], sun: [1.0, 0.60, 0.33], sunI: 2.7, hemiSky: [0.62, 0.64, 0.92], hemiGnd: [0.46, 0.37, 0.31], hemiI: 1.6, elev: 13,
           cloud: [1.0, 0.60, 0.42], cloudDark: [0.26, 0.22, 0.36], cover: 0.5, cirrus: 0.6, fog: [250, 4200], envI: 0.9, exposure: 1.02 },
  night: { zenith: [0.004, 0.006, 0.018], mid: [0.012, 0.014, 0.032], horizon: [0.05, 0.045, 0.07], haze: [0.03, 0.03, 0.045], sun: [1.0, 0.975, 0.93], sunI: 3.1, hemiSky: [0.46, 0.54, 0.8], hemiGnd: [0.27, 0.24, 0.22], hemiI: 0.46, elev: 64,
           cloud: [0.075, 0.07, 0.09], cloudDark: [0.018, 0.018, 0.03], cover: 0.56, cirrus: 0.2, fog: [200, 3200], envI: 0.55, exposure: 1.3 },
};
// Weather and air of the place: merged over the time-of-day preset. A place module can override any key with config.sky.
const LOOKS = {
  clear:    { zenith: [0.06, 0.22, 0.72], mid: [0.25, 0.49, 0.90], cover: 0.63, cirrus: 0.25, sunI: 3.5, fog: [360, 6200] },                                     // Mediterranean high pressure
  summer:   { zenith: [0.12, 0.30, 0.72], mid: [0.38, 0.57, 0.86], horizon: [0.76, 0.83, 0.90], haze: [0.80, 0.84, 0.87], cover: 0.57, cirrus: 0.5, fog: [240, 3900] }, // warm and milky
  fair:     {},
  broken:   { zenith: [0.09, 0.24, 0.66], mid: [0.33, 0.52, 0.84], cover: 0.41, cirrus: 0.15, cloudDark: [0.40, 0.45, 0.56], sunI: 3.15, hemiI: 0.58, fog: [300, 4600] },    // Atlantic: big cumulus with gaps
  tropical: { zenith: [0.10, 0.27, 0.70], mid: [0.40, 0.60, 0.88], horizon: [0.80, 0.86, 0.92], haze: [0.84, 0.88, 0.90], cover: 0.45, cirrus: 0.3, sunI: 3.45, elev: 58, fog: [200, 3300] },
  smog:     { zenith: [0.20, 0.34, 0.62], mid: [0.50, 0.62, 0.78], horizon: [0.82, 0.83, 0.82], haze: [0.84, 0.84, 0.82], cover: 0.6, cirrus: 0.55, sunI: 3.0, hemiI: 0.62, fog: [170, 2700] },
  altitude: { zenith: [0.05, 0.19, 0.66], mid: [0.24, 0.46, 0.86], horizon: [0.74, 0.80, 0.86], haze: [0.80, 0.82, 0.82], cover: 0.55, cirrus: 0.4, sunI: 3.6, fog: [220, 3600] },   // thin air, city haze below
  desert:   { zenith: [0.09, 0.26, 0.70], mid: [0.36, 0.55, 0.84], horizon: [0.84, 0.82, 0.76], haze: [0.86, 0.82, 0.74], cover: 0.68, cirrus: 0.3, sunI: 3.6, fog: [260, 4200] },
  // nights
  cityNight:   { zenith: [0.010, 0.011, 0.026], mid: [0.035, 0.028, 0.045], horizon: [0.14, 0.09, 0.07], haze: [0.085, 0.06, 0.055], cloud: [0.115, 0.085, 0.075], cloudDark: [0.03, 0.025, 0.035], cover: 0.5 },   // sodium glow under low cloud
  neonNight:   { zenith: [0.012, 0.010, 0.030], mid: [0.045, 0.028, 0.06], horizon: [0.20, 0.10, 0.13], haze: [0.09, 0.06, 0.075], cloud: [0.12, 0.08, 0.105], cloudDark: [0.03, 0.02, 0.04], cover: 0.6 },
  desertNight: { zenith: [0.004, 0.006, 0.018], mid: [0.014, 0.014, 0.028], horizon: [0.085, 0.066, 0.05], haze: [0.06, 0.05, 0.04], cover: 0.72, fog: [220, 3600] },                                           // dust in the floodlights
  coastNight:  { zenith: [0.004, 0.007, 0.022], mid: [0.016, 0.018, 0.04], horizon: [0.10, 0.075, 0.07], haze: [0.06, 0.05, 0.055], cover: 0.62 },
};
const LOOK_OF = {
  monaco: 'clear', barcelona: 'clear', madring: 'clear', baku: 'clear', 'albert-park': 'fair', montreal: 'fair', suzuka: 'fair', cota: 'fair',
  monza: 'summer', hungaroring: 'summer', silverstone: 'broken', spa: 'broken', zandvoort: 'broken', 'red-bull-ring': 'broken', interlagos: 'broken',
  sepang: 'tropical', miami: 'tropical', shanghai: 'smog', 'mexico-city': 'altitude',
  'marina-bay': 'cityNight', 'las-vegas': 'neonNight', jeddah: 'coastNight', sakhir: 'desertNight', lusail: 'desertNight',
};
export function skyConfig(scn) {
  const time = scn.time === 'night' ? 'night' : scn.time === 'dusk' ? 'dusk' : 'day';
  const look = LOOKS[scn.skyLook || LOOK_OF[scn.id]] || (time === 'day' && scn.setting === 'desert' ? LOOKS.desert : {});
  return { ...SKY[time], ...look, ...(scn.sky || {}) };
}

const NOISE = `
float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y); }
float fbm(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 6; i++) { s += a * noise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + vec2(17.1, 9.2); a *= 0.5; } return s; }`;
// v of the baked texture <-> elevation: from just below the horizon to the zenith
const VMAP = `const float V0 = 0.14; float skyV(float y){ return (asin(clamp(y, -1.0, 1.0)) + V0) / (1.5708 + V0); } float skyY(float v){ return sin(v * (1.5708 + V0) - V0); }`;

// ---- the painter: run once into a 2:1 strip (u = compass direction, v = elevation)
const BAKE_FRAG = `
uniform vec3 uZenith, uMid, uHorizon, uHaze, uSunDir, uSunCol, uCloud, uCloudDark;
uniform float uCover, uCirrus, uNight, uSeed;
varying vec2 vUv;
${NOISE}
${VMAP}
void main(){
  float y = skyY(vUv.y), a = (vUv.x - 0.5) * 6.2831853, c = sqrt(max(0.0, 1.0 - y * y));
  vec3 d = vec3(cos(a) * c, y, sin(a) * c);
  float h = clamp(d.y, 0.0, 1.0);
  // three-stop gradient: pale band at the horizon, saturated blue above it, deep at the zenith
  vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.26, pow(h, 0.72)));
  col = mix(col, uZenith, smoothstep(0.12, 0.95, pow(h, 0.6)));
  float sd = max(dot(d, uSunDir), 0.0), day = 1.0 - uNight;
  // light scattered around the sun and along the horizon under it
  col += uSunCol * day * (pow(sd, 24.0) * 0.20 + pow(sd, 5.0) * 0.10);
  col = mix(col, mix(uHorizon, uSunCol, 0.35), day * pow(sd, 3.0) * exp(-h * 9.0) * 0.5);
  if (d.y > 0.002) {
    // high thin streaks
    vec2 pc = d.xz / (d.y + 0.2) * vec2(0.55, 1.5) + uSeed * 3.1;
    float ci = smoothstep(0.52, 0.9, fbm(pc + fbm(pc * 0.5) * 1.4)) * uCirrus * smoothstep(0.03, 0.3, d.y);
    col = mix(col, mix(uCloud, col, 0.25), ci * 0.6);
    // cumulus deck: projected on a plane, warped, shaded by comparing the density a step towards the sun
    vec2 p = d.xz / (d.y + 0.085) * 0.95 + uSeed;
    vec2 w = vec2(fbm(p * 0.6 + 4.2), fbm(p * 0.6 + 11.7)) - 0.5;
    vec2 q = p + w * 1.3;
    float n = fbm(q), n2 = fbm(q * 3.1 + 5.0);
    float dens = n + (n2 - 0.5) * 0.16;
    float cl = smoothstep(uCover, uCover + 0.13, dens);
    vec2 sdir = normalize(uSunDir.xz + vec2(1e-4)) * 0.22;
    float towards = fbm(q + sdir) + (fbm((q + sdir) * 3.1 + 5.0) - 0.5) * 0.16;
    float lit = clamp(0.5 + (dens - towards) * 4.5, 0.0, 1.0);
    float thick = smoothstep(uCover, uCover + 0.42, dens);
    vec3 cc = mix(uCloudDark, uCloud, clamp(lit * 0.75 + (1.0 - thick) * 0.45, 0.0, 1.0));
    cc += uSunCol * day * pow(sd, 6.0) * 0.25 * (1.0 - thick);                 // silver lining near the sun
    cc = mix(cc, mix(uHorizon, cc, 0.35), exp(-d.y * 7.0));                     // far clouds sink into the haze
    col = mix(col, cc, cl * smoothstep(0.0, 0.07, d.y) * 0.96);
  }
  col = mix(col, uHaze, smoothstep(0.035, -0.10, d.y));
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`;

// ---- the dome: one lookup, plus the things that need to stay sharp (sun disc, stars, moon)
const VERT = `varying vec3 vDir; void main(){ vDir = position; vec4 p = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * p; gl_Position.z = gl_Position.w; }`;
const FRAG = `
uniform sampler2D tSky;
uniform vec3 uHaze, uSunDir, uSunCol, uMoonDir;
uniform float uNight, uSunDisc, uBaked, uOver;
uniform vec3 uZenith, uHorizon, uOverTop, uOverHor;
varying vec3 vDir;
float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
${VMAP}
void main(){
  vec3 d = normalize(vDir);
  vec3 col;
  if (uBaked > 0.5) col = texture2D(tSky, vec2(atan(d.z, d.x) * 0.15915494 + 0.5, skyV(d.y))).rgb;
  else col = mix(mix(uHorizon, uZenith, pow(clamp(d.y, 0.0, 1.0), 0.42)), uHaze, smoothstep(0.03, -0.12, d.y));
  if (uOver > 0.002) {
    // rain cloud: a grey deck, a little brighter towards the horizon and where the painted clouds were thin
    float lum = dot(col, vec3(0.3, 0.6, 0.1));
    vec3 oc = mix(uOverHor, uOverTop, smoothstep(-0.02, 0.5, d.y));
    oc *= mix(1.0, 0.8 + 0.42 * smoothstep(0.25, 0.95, lum), 1.0 - uNight);
    col = mix(col, oc, uOver);
  }
  float sd = max(dot(d, uSunDir), 0.0);
  col += uSunCol * (pow(sd, 1400.0) * 10.0 + pow(sd, 90.0) * 0.35) * uSunDisc * (1.0 - uOver) * (1.0 - uOver);
  if (uNight > 0.5 && uOver < 0.98) {
    vec2 sp = d.xz / (abs(d.y) + 0.25) * 90.0; vec2 cell = floor(sp);
    float st = hash(cell); float tw = step(0.9962, st) * smoothstep(0.35, 0.0, length(fract(sp) - 0.5));
    float lum = dot(col, vec3(0.3, 0.6, 0.1));
    col += vec3(0.9, 0.92, 1.0) * tw * smoothstep(0.06, 0.4, d.y) * (0.35 + 0.65 * fract(st * 977.0)) * clamp(1.0 - lum * 14.0, 0.0, 1.0) * (1.0 - uOver);
    float md = dot(d, uMoonDir);
    col += vec3(0.95, 0.93, 0.85) * (smoothstep(0.99990, 0.99995, md) * 0.9 + pow(max(md, 0.0), 600.0) * 0.06) * (1.0 - uOver);
  }
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  gl_FragColor.rgb += (hash(gl_FragCoord.xy) - 0.5) / 255.0;
}`;

const v3 = a => new THREE.Vector3(a[0], a[1], a[2]);
// rain cloud and the light under it
const OVERCAST = { top: [0.30, 0.325, 0.365], hor: [0.60, 0.63, 0.665], nightTop: [0.03, 0.03, 0.04], sun: [0.86, 0.9, 1.0], hemiSky: [0.74, 0.78, 0.85], hemiGnd: [0.36, 0.36, 0.35], fog: [110, 1900] };
function makeDome(cfg, sunDir, night, tex) {
  const moon = new THREE.Vector3(-sunDir.x, 0.42, -sunDir.z).normalize();
  const u = {
    tSky: { value: tex }, uBaked: { value: tex ? 1 : 0 }, uZenith: { value: v3(cfg.zenith) }, uHorizon: { value: v3(cfg.horizon) }, uHaze: { value: v3(cfg.haze) },
    uSunDir: { value: sunDir.clone() }, uSunCol: { value: v3(cfg.sun) }, uMoonDir: { value: moon }, uNight: { value: night ? 1 : 0 }, uSunDisc: { value: night ? 0 : 1 },
    uOver: { value: 0 }, uOverTop: { value: v3(night ? OVERCAST.nightTop : OVERCAST.top) }, uOverHor: { value: night ? v3(cfg.haze).multiplyScalar(1.25) : v3(OVERCAST.hor) },
  };
  const mat = new THREE.ShaderMaterial({ uniforms: u, vertexShader: VERT, fragmentShader: FRAG, side: THREE.BackSide, depthWrite: false, depthTest: true, fog: false });
  const m = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), mat);
  m.scale.setScalar(8000); m.frustumCulled = false; m.renderOrder = -10; m.name = 'sky';
  return m;
}

function bakeSky(renderer, cfg, sunDir, night, quality, seed) {
  const max = renderer.capabilities.maxTextureSize || 2048, W = Math.min(max, quality === 'high' ? 4096 : 2048), H = W / 4;
  const rt = new THREE.WebGLRenderTarget(W, H, { depthBuffer: false, stencilBuffer: false, generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, colorSpace: THREE.SRGBColorSpace });
  rt.texture.wrapS = THREE.RepeatWrapping; rt.texture.wrapT = THREE.ClampToEdgeWrapping;
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uZenith: { value: v3(cfg.zenith) }, uMid: { value: v3(cfg.mid || cfg.zenith) }, uHorizon: { value: v3(cfg.horizon) }, uHaze: { value: v3(cfg.haze) }, uSunDir: { value: sunDir.clone() }, uSunCol: { value: v3(cfg.sun) },
      uCloud: { value: v3(cfg.cloud) }, uCloudDark: { value: v3(cfg.cloudDark) }, uCover: { value: cfg.cover }, uCirrus: { value: cfg.cirrus || 0 }, uNight: { value: night ? 1 : 0 }, uSeed: { value: (seed % 97) * 0.37 },
    },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }', fragmentShader: BAKE_FRAG, depthTest: false, depthWrite: false, toneMapped: false,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat); quad.frustumCulled = false;
  const sc = new THREE.Scene(); sc.add(quad);
  const prev = renderer.getRenderTarget(), tm = renderer.toneMapping, xr = renderer.xr.enabled;
  renderer.toneMapping = THREE.NoToneMapping; renderer.xr.enabled = false;
  renderer.setRenderTarget(rt); renderer.render(sc, new THREE.Camera()); renderer.setRenderTarget(prev);
  renderer.toneMapping = tm; renderer.xr.enabled = xr;
  quad.geometry.dispose(); mat.dispose();
  return rt;
}

// scn: { time, sunAzimuth (rad, direction the light comes FROM measured like heading), quality, id, seed, sky? }
export function createEnvironment(scn) {
  const time = scn.time === 'night' ? 'night' : scn.time === 'dusk' ? 'dusk' : 'day';
  const cfg = skyConfig(scn), isNight = time === 'night';
  const el = THREE.MathUtils.degToRad(cfg.elev), az = scn.sunAzimuth || 0;
  const sunDir = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
  const dome = makeDome(cfg, sunDir, isNight, null);
  let envRT = null, envWetRT = null, pmrem = null, skyRT = null;
  const env = {
    time, isNight, sunDir, dome, cfg, overcast: 0, rainNow: 0,
    apply(scene, renderer) {
      scene.add(dome);
      scene.background = null;
      const fogCol = new THREE.Color(...cfg.horizon).lerp(new THREE.Color(...cfg.haze), 0.5);
      scene.fog = new THREE.Fog(fogCol, cfg.fog[0], cfg.fog[1]);
      if (renderer) {
        renderer.setClearColor(fogCol, 1);
        renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = cfg.exposure;
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.shadowMap.enabled = scn.quality !== 'low'; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        if (!skyRT) {
          try { skyRT = bakeSky(renderer, cfg, sunDir, isNight, scn.quality, scn.seed || 1); dome.material.uniforms.tSky.value = skyRT.texture; dome.material.uniforms.uBaked.value = 1; }
          catch (e) { console.warn('[track] sky bake failed, using the plain gradient', e); skyRT = null; }
        }
        // reflections: PMREM of the same sky (plus light bars at night so paint picks up the floodlights)
        pmrem = new THREE.PMREMGenerator(renderer);
        const es = new THREE.Scene(), d2 = makeDome(cfg, sunDir, isNight, skyRT ? skyRT.texture : null);
        d2.material.toneMapped = false; d2.scale.setScalar(50); es.add(d2);
        const gnd = new THREE.Mesh(new THREE.CircleGeometry(48, 24), new THREE.MeshBasicMaterial({ color: isNight ? 0x1b1b1e : 0x55584f }));
        gnd.rotation.x = -Math.PI / 2; gnd.position.y = -4; es.add(gnd);
        if (isNight || time === 'dusk') {
          const bm = new THREE.MeshBasicMaterial({ color: new THREE.Color(9, 8.6, 8), side: THREE.DoubleSide });
          for (let i = 0; i < 10; i++) { const a = i / 10 * Math.PI * 2, b = new THREE.Mesh(new THREE.PlaneGeometry(7, 1.6), bm); b.position.set(Math.sin(a) * 30, 15, Math.cos(a) * 30); b.lookAt(0, 0, 0); es.add(b); }
        }
        const tm = renderer.toneMapping; renderer.toneMapping = THREE.NoToneMapping;
        envRT = pmrem.fromScene(es, 0.02, 0.1, 100);
        renderer.toneMapping = tm;
        scene.environment = envRT.texture;
        env._probe = { es, d2, gnd, renderer };
      }
      env._fog = { col: fogCol.clone(), near: cfg.fog[0], far: cfg.fog[1] };
      const hemi = new THREE.HemisphereLight(new THREE.Color(...cfg.hemiSky), new THREE.Color(...cfg.hemiGnd), cfg.hemiI);
      hemi.name = 'trackHemi'; scene.add(hemi);
      // light bounced off buildings and the ground: keeps shade from going as blue as the open sky above it
      if (time === 'day') { const fill = new THREE.AmbientLight(new THREE.Color(1.0, 0.92, 0.8), 0.5); fill.name = 'trackFill'; scene.add(fill); env.fill = fill; }
      const sun = new THREE.DirectionalLight(new THREE.Color(...cfg.sun), cfg.sunI);
      sun.name = 'trackSun';
      sun.position.copy(sunDir).multiplyScalar(220);
      if (scn.quality !== 'low') {
        sun.castShadow = true;
        const sz = scn.quality === 'high' ? 2048 : 1024, r = scn.quality === 'high' ? 90 : 75;
        sun.shadow.mapSize.set(sz, sz);
        Object.assign(sun.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: 20, far: 520 });
        // The road and the ground receive but do not cast, so the bias only has to keep casters (stands, cars) from
        // shadowing themselves. Kept small: a large bias lifts the shadow off the tyres and the cars look like they hover.
        sun.shadow.bias = -0.00012; sun.shadow.normalBias = 0.03;
      }
      scene.add(sun); scene.add(sun.target);
      env.sun = sun; env.hemi = hemi; env.scene = scene;
      return { sun, isNight, hemi, time };
    },
    // weather: overcast 0..1 (cloud deck, flat grey light, short visibility), rain 0..1 (how far one can see)
    setWeather(o = {}) {
      const ov = Math.min(1, Math.max(0, o.overcast || 0)), rain = Math.min(1, Math.max(0, o.rain || 0));
      if (Math.abs(ov - env.overcast) < 0.002 && Math.abs(rain - env.rainNow) < 0.004) return;
      env.overcast = ov; env.rainNow = rain;
      dome.material.uniforms.uOver.value = ov;
      const sun = env.sun, hemi = env.hemi, sc = env.scene, k = isNight ? 0 : ov;
      if (sun) { sun.intensity = cfg.sunI * (1 - 0.86 * k); sun.color.setRGB(...cfg.sun).lerp(_c.setRGB(...OVERCAST.sun), k); }
      if (env.fill) env.fill.intensity = 0.5 * (1 - 0.7 * k);
      if (hemi) {
        hemi.intensity = cfg.hemiI * (1 + (time === 'dusk' ? 0.1 : 1.7) * k);
        hemi.color.setRGB(...cfg.hemiSky).lerp(_c.setRGB(...OVERCAST.hemiSky), k); hemi.groundColor.setRGB(...cfg.hemiGnd).lerp(_c.setRGB(...OVERCAST.hemiGnd), k);
      }
      if (sc && sc.fog && env._fog) {
        const f = env._fog, far = Math.min(f.far, OVERCAST.fog[1] - 800 * rain), near = Math.min(f.near, OVERCAST.fog[0] - 50 * rain);
        if (isNight) { sc.fog.color.copy(f.col).multiplyScalar(1 + 0.5 * ov); }
        else sc.fog.color.copy(f.col).lerp(_c.setRGB(...OVERCAST.hor).multiplyScalar(time === 'dusk' ? 0.6 : 0.96), ov);
        sc.fog.near = f.near + (near - f.near) * ov; sc.fog.far = f.far + (far - f.far) * ov * (isNight ? 0.75 : 1);
        if (env._probe) env._probe.renderer.setClearColor(sc.fog.color, 1);
      }
      // reflections follow the sky: a second environment map of the cloud deck, made the first time it is needed
      if (pmrem && env._probe && sc) {
        const want = ov > (env._wetEnv ? 0.4 : 0.55);
        if (want && !envWetRT) {
          const { es, d2, renderer } = env._probe, u = d2.material.uniforms, tm = renderer.toneMapping;
          u.uOver.value = 1; renderer.toneMapping = THREE.NoToneMapping;
          envWetRT = pmrem.fromScene(es, 0.02, 0.1, 100);
          renderer.toneMapping = tm; u.uOver.value = 0;
        }
        if (want !== !!env._wetEnv) { env._wetEnv = want; sc.environment = want ? envWetRT.texture : envRT.texture; }
      }
    },
    // keep the sun direction fixed while its target follows the action
    update(camera) {
      if (camera) dome.position.copy(camera.position);
      const sun = env.sun; if (!sun) return;
      if (camera && !sun.userData.manualTarget) {
        camera.getWorldDirection(_v); sun.target.position.copy(camera.position).addScaledVector(_v, 35); sun.target.position.y = camera.position.y - 2;
      }
      sun.position.copy(sun.target.position).addScaledVector(sunDir, 220);
      sun.target.updateMatrixWorld();
    },
    dispose() {
      if (env.scene) { env.scene.remove(dome); if (env.sun) { env.scene.remove(env.sun); env.scene.remove(env.sun.target); env.sun.shadow?.map?.dispose(); } if (env.hemi) env.scene.remove(env.hemi); if (env.fill) env.scene.remove(env.fill); if (env.scene.environment === envRT?.texture) env.scene.environment = null; env.scene.fog = null; }
      if (env.scene && envWetRT && env.scene.environment === envWetRT.texture) env.scene.environment = null;
      if (env._probe) { const { d2, gnd } = env._probe; d2.geometry.dispose(); d2.material.dispose(); gnd.geometry.dispose(); gnd.material.dispose(); env._probe = null; }
      dome.geometry.dispose(); dome.material.dispose(); envRT?.dispose(); envWetRT?.dispose(); pmrem?.dispose(); skyRT?.dispose();
    },
  };
  return env;
}
const _v = new THREE.Vector3(), _c = new THREE.Color();
