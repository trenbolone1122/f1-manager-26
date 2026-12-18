// Scenery configuration per circuit: derived from circuit.theme (setting, time, walls, landmarks) with a few
// per-circuit facts about the real surroundings (where the water is, kerb paint). Owner: track_builder.
import { hashStr } from '../trackpath.js';

const SETTINGS = {
  park:        { ground: 'grass', relief: 5,  trees: { density: 0.55, kinds: ['broadleaf', 'broadleaf', 'gum'] }, curtain: 0.6, skyline: 0.35, mountains: 0 },
  forest:      { ground: 'grass', relief: 16, trees: { density: 1.0, kinds: ['broadleaf', 'broadleaf', 'conifer'] }, curtain: 1, skyline: 0, mountains: 0.25 },
  hills:       { ground: 'grass', relief: 34, trees: { density: 0.7, kinds: ['conifer', 'conifer', 'broadleaf'] }, curtain: 0.6, skyline: 0, mountains: 1 },
  desert:      { ground: 'sand',  relief: 7,  trees: { density: 0.06, kinds: ['palm'] }, curtain: 0, skyline: 0.25, mountains: 0.12 },
  coastal:     { ground: 'grass', relief: 4,  trees: { density: 0.3, kinds: ['palm', 'broadleaf'] }, curtain: 0, skyline: 0.5, mountains: 0 },
  street:      { ground: 'urban', relief: 0,  trees: { density: 0.1, kinds: ['broadleaf', 'palm'] }, curtain: 0, skyline: 1, mountains: 0 },
  'city-night':{ ground: 'urban', relief: 0,  trees: { density: 0.06, kinds: ['palm'] }, curtain: 0, skyline: 1, mountains: 0 },
  stadium:     { ground: 'grass', relief: 3,  trees: { density: 0.3, kinds: ['broadleaf'] }, curtain: 0.2, skyline: 0.6, mountains: 0.3 },
};

const GROUND = {
  grass: { w: [0, 1, 0], tint: [0.85, 0.90, 0.78] },
  sand:  { w: [0, 0, 1], tint: [1.08, 0.95, 0.75] },
  urban: { w: [1, 0, 0], tint: [1.20, 1.19, 1.15] },
  paved: { w: [1, 0, 0], tint: [1.20, 1.19, 1.15] },
  dry:   { w: [0, 0.44, 0.56], tint: [1.10, 0.99, 0.78] },   // parched grass, bare earth and coastal dune sand
};

// Real-world facts used by the backdrop. Directions are compass bearings in the world frame (x east, z south).
// water: 'inside' = lake inside the loop, 'outside' = river/sea outside, 'around' = island, { dir:[x,z], dist } = shoreline.
// mountains: 0..1 height of the distant ridge. hill: ground rising away from the track on one side (grade, cap m).
const ALBERT_PADDOCK = [[-410, 180], [-250, 50], [-105, 195], [-105, 315], [-20, 480], [-195, 520]];
const MONTREAL_BASIN = [[-82, -620], [28, -620], [164, 90], [168, 360], [32, 392], [-156, 175], [-168, -250]];
const YAS_MARINA_BASIN = [[122, 336], [308, 336], [310, 540], [304, 682], [110, 676], [8, 608], [-12, 545], [-6, 486], [108, 492], [128, 444]];
const YAS_BAY_GULF = [[-6000, 140], [-460, 260], [-360, 460], [-200, 560], [-95, 632], [5, 706], [115, 774], [210, 822], [336, 906], [452, 838], [462, 718], [6000, 718], [6000, 1620], [-6000, 1620]];
const SHANGHAI_INFIELD = [[-335, 335], [-368, 240], [-370, 148], [-298, 138], [-196, 108], [-95, 100], [125, 100], [235, 92], [322, 155], [328, 220], [210, 245], [85, 268], [-85, 310], [-220, 345]];
const SHANGHAI_JADE_BASIN = [[142, -264], [315, -310], [445, -295], [485, -130], [478, 55], [405, 138], [304, 20], [220, -104], [144, -234]];
const MIAMI_SNAKE_CREEK = [[-488, -338], [-100, -320], [280, -310], [642, -302], [642, -340], [280, -346], [-100, -352], [-488, -362]];
const INTERLAGOS_LAGO = [[118, -214], [195, -222], [268, -212], [284, -172], [278, -92], [250, -34], [195, -20], [112, -28], [58, -88], [76, -162]];
const SEPANG_T3_INFIELD = [[-494, -176], [-482, -252], [-435, -304], [-360, -338], [-275, -365], [-192, -372], [-162, -298], [-235, -182], [-392, -150]];
const SEPANG_T3_OUTER = [[-680, -378], [-556, -372], [-542, -258], [-558, -175], [-680, -210]];

const CIRCUIT = {
  'albert-park': { water: { mode: 'inside', margin: 10, edge: 8, quay: true, dry: [ALBERT_PADDOCK] }, waterLevel: -0.35, waterClearTrees: true, shore: { w: [0.35, 0.45, 0.20], tint: [0.84, 0.88, 0.76] }, kerb: ['#c81e1e', '#f2f2f2'], facades: 'melbourne', city: 0.22, skyline: 0.92 },
  'montreal':    { water: [{ mode: 'outside', margin: 11, edge: 8, quay: true }, { mode: 'poly', points: MONTREAL_BASIN, margin: 10, edge: 8, quay: true }], waterLevel: -0.95, waterClearTrees: true, shore: { w: [0.55, 0.35, 0.10], tint: [1.12, 1.10, 1.04] }, facades: 'montreal', skyline: 0.85 },
  'monaco':      { water: { mode: 'side', dir: [0.8, 0.6], harbour: { from: [10, -185], to: [18, -48] } }, waterLevel: -0.45, hill: { dir: [-0.8, -0.6], grade: 0.3, cap: 190 }, mountains: 0.9, city: 1,
                   facades: 'riviera', rail: true, trees: 0.42, kinds: ['broadleaf', 'conifer', 'palm', 'broadleaf'], green: 1, pave: [2.5, 2.3, 1.95] },
  'baku':        { water: { mode: 'side', dir: [0.45, 0.9] }, waterLevel: -0.65, facades: 'oldtown' },
  'marina-bay':  { water: { mode: 'side', dir: [0.5, 0.86] }, facades: 'tropic' },
  'las-vegas':   { facades: 'strip' },
  'madring':     { facades: 'castile' },
  'yas-marina':  { kerb: ['#c81e1e', '#f2f2f2', '#1d5fbf', '#f2f2f2'], runoff: { band: [0.3, 1.55, 1.45] }, water: [{ mode: 'poly', points: YAS_MARINA_BASIN, margin: 1, edge: 3, quay: true }, { mode: 'poly', points: YAS_BAY_GULF, margin: 3, edge: 4, quay: true }], waterLevel: -0.55, shore: { w: [0.85, 0.05, 0.10], tint: [1.65, 1.56, 1.42] }, facades: 'yas', city: 0.28, skyline: 0.85 },
  'zandvoort':   { water: { mode: 'custom', mask: zandvoortSeaMask }, waterLevel: -0.55, shore: { w: [0, 0.04, 0.96], tint: [0.98, 0.89, 0.68] }, trees: 0.10, kinds: ['conifer', 'broadleaf'], terrain: zandvoortDunes, surface: zandvoortSurface, kerb: ['#e8731a', '#f2f2f2'], facades: 'dutch', city: 0.24, skyline: 0.16 },
  'jeddah':      { water: { mode: 'side', dir: [-1, 0] }, facades: 'gulf' },
  'miami':       { water: { mode: 'poly', points: MIAMI_SNAKE_CREEK, margin: 10, edge: 6, quay: true }, waterLevel: -0.45, waterClearTrees: 24, shore: { w: [0.40, 0.45, 0.15], tint: [0.96, 0.96, 0.86] }, mountains: 0, facades: 'pastel', city: 0.38, skyline: 0.88, runoff: { band: [0.35, 1.75, 1.6] } },
  'lusail':      { facades: 'lusail', city: 0.16, skyline: 0.68 },
  'sakhir':      { mountains: 0, facades: 'sakhir', city: 0.14, skyline: 0.48 },
  'mexico-city': { mountains: 0.45, facades: 'cdmx', city: 0.42, skyline: 0.92 },
  'shanghai':    { water: [{ mode: 'poly', points: SHANGHAI_INFIELD, margin: 8, edge: 6, quay: true }, { mode: 'poly', points: SHANGHAI_JADE_BASIN, margin: 8, edge: 6, quay: true }], waterLevel: -0.35, waterClearTrees: 26, shore: { w: [0.35, 0.50, 0.15], tint: [0.84, 0.88, 0.76] }, mountains: 0, facades: 'pudong', city: 0.38, skyline: 0.95 },
  'cota':        { mountains: 0.12, city: 0.10, skyline: 0.26, runoff: { band: [2.5, 0.42, 0.4], field: [2.7, 2.7, 2.65], far: [0.45, 0.75, 2.3] },
                   facades: { low: { stucco: 0.50, stone: 0.32, hotel: 0.18 }, tall: { glass: 0.72, hotel: 0.28 }, tallAt: 36, roof: 0.28, flat: '#cfc8ba', rise: 0.22,
                              tones: { stucco: ['#efe7d8', '#e3d6c0', '#dfd2ba', '#d6c3a8'], stone: ['#d6cbb8', '#c6b89e', '#dfd5c4', '#b89f82'], hotel: ['#ebe8e0', '#d8dde2', '#dfd7c8'], glass: ['#7fa6cf', '#6fb3b0', '#b89a78', '#93b4d6'] } } },
  'hungaroring': { mountains: 0.3, city: 0.13, skyline: 0.22,
                   facades: { low: { stucco: 0.64, stone: 0.24, hotel: 0.12 }, tall: { hotel: 0.65, stucco: 0.35 }, tallAt: 34, roof: 0.78, flat: '#c7a98a', rise: 0.20,
                              tones: { stucco: ['#f2e7cf', '#ebd6ae', '#e6c39c', '#f4efe2', '#dfc6a4'], stone: ['#d8cbb8', '#c9b8a0', '#e0d4c2'], hotel: ['#ede9e0', '#dcd8ce', '#e4d6c2'], glass: ['#88a8c4', '#9cb4c6'] } } },
  'barcelona':   { mountains: 0.55, city: 0.16, skyline: 0.24,
                   facades: { low: { stucco: 0.56, stone: 0.34, hotel: 0.10 }, tall: { hotel: 0.55, glass: 0.45 }, tallAt: 36, roof: 0.72, flat: '#d6c6b0', rise: 0.22,
                              tones: { stucco: ['#eddcc0', '#e6c496', '#f2ebdc', '#dfa47a', '#e8cfa6'], stone: ['#d68e68', '#ebdcc0', '#e0b682', '#c87c5c'], hotel: ['#efe9de', '#e2d9c8', '#dde2e6'], glass: ['#8eb4d6', '#b8cad8', '#c8bba0'] } } },
  'interlagos':  { water: { mode: 'poly', points: INTERLAGOS_LAGO, margin: 8, edge: 6, quay: true }, waterLevel: -0.25, waterClearTrees: 28, shore: { w: [0, 0.72, 0.28], tint: [0.76, 0.82, 0.62] }, mountains: 0.15, city: 0.36, skyline: 0.95, facades: 'paulista' },
  'suzuka':      { mountains: 0.6, city: 0.15, skyline: 0.20,
                   facades: { low: { stucco: 0.48, hotel: 0.36, stone: 0.16 }, tall: { hotel: 0.68, glass: 0.32 }, tallAt: 36, roof: 0.58, flat: '#b9bec4', rise: 0.22,
                              tones: { stucco: ['#ece9e1', '#dedcd4', '#e5dfd2', '#d2d5d8'], stone: ['#c9c7c0', '#b8b6b0', '#d6d1c6'], hotel: ['#f0efea', '#dce0e4', '#e6e2d8', '#cfd5dc'], glass: ['#7da4c6', '#8ab4c4', '#aab9c6'] } } },
  'red-bull-ring': { mountains: 1, city: 0.08, skyline: 0,
                     facades: { low: { stucco: 0.66, stone: 0.24, hotel: 0.10 }, tall: { stucco: 0.70, stone: 0.30 }, tallAt: 38, roof: 0.88, flat: '#8d8b86', rise: 0.14,
                                tones: { stucco: ['#f3efe4', '#ebe3d2', '#e4d8c0', '#f6f3eb'], stone: ['#cbc4b6', '#b8b0a2', '#d8d0c2'], hotel: ['#eeeae0', '#dfd9cc'] } } },
  'silverstone': { skyline: 0, trees: 0.25, city: 0.13,
                   facades: { low: { stone: 0.46, hotel: 0.36, stucco: 0.18 }, tall: { hotel: 0.60, glass: 0.40 }, tallAt: 38, roof: 0.48, flat: '#9fa6ad', rise: 0.16,
                              tones: { stone: ['#b8745e', '#c68a72', '#d6c8b0', '#c4b89e', '#a86956'], stucco: ['#ebe6dc', '#dfd9cc', '#d4d8dc'], hotel: ['#e2e6ea', '#d2d8de', '#e8e6e0', '#c4ccd4'], glass: ['#7ca4c4', '#98b4c8', '#b0c0cc'] } } },
  'spa':         { mountains: 0.3, city: 0.08, skyline: 0, kerb: ['#cf1f1f', '#f2c81c'], runoff: { band: [2.4, 0.42, 0.38], far: [0.42, 0.95, 0.5] },
                   facades: { low: { stone: 0.62, stucco: 0.30, hotel: 0.08 }, tall: { stone: 0.65, stucco: 0.35 }, tallAt: 38, roof: 0.86, flat: '#6f747c', rise: 0.14,
                              tones: { stone: ['#a9adb2', '#959aa0', '#bcb9b0', '#c9beae', '#8b9098'], stucco: ['#eae6dc', '#dcd7cc', '#d0cdc4'], hotel: ['#e2e0da', '#cfd4d8'] } } },
  'monza':       { kerb: ['#c81e1e', '#f2f2f2', '#1e8c46', '#f2f2f2'], city: 0.12, skyline: 0.38, facades: 'lombardy' }, // red, white and green
  'sepang':      { water: [{ mode: 'poly', points: SEPANG_T3_INFIELD, margin: 8, edge: 6, quay: true }, { mode: 'poly', points: SEPANG_T3_OUTER, margin: 9, edge: 6, quay: true }], waterLevel: -0.25, waterClearTrees: 28, shore: { w: [0, 0.74, 0.26], tint: [0.74, 0.82, 0.58] }, kinds: ['palm', 'palm', 'broadleaf'], mountains: 0.2, city: 0.12, skyline: 0.22,
                   facades: { low: { hotel: 0.44, stucco: 0.38, glass: 0.18 }, tall: { glass: 0.64, hotel: 0.36 }, tallAt: 34, roof: 0.42, flat: '#cfd5da', rise: 0.22,
                              tones: { stucco: ['#f2efe6', '#e6e0d2', '#ebe4d4', '#dce2e6'], hotel: ['#f4f3ee', '#e2e6ea', '#e8e2d6'], glass: ['#6eb4b8', '#7fa6cf', '#98c4cc', '#b8cad6'] } } },
};

// Per-circuit ground biome, natural turf/earth tints, and painted run-off aprons (merged after CIRCUIT, before placeCfg).
// Kept separate from CIRCUIT water/facade specs to avoid cross-discipline collisions.
const CIRCUIT_GROUND = {
  'albert-park':   { groundTint: [0.85, 0.91, 0.76] },
  'montreal':      { groundTint: [0.82, 0.89, 0.75] },
  'yas-marina':    { ground: 'sand', groundTint: [1.08, 0.96, 0.76], runoff: { band: [0.38, 1.12, 1.38], field: [0.34, 0.92, 1.16], turf: [1.26, 1.14, 0.94] } },
  'zandvoort':     { ground: 'dry',  groundTint: [1.14, 1.02, 0.80] },
  'miami':         { groundTint: [0.84, 0.91, 0.74], runoff: { band: [0.42, 1.22, 1.40], field: [0.34, 0.96, 1.16] } },
  'sakhir':        { groundTint: [1.08, 0.95, 0.75], runoff: { band: [1.52, 0.38, 0.34], turf: [1.26, 1.14, 0.94] } },
  'lusail':        { groundTint: [1.10, 0.97, 0.76], runoff: { band: [1.50, 0.38, 0.34], turf: [1.28, 1.16, 0.96] } },
  'shanghai':      { groundTint: [0.84, 0.89, 0.75], runoff: { band: [1.54, 0.36, 0.32], field: [0.64, 0.72, 0.88], far: [1.48, 0.36, 0.32] } },
  'cota':          { groundTint: [0.96, 0.92, 0.72], runoff: { band: [1.68, 0.36, 0.32], field: [1.56, 1.54, 1.48], far: [0.36, 0.62, 1.48] } },
  'spa':           { groundTint: [0.78, 0.86, 0.70], runoff: { band: [1.54, 0.40, 0.34], far: [0.46, 0.80, 0.44] } },
  'barcelona':     { groundTint: [0.98, 0.91, 0.70], runoff: { band: [1.44, 0.42, 0.36] } },
  'hungaroring':   { groundTint: [0.96, 0.91, 0.71], runoff: { band: [1.42, 0.40, 0.36] } },
  'red-bull-ring': { groundTint: [0.80, 0.89, 0.72], runoff: { band: [1.50, 0.38, 0.34] } },
  'silverstone':   { groundTint: [0.82, 0.89, 0.74], runoff: { band: [0.46, 0.56, 0.74] } },
  'suzuka':        { groundTint: [0.82, 0.88, 0.73] },
  'monza':         { groundTint: [0.83, 0.89, 0.74] },
  'interlagos':    { groundTint: [0.88, 0.90, 0.72], runoff: { band: [0.42, 0.86, 0.50] } },
  'mexico-city':   { groundTint: [0.92, 0.90, 0.72], runoff: { band: [0.48, 0.76, 0.52] } },
  'sepang':        { groundTint: [0.82, 0.90, 0.68] },
};

// Supporter colours seen in clusters in the stands (plain colours only, no marks)
const FANS = {
  'monza': ['#c4161c', '#c4161c', '#d8261c'], 'zandvoort': ['#f07c12', '#f07c12', '#e8731a'], 'red-bull-ring': ['#f07c12', '#1f2f6a', '#f07c12'],
  'spa': ['#f07c12', '#c4161c', '#f07c12'], 'silverstone': ['#e9730c', '#16a08a', '#c4161c', '#1f3f7a'], 'albert-park': ['#e9730c', '#c4161c', '#e9730c'],
  'suzuka': ['#c4161c', '#e6e4de', '#1f3f7a'], 'interlagos': ['#f2c21a', '#1f8f4a', '#c4161c'], 'mexico-city': ['#1f8f4a', '#c4161c', '#1f2f6a'],
  'barcelona': ['#c4161c', '#1f7f6a', '#e3b21a'], 'montreal': ['#c4161c', '#16a08a', '#c4161c'], 'hungaroring': ['#f07c12', '#c4161c', '#1f3f7a'],
  'cota': ['#c4161c', '#e9730c', '#1f2f6a'], 'miami': ['#e9730c', '#16a08a', '#c4161c'], 'shanghai': ['#c4161c', '#c4161c', '#e9730c'],
};

// Facade mixes: weights per style for low-rise and for towers (above tallAt metres), wall tints per style (sRGB hex,
// multiplied into the tile), share of low-rise with a pitched terracotta roof, flat roof tint.
const GLASS = ['#7fa6cf', '#6fb3b0', '#b89a78', '#b7c2cc', '#4f6072', '#7fb79a', '#93b4d6'];
const FACADES = {
  plain:   { low: { stone: 0.45, stucco: 0.3, hotel: 0.25 }, tall: { glass: 0.7, hotel: 0.3 }, tallAt: 38, roof: 0.15,
             tones: { stucco: ['#e6dfd0', '#d6d2c8', '#e2d2b8', '#cfc6b8'], stone: ['#d6cfc2', '#bdb8ae', '#d9cdb6', '#b8937c'], hotel: ['#e9e8e3', '#d3d8dc', '#dfd6c6'], glass: GLASS } },
  blocks:  { low: { hotel: 0.5, stucco: 0.5 }, tall: { hotel: 0.7, glass: 0.3 }, tallAt: 38, roof: 0.2,
             tones: { stucco: ['#ebe5d8', '#dcd6c8', '#e6d3b6'], hotel: ['#f0eee8', '#e2ddd0', '#d6dade', '#ead9c4'], glass: GLASS } },
  riviera: { low: { stucco: 0.84, stone: 0.16 }, tall: { stucco: 0.55, hotel: 0.45 }, tallAt: 40, roof: 0.62, flat: '#d9d3c6', rise: 0.4,
             tones: { stucco: ['#f4e8cf', '#f0dcae', '#f1d3c0', '#eec0a6', '#f5e6b4', '#f7f2e8', '#eab49c', '#f3d6b0', '#f0e0bc', '#ecc892', '#f6eede'], stone: ['#e6d9bd', '#d8c7a6', '#ecdcc0'], hotel: ['#f5ecd8', '#f0dcc0', '#f1d6c6', '#f3ead9', '#ecd9b8'] } },
  oldtown: { low: { stone: 0.8, stucco: 0.2 }, tall: { glass: 0.8, hotel: 0.2 }, tallAt: 44, roof: 0.3, flat: '#c9bfa8',
             tones: { stone: ['#d9c39a', '#cdb68c', '#e2d0aa', '#c2a67c', '#e8dcc0'], stucco: ['#e6d8bc', '#d8c8a8'], hotel: ['#e4dccb', '#d5d9dc'], glass: ['#7fa6cf', '#6fb3b0', '#b7c2cc', '#c9a777', '#4f6072'] } },
  tropic:  { low: { stone: 0.34, hotel: 0.4, glass: 0.26 }, tall: { glass: 0.62, hotel: 0.38 }, tallAt: 40, roof: 0.35,
             tones: { stone: ['#efeadb', '#e2d6bc', '#d9d9d2', '#e6c9b0'], hotel: ['#e8e6e0', '#d6dade', '#e0d4c0'], glass: ['#7fa6cf', '#6fb3b0', '#7fb79a', '#4f6072', '#b7c2cc', '#93b4d6'] } },
  strip:   { low: { hotel: 0.72, glass: 0.28 }, tall: { hotel: 0.74, glass: 0.26 }, tallAt: 40, roof: 0, night: [0.42, 0.34],
             tones: { hotel: ['#f0c463', '#e9e2cf', '#c84a3a', '#3f9f86', '#7a5fc0', '#e39a4a', '#4a7fd0', '#e7b7c8'], glass: ['#c9a054', '#3a4a60', '#6fb7c9', '#b06fc0'] } },
  pastel:  { low: { stucco: 0.72, hotel: 0.28 }, tall: { glass: 0.52, hotel: 0.48 }, tallAt: 32, roof: 0.08, flat: '#e6e2d8', rise: 0.95,
             tones: { stucco: ['#a6e2d0', '#f7b8c4', '#aed6f4', '#f8e6a2', '#f7f3eb', '#f8c698', '#92d8d4'], hotel: ['#f7f4ee', '#d6eee9', '#f7dfd0', '#e2eef6', '#f4e8ce'], glass: ['#6ec2d4', '#58b4b8', '#84c2e0', '#a8d4dc', '#c2d6de'] } },
  castile: { low: { stone: 0.56, stucco: 0.44 }, tall: { glass: 0.72, hotel: 0.28 }, tallAt: 46, roof: 0.58, flat: '#dbd2c2', rise: 0.85,
             tones: { stone: ['#d68e68', '#ebdcc0', '#e0b682', '#c87c5c', '#f0e7d6'], stucco: ['#eddcc0', '#e6c496', '#f2ebdc', '#dfa47a'], hotel: ['#efe9de', '#e2d9c8', '#dde2e6'], glass: ['#8eb4d6', '#b8cad8', '#c8bba0', '#7ca0c4', '#a8c2d6'] } },
  gulf:    { low: { stucco: 0.7, hotel: 0.3 }, tall: { glass: 0.68, hotel: 0.32 }, tallAt: 38, roof: 0, flat: '#ddd6c6',
             tones: { stucco: ['#f2ecdf', '#e7dcc4', '#ddceb0', '#f5f2ea'], hotel: ['#eeeae0', '#e0d6c2', '#d9dde0'], glass: ['#7fa6cf', '#6fb3b0', '#b7c2cc', '#c9a777', '#93b4d6'] } },
  yas:     { low: { hotel: 0.46, stucco: 0.34, glass: 0.20 }, tall: { glass: 0.56, hotel: 0.44 }, tallAt: 34, roof: 0, flat: '#e8e1d2', rise: 0.95, night: [0.42, 0.30],
             tones: { stucco: ['#f6f0e4', '#efe5d0', '#e8d8bc', '#f8f4ec'], hotel: ['#f5f1e8', '#ece2ce', '#e4e8ec', '#f0e4cc'], glass: ['#94bdd8', '#7cc4c4', '#d4be96', '#b8ccd8', '#8ab8d4'] } },
  cdmx:    { low: { stucco: 0.62, stone: 0.22, hotel: 0.16 }, tall: { glass: 0.68, hotel: 0.32 }, tallAt: 34, roof: 0.08, flat: '#d4c8b6', rise: 1.05,
             tones: { stucco: ['#e8c79c', '#dd9d7c', '#ebd8b0', '#d47f64', '#e4d8c8', '#c99c72'], stone: ['#c8b6a2', '#b89b82', '#d4c4ae', '#a88a74'], hotel: ['#e8e2d6', '#d9cbb8', '#d2d6d8'], glass: ['#6aa6b8', '#84b4c8', '#b89a74', '#78a898', '#9eb4c4'] } },
  pudong:  { low: { hotel: 0.46, glass: 0.34, stucco: 0.20 }, tall: { glass: 0.78, hotel: 0.22 }, tallAt: 32, roof: 0, flat: '#d2d8de', rise: 1.25,
             tones: { stucco: ['#e4e2dc', '#d6d8dc', '#e8decb', '#c8d0d6'], hotel: ['#eef0f2', '#dce2e8', '#e6dfd2', '#cfd8e0'], glass: ['#7eb4d6', '#68b0b8', '#9ac2dc', '#c2ced8', '#b8a888', '#78a2c4'] } },
  dutch:   { low: { stone: 0.54, stucco: 0.34, hotel: 0.12 }, tall: { hotel: 0.78, stone: 0.14, stucco: 0.08 }, tallAt: 38, roof: 0.78, flat: '#d4cec4', rise: 0.22,
             tones: { stone: ['#b86852', '#c97e64', '#a85d4b', '#d4a684', '#c28a6c', '#d8cab6'], stucco: ['#f2ece0', '#e8dfd0', '#dfd8ca', '#ebe2cc', '#d8e2e6'], hotel: ['#eef0ee', '#e2e5e6', '#e8dfd2', '#d2dce2'], glass: ['#8aaec4', '#a2bcc8', '#b8cad2'] } },
  melbourne: { low: { stucco: 0.46, stone: 0.32, hotel: 0.22 }, tall: { glass: 0.78, hotel: 0.22 }, tallAt: 32, roof: 0.30, flat: '#cfd4d8', rise: 1.15,
               tones: { stucco: ['#efe8dc', '#e4dccb', '#d9d3c6', '#ebdec6'], stone: ['#c8c4bc', '#b6b4b0', '#d6cfc2', '#9e9c9a'], hotel: ['#ecece8', '#d8dfe4', '#e4dcd0', '#cdd6dc'], glass: ['#7eb0d4', '#6ab0b4', '#b4c4d2', '#c6b08c', '#5e768c', '#88bcd0'] } },
  montreal:  { low: { stone: 0.56, stucco: 0.24, hotel: 0.20 }, tall: { glass: 0.68, hotel: 0.32 }, tallAt: 34, roof: 0.24, flat: '#9aa0a6', rise: 1.05,
               tones: { stone: ['#cec7ba', '#bab3a6', '#d8d2c6', '#9e6a56', '#b89680'], stucco: ['#e6e0d4', '#d8d2c6', '#e0d5c2'], hotel: ['#e2e0da', '#cfd4d8', '#dcd5c8', '#c6ccd2'], glass: ['#7298b8', '#608c98', '#a6b6c4', '#9e8c74', '#4e647a', '#86acc6'] } },
  paulista:  { low: { stucco: 0.54, hotel: 0.46 }, tall: { hotel: 0.74, stucco: 0.14, glass: 0.12 }, tallAt: 26, roof: 0.36, flat: '#cdc5b6', rise: 1.12,
               tones: { stucco: ['#efe7d6', '#dfd6c4', '#e4b696', '#e6cfa2', '#d6d2c8', '#dfb496'], hotel: ['#f2ede2', '#e4dccb', '#d4dade', '#e8ccb0', '#dfd9ce', '#cbd4dc'], glass: ['#78a4be', '#8cb4c2', '#a8b8c4', '#b89e7c'] } },
  lombardy:  { low: { stucco: 0.62, stone: 0.38 }, tall: { stucco: 0.60, stone: 0.40 }, tallAt: 26, roof: 0.85, flat: '#b87654', rise: 0.28,
               tones: { stucco: ['#e8c88a', '#d68f68', '#efe5d0', '#e4bc92', '#dfd2b8', '#ece0c4'], stone: ['#d6cbb8', '#c6b69e', '#dfd5c4', '#c49678'] } },
  sakhir:    { low: { stucco: 0.56, hotel: 0.36, glass: 0.08 }, tall: { glass: 0.62, hotel: 0.38 }, tallAt: 32, roof: 0, flat: '#e6dcc8', rise: 0.95, night: [0.50, 0.26],
               tones: { stucco: ['#f5ecd9', '#eadac0', '#dfcca8', '#f7f2e6'], hotel: ['#f3ede2', '#e8dac2', '#dfe2e6', '#efe2ca'], glass: ['#88b4d0', '#76b8b4', '#d2b486', '#bac8d4', '#9bc2da'] } },
  lusail:    { low: { hotel: 0.44, stucco: 0.36, glass: 0.20 }, tall: { glass: 0.76, hotel: 0.24 }, tallAt: 30, roof: 0, flat: '#e8e2d6', rise: 1.25, night: [0.52, 0.26],
               tones: { stucco: ['#f6f2e8', '#ece2ce', '#e2d4b8', '#f8f5ee'], hotel: ['#f4f1ea', '#e8dfd0', '#dce4ea', '#eee3cc'], glass: ['#84bcd6', '#6ec0bc', '#d4b888', '#c0ceda', '#94c6e0'] } },
};

// placeCfg: optional overrides from the circuit's place module (js/scenery/places/<id>.js, see docs/PLACES.md)
export function sceneryFor(circuit, path, quality, placeCfg = null) {
  const th = circuit.theme || {}, pc = placeCfg || {};
  const setting = SETTINGS[pc.setting] ? pc.setting : SETTINGS[th.setting] ? th.setting : 'park';
  const cc = { ...(CIRCUIT[circuit.id] || {}), ...(CIRCUIT_GROUND[circuit.id] || {}), ...pc };
  const base = { ...SETTINGS[setting] };
  for (const k of ['relief', 'curtain']) if (pc[k] !== undefined) base[k] = pc[k];
  if (cc.ground !== undefined && GROUND[cc.ground]) base.ground = cc.ground;
  if (pc.ground !== undefined && !GROUND[pc.ground]) console.warn('[place] unknown ground "' + pc.ground + '" for ' + circuit.id + ' (use ' + Object.keys(GROUND).join(', ') + ')');
  const time = th.time === 'night' ? 'night' : th.time === 'dusk' ? 'dusk' : 'day';
  const gr = GROUND[base.ground];
  const bb = path.bbox, cx = (bb.minX + bb.maxX) / 2, cz = (bb.minZ + bb.maxZ) / 2;
  const scn = {
    id: circuit.id, setting, time, night: time === 'night', dusk: time === 'dusk', quality, walls: !!th.walls,
    seed: hashStr(circuit.id) % 9973, landmarks: th.landmarks || [],
    ground: base.ground, groundW: gr.w, groundTint: gr.tint, relief: base.relief,
    trees: base.trees, curtain: base.curtain, skyline: base.skyline, mountains: base.mountains,
    kerb: cc.kerb || ['#c81e1e', '#f2f2f2'], runoff: cc.runoff || null, rail: !!cc.rail,
    centre: [cx, cz], waterY: bb.minY - 1.6, water: null,
    shoreW: [0, 0, 1], shoreTint: [0.75, 0.7, 0.6],
  };
  // sun: low-ish side light across the main straight so the grid is nicely modelled
  const h0 = path.at(0).h;
  scn.sunAzimuth = h0 + (path.pit.sign > 0 ? -1 : 1) * 2.2;     // light comes from behind the grandstand side, slightly ahead
  // tunnels: a corner called "Tunnel" is covered from just after the corner before it to well before the next one
  scn.tunnels = [];
  const cs = circuit.corners || [];
  for (let q = 0; q < cs.length; q++) {
    if (!/tunnel/i.test(cs[q].name || '') || cs.length < 3) continue;
    const prev = cs[(q + cs.length - 1) % cs.length], next = cs[(q + 1) % cs.length];
    const from = prev.s + 70, to = next.s - 200;
    if (to - from > 80) scn.tunnels.push({ from, to, height: 6.2 });
  }
  scn.inTunnel = (s, pad = 0) => { for (const t of scn.tunnels) if (s > t.from - pad && s < t.to + pad) return true; return false; };
  if (cc.waterLevel !== undefined) scn.waterY = cc.waterLevel;
  if (cc.water) {
    // one spec or a list of them (sea on one side plus a lake, for example): the masks are combined
    const specs = (Array.isArray(cc.water) ? cc.water : [cc.water]).filter(Boolean), masks = specs.map(sp => makeWater(sp, path, scn, cs));
    scn.water = masks.length === 1 ? masks[0] : masks.length ? (x, z, d) => { let m = 0; for (const f of masks) { const v = f(x, z, d); if (v > m) m = v; } return m; } : null;
    if (specs.some(sp => sp.harbour || sp.quay)) { scn.shoreW = [1, 0, 0]; scn.shoreTint = [1.9, 1.85, 1.7]; scn.quay = 26; }
  }
  scn.facades = typeof cc.facades === 'object' && cc.facades ? { ...FACADES.plain, ...cc.facades } : FACADES[cc.facades] || FACADES.plain;
  scn.fans = cc.fans || FANS[circuit.id] || ['#c4161c', '#e9730c', '#1f3f7a'];
  if (cc.groundTint) scn.groundTint = cc.groundTint;
  if (cc.sky) scn.sky = cc.sky;                                  // overrides for the sky and light preset (environment.js)
  if (cc.sunAzimuth !== undefined) scn.sunAzimuth = cc.sunAzimuth;
  if (cc.margin !== undefined) scn.margin = Math.max(300, Math.min(1600, cc.margin));
  if (cc.stands !== undefined) scn.stands = cc.stands;
  if (cc.genericLandmarks !== undefined) scn.genericLandmarks = cc.genericLandmarks;
  if (cc.yachts !== undefined) scn.yachts = cc.yachts;
  if (cc.shore) { scn.shoreW = cc.shore.w || scn.shoreW; scn.shoreTint = cc.shore.tint || scn.shoreTint; }
  if (cc.mountains !== undefined) scn.mountains = cc.mountains;
  if (cc.skyline !== undefined) scn.skyline = cc.skyline;
  if (cc.kinds || cc.trees !== undefined) scn.trees = { density: cc.trees !== undefined ? cc.trees : base.trees.density, kinds: cc.kinds || base.trees.kinds };
  // how built-up the surroundings are: 1 = city blocks to the barriers, fractions = low-rise beyond 240 m
  scn.city = cc.city !== undefined ? cc.city : base.skyline >= 1 ? 1 : setting === 'stadium' ? 0.22 : setting === 'coastal' ? 0.12 : 0;
  if (cc.hill) {
    const [dx, dz] = cc.hill.dir, len = Math.hypot(dx, dz), ux = dx / len, uz = dz / len;
    let maxP = -Infinity; for (let i = 0; i < path.n; i++) maxP = Math.max(maxP, path.px[i] * ux + path.pz[i] * uz);
    scn.farShape = (x, z, d) => Math.min(cc.hill.cap, Math.max(0, (x * ux + z * uz) - maxP + 40) * cc.hill.grade) * Math.min(1, Math.max(0, (d - 20) / 60));
  }
  // free-form extra relief from the place module: metres added to the regional terrain at (x, z); d = distance to the track walls
  if (typeof cc.terrain === 'function') { const hillF = scn.farShape, extra = cc.terrain; scn.farShape = (x, z, d) => (hillF ? hillF(x, z, d) : 0) + (extra(x, z, d) || 0) * Math.min(1, Math.max(0, (d - 12) / 50)); }
  if (typeof cc.tint === 'function') scn.tint = cc.tint;
  // built-up ground: light paving beside the track and under the blocks, planted patches between them, and green
  // hillsides wherever the land climbs away from the circuit
  if (base.ground === 'urban') {
    const pave = cc.pave || [1.9, 1.86, 1.76], green = cc.green || 0.45, sdu = scn.seed + 3, o = { w: [1, 0, 0], t: [1, 1, 1] };
    const s01 = t => { t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); };
    scn.surface = (x, z, d) => {
      const hill = scn.farShape ? s01(scn.farShape(x, z, d) / 22) : 0;
      const n = fbmLite(x / 150 + 9.2, z / 150 - 3.4, sdu), park = Math.max(hill * (0.72 + 0.28 * s01((n - 0.3) * 4)), s01((n - (0.72 - 0.14 * green)) * 9)) * s01((d - 24) / 26);
      const rock = hill * s01((fbmLite(x / 60 - 4, z / 60 + 8, sdu + 7) - 0.62) * 10) * 0.7;
      const m = fbmLite(x / 45 + 1.3, z / 45 + 6.1, sdu + 2), pv = 0.86 + 0.28 * m;
      o.w[0] = 1 - park; o.w[1] = park * (1 - rock); o.w[2] = park * rock;
      for (let q = 0; q < 3; q++) o.t[q] = pave[q] * pv * (1 - park) + park * ((1 - rock) * [0.86, 0.95, 0.72][q] + rock * [1.0, 0.94, 0.82][q]);
      return o;
    };
  }
  // woodland comes in patches with clearings
  const sd = scn.seed, td = scn.trees.density;
  // woods are dense inside and stop at a fairly sharp edge; td sets how much of the land they cover
  scn.treeMask = (x, z) => { const m = fbmLite(x / 260 + 3.1, z / 260 - 7.7, sd); return Math.min(1, Math.max(0, (m - (0.74 - 0.42 * td)) * 9)); };
  // place module: where the woods are. treeMask(x, z) -> 0..1 replaces the noise patches (1 = wood, 0 = open)
  if (typeof cc.treeMask === 'function') scn.treeMask = cc.treeMask;
  // Keep lakeside / riverside banks open where water runs right alongside the circuit
  if (cc.waterClearTrees && scn.water) {
    const tm = scn.treeMask, wf = scn.water;
    const buf = typeof cc.waterClearTrees === 'number' ? cc.waterClearTrees : 0;
    scn.treeMask = buf > 0
      ? (x, z) => (wf(x, z, 60) > 0.05 || wf(x + buf, z, 60) > 0.15 || wf(x - buf, z, 60) > 0.15 || wf(x, z + buf, 60) > 0.15 || wf(x, z - buf, 60) > 0.15) ? 0 : tm(x, z)
      : (x, z) => wf(x, z, 60) > 0.05 ? 0 : tm(x, z);
  }
  if (typeof cc.surface === 'function') scn.surface = cc.surface;
  return scn;
}

function makeWater(spec, path, scn, corners = []) {
  const n = path.n, px = path.px, pz = path.pz;
  const s01 = t => { t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); };
  const base = makeOpenWater(spec, path, s01);
  if (!spec.harbour) return base;
  // harbour basin: the pocket enclosed by the left side of a stretch of track, open towards the sea
  const at = ([num, off]) => { const c = corners.find(k => k.n === num); return c ? c.s + off : null; };
  const s0 = at(spec.harbour.from), s1 = at(spec.harbour.to);
  if (s0 === null || s1 === null || s1 <= s0) return base;
  const [dx, dz] = spec.dir, len = Math.hypot(dx, dz), ux = dx / len, uz = dz / len, poly = [], p = {};
  for (let s = s0; s <= s1; s += 6) { const i = Math.round(s / path.ds) % n; path.toWorld(s, path.lay.wall[0][i] + 3, p); poly.push([p.x, p.z]); }
  const a = poly[0], b = poly[poly.length - 1];
  poly.push([b[0] + ux * 900, b[1] + uz * 900], [a[0] + ux * 900, a[1] + uz * 900]);
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const q of poly) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); z0 = Math.min(z0, q[1]); z1 = Math.max(z1, q[1]); }
  return (x, z, d) => {
    const w = base(x, z, d);
    if (w >= 1 || d < 9 || x < x0 || x > x1 || z < z0 || z > z1) return w;
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const zi = poly[i][1], zj = poly[j][1];
      if ((zi > z) !== (zj > z) && x < (poly[j][0] - poly[i][0]) * (z - zi) / (zj - zi) + poly[i][0]) inside = !inside;
    }
    return inside ? Math.max(w, s01((d - 9) / 12)) : w;
  };
}

function makeOpenWater(spec, path, s01) {
  const n = path.n, px = path.px, pz = path.pz;
  // place modules: any function, or one or more polygons [[x, z], ...] in world metres (water inside, never closer than `margin` to the walls)
  if (typeof spec === 'function') return spec;
  if (spec.mode === 'custom' && typeof spec.mask === 'function') return spec.mask;
  if (spec.mode === 'poly') {
    const polys = (Array.isArray(spec.points[0][0]) ? spec.points : [spec.points]).map(pts => {
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (const q of pts) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); z0 = Math.min(z0, q[1]); z1 = Math.max(z1, q[1]); }
      return { pts, x0, x1, z0, z1 };
    });
    const margin = spec.margin === undefined ? 12 : spec.margin, edge = spec.edge || 14;
    return (x, z, d) => {
      if (d < margin) return 0;
      for (const P of polys) {
        if (x < P.x0 || x > P.x1 || z < P.z0 || z > P.z1) continue;
        let inside = false; const pts = P.pts;
        for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
          const zi = pts[i][1], zj = pts[j][1];
          if ((zi > z) !== (zj > z) && x < (pts[j][0] - pts[i][0]) * (z - zi) / (zj - zi) + pts[i][0]) inside = !inside;
        }
        if (inside) return s01((d - margin) / edge);
      }
      return 0;
    };
  }
  if (spec.mode === 'inside' || spec.mode === 'outside') {
    // point-in-polygon against the centreline; optional dry keep-out polygons (e.g. pit paddock peninsulas)
    const step = 3, wantInside = spec.mode === 'inside', edge = spec.edge || 30;
    const dryPolys = spec.dry ? spec.dry.map(pts => {
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (const q of pts) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); z0 = Math.min(z0, q[1]); z1 = Math.max(z1, q[1]); }
      return { pts, x0, x1, z0, z1 };
    }) : null;
    return (x, z, d) => {
      if (d < spec.margin) return 0;
      if (dryPolys) {
        for (const P of dryPolys) {
          if (x >= P.x0 && x <= P.x1 && z >= P.z0 && z <= P.z1 && ptInPoly(P.pts, x, z)) return 0;
        }
      }
      let inside = false;
      for (let i = 0, j = n - step; i < n; j = i, i += step) {
        const zi = pz[i], zj = pz[j % n];
        if ((zi > z) !== (zj > z) && x < (px[j % n] - px[i]) * (z - zi) / (zj - zi) + px[i]) inside = !inside;
      }
      return inside === wantInside ? s01((d - spec.margin) / edge) : 0;
    };
  }
  if (spec.mode === 'around') return (x, z, d) => s01((d - spec.margin) / 40);
  // shoreline: a line across the map, water on the dir side (starting `far` metres beyond the outermost track point)
  const [dx, dz] = spec.dir, len = Math.hypot(dx, dz), ux = dx / len, uz = dz / len, far = spec.far === undefined ? -60 : spec.far;
  let maxP = -Infinity; for (let i = 0; i < n; i++) maxP = Math.max(maxP, px[i] * ux + pz[i] * uz);
  return (x, z, d) => d < 25 ? 0 : s01(((x * ux + z * uz) - (maxP + far) + 40) / 80) * s01((d - 25) / 40);
}

function fbmLite(x, z, seed) {
  const h = (ix, iz) => { let v = Math.imul(ix, 374761393) ^ Math.imul(iz, 668265263) ^ Math.imul(seed + 5, 2147483647); v = Math.imul(v ^ (v >>> 13), 1274126177); return ((v ^ (v >>> 16)) >>> 0) / 4294967296; };
  let s = 0, a = 0.5, nrm = 0;
  for (let o = 0; o < 3; o++) {
    const ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz, ux = fx * fx * (3 - 2 * fx), uz = fz * fz * (3 - 2 * fz);
    const p = h(ix, iz), q = h(ix + 1, iz), r = h(ix, iz + 1), t = h(ix + 1, iz + 1);
    s += a * (p + (q - p) * ux + (r - p) * uz + (p - q - r + t) * ux * uz); nrm += a; a *= 0.5; x = x * 2.03 + 11.7; z = z * 2.03 - 4.3;
  }
  return s / nrm;
}

// ------------------------------------------------------------------ waterfront geometry & Zandvoort dune helpers
function ptInPoly(pts, x, z) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const zi = pts[i][1], zj = pts[j][1];
    if ((zi > z) !== (zj > z) && x < (pts[j][0] - pts[i][0]) * (z - zi) / (zj - zi) + pts[i][0]) inside = !inside;
  }
  return inside;
}

// Zandvoort: curved NNE-SSW North Sea shoreline (parallel to main straight, clearing Zandvoort beach pavilions)
function zS01(t) { t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); }
function zandvoortCoastX(z) {
  // Base NNE-SSW beach line (~28 deg E of N, clearly visible past Tarzan & Main Straight); bows seaward past town pavilions (z = 140..460)
  const base = -442 - 0.56 * z;
  const townBulge = zS01((z - 60) / 135) * (1 - zS01((z - 460) / 180));
  return base - townBulge * 210;
}
function zandvoortSeaMask(x, z, d) {
  if (d < 18) return 0;
  const cx = zandvoortCoastX(z);
  const w = zS01((cx - x) / 36);
  return w > 0 ? w * zS01((d - 18) / 20) : 0;
}
function zandvoortDunes(x, z) {
  const cx = zandvoortCoastX(z);
  const inland = zS01((x - cx - 125) / 155);
  if (inland <= 0) return 0;
  // Keep town promenade & seaward exit corridor around Grand Hotel (-645, 325) gentle while sculpting dunes around circuit & infield
  const townFlat = 1 - 0.90 * zS01((-455 - x) / 90) * zS01((z - 110) / 70) * (1 - zS01((z - 460) / 70));
  const ridge = fbmLite(x / 185 + 2.4, z / 150 - 1.7, 711);
  const ripples = fbmLite(x / 68 - 4.1, z / 54 + 3.2, 719);
  const eastBoost = 1 + 0.55 * zS01((x + 60) / 360);
  return Math.max(0, (ridge - 0.26) * 14.5 + (ripples - 0.45) * 4.2) * inland * townFlat * eastBoost;
}
const _zSurf = { w: [0, 0.2, 0.8], t: [1, 1, 1] };
function zandvoortSurface(x, z, d, y) {
  const cx = zandvoortCoastX(z);
  const beach = 1 - zS01((x - cx - 25) / 125);
  const n1 = fbmLite(x / 110 + 3.2, z / 95 - 2.1, 733);
  const n2 = fbmLite(x / 34 - 1.4, z / 38 + 5.6, 741);
  // Silvery-olive marram grass tufts across sculpted sand dunes, fading to pale beach sand near the surf
  const duneClump = zS01((n1 * 0.65 + n2 * 0.35 - 0.34) * 2.8) * (1 - beach) * zS01((d - 8) / 18);
  const marram = duneClump * (0.48 + 0.44 * zS01((y - 2.0) / 7.0));
  const gW = marram * 0.72;
  const sW = 1 - gW;
  // Warm pale North Sea dune sand blended with muted silvery-olive marram grass tint
  const sandR = 1.13 - beach * 0.06, sandG = 1.03 - beach * 0.05, sandB = 0.80 - beach * 0.04;
  const marR = 0.68, marG = 0.80, marB = 0.54;
  _zSurf.w[0] = 0; _zSurf.w[1] = gW; _zSurf.w[2] = sW;
  _zSurf.t[0] = sandR * sW + marR * gW;
  _zSurf.t[1] = sandG * sW + marG * gW;
  _zSurf.t[2] = sandB * sW + marB * gW;
  return _zSurf;
}
