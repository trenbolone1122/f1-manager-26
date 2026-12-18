import assert from 'node:assert/strict';
import './support/node-canvas.mjs';
import { MeshStandardMaterial, ShaderLib, NoColorSpace, SRGBColorSpace, RepeatWrapping } from 'three';
import { enhanceFacadeMaterials, facadeTextures, STYLE } from '../js/scenery/facades.js';

// Track creation bakes the colour first. The prop pass generates the masks
// separately, even for a night track. Exercise the actual two-stage path.
const materials = {};
for (const style of Object.keys(STYLE)) {
  const { map, emissive } = facadeTextures(style, { seed: 0, night: true });
  materials['bld_' + style] = new MeshStandardMaterial({ map, vertexColors: true, emissiveMap: emissive, emissiveIntensity: 1.25 });
}
materials.bldtop = materials.bld_hotel;
const track = { materials, scenery: { night: true, seed: 88 } };
for (const quality of ['high', 'low']) {
  const enhancement = enhanceFacadeMaterials(track, { isNight: true, quality });
  assert.equal(enhancement.count, 4, 'the roof alias must not re-patch the hotel shader');
  const programs = [];
  for (const [style, st] of Object.entries(STYLE)) {
    const mat = materials['bld_' + style];
    const shader = { ...ShaderLib.standard, uniforms: {} };
    mat.onBeforeCompile(shader);
    const { tFacMask, uFacGrid, uFacFloorH } = shader.uniforms;
    const mask = tFacMask.value;
    assert.equal(mat.map.colorSpace, SRGBColorSpace);
    assert.equal(mat.emissiveMap.colorSpace, SRGBColorSpace);
    assert.equal(mask.colorSpace, NoColorSpace);
    assert.equal(mask.wrapS, RepeatWrapping);
    assert.ok(mask.generateMipmaps);
    assert.equal(mask.image.width, quality === 'high' ? 512 : 256);
    assert.deepEqual(uFacGrid.value.toArray(), [st.cols, st.rows]);
    assert.equal(uFacFloorH.value, st.floor);
    assert.equal(!!mat.normalMap, quality === 'high');
    if (mat.normalMap) assert.equal(mat.normalMap.colorSpace, NoColorSpace);
    assert.match(shader.fragmentShader, /mix\( glassBaseTint, diffuseColor.rgb,/);
    assert.equal(shader.fragmentShader.includes('facPaneOffset'), quality === 'high');
    assert.equal(shader.fragmentShader.match(/texture2D\( tFacMask,/g)?.length, 1);
    programs.push({ mat, version: mat.version, uniforms: shader.uniforms });
    if (quality !== 'high') continue;

    // x and y are drawing units down from the cell top. V runs upwards.
    const read = (fx, fy, x, y) => {
      const i = ((fy + 1) * st.unit - y - 1) * mask.image.width + fx * st.unit + x;
      return mask.image.data.subarray(i * 4, i * 4 + 4);
    };
    if (style === 'glass') {
      const finishes = new Set();
      for (let x = 0; x < st.cols; x++) {
        const [pane, rough, metal] = read(x, 1, 14, 9);
        assert.equal(pane, 255);
        assert.equal(metal, 0);
        finishes.add(rough);
      }
      assert.ok(finishes.size > 3, 'the panes have distinct finishes');
      for (const [fx, x] of [[0, 0], [st.cols - 1, st.unit - 1]]) {
        const [glass, , metal] = read(fx, 1, x, 9);
        assert.ok(glass === 0 && metal > 180, 'both sides of a wraparound mullion');
      }
    } else if (style === 'hotel') {
      assert.equal(read(0, 1, 10, 25)[0], 255);
      assert.equal(read(0, 1, 10, 45)[0], 0, 'no room glow on a balcony');
      assert.equal(read(3, 1, 10, 25)[0], 0, 'solid pier');
      assert.equal(read(3, 1, 32, 25)[0], 255, 'slot in pier');
    } else {
      const [fx, y] = style === 'stucco' ? [3, 26] : [1, 27];
      const [glass, , , trim] = read(fx, 0, 26, y);
      assert.ok(glass < 64 && trim > 160, style + ': grille blocks glazing');
      assert.ok(read(fx, 0, 26, y + 1)[0] > 150);
    }
  }
  enhancement.setEnv({ explicitDay: true });
  for (const { mat, version, uniforms } of programs) {
    assert.equal(mat.version, version, 'time of day must not recompile materials');
    assert.equal(uniforms.uFacNight.value, 0);
    assert.equal(mat.emissiveIntensity, 0);
  }
  enhancement.dispose();
  for (const { mat } of programs) {
    assert.equal(mat.normalMap, null);
    assert.equal(mat.emissiveIntensity, 1.25);
  }
}
console.log('ok  facade maps, trim and glazing registration, shader hooks and day/night updates');
