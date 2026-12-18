// F1 Manager 26: Live interactive 3D standing Driver subject for js/showroom.js.
// Retains the standing driver rig, materials, and textures across drag/zoom/hover/pick/preset
// transitions (0 repaints and 0 shader links during interaction; repaints only when livery changes).
// Desktop uses driver_body.glb (exact approved standing pose + slim Nomex gloves + hero helmet +
// sculpted 6-panel podium cap on studio plinth). Phone/low tier uses pitcrew_lod1.glb (0 bytes of
// driver_body.glb fetched by this module). Zero race-world or figure-stage.js imports.
import * as THREE from 'three';
import { mountStandingHelmet } from './helmet-mount.js';
import { loadGLB, DRIVER_BODY_URL } from '../drive/perf/loaders.js';
import * as GloveApi from '../drive/cockpit/glove.js';
import { buildTeamCapObject } from './teamwear.js';
import { DRIVER_FRONT_SLOTS, DRIVER_BACK_SLOTS, PHONE_DRIVER_FRONT_SLOTS, PHONE_DRIVER_BACK_SLOTS,
  paintDriverSuitTextures, resolveGlovePaletteSafe } from './suit-print.js';
import { createHelmet, preloadHelmetAssets, helmetSkinKey } from '../helmet.js';
import {
  placeBrand, brandShape, withMissing, loadMissing, findTeamLogo,
  inkBox, shade, preloadLiveryAssets, placeLookMark, noteTeam, liveryKey,
} from '../livery.js';
import { resolveSlots, lookOf, dressOf } from '../livery-slots.js';

const FONT = "'Saira Condensed','Titillium Web','Arial Narrow',Arial,sans-serif";
const DRIVER0 = { id: 'custom', code: '', num: '', helmet: {} };
const PITCREW_LOD1_URL = new URL('../../assets/models/parts/pitcrew_lod1.glb', import.meta.url).href;

// ---------------------------------------------------------------------------
// Colour & logo helpers (verbatim parity with js/figure-stage.js)
// ---------------------------------------------------------------------------
function rgbArr(h) {
  const s = String(h || '#808080').replace('#', '');
  const f = s.length === 3 ? s.replace(/./g, m => m + m) : s;
  return [0, 2, 4].map(i => parseInt(f.slice(i, i + 2), 16) || 0);
}
function linC(v) { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }
function lumHex(h) { const c = rgbArr(h); return 0.2126 * linC(c[0]) + 0.7152 * linC(c[1]) + 0.0722 * linC(c[2]); }
function contrastHex(a, b) { const x = lumHex(a) + 0.05, y = lumHex(b) + 0.05; return x > y ? x / y : y / x; }
function inkOnHex(bg) { return lumHex(bg) > 0.36 ? '#15161a' : '#ffffff'; }
function hexToRgba(h, a) { const c = rgbArr(h); return `rgba(${c[0]},${c[1]},${c[2]},${a})`; }

const WEAR = {
  ferrari: { body: '#D40000', side: '#A30000', trim: '#FFFFFF', line: '#FFE600' },
  mclaren: { body: '#FF8000', side: '#1D202B', trim: '#1D202B', line: '#007A99' },
  mercedes: { body: '#101216', side: '#1E2128', trim: '#00D2BE', line: '#C9CED1' },
  redbull: { body: '#11205E', side: '#0B1540', trim: '#E2231A', line: '#FFC20E' },
  astonmartin: { body: '#00665E', side: '#0A1F1F', trim: '#CEDC00', line: '#0A1F1F' },
  williams: { body: '#0F6FD0', side: '#0A1E4A', trim: '#FFFFFF', line: '#9FD3F2' },
  audi: { body: '#AEB0B2', side: '#141414', trim: '#FF2D00', line: '#141414' },
  alpine: { body: '#0A5EA8', side: '#F08CB7', trim: '#FFFFFF', line: '#F08CB7' },
  haas: { body: '#F2F2F0', side: '#15161A', trim: '#E00024', line: '#15161A' },
  racingbulls: { body: '#FFFFFF', side: '#122A8A', trim: '#122A8A', line: '#E2231A' },
  cadillac: { body: '#F2F4F5', side: '#111111', trim: '#111111', line: '#9EA2A8' },
};

function wearOf(tv) {
  const lk = dressOf(tv);
  if (lk && lk.kit) return Object.assign({}, lk.kit);
  const lv = (tv && tv.livery) || {}, c = lv.colors;
  const d = WEAR[tv && tv.id] || {
    body: lv.base || (tv && tv.color) || '#333640',
    side: lv.secondary || '#15161a',
    trim: lv.accent || '#ffffff',
    line: lv.accent || '#ffffff',
  };
  let w = d;
  if (c && c.base) {
    w = {
      body: c.base,
      side: c.secondary || shade(c.base, 0.6),
      trim: c.accent || inkOnHex(c.base),
      line: c.accent || c.secondary || inkOnHex(c.base),
    };
  }
  if (lv.design === 'stealth') {
    w = { body: '#15161A', side: '#0C0D10', trim: (c && c.base) || d.trim, line: (c && c.accent) || d.line };
  } else if (lv.design === 'heritage') {
    w = { body: w.body, side: shade(w.body, 0.62), trim: lumHex(w.body) > 0.5 ? '#15161a' : '#ffffff', line: w.trim };
  }
  if (contrastHex(w.trim, w.body) < 1.35) w = Object.assign({}, w, { trim: inkOnHex(w.body) });
  return w;
}

const INKCOL = new Map();
const MONO = new Map();
function inkColor(im) {
  let v = INKCOL.get(im.src);
  if (v) return v;
  try {
    const n = 24, cv = document.createElement('canvas');
    cv.width = cv.height = n;
    const x = cv.getContext('2d', { willReadFrequently: true });
    x.drawImage(im, 0, 0, n, n);
    const d = x.getImageData(0, 0, n, n).data;
    let r = 0, g = 0, b = 0, a = 0;
    for (let i = 0; i < d.length; i += 4) {
      const w = d[i + 3] / 255;
      r += d[i] * w; g += d[i + 1] * w; b += d[i + 2] * w; a += w;
    }
    v = a > 0 ? '#' + [r / a, g / a, b / a].map(q => Math.round(q).toString(16).padStart(2, '0')).join('') : '#808080';
  } catch (e) { v = '#808080'; }
  INKCOL.set(im.src, v);
  return v;
}
function monoImg(im, hex) {
  const key = im.src + '|' + hex;
  let cv = MONO.get(key);
  if (cv) return cv;
  cv = document.createElement('canvas');
  cv.width = im.naturalWidth || im.width;
  cv.height = im.naturalHeight || im.height;
  const x = cv.getContext('2d');
  x.drawImage(im, 0, 0);
  x.globalCompositeOperation = 'source-in';
  x.fillStyle = hex;
  x.fillRect(0, 0, cv.width, cv.height);
  MONO.set(key, cv);
  return cv;
}
function drawTeamMark(c, tv, x, y, w, h, surface) {
  const look = lookOf(tv);
  if (look) {
    c.save(); c.translate(x, y);
    const ok = placeLookMark(c, look, w, h, { symbol: h <= 28, tint: lumHex(surface) < 0.3 ? null : '#15161a' });
    c.restore();
    return ok;
  }
  const col = findTeamLogo(tv.id, 'color'), white = findTeamLogo(tv.id, 'white');
  let im = lumHex(surface) < 0.3 ? (white || col) : col, src = im;
  if (!im) return false;
  if (!im.badge && im === col && contrastHex(inkColor(col), surface) < 1.4) {
    const dark = contrastHex('#15161a', surface) >= contrastHex('#ffffff', surface);
    if (!dark && white) { im = white; src = white; }
    else { im = white || col; src = monoImg(im, dark ? '#15161a' : '#ffffff'); }
  }
  const b = inkBox(im);
  const fw = im.naturalWidth || im.width, fh = im.naturalHeight || im.height;
  const iw = fw * b[2], ih = fh * b[3];
  if (!iw || !ih) return false;
  const k = Math.min(w / iw, h / ih);
  c.drawImage(src, b[0] * fw, b[1] * fh, iw, ih, x - iw * k / 2, y - ih * k / 2, iw * k, ih * k);
  return true;
}
function drawLogoAt(c, brand, x, y, w, h, o = {}) {
  if (!brand) return false;
  let rot = o.rot || 0, hc = o.hc || h;
  if (o.up && Math.abs(rot) > 45 && brandShape(brand, w, h, { hc, mark: o.mark }).aspect <= 1.7) {
    rot += rot < 0 ? 90 : -90;
    [w, h, hc] = o.up;
  }
  c.save();
  c.translate(x, y);
  if (rot) c.rotate(rot * Math.PI / 180);
  placeBrand(c, brand, w, h, { hc, surface: o.surface, plate: o.plate, mark: o.mark });
  c.restore();
  return true;
}
function drawBrandWithLook(c, tv, look, brand, x, y, w, h, o = {}) {
  if (!brand) return false;
  if (look && brand === look.brand) {
    let rot = o.rot || 0, W = w, H = h;
    if (o.up && Math.abs(rot) > 45) { rot += rot < 0 ? 90 : -90; [W, H] = o.up; }
    c.save(); c.translate(x, y); if (rot) c.rotate(rot * Math.PI / 180);
    const ok = placeLookMark(c, look, W, H, {
      symbol: o.mark || W < 36,
      tint: o.surface && lumHex(o.surface) > 0.35 ? '#15161a' : null,
    });
    c.restore();
    return ok;
  }
  return drawLogoAt(c, brand, x, y, w, h, o);
}
function drawWebBand(c, look, x, y, w, h, edge) {
  if (!look || !look.web) return;
  const web = look.web;
  if (edge) {
    c.fillStyle = look.kit.trim;
    c.fillRect(x, y - edge, w, h + 2 * edge);
  }
  for (let i = 0; i < 3; i++) {
    c.fillStyle = web[i];
    c.fillRect(x, y + h * i / 3 - (i ? 0.3 : 0), w, h / 3 + (i ? 0.3 : 0));
  }
}
function drawWebBandV(c, look, x, y, w, h, edge) {
  if (!look || !look.web) return;
  const web = look.web;
  if (edge) {
    c.fillStyle = look.kit.trim;
    c.fillRect(x - edge, y, w + 2 * edge, h);
  }
  for (let i = 0; i < 3; i++) {
    c.fillStyle = web[i];
    c.fillRect(x + w * i / 3 - (i ? 0.3 : 0), y, w / 3 + (i ? 0.3 : 0), h);
  }
}

const CAP_HELPERS = {
  FONT,
  drawBrandWithLook,
  drawTeamMark,
  drawWebBand,
  drawWebBandV,
  inkOnHex,
  lumHex,
  hexToRgba,
  shade,
};

// ---------------------------------------------------------------------------
// Skeleton, suit shader, normal welding & HANS neck assembly (exact parity)
// ---------------------------------------------------------------------------
function cloneSkeletonRoot(source) {
  const sourceLookup = new Map();
  const cloneLookup = new Map();
  const clone = source.clone();
  const walkPair = (a, b) => {
    sourceLookup.set(b, a);
    cloneLookup.set(a, b);
    for (let i = 0; i < a.children.length; i++) walkPair(a.children[i], b.children[i]);
  };
  walkPair(source, clone);
  clone.traverse((node) => {
    if (!node.isSkinnedMesh) return;
    const srcMesh = sourceLookup.get(node);
    const srcSkel = srcMesh.skeleton;
    const bones = srcSkel.bones.map(b => cloneLookup.get(b));
    const inverses = srcSkel.boneInverses.map(m => m.clone());
    node.bind(new THREE.Skeleton(bones, inverses), srcMesh.bindMatrix.clone());
  });
  return clone;
}

function applyWorldDeltaRotation(bone, axis, angleRad) {
  if (!bone || !bone.parent) return;
  bone.parent.updateMatrixWorld(true);
  const qParent = new THREE.Quaternion();
  bone.parent.getWorldQuaternion(qParent);
  const qDelta = new THREE.Quaternion().setFromAxisAngle(axis, angleRad);
  const qLocal = qParent.clone().invert().multiply(qDelta).multiply(qParent).multiply(bone.quaternion);
  bone.quaternion.copy(qLocal);
}

function createSuitShaderMaterial(srcMat) {
  const mat = new THREE.MeshPhysicalMaterial({
    name: 'showroom_driver_suit',
    color: 0xffffff,
    roughness: 0.91,
    metalness: 0.0,
    clearcoat: 0.0,
    sheen: 0.22,
    sheenRoughness: 0.86,
    sheenColor: new THREE.Color(0xc8ceda),
    envMapIntensity: 0.58,
    normalMap: srcMat && srcMat.normalMap ? srcMat.normalMap : null,
    normalScale: new THREE.Vector2(0.24, 0.24),
    roughnessMap: srcMat && srcMat.roughnessMap ? srcMat.roughnessMap : null,
    side: THREE.FrontSide,
  });

  const uniforms = {
    uFrontMap: { value: null },
    uBackMap: { value: null },
  };
  mat.userData.suitUniforms = uniforms;
  mat.customProgramCacheKey = () => 'figure-driver-suit-v1';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uFrontMap = uniforms.uFrontMap;
    shader.uniforms.uBackMap = uniforms.uBackMap;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `
        #include <common>
        varying vec3 vSuitBindPos;
        varying vec3 vSuitBindNorm;
      `)
      .replace('#include <begin_vertex>', `
        #include <begin_vertex>
        vSuitBindPos = position;
        vSuitBindNorm = normalize(normal);
      `);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `
        #include <common>
        uniform sampler2D uFrontMap;
        uniform sampler2D uBackMap;
        varying vec3 vSuitBindPos;
        varying vec3 vSuitBindNorm;
      `)
      .replace('#include <map_fragment>', `
        vec2 uvF = vec2(
          clamp((vSuitBindPos.x + 0.56) / 1.12, 0.001, 0.999),
          clamp(vSuitBindPos.y / 1.56, 0.001, 0.999)
        );
        vec2 uvB = vec2(
          clamp((-vSuitBindPos.x + 0.56) / 1.12, 0.001, 0.999),
          clamp(vSuitBindPos.y / 1.56, 0.001, 0.999)
        );
        vec4 colF = texture2D(uFrontMap, uvF);
        vec4 colB = texture2D(uBackMap, uvB);
        float frontMix = smoothstep(-0.14, 0.14, vSuitBindNorm.z);
        vec3 suitCol = mix(colB.rgb, colF.rgb, frontMix);
        diffuseColor.rgb *= suitCol;
      `)
      .replace('#include <roughnessmap_fragment>', `
        #include <roughnessmap_fragment>
        float bootZone = 1.0 - smoothstep(0.18, 0.22, vSuitBindPos.y);
        roughnessFactor = mix(max(roughnessFactor, 0.82), 0.44, bootZone);
      `);
  };
  return mat;
}

function weldSuitGroupSmoothNormals(geo) {
  const pos = geo.attributes.position;
  const norm = geo.attributes.normal;
  const idx = geo.index;
  if (!pos || !norm || !idx) return;
  const suitGrp = geo.groups && geo.groups.length > 0 ? geo.groups[0] : { start: 0, count: idx.count };
  const start = suitGrp.start || 0;
  const end = start + (suitGrp.count || idx.count);
  const indexArr = idx.array;

  const touched = new Uint8Array(pos.count);
  const accum = new Map();
  const keyOf = (vi) => {
    const x = Math.round(pos.getX(vi) * 2000);
    const y = Math.round(pos.getY(vi) * 2000);
    const z = Math.round(pos.getZ(vi) * 2000);
    return `${x},${y},${z}`;
  };
  const vA = new THREE.Vector3(), vB = new THREE.Vector3(), vC = new THREE.Vector3();
  const e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), fn = new THREE.Vector3();

  for (let i = start; i + 2 < end; i += 3) {
    const a = indexArr[i], b = indexArr[i + 1], c = indexArr[i + 2];
    touched[a] = 1; touched[b] = 1; touched[c] = 1;
    vA.fromBufferAttribute(pos, a);
    vB.fromBufferAttribute(pos, b);
    vC.fromBufferAttribute(pos, c);
    e1.subVectors(vB, vA);
    e2.subVectors(vC, vA);
    fn.crossVectors(e1, e2);
    if (fn.length() < 1e-10) continue;
    for (const vi of [a, b, c]) {
      const k = keyOf(vi);
      let s = accum.get(k);
      if (!s) { s = [0, 0, 0]; accum.set(k, s); }
      s[0] += fn.x; s[1] += fn.y; s[2] += fn.z;
    }
  }
  for (let vi = 0; vi < pos.count; vi++) {
    if (!touched[vi]) continue;
    const s = accum.get(keyOf(vi));
    if (!s) continue;
    const l = Math.hypot(s[0], s[1], s[2]);
    if (l > 1e-8) norm.setXYZ(vi, s[0] / l, s[1] / l, s[2] / l);
  }
  norm.needsUpdate = true;
}


/**
 * Low matte-carbon studio plinth beside the driver's left foot for the 3D Podium Cap (`driverCap`).
 */
function buildCapPlinth() {
  const grp = new THREE.Group();
  grp.name = 'driver-cap-plinth';
  const owned = [];

  const bodyGeo = new THREE.CylinderGeometry(0.118, 0.130, 0.24, 36);
  const bodyMat = new THREE.MeshPhysicalMaterial({
    color: 0x12151c,
    roughness: 0.48,
    metalness: 0.26,
    clearcoat: 0.25,
    clearcoatRoughness: 0.35,
  });
  const body = new THREE.Mesh(bodyGeo, bodyMat);
  body.position.y = 0.12;
  body.castShadow = true;
  body.receiveShadow = true;
  grp.add(body);

  const rimGeo = new THREE.TorusGeometry(0.118, 0.0045, 10, 36);
  rimGeo.rotateX(Math.PI / 2);
  const rimMat = new THREE.MeshStandardMaterial({ color: 0x525a6a, roughness: 0.32, metalness: 0.85 });
  const rim = new THREE.Mesh(rimGeo, rimMat);
  rim.position.y = 0.24;
  grp.add(rim);

  const topGeo = new THREE.CylinderGeometry(0.112, 0.112, 0.008, 32);
  const topMat = new THREE.MeshStandardMaterial({ color: 0x181c26, roughness: 0.72, metalness: 0.12 });
  const top = new THREE.Mesh(topGeo, topMat);
  top.position.y = 0.242;
  top.receiveShadow = true;
  grp.add(top);

  const capMount = new THREE.Group();
  capMount.name = 'driver-cap-mount';
  capMount.position.set(0, 0.264, 0.004);
  capMount.rotation.set(0.08, -0.32, 0);
  capMount.scale.setScalar(1.0);
  grp.add(capMount);

  owned.push(bodyGeo, bodyMat, rimGeo, rimMat, topGeo, topMat);
  grp.userData.capMount = capMount;
  grp.userData.dispose = () => { for (const o of owned) o.dispose(); };
  return grp;
}

function buildPhoneStandingBodyGeometry(srcGeo) {
  const geo = srcGeo.clone();
  const pos = geo.attributes.position;
  const uv1 = geo.attributes.uv1;
  const srcIdx = geo.index;
  if (!pos || !srcIdx) return geo;

  const kept = [];
  const arr = srcIdx.array;
  const keepVert = (vi) => {
    const y = pos.getY(vi);
    if (y > 1.495) return false;
    if (uv1) {
      const matClass = uv1.getX(vi);
      const markKind = uv1.getY(vi);
      if (matClass >= 0.66 || markKind > 0.08) return false;
    }
    return true;
  };
  for (let i = 0; i + 2 < arr.length; i += 3) {
    const a = arr[i], b = arr[i + 1], c = arr[i + 2];
    if (keepVert(a) && keepVert(b) && keepVert(c)) kept.push(a, b, c);
  }
  geo.clearGroups();
  geo.setIndex(kept);
  geo.addGroup(0, kept.length, 0);
  if (!geo.attributes.normal) geo.computeVertexNormals();
  weldSuitGroupSmoothNormals(geo);
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

async function getBrandedGloveMaterial(tv, wear, slots, isPhone) {
  const pal = resolveGlovePaletteSafe(tv, wear);
  const res = isPhone ? 256 : 1024;
  const brand = slots.gloves || null;
  if (typeof GloveApi.paintGloveLogoTexture === 'function') {
    if (!brand) return GloveApi.getGloveMaterial(pal, { resolution: res, logoTex: null });
    const entry = GloveApi.paintGloveLogoTexture(tv, brand, pal.panelHex || null);
    if (entry && entry.ready) await entry.ready;
    return GloveApi.getGloveMaterial(pal, { resolution: res, logoTex: entry ? entry.texture : null });
  }
  return GloveApi.getGloveMaterial(pal, { resolution: res });
}

// ---------------------------------------------------------------------------
// One-time surface-snapped 3D slot anchor baker + <0.01ms picker & projector
// ---------------------------------------------------------------------------
function skinBindMatrix(rig, boneName, outMat) {
  if (rig.isStatic) {
    outMat.copy(rig.bodyMesh.matrixWorld);
    return outMat;
  }
  const idx = rig.boneIdx && rig.boneIdx[boneName];
  if (idx != null) {
    const bone = rig.skinned.skeleton.bones[idx];
    const inv = rig.skinned.skeleton.boneInverses[idx];
    outMat.multiplyMatrices(bone.matrixWorld, inv);
    return outMat;
  }
  outMat.copy(rig.holder.matrixWorld);
  return outMat;
}

/**
 * Samples the mesh geometry in bind pose around (slot.x, slot.y) on the matching side
 * (front or back) to find the true outer-shell Z and average outward surface normal.
 */
function sampleSurfacePatch(geo, slot, isBack) {
  const pos = geo && geo.attributes && geo.attributes.position;
  const norm = geo && geo.attributes && geo.attributes.normal;
  const fallbackZ = slot.z;
  const fallbackN = new THREE.Vector3(0, 0, isBack ? -1 : 1);
  if (!pos || !norm) return { z: fallbackZ, normal: fallbackN };

  const rx = Math.max((slot.projW || slot.w) * 0.45, 0.036);
  const ry = Math.max((slot.projH || slot.h) * 0.45, 0.030);
  const zs = [];
  let nx = 0, ny = 0, nz = 0, count = 0;

  // Stride 1 for compact meshes, stride 2 for 80k-vert hero mesh (~0.6ms total across all 30 slots)
  const stride = pos.count > 25000 ? 2 : 1;
  for (let i = 0; i < pos.count; i += stride) {
    const vx = pos.getX(i);
    if (Math.abs(vx - slot.x) > rx) continue;
    const vy = pos.getY(i);
    if (Math.abs(vy - slot.y) > ry) continue;
    const vnz = norm.getZ(i);
    if (isBack ? vnz > -0.14 : vnz < 0.14) continue;
    zs.push(pos.getZ(i));
    nx += norm.getX(i);
    ny += norm.getY(i);
    nz += vnz;
    count++;
  }
  if (count < 4) return { z: fallbackZ, normal: fallbackN };

  zs.sort((a, b) => a - b);
  // 85th percentile outer shell (avoids stray spikes while hugging outer Nomex contours)
  const pIdx = isBack ? Math.floor(zs.length * 0.15) : Math.min(zs.length - 1, Math.floor(zs.length * 0.85));
  const surfaceZ = zs[pIdx];
  const n = new THREE.Vector3(nx, ny, nz);
  if (n.lengthSq() < 1e-6) return { z: surfaceZ, normal: fallbackN };
  n.normalize();
  // Blend slightly toward canonical front/back so extreme bevel triangles never destabilize culling
  n.lerp(fallbackN, 0.25).normalize();
  return { z: surfaceZ, normal: n };
}

/**
 * Bakes posed holder-local 3D slot anchors ONCE after rig posing.
 * Every anchor carries { id, side, center, corners[4], normal }.
 */
function bakeDriverSlotAnchors(rig, capPlinth) {
  rig.holder.position.set(0, 0, 0);
  rig.holder.rotation.set(0, 0, 0);
  rig.holder.scale.set(1, 1, 1);
  rig.holder.updateMatrixWorld(true);
  if (rig.skinned) rig.skinned.skeleton.update();

  const geo = rig.isStatic ? rig.bodyGeo : rig.skinned.geometry;
  const frontSlots = rig.isStatic ? PHONE_DRIVER_FRONT_SLOTS : DRIVER_FRONT_SLOTS;
  const backSlots = rig.isStatic ? PHONE_DRIVER_BACK_SLOTS : DRIVER_BACK_SLOTS;
  const anchors = [];
  const mSkin = new THREE.Matrix4();
  const mNorm = new THREE.Matrix3();
  const upRef = new THREE.Vector3(0, 1, 0);
  const altUp = new THREE.Vector3(1, 0, 0);

  const addSuitSlot = (s, isBack) => {
    const sample = sampleSurfacePatch(geo, s, isBack);
    skinBindMatrix(rig, s.bone, mSkin);
    mNorm.getNormalMatrix(mSkin);

    const hw = (s.projW || s.w) * 0.5;
    const hh = (s.projH || s.h) * 0.5;
    // Slight 7 mm outward offset keeps reticle crisp above curved Nomex surface
    const push = 0.007;
    const bx = s.x + sample.normal.x * push;
    const by = s.y + sample.normal.y * push;
    const bz = sample.z + sample.normal.z * push;

    // Build orthonormal tangent basis on surface patch so corners hug curved flanks & sleeves
    const nBind = sample.normal.clone();
    const uBind = new THREE.Vector3().crossVectors(Math.abs(nBind.y) > 0.92 ? altUp : upRef, nBind).normalize();
    const vBind = new THREE.Vector3().crossVectors(nBind, uBind).normalize();

    const cBind = new THREE.Vector3(bx, by, bz);
    const cornersBind = [
      cBind.clone().addScaledVector(uBind, -hw).addScaledVector(vBind, -hh),
      cBind.clone().addScaledVector(uBind, hw).addScaledVector(vBind, -hh),
      cBind.clone().addScaledVector(uBind, hw).addScaledVector(vBind, hh),
      cBind.clone().addScaledVector(uBind, -hw).addScaledVector(vBind, hh),
    ];

    const center = cBind.clone().applyMatrix4(mSkin);
    const corners = cornersBind.map(p => p.applyMatrix4(mSkin));
    const normal = nBind.clone().applyMatrix3(mNorm).normalize();
    anchors.push({
      id: s.id,
      side: isBack ? 'back' : 'front',
      center,
      corners,
      normal,
    });
  };

  for (let i = 0; i < frontSlots.length; i++) addSuitSlot(frontSlots[i], false);
  for (let i = 0; i < backSlots.length; i++) addSuitSlot(backSlots[i], true);

  // Slim Nomex gloves (left + right hands, facing outward/front so clicking from front or 3/4 hits cleanly)
  const handSpecs = rig.isStatic
    ? [
      { bone: null, x: 0.248, y: 0.875, z: 0.112, hw: 0.036, hh: 0.062, n: [0.30, 0, 0.95] },
      { bone: null, x: -0.248, y: 0.875, z: 0.112, hw: 0.036, hh: 0.062, n: [-0.30, 0, 0.95] },
    ]
    : [
      { bone: 'LeftHand', x: 0.468, y: 0.932, z: 0.095, hw: 0.038, hh: 0.056, n: [0.35, 0, 0.94] },
      { bone: 'RightHand', x: -0.468, y: 0.932, z: 0.095, hw: 0.038, hh: 0.056, n: [-0.35, 0, 0.94] },
    ];
  for (const hs of handSpecs) {
    skinBindMatrix(rig, hs.bone, mSkin);
    mNorm.getNormalMatrix(mSkin);
    const nBind = new THREE.Vector3(hs.n[0], hs.n[1], hs.n[2]).normalize();
    const uBind = new THREE.Vector3().crossVectors(upRef, nBind).normalize();
    const vBind = new THREE.Vector3().crossVectors(nBind, uBind).normalize();
    const cBind = new THREE.Vector3(hs.x, hs.y, hs.z);
    const corners = [
      cBind.clone().addScaledVector(uBind, -hs.hw).addScaledVector(vBind, -hs.hh).applyMatrix4(mSkin),
      cBind.clone().addScaledVector(uBind, hs.hw).addScaledVector(vBind, -hs.hh).applyMatrix4(mSkin),
      cBind.clone().addScaledVector(uBind, hs.hw).addScaledVector(vBind, hs.hh).applyMatrix4(mSkin),
      cBind.clone().addScaledVector(uBind, -hs.hw).addScaledVector(vBind, hs.hh).applyMatrix4(mSkin),
    ];
    anchors.push({
      id: 'gloves',
      side: 'front',
      center: cBind.clone().applyMatrix4(mSkin),
      corners,
      normal: nBind.clone().applyMatrix3(mNorm).normalize(),
    });
  }

  // Sculpted 3D Podium Cap (`driverCap`) on plinth beside driver's left foot
  if (capPlinth && capPlinth.userData && capPlinth.userData.capMount) {
    const capMount = capPlinth.userData.capMount;
    capMount.updateMatrixWorld(true);
    const mCap = capMount.matrixWorld;
    const mCapNorm = new THREE.Matrix3().getNormalMatrix(mCap);
    const cLocal = new THREE.Vector3(0, 0.052, 0.118);
    const hw = 0.082, hh = 0.056;
    const corners = [
      new THREE.Vector3(-hw, 0.052 - hh, 0.118).applyMatrix4(mCap),
      new THREE.Vector3(hw, 0.052 - hh, 0.118).applyMatrix4(mCap),
      new THREE.Vector3(hw, 0.052 + hh, 0.118).applyMatrix4(mCap),
      new THREE.Vector3(-hw, 0.052 + hh, 0.118).applyMatrix4(mCap),
    ];
    anchors.push({
      id: 'driverCap',
      side: 'cap',
      center: cLocal.applyMatrix4(mCap),
      corners,
      normal: new THREE.Vector3(0, 0.24, 0.97).applyMatrix3(mCapNorm).normalize(),
    });
  }

  return anchors;
}

// Preallocated scratch vectors for zero-GC 60fps projection & picking
const _wCenter = new THREE.Vector3();
const _wNormal = new THREE.Vector3();
const _wToCam = new THREE.Vector3();
const _wCorner = new THREE.Vector3();
const _camPos = new THREE.Vector3();
const _normMat = new THREE.Matrix3();

const FACING_HIDE = 0.12;
const FACING_FULL = 0.28;

/**
 * Projects visible (front-facing) 3D driver slot anchors into CSS pixel coordinates relative
 * to the showroom canvas. Any anchor whose outward normal faces away from the camera
 * (`dot(worldNormal, toCam) <= 0.12`) is omitted so reticles hide cleanly when facing away.
 */
function projectAnchors(holder, anchors, camera, width, height, filterSlotId = null) {
  if (!holder || !anchors || !camera || width < 2 || height < 2) return [];
  camera.getWorldPosition(_camPos);
  _normMat.getNormalMatrix(holder.matrixWorld);

  const out = [];
  for (let i = 0; i < anchors.length; i++) {
    const a = anchors[i];
    if (filterSlotId && a.id !== filterSlotId) continue;

    _wCenter.copy(a.center).applyMatrix4(holder.matrixWorld);
    _wNormal.copy(a.normal).applyMatrix3(_normMat).normalize();
    _wToCam.subVectors(_camPos, _wCenter).normalize();
    const dot = _wNormal.dot(_wToCam);
    if (dot <= FACING_HIDE) continue;

    const alpha = dot >= FACING_FULL ? 1 : (dot - FACING_HIDE) / (FACING_FULL - FACING_HIDE);

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    let avgDepth = 0;
    let behind = false;
    const pts = new Array(4);
    for (let k = 0; k < 4; k++) {
      _wCorner.copy(a.corners[k]).applyMatrix4(holder.matrixWorld).project(camera);
      if (_wCorner.z > 1 || _wCorner.z < -1) { behind = true; break; }
      const sx = (_wCorner.x * 0.5 + 0.5) * width;
      const sy = (-_wCorner.y * 0.5 + 0.5) * height;
      pts[k] = [sx, sy];
      if (sx < minX) minX = sx;
      if (sx > maxX) maxX = sx;
      if (sy < minY) minY = sy;
      if (sy > maxY) maxY = sy;
      avgDepth += _wCorner.z;
    }
    if (behind) continue;
    // Skip anchors completely offscreen
    if (maxX < -4 || minX > width + 4 || maxY < -4 || minY > height + 4) continue;

    // Ensure readable minimum visual box size for compact slots (collar/boots/side)
    let w = maxX - minX, h = maxY - minY;
    let x = minX, y = minY;
    if (w < 14) { x -= (14 - w) * 0.5; w = 14; }
    if (h < 10) { y -= (10 - h) * 0.5; h = 10; }

    out.push({
      id: a.id,
      side: a.side,
      x,
      y,
      w,
      h,
      cx: (minX + maxX) * 0.5,
      cy: (minY + maxY) * 0.5,
      corners: pts,
      depth: avgDepth * 0.25,
      facing: dot,
      alpha,
    });
  }
  return out;
}

function pointInQuad2D(px, py, pts) {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = pts[i], b = pts[(i + 1) & 3];
    const cross = (b[0] - a[0]) * (py - a[1]) - (b[1] - a[1]) * (px - a[0]);
    if (Math.abs(cross) < 1e-6) continue;
    const s = cross > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (sign !== s) return false;
  }
  return sign !== 0;
}

function pickAnchorAt(holder, anchors, camera, rect, clientX, clientY) {
  if (!rect || rect.width < 2 || rect.height < 2) return null;
  const lx = clientX - rect.left;
  const ly = clientY - rect.top;
  if (lx < 0 || ly < 0 || lx > rect.width || ly > rect.height) return null;

  const visible = projectAnchors(holder, anchors, camera, rect.width, rect.height, null);
  let best = null;
  let bestScore = Infinity;
  const pad = 7;

  for (let i = 0; i < visible.length; i++) {
    const s = visible[i];
    if (lx < s.x - pad || lx > s.x + s.w + pad || ly < s.y - pad || ly > s.y + s.h + pad) continue;
    const exactQuad = pointInQuad2D(lx, ly, s.corners);
    const inTightBox = lx >= s.x && lx <= s.x + s.w && ly >= s.y && ly <= s.y + s.h;
    const distNorm = Math.hypot((lx - s.cx) / Math.max(8, s.w * 0.5), (ly - s.cy) / Math.max(8, s.h * 0.5));
    // Prioritize: exact quad hit -> tight bounding box -> padded margin; smaller/closer slots win ties
    const tierPenalty = exactQuad ? 0 : (inTightBox ? 10 : 30);
    const depthBias = (s.depth + 1) * 2.5;
    const score = tierPenalty + distNorm + depthBias;
    if (score < bestScore) {
      bestScore = score;
      best = s;
    }
  }
  return best ? { slotId: best.id, kind: 'driver', side: best.side } : null;
}

// ---------------------------------------------------------------------------
// Driver subject key & retained subject builder
// ---------------------------------------------------------------------------
export function driverSubjectKey(team, driver) {
  const d = driver || DRIVER0;
  return [
    team && team.id,
    liveryKey(team, d.num),
    d.id || '',
    d.code || '',
    d.last || '',
    d.num || '',
    helmetSkinKey(d, team),
  ].join('|');
}

async function ensureLogosLoaded(team, driver) {
  noteTeam(team);
  await preloadLiveryAssets();
  const slots = resolveSlots(team, driver);
  const missing = withMissing(() => {
    const cv = document.createElement('canvas');
    cv.width = 16; cv.height = 16;
    const c = cv.getContext('2d');
    for (const k of Object.keys(slots)) {
      if (slots[k]) placeBrand(c, slots[k], 16, 16, {});
    }
  });
  if (missing.size) await loadMissing(missing);
}

/**
 * Runs a painter until every logo file it asked for is in: paint, load what was missing, paint again. The file a position
 * needs depends on its size and on the colour under it, so only the painter itself knows which files those are.
 * Returns false when cancelled. paint() may return a value; the last one is in out.value.
 */
async function paintUntilLoaded(paint, cancelledCheck, out) {
  const run = () => withMissing(() => { const v = paint(); if (out) out.value = v; });
  let miss = run();
  for (let pass = 0; pass < 3 && miss.size; pass++) {
    if (!(await loadMissing(miss))) break;
    if (cancelledCheck && cancelledCheck()) return false;
    miss = run();
  }
  return true;
}

/** Builds the podium cap of a team with every logo file it asked for loaded. Null when cancelled. Exported for tests/sponsor-liveries.mjs. */
export async function buildDriverCapLoaded(capSt, team, driver, isPhone, cancelledCheck) {
  const slots = resolveSlots(team, driver || DRIVER0), wear = wearOf(team), look = lookOf(team), out = { value: null };
  const drop = () => { if (out.value && out.value.userData && out.value.userData.dispose) out.value.userData.dispose(); out.value = null; };
  const done = await paintUntilLoaded(() => {
    drop();                                                  // a pass that was still waiting for a logo file
    return buildTeamCapObject(capSt, team, wear, look, slots.driverCap || null, null, CAP_HELPERS, { isPhone });
  }, cancelledCheck, out);
  if (!done) { drop(); return null; }
  return out.value;
}

/** Paints the standing driver's suit for a team (front and back canvases of the rig). Exported for tests/sponsor-liveries.mjs. */
export async function paintDriverSuitLoaded(rig, team, driver, cancelledCheck) {
  const d = driver || DRIVER0;
  await ensureLogosLoaded(team, d);
  if (cancelledCheck && cancelledCheck()) return false;
  const slots = resolveSlots(team, d), wear = wearOf(team), look = lookOf(team);
  return paintUntilLoaded(() => paintDriverSuitTextures(rig, team, d, slots, wear, look, CAP_HELPERS), cancelledCheck);
}

/**
 * Builds a retained interactive standing Driver subject for js/showroom.js.
 * Desktop uses driver_body.glb (exact approved pose + slim Nomex gloves + hero helmet + podium cap).
 * Compact/phone tier uses pitcrew_lod1.glb (0 bytes of driver_body.glb).
 */
export async function createDriverSubject({ renderer, team, driver, compact = false, isCancelled = null }) {
  const isPhone = !!compact;
  const d0 = driver || DRIVER0;

  await Promise.all([
    preloadHelmetAssets({ renderer }),
    ensureLogosLoaded(team, d0),
  ]);
  if (isCancelled && isCancelled()) return null;

  const holder = new THREE.Group();
  holder.name = isPhone ? 'showroom-driver-phone' : 'showroom-driver-hero';

  let rig = null;
  const maxAniso = renderer ? Math.min(isPhone ? 4 : 8, renderer.capabilities.getMaxAnisotropy()) : 4;

  if (isPhone) {
    const gltf = await loadGLB(PITCREW_LOD1_URL, { renderer, cache: true, label: 'Standing driver LOD' });
    if (isCancelled && isCancelled()) return null;
    let srcGeo = null;
    gltf.scene.traverse((o) => {
      if (o.isMesh && o.name === 'Crew_StandIdle' && !srcGeo) srcGeo = o.geometry;
    });
    if (!srcGeo) {
      gltf.scene.traverse((o) => { if (o.isMesh && !srcGeo) srcGeo = o.geometry; });
    }
    if (!srcGeo) throw new Error('pitcrew_lod1.glb missing Crew_StandIdle');

    const bodyGeo = buildPhoneStandingBodyGeometry(srcGeo);
    const suitMat = createSuitShaderMaterial(null);
    const bodyMesh = new THREE.Mesh(bodyGeo, suitMat);
    bodyMesh.name = 'phone-standing-driver-body';
    bodyMesh.castShadow = true;
    bodyMesh.receiveShadow = true;
    bodyMesh.frustumCulled = false;
    holder.add(bodyMesh);

    const { helmetMount, neckHans } = mountStandingHelmet(holder, suitMat, true);

    const frontCanvas = document.createElement('canvas');
    frontCanvas.width = 768; frontCanvas.height = 1080;
    const backCanvas = document.createElement('canvas');
    backCanvas.width = 768; backCanvas.height = 1080;

    const frontTex = new THREE.CanvasTexture(frontCanvas);
    frontTex.colorSpace = THREE.SRGBColorSpace;
    frontTex.anisotropy = maxAniso;
    frontTex.minFilter = THREE.LinearMipmapLinearFilter;
    frontTex.magFilter = THREE.LinearFilter;

    const backTex = new THREE.CanvasTexture(backCanvas);
    backTex.colorSpace = THREE.SRGBColorSpace;
    backTex.anisotropy = maxAniso;
    backTex.minFilter = THREE.LinearMipmapLinearFilter;
    backTex.magFilter = THREE.LinearFilter;

    suitMat.userData.suitUniforms.uFrontMap.value = frontTex;
    suitMat.userData.suitUniforms.uBackMap.value = backTex;

    rig = {
      isStatic: true,
      holder,
      bodyMesh,
      bodyGeo,
      suitMat,
      helmetMount,
      bones: null,
      boneIdx: null,
      frontCanvas,
      backCanvas,
      frontTex,
      backTex,
      neckHans,
    };
  } else {
    const gltf = await loadGLB(DRIVER_BODY_URL, { renderer, cache: true, label: 'Standing driver' });
    if (isCancelled && isCancelled()) return null;

    const root = cloneSkeletonRoot(gltf.scene);
    let skinned = null;
    root.traverse((o) => { if (o.isSkinnedMesh && !skinned) skinned = o; });
    if (!skinned) throw new Error('driver_body.glb missing SkinnedMesh');

    skinned.geometry = skinned.geometry.clone();
    GloveApi.reshapeRigGloves(skinned);
    weldSuitGroupSmoothNormals(skinned.geometry);
    const srcMat = Array.isArray(skinned.material) ? skinned.material[0] : skinned.material;
    const suitMat = createSuitShaderMaterial(srcMat);

    const bones = {};
    const boneIdx = {};
    skinned.skeleton.bones.forEach((b, i) => { bones[b.name] = b; boneIdx[b.name] = i; });

    // Approved standing pose. The helmet is mounted independently of the armature.
    const ARM_IN = 0.38, ELBOW_FLEX = 0.15, FOREARM_IN = 0.02;
    root.updateMatrixWorld(true);
    const Z_AXIS = new THREE.Vector3(0, 0, 1);
    const X_AXIS = new THREE.Vector3(1, 0, 0);
    const Y_AXIS = new THREE.Vector3(0, 1, 0);

    applyWorldDeltaRotation(bones.Hips, Z_AXIS, 0.022);
    applyWorldDeltaRotation(bones.Spine02, Z_AXIS, -0.016);
    applyWorldDeltaRotation(bones.Spine01, Z_AXIS, -0.010);
    applyWorldDeltaRotation(bones.Spine01, X_AXIS, -0.022);
    applyWorldDeltaRotation(bones.Spine01, Y_AXIS, 0.036);
    applyWorldDeltaRotation(bones.LeftShoulder, Z_AXIS, -0.04);
    applyWorldDeltaRotation(bones.RightShoulder, Z_AXIS, 0.04);
    applyWorldDeltaRotation(bones.LeftArm, Z_AXIS, -ARM_IN);
    applyWorldDeltaRotation(bones.RightArm, Z_AXIS, ARM_IN);
    applyWorldDeltaRotation(bones.LeftArm, X_AXIS, 0.03);
    applyWorldDeltaRotation(bones.RightArm, X_AXIS, 0.03);
    applyWorldDeltaRotation(bones.LeftForeArm, X_AXIS, -ELBOW_FLEX);
    applyWorldDeltaRotation(bones.RightForeArm, X_AXIS, -ELBOW_FLEX);
    applyWorldDeltaRotation(bones.LeftForeArm, Z_AXIS, FOREARM_IN);
    applyWorldDeltaRotation(bones.RightForeArm, Z_AXIS, -FOREARM_IN);
    applyWorldDeltaRotation(bones.LeftHand, Y_AXIS, -0.10);
    applyWorldDeltaRotation(bones.RightHand, Y_AXIS, 0.10);

    root.updateMatrixWorld(true);
    const vHand = new THREE.Vector3(), vMid = new THREE.Vector3(), vIdx = new THREE.Vector3(), vPnk = new THREE.Vector3();
    for (const side of ['Left', 'Right']) {
      const sgn = side === 'Left' ? 1 : -1;
      const bH = bones[`${side}Hand`];
      const bM = bones[`${side}HandMiddle1`];
      const bI = bones[`${side}HandIndex1`];
      const bP = bones[`${side}HandPinky1`];
      if (!bH || !bM || !bI || !bP) continue;
      bH.getWorldPosition(vHand);
      bM.getWorldPosition(vMid);
      bI.getWorldPosition(vIdx);
      bP.getWorldPosition(vPnk);
      const along = vMid.clone().sub(vHand).normalize();
      const radial = vIdx.clone().sub(vPnk);
      radial.addScaledVector(along, -radial.dot(along)).normalize();
      const dorsal = new THREE.Vector3().crossVectors(radial, along).multiplyScalar(sgn).normalize();
      const palm = dorsal.clone().negate();
      const curlAxis = new THREE.Vector3().crossVectors(along, palm).normalize();
      const fNames = ['Index', 'Middle', 'Ring', 'Pinky'];
      for (let fi = 0; fi < fNames.length; fi++) {
        const prog = 1.0 + fi * 0.16;
        applyWorldDeltaRotation(bones[`${side}Hand${fNames[fi]}1`], curlAxis, 0.19 * prog);
        applyWorldDeltaRotation(bones[`${side}Hand${fNames[fi]}2`], curlAxis, 0.28 * prog);
        applyWorldDeltaRotation(bones[`${side}Hand${fNames[fi]}3`], curlAxis, 0.18 * prog);
      }
      applyWorldDeltaRotation(bones[`${side}HandThumb1`], curlAxis, 0.10);
      applyWorldDeltaRotation(bones[`${side}HandThumb2`], curlAxis, 0.16);
    }
    if (bones.Head) bones.Head.scale.setScalar(0.0001);

    root.updateMatrixWorld(true);
    skinned.castShadow = true;
    skinned.receiveShadow = true;
    skinned.frustumCulled = false;
    holder.add(root);

    const { helmetMount, neckHans } = mountStandingHelmet(holder, suitMat);

    const frontCanvas = document.createElement('canvas');
    frontCanvas.width = 1024; frontCanvas.height = 1440;
    const backCanvas = document.createElement('canvas');
    backCanvas.width = 1024; backCanvas.height = 1440;

    const frontTex = new THREE.CanvasTexture(frontCanvas);
    frontTex.colorSpace = THREE.SRGBColorSpace;
    frontTex.anisotropy = maxAniso;
    frontTex.minFilter = THREE.LinearMipmapLinearFilter;
    frontTex.magFilter = THREE.LinearFilter;

    const backTex = new THREE.CanvasTexture(backCanvas);
    backTex.colorSpace = THREE.SRGBColorSpace;
    backTex.anisotropy = maxAniso;
    backTex.minFilter = THREE.LinearMipmapLinearFilter;
    backTex.magFilter = THREE.LinearFilter;

    suitMat.userData.suitUniforms.uFrontMap.value = frontTex;
    suitMat.userData.suitUniforms.uBackMap.value = backTex;

    rig = {
      isStatic: false,
      holder,
      root,
      skinned,
      suitMat,
      helmetMount,
      bones,
      boneIdx,
      frontCanvas,
      backCanvas,
      frontTex,
      backTex,
      neckHans,
    };
  }

  // Sculpted 3D Podium Cap plinth beside driver's left foot so `driverCap` is live 3D & clickable
  const capPlinth = buildCapPlinth();
  capPlinth.traverse((o) => { if (o && o.isMesh) o.frustumCulled = false; });
  capPlinth.position.set(0.41, 0, 0.06);
  holder.add(capPlinth);

  const capSt = { renderer, sharedGeos: new Map() };
  const anchors = bakeDriverSlotAnchors(rig, capPlinth);

  let curKey = '';
  let curHelmetKey = '';
  let curCapKey = '';
  let curGloveKey = '';
  let helmetObj = null;
  let capObj = null;
  let repaintCount = 0;

  async function applyLivery(nextTeam, nextDriver, cancelledCheck) {
    const d = nextDriver || DRIVER0;
    const nextKey = driverSubjectKey(nextTeam, d);
    if (nextKey === curKey) return true;

    const slots = resolveSlots(nextTeam, d);
    const wear = wearOf(nextTeam);
    const look = lookOf(nextTeam);

    // 1. Repaint suit front/back textures on the EXISTING CanvasTextures (0 shader links!)
    if (!(await paintDriverSuitLoaded(rig, nextTeam, d, cancelledCheck))) return false;

    // 2. Update slim Nomex gloves material only if glove look changed
    if (!rig.isStatic) {
      const nextGloveKey = `${nextTeam.id}|${wear.body}|${wear.trim}|${wear.line}|${slots.gloves || ''}`;
      if (nextGloveKey !== curGloveKey || !Array.isArray(rig.skinned.material)) {
        const gloveMat = await getBrandedGloveMaterial(nextTeam, wear, slots, isPhone);
        if (cancelledCheck && cancelledCheck()) return false;
        rig.skinned.material = [rig.suitMat, gloveMat];
        curGloveKey = nextGloveKey;
      }
    }

    // 3. Update hero helmet only when helmet skin key changed
    const nextHelmetKey = helmetSkinKey(d, nextTeam);
    if (nextHelmetKey !== curHelmetKey || !helmetObj) {
      const nextHelmet = createHelmet(d, { detail: 'hero', quality: isPhone ? 'med' : 'high', team: nextTeam });
      await nextHelmet.userData.ready;
      if (cancelledCheck && cancelledCheck()) { nextHelmet.userData.dispose(); return false; }
      nextHelmet.traverse((o) => { if (o && o.isMesh) o.frustumCulled = false; });
      if (helmetObj) {
        rig.helmetMount.remove(helmetObj);
        if (helmetObj.userData && helmetObj.userData.dispose) helmetObj.userData.dispose();
      }
      helmetObj = nextHelmet;
      rig.helmetMount.add(helmetObj);
      curHelmetKey = nextHelmetKey;
    }

    // 4. Update 3D Podium Cap only when cap visuals changed
    const nextCapKey = `${nextTeam.id}|${wear.body}|${wear.trim}|${wear.line}|${look ? look.brand : ''}|${slots.driverCap || ''}`;
    if (nextCapKey !== curCapKey || !capObj) {
      const nextCap = await buildDriverCapLoaded(capSt, nextTeam, d, isPhone, cancelledCheck);
      if (!nextCap) return false;
      nextCap.traverse((o) => { if (o && o.isMesh) o.frustumCulled = false; });
      if (capObj) {
        capPlinth.userData.capMount.remove(capObj);
        if (capObj.userData && capObj.userData.dispose) capObj.userData.dispose();
      }
      capObj = nextCap;
      capPlinth.userData.capMount.add(capObj);
      curCapKey = nextCapKey;
    }

    curKey = nextKey;
    repaintCount++;
    return true;
  }

  const ok = await applyLivery(team, d0, isCancelled);
  if (!ok || (isCancelled && isCancelled())) {
    disposeAll();
    return null;
  }

  function disposeAll() {
    if (helmetObj) {
      rig.helmetMount.remove(helmetObj);
      if (helmetObj.userData && helmetObj.userData.dispose) helmetObj.userData.dispose();
      helmetObj = null;
    }
    if (capObj) {
      capPlinth.userData.capMount.remove(capObj);
      if (capObj.userData && capObj.userData.dispose) capObj.userData.dispose();
      capObj = null;
    }
    if (capPlinth.userData && capPlinth.userData.dispose) capPlinth.userData.dispose();
    for (const pack of capSt.sharedGeos.values()) {
      if (pack && typeof pack.dispose === 'function') pack.dispose();
      else if (pack && typeof pack === 'object') {
        for (const v of Object.values(pack)) {
          if (v && typeof v.dispose === 'function') v.dispose();
        }
      }
    }
    capSt.sharedGeos.clear();
    if (rig.neckHans && rig.neckHans.userData && rig.neckHans.userData.dispose) rig.neckHans.userData.dispose();
    if (rig.frontTex) rig.frontTex.dispose();
    if (rig.backTex) rig.backTex.dispose();
    if (rig.suitMat) rig.suitMat.dispose();
    if (rig.bodyGeo) rig.bodyGeo.dispose();
    if (rig.skinned && rig.skinned.geometry) rig.skinned.geometry.dispose();
  }

  const subject = {
    kind: 'driver',
    isPhone,
    object: holder,
    team,
    driver: d0,
    anchors,
    get key() { return curKey; },
    get repaintCount() { return repaintCount; },
    async swap(nextTeam, nextDriver, cancelledCheck) {
      const done = await applyLivery(nextTeam, nextDriver, cancelledCheck);
      if (done) {
        subject.team = nextTeam;
        subject.driver = nextDriver || DRIVER0;
      }
      return done;
    },
    pick(camera, rect, clientX, clientY) {
      holder.updateMatrixWorld(true);
      return pickAnchorAt(holder, anchors, camera, rect, clientX, clientY);
    },
    projectSlot(camera, width, height, slotId) {
      holder.updateMatrixWorld(true);
      return projectAnchors(holder, anchors, camera, width, height, slotId);
    },
    projectSlots(camera, width, height) {
      holder.updateMatrixWorld(true);
      return projectAnchors(holder, anchors, camera, width, height, null);
    },
    dispose: disposeAll,
  };

  return subject;
}
