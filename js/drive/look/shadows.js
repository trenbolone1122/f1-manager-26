// Texel-snapped directional sun shadows + anatomical Formula 1 underbody/wheel contact AO
// (Three.js r160, WebGL2).
// Keeps sun shadows rock-stable at high speed (zero texel crawl), adapts tightly across three
// quality tiers with runtime perf controls, and anchors every car to the asphalt with shared
// contact-shadow geometry/material.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createShadowVolume, shadowOnlyMaterial } from './shadow-volume.js';

// Upgrade Three.js r160 PCFSoftShadowMap from its fixed 1-texel 16-tap stencil (which ignores
// shadow.radius and produces razor-sharp dark tree shadow bands across Spa/Monza asphalt) to a
// light-aligned 16-tap golden-angle Vogel disk driven by shadow.radius,
// with smooth frustum-border fade and a subtle circumsolar sky-aureole shade floor.
// Runs at module import (before scene compilation / warmup) -> 0 shader links after ready.
(function installSoftShadowChunk() {
  const chunk = THREE.ShaderChunk && THREE.ShaderChunk.shadowmap_pars_fragment;
  if (!chunk || chunk.includes('/* vogel-soft-pcf */')) return;
  const startMarker = '#elif defined( SHADOWMAP_TYPE_PCF_SOFT )';
  const endMarker = '#elif defined( SHADOWMAP_TYPE_VSM )';
  const i = chunk.indexOf(startMarker);
  const j = chunk.indexOf(endMarker);
  if (i < 0 || j <= i) return;
  const replacement = `${startMarker}
			/* vogel-soft-pcf */
			vec2 texelSize = vec2( 1.0 ) / shadowMapSize;
			float pcfRad = clamp( shadowRadius, 1.0, 8.0 );
			// Keep this kernel fixed in the snapped sun projection. Screen-space
			// rotation made a stationary tree sparkle whenever a pixel moved.
			vec2 rScale = texelSize * pcfRad;
			float sSum = 0.0;
			sSum += texture2DCompare( shadowMap, shadowCoord.xy + vec2( 0.17678, 0.00000 ) * rScale, shadowCoord.z );
			sSum += texture2DCompare( shadowMap, shadowCoord.xy + vec2( -0.22577, 0.20683 ) * rScale, shadowCoord.z );
			sSum += texture2DCompare( shadowMap, shadowCoord.xy + vec2( 0.03456, -0.39377 ) * rScale, shadowCoord.z );
			sSum += texture2DCompare( shadowMap, shadowCoord.xy + vec2( 0.28457, 0.37117 ) * rScale, shadowCoord.z );
			sSum += texture2DCompare( shadowMap, shadowCoord.xy + vec2( -0.52222, -0.09237 ) * rScale, shadowCoord.z );
			sSum += texture2DCompare( shadowMap, shadowCoord.xy + vec2( 0.49470, -0.31468 ) * rScale, shadowCoord.z );
			sSum += texture2DCompare( shadowMap, shadowCoord.xy + vec2( -0.16547, 0.61553 ) * rScale, shadowCoord.z );
			sSum += texture2DCompare( shadowMap, shadowCoord.xy + vec2( -0.31556, -0.60759 ) * rScale, shadowCoord.z );
			sSum += texture2DCompare( shadowMap, shadowCoord.xy + vec2( 0.68464, 0.25003 ) * rScale, shadowCoord.z );
			sSum += texture2DCompare( shadowMap, shadowCoord.xy + vec2( -0.71226, 0.29401 ) * rScale, shadowCoord.z );
			sSum += texture2DCompare( shadowMap, shadowCoord.xy + vec2( 0.34335, -0.73373 ) * rScale, shadowCoord.z );
			sSum += texture2DCompare( shadowMap, shadowCoord.xy + vec2( 0.25373, 0.80893 ) * rScale, shadowCoord.z );
			sSum += texture2DCompare( shadowMap, shadowCoord.xy + vec2( -0.76475, -0.44319 ) * rScale, shadowCoord.z );
			sSum += texture2DCompare( shadowMap, shadowCoord.xy + vec2( 0.89713, -0.19723 ) * rScale, shadowCoord.z );
			sSum += texture2DCompare( shadowMap, shadowCoord.xy + vec2( -0.54751, 0.77877 ) * rScale, shadowCoord.z );
			sSum += texture2DCompare( shadowMap, shadowCoord.xy + vec2( -0.12649, -0.97609 ) * rScale, shadowCoord.z );
			shadow = sSum * ( 1.0 / 16.0 );
			vec2 edgeD = min( shadowCoord.xy, vec2( 1.0 ) - shadowCoord.xy );
			// A long, rounded shoulder on both axes instead of a moving box edge.
			// Fade along the light ray too: at dusk the far plane hits the road.
			vec2 xyFade = smoothstep( vec2( 0.01 ), vec2( 0.23 ), edgeD );
			float zFade = smoothstep( 0.0, 0.16, min( shadowCoord.z, 1.0 - shadowCoord.z ) );
			float frustumFade = xyFade.x * xyFade.y * zFade;
			shadow = mix( 1.0, mix( 0.22, 1.0, shadow ), frustumFade );

		`;
  THREE.ShaderChunk.shadowmap_pars_fragment = chunk.slice(0, i) + replacement + chunk.slice(j);
})();

const TIER_PRESETS = {
  high: { mapSize: 4096, frustumSize: 128, radius: 4.25, updateInterval: 1, contactOpacity: 0.84 },
  med:  { mapSize: 2048, frustumSize: 104, radius: 2.75, updateInterval: 1, contactOpacity: 0.80 },
  low:  { mapSize: 1024, frustumSize: 64, radius: 1.8, updateInterval: 1, contactOpacity: 0.72 },
};

function resolveTier(quality) {
  const q = String(quality || 'high').toLowerCase();
  if (q === 'low') return 'low';
  if (q === 'med' || q === 'medium') return 'med';
  return 'high';
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(a, b, x) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

// The full rigs are budgeted, but the other cars in a pack must still cast.
// Match the contact texture's four hard points, nose, sidepods and wings in
// one instanced depth draw, independent of the visual wheel/helmet LODs.
function carSilhouettes() {
  const parts = [];
  const box = (w, h, l, y, z) => parts.push(new THREE.BoxGeometry(w, h, l).translate(0, y, z));
  box(1.46, 0.30, 2.83, 0.20, -0.38);
  box(0.60, 0.48, 2.10, 0.42, -0.26);
  box(0.33, 0.47, 0.70, 0.79, -0.58);
  box(0.34, 0.22, 1.85, 0.32, 1.58);
  box(1.92, 0.13, 0.43, 0.15, 2.46);
  box(1.08, 0.25, 0.36, 0.82, -2.18);
  for (const side of [-1, 1]) {
    for (const front of [false, true]) {
      parts.push(new THREE.CylinderGeometry(0.36, 0.36, front ? 0.29 : 0.39, 12)
        .rotateZ(Math.PI / 2).translate(side * (front ? 0.81 : 0.762), 0.36, front ? 1.70 : -1.70));
    }
  }
  const geo = mergeGeometries(parts);
  for (const g of parts) g.dispose();
  const mesh = new THREE.InstancedMesh(geo, shadowOnlyMaterial(), 64);
  mesh.name = 'car-sun-silhouettes';
  mesh.castShadow = true;
  mesh.frustumCulled = false;
  mesh.userData.skipMirror = true;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.count = 0;
  return mesh;
}

// Signed distance to rounded box centered at (cx, cz) with half-extents (hx, hz) and corner radius r
function sdRoundBox(x, z, cx, cz, hx, hz, r) {
  const qx = Math.abs(x - cx) - (hx - r);
  const qz = Math.abs(z - cz) - (hz - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0) - r;
}

// Signed distance to tapered fuselage / sidepod trapezoid between z0 and z1
function sdTaperedBody(x, z, z0, z1, hx0, hx1, r) {
  const t = clamp((z - z0) / (z1 - z0), 0, 1);
  const hx = hx0 + (hx1 - hx0) * t;
  const dz = Math.max(z0 - z, z - z1, 0);
  const dx = Math.max(Math.abs(x) - hx, 0);
  return Math.hypot(dx, dz) - r;
}

/**
 * Generates an anatomical 256x512 F1 underbody + four-tyre contact ambient occlusion texture.
 * Quad maps local X in [-1.6, +1.6] (3.2 m wide) and local Z in [-3.3, +3.3] (6.6 m long).
 */
function createContactShadowTexture() {
  const W = 256, H = 512;
  const halfW = 1.60; // metres
  const halfL = 3.30; // metres
  const data = new Uint8Array(W * H * 4);

  // Wheel centers matching assets-src/blender/lib/f1.py hard points
  const wheels = [
    { x:  0.810, z:  1.70, hx: 0.145, hz: 0.23 }, // FL
    { x: -0.810, z:  1.70, hx: 0.145, hz: 0.23 }, // FR
    { x:  0.762, z: -1.70, hx: 0.195, hz: 0.25 }, // RL
    { x: -0.762, z: -1.70, hx: 0.195, hz: 0.25 }, // RR
  ];

  for (let py = 0; py < H; py++) {
    // PlaneGeometry rotated -PI/2 around X maps v=0 -> +Z (front), v=1 -> -Z (rear) in canvas/DataTexture
    const v = (py + 0.5) / H;
    const z = (0.5 - v) * (halfL * 2);
    for (let px = 0; px < W; px++) {
      const u = (px + 0.5) / W;
      const x = (u - 0.5) * (halfW * 2);

      // 1. Main floor + sidepods (lowest part of the car: 25-35 mm ground clearance -> deepest AO core)
      const dFloor = sdRoundBox(x, z, 0, -0.32, 0.72, 1.56, 0.22);
      // 2. Diffuser & rear crash structure
      const dRear = sdRoundBox(x, z, 0, -1.96, 0.50, 0.44, 0.18);
      // 3. Tapered front chassis / nose cone
      const dNose = sdTaperedBody(x, z, 0.75, 2.55, 0.34, 0.11, 0.10);
      // 4. Front wing endplates & mainplane (wide bar at z = +2.46)
      const dFwing = sdRoundBox(x, z, 0, 2.46, 0.96, 0.22, 0.10);
      // 5. Rear wing ambient cast
      const dRwing = sdRoundBox(x, z, 0, -2.18, 0.54, 0.22, 0.12);

      // Combine body silhouettes into a smooth soft AO skirt + tight under-floor core
      const floorCore = (1 - smoothstep(-0.08, 0.34, dFloor)) * 0.88;
      const floorWide = (1 - smoothstep(-0.05, 0.72, dFloor)) * 0.36;
      const rearCore = (1 - smoothstep(-0.06, 0.36, dRear)) * 0.68;
      const noseCore = (1 - smoothstep(-0.06, 0.34, dNose)) * 0.58;
      const fwingCore = (1 - smoothstep(-0.04, 0.30, dFwing)) * 0.50;
      const rwingCore = (1 - smoothstep(-0.04, 0.36, dRwing)) * 0.32;

      let occ = Math.max(floorCore, rearCore, noseCore, fwingCore, rwingCore);
      occ = 1 - (1 - occ) * (1 - floorWide * 0.55);

      // 6. Tight, dark vulcanized tyre contact patches (anchors all 4 wheels cleanly to the road)
      for (let i = 0; i < wheels.length; i++) {
        const w = wheels[i];
        const dw = sdRoundBox(x, z, w.x, w.z, w.hx, w.hz, 0.08);
        const wTight = (1 - smoothstep(-0.04, 0.12, dw)) * 0.94;
        const wSoft = (1 - smoothstep(-0.02, 0.34, dw)) * 0.42;
        occ = Math.max(occ, wTight);
        occ = 1 - (1 - occ) * (1 - wSoft * 0.5);
      }

      // Smooth fade to exact zero before the quad boundary so no rectangular edge ever shows
      const edgeX = 1 - smoothstep(0.74, 0.98, Math.abs(x) / halfW);
      const edgeZ = 1 - smoothstep(0.78, 0.98, Math.abs(z) / halfL);
      const alpha = clamp(occ * edgeX * edgeZ, 0, 1);

      const o = (py * W + px) * 4;
      // Cool deep tarmac shadow tint (avoids muddy brown shadow core)
      data[o] = 6;
      data[o + 1] = 8;
      data[o + 2] = 14;
      data[o + 3] = Math.round(alpha * 255);
    }
  }

  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  tex.name = 'look-car-contact-ao';
  return tex;
}

/**
 * Creates a texel-snapped moving directional sun shadow controller plus shared per-car
 * underbody/tyre contact ambient occlusion meshes.
 *
 * @param {object} opts
 * @param {THREE.WebGLRenderer} opts.renderer
 * @param {THREE.Scene} opts.scene
 * @param {THREE.Camera} [opts.camera] - main view used by trackside instance selectors
 * @param {THREE.DirectionalLight} opts.sun
 * @param {'low'|'med'|'high'} [opts.quality='high']
 * @param {number} [opts.frustumSize] - shadow orthographic box width in metres (default 128 on high)
 * @param {number} [opts.depthRange=320] - near-to-far depth span along sun direction
 * @param {number} [opts.sunDistance=164] - distance from focus position to light along sun vector
 */
export function createSunShadow({
  renderer,
  scene,
  camera,
  sun,
  quality = 'high',
  frustumSize,
  depthRange = 320,
  sunDistance = 164,
} = {}) {
  if (!renderer || !scene || !sun) {
    throw new Error('createSunShadow requires { renderer, scene, sun }');
  }

  let currentTier = resolveTier(quality);
  const preset0 = TIER_PRESETS[currentTier];
  let enabled = true;
  let contactEnabled = true;
  let mapSize = preset0.mapSize;
  let currentFrustum = frustumSize != null ? Number(frustumSize) : preset0.frustumSize;
  let shadowRadius = preset0.radius;
  let updateInterval = preset0.updateInterval;
  let contactOpacity = preset0.contactOpacity;
  let disposed = false;
  const volume = createShadowVolume(camera);

  // Ensure light target is part of the scene so matrixWorld updates cleanly every frame
  if (!sun.target.parent) {
    scene.add(sun.target);
  }

  // Sun unit direction vector pointing FROM target TOWARD sun
  const sunDir = new THREE.Vector3().subVectors(sun.position, sun.target.position);
  if (sunDir.lengthSq() < 1e-6) sunDir.set(0.57, 0.59, 0.57);
  sunDir.normalize();

  // Stable orthonormal light-space basis for texel snapping
  const lightFwd = new THREE.Vector3();
  const lightRight = new THREE.Vector3();
  const lightUp = new THREE.Vector3();
  const worldUp = new THREE.Vector3(0, 1, 0);
  const fallbackUp = new THREE.Vector3(0, 0, 1);
  const snappedTarget = new THREE.Vector3();
  const focusVec = new THREE.Vector3();

  function rebuildLightBasis() {
    // lightFwd points along the light ray (sun -> target)
    lightFwd.copy(sunDir).negate().normalize();
    const refUp = Math.abs(lightFwd.y) > 0.98 ? fallbackUp : worldUp;
    sun.shadow.camera.up.copy(refUp);
    lightRight.crossVectors(refUp, lightFwd).normalize();
    lightUp.crossVectors(lightFwd, lightRight).normalize();
  }
  rebuildLightBasis();

  function applyShadowParams(rebuildMap = false) {
    renderer.shadowMap.enabled = enabled;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    sun.castShadow = enabled;

    const cam = sun.shadow.camera;
    const half = currentFrustum * 0.5;
    cam.left = -half;
    cam.right = half;
    cam.top = half;
    cam.bottom = -half;
    cam.near = Math.max(1.0, sunDistance - depthRange * 0.5);
    cam.far = sunDistance + depthRange * 0.5;
    cam.updateProjectionMatrix();

    // Proportional bias scaled with Vogel PCF radius: zero acne on kerbs/chassis, zero peter-panning
    const texelWorld = currentFrustum / Math.max(256, mapSize);
    // Keep world bias in metres when extending the depth range for grazing sun.
    sun.shadow.bias = -(0.032 + texelWorld * 0.75) / (cam.far - cam.near);
    sun.shadow.normalBias = clamp(texelWorld * (0.95 + shadowRadius * 0.24), 0.018, 0.068);
    sun.shadow.radius = shadowRadius;

    if (sun.shadow.mapSize.x !== mapSize || sun.shadow.mapSize.y !== mapSize) {
      sun.shadow.mapSize.set(mapSize, mapSize);
      rebuildMap = true;
    }
    if (rebuildMap && sun.shadow.map) {
      sun.shadow.map.dispose();
      sun.shadow.map = null;
    }
    // Secondary views set autoUpdate=false. A pending needsUpdate would bypass
    // that guard and bake a depth pass with the probe's hidden cars/trees.
    renderer.shadowMap.autoUpdate = true;
    renderer.shadowMap.needsUpdate = false;
    volume.sync(enabled, snappedTarget, lightRight, lightUp, lightFwd, cam, sunDistance);
  }

  applyShadowParams(true);

  // Shared contact-shadow geometry, texture & material (shared by all 22 cars!)
  const contactTex = createContactShadowTexture();
  const contactGeo = new THREE.PlaneGeometry(3.20, 6.60);
  contactGeo.rotateX(-Math.PI / 2);
  const contactMat = new THREE.MeshBasicMaterial({
    name: 'look-car-contact-shadow',
    map: contactTex,
    transparent: true,
    opacity: contactOpacity,
    depthWrite: false,
    depthTest: true,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    toneMapped: false,
  });
  const contactMeshes = new Set();
  const legacyContacts = new Map();
  const silhouettes = carSilhouettes();
  scene.add(silhouettes);

  /**
   * Moves the sun shadow frustum to follow focusPosition with exact texel-grid snapping
   * in light space so shadow edges never shimmer as the player drives.
   */
  function update(focusPosition) {
    if (disposed) return;
    if (!enabled) {
      sun.castShadow = false;
      silhouettes.count = 0;
      return;
    }

    if (focusPosition) {
      if (focusPosition.isVector3) focusVec.copy(focusPosition);
      else if (Array.isArray(focusPosition)) focusVec.set(focusPosition[0] || 0, focusPosition[1] || 0, focusPosition[2] || 0);
      else focusVec.set(focusPosition.x || 0, focusPosition.y || 0, focusPosition.z || 0);
    } else {
      focusVec.set(0, 0, 0);
    }

    // Project focus onto light basis and quantize X, Y to exact shadow-map texel increments
    const texelWorld = currentFrustum / Math.max(256, mapSize);
    const lx = Math.round(focusVec.dot(lightRight) / texelWorld) * texelWorld;
    const ly = Math.round(focusVec.dot(lightUp) / texelWorld) * texelWorld;
    const lz = focusVec.dot(lightFwd);

    snappedTarget
      .set(0, 0, 0)
      .addScaledVector(lightRight, lx)
      .addScaledVector(lightUp, ly)
      .addScaledVector(lightFwd, lz);

    sun.target.position.copy(snappedTarget);
    sun.position.copy(snappedTarget).addScaledVector(sunDir, sunDistance);
    sun.target.updateMatrixWorld();
    sun.updateMatrixWorld();

    volume.sync(true, snappedTarget, lightRight, lightUp, lightFwd, sun.shadow.camera, sunDistance);
    let count = 0;
    for (const contact of contactMeshes) {
      const root = contact.parent;
      if (!root?.visible || !root.userData.sunSilhouette) continue;
      const p = root.position;
      if (!volume.intersects(p.x, p.y, p.z, 3.2)) continue;
      root.updateWorldMatrix(true, false);
      silhouettes.setMatrixAt(count++, root.matrixWorld);
    }
    silhouettes.count = count;
    if (count) silhouettes.instanceMatrix.needsUpdate = true;
  }

  /**
   * Attaches an anatomical underbody + 4-tyre contact AO shadow plane under a car root.
   * Shares one geometry, material and texture across all cars on track.
   */
  function addContactShadow(carRoot, { yOffset = 0.008, scaleX = 1.0, scaleZ = 1.0 } = {}) {
    if (!carRoot || disposed) return null;
    const mesh = new THREE.Mesh(contactGeo, contactMat);
    // The procedural car includes a second, LOD-gated contact plane. Do
    // not let its removal at LOD2 change the opacity of the shared contact.
    const legacy = carRoot.children.find(o => o.name === 'contact-shadow');
    if (legacy) {
      carRoot.remove(legacy);
      legacyContacts.set(mesh, legacy);
    }
    mesh.name = 'car-contact-shadow';
    mesh.position.set(0, yOffset, 0);
    mesh.scale.set(scaleX, 1, scaleZ);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.userData.worldOnly = true;
    mesh.renderOrder = 2;
    mesh.visible = contactEnabled;
    carRoot.add(mesh);
    contactMeshes.add(mesh);
    return mesh;
  }

  function removeContactShadow(mesh) {
    if (!mesh) return;
    const legacy = legacyContacts.get(mesh);
    if (legacy && mesh.parent) mesh.parent.add(legacy);
    legacyContacts.delete(mesh);
    if (mesh.parent) mesh.parent.remove(mesh);
    contactMeshes.delete(mesh);
  }

  function setSunDirection(dir) {
    if (!dir) return;
    if (dir.isVector3) sunDir.copy(dir);
    else if (Array.isArray(dir)) sunDir.set(dir[0], dir[1], dir[2]);
    else sunDir.set(dir.x, dir.y, dir.z);
    if (sunDir.lengthSq() > 1e-6) sunDir.normalize();
    else sunDir.copy(lightFwd).negate();
    rebuildLightBasis();
    update(focusVec);
  }

  function setQuality(q) {
    const t = resolveTier(q);
    currentTier = t;
    const p = TIER_PRESETS[t];
    mapSize = p.mapSize;
    currentFrustum = p.frustumSize;
    shadowRadius = p.radius;
    updateInterval = p.updateInterval;
    contactOpacity = p.contactOpacity;
    contactMat.opacity = contactOpacity;
    applyShadowParams(false);
    update(focusVec);
    return currentTier;
  }

  function setEnabled(on) {
    enabled = !!on;
    applyShadowParams(false);
    return enabled;
  }

  function setFrustumSize(meters) {
    currentFrustum = clamp(Number(meters) || TIER_PRESETS[currentTier].frustumSize, 12, 240);
    applyShadowParams(false);
    update(focusVec);
    return currentFrustum;
  }

  function setUpdateInterval(_n) {
    // Sun shadows update every frame when enabled — never skipped to a lower cadence.
    updateInterval = 1;
    renderer.shadowMap.autoUpdate = true;
    return updateInterval;
  }

  // The active tier owns both map resolution and footprint. Shrinking the
  // orthographic box mid-shot saved no map pixels and reprojected every caster.
  function setScale(_scale = 1.0, _skip = 1) {
    return { scale: 1, updateInterval };
  }

  function setContactEnabled(on) {
    contactEnabled = !!on;
    for (const m of contactMeshes) m.visible = contactEnabled;
    return contactEnabled;
  }

  function setContactIntensity(v) {
    contactOpacity = clamp(Number(v) || 0, 0, 1);
    contactMat.opacity = contactOpacity;
    return contactOpacity;
  }

  function info() {
    return {
      enabled,
      quality: currentTier,
      mapSize,
      frustumSize: currentFrustum,
      texelCm: +((currentFrustum / Math.max(256, mapSize)) * 100).toFixed(2),
      bias: sun.shadow.bias,
      normalBias: +sun.shadow.normalBias.toFixed(4),
      updateInterval,
      contactEnabled,
      contactOpacity,
      contactCount: contactMeshes.size,
      silhouetteCount: silhouettes.count,
    };
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    volume.dispose();
    for (const m of contactMeshes) removeContactShadow(m);
    silhouettes.removeFromParent();
    silhouettes.geometry.dispose();
    silhouettes.material.dispose();
    silhouettes.dispose();
    contactGeo.dispose();
    contactMat.dispose();
    contactTex.dispose();
  }

  return {
    update,
    addContactShadow,
    removeContactShadow,
    setSunDirection,
    setQuality,
    setEnabled,
    setFrustumSize,
    setUpdateInterval,
    setScale,
    setContactEnabled,
    setContactIntensity,
    info,
    dispose,
  };
}
