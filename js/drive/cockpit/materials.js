// Drive cockpit materials: one shared set of physically based materials for the interior of the driven car, built from
// the procedural maps of js/drive/kit/tex.js. UVs of every cockpit part are in metres, so `size` below is the real
// size of one texture tile.
import * as THREE from 'three';
import * as T from '../kit/tex.js';

/** createMaterials({ quality, team, anisotropy }) -> { carbon, carbonMatte, grip, suit, glove, glovePalm, belt, foam, suede, plastic, metal, gold, rubber, screenGlass, colour, textures, dispose } */
export function createMaterials(o = {}) {
  const hi = o.quality !== 'low', aniso = o.anisotropy || 8;
  const texs = [];
  const tex = (img, kind, size) => { const t = T.texture(img, kind, size, aniso); texs.push(t); return t; };
  const lin = hex => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };
  const team = o.team || {};
  const suitRGB = lin(o.suitColor || team.color || '#c8102e'), suit2RGB = lin(o.suitColor2 || team.color2 || '#101014');

  // ---- carbon fibre: 2x2 twill, 2 mm tows -> one tile (8 tows) is 16 mm
  const cf = T.carbonTwill({ px: hi ? 32 : 16 });
  const cfColor = tex(cf.color, 'color', 0.016), cfNormal = tex(cf.normal, 'data', 0.016), cfRough = tex(cf.rough, 'data', 0.016);
  // lacquered: a gloss coat over the weave (wheel body, paddles, visible structural parts)
  const carbon = new THREE.MeshPhysicalMaterial({
    name: 'ck-carbon', map: cfColor, normalMap: cfNormal, normalScale: new THREE.Vector2(0.55, 0.55), roughnessMap: cfRough, roughness: 0.9, metalness: 0.0,
    clearcoat: 1, clearcoatRoughness: 0.07, envMapIntensity: 1.0, specularIntensity: 1,
  });
  if (hi && cf.dir) { carbon.anisotropy = 0.55; carbon.anisotropyMap = tex(cf.dir, 'data', 0.016); }
  // dry: the tub liner and seat shell, unlacquered pre-preg with a satin release finish
  const carbonMatte = new THREE.MeshStandardMaterial({ name: 'ck-carbon-matte', map: cfColor, normalMap: cfNormal, normalScale: new THREE.Vector2(0.85, 0.85), roughnessMap: cfRough, roughness: 1.25, metalness: 0.0, envMapIntensity: 0.55 });

  // ---- moulded grip rubber
  const pb = T.pebble({ size: hi ? 256 : 128 });
  const grip = new THREE.MeshStandardMaterial({ name: 'ck-grip', map: tex(pb.color, 'color', 0.02), normalMap: tex(pb.normal, 'data', 0.02), normalScale: new THREE.Vector2(0.8, 0.8), roughnessMap: tex(pb.rough, 'data', 0.02), roughness: 1, metalness: 0, envMapIntensity: 0.5 });

  // ---- race suit (three-layer aramid: fine weave, soft creases) in the team colour, and the second colour for panels
  const mkCloth = (rgb, seed, crease, name) => {
    const c = T.cloth({ rgb, seed, crease, threads: hi ? 32 : 16, px: 8 });
    return new THREE.MeshStandardMaterial({ name, map: tex(c.color, 'color', 0.045), normalMap: tex(c.normal, 'data', 0.045), normalScale: new THREE.Vector2(1.0, 1.0), roughnessMap: tex(c.rough, 'data', 0.045), roughness: 1, metalness: 0, envMapIntensity: 0.35 });
  };
  const suit = mkCloth(suitRGB.map(v => v * 0.9), 3, 0.7, 'ck-suit'), suit2 = mkCloth(suit2RGB.map(v => Math.max(v, 0.012)), 5, 0.7, 'ck-suit2');
  const glove = mkCloth(lin(o.gloveColor || team.color2 || '#15151a').map(v => Math.max(v * 0.9, 0.012)), 9, 0.35, 'ck-glove');
  const lt = T.leather({ size: hi ? 256 : 128, rgb: [0.02, 0.02, 0.022] });
  const glovePalm = new THREE.MeshStandardMaterial({ name: 'ck-glove-palm', map: tex(lt.color, 'color', 0.03), normalMap: tex(lt.normal, 'data', 0.03), normalScale: new THREE.Vector2(0.9, 0.9), roughnessMap: tex(lt.rough, 'data', 0.03), roughness: 1, metalness: 0, envMapIntensity: 0.4 });

  // ---- harness webbing (75 mm shoulder belts; the tile spans the belt width)
  const wb = T.webbing({ rgb: lin(o.beltColor || '#10141c'), w: hi ? 256 : 128, h: hi ? 256 : 128 });
  const belt = new THREE.MeshStandardMaterial({ name: 'ck-belt', map: tex(wb.color, 'color', [1, 0.06]), normalMap: tex(wb.normal, 'data', [1, 0.06]), normalScale: new THREE.Vector2(1.1, 1.1), roughnessMap: tex(wb.rough, 'data', [1, 0.06]), roughness: 1, metalness: 0, envMapIntensity: 0.4 });

  // ---- padding: headrest foam (FIA-spec energy absorbing foam under a thin skin) and Alcantara trim
  const fm = T.foam({ size: hi ? 256 : 128, rgb: lin(o.padColor || '#16171a') });
  const foam = new THREE.MeshStandardMaterial({ name: 'ck-foam', map: tex(fm.color, 'color', 0.05), normalMap: tex(fm.normal, 'data', 0.05), normalScale: new THREE.Vector2(0.7, 0.7), roughnessMap: tex(fm.rough, 'data', 0.05), roughness: 1, metalness: 0, envMapIntensity: 0.3 });
  const sd = T.suede({ size: hi ? 256 : 128 });
  const suede = new THREE.MeshStandardMaterial({ name: 'ck-suede', map: tex(sd.color, 'color', 0.03), normalMap: tex(sd.normal, 'data', 0.03), normalScale: new THREE.Vector2(0.5, 0.5), roughnessMap: tex(sd.rough, 'data', 0.03), roughness: 1, metalness: 0, envMapIntensity: 0.2 });

  // ---- plastics and metals. `colour` parts carry per-vertex colour (button caps, anodised collars, bolts)
  const gr = T.grain({ size: 128, rough: 0.5 }), grN = tex(gr.normal, 'data', 0.012), grR = tex(gr.rough, 'data', 0.012);
  const plastic = new THREE.MeshStandardMaterial({ name: 'ck-plastic', color: 0x0b0b0d, normalMap: grN, normalScale: new THREE.Vector2(0.35, 0.35), roughnessMap: grR, roughness: 1, metalness: 0, envMapIntensity: 0.6 });
  const colour = new THREE.MeshStandardMaterial({ name: 'ck-colour', vertexColors: true, normalMap: grN, normalScale: new THREE.Vector2(0.2, 0.2), roughness: 0.42, metalness: 0, envMapIntensity: 0.7 });
  const br = T.brushed({ size: 256, rough: 0.3 });
  const brN = tex(br.normal, 'data', 0.03), brR = tex(br.rough, 'data', 0.03);
  const metal = new THREE.MeshStandardMaterial({ name: 'ck-metal', vertexColors: true, normalMap: brN, normalScale: new THREE.Vector2(0.4, 0.4), roughnessMap: brR, roughness: 1, metalness: 1, envMapIntensity: 1.1 });
  const kn = T.knurl({ size: 128, n: 8 });
  const knurl = new THREE.MeshStandardMaterial({ name: 'ck-knurl', vertexColors: true, normalMap: tex(kn.normal, 'data', 0.012), normalScale: new THREE.Vector2(1.2, 1.2), roughnessMap: tex(kn.rough, 'data', 0.012), roughness: 1, metalness: 1, envMapIntensity: 1.0 });
  const rubber = new THREE.MeshStandardMaterial({ name: 'ck-rubber', color: 0x08080a, normalMap: grN, normalScale: new THREE.Vector2(0.5, 0.5), roughness: 0.82, metalness: 0, envMapIntensity: 0.35 });
  // glass over the display: dark, glossy, the picture comes from the emissive map
  const screenGlass = new THREE.MeshPhysicalMaterial({ name: 'ck-screen', color: 0x020203, roughness: 0.12, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.03, emissive: 0xffffff, emissiveIntensity: 1.0, envMapIntensity: 0.9 });

  const all = { carbon, carbonMatte, grip, suit, suit2, glove, glovePalm, belt, foam, suede, plastic, colour, metal, knurl, rubber, screenGlass };
  const mats = Object.values(all);
  return Object.assign(all, {
    textures: texs,
    dispose() { for (const t of texs) t.dispose(); for (const m of mats) m.dispose(); },
  });
}
