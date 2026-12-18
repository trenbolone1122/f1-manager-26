// Planar reflection pass for wet road surfaces (half-res linear HDR RT, mirrored camera,
// oblique near-plane clip, local road plane tracking over elevation changes).
import * as THREE from 'three';

// Wet-road planar reflections are ALWAYS enabled and ALWAYS draw every frame (interval 1) on every tier.
// Under sustained overload after all other stages + render scale have shed, budget levels 1 and 2 step down
// resolution only. Keep the reflected horizon and filter family stable.
const TIER_BUDGETS = {
  low: [
    { enabled: true, scale: 0.20, maxW: 320, maxH: 180, interval: 1, far: 180, mips: false },
    { enabled: true, scale: 0.18, maxW: 288, maxH: 162, interval: 1, far: 180, mips: false },
    { enabled: true, scale: 0.16, maxW: 256, maxH: 144, interval: 1, far: 180, mips: false },
  ],
  med: [
    { enabled: true, scale: 0.28, maxW: 480, maxH: 270, interval: 1, far: 245, mips: true  },
    { enabled: true, scale: 0.24, maxW: 400, maxH: 225, interval: 1, far: 245, mips: true  },
    { enabled: true, scale: 0.20, maxW: 320, maxH: 180, interval: 1, far: 245, mips: true  },
  ],
  high: [
    { enabled: true, scale: 0.35, maxW: 640, maxH: 360, interval: 1, far: 315, mips: true  },
    { enabled: true, scale: 0.28, maxW: 512, maxH: 288, interval: 1, far: 315, mips: true  },
    { enabled: true, scale: 0.22, maxW: 384, maxH: 216, interval: 1, far: 315, mips: true  },
  ],
};

function normQuality(q) {
  if (q === 'ultra') return 'high';
  return TIER_BUDGETS[q] ? q : 'high';
}

const BIAS_MAT = new THREE.Matrix4().set(
  0.5, 0,   0,   0.5,
  0,   0.5, 0,   0.5,
  0,   0,   0.5, 0.5,
  0,   0,   0,   1
);

const MIRROR_BLUR_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

// 5-tap bilinear separable Gaussian (~9x9 effective kernel, sigma ~1.6 texels) in linear HDR space.
// Melts un-antialiased raster stair-stepping on non-mip low-res targets (low budget 0-2, med budget 2).
const MIRROR_BLUR_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tSrc;
uniform vec2 uStep;
varying vec2 vUv;
void main() {
  vec4 c = texture2D(tSrc, vUv) * 0.22702703;
  c += (texture2D(tSrc, vUv + uStep * 1.38461538) + texture2D(tSrc, vUv - uStep * 1.38461538)) * 0.31621622;
  c += (texture2D(tSrc, vUv + uStep * 3.23076923) + texture2D(tSrc, vUv - uStep * 3.23076923)) * 0.07027027;
  gl_FragColor = c;
}
`;

export function createPlanarMirror({ renderer, track = null, quality = 'high' } = {}) {
  let curQuality = normQuality(quality);
  let curBudget = 0;
  let cfg = TIER_BUDGETS[curQuality][curBudget];

  const mirCam = new THREE.PerspectiveCamera(55, 16 / 9, 0.35, 2200);
  mirCam.layers.set(0); // L_WORLD only

  const mirrorMatrix = new THREE.Matrix4();
  const planeVec = new THREE.Vector4(0, 1, 0, 0); // (nx, ny, nz, d) where N·X + d = 0
  const previousNormal = new THREE.Vector3();

  let rt = null;
  let rtW = 0, rtH = 0, rtMips = false;
  let blurRT = null;
  let blurW = 0, blurH = 0;
  let blurScene = null, blurCam = null, blurMat = null, blurGeo = null;
  let blurUniforms = null;
  let frameN = 0;
  let hasRendered = false;
  let cachedDome = null;
  let cachedDomeScene = null;
  const skipped = [];
  const LOG_CAP = 360;
  const redrawRing = new Int32Array(LOG_CAP);
  let redrawCount = 0;
  let lastRedrawFrame = -1;
  let lastHintS = undefined;
  let lastCamPos = new THREE.Vector3(1e9, 1e9, 1e9);
  let lastCamDir = new THREE.Vector3(0, 0, -1);
  let lastPlaneError = 0;
  let lastClipBias = 0.04;

  // Timing (EMA CPU ms + optional WebGL2 GPU timer query ms)
  let emaCpuMs = 0;
  let emaGpuMs = 0;
  let gpuSamples = 0;
  let gpuExt = null;
  let gpuQueries = [];
  let gl = null;

  if (renderer) {
    gl = renderer.getContext();
    if (gl && typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext) {
      gpuExt = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    }
  }

  // Reusable scratch objects (zero per-frame GC)
  const vCamPos = new THREE.Vector3();
  const vCamFwd = new THREE.Vector3();
  const vCamUp  = new THREE.Vector3();
  const vPlanePt = new THREE.Vector3();
  const vPlaneN  = new THREE.Vector3(0, 1, 0);
  const vCamPlaneN = new THREE.Vector3(0, 1, 0);
  const vCamPlanePt = new THREE.Vector3();
  const vRefPos  = new THREE.Vector3();
  const vRefLook = new THREE.Vector3();
  const vRefUp   = new THREE.Vector3();
  const vTarget  = new THREE.Vector3();
  const vDomePos = new THREE.Vector3();
  const worldPlane = new THREE.Plane();
  const viewPlane  = new THREE.Plane();
  const clipVec    = new THREE.Vector4();
  const qCorner    = new THREE.Vector4();
  const drawSize   = new THREE.Vector2();
  const projOut    = {};
  const atOut      = {};
  // 4-station road-ribbon fit buffers (zero per-frame allocations)
  const FIT_DISTS = [0.0, 15.0, 38.0, 72.0];
  const FIT_WEIGHTS = [0.34, 0.34, 0.20, 0.12];
  const fitX = new Float64Array(4);
  const fitY = new Float64Array(4);
  const fitZ = new Float64Array(4);

  const supportsHalfFloat = !!(renderer && (
    renderer.capabilities.isWebGL2
      ? (renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float'))
      : renderer.extensions.has('EXT_color_buffer_half_float')
  ));

  function makeRT(w, h, useMips) {
    const t = new THREE.WebGLRenderTarget(w, h, {
      type: supportsHalfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType,
      format: THREE.RGBAFormat,
      minFilter: useMips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
      generateMipmaps: useMips,
    });
    t.texture.wrapS = THREE.ClampToEdgeWrapping;
    t.texture.wrapT = THREE.ClampToEdgeWrapping;
    return t;
  }

  function makeBlurScratchRT(w, h) {
    const t = new THREE.WebGLRenderTarget(w, h, {
      type: supportsHalfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
      generateMipmaps: false,
    });
    t.texture.wrapS = THREE.ClampToEdgeWrapping;
    t.texture.wrapT = THREE.ClampToEdgeWrapping;
    return t;
  }

  function ensureBlurPipeline(w, h) {
    if (!blurScene) {
      blurUniforms = {
        tSrc: { value: null },
        uStep: { value: new THREE.Vector2(1 / w, 0) },
      };
      blurMat = new THREE.ShaderMaterial({
        name: 'road-mirror-blur',
        uniforms: blurUniforms,
        vertexShader: MIRROR_BLUR_VERT,
        fragmentShader: MIRROR_BLUR_FRAG,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
        blending: THREE.NoBlending,
      });
      blurGeo = new THREE.PlaneGeometry(2, 2);
      const mesh = new THREE.Mesh(blurGeo, blurMat);
      mesh.frustumCulled = false;
      blurScene = new THREE.Scene();
      blurScene.add(mesh);
      blurCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    }
    if (!blurRT || blurW !== w || blurH !== h) {
      if (blurRT) blurRT.dispose();
      blurRT = makeBlurScratchRT(w, h);
      blurW = w;
      blurH = h;
    }
  }

  function desiredRTDims() {
    if (!cfg.enabled || !renderer) return null;
    renderer.getDrawingBufferSize(drawSize);
    const w = Math.max(192, Math.min(cfg.maxW, Math.round(drawSize.x * cfg.scale)));
    const h = Math.max(108, Math.min(cfg.maxH, Math.round(drawSize.y * cfg.scale)));
    const useMips = !!(cfg.mips && renderer.capabilities.isWebGL2);
    return { w, h, useMips };
  }

  function pollGpuQueries() {
    if (!gpuExt || !gl || !gpuQueries.length) return;
    const disjoint = gl.getParameter(gpuExt.GPU_DISJOINT_EXT);
    if (disjoint) {
      for (const q of gpuQueries) gl.deleteQuery(q);
      gpuQueries.length = 0;
      return;
    }
    while (gpuQueries.length) {
      const q = gpuQueries[0];
      const ready = gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE);
      if (!ready) break;
      const ns = gl.getQueryParameter(q, gl.QUERY_RESULT);
      gl.deleteQuery(q);
      gpuQueries.shift();
      const ms = ns / 1e6;
      if (ms > 0 && ms < 250) {
        emaGpuMs = gpuSamples === 0 ? ms : emaGpuMs * 0.85 + ms * 0.15;
        gpuSamples++;
      }
    }
  }

  // Fit local reflection plane to the visible road ribbon under and ahead of the camera so plane error stays
  // well inside the valid reflection band on Spa's steep hills, valleys (Eau Rouge / Raidillon) and crests.
  function solveRoadPlane(cam) {
    vCamPos.setFromMatrixPosition(cam.matrixWorld);
    vCamFwd.set(0, 0, -1).transformDirection(cam.matrixWorld).normalize();
    vCamUp.set(0, 1, 0).transformDirection(cam.matrixWorld).normalize();

    const path = track && track.path;
    lastPlaneError = 0;
    lastClipBias = 0.04;

    if (!path || typeof path.project !== 'function' || typeof path.at !== 'function') {
      vPlanePt.set(vCamPos.x, 0, vCamPos.z);
      vPlaneN.set(0, 1, 0);
    } else {
      const pCam = path.project(vCamPos.x, vCamPos.z, lastHintS, projOut);
      lastHintS = pCam.s;
      const pathLen = path.length || 1;
      const wrapS = (s) => ((s % pathLen) + pathLen) % pathLen;

      const a0 = path.at(pCam.s, atOut);
      const camSl = a0.slope || 0;
      const invC = 1 / Math.sqrt(1 + camSl * camSl);
      vCamPlaneN.set(-camSl * a0.tx * invC, invC, -camSl * a0.tz * invC);
      vCamPlanePt.set(a0.x, a0.y, a0.z);

      // Step along the road ribbon in the viewing direction (works identically forward and during look-back)
      const fwdDot = vCamFwd.x * a0.tx + vCamFwd.z * a0.tz;
      const dirSign = fwdDot >= -0.05 ? 1 : -1;
      // Scale look-ahead slightly by height above road (not world Y!) so cockpit hugs foreground while chase covers further ahead
      const hAbove = Math.max(0.4, Math.min(4.0, vCamPos.y - a0.y));
      const reachScale = 0.78 + 0.14 * hAbove; // ~0.91 in cockpit, ~1.08 in chase

      let cx = 0, cy = 0, cz = 0;
      for (let i = 0; i < 4; i++) {
        const s = wrapS(pCam.s + dirSign * FIT_DISTS[i] * reachScale);
        const a = path.at(s, atOut);
        fitX[i] = a.x;
        fitY[i] = a.y;
        fitZ[i] = a.z;
        const w = FIT_WEIGHTS[i];
        cx += w * a.x;
        cy += w * a.y;
        cz += w * a.z;
      }

      // Build orthonormal horizontal basis (U along chord from station 0 -> 3, V perpendicular)
      let ux = fitX[3] - fitX[0];
      let uz = fitZ[3] - fitZ[0];
      const uLen = Math.hypot(ux, uz);
      if (uLen > 1e-3) {
        ux /= uLen;
        uz /= uLen;
      } else {
        ux = a0.tx * dirSign;
        uz = a0.tz * dirSign;
      }
      const vx = -uz;
      const vz = ux;

      // Weighted 2x2 least squares for y - cy = gu * u + gv * v (regularized on gv for straight segments)
      let suu = 1e-3, suv = 0, svv = 36.0;
      let suy = 0, svy = 0;
      for (let i = 0; i < 4; i++) {
        const dx = fitX[i] - cx;
        const dy = fitY[i] - cy;
        const dz = fitZ[i] - cz;
        const u = dx * ux + dz * uz;
        const v = dx * vx + dz * vz;
        const w = FIT_WEIGHTS[i];
        suu += w * u * u;
        suv += w * u * v;
        svv += w * v * v;
        suy += w * u * dy;
        svy += w * v * dy;
      }
      const det = suu * svv - suv * suv;
      let gu = 0, gv = 0;
      if (Math.abs(det) > 1e-6) {
        gu = (svv * suy - suv * svy) / det;
        gv = (-suv * suy + suu * svy) / det;
      }
      // Clamp maximum fitted gradient to +/-0.35 (~19 deg) so extreme geometry never tilts past horizon
      const gMag = Math.hypot(gu, gv);
      if (gMag > 0.35) {
        const k = 0.35 / gMag;
        gu *= k;
        gv *= k;
      }

      vPlaneN.set(-(gu * ux + gv * vx), 1.0, -(gu * uz + gv * vz)).normalize();
      vPlanePt.set(cx, cy, cz);

      // Ensure camera remains strictly above the fitted plane without throwing away hill fit:
      // if a sharp concave bowl brings the fitted plane near the low cockpit eye, blend toward the under-camera plane just enough.
      worldPlane.setFromNormalAndCoplanarPoint(vPlaneN, vPlanePt);
      const dFit = worldPlane.distanceToPoint(vCamPos);
      if (dFit < 0.20) {
        const dCam = (vCamPos.x - vCamPlanePt.x) * vCamPlaneN.x
          + (vCamPos.y - vCamPlanePt.y) * vCamPlaneN.y
          + (vCamPos.z - vCamPlanePt.z) * vCamPlaneN.z;
        const denom = dCam - dFit;
        const blend = denom > 1e-4 ? Math.min(1.0, Math.max(0.0, (0.20 - dFit) / denom)) : 1.0;
        vPlaneN.lerp(vCamPlaneN, blend).normalize();
        vPlanePt.lerp(vCamPlanePt, blend);
      }

      // Compute max road-ribbon plane error and valley-safe oblique clip bias
      worldPlane.setFromNormalAndCoplanarPoint(vPlaneN, vPlanePt);
      let maxErr = 0;
      let minSigned = 0;
      for (let i = 0; i < 4; i++) {
        const err = vPlaneN.x * (fitX[i] - vPlanePt.x)
          + vPlaneN.y * (fitY[i] - vPlanePt.y)
          + vPlaneN.z * (fitZ[i] - vPlanePt.z);
        const ae = Math.abs(err);
        if (ae > maxErr) maxErr = ae;
        if (err < minSigned) minSigned = err;
      }
      lastPlaneError = maxErr;
      lastClipBias = Math.min(1.5, Math.max(0.02, -minSigned + 0.05));
    }

    // Final hard guard: camera strictly above reflection plane (avoid reflected camera flipping through plane)
    worldPlane.setFromNormalAndCoplanarPoint(vPlaneN, vPlanePt);
    const camHeight = worldPlane.distanceToPoint(vCamPos);
    if (camHeight < 0.10) {
      vPlanePt.addScaledVector(vPlaneN, camHeight - 0.10);
      worldPlane.setFromNormalAndCoplanarPoint(vPlaneN, vPlanePt);
    }
    // Follow the fitted tangent over metres, not frames. Blend height at the
    // eye, never the global plane constant (large coordinates magnify tilt).
    // Cuts and teleports use the new surface immediately; a paused view holds.
    const travel=lastCamPos.distanceTo(vCamPos), facing=lastCamDir.dot(vCamFwd);
    if(hasRendered && travel<12 && facing>.92) {
      previousNormal.set(planeVec.x,planeVec.y,planeVec.z);
      const before=previousNormal.dot(vCamPos)+planeVec.w;
      const now=worldPlane.distanceToPoint(vCamPos);
      const keep=Math.exp(-travel/2.8-12*Math.max(0,1-facing));
      vPlaneN.lerp(previousNormal,keep).normalize();
      const height=Math.max(.10,now+keep*Math.max(-.16,Math.min(.16,before-now)));
      vPlanePt.copy(vCamPos).addScaledVector(vPlaneN,-height);
      worldPlane.setFromNormalAndCoplanarPoint(vPlaneN,vPlanePt);
      // Re-evaluate the clip below the smoothed road, including crests.
      if(path && path.at && path.project) {
        let lowest=0;
        for(let j=0;j<4;j++) lowest=Math.min(lowest,fitX[j]*vPlaneN.x+fitY[j]*vPlaneN.y+fitZ[j]*vPlaneN.z+worldPlane.constant);
        lastClipBias=Math.min(1.5,.05-lowest);
      }
    }
    planeVec.set(worldPlane.normal.x, worldPlane.normal.y, worldPlane.normal.z, worldPlane.constant);
  }

  function applyObliqueClip(cam, clipBias = 0.0) {
    // Transform world clip plane into mirCam view space
    viewPlane.copy(worldPlane).applyMatrix4(cam.matrixWorldInverse);
    clipVec.set(viewPlane.normal.x, viewPlane.normal.y, viewPlane.normal.z, viewPlane.constant + clipBias);

    const m = cam.projectionMatrix.elements;
    qCorner.x = (Math.sign(clipVec.x) + m[8]) / m[0];
    qCorner.y = (Math.sign(clipVec.y) + m[9]) / m[5];
    qCorner.z = -1.0;
    qCorner.w = (1.0 + m[10]) / m[14];

    const denom = clipVec.dot(qCorner);
    if (Math.abs(denom) > 1e-4 && denom > 0) {
      const scale = 2.0 / denom;
      m[2]  = clipVec.x * scale;
      m[6]  = clipVec.y * scale;
      m[10] = clipVec.z * scale + 1.0;
      m[14] = clipVec.w * scale;
    }
  }

  function render(rend, scene, camera, { beforeRender = null, afterRender = null, frameIndex = null } = {}) {
    if (!cfg.enabled || !rend || !scene || !camera) return false;
    const dims = desiredRTDims();
    if (!dims) return false;

    // Zero-flicker RT hot-swap: build replacement target on demand and keep previous rt valid until render succeeds
    let target = rt;
    let oldRtToDispose = null;
    if (!target || rtW !== dims.w || rtH !== dims.h || rtMips !== dims.useMips) {
      target = makeRT(dims.w, dims.h, dims.useMips);
      oldRtToDispose = rt;
    }

    pollGpuQueries();
    camera.updateMatrixWorld();
    solveRoadPlane(camera);

    // Every visible wet-road reflection renders every frame (never skipped).
    frameN++;

    lastCamPos.copy(vCamPos);
    lastCamDir.copy(vCamFwd);

    const t0 = performance.now();

    // Reflect camera position, target, and up vector across local road plane (preserves right-handed det=+1, no winding flip)
    const distC = worldPlane.distanceToPoint(vCamPos);
    vRefPos.copy(vCamPos).addScaledVector(vPlaneN, -2 * distC);

    vTarget.copy(vCamPos).add(vCamFwd);
    const distT = worldPlane.distanceToPoint(vTarget);
    vRefLook.copy(vTarget).addScaledVector(vPlaneN, -2 * distT);

    // Reflect up direction (direction vector: subtract 2*(U·N)*N)
    const dotUN = vCamUp.dot(vPlaneN);
    vRefUp.copy(vCamUp).addScaledVector(vPlaneN, -2 * dotUN).normalize();

    mirCam.fov = camera.fov;
    mirCam.aspect = camera.aspect;
    mirCam.near = Math.max(0.25, camera.near);
    mirCam.far = Math.min(camera.far || 9000, cfg.far);
    // Guard band for rippled samples at the screen edge. The projection
    // matrix below also drives the lookup, so world alignment is unchanged.
    mirCam.zoom = camera.zoom * .924;
    mirCam.position.copy(vRefPos);
    mirCam.up.copy(vRefUp);
    mirCam.lookAt(vRefLook);
    mirCam.updateMatrixWorld(true);
    mirCam.updateProjectionMatrix();

    // Compute texture projection matrix BEFORE oblique near-plane tweak (rows 0, 1, 3 are unchanged anyway, clean & explicit)
    mirrorMatrix.copy(BIAS_MAT);
    mirrorMatrix.multiply(mirCam.projectionMatrix);
    mirrorMatrix.multiply(mirCam.matrixWorldInverse);

    // Apply valley-safe oblique near-plane clip beneath the fitted road plane so cars on Eau Rouge/Raidillon never clip
    applyObliqueClip(mirCam, lastClipBias);

    // Recenter active sky dome onto reflected camera so horizon & clouds stay exact (cached to avoid per-frame scene traversal)
    if (cachedDomeScene !== scene || !cachedDome || !cachedDome.parent) {
      cachedDomeScene = scene;
      cachedDome = scene.getObjectByName('skyDome') || (track && track.env && track.env.dome) || null;
    }
    const dome = cachedDome;
    if (dome && dome.visible) {
      vDomePos.copy(dome.position);
      dome.position.copy(vRefPos);
      dome.updateMatrixWorld(true);
    }

    // Save renderer state & avoid redundant shadow map re-renders
    const prevRT = rend.getRenderTarget();
    const prevShadowAuto = rend.shadowMap.autoUpdate;
    const prevXr = rend.xr.enabled;
    const prevClear = rend.autoClear;
    rend.shadowMap.autoUpdate = false;
    rend.xr.enabled = false;
    rend.autoClear = true;

    if (beforeRender) beforeRender(mirCam);

    // Hide near-camera screen-locked effects (e.g. rain streaks) during the planar mirror pass
    skipped.length = 0;
    for (let i = 0; i < scene.children.length; i++) {
      const ch = scene.children[i];
      if (ch.visible && ch.userData && ch.userData.skipMirror) {
        ch.visible = false;
        skipped.push(ch);
      }
    }

    let ok = false;
    const prevToneMapping = rend.toneMapping;
    try {
      rend.setRenderTarget(target);
      rend.render(scene, mirCam);
      // For non-mip low-res targets (low budget 0-2, med budget 2), apply a 2-pass separable bilinear
      // Gaussian blur at mirror resolution so diagonal raster stair-steps melt cleanly even on smooth puddles.
      if (!dims.useMips) {
        ensureBlurPipeline(dims.w, dims.h);
        rend.toneMapping = THREE.NoToneMapping;
        rend.autoClear = false;
        blurUniforms.tSrc.value = target.texture;
        blurUniforms.uStep.value.set(1 / dims.w, 0);
        rend.setRenderTarget(blurRT);
        rend.render(blurScene, blurCam);
        blurUniforms.tSrc.value = blurRT.texture;
        blurUniforms.uStep.value.set(0, 1 / dims.h);
        rend.setRenderTarget(target);
        rend.render(blurScene, blurCam);
      }
      ok = true;
    } finally {
      for (let i = 0; i < skipped.length; i++) skipped[i].visible = true;

      if (ok && target !== rt) {
        rt = target;
        rtW = dims.w;
        rtH = dims.h;
        rtMips = dims.useMips;
        if (oldRtToDispose) oldRtToDispose.dispose();
      } else if (!ok && target !== rt) {
        target.dispose();
      }
      if (ok) hasRendered = true;

      if (afterRender) afterRender(mirCam);

      if (dome && dome.visible) {
        dome.position.copy(vDomePos);
        dome.updateMatrixWorld(true);
      }

      rend.toneMapping = prevToneMapping;
      rend.setRenderTarget(prevRT);
      rend.shadowMap.autoUpdate = prevShadowAuto;
      rend.xr.enabled = prevXr;
      rend.autoClear = prevClear;
    }

    if (!ok) return false;
    const recFrame = frameIndex != null ? (frameIndex | 0) : frameN;
    redrawRing[redrawCount % LOG_CAP] = recFrame;
    redrawCount++;
    lastRedrawFrame = recFrame;
    const dtMs = performance.now() - t0;
    emaCpuMs = emaCpuMs === 0 ? dtMs : emaCpuMs * 0.85 + dtMs * 0.15;
    return true;
  }

  function setQuality(q) {
    const nq = normQuality(q);
    if (nq === curQuality) return;
    curQuality = nq;
    cfg = TIER_BUDGETS[curQuality][curBudget];
    // Never dispose rt synchronously or drop hasRendered: next render() swaps atomically with zero black frames.
  }

  function setBudget(level) {
    const nb = Math.max(0, Math.min(2, level | 0));
    if (nb === curBudget) return;
    curBudget = nb;
    cfg = TIER_BUDGETS[curQuality][curBudget];
    // Deferred atomic swap inside render() keeps mirror.ready === true continuously.
  }

  function dispose() {
    if (rt) { rt.dispose(); rt = null; }
    if (blurRT) { blurRT.dispose(); blurRT = null; }
    if (blurMat) { blurMat.dispose(); blurMat = null; }
    if (blurGeo) { blurGeo.dispose(); blurGeo = null; }
    blurScene = null; blurCam = null; blurUniforms = null;
    blurW = 0; blurH = 0;
    rtW = 0; rtH = 0; rtMips = false; hasRendered = false;
    if (gl && gpuQueries.length) {
      for (const q of gpuQueries) gl.deleteQuery(q);
      gpuQueries.length = 0;
    }
  }

  function getRedrawFrames(maxCount = LOG_CAP) {
    const n = Math.min(redrawCount, LOG_CAP, Math.max(0, maxCount | 0));
    const out = new Array(n);
    const start = redrawCount - n;
    for (let i = 0; i < n; i++) out[i] = redrawRing[(start + i) % LOG_CAP];
    return out;
  }

  return {
    get texture() { return rt ? rt.texture : null; },
    get enabled() { return cfg.enabled; },
    get ready() { return cfg.enabled && hasRendered && !!rt; },
    get hasRendered() { return hasRendered; },
    get redrawCount() { return redrawCount; },
    get lastRedrawFrame() { return lastRedrawFrame; },
    get matrix() { return mirrorMatrix; },
    get plane() { return planeVec; },
    get planeError() { return lastPlaneError; },
    get quality() { return curQuality; },
    get budget() { return curBudget; },
    get far() { return cfg.far; },
    get scale() { return cfg.scale; },
    get mips() { return rtMips; },
    get width() { return rtW; },
    get height() { return rtH; },
    render,
    setQuality,
    setBudget,
    dispose,
    getRedrawFrames,
    stats() {
      return {
        enabled: cfg.enabled,
        quality: curQuality,
        budget: curBudget,
        scale: cfg.scale,
        mips: rtMips,
        size: [rtW, rtH],
        far: cfg.far,
        interval: cfg.interval,
        planeError: Math.round(lastPlaneError * 100) / 100,
        redrawCount,
        lastRedrawFrame,
        cpuMs: Math.round(emaCpuMs * 100) / 100,
        gpuMs: gpuSamples > 0 ? Math.round(emaGpuMs * 100) / 100 : null,
      };
    },
  };
}

// ---------------------------------------------------------------------------
// Overhead Rain-Cover & Local Ground Elevation Depth Maps
// ---------------------------------------------------------------------------
// Renders two lightweight camera-snapped orthographic depth textures from a
// dedicated caster scene (reusing one WebGLRenderList across the session):
//   - tRainCover (256x256, Layer 4): tagged overhead shelters only (bridges,
//     tunnels, procedural gantry/pit/grandstand roof zones, explicit shelters).
//     Stops falling rain, splashes, ripples and road wetness cleanly underneath
//     covered areas without including barriers, foliage, cars, or terrain.
//   - tGroundDepth (128x128, Layer 5): road & terrain elevation chunks so
//     camera-grid ground splashes land flush on banked/hilly track surfaces.
// Zero cost in dry weather; in rain/wetness re-renders ONLY when the 10 m XZ
// (4 m Y) snapped centre moves or the tagged caster set changes.

const L_COVER = 4;
const L_GROUND = 5;
// One snap must be a whole number of texels in BOTH maps. This keeps the
// depth filter phase fixed as the camera moves, including on diagonal roads.
const COVER_SIZE = 512;
const GROUND_SIZE = 256;
const COVER_HALF = 80.0;
const COVER_SNAP = 10.0;
const COVER_SNAP_Y = 4.0;
const COVER_SPAN_Y = 160.0;
const COVER_HEADROOM = 115.0;
const MAX_COVER_DRAWS = 16;
const MAX_GROUND_DRAWS = 16;
const ROLLING_WINDOW = 60;

const KIT_SHELTER_RE = /^kit_zone\d+_(low|L1)$/;
const PLACE_SHELTER_RE = /(bridge|overpass|canopy|roof|tunnel|arch|gantry|grandstand)/i;
const OVERHEAD_PROP_RE = /^(grandstand_roof|grandstand_bay|grandstand_end|gantry_truss|start_light_bar|bridge_girder|pit_roof|pit_garage|canopy|tunnel)/i;
const SKIP_NODE_RE = /^(car-|cockpit|nature_world|skyDome$|sky$|rain|spray|splash|weather|drive-fx|fx-|spark|contact-shadow|floodGlow)|(\b(tree|foliage|leaf|bush|crowd|veg|fence)\b)/i;

export const RAIN_COVER_ONLY_GLSL = /* glsl */ `
uniform sampler2D tRainCover;
uniform vec4 uRainCoverBox;   // xy = centreXZ, z = topY, w = invSpanY
uniform vec2 uRainCoverCfg;   // x = 1.0 / (2.0 * HALF), y = enabled (0 or 1)

// Returns 1.0 when open to sky, 0.0 when sheltered beneath a bridge/roof/gantry.
float sampleRainCover(vec3 p) {
  if (uRainCoverCfg.y < 0.5) return 1.0;
  vec2 uv = vec2(p.x - uRainCoverBox.x, -(p.z - uRainCoverBox.y)) * uRainCoverCfg.x + 0.5;
  if (uv.x <= 0.015 || uv.x >= 0.985 || uv.y <= 0.015 || uv.y >= 0.985) return 1.0;
  float ownDepth = (uRainCoverBox.z - (p.y + 0.70)) * uRainCoverBox.w;
  vec2 tc = uv * ${COVER_SIZE}.0 - 0.5;
  vec2 base = (floor(tc) + 0.5) * (1.0 / ${COVER_SIZE}.0);
  vec2 f = clamp(fract(tc), 0.0, 1.0);
  float tx = 1.0 / ${COVER_SIZE}.0;
  float c00 = step(ownDepth, texture2D(tRainCover, base).r);
  float c10 = step(ownDepth, texture2D(tRainCover, base + vec2(tx, 0.0)).r);
  float c01 = step(ownDepth, texture2D(tRainCover, base + vec2(0.0, tx)).r);
  float c11 = step(ownDepth, texture2D(tRainCover, base + vec2(tx, tx)).r);
  float coverPCF=mix(mix(c00, c10, f.x), mix(c01, c11, f.x), f.y);
  // Fade relative to the continuous eye, never the snapped depth grid.
  // The outer 10 m guard band prevents a tile swap changing visible runoff.
  return mix(coverPCF,1.,smoothstep(43.,70.,length(p.xz-cameraPosition.xz)));
}
`;

export const RAIN_COVER_GLSL = /* glsl */ `
${RAIN_COVER_ONLY_GLSL}
uniform sampler2D tGroundDepth;

// Samples local road/terrain world elevation (or fallbackY if outside map / empty).
float sampleGroundHeight(vec2 xz, float fallbackY, out float valid) {
  valid = 0.0;
  if (uRainCoverCfg.y < 0.5) return fallbackY;
  vec2 uv = vec2(xz.x - uRainCoverBox.x, -(xz.y - uRainCoverBox.y)) * uRainCoverCfg.x + 0.5;
  if (uv.x <= 0.015 || uv.x >= 0.985 || uv.y <= 0.015 || uv.y >= 0.985) return fallbackY;
  float spanY = 1.0 / max(uRainCoverBox.w, 1e-5);
  vec2 tc = uv * ${GROUND_SIZE}.0 - 0.5;
  vec2 base = (floor(tc) + 0.5) * (1.0 / ${GROUND_SIZE}.0);
  vec2 f = clamp(fract(tc), 0.0, 1.0);
  float tx = 1.0 / ${GROUND_SIZE}.0;
  float d00 = texture2D(tGroundDepth, base).r;
  float d10 = texture2D(tGroundDepth, base + vec2(tx, 0.0)).r;
  float d01 = texture2D(tGroundDepth, base + vec2(0.0, tx)).r;
  float d11 = texture2D(tGroundDepth, base + vec2(tx, tx)).r;
  float w00 = step(d00, 0.998) * (1.0 - f.x) * (1.0 - f.y);
  float w10 = step(d10, 0.998) * f.x * (1.0 - f.y);
  float w01 = step(d01, 0.998) * (1.0 - f.x) * f.y;
  float w11 = step(d11, 0.998) * f.x * f.y;
  float wSum = w00 + w10 + w01 + w11;
  if (wSum < 0.05) return fallbackY;
  float d = (d00 * w00 + d10 * w10 + d01 * w01 + d11 * w11) / wSum;
  valid = 1.0;
  return uRainCoverBox.z - d * spanY;
}
`;

function makeWhiteFallbackTex() {
  const t = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.minFilter = THREE.NearestFilter;
  t.magFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}

function makeDepthTarget(size) {
  const dt = new THREE.DepthTexture(size, size, THREE.UnsignedIntType);
  dt.format = THREE.DepthFormat;
  dt.minFilter = THREE.NearestFilter;
  dt.magFilter = THREE.NearestFilter;
  dt.wrapS = THREE.ClampToEdgeWrapping;
  dt.wrapT = THREE.ClampToEdgeWrapping;
  dt.generateMipmaps = false;
  return new THREE.WebGLRenderTarget(size, size, {
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    depthBuffer: true,
    stencilBuffer: false,
    depthTexture: dt,
    generateMipmaps: false,
  });
}

function hasSkippedAncestor(obj) {
  let cur = obj;
  while (cur) {
    if (cur.name && SKIP_NODE_RE.test(cur.name)) return true;
    cur = cur.parent;
  }
  return false;
}

function isDescendant(node, ancestor) {
  let cur = node;
  while (cur) {
    if (cur === ancestor) return true;
    cur = cur.parent;
  }
  return false;
}

function isUnderPlaceGroup(node, stopAt) {
  let cur = node.parent;
  while (cur && cur !== stopAt) {
    if (cur.name && cur.name.startsWith('place:')) return true;
    cur = cur.parent;
  }
  return false;
}

function hasRenderableGeometry(obj) {
  const geo = obj && obj.geometry;
  if (!geo) return false;
  const pos = geo.attributes && geo.attributes.position;
  if (!pos || pos.count === 0) return false;
  if (geo.index && geo.index.count === 0) return false;
  return true;
}

const _tmpBox = new THREE.Box3();
const _tmpBoxInst = new THREE.Box3();
const _tmpMat = new THREE.Matrix4();
const _tmpWorld = new THREE.Matrix4();

function buildCasterEntry(src, layer, depthMat, priority) {
  src.updateWorldMatrix(true, false);
  const geo = src.geometry;
  if (!geo.boundingBox) geo.computeBoundingBox();
  if (!geo.boundingBox || geo.boundingBox.isEmpty()) return null;

  let proxy;
  if (src.isInstancedMesh) {
    const count = src.count | 0;
    if (count <= 0) return null;
    if (count === 1) {
      // Single-instance world-baked batch (e.g. kit_zone*_low / _L1): collapse to plain Mesh
      src.getMatrixAt(0, _tmpMat);
      _tmpWorld.multiplyMatrices(src.matrixWorld, _tmpMat);
      _tmpBox.copy(geo.boundingBox).applyMatrix4(_tmpWorld);
      proxy = new THREE.Mesh(geo, depthMat);
      proxy.matrix.copy(_tmpWorld);
      proxy.matrixWorld.copy(_tmpWorld);
    } else {
      // Multi-instance shelter: share instanceMatrix buffer with shallow InstancedMesh proxy
      _tmpBox.makeEmpty();
      for (let i = 0; i < count; i++) {
        src.getMatrixAt(i, _tmpMat);
        _tmpWorld.multiplyMatrices(src.matrixWorld, _tmpMat);
        _tmpBoxInst.copy(geo.boundingBox).applyMatrix4(_tmpWorld);
        _tmpBox.union(_tmpBoxInst);
      }
      if (_tmpBox.isEmpty()) return null;
      proxy = new THREE.InstancedMesh(geo, depthMat, count);
      proxy.instanceMatrix = src.instanceMatrix;
      proxy.count = count;
      proxy.matrix.copy(src.matrixWorld);
      proxy.matrixWorld.copy(src.matrixWorld);
    }
  } else {
    _tmpBox.copy(geo.boundingBox).applyMatrix4(src.matrixWorld);
    proxy = new THREE.Mesh(geo, depthMat);
    proxy.matrix.copy(src.matrixWorld);
    proxy.matrixWorld.copy(src.matrixWorld);
  }

  proxy.name = src.name ? `rc_${src.name}` : 'rc_caster';
  proxy.matrixAutoUpdate = false;
  proxy.matrixWorldAutoUpdate = false;
  proxy.frustumCulled = false;
  proxy.castShadow = false;
  proxy.receiveShadow = false;
  proxy.visible = false;
  proxy.layers.set(layer);

  return {
    proxy,
    priority,
    minX: _tmpBox.min.x,
    maxX: _tmpBox.max.x,
    minZ: _tmpBox.min.z,
    maxZ: _tmpBox.max.z,
  };
}

export function createRainCover({ renderer, scene, track = null, quality = 'high' } = {}) {
  // Reuse shared instance attached to scene so road & precipitation share one depth pass
  if (scene && scene.userData && scene.userData.rainCover) {
    return scene.userData.rainCover;
  }

  let curQuality = quality === 'low' || quality === 'med' || quality === 'high' ? quality : 'high';
  let enabled = curQuality !== 'low' && !!renderer && renderer.capabilities.isWebGL2;

  const fallbackTex = makeWhiteFallbackTex();
  let coverRT = enabled ? makeDepthTarget(COVER_SIZE) : null;
  let groundRT = enabled ? makeDepthTarget(GROUND_SIZE) : null;

  // Shared uniforms referenced directly by road.js & rain.js (zero per-frame fan-out)
  const uniforms = {
    tRainCover: { value: coverRT ? coverRT.depthTexture : fallbackTex },
    tGroundDepth: { value: groundRT ? groundRT.depthTexture : fallbackTex },
    uRainCoverBox: { value: new THREE.Vector4(0, 0, 115, 1 / COVER_SPAN_Y) },
    uRainCoverCfg: { value: new THREE.Vector2(1 / (2 * COVER_HALF), 0) },
  };

  const orthoCam = new THREE.OrthographicCamera(-COVER_HALF, COVER_HALF, COVER_HALF, -COVER_HALF, 0.0, COVER_SPAN_Y);
  orthoCam.up.set(0, 0, -1);

  const depthMat = new THREE.MeshBasicMaterial({
    colorWrite: false,
    depthWrite: true,
    depthTest: true,
    side: THREE.DoubleSide,
  });

  // Single persistent private caster scene -> Three.js reuses ONE WebGLRenderList across the entire session
  const casterScene = new THREE.Scene();
  casterScene.name = 'rain-cover-casters';
  casterScene.matrixWorldAutoUpdate = false;
  casterScene.autoUpdate = false;
  casterScene.overrideMaterial = depthMat;
  casterScene.background = null;
  casterScene.fog = null;

  let coverEntries = [];
  let groundEntries = [];
  let cachedPropsGroup = null;
  let cachedProcGroup = null;
  let sigScene = -1;
  let sigRelevantRoots = -1;
  let sigProps = -1;
  let sigProc = -1;
  let sigTrack = -1;
  let dirtyTag = true;

  let snappedX = 1e9, snappedY = 1e9, snappedZ = 1e9;
  let hasRendered = false;
  let isActive = false;
  let lastFrameTag = -1;

  // Rolling 60-frame per-frame CPU ms & draw-call stats (zeroed immediately when dry)
  const ringMs = new Float32Array(ROLLING_WINDOW);
  const ringCalls = new Uint16Array(ROLLING_WINDOW);
  let ringIdx = 0;
  let ringCount = 0;
  let ringSumMs = 0;
  let ringSumCalls = 0;
  let framePendingMs = 0;
  let framePendingCalls = 0;
  let lastPassMs = 0;
  let lastPassCalls = 0;
  let lastCoverCalls = 0;
  let lastGroundCalls = 0;
  let rebuilds = 0;
  let hasCompiled = false;
  let compileMs = 0;

  const vCam = new THREE.Vector3();

  function resetRollingStats() {
    ringMs.fill(0);
    ringCalls.fill(0);
    ringIdx = 0;
    ringCount = 0;
    ringSumMs = 0;
    ringSumCalls = 0;
    framePendingMs = 0;
    framePendingCalls = 0;
    lastPassMs = 0;
    lastPassCalls = 0;
    lastCoverCalls = 0;
    lastGroundCalls = 0;
    rebuilds = 0;
  }

  function isRelevantRoot(obj) {
    if (!obj || obj.isLight || obj.isCamera || obj.isPoints || obj.isSprite) return false;
    if (obj.name && SKIP_NODE_RE.test(obj.name)) return false;
    if (obj.userData && obj.userData.rainIgnore) return false;
    return true;
  }

  function findDirectChildByName(parent, name) {
    if (!parent || !parent.children) return null;
    const ch = parent.children;
    for (let i = 0; i < ch.length; i++) {
      if (ch[i] && ch[i].name === name) return ch[i];
    }
    return null;
  }

  function countRelevantRoots(s) {
    const ch = s.children;
    let n = 0;
    for (let i = 0; i < ch.length; i++) {
      if (isRelevantRoot(ch[i])) n++;
    }
    return n;
  }

  function refreshGroupRefs(s) {
    if (!cachedPropsGroup || cachedPropsGroup.parent !== s) {
      cachedPropsGroup = findDirectChildByName(s, 'trackside-props');
      cachedProcGroup = null;
    }
    if (cachedPropsGroup) {
      if (!cachedProcGroup || cachedProcGroup.parent !== cachedPropsGroup) {
        cachedProcGroup = findDirectChildByName(cachedPropsGroup, 'procedural-structures');
      }
    } else {
      cachedProcGroup = null;
    }
  }

  function classifyScene(s) {
    if (!s) return false;
    const trkGroup = track && track.group ? track.group : null;
    const sc = s.children.length;
    const tk = trkGroup ? trkGroup.children.length : -1;

    // Fast O(1) steady-state check: zero recursion, zero allocations, never walks cars/foliage
    if (!dirtyTag && sc === sigScene && (!cachedPropsGroup || cachedPropsGroup.parent === s)) {
      const pr = cachedPropsGroup ? cachedPropsGroup.children.length : -1;
      if (pr === sigProps && (!cachedProcGroup || cachedProcGroup.parent === cachedPropsGroup)) {
        const pc = cachedProcGroup ? cachedProcGroup.children.length : -1;
        if (pc === sigProc && tk === sigTrack) return false;
      }
    }

    refreshGroupRefs(s);
    const propsGroup = cachedPropsGroup;
    const procGroup = cachedProcGroup;
    const pr = propsGroup ? propsGroup.children.length : -1;
    const pc = procGroup ? procGroup.children.length : -1;
    const relRoots = countRelevantRoots(s);

    // Ignore transient root additions/removals that cannot cast rain cover (cars, cockpit, fx, lights)
    if (!dirtyTag && relRoots === sigRelevantRoots && pr === sigProps && pc === sigProc && tk === sigTrack) {
      sigScene = sc;
      return false;
    }

    casterScene.clear();
    coverEntries = [];
    groundEntries = [];

    const hasProcStructures = !!(procGroup && procGroup.children.length > 0);
    const hasBridgesOrTunnels = !!(
      track && (
        (track.path && track.path.bridges && track.path.bridges.length > 0) ||
        (track.scenery && track.scenery.tunnels && track.scenery.tunnels.length > 0)
      )
    );

    const visitObject = (obj) => {
      if (!obj.isMesh || !hasRenderableGeometry(obj)) return;
      const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
      if (!mat) return;

      const nm = obj.name || '';
      const ud = obj.userData;

      // 1. Explicit ground tag or primary road/terrain ground chunk (skip coplanar paint & low kerbs)
      if ((ud && ud.rainGround === true) || (mat.userData && mat.userData.sightGround && nm !== 'paint' && nm !== 'kerb')) {
        const entry = buildCasterEntry(obj, L_GROUND, depthMat, 0);
        if (entry) groundEntries.push(entry);
        return;
      }

      // 2. Explicit shelter tag anywhere in scene (highest priority)
      if (ud && (ud.rainShelter === true || ud.rainCover === true)) {
        const entry = buildCasterEntry(obj, L_COVER, depthMat, 0);
        if (entry) coverEntries.push(entry);
        return;
      }

      // 3. Procedural structures overhead zones (gantries, start light rig, overhanging pit roofs, grandstand roofs)
      //    Note: src.visible may be false due to main-camera LOD/frustum culling; proxy visibility is ortho-culled.
      if (procGroup && isDescendant(obj, procGroup)) {
        if (KIT_SHELTER_RE.test(nm)) {
          const entry = buildCasterEntry(obj, L_COVER, depthMat, 1);
          if (entry) coverEntries.push(entry);
        }
        return;
      }

      // Skip transparent/cutout materials, foliage, cars, cockpit, fx, skies, fences
      if (mat.transparent || (mat.alphaTest && mat.alphaTest > 0.05) || (mat.userData && mat.userData.sightSolid)) {
        return;
      }
      if (hasSkippedAncestor(obj)) return;

      // 4. Legacy trackside props fallback (circuits without procedural structures)
      if (propsGroup && isDescendant(obj, propsGroup)) {
        if (!hasProcStructures && obj.visible && nm && OVERHEAD_PROP_RE.test(nm)) {
          const entry = buildCasterEntry(obj, L_COVER, depthMat, 2);
          if (entry) coverEntries.push(entry);
        }
        return;
      }

      // 5. Static track overhead shelters ONLY (tunnels, bridge decks on bridge circuits, legacy pit roof, place canopies)
      //    Never include barriers, walls, rails, tyres, signs, crowds, trees, or hills.
      if (trkGroup && isDescendant(obj, trkGroup)) {
        if (nm === 'tunnel') {
          const entry = buildCasterEntry(obj, L_COVER, depthMat, 0);
          if (entry) coverEntries.push(entry);
        } else if (hasBridgesOrTunnels && nm === 'concrete' && obj.visible) {
          const entry = buildCasterEntry(obj, L_COVER, depthMat, 2);
          if (entry) coverEntries.push(entry);
        } else if (!hasProcStructures && nm === 'pitfacade' && obj.visible) {
          const entry = buildCasterEntry(obj, L_COVER, depthMat, 2);
          if (entry) coverEntries.push(entry);
        } else if (obj.visible && nm && isUnderPlaceGroup(obj, trkGroup) && PLACE_SHELTER_RE.test(nm)) {
          const entry = buildCasterEntry(obj, L_COVER, depthMat, 2);
          if (entry) coverEntries.push(entry);
        }
      }
    };

    // Only traverse relevant top-level scene roots (never descend into car grids, cockpit, foliage, or fx)
    for (let i = 0; i < sc; i++) {
      const root = s.children[i];
      if (!isRelevantRoot(root)) continue;
      root.traverse(visitObject);
    }

    // Sort shelters so explicit tags & tunnels take priority under per-pass draw cap
    coverEntries.sort((a, b) => a.priority - b.priority);
    for (let i = 0; i < coverEntries.length; i++) casterScene.add(coverEntries[i].proxy);
    for (let i = 0; i < groundEntries.length; i++) casterScene.add(groundEntries[i].proxy);

    sigScene = sc;
    sigRelevantRoots = relRoots;
    sigProps = pr;
    sigProc = pc;
    sigTrack = tk;
    dirtyTag = false;
    return true;
  }

  function snapCoord(v, step) {
    return Math.floor(v / step + 0.5) * step;
  }

  // Called once per frame from weather.update(dt): enforces zero cost & zero readout in dry weather
  // and maintains a true 60-frame rolling CPU/draw average during active rain/wetness.
  function tickFrame(active) {
    const want = !!active && enabled;
    if (!want) {
      if (isActive || hasRendered || uniforms.uRainCoverCfg.value.y !== 0 || ringCount > 0 || lastPassMs > 0 || framePendingMs > 0) {
        isActive = false;
        hasRendered = false;
        snappedX = 1e9;
        snappedY = 1e9;
        snappedZ = 1e9;
        uniforms.uRainCoverCfg.value.y = 0;
        resetRollingStats();
      }
      return;
    }

    if (!isActive) {
      isActive = true;
      resetRollingStats();
    }

    // Commit previous frame's pass cost (0 ms / 0 calls on stationary / non-rebuild frames)
    if (ringCount === ROLLING_WINDOW) {
      ringSumMs = Math.max(0, ringSumMs - ringMs[ringIdx]);
      ringSumCalls = Math.max(0, ringSumCalls - ringCalls[ringIdx]);
    } else {
      ringCount++;
    }
    ringMs[ringIdx] = framePendingMs;
    ringCalls[ringIdx] = framePendingCalls;
    ringSumMs += framePendingMs;
    ringSumCalls += framePendingCalls;
    ringIdx = (ringIdx + 1) % ROLLING_WINDOW;
    framePendingMs = 0;
    framePendingCalls = 0;
  }

  function render(rend, sc, camera, force = false) {
    const r = rend || renderer;
    const s = sc || scene;
    if (!enabled || !r || !s || !camera || !coverRT || !groundRT) {
      uniforms.uRainCoverCfg.value.y = 0;
      return false;
    }

    // Re-classify only if tagged scene hierarchy changed (or invalidate() was called)
    const setChanged = classifyScene(s);
    if (setChanged) force = true;

    // Deduplicate when both weather and road invoke renderCover in the same frame
    const renderFrame = r.info && r.info.render ? r.info.render.frame : -1;
    if (!force && hasRendered && renderFrame >= 0 && renderFrame === lastFrameTag) {
      return true;
    }

    camera.updateMatrixWorld();
    vCam.setFromMatrixPosition(camera.matrixWorld);
    const sx = snapCoord(vCam.x, COVER_SNAP);
    const sz = snapCoord(vCam.z, COVER_SNAP);
    const sy = snapCoord(vCam.y, COVER_SNAP_Y);

    const moved = sx !== snappedX || sz !== snappedZ || sy !== snappedY;
    if (!force && hasRendered && !moved) {
      lastFrameTag = renderFrame;
      return true;
    }

    snappedX = sx;
    snappedY = sy;
    snappedZ = sz;
    isActive = true;

    const topY = sy + COVER_HEADROOM;
    orthoCam.position.set(sx, topY, sz);
    orthoCam.lookAt(sx, topY - 1.0, sz);
    orthoCam.updateMatrixWorld(true);
    orthoCam.updateProjectionMatrix();

    // Fast 2D XZ AABB culling against the guard-banded ortho window, with hard draw caps.
    const minX = sx - COVER_HALF;
    const maxX = sx + COVER_HALF;
    const minZ = sz - COVER_HALF;
    const maxZ = sz + COVER_HALF;

    let activeCover = 0;
    for (let i = 0; i < coverEntries.length; i++) {
      const e = coverEntries[i];
      const hit = activeCover < MAX_COVER_DRAWS && e.maxX >= minX && e.minX <= maxX && e.maxZ >= minZ && e.minZ <= maxZ;
      e.proxy.visible = hit;
      if (hit) activeCover++;
    }

    let activeGround = 0;
    for (let i = 0; i < groundEntries.length; i++) {
      const e = groundEntries[i];
      const hit = activeGround < MAX_GROUND_DRAWS && e.maxX >= minX && e.minX <= maxX && e.maxZ >= minZ && e.minZ <= maxZ;
      e.proxy.visible = hit;
      if (hit) activeGround++;
    }

    const t0 = performance.now();

    const prevRT = r.getRenderTarget();
    const prevShadowAuto = r.shadowMap.autoUpdate;
    const prevXr = r.xr.enabled;
    const prevClear = r.autoClear;

    r.shadowMap.autoUpdate = false;
    r.xr.enabled = false;
    r.autoClear = false;

    const infoRender = r.info && r.info.render ? r.info.render : null;
    const autoReset = r.info ? r.info.autoReset : true;

    // Pass 1: Overhead tagged shelter depth map (bridges, tunnels, gantries, pit/grandstand roofs)
    orthoCam.layers.set(L_COVER);
    r.setRenderTarget(coverRT);
    r.clearDepth();
    const c0 = infoRender ? infoRender.calls : 0;
    let passCoverCalls = 0;
    if (activeCover > 0) {
      r.render(casterScene, orthoCam);
      if (infoRender) passCoverCalls = autoReset ? infoRender.calls : Math.max(0, infoRender.calls - c0);
    }

    // Pass 2: Local ground elevation depth map (road & terrain height for flush raindrop splashes)
    orthoCam.layers.set(L_GROUND);
    r.setRenderTarget(groundRT);
    r.clearDepth();
    const c1 = infoRender ? infoRender.calls : 0;
    let passGroundCalls = 0;
    if (activeGround > 0) {
      r.render(casterScene, orthoCam);
      if (infoRender) passGroundCalls = autoReset ? infoRender.calls : Math.max(0, infoRender.calls - c1);
    }

    r.setRenderTarget(prevRT);
    r.shadowMap.autoUpdate = prevShadowAuto;
    r.xr.enabled = prevXr;
    r.autoClear = prevClear;

    lastFrameTag = infoRender ? infoRender.frame : renderFrame;

    uniforms.tRainCover.value = coverRT.depthTexture;
    uniforms.tGroundDepth.value = groundRT.depthTexture;
    uniforms.uRainCoverBox.value.set(sx, sz, topY, 1.0 / COVER_SPAN_Y);
    uniforms.uRainCoverCfg.value.set(1.0 / (2.0 * COVER_HALF), 1.0);
    hasRendered = true;

    const dtMs = performance.now() - t0;
    const passTotalCalls = passCoverCalls + passGroundCalls;

    lastCoverCalls = passCoverCalls;
    lastGroundCalls = passGroundCalls;
    lastPassCalls = passTotalCalls;

    // Separate one-off cold WebGL shader compile spike (typically warmup) from steady rolling cost
    if (!hasCompiled) {
      hasCompiled = true;
      if (dtMs > 8.0) {
        compileMs = dtMs;
      } else {
        lastPassMs = dtMs;
        framePendingMs += dtMs;
        framePendingCalls += passTotalCalls;
      }
    } else {
      lastPassMs = dtMs;
      framePendingMs += dtMs;
      framePendingCalls += passTotalCalls;
    }
    rebuilds++;
    return true;
  }

  function setQuality(q) {
    if (q !== 'low' && q !== 'med' && q !== 'high') return;
    curQuality = q;
    const want = curQuality !== 'low' && !!renderer && renderer.capabilities.isWebGL2;
    if (want === enabled) return;
    enabled = want;
    if (!enabled) {
      if (coverRT) { coverRT.dispose(); coverRT = null; }
      if (groundRT) { groundRT.dispose(); groundRT = null; }
      uniforms.tRainCover.value = fallbackTex;
      uniforms.tGroundDepth.value = fallbackTex;
      uniforms.uRainCoverCfg.value.y = 0;
      hasRendered = false;
      isActive = false;
      resetRollingStats();
    } else {
      coverRT = makeDepthTarget(COVER_SIZE);
      groundRT = makeDepthTarget(GROUND_SIZE);
      uniforms.tRainCover.value = coverRT.depthTexture;
      uniforms.tGroundDepth.value = groundRT.depthTexture;
      hasRendered = false;
      snappedX = 1e9;
      snappedY = 1e9;
      snappedZ = 1e9;
    }
  }

  let disposed = false;
  function dispose() {
    if (disposed) return;
    disposed = true;
    casterScene.clear();
    coverEntries = [];
    groundEntries = [];
    if (coverRT) { coverRT.dispose(); coverRT = null; }
    if (groundRT) { groundRT.dispose(); groundRT = null; }
    fallbackTex.dispose();
    depthMat.dispose();
    if (scene && scene.userData && scene.userData.rainCover === api) {
      delete scene.userData.rainCover;
    }
  }

  const api = {
    uniforms,
    get enabled() { return enabled; },
    get ready() { return enabled && hasRendered; },
    tickFrame,
    render,
    setQuality,
    invalidate() { dirtyTag = true; snappedX = 1e9; snappedY = 1e9; snappedZ = 1e9; },
    stats() {
      const rollingCpuMs = !isActive ? 0 : (ringCount > 0 ? ringSumMs / ringCount : framePendingMs);
      const rollingCalls = !isActive ? 0 : (ringCount > 0 ? ringSumCalls / ringCount : framePendingCalls);
      return {
        enabled,
        active: isActive,
        quality: curQuality,
        coverMeshes: coverEntries.length,
        groundMeshes: groundEntries.length,
        cpuMs: Math.round(rollingCpuMs * 1000) / 1000,
        drawsPerFrame: Math.round(rollingCalls * 100) / 100,
        lastPassCpuMs: Math.round(lastPassMs * 1000) / 1000,
        lastPassCalls,
        coverCalls: lastCoverCalls,
        groundCalls: lastGroundCalls,
        rebuilds,
        compileMs: Math.round(compileMs * 100) / 100,
      };
    },
    dispose,
  };

  if (scene) {
    scene.userData = scene.userData || {};
    scene.userData.rainCover = api;
  }
  return api;
}
