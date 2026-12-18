// Shared world-baked geometry merger for procedural trackside zone meshes.
// Produces 1-instance InstancedMeshes sharing the exact instanced WebGL2 shaders (SOLID, FACADE,
// GLASS, FENCE) with accurate world-space bounding spheres for automatic per-camera frustum culling
// across main camera, cockpit mirrors, rear look-back, planar road mirror, and shadow map passes.
import * as THREE from 'three';

const IDENTITY_MAT = new THREE.Matrix4();
const _m4 = new THREE.Matrix4();
const _n3 = new THREE.Matrix3();
const _v = new THREE.Vector3();

/**
 * Merge an array of `{ geo, matrix(16), tintA(4), tintB(4) }` into one world-baked BufferGeometry
 * with per-vertex `aInstA`/`aInstB` attributes so a 1-instance InstancedMesh shares the exact shader.
 */
export function mergeBakedPrims(items) {
  let totalVerts = 0;
  let totalIdx = 0;
  for (let i = 0; i < items.length; i++) {
    const g = items[i].geo;
    totalVerts += g.attributes.position.count;
    totalIdx += g.index ? g.index.count : g.attributes.position.count;
  }
  if (totalVerts === 0 || totalIdx === 0) return null;

  const pos = new Float32Array(totalVerts * 3);
  const nrm = new Float32Array(totalVerts * 3);
  const uv = new Float32Array(totalVerts * 2);
  const col = new Uint8Array(totalVerts * 4);
  const mat = new Uint8Array(totalVerts * 4);
  const instA = new Float32Array(totalVerts * 4);
  const instB = new Float32Array(totalVerts * 4);
  const idx = totalVerts > 65535 ? new Uint32Array(totalIdx) : new Uint16Array(totalIdx);

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

  let vOff = 0;
  let iOff = 0;
  for (let k = 0; k < items.length; k++) {
    const { geo, matrix, tintA, tintB } = items[k];
    _m4.fromArray(matrix);
    _n3.getNormalMatrix(_m4);

    const pArr = geo.attributes.position.array;
    const nArr = geo.attributes.normal.array;
    const uArr = geo.attributes.uv.array;
    const cArr = geo.attributes.aCol.array;
    const mArr = geo.attributes.aMat.array;
    const vc = geo.attributes.position.count;

    const a0 = tintA[0], a1 = tintA[1], a2 = tintA[2], a3 = tintA[3];
    const b0 = tintB[0], b1 = tintB[1], b2 = tintB[2], b3 = tintB[3];

    for (let i = 0; i < vc; i++) {
      const i3 = i * 3;
      _v.set(pArr[i3], pArr[i3 + 1], pArr[i3 + 2]).applyMatrix4(_m4);
      const o3 = (vOff + i) * 3;
      pos[o3] = _v.x; pos[o3 + 1] = _v.y; pos[o3 + 2] = _v.z;
      if (_v.x < minX) minX = _v.x; if (_v.x > maxX) maxX = _v.x;
      if (_v.y < minY) minY = _v.y; if (_v.y > maxY) maxY = _v.y;
      if (_v.z < minZ) minZ = _v.z; if (_v.z > maxZ) maxZ = _v.z;

      _v.set(nArr[i3], nArr[i3 + 1], nArr[i3 + 2]).applyMatrix3(_n3).normalize();
      nrm[o3] = _v.x; nrm[o3 + 1] = _v.y; nrm[o3 + 2] = _v.z;

      const i2 = i * 2, o2 = (vOff + i) * 2;
      uv[o2] = uArr[i2]; uv[o2 + 1] = uArr[i2 + 1];

      const i4 = i * 4, o4 = (vOff + i) * 4;
      col[o4] = cArr[i4]; col[o4 + 1] = cArr[i4 + 1]; col[o4 + 2] = cArr[i4 + 2]; col[o4 + 3] = cArr[i4 + 3];
      mat[o4] = mArr[i4]; mat[o4 + 1] = mArr[i4 + 1]; mat[o4 + 2] = mArr[i4 + 2]; mat[o4 + 3] = mArr[i4 + 3];
      instA[o4] = a0; instA[o4 + 1] = a1; instA[o4 + 2] = a2; instA[o4 + 3] = a3;
      instB[o4] = b0; instB[o4 + 1] = b1; instB[o4 + 2] = b2; instB[o4 + 3] = b3;
    }

    if (geo.index) {
      const sIdx = geo.index.array;
      for (let i = 0; i < sIdx.length; i++) idx[iOff + i] = sIdx[i] + vOff;
      iOff += sIdx.length;
    } else {
      for (let i = 0; i < vc; i++) idx[iOff + i] = vOff + i;
      iOff += vc;
    }
    vOff += vc;
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setAttribute('aCol', new THREE.BufferAttribute(col, 4, true));
  out.setAttribute('aMat', new THREE.BufferAttribute(mat, 4, false));
  out.setAttribute('aInstA', new THREE.BufferAttribute(instA, 4));
  out.setAttribute('aInstB', new THREE.BufferAttribute(instB, 4));
  out.setIndex(new THREE.BufferAttribute(idx, 1));

  const cx = 0.5 * (minX + maxX), cy = 0.5 * (minY + maxY), cz = 0.5 * (minZ + maxZ);
  const radius = Math.hypot(maxX - cx, maxY - cy, maxZ - cz);
  out.boundingSphere = new THREE.Sphere(new THREE.Vector3(cx, cy, cz), radius);
  out.boundingBox = new THREE.Box3(new THREE.Vector3(minX, minY, minZ), new THREE.Vector3(maxX, maxY, maxZ));
  return { geometry: out, tris: (totalIdx / 3) | 0, sphere: out.boundingSphere.clone() };
}

/**
 * Wrap a baked BufferGeometry in a 1-instance InstancedMesh with accurate world boundingSphere
 * and frustum culling enabled so rear-view / mirror passes render behind-car zones automatically.
 */
export function makeSingleInstancedMesh(baked, material, name, {
  receiveShadow = true,
  castShadow = false,
  frustumCulled = true,
} = {}) {
  const im = new THREE.InstancedMesh(baked.geometry, material, 1);
  im.name = name;
  im.layers.set(0);
  im.setMatrixAt(0, IDENTITY_MAT);
  im.instanceMatrix.needsUpdate = true;
  im.count = 1;
  im.boundingSphere = baked.sphere.clone();
  im.boundingBox = baked.geometry.boundingBox ? baked.geometry.boundingBox.clone() : null;
  im.frustumCulled = frustumCulled;
  im.receiveShadow = receiveShadow;
  im.castShadow = castShadow;
  im.userData.kitTris = baked.tris;
  return im;
}
