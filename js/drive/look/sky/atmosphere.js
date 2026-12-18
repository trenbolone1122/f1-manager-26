// Physical spherical-shell atmosphere model shared by CPU lighting derivation and GPU shaders.
// Precomputes optical-depth transmittance (256x64) and isotropic multiple-scattering (32x32) LUTs
// once on load, plus matching CPU sky-radiance integration for calibrated sun/ambient/fog values.
// Internal distances are in kilometres to preserve float32 precision against Earth radius.

export const ATMOSPHERE = Object.freeze({
  groundRadius: 6360,
  topRadius: 6460,
  rayleigh: Object.freeze([5.802e-3, 13.558e-3, 33.1e-3]),   // scattering coeff per km at sea level
  rayleighScaleHeight: 8.0,
  mieScattering: 1.15e-2,                                     // clean continental racing-day air aloft
  mieAbsorption: 0.58e-2,
  mieScaleHeight: 1.2,
  mieG: 0.80,
  ozone: Object.freeze([2.4e-3, 2.8e-3, 0.10e-3]),           // Chappuis absorption band (keeps twilight blue)
  ozoneCentre: 25.0,
  ozoneHalfWidth: 15.0,
  groundAlbedo: 0.15,
  observerAltitude: 0.06,                                     // km above sea level
  sunIrradiance: Object.freeze([11.4, 11.5, 11.7]),           // linear HDR scene-scale top-of-atmosphere solar flux
  skyGain: 1.25,                                              // base artistic gain on scattered sky radiance
  skyChroma: 1.24,                                            // chroma lift about luminance for rich daytime azure
  sunAngularRadius: 0.34 * Math.PI / 180,                     // slightly bold readable disc; bloom builds aureole
  moonAngularRadius: 0.46 * Math.PI / 180,
});

export const TRANSMITTANCE_SIZE = Object.freeze([256, 64]);
export const MULTISCATTER_SIZE = Object.freeze([32, 32]);

const A = ATMOSPHERE;
const RG = A.groundRadius;
const RT = A.topRadius;
const RG2 = RG * RG;
const RT2 = RT * RT;
const H_ATM = Math.sqrt(RT2 - RG2);
const BR = A.rayleigh;
const BO = A.ozone;
const BMS = A.mieScattering;
const BME = A.mieScattering + A.mieAbsorption;

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

export function distanceToTop(r, mu) {
  const disc = r * r * (mu * mu - 1) + RT2;
  return Math.max(0, -r * mu + Math.sqrt(Math.max(disc, 0)));
}

export function horizonCos(r) {
  return -Math.sqrt(Math.max(0, 1 - RG2 / (r * r)));
}

// Smooth planetary shadow transition across geometric horizon (~0.7 deg ramp removes banding).
export function planetShadow(r, mu) {
  const t = clamp01((mu - horizonCos(r) + 0.006) / 0.012);
  return t * t * (3 - 2 * t);
}

function rayleighDensity(h) {
  return Math.exp(-Math.max(h, 0) / A.rayleighScaleHeight);
}

function mieDensity(h) {
  return Math.exp(-Math.max(h, 0) / A.mieScaleHeight);
}

function ozoneDensity(h) {
  return Math.max(0, 1 - Math.abs(h - A.ozoneCentre) / A.ozoneHalfWidth);
}

export function transmittanceUv(r, mu, out) {
  const rho = Math.sqrt(Math.max(0, r * r - RG2));
  const d = distanceToTop(r, mu);
  const dMin = RT - r;
  const dMax = rho + H_ATM;
  out[0] = clamp01((d - dMin) / Math.max(dMax - dMin, 1e-6));
  out[1] = clamp01(rho / H_ATM);
  return out;
}

export function buildTransmittanceLut() {
  const [W, Ht] = TRANSMITTANCE_SIZE;
  const data = new Float32Array(W * Ht * 4);
  const STEPS = 40;
  for (let j = 0; j < Ht; j++) {
    const rho = H_ATM * (j + 0.5) / Ht;
    const r = Math.sqrt(rho * rho + RG2);
    const dMin = RT - r;
    const dMax = rho + H_ATM;
    for (let i = 0; i < W; i++) {
      const d = dMin + (dMax - dMin) * (i + 0.5) / W;
      const mu = d < 1e-6
        ? 1
        : Math.max(-1, Math.min(1, (H_ATM * H_ATM - rho * rho - d * d) / (2 * r * d)));
      let oR = 0;
      let oM = 0;
      let oO = 0;
      const dt = d / STEPS;
      for (let s = 0; s < STEPS; s++) {
        const t = (s + 0.5) * dt;
        const h = Math.sqrt(r * r + t * t + 2 * r * mu * t) - RG;
        oR += rayleighDensity(h);
        oM += mieDensity(h);
        oO += ozoneDensity(h);
      }
      oR *= dt;
      oM *= dt;
      oO *= dt;
      const o = (j * W + i) * 4;
      data[o] = Math.exp(-(BR[0] * oR + BME * oM + BO[0] * oO));
      data[o + 1] = Math.exp(-(BR[1] * oR + BME * oM + BO[1] * oO));
      data[o + 2] = Math.exp(-(BR[2] * oR + BME * oM + BO[2] * oO));
      data[o + 3] = 1;
    }
  }
  return { data, width: W, height: Ht };
}

export function sampleLut(lut, u, v, out) {
  const W = lut.width;
  const Ht = lut.height;
  const d = lut.data;
  const x = Math.min(Math.max(u * W - 0.5, 0), W - 1);
  const y = Math.min(Math.max(v * Ht - 0.5, 0), Ht - 1);
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(x0 + 1, W - 1);
  const y1 = Math.min(y0 + 1, Ht - 1);
  const fx = x - x0;
  const fy = y - y0;
  const a = (y0 * W + x0) * 4;
  const b = (y0 * W + x1) * 4;
  const c = (y1 * W + x0) * 4;
  const e = (y1 * W + x1) * 4;
  for (let k = 0; k < 3; k++) {
    out[k] = (d[a + k] * (1 - fx) + d[b + k] * fx) * (1 - fy) +
             (d[c + k] * (1 - fx) + d[e + k] * fx) * fy;
  }
  return out;
}

const uvScratch = [0, 0];

export function transmittanceToLight(lut, r, mu, out) {
  transmittanceUv(r, mu, uvScratch);
  sampleLut(lut, uvScratch[0], uvScratch[1], out);
  const s = planetShadow(r, mu);
  out[0] *= s;
  out[1] *= s;
  out[2] *= s;
  return out;
}

export function multiScatterUv(h, mu, out) {
  out[0] = clamp01(mu * 0.5 + 0.5);
  out[1] = clamp01(Math.sqrt(Math.max(h, 0) / (RT - RG)));
  return out;
}

// Geometric series approximation of isotropic higher-order atmospheric scattering.
export function buildMultiScatterLut(transmittance) {
  const [W, Ht] = MULTISCATTER_SIZE;
  const data = new Float32Array(W * Ht * 4);
  const DIRS = 6;
  const STEPS = 16;
  const T = [0, 0, 0];
  const sunT = [0, 0, 0];
  const L2 = [0, 0, 0];
  const F = [0, 0, 0];

  for (let j = 0; j < Ht; j++) {
    const fv = (j + 0.5) / Ht;
    const h = fv * fv * (RT - RG);
    const r = RG + Math.max(h, 0.001);
    for (let i = 0; i < W; i++) {
      const muS = ((i + 0.5) / W) * 2 - 1;
      const sx = Math.sqrt(Math.max(0, 1 - muS * muS));
      const sy = muS;
      L2[0] = L2[1] = L2[2] = 0;
      F[0] = F[1] = F[2] = 0;

      for (let a = 0; a < DIRS; a++) {
        for (let b = 0; b < DIRS; b++) {
          const cosT = 1 - (2 * (a + 0.5)) / DIRS;
          const sinT = Math.sqrt(1 - cosT * cosT);
          const phi = (2 * Math.PI * (b + 0.5)) / DIRS;
          const dx = sinT * Math.cos(phi);
          const dy = cosT;
          const dz = sinT * Math.sin(phi);
          const disc = r * r * (dy * dy - 1) + RG2;
          const hitsGround = dy < 0 && disc >= 0;
          const tMax = hitsGround ? Math.max(0, -r * dy - Math.sqrt(disc)) : distanceToTop(r, dy);
          const dt = tMax / STEPS;
          T[0] = T[1] = T[2] = 1;

          for (let s = 0; s < STEPS; s++) {
            const t = (s + 0.5) * dt;
            const px = dx * t;
            const py = r + dy * t;
            const pz = dz * t;
            const pr = Math.sqrt(px * px + py * py + pz * pz);
            const ph = pr - RG;
            const dR = rayleighDensity(ph);
            const dM = mieDensity(ph);
            const dO = ozoneDensity(ph);
            transmittanceToLight(transmittance, pr, (px * sx + py * sy) / pr, sunT);
            for (let k = 0; k < 3; k++) {
              const sca = BR[k] * dR + BMS * dM;
              const ext = BR[k] * dR + BME * dM + BO[k] * dO;
              const seg = Math.exp(-ext * dt);
              const w = (T[k] * (1 - seg)) / Math.max(ext, 1e-9);
              L2[k] += (w * sca * sunT[k]) / (4 * Math.PI);
              F[k] += w * sca;
              T[k] *= seg;
            }
          }
          if (hitsGround) {
            const gx = dx * tMax;
            const gy = r + dy * tMax;
            const gz = dz * tMax;
            const gr = Math.sqrt(gx * gx + gy * gy + gz * gz);
            const muG = (gx * sx + gy * sy) / gr;
            transmittanceToLight(transmittance, gr, muG, sunT);
            for (let k = 0; k < 3; k++) {
              L2[k] += (T[k] * sunT[k] * Math.max(muG, 0) * A.groundAlbedo) / Math.PI;
            }
          }
        }
      }
      const o = (j * W + i) * 4;
      const invN = 1 / (DIRS * DIRS);
      for (let k = 0; k < 3; k++) {
        data[o + k] = (L2[k] * invN) / (1 - Math.min(F[k] * invN, 0.98));
      }
      data[o + 3] = 1;
    }
  }
  return { data, width: W, height: Ht };
}

let cachedLuts = null;

export function atmosphereLuts() {
  if (!cachedLuts) {
    const transmittance = buildTransmittanceLut();
    const multiScatter = buildMultiScatterLut(transmittance);
    cachedLuts = { transmittance, multiScatter };
  }
  return cachedLuts;
}

export function gradeSky(c, chroma = A.skyChroma) {
  const l = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  for (let k = 0; k < 3; k++) {
    c[k] = Math.max(l + (c[k] - l) * chroma, 0);
  }
  return c;
}

export const rayleighPhase = (c) => (3 / (16 * Math.PI)) * (1 + c * c);

// Cornette-Shanks phase function for atmospheric aerosols.
export function miePhase(c, g = A.mieG) {
  const g2 = g * g;
  return (
    ((3 / (8 * Math.PI)) * (1 - g2) * (1 + c * c)) /
    ((2 + g2) * Math.pow(Math.max(1 + g2 - 2 * g * c, 1e-4), 1.5))
  );
}

// Broad low-sun forward haze lobe (Henyey-Greenstein g = 0.35, scaled for warm golden-hour wrap).
export const HAZE_LOBE = Object.freeze((() => {
  const g = 0.35;
  return { scale: (2.6 * (1 - g * g)) / (4 * Math.PI), offset: 1 + g * g, slope: 2 * g };
})());

export const hazePhase = (c) =>
  HAZE_LOBE.scale / Math.pow(Math.max(HAZE_LOBE.offset - HAZE_LOBE.slope * c, 1e-4), 1.5);

const tScratch = [0, 0, 0];
const msScratch = [0, 0, 0];
const trScratch = [1, 1, 1];

// CPU twin of the GPU sky-view pass. Writes 6 floats to out:
// out[0..2] = Rayleigh + multiple scattering; out[3..5] = Mie scattering without phase function.
export function skyRadiance(luts, vx, vy, vz, lx, ly, lz, out, steps = 32, mieScale = 1.0) {
  const r0 = RG + A.observerAltitude;
  const clampedVy = Math.max(vy, 0);
  const cosVL = vx * lx + vy * ly + vz * lz;
  const pR = rayleighPhase(cosVL);
  const tMax = distanceToTop(r0, clampedVy);
  for (let k = 0; k < 6; k++) out[k] = 0;
  trScratch[0] = trScratch[1] = trScratch[2] = 1;
  let tPrev = 0;

  for (let s = 0; s < steps; s++) {
    const f1 = (s + 1) / steps;
    const tNext = tMax * f1 * f1;
    const dt = tNext - tPrev;
    const t = tPrev + dt * 0.5;
    tPrev = tNext;

    const px = vx * t;
    const py = r0 + clampedVy * t;
    const pz = vz * t;
    const pr = Math.sqrt(px * px + py * py + pz * pz);
    const ph = pr - RG;
    const muL = (px * lx + py * ly + pz * lz) / pr;
    const dR = rayleighDensity(ph);
    const dM = mieDensity(ph) * mieScale;
    const dO = ozoneDensity(ph);
    transmittanceToLight(luts.transmittance, pr, muL, tScratch);
    multiScatterUv(ph, muL, uvScratch);
    sampleLut(luts.multiScatter, uvScratch[0], uvScratch[1], msScratch);

    for (let k = 0; k < 3; k++) {
      const scaR = BR[k] * dR;
      const scaM = BMS * dM;
      const ext = scaR + BME * dM + BO[k] * dO;
      const seg = Math.exp(-ext * dt);
      const w = (trScratch[k] * (1 - seg)) / Math.max(ext, 1e-9);
      out[k] += w * (scaR * pR * tScratch[k] + (scaR + scaM) * msScratch[k]);
      out[k + 3] += w * scaM * tScratch[k];
      trScratch[k] *= seg;
    }
  }
  return out;
}
