import * as THREE from 'three';
import { shadowOnlyMaterial } from './shadow-volume.js';

// Keep exactly one silhouette for each tree through camera cuts, visual LOD
// blends and changes to the six nearest high-detail slots. Reuse the existing
// crown and trunk atlas baked from the actual tree geometry; no extra bake,
// texture allocation, or shadow map. All species share one depth draw.
export function createTreeShadows(chunks, atlas, capacity, uniforms) {
  const geo = new THREE.InstancedBufferGeometry().copy(new THREE.PlaneGeometry(1, 1, 1, 4));
  const origin = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
  const shape = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
  geo.setAttribute('aOrigin', origin.setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aShape', shape.setUsage(THREE.DynamicDrawUsage));
  geo.instanceCount = 0;
  const mesh = new THREE.Mesh(geo, shadowOnlyMaterial());
  mesh.name = 'tree-sun-silhouettes';
  mesh.visible = false;
  mesh.frustumCulled = false;
  mesh.castShadow = true;
  mesh.userData.skipMirror = true;
  mesh.material.shadowSide = THREE.DoubleSide;
  mesh.customDepthMaterial = new THREE.ShaderMaterial({
    uniforms: {
      uAtlas: { value: atlas.albedoTex },
      uNormal: { value: atlas.normalTex },
      uGrid: { value: new THREE.Vector2(atlas.cols, atlas.rows) },
      uInset: { value: 0.5 / atlas.cellSize },
      uWoodOnly: { value: false },
      uWindDir: uniforms.uWindDir, uWindStrength: uniforms.uWindStrength, uTime: uniforms.uTime,
    },
    vertexShader: /* glsl */ `
      attribute vec4 aOrigin;
      attribute vec4 aShape;
      uniform vec2 uGrid, uWindDir;
      uniform float uInset, uWindStrength, uTime;
      varying vec4 vCells;
      varying float vBlend;
      void main() {
        // The orthographic sun's forward axis is constant over the entire map.
        // cameraPosition - origin would rotate every crown as the car moves.
        vec2 ray = vec2(viewMatrix[0].z, viewMatrix[2].z);
        vec2 fwd = dot(ray, ray) > 0.000001 ? normalize(ray) : vec2(0.0, 1.0);
        float col = fract((atan(fwd.x, fwd.y) - aShape.w) / 6.2831853) * uGrid.x;
        vec2 cell = mix(vec2(uInset), vec2(1.0 - uInset), uv);
        vec2 a = vec2(floor(col), aOrigin.w);
        vec2 b = vec2(mod(a.x + 1.0, uGrid.x), a.y);
        vCells = (vec4(a, b) + cell.xyxy) / uGrid.xyxy;
        vBlend = smoothstep(0.12, 0.88, fract(col));
        vec3 p = aOrigin.xyz;
        p.xz += vec2(fwd.y, -fwd.x) * (position.x * 2.0 * aShape.x);
        p.y += mix(aShape.y, aShape.z, uv.y);
        // Give a high-noon crown depth without moving its trunk contact.
        p.xz -= fwd * ((uv.y - 0.6) * min(1.0, uv.y * 3.0) *
                       smoothstep(0.65, 1.0, viewMatrix[1].z) * 2.0 * aShape.x);
        float phase = fract(sin(dot(aOrigin.xz, vec2(12.9898, 78.233))) * 43758.5453) * 6.283185;
        p.xz += uWindDir * uWindStrength * uv.y * uv.y * 0.21 *
                (1.0 + sin(uTime * 1.15 + dot(aOrigin.xz, uWindDir) * 0.052 + phase));
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      #include <packing>
      uniform sampler2D uAtlas, uNormal;
      uniform bool uWoodOnly;
      varying vec4 vCells;
      varying float vBlend;
      void main() {
        float a = texture2D(uAtlas, vCells.xy).a;
        float b = texture2D(uAtlas, vCells.zw).a;
        if (uWoodOnly) {
          a *= 1.0 - step(0.05, texture2D(uNormal, vCells.xy).a);
          b *= 1.0 - step(0.05, texture2D(uNormal, vCells.zw).a);
        }
        if (mix(a, b, vBlend) < 0.42) discard;
        gl_FragColor = packDepthToRGBA(gl_FragCoord.z);
      }
    `,
  });

  let revision = -1, lastCfg;
  function update(volume, cfg) {
    if (revision === volume?.revision && lastCfg === cfg) return;
    revision = volume?.revision;
    lastCfg = cfg;
    let count = 0;
    if (volume?.enabled && cfg.shadowBark) {
      for (const chunk of chunks) {
        if (!volume.intersectsSphere(chunk.sphere)) continue;
        for (const p of chunk.list) {
          // A stable subset, never conditional on camera visibility or transient
          // density shedding. Keep roadside trees and only permanent forest rows.
          if ((p.isBoost && !cfg.forestBoost) ||
              (p.trackDist > cfg.nearTrackExemptDist && p.prio > cfg.densityKeep * 0.75)) continue;
          if (!volume.intersects(p.x, p.y + p.h * 0.5, p.z, p.h * 0.5 + p.r + 1)) continue;
          const m = atlas.metaById[p.sp];
          origin.setXYZW(count, p.x, p.y, p.z, m.row);
          shape.setXYZW(count, m.halfW * p.sxy, m.minY * p.sy, m.maxY * p.sy, p.rot);
          count++;
        }
      }
    }
    mesh.customDepthMaterial.uniforms.uWoodOnly.value = !cfg.shadowFoliage;
    geo.instanceCount = count;
    mesh.visible = count > 0;
    if (count) {
      origin.clearUpdateRanges(); shape.clearUpdateRanges();
      origin.addUpdateRange(0, count * 4); shape.addUpdateRange(0, count * 4);
      origin.needsUpdate = shape.needsUpdate = true;
    }
  }
  function dispose() {
    mesh.removeFromParent();
    geo.dispose();
    mesh.material.dispose();
    mesh.customDepthMaterial.dispose();
  }
  return { mesh, update, dispose };
}
