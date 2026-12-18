// Scene budget accounting and culling tools for Drive mode.
//
// Provides:
//   - auditTextures(scene, renderer): VRAM estimate across all live textures + orphan detection.
//   - auditScene(scene, renderer): draw-call, triangle, shadow-caster, and instancing/merging audit.
//   - enforceShadowBudget(scene, opts): per-tier shadow caster caps without touching visual hero cars.
//   - createChunkCuller(chunks, opts): zero-allocation frustum + distance culler by track chunk.
import * as THREE from 'three';

const TEX_KEYS = [
  'map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap',
  'bumpMap', 'alphaMap', 'lightMap', 'envMap', 'specularMap', 'clearcoatMap',
  'clearcoatNormalMap', 'clearcoatRoughnessMap',
];

function bytesPerPixel(tex) {
  const fmt = tex.format;
  const type = tex.type;
  let channels = 4;
  if (fmt === THREE.RedFormat || fmt === THREE.AlphaFormat) channels = 1;
  else if (fmt === THREE.RGFormat) channels = 2;
  else if (fmt === THREE.RGBFormat) channels = 3;

  let bpc = 1;
  if (type === THREE.HalfFloatType) bpc = 2;
  else if (type === THREE.FloatType) bpc = 4;
  else if (type === THREE.UnsignedShortType) bpc = 2;

  // Compressed textures (BC/ETC/ASTC) average ~0.5-1.0 bytes/px
  if (tex.isCompressedTexture) return 1.0;
  return channels * bpc;
}

function textureDimensions(tex) {
  const img = tex.image;
  if (!img) return [0, 0, 1];
  if (Array.isArray(img)) {
    const f = img[0];
    const w = (f && (f.width || f.videoWidth)) || 0;
    const h = (f && (f.height || f.videoHeight)) || 0;
    return [w, h, img.length || 6];
  }
  const w = img.width || img.videoWidth || img.naturalWidth || 0;
  const h = img.height || img.videoHeight || img.naturalHeight || 0;
  return [w, h, tex.isCubeTexture ? 6 : 1];
}

export function estimateTextureBytes(tex) {
  if (tex && tex.isCompressedTexture && Array.isArray(tex.mipmaps) && tex.mipmaps.length > 0) {
    let sum = 0;
    for (let i = 0; i < tex.mipmaps.length; i++) {
      const m = tex.mipmaps[i];
      if (m && m.data && m.data.byteLength) sum += m.data.byteLength;
    }
    if (sum > 0) return sum * (tex.isCubeTexture ? 6 : 1);
  }
  const [w, h, faces] = textureDimensions(tex);
  if (w <= 0 || h <= 0) return 0;
  const bpp = bytesPerPixel(tex);
  const mipMul = tex.generateMipmaps !== false && tex.minFilter !== THREE.LinearFilter && tex.minFilter !== THREE.NearestFilter
    ? 1.333333
    : 1.0;
  return Math.round(w * h * faces * bpp * mipMul);
}

function meshTriangles(obj) {
  const g = obj.geometry;
  if (!g) return 0;
  const base = g.index
    ? g.index.count / 3
    : (g.attributes && g.attributes.position ? g.attributes.position.count / 3 : 0);
  if (obj.isInstancedMesh) return Math.round(base * (obj.count || 0));
  return Math.round(base);
}

/**
 * Estimates GPU texture memory across all textures referenced in the scene graph and compares
 * against renderer.info.memory.textures to flag potential leaks or orphaned targets.
 */
export function auditTextures(scene, renderer) {
  const seen = new Map();
  const add = (tex, owner) => {
    if (!tex || !tex.isTexture || seen.has(tex.uuid)) return;
    const [w, h, faces] = textureDimensions(tex);
    const bytes = estimateTextureBytes(tex);
    seen.set(tex.uuid, {
      name: tex.name || owner || 'unnamed',
      w,
      h,
      faces,
      mips: tex.generateMipmaps !== false,
      compressed: !!tex.isCompressedTexture,
      bytes,
      mb: Math.round((bytes / 1048576) * 100) / 100,
    });
  };

  if (scene) {
    add(scene.environment, 'scene.environment');
    add(scene.background, 'scene.background');
    scene.traverse((obj) => {
      if (!obj.material) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (!m) continue;
        for (const k of TEX_KEYS) add(m[k], `${m.name || obj.name || 'mat'}.${k}`);
        if (m.uniforms) {
          for (const k in m.uniforms) {
            const u = m.uniforms[k];
            if (u && u.value && u.value.isTexture) add(u.value, `${m.name || 'shader'}.${k}`);
          }
        }
        if (m.userData && m.userData.uniforms) {
          for (const k in m.userData.uniforms) {
            const u = m.userData.uniforms[k];
            if (u && u.value && u.value.isTexture) add(u.value, `${m.name || 'custom'}.${k}`);
          }
        }
      }
    });
  }

  const list = [...seen.values()].sort((a, b) => b.bytes - a.bytes);
  let totalBytes = 0;
  for (const t of list) totalBytes += t.bytes;

  const glTexCount = renderer && renderer.info && renderer.info.memory
    ? renderer.info.memory.textures
    : null;

  return {
    sceneTextures: list.length,
    rendererTextures: glTexCount,
    untrackedOrRenderTargets: glTexCount != null ? Math.max(0, glTexCount - list.length) : null,
    totalBytes,
    totalMB: Math.round((totalBytes / 1048576) * 100) / 100,
    largest: list.slice(0, 15),
  };
}

/**
 * Full scene budget audit: visible/total draw calls, triangles, shadow casters, per-root
 * breakdown, and instancing/merging candidates.
 */
export function auditScene(scene, renderer) {
  if (!scene) return null;

  let meshesTotal = 0;
  let meshesVisible = 0;
  let instancedMeshes = 0;
  let trisTotal = 0;
  let trisVisible = 0;
  let shadowCasters = 0;
  let shadowCasterTris = 0;

  const byRoot = new Map();
  const byMaterial = new Map();
  const byGeometry = new Map();

  const rootOf = (obj) => {
    let cur = obj;
    while (cur.parent && cur.parent !== scene) cur = cur.parent;
    return cur.name || cur.type || 'root';
  };

  const isVisibleTree = (obj) => {
    let cur = obj;
    while (cur) {
      if (!cur.visible) return false;
      cur = cur.parent;
    }
    return true;
  };

  scene.traverse((obj) => {
    if (!obj.isMesh) return;
    meshesTotal++;
    if (obj.isInstancedMesh) instancedMeshes++;

    const vis = isVisibleTree(obj);
    const tris = meshTriangles(obj);
    trisTotal += tris;
    if (vis) {
      meshesVisible++;
      trisVisible += tris;
    }
    if (obj.castShadow && vis) {
      shadowCasters++;
      shadowCasterTris += tris;
    }

    const rKey = rootOf(obj);
    let rEntry = byRoot.get(rKey);
    if (!rEntry) {
      rEntry = { name: rKey, meshes: 0, visibleMeshes: 0, tris: 0, visibleTris: 0, shadowCasters: 0 };
      byRoot.set(rKey, rEntry);
    }
    rEntry.meshes++;
    rEntry.tris += tris;
    if (vis) {
      rEntry.visibleMeshes++;
      rEntry.visibleTris += tris;
      if (obj.castShadow) rEntry.shadowCasters++;
    }

    // Track non-instanced merging/instancing opportunities
    if (!obj.isInstancedMesh && vis) {
      const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
      if (mat) {
        const mk = mat.uuid;
        let me = byMaterial.get(mk);
        if (!me) {
          me = { name: mat.name || mat.type, count: 0, tris: 0 };
          byMaterial.set(mk, me);
        }
        me.count++;
        me.tris += tris;
      }
      if (obj.geometry) {
        const gk = obj.geometry.uuid;
        let ge = byGeometry.get(gk);
        if (!ge) {
          ge = { name: obj.name || 'geo', count: 0, trisPer: tris };
          byGeometry.set(gk, ge);
        }
        ge.count++;
      }
    }
  });

  const roots = [...byRoot.values()].sort((a, b) => b.visibleTris - a.visibleTris);
  const mergeCandidates = [...byMaterial.values()]
    .filter(m => m.count >= 8)
    .sort((a, b) => b.count - a.count)
    .slice(0, 12);
  const instanceCandidates = [...byGeometry.values()]
    .filter(g => g.count >= 6)
    .sort((a, b) => b.count - a.count)
    .slice(0, 12);

  const mem = renderer && renderer.info ? renderer.info.memory : null;
  const render = renderer && renderer.info ? renderer.info.render : null;

  return {
    meshesTotal,
    meshesVisible,
    instancedMeshes,
    trisTotal,
    trisVisible,
    shadowCasters,
    shadowCasterTris,
    rendererMemory: mem ? { geometries: mem.geometries, textures: mem.textures } : null,
    lastFrameRender: render ? { calls: render.calls, triangles: render.triangles } : null,
    topSubtrees: roots.slice(0, 15),
    mergeCandidates,
    instanceCandidates,
    textures: auditTextures(scene, renderer),
  };
}

/**
 * Enforces shadow caster limits per tier on non-hero objects:
 *   - Keeps player car + nearby cars casting shadows (distance-capped in dressCars).
 *   - Disables castShadow on tiny meshes (below minTris) or far/low-priority casters on low/med.
 */
export function enforceShadowBudget(scene, opts = {}) {
  if (!scene) return { kept: 0, disabled: 0 };
  const tier = opts.tier || 'high';
  const maxCasterTris = opts.maxCasterTris || (tier === 'low' ? 0 : tier === 'med' ? 280000 : tier === 'high' ? 650000 : 1200000);
  const keepNames = opts.keepPrefixes || ['car-', 'drive-cockpit'];

  let kept = 0;
  let disabled = 0;
  let runningTris = 0;

  // Priority pass: always keep player / car shadows first
  const others = [];
  scene.traverse((obj) => {
    if (!obj.isMesh || !obj.castShadow) return;
    let isHero = false;
    let cur = obj;
    while (cur && cur !== scene) {
      if (cur.name && keepNames.some(p => cur.name.startsWith(p))) { isHero = true; break; }
      cur = cur.parent;
    }
    const tris = meshTriangles(obj);
    if (isHero) {
      if (maxCasterTris === 0) {
        obj.castShadow = false;
        disabled++;
      } else {
        runningTris += tris;
        kept++;
      }
    } else {
      others.push({ obj, tris });
    }
  });

  // Sort secondary casters smallest-first (or largest structures first); keep major structures within budget
  others.sort((a, b) => a.tris - b.tris);
  for (let i = 0; i < others.length; i++) {
    const { obj, tris } = others[i];
    if (maxCasterTris === 0 || (runningTris + tris > maxCasterTris && tris > 12000)) {
      obj.castShadow = false;
      disabled++;
    } else {
      runningTris += tris;
      kept++;
    }
  }

  return { kept, disabled, shadowCasterTris: runningTris };
}

/**
 * Zero-allocation frustum + distance culler for track-chunked groups.
 * chunks: Array<{ group: THREE.Object3D, sphere: THREE.Sphere, keepForShadow?: boolean }>
 */
export function createChunkCuller(chunks = [], opts = {}) {
  let drawDistance = opts.drawDistance || 1800;
  let shadowKeepDist = opts.shadowKeepDist || 70;
  const moveSqThresh = opts.moveSqThresh != null ? opts.moveSqThresh : 4.0;
  const turnDotThresh = opts.turnDotThresh != null ? opts.turnDotThresh : 0.9992;

  const frustum = new THREE.Frustum();
  const projScreen = new THREE.Matrix4();
  const lastPos = new THREE.Vector3(1e9, 1e9, 1e9);
  const lastDir = new THREE.Vector3(0, 0, 1);
  const curDir = new THREE.Vector3();
  let force = true;
  let visibleCount = chunks.length;

  function update(camera, forceNow = false) {
    if (!camera || !chunks.length) return visibleCount;
    camera.getWorldDirection(curDir);
    if (!force && !forceNow) {
      if (camera.position.distanceToSquared(lastPos) < moveSqThresh && curDir.dot(lastDir) >= turnDotThresh) {
        return visibleCount;
      }
    }
    camera.updateMatrixWorld();
    projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(projScreen);

    const camPos = camera.position;
    let vis = 0;
    for (let i = 0; i < chunks.length; i++) {
      const ch = chunks[i];
      if (!ch || !ch.group || !ch.sphere) continue;
      const dist = Math.max(0, ch.sphere.center.distanceTo(camPos) - ch.sphere.radius);
      let show = dist <= drawDistance;
      if (show && !(ch.keepForShadow && dist <= shadowKeepDist)) {
        show = frustum.intersectsSphere(ch.sphere);
      }
      if (ch.group.visible !== show) ch.group.visible = show;
      if (show) vis++;
    }

    lastPos.copy(camPos);
    lastDir.copy(curDir);
    force = false;
    visibleCount = vis;
    return vis;
  }

  return {
    update,
    setDrawDistance(d) {
      if (d > 0 && d !== drawDistance) { drawDistance = d; force = true; }
    },
    setShadowKeepDist(d) {
      if (d >= 0 && d !== shadowKeepDist) { shadowKeepDist = d; force = true; }
    },
    invalidate() { force = true; },
    get visibleCount() { return visibleCount; },
    get totalCount() { return chunks.length; },
  };
}

export default { auditTextures, auditScene, enforceShadowBudget, createChunkCuller };
