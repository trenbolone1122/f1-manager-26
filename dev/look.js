// Beauty-shot development harness for car materials, reflection probe, sun shadows and HDR post chain.
// Loads assets/models/f1car.glb or assets/models/parts/*.glb when present; falls back to js/car.js stand-in.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createCar, preloadCarAssets } from '../js/car.js';
import { teamById } from '../js/data/season.js';
import { createCarLook } from '../js/drive/look/materials.js';
import { createCarProbe } from '../js/drive/look/probe.js';
import { createSunShadow } from '../js/drive/look/shadows.js';
import { createPostFX } from '../js/drive/look/post.js';

const params = new URLSearchParams(location.search);
const initQuality = params.get('quality') || 'high';

const TEAM_PRESETS = {
  ferrari: { id: 'ferrari', driver: 'lec', color: '#b40610', color2: '#121418', accent: '#f0c800', finish: 'gloss' },
  mclaren: { id: 'mclaren', driver: 'nor', color: '#e65c00', color2: '#14161c', accent: '#0088b0', finish: 'gloss' },
  redbull: { id: 'redbull', driver: 'ver', color: '#101d4c', color2: '#c81822', accent: '#f2b810', finish: 'matte' },
  mercedes: { id: 'mercedes', driver: 'rus', color: '#181e26', color2: '#c6cdd6', accent: '#00c4b0', finish: 'metallic' },
  aston: { id: 'aston', driver: 'alo', color: '#00564d', color2: '#0a1818', accent: '#c0da00', finish: 'pearl' },
  satin_blue: { id: 'williams', driver: 'alb', color: '#083fa8', color2: '#0a1426', accent: '#2ebce8', finish: 'satin' },
};

// ---------------------------------------------------------------------------------------------------------
// Procedural HDR Sky & Environment fallback (used until assets/sky/*.hdr or js/drive/look/sky.js arrives)
// ---------------------------------------------------------------------------------------------------------
function smoothstep(a, b, x) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function hash2f(x, y) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function vnoise2(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const a = hash2f(ix, iy), b = hash2f(ix + 1, iy);
  const c = hash2f(ix, iy + 1), d = hash2f(ix + 1, iy + 1);
  return (a * (1 - ux) + b * ux) * (1 - uy) + (c * (1 - ux) + d * ux) * uy;
}

function fbm2(x, y) {
  let v = 0, a = 0.5;
  for (let i = 0; i < 4; i++) {
    v += a * vnoise2(x, y);
    x = x * 2.04 + 13.7;
    y = y * 2.02 - 7.3;
    a *= 0.5;
  }
  return v;
}

function createProceduralHdrSky(sunDir) {
  const W = 512, H = 256;
  const data = new Float32Array(W * H * 4);
  const sd = sunDir.clone().normalize();

  for (let y = 0; y < H; y++) {
    const v = (y + 0.5) / H;
    const phi = (v - 0.5) * Math.PI; // -pi/2 .. +pi/2 (DataTexture y=0 is bottom -> -Y)
    const cy = Math.sin(phi), cr = Math.cos(phi);
    for (let x = 0; x < W; x++) {
      const u = (x + 0.5) / W;
      const theta = (u - 0.5) * Math.PI * 2;
      const dx = Math.cos(theta) * cr;
      const dy = cy;
      const dz = Math.sin(theta) * cr;
      const sunDot = Math.max(-1, Math.min(1, dx * sd.x + dy * sd.y + dz * sd.z));

      // Crisp afternoon race-day sky: rich azure zenith transitioning cleanly to clear sky-blue horizon
      const elev = Math.pow(Math.max(0, dy), 0.52);
      let sR = 0.08 + (0.38 - 0.08) * (1 - elev);
      let sG = 0.22 + (0.58 - 0.22) * (1 - elev);
      let sB = 0.72 + (0.94 - 0.72) * (1 - elev);

      // Subtle warm atmospheric scatter near horizon & forward Mie glow around sun
      const horizonBand = Math.pow(1 - Math.min(1, Math.max(0, dy) * 5.0), 2.8);
      sR += horizonBand * 0.22;
      sG += horizonBand * 0.19;
      sB += horizonBand * 0.12;

      const mie = Math.pow(Math.max(0, sunDot), 9.0) * 0.48 + Math.pow(Math.max(0, sunDot), 64.0) * 2.4;
      sR += mie * 1.05;
      sG += mie * 0.88;
      sB += mie * 0.62;

      // Sculpted cumulus clouds with luminous tops & shaded undersides (creates realistic automotive reflection bands)
      if (dy > 0.02) {
        const px = (dx / (dy + 0.16)) * 1.65;
        const pz = (dz / (dy + 0.16)) * 1.65;
        const n = fbm2(px + 2.4, pz - 1.1);
        const cloud = smoothstep(0.51, 0.74, n) * smoothstep(0.02, 0.16, dy) * (1 - smoothstep(0.76, 0.98, dy) * 0.45);
        const cloudLit = 0.62 + 0.65 * Math.pow(Math.max(0, sunDot) * 0.5 + 0.5, 2.2);
        const cR = 1.65 * cloudLit, cG = 1.62 * cloudLit, cB = 1.58 * cloudLit;
        const under = smoothstep(0.51, 0.66, n) * (1 - smoothstep(0.66, 0.82, n)) * 0.48;
        sR = sR * (1 - cloud) + cR * cloud * (1 - under);
        sG = sG * (1 - cloud) + cG * cloud * (1 - under);
        sB = sB * (1 - cloud) + cB * cloud * (1 - under);
      }

      // Crisp HDR sun disc for authentic pinpoint clearcoat specular highlight
      const disc = smoothstep(0.9989, 0.99975, sunDot);
      sR += disc * 26.0;
      sG += disc * 21.5;
      sB += disc * 15.0;

      // Lower hemisphere: rich dark track tarmac + distant trackside horizon band
      const down = Math.min(1, Math.max(0, -dy));
      const hor = Math.pow(1 - down, 3.5);
      let gR = 0.020 + hor * 0.16;
      let gG = 0.023 + hor * 0.18;
      let gB = 0.028 + hor * 0.22;
      const reflDot = Math.max(0, dx * sd.x - dy * sd.y + dz * sd.z);
      const groundSpec = Math.pow(reflDot, 12.0) * 0.18 * (1 - down * 0.5);
      gR += groundSpec * 1.0;
      gG += groundSpec * 0.88;
      gB += groundSpec * 0.72;

      // Smooth horizon blend across dy in [-0.035, +0.025] (prevents razor-sharp black line in car clearcoat!)
      const skyMix = smoothstep(-0.035, 0.025, dy);
      const r = gR * (1 - skyMix) + sR * skyMix;
      const g = gG * (1 - skyMix) + sG * skyMix;
      const b = gB * (1 - skyMix) + sB * skyMix;

      const o = (y * W + x) * 4;
      data[o] = r;
      data[o + 1] = g;
      data[o + 2] = b;
      data[o + 3] = 1.0;
    }
  }

  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.FloatType);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.LinearSRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

// ---------------------------------------------------------------------------------------------------------
// Procedural wet-ish dark motorsport tarmac + red/white race kerbs + track limits
// ---------------------------------------------------------------------------------------------------------
function createTarmacTextures(aniso) {
  const S = 512;
  const colData = new Uint8Array(S * S * 4);
  const rghData = new Uint8Array(S * S * 4);
  const nrmData = new Uint8Array(S * S * 4);
  const hgt = new Float32Array(S * S);

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const u = x / S, v = y / S;
      const macro = fbm2(u * 4, v * 4);
      const mid = fbm2(u * 18 + 5.1, v * 18 - 2.7);
      const fine = hash2f(x * 1.31, y * 1.73);
      const grit = 0.45 * fine + 0.35 * mid + 0.20 * macro;
      hgt[y * S + x] = grit;

      // Dark damp motorsport asphalt with subtle rubber marbling & aggregate sparkle
      const base = 0.017 + 0.015 * grit + 0.008 * (macro - 0.5);
      const srgb = c => Math.round(Math.pow(Math.max(0, Math.min(1, c)), 1 / 2.2) * 255);
      const o = (y * S + x) * 4;
      colData[o] = srgb(base * 0.98);
      colData[o + 1] = srgb(base * 1.00);
      colData[o + 2] = srgb(base * 1.05);
      colData[o + 3] = 255;

      // Patchy dampness: puddles/damp streaks smooth out roughness so tarmac catches sky & car reflections
      const damp = smoothstep(0.42, 0.76, macro);
      const r = 0.44 + 0.40 * (1 - damp) + 0.10 * (fine - 0.5);
      const rb = Math.round(Math.max(0.08, Math.min(0.95, r)) * 255);
      rghData[o] = rghData[o + 1] = rghData[o + 2] = rb;
      rghData[o + 3] = 255;
    }
  }

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const xm = (x - 1 + S) % S, xp = (x + 1) % S;
      const ym = (y - 1 + S) % S, yp = (y + 1) % S;
      const gx = (hgt[y * S + xp] - hgt[y * S + xm]) * 2.6;
      const gy = (hgt[yp * S + x] - hgt[ym * S + x]) * 2.6;
      const l = Math.hypot(gx, gy, 1);
      const o = (y * S + x) * 4;
      nrmData[o] = Math.round((-gx / l * 0.5 + 0.5) * 255);
      nrmData[o + 1] = Math.round((-gy / l * 0.5 + 0.5) * 255);
      nrmData[o + 2] = Math.round((1 / l * 0.5 + 0.5) * 255);
      nrmData[o + 3] = 255;
    }
  }

  const mk = (buf, srgb) => {
    const t = new THREE.DataTexture(buf, S, S, THREE.RGBAFormat, THREE.UnsignedByteType);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(32, 32);
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.anisotropy = aniso;
    t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.needsUpdate = true;
    return t;
  };
  return { color: mk(colData, true), rough: mk(rghData, false), normal: mk(nrmData, false) };
}

function buildTrackStage(scene, aniso) {
  const group = new THREE.Group();
  group.name = 'look-stage';
  const maps = createTarmacTextures(aniso);

  const roadMat = new THREE.MeshPhysicalMaterial({
    name: 'stage-tarmac',
    map: maps.color,
    roughnessMap: maps.rough,
    normalMap: maps.normal,
    normalScale: new THREE.Vector2(0.30, 0.30),
    roughness: 0.80,
    metalness: 0.0,
    clearcoat: 0.14,
    clearcoatRoughness: 0.30,
    envMapIntensity: 0.72,
  });
  const road = new THREE.Mesh(new THREE.PlaneGeometry(140, 140), roadMat);
  road.rotation.x = -Math.PI / 2;
  road.receiveShadow = true;
  group.add(road);

  // White track-limit lines (x = +-4.4 m)
  const lineMat = new THREE.MeshStandardMaterial({ color: '#d8dbe0', roughness: 0.52, metalness: 0.0 });
  for (const sx of [-1, 1]) {
    const line = new THREE.Mesh(new THREE.PlaneGeometry(0.14, 120), lineMat);
    line.rotation.x = -Math.PI / 2;
    line.position.set(sx * 4.4, 0.003, 0);
    line.receiveShadow = true;
    group.add(line);
  }

  // Painted red/white sawtooth kerbs outside track limits (instanced: 2 draw calls total, vivid colour in car reflection probe)
  const kerbRed = new THREE.MeshStandardMaterial({ color: '#c41820', roughness: 0.46, metalness: 0.0 });
  const kerbWhite = new THREE.MeshStandardMaterial({ color: '#e2e4e8', roughness: 0.48, metalness: 0.0 });
  const kerbGeo = new THREE.BoxGeometry(0.95, 0.045, 1.48);
  const redMatrices = [];
  const whiteMatrices = [];
  const dummy = new THREE.Object3D();
  for (const sx of [-1, 1]) {
    for (let i = -32; i <= 32; i++) {
      dummy.position.set(sx * 5.05, 0.015, i * 1.5);
      dummy.rotation.set(0, 0, -sx * 0.04);
      dummy.updateMatrix();
      if (i & 1) redMatrices.push(dummy.matrix.clone());
      else whiteMatrices.push(dummy.matrix.clone());
    }
  }
  const instRed = new THREE.InstancedMesh(kerbGeo, kerbRed, redMatrices.length);
  redMatrices.forEach((m, idx) => instRed.setMatrixAt(idx, m));
  instRed.receiveShadow = true;
  group.add(instRed);

  const instWhite = new THREE.InstancedMesh(kerbGeo, kerbWhite, whiteMatrices.length);
  whiteMatrices.forEach((m, idx) => instWhite.setMatrixAt(idx, m));
  instWhite.receiveShadow = true;
  group.add(instWhite);

  // Subtle painted starting grid box (adds real motorsport scale reference & motion-blur streaks on straight)
  const gridMat = new THREE.MeshStandardMaterial({ color: '#cfd3da', roughness: 0.56, metalness: 0.0 });
  const frontBar = new THREE.Mesh(new THREE.PlaneGeometry(2.35, 0.14), gridMat);
  frontBar.rotation.x = -Math.PI / 2;
  frontBar.position.set(0, 0.004, 3.35);
  frontBar.receiveShadow = true;
  group.add(frontBar);
  for (const sx of [-1, 1]) {
    const sideBar = new THREE.Mesh(new THREE.PlaneGeometry(0.12, 1.15), gridMat);
    sideBar.rotation.x = -Math.PI / 2;
    sideBar.position.set(sx * 1.12, 0.004, 2.82);
    sideBar.receiveShadow = true;
    group.add(sideBar);
  }

  // Pitwall, Armco rail, subtle circuit accent stripe & start-line gantry arch (rich horizontal reflections in probe)
  const wallMat = new THREE.MeshStandardMaterial({ color: '#2b2f36', roughness: 0.65, metalness: 0.15 });
  const railMat = new THREE.MeshStandardMaterial({ color: '#a8b0bc', roughness: 0.30, metalness: 0.80 });
  const stripeMat = new THREE.MeshStandardMaterial({ color: '#c82028', roughness: 0.42, metalness: 0.05 });
  for (const sx of [-1, 1]) {
    const wall = new THREE.Mesh(new THREE.BoxGeometry(0.45, 1.15, 130), wallMat);
    wall.position.set(sx * 8.2, 0.575, 0);
    wall.receiveShadow = true;
    group.add(wall);
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.24, 130), railMat);
    rail.position.set(sx * 7.94, 0.68, 0);
    group.add(rail);
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.16, 130), stripeMat);
    stripe.position.set(sx * 7.95, 1.02, 0);
    group.add(stripe);
  }

  // Start-line overhead gantry at z = +20 m (casts grounded shadow far ahead & adds depth in chase + speed blur shots)
  const gantryMat = new THREE.MeshStandardMaterial({ color: '#1b1f26', roughness: 0.48, metalness: 0.55 });
  for (const sx of [-1, 1]) {
    const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.45, 6.2, 0.65), gantryMat);
    pillar.position.set(sx * 8.4, 3.1, 20);
    pillar.castShadow = true;
    pillar.receiveShadow = true;
    group.add(pillar);
  }
  const beam = new THREE.Mesh(new THREE.BoxGeometry(17.4, 1.15, 0.85), gantryMat);
  beam.position.set(0, 5.7, 20);
  beam.castShadow = true;
  group.add(beam);
  const gantryTrim = new THREE.Mesh(new THREE.BoxGeometry(16.6, 0.14, 0.90), stripeMat);
  gantryTrim.position.set(0, 5.18, 20);
  group.add(gantryTrim);

  scene.add(group);
  return {
    group,
    roadMat,
    setWet(w) {
      const wet = Math.max(0, Math.min(1, Number(w) || 0));
      roadMat.roughness = 0.82 - wet * 0.54;
      roadMat.clearcoat = 0.12 + wet * 0.84;
      roadMat.clearcoatRoughness = 0.32 - wet * 0.27;
      roadMat.envMapIntensity = 0.72 + wet * 0.68;
    },
  };
}

// ---------------------------------------------------------------------------------------------------------
// Role-tagged stand-in wheel & detail assembly (used ONLY when assets/models/parts/car_wheels.glb is absent)
// ---------------------------------------------------------------------------------------------------------
function buildLatheX(profile, seg = 56) {
  const K = profile.length;
  const pos = [], norm = [], uv = [], idx = [];
  for (let i = 0; i <= seg; i++) {
    const u = i / seg;
    const ang = u * Math.PI * 2;
    const ca = Math.cos(ang), sa = Math.sin(ang);
    for (let k = 0; k < K; k++) {
      const [x, r] = profile[k];
      pos.push(x, r * sa, r * ca);
      const km = Math.max(0, k - 1), kp = Math.min(K - 1, k + 1);
      const dx = profile[kp][0] - profile[km][0];
      const dr = profile[kp][1] - profile[km][1];
      let nx = -dr, nr = dx;
      const l = Math.hypot(nx, nr) || 1;
      nx /= l; nr /= l;
      norm.push(nx, nr * sa, nr * ca);
      uv.push(u, k / (K - 1));
    }
  }
  for (let i = 0; i < seg; i++) {
    for (let k = 0; k < K - 1; k++) {
      const a = i * K + k, b = (i + 1) * K + k, c = i * K + k + 1, d = (i + 1) * K + k + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

function buildPlanarDiscGeo(rOuter, rInner, thickness, seg = 64) {
  // Cylinder whose +/-X faces have exact planar [0..1] UVs centered at (0.5, 0.5) for brake_disc.png
  const pos = [], norm = [], uv = [], idx = [];
  const half = thickness * 0.5;
  const addFace = (sign) => {
    const base = pos.length / 3;
    const x = sign * half;
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      // Inner vertex
      pos.push(x, rInner * sa, rInner * ca);
      norm.push(sign, 0, 0);
      uv.push(0.5 + (rInner / rOuter) * 0.48 * ca, 0.5 + (rInner / rOuter) * 0.48 * sa);
      // Outer vertex
      pos.push(x, rOuter * sa, rOuter * ca);
      norm.push(sign, 0, 0);
      uv.push(0.5 + 0.48 * ca, 0.5 + 0.48 * sa);
    }
    for (let i = 0; i < seg; i++) {
      const a = base + i * 2, b = a + 1, c = a + 2, d = a + 3;
      if (sign > 0) idx.push(a, b, c, b, d, c);
      else idx.push(a, c, b, b, c, d);
    }
  };
  addFace(1);
  addFace(-1);
  // Outer edge rim
  const baseE = pos.length / 3;
  for (let i = 0; i <= seg; i++) {
    const a = (i / seg) * Math.PI * 2;
    const ca = Math.cos(a), sa = Math.sin(a);
    pos.push(-half, rOuter * sa, rOuter * ca); norm.push(0, sa, ca); uv.push(0.97, 0.5);
    pos.push(half, rOuter * sa, rOuter * ca); norm.push(0, sa, ca); uv.push(0.97, 0.5);
  }
  for (let i = 0; i < seg; i++) {
    const a = baseE + i * 2, b = a + 1, c = a + 2, d = a + 3;
    idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

function buildRoleWheelAssembly(isFront) {
  const w = isFront ? 0.280 : 0.375;
  const R = isFront ? 0.3525 : 0.3600;
  const h = w * 0.5;
  const Rb = 0.2286;
  const sideH = R - Rb;
  const root = new THREE.Group();
  root.name = isFront ? 'role-wheel-front' : 'role-wheel-rear';

  const tag = (mesh, role) => {
    mesh.material = new THREE.MeshStandardMaterial({ name: role });
    mesh.userData.role = role;
    return mesh;
  };

  // Smooth anatomical racing tyre carcass profile (inner bead -> rounded sidewall -> flat tread -> outer bead)
  const tyreProf = [
    [-h + 0.015, Rb - 0.004],
    [-h + 0.004, Rb + 0.014],
    [-h - 0.004, Rb + sideH * 0.44],
    [-h + 0.006, R - 0.036],
    [-h + 0.022, R - 0.014],
    [-h + 0.052, R - 0.003],
    [-h * 0.45, R],
    [0, R + 0.001],
    [h * 0.45, R],
    [h - 0.052, R - 0.003],
    [h - 0.022, R - 0.014],
    [h - 0.006, R - 0.036],
    [h + 0.004, Rb + sideH * 0.44],
    [h - 0.004, Rb + 0.014],
    [h - 0.015, Rb - 0.004],
  ];
  const tyreMesh = tag(new THREE.Mesh(buildLatheX(tyreProf, 64)), 'tyre');
  tyreMesh.name = 'tyre';
  root.add(tyreMesh);

  // Compound colour band on outer sidewall
  const bandProf = [
    [h + 0.0045, Rb + sideH * 0.36],
    [h + 0.0055, Rb + sideH * 0.42],
    [h + 0.0055, Rb + sideH * 0.55],
    [h + 0.0045, Rb + sideH * 0.61],
  ];
  const bandMesh = tag(new THREE.Mesh(buildLatheX(bandProf, 64)), 'tyre_band');
  bandMesh.name = 'tyre_band';
  root.add(bandMesh);

  // Forged alloy barrel & outer lip + 10 radial spokes
  const rimProf = [
    [h - 0.014, Rb + 0.002],
    [h - 0.004, Rb - 0.004],
    [h - 0.006, Rb - 0.018],
    [h - 0.055, Rb - 0.024],
    [-h + 0.016, Rb - 0.024],
    [-h + 0.014, Rb - 0.004],
  ];
  const rimBarrel = tag(new THREE.Mesh(buildLatheX(rimProf, 48)), 'rim');
  rimBarrel.name = 'rim';
  root.add(rimBarrel);

  const spokeGroup = new THREE.Group();
  const spokeGeo = new THREE.BoxGeometry(0.020, Rb - 0.068, 0.018);
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    const sp = tag(new THREE.Mesh(spokeGeo), 'rim');
    const rMid = 0.062 + (Rb - 0.072) * 0.5;
    sp.position.set(h - 0.052, Math.sin(a) * rMid, Math.cos(a) * rMid);
    sp.rotation.x = -a + Math.PI * 0.5;
    spokeGroup.add(sp);
  }
  root.add(spokeGroup);

  // Center lock nut + hub (metal)
  const nutGeo = new THREE.CylinderGeometry(0.042, 0.052, 0.042, 18);
  nutGeo.rotateZ(Math.PI / 2);
  const nut = tag(new THREE.Mesh(nutGeo), 'metal');
  nut.position.set(h - 0.030, 0, 0);
  root.add(nut);

  // Aero wheel cover (outer carbon ring + center dish leaving cooling gap so glowing brakes show cleanly)
  const coverGroup = new THREE.Group();
  coverGroup.name = 'wheel-cover-group';
  const coverRingGeo = new THREE.RingGeometry(0.145, Rb - 0.018, 48, 1);
  coverRingGeo.rotateY(Math.PI / 2);
  const coverRing = tag(new THREE.Mesh(coverRingGeo), 'wheel_cover');
  coverRing.position.set(h - 0.024, 0, 0);
  coverGroup.add(coverRing);
  const coverHubGeo = new THREE.RingGeometry(0.048, 0.105, 36, 1);
  coverHubGeo.rotateY(Math.PI / 2);
  const coverHub = tag(new THREE.Mesh(coverHubGeo), 'wheel_cover');
  coverHub.position.set(h - 0.022, 0, 0);
  coverGroup.add(coverHub);
  root.add(coverGroup);

  // Ventilated carbon-carbon brake disc (exact planar UV0 for brake_disc.png)
  const disc = tag(new THREE.Mesh(buildPlanarDiscGeo(0.168, 0.068, 0.028, 64)), 'brake_disc');
  disc.name = 'brake_disc';
  disc.position.set(h - 0.095, 0, 0);
  root.add(disc);

  // Inner brake bell (metal)
  const bellGeo = new THREE.CylinderGeometry(0.076, 0.082, 0.060, 28);
  bellGeo.rotateZ(Math.PI / 2);
  const bell = tag(new THREE.Mesh(bellGeo), 'metal');
  bell.position.set(h - 0.108, 0, 0);
  root.add(bell);

  // 6-piston billet brake caliper mounted low-rear (real F1 low-CG layout)
  const calGroup = new THREE.Group();
  const calBody = tag(new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.072, 0.145)), 'caliper');
  calBody.position.set(h - 0.095, -0.102, -0.092);
  calBody.rotation.x = 0.62;
  calGroup.add(calBody);
  root.add(calGroup);

  return { root, coverGroup };
}

function buildRearHardwareExtras() {
  const g = new THREE.Group();
  g.name = 'standin-rear-details';
  const tag = (mesh, role) => {
    mesh.material = new THREE.MeshStandardMaterial({ name: role });
    mesh.userData.role = role;
    return mesh;
  };
  // Rain / harvest LED cluster at f1.py rain_light (0, 0.34, -2.40)
  const bezel = tag(new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.095, 0.026)), 'carbon_matte');
  bezel.position.set(0, 0.34, -2.39);
  g.add(bezel);
  const lens = tag(new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.078, 0.012)), 'light_rain');
  lens.position.set(0, 0.34, -2.406);
  g.add(lens);

  // Titanium exhaust tailpipe + crinkled gold thermal heat shield foil around rear crash structure
  const pipeGeo = new THREE.CylinderGeometry(0.044, 0.048, 0.24, 24, 1, true);
  pipeGeo.rotateX(Math.PI / 2);
  const pipe = tag(new THREE.Mesh(pipeGeo), 'titanium');
  pipe.position.set(0, 0.445, -2.28);
  g.add(pipe);

  const foilGeo = new THREE.CylinderGeometry(0.072, 0.078, 0.20, 20, 1, true, -Math.PI * 0.45, Math.PI * 0.9);
  foilGeo.rotateX(Math.PI / 2);
  const foil = tag(new THREE.Mesh(foilGeo), 'gold');
  foil.position.set(0, 0.445, -2.22);
  g.add(foil);

  // Exposed lacquered carbon rear wing endplates accent strakes + matte carbon floor edge
  const strakeGeo = new THREE.BoxGeometry(0.018, 0.14, 0.46);
  for (const sx of [-1, 1]) {
    const st = tag(new THREE.Mesh(strakeGeo), 'carbon');
    st.position.set(sx * 0.495, 0.74, -2.14);
    g.add(st);
  }
  return g;
}

// ---------------------------------------------------------------------------------------------------------
// Asset detection helpers (GLB parts + HDR sky)
// ---------------------------------------------------------------------------------------------------------
async function urlExists(url) {
  try {
    const res = await fetch(url, { method: 'HEAD' });
    return res.ok;
  } catch {
    return false;
  }
}

function wireGlbWheelCoversAndBrakes(root, coverGroups) {
  let hasBrakeDisc = false;
  const rimNodes = [];
  root.traverse((o) => {
    if (!o.isMesh) return;
    const nm = String(o.name || '').toLowerCase();
    const mn = String((o.material && o.material.name) || '').toLowerCase();
    if (nm.includes('wheelcover') || nm.includes('wheel_cover') || mn === 'wheel_cover') {
      coverGroups.push(o);
    }
    if (nm.includes('brake') || mn === 'brake_disc') {
      hasBrakeDisc = true;
    }
    if (nm.startsWith('rim_') || mn === 'rim') {
      rimNodes.push(o);
    }
  });
  if (!hasBrakeDisc && rimNodes.length > 0) {
    const tag = (mesh, role) => {
      mesh.material = new THREE.MeshStandardMaterial({ name: role });
      mesh.userData.role = role;
      return mesh;
    };
    const discGeo = buildPlanarDiscGeo(0.172, 0.068, 0.028, 64);
    const bellGeo = new THREE.CylinderGeometry(0.078, 0.084, 0.056, 28);
    bellGeo.rotateZ(Math.PI / 2);
    // Curved 6-piston monoblock caliper arc hugging the lower-rear rotor edge (real F1 low-CG mount)
    const calShape = new THREE.Shape();
    const a0 = -2.62, a1 = -1.68, rIn = 0.116, rOut = 0.184, steps = 14;
    for (let i = 0; i <= steps; i++) {
      const a = a0 + (a1 - a0) * (i / steps);
      const px = Math.cos(a) * rOut, py = Math.sin(a) * rOut;
      if (i === 0) calShape.moveTo(px, py); else calShape.lineTo(px, py);
    }
    for (let i = steps; i >= 0; i--) {
      const a = a0 + (a1 - a0) * (i / steps);
      calShape.lineTo(Math.cos(a) * rIn, Math.sin(a) * rIn);
    }
    calShape.closePath();
    const calGeo = new THREE.ExtrudeGeometry(calShape, {
      depth: 0.052, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.006, bevelSegments: 3,
    });
    calGeo.translate(0, 0, -0.026);
    calGeo.rotateY(Math.PI / 2);
    for (const rim of rimNodes) {
      const parent = rim.parent || root;
      const nm = String(rim.name || '').toUpperCase();
      const sgn = nm.endsWith('_FR') || nm.endsWith('_RR') ? -1 : 1;
      const asm = new THREE.Group();
      asm.name = 'temp-brake-' + rim.name;
      const disc = tag(new THREE.Mesh(discGeo), 'brake_disc');
      disc.name = 'brake_disc';
      disc.position.set(sgn * 0.020, 0, 0);
      asm.add(disc);
      const bell = tag(new THREE.Mesh(bellGeo), 'metal');
      bell.position.set(sgn * 0.008, 0, 0);
      asm.add(bell);
      const cal = tag(new THREE.Mesh(calGeo), 'caliper');
      cal.name = 'caliper';
      cal.position.set(sgn * 0.020, 0, 0);
      asm.add(cal);
      parent.add(asm);
    }
  }
}

async function loadCarModel(teamSpec, quality) {
  const gltfLoader = new GLTFLoader();
  const loadGlb = url => new Promise((res, rej) => gltfLoader.load(url, res, undefined, rej));

  // 1. Complete car GLB if present
  if (await urlExists('../assets/models/f1car.glb')) {
    const gltf = await loadGlb('../assets/models/f1car.glb');
    const root = new THREE.Group();
    root.name = 'glb-f1car';
    root.add(gltf.scene);
    const coverGroups = [];
    wireGlbWheelCoversAndBrakes(root, coverGroups);
    return { mode: 'glb-full', root, liveryMap: null, coverGroups, standinCar: null };
  }

  // 2. Partial GLB parts if any exist (body, aero, wheels, cockpit, controls, driver)
  const partFiles = ['car_body.glb', 'car_aero.glb', 'car_wheels.glb', 'cockpit.glb', 'steering_wheel.glb', 'driver_lod1.glb'];
  const loadedParts = [];
  let hasWheels = false;
  for (const f of partFiles) {
    const url = '../assets/models/parts/' + f;
    if (await urlExists(url)) {
      const gltf = await loadGlb(url);
      gltf.scene.name = f.replace('.glb', '');
      loadedParts.push(gltf.scene);
      if (f === 'car_wheels.glb') hasWheels = true;
    }
  }
  if (loadedParts.length > 0) {
    const root = new THREE.Group();
    root.name = 'glb-parts';
    for (const p of loadedParts) root.add(p);
    const coverGroups = [];
    if (!hasWheels) {
      // Mount temporary role-tagged wheels + ventilated brakes until car_wheels.glb arrives
      const wheelCoords = [
        [true, 0.810, 0.3525, 1.7, 1],
        [true, -0.810, 0.3525, 1.7, -1],
        [false, 0.7625, 0.3600, -1.7, 1],
        [false, -0.7625, 0.3600, -1.7, -1],
      ];
      for (const [isFront, x, y, z, sgn] of wheelCoords) {
        const wAsm = buildRoleWheelAssembly(isFront);
        wAsm.root.position.set(x, y, z);
        if (sgn < 0) wAsm.root.rotation.y = Math.PI;
        root.add(wAsm.root);
        coverGroups.push(wAsm.coverGroup);
      }
      root.add(buildRearHardwareExtras());
    } else {
      wireGlbWheelCoversAndBrakes(root, coverGroups);
    }
    return { mode: 'glb-parts:' + loadedParts.map(p => p.name).join('+'), root, liveryMap: null, coverGroups, standinCar: null };
  }

  // 3. Stand-in fallback using js/car.js + role-tagged wheel/brake assemblies
  await preloadCarAssets();
  const teamObj = teamById[teamSpec.id] || {
    id: teamSpec.id, name: teamSpec.id, short: teamSpec.id,
    color: teamSpec.color, color2: teamSpec.color2,
    livery: { base: teamSpec.color, secondary: teamSpec.color2, accent: teamSpec.accent, finish: teamSpec.finish },
    drivers: [],
  };
  const standin = createCar({ teamId: teamObj.id, driverId: teamSpec.driver, team: teamObj, quality, hero: true });
  await standin.ready;

  // Grab the team's sRGB livery atlas from the stand-in material (for testing primary livery texture path!)
  const origMat = standin.liveryMaterial('physical');
  const liveryMap = origMat && origMat.map ? origMat.map : null;

  // Hide stand-in's single-atlas wheels and attach role-tagged wheel + brake assemblies at f1.py hard points
  const lod0 = standin.group.getObjectByName('lod0');
  if (lod0) lod0.visible = false;
  const coverGroups = [];
  const wheelCoords = [
    [true, 0.810, 0.3525, 1.7, 1],
    [true, -0.810, 0.3525, 1.7, -1],
    [false, 0.7625, 0.3600, -1.7, 1],
    [false, -0.7625, 0.3600, -1.7, -1],
  ];
  for (const [isFront, x, y, z, sgn] of wheelCoords) {
    const wAsm = buildRoleWheelAssembly(isFront);
    wAsm.root.position.set(x, y, z);
    if (sgn < 0) wAsm.root.rotation.y = Math.PI;
    standin.group.add(wAsm.root);
    coverGroups.push(wAsm.coverGroup);
  }
  standin.group.add(buildRearHardwareExtras());

  // Tag helmet shell & visor on stand-in helmet so materials.js upgrades them too
  const helm = standin.helmet && standin.helmet();
  if (helm) {
    helm.traverse(o => {
      if (!o.isMesh) return;
      const nm = String(o.name || (o.material && o.material.name) || '').toLowerCase();
      if (nm.includes('visor')) o.userData.role = 'visor';
      else if (nm.includes('shell') || nm.includes('helmet')) o.userData.role = 'helmet';
    });
  }

  return { mode: 'standin', root: standin.group, liveryMap, coverGroups, standinCar: standin };
}

// ---------------------------------------------------------------------------------------------------------
// Bootstrap
// ---------------------------------------------------------------------------------------------------------
async function main() {
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
  const pr = Math.min(window.devicePixelRatio || 1, 2);
  renderer.setPixelRatio(pr);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 1.02;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  document.body.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(56, window.innerWidth / window.innerHeight, 0.08, 1200);
  camera.position.set(0, 1.38, -5.3);
  camera.lookAt(0, 0.78, 3.2);

  // Sun matching assets/sky/partly_cloudy.json (elevation 36 deg, azimuth 45 deg -> front-left 3/4 key)
  const sunDir = new THREE.Vector3(0.572061, 0.587785, 0.572061).normalize();
  const sun = new THREE.DirectionalLight(new THREE.Color(1.0, 0.876, 0.701), 3.4);
  sun.position.copy(sunDir).multiplyScalar(72);
  sun.castShadow = true;
  scene.add(sun);

  const hemi = new THREE.HemisphereLight(new THREE.Color(0.62, 0.76, 0.98), new THREE.Color(0.11, 0.11, 0.12), 0.25);
  scene.add(hemi);

  // Environment: prefer real js/drive/look/sky.js (partly_cloudy HDR + 4K sky dome), else raw HDR / procedural sky
  let skyMod = null;
  let skyObj = null;
  let skyTex = null;
  let envRT = null;
  let pmrem = null;
  let isProceduralSky = false;
  try {
    skyMod = await import('../js/drive/look/sky.js');
    if (skyMod && skyMod.createSky) {
      skyObj = await skyMod.createSky({ renderer, scene, quality: initQuality, preset: params.get('sky') || 'partly_cloudy' });
      if (skyObj && skyObj.sun) {
        if (skyObj.sun.direction) {
          sunDir.copy(skyObj.sun.direction).normalize();
          sun.position.copy(sunDir).multiplyScalar(72);
        }
        if (skyObj.sun.color) sun.color.copy(skyObj.sun.color);
        if (skyObj.sun.intensity != null) sun.intensity = skyObj.sun.intensity;
      }
      if (skyObj && skyObj.exposure != null) renderer.toneMappingExposure = skyObj.exposure;
      if (skyObj && skyObj.fog && skyObj.fog.color) {
        scene.fog = new THREE.FogExp2(skyObj.fog.color.clone(), skyObj.fog.density || 0.00025);
      } else {
        scene.fog = new THREE.FogExp2(new THREE.Color(0.45, 0.52, 0.58), 0.00025);
      }
    }
  } catch (e) {
    console.warn('[look] sky.js unavailable, using fallback sky:', e);
    skyObj = null;
  }

  if (!skyObj) {
    pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();
    skyTex = createProceduralHdrSky(sunDir);
    isProceduralSky = true;
    envRT = pmrem.fromEquirectangular(skyTex);
    scene.environment = envRT.texture;
    scene.background = skyTex;
    scene.backgroundBlurriness = 0.0;
    scene.fog = new THREE.FogExp2(new THREE.Color(0.66, 0.74, 0.82), 0.00045);
  }

  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const stage = buildTrackStage(scene, aniso);

  // Texel-snapped moving sun shadow + anatomical car contact AO
  const sunShadow = createSunShadow({ renderer, scene, sun, quality: initQuality, frustumSize: 90 });

  // Car look system
  const carLook = createCarLook({ renderer, quality: initQuality, anisotropy: aniso });
  await carLook.ready;

  // Optional livery.js module for real team sponsor liveries via uv2
  let liveryMod = null;
  try {
    liveryMod = await import('../js/drive/look/livery.js');
  } catch (e) {
    liveryMod = null;
  }

  // Load car (GLB parts when present, else stand-in)
  let currentTeamKey = 'ferrari';
  let currentTeam = Object.assign({}, TEAM_PRESETS[currentTeamKey]);
  const carAsset = await loadCarModel(currentTeam, initQuality);
  scene.add(carAsset.root);

  // Attach shared anatomical contact AO under the car (stays out of car shadow casting)
  const contactShadowMesh = sunShadow.addContactShadow(carAsset.root, { yOffset: 0.007 });
  if (contactShadowMesh) contactShadowMesh.name = 'contact-shadow';

  // Prepare uv2 livery coordinates on GLB meshes when livery.js is present
  if (liveryMod && liveryMod.prepareLiveryGeometry && carAsset.mode !== 'standin') {
    try {
      liveryMod.prepareLiveryGeometry(carAsset.root);
    } catch (e) {
      console.warn('[look] prepareLiveryGeometry skipped:', e);
    }
  }

  function resolveLiveryTex(teamKey) {
    if (carAsset.mode === 'standin') return carAsset.liveryMap || null;
    if (!liveryMod || !liveryMod.liveryFor) return null;
    const preset = TEAM_PRESETS[teamKey] || currentTeam;
    const seasonTeam = teamById[preset.id] || {
      id: preset.id,
      name: preset.id,
      color: preset.color,
      color2: preset.color2,
      accent: preset.accent,
    };
    const res = liveryMod.liveryFor(seasonTeam, { number: 16, driver: preset.driver, anisotropy: aniso });
    return res && res.map ? res.map : null;
  }

  // Optional baked AO if assets/textures/car/body_ao.png exists (only auto-apply on unified f1car.glb)
  let aoTex = null;
  if (await urlExists('../assets/textures/car/body_ao.png')) {
    aoTex = await new Promise(res => new THREE.TextureLoader().load('../assets/textures/car/body_ao.png', res));
    aoTex.flipY = false;
    aoTex.channel = 1;
    aoTex.colorSpace = THREE.NoColorSpace;
  }

  let useLiveryMap = false;
  let useAo = carAsset.mode === 'glb-full' && !!aoTex;
  const applied = carLook.apply(carAsset.root, {
    team: currentTeam,
    number: 16,
    liveryMap: useLiveryMap ? resolveLiveryTex(currentTeamKey) : null,
    ao: useAo ? aoTex : null,
    finish: currentTeam.finish,
  });

  // Live player-car reflection probe (cubemap -> sky blend -> PMREM; 1 face/frame, zero per-frame alloc)
  const carProbe = createCarProbe({
    renderer,
    scene,
    quality: initQuality,
    sky: skyObj,
    skyEnvMap: envRT ? envRT.texture : null,
    skyEquirect: skyTex,
  });

  // HDR post-processing pipeline (MSAA HDR, half-res GTAO, threshold-free bloom, flare, speed blur, AgX/ACES, SMAA, CAS, dither)
  const post = createPostFX(renderer, {
    quality: initQuality,
    samples: 4,
    toneMapping: params.get('tonemap') || 'agx',
  });
  post.setSize(window.innerWidth, window.innerHeight, pr);

  // Hitch-free upfront program precompile across car materials + post passes
  carLook.precompile(renderer, scene, camera);
  post.precompile();

  // Warm up sun shadow + all 6 probe faces so frame 0 reflects track, kerbs, pitwall & sky cleanly
  sunShadow.update(carAsset.root.position);
  carProbe.warmup(camera, carAsset.root);

  // Initial state: subtle dampness on tarmac, crisp dry car unless toggled
  const devState = {
    quality: initQuality,
    team: currentTeamKey,
    finish: currentTeam.finish,
    livery: useLiveryMap,
    wet: 0.0,
    rain: 0.0,
    tarmacWet: 0.35,
    brake: 0.0,
    compound: 'S',
    rainLight: false,
    speed: 0,
    exposure: 1.02,
    wheelCover: true,
    sunAzimuth: 45,
    sunElevation: 36,
    toneMapping: params.get('tonemap') || 'agx',
    probe: true,
    shadows: true,
    contactShadow: true,
  };
  stage.setWet(devState.tarmacWet);
  carLook.setCompound(devState.compound);

  // Render function + frame-time stats ring buffer
  const frameTimes = [];
  let lastT = performance.now();
  let lastCalls = 0, lastPostCalls = 0, lastTris = 0;

  function renderOnce(dt = 0) {
    if (skyObj && skyObj.update) skyObj.update(dt, camera);
    carLook.update(dt, { speed: devState.speed, wet: devState.wet, rain: devState.rain });
    sunShadow.update(carAsset.root.position);
    carProbe.update(camera, carAsset.root);
    post.setSpeed(devState.speed);
    post.setWet(devState.wet);
    post.setSunFromDirection(sunDir, camera, sun.color);

    const t0 = performance.now();
    post.render(scene, camera);
    const t1 = performance.now();
    lastCalls = post.lastCalls;
    lastPostCalls = post.postCalls;
    lastTris = post.lastTris;
    frameTimes.push(t1 - t0);
    if (frameTimes.length > 30) frameTimes.shift();
  }

  let rafPaused = false;
  function animate(now) {
    if (!rafPaused) {
      const dt = Math.min(0.05, Math.max(0, (now - lastT) * 0.001));
      lastT = now;
      renderOnce(dt);
    }
    requestAnimationFrame(animate);
  }

  window.addEventListener('resize', () => {
    const curPr = Math.min(window.devicePixelRatio || 1, 2);
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(curPr);
    renderer.setSize(window.innerWidth, window.innerHeight);
    post.setSize(window.innerWidth, window.innerHeight, curPr);
    renderOnce(0);
  });

  function applySunAngles() {
    const az = devState.sunAzimuth * Math.PI / 180;
    const el = devState.sunElevation * Math.PI / 180;
    sunDir.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).normalize();
    sunShadow.setSunDirection(sunDir);
    if (isProceduralSky && pmrem) {
      const nextSky = createProceduralHdrSky(sunDir);
      const nextEnv = pmrem.fromEquirectangular(nextSky);
      const oldSky = skyTex;
      const oldEnv = envRT;
      skyTex = nextSky;
      envRT = nextEnv;
      scene.environment = envRT.texture;
      scene.background = skyTex;
      carProbe.setSkyEnvMap(envRT.texture, skyTex);
      carProbe.warmup(camera, carAsset.root);
      oldSky.dispose();
      oldEnv.dispose();
    }
    post.setSunFromDirection(sunDir, camera, sun.color);
  }

  // GPU-flushed benchmark helper (measures exact frame time & calls across 3 tiers and every post/probe/shadow pass)
  function runBenchmark(frames = 10) {
    rafPaused = true;
    const gl = renderer.getContext();

    // Save current state so captures after benchmark are completely unaffected
    const savedState = { ...devState };
    const savedPost = post.info();

    const measure = (label, setupFn) => {
      setupFn();
      // 6 warmup frames (1 full cubemap cycle + pipeline stabilization) before timing
      for (let i = 0; i < 6; i++) renderOnce(0.016);
      gl.finish();
      // Measure 3 blocks of 6 frames (exact cubemap face cycle) and take the median to filter GPU scheduling spikes
      const blockFrames = Math.max(6, Math.round(frames / 6) * 6);
      const samples = [];
      let callsAcc = 0, postCallsAcc = 0, trisAcc = 0;
      for (let b = 0; b < 3; b++) {
        gl.finish();
        const t0 = performance.now();
        for (let i = 0; i < blockFrames; i++) {
          renderOnce(0.016);
          if (b === 0) {
            callsAcc += lastCalls;
            postCallsAcc += lastPostCalls;
            trisAcc += lastTris;
          }
        }
        gl.finish();
        samples.push((performance.now() - t0) / blockFrames);
      }
      samples.sort((a, b) => a - b);
      const avgMs = samples[1];
      return {
        label,
        avgMs: +(avgMs.toFixed(2)),
        fps: +(1000 / Math.max(avgMs, 0.05)).toFixed(1),
        sceneCalls: Math.round(callsAcc / blockFrames),
        postCalls: Math.round(postCallsAcc / blockFrames),
        totalCalls: Math.round((callsAcc + postCallsAcc) / blockFrames),
        tris: Math.round(trisAcc / blockFrames),
        renderSize: post.info().renderSize,
      };
    };

    const setAllHigh = () => {
      devState.speed = 0;
      carLook.setQuality('high');
      sunShadow.setQuality('high');
      sunShadow.setEnabled(true);
      carProbe.setQuality('high');
      carProbe.setEnabled(true);
      post.setQuality('high');
      post.setBypass(false);
    };

    const tiers = [
      measure('tier_high', () => { setAllHigh(); }),
      measure('tier_med', () => {
        devState.speed = 0;
        carLook.setQuality('med');
        sunShadow.setQuality('med');
        sunShadow.setEnabled(true);
        carProbe.setQuality('med');
        carProbe.setEnabled(true);
        post.setQuality('med');
        post.setBypass(false);
      }),
      measure('tier_low', () => {
        devState.speed = 0;
        carLook.setQuality('low');
        sunShadow.setQuality('low');
        sunShadow.setEnabled(true);
        carProbe.setQuality('low');
        carProbe.setEnabled(false);
        post.setQuality('low');
        post.setBypass(false);
      }),
    ];

    const passes = [
      measure('high_all_on', () => { setAllHigh(); }),
      measure('high_speed_blur_320kph', () => { setAllHigh(); devState.speed = 89; }),
      measure('off_probe', () => { setAllHigh(); carProbe.setEnabled(false); }),
      measure('off_shadows', () => { setAllHigh(); sunShadow.setEnabled(false); }),
      measure('off_msaa', () => { setAllHigh(); post.setMsaa(false); }),
      measure('off_gtao', () => { setAllHigh(); post.setGtao(false); }),
      measure('off_bloom', () => { setAllHigh(); post.setBloom(false); }),
      measure('off_lens_flare', () => { setAllHigh(); post.setLensFlare(false); }),
      measure('off_smaa', () => { setAllHigh(); post.setSmaa(false); }),
      measure('off_sharpen', () => { setAllHigh(); post.setSharpen(false); }),
      measure('off_grade', () => { setAllHigh(); post.setGrade(false); }),
      measure('scale_085', () => { setAllHigh(); post.setRenderScale(0.85); }),
      measure('post_bypass_raw', () => { setAllHigh(); post.setBypass(true); }),
    ];

    const baseMs = passes[0].avgMs;
    for (const p of passes) {
      p.deltaMs = +(p.avgMs - baseMs).toFixed(2);
    }

    // Restore saved state cleanly
    carLook.setQuality(savedState.quality);
    sunShadow.setQuality(savedState.quality);
    sunShadow.setEnabled(savedState.shadows);
    carProbe.setQuality(savedState.quality);
    carProbe.setEnabled(savedState.probe);
    post.setQuality(savedPost.tier);
    post.setToneMapping(savedPost.toneMapping);
    post.setBypass(false);
    devState.speed = savedState.speed;
    renderOnce(0);
    rafPaused = false;

    return { size: [window.innerWidth, window.innerHeight], framesPerConfig: frames, tiers, passes };
  }

  window.__dev = {
    cam(pos, look, fov = 56) {
      if (Array.isArray(pos)) camera.position.set(pos[0], pos[1], pos[2]);
      if (fov != null && camera.fov !== fov) {
        camera.fov = fov;
        camera.updateProjectionMatrix();
      }
      if (Array.isArray(look)) camera.lookAt(look[0], look[1], look[2]);
      camera.updateMatrixWorld(true);
      renderOnce(0);
    },
    set(name, value) {
      devState[name] = value;
      switch (name) {
        case 'team': {
          const key = typeof value === 'string' ? value : (value && value.id) || currentTeamKey;
          const preset = typeof value === 'string' ? TEAM_PRESETS[value] : value;
          if (preset) {
            currentTeamKey = key;
            currentTeam = Object.assign({}, currentTeam, preset);
            devState.finish = currentTeam.finish || devState.finish;
            applied.setTeam(currentTeam);
            if (currentTeam.finish) applied.setFinish(currentTeam.finish);
            if (useLiveryMap) applied.setLivery(resolveLiveryTex(currentTeamKey), false);
          }
          break;
        }
        case 'finish':
          applied.setFinish(value);
          break;
        case 'livery': {
          const want = !!value;
          const tex = want ? resolveLiveryTex(currentTeamKey) : null;
          useLiveryMap = !!tex;
          devState.livery = useLiveryMap;
          applied.setLivery(tex, false);
          break;
        }
        case 'wet':
          carLook.setWet(value);
          post.setWet(value);
          stage.setWet(Math.max(devState.tarmacWet, Number(value) || 0));
          break;
        case 'rain':
          carLook.setRain(value);
          break;
        case 'tarmacWet':
          stage.setWet(value);
          break;
        case 'brake':
          carLook.setBrake(value);
          break;
        case 'compound':
          carLook.setCompound(value);
          break;
        case 'rainLight':
          carLook.setRainLight(!!value);
          break;
        case 'speed':
          devState.speed = Number(value) || 0;
          post.setSpeed(devState.speed);
          break;
        case 'quality':
          carLook.setQuality(value);
          sunShadow.setQuality(value);
          carProbe.setQuality(value);
          post.setQuality(value);
          break;
        case 'exposure':
          renderer.toneMappingExposure = Number(value) || 1.0;
          break;
        case 'wheelCover':
          for (const g of carAsset.coverGroups) g.visible = !!value;
          break;
        case 'sunAzimuth':
        case 'sunElevation':
          applySunAngles();
          break;
        case 'flake':
          carLook.setFlake(!!value);
          break;
        case 'orangePeel':
          carLook.setOrangePeel(!!value);
          break;
        case 'probe':
          carProbe.setEnabled(!!value);
          if (value) carProbe.warmup(camera, carAsset.root);
          break;
        case 'shadows':
          sunShadow.setEnabled(!!value);
          break;
        case 'contactShadow':
          sunShadow.setContactEnabled(!!value);
          break;
        case 'shadowFrustum':
          sunShadow.setFrustumSize(Number(value) || 90);
          break;
        case 'toneMapping':
          post.setToneMapping(value);
          break;
        case 'renderScale':
          post.setRenderScale(value);
          break;
        case 'msaa':
          post.setMsaa(!!value);
          break;
        case 'gtao':
          post.setGtao(!!value);
          break;
        case 'bloom':
          post.setBloom(!!value);
          break;
        case 'lensFlare':
          post.setLensFlare(!!value);
          break;
        case 'speedBlur':
          post.setSpeedBlur(!!value);
          break;
        case 'smaa':
          post.setSmaa(!!value);
          break;
        case 'sharpen':
          post.setSharpen(!!value);
          break;
        case 'grade':
          post.setGrade(!!value);
          break;
        case 'drops':
          post.setDrops(Number(value) || 0);
          break;
        case 'postBypass':
          post.setBypass(!!value);
          break;
        default:
          break;
      }
      renderOnce(0);
    },
    benchmark(frames = 10) {
      return runBenchmark(frames);
    },
    state() {
      return Object.assign({ mode: carAsset.mode }, devState);
    },
  };

  window.__stats = () => {
    const avgMs = frameTimes.length
      ? frameTimes.reduce((a, b) => a + b, 0) / frameTimes.length
      : 0;
    const programs = renderer.info.programs ? renderer.info.programs.length : 0;
    return {
      fps: avgMs > 0 ? Math.round((1000 / Math.max(avgMs, 0.1)) * 10) / 10 : 60,
      renderMs: Math.round(avgMs * 100) / 100,
      calls: lastCalls,
      postCalls: lastPostCalls,
      totalCalls: lastCalls + lastPostCalls,
      tris: lastTris,
      programs,
      mode: carAsset.mode,
      quality: devState.quality,
      probe: carProbe.info(),
      shadows: sunShadow.info(),
      post: post.info(),
      materials: carLook.getStats(),
    };
  };

  // Allow auxiliary post textures (LUT, blue noise, lens dirt) to finish loading before ready
  await new Promise(r => setTimeout(r, 200));

  // Warm up 3 frames before signalling ready
  renderOnce(0);
  renderOnce(0.016);
  renderOnce(0.016);
  requestAnimationFrame(animate);
  window.__ready = true;
}

main().catch(err => {
  console.error('[look] init failed:', err);
  window.__ready = false;
});
