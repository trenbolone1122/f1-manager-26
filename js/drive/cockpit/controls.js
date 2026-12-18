// F1 cockpit controls loader: loads the Blender-built cockpit_controls.glb (CAR FRAME),
// swaps material roles to the game's PBR shaders, consolidates static + discrete-animated geometry
// into one draw call per material role, drives all 3 marshalling LEDs via a single 4x1 DataTexture mesh,
// updates the live secondary marshalling display, and animates the steering column, U-joint shaft,
// mechanical brake bias lever, and deep-footwell brake/throttle pedals.
//
// Car frame: +X = driver's left, +Y = up, +Z = forward (metres).
//
// export async function buildControls({ mats, quality })
//   -> { group, update(dt, s), setMarshal(state), setBias(pct), tris, dispose }

import * as THREE from 'three';
import { loadGLB, loadTextureAsync } from '../perf/loaders.js';
import { brakePercent } from './instruments.js';
import { normalizeMetricUVs, prepHardwareGeo } from './wheel-detail.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const STEER_RATIO = 7.2;
const WHEEL_MAX = 2.45;
const GLB_URL = new URL('../../../assets/models/parts/cockpit_controls.glb', import.meta.url).href;
const PRINT_URL_HIGH = new URL('../../../assets/textures/controls/cockpit_print.png', import.meta.url).href;
const PRINT_URL_LOW  = new URL('../../../assets/textures/controls/cockpit_print_1024.png', import.meta.url).href;

const LED_COUNT = 3;
const LED_TEX_W = 4;

const BUTTON_HEX = {
  button_red:    0xb81d18,
  button_green:  0x168f3c,
  button_blue:   0x1956b8,
  button_yellow: 0xd4a612,
  button_white:  0xd2d6dc,
  button_orange: 0xcf5612,
  button_purple: 0x6e28b5,
  button_black:  0x15171c,
};

function buildRoleMaterials(mats, embeddedDecalMap, ledTex) {
  const owned = [];
  const track = (m) => { owned.push(m); return m; };

  const metalSrc = mats?.metal;
  const cloneMetal = (hex, roughness, metalness = 0.92, bumpScale = 0.0005, env = 1.18) => {
    const m = metalSrc ? metalSrc.clone() : new THREE.MeshStandardMaterial();
    m.vertexColors = false;
    m.color.setHex(hex);
    m.metalness = metalness;
    m.roughness = roughness;
    m.envMapIntensity = env;
    if (m.bumpMap) m.bumpScale = bumpScale;
    return track(m);
  };

  // NOTE: mats.metal carries a ~0.32 brushed roughnessMap, so roughness multiplies that map
  const metal      = cloneMetal(0xc4cad4, 0.74, 0.94, 0.0004, 1.24);
  const metal_dark = cloneMetal(0x262b33, 0.88, 0.86, 0.0005, 1.05);
  const gold       = cloneMetal(0xc9962c, 0.72, 0.95, 0.0003, 1.30);
  const anodRed    = cloneMetal(0xb51822, 0.76, 0.88, 0.0003, 1.20);
  const knurlSrc   = mats?.knurl;
  const knurl = (() => {
    const m = knurlSrc ? knurlSrc.clone() : new THREE.MeshStandardMaterial();
    m.vertexColors = false;
    m.color.setHex(0x555c68);
    m.metalness = 0.90;
    m.roughness = 0.82;
    m.envMapIntensity = 1.15;
    if (m.normalScale) m.normalScale = new THREE.Vector2(1.5, 1.5);
    return track(m);
  })();

  const carbon = mats?.carbon
    ? (() => {
        const m = mats.carbon.clone();
        m.color.setHex(0x363a42);
        m.roughness = 0.86;
        m.clearcoat = 0.28;
        m.clearcoatRoughness = 0.26;
        m.envMapIntensity = 0.70;
        if (m.normalScale) m.normalScale = new THREE.Vector2(1.3, 1.3);
        return track(m);
      })()
    : track(new THREE.MeshPhysicalMaterial({ color: 0x202328, roughness: 0.36, clearcoat: 0.28 }));

  const carbon_matte = mats?.carbonMatte
    ? (() => {
        const m = mats.carbonMatte.clone();
        m.color.setHex(0x24272e);
        m.roughness = 0.94;
        m.envMapIntensity = 0.56;
        if (m.normalScale) m.normalScale = new THREE.Vector2(1.15, 1.15);
        return track(m);
      })()
    : track(new THREE.MeshStandardMaterial({ color: 0x1d2026, roughness: 0.64 }));

  const rubber = mats?.rubber
    ? (() => {
        const m = mats.rubber.clone();
        m.color.setHex(0x1d1f24);
        m.roughness = 0.92;
        m.envMapIntensity = 0.45;
        return track(m);
      })()
    : track(new THREE.MeshStandardMaterial({ color: 0x1b1d22, roughness: 0.90 }));

  const plastic = mats?.plastic
    ? (() => {
        const m = mats.plastic.clone();
        m.color.setHex(0x1d2026);
        m.roughness = 0.60;
        m.envMapIntensity = 0.52;
        return track(m);
      })()
    : track(new THREE.MeshStandardMaterial({ color: 0x1d2026, roughness: 0.58 }));

  const button_vcol = track(new THREE.MeshPhysicalMaterial({
    name: 'ck-ctrl-btn-vcol',
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.56,
    metalness: 0.04,
    clearcoat: 0.08,
    clearcoatRoughness: 0.36,
    normalMap: mats?.plastic?.normalMap || null,
    normalScale: new THREE.Vector2(0.24, 0.24),
    envMapIntensity: 0.65,
  }));

  const led_merged = track(new THREE.MeshPhysicalMaterial({
    name: 'ck-ctrl-marshal-leds',
    color: 0x090c10,
    emissive: 0xffffff,
    emissiveMap: ledTex,
    emissiveIntensity: 2.3,
    roughness: 0.12,
    metalness: 0.0,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    envMapIntensity: 0.80,
  }));

  const glass = track(new THREE.MeshPhysicalMaterial({
    color: 0x050a14,
    roughness: 0.04,
    metalness: 0.0,
    transparent: true,
    opacity: 0.08,
    reflectivity: 0.70,
    clearcoat: 0.95,
    clearcoatRoughness: 0.03,
    depthWrite: false,
    envMapIntensity: 0.70,
  }));

  const decal = track(new THREE.MeshStandardMaterial({
    map: embeddedDecalMap || null,
    color: 0xffffff,
    roughness: 0.36,
    metalness: 0.04,
    transparent: true,
    alphaTest: 0.08,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  }));

  return {
    owned,
    roles: {
      carbon,
      carbon_matte,
      rubber,
      plastic,
      metal,
      metal_dark,
      knurl,
      gold,
      anodised_red: anodRed,
      button_vcol,
      led_merged,
      glass,
      decal,
    },
  };
}

function createMarshalCanvas(anisotropy) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const g = c.getContext('2d');
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  let lastKey = '';

  function draw({ mode = 'TRACK CLEAR', label = 'GREEN', sub = 'ERS 78%  •  BBAL 56.5', accent = '#22e85c', bg = '#06140b' } = {}) {
    const key = `${mode}|${label}|${sub}|${accent}|${bg}`;
    if (key === lastKey) return;
    lastKey = key;

    g.fillStyle = bg;
    g.fillRect(0, 0, 256, 128);

    // Subtle scanline / matte TFT border
    g.strokeStyle = 'rgba(255,255,255,0.12)';
    g.lineWidth = 2;
    g.strokeRect(3, 3, 250, 122);

    // Top status bar banner
    g.fillStyle = accent;
    g.fillRect(8, 8, 240, 26);
    g.fillStyle = '#080a0e';
    g.font = '700 16px "Chakra Petch", system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(mode, 128, 22);

    // Main high-contrast flag/warning readout
    g.fillStyle = '#f4f7fb';
    g.font = '700 32px "Chakra Petch", system-ui, sans-serif';
    g.fillText(label, 128, 69);

    // Bottom secondary telemetry strip
    g.fillStyle = 'rgba(255,255,255,0.08)';
    g.fillRect(8, 98, 240, 22);
    g.fillStyle = accent;
    g.font = '600 13px "JetBrains Mono", monospace';
    g.fillText(sub, 128, 110);

    tex.needsUpdate = true;
  }

  draw();
  return { tex, draw };
}

class BucketMerger {
  constructor() {
    this.buckets = new Map();
    this.slices = new Map();
    this._mat = new THREE.Matrix4();
    this._nmat = new THREE.Matrix3();
    this._v = new THREE.Vector3();
    this._n = new THREE.Vector3();
    this._col = new THREE.Color();
  }

  _getBucket(key, hasColor) {
    let b = this.buckets.get(key);
    if (!b) {
      b = { key, hasColor: !!hasColor, pos: [], norm: [], uv: [], col: [], idx: [], vertCount: 0 };
      this.buckets.set(key, b);
    }
    return b;
  }

  addGeometry(geo, worldMat, invRoot, bucketKey, opts = {}) {
    const posAttr = geo.attributes.position;
    if (!posAttr || posAttr.count === 0) return;
    const normAttr = geo.attributes.normal;
    const uvAttr = geo.attributes.uv;
    const indexAttr = geo.index;

    const hasColor = opts.vcolHex != null;
    const b = this._getBucket(bucketKey, hasColor);
    if (hasColor) this._col.setHex(opts.vcolHex);

    this._mat.multiplyMatrices(invRoot, worldMat);
    this._nmat.getNormalMatrix(this._mat);
    const flipWinding = this._mat.determinant() < 0;

    const start = opts.groupStart ?? 0;
    const count = opts.groupCount ?? (indexAttr ? indexAttr.count : posAttr.count);
    const vStart = b.vertCount;
    const ledU = opts.ledSlot != null ? (opts.ledSlot + 0.5) / LED_TEX_W : null;

    if (opts.groupStart != null || opts.groupCount != null) {
      const remap = new Map();
      const emitVert = (origIdx) => {
        let mapped = remap.get(origIdx);
        if (mapped !== undefined) return mapped;
        mapped = b.vertCount++;
        remap.set(origIdx, mapped);
        this._v.fromBufferAttribute(posAttr, origIdx).applyMatrix4(this._mat);
        b.pos.push(this._v.x, this._v.y, this._v.z);
        if (normAttr) {
          this._n.fromBufferAttribute(normAttr, origIdx).applyMatrix3(this._nmat).normalize();
          b.norm.push(this._n.x, this._n.y, this._n.z);
        } else {
          b.norm.push(0, 0, -1);
        }
        if (ledU != null) b.uv.push(ledU, 0.5);
        else if (uvAttr) b.uv.push(uvAttr.getX(origIdx), uvAttr.getY(origIdx));
        else b.uv.push(0, 0);
        if (b.hasColor) b.col.push(this._col.r, this._col.g, this._col.b);
        return mapped;
      };
      for (let t = 0; t < count; t += 3) {
        const i0 = indexAttr ? indexAttr.getX(start + t) : start + t;
        const i1 = indexAttr ? indexAttr.getX(start + t + 1) : start + t + 1;
        const i2 = indexAttr ? indexAttr.getX(start + t + 2) : start + t + 2;
        const m0 = emitVert(i0);
        const m1 = emitVert(i1);
        const m2 = emitVert(i2);
        if (flipWinding) b.idx.push(m0, m2, m1);
        else b.idx.push(m0, m1, m2);
      }
    } else {
      const vc = posAttr.count;
      for (let i = 0; i < vc; i++) {
        this._v.fromBufferAttribute(posAttr, i).applyMatrix4(this._mat);
        b.pos.push(this._v.x, this._v.y, this._v.z);
        if (normAttr) {
          this._n.fromBufferAttribute(normAttr, i).applyMatrix3(this._nmat).normalize();
          b.norm.push(this._n.x, this._n.y, this._n.z);
        } else {
          b.norm.push(0, 0, -1);
        }
        if (ledU != null) b.uv.push(ledU, 0.5);
        else if (uvAttr) b.uv.push(uvAttr.getX(i), uvAttr.getY(i));
        else b.uv.push(0, 0);
        if (b.hasColor) b.col.push(this._col.r, this._col.g, this._col.b);
      }
      if (indexAttr) {
        const ic = indexAttr.count;
        for (let t = 0; t < ic; t += 3) {
          const m0 = vStart + indexAttr.getX(t);
          const m1 = vStart + indexAttr.getX(t + 1);
          const m2 = vStart + indexAttr.getX(t + 2);
          if (flipWinding) b.idx.push(m0, m2, m1);
          else b.idx.push(m0, m1, m2);
        }
      } else {
        for (let t = 0; t < vc; t += 3) {
          const m0 = vStart + t;
          const m1 = vStart + t + 1;
          const m2 = vStart + t + 2;
          if (flipWinding) b.idx.push(m0, m2, m1);
          else b.idx.push(m0, m1, m2);
        }
      }
      b.vertCount += vc;
    }

    const vEnd = b.vertCount;
    if (opts.controlKey && vEnd > vStart) {
      let arr = this.slices.get(opts.controlKey);
      if (!arr) { arr = []; this.slices.set(opts.controlKey, arr); }
      arr.push({ bucketKey, vStart, vEnd });
    }
  }

  buildGeometries() {
    const geos = new Map();
    for (const [key, b] of this.buckets) {
      if (b.vertCount === 0) continue;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(b.norm, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
      if (b.hasColor) geo.setAttribute('color', new THREE.Float32BufferAttribute(b.col, 3));
      const idxArr = b.vertCount > 65535 ? new Uint32Array(b.idx) : new Uint16Array(b.idx);
      geo.setIndex(new THREE.BufferAttribute(idxArr, 1));
      geo.computeBoundingBox();
      geo.computeBoundingSphere();
      geos.set(key, geo);
    }
    return geos;
  }
}

export async function buildControls({ mats, quality = 'high' } = {}) {
  const gltf = await loadGLB(GLB_URL);
  const root = gltf.scene;

  const group = new THREE.Group();
  group.name = 'cockpit-controls';
  group.add(root);

  const aniso = quality === 'low' ? 2 : quality === 'med' ? 4 : 8;
  const ownedMaterials = [];
  const ownedTextures = [];
  const glbMaterials = new Set();

  // Collect GLB placeholder materials for disposal (never keep embedded decal PNGs in VRAM)
  root.traverse((o) => {
    if (!o.isMesh) return;
    const ms = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of ms) {
      if (m) glbMaterials.add(m);
    }
  });

  // Load quality-tiered external print atlas: 2048px on high/ultra, 1024px on med/low
  const useHighAtlas = quality === 'high' || quality === 'ultra';
  const embeddedDecalMap = await loadTextureAsync(useHighAtlas ? PRINT_URL_HIGH : PRINT_URL_LOW, {
    srgb: true,
    flipY: false,
    anisotropy: aniso,
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
  });
  ownedTextures.push(embeddedDecalMap);

  // Single 4x1 RGBA DataTexture drives all 3 marshalling LEDs in 1 draw call
  const ledData = new Uint8Array(LED_TEX_W * 4);
  for (let i = 0; i < LED_TEX_W; i++) ledData[i * 4 + 3] = 255;
  const ledTex = new THREE.DataTexture(ledData, LED_TEX_W, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
  ledTex.minFilter = THREE.NearestFilter;
  ledTex.magFilter = THREE.NearestFilter;
  ledTex.generateMipmaps = false;
  ledTex.wrapS = THREE.ClampToEdgeWrapping;
  ledTex.wrapT = THREE.ClampToEdgeWrapping;
  ledTex.colorSpace = THREE.LinearSRGBColorSpace;
  ledTex.needsUpdate = true;
  ownedTextures.push(ledTex);

  const { owned, roles: roleMats } = buildRoleMaterials(mats, embeddedDecalMap, ledTex);
  ownedMaterials.push(...owned);

  const marshal = createMarshalCanvas(aniso);
  ownedTextures.push(marshal.tex);

  const marshalScreenMat = new THREE.MeshStandardMaterial({
    color: 0x05080c,
    emissive: 0xffffff,
    emissiveMap: marshal.tex,
    emissiveIntensity: 1.28,
    roughness: 0.24,
    metalness: 0.0,
  });
  ownedMaterials.push(marshalScreenMat);

  const mapRawRole = (orig) => (orig?.name || '').split('.')[0];

  root.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();

  // Discover continuously-animated nodes + discrete brake-bias lever pivot
  let columnShaft = null;
  let columnLowerShaft = null;
  let pedalBrake = null;
  let pedalThrottle = null;
  let biasPivot = null;
  const LIVE_ANIM_NAMES = new Set(['Column_Shaft', 'Column_Lower_Shaft', 'Pedal_Brake', 'Pedal_Throttle']);
  const LIVE_ANIM_NODES = new Set();

  root.traverse((o) => {
    const n = o.name || '';
    if (n === 'Column_Shaft') { columnShaft = o; LIVE_ANIM_NODES.add(o); }
    else if (n === 'Column_Lower_Shaft') { columnLowerShaft = o; LIVE_ANIM_NODES.add(o); }
    else if (n === 'Pedal_Brake') { pedalBrake = o; LIVE_ANIM_NODES.add(o); }
    else if (n === 'Pedal_Throttle') { pedalThrottle = o; LIVE_ANIM_NODES.add(o); }
    else if (n === 'Cockpit_BrakeBias_Lever' && !biasPivot) {
      const lm = new THREE.Matrix4().multiplyMatrices(invRoot, o.matrixWorld);
      biasPivot = new THREE.Vector3().setFromMatrixPosition(lm);
    }
  });

  const findAncestorMatch = (o, pred) => {
    let cur = o;
    while (cur && cur !== root) {
      if (pred(cur)) return cur;
      cur = cur.parent;
    }
    return null;
  };

  // Consolidate static meshes + brake-bias lever + 3 marshal LEDs into 1 draw call per role
  const merger = new BucketMerger();
  const toRemove = [];
  const toDisposeGeos = [];
  let tris = 0;

  root.traverse((o) => {
    if (!o.isMesh) return;
    const g = o.geometry;
    if (g) tris += g.index ? g.index.count / 3 : (g.attributes.position ? g.attributes.position.count / 3 : 0);
    const n = o.name || '';

    // 1. Live secondary marshalling screen
    if (n === 'Cockpit_Marshal_Screen') {
      if (g && g.attributes.uv) {
        const uv = g.attributes.uv;
        for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
        uv.needsUpdate = true;
      }
      o.material = marshalScreenMat;
      o.castShadow = false;
      o.receiveShadow = false;
      o.userData.shadow = false;
      o.renderOrder = 1;
      return;
    }

    // 2. Glare-shield glass cover
    if (n === 'Cockpit_Marshal_Glass') {
      o.material = roleMats.glass;
      o.castShadow = false;
      o.receiveShadow = false;
      o.userData.shadow = false;
      o.userData.noCollide = true;
      o.renderOrder = 3;
      return;
    }

    // 3. All 3 marshal LEDs -> baked into 1 DataTexture mesh
    const mLed = /^Cockpit_Marshal_LED_(\d)$/.exec(n);
    if (mLed) {
      const slot = parseInt(mLed[1], 10);
      merger.addGeometry(o.geometry, o.matrixWorld, invRoot, 'led_merged', { ledSlot: slot });
      toRemove.push(o);
      toDisposeGeos.push(o.geometry);
      return;
    }

    // 4. Continuously animated steering column & footwell pedals stay live Object3Ds
    const liveAnc = findAncestorMatch(o, (a) => LIVE_ANIM_NODES.has(a) || LIVE_ANIM_NAMES.has(a.name));
    if (liveAnc) {
      const isPedal = liveAnc === pedalBrake || liveAnc === pedalThrottle;
      const swapMat = (orig) => {
        const rk = mapRawRole(orig);
        return roleMats[rk] || roleMats.metal_dark;
      };
      if (Array.isArray(o.material)) {
        o.material = o.material.map(swapMat);
      } else {
        o.material = swapMat(o.material);
      }
      // Pedals sit deep in shadowed footwell; skip shadow casting to cut shadow-pass draw calls
      o.castShadow = !isPedal;
      o.receiveShadow = true;
      if (isPedal) o.userData.shadow = false;
      return;
    }

    // 5. All static cockpit hardware + discrete-animated brake bias lever -> merged by material role!
    const biasAnc = findAncestorMatch(o, (a) => a.name === 'Cockpit_BrakeBias_Lever');
    const controlKey = biasAnc ? 'Cockpit_BrakeBias_Lever' : null;

    const addSub = (origMat, groupStart, groupCount) => {
      const rk = mapRawRole(origMat);
      if (BUTTON_HEX[rk] != null) {
        const gNorm = normalizeMetricUVs(o.geometry, 'button_vcol');
        merger.addGeometry(gNorm, o.matrixWorld, invRoot, 'button_vcol', {
          vcolHex: BUTTON_HEX[rk], controlKey, groupStart, groupCount,
        });
        if (gNorm !== o.geometry) gNorm.dispose();
      } else {
        const targetRole = roleMats[rk] ? rk : 'metal_dark';
        const gNorm = normalizeMetricUVs(o.geometry, targetRole);
        merger.addGeometry(gNorm, o.matrixWorld, invRoot, targetRole, {
          controlKey, groupStart, groupCount,
        });
        if (gNorm !== o.geometry) gNorm.dispose();
      }
    };

    if (Array.isArray(o.material) && o.geometry.groups && o.geometry.groups.length) {
      for (const grp of o.geometry.groups) {
        addSub(o.material[grp.materialIndex], grp.start, grp.count);
      }
    } else {
      const orig = Array.isArray(o.material) ? o.material[0] : o.material;
      addSub(orig, null, null);
    }

    toRemove.push(o);
    toDisposeGeos.push(o.geometry);
  });

  // Precision CNC steering-column bulkhead pass-through collar & 4 recessed titanium M4 bolts
  // (merged straight into existing buckets -> 0 extra draw calls, strictly within existing AABB)
  {
    const colM = new THREE.Matrix4().compose(
      new THREE.Vector3(0, 0.569, 0.770),
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.22),
      new THREE.Vector3(1, 1, 1),
    );
    const id = new THREE.Matrix4();
    const ringShape = new THREE.Shape();
    ringShape.absarc(0, 0, 0.032, 0, Math.PI * 2, false);
    const ringHole = new THREE.Path();
    ringHole.absarc(0, 0, 0.0235, 0, Math.PI * 2, true);
    ringShape.holes.push(ringHole);
    const flange = prepHardwareGeo(new THREE.ExtrudeGeometry(ringShape, {
      depth: 0.0055, bevelEnabled: true, bevelThickness: 0.0007, bevelSize: 0.0006, bevelSegments: 2, curveSegments: 20,
    }));
    merger.addGeometry(flange, colM, id, 'metal_dark');
    tris += flange.index ? flange.index.count / 3 : flange.attributes.position.count / 3;
    flange.dispose();

    const lipShape = new THREE.Shape();
    lipShape.absarc(0, 0, 0.0260, 0, Math.PI * 2, false);
    const lipHole = new THREE.Path();
    lipHole.absarc(0, 0, 0.0236, 0, Math.PI * 2, true);
    lipShape.holes.push(lipHole);
    const lip = prepHardwareGeo(new THREE.ExtrudeGeometry(lipShape, {
      depth: 0.0020, bevelEnabled: false, curveSegments: 20,
    }));
    lip.translate(0, 0, -0.0018);
    merger.addGeometry(lip, colM, id, 'metal');
    tris += lip.index ? lip.index.count / 3 : lip.attributes.position.count / 3;
    lip.dispose();

    for (let k = 0; k < 4; k++) {
      const a = k * (Math.PI / 2) + Math.PI / 4;
      const bx = Math.cos(a) * 0.0282, by = Math.sin(a) * 0.0282;
      const bh = new THREE.CylinderGeometry(0.0020, 0.0022, 0.0018, 8);
      bh.rotateX(Math.PI / 2); bh.translate(bx, by, -0.0012);
      prepHardwareGeo(bh);
      merger.addGeometry(bh, colM, id, 'metal');
      tris += bh.index ? bh.index.count / 3 : bh.attributes.position.count / 3;
      bh.dispose();
    }
  }

  // Remove merged source meshes & dispose duplicate source geometries
  for (const o of toRemove) {
    if (o.parent) o.parent.remove(o);
  }
  for (const g of toDisposeGeos) g.dispose();
  const pruneEmpty = (parent) => {
    for (let i = parent.children.length - 1; i >= 0; i--) {
      const c = parent.children[i];
      if (LIVE_ANIM_NODES.has(c) || c.name === 'Column_Axis' || c.name === 'Column_Lower_Axis') continue;
      if (c.isMesh) continue;
      pruneEmpty(c);
      if (c.children.length === 0) parent.remove(c);
    }
  };
  pruneEmpty(root);

  // Build consolidated bucket meshes
  const mergedGeos = merger.buildGeometries();
  const NO_CAST_ROLES = new Set(['decal', 'led_merged', 'gold', 'anodised_red', 'button_vcol', 'rubber']);

  for (const [roleKey, geo] of mergedGeos) {
    const m = new THREE.Mesh(geo, roleMats[roleKey]);
    m.name = roleKey === 'led_merged' ? 'Cockpit_Marshal_LEDs_Merged' : `Cockpit_Merged_${roleKey}`;
    if (roleKey === 'led_merged') {
      m.castShadow = false;
      m.receiveShadow = false;
      m.userData.shadow = false;
    } else if (roleKey === 'decal') {
      m.castShadow = false;
      m.receiveShadow = true;
      m.userData.shadow = false;
      m.userData.noCollide = true;
      m.renderOrder = 2;
    } else {
      m.castShadow = !NO_CAST_ROLES.has(roleKey);
      m.receiveShadow = true;
    }
    root.add(m);
  }

  // Snapshot rest positions/normals for discrete brake-bias lever rotation
  let biasSlices = [];
  const rawBiasSlices = merger.slices.get('Cockpit_BrakeBias_Lever');
  if (rawBiasSlices && biasPivot) {
    biasSlices = rawBiasSlices.map(({ bucketKey, vStart, vEnd }) => {
      const geo = mergedGeos.get(bucketKey);
      const pos = geo.attributes.position.array;
      const norm = geo.attributes.normal.array;
      const count = vEnd - vStart;
      const restPos = new Float32Array(count * 3);
      const restNorm = new Float32Array(count * 3);
      restPos.set(pos.subarray(vStart * 3, vEnd * 3));
      restNorm.set(norm.subarray(vStart * 3, vEnd * 3));
      return { geo, vStart, vEnd, count, restPos, restNorm };
    });
  }

  // Dispose unused placeholder Blender materials
  for (const m of glbMaterials) {
    if (m.map && m.map !== embeddedDecalMap) m.map.dispose();
    m.dispose();
  }

  // ---- Secondary marshalling LED & screen state (single DataTexture!)
  const LED_HEX = {
    green:  new THREE.Color(0x00f038),
    yellow: new THREE.Color(0xffb800),
    blue:   new THREE.Color(0x165cff),
    red:    new THREE.Color(0xff1408),
  };

  function setMarshalLeds(cols, gain = 1.0) {
    let dirty = false;
    for (let i = 0; i < LED_COUNT; i++) {
      const o = i * 4;
      const key = cols[i] || 'off';
      const c = key === 'off' ? null : (LED_HEX[key] || LED_HEX.green);
      let r = 0, g = 0, b = 0;
      if (c) {
        r = Math.min(255, Math.round(Math.pow(clamp(c.r, 0, 1), 1.32) * gain * 255));
        g = Math.min(255, Math.round(Math.pow(clamp(c.g, 0, 1), 1.32) * gain * 255));
        b = Math.min(255, Math.round(Math.pow(clamp(c.b, 0, 1), 1.32) * gain * 255));
      }
      if (ledData[o] !== r || ledData[o + 1] !== g || ledData[o + 2] !== b) {
        ledData[o] = r;
        ledData[o + 1] = g;
        ledData[o + 2] = b;
        dirty = true;
      }
    }
    if (dirty) ledTex.needsUpdate = true;
  }

  function setMarshal({ flag = 'green', bias = 56.5, ers = 0.78, limiter = false, overtake = false } = {}) {
    const ersPct = Math.round(clamp(ers, 0, 1) * 100);
    const sub = `ERS ${ersPct}%  •  BBAL ${bias.toFixed(1)}`;
    if (flag === 'red') {
      marshal.draw({ mode: 'RED FLAG', label: 'STOP / HOLD', sub, accent: '#ff2820', bg: '#160606' });
      setMarshalLeds(['red', 'red', 'red'], 1.0);
    } else if (flag === 'yellow') {
      marshal.draw({ mode: 'YELLOW FLAG', label: 'NO OVERTAKE', sub, accent: '#ffd010', bg: '#161205' });
      setMarshalLeds(['yellow', 'yellow', 'yellow'], 0.96);
    } else if (limiter) {
      marshal.draw({ mode: 'PIT LIMITER', label: '80 KM/H', sub, accent: '#28c4ff', bg: '#06121a' });
      setMarshalLeds(['blue', 'yellow', 'blue'], 0.94);
    } else if (overtake) {
      marshal.draw({ mode: 'OVERTAKE', label: 'DEPLOY MAX', sub, accent: '#28c4ff', bg: '#06111c' });
      setMarshalLeds(['blue', 'blue', 'blue'], 0.96);
    } else {
      marshal.draw({ mode: 'TRACK CLEAR', label: 'GREEN', sub, accent: '#22e85c', bg: '#06140b' });
      setMarshalLeds(['green', 'off', 'blue'], 0.92);
    }
  }

  let lastBiasAngle = NaN;
  function setBias(pct = 56.5) {
    if (!biasPivot || biasSlices.length === 0) return;
    const norm = clamp((pct - 56.5) / 6.5, -1, 1);
    const angle = norm * 0.24;
    if (Math.abs(angle - lastBiasAngle) < 1e-4) return;
    lastBiasAngle = angle;
    const cs = Math.cos(angle);
    const sn = Math.sin(angle);
    const py = biasPivot.y;
    const pz = biasPivot.z;
    for (const sl of biasSlices) {
      const pArr = sl.geo.attributes.position.array;
      const nArr = sl.geo.attributes.normal.array;
      const rp = sl.restPos;
      const rn = sl.restNorm;
      for (let k = 0; k < sl.count; k++) {
        const s3 = k * 3;
        const d3 = (sl.vStart + k) * 3;
        const dy = rp[s3 + 1] - py;
        const dz = rp[s3 + 2] - pz;
        pArr[d3]     = rp[s3];
        pArr[d3 + 1] = py + dy * cs - dz * sn;
        pArr[d3 + 2] = pz + dy * sn + dz * cs;
        nArr[d3]     = rn[s3];
        nArr[d3 + 1] = rn[s3 + 1] * cs - rn[s3 + 2] * sn;
        nArr[d3 + 2] = rn[s3 + 1] * sn + rn[s3 + 2] * cs;
      }
      sl.geo.attributes.position.needsUpdate = true;
      sl.geo.attributes.normal.needsUpdate = true;
    }
  }

  // Initial look
  setMarshal({ flag: 'green', bias: 56.5, ers: 0.78 });
  setBias(56.5);

  let curAngle = 0;
  let dispTimer = 0;
  let isDetailView = true;

  // Interior-only hardware (column, pedals, marshal panel, side switches): completely hidden outside cockpit/T-cam
  function setView(name) {
    const detail = name === 'cockpit' || name === 'tcam';
    isDetailView = detail;
    group.visible = detail;
    if (detail) dispTimer = 0;
  }
  group.userData.setCockpitView = setView;

  function update(dt = 0, s = {}) {
    if (!isDetailView) return;
    const b = s.body || {};
    const w = s.world || {};

    // Steering column rotation matches steering wheel rotation around tilted column axis
    const targetAngle = s.angle != null
      ? s.angle
      : clamp((b.steerAngle || 0) * STEER_RATIO, -WHEEL_MAX, WHEEL_MAX);
    // The mounted wheel already filtered the rack. A second filter would
    // make the coupling visibly slip at every reversal.
    if (s.angle != null) curAngle = s.angle;
    else curAngle += (targetAngle - curAngle) * (dt > 0 ? 1 - Math.exp(-dt * 26) : 1);
    if (columnShaft) columnShaft.rotation.z = -curAngle;
    if (columnLowerShaft) columnLowerShaft.rotation.z = -curAngle;

    // Footwell pedals (pivot at floor; positive rotation around +X pushes pedal top forward along +Z)
    const thr = clamp(s.throttle ?? b.throttle ?? 0, 0, 1);
    const brk = clamp(s.brake ?? b.brake ?? 0, 0, 1);
    if (pedalThrottle) pedalThrottle.rotation.x = thr * 0.24;
    if (pedalBrake) pedalBrake.rotation.x = brk * 0.14;

    // Brake bias lever
    const bias = brakePercent(s.bias ?? b.brakeBias);
    setBias(bias);

    // Secondary marshalling display throttled to ~8 Hz during play (immediate when dt === 0)
    dispTimer -= dt;
    if (dispTimer <= 0 || dt === 0) {
      dispTimer = 1 / 8;
      const flag = s.flag
        || (w.phase === 'lights' || w.phase === 'grid' ? 'red'
          : b.offTrack ? 'yellow' : 'green');
      setMarshal({
        flag,
        bias,
        ers: b.ers ?? 0.78,
        limiter: !!b.limiter,
        overtake: !!b.overtakeActive,
      });
    }
  }

  function dispose() {
    root.traverse((o) => {
      if (o.isMesh && o.geometry) o.geometry.dispose();
    });
    for (const m of ownedMaterials) m.dispose();
    for (const t of ownedTextures) t.dispose();
    if (group.parent) group.parent.remove(group);
  }

  return {
    group,
    update,
    setView,
    setMarshal,
    setBias,
    tris: Math.round(tris),
    dispose,
  };
}
