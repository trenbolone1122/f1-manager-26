// Node check: every drive cockpit part builds from real game assets, has finite positions and normals,
// decoded textures, sane bounds, and outward faces.
// Run: node tests/cockpit-build.mjs
import assert from 'node:assert/strict';
import { resolveObjectURL } from 'node:buffer';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import * as G from '../js/drive/kit/geo.js';
import './support/node-canvas.mjs';

// MeshoptDecoder expects a browser-like self global in Node.
if (typeof globalThis.self === 'undefined') globalThis.self = globalThis;

const require = createRequire(import.meta.url);
const NC = require('@napi-rs/canvas');
const ROOT_URL = new URL('../', import.meta.url);

// Extend node-canvas Image so loadTextureAsync and THREE.GLTFLoader can decode blob:, data:, and file: images.
const BaseImage = globalThis.Image;
class CockpitNodeImage extends BaseImage {
  constructor() {
    super();
    this._listeners = { load: new Set(), error: new Set() };
  }
  addEventListener(type, fn) {
    if (this._listeners[type]) this._listeners[type].add(fn);
  }
  removeEventListener(type, fn) {
    if (this._listeners[type]) this._listeners[type].delete(fn);
  }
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
globalThis.Image = CockpitNodeImage;
const origCreateElement = globalThis.document.createElement.bind(globalThis.document);
globalThis.document.createElement = (tag) => (tag === 'img' ? new CockpitNodeImage() : origCreateElement(tag));
globalThis.document.createElementNS = (_ns, tag) => globalThis.document.createElement(tag);

const { setFetchImpl } = await import('../js/drive/perf/loaders.js');
setFetchImpl(async (url) => {
  const s = String(url);
  const clean = s.split('?')[0];
  let filePath;
  if (clean.startsWith('file:')) {
    filePath = fileURLToPath(clean);
  } else if (!clean.includes('://')) {
    filePath = fileURLToPath(new URL(clean.replace(/^\//, ''), ROOT_URL));
  } else {
    throw new Error('unexpected remote asset URL in Node test: ' + s);
  }
  if (!fs.existsSync(filePath)) {
    return {
      ok: false,
      status: 404,
      statusText: 'Not Found',
      headers: new Map(),
      async arrayBuffer() { return new ArrayBuffer(0); },
      async blob() { return new Blob([]); },
      async text() { return ''; },
    };
  }
  const buf = fs.readFileSync(filePath);
  return {
    ok: true,
    status: 200,
    statusText: 'OK',
    headers: new Map([['content-length', String(buf.byteLength)]]),
    async arrayBuffer() { return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength); },
    async blob() { return new Blob([buf]); },
    async text() { return buf.toString('utf8'); },
  };
});

export function checkGroup(group, name, box) {
  assert.ok(group && typeof group.traverse === 'function', `${name}: missing THREE.Object3D group`);
  let tris = 0, meshes = 0; const bb = new THREE.Box3();
  group.updateMatrixWorld(true);
  group.traverse(o => {
    if (!o.isMesh) return; meshes++;
    const g = o.geometry, p = g.attributes.position, n = g.attributes.normal;
    assert.ok(p && p.count > 0, `${name}/${o.name}: empty`);
    for (let k = 0; k < p.array.length; k++) assert.ok(Number.isFinite(p.array[k]), `${name}/${o.name}: non-finite position`);
    if (n) for (let k = 0; k < n.count; k++) { const l = Math.hypot(n.getX(k), n.getY(k), n.getZ(k)); assert.ok(Math.abs(l - 1) < 1e-3, `${name}/${o.name}: bad normal length ${l}`); }
    const inst = o.isInstancedMesh ? o.count : 1;
    if (g.index) {
      for (let k = 0; k < g.index.count; k++) {
        const idx = g.index.getX(k);
        assert.ok(idx >= 0 && idx < p.count, `${name}/${o.name}: index out of range`);
      }
      tris += g.index.count / 3 * inst;
    } else {
      tris += p.count / 3 * inst;
    }
    bb.union(new THREE.Box3().setFromObject(o));
  });
  assert.ok(meshes > 0, `${name}: no meshes found`);
  assert.ok(tris > 0, `${name}: no triangles found`);
  assert.ok(!bb.isEmpty(), `${name}: empty bounding box`);
  const s = bb.getSize(new THREE.Vector3());
  for (let k = 0; k < 3; k++) {
    assert.ok(Number.isFinite(bb.min.getComponent(k)) && Number.isFinite(bb.max.getComponent(k)), `${name}: non-finite bounds`);
    if (box) {
      assert.ok(s.getComponent(k) > 0, `${name}: degenerate zero size on axis ${k}`);
      assert.ok(s.getComponent(k) <= box[k], `${name}: size ${s.toArray().map(v => v.toFixed(3))} exceeds ${box}`);
    }
  }
  return { meshes, tris: Math.round(tris), size: s.toArray().map(v => +v.toFixed(3)), min: bb.min.toArray().map(v => +v.toFixed(3)), max: bb.max.toArray().map(v => +v.toFixed(3)) };
}

function checkTextures(group, name) {
  const seen = new Set();
  const slots = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'anisotropyMap', 'bumpMap'];
  group.traverse(o => {
    if (!o.isMesh || !o.material) return;
    const ms = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of ms) {
      if (!m) continue;
      for (const k of slots) {
        const tex = m[k];
        if (!tex || seen.has(tex)) continue;
        seen.add(tex);
        const im = tex.image;
        const w = im?.width || im?.naturalWidth || 0;
        const h = im?.height || im?.naturalHeight || 0;
        assert.ok(w > 0 && h > 0, `${name}/${o.name}/${k}: texture failed to decode (${w}x${h})`);
      }
    }
  });
  return seen.size;
}

const out = [];
const test = async (name, fn) => { const t0 = Date.now(); const info = await fn(); out.push(`ok  ${name}${info ? '  [' + info + ']' : ''}  (${Date.now() - t0} ms)`); };

const team = { short: 'TEST', name: 'Test Team', color: '#ff8000', color2: '#101014', accent: '#101014' };
const disposables = [];

try {
  await test('kit: closed parts face outwards', () => {
    for (const [nm, q] of [['box', G.box(0.2, 0.1, 0.05, 0.01)], ['tube', G.tube([G.V(0, 0, 0), G.V(0, 0.1, 0), G.V(0.1, 0.2, 0)], 0.02, 10, { roundA: true, roundB: true })], ['lathe', G.latheZ([[0.02, 0], [0.02, -0.01], [0.001, -0.012]], 12, { capA: true })], ['ellipsoid', G.ellipsoid(0.1, 0.05, 0.02, 8)], ['extrude', G.extrude(G.roundRect(0.1, 0.06, 0.01), 0, 0.02, { bevel: 0.003 })]]) {
      const g = G.geometry(q), p = g.attributes.position, n = g.attributes.normal, c = new THREE.Vector3(); g.computeBoundingBox(); g.boundingBox.getCenter(c);
      let outward = 0; for (let k = 0; k < p.count; k++) { if ((p.getX(k) - c.x) * n.getX(k) + (p.getY(k) - c.y) * n.getY(k) + (p.getZ(k) - c.z) * n.getZ(k) > 0) outward++; }
      assert.ok(outward / p.count > 0.9, `${nm}: only ${(outward / p.count * 100).toFixed(0)}% of normals face outwards`);
    }
  });

  const { createMaterials } = await import('../js/drive/cockpit/materials.js');
  const mats = createMaterials({ quality: 'high', team });
  disposables.push(mats);
  await test('materials: maps bake', () => {
    assert.ok(mats.textures.length > 0, 'materials produced no textures');
    for (const tex of mats.textures) {
      const im = tex.image;
      assert.ok(im && im.width > 0 && im.height > 0, 'baked material texture has invalid dimensions');
    }
    return `${mats.textures.length} textures`;
  });

  const { createLabels, createDisplay } = await import('../js/drive/cockpit/labels.js');
  const labels = createLabels({ team });
  const display = createDisplay({});
  disposables.push(labels, display);
  await test('labels and display: canvases paint', () => {
    assert.equal(labels.texture.image.width, 2048);
    assert.equal(labels.texture.image.height, 2048);
    assert.equal(display.texture.image.width, 1024);
    assert.equal(display.texture.image.height, 614);
    const rect = labels.rect('cap-ot');
    assert.ok(Array.isArray(rect) && rect.length === 4 && rect[2] > rect[0] && rect[3] > rect[1], 'invalid cap-ot rect');
    display.draw({
      speed: 74, gear: 6, gearText: '6', rpm: 0.88, delta: -0.145, cur: 42.3, last: 88.4, best: 87.9,
      lap: 2, laps: 5, pos: 1, ers: 0.72, ot: true, aero: 'straight', compound: 'S',
      temps: [94, 95, 92, 91], wear: [0.12, 0.14, 0.11, 0.13], fuel: 36.5, bias: 57.5, mode: 'RACE', flag: '#2ee06a',
    });
    return `atlas ${labels.texture.image.width}x${labels.texture.image.height}, display ${display.texture.image.width}x${display.texture.image.height}`;
  });

  let wheelPart = null;
  await test('steering wheel builds', async () => {
    const { buildWheel } = await import('../js/drive/cockpit/wheel.js');
    const w = await buildWheel({ mats, labels, display, quality: 'high' });
    wheelPart = w;
    disposables.push(w);
    const r = checkGroup(w.group, 'wheel', [0.34, 0.23, 0.15]);
    const texCount = checkTextures(w.group, 'wheel');
    assert.ok(w.screen && w.glass, 'wheel missing screen or glass mesh');
    assert.ok(w.grip && w.grip.L && w.grip.R, 'wheel missing grip coordinates');
    assert.ok(w.tris > 0, 'wheel reported zero triangles');
    w.setLeds(0.9, { time: 1 });
    w.press('Button_OT', true);
    w.shift(1);
    w.setClutch(0.4, 0.2);
    w.setRotary(0, 3);
    w.update(0.016);
    w.setView('chase');
    w.setView('cockpit');
    return `${r.meshes} meshes, ${r.tris} tris, ${texCount} tex, ${r.size.join(' x ')} m`;
  });

  await test('tub builds', async () => {
    const { buildTub } = await import('../js/drive/cockpit/tub.js');
    const tub = await buildTub({ mats, labels, quality: 'high', team });
    disposables.push(tub);
    const r = checkGroup(tub.group, 'tub', [0.8, 0.8, 1.6]);
    const texCount = checkTextures(tub.group, 'tub');
    tub.setView('cockpit');
    tub.update(0.016, { view: 'cockpit', time: 1, wet: 0, rain: 0 });
    return `${r.meshes} meshes, ${r.tris} tris, ${texCount} tex, ${r.size.join(' x ')} m, y ${r.min[1]}..${r.max[1]}, z ${r.min[2]}..${r.max[2]}`;
  });

  await test('controls builds', async () => {
    const { buildControls } = await import('../js/drive/cockpit/controls.js');
    const ctl = await buildControls({ mats, quality: 'high' });
    disposables.push(ctl);
    const r = checkGroup(ctl.group, 'controls', [0.45, 0.45, 0.75]);
    const texCount = checkTextures(ctl.group, 'controls');
    ctl.setView('cockpit');
    ctl.setMarshal('yellow');
    ctl.setBias(58);
    ctl.update(0.016, { angle: 0.4, body: { brake: 0.5, throttle: 0.3 }, time: 1, flag: 'yellow' });
    return `${r.meshes} meshes, ${r.tris} tris, ${texCount} tex, ${r.size.join(' x ')} m, y ${r.min[1]}..${r.max[1]}, z ${r.min[2]}..${r.max[2]}`;
  });

  await test('driver builds', async () => {
    const { buildDriver } = await import('../js/drive/cockpit/driver.js');
    const steer = new THREE.Group();
    steer.position.set(0, 0.602, 0.632);
    steer.rotation.order = 'XZY';
    steer.rotation.x = 0.22;
    steer.add(wheelPart.group);
    const d = await buildDriver({ mats, labels, quality: 'high', team, steer, wheel: wheelPart });
    disposables.push(d);
    await d.ready;
    const r = checkGroup(d.group, 'driver', [0.55, 0.80, 1.30]);
    const texCount = checkTextures(d.group, 'driver');
    assert.ok(d.gloveMetrics && d.gloveMetrics.left && d.gloveMetrics.right, 'driver missing glove metrics');

    const bodyRoot = d.group.getObjectByName('driver-body-untouched');
    const extProxy = d.group.getObjectByName('driver-ext-proxy');
    assert.ok(bodyRoot && extProxy, 'driver missing hero rig or exterior proxy');

    d.setView('cockpit');
    assert.equal(bodyRoot.visible, true, 'cockpit view must show hero body');
    assert.equal(d.helmet.visible, false, 'cockpit view must hide helmet');
    assert.equal(extProxy.visible, false, 'cockpit view must hide exterior proxy');
    d.event({ type: 'shift', dir: 1 });
    d.update(0.016, { angle: 0.7, view: 'cockpit', time: 1, body: { brake: 0.6, throttle: 0.4, latG: 15, lonG: -8 } });
    checkGroup(d.group, 'driver-posed', [0.55, 0.80, 1.30]);

    d.setView('tcam');
    assert.equal(bodyRoot.visible, true, 'tcam view must show hero body');
    assert.equal(d.helmet.visible, true, 'tcam view must show helmet');
    assert.equal(extProxy.visible, false, 'tcam view must hide exterior proxy');

    d.setView('chase');
    assert.equal(bodyRoot.visible, false, 'chase view must hide hero body');
    assert.equal(extProxy.visible, true, 'chase view must show exterior proxy');
    return `${r.meshes} meshes, ${r.tris} tris, ${texCount} tex, ${r.size.join(' x ')} m, y ${r.min[1]}..${r.max[1]}, z ${r.min[2]}..${r.max[2]}`;
  });

  await test('cockpit assembly builds', async () => {
    const { createCockpit } = await import('../js/drive/cockpit/index.js');
    const chassis = new THREE.Group();
    const car = {
      chassis,
      group: chassis,
      team,
      driver: { code: 'DRV', num: 1, name: 'Test Driver' },
      steering: { pos: [0, 0.602, 0.632], tilt: 0.22 },
    };
    const ck = await createCockpit({ car, world: null, renderer: null, quality: 'high', mirrorSize: 0 });
    disposables.push(ck);
    await ck.ready;

    const stats = ck.stats();
    assert.ok(stats.wheelTris > 0 && stats.driverTris > 0 && stats.tubTris > 0 && stats.controlsTris > 0 && stats.textures > 0, 'invalid cockpit stats');
    const standIn = ck.group.getObjectByName('Cockpit_Controls');
    if (standIn) assert.equal(standIn.visible, false, 'tub stand-in controls mesh should be hidden when controls mount');

    const dummyWorld = {
      phase: 'racing', mode: 'race',
      timing: { best: 90, delta: -0.12, cur: 45, last: 91, valid: true, lap: 1, totalLaps: 5, pos: 1 },
    };
    const dummyBody = {
      isPlayer: true, steerAngle: 0.15, speed: 68, gear: 5, reverse: false, rpm: 0.85,
      offTrack: false, overtakeActive: false, aero: 'corner', ers: 0.7, limiter: false,
      brake: 0.2, throttle: 0.8, latG: 18, lonG: -6, fuelKg: 42,
      tyres: { compound: 'S', temp: [92, 93, 91, 90], wear: [0.1, 0.1, 0.12, 0.12] },
    };
    for (const view of ['cockpit', 'tcam', 'chase']) {
      ck.setView(view);
      ck.event({ type: 'shift', dir: 1 });
      ck.update(0.016, { body: dummyBody, world: dummyWorld, wet: 0, rain: 0 });
    }
    // Exercise real assembly wiring, not just the wheel's inspection controls.
    const up = ck.wheel.group.getObjectByName('Paddle_Up');
    const down = ck.wheel.group.getObjectByName('Paddle_Down');
    const shaft = ck.controls.group.getObjectByName('Column_Shaft');
    const steer = ck.group.getObjectByName('drive-steer');
    let displayed = null;
    const draw = ck.display.draw;
    ck.display.draw = page => { displayed = { ...page }; draw(page); };
    dummyBody.brakeBias = 0.58;
    const step = () => ck.update(0.08, { body: dummyBody, world: dummyWorld });
    ck.setView('cockpit');
    ck.event({ type: 'shift', dir: 1 });
    step();
    assert.ok(up.rotation.y < -0.024 && Math.abs(down.rotation.y) < 1e-6, 'live upshift pulls only the right paddle');
    assert.ok(Math.abs(displayed.bias - 58) < 1e-6, 'front brake fraction must display as percent');
    assert.equal(displayed.gearText, '5');
    assert.equal(shaft.rotation.z, steer.rotation.z, 'column must not lag behind the wheel');
    step();
    assert.ok(Math.abs(up.rotation.y) < 1e-6, 'paddle returns with the shift fingers');
    const dials = [], select = ck.wheel.selectRotary;
    ck.wheel.selectRotary = (i, detent) => { dials[i] = detent; return select(i, detent); };
    dummyBody.isPlayer = false;
    dummyBody.energy = 'harvest';
    dummyBody.pace = 'attack';
    dummyBody.gear = 4;
    dummyBody.steerAngle = -0.2;
    dummyWorld.flag = 'vsc';
    step();
    assert.ok(down.rotation.y > 0.024, 'gear edge from broadcast or pit data pulls the left paddle');
    assert.equal(shaft.rotation.z, steer.rotation.z);
    assert.equal(displayed.status, 'VSC');
    assert.equal(displayed.energy, 'harvest');
    assert.equal(dials[2], 1, 'SOC selector must show harvest');
    assert.equal(dials[4], 12, 'power map must show attack');
    ck.setView('chase');
    assert.ok(Math.abs(down.rotation.y) < 1e-6, 'camera cut must release any held shift');
    const r = checkGroup(ck.group, 'cockpit', [0.8, 0.85, 1.4]);
    const texCount = checkTextures(ck.group, 'cockpit');
    return `${r.meshes} meshes, ${r.tris} tris, ${texCount} tex, ${r.size.join(' x ')} m`;
  });

  console.log(out.join('\n'));
} finally {
  for (const item of disposables.reverse()) {
    try { if (item && typeof item.dispose === 'function') item.dispose(); } catch { /* ignore */ }
  }
  setFetchImpl(null);
}
