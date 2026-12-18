// Procedural F1 Nomex glove shaper, selective hand/finger Loop subdivision, welded angle-weighted
// smooth normals, continuous anatomical aGlove coordinates, and analytic-SDF anti-shimmer Nomex PBR.
// Operates strictly at load time on cloned in-memory BufferGeometries so driver_body.glb
// and driver_lod1.glb remain byte-identical on disk.
import * as THREE from 'three';
import { resolveSlots, lookOf, dressOf } from '../../livery-slots.js';
import { placeBrand, placeLookMark, withMissing, loadMissing, shade } from '../../livery.js';

const BODY_SCALE_REF = 0.92;

// Longitudinal coordinates in Hand-local bind space relative to Middle1 MCP (meters):
//   s = 0       : Middle MCP knuckle
//   s = -0.090  : anatomical wrist / elastic cinch
//   s = -0.192  : proximal gauntlet hem (102 mm bind -> ~94 mm in-game gauntlet >= 80 mm FIA)
//   s = -0.288  : upper forearm blend-out (0 deformation past this)
export const GLOVE_S_CUFF = -0.192;
export const GLOVE_S_WRIST = -0.090;
export const GLOVE_S_ARM_FADE_START = -0.288;
export const GLOVE_S_ARM_FADE_END = -0.240;
export const GLOVE_CUFF_STEP_M = 0.0040; // folded fabric thickness over the fitted suit sleeve

const GLOVE_S_SUBDIV = -0.104; // Selective 1-level Loop subdivision distal of mid-wrist cinch

const FINGER_NAMES = ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'];

// Target bind-space half-widths (lat0 -> lat1) and dorsopalmar ratio (dorScale) in meters.
// Reverted to accepted v2 mid-shaft radii with gentle ~0.8 mm distal fingertip refinement only.
const FINGER_RADII = {
  Thumb:  { lat0: 0.0112, lat1: 0.0094, dorScale: 0.88, tipFrac: 0.88 },
  Index:  { lat0: 0.0108, lat1: 0.0092, dorScale: 0.86, tipFrac: 0.90 },
  Middle: { lat0: 0.0110, lat1: 0.0093, dorScale: 0.86, tipFrac: 0.90 },
  Ring:   { lat0: 0.0108, lat1: 0.0092, dorScale: 0.86, tipFrac: 0.90 },
  Pinky:  { lat0: 0.0103, lat1: 0.0088, dorScale: 0.86, tipFrac: 0.88 },
};

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

// Local section of the rubber where the fingers wrap (millimetres). The inside
// edge is not a cylinder: it flares at the thumb saddle and lower return.
// Entries every 6 mm, from y=-72 to +60: outside, rear, inside, front.
const gripSection = [
  [150,15.5,113.5,-17.1], [151.9,15.1,117.7,-17.7], [153.5,14.5,119.6,-18.4],
  [154.9,14.6,120.8,-18.7], [156.2,15.8,121.9,-19], [157.3,17,122.8,-19.2],
  [158.1,17.3,123.5,-19.3], [158.7,16.6,123.9,-19.4], [159.1,15.5,124.1,-19.5],
  [159.3,15.2,124.3,-19.5], [159.4,15.9,124.4,-19.5], [159.4,17,124.5,-19.5],
  [159.4,17.6,124.8,-19.4], [159.4,17.1,125,-19.3], [159.3,15.7,125.2,-19.2],
  [159,14.6,125.3,-19.1], [158.6,14.7,124.9,-19.1], [158.1,15.6,123.9,-19.3],
  [157.3,16.5,122.3,-19.6], [156.4,16.4,121.1,-19.9], [155.4,15.5,120.7,-19.7],
  [154.3,15.1,120.5,-19.1], [152.9,15.4,118.5,-18.4],
];

function seatOnGrip(p) {
  if (p.z < -26 || p.z > 22 || Math.abs(p.x) > 164) return;
  const u = clamp((p.y + 72) / 6, 0, gripSection.length - 1);
  const i = Math.min(gripSection.length - 2, Math.floor(u));
  const a = gripSection[i], b = gripSection[i + 1], f = u - i;
  const outside = lerp(a[0], b[0], f), rear = lerp(a[1], b[1], f);
  const inside = lerp(a[2], b[2], f), front = lerp(a[3], b[3], f);
  const cx = 0.5 * (outside + inside), cz = 0.5 * (rear + front);
  const dx = Math.abs(p.x) - cx, dz = p.z - cz;
  const dist = Math.hypot(dx / (outside - cx), dz / (rear - cz));
  // A triangle spans a chord, not the arc between its vertices. Reserve a
  // shallow allowance for that chord and for the driver's shift motion.
  // The upper web has the broadest triangles; their middle needs another
  // 0.4 mm of clearance, fading into the finer palm and fingertip sections.
  const web = smoothstep(6, 20, p.y) * smoothstep(42, 28, p.y) * smoothstep(-4, -16, p.z);
  const limit = 1.078 + 0.024 * web;
  if (dist > limit || dist < 1e-5) return;
  const scale = limit / dist;
  p.x = Math.sign(p.x) * (cx + dx * scale);
  p.z = cz + dz * scale;
}

// Pose-space tailor pass. Work on the actual neutral-grip shape, which is
// quite different from the flat glove in bind space. Pull each correction
// back through its OWN four-weight skin transform so bones, shift pulls and
// the existing arm solver remain authoritative. No second mesh or frame work.
export function fitGrippingGloves(sm, wheelWorld, alignWrists) {
  const geo = sm.geometry;
  const { position, normal, skinIndex, skinWeight, aGlove, aGloveSide } = geo.attributes;
  const mask = new Uint8Array(position.count);
  for (let v = 0; v < position.count; v++) if (aGloveSide.getX(v)) mask[v] = 1;
  const { groupMembers, vertToGroup, groupCount } = buildPositionWelds(position, mask);
  const toRim = wheelWorld.clone().invert().multiply(sm.matrixWorld).multiply(sm.bindMatrixInverse);
  const boneTransforms = sm.skeleton.bones.map((bone, i) => toRim.clone().multiply(bone.matrixWorld)
    .multiply(sm.skeleton.boneInverses[i]).multiply(sm.bindMatrix));
  const blended = new THREE.Matrix4();
  function skin(v) {
    const dst = blended.elements;
    dst.fill(0);
    for (let k = 0; k < 4; k++) {
      const w = skinWeight.getComponent(v, k);
      if (!w) continue;
      const src = boneTransforms[skinIndex.getComponent(v, k)].elements;
      for (let j = 0; j < 16; j++) dst[j] += w * src[j];
    }
    return blended;
  }
  const adjacency = Array.from({ length: groupCount }, () => []);
  const idx = geo.index.array;
  for (let i = 0; i < idx.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const a = vertToGroup[idx[i + k]], b = vertToGroup[idx[i + (k + 1) % 3]];
      if (a < 0 || b < 0 || a === b) continue;
      adjacency[a].push(b);
      adjacency[b].push(a);
    }
  }
  const mobility = new Float32Array(groupCount);
  const hooks = sm.skeleton.bones.map(bone => /Hand(Index|Pinky)/.test(bone.name));
  const points = groupMembers.map(([v], g) => {
    const p = new THREE.Vector3().fromBufferAttribute(position, v).applyMatrix4(skin(v)).multiplyScalar(1000);
    const side = Math.sign(p.x), x = Math.abs(p.x), y = p.y, z = p.z;
    const ft = aGlove.getW(v), s = aGlove.getX(v);
    // Roll the thumb pad onto the front-inside saddle, rather than letting
    // it stick straight out towards the driver's face. Keep the IP flexion
    // and spread the first web into the thenar pad at the base of the thumb.
    const thumb = smoothstep(0.04, 0.33, -ft);
    const tip = smoothstep(0.28, 0.82, -ft);
    const web = smoothstep(8, 32, y) * smoothstep(0, -18, z) * smoothstep(-62, -32, z);
    const pad = smoothstep(-6, 19, y) * smoothstep(47, 26, y)
      * smoothstep(-66, -30, z) * smoothstep(0, -20, z) * smoothstep(119, 146, x);
    p.x += side * (thumb * (-0.34 * (x - 137) + 0.36 * (z + 25)) + 6.5 * tip - 3 * web - 7 * pad);
    p.z += thumb * (-0.54 * (x - 137) - 0.38 * (z + 25)) - 3.5 * web - 5.5 * pad;
    p.y += (y - 37) * 0.13 * thumb - 8.5 * tip - 4 * web - 5 * pad;
    // Index and little finger hook around opposite ends of the handle.
    // Middle and ring retain their separate, much shallower paddle reach.
    let hooked = 0;
    for (let j = 0; j < 4; j++) {
      if (hooks[skinIndex.getComponent(v, j)]) hooked += skinWeight.getComponent(v, j);
    }
    const curl = smoothstep(0.26, 0.74, ft) * smoothstep(29, 7, z) * smoothstep(0.05, 0.75, hooked);
    const index = smoothstep(1, 12, y);
    const pinky = smoothstep(-35, -53, y);
    p.x -= side * curl * (index * (side > 0 ? 17.5 : 12) + pinky * 10);
    p.y += curl * (pinky * 6 - index * 1.5);
    // Preserve the sleeve join and taper the gauntlet gradually. The welded
    // fairing below removes skin-blend spikes without shrinking the fingertips.
    mobility[g] = smoothstep(-0.181, -0.135, s) * (1 - 0.69 * smoothstep(0.56, 0.92, Math.abs(ft)));
    return p;
  });
  const offsets = points.map(() => new THREE.Vector3());
  for (let pass = 0; pass < 12; pass++) {
    for (let g = 0; g < groupCount; g++) {
      const neighbours = adjacency[g], delta = offsets[g].set(0, 0, 0);
      if (!neighbours.length || !mobility[g]) continue;
      for (const k of neighbours) delta.add(points[k]);
      delta.multiplyScalar(1 / neighbours.length).sub(points[g]).multiplyScalar(0.55 * mobility[g]);
    }
    for (let g = 0; g < groupCount; g++) {
      points[g].add(offsets[g]);
      if (pass >= 5) seatOnGrip(points[g]);
    }
  }
  // Give the base of the thumb a rounded thenar pad down to the wrist.
  // The contact patch and fingers are hard-pinned: this affects only cloth
  // on the driver side, behind the rubber and clear of the button plane.
  for (const p of points) {
    if (p.z >= -25 || p.z <= -98 || p.y <= -19) continue;
    const u = (p.z + 49) / 23;
    const base = Math.exp(-u * u) * smoothstep(-25, -38, p.z) *
      smoothstep(-19, 8, p.y) * smoothstep(44, 9, p.y);
    p.x -= Math.sign(p.x) * 7.3 * base;
    p.y += 12.5 * base;
    p.z -= 4.5 * base;
  }
  // Keep the grip frame on the rubber. Behind the grip, grade the cloth
  // over to the anatomical wrist before fitting the material and normals.
  const palmIndex = new Map();
  for (const side of ['Left', 'Right']) {
    const src = sm.skeleton.bones.findIndex(b => b.name === side + 'Hand');
    const dst = sm.skeleton.bones.findIndex(b => b.name === side + 'HandPalm');
    if (src >= 0 && dst >= 0) palmIndex.set(src, dst);
  }
  for (let g = 0; g < groupCount; g++) {
    const members = groupMembers[g];
    const held = smoothstep(-106, -26, points[g].z);
    for (const v of members) {
      if (!held) continue;
      for (let k = 0; k < 4; k++) {
        const palm = palmIndex.get(skinIndex.getComponent(v, k));
        const weight = skinWeight.getComponent(v, k);
        if (palm === undefined || !weight) continue;
        if (held === 1) {
          skinIndex.setComponent(v, k, palm);
        } else {
          // Four occupied influences must not quantize an entire triangle
          // onto one joint. Reassign only the weakest neighbour's influence.
          let free = -1, least = Infinity;
          for (let j = 0; j < 4; j++) {
            const val = skinWeight.getComponent(v, j);
            if (j !== k && val < least) { least = val; free = j; }
          }
          skinIndex.setComponent(v, free, palm);
          skinWeight.setComponent(v, k, (weight + least) * (1 - held));
          skinWeight.setComponent(v, free, (weight + least) * held);
        }
        break;
      }
    }
  }
  if (alignWrists) {
    // Re-pose the tailored points, not the original flat-hand asset. The
    // original and palm frames coincide here until the wrist solve runs.
    const free = new Float32Array(groupCount);
    for (let g = 0; g < groupCount; g++) {
      const p = points[g];
      free[g] = mobility[g] * smoothstep(-26, -46, p.z);
      if (free[g]) offsets[g].copy(p).multiplyScalar(0.001).applyMatrix4(skin(groupMembers[g][0]).invert());
    }
    alignWrists();
    for (let i = 0; i < boneTransforms.length; i++) {
      boneTransforms[i].copy(toRim).multiply(sm.skeleton.bones[i].matrixWorld)
        .multiply(sm.skeleton.boneInverses[i]).multiply(sm.bindMatrix);
    }
    for (let g = 0; g < groupCount; g++) {
      if (!free[g]) continue;
      const p = points[g], v = groupMembers[g][0];
      p.copy(offsets[g]).applyMatrix4(skin(v)).multiplyScalar(1000);
      // The short wrist also loses volume on its palmar side in pronation.
      // Restore the pad towards the midline only, never the sidewall, and
      // taper out before either the cuff or the physical grip starts.
      if (p.x < 0) {
        const s = aGlove.getX(v);
        const heel = smoothstep(-0.149, -0.106, s) * smoothstep(-0.042, -0.088, s);
        p.x += 9.4 * heel * smoothstep(186, 152, -p.x) * smoothstep(-27, -48, p.z);
      }
    }
    // Smooth the heel and web in their final flexed pose. The finger pads,
    // thumb saddle, gauntlet hem and both shift levers stay exactly fixed.
    for (let pass = 0; pass < 8; pass++) {
      for (let g = 0; g < groupCount; g++) {
        const ns = adjacency[g], delta = offsets[g].set(0, 0, 0);
        if (!free[g] || !ns.length) continue;
        for (const k of ns) delta.add(points[k]);
        delta.multiplyScalar(1 / ns.length).sub(points[g]).multiplyScalar(0.48 * free[g]);
      }
      for (let g = 0; g < groupCount; g++) points[g].add(offsets[g]);
    }
  }
  // The old flat-hand weave and piping coordinates twist at the wrist under
  // forearm pronation. Re-cut the gauntlet on an axial frame in the closed
  // pose. Fade to the finger and sleeve charts before their actual joins.
  const cloth = groupMembers.map(([v], g) => {
    const p = points[g], s = aGlove.getX(v);
    const field = new THREE.Vector3(s, aGlove.getY(v), aGlove.getZ(v));
    const t = smoothstep(-0.185, -0.158, s) * smoothstep(-20, -44, p.z);
    if (t === 0) return field;
    const y = p.y + 44, z = p.z + 75;
    const axis = 0.69 * y + 0.724 * z;
    const radial = 0.724 * y - 0.69 * z;
    const thumb = smoothstep(-77, -32, p.z) * smoothstep(-13, 15, p.y);
    const dorsal = Math.abs(p.x) - (p.x > 0 ? 165 : 171) + 16 * thumb;
    const radius = Math.max(12, Math.hypot(radial, dorsal));
    field.x = lerp(s, -0.094 + 0.00111 * axis, t);
    field.y = lerp(field.y, radial / radius, t);
    field.z = lerp(field.z, dorsal / radius, t);
    return field;
  });
  // Diffuse only *material* coordinates across the welded surface, keeping
  // the seam direction coherent on the fan of small triangles at the heel.
  for (let pass = 0; pass < 7; pass++) {
    for (let g = 0; g < groupCount; g++) {
      const ns = adjacency[g], delta = offsets[g].set(0, 0, 0);
      if (!ns.length) continue;
      const s = cloth[g].x;
      const k = smoothstep(-0.187, -0.163, s) * smoothstep(-0.015, -0.059, s);
      if (!k) continue;
      for (const i of ns) delta.add(cloth[i]);
      delta.multiplyScalar(1 / ns.length).sub(cloth[g]).multiplyScalar(k * 0.47);
    }
    for (let g = 0; g < groupCount; g++) cloth[g].add(offsets[g]);
  }
  // Rebuild the normals in the closed hand pose, not in the artificially
  // uncurled bind pose. Averaging across welded edges removes shadow spikes
  // where four bone influences meet on the thumb web and wrist.
  const normals = offsets.map(n => n.set(0, 0, 0));
  const tri = new THREE.Vector3(), edge = new THREE.Vector3();
  for (let i = 0; i < idx.length; i += 3) {
    const a = vertToGroup[idx[i]], b = vertToGroup[idx[i + 1]], c = vertToGroup[idx[i + 2]];
    if (a < 0 || b < 0 || c < 0) continue;
    tri.subVectors(points[b], points[a]).cross(edge.subVectors(points[c], points[a]));
    normals[a].add(tri);
    normals[b].add(tri);
    normals[c].add(tri);
  }
  for (const n of normals) n.normalize();
  const smoothed = normals.map(n => n.clone());
  for (let pass = 0; pass < 3; pass++) {
    for (let g = 0; g < groupCount; g++) {
      const list = adjacency[g], dst = smoothed[g].copy(normals[g]).multiplyScalar(list.length * 0.6);
      for (const k of list) dst.add(normals[k]);
    }
    for (let g = 0; g < groupCount; g++) normals[g].copy(smoothed[g]).normalize();
  }
  for (let g = 0; g < groupCount; g++) {
    if (!mobility[g]) continue;
    const members = groupMembers[g], m = skin(members[0]);
    if (Math.abs(m.determinant()) < 1e-6) continue;
    const p = points[g].multiplyScalar(0.001).applyMatrix4(m.invert());
    const n = normals[g].transformDirection(m);
    for (const v of members) {
      position.setXYZ(v, p.x, p.y, p.z);
      if (n.lengthSq() > 0) normal.setXYZ(v, n.x, n.y, n.z);
      aGlove.setXYZ(v, cloth[g].x, cloth[g].y, cloth[g].z);
    }
  }
  position.needsUpdate = normal.needsUpdate = aGlove.needsUpdate = true;
  skinIndex.needsUpdate = skinWeight.needsUpdate = true;
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function smoothstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

// ---------------------------------------------------------------------------
// Geometry attribute cloning & vertex expansion helper
// ---------------------------------------------------------------------------
function cloneAttrWithCapacity(attr, newCount) {
  const itemSize = attr.itemSize;
  const Ctor = attr.array.constructor;
  const arr = new Ctor(newCount * itemSize);
  arr.set(attr.array.subarray(0, Math.min(attr.count, newCount) * itemSize));
  return new THREE.BufferAttribute(arr, itemSize, attr.normalized);
}

function copyVertex(attrs, dst, src) {
  for (let a = 0; a < attrs.length; a++) {
    const { array, itemSize } = attrs[a];
    const d0 = dst * itemSize;
    const s0 = src * itemSize;
    for (let k = 0; k < itemSize; k++) array[d0 + k] = array[s0 + k];
  }
}

function createVertexExpander(geo, extraCap = 24576) {
  const attrNames = Object.keys(geo.attributes);
  const baseCount = geo.attributes.position.count;
  let count = baseCount;
  let cap = baseCount + extraCap;
  const attrs = {};
  const attrList = [];
  for (const name of attrNames) {
    const cloned = cloneAttrWithCapacity(geo.attributes[name], cap);
    attrs[name] = cloned;
    attrList.push(cloned);
  }
  const grow = (needed) => {
    if (needed <= cap) return;
    while (cap < needed) cap = Math.ceil(cap * 1.35) + 4096;
    attrList.length = 0;
    for (const name of attrNames) {
      const next = cloneAttrWithCapacity(attrs[name], cap);
      attrs[name] = next;
      attrList.push(next);
    }
  };
  return {
    attrs,
    attrNames,
    getCount: () => count,
    duplicate(srcIdx) {
      grow(count + 1);
      const dst = count++;
      copyVertex(attrList, dst, srcIdx);
      return dst;
    },
    addMidpoint(vA, vB, px, py, pz) {
      grow(count + 1);
      const dst = count++;
      for (let a = 0; a < attrNames.length; a++) {
        const name = attrNames[a];
        const attr = attrs[name];
        const arr = attr.array;
        const sz = attr.itemSize;
        if (name === 'position') {
          arr[dst * 3] = px;
          arr[dst * 3 + 1] = py;
          arr[dst * 3 + 2] = pz;
        } else if (name === 'skinIndex' || name === 'skinWeight') {
          // Handled together below for proper 8-entry bone merge
        } else {
          const d0 = dst * sz, a0 = vA * sz, b0 = vB * sz;
          for (let k = 0; k < sz; k++) arr[d0 + k] = 0.5 * (arr[a0 + k] + arr[b0 + k]);
        }
      }
      if (attrs.skinIndex && attrs.skinWeight) {
        mergeSkinWeightsMidpoint(attrs.skinIndex.array, attrs.skinWeight.array, vA, vB, dst);
      }
      return dst;
    },
    commit() {
      for (const name of attrNames) {
        const attr = attrs[name];
        const trimmed = attr.array.slice(0, count * attr.itemSize);
        const finalAttr = new THREE.BufferAttribute(trimmed, attr.itemSize, attr.normalized);
        finalAttr.needsUpdate = true;
        geo.setAttribute(name, finalAttr);
      }
    },
  };
}

// Merge two 4-bone skin weight tuples cleanly: sum duplicate bone IDs, keep top 4, renormalize.
const _swBones = new Int32Array(8);
const _swWgts = new Float32Array(8);

function mergeSkinWeightsMidpoint(siArr, swArr, vA, vB, dst) {
  let n = 0;
  const oA = vA * 4, oB = vB * 4;
  for (let k = 0; k < 4; k++) {
    const w = swArr[oA + k] * 0.5;
    if (w <= 1e-6) continue;
    const b = siArr[oA + k];
    let found = -1;
    for (let j = 0; j < n; j++) if (_swBones[j] === b) { found = j; break; }
    if (found >= 0) _swWgts[found] += w;
    else { _swBones[n] = b; _swWgts[n] = w; n++; }
  }
  for (let k = 0; k < 4; k++) {
    const w = swArr[oB + k] * 0.5;
    if (w <= 1e-6) continue;
    const b = siArr[oB + k];
    let found = -1;
    for (let j = 0; j < n; j++) if (_swBones[j] === b) { found = j; break; }
    if (found >= 0) _swWgts[found] += w;
    else { _swBones[n] = b; _swWgts[n] = w; n++; }
  }
  // Simple insertion sort descending by weight (n <= 8)
  for (let i = 1; i < n; i++) {
    const tb = _swBones[i], tw = _swWgts[i];
    let j = i - 1;
    while (j >= 0 && _swWgts[j] < tw) {
      _swBones[j + 1] = _swBones[j];
      _swWgts[j + 1] = _swWgts[j];
      j--;
    }
    _swBones[j + 1] = tb;
    _swWgts[j + 1] = tw;
  }
  const keep = Math.min(4, n);
  let sum = 0;
  for (let k = 0; k < keep; k++) sum += _swWgts[k];
  const inv = sum > 1e-6 ? 1 / sum : 0;
  const oD = dst * 4;
  for (let k = 0; k < 4; k++) {
    if (k < keep && inv > 0) {
      siArr[oD + k] = _swBones[k];
      swArr[oD + k] = _swWgts[k] * inv;
    } else {
      siArr[oD + k] = k === 0 ? siArr[oA] : 0;
      swArr[oD + k] = k === 0 && inv === 0 ? 1 : 0;
    }
  }
}

// ---------------------------------------------------------------------------
// Position-welding & angle-weighted smooth normals across UV seams
// ---------------------------------------------------------------------------
function buildPositionWelds(posAttr, mask = null) {
  const n = posAttr.count;
  const arr = posAttr.array;
  const vertToGroup = new Int32Array(n).fill(-1);
  const groupMembers = [];
  const keyToGroup = new Map();
  // Safe 51-bit integer key at 0.02 mm resolution (range [-1.31..+1.31 m] / [0..2.62 m] fits cleanly in 17 bits/axis)
  for (let i = 0; i < n; i++) {
    if (mask && !mask[i]) continue;
    const o = i * 3;
    const kx = (Math.round(arr[o] * 5e4) + 65536) & 131071;
    const ky = (Math.round(arr[o + 1] * 5e4) + 32768) & 131071;
    const kz = (Math.round(arr[o + 2] * 5e4) + 65536) & 131071;
    const key = (kx * 131072 + ky) * 131072 + kz;
    let g = keyToGroup.get(key);
    if (g === undefined) {
      g = groupMembers.length;
      keyToGroup.set(key, g);
      groupMembers.push([i]);
    } else {
      groupMembers[g].push(i);
    }
    vertToGroup[i] = g;
  }
  return { vertToGroup, groupMembers, groupCount: groupMembers.length };
}

/**
 * Recomputes angle-weighted smooth vertex normals merged by 3D position across UV/chart seams,
 * ensuring zero flat-shaded seam splits on fingers, fingertips, palm, and gauntlet.
 */
export function recomputeWeldedAngleNormals(posAttr, normAttr, indices, mask) {
  if (!posAttr || !normAttr || !indices) return;
  const nVerts = posAttr.count;
  const pArr = posAttr.array;
  const nArr = normAttr.array;

  // Include every vertex participating in any triangle that touches `mask` so seam-border
  // normals blend smoothly across the exact welded 3D position.
  const activeVert = new Uint8Array(nVerts);
  const triCount = Math.floor(indices.length / 3);
  for (let t = 0; t < triCount; t++) {
    const a = indices[t * 3], b = indices[t * 3 + 1], c = indices[t * 3 + 2];
    if (!mask || mask[a] || mask[b] || mask[c]) {
      activeVert[a] = 1;
      activeVert[b] = 1;
      activeVert[c] = 1;
    }
  }

  const { vertToGroup, groupCount } = buildPositionWelds(posAttr, activeVert);
  const acc = new Float64Array(groupCount * 3);

  for (let t = 0; t < triCount; t++) {
    const a = indices[t * 3], b = indices[t * 3 + 1], c = indices[t * 3 + 2];
    const ga = vertToGroup[a], gb = vertToGroup[b], gc = vertToGroup[c];
    if (ga < 0 || gb < 0 || gc < 0) continue;

    const ax = pArr[a * 3], ay = pArr[a * 3 + 1], az = pArr[a * 3 + 2];
    const bx = pArr[b * 3], by = pArr[b * 3 + 1], bz = pArr[b * 3 + 2];
    const cx = pArr[c * 3], cy = pArr[c * 3 + 1], cz = pArr[c * 3 + 2];

    const abx = bx - ax, aby = by - ay, abz = bz - az;
    const acx = cx - ax, acy = cy - ay, acz = cz - az;
    const bcx = cx - bx, bcy = cy - by, bcz = cz - bz;

    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    const nLen = Math.hypot(nx, ny, nz);
    if (nLen < 1e-12) continue;
    const unx = nx / nLen, uny = ny / nLen, unz = nz / nLen;

    const lAB = Math.hypot(abx, aby, abz);
    const lAC = Math.hypot(acx, acy, acz);
    const lBC = Math.hypot(bcx, bcy, bcz);
    if (lAB < 1e-10 || lAC < 1e-10 || lBC < 1e-10) continue;

    // Angle at each corner (angle-weighted normals beat plain area weighting on irregular meshes)
    const cosA = clamp((abx * acx + aby * acy + abz * acz) / (lAB * lAC), -1, 1);
    const cosB = clamp((-abx * bcx - aby * bcy - abz * bcz) / (lAB * lBC), -1, 1);
    const angA = Math.acos(cosA);
    const angB = Math.acos(cosB);
    const angC = Math.max(0, Math.PI - angA - angB);

    const oa = ga * 3, ob = gb * 3, oc = gc * 3;
    acc[oa] += unx * angA; acc[oa + 1] += uny * angA; acc[oa + 2] += unz * angA;
    acc[ob] += unx * angB; acc[ob + 1] += uny * angB; acc[ob + 2] += unz * angB;
    acc[oc] += unx * angC; acc[oc + 1] += uny * angC; acc[oc + 2] += unz * angC;
  }

  for (let i = 0; i < nVerts; i++) {
    if (mask && !mask[i]) continue;
    const g = vertToGroup[i];
    if (g < 0) continue;
    const og = g * 3;
    const nx = acc[og], ny = acc[og + 1], nz = acc[og + 2];
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-9) {
      const o = i * 3;
      nArr[o] = nx / len;
      nArr[o + 1] = ny / len;
      nArr[o + 2] = nz / len;
    }
  }
  normAttr.needsUpdate = true;
}

// ---------------------------------------------------------------------------
// Bind-space hand frame & finger polyline helpers (driver_body.glb)
// ---------------------------------------------------------------------------
function makeFingerPolyline(pts) {
  const segs = [];
  const cumLen = [0];
  let totalLen = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dy, dz) || 1e-5;
    segs.push({
      ax: a.x, ay: a.y, az: a.z,
      dx, dy, dz,
      tx: dx / len, ty: dy / len, tz: dz / len,
      len,
      lenSq: len * len,
      s0: totalLen,
    });
    totalLen += len;
    cumLen.push(totalLen);
  }
  const invTotal = totalLen > 1e-6 ? 1 / totalLen : 1;
  return {
    pts,
    segs,
    cumLen,
    tJoint1: cumLen[1] * invTotal,
    tJoint2: cumLen[2] * invTotal,
    totalLen,
    invTotal,
  };
}

function projectOntoPolylineFast(vx, vy, vz, poly, out) {
  let bestDistSq = Infinity;
  let bestCx = 0, bestCy = 0, bestCz = 0;
  let bestTx = 0, bestTy = 1, bestTz = 0;
  let bestS = 0;
  const segs = poly.segs;
  for (let i = 0; i < segs.length; i++) {
    const sg = segs[i];
    const rx = vx - sg.ax, ry = vy - sg.ay, rz = vz - sg.az;
    const rawU = (rx * sg.dx + ry * sg.dy + rz * sg.dz) / sg.lenSq;
    const u = i === segs.length - 1 ? clamp(rawU, 0, 1.35) : clamp(rawU, 0, 1);
    const cx = sg.ax + sg.dx * u;
    const cy = sg.ay + sg.dy * u;
    const cz = sg.az + sg.dz * u;
    const ex = vx - cx, ey = vy - cy, ez = vz - cz;
    const dSq = ex * ex + ey * ey + ez * ez;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestCx = cx; bestCy = cy; bestCz = cz;
      bestTx = sg.tx; bestTy = sg.ty; bestTz = sg.tz;
      bestS = sg.s0 + sg.len * u;
    }
  }
  out.dist = Math.sqrt(bestDistSq);
  out.cx = bestCx; out.cy = bestCy; out.cz = bestCz;
  out.tx = bestTx; out.ty = bestTy; out.tz = bestTz;
  out.t = bestS * poly.invTotal;
  return out;
}

function buildSideFrame(skinnedMesh, side) {
  const skeleton = skinnedMesh.skeleton;
  if (!skeleton || !skeleton.bones || !skeleton.boneInverses) return null;
  const bones = skeleton.bones;
  const invs = skeleton.boneInverses;
  const nameToIdx = new Map();
  for (let i = 0; i < bones.length; i++) nameToIdx.set(bones[i].name, i);

  const handIdx = nameToIdx.get(`${side}Hand`);
  const forearmIdx = nameToIdx.get(`${side}ForeArm`);
  const mid1Idx = nameToIdx.get(`${side}HandMiddle1`);
  const idx1Idx = nameToIdx.get(`${side}HandIndex1`);
  const pnk1Idx = nameToIdx.get(`${side}HandPinky1`);
  if (handIdx == null || mid1Idx == null || idx1Idx == null || pnk1Idx == null) return null;

  const invHand = invs[handIdx];
  const toHand = new THREE.Matrix4().multiplyMatrices(invHand, skinnedMesh.bindMatrix);
  const fromHand = toHand.clone().invert();

  const boneBindPosInHand = (bIdx) => {
    const m = invs[bIdx].clone().invert();
    return new THREE.Vector3().setFromMatrixPosition(m).applyMatrix4(invHand);
  };

  const pMid1 = boneBindPosInHand(mid1Idx);
  const pIdx1 = boneBindPosInHand(idx1Idx);
  const pPnk1 = boneBindPosInHand(pnk1Idx);

  const along = pMid1.clone().normalize();
  const radRaw = pIdx1.clone().sub(pPnk1);
  radRaw.addScaledVector(along, -radRaw.dot(along)).normalize();

  const dorsal = new THREE.Vector3().crossVectors(along, radRaw).normalize();
  if (side === 'Left') dorsal.negate();

  const radial = new THREE.Vector3().crossVectors(dorsal, along).normalize();
  if (radial.dot(radRaw) < 0) radial.negate();

  const origin = pMid1.clone();
  const toSRD = (vH, out) => {
    const ox = vH.x - origin.x, oy = vH.y - origin.y, oz = vH.z - origin.z;
    out.set(
      ox * along.x + oy * along.y + oz * along.z,
      ox * radial.x + oy * radial.y + oz * radial.z,
      ox * dorsal.x + oy * dorsal.y + oz * dorsal.z
    );
    return out;
  };
  const fromSRD = (s, r, d, out) => {
    out.set(
      origin.x + along.x * s + radial.x * r + dorsal.x * d,
      origin.y + along.y * s + radial.y * r + dorsal.y * d,
      origin.z + along.z * s + radial.z * r + dorsal.z * d
    );
    return out;
  };

  const armBoneIds = new Set();
  const prefix = `${side}Hand`;
  for (let i = 0; i < bones.length; i++) {
    const nm = bones[i].name;
    if (nm === `${side}ForeArm` || nm === `${side}Hand` || nm.startsWith(prefix)) {
      armBoneIds.add(i);
    }
  }

  const fingers = [];
  for (const fn of FINGER_NAMES) {
    const b1 = nameToIdx.get(`${side}Hand${fn}1`);
    const b2 = nameToIdx.get(`${side}Hand${fn}2`);
    const b3 = nameToIdx.get(`${side}Hand${fn}3`);
    if (b1 == null || b2 == null || b3 == null) continue;
    const p1 = boneBindPosInHand(b1);
    const p2 = boneBindPosInHand(b2);
    const p3 = boneBindPosInHand(b3);
    const tipDir = p3.clone().sub(p2).normalize();
    const tipLen = p3.distanceTo(p2) * (fn === 'Thumb' ? 0.92 : 0.96);
    const p4 = p3.clone().addScaledVector(tipDir, tipLen);

    const fBoneIds = new Set([b1, b2, b3]);
    for (let i = 0; i < bones.length; i++) {
      if (bones[i].name.includes(`${side}Hand${fn}`)) fBoneIds.add(i);
    }

    const srd1 = toSRD(p1, new THREE.Vector3());
    const srd4 = toSRD(p4, new THREE.Vector3());
    fingers.push({
      name: fn,
      isThumb: fn === 'Thumb',
      pts: [p1, p2, p3, p4],
      poly: makeFingerPolyline([p1, p2, p3, p4]),
      boneIds: fBoneIds,
      phalanxIds: [b1, b2, b3],
      spec: FINGER_RADII[fn],
      srd1,
      srd4,
    });
  }

  const knuckles = fingers.filter((f) => !f.isThumb).map((f) => ({
    r: f.srd1.y,
    s: f.srd1.x,
    amp: f.name === 'Middle' ? 0.0020 : 0.0015,
  }));

  return {
    side,
    sideSign: side === 'Left' ? 1 : -1,
    handIdx,
    forearmIdx,
    toHand,
    fromHand,
    along,
    radial,
    dorsal,
    origin,
    toSRD,
    fromSRD,
    armBoneIds,
    fingers,
    knuckles,
  };
}

// ---------------------------------------------------------------------------
// Matched elliptical cross sections through the suit, glove and wrist.
// ---------------------------------------------------------------------------
function evalArmPalmTarget(s, rRel, dRel, theta, knuckles) {
  let a, b;
  if (s < GLOVE_S_CUFF) {
    const u = smoothstep(-0.278, GLOVE_S_CUFF, s);
    a = lerp(0.047, 0.037, u);
    b = lerp(0.044, 0.034, u);
    // The fabric gathers just before entering the gauntlet. Ease the
    // diagonal folds out completely before the common sleeve edge.
    const fold = smoothstep(-0.275, -0.248, s) * smoothstep(-0.195, -0.210, s)
      * (0.00085 * Math.sin(338 * s + 1.9 * Math.cos(theta)) + 0.00038 * Math.sin(164 * s + 3 * theta));
    a += fold;
    b += fold;
  } else if (s < GLOVE_S_WRIST) {
    const u = clamp((s - GLOVE_S_CUFF) / (GLOVE_S_WRIST - GLOVE_S_CUFF), 0, 1);
    const sSmooth = u * u * (3 - 2 * u);
    a = lerp(0.037, 0.034, sSmooth);
    b = lerp(0.034, 0.0272, sSmooth);

    const cinch = Math.exp(-Math.pow((s + 0.095) / 0.014, 2));
    a -= 0.0007 * cinch;
    b -= 0.0008 * cinch;

    const gatherEnv = Math.exp(-Math.pow((s + 0.096) / 0.015, 2));
    const gather = Math.sin(theta * 11) * 0.00028 * gatherEnv;
    a += gather;
    b += gather;
  } else {
    const u = clamp((s - GLOVE_S_WRIST) / 0.095, 0, 1);
    const uEase = smoothstep(0, 1, u);
    a = lerp(0.0308, 0.0452, uEase);
    b = lerp(0.0182, 0.0154, uEase);
    const heel = smoothstep(-0.051, GLOVE_S_WRIST, s);
    a += 0.0026 * heel;
    b += 0.0083 * heel;

    const palmCup = Math.exp(-Math.pow((s + 0.040) / 0.030, 2));
    if (dRel < 0) b -= 0.0020 * palmCup;
    else b -= 0.0007 * palmCup;

    if (dRel < 0 && rRel > 0.004) {
      const thenar = Math.exp(-Math.pow((s + 0.050) / 0.024, 2)) * smoothstep(0.004, 0.034, rRel);
      b += 0.0012 * thenar;
    }
    if (dRel < 0 && rRel < -0.008) {
      const hypo = Math.exp(-Math.pow((s + 0.046) / 0.024, 2)) * smoothstep(-0.008, -0.030, rRel);
      b += 0.0010 * hypo;
    }
  }

  const c = Math.cos(theta), sn = Math.sin(theta);
  let rEll = (a * b) / (Math.hypot(b * c, a * sn) || 1e-6);

  if (dRel > 0 && s > -0.032 && s < 0.018) {
    const dorsalFactor = smoothstep(0.0, 0.012, dRel);
    // Exact accepted v2 gentle knuckle contour (zero added bridge displacement; knuckle panel detail stays in shader)
    let bump = 0;
    for (let k = 0; k < knuckles.length; k++) {
      const kn = knuckles[k];
      const ds = (s - kn.s) / 0.0105;
      const dr = (rRel - kn.r) / 0.0080;
      const q = ds * ds + dr * dr;
      if (q < 8) bump += kn.amp * Math.exp(-q);
    }
    rEll += bump * dorsalFactor;
  }
  return rEll;
}

// ---------------------------------------------------------------------------
// Dimension verifier (in-game mm at BODY_SCALE_REF = 0.92)
// ---------------------------------------------------------------------------
function measureSideDimensions(posAttr, sd, vertSide, vertFinger, nVerts, vertHasGloveTri) {
  const vBind = new THREE.Vector3();
  const vH = new THREE.Vector3();
  const srd = new THREE.Vector3();
  const sideTag = sd.side === 'Left' ? 1 : 2;
  const toMm = (m) => +(m * BODY_SCALE_REF * 1000).toFixed(1);

  let palmDMin = Infinity, palmDMax = -Infinity;
  let palmRMin = Infinity, palmRMax = -Infinity;
  let wristDMin = Infinity, wristDMax = -Infinity;
  let cuffRMax = 0, sleeveRMax = 0;

  const fStats = FINGER_NAMES.map(() => ({
    lMin: Infinity, lMax: -Infinity, dMin: Infinity, dMax: -Infinity, tMin: Infinity, tMax: -Infinity, cnt: 0,
    j1Min: Infinity, j1Max: -Infinity, j1Cnt: 0,
    midMin: Infinity, midMax: -Infinity, midCnt: 0,
    j2Min: Infinity, j2Max: -Infinity, j2Cnt: 0,
  }));
  const pr = { dist: 0, cx: 0, cy: 0, cz: 0, tx: 0, ty: 1, tz: 0, t: 0 };

  for (let i = 0; i < nVerts; i++) {
    if (vertSide[i] !== sideTag) continue;
    vBind.fromBufferAttribute(posAttr, i);
    vH.copy(vBind).applyMatrix4(sd.toHand);
    sd.toSRD(vH, srd);
    const s = srd.x, r = srd.y, d = srd.z;

    if (s >= -0.056 && s <= -0.022 && Math.abs(r) < 0.036) {
      if (d < palmDMin) palmDMin = d;
      if (d > palmDMax) palmDMax = d;
    }
    if (s >= -0.048 && s <= -0.014) {
      if (r < palmRMin) palmRMin = r;
      if (r > palmRMax) palmRMax = r;
    }
    if (s >= -0.102 && s <= -0.082) {
      if (d < wristDMin) wristDMin = d;
      if (d > wristDMax) wristDMax = d;
    }
    if (s >= GLOVE_S_CUFF - 0.014 && s <= GLOVE_S_CUFF + 0.012) {
      const rad = Math.hypot(r, d);
      if (vertHasGloveTri[i]) {
        if (rad > cuffRMax) cuffRMax = rad;
      } else if (rad > sleeveRMax) {
        sleeveRMax = rad;
      }
    }

    const fi = vertFinger[i];
    if (fi >= 0 && fi < sd.fingers.length) {
      const fg = sd.fingers[fi];
      projectOntoPolylineFast(vH.x, vH.y, vH.z, fg.poly, pr);
      const st = fStats[fi];
      if (pr.t < st.tMin) st.tMin = pr.t;
      if (pr.t > st.tMax) st.tMax = pr.t;
      if (pr.t >= 0.25 && pr.t <= 0.78) {
        const tx = pr.tx, ty = pr.ty, tz = pr.tz;
        const td = sd.dorsal.x * tx + sd.dorsal.y * ty + sd.dorsal.z * tz;
        let dx = sd.dorsal.x - tx * td, dy = sd.dorsal.y - ty * td, dz = sd.dorsal.z - tz * td;
        const dl = Math.hypot(dx, dy, dz) || 1;
        dx /= dl; dy /= dl; dz /= dl;
        const lx = ty * dz - tz * dy, ly = tz * dx - tx * dz, lz = tx * dy - ty * dx;
        const vx = vH.x - pr.cx, vy = vH.y - pr.cy, vz = vH.z - pr.cz;
        const cl = vx * lx + vy * ly + vz * lz;
        const cd = vx * dx + vy * dy + vz * dz;
        if (cl < st.lMin) st.lMin = cl;
        if (cl > st.lMax) st.lMax = cl;
        if (cd < st.dMin) st.dMin = cd;
        if (cd > st.dMax) st.dMax = cd;
        st.cnt++;
        if (pr.t >= 0.28 && pr.t <= 0.38) {
          if (cl < st.j1Min) st.j1Min = cl;
          if (cl > st.j1Max) st.j1Max = cl;
          st.j1Cnt++;
        }
        if (pr.t >= 0.45 && pr.t <= 0.55) {
          if (cl < st.midMin) st.midMin = cl;
          if (cl > st.midMax) st.midMax = cl;
          st.midCnt++;
        }
        if (pr.t >= 0.62 && pr.t <= 0.72) {
          if (cl < st.j2Min) st.j2Min = cl;
          if (cl > st.j2Max) st.j2Max = cl;
          st.j2Cnt++;
        }
      }
    }
  }

  const fingerWidthMm = {};
  const fingerThickMm = {};
  const fingerLenMm = {};
  const fingerMidWidthMm = {};
  const fingerPipWidthMm = {};
  const fingerDipWidthMm = {};
  for (let fi = 0; fi < FINGER_NAMES.length; fi++) {
    const st = fStats[fi];
    const fn = FINGER_NAMES[fi];
    fingerWidthMm[fn] = st.cnt >= 4 ? toMm(st.lMax - st.lMin) : 0;
    fingerThickMm[fn] = st.cnt >= 4 ? toMm(st.dMax - st.dMin) : 0;
    fingerLenMm[fn] = st.cnt >= 4 && fi < sd.fingers.length
      ? toMm((st.tMax - Math.max(0, st.tMin)) * sd.fingers[fi].poly.totalLen)
      : 0;
    fingerPipWidthMm[fn] = st.j1Cnt >= 4 ? toMm(st.j1Max - st.j1Min) : 0;
    fingerMidWidthMm[fn] = st.midCnt >= 4 ? toMm(st.midMax - st.midMin) : 0;
    fingerDipWidthMm[fn] = st.j2Cnt >= 4 ? toMm(st.j2Max - st.j2Min) : 0;
  }

  return {
    palmThickMm: palmDMax > palmDMin ? toMm(palmDMax - palmDMin) : 0,
    palmWidthMm: palmRMax > palmRMin ? toMm(palmRMax - palmRMin) : 0,
    wristThickMm: wristDMax > wristDMin ? toMm(wristDMax - wristDMin) : 0,
    gauntletLenMm: toMm(GLOVE_S_WRIST - GLOVE_S_CUFF),
    cuffOverSleeveMm: toMm(Math.max(0, cuffRMax - sleeveRMax)),
    fingerWidthMm,
    fingerThickMm,
    fingerLenMm,
    fingerMidWidthMm,
    fingerPipWidthMm,
    fingerDipWidthMm,
  };
}

// ---------------------------------------------------------------------------
// Redistribute axial finger / thumb skin weights smoothly across P1 -> P2 -> P3
// Fixes driver_body.glb's 79%-on-Thumb3 rigid wedge bug & sharp finger joint creases.
// ---------------------------------------------------------------------------
function smoothFingerSkinWeights(siArr, swArr, vertIdx, phalanxIds, tNorm, tJ1, tJ2, blendAmount) {
  const b1 = phalanxIds[0], b2 = phalanxIds[1], b3 = phalanxIds[2];
  const o4 = vertIdx * 4;
  let wFinger = 0;
  const others = [];
  for (let k = 0; k < 4; k++) {
    const bi = siArr[o4 + k];
    const wt = swArr[o4 + k];
    if (wt <= 1e-6) continue;
    if (bi === b1 || bi === b2 || bi === b3) {
      wFinger += wt;
    } else {
      others.push([bi, wt]);
    }
  }
  if (wFinger < 0.22) return;

  // Smooth anatomical transition bands centered at actual bone joints tJ1 and tJ2
  const halfBand1 = 0.17;
  const halfBand2 = 0.17;
  const s12 = smoothstep(tJ1 - halfBand1, tJ1 + halfBand1, tNorm);
  const s23 = smoothstep(tJ2 - halfBand2, tJ2 + halfBand2, tNorm);
  const tgt1 = (1 - s12) * wFinger;
  const tgt2 = s12 * (1 - s23) * wFinger;
  const tgt3 = s23 * wFinger;

  let cur1 = 0, cur2 = 0, cur3 = 0;
  for (let k = 0; k < 4; k++) {
    const bi = siArr[o4 + k], wt = swArr[o4 + k];
    if (bi === b1) cur1 += wt;
    else if (bi === b2) cur2 += wt;
    else if (bi === b3) cur3 += wt;
  }

  const outEntries = [...others];
  const w1 = lerp(cur1, tgt1, blendAmount);
  const w2 = lerp(cur2, tgt2, blendAmount);
  const w3 = lerp(cur3, tgt3, blendAmount);
  if (w1 > 1e-5) outEntries.push([b1, w1]);
  if (w2 > 1e-5) outEntries.push([b2, w2]);
  if (w3 > 1e-5) outEntries.push([b3, w3]);

  outEntries.sort((a, b) => b[1] - a[1]);
  const keep = Math.min(4, outEntries.length);
  let sum = 0;
  for (let k = 0; k < keep; k++) sum += outEntries[k][1];
  const inv = sum > 1e-6 ? 1 / sum : 1;
  for (let k = 0; k < 4; k++) {
    if (k < keep) {
      siArr[o4 + k] = outEntries[k][0];
      swArr[o4 + k] = outEntries[k][1] * inv;
    } else {
      siArr[o4 + k] = 0;
      swArr[o4 + k] = 0;
    }
  }
}

// ---------------------------------------------------------------------------
// Selective 1-level position-welded Loop subdivision on hand & fingers (watertight red-green)
// ---------------------------------------------------------------------------
function subdivideGloveHandRegion(expander, gloveTriList, vertSide, vertS, posWeldMask) {
  const posAttr = expander.attrs.position;
  const nVertsBefore = expander.getCount();
  const nGlvTris = Math.floor(gloveTriList.length / 3);
  if (nGlvTris === 0) return gloveTriList;

  // Build position welds across all vertices referenced by glove triangles
  const glvVertMask = new Uint8Array(nVertsBefore);
  for (let i = 0; i < gloveTriList.length; i++) glvVertMask[gloveTriList[i]] = 1;
  const { vertToGroup, groupMembers, groupCount } = buildPositionWelds(posAttr, glvVertMask);

  // Mark hand/finger triangles distal of GLOVE_S_SUBDIV (strictly inside glove group, well clear of cuff hem)
  const subMask = new Uint8Array(nGlvTris);
  for (let t = 0; t < nGlvTris; t++) {
    const a = gloveTriList[t * 3], b = gloveTriList[t * 3 + 1], c = gloveTriList[t * 3 + 2];
    const sa = a < vertS.length ? vertS[a] : -1;
    const sb = b < vertS.length ? vertS[b] : -1;
    const sc = c < vertS.length ? vertS[c] : -1;
    if (sa >= GLOVE_S_SUBDIV && sb >= GLOVE_S_SUBDIV && sc >= GLOVE_S_SUBDIV) {
      subMask[t] = 1;
    }
  }

  const edgeKey = (ga, gb) => (ga < gb ? ga * 131072 + gb : gb * 131072 + ga);

  // Iteratively promote any non-subdivided glove tri whose 3 edges are all split so red-green
  // conforming triangulation only needs 0, 1, 2, or 4 splits (100% watertight, zero T-junctions).
  let splitEdges = new Set();
  for (let pass = 0; pass < 3; pass++) {
    splitEdges = new Set();
    for (let t = 0; t < nGlvTris; t++) {
      if (!subMask[t]) continue;
      const ga = vertToGroup[gloveTriList[t * 3]];
      const gb = vertToGroup[gloveTriList[t * 3 + 1]];
      const gc = vertToGroup[gloveTriList[t * 3 + 2]];
      if (ga === gb || gb === gc || gc === ga) continue;
      splitEdges.add(edgeKey(ga, gb));
      splitEdges.add(edgeKey(gb, gc));
      splitEdges.add(edgeKey(gc, ga));
    }
    let promoted = false;
    for (let t = 0; t < nGlvTris; t++) {
      if (subMask[t]) continue;
      const ga = vertToGroup[gloveTriList[t * 3]];
      const gb = vertToGroup[gloveTriList[t * 3 + 1]];
      const gc = vertToGroup[gloveTriList[t * 3 + 2]];
      let cnt = 0;
      if (splitEdges.has(edgeKey(ga, gb))) cnt++;
      if (splitEdges.has(edgeKey(gb, gc))) cnt++;
      if (splitEdges.has(edgeKey(gc, ga))) cnt++;
      if (cnt === 3) {
        subMask[t] = 1;
        promoted = true;
      }
    }
    if (!promoted) break;
  }

  // Gather welded 1-ring adjacency & opposite vertices for Loop stencils
  const grpTouchesNonSub = new Uint8Array(groupCount);
  const grpInSub = new Uint8Array(groupCount);
  const grpNbrs = Array.from({ length: groupCount }, () => []);
  const edgeOpps = new Map(); // edgeKey -> [oppG1, oppG2]

  const addGrpNbr = (g1, g2) => {
    if (g1 === g2) return;
    const arr = grpNbrs[g1];
    for (let k = 0; k < arr.length; k++) if (arr[k] === g2) return;
    arr.push(g2);
  };
  const regEdgeOpp = (g1, g2, gOpp) => {
    const k = edgeKey(g1, g2);
    let rec = edgeOpps.get(k);
    if (!rec) { rec = [gOpp, -1]; edgeOpps.set(k, rec); }
    else if (rec[1] === -1 && rec[0] !== gOpp) { rec[1] = gOpp; }
  };

  for (let t = 0; t < nGlvTris; t++) {
    const ga = vertToGroup[gloveTriList[t * 3]];
    const gb = vertToGroup[gloveTriList[t * 3 + 1]];
    const gc = vertToGroup[gloveTriList[t * 3 + 2]];
    if (ga < 0 || gb < 0 || gc < 0) continue;
    if (subMask[t]) {
      grpInSub[ga] = 1; grpInSub[gb] = 1; grpInSub[gc] = 1;
      addGrpNbr(ga, gb); addGrpNbr(gb, ga);
      addGrpNbr(gb, gc); addGrpNbr(gc, gb);
      addGrpNbr(gc, ga); addGrpNbr(ga, gc);
      regEdgeOpp(ga, gb, gc);
      regEdgeOpp(gb, gc, ga);
      regEdgeOpp(gc, ga, gb);
    } else {
      grpTouchesNonSub[ga] = 1; grpTouchesNonSub[gb] = 1; grpTouchesNonSub[gc] = 1;
    }
  }

  // Snapshot original group positions
  const pArr = posAttr.array;
  const origGrpPos = new Float32Array(groupCount * 3);
  for (let g = 0; g < groupCount; g++) {
    const rep = groupMembers[g][0];
    origGrpPos[g * 3] = pArr[rep * 3];
    origGrpPos[g * 3 + 1] = pArr[rep * 3 + 1];
    origGrpPos[g * 3 + 2] = pArr[rep * 3 + 2];
  }

  // Blend 0.72 Loop smoothing + 0.28 linear: rounds all boxy finger edges & flat fingertips
  // into smooth organic cylinders & domes while preserving exact target millimeter diameters.
  const LOOP_STRENGTH = 0.72;

  // 1. Update interior subdivided vertex positions via Warren's Loop vertex rule
  for (let g = 0; g < groupCount; g++) {
    if (!grpInSub[g] || grpTouchesNonSub[g]) continue;
    const nbrs = grpNbrs[g];
    const n = nbrs.length;
    if (n < 3) continue;
    // Boundary vertex check: if any incident edge has only 1 opposite, keep pinned to avoid shrinking holes
    let isManifoldInterior = true;
    for (let k = 0; k < n; k++) {
      const rec = edgeOpps.get(edgeKey(g, nbrs[k]));
      if (!rec || rec[1] < 0) { isManifoldInterior = false; break; }
    }
    if (!isManifoldInterior) continue;

    const beta = n === 3 ? (3 / 16) : (3 / (8 * n));
    const ox = origGrpPos[g * 3], oy = origGrpPos[g * 3 + 1], oz = origGrpPos[g * 3 + 2];
    let sx = 0, sy = 0, sz = 0;
    for (let k = 0; k < n; k++) {
      const ng = nbrs[k] * 3;
      sx += origGrpPos[ng]; sy += origGrpPos[ng + 1]; sz += origGrpPos[ng + 2];
    }
    const lx = (1 - n * beta) * ox + beta * sx;
    const ly = (1 - n * beta) * oy + beta * sy;
    const lz = (1 - n * beta) * oz + beta * sz;

    const fx = lerp(ox, lx, LOOP_STRENGTH);
    const fy = lerp(oy, ly, LOOP_STRENGTH);
    const fz = lerp(oz, lz, LOOP_STRENGTH);

    const members = groupMembers[g];
    for (let m = 0; m < members.length; m++) {
      posAttr.setXYZ(members[m], fx, fy, fz);
    }
  }

  // 2. Create welded midpoint vertices on all split edges (Loop edge stencil on interior edges,
  //    exact linear midpoint on boundary edges so non-subdivided neighbors stay 100% crack-free).
  const edgeMidVert = new Map();
  const getOrCreateMid = (vA, vB) => {
    const ga = vertToGroup[vA], gb = vertToGroup[vB];
    const k = edgeKey(ga, gb);
    const existing = edgeMidVert.get(k);
    if (existing !== undefined) return existing;

    const ax = origGrpPos[ga * 3], ay = origGrpPos[ga * 3 + 1], az = origGrpPos[ga * 3 + 2];
    const bx = origGrpPos[gb * 3], by = origGrpPos[gb * 3 + 1], bz = origGrpPos[gb * 3 + 2];
    let mx = 0.5 * (ax + bx);
    let my = 0.5 * (ay + by);
    let mz = 0.5 * (az + bz);

    const isInteriorEdge = !grpTouchesNonSub[ga] && !grpTouchesNonSub[gb];
    const opps = edgeOpps.get(k);
    if (isInteriorEdge && opps && opps[0] >= 0 && opps[1] >= 0) {
      const c0 = opps[0] * 3, c1 = opps[1] * 3;
      const lmx = 0.375 * (ax + bx) + 0.125 * (origGrpPos[c0] + origGrpPos[c1]);
      const lmy = 0.375 * (ay + by) + 0.125 * (origGrpPos[c0 + 1] + origGrpPos[c1 + 1]);
      const lmz = 0.375 * (az + bz) + 0.125 * (origGrpPos[c0 + 2] + origGrpPos[c1 + 2]);
      mx = lerp(mx, lmx, LOOP_STRENGTH);
      my = lerp(my, lmy, LOOP_STRENGTH);
      mz = lerp(mz, lmz, LOOP_STRENGTH);
    }

    const mv = expander.addMidpoint(vA, vB, mx, my, mz);
    edgeMidVert.set(k, mv);
    return mv;
  };

  // 3. Emit conforming subdivided + red-green transition triangles
  const outTris = [];
  for (let t = 0; t < nGlvTris; t++) {
    const a = gloveTriList[t * 3], b = gloveTriList[t * 3 + 1], c = gloveTriList[t * 3 + 2];
    const ga = vertToGroup[a], gb = vertToGroup[b], gc = vertToGroup[c];
    if (subMask[t]) {
      const mAB = getOrCreateMid(a, b);
      const mBC = getOrCreateMid(b, c);
      const mCA = getOrCreateMid(c, a);
      outTris.push(a, mAB, mCA);
      outTris.push(mAB, b, mBC);
      outTris.push(mCA, mBC, c);
      outTris.push(mAB, mBC, mCA);
    } else {
      const sAB = splitEdges.has(edgeKey(ga, gb));
      const sBC = splitEdges.has(edgeKey(gb, gc));
      const sCA = splitEdges.has(edgeKey(gc, ga));
      const cnt = (sAB ? 1 : 0) + (sBC ? 1 : 0) + (sCA ? 1 : 0);
      if (cnt === 0) {
        outTris.push(a, b, c);
      } else if (cnt === 1) {
        if (sAB) {
          const m = getOrCreateMid(a, b);
          outTris.push(a, m, c, m, b, c);
        } else if (sBC) {
          const m = getOrCreateMid(b, c);
          outTris.push(a, b, m, a, m, c);
        } else {
          const m = getOrCreateMid(c, a);
          outTris.push(a, b, m, m, b, c);
        }
      } else if (cnt === 2) {
        // Rotate triangle so unsplit edge is (c -> a)
        let v0 = a, v1 = b, v2 = c;
        if (!sAB) { v0 = b; v1 = c; v2 = a; }
        else if (!sBC) { v0 = c; v1 = a; v2 = b; }
        const m01 = getOrCreateMid(v0, v1);
        const m12 = getOrCreateMid(v1, v2);
        outTris.push(v0, m01, m12, v0, m12, v2, m01, v1, m12);
      } else {
        const mAB = getOrCreateMid(a, b);
        const mBC = getOrCreateMid(b, c);
        const mCA = getOrCreateMid(c, a);
        outTris.push(a, mAB, mCA, mAB, b, mBC, mCA, mBC, c, mAB, mBC, mCA);
      }
    }
  }

  return outTris;
}

// ---------------------------------------------------------------------------
// PUBLIC: Load-time bind-space anatomical shaper + selective Loop subdiv + 2-group split
// ---------------------------------------------------------------------------
export function reshapeRigGloves(skinnedMesh) {
  const geo = skinnedMesh && skinnedMesh.geometry;
  if (!geo || !geo.attributes || !geo.attributes.position || !geo.index || !skinnedMesh.skeleton) {
    return null;
  }
  if (
    geo.userData &&
    geo.userData._glovesReshaped &&
    geo.attributes.aGlove &&
    geo.groups &&
    geo.groups.length >= 2
  ) {
    return geo.userData._gloveInfo || null;
  }

  const pos = geo.attributes.position;
  const norm = geo.attributes.normal;
  const si = geo.attributes.skinIndex;
  const sw = geo.attributes.skinWeight;
  const nBase = pos.count;

  const sides = [buildSideFrame(skinnedMesh, 'Left'), buildSideFrame(skinnedMesh, 'Right')].filter(Boolean);
  if (sides.length !== 2) return null;

  const maxBoneId = skinnedMesh.skeleton.bones.length + 2;
  const isArmBone = [new Uint8Array(maxBoneId), new Uint8Array(maxBoneId)];
  const boneFingerMap = [new Int8Array(maxBoneId).fill(-1), new Int8Array(maxBoneId).fill(-1)];
  for (let s = 0; s < 2; s++) {
    for (const bi of sides[s].armBoneIds) isArmBone[s][bi] = 1;
    for (let fi = 0; fi < sides[s].fingers.length; fi++) {
      for (const bi of sides[s].fingers[fi].boneIds) boneFingerMap[s][bi] = fi;
    }
  }

  const vertSide = new Uint8Array(nBase);
  const vertS = new Float32Array(nBase);
  const vertR = new Float32Array(nBase);
  const vertD = new Float32Array(nBase);
  const vertFinger = new Int8Array(nBase).fill(-1);
  const vertFingerT = new Float32Array(nBase);
  const touchedMask = new Uint8Array(nBase);

  const vBind = new THREE.Vector3();
  const vH = new THREE.Vector3();
  const srd = new THREE.Vector3();

  // Pass 1a: classify arm/hand vertices & compute smooth per-slice centerlines (rMid, dMid)
  const SLICE_MIN = -0.30;
  const SLICE_STEP = 0.012;
  const SLICE_COUNT = 30;
  const sliceData = sides.map(() => ({
    rMin: new Float32Array(SLICE_COUNT).fill(1e9),
    rMax: new Float32Array(SLICE_COUNT).fill(-1e9),
    dMin: new Float32Array(SLICE_COUNT).fill(1e9),
    dMax: new Float32Array(SLICE_COUNT).fill(-1e9),
    cnt: new Uint32Array(SLICE_COUNT),
    rMid: new Float32Array(SLICE_COUNT),
    dMid: new Float32Array(SLICE_COUNT),
  }));

  const bonePhalanxMap = [new Int8Array(maxBoneId).fill(-1), new Int8Array(maxBoneId).fill(-1)];
  const phalanxAccum = [0, 1].map(() =>
    Array.from({ length: 5 }, () => ({
      sx: [0, 0, 0], sy: [0, 0, 0], sz: [0, 0, 0], sw: [0, 0, 0],
      tipVerts: [],
    }))
  );
  for (let s = 0; s < 2; s++) {
    for (let fi = 0; fi < sides[s].fingers.length; fi++) {
      const pids = sides[s].fingers[fi].phalanxIds;
      for (let pk = 0; pk < 3; pk++) {
        if (pids[pk] != null) bonePhalanxMap[s][pids[pk]] = fi * 3 + pk;
      }
    }
  }

  const siArr = si.array, swArr = sw.array, posArr = pos.array;
  for (let i = 0; i < nBase; i++) {
    const o4 = i * 4;
    let wL = 0, wR = 0;
    for (let k = 0; k < 4; k++) {
      const bi = siArr[o4 + k];
      const wt = swArr[o4 + k];
      if (isArmBone[0][bi]) wL += wt;
      if (isArmBone[1][bi]) wR += wt;
    }
    const sideIdx = wL > 0.5 ? 0 : wR > 0.5 ? 1 : -1;
    if (sideIdx < 0) continue;
    const sd = sides[sideIdx];
    const o3 = i * 3;
    vBind.set(posArr[o3], posArr[o3 + 1], posArr[o3 + 2]);
    vH.copy(vBind).applyMatrix4(sd.toHand);
    sd.toSRD(vH, srd);
    if (srd.x < GLOVE_S_ARM_FADE_START - 0.01) continue;

    vertSide[i] = sideIdx + 1;
    vertS[i] = srd.x;
    vertR[i] = srd.y;
    vertD[i] = srd.z;

    if (srd.x > -0.068) {
      const bpMap = bonePhalanxMap[sideIdx];
      for (let k = 0; k < 4; k++) {
        const tag = bpMap[siArr[o4 + k]];
        if (tag >= 0) {
          const wt = swArr[o4 + k];
          if (wt >= 0.45) {
            const fi = (tag / 3) | 0;
            const pk = tag % 3;
            const acc = phalanxAccum[sideIdx][fi];
            acc.sx[pk] += vH.x * wt;
            acc.sy[pk] += vH.y * wt;
            acc.sz[pk] += vH.z * wt;
            acc.sw[pk] += wt;
            if (pk === 2 && wt >= 0.55) {
              acc.tipVerts.push(vH.x, vH.y, vH.z);
            }
          }
        }
      }
    }

    const isThumbZone = srd.y > 0.036 && srd.x > -0.072;
    if (!isThumbZone && srd.x <= 0.018) {
      const bi = clamp(Math.floor((srd.x - SLICE_MIN) / SLICE_STEP), 0, SLICE_COUNT - 1);
      const sl = sliceData[sideIdx];
      sl.cnt[bi]++;
      if (srd.y < sl.rMin[bi]) sl.rMin[bi] = srd.y;
      if (srd.y > sl.rMax[bi]) sl.rMax[bi] = srd.y;
      if (srd.z < sl.dMin[bi]) sl.dMin[bi] = srd.z;
      if (srd.z > sl.dMax[bi]) sl.dMax[bi] = srd.z;
    }
  }

  // Refine each finger polyline to its true mesh-centered axis & actual physical fingertip
  for (let sideIdx = 0; sideIdx < 2; sideIdx++) {
    const sd = sides[sideIdx];
    for (let fi = 0; fi < sd.fingers.length; fi++) {
      const fg = sd.fingers[fi];
      const acc = phalanxAccum[sideIdx][fi];
      const p1 = fg.pts[0].clone();
      const p2 = fg.pts[1].clone();
      const p3 = fg.pts[2].clone();
      const baseDir = p3.clone().sub(p1).normalize();
      const recenter = (pBone, pk, maxShift) => {
        if (acc.sw[pk] < 2.0) return pBone;
        const c = new THREE.Vector3(acc.sx[pk] / acc.sw[pk], acc.sy[pk] / acc.sw[pk], acc.sz[pk] / acc.sw[pk]);
        const delta = c.sub(pBone);
        delta.addScaledVector(baseDir, -delta.dot(baseDir));
        const len = delta.length();
        if (len > maxShift) delta.multiplyScalar(maxShift / len);
        return pBone.clone().add(delta);
      };
      const c1 = recenter(p1, 0, 0.008);
      const c2 = recenter(p2, 1, 0.009);
      const c3 = recenter(p3, 2, 0.009);
      const tipDir = c3.clone().sub(c2);
      if (tipDir.lengthSq() < 1e-6) tipDir.copy(p3).sub(p2);
      tipDir.normalize();

      let tipDist = fg.pts[3].distanceTo(p3);
      if (acc.tipVerts.length >= 12) {
        const projs = [];
        for (let m = 0; m < acc.tipVerts.length; m += 3) {
          const vx = acc.tipVerts[m] - c3.x;
          const vy = acc.tipVerts[m + 1] - c3.y;
          const vz = acc.tipVerts[m + 2] - c3.z;
          projs.push(vx * tipDir.x + vy * tipDir.y + vz * tipDir.z);
        }
        projs.sort((a, b) => a - b);
        const p98 = projs[Math.min(projs.length - 1, Math.floor(projs.length * 0.98))];
        if (p98 > 0.010) tipDist = Math.max(tipDist, p98 - 0.0012);
      }
      const pTip = c3.clone().addScaledVector(tipDir, tipDist);
      fg.pts = [c1, c2, c3, pTip];
      fg.poly = makeFingerPolyline(fg.pts);
      sd.toSRD(c1, fg.srd1);
      sd.toSRD(pTip, fg.srd4);
    }
  }

  for (let sideIdx = 0; sideIdx < 2; sideIdx++) {
    const sl = sliceData[sideIdx];
    const rawR = new Float32Array(SLICE_COUNT);
    const rawD = new Float32Array(SLICE_COUNT);
    let lastR = 0, lastD = 0;
    for (let b = 0; b < SLICE_COUNT; b++) {
      if (sl.cnt[b] >= 6) {
        lastR = 0.5 * (sl.rMin[b] + sl.rMax[b]);
        lastD = 0.5 * (sl.dMin[b] + sl.dMax[b]);
      }
      rawR[b] = lastR;
      rawD[b] = lastD;
    }
    for (let b = 0; b < SLICE_COUNT; b++) {
      let sr = 0, sd = 0, swt = 0;
      for (let d = -2; d <= 2; d++) {
        const k = clamp(b + d, 0, SLICE_COUNT - 1);
        const w = 3 - Math.abs(d);
        sr += rawR[k] * w;
        sd += rawD[k] * w;
        swt += w;
      }
      sl.rMid[b] = sr / swt;
      sl.dMid[b] = sd / swt;
    }
  }

  const sectionCenter = (sideIdx, s) => {
    const sl = sliceData[sideIdx];
    const f = clamp((s - SLICE_MIN) / SLICE_STEP, 0, SLICE_COUNT - 1.0001);
    const b0 = Math.floor(f), b1 = Math.min(SLICE_COUNT - 1, b0 + 1), u = f - b0;
    return [lerp(sl.rMid[b0], sl.rMid[b1], u), lerp(sl.dMid[b0], sl.dMid[b1], u)];
  };
  // A common axis through the folded hem keeps the looser, bunched sleeve
  // from kicking out to one side immediately before it enters the glove.
  const cuffCenters = [sectionCenter(0, GLOVE_S_CUFF), sectionCenter(1, GLOVE_S_CUFF)];
  const sampleCenter = (sideIdx, s) => {
    const c = sectionCenter(sideIdx, s), hem = cuffCenters[sideIdx];
    const w = smoothstep(-0.253, -0.212, s) * smoothstep(-0.139, -0.174, s);
    c[0] = lerp(c[0], hem[0], w);
    c[1] = lerp(c[1], hem[1], w);
    return c;
  };

  // Partition triangles into suit vs glove BEFORE shaping so cuff-boundary vertices align cleanly on s = GLOVE_S_CUFF
  const origIdx = geo.index.array;
  const origTriCount = Math.floor(origIdx.length / 3);
  const triIsGlove = new Uint8Array(origTriCount);
  const vertHasSuitTri = new Uint8Array(nBase);
  const vertHasGloveTri = new Uint8Array(nBase);

  for (let t = 0; t < origTriCount; t++) {
    const a = origIdx[t * 3], b = origIdx[t * 3 + 1], c = origIdx[t * 3 + 2];
    const sa = vertSide[a], sb = vertSide[b], sc = vertSide[c];
    let isGlv = 0;
    if (sa > 0 && sa === sb && sb === sc) {
      if ((vertS[a] + vertS[b] + vertS[c]) / 3 >= GLOVE_S_CUFF) isGlv = 1;
    } else if (sa > 0 || sb > 0 || sc > 0) {
      let sumS = 0, cntS = 0;
      if (sa > 0) { sumS += vertS[a]; cntS++; }
      if (sb > 0) { sumS += vertS[b]; cntS++; }
      if (sc > 0) { sumS += vertS[c]; cntS++; }
      if (cntS > 0 && sumS / cntS >= GLOVE_S_CUFF) isGlv = 1;
    }
    triIsGlove[t] = isGlv;
    if (isGlv) {
      vertHasGloveTri[a] = 1; vertHasGloveTri[b] = 1; vertHasGloveTri[c] = 1;
    } else {
      vertHasSuitTri[a] = 1; vertHasSuitTri[b] = 1; vertHasSuitTri[c] = 1;
    }
  }

  // Position-weld all arm vertices so UV seams NEVER split cuff edges, normals, or Taubin smoothing!
  const armMask = new Uint8Array(nBase);
  for (let i = 0; i < nBase; i++) if (vertSide[i] > 0) armMask[i] = 1;
  const { vertToGroup: armV2G, groupMembers: armGMembers, groupCount: nArmGroups } = buildPositionWelds(pos, armMask);

  // Mark cuff boundary across welded groups and iteratively peel any glove sliver triangle whose all 3
  // corners lie on the boundary ring (guarantees a simple 1-manifold cuff edge with ZERO flattened/flipped tris!).
  const isCuffBoundaryVert = new Uint8Array(nBase);
  const recomputeCuffBoundary = () => {
    vertHasSuitTri.fill(0);
    vertHasGloveTri.fill(0);
    isCuffBoundaryVert.fill(0);
    for (let t = 0; t < origTriCount; t++) {
      const a = origIdx[t * 3], b = origIdx[t * 3 + 1], c = origIdx[t * 3 + 2];
      if (triIsGlove[t]) {
        vertHasGloveTri[a] = 1; vertHasGloveTri[b] = 1; vertHasGloveTri[c] = 1;
      } else {
        vertHasSuitTri[a] = 1; vertHasSuitTri[b] = 1; vertHasSuitTri[c] = 1;
      }
    }
    for (let g = 0; g < nArmGroups; g++) {
      const members = armGMembers[g];
      let hasSuit = false, hasGlv = false;
      for (let m = 0; m < members.length; m++) {
        const vi = members[m];
        if (vertHasSuitTri[vi]) hasSuit = true;
        if (vertHasGloveTri[vi]) hasGlv = true;
      }
      if (hasSuit && hasGlv) {
        for (let m = 0; m < members.length; m++) isCuffBoundaryVert[members[m]] = 1;
      }
    }
  };
  for (let pass = 0; pass < 4; pass++) {
    recomputeCuffBoundary();
    let peeled = 0;
    for (let t = 0; t < origTriCount; t++) {
      if (!triIsGlove[t]) continue;
      const a = origIdx[t * 3], b = origIdx[t * 3 + 1], c = origIdx[t * 3 + 2];
      if (isCuffBoundaryVert[a] && isCuffBoundaryVert[b] && isCuffBoundaryVert[c]) {
        triIsGlove[t] = 0;
        peeled++;
      }
    }
    if (peeled === 0) break;
  }
  recomputeCuffBoundary();

  // Build WELDED 1-ring adjacency & smooth welded normals on untouched arm mesh
  const grpNbrSets = Array.from({ length: nArmGroups }, () => []);
  const addGrpNbr = (ga, gb) => {
    if (ga < 0 || gb < 0 || ga === gb) return;
    const arr = grpNbrSets[ga];
    for (let k = 0; k < arr.length; k++) if (arr[k] === gb) return;
    arr.push(gb);
  };
  const rawGrpNorm = new Float32Array(nArmGroups * 3);
  for (let t = 0; t < origTriCount; t++) {
    const a = origIdx[t * 3], b = origIdx[t * 3 + 1], c = origIdx[t * 3 + 2];
    const ga = armV2G[a], gb = armV2G[b], gc = armV2G[c];
    if (ga < 0 && gb < 0 && gc < 0) continue;
    addGrpNbr(ga, gb); addGrpNbr(gb, ga);
    addGrpNbr(gb, gc); addGrpNbr(gc, gb);
    addGrpNbr(gc, ga); addGrpNbr(ga, gc);
    const x0 = posArr[a * 3], y0 = posArr[a * 3 + 1], z0 = posArr[a * 3 + 2];
    const e1x = posArr[b * 3] - x0, e1y = posArr[b * 3 + 1] - y0, e1z = posArr[b * 3 + 2] - z0;
    const e2x = posArr[c * 3] - x0, e2y = posArr[c * 3 + 1] - y0, e2z = posArr[c * 3 + 2] - z0;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    if (ga >= 0) { rawGrpNorm[ga * 3] += nx; rawGrpNorm[ga * 3 + 1] += ny; rawGrpNorm[ga * 3 + 2] += nz; }
    if (gb >= 0) { rawGrpNorm[gb * 3] += nx; rawGrpNorm[gb * 3 + 1] += ny; rawGrpNorm[gb * 3 + 2] += nz; }
    if (gc >= 0) { rawGrpNorm[gc * 3] += nx; rawGrpNorm[gc * 3 + 1] += ny; rawGrpNorm[gc * 3 + 2] += nz; }
  }
  for (let g = 0; g < nArmGroups; g++) {
    const o = g * 3;
    const len = Math.hypot(rawGrpNorm[o], rawGrpNorm[o + 1], rawGrpNorm[o + 2]) || 1;
    rawGrpNorm[o] /= len; rawGrpNorm[o + 1] /= len; rawGrpNorm[o + 2] /= len;
  }
  let nSmoothA = rawGrpNorm;
  let nSmoothB = new Float32Array(nArmGroups * 3);
  for (let pass = 0; pass < 2; pass++) {
    for (let g = 0; g < nArmGroups; g++) {
      const o = g * 3;
      let sx = nSmoothA[o] * 2.0, sy = nSmoothA[o + 1] * 2.0, sz = nSmoothA[o + 2] * 2.0;
      const nbrs = grpNbrSets[g];
      for (let k = 0; k < nbrs.length; k++) {
        const no = nbrs[k] * 3;
        sx += nSmoothA[no]; sy += nSmoothA[no + 1]; sz += nSmoothA[no + 2];
      }
      const len = Math.hypot(sx, sy, sz) || 1;
      nSmoothB[o] = sx / len; nSmoothB[o + 1] = sy / len; nSmoothB[o + 2] = sz / len;
    }
    const tmp = nSmoothA; nSmoothA = nSmoothB; nSmoothB = tmp;
  }
  const origGrpNormSmooth = nSmoothA;

  // Per-finger gentle normal-inward slimming depths (meters): [Thumb, Index, Middle, Ring, Pinky]
  const FINGER_SHRINK_M = [0.0011, 0.0009, 0.0014, 0.0015, 0.0007];
  const grpFingerSmoothW = new Float32Array(nArmGroups);

  // Build TRUE per-finger mesh centerlines (12 t-bins per finger) from actual mesh vertices so
  // cross-section rounding NEVER crushes or pinches curved Pinky/Ring/Thumb tips against an offset bone axis!
  const F_BINS = 12;
  const fingerMeshCtr = sides.map((sd, sideIdx) => {
    const perFin = sd.fingers.map((fg) => ({
      sx: new Float64Array(F_BINS),
      sy: new Float64Array(F_BINS),
      sz: new Float64Array(F_BINS),
      cnt: new Uint32Array(F_BINS),
      cx: new Float32Array(F_BINS),
      cy: new Float32Array(F_BINS),
      cz: new Float32Array(F_BINS),
      thumbAxis: fg.poly.pts[3].clone().sub(fg.poly.pts[0]).normalize(),
    }));
    const prC = { dist: 0, cx: 0, cy: 0, cz: 0, tx: 0, ty: 1, tz: 0, t: 0 };
    const bfMap = boneFingerMap[sideIdx];
    for (let i = 0; i < nBase; i++) {
      if (vertSide[i] !== sideIdx + 1) continue;
      const o4 = i * 4;
      let bestFi = -1, bestW = 0.42;
      for (let k = 0; k < 4; k++) {
        const fi = bfMap[siArr[o4 + k]];
        if (fi >= 0 && swArr[o4 + k] > bestW) { bestW = swArr[o4 + k]; bestFi = fi; }
      }
      if (bestFi < 0) continue;
      vBind.set(posArr[i * 3], posArr[i * 3 + 1], posArr[i * 3 + 2]);
      vH.copy(vBind).applyMatrix4(sd.toHand);
      projectOntoPolylineFast(vH.x, vH.y, vH.z, sd.fingers[bestFi].poly, prC);
      const b = clamp(Math.floor(clamp(prC.t, 0, 0.999) * F_BINS), 0, F_BINS - 1);
      const fc = perFin[bestFi];
      fc.sx[b] += vH.x; fc.sy[b] += vH.y; fc.sz[b] += vH.z; fc.cnt[b]++;
    }
    for (let fi = 0; fi < perFin.length; fi++) {
      const fc = perFin[fi], poly = sd.fingers[fi].poly;
      for (let b = 0; b < F_BINS; b++) {
        if (fc.cnt[b] >= 4) {
          fc.cx[b] = fc.sx[b] / fc.cnt[b];
          fc.cy[b] = fc.sy[b] / fc.cnt[b];
          fc.cz[b] = fc.sz[b] / fc.cnt[b];
        } else {
          const tb = (b + 0.5) / F_BINS;
          const idxSeg = tb < 0.333 ? 0 : tb < 0.666 ? 1 : 2;
          const uSeg = clamp((tb - idxSeg / 3) * 3, 0, 1);
          const pA = poly.pts[idxSeg], pB = poly.pts[idxSeg + 1];
          fc.cx[b] = lerp(pA.x, pB.x, uSeg);
          fc.cy[b] = lerp(pA.y, pB.y, uSeg);
          fc.cz[b] = lerp(pA.z, pB.z, uSeg);
        }
      }
      // 2 passes of 3-tap box smoothing along t so centerline transitions smoothly
      for (let pass = 0; pass < 2; pass++) {
        const txA = new Float32Array(fc.cx), tyA = new Float32Array(fc.cy), tzA = new Float32Array(fc.cz);
        for (let b = 1; b < F_BINS - 1; b++) {
          fc.cx[b] = 0.25 * txA[b - 1] + 0.50 * txA[b] + 0.25 * txA[b + 1];
          fc.cy[b] = 0.25 * tyA[b - 1] + 0.50 * tyA[b] + 0.25 * tyA[b + 1];
          fc.cz[b] = 0.25 * tzA[b - 1] + 0.50 * tzA[b] + 0.25 * tzA[b + 1];
        }
      }
    }
    return perFin;
  });

  const sampleFingerMeshCtr = (sideIdx, fi, t, out) => {
    const fc = fingerMeshCtr[sideIdx][fi];
    const f = clamp(t * (F_BINS - 1), 0, F_BINS - 1.0001);
    const b0 = Math.floor(f), b1 = Math.min(F_BINS - 1, b0 + 1), u = f - b0;
    out.x = lerp(fc.cx[b0], fc.cx[b1], u);
    out.y = lerp(fc.cy[b0], fc.cy[b1], u);
    out.z = lerp(fc.cz[b0], fc.cz[b1], u);
  };
  const fCtrTmp = { x: 0, y: 0, z: 0 };

  // Pass 1b: Bind-space anatomical shaping + safe mesh-centered rounding + diffeomorphic thumb proportion fix
  const vNewH = new THREE.Vector3();
  const vArmH = new THREE.Vector3();
  const vFinH = new THREE.Vector3();
  const vOut = new THREE.Vector3();
  const nBindV = new THREE.Vector3();
  const nHandV = new THREE.Vector3();
  const toHandRot = sides.map((sd) => new THREE.Matrix3().setFromMatrix4(sd.toHand));
  const prTmp = { dist: 0, cx: 0, cy: 0, cz: 0, tx: 0, ty: 1, tz: 0, t: 0 };
  const bestPr = { dist: 0, cx: 0, cy: 0, cz: 0, tx: 0, ty: 1, tz: 0, t: 0 };
  const fWeights = new Float32Array(5);

  for (let i = 0; i < nBase; i++) {
    const sideTag = vertSide[i];
    if (sideTag === 0) continue;
    const sideIdx = sideTag - 1;
    const sd = sides[sideIdx];

    const o3 = i * 3;
    vBind.set(posArr[o3], posArr[o3 + 1], posArr[o3 + 2]);
    vH.copy(vBind).applyMatrix4(sd.toHand);
    let s = vertS[i];
    const r = vertR[i];
    const d = vertD[i];

    // Enforce monotonic axial ordering across cuff boundary so zero triangles ever fold backward over the cuff lip!
    if (isCuffBoundaryVert[i]) {
      s = GLOVE_S_CUFF;
      vertS[i] = s;
    } else if (vertHasGloveTri[i] && s < GLOVE_S_CUFF + 0.0022) {
      s = GLOVE_S_CUFF + 0.0022;
      vertS[i] = s;
    } else if (!vertHasGloveTri[i] && s > GLOVE_S_CUFF - 0.0022) {
      s = GLOVE_S_CUFF - 0.0022;
      vertS[i] = s;
    }

    const armBlend = smoothstep(GLOVE_S_ARM_FADE_START, GLOVE_S_ARM_FADE_END, s);
    if (armBlend <= 0.0001) continue;
    touchedMask[i] = 1;

    // Keep Taubin smoothing strictly on finger/knuckle regions (never on the flat palm or across the cuff step,
    // which preserves exact slim palm thickness & crisp 5+ mm over-sleeve cuff clearance).
    if (!isCuffBoundaryVert[i] && vertHasGloveTri[i] && s > -0.036 && s < 0.024 && d > 0.004) {
      const gArm = armV2G[i];
      const wDors = 0.55 * smoothstep(-0.036, -0.018, s) * smoothstep(0.004, 0.012, d);
      if (wDors > grpFingerSmoothW[gArm]) grpFingerSmoothW[gArm] = wDors;
    }

    // 1. Forearm sleeve / gauntlet / wrist / palm elliptical target
    const [rMid, dMid] = sampleCenter(sideIdx, s);
    const rRel = r - rMid;
    const dRel = d - dMid;
    const actualR = Math.hypot(rRel, dRel);
    const theta = Math.atan2(dRel, rRel);
    const targetR = evalArmPalmTarget(s, rRel, dRel, theta, sd.knuckles);

    const regStrength = lerp(s < GLOVE_S_CUFF ? 0.74 * armBlend : 0.88, 1,
      smoothstep(-0.244, -0.205, s) * smoothstep(-0.137, -0.177, s));
    // The right bind palm is shorter and pronates further. Compensate for
    // its greater skin compression over the carpus, not at the fingers.
    const support = sideIdx === 1 ? 0.26 * smoothstep(-0.164, -0.110, s) * smoothstep(-0.050, -0.098, s) : 0;
    const newRad = actualR > 1e-6 ? lerp(actualR, targetR * (1 + support), regStrength) : 0;
    const scaleRad = actualR > 1e-6 ? newRad / actualR : 1;
    sd.fromSRD(s, rMid + rRel * scaleRad, dMid + dRel * scaleRad, vArmH);

    // 2. Finger & Thumb anatomical slimming + organic cross-section rounding + fingertip dome + thumb shorten
    let fingerBlend = 0;
    if (s > -0.072) {
      fWeights.fill(0);
      const o4 = i * 4;
      let anyFW = 0;
      const bfMap = boneFingerMap[sideIdx];
      for (let k = 0; k < 4; k++) {
        const fi = bfMap[siArr[o4 + k]];
        if (fi >= 0) {
          const wt = swArr[o4 + k];
          fWeights[fi] += wt;
          anyFW += wt;
        }
      }

      if (s > -0.024 || anyFW > 0.05 || (r > 0.030 && s > -0.068)) {
        let bestFi = -1;
        let bestScore = -1e9;
        for (let fi = 0; fi < sd.fingers.length; fi++) {
          const fg = sd.fingers[fi];
          projectOntoPolylineFast(vH.x, vH.y, vH.z, fg.poly, prTmp);
          const score = fWeights[fi] * 0.065 - prTmp.dist;
          if (score > bestScore) {
            bestScore = score;
            bestFi = fi;
            bestPr.dist = prTmp.dist;
            bestPr.cx = prTmp.cx; bestPr.cy = prTmp.cy; bestPr.cz = prTmp.cz;
            bestPr.tx = prTmp.tx; bestPr.ty = prTmp.ty; bestPr.tz = prTmp.tz;
            bestPr.t = prTmp.t;
          }
        }

        if (bestFi >= 0) {
          const fg = sd.fingers[bestFi];
          const isThumb = bestFi === 0;
          const t = bestPr.t;
          const tClamp = clamp(t, 0, 1);

          if (isThumb) {
            const spatial = smoothstep(0.032, 0.052, r) * smoothstep(-0.058, -0.032, s);
            const wGate = smoothstep(0.18, 0.62, fWeights[0]) * smoothstep(0.05, 0.22, t);
            fingerBlend = clamp(Math.max(wGate, spatial * smoothstep(0.07, 0.24, t)), 0, 1);
          } else {
            const longGate = smoothstep(-0.015, 0.008, s - fg.srd1.x);
            const wGate = smoothstep(0.16, 0.60, fWeights[bestFi]) * smoothstep(-0.020, 0.004, s - fg.srd1.x);
            fingerBlend = clamp(Math.max(longGate, wGate), 0, 1);
          }

          if (fingerBlend > 0.001) {
            const tx = bestPr.tx, ty = bestPr.ty, tz = bestPr.tz;
            const td = sd.dorsal.x * tx + sd.dorsal.y * ty + sd.dorsal.z * tz;
            let dx = sd.dorsal.x - tx * td, dy = sd.dorsal.y - ty * td, dz = sd.dorsal.z - tz * td;
            const dl = Math.hypot(dx, dy, dz) || 1;
            dx /= dl; dy /= dl; dz /= dl;
            const lx = ty * dz - tz * dy, ly = tz * dx - tx * dz, lz = tx * dy - ty * dx;

            const vx = vH.x - bestPr.cx, vy = vH.y - bestPr.cy, vz = vH.z - bestPr.cz;
            const compD = vx * dx + vy * dy + vz * dz;
            const compL = vx * lx + vy * ly + vz * lz;
            const compT = vx * tx + vy * ty + vz * tz;
            const phi = Math.atan2(compD, compL);

            let shrinkM = FINGER_SHRINK_M[bestFi];
            if (anyFW > 0.20) {
              let num = 0;
              for (let fi = 0; fi < 5; fi++) num += fWeights[fi] * FINGER_SHRINK_M[fi];
              shrinkM = lerp(shrinkM, num / anyFW, smoothstep(0.20, 0.65, anyFW));
            }
            // Subtle ~0.8 mm distal fingertip refinement only (mid-shaft & joint widths match accepted v2!)
            const tipSlim = 0.00042 * smoothstep(0.70, 0.92, tClamp) * (1 - 0.25 * smoothstep(0.94, 1.05, t));
            const tipRelax = 1 - 0.28 * smoothstep(0.86, 1.04, t);
            shrinkM = Math.max(0.0002, shrinkM * tipRelax + tipSlim);

            // Step A: normal-inward slimming perpendicular to finger axis (using WELDED smooth normal!)
            const gIdx = armV2G[i];
            const no = gIdx * 3;
            nBindV.set(origGrpNormSmooth[no], origGrpNormSmooth[no + 1], origGrpNormSmooth[no + 2]);
            nHandV.copy(nBindV).applyMatrix3(toHandRot[sideIdx]).normalize();
            const nAlong = nHandV.x * tx + nHandV.y * ty + nHandV.z * tz;
            const axialStrip = lerp(0.84, 0.25, smoothstep(0.80, 1.0, t));
            nHandV.x -= tx * nAlong * axialStrip;
            nHandV.y -= ty * nAlong * axialStrip;
            nHandV.z -= tz * nAlong * axialStrip;
            const nLen = nHandV.length();
            if (nLen > 1e-4) nHandV.multiplyScalar(1 / nLen);

            let fx = vH.x - nHandV.x * shrinkM;
            let fy = vH.y - nHandV.y * shrinkM;
            let fz = vH.z - nHandV.z * shrinkM;

            // Step B: Safe cross-section organic oval regularization around the TRUE local mesh centerline!
            // Fades cleanly before distal cap (t > 0.76) so fingertips NEVER pinch, fold, or invert!
            const sp = fg.spec;
            const rLatTgt = lerp(sp.lat0, sp.lat1, tClamp);
            const rDorTgt = rLatTgt * sp.dorScale;

            sampleFingerMeshCtr(sideIdx, bestFi, tClamp, fCtrTmp);
            const rvx = fx - fCtrTmp.x, rvy = fy - fCtrTmp.y, rvz = fz - fCtrTmp.z;
            const curL = rvx * lx + rvy * ly + rvz * lz;
            const curD = rvx * dx + rvy * dy + rvz * dz;
            const curRad = Math.hypot(curL, curD);
            const tipSafe = 1 - smoothstep(0.72, 0.92, tClamp);
            const ovalBlend = (isThumb ? 0.44 : 0.38) * smoothstep(0.14, 0.36, tClamp) * tipSafe;
            if (curRad > 0.0045 && ovalBlend > 0.001) {
              const curPhi = Math.atan2(curD, curL);
              const tgtL = Math.cos(curPhi) * rLatTgt;
              const tgtD = Math.sin(curPhi) * rDorTgt;
              // Cap inward correction to max 30% of current radius so opposite walls can NEVER cross
              const maxMove = curRad * 0.30;
              let dL = (tgtL - curL) * ovalBlend;
              let dD = (tgtD - curD) * ovalBlend;
              const mv = Math.hypot(dL, dD);
              if (mv > maxMove) { const sc = maxMove / mv; dL *= sc; dD *= sc; }
              fx += lx * dL + dx * dD;
              fy += ly * dL + dy * dD;
              fz += lz * dL + dz * dD;
            }

            // Step C: Diffeomorphic constant-axis Thumb proportion fix (shortens 75.4 mm raw thumb -> ~64 mm
            // smoothly along one fixed unit axis so it is mathematically impossible to fold or crease!)
            if (isThumb && t > 0.16) {
              const overFrac = smoothstep(0.16, 0.98, tClamp);
              const pullBackM = 0.0086 * overFrac;
              const ta = fingerMeshCtr[sideIdx][0].thumbAxis;
              fx -= ta.x * pullBackM;
              fy -= ta.y * pullBackM;
              fz -= ta.z * pullBackM;
            }

            vFinH.set(fx, fy, fz);

            const gIdxSmooth = armV2G[i];
            const fSmooth = Math.max(fingerBlend, isThumb ? fingerBlend * 0.95 : 0);
            if (fSmooth > grpFingerSmoothW[gIdxSmooth]) grpFingerSmoothW[gIdxSmooth] = fSmooth;

            if (fingerBlend > (isThumb ? 0.25 : 0.35)) {
              vertFinger[i] = bestFi;
              vertFingerT[i] = tClamp;
              // Step E: Redistribute axial skin weights smoothly across P1 -> P2 -> P3 using true anatomical
              // joint fractions along physical finger length (fixes 79%-on-Thumb3 rigid wedge kink!).
              if (fWeights[bestFi] > 0.24) {
                smoothFingerSkinWeights(
                  siArr,
                  swArr,
                  i,
                  fg.phalanxIds,
                  tClamp,
                  isThumb ? 0.34 : 0.33,
                  isThumb ? 0.66 : 0.66,
                  isThumb ? 0.94 : 0.50
                );
              }
            }
          }
        }
      }
    }

    if (fingerBlend > 0.001) vNewH.copy(vArmH).lerp(vFinH, fingerBlend);
    else vNewH.copy(vArmH);

    sd.toSRD(vNewH, srd);
    vertS[i] = srd.x;
    vertR[i] = srd.y;
    vertD[i] = srd.z;

    vOut.copy(vNewH).applyMatrix4(sd.fromHand);
    pos.setXYZ(i, vOut.x, vOut.y, vOut.z);
  }
  si.needsUpdate = true;
  sw.needsUpdate = true;

  // Pass 1c: WELDED volume-preserving Taubin smoothing strictly on finger/knuckle vertices
  // Operating on welded groups guarantees UV seams NEVER separate during smoothing!
  const grpPos = new Float32Array(nArmGroups * 3);
  const tmpGrpPos = new Float32Array(nArmGroups * 3);
  const grpIsCuffBound = new Uint8Array(nArmGroups);
  for (let g = 0; g < nArmGroups; g++) {
    const rep = armGMembers[g][0];
    grpPos[g * 3] = posArr[rep * 3];
    grpPos[g * 3 + 1] = posArr[rep * 3 + 1];
    grpPos[g * 3 + 2] = posArr[rep * 3 + 2];
    if (isCuffBoundaryVert[rep]) grpIsCuffBound[g] = 1;
  }

  const taubinSteps = [0.42, -0.36, 0.36, -0.32, 0.28, -0.26];
  for (let step = 0; step < taubinSteps.length; step++) {
    const lam = taubinSteps[step];
    for (let g = 0; g < nArmGroups; g++) {
      const w = grpFingerSmoothW[g];
      const o = g * 3;
      const px = grpPos[o], py = grpPos[o + 1], pz = grpPos[o + 2];
      if (w < 0.05 || grpIsCuffBound[g]) {
        tmpGrpPos[o] = px; tmpGrpPos[o + 1] = py; tmpGrpPos[o + 2] = pz;
        continue;
      }
      const nbrs = grpNbrSets[g];
      const nc = nbrs.length;
      if (nc === 0) {
        tmpGrpPos[o] = px; tmpGrpPos[o + 1] = py; tmpGrpPos[o + 2] = pz;
        continue;
      }
      let ax = 0, ay = 0, az = 0;
      for (let k = 0; k < nc; k++) {
        const no = nbrs[k] * 3;
        ax += grpPos[no]; ay += grpPos[no + 1]; az += grpPos[no + 2];
      }
      const invNc = 1 / nc;
      const f = lam * w;
      tmpGrpPos[o] = px + (ax * invNc - px) * f;
      tmpGrpPos[o + 1] = py + (ay * invNc - py) * f;
      tmpGrpPos[o + 2] = pz + (az * invNc - pz) * f;
    }
    grpPos.set(tmpGrpPos);
  }
  // Pass 1d: Surface-reprojected tangential unfold strictly on gauntlet/wrist/palm (s < -0.022, NEVER fingers,
  // thumb, or knuckles!). Fixes LeftHand dorsal crease & LeftForeArm underside cuff notch with 0.00 mm finger change.
  const unfoldGrpNorm = new Float32Array(nArmGroups * 3);
  const unfoldFlag = new Uint8Array(nArmGroups);
  const unfoldEver = new Uint8Array(nArmGroups);
  for (let pass = 0; pass < 8; pass++) {
    unfoldGrpNorm.fill(0);
    unfoldFlag.fill(0);
    for (let t = 0; t < origTriCount; t++) {
      const a = origIdx[t * 3], b = origIdx[t * 3 + 1], c = origIdx[t * 3 + 2];
      const ga = armV2G[a], gb = armV2G[b], gc = armV2G[c];
      if (ga < 0 || gb < 0 || gc < 0) continue;
      if (!triIsGlove[t]) continue;
      const ax = grpPos[ga * 3], ay = grpPos[ga * 3 + 1], az = grpPos[ga * 3 + 2];
      const e1x = grpPos[gb * 3] - ax, e1y = grpPos[gb * 3 + 1] - ay, e1z = grpPos[gb * 3 + 2] - az;
      const e2x = grpPos[gc * 3] - ax, e2y = grpPos[gc * 3 + 1] - ay, e2z = grpPos[gc * 3 + 2] - az;
      const nx = e1y * e2z - e1z * e2y;
      const ny = e1z * e2x - e1x * e2z;
      const nz = e1x * e2y - e1y * e2x;
      unfoldGrpNorm[ga * 3] += nx; unfoldGrpNorm[ga * 3 + 1] += ny; unfoldGrpNorm[ga * 3 + 2] += nz;
      unfoldGrpNorm[gb * 3] += nx; unfoldGrpNorm[gb * 3 + 1] += ny; unfoldGrpNorm[gb * 3 + 2] += nz;
      unfoldGrpNorm[gc * 3] += nx; unfoldGrpNorm[gc * 3 + 1] += ny; unfoldGrpNorm[gc * 3 + 2] += nz;
    }
    for (let g = 0; g < nArmGroups; g++) {
      const o = g * 3;
      const l = Math.hypot(unfoldGrpNorm[o], unfoldGrpNorm[o + 1], unfoldGrpNorm[o + 2]) || 1;
      unfoldGrpNorm[o] /= l; unfoldGrpNorm[o + 1] /= l; unfoldGrpNorm[o + 2] /= l;
    }
    let badTris = 0;
    for (let t = 0; t < origTriCount; t++) {
      if (!triIsGlove[t]) continue;
      const a = origIdx[t * 3], b = origIdx[t * 3 + 1], c = origIdx[t * 3 + 2];
      if (vertFinger[a] >= 0 || vertFinger[b] >= 0 || vertFinger[c] >= 0) continue;
      const sT = (vertS[a] + vertS[b] + vertS[c]) / 3;
      if (sT >= -0.022) continue;
      const ga = armV2G[a], gb = armV2G[b], gc = armV2G[c];
      if (ga < 0 || gb < 0 || gc < 0) continue;
      const ax = grpPos[ga * 3], ay = grpPos[ga * 3 + 1], az = grpPos[ga * 3 + 2];
      const e1x = grpPos[gb * 3] - ax, e1y = grpPos[gb * 3 + 1] - ay, e1z = grpPos[gb * 3 + 2] - az;
      const e2x = grpPos[gc * 3] - ax, e2y = grpPos[gc * 3 + 1] - ay, e2z = grpPos[gc * 3 + 2] - az;
      const nx = e1y * e2z - e1z * e2y;
      const ny = e1z * e2x - e1x * e2z;
      const nz = e1x * e2y - e1y * e2x;
      const fnLen = Math.hypot(nx, ny, nz);
      if (fnLen < 1e-10) continue;
      const avgX = unfoldGrpNorm[ga * 3] + unfoldGrpNorm[gb * 3] + unfoldGrpNorm[gc * 3];
      const avgY = unfoldGrpNorm[ga * 3 + 1] + unfoldGrpNorm[gb * 3 + 1] + unfoldGrpNorm[gc * 3 + 1];
      const avgZ = unfoldGrpNorm[ga * 3 + 2] + unfoldGrpNorm[gb * 3 + 2] + unfoldGrpNorm[gc * 3 + 2];
      const avgLen = Math.hypot(avgX, avgY, avgZ) || 1;
      const dot = (nx * avgX + ny * avgY + nz * avgZ) / (fnLen * avgLen);
      const sideIdx = vertSide[a] - 1;
      let radDot = 1.0;
      if (sideIdx >= 0 && sT > GLOVE_S_CUFF + 0.002) {
        const sd = sides[sideIdx];
        const cx = (grpPos[ga * 3] + grpPos[gb * 3] + grpPos[gc * 3]) / 3;
        const cy = (grpPos[ga * 3 + 1] + grpPos[gb * 3 + 1] + grpPos[gc * 3 + 1]) / 3;
        const cz = (grpPos[ga * 3 + 2] + grpPos[gb * 3 + 2] + grpPos[gc * 3 + 2]) / 3;
        vBind.set(cx, cy, cz);
        vH.copy(vBind).applyMatrix4(sd.toHand);
        sd.toSRD(vH, srd);
        const [rMid, dMid] = sampleCenter(sideIdx, srd.x);
        sd.fromSRD(srd.x, rMid, dMid, vNewH);
        vOut.copy(vNewH).applyMatrix4(sd.fromHand);
        const ox = cx - vOut.x, oy = cy - vOut.y, oz = cz - vOut.z;
        const ol = Math.hypot(ox, oy, oz) || 1;
        radDot = (nx * ox + ny * oy + nz * oz) / (fnLen * ol);
      }
      if (dot < 0.0 || radDot < -0.25) {
        badTris++;
        unfoldFlag[ga] = 1; unfoldFlag[gb] = 1; unfoldFlag[gc] = 1;
        if (dot < -0.35 || radDot < -0.50) {
          for (const gg of [ga, gb, gc]) {
            const nb = grpNbrSets[gg];
            for (let k = 0; k < nb.length; k++) unfoldFlag[nb[k]] = 1;
          }
        }
      }
    }
    if (badTris === 0) break;
    tmpGrpPos.set(grpPos);
    for (let g = 0; g < nArmGroups; g++) {
      if (!unfoldFlag[g] || grpIsCuffBound[g]) continue;
      const rep = armGMembers[g][0];
      if (!touchedMask[rep] || !vertHasGloveTri[rep]) continue;
      if (vertFinger[rep] >= 0 || vertS[rep] >= -0.024 || (vertR[rep] > 0.020 && vertS[rep] > -0.072)) continue;
      const sideIdx = vertSide[rep] - 1;
      if (sideIdx < 0) continue;
      const sd = sides[sideIdx];
      const nbrs = grpNbrSets[g];
      let ax = 0, ay = 0, az = 0, cnt = 0;
      for (let k = 0; k < nbrs.length; k++) {
        const nb = nbrs[k];
        const nbRep = armGMembers[nb][0];
        if (!vertHasGloveTri[nbRep]) continue;
        const no = nb * 3;
        ax += grpPos[no]; ay += grpPos[no + 1]; az += grpPos[no + 2];
        cnt++;
      }
      if (cnt < 2) continue;
      unfoldEver[g] = 1;
      const inv = 1 / cnt;
      const o = g * 3;
      let mx = lerp(grpPos[o], ax * inv, 0.55);
      let my = lerp(grpPos[o + 1], ay * inv, 0.55);
      let mz = lerp(grpPos[o + 2], az * inv, 0.55);
      // Reproject onto exact elliptical target radius strictly on forearm gauntlet (s < -0.095)
      vBind.set(mx, my, mz);
      vH.copy(vBind).applyMatrix4(sd.toHand);
      sd.toSRD(vH, srd);
      if (srd.x > GLOVE_S_CUFF + 0.002 && srd.x < -0.095) {
        const sClamped = Math.max(GLOVE_S_CUFF + 0.0022, srd.x);
        const [rMid, dMid] = sampleCenter(sideIdx, sClamped);
        const rRel = srd.y - rMid, dRel = srd.z - dMid;
        const rad = Math.hypot(rRel, dRel) || 1e-5;
        const theta = Math.atan2(dRel, rRel);
        const tgtR = evalArmPalmTarget(sClamped, rRel, dRel, theta, sd.knuckles);
        const outR = Math.max(rad, tgtR);
        const sc = outR / rad;
        sd.fromSRD(sClamped, rMid + rRel * sc, dMid + dRel * sc, vNewH);
        vOut.copy(vNewH).applyMatrix4(sd.fromHand);
        mx = vOut.x; my = vOut.y; mz = vOut.z;
      }
      tmpGrpPos[o] = mx;
      tmpGrpPos[o + 1] = my;
      tmpGrpPos[o + 2] = mz;
    }
    grpPos.set(tmpGrpPos);
  }

  for (let g = 0; g < nArmGroups; g++) {
    if (grpFingerSmoothW[g] < 0.05 && !grpIsCuffBound[g] && !unfoldEver[g]) continue;
    const members = armGMembers[g];
    const gx = grpPos[g * 3], gy = grpPos[g * 3 + 1], gz = grpPos[g * 3 + 2];
    for (let m = 0; m < members.length; m++) {
      const vi = members[m];
      pos.setXYZ(vi, gx, gy, gz);
      const sd = sides[vertSide[vi] - 1];
      vBind.set(gx, gy, gz);
      vH.copy(vBind).applyMatrix4(sd.toHand);
      sd.toSRD(vH, srd);
      vertS[vi] = srd.x;
      vertR[vi] = srd.y;
      vertD[vi] = srd.z;
    }
  }
  pos.needsUpdate = true;

  // Step 2: Physical over-the-sleeve cuff-hem split + watertight outward-oriented inner return skirt
  const expander = createVertexExpander(geo, 28672);
  const cuffOuterMap = new Int32Array(nBase).fill(-1);
  const cuffRows = new Map();
  // Axial offset (mm) and fraction of the folded fabric thickness. Use a
  // rounded return instead of flat bevels that catch the silhouette at lock.
  const roll = [[1.45, 1], [0.58, 0.96], [-0.12, 0.82], [-0.52, 0.61],
    [-0.58, 0.39], [-0.39, 0.18]];

  for (let g = 0; g < nArmGroups; g++) {
    if (!grpIsCuffBound[g]) continue;
    const rep = armGMembers[g][0];
    const sideTag = vertSide[rep];
    const sd = sides[sideTag - 1];

    const [rMid, dMid] = sampleCenter(sideTag - 1, GLOVE_S_CUFF);
    const rRel = vertR[rep] - rMid;
    const dRel = vertD[rep] - dMid;
    const rad = Math.hypot(rRel, dRel) || 1e-5;
    const ur = rRel / rad, ud = dRel / rad;

    const row = [];
    for (const [offset, thickness] of roll) {
      const v = expander.duplicate(rep);
      const dr = GLOVE_CUFF_STEP_M * thickness;
      sd.fromSRD(GLOVE_S_CUFF + offset * 0.001, vertR[rep] + ur * dr, vertD[rep] + ud * dr, vNewH);
      vOut.copy(vNewH).applyMatrix4(sd.fromHand);
      expander.attrs.position.setXYZ(v, vOut.x, vOut.y, vOut.z);
      row.push(v);
    }
    // The last course shares both the actual sleeve position and its skin.
    row.push(expander.duplicate(rep));
    cuffRows.set(row[0], row);
    for (const member of armGMembers[g]) cuffOuterMap[member] = row[0];
  }

  // Smoothly flare gauntlet fabric just distal to the cuff hem (s in [GLOVE_S_CUFF .. GLOVE_S_CUFF + 0.030])
  for (let i = 0; i < nBase; i++) {
    if (vertSide[i] === 0 || isCuffBoundaryVert[i] || !vertHasGloveTri[i]) continue;
    const s = vertS[i];
    if (s >= GLOVE_S_CUFF && s < GLOVE_S_CUFF + 0.030) {
      const flare = 1 - smoothstep(GLOVE_S_CUFF, GLOVE_S_CUFF + 0.030, s);
      const sd = sides[vertSide[i] - 1];
      const [rMid, dMid] = sampleCenter(vertSide[i] - 1, s);
      const rRel = vertR[i] - rMid;
      const dRel = vertD[i] - dMid;
      const rad = Math.hypot(rRel, dRel) || 1e-5;
      const add = GLOVE_CUFF_STEP_M * flare;
      sd.fromSRD(s, vertR[i] + (rRel / rad) * add, vertD[i] + (dRel / rad) * add, vNewH);
      vOut.copy(vNewH).applyMatrix4(sd.fromHand);
      expander.attrs.position.setXYZ(i, vOut.x, vOut.y, vOut.z);
    }
  }

  // Step 3: Build suit & base glove triangle index lists + outward-checked watertight cuff-lip skirt
  // Note: ZERO UV chart duplication needed because glove shading uses continuous aGlove + analytic SDF!
  const suitIndices = [];
  const baseGloveIndices = [];
  const cuffSkirtIndices = [];
  const seenCuffEdge = new Set();

  const pA = new THREE.Vector3(), pB = new THREE.Vector3(), pC = new THREE.Vector3();
  const e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), fN = new THREE.Vector3();
  const backDirBind = sides.map((sd) =>
    sd.along.clone().negate().applyMatrix3(new THREE.Matrix3().setFromMatrix4(sd.fromHand)).normalize()
  );

  for (let t = 0; t < origTriCount; t++) {
    const a = origIdx[t * 3], b = origIdx[t * 3 + 1], c = origIdx[t * 3 + 2];
    if (!triIsGlove[t]) {
      suitIndices.push(a, b, c);
    } else {
      const ga = cuffOuterMap[a] >= 0 ? cuffOuterMap[a] : a;
      const gb = cuffOuterMap[b] >= 0 ? cuffOuterMap[b] : b;
      const gc = cuffOuterMap[c] >= 0 ? cuffOuterMap[c] : c;
      baseGloveIndices.push(ga, gb, gc);

      // Emit outward-facing cuff return skirt along welded cuff boundary edges
      const pairs = [[a, b], [b, c], [c, a]];
      for (let e = 0; e < 3; e++) {
        const u = pairs[e][0], v = pairs[e][1];
        const ou = cuffOuterMap[u], ov = cuffOuterMap[v];
        if (ou >= 0 && ov >= 0 && ou !== ov) {
          const key = ou < ov ? `${ou}_${ov}` : `${ov}_${ou}`;
          if (!seenCuffEdge.has(key)) {
            seenCuffEdge.add(key);
            const rowA = cuffRows.get(ou), rowB = cuffRows.get(ov);
            const sideIdx = (vertSide[u] || vertSide[v] || 1) - 1;
            pA.fromBufferAttribute(expander.attrs.position, ou);
            pB.fromBufferAttribute(expander.attrs.position, ov);
            pC.fromBufferAttribute(expander.attrs.position, rowA[roll.length]);
            e1.subVectors(pB, pA);
            e2.subVectors(pC, pA);
            fN.crossVectors(e1, e2);
            // Skirt lip faces backward toward the elbow (-along)
            const flip = fN.dot(backDirBind[sideIdx]) < 0;
            for (let j = 0; j < roll.length; j++) {
              const x = rowA[j], y = rowB[j], z = rowA[j + 1], w = rowB[j + 1];
              if (flip) cuffSkirtIndices.push(y, x, z, y, z, w);
              else cuffSkirtIndices.push(x, y, z, y, w, z);
            }
          }
        }
      }
    }
  }

  // Step 4: Selective 1-level position-welded Loop subdivision on hand & fingers (s >= GLOVE_S_SUBDIV)
  const subdivGloveIndices = subdivideGloveHandRegion(expander, baseGloveIndices, vertSide, vertS);
  const gloveIndices = subdivGloveIndices.concat(cuffSkirtIndices);

  expander.commit();
  const finalVertCount = expander.getCount();
  const IndexCtor = finalVertCount > 65535 ? Uint32Array : Uint16Array;
  const combinedIdx = new IndexCtor(suitIndices.length + gloveIndices.length);
  combinedIdx.set(suitIndices, 0);
  combinedIdx.set(gloveIndices, suitIndices.length);
  geo.setIndex(new THREE.BufferAttribute(combinedIdx, 1));
  geo.clearGroups();
  geo.addGroup(0, suitIndices.length, 0);
  geo.addGroup(suitIndices.length, gloveIndices.length, 1);

  const gloveVertFlags = new Uint8Array(finalVertCount);
  for (let i = 0; i < gloveIndices.length; i++) gloveVertFlags[gloveIndices[i]] = 1;

  // Mark all touched vertices (glove + slimmed forearm sleeve) for welded angle-weighted smooth normals
  const finalTouchMask = new Uint8Array(finalVertCount);
  for (let i = 0; i < nBase; i++) if (touchedMask[i]) finalTouchMask[i] = 1;
  for (let i = 0; i < finalVertCount; i++) if (gloveVertFlags[i]) finalTouchMask[i] = 1;

  // Step 5: Recompute position-welded, angle-weighted smooth normals on ALL glove + slimmed sleeve verts!
  // Zero UV-seam shading splits, zero flat facets on fingers, fingertips, thumb, palm, or gauntlet!
  const finalPos = geo.attributes.position;
  const finalNorm = geo.attributes.normal;
  if (finalNorm) {
    recomputeWeldedAngleNormals(finalPos, finalNorm, combinedIdx, finalTouchMask);
  }

  // Step 6: Compute continuous anatomical `aGlove` (vec4: s, rSym, dNorm, fingerT) + `aGloveSide` (+1 Left, -1 Right)
  // on ALL final vertices for unmirrored analytic dorsal partner logos + clean dorsal UV.
  const aGloveArr = new Float32Array(finalVertCount * 4);
  const aGloveSideArr = new Float32Array(finalVertCount);
  const finalUv = geo.attributes.uv;
  const finalSi = geo.attributes.skinIndex.array;
  const finalSw = geo.attributes.skinWeight.array;
  const finalVertSide = new Uint8Array(finalVertCount);
  const finalVertFinger = new Int8Array(finalVertCount).fill(-1);

  for (let i = 0; i < finalVertCount; i++) {
    if (!gloveVertFlags[i]) {
      // Preserve arm side tag on slimmed suit sleeve vertices for cuffOverSleeveMm verification
      if (i < nBase && vertSide[i] > 0) finalVertSide[i] = vertSide[i];
      continue;
    }
    const o4 = i * 4;
    let wL = 0, wR = 0;
    for (let k = 0; k < 4; k++) {
      const bi = finalSi[o4 + k], wt = finalSw[o4 + k];
      if (isArmBone[0][bi]) wL += wt;
      if (isArmBone[1][bi]) wR += wt;
    }
    const sideIdx = wL >= wR ? 0 : 1;
    finalVertSide[i] = sideIdx + 1;
    const sd = sides[sideIdx];
    aGloveSideArr[i] = sd.sideSign;

    vBind.fromBufferAttribute(finalPos, i);
    vH.copy(vBind).applyMatrix4(sd.toHand);
    sd.toSRD(vH, srd);
    const s = srd.x, r = srd.y, d = srd.z;
    const [rMid, dMid] = sampleCenter(sideIdx, s);
    const rRel = r - rMid;
    const dRel = d - dMid;
    const rHalfRef = s < GLOVE_S_WRIST ? 0.036 : lerp(0.031, 0.049, clamp((s - GLOVE_S_WRIST) / 0.095, 0, 1));
    const rSym = clamp(rRel / Math.max(rHalfRef, 0.020), -1.35, 1.35);

    // Smooth dorsal/palmar coordinate from geometric offset + welded smooth normal projection
    const rad = Math.hypot(rRel, dRel);
    const dGeomPalm = rad > 1e-4 ? clamp(dRel / rad, -1, 1) : 0;
    let dNormN = dGeomPalm;
    if (finalNorm) {
      nBindV.fromBufferAttribute(finalNorm, i);
      nHandV.copy(nBindV).applyMatrix3(toHandRot[sideIdx]).normalize();
      dNormN = clamp(nHandV.dot(sd.dorsal), -1, 1);
    }
    let dNorm = clamp(dGeomPalm * 0.65 + dNormN * 0.35, -1, 1);
    let fingerT = 0;

    // Smooth continuous fingerT (>0 for Index..Pinky, <0 for Thumb) & local finger dNorm
    if (s > -0.068) {
      fWeights.fill(0);
      const bfMap = boneFingerMap[sideIdx];
      let anyFW = 0;
      for (let k = 0; k < 4; k++) {
        const fi = bfMap[finalSi[o4 + k]];
        if (fi >= 0) {
          const wt = finalSw[o4 + k];
          fWeights[fi] += wt;
          anyFW += wt;
        }
      }
      if (anyFW > 0.05 || s > -0.020 || (r > 0.030 && s > -0.062)) {
        let bestFi = -1, bestScore = -1e9;
        for (let fi = 0; fi < sd.fingers.length; fi++) {
          const fg = sd.fingers[fi];
          projectOntoPolylineFast(vH.x, vH.y, vH.z, fg.poly, prTmp);
          const score = fWeights[fi] * 0.065 - prTmp.dist;
          if (score > bestScore) {
            bestScore = score; bestFi = fi;
            bestPr.dist = prTmp.dist;
            bestPr.cx = prTmp.cx; bestPr.cy = prTmp.cy; bestPr.cz = prTmp.cz;
            bestPr.tx = prTmp.tx; bestPr.ty = prTmp.ty; bestPr.tz = prTmp.tz;
            bestPr.t = prTmp.t;
          }
        }
        if (bestFi >= 0) {
          const fg = sd.fingers[bestFi];
          const isThumb = bestFi === 0;
          const tC = clamp(bestPr.t, 0, 1);
          const fGate = isThumb
            ? smoothstep(0.00, 0.16, tC) * smoothstep(0.10, 0.45, Math.max(fWeights[0], smoothstep(0.028, 0.048, r)))
            : smoothstep(-0.012, 0.010, s - fg.srd1.x) * smoothstep(0.10, 0.45, Math.max(fWeights[bestFi], smoothstep(-0.004, 0.014, s - fg.srd1.x)));

          if (fGate > 0.01) {
            if (fGate > 0.45 && fWeights[bestFi] >= 0.55) finalVertFinger[i] = bestFi;
            fingerT = (isThumb ? -1 : 1) * tC * fGate;

            // Local finger/thumb dorsal axis centered on true local mesh centerline (zero jagged zig-zags!).
            // On Thumb, blend anatomical dorsal+radial outward direction so outer thumb back is smoothly dorsal
            // and only the inner grip pad facing the steering wheel rim crosses into palmar d < 0.
            const tx = bestPr.tx, ty = bestPr.ty, tz = bestPr.tz;
            const refX = isThumb ? (sd.dorsal.x * 0.90 + sd.radial.x * 0.44) : sd.dorsal.x;
            const refY = isThumb ? (sd.dorsal.y * 0.90 + sd.radial.y * 0.44) : sd.dorsal.y;
            const refZ = isThumb ? (sd.dorsal.z * 0.90 + sd.radial.z * 0.44) : sd.dorsal.z;
            const td = refX * tx + refY * ty + refZ * tz;
            let dx = refX - tx * td, dy = refY - ty * td, dz = refZ - tz * td;
            const dl = Math.hypot(dx, dy, dz) || 1;
            dx /= dl; dy /= dl; dz /= dl;
            const lx = ty * dz - tz * dy, ly = tz * dx - tx * dz, lz = tx * dy - ty * dx;
            sampleFingerMeshCtr(sideIdx, bestFi, tC, fCtrTmp);
            const vx = vH.x - fCtrTmp.x, vy = vH.y - fCtrTmp.y, vz = vH.z - fCtrTmp.z;
            const compD = vx * dx + vy * dy + vz * dz;
            const compL = vx * lx + vy * ly + vz * lz;
            const fRad = Math.hypot(compD, compL);
            const dGeomFin = fRad > 1e-4 ? clamp(compD / fRad, -1, 1) : 0;
            const dNormFinN = finalNorm ? clamp(nHandV.x * dx + nHandV.y * dy + nHandV.z * dz, -1, 1) : dGeomFin;
            const dFin = clamp(dGeomFin * 0.50 + dNormFinN * 0.50, -1, 1);
            dNorm = lerp(dNorm, dFin, fGate);
          }
        }
      }
    }

    aGloveArr[o4] = s;
    aGloveArr[o4 + 1] = rSym;
    aGloveArr[o4 + 2] = dNorm;
    aGloveArr[o4 + 3] = fingerT;

    // Keep clean continuous dorsal UV inside Zone A [0.02..0.48, 0.022..0.555] for figure-stage.js branding
    if (finalUv) {
      const uNorm = clamp(0.5 + rSym * 0.44, 0.02, 0.98);
      const vNorm = clamp(0.03 + ((s - GLOVE_S_CUFF) / (0.018 - GLOVE_S_CUFF)) * 0.51, 0.025, 0.545);
      finalUv.setXY(i, 0.02 + uNorm * 0.46, vNorm);
    }
  }
  // 2 light welded-group smoothing passes on aGlove.z (dNorm) across glove vertices so palm/thumb/fourchette
  // boundaries follow smooth organic panel lines with zero per-vertex polygon jaggedness.
  {
    const { vertToGroup: gV2G, groupMembers: gMembers, groupCount: gCount } = buildPositionWelds(finalPos, gloveVertFlags);
    const gNbrs = Array.from({ length: gCount }, () => []);
    const addGN = (a, b) => {
      if (a < 0 || b < 0 || a === b) return;
      const arr = gNbrs[a];
      for (let k = 0; k < arr.length; k++) if (arr[k] === b) return;
      arr.push(b);
    };
    const gStart = suitIndices.length;
    const gEnd = combinedIdx.length;
    for (let t = gStart; t < gEnd; t += 3) {
      const ga = gV2G[combinedIdx[t]], gb = gV2G[combinedIdx[t + 1]], gc = gV2G[combinedIdx[t + 2]];
      addGN(ga, gb); addGN(gb, ga);
      addGN(gb, gc); addGN(gc, gb);
      addGN(gc, ga); addGN(ga, gc);
    }
    const gD = new Float32Array(gCount);
    const gDTmp = new Float32Array(gCount);
    for (let g = 0; g < gCount; g++) gD[g] = aGloveArr[gMembers[g][0] * 4 + 2];
    for (let pass = 0; pass < 2; pass++) {
      for (let g = 0; g < gCount; g++) {
        const nbrs = gNbrs[g];
        if (!nbrs.length) { gDTmp[g] = gD[g]; continue; }
        let sum = 0;
        for (let k = 0; k < nbrs.length; k++) sum += gD[nbrs[k]];
        gDTmp[g] = lerp(gD[g], sum / nbrs.length, 0.45);
      }
      gD.set(gDTmp);
    }
    for (let g = 0; g < gCount; g++) {
      const dSmooth = clamp(gD[g], -1, 1);
      const mem = gMembers[g];
      for (let m = 0; m < mem.length; m++) aGloveArr[mem[m] * 4 + 2] = dSmooth;
    }
  }
  if (finalUv) finalUv.needsUpdate = true;
  geo.setAttribute('aGlove', new THREE.BufferAttribute(aGloveArr, 4));
  geo.setAttribute('aGloveSide', new THREE.BufferAttribute(aGloveSideArr, 1));

  // Measure final post-subdivision dimensions in in-game millimeters
  const metrics = {
    left: measureSideDimensions(finalPos, sides[0], finalVertSide, finalVertFinger, finalVertCount, gloveVertFlags),
    right: measureSideDimensions(finalPos, sides[1], finalVertSide, finalVertFinger, finalVertCount, gloveVertFlags),
  };

  geo.computeBoundingBox();
  geo.computeBoundingSphere();

  const gloveInfo = {
    gloveVertFlags,
    metrics,
    suitTriCount: suitIndices.length / 3,
    gloveTriCount: gloveIndices.length / 3,
    vertexCount: finalVertCount,
  };
  // Assign a fresh userData object so shallow-cloned BufferGeometry.userData from a cached template is never mutated.
  geo.userData = Object.assign({}, geo.userData, {
    _glovesReshaped: true,
    _gloveInfo: gloveInfo,
  });
  return gloveInfo;
}

// ---------------------------------------------------------------------------
// PUBLIC: Load-time exterior rival driver glove shaper (driver_lod1.glb -> DriverExt_Body)
// Accepts either a BufferGeometry or a Mesh. Keeps 1 Mesh with 2 groups ([suitMat, gloveMat]).
// ---------------------------------------------------------------------------
export function reshapeExtGloves(geoOrMesh) {
  const geo = geoOrMesh && geoOrMesh.isMesh ? geoOrMesh.geometry : geoOrMesh;
  if (!geo || !geo.attributes || !geo.attributes.position || !geo.index) return null;
  if (
    geo.userData &&
    geo.userData._extGlovesReshaped &&
    geo.attributes.aGlove &&
    geo.groups &&
    geo.groups.length >= 2
  ) {
    return geo.userData._extGloveInfo || null;
  }

  const pos = geo.attributes.position;
  const norm = geo.attributes.normal;
  const uv1 = geo.attributes.uv1;
  if (!uv1) return null;

  if (!geo.attributes.uv) {
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2));
  }

  const nBase = pos.count;
  const origIdx = geo.index.array;
  const origTriCount = Math.floor(origIdx.length / 3);
  const origUv1Tags = geo.userData._origExtUv1
    ? new Float32Array(geo.userData._origExtUv1)
    : new Float32Array(uv1.array);

  const Z_CUFF = 0.456;
  const Z_WRIST = 0.542;
  const Z_ARM_START = 0.345;

  const vertArmSide = new Uint8Array(nBase);
  const touchedMask = new Uint8Array(nBase);

  const Z_BINS = 18;
  const Z_STEP = 0.02;
  const binStats = [
    { xSum: new Float64Array(Z_BINS), ySum: new Float64Array(Z_BINS), cnt: new Uint32Array(Z_BINS) },
    { xSum: new Float64Array(Z_BINS), ySum: new Float64Array(Z_BINS), cnt: new Uint32Array(Z_BINS) },
  ];

  for (let i = 0; i < nBase; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    if (y > 0.475 && z >= Z_ARM_START && Math.abs(x) > 0.055) {
      const sideIdx = x >= 0 ? 0 : 1;
      vertArmSide[i] = sideIdx + 1;
      const b = clamp(Math.floor((z - 0.34) / Z_STEP), 0, Z_BINS - 1);
      binStats[sideIdx].xSum[b] += x;
      binStats[sideIdx].ySum[b] += y;
      binStats[sideIdx].cnt[b]++;
    }
  }

  const armCx = [new Float32Array(Z_BINS), new Float32Array(Z_BINS)];
  const armCy = [new Float32Array(Z_BINS), new Float32Array(Z_BINS)];
  for (let s = 0; s < 2; s++) {
    const sgn = s === 0 ? 1 : -1;
    let lx = sgn * 0.155, ly = 0.54;
    for (let b = 0; b < Z_BINS; b++) {
      if (binStats[s].cnt[b] >= 4) {
        lx = binStats[s].xSum[b] / binStats[s].cnt[b];
        ly = binStats[s].ySum[b] / binStats[s].cnt[b];
      }
      armCx[s][b] = lx;
      armCy[s][b] = ly;
    }
  }
  const sampleExtCtr = (sideIdx, z) => {
    const f = clamp((z - 0.34) / Z_STEP, 0, Z_BINS - 1.0001);
    const b0 = Math.floor(f), b1 = Math.min(Z_BINS - 1, b0 + 1), u = f - b0;
    return [lerp(armCx[sideIdx][b0], armCx[sideIdx][b1], u), lerp(armCy[sideIdx][b0], armCy[sideIdx][b1], u)];
  };

  const triIsGlove = new Uint8Array(origTriCount);
  const vertSuit = new Uint8Array(nBase);
  const vertGlv = new Uint8Array(nBase);
  for (let t = 0; t < origTriCount; t++) {
    const a = origIdx[t * 3], b = origIdx[t * 3 + 1], c = origIdx[t * 3 + 2];
    const zAvg = (pos.getZ(a) + pos.getZ(b) + pos.getZ(c)) / 3;
    const isArm = vertArmSide[a] > 0 && vertArmSide[b] > 0 && vertArmSide[c] > 0;
    const glv = isArm && zAvg >= Z_CUFF ? 1 : 0;
    triIsGlove[t] = glv;
    if (glv) { vertGlv[a] = 1; vertGlv[b] = 1; vertGlv[c] = 1; }
    else { vertSuit[a] = 1; vertSuit[b] = 1; vertSuit[c] = 1; }
  }

  const isCuffBound = new Uint8Array(nBase);
  for (let i = 0; i < nBase; i++) {
    if (vertArmSide[i] > 0 && vertSuit[i] && vertGlv[i]) isCuffBound[i] = 1;
  }

  for (let i = 0; i < nBase; i++) {
    const sideTag = vertArmSide[i];
    if (!sideTag) continue;
    const sideIdx = sideTag - 1;
    const x = pos.getX(i), y = pos.getY(i);
    let z = pos.getZ(i);
    if (isCuffBound[i]) z = Z_CUFF;

    const fade = smoothstep(Z_ARM_START, Z_ARM_START + 0.045, z);
    if (fade <= 0.001) continue;
    touchedMask[i] = 1;

    const [cx, cy] = sampleExtCtr(sideIdx, z);
    const dx = x - cx, dy = y - cy;
    const rad = Math.hypot(dx, dy);

    if (z < Z_CUFF) {
      const u = smoothstep(Z_ARM_START, Z_CUFF, z);
      const tRad = lerp(0.043, 0.029, u);
      const newRad = rad > 1e-5 ? lerp(rad, tRad, 0.70 * fade) : rad;
      const sc = rad > 1e-5 ? newRad / rad : 1;
      pos.setXYZ(i, cx + dx * sc, cy + dy * sc, z);
    } else if (z < Z_WRIST) {
      const u = clamp((z - Z_CUFF) / (Z_WRIST - Z_CUFF), 0, 1);
      const tRad = lerp(0.034, 0.0245, u * u * (3 - 2 * u));
      const newRad = rad > 1e-5 ? lerp(rad, tRad, 0.78) : rad;
      const sc = rad > 1e-5 ? newRad / rad : 1;
      pos.setXYZ(i, cx + dx * sc, cy + dy * sc, z);
    } else {
      const nx = norm ? norm.getX(i) : 0;
      const ny = norm ? norm.getY(i) : 0;
      const nz = norm ? norm.getZ(i) : 0;
      const fingerFrac = smoothstep(0.585, 0.635, z);
      const shrink = lerp(0.0028, 0.0038, fingerFrac);
      pos.setXYZ(i, x - nx * shrink, y - ny * shrink, z - nz * shrink);
    }
  }
  pos.needsUpdate = true;

  const expander = createVertexExpander(geo, 2048);
  const cuffOuter = new Int32Array(nBase).fill(-1);
  const cuffInner = new Int32Array(nBase).fill(-1);

  for (let i = 0; i < nBase; i++) {
    if (!isCuffBound[i]) continue;
    const sideIdx = vertArmSide[i] - 1;
    const [cx, cy] = sampleExtCtr(sideIdx, Z_CUFF);
    const x = expander.attrs.position.getX(i), y = expander.attrs.position.getY(i);
    const dx = x - cx, dy = y - cy;
    const rad = Math.hypot(dx, dy) || 1e-5;
    const ux = dx / rad, uy = dy / rad;

    const oi = expander.duplicate(i);
    const ii = expander.duplicate(i);
    cuffOuter[i] = oi;
    cuffInner[i] = ii;
    expander.attrs.position.setXYZ(oi, x + ux * 0.0040, y + uy * 0.0040, Z_CUFF - 0.0014);
    expander.attrs.position.setXYZ(ii, x - ux * 0.0010, y - uy * 0.0010, Z_CUFF + 0.0022);
  }

  const suitIdx = [];
  const glvIdx = [];
  const seenEdge = new Set();
  for (let t = 0; t < origTriCount; t++) {
    const a = origIdx[t * 3], b = origIdx[t * 3 + 1], c = origIdx[t * 3 + 2];
    if (!triIsGlove[t]) {
      suitIdx.push(a, b, c);
    } else {
      const ga = cuffOuter[a] >= 0 ? cuffOuter[a] : a;
      const gb = cuffOuter[b] >= 0 ? cuffOuter[b] : b;
      const gc = cuffOuter[c] >= 0 ? cuffOuter[c] : c;
      glvIdx.push(ga, gb, gc);
      const pairs = [[a, b], [b, c], [c, a]];
      for (let e = 0; e < 3; e++) {
        const u = pairs[e][0], v = pairs[e][1];
        if (cuffOuter[u] >= 0 && cuffOuter[v] >= 0) {
          const k = u < v ? `${u}_${v}` : `${v}_${u}`;
          if (!seenEdge.has(k)) {
            seenEdge.add(k);
            glvIdx.push(cuffOuter[v], cuffOuter[u], cuffInner[u], cuffOuter[v], cuffInner[u], cuffInner[v]);
          }
        }
      }
    }
  }

  expander.commit();
  const nFinal = expander.getCount();
  const IdxCtor = nFinal > 65535 ? Uint32Array : Uint16Array;
  const combined = new IdxCtor(suitIdx.length + glvIdx.length);
  combined.set(suitIdx, 0);
  combined.set(glvIdx, suitIdx.length);
  geo.setIndex(new THREE.BufferAttribute(combined, 1));
  geo.clearGroups();
  geo.addGroup(0, suitIdx.length, 0);
  geo.addGroup(suitIdx.length, glvIdx.length, 1);

  const glvFlags = new Uint8Array(nFinal);
  for (let i = 0; i < glvIdx.length; i++) glvFlags[glvIdx[i]] = 1;
  const finalTouch = new Uint8Array(nFinal);
  for (let i = 0; i < nBase; i++) if (touchedMask[i]) finalTouch[i] = 1;
  for (let i = 0; i < nFinal; i++) if (glvFlags[i]) finalTouch[i] = 1;

  const finalPos = geo.attributes.position;
  const finalNorm = geo.attributes.normal;
  if (finalNorm) {
    recomputeWeldedAngleNormals(finalPos, finalNorm, combined, finalTouch);
  }

  // Continuous smooth aGlove attribute for exterior rival driver LOD0 (identical shader!).
  // Uses a single smooth linear forearm-to-palm axis + normal blend so dNorm/rSym never wobble
  // around the curled thumb/knuckles (zero jagged blotches on rival_closeup!).
  const aGloveArr = new Float32Array(nFinal * 4);
  const aGloveSideArr = new Float32Array(nFinal);
  const finalUv = geo.attributes.uv;
  const extLine = [0, 1].map((sideIdx) => {
    const [x0, y0] = sampleExtCtr(sideIdx, Z_CUFF);
    const [x1, y1] = sampleExtCtr(sideIdx, Z_WRIST);
    return { x0, y0, x1, y1 };
  });
  for (let i = 0; i < nFinal; i++) {
    if (!glvFlags[i]) continue;
    const x = finalPos.getX(i), y = finalPos.getY(i), z = finalPos.getZ(i);
    const sideIdx = x >= 0 ? 0 : 1;
    const sgn = sideIdx === 0 ? 1 : -1;
    aGloveSideArr[i] = sgn;
    const ln = extLine[sideIdx];
    const tAxis = clamp((z - Z_CUFF) / (Z_WRIST - Z_CUFF), 0, 1.85);
    const cx = lerp(ln.x0, ln.x1, clamp(tAxis, 0, 1.35));
    const cy = lerp(ln.y0, ln.y1, clamp(tAxis, 0, 1.25));
    const dx = x - cx, dy = y - cy;
    const rad = Math.hypot(dx, dy) || 0.018;

    // Piecewise-monotone axial coordinate matching hero rig (cuff=-0.192, wrist=-0.095, knuckles=0.00, tips=0.068)
    let s;
    if (z <= Z_WRIST) {
      s = lerp(GLOVE_S_CUFF, GLOVE_S_WRIST, clamp((z - Z_CUFF) / (Z_WRIST - Z_CUFF), 0, 1));
    } else if (z <= 0.616) {
      s = lerp(GLOVE_S_WRIST, 0.0, clamp((z - Z_WRIST) / (0.616 - Z_WRIST), 0, 1));
    } else {
      s = lerp(0.0, 0.068, clamp((z - 0.616) / (0.660 - 0.616), 0, 1));
    }

    // Smooth outward-dorsal & upward-radial basis for seated hands on steering wheel
    const dorsX = sgn * 0.84, dorsY = 0.54;
    const radX = -sgn * 0.54, radY = 0.84;
    const geomD = (dx * dorsX + dy * dorsY) / Math.max(rad, 0.020);
    const nx = finalNorm ? finalNorm.getX(i) : 0;
    const ny = finalNorm ? finalNorm.getY(i) : 0;
    const normD = nx * dorsX + ny * dorsY;
    const handMix = smoothstep(Z_WRIST - 0.015, 0.605, z);
    const dNorm = clamp(lerp(geomD * 0.65 + normD * 0.35, geomD * 0.40 + normD * 0.60, handMix), -1, 1);
    const rSym = clamp((dx * radX + dy * radY) / lerp(0.030, 0.038, handMix), -1.1, 1.1);
    const fingerT = smoothstep(0.604, 0.658, z);

    const o4 = i * 4;
    aGloveArr[o4] = s;
    aGloveArr[o4 + 1] = rSym;
    aGloveArr[o4 + 2] = dNorm;
    aGloveArr[o4 + 3] = fingerT;
    if (finalUv) {
      finalUv.setXY(i, 0.02 + clamp(0.5 + rSym * 0.44, 0.02, 0.98) * 0.46, 0.03 + clamp((z - Z_CUFF) / 0.20, 0, 1) * 0.51);
    }
  }
  if (finalUv) finalUv.needsUpdate = true;
  geo.setAttribute('aGlove', new THREE.BufferAttribute(aGloveArr, 4));
  geo.setAttribute('aGloveSide', new THREE.BufferAttribute(aGloveSideArr, 1));

  const newOrig = new Float32Array(nFinal * 2);
  newOrig.set(origUv1Tags.subarray(0, Math.min(origUv1Tags.length, newOrig.length)));
  for (let i = nBase; i < nFinal; i++) newOrig[i * 2] = 0.375;
  geo.computeBoundingBox();
  geo.computeBoundingSphere();

  const extInfo = {
    suitTriCount: suitIdx.length / 3,
    gloveTriCount: glvIdx.length / 3,
    vertexCount: nFinal,
  };
  // Assign a fresh userData object so shallow-cloned BufferGeometry.userData from a cached template is never mutated.
  geo.userData = Object.assign({}, geo.userData, {
    _origExtUv1: newOrig,
    _extGlovesReshaped: true,
    _extGloveInfo: extInfo,
  });
  return extInfo;
}

// ---------------------------------------------------------------------------
// Shared 512x512 seamless procedural matte Nomex rib-knit DataTexture (1 texture for entire game)
//   R = fine jersey/interlock knit height (0..255)
//   G = micro-roughness variation (218..248 -> 0.85..0.97)
//   B = thread occlusion, A = low-frequency yarn colour variation
// ---------------------------------------------------------------------------
let _sharedKnitTex = null;

function hash2i(x, y, mod) {
  const xi = ((x % mod) + mod) % mod;
  const yi = ((y % mod) + mod) % mod;
  let n = (xi * 374761393 + yi * 668265263) | 0;
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function getSharedNomexKnitTexture() {
  if (_sharedKnitTex) return _sharedKnitTex;
  const N = 512;
  const data = new Uint8Array(N * N * 4);
  const wales = 32;   // 16 texels per cycle -> smooth mipmapping & zero screen-space moire
  const courses = 48;
  const twoPi = Math.PI * 2;

  for (let y = 0; y < N; y++) {
    const v = y / N;
    const rowPhase = v * courses * twoPi;
    const slubV = Math.sin(v * 10 * twoPi) * 0.10;
    for (let x = 0; x < N; x++) {
      const u = x / N;
      const colPhase = u * wales * twoPi;
      // Soft matte Nomex double-knit twill + fine isotropic cloth grain (no harsh moire stripes)
      const colFrac = (u * wales) % 1;
      const vShift = Math.abs(colFrac - 0.5) * 1.8;
      const rib = Math.sin(colPhase) * 0.34 + Math.sin(rowPhase + vShift) * 0.30;
      const twill = Math.sin((u * 24 + v * 24) * twoPi) * 0.16;
      const micro = (hash2i(x, y, N) - 0.5) * 0.28 + (hash2i(x >> 1, y >> 1, N >> 1) - 0.5) * 0.26 + slubV;

      // Interlocking V loops, not the orthogonal grooves of moulded rubber.
      // Offset every other course. Keep all patterns periodic at tile edges.
      const phase = colPhase + 0.68 * Math.sin(rowPhase * 0.5);
      const hook = Math.cos(rowPhase - 1.36 * Math.cos(phase));
      const looper = 0.52 * hook + 0.36 * Math.cos(2 * phase + 0.55 * hook) + 0.12 * rib;
      const nap = (hash2i(x >> 2, y >> 2, N >> 2) - 0.5) * 0.55 +
        (hash2i(x >> 3, y >> 3, N >> 3) - 0.5) * 0.28 + 0.72 * micro;
      const h = clamp(0.5 + looper * 0.25 + twill * 0.14 + nap * 0.23, 0, 1);
      const rgh = clamp(0.94 + nap * 0.055 - looper * 0.025, 0.86, 0.99);
      const ao = clamp(0.865 + looper * 0.135 + twill * 0.05 + nap * 0.13, 0.62, 1.0);

      const p = (y * N + x) * 4;
      data[p] = Math.round(h * 255);
      data[p + 1] = Math.round(rgh * 255);
      data[p + 2] = Math.round(ao * 255);
      data[p + 3] = Math.round(clamp(0.5 + nap, 0, 1) * 255);
    }
  }

  const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 8;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  _sharedKnitTex = tex;
  return tex;
}

// ---------------------------------------------------------------------------
// Analytic-SDF + Anti-Shimmer Nomex GLSL chunks (Three.js r160 MeshPhysicalMaterial)
//   - 1 single compiled shader program (`f1-glove-nomex-v3`) across all teams + branded/unbranded
//   - Team-coloured Nomex dorsal body, contrasted dark palm & inter-digital gussets, raised knuckle shield
//   - External FIA out-seam piping on fingers & dorsal panels, MCP/PIP/DIP articulation creases
//   - Analytic unmirrored Left/Right dorsal Gloves-slot partner logo (`uGloveLogo`) with zero stretch
// ---------------------------------------------------------------------------
const GLOVE_VS_COMMON = /* glsl */ `
attribute vec4 aGlove;
attribute float aGloveSide;
varying vec4 vGlove;
varying float vGloveSide;
`;

const GLOVE_VS_BEGIN = /* glsl */ `
vGlove = aGlove;
vGloveSide = aGloveSide;
`;

const GLOVE_FS_COMMON = /* glsl */ `
uniform sampler2D uNomexKnit;
uniform sampler2D uGloveLogo;
uniform float uGloveHasLogo;
uniform vec3 uGloveBase;
uniform vec3 uGlovePanel;
uniform vec3 uGloveAccent;
uniform vec3 uGloveKnuckle;
uniform vec3 uGlovePalm;
uniform vec3 uGloveGrip;
varying vec4 vGlove;
varying float vGloveSide;

float glvAaStep(float edge, float x) {
  float w = max(fwidth(x) * 1.15, 0.0022);
  return smoothstep(edge - w, edge + w, x);
}

// Seam profiles have a physical width and a camera footprint. Short stitch
// lengths converge to their average coverage rather than sparkling in motion.
float glvPiping(float x, float radius) {
  float aa = max(0.00009, 0.60 * fwidth(x));
  return (1.0 - smoothstep(max(0.0, radius-aa), radius+aa, abs(x))) *
         min(1.0, radius*1.5/aa);
}
float glvThread(float loops) {
  float rate = fwidth(loops);
  float stitch = smoothstep(-0.45, 0.18, cos(6.2831853 * loops));
  return mix(stitch, 0.55, smoothstep(0.22, 0.52, rate));
}

float glvSdfRoundBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + vec2(r);
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

// Staggered hexagonal micro-silicone dot pattern (returns 0..1 crisp AA dot coverage)
float glvHexGripDots(vec2 p, float fade) {
  if (fade <= 0.005) return 0.0;
  vec2 r = vec2(1.0, 1.7320508);
  vec2 h = r * 0.5;
  vec2 a = mod(p, r) - h;
  vec2 b = mod(p - h, r) - h;
  vec2 gv = dot(a, a) < dot(b, b) ? a : b;
  float d = length(gv);
  float aa = max(fwidth(d) * 1.25, 0.04);
  return (1.0 - smoothstep(0.28 - aa, 0.28 + aa, d)) * fade;
}

// Safe derivative surface-gradient bump perturbation (UV-seam-free, tangent-free, NaN-safe)
vec3 glvPerturbNormal(vec3 surfPos, vec3 surfNorm, float h, float faceDir) {
  vec3 vSigmaX = dFdx(surfPos);
  vec3 vSigmaY = dFdy(surfPos);
  vec3 R1 = cross(vSigmaY, surfNorm);
  vec3 R2 = cross(surfNorm, vSigmaX);
  float fDet = dot(vSigmaX, R1) * faceDir;
  float absDet = abs(fDet);
  if (absDet < 1e-8) return surfNorm;
  vec2 dH = vec2(dFdx(h), dFdy(h));
  vec3 vGrad = sign(fDet) * (dH.x * R1 + dH.y * R2);
  // Bound micro-fabric relief on grazing or folded triangles. A derivative
  // discontinuity must not turn the lightweight knit into deep corrugation.
  vec3 grad = vGrad / absDet;
  return normalize(surfNorm - grad * min(1.0, 0.17 / max(0.00001, length(grad))));
}
`;

const GLOVE_FS_COLOR = /* glsl */ `
float glvRoughOut = 0.91;
float glvHeightOut = 0.0;
float glvGripCov = 0.0;

{
  float glvActive = step(0.0005, length(vGlove.xyz));
  float s = vGlove.x;
  float r = vGlove.y;
  float d = vGlove.z;
  float ft = vGlove.w;
  float absF = abs(ft);
  float isThumbF = step(0.04, -ft);
  float isFingerF = step(0.06, absF);

  // 1. Unified seam-free biplanar Nomex interlock weave (alias-free handoff, applies equally to EVERY region!)
  vec2 kUvA = vec2(s * 18.0, r * 0.45);
  vec2 kUvB = vec2(s * 18.0, d * 0.42);
  float wFace = smoothstep(0.24, 0.72, abs(d));
  vec4 kSamp = mix(texture2D(uNomexKnit, kUvB), texture2D(uNomexKnit, kUvA), wFace);
  // Secondary medium-scale fabric grain stays softly tactile at cockpit distance without moire stripes
  vec2 kUvMacA = kUvA * 0.518 + vec2(0.12,0.23);
  vec2 kUvMacB = kUvB * 0.518 + vec2(0.12,0.23);
  vec4 kMac = mix(texture2D(uNomexKnit, kUvMacB), texture2D(uNomexKnit, kUvMacA), wFace);
  // Filter in loops per pixel. The old comparison with 512 texels removed
  // nearly the entire fabric pattern at the actual driver's eye position.
  vec2 stitchFoot = mix(fwidth(kUvB), fwidth(kUvA), wFace) * vec2(32.0,48.0);
  float pxFoot = max(stitchFoot.x,stitchFoot.y);
  float knitFade = 1.0 - smoothstep(0.28, 0.63, pxFoot);
  float macFade = 1.0 - smoothstep(0.38, 0.92, pxFoot);
  float knitH = (kSamp.r - 0.5) * knitFade + (kMac.a - 0.5) * 0.34 * macFade;
  float knitAo = 0.964 + (kSamp.b - 0.865) * 1.44 * knitFade +
                 (kMac.a - 0.5) * 0.22 * macFade + (kSamp.a - 0.5) * 0.13;
  float rgh = mix(0.965, kSamp.g, 0.82 * knitFade);
  float bumpH = knitH * 0.00021;

  // Base dyed matte Nomex cloth colour (knitAo & weave normal applied uniformly across all regions below!)
  vec3 clothCol = uGloveBase;
  float seamAo = 1.0;

  if (glvActive > 0.5) {
    // 2. Real FIA panel boundary: dark Nomex-suede palm & inner finger undersides (cleanly along fourchette,
    //    tucked slightly further palmar on thumb base so the dorsal thumb stays cleanly continuous in top view)
    float palmEnd = -0.099 + 0.013 * (r + 0.20) * (r + 0.20);
    float palmLongMask = glvAaStep(palmEnd, s);
    float thumbRegion = clamp(max(smoothstep(0.02, 0.14, -ft), smoothstep(0.62, 0.88, r) * smoothstep(-0.072, -0.048, s) * (1.0 - smoothstep(-0.005, 0.015, s))), 0.0, 1.0);
    // Roll the dyed shell around the thumb web. The suede follows the
    // inside of the grasp, not a straight cut across the visible thumb.
    float webArc = smoothstep(0.25, 0.82, r) * smoothstep(-0.105, -0.054, s);
    float palmSplitEdge = mix(-0.23, -0.50, thumbRegion) - 0.16 * webArc;
    float palmarSplit = (1.0 - glvAaStep(palmSplitEdge, d)) * palmLongMask;
    clothCol = mix(clothCol, uGlovePalm, palmarSplit);

    // 3. Back-of-hand stitched contrast panel (s in [-0.084 .. -0.036]) — subtle stitched-fabric relief only
    float dorsalHand = glvAaStep(0.10, d);
    float notThumb = 1.0 - glvAaStep(0.06, -ft);
    float backBoxSdf = glvSdfRoundBox(vec2((s + 0.060) / 0.024, (r - 0.02) / 0.60), vec2(0.88, 0.90), 0.24);
    float backFrameMask = dorsalHand * notThumb * (1.0 - glvAaStep(0.12, absF));
    float backPanel = (1.0 - glvAaStep(0.0, backBoxSdf)) * backFrameMask;
    float backWelt = exp(-pow(backBoxSdf / 0.045, 2.0)) * backFrameMask;
    float backGroove = exp(-pow((abs(backBoxSdf) - 0.056) / 0.028, 2.0)) * backFrameMask;
    float backStitch = glvThread(s * 305.0 + r * 9.0);
    clothCol = mix(clothCol, mix(uGloveKnuckle, uGlovePanel, uGloveHasLogo), backPanel);
    seamAo *= (1.0 - 0.14 * backGroove - 0.04 * backWelt);
    bumpH += (0.00038 * backWelt * backStitch - 0.00028 * backGroove) * mix(0.55, 1.0, knitFade);

    // Subtle proximal arch accent piping behind the dorsal panel
    float wristArchSdf = glvSdfRoundBox(vec2((s + 0.089) / 0.0044, (r - 0.02) / 0.54), vec2(0.70, 0.90), 0.36);
    float wristArchAccent = (1.0 - glvAaStep(0.0, wristArchSdf)) * dorsalHand * notThumb;

    // 4. Subtle tonal stitched knuckle reinforcement pad (same hue family as base, never a black blob or lumpy bump)
    float knSdf = glvSdfRoundBox(vec2((s + 0.015) / 0.017, (r - 0.02) / 0.70), vec2(0.88, 0.90), 0.32);
    float knZone = dorsalHand * notThumb * (1.0 - glvAaStep(0.20, absF));
    float knPanel = (1.0 - glvAaStep(0.0, knSdf)) * knZone;
    float knBevel = smoothstep(0.06, -0.22, knSdf) * knZone;
    float knSeamGroove = exp(-pow((knSdf - 0.032) / 0.044, 2.0)) * knZone;
    float knTrimSdf = glvSdfRoundBox(vec2((s + 0.032) / 0.0034, (r - 0.02) / 0.62), vec2(0.65, 0.88), 0.35);
    float knAccent = (1.0 - glvAaStep(0.0, knTrimSdf)) * knZone;
    clothCol = mix(clothCol, uGloveKnuckle, knPanel);
    seamAo *= (1.0 - 0.13 * knSeamGroove);
    rgh = mix(rgh, 0.86, knPanel * 0.40);
    bumpH += (0.00038 * knBevel - 0.00028 * knSeamGroove) * mix(0.55, 1.0, knitFade);

    // 5. Sleek dorsal-radial gauntlet racing panel (s in [-0.170 .. -0.104]) with subtle stitched seam
    float dorsalCuff = glvAaStep(-0.08, d + max(r, 0.0) * 0.30);
    float sCuffT = clamp((s + 0.170) / 0.066, 0.0, 1.0);
    float halfWCuff = mix(0.64, 0.46, sCuffT);
    vec2 pCuff = vec2((s + 0.137) / 0.033, (r - 0.22) / max(halfWCuff, 0.20));
    float sdfCuff = glvSdfRoundBox(pCuff, vec2(0.90, 0.90), 0.24);
    float cuffPanel = (1.0 - glvAaStep(0.0, sdfCuff)) * dorsalCuff;
    float cuffWelt = exp(-pow(sdfCuff / 0.040, 2.0)) * dorsalCuff;
    float cuffSeamGroove = exp(-pow((abs(sdfCuff) - 0.050) / 0.028, 2.0)) * dorsalCuff;
    float cuffStitch = glvThread(s * 393.0 + r * 13.0);
    float sdfCuffTrim = glvSdfRoundBox(vec2((s + 0.103) / 0.0046, (r - 0.22) / 0.46), vec2(0.65, 0.88), 0.35);
    float cuffAccent = (1.0 - glvAaStep(0.0, sdfCuffTrim)) * dorsalCuff;
    // Keep the highly flexed wrist welt tonal. A second bright painted patch
    // across this fold breaks into wedges when seen edge-on in cockpit view.
    float totalAccent = max(knAccent, 0.14 * cuffAccent);
    seamAo *= 1.0 - 0.08 * wristArchAccent;

    // Keep an unbranded cuff tonal rather than printing a big blank patch.
    // With a real partner mark fitted the contrast field stays legible.
    vec3 cuffCloth = mix(uGloveKnuckle, uGlovePanel, uGloveHasLogo);
    clothCol = mix(clothCol, cuffCloth, cuffPanel);
    clothCol = mix(clothCol, uGloveAccent, totalAccent);
    seamAo *= (1.0 - 0.14 * cuffSeamGroove - 0.04 * cuffWelt);
    bumpH += (0.00036 * cuffWelt * cuffStitch - 0.00026 * cuffSeamGroove) * mix(0.55, 1.0, knitFade);

    // Folded, twin-needle side panel. It wraps around the thumb side of
    // the gauntlet, away from the sponsor field on the back of the hand.
    float sleeve = smoothstep(-0.188,-0.176,s) * (1.0-smoothstep(-0.100,-0.086,s));
    float piping = 0.031 * (d + 0.13 + 0.29 * sCuffT) + 0.0038 * sin(sCuffT*3.14);
    float sideFacing = smoothstep(-0.16,0.34,r);
    float facing = sleeve * sideFacing;
    float cuffInsert = (1.0-glvAaStep(0.0,piping*40.0)) * facing;
    clothCol = mix(clothCol, mix(uGlovePalm,uGloveKnuckle,0.12),cuffInsert);
    float shellFold = glvPiping(piping,0.00175) * facing;
    float binding = glvPiping(piping+0.0007,0.00058) * facing;
    float sideThread = glvPiping(piping-0.00245,0.00033) * glvThread(s*402.0) * facing;
    clothCol = mix(clothCol,uGloveAccent,0.54*binding);
    clothCol += (uGloveBase*0.49+vec3(0.048))*sideThread;
    seamAo *= 1.0 - 0.26*shellFold;
    bumpH += 0.00020 * (shellFold+sideThread);
    float sewPanel = max(glvPiping((sdfCuff+0.092)*0.021,0.00033)*dorsalCuff*cuffStitch,
                         glvPiping((backBoxSdf+0.095)*0.020,0.00032)*backFrameMask*backStitch);
    clothCol += sewPanel * (0.34*uGloveBase + vec3(0.035));
    seamAo *= 1.0 - 0.19 * glvPiping(sdfCuff * 0.022,0.00094) * dorsalCuff;

    // 6. Subtle fabric joint flex lines on dorsal fingers & thumb (fraction-of-mm normal detail only, never lumpy!)
    float finDorsalEnv = smoothstep(0.08, 0.34, d) * smoothstep(0.08, 0.16, absF);
    float mcpCrease = exp(-pow((absF - 0.16) / 0.030, 2.0)) * (1.0 - isThumbF);
    float pipCrease = (exp(-pow((absF - 0.42) / 0.024, 2.0)) + exp(-pow((absF - 0.49) / 0.024, 2.0))) * (1.0 - isThumbF);
    float dipCrease = exp(-pow((absF - 0.72) / 0.028, 2.0)) * (1.0 - isThumbF);
    float thumbJoint = absF - 0.53 - 0.035 * d;
    float thumbIpCrease = exp(-pow(abs(thumbJoint) / 0.032, 2.0)) * isThumbF;
    float dorsalCrease = clamp(mcpCrease * 0.55 + pipCrease * 0.75 + dipCrease * 0.65 + thumbIpCrease * 0.65, 0.0, 1.0) * finDorsalEnv;
    float palmarCrease = (exp(-pow((absF - 0.46) / 0.030, 2.0)) + exp(-pow((absF - 0.73) / 0.028, 2.0)))
                       * smoothstep(-0.10, -0.34, d) * smoothstep(0.12, 0.24, absF);
    seamAo *= (1.0 - 0.10 * dorsalCrease - 0.08 * palmarCrease);
    bumpH += (-0.00030 * dorsalCrease - 0.00024 * palmarCrease) * mix(0.50, 1.0, knitFade);

    // 7. Bound dark Nomex cuff hem & double-stitch welt (s < -0.179)
    float hemBand = 1.0 - smoothstep(-0.185,-0.183,s);
    // Use an integer number of loops around the circumference, so the
    // stitch length stays even as the sleeve rolls from side to front.
    float around = atan(r,d+0.00001) * 0.15915494;
    float hemStitch = glvThread(around*108.0) * max(glvPiping(s+0.186,0.00032),glvPiping(s+0.1815,0.00030));
    float hemWelt = glvPiping(s+0.184,0.0014);
    clothCol = mix(clothCol, uGlovePalm, hemBand);
    clothCol += (0.28*uGloveBase+vec3(0.047))*hemStitch;
    seamAo *= 1.0 - 0.26 * hemWelt;
    bumpH += 0.00021 * hemWelt + 0.00016 * hemStitch;

    // 8. Elastic wrist gather pleats (s in [-0.104 .. -0.084], gentle fabric rib)
    float elasticS = s + 0.107 - 0.004*r + 0.003*d;
    float wristEnv = 1.0 - smoothstep(0.005,0.011,abs(elasticS));
    float phase = r*36.0 + d*19.0 + 2.0*sin(s*234.0+r*5.0);
    float pleat = sin(phase) * wristEnv * (1.0-smoothstep(1.4,3.5,fwidth(phase)));
    float row = glvPiping(abs(elasticS)-0.0052,0.00070);
    float needle = row*glvThread(around*79.0);
    seamAo *= 1.0 - 0.13*wristEnv + 0.092*pleat - 0.28*row;
    clothCol += (0.42*uGloveBase+vec3(0.048))*needle;
    bumpH += 0.00023*pleat - 0.00028*row + 0.00016*needle;

    // 9. Subtle stitched FIA external lateral seam right along the real dorsal/palmar panel boundary
    float seamZone = smoothstep(-0.184, -0.170, s) * mix(0.65, 1.0, smoothstep(0.05, 0.16, absF));
    float seamRef = d - mix(-0.02, palmSplitEdge, palmLongMask);
    float seamCenter = exp(-pow(seamRef / 0.058, 2.0)) * seamZone;
    float seamGroove = exp(-pow((abs(seamRef) - 0.075) / 0.036, 2.0)) * seamZone;
    float stitchPhase = mix(s * 500.0, absF * 105.0, smoothstep(0.05, 0.16, absF));
    float stitchDash = glvThread(stitchPhase*0.57);
    // Narrow folded seam tape and the second, shallow fold of the thumb
    // joint. Both track skinned anatomical coordinates through a gearshift.
    float edgeTape = (1.0 - glvAaStep(0.058, abs(seamRef - 0.10))) *
                     smoothstep(-0.10, -0.067, s) * (1.0 - smoothstep(0.66, 0.87, absF));
    float thumbFold = (1.0 - glvAaStep(0.021, abs(thumbJoint + 0.078))) * isThumbF;
    clothCol = mix(clothCol, uGloveAccent, edgeTape * 0.42);
    float outerThread = glvPiping((seamRef - 0.022)*0.030,0.00055)*stitchDash*seamZone;
    clothCol += outerThread * (uGloveBase*0.68 + vec3(0.075));
    seamAo *= 1.0 - 0.13 * thumbFold - 0.12 * thumbIpCrease;
    bumpH += 0.00020 * edgeTape - 0.00020 * thumbFold;
    seamAo *= (1.0 - 0.13 * seamGroove - 0.06 * seamCenter);
    bumpH += (0.00034 * seamCenter * stitchDash - 0.00022 * seamGroove) * mix(0.55, 1.0, knitFade);

    // 10. Analytic UNMIRRORED Gloves-slot partner logo on back-of-hand & gauntlet panels (zero stretch, correct L/R!)
    if (uGloveHasLogo > 0.5) {
      float sideSgn = abs(vGloveSide) > 0.1 ? sign(vGloveSide) : 1.0;
      float rReadHand = sideSgn * (r - 0.02);
      vec2 logoUvHand = vec2(0.5 + rReadHand / 1.12, (s - (-0.075)) / 0.028);
      float inHandBox = step(0.01, logoUvHand.x) * step(logoUvHand.x, 0.99) * step(0.01, logoUvHand.y) * step(logoUvHand.y, 0.99);
      float handLogoMask = inHandBox * backPanel * (1.0 - smoothstep(0.04, 0.12, absF));

      float rReadCuff = sideSgn * (r - 0.22);
      vec2 logoUvCuff = vec2(0.5 + rReadCuff / 1.04, (s - (-0.151)) / 0.026);
      float inCuffBox = step(0.01, logoUvCuff.x) * step(logoUvCuff.x, 0.99) * step(0.01, logoUvCuff.y) * step(logoUvCuff.y, 0.99);
      float cuffLogoMask = inCuffBox * cuffPanel;

      if (handLogoMask > 0.005 || cuffLogoMask > 0.005) {
        vec2 useUv = cuffLogoMask > handLogoMask ? logoUvCuff : logoUvHand;
        float useMask = max(handLogoMask, cuffLogoMask);
        vec4 glvLogo = texture2D(uGloveLogo, useUv);
        float cov = clamp(glvLogo.a * useMask, 0.0, 1.0);
        // Sublimated into matte Nomex dye (inherits full knitAo & roughness, never clips above cloth range)
        vec3 dyedLogo = min(glvLogo.rgb * 0.72, vec3(0.54));
        clothCol = mix(clothCol, dyedLogo, cov);
        rgh = mix(rgh, 0.86, cov * 0.55);
      }
    }
  }

  // Apply Nomex knit micro-AO & stitch AO UNIFORMLY across EVERY fabric region (base, panel, accent, knuckle, palm)
  vec3 col = clothCol * knitAo * seamAo;

  if (glvActive > 0.5) {
    // 11. Strictly palmar & inner-finger screen-printed micro-hex silicone grip (matches accepted v2 dark grip!)
    float palmarSideBase = smoothstep(-0.20, -0.44, d);
    float palmarSideThumb = smoothstep(-0.34, -0.58, d) * (1.0 - smoothstep(0.86, 1.06, r));
    float palmarSide = mix(palmarSideBase, palmarSideThumb, isThumbF);
    float palmZone = smoothstep(-0.052, -0.030, s) * (1.0 - smoothstep(-0.012, 0.004, s))
                   * (1.0 - smoothstep(0.60, 0.76, abs(r)));
    float fingerPadZone = smoothstep(0.10, 0.22, absF) * (1.0 - smoothstep(0.84, 0.94, absF));
    float gripZone = palmarSide * clamp(max(palmZone, fingerPadZone), 0.0, 1.0);

    vec2 gripUv = vec2(s * 285.0, r * 19.5);
    float gripFoot = max(length(dFdx(gripUv)), length(dFdy(gripUv)));
    float gripFade = 1.0 - smoothstep(0.19, 0.44, gripFoot);
    float dots = glvHexGripDots(gripUv, gripFade) * gripZone;

    col = mix(col, uGloveGrip, gripZone * 0.09 + dots * 0.24);
    rgh = mix(rgh, 0.64, dots * 0.60);
    bumpH += 0.00010 * dots;
    glvGripCov = dots;
  }

  #ifdef USE_MAP
    float mapDiff = length(diffuseColor.rgb - uGloveBase);
    float brandMask = smoothstep(0.05, 0.14, mapDiff) * smoothstep(0.28, 0.45, d) * step(-0.085, s) * step(s, 0.005);
    diffuseColor.rgb = mix(col, diffuseColor.rgb, brandMask);
  #else
    diffuseColor.rgb = col;
  #endif
  glvRoughOut = clamp(rgh, 0.84, 0.99);
  float wristFlex = smoothstep(-0.180, -0.144, s) * (1.0 - smoothstep(-0.069, -0.032, s));
  glvHeightOut = bumpH * (1.0 - 0.66 * wristFlex);
}
`;

const GLOVE_FS_ROUGHNESS = /* glsl */ `
roughnessFactor = glvRoughOut;
`;

const GLOVE_FS_NORMAL = /* glsl */ `
normal = glvPerturbNormal(-vViewPosition, normal, glvHeightOut, faceDirection);
`;

const GLOVE_FS_SHEEN = /* glsl */ `
#ifdef USE_SHEEN
  material.sheenColor *= (1.0 - glvGripCov * 0.85);
#endif
`;

// ---------------------------------------------------------------------------
// Shared team glove palette + Gloves-slot partner logo texture factory
// Canonical source shared by cockpit driver, rival LOD0, and standing figure (figure-stage.js).
// ---------------------------------------------------------------------------
const materialCache = new Map();
const logoTexCache = new Map();
let _emptyLogoTex = null;

function getEmptyLogoTexture() {
  if (_emptyLogoTex) return _emptyLogoTex;
  const tex = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  _emptyLogoTex = tex;
  return tex;
}

function normalizeHex(hex, fallback) {
  if (typeof hex !== 'string') return fallback;
  const s = hex.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(s)) {
    return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`.toLowerCase();
  }
  return fallback;
}

function hexLuminance(hex) {
  const c = new THREE.Color(hex);
  return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
}

function hexContrast(a, b) {
  const la = hexLuminance(a) + 0.05;
  const lb = hexLuminance(b) + 0.05;
  return la > lb ? la / lb : lb / la;
}

// Convert raw paint/livery hex into physically plausible matte dyed Nomex cloth:
// desaturates slightly so all RGB channels respond to sky/bounce lighting and caps max linear channel <= maxLin.
function toNomexClothHex(hex, maxLin = 0.52, desat = 0.14) {
  const c = new THREE.Color(hex);
  const lum = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  if (desat > 0) {
    c.r = lerp(c.r, lum, desat);
    c.g = lerp(c.g, lum, desat);
    c.b = lerp(c.b, lum, desat);
  }
  const hi = Math.max(c.r, c.g, c.b);
  if (hi > maxLin) c.multiplyScalar(maxLin / hi);
  // Subtle minimum channel floor for saturated dyed fabric so ambient sky bounce never collapses to flat clay
  const floor = Math.min(hi * 0.045, 0.016);
  if (c.r < floor) c.r = floor;
  if (c.g < floor) c.g = floor;
  if (c.b < floor) c.b = floor;
  return `#${c.getHexString()}`;
}

function tonalKnuckleHex(baseHex) {
  const c = new THREE.Color(baseHex);
  const lum = hexLuminance(baseHex);
  // Tonal darker weave of the same team colour (never an arbitrary black blotch!)
  c.multiplyScalar(lum < 0.05 ? 0.78 : 0.68);
  return `#${c.getHexString()}`;
}

// Canonical 2026 matte dyed Nomex racewear palette (linear max channel <= 0.52 across all teams!)
const TEAM_GLOVE_WEAR = {
  ferrari:     { base: '#a6262a', panel: '#b4b9c0', accent: '#bfa236', knuckle: '#7c1e22', palm: '#1e222a' },
  mclaren:     { base: '#b8682c', panel: '#252a33', accent: '#3e9cbc', knuckle: '#8c4e24', palm: '#1e222a' },
  mercedes:    { base: '#282e38', panel: '#aeb4bc', accent: '#2c9e92', knuckle: '#1e232b', palm: '#1a1e25' },
  redbull:     { base: '#243568', panel: '#a82a34', accent: '#bfa034', knuckle: '#1b284e', palm: '#1c2028' },
  astonmartin: { base: '#1c5e56', panel: '#202b2a', accent: '#9fa832', knuckle: '#154640', palm: '#1a2022' },
  williams:    { base: '#245898', panel: '#b4b9c0', accent: '#5698bd', knuckle: '#1b4274', palm: '#1d222b' },
  audi:        { base: '#8d9299', panel: '#a82c2c', accent: '#282c34', knuckle: '#6e737a', palm: '#1e2229' },
  alpine:      { base: '#23558c', panel: '#b05b86', accent: '#b4b9c0', knuckle: '#1a3f69', palm: '#1d212a' },
  haas:        { base: '#b0b5bc', panel: '#a62430', accent: '#262a32', knuckle: '#8d929a', palm: '#1f232b' },
  racingbulls: { base: '#b2b7be', panel: '#284a9e', accent: '#a82e2a', knuckle: '#8f949d', palm: '#1f232b' },
  cadillac:    { base: '#b0b5bc', panel: '#262a32', accent: '#a88a42', knuckle: '#8d929b', palm: '#1e2229' },
};

function computeGripHex(palmHex) {
  const palmCol = new THREE.Color(palmHex);
  const lum = hexLuminance(palmHex);
  const gripCol = lum < 0.08
    ? palmCol.clone().lerp(new THREE.Color(0x464e5e), 0.42)
    : palmCol.clone().multiplyScalar(0.45);
  return `#${gripCol.getHexString()}`;
}

function finalizeGlovePalette(baseHex, panelHex, accentHex, knuckleHex, palmHex, extra = {}) {
  const base = toNomexClothHex(normalizeHex(baseHex, '#282e38'), 0.52, 0.10);
  let panel = toNomexClothHex(normalizeHex(panelHex, '#b4b9c0'), 0.52, 0.08);
  let accent = toNomexClothHex(normalizeHex(accentHex, '#bfa236'), 0.53, 0.08);
  const palm = toNomexClothHex(normalizeHex(palmHex, hexLuminance(base) < 0.04 ? '#1a1e25' : '#1e222a'), 0.12, 0.0);
  const knuckle = toNomexClothHex(normalizeHex(knuckleHex, tonalKnuckleHex(base)), 0.44, 0.08);

  if (hexContrast(panel, base) < 1.35) {
    panel = hexLuminance(base) > 0.25 ? '#252a33' : '#b4b9c0';
  }
  if (hexContrast(accent, base) < 1.25 && hexContrast(accent, knuckle) < 1.25) {
    accent = hexLuminance(base) > 0.25 ? '#262a32' : '#b4b9c0';
  }
  const grip = computeGripHex(palm);
  return {
    baseHex: base,
    panelHex: panel,
    accentHex: accent,
    knuckleHex: knuckle,
    palmHex: palm,
    gripHex: grip,
    // Keep legacy property aliases intact for callers/tests inspecting palette fields
    primary: base,
    secondary: panel,
    accent,
    glove: base,
    ...extra,
  };
}

/**
 * Resolves the canonical team-coloured F1 glove palette from a TeamVisual object, team id, or raw palette.
 * Shared across cockpit hero driver, rival LOD0, and standing figure (figure-stage.js) so every surface matches.
 */
export function resolveTeamGlovePalette(teamOrPal = null, fallback = {}) {
  const isTeamIdStr = typeof teamOrPal === 'string' && teamOrPal.length > 0 && !teamOrPal.startsWith('#');
  const tv = isTeamIdStr ? { id: teamOrPal.toLowerCase() } : (teamOrPal && typeof teamOrPal === 'object' ? teamOrPal : null);
  const tid = tv && typeof tv.id === 'string' ? tv.id.toLowerCase() : '';
  const hasTeamSignal = !!(isTeamIdStr || (tv && (tv.id || tv.livery || tv.color)));

  if (hasTeamSignal && tv) {
    const lk = dressOf(tv);
    const lv = (tv && tv.livery) || {};
    const c = lv.colors;
    const brand = resolveSlots(tv).gloves || null;

    // 1. Named livery look (dressOf) overrides base/panel/accent cleanly
    if (lk && lk.kit) {
      const k = lk.kit;
      const base = normalizeHex(k.body, '#282e38');
      const panel = normalizeHex(k.trim || k.side, '#b4b9c0');
      const accent = normalizeHex(k.line || k.trim, '#bfa236');
      const darkPalm = hexLuminance(base) < 0.04 ? '#1a1e25' : '#1e222a';
      return finalizeGlovePalette(base, panel, accent, null, darkPalm, { teamId: tid, brand });
    }

    // 2. Canonical 2026 team preset when no custom colour/design override is active
    const preset = TEAM_GLOVE_WEAR[tid];
    const hasCustomColors = !!(c && c.base);
    if (preset && !hasCustomColors && lv.design !== 'stealth' && lv.design !== 'heritage') {
      return finalizeGlovePalette(preset.base, preset.panel, preset.accent, preset.knuckle, preset.palm, { teamId: tid, brand });
    }

    // 3. Player custom colours, stealth/heritage designs, or founded custom team (team12)
    let base = normalizeHex(
      (c && c.base) || (preset && preset.base) || lv.base || tv.color || fallback.primary || fallback.glove,
      '#282e38'
    );
    let panel = normalizeHex(
      (c && c.secondary) || (preset && preset.panel) || lv.secondary || tv.color2 || fallback.secondary,
      '#b4b9c0'
    );
    let accent = normalizeHex(
      (c && c.accent) || (preset && preset.accent) || lv.accent || tv.accent || fallback.accent,
      panel
    );
    let knuckle = null;
    let palm = hexLuminance(base) < 0.04 ? '#1a1e25' : '#1e222a';

    if (lv.design === 'stealth') {
      const stealthTrim = (c && c.base) || (preset && preset.base) || tv.color || '#b4b9c0';
      base = '#22262e';
      panel = normalizeHex(stealthTrim, '#b4b9c0');
      accent = normalizeHex((c && c.accent) || (preset && preset.accent) || stealthTrim, '#b4b9c0');
      knuckle = '#181b22';
      palm = '#161a21';
    } else if (lv.design === 'heritage') {
      panel = hexLuminance(base) > 0.36 ? '#242932' : '#b4b9c0';
      accent = normalizeHex((preset && preset.accent) || (c && c.accent) || shade(base, 0.72), panel);
    }

    return finalizeGlovePalette(base, panel, accent, knuckle, palm, { teamId: tid, brand });
  }

  // Raw palette object fallback ({ primary, secondary, accent, glove, baseHex, ... })
  const src = (tv || fallback) || {};
  if (src.baseHex && src.panelHex && src.accentHex && src.palmHex) {
    return finalizeGlovePalette(src.baseHex, src.panelHex, src.accentHex, src.knuckleHex || null, src.palmHex, {
      teamId: src.teamId || '',
      brand: src.brand || null,
    });
  }
  const rawPrimary = normalizeHex(src.primary, '#a6262a');
  const rawSecondary = normalizeHex(src.secondary, '#b4b9c0');
  const rawAccent = normalizeHex(src.accent, '#bfa236');
  const rawGlove = normalizeHex(src.glove || src.base || src.cuff, rawPrimary);
  // If caller passed a vibrant primary with a legacy generic near-black glove default, prefer the vibrant team primary!
  const isLegacyDarkDefault = (rawGlove === '#1a1e26' || rawGlove === '#1b1f27' || rawGlove === '#1e222a' || rawGlove === '#1f232b');
  const base = isLegacyDarkDefault && hexLuminance(rawPrimary) > 0.07 ? rawPrimary : rawGlove;
  const panel = hexContrast(rawSecondary, base) >= 1.4 ? rawSecondary : rawPrimary;
  const palm = hexLuminance(base) < 0.04 ? '#1a1e25' : '#1e222a';
  return finalizeGlovePalette(base, panel, rawAccent, null, palm);
}

/**
 * Paints and memoizes a transparent 512x256 dorsal partner logo CanvasTexture for the `gloves` slot.
 * Honors lookOf(tv) (placeLookMark) and placeBrand({ surface }) so polarity matches the glove base colour.
 * Safe in headless Node (returns { texture: null, ready: Promise.resolve(null) }).
 */
export function paintGloveLogoTexture(teamVisual, brand, surfaceHex = null, opts = {}) {
  const b = brand || (teamVisual ? resolveSlots(teamVisual).gloves : null);
  if (!b) return { texture: null, ready: Promise.resolve(null), brand: null };
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return { texture: null, ready: Promise.resolve(null), brand: b };
  }

  const look = teamVisual ? lookOf(teamVisual) : null;
  const fallbackSurf = teamVisual ? resolveTeamGlovePalette(teamVisual).panelHex : '#1a1d24';
  const surf = normalizeHex(surfaceHex || fallbackSurf, '#1a1d24');
  const key = `${(teamVisual && teamVisual.id) || ''}|${b}|${surf}|${look ? look.id : ''}`;
  const cached = logoTexCache.get(key);
  if (cached) return cached;

  const lw = opts.width || 512;
  const lh = opts.height || 256;
  const cv = document.createElement('canvas');
  cv.width = lw;
  cv.height = lh;
  const ctx = cv.getContext('2d');

  const drawLogo = () => {
    if (!ctx) return;
    ctx.clearRect(0, 0, lw, lh);
    const padW = lw * 0.84;
    const padH = lh * 0.72;
    ctx.save();
    ctx.translate(lw * 0.5, lh * 0.5);
    if (look && b === look.brand) {
      placeLookMark(ctx, look, padW, padH, {
        symbol: false,
        tint: hexLuminance(surf) > 0.35 ? '#15161a' : null,
      });
    } else {
      placeBrand(ctx, b, padW, padH, {
        hc: lh * 0.78,
        surface: surf,
        plate: false,
      });
    }
    ctx.restore();
  };

  const miss = withMissing(drawLogo);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.premultiplyAlpha = false;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  tex.userData = { gloveLogoKey: key, brand: b };

  let ready;
  if (miss && miss.size > 0) {
    ready = loadMissing(miss).then(() => {
      withMissing(drawLogo);
      tex.needsUpdate = true;
      return tex;
    }).catch(() => tex);
  } else {
    ready = Promise.resolve(tex);
  }
  tex.userData.ready = ready;

  const entry = { texture: tex, ready, brand: b };
  logoTexCache.set(key, entry);
  return entry;
}

/**
 * Returns a cached matte Nomex F1 glove MeshPhysicalMaterial driven by analytic SDF panels,
 * external FIA out-seam piping, raised knuckle panel, finger joint creases, and optional
 * unmirrored dorsal Gloves-slot partner logo (`opts.logoTex`).
 *
 * All teams (branded and unbranded) share ONE compiled shader program (`f1-glove-nomex-v3`)
 * and ONE 512x512 knit tile. Zero clearcoat, zero extra draw calls.
 */
export function getGloveMaterial(palette = {}, opts = {}) {
  const pal = resolveTeamGlovePalette(palette);
  const res = opts.resolution || 1024;
  const rawLogo = opts.logoTex && opts.logoTex.isTexture
    ? opts.logoTex
    : (opts.logoTex && opts.logoTex.texture && opts.logoTex.texture.isTexture ? opts.logoTex.texture : null);
  const logoKey = rawLogo ? ((rawLogo.userData && rawLogo.userData.gloveLogoKey) || rawLogo.uuid) : 'none';
  const key = `${pal.baseHex}|${pal.panelHex}|${pal.accentHex}|${pal.knuckleHex}|${pal.palmHex}|${pal.gripHex}|${logoKey}`;
  const existing = materialCache.get(key);
  if (existing) return existing;

  const knitTex = getSharedNomexKnitTexture();
  const logoTex = rawLogo || getEmptyLogoTexture();
  const uBase = new THREE.Color(pal.baseHex);
  const uPanel = new THREE.Color(pal.panelHex);
  const uAccent = new THREE.Color(pal.accentHex);
  const uKnuckle = new THREE.Color(pal.knuckleHex);
  const uPalm = new THREE.Color(pal.palmHex);
  const uGrip = new THREE.Color(pal.gripHex);

  const sheenCol = uBase.clone().lerp(new THREE.Color(0xcbd1dc), 0.18);

  const mat = new THREE.MeshPhysicalMaterial({
    name: `F1GloveNomex_${pal.baseHex.slice(1)}_${pal.panelHex.slice(1)}`,
    color: 0xffffff,
    roughness: 0.95,
    metalness: 0.0,
    clearcoat: 0.0,
    clearcoatRoughness: 1.0,
    sheen: 0.26,
    sheenRoughness: 0.94,
    sheenColor: sheenCol,
    specularIntensity: 0.28,
    envMapIntensity: 0.30,
  });

  mat.userData = {
    isF1GloveMaterial: true,
    resolution: res,
    palette: pal,
    hasLogo: !!rawLogo,
    gloveUniforms: {
      uNomexKnit: { value: knitTex },
      uGloveLogo: { value: logoTex },
      uGloveHasLogo: { value: rawLogo ? 1.0 : 0.0 },
      uGloveBase: { value: uBase },
      uGlovePanel: { value: uPanel },
      uGloveAccent: { value: uAccent },
      uGloveKnuckle: { value: uKnuckle },
      uGlovePalm: { value: uPalm },
      uGloveGrip: { value: uGrip },
    },
  };

  mat.customProgramCacheKey = () => 'f1-glove-nomex-v4';
  mat.onBeforeCompile = (shader) => {
    const u = mat.userData.gloveUniforms;
    shader.uniforms.uNomexKnit = u.uNomexKnit;
    shader.uniforms.uGloveLogo = u.uGloveLogo;
    shader.uniforms.uGloveHasLogo = u.uGloveHasLogo;
    shader.uniforms.uGloveBase = u.uGloveBase;
    shader.uniforms.uGlovePanel = u.uGlovePanel;
    shader.uniforms.uGloveAccent = u.uGloveAccent;
    shader.uniforms.uGloveKnuckle = u.uGloveKnuckle;
    shader.uniforms.uGlovePalm = u.uGlovePalm;
    shader.uniforms.uGloveGrip = u.uGloveGrip;

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${GLOVE_VS_COMMON}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${GLOVE_VS_BEGIN}`);

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${GLOVE_FS_COMMON}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${GLOVE_FS_COLOR}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${GLOVE_FS_ROUGHNESS}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${GLOVE_FS_NORMAL}`)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>\n${GLOVE_FS_SHEEN}`);
  };

  materialCache.set(key, mat);
  return mat;
}

/**
 * Convenience helper for standing drivers / pit crew using driver_body.glb:
 * reshapes gloves into 2 geometry groups ([0: suit, 1: glove]) and attaches the matte Nomex material.
 */
export function applyGlovesToRig(skinnedMesh, palette = {}, opts = {}) {
  const info = reshapeRigGloves(skinnedMesh);
  const gloveMaterial = getGloveMaterial(palette, opts);
  if (skinnedMesh && info) {
    const suitMat = Array.isArray(skinnedMesh.material) ? skinnedMesh.material[0] : skinnedMesh.material;
    skinnedMesh.material = [suitMat, gloveMaterial];
  }
  return { info, gloveMaterial };
}

/**
 * Convenience helper for static exterior driver / pit crew meshes (driver_lod1.glb style):
 * reshapes exterior gloves into 2 geometry groups ([0: suit, 1: glove]) and attaches the Nomex material.
 */
export function applyGlovesToExt(mesh, palette = {}, opts = {}) {
  const info = reshapeExtGloves(mesh);
  const gloveMaterial = getGloveMaterial(palette, { resolution: 256, ...opts });
  if (mesh && info) {
    const suitMat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    mesh.material = [suitMat, gloveMaterial];
  }
  return { info, gloveMaterial };
}

export function disposeGloveMaterials() {
  for (const mat of materialCache.values()) {
    mat.dispose();
  }
  materialCache.clear();
  for (const entry of logoTexCache.values()) {
    if (entry && entry.texture) entry.texture.dispose();
  }
  logoTexCache.clear();
  if (_emptyLogoTex) {
    _emptyLogoTex.dispose();
    _emptyLogoTex = null;
  }
  if (_sharedKnitTex) {
    _sharedKnitTex.dispose();
    _sharedKnitTex = null;
  }
}
