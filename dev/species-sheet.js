// Species LOD look-dev sheet renderer:
// Displays any flora species side-by-side (L0 Near | L1 Mid | L2 Baked 12-angle Impostor)
// at matching screen size, plus a low-angle roadside close-up exposing crown undersides & lower limbs.

import * as THREE from 'three';
import { registerFloraSpecies, buildFloraPrototypes } from '../js/drive/world/flora/index.js';
import { getFloraAtlases } from '../js/drive/world/flora/atlas.js';
import { createFloraMaterials } from '../js/drive/world/flora/foliage-material.js';
import { bakeSpeciesImpostors } from '../js/drive/world/flora/impostor-baker.js';
import { buildImpostorBillboardGeo } from '../js/drive/world/flora/canopy.js';

const Q = new URLSearchParams(location.search);
const extraModules = [
  ['../js/drive/world/flora/mediterranean.js', 'MEDITERRANEAN_SPECIES'],
  ['../js/drive/world/flora/americas_aus.js', 'AMERICAS_AUS_SPECIES'],
  ['../js/drive/world/flora/east_asia.js', 'EAST_ASIA_SPECIES'],
  ['../js/drive/world/flora/northern_eu.js', 'NORTHERN_EU_SPECIES'],
  ['../js/drive/world/flora/japan.js', 'JAPAN_SPECIES'],
];

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(1);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.06;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x98bfe4);
scene.fog = new THREE.FogExp2(0xb6d2ea, 0.0014);

const camera = new THREE.PerspectiveCamera(34, window.innerWidth / window.innerHeight, 0.25, 1600);

const sun = new THREE.DirectionalLight(0xfff4df, 3.1);
sun.position.set(110, 155, 125);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -45;
sun.shadow.camera.right = 45;
sun.shadow.camera.top = 45;
sun.shadow.camera.bottom = -20;
sun.shadow.camera.near = 20;
sun.shadow.camera.far = 420;
sun.shadow.bias = -0.0005;
sun.shadow.normalBias = 0.04;
scene.add(sun);
scene.add(sun.target);

const hemi = new THREE.HemisphereLight(0x9ec8f2, 0x42502f, 0.92);
scene.add(hemi);

// Ground turf plane with subtle grid lines for height/scale grounding
const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(800, 800),
  new THREE.MeshStandardMaterial({ color: 0x4c5d36, roughness: 0.94, metalness: 0.0 }),
);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

const hudEl = document.getElementById('hud');
const labelsEl = document.getElementById('labels');

function makeInstanced(geo, mat, depthMat, matrix, castShadow) {
  const g = geo.clone();
  g.setAttribute('aInstFadeOut', new THREE.InstancedBufferAttribute(new Float32Array([1.0]), 1));
  const mesh = new THREE.InstancedMesh(g, mat, 1);
  mesh.setMatrixAt(0, matrix);
  mesh.setColorAt(0, new THREE.Color(1, 1, 1));
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.frustumCulled = false;
  mesh.castShadow = !!castShadow;
  mesh.receiveShadow = true;
  if (depthMat) mesh.customDepthMaterial = depthMat;
  return mesh;
}

function makeHumanScale(x, z) {
  const grp = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.CylinderGeometry(0.18, 0.20, 1.48, 10),
    new THREE.MeshStandardMaterial({ color: 0xd23a2e, roughness: 0.65 }),
  );
  body.position.y = 0.74;
  body.castShadow = true;
  const head = new THREE.Mesh(
    new THREE.SphereGeometry(0.14, 10, 8),
    new THREE.MeshStandardMaterial({ color: 0xe8c7a6, roughness: 0.65 }),
  );
  head.position.y = 1.62;
  head.castShadow = true;
  grp.add(body, head);
  grp.position.set(x, 0, z);
  return grp;
}

const stageGroup = new THREE.Group();
scene.add(stageGroup);

let protos = null;
let mats = null;
let uniforms = null;
const impostorBySpecies = new Map();
let currentInfo = null;

function clearStage() {
  while (stageGroup.children.length > 0) {
    const ch = stageGroup.children.pop();
    ch.traverse((o) => {
      if (o.isMesh && o.geometry) o.geometry.dispose();
    });
  }
}

function addLodInstance(name, info, lod, x, z, yaw = 0) {
  const l = info.lods[Math.min(lod, info.lods.length - 1)];
  const m4 = new THREE.Matrix4().compose(
    new THREE.Vector3(x, 0, z),
    new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw),
    new THREE.Vector3(1, 1, 1),
  );
  if (lod < 2 && l.woodGeo) {
    stageGroup.add(makeInstanced(l.woodGeo, mats.barkMat, mats.barkDepthMat, m4, lod === 0));
  }
  const baked = impostorBySpecies.get(name);
  if (lod === 2 && (info.category === 'tree' || info.category === 'palm') && baked) {
    uniforms.uImpostorAlbedo.value = baked.bake.albedoTex;
    uniforms.uImpostorNormal.value = baked.bake.normalTex;
    uniforms.uImpostorRows.value = baked.bake.rows;
    uniforms.uImpostorCols.value = baked.bake.cols;
    uniforms.uHasImpostor.value = 1.0;
    const impGeo = buildImpostorBillboardGeo(THREE, baked.meta);
    stageGroup.add(makeInstanced(impGeo, mats.foliageFarMat, null, m4, false));
  } else if (l.foliageGeo) {
    const mat = lod === 2 ? mats.foliageFarMat : mats.foliageMat;
    stageGroup.add(makeInstanced(l.foliageGeo, mat, lod === 0 ? mats.foliageDepthMat : null, m4, lod === 0));
  }
}

function acesToneMapChannel(x) {
  const v = Math.max(0, x * 1.06 * 0.6); // match renderer.toneMappingExposure = 1.06 + Three.js ACES pre-scale
  const a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
  const mapped = Math.min(1, Math.max(0, (v * (a * v + b)) / (v * (c * v + d) + e)));
  return mapped <= 0.0031308 ? mapped * 12.92 : 1.055 * Math.pow(mapped, 1 / 2.4) - 0.055;
}

function rgbSat(r, g, b) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  return mx > 1e-4 ? (mx - mn) / mx : 0;
}

function rgbLuma(r, g, b) {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * Automated catalog-wide far-level (L2 impostor) vs geometry-level (L0 & L1)
 * color, luminance, saturation, and alpha-coverage parity audit under identical lighting.
 */
function auditFarParity(opts = {}) {
  const size = opts.size || 256;
  const dist = opts.dist || 135;
  const angles = opts.angles || [0, Math.PI * 0.5, Math.PI, Math.PI * 1.5];
  const a2cMode = opts.alphaToCov ?? 0.0; // default 0.0 = low/med tier where rimSoft & cutout run
  const thresh = {
    dLuma: opts.maxDLuma ?? 0.035,
    dRgb: opts.maxDRgb ?? 0.050,
    dSat: opts.maxDSat ?? 0.075,
    covRatio: opts.maxCovRatio ?? 0.18,
  };

  renderer.extensions.get('EXT_color_buffer_float');
  const useFloat = Boolean(renderer.extensions.has('EXT_color_buffer_float'));
  const rt = new THREE.WebGLRenderTarget(size, size, {
    format: THREE.RGBAFormat,
    type: useFloat ? THREE.FloatType : THREE.UnsignedByteType,
    depthBuffer: true,
    stencilBuffer: false,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
  });
  const buf = useFloat ? new Float32Array(size * size * 4) : new Uint8Array(size * size * 4);
  const scalePx = useFloat ? 1.0 : (1.0 / 255.0);
  const auditCam = new THREE.PerspectiveCamera(20, 1.0, 1.0, dist * 4.0);

  const prevBg = scene.background;
  const prevFog = scene.fog;
  const prevGround = ground.visible;
  const prevTone = renderer.toneMapping;
  const prevShadows = renderer.shadowMap.enabled;
  const prevSunShadow = sun.castShadow;
  const prevRT = renderer.getRenderTarget();
  const prevClearCol = new THREE.Color();
  renderer.getClearColor(prevClearCol);
  const prevClearAlpha = renderer.getClearAlpha();
  const prevA2C = uniforms.uAlphaToCov.value;

  // Disable fog/sky/ground and near-cascade shadows so L0, L1, and L2 are measured under
  // identical far-LOD lighting (135 m sits outside the directional shadow cascade in drive.html).
  scene.background = null;
  scene.fog = null;
  ground.visible = false;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.shadowMap.enabled = false;
  sun.castShadow = false;
  // Keep RT alpha binary (non-MSAA RT) while testing the requested shader uAlphaToCov tier (0 = low/med, 1 = high/ultra)
  mats.foliageMat.alphaToCoverage = false;
  mats.foliageFarMat.alphaToCoverage = false;
  uniforms.uAlphaToCov.value = a2cMode;

  const measureLod = (name, info, lod, midY, span) => {
    clearStage();
    addLodInstance(name, info, lod, 0, 0, 0.0);
    stageGroup.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = false;
        o.receiveShadow = false;
      }
    });
    sun.target.position.set(0, midY, 0);
    sun.target.updateMatrixWorld();

    const fovRad = 2 * Math.atan((span * 0.58) / dist);
    auditCam.fov = THREE.MathUtils.radToDeg(fovRad);
    auditCam.near = Math.max(1.0, dist - span * 2.0);
    auditCam.far = dist + span * 2.5;
    auditCam.updateProjectionMatrix();

    let covSum = 0;
    let linR = 0, linG = 0, linB = 0;
    let srgbR = 0, srgbG = 0, srgbB = 0;
    let pxCount = 0;
    const totalPx = size * size * angles.length;

    for (let ai = 0; ai < angles.length; ai++) {
      const ang = angles[ai];
      auditCam.position.set(Math.sin(ang) * dist, midY + 1.5, Math.cos(ang) * dist);
      auditCam.lookAt(0, midY, 0);
      auditCam.updateMatrixWorld(true);

      renderer.setRenderTarget(rt);
      renderer.setClearColor(0x000000, 0.0);
      renderer.clear(true, true, false);
      renderer.render(scene, auditCam);
      renderer.readRenderTargetPixels(rt, 0, 0, size, size, buf);

      for (let i = 0; i < buf.length; i += 4) {
        const a = Math.min(1.0, Math.max(0.0, buf[i + 3] * scalePx));
        if (a > 0.04) {
          covSum += a;
          const r = Math.max(0, buf[i] * scalePx);
          const g = Math.max(0, buf[i + 1] * scalePx);
          const b = Math.max(0, buf[i + 2] * scalePx);
          linR += r * a; linG += g * a; linB += b * a;
          srgbR += acesToneMapChannel(r) * a;
          srgbG += acesToneMapChannel(g) * a;
          srgbB += acesToneMapChannel(b) * a;
          pxCount += a;
        }
      }
    }

    const inv = 1 / Math.max(1, pxCount);
    const r = srgbR * inv, g = srgbG * inv, b = srgbB * inv;
    return {
      cov: covSum / Math.max(1, totalPx),
      srgb: [r, g, b],
      lin: [linR * inv, linG * inv, linB * inv],
      luma: rgbLuma(r, g, b),
      sat: rgbSat(r, g, b),
    };
  };

  const rows = [];
  const treeNames = Object.keys(protos.species).filter((k) => {
    const sp = protos.species[k];
    return (sp.category === 'tree' || sp.category === 'palm') && sp.lods.length >= 3;
  });

  for (const name of treeNames) {
    const info = protos.species[name];
    const b0 = info.lods[0].bounds;
    const yMin = Math.max(-0.45, Number.isFinite(b0[1]) ? b0[1] : -0.35);
    const yMax = Number.isFinite(b0[4]) ? b0[4] : info.height;
    const midY = (yMin + yMax) * 0.5;
    const maxR = Math.max(Math.abs(b0[0] || 0), Math.abs(b0[3] || 0), Math.abs(b0[2] || 0), Math.abs(b0[5] || 0), info.radius || 2.0);
    const span = Math.max(yMax - yMin, maxR * 2.15, 3.0);

    const m0 = measureLod(name, info, 0, midY, span);
    const m1 = measureLod(name, info, 1, midY, span);
    const m2 = measureLod(name, info, 2, midY, span);

    const dLuma = m2.luma - m0.luma;
    const dRgb = Math.hypot(m2.srgb[0] - m0.srgb[0], m2.srgb[1] - m0.srgb[1], m2.srgb[2] - m0.srgb[2]);
    const dSat = m2.sat - m0.sat;
    const dLuma1 = m2.luma - m1.luma;
    const dRgb1 = Math.hypot(m2.srgb[0] - m1.srgb[0], m2.srgb[1] - m1.srgb[1], m2.srgb[2] - m1.srgb[2]);
    const covRatio = m2.cov / Math.max(1e-4, m0.cov);

    const flags = [];
    if (Math.abs(dLuma) > thresh.dLuma) flags.push(`dLuma=${dLuma >= 0 ? '+' : ''}${dLuma.toFixed(3)}`);
    if (dRgb > thresh.dRgb) flags.push(`dRgb=${dRgb.toFixed(3)}`);
    if (Math.abs(dSat) > thresh.dSat) flags.push(`dSat=${dSat >= 0 ? '+' : ''}${dSat.toFixed(3)}`);
    if (Math.abs(covRatio - 1.0) > thresh.covRatio) flags.push(`covRatio=${covRatio.toFixed(2)}`);

    rows.push({
      species: name,
      baked: impostorBySpecies.has(name),
      l0Rgb: m0.srgb.map((x) => Math.round(x * 255)),
      l1Rgb: m1.srgb.map((x) => Math.round(x * 255)),
      l2Rgb: m2.srgb.map((x) => Math.round(x * 255)),
      l0Luma: +m0.luma.toFixed(3),
      l1Luma: +m1.luma.toFixed(3),
      l2Luma: +m2.luma.toFixed(3),
      dLuma: +dLuma.toFixed(3),
      dLuma1: +dLuma1.toFixed(3),
      dRgb: +dRgb.toFixed(3),
      dRgb1: +dRgb1.toFixed(3),
      l0Sat: +m0.sat.toFixed(3),
      l2Sat: +m2.sat.toFixed(3),
      dSat: +dSat.toFixed(3),
      l0Cov: +m0.cov.toFixed(3),
      l1Cov: +m1.cov.toFixed(3),
      l2Cov: +m2.cov.toFixed(3),
      covRatio: +covRatio.toFixed(3),
      ok: flags.length === 0,
      flags,
    });
  }

  // Restore stage & renderer state
  clearStage();
  renderer.setRenderTarget(prevRT);
  renderer.setClearColor(prevClearCol, prevClearAlpha);
  renderer.toneMapping = prevTone;
  renderer.shadowMap.enabled = prevShadows;
  sun.castShadow = prevSunShadow;
  scene.background = prevBg;
  scene.fog = prevFog;
  ground.visible = prevGround;
  uniforms.uAlphaToCov.value = prevA2C;
  rt.dispose();

  const flagged = rows.filter((r) => !r.ok);
  return {
    dist,
    useFloat,
    a2cMode,
    thresholds: thresh,
    total: rows.length,
    passed: rows.length - flagged.length,
    flaggedCount: flagged.length,
    flagged: flagged.map((r) => ({ species: r.species, flags: r.flags, l0Rgb: r.l0Rgb, l1Rgb: r.l1Rgb, l2Rgb: r.l2Rgb, covRatio: r.covRatio })),
    rows,
  };
}

function renderFrame() {
  renderer.render(scene, camera);
}

let auditOverlayEl = null;
function setAuditOverlay(report) {
  if (!report) {
    if (auditOverlayEl) { auditOverlayEl.remove(); auditOverlayEl = null; }
    return;
  }
  if (!auditOverlayEl) {
    auditOverlayEl = document.createElement('div');
    auditOverlayEl.style.cssText = 'position:fixed;inset:12px;overflow:auto;background:rgba(12,16,22,0.92);color:#edf2f7;font:12px/1.35 ui-monospace,SFMono-Regular,Menlo,monospace;padding:12px 16px;border-radius:8px;border:1px solid rgba(255,255,255,0.18);z-index:20;';
    document.body.appendChild(auditOverlayEl);
  }
  const sw = (rgb) => `<span style="display:inline-block;width:18px;height:11px;vertical-align:middle;border:1px solid rgba(255,255,255,0.35);background:rgb(${rgb[0]},${rgb[1]},${rgb[2]})"></span>`;
  const rowHtml = report.rows.map((r) => {
    const badge = r.ok
      ? '<span style="color:#68d391;font-weight:700">PASS</span>'
      : `<span style="color:#fc8181;font-weight:700">FLAG: ${r.flags.join(' ')}</span>`;
    return `<tr><td style="padding:1px 8px 1px 0">${r.species}</td>`
      + `<td style="padding:1px 6px">${sw(r.l0Rgb)} [${r.l0Rgb.join(',')}]</td>`
      + `<td style="padding:1px 6px">${sw(r.l1Rgb)} [${r.l1Rgb.join(',')}]</td>`
      + `<td style="padding:1px 6px">${sw(r.l2Rgb)} [${r.l2Rgb.join(',')}]</td>`
      + `<td style="padding:1px 6px;text-align:right">${r.dLuma >= 0 ? '+' : ''}${r.dLuma.toFixed(3)}</td>`
      + `<td style="padding:1px 6px;text-align:right">${r.dRgb.toFixed(3)}</td>`
      + `<td style="padding:1px 6px;text-align:right">${r.dSat >= 0 ? '+' : ''}${r.dSat.toFixed(3)}</td>`
      + `<td style="padding:1px 6px;text-align:right">${r.covRatio.toFixed(3)}</td>`
      + `<td style="padding:1px 6px">${badge}</td></tr>`;
  }).join('');
  auditOverlayEl.innerHTML = `<div style="margin-bottom:8px;font-weight:700;font-size:13px">FAR-LOD PARITY AUDIT (dist=${report.dist}m, a2c=${report.a2cMode}) — ${report.passed}/${report.total} PASS, ${report.flaggedCount} FLAGGED | thresholds: |dLuma|&lt;=${report.thresholds.dLuma}, dRgb&lt;=${report.thresholds.dRgb}, |dSat|&lt;=${report.thresholds.dSat}, |covR-1|&lt;=${report.thresholds.covRatio}</div>`
    + `<table style="border-collapse:collapse;width:100%"><thead><tr style="border-bottom:1px solid rgba(255,255,255,0.22);text-align:left"><th>Species</th><th>L0</th><th>L1</th><th>L2 Impostor</th><th style="text-align:right">dLuma</th><th style="text-align:right">dRgb</th><th style="text-align:right">dSat</th><th style="text-align:right">covRatio</th><th>Status</th></tr></thead><tbody>${rowHtml}</tbody></table>`;
}

function showSpecies(name, mode = 'trio') {
  setAuditOverlay(null);
  clearStage();
  const info = protos.species[name];
  if (!info) throw new Error(`Unknown species: ${name}`);
  const isTree = (info.category === 'tree' || info.category === 'palm') && info.lods.length >= 3;
  const h = Math.max(1.8, info.height);
  const r = Math.max(1.2, info.radius);
  const l0 = info.lods[0];
  const l1 = info.lods[Math.min(1, info.lods.length - 1)];
  const l2 = info.lods[info.lods.length - 1];
  const hasBaked = !!(isTree && impostorBySpecies.has(name));

  if (mode === 'trio') {
    const gap = Math.max(r * 2.25, h * 0.72, 3.8);
    if (isTree) {
      addLodInstance(name, info, 0, -gap, 0, 0.15);
      addLodInstance(name, info, 1, 0, 0, 0.15);
      addLodInstance(name, info, 2, gap, 0, 0.15);
      stageGroup.add(makeHumanScale(-gap + Math.min(r * 0.55, 2.8), 1.2));
      labelsEl.innerHTML = '<span>L0 NEAR</span><span>L1 MID</span><span>L2 FAR (BAKED IMPOSTOR)</span>';
    } else {
      const bGap = Math.max(r * 2.4, h * 1.15, 3.4);
      addLodInstance(name, info, 0, -bGap * 0.5, 0, 0.15);
      addLodInstance(name, info, 1, bGap * 0.5, 0, 0.15);
      stageGroup.add(makeHumanScale(0, 1.4));
      labelsEl.innerHTML = '<span>L0 NEAR</span><span>L1 MID</span>';
    }
    const spanW = isTree ? (gap * 2 + r * 2.2) : (Math.max(r * 2.4, h * 1.15, 3.4) + r * 2.4);
    const fovRad = THREE.MathUtils.degToRad(34);
    const aspect = window.innerWidth / window.innerHeight;
    const distH = (h * 1.28) / (2 * Math.tan(fovRad * 0.5));
    const distW = (spanW * 1.08) / (2 * Math.tan(fovRad * 0.5) * aspect);
    const dist = Math.max(distH, distW, 7.5);
    camera.fov = 34;
    camera.updateProjectionMatrix();
    camera.position.set(0, h * 0.44 + 0.8, dist);
    camera.lookAt(0, h * 0.46, 0);
  } else if (mode === 'close_low') {
    // Trackside driver eye height looking slightly upward into lower crown & bough forks
    addLodInstance(name, info, 0, 0, 0, 0.15);
    stageGroup.add(makeHumanScale(Math.max(1.4, r * 0.45), 0.5));
    const dist = Math.max(r * 1.55, h * 0.62, 4.8);
    camera.fov = 46;
    camera.updateProjectionMatrix();
    camera.position.set(dist * 0.25, Math.min(2.0, h * 0.28), dist);
    camera.lookAt(0, h * 0.42, 0);
    labelsEl.innerHTML = `<span>L0 ROADSIDE CLOSE-UP (LOW ANGLE: ${name})</span>`;
  } else if (mode === 'back') {
    addLodInstance(name, info, 0, 0, 0, Math.PI + 0.15);
    const dist = Math.max(r * 2.0, h * 1.15, 7.0);
    camera.fov = 38;
    camera.updateProjectionMatrix();
    camera.position.set(0, h * 0.48, dist);
    camera.lookAt(0, h * 0.48, 0);
    labelsEl.innerHTML = `<span>L0 BACK VIEW (${name})</span>`;
  }

  sun.target.position.set(0, h * 0.35, 0);
  sun.target.updateMatrixWorld();

  const l0Str = `L0: ${l0.totalTris} tris (w${l0.woodTris}/f${l0.foliageTris})`;
  const l1Str = `L1: ${l1.totalTris} tris (w${l1.woodTris}/f${l1.foliageTris})`;
  const l2Str = isTree ? `L2: ${hasBaked ? '2 tris baked 12-angle' : `${l2.totalTris} tris fallback`}` : 'L2: n/a (bush)';
  hudEl.textContent = `${name} [${mode}]  |  h=${h.toFixed(1)}m  r=${r.toFixed(1)}m  sink=${l0.bounds[1].toFixed(1)}m\n${l0Str}   |   ${l1Str}   |   ${l2Str}`;

  currentInfo = {
    name, mode, height: +h.toFixed(2), radius: +r.toFixed(2), sink: +l0.bounds[1].toFixed(2),
    l0Tris: l0.totalTris, l0Wood: l0.woodTris, l0Fol: l0.foliageTris,
    l1Tris: l1.totalTris, l1Wood: l1.woodTris, l1Fol: l1.foliageTris,
    l2Tris: hasBaked ? 2 : l2.totalTris, bakedImpostor: hasBaked,
  };
  renderFrame();
  renderFrame();
  return currentInfo;
}

async function init() {
  for (const [modPath, expName] of extraModules) {
    try {
      const m = await import(modPath);
      if (m && m[expName]) registerFloraSpecies(m[expName]);
    } catch (_) {
      // Optional family file not yet created
    }
  }

  protos = buildFloraPrototypes(THREE);
  const atlases = getFloraAtlases(THREE);
  const sunDir = sun.position.clone().normalize();
  uniforms = {
    uTime: { value: 0 },
    uWindStrength: { value: 0.0 },
    uWindDir: { value: new THREE.Vector2(1, 0) },
    uSunDir: { value: sunDir },
    uSunColor: { value: new THREE.Color(0xfff4df).multiplyScalar(1.22) },
    uGroundColor: { value: new THREE.Color(0x4c5d36) },
    uHazeColor: { value: new THREE.Color(0xb6d2ea) },
    uNightFactor: { value: 0.0 },
    uAlphaToCov: { value: 0.0 },
    uImpostorAlbedo: { value: null },
    uImpostorNormal: { value: null },
    uImpostorRows: { value: 1.0 },
    uImpostorCols: { value: 12.0 },
    uHasImpostor: { value: 0.0 },
  };
  mats = createFloraMaterials(uniforms, atlases);

  // Bake real 12-angle impostors for ALL registered tree & palm species (or filtered list via ?only=a,b,c)
  const only = Q.get('only') ? Q.get('only').split(',').filter(Boolean) : null;
  const allTrees = Object.keys(protos.species).filter((k) => {
    const sp = protos.species[k];
    if ((sp.category !== 'tree' && sp.category !== 'palm') || sp.lods.length < 3) return false;
    return !only || only.includes(k);
  });
  // Bake real 12-angle impostors in chunks of 4 (impostor-baker caps 4 rows per atlas)
  for (let i = 0; i < allTrees.length; i += 4) {
    const chunk = allTrees.slice(i, i + 4);
    const bake = await bakeSpeciesImpostors(THREE, renderer, chunk, protos, atlases);
    if (bake && bake.speciesMeta) {
      for (const k of chunk) {
        if (bake.speciesMeta[k]) impostorBySpecies.set(k, { bake, meta: bake.speciesMeta[k] });
      }
    }
  }

  let lastAudit = null;
  window.__sheet = {
    show: showSpecies,
    species: () => Object.keys(protos.species),
    auditFarParity: (opts = {}) => {
      lastAudit = auditFarParity(opts);
      currentInfo = lastAudit;
      if (opts.showTable !== false) setAuditOverlay(lastAudit);
      hudEl.textContent = `FAR-LOD PARITY AUDIT (dist=${lastAudit.dist}m, a2c=${lastAudit.a2cMode}): ${lastAudit.passed}/${lastAudit.total} PASS | ${lastAudit.flaggedCount} FLAGGED`;
      return lastAudit;
    },
  };
  window.__stats = () => currentInfo;

  if (Q.get('audit') === '1') {
    window.__sheet.auditFarParity({
      dist: +(Q.get('dist') || 135),
      alphaToCov: +(Q.get('a2c') || 0),
    });
  } else {
    const first = Q.get('sp') || (only ? only[0] : 'conifer_stone_pine');
    showSpecies(first, Q.get('mode') || 'trio');
  }
  window.__ready = true;
}

init().catch((err) => {
  console.error('[species-sheet]', err);
  window.__ready = false;
});
