import * as THREE from 'three';

// In r160 both passes use the viewing camera's layers. Suppress only the
// colour pass (including mirrors), without hiding the object from depth.
export function shadowOnlyMaterial() {
  return new THREE.ShaderMaterial({
    name: 'sun-depth-only',
    colorWrite: false,
    depthWrite: false,
    // Keep the non-instanced position attribute active for WebGL validation.
    vertexShader: 'void main() { gl_Position = vec4(position.xy, 2.0, 1.0); }',
    fragmentShader: 'void main() { gl_FragColor = vec4(0.0); }',
  });
}

// The sun follows the race subject, not the view. A tripod can be hundreds of
// metres away. Key by camera rather than sharing mutable state between stages,
// and keep this out of Object3D.userData (cloned by mirror cameras).
const volumes = new WeakMap();

export function shadowVolumeFor(camera) {
  return volumes.get(camera);
}

export function createShadowVolume(camera) {
  // Test the actual orthographic light box. A caster outside the view (or
  // upstream of the receiver at a low sun angle) can still project onto it.
  // Reserve 4 m so we can reuse selections over 3 m of subject travel without
  // ever changing membership inside the sampled footprint.
  let cx, cy, cz, half, near, far;
  let rx, ry, rz, ux, uy, uz, fx, fy, fz;
  const volume = {
    revision: 0, enabled: false,
    sync(enabled, center, right, up, forward, cam, distance) {
      const dx = center.x - cx, dy = center.y - cy, dz = center.z - cz;
      if (enabled === this.enabled && cam.right === half && cam.near - distance === near &&
          cam.far - distance === far && fx === forward.x && fy === forward.y && fz === forward.z &&
          dx * dx + dy * dy + dz * dz < 9) return;
      this.enabled = enabled;
      this.revision++;
      cx = center.x; cy = center.y; cz = center.z;
      rx = right.x; ry = right.y; rz = right.z;
      ux = up.x; uy = up.y; uz = up.z;
      fx = forward.x; fy = forward.y; fz = forward.z;
      half = cam.right;
      near = cam.near - distance;
      far = cam.far - distance;
    },
    intersects(x, y, z, radius) {
      if (!this.enabled) return false;
      const dx = x - cx, dy = y - cy, dz = z - cz;
      const r = radius + 4;
      if (Math.abs(dx * rx + dy * ry + dz * rz) > half + r ||
          Math.abs(dx * ux + dy * uy + dz * uz) > half + r) return false;
      const depth = dx * fx + dy * fy + dz * fz;
      return depth >= near - r && depth <= far + r;
    },
    intersectsSphere(sphere) {
      const c = sphere.center;
      return this.intersects(c.x, c.y, c.z, sphere.radius);
    },
    dispose() {
      if (camera && volumes.get(camera) === this) volumes.delete(camera);
    },
  };
  if (camera) volumes.set(camera, volume);
  return volume;
}
