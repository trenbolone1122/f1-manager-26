// Pure-logic unit tests for shared asset loaders, GLB dequantization, compressed VRAM accounting,
// and the deploy exclude-vs-trace safety guard.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

// Mirror index.html's import map for bare 'three/addons/*' specifiers under plain Node.
const hookSource = `
export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('three/addons/')) {
    return nextResolve('three/examples/jsm/' + specifier.slice('three/addons/'.length), context);
  }
  return nextResolve(specifier, context);
}
`;
register('data:text/javascript,' + encodeURIComponent(hookSource));

const THREE = await import('three');
const loaders = await import('../js/drive/perf/loaders.js');
const gpuMod = await import('../js/drive/perf/gpu.js');
const govMod = await import('../js/drive/perf/governor.js');
const sceneryQual = await import('../js/scenery/quality.js');
const { estimateTextureBytes } = await import('../js/drive/perf/budget.js');
const deployGuard = await import('../tools/check_deploy_exclude.mjs');

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log('PASS', name);
}

test('normalizeAssetKey strips origin, leading dots/slashes, query and hash', () => {
  assert.equal(
    loaders.normalizeAssetKey('http://127.0.0.1:4173/assets/textures/car/tyre_albedo.png?v=2#frag'),
    'assets/textures/car/tyre_albedo.png'
  );
  assert.equal(
    loaders.normalizeAssetKey('../../../assets/models/parts/car_body.glb'),
    'assets/models/parts/car_body.glb'
  );
  assert.equal(loaders.normalizeAssetKey('assets/textures/road/asphalt.jpg'), 'assets/textures/road/asphalt.jpg');
});

test('ktx2UrlFor maps manifest entries and preserves fallback for non-manifest textures', () => {
  const manifest = new Set(['assets/textures/car/tyre_albedo.png']);
  assert.equal(
    loaders.ktx2UrlFor('http://host/assets/textures/car/tyre_albedo.png?x=1', manifest),
    'http://host/assets/textures/car/tyre_albedo.ktx2?x=1'
  );
  assert.equal(
    loaders.ktx2UrlFor('http://host/assets/textures/road/kerb_detail_mask.png', manifest),
    null
  );
  assert.equal(
    loaders.ktx2UrlFor('http://host/assets/textures/car/tyre_albedo.ktx2', manifest),
    'http://host/assets/textures/car/tyre_albedo.ktx2'
  );
});

test('trimCompressedMipmaps drops top mips exceeding maxDim while keeping at least one level', () => {
  const tex = {
    isCompressedTexture: true,
    mipmaps: [
      { width: 2048, height: 2048, data: new Uint8Array(4) },
      { width: 1024, height: 1024, data: new Uint8Array(4) },
      { width: 512, height: 512, data: new Uint8Array(4) },
      { width: 256, height: 256, data: new Uint8Array(4) },
    ],
    image: { width: 2048, height: 2048 },
    needsUpdate: false,
  };
  loaders.trimCompressedMipmaps(tex, 512);
  assert.equal(tex.mipmaps.length, 2);
  assert.equal(tex.mipmaps[0].width, 512);
  assert.equal(tex.image.width, 512);
  assert.equal(tex.needsUpdate, true);

  // Never empties mip chain even if maxDim is smaller than smallest mip
  loaders.trimCompressedMipmaps(tex, 16);
  assert.equal(tex.mipmaps.length, 1);
  assert.equal(tex.mipmaps[0].width, 256);
});

test('computeLoadProgress blends item completion and byte completion smoothly in [0,1]', () => {
  assert.deepEqual(loaders.computeLoadProgress([]), {
    loadedItems: 0, totalItems: 0, loadedBytes: 0, totalBytes: 0, pct: 0,
  });
  const itemOnly = loaders.computeLoadProgress([
    { done: true, loaded: 0, total: 0 },
    { done: false, loaded: 0, total: 0 },
  ]);
  assert.equal(itemOnly.pct, 0.5);
  assert.equal(itemOnly.loadedItems, 1);
  assert.equal(itemOnly.totalItems, 2);

  const allKnown = loaders.computeLoadProgress([
    { done: true, loaded: 600, total: 600 },
    { done: false, loaded: 200, total: 400 },
  ]);
  assert.equal(allKnown.pct, 0.8);
  assert.equal(allKnown.loadedBytes, 800);
  assert.equal(allKnown.totalBytes, 1000);

  const mixed = loaders.computeLoadProgress([
    { done: true, loaded: 500, total: 500 },
    { done: false, loaded: 0, total: 0 },
  ]);
  assert.ok(mixed.pct >= 0.5 && mixed.pct <= 1, `expected mixed pct in [0.5, 1], got ${mixed.pct}`);
});

test('dequantizeScene promotes normalized Int16 attributes to Float32 and restores __origTRS', () => {
  const root = new THREE.Group();
  const node = new THREE.Group();
  // Simulate KHR_mesh_quantization node transform: scale 2, translate (1, 0, 0)
  node.position.set(1, 0, 0);
  node.scale.set(2, 2, 2);
  // Original Blender TRS was identity
  node.userData.__origTRS = [[0, 0, 0], [0, 0, 0, 1], [1, 1, 1]];

  const geo = new THREE.BufferGeometry();
  // Normalized Int16 position: 16384 / 32767 ~= 0.5 -> after node transform: 0.5 * 2 + 1 = 2.0
  const posArr = new Int16Array([16384, 0, 0, 0, 16384, 0, 0, 0, 16384]);
  geo.setAttribute('position', new THREE.BufferAttribute(posArr, 3, true));
  const uvArr = new Uint16Array([32768, 0, 0, 65535, 65535, 32768]);
  geo.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2, true));

  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial());
  node.add(mesh);
  root.add(node);

  loaders.dequantizeScene(root);

  assert.ok(mesh.geometry.attributes.position.array instanceof Float32Array);
  assert.equal(mesh.geometry.attributes.position.normalized, false);
  assert.ok(mesh.geometry.attributes.uv.array instanceof Float32Array);
  assert.equal(mesh.geometry.attributes.uv.normalized, false);
  // Restored node transform back to original identity TRS
  assert.deepEqual(node.position.toArray(), [0, 0, 0]);
  assert.deepEqual(node.scale.toArray(), [1, 1, 1]);
  assert.equal(node.userData.__origTRS, undefined);
  // Baked world-equivalent local position: 0.5 * 2 + 1 = ~2.0
  const x0 = mesh.geometry.attributes.position.getX(0);
  assert.ok(Math.abs(x0 - 2.0) < 0.001, `expected ~2.0, got ${x0}`);
  const v1 = mesh.geometry.attributes.uv.getY(1);
  assert.ok(Math.abs(v1 - 1.0) < 0.001, `expected ~1.0, got ${v1}`);
});

test('estimateTextureBytes accounts exact CompressedTexture mip bytes vs RGBA8 mip chain', () => {
  const compressed = {
    isCompressedTexture: true,
    mipmaps: [
      { width: 1024, height: 1024, data: new Uint8Array(1024 * 1024) },
      { width: 512, height: 512, data: new Uint8Array(256 * 1024) },
      { width: 256, height: 256, data: new Uint8Array(64 * 1024) },
    ],
  };
  assert.equal(estimateTextureBytes(compressed), (1024 + 256 + 64) * 1024);

  const rgba = {
    image: { width: 1024, height: 1024 },
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
  };
  assert.equal(estimateTextureBytes(rgba), Math.round(1024 * 1024 * 4 * 1.333333));
});

test('deploy exclude guard parses rules, protects sponsor logos, and fails loudly on traced conflicts', () => {
  const rules = deployGuard.parseExcludeList(`
    # Dead weight list
    assets/textures/road/kerb_albedo.png
    assets/textures/driver/**
    assets/textures/car/body_ao.png
  `);
  assert.equal(rules.length, 3);
  assert.equal(deployGuard.isPathExcluded('assets/textures/road/kerb_albedo.png', rules), 'assets/textures/road/kerb_albedo.png');
  assert.equal(deployGuard.isPathExcluded('assets/textures/driver/suit_albedo.png', rules), 'assets/textures/driver/**');
  assert.equal(deployGuard.isPathExcluded('assets/logos/ferrari.png', rules), null);

  const fakeTrace = {
    requestedAssets: [
      'assets/models/parts/car_body.glb',
      'assets/textures/car/body_ao.png',
      'assets/logos/shell.png',
    ],
  };
  const requested = deployGuard.extractRequestedPathsFromTrace(fakeTrace);
  assert.equal(requested.length, 3);
  const hits = deployGuard.findExcludedTraceHits(requested, rules);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].path, 'assets/textures/car/body_ao.png');

  // Verify real tools/deploy-exclude.txt NEVER excludes any assets/logos/** file
  const realExcludeText = readFileSync(path.join(ROOT, 'tools', 'deploy-exclude.txt'), 'utf8');
  const realRules = deployGuard.parseExcludeList(realExcludeText);
  assert.ok(realRules.length >= 10, 'expected dead-weight rules in tools/deploy-exclude.txt');
  assert.equal(deployGuard.isPathExcluded('assets/logos/sponsors/aramco.png', realRules), null);
  assert.equal(deployGuard.isPathExcluded('assets/logos/teams/ferrari.png', realRules), null);
  assert.ok(deployGuard.isPathExcluded('assets/textures/road/kerb_albedo.jpg', realRules));
  assert.ok(deployGuard.isPathExcluded('assets/textures/driver/suit_albedo.png', realRules));
});

test('glbTwinUrlFor resolves driver_body.glb to lossless twin and leaves other GLBs alone', () => {
  assert.equal(
    loaders.glbTwinUrlFor('http://127.0.0.1:4173/assets/models/parts/driver_body.glb?v=1'),
    'http://127.0.0.1:4173/assets/models/parts/driver_body.opt.glb?v=1'
  );
  assert.equal(
    loaders.glbTwinUrlFor('../../../assets/models/parts/driver_body.glb'),
    '../../../assets/models/parts/driver_body.opt.glb'
  );
  assert.equal(loaders.glbTwinUrlFor('assets/models/parts/car_body.glb'), null);
  assert.equal(loaders.glbTwinUrlFor('assets/models/parts/driver_lod1.glb'), null);
});

test('setMaxTextureSize clamps and reports default mip cap cleanly', () => {
  assert.equal(loaders.setMaxTextureSize(512), 512);
  assert.equal(loaders.getMaxTextureSize(), 512);
  assert.equal(loaders.setMaxTextureSize(0), 0);
  assert.equal(loaders.getMaxTextureSize(), 0);
});

test('phone tier and legacyQualityOf / resolveQuality stay genuinely cheap and coordinated across 24 cars', () => {
  assert.deepEqual(gpuMod.TIER_ORDER, ['phone', 'low', 'med', 'high', 'ultra']);
  const phone = gpuMod.TIERS.phone;
  assert.ok(phone, 'TIERS.phone exists');
  assert.equal(phone.legacyQuality, 'low');
  assert.equal(gpuMod.legacyQualityOf('phone'), 'low');
  assert.equal(gpuMod.legacyQualityOf('ultra'), 'high');
  assert.equal(gpuMod.legacyQualityOf('med'), 'med');
  assert.equal(sceneryQual.resolveQuality('phone', null), 'low');
  assert.equal(sceneryQual.resolveQuality('ultra', null), 'high');

  assert.equal(phone.msaa, 0);
  assert.ok(phone.maxPixelRatio <= 1.0);
  assert.ok(phone.maxTextureSize <= 512);
  assert.equal(phone.shadows.enabled, false);
  assert.equal(phone.roadMirror.enabled, false);
  assert.equal(phone.cockpitMirror.enabled, false);
  assert.equal(phone.probe.enabled, false);
  assert.equal(phone.ao.enabled, false);
  assert.equal(phone.bloom.enabled, false);
  assert.equal(phone.speedBlur.enabled, false);
  assert.equal(phone.carLod.maxVisible, 24);
  assert.equal(gpuMod.TIERS.low.carLod.maxVisible, 24);
});

test('governor disables mirrors on phone tier and preserves mirror flags on desktop tiers', () => {
  const gPhone = govMod.createFrameGovernor({ tier: 'phone', enabled: true });
  assert.equal(gPhone.effective.cockpitMirrorEnabled, false);
  assert.equal(gPhone.effective.roadMirrorEnabled, false);
  assert.equal(gPhone.shouldRunMirror('cockpit'), false);
  assert.equal(gPhone.shouldRunMirror('road'), false);

  const gLow = govMod.createFrameGovernor({ tier: 'low', enabled: true });
  assert.equal(gLow.effective.cockpitMirrorEnabled, true);
  assert.equal(gLow.effective.roadMirrorEnabled, true);
});

test('sessionPrefetchTexturesForQuality selects tier-appropriate control atlases without duplicates', () => {
  const lowTex = loaders.sessionPrefetchTexturesForQuality('low');
  const phoneTex = loaders.sessionPrefetchTexturesForQuality('phone');
  const highTex = loaders.sessionPrefetchTexturesForQuality('high');
  assert.deepEqual(lowTex, phoneTex);
  assert.ok(lowTex.includes('assets/textures/controls/cockpit_print_1024.png'));
  assert.ok(!lowTex.includes('assets/textures/controls/cockpit_print.png'));
  assert.ok(highTex.includes('assets/textures/controls/cockpit_print.png'));
  assert.ok(!highTex.includes('assets/textures/controls/cockpit_print_1024.png'));
  assert.equal(new Set(highTex).size, highTex.length);
  assert.equal(highTex.length, loaders.KTX2_MANIFEST.size - 2);
});

test('DRIVER_BODY_URL resolves to driver_body.glb and maps cleanly to driver_body.opt.glb twin', () => {
  assert.equal(loaders.normalizeAssetKey(loaders.DRIVER_BODY_URL), 'assets/models/parts/driver_body.glb');
  const twin = loaders.glbTwinUrlFor(loaders.DRIVER_BODY_URL);
  assert.ok(twin && twin.endsWith('assets/models/parts/driver_body.opt.glb'), `unexpected twin URL: ${twin}`);
});

console.log(`ALL ${passed} TESTS PASSED`);
