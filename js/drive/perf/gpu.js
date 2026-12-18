// Drive mode: GPU detection, WebGL2 capability probing, offscreen micro-benchmark, tier settings and persistence.
//
// Exports:
//   TIER_ORDER, TIERS, getTierSettings(tier, caps?)
//   probeCapabilities(rendererOrGl)
//   runGpuBenchmark(rendererOrGl, opts?)
//   detectGpuTier(rendererOrGl, opts?) -> Promise<GpuProfile>
//   loadSavedPerf(), saveQualityOverride(tier), clearSavedPerf()
//
// Every tier preset specifies the full feature budget so modules degrade gracefully instead of collapsing.
import { rendererName, classifyGpuName } from '../../scenery/quality.js';

export const TIER_ORDER = ['phone', 'low', 'med', 'high', 'ultra'];
const STORAGE_KEY = 'f1drive.perf.v1';
const CACHE_VERSION = 3;
const CACHE_TTL_MS = 14 * 24 * 3600 * 1000;

export const TIERS = {
  phone: {
    tier: 'phone',
    legacyQuality: 'low',
    label: 'Phone',
    maxPixelRatio: 1.0,
    renderScale: { min: 0.55, default: 0.72, max: 0.85 },
    msaa: 0,
    canvasAA: false,
    postQuality: 'low',
    shadows: { enabled: false, mapSize: 512, type: 'basic', casters: 'none', distance: 0, updateInterval: 1 },
    roadMirror: { enabled: false, scale: 0, frameSkip: 1 },
    cockpitMirror: { enabled: false, size: 0, frameSkip: 1 },
    probe: { enabled: false, size: 0, frameSkip: 1, facesPerFrame: 0 },
    ao: { enabled: false, halfRes: true, samples: 0 },
    bloom: { enabled: false, scale: 0, levels: 0 },
    speedBlur: { enabled: false, samples: 0 },
    carLod: { lod0: 0, lod1: 0, lod2: 1800, far: 650, maxVisible: 24, maxShadowCars: 0, shadowMaxLod: 0 },
    vegetation: { density: 0.15, grassDensity: 0.0, drawDist: 160 },
    drawDistance: 650,
    maxTextureSize: 512,
    anisotropy: 1,
    rain: { drops: 450, spray: 120 },
    targetFps: 60,
    minFps: 30,
  },
  low: {
    tier: 'low',
    legacyQuality: 'low',
    label: 'Low',
    maxPixelRatio: 1.0,
    renderScale: { min: 0.60, default: 0.85, max: 1.0 },
    msaa: 0,
    canvasAA: false,
    postQuality: 'low',
    shadows: { enabled: false, mapSize: 1024, type: 'basic', casters: 'none', distance: 45, updateInterval: 1 },
    roadMirror: { enabled: true, scale: 0.20, frameSkip: 1 },
    cockpitMirror: { enabled: true, size: 320, frameSkip: 1 },
    probe: { enabled: false, size: 0, frameSkip: 1, facesPerFrame: 0 },
    ao: { enabled: false, halfRes: true, samples: 0 },
    bloom: { enabled: false, scale: 0, levels: 0 },
    speedBlur: { enabled: false, samples: 0 },
    carLod: { lod0: 0, lod1: 0, lod2: 1800, far: 900, maxVisible: 24, maxShadowCars: 0, shadowMaxLod: 0 },
    vegetation: { density: 0.35, grassDensity: 0.0, drawDist: 260 },
    drawDistance: 900,
    maxTextureSize: 1024,
    anisotropy: 2,
    rain: { drops: 1100, spray: 260 },
    targetFps: 60,
    minFps: 30,
  },
  med: {
    tier: 'med',
    legacyQuality: 'med',
    label: 'Medium',
    maxPixelRatio: 1.25,
    renderScale: { min: 0.70, default: 1.0, max: 1.0 },
    msaa: 2,
    canvasAA: false,
    postQuality: 'med',
    shadows: { enabled: true, mapSize: 1024, type: 'pcf', casters: 'cars', distance: 65, updateInterval: 1 },
    roadMirror: { enabled: true, scale: 0.28, frameSkip: 1 }, // every frame or off; never stepped
    cockpitMirror: { enabled: true, size: 512, frameSkip: 1 },
    probe: { enabled: true, size: 96, frameSkip: 1, facesPerFrame: 0 },
    ao: { enabled: false, halfRes: true, samples: 4 },
    bloom: { enabled: true, scale: 0.5, levels: 4 },
    speedBlur: { enabled: true, samples: 4 },
    carLod: { lod0: 28, lod1: 380, lod2: 1800, far: 1500, maxVisible: 24, maxShadowCars: 2, shadowMaxLod: 1 },
    vegetation: { density: 0.65, grassDensity: 0.4, drawDist: 480 },
    drawDistance: 1500,
    maxTextureSize: 2048,
    anisotropy: 4,
    rain: { drops: 3200, spray: 800 },
    targetFps: 60,
    minFps: 45,
  },
  high: {
    tier: 'high',
    legacyQuality: 'high',
    label: 'High',
    maxPixelRatio: 1.5,
    renderScale: { min: 0.75, default: 1.0, max: 1.0 },
    msaa: 4,
    canvasAA: false,
    postQuality: 'high',
    shadows: { enabled: true, mapSize: 2048, type: 'soft', casters: 'all', distance: 90, updateInterval: 1 },
    roadMirror: { enabled: true, scale: 0.35, frameSkip: 1 },
    cockpitMirror: { enabled: true, size: 768, frameSkip: 1 },
    probe: { enabled: true, size: 128, frameSkip: 1, facesPerFrame: 0 },
    ao: { enabled: true, halfRes: true, samples: 8 },
    bloom: { enabled: true, scale: 0.5, levels: 5 },
    speedBlur: { enabled: true, samples: 8 },
    carLod: { lod0: 40, lod1: 540, lod2: 2400, far: 2200, maxVisible: 24, maxShadowCars: 4, shadowMaxLod: 1 },
    vegetation: { density: 1.0, grassDensity: 0.85, drawDist: 750 },
    drawDistance: 2200,
    maxTextureSize: 2048,
    anisotropy: 8,
    rain: { drops: 6500, spray: 1400 },
    targetFps: 60,
    minFps: 55,
  },
  ultra: {
    tier: 'ultra',
    legacyQuality: 'high',
    label: 'Ultra',
    maxPixelRatio: 2.0,
    renderScale: { min: 0.82, default: 1.0, max: 1.0 },
    msaa: 4,
    canvasAA: false,
    postQuality: 'high',
    shadows: { enabled: true, mapSize: 4096, type: 'soft', casters: 'all', distance: 120, updateInterval: 1 },
    roadMirror: { enabled: true, scale: 0.50, frameSkip: 1 },
    cockpitMirror: { enabled: true, size: 1024, frameSkip: 1 },
    probe: { enabled: true, size: 128, frameSkip: 1, facesPerFrame: 0 },
    ao: { enabled: true, halfRes: false, samples: 12 },
    bloom: { enabled: true, scale: 0.5, levels: 6 },
    speedBlur: { enabled: true, samples: 12 },
    carLod: { lod0: 60, lod1: 680, lod2: 3000, far: 3000, maxVisible: 24, maxShadowCars: 6, shadowMaxLod: 1 },
    vegetation: { density: 1.0, grassDensity: 1.0, drawDist: 1000 },
    drawDistance: 3000,
    maxTextureSize: 4096,
    anisotropy: 16,
    rain: { drops: 9000, spray: 2000 },
    targetFps: 60,
    minFps: 58,
  },
};

function unwrapGl(rendererOrGl) {
  if (!rendererOrGl) return null;
  if (typeof rendererOrGl.getContext === 'function') return rendererOrGl.getContext();
  return rendererOrGl;
}

function isWebGL2(gl) {
  if (!gl) return false;
  return (typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext) || typeof gl.drawArraysInstanced === 'function';
}

export function getTierSettings(tier, caps = null, profile = null) {
  const key = TIERS[tier] ? tier : 'med';
  const base = TIERS[key];
  const s = {
    ...base,
    renderScale: { ...base.renderScale },
    shadows: { ...base.shadows },
    roadMirror: { ...base.roadMirror },
    cockpitMirror: { ...base.cockpitMirror },
    probe: { ...base.probe },
    ao: { ...base.ao },
    bloom: { ...base.bloom },
    speedBlur: { ...base.speedBlur },
    carLod: { ...base.carLod },
    vegetation: { ...base.vegetation },
    rain: { ...base.rain },
  };
  if (caps) {
    s.msaa = Math.min(s.msaa, caps.maxSamples || 0);
    s.maxTextureSize = Math.min(s.maxTextureSize, caps.maxTextureSize || 2048);
    s.anisotropy = Math.min(s.anisotropy, caps.maxAnisotropy || 1);
    if (s.shadows.mapSize > s.maxTextureSize) s.shadows.mapSize = s.maxTextureSize;
    if (!caps.webgl2 || (!caps.floatRT && !caps.halfFloatRT)) {
      s.postQuality = 'low';
      s.msaa = 0;
      s.canvasAA = true;
      s.bloom.enabled = false;
      s.ao.enabled = false;
    }
  }
  // Guard med MSAA 2: fall back to 0 when the benchmark or VRAM/capability heuristic says the GPU is weak
  if (key === 'med' && s.msaa > 0) {
    const lowVramOrCap = caps && (
      (caps.deviceMemory != null && caps.deviceMemory <= 4)
      || (caps.maxTextureSize != null && caps.maxTextureSize < 8192)
      || (caps.maxRenderbufferSize != null && caps.maxRenderbufferSize < 8192)
      || !!caps.coarse
    );
    const weakGpu = profile && (
      profile.detectedTier === 'low'
      || (profile.heuristic && (profile.heuristic.tier === 'low' || profile.heuristic.family === 'software'))
      || (profile.bench && profile.bench.supported && profile.bench.ms != null && profile.bench.ms >= 15.0)
    );
    if (lowVramOrCap || weakGpu) s.msaa = 0;
  }
  return s;
}

export function probeCapabilities(rendererOrGl) {
  const gl = unwrapGl(rendererOrGl);
  const nav = typeof navigator !== 'undefined' ? navigator : {};
  const dpr = typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1;
  const vw = typeof innerWidth === 'number' ? innerWidth : 1920;
  const vh = typeof innerHeight === 'number' ? innerHeight : 1080;
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

  if (!gl) {
    return {
      webgl2: false, renderer: '', vendor: '',
      maxTextureSize: 2048, maxCubeMapSize: 2048, maxRenderbufferSize: 2048, maxSamples: 0, maxAnisotropy: 1,
      floatRT: false, halfFloatRT: false, floatLinear: false,
      timerQuery: false, parallelCompile: false,
      compressed: { astc: false, etc2: false, s3tc: false, bptc: false },
      deviceMemory: nav.deviceMemory || null, cores: nav.hardwareConcurrency || null,
      dpr, viewport: [vw, vh], coarse,
    };
  }

  const gl2 = isWebGL2(gl);
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  const renderer = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '') : String(gl.getParameter(gl.RENDERER) || '');
  const vendor = dbg ? String(gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) || '') : String(gl.getParameter(gl.VENDOR) || '');
  const anisoExt = gl.getExtension('EXT_texture_filter_anisotropic') || gl.getExtension('WEBKIT_EXT_texture_filter_anisotropic');
  const maxAnisotropy = anisoExt ? (gl.getParameter(anisoExt.MAX_TEXTURE_MAX_ANISOTROPY_EXT) || 1) : 1;

  return {
    webgl2: gl2,
    renderer,
    vendor,
    maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE) || 2048,
    maxCubeMapSize: gl.getParameter(gl.MAX_CUBE_MAP_TEXTURE_SIZE) || 2048,
    maxRenderbufferSize: gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) || 2048,
    maxSamples: gl2 ? (gl.getParameter(gl.MAX_SAMPLES) || 0) : 0,
    maxAnisotropy,
    floatRT: !!gl.getExtension('EXT_color_buffer_float'),
    halfFloatRT: !!gl.getExtension('EXT_color_buffer_half_float') || !!gl.getExtension('EXT_color_buffer_float'),
    floatLinear: !!gl.getExtension('OES_texture_float_linear'),
    timerQuery: gl2 && !!gl.getExtension('EXT_disjoint_timer_query_webgl2'),
    parallelCompile: !!gl.getExtension('KHR_parallel_shader_compile'),
    compressed: {
      astc: !!gl.getExtension('WEBGL_compressed_texture_astc'),
      etc2: !!gl.getExtension('WEBGL_compressed_texture_etc'),
      s3tc: !!gl.getExtension('WEBGL_compressed_texture_s3tc'),
      bptc: !!gl.getExtension('EXT_texture_compression_bptc'),
    },
    deviceMemory: nav.deviceMemory || null,
    cores: nav.hardwareConcurrency || null,
    dpr,
    viewport: [vw, vh],
    coarse,
  };
}

// ------------------------------------------------------------------ micro-benchmark
// Runs a short, self-contained offscreen WebGL2 workload (clearcoat-like PBR fill + instanced vertex throughput)
// to verify real client GPU speed independently of masked renderer strings, thermal throttling or power-saving GPUs.
const BENCH_FRAG_VS = `#version 300 es
precision highp float;
const vec2 POS[3] = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
out vec2 vUv;
void main() {
  vec2 p = POS[gl_VertexID];
  vUv = p * 0.5 + 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}`;

const BENCH_FRAG_FS = `#version 300 es
precision highp float;
uniform sampler2D uNoise;
uniform float uLayer;
in vec2 vUv;
out vec4 oCol;
float ggx(float nh, float a) {
  float a2 = a * a;
  float d = nh * nh * (a2 - 1.0) + 1.0;
  return a2 / (3.14159265 * d * d + 1e-5);
}
void main() {
  vec3 acc = vec3(0.0);
  vec3 V = normalize(vec3(vUv * 2.0 - 1.0, 1.6));
  vec3 L = normalize(vec3(0.45, 0.72, 0.52));
  vec3 H = normalize(V + L);
  for (int k = 0; k < 4; k++) {
    float fk = float(k);
    vec2 uv = vUv * (2.0 + uLayer * 0.35 + fk * 0.73);
    vec4 n0 = texture(uNoise, uv);
    vec4 n1 = texture(uNoise, uv * 2.13 + vec2(0.17, 0.41));
    vec4 n2 = texture(uNoise, uv * 4.37 - vec2(0.31, 0.19));
    vec4 n3 = texture(uNoise, uv * 0.53 + n0.xy * 0.08);
    vec3 N = normalize(vec3((n0.xy + n1.xy * 0.5 + n2.xy * 0.25 - 0.875) * 1.4, 1.0));
    float nv = max(dot(N, V), 0.001);
    float nl = max(dot(N, L), 0.0);
    float nh = max(dot(N, H), 0.0);
    float f = pow(1.0 - nv, 5.0);
    float baseSpec = ggx(nh, 0.18 + n3.z * 0.25) * (0.04 + 0.96 * f);
    float coatSpec = ggx(nh, 0.035) * (0.04 + 0.96 * f);
    vec3 base = mix(vec3(0.72, 0.04, 0.06), vec3(0.08, 0.08, 0.10), n3.w);
    acc += base * (0.25 + 0.75 * nl) + vec3(baseSpec * 0.55 + coatSpec * 0.85);
    vec2 off = vec2(0.002 + fk * 0.001, 0.003 + fk * 0.001);
    acc += (texture(uNoise, vUv + vec2(off.x, 0.0)).rgb + texture(uNoise, vUv - vec2(off.x, 0.0)).rgb
         + texture(uNoise, vUv + vec2(0.0, off.y)).rgb + texture(uNoise, vUv - vec2(0.0, off.y)).rgb) * 0.04;
  }
  oCol = vec4(acc * 0.25, 0.28);
}`;

const BENCH_GEO_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
uniform float uPhase;
out vec3 vN;
void main() {
  float id = float(gl_InstanceID);
  float ang = id * 0.19 + uPhase;
  float cs = cos(ang), sn = sin(ang);
  vec3 p = aPos * 0.14;
  vec3 r = vec3(p.x * cs - p.z * sn, p.y, p.x * sn + p.z * cs);
  float gx = mod(id, 12.0) / 6.0 - 0.92;
  float gy = floor(id / 12.0) / 7.0 - 0.85;
  vN = normalize(r + vec3(0.0, 0.2, 0.8));
  gl_Position = vec4(r.x + gx, r.y + gy, r.z * 0.2 + 0.5, 1.0);
}`;

const BENCH_GEO_FS = `#version 300 es
precision highp float;
in vec3 vN;
out vec4 oCol;
void main() {
  float ndl = max(dot(normalize(vN), normalize(vec3(0.4, 0.7, 0.6))), 0.1);
  oCol = vec4(vec3(0.2, 0.4, 0.7) * ndl, 1.0);
}`;

function compileProgram(gl, vsSrc, fsSrc) {
  const mk = (type, src) => {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(sh);
      gl.deleteShader(sh);
      throw new Error('bench shader: ' + log);
    }
    return sh;
  };
  const vs = mk(gl.VERTEX_SHADER, vsSrc);
  const fs = mk(gl.FRAGMENT_SHADER, fsSrc);
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog);
    gl.deleteProgram(prog);
    throw new Error('bench link: ' + log);
  }
  return prog;
}

export function runGpuBenchmark(rendererOrGl, opts = {}) {
  const renderer = rendererOrGl && typeof rendererOrGl.getContext === 'function' ? rendererOrGl : null;
  const gl = unwrapGl(rendererOrGl);
  if (!gl || !isWebGL2(gl)) {
    return { supported: false, ms: null, score: 0, reason: 'no-webgl2' };
  }

  const W = opts.width || 1280;
  const H = opts.height || 720;
  const fragLayers = opts.fragLayers || 16;
  const instances = opts.instances || 200;
  const maxIterations = opts.iterations || 4;
  const maxWallMs = opts.maxWallMs || 140;
  const floatRT = !!gl.getExtension('EXT_color_buffer_float');

  // Save minimal GL state we mutate (renderer.resetState() restores Three.js cache afterwards)
  const prevFbo = gl.getParameter(gl.FRAMEBUFFER_BINDING);
  const prevVp = gl.getParameter(gl.VIEWPORT);
  const prevProg = gl.getParameter(gl.CURRENT_PROGRAM);
  const prevVao = gl.getParameter(gl.VERTEX_ARRAY_BINDING);
  const prevDepth = gl.isEnabled(gl.DEPTH_TEST);
  const prevBlend = gl.isEnabled(gl.BLEND);
  const prevCull = gl.isEnabled(gl.CULL_FACE);
  const prevScissor = gl.isEnabled(gl.SCISSOR_TEST);

  const created = { progs: [], texs: [], rbs: [], fbos: [], vaos: [], bufs: [] };
  try {
    const progFrag = compileProgram(gl, BENCH_FRAG_VS, BENCH_FRAG_FS);
    const progGeo = compileProgram(gl, BENCH_GEO_VS, BENCH_GEO_FS);
    created.progs.push(progFrag, progGeo);

    // Procedural 256x256 RGBA noise texture
    const N = 256, bytes = new Uint8Array(N * N * 4);
    let seed = 1337;
    for (let i = 0; i < bytes.length; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      bytes[i] = (seed >>> 24) & 255;
    }
    const noiseTex = gl.createTexture();
    created.texs.push(noiseTex);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, noiseTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, N, N, 0, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    gl.generateMipmap(gl.TEXTURE_2D);

    // Offscreen render target (RGBA16F when supported, matching our HDR scene target)
    const colorTex = gl.createTexture();
    created.texs.push(colorTex);
    gl.bindTexture(gl.TEXTURE_2D, colorTex);
    gl.texImage2D(
      gl.TEXTURE_2D, 0,
      floatRT ? gl.RGBA16F : gl.RGBA8,
      W, H, 0,
      gl.RGBA,
      floatRT ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE,
      null
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    const depthRb = gl.createRenderbuffer();
    created.rbs.push(depthRb);
    gl.bindRenderbuffer(gl.RENDERBUFFER, depthRb);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, W, H);

    const fbo = gl.createFramebuffer();
    created.fbos.push(fbo);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, colorTex, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depthRb);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      return { supported: false, ms: null, score: 0, reason: 'fbo-incomplete' };
    }

    // Build an icosphere-like grid of 512 triangles for instanced geometry throughput (144 * 512 = ~74k tris)
    const segU = 16, segV = 16;
    const verts = new Float32Array(segU * segV * 6 * 3);
    let ptr = 0;
    const pt = (u, v) => {
      const a = (u / segU) * Math.PI * 2, b = (v / segV) * Math.PI;
      return [Math.sin(b) * Math.cos(a), Math.cos(b), Math.sin(b) * Math.sin(a)];
    };
    for (let u = 0; u < segU; u++) {
      for (let v = 0; v < segV; v++) {
        const p00 = pt(u, v), p10 = pt(u + 1, v), p01 = pt(u, v + 1), p11 = pt(u + 1, v + 1);
        for (const p of [p00, p10, p11, p00, p11, p01]) {
          verts[ptr++] = p[0]; verts[ptr++] = p[1]; verts[ptr++] = p[2];
        }
      }
    }
    const vertCount = segU * segV * 6;

    const vaoEmpty = gl.createVertexArray();
    const vaoGeo = gl.createVertexArray();
    const vbo = gl.createBuffer();
    created.vaos.push(vaoEmpty, vaoGeo);
    created.bufs.push(vbo);
    gl.bindVertexArray(vaoGeo);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    const uNoise = gl.getUniformLocation(progFrag, 'uNoise');
    const uLayer = gl.getUniformLocation(progFrag, 'uLayer');
    const uPhase = gl.getUniformLocation(progGeo, 'uPhase');

    const drawPass = (iter) => {
      gl.viewport(0, 0, W, H);
      gl.disable(gl.SCISSOR_TEST);
      gl.disable(gl.CULL_FACE);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

      // Fragment / shader / bandwidth workload
      gl.disable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(progFrag);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, noiseTex);
      gl.uniform1i(uNoise, 0);
      gl.bindVertexArray(vaoEmpty);
      for (let l = 0; l < fragLayers; l++) {
        gl.uniform1f(uLayer, l + iter * 0.1);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }

      // Instanced geometry / rasterizer workload
      gl.disable(gl.BLEND);
      gl.enable(gl.DEPTH_TEST);
      gl.useProgram(progGeo);
      gl.uniform1f(uPhase, iter * 0.3);
      gl.bindVertexArray(vaoGeo);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, vertCount, instances);
    };

    // 1x1 readback forces Chromium's multiprocess GPU command buffer to actually finish
    // rendering before we sample performance.now() (gl.finish alone does not block in Chrome).
    const syncBuf = floatRT ? new Float32Array(4) : new Uint8Array(4);
    const syncType = floatRT ? gl.FLOAT : gl.UNSIGNED_BYTE;
    const drainGpu = () => {
      gl.finish();
      gl.readPixels(W >> 1, H >> 1, 1, 1, gl.RGBA, syncType, syncBuf);
    };

    // Warmup + wake GPU out of idle low-power clock (e.g. NVIDIA P8 @ ~210 MHz is ~8x slower
    // than P0 boost @ ~1700 MHz). Skip spin immediately if the first pass is already fast.
    const tWake0 = performance.now();
    drawPass(0);
    drainGpu();
    let probeMs = Math.max(0.05, performance.now() - tWake0);
    let wakePasses = 1;
    if (probeMs > 6.0) {
      let stableBatches = 0;
      while (performance.now() - tWake0 < 340) {
        const tw = performance.now();
        for (let k = 0; k < 4; k++) drawPass(wakePasses++);
        drainGpu();
        const per = (performance.now() - tw) / 4;
        if (per <= 4.0) break;
        if (per < probeMs * 0.90) {
          probeMs = per;
          stableBatches = 0;
        } else {
          stableBatches++;
          probeMs = Math.min(probeMs, per);
          if (performance.now() - tWake0 > 140 && stableBatches >= 2 && per > 20) break;
        }
      }
    }

    // Measure 1 pass vs N passes with a single trailing readback each so Chromium's
    // fixed multiprocess Mojo/ANGLE gl.readPixels IPC round-trip cancels out.
    const measureOnce = (seedOffset) => {
      const t1 = performance.now();
      drawPass(seedOffset);
      drainGpu();
      const dt1 = Math.max(0.05, performance.now() - t1);

      const tN = performance.now();
      const batchN = dt1 >= 45 ? 3 : dt1 >= 18 ? 6 : Math.max(8, maxIterations);
      for (let i = 0; i < batchN; i++) {
        drawPass(seedOffset + 1 + i);
      }
      drainGpu();
      const dtN = Math.max(0.05, performance.now() - tN);
      const msPerPass = dtN > dt1 * 1.05
        ? Math.max(0.05, (dtN - dt1) / (batchN - 1))
        : Math.max(0.05, dtN / batchN);
      return { dt1, dtN, batchN, msPerPass };
    };

    let passSeed = wakePasses;
    let m = measureOnce(passSeed);
    passSeed += m.batchN + 2;
    // If GPU clocks are still ramping out of idle (> 4.5 ms and within time budget), take settled samples
    for (let retry = 0; retry < 2 && m.msPerPass > 4.5 && (performance.now() - tWake0) < 580; retry++) {
      const mNext = measureOnce(passSeed);
      passSeed += mNext.batchN + 2;
      const improved = mNext.msPerPass < m.msPerPass * 0.90;
      if (mNext.msPerPass < m.msPerPass) m = mNext;
      if (!improved) break;
    }

    const totalMs = performance.now() - tWake0;
    const ran = m.batchN + 1;
    const msPerPass = m.msPerPass;
    const score = Math.round((1000 / msPerPass) * 10) / 10;

    return {
      supported: true,
      ms: Math.round(msPerPass * 100) / 100,
      totalMs: Math.round(totalMs * 10) / 10,
      dt1Ms: Math.round(m.dt1 * 100) / 100,
      dtNMs: Math.round(m.dtN * 100) / 100,
      wakePasses,
      iterations: ran,
      score,
      halfFloat: floatRT,
      resolution: [W, H],
      fragLayers,
      triangles: (vertCount / 3) * instances,
      pixelCheck: Number(syncBuf[0] + syncBuf[1] + syncBuf[2]) > 0,
    };
  } catch (e) {
    return { supported: false, ms: null, score: 0, reason: String(e && e.message || e) };
  } finally {
    gl.bindFramebuffer(gl.FRAMEBUFFER, prevFbo);
    if (prevVp) gl.viewport(prevVp[0], prevVp[1], prevVp[2], prevVp[3]);
    gl.useProgram(prevProg);
    gl.bindVertexArray(prevVao);
    if (prevDepth) gl.enable(gl.DEPTH_TEST); else gl.disable(gl.DEPTH_TEST);
    if (prevBlend) gl.enable(gl.BLEND); else gl.disable(gl.BLEND);
    if (prevCull) gl.enable(gl.CULL_FACE); else gl.disable(gl.CULL_FACE);
    if (prevScissor) gl.enable(gl.SCISSOR_TEST); else gl.disable(gl.SCISSOR_TEST);
    for (const p of created.progs) gl.deleteProgram(p);
    for (const t of created.texs) gl.deleteTexture(t);
    for (const r of created.rbs) gl.deleteRenderbuffer(r);
    for (const f of created.fbos) gl.deleteFramebuffer(f);
    for (const v of created.vaos) gl.deleteVertexArray(v);
    for (const b of created.bufs) gl.deleteBuffer(b);
    if (renderer && typeof renderer.resetState === 'function') renderer.resetState();
  }
}

// ------------------------------------------------------------------ persistence
// [lead] kept in memory for the life of the page: the hosting frame does not allow browser storage, so the device is
// measured once per page load and a manual choice lasts until the page is closed.
let savedPerf = null;
export function loadSavedPerf() {
  return savedPerf && savedPerf.version === CACHE_VERSION ? savedPerf : null;
}

function writeSavedPerf(patch) {
  const prev = loadSavedPerf() || { version: CACHE_VERSION };
  savedPerf = { ...prev, ...patch, version: CACHE_VERSION, savedAt: Date.now() };
}

export function saveQualityOverride(tier) {
  const v = tier === 'auto' || TIERS[tier] ? tier : 'auto';
  writeSavedPerf({ overrideTier: v });
  return v;
}

export function clearSavedPerf() {
  savedPerf = null;
}

// ------------------------------------------------------------------ tier selection
export function legacyQualityOf(tier) {
  return (TIERS[tier] && TIERS[tier].legacyQuality) || (tier === 'ultra' ? 'high' : tier === 'phone' ? 'low' : (tier === 'low' || tier === 'med' || tier === 'high' ? tier : 'med'));
}

function benchToTier(benchMs, pixelScale) {
  // Effective workload time scaled gently by viewport pixel load relative to 1080p.
  // Calibrated from real measured shader+geometry throughput:
  //   RTX A5000 (~1.5-2.5 ms/pass) -> ultra
  //   RTX 3060 / 4060 class (~5-9 ms/pass) -> high
  //   GTX 1650 class (~6-8x slower than A5000, ~12-20 ms/pass @ 1080p) -> med (low at >1080p)
  //   Integrated / low-end GPUs (22-38 ms/pass) -> low
  //   Mobile / severely constrained GPUs (>38 ms/pass) -> phone
  const eff = benchMs * Math.sqrt(Math.max(0.5, pixelScale));
  if (eff <= 4.5) return 'ultra';
  if (eff <= 10.5) return 'high';
  if (eff <= 22.0) return 'med';
  if (eff <= 38.0) return 'low';
  return 'phone';
}

function tierIdx(t) {
  const i = TIER_ORDER.indexOf(t);
  return i >= 0 ? i : TIER_ORDER.indexOf('med');
}

function minTier(a, b) { return TIER_ORDER[Math.min(tierIdx(a), tierIdx(b))]; }
function maxTier(a, b) { return TIER_ORDER[Math.max(tierIdx(a), tierIdx(b))]; }

/**
 * Full GPU detection + capability probe + short real micro-benchmark + in-page caching.
 * opts: { requested?: 'auto'|'phone'|'low'|'med'|'high'|'ultra', forceBench?: boolean, skipBench?: boolean }
 */
export async function detectGpuTier(rendererOrGl, opts = {}) {
  const caps = probeCapabilities(rendererOrGl);
  const name = caps.renderer || rendererName(unwrapGl(rendererOrGl));
  const minDim = Math.min(caps.viewport[0], caps.viewport[1]);
  const heuristic = classifyGpuName(name, {
    coarse: caps.coarse,
    minDim,
  });
  const isPhoneDevice = (caps.coarse && minDim <= 540) || (heuristic.family === 'mobile' && minDim <= 540);

  const saved = loadSavedPerf();
  const key = `${name}|${caps.maxTextureSize}|${caps.maxSamples}|${caps.halfFloatRT ? 1 : 0}|${isPhoneDevice ? 'ph' : 'dt'}`;
  const cacheFresh = saved && saved.key === key && saved.detectedTier && (Date.now() - (saved.savedAt || 0) < CACHE_TTL_MS);

  // Explicit request from URL / caller overrides auto; otherwise check saved manual override
  const req = opts.requested;
  const explicit = req && TIERS[req] ? req : null;
  const savedOverride = (!req || req === 'auto') && saved && saved.overrideTier && TIERS[saved.overrideTier]
    ? (opts.ignoreSavedOverride ? null : saved.overrideTier)
    : null;

  let bench = null;
  let benchTier = null;
  const pixelScale = (caps.viewport[0] * caps.viewport[1] * Math.min(caps.dpr, 1.5) ** 2) / (1920 * 1080);

  const needBench = !opts.skipBench && (
    opts.forceBench
    || (!explicit && !savedOverride && !cacheFresh && !isPhoneDevice && caps.webgl2 && heuristic.family !== 'software')
  );
  if (needBench) {
    bench = runGpuBenchmark(rendererOrGl);
    if (bench && bench.supported && bench.ms != null) {
      benchTier = benchToTier(bench.ms, pixelScale);
    }
  } else if (cacheFresh && saved.bench) {
    bench = saved.bench;
    if (bench && bench.supported && bench.ms != null) benchTier = benchToTier(bench.ms, pixelScale);
  }

  let detectedTier = heuristic.tier;
  let source = 'heuristic';

  if (isPhoneDevice) {
    detectedTier = 'phone';
    source = 'phone-viewport';
  } else if (heuristic.family === 'software' || !caps.webgl2) {
    detectedTier = 'low';
    source = 'capability-cap';
  } else if (benchTier) {
    // Decide strictly by real measured GPU throughput, not by GPU name string.
    detectedTier = benchTier;
    source = 'benchmark';
  }

  // Device memory / capability safety caps
  if (caps.deviceMemory != null && caps.deviceMemory <= 2) {
    detectedTier = caps.coarse ? 'phone' : minTier(detectedTier, 'low');
  } else if (caps.deviceMemory != null && caps.deviceMemory <= 4 && tierIdx(detectedTier) > tierIdx('med')) {
    detectedTier = 'med';
  }
  if (caps.maxTextureSize < 4096) detectedTier = minTier(detectedTier, 'low');
  if (!caps.floatRT && !caps.halfFloatRT) detectedTier = minTier(detectedTier, 'low');

  if (!cacheFresh || opts.forceBench) {
    writeSavedPerf({ key, detectedTier, bench, heuristic });
  }

  const tier = explicit || savedOverride || detectedTier;
  const auto = !explicit && !savedOverride;
  const settings = getTierSettings(tier, caps, { detectedTier, heuristic, bench });

  return {
    tier,
    detectedTier,
    auto,
    source: explicit ? 'manual' : savedOverride ? 'saved-override' : source,
    renderer: name,
    vendor: caps.vendor,
    heuristic,
    caps,
    capabilities: caps,
    bench,
    benchTier,
    settings,
  };
}

export { rendererName, classifyGpuName };
export default { TIER_ORDER, TIERS, legacyQualityOf, getTierSettings, probeCapabilities, runGpuBenchmark, detectGpuTier, loadSavedPerf, saveQualityOverride, clearSavedPerf };
