/**
 * stage-kit.js — Shared procedural PBR textures and CAD-grade Three.js geometry
 * builders for high-detail Liveries 3D studio assets (pit wall, paddock, etc.).
 *
 * All textures are generated in code and cached once per session so repeated team
 * switches render fast without leaking GPU buffers.
 */
import * as THREE from 'three';

const _texCache = new Map();

function makeCanvas(w, h) {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  return cv;
}

function wrapRepeat(tex, rx = 1, ry = 1, srgb = false) {
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(rx, ry);
  tex.anisotropy = 8;
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function cached(key, factory) {
  if (_texCache.has(key)) return _texCache.get(key);
  const val = factory();
  _texCache.set(key, val);
  return val;
}

/**
 * 2x2 twill carbon-fiber weave (albedo + bump + roughness maps).
 */
export function getCarbonTextures(rx = 6, ry = 6) {
  const base = cached('carbon_base', () => {
    const S = 128;
    const cMap = makeCanvas(S, S);
    const cBump = makeCanvas(S, S);
    const cRough = makeCanvas(S, S);
    const xm = cMap.getContext('2d');
    const xb = cBump.getContext('2d');
    const xr = cRough.getContext('2d');

    xm.fillStyle = '#14171e';
    xm.fillRect(0, 0, S, S);
    xb.fillStyle = '#505050';
    xb.fillRect(0, 0, S, S);
    xr.fillStyle = '#686868';
    xr.fillRect(0, 0, S, S);

    const cell = 8; // 16x16 cells across 128px
    for (let gy = 0; gy < S / cell; gy++) {
      for (let gx = 0; gx < S / cell; gx++) {
        const phase = (gx + gy) % 4;
        const isWarp = phase === 0 || phase === 1;
        const x = gx * cell;
        const y = gy * cell;
        // Subtle directional specular sheen across each tow
        const gradM = isWarp
          ? xm.createLinearGradient(x, y, x + cell, y)
          : xm.createLinearGradient(x, y, x, y + cell);
        if (isWarp) {
          gradM.addColorStop(0, '#161a22');
          gradM.addColorStop(0.5, '#2b313d');
          gradM.addColorStop(1, '#141820');
        } else {
          gradM.addColorStop(0, '#11141a');
          gradM.addColorStop(0.5, '#1e232c');
          gradM.addColorStop(1, '#101319');
        }
        xm.fillStyle = gradM;
        xm.fillRect(x + 0.5, y + 0.5, cell - 1, cell - 1);

        xb.fillStyle = isWarp ? '#d4d4d4' : '#8a8a8a';
        xb.fillRect(x + 1, y + 1, cell - 2, cell - 2);

        xr.fillStyle = isWarp ? '#484848' : '#767676';
        xr.fillRect(x + 0.5, y + 0.5, cell - 1, cell - 1);
      }
    }
    return { cMap, cBump, cRough };
  });

  return cached(`carbon_${rx}_${ry}`, () => ({
    map: wrapRepeat(new THREE.CanvasTexture(base.cMap), rx, ry, true),
    bumpMap: wrapRepeat(new THREE.CanvasTexture(base.cBump), rx, ry, false),
    roughnessMap: wrapRepeat(new THREE.CanvasTexture(base.cRough), rx, ry, false),
  }));
}

/**
 * Fine directional brushed aluminum / stainless steel bump + roughness.
 */
export function getBrushedMetalTextures(rx = 2, ry = 2) {
  const base = cached('brushed_base', () => {
    const S = 256;
    const cBump = makeCanvas(S, S);
    const cRough = makeCanvas(S, S);
    const xb = cBump.getContext('2d');
    const xr = cRough.getContext('2d');
    xb.fillStyle = '#808080';
    xb.fillRect(0, 0, S, S);
    xr.fillStyle = '#5a5a5a';
    xr.fillRect(0, 0, S, S);

    let seed = 1337;
    const rnd = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    for (let y = 0; y < S; y++) {
      const v = Math.round(108 + rnd() * 44);
      xb.fillStyle = `rgb(${v},${v},${v})`;
      xb.fillRect(0, y, S, 1);
      const rv = Math.round(70 + rnd() * 48);
      xr.fillStyle = `rgb(${rv},${rv},${rv})`;
      xr.fillRect(0, y, S, 1);
    }
    for (let i = 0; i < 420; i++) {
      const y = Math.floor(rnd() * S);
      const x = Math.floor(rnd() * S);
      const w = 18 + Math.floor(rnd() * 90);
      const v = rnd() > 0.5 ? 168 : 92;
      xb.fillStyle = `rgba(${v},${v},${v},0.32)`;
      xb.fillRect(x, y, w, 1);
    }
    return { cBump, cRough };
  });

  return cached(`brushed_${rx}_${ry}`, () => ({
    bumpMap: wrapRepeat(new THREE.CanvasTexture(base.cBump), rx, ry, false),
    roughnessMap: wrapRepeat(new THREE.CanvasTexture(base.cRough), rx, ry, false),
  }));
}

/**
 * Perforated/louvred dark equipment rack vent texture.
 */
export function getVentTextures(rx = 3, ry = 2) {
  const base = cached('vent_base', () => {
    const W = 256, H = 128;
    const cMap = makeCanvas(W, H);
    const cBump = makeCanvas(W, H);
    const xm = cMap.getContext('2d');
    const xb = cBump.getContext('2d');
    xm.fillStyle = '#1b1f27';
    xm.fillRect(0, 0, W, H);
    xb.fillStyle = '#c8c8c8';
    xb.fillRect(0, 0, W, H);
    const rows = 8;
    const rowH = H / rows;
    for (let r = 0; r < rows; r++) {
      const y = r * rowH + 3;
      const sh = rowH - 6;
      xm.fillStyle = '#07090d';
      xm.fillRect(10, y, W - 20, sh * 0.65);
      xm.fillStyle = '#2b313e';
      xm.fillRect(10, y + sh * 0.65, W - 20, sh * 0.35);

      xb.fillStyle = '#1c1c1c';
      xb.fillRect(10, y, W - 20, sh * 0.62);
      xb.fillStyle = '#f0f0f0';
      xb.fillRect(10, y + sh * 0.62, W - 20, sh * 0.30);
    }
    return { cMap, cBump };
  });
  return cached(`vent_${rx}_${ry}`, () => ({
    map: wrapRepeat(new THREE.CanvasTexture(base.cMap), rx, ry, true),
    bumpMap: wrapRepeat(new THREE.CanvasTexture(base.cBump), rx, ry, false),
  }));
}

/**
 * Taut woven tensile fabric / matte technical textile bump + roughness.
 */
export function getFabricTextures(rx = 8, ry = 8) {
  const base = cached('fabric_base', () => {
    const S = 128;
    const cBump = makeCanvas(S, S);
    const xb = cBump.getContext('2d');
    xb.fillStyle = '#7c7c7c';
    xb.fillRect(0, 0, S, S);
    for (let y = 0; y < S; y += 4) {
      for (let x = 0; x < S; x += 4) {
        const hi = ((x + y) / 4) % 2 === 0;
        xb.fillStyle = hi ? '#a4a4a4' : '#646464';
        xb.fillRect(x, y, 3, 2);
        xb.fillStyle = hi ? '#6c6c6c' : '#9c9c9c';
        xb.fillRect(x, y + 2, 2, 2);
      }
    }
    return { cBump };
  });
  return cached(`fabric_${rx}_${ry}`, () => ({
    bumpMap: wrapRepeat(new THREE.CanvasTexture(base.cBump), rx, ry, false),
  }));
}

/**
 * Ribbed anti-fatigue rubber / diamond-plate decking texture.
 */
export function getDeckRubberTextures(rx = 8, ry = 3) {
  const base = cached('deck_rubber_base', () => {
    const S = 128;
    const cMap = makeCanvas(S, S);
    const cBump = makeCanvas(S, S);
    const xm = cMap.getContext('2d');
    const xb = cBump.getContext('2d');
    xm.fillStyle = '#181b22';
    xm.fillRect(0, 0, S, S);
    xb.fillStyle = '#484848';
    xb.fillRect(0, 0, S, S);
    for (let y = 0; y < S; y += 8) {
      xm.fillStyle = '#222630';
      xm.fillRect(0, y + 1, S, 3);
      xb.fillStyle = '#d0d0d0';
      xb.fillRect(0, y + 1, S, 3);
    }
    return { cMap, cBump };
  });
  return cached(`deck_rubber_${rx}_${ry}`, () => ({
    map: wrapRepeat(new THREE.CanvasTexture(base.cMap), rx, ry, true),
    bumpMap: wrapRepeat(new THREE.CanvasTexture(base.cBump), rx, ry, false),
  }));
}

/**
 * Heavy commercial transporter truck tyre tread texture (circumferential ribs + sipes).
 */
export function getTruckTreadTextures() {
  return cached('truck_tread', () => {
    const W = 256, H = 512;
    const cMap = makeCanvas(W, H);
    const cBump = makeCanvas(W, H);
    const xm = cMap.getContext('2d');
    const xb = cBump.getContext('2d');

    xm.fillStyle = '#1b1d22';
    xm.fillRect(0, 0, W, H);
    xb.fillStyle = '#d4d4d4';
    xb.fillRect(0, 0, W, H);

    // 4 deep circumferential grooves
    const grooves = [44, 100, 156, 212];
    for (const gx of grooves) {
      xm.fillStyle = '#090a0d';
      xm.fillRect(gx - 7, 0, 14, H);
      xb.fillStyle = '#181818';
      xb.fillRect(gx - 7, 0, 14, H);
    }
    // Shoulder blocks and angled traction sipes
    const pitch = 24;
    for (let y = 0; y < H; y += pitch) {
      // Left & right shoulder notches
      xm.fillStyle = '#0c0d11';
      xb.fillStyle = '#282828';
      xm.fillRect(0, y + 2, 34, 7);
      xb.fillRect(0, y + 2, 34, 7);
      xm.fillRect(W - 34, y + 12, 34, 7);
      xb.fillRect(W - 34, y + 12, 34, 7);

      // Center rib zigzag sipes
      xm.strokeStyle = '#0d0f13';
      xm.lineWidth = 4;
      xb.strokeStyle = '#2c2c2c';
      xb.lineWidth = 4;
      for (const cx of [72, 128, 184]) {
        xm.beginPath();
        xm.moveTo(cx - 16, y + 4);
        xm.lineTo(cx + 16, y + 13);
        xm.stroke();
        xb.beginPath();
        xb.moveTo(cx - 16, y + 4);
        xb.lineTo(cx + 16, y + 13);
        xb.stroke();
      }
    }
    return {
      map: wrapRepeat(new THREE.CanvasTexture(cMap), 1, 3, true),
      bumpMap: wrapRepeat(new THREE.CanvasTexture(cBump), 1, 3, false),
    };
  });
}

/**
 * Warm architectural timber decking planks for hospitality terrace.
 */
export function getTimberDeckTextures(rx = 4, ry = 2) {
  const base = cached('timber_base', () => {
    const W = 256, H = 256;
    const cMap = makeCanvas(W, H);
    const cBump = makeCanvas(W, H);
    const xm = cMap.getContext('2d');
    const xb = cBump.getContext('2d');
    const planks = 8;
    const ph = H / planks;
    const tones = ['#6a4c35', '#76553b', '#604530', '#715138', '#684a33', '#7a593f', '#634731', '#6e4f36'];
    for (let i = 0; i < planks; i++) {
      const y = i * ph;
      xm.fillStyle = tones[i % tones.length];
      xm.fillRect(0, y, W, ph - 2);
      xm.fillStyle = '#2b1e14';
      xm.fillRect(0, y + ph - 2, W, 2);

      xb.fillStyle = '#c4c4c4';
      xb.fillRect(0, y, W, ph - 2);
      xb.fillStyle = '#242424';
      xb.fillRect(0, y + ph - 2, W, 2);

      // Subtle wood grain streaks
      xm.fillStyle = 'rgba(38,22,12,0.16)';
      for (let g = 0; g < 6; g++) {
        xm.fillRect(0, y + 3 + g * 4, W, 1.2);
      }
    }
    return { cMap, cBump };
  });
  return cached(`timber_${rx}_${ry}`, () => ({
    map: wrapRepeat(new THREE.CanvasTexture(base.cMap), rx, ry, true),
    bumpMap: wrapRepeat(new THREE.CanvasTexture(base.cBump), rx, ry, false),
  }));
}

/**
 * Centered bevelled box geometry (ExtrudeGeometry with chamfered/rounded corners)
 * so every structural panel and enclosure catches realistic studio speculars.
 */
export function createBeveledBox(w, h, d, radius = 0.014, bevel = 0.008, bevelSegs = 2) {
  const r = Math.min(radius, w * 0.42, h * 0.42);
  const b = Math.min(bevel, d * 0.38, r * 0.9);
  const innerD = Math.max(0.001, d - 2 * b);
  const hw = Math.max(0.001, w * 0.5 - b);
  const hh = Math.max(0.001, h * 0.5 - b);
  const rr = Math.min(r, hw * 0.95, hh * 0.95);

  const s = new THREE.Shape();
  s.moveTo(-hw + rr, -hh);
  s.lineTo(hw - rr, -hh);
  if (rr > 0.0005) s.quadraticCurveTo(hw, -hh, hw, -hh + rr);
  s.lineTo(hw, hh - rr);
  if (rr > 0.0005) s.quadraticCurveTo(hw, hh, hw - rr, hh);
  s.lineTo(-hw + rr, hh);
  if (rr > 0.0005) s.quadraticCurveTo(-hw, hh, -hw, hh - rr);
  s.lineTo(-hw, -hh + rr);
  if (rr > 0.0005) s.quadraticCurveTo(-hw, -hh, -hw + rr, -hh);

  const geo = new THREE.ExtrudeGeometry(s, {
    depth: innerD,
    bevelEnabled: b > 0.0005,
    bevelThickness: b,
    bevelSize: b,
    bevelSegments: bevelSegs,
    curveSegments: Math.max(4, bevelSegs * 3),
  });
  geo.translate(0, 0, -innerD * 0.5);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Rounded-rectangle hollow perimeter frame extruded along Z (centered at origin).
 */
export function createHollowFrame(outerW, outerH, borderW, depth, bevel = 0.004, bevelSegs = 2) {
  const hw = outerW * 0.5, hh = outerH * 0.5;
  const r = Math.min(borderW * 0.65, 0.018);
  const s = new THREE.Shape();
  s.moveTo(-hw + r, -hh);
  s.lineTo(hw - r, -hh);
  s.quadraticCurveTo(hw, -hh, hw, -hh + r);
  s.lineTo(hw, hh - r);
  s.quadraticCurveTo(hw, hh, hw - r, hh);
  s.lineTo(-hw + r, hh);
  s.quadraticCurveTo(-hw, hh, -hw, hh - r);
  s.lineTo(-hw, -hh + r);
  s.quadraticCurveTo(-hw, -hh, -hw + r, -hh);

  const iw = Math.max(0.004, hw - borderW);
  const ih = Math.max(0.004, hh - borderW);
  const hole = new THREE.Path();
  hole.moveTo(-iw, -ih);
  hole.lineTo(iw, -ih);
  hole.lineTo(iw, ih);
  hole.lineTo(-iw, ih);
  hole.closePath();
  s.holes.push(hole);

  const b = Math.min(bevel, depth * 0.35);
  const innerD = Math.max(0.001, depth - 2 * b);
  const geo = new THREE.ExtrudeGeometry(s, {
    depth: innerD,
    bevelEnabled: b > 0.0004,
    bevelThickness: b,
    bevelSize: b * 0.75,
    bevelSegments: bevelSegs,
    curveSegments: 6,
  });
  geo.translate(0, 0, -innerD * 0.5);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Smooth tube sweep along a list of [x, y, z] points.
 */
export function createTubeSweep(pts, radius, tubularSegs = 20, radialSegs = 8, closed = false) {
  const v3 = pts.map(p => new THREE.Vector3(p[0], p[1], p[2]));
  const curve = new THREE.CatmullRomCurve3(v3, closed, 'catmullrom', 0.35);
  return new THREE.TubeGeometry(curve, tubularSegs, radius, radialSegs, closed);
}

/**
 * Smooth cylindrical strut connecting two 3D points (returned as a ready Mesh).
 */
const _upY = new THREE.Vector3(0, 1, 0);
const _tmpA = new THREE.Vector3();
const _tmpB = new THREE.Vector3();
const _tmpDir = new THREE.Vector3();
const _tmpQ = new THREE.Quaternion();
const _tmpM = new THREE.Matrix4();
const _tmpS = new THREE.Vector3();

export function matrixBetweenPoints(ax, ay, az, bx, by, bz, radius) {
  _tmpA.set(ax, ay, az);
  _tmpB.set(bx, by, bz);
  _tmpDir.subVectors(_tmpB, _tmpA);
  const len = _tmpDir.length();
  if (len < 1e-5) return null;
  _tmpDir.divideScalar(len);
  if (Math.abs(_tmpDir.dot(_upY)) > 0.9999) {
    _tmpQ.setFromAxisAngle(new THREE.Vector3(1, 0, 0), _tmpDir.y < 0 ? Math.PI : 0);
  } else {
    _tmpQ.setFromUnitVectors(_upY, _tmpDir);
  }
  const mid = _tmpA.clone().add(_tmpB).multiplyScalar(0.5);
  _tmpS.set(radius, len, radius);
  return new THREE.Matrix4().compose(mid, _tmpQ, _tmpS);
}

/**
 * Add an InstancedMesh from an array of Matrix4 transforms (1 draw call for
 * bolts, rivets, lug nuts, truss struts, clamps, eyelets, etc.).
 */
export function addInstanced(parent, geo, mat, matrices) {
  if (!matrices || matrices.length === 0) return null;
  const im = new THREE.InstancedMesh(geo, mat, matrices.length);
  for (let i = 0; i < matrices.length; i++) {
    im.setMatrixAt(i, matrices[i]);
  }
  im.instanceMatrix.needsUpdate = true;
  parent.add(im);
  return im;
}

/**
 * Build a transform matrix for a single fastener/pin/button placed at pos with optional Euler rot and scale.
 */
export function matTRS(x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) {
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz));
  m.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(sx, sy, sz));
  return m;
}

/**
 * Studio contact shadow disc (soft elliptical radial falloff on y=0).
 */
export function createContactShadow(width, depth, maxAlpha = 0.72) {
  const tex = cached(`shadow_disc_${Math.round(maxAlpha * 100)}`, () => {
    const cv = makeCanvas(160, 160);
    const c = cv.getContext('2d');
    const g = c.createRadialGradient(80, 80, 4, 80, 80, 76);
    g.addColorStop(0, `rgba(4,6,11,${maxAlpha})`);
    g.addColorStop(0.42, `rgba(4,6,11,${(maxAlpha * 0.62).toFixed(3)})`);
    g.addColorStop(0.75, `rgba(4,6,11,${(maxAlpha * 0.22).toFixed(3)})`);
    g.addColorStop(1, 'rgba(4,6,11,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, 160, 160);
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  });
  const geo = new THREE.PlaneGeometry(width, depth);
  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.userData.dispose = () => { geo.dispose(); mat.dispose(); };
  return mesh;
}

/**
 * High-res canvas panel mesh for branded fascias, livery sides, telemetry screens, etc.
 */
export function createCanvasPanel(w, h, paintFn, opts = {}) {
  const pw = opts.pw || 1024;
  const ph = opts.ph || Math.max(128, Math.round(pw * (h / w)));
  const cv = makeCanvas(pw, ph);
  const c = cv.getContext('2d');
  paintFn(c, pw, ph);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;

  const matOpts = {
    map: tex,
    roughness: opts.roughness != null ? opts.roughness : 0.34,
    metalness: opts.metalness != null ? opts.metalness : 0.08,
    side: opts.doubleSide ? THREE.DoubleSide : THREE.FrontSide,
    polygonOffset: opts.polygonOffset !== false,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  };
  if (opts.emissive) {
    matOpts.emissive = new THREE.Color(opts.emissive);
    matOpts.emissiveMap = tex;
    matOpts.emissiveIntensity = opts.emissiveIntensity != null ? opts.emissiveIntensity : 0.9;
  }
  const mat = opts.clearcoat
    ? new THREE.MeshPhysicalMaterial({
        ...matOpts,
        clearcoat: opts.clearcoat,
        clearcoatRoughness: opts.clearcoatRoughness != null ? opts.clearcoatRoughness : 0.14,
      })
    : new THREE.MeshStandardMaterial(matOpts);

  const geo = new THREE.PlaneGeometry(w, h);
  const mesh = new THREE.Mesh(geo, mat);
  if (matOpts.polygonOffset) mesh.renderOrder = opts.renderOrder != null ? opts.renderOrder : 1;
  mesh.userData.dispose = () => { tex.dispose(); mat.dispose(); geo.dispose(); };
  return mesh;
}

/**
 * Dispose helper for a list of disposable resources (geometries, materials, textures, or userData.dispose objects).
 */
export function disposeList(list) {
  for (let i = 0; i < list.length; i++) {
    const o = list[i];
    if (!o) continue;
    if (typeof o.dispose === 'function') o.dispose();
    else if (o.userData && typeof o.userData.dispose === 'function') o.userData.dispose();
  }
}

/**
 * Count rendered triangles in a Three.js subtree (including InstancedMesh instances).
 */
export function countTriangles(root) {
  let tris = 0;
  root.traverse((obj) => {
    if (!obj.isMesh || !obj.geometry) return;
    const g = obj.geometry;
    const base = g.index ? g.index.count / 3 : (g.attributes.position ? g.attributes.position.count / 3 : 0);
    const mult = obj.isInstancedMesh ? obj.count : 1;
    tris += base * mult;
  });
  return Math.round(tris);
}
