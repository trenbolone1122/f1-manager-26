// Sim-time-keyed watch effects: staged retirement/crash smoke plumes, rubber tyre skid marks,
// and trackside FIA LED marshal flag/SC/VSC/blue/chequered light panels.
//
// Everything is instanced (zero per-frame allocations), keyed strictly to simulation time
// (stable up to 16x speed and completely frozen on pause), and tagged skipMirror so reflection passes ignore it.
import * as THREE from 'three';

const clamp = (v, a, b) => v < a ? a : v > b ? b : v;

export function resolveFlagPanelMode({ flag = 'green', phase = 'racing', sc = null, blue = false, localYellow = false } = {}) {
  if (phase === 'finished' || flag === 'chequered') return 'chequered';
  if (flag === 'red') return 'red';
  if (flag === 'sc' || (sc && sc.type === 'sc' && sc.out)) return 'sc';
  if (flag === 'vsc' || (sc && sc.type === 'vsc' && sc.out)) return 'vsc';
  if (flag === 'yellow' || localYellow) return 'yellow';
  if (blue) return 'blue';
  if (phase === 'grid' || phase === 'formation') return 'off';
  return 'green';
}

function makeFlagTexture(kind) {
  if (typeof document === 'undefined') {
    const dt = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    dt.needsUpdate = true;
    return dt;
  }
  const W = 256, H = 192;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  // Deep anti-glare matte-black LED louver bed & perimeter bezel margin
  g.fillStyle = '#06080b';
  g.fillRect(0, 0, W, H);
  const padX = 12, padY = 12, iw = W - padX * 2, ih = H - padY * 2;
  if (kind === 'chequered') {
    const cols = 6, rows = 4;
    const cw = iw / cols, ch = ih / rows;
    for (let r = 0; r < rows; r++) {
      for (let col = 0; col < cols; col++) {
        g.fillStyle = ((col + r) & 1) === 0 ? '#eef2f8' : '#080a0e';
        g.fillRect(padX + col * cw, padY + r * ch, Math.ceil(cw), Math.ceil(ch));
      }
    }
  } else if (kind === 'sc' || kind === 'vsc') {
    g.fillStyle = '#080a0d';
    g.fillRect(padX, padY, iw, ih);
    g.strokeStyle = '#ffbe0a';
    g.lineWidth = 14;
    g.strokeRect(padX + 7, padY + 7, iw - 14, ih - 14);
    g.fillStyle = '#ffd214';
    g.font = kind === 'sc' ? '900 102px "Helvetica Neue", Arial, sans-serif' : '900 80px "Helvetica Neue", Arial, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(kind === 'sc' ? 'SC' : 'VSC', W * 0.5, H * 0.53);
  } else if (kind === 'yellow') {
    g.fillStyle = '#ffd010';
    g.fillRect(padX, padY, iw, ih);
  } else if (kind === 'red') {
    g.fillStyle = '#f82016';
    g.fillRect(padX, padY, iw, ih);
  } else if (kind === 'blue') {
    g.fillStyle = '#146eff';
    g.fillRect(padX, padY, iw, ih);
  } else if (kind === 'green') {
    g.fillStyle = '#0ec648';
    g.fillRect(padX, padY, iw, ih);
  } else {
    // Unlit powered-off LED panel hardware matrix
    g.fillStyle = '#151920';
    g.fillRect(padX, padY, iw, ih);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

// Trackside LED matrix face material: analytic 28x20 diode pitch with dark anti-glare louver bed,
// matte-black perimeter bezel, ACES tone mapping, and realistic oblique view-angle falloff.
// Compiled during watchFx.setWarmup(true) before lights out (0 shader links after ready).
function makeLedFaceMaterial(mapTex, colorVec) {
  const mat = new THREE.MeshBasicMaterial({
    map: mapTex,
    color: colorVec,
    toneMapped: true,
    fog: true,
  });
  mat.customProgramCacheKey = () => 'watch-led-panel-v1';
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vLedWorldPos;
        varying vec3 vLedWorldNrm;
        varying vec2 vLedUv;`
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vec4 ledWp = vec4( transformed, 1.0 );
        vec3 ledWn = normal;
        #ifdef USE_INSTANCING
          ledWp = instanceMatrix * ledWp;
          ledWn = mat3( instanceMatrix ) * ledWn;
        #endif
        ledWp = modelMatrix * ledWp;
        vLedWorldPos = ledWp.xyz;
        vLedWorldNrm = normalize( mat3( modelMatrix ) * ledWn );
        vLedUv = uv;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vLedWorldPos;
        varying vec3 vLedWorldNrm;
        varying vec2 vLedUv;`
      )
      .replace(
        'vec3 outgoingLight = reflectedLight.indirectDiffuse;',
        `vec3 outgoingLight = reflectedLight.indirectDiffuse;
        vec2 ledGrid = vLedUv * vec2( 28.0, 20.0 );
        vec2 ledFw = max( fwidth( ledGrid ), vec2( 1e-4 ) );
        float ledCellFw = max( ledFw.x, ledFw.y );
        float ledFar = smoothstep( 0.18, 0.78, ledCellFw );
        vec2 ledCell = fract( ledGrid ) - 0.5;
        float ledR = length( ledCell * 2.08 );
        float ledDot = 1.0 - smoothstep( 0.36 - ledCellFw * 0.45, 0.70 + ledCellFw * 0.45, ledR );
        float ledHalo = exp( -ledR * ledR * 2.3 ) * 0.30;
        float ledPx = mix( clamp( ledDot * 0.96 + ledHalo, 0.0, 1.0 ), 0.42, ledFar );
        float bezX = smoothstep( 0.032, 0.052, vLedUv.x ) * smoothstep( 0.032, 0.052, 1.0 - vLedUv.x );
        float bezY = smoothstep( 0.044, 0.068, vLedUv.y ) * smoothstep( 0.044, 0.068, 1.0 - vLedUv.y );
        float bezelMask = bezX * bezY;
        vec3 ledV = normalize( cameraPosition - vLedWorldPos );
        float ledNdv = clamp( dot( normalize( vLedWorldNrm ), ledV ), 0.0, 1.0 );
        float ledAng = mix( 0.28, 1.0, pow( ledNdv, 0.85 ) );
        vec3 ledBed = vec3( 0.008, 0.009, 0.011 );
        outgoingLight = mix( ledBed, outgoingLight * ledPx * ledAng, bezelMask );`
      );
  };
  return mat;
}

function makeSmokeTexture() {
  if (typeof document === 'undefined') {
    const dt = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    dt.needsUpdate = true;
    return dt;
  }
  const c = document.createElement('canvas');
  c.width = 64; c.height = 64;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 2, 32, 32, 31);
  grad.addColorStop(0.0, 'rgba(255,255,255,0.92)');
  grad.addColorStop(0.35, 'rgba(240,242,246,0.58)');
  grad.addColorStop(0.72, 'rgba(215,220,228,0.18)');
  grad.addColorStop(1.0, 'rgba(200,205,212,0.0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createWatchFX({ scene, path = null, quality = 'high', isNight = false } = {}) {
  const group = new THREE.Group();
  group.name = 'watch-fx';
  group.userData.skipMirror = true;
  group.userData.skipProbe = true;
  if (scene) scene.add(group);

  const BUDGET = {
    low:  { smoke: 48, marks: 64, debris: 36 },
    med:  { smoke: 96, marks: 140, debris: 64 },
    high: { smoke: 144, marks: 220, debris: 96 },
  };
  let curQ = BUDGET[quality] ? quality : 'high';
  const MAX_SMOKE = BUDGET.high.smoke;
  const MAX_MARKS = BUDGET.high.marks;
  const MAX_DEBRIS = BUDGET.high.debris;

  // ---------------------------------------------------------------- smoke puffs (instanced camera-facing quads)
  const smokeTex = makeSmokeTexture();
  const smokeGeo = new THREE.PlaneGeometry(1, 1);
  const smokeMat = new THREE.MeshBasicMaterial({
    map: smokeTex,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
    fog: true,
  });
  const smokeMesh = new THREE.InstancedMesh(smokeGeo, smokeMat, MAX_SMOKE);
  smokeMesh.name = 'watch-smoke';
  smokeMesh.frustumCulled = false;
  smokeMesh.renderOrder = 6;
  smokeMesh.count = 0;
  smokeMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_SMOKE * 3), 3);
  group.add(smokeMesh);

  const puffs = [];
  for (let i = 0; i < MAX_SMOKE; i++) {
    puffs.push({
      alive: false, age: 0, life: 1,
      x: 0, y: 0, z: 0,
      vx: 0, vy: 0, vz: 0,
      size0: 0.5, size1: 3.0,
      r: 0.85, g: 0.87, b: 0.90,
      spin: 0, rot: 0,
    });
  }
  let smokeCursor = 0;

  // ---------------------------------------------------------------- tyre skid marks (instanced road-hugging strips)
  const markGeo = new THREE.PlaneGeometry(0.38, 1.0);
  markGeo.rotateX(-Math.PI / 2);
  const markMat = new THREE.MeshBasicMaterial({
    color: 0x111216,
    transparent: true,
    opacity: 0.48,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    fog: true,
  });
  const markMesh = new THREE.InstancedMesh(markGeo, markMat, MAX_MARKS);
  markMesh.name = 'watch-tyre-marks';
  markMesh.frustumCulled = false;
  markMesh.renderOrder = 2;
  markMesh.count = 0;
  group.add(markMesh);

  const marks = [];
  for (let i = 0; i < MAX_MARKS; i++) {
    marks.push({ alive: false, age: 0, life: 45, x: 0, y: 0, z: 0, h: 0, slope: 0, len: 1.4 });
  }
  let markCursor = 0;

  // ---------------------------------------------------------------- crash carbon & wing-endplate debris (instanced)
  const debrisGeo = new THREE.BoxGeometry(0.30, 0.042, 0.42);
  const debrisMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.42,
    metalness: 0.24,
    fog: true,
  });
  const debrisMesh = new THREE.InstancedMesh(debrisGeo, debrisMat, MAX_DEBRIS);
  debrisMesh.name = 'watch-crash-debris';
  debrisMesh.frustumCulled = false;
  debrisMesh.castShadow = false;
  debrisMesh.receiveShadow = true;
  debrisMesh.count = 0;
  debrisMesh.visible = false;
  debrisMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_DEBRIS * 3), 3);
  group.add(debrisMesh);

  const debris = [];
  for (let i = 0; i < MAX_DEBRIS; i++) {
    debris.push({
      alive: false, owner: null, age: 0, life: 90,
      x: 0, y: 0, z: 0, groundY: 0,
      vx: 0, vy: 0, vz: 0,
      rx: 0, ry: 0, rz: 0,
      vrx: 0, vry: 0, vrz: 0,
      sx: 1, sy: 1, sz: 1,
      r: 0.10, g: 0.11, b: 0.13,
      settled: false,
    });
  }
  let debrisCursor = 0;
  let debrisActive = 0;

  // ---------------------------------------------------------------- trackside FIA LED marshal flag panels (2 draw calls)
  const flagTex = {
    off: makeFlagTexture('off'),
    green: makeFlagTexture('green'),
    yellow: makeFlagTexture('yellow'),
    sc: makeFlagTexture('sc'),
    vsc: makeFlagTexture('vsc'),
    red: makeFlagTexture('red'),
    blue: makeFlagTexture('blue'),
    chequered: makeFlagTexture('chequered'),
  };
  const flagPanels = [];
  // Procedural vertex-colored BufferGeometry builder for FIA DigiFlag LED housing, hood & support mast
  // (keeps identical 2 draw calls for watch-flag-housing + watch-flag-led with zero new shader programs)
  function buildFlagHousingGeo(includeCantileverMast) {
    const pos = [], nor = [], col = [], idx = [];
    const addV = (x, y, z, nx, ny, nz, r, g, b) => {
      const i = pos.length / 3;
      pos.push(x, y, z); nor.push(nx, ny, nz); col.push(r, g, b);
      return i;
    };
    const addQuad = (p0, p1, p2, p3, n, c) => {
      const a = addV(p0[0], p0[1], p0[2], n[0], n[1], n[2], c[0], c[1], c[2]);
      const b = addV(p1[0], p1[1], p1[2], n[0], n[1], n[2], c[0], c[1], c[2]);
      const d = addV(p2[0], p2[1], p2[2], n[0], n[1], n[2], c[0], c[1], c[2]);
      const e = addV(p3[0], p3[1], p3[2], n[0], n[1], n[2], c[0], c[1], c[2]);
      idx.push(a, b, d, a, d, e);
    };
    const addBox = (x0, x1, y0, y1, z0, z1, c) => {
      const topC = [c[0] * 1.06, c[1] * 1.06, c[2] * 1.06];
      const sideC = [c[0] * 0.90, c[1] * 0.90, c[2] * 0.90];
      const botC = [c[0] * 0.62, c[1] * 0.62, c[2] * 0.62];
      addQuad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], c);
      addQuad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], c);
      addQuad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0], sideC);
      addQuad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], sideC);
      addQuad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0], topC);
      addQuad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0], botC);
    };
    const addCyl = (cx, cz, y0, y1, r0, r1, segs, c) => {
      for (let i = 0; i < segs; i++) {
        const a0 = (i / segs) * Math.PI * 2, a1 = ((i + 1) / segs) * Math.PI * 2;
        const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
        const shade = 0.86 + 0.14 * Math.cos(a0 - 0.8);
        const cc = [c[0] * shade, c[1] * shade, c[2] * shade];
        const v0 = addV(cx + c0 * r0, y0, cz + s0 * r0, c0, 0, s0, cc[0] * 0.85, cc[1] * 0.85, cc[2] * 0.85);
        const v1 = addV(cx + c1 * r0, y0, cz + s1 * r0, c1, 0, s1, cc[0] * 0.85, cc[1] * 0.85, cc[2] * 0.85);
        const v2 = addV(cx + c1 * r1, y1, cz + s1 * r1, c1, 0, s1, cc[0], cc[1], cc[2]);
        const v3 = addV(cx + c0 * r1, y1, cz + s0 * r1, c0, 0, s0, cc[0], cc[1], cc[2]);
        idx.push(v0, v2, v1, v0, v3, v2);
      }
    };
    const addRod = (p0, p1, r, segs, c) => {
      const dx = p1[0] - p0[0], dy = p1[1] - p0[1], dz = p1[2] - p0[2];
      const len = Math.hypot(dx, dy, dz) || 1;
      const tx = dx / len, ty = dy / len, tz = dz / len;
      let ux = Math.abs(ty) < 0.9 ? -tz : 1, uy = 0, uz = Math.abs(ty) < 0.9 ? tx : 0;
      const ul = Math.hypot(ux, uy, uz) || 1; ux /= ul; uy /= ul; uz /= ul;
      const vx = ty * uz - tz * uy, vy = tz * ux - tx * uz, vz = tx * uy - ty * ux;
      for (let i = 0; i < segs; i++) {
        const a0 = (i / segs) * Math.PI * 2, a1 = ((i + 1) / segs) * Math.PI * 2;
        const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
        const n0x = ux * c0 + vx * s0, n0y = uy * c0 + vy * s0, n0z = uz * c0 + vz * s0;
        const n1x = ux * c1 + vx * s1, n1y = uy * c1 + vy * s1, n1z = uz * c1 + vz * s1;
        const v0 = addV(p0[0] + n0x * r, p0[1] + n0y * r, p0[2] + n0z * r, n0x, n0y, n0z, c[0], c[1], c[2]);
        const v1 = addV(p0[0] + n1x * r, p0[1] + n1y * r, p0[2] + n1z * r, n1x, n1y, n1z, c[0], c[1], c[2]);
        const v2 = addV(p1[0] + n1x * r, p1[1] + n1y * r, p1[2] + n1z * r, n1x, n1y, n1z, c[0], c[1], c[2]);
        const v3 = addV(p1[0] + n0x * r, p1[1] + n0y * r, p1[2] + n0z * r, n0x, n0y, n0z, c[0], c[1], c[2]);
        idx.push(v0, v1, v2, v0, v2, v3);
      }
    };

    // True linear vertex colours for dark powder-coated FIA DigiFlag hardware (MeshStandardMaterial vertexColors are linear)
    const CAB = [0.022, 0.025, 0.030];     // Matte powder-coated dark charcoal aluminum DigiFlag cabinet
    const HOOD = [0.009, 0.010, 0.012];    // Deep anti-glare matte-black visor hood & bezel
    const REAR = [0.016, 0.018, 0.022];    // Dark sealed rear enclosure & heatsink fins
    const GALV = [0.30, 0.33, 0.36];       // Weathered galvanized steel mounting mast & brackets
    const GALV_DK = [0.12, 0.13, 0.15];    // Dark bolted clamp collars & controller housing
    const ACC = [0.68, 0.44, 0.02];        // FIA marshal amber-yellow identification collar

    // Core sealed dark aluminum cabinet (1.08 m x 0.80 m, recessed behind front bezel; front LED sits at z = +0.068)
    addBox(-0.50, 0.50, -0.36, 0.36, -0.095, 0.062, CAB);
    // Stepped dark anodized perimeter bezel frame around front (+Z) aperture & solid dark side cheek enclosure
    addBox(-0.55, 0.55, 0.34, 0.41, -0.098, 0.096, HOOD);
    addBox(-0.55, 0.55, -0.41, -0.34, -0.098, 0.096, HOOD);
    addBox(-0.55, -0.47, -0.34, 0.34, -0.098, 0.096, HOOD);
    addBox(0.47, 0.55, -0.34, 0.34, -0.098, 0.096, HOOD);

    // Front-only (+Z) deep anti-glare FIA sun-visor hood (overhanging top brow, tapered side cheeks, lower drip lip)
    addBox(-0.56, 0.56, 0.385, 0.425, 0.075, 0.295, HOOD);
    addBox(-0.56, -0.52, 0.06, 0.39, 0.075, 0.255, HOOD);
    addBox(0.52, 0.56, 0.06, 0.39, 0.075, 0.255, HOOD);
    addBox(-0.56, -0.52, -0.36, 0.06, 0.075, 0.175, HOOD);
    addBox(0.52, 0.56, -0.36, 0.06, 0.075, 0.175, HOOD);
    addBox(-0.56, 0.56, -0.425, -0.385, 0.075, 0.135, HOOD);

    // Dark rear enclosure (-Z): extruded aluminum heatsink fins + recessed service hatch + twin horizontal U-clamp rails
    addBox(-0.44, 0.44, -0.30, 0.30, -0.112, -0.092, REAR);
    for (const fx of [-0.36, -0.18, 0.0, 0.18, 0.36]) {
      addBox(fx - 0.015, fx + 0.015, -0.29, 0.29, -0.132, -0.108, HOOD);
    }
    // Side stiffening ribs + top RF/GPS telemetry puck & whip antenna
    for (const fy of [-0.20, 0.0, 0.20]) {
      addBox(-0.575, -0.545, fy - 0.018, fy + 0.018, -0.065, 0.055, GALV_DK);
      addBox(0.545, 0.575, fy - 0.018, fy + 0.018, -0.065, 0.055, GALV_DK);
    }
    addBox(-0.18, 0.18, 0.41, 0.46, -0.07, 0.04, CAB);
    addCyl(0.0, -0.01, 0.46, 0.52, 0.032, 0.025, 6, ACC);
    addCyl(0.34, -0.02, 0.41, 0.72, 0.011, 0.006, 5, HOOD);

    if (includeCantileverMast) {
      // Heavy galvanized rear-spine FIA DigiFlag mounting post (sits cleanly behind dark cabinet at z = -0.175)
      addCyl(0.0, -0.175, -2.45, 0.32, 0.054, 0.048, 8, GALV);
      // Twin bolted rear horizontal clamp arms & U-brackets tying cabinet spine cleanly to post
      for (const by of [-0.22, 0.20]) {
        addBox(-0.34, 0.34, by - 0.032, by + 0.032, -0.155, -0.095, GALV_DK);
        addBox(-0.085, 0.085, by - 0.045, by + 0.045, -0.235, -0.135, GALV);
      }
      // Diagonal knee-brace strut under cabinet into mast + hi-vis FIA amber collar band
      addRod([0.0, -0.78, -0.175], [-0.34, -0.39, -0.05], 0.022, 6, GALV);
      addRod([0.0, -0.78, -0.175], [ 0.34, -0.39, -0.05], 0.022, 6, GALV);
      addCyl(0.0, -0.175, -1.16, -0.94, 0.056, 0.056, 8, ACC);
      // Bolted steel base flange plate & socket collar at barrier/ground footing
      addBox(-0.16, 0.16, -2.24, -2.14, -0.335, -0.015, GALV);
      addBox(-0.095, 0.095, -2.14, -1.94, -0.270, -0.080, GALV_DK);
      // Weatherproof IP66 power & telemetry controller junction box mounted on lower mast
      addBox(-0.125, 0.125, -1.72, -1.36, -0.285, -0.095, CAB);
      addBox(-0.135, 0.135, -1.69, -1.65, -0.295, -0.085, GALV_DK);
    } else {
      // Rear mounting spigot bracket for portable incident pole head
      addBox(-0.12, 0.12, -0.47, -0.39, -0.14, 0.04, GALV_DK);
    }

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx);
    g.computeBoundingSphere();
    return g;
  }

  let flagHousingMesh = null, flagFaceMesh = null;
  let flagHousingGeo = null, flagHousingMat = null, flagFaceGeo = null, flagFaceMat = null;
  let incidentPostGroup = null, incidentPostMat = null, incidentPostPoleGeo = null, incidentPostHeadGeo = null;
  let incidentPanelsActive = 0;
  let flagMode = 'off', flagClock = 0, flagActiveCount = 0;
  if (path && path.length > 200) {
    const L = path.length;
    const count = Math.min(36, Math.max(14, Math.round(L / 190)));
    const A = {}, E = path._newEdge ? path._newEdge() : {};
    for (let i = 0; i < count; i++) {
      const s = path.wrap(18 + (i * L) / count);
      path.at(s, A);
      path.edge(s, E);
      const side = (i % 2 === 0 ? 1 : -1);
      const pit = path.pit;
      const useSide = (pit && pit.zoneLen > 0 && pit.inZone(s) && pit.sign === side) ? -side : side;
      const wall = useSide > 0 ? (E.wallL || A.halfW + 3) : (E.wallR || A.halfW + 3);
      // Mount right at the trackside barrier fence (never floating inside tarmac runoff)
      const off = useSide * (Math.max(A.halfW + 1.4, wall) + 0.25);
      const x = A.x + A.nx * off, y = A.y + 2.15, z = A.z + A.nz * off;
      // Face slightly toward oncoming cars (-tangent) and inward toward track
      const faceX = -A.tx * 0.88 - A.nx * useSide * 0.48;
      const faceZ = -A.tz * 0.88 - A.nz * useSide * 0.48;
      const h = Math.atan2(faceX, faceZ);
      flagPanels.push({ s, x, y, z, h });
    }
    flagHousingGeo = buildFlagHousingGeo(true);
    incidentPostHeadGeo = buildFlagHousingGeo(false);
    flagHousingMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.56, metalness: 0.34 });
    flagHousingMesh = new THREE.InstancedMesh(flagHousingGeo, flagHousingMat, flagPanels.length);
    flagHousingMesh.name = 'watch-flag-housing';
    flagHousingMesh.frustumCulled = false;

    flagFaceGeo = new THREE.PlaneGeometry(0.94, 0.68);
    flagFaceMat = makeLedFaceMaterial(flagTex.off, new THREE.Color(1, 1, 1));
    // Single-sided LED matrix on oncoming front (+Z) face only; back side (-Z) is strictly dark enclosed cabinet + brackets
    flagFaceMesh = new THREE.InstancedMesh(flagFaceGeo, flagFaceMat, flagPanels.length);
    flagFaceMesh.name = 'watch-flag-led';
    flagFaceMesh.frustumCulled = false;
    flagFaceMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(flagPanels.length * 3), 3);

    const fd = new THREE.Object3D();
    for (let i = 0; i < flagPanels.length; i++) {
      const p = flagPanels[i];
      fd.position.set(p.x, p.y, p.z);
      fd.rotation.set(0, p.h, 0);
      fd.scale.set(1, 1, 1);
      fd.updateMatrix();
      flagHousingMesh.setMatrixAt(i, fd.matrix);
      fd.position.set(p.x + Math.sin(p.h) * 0.068, p.y, p.z + Math.cos(p.h) * 0.068);
      fd.updateMatrix();
      flagFaceMesh.setMatrixAt(i, fd.matrix);
      flagFaceMesh.setColorAt(i, new THREE.Color(0.14, 0.14, 0.14));
    }
    flagHousingMesh.instanceMatrix.needsUpdate = true;
    flagFaceMesh.instanceMatrix.needsUpdate = true;
    flagFaceMesh.instanceColor.needsUpdate = true;
    group.add(flagHousingMesh, flagFaceMesh);

    // Pre-built portable trackside yellow LED incident marshal post (visible only while an incident car is stopped on track)
    incidentPostGroup = new THREE.Group();
    incidentPostGroup.name = 'watch-incident-yellow-panel';
    incidentPostPoleGeo = new THREE.CylinderGeometry(0.050, 0.062, 1.85, 10);
    const poleColors = new Float32Array(incidentPostPoleGeo.attributes.position.count * 3);
    for (let k = 0; k < poleColors.length; k += 3) { poleColors[k] = 0.30; poleColors[k + 1] = 0.33; poleColors[k + 2] = 0.36; }
    incidentPostPoleGeo.setAttribute('color', new THREE.BufferAttribute(poleColors, 3));
    const postPole = new THREE.Mesh(incidentPostPoleGeo, flagHousingMat);
    postPole.position.set(0, 0.92, -0.06);
    const postHead = new THREE.Mesh(incidentPostHeadGeo, flagHousingMat);
    postHead.position.y = 2.24;
    postHead.scale.set(1.14, 1.14, 1.10);
    incidentPostMat = makeLedFaceMaterial(flagTex.yellow, new THREE.Color(1.4, 1.4, 1.4));
    const faceA = new THREE.Mesh(flagFaceGeo, incidentPostMat);
    faceA.position.set(0, 2.24, 0.075);
    faceA.scale.set(1.14, 1.14, 1);
    incidentPostGroup.add(postPole, postHead, faceA);
    incidentPostGroup.visible = false;
    group.add(incidentPostGroup);
  }

  const dummy = new THREE.Object3D();
  const colTmp = new THREE.Color();
  const teamColTmp = new THREE.Color();
  const pathTmpA = {};
  const pathTmpE = path && path._newEdge ? path._newEdge() : {};
  const prevMarkPos = new Map();
  let emitSeed = 1;
  const rand = () => {
    emitSeed = (emitSeed * 1664525 + 1013904223) >>> 0;
    return emitSeed / 4294967296;
  };

  function spawnDebris(ownerId, x, y, z, heading, teamColorHex, seedOffset = 0, opts = null) {
    const cap = BUDGET[curQ].debris;
    const nPieces = curQ === 'low' ? 12 : curQ === 'med' ? 18 : 24;
    const compact = !!(opts && opts.compact);
    const tarmacDirX = opts && opts.tarmacX != null ? opts.tarmacX : 0;
    const tarmacDirZ = opts && opts.tarmacZ != null ? opts.tarmacZ : 0;
    if (seedOffset) emitSeed = ((emitSeed ^ ((seedOffset * 2654435761) >>> 0)) >>> 0) || 1;
    let hasTeamCol = false;
    if (teamColorHex) {
      try { teamColTmp.set(teamColorHex); hasTeamCol = true; } catch (_) { hasTeamCol = false; }
    }
    const fx = Math.sin(heading || 0), fz = Math.cos(heading || 0);
    const rx = fz, rz = -fx;
    for (let k = 0; k < nPieces; k++) {
      const p = debris[debrisCursor % cap];
      debrisCursor = (debrisCursor + 1) % cap;
      p.alive = true;
      p.owner = ownerId || null;
      p.age = 0;
      p.life = 95;
      p.settled = false;
      // Rest slightly above grass tuft tips so front-wing / carbon chunks stay readable on both grass and asphalt
      p.groundY = y + (compact ? (k < 10 ? 0.14 : 0.09) : 0.06);
      if (compact) {
        // Resting-site scatter right around the damaged nose and spilling onto the tarmac edge
        const spreadFwd = (rand() - 0.35) * 4.4;
        const tarmacBias = (k % 2 === 0 ? 1.4 + rand() * 3.4 : (rand() - 0.3) * 1.8);
        p.x = x + fx * spreadFwd + tarmacDirX * tarmacBias + rx * (rand() - 0.5) * 1.2;
        p.y = y + 0.18 + rand() * 0.32;
        p.z = z + fz * spreadFwd + tarmacDirZ * tarmacBias + rz * (rand() - 0.5) * 1.2;
        const ang = rand() * Math.PI * 2;
        const spd = 0.35 + rand() * 1.35;
        p.vx = Math.sin(ang) * spd + tarmacDirX * (0.4 + rand() * 0.9);
        p.vy = 0.65 + rand() * 1.35;
        p.vz = Math.cos(ang) * spd + tarmacDirZ * (0.4 + rand() * 0.9);
      } else {
        const spreadFwd = (rand() - 0.25) * 2.4;
        const spreadLat = (rand() - 0.5) * 1.9;
        p.x = x + fx * (1.2 + spreadFwd) + rx * spreadLat;
        p.y = y + 0.28 + rand() * 0.45;
        p.z = z + fz * (1.2 + spreadFwd) + rz * spreadLat;
        const ang = rand() * Math.PI * 2;
        const spd = 2.2 + rand() * 6.4;
        p.vx = Math.sin(ang) * spd + fx * (1.5 + rand() * 3.5);
        p.vy = 1.6 + rand() * 3.6;
        p.vz = Math.cos(ang) * spd + fz * (1.5 + rand() * 3.5);
      }
      p.rx = rand() * Math.PI * 2;
      p.ry = rand() * Math.PI * 2;
      p.rz = rand() * Math.PI * 2;
      p.vrx = (rand() - 0.5) * (compact ? 7 : 14);
      p.vry = (rand() - 0.5) * (compact ? 7 : 14);
      p.vrz = (rand() - 0.5) * (compact ? 7 : 14);
      // Mix elongated shattered winglet/endplate pieces with smaller carbon splinters
      const big = k < 6;
      p.sx = big ? (0.72 + rand() * 0.46) : (0.24 + rand() * 0.28);
      p.sy = big ? (0.22 + rand() * 0.16) : (0.18 + rand() * 0.14);
      p.sz = big ? (0.28 + rand() * 0.26) : (0.18 + rand() * 0.22);
      if (hasTeamCol && (k % 3 === 0)) {
        p.r = teamColTmp.r; p.g = teamColTmp.g; p.b = teamColTmp.b;
      } else {
        const cShade = 0.08 + rand() * 0.08;
        p.r = cShade; p.g = cShade * 1.02; p.b = cShade * 1.08;
      }
    }
  }

  function clearDebrisFor(ownerId) {
    if (!ownerId) return;
    for (let i = 0; i < debris.length; i++) {
      if (debris[i].owner === ownerId) {
        debris[i].alive = false;
        debris[i].owner = null;
      }
    }
  }

  function spawnSmoke(x, y, z, vx, vy, vz, size0, size1, life, r, g, b) {
    const cap = BUDGET[curQ].smoke;
    const p = puffs[smokeCursor % cap];
    smokeCursor = (smokeCursor + 1) % cap;
    p.alive = true; p.age = 0; p.life = life;
    p.x = x; p.y = y; p.z = z;
    p.vx = vx; p.vy = vy; p.vz = vz;
    p.size0 = size0; p.size1 = size1;
    p.r = r; p.g = g; p.b = b;
    p.rot = rand() * Math.PI * 2;
    p.spin = (rand() - 0.5) * 1.1;
  }

  function spawnMark(x, y, z, h, slope, len, life) {
    const cap = BUDGET[curQ].marks;
    const m = marks[markCursor % cap];
    markCursor = (markCursor + 1) % cap;
    m.alive = true; m.age = 0; m.life = life;
    m.x = x; m.y = y + 0.028; m.z = z;
    m.h = h; m.slope = slope || 0; m.len = clamp(len, 0.8, 4.5);
  }

  let smokeActive = 0, markActive = 0;
  const emitTimers = new Map();

  function update(dt, opts = {}) {
    const cars = opts.cars || [];
    const speed = opts.speed == null ? 1 : opts.speed;
    const paused = !!opts.paused;
    const camera = opts.camera || null;
    // Keyed strictly to simulation time; clamped so 16x never explodes or bursts
    const dts = paused ? 0 : Math.min(Math.max(0, dt) * Math.max(0, speed), 0.12);

    if (dts > 0) {
      for (let i = 0; i < cars.length; i++) {
        const c = cars[i];
        if (!c || c.hidden || (c.car && c.car.group && !c.car.group.visible)) continue;
        const fx = Math.sin(c.h), fz = Math.cos(c.h);
        const rx = fz, rz = -fx;

        // 1. Retired/crashed car smoke (mechanical = pale blue-grey PU smoke, crash = dark charcoal/oil smoke)
        const isCrash = c.out && (c.smokeKind === 'crash' || c.reason === 'Accident' || c.reason === 'Collision' || c.reason === 'Crash');
        const isMech = c.out && !isCrash;
        const isHeavyDmg = !c.out && (c.damage || 0) > 0.55;
        if (isCrash || isMech || isHeavyDmg) {
          const interval = isCrash ? 0.065 : isMech ? 0.07 : 0.22;
          const acc = (emitTimers.get(c.id) || 0) + dts;
          if (acc >= interval) {
            emitTimers.set(c.id, acc % interval);
            const moving = Math.max(0, c.v || 0);
            const back = isMech ? -1.35 : -0.35;
            const px = c.x + fx * back + (rand() - 0.5) * 0.45;
            const py = c.y + 0.68 + rand() * 0.22;
            const pz = c.z + fz * back + (rand() - 0.5) * 0.45;
            const driftX = -fx * Math.min(moving * 0.22, 6) + (rand() - 0.5) * 1.1;
            const driftZ = -fz * Math.min(moving * 0.22, 6) + (rand() - 0.5) * 1.1;
            if (isCrash) {
              const shade = 0.24 + rand() * 0.16;
              spawnSmoke(px, py, pz, driftX, 1.55 + rand() * 0.75, driftZ, 0.75, 4.2 + rand() * 1.3, 3.0 + rand() * 1.2, shade, shade, shade + 0.03);
            } else if (isMech) {
              const shade = 0.76 + rand() * 0.16;
              spawnSmoke(px, py, pz, driftX, 1.25 + rand() * 0.6, driftZ, 0.55, 3.5 + rand() * 1.0, 2.5 + rand() * 1.0, shade * 0.95, shade * 0.97, shade);
            } else {
              const shade = 0.62 + rand() * 0.14;
              spawnSmoke(px, py, pz, driftX, 0.8 + rand() * 0.4, driftZ, 0.30, 1.7, 1.2, shade, shade, shade);
            }
          } else {
            emitTimers.set(c.id, acc);
          }
        }

        // 2. Tyre skid marks + brief white lockup puff during crash slide-off or heavy braking lockup
        const lockup = !c.inPit && !c.out && (c.brake || 0) > 0.85 && (c.v || 0) > 30 && (Math.abs(c.k || 0) > 0.004 || Math.abs(c.yaw || 0) > 0.14);
        const slideOut = isCrash && (c.v || 0) > 2.5;
        if (slideOut || lockup) {
          const prev = prevMarkPos.get(c.id);
          const dist = prev ? Math.hypot(c.x - prev.x, c.z - prev.z) : 99;
          if (dist >= 1.2) {
            const segLen = prev && dist < 8 ? dist * 1.08 : 1.6;
            const rearX = c.x - fx * 1.45, rearZ = c.z - fz * 1.45;
            const halfTrack = 0.76;
            spawnMark(rearX + rx * halfTrack, c.y, rearZ + rz * halfTrack, c.h, c.slope, segLen, slideOut ? 65 : 28);
            spawnMark(rearX - rx * halfTrack, c.y, rearZ - rz * halfTrack, c.h, c.slope, segLen, slideOut ? 65 : 28);
            if (lockup || (slideOut && rand() < 0.6)) {
              spawnSmoke(rearX, c.y + 0.25, rearZ, -fx * 2 + (rand() - 0.5) * 0.8, 0.55 + rand() * 0.35, -fz * 2 + (rand() - 0.5) * 0.8, 0.35, 1.6, 0.95, 0.84, 0.86, 0.88);
            }
            if (prev) { prev.x = c.x; prev.z = c.z; }
            else prevMarkPos.set(c.id, { x: c.x, z: c.z });
          }
        } else if (prevMarkPos.has(c.id)) {
          prevMarkPos.delete(c.id);
        }
      }
    }

    // Advance & pack active smoke billboards
    const smokeCap = BUDGET[curQ].smoke;
    let sc = 0;
    const camQ = camera ? camera.quaternion : null;
    for (let i = 0; i < smokeCap; i++) {
      const p = puffs[i];
      if (!p.alive) continue;
      if (dts > 0) {
        p.age += dts;
        if (p.age >= p.life) { p.alive = false; continue; }
        const drag = Math.exp(-dts * 0.9);
        p.vx *= drag; p.vz *= drag;
        p.x += p.vx * dts;
        p.y += p.vy * dts;
        p.z += p.vz * dts;
        p.rot += p.spin * dts;
      }
      const u = clamp(p.age / p.life, 0, 1);
      const fade = u < 0.15 ? (u / 0.15) : (1 - (u - 0.15) / 0.85);
      const sz = p.size0 + (p.size1 - p.size0) * Math.sqrt(u);
      dummy.position.set(p.x, p.y, p.z);
      if (camQ) dummy.quaternion.copy(camQ);
      else dummy.rotation.set(0, 0, 0);
      dummy.rotateZ(p.rot);
      dummy.scale.set(sz, sz, 1);
      dummy.updateMatrix();
      smokeMesh.setMatrixAt(sc, dummy.matrix);
      const lum = clamp(fade, 0.02, 1);
      colTmp.setRGB(p.r * lum, p.g * lum, p.b * lum);
      smokeMesh.setColorAt(sc, colTmp);
      sc++;
    }
    smokeMesh.count = sc;
    smokeMesh.visible = sc > 0;
    if (sc > 0) {
      smokeMesh.instanceMatrix.needsUpdate = true;
      if (smokeMesh.instanceColor) smokeMesh.instanceColor.needsUpdate = true;
    }
    smokeActive = sc;

    // Advance & pack active tyre marks
    const markCap = BUDGET[curQ].marks;
    let mc = 0;
    for (let i = 0; i < markCap; i++) {
      const m = marks[i];
      if (!m.alive) continue;
      if (dts > 0) {
        m.age += dts;
        if (m.age >= m.life) { m.alive = false; continue; }
      }
      dummy.position.set(m.x, m.y, m.z);
      dummy.rotation.order = 'YXZ';
      dummy.rotation.set(-Math.atan(m.slope), m.h, 0);
      dummy.scale.set(1, 1, m.len);
      dummy.updateMatrix();
      markMesh.setMatrixAt(mc, dummy.matrix);
      mc++;
    }
    markMesh.count = mc;
    markMesh.visible = mc > 0;
    if (mc > 0) markMesh.instanceMatrix.needsUpdate = true;
    markActive = mc;

    // Advance & pack active crash debris (auto-clear when owner car has been recovered/hidden)
    const debrisCap = BUDGET[curQ].debris;
    let dc = 0;
    let activeIncidentCar = null;
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      if (!c) continue;
      if (c.out && !c.hidden && (!c.car || !c.car.group || c.car.group.visible)) {
        if (!activeIncidentCar) activeIncidentCar = c;
      } else if (c.out && c.hidden) {
        // Recovered/cleared car: wipe its scattered debris cleanly
        clearDebrisFor(c.id);
      }
    }
    for (let i = 0; i < debrisCap; i++) {
      const p = debris[i];
      if (!p.alive) continue;
      if (dts > 0) {
        p.age += dts;
        if (p.age >= p.life) { p.alive = false; continue; }
        if (!p.settled) {
          p.vy -= 14.5 * dts;
          p.x += p.vx * dts;
          p.y += p.vy * dts;
          p.z += p.vz * dts;
          p.rx += p.vrx * dts;
          p.ry += p.vry * dts;
          p.rz += p.vrz * dts;
          if (p.y <= p.groundY) {
            p.y = p.groundY;
            if (Math.abs(p.vy) > 0.75) {
              p.vy = -p.vy * 0.28;
              p.vx *= 0.52;
              p.vz *= 0.52;
              p.vrx *= 0.45; p.vry *= 0.45; p.vrz *= 0.45;
            } else {
              p.vy = 0; p.vx = 0; p.vz = 0;
              p.rx = 0; p.rz = 0;
              p.settled = true;
            }
          }
        }
      }
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(p.rx, p.ry, p.rz);
      dummy.scale.set(p.sx, p.sy, p.sz);
      dummy.updateMatrix();
      debrisMesh.setMatrixAt(dc, dummy.matrix);
      colTmp.setRGB(p.r, p.g, p.b);
      debrisMesh.setColorAt(dc, colTmp);
      dc++;
    }
    debrisMesh.count = dc;
    debrisMesh.visible = dc > 0;
    if (dc > 0) {
      debrisMesh.instanceMatrix.needsUpdate = true;
      if (debrisMesh.instanceColor) debrisMesh.instanceColor.needsUpdate = true;
    }
    debrisActive = dc;

    // Update trackside FIA LED marshal flag panels (yellow, SC, VSC, red, blue, chequered, green)
    if (flagFaceMesh && flagPanels.length) {
      if (!paused) flagClock += Math.min(Math.max(0, dt), 0.1);
      let hasBlue = false;
      const blueS = [];
      if (path && opts.flag === 'green' && opts.phase === 'racing') {
        for (let i = 0; i < cars.length; i++) {
          const c = cars[i];
          if (!c || c.out || c.hidden || c.inPit || !(c.lapsDown > 0)) continue;
          for (let j = 0; j < cars.length; j++) {
            if (i === j) continue;
            const b = cars[j];
            if (!b || b.out || b.hidden || b.inPit || (b.lapsDown || 0) >= c.lapsDown) continue;
            const gap = path.delta(b.s, c.s);
            if (gap > 0 && gap < 55) { hasBlue = true; blueS.push(c.s); break; }
          }
        }
      }
      const localYellow = !!activeIncidentCar;
      const nextMode = resolveFlagPanelMode({
        flag: opts.flag || 'green',
        phase: opts.phase || 'racing',
        sc: opts.sc || null,
        blue: hasBlue,
        localYellow,
      });
      if (nextMode !== flagMode) {
        flagMode = nextMode;
        flagFaceMat.map = flagTex[flagMode] || flagTex.off;
      }
      const blink = Math.floor(flagClock * 3.0) % 2 === 0;
      const gain = isNight ? 2.00 : 1.65;
      const dim = 0.12;
      // Daylight green status stays strongly attenuated (real hooded LED matrix, never a neon square);
      // active warning/SC/VSC/red/blue/chequered states stay unmistakably readable from TV & heli day and night.
      const greenDim = isNight ? 0.72 : 0.24;
      const pulseLow = isNight ? 0.95 : 0.82;
      let lit = 0;
      for (let i = 0; i < flagPanels.length; i++) {
        const p = flagPanels[i];
        let on = false;
        let pulse = false;
        if (flagMode === 'sc' || flagMode === 'vsc' || flagMode === 'yellow') {
          on = true;
          pulse = true;
        } else if (flagMode === 'red') {
          on = true;
        } else if (flagMode === 'chequered') {
          // Light start/finish and nearby marshal boards with chequered board
          on = (i === 0 || i === flagPanels.length - 1 || blink);
        } else if (flagMode === 'blue' && path) {
          for (let k = 0; k < blueS.length; k++) {
            const d = path.delta(blueS[k], p.s);
            if (d > -30 && d < 280) { on = blink; break; }
          }
        } else if (flagMode === 'green') {
          on = false;
        }
        const br = pulse ? (blink ? gain : pulseLow) : (on ? gain : (flagMode === 'green' ? greenDim : dim));
        colTmp.setRGB(br, br, br);
        flagFaceMesh.setColorAt(i, colTmp);
        if (on) lit++;
      }
      flagFaceMesh.instanceColor.needsUpdate = true;
      flagActiveCount = lit;

      // Portable incident-zone yellow LED marshal post mounted right on the barrier line ahead/beside the stopped car
      if (incidentPostGroup && incidentPostMat) {
        if (activeIncidentCar && path) {
          const ic = activeIncidentCar;
          const postS = path.wrap((ic.s || 0) + 3.2);
          path.at(postS, pathTmpA);
          const side = (ic.d || 0) >= 0 ? 1 : -1;
          const hw = Number.isFinite(pathTmpA.halfW) ? pathTmpA.halfW : 6.5;
          // Stay strictly on the trackside barrier line (never behind the barrier into treeline)
          const off = Math.max(Math.abs(ic.d || 0) + 1.05, hw + 1.15);
          const px = pathTmpA.x + pathTmpA.nx * off * side;
          const py = pathTmpA.y + 0.02;
          const pz = pathTmpA.z + pathTmpA.nz * off * side;
          if (Number.isFinite(px) && Number.isFinite(py) && Number.isFinite(pz)) {
            incidentPostGroup.position.set(px, py, pz);
            // Angle cleanly toward the tarmac & broadcast camera across the track
            incidentPostGroup.rotation.set(0, Math.atan2(-pathTmpA.nx * side, -pathTmpA.nz * side) - 0.35 * side, 0);
            const pbr = blink ? (isNight ? 2.00 : 1.65) : (isNight ? 1.00 : 0.85);
            incidentPostMat.color.setRGB(pbr, pbr, pbr);
            incidentPostGroup.visible = true;
            incidentPanelsActive = 1;
          } else {
            incidentPostGroup.visible = false;
            incidentPanelsActive = 0;
          }
        } else {
          incidentPostGroup.visible = false;
          incidentPanelsActive = 0;
        }
      }
    }
  }

  function setWarmup(on) {
    // Temporarily render 1 tiny hidden instance of smoke, skid marks, debris & incident post during warmup so shaders link before lights out
    if (on) {
      if (smokeMesh.count === 0) {
        dummy.position.set(0, -500, 0); dummy.scale.set(0.01, 0.01, 1); dummy.updateMatrix();
        smokeMesh.setMatrixAt(0, dummy.matrix);
        smokeMesh.setColorAt(0, colTmp.setRGB(1, 1, 1));
        smokeMesh.instanceMatrix.needsUpdate = true;
        if (smokeMesh.instanceColor) smokeMesh.instanceColor.needsUpdate = true;
        smokeMesh.count = 1; smokeMesh.visible = true;
      }
      if (markMesh.count === 0) {
        dummy.position.set(0, -500, 0); dummy.scale.set(0.01, 1, 0.01); dummy.updateMatrix();
        markMesh.setMatrixAt(0, dummy.matrix);
        markMesh.instanceMatrix.needsUpdate = true;
        markMesh.count = 1; markMesh.visible = true;
      }
      if (debrisMesh.count === 0) {
        dummy.position.set(0, -500, 0); dummy.scale.set(0.01, 0.01, 0.01); dummy.updateMatrix();
        debrisMesh.setMatrixAt(0, dummy.matrix);
        debrisMesh.setColorAt(0, colTmp.setRGB(0.2, 0.2, 0.2));
        debrisMesh.instanceMatrix.needsUpdate = true;
        if (debrisMesh.instanceColor) debrisMesh.instanceColor.needsUpdate = true;
        debrisMesh.count = 1; debrisMesh.visible = true;
      }
      if (incidentPostGroup && !incidentPanelsActive) {
        incidentPostGroup.position.set(0, -500, 0);
        incidentPostGroup.visible = true;
      }
    } else {
      smokeMesh.count = smokeActive; smokeMesh.visible = smokeActive > 0;
      markMesh.count = markActive; markMesh.visible = markActive > 0;
      debrisMesh.count = debrisActive; debrisMesh.visible = debrisActive > 0;
      if (incidentPostGroup) incidentPostGroup.visible = incidentPanelsActive > 0;
    }
  }

  function clear() {
    for (let i = 0; i < puffs.length; i++) puffs[i].alive = false;
    for (let i = 0; i < marks.length; i++) marks[i].alive = false;
    for (let i = 0; i < debris.length; i++) { debris[i].alive = false; debris[i].owner = null; }
    emitTimers.clear();
    prevMarkPos.clear();
    smokeMesh.count = 0; smokeMesh.visible = false;
    markMesh.count = 0; markMesh.visible = false;
    debrisMesh.count = 0; debrisMesh.visible = false;
    if (incidentPostGroup) incidentPostGroup.visible = false;
    smokeActive = 0; markActive = 0; debrisActive = 0; incidentPanelsActive = 0;
  }

  return {
    group,
    update,
    spawnDebris,
    clearDebrisFor,
    setWarmup,
    clear,
    setQuality(q) { if (BUDGET[q]) curQ = q; },
    stats() {
      const b = BUDGET[curQ];
      return {
        smoke: smokeActive, marks: markActive, debris: debrisActive,
        smokeActive, skidActive: markActive, debrisActive, incidentPanelsActive,
        smokeMax: b.smoke, skidMax: b.marks, debrisMax: b.debris,
        flagMode, flagPanels: flagPanels.length, flagLit: flagActiveCount,
      };
    },
    dispose() {
      if (group.parent) group.parent.remove(group);
      smokeGeo.dispose(); smokeMat.dispose(); smokeTex.dispose();
      markGeo.dispose(); markMat.dispose();
      debrisGeo.dispose(); debrisMat.dispose();
      if (incidentPostPoleGeo) incidentPostPoleGeo.dispose();
      if (incidentPostHeadGeo) incidentPostHeadGeo.dispose();
      if (incidentPostMat) incidentPostMat.dispose();
      if (flagHousingGeo) flagHousingGeo.dispose();
      if (flagHousingMat) flagHousingMat.dispose();
      if (flagFaceGeo) flagFaceGeo.dispose();
      if (flagFaceMat) flagFaceMat.dispose();
      for (const k of Object.keys(flagTex)) flagTex[k].dispose();
    },
  };
}

export default { createWatchFX };
