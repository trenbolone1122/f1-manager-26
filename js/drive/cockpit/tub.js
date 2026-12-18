// Cockpit tub liner, chassis top leg closure, moulded seat, FIA headrest surround,
// sidewall safety/telemetry/hydration equipment, printed decals, and live side mirrors.
// Contract: buildTub({ mats, labels, quality, team, car, renderer, mirrorSize })
//   -> { group, tris, update(dt, state), setView(name), renderMirrors(renderer, scene, camera, car), dispose() }
import * as THREE from 'three';
import { loadGLB, loadTextureAsync } from '../perf/loaders.js';
import { TIERS } from '../perf/gpu.js';
import { createMirrorMount } from './mirror-mount.js';

const TUB_URL = new URL('../../../assets/models/parts/cockpit.glb', import.meta.url).href;
const TUB_ATLAS_URL = new URL('../../../assets/textures/controls/tub_print.png', import.meta.url).href;
const L_WORLD = 0;

// Legacy per-decal node fallback (kept compatible with older cockpit.glb builds)
const DECAL_KEY = {
  Decal_E: 'decal-e',
  Decal_E_Top: 'decal-e',
  Decal_N: 'decal-n',
  Decal_HV: 'decal-hv',
  Decal_FIA: 'mark-fia',
  Decal_Team: 'mark-team',
};

let cachedTemplate = null;
let cachedPromise = null;
let cachedAtlasTex = null;

function loadTubTemplate() {
  if (cachedTemplate) return Promise.resolve(cachedTemplate);
  if (!cachedPromise) {
    cachedPromise = loadGLB(TUB_URL).then((gltf) => {
      cachedTemplate = gltf.scene;
      return cachedTemplate;
    }).catch(err => {
      cachedPromise = null;
      throw err;
    });
  }
  return cachedPromise;
}

async function getTubAtlasTexture(anisotropy = 8, renderer = null) {
  const tex = await loadTextureAsync(TUB_ATLAS_URL, {
    renderer,
    srgb: true,
    flipY: false, // glTF / Blender UV0 already maps v=0 at top, matching PNG row 0
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
    anisotropy: Math.max(1, anisotropy | 0),
  });
  cachedAtlasTex = tex;
  return tex;
}

function remapDecalUV(geom, rect) {
  const uv = geom.getAttribute('uv');
  if (!uv || !rect) return;
  const [u0, v0, u1, v1] = rect;
  const du = u1 - u0;
  const dv = v1 - v0;
  for (let i = 0; i < uv.count; i++) {
    const u = Math.max(0, Math.min(1, uv.getX(i)));
    const v = 1 - Math.max(0, Math.min(1, uv.getY(i)));
    uv.setXY(i, u0 + u * du, v0 + v * dv);
  }
  uv.needsUpdate = true;
}

function countTriangles(root) {
  let tris = 0;
  root.traverse(o => {
    if (!o.isMesh || !o.geometry) return;
    const g = o.geometry;
    tris += g.index ? g.index.count / 3 : (g.attributes.position ? g.attributes.position.count / 3 : 0);
  });
  return Math.round(tris);
}

/**
 * Inspect a mirror glass mesh's local vertex positions & UVs to determine:
 *  - physical aspect ratio (width / height)
 *  - whether UV.y needs vertical inversion for WebGLRenderTarget (v=0 bottom vs glTF v=0 top)
 *  - whether UV.x needs horizontal mirroring so outer track objects appear on the outer glass edge
 */
function inspectMirrorQuad(mesh, sideSign) {
  const info = { aspect: 4, flipV: true, flipU: true };
  const geom = mesh && mesh.geometry;
  if (!geom) return info;
  const pos = geom.getAttribute('position');
  const uv = geom.getAttribute('uv');
  if (!pos || pos.count < 3) return info;

  let minX = Infinity, maxX = -Infinity;
  let minY = Infinity, maxY = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  const hPhys = Math.max(0.01, maxY - minY);
  const wPhys = Math.max(0.02, Math.hypot(maxX - minX, maxZ - minZ));
  info.aspect = Math.max(1.8, Math.min(4.2, wPhys / hPhys));

  if (!uv || uv.count < 3) return info;

  const yMid = 0.5 * (minY + maxY);
  let vTopSum = 0, vTopN = 0, vBotSum = 0, vBotN = 0;
  const xMid = 0.5 * (minX + maxX);
  let uPlusXSum = 0, uPlusXN = 0, uMinusXSum = 0, uMinusXN = 0;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i);
    const u = uv.getX(i), v = uv.getY(i);
    if (y >= yMid) { vTopSum += v; vTopN++; } else { vBotSum += v; vBotN++; }
    if (x >= xMid) { uPlusXSum += u; uPlusXN++; } else { uMinusXSum += u; uMinusXN++; }
  }
  if (vTopN > 0 && vBotN > 0) {
    // WebGLRenderTarget has v=1 at top (sky) and v=0 at bottom (road).
    // If top vertices carry smaller v (standard glTF v=0 at top), flip V!
    info.flipV = (vTopSum / vTopN) < (vBotSum / vBotN);
  }
  if (uPlusXN > 0 && uMinusXN > 0) {
    // Looking rearward along -Z with up=+Y, camera +X_cam (RT u=1) points toward +X_car (car left).
    // In a real mirror, +X_car scenery must appear on the +X_car side of the glass:
    // if +X_car glass vertices have u < u(-X_car), invert U (u_rt = 1 - u_mesh).
    void sideSign;
    info.flipU = (uPlusXSum / uPlusXN) < (uMinusXSum / uMinusXN);
  }
  return info;
}

const MIRROR_VERT = /* glsl */ `
varying vec2 vMirrorUv;
void main() {
  vMirrorUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const MIRROR_FRAG = /* glsl */ `
uniform sampler2D tMirror;
uniform vec2 uFlip;
uniform vec3 uTint;
varying vec2 vMirrorUv;
void main() {
  vec2 uv = vec2(
    uFlip.x > 0.5 ? 1.0 - vMirrorUv.x : vMirrorUv.x,
    uFlip.y > 0.5 ? 1.0 - vMirrorUv.y : vMirrorUv.y
  );
  // Keep the fine lines of the car and track on the slanted glass without
  // point-sampling the full resolution rear pass into the smaller screen quad.
  vec3 col = texture2D(tMirror, uv, -0.25).rgb * uTint;
  vec2 e = min(uv, 1.0 - uv);
  float edge = smoothstep(0.0, 0.035, min(e.x * 4.0, e.y));
  col *= mix(0.84, 1.0, edge);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// Full resolution comes from the GPU tier, not the three-way legacy quality
// used for body materials. Budget pressure reduces fill rate, never cadence.
const MIRROR_FAR = { phone: 0, low: 110, med: 140, high: 150, ultra: 150 };
const MIRROR_VFOV = 15.5;
function mirrorPreset(q, budget, size = TIERS[q].cockpitMirror.size) {
  const w = Math.round(size * [1, 0.8125, 0.6875][budget] / 4) * 4;
  return { w, h: w / 4, far: MIRROR_FAR[q] - budget * 10 };
}

export function createMirrorRig(mirrorSize, quality, rendererHint) {
  if (mirrorSize < 0) return null;

  // Both Drive and Watch pass 'high' for Ultra at first construction.
  let curQuality = mirrorSize === 0 ? 'phone'
    : mirrorSize === TIERS.ultra.cockpitMirror.size ? 'ultra'
    : TIERS[quality] ? quality : 'high';
  let desiredWidth = mirrorSize ?? TIERS[curQuality].cockpitMirror.size;
  let curBudget = 0;
  let preset = mirrorPreset(curQuality, curBudget, desiredWidth);
  const LOG_CAP = 360;
  const mount = createMirrorMount();

  const sides = [
    {
      name: 'MirrorGlass_L', sign: 1, mesh: null, origMat: null,
      rt: null, mat: null, cam: null, quad: null, w: preset.w, h: preset.h,
      hasRendered: false, liveActive: false, rtType: 'none', fboChecked: false, needsResize: false,
      frameRing: new Int32Array(LOG_CAP), redrawCount: 0, lastFrame: -1,
    },
    {
      name: 'MirrorGlass_R', sign: -1, mesh: null, origMat: null,
      rt: null, mat: null, cam: null, quad: null, w: preset.w, h: preset.h,
      hasRendered: false, liveActive: false, rtType: 'none', fboChecked: false, needsResize: false,
      frameRing: new Int32Array(LOG_CAP), redrawCount: 0, lastFrame: -1,
    },
  ];

  const worldPos = new THREE.Vector3();
  const worldQuat = new THREE.Quaternion();
  const fwd = new THREE.Vector3();
  const outward = new THREE.Vector3();
  const up = new THREE.Vector3();
  const target = new THREE.Vector3();
  const box = new THREE.Box3();
  const localCenter = new THREE.Vector3();
  const prevViewport = new THREE.Vector4();
  const prevScissor = new THREE.Vector4();
  const skippedHidden = [];

  let boundCar = null;
  let bound = false;
  let failed = false;
  let fallbackReason = !desiredWidth ? 'disabled' : null;
  let renderCount = 0;
  let staleFrames = 0;
  let liveTicks = 0;
  let renderedWhileLive = false;
  let curView = 'chase';
  let offCount = 0;
  const transitions = [];

  function recordTransition(toLive, reason) {
    if (transitions.length < 64) {
      transitions.push({ liveTick: liveTicks, renderCount, toLive, reason: reason || '', view: curView, quality: curQuality, budget: curBudget });
    }
    if (!toLive && curView === 'cockpit' && liveTicks > 5) offCount++;
  }

  function computeSideHeight(s, p) {
    return Math.max(1, Math.round(p.w / (s.quad?.aspect || 4)));
  }

  function makeSideRT(w, h, useHalfFloat, renderer) {
    const caps = (renderer || rendererHint)?.capabilities;
    const mips = !!caps?.isWebGL2;
    const t = new THREE.WebGLRenderTarget(w, h, {
      type: useHalfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType,
      format: THREE.RGBAFormat,
      minFilter: mips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      depthBuffer: true,
      stencilBuffer: false,
      generateMipmaps: mips,
    });
    if (mips) t.texture.anisotropy = Math.max(1, Math.min(4, caps.getMaxAnisotropy?.() || 1));
    return t;
  }

  function canHalfFloat(rend) {
    const r = rend || rendererHint;
    if (!r || !r.capabilities || !r.extensions) return false;
    return r.capabilities.isWebGL2
      ? (r.extensions.has('EXT_color_buffer_float') || r.extensions.has('EXT_color_buffer_half_float'))
      : r.extensions.has('EXT_color_buffer_half_float') && r.extensions.has('OES_texture_half_float_linear');
  }

  function buildTargetAndMat(s, useHalfFloat, renderer) {
    if (s.rt) s.rt.dispose();
    if (s.mat) s.mat.dispose();
    const q = s.quad || { flipU: true, flipV: true };
    s.rt = makeSideRT(s.w, s.h, useHalfFloat, renderer);
    s.rtType = useHalfFloat ? 'HalfFloat' : 'UnsignedByte';
    s.fboChecked = false;
    s.hasRendered = false;
    s.needsResize = false;

    s.mat = new THREE.ShaderMaterial({
      uniforms: {
        tMirror: { value: s.rt.texture },
        uFlip: { value: new THREE.Vector2(q.flipU ? 1 : 0, q.flipV ? 1 : 0) },
        uTint: { value: new THREE.Color(0xe6eff6) },
      },
      vertexShader: MIRROR_VERT,
      fragmentShader: MIRROR_FRAG,
      side: THREE.DoubleSide,
      depthTest: true,
      depthWrite: true,
      toneMapped: true,
      fog: false,
      name: `cockpit-live-${s.name}`,
    });
  }

  function restoreFallback(reason) {
    const wasLive = sides.some(s => s.liveActive);
    if (reason) fallbackReason = reason;
    renderedWhileLive = false;
    for (const s of sides) {
      s.liveActive = false;
      if (s.mesh && s.origMat && s.mesh.material !== s.origMat) {
        s.mesh.material = s.origMat;
      }
    }
    if (wasLive) recordTransition(false, reason);
  }

  function ensureBound(car, rend) {
    if (failed) return false;
    if (bound && boundCar === car) return true;
    if (!car || !car.group) return false;
    // Restore previous car's mirror glass material before switching cars so old cars
    // never stay attached to a live RT or trigger a shader recompile on camera cut.
    if (bound && boundCar && boundCar !== car) {
      for (const s of sides) {
        s.liveActive = false;
        if (s.mesh && s.origMat && s.mesh.material !== s.origMat) {
          s.mesh.material = s.origMat;
        }
        s.mesh = null;
        s.origMat = null;
      }
    }
    boundCar = car;
    const useHalfFloat = canHalfFloat(rend);
    const wantRtType = useHalfFloat ? 'HalfFloat' : 'UnsignedByte';
    let foundAny = false;

    for (const s of sides) {
      const m = car.group.getObjectByName(s.name);
      if (!m || !m.isMesh) continue;

      s.quad = inspectMirrorQuad(m, s.sign);
      const h = computeSideHeight(s, preset);
      s.mesh = m;
      if (m.material && m.material !== s.mat) {
        s.origMat = m.material;
      }
      const canReuse = !!(s.rt && s.mat && s.cam && s.w === preset.w && s.h === h && s.rtType === wantRtType);
      s.w = preset.w;
      s.h = h;
      s.liveActive = false;

      if (canReuse) {
        const q = s.quad || { flipU: true, flipV: true };
        if (s.mat.uniforms && s.mat.uniforms.uFlip) {
          s.mat.uniforms.uFlip.value.set(q.flipU ? 1 : 0, q.flipV ? 1 : 0);
        }
        s.cam.aspect = s.w / s.h;
        s.cam.far = preset.far;
        s.cam.updateProjectionMatrix();
        s.hasRendered = false;
        s.needsResize = false;
      } else {
        buildTargetAndMat(s, useHalfFloat, rend);
        // ~57 degrees horizontal for the 200 x 50 mm glass. Keep the rear
        // centreline and the passing lane, and give a following car more pixels.
        s.cam = new THREE.PerspectiveCamera(MIRROR_VFOV, s.quad.aspect, 0.25, preset.far);
        s.cam.layers.set(L_WORLD);
      }
      m.visible = true;
      foundAny = true;
    }

    bound = foundAny;
    mount.bind(sides[0].mesh, sides[1].mesh);
    mount.setActive(curView === 'cockpit');
    if (!foundAny) fallbackReason = 'no-mirror-mesh';
    return foundAny;
  }

  function setView(name) {
    const next = name || 'cockpit';
    curView = next;
    staleFrames = 0;
    mount.setActive(curView === 'cockpit' && !!desiredWidth);
    if (curView !== 'cockpit') {
      // Non-cockpit views do not run live mirror passes: show environment glass cleanly.
      for (const s of sides) {
        s.liveActive = false;
        if (s.mesh && s.origMat && s.mesh.material !== s.origMat) {
          s.mesh.material = s.origMat;
        }
      }
      fallbackReason = `view:${curView}`;
    } else if (desiredWidth && !failed) {
      // Entering cockpit: if already warm from warmup or prior pass, keep live material attached with zero flash.
      for (const s of sides) {
        if (s.mesh && s.mat && s.hasRendered) {
          if (s.mesh.material !== s.mat) s.mesh.material = s.mat;
          s.liveActive = true;
        }
      }
      if (sides.some(s => s.liveActive)) fallbackReason = null;
    }
  }

  function setQuality(q) {
    const nq = TIERS[q] ? q : 'high';
    if (nq === curQuality) return;
    curQuality = nq;
    desiredWidth = TIERS[curQuality].cockpitMirror.size;
    preset = mirrorPreset(curQuality, curBudget, desiredWidth);
    mount.setActive(curView === 'cockpit' && !!desiredWidth);
    if (!desiredWidth) restoreFallback('disabled');
    for (const s of sides) s.needsResize = true;
  }

  function setBudget(level) {
    const nb = Math.max(0, Math.min(2, level | 0));
    if (nb === curBudget) return;
    curBudget = nb;
    preset = mirrorPreset(curQuality, curBudget, desiredWidth);
    for (const s of sides) s.needsResize = true;
  }

  function noteLiveTick() {
    liveTicks++;
    if (!bound || failed || !desiredWidth) return;
    if (curView === 'cockpit') {
      staleFrames++;
      if (staleFrames > 180) {
        restoreFallback('stale-timeout');
      }
    }
  }

  function render(renderer, scene, _camera, car, opts = null) {
    if (failed || !desiredWidth) return;
    // Live gameplay begins after initial setup/warmup ticks (liveTicks > 5); warmup runs with liveTicks <= 1
    const isLive = liveTicks > 5;
    // Strict cockpit-only guard during live gameplay (allow warmup precompile while liveTicks <= 5)
    if (isLive && curView !== 'cockpit') return;

    if (!renderer || !scene || !car || !car.group) {
      restoreFallback('missing-args');
      return;
    }
    const gl = renderer.getContext ? renderer.getContext() : null;
    if (gl && gl.isContextLost && gl.isContextLost()) {
      restoreFallback('context-lost');
      return;
    }
    if (!ensureBound(car, renderer)) return;

    const extBefore = opts && typeof opts.beforeRender === 'function' ? opts.beforeRender : null;
    const extAfter = opts && typeof opts.afterRender === 'function' ? opts.afterRender : null;
    const frameIndex = opts && opts.frameIndex != null ? (opts.frameIndex | 0) : null;

    const prevTarget = renderer.getRenderTarget();
    const prevCubeFace = renderer.getActiveCubeFace ? renderer.getActiveCubeFace() : 0;
    const prevMip = renderer.getActiveMipmapLevel ? renderer.getActiveMipmapLevel() : 0;
    const prevShadow = renderer.shadowMap ? renderer.shadowMap.autoUpdate : false;
    const prevAutoClear = renderer.autoClear;
    const prevXr = renderer.xr ? renderer.xr.enabled : false;
    const prevScissorTest = renderer.getScissorTest ? renderer.getScissorTest() : false;
    if (renderer.getViewport) renderer.getViewport(prevViewport);
    if (renderer.getScissor) renderer.getScissor(prevScissor);
    const prevVis = car.group.visible;

    let renderedAny = false;
    let extPrepared = false;
    try {
      if (scene.matrixWorldAutoUpdate !== false) car.group.updateWorldMatrix(true, true);
      car.group.getWorldQuaternion(worldQuat);
      // Car frame: +Z forward, +X left, +Y up.
      fwd.set(0, 0, -1).applyQuaternion(worldQuat);
      up.set(0, 1, 0).applyQuaternion(worldQuat);

      if (renderer.shadowMap) renderer.shadowMap.autoUpdate = false;
      renderer.autoClear = true;
      if (renderer.xr) renderer.xr.enabled = false;
      if (renderer.setScissorTest) renderer.setScissorTest(false);
      car.group.visible = false;

      if (extBefore) { extBefore(); extPrepared = true; }

      // Hide any scene children explicitly marked skipMirror (e.g. wet road reflection helpers / near rain)
      skippedHidden.length = 0;
      for (let k = 0; k < scene.children.length; k++) {
        const ch = scene.children[k];
        if (ch && ch.visible && ch.userData && ch.userData.skipMirror) {
          ch.visible = false;
          skippedHidden.push(ch);
        }
      }

      // Render BOTH left and right mirrors every frame inside one shared state/cull block (zero stepping).
      for (let sideIdx = 0; sideIdx < sides.length; sideIdx++) {
        const s = sides[sideIdx];
        if (!s.mesh || !s.rt || !s.cam) continue;

        // Zero-flicker RT resize when tier or reflection budget changes
        if (s.needsResize) {
          const nw = preset.w;
          const nh = computeSideHeight(s, preset);
          const nFar = preset.far;
          if (nw !== s.w || nh !== s.h) {
            const oldRt = s.rt;
            const useHf = s.rtType === 'HalfFloat';
            s.rt = makeSideRT(nw, nh, useHf, renderer);
            s.w = nw;
            s.h = nh;
            s.fboChecked = false;
            if (s.mat && s.mat.uniforms && s.mat.uniforms.tMirror) {
              s.mat.uniforms.tMirror.value = s.rt.texture;
            }
            if (oldRt) oldRt.dispose();
          }
          if (s.cam.aspect !== s.w / s.h || s.cam.far !== nFar) {
            s.cam.aspect = s.w / s.h;
            s.cam.far = nFar;
            s.cam.updateProjectionMatrix();
          }
          s.needsResize = false;
        }

        if (s.mesh.geometry) {
          if (!s.mesh.geometry.boundingBox) s.mesh.geometry.computeBoundingBox();
          box.copy(s.mesh.geometry.boundingBox).getCenter(localCenter);
          worldPos.copy(localCenter).applyMatrix4(s.mesh.matrixWorld);
        } else {
          s.mesh.getWorldPosition(worldPos);
        }
        outward.set(s.sign, 0, 0).applyQuaternion(worldQuat);

        // Eye at the glass, not an offset behind the driver. Look down ~2°
        // so the chasing car sits near mid-height rather than below the frame.
        s.cam.position.copy(worldPos);
        target.copy(s.cam.position)
          .addScaledVector(fwd, 1)
          .addScaledVector(outward, 0.21)
          .addScaledVector(up, -0.036);
        s.cam.up.copy(up);
        s.cam.lookAt(target);
        s.cam.updateMatrixWorld(true);

        s.rt.viewport.set(0, 0, s.w, s.h);
        s.rt.scissorTest = false;
        renderer.setRenderTarget(s.rt);
        if (!s.fboChecked && gl) {
          let status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
          if (status !== gl.FRAMEBUFFER_COMPLETE && s.rtType === 'HalfFloat') {
            buildTargetAndMat(s, false, renderer);
            s.rt.viewport.set(0, 0, s.w, s.h);
            s.rt.scissorTest = false;
            renderer.setRenderTarget(s.rt);
            status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
          }
          if (status !== gl.FRAMEBUFFER_COMPLETE) {
            failed = true;
            restoreFallback(`fbo-incomplete:0x${status.toString(16)}`);
            return;
          }
          s.fboChecked = true;
        }
        renderer.render(scene, s.cam);
        s.hasRendered = true;
        renderedAny = true;

        if (curView === 'cockpit' && s.mat) {
          if (s.mesh.material !== s.mat) s.mesh.material = s.mat;
          s.liveActive = true;
        }

        if (isLive) {
          const recFrame = frameIndex != null ? frameIndex : (renderCount + 1);
          s.frameRing[s.redrawCount % LOG_CAP] = recFrame;
          s.redrawCount++;
          s.lastFrame = recFrame;
        }
      }

      if (renderedAny) {
        renderCount++;
        staleFrames = 0;
        if (isLive) renderedWhileLive = true;
        if (curView === 'cockpit') fallbackReason = null;
      }
    } catch (err) {
      failed = true;
      restoreFallback(`exception:${err && err.message ? err.message : 'unknown'}`);
    } finally {
      for (let k = 0; k < skippedHidden.length; k++) skippedHidden[k].visible = true;
      skippedHidden.length = 0;
      if (extPrepared && extAfter) extAfter();
      car.group.visible = prevVis;
      if (renderer.xr) renderer.xr.enabled = prevXr;
      if (renderer.shadowMap) renderer.shadowMap.autoUpdate = prevShadow;
      renderer.autoClear = prevAutoClear;
      if (renderer.setRenderTarget.length >= 3 && prevTarget && prevTarget.isWebGLCubeRenderTarget) {
        renderer.setRenderTarget(prevTarget, prevCubeFace, prevMip);
      } else {
        renderer.setRenderTarget(prevTarget);
      }
      if (renderer.setViewport && prevViewport.z > 0 && prevViewport.w > 0) {
        renderer.setViewport(prevViewport);
      }
      if (renderer.setScissor && prevScissor.z > 0 && prevScissor.w > 0) {
        renderer.setScissor(prevScissor);
      }
      if (renderer.setScissorTest) renderer.setScissorTest(prevScissorTest);
    }
  }

  function readSideFrames(s, maxCount = LOG_CAP) {
    const n = Math.min(s.redrawCount, LOG_CAP, Math.max(0, maxCount | 0));
    const out = new Array(n);
    const start = s.redrawCount - n;
    for (let i = 0; i < n; i++) out[i] = s.frameRing[(start + i) % LOG_CAP];
    return out;
  }

  function debugInfo() {
    return {
      bound,
      failed,
      curView,
      quality: curQuality,
      budget: curBudget,
      far: preset.far,
      renderCount,
      liveTicks,
      staleFrames,
      fallbackReason,
      offCount,
      transitions: transitions.slice(),
      sides: sides.map(s => ({
        name: s.name,
        w: s.w,
        h: s.h,
        rtType: s.rtType,
        mipmaps: !!s.rt?.texture.generateMipmaps,
        anisotropy: s.rt?.texture.anisotropy ?? 1,
        verticalFov: s.cam?.fov ?? null,
        hasRendered: s.hasRendered,
        liveActive: s.liveActive,
        redrawCount: s.redrawCount,
        lastFrame: s.lastFrame,
        frames: readSideFrames(s),
        matName: s.mesh && s.mesh.material ? s.mesh.material.name : null,
        usingLive: !!(s.mesh && s.mat && s.mesh.material === s.mat),
        usingOrig: !!(s.mesh && s.origMat && s.mesh.material === s.origMat),
      })),
    };
  }

  function dispose() {
    restoreFallback('disposed');
    mount.dispose();
    for (const s of sides) {
      if (s.mat) s.mat.dispose();
      if (s.rt) s.rt.dispose();
      s.mesh = null;
      s.origMat = null;
      s.mat = null;
      s.rt = null;
      s.hasRendered = false;
      s.liveActive = false;
      s.fboChecked = false;
    }
    bound = false;
    boundCar = null;
  }

  return { render, setView, setQuality, setBudget, noteLiveTick, restoreFallback, debugInfo, dispose };
}

/**
 * Loads and mounts the cockpit tub liner, chassis top leg closure, moulded seat,
 * headrest surround, dash bulkhead, sidewall equipment, printed decals, and live side mirrors.
 */
export async function buildTub({
  mats,
  labels,
  quality = 'high',
  team = null,
  car = null,
  renderer = null,
  mirrorSize = 0,
} = {}) {
  void team;

  const tpl = await loadTubTemplate();
  const group = new THREE.Group();
  group.name = 'cockpit-tub';

  const ownedMats = [];
  const ownedGeoms = [];
  const aniso = renderer ? Math.min(16, renderer.capabilities.getMaxAnisotropy()) : 8;

  // Cockpit interior downward-normal env reflection clamp (prevents tub interior from mirroring ground tones)
  const tubDownClamp = { value: 0.0 };
  const tubDownFloor = { value: 0.05 };
  const tubClonedMats = new Map();

  function applyTubDownwardEnvClamp(mat) {
    if (!mat || (!mat.isMeshStandardMaterial && !mat.isMeshPhysicalMaterial)) return mat;
    if (mat.userData && mat.userData._tubDownClamp) return mat;
    const prevOBC = mat.onBeforeCompile;
    const prevKey = typeof mat.customProgramCacheKey === 'function' ? mat.customProgramCacheKey.bind(mat) : null;
    mat.customProgramCacheKey = () => (prevKey ? prevKey() : (mat.name || 'tub')) + '|ck-down-clamp-v1';
    mat.onBeforeCompile = (shader, rend) => {
      if (prevOBC) prevOBC(shader, rend);
      shader.uniforms.uCockpitDownClamp = tubDownClamp;
      shader.uniforms.uCockpitDownFloor = tubDownFloor;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vDownClampN;')
        .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nvDownClampN = normalize( objectNormal );');
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          '#include <common>\nuniform float uCockpitDownClamp;\nuniform float uCockpitDownFloor;\nvarying vec3 vDownClampN;'
        )
        .replace(
          '#include <lights_fragment_end>',
          `#include <lights_fragment_end>
if ( uCockpitDownClamp > 0.001 ) {
  float dcFace = gl_FrontFacing ? 1.0 : -1.0;
  float dcNy = normalize( vDownClampN ).y * dcFace;
  float dcDown = smoothstep( 0.12, -0.22, dcNy );
  float dcScale = mix( 1.0, uCockpitDownFloor, uCockpitDownClamp * dcDown );
  reflectedLight.indirectSpecular *= dcScale;
  #ifdef USE_CLEARCOAT
    clearcoatSpecularIndirect *= dcScale;
  #endif
}`
        );
    };
    mat.userData._tubDownClamp = true;
    return mat;
  }

  function ownTubMaterial(baseMat) {
    if (!baseMat || (!baseMat.isMeshStandardMaterial && !baseMat.isMeshPhysicalMaterial)) return baseMat;
    if (baseMat.userData && baseMat.userData._tubDownClamp) return baseMat;
    let cloned = tubClonedMats.get(baseMat);
    if (!cloned) {
      cloned = baseMat.clone();
      applyTubDownwardEnvClamp(cloned);
      tubClonedMats.set(baseMat, cloned);
      ownedMats.push(cloned);
    }
    return cloned;
  }

  // Fallback metallic material for uncolored metal meshes
  const brushedMetal = applyTubDownwardEnvClamp(new THREE.MeshStandardMaterial({
    color: 0xb6bec8,
    metalness: 0.88,
    roughness: 0.28,
    roughnessMap: mats && mats.metal ? mats.metal.roughnessMap || null : null,
    normalMap: mats && mats.metal ? mats.metal.normalMap || null : null,
    normalScale: new THREE.Vector2(0.35, 0.35),
    envMapIntensity: 1.05,
    name: 'tub-metal',
  }));
  ownedMats.push(brushedMetal);

  // Crisp single-draw printed motorsport decal/legend atlas (assets/textures/controls/tub_print.png)
  const tubAtlasTex = await getTubAtlasTexture(aniso, renderer);
  const tubAtlasMat = applyTubDownwardEnvClamp(new THREE.MeshStandardMaterial({
    map: tubAtlasTex,
    transparent: true,
    alphaTest: 0.06,
    depthWrite: false,
    roughness: 0.38,
    metalness: 0.04,
    envMapIntensity: 0.65,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    name: 'tub-print-decal',
  }));
  ownedMats.push(tubAtlasMat);

  // Legacy per-decal fallback material (only used if older Decal_* meshes exist)
  const decalMat = labels && labels.texture
    ? applyTubDownwardEnvClamp(new THREE.MeshStandardMaterial({
        map: labels.texture,
        transparent: true,
        alphaTest: 0.02,
        depthWrite: false,
        roughness: 0.42,
        metalness: 0.04,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
        name: 'tub-decal',
      }))
    : null;
  if (decalMat) ownedMats.push(decalMat);

  const roleMap = {
    carbon: mats && mats.carbon ? mats.carbon : null,
    carbon_matte: mats && mats.carbonMatte ? mats.carbonMatte : (mats && mats.carbon ? mats.carbon : null),
    suede: mats && mats.suede ? mats.suede : null,
    foam: mats && mats.foam ? mats.foam : null,
    plastic: mats && mats.plastic ? mats.plastic : null,
    rubber: mats && mats.rubber ? mats.rubber : null,
    belt: mats && mats.belt ? mats.belt : null,
    tub_decal: tubAtlasMat,
  };

  function resolveMaterial(srcMat, hasVCol) {
    if (!srcMat) return srcMat;
    const n = (srcMat.name || '').split('.')[0];
    if (n === 'metal') {
      return ownTubMaterial((hasVCol && mats && mats.metal) ? mats.metal : brushedMetal);
    }
    if (n === 'colour') {
      return ownTubMaterial((hasVCol && mats && mats.colour) ? mats.colour : srcMat);
    }
    return ownTubMaterial(roleMap[n] || srcMat);
  }

  const scene = tpl.clone(true);
  scene.name = 'cockpit-tub-glb';

  const proxyMeshes = [];
  const detailMeshes = [];

  scene.traverse(o => {
    if (!o.isMesh) return;

    const pName = (o.parent && o.parent.name) || '';
    const nm = o.name || '';
    const isProxy = nm === 'Tub_ExteriorProxy'
      || nm.startsWith('Tub_ExteriorProxy_')
      || pName === 'Tub_ExteriorProxy';

    // Legacy Decal_* node fallback
    const decalKey = DECAL_KEY[o.name];
    if (decalKey && decalMat && labels && labels.rect) {
      const g = o.geometry.clone();
      remapDecalUV(g, labels.rect(decalKey));
      o.geometry = g;
      ownedGeoms.push(g);
      o.material = decalMat;
      o.castShadow = false;
      o.receiveShadow = true;
      o.renderOrder = 2;
      o.userData.noCollide = true;
      detailMeshes.push(o);
      return;
    }

    const hasVCol = !!(o.geometry && o.geometry.getAttribute('color'));
    const srcMat = o.material;
    if (Array.isArray(srcMat)) {
      o.material = srcMat.map(m => resolveMaterial(m, hasVCol));
    } else {
      o.material = resolveMaterial(srcMat, hasVCol);
    }

    if (isProxy) {
      o.castShadow = false;
      o.receiveShadow = true;
      o.userData.shadow = false;
      o.userData.noCollide = true;
      o.visible = false; // starts hidden so driver collider build uses real hero tub; setView('chase') activates it
      proxyMeshes.push(o);
      return;
    }

    const matName = !Array.isArray(srcMat) && srcMat ? (srcMat.name || '').split('.')[0] : '';
    const isDecal = o.name === 'Cockpit_Decals' || matName === 'tub_decal';
    if (isDecal) {
      o.castShadow = false;
      o.receiveShadow = true;
      o.renderOrder = 2;
      o.userData.shadow = false;
      o.userData.noCollide = true;
    } else {
      const casts = nm.startsWith('Tub_SideWall') || pName.startsWith('Tub_SideWall')
        || nm.startsWith('Tub_Headrest') || pName.startsWith('Tub_Headrest')
        || nm.startsWith('Tub_Seat') || pName.startsWith('Tub_Seat')
        || nm.startsWith('Tub_DashCowl') || pName.startsWith('Tub_DashCowl')
        || nm === 'Cockpit_Headrest' || nm === 'Cockpit_Seat' || nm === 'Cockpit_Monocoque';
      o.castShadow = casts;
      o.receiveShadow = true;
    }
    detailMeshes.push(o);
  });

  group.add(scene);

  const mirrors = createMirrorRig(mirrorSize, quality, renderer);
  let detailTris = 0;
  for (let i = 0; i < detailMeshes.length; i++) detailTris += countTriangles(detailMeshes[i]);
  let proxyTris = 0;
  for (let i = 0; i < proxyMeshes.length; i++) proxyTris += countTriangles(proxyMeshes[i]);
  const tris = detailTris || countTriangles(group);
  let activeView = 'chase';

  function setView(name) {
    activeView = name || 'cockpit';
    tubDownClamp.value = activeView === 'cockpit' ? 1.0 : 0.0;
    const detail = activeView === 'cockpit' || activeView === 'tcam';
    const useProxy = !detail && proxyMeshes.length > 0;
    for (let i = 0; i < detailMeshes.length; i++) detailMeshes[i].visible = !useProxy;
    for (let i = 0; i < proxyMeshes.length; i++) proxyMeshes[i].visible = useProxy;

    // Propagate view switch to sibling cockpit modules (wheel inside drive-steer, controls, etc.)
    const root = group.parent;
    if (root) {
      root.traverse((o) => {
        if (o !== group && o.userData && typeof o.userData.setCockpitView === 'function') {
          o.userData.setCockpitView(activeView);
        }
      });
    }

    if (mirrors) mirrors.setView(activeView);
  }

  function update(_dt, _state) {
    if (mirrors) mirrors.noteLiveTick();
  }

  function renderMirrors(rend, sc, cam, targetCar, opts) {
    if (!mirrors) return;
    mirrors.render(rend, sc, cam, targetCar || car, opts);
  }

  function setQuality(q) {
    if (mirrors && mirrors.setQuality) mirrors.setQuality(q);
  }

  function setMirrorBudget(level) {
    if (mirrors && mirrors.setBudget) mirrors.setBudget(level);
  }

  function disableMirrors(reason) {
    if (mirrors && mirrors.restoreFallback) mirrors.restoreFallback(reason || 'disabled');
  }

  function mirrorDebug() {
    return mirrors ? mirrors.debugInfo() : null;
  }

  function dispose() {
    if (mirrors) mirrors.dispose();
    for (const g of ownedGeoms) g.dispose();
    for (const m of ownedMats) m.dispose();
    ownedGeoms.length = 0;
    ownedMats.length = 0;
  }

  return { group, tris, proxyTris, update, setView, setQuality, setMirrorBudget, renderMirrors, disableMirrors, mirrorDebug, dispose };
}
