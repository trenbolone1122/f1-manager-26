// F1 Manager 26: Procedural high-detail Team Wear 3D assets (Three.js r160 WebGL2).
// Builds sculpted parametric geometry + procedural canvas normal/roughness textures for:
//   - 6-panel structured baseball team cap (front/side/rear detail)
//   - Pit wall race-engineer broadcast headset (stitched headband, sliders, yokes, creased cushions, boom mic, coiled cable)
//   - Sculpted team polo shirt (anatomical torso, folds, set-in sleeves, ribbed cuffs, folded polo collar, 3D placket & buttons)
//   - Sculpted team softshell jacket (structured torso, padded stand collar, 3D zip with teeth & puller, pockets, articulated sleeves & storm cuffs)
//   - Pit crew kit suit textures & 3D protective accessories (knee pads, utility belt & hip transceiver, helmet boom mic) for acquireDriverRig
import * as THREE from 'three';
import { POLO_PRINTS, JACKET_PRINTS, GARMENT_X, GARMENT_Y, TRACK_CREW_SUIT, hemY, printOnCloth, clothMetric } from './apparel-layout.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

// Deterministic 2D hash for crisp procedural fabric/leather/foam normal maps
function hash2(x, y) {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function valueNoise2(x, y, period) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const wrap = (k) => ((k % period) + period) % period;
  const x0 = wrap(xi), x1 = wrap(xi + 1);
  const y0 = wrap(yi), y1 = wrap(yi + 1);
  const a = hash2(x0, y0);
  const b = hash2(x1, y0);
  const c = hash2(x0, y1);
  const d = hash2(x1, y1);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}

function fbmTile(u, v, baseFreq, octaves) {
  let sum = 0;
  let amp = 0.55;
  let freq = baseFreq;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += amp * valueNoise2(u * freq, v * freq, freq);
    norm += amp;
    freq *= 2;
    amp *= 0.5;
  }
  return sum / norm;
}

/**
 * Converts a scalar tileable heightfield Float32Array (size x size) into a tangent-space NormalMap CanvasTexture.
 */
function heightToNormalTexture(heights, size, strength, repeatX, repeatY, maxAniso) {
  const cv = document.createElement('canvas');
  cv.width = size;
  cv.height = size;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;
  const mask = size - 1;
  for (let y = 0; y < size; y++) {
    const ym = (y - 1) & mask;
    const yp = (y + 1) & mask;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1) & mask;
      const xp = (x + 1) & mask;
      const dx = (heights[y * size + xp] - heights[y * size + xm]) * strength;
      const dy = (heights[yp * size + x] - heights[ym * size + x]) * strength;
      let nx = -dx;
      let ny = -dy;
      let nz = 1.0;
      const inv = 1 / Math.hypot(nx, ny, nz);
      nx *= inv;
      ny *= inv;
      nz *= inv;
      const o = (y * size + x) * 4;
      d[o] = Math.round((nx * 0.5 + 0.5) * 255);
      d[o + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      d[o + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      d[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = Math.min(4, maxAniso || 4);
  tex.needsUpdate = true;
  return tex;
}

function heightToRoughnessTexture(heights, size, rMin, rMax, repeatX, repeatY, maxAniso) {
  const cv = document.createElement('canvas');
  cv.width = size;
  cv.height = size;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;
  for (let i = 0; i < size * size; i++) {
    const v = Math.round(clamp(rMin + (rMax - rMin) * heights[i], 0, 1) * 255);
    const o = i * 4;
    d[o] = v;
    d[o + 1] = v;
    d[o + 2] = v;
    d[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = Math.min(4, maxAniso || 4);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Shared procedural PBR maps cached once per studio stage (zero extra image files).
 */
export function acquireTeamwearMaps(st) {
  if (st.teamwearMaps) return st.teamwearMaps;
  const maxAniso = st.renderer ? st.renderer.capabilities.getMaxAnisotropy() : 4;

  // 1. Diagonal 2/2 cotton twill weave (caps, straps, sweatband)
  const twillN = 128;
  const twillH = new Float32Array(twillN * twillN);
  for (let y = 0; y < twillN; y++) {
    for (let x = 0; x < twillN; x++) {
      const diag = ((x + y) % 8) / 8;
      const wale = Math.sin(diag * Math.PI * 2) * 0.45 + 0.5;
      const weft = Math.sin((y % 4) / 4 * Math.PI * 2) * 0.22;
      const warp = Math.sin((x % 4) / 4 * Math.PI * 2) * 0.14;
      const grain = (hash2(x, y) - 0.5) * 0.10;
      twillH[y * twillN + x] = clamp(0.5 + (wale - 0.5) * 0.65 + weft + warp + grain, 0, 1);
    }
  }
  const twillNormal = heightToNormalTexture(twillH, twillN, 1.8, 12, 6, maxAniso);
  const twillRough = heightToRoughnessTexture(twillH, twillN, 0.78, 0.94, 12, 6, maxAniso);

  // 2. Fine pebbled leatherette with micro-grain (headset cushions & padded headband)
  const leathN = 128;
  const leathH = new Float32Array(leathN * leathN);
  for (let y = 0; y < leathN; y++) {
    for (let x = 0; x < leathN; x++) {
      const u = x / leathN;
      const v = y / leathN;
      const pebble = fbmTile(u, v, 16, 3);
      const cell = Math.abs(Math.sin(u * Math.PI * 24 + pebble * 2.5) * Math.cos(v * Math.PI * 24 - pebble * 2.1));
      const crease = Math.sin(v * Math.PI * 4 + pebble * 1.4) * 0.12;
      leathH[y * leathN + x] = clamp(0.42 * pebble + 0.46 * Math.pow(cell, 0.55) + crease, 0, 1);
    }
  }
  const leatherNormal = heightToNormalTexture(leathH, leathN, 1.9, 6, 4, maxAniso);
  const leatherRough = heightToRoughnessTexture(leathH, leathN, 0.42, 0.68, 6, 4, maxAniso);

  // 3. Brushed stainless steel / machined anodized aluminum (headset sliders, yokes, cap clasp)
  const brushN = 128;
  const brushH = new Float32Array(brushN * brushN);
  for (let y = 0; y < brushN; y++) {
    const rowStreak = hash2(17, y) * 0.55 + hash2(53, (y >> 1)) * 0.35;
    for (let x = 0; x < brushN; x++) {
      const fine = (hash2(x, y) - 0.5) * 0.16;
      const longWave = valueNoise2(x / 32, y / 2, 64) * 0.30;
      brushH[y * brushN + x] = clamp(rowStreak * 0.65 + longWave + fine, 0, 1);
    }
  }
  const brushedNormal = heightToNormalTexture(brushH, brushN, 0.9, 3, 3, maxAniso);
  const brushedRough = heightToRoughnessTexture(brushH, brushN, 0.20, 0.38, 3, 3, maxAniso);

  // 4. Open-cell acoustic foam (boom mic windscreen)
  const foamN = 128;
  const foamH = new Float32Array(foamN * foamN);
  for (let y = 0; y < foamN; y++) {
    for (let x = 0; x < foamN; x++) {
      const u = x / foamN;
      const v = y / foamN;
      const p1 = fbmTile(u, v, 24, 3);
      const pore = hash2(x, y) > 0.72 ? 0.15 : 0.75;
      foamH[y * foamN + x] = clamp(p1 * 0.65 + pore * 0.35, 0, 1);
    }
  }
  const foamNormal = heightToNormalTexture(foamH, foamN, 2.8, 4, 4, maxAniso);

  // 5. Woven carbon-matte micro-weave (headset outer shell housing)
  const carbN = 64;
  const carbH = new Float32Array(carbN * carbN);
  for (let y = 0; y < carbN; y++) {
    for (let x = 0; x < carbN; x++) {
      const bx = (x >> 2) & 1;
      const by = (y >> 2) & 1;
      const dir = (bx ^ by) ? ((x & 3) / 4) : ((y & 3) / 4);
      const strand = Math.sin(dir * Math.PI);
      carbH[y * carbN + x] = clamp(0.32 + 0.58 * strand, 0, 1);
    }
  }
  const carbonNormal = heightToNormalTexture(carbH, carbN, 1.35, 9, 9, maxAniso);
  const carbonRough = heightToRoughnessTexture(carbH, carbN, 0.34, 0.50, 9, 9, maxAniso);

  // 6. Perforated acoustic driver grille cloth (inside headset earcups)
  const grilCv = document.createElement('canvas');
  grilCv.width = 128;
  grilCv.height = 128;
  const gx = grilCv.getContext('2d');
  gx.fillStyle = '#181b22';
  gx.fillRect(0, 0, 128, 128);
  for (let y = 4; y < 128; y += 8) {
    const off = ((y / 8) & 1) ? 4 : 0;
    for (let x = 4; x < 128; x += 8) {
      gx.fillStyle = '#07080b';
      gx.beginPath();
      gx.arc((x + off) % 128, y, 2.2, 0, Math.PI * 2);
      gx.fill();
    }
  }
  const grilleMap = new THREE.CanvasTexture(grilCv);
  grilleMap.colorSpace = THREE.SRGBColorSpace;
  grilleMap.wrapS = THREE.RepeatWrapping;
  grilleMap.wrapT = THREE.RepeatWrapping;
  grilleMap.repeat.set(3, 4);

  // 7. Soft contact shadow disc (shared across teamwear objects)
  const shCv = document.createElement('canvas');
  shCv.width = shCv.height = 128;
  const sx = shCv.getContext('2d');
  const sg = sx.createRadialGradient(64, 64, 6, 64, 64, 60);
  sg.addColorStop(0, 'rgba(0,0,0,0.56)');
  sg.addColorStop(0.58, 'rgba(0,0,0,0.24)');
  sg.addColorStop(1, 'rgba(0,0,0,0)');
  sx.fillStyle = sg;
  sx.fillRect(0, 0, 128, 128);
  const shadowTex = new THREE.CanvasTexture(shCv);

  // 8. Cotton/poly polo pique honeycomb waffle knit (team polo shirt body & sleeves)
  const piqN = 128;
  const piqH = new Float32Array(piqN * piqN);
  for (let y = 0; y < piqN; y++) {
    for (let x = 0; x < piqN; x++) {
      const u = (x % 8) / 8;
      const v = (y % 8) / 8;
      const diagA = Math.sin((u + v) * Math.PI * 2);
      const diagB = Math.sin((u - v) * Math.PI * 2);
      const cell = (diagA * diagB) * 0.5 + 0.5;
      const fine = (hash2(x, y) - 0.5) * 0.08;
      piqH[y * piqN + x] = clamp(0.24 + 0.64 * Math.pow(cell, 0.72) + fine, 0, 1);
    }
  }
  const piqueNormal = heightToNormalTexture(piqH, piqN, 1.55, 14, 14, maxAniso);
  const piqueRough = heightToRoughnessTexture(piqH, piqN, 0.78, 0.96, 14, 14, maxAniso);

  // 9. Fine 1x1 vertical ribbed knit (polo folded collar, sleeve cuffs, jacket storm cuffs)
  const ribN = 128;
  const ribH = new Float32Array(ribN * ribN);
  for (let y = 0; y < ribN; y++) {
    for (let x = 0; x < ribN; x++) {
      const col = Math.sin((x / 6) * Math.PI * 2) * 0.5 + 0.5;
      const vStitch = Math.sin((y / 4 + Math.abs(((x % 6) - 3) / 3)) * Math.PI * 2) * 0.14;
      const fine = (hash2(x, y) - 0.5) * 0.06;
      ribH[y * ribN + x] = clamp(0.22 + 0.62 * col + vStitch + fine, 0, 1);
    }
  }
  const ribKnitNormal = heightToNormalTexture(ribH, ribN, 1.75, 10, 4, maxAniso);
  const ribKnitRough = heightToRoughnessTexture(ribH, ribN, 0.76, 0.94, 10, 4, maxAniso);

  // 10. Technical motorsport softshell micro-ripstop weave (team jacket)
  const ssN = 128;
  const ssH = new Float32Array(ssN * ssN);
  for (let y = 0; y < ssN; y++) {
    for (let x = 0; x < ssN; x++) {
      const warp = Math.sin((x / 4) * Math.PI * 2) * 0.16;
      const weft = Math.sin((y / 4) * Math.PI * 2) * 0.16;
      const ripX = (x % 16 === 0) ? 0.18 : 0;
      const ripY = (y % 16 === 0) ? 0.18 : 0;
      const fine = (hash2(x, y) - 0.5) * 0.04;
      ssH[y * ssN + x] = clamp(0.46 + warp * 0.45 + weft * 0.45 + Math.max(ripX, ripY) + fine, 0, 1);
    }
  }
  const softshellNormal = heightToNormalTexture(ssH, ssN, 0.85, 18, 18, maxAniso);
  const softshellRough = heightToRoughnessTexture(ssH, ssN, 0.68, 0.84, 18, 18, maxAniso);

  st.teamwearMaps = {
    twillNormal,
    twillRough,
    leatherNormal,
    leatherRough,
    brushedNormal,
    brushedRough,
    foamNormal,
    carbonNormal,
    carbonRough,
    grilleMap,
    shadowTex,
    piqueNormal,
    piqueRough,
    ribKnitNormal,
    ribKnitRough,
    softshellNormal,
    softshellRough,
  };
  return st.teamwearMaps;
}

// ===========================================================================
// 1. HIGH-DETAIL PROCEDURAL 6-PANEL BASEBALL TEAM CAP
// ===========================================================================
// Coordinate frame (matches renderTeamWearView & renderDriverView):
//   +Z = front (brim forward), +X = cap left temple (faces camera in capSide),
//   -Z = rear (horseshoe arch cutout + adjustable strap & brushed-metal buckle),
//   +Y = up (base rim y ≈ -0.014, apex y ≈ +0.100).

/**
 * Evaluates a point on the sculpted 6-panel athletic baseball cap crown.
 * theta: azimuth in [-PI, PI], 0 = front (+Z), +PI/2 = left (+X), ±PI = rear (-Z).
 * phi: polar angle from apex (0 = top button, 1 = bottom rim along that azimuth).
 * Returns { x, y, z, rimY, panelSeam } with genuine 6-panel puff + seam groove relief.
 */
function capCrownPoint(theta, phiFrac, innerOffset = 0) {
  // Normalize theta to [-PI, PI]
  let th = theta;
  while (th > Math.PI) th -= Math.PI * 2;
  while (th < -Math.PI) th += Math.PI * 2;

  const ct = Math.cos(th); // +1 front, -1 rear
  const st = Math.sin(th); // +1 left (+X), -1 right (-X)
  const frontW = Math.max(0, ct);
  const rearW = Math.max(0, -ct);

  // Rear horseshoe arch cutout centered at |th| = PI (angular half-width ~26 deg)
  const rearDist = Math.abs(Math.abs(th) - Math.PI); // 0 at exact back
  const archHalf = 0.455; // ~26 deg half-width
  let archLift = 0;
  if (rearDist < archHalf) {
    const q = rearDist / archHalf;
    // Smooth horseshoe arch height (36 mm cutout above lower hem)
    archLift = 0.036 * Math.pow(Math.max(0, 1 - q * q), 0.72);
  }

  // Lower hem contour: sits slightly lower at sides/temples, dips gently over brow, rises at rear arch
  const baseY = -0.015 - 0.004 * st * st + 0.002 * frontW + archLift;
  const apexY = 0.098;

  // Polar sweep angle: structured front forehead rises steeper (buckram support!) before rounding to crown
  const maxPhi = Math.PI * 0.515;
  const phi = phiFrac * maxPhi;
  const sp = Math.sin(phi);
  const cp = Math.cos(phi);

  // Horizontal radii: athletic oval head proportion (slightly longer front-to-back, full structured front)
  let rx = 0.1065;
  let rz = 0.1185 + 0.003 * rearW;

  // Front buckram reinforcement: fills out the upper forehead (phiFrac 0.35..0.85) so front logo sits crisp and proud!
  const buckramProfile = frontW * frontW * Math.sin(clamp((phiFrac - 0.15) / 0.85, 0, 1) * Math.PI);
  const browFill = 0.0095 * buckramProfile;

  // Soft natural taper at rear panels
  const rearSoft = -0.0035 * rearW * smoothstep(0.15, 0.75, phiFrac);

  // 6-panel gore segmentation: seams at 0, ±60, ±120, ±180 deg!
  // Each panel has subtle outward domed puff + narrow recessed stitched valley right along the seam!
  const goreAngle = ((th + Math.PI * 2) % (Math.PI / 3)) / (Math.PI / 3); // 0..1 across each 60-deg panel
  const distToSeam = Math.min(goreAngle, 1 - goreAngle); // 0 at seam, 0.5 at panel center
  const seamWeight = smoothstep(0.06, 0.22, phiFrac) * (1 - 0.25 * smoothstep(0.92, 1.0, phiFrac));
  // Subtle rounded panel puff (+1.2 mm center) and clean stitched seam groove (-0.75 mm at seam)
  const panelPuff = 0.0012 * Math.sin(goreAngle * Math.PI) * seamWeight;
  const seamGroove = -0.00075 * Math.exp(-Math.pow(distToSeam / 0.036, 2)) * seamWeight;

  // Gentle vertical height shaping (super-ellipse crown silhouette, NOT a raw hemisphere!)
  const yRaw = baseY + (apexY - baseY) * Math.pow(Math.max(0, cp), 0.88);
  const horizProfile = Math.pow(Math.max(0, sp), 0.78);

  // Radial swell near lower third + slight tuck at very bottom band
  const lowerSwell = 1 + 0.032 * Math.sin(phiFrac * Math.PI) - 0.012 * smoothstep(0.88, 1.0, phiFrac);

  const rRad = horizProfile * lowerSwell;
  const rBoost = browFill + rearSoft + panelPuff + seamGroove + innerOffset;

  const x = (rx * rRad + rBoost * Math.abs(st) * (0.45 + 0.55 * sp)) * st;
  const z = (rz * rRad + rBoost * (0.35 + 0.65 * sp)) * ct;
  const y = yRaw + (panelPuff + seamGroove) * 0.45 * cp + innerOffset * 0.85 * cp;

  return { x, y, z, archLift, distToSeam };
}

function buildCapGeometries(st, isPhone) {
  const key = isPhone ? 'cap_geo_v3_lo' : 'cap_geo_v3_hi';
  if (st.sharedGeos.has(key)) return st.sharedGeos.get(key);

  const nTheta = isPhone ? 72 : 120; // divisible by 6 so panel seams hit exact vertex columns!
  const nPhi = isPhone ? 18 : 28;

  // --- 1. Outer 6-panel crown ---
  const buildShell = (innerOffset, flipWinding) => {
    const pos = [];
    const uv = [];
    const idx = [];
    for (let ip = 0; ip <= nPhi; ip++) {
      // Cluster slightly more rings near apex and bottom hem for crisp silhouette
      const t = ip / nPhi;
      const phiFrac = Math.pow(t, 0.94);
      for (let it = 0; it <= nTheta; it++) {
        // Sweep from -PI (rear) through 0 (front) to +PI (rear): u = 0.5 is exact FRONT (+Z), u = 0.75 is LEFT (+X), u = 0.25 is RIGHT (-X)!
        const u = it / nTheta;
        const th = (u - 0.5) * Math.PI * 2;
        const p = capCrownPoint(th, phiFrac, innerOffset);
        pos.push(p.x, p.y, p.z);
        // Canvas texture v: 1 at apex (canvas y=0), 0 at base rim (canvas y=H)
        uv.push(u, 1 - t);
      }
    }
    const stride = nTheta + 1;
    for (let ip = 0; ip < nPhi; ip++) {
      for (let it = 0; it < nTheta; it++) {
        const a = ip * stride + it;
        const b = a + 1;
        const c = a + stride;
        const d = c + 1;
        if (flipWinding) {
          idx.push(a, b, c, b, d, c);
        } else {
          idx.push(a, c, b, b, c, d);
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    // Weld seam normals across u=0 and u=1 (rear center seam)
    const nor = geo.attributes.normal;
    for (let ip = 0; ip <= nPhi; ip++) {
      const i0 = ip * stride;
      const i1 = ip * stride + nTheta;
      const nx = nor.getX(i0) + nor.getX(i1);
      const ny = nor.getY(i0) + nor.getY(i1);
      const nz = nor.getZ(i0) + nor.getZ(i1);
      const inv = 1 / (Math.hypot(nx, ny, nz) || 1);
      nor.setXYZ(i0, nx * inv, ny * inv, nz * inv);
      nor.setXYZ(i1, nx * inv, ny * inv, nz * inv);
    }
    nor.needsUpdate = true;
    return geo;
  };

  const outerCrown = buildShell(0, false);
  const innerCrown = buildShell(-0.0032, true);

  // --- 2. Rolled bottom hem & rear arch binding rim ---
  const rimPts = [];
  for (let it = 0; it < nTheta; it++) {
    const th = (it / nTheta - 0.5) * Math.PI * 2;
    const p = capCrownPoint(th, 1.0, -0.0014);
    rimPts.push(new THREE.Vector3(p.x, p.y, p.z));
  }
  const rimCurve = new THREE.CatmullRomCurve3(rimPts, true);
  const rimBinding = new THREE.TubeGeometry(rimCurve, isPhone ? 64 : 108, 0.0024, isPhone ? 6 : 8, true);

  // --- 3. Inner stitched cotton sweatband ---
  const sbPos = [];
  const sbUv = [];
  const sbIdx = [];
  const sbRings = 6;
  const sbSegs = isPhone ? 56 : 84;
  for (let ir = 0; ir <= sbRings; ir++) {
    const f = ir / sbRings;
    const phiFrac = 1.0 - f * 0.24; // ~28 mm tall band inside lower rim
    for (let it = 0; it <= sbSegs; it++) {
      const u = it / sbSegs;
      const th = (u - 0.5) * Math.PI * 2;
      const p = capCrownPoint(th, phiFrac, -0.0038 - 0.0012 * Math.sin(f * Math.PI));
      sbPos.push(p.x, p.y, p.z);
      sbUv.push(u * 6, f);
    }
  }
  const sbStride = sbSegs + 1;
  for (let ir = 0; ir < sbRings; ir++) {
    for (let it = 0; it < sbSegs; it++) {
      const a = ir * sbStride + it;
      const b = a + 1;
      const c = a + sbStride;
      const d = c + 1;
      // Visible from inside (inward-facing normals!)
      sbIdx.push(a, c, b, b, c, d);
    }
  }
  const sweatband = new THREE.BufferGeometry();
  sweatband.setAttribute('position', new THREE.Float32BufferAttribute(sbPos, 3));
  sweatband.setAttribute('uv', new THREE.Float32BufferAttribute(sbUv, 2));
  sweatband.setIndex(sbIdx);
  sweatband.computeVertexNormals();

  // --- 4. Sculpted curved pre-bent baseball brim with rounded edge + 3D sandwich contrast core ---
  const nu = isPhone ? 32 : 52;
  const nv = isPhone ? 12 : 20;
  const thick = 0.0058;

  // Parametric brim center-surface point
  const brimSurface = (u, v) => {
    // u in [-1, 1] left-to-right, v in [0, 1] brow seam to outer curved nose tip
    // Trimmer temple wrap (~68 deg), normal baseball-cap depth (~80 mm), and strong pre-curved front arch!
    const browTh = u * (Math.PI * 0.378);
    const browPt = capCrownPoint(browTh, 0.995, -0.001);

    // Classic athletic baseball peak planform: sculpted rounded tongue tapering smoothly to ZERO at temple seam!
    const edgeFalloff = Math.pow(Math.max(0, 1 - u * u), 0.74);
    const peakLen = 0.080 * edgeFalloff;

    // Slight inward athletic curve toward front nose so brim never reads wide/flat from front
    const flareX = Math.sin(browTh) * (-0.0028 * v * Math.sqrt(Math.max(0, 1 - u * u)));
    const x = browPt.x + flareX;
    const z = browPt.z + peakLen * v * (0.96 + 0.04 * Math.cos(browTh));

    // Strong iconic pre-bent baseball U-arch across X + sporty downward pitch along Z
    // Both vanish smoothly with edgeFalloff as u -> ±1 so temples tuck flush into the brow seam!
    const camber = -0.0445 * u * u * (0.38 + 0.62 * Math.pow(v, 0.72)) * Math.pow(edgeFalloff, 0.52);
    const pitch = (-0.0175 * v - 0.0095 * v * v) * Math.pow(edgeFalloff, 0.50);
    const y = browPt.y + 0.003 + camber + pitch;

    // Subtle concentric stitch ridge micro-relief (6 stitch rows along v!)
    const stitchWave = (v > 0.14 && v < 0.92)
      ? 0.00028 * Math.pow(Math.max(0, Math.cos((v - 0.14) / 0.13 * Math.PI * 2)), 6) * edgeFalloff
      : 0;

    return { x, y, z, stitchWave, edgeFalloff };
  };

  // Build top brim surface, bottom under-brim surface, and multi-strip rounded edge (top bevel + sandwich core + bottom bevel)
  const buildBrimFace = (isTop) => {
    const pos = [];
    const uv = [];
    const idx = [];
    const sign = isTop ? 1 : -1;
    for (let iv = 0; iv <= nv; iv++) {
      const v = iv / nv;
      // Gently taper thickness slightly at very front rim before rounded lip
      const baseHalfT = thick * 0.5 * (1 - 0.16 * v * v);
      for (let iu = 0; iu <= nu; iu++) {
        const u = (iu / nu) * 2 - 1;
        const p = brimSurface(u, v);
        const halfT = baseHalfT * (0.24 + 0.76 * smoothstep(0.0, 0.22, p.edgeFalloff));
        // Compute slight outward tilt for camber normal
        const ny = 1 / Math.sqrt(1 + (0.05 * u) * (0.05 * u));
        const nx = (0.05 * u) * ny;
        const yOff = sign * (halfT + (isTop ? p.stitchWave : p.stitchWave * 0.6));
        pos.push(p.x + nx * yOff * 0.4, p.y + ny * yOff, p.z);
        uv.push(iu / nu, 1 - v);
      }
    }
    const stride = nu + 1;
    for (let iv = 0; iv < nv; iv++) {
      for (let iu = 0; iu < nu; iu++) {
        const a = iv * stride + iu;
        const b = a + 1;
        const c = a + stride;
        const d = c + 1;
        if (isTop) idx.push(a, c, b, b, c, d);
        else idx.push(a, b, c, b, d, c);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    return geo;
  };

  const brimTop = buildBrimFace(true);
  const brimBot = buildBrimFace(false);

  // Rounded outer brim edge split into: upper/lower cloth lip AND middle contrast sandwich stripe!
  const buildBrimRimBand = (ang0, ang1, rBoost = 0) => {
    const pos = [];
    const uv = [];
    const idx = [];
    const nSeg = 4;
    const baseHalfT = thick * 0.5 * (1 - 0.16);
    for (let ia = 0; ia <= nSeg; ia++) {
      const f = ia / nSeg;
      const ang = ang0 + (ang1 - ang0) * f; // +PI/2 = top edge, 0 = front nose, -PI/2 = bottom edge
      for (let iu = 0; iu <= nu; iu++) {
        const u = (iu / nu) * 2 - 1;
        const p = brimSurface(u, 1.0);
        const taper = 0.24 + 0.76 * smoothstep(0.0, 0.22, p.edgeFalloff);
        const halfT = baseHalfT * taper;
        const dy = Math.sin(ang) * halfT;
        const dz = Math.cos(ang) * (halfT * 0.72 + rBoost * taper);
        // Outward tangent along brim nose (blends +Z at center, ±X at temples)
        const browTh = u * (Math.PI * 0.378);
        const ox = Math.sin(browTh) * 0.55;
        const oz = Math.cos(browTh);
        const olen = Math.hypot(ox, oz) || 1;
        pos.push(p.x + (ox / olen) * dz, p.y + dy, p.z + (oz / olen) * dz);
        uv.push(iu / nu * 4, f);
      }
    }
    const stride = nu + 1;
    for (let ia = 0; ia < nSeg; ia++) {
      for (let iu = 0; iu < nu; iu++) {
        const a = ia * stride + iu;
        const b = a + 1;
        const c = a + stride;
        const d = c + 1;
        idx.push(a, c, b, b, c, d);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    return geo;
  };

  // Upper cloth lip (PI/2 .. +0.34), sandwich contrast core (+0.36 .. -0.36), lower cloth lip (-0.34 .. -PI/2)
  const brimEdgeUpper = buildBrimRimBand(Math.PI * 0.5, 0.34, 0.0);
  const brimSandwich = buildBrimRimBand(0.37, -0.37, 0.00045);
  const brimEdgeLower = buildBrimRimBand(-0.34, -Math.PI * 0.5, 0.0);

  // --- 5. Fabric-covered squatchee top button (bottom-to-top Lathe profile so normals face OUTWARD!) ---
  const btnPts = [
    new THREE.Vector2(0.0068, -0.0008),
    new THREE.Vector2(0.0092, 0.0012),
    new THREE.Vector2(0.0105, 0.0030),
    new THREE.Vector2(0.0102, 0.0052),
    new THREE.Vector2(0.0082, 0.0072),
    new THREE.Vector2(0.0046, 0.0082),
    new THREE.Vector2(0.000, 0.0085),
  ];
  const squatchee = new THREE.LatheGeometry(btnPts, isPhone ? 18 : 28);
  squatchee.translate(0, 0.0978, 0);

  // --- 6. Six embroidered ventilation eyelets + dark center holes ---
  const eyeletRingProto = new THREE.TorusGeometry(0.0042, 0.00145, isPhone ? 8 : 10, isPhone ? 14 : 20);
  const eyeletHoleProto = new THREE.CircleGeometry(0.0034, isPhone ? 12 : 16);
  const eyeletTransforms = [];
  const upVec = new THREE.Vector3(0, 0, 1);
  for (let i = 0; i < 6; i++) {
    // Centered on each of the 6 panels: 30, 90, 150, 210, 270, 330 deg!
    const th = (i + 0.5) * (Math.PI / 3);
    const phiF = 0.29;
    const p = capCrownPoint(th, phiF, 0.0005);
    const pTh = capCrownPoint(th + 0.02, phiF, 0.0005);
    const pPh = capCrownPoint(th, phiF + 0.02, 0.0005);
    const v1 = new THREE.Vector3(pTh.x - p.x, pTh.y - p.y, pTh.z - p.z);
    const v2 = new THREE.Vector3(pPh.x - p.x, pPh.y - p.y, pPh.z - p.z);
    // Normal pointing outward from crown
    const nrm = new THREE.Vector3().crossVectors(v2, v1).normalize();
    if (nrm.dot(new THREE.Vector3(p.x, p.y - 0.01, p.z)) < 0) nrm.negate();
    const quat = new THREE.Quaternion().setFromUnitVectors(upVec, nrm);
    eyeletTransforms.push({
      pos: new THREE.Vector3(p.x, p.y, p.z),
      holePos: new THREE.Vector3(p.x + nrm.x * 0.0005, p.y + nrm.y * 0.0005, p.z + nrm.z * 0.0005),
      quat,
    });
  }

  // --- 7. Rear adjustable woven strap + brushed-metal clasp buckle across horseshoe arch ---
  const strapPts = [];
  const strapSteps = 16;
  const archSpan = 0.44;
  for (let i = 0; i <= strapSteps; i++) {
    const f = i / strapSteps;
    const th = Math.PI - archSpan + f * archSpan * 2;
    const r = 0.1185;
    strapPts.push(new THREE.Vector3(Math.sin(th) * r * 0.91, -0.004, Math.cos(th) * r));
  }
  const strapCurve = new THREE.CatmullRomCurve3(strapPts);
  // Build flat woven strap band (16 mm tall, 2.4 mm thick) along strapCurve
  const buildFlatStrap = (curve, segs, halfH, halfT) => {
    const pos = [];
    const uv = [];
    const idx = [];
    const profile = [
      [-halfT, -halfH],
      [halfT, -halfH],
      [halfT, halfH],
      [-halfT, halfH],
      [-halfT, -halfH],
    ];
    for (let i = 0; i <= segs; i++) {
      const f = i / segs;
      const pt = curve.getPoint(f);
      const tan = curve.getTangent(f).normalize();
      const up = new THREE.Vector3(0, 1, 0);
      const out = new THREE.Vector3().crossVectors(up, tan).normalize();
      // Ensure out points away from cap center (0, 0, 0)
      if (out.x * pt.x + out.z * pt.z < 0) out.negate();
      for (let j = 0; j < profile.length; j++) {
        const [po, py] = profile[j];
        pos.push(pt.x + out.x * po, pt.y + py, pt.z + out.z * po);
        uv.push(f * 3, j / 4);
      }
    }
    const stride = profile.length;
    for (let i = 0; i < segs; i++) {
      for (let j = 0; j < stride - 1; j++) {
        const a = i * stride + j;
        const b = a + 1;
        const c = a + stride;
        const d = c + 1;
        idx.push(a, b, c, b, d, c);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    return geo;
  };
  const rearStrap = buildFlatStrap(strapCurve, isPhone ? 14 : 24, 0.0082, 0.0014);

  // Sleek low-profile curved brushed-metal buckle clasp (contoured frame + clamping bar + slim keeper loop)
  const buckleShell = new THREE.BoxGeometry(0.023, 0.0195, 0.0046, 6, 4, 2);
  {
    const bp = buckleShell.attributes.position;
    for (let i = 0; i < bp.count; i++) {
      const x = bp.getX(i), y = bp.getY(i), z = bp.getZ(i);
      const nx = x / 0.0115, ny = y / 0.00975;
      const rCurve = -0.0022 * nx * nx;
      const edgeTaper = 1 - 0.12 * (nx * nx * ny * ny);
      const zDomed = z * (1 - 0.22 * (nx * nx + ny * ny) * 0.5);
      bp.setXYZ(i, x * edgeTaper, y * edgeTaper, zDomed + rCurve);
    }
    buckleShell.computeVertexNormals();
  }
  const buckleBar = new THREE.CylinderGeometry(0.0014, 0.0014, 0.0205, 12);
  const buckleKeeper = new THREE.BoxGeometry(0.0048, 0.0192, 0.0048, 2, 2, 2);

  const pack = {
    outerCrown,
    innerCrown,
    rimBinding,
    sweatband,
    brimTop,
    brimBot,
    brimEdgeUpper,
    brimSandwich,
    brimEdgeLower,
    squatchee,
    eyeletRingProto,
    eyeletHoleProto,
    eyeletTransforms,
    rearStrap,
    buckleShell,
    buckleBar,
    buckleKeeper,
  };
  st.sharedGeos.set(key, pack);
  return pack;
}

/**
 * Paints the high-resolution 6-panel cap crown texture (2048x1024 desktop, 1024x512 phone).
 * UV convention from buildCapGeometries:
 *   u = 0.50 -> front center (+Z)
 *   u = 0.75 -> left temple (+X, faces camera in capSide view!)
 *   u = 0.25 -> right temple (-X)
 *   u = 0.00 / 1.00 -> rear center (-Z)
 *   y = 0 -> apex button, y = H -> bottom hem
 */
function paintCapCrownCanvas(tv, wear, look, brandFront, brandSide, isPhone, helpers) {
  const { drawBrandWithLook, drawTeamMark, drawWebBand, inkOnHex, lumHex, hexToRgba, shade } = helpers;
  const W = isPhone ? 1024 : 2048;
  const H = isPhone ? 512 : 1024;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const c = cv.getContext('2d');

  // 1. Base woven twill colour with subtle panel-to-panel tonal shading (gives real cut-and-sew depth!)
  c.fillStyle = wear.body;
  c.fillRect(0, 0, W, H);

  const ink = inkOnHex(wear.body);
  const isDarkBody = lumHex(wear.body) < 0.22;
  const seamTint = isDarkBody ? 'rgba(0,0,0,0.34)' : hexToRgba(shade(wear.body, 0.56), 0.34);
  const seamHair = isDarkBody ? 'rgba(0,0,0,0.52)' : hexToRgba(shade(wear.body, 0.45), 0.52);
  const stitchCol = hexToRgba(ink, isDarkBody ? 0.26 : 0.19);

  // Subtle vertical twill shade gradient (soft crown apex highlight, deeper lower brow)
  const gCrown = c.createLinearGradient(0, 0, 0, H);
  gCrown.addColorStop(0, isDarkBody ? 'rgba(255,255,255,0.06)' : 'rgba(255,255,255,0.05)');
  gCrown.addColorStop(0.55, 'rgba(0,0,0,0)');
  gCrown.addColorStop(1, 'rgba(0,0,0,0.12)');
  c.fillStyle = gCrown;
  c.fillRect(0, 0, W, H);

  // Optional team-look accent stripe / web band near bottom crown hem (subtle tailored trim, not a thick white strip!)
  if (look && look.web) {
    drawWebBand(c, look, 0, H * 0.87, W, H * 0.058, Math.max(2, H * 0.005));
  } else {
    // Subtle athletic lower trim piping (thin 2.8% band, refined and tailored!)
    c.fillStyle = wear.trim;
    c.fillRect(0, H * 0.945, W, H * 0.026);
    if (wear.line && wear.line !== wear.trim) {
      c.fillStyle = wear.line;
      c.fillRect(0, H * 0.935, W, H * 0.010);
    }
  }

  // 2. Six gore seam channels + twin-needle topstitching along theta = 0, ±60, ±120, ±180
  // In u space (u = 0.5 + theta/(2*PI)): seams sit at u = 0, 1/6, 2/6, 3/6, 4/6, 5/6, 1!
  const seamUs = [0, 1 / 6, 2 / 6, 3 / 6, 4 / 6, 5 / 6, 1];
  for (const su of seamUs) {
    const sx = su * W;
    // Crisp narrow tinted seam valley (never muddy black!)
    const sg = c.createLinearGradient(sx - W * 0.0036, 0, sx + W * 0.0036, 0);
    sg.addColorStop(0, 'rgba(0,0,0,0)');
    sg.addColorStop(0.5, seamTint);
    sg.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = sg;
    c.fillRect(sx - W * 0.0036, 0, W * 0.0072, H);

    // Fine center seam crease line
    c.strokeStyle = seamHair;
    c.lineWidth = Math.max(1.2, W * 0.00085);
    c.beginPath();
    c.moveTo(sx, 0);
    c.lineTo(sx, H);
    c.stroke();

    // Twin-needle dashed topstitch rows straddling each panel seam!
    c.save();
    c.strokeStyle = stitchCol;
    c.lineWidth = Math.max(1.1, W * 0.00085);
    c.setLineDash([W * 0.0038, W * 0.0028]);
    const stOff = W * 0.0036;
    for (const side of [-1, 1]) {
      c.beginPath();
      c.moveTo(sx + side * stOff, H * 0.05);
      c.lineTo(sx + side * stOff, H * 0.96);
      c.stroke();
    }
    c.restore();
  }

  // Lower hem twin-needle horizontal stitch rows
  c.save();
  c.strokeStyle = stitchCol;
  c.lineWidth = Math.max(1.2, W * 0.0009);
  c.setLineDash([W * 0.0045, W * 0.0030]);
  for (const ry of [H * 0.915, H * 0.980]) {
    c.beginPath();
    c.moveTo(0, ry);
    c.lineTo(W, ry);
    c.stroke();
  }
  c.restore();

  // Measure the non-linear crown, including the t^0.94 sweep in buildShell.
  const drawUndistortedLogo = (cx, cy, worldW, worldH, drawFn) => {
    const metric = clothMetric((u, v) => capCrownPoint((u - 0.5) * Math.PI * 2, v ** 0.94),
      cx / W, cy / H, 0.055, 0.105);
    printOnCloth(c, cx, cy, W / metric.width, H / metric.height, worldW, worldH, drawFn);
  };

  // Front logo: centered cleanly on front buckram forehead well above trim band
  drawUndistortedLogo(W * 0.50, H * 0.584, 0.105, 0.056, (bw, bh) => {
    if (brandFront) {
      drawBrandWithLook(c, tv, look, brandFront, 0, 0, bw, bh, { hc: bh * 1.12, surface: wear.body });
    } else {
      drawTeamMark(c, tv, 0, 0, bw * 0.80, bh * 0.95, wear.body);
    }
  });

  // Side logos: centered on left temple (u = 0.75, +X -> capSide view!) and right temple (u = 0.25, -X)
  if (brandSide) {
    for (const su of [0.75, 0.25]) {
      drawUndistortedLogo(W * su, H * 0.65, 0.076, 0.036, (bw, bh) => {
        drawBrandWithLook(c, tv, look, brandSide, 0, 0, bw, bh, { hc: bh * 1.15, surface: wear.body, mark: true });
      });
    }
  } else {
    // Subtle small woven team crest badge on side temple if no side sponsor sold
    for (const su of [0.75, 0.25]) {
      drawUndistortedLogo(W * su, H * 0.68, 0.034, 0.026, (bw, bh) => {
        drawTeamMark(c, tv, 0, 0, bw, bh, wear.body);
      });
    }
  }

  return cv;
}

/**
 * Paints the stitched pre-curved cap brim texture with 6 concentric quilted topstitch rows.
 */
function paintCapBrimCanvas(brimHex, stitchHex, isPhone) {
  const W = isPhone ? 512 : 1024;
  const H = isPhone ? 256 : 512;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const c = cv.getContext('2d');

  c.fillStyle = brimHex;
  c.fillRect(0, 0, W, H);

  // Smooth subtle shading from brow seam (v=0, y=0) out to curved nose tip (v=1, y=H)
  const bg = c.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, 'rgba(0,0,0,0.12)');
  bg.addColorStop(0.28, 'rgba(0,0,0,0.0)');
  bg.addColorStop(1, 'rgba(0,0,0,0.06)');
  c.fillStyle = bg;
  c.fillRect(0, 0, W, H);

  // 6 concentric quilted brim stitch rows running parallel to the curved outer edge (constant v!)
  const rows = [0.22, 0.35, 0.48, 0.61, 0.74, 0.87];
  for (const rv of rows) {
    const y = rv * H;
    // Slight recessed stitch trough
    c.strokeStyle = 'rgba(0,0,0,0.22)';
    c.lineWidth = Math.max(1.5, H * 0.007);
    c.beginPath();
    c.moveTo(0, y + 1);
    c.lineTo(W, y + 1);
    c.stroke();

    // Dashed thread stitches
    c.save();
    c.strokeStyle = stitchHex;
    c.lineWidth = Math.max(1.2, H * 0.0052);
    c.setLineDash([W * 0.010, W * 0.0065]);
    c.beginPath();
    c.moveTo(0, y);
    c.lineTo(W, y);
    c.stroke();
    c.restore();
  }

  return cv;
}

/**
 * Builds the complete high-detail procedural 6-panel Team Cap object.
 * Preserves exact coordinate origin, orientation, bounding size, and dispose() contract.
 */
export function buildTeamCapObject(st, tv, wear, look, brandFront, brandSide, helpers, opts = {}) {
  const isPhone = !!opts.isPhone;
  const maps = acquireTeamwearMaps(st);
  const pack = buildCapGeometries(st, isPhone);
  const g = new THREE.Group();
  g.name = 'team-cap-6panel';
  const owned = [];

  const maxAniso = st.renderer ? Math.min(8, st.renderer.capabilities.getMaxAnisotropy()) : 4;
  const isDarkBody = helpers.lumHex(wear.body) < 0.22;

  // 1. Crown fabric texture + twill normal/roughness PBR
  const crownCv = paintCapCrownCanvas(tv, wear, look, brandFront, brandSide, isPhone, helpers);
  const crownTex = new THREE.CanvasTexture(crownCv);
  crownTex.colorSpace = THREE.SRGBColorSpace;
  crownTex.anisotropy = maxAniso;
  crownTex.minFilter = THREE.LinearMipmapLinearFilter;
  crownTex.magFilter = THREE.LinearFilter;
  owned.push(crownTex);

  const crownMat = new THREE.MeshPhysicalMaterial({
    map: crownTex,
    normalMap: maps.twillNormal,
    normalScale: new THREE.Vector2(0.42, 0.42),
    roughnessMap: maps.twillRough,
    roughness: 0.90,
    metalness: 0.0,
    sheen: 0.38,
    sheenRoughness: 0.82,
    sheenColor: new THREE.Color(wear.body).lerp(new THREE.Color(0xffffff), 0.28),
  });
  owned.push(crownMat);

  // 2. Inner crown buckram lining & stitched dark sweatband
  const innerMat = new THREE.MeshStandardMaterial({
    color: 0x1a1c22,
    normalMap: maps.twillNormal,
    normalScale: new THREE.Vector2(0.35, 0.35),
    roughness: 0.94,
    metalness: 0.0,
  });
  const sweatMat = new THREE.MeshStandardMaterial({
    color: 0x12141a,
    normalMap: maps.twillNormal,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughness: 0.92,
    metalness: 0.0,
  });
  const bindingMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(wear.body),
    normalMap: maps.twillNormal,
    normalScale: new THREE.Vector2(0.35, 0.35),
    roughness: 0.88,
    sheen: 0.30,
  });
  owned.push(innerMat, sweatMat, bindingMat);

  // 3. Curved brim: upper team colour (or contrast peak), dark anti-glare under-brim, and bright sandwich edge!
  const peakColor = wear.body;
  const underPeakColor = (wear.side && helpers.lumHex(wear.side) < 0.28) ? wear.side : '#16181e';
  const peakStitchHex = helpers.hexToRgba(helpers.inkOnHex(peakColor), isDarkBody ? 0.28 : 0.18);
  const underStitchHex = 'rgba(255,255,255,0.14)';

  const brimTopCv = paintCapBrimCanvas(peakColor, peakStitchHex, isPhone);
  const brimTopTex = new THREE.CanvasTexture(brimTopCv);
  brimTopTex.colorSpace = THREE.SRGBColorSpace;
  brimTopTex.anisotropy = maxAniso;
  const brimBotCv = paintCapBrimCanvas(underPeakColor, underStitchHex, isPhone);
  const brimBotTex = new THREE.CanvasTexture(brimBotCv);
  brimBotTex.colorSpace = THREE.SRGBColorSpace;
  brimBotTex.anisotropy = maxAniso;
  owned.push(brimTopTex, brimBotTex);

  const brimTopMat = new THREE.MeshPhysicalMaterial({
    map: brimTopTex,
    normalMap: maps.twillNormal,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughnessMap: maps.twillRough,
    roughness: 0.88,
    metalness: 0.0,
    sheen: 0.34,
    sheenRoughness: 0.84,
  });
  const brimBotMat = new THREE.MeshPhysicalMaterial({
    map: brimBotTex,
    normalMap: maps.twillNormal,
    normalScale: new THREE.Vector2(0.40, 0.40),
    roughness: 0.92,
    metalness: 0.0,
    sheen: 0.22,
  });
  const sandwichHex = (wear.trim && wear.trim !== peakColor) ? wear.trim : (wear.line || '#ffffff');
  const sandwichMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(sandwichHex),
    normalMap: maps.twillNormal,
    normalScale: new THREE.Vector2(0.28, 0.28),
    roughness: 0.78,
    metalness: 0.0,
    sheen: 0.25,
  });
  const brimEdgeTopMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(peakColor),
    normalMap: maps.twillNormal,
    normalScale: new THREE.Vector2(0.32, 0.32),
    roughness: 0.86,
    sheen: 0.28,
  });
  const brimEdgeBotMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(underPeakColor),
    normalMap: maps.twillNormal,
    normalScale: new THREE.Vector2(0.32, 0.32),
    roughness: 0.90,
  });
  owned.push(brimTopMat, brimBotMat, sandwichMat, brimEdgeTopMat, brimEdgeBotMat);

  // 4. Squatchee top button & embroidered eyelets
  const btnMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(wear.trim || wear.body),
    normalMap: maps.twillNormal,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughness: 0.82,
    sheen: 0.35,
  });
  const eyeletCol = helpers.lumHex(wear.body) > 0.55
    ? helpers.shade(wear.body, 0.72)
    : (wear.trim && helpers.lumHex(wear.trim) < 0.75 ? wear.trim : helpers.shade(wear.body, 1.32));
  const eyeletMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(eyeletCol),
    roughness: 0.62,
    metalness: 0.18,
  });
  const holeMat = new THREE.MeshBasicMaterial({ color: 0x090a0d });
  owned.push(btnMat, eyeletMat, holeMat);

  // 5. Rear woven strap & brushed-metal clasp buckle
  const strapMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(wear.side || wear.body),
    normalMap: maps.twillNormal,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughness: 0.86,
    sheen: 0.25,
  });
  const metalMat = new THREE.MeshStandardMaterial({
    color: 0xdce2ea,
    normalMap: maps.brushedNormal,
    normalScale: new THREE.Vector2(0.28, 0.28),
    roughnessMap: maps.brushedRough,
    roughness: 0.22,
    metalness: 0.92,
  });
  owned.push(strapMat, metalMat);

  // Assemble meshes
  g.add(
    new THREE.Mesh(pack.outerCrown, crownMat),
    new THREE.Mesh(pack.innerCrown, innerMat),
    new THREE.Mesh(pack.rimBinding, bindingMat),
    new THREE.Mesh(pack.sweatband, sweatMat),
    new THREE.Mesh(pack.brimTop, brimTopMat),
    new THREE.Mesh(pack.brimBot, brimBotMat),
    new THREE.Mesh(pack.brimEdgeUpper, brimEdgeTopMat),
    new THREE.Mesh(pack.brimSandwich, sandwichMat),
    new THREE.Mesh(pack.brimEdgeLower, brimEdgeBotMat),
    new THREE.Mesh(pack.squatchee, btnMat),
    new THREE.Mesh(pack.rearStrap, strapMat),
  );

  // Mount 6 embroidered eyelets + recessed ventilation holes
  for (const tr of pack.eyeletTransforms) {
    const ring = new THREE.Mesh(pack.eyeletRingProto, eyeletMat);
    ring.position.copy(tr.pos);
    ring.quaternion.copy(tr.quat);
    const hole = new THREE.Mesh(pack.eyeletHoleProto, holeMat);
    hole.position.copy(tr.holePos);
    hole.quaternion.copy(tr.quat);
    g.add(ring, hole);
  }

  // Mount brushed-metal clasp buckle + clamping bar + strap keeper on the rear arch (-Z)
  const buckleGrp = new THREE.Group();
  buckleGrp.position.set(0.008, -0.004, -0.1195);
  buckleGrp.rotation.y = Math.PI - 0.08;
  const bShell = new THREE.Mesh(pack.buckleShell, metalMat);
  const bBar = new THREE.Mesh(pack.buckleBar, metalMat);
  bBar.position.set(0.0055, 0, 0.0028);
  const bKeep = new THREE.Mesh(pack.buckleKeeper, metalMat);
  bKeep.position.set(-0.022, 0, -0.0012);
  buckleGrp.add(bShell, bBar, bKeep);
  g.add(buckleGrp);

  // Soft studio contact shadow disc beneath cap
  const plinthGeo = new THREE.PlaneGeometry(0.36, 0.42);
  const plinthMat = new THREE.MeshBasicMaterial({ map: maps.shadowTex, transparent: true, depthWrite: false });
  const plinth = new THREE.Mesh(plinthGeo, plinthMat);
  plinth.rotation.x = -Math.PI / 2;
  plinth.position.set(0, -0.039, 0.036);
  g.add(plinth);
  owned.push(plinthGeo, plinthMat);

  g.userData.dispose = () => {
    for (const o of owned) if (o && o.dispose) o.dispose();
  };
  return g;
}

// ===========================================================================
// 2. HIGH-DETAIL PROCEDURAL PIT WALL BROADCAST HEADSET
// ===========================================================================
// Coordinate frame (matches renderTeamWearView & renderPortraitDataUrl):
//   Ear cup centers: x ≈ ±0.108, y ≈ -0.020, z = 0
//   Outer team badge faceplate: x ≈ ±0.138, y ≈ -0.020, radius ~0.048 (matches headset kitSpot!)
//   Headband crown arch: apex y ≈ +0.138 (clears portrait head cleanly!)
//   Boom mic: attached to -X (left) cup, sweeps forward (+Z) and inward toward mouth (-0.015, -0.090, +0.145)
//   Coiled helical intercom cable: exits bottom strain-relief boot on -X cup

/**
 * Sweeps a 2D closed cross-section [ [u, v], ... ] along a 3D curve using Frenet-free stabilized frames.
 * Returns a watertight BufferGeometry with optional end caps.
 */
function sweepProfileAlongCurve(curve, steps, profile2D, refUp, closedEnds = true) {
  const pts = [];
  const tans = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    pts.push(curve.getPoint(t));
    tans.push(curve.getTangent(t).normalize());
  }
  const nProf = profile2D.length;
  const pos = [];
  const uv = [];
  const idx = [];

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const p = pts[i];
    const tan = tans[i];
    // Stabilized radial normal N (in XY plane or perpendicular to refUp) & binormal B
    let b = new THREE.Vector3().crossVectors(tan, refUp);
    if (b.lengthSq() < 1e-6) b.set(0, 0, 1);
    b.normalize();
    const n = new THREE.Vector3().crossVectors(b, tan).normalize();

    for (let j = 0; j < nProf; j++) {
      const [pu, pv] = profile2D[j];
      pos.push(
        p.x + n.x * pu + b.x * pv,
        p.y + n.y * pu + b.y * pv,
        p.z + n.z * pu + b.z * pv
      );
      uv.push(t * 4, j / (nProf - 1));
    }
  }

  for (let i = 0; i < steps; i++) {
    for (let j = 0; j < nProf - 1; j++) {
      const a = i * nProf + j;
      const b = a + 1;
      const c = a + nProf;
      const d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  }

  if (closedEnds) {
    // Start cap & end cap
    for (const end of [0, 1]) {
      const ringStart = end === 0 ? 0 : steps * nProf;
      const center = pts[end === 0 ? 0 : steps];
      const ci = pos.length / 3;
      pos.push(center.x, center.y, center.z);
      uv.push(end, 0.5);
      for (let j = 0; j < nProf - 1; j++) {
        const a = ringStart + j;
        const b = ringStart + j + 1;
        if (end === 0) idx.push(ci, b, a);
        else idx.push(ci, a, b);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Generates a rounded rectangle (stadium/chamfered bar) 2D loop of points [u, v].
 */
function roundedRectProfile(hw, hh, r, cornerSegs = 3) {
  const rr = Math.min(r, hw * 0.9, hh * 0.9);
  const corners = [
    [hw - rr, hh - rr, 0, Math.PI * 0.5],
    [-(hw - rr), hh - rr, Math.PI * 0.5, Math.PI],
    [-(hw - rr), -(hh - rr), Math.PI, Math.PI * 1.5],
    [hw - rr, -(hh - rr), Math.PI * 1.5, Math.PI * 2],
  ];
  const out = [];
  for (const [cx, cy, a0, a1] of corners) {
    for (let i = 0; i <= cornerSegs; i++) {
      const a = a0 + (a1 - a0) * (i / cornerSegs);
      out.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
    }
  }
  out.push(out[0].slice());
  return out;
}

/**
 * Builds an anatomically contoured oval/stadium earcup Lathe-like geometry oriented along +X (outward).
 * Uses super-ellipse cross-section (elongated vertically along Y, sleeker fore-aft along Z) so the
 * earcup reads immediately as a real broadcast aviation/pit-wall headset — NOT a hockey puck cylinder!
 */
function buildOvalEarcupShell(profileRZ, segs, scaleY, scaleZ, superExp = 2.25) {
  const pos = [];
  const uv = [];
  const idx = [];
  const nProf = profileRZ.length;
  for (let ip = 0; ip < nProf; ip++) {
    const [xCoord, rad] = profileRZ[ip];
    const v = ip / (nProf - 1);
    for (let is = 0; is <= segs; is++) {
      const u = is / segs;
      const a = u * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      // Super-ellipse radial factor: slightly squarer ergonomic stadium shape
      const pwr = Math.pow(Math.abs(ca), superExp) + Math.pow(Math.abs(sa), superExp);
      const rScale = Math.pow(Math.max(1e-6, pwr), -1 / superExp);
      const y = ca * rScale * rad * scaleY;
      const z = sa * rScale * rad * scaleZ;
      pos.push(xCoord, y, z);
      uv.push(u * 2, v);
    }
  }
  const stride = segs + 1;
  for (let ip = 0; ip < nProf - 1; ip++) {
    for (let is = 0; is < segs; is++) {
      const a = ip * stride + is;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a plush, anatomically contoured oval leatherette ear cushion with realistic radial leather creases!
 * Local +X faces outward (toward earcup body), -X faces inward (against ear).
 */
function buildCreasedEarCushion(segsU, segsV) {
  const pos = [];
  const uv = [];
  const idx = [];
  const majorY = 0.0475;
  const majorZ = 0.0395;
  const tubeR = 0.0152;
  const superExp = 2.25;

  for (let iu = 0; iu <= segsU; iu++) {
    const u = iu / segsU;
    const a = u * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const pwr = Math.pow(Math.abs(ca), superExp) + Math.pow(Math.abs(sa), superExp);
    const rScale = Math.pow(Math.max(1e-6, pwr), -1 / superExp);

    const cy = ca * rScale * majorY;
    const cz = sa * rScale * majorZ;
    // Outward radial unit direction in YZ plane
    const rl = Math.hypot(cy, cz) || 1;
    const ry = cy / rl;
    const rz = cz / rl;

    // Organic soft-leather radial compression creases (clustered on inner & outer turns, like real foam-filled pads!)
    const creaseWave =
      0.00095 * Math.sin(a * 18 + 0.6) * Math.sin(a * 3 + 0.4) +
      0.00065 * Math.sin(a * 29 - 0.8) +
      0.00045 * Math.cos(a * 11 + 1.1);

    for (let iv = 0; iv <= segsV; iv++) {
      const v = iv / segsV;
      const b = v * Math.PI * 2;
      const cb = Math.cos(b); // radial in YZ (+1 outer wall, -1 inner ear opening)
      const sb = Math.sin(b); // along X (+1 toward shell, -1 pillow face against head)

      // Pillow cross-section: gently flattened on head-contact side (sb < 0), fuller on outer side, tucked at mounting flange
      const flatFactor = sb < 0 ? 0.86 : 0.96;
      // Creases are deepest along the inner rim & curved shoulders of the cushion!
      const creaseMask = (0.35 + 0.65 * Math.pow(Math.abs(cb), 1.4)) * (0.4 + 0.6 * Math.max(0, -sb * 0.7 + 0.5));
      const rLocal = tubeR + creaseWave * creaseMask;

      const x = sb * rLocal * flatFactor;
      const radialOff = cb * rLocal * (cb < 0 ? 0.88 : 1.04);
      const y = cy + ry * radialOff;
      const z = cz + rz * radialOff;

      pos.push(x, y, z);
      uv.push(u * 4, v * 2);
    }
  }

  const stride = segsV + 1;
  for (let iu = 0; iu < segsU; iu++) {
    for (let iv = 0; iv < segsV; iv++) {
      const a = iu * stride + iv;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds an oval recessed badge faceplate disc (oriented in YZ plane facing +X) with planar 0..1 UVs.
 */
function buildOvalPlateGeometry(radY, radZ, segs, superExp = 2.25) {
  const pos = [0, 0, 0];
  const uv = [0.5, 0.5];
  const idx = [];
  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const pwr = Math.pow(Math.abs(ca), superExp) + Math.pow(Math.abs(sa), superExp);
    const rScale = Math.pow(Math.max(1e-6, pwr), -1 / superExp);
    const y = ca * rScale * radY;
    const z = sa * rScale * radZ;
    // Slight dome crown (+1.8 mm at center) for specular reflection pop!
    pos.push(-0.0018, y, z);
    // Planar UVs: +Z -> u=0 (Wait: when viewing +X face from +X looking toward -X, right is -Z, up is +Y!)
    // Let's map right (-Z) to u increasing, up (+Y) to v increasing so logos are NEVER mirrored on +X cup!
    uv.push(0.5 - (z / (radZ * 2.02)), 0.5 + (y / (radY * 2.02)));
  }
  for (let i = 1; i <= segs; i++) {
    idx.push(0, i, i + 1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a ribbed flexible metallic gooseneck boom arm with corrugated rings along a 3D spline!
 */
function buildCorrugatedBoomGeometry(curve, lengthSegs, radialSegs, baseR, ampR, ribCount) {
  const pos = [];
  const uv = [];
  const idx = [];
  const frames = curve.computeFrenetFrames(lengthSegs, false);

  for (let i = 0; i <= lengthSegs; i++) {
    const t = i / lengthSegs;
    const pt = curve.getPointAt(t);
    const N = frames.normals[i];
    const B = frames.binormals[i];
    // Corrugated spiral/ring ribs along central 82% of gooseneck; smooth ferruled ends!
    const endMask = smoothstep(0.04, 0.12, t) * (1 - smoothstep(0.88, 0.96, t));
    const rib = Math.sin(t * Math.PI * 2 * ribCount) * ampR * endMask;
    const r = baseR * (1 - 0.18 * t) + rib;
    for (let j = 0; j <= radialSegs; j++) {
      const a = (j / radialSegs) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      pos.push(
        pt.x + (N.x * ca + B.x * sa) * r,
        pt.y + (N.y * ca + B.y * sa) * r,
        pt.z + (N.z * ca + B.z * sa) * r
      );
      uv.push(t * 6, j / radialSegs);
    }
  }
  const stride = radialSegs + 1;
  for (let i = 0; i < lengthSegs; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * stride + j;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

function buildHeadsetGeometries(st, isPhone) {
  const key = isPhone ? 'headset_geo_v3_lo' : 'headset_geo_v3_hi';
  if (st.sharedGeos.has(key)) return st.sharedGeos.get(key);

  const zAxis = new THREE.Vector3(0, 0, 1);

  // --- 1. Sculpted arched outer headband frame (flat chamfered spring-steel/carbon band) ---
  // Stops at ±60 deg so gleaming stainless-steel height sliders & collars are clearly visible!
  const bandPts = [];
  const bandSpan = Math.PI * 0.68;
  for (let i = 0; i <= 24; i++) {
    const f = i / 24;
    const ang = (Math.PI * 0.5 - bandSpan * 0.5) + f * bandSpan;
    const rx = 0.114;
    const ry = 0.118;
    bandPts.push(new THREE.Vector3(Math.cos(ang) * rx, 0.025 + Math.sin(ang) * ry, 0));
  }
  const bandCurve = new THREE.CatmullRomCurve3(bandPts);
  const bandProf = roundedRectProfile(0.0052, 0.0170, 0.0032, isPhone ? 2 : 3);
  const headbandOuter = sweepProfileAlongCurve(bandCurve, isPhone ? 30 : 48, bandProf, zAxis, true);

  // Subtle raised team-accent top spine inlay along headband outer crown
  const spinePts = [];
  for (let i = 0; i <= 16; i++) {
    const f = i / 16;
    const ang = (Math.PI * 0.5 - Math.PI * 0.28) + f * Math.PI * 0.56;
    spinePts.push(new THREE.Vector3(Math.cos(ang) * 0.1195, 0.025 + Math.sin(ang) * 0.1235, 0));
  }
  const spineCurve = new THREE.CatmullRomCurve3(spinePts);
  const spineProf = roundedRectProfile(0.0014, 0.0052, 0.0009, 2);
  const headbandSpine = sweepProfileAlongCurve(spineCurve, isPhone ? 18 : 28, spineProf, zAxis, true);

  // --- 2. Plush 5-segment stitched underside leatherette head cushion ---
  const padSteps = isPhone ? 36 : 60;
  const padProfBase = roundedRectProfile(0.0076, 0.0148, 0.0052, isPhone ? 2 : 3);
  const padPos = [];
  const padUv = [];
  const padIdx = [];
  const nProf = padProfBase.length;
  const padStart = Math.PI * 0.5 - Math.PI * 0.31;
  const padArc = Math.PI * 0.62;
  for (let i = 0; i <= padSteps; i++) {
    const t = i / padSteps;
    const ang = padStart + t * padArc;
    // Smooth graceful end taper tucking seamlessly under headband collar
    const endTaper = smoothstep(0.0, 0.16, t) * (1 - smoothstep(0.84, 1.0, t));
    // 5 quilted cushion ribs with gentle recessed stitched valleys
    const segPhase = (t * 5) % 1;
    const ribPuff = 0.84 + 0.20 * Math.pow(Math.sin(segPhase * Math.PI), 0.55);
    const scaleThickness = (0.18 + 0.82 * endTaper) * ribPuff;

    const rInner = 0.1072;
    const cx = Math.cos(ang) * rInner;
    const cy = 0.025 + Math.sin(ang) * (rInner + 0.004);
    const nx = Math.cos(ang);
    const ny = Math.sin(ang);

    for (let j = 0; j < nProf; j++) {
      const [pu, pv] = padProfBase[j];
      const uScaled = pu < 0 ? pu * scaleThickness * 1.10 : pu * (0.25 + 0.75 * endTaper);
      const vScaled = pv * (0.58 + 0.42 * endTaper) * (0.95 + 0.05 * ribPuff);
      padPos.push(cx + nx * uScaled, cy + ny * uScaled, vScaled);
      padUv.push(t, j / (nProf - 1));
    }
  }
  for (let i = 0; i < padSteps; i++) {
    for (let j = 0; j < nProf - 1; j++) {
      const a = i * nProf + j;
      const b = a + 1;
      const c = a + nProf;
      const d = c + 1;
      padIdx.push(a, c, b, b, c, d);
    }
  }
  const headCushion = new THREE.BufferGeometry();
  headCushion.setAttribute('position', new THREE.Float32BufferAttribute(padPos, 3));
  headCushion.setAttribute('uv', new THREE.Float32BufferAttribute(padUv, 2));
  headCushion.setIndex(padIdx);
  headCushion.computeVertexNormals();

  // --- 3. Sculpted beveled end-cap slider collars & exposed brushed stainless steel height sliders ---
  // Collar sleeve swept cleanly along the lower end of the headband arch (zero blocky boxes!)
  const collarPts = [];
  const colA0 = Math.PI * 0.5 - bandSpan * 0.5 - 0.04;
  const colA1 = Math.PI * 0.5 - bandSpan * 0.5 + 0.14;
  for (let i = 0; i <= 8; i++) {
    const a = colA0 + (colA1 - colA0) * (i / 8);
    collarPts.push(new THREE.Vector3(Math.cos(a) * 0.114, 0.025 + Math.sin(a) * 0.118, 0));
  }
  const collarCurve = new THREE.CatmullRomCurve3(collarPts);
  const housingBlock = sweepProfileAlongCurve(
    collarCurve,
    isPhone ? 8 : 12,
    roundedRectProfile(0.0074, 0.0188, 0.0046, 3),
    zAxis,
    true
  );
  // Gleaming stainless steel flat slider blade sweeping prominently down from collar to yoke swivel!
  const sliderCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.097, 0.088, 0),
    new THREE.Vector3(0.111, 0.062, 0),
    new THREE.Vector3(0.120, 0.038, 0),
    new THREE.Vector3(0.124, 0.014, 0),
  ]);
  const sliderBlade = sweepProfileAlongCurve(
    sliderCurve,
    isPhone ? 12 : 20,
    roundedRectProfile(0.0024, 0.0082, 0.0010, 2),
    zAxis,
    true
  );
  // Machined detent notch ticks seated flush across the flat face of the slider blade
  const detentBar = new THREE.BoxGeometry(0.0053, 0.0013, 0.0142);
  const sliderNotchFrames = [0.22, 0.36, 0.50, 0.64, 0.78].map((f) => {
    const p = sliderCurve.getPoint(f);
    const t = sliderCurve.getTangent(f);
    return { pos: p, rotZ: Math.atan2(t.y, t.x) + Math.PI * 0.5 };
  });

  // --- 4. Articulated U-shaped forked swivel yokes embracing front (+Z) & rear (-Z) OUTSIDE the earcup shell ---
  const buildForkArm = (zSign) => {
    const forkCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.124, 0.018, 0),
      new THREE.Vector3(0.132, 0.013, zSign * 0.030),
      new THREE.Vector3(0.131, -0.002, zSign * 0.052),
      new THREE.Vector3(0.120, -0.020, zSign * 0.054),
    ]);
    return sweepProfileAlongCurve(
      forkCurve,
      isPhone ? 12 : 20,
      roundedRectProfile(0.0040, 0.0052, 0.0020, 2),
      new THREE.Vector3(1, 0, 0),
      true
    );
  };
  const yokeArmFront = buildForkArm(1);
  const yokeArmRear = buildForkArm(-1);
  // Swivel boss cylinder at top of yoke + trunnion pivot hinges & recessed hex fasteners on cup sides
  const yokeSwivelBoss = new THREE.CylinderGeometry(0.0080, 0.0092, 0.0135, isPhone ? 12 : 18);
  const pivotHinge = new THREE.CylinderGeometry(0.0082, 0.0082, 0.0105, isPhone ? 14 : 20);
  pivotHinge.rotateX(Math.PI / 2);
  const pivotBolt = new THREE.CylinderGeometry(0.0042, 0.0042, 0.0125, 6);
  pivotBolt.rotateX(Math.PI / 2);

  // --- 5. Anatomically contoured oval multi-stepped earcup shell (local origin = cup center, +X = outer!) ---
  const cupSegs = isPhone ? 32 : 52;
  // Inner flange (-0.010) -> wide acoustic drum -> chamfered mid-shoulder -> stepped bezel -> outer recess (+0.028)
  const cupProfile = [
    [-0.011, 0.040],
    [-0.011, 0.056],
    [-0.007, 0.060],
    [0.006, 0.0615],
    [0.015, 0.0585],
    [0.021, 0.0545],
    [0.025, 0.0495],
    [0.0275, 0.0470],
    [0.0275, 0.0445],
    [0.0250, 0.0435],
  ];
  const earcupShell = buildOvalEarcupShell(cupProfile, cupSegs, 1.09, 0.90, 2.25);

  // Separate raised team-accent chamfered outer bezel ring framing the badge faceplate!
  const bezelProfile = [
    [0.0235, 0.0505],
    [0.0268, 0.0512],
    [0.0290, 0.0488],
    [0.0290, 0.0450],
    [0.0255, 0.0442],
  ];
  const earcupBezel = buildOvalEarcupShell(bezelProfile, cupSegs, 1.09, 0.90, 2.25);

  // Recessed outer branded team badge plate (oval, crisp planar UVs!)
  const badgePlate = buildOvalPlateGeometry(0.0452 * 1.09, 0.0452 * 0.90, cupSegs, 2.25);
  // Inner acoustic driver baffle plate sitting deep inside the ear cushion cavity
  const driverGrille = buildOvalPlateGeometry(0.042 * 1.06, 0.042 * 0.88, isPhone ? 22 : 32, 2.25);

  // --- 6. Plush creased oval leatherette ear cushion ---
  const earCushion = buildCreasedEarCushion(isPhone ? 36 : 56, isPhone ? 16 : 24);

  // --- 7. Recessed contoured broadcast controls (low-profile circular PTT bezel+button, knurled rotary dial, vents) ---
  const pttBezel = new THREE.CylinderGeometry(0.0078, 0.0086, 0.0042, isPhone ? 14 : 20);
  pttBezel.rotateX(Math.PI / 2);
  const pttButton = new THREE.CylinderGeometry(0.0056, 0.0060, 0.0058, isPhone ? 14 : 20);
  pttButton.rotateX(Math.PI / 2);
  const volKnob = new THREE.CylinderGeometry(0.0068, 0.0074, 0.0070, isPhone ? 16 : 24);
  volKnob.rotateZ(Math.PI / 2);
  const ventSlot = new THREE.BoxGeometry(0.0030, 0.0020, 0.010);

  // --- 8. Flexible ribbed gooseneck boom mic + rotating boom turret + textured foam windscreen ---
  const boomTurret = new THREE.CylinderGeometry(0.0108, 0.0118, 0.0145, isPhone ? 14 : 20);
  boomTurret.rotateZ(Math.PI / 2);
  const boomCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.128, -0.048, 0.018),
    new THREE.Vector3(-0.130, -0.072, 0.055),
    new THREE.Vector3(-0.106, -0.088, 0.098),
    new THREE.Vector3(-0.062, -0.094, 0.132),
    new THREE.Vector3(-0.016, -0.092, 0.146),
  ]);
  const boomGooseneck = buildCorrugatedBoomGeometry(
    boomCurve,
    isPhone ? 48 : 92,
    isPhone ? 10 : 14,
    0.0045,
    0.00088,
    isPhone ? 24 : 44
  );
  // Metallic collar at tip of boom holding acoustic foam windscreen
  const micCollar = new THREE.CylinderGeometry(0.0048, 0.0040, 0.010, 14);
  // Sculpted pill-shaped open-cell acoustic foam windscreen (Lathe profile!)
  const foamPts = [
    new THREE.Vector2(0.000, -0.018),
    new THREE.Vector2(0.0055, -0.017),
    new THREE.Vector2(0.0098, -0.013),
    new THREE.Vector2(0.0116, -0.006),
    new THREE.Vector2(0.0120, 0.002),
    new THREE.Vector2(0.0112, 0.010),
    new THREE.Vector2(0.0086, 0.016),
    new THREE.Vector2(0.0042, 0.0195),
    new THREE.Vector2(0.000, 0.0205),
  ];
  const micWindscreen = new THREE.LatheGeometry(foamPts, isPhone ? 16 : 24);

  // --- 9. Rubber strain-relief grommet + 3D helical coiled intercom cable ---
  const strainBoot = new THREE.CylinderGeometry(0.0042, 0.0062, 0.018, 12);
  // Coiled helix dropping from bottom of -X cup (-0.112, -0.076, -0.010) and looping neatly down-and-back
  const coilPts = [];
  const coilSamples = isPhone ? 88 : 150;
  const turns = 6.5;
  for (let i = 0; i <= coilSamples; i++) {
    const t = i / coilSamples;
    // Spine path: drops gently then curves smoothly behind the earcup (stays compact inside frame!)
    const sx = -0.112 + 0.014 * Math.sin(t * Math.PI * 0.8) + 0.024 * t * t;
    const sy = -0.082 - 0.056 * t + 0.010 * Math.sin(t * Math.PI);
    const sz = -0.012 - 0.048 * t * t;
    // Helix envelope: starts straight at strain boot, coils tightly through middle, eases at tail
    const env = smoothstep(0.04, 0.14, t) * (1 - smoothstep(0.86, 0.98, t));
    const hAng = t * turns * Math.PI * 2;
    const hr = 0.0085 * env;
    coilPts.push(new THREE.Vector3(
      sx + Math.cos(hAng) * hr,
      sy + Math.sin(hAng) * hr * 0.25,
      sz + Math.sin(hAng) * hr
    ));
  }
  const coilCurve = new THREE.CatmullRomCurve3(coilPts);
  const coiledCable = new THREE.TubeGeometry(coilCurve, coilSamples, 0.0024, isPhone ? 6 : 8, false);

  const pack = {
    headbandOuter,
    headbandSpine,
    headCushion,
    housingBlock,
    sliderBlade,
    detentBar,
    sliderNotchFrames,
    yokeArmFront,
    yokeArmRear,
    yokeSwivelBoss,
    pivotHinge,
    pivotBolt,
    earcupShell,
    earcupBezel,
    badgePlate,
    driverGrille,
    earCushion,
    pttBezel,
    pttButton,
    volKnob,
    ventSlot,
    boomTurret,
    boomGooseneck,
    micCollar,
    micWindscreen,
    strainBoot,
    coiledCable,
    boomEndPos: boomCurve.getPoint(1.0),
    boomEndTan: boomCurve.getTangent(1.0).normalize(),
  };
  st.sharedGeos.set(key, pack);
  return pack;
}

/**
 * Paints the high-resolution recessed earcup team badge / sponsor faceplate canvas.
 */
function paintHeadsetBadgeCanvas(tv, wear, look, brand, isPhone, helpers) {
  const { drawBrandWithLook, drawTeamMark, lumHex, hexToRgba, shade } = helpers;
  const N = isPhone ? 256 : 512;
  const cv = document.createElement('canvas');
  cv.width = cv.height = N;
  const c = cv.getContext('2d');

  // Rich radial satin metallic sheen in team body colour
  const bg = c.createRadialGradient(N * 0.36, N * 0.32, N * 0.04, N * 0.5, N * 0.5, N * 0.56);
  const lightTone = lumHex(wear.body) < 0.20 ? shade(wear.body, 1.45) : shade(wear.body, 1.12);
  const deepTone = shade(wear.body, 0.72);
  bg.addColorStop(0, lightTone);
  bg.addColorStop(0.62, wear.body);
  bg.addColorStop(1, deepTone);
  c.fillStyle = bg;
  c.fillRect(0, 0, N, N);

  // Subtle concentric machined spin grooves on badge plate
  c.save();
  c.strokeStyle = lumHex(wear.body) < 0.25 ? 'rgba(255,255,255,0.055)' : 'rgba(0,0,0,0.05)';
  c.lineWidth = Math.max(1, N * 0.003);
  for (let r = N * 0.14; r < N * 0.48; r += N * 0.04) {
    c.beginPath();
    c.arc(N * 0.5, N * 0.5, r, 0, Math.PI * 2);
    c.stroke();
  }
  c.restore();

  // Crisp inner perimeter pinstripe in wear.trim / wear.line
  c.save();
  c.strokeStyle = wear.trim || '#ffffff';
  c.lineWidth = N * 0.032;
  c.beginPath();
  c.arc(N * 0.5, N * 0.5, N * 0.445, 0, Math.PI * 2);
  c.stroke();
  if (wear.line && wear.line !== wear.trim) {
    c.strokeStyle = hexToRgba(wear.line, 0.85);
    c.lineWidth = N * 0.010;
    c.beginPath();
    c.arc(N * 0.5, N * 0.5, N * 0.410, 0, Math.PI * 2);
    c.stroke();
  }
  c.restore();

  // The badge plate maps an oval to square UVs. Undo that scaling for the ink.
  printOnCloth(c, N / 2, N / 2, N / 0.90, N / 1.09, 0.616, 0.49, (w, h) => {
    if (brand) drawBrandWithLook(c, tv, look, brand, 0, 0, w, h, { mark: true, surface: wear.body });
    else drawTeamMark(c, tv, 0, 0, w, h, wear.body);
  });

  return cv;
}

/**
 * Paints subtle stitched leatherette cushion texture with twin-needle seam tracks for headband padding.
 */
function paintHeadbandPadCanvas(padHex, stitchHex, isPhone) {
  const W = isPhone ? 256 : 512;
  const H = isPhone ? 128 : 256;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const c = cv.getContext('2d');

  c.fillStyle = padHex;
  c.fillRect(0, 0, W, H);

  // Soft recessed channels between the 5 quilted padding ribs
  for (let i = 1; i < 5; i++) {
    const x = (i / 5) * W;
    const g = c.createLinearGradient(x - W * 0.022, 0, x + W * 0.022, 0);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(0.5, 'rgba(0,0,0,0.28)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = g;
    c.fillRect(x - W * 0.022, 0, W * 0.044, H);
  }

  // Twin perimeter stitch rows along top & bottom edges of cushion
  c.save();
  c.strokeStyle = stitchHex;
  c.lineWidth = Math.max(1.5, H * 0.012);
  c.setLineDash([W * 0.016, W * 0.012]);
  for (const ry of [H * 0.14, H * 0.86]) {
    c.beginPath();
    c.moveTo(0, ry);
    c.lineTo(W, ry);
    c.stroke();
  }
  c.restore();

  return cv;
}

/**
 * Builds the complete high-detail procedural Pit Wall Broadcast Headset object.
 * Preserves exact coordinate origin, cup position, portrait head clearance, and dispose() contract.
 */
export function buildTeamHeadsetObject(st, tv, wear, look, brand, helpers, opts = {}) {
  const isPhone = !!opts.isPhone;
  const maps = acquireTeamwearMaps(st);
  const pack = buildHeadsetGeometries(st, isPhone);
  const g = new THREE.Group();
  g.name = 'pit-wall-headset';
  const owned = [];

  const maxAniso = st.renderer ? Math.min(8, st.renderer.capabilities.getMaxAnisotropy()) : 4;

  // Materials
  const carbonShellMat = new THREE.MeshPhysicalMaterial({
    color: 0x161920,
    normalMap: maps.carbonNormal,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughnessMap: maps.carbonRough,
    roughness: 0.40,
    metalness: 0.16,
    clearcoat: 0.42,
    clearcoatRoughness: 0.24,
  });

  const mattePolymerMat = new THREE.MeshStandardMaterial({
    color: 0x1c2029,
    roughness: 0.56,
    metalness: 0.14,
  });

  const steelMat = new THREE.MeshStandardMaterial({
    color: 0xc8d0da,
    normalMap: maps.brushedNormal,
    normalScale: new THREE.Vector2(0.32, 0.32),
    roughnessMap: maps.brushedRough,
    roughness: 0.28,
    metalness: 0.90,
  });

  const darkAnodizedMat = new THREE.MeshStandardMaterial({
    color: 0x586274,
    normalMap: maps.brushedNormal,
    normalScale: new THREE.Vector2(0.28, 0.28),
    roughness: 0.28,
    metalness: 0.84,
  });

  const teamAccentMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(wear.body),
    roughness: 0.32,
    metalness: 0.22,
    clearcoat: 0.65,
    clearcoatRoughness: 0.16,
  });

  const trimAccentMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(wear.trim || wear.line || '#ffffff'),
    roughness: 0.35,
    metalness: 0.35,
  });

  const padStitchHex = helpers.hexToRgba(helpers.inkOnHex(wear.body), 0.38);
  const padCv = paintHeadbandPadCanvas(wear.body, padStitchHex, isPhone);
  const padTex = new THREE.CanvasTexture(padCv);
  padTex.colorSpace = THREE.SRGBColorSpace;
  padTex.anisotropy = maxAniso;
  const headPadMat = new THREE.MeshPhysicalMaterial({
    map: padTex,
    normalMap: maps.leatherNormal,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughnessMap: maps.leatherRough,
    roughness: 0.62,
    metalness: 0.04,
    sheen: 0.22,
    sheenRoughness: 0.72,
  });

  const cushionLeatherMat = new THREE.MeshPhysicalMaterial({
    color: 0x15171d,
    normalMap: maps.leatherNormal,
    normalScale: new THREE.Vector2(0.68, 0.68),
    roughnessMap: maps.leatherRough,
    roughness: 0.54,
    metalness: 0.04,
    sheen: 0.28,
    sheenRoughness: 0.65,
    sheenColor: new THREE.Color(0x3a404f),
  });

  const grilleMat = new THREE.MeshStandardMaterial({
    map: maps.grilleMap,
    roughness: 0.88,
    metalness: 0.12,
  });

  const badgeCv = paintHeadsetBadgeCanvas(tv, wear, look, brand, isPhone, helpers);
  const badgeTex = new THREE.CanvasTexture(badgeCv);
  badgeTex.colorSpace = THREE.SRGBColorSpace;
  badgeTex.anisotropy = maxAniso;
  const badgeMat = new THREE.MeshPhysicalMaterial({
    map: badgeTex,
    roughness: 0.28,
    metalness: 0.14,
    clearcoat: 0.85,
    clearcoatRoughness: 0.10,
  });

  const rubberMat = new THREE.MeshStandardMaterial({
    color: 0x14161b,
    roughness: 0.78,
    metalness: 0.05,
  });

  const foamMat = new THREE.MeshStandardMaterial({
    color: 0x121318,
    normalMap: maps.foamNormal,
    normalScale: new THREE.Vector2(1.15, 1.15),
    roughness: 0.96,
    metalness: 0.0,
  });

  const ledMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(wear.trim || '#00e5a0'),
  });

  owned.push(
    carbonShellMat, mattePolymerMat, steelMat, darkAnodizedMat,
    teamAccentMat, trimAccentMat, padTex, headPadMat, cushionLeatherMat,
    grilleMat, badgeTex, badgeMat, rubberMat, foamMat, ledMat
  );

  // 1. Headband frame, top accent spine, and 5-ribbed stitched underside cushion
  g.add(
    new THREE.Mesh(pack.headbandOuter, carbonShellMat),
    new THREE.Mesh(pack.headbandSpine, teamAccentMat),
    new THREE.Mesh(pack.headCushion, headPadMat),
  );

  // 2. Left (-1) and Right (+1) slider assemblies, forked yokes, hinges, ear cups, cushions & faceplates
  for (const s of [-1, 1]) {
    const sideGrp = new THREE.Group();
    if (s < 0) sideGrp.scale.x = -1;

    // Sculpted beveled collar sleeve hugging end of headband arch
    sideGrp.add(new THREE.Mesh(pack.housingBlock, darkAnodizedMat));

    // Exposed gleaming brushed stainless steel height-adjustment slider blade + 5 flush machined detent notches
    sideGrp.add(new THREE.Mesh(pack.sliderBlade, steelMat));
    for (const nf of pack.sliderNotchFrames) {
      const notch = new THREE.Mesh(pack.detentBar, mattePolymerMat);
      notch.position.copy(nf.pos);
      notch.rotation.z = nf.rotZ;
      sideGrp.add(notch);
    }

    // Swivel boss + U-shaped forked titanium yoke embracing cup front/rear + chrome pivot hinges & hex bolts
    const boss = new THREE.Mesh(pack.yokeSwivelBoss, darkAnodizedMat);
    boss.position.set(0.124, 0.017, 0);
    sideGrp.add(
      boss,
      new THREE.Mesh(pack.yokeArmFront, darkAnodizedMat),
      new THREE.Mesh(pack.yokeArmRear, darkAnodizedMat)
    );
    for (const zSign of [-1, 1]) {
      const hinge = new THREE.Mesh(pack.pivotHinge, steelMat);
      hinge.position.set(0.119, -0.020, zSign * 0.0535);
      const bolt = new THREE.Mesh(pack.pivotBolt, mattePolymerMat);
      bolt.position.set(0.119, -0.020, zSign * 0.0550);
      sideGrp.add(hinge, bolt);
    }

    // Contoured oval earcup assembly (slight natural inward tilt of 5 deg for realistic clamping stance!)
    const cupGrp = new THREE.Group();
    cupGrp.position.set(0.112, -0.020, 0);
    cupGrp.rotation.z = -0.07;

    cupGrp.add(
      new THREE.Mesh(pack.earcupShell, carbonShellMat),
      new THREE.Mesh(pack.earcupBezel, teamAccentMat)
    );

    // Plush creased leatherette ear cushion mounted on inner (-X) face of cup
    const cushion = new THREE.Mesh(pack.earCushion, cushionLeatherMat);
    cushion.position.set(-0.017, 0, 0);
    cupGrp.add(cushion);

    // Perforated acoustic driver grille deep inside cushion opening
    const grille = new THREE.Mesh(pack.driverGrille, grilleMat);
    grille.position.set(-0.011, 0, 0);
    grille.rotation.y = Math.PI; // faces inward (-X)
    cupGrp.add(grille);

    // Subtle acoustic pressure-relief vent slots on rear rim of cup
    for (let v = 0; v < 3; v++) {
      const vent = new THREE.Mesh(pack.ventSlot, mattePolymerMat);
      vent.position.set(0.012, -0.012 + v * 0.012, -0.051);
      cupGrp.add(vent);
    }

    // Tactile broadcast controls: recessed circular PTT bezel + button on lower-front rim + knurled rotary dial
    const pttBz = new THREE.Mesh(pack.pttBezel, darkAnodizedMat);
    pttBz.position.set(0.008, -0.026, 0.049);
    pttBz.rotation.x = 0.42;
    const ptt = new THREE.Mesh(pack.pttButton, s > 0 ? teamAccentMat : rubberMat);
    ptt.position.set(0.008, -0.0268, 0.0502);
    ptt.rotation.x = 0.42;
    const dial = new THREE.Mesh(pack.volKnob, steelMat);
    dial.position.set(0.008, -0.044, -0.032);
    dial.rotation.x = 0.55;
    cupGrp.add(pttBz, ptt, dial);

    // Status LED jewel on outer rim
    const ledGeo = new THREE.SphereGeometry(0.0022, 8, 8);
    owned.push(ledGeo);
    const led = new THREE.Mesh(ledGeo, ledMat);
    led.position.set(0.025, -0.036, 0.030);
    cupGrp.add(led);

    sideGrp.add(cupGrp);
    g.add(sideGrp);

    // Mount outer branded team badge faceplate UNMIRRORED in world space on both +X and -X cups
    // so sponsor text/logos read forward cleanly on BOTH sides (never mirrored by scale.x = -1!)
    const plate = new THREE.Mesh(pack.badgePlate, badgeMat);
    const cupTilt = 0.07;
    const plateDist = 0.0278;
    plate.position.set(
      s * (0.112 + plateDist * Math.cos(cupTilt)),
      -0.020 - plateDist * Math.sin(cupTilt),
      0
    );
    if (s > 0) {
      plate.rotation.set(0, 0, -cupTilt);
    } else {
      plate.rotation.set(0, Math.PI, -cupTilt);
    }
    g.add(plate);
  }

  // 3. Rotating boom turret + corrugated flexible gooseneck mic arm + acoustic foam windscreen (-X left cup)
  const turret = new THREE.Mesh(pack.boomTurret, darkAnodizedMat);
  turret.position.set(-0.125, -0.047, 0.018);
  g.add(turret);

  g.add(new THREE.Mesh(pack.boomGooseneck, darkAnodizedMat));

  // Orient metallic collar + pill-shaped textured foam windscreen cleanly along boom tip tangent!
  const micTipGrp = new THREE.Group();
  micTipGrp.position.copy(pack.boomEndPos);
  micTipGrp.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), pack.boomEndTan);
  const collar = new THREE.Mesh(pack.micCollar, steelMat);
  collar.position.y = 0.002;
  const screen = new THREE.Mesh(pack.micWindscreen, foamMat);
  screen.position.y = 0.018;
  micTipGrp.add(collar, screen);
  g.add(micTipGrp);

  // 4. Rubber strain-relief grommet + helical coiled intercom cable (omitted if compact portrait mode requested)
  if (!opts.noCable) {
    const boot = new THREE.Mesh(pack.strainBoot, rubberMat);
    boot.position.set(-0.112, -0.074, -0.012);
    g.add(boot, new THREE.Mesh(pack.coiledCable, rubberMat));
  }

  // Soft studio contact shadow underneath headset (enabled for standalone showcase view)
  if (opts.showShadow) {
    const shGeo = new THREE.PlaneGeometry(0.34, 0.32);
    const shMat = new THREE.MeshBasicMaterial({ map: maps.shadowTex, transparent: true, depthWrite: false });
    const sh = new THREE.Mesh(shGeo, shMat);
    sh.rotation.x = -Math.PI / 2;
    sh.position.set(0, -0.145, 0.01);
    g.add(sh);
    owned.push(shGeo, shMat);
  }

  g.userData.dispose = () => {
    for (const o of owned) if (o && o.dispose) o.dispose();
  };
  return g;
}

// ===========================================================================
// 3 & 4. HIGH-DETAIL PROCEDURAL TEAM POLO SHIRT & TEAM SOFTSHELL JACKET
// ===========================================================================
// Coordinate frame (matches renderTeamWearView):
//   +Z = front (facing camera on front view), -Z = back (facing camera when rotated PI),
//   +X = wearer's left (viewer-right on front view; team crest sits at +X chest!),
//   -X = wearer's right (viewer-left on front view; Upper sponsor sits at -X chest!),
//   +Y = up (hem y ≈ -0.355, neck/collar y ≈ +0.312..+0.402).

/**
 * Evaluates a point on an anatomically sculpted invisible-mannequin torso for Polo Shirt or Softshell Jacket.
 * a: azimuth in [0, 2*PI] (0 = +X side seam, PI/2 = +Z center front, PI = -X side seam, 3PI/2 = -Z center back).
 * t: normalized height in [0, 1] (0 = bottom hem, 1 = collar seam opening).
 * inwardOffset: negative for inner neck/hem lining wall.
 */
function garmentTorsoPoint(a, t, isJacket, inwardOffset = 0) {
  const ca = Math.cos(a);
  const sa = Math.sin(a);
  const absCa = Math.abs(ca);

  // Piecewise smooth athletic mannequin half-widths (rx) and front-back depths (rz)
  // Holds broad tailored shoulder width smoothly up to t=0.855 before rounding gently across trapezius to collar!
  let rx, rz;
  const rxHem = isJacket ? 0.205 : 0.192;
  const rzHem = isJacket ? 0.120 : 0.107;
  const rxWaist = isJacket ? 0.199 : 0.178;
  const rzWaist = isJacket ? 0.118 : 0.103;
  const rxChest = isJacket ? 0.216 : 0.200;
  const rzChest = isJacket ? 0.130 : 0.118;
  const rxShould = isJacket ? 0.232 : 0.218;
  const rzShould = isJacket ? 0.118 : 0.108;
  const rxNeck = isJacket ? 0.088 : 0.082;
  const rzNeck = isJacket ? 0.092 : 0.086;

  if (t < 0.28) {
    const k = smoothstep(0.0, 0.28, t);
    rx = rxHem + (rxWaist - rxHem) * k;
    rz = rzHem + (rzWaist - rzHem) * k;
  } else if (t < 0.56) {
    const k = smoothstep(0.28, 0.56, t);
    rx = rxWaist + (rxChest - rxWaist) * k;
    rz = rzWaist + (rzChest - rzWaist) * k;
  } else if (t < 0.855) {
    const k = smoothstep(0.56, 0.855, t);
    rx = rxChest + (rxShould - rxChest) * k;
    rz = rzChest + (rzShould - rzChest) * k;
  } else {
    const k = smoothstep(0.855, 1.0, t);
    // Concave-rounded athletic shoulder slope (~22 deg from acromion up to collar base)
    const ks = Math.pow(k, 1.52);
    rx = rxShould + (rxNeck - rxShould) * ks;
    rz = rzShould + (rzNeck - rzShould) * Math.pow(k, 1.25);
  }

  // Super-ellipse cross-section: gently squared athletic torso transitioning to round neck
  const pExp = 2.24 - 0.24 * smoothstep(0.80, 1.0, t);
  const sx = Math.sign(ca) * Math.pow(absCa, 2 / pExp);
  const sz = Math.sign(sa) * Math.pow(Math.abs(sa), 2 / pExp);

  // Anatomical chest/back modeling (pectoral fullness, sternum groove, scapula, spine & lumbar contour)
  const frontW = Math.max(0, sa);
  const backW = Math.max(0, -sa);
  const pecZone = smoothstep(0.42, 0.62, t) * (1 - smoothstep(0.80, 0.95, t)) * frontW;
  const pecFull = (isJacket ? 0.011 : 0.014) * Math.sin(Math.min(1, absCa / 0.85) * Math.PI) * pecZone;
  const sternumDip = (isJacket ? -0.004 : -0.0055) * Math.exp(-(ca * ca) / 0.08) * pecZone;

  const backZone = smoothstep(0.45, 0.68, t) * (1 - smoothstep(0.85, 0.98, t)) * backW;
  const scapFull = 0.011 * Math.sin(Math.min(1, absCa / 0.88) * Math.PI) * backZone;
  const spineDip = -0.006 * Math.exp(-(ca * ca) / 0.07) * smoothstep(0.18, 0.45, t) * (1 - smoothstep(0.85, 0.98, t)) * backW;
  const lumbarDip = -0.0075 * Math.exp(-Math.pow((t - 0.28) / 0.16, 2)) * backW;

  // Natural gravity cloth folds & diagonal underarm tension drape (gentle across center logo zone!)
  const logoQuiet = 0.30 + 0.70 * (ca * ca);
  const foldAmp = (isJacket ? 0.0024 : 0.0042) * logoQuiet;
  const drapeMid = Math.sin(a * 5.0 + t * 5.2 + 0.55) * smoothstep(0.03, 0.22, t) * (1 - smoothstep(0.70, 0.88, t));
  const drapeFine = Math.sin(a * 9.0 - t * 4.4 + 1.85) * 0.55 * smoothstep(0.02, 0.16, t) * (1 - smoothstep(0.52, 0.82, t));
  const hemWave = Math.sin(a * 7.0 + 0.35) * (isJacket ? 0.0018 : 0.0032) * (1 - smoothstep(0.0, 0.28, t));
  const underarmPull = Math.sin((t - 0.58) * 26) * Math.exp(-Math.pow((t - 0.56) / 0.12, 2))
    * Math.pow(absCa, 2.2) * (isJacket ? 0.0018 : 0.0028);

  // Tailored seam grooves (side seams, jacket princess panel seams, jacket front zip channel) + bottom hem welt
  const sideSeam = -0.0018 * Math.exp(-Math.pow(sa / 0.055, 2)) * (1 - smoothstep(0.70, 0.82, t));
  const princessSeam = isJacket
    ? -0.0018 * Math.exp(-Math.pow((absCa - 0.66) / 0.042, 2)) * (1 - smoothstep(0.76, 0.90, t))
    : 0;
  const zipChannel = isJacket
    ? -0.0024 * Math.exp(-Math.pow(ca / 0.032, 2)) * frontW
    : 0;
  const hemWelt = (t < 0.038) ? (isJacket ? 0.0022 : 0.0016) * Math.sin((t / 0.038) * Math.PI) : 0;

  const radialDelta = (drapeMid + drapeFine) * foldAmp + hemWave + underarmPull
    + sideSeam + princessSeam + hemWelt + inwardOffset;
  const zAnatomy = (pecFull + sternumDip + zipChannel) - (scapFull + spineDip + lumbarDip);

  const x = sx * (rx + radialDelta);
  const z = sz * (rz + radialDelta) + zAnatomy;

  // Vertical Y with realistic curved hem / drop-tail AND anatomical tilted neckline (lower front, higher nape!)
  const yHemBase = hemY(isJacket);
  const hemCurve = isJacket
    ? (-0.016 * backW)
    : (-0.007 * Math.pow(Math.abs(sa), 1.4));
  const yTopBase = isJacket ? 0.342 : 0.332;
  const neckDipFront = isJacket ? -0.012 : -0.024;
  const neckRiseBack = 0.016;
  const neckTilt = Math.pow(smoothstep(0.76, 1.0, t), 1.4);
  const yTop = yTopBase + (neckDipFront * frontW + neckRiseBack * backW) * neckTilt;

  const yHem = yHemBase + hemCurve * (1 - smoothstep(0.0, 0.22, t));
  const y = yHem + (yTop - yHem) * t;

  return { x, y, z };
}

/**
 * Builds outward-wound outer torso shell (with cleanly split front u=[0.02..0.48] and back u=[0.52..0.98]
 * UV halves so there is ZERO side-seam UV distortion and BOTH front and back normals face strictly outward!)
 * plus a darkened inner neck & hem lining wall so the collar opening and hem show real garment depth.
 */
function buildGarmentTorsoPair(isJacket, isPhone) {
  const nHalf = isPhone ? 24 : 42;
  const nV = isPhone ? 26 : 46;

  const pos = [];
  const uv = [];
  const idx = [];
  let vertBase = 0;

  const yMinRef = hemY(isJacket);

  for (const isBack of [false, true]) {
    const aStart = isBack ? Math.PI : 0;
    const stride = nHalf + 1;
    for (let iv = 0; iv <= nV; iv++) {
      const t = iv / nV;
      for (let iu = 0; iu <= nHalf; iu++) {
        const f = iu / nHalf;
        const a = aStart + f * Math.PI;
        const p = garmentTorsoPoint(a, t, isJacket, 0);
        pos.push(p.x, p.y, p.z);
        const vCoord = clamp((p.y - yMinRef) * GARMENT_Y, 0.005, 0.995);
        // A genuinely planar print zone, with the remaining U range spent
        // only on the outer flanks. Do not blend angle into the letters.
        const flat = (isBack ? -p.x : p.x) * GARMENT_X;
        const wrap = Math.max(0, 1 - Math.abs(Math.sin(a)) / 0.5) ** 2;
        const u = flat + (Math.sign(0.5 - f) * 0.23 - flat) * wrap;
        uv.push((isBack ? 0.75 : 0.25) + u, vCoord);
      }
    }
    for (let iv = 0; iv < nV; iv++) {
      for (let iu = 0; iu < nHalf; iu++) {
        const a0 = vertBase + iv * stride + iu;
        const b0 = a0 + 1;
        const c0 = a0 + stride;
        const d0 = c0 + 1;
        // Mathematically verified: (dP/dt) x (dP/da) = strictly OUTWARD on BOTH front and back!
        idx.push(a0, c0, b0, b0, c0, d0);
      }
    }
    vertBase += (nV + 1) * stride;
  }

  const outer = new THREE.BufferGeometry();
  outer.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  outer.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  outer.setIndex(idx);
  outer.computeVertexNormals();

  // Inner lining shell (upper neck cavity + bottom hem return) with INWARD-facing winding
  const buildInnerRing = (t0, t1, stepsV) => {
    const nU = nHalf * 2;
    const iPos = [];
    const iUv = [];
    const iIdx = [];
    const stride = nU + 1;
    for (let iv = 0; iv <= stepsV; iv++) {
      const f = iv / stepsV;
      const t = t0 + (t1 - t0) * f;
      for (let iu = 0; iu <= nU; iu++) {
        const a = (iu / nU) * Math.PI * 2;
        const p = garmentTorsoPoint(a, t, isJacket, -0.0042);
        iPos.push(p.x, p.y, p.z);
        iUv.push(iu / nU, f);
      }
    }
    for (let iv = 0; iv < stepsV; iv++) {
      for (let iu = 0; iu < nU; iu++) {
        const a0 = iv * stride + iu;
        const b0 = a0 + 1;
        const c0 = a0 + stride;
        const d0 = c0 + 1;
        iIdx.push(a0, b0, c0, b0, d0, c0);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(iPos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(iUv, 2));
    g.setIndex(iIdx);
    g.computeVertexNormals();
    return g;
  };

  // Rounded double-thickness bottom hem lip sealing outer to inner cleanly
  const buildHemLip = () => {
    const nU = nHalf * 2;
    const hPos = [];
    const hUv = [];
    const hIdx = [];
    const stride = nU + 1;
    for (let ir = 0; ir <= 4; ir++) {
      const ang = (ir / 4) * Math.PI;
      const off = -0.0021 + Math.cos(ang) * 0.0021;
      const dy = -Math.sin(ang) * 0.0024;
      for (let iu = 0; iu <= nU; iu++) {
        const a = (iu / nU) * Math.PI * 2;
        const p = garmentTorsoPoint(a, 0.0, isJacket, off);
        hPos.push(p.x, p.y + dy, p.z);
        hUv.push(iu / nU, ir / 4);
      }
    }
    for (let ir = 0; ir < 4; ir++) {
      for (let iu = 0; iu < nU; iu++) {
        const a0 = ir * stride + iu;
        const b0 = a0 + 1;
        const c0 = a0 + stride;
        const d0 = c0 + 1;
        hIdx.push(a0, b0, c0, b0, d0, c0);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(hPos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(hUv, 2));
    g.setIndex(hIdx);
    g.computeVertexNormals();
    return g;
  };

  const innerNeck = buildInnerRing(0.74, 1.0, isPhone ? 6 : 10);
  const innerHem = buildInnerRing(0.0, 0.14, isPhone ? 4 : 6);
  const hemLip = buildHemLip();

  return { outer, innerNeck, innerHem, hemLip };
}

/**
 * Builds a contoured set-in 3D sleeve (short polo sleeve or articulated long softshell jacket sleeve)
 * with anatomically fitted armhole shoulder cap, bicep/forearm volume, organic drape/elbow folds,
 * 3D ribbed/storm cuff, and inner cuff depth!
 * Uses a right-handed (E1, E2, T) frame so winding is strictly outward on BOTH left (+1) and right (-1) sleeves!
 */
function buildSetInSleevePack(sideSign, isJacket, isPhone) {
  const nA = isPhone ? 24 : 36;
  const nL = isPhone ? (isJacket ? 20 : 14) : (isJacket ? 36 : 24);
  const s = sideSign;

  const curvePts = isJacket
    ? [
        new THREE.Vector3(s * 0.168, 0.214, -0.006),
        new THREE.Vector3(s * 0.228, 0.186, -0.004),
        new THREE.Vector3(s * 0.262, 0.058, 0.002),
        new THREE.Vector3(s * 0.286, -0.102, 0.018),
        new THREE.Vector3(s * 0.300, -0.252, 0.036),
      ]
    : [
        new THREE.Vector3(s * 0.160, 0.210, -0.004),
        new THREE.Vector3(s * 0.214, 0.184, -0.002),
        new THREE.Vector3(s * 0.258, 0.122, 0.002),
        new THREE.Vector3(s * 0.290, 0.052, 0.006),
      ];
  const centerCurve = new THREE.CatmullRomCurve3(curvePts);

  const evalSleevePoint = (uLen, th, rBoost = 0) => {
    const C = centerCurve.getPoint(uLen);
    const T = centerCurve.getTangent(uLen).normalize();
    const refZ = new THREE.Vector3(0, 0, 1);
    const E1 = new THREE.Vector3().crossVectors(refZ, T).normalize();
    if (E1.y < 0) E1.negate();
    const E2 = new THREE.Vector3().crossVectors(T, E1).normalize();

    // Closed anatomical deltoid shoulder cap: smoothly rounds from r=0 inside torso shoulder
    // into full bicep volume so sleeve crown sits tangentially flush with torso shoulder slope!
    const capSpan = isJacket ? 0.16 : 0.22;
    const capTaper = uLen < capSpan
      ? Math.max(0.025, Math.sin((uLen / capSpan) * Math.PI * 0.5))
      : 1.0;

    let r1, r2;
    if (isJacket) {
      const rBase = 0.068 * (1 - 0.30 * Math.pow(uLen, 0.85));
      r1 = rBase * capTaper * (1 + 0.06 * (1 - smoothstep(0.0, 0.30, uLen)));
      r2 = rBase * capTaper * (1 - 0.04 * (1 - smoothstep(0.0, 0.30, uLen)));
    } else {
      const rBase = 0.063 - 0.006 * uLen;
      r1 = rBase * capTaper * (1 + 0.08 * (1 - smoothstep(0.0, 0.34, uLen)));
      r2 = rBase * capTaper * (1 - 0.03 * (1 - smoothstep(0.0, 0.34, uLen)));
    }

    const cTh = Math.cos(th);
    const sTh = Math.sin(th);

    // Subtle organic underarm cloth drape
    const underarmW = Math.max(0, -cTh);
    const drapeFlute = Math.sin(th * 4.0 + uLen * 4.5 + s * 0.7) * 0.0022 * underarmW
      * smoothstep(0.18, 0.36, uLen) * (1 - smoothstep(0.84, 0.98, uLen));

    // Gentle diagonal inner-elbow compression creases on long jacket sleeve (no harsh annular rings!)
    let elbowCrease = 0;
    if (isJacket) {
      const innerFront = Math.pow(Math.max(0, E2.z * sTh * 0.85 + Math.max(0, -cTh) * 0.45), 1.4);
      const bendEnv = Math.exp(-Math.pow((uLen - 0.56) / 0.095, 2));
      elbowCrease = Math.sin((uLen - 0.56) * 34 + th * 1.4) * 0.0018 * bendEnv * innerFront;
    }

    const cuffCinch = smoothstep(0.88, 1.0, uLen) * (isJacket ? -0.0032 : -0.0020);
    const rr1 = Math.max(0.001, r1 + drapeFlute + elbowCrease + cuffCinch + rBoost * capTaper);
    const rr2 = Math.max(0.001, r2 + drapeFlute + elbowCrease + cuffCinch + rBoost * capTaper);

    const px = C.x + E1.x * (cTh * rr1) + E2.x * (sTh * rr2);
    const py = C.y + E1.y * (cTh * rr1) + E2.y * (sTh * rr2);
    const pz = C.z + E1.z * (cTh * rr1) + E2.z * (sTh * rr2);
    return { x: px, y: py, z: pz, E1, E2, T };
  };

  // Orient u=0.50 cleanly onto the visible outer-front bicep face on BOTH arms!
  const midFrame = evalSleevePoint(0.45, 0);
  const frontTarget = new THREE.Vector3(s * 0.20, 0.06, 0.98).normalize();
  const thCenter = Math.atan2(frontTarget.dot(midFrame.E2), frontTarget.dot(midFrame.E1));
  const logoV = isJacket ? 0.435 : 0.575;
  const print = clothMetric((u, v) => evalSleevePoint(v, thCenter - (u - 0.5) * Math.PI * 2), 0.5, logoV);
  print.v = logoV;

  const buildTubeSection = (uStart, uEnd, segL, rBoostFn, invert = false) => {
    const pos = [];
    const uv = [];
    const idx = [];
    const stride = nA + 1;
    for (let il = 0; il <= segL; il++) {
      const fL = il / segL;
      const uLen = uStart + (uEnd - uStart) * fL;
      for (let ia = 0; ia <= nA; ia++) {
        const fA = ia / nA;
        const th = thCenter + (fA - 0.5) * Math.PI * 2;
        const p = evalSleevePoint(uLen, th, rBoostFn(fL, th));
        pos.push(p.x, p.y, p.z);
        // Around the tube increasing theta runs towards viewer-left on
        // both sleeves. Project the front onto its tangent plane, then
        // transition back to the circumference on the unprinted rear.
        const angle = th - thCenter;
        const wrap = smoothstep(1.02, 2.2, Math.abs(angle));
        const arc = Math.sin(angle) * (1 - wrap) + angle * wrap;
        uv.push(0.5 - arc / (Math.PI * 2), 1 - uLen);
      }
    }
    for (let il = 0; il < segL; il++) {
      for (let ia = 0; ia < nA; ia++) {
        const a0 = il * stride + ia;
        const b0 = a0 + 1;
        const c0 = a0 + stride;
        const d0 = c0 + 1;
        if (!invert) idx.push(a0, b0, c0, b0, d0, c0);
        else idx.push(a0, c0, b0, b0, c0, d0);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    return geo;
  };

  const cuffStart = isJacket ? 0.88 : 0.85;
  const mainSleeve = buildTubeSection(0.0, cuffStart + 0.012, nL, () => 0, false);
  const cuffOuter = buildTubeSection(
    cuffStart,
    1.0,
    isPhone ? 5 : 8,
    (fL) => (isJacket ? 0.0032 : 0.0024) * Math.sin(Math.min(1, fL * 1.15) * Math.PI * 0.82 + 0.25),
    false
  );
  const cuffInner = buildTubeSection(0.78, 1.0, isPhone ? 4 : 6, () => -0.0038, true);

  const lipPos = [];
  const lipUv = [];
  const lipIdx = [];
  const lipStride = nA + 1;
  for (let ir = 0; ir <= 4; ir++) {
    const ang = (ir / 4) * Math.PI;
    const rOff = -0.0010 + Math.cos(ang) * 0.0028;
    const uOff = 1.0 + Math.sin(ang) * 0.004;
    for (let ia = 0; ia <= nA; ia++) {
      const fA = ia / nA;
      const th = thCenter + (fA - 0.5) * Math.PI * 2;
      const p = evalSleevePoint(Math.min(1.0, uOff), th, rOff);
      lipPos.push(p.x + p.T.x * Math.sin(ang) * 0.0025, p.y + p.T.y * Math.sin(ang) * 0.0025, p.z + p.T.z * Math.sin(ang) * 0.0025);
      lipUv.push(fA, ir / 4);
    }
  }
  for (let ir = 0; ir < 4; ir++) {
    for (let ia = 0; ia < nA; ia++) {
      const a0 = ir * lipStride + ia;
      const b0 = a0 + 1;
      const c0 = a0 + lipStride;
      const d0 = c0 + 1;
      lipIdx.push(a0, b0, c0, b0, d0, c0);
    }
  }
  const cuffLip = new THREE.BufferGeometry();
  cuffLip.setAttribute('position', new THREE.Float32BufferAttribute(lipPos, 3));
  cuffLip.setAttribute('uv', new THREE.Float32BufferAttribute(lipUv, 2));
  cuffLip.setIndex(lipIdx);
  cuffLip.computeVertexNormals();

  // Raised tailored armhole piped seam tube hugging the torso scye ellipse (strictly on the garment surface!)
  const seamPts = [];
  const nSeam = isPhone ? 18 : 28;
  const aBase = s > 0 ? 0 : Math.PI;
  const tArmMid = isJacket ? 0.755 : 0.758;
  const tArmRad = isJacket ? 0.118 : 0.112;
  const aArmRad = isJacket ? 0.46 : 0.44;
  for (let ia = 0; ia < nSeam; ia++) {
    const phi = (ia / nSeam) * Math.PI * 2;
    const tSeam = clamp(tArmMid + Math.sin(phi) * tArmRad, 0.58, 0.895);
    const aSeam = (aBase + Math.cos(phi) * aArmRad + Math.PI * 2) % (Math.PI * 2);
    const p = garmentTorsoPoint(aSeam, tSeam, isJacket, 0.0014);
    seamPts.push(new THREE.Vector3(p.x, p.y, p.z));
  }
  const seamCurve = new THREE.CatmullRomCurve3(seamPts, true);
  const armholePiping = new THREE.TubeGeometry(seamCurve, isPhone ? 24 : 40, 0.0017, 7, true);

  // Jacket moulded rubber Velcro cuff adjuster tab wrapping outer side of wrist storm cuff
  let cuffTab = null;
  if (isJacket) {
    const tabPts = [];
    for (let k = 0; k <= 8; k++) {
      const f = k / 8;
      const th = thCenter + (-0.38 + f * 0.85);
      const p = evalSleevePoint(0.945, th, 0.0042);
      tabPts.push(new THREE.Vector3(p.x, p.y, p.z));
    }
    const tabCurve = new THREE.CatmullRomCurve3(tabPts);
    cuffTab = sweepProfileAlongCurve(
      tabCurve,
      isPhone ? 8 : 14,
      roundedRectProfile(0.0085, 0.0022, 0.0014, 2),
      midFrame.T,
      true
    );
  }

  return { mainSleeve, cuffOuter, cuffInner, cuffLip, armholePiping, cuffTab, print };
}

/**
 * Builds the real two-piece Polo Shirt Collar:
 *   1) Contoured inner collar stand rising around the anatomical tilted neck opening
 *   2) Double-thickness folded turn-down collar leaf rolling over the top crest & draping
 *      outward into crisp pointed polo collar wings above the front placket!
 */
function buildPoloCollarPack(isPhone) {
  const nPsi = isPhone ? 36 : 60;
  const psiMax = Math.PI * 0.915;

  const neckPoint = (psi) => {
    const a = (1.5 * Math.PI + psi + Math.PI * 2) % (Math.PI * 2);
    return garmentTorsoPoint(a, 0.995, false, 0);
  };

  const buildStand = () => {
    const nS = 6;
    const pos = [];
    const uv = [];
    const idx = [];
    const stride = nPsi + 1;
    for (let is = 0; is <= nS; is++) {
      const fS = is / nS;
      for (let ip = 0; ip <= nPsi; ip++) {
        const fP = ip / nPsi;
        const psi = (fP * 2 - 1) * psiMax;
        const base = neckPoint(psi);
        const rLen = Math.hypot(base.x, base.z) || 0.08;
        const nx = base.x / rLen;
        const nz = base.z / rLen;
        const hStand = 0.032 - 0.008 * Math.pow(Math.abs(psi) / psiMax, 1.4);
        const rTaper = -0.0035 * fS;
        pos.push(base.x + nx * rTaper, base.y - 0.004 + fS * (hStand + 0.004), base.z + nz * rTaper);
        uv.push(fP, fS);
      }
    }
    for (let is = 0; is < nS; is++) {
      for (let ip = 0; ip < nPsi; ip++) {
        const a0 = is * stride + ip;
        const b0 = a0 + 1;
        const c0 = a0 + stride;
        const d0 = c0 + 1;
        idx.push(a0, c0, b0, b0, c0, d0);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    return geo;
  };

  const buildFoldLeaf = () => {
    const nS = isPhone ? 14 : 22;
    const pos = [];
    const uv = [];
    const idx = [];
    const stride = nPsi + 1;

    const evalLeaf = (psi, s, thicknessOff = 0) => {
      const base = neckPoint(psi);
      const rLen = Math.hypot(base.x, base.z) || 0.08;
      const nx = base.x / rLen;
      const nz = base.z / rLen;
      const frontFrac = Math.abs(psi) / psiMax;

      const hCrest = 0.034 - 0.008 * Math.pow(frontFrac, 1.35);
      const leafDrop = 0.042 + 0.022 * Math.pow(smoothstep(0.35, 1.0, frontFrac), 1.2);
      const leafOut = 0.025 + 0.012 * Math.pow(smoothstep(0.25, 1.0, frontFrac), 1.1);

      let dr, dy;
      if (s < 0.24) {
        const k = s / 0.24;
        const ang = Math.PI * (1 - k * 0.65);
        const rFold = 0.0075;
        dr = -0.004 + (1 + Math.cos(ang)) * rFold;
        dy = hCrest - 0.005 + Math.sin(ang) * rFold;
      } else {
        const k = (s - 0.24) / 0.76;
        const startR = -0.004 + (1 + Math.cos(0.35 * Math.PI)) * 0.0075;
        const startY = hCrest - 0.005 + Math.sin(0.35 * Math.PI) * 0.0075;
        const curlOut = Math.sin(k * Math.PI) * 0.0045;
        dr = startR + leafOut * Math.pow(k, 0.88) + curlOut;
        dy = startY - leafDrop * Math.pow(k, 1.08);
      }

      const tipForward = Math.pow(smoothstep(0.76, 1.0, frontFrac), 1.5) * smoothstep(0.35, 1.0, s) * 0.014;
      const outN = s < 0.24 ? 0.55 : 0.82;
      const upN = s < 0.24 ? 0.84 : 0.57;

      const x = base.x + nx * (dr + outN * thicknessOff);
      const y = base.y + dy + upN * thicknessOff;
      const z = base.z + nz * (dr + outN * thicknessOff) + tipForward;
      return { x, y, z };
    };

    const profileSteps = [];
    for (let i = 0; i <= nS; i++) profileSteps.push({ s: i / nS, off: 0.0014 });
    profileSteps.push({ s: 1.0, off: 0.0 });
    for (let i = nS; i >= 2; i -= 2) profileSteps.push({ s: i / nS, off: -0.0018 });

    const nProf = profileSteps.length;
    for (let ir = 0; ir < nProf; ir++) {
      const stp = profileSteps[ir];
      for (let ip = 0; ip <= nPsi; ip++) {
        const fP = ip / nPsi;
        const psi = (fP * 2 - 1) * psiMax;
        const p = evalLeaf(psi, stp.s, stp.off);
        pos.push(p.x, p.y, p.z);
        uv.push(1 - fP, clamp(1 - (stp.s - 0.18) / 0.82, 0, 1));
      }
    }
    for (let ir = 0; ir < nProf - 1; ir++) {
      for (let ip = 0; ip < nPsi; ip++) {
        const a0 = ir * stride + ip;
        const b0 = a0 + 1;
        const c0 = a0 + stride;
        const d0 = c0 + 1;
        idx.push(a0, b0, c0, b0, d0, c0);
      }
    }
    const addEndCap = (ip, flip) => {
      const cIdx = pos.length / 3;
      let cx = 0, cy = 0, cz = 0;
      for (let ir = 0; ir < nProf; ir++) {
        const vi = ir * stride + ip;
        cx += pos[vi * 3];
        cy += pos[vi * 3 + 1];
        cz += pos[vi * 3 + 2];
      }
      pos.push(cx / nProf, cy / nProf, cz / nProf);
      uv.push(ip === 0 ? 1 : 0, 0.5);
      for (let ir = 0; ir < nProf - 1; ir++) {
        const v0 = ir * stride + ip;
        const v1 = (ir + 1) * stride + ip;
        if (flip) idx.push(cIdx, v1, v0);
        else idx.push(cIdx, v0, v1);
      }
    };
    addEndCap(0, true);
    addEndCap(nPsi, false);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    geo.userData.print = clothMetric(
      (u, v) => evalLeaf((1 - 2 * u) * psiMax, 0.18 + 0.82 * v, 0.0014),
      0.064, 0.50
    );
    return geo;
  };

  return { stand: buildStand(), foldLeaf: buildFoldLeaf() };
}

/**
 * Builds the 3D Polo Front Placket strip, recessed inner V-placket reveal, and 3 dished 4-hole buttons
 * conforming tightly onto the front sternum surface of the polo torso!
 */
function buildPoloPlacketPack(isPhone) {
  const nH = isPhone ? 12 : 20;
  const tTop = 0.980;
  const tBot = 0.728;
  const halfW = 0.0165;
  const thick = 0.0036;

  const buildStrip = (wHalf, thk, xShift = 0, zExtra = 0) => {
    const pos = [];
    const uv = [];
    const idx = [];
    const prof = [
      [-wHalf, -0.001],
      [-wHalf * 0.92, thk],
      [wHalf * 0.92, thk],
      [wHalf, -0.001],
    ];
    const nP = prof.length;
    for (let ih = 0; ih <= nH; ih++) {
      const f = ih / nH;
      const t = tBot + (tTop - tBot) * f;
      const p = garmentTorsoPoint(Math.PI * 0.5, t, false, 0);
      for (let ip = 0; ip < nP; ip++) {
        pos.push(p.x + xShift + prof[ip][0], p.y, p.z + zExtra + prof[ip][1]);
        uv.push(ip / (nP - 1), f);
      }
    }
    for (let ih = 0; ih < nH; ih++) {
      for (let ip = 0; ip < nP - 1; ip++) {
        const a0 = ih * nP + ip;
        const b0 = a0 + 1;
        const c0 = a0 + nP;
        const d0 = c0 + 1;
        idx.push(a0, b0, c0, b0, d0, c0);
      }
    }
    idx.push(0, 3, 1, 1, 3, 2);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    return geo;
  };

  const placketOuter = buildStrip(halfW, thick, 0, 0.0005);
  const placketInner = buildStrip(halfW * 0.72, 0.0022, 0, -0.0008);

  // Sculpted dished polo button (bottom-to-top Lathe so outward normals face +Z after rotateX!)
  const btnPts = [
    new THREE.Vector2(0.000, -0.0014),
    new THREE.Vector2(0.0056, -0.0014),
    new THREE.Vector2(0.0068, 0.0000),
    new THREE.Vector2(0.0066, 0.0018),
    new THREE.Vector2(0.0054, 0.0024),
    new THREE.Vector2(0.0040, 0.0016),
    new THREE.Vector2(0.000, 0.0013),
  ];
  const buttonGeo = new THREE.LatheGeometry(btnPts, isPhone ? 12 : 20);
  buttonGeo.rotateX(Math.PI * 0.5);

  const buttonSpecs = [0.925, 0.848, 0.772].map((t) => {
    const p = garmentTorsoPoint(Math.PI * 0.5, t, false, 0);
    const pUp = garmentTorsoPoint(Math.PI * 0.5, Math.min(0.995, t + 0.02), false, 0);
    const tiltX = Math.atan2(pUp.z - p.z, pUp.y - p.y);
    return { pos: new THREE.Vector3(p.x, p.y, p.z + thick + 0.0014), rotX: tiltX };
  });

  // Exact-height yoke piping aligned to painted yoke seam (v = 0.795) and split cleanly outside the front placket!
  const buildYokePiping = () => {
    const yTarget = -0.352 + 0.795 * 0.710; // matches painted yokeY = N * 0.205
    const aGap = 0.145; // stops cleanly at left & right edges of placket strip
    const pts = [];
    const nSeg = isPhone ? 32 : 54;
    for (let i = 0; i <= nSeg; i++) {
      const f = i / nSeg;
      // Open arc wrapping from right edge of placket (PI/2 + aGap) around back to left edge (PI/2 + 2*PI - aGap)
      const a = (Math.PI * 0.5 + aGap + f * (Math.PI * 2 - aGap * 2)) % (Math.PI * 2);
      // Solve exact t so yoke piping hugs the painted horizontal seam everywhere!
      let lo = 0.70, hi = 0.92;
      for (let it = 0; it < 6; it++) {
        const mid = 0.5 * (lo + hi);
        if (garmentTorsoPoint(a, mid, false, 0).y < yTarget) lo = mid;
        else hi = mid;
      }
      const p = garmentTorsoPoint(a, 0.5 * (lo + hi), false, 0.0016);
      pts.push(new THREE.Vector3(p.x, p.y, p.z));
    }
    return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false), isPhone ? 38 : 66, 0.0018, 7, false);
  };

  return { placketOuter, placketInner, buttonGeo, buttonSpecs, yokePiping: buildYokePiping() };
}

/**
 * Builds the Softshell Jacket's double-walled padded stand-up collar + chin zip garage,
 * full-length 3D front zipper (storm tape + sculpted interlocking teeth + metallic slider + moulded puller tab),
 * and twin angled 3D zippered lower hand pockets!
 */
function buildJacketDetailsPack(isPhone) {
  const nPsi = isPhone ? 36 : 56;
  const psiMax = Math.PI * 0.975;

  const neckPoint = (psi) => {
    const a = (1.5 * Math.PI + psi + Math.PI * 2) % (Math.PI * 2);
    return garmentTorsoPoint(a, 0.995, true, 0);
  };

  const buildStandCollar = () => {
    const pos = [];
    const uv = [];
    const idx = [];
    const stride = nPsi + 1;
    const prof = [
      { fH: -0.06, dr: 0.0010 },
      { fH: 0.25, dr: 0.0028 },
      { fH: 0.65, dr: 0.0046 },
      { fH: 0.92, dr: 0.0042 },
      { fH: 1.00, dr: 0.0005 },
      { fH: 0.96, dr: -0.0048 },
      { fH: 0.72, dr: -0.0068 },
      { fH: 0.25, dr: -0.0066 },
      { fH: -0.08, dr: -0.0052 },
    ];
    const nP = prof.length;
    for (let ipr = 0; ipr < nP; ipr++) {
      const pr = prof[ipr];
      for (let ip = 0; ip <= nPsi; ip++) {
        const fP = ip / nPsi;
        const psi = (fP * 2 - 1) * psiMax;
        const base = neckPoint(psi);
        const rLen = Math.hypot(base.x, base.z) || 0.088;
        const nx = base.x / rLen;
        const nz = base.z / rLen;
        const hCol = 0.068 - 0.006 * Math.pow(Math.abs(psi) / psiMax, 1.5);
        pos.push(base.x + nx * pr.dr, base.y + pr.fH * hCol, base.z + nz * pr.dr);
        uv.push(fP, clamp(pr.fH, 0, 1));
      }
    }
    for (let ipr = 0; ipr < nP - 1; ipr++) {
      for (let ip = 0; ip < nPsi; ip++) {
        const a0 = ipr * stride + ip;
        const b0 = a0 + 1;
        const c0 = a0 + stride;
        const d0 = c0 + 1;
        idx.push(a0, c0, b0, b0, c0, d0);
      }
    }
    const capCollarEnd = (ip, flip) => {
      const cIdx = pos.length / 3;
      let cx = 0, cy = 0, cz = 0;
      for (let ipr = 0; ipr < nP; ipr++) {
        const vi = ipr * stride + ip;
        cx += pos[vi * 3]; cy += pos[vi * 3 + 1]; cz += pos[vi * 3 + 2];
      }
      pos.push(cx / nP, cy / nP, cz / nP);
      uv.push(ip === 0 ? 0 : 1, 0.5);
      for (let ipr = 0; ipr < nP - 1; ipr++) {
        const v0 = ipr * stride + ip;
        const v1 = (ipr + 1) * stride + ip;
        if (flip) idx.push(cIdx, v0, v1);
        else idx.push(cIdx, v1, v0);
      }
    };
    capCollarEnd(0, true);
    capCollarEnd(nPsi, false);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    return geo;
  };

  // Full-length 3D front zipper meridian curve (hem -> collar throat)
  const zipPts = [];
  const nZipCtrl = 24;
  for (let i = 0; i <= nZipCtrl; i++) {
    const f = i / nZipCtrl;
    if (f <= 0.88) {
      const t = 0.008 + (f / 0.88) * 0.986;
      const p = garmentTorsoPoint(Math.PI * 0.5, t, true, 0.0012);
      zipPts.push(new THREE.Vector3(p.x, p.y, p.z));
    } else {
      const k = (f - 0.88) / 0.12;
      const top = garmentTorsoPoint(Math.PI * 0.5, 0.995, true, 0.0012);
      zipPts.push(new THREE.Vector3(0, top.y + k * 0.056, top.z + 0.0025 * k));
    }
  }
  const zipCurve = new THREE.CatmullRomCurve3(zipPts);
  const xAxis = new THREE.Vector3(1, 0, 0);

  const zipTape = sweepProfileAlongCurve(
    zipCurve,
    isPhone ? 24 : 44,
    roundedRectProfile(0.0076, 0.0024, 0.0010, 2),
    xAxis,
    true
  );

  // Merged 3D interlocking metallic zipper teeth along the entire front zip curve (fine high-density waterproof coil/teeth!)
  const nTeeth = isPhone ? 46 : 92;
  const toothBase = new THREE.BoxGeometry(0.0029, 0.0028, 0.0030);
  const tPos = [];
  const tNor = [];
  const tIdx = [];
  let tVertOff = 0;
  const baseP = toothBase.attributes.position;
  const baseN = toothBase.attributes.normal;
  const baseI = toothBase.index;
  const tmpM = new THREE.Matrix4();
  const tmpQ = new THREE.Quaternion();
  const tmpV = new THREE.Vector3();
  const tmpN = new THREE.Vector3();
  const upVec = new THREE.Vector3(0, 1, 0);

  for (let i = 0; i < nTeeth; i++) {
    const f = 0.015 + (i / (nTeeth - 1)) * 0.94;
    const pt = zipCurve.getPoint(f);
    const tan = zipCurve.getTangent(f).normalize();
    const sideOff = (i & 1) ? 0.0016 : -0.0016;
    tmpQ.setFromUnitVectors(upVec, tan);
    tmpM.compose(
      new THREE.Vector3(pt.x + sideOff, pt.y, pt.z + 0.0028),
      tmpQ,
      new THREE.Vector3(1, 1, 1)
    );
    for (let k = 0; k < baseP.count; k++) {
      tmpV.fromBufferAttribute(baseP, k).applyMatrix4(tmpM);
      tmpN.fromBufferAttribute(baseN, k).applyQuaternion(tmpQ).normalize();
      tPos.push(tmpV.x, tmpV.y, tmpV.z);
      tNor.push(tmpN.x, tmpN.y, tmpN.z);
    }
    for (let k = 0; k < baseI.count; k++) {
      tIdx.push(baseI.getX(k) + tVertOff);
    }
    tVertOff += baseP.count;
  }
  toothBase.dispose();
  const zipTeeth = new THREE.BufferGeometry();
  zipTeeth.setAttribute('position', new THREE.Float32BufferAttribute(tPos, 3));
  zipTeeth.setAttribute('normal', new THREE.Float32BufferAttribute(tNor, 3));
  zipTeeth.setIndex(tIdx);

  const sliderPos = zipCurve.getPoint(0.915);
  const sliderBody = new THREE.BoxGeometry(0.0115, 0.0185, 0.0078, 2, 2, 2);
  const sliderBridge = new THREE.TorusGeometry(0.0036, 0.0012, 8, 14);
  const pullShape = new THREE.Shape();
  pullShape.moveTo(-0.0036, 0);
  pullShape.lineTo(0.0036, 0);
  pullShape.lineTo(0.0046, -0.022);
  pullShape.quadraticCurveTo(0, -0.027, -0.0046, -0.022);
  pullShape.closePath();
  const sliderPull = new THREE.ExtrudeGeometry(pullShape, {
    depth: 0.0034,
    bevelEnabled: true,
    bevelSize: 0.0009,
    bevelThickness: 0.0009,
    bevelSegments: 2,
  });
  sliderPull.translate(0, 0, -0.0017);

  const garagePos = zipCurve.getPoint(0.985);
  const chinGarage = new THREE.BoxGeometry(0.022, 0.014, 0.0068, 3, 2, 2);

  // Twin angled 3D zippered lower hand-warmer pockets (cleanly clear of center logos!)
  const buildPocket = (sideSign) => {
    const pPts = [];
    for (let i = 0; i <= 8; i++) {
      const f = i / 8;
      const a = Math.PI * 0.5 - sideSign * (0.64 + f * 0.24);
      const t = 0.34 - f * 0.21;
      const p = garmentTorsoPoint(a, t, true, 0.0018);
      pPts.push(new THREE.Vector3(p.x, p.y, p.z));
    }
    const pCurve = new THREE.CatmullRomCurve3(pPts);
    const welt = sweepProfileAlongCurve(
      pCurve,
      isPhone ? 10 : 16,
      roundedRectProfile(0.0062, 0.0028, 0.0014, 2),
      new THREE.Vector3(0, 0, 1),
      true
    );
    const pTop = pCurve.getPoint(0.08);
    return { welt, pullPos: new THREE.Vector3(pTop.x, pTop.y, pTop.z + 0.0045) };
  };
  const pocketL = buildPocket(1);
  const pocketR = buildPocket(-1);
  const miniPull = new THREE.BoxGeometry(0.0052, 0.0155, 0.0028);

  // Exact-height jacket yoke piping aligned to painted yoke seam (v = 0.795) and split cleanly outside the front zipper!
  const yYokeTarget = -0.362 + 0.795 * 0.710;
  const aZipGap = 0.088;
  const yokePts = [];
  const nYoke = isPhone ? 32 : 54;
  for (let i = 0; i <= nYoke; i++) {
    const f = i / nYoke;
    const a = (Math.PI * 0.5 + aZipGap + f * (Math.PI * 2 - aZipGap * 2)) % (Math.PI * 2);
    let lo = 0.70, hi = 0.92;
    for (let it = 0; it < 6; it++) {
      const mid = 0.5 * (lo + hi);
      if (garmentTorsoPoint(a, mid, true, 0).y < yYokeTarget) lo = mid;
      else hi = mid;
    }
    const p = garmentTorsoPoint(a, 0.5 * (lo + hi), true, 0.0017);
    yokePts.push(new THREE.Vector3(p.x, p.y, p.z));
  }
  const yokePiping = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(yokePts, false), isPhone ? 38 : 66, 0.0019, 7, false);

  return {
    standCollar: buildStandCollar(),
    zipTape,
    zipTeeth,
    sliderPos,
    sliderBody,
    sliderBridge,
    sliderPull,
    garagePos,
    chinGarage,
    pocketL,
    pocketR,
    miniPull,
    yokePiping,
  };
}

function getGarmentGeoPack(st, isJacket, isPhone) {
  const key = `teamwear_garment_${isJacket ? 'jacket' : 'polo'}_v1_${isPhone ? 'lo' : 'hi'}`;
  if (st.sharedGeos && st.sharedGeos.has(key)) return st.sharedGeos.get(key);

  const torso = buildGarmentTorsoPair(isJacket, isPhone);
  const sleeveL = buildSetInSleevePack(1, isJacket, isPhone);
  const sleeveR = buildSetInSleevePack(-1, isJacket, isPhone);
  const extra = isJacket
    ? buildJacketDetailsPack(isPhone)
    : { collar: buildPoloCollarPack(isPhone), placket: buildPoloPlacketPack(isPhone) };

  const pack = { torso, sleeveL, sleeveR, extra };
  if (st.sharedGeos) st.sharedGeos.set(key, pack);
  return pack;
}

/**
 * Paints the high-resolution tailored front + back garment fabric texture (1024x1024 desktop / 512x512 phone).
 * Front maps u in [0..0.5], Back maps u in [0.5..1.0], matching buildGarmentTorsoPair() & kitSpots exactly!
 */
function paintGarmentTorsoCanvas(tv, wear, look, slots, isJacket, isPhone, helpers) {
  const { drawTeamMark, drawBrandWithLook, drawWebBand, hexToRgba, inkOnHex, lumHex, shade } = helpers;
  const N = isPhone ? 512 : 1024;
  const cv = document.createElement('canvas');
  cv.width = N;
  cv.height = N;
  const c = cv.getContext('2d');

  const body = isJacket ? (lumHex(wear.side) < 0.35 ? wear.side : shade(wear.body, 0.72)) : wear.body;
  const sideCol = isJacket ? wear.body : wear.side;
  const ink = inkOnHex(body);
  const isDark = lumHex(body) < 0.22;

  c.fillStyle = body;
  c.fillRect(0, 0, N, N);

  const gBody = c.createLinearGradient(0, 0, 0, N);
  gBody.addColorStop(0, isDark ? 'rgba(255,255,255,0.06)' : 'rgba(255,255,255,0.05)');
  gBody.addColorStop(0.24, 'rgba(0,0,0,0)');
  gBody.addColorStop(0.86, 'rgba(0,0,0,0.04)');
  gBody.addColorStop(1, 'rgba(0,0,0,0.16)');
  c.fillStyle = gBody;
  c.fillRect(0, 0, N, N);

  const half = N * 0.5;
  const yokeY = N * 0.205;
  c.fillStyle = sideCol;
  c.fillRect(0, 0, N, yokeY);
  for (const base of [0, half]) {
    c.beginPath();
    c.moveTo(base, yokeY);
    c.lineTo(base + half * 0.175, yokeY);
    c.quadraticCurveTo(base + half * 0.145, N * 0.62, base + half * 0.168, N);
    c.lineTo(base, N);
    c.closePath();
    c.fill();

    c.beginPath();
    c.moveTo(base + half, yokeY);
    c.lineTo(base + half * 0.825, yokeY);
    c.quadraticCurveTo(base + half * 0.855, N * 0.62, base + half * 0.832, N);
    c.lineTo(base + half, N);
    c.closePath();
    c.fill();
  }

  c.fillStyle = wear.trim;
  c.fillRect(0, yokeY - N * 0.005, N, N * 0.013);
  if (wear.line && wear.line !== wear.trim) {
    c.fillStyle = wear.line;
    c.fillRect(0, yokeY + N * 0.008, N, N * 0.004);
  }
  if (look && look.web) {
    drawWebBand(c, look, 0, yokeY + N * 0.014, N, N * 0.022, 3);
  }

  const stitchCol = hexToRgba(ink, isDark ? 0.28 : 0.20);
  const seamLine = isDark ? 'rgba(0,0,0,0.48)' : hexToRgba(shade(body, 0.52), 0.36);
  c.save();
  c.strokeStyle = seamLine;
  c.lineWidth = Math.max(1.2, N * 0.0018);
  for (const base of [0, half]) {
    for (const sx of [base + half * 0.165, base + half * 0.835]) {
      c.beginPath();
      c.moveTo(sx, yokeY);
      c.lineTo(sx, N);
      c.stroke();
    }
  }
  c.strokeStyle = stitchCol;
  c.lineWidth = Math.max(1.0, N * 0.0013);
  c.setLineDash([N * 0.006, N * 0.0045]);
  for (const hy of [N * 0.964, N * 0.973]) {
    c.beginPath();
    c.moveTo(0, hy);
    c.lineTo(N, hy);
    c.stroke();
  }
  c.beginPath();
  c.moveTo(0, yokeY + N * 0.016);
  c.lineTo(N, yokeY + N * 0.016);
  c.stroke();
  c.restore();

  if (isJacket) {
    const zg = c.createLinearGradient(half * 0.46, 0, half * 0.54, 0);
    zg.addColorStop(0, 'rgba(0,0,0,0)');
    zg.addColorStop(0.5, 'rgba(0,0,0,0.34)');
    zg.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = zg;
    c.fillRect(half * 0.46, 0, half * 0.08, N);
    c.save();
    c.strokeStyle = stitchCol;
    c.lineWidth = Math.max(1.0, N * 0.0014);
    c.setLineDash([N * 0.006, N * 0.0045]);
    for (const dx of [-half * 0.036, half * 0.036]) {
      c.beginPath();
      c.moveTo(half * 0.5 + dx, N * 0.04);
      c.lineTo(half * 0.5 + dx, N * 0.98);
      c.stroke();
    }
    c.restore();
  } else {
    c.save();
    c.fillStyle = 'rgba(0,0,0,0.18)';
    c.fillRect(half * 0.462, 0, half * 0.076, N * 0.285);
    c.strokeStyle = stitchCol;
    c.lineWidth = Math.max(1.0, N * 0.0013);
    c.setLineDash([N * 0.005, N * 0.004]);
    c.strokeRect(half * 0.468, N * 0.02, half * 0.064, N * 0.256);
    c.restore();
  }

  const prints = isJacket ? JACKET_PRINTS : POLO_PRINTS;
  for (const p of prints) {
    if (!p.crest && !slots[p.id]) continue;
    const u = (p.back ? 0.75 : 0.25) + p.x * GARMENT_X;
    const v = (p.y - hemY(isJacket)) * GARMENT_Y;
    printOnCloth(c, N * u, N * (1 - v), N * GARMENT_X, N * GARMENT_Y, p.w, p.h, (w, h) => {
      if (p.crest) drawTeamMark(c, tv, 0, 0, w, h, body);
      else drawBrandWithLook(c, tv, look, slots[p.id], 0, 0, w, h, { surface: body, mark: p.mark });
    });
  }

  return cv;
}

function paintPoloCollarCanvas(tv, wear, look, brandCollar, isPhone, helpers, metric) {
  const { drawBrandWithLook, hexToRgba, inkOnHex } = helpers;
  const W = isPhone ? 512 : 1024;
  const H = isPhone ? 128 : 256;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const c = cv.getContext('2d');

  const colHex = wear.trim;
  c.fillStyle = colHex;
  c.fillRect(0, 0, W, H);

  const g = c.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, 'rgba(0,0,0,0.16)');
  g.addColorStop(0.28, 'rgba(0,0,0,0)');
  g.addColorStop(0.84, 'rgba(0,0,0,0.05)');
  g.addColorStop(1, 'rgba(0,0,0,0.16)');
  c.fillStyle = g;
  c.fillRect(0, 0, W, H);

  c.fillStyle = wear.line || wear.body;
  c.fillRect(0, H * 0.84, W, H * 0.075);
  c.fillStyle = hexToRgba(inkOnHex(colHex), 0.16);
  c.fillRect(0, H * 0.78, W, H * 0.02);

  if (brandCollar) {
    for (const u of [0.064, 0.936]) {
      printOnCloth(c, W * u, H * 0.50, W / metric.width, H / metric.height, 0.055, 0.025, (w, h) => {
        drawBrandWithLook(c, tv, look, brandCollar, 0, 0, w, h, { surface: colHex, mark: true });
      });
    }
  }
  return cv;
}

function paintGarmentSleeveCanvas(tv, wear, look, brandSleeve, sideCol, isJacket, isPhone, helpers, metric) {
  const { drawBrandWithLook, hexToRgba, inkOnHex } = helpers;
  const N = isPhone ? 256 : 512;
  const cv = document.createElement('canvas');
  cv.width = N;
  cv.height = N;
  const c = cv.getContext('2d');

  c.fillStyle = sideCol;
  c.fillRect(0, 0, N, N);

  const g = c.createLinearGradient(0, 0, 0, N);
  g.addColorStop(0, 'rgba(255,255,255,0.05)');
  g.addColorStop(0.5, 'rgba(0,0,0,0)');
  g.addColorStop(1, 'rgba(0,0,0,0.14)');
  c.fillStyle = g;
  c.fillRect(0, 0, N, N);

  const cuffLineY = N * (isJacket ? 0.845 : 0.815);
  c.fillStyle = hexToRgba(wear.line || wear.trim, 0.85);
  c.fillRect(0, cuffLineY, N, N * 0.022);

  c.save();
  c.strokeStyle = hexToRgba(inkOnHex(sideCol), 0.22);
  c.lineWidth = Math.max(1.0, N * 0.0025);
  c.setLineDash([N * 0.012, N * 0.009]);
  c.beginPath();
  c.moveTo(0, cuffLineY - N * 0.014);
  c.lineTo(N, cuffLineY - N * 0.014);
  c.stroke();
  c.restore();

  if (brandSleeve) {
    // One patch per arm. Keep the print off the underarm and the cuff seam.
    printOnCloth(c, N / 2, N * metric.v, N / metric.width, N / metric.height, 0.084, isJacket ? 0.064 : 0.050, (w, h) => {
      drawBrandWithLook(c, tv, look, brandSleeve, 0, 0, w, h, { surface: sideCol, mark: true });
    });
  }
  return cv;
}

/**
 * Builds the high-detail procedural Team Polo Shirt OR Team Softshell Jacket THREE.Group.
 * Drop-in replacement for createGarmentObject(st, tv, wear, look, slots, isJacket).
 */
export function buildTeamGarmentObject(st, tv, wear, look, slots, isJacket, helpers, opts = {}) {
  const isPhone = !!opts.isPhone;
  const maps = acquireTeamwearMaps(st);
  const pack = getGarmentGeoPack(st, isJacket, isPhone);
  const maxAniso = Math.min(8, (st.renderer && st.renderer.capabilities && st.renderer.capabilities.getMaxAnisotropy()) || 4);

  const g = new THREE.Group();
  const owned = [];
  const { lumHex, shade } = helpers;

  const bodyHex = isJacket ? (lumHex(wear.side) < 0.35 ? wear.side : shade(wear.body, 0.72)) : wear.body;
  const sideCol = isJacket ? wear.body : wear.side;
  const fabricNormal = isJacket ? maps.softshellNormal : maps.piqueNormal;
  const fabricRough = isJacket ? maps.softshellRough : maps.piqueRough;

  const torsoCv = paintGarmentTorsoCanvas(tv, wear, look, slots, isJacket, isPhone, helpers);
  const torsoTex = new THREE.CanvasTexture(torsoCv);
  torsoTex.colorSpace = THREE.SRGBColorSpace;
  torsoTex.anisotropy = maxAniso;
  const torsoMat = new THREE.MeshPhysicalMaterial({
    map: torsoTex,
    normalMap: fabricNormal,
    normalScale: new THREE.Vector2(isJacket ? 0.34 : 0.42, isJacket ? 0.34 : 0.42),
    roughnessMap: fabricRough,
    roughness: isJacket ? 0.96 : 0.96,
    metalness: 0.0,
    sheen: isJacket ? 0.24 : 0.40,
    sheenRoughness: isJacket ? 0.78 : 0.86,
    sheenColor: new THREE.Color(bodyHex).lerp(new THREE.Color(0xffffff), 0.35),
  });
  owned.push(torsoTex, torsoMat);

  const innerMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(shade(bodyHex, 0.28)),
    normalMap: fabricNormal,
    normalScale: new THREE.Vector2(0.25, 0.25),
    roughness: 0.94,
    metalness: 0.0,
  });
  const hemLipMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(bodyHex),
    normalMap: fabricNormal,
    normalScale: new THREE.Vector2(0.32, 0.32),
    roughness: isJacket ? 0.76 : 0.88,
    sheen: 0.32,
  });
  owned.push(innerMat, hemLipMat);

  g.add(
    new THREE.Mesh(pack.torso.outer, torsoMat),
    new THREE.Mesh(pack.torso.innerNeck, innerMat),
    new THREE.Mesh(pack.torso.innerHem, innerMat),
    new THREE.Mesh(pack.torso.hemLip, hemLipMat)
  );

  const slBrand = isJacket ? slots.teamJacketSleeve : slots.teamShirtSleeve;
  const slCv = paintGarmentSleeveCanvas(tv, wear, look, slBrand, sideCol, isJacket, isPhone, helpers, pack.sleeveL.print);
  const slTex = new THREE.CanvasTexture(slCv);
  slTex.colorSpace = THREE.SRGBColorSpace;
  slTex.anisotropy = maxAniso;
  const slMat = new THREE.MeshPhysicalMaterial({
    map: slTex,
    normalMap: fabricNormal,
    normalScale: new THREE.Vector2(isJacket ? 0.34 : 0.42, isJacket ? 0.34 : 0.42),
    roughnessMap: fabricRough,
    roughness: isJacket ? 0.96 : 0.96,
    metalness: 0.0,
    sheen: isJacket ? 0.24 : 0.38,
    sheenRoughness: 0.84,
    sheenColor: new THREE.Color(sideCol).lerp(new THREE.Color(0xffffff), 0.35),
  });

  const cuffMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(wear.trim),
    normalMap: maps.ribKnitNormal,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughnessMap: maps.ribKnitRough,
    roughness: 0.86,
    metalness: 0.0,
    sheen: 0.30,
    sheenRoughness: 0.84,
  });

  const pipingMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(wear.trim),
    roughness: 0.56,
    metalness: 0.08,
  });

  const rubberTrimMat = new THREE.MeshStandardMaterial({
    color: 0x161920,
    normalMap: maps.leatherNormal,
    normalScale: new THREE.Vector2(0.25, 0.25),
    roughness: 0.58,
    metalness: 0.06,
  });
  owned.push(slTex, slMat, cuffMat, pipingMat, rubberTrimMat);

  for (const sl of [pack.sleeveL, pack.sleeveR]) {
    g.add(
      new THREE.Mesh(sl.mainSleeve, slMat),
      new THREE.Mesh(sl.cuffOuter, cuffMat),
      new THREE.Mesh(sl.cuffInner, innerMat),
      new THREE.Mesh(sl.cuffLip, cuffMat),
      new THREE.Mesh(sl.armholePiping, pipingMat)
    );
    if (sl.cuffTab) {
      g.add(new THREE.Mesh(sl.cuffTab, rubberTrimMat));
    }
  }

  if (!isJacket) {
    const colCv = paintPoloCollarCanvas(tv, wear, look, slots.teamShirtCollar, isPhone, helpers, pack.extra.collar.foldLeaf.userData.print);
    const colTex = new THREE.CanvasTexture(colCv);
    colTex.colorSpace = THREE.SRGBColorSpace;
    colTex.anisotropy = maxAniso;
    const colLeafMat = new THREE.MeshPhysicalMaterial({
      map: colTex,
      normalMap: maps.ribKnitNormal,
      normalScale: new THREE.Vector2(0.52, 0.52),
      roughnessMap: maps.ribKnitRough,
      roughness: 0.85,
      metalness: 0.0,
      sheen: 0.34,
      sheenRoughness: 0.82,
    });
    const standMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(shade(wear.trim, 0.90)),
      normalMap: maps.ribKnitNormal,
      normalScale: new THREE.Vector2(0.45, 0.45),
      roughness: 0.88,
      sheen: 0.25,
    });
    const placketMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(sideCol),
      normalMap: maps.piqueNormal,
      normalScale: new THREE.Vector2(0.38, 0.38),
      roughness: 0.86,
      sheen: 0.32,
    });
    const innerPlacketMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(wear.trim),
      roughness: 0.84,
    });
    const buttonMat = new THREE.MeshPhysicalMaterial({
      color: lumHex(sideCol) > 0.55 ? 0x1e222b : 0xf2f4f8,
      roughness: 0.24,
      metalness: 0.08,
      clearcoat: 0.65,
      clearcoatRoughness: 0.18,
    });
    owned.push(colTex, colLeafMat, standMat, placketMat, innerPlacketMat, buttonMat);

    g.add(
      new THREE.Mesh(pack.extra.collar.stand, standMat),
      new THREE.Mesh(pack.extra.collar.foldLeaf, colLeafMat),
      new THREE.Mesh(pack.extra.placket.placketOuter, placketMat),
      new THREE.Mesh(pack.extra.placket.placketInner, innerPlacketMat),
      new THREE.Mesh(pack.extra.placket.yokePiping, pipingMat)
    );
    for (const bSpec of pack.extra.placket.buttonSpecs) {
      const btn = new THREE.Mesh(pack.extra.placket.buttonGeo, buttonMat);
      btn.position.copy(bSpec.pos);
      btn.rotation.x = bSpec.rotX;
      g.add(btn);
    }
  } else {
    const colMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(wear.trim),
      normalMap: maps.softshellNormal,
      normalScale: new THREE.Vector2(0.36, 0.36),
      roughnessMap: maps.softshellRough,
      roughness: 0.96,
      sheen: 0.24,
    });
    const zipMetalMat = new THREE.MeshStandardMaterial({
      color: 0x9aa4b4,
      normalMap: maps.brushedNormal,
      normalScale: new THREE.Vector2(0.25, 0.25),
      roughness: 0.28,
      metalness: 0.88,
    });
    const pullAccentMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(wear.body),
      roughness: 0.38,
      metalness: 0.12,
      clearcoat: 0.42,
    });
    const weltMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(shade(bodyHex, 0.42)),
      normalMap: maps.softshellNormal,
      normalScale: new THREE.Vector2(0.28, 0.28),
      roughness: 0.68,
    });
    owned.push(colMat, zipMetalMat, pullAccentMat, weltMat);

    const ex = pack.extra;
    g.add(
      new THREE.Mesh(ex.standCollar, colMat),
      new THREE.Mesh(ex.zipTape, rubberTrimMat),
      new THREE.Mesh(ex.zipTeeth, zipMetalMat),
      new THREE.Mesh(ex.yokePiping, pipingMat)
    );

    const sBody = new THREE.Mesh(ex.sliderBody, zipMetalMat);
    sBody.position.set(ex.sliderPos.x, ex.sliderPos.y, ex.sliderPos.z + 0.0046);
    const sBridge = new THREE.Mesh(ex.sliderBridge, zipMetalMat);
    sBridge.position.set(ex.sliderPos.x, ex.sliderPos.y - 0.003, ex.sliderPos.z + 0.0092);
    const sPull = new THREE.Mesh(ex.sliderPull, pullAccentMat);
    sPull.position.set(ex.sliderPos.x, ex.sliderPos.y - 0.004, ex.sliderPos.z + 0.0108);
    sPull.rotation.x = -0.18;
    const garage = new THREE.Mesh(ex.chinGarage, rubberTrimMat);
    garage.position.set(ex.garagePos.x, ex.garagePos.y + 0.004, ex.garagePos.z + 0.0028);
    g.add(sBody, sBridge, sPull, garage);

    for (const pkt of [ex.pocketL, ex.pocketR]) {
      g.add(new THREE.Mesh(pkt.welt, weltMat));
      const mp = new THREE.Mesh(ex.miniPull, zipMetalMat);
      mp.position.copy(pkt.pullPos);
      mp.rotation.z = pkt === ex.pocketL ? -0.25 : 0.25;
      g.add(mp);
    }
  }

  g.userData.dispose = () => {
    for (const o of owned) if (o && o.dispose) o.dispose();
  };
  return g;
}

// ===========================================================================
// 5. HIGH-DETAIL PIT CREW KIT SUIT PAINTER & 3D PROTECTIVE GEAR (for acquireDriverRig)
// ===========================================================================

/**
 * Builds synthetic (crewDriver, crewHelmetTv) inputs for js/helmet.js createHelmet(...)
 * so the Pit Crew figure wears the real glossy game helmet in team colours with tinted visor
 * and slots.crewHelmet branded cleanly on visor strip, front chin bar, and sides!
 */
export function buildCrewHelmetInputs(tv, wear, slots) {
  const crewBrand = slots && slots.crewHelmet ? slots.crewHelmet : null;
  const crewDriver = {
    id: `pitcrew_${(tv && tv.id) || 'team'}`,
    code: 'CREW',
    num: '',
    team: tv && tv.id,
    helmet: {
      base: wear.body,
      accent: wear.trim,
      accent2: wear.line || wear.side,
      finish: 'gloss',
    },
  };
  const crewHelmetTv = Object.assign({}, tv || {}, {
    livery: Object.assign({}, tv && tv.livery ? tv.livery : {}, {
      slots: Object.assign({}, slots || {}, {
        helmetVisor: crewBrand,
        helmetSide: crewBrand,
        helmetFront: crewBrand,
        helmetTop: null,
        helmetRear: null,
        helmetChinSide: null,
        helmetLowerSide: null,
      }),
    }),
  });
  return { crewDriver, crewHelmetTv };
}

/**
 * Paints heavy-duty FIA pit-crew Nomex fire suit textures directly into rig.frontCanvas & rig.backCanvas
 * (compatible with BOTH desktop acquireDriverRig AND phone acquirePhoneDriverRig!).
 */
export function paintPitCrewSuitTextures(rig, tv, slots, wear, look, helpers, pattern = TRACK_CREW_SUIT) {
  const { px, sz } = pattern;
  const { drawTeamMark, drawBrandWithLook, drawWebBand, hexToRgba, inkOnHex, lumHex, FONT } = helpers;
  const body = wear.body;
  const side = wear.side;
  const trim = wear.trim;
  const line = wear.line || trim;
  const ink = inkOnHex(body);
  const darkPanel = lumHex(side) < 0.28 ? side : '#181c24';
  const bootBg = '#14171d';

  for (const isBack of [false, true]) {
    const cv = isBack ? rig.backCanvas : rig.frontCanvas;
    const c = cv.getContext('2d');
    const W = cv.width;
    const H = cv.height;
    c.clearRect(0, 0, W, H);

    c.fillStyle = body;
    c.fillRect(0, 0, W, H);

    const bgG = c.createLinearGradient(0, 0, W, 0);
    bgG.addColorStop(0, 'rgba(0,0,0,0.18)');
    bgG.addColorStop(0.28, 'rgba(0,0,0,0)');
    bgG.addColorStop(0.5, 'rgba(255,255,255,0.04)');
    bgG.addColorStop(0.72, 'rgba(0,0,0,0)');
    bgG.addColorStop(1, 'rgba(0,0,0,0.18)');
    c.fillStyle = bgG;
    c.fillRect(0, 0, W, H);

    const [, yCollar] = px(W, H, 0, 1.46, isBack);
    const [, yYoke] = px(W, H, 0, 1.385, isBack);
    const [, yBeltTop] = px(W, H, 0, 1.035, isBack);
    const [, yBeltBot] = px(W, H, 0, 0.965, isBack);
    const [, yKneeTop] = px(W, H, 0, 0.615, isBack);
    const [, yKneeBot] = px(W, H, 0, 0.455, isBack);
    const [, yBootTop] = px(W, H, 0, 0.215, isBack);
    const [, ySoleTop] = px(W, H, 0, 0.075, isBack);

    // Upper shoulder protective Nomex panel + diamond quilted stitch pattern
    c.fillStyle = side;
    c.fillRect(0, 0, W, yYoke);
    c.save();
    c.strokeStyle = hexToRgba(inkOnHex(side), 0.14);
    c.lineWidth = Math.max(1, W * 0.0014);
    const qStep = Math.round(W * 0.022);
    for (let x = -yYoke; x < W + yYoke; x += qStep) {
      c.beginPath(); c.moveTo(x, 0); c.lineTo(x + yYoke, yYoke); c.stroke();
      c.beginPath(); c.moveTo(x + yYoke, 0); c.lineTo(x, yYoke); c.stroke();
    }
    c.restore();

    c.fillStyle = trim;
    c.fillRect(0, yYoke - 4, W, 9);
    if (line && line !== trim) {
      c.fillStyle = line;
      c.fillRect(0, yYoke + 5, W, 4);
    }
    if (look && look.web) {
      drawWebBand(c, look, 0, yYoke + 10, W, Math.round(H * 0.016), 2);
    }

    const [flL] = px(W, H, -0.145, 1.15, isBack);
    const [flR] = px(W, H, 0.145, 1.15, isBack);
    c.fillStyle = darkPanel;
    c.fillRect(0, yYoke + 9, Math.min(flL, flR), yBeltTop - yYoke - 9);
    c.fillRect(Math.max(flL, flR), yYoke + 9, W - Math.max(flL, flR), yBeltTop - yYoke - 9);

    c.fillStyle = trim;
    c.fillRect(0, 0, W, yCollar);
    c.fillStyle = darkPanel;
    c.fillRect(0, yCollar - 5, W, 5);

    if (!isBack) {
      c.fillStyle = 'rgba(0,0,0,0.34)';
      c.fillRect(W * 0.5 - 4, yCollar, 8, yBeltBot - yCollar + H * 0.08);
      c.fillStyle = hexToRgba(trim, 0.72);
      c.fillRect(W * 0.5 - 6, yCollar, 2, yBeltBot - yCollar + H * 0.06);
      c.fillRect(W * 0.5 + 4, yCollar, 2, yBeltBot - yCollar + H * 0.06);
    }
    c.fillStyle = darkPanel;
    c.fillRect(0, yBeltTop, W, yBeltBot - yBeltTop);
    c.fillStyle = trim;
    c.fillRect(0, yBeltTop, W, 5);
    c.fillRect(0, yBeltBot - 5, W, 5);

    c.fillStyle = '#14171e';
    for (const sgn of [-1, 1]) {
      const [kx] = px(W, H, sgn * 0.125, 0.535, isBack);
      const [kw] = sz(W, H, 0.118, 0.12);
      c.fillRect(kx - kw * 0.5, yKneeTop, kw, yKneeBot - yKneeTop);
    }

    c.fillStyle = bootBg;
    c.fillRect(0, yBootTop, W, H - yBootTop);
    c.fillStyle = trim;
    c.fillRect(0, yBootTop, W, 9);
    c.fillStyle = line;
    c.fillRect(0, yBootTop + 9, W, 4);
    c.fillStyle = '#252a34';
    c.fillRect(0, yBootTop + 26, W, 16);
    c.fillStyle = '#0a0b0e';
    c.fillRect(0, ySoleTop, W, H - ySoleTop);

    if (rig.isStatic) {
      for (const sgn of [-1, 1]) {
        const [sx0, syTop] = px(W, H, sgn * 0.174, 1.055, isBack);
        const [sx1, syBot] = px(W, H, sgn * 0.315, 0.960, isBack);
        c.fillStyle = darkPanel;
        c.fillRect(Math.min(sx0, sx1), Math.min(syTop, syBot), Math.abs(sx1 - sx0), Math.abs(syBot - syTop));
        const [gx0, gyTop] = px(W, H, sgn * 0.190, 0.972, isBack);
        const [gx1, gyBot] = px(W, H, sgn * 0.305, 0.720, isBack);
        const rx = Math.min(gx0, gx1), rw = Math.abs(gx1 - gx0);
        const ry = Math.min(gyTop, gyBot), rh = Math.abs(gyBot - gyTop);
        c.fillStyle = '#1b1f27';
        c.fillRect(rx, ry, rw, rh);
        c.fillStyle = trim;
        c.fillRect(rx, ry + rh * 0.05, rw, Math.max(2, rh * 0.04));
      }
    }

    c.fillStyle = line;
    const [epLx, epY] = px(W, H, -0.165, 1.43, isBack);
    const [epRx] = px(W, H, 0.165, 1.43, isBack);
    const [epW, epH] = sz(W, H, 0.068, 0.022);
    c.fillRect(epLx - epW / 2, epY, epW, epH);
    c.fillRect(epRx - epW / 2, epY, epW, epH);

    const [pxX, pxY] = sz(W, H, 1, 1);
    const stamp = (x, y, w, h, draw) => {
      const [cx, cy] = px(W, H, x, y, isBack);
      printOnCloth(c, cx, cy, pxX, pxY, w, h, draw);
    };
    const crest = (w, h) => drawTeamMark(c, tv, 0, 0, w, h, body);
    const partner = (w, h) => drawBrandWithLook(c, tv, look, slots.crewSuit, 0, 0, w, h, { surface: body });
    if (!isBack) {
      stamp(0.079, 1.322, 0.106, 0.052, crest);
      const [bx, by] = px(W, H, -0.079, 1.322, false);
      c.save();
      c.font = `800 ${Math.round(H * 0.014)}px ${FONT}`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillStyle = hexToRgba(ink, 0.88);
      c.translate(bx, by);
      c.scale(pxX / pxY, 1);
      c.fillText('PIT CREW', 0, 0, pxY * 0.11);
      c.restore();

      if (slots && slots.crewSuit) {
        stamp(0, 1.214, 0.258, 0.116, partner);
        for (const sgn of [-1, 1]) stamp(sgn * 0.108, 0.745, 0.098, 0.050, partner);
      }
    } else {
      stamp(0, 1.319, 0.14, 0.056, crest);
      if (slots && slots.crewSuit) stamp(0, 1.208, 0.258, 0.116, partner);
    }
  }

  rig.frontTex.needsUpdate = true;
  rig.backTex.needsUpdate = true;
}

/**
 * Builds sculpted 3D pit-crew protective accessories mounted temporarily onto acquireDriverRig / acquirePhoneDriverRig:
 *   - Nomex fireproof neck gaiter collar roll (replaces cockpit HANS yoke during pit crew render)
 *   - Twin ergonomic curved hard-shell protective knee pads with flex ribs, team accent badge & rear elastic straps
 *   - FIA pit-crew nylon utility waist belt + metallic quick-release buckle + hip intercom radio transceiver pack
 *   - Sculpted helmet-mounted pit-crew intercom side pod & curved flexible boom mic (for helmetMount!)
 */
export function buildPitCrewAccessories(st, rig, wear, isPhone) {
  const maps = acquireTeamwearMaps(st);
  const owned = [];
  const bodyAttach = new THREE.Group();
  bodyAttach.name = 'pitcrew-body-accessories';
  const helmetAttach = new THREE.Group();
  helmetAttach.name = 'pitcrew-helmet-intercom';

  const hardShellMat = new THREE.MeshPhysicalMaterial({
    color: 0x171a22,
    normalMap: maps.carbonNormal,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughnessMap: maps.carbonRough,
    roughness: 0.42,
    metalness: 0.14,
    clearcoat: 0.35,
    clearcoatRoughness: 0.32,
  });
  const strapMat = new THREE.MeshStandardMaterial({
    color: 0x111318,
    normalMap: maps.twillNormal,
    normalScale: new THREE.Vector2(0.42, 0.42),
    roughness: 0.88,
    metalness: 0.04,
  });
  const metalMat = new THREE.MeshStandardMaterial({
    color: 0xbec7d4,
    normalMap: maps.brushedNormal,
    normalScale: new THREE.Vector2(0.28, 0.28),
    roughness: 0.26,
    metalness: 0.88,
  });
  const teamAccentMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(wear.trim || wear.body),
    roughness: 0.36,
    metalness: 0.18,
    clearcoat: 0.45,
  });
  const nomexNeckMat = new THREE.MeshPhysicalMaterial({
    color: 0x14171f,
    normalMap: maps.ribKnitNormal,
    normalScale: new THREE.Vector2(0.48, 0.48),
    roughness: 0.92,
    sheen: 0.25,
  });
  owned.push(hardShellMat, strapMat, metalMat, teamAccentMat, nomexNeckMat);

  // 1. Sculpted fireproof Nomex balaclava neck roll tucked cleanly inside suit collar & helmet skirt
  const neckPts = [
    new THREE.Vector2(0.070, 1.402),
    new THREE.Vector2(0.062, 1.445),
    new THREE.Vector2(0.056, 1.488),
    new THREE.Vector2(0.060, 1.525),
    new THREE.Vector2(0.068, 1.545),
  ];
  const neckGeo = new THREE.LatheGeometry(neckPts, isPhone ? 18 : 28);
  const neckMesh = new THREE.Mesh(neckGeo, nomexNeckMat);
  neckMesh.position.set(0.002, 0, 0.004);
  neckMesh.scale.set(1.0, 1.0, 1.08);
  bodyAttach.add(neckMesh);
  owned.push(neckGeo);

  // 2. Twin sculpted ergonomic hard-shell knee pads positioned directly onto the posed knees!
  const buildKneeShield = () => {
    const nu = isPhone ? 12 : 20;
    const nv = isPhone ? 12 : 20;
    const pos = [];
    const uv = [];
    const idx = [];
    const stride = nu + 1;
    for (let iv = 0; iv <= nv; iv++) {
      const v = (iv / nv) * 2 - 1;
      for (let iu = 0; iu <= nu; iu++) {
        const u = (iu / nu) * 2 - 1;
        const taper = 1 - 0.18 * v * v - (v < 0 ? 0.12 * (-v) : 0);
        const wrapAng = u * 1.08 * taper;
        const rKnee = 0.064;
        const dome = 0.014 * Math.pow(Math.max(0, 1 - u * u * 0.85 - v * v * 0.85), 0.7);
        const flexRib = 0.0024 * Math.cos(v * Math.PI * 3.5) * (1 - u * u * 0.7) * (1 - v * v * 0.5);
        const edgeBevel = -0.008 * Math.pow(Math.max(Math.abs(u), Math.abs(v)), 5);
        const r = rKnee + dome + flexRib + edgeBevel;
        pos.push(Math.sin(wrapAng) * r, v * 0.078, Math.cos(wrapAng) * r - rKnee);
        uv.push(iu / nu, iv / nv);
      }
    }
    for (let iv = 0; iv < nv; iv++) {
      for (let iu = 0; iu < nu; iu++) {
        const a0 = iv * stride + iu;
        const b0 = a0 + 1;
        const c0 = a0 + stride;
        const d0 = c0 + 1;
        idx.push(a0, b0, c0, b0, d0, c0);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    return geo;
  };
  const kneeShieldGeo = buildKneeShield();
  const kneeStrapGeo = new THREE.TorusGeometry(0.066, 0.0072, 8, isPhone ? 18 : 26);
  kneeStrapGeo.rotateX(Math.PI * 0.5);
  const kneeBadgeGeo = new THREE.BoxGeometry(0.036, 0.008, 0.006);
  owned.push(kneeShieldGeo, kneeStrapGeo, kneeBadgeGeo);

  const kneeSpecs = [];
  if (!rig.isStatic && rig.bones && rig.bones.LeftLeg && rig.bones.RightLeg) {
    rig.holder.updateMatrixWorld(true);
    const invHolder = new THREE.Matrix4().copy(rig.holder.matrixWorld).invert();
    const vKnee = new THREE.Vector3();
    for (const [bName, sgn] of [['LeftLeg', 1], ['RightLeg', -1]]) {
      rig.bones[bName].getWorldPosition(vKnee).applyMatrix4(invHolder);
      kneeSpecs.push({ x: vKnee.x * 1.04, y: vKnee.y + 0.012, z: vKnee.z + 0.068, sgn });
    }
  } else {
    kneeSpecs.push(
      { x: 0.104, y: 0.522, z: 0.060, sgn: 1, sc: 0.88 },
      { x: -0.104, y: 0.522, z: 0.060, sgn: -1, sc: 0.88 }
    );
  }

  for (const ks of kneeSpecs) {
    const kGrp = new THREE.Group();
    kGrp.position.set(ks.x, ks.y, ks.z);
    kGrp.rotation.y = ks.sgn * 0.10;
    if (ks.sc) kGrp.scale.setScalar(ks.sc);
    const shield = new THREE.Mesh(kneeShieldGeo, hardShellMat);
    const badge = new THREE.Mesh(kneeBadgeGeo, teamAccentMat);
    badge.position.set(0, 0.044, 0.011);
    const strapTop = new THREE.Mesh(kneeStrapGeo, strapMat);
    strapTop.position.set(0, 0.048, -0.065);
    strapTop.scale.set(0.84, 1.05, 0.94);
    const strapBot = new THREE.Mesh(kneeStrapGeo, strapMat);
    strapBot.position.set(0, -0.046, -0.066);
    strapBot.scale.set(0.81, 1.05, 0.92);
    kGrp.add(shield, badge, strapTop, strapBot);
    bodyAttach.add(kGrp);
  }

  // 3. FIA Pit-Crew Utility Waist Belt + Quick-Release Metal Buckle + Hip Intercom Radio Pack
  const beltPts = [];
  const nBelt = isPhone ? 24 : 36;
  const rxBelt = rig.isStatic ? 0.168 : 0.172;
  const rzBelt = rig.isStatic ? 0.128 : 0.132;
  for (let i = 0; i < nBelt; i++) {
    const a = (i / nBelt) * Math.PI * 2;
    beltPts.push(new THREE.Vector3(Math.cos(a) * rxBelt, 0.996, Math.sin(a) * rzBelt));
  }
  const beltCurve = new THREE.CatmullRomCurve3(beltPts, true);
  const beltGeo = sweepProfileAlongCurve(
    beltCurve,
    isPhone ? 28 : 44,
    roundedRectProfile(0.024, 0.0055, 0.0022, 2),
    new THREE.Vector3(0, 1, 0),
    false
  );
  const buckleGeo = new THREE.BoxGeometry(0.056, 0.040, 0.012);
  const buckleAccentGeo = new THREE.BoxGeometry(0.022, 0.024, 0.014);
  const radioGeo = new THREE.BoxGeometry(0.044, 0.092, 0.032);
  const antennaGeo = new THREE.CylinderGeometry(0.0022, 0.0036, 0.075, 8);
  owned.push(beltGeo, buckleGeo, buckleAccentGeo, radioGeo, antennaGeo);

  const beltMesh = new THREE.Mesh(beltGeo, strapMat);
  const buckle = new THREE.Mesh(buckleGeo, metalMat);
  buckle.position.set(0, 0.996, rzBelt + 0.004);
  const buckleBtn = new THREE.Mesh(buckleAccentGeo, teamAccentMat);
  buckleBtn.position.set(0, 0.996, rzBelt + 0.005);

  const radioGrp = new THREE.Group();
  radioGrp.position.set(-(rxBelt + 0.010), 0.992, -0.048);
  radioGrp.rotation.y = -0.35;
  const radioBox = new THREE.Mesh(radioGeo, hardShellMat);
  const ant = new THREE.Mesh(antennaGeo, strapMat);
  ant.position.set(0, 0.078, -0.004);
  radioGrp.add(radioBox, ant);
  bodyAttach.add(beltMesh, buckle, buckleBtn, radioGrp);

  // 4. Sculpted Helmet-Mounted Pit-Crew Intercom Pod + Curved Flexible Boom Mic (for helmetMount)
  const podGeo = new THREE.BoxGeometry(0.018, 0.036, 0.046);
  const boomCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.122, -0.052, 0.015),
    new THREE.Vector3(0.126, -0.068, 0.065),
    new THREE.Vector3(0.092, -0.076, 0.135),
    new THREE.Vector3(0.025, -0.074, 0.175),
  ]);
  const boomGeo = new THREE.TubeGeometry(boomCurve, isPhone ? 16 : 24, 0.0036, 8, false);
  const foamGeo = new THREE.SphereGeometry(0.0105, 10, 10);
  foamGeo.scale(1.25, 0.85, 0.85);
  owned.push(podGeo, boomGeo, foamGeo);

  const pod = new THREE.Mesh(podGeo, hardShellMat);
  pod.position.set(0.120, -0.048, -0.002);
  const boom = new THREE.Mesh(boomGeo, metalMat);
  const tip = new THREE.Mesh(foamGeo, strapMat);
  tip.position.copy(boomCurve.getPoint(1));
  tip.position.x -= 0.005;
  helmetAttach.add(pod, boom, tip);

  const dispose = () => {
    for (const o of owned) if (o && o.dispose) o.dispose();
  };
  return { bodyAttach, helmetAttach, dispose };
}
