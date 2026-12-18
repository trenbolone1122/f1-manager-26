// Contact shadows: the soft dark patch under every car that ties it to the road when there is no sun to do it
// (overcast, rain, night, tunnels, or the low tier without a shadow map). One instanced quad per car, one draw call.
import * as THREE from 'three';

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

function makeTexture() {
  const W = 64, H = 128, c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d'), img = g.createImageData(W, H), d = img.data;
  // the quad covers 3.2 m by 7.2 m; the car underneath is about 1.9 m by 5.5 m: a rounded box with a wide soft edge
  const hx = 0.56, hz = 2.2, r = 0.3, soft = 0.5;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const px = Math.abs((x + 0.5) / W - 0.5) * 3.2, pz = Math.abs((y + 0.5) / H - 0.5) * 7.2;
      const qx = Math.max(px - (hx - r), 0), qz = Math.max(pz - (hz - r), 0);
      const sd = Math.sqrt(qx * qx + qz * qz) - r;          // distance outside the box
      let a = 1 - clamp(sd / soft, 0, 1); a = a * a * a * (a * (6 * a - 15) + 10);    // tight under the floor, gone half a metre out: no halo
      const o = (y * W + x) * 4;
      d[o] = d[o + 1] = d[o + 2] = 255; d[o + 3] = Math.round(255 * a);
    }
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

export function createContactShadows(ctx) {
  const { scene, cars } = ctx, N = Math.max(1, cars.length);
  const geo = new THREE.PlaneGeometry(3.2, 7.2); geo.rotateX(-Math.PI / 2);
  const tex = makeTexture();
  const mat = new THREE.MeshBasicMaterial({ color: 0x000000, alphaMap: tex, transparent: true, opacity: 0.5, depthWrite: false, fog: false, toneMapped: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -6 });
  const mesh = new THREE.InstancedMesh(geo, mat, N);
  mesh.frustumCulled = false; mesh.renderOrder = 1; mesh.castShadow = false; mesh.receiveShadow = false; mesh.name = 'contact-shadows';
  scene.add(mesh);
  const lift = new THREE.Matrix4().makeTranslation(0, 0.035, 0), m = new THREE.Matrix4();
  const stats = { count: 0 };
  return {
    stats, mesh,
    // strength 0..1: how much of the grounding the patch has to do (0 under a hard sun with shadow maps, 1 with no sun at all)
    update(strength) {
      let n = 0;
      for (let i = 0; i < cars.length; i++) {
        const c = cars[i], g = c.car && c.car.group;
        if (!g || !g.visible || c.hidden) continue;
        g.updateMatrix();
        m.multiplyMatrices(g.matrix, lift);
        if (c.y != null) m.elements[13] -= g.position.y - c.y;      // a car on the jacks leaves its shadow on the ground
        mesh.setMatrixAt(n++, m);
      }
      mesh.count = n; mesh.visible = n > 0;
      if (n) mesh.instanceMatrix.needsUpdate = true;
      mat.opacity = 0.22 + 0.3 * clamp(strength, 0, 1);
      stats.count = n;
    },
    dispose() { scene.remove(mesh); geo.dispose(); mat.dispose(); tex.dispose(); mesh.dispose(); },
  };
}
