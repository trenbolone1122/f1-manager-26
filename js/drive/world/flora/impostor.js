// Multi-angle impostor baker for our procedural tree family (L2 far-field representation).
// Bakes tree individuals directly from their real L0 wood + L0 foliage geometries across
// 16 azimuth angles into three shared mipmapped atlases:
//   - albedoTex: unlit sRGB-encoded albedo (with baked crown AO) + alpha silhouette
//   - normalTex: tree object-space normals (RGB) + leaf translucency/crown-edge mask (A: 0=bark, >0=foliage)
//   - depthTex:  camera-axis depth offset (R), radial crown interior depth (G), height frac (B)
// Followed by GPU 5x5 edge dilation so mipmaps and bilinear filtering never show dark fringes.

import { crownFrame } from './geometry.js';

const AZIMUTH_COLS_HI = 24; // 15 deg spacing when GPU supports >= 8192 textures
const AZIMUTH_COLS_LO = 16; // 22.5 deg fallback for 4096-capped GPUs
const BAKE_ELEV_RAD = 0.0; // Exact horizontal ortho matches horizon-level 80-300 m silhouette to <1 px

function makeBakeAlbedoMaterial(THREE, map, isFoliage) {
  return new THREE.ShaderMaterial({
    vertexColors: true,
    side: isFoliage ? THREE.DoubleSide : THREE.FrontSide,
    uniforms: {
      uMap: { value: map },
      uAlphaCut: { value: isFoliage ? 0.40 : 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vColor;
      void main() {
        vUv = uv;
        vColor = color;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform float uAlphaCut;
      varying vec2 vUv;
      varying vec3 vColor;
      void main() {
        vec4 s = texture2D(uMap, vUv);
        if (uAlphaCut > 0.0 && s.a < uAlphaCut) discard;
        // WebGL2 SRGBColorSpace textures are hardware-decoded to linear on sample!
        // Multiply by linear vertex AO/tint, then encode to sRGB for band-free 8-bit storage.
        vec3 lin = max(s.rgb, vec3(0.0)) * vColor;
        vec3 enc = pow(clamp(lin, 0.0, 1.0), vec3(1.0 / 2.2));
        gl_FragColor = vec4(enc, 1.0);
      }
    `,
  });
}

function makeBakeNormalMaterial(THREE, map, isFoliage) {
  return new THREE.ShaderMaterial({
    vertexColors: true,
    side: isFoliage ? THREE.DoubleSide : THREE.FrontSide,
    uniforms: {
      uMap: { value: map },
      uAlphaCut: { value: isFoliage ? 0.40 : 0.0 },
      uIsFoliage: { value: isFoliage ? 1.0 : 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vObjNormal;
      varying float vCrownEdge;
      void main() {
        vUv = uv;
        vObjNormal = normalize(normal);
        vCrownEdge = color.g;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform float uAlphaCut;
      uniform float uIsFoliage;
      varying vec2 vUv;
      varying vec3 vObjNormal;
      varying float vCrownEdge;
      void main() {
        vec4 s = texture2D(uMap, vUv);
        if (uAlphaCut > 0.0 && s.a < uAlphaCut) discard;
        vec3 n = normalize(vObjNormal);
        float leafMask = uIsFoliage > 0.5 ? clamp(vCrownEdge, 0.25, 1.0) : 0.0;
        gl_FragColor = vec4(n * 0.5 + 0.5, leafMask);
      }
    `,
  });
}

function makeBakeDepthMaterial(THREE, map, isFoliage) {
  return new THREE.ShaderMaterial({
    vertexColors: true,
    side: isFoliage ? THREE.DoubleSide : THREE.FrontSide,
    uniforms: {
      uMap: { value: map },
      uAlphaCut: { value: isFoliage ? 0.40 : 0.0 },
      uCamDist: { value: 40.0 },
      uHalfW: { value: 6.0 },
      uMinY: { value: 0.0 },
      uSpanY: { value: 16.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying float vViewDist;
      varying float vRadFrac;
      varying float vHeightFrac;
      uniform float uHalfW;
      uniform float uMinY;
      uniform float uSpanY;
      void main() {
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vViewDist = -mv.z;
        vRadFrac = clamp(length(position.xz) / max(0.5, uHalfW), 0.0, 1.0);
        vHeightFrac = clamp((position.y - uMinY) / max(0.5, uSpanY), 0.0, 1.0);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform float uAlphaCut;
      uniform float uCamDist;
      uniform float uHalfW;
      varying vec2 vUv;
      varying float vViewDist;
      varying float vRadFrac;
      varying float vHeightFrac;
      void main() {
        vec4 s = texture2D(uMap, vUv);
        if (uAlphaCut > 0.0 && s.a < uAlphaCut) discard;
        // 0.5 = tree centerline, <0.5 = front shell closer to camera, >0.5 = rear shell
        float normDepth = clamp((vViewDist - uCamDist) / max(0.5, 2.0 * uHalfW) + 0.5, 0.0, 1.0);
        gl_FragColor = vec4(normDepth, vRadFrac, vHeightFrac, 1.0);
      }
    `,
  });
}

function makeDilateMaterial(THREE, srcTex, maskTex, texW, texH, cols, rows, preserveAlpha) {
  return new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uSrc: { value: srcTex },
      uMask: { value: maskTex },
      uStep: { value: new THREE.Vector2(1 / texW, 1 / texH) },
      uGrid: { value: new THREE.Vector2(cols, rows) },
      uPreserveAlpha: { value: preserveAlpha ? 1.0 : 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uSrc;
      uniform sampler2D uMask;
      uniform vec2 uStep;
      uniform vec2 uGrid;
      uniform float uPreserveAlpha;
      varying vec2 vUv;
      void main() {
        vec4 c = texture2D(uSrc, vUv);
        float m = texture2D(uMask, vUv).a;
        if (m > 0.5) {
          gl_FragColor = c;
          return;
        }
        // Strict per-cell UV clamping: never bleed across species rows or azimuth columns
        vec2 cellIdx = floor(vUv * uGrid);
        vec2 cellMin = (cellIdx / uGrid) + uStep * 0.5;
        vec2 cellMax = ((cellIdx + 1.0) / uGrid) - uStep * 0.5;
        vec4 acc = vec4(0.0);
        float wSum = 0.0;
        for (int dy = -2; dy <= 2; dy++) {
          for (int dx = -2; dx <= 2; dx++) {
            if (dx == 0 && dy == 0) continue;
            vec2 oUv = vUv + vec2(float(dx), float(dy)) * uStep;
            if (oUv.x < cellMin.x || oUv.x > cellMax.x || oUv.y < cellMin.y || oUv.y > cellMax.y) continue;
            float nm = texture2D(uMask, oUv).a;
            if (nm > 0.5) {
              float w = 1.0 / float(dx * dx + dy * dy);
              acc += texture2D(uSrc, oUv) * w;
              wSum += w;
            }
          }
        }
        if (wSum > 0.0) {
          vec4 avg = acc / wSum;
          gl_FragColor = vec4(avg.rgb, uPreserveAlpha > 0.5 ? 0.0 : avg.a);
        } else {
          gl_FragColor = vec4(c.rgb, uPreserveAlpha > 0.5 ? 0.0 : c.a);
        }
      }
    `,
  });
}

function setRtCell(renderer, rt, vx, vy, cw, ch) {
  rt.viewport.set(vx, vy, cw, ch);
  rt.scissor.set(vx, vy, cw, ch);
  rt.scissorTest = true;
  renderer.setRenderTarget(rt);
}

function setRtFull(renderer, rt, w, h) {
  rt.viewport.set(0, 0, w, h);
  rt.scissor.set(0, 0, w, h);
  rt.scissorTest = false;
  renderer.setRenderTarget(rt);
}

/**
 * Bakes multi-angle colour + normal + depth impostors for all tree species in `speciesIds`
 * (defaults to `family.treeIds`).
 * Returns `{ albedoTex, normalTex, depthTex, cols, rows, cellSize, metaById, dispose() }`.
 */
export function bakeTreeImpostors(THREE, renderer, family, textures, { cellSize = 256, speciesIds = null } = {}) {
  const treeIds = speciesIds || family.treeIds;
  const maxTex = renderer && renderer.capabilities ? renderer.capabilities.maxTextureSize : 8192;
  const cols = maxTex >= 8192 && AZIMUTH_COLS_HI * cellSize <= maxTex ? AZIMUTH_COLS_HI : AZIMUTH_COLS_LO;
  const rows = Math.max(1, treeIds.length);
  const atlasW = cols * cellSize;
  const atlasH = rows * cellSize;

  const metaById = {};
  for (let r = 0; r < treeIds.length; r++) {
    const id = treeIds[r];
    const sp = family.species[id];
    // Generous horizontal & vertical padding so outer branches, lowest drooping spruce skirts,
    // and trunk bases are never clipped at any azimuth or mip level
    metaById[id] = { row: r, ...crownFrame(sp.bounds) };
  }

  // Headless Node fallback (no WebGLRenderer)
  if (!renderer) {
    const dummy = new THREE.DataTexture(new Uint8Array([80, 110, 50, 255]), 1, 1, THREE.RGBAFormat);
    dummy.needsUpdate = true;
    return {
      albedoTex: dummy,
      normalTex: dummy,
      depthTex: dummy,
      cols,
      rows,
      cellSize,
      metaById,
      dispose() { dummy.dispose(); },
    };
  }

  const rtOpts = {
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: true,
    depthBuffer: true,
    stencilBuffer: false,
  };
  const rtRawOpts = { ...rtOpts, minFilter: THREE.LinearFilter, generateMipmaps: false };

  const rawAlbedoRT = new THREE.WebGLRenderTarget(atlasW, atlasH, rtRawOpts);
  const rawNormalRT = new THREE.WebGLRenderTarget(atlasW, atlasH, rtRawOpts);
  const rawDepthRT = new THREE.WebGLRenderTarget(atlasW, atlasH, rtRawOpts);
  const albedoRT = new THREE.WebGLRenderTarget(atlasW, atlasH, rtOpts);
  const normalRT = new THREE.WebGLRenderTarget(atlasW, atlasH, rtOpts);
  const depthRT = new THREE.WebGLRenderTarget(atlasW, atlasH, rtOpts);
  albedoRT.texture.anisotropy = 1;
  normalRT.texture.anisotropy = 1;
  depthRT.texture.anisotropy = 1;

  // Save full renderer state cleanly
  const prevRT = renderer.getRenderTarget();
  const prevViewport = new THREE.Vector4();
  const prevScissor = new THREE.Vector4();
  renderer.getViewport(prevViewport);
  renderer.getScissor(prevScissor);
  const prevScissorTest = renderer.getScissorTest();
  const prevAutoClear = renderer.autoClear;
  const prevToneMapping = renderer.toneMapping;
  const prevClearCol = new THREE.Color();
  renderer.getClearColor(prevClearCol);
  const prevClearAlpha = renderer.getClearAlpha();

  renderer.toneMapping = THREE.NoToneMapping;
  renderer.autoClear = false;

  const folAlbMat = makeBakeAlbedoMaterial(THREE, textures.foliageAlbedo, true);
  const barkBroadAlbMat = makeBakeAlbedoMaterial(THREE, textures.barkBroadleafAlbedo, false);
  const barkConifAlbMat = makeBakeAlbedoMaterial(THREE, textures.barkConiferAlbedo, false);

  const folNormMat = makeBakeNormalMaterial(THREE, textures.foliageAlbedo, true);
  const barkBroadNormMat = makeBakeNormalMaterial(THREE, textures.barkBroadleafAlbedo, false);
  const barkConifNormMat = makeBakeNormalMaterial(THREE, textures.barkConiferAlbedo, false);

  const folDepthMat = makeBakeDepthMaterial(THREE, textures.foliageAlbedo, true);
  const barkBroadDepthMat = makeBakeDepthMaterial(THREE, textures.barkBroadleafAlbedo, false);
  const barkConifDepthMat = makeBakeDepthMaterial(THREE, textures.barkConiferAlbedo, false);

  const bakeScene = new THREE.Scene();
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 240);

  // Clear full raw targets
  setRtFull(renderer, rawAlbedoRT, atlasW, atlasH);
  renderer.setClearColor(0x000000, 0);
  renderer.clear(true, true, false);

  setRtFull(renderer, rawNormalRT, atlasW, atlasH);
  renderer.setClearColor(0x8080ff, 0);
  renderer.clear(true, true, false);

  setRtFull(renderer, rawDepthRT, atlasW, atlasH);
  renderer.setClearColor(0x808080, 0);
  renderer.clear(true, true, false);

  for (let r = 0; r < treeIds.length; r++) {
    const id = treeIds[r];
    const sp = family.species[id];
    const m = metaById[id];
    const l0 = sp.lods[0];

    const woodMesh = l0.wood ? new THREE.Mesh(l0.wood, sp.barkKind === 'conifer' ? barkConifAlbMat : barkBroadAlbMat) : null;
    const folMesh = l0.foliage ? new THREE.Mesh(l0.foliage, folAlbMat) : null;
    if (woodMesh) { woodMesh.frustumCulled = false; bakeScene.add(woodMesh); }
    if (folMesh) { folMesh.frustumCulled = false; bakeScene.add(folMesh); }

    const camDist = Math.max(m.halfW, m.spanY) * 2.2 + 8.0;
    cam.left = -m.halfW;
    cam.right = m.halfW;
    cam.top = m.spanY * 0.5;
    cam.bottom = -m.spanY * 0.5;
    cam.near = 0.5;
    cam.far = camDist * 2.5;
    cam.updateProjectionMatrix();

    // Update depth bake uniforms for this species
    for (const dm of [folDepthMat, barkBroadDepthMat, barkConifDepthMat]) {
      dm.uniforms.uCamDist.value = camDist;
      dm.uniforms.uHalfW.value = m.halfW;
      dm.uniforms.uMinY.value = m.minY;
      dm.uniforms.uSpanY.value = m.spanY;
    }

    const renderAzimuths = (targetRT) => {
      for (let c = 0; c < cols; c++) {
        const theta = (c / cols) * Math.PI * 2;
        cam.position.set(
          Math.sin(theta) * camDist * Math.cos(BAKE_ELEV_RAD),
          m.midY + camDist * Math.sin(BAKE_ELEV_RAD),
          Math.cos(theta) * camDist * Math.cos(BAKE_ELEV_RAD)
        );
        cam.lookAt(0, m.midY, 0);
        cam.updateMatrixWorld();

        setRtCell(renderer, targetRT, c * cellSize, r * cellSize, cellSize, cellSize);
        renderer.clear(false, true, false);
        renderer.render(bakeScene, cam);
      }
    };

    // Pass 1: Albedo + Alpha
    renderAzimuths(rawAlbedoRT);

    // Pass 2: Object-space Normals + Leaf Translucency Mask
    if (woodMesh) woodMesh.material = sp.barkKind === 'conifer' ? barkConifNormMat : barkBroadNormMat;
    if (folMesh) folMesh.material = folNormMat;
    renderAzimuths(rawNormalRT);

    // Pass 3: Camera-axis Depth + Radial Crown Interior Depth
    if (woodMesh) woodMesh.material = sp.barkKind === 'conifer' ? barkConifDepthMat : barkBroadDepthMat;
    if (folMesh) folMesh.material = folDepthMat;
    renderAzimuths(rawDepthRT);

    if (woodMesh) bakeScene.remove(woodMesh);
    if (folMesh) bakeScene.remove(folMesh);
  }

  // Pass 4: GPU 5x5 RGB edge dilation into mipmapped final targets (eliminates dark fringes)
  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const postScene = new THREE.Scene();
  const postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const dilAlbMat = makeDilateMaterial(THREE, rawAlbedoRT.texture, rawAlbedoRT.texture, atlasW, atlasH, cols, rows, true);
  const dilNormMat = makeDilateMaterial(THREE, rawNormalRT.texture, rawAlbedoRT.texture, atlasW, atlasH, cols, rows, false);
  const dilDepthMat = makeDilateMaterial(THREE, rawDepthRT.texture, rawAlbedoRT.texture, atlasW, atlasH, cols, rows, false);
  const postQuad = new THREE.Mesh(quadGeo, dilAlbMat);
  postScene.add(postQuad);

  setRtFull(renderer, albedoRT, atlasW, atlasH);
  renderer.setClearColor(0x000000, 0);
  renderer.clear(true, false, false);
  renderer.render(postScene, postCam);

  postQuad.material = dilNormMat;
  setRtFull(renderer, normalRT, atlasW, atlasH);
  renderer.clear(true, false, false);
  renderer.render(postScene, postCam);

  postQuad.material = dilDepthMat;
  setRtFull(renderer, depthRT, atlasW, atlasH);
  renderer.clear(true, false, false);
  renderer.render(postScene, postCam);

  // Dispose temporary bake resources
  quadGeo.dispose();
  dilAlbMat.dispose();
  dilNormMat.dispose();
  dilDepthMat.dispose();
  folAlbMat.dispose();
  barkBroadAlbMat.dispose();
  barkConifAlbMat.dispose();
  folNormMat.dispose();
  barkBroadNormMat.dispose();
  barkConifNormMat.dispose();
  folDepthMat.dispose();
  barkBroadDepthMat.dispose();
  barkConifDepthMat.dispose();
  rawAlbedoRT.dispose();
  rawNormalRT.dispose();
  rawDepthRT.dispose();

  // Restore renderer state completely (avoid state.reset() which can desync ANGLE texture units)
  renderer.setRenderTarget(prevRT);
  renderer.setViewport(prevViewport);
  renderer.setScissor(prevScissor);
  renderer.setScissorTest(prevScissorTest);
  renderer.autoClear = prevAutoClear;
  renderer.toneMapping = prevToneMapping;
  renderer.setClearColor(prevClearCol, prevClearAlpha);

  return {
    albedoTex: albedoRT.texture,
    normalTex: normalRT.texture,
    depthTex: depthRT.texture,
    cols,
    rows,
    cellSize,
    metaById,
    dispose() {
      albedoRT.dispose();
      normalRT.dispose();
      depthRT.dispose();
    },
  };
}
