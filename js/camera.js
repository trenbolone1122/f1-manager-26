// F1 26: cameras. Owner: gameplay_engineer.
// createCameraRig(camera, { path }) -> rig. Modes: chase (default), far, tcam, cockpit. Extras: look back, grid intro pan,
// trackside TV camera for the finish, slow orbit behind the results screen.
import * as THREE from 'three';

export const CAMERAS = [
  { id: 'chase', label: 'Chase' },
  { id: 'far', label: 'Far chase' },
  { id: 'tcam', label: 'T-cam' },
  { id: 'cockpit', label: 'Cockpit' },
];
const IDS = CAMERAS.map(c => c.id);
const CHASE = {
  chase: { dist: 5.9, height: 1.62, look: 7.5, lookH: 0.78, fov: 58, lag: 9.5 },
  far: { dist: 9.2, height: 2.75, look: 9, lookH: 0.7, fov: 54, lag: 7.5 },
};
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const wrap = a => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
const smooth = u => u * u * (3 - 2 * u);

export function createCameraRig(camera, { path }) {
  const pos = new THREE.Vector3(), look = new THREE.Vector3(), tmpV = new THREE.Vector3(), tmpQ = new THREE.Quaternion(), tmpS = new THREE.Vector3();
  const fromP = new THREE.Vector3(), fromQ = new THREE.Quaternion();
  const m4 = new THREE.Matrix4(), UP = new THREE.Vector3(0, 1, 0);
  const tA = {}, tB = {};
  let mode = 'chase', camH = 0, camSlope = 0, fov = 58, first = true, shakeT = 0;
  let intro = null, tv = null, orbitT = 0, blendT = 0;
  // T-cam framing: the crown of the driver's helmet (Hamilton carries the Perplexity lockup there) has to sit above the
  // HUD panel at the bottom of the screen. `clear.bottom` is the top edge of that panel and `clear.horizon` the highest
  // the horizon may go, both as fractions of the view height. The lens is shifted down first; if that alone would push
  // the horizon too high the field of view opens up as well.
  let clear = null, shiftS = 0, focalS = 0, viewOn = false;
  const crown = new THREE.Vector3();
  const rig = {
    get mode() { return mode; },
    setMode(id) { if (IDS.includes(id)) { if (id !== mode) { mode = id; first = true; } } return mode; },
    next() { mode = IDS[(IDS.indexOf(mode) + 1) % IDS.length]; first = true; return mode; },
    snap() { first = true; },
    setHudClear(bottom, horizon) { clear = bottom > 0 && bottom < 1 ? { bottom, horizon: horizon || 0.16 } : null; },
    get framing() { return { shift: shiftS, fov: camera.fov, on: viewOn }; },
    // grid intro: sweep down the grid from the front row to the player's car, then settle behind it
    startIntro(duration, playerSlot, poleSlot) { intro = { t: 0, dur: Math.max(0.5, duration), sP: playerSlot.s, dP: playerSlot.d, s0: poleSlot.s + 26 }; first = true; },
    stopIntro() { if (intro) { intro = null; first = true; } },
    get introActive() { return !!intro; },
    setTV(on) { if (on && !tv) tv = { s: null, x: 0, y: 0, z: 0, fov: 30 }; else if (!on && tv) { tv = null; first = true; } },
    get tvActive() { return !!tv; },
    // t = { x, y, z, h, slope, speed, car } (car = Car from js/car.js, for onboard anchors); o = { lookBack, orbit }
    update(dt, t, o = {}) {
      const speed = t.speed || 0;
      camera.up.set(0, 1, 0);
      const framed = clear && mode !== 'cockpit' && !o.lookBack && !o.orbit && !tv && !(intro && intro.t + dt < intro.dur) && (mode !== 'tcam' || (t.car && t.car.anchors && t.car.anchors.tcam));
      if (!framed) { if (viewOn) { camera.clearViewOffset(); viewOn = false; } shiftS = 0; focalS = 0; }
      if (o.orbit) return orbit(dt, t);
      orbitT = 0;
      if (tv) return tvCam(dt, t);
      if (intro) {
        intro.t += dt;
        const u = intro.t / intro.dur;
        if (u >= 1) { intro = null; blendT = 0; }
        else return introCam(u, t);
      }
      const onboard = mode === 'tcam' || mode === 'cockpit';
      let targetFov;
      if (onboard) {
        const a = t.car && t.car.anchors && t.car.anchors[mode];
        if (a) {
          a.updateWorldMatrix(true, false);
          a.matrixWorld.decompose(pos, tmpQ, tmpS);
          if (o.lookBack) { tmpQ.multiply(new THREE.Quaternion().setFromAxisAngle(UP, Math.PI)); pos.y += mode === 'cockpit' ? 0.5 : 0.12; }
          camera.position.copy(pos); camera.quaternion.copy(tmpQ);
          targetFov = (a.userData.fov || 64) + clamp(speed / 95, 0, 1) * (mode === 'cockpit' ? 6 : 8);
        } else { onboardFallback(t, o.lookBack); targetFov = 66; }
        if (camera.near !== 0.08) { camera.near = 0.08; camera.updateProjectionMatrix(); }
      } else {
        const c = CHASE[mode] || CHASE.chase;
        if (first) { camH = t.h; camSlope = t.slope || 0; }
        // the camera heading trails the car a little, so the car visibly rotates into a corner
        camH += wrap(t.h - camH) * (1 - Math.exp(-c.lag * dt));
        if (Math.abs(wrap(t.h - camH)) > 0.6) camH = t.h - Math.sign(wrap(t.h - camH)) * 0.6;
        camSlope += ((t.slope || 0) - camSlope) * (1 - Math.exp(-5 * dt));
        const sgn = o.lookBack ? -1 : 1;
        const fx = Math.sin(camH) * sgn, fz = Math.cos(camH) * sgn;
        const pull = clamp(speed / 95, 0, 1);
        const dist = c.dist * (o.lookBack ? 0.95 : 1) - pull * 0.35, hgt = c.height;
        pos.set(t.x - fx * dist, t.y + hgt - camSlope * dist * sgn, t.z - fz * dist);
        // keep the camera above the road behind the car (crests)
        const ground = groundAt(pos.x, pos.z, t.s);
        if (ground != null && pos.y < ground + 0.7) pos.y = ground + 0.7;
        const cx = Math.sin(t.h) * sgn, cz = Math.cos(t.h) * sgn;
        look.set(t.x + cx * c.look, t.y + c.lookH + camSlope * c.look * sgn, t.z + cz * c.look);
        // a little road shake at speed
        shakeT += dt * (18 + speed * 0.5);
        const sh = (o.shake || 0) * 0.02 + pull * pull * 0.006;
        pos.y += Math.sin(shakeT * 1.7) * sh; pos.x += Math.sin(shakeT * 1.3 + 1) * sh * 0.6;
        camera.position.copy(pos); camera.lookAt(look);
        targetFov = c.fov + pull * 15 + (o.boost ? 3 : 0);
        if (camera.near !== 0.3) { camera.near = 0.3; camera.updateProjectionMatrix(); }
      }
      // after the intro, ease from its last pose
      if (blendT < 1 && rig._hasFrom) {
        blendT = Math.min(1, blendT + dt / 0.9);
        const k = smooth(blendT);
        camera.position.lerpVectors(fromP, camera.position, k);
        tmpQ.copy(camera.quaternion); camera.quaternion.copy(fromQ).slerp(tmpQ, k);
        if (blendT >= 1) rig._hasFrom = false;
      }
      fov = first ? targetFov : fov + (targetFov - fov) * (1 - Math.exp(-4 * dt));
      const jump = first && !(blendT < 1 && rig._hasFrom);
      if (!framed) setFov(fov);
      else if (mode === 'tcam') frameCrown(t.car, dt, jump);
      else frameChase(CHASE[mode] || CHASE.chase, dt, jump);
      first = false;
    },
  };

  // on narrow portrait screens widen the vertical field so the track ahead stays readable
  const adjFov = f => { const a = camera.aspect; return a < 1 ? f + (1 - a) * 28 : f; };
  function setFov(f) {
    const adj = adjFov(f);
    if (Math.abs(camera.fov - adj) > 0.05) { camera.fov = adj; camera.updateProjectionMatrix(); }
  }
  function frameCrown(car, dt, jump) {
    // rear edge of the lockup on the crown, in helmet coordinates (the stack runs rearwards from the apex)
    const helmet = car.helmet && car.helmet();
    if (helmet) { helmet.updateWorldMatrix(true, false); crown.set(0, 0.122, -0.074).applyMatrix4(helmet.matrixWorld); }
    else { car.group.updateWorldMatrix(true, false); crown.set(0, 0.822, 0.046).applyMatrix4(car.group.matrixWorld); }
    camera.updateMatrixWorld(true);
    crown.applyMatrix4(camera.matrixWorldInverse);
    const a = car.anchors.tcam, tanP = Math.tan(clamp(-a.rotation.x, 0, 1.2));     // horizon above the optical axis
    const tanL = crown.z < -0.02 ? clamp(-crown.y / -crown.z, 0, 3) : 0.5;          // crown below the optical axis
    const portrait = camera.aspect < 1;
    const f0 = 0.5 / Math.tan(adjFov(fov) * Math.PI / 360);                         // focal length in view heights
    const yL = clear.bottom, fMin = 0.5 / Math.tan((portrait ? 112 : 80) * Math.PI / 360);
    let f = f0, shift = 0;
    if (0.5 + f0 * tanL > yL) {
      f = clamp((yL - clear.horizon) / (tanL + tanP), fMin, f0);
      shift = clamp(0.5 - (yL - f * tanL), 0, 0.34);
    }
    applyView(f, shift, dt, jump);
  }
  // Chase cameras: where the HUD panel sits high (phones with touch controls) the picture moves up so the rear wheels
  // of the player's car stay above it. Worked out from the camera geometry, not the live pose, so it does not wobble.
  function frameChase(c, dt, jump) {
    const f = 0.5 / Math.tan(adjFov(fov) * Math.PI / 360);
    const tanW = Math.tan(Math.atan(c.height / (c.dist - 0.35 - 1.9)) - Math.atan((c.height - c.lookH) / (c.dist + c.look)));
    applyView(f, clamp(0.5 + f * tanW - clear.bottom, 0, 0.2), dt, jump, true);
  }
  function applyView(f, shift, dt, jump, direct) {
    const k = jump ? 1 : 1 - Math.exp(-7 * dt);
    shiftS += (shift - shiftS) * k; focalS = focalS > 0 && !direct ? focalS + (f - focalS) * k : f;
    const deg = Math.atan(0.5 / focalS) * 360 / Math.PI;
    if (shiftS < 0.0005 && shift === 0) {                                           // nothing to move: plain projection
      if (viewOn) { camera.clearViewOffset(); viewOn = false; }
      shiftS = 0;
      if (Math.abs(camera.fov - deg) > 0.03) { camera.fov = deg; camera.updateProjectionMatrix(); }
      return;
    }
    const v = camera.view;
    if (!viewOn || Math.abs(camera.fov - deg) > 0.03 || !v || Math.abs(v.offsetY - shiftS) > 0.0004 || Math.abs(v.fullWidth - camera.aspect) > 1e-4) {
      camera.fov = deg;
      camera.setViewOffset(camera.aspect, 1, 0, shiftS, camera.aspect, 1);          // also refreshes the projection
      viewOn = true;
    }
  }
  function groundAt(x, z, hintS) {
    if (!path || hintS == null) return null;
    const pr = path.project(x, z, hintS);
    return path.at(pr.s, tA).y;
  }
  function onboardFallback(t, back) {
    const fx = Math.sin(t.h), fz = Math.cos(t.h), sg = back ? -1 : 1;
    camera.position.set(t.x - fx * 0.3, t.y + 1.15, t.z - fz * 0.3);
    look.set(t.x + fx * 20 * sg, t.y + 0.6, t.z + fz * 20 * sg); camera.lookAt(look);
  }
  function introCam(u, t) {
    // stage 1 (0..0.72): travel back along the grid on the outside of the pole side, low, looking at the cars
    // stage 2: swing in behind the player's car (the chase camera takes over with a blend)
    const a = Math.min(1, u / 0.72), e = smooth(a);
    const s = intro.s0 + (intro.sP - 9 - intro.s0) * e;
    const side = intro.dP >= 0 ? -1 : 1;
    const p = path.at(s, tA);
    const lat = side * (p.halfW + 1.5) * (1 - 0.75 * smooth(clamp((u - 0.5) / 0.5, 0, 1))) + intro.dP * smooth(clamp((u - 0.5) / 0.5, 0, 1));
    const hgt = 4.6 - 2.6 * e;
    camera.position.set(p.x + p.nx * lat, p.y + hgt, p.z + p.nz * lat);
    const ls = s + (u < 0.72 ? -16 + 34 * e : 18), q = path.at(ls, tB);
    const ld = intro.dP * e * 0.6;
    look.set(q.x + q.nx * ld, q.y + 0.7, q.z + q.nz * ld);
    camera.lookAt(look);
    fromP.copy(camera.position); fromQ.copy(camera.quaternion); rig._hasFrom = true; blendT = 0;
    if (camera.near !== 0.3) { camera.near = 0.3; camera.updateProjectionMatrix(); }
    fov = 46 + 10 * e; setFov(fov); first = true;
  }
  function tvCam(dt, t) {
    // trackside positions every 280 m; cut to the next one once the car has gone past
    const SPAN = 280;
    const slot = Math.floor(((t.s || 0) + 70) / SPAN);
    if (tv.slot !== slot) {
      tv.slot = slot;
      const s = slot * SPAN + 150;
      const p = path.at(s, tA), e = path.edge ? path.edge(s) : null;
      const side = (slot % 2 === 0) ? 1 : -1;
      const wall = e ? (side > 0 ? e.wallL : e.wallR) : p.halfW + 6;
      const off = side * (Math.min(wall, p.halfW + 14) - 0.6);
      tv.x = p.x + p.nx * off; tv.z = p.z + p.nz * off; tv.y = p.y + 5.2;
      tv.fov = 0;
    }
    camera.position.set(tv.x, tv.y, tv.z);
    look.set(t.x, t.y + 0.6, t.z);
    camera.lookAt(look);
    const d = camera.position.distanceTo(look);
    const want = clamp(2 * Math.atan(7.5 / Math.max(d, 4)) * 180 / Math.PI, 9, 52);     // keep the car a steady size
    tv.fov = tv.fov ? tv.fov + (want - tv.fov) * (1 - Math.exp(-3 * dt)) : want;
    if (camera.near !== 0.5) { camera.near = 0.5; camera.updateProjectionMatrix(); }
    fov = tv.fov; if (Math.abs(camera.fov - fov) > 0.05) { camera.fov = fov; camera.updateProjectionMatrix(); }
    first = true;
  }
  function orbit(dt, t) {
    orbitT += dt;
    const a = t.h + Math.PI * 0.8 + orbitT * 0.12, r = 7.2;
    camera.position.set(t.x + Math.sin(a) * r, t.y + 1.7, t.z + Math.cos(a) * r);
    look.set(t.x, t.y + 0.55, t.z); camera.lookAt(look);
    if (camera.near !== 0.3) { camera.near = 0.3; camera.updateProjectionMatrix(); }
    fov = 42; setFov(fov); first = true;
  }
  return rig;
}
