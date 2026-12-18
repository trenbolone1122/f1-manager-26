// Weather and time-of-day sky presets, smooth parameter blending, physical sky lighting derivation,
// and deterministic storm lightning synthesis. Pure JavaScript (testable without WebGL).
import { ATMOSPHERE, atmosphereLuts, skyRadiance, transmittanceToLight, miePhase, hazePhase, gradeSky } from './atmosphere.js';

const DEG = Math.PI / 180;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const saturate = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smoothstep = (a, b, x) => {
  const t = saturate((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const mix = (a, b, t) => a + (b - a) * t;
const luma = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

// Azimuth convention (world space, +Y up):
//   0 deg -> +X, 90 deg -> +Z, 180 deg -> -X, 270 deg -> -Z (so dir = (cos(el)*cos(az), sin(el), cos(el)*sin(az))).
export function dirFromAngles(elevDeg, azDeg, out = [0, 1, 0]) {
  const el = elevDeg * DEG;
  const az = azDeg * DEG;
  const ce = Math.cos(el);
  out[0] = ce * Math.cos(az);
  out[1] = Math.sin(el);
  out[2] = ce * Math.sin(az);
  return out;
}

export const SKY_PRESETS = Object.freeze([
  'clear_noon',
  'partly_cloudy',
  'golden_hour',
  'overcast',
  'rain_storm',
  'dusk',
  'night',
]);

// Calibrated preset parameter table.
// Key photometric targets:
//   - clear_noon / partly_cloudy: deep vibrant azure zenith, thin crisp horizon haze,
//     defined 3D sunlit cumulus with darker cool slate bases (~38-42% cover on partly_cloudy),
//     sun-to-sky white-card ratio ~5:1 (partly_cloudy) / ~6:1 (clear_noon) for strong key/shade separation.
//   - golden_hour: warm low sun (8.5 deg), golden-rimmed cumulus, lavender-rose anti-solar belt.
//   - overcast: multi-layered silver-grey cloud deck with dark/bright mottling, diffuse soft light.
//   - rain_storm: heavy low-base slate-teal cumulonimbus deck, moody wet light, internal lightning flashes.
//   - dusk: twilight afterglow (-2.6 deg sun), coral-amber horizon, indigo zenith, underlit clouds, emerging stars.
//   - night: deep navy-black sky, crisp twinkling stars, subtle horizon circuit glow, floodlight probe banks.
export const PRESET_SPECS = Object.freeze({
  clear_noon: Object.freeze({
    name: 'clear_noon',
    label: 'Clear Midday',
    isNight: false,
    nightFactor: 0.0,
    sunElevDeg: 54.0,
    sunAzDeg: 146.0,
    moonElevDeg: -38.0,
    moonAzDeg: 320.0,
    clouds: 0.19,
    cirrus: 0.24,
    overcast: 0.0,
    storm: 0.0,
    rain: 0.0,
    fog: 0.0,
    mieScale: 0.66,
    skyGain: 1.38,
    skyChroma: 1.32,
    sunLightIntensity: 4.7,
    sunColorTint: [1.0, 0.96, 0.90],
    envIntensity: 0.58,
    ambientIntensity: 0.14,
    exposure: 0.96,
    fogDensity: 0.000070,
    fogHeight: 220,
    fogNear: 520,
    fogFar: 7600,
    airFade: 1.25e-5,
    wind: [7.0, 2.5],
    lightningRate: 0.0,
    starStrength: 0.0,
    cityGlow: 0.0,
    floodlightProbe: 0.0,
    groundAlbedo: [0.095, 0.118, 0.078],
    cloudExtinction: 0.021,
    cloudBase: 980,
    cloudTop: 1960,
    cloudSeedOffset: [1200, 800],
  }),
  partly_cloudy: Object.freeze({
    name: 'partly_cloudy',
    label: 'Partly Cloudy Race Day',
    isNight: false,
    nightFactor: 0.0,
    sunElevDeg: 38.0,
    sunAzDeg: 135.0,
    moonElevDeg: -30.0,
    moonAzDeg: 310.0,
    clouds: 0.44,
    cirrus: 0.28,
    overcast: 0.0,
    storm: 0.0,
    rain: 0.0,
    fog: 0.0,
    mieScale: 0.72,
    skyGain: 1.34,
    skyChroma: 1.30,
    sunLightIntensity: 4.8,
    sunColorTint: [1.0, 0.94, 0.86],
    envIntensity: 0.62,
    ambientIntensity: 0.17,
    exposure: 0.97,
    fogDensity: 0.000095,
    fogHeight: 230,
    fogNear: 420,
    fogFar: 6600,
    airFade: 1.45e-5,
    wind: [9.5, 4.0],
    lightningRate: 0.0,
    starStrength: 0.0,
    cityGlow: 0.0,
    floodlightProbe: 0.0,
    groundAlbedo: [0.092, 0.114, 0.076],
    cloudExtinction: 0.022,
    cloudBase: 900,
    cloudTop: 2200,
    cloudSeedOffset: [4900, -2400],
  }),
  golden_hour: Object.freeze({
    name: 'golden_hour',
    label: 'Golden Hour',
    isNight: false,
    nightFactor: 0.0,
    sunElevDeg: 8.5,
    sunAzDeg: 112.0,
    moonElevDeg: 12.0,
    moonAzDeg: 288.0,
    clouds: 0.40,
    cirrus: 0.56,
    overcast: 0.0,
    storm: 0.0,
    rain: 0.0,
    fog: 0.08,
    mieScale: 1.15,
    skyGain: 1.40,
    skyChroma: 1.26,
    sunLightIntensity: 4.6,
    sunColorTint: [1.0, 0.56, 0.26],
    envIntensity: 0.56,
    ambientIntensity: 0.12,
    exposure: 1.00,
    fogDensity: 0.00022,
    fogHeight: 240,
    fogNear: 200,
    fogFar: 3200,
    airFade: 2.1e-5,
    wind: [7.5, 3.0],
    lightningRate: 0.0,
    starStrength: 0.0,
    cityGlow: 0.04,
    floodlightProbe: 0.0,
    groundAlbedo: [0.105, 0.094, 0.068],
    cloudExtinction: 0.022,
    cloudBase: 900,
    cloudTop: 2150,
    cloudSeedOffset: [6100, 2700],
  }),
  overcast: Object.freeze({
    name: 'overcast',
    label: 'Bright Overcast Circuit',
    isNight: false,
    nightFactor: 0.0,
    sunElevDeg: 38.0,
    sunAzDeg: 135.0,
    moonElevDeg: -26.0,
    moonAzDeg: 305.0,
    clouds: 0.88,
    cirrus: 0.18,
    overcast: 0.88,
    storm: 0.0,
    rain: 0.0,
    fog: 0.16,
    mieScale: 1.05,
    skyGain: 0.96,
    skyChroma: 0.82,
    sunLightIntensity: 1.35,
    sunColorTint: [0.95, 0.97, 1.00],
    envIntensity: 0.68,
    ambientIntensity: 0.24,
    exposure: 1.02,
    fogDensity: 0.00024,
    fogHeight: 520,
    fogNear: 120,
    fogFar: 1850,
    airFade: 2.4e-5,
    wind: [11.5, 5.0],
    lightningRate: 0.0,
    starStrength: 0.0,
    cityGlow: 0.0,
    floodlightProbe: 0.0,
    groundAlbedo: [0.11, 0.12, 0.10],
    cloudExtinction: 0.026,
    cloudBase: 700,
    cloudTop: 2200,
    cloudSeedOffset: [-2400, 4100],
  }),
  rain_storm: Object.freeze({
    name: 'rain_storm',
    label: 'Daytime Rain Storm',
    isNight: false,
    nightFactor: 0.0,
    sunElevDeg: 44.0,
    sunAzDeg: 135.0,
    moonElevDeg: -20.0,
    moonAzDeg: 300.0,
    clouds: 0.94,
    cirrus: 0.0,
    overcast: 1.0,
    storm: 1.0,
    rain: 0.92,
    fog: 0.34,
    mieScale: 1.18,
    skyGain: 0.94,
    skyChroma: 0.78,
    sunLightIntensity: 1.15,
    sunColorTint: [0.93, 0.96, 1.00],
    envIntensity: 0.96,
    ambientIntensity: 0.56,
    exposure: 1.12,
    fogDensity: 0.00050,
    fogHeight: 340,
    fogNear: 65,
    fogFar: 820,
    airFade: 2.3e-5,
    wind: [18.0, 9.0],
    lightningRate: 0.85,
    starStrength: 0.0,
    cityGlow: 0.0,
    floodlightProbe: 0.0,
    groundAlbedo: [0.115, 0.125, 0.115],
    cloudExtinction: 0.027,
    cloudBase: 560,
    cloudTop: 3600,
    cloudSeedOffset: [8900, -5200],
  }),
  dusk: Object.freeze({
    name: 'dusk',
    label: 'Floodlit Dusk Twilight',
    isNight: false,
    nightFactor: 0.0,
    sunElevDeg: -1.1,
    sunAzDeg: 112.0,
    moonElevDeg: 24.0,
    moonAzDeg: 282.0,
    clouds: 0.26,
    cirrus: 0.40,
    overcast: 0.0,
    storm: 0.0,
    rain: 0.0,
    fog: 0.08,
    mieScale: 0.88,
    skyGain: 1.48,
    skyChroma: 1.34,
    sunLightIntensity: 1.92,
    sunColorTint: [1.0, 0.89, 0.76],
    envIntensity: 0.60,
    ambientIntensity: 0.24,
    exposure: 1.01,
    fogDensity: 0.00022,
    fogHeight: 230,
    fogNear: 180,
    fogFar: 2800,
    airFade: 2.0e-5,
    wind: [6.0, 2.2],
    lightningRate: 0.0,
    starStrength: 0.38,
    cityGlow: 0.34,
    cityGlowColor: [0.34, 0.21, 0.14],
    cityGlowAzDeg: 112.0,
    cityGlowDirBias: 0.35,
    nightSkyColor: [0.009, 0.017, 0.044],
    nightHorizColor: [0.028, 0.036, 0.068],
    coneStrength: 0.48,
    coneTint: [1.0, 0.94, 0.82],
    floodlightProbe: 1.05,
    groundAlbedo: [0.068, 0.068, 0.074],
    cloudExtinction: 0.017,
    cloudBase: 1050,
    cloudTop: 2150,
    cloudSeedOffset: [-4800, -1600],
  }),
  night: Object.freeze({
    name: 'night',
    label: 'Floodlit Circuit Night',
    isNight: true,
    nightFactor: 1.0,
    sunElevDeg: -24.0,
    sunAzDeg: 100.0,
    moonElevDeg: 12.0,
    moonAzDeg: 252.0,
    clouds: 0.22,
    cirrus: 0.18,
    overcast: 0.0,
    storm: 0.0,
    rain: 0.0,
    fog: 0.05,
    mieScale: 0.88,
    skyGain: 1.0,
    skyChroma: 1.12,
    sunLightIntensity: 1.15,
    sunColorTint: [0.96, 0.96, 1.00],
    envIntensity: 0.54,
    ambientIntensity: 0.15,
    exposure: 1.00,
    fogDensity: 0.00042,
    fogHeight: 175,
    fogNear: 95,
    fogFar: 960,
    airFade: 1.9e-5,
    wind: [5.5, 2.0],
    lightningRate: 0.0,
    starStrength: 1.0,
    cityGlow: 0.34,
    cityGlowColor: [0.24, 0.155, 0.09],
    cityGlowAzDeg: 90.0,
    cityGlowDirBias: 0.25,
    nightSkyColor: [0.0026, 0.0052, 0.016],
    nightHorizColor: [0.010, 0.014, 0.026],
    coneStrength: 0.74,
    coneTint: [1.0, 0.95, 0.86],
    floodlightProbe: 2.15,
    groundAlbedo: [0.022, 0.025, 0.032],
    cloudExtinction: 0.011,
    cloudBase: 1080,
    cloudTop: 2150,
    cloudSeedOffset: [2100, 6200],
  }),
});

// Per-circuit night sky profiles: realistic regional horizon glow, city light-pollution tint,
// star visibility, moon placement, nocturnal cloud cover, and stadium air-cone humidity.
const NIGHT_CIRCUIT_PROFILES = Object.freeze({
  sakhir: Object.freeze({
    cityGlow: 0.34,
    cityGlowColor: [0.25, 0.155, 0.085],
    cityGlowAzDeg: 35.0,
    cityGlowDirBias: 0.36,
    nightSkyColor: [0.0025, 0.0050, 0.0155],
    nightHorizColor: [0.0095, 0.0135, 0.025],
    starStrength: 1.0,
    moonElevDeg: 11.8,
    moonAzDeg: 242.0,
    clouds: 0.14,
    cirrus: 0.14,
    cloudSeedOffset: [2100, 6200],
    coneStrength: 0.72,
    coneTint: [1.0, 0.93, 0.80],
  }),
  lusail: Object.freeze({
    cityGlow: 0.42,
    cityGlowColor: [0.26, 0.17, 0.10],
    cityGlowAzDeg: 165.0,
    cityGlowDirBias: 0.44,
    nightSkyColor: [0.0025, 0.0048, 0.015],
    nightHorizColor: [0.010, 0.014, 0.026],
    starStrength: 0.96,
    moonElevDeg: 11.5,
    moonAzDeg: 208.0,
    clouds: 0.15,
    cirrus: 0.16,
    cloudSeedOffset: [-3400, 5100],
    coneStrength: 0.72,
    coneTint: [1.0, 0.94, 0.82],
  }),
  jeddah: Object.freeze({
    cityGlow: 0.48,
    cityGlowColor: [0.22, 0.17, 0.16],
    cityGlowAzDeg: 95.0,
    cityGlowDirBias: 0.42,
    nightSkyColor: [0.0032, 0.0064, 0.0185],
    nightHorizColor: [0.013, 0.018, 0.033],
    starStrength: 0.86,
    moonElevDeg: 12.8,
    moonAzDeg: 278.0,
    clouds: 0.20,
    cirrus: 0.18,
    cloudSeedOffset: [5800, -2900],
    coneStrength: 0.80,
    coneTint: [0.98, 0.94, 0.86],
  }),
  'marina-bay': Object.freeze({
    cityGlow: 0.68,
    cityGlowColor: [0.27, 0.175, 0.105],
    cityGlowAzDeg: 220.0,
    cityGlowDirBias: 0.28,
    nightSkyColor: [0.0044, 0.0080, 0.021],
    nightHorizColor: [0.018, 0.021, 0.034],
    starStrength: 0.60,
    moonElevDeg: 13.5,
    moonAzDeg: 295.0,
    clouds: 0.24,
    cirrus: 0.16,
    cloudSeedOffset: [-6200, -4100],
    coneStrength: 0.88,
    coneTint: [1.0, 0.95, 0.87],
  }),
  'las-vegas': Object.freeze({
    cityGlow: 0.56,
    cityGlowColor: [0.24, 0.145, 0.12],
    cityGlowAzDeg: 315.0,
    cityGlowDirBias: 0.34,
    nightSkyColor: [0.0026, 0.0048, 0.015],
    nightHorizColor: [0.0135, 0.012, 0.023],
    starStrength: 0.88,
    moonElevDeg: 12.2,
    moonAzDeg: 230.0,
    clouds: 0.16,
    cirrus: 0.15,
    cloudSeedOffset: [7400, 1800],
    coneStrength: 0.78,
    coneTint: [1.0, 0.94, 0.85],
  }),
});

// Regional daytime circuit sky profiles applied on default partly_cloudy race days so every circuit
// has a distinct solar angle, atmospheric clarity, horizon mist, and unique cloud formation.
const DAY_CIRCUIT_PROFILES = Object.freeze({
  'albert-park': Object.freeze({ sunElevDeg: 32.0, sunAzDeg: 218.0, clouds: 0.32, cirrus: 0.36, mieScale: 0.68, skyChroma: 1.32, fogDensity: 0.00010, cloudBase: 920, cloudTop: 2100, wind: [10.5, 3.0], cloudSeedOffset: [1420, -3850] }),
  shanghai: Object.freeze({ sunElevDeg: 41.0, sunAzDeg: 148.0, clouds: 0.38, cirrus: 0.46, mieScale: 1.08, skyChroma: 1.18, fogDensity: 0.00017, cloudBase: 860, cloudTop: 2050, wind: [8.0, 4.5], cloudSeedOffset: [-5120, 2940] }),
  suzuka: Object.freeze({ sunElevDeg: 37.0, sunAzDeg: 168.0, clouds: 0.36, cirrus: 0.34, mieScale: 0.78, skyChroma: 1.28, fogDensity: 0.00011, cloudBase: 880, cloudTop: 2120, wind: [9.0, -3.5], cloudSeedOffset: [2910, 5480] }),
  miami: Object.freeze({ sunElevDeg: 50.0, sunAzDeg: 122.0, clouds: 0.44, cirrus: 0.26, mieScale: 0.88, skyChroma: 1.32, fogDensity: 0.00012, cloudBase: 840, cloudTop: 2420, wind: [11.0, 5.0], cloudSeedOffset: [-8340, -1920] }),
  monaco: Object.freeze({ sunElevDeg: 50.0, sunAzDeg: 156.0, clouds: 0.22, cirrus: 0.26, mieScale: 0.62, skyChroma: 1.34, fogDensity: 0.00009, cloudBase: 980, cloudTop: 2020, wind: [6.5, 2.0], cloudSeedOffset: [4650, 7120] }),
  barcelona: Object.freeze({ sunElevDeg: 51.0, sunAzDeg: 174.0, clouds: 0.20, cirrus: 0.24, mieScale: 0.62, skyChroma: 1.32, fogDensity: 0.00009, cloudBase: 980, cloudTop: 2060, wind: [7.5, -2.5], cloudSeedOffset: [-1960, 8240] }),
  montreal: Object.freeze({ sunElevDeg: 43.0, sunAzDeg: 192.0, clouds: 0.42, cirrus: 0.30, mieScale: 0.72, skyChroma: 1.30, fogDensity: 0.00010, cloudBase: 820, cloudTop: 2150, wind: [10.0, 3.8], cloudSeedOffset: [7210, -4510] }),
  'red-bull-ring': Object.freeze({ sunElevDeg: 45.0, sunAzDeg: 142.0, clouds: 0.46, cirrus: 0.26, mieScale: 0.64, skyChroma: 1.34, fogDensity: 0.00009, cloudBase: 860, cloudTop: 2260, wind: [8.5, 3.2], cloudSeedOffset: [-6420, 6130] }),
  silverstone: Object.freeze({ sunElevDeg: 35.0, sunAzDeg: 196.0, clouds: 0.50, cirrus: 0.32, mieScale: 0.80, skyChroma: 1.24, fogDensity: 0.00012, cloudBase: 720, cloudTop: 1920, wind: [12.0, 4.8], cloudSeedOffset: [-2780, -6140] }),
  spa: Object.freeze({ sunElevDeg: 38.0, sunAzDeg: 135.0, clouds: 0.44, cirrus: 0.28, mieScale: 0.72, skyChroma: 1.30, fogDensity: 0.00010, cloudBase: 900, cloudTop: 2200, wind: [9.5, 4.0], cloudSeedOffset: [4900, -2400] }),
  hungaroring: Object.freeze({ sunElevDeg: 52.0, sunAzDeg: 164.0, clouds: 0.24, cirrus: 0.20, mieScale: 0.74, skyChroma: 1.28, fogDensity: 0.00011, cloudBase: 960, cloudTop: 2080, wind: [6.5, 2.8], cloudSeedOffset: [5340, 3190] }),
  zandvoort: Object.freeze({ sunElevDeg: 36.0, sunAzDeg: 208.0, clouds: 0.48, cirrus: 0.36, mieScale: 0.82, skyChroma: 1.26, fogDensity: 0.00013, cloudBase: 740, cloudTop: 1980, wind: [13.5, 4.2], cloudSeedOffset: [-4120, -7830] }),
  monza: Object.freeze({ sunElevDeg: 49.0, sunAzDeg: 162.0, clouds: 0.24, cirrus: 0.22, mieScale: 0.58, skyChroma: 1.34, fogDensity: 0.000085, cloudBase: 980, cloudTop: 2040, wind: [7.0, 2.2], cloudSeedOffset: [6340, 1720] }),
  madring: Object.freeze({ sunElevDeg: 50.0, sunAzDeg: 184.0, clouds: 0.21, cirrus: 0.28, mieScale: 0.66, skyChroma: 1.31, fogDensity: 0.000095, cloudBase: 1020, cloudTop: 2120, wind: [7.2, -3.0], cloudSeedOffset: [-9120, 1480] }),
  baku: Object.freeze({ sunElevDeg: 44.0, sunAzDeg: 128.0, clouds: 0.26, cirrus: 0.38, mieScale: 0.78, skyChroma: 1.28, fogDensity: 0.00012, cloudBase: 940, cloudTop: 2080, wind: [12.5, -4.5], cloudSeedOffset: [3180, -8640] }),
  sepang: Object.freeze({ sunElevDeg: 48.0, sunAzDeg: 112.0, clouds: 0.48, cirrus: 0.30, mieScale: 0.96, skyChroma: 1.24, fogDensity: 0.00015, cloudBase: 820, cloudTop: 2520, wind: [8.0, 5.5], cloudSeedOffset: [-3610, 9120] }),
  cota: Object.freeze({ sunElevDeg: 47.0, sunAzDeg: 205.0, clouds: 0.22, cirrus: 0.38, mieScale: 0.64, skyChroma: 1.32, fogDensity: 0.000095, cloudBase: 980, cloudTop: 2140, wind: [9.0, -3.2], cloudSeedOffset: [8410, -1290] }),
  'mexico-city': Object.freeze({ sunElevDeg: 54.0, sunAzDeg: 185.0, clouds: 0.28, cirrus: 0.26, mieScale: 0.50, skyChroma: 1.38, fogDensity: 0.00008, cloudBase: 1020, cloudTop: 2260, wind: [7.5, 2.4], cloudSeedOffset: [3920, 7610] }),
  interlagos: Object.freeze({ sunElevDeg: 44.0, sunAzDeg: 58.0, clouds: 0.48, cirrus: 0.28, mieScale: 0.86, skyChroma: 1.26, fogDensity: 0.00013, cloudBase: 820, cloudTop: 2320, wind: [10.0, -4.2], cloudSeedOffset: [-7450, 4380] }),
});

const DEFAULT_CITY_GLOW_COLOR = Object.freeze([0.24, 0.155, 0.09]);
const DEFAULT_NIGHT_SKY_COLOR = Object.freeze([0.0026, 0.0052, 0.016]);
const DEFAULT_NIGHT_HORIZ_COLOR = Object.freeze([0.010, 0.014, 0.026]);
const DEFAULT_CONE_TINT = Object.freeze([1.0, 0.94, 0.84]);

export function resolvePresetSpec(name, circuitId, out = createBlendedSpec()) {
  const key = normalizePresetName(name);
  const base = PRESET_SPECS[key];
  blendSpecs(base, base, 1, out);
  if (!circuitId) return out;
  if (key === 'night') {
    const prof = NIGHT_CIRCUIT_PROFILES[circuitId];
    if (prof) {
      out.cityGlow = prof.cityGlow;
      out.cityGlowColor[0] = prof.cityGlowColor[0];
      out.cityGlowColor[1] = prof.cityGlowColor[1];
      out.cityGlowColor[2] = prof.cityGlowColor[2];
      out.cityGlowAzDeg = prof.cityGlowAzDeg;
      out.cityGlowDirBias = prof.cityGlowDirBias;
      out.nightSkyColor[0] = prof.nightSkyColor[0];
      out.nightSkyColor[1] = prof.nightSkyColor[1];
      out.nightSkyColor[2] = prof.nightSkyColor[2];
      out.nightHorizColor[0] = prof.nightHorizColor[0];
      out.nightHorizColor[1] = prof.nightHorizColor[1];
      out.nightHorizColor[2] = prof.nightHorizColor[2];
      out.starStrength = prof.starStrength;
      out.moonElevDeg = prof.moonElevDeg;
      out.moonAzDeg = prof.moonAzDeg;
      out.clouds = prof.clouds;
      out.cirrus = prof.cirrus;
      out.cloudSeedOffset[0] = prof.cloudSeedOffset[0];
      out.cloudSeedOffset[1] = prof.cloudSeedOffset[1];
      out.coneStrength = prof.coneStrength;
      out.coneTint[0] = prof.coneTint[0];
      out.coneTint[1] = prof.coneTint[1];
      out.coneTint[2] = prof.coneTint[2];
    }
  } else if (key === 'partly_cloudy') {
    const prof = DAY_CIRCUIT_PROFILES[circuitId];
    if (prof) {
      out.sunElevDeg = prof.sunElevDeg;
      out.sunAzDeg = prof.sunAzDeg;
      out.clouds = prof.clouds;
      out.cirrus = prof.cirrus;
      out.mieScale = prof.mieScale;
      out.skyChroma = prof.skyChroma;
      out.fogDensity = prof.fogDensity;
      out.cloudBase = prof.cloudBase;
      out.cloudTop = prof.cloudTop;
      out.wind[0] = prof.wind[0];
      out.wind[1] = prof.wind[1];
      out.cloudSeedOffset[0] = prof.cloudSeedOffset[0];
      out.cloudSeedOffset[1] = prof.cloudSeedOffset[1];
    }
  } else {
    // Keep distinct cloud seeds per circuit even on explicit clear/overcast/storm/golden_hour/dusk presets
    const prof = DAY_CIRCUIT_PROFILES[circuitId] || NIGHT_CIRCUIT_PROFILES[circuitId];
    if (prof && prof.cloudSeedOffset) {
      out.cloudSeedOffset[0] = prof.cloudSeedOffset[0];
      out.cloudSeedOffset[1] = prof.cloudSeedOffset[1];
    }
  }
  return out;
}

export function normalizePresetName(name) {
  if (typeof name === 'string' && PRESET_SPECS[name]) return name;
  return 'partly_cloudy';
}

export function createBlendedSpec() {
  return {
    name: 'partly_cloudy',
    isNight: false,
    nightFactor: 0.0,
    sunElevDeg: 38,
    sunAzDeg: 135,
    moonElevDeg: -30,
    moonAzDeg: 310,
    clouds: 0.44,
    cirrus: 0.30,
    overcast: 0,
    storm: 0,
    rain: 0,
    fog: 0,
    mieScale: 0.78,
    skyGain: 1.35,
    skyChroma: 1.26,
    sunLightIntensity: 5.0,
    sunColorTint: [1, 0.94, 0.86],
    envIntensity: 0.60,
    ambientIntensity: 0.07,
    exposure: 0.98,
    fogDensity: 0.0001,
    fogHeight: 230,
    fogNear: 420,
    fogFar: 6600,
    airFade: 1.5e-5,
    wind: [9.5, 4.0],
    lightningRate: 0,
    starStrength: 0,
    cityGlow: 0,
    cityGlowColor: [0.26, 0.18, 0.12],
    cityGlowAzDeg: 90.0,
    cityGlowDirBias: 0.25,
    nightSkyColor: [0.0075, 0.0135, 0.032],
    nightHorizColor: [0.022, 0.030, 0.052],
    coneStrength: 0.0,
    coneTint: [1.0, 0.94, 0.84],
    floodlightProbe: 0,
    groundAlbedo: [0.092, 0.114, 0.076],
    cloudExtinction: 0.0135,
    cloudBase: 760,
    cloudTop: 1780,
    cloudSeedOffset: [3400, -1900],
  };
}

function mixAngleDeg(a, b, t) {
  let d = ((b - a + 540) % 360) - 180;
  return a + d * t;
}

export function blendSpecs(a, b, t, out) {
  const s = clamp(t, 0, 1);
  out.name = s < 0.5 ? a.name : b.name;
  out.isNight = s < 0.5 ? a.isNight : b.isNight;
  out.nightFactor = mix(a.nightFactor || 0, b.nightFactor || 0, s);
  out.sunElevDeg = mix(a.sunElevDeg, b.sunElevDeg, s);
  out.sunAzDeg = mixAngleDeg(a.sunAzDeg, b.sunAzDeg, s);
  out.moonElevDeg = mix(a.moonElevDeg, b.moonElevDeg, s);
  out.moonAzDeg = mixAngleDeg(a.moonAzDeg, b.moonAzDeg, s);
  out.clouds = mix(a.clouds, b.clouds, s);
  out.cirrus = mix(a.cirrus, b.cirrus, s);
  out.overcast = mix(a.overcast, b.overcast, s);
  out.storm = mix(a.storm, b.storm, s);
  out.rain = mix(a.rain, b.rain, s);
  out.fog = mix(a.fog, b.fog, s);
  out.mieScale = mix(a.mieScale, b.mieScale, s);
  out.skyGain = mix(a.skyGain, b.skyGain, s);
  out.skyChroma = mix(a.skyChroma, b.skyChroma, s);
  out.sunLightIntensity = mix(a.sunLightIntensity, b.sunLightIntensity, s);
  for (let k = 0; k < 3; k++) {
    out.sunColorTint[k] = mix(a.sunColorTint[k], b.sunColorTint[k], s);
    out.groundAlbedo[k] = mix(a.groundAlbedo[k], b.groundAlbedo[k], s);
  }
  out.envIntensity = mix(a.envIntensity, b.envIntensity, s);
  out.ambientIntensity = mix(a.ambientIntensity, b.ambientIntensity, s);
  out.exposure = mix(a.exposure, b.exposure, s);
  out.fogDensity = mix(a.fogDensity, b.fogDensity, s);
  out.fogHeight = mix(a.fogHeight, b.fogHeight, s);
  out.fogNear = mix(a.fogNear, b.fogNear, s);
  out.fogFar = mix(a.fogFar, b.fogFar, s);
  out.airFade = mix(a.airFade, b.airFade, s);
  out.wind[0] = mix(a.wind[0], b.wind[0], s);
  out.wind[1] = mix(a.wind[1], b.wind[1], s);
  out.lightningRate = mix(a.lightningRate, b.lightningRate, s);
  out.starStrength = mix(a.starStrength, b.starStrength, s);
  out.cityGlow = mix(a.cityGlow, b.cityGlow, s);
  const aGlow = a.cityGlowColor || DEFAULT_CITY_GLOW_COLOR;
  const bGlow = b.cityGlowColor || DEFAULT_CITY_GLOW_COLOR;
  const aNsky = a.nightSkyColor || DEFAULT_NIGHT_SKY_COLOR;
  const bNsky = b.nightSkyColor || DEFAULT_NIGHT_SKY_COLOR;
  const aNhor = a.nightHorizColor || DEFAULT_NIGHT_HORIZ_COLOR;
  const bNhor = b.nightHorizColor || DEFAULT_NIGHT_HORIZ_COLOR;
  const aCone = a.coneTint || DEFAULT_CONE_TINT;
  const bCone = b.coneTint || DEFAULT_CONE_TINT;
  for (let k = 0; k < 3; k++) {
    out.cityGlowColor[k] = mix(aGlow[k], bGlow[k], s);
    out.nightSkyColor[k] = mix(aNsky[k], bNsky[k], s);
    out.nightHorizColor[k] = mix(aNhor[k], bNhor[k], s);
    out.coneTint[k] = mix(aCone[k], bCone[k], s);
  }
  out.cityGlowAzDeg = mixAngleDeg(a.cityGlowAzDeg != null ? a.cityGlowAzDeg : 90.0, b.cityGlowAzDeg != null ? b.cityGlowAzDeg : 90.0, s);
  out.cityGlowDirBias = mix(a.cityGlowDirBias != null ? a.cityGlowDirBias : 0.25, b.cityGlowDirBias != null ? b.cityGlowDirBias : 0.25, s);
  out.coneStrength = mix(a.coneStrength || 0, b.coneStrength || 0, s);
  out.floodlightProbe = mix(a.floodlightProbe, b.floodlightProbe, s);
  out.cloudExtinction = mix(a.cloudExtinction, b.cloudExtinction, s);
  out.cloudBase = mix(a.cloudBase, b.cloudBase, s);
  out.cloudTop = mix(a.cloudTop, b.cloudTop, s);
  out.cloudSeedOffset[0] = mix(a.cloudSeedOffset[0], b.cloudSeedOffset[0], s);
  out.cloudSeedOffset[1] = mix(a.cloudSeedOffset[1], b.cloudSeedOffset[1], s);
  return out;
}

// Twilight scattering boost below the horizon so dusk holds rich afterglow before fading to night.
export function twilightGain(sunElevDeg, baseGain = ATMOSPHERE.skyGain) {
  const below = clamp(0.5 - sunElevDeg, 0, 18.0);
  return baseGain * Math.exp(0.47 * Math.min(below, 3.8) + 0.36 * Math.max(below - 3.8, 0));
}

export const twilightTone = (sunElevDeg) =>
  smoothstep(3.5, -2.6, sunElevDeg) * (1 - smoothstep(-8.5, -15.0, sunElevDeg));

export const lowSunTone = (sunElevDeg) =>
  smoothstep(18.0, 6.0, sunElevDeg) * smoothstep(-3.0, 2.5, sunElevDeg);

const MOON_IRRADIANCE = [0.026, 0.036, 0.060];
const NIGHT_SKY_FLOOR = [0.0075, 0.0135, 0.032];
const NIGHT_HORIZ_FLOOR = [0.022, 0.030, 0.052];
const CIRCUIT_GLOW_COLOR = [0.26, 0.18, 0.12];
const AFTERGLOW_COLOR = [1.0, 0.46, 0.22];

const s6Scratch = new Float64Array(6);
const transScratch = [0, 0, 0];
const c3Scratch = [0, 0, 0];
const smScratch = [0, 0, 0];
const miScratch = [0, 0, 0];

function applyLowSunShadeCpu(c, smooth, mie, cosLight, cosAz, y, L, chroma) {
  if (L <= 0) {
    gradeSky(c, chroma);
    return;
  }
  const side = smoothstep(-0.35, 0.85, cosAz);
  const low = 1 - smoothstep(0.16, 0.72, y);
  const belt = smoothstep(0.03, 0.13, y) * (1 - smoothstep(0.16, 0.34, y));
  const pm = miePhase(cosLight) + L * hazePhase(cosLight);
  for (let k = 0; k < 3; k++) {
    c[k] = smooth[k] * (1 - L * (0.24 + 0.28 * side * low)) + mie[k] * pm;
  }
  gradeSky(c, chroma);
  c[1] *= 1 - 0.20 * L * low * side;
  c[0] *= 1 + L * (1 - side) * (0.42 * belt + 0.10 * low);
  c[2] *= 1 - 0.46 * L * low * side;
  const dim = 1 - 0.26 * L * (1 - side) * low;
  for (let k = 0; k < 3; k++) c[k] *= dim;
}

export function createDerivedSky() {
  return {
    sunDir: [0, 1, 0],
    moonDir: [0, 1, 0],
    lightDir: [0, 1, 0],
    sunColor: [1, 1, 1],
    sunIntensity: 4.5,
    sunScatter: [1, 1, 1],
    moonScatter: [0, 0, 0],
    sunLeads: 1,
    night: 0,
    cloudLightDir: [0, 1, 0],
    cloudLight: [1, 1, 1],
    cirrusLight: [1, 1, 1],
    skyZenith: [0.06, 0.20, 0.62],
    skyHorizon: [0.42, 0.56, 0.74],
    skyMean: [0.16, 0.26, 0.48],
    deckLight: [0.22, 0.24, 0.27],
    nightSky: [0.0075, 0.0135, 0.032],
    nightHoriz: [0.022, 0.030, 0.052],
    cityGlowColor: [0.26, 0.18, 0.12],
    cityGlowDir: [0, 1, 0.25],
    ambientSky: [0.18, 0.26, 0.42],
    ambientGround: [0.05, 0.055, 0.045],
    fogColor: [0.45, 0.58, 0.72],
    lowSun: 0,
    twilight: 0,
    moonPhase: 0.85,
  };
}

// Compute physically-consistent sky scattering, cloud illumination, ambient, ground bounce,
// and horizon fog colours directly from the active blended preset specification.
export function deriveSkyFromSpec(spec, out = createDerivedSky()) {
  const luts = atmosphereLuts();
  const E = ATMOSPHERE.sunIrradiance;
  const r0 = ATMOSPHERE.groundRadius + ATMOSPHERE.observerAltitude;

  dirFromAngles(spec.sunElevDeg, spec.sunAzDeg, out.sunDir);
  dirFromAngles(spec.moonElevDeg, spec.moonAzDeg, out.moonDir);

  const sunDeg = spec.sunElevDeg;
  const sunEl = sunDeg * DEG;
  const moonEl = spec.moonElevDeg * DEG;
  out.night = smoothstep(1.5, -8.5, sunDeg);
  out.lowSun = lowSunTone(sunDeg);
  out.twilight = twilightTone(sunDeg);
  out.sunLeads = sunDeg > -7.0 ? 1 : 0;

  const dotSM =
    out.sunDir[0] * out.moonDir[0] +
    out.sunDir[1] * out.moonDir[1] +
    out.sunDir[2] * out.moonDir[2];
  out.moonPhase = 0.5 * (1 - dotSM);

  // Scatter irradiances driving the GPU sky-view pass
  const gain = twilightGain(sunDeg, spec.skyGain);
  const moonUp = smoothstep(-2.5, -9.0, sunDeg);
  const moonLit = 0.35 + 0.65 * out.moonPhase;
  for (let k = 0; k < 3; k++) {
    out.sunScatter[k] = E[k] * gain;
    out.moonScatter[k] = MOON_IRRADIANCE[k] * moonLit * moonUp;
  }

  // Evaluate clear-sky zenith, horizon, and cosine-weighted hemisphere mean using the exact same model
  const lx = Math.cos(sunEl);
  const ly = Math.sin(sunEl);
  const evaluateDir = (vx, vy, vz, target) => {
    skyRadiance(luts, vx, vy, vz, lx, ly, 0, s6Scratch, 24, spec.mieScale);
    const cosL = vx * lx + vy * ly;
    const pm = miePhase(cosL);
    for (let k = 0; k < 3; k++) {
      smScratch[k] = s6Scratch[k] * out.sunScatter[k];
      miScratch[k] = s6Scratch[k + 3] * out.sunScatter[k];
      c3Scratch[k] = smScratch[k] + miScratch[k] * pm;
    }
    const cosAz = vx / (Math.hypot(vx, vz) || 1);
    applyLowSunShadeCpu(c3Scratch, smScratch, miScratch, cosL, cosAz, vy, out.lowSun, spec.skyChroma);
    for (let k = 0; k < 3; k++) target[k] += c3Scratch[k];
  };

  out.skyZenith[0] = out.skyZenith[1] = out.skyZenith[2] = 0;
  out.skyHorizon[0] = out.skyHorizon[1] = out.skyHorizon[2] = 0;
  out.skyMean[0] = out.skyMean[1] = out.skyMean[2] = 0;

  evaluateDir(0, 1, 0, out.skyZenith);
  const RING = 6;
  for (let a = 0; a < RING; a++) {
    const az = (Math.PI * (a + 0.5)) / RING;
    const hEl = 3.5 * DEG;
    evaluateDir(Math.cos(hEl) * Math.cos(az), Math.sin(hEl), Math.cos(hEl) * Math.sin(az), out.skyHorizon);
    for (let b = 0; b < 3; b++) {
      const sinE = Math.sqrt((b + 0.5) / 3);
      const cosE = Math.sqrt(1 - sinE * sinE);
      evaluateDir(cosE * Math.cos(az), sinE, cosE * Math.sin(az), out.skyMean);
    }
  }
  const glowCol = spec.cityGlowColor || CIRCUIT_GLOW_COLOR;
  const nSkyCol = spec.nightSkyColor || NIGHT_SKY_FLOOR;
  const nHorCol = spec.nightHorizColor || NIGHT_HORIZ_FLOOR;
  const glowAz = (spec.cityGlowAzDeg != null ? spec.cityGlowAzDeg : 90.0) * DEG;
  out.cityGlowColor[0] = glowCol[0];
  out.cityGlowColor[1] = glowCol[1];
  out.cityGlowColor[2] = glowCol[2];
  out.cityGlowDir[0] = Math.cos(glowAz);
  out.cityGlowDir[1] = Math.sin(glowAz);
  out.cityGlowDir[2] = spec.cityGlowDirBias != null ? spec.cityGlowDirBias : 0.25;

  const nightDom = Math.max(clamp(spec.nightFactor || 0, 0, 1), out.night);
  for (let k = 0; k < 3; k++) {
    out.skyHorizon[k] /= RING;
    out.skyMean[k] /= RING * 3;
    // Deep nocturnal sky zenith & horizon haze matched to GPU evaluateSky()
    const moonSky = MOON_IRRADIANCE[k] * moonLit * moonUp * 0.22 * Math.max(Math.sin(moonEl), 0);
    const nf = nSkyCol[k] * (1 - 0.50 * spec.overcast);
    const nh = nHorCol[k] * (1 - 0.35 * spec.overcast);
    out.nightSky[k] = nf;
    out.nightHoriz[k] = nh;
    const glowAdd = glowCol[k] * spec.cityGlow * (0.68 + 0.38 * spec.clouds);
    out.skyZenith[k] += moonSky + nf * nightDom;
    out.skyMean[k] += moonSky + mix(nf, nh, 0.32) * nightDom + glowAdd * 0.14;
    out.skyHorizon[k] += moonSky + nh * nightDom + glowAdd * 0.72;
  }

  // Overcast & storm cloud-deck underside radiance (bright flat daytime overcast/storm grey;
  // zero solar deck bleed at night so night overcast/storm stays dark navy instead of daytime grey)
  const nightK = clamp(spec.nightFactor || 0, 0, 1);
  const deckTrans = mix(1.0, 0.28 * Math.pow(0.92, Math.pow(spec.storm, 0.85)), spec.overcast);
  transmittanceToLight(luts.transmittance, r0, Math.sin(Math.max(sunEl, 0.02)), transScratch);
  const dayDeckGate = Math.max(0, 1 - nightK);
  for (let k = 0; k < 3; k++) {
    const above = ((E[k] * transScratch[k] * Math.max(Math.sin(sunEl), 0.12)) / Math.PI) * dayDeckGate + out.skyMean[k];
    out.deckLight[k] = above * deckTrans + glowCol[k] * spec.cityGlow * 0.22;
  }
  if (spec.overcast > 0.01) {
    const dl = luma(out.deckLight);
    const stormCool = spec.storm;
    const tintR = mix(0.95, 0.90, stormCool);
    const tintG = mix(0.98, 0.95, stormCool);
    const tintB = mix(1.03, 1.04, stormCool);
    out.deckLight[0] = mix(out.deckLight[0], dl * tintR, spec.overcast * 0.85);
    out.deckLight[1] = mix(out.deckLight[1], dl * tintG, spec.overcast * 0.85);
    out.deckLight[2] = mix(out.deckLight[2], dl * tintB, spec.overcast * 0.85);
  }

  // Cumulus & cirrus lighting irradiance (capped so sunlit crowns gleam crisp white/gold without clipping flat)
  const sunLeads = out.sunLeads > 0.5;
  const cDir = sunLeads ? out.sunDir : out.moonDir;
  out.cloudLightDir[0] = cDir[0];
  out.cloudLightDir[1] = cDir[1];
  out.cloudLightDir[2] = cDir[2];

  const computeLayerLight = (altKm, target) => {
    const el = sunLeads ? sunEl : moonEl;
    const baseE = sunLeads ? E : out.moonScatter;
    transmittanceToLight(luts.transmittance, ATMOSPHERE.groundRadius + altKm, Math.sin(el), transScratch);
    let scale = 1.0;
    let afterglow = 0.0;
    if (sunLeads) {
      // Daylight white balance: compensate subtle solar warmth on high sun while keeping sunset fiery golden
      const highSun = smoothstep(14.0, 34.0, sunDeg);
      const rT = transScratch[0];
      const gT = mix(transScratch[1], Math.pow(Math.max(transScratch[1], 1e-4), 0.55), highSun);
      const bT = mix(transScratch[2], Math.pow(Math.max(transScratch[2], 1e-4), 0.52), highSun);
      transScratch[0] = rT;
      transScratch[1] = gT;
      transScratch[2] = bT;
      // Cloud illumination cap relative to display white so tops stay richly modeled under AgX
      const rad = luma([baseE[0] * rT, baseE[1] * gT, baseE[2] * bT]) / Math.PI;
      const cap = mix(2.05, 1.65, out.lowSun) / Math.max(spec.exposure, 0.5);
      scale = Math.min(1.65, cap / Math.max(rad, 1e-4));
      afterglow =
        2.1 *
        luma(out.skyHorizon) *
        smoothstep(2.0, -1.5, sunDeg) *
        smoothstep(-7.5, -3.6, sunDeg);
    } else {
      scale = 2.4 * smoothstep(-6.0, -10.0, sunDeg);
    }
    for (let k = 0; k < 3; k++) {
      target[k] = baseE[k] * transScratch[k] * scale + AFTERGLOW_COLOR[k] * afterglow;
    }
  };
  computeLayerLight(1.2, out.cloudLight);
  computeLayerLight(9.2, out.cirrusLight);

  // Directional light direction (elevate floodlight rig at dusk/night while leaving sky sunDir untouched)
  if (spec.isNight) {
    dirFromAngles(68.0, 140.0, out.lightDir);
  } else {
    const floodElev = spec.floodlightProbe > 0.20 && sunDeg < 2.0 ? 12.0 + 36.0 * Math.min(1.0, spec.floodlightProbe) : 6.0;
    const clampedEl = Math.max(sunDeg, floodElev);
    dirFromAngles(clampedEl, spec.sunAzDeg, out.lightDir);
  }
  out.sunColor[0] = spec.sunColorTint[0];
  out.sunColor[1] = spec.sunColorTint[1];
  out.sunColor[2] = spec.sunColorTint[2];
  out.sunIntensity = spec.sunLightIntensity;

  // Ambient sky & plausible circuit ground-bounce radiance (for lower hemisphere of probe & dome).
  // Overcast/storm lifts diffuse hemisphere fill so scenes stay shadow-free and bright flat grey;
  // at night/dusk keep global hemisphere ambient low and deep midnight-indigo so off-track ground,
  // foliage, and distant facades fall naturally into real night darkness while discrete overhead
  // floodlight banks in the reflection probe and track-corridor light pools carve out the lit circuit.
  const RIG_SKY_TINT = [0.62, 0.72, 0.94];
  const RIG_GND_TINT = [0.46, 0.50, 0.62];
  const ovFillBoost = 1.0 + 0.30 * spec.overcast;
  const rigFill = spec.floodlightProbe * mix(0.055, 0.024, nightK);
  for (let k = 0; k < 3; k++) {
    out.ambientSky[k] = mix(out.skyMean[k], out.deckLight[k] * ovFillBoost, spec.overcast) + rigFill * RIG_SKY_TINT[k];
    const directDown = (out.sunColor[k] * out.sunIntensity * Math.max(out.lightDir[1], 0.08)) / Math.PI;
    const gDirectScale = mix(0.42, 0.10, nightK);
    out.ambientGround[k] =
      spec.groundAlbedo[k] * (directDown * gDirectScale + out.ambientSky[k] * 1.05) +
      glowCol[k] * spec.cityGlow * 0.018 +
      rigFill * 0.18 * RIG_GND_TINT[k];
  }

  // Horizon fog colour matched cleanly to the sky horizon or storm deck (at night keep distance haze
  // anchored to the deep nocturnal horizon + subtle city-glow so distant hills & skylines stay dark)
  const STORM_FOG_TARGET = [0.31, 0.335, 0.365];
  const NIGHT_STORM_FOG_TARGET = [0.012, 0.015, 0.024];
  for (let k = 0; k < 3; k++) {
    const nightFogScale = mix(1.0, 0.42, nightK);
    const clearFog = (out.skyHorizon[k] * 0.88 + out.skyMean[k] * 0.12) * nightFogScale;
    const stormTarget = mix(STORM_FOG_TARGET[k], NIGHT_STORM_FOG_TARGET[k], nightK);
    const deckFog = mix(out.deckLight[k] * 0.46, stormTarget, spec.storm);
    out.fogColor[k] = mix(clearFog, deckFog, Math.max(spec.overcast * 0.94, spec.storm * 0.98, spec.fog * 0.72));
  }

  return out;
}

// Deterministic multi-return-stroke storm lightning generator.
export function createLightning(seed = 0x51a7c3d1) {
  let rngState = seed >>> 0;
  const rand = () => {
    rngState = (Math.imul(rngState, 1664525) + 1013904223) >>> 0;
    return rngState / 4294967296;
  };
  const range = (a, b) => a + (b - a) * rand();

  const MAX_STROKES = 4;
  const strokes = new Float32Array(MAX_STROKES * 3);
  let strokeCount = 0;
  let strikeAge = -1;
  let strikeDirX = 0.7;
  let strikeDirZ = 0.7;
  let strikeDist = 1400;
  let wait = 2.4;
  let flash = 0;
  let autoEnabled = true;

  return {
    get flash() {
      return flash;
    },
    get dirX() {
      return strikeDirX;
    },
    get dirZ() {
      return strikeDirZ;
    },
    get autoEnabled() {
      return autoEnabled;
    },
    setAutoEnabled(on) {
      autoEnabled = !!on;
    },
    reset() {
      strikeAge = -1;
      flash = 0;
      wait = 2.0;
    },
    trigger(bearingRad = 0.8, dist = 1200) {
      strikeDirX = Math.cos(bearingRad);
      strikeDirZ = Math.sin(bearingRad);
      strikeDist = dist;
      strikeAge = 0;
      strokeCount = 3;
      strokes[0] = 0.0; strokes[1] = 1.0; strokes[2] = 0.055;
      strokes[3] = 0.09; strokes[4] = 0.75; strokes[5] = 0.075;
      strokes[6] = 0.20; strokes[7] = 0.45; strokes[8] = 0.09;
      flash = 1.0;
    },
    update(dt, rate) {
      if (strikeAge >= 0) strikeAge += dt;
      if (autoEnabled && rate > 0.01) {
        wait -= dt * (0.35 + 1.55 * rate);
        if (wait <= 0) {
          wait = range(3.2, 11.5);
          const bearing = range(0, Math.PI * 2);
          strikeDirX = Math.cos(bearing);
          strikeDirZ = Math.sin(bearing);
          strikeDist = rand() < 0.25 ? range(350, 950) : range(950, 4200);
          strikeAge = 0;
          strokeCount = 2 + Math.floor(rand() * (MAX_STROKES - 1));
          let at = 0;
          for (let i = 0; i < strokeCount; i++) {
            strokes[i * 3] = at;
            strokes[i * 3 + 1] = i === 0 ? 1.0 : range(0.35, 0.88);
            strokes[i * 3 + 2] = range(0.032, 0.085);
            at += range(0.045, 0.12);
          }
        }
      }
      let level = 0;
      if (strikeAge >= 0 && strikeAge < 1.1) {
        for (let i = 0; i < strokeCount; i++) {
          const since = strikeAge - strokes[i * 3];
          if (since >= 0) level += strokes[i * 3 + 1] * Math.exp(-since / strokes[i * 3 + 2]);
        }
        level *= 0.40 + 0.60 / (1 + (strikeDist / 1800) * (strikeDist / 1800));
      }
      flash = level > 1 ? 1 : level;
      return flash;
    },
  };
}
