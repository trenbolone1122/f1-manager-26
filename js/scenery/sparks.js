// F1 Manager 26: titanium skid block sparks. Owner: fm_graphics_engineer.
//
// createSparks(ctx) -> { update(dt, { speed, paused, camera }), stats, dispose() }
// Short bursts under cars that are flat out, drawn as one additive line batch (the bloom pass makes them glow). Dry
// track only, and only for cars close enough to the lens to show them.
import * as THREE from 'three';

const N = { low: 90, med: 220, high: 360 };

export function createSparks(ctx) {
  const { scene } = ctx;
  const n = N[ctx.quality] || N.med, night = !!ctx.isNight;
  // per spark: x y z vx vy vz age life
  const sp = new Float32Array(n * 8);
  const pos = new Float32Array(n * 6), col = new Float32Array(n * 6);
  const g = new THREE.BufferGeometry();
  const aPos = new THREE.BufferAttribute(pos, 3), aCol = new THREE.BufferAttribute(col, 3);
  aPos.setUsage(THREE.DynamicDrawUsage); aCol.setUsage(THREE.DynamicDrawUsage);
  g.setAttribute('position', aPos); g.setAttribute('color', aCol);
  g.setDrawRange(0, 0);
  const mat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false });
  const mesh = new THREE.LineSegments(g, mat);
  mesh.frustumCulled = false; mesh.renderOrder = 25; mesh.visible = false; mesh.name = 'sparks';
  scene.add(mesh);
  const burst = new Float32Array(64), wait = new Float32Array(64).map(() => 2 + Math.random() * 14);
  let head = 0;
  const stats = { sparks: 0 };
  const gain = night ? 1.5 : 1.05;

  function update(dt, o = {}) {
    const cam = o.camera || ctx.camera, dts = o.paused ? 0 : Math.min(dt * (o.speed || 1), 0.1);
    const cars = ctx.cars || [];
    const wet = ctx.weatherState ? Math.max(ctx.weatherState.wet, ctx.weatherState.line) : 0;
    if (dts > 0 && cam && wet < 0.25) {
      const lens = Math.tan(cam.fov * Math.PI / 360) / 0.4;
      for (let i = 0; i < cars.length && i < 64; i++) {
        const c = cars[i];
        if (c.hidden || c.out || c.inPit || c.v < 72) { burst[i] = 0; continue; }
        if (burst[i] <= 0) {
          wait[i] -= dts;
          if (wait[i] > 0) continue;
          wait[i] = 5 + Math.random() * 16; burst[i] = 0.18 + Math.random() * 0.3;
        }
        burst[i] -= dts;
        const dx = c.x - cam.position.x, dz = c.z - cam.position.z;
        if (Math.sqrt(dx * dx + dz * dz) * lens > 150) continue;
        const fx = Math.sin(c.h), fz = Math.cos(c.h), rx = fz, rz = -fx;
        let k = Math.min(5, Math.ceil(dts * 150));
        while (k-- > 0) {
          const o8 = head * 8; head = (head + 1) % n;
          const back = 0.9 + Math.random() * 0.7, lat = (Math.random() - 0.5) * 0.5, f = 0.5 + Math.random() * 0.35, side = (Math.random() - 0.5) * 5;
          sp[o8] = c.x - fx * back + rx * lat; sp[o8 + 1] = c.y + 0.04; sp[o8 + 2] = c.z - fz * back + rz * lat;
          sp[o8 + 3] = fx * c.v * f + rx * side; sp[o8 + 4] = 0.8 + Math.random() * 3.4; sp[o8 + 5] = fz * c.v * f + rz * side;
          sp[o8 + 6] = 0; sp[o8 + 7] = 0.22 + Math.random() * 0.4;
        }
      }
    }
    let live = 0;
    const cx = cam ? cam.position.x : 0, cz = cam ? cam.position.z : 0, lensK = cam ? Math.tan(cam.fov * Math.PI / 360) / 0.4 : 1;
    for (let i = 0; i < n; i++) {
      const o8 = i * 8, life = sp[o8 + 7];
      if (life <= 0) continue;
      const age = sp[o8 + 6] + dts;
      if (age >= life) { sp[o8 + 7] = 0; continue; }
      sp[o8 + 6] = age;
      const drag = Math.exp(-dts * 2.4);
      sp[o8 + 3] *= drag; sp[o8 + 5] *= drag; sp[o8 + 4] -= 9.8 * dts;
      sp[o8] += sp[o8 + 3] * dts; sp[o8 + 1] += sp[o8 + 4] * dts; sp[o8 + 2] += sp[o8 + 5] * dts;
      // far from the lens a whole burst lands on a few pixels: dim it there so it does not bloom into a white ball
      const ex = sp[o8] - cx, ez = sp[o8 + 2] - cz, far = Math.sqrt(ex * ex + ez * ez) * lensK;
      const q = live * 6, u = age / life, tl = 0.016, b = (1 - u) * (1 - u) * gain * Math.min(1, 28 / Math.max(far, 1));
      pos[q] = sp[o8]; pos[q + 1] = sp[o8 + 1]; pos[q + 2] = sp[o8 + 2];
      pos[q + 3] = sp[o8] - sp[o8 + 3] * tl; pos[q + 4] = sp[o8 + 1] - sp[o8 + 4] * tl; pos[q + 5] = sp[o8 + 2] - sp[o8 + 5] * tl;
      col[q] = b; col[q + 1] = b * (0.74 - 0.36 * u); col[q + 2] = b * (0.36 - 0.3 * u);
      col[q + 3] = b * 0.25; col[q + 4] = b * 0.12; col[q + 5] = b * 0.03;
      live++;
    }
    stats.sparks = live;
    mesh.visible = live > 0;
    g.setDrawRange(0, live * 2);
    if (live) { aPos.needsUpdate = true; aCol.needsUpdate = true; }
  }
  return { update, stats, dispose() { scene.remove(mesh); g.dispose(); mat.dispose(); } };
}

export default { createSparks };
