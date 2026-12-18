// Neutral-studio 8-view livery verification sheet + per-slot visual proof renderer (GPU pod).
// Renders full-car Left Side, Right Side, Front 3/4, Rear 3/4, Straight Rear, Top View,
// Cockpit/Helmet/Nose, and Engine Cover/Behind-Halo/Sidepod Shoulder for every team
// (all 11 2026 teams + Gucci Alpine + 12th custom renamed team + career-signed deals)
// plus per-slot close-up proofs (calibration checker/ruler/circle vs real wide wordmark).
//
// Usage:
//   tools/pod.sh run livery_engineer "node tools/render-livery-sheets.mjs"
//   tools/pod.sh run livery_engineer "node tools/render-livery-sheets.mjs --teams ferrari,redbull,mclaren"
//   tools/pod.sh run livery_engineer "node tools/render-livery-sheets.mjs --only-proofs"
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT_ROOT = path.resolve(ROOT, 'out/livery_engineer');
const OUT = path.resolve(OUT_ROOT, 'sheets');
fs.mkdirSync(OUT, { recursive: true });

const args = process.argv.slice(2);
let teamFilter = null;
let onlyProofs = false;
let noProofs = false;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--teams' && args[i + 1]) teamFilter = args[++i].split(',').map(s => s.trim()).filter(Boolean);
  else if (args[i] === '--only-proofs') onlyProofs = true;
  else if (args[i] === '--no-proofs') noProofs = true;
}

// Calibration checker + inscribed circles + orthogonal grid + directional "L->R 123" SVG
// Exact 4:1 aspect (512 x 128). Circles stay round iff aspect error is ~0%, grid lines stay
// perpendicular iff shear is ~0 deg, and "L->R 123" reads left-to-right iff unmirrored.
const CHECKER_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 128" width="512" height="128">
  <rect x="0" y="0" width="512" height="128" fill="#f7f9fc"/>
  <g fill="#1d2530">
    ${Array.from({ length: 16 }, (_, ix) =>
      Array.from({ length: 4 }, (_, iy) =>
        (ix + iy) % 2 === 0 ? `<rect x="${ix * 32}" y="${iy * 32}" width="32" height="32"/>` : ''
      ).join('')
    ).join('')}
  </g>
  <rect x="3" y="3" width="506" height="122" fill="none" stroke="#ff2a2a" stroke-width="6"/>
  <line x1="0" y1="64" x2="512" y2="64" stroke="#00e5ff" stroke-width="3"/>
  <line x1="256" y1="0" x2="256" y2="128" stroke="#00e5ff" stroke-width="3"/>
  <circle cx="80" cy="64" r="46" fill="none" stroke="#ffd400" stroke-width="6"/>
  <circle cx="432" cy="64" r="46" fill="none" stroke="#ffd400" stroke-width="6"/>
  <rect x="138" y="28" width="236" height="72" rx="6" fill="rgba(12,16,22,0.88)" stroke="#ffffff" stroke-width="3"/>
  <text x="256" y="79" text-anchor="middle" font-family="Arial,Helvetica,sans-serif" font-weight="900" font-size="44" fill="#ffffff" letter-spacing="2">L&#8594;R 123</text>
</svg>`;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
  '.glb': 'model/gltf-binary',
  '.hdr': 'application/octet-stream',
  '.ktx2': 'image/ktx2',
  '.wasm': 'application/wasm',
  '.bin': 'application/octet-stream',
};

const HARNESS_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<title>Livery Studio Sheets</title>
<script type="importmap">
{
  "imports": {
    "three": "https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js",
    "three/addons/": "https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/"
  }
}
</script>
<style>
  html, body { margin: 0; padding: 0; background: #1c2026; overflow: hidden; }
  canvas { display: block; }
</style>
</head><body>
<canvas id="c"></canvas>
<script type="module">
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { TEAMS, DRIVERS, teamById, driverById } from './js/data/season.js';
import { loadVehicleAssets, createVehicle } from './js/drive/vehicle.js';
import { preloadAllLiveryAssets, liveryStats } from './js/drive/look/livery.js';
import { preloadTyreMaps } from './js/drive/look/materials.js';
import { autoLivery } from './js/livery-slots.js';
import { loadImageURL } from './js/livery.js';
import { BRAND_LOGO } from './js/data/brand-assets.js';

// Register our local calibration SVG in memory for per-slot visual proofs only
BRAND_LOGO['cal_checker'] = {
  aspect: 4.0,
  keepColor: true,
  badge: true,
  inks: ['#1d2530', '#ff2a2a', '#ffd400'],
  onDark: 'color',
  onLight: 'color',
  color: '/__cal__/checker.svg',
  white: '/__cal__/checker.svg',
  black: '/__cal__/checker.svg',
};

const canvas = document.getElementById('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
renderer.setSize(1200, 600, false);
renderer.setPixelRatio(1);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.06;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.background = new THREE.Color('#272b33');

// Neutral studio environment (RoomEnvironment PMREM) — zero grass/sky tint
const pmrem = new THREE.PMREMGenerator(renderer);
const envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
scene.environment = envRT.texture;
pmrem.dispose();

// Studio floor + soft contact shadow plane
const floorGeo = new THREE.CircleGeometry(24, 64);
floorGeo.rotateX(-Math.PI / 2);
const floorMat = new THREE.MeshStandardMaterial({ color: '#2e333c', roughness: 0.88, metalness: 0.04 });
const floor = new THREE.Mesh(floorGeo, floorMat);
floor.position.y = -0.002;
floor.receiveShadow = true;
scene.add(floor);

// Soft radial contact shadow under car
const shCv = document.createElement('canvas');
shCv.width = 256; shCv.height = 512;
const sctx = shCv.getContext('2d');
const gr = sctx.createRadialGradient(128, 256, 28, 128, 256, 122);
gr.addColorStop(0, 'rgba(0,0,0,0.68)');
gr.addColorStop(0.55, 'rgba(0,0,0,0.34)');
gr.addColorStop(1, 'rgba(0,0,0,0)');
sctx.fillStyle = gr;
sctx.fillRect(0, 0, 256, 512);
const shTex = new THREE.CanvasTexture(shCv);
const shMesh = new THREE.Mesh(
  new THREE.PlaneGeometry(2.6, 6.2).rotateX(-Math.PI / 2),
  new THREE.MeshBasicMaterial({ map: shTex, transparent: true, depthWrite: false })
);
shMesh.position.set(0, 0.001, 0.25);
scene.add(shMesh);

// Neutral 3-point studio light rig
const hemi = new THREE.HemisphereLight('#f4f6fa', '#383d46', 0.88);
scene.add(hemi);

const key = new THREE.DirectionalLight('#ffffff', 2.0);
key.position.set(6.5, 9.0, 5.5);
key.castShadow = true;
key.shadow.mapSize.set(2048, 2048);
key.shadow.camera.left = -4.2; key.shadow.camera.right = 4.2;
key.shadow.camera.top = 4.2; key.shadow.camera.bottom = -4.2;
key.shadow.camera.near = 1; key.shadow.camera.far = 25;
key.shadow.bias = -0.0004;
scene.add(key);

const fill = new THREE.DirectionalLight('#eef2f8', 0.98);
fill.position.set(-7.0, 5.0, -3.5);
scene.add(fill);

const rim = new THREE.DirectionalLight('#ffffff', 0.70);
rim.position.set(0.0, 6.0, -8.5);
scene.add(rim);

const camera = new THREE.PerspectiveCamera(34, 1200 / 600, 0.05, 80);

// 8-panel layout: 2400 x 1710 (Header 68 + Row1 450 + Row2 596 + Row3 596)
// Car extents: z in [-2.42 .. +3.24] (center z=+0.41, length 5.66 m), x in [-1.00 .. +1.00]
const SHEET_W = 2400;
const HEADER_H = 68;
const R1_H = 450;
const R2_H = 596;
const R3_H = 596;
const SHEET_H = HEADER_H + R1_H + R2_H + R3_H;

const PANELS = [
  // Row 1: full-width uncropped Left & Right profiles (1200 x 450, aspect 2.667 => ~6.9 m visible width!)
  {
    id: 'left', label: 'LEFT SIDE (FULL CAR)',
    dx: 0, dy: HEADER_H, w: 1200, h: R1_H,
    pos: [8.35, 0.68, 0.40], target: [0.0, 0.46, 0.40], fov: 18,
  },
  {
    id: 'right', label: 'RIGHT SIDE (FULL CAR)',
    dx: 1200, dy: HEADER_H, w: 1200, h: R1_H,
    pos: [-8.35, 0.68, 0.40], target: [0.0, 0.46, 0.40], fov: 18,
  },
  // Row 2: Front 3/4, Rear 3/4, Straight Rear (3 x 800 x 596)
  {
    id: 'front34', label: 'FRONT 3/4',
    dx: 0, dy: HEADER_H + R1_H, w: 800, h: R2_H,
    pos: [4.25, 1.56, 5.15], target: [0.0, 0.44, 0.35], fov: 30,
  },
  {
    id: 'rear34', label: 'REAR 3/4',
    dx: 800, dy: HEADER_H + R1_H, w: 800, h: R2_H,
    pos: [-4.20, 1.58, -4.85], target: [0.0, 0.48, 0.10], fov: 30,
  },
  {
    id: 'rear', label: 'STRAIGHT REAR',
    dx: 1600, dy: HEADER_H + R1_H, w: 800, h: R2_H,
    pos: [0.0, 0.88, -6.20], target: [0.0, 0.48, -1.60], fov: 26,
  },
  // Row 3: Top View (full car), Cockpit/Helmet/Nose, Engine Cover / Behind-Halo / Sidepod Shoulder
  {
    id: 'top', label: 'TOP VIEW (FULL CAR)',
    dx: 0, dy: HEADER_H + R1_H + R2_H, w: 800, h: R3_H,
    pos: [0.01, 10.6, 0.40], target: [0.0, 0.35, 0.40], fov: 33, up: [0, 0, 1],
  },
  {
    id: 'cockpit', label: 'COCKPIT / HELMET / NOSE',
    dx: 800, dy: HEADER_H + R1_H + R2_H, w: 800, h: R3_H,
    pos: [1.38, 1.28, 1.38], target: [0.0, 0.66, 0.22], fov: 31,
  },
  {
    id: 'engine', label: 'ENGINE COVER / HALO SEAM / SHOULDER',
    dx: 1600, dy: HEADER_H + R1_H + R2_H, w: 800, h: R3_H,
    pos: [1.95, 1.48, -0.58], target: [0.0, 0.60, -0.35], fov: 31,
  },
];

await Promise.all([
  loadVehicleAssets({ mode: 'showroom' }),
  preloadAllLiveryAssets(),
  loadImageURL('/__cal__/checker.png'),
  loadImageURL('/__cal__/checker.svg'),
  document.fonts ? document.fonts.ready : Promise.resolve(),
]);

const car = createVehicle({
  team: teamById.ferrari,
  driver: driverById.hamilton || DRIVERS[0],
  quality: 'high',
  player: false,
  hero: true,
  includeDriver: true,
  renderer,
});
scene.add(car.group);
await Promise.all([
  car.liveryReady,
  car.look && car.look.ready ? car.look.ready : Promise.resolve(),
  preloadTyreMaps(renderer),
]);
car.setCompound('S');
car.setState({ speed: 0, steer: 0, aero: 'corner', rain: 0, wet: 0, paused: true });
car.update(0);
camera.position.set(4.25, 1.56, 5.15);
camera.lookAt(0, 0.44, 0.35);
renderer.compile(scene, camera);
renderer.render(scene, camera);

function driverDisplayName(drv) {
  if (!drv) return '';
  if (drv.first || drv.last) return ((drv.first || '') + ' ' + (drv.last || '')).trim();
  return drv.name || drv.code || drv.id || '';
}

function buildTargets() {
  const list = [];
  for (const t of TEAMS) {
    let drv = t.id === 'ferrari' ? (driverById.hamilton || DRIVERS.find(d => d.team === t.id)) : DRIVERS.find(d => d.team === t.id);
    if (!drv) drv = DRIVERS[0];
    list.push({
      slug: t.id,
      title: t.name + '  |  #' + drv.num + ' ' + (drv.code || drv.id.toUpperCase()) + ' (' + driverDisplayName(drv) + ')',
      subtitle: '2026 TeamVisual  |  LOD0 CAD + 4K Atlas + Modelled Driver  |  Analytic Seam Slicing',
      team: t,
      driver: drv,
      compound: t.id === 'ferrari' ? 'S' : t.id === 'mclaren' ? 'M' : t.id === 'mercedes' ? 'H' : 'M',
    });
  }
  const alp = teamById.alpine;
  const gasly = driverById.gasly || DRIVERS.find(d => d.team === 'alpine');
  list.push({
    slug: 'alpine-gucci',
    title: 'Gucci Racing Alpine (Contract Look)  |  #' + gasly.num + ' ' + gasly.code + ' (' + driverDisplayName(gasly) + ')',
    subtitle: 'Special look: team.look=gucci  |  Gold wheel ring + Gucci web stripe + gold accents',
    team: {
      ...alp,
      name: 'Gucci Racing Alpine',
      shortName: 'Gucci Alpine',
      look: 'gucci',
      livery: { ...(alp.livery || {}), design: null },
    },
    driver: gasly,
    compound: 'S',
  });
  const auto12 = autoLivery({ name: 'Porsche Apex Racing', engine: 'mercedes' });
  list.push({
    slug: 'team12-custom',
    title: 'Porsche Apex Racing (12th Custom Team)  |  #21 MOR (Alex Morgan)',
    subtitle: 'Custom 12th team  |  Design: ' + auto12.design + '  |  Career-signed Perplexity / DHL / Pirelli / Lenovo',
    team: {
      id: 'team12',
      custom: true,
      name: 'Porsche Apex Racing',
      shortName: 'Apex',
      color: auto12.colors.base,
      color2: auto12.colors.secondary,
      accent: auto12.colors.accent,
      livery: {
        design: auto12.design || 'stripe',
        colors: auto12.colors,
        finish: 'metallic',
        slots: {
          sidepod: 'perplexity',
          sidepodLower: 'dhl',
          sidepodInlet: 'lenovo',
          engineCover: 'dhl',
          rearWing: 'lenovo',
          frontWing: 'pirelli',
          nose: 'perplexity',
          halo: 'oracle',
          wheelCover: 'perplexity',
          rwEndplate: 'tagheuer',
          rearCrash: 'pirelli',
          fwEndplate: 'mobil1',
        },
      },
    },
    driver: { id: 'apex1', first: 'Alex', last: 'Morgan', code: 'MOR', num: 21, team: 'team12' },
    compound: 'M',
  });
  const fer = teamById.ferrari;
  const lec = driverById.leclerc || DRIVERS.find(d => d.team === 'ferrari');
  list.push({
    slug: 'ferrari-career-signed',
    title: 'Ferrari (Career-Signed Partners)  |  #' + lec.num + ' ' + lec.code + ' (' + driverDisplayName(lec) + ')',
    subtitle: 'Career deals: sidepod=perplexity, sidepodInlet=lenovo, sidepodLower=dhl, rearCrash=pirelli, rearWing=tagheuer, wheelCover=perplexity',
    team: {
      ...fer,
      livery: {
        ...(fer.livery || {}),
        design: 'real',
        slots: {
          sidepod: 'perplexity',
          sidepodInlet: 'lenovo',
          sidepodLower: 'dhl',
          rearCrash: 'pirelli',
          rearWing: 'tagheuer',
          wheelCover: 'perplexity',
          frontWing: 'aws',
          halo: 'nvidia',
          nose: 'perplexity',
          rwEndplate: 'dhl',
        },
      },
    },
    driver: lec,
    compound: 'S',
  });
  return list;
}

const TARGETS = buildTargets();
window.__LIST_TARGETS = () => TARGETS.map(t => ({ slug: t.slug, title: t.title, subtitle: t.subtitle }));

const sheetCanvas = document.createElement('canvas');
sheetCanvas.width = SHEET_W;
sheetCanvas.height = SHEET_H;
const sctx2 = sheetCanvas.getContext('2d');

function raf() { return new Promise(r => requestAnimationFrame(r)); }

async function renderPanelTo(dstCtx, p) {
  renderer.setSize(p.w, p.h, false);
  camera.aspect = p.w / p.h;
  camera.fov = p.fov;
  camera.up.set(...(p.up || [0, 1, 0]));
  camera.position.set(...p.pos);
  camera.lookAt(...p.target);
  camera.updateProjectionMatrix();
  renderer.render(scene, camera);
  const gl = renderer.getContext();
  if (gl && gl.finish) gl.finish();
  await raf();
  renderer.render(scene, camera);
  if (gl && gl.finish) gl.finish();
  dstCtx.drawImage(canvas, p.dx, p.dy, p.w, p.h);

  dstCtx.strokeStyle = 'rgba(255,255,255,0.14)';
  dstCtx.lineWidth = 2;
  dstCtx.strokeRect(p.dx + 1, p.dy + 1, p.w - 2, p.h - 2);
  dstCtx.font = '600 13px system-ui, -apple-system, sans-serif';
  const tw = Math.ceil(dstCtx.measureText(p.label).width) + 22;
  dstCtx.fillStyle = 'rgba(15,18,24,0.78)';
  dstCtx.fillRect(p.dx + 12, p.dy + 12, tw, 28);
  dstCtx.fillStyle = '#edf1f7';
  dstCtx.textBaseline = 'middle';
  dstCtx.fillText(p.label, p.dx + 23, p.dy + 26);
}

window.__RENDER_SHEET = async (slug) => {
  const item = TARGETS.find(t => t.slug === slug);
  if (!item) throw new Error('Unknown slug: ' + slug);
  const t0 = performance.now();
  car.setCockpitActive(false);
  await car.setLivery(item.team, item.driver);
  car.setCompound(item.compound || 'M');
  car.setState({ speed: 0, steer: 0, aero: 'corner', rain: 0, wet: 0, paused: true });
  car.update(0);
  await raf();
  await raf();

  sctx2.fillStyle = '#14171d';
  sctx2.fillRect(0, 0, SHEET_W, SHEET_H);

  sctx2.fillStyle = '#1b1f27';
  sctx2.fillRect(0, 0, SHEET_W, HEADER_H);
  sctx2.fillStyle = item.team.color || '#d80a14';
  sctx2.fillRect(0, 0, 12, HEADER_H);
  sctx2.fillStyle = '#f3f5f8';
  sctx2.font = '700 26px system-ui, -apple-system, sans-serif';
  sctx2.textBaseline = 'middle';
  sctx2.fillText(item.title, 28, 25);
  sctx2.fillStyle = '#9aa3b2';
  sctx2.font = '500 15px system-ui, -apple-system, sans-serif';
  sctx2.fillText(item.subtitle, 28, 51);

  for (const p of PANELS) await renderPanelTo(sctx2, p);

  return {
    slug,
    ms: Math.round(performance.now() - t0),
    stats: liveryStats(),
    dataUrl: sheetCanvas.toDataURL('image/png'),
  };
};

// Close-up visual proof sheet: Calibration Checker/Ruler/Circle (left) vs Real Wide Wordmark (right)
// for every curved or relocated slot.
window.__RENDER_SLOT_PROOFS = async () => {
  const PW = 1000, PH = 440, HH = 72;
  const ROWS = [
    {
      labelL: 'SIDEPOD:L + SHOULDER (sidepodInlet, sidepodLower) + FLOOR:L  |  CHECKER / RULER / CIRCLE',
      labelR: 'SIDEPOD:L + SHOULDER + FLOOR:L  |  REAL WIDE WORDMARKS (perplexity / lenovo / dhl / oracle)',
      pos: [2.75, 0.56, 0.14], target: [0.55, 0.37, 0.14], fov: 25, hideDriver: false,
    },
    {
      labelL: 'SIDEPOD:R + SHOULDER + FLOOR:R  |  CHECKER / RULER (VERIFY LEFT-TO-RIGHT ON RIGHT SIDE)',
      labelR: 'SIDEPOD:R + SHOULDER + FLOOR:R  |  REAL WIDE WORDMARKS (LEFT-TO-RIGHT, 0% MIRRORED)',
      pos: [-2.75, 0.56, 0.14], target: [-0.55, 0.37, 0.14], fov: 25, hideDriver: false,
    },
    {
      labelL: 'HALO INNER ARCH (haloFront + haloFrontLeft + haloFrontRight)  |  CHECKER / RULER',
      labelR: 'HALO INNER ARCH (haloFront + haloFrontLeft + haloFrontRight)  |  REAL WIDE WORDMARKS',
      pos: [0.0, 0.77, -0.04], target: [0.0, 0.835, 0.55], fov: 44, hideDriver: true,
    },
    {
      labelL: 'AIRBOX + ENGINE COVER + ENGINE COVER REAR (L)  |  CHECKER / RULER + CLEAN PAINT SEAM',
      labelR: 'AIRBOX + ENGINE COVER + ENGINE COVER REAR (L)  |  REAL WIDE WORDMARKS',
      pos: [2.15, 0.92, -0.78], target: [0.16, 0.68, -0.78], fov: 25, hideDriver: false,
    },
    {
      labelL: 'RELOCATED rearCrash + rwEndplate / rwEndplateLower (REAR 3/4)  |  CHECKER / RULER',
      labelR: 'RELOCATED rearCrash + rwEndplate / rwEndplateLower (REAR 3/4)  |  REAL WIDE WORDMARKS',
      pos: [-1.85, 0.78, -3.55], target: [-0.42, 0.58, -2.18], fov: 26, hideDriver: false,
    },
  ];

  const proofCanvas = document.createElement('canvas');
  proofCanvas.width = PW * 2;
  proofCanvas.height = HH + PH * ROWS.length;
  const pctx = proofCanvas.getContext('2d');
  pctx.fillStyle = '#14171d';
  pctx.fillRect(0, 0, proofCanvas.width, proofCanvas.height);

  pctx.fillStyle = '#1b1f27';
  pctx.fillRect(0, 0, proofCanvas.width, HH);
  pctx.fillStyle = '#ffd400';
  pctx.fillRect(0, 0, 12, HH);
  pctx.fillStyle = '#f3f5f8';
  pctx.font = '700 24px system-ui, -apple-system, sans-serif';
  pctx.textBaseline = 'middle';
  pctx.fillText('PER-SLOT UV2 VISUAL PROOFS  |  Calibration Checker/Circle/Ruler vs Real Wide Wordmarks (LOD0 CAD)', 28, 26);
  pctx.fillStyle = '#9aa3b2';
  pctx.font = '500 14px system-ui, -apple-system, sans-serif';
  pctx.fillText('Circles stay round iff aspect <= 5%  |  Grid lines stay orthogonal iff shear is invisible  |  "L->R 123" proves 0% mirroring on both sides', 28, 52);

  const baseTeam = {
    id: 'proof_team',
    custom: true,
    name: 'Proof Calibration',
    shortName: 'Proof',
    color: '#252b36',
    color2: '#d80a14',
    accent: '#ffffff',
    livery: {
      design: 'stripe',
      colors: { base: '#252b36', secondary: '#d80a14', accent: '#ffffff' },
      finish: 'gloss',
      slots: {},
    },
  };
  const checkerSlots = {
    sidepod: 'cal_checker',
    sidepodLower: 'cal_checker',
    sidepodInlet: 'cal_checker',
    floor: 'cal_checker',
    airbox: 'cal_checker',
    engineCover: 'cal_checker',
    engineCoverRear: 'cal_checker',
    rwEndplate: 'cal_checker',
    rwEndplateLower: 'cal_checker',
    rearCrash: 'cal_checker',
    haloFront: 'cal_checker',
    haloFrontLeft: 'cal_checker',
    haloFrontRight: 'cal_checker',
    cockpitFront: 'cal_checker',
  };
  const wordmarkSlots = {
    sidepod: 'perplexity',
    sidepodLower: 'dhl',
    sidepodInlet: 'lenovo',
    floor: 'oracle',
    airbox: 'tagheuer',
    engineCover: 'perplexity',
    engineCoverRear: 'pirelli',
    rwEndplate: 'perplexity',
    rwEndplateLower: 'lenovo',
    rearCrash: 'dhl',
    haloFront: 'perplexity',
    haloFrontLeft: 'oracle',
    haloFrontRight: 'lenovo',
    cockpitFront: 'tagheuer',
  };
  const proofDriver = { id: 'leclerc', first: 'Charles', last: 'Leclerc', code: 'LEC', num: 16, team: 'ferrari' };

  // Pass 1: Calibration checker (left column)
  await car.setLivery({ ...baseTeam, livery: { ...baseTeam.livery, slots: checkerSlots } }, proofDriver);
  car.setCompound('S');
  car.setState({ speed: 0, steer: 0, aero: 'corner', rain: 0, wet: 0, paused: true });
  car.update(0);
  await raf(); await raf();

  for (let i = 0; i < ROWS.length; i++) {
    const r = ROWS[i];
    car.setCockpitActive(!!r.hideDriver);
    await raf();
    await renderPanelTo(pctx, {
      label: r.labelL, dx: 0, dy: HH + i * PH, w: PW, h: PH,
      pos: r.pos, target: r.target, fov: r.fov,
    });
  }

  // Pass 2: Real wide wordmarks (right column)
  await car.setLivery({ ...baseTeam, livery: { ...baseTeam.livery, slots: wordmarkSlots } }, proofDriver);
  car.update(0);
  await raf(); await raf();

  for (let i = 0; i < ROWS.length; i++) {
    const r = ROWS[i];
    car.setCockpitActive(!!r.hideDriver);
    await raf();
    await renderPanelTo(pctx, {
      label: r.labelR, dx: PW, dy: HH + i * PH, w: PW, h: PH,
      pos: r.pos, target: r.target, fov: r.fov,
    });
  }
  car.setCockpitActive(false);

  return { dataUrl: proofCanvas.toDataURL('image/png') };
};

window.__READY = true;
</script>
</body></html>`;

const server = http.createServer((req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/favicon.ico') { res.writeHead(204); return res.end(); }
  if (p === '/__livery_sheet__.html') {
    const buf = Buffer.from(HARNESS_HTML, 'utf8');
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-length': buf.length, 'cache-control': 'no-store' });
    return res.end(buf);
  }
  if (p === '/__cal__/checker.svg' || p === '/__cal__/checker.png') {
    const buf = Buffer.from(CHECKER_SVG, 'utf8');
    res.writeHead(200, { 'content-type': 'image/svg+xml', 'content-length': buf.length, 'cache-control': 'no-store' });
    return res.end(buf);
  }
  const f = path.join(ROOT, p === '/' ? 'index.html' : p);
  if (!f.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  fs.readFile(f, (e, data) => {
    if (e) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'content-length': data.length, 'cache-control': 'no-store' });
    res.end(data);
  });
});

await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

let chromium;
try { ({ chromium } = await import('playwright-core')); }
catch (_) {
  const g = execSync('npm root -g').toString().trim();
  ({ chromium } = createRequire(g + '/')('playwright-core'));
}

const FLAGS = (process.env.CHROME_FLAGS || '--use-angle=gl-egl --ignore-gpu-blocklist --enable-gpu-rasterization')
  .split(' ').filter(Boolean)
  .concat(['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--hide-scrollbars']);

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: FLAGS });
const page = await browser.newPage({ viewport: { width: 1220, height: 640 } });
const errors = [];
page.on('console', m => {
  if (m.type() === 'error') {
    const s = `[console.error] ${m.text()}`;
    errors.push(s);
    console.error(s);
  }
});
page.on('pageerror', e => {
  const s = `[pageerror] ${e.stack || e}`;
  errors.push(s);
  console.error(s);
});

await page.goto(`http://127.0.0.1:${port}/__livery_sheet__.html`, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__READY === true, null, { timeout: 60000 });

const allTargets = await page.evaluate(() => window.__LIST_TARGETS());
const targets = onlyProofs ? [] : (teamFilter ? allTargets.filter(t => teamFilter.includes(t.slug)) : allTargets);

const report = [];
for (const t of targets) {
  const res = await page.evaluate(slug => window.__RENDER_SHEET(slug), t.slug);
  const b64 = res.dataUrl.replace(/^data:image\/png;base64,/, '');
  const outPath = path.join(OUT, `${t.slug}.png`);
  fs.writeFileSync(outPath, Buffer.from(b64, 'base64'));
  console.log(`[sheet] ${t.slug}.png (${res.ms} ms, atlases=${res.stats.atlases}, vram=${res.stats.totalVramMB} MB)`);
  report.push({ slug: t.slug, title: t.title, ms: res.ms, file: `out/livery_engineer/sheets/${t.slug}.png` });
}

if (!noProofs) {
  const t0 = Date.now();
  const pr = await page.evaluate(() => window.__RENDER_SLOT_PROOFS());
  const b64 = pr.dataUrl.replace(/^data:image\/png;base64,/, '');
  const buf = Buffer.from(b64, 'base64');
  fs.writeFileSync(path.join(OUT_ROOT, 'slot-proofs.png'), buf);
  fs.writeFileSync(path.join(OUT, 'slot-proofs.png'), buf);
  console.log(`[proofs] slot-proofs.png (${Date.now() - t0} ms)`);
}

if (!onlyProofs) {
  fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify({ generated: new Date().toISOString(), count: report.length, errors, sheets: report }, null, 2));
}
console.log(`Done: ${report.length} sheets, proofs=${!noProofs}, ${errors.length} errors.`);
if (errors.length) console.error(errors.join('\n'));

await browser.close();
server.close();
if (errors.length) process.exitCode = 1;
