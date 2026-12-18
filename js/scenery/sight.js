// Line of sight against the real scenery (boards, bridges, buildings, stands, trees): a camera position is only as good
// as what stands between it and the car. Each test draws the circuit along one sightline into a 5 by 5 pixel tile with
// everything nearer than the target painted white; a batch of tests shares one read-back.
import * as THREE from 'three';

export function createSightTester(renderer, scene, solid) {
  const MAX = 16, T = 5;
  const rt = new THREE.WebGLRenderTarget(MAX * T, T, { depthBuffer: true, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false });
  const cam = new THREE.PerspectiveCamera(1, 1, 0.7, 100);
  const white = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide, fog: false, toneMapped: false });
  const buf = new Uint8Array(MAX * T * T * 4), col = new THREE.Color(), tgt = new THREE.Vector3();
  // what a lens looks straight through: fence mesh, glows, lights, lines
  const thin = [];
  // (catch fencing is drawn as see-through mesh, but a picture taken through it is not a picture: its material says so)
  const seeThrough = m => !m || (m.depthWrite === false && !(m.userData && m.userData.sightSolid)) || m.blending === THREE.AdditiveBlending;
  const body = [];      // everything else: scenery that is switched off far from the broadcast camera still blocks a sightline
  const ground = [];    // the land, the road and its paint: left out of a test that asks what stands in the picture (noGround)
  const rest = [];      // all but the catch fence: left out of a test that asks whether the lens looks through fence (fenceOnly)
  solid.traverse(o => {
    if (o === solid) return;
    if (o.isPoints || o.isLine || o.isSprite) thin.push(o);
    else if (o.isMesh && !Array.isArray(o.material) && seeThrough(o.material)) thin.push(o);
    else {
      body.push(o);
      const ud = o.isMesh && o.material && !Array.isArray(o.material) && o.material.userData || {};
      if (ud.sightGround) ground.push(o);
      if (!ud.sightSolid && o.isMesh) rest.push(o);
    }
  });
  let disposed = false;
  // tests: [{ from: {x,y,z}, to: {x,y,z}, margin?, wide?, tall?, far?, noGround?, fenceOnly? }] -> Float32Array of the share of the sightline that is blocked (0..1)
  // far: only what stands within this many metres of the lens counts (foreground clutter); tall: height of the tile at the target
  function run(tests) {
    const out = new Float32Array(tests.length);
    if (disposed || !tests.length) return out;
    const hidden = [], thinVis = [];
    for (const ch of scene.children) if (ch !== solid && ch.visible) { hidden.push(ch); ch.visible = false; }
    for (const o of thin) { thinVis.push(o.visible); o.visible = false; }
    const shown = [];
    for (const o of body) if (!o.visible) { shown.push(o); o.visible = true; }
    let kind = 0;      // 0 everything, 1 without the ground, 2 the catch fence alone
    const setKind = k => {
      if (k === kind) return;
      if (kind === 1) for (const o of ground) o.visible = true;
      if (kind === 2) for (const o of rest) o.visible = true;
      if (k === 1) for (const o of ground) o.visible = false;
      if (k === 2) for (const o of rest) o.visible = false;
      kind = k;
    };
    const prevRT = renderer.getRenderTarget(), prevAuto = renderer.autoClear, prevShadow = renderer.shadowMap.autoUpdate, prevNeeds = renderer.shadowMap.needsUpdate;
    const prevOver = scene.overrideMaterial, prevBg = scene.background, prevAlpha = renderer.getClearAlpha();
    const prevMatrixAuto = scene.matrixWorldAutoUpdate;
    renderer.getClearColor(col);
    try {
      scene.updateMatrixWorld(true);
      scene.matrixWorldAutoUpdate = false;
      renderer.shadowMap.autoUpdate = false; renderer.shadowMap.needsUpdate = false;
      scene.overrideMaterial = white; scene.background = null;
      renderer.autoClear = false;
      rt.scissorTest = true;
      for (let b = 0; b < tests.length; b += MAX) {
        const n = Math.min(MAX, tests.length - b);
        rt.viewport.set(0, 0, MAX * T, T); rt.scissor.set(0, 0, MAX * T, T);
        renderer.setRenderTarget(rt); renderer.setClearColor(0x000000, 1); renderer.clear(true, true, false);
        for (let i = 0; i < n; i++) {
          const t = tests[b + i], dx = t.to.x - t.from.x, dy = t.to.y - t.from.y, dz = t.to.z - t.from.z, dist = Math.hypot(dx, dy, dz);
          const far = Math.min(t.far || 1e9, dist - (t.margin == null ? 2.6 : t.margin)), tall = t.tall || 0.9;
          if (far < 1.2) continue;
          cam.position.set(t.from.x, t.from.y, t.from.z); cam.up.set(0, 1, 0);
          if (Math.abs(dx) + Math.abs(dz) < 1e-3) cam.up.set(0, 0, 1);
          cam.lookAt(tgt.set(t.to.x, t.to.y, t.to.z));
          // the tile is 0.9 m tall at the target and t.wide metres across (default 0.9): five rays per row, so a wide tile samples five lanes of the track
          cam.fov = 2 * Math.atan(tall / 2 / dist) * 180 / Math.PI; cam.aspect = (t.wide || 0.9) / tall; cam.near = 0.7; cam.far = far; cam.updateProjectionMatrix(); cam.updateMatrixWorld(true);
          setKind(t.fenceOnly ? 2 : t.noGround ? 1 : 0);
          rt.viewport.set(i * T, 0, T, T); rt.scissor.set(i * T, 0, T, T);
          renderer.setRenderTarget(rt);
          renderer.render(scene, cam);
        }
        renderer.readRenderTargetPixels(rt, 0, 0, MAX * T, T, buf);
        for (let i = 0; i < n; i++) {
          let hit = 0;
          for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) if (buf[(y * MAX * T + i * T + x) * 4] > 127) hit++;
          out[b + i] = hit / (T * T);
        }
      }
    } finally {
      scene.matrixWorldAutoUpdate = prevMatrixAuto;
      scene.overrideMaterial = prevOver; scene.background = prevBg;
      renderer.setRenderTarget(prevRT); renderer.setClearColor(col, prevAlpha); renderer.autoClear = prevAuto;
      renderer.shadowMap.autoUpdate = prevShadow; renderer.shadowMap.needsUpdate = prevNeeds;
      for (const ch of hidden) ch.visible = true;
      setKind(0);
      for (const o of shown) o.visible = false;
      for (let i = 0; i < thin.length; i++) thin[i].visible = thinVis[i];
    }
    return out;
  }
  return { run, tests: 0, dispose() { disposed = true; rt.dispose(); white.dispose(); } };
}
