// F1 26 racing line on the road (Racing line assist: Off / Corners / Full). Owner: f1_mobile_engineer.
// A flat ribbon along the session's racing line for about 250 m ahead of the player. Its colour says what to do:
// green = flat out is fine, amber = lift or brake soon, red = brake now. "Corners" shows it only from the braking
// zone to the exit of each corner, "Full" all the way round.
//
//   const rl = createRaceLine({ path });         scene.add(rl.mesh)
//   rl.update(S, body, mode, show)                every rendered frame; S = session (S.line, S.profile, S.perf)
//   rl.dispose()
//
// Conventions (CONTRACT.md): d > 0 = left of the centreline, lateral unit vector (nx, nz) from path.at().
import * as THREE from 'three';
import { brakeDecelAt } from './physics.js';

const N = 64, STEP = 4, LEAD = 8, HALF = 0.55, LIFT = 0.035;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const GREEN = [0.10, 0.92, 0.36], AMBER = [1.0, 0.72, 0.08], RED = [1.0, 0.13, 0.10];

/** How hard the car has to slow, 0..1 of what the brakes can do, to reach speed vT in dist metres from speed u. */
export function brakeNeed(u, vT, dist, cap) {
  if (u <= vT) return 0;
  return clamp((u * u - vT * vT) / (2 * Math.max(dist, 2)) / Math.max(cap, 4), 0, 1.5);
}
/** Colour for a braking need: green below 0.22, amber by 0.55, red from 0.9. Writes r, g, b into out at index o. */
export function needColour(need, out, o) {
  let a, b, t;
  if (need <= 0.22) { a = GREEN; b = GREEN; t = 0; }
  else if (need <= 0.55) { a = GREEN; b = AMBER; t = (need - 0.22) / 0.33; }
  else { a = AMBER; b = RED; t = clamp((need - 0.55) / 0.35, 0, 1); }
  out[o] = a[0] + (b[0] - a[0]) * t; out[o + 1] = a[1] + (b[1] - a[1]) * t; out[o + 2] = a[2] + (b[2] - a[2]) * t;
  return out;
}
/** Per-node share 0..1 of "this is a corner" (braking zone, the corner itself and its exit), for the Corners mode. */
export function cornerMask(line, profile) {
  const n = line.n, ds = line.ds, m = new Float32Array(n), top = profile.vmax * 0.965;
  for (let i = 0; i < n; i++) m[i] = profile.phase[i] === -1 || profile.v[i] < top * 0.9 || Math.abs(line.k[i]) > 0.006 ? 1 : 0;
  // widen by about 40 m before and 25 m after, then soften the ends
  const pre = Math.max(1, Math.round(40 / ds)), post = Math.max(1, Math.round(25 / ds)), w = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    if (!m[i]) continue;
    for (let j = -pre; j <= post; j++) w[((i + j) % n + n) % n] = 1;
  }
  const r = Math.max(1, Math.round(16 / ds)), out = new Float32Array(n);
  for (let i = 0; i < n; i++) { let s = 0; for (let j = -r; j <= r; j++) s += w[((i + j) % n + n) % n]; out[i] = s / (2 * r + 1); }
  return out;
}

export function createRaceLine({ path }) {
  const pos = new Float32Array((N + 1) * 2 * 3), col = new Float32Array((N + 1) * 2 * 4), idx = [];
  for (let i = 0; i < N; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  const geo = new THREE.BufferGeometry();
  const pAttr = new THREE.BufferAttribute(pos, 3), cAttr = new THREE.BufferAttribute(col, 4);
  pAttr.setUsage(THREE.DynamicDrawUsage); cAttr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', pAttr); geo.setAttribute('color', cAttr); geo.setIndex(idx);
  const mat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.72, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6, toneMapped: false, fog: true });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'raceLine'; mesh.frustumCulled = false; mesh.renderOrder = 2; mesh.visible = false; mesh.matrixAutoUpdate = false;

  let maskFor = null, mask = null, fade = 0;
  const a = {}, rgb = [0, 0, 0];
  return {
    mesh,
    /** mode: 'off' | 'corners' | 'full'. show = false hides it (pit lane, results, replays). */
    update(S, body, mode, show) {
      const line = S && S.line, prof = S && S.profile;
      if (!line || !prof || !body || mode === 'off' || !mode || show === false) { mesh.visible = false; fade = 0; return; }
      if (maskFor !== prof) { maskFor = prof; mask = cornerMask(line, prof); }
      const u = Math.max(0, body.v || 0), L = path.length, perf = S.perf || prof.perf;
      const cap = brakeDecelAt(Math.max(u, 20), perf, 0) * 0.86;
      const s0 = Math.floor((body.s + LEAD) / STEP) * STEP, off = body.s + LEAD - s0;     // nodes sit still on the road
      const full = mode === 'full';
      let any = 0;
      for (let i = 0; i <= N; i++) {
        const s = s0 + i * STEP, dist = i * STEP - off + LEAD;
        const p = path.at(s, a), d = line.at(s, 'd');
        const cx = p.x + d * p.nx, cz = p.z + d * p.nz, y = p.y + LIFT;
        const o = i * 6;
        pos[o] = cx + HALF * p.nx; pos[o + 1] = y; pos[o + 2] = cz + HALF * p.nz;
        pos[o + 3] = cx - HALF * p.nx; pos[o + 4] = y; pos[o + 5] = cz - HALF * p.nz;
        const need = brakeNeed(u, prof.at(s) * 0.97, dist, cap);
        needColour(need, rgb, 0);
        const ends = clamp((i * STEP - off) / 14, 0, 1) * clamp((N - i) / 10, 0, 1);       // fade in ahead of the nose, out in the distance
        const ni = Math.round((((s % L) + L) % L) / line.ds) % line.n;
        const al = ends * (full ? 1 : Math.max(mask[ni], need > 0.22 ? 1 : 0));
        any = Math.max(any, al);
        const c = i * 8;
        col[c] = col[c + 4] = rgb[0]; col[c + 1] = col[c + 5] = rgb[1]; col[c + 2] = col[c + 6] = rgb[2]; col[c + 3] = col[c + 7] = al;
      }
      pAttr.needsUpdate = true; cAttr.needsUpdate = true;
      mesh.visible = any > 0.01;
    },
    dispose() { geo.dispose(); mat.dispose(); if (mesh.parent) mesh.parent.remove(mesh); },
  };
}
