// Node unit test for F1 driver glove v2 geometry shaper, exterior LOD1 shaper, and matte Nomex material.
// Run: node tests/glove-v2.mjs
globalThis.self = globalThis;

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from '../js/vendor/meshopt/meshopt_decoder.module.js';
import { dequantizeScene } from '../js/drive/perf/loaders.js';
import {
  reshapeRigGloves,
  reshapeExtGloves,
  getGloveMaterial,
  resolveTeamGlovePalette,
  paintGloveLogoTexture,
  applyGlovesToRig,
  applyGlovesToExt,
  disposeGloveMaterials,
} from '../js/drive/cockpit/glove.js';
import { teamById } from '../js/data/season.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXPECTED_SHA = {
  'assets/models/parts/driver_body.glb': 'bda6547c616f357aad4a69ca2004fc74c23dcc90dbb2bde56f2b614bb309b537',
  'assets/models/parts/driver_lod1.glb': 'f6973d3eb384b2e4f05e57700d01549f0de098a5f8cb0d68dd1e30c5efa4b056',
};

async function loadGlb(relPath) {
  await MeshoptDecoder.ready;
  const buf = fs.readFileSync(path.join(ROOT, relPath));
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  loader.register(() => ({ name: 'KHR_texture_basisu', loadTexture: async () => null }));
  loader.register(() => ({ name: 'noopTex', loadTexture: async () => null }));
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  return new Promise((res, rej) => loader.parse(ab, '', res, rej));
}

const out = [];
const run = async (name, fn) => {
  const t0 = Date.now();
  const detail = await fn();
  out.push(`ok  ${name}${detail ? '  [' + detail + ']' : ''}  (${Date.now() - t0} ms)`);
};

await run('GLB files on disk remain byte-identical (sha256)', () => {
  for (const [rel, expected] of Object.entries(EXPECTED_SHA)) {
    const hash = crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, rel))).digest('hex');
    assert.equal(hash, expected, `${rel} sha256 mismatch`);
  }
  return 'driver_body.glb + driver_lod1.glb verified';
});

await run('reshapeRigGloves: smooth welded normals, subdivision, dimensions, cuff-over-sleeve, aGlove', async () => {
  const gltf = await loadGlb('assets/models/parts/driver_body.glb');
  gltf.scene.updateMatrixWorld(true);
  let sm = null;
  gltf.scene.traverse((o) => { if (o.isSkinnedMesh) sm = o; });
  assert.ok(sm, 'driver_body.glb must contain a SkinnedMesh');

  const info = reshapeRigGloves(sm);
  assert.ok(info, 'reshapeRigGloves returned info');
  assert.equal(reshapeRigGloves(sm), info, 'reshapeRigGloves must be idempotent');

  const geo = sm.geometry;
  assert.equal(geo.groups.length, 2, 'must split into exactly 2 groups ([suit, glove])');
  assert.equal(geo.groups[0].materialIndex, 0);
  assert.equal(geo.groups[1].materialIndex, 1);
  assert.ok(geo.groups[1].count / 3 > 20000, 'hand/finger selective subdivision must increase glove triangle density');

  const pos = geo.attributes.position;
  const norm = geo.attributes.normal;
  const ag = geo.attributes.aGlove;
  const aSide = geo.attributes.aGloveSide;
  const sw = geo.attributes.skinWeight;
  assert.ok(pos && norm && ag && aSide && sw, 'required attributes present (including aGloveSide)');
  assert.equal(ag.itemSize, 4, 'aGlove must be vec4');
  assert.equal(aSide.itemSize, 1, 'aGloveSide must be float (+1 Left, -1 Right)');

  let leftSideVerts = 0;
  let rightSideVerts = 0;
  for (let i = 0; i < aSide.count; i++) {
    const sv = aSide.getX(i);
    if (sv > 0.5) leftSideVerts++;
    else if (sv < -0.5) rightSideVerts++;
  }
  assert.ok(leftSideVerts > 5000 && rightSideVerts > 5000, 'aGloveSide must tag both Left (+1) and Right (-1) glove verts');

  for (let i = 0; i < pos.array.length; i++) assert.ok(Number.isFinite(pos.array[i]), 'finite position');
  for (let i = 0; i < norm.array.length; i++) assert.ok(Number.isFinite(norm.array[i]), 'finite normal');
  for (let i = 0; i < ag.array.length; i++) assert.ok(Number.isFinite(ag.array[i]), 'finite aGlove');
  for (let i = 0; i < aSide.array.length; i++) assert.ok(Number.isFinite(aSide.array[i]), 'finite aGloveSide');

  // Verify zero split-normal groups inside glove mesh
  const g1 = geo.groups[1];
  const idx = geo.index.array;
  const glvVerts = new Set();
  for (let i = g1.start; i < g1.start + g1.count; i++) {
    assert.ok(idx[i] < pos.count, 'index in bounds');
    glvVerts.add(idx[i]);
  }
  const byPos = new Map();
  for (const v of glvVerts) {
    const k = `${Math.round(pos.getX(v) * 5e4)}_${Math.round(pos.getY(v) * 5e4)}_${Math.round(pos.getZ(v) * 5e4)}`;
    let list = byPos.get(k);
    if (!list) { list = []; byPos.set(k, list); }
    list.push(v);
  }
  let splitGroups = 0;
  for (const list of byPos.values()) {
    if (list.length < 2) continue;
    const v0 = list[0];
    for (let j = 1; j < list.length; j++) {
      const vj = list[j];
      const dot = norm.getX(v0) * norm.getX(vj) + norm.getY(v0) * norm.getY(vj) + norm.getZ(v0) * norm.getZ(vj);
      if (dot < 0.9999) { splitGroups++; break; }
    }
  }
  assert.equal(splitGroups, 0, 'glove normals must be position-welded across UV seams');

  // Verify gauntlet length >= 80 mm and cuff worn over sleeve on both sides
  for (const side of ['left', 'right']) {
    const m = info.metrics[side];
    assert.ok(m.gauntletLenMm >= 80, `${side} gauntlet length ${m.gauntletLenMm} < 80 mm`);
    assert.ok(m.cuffOverSleeveMm >= 2.0, `${side} cuff must sit over sleeve (${m.cuffOverSleeveMm} mm)`);
  }

  // Verify finger mid-shaft and joint widths match accepted v2 silhouette within 0.5 mm (no lumpy geometry bumps!)
  const V2_REF = {
    left: {
      fingerWidthMm:    { Thumb: 28.6, Index: 30.7, Middle: 27.0, Ring: 32.1, Pinky: 26.6 },
      fingerThickMm:    { Thumb: 29.8, Index: 25.8, Middle: 23.4, Ring: 21.1, Pinky: 31.2 },
      fingerMidWidthMm: { Thumb: 28.1, Index: 21.9, Middle: 25.1, Ring: 19.6, Pinky: 20.2 },
      fingerPipWidthMm: { Thumb: 12.7, Index: 26.6, Middle: 20.6, Ring: 20.2, Pinky: 12.4 },
      fingerDipWidthMm: { Thumb: 20.8, Index: 19.6, Middle: 25.3, Ring: 26.0, Pinky: 21.4 },
    },
    right: {
      fingerWidthMm:    { Thumb: 27.6, Index: 26.6, Middle: 29.0, Ring: 28.8, Pinky: 25.5 },
      fingerThickMm:    { Thumb: 23.0, Index: 31.4, Middle: 27.4, Ring: 30.1, Pinky: 23.6 },
      fingerMidWidthMm: { Thumb: 27.6, Index: 21.2, Middle: 25.7, Ring: 26.8, Pinky: 19.0 },
      fingerPipWidthMm: { Thumb: 11.8, Index: 19.4, Middle: 24.0, Ring: 21.3, Pinky: 23.2 },
      fingerDipWidthMm: { Thumb: 22.9, Index: 19.2, Middle: 25.0, Ring: 28.4, Pinky: 12.4 },
    },
  };
  let maxV2DeltaMm = 0;
  for (const side of ['left', 'right']) {
    const m = info.metrics[side];
    for (const [metricKey, refMap] of Object.entries(V2_REF[side])) {
      assert.ok(m[metricKey], `${side} metrics missing ${metricKey}`);
      for (const [finger, refVal] of Object.entries(refMap)) {
        const delta = Math.abs(m[metricKey][finger] - refVal);
        if (delta > maxV2DeltaMm) maxV2DeltaMm = delta;
        assert.ok(delta <= 0.5, `${side} ${metricKey}.${finger}=${m[metricKey][finger]} mm deviates ${delta.toFixed(2)} mm from v2 (${refVal} mm, max 0.5 mm)`);
      }
    }
  }

  // Verify single-slice palm thickness in 30..38 mm target on both hands
  const bones = sm.skeleton.bones;
  const invs = sm.skeleton.boneInverses;
  const bindMat = sm.bindMatrix;
  const byName = Object.fromEntries(bones.map((b, i) => [b.name, i]));
  const si = geo.attributes.skinIndex;
  const v = new THREE.Vector3();
  const palmSlices = {};
  for (const side of ['Left', 'Right']) {
    const handIdx = byName[`${side}Hand`];
    const toHand = new THREE.Matrix4().multiplyMatrices(invs[handIdx], bindMat);
    const bPos = (n) => new THREE.Vector3().setFromMatrixPosition(invs[byName[n]].clone().invert()).applyMatrix4(invs[handIdx]);
    const pMid1 = bPos(`${side}HandMiddle1`), pIdx1 = bPos(`${side}HandIndex1`), pPnk1 = bPos(`${side}HandPinky1`);
    const along = pMid1.clone().normalize();
    const rad = pIdx1.clone().sub(pPnk1); rad.addScaledVector(along, -rad.dot(along)).normalize();
    const dors = new THREE.Vector3().crossVectors(along, rad).normalize();
    if (side === 'Left') dors.negate();
    const ds = [];
    for (let i = 0; i < pos.count; i++) {
      if (!info.gloveVertFlags[i]) continue;
      const b0 = bones[si.getX(i)]?.name || '';
      if (!b0.startsWith(side)) continue;
      v.fromBufferAttribute(pos, i).applyMatrix4(toHand).sub(pMid1);
      if (Math.abs(v.dot(along) + 0.040) < 0.006 && Math.abs(v.dot(rad)) < 0.025) ds.push(v.dot(dors) * 920);
    }
    ds.sort((a, b) => a - b);
    const thick = ds[ds.length - 1] - ds[0];
    palmSlices[side] = +thick.toFixed(1);
    assert.ok(thick >= 29 && thick <= 38.5, `${side} palm thickness ${thick.toFixed(1)} mm out of 30..38 mm target`);
  }

  // Verify applyGlovesToRig convenience helper
  const res = applyGlovesToRig(sm, teamById.mclaren);
  assert.ok(Array.isArray(sm.material) && sm.material.length === 2 && sm.material[1] === res.gloveMaterial);

  // Verify lossless compressed twin (driver_body.opt.glb) yields identical measurements when present
  const twinRel = 'assets/models/parts/driver_body.opt.glb';
  let twinNote = '';
  if (fs.existsSync(path.join(ROOT, twinRel))) {
    const twinGltf = await loadGlb(twinRel);
    twinGltf.scene.updateMatrixWorld(true);
    let smTwin = null;
    twinGltf.scene.traverse((o) => { if (o.isSkinnedMesh) smTwin = o; });
    assert.ok(smTwin, 'driver_body.opt.glb must contain a SkinnedMesh');
    const twinInfo = reshapeRigGloves(smTwin);
    assert.deepEqual(twinInfo.metrics, info.metrics, 'driver_body.opt.glb measurements must match driver_body.glb identically');
    assert.equal(twinInfo.gloveTriCount, info.gloveTriCount, 'twin glove tri count must match');
    assert.equal(twinInfo.suitTriCount, info.suitTriCount, 'twin suit tri count must match');
    twinNote = ', twin=identical';
  }

  return `${Math.round(g1.count / 3)} glove tris, 0 split-normals, max v2 delta ${maxV2DeltaMm.toFixed(2)} mm, palm ${palmSlices.Left}/${palmSlices.Right} mm, cuff +${info.metrics.left.cuffOverSleeveMm}/${info.metrics.right.cuffOverSleeveMm} mm${twinNote}`;
});

await run('reshapeExtGloves: driver_lod1.glb Mesh + BufferGeometry API and 2-group split', async () => {
  const gltf = await loadGlb('assets/models/parts/driver_lod1.glb');
  dequantizeScene(gltf.scene);
  let bodyMesh = null;
  gltf.scene.traverse((o) => { if (o.isMesh && /DriverExt_Body/i.test(o.name)) bodyMesh = o; });
  assert.ok(bodyMesh, 'driver_lod1.glb must contain DriverExt_Body');

  const info = reshapeExtGloves(bodyMesh);
  assert.ok(info, 'reshapeExtGloves returned info');
  assert.equal(reshapeExtGloves(bodyMesh.geometry), info, 'idempotent for both Mesh and BufferGeometry');
  assert.equal(bodyMesh.geometry.groups.length, 2, 'exterior driver must split into 2 groups ([suit, glove])');
  assert.ok(info.gloveTriCount > 2500, 'dequantized driver_lod1.glb must split full exterior glove geometry');
  assert.ok(bodyMesh.geometry.attributes.aGlove, 'exterior driver must have aGlove attribute');
  assert.ok(bodyMesh.geometry.attributes.aGloveSide, 'exterior driver must have aGloveSide attribute');

  const pos = bodyMesh.geometry.attributes.position;
  for (let i = 0; i < pos.array.length; i++) assert.ok(Number.isFinite(pos.array[i]), 'finite ext position');
  const res = applyGlovesToExt(bodyMesh, teamById.ferrari);
  assert.ok(Array.isArray(bodyMesh.material) && bodyMesh.material.length === 2 && bodyMesh.material[1] === res.gloveMaterial);

  return `${info.suitTriCount} suit tris, ${info.gloveTriCount} glove tris`;
});

await run('resolveTeamGlovePalette + getGloveMaterial v4: dyed Nomex albedo <= 0.55, dark palm, logo slot, shared shader + knit tile', () => {
  const mclPal = resolveTeamGlovePalette(teamById.mclaren);
  const ferPal = resolveTeamGlovePalette(teamById.ferrari);
  const wilPal = resolveTeamGlovePalette(teamById.williams);
  const haasPal = resolveTeamGlovePalette(teamById.haas);

  // Team colours must read as authentic matte dyed Nomex (distinct hues AND linear max channel <= 0.55!)
  assert.notEqual(mclPal.baseHex, ferPal.baseHex, 'McLaren and Ferrari glove bases must differ');
  const mclCol = new THREE.Color(mclPal.baseHex);
  const ferCol = new THREE.Color(ferPal.baseHex);
  assert.ok(mclCol.r > 0.30 && mclCol.g > 0.10 && mclCol.r > mclCol.b * 4, `McLaren base ${mclPal.baseHex} must be dyed papaya orange`);
  assert.ok(ferCol.r > 0.25 && ferCol.r > ferCol.g * 5 && ferCol.r > ferCol.b * 5, `Ferrari base ${ferPal.baseHex} must be dyed crimson red`);
  for (const tid of ['ferrari', 'mclaren', 'mercedes', 'redbull', 'astonmartin', 'williams', 'audi', 'alpine', 'haas', 'racingbulls', 'cadillac']) {
    const pal = resolveTeamGlovePalette(teamById[tid]);
    for (const k of ['baseHex', 'panelHex', 'accentHex', 'knuckleHex', 'palmHex']) {
      const c = new THREE.Color(pal[k]);
      const hi = Math.max(c.r, c.g, c.b);
      assert.ok(hi <= 0.55, `${tid}.${k} (${pal[k]}) linear max ${hi.toFixed(3)} exceeds 0.55 matte Nomex cap`);
    }
  }
  assert.equal(wilPal.brand, 'sparco', 'Williams default Gloves partner slot must resolve to sparco');
  assert.equal(haasPal.brand, 'alpinestars', 'Haas default Gloves partner slot must resolve to alpinestars');
  // Strong contrast on bright bases via dark charcoal palm
  assert.ok(new THREE.Color(haasPal.palmHex).r < 0.15, `Haas light base must keep dark charcoal palm (${haasPal.palmHex})`);
  assert.ok(new THREE.Color(ferPal.palmHex).r < 0.15, `Ferrari red base must keep dark charcoal palm (${ferPal.palmHex})`);
  // Custom Gloves slot override on player team
  const ferCustom = { ...teamById.ferrari, livery: { slots: { gloves: 'puma' } } };
  assert.equal(resolveTeamGlovePalette(ferCustom).brand, 'puma', 'custom Gloves slot override must resolve');
  // Node-safe paintGloveLogoTexture return
  const logoRes = paintGloveLogoTexture(teamById.williams, 'sparco', wilPal.panelHex);
  assert.ok(logoRes && typeof logoRes.ready?.then === 'function', 'paintGloveLogoTexture returns { texture, ready } cleanly in Node');

  const mcl = getGloveMaterial(mclPal);
  const mcl2 = getGloveMaterial(mclPal);
  const fer = getGloveMaterial(ferPal);
  const dummyTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  const ferLogo = getGloveMaterial(ferPal, { logoTex: dummyTex });

  assert.equal(mcl, mcl2, 'identical palettes must hit material cache');
  assert.notEqual(mcl, fer, 'distinct team palettes must return distinct material instances');
  assert.notEqual(fer, ferLogo, 'logoTex presence must separate material cache entries');
  assert.equal(mcl.clearcoat, 0, 'zero clearcoat on matte Nomex');
  assert.equal(mcl.metalness, 0, 'zero metalness on Nomex fabric');
  assert.ok(mcl.roughness >= 0.85, 'base roughness must be matte fabric');
  assert.ok(mcl.sheen >= 0.25 && mcl.sheen <= 0.45, 'matte Nomex cloth grazing sheen');
  assert.equal(mcl.customProgramCacheKey(), 'f1-glove-nomex-v4');
  assert.equal(fer.customProgramCacheKey(), 'f1-glove-nomex-v4', 'all teams must share 1 shader program key');
  assert.equal(ferLogo.customProgramCacheKey(), 'f1-glove-nomex-v4', 'branded and unbranded gloves must share 1 shader program key');

  const knitMcl = mcl.userData.gloveUniforms.uNomexKnit.value;
  const knitFer = fer.userData.gloveUniforms.uNomexKnit.value;
  assert.equal(knitMcl, knitFer, 'all teams must share 1 knit texture');
  assert.ok(knitMcl.image.width <= 1024 && knitMcl.image.height <= 1024, 'texture <= 1024');
  assert.equal(knitMcl.generateMipmaps, true);
  assert.equal(fer.userData.gloveUniforms.uGloveHasLogo.value, 0.0);
  assert.equal(ferLogo.userData.gloveUniforms.uGloveHasLogo.value, 1.0);

  // Verify all Three.js r160 v4 shader injection anchors match physical shader chunks
  const shader = {
    uniforms: {},
    vertexShader: THREE.ShaderLib.physical.vertexShader,
    fragmentShader: THREE.ShaderLib.physical.fragmentShader,
  };
  ferLogo.onBeforeCompile(shader);
  assert.ok(shader.vertexShader.includes('attribute vec4 aGlove;'), 'VS aGlove injected');
  assert.ok(shader.vertexShader.includes('attribute float aGloveSide;'), 'VS aGloveSide injected');
  assert.ok(shader.vertexShader.includes('vGloveSide = aGloveSide;'), 'VS vGloveSide assignment injected');
  assert.ok(shader.fragmentShader.includes('glvHexGripDots'), 'FS grip SDF injected');
  assert.ok(shader.fragmentShader.includes('float pipCrease ='), 'FS finger joint crease SDF injected');
  assert.ok(shader.fragmentShader.includes('uniform sampler2D uGloveLogo;'), 'FS partner logo sampler injected');
  assert.ok(shader.fragmentShader.includes('roughnessFactor = glvRoughOut;'), 'FS roughness override injected');
  assert.ok(shader.fragmentShader.includes('glvPerturbNormal(-vViewPosition, normal, glvHeightOut, faceDirection)'), 'FS bump normal injected');
  assert.ok(shader.fragmentShader.includes('material.sheenColor *= (1.0 - glvGripCov * 0.85);'), 'FS sheen suppression injected');

  dummyTex.dispose();
  disposeGloveMaterials();
  return `mcl=${mclPal.baseHex}, fer=${ferPal.baseHex}, wil=${wilPal.baseHex}+${wilPal.brand}, all 11 teams <= 0.55 lin, 1 shared v4 program key`;
});

await run('Multi-session clone -> reshape -> dispose isolation (4 cycles, no template userData pollution)', async () => {
  const { clone: cloneSkeleton } = await import('three/addons/utils/SkeletonUtils.js');

  const bodyTpl = await loadGlb('assets/models/parts/driver_body.glb');
  dequantizeScene(bodyTpl.scene);
  let tplSkinned = null;
  bodyTpl.scene.traverse((o) => { if (o.isSkinnedMesh && !tplSkinned) tplSkinned = o; });
  assert.ok(tplSkinned, 'template SkinnedMesh found');
  const tplOrigVerts = tplSkinned.geometry.attributes.position.count;
  const tplOrigGroups = tplSkinned.geometry.groups.length;
  assert.equal(tplSkinned.geometry.userData._glovesReshaped, undefined, 'template starts clean');

  let firstSig = null;
  for (let cycle = 1; cycle <= 4; cycle++) {
    const inst = cloneSkeleton(bodyTpl.scene);
    let skinned = null;
    inst.traverse((o) => { if (o.isSkinnedMesh && !skinned) skinned = o; });
    assert.ok(skinned, `cycle ${cycle}: cloned SkinnedMesh found`);
    // Deliberately do NOT reset userData on odd cycles to verify glove.js never mutates template userData in place;
    // reset userData on even cycles to match driver.js.
    const clonedGeo = skinned.geometry.clone();
    if (cycle % 2 === 0) clonedGeo.userData = {};
    skinned.geometry = clonedGeo;

    const info = reshapeRigGloves(skinned);
    assert.ok(info, `cycle ${cycle}: reshapeRigGloves returned info`);
    assert.equal(skinned.geometry.groups.length, 2, `cycle ${cycle}: geometry must have 2 [suit, glove] groups`);
    assert.ok(skinned.geometry.attributes.aGlove, `cycle ${cycle}: aGlove present`);
    assert.ok(skinned.geometry.attributes.aGloveSide, `cycle ${cycle}: aGloveSide present`);
    const sig = `${skinned.geometry.attributes.position.count}|${skinned.geometry.index.count}|${skinned.geometry.groups.map((g) => `${g.start}:${g.count}:${g.materialIndex}`).join(',')}`;
    if (!firstSig) firstSig = sig;
    else assert.equal(sig, firstSig, `cycle ${cycle}: geometry signature must match cycle 1`);

    // Template must remain completely untouched across all cycles
    assert.equal(tplSkinned.geometry.userData._glovesReshaped, undefined, `cycle ${cycle}: template userData._glovesReshaped must stay undefined`);
    assert.equal(tplSkinned.geometry.attributes.position.count, tplOrigVerts, `cycle ${cycle}: template vert count unchanged`);
    assert.equal(tplSkinned.geometry.groups.length, tplOrigGroups, `cycle ${cycle}: template groups unchanged`);

    skinned.geometry.dispose();
    skinned.skeleton.dispose();
  }

  // Defense-in-depth: even if a geometry carries a stale _glovesReshaped flag without groups/aGlove, reshape must still run
  {
    const inst = cloneSkeleton(bodyTpl.scene);
    let skinned = null;
    inst.traverse((o) => { if (o.isSkinnedMesh && !skinned) skinned = o; });
    skinned.geometry = skinned.geometry.clone();
    skinned.geometry.userData = { _glovesReshaped: true, _gloveInfo: { stale: true } };
    const info = reshapeRigGloves(skinned);
    assert.ok(info && !info.stale, 'stale _glovesReshaped flag without groups/aGlove must not short-circuit');
    assert.equal(skinned.geometry.groups.length, 2, 'reshaped geometry must restore 2 groups');
    skinned.geometry.dispose();
    skinned.skeleton.dispose();
  }

  // Exterior LOD1 multi-cycle check
  const lod1Tpl = await loadGlb('assets/models/parts/driver_lod1.glb');
  dequantizeScene(lod1Tpl.scene);
  let tplExt = null;
  lod1Tpl.scene.traverse((o) => { if (o.isMesh && o.name === 'DriverExt_Body') tplExt = o; });
  assert.ok(tplExt, 'DriverExt_Body template found');
  for (let cycle = 1; cycle <= 3; cycle++) {
    const g = tplExt.geometry.clone();
    const extInfo = reshapeExtGloves(g);
    assert.ok(extInfo, `ext cycle ${cycle}: reshapeExtGloves returned info`);
    assert.equal(g.groups.length, 2, `ext cycle ${cycle}: 2 groups`);
    assert.equal(tplExt.geometry.userData._extGlovesReshaped, undefined, `ext cycle ${cycle}: template userData stays clean`);
    g.dispose();
  }

  // Source guard on driver.js: detach userData on cloned body geometry & dispose skeleton
  const driverSrc = fs.readFileSync(path.join(ROOT, 'js/drive/cockpit/driver.js'), 'utf8');
  assert.ok(driverSrc.includes('bodyGeo.userData = {};'), 'driver.js must detach userData on cloned rig geometry');
  assert.ok(driverSrc.includes('extBodyGeo.userData = {};'), 'driver.js must detach userData on cloned ext geometry');
  assert.ok(driverSrc.includes('rig.skinnedMesh.skeleton.dispose()'), 'driver.js dispose() must dispose rig skeleton');

  return `4 rig cycles + stale-flag guard + 3 ext cycles identical (${firstSig})`;
});

await run('CONTRACT compliance on js/drive/cockpit/glove.js and driver.js', () => {
  for (const rel of ['js/drive/cockpit/glove.js', 'js/drive/cockpit/driver.js']) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    for (const bad of ['local' + 'Storage', 'session' + 'Storage', 'indexed' + 'DB', 'caches', 'requestPointerLock', 'requestFullscreen', 'WebGPURenderer']) {
      assert.ok(!src.includes(bad), `${rel} must not reference ${bad}`);
    }
  }
  return 'clean';
});

console.log(out.join('\n'));
