// Node regression check for the revamped F1 steering wheel GLB, print atlases,
// PCU-8D telemetry display, clearance contracts, and interactive runtime controls.
// Run: node tests/wheel-revamp.mjs
import assert from 'node:assert/strict';
import { resolveObjectURL } from 'node:buffer';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import './support/node-canvas.mjs';

if (typeof globalThis.self === 'undefined') globalThis.self = globalThis;

const require = createRequire(import.meta.url);
const NC = require('@napi-rs/canvas');
const ROOT_URL = new URL('../', import.meta.url);
const ROOT_DIR = path.resolve(fileURLToPath(ROOT_URL));

// Extend node-canvas Image so loadTextureAsync decodes local PNG/data/blob URLs cleanly in Node.
const BaseImage = globalThis.Image;
class WheelTestImage extends BaseImage {
  constructor() {
    super();
    this._listeners = { load: new Set(), error: new Set() };
  }
  addEventListener(type, fn) { if (this._listeners[type]) this._listeners[type].add(fn); }
  removeEventListener(type, fn) { if (this._listeners[type]) this._listeners[type].delete(fn); }
  _emit(type, arg) {
    if (type === 'load' && this.onload) this.onload(arg);
    if (type === 'error' && this.onerror) this.onerror(arg);
    for (const fn of [...(this._listeners[type] || [])]) fn.call(this, arg);
  }
  get src() { return this._src; }
  set src(url) {
    this._src = String(url);
    (async () => {
      try {
        let bytes;
        if (this._src.startsWith('blob:')) {
          const blob = resolveObjectURL(this._src);
          if (!blob) throw new Error('unresolved blob URL: ' + this._src);
          bytes = Buffer.from(await blob.arrayBuffer());
        } else if (this._src.startsWith('data:')) {
          const comma = this._src.indexOf(',');
          const header = this._src.slice(0, comma);
          const payload = this._src.slice(comma + 1);
          bytes = header.includes(';base64')
            ? Buffer.from(payload, 'base64')
            : Buffer.from(decodeURIComponent(payload));
        } else {
          const clean = this._src.split('?')[0];
          const file = clean.startsWith('file:')
            ? fileURLToPath(clean)
            : fileURLToPath(new URL(clean.replace(/^\//, ''), ROOT_URL));
          bytes = fs.readFileSync(file);
        }
        const im = new NC.Image();
        im.src = bytes;
        if (!im.width || !im.height) throw new Error('not an image: ' + this._src);
        this._img = im;
        this._emit('load');
      } catch (e) {
        this._emit('error', e);
      }
    })();
  }
}
globalThis.Image = WheelTestImage;
const origCreateElement = globalThis.document.createElement.bind(globalThis.document);
globalThis.document.createElement = (tag) => (tag === 'img' ? new WheelTestImage() : origCreateElement(tag));
globalThis.document.createElementNS = (_ns, tag) => globalThis.document.createElement(tag);

const { setFetchImpl } = await import('../js/drive/perf/loaders.js');
setFetchImpl(async (url) => {
  const clean = String(url).split('?')[0];
  const filePath = clean.startsWith('file:')
    ? fileURLToPath(clean)
    : fileURLToPath(new URL(clean.replace(/^\//, ''), ROOT_URL));
  if (!fs.existsSync(filePath)) {
    return {
      ok: false, status: 404, statusText: 'Not Found', headers: new Map(),
      async arrayBuffer() { return new ArrayBuffer(0); },
      async blob() { return new Blob([]); },
      async text() { return ''; },
    };
  }
  const buf = fs.readFileSync(filePath);
  return {
    ok: true, status: 200, statusText: 'OK',
    headers: new Map([['content-length', String(buf.byteLength)]]),
    async arrayBuffer() { return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength); },
    async blob() { return new Blob([buf]); },
    async text() { return buf.toString('utf8'); },
  };
});

const out = [];
const run = async (name, fn) => {
  const t0 = Date.now();
  const detail = await fn();
  out.push(`ok  ${name}${detail ? `  [${detail}]` : ''}  (${Date.now() - t0} ms)`);
};

const disposables = [];
try {
  // 1. Pure glTF 2.0 parse, required nodes, triangle budget, finite geometry & unit normals
  let glbScene = null;
  await run('wheel GLB: pure glTF 2.0, node contract & budgets', async () => {
    const glbPath = path.join(ROOT_DIR, 'assets/models/parts/steering_wheel.glb');
    const buf = fs.readFileSync(glbPath);
    const loader = new GLTFLoader(); // No MeshoptDecoder -> guarantees pure standard glTF 2.0
    const gltf = await new Promise((res, rej) =>
      loader.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '', res, rej),
    );
    glbScene = gltf.scene;
    glbScene.updateMatrixWorld(true);

    const requiredNodes = [
      'Grip_L', 'Grip_R', 'Wheel_ExteriorProxy', 'Wheel_Screen', 'Wheel_Screen_Glass',
      'Wheel_LED_Bar', 'Wheel_LED_Reflectors', 'Wheel_Decals',
      'Paddle_Up', 'Paddle_Down', 'Clutch_L', 'Clutch_R',
      'Button_OT', 'Button_N', 'Button_P10', 'Button_RCH', 'Button_MARK', 'Button_AERO',
      'Button_PIT', 'Button_RADIO', 'Button_OK', 'Button_M1', 'Button_BOX', 'Button_DRINK',
      'Rotary_0', 'Rotary_1', 'Rotary_2', 'Rotary_3', 'Rotary_4',
      'Thumb_0', 'Thumb_1', 'Thumb_2', 'Thumb_3',
      'Toggle_0', 'Toggle_1',
    ];
    for (let i = 0; i < 15; i++) requiredNodes.push(`Wheel_LED_${String(i).padStart(2, '0')}`);
    for (const s of ['L', 'R']) for (let i = 0; i < 3; i++) requiredNodes.push(`Wheel_LED_${s}${i}`);
    for (const nm of requiredNodes) {
      assert.ok(glbScene.getObjectByName(nm), `missing required wheel node: ${nm}`);
    }

    let detailTris = 0;
    let proxyTris = 0;
    glbScene.traverse((o) => {
      if (!o.isMesh || !o.geometry) return;
      const g = o.geometry;
      const p = g.attributes.position;
      const n = g.attributes.normal;
      assert.ok(p && p.count > 0, `${o.name}: empty position attribute`);
      for (let i = 0; i < p.array.length; i++) assert.ok(Number.isFinite(p.array[i]), `${o.name}: non-finite vertex`);
      assert.ok(n && n.count === p.count, `${o.name}: missing normal attribute`);
      for (let i = 0; i < n.count; i++) {
        const len = Math.hypot(n.getX(i), n.getY(i), n.getZ(i));
        assert.ok(Math.abs(len - 1) < 1e-3, `${o.name}: unnormalized normal (${len})`);
      }
      const t = g.index ? g.index.count / 3 : p.count / 3;
      if (o.name.startsWith('Wheel_ExteriorProxy')) proxyTris += t;
      else detailTris += t;
    });
    assert.ok(detailTris > 20000 && detailTris <= 70000, `detailTris out of budget: ${detailTris}`);
    assert.ok(proxyTris > 100 && proxyTris <= 1500, `proxyTris out of budget: ${proxyTris}`);
    return `detail ${Math.round(detailTris)} tris, proxy ${Math.round(proxyTris)} tris, ${(buf.byteLength / 1024).toFixed(1)} KB`;
  });

  // 2. Physical clearance contracts (driver gloves, top SteeringPartner deck, halo compatibility)
  await run('wheel GLB: driver glove & top-deck clearance contracts', () => {
    const boxOf = (name) => new THREE.Box3().setFromObject(glbScene.getObjectByName(name));
    const gL = glbScene.getObjectByName('Grip_L').position;
    const gR = glbScene.getObjectByName('Grip_R').position;
    assert.ok(gL.distanceTo(new THREE.Vector3(0.1412, -0.0080, -0.0015)) < 1e-5, `Grip_L drifted: ${gL.toArray()}`);
    assert.ok(gR.distanceTo(new THREE.Vector3(-0.1412, -0.0080, -0.0015)) < 1e-5, `Grip_R drifted: ${gR.toArray()}`);

    const body1 = boxOf('Wheel_Static_Body_1');
    assert.ok(body1.max.y <= 0.09105, `top deck exceeds 0.0910 (SteeringPartner at 0.09115): ${body1.max.y}`);
    assert.ok(body1.max.z <= 0.0135, `mid bridge rear z exceeds 0.0135: ${body1.max.z}`);

    let maxBtnX = 0, minBtnZ = 9;
    for (const nm of ['Button_OT', 'Button_N', 'Button_P10', 'Button_RCH', 'Button_MARK', 'Button_AERO',
      'Button_PIT', 'Button_RADIO', 'Button_OK', 'Button_M1', 'Button_BOX', 'Button_DRINK']) {
      const b = boxOf(nm);
      maxBtnX = Math.max(maxBtnX, Math.abs(b.min.x), Math.abs(b.max.x));
      minBtnZ = Math.min(minBtnZ, b.min.z);
    }
    assert.ok(maxBtnX <= 0.0890, `Button_* outer |x| exceeds 0.0890: ${maxBtnX}`);
    assert.ok(minBtnZ >= -0.0245, `Button_* front z protrudes past -0.0245: ${minBtnZ}`);

    let maxShroudX = 0, minShroudZ = 9;
    for (const nm of ['Wheel_Static_Body_4', 'Wheel_Static_Body_5', 'Wheel_Static_Body_11']) {
      const m = glbScene.getObjectByName(nm);
      const p = m.geometry.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), z = p.getZ(i);
        if (z < -0.014 && Math.abs(x) > 0.064 && Math.abs(x) < 0.096) {
          maxShroudX = Math.max(maxShroudX, Math.abs(x));
          minShroudZ = Math.min(minShroudZ, z);
        }
      }
    }
    assert.ok(maxShroudX <= 0.0890, `Button shrouds/bezels/bolsters |x| exceeds 0.0890: ${maxShroudX}`);
    assert.ok(minShroudZ >= -0.0245, `Button shrouds/bezels front z protrudes past -0.0245: ${minShroudZ}`);

    for (const nm of ['Thumb_0', 'Thumb_1']) {
      const b = boxOf(nm);
      const mx = Math.max(Math.abs(b.min.x), Math.abs(b.max.x));
      assert.ok(mx <= 0.1185, `${nm} |x| exceeds 0.1185: ${mx}`);
      assert.ok(b.min.y >= 0.0540, `${nm} minY below 0.0540: ${b.min.y}`);
    }
    for (const nm of ['Thumb_2', 'Thumb_3']) {
      const b = boxOf(nm);
      const mx = Math.max(Math.abs(b.min.x), Math.abs(b.max.x));
      assert.ok(mx <= 0.1210, `${nm} |x| exceeds 0.1210: ${mx}`);
      assert.ok(b.max.z <= 0.0000, `${nm} maxZ exceeds 0.0000: ${b.max.z}`);
    }

    const grips = glbScene.getObjectByName('Wheel_Static_Body_3').geometry.attributes.position;
    let minPalmInnerX = 9;
    for (let i = 0; i < grips.count; i++) {
      const ax = Math.abs(grips.getX(i)), y = grips.getY(i);
      if (Math.abs(y) <= 0.025 && ax > 0.09) minPalmInnerX = Math.min(minPalmInnerX, ax);
    }
    assert.ok(minPalmInnerX >= 0.1220, `Rubber grip palm inner |x| below 0.1220: ${minPalmInnerX}`);
    return `btn |x|<=${maxBtnX.toFixed(4)}, shroud |x|<=${maxShroudX.toFixed(4)} z>=${minShroudZ.toFixed(4)}, topY=${body1.max.y.toFixed(4)}`;
  });

  // 3. Print atlas PNG dimensions, alpha transparency, and per-cell artwork coverage
  await run('wheel print atlases: 2048 & 1024 dimensions and artwork coverage', async () => {
    const p2k = await NC.loadImage(path.join(ROOT_DIR, 'assets/textures/controls/wheel_print.png'));
    const p1k = await NC.loadImage(path.join(ROOT_DIR, 'assets/textures/controls/wheel_print_1024.png'));
    assert.equal(p2k.width, 2048); assert.equal(p2k.height, 2048);
    assert.equal(p1k.width, 1024); assert.equal(p1k.height, 1024);

    const cv = NC.createCanvas(2048, 2048);
    const ctx = cv.getContext('2d');
    ctx.drawImage(p2k, 0, 0);
    const d = ctx.getImageData(0, 0, 2048, 2048).data;

    // Verify transparent padding exists (alpha channel not flattened to opaque white/black)
    assert.equal(d[((2040 * 2048) + 2040) * 4 + 3], 0, 'wheel_print.png must keep transparent alpha background');

    // Verify every active atlas cell contains visible high-contrast silkscreen pixels
    // darkInk=true for dark legends printed onto bright 3D colored caps (yellow/green/white/orange)
    // darkInk=false for bright/white legends printed onto dark 3D caps (purple/blue/red/black) & dark dials/tags
    const cells = [
      ['btn_OT', 0, 0, 256, 256, false],      ['btn_N', 256, 0, 256, 256, true],
      ['btn_P10', 512, 0, 256, 256, true],    ['btn_RCH', 768, 0, 256, 256, true],
      ['btn_MARK', 1024, 0, 256, 256, false], ['btn_AERO', 1280, 0, 256, 256, false],
      ['btn_PIT', 1536, 0, 256, 256, true],   ['btn_RADIO', 1792, 0, 256, 256, false],
      ['btn_OK', 0, 256, 256, 256, true],     ['btn_M1', 256, 256, 256, 256, true],
      ['btn_BOX', 512, 256, 256, 256, true],  ['btn_DRINK', 768, 256, 256, 256, false],
      ['rot_STRAT', 0, 512, 512, 512, false], ['rot_DIFF', 512, 512, 384, 384, false],
      ['rot_SOC', 896, 512, 384, 384, false], ['rot_TORQUE', 1280, 512, 384, 384, false],
      ['rot_PUMAP', 1664, 512, 384, 384, false],
      ['tag_DIFF', 0, 1024, 256, 80, false],  ['tag_SOC', 256, 1024, 256, 80, false],
      ['tag_TORQUE', 512, 1024, 256, 80, false], ['tag_PUMAP', 768, 1024, 256, 80, false],
      ['tag_STRAT', 1024, 1024, 256, 80, false], ['tag_ENTRY', 1280, 1024, 256, 80, false],
      ['tag_BBAL', 1536, 1024, 256, 80, false],  ['tag_MID', 1792, 1024, 256, 80, false],
      ['tag_EXIT', 0, 1104, 256, 80, false],  ['tag_FAIL', 256, 1104, 256, 80, false],
      ['tag_RAIN', 512, 1104, 256, 80, false],
      ['scale_ENTRY', 0, 1280, 128, 256, false], ['scale_BBAL', 128, 1280, 128, 256, false],
      ['scale_MID', 256, 1280, 128, 256, false], ['scale_EXIT', 384, 1280, 128, 256, false],
      ['rear_plate', 512, 1280, 512, 256, false],
      ['pad_plus', 1024, 1280, 128, 128, false], ['pad_minus', 1152, 1280, 128, 128, false],
      ['led_strip', 1280, 1280, 640, 88, false],
      ['marshal_L', 0, 1568, 128, 320, false], ['marshal_R', 128, 1568, 128, 320, false],
    ];
    for (const [label, x0, y0, w, h, darkInk] of cells) {
      let opaque = 0;
      let ink = 0;
      for (let y = y0; y < y0 + h; y += 2) {
        for (let x = x0; x < x0 + w; x += 2) {
          const i = (y * 2048 + x) * 4;
          if (d[i + 3] > 180) {
            opaque++;
            const lum = (d[i] + d[i + 1] + d[i + 2]) / 3;
            if (darkInk ? lum < 50 : lum > 160) ink++;
          }
        }
      }
      assert.ok(opaque > 50, `atlas cell ${label} is unexpectedly empty (${opaque} opaque samples)`);
      assert.ok(ink > 15, `atlas cell ${label} lacks high-contrast ${darkInk ? 'dark' : 'bright'} ink (${ink} samples)`);
    }
    return `2048x2048 & 1024x1024, ${cells.length} atlas regions verified`;
  });

  // 4. PCU-8D telemetry display rendering across Race, Pit Limiter, Showroom, and empty states
  const { createMaterials } = await import('../js/drive/cockpit/materials.js');
  const { createLabels, createDisplay } = await import('../js/drive/cockpit/labels.js');
  const team = { short: 'TST', name: 'Test Team', color: '#ff8000', color2: '#101014', accent: '#101014' };
  const mats = createMaterials({ quality: 'high', team });
  const labels = createLabels({ team });
  const display = createDisplay({});
  disposables.push(mats, labels, display);

  await run('PCU-8D display: 1024x614 states & dynamic redraw', () => {
    assert.equal(display.canvas.width, 1024);
    assert.equal(display.canvas.height, 614);
    const snap = () => Uint8Array.from(display.canvas.getContext('2d').getImageData(0, 0, 1024, 614).data);
    const diffPixels = (a, b) => {
      let n = 0;
      for (let i = 0; i < a.length; i += 4) if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) n++;
      return n;
    };

    display.draw({}); // Empty fallback must never throw
    display.draw({
      speed: 82, gear: 7, gearText: '7', rpm: 0.91, delta: -0.248, cur: 41.8, last: 84.312, best: 83.904,
      lap: 12, laps: 52, pos: 1, ers: 0.78, ot: true, aero: 'straight', compound: 'S',
      temps: [96, 98, 93, 94], wear: [0.18, 0.21, 0.15, 0.16], fuel: 34.2, bias: 57.5, mode: 'RACE', flag: '#2ee06a', valid: true,
    });
    const racePx = snap();

    display.draw({
      speed: 22.1, gear: 2, gearText: '2', rpm: 0.62, delta: +0.614, cur: 18.2, last: 85.102, best: 83.904,
      lap: 14, laps: 52, pos: 3, ers: 0.32, ot: false, aero: 'corner', limiter: true, compound: 'I',
      temps: [74, 76, 72, 73], wear: [0.68, 0.71, 0.64, 0.66], fuel: 4.5, bias: 55.0, mode: 'RACE', flag: '#facc15', valid: false,
    });
    const pitPx = snap();

    display.draw({
      speed: 0, gear: 0, gearText: 'N', rpm: 4200, delta: 0, cur: 0, last: 0, best: 0,
      lap: 1, laps: 1, pos: 1, ers: 1.0, ot: false, aero: 'corner', compound: 'M',
      temps: [85, 85, 85, 85], wear: [0, 0, 0, 0], fuel: 15.0, bias: 56.0, mode: 'QUALI',
    });
    const showroomPx = snap();

    assert.ok(diffPixels(racePx, pitPx) > 40000, 'Race vs Pit Limiter display renders did not materially update');
    assert.ok(diffPixels(racePx, showroomPx) > 40000, 'Race vs Showroom display renders did not materially update');
    return `1024x614, Race/Pit/Showroom states distinct`;
  });

  // 5. buildWheel runtime animation, material wiring, KTX2-friendly loader intact, and view switching
  await run('buildWheel: controls, animations, LOD proxy & material wiring', async () => {
    const wheelSrc = fs.readFileSync(path.join(ROOT_DIR, 'js/drive/cockpit/wheel.js'), 'utf8');
    assert.ok(!wheelSrc.includes('tryKtx2: false'), 'wheel.js must keep tryKtx2 enabled for production KTX2 resolution');

    const { buildWheel } = await import('../js/drive/cockpit/wheel.js');
    const w = await buildWheel({ mats, labels, display, quality: 'high' });
    disposables.push(w);

    assert.ok(w.screen && w.glass && w.leds.length === 1, 'wheel missing screen, glass, or consolidated LED mesh');
    assert.equal(w.screen.material.emissiveMap, display.texture, 'screen emissiveMap must bind display.texture');
    const decalMesh = w.group.getObjectByName('Wheel_Merged_decal');
    assert.ok(decalMesh && decalMesh.material.emissiveMap, 'decal material must retain emissiveMap for shadowed cockpit legibility');

    // Verify draw call consolidation stays lean (12 merged buckets + 2 screen/glass + 14 live paddle meshes = 28)
    let visibleDetail = 0;
    w.group.traverse((o) => { if (o.isMesh && o.visible) visibleDetail++; });
    assert.ok(visibleDetail <= 30, `too many visible cockpit wheel draw calls: ${visibleDetail}`);

    // Verify live button press mutates merged vertex Z and restores cleanly
    const btnMesh = w.group.getObjectByName('Wheel_Merged_button_vcol');
    const btnBefore = Float32Array.from(btnMesh.geometry.attributes.position.array);
    assert.equal(w.press('Button_OT', true), true);
    const btnPressed = btnMesh.geometry.attributes.position.array;
    let movedBtn = 0;
    for (let i = 2; i < btnBefore.length; i += 3) if (Math.abs(btnPressed[i] - btnBefore[i]) > 0.0015) movedBtn++;
    assert.ok(movedBtn > 10, `Button_OT press did not translate vertices (${movedBtn})`);
    assert.equal(w.press('Button_OT', false), true);
    let maxRestoreErr = 0;
    for (let i = 0; i < btnBefore.length; i++) maxRestoreErr = Math.max(maxRestoreErr, Math.abs(btnMesh.geometry.attributes.position.array[i] - btnBefore[i]));
    assert.ok(maxRestoreErr < 1e-6, `Button_OT release did not restore exact rest geometry: ${maxRestoreErr}`);

    // Verify rotary detent animation rotates vertices cleanly and restores at detent 0
    const knurlMesh = w.group.getObjectByName('Wheel_Merged_knurl');
    const knurlBefore = Float32Array.from(knurlMesh.geometry.attributes.position.array);
    assert.equal(w.setRotary(0, 4), true);
    let movedRot = 0;
    for (let i = 0; i < knurlBefore.length; i += 3) {
      if (Math.hypot(knurlMesh.geometry.attributes.position.array[i] - knurlBefore[i], knurlMesh.geometry.attributes.position.array[i + 1] - knurlBefore[i + 1]) > 0.001) movedRot++;
    }
    assert.ok(movedRot > 20, `Rotary_0 detent 4 did not rotate vertices (${movedRot})`);
    assert.equal(w.setRotary(0, 0), true);

    // The roller's X axis is tilted on the faceplate. The toggle must
    // retain its colored tip, rotate on the mount, and restore exactly.
    assert.equal(w.setThumb(1, 3), true);
    assert.notDeepEqual(knurlMesh.geometry.attributes.position.array, knurlBefore);
    assert.equal(w.setThumb(1, 0), true);
    assert.deepEqual(knurlMesh.geometry.attributes.position.array, knurlBefore);
    const caps = btnMesh.geometry.attributes.position.array;
    const beforeToggle = caps.slice();
    assert.equal(w.setToggle(1, true), true);
    assert.notDeepEqual(caps, beforeToggle);
    assert.equal(w.setToggle(1, false), true);
    assert.deepEqual(caps, beforeToggle);

    // Verify paddles, clutches, LEDs DataTexture, and chase proxy LOD toggle
    const pUp = w.group.getObjectByName('Paddle_Up');
    // Check actual millimetres at the free end, not rotation around the
    // previous (incorrect) mesh-center origin. The clevis must not walk.
    const clevis = new THREE.Vector3(-0.028, 0.022, 0.034);
    const tip = new THREE.Vector3(-0.137, 0.022, 0.0386);
    const localTip = pUp.worldToLocal(tip.clone());
    assert.ok(pUp.position.distanceTo(clevis) < 1e-6);
    const original = glbScene.getObjectByName('Paddle_Up');
    const originalBox = new THREE.Box3().setFromObject(original);
    const mountedBox = new THREE.Box3().setFromObject(pUp);
    assert.ok(originalBox.min.distanceTo(mountedBox.min) < 1e-6 && originalBox.max.distanceTo(mountedBox.max) < 1e-6,
      'hinge correction moved the blade at rest');
    w.shift(1);
    const stroke = tip.z - pUp.localToWorld(localTip.clone()).z;
    assert.ok(stroke > 0.0025 && stroke < 0.003, 'upshift must move the blade tip 2.5–3 mm towards the driver');
    assert.ok(pUp.getWorldPosition(new THREE.Vector3()).distanceTo(clevis) < 1e-6);
    w.update(0.25);
    assert.ok(pUp.localToWorld(localTip.clone()).distanceTo(tip) < 1e-6, 'paddle did not spring back');
    w.setClutch(0.75, 0.5);
    assert.ok(w.group.getObjectByName('Clutch_L').rotation.y > 0);
    assert.ok(w.group.getObjectByName('Clutch_R').rotation.y < 0);
    w.setLeds(4000);
    const ledBuf = w.leds[0].material.emissiveMap.image.data;
    const litCount = () => Array.from({ length: 15 }, (_, k) => ledBuf.slice(k * 4, k * 4 + 3).some(Boolean)).filter(Boolean).length;
    assert.equal(litCount(), 0, 'broadcast idle must not illuminate shift lights');
    w.setLeds(10500);
    const rawLit = litCount();
    assert.ok(rawLit > 0 && rawLit < 15);
    w.setLeds(0.18 + 0.82 * (10500 - 4000) / 8500);
    assert.equal(litCount(), rawLit, 'broadcast and driven cars must light the same segments');
    w.setLeds(12050, { time: 0 });
    const strobed = ledBuf[1];
    w.setLeds(12050, { time: 0.09 });
    assert.ok(ledBuf[1] > strobed && litCount() === 15, 'shift cue must pulse at the shift point');
    w.setLeds(0.94, { time: 1, flag: new THREE.Color(1, 0.8, 0), status: new THREE.Color(0.6, 0.2, 1) });
    assert.ok(ledBuf[0] > 0 || ledBuf[1] > 0 || ledBuf[2] > 0, 'shift LED 0 failed to illuminate at 0.94 rpm');
    assert.ok(ledBuf[15 * 4] > 0 && ledBuf[18 * 4] > 0, 'side marshal LEDs failed to illuminate');

    w.setView('chase');
    let proxyVis = 0, detailVis = 0;
    w.group.traverse((o) => {
      if (!o.isMesh || !o.visible) return;
      if (o.name.startsWith('Wheel_ExteriorProxy')) proxyVis++; else detailVis++;
    });
    assert.ok(proxyVis >= 2 && detailVis === 0, `chase view proxy swap failed (proxy=${proxyVis}, detail=${detailVis})`);
    w.setView('cockpit');

    // Low quality tier selects 1024x1024 print atlas cleanly
    const wLow = await buildWheel({ mats, labels, display, quality: 'low' });
    disposables.push(wLow);
    const lowDec = wLow.group.getObjectByName('Wheel_Merged_decal');
    assert.equal(lowDec.material.map.image.width, 1024, 'low quality tier must load 1024px print atlas');
    return `${visibleDetail} draw calls, press/rotary/paddle/LED/LOD verified`;
  });

  console.log(out.join('\n'));
} finally {
  for (const item of disposables.reverse()) {
    try { if (item && typeof item.dispose === 'function') item.dispose(); } catch { /* ignore */ }
  }
  setFetchImpl(null);
}
