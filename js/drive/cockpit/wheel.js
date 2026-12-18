// Drive cockpit: F1 steering wheel GLB loader & interactive controller.
// Loads assets/models/parts/steering_wheel.glb (wheel frame: +X = driver's left, +Y = up, -Z = towards driver),
// binds shared PBR cockpit materials by material role, consolidates static + discrete-animated geometry into
// one draw call per material role, drives all 21 shift/marshal LEDs via a single 32x1 DataTexture mesh,
// wires the live telemetry TFT display behind optical anti-reflective glass, and animates buttons/rotaries/paddles.
//
// Interface:
//   export async function buildWheel({ mats, labels, display, quality }) ->
//     { group, screen, glass, leds, setLeds(rpm, opts), grip: { L, R }, tris,
//       press(name, on), shift(dir), setClutch(l, r), setRotary(i, pos), selectRotary(i, detent),
//       setThumb(i, pos), setToggle(i, on), update(dt), dispose() }
//
// Documented interactive nodes in steering_wheel.glb:
//   Display:  Wheel_Screen (flat quad UV0 0..1), Wheel_Screen_Glass (separate AR lens 2.2 mm in front)
//   LEDs:     Wheel_LED_00..14 (15 shift lights left->right), Wheel_LED_L0..L2, Wheel_LED_R0..R2
//   Buttons:  Button_OT, Button_N, Button_P10, Button_RCH, Button_MARK, Button_AERO,
//             Button_PIT, Button_RADIO, Button_OK, Button_M1, Button_BOX, Button_DRINK  (press along +Z)
//   Rotaries: Rotary_0 (STRAT), Rotary_1 (DIFF), Rotary_2 (SOC), Rotary_3 (TORQUE), Rotary_4 (PU MAP) (rotate around +Z)
//   Thumbs:   Thumb_0 (ENTRY), Thumb_1 (BBAL), Thumb_2 (MID), Thumb_3 (EXIT) (roll around local X)
//   Toggles:  Toggle_0 (FAIL), Toggle_1 (RAIN) (tilt around local X)
//   Paddles:  Paddle_Up (-X, rot -Y pulls), Paddle_Down (+X, rot +Y pulls),
//             Clutch_L (+X, rot +Y pulls), Clutch_R (-X, rot -Y pulls)
//   Grips:    Grip_L (+0.1412, -0.0080, -0.0015), Grip_R (-0.1412, -0.0080, -0.0015)

import * as THREE from 'three';
import { loadGLB, loadTextureAsync } from '../perf/loaders.js';
import { shiftFraction, shiftNow } from './instruments.js';
import { appendWheelHardware, normalizeMetricUVs } from './wheel-detail.js';

const WHEEL_URL = new URL('../../../assets/models/parts/steering_wheel.glb', import.meta.url).href;
const PRINT_URL_HIGH = new URL('../../../assets/textures/controls/wheel_print.png', import.meta.url).href;
const PRINT_URL_LOW  = new URL('../../../assets/textures/controls/wheel_print_1024.png', import.meta.url).href;

const LED_N = 15;
const LED_TEX_W = 32; // slots 0..14 shift, 15..17 L0..L2, 18..20 R0..R2
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const DETENT = Math.PI / 6;

// The exported groups are centered on the blade bounding boxes. Restore the
// master wheel's clevis axes without moving any of the meshes at rest. A
// rotation around the exported center pushes the fasteners out of the hub.
export function bindWheelPaddles(root) {
  function mount(name, x, y, z) {
    const node = root.getObjectByName(name);
    if (!node) return null;
    const pivot = new THREE.Vector3(x, y, z);
    const offset = node.position.clone().sub(pivot).applyQuaternion(node.quaternion.clone().invert()).divide(node.scale);
    for (const child of node.children) child.position.add(offset);
    node.position.copy(pivot);
    return { node, restY: node.rotation.y };
  }
  const up = mount('Paddle_Up', -0.028, 0.022, 0.034);
  const down = mount('Paddle_Down', 0.028, 0.022, 0.034);
  const left = mount('Clutch_L', 0.026, -0.044, 0.0365);
  const right = mount('Clutch_R', -0.026, -0.044, 0.0365);

  // At the true hinges these strokes give 2.7 mm of blade travel and
  // 1.9 mm at the clutch tip, inside the skinned gloves' swept envelope.
  function rotate(p, angle) { if (p) p.node.rotation.y = p.restY + angle; }
  function setClutch(l = 0, r = l) {
    rotate(left, clamp(l, 0, 1) * 0.019);
    rotate(right, -clamp(r, 0, 1) * 0.019);
  }
  let dir = 0, remaining = 0;
  function setPull(amount) {
    rotate(up, dir > 0 ? -0.025 * amount : 0);
    rotate(down, dir < 0 ? 0.025 * amount : 0);
  }
  function shift(direction, animate = false) {
    dir = direction;
    remaining = dir ? 0.16 : 0;
    // Direct callers can also pose a held shift for an inspection shot.
    setPull(animate ? 0 : 1);
  }
  function update(dt) {
    if (remaining <= 0 || dt <= 0) return;
    remaining = Math.max(0, remaining - dt);
    setPull(Math.sin(remaining / 0.16 * Math.PI));
  }
  return { setClutch, shift, update };
}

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

function makeMetalVariant(baseMat, opts, owned) {
  const m = baseMat
    ? baseMat.clone()
    : new THREE.MeshStandardMaterial({ metalness: 0.92, roughness: 0.32 });
  m.vertexColors = false;
  m.color.setHex(opts.color);
  m.metalness = opts.metalness ?? 0.92;
  m.roughness = opts.roughness ?? 0.80;
  m.envMapIntensity = opts.envMapIntensity ?? 1.15;
  if (opts.normalScale != null && m.normalScale) {
    m.normalScale = new THREE.Vector2(opts.normalScale, opts.normalScale);
  }
  if (opts.name) m.name = opts.name;
  m.needsUpdate = true;
  owned.push(m);
  return m;
}

function makeSurfaceVariant(baseMat, fallbackCtor, opts, owned) {
  const m = baseMat ? baseMat.clone() : fallbackCtor();
  m.vertexColors = false;
  if (opts.color != null) m.color.setHex(opts.color);
  if (opts.roughness != null) m.roughness = opts.roughness;
  if (opts.clearcoat != null && 'clearcoat' in m) m.clearcoat = opts.clearcoat;
  if (opts.clearcoatRoughness != null && 'clearcoatRoughness' in m) m.clearcoatRoughness = opts.clearcoatRoughness;
  if (opts.envMapIntensity != null) m.envMapIntensity = opts.envMapIntensity;
  if (opts.normalScale != null && m.normalScale) {
    m.normalScale = new THREE.Vector2(opts.normalScale, opts.normalScale);
  }
  if (opts.name) m.name = opts.name;
  m.needsUpdate = true;
  owned.push(m);
  return m;
}

function countTriangles(root) {
  let tris = 0;
  root.traverse((o) => {
    if (!o.isMesh || !o.geometry) return;
    const g = o.geometry;
    if (g.index) tris += g.index.count / 3;
    else if (g.attributes.position) tris += g.attributes.position.count / 3;
  });
  return Math.round(tris);
}

/** Merge geometries into one BufferGeometry per material bucket while tracking slice ranges for discrete animation. */
class BucketMerger {
  constructor() {
    this.buckets = new Map();
    this.slices = new Map(); // controlKey -> Array<{ bucketKey, vStart, vEnd }>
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
      // Extract only the subrange belonging to this geometry group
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

/** Build / load the steering wheel from steering_wheel.glb with full cockpit PBR & live controls. */
export async function buildWheel({ mats, labels, display, quality = 'high' } = {}) {
  void labels;
  const aniso = Math.min(16, (mats?.carbon?.map?.anisotropy) || (quality === 'low' ? 4 : 16));
  const gltf = await loadGLB(WHEEL_URL);

  const group = new THREE.Group();
  group.name = 'drive-wheel';
  group.add(gltf.scene);

  const ownedMaterials = [];
  const ownedTextures = [];
  const glbMaterials = new Set();

  // Collect GLB placeholder materials for disposal (never keep large embedded maps in VRAM)
  gltf.scene.traverse((o) => {
    if (!o.isMesh) return;
    const list = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of list) {
      if (m) glbMaterials.add(m);
    }
  });

  // Load quality-tiered external print atlas: 2048px on high/ultra, 1024px on med/low
  const useHighAtlas = quality === 'high' || quality === 'ultra';
  const printUrl = useHighAtlas ? PRINT_URL_HIGH : PRINT_URL_LOW;
  const embeddedDecalMap = await loadTextureAsync(printUrl, {
    srgb: true,
    flipY: false,
    anisotropy: aniso,
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
  });
  ownedTextures.push(embeddedDecalMap);

  // Single vertex-colored tactile motorsport elastomer/polymer button material (1 draw call)
  const buttonVColMat = new THREE.MeshPhysicalMaterial({
    name: 'ck-wheel-btn-vcol',
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.56,
    metalness: 0.04,
    clearcoat: 0.08,
    clearcoatRoughness: 0.36,
    normalMap: mats?.plastic?.normalMap || null,
    normalScale: new THREE.Vector2(0.28, 0.28),
    envMapIntensity: 0.65,
  });

  // Single 32x1 RGBA DataTexture drives all 21 wheel LEDs in 1 draw call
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

  const ledMergedMat = new THREE.MeshPhysicalMaterial({
    name: 'ck-wheel-leds',
    color: 0x090c10,
    emissive: 0xffffff,
    emissiveMap: ledTex,
    emissiveIntensity: 2.35,
    roughness: 0.12,
    metalness: 0.0,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    envMapIntensity: 0.78,
  });

  // Canonical role material table — low-glare autoclave satin carbon, dry structural matte carbon,
  // crisp CNC billet metals, vulcanized micro-pebble grip rubber, and harmonized PCU-8D optics
  const roleMats = {
    carbon: makeSurfaceVariant(
      mats?.carbon,
      () => new THREE.MeshPhysicalMaterial({ color: 0x16181c, roughness: 0.38, clearcoat: 0.28, clearcoatRoughness: 0.26 }),
      { name: 'ck-wheel-carbon', color: 0x3b3f48, roughness: 0.86, clearcoat: 0.26, clearcoatRoughness: 0.28, normalScale: 1.35, envMapIntensity: 0.70 },
      ownedMaterials,
    ),
    carbon_matte: makeSurfaceVariant(
      mats?.carbonMatte,
      () => new THREE.MeshStandardMaterial({ color: 0x181a20, roughness: 0.72 }),
      { name: 'ck-wheel-carbon-matte', color: 0x262930, roughness: 0.96, normalScale: 1.15, envMapIntensity: 0.56 },
      ownedMaterials,
    ),
    rubber: makeSurfaceVariant(
      mats?.grip || mats?.rubber,
      () => new THREE.MeshStandardMaterial({ color: 0x121316, roughness: 0.88 }),
      { name: 'ck-wheel-rubber', color: 0x1e2025, roughness: 0.92, normalScale: 1.45, envMapIntensity: 0.44 },
      ownedMaterials,
    ),
    plastic: makeSurfaceVariant(
      mats?.plastic,
      () => new THREE.MeshStandardMaterial({ color: 0x141519, roughness: 0.56 }),
      { name: 'ck-wheel-plastic', color: 0x1b1e24, roughness: 0.62, normalScale: 0.55, envMapIntensity: 0.52 },
      ownedMaterials,
    ),
    metal:        makeMetalVariant(mats?.metal, { name: 'ck-wheel-metal', color: 0xc2c8d2, metalness: 0.94, roughness: 0.72, envMapIntensity: 1.25 }, ownedMaterials),
    metal_dark:   makeMetalVariant(mats?.metal, { name: 'ck-wheel-metal-dark', color: 0x22262e, metalness: 0.86, roughness: 0.86, envMapIntensity: 1.05 }, ownedMaterials),
    knurl:        makeMetalVariant(mats?.knurl, { name: 'ck-wheel-knurl', color: 0x5c6370, metalness: 0.90, roughness: 0.82, normalScale: 1.60, envMapIntensity: 1.18 }, ownedMaterials),
    gold:         makeMetalVariant(mats?.metal, { name: 'ck-wheel-gold', color: 0xc9962c, metalness: 0.95, roughness: 0.72, envMapIntensity: 1.32 }, ownedMaterials),
    anodised_red: makeMetalVariant(mats?.metal, { name: 'ck-wheel-red-anod', color: 0xb51822, metalness: 0.88, roughness: 0.76, envMapIntensity: 1.22 }, ownedMaterials),
    button_vcol:  buttonVColMat,
    led_merged:   ledMergedMat,
    decal: new THREE.MeshStandardMaterial({
      name: 'ck-wheel-decal',
      map: embeddedDecalMap,
      emissive: 0xffffff,
      emissiveMap: embeddedDecalMap,
      emissiveIntensity: 0.06,
      transparent: true,
      alphaTest: 0.02,
      depthWrite: false,
      roughness: 0.42,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      envMapIntensity: 0.55,
    }),
    screen: new THREE.MeshStandardMaterial({
      name: 'ck-wheel-screen',
      color: 0x04060a,
      map: display ? display.texture : null,
      roughness: 0.24,
      metalness: 0.0,
      emissive: 0xffffff,
      emissiveIntensity: 1.28,
      emissiveMap: display ? display.texture : null,
      envMapIntensity: 0.10,
    }),
    glass: new THREE.MeshPhysicalMaterial({
      name: 'ck-wheel-screen-glass',
      color: 0x050a14,
      transparent: true,
      opacity: 0.06,
      roughness: 0.035,
      metalness: 0.0,
      clearcoat: 0.92,
      clearcoatRoughness: 0.025,
      ior: 1.50,
      reflectivity: 0.65,
      depthWrite: false,
      envMapIntensity: 0.68,
    }),
  };
  ownedMaterials.push(buttonVColMat, ledMergedMat, roleMats.decal, roleMats.screen, roleMats.glass);

  const mapRawRole = (origMat) => (origMat?.name || '').split('.')[0];

  // Prepare transforms & locate special / interactive nodes
  const paddles = bindWheelPaddles(gltf.scene);
  gltf.scene.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(gltf.scene.matrixWorld).invert();

  let screenMesh = null;
  let glassMesh = null;
  let gripLNode = null;
  let gripRNode = null;
  const controlMeta = new Map(); // controlKey -> { pivot, axisX, axisZ, type, idx, curVal }

  const PADDLE_NAMES = new Set(['Paddle_Up', 'Paddle_Down', 'Clutch_L', 'Clutch_R']);
  const KEEP_LIVE_ANCESTORS = new Set();

  // First pass: identify Grip empties, paddles, and discrete controls (Button_*, Rotary_*, Thumb_*, Toggle_*)
  gltf.scene.traverse((o) => {
    const n = o.name || '';
    if (n === 'Grip_L') { gripLNode = o; return; }
    if (n === 'Grip_R') { gripRNode = o; return; }

    if (PADDLE_NAMES.has(n)) {
      KEEP_LIVE_ANCESTORS.add(o);
    } else if ((n.startsWith('Button_') || /^Rotary_\d+$/.test(n) || /^Thumb_\d+$/.test(n) || /^Toggle_\d+$/.test(n))
        && !controlMeta.has(o.parent?.name || '') && !controlMeta.has(n)) {
      const lm = new THREE.Matrix4().multiplyMatrices(invRoot, o.matrixWorld);
      const pivot = new THREE.Vector3().setFromMatrixPosition(lm);
      const axisX = new THREE.Vector3(1, 0, 0).transformDirection(lm).normalize();
      const axisZ = new THREE.Vector3(0, 0, 1).transformDirection(lm).normalize();
      const startDetent = Math.round(Math.atan2(axisX.y, axisX.x) / DETENT);
      controlMeta.set(n, { name: n, pivot, axisX, axisZ, startDetent, curVal: 0 });
    }
  });

  const findAncestorMatch = (o, pred) => {
    let cur = o;
    while (cur && cur !== gltf.scene) {
      if (pred(cur)) return cur;
      cur = cur.parent;
    }
    return null;
  };

  // Second pass: wire Proxy, Screen, Glass, Paddles; merge all LEDs + static + discrete controls into material buckets
  const merger = new BucketMerger();
  const toRemove = [];
  const toDisposeGeos = [];
  const proxyMeshes = [];
  const detailMeshes = [];

  gltf.scene.traverse((o) => {
    if (!o.isMesh) return;
    const n = o.name || '';

    // 0. Lightweight exterior silhouette proxy (visible only outside cockpit & T-cam)
    const isProxy = n === 'Wheel_ExteriorProxy'
      || n.startsWith('Wheel_ExteriorProxy_')
      || !!findAncestorMatch(o, (a) => a.name === 'Wheel_ExteriorProxy');
    if (isProxy) {
      const swapMat = (orig) => {
        const rk = mapRawRole(orig);
        return roleMats[rk] || roleMats.carbon;
      };
      o.material = Array.isArray(o.material) ? o.material.map(swapMat) : swapMat(o.material);
      o.castShadow = false;
      o.receiveShadow = true;
      o.userData.shadow = false;
      o.userData.noCollide = true;
      o.visible = false; // starts hidden so driver collider build sees hero wheel; setView('chase') activates it
      proxyMeshes.push(o);
      return;
    }

    // 1. Live telemetry TFT screen
    if (n === 'Wheel_Screen') {
      screenMesh = o;
      o.material = roleMats.screen;
      o.castShadow = false;
      o.receiveShadow = false;
      o.userData.shadow = false;
      if (!display || display.texture.flipY !== false) {
        const uv = o.geometry.attributes.uv;
        if (uv) {
          for (let i = 0; i < uv.count; i++) uv.setY(i, 1.0 - uv.getY(i));
          uv.needsUpdate = true;
        }
      }
      detailMeshes.push(o);
      return;
    }

    // 2. Optical AR screen glass
    if (n === 'Wheel_Screen_Glass') {
      glassMesh = o;
      o.material = roleMats.glass;
      o.castShadow = false;
      o.receiveShadow = false;
      o.userData.shadow = false;
      o.renderOrder = 3;
      detailMeshes.push(o);
      return;
    }

    // 3. All 21 shift + marshal LEDs -> baked into 1 DataTexture mesh
    const mShift = /^Wheel_LED_(\d\d)$/.exec(n);
    const mSideL = /^Wheel_LED_L(\d)$/.exec(n);
    const mSideR = /^Wheel_LED_R(\d)$/.exec(n);
    if (mShift || mSideL || mSideR) {
      const slot = mShift ? parseInt(mShift[1], 10)
        : mSideL ? (15 + parseInt(mSideL[1], 10))
        : (18 + parseInt(mSideR[1], 10));
      merger.addGeometry(o.geometry, o.matrixWorld, invRoot, 'led_merged', { ledSlot: slot });
      toRemove.push(o);
      toDisposeGeos.push(o.geometry);
      return;
    }

    // 4. Continuously animated paddles & clutches remain live Object3Ds
    const livePaddle = findAncestorMatch(o, (a) => KEEP_LIVE_ANCESTORS.has(a) || PADDLE_NAMES.has(a.name));
    if (livePaddle) {
      const swapMat = (orig) => {
        const rk = mapRawRole(orig);
        return roleMats[rk] || orig;
      };
      if (Array.isArray(o.material)) {
        o.material = o.material.map(swapMat);
        o.castShadow = true;
        o.receiveShadow = true;
      } else {
        const mapped = swapMat(o.material);
        o.material = mapped;
        const isDec = mapped === roleMats.decal;
        o.castShadow = !isDec;
        o.receiveShadow = true;
        if (isDec) { o.userData.shadow = false; o.renderOrder = 2; }
      }
      detailMeshes.push(o);
      return;
    }

    // 5. Everything else (static body/hardware/decals + Button_* + Rotary_* + Thumb_* + Toggle_*) -> merged by role!
    const ctrlAnc = findAncestorMatch(o, (a) => controlMeta.has(a.name));
    const controlKey = ctrlAnc ? ctrlAnc.name : null;

    const addSub = (origMat, groupStart, groupCount) => {
      const rk = mapRawRole(origMat);
      if (BUTTON_HEX[rk] != null) {
        const gNorm = normalizeMetricUVs(o.geometry, 'button_vcol');
        merger.addGeometry(gNorm, o.matrixWorld, invRoot, 'button_vcol', {
          vcolHex: BUTTON_HEX[rk], controlKey, groupStart, groupCount,
        });
        if (gNorm !== o.geometry) gNorm.dispose();
      } else {
        const targetRole = roleMats[rk] ? rk : 'plastic';
        const gNorm = normalizeMetricUVs(o.geometry, targetRole);
        merger.addGeometry(gNorm, o.matrixWorld, invRoot, targetRole, {
          controlKey, groupStart, groupCount,
        });
        if (gNorm !== o.geometry) gNorm.dispose();
      }
    };

    if (Array.isArray(o.material) && o.geometry.groups && o.geometry.groups.length) {
      for (const g of o.geometry.groups) {
        addSub(o.material[g.materialIndex], g.start, g.count);
      }
    } else {
      const orig = Array.isArray(o.material) ? o.material[0] : o.material;
      addSub(orig, null, null);
    }

    toRemove.push(o);
    toDisposeGeos.push(o.geometry);
  });

  // Append precision procedural motorsport hardware directly into existing material buckets (0 extra draw calls)
  appendWheelHardware(merger, controlMeta);

  // Remove merged source meshes & dispose duplicate source geometries
  for (const o of toRemove) {
    if (o.parent) o.parent.remove(o);
  }
  for (const g of toDisposeGeos) g.dispose();
  // Prune empty non-special wrapper groups left behind by multi-prim controls
  const pruneEmpty = (parent) => {
    for (let i = parent.children.length - 1; i >= 0; i--) {
      const c = parent.children[i];
      if (c === gripLNode || c === gripRNode || KEEP_LIVE_ANCESTORS.has(c)) continue;
      if (c.isMesh) continue;
      pruneEmpty(c);
      if (c.children.length === 0) parent.remove(c);
    }
  };
  pruneEmpty(gltf.scene);

  // Build consolidated bucket meshes (1 draw call per material role + 1 single LED mesh)
  const mergedGeos = merger.buildGeometries();
  const NO_CAST_ROLES = new Set(['decal', 'led_merged', 'knurl', 'gold', 'anodised_red']);
  let ledMergedMesh = null;

  for (const [roleKey, geo] of mergedGeos) {
    const mat = roleMats[roleKey];
    const m = new THREE.Mesh(geo, mat);
    m.name = roleKey === 'led_merged' ? 'Wheel_LEDs_Merged' : `Wheel_Merged_${roleKey}`;
    if (roleKey === 'led_merged') {
      m.castShadow = false;
      m.receiveShadow = false;
      m.userData.shadow = false;
      ledMergedMesh = m;
    } else if (roleKey === 'decal') {
      m.castShadow = false;
      m.receiveShadow = true;
      m.userData.shadow = false;
      m.renderOrder = 2;
    } else {
      m.castShadow = !NO_CAST_ROLES.has(roleKey);
      m.receiveShadow = true;
    }
    gltf.scene.add(m);
    detailMeshes.push(m);
  }

  // Snapshot rest positions/normals ONLY for discrete-animated control slices (Button_*, Rotary_*)
  const buttons = new Map();
  const rotaries = [];
  const thumbs = [];
  const toggles = [];
  for (const [ctrlKey, meta] of controlMeta) {
    const rawSlices = merger.slices.get(ctrlKey);
    if (!rawSlices || rawSlices.length === 0) continue;
    const bakedSlices = rawSlices.map(({ bucketKey, vStart, vEnd }) => {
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
    const rec = { ...meta, slices: bakedSlices };
    if (ctrlKey.startsWith('Button_')) {
      buttons.set(ctrlKey, rec);
      buttons.set(ctrlKey.slice(7), rec);
    } else if (/^Rotary_\d+$/.test(ctrlKey)) {
      rotaries[parseInt(ctrlKey.slice(7), 10)] = rec;
    } else if (ctrlKey.startsWith('Thumb_')) {
      thumbs[Number(ctrlKey.slice(6))] = rec;
    } else if (ctrlKey.startsWith('Toggle_')) {
      toggles[Number(ctrlKey.slice(7))] = rec;
    }
  }

  // Dispose original unused Blender GLB placeholder materials & any legacy embedded maps
  for (const m of glbMaterials) {
    if (m.map && m.map !== embeddedDecalMap) m.map.dispose();
    m.dispose();
  }

  // ---- Single-DataTexture LED controller (5 green, 5 red, 5 blue + limiter strobe + 3 left flag + 3 right status)
  const SHIFT_COLORS = [];
  for (let k = 0; k < LED_N; k++) {
    SHIFT_COLORS.push(
      k < 5  ? new THREE.Color(0x00f038)
      : k < 10 ? new THREE.Color(0xff1208)
      : new THREE.Color(0x1452ff),
    );
  }

  function writeLedSlot(slot, col, gain) {
    const o = slot * 4;
    let r = 0, g = 0, b = 0;
    if (col && gain > 0) {
      // Normalize HDR inputs (such as FLAG = (3.2, 2.4, 0.1)) and apply slight chroma power so ACES stays vivid
      const mx = Math.max(col.r, col.g, col.b, 1e-4);
      const scale = mx > 1.0 ? (1.0 / mx) : 1.0;
      r = Math.min(255, Math.round(Math.pow(clamp(col.r * scale, 0, 1), 1.32) * gain * 255));
      g = Math.min(255, Math.round(Math.pow(clamp(col.g * scale, 0, 1), 1.32) * gain * 255));
      b = Math.min(255, Math.round(Math.pow(clamp(col.b * scale, 0, 1), 1.32) * gain * 255));
    }
    if (ledData[o] !== r || ledData[o + 1] !== g || ledData[o + 2] !== b) {
      ledData[o] = r;
      ledData[o + 1] = g;
      ledData[o + 2] = b;
      return true;
    }
    return false;
  }

  let isDetailView = true;
  let lastLedRpm = 0;
  let lastLedOpts = null;

  function setLeds(rpm, o = {}) {
    lastLedRpm = rpm;
    lastLedOpts = o;
    if (!isDetailView) return;
    const lit = Math.round(shiftFraction(rpm) * LED_N);
    const flash = shiftNow(rpm) && (((o.time || 0) * 8) % 1) < 0.5;
    let dirty = false;
    for (let k = 0; k < LED_N; k++) {
      if (writeLedSlot(k, SHIFT_COLORS[k], k < lit ? (flash ? 0.25 : 1) : 0)) dirty = true;
    }
    const flag = o.flag || null;
    const st = o.status || null;
    for (let j = 0; j < 3; j++) {
      if (writeLedSlot(15 + j, flag, flag ? 0.92 : 0.0)) dirty = true;
      if (writeLedSlot(18 + j, st, st ? 0.92 : 0.0)) dirty = true;
    }
    if (dirty) ledTex.needsUpdate = true;
  }

  function setView(name) {
    const detail = name === 'cockpit' || name === 'tcam';
    if (detail === isDetailView && proxyMeshes.length > 0) return;
    isDetailView = detail;
    const useProxy = !detail && proxyMeshes.length > 0;
    for (let i = 0; i < detailMeshes.length; i++) detailMeshes[i].visible = !useProxy;
    for (let i = 0; i < proxyMeshes.length; i++) proxyMeshes[i].visible = useProxy;
    if (detail && lastLedOpts) setLeds(lastLedRpm, lastLedOpts);
  }
  group.userData.setCockpitView = setView;

  // ---- Interactive animation controls (discrete vertex-slice transforms for buttons & rotaries)
  const PRESS_DEPTH = 0.0022;
  function press(name, on = true) {
    const rec = buttons.get(name) || buttons.get(`Button_${name}`);
    if (!rec) return false;
    const dz = on ? PRESS_DEPTH : 0.0;
    if (rec.curVal === dz) return true;
    rec.curVal = dz;
    const dx = rec.axisZ.x * dz;
    const dy = rec.axisZ.y * dz;
    const dzw = rec.axisZ.z * dz;
    for (const sl of rec.slices) {
      const pos = sl.geo.attributes.position.array;
      const rp = sl.restPos;
      for (let i = 0; i < sl.count; i++) {
        const s3 = i * 3;
        const d3 = (sl.vStart + i) * 3;
        pos[d3]     = rp[s3]     + dx;
        pos[d3 + 1] = rp[s3 + 1] + dy;
        pos[d3 + 2] = rp[s3 + 2] + dzw;
      }
      sl.geo.attributes.position.needsUpdate = true;
    }
    return true;
  }

  const _rotQ = new THREE.Quaternion();
  const _tmpV = new THREE.Vector3();
  function setRotary(i, pos) {
    return rotateControl(rotaries[i], (pos % 12) * DETENT);
  }
  function selectRotary(i, detent) {
    const rec = rotaries[i];
    return rec ? setRotary(i, detent - rec.startDetent) : false;
  }
  function setThumb(i, pos) {
    return rotateControl(thumbs[i], (pos % 24) * Math.PI / 12, true);
  }
  function setToggle(i, on) {
    // FAIL rests up, RAIN rests down. Flip between the two 0.32-rad stops.
    return rotateControl(toggles[i], on ? (i === 0 ? -0.64 : 0.64) : 0, true);
  }
  function rotateControl(rec, angle, aroundX = false) {
    if (!rec || !Number.isFinite(angle)) return false;
    if (rec.curVal === angle) return true;
    rec.curVal = angle;
    _rotQ.setFromAxisAngle(aroundX ? rec.axisX : rec.axisZ, angle);
    const px = rec.pivot.x, py = rec.pivot.y, pz = rec.pivot.z;
    for (const sl of rec.slices) {
      const pArr = sl.geo.attributes.position.array;
      const nArr = sl.geo.attributes.normal.array;
      const rp = sl.restPos;
      const rn = sl.restNorm;
      for (let k = 0; k < sl.count; k++) {
        const s3 = k * 3;
        const d3 = (sl.vStart + k) * 3;
        _tmpV.set(rp[s3] - px, rp[s3 + 1] - py, rp[s3 + 2] - pz).applyQuaternion(_rotQ);
        pArr[d3]     = _tmpV.x + px;
        pArr[d3 + 1] = _tmpV.y + py;
        pArr[d3 + 2] = _tmpV.z + pz;
        _tmpV.set(rn[s3], rn[s3 + 1], rn[s3 + 2]).applyQuaternion(_rotQ);
        nArr[d3]     = _tmpV.x;
        nArr[d3 + 1] = _tmpV.y;
        nArr[d3 + 2] = _tmpV.z;
      }
      sl.geo.attributes.position.needsUpdate = true;
      sl.geo.attributes.normal.needsUpdate = true;
    }
    return true;
  }

  // Grip palm centres in wheel frame (read directly from GLB empties)
  group.updateMatrixWorld(true);
  const gripL = gripLNode ? gripLNode.position.clone() : new THREE.Vector3(0.1412, -0.0080, -0.0015);
  const gripR = gripRNode ? gripRNode.position.clone() : new THREE.Vector3(-0.1412, -0.0080, -0.0015);
  let detailTris = 0;
  for (let i = 0; i < detailMeshes.length; i++) detailTris += countTriangles(detailMeshes[i]);
  let proxyTris = 0;
  for (let i = 0; i < proxyMeshes.length; i++) proxyTris += countTriangles(proxyMeshes[i]);
  const tris = detailTris || countTriangles(group);

  // Initialize LEDs dark until first setLeds call
  setLeds(0);

  return {
    group,
    screen: screenMesh,
    glass: glassMesh,
    leds: ledMergedMesh ? [ledMergedMesh] : [],
    setLeds,
    setView,
    press,
    shift: paddles.shift,
    setClutch: paddles.setClutch,
    setRotary,
    selectRotary,
    setThumb,
    setToggle,
    update: paddles.update,
    grip: { L: gripL, R: gripR },
    tris,
    proxyTris,
    dispose() {
      group.traverse((o) => {
        if (o.isMesh && o.geometry) o.geometry.dispose();
      });
      for (const m of ownedMaterials) m.dispose();
      for (const t of ownedTextures) t.dispose();
    },
  };
}
