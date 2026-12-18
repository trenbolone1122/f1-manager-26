// F1 Manager 26: broadcast-grade original GT safety car. Owner: body_modeler.
//
// createSafetyCar(ctx) -> Promise<{
//   update(dt, snapshot, { speed, paused }),
//   group, state, setQuality(q), setLOD(lvl), getStats(), dispose()
// }>
//
// Loaded from assets/models/parts/safetycar.glb (meshopt-compressed, 3 LODs, 5 meshes):
//   LOD0: SC_Body_LOD0 + SC_Wheel_LOD0 (4x InstancedMesh) = 2 draw calls
//   LOD1: SC_Body_LOD1 + SC_Wheel_LOD1 (4x InstancedMesh) = 2 draw calls
//   LOD2: SC_Merged_LOD2                                  = 1 draw call
// Plus optional night/storm forward road-beam cone (0 draw calls in daylight) and shared
// volumetric rain spray (0 draw calls when dry or hidden). All LODs, materials, beams, and
// spray live in the scene before createSafetyCar resolves so warmupSession compiles every
// shader before lights out with zero mid-race hitches.
import * as THREE from 'three';
import { FINISH_PRESETS, WATER_BEADS_GLSL } from '../drive/look/paint.js';
import { createCarWaterBeadsState, stepCarWaterBeadsState } from '../drive/look/rain-motion.js';
import { createSpray } from '../drive/look/spray.js';
import { loadGLB } from '../drive/perf/loaders.js';

const SAFETYCAR_GLB_URL = new URL('../../assets/models/parts/safetycar.glb', import.meta.url).href;

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const sstep = (e0, e1, x) => {
  const t = clamp((x - e0) / Math.max(1e-6, e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

// Geometric constants matching tools/build_safetycar_glb.py (+Z forward, +X left, +Y up)
export const SC_TYRE_RADIUS = 0.345;
export const SC_WHEELBASE = 2.70;
const WHEEL_SLOTS = [
  { x: +0.840, y: SC_TYRE_RADIUS, z: +1.35, side: +1, front: true },  // FL
  { x: -0.840, y: SC_TYRE_RADIUS, z: +1.35, side: -1, front: true },  // FR
  { x: +0.850, y: SC_TYRE_RADIUS, z: -1.35, side: +1, front: false }, // RL
  { x: -0.850, y: SC_TYRE_RADIUS, z: -1.35, side: -1, front: false }, // RR
];

// Quality-tier LOD effective distance thresholds (metres at reference 46 deg vertical FOV)
const LOD_THRESHOLDS = {
  ultra: { lod0: 46, lod1: 145 },
  high:  { lod0: 42, lod1: 130 },
  med:   { lod0: 32, lod1: 105 },
  low:   { lod0: 20, lod1: 78 },
};

// ---------------------------------------------------------------------------
// Pure state-machine & LOD helpers (exported for Node unit tests)
// ---------------------------------------------------------------------------

/**
 * Lens-scaled 3-LOD hysteresis selector matching drive/perf/lod.js conventions.
 * Prevents LOD ping-pong when camera distance sits near a threshold.
 */
export function selectSafetyCarLod(currentLod, dist, fovDeg = 46, quality = 'high') {
  const cfg = LOD_THRESHOLDS[quality] || LOD_THRESHOLDS.high;
  const tanHalf = Math.tan(clamp(Number.isFinite(fovDeg) ? fovDeg : 46, 8, 120) * Math.PI / 360);
  const eff = Math.max(0, Number.isFinite(dist) ? dist : 0) * (tanHalf / 0.42);
  const h = 0.12;
  const cur = currentLod === 0 || currentLod === 1 || currentLod === 2 ? currentLod : 0;

  if (cur === 0) {
    if (eff > cfg.lod1 * (1 + h)) return 2;
    if (eff > cfg.lod0 * (1 + h)) return 1;
    return 0;
  }
  if (cur === 1) {
    if (eff < cfg.lod0 * (1 - h)) return 0;
    if (eff > cfg.lod1 * (1 + h)) return 2;
    return 1;
  }
  if (eff < cfg.lod0 * (1 - h)) return 0;
  if (eff < cfg.lod1 * (1 - h)) return 1;
  return 2;
}

/**
 * FIA motorsport roof lightbar pattern driven strictly by snapshot.sc state:
 *   - hidden / !sc.out / vsc: all banks off
 *   - sc.ending: amber OFF, vivid FIA emerald green double-pulse wave-by / pit-in pattern
 *   - sc.waiting: synchronized amber double-flash standby pattern
 *   - deployed (!sc.ending && !sc.waiting): alternating Left/Right amber wig-wag double-strobe
 */
export function computeLightbarState(sc, clock = 0, nightLevel = 0) {
  const out = {
    mode: 'off',
    left: [0, 0, 0],
    right: [0, 0, 0],
    center: [0, 0, 0],
    plate: 0,
  };
  if (!sc || sc.type !== 'sc' || !sc.out) return out;

  const gain = 4.6 + 2.8 * clamp(nightLevel, 0, 1);
  const plateGain = 1.25 + 1.55 * clamp(nightLevel, 0, 1);
  const t = Number.isFinite(clock) ? ((clock % 1000) + 1000) % 1000 : 0;
  // Crisp double-strobe envelope inside each 0.56 s half-cycle (authentic LED motorsport bar)
  const cyc = (t * 1.65) % 1.0;
  const doublePulse = (u) => ((u >= 0.02 && u < 0.14) || (u >= 0.21 && u < 0.35)) ? 1.0 : 0.0;

  out.plate = plateGain;

  if (sc.ending) {
    out.mode = 'green';
    const gL = doublePulse(cyc);
    const gR = doublePulse((cyc + 0.5) % 1.0);
    const gC = (gL > 0.5 || gR > 0.5) ? 1.0 : 0.28;
    const gCol = [0.05, 1.0, 0.28];
    out.left = [gCol[0] * gain * (0.22 + 0.78 * gL), gCol[1] * gain * (0.22 + 0.78 * gL), gCol[2] * gain * (0.22 + 0.78 * gL)];
    out.right = [gCol[0] * gain * (0.22 + 0.78 * gR), gCol[1] * gain * (0.22 + 0.78 * gR), gCol[2] * gain * (0.22 + 0.78 * gR)];
    out.center = [gCol[0] * gain * gC, gCol[1] * gain * gC, gCol[2] * gain * gC];
    return out;
  }

  const aCol = [1.0, 0.44, 0.015];
  if (sc.waiting) {
    out.mode = 'waiting';
    const p = doublePulse((t * 1.25) % 1.0);
    const k = gain * (0.14 + 0.86 * p);
    out.left = [aCol[0] * k, aCol[1] * k, aCol[2] * k];
    out.right = [aCol[0] * k, aCol[1] * k, aCol[2] * k];
    out.center = [aCol[0] * k * 0.6, aCol[1] * k * 0.6, aCol[2] * k * 0.6];
    return out;
  }

  out.mode = 'amber';
  const pL = doublePulse(cyc);
  const pR = doublePulse((cyc + 0.5) % 1.0);
  const pC = ((cyc >= 0.42 && cyc < 0.50) || (cyc >= 0.92 && cyc < 1.00)) ? 0.88 : 0.08;
  out.left = [aCol[0] * gain * pL, aCol[1] * gain * pL, aCol[2] * gain * pL];
  out.right = [aCol[0] * gain * pR, aCol[1] * gain * pR, aCol[2] * gain * pR];
  out.center = [aCol[0] * gain * pC, aCol[1] * gain * pC, aCol[2] * gain * pC];
  return out;
}

/**
 * Pure sim-time speed-derivative brake light state.
 * Invariant to playback multiplier (1x vs 16x) and cleanly frozen when paused.
 */
export function createBrakeState() {
  return {
    lastV: null,
    lastSnapT: null,
    decel: 0,
    level: 0,
    hold: 0,
    heat: 0,
  };
}

export function stepBrakeLightState(bs, sc, dt, { speed = 1, paused = false, snapT = null } = {}) {
  if (!sc || sc.type !== 'sc' || !sc.out) {
    bs.lastV = null;
    bs.lastSnapT = null;
    bs.decel = 0;
    bs.level = 0;
    bs.hold = 0;
    bs.heat = 0;
    return bs;
  }

  const vNow = Number.isFinite(sc.v) ? sc.v : 0;
  if (paused) return bs;

  const rawDt = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.1);
  const sp = clamp(Number.isFinite(speed) ? speed : 1, 0, 16);
  let dtSim = rawDt * sp;
  if (Number.isFinite(snapT) && Number.isFinite(bs.lastSnapT)) {
    const snapDt = snapT - bs.lastSnapT;
    if (snapDt > 1e-4 && snapDt < 2.0) dtSim = snapDt;
  }

  if (bs.lastV !== null && dtSim > 1e-4) {
    const rawAccel = (vNow - bs.lastV) / dtSim;
    const clampedDecel = clamp(-rawAccel, -15, 25);
    const alpha = 1 - Math.exp(-Math.min(dtSim, 0.25) * 9.0);
    bs.decel += (clampedDecel - bs.decel) * alpha;
  }
  bs.lastV = vNow;
  if (Number.isFinite(snapT)) bs.lastSnapT = snapT;

  const brakingDrive = sstep(2.0, 7.8, bs.decel);
  const stoppedDrive = (vNow < 2.2 || sc.waiting) ? 0.85 : 0.0;
  let target = Math.max(brakingDrive, stoppedDrive);

  if (target > 0.25) {
    bs.hold = 0.22;
  } else if (bs.hold > 0) {
    bs.hold = Math.max(0, bs.hold - Math.min(dtSim, 0.25));
    target = Math.max(target, 0.55);
  }

  const riseAlpha = 1 - Math.exp(-Math.min(dtSim, 0.25) * 18.0);
  const fallAlpha = 1 - Math.exp(-Math.min(dtSim, 0.25) * 10.0);
  bs.level += (target - bs.level) * (target > bs.level ? riseAlpha : fallAlpha);

  // Brake disc thermal build-up under heavy braking at speed, cools smoothly on straights
  const heatIn = brakingDrive * sstep(14, 52, vNow);
  const heatRate = heatIn > bs.heat ? 0.9 : 0.35;
  bs.heat = clamp(bs.heat + (heatIn - bs.heat) * (1 - Math.exp(-Math.min(dtSim, 0.25) * heatRate)), 0, 1);
  return bs;
}

// ---------------------------------------------------------------------------
// Shared procedural textures (1x1 fallbacks, twill normal, crisp 2048px livery)
// ---------------------------------------------------------------------------

function makeSolidTex(r, g, b, a, srgb = false) {
  const t = new THREE.DataTexture(new Uint8Array([r, g, b, a]), 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}

function makeCarbonTwillFallback() {
  const S = 64;
  const data = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const u = (x + y) & 7;
      const diag = u < 4 ? 1 : -1;
      const wx = Math.sin((x / 8) * Math.PI * 2) * 0.22 * diag;
      const wy = Math.sin((y / 8) * Math.PI * 2) * 0.22 * (-diag);
      const o = (y * S + x) * 4;
      data[o] = Math.round(clamp(0.5 + wx * 0.5, 0, 1) * 255);
      data[o + 1] = Math.round(clamp(0.5 + wy * 0.5, 0, 1) * 255);
      data[o + 2] = 248;
      data[o + 3] = u < 4 ? 180 : 95;
    }
  }
  const t = new THREE.DataTexture(data, S, S, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.colorSpace = THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

function makeMicroFlakeFallback() {
  const S = 64;
  const data = new Uint8Array(S * S * 4);
  let seed = 13379;
  const rnd = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967295;
  };
  for (let i = 0; i < S * S; i++) {
    const o = i * 4;
    data[o] = Math.round((0.34 + 0.32 * rnd()) * 255);
    data[o + 1] = Math.round((0.34 + 0.32 * rnd()) * 255);
    data[o + 2] = 245;
    data[o + 3] = Math.round(rnd() * 255);
  }
  const t = new THREE.DataTexture(data, S, S, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.colorSpace = THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/**
 * Generates an original motorsport safety-car livery atlas aligned to map_body_uv()
 * in tools/build_safetycar_glb.py (flipY = false matches glTF UV convention).
 * Zero manufacturer emblems or third-party branding.
 */
function buildSafetyCarLiveryTexture(dim = 2048) {
  if (typeof document === 'undefined') {
    return makeSolidTex(226, 231, 239, 255, true);
  }
  const S = clamp(dim | 0, 512, 2048);
  const cv = document.createElement('canvas');
  cv.width = S;
  cv.height = S;
  const g = cv.getContext('2d');
  if (!g) return makeSolidTex(226, 231, 239, 255, true);

  // Base coat: neutral official metallic pearl silver-white (distinct from all red/team F1 cars)
  g.fillStyle = '#dfe5ee';
  g.fillRect(0, 0, S, S);

  const px = (u) => u * S;
  const py = (bv) => (1.0 - bv) * S; // glTF flipY=false: canvas_y = (1 - blender_v) * S

  // Side panels: metallic silver-white upper body, satin graphite lower section, hi-vis orange/yellow sweep
  const drawSideLivery = (isLeft) => {
    const u0 = isLeft ? 0.02 : 0.52;
    const uSpan = 0.46;
    const mapU = (tz) => px(u0 + uSpan * (isLeft ? tz : (1.0 - tz)));
    const mapY = (ty) => py(0.02 + 0.46 * ty);

    // Subtle cool metallic silver-white depth shading across upper bodywork
    const upperGrad = g.createLinearGradient(0, mapY(0.95), 0, mapY(0.28));
    upperGrad.addColorStop(0.0, '#eef2f8');
    upperGrad.addColorStop(0.55, '#dfe5ee');
    upperGrad.addColorStop(1.0, '#cfd6e2');
    g.fillStyle = upperGrad;
    g.fillRect(px(u0), mapY(0.95), px(uSpan), mapY(0.28) - mapY(0.95));

    // Satin graphite lower section (sweeping subtly upward toward rear bumper/diffuser)
    g.fillStyle = '#1f242d';
    g.beginPath();
    g.moveTo(mapU(0.0), mapY(0.32));
    g.lineTo(mapU(0.25), mapY(0.28));
    g.lineTo(mapU(0.75), mapY(0.21));
    g.lineTo(mapU(1.0), mapY(0.23));
    g.lineTo(mapU(1.0), mapY(0.0));
    g.lineTo(mapU(0.0), mapY(0.0));
    g.closePath();
    g.fill();

    // High-visibility safety orange + electric yellow accent stripes tracking the graphite/silver seam
    const drawSeamStripe = (dy, thick, col) => {
      g.strokeStyle = col;
      g.lineWidth = thick * S;
      g.lineCap = 'butt';
      g.beginPath();
      g.moveTo(mapU(0.04), mapY(0.315 + dy));
      g.lineTo(mapU(0.25), mapY(0.28 + dy));
      g.lineTo(mapU(0.75), mapY(0.21 + dy));
      g.lineTo(mapU(0.96), mapY(0.228 + dy));
      g.stroke();
    };
    drawSeamStripe(0.015, 0.014, '#ff5e00'); // hi-vis safety orange main band
    drawSeamStripe(0.046, 0.0085, '#ffd400'); // hi-vis motorsport yellow upper accent

    // Crisp hi-vis diagonal race-control speed slashes on rear haunch (high broadcast legibility!)
    const drawHaunchSlash = (tzCenter, col, w) => {
      g.fillStyle = col;
      g.beginPath();
      g.moveTo(mapU(tzCenter - w), mapY(0.30));
      g.lineTo(mapU(tzCenter), mapY(0.30));
      g.lineTo(mapU(tzCenter - 0.032), mapY(0.49));
      g.lineTo(mapU(tzCenter - 0.032 - w), mapY(0.49));
      g.closePath();
      g.fill();
    };
    drawHaunchSlash(0.345, '#ff5e00', 0.016);
    drawHaunchSlash(0.320, '#ffd400', 0.012);

    // Razor-sharp 2mm recessed panel shut lines (door seams, sill gap, fuel-filler cap)
    g.strokeStyle = 'rgba(18, 22, 30, 0.78)';
    g.lineWidth = Math.max(1.5, S * 0.0014);
    // Front door gap (z = +0.72 -> tz = 0.657), Rear door gap (z = -0.60 -> tz = 0.363)
    for (const tz of [0.657, 0.363]) {
      g.beginPath();
      g.moveTo(mapU(tz), mapY(0.08));
      g.lineTo(mapU(tz), mapY(0.64));
      g.stroke();
    }
    // Lower door sill shut line
    g.beginPath();
    g.moveTo(mapU(0.363), mapY(0.08));
    g.lineTo(mapU(0.657), mapY(0.08));
    g.stroke();
    // Subtle circular fuel-filler flap on rear haunch
    g.beginPath();
    g.arc(mapU(0.26), mapY(0.58), S * 0.011, 0, Math.PI * 2);
    g.stroke();

    // Door "SAFETY CAR" typography + official race-control subtext strictly centered inside door panel
    // High-contrast dark obsidian badge plate with hi-vis borders keeps lettering razor-sharp in day, night, and rain
    const cx = mapU(0.51);
    const cy = mapY(0.455);
    g.save();
    g.translate(cx, cy);
    g.scale(-1, 1);

    g.fillStyle = '#151922';
    g.fillRect(-S * 0.058, -S * 0.023, S * 0.116, S * 0.050);
    g.fillStyle = '#ff5e00';
    g.fillRect(-S * 0.058, -S * 0.023, S * 0.116, S * 0.0028);
    g.fillStyle = '#ffd400';
    g.fillRect(-S * 0.058, +S * 0.0242, S * 0.116, S * 0.0028);

    g.fillStyle = '#f8fafc';
    g.font = `italic 900 ${Math.round(S * 0.021)}px "Titillium Web", "Helvetica Neue", Arial, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('SAFETY CAR', 0, -S * 0.0035);

    g.fillStyle = '#ffd400';
    g.font = `700 ${Math.round(S * 0.0085)}px "Titillium Web", "Helvetica Neue", Arial, sans-serif`;
    g.fillText('OFFICIAL RACE CONTROL', 0, S * 0.0155);
    g.restore();
  };

  drawSideLivery(true);
  drawSideLivery(false);

  // Top / Hood quadrant: u in [0.02..0.48], blender_v in [0.52..0.98]
  const topU = (xn) => px(0.02 + 0.46 * ((xn + 1.0) * 0.5)); // xn in [-1..+1]
  const topY = (tz) => py(0.52 + 0.46 * tz);

  // Satin graphite center bonnet channel flanked by hi-vis safety orange + yellow pinstripes, broken around hood badge
  const drawTopStripe = (xCenter, halfW, tz0, tz1, col) => {
    const x0 = topU(xCenter - halfW);
    const x1 = topU(xCenter + halfW);
    const y0 = topY(tz1);
    const y1 = topY(tz0);
    g.fillStyle = col;
    g.fillRect(x0, y0, x1 - x0, y1 - y0);
  };
  for (const [z0, z1] of [[0.72, 0.802], [0.888, 0.968]]) {
    drawTopStripe(0.0, 0.068, z0, z1, '#20252f');
    drawTopStripe(-0.088, 0.018, z0, z1, '#ff5e00');
    drawTopStripe(+0.088, 0.018, z0, z1, '#ff5e00');
    drawTopStripe(-0.114, 0.009, z0, z1, '#ffd400');
    drawTopStripe(+0.114, 0.009, z0, z1, '#ffd400');
  }

  // Crisp 2mm recessed hood shut lines (cleanly along inner bonnet edges, zero wrap over nose!)
  g.strokeStyle = 'rgba(20, 24, 32, 0.72)';
  g.lineWidth = Math.max(1.5, S * 0.0014);
  g.beginPath();
  g.moveTo(topU(-0.56), topY(0.73));
  g.lineTo(topU(-0.50), topY(0.935));
  g.lineTo(topU(+0.50), topY(0.935));
  g.lineTo(topU(+0.56), topY(0.73));
  g.stroke();

  // High-contrast obsidian hood header banner + hi-vis orange/yellow trim + bright white "SAFETY CAR"
  g.save();
  g.translate(topU(0.0), topY(0.845));
  g.scale(1, -1);
  g.fillStyle = '#141821';
  g.fillRect(-S * 0.080, -S * 0.0165, S * 0.160, S * 0.033);
  g.fillStyle = '#ff5e00';
  g.fillRect(-S * 0.080, -S * 0.0165, S * 0.160, S * 0.0028);
  g.fillStyle = '#ffd400';
  g.fillRect(-S * 0.080, +S * 0.0137, S * 0.160, S * 0.0028);
  g.fillStyle = '#f8fafc';
  g.font = `italic 900 ${Math.round(S * 0.020)}px "Titillium Web", "Helvetica Neue", Arial, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('SAFETY CAR', 0, 0);
  g.restore();

  // Front fascia quadrant: u in [0.50..0.75], blender_v in [0.50..0.75]
  // Satin graphite lower chin + crisp hi-vis orange intake lip accent
  const frontU = (xn) => px(0.50 + 0.25 * ((xn + 1.0) * 0.5));
  const frontY = (yn) => py(0.50 + 0.25 * yn);
  g.fillStyle = '#1f242d';
  g.fillRect(frontU(-1.0), frontY(0.36), frontU(1.0) - frontU(-1.0), frontY(0.0) - frontY(0.36));
  g.fillStyle = '#ff5e00';
  g.fillRect(frontU(-0.96), frontY(0.395), frontU(0.96) - frontU(-0.96), frontY(0.355) - frontY(0.395));

  // Rear fascia quadrant: u in [0.75..1.00], blender_v in [0.50..0.75]
  const rearU = (xn) => px(0.75 + 0.25 * ((xn + 1.0) * 0.5));
  const rearY = (yn) => py(0.50 + 0.25 * yn);
  // Satin graphite lower rear bumper valence + crisp hi-vis yellow/orange boundary stripe
  g.fillStyle = '#1f242d';
  g.fillRect(rearU(-1.0), rearY(0.32), rearU(1.0) - rearU(-1.0), rearY(0.0) - rearY(0.32));
  g.fillStyle = '#ff5e00';
  g.fillRect(rearU(-0.94), rearY(0.345), rearU(0.94) - rearU(-0.94), rearY(0.315) - rearY(0.345));

  // Wide recessed dark license-plate bay with hi-vis yellow border & crisp white SAFETY CAR text
  const pX0 = rearU(-0.38);
  const pX1 = rearU(+0.38);
  const pY0 = rearY(0.58);
  const pY1 = rearY(0.37);
  g.fillStyle = '#131720';
  g.fillRect(pX0, pY0, pX1 - pX0, pY1 - pY0);
  g.strokeStyle = '#ffd400';
  g.lineWidth = Math.max(1.8, S * 0.0016);
  g.strokeRect(pX0 + 3, pY0 + 3, (pX1 - pX0) - 6, (pY1 - pY0) - 6);
  g.save();
  g.translate((pX0 + pX1) * 0.5, (pY0 + pY1) * 0.5);
  g.scale(-1, 1);
  g.fillStyle = '#f8fafc';
  g.font = `800 ${Math.round(S * 0.0114)}px "Titillium Web", "Helvetica Neue", Arial, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('SAFETY CAR', 0, 0);
  g.restore();

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.flipY = false; // glTF UV convention
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 8;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

// ---------------------------------------------------------------------------
// Shared texture extractor from ctx.carLook (reuses F1 car look maps!)
// ---------------------------------------------------------------------------

function extractCarLookMaps(carLook) {
  const out = {
    flakeNormal: null,
    orangePeel: null,
    carbonNormal: null,
    tyreNormal: null,
    tyreRough: null,
    rimNormal: null,
    rimRough: null,
    brakeDisc: null,
  };
  if (!carLook || typeof carLook.getMaterial !== 'function') return out;

  const cf = carLook.getMaterial('carbon') || carLook.getMaterial('carbon_matte');
  if (cf) {
    if (cf.normalMap) out.carbonNormal = cf.normalMap;
    const cu = cf.userData && (cf.userData.carbonUniforms || cf.userData.uniforms);
    if (cu && cu.uCfNormal && cu.uCfNormal.value) out.carbonNormal = cu.uCfNormal.value;
  }

  const ty = carLook.getMaterial('tyre_proc') || carLook.getMaterial('tyre') || carLook.getMaterial('rubber');
  if (ty) {
    if (ty.normalMap) out.tyreNormal = ty.normalMap;
    if (ty.roughnessMap) out.tyreRough = ty.roughnessMap;
  }

  const rm = carLook.getMaterial('rim_proc') || carLook.getMaterial('rim');
  if (rm) {
    if (rm.normalMap) out.rimNormal = rm.normalMap;
    if (rm.roughnessMap) out.rimRough = rm.roughnessMap;
  }

  const bd = carLook.getMaterial('brake_disc');
  if (bd && bd.map) out.brakeDisc = bd.map;

  // Grab shared metallic flake & orange-peel textures if any paint material is reachable on scene
  const pt = carLook.getMaterial('paint');
  const pu = pt && pt.userData && pt.userData.paintUniforms;
  if (pu) {
    if (pu.uFlakeNormal && pu.uFlakeNormal.value) out.flakeNormal = pu.uFlakeNormal.value;
    if (pu.uOrangePeel && pu.uOrangePeel.value) out.orangePeel = pu.uOrangePeel.value;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Single-shader multi-zone GT Body Material (shared across LOD0, LOD1, LOD2!)
// ---------------------------------------------------------------------------

const BODY_VERT_PARS = /* glsl */ `
varying vec3 vScLocalPos;
varying vec3 vScLocalNormal;
varying vec3 vScAxisX;
varying vec3 vScAxisY;
varying vec3 vScAxisZ;
`;

const BODY_VERT_BODY = /* glsl */ `
vScLocalPos = position;
vScLocalNormal = normalize( normal );
vScAxisX = normalize( normalMatrix * vec3( 1.0, 0.0, 0.0 ) );
vScAxisY = normalize( normalMatrix * vec3( 0.0, 1.0, 0.0 ) );
vScAxisZ = normalize( normalMatrix * vec3( 0.0, 0.0, 1.0 ) );
`;

const BODY_FRAG_PARS = /* glsl */ `
uniform sampler2D uFlakeNormal;
uniform sampler2D uOrangePeel;
uniform sampler2D uCarbonNormal;
uniform vec4 uPaintParams;   // roughness, metalness, clearcoat, clearcoatRoughness
uniform vec4 uMicroParams;   // flakeStrength, flakeScale, flakeSparkle, orangePeel
uniform vec4 uOpticsParams;  // flopDarken, pearlStrength, unused, unused
uniform float uWet;
uniform float uRain;
uniform float uSpeed;
uniform vec4 uWaterMotion;
uniform float uQuality;
uniform float uDrl;
uniform float uHeadlight;
uniform float uTail;
uniform float uBrake;
uniform float uRainLight;
uniform vec3 uBarColL;
uniform vec3 uBarColR;
uniform vec3 uBarColC;
uniform float uBarPlate;

varying vec3 vScLocalPos;
varying vec3 vScLocalNormal;
varying vec3 vScAxisX;
varying vec3 vScAxisY;
varying vec3 vScAxisZ;
` + WATER_BEADS_GLSL + /* glsl */ `
vec3 scTriWeights( vec3 n ) {
  vec3 w = pow( abs( n ), vec3( 4.0 ) );
  return w / max( 1e-4, w.x + w.y + w.z );
}

vec4 scTriNormal( sampler2D tex, vec3 pos, vec3 n, vec3 w, float scale ) {
  vec3 s = sign( n );
  s = mix( vec3( 1.0 ), s, step( vec3( 0.001 ), abs( s ) ) );
  vec4 tX = w.x > 0.02 ? texture2D( tex, pos.zy * scale ) : vec4( 0.5, 0.5, 1.0, 0.0 );
  vec4 tY = w.y > 0.02 ? texture2D( tex, pos.xz * scale ) : vec4( 0.5, 0.5, 1.0, 0.0 );
  vec4 tZ = w.z > 0.02 ? texture2D( tex, pos.xy * scale ) : vec4( 0.5, 0.5, 1.0, 0.0 );
  vec2 dX = tX.xy * 2.0 - 1.0;
  vec2 dY = tY.xy * 2.0 - 1.0;
  vec2 dZ = tZ.xy * 2.0 - 1.0;
  vec3 pX = vec3( 0.0, dX.y, dX.x * s.x );
  vec3 pY = vec3( dY.x, 0.0, dY.y * s.y );
  vec3 pZ = vec3( dZ.x * s.z, dZ.y, 0.0 );
  vec3 dLocal = pX * w.x + pY * w.y + pZ * w.z;
  dLocal -= n * dot( dLocal, n );
  float a = tX.a * w.x + tY.a * w.y + tZ.a * w.z;
  return vec4( dLocal, a );
}

vec3 scLocalToView( vec3 dLocal ) {
  return vScAxisX * dLocal.x + vScAxisY * dLocal.y + vScAxisZ * dLocal.z;
}
`;

const BODY_FRAG_MAP = /* glsl */ `
float scFaceSign = gl_FrontFacing ? 1.0 : -1.0;
vec3 scLN = normalize( vScLocalNormal ) * scFaceSign;
vec3 scW = scTriWeights( scLN );
float scDist = length( vViewPosition );
float scFlakeFade = 1.0 - smoothstep( 3.0, 16.0, scDist );
float scPeelFade = 1.0 - smoothstep( 1.8, 9.5, scDist );
float scWet = clamp( uWet, 0.0, 1.0 );
float scRain = clamp( uRain, 0.0, 1.0 );
float scDecalAtten = 1.0;
float scGraphiteMask = 0.0;
float scHiVisMask = 0.0;

#ifdef USE_COLOR_ALPHA
  float scZone = vColor.r;
  float scCh = vColor.g;
  float scAo = clamp( vColor.b, 0.16, 1.0 );
  float scSeam = clamp( vColor.a, 0.0, 1.0 );
#else
  float scZone = 0.0;
  float scCh = 0.0;
  float scAo = 1.0;
  float scSeam = 1.0;
#endif

bool scIsPaint = scZone < 0.125;
bool scIsCarbon = scZone >= 0.125 && scZone < 0.375;
bool scIsGlass = scZone >= 0.375 && scZone < 0.625;
bool scIsMetal = scZone >= 0.625 && scZone < 0.875;
bool scIsEmissive = scZone >= 0.875;

vec4 scWater = ( max( scWet, scRain ) > 0.005 && uQuality > 0.5 && ( scIsPaint || scIsGlass || scIsCarbon ) )
  ? evalCarWaterBeads( vScLocalPos, scLN, scWet, scRain, uWaterMotion, uSpeed )
  : vec4( 0.0 );
float scWaterMask = scWater.w;

vec3 scViewDir = normalize( vViewPosition );
float scNdotV = clamp( dot( normalize( vNormal ) * scFaceSign, scViewDir ), 0.0, 1.0 );

{
  if ( scIsPaint ) {
    vec3 baseCol = vec3( 0.74, 0.78, 0.84 );
    #ifdef USE_MAP
      baseCol = texture2D( map, vMapUv ).rgb;
      float maxC = max( baseCol.r, max( baseCol.g, baseCol.b ) );
      float minC = min( baseCol.r, min( baseCol.g, baseCol.b ) );
      float sat = ( maxC - minC ) / max( 1e-4, maxC );
      // High-visibility safety orange/yellow vinyl stripes keep pure vibrant chroma (no dark metallic flop)
      scHiVisMask = smoothstep( 0.42, 0.72, sat ) * smoothstep( 0.40, 0.65, maxC );
      // Satin graphite lower bodywork & dark badge plates
      scGraphiteMask = ( 1.0 - smoothstep( 0.08, 0.22, maxC ) ) * ( 1.0 - scHiVisMask );
      scDecalAtten = mix( 1.0, 0.12, max( scHiVisMask, scGraphiteMask * 0.45 ) );
    #endif
    // Luminous pearl metallic silver-white flop (gentle silver depth without turning muddy dark at grazing angles!)
    float flop = uOpticsParams.x * mix( 0.14, 0.62, scDecalAtten );
    vec3 paintCol = baseCol * mix( 1.0 + flop * 0.10, 1.0 - flop * 0.34, pow( 1.0 - scNdotV, 1.45 ) );
    // Subtle crevice softening (sharp 2mm shut lines live in the 2048px livery texture!)
    paintCol *= mix( 0.90, 1.0, smoothstep( 0.05, 0.55, scSeam ) );
    paintCol *= mix( 1.0 - scWet * 0.06, 0.82, scWaterMask );
    diffuseColor.rgb = paintCol;
  } else if ( scIsCarbon ) {
    float weave = 0.82 + 0.36 * sin( ( vScLocalPos.x + vScLocalPos.z ) * 160.0 ) * cos( ( vScLocalPos.y - vScLocalPos.z ) * 160.0 );
    vec3 cfCol = vec3( 0.024, 0.026, 0.031 ) * mix( 1.0, weave, scFlakeFade );
    cfCol *= mix( 1.0 - scWet * 0.22, 0.72, scWaterMask );
    diffuseColor.rgb = cfCol;
  } else if ( scIsGlass ) {
    // Tinted laminated GT glazing with subtle interior cockpit silhouette (twin bucket headrests, roll-cage bar, dash cowl)
    // plus cool sky-glaze sheen so side glass reflects crisply even against dark trackside foliage
    float steep = pow( scNdotV, 1.35 );
    float fresnel = pow( 1.0 - scNdotV, 3.2 );
    float seatL = exp( -pow( ( vScLocalPos.x - 0.27 ) / 0.14, 2.0 ) - pow( ( vScLocalPos.z + 0.24 ) / 0.20, 2.0 ) );
    float seatR = exp( -pow( ( vScLocalPos.x + 0.27 ) / 0.14, 2.0 ) - pow( ( vScLocalPos.z + 0.24 ) / 0.20, 2.0 ) );
    float cageBar = exp( -pow( ( vScLocalPos.y - ( 1.04 + 0.22 * vScLocalPos.z ) ) / 0.035, 2.0 ) ) * smoothstep( -0.85, -0.20, vScLocalPos.z );
    float dashCowl = smoothstep( 0.30, 0.78, vScLocalPos.z ) * ( 1.0 - smoothstep( 0.94, 1.12, vScLocalPos.y ) );
    float interiorDepth = clamp( 0.24 + 0.42 * max( max( seatL, seatR ), max( cageBar * 0.85, dashCowl * 0.70 ) ), 0.18, 0.76 );
    vec3 baseTint = mix( vec3( 0.018, 0.025, 0.034 ), vec3( 0.048, 0.062, 0.082 ) * interiorDepth, steep );
    diffuseColor.rgb = mix( baseTint, vec3( 0.09, 0.12, 0.16 ), fresnel * 0.55 );
  } else if ( scIsMetal ) {
    if ( scCh > 0.5 ) {
      // Anodized motorsport gold 6-piston brake caliper
      diffuseColor.rgb = vec3( 0.72, 0.44, 0.04 );
    } else {
      // Brushed titanium exhaust tips & side mirror reflective glass
      diffuseColor.rgb = vec3( 0.62, 0.64, 0.67 );
    }
  } else {
    // Clearcoat polycarbonate light optics base (dark smoked when unlit, neutral clear for lightbar)
    if ( scCh > 0.62 ) {
      diffuseColor.rgb = vec3( 0.10, 0.11, 0.13 );
    } else if ( scCh > 0.26 ) {
      diffuseColor.rgb = vec3( 0.14, 0.01, 0.01 );
    } else {
      diffuseColor.rgb = vec3( 0.09, 0.10, 0.12 );
    }
  }
}
`;

const BODY_FRAG_ROUGH = /* glsl */ `
#include <roughnessmap_fragment>
{
  if ( scIsPaint ) {
    float baseRough = mix( uPaintParams.x, 0.30, scGraphiteMask );
    baseRough = mix( baseRough, 0.16, scHiVisMask );
    roughnessFactor = clamp( mix( baseRough, 0.045, max( scWaterMask, scWet * 0.35 ) ), 0.04, 1.0 );
  } else if ( scIsCarbon ) {
    roughnessFactor = clamp( mix( 0.38, 0.08, max( scWaterMask, scWet * 0.65 ) ), 0.06, 1.0 );
  } else if ( scIsGlass ) {
    roughnessFactor = 0.035;
  } else if ( scIsMetal ) {
    roughnessFactor = scCh > 0.5 ? 0.24 : 0.15;
  } else {
    roughnessFactor = 0.065;
  }
}
`;

const BODY_FRAG_METAL = /* glsl */ `
#include <metalnessmap_fragment>
{
  if ( scIsPaint ) {
    // Silver-white pearl metallic upper coat (~0.56 metalness), satin graphite lower (~0.34), glossy hi-vis vinyl (~0.08)
    float baseMetal = mix( uPaintParams.y * 0.72, 0.34, scGraphiteMask );
    metalnessFactor = clamp( mix( baseMetal, 0.08, scHiVisMask ), 0.0, 1.0 );
  } else if ( scIsCarbon ) {
    metalnessFactor = 0.16;
  } else if ( scIsGlass ) {
    metalnessFactor = 0.26;
  } else if ( scIsMetal ) {
    metalnessFactor = scCh > 0.5 ? 0.86 : 0.94;
  } else {
    metalnessFactor = 0.08;
  }
}
`;

const BODY_FRAG_NORMAL = /* glsl */ `
#include <normal_fragment_maps>
{
  if ( scIsPaint ) {
    float flakeW = uMicroParams.x * scFlakeFade * scDecalAtten * step( 0.5, uQuality );
    if ( flakeW > 0.003 ) {
      vec4 fl = scTriNormal( uFlakeNormal, vScLocalPos, scLN, scW, uMicroParams.y );
      normal = normalize( normal + scLocalToView( fl.xyz * flakeW ) );
      float sparkle = fl.w * scFlakeFade * uMicroParams.z * scDecalAtten;
      diffuseColor.rgb *= 1.0 + ( sparkle - 0.5 * uMicroParams.z * scFlakeFade ) * 0.14;
    }
  } else if ( scIsCarbon && scFlakeFade > 0.02 && uQuality > 0.5 ) {
    vec4 cfN = scTriNormal( uCarbonNormal, vScLocalPos, scLN, scW, 14.0 );
    normal = normalize( normal + scLocalToView( cfN.xyz * ( 0.16 * scFlakeFade ) ) );
  }
}
`;

const BODY_FRAG_COAT_NORMAL = /* glsl */ `
#include <clearcoat_normal_fragment_maps>
#ifdef USE_CLEARCOAT
{
  vec3 coatDeltaLocal = vec3( 0.0 );
  if ( scIsPaint ) {
    float peelW = uMicroParams.w * scPeelFade * step( 0.5, uQuality );
    if ( peelW > 0.001 ) {
      vec4 op = scTriNormal( uOrangePeel, vScLocalPos, scLN, scW, 18.0 );
      coatDeltaLocal += op.xyz * peelW * ( 1.0 - scWaterMask * 0.85 );
    }
  }
  if ( scWaterMask > 0.005 ) {
    coatDeltaLocal += scWater.xyz;
  }
  if ( dot( coatDeltaLocal, coatDeltaLocal ) > 1e-8 ) {
    clearcoatNormal = normalize( clearcoatNormal + scLocalToView( coatDeltaLocal ) );
  }
}
#endif
`;

const BODY_FRAG_EMISSIVE = /* glsl */ `
#include <emissivemap_fragment>
if ( scIsEmissive ) {
  if ( scCh < 0.15 ) {
    totalEmissiveRadiance += vec3( 0.94, 0.98, 1.0 ) * uDrl;
  } else if ( scCh < 0.26 ) {
    totalEmissiveRadiance += vec3( 1.0, 0.96, 0.88 ) * uHeadlight;
  } else if ( scCh < 0.38 ) {
    totalEmissiveRadiance += vec3( 1.0, 0.04, 0.02 ) * uTail;
  } else if ( scCh < 0.50 ) {
    totalEmissiveRadiance += vec3( 1.0, 0.055, 0.02 ) * ( uTail * 0.42 + uBrake );
  } else if ( scCh < 0.62 ) {
    totalEmissiveRadiance += vec3( 1.0, 0.035, 0.015 ) * uRainLight;
  } else if ( scCh < 0.73 ) {
    totalEmissiveRadiance += uBarColL;
  } else if ( scCh < 0.83 ) {
    totalEmissiveRadiance += uBarColR;
  } else if ( scCh < 0.93 ) {
    totalEmissiveRadiance += uBarColC;
  } else {
    totalEmissiveRadiance += vec3( 0.98, 0.94, 0.84 ) * uBarPlate;
  }
}
`;

const BODY_FRAG_PHYS = /* glsl */ `
#include <lights_physical_fragment>
#ifdef USE_CLEARCOAT
{
  float cc = 1.0;
  float ccr = 0.028;
  if ( scIsPaint ) {
    cc = mix( uPaintParams.z, 1.0, max( scWaterMask, scWet * 0.5 ) );
    ccr = mix( uPaintParams.w, 0.024, max( scWaterMask, scWet * 0.5 ) );
  } else if ( scIsCarbon ) {
    cc = mix( 0.36, 0.96, max( scWaterMask, scWet * 0.75 ) );
    ccr = mix( 0.24, 0.035, max( scWaterMask, scWet * 0.75 ) );
  } else if ( scIsGlass ) {
    cc = 1.0;
    ccr = 0.022;
  } else if ( scIsMetal ) {
    cc = scCh > 0.5 ? 0.55 : 0.25;
    ccr = 0.12;
  } else {
    cc = 1.0;
    ccr = 0.032;
  }
  material.clearcoat = clamp( cc, 0.0, 1.0 );
  material.clearcoatRoughness = clamp( ccr + geometryRoughness * 0.85, 0.022, 1.0 );
}
#endif
`;

const BODY_FRAG_AO = /* glsl */ `
#include <aomap_fragment>
{
  if ( !scIsEmissive ) {
    float occ = scAo * mix( 0.88, 1.0, smoothstep( 0.05, 0.55, scSeam ) );
    reflectedLight.indirectDiffuse *= occ;
    reflectedLight.directDiffuse *= mix( 1.0, occ, 0.32 );
    #if defined( USE_ENVMAP ) && defined( STANDARD )
      float scDotNV = saturate( dot( geometryNormal, geometryViewDir ) );
      reflectedLight.indirectSpecular *= computeSpecularOcclusion( scDotNV, occ, material.roughness );
    #endif
    #if defined( USE_CLEARCOAT )
      float scDotNVc = saturate( dot( clearcoatNormal, geometryViewDir ) );
      clearcoatSpecularIndirect *= computeSpecularOcclusion( scDotNVc, occ, material.clearcoatRoughness );
    #endif
  }
}
`;

function createSafetyCarBodyMaterial(liveryTex, sharedMaps, uniforms) {
  const preset = FINISH_PRESETS.metallic;
  const mat = new THREE.MeshPhysicalMaterial({
    name: 'sc-body-gt',
    color: 0xffffff,
    map: liveryTex,
    vertexColors: true,
    roughness: preset.roughness,
    metalness: preset.metalness,
    clearcoat: 1.0,
    clearcoatRoughness: preset.clearcoatRoughness,
    ior: 1.55,
    reflectivity: 0.52,
    specularIntensity: 0.88,
    envMapIntensity: 1.22,
    side: THREE.FrontSide,
    shadowSide: THREE.FrontSide,
  });

  mat.userData.uniforms = uniforms;
  mat.userData.paintUniforms = uniforms;
  mat.customProgramCacheKey = () => 'f1-safetycar-body-v1';

  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + BODY_VERT_PARS)
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\n' + BODY_VERT_BODY);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + BODY_FRAG_PARS)
      .replace('#include <map_fragment>', BODY_FRAG_MAP)
      .replace('#include <color_fragment>', '/* vColor consumed by safety-car zone shader */')
      .replace('#include <roughnessmap_fragment>', BODY_FRAG_ROUGH)
      .replace('#include <metalnessmap_fragment>', BODY_FRAG_METAL)
      .replace('#include <normal_fragment_maps>', BODY_FRAG_NORMAL)
      .replace('#include <clearcoat_normal_fragment_maps>', BODY_FRAG_COAT_NORMAL)
      .replace('#include <emissivemap_fragment>', BODY_FRAG_EMISSIVE)
      .replace('#include <lights_physical_fragment>', BODY_FRAG_PHYS)
      .replace('#include <aomap_fragment>', BODY_FRAG_AO);
  };
  return mat;
}

// ---------------------------------------------------------------------------
// Single-shader Instanced Wheel Material (tyre + forged rim + brake rotor)
// ---------------------------------------------------------------------------

const WHEEL_VERT_PARS = /* glsl */ `
varying vec3 vWhLocalPos;
varying vec3 vWhLocalNormal;
varying vec3 vWhAxisX;
varying vec3 vWhAxisY;
varying vec3 vWhAxisZ;
`;

const WHEEL_VERT_BODY = /* glsl */ `
vWhLocalPos = position;
vWhLocalNormal = normalize( normal );
#ifdef USE_INSTANCING
  mat3 whIm = mat3( instanceMatrix );
  vWhAxisX = normalize( normalMatrix * ( whIm * vec3( 1.0, 0.0, 0.0 ) ) );
  vWhAxisY = normalize( normalMatrix * ( whIm * vec3( 0.0, 1.0, 0.0 ) ) );
  vWhAxisZ = normalize( normalMatrix * ( whIm * vec3( 0.0, 0.0, 1.0 ) ) );
#else
  vWhAxisX = normalize( normalMatrix * vec3( 1.0, 0.0, 0.0 ) );
  vWhAxisY = normalize( normalMatrix * vec3( 0.0, 1.0, 0.0 ) );
  vWhAxisZ = normalize( normalMatrix * vec3( 0.0, 0.0, 1.0 ) );
#endif
`;

const WHEEL_FRAG_PARS = /* glsl */ `
uniform sampler2D uTyreNormal;
uniform sampler2D uRimNormal;
uniform float uWet;
uniform float uBrakeHeat;
varying vec3 vWhLocalPos;
varying vec3 vWhLocalNormal;
varying vec3 vWhAxisX;
varying vec3 vWhAxisY;
varying vec3 vWhAxisZ;
`;

const WHEEL_FRAG_MAP = /* glsl */ `
#ifdef USE_COLOR_ALPHA
  float whZone = vColor.r;
  float whSub = vColor.g;
  float whAo = clamp( vColor.b, 0.16, 1.0 );
#else
  float whZone = 0.0;
  float whSub = 0.0;
  float whAo = 1.0;
#endif
bool whIsTyre = whZone < 0.25;
bool whIsRim = whZone >= 0.25 && whZone < 0.75;
bool whIsRotor = whZone >= 0.75;
float whWet = clamp( uWet, 0.0, 1.0 );

{
  if ( whIsTyre ) {
    float rRad = length( vWhLocalPos.yz );
    // Subtle dark satin motorsport compound with clean sidewall shoulder ring
    float ring = smoothstep( 0.285, 0.295, rRad ) * ( 1.0 - smoothstep( 0.305, 0.315, rRad ) ) * step( 0.35, whSub );
    vec3 rub = mix( vec3( 0.022, 0.023, 0.026 ), vec3( 0.032, 0.034, 0.038 ), whSub * 0.5 );
    rub = mix( rub, vec3( 0.18, 0.19, 0.21 ), ring * 0.35 );
    rub *= mix( 1.0, 0.74, whWet );
    diffuseColor.rgb = rub;
  } else if ( whIsRim ) {
    // Forged dark gunmetal 10-spoke alloy with crisp machined outer lip & hi-vis safety-orange center-lock accent
    vec3 rimCol = mix( vec3( 0.14, 0.155, 0.175 ), vec3( 0.22, 0.235, 0.26 ), whSub );
    if ( whSub > 0.85 ) {
      rimCol = vec3( 0.82, 0.24, 0.02 );
    }
    diffuseColor.rgb = rimCol;
  } else {
    // Ventilated carbon-steel brake disc with concentric lathe rings
    float rRad = length( vWhLocalPos.yz );
    float groove = 0.90 + 0.10 * sin( rRad * 260.0 );
    diffuseColor.rgb = vec3( 0.30, 0.31, 0.33 ) * groove;
  }
}
`;

const WHEEL_FRAG_ROUGH = /* glsl */ `
#include <roughnessmap_fragment>
{
  if ( whIsTyre ) {
    roughnessFactor = clamp( mix( 0.78, 0.22, whWet ), 0.18, 0.92 );
  } else if ( whIsRim ) {
    roughnessFactor = whSub > 0.85 ? 0.22 : 0.24;
  } else {
    roughnessFactor = 0.34;
  }
}
`;

const WHEEL_FRAG_METAL = /* glsl */ `
#include <metalnessmap_fragment>
{
  if ( whIsTyre ) {
    metalnessFactor = 0.0;
  } else if ( whIsRim ) {
    metalnessFactor = 0.92;
  } else {
    metalnessFactor = 0.86;
  }
}
`;

const WHEEL_FRAG_NORMAL = /* glsl */ `
#include <normal_fragment_maps>
{
  float whDist = length( vViewPosition );
  float whFade = 1.0 - smoothstep( 4.0, 22.0, whDist );
  if ( whFade > 0.02 ) {
    vec3 wn = normalize( vWhLocalNormal );
    vec2 wUv = abs( wn.x ) > 0.55 ? vWhLocalPos.yz * 4.5 : vec2( atan( vWhLocalPos.z, vWhLocalPos.y ) * 0.6366, vWhLocalPos.x * 4.2 );
    vec3 dLocal = vec3( 0.0 );
    if ( whIsTyre ) {
      vec2 tn = texture2D( uTyreNormal, wUv ).xy * 2.0 - 1.0;
      float s = 0.24 * whFade * ( 1.0 - whWet * 0.45 );
      dLocal = abs( wn.x ) > 0.55 ? vec3( 0.0, tn.x * s, tn.y * s ) : vec3( tn.y * s, tn.x * s * 0.5, tn.x * s * 0.5 );
    } else if ( whIsRim ) {
      vec2 rn = texture2D( uRimNormal, vWhLocalPos.yz * 6.5 ).xy * 2.0 - 1.0;
      float s = 0.10 * whFade;
      dLocal = vec3( 0.0, rn.x * s, rn.y * s );
    }
    dLocal -= wn * dot( dLocal, wn );
    if ( dot( dLocal, dLocal ) > 1e-8 ) {
      normal = normalize( normal + vWhAxisX * dLocal.x + vWhAxisY * dLocal.y + vWhAxisZ * dLocal.z );
    }
  }
}
`;

const WHEEL_FRAG_EMISSIVE = /* glsl */ `
#include <emissivemap_fragment>
if ( whIsRotor && uBrakeHeat > 0.02 ) {
  float rRad = length( vWhLocalPos.yz );
  float band = smoothstep( 0.115, 0.145, rRad ) * ( 1.0 - smoothstep( 0.195, 0.210, rRad ) );
  totalEmissiveRadiance += vec3( 1.0, 0.24, 0.02 ) * ( uBrakeHeat * 2.8 * band );
}
`;

const WHEEL_FRAG_PHYS = /* glsl */ `
#include <lights_physical_fragment>
#ifdef USE_CLEARCOAT
{
  if ( whIsTyre ) {
    material.clearcoat = whWet * 0.58;
    material.clearcoatRoughness = mix( 0.45, 0.10, whWet );
  } else if ( whIsRim ) {
    material.clearcoat = 0.45;
    material.clearcoatRoughness = 0.12;
  } else {
    material.clearcoat = 0.0;
    material.clearcoatRoughness = 0.5;
  }
}
#endif
`;

const WHEEL_FRAG_AO = /* glsl */ `
#include <aomap_fragment>
{
  float occ = whAo;
  reflectedLight.indirectDiffuse *= occ;
  reflectedLight.directDiffuse *= mix( 1.0, occ, 0.38 );
  #if defined( USE_ENVMAP ) && defined( STANDARD )
    float whDotNV = saturate( dot( geometryNormal, geometryViewDir ) );
    float iblClamp = whIsTyre ? mix( 0.42, 0.72, whWet ) : 1.0;
    reflectedLight.indirectSpecular *= computeSpecularOcclusion( whDotNV, occ, material.roughness ) * iblClamp;
  #endif
}
`;

function createSafetyCarWheelMaterial(uniforms) {
  const mat = new THREE.MeshPhysicalMaterial({
    name: 'sc-wheel-gt',
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.45,
    metalness: 0.5,
    clearcoat: 1.0,
    clearcoatRoughness: 0.15,
    envMapIntensity: 1.12,
    side: THREE.FrontSide,
    shadowSide: THREE.FrontSide,
  });
  mat.userData.uniforms = uniforms;
  mat.customProgramCacheKey = () => 'f1-safetycar-wheel-v1';

  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + WHEEL_VERT_PARS)
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\n' + WHEEL_VERT_BODY);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + WHEEL_FRAG_PARS)
      .replace('#include <map_fragment>', WHEEL_FRAG_MAP)
      .replace('#include <color_fragment>', '/* vColor consumed by safety-car wheel shader */')
      .replace('#include <roughnessmap_fragment>', WHEEL_FRAG_ROUGH)
      .replace('#include <metalnessmap_fragment>', WHEEL_FRAG_METAL)
      .replace('#include <normal_fragment_maps>', WHEEL_FRAG_NORMAL)
      .replace('#include <emissivemap_fragment>', WHEEL_FRAG_EMISSIVE)
      .replace('#include <lights_physical_fragment>', WHEEL_FRAG_PHYS)
      .replace('#include <aomap_fragment>', WHEEL_FRAG_AO);
  };
  return mat;
}

// ---------------------------------------------------------------------------
// Night / Storm Headlight Road-Beam Cone + Ground Spill (1 lightweight mesh!)
// Visible ONLY at night / dusk / heavy storm -> 0 draw calls in daylight!
// ---------------------------------------------------------------------------

function createHeadlightBeamsMesh() {
  const pos = [];
  const uvs = [];
  const idx = [];
  let vBase = 0;

  // Two low-angle volumetric forward road-beam fans + ground illumination pool
  for (const sx of [-1, +1]) {
    const x0 = sx * 0.62;
    const y0 = 0.55;
    const z0 = 2.18;
    const len = 24.0;

    // 1. Subtle ground-skimming road illumination pool (just above asphalt, angled slightly down & wide)
    const gVerts = [
      [x0 - 0.16, 0.14, z0 + 0.15, 0.0, 0.0],
      [x0 + 0.16, 0.14, z0 + 0.15, 0.0, 1.0],
      [x0 + 2.45 * sx + 1.55, 0.09, z0 + len, 1.0, 1.0],
      [x0 + 2.45 * sx - 1.55, 0.09, z0 + len, 1.0, 0.0],
    ];
    for (const v of gVerts) {
      pos.push(v[0], v[1], v[2]);
      uvs.push(v[3], v[4]);
    }
    idx.push(vBase, vBase + 1, vBase + 2, vBase, vBase + 2, vBase + 3);
    vBase += 4;

    // 2. Soft volumetric air-haze beam sheet (horizontal fan sloping gently toward track surface)
    const bVerts = [
      [x0 - 0.09, y0, z0, 0.0, 0.0],
      [x0 + 0.09, y0, z0, 0.0, 1.0],
      [x0 + 1.15 * sx + 1.05, 0.22, z0 + len * 0.72, 1.0, 1.0],
      [x0 + 1.15 * sx - 1.05, 0.22, z0 + len * 0.72, 1.0, 0.0],
    ];
    for (const v of bVerts) {
      pos.push(v[0], v[1], v[2]);
      uvs.push(v[3], v[4]);
    }
    idx.push(vBase, vBase + 1, vBase + 2, vBase, vBase + 2, vBase + 3);
    vBase += 4;
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(idx);

  const mat = new THREE.ShaderMaterial({
    name: 'sc-headlight-beams',
    uniforms: {
      uIntensity: { value: 0.0 },
      uWetBoost: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uIntensity;
      uniform float uWetBoost;
      varying vec2 vUv;
      void main() {
        float fwd = vUv.x;
        float lat = abs( vUv.y - 0.5 ) * 2.0;
        float core = exp( -lat * lat * 3.1 ) * ( 1.0 - smoothstep( 0.84, 1.0, lat ) );
        float distFade = pow( max( 0.0, 1.0 - fwd ), 1.75 ) * smoothstep( 0.0, 0.04, fwd );
        float a = core * distFade * uIntensity * ( 0.36 + 0.20 * uWetBoost );
        if ( a < 0.002 ) discard;
        vec3 col = mix( vec3( 1.0, 0.96, 0.88 ), vec3( 0.85, 0.92, 1.0 ), fwd * 0.35 );
        gl_FragColor = vec4( col * a, a );
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    fog: false,
  });

  const mesh = new THREE.Mesh(geom, mat);
  mesh.name = 'SC_HeadlightBeams';
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  mesh.visible = false;
  return { mesh, geom, mat };
}

// ---------------------------------------------------------------------------
// Minimal procedural fallback (only if GLB fetch ever fails offline/Node)
// ---------------------------------------------------------------------------

function buildFallbackGeometries() {
  const ensureColor4 = (g, r, gr, b, a) => {
    const n = g.attributes.position.count;
    const arr = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      arr[i * 4] = r;
      arr[i * 4 + 1] = gr;
      arr[i * 4 + 2] = b;
      arr[i * 4 + 3] = a;
    }
    g.setAttribute('color', new THREE.BufferAttribute(arr, 4));
    return g;
  };
  const body = ensureColor4(new THREE.BoxGeometry(1.94, 0.95, 4.52), 0.0, 0.0, 0.9, 1.0);
  body.translate(0, 0.68, 0);
  const wheel = ensureColor4(new THREE.CylinderGeometry(SC_TYRE_RADIUS, SC_TYRE_RADIUS, 0.29, 16).rotateZ(Math.PI / 2), 0.0, 0.0, 0.85, 1.0);
  return {
    body0: body,
    wheel0: wheel,
    body1: body.clone(),
    wheel1: wheel.clone(),
    merged2: body.clone(),
  };
}

function ensureGeometryColor4(geom) {
  if (!geom || !geom.attributes || !geom.attributes.position) return geom;
  const col = geom.attributes.color;
  if (col && col.itemSize === 4) return geom;
  const n = geom.attributes.position.count;
  const arr = new Float32Array(n * 4);
  if (col && col.itemSize === 3) {
    for (let i = 0; i < n; i++) {
      arr[i * 4] = col.getX(i);
      arr[i * 4 + 1] = col.getY(i);
      arr[i * 4 + 2] = col.getZ(i);
      arr[i * 4 + 3] = 1.0;
    }
  } else {
    for (let i = 0; i < n; i++) {
      arr[i * 4] = 0.0;
      arr[i * 4 + 1] = 0.0;
      arr[i * 4 + 2] = 0.9;
      arr[i * 4 + 3] = 1.0;
    }
  }
  geom.setAttribute('color', new THREE.BufferAttribute(arr, 4));
  return geom;
}

// ---------------------------------------------------------------------------
// Main factory: createSafetyCar(ctx)
// ---------------------------------------------------------------------------

export async function createSafetyCar(ctx = {}) {
  const { scene, path, camera = null, renderer = null, env = null } = ctx;
  let curQuality = ctx.quality || 'high';
  const baseNight = ctx.isNight ? 1.0 : (env && env.time === 'dusk' ? 0.65 : 0.0);

  // Reuse drive-build carLook shared maps where available; generate tiny procedural fallbacks otherwise
  const lookMaps = extractCarLookMaps(ctx.carLook || null);
  const ownedTextures = [];
  const trackTex = (t) => { ownedTextures.push(t); return t; };

  const flakeTex = lookMaps.flakeNormal || trackTex(makeMicroFlakeFallback());
  const peelTex = lookMaps.orangePeel || trackTex(makeSolidTex(128, 128, 255, 0, false));
  const carbonTex = lookMaps.carbonNormal || trackTex(makeCarbonTwillFallback());
  const tyreNormTex = lookMaps.tyreNormal || trackTex(makeSolidTex(128, 128, 255, 0, false));
  const rimNormTex = lookMaps.rimNormal || trackTex(makeSolidTex(128, 128, 255, 0, false));
  const liveryTex = trackTex(buildSafetyCarLiveryTexture(curQuality === 'low' ? 1024 : 2048));

  const preset = FINISH_PRESETS.metallic;
  const wetUniform = { value: 0.0 };
  const rainUniform = { value: 0.0 };
  const speedUniform = { value: 0.0 };
  const waterMotionUniform = { value: new THREE.Vector4(0, 0, 0, 0) };
  const qualityUniform = { value: curQuality === 'low' ? 0 : curQuality === 'med' ? 1 : 2 };
  const brakeHeatUniform = { value: 0.0 };

  const bodyUniforms = {
    uFlakeNormal: { value: flakeTex },
    uOrangePeel: { value: peelTex },
    uCarbonNormal: { value: carbonTex },
    uPaintParams: { value: new THREE.Vector4(preset.roughness, preset.metalness, preset.clearcoat, preset.clearcoatRoughness) },
    uMicroParams: { value: new THREE.Vector4(preset.flakeStrength, preset.flakeScale, preset.flakeSparkle, preset.orangePeel) },
    uOpticsParams: { value: new THREE.Vector4(preset.flopDarken, preset.pearlStrength, 1.0, 0.0) },
    uWet: wetUniform,
    uRain: rainUniform,
    uSpeed: speedUniform,
    uWaterMotion: waterMotionUniform,
    uQuality: qualityUniform,
    uDrl: { value: 2.8 },
    uHeadlight: { value: baseNight > 0.3 ? 8.5 : 1.6 },
    uTail: { value: baseNight > 0.3 ? 4.4 : 2.2 },
    uBrake: { value: 0.0 },
    uRainLight: { value: 0.0 },
    uBarColL: { value: new THREE.Vector3(0, 0, 0) },
    uBarColR: { value: new THREE.Vector3(0, 0, 0) },
    uBarColC: { value: new THREE.Vector3(0, 0, 0) },
    uBarPlate: { value: 1.4 },
  };

  const wheelUniforms = {
    uTyreNormal: { value: tyreNormTex },
    uRimNormal: { value: rimNormTex },
    uWet: wetUniform,
    uBrakeHeat: brakeHeatUniform,
  };

  const bodyMat = createSafetyCarBodyMaterial(liveryTex, lookMaps, bodyUniforms);
  const wheelMat = createSafetyCarWheelMaterial(wheelUniforms);

  // Load multi-LOD meshopt GLB via shared loader (fallback cleanly only if unavailable)
  let geoms = null;
  let glbLoaded = false;
  try {
    if (typeof fetch !== 'undefined') {
      const gltf = await loadGLB(SAFETYCAR_GLB_URL, { renderer, cache: true, label: 'safetycar' });
      const found = {};
      if (gltf && gltf.scene) {
        gltf.scene.traverse((o) => {
          if (o.isMesh && o.geometry && o.name) {
            found[o.name] = ensureGeometryColor4(o.geometry);
          }
        });
      }
      if (found.SC_Body_LOD0 && found.SC_Wheel_LOD0 && found.SC_Body_LOD1 && found.SC_Wheel_LOD1 && found.SC_Merged_LOD2) {
        geoms = {
          body0: found.SC_Body_LOD0,
          wheel0: found.SC_Wheel_LOD0,
          body1: found.SC_Body_LOD1,
          wheel1: found.SC_Wheel_LOD1,
          merged2: found.SC_Merged_LOD2,
        };
        glbLoaded = true;
      }
    }
  } catch (err) {
    console.warn('[safetycar] GLB load failed, using fallback geometry:', err && err.message ? err.message : err);
  }
  if (!geoms) {
    geoms = buildFallbackGeometries();
  }

  // Assemble 3 LOD groups under root (2 draw calls LOD0, 2 draw calls LOD1, 1 draw call LOD2)
  const group = new THREE.Group();
  group.name = 'safety-car';
  group.rotation.order = 'YXZ';

  const lod0 = new THREE.Group(); lod0.name = 'SC_LOD0';
  const lod1 = new THREE.Group(); lod1.name = 'SC_LOD1';
  const lod2 = new THREE.Group(); lod2.name = 'SC_LOD2';

  const bodyMesh0 = new THREE.Mesh(geoms.body0, bodyMat);
  bodyMesh0.name = 'SC_Body_LOD0';
  const wheelInst0 = new THREE.InstancedMesh(geoms.wheel0, wheelMat, 4);
  wheelInst0.name = 'SC_Wheels_LOD0';
  wheelInst0.frustumCulled = false;
  lod0.add(bodyMesh0, wheelInst0);

  const bodyMesh1 = new THREE.Mesh(geoms.body1, bodyMat);
  bodyMesh1.name = 'SC_Body_LOD1';
  const wheelInst1 = new THREE.InstancedMesh(geoms.wheel1, wheelMat, 4);
  wheelInst1.name = 'SC_Wheels_LOD1';
  wheelInst1.frustumCulled = false;
  lod1.add(bodyMesh1, wheelInst1);

  const mergedMesh2 = new THREE.Mesh(geoms.merged2, bodyMat);
  mergedMesh2.name = 'SC_Merged_LOD2';
  lod2.add(mergedMesh2);

  const beams = createHeadlightBeamsMesh();
  group.add(lod0, lod1, lod2, beams.mesh);

  // Configure initial shadows & wheel matrices
  const wPos = new THREE.Vector3();
  const wScale = new THREE.Vector3(1, 1, 1);
  const wMat = new THREE.Matrix4();
  const qSteer = new THREE.Quaternion();
  const qSpin = new THREE.Quaternion();
  const qFlip = new THREE.Quaternion();
  const qFinal = new THREE.Quaternion();
  const AXIS_X = new THREE.Vector3(1, 0, 0);
  const AXIS_Y = new THREE.Vector3(0, 1, 0);
  const qFlipRight = new THREE.Quaternion().setFromAxisAngle(AXIS_Y, Math.PI);
  const qIdentity = new THREE.Quaternion();

  function syncWheelInstances(instMesh, spinAngle, steerAngle) {
    qSpin.setFromAxisAngle(AXIS_X, spinAngle);
    for (let i = 0; i < 4; i++) {
      const slot = WHEEL_SLOTS[i];
      wPos.set(slot.x, slot.y, slot.z);
      qFlip.copy(slot.side < 0 ? qFlipRight : qIdentity);
      if (slot.front) {
        qSteer.setFromAxisAngle(AXIS_Y, steerAngle);
        qFinal.copy(qSteer).multiply(qSpin).multiply(qFlip);
      } else {
        qFinal.copy(qSpin).multiply(qFlip);
      }
      wMat.compose(wPos, qFinal, wScale);
      instMesh.setMatrixAt(i, wMat);
    }
    instMesh.instanceMatrix.needsUpdate = true;
  }
  syncWheelInstances(wheelInst0, 0, 0);
  syncWheelInstances(wheelInst1, 0, 0);

  let activeLod = 0;
  let forcedLod = -1;
  function applyLod(lvl) {
    activeLod = lvl === 0 || lvl === 1 || lvl === 2 ? lvl : 0;
    lod0.visible = activeLod === 0;
    lod1.visible = activeLod === 1;
    lod2.visible = activeLod === 2;
  }
  applyLod(0);

  function applyQualityFlags(q) {
    curQuality = q === 'low' || q === 'med' || q === 'high' || q === 'ultra' ? q : 'high';
    qualityUniform.value = curQuality === 'low' ? 0 : curQuality === 'med' ? 1 : 2;
    const cast = !ctx.isNight && curQuality !== 'low';
    bodyMesh0.castShadow = cast;
    bodyMesh0.receiveShadow = true;
    wheelInst0.castShadow = cast;
    wheelInst0.receiveShadow = true;
    bodyMesh1.castShadow = cast && curQuality !== 'med';
    bodyMesh1.receiveShadow = true;
    wheelInst1.castShadow = false;
    wheelInst1.receiveShadow = true;
    mergedMesh2.castShadow = false;
    mergedMesh2.receiveShadow = true;
  }
  applyQualityFlags(curQuality);

  // Hidden until snapshot.sc.out is true; added to scene now so warmupSession compiles every LOD & shader
  group.visible = false;
  if (scene) scene.add(group);

  // Dedicated lightweight wet-weather spray plume for the safety car (shares mist atlas; 0 draws when dry/hidden)
  const sprayProxy = {
    x: 0, y: 0, z: 0, h: 0, v: 0,
    hidden: true, out: false, inPit: false, isPlayer: false,
  };
  const findSprayFlowAttr = (startIdx) => {
    if (!scene || !scene.children) return null;
    for (let i = scene.children.length - 1; i >= Math.max(0, startIdx); i--) {
      const ch = scene.children[i];
      const attr = ch && ch.geometry && ch.geometry.getAttribute && ch.geometry.getAttribute('aFlow');
      if (attr) return attr;
    }
    return null;
  };
  const childrenBeforeSpray = scene ? scene.children.length : 0;
  const spray = (scene && path)
    ? createSpray({ scene, path, cars: [sprayProxy], quality: 'low', night: !!ctx.isNight })
    : null;
  let sprayFlowAttr = spray ? findSprayFlowAttr(childrenBeforeSpray) : null;

  // Snapshot-driven motion, lightbar, brake & wetness state
  const st = {
    s: 0, d: 0, v: 0, h: 0, x: 0, y: 0, z: 0,
    init: false,
    clock: 0,
    simClock: 0,
    yaw: 0,
    steer: 0,
    wheelSpin: 0,
    lightMode: 'off',
    brakeLevel: 0,
    lod: 0,
    nightLevel: baseNight,
  };
  const brakeState = createBrakeState();
  const waterState = createCarWaterBeadsState();
  const A = {};
  const camTmp = new THREE.Vector3();

  function update(dt, snapshot, o = {}) {
    const sc = snapshot && snapshot.sc;
    const show = !!(sc && sc.type === 'sc' && sc.out);
    if (!show) {
      group.visible = false;
      beams.mesh.visible = false;
      st.init = false;
      st.lightMode = 'off';
      st.brakeLevel = 0;
      sprayProxy.hidden = true;
      sprayProxy.v = 0;
      if (spray) spray.setEnabled(false);
      stepBrakeLightState(brakeState, null, 0, o);
      return;
    }

    const paused = !!o.paused;
    const speed = clamp(Number.isFinite(o.speed) ? o.speed : 1, 0, 16);
    const rawDt = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.1);
    const dts = paused ? 0 : rawDt * speed;
    const cam = o.camera || camera;

    // 1. Track-spline placement & smooth velocity/lateral tracking (stable at 16x and frozen on pause)
    if (!st.init) {
      st.s = sc.s || 0;
      st.d = sc.d || 0;
      st.v = sc.v || 0;
      st.yaw = 0;
      st.steer = 0;
      st.init = true;
    }
    if (!paused) {
      const vTarget = Number.isFinite(sc.v) ? sc.v : 0;
      st.v += (vTarget - st.v) * Math.min(1, rawDt * 8);
    }
    if (dts > 0 && path) {
      st.s += st.v * dts;
      const err = path.delta(path.wrap(st.s), path.wrap(sc.s || 0));
      if (Math.abs(err) > 40) st.s = sc.s || 0;
      else st.s += err * (1 - Math.exp(-6 * rawDt));
      st.s = path.wrap(st.s);
      const d0 = st.d;
      const dAlpha = 1 - Math.exp(-5 * Math.min(dts, 0.25));
      st.d += ((sc.d || 0) - st.d) * dAlpha;
      const dLatRate = (st.d - d0) / Math.max(1e-4, dts);
      const yawTarget = clamp(Math.atan2(dLatRate, Math.max(st.v, 4)), -0.38, 0.38);
      st.yaw += (yawTarget - st.yaw) * Math.min(1, Math.min(dts, 0.25) * 8);
      st.wheelSpin += (st.v * dts) / SC_TYRE_RADIUS;
      st.simClock += Math.min(dts, 0.25);
    }

    const a = path ? path.at(st.s, A) : { x: 0, y: 0, z: 0, nx: 1, nz: 0, h: 0, slope: 0, k: 0 };
    st.x = a.x + a.nx * st.d;
    st.y = a.y;
    st.z = a.z + a.nz * st.d;
    st.h = a.h + st.yaw;

    group.visible = true;
    group.position.set(st.x, st.y, st.z);
    group.rotation.set(-Math.atan(a.slope || 0), st.h, 0);

    // Smooth front-wheel Ackermann steering from track curvature + lateral yaw
    if (!paused) {
      const kCurv = Number.isFinite(a.k) ? a.k : 0;
      const steerTarget = clamp(Math.atan(SC_WHEELBASE * kCurv) + st.yaw * 0.55, -0.35, 0.35);
      st.steer += (steerTarget - st.steer) * Math.min(1, rawDt * 12);
    }

    // 2. Camera-distance 3-LOD selection with hysteresis
    if (forcedLod >= 0) {
      applyLod(forcedLod);
    } else if (cam) {
      cam.getWorldPosition(camTmp);
      const dist = camTmp.distanceTo(group.position);
      const nextLod = selectSafetyCarLod(activeLod, dist, cam.fov || 46, curQuality);
      if (nextLod !== activeLod) applyLod(nextLod);
    }
    st.lod = activeLod;

    // Spin & steer instanced wheels only for the currently active wheel LOD
    if (activeLod === 0) syncWheelInstances(wheelInst0, st.wheelSpin, st.steer);
    else if (activeLod === 1) syncWheelInstances(wheelInst1, st.wheelSpin, st.steer);

    // 3. Weather wetness, water beads & rain spray (reads snapshot.weather + ctx.weatherState fallback)
    const sw = snapshot && snapshot.weather;
    const cw = ctx.weatherState;
    const rainNow = clamp(
      sw && Number.isFinite(sw.rain) ? sw.rain : (cw && Number.isFinite(cw.rain) ? cw.rain : 0),
      0, 1
    );
    const wetNow = clamp(
      sw && Number.isFinite(sw.wetness) ? sw.wetness
        : (sw && Number.isFinite(sw.wet) ? sw.wet : (cw && Number.isFinite(cw.wet) ? cw.wet : 0)),
      0, 1
    );
    const lineNow = clamp(
      sw && Number.isFinite(sw.line) ? sw.line : (cw && Number.isFinite(cw.line) ? cw.line : wetNow * 0.85),
      0, 1
    );

    stepCarWaterBeadsState(waterState, {
      dt: rawDt,
      speed,
      paused,
      rain: rainNow,
      signedSpeed: st.v,
    });
    wetUniform.value = Math.max(wetNow, rainNow * 0.72);
    rainUniform.value = rainNow;
    speedUniform.value = waterState.absSpeed;
    waterMotionUniform.value.set(
      waterState.gravPhase,
      waterState.aeroPhase,
      waterState.rollClock,
      waterState.flowDir
    );

    // 4. Night / storm illumination level + headlights + forward road beams
    const snapNight = snapshot && Number.isFinite(snapshot.night) ? clamp(snapshot.night, 0, 1) : baseNight;
    const stormHeadlight = sstep(0.22, 0.75, rainNow) * 0.65;
    const nightLevel = Math.max(snapNight, stormHeadlight);
    st.nightLevel = nightLevel;

    // 5. Roof lightbar FIA pattern (bounded real-time flash clock, frozen cleanly on pause)
    if (!paused) st.clock += Math.min(rawDt, 0.05);
    const bar = computeLightbarState(sc, st.clock, snapNight);
    st.lightMode = bar.mode;
    bodyUniforms.uBarColL.value.set(bar.left[0], bar.left[1], bar.left[2]);
    bodyUniforms.uBarColR.value.set(bar.right[0], bar.right[1], bar.right[2]);
    bodyUniforms.uBarColC.value.set(bar.center[0], bar.center[1], bar.center[2]);
    bodyUniforms.uBarPlate.value = bar.plate;

    // 6. Sim-time brake lights + CHMSL + brake-disc thermal glow
    stepBrakeLightState(brakeState, sc, rawDt, { speed, paused, snapT: snapshot && snapshot.t });
    st.brakeLevel = brakeState.level;
    brakeHeatUniform.value = brakeState.heat;

    // 7. Headlights, DRL, tail blade & FIA 4 Hz pulsing rear rain light
    bodyUniforms.uDrl.value = 2.8 + 1.8 * nightLevel;
    bodyUniforms.uHeadlight.value = 1.6 + 8.4 * nightLevel;
    bodyUniforms.uTail.value = 1.9 + 1.9 * nightLevel;
    bodyUniforms.uBrake.value = brakeState.level * (5.6 + 2.8 * nightLevel);

    const rainLightActive = wetNow > 0.14 || rainNow > 0.10;
    const rainPulse = rainLightActive ? ((((st.clock * 4.0) % 1.0) < 0.5) ? 1.0 : 0.18) : 0.0;
    bodyUniforms.uRainLight.value = rainPulse * (3.6 + 1.8 * nightLevel);

    const beamStrength = Math.max(snapNight, sstep(0.30, 0.85, rainNow) * 0.45);
    if (beamStrength > 0.08 && activeLod <= 1) {
      beams.mesh.visible = true;
      beams.mat.uniforms.uIntensity.value = beamStrength;
      beams.mat.uniforms.uWetBoost.value = wetUniform.value;
    } else {
      beams.mesh.visible = false;
    }

    // 8. Wet-weather volumetric spray plume off rear tyres & diffuser
    if (spray) {
      const wantSpray = (wetNow > 0.06 || lineNow > 0.06 || rainNow > 0.06) && st.v > 8.5;
      sprayProxy.hidden = !wantSpray;
      sprayProxy.x = st.x;
      sprayProxy.y = st.y;
      sprayProxy.z = st.z;
      sprayProxy.h = st.h;
      sprayProxy.v = st.v;
      spray.setEnabled(wantSpray);
      if (wantSpray && cam) {
        spray.update(rawDt, {
          wet: wetNow,
          line: lineNow,
          rain: rainNow,
          camera: cam,
          speed,
          paused,
          cut: !!o.cut,
          carsList: [sprayProxy],
        });
        if (sprayFlowAttr && sprayFlowAttr.array) {
          // Clamp tail/rain-light emissive contribution into the safety car's spray so the plume
          // body stays grey-white like the F1 cars' spray, with only a subtle hint of red near the lamps.
          const arr = sprayFlowAttr.array;
          const stats = spray.stats ? spray.stats() : null;
          const cnt = Math.min(sprayFlowAttr.count || 0, (stats && stats.particles) || 0);
          for (let k = 0; k < cnt; k++) {
            const idx = k * 4 + 1;
            const g0 = arr[idx];
            if (g0 > 0) {
              const gNorm = clamp(g0 / 1.18, 0, 1);
              arr[idx] = Math.min(0.18, gNorm * gNorm * 0.20);
            }
          }
          sprayFlowAttr.needsUpdate = true;
        }
      }
    }
  }

  function setQuality(q) {
    applyQualityFlags(q);
    if (spray) {
      const prevLen = scene ? scene.children.length : 0;
      spray.setQuality(curQuality === 'low' ? 'low' : 'med');
      const nextAttr = findSprayFlowAttr(Math.max(0, prevLen - 1));
      if (nextAttr) sprayFlowAttr = nextAttr;
    }
  }

  function setLOD(lvl) {
    forcedLod = (lvl === 0 || lvl === 1 || lvl === 2) ? lvl : -1;
    if (forcedLod >= 0) applyLod(forcedLod);
  }

  function getStats() {
    const drawCalls = !group.visible ? 0 : (activeLod === 2 ? 1 : 2) + (beams.mesh.visible ? 1 : 0);
    return {
      glbLoaded,
      visible: group.visible,
      lod: activeLod,
      drawCalls,
      beamsVisible: beams.mesh.visible,
      lightMode: st.lightMode,
      brakeLevel: Number(st.brakeLevel.toFixed(3)),
      wet: Number(wetUniform.value.toFixed(3)),
      rain: Number(rainUniform.value.toFixed(3)),
      nightLevel: Number(st.nightLevel.toFixed(3)),
      spray: spray ? spray.stats() : null,
      quality: curQuality,
    };
  }

  function dispose() {
    if (scene) scene.remove(group);
    if (spray) spray.dispose();
    if (!glbLoaded) {
      for (const g of Object.values(geoms)) {
        if (g && typeof g.dispose === 'function') g.dispose();
      }
    }
    beams.geom.dispose();
    beams.mat.dispose();
    bodyMat.dispose();
    wheelMat.dispose();
    for (const t of ownedTextures) {
      if (t && typeof t.dispose === 'function') t.dispose();
    }
  }

  const api = {
    update,
    get group() { return group; },
    state: st,
    setQuality,
    setLOD,
    getStats,
    dispose,
  };
  group.userData.safetyCar = api;
  return api;
}

export default { createSafetyCar };
