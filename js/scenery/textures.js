// Procedural canvas textures for the circuit. Everything is generated at load, nothing is fetched. Owner: track_builder.
import * as THREE from 'three';
import { mulberry } from './batch.js';
import { GROUND_DETAIL_GLSL, groundProfileFor } from './ground-shader.js';

export function canvas(w, h = w) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }

export function toTex(c, { repeat = true, srgb = true, aniso = 8, mips = true } = {}) {
  const t = new THREE.CanvasTexture(c);
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = aniso; t.generateMipmaps = mips;
  t.minFilter = mips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  return t;
}

// colour canvas + alpha mask canvas (white = opaque) -> RGBA texture whose RGB is defined everywhere (no dark fringes in mips)
export function maskedTex(colorC, alphaC, opts = {}) {
  const w = colorC.width, h = colorC.height;
  const cd = colorC.getContext('2d').getImageData(0, 0, w, h).data, ad = alphaC.getContext('2d').getImageData(0, 0, w, h).data;
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {           // flip rows so v = 0 is the bottom of the canvas, like CanvasTexture
    const src = (h - 1 - y) * w * 4, dst = y * w * 4;
    for (let x = 0; x < w * 4; x += 4) { out[dst + x] = cd[src + x]; out[dst + x + 1] = cd[src + x + 1]; out[dst + x + 2] = cd[src + x + 2]; out[dst + x + 3] = ad[src + x]; }
  }
  const t = new THREE.DataTexture(out, w, h, THREE.RGBAFormat);
  t.colorSpace = THREE.SRGBColorSpace; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.anisotropy = opts.aniso || 4;
  if (opts.repeat !== false) { t.wrapS = THREE.RepeatWrapping; t.wrapT = opts.repeatY ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping; }
  t.needsUpdate = true;
  return t;
}

// tileable value noise on a lattice of `period` cells
function tileNoise(period, seed) {
  const r = mulberry(seed), g = new Float32Array(period * period);
  for (let i = 0; i < g.length; i++) g[i] = r();
  return (x, y) => {
    const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
    const x0 = ((ix % period) + period) % period, x1 = (x0 + 1) % period, y0 = ((iy % period) + period) % period, y1 = (y0 + 1) % period;
    const a = g[y0 * period + x0], b = g[y0 * period + x1], c = g[y1 * period + x0], d = g[y1 * period + x1];
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  };
}
function tileFbm(base, seed, oct = 4) {
  const ns = []; for (let o = 0; o < oct; o++) ns.push(tileNoise(base << o, seed + o * 31));
  return (u, v) => { let s = 0, a = 0.5, n = 0; for (let o = 0; o < oct; o++) { s += a * ns[o](u * (base << o), v * (base << o)); n += a; a *= 0.5; } return s / n; };
}
function perPixel(size, fn) {
  const c = canvas(size), ctx = c.getContext('2d'), img = ctx.createImageData(size, size), d = img.data, o = [0, 0, 0];
  for (let y = 0, p = 0; y < size; y++) for (let x = 0; x < size; x++, p += 4) { fn(x, y, o); d[p] = o[0]; d[p + 1] = o[1]; d[p + 2] = o[2]; d[p + 3] = 255; }
  ctx.putImageData(img, 0, 0);
  return c;
}

// A single tile of hand-dressed walling. A common vertical datum keeps the
// beds level across piers and round towers, including on sloping streets.
export const ASHLAR_SPAN = 6.4;
export function ashlarMaps(quality) {
  const S = quality === 'high' || quality === 'ultra' ? 512 : 256;
  const r = mulberry(3179), coarse = tileNoise(12, 16), rough = tileNoise(64, 19);
  const h = new Float32Array(S * S), color = new Uint8ClampedArray(S * S * 4);
  let y0 = 0;
  for (let row = 0; row < 18; row++) {
    const y1 = row === 17 ? S : Math.round((row + 0.76 + 0.48 * r()) * S / 18);
    const n = 7 + Math.floor(5 * r()), offset = Math.floor(r() * S);
    let x0 = 0;
    for (let i = 0; i < n; i++) {
      const x1 = i === n - 1 ? S : Math.round((i + 0.76 + 0.48 * r()) * S / n);
      const tone = 214 + 32 * r(), ochre = r() * 10, relief = 0.82 + 0.18 * r();
      for (let y = y0; y < y1; y++) for (let j = x0; j < x1; j++) {
        const x = (j + offset) % S, p = y * S + x, u = x / S, v = y / S;
        const grain = r() - 0.5, wear = rough(64 * u, 64 * v) - 0.5;
        const dx = Math.min(j - x0, x1 - j - 1), dy = Math.min(y - y0, y1 - y - 1);
        // Worn arrises, chipped corners and a narrow bed of dull mortar.
        const edge = Math.min(dx, dy, (dx + dy) * 0.72 - S * 0.004) * 512 / S;
        const bevel = Math.min(1, Math.max(0, (edge + 2.4 * wear + grain) / 2.6));
        const patina = coarse(12 * u, 12 * v) - 0.5;
        const a = 164 + (tone - 164) * bevel + 23 * patina + 24 * wear + 21 * grain;
        color[p * 4] = a; color[p * 4 + 1] = a - ochre * 0.3; color[p * 4 + 2] = a - ochre; color[p * 4 + 3] = 255;
        h[p] = bevel * relief + 0.21 * wear + 0.09 * grain;
      }
      x0 = x1;
    }
    y0 = y1;
  }
  const texture = data => {
    const t = new THREE.DataTexture(new Uint8Array(data.buffer), S, S, THREE.RGBAFormat);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
    t.anisotropy = quality === 'low' ? 2 : 4; t.needsUpdate = true;
    return t;
  };
  const map = texture(color); map.colorSpace = THREE.SRGBColorSpace;
  if (quality === 'low') return { map, normalMap: null };
  const normals = new Uint8ClampedArray(color.length);
  for (let y = 0, p = 0; y < S; y++) for (let x = 0; x < S; x++, p++) {
    const dx = h[y * S + (x + S - 1) % S] - h[y * S + (x + 1) % S];
    const dy = h[((y + S - 1) % S) * S + x] - h[((y + 1) % S) * S + x];
    const k = 127 / Math.sqrt(dx * dx + dy * dy + 1);
    normals[p * 4] = 128 + dx * k; normals[p * 4 + 1] = 128 + dy * k;
    normals[p * 4 + 2] = 128 + k; normals[p * 4 + 3] = 255;
  }
  return { map, normalMap: texture(normals) };
}

export function groundTextures(quality, aniso) {
  const S = quality === 'high' ? 1024 : 512;
  const r = mulberry(77);
  // asphalt: fine aggregate, a few light and dark stones
  const fa = tileFbm(8, 11, 4);
  const asphalt = perPixel(S, (x, y, o) => {
    let v = 74 + (r() - 0.5) * 30 + (fa(x / S, y / S) - 0.5) * 22;
    const q = r(); if (q < 0.045) v += 22 + r() * 34; else if (q > 0.965) v -= 26;
    o[0] = v * 1.02; o[1] = v; o[2] = v * 0.985;
  });
  // grass: natural broadcast olive-emerald turf with blade streaks and micro earth specks
  const fg = tileFbm(6, 23, 5), fs = tileNoise(64, 5), fs2 = tileNoise(128, 9), fd = tileFbm(16, 59, 4);
  const grass = perPixel(S, (x, y, o) => {
    const a = fg(x / S, y / S), st = fs(x / S * 64, y / S * 16) * 0.58 + fs2(x / S * 128, y / S * 42) * 0.42;
    const soil = Math.max(0, fd(x / S, y / S) - 0.66) * 2.4;
    const t = Math.min(1, Math.max(0, 0.5 + (a - 0.5) * 1.55 + (st - 0.5) * 1.05 + (r() - 0.5) * 0.42));
    const grR = 46 + t * 50, grG = 69 + t * 47, grB = 28 + t * 23;
    o[0] = grR + (96 - grR) * soil * 0.45;
    o[1] = grG + (82 - grG) * soil * 0.45;
    o[2] = grB + (52 - grB) * soil * 0.45;
  });
  // gravel: multi-tone river pebbles (buff, slate-grey, warm ochre, dark flint) with sharp dark crevices
  const GC = Math.round(S / 5), gp = new Float32Array(GC * GC * 3);
  for (let i = 0; i < GC * GC; i++) { gp[i * 3] = r(); gp[i * 3 + 1] = r(); gp[i * 3 + 2] = r(); }
  const gv = perPixel(S, (x, y, o) => {
    const fx = x / S * GC, fy = y / S * GC, ix = Math.floor(fx), iy = Math.floor(fy);
    let d1 = 9, d2 = 9, id = 0;
    for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
      const cx = ((ix + ox) % GC + GC) % GC, cy = ((iy + oy) % GC + GC) % GC, q = (cy * GC + cx) * 3;
      const dx = ix + ox + gp[q] - fx, dy = iy + oy + gp[q + 1] - fy, d = dx * dx + dy * dy;
      if (d < d1) { d2 = d1; d1 = d; id = q; } else if (d < d2) d2 = d;
    }
    const edge = Math.min(1, (Math.sqrt(d2) - Math.sqrt(d1)) * 3.6), t = gp[id + 2];
    const L = (88 + t * 124) * (0.42 + 0.58 * edge) + (r() - 0.5) * 14, cool = gp[id] > 0.68 ? 0.94 : 1.0, warm = 0.86 + gp[id + 1] * 0.22;
    o[0] = Math.min(255, Math.max(0, L * warm * cool));
    o[1] = Math.min(255, Math.max(0, L * 0.93 * (0.94 + 0.08 * gp[id])));
    o[2] = Math.min(255, Math.max(0, L * 0.80 * (gp[id] > 0.68 ? 1.12 : 0.95)));
  });
  // macro variation: low frequency only, sampled at tens of metres per tile
  const fm = tileFbm(4, 91, 5);
  const macro = perPixel(256, (x, y, o) => { const v = 255 * fm(x / 256, y / 256); o[0] = v; o[1] = 255 * fm(y / 256 + 0.37, x / 256 + 0.11); o[2] = v; });
  // tyre marks: long dark streaks in pairs (u across the track, 5.3 m per tile; v along it, 80 m per tile)
  const mk = canvas(256, 512), mg = mk.getContext('2d'), mr = mulberry(41);
  mg.fillStyle = '#000'; mg.fillRect(0, 0, 256, 512);
  mg.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 26; i++) {
    const x = mr() * 256, y = mr() * 512, len = 70 + mr() * 260, w = 9 + mr() * 8, al = 0.16 + mr() * 0.34, lean = (mr() - 0.5) * 26, pair = mr() < 0.7;
    for (const ox of pair ? [0, 76] : [0]) for (const wy of [-512, 0, 512]) for (const wx of [-256, 0, 256]) {
      const x0 = x + ox + wx, y0 = y + wy;
      if (x0 < -40 || x0 > 296 || y0 + len < 0 || y0 > 512) continue;
      const gr = mg.createLinearGradient(0, y0, 0, y0 + len);      // faint where the wheel starts to lock, darkest before release
      gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.55, `rgba(255,255,255,${al * 0.7})`); gr.addColorStop(0.9, `rgba(255,255,255,${al})`); gr.addColorStop(1, 'rgba(255,255,255,0)');
      mg.fillStyle = gr; mg.beginPath(); mg.moveTo(x0, y0); mg.lineTo(x0 + w, y0); mg.lineTo(x0 + w + lean, y0 + len); mg.lineTo(x0 + lean, y0 + len); mg.closePath(); mg.fill();
    }
  }
  return {
    asphalt: toTex(asphalt, { aniso }), grass: toTex(grass, { aniso }), gravel: toTex(gv, { aniso }),
    macro: toTex(macro, { aniso: 2, srgb: false }), marks: toTex(mk, { aniso: Math.min(aniso, 4), srgb: false }),
  };
}

// One material for every ground surface (track, runoff, grass, gravel, terrain). Vertex attributes:
//   color = tint, aW = weights (asphalt, grass, gravel), aM = (distance along the track in m [or distance from wall on open terrain], 1 inside the walls / 0 on open terrain, lateral offset d in m [or shore proximity 0..1 on open terrain], tyre-mark strength 0..1)
export function groundMaterial(tex, { night = false, pool = night ? 1 : 0, scn = null, path = null, quality = 'high' } = {}) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0, envMapIntensity: night ? 0.5 : 0.24 });
  const prof = groundProfileFor(scn, path, quality);
  const arid = !!(scn && (scn.ground === 'sand' || scn.setting === 'desert' || scn.id === 'yas-marina'));
  m.userData.groundProfile = prof;
  m.userData.uniforms = {
    tA: { value: tex.asphalt }, tG: { value: tex.grass }, tV: { value: tex.gravel }, tN: { value: tex.macro }, tS: { value: tex.marks }, uPool: { value: pool },
    uWet: { value: 0 }, uLineWet: { value: 0 }, tLine: { value: tex.macro }, uLen: { value: 1 }, uArid: { value: arid ? 1 : 0 },
    uGroundCfg: { value: prof.uGroundCfg }, uGroundTint: { value: prof.uGroundTint }, uRunoffCfg: { value: prof.uRunoffCfg }, uRunoffAlt: { value: prof.uRunoffAlt },
  };      // rain: see js/scenery/rain.js
  m.customProgramCacheKey = () => 'watch-ground-v2';
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, m.userData.uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aW;\nattribute vec4 aM;\nvarying vec3 vW;\nvarying vec4 vM;\nvarying vec3 vP;\nvarying vec3 vWN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvW = aW; vM = aM; vP = position; vWN = normalize(mat3(modelMatrix) * objectNormal);');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform sampler2D tA, tG, tV, tN, tS, tLine;\nuniform float uPool, uWet, uLineWet, uLen, uArid;\nvarying vec3 vW;\nvarying vec4 vM;\nvarying vec3 vP;\nvarying vec3 vWN;\n${GROUND_DETAIL_GLSL}`)
      .replace('#include <map_fragment>', `
        vec2 gp = vP.xz;
        vec3 gw = vW / max(1e-4, vW.x + vW.y + vW.z);
        float aridVerge = uArid * gw.y;
        if (aridVerge > 0.001) { gw.z += aridVerge; gw.y = 0.0; }
        float viewDist = length(vViewPosition);
        float farF = smoothstep(20.0, 240.0, viewDist);
        float farF2 = smoothstep(90.0, 520.0, viewDist);
        vec3 wNorm = normalize(vWN);
        // the macro lookups are bent by a much larger rotated one, so no repeat lines up from a high camera
        vec3 mac3 = texture2D(tN, vec2(gp.x * 0.8 - gp.y * 0.6, gp.y * 0.8 + gp.x * 0.6) * 0.00113 + 0.57).rgb;
        vec3 mac = texture2D(tN, gp * 0.0137 + (mac3.rg - 0.5) * 0.9).rgb;
        vec3 mac2 = texture2D(tN, gp * 0.0041 + 0.31 + (mac3.gr - 0.5) * 0.35).rgb;
        vec3 gcol = vec3(0.0);
        vec2 surfNxy = vec2(0.0);
        float surfRough = 0.90;
        float wearK = 0.0;
        float vChroma = max(vColor.r, max(vColor.g, vColor.b)) - min(vColor.r, min(vColor.g, vColor.b));
        float paintedRunoff = smoothstep(0.08, 0.22, vChroma) * vM.y;
        if (gw.x > 0.003) {
          vec3 c = texture2D(tA, gp * 0.31).rgb;
          c = mix(c, mix(texture2D(tA, gp.yx * 0.047 + 0.37).rgb, texture2D(tA, gp.yx * 0.047 + 0.37, 8.0).rgb, farF2), 0.3);
          c = mix(c, texture2D(tA, gp * 0.31, 8.0).rgb, farF * 0.7);
          c *= 0.92 + 0.16 * mac.r; c *= 0.95 + 0.1 * mac2.g;
          // inside the walls: resurfacing patches with their joints, paving lanes, and tyre marks where cars brake and put the power down
          float nearF = vM.y * (1.0 - farF);
          float h1 = fract(sin(floor(vM.x / 211.0) * 12.9898) * 43758.5453), h2 = fract(sin(floor(vM.x / 337.0 + 0.4) * 78.233) * 43758.5453);
          c *= 1.0 + vM.y * ((h1 - 0.5) * 0.13 + (h2 - 0.5) * 0.10);
          c *= 1.0 - 0.10 * nearF * step(0.4986, abs(fract(vM.x / 211.0) - 0.5));
          float lane = vM.z / 4.3 + 0.5, lh = fract(sin(floor(lane) * 37.71 + floor(vM.x / 337.0 + 0.4) * 5.3) * 2531.7);
          c *= 1.0 + vM.y * (lh - 0.5) * 0.05;
          c *= 1.0 - 0.09 * nearF * (1.0 - smoothstep(0.0, 0.012, abs(fract(lane) - 0.5) - 0.488));
          wearK = vM.w * texture2D(tS, vec2(vM.z * 0.19, vM.x * 0.0125)).r;
          c *= 1.0 - 0.62 * wearK;
          vec2 nAsph = vec2(0.0);
          float rAsph = clamp(0.86 + 0.14 * mac.g - 0.22 * wearK, 0.56, 0.96);
          if (paintedRunoff > 0.004) {
            applyPaintedRunoff(c, nAsph, rAsph, vColor.rgb, gp, vM, mac, mac2, paintedRunoff, viewDist, farF, wearK);
          }
          if (vM.y < 0.5) {
            evalUrbanApronGround(c, nAsph, rAsph, vColor.rgb, vP, vM, wNorm, viewDist, farF, farF2, mac, mac2, mac3);
          }
          gcol += gw.x * c;
          surfNxy += gw.x * nAsph;
          surfRough = rAsph;
        }
        if (gw.y > 0.003) {
          vec3 cg; vec2 gNxy; float gRough;
          evalGrassGround(gp, vM, wNorm, gw, viewDist, farF, farF2, mac, mac2, mac3, tG, cg, gNxy, gRough);
          gcol += gw.y * cg;
          surfNxy += gw.y * gNxy;
          surfRough = gw.x <= 0.003 ? gRough : mix(surfRough, gRough, gw.y);
        }
        if (gw.z > 0.003) {
          float aridFrac = aridVerge / max(gw.z, 1e-4);
          vec3 cv; vec2 vNxy; float vRough;
          evalGravelSandGround(gp, vM, wNorm, gw, aridFrac, viewDist, farF, farF2, mac, mac2, mac3, tV, cv, vNxy, vRough);
          gcol += gw.z * cv;
          surfNxy += gw.z * vNxy;
          surfRough = (gw.x + gw.y) <= 0.003 ? vRough : mix(surfRough, vRough, gw.z);
        }
        float pool = 0.5 + 0.5 * cos(vM.x * 0.1745329);
        float poolSoft = 0.54 + 0.46 * (pool * (0.65 + 0.35 * pool));
        float latFit = 1.0 - smoothstep(14.0, 34.0, abs(vM.z));
        float trackLit = mix(0.32, 1.12 + 1.16 * poolSoft, latFit);
        float offLit = 0.12 + 0.26 * exp(-max(vM.x, 0.0) / 24.0);
        gcol *= mix(vec3(1.0), mix(vec3(offLit) * vec3(0.76, 0.84, 1.04), mix(vec3(0.90, 0.94, 1.04), vec3(1.06, 1.03, 0.96), poolSoft) * trackLit, vM.y), uPool);
        float sheen = uPool * vM.y * latFit * gw.x * (0.26 + 1.05 * poolSoft);
        // rain: the asphalt darkens and turns glossy, standing water in the low spots; the racing line (tLine holds its
        // lateral offset along the lap) dries first and stays damp last in patches
        float wetK = 0.0, puddle = 0.0;
        if (uWet + uLineWet > 0.004) {
          float lineD = texture2D(tLine, vec2(vM.x / uLen, 0.5)).r;
          float onLine = (1.0 - smoothstep(1.25, 3.3, abs(vM.z - lineD))) * vM.y;
          float w = mix(uWet, uLineWet, onLine);
          float dryN = clamp(mac.g * 0.55 + mac2.r * 0.45, 0.0, 1.0);
          wetK = smoothstep(dryN * 0.5, dryN * 0.5 + 0.34, w);
          puddle = smoothstep(0.36, 0.82, w) * smoothstep(0.5, 0.74, mac.r * 0.6 + mac2.b * 0.4) * gw.x;
          // standing water lies in patches and streaks a few metres long, never as one sheet across the road
          vec3 pd = texture2D(tN, vec2(gp.x * 0.8 + gp.y * 0.6, gp.y * 0.8 - gp.x * 0.6) * 0.083 + 0.19).rgb;
          puddle *= smoothstep(0.46, 0.66, pd.g * 0.65 + pd.r * 0.35) * (1.0 - 0.55 * farF);
          gcol *= 1.0 - wetK * (mix(0.60, 0.44, uPool * vM.y * latFit) * gw.x + 0.20 * gw.y + 0.34 * gw.z);
          sheen = max(sheen, uPool * vM.y * gw.x * wetK);
        }
        diffuseColor.rgb *= gcol;`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        if (uGroundCfg.x > 0.2 && dot(surfNxy, surfNxy) > 1e-6) {
          vec3 gTw = normalize(vec3(1.0, 0.0, 0.0) - wNorm * wNorm.x);
          vec3 gBw = cross(gTw, wNorm);
          vec3 gNw = normalize(wNorm + gTw * surfNxy.x + gBw * surfNxy.y);
          normal = normalize(mat3(viewMatrix) * gNw);
        }`)
      .replace('#include <roughnessmap_fragment>', `float roughnessFactor = clamp(roughness * surfRough * (1.0 - 0.3 * sheen), 0.12, 0.98);
        roughnessFactor = mix(roughnessFactor, mix(0.6 - 0.12 * mac.b, 0.11, puddle), wetK * gw.x * mix(1.0, vM.y, uPool));   // at night only the floodlit road shines`)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
        material.specularColor = mix(material.specularColor, vec3(0.035 + 0.06 * puddle), wetK * gw.x * mix(1.0, vM.y, uPool));
        // damp asphalt stays dark at a low angle (there is no mirror image of the stands to put there); standing water is the mirror
        material.specularF90 = mix(material.specularF90, mix(0.32, 0.8, puddle), wetK * gw.x * (1.0 - uPool));`);
  };
  return m;
}

// kerb: painted blocks along v (two or more colours in sequence), flat-topped serrations, rubber on the track side
export function kerbTexture(cols = ['#c81e1e', '#f2f2f2'], aniso = 8) {
  if (!Array.isArray(cols)) cols = [cols, arguments[1] && typeof arguments[1] === 'string' ? arguments[1] : '#f2f2f2'];
  if (typeof aniso !== 'number') aniso = arguments[2] || 8;
  const n = cols.length, H = 128 * n, c = canvas(64, H), g = c.getContext('2d'), r = mulberry(5);
  for (let i = 0; i < n; i++) { g.fillStyle = cols[i]; g.fillRect(0, i * 128, 64, 128); }
  for (let y = 0; y < H; y += 16) { g.fillStyle = 'rgba(0,0,0,0.14)'; g.fillRect(0, y, 64, 3); g.fillStyle = 'rgba(255,255,255,0.10)'; g.fillRect(0, y + 3, 64, 2); }
  for (let i = 0; i < 450 * n; i++) { g.fillStyle = `rgba(20,20,20,${0.03 + r() * 0.1})`; g.fillRect(r() * 64, r() * H, 1 + r() * 3, 1 + r() * 10); }
  // tyre scuffs: dark smears dragged along the kerb, heaviest on the track side
  for (let i = 0; i < 26 * n; i++) { const x = r() * r() * 50, y = r() * H, h = 30 + r() * 110; g.fillStyle = `rgba(18,18,20,${0.06 + r() * 0.16})`; g.fillRect(x, y, 3 + r() * 9, h); if (y + h > H) g.fillRect(x, y - H, 3 + r() * 9, h); }
  const grd = g.createLinearGradient(0, 0, 64, 0); grd.addColorStop(0, 'rgba(0,0,0,0.34)'); grd.addColorStop(0.35, 'rgba(0,0,0,0.08)'); grd.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 64, H);
  return toTex(c, { aniso });
}

export function concreteTexture(aniso = 4) {
  const W = 512, H = 128, c = canvas(W, H), g = c.getContext('2d'), r = mulberry(8);
  // Weathered motorsport precast concrete tone (avoids sterile pale chalky grey slabs)
  g.fillStyle = '#97958e'; g.fillRect(0, 0, W, H);
  // Subtle bay-to-bay precast tonal variation
  for (let x = 0; x < W; x += 128) {
    const dv = ((x / 128) % 2 === 0) ? 5 : -5;
    g.fillStyle = dv > 0 ? 'rgba(255,253,246,0.04)' : 'rgba(28,27,25,0.05)';
    g.fillRect(x, 0, 128, H);
  }
  for (let i = 0; i < 5000; i++) { const v = 118 + r() * 68; g.fillStyle = `rgba(${v},${v},${v - 5},0.24)`; g.fillRect(r() * W, r() * H, 1 + r() * 2, 1 + r() * 2); }
  // Vertical rain-runoff weathering streaks
  for (let i = 0; i < 72; i++) { const x = r() * W, w = 2 + r() * 11, h = 24 + r() * 96; const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, 'rgba(38,36,33,0.28)'); gr.addColorStop(1, 'rgba(38,36,33,0)'); g.fillStyle = gr; g.fillRect(x, 0, w, h); }
  // Horizontal formwork pour-lift seam + subtle recessed tie-rod dimples
  g.fillStyle = 'rgba(32,31,29,0.28)'; g.fillRect(0, Math.round(H * 0.52), W, 2);
  g.fillStyle = 'rgba(255,255,255,0.08)'; g.fillRect(0, Math.round(H * 0.52) + 2, W, 1);
  for (let x = 0; x < W; x += 128) {
    g.fillStyle = 'rgba(24,24,25,0.68)'; g.fillRect(x, 0, 3, H);
    g.fillStyle = 'rgba(255,255,255,0.16)'; g.fillRect(x + 3, 0, 2, H);
    for (const tx of [x + 34, x + 94]) {
      for (const ty of [Math.round(H * 0.28), Math.round(H * 0.76)]) {
        g.fillStyle = 'rgba(28,28,29,0.52)'; g.fillRect(tx - 2, ty - 2, 4, 4);
      }
    }
  }
  const gr = g.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, 'rgba(255,255,255,0.09)'); gr.addColorStop(0.58, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,0.38)');
  g.fillStyle = gr; g.fillRect(0, 0, W, H);
  return toTex(c, { aniso });
}

// Armco: two corrugated galvanised rails on posts, gaps cut out
// street guardrail (Monaco): three stacked W-beam rails painted white on a low kerb, spliced every 4 m; opaque
export function railTexture(aniso = 4) {
  const W = 256, H = 128, c = canvas(W, H), g = c.getContext('2d'), r = mulberry(21);
  g.fillStyle = '#55585c'; g.fillRect(0, 0, W, H);                         // canvas y = 0 is the top of the barrier
  for (let k = 0; k < 3; k++) {
    const y0 = 2 + k * 32, h = 29, gr = g.createLinearGradient(0, y0, 0, y0 + h);
    gr.addColorStop(0, '#f1f2f3'); gr.addColorStop(0.2, '#aab0b6'); gr.addColorStop(0.36, '#fbfbfb'); gr.addColorStop(0.5, '#8d949b'); gr.addColorStop(0.64, '#f3f4f5'); gr.addColorStop(0.82, '#a3a9af'); gr.addColorStop(1, '#d9dcdf');
    g.fillStyle = gr; g.fillRect(0, y0, W, h);
    g.fillStyle = '#2e3134'; g.fillRect(0, y0 + h, W, 3);                  // gap between rails
    for (const x of [0, 128]) { g.fillStyle = 'rgba(30,30,34,0.55)'; g.fillRect(x, y0, 2, h); g.fillStyle = '#5a5f64'; for (const by of [0.3, 0.7]) g.fillRect(x + 6, y0 + h * by - 1, 3, 3); }
  }
  g.fillStyle = '#3a3c3f'; g.fillRect(0, 98, W, 30);                       // kerb at the foot, in shade
  g.fillStyle = 'rgba(255,255,255,0.12)'; g.fillRect(0, 98, W, 2);
  for (let i = 0; i < 260; i++) { g.fillStyle = `rgba(30,30,30,${r() * 0.12})`; g.fillRect(r() * W, r() * 98, 3 + r() * 22, 1); }   // scuffs
  return toTex(c, { aniso });
}
export function armcoTexture(aniso = 4) {
  const W = 256, H = 64, col = canvas(W, H), al = canvas(W, H), g = col.getContext('2d'), a = al.getContext('2d');
  g.fillStyle = '#8f9498'; g.fillRect(0, 0, W, H); a.fillStyle = '#000'; a.fillRect(0, 0, W, H);
  const rail = (y0, h) => {
    const gr = g.createLinearGradient(0, y0, 0, y0 + h);
    gr.addColorStop(0, '#c9ced2'); gr.addColorStop(0.22, '#8b9196'); gr.addColorStop(0.36, '#dfe3e6'); gr.addColorStop(0.5, '#70767b'); gr.addColorStop(0.64, '#d5d9dc'); gr.addColorStop(0.8, '#858b90'); gr.addColorStop(1, '#b4b9bd');
    g.fillStyle = gr; g.fillRect(0, y0, W, h); a.fillStyle = '#fff'; a.fillRect(0, y0, W, h);
  };
  rail(3, 24); rail(33, 24);
  for (const x of [28, 156]) { g.fillStyle = '#5d6266'; g.fillRect(x, 0, 9, H); a.fillStyle = '#fff'; a.fillRect(x, 0, 9, H); g.fillStyle = '#3e4245'; g.fillRect(x + 3, 6, 3, 3); g.fillRect(x + 3, 36, 3, 3); }
  for (const x of [0, 128]) { g.fillStyle = 'rgba(40,40,40,0.5)'; g.fillRect(x, 3, 1, 24); g.fillRect(x, 33, 1, 24); }
  return maskedTex(col, al, { aniso });
}

// catch fence: diamond mesh, posts, top cables. Drawn semi-transparent so it turns into haze with distance.
// debris fence, one 2.5 m bay: heavy post with a base plate, fine diamond mesh, tension cables, top and bottom rails
export function fenceTexture(aniso = 4) {
  const W = 256, H = 512, col = canvas(W, H), al = canvas(W, H), g = col.getContext('2d'), a = al.getContext('2d');
  g.fillStyle = '#8b9299'; g.fillRect(0, 0, W, H); a.fillStyle = '#000'; a.fillRect(0, 0, W, H);
  a.strokeStyle = 'rgba(255,255,255,0.6)'; a.lineWidth = 1.5;
  for (let i = -H; i < W + H; i += 11) { a.beginPath(); a.moveTo(i, 0); a.lineTo(i + H, H); a.stroke(); a.beginPath(); a.moveTo(i, 0); a.lineTo(i - H, H); a.stroke(); }
  // light catching the mesh towards the top, dirt low down
  const gr = g.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, 'rgba(255,255,255,0.22)'); gr.addColorStop(0.7, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,0.25)'); g.fillStyle = gr; g.fillRect(0, 0, W, H);
  a.fillStyle = '#fff';
  g.fillStyle = '#343a40'; a.fillRect(0, 0, 11, H); g.fillRect(0, 0, 11, H);                 // post (canvas y = 0 is the top)
  g.fillStyle = '#596067'; g.fillRect(2, 0, 3, H);
  g.fillStyle = '#343a40'; a.fillRect(0, H - 22, 26, 22); g.fillRect(0, H - 22, 26, 22);    // base plate and gusset
  for (const y of [0.16, 0.37, 0.58, 0.79]) { a.fillRect(0, y * H - 2, W, 4); g.fillStyle = '#50565c'; g.fillRect(0, y * H - 2, W, 4); g.fillStyle = '#9aa1a7'; g.fillRect(0, y * H - 2, W, 1); }   // cables
  g.fillStyle = '#3c4248'; a.fillRect(0, 0, W, 9); g.fillRect(0, 0, W, 9); a.fillRect(0, H - 7, W, 7); g.fillRect(0, H - 7, W, 7);   // rails
  return maskedTex(col, al, { aniso, repeatY: false });
}
export function tecproTexture(colA = '#c62a2a', colB = '#d9dbde', aniso = 4) {
  const W = 256, H = 64, c = canvas(W, H), g = c.getContext('2d');
  [colA, colB].forEach((col, i) => {
    const x = i * 128; g.fillStyle = col; g.fillRect(x, 0, 128, H);
    const gr = g.createLinearGradient(x, 0, x + 128, 0); gr.addColorStop(0, 'rgba(0,0,0,0.35)'); gr.addColorStop(0.06, 'rgba(0,0,0,0)'); gr.addColorStop(0.94, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,0.35)');
    g.fillStyle = gr; g.fillRect(x, 0, 128, H);
    g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(x + 30, 0, 5, H); g.fillRect(x + 93, 0, 5, H);
    g.fillStyle = 'rgba(255,255,255,0.10)'; g.fillRect(x, 0, 128, 8);
    g.fillStyle = 'rgba(0,0,0,0.22)'; g.fillRect(x, H - 9, 128, 9);
  });
  return toTex(c, { aniso });
}
export function tyreTexture(aniso = 4) {
  const W = 256, H = 64, c = canvas(W, H), g = c.getContext('2d'), r = mulberry(4);
  g.fillStyle = '#17181a'; g.fillRect(0, 0, W, H);
  for (let row = 0; row < 4; row++) for (let i = 0; i < 8; i++) {
    const x = i * 32 + (row % 2) * 16, y = row * 16;
    const gr = g.createLinearGradient(0, y, 0, y + 16); gr.addColorStop(0, '#34363a'); gr.addColorStop(0.5, '#1c1d20'); gr.addColorStop(1, '#0b0b0c');
    g.fillStyle = gr; g.fillRect(x + 1, y + 1, 30, 14); g.fillRect(x - 255, y + 1, 30, 14);
  }
  g.fillStyle = 'rgba(235,235,235,0.92)'; g.fillRect(0, 20, W, 30);
  for (let i = 0; i < 300; i++) { g.fillStyle = `rgba(60,60,60,${r() * 0.2})`; g.fillRect(r() * W, 20 + r() * 30, 2 + r() * 14, 1); }
  return toTex(c, { aniso });
}

// ---- crowd: strips of seated spectators (head and shoulders), four variants stacked vertically.
// One strip is 16 m of people on a 0.5 m seat pitch, so heads line up in columns from row to row. Clothing is a
// muted everyday palette; supporters in the circuit's fan colours sit in clusters at the same places along all
// four strips, so a block of rows sharing one offset shows a block of red (or orange, and so on).
// Returns { cards, deck }.
const CLOTHES = [['#1f2a44', 12], ['#2b2d31', 12], ['#e6e4de', 13], ['#b9bcc0', 9], ['#4a6a8e', 10], ['#c8b89a', 7], ['#5f6b4a', 5], ['#6e2f33', 4],
  ['#8fb0cc', 5], ['#74787e', 9], ['#3f6e6a', 3], ['#c49a9a', 3], ['#b89a3c', 2], ['#2f5a3c', 3], ['#8a8f98', 4]];
const CAPS = [['#e6e4de', 5], ['#1f2a44', 4], ['#2b2d31', 4], ['#74787e', 2], ['#b9bcc0', 2]];
const SKIN = ['#e8c2a0', '#dcae88', '#c48e68', '#a26c48', '#7a4c30', '#eccdb2'];
const HAIR = ['#20160f', '#3a2616', '#6b4a2a', '#a8854e', '#141414', '#8c8c8c', '#55301a'];
function pick(list, r) { let t = 0; for (const [, w] of list) t += w; let q = r() * t; for (const [v, w] of list) { q -= w; if (q <= 0) return v; } return list[0][0]; }
function mixHex(a, b, t) { const p = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)), x = p(a), y = p(b); return `rgb(${x.map((v, i) => Math.round(v + (y[i] - v) * t)).join(',')})`; }
export function crowdTextures(quality, aniso = 4, fans = ['#c4161c', '#e9730c']) {
  const lo = quality === 'low', W = 2048, H = W / 4, SH = H / 4, PX = SH;      // PX = pixels per metre
  const col = canvas(W, H), al = canvas(W, H), g = col.getContext('2d'), a = al.getContext('2d'), r = mulberry(1234);
  const SHADE = '#34353c';
  g.fillStyle = SHADE; g.fillRect(0, 0, W, H); a.fillStyle = '#000'; a.fillRect(0, 0, W, H);
  const both = fn => { fn(g); fn(a); };
  // supporter clusters along the 16 m strip: [centre, half width, colour]
  const clusters = []; for (let c = 0, x = 1 + r() * 2; x < 14.5; c++, x += 5 + r() * 3.5) clusters.push([x, 0.7 + r() * 1.0, fans[c % fans.length]]);
  const fanAt = xm => { for (const [c, hw, colr] of clusters) { const d = Math.min(Math.abs(xm - c), 16 - Math.abs(xm - c)); if (d < hw) return [colr, 0.74]; if (d < hw + 0.8) return [colr, 0.28]; } return [fans[0], 0.05]; };
  const people = Math.round(W / (PX * 0.5));
  for (let k = 0; k < 4; k++) {
    const base = H - k * SH;
    // behind the heads: the row behind, sitting in the shade of this one (what an opaque far-away card shows)
    // (their chests carry most of the clothing colour once the cut-out is gone, so they stay fairly light)
    for (let p = 0; p < people; p++) {
      const [fc, fp] = fanAt((p + 0.5) * 0.5);
      g.fillStyle = mixHex(r() < fp ? fc : pick(CLOTHES, r), SHADE, 0.1 + r() * 0.18);
      g.fillRect((p + 0.07) * PX * 0.5, base - SH, PX * 0.43, SH);
    }
    g.fillStyle = 'rgba(12,12,16,0.34)'; g.fillRect(0, base - SH, W, SH * 0.13);          // shade line between tiers
    for (let p = 0; p < people; p++) {
      if (r() < 0.012) continue;
      const kid = r() < 0.06, sc = (kid ? 0.78 : 0.9 + r() * 0.16) * PX;
      const cx = (p + 0.5) * PX * 0.5 + (r() - 0.5) * PX * 0.05;
      const [fc, fp] = fanAt((p + 0.5) * 0.5), fan = r() < fp;
      const shirt = fan ? mixHex(fc, r() < 0.5 ? '#000000' : '#ffffff', r() * 0.16) : pick(CLOTHES, r), skin = SKIN[(r() * SKIN.length) | 0], hair = HAIR[(r() * HAIR.length) | 0];
      const cap = r() < (fan ? 0.55 : 0.24) ? (fan ? fc : pick(CAPS, r)) : null, lean = (r() - 0.5) * 0.05 * sc;
      const sh = 0.50 * sc, hw = 0.205 * sc, hy = base - 0.705 * sc, hr = 0.092 * sc;
      for (const wrapX of [0, W, -W]) {
        const x = cx + wrapX; if (x < -PX || x > W + PX) continue;
        // torso
        const torso = c => { c.beginPath(); c.moveTo(x - hw * 0.86, base + 2); c.lineTo(x - hw, base - sh * 0.72); c.quadraticCurveTo(x - hw * 0.96, base - sh, x - hw * 0.45, base - sh * 1.03); c.lineTo(x + hw * 0.45, base - sh * 1.03); c.quadraticCurveTo(x + hw * 0.96, base - sh, x + hw, base - sh * 0.72); c.lineTo(x + hw * 0.86, base + 2); c.closePath(); };
        g.fillStyle = shirt; torso(g); g.fill(); a.fillStyle = '#fff'; torso(a); a.fill();
        // lit shoulders, body falling into the shade of the row in front: this light-over-dark step is what
        // makes the tiers read as rows from the track
        const gr = g.createLinearGradient(0, base - sh * 1.03, 0, base); gr.addColorStop(0, 'rgba(255,255,255,0.10)'); gr.addColorStop(0.16, 'rgba(0,0,0,0)'); gr.addColorStop(0.5, 'rgba(10,10,14,0.24)'); gr.addColorStop(1, 'rgba(10,10,14,0.46)');
        g.fillStyle = gr; torso(g); g.fill();
        g.fillStyle = 'rgba(0,0,0,0.14)'; g.fillRect(x + hw * 0.45, base - sh * 0.95, hw * 0.5, sh);
        // neck and head
        g.fillStyle = skin; a.fillStyle = '#fff';
        both(c => { c.fillRect(x - hr * 0.42 + lean, hy + hr * 0.6, hr * 0.84, hr * 0.9); c.beginPath(); c.ellipse(x + lean, hy, hr * 0.86, hr * 1.06, 0, 0, 6.2832); c.fill(); });
        g.fillStyle = 'rgba(0,0,0,0.16)'; g.beginPath(); g.ellipse(x + lean + hr * 0.3, hy + hr * 0.1, hr * 0.5, hr * 0.9, 0, 0, 6.2832); g.fill();
        // hair or cap
        g.fillStyle = cap || hair;
        both(c => { c.beginPath(); c.ellipse(x + lean, hy - hr * 0.28, hr * 0.92, hr * 0.84, 0, Math.PI, 6.2832); c.fill(); });
        if (cap) both(c => { c.fillRect(x + lean - hr * 0.95, hy - hr * 0.34, hr * 1.9, hr * 0.2); });
        if (r() < 0.2) { g.fillStyle = '#16161a'; g.fillRect(x + lean - hr * 0.62, hy - hr * 0.08, hr * 1.24, hr * 0.26); }
        // raised arm now and then
        if (wrapX === 0 && r() < 0.035) {
          g.strokeStyle = shirt; a.strokeStyle = '#fff'; const ax = x + (r() < 0.5 ? -1 : 1) * hw * 0.95;
          both(c => { c.lineWidth = hr * 0.75; c.lineCap = 'round'; c.beginPath(); c.moveTo(ax, base - sh * 0.8); c.lineTo(ax + (ax - x) * 0.25, hy - hr * 1.5); c.stroke(); });
          g.fillStyle = skin; both(c => { c.beginPath(); c.arc(ax + (ax - x) * 0.25, hy - hr * 1.75, hr * 0.42, 0, 6.2832); c.fill(); });
        }
      }
    }
  }
  const cards = maskedTex(col, al, { aniso });
  // deck: the seating tiers themselves (8 rows of 16 seats per tile): shaded riser, tread, a row of seat shells
  const D = lo ? 256 : 512, dk = canvas(D), d = dk.getContext('2d'), cell = D / 16, rowH = D / 8;
  d.fillStyle = '#5a5c60'; d.fillRect(0, 0, D, D);
  for (let row = 0; row < 8; row++) {
    const y = row * rowH;
    d.fillStyle = '#2c2d31'; d.fillRect(0, y + rowH * 0.78, D, rowH * 0.22);            // riser in shade
    d.fillStyle = 'rgba(255,255,255,0.10)'; d.fillRect(0, y + rowH * 0.74, D, rowH * 0.04);
    for (let p = 0; p < 16; p++) {
      d.fillStyle = mixHex('#5b6676', '#30343c', r() * 0.5); d.fillRect((p + 0.14) * cell, y + rowH * 0.1, cell * 0.72, rowH * 0.5);
      d.fillStyle = 'rgba(255,255,255,0.12)'; d.fillRect((p + 0.14) * cell, y + rowH * 0.1, cell * 0.72, rowH * 0.08);
    }
  }
  return { cards, deck: toTex(dk, { aniso }) };
}

// Crowd cards are cut out by alpha only up close. Further away the cut-out would shimmer (the mip chain averages
// the mask), so the test fades out and the card becomes a plain mip-mapped picture of a row in front of a shaded one.
export function crowdMaterial(map, glow = 0.2) {
  // a little self-light keeps a stand that faces away from the sun, or sits under its roof, readable
  const m = new THREE.MeshLambertMaterial({ map, alphaTest: 0.5, vertexColors: true, emissive: 0xffffff, emissiveMap: map, emissiveIntensity: glow });
  m.onBeforeCompile = sh => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <alphatest_fragment>',
      'if (diffuseColor.a < 0.5 * (1.0 - smoothstep(22.0, 48.0, length(vViewPosition)))) discard;\ndiffuseColor.a = 1.0;');
  };
  return m;
}

// pit building facade: one team bay (17 m x 9.6 m): two garage doors, fascia band, glazed hospitality floor, roof edge
export function pitFacadeTexture(aniso = 4, night = false) {
  const W = 1024, H = 512, c = canvas(W, H), g = c.getContext('2d'), r = mulberry(31);
  const X = m => m / 17 * W, Y = m => H - m / 9.6 * H;
  g.fillStyle = '#e4e5e3'; g.fillRect(0, 0, W, H);
  // upper floor glazing 5.9 .. 9.0 m
  const gl = g.createLinearGradient(0, Y(9.0), 0, Y(5.9)); gl.addColorStop(0, night ? '#2b3440' : '#5f7f9a'); gl.addColorStop(0.55, night ? '#1a2029' : '#2f4359'); gl.addColorStop(1, night ? '#3a3f42' : '#1c2733');
  g.fillStyle = gl; g.fillRect(0, Y(9.0), W, Y(5.9) - Y(9.0));
  if (night) for (let i = 0; i < 9; i++) { g.fillStyle = `rgba(255,214,150,${0.25 + r() * 0.5})`; g.fillRect(X(0.4 + i * 1.9 + r() * 0.3), Y(8.7), X(1.2 + r() * 0.5), Y(6.3) - Y(8.7)); }
  g.fillStyle = 'rgba(255,255,255,0.10)'; g.beginPath(); g.moveTo(X(2), Y(9)); g.lineTo(X(6), Y(9)); g.lineTo(X(3), Y(5.9)); g.lineTo(X(-1), Y(5.9)); g.fill();
  g.beginPath(); g.moveTo(X(10), Y(9)); g.lineTo(X(11.5), Y(9)); g.lineTo(X(8.5), Y(5.9)); g.lineTo(X(7), Y(5.9)); g.fill();
  g.fillStyle = '#d9dbdc'; for (let m = 0; m <= 17; m += 1.7) g.fillRect(X(m) - 2, Y(9.0), 4, Y(5.9) - Y(9.0));
  g.fillRect(0, Y(7.45) - 2, W, 4);
  // balcony rail and slab
  g.fillStyle = '#c9cbcc'; g.fillRect(0, Y(5.9), W, Y(5.7) - Y(5.9));
  g.fillStyle = 'rgba(30,34,40,0.55)'; g.fillRect(0, Y(6.9), W, 3); for (let m = 0; m <= 17; m += 0.85) g.fillRect(X(m) - 1, Y(6.9), 2, Y(5.9) - Y(6.9));
  // roof edge
  g.fillStyle = '#3a3d42'; g.fillRect(0, 0, W, Y(9.0)); g.fillStyle = '#55595f'; g.fillRect(0, Y(9.0) - 4, W, 4);
  // fascia band 4.2 .. 5.7 (team banner goes on top of it)
  g.fillStyle = '#f1f1ee'; g.fillRect(0, Y(5.7), W, Y(4.2) - Y(5.7));
  g.fillStyle = 'rgba(0,0,0,0.18)'; g.fillRect(0, Y(4.2) - 3, W, 3);
  // doors: two openings 6.6 m wide, 3.9 m high
  for (const x0 of [1.3, 9.1]) {
    const x = X(x0), w = X(6.6), y = Y(3.9), h = Y(0) - Y(3.9);
    const dg = g.createLinearGradient(0, y, 0, y + h); dg.addColorStop(0, night ? '#565a5e' : '#101214'); dg.addColorStop(0.5, night ? '#8a8f93' : '#2a2e32'); dg.addColorStop(1, night ? '#70757a' : '#3b4045');
    g.fillStyle = dg; g.fillRect(x, y, w, h);
    // interior: back wall panels, overhead light bar, floor sheen
    g.fillStyle = night ? 'rgba(235,238,240,0.85)' : 'rgba(205,210,214,0.42)'; g.fillRect(x + w * 0.06, y + h * 0.3, w * 0.88, h * 0.42);
    g.fillStyle = night ? 'rgba(40,44,50,0.5)' : 'rgba(20,22,26,0.55)'; for (let k = 1; k < 6; k++) g.fillRect(x + w * 0.06 + k * w * 0.88 / 6 - 1, y + h * 0.3, 2, h * 0.42);
    g.fillStyle = night ? '#ffffff' : 'rgba(255,255,255,0.75)'; g.fillRect(x + w * 0.1, y + h * 0.1, w * 0.8, h * 0.035);
    g.fillStyle = 'rgba(15,16,18,0.7)'; g.fillRect(x + w * 0.1, y + h * 0.56, w * 0.16, h * 0.44); g.fillRect(x + w * 0.74, y + h * 0.56, w * 0.16, h * 0.44);
    const sg2 = g.createLinearGradient(x, 0, x + w, 0); sg2.addColorStop(0, 'rgba(0,0,0,0.5)'); sg2.addColorStop(0.08, 'rgba(0,0,0,0)'); sg2.addColorStop(0.92, 'rgba(0,0,0,0)'); sg2.addColorStop(1, 'rgba(0,0,0,0.5)');
    g.fillStyle = sg2; g.fillRect(x, y, w, h);
    g.fillStyle = '#b9bcbe'; g.fillRect(x - 4, y - 5, w + 8, 5);
  }
  // pillars get a little dirt
  for (let i = 0; i < 500; i++) { g.fillStyle = `rgba(60,60,58,${r() * 0.06})`; g.fillRect(r() * W, Y(4.2) + r() * (H - Y(4.2)), 2 + r() * 5, 2 + r() * 14); }
  const t = toTex(c, { aniso }); t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

// soft radial glow for lamps and floodlights
export function glowTexture() {
  const S = 128, c = canvas(S), g = c.getContext('2d');
  const gr = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.12, 'rgba(255,255,255,0.85)'); gr.addColorStop(0.3, 'rgba(255,255,255,0.28)'); gr.addColorStop(0.6, 'rgba(255,255,255,0.07)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, S, S);
  return toTex(c, { repeat: false, aniso: 1 });
}
