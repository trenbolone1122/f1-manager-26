// Circuit-to-biome species palettes, per-circuit placement rules, trunk colliders,
// natural grove tinting, and terrain-matched verge ground albedo.
// Owned by Circuit foliage artist (/root/aero_modeler).
//
// Rules enforced by nature.js (read-only contract):
// - Keep tree species count per circuit <= 4 (high/ultra) and <= 3 (low/med) via
//   QUALITY_CFG.treeSpeciesCap to stay inside draw-call ceilings.
// - Every species referenced here must exist in FLORA_CATALOG (js/drive/world/flora/index.js).

import { fbm } from '../../../scenery/batch.js';

// Solid trunk collider dimensions per tree species (metres at prototype scale 1.0).
// Emitted into world.solids for Rapier WASM collision; grass & soft bushes stay non-solid.
export const TRUNK_COLLIDER = {
  // Canonical generic procedural family
  tree_broad_spreading:     { r: 0.50, h: 5.8 },
  tree_broad_tall:          { r: 0.42, h: 6.5 },
  tree_conifer_spruce:      { r: 0.36, h: 7.0 },
  // Legacy species aliases (kept for compatibility with circuit metadata)
  conifer_spruce_a:   { r: 0.34, h: 7.0 },
  conifer_spruce_b:   { r: 0.28, h: 6.0 },
  conifer_pine:       { r: 0.30, h: 6.5 },
  conifer_stone_pine: { r: 0.34, h: 6.0 },
  conifer_cypress:    { r: 0.22, h: 5.5 },
  broadleaf_oak_a:    { r: 0.48, h: 5.5 },
  broadleaf_oak_b:    { r: 0.52, h: 5.8 },
  broadleaf_beech:    { r: 0.44, h: 6.0 },
  broadleaf_birch:    { r: 0.22, h: 6.0 },
  broadleaf_poplar:   { r: 0.34, h: 6.5 },
  broadleaf_olive:    { r: 0.36, h: 3.2 },
  palm_date:          { r: 0.28, h: 7.0 },
  palm_fan:           { r: 0.26, h: 7.5 },
  palm_coconut:       { r: 0.24, h: 7.0 },
  palm_royal:         { r: 0.30, h: 8.0 },
  desert_ghaf:              { r: 0.34, h: 4.5 },
  desert_tamarisk:          { r: 0.28, h: 3.2 },
  tropical_rain_tree:       { r: 0.56, h: 6.5 },
  broadleaf_holm_oak:       { r: 0.44, h: 5.0 },
  broadleaf_plane:          { r: 0.48, h: 6.8 },
  broadleaf_eucalyptus:     { r: 0.42, h: 8.5 },
  broadleaf_jacaranda:      { r: 0.36, h: 5.5 },
  broadleaf_live_oak:       { r: 0.54, h: 5.5 },
  broadleaf_mesquite:       { r: 0.30, h: 3.8 },
  broadleaf_camphor:        { r: 0.48, h: 5.8 },
  broadleaf_ginkgo:         { r: 0.38, h: 6.5 },
  broadleaf_willow:         { r: 0.42, h: 5.0 },
  broadleaf_canadian_maple: { r: 0.46, h: 6.5 },
  conifer_canadian_pine:    { r: 0.34, h: 7.5 },
  conifer_japanese_cedar:   { r: 0.38, h: 8.5 },
  broadleaf_japanese_maple: { r: 0.26, h: 3.8 },
  broadleaf_cherry:         { r: 0.32, h: 4.4 },
};

export function getTrunkCollider(sp, protoTrunkRadius) {
  return TRUNK_COLLIDER[sp] || { r: protoTrunkRadius || 0.32, h: 6.0 };
}

// Optional per-circuit palette overrides keyed by scn.id.
// Every circuit stays <= 4 active tree species total on high/ultra (<= 3 on low/med).
export const CIRCUIT_PALETTES = {
  // ---------------- Batch 1: Night Street & Gulf Desert ----------------
  'marina-bay': {
    // Singapore equatorial waterfront city-in-a-garden (3 tree species):
    // overarching rain trees, architectural royal palms, coastal coconuts + fern/banana/planter beds
    conifers: [],
    broads: ['tropical_rain_tree'],
    palms: ['palm_royal', 'palm_coconut'],
    bushes: ['bush_tropical_fern'],
    turf: null,
    verge: 'grass_fence_tall',
    hasTurf: false,
  },
  'las-vegas': {
    // Mojave Strip resort boulevard (3 tree species):
    // towering Washingtonia fan palms, Canary/date palms, courtyard desert ghaf + Strip agave/planters
    conifers: [],
    broads: ['desert_ghaf'],
    palms: ['palm_fan', 'palm_date'],
    bushes: ['bush_agave'],
    turf: null,
    verge: 'grass_desert_tussock',
    hasTurf: false,
  },
  jeddah: {
    // Red Sea Corniche night street circuit (3 tree species — <=3 low/med budget):
    // planted Corniche date & fan palm avenues backed by coastal Arabian tamarisk + oleander/planters
    conifers: [],
    broads: ['desert_tamarisk'],
    palms: ['palm_date', 'palm_fan'],
    bushes: ['bush_oleander'],
    turf: null,
    verge: 'grass_desert_tussock',
    hasTurf: false,
  },
  sakhir: {
    // Bahrain International Circuit (3 tree species — <=3 low/med budget):
    // planted Gulf date-palm avenues + authentic Arabian ghaf & tamarisk desert oasis groves
    conifers: [],
    broads: ['desert_ghaf', 'desert_tamarisk'],
    palms: ['palm_date'],
    bushes: ['bush_desert_scrub'],
    turf: null,
    verge: 'grass_desert_tussock',
    hasTurf: false,
  },
  lusail: {
    // Lusail Qatar desert circuit (3 tree species — <=3 low/med budget):
    // planted Qatari boulevard date palm avenues + outer desert ghaf/tamarisk shelterbelts, dry scrub
    conifers: [],
    broads: ['desert_ghaf', 'desert_tamarisk'],
    palms: ['palm_date'],
    bushes: ['bush_desert_scrub'],
    turf: null,
    verge: 'grass_desert_tussock',
    hasTurf: false,
  },

  // ---------------- Batch 2: Iconic Street, Marina & Coastal Riviera ----------------
  'yas-marina': {
    // Abu Dhabi sunset marina & desert promenade (3 tree species — <=3 low/med budget):
    // tall date & fan palm avenues backed by gnarled Arabian ghaf, flowering oleander & agave
    conifers: [],
    broads: ['desert_ghaf'],
    palms: ['palm_date', 'palm_fan'],
    bushes: ['bush_oleander'],
    turf: null,
    verge: 'grass_desert_tussock',
    hasTurf: false,
  },
  baku: {
    // Azerbaijan Caspian Sea Boulevard & Old City (3 tree species — ZERO palms):
    // iconic Neftchilar Avenue London plane trees, slender Caspian cypress & Mediterranean olive
    conifers: ['conifer_cypress'],
    broads: ['broadleaf_plane', 'broadleaf_olive'],
    palms: [],
    bushes: ['bush_oleander'],
    turf: null,
    verge: 'grass_fence_tall',
    hasTurf: false,
  },
  madring: {
    // Madrid Castile / Valdebebas plateau street circuit (3 tree species — ZERO palms):
    // classic Madrid boulevard London plane trees, Castilian umbrella stone pines & Spanish holm oak (encina)
    conifers: ['conifer_stone_pine'],
    broads: ['broadleaf_plane', 'broadleaf_holm_oak'],
    palms: [],
    bushes: ['bush_oleander'],
    turf: null,
    verge: 'grass_dry',
    hasTurf: false,
  },
  miami: {
    // South Florida Hard Rock Stadium campus (3 tree species — unmistakable Miami):
    // towering Cuban royal palms, coastal curving coconuts, and spreading South Florida live oaks + dense tropical fern/banana understory
    conifers: [],
    broads: ['broadleaf_live_oak'],
    palms: ['palm_royal', 'palm_coconut'],
    bushes: ['bush_tropical_fern'],
    turf: 'grass_turf',
    verge: 'grass_fence_tall',
    hasTurf: true,
    forceTurf: true,
  },
  monaco: {
    // French Riviera hillside & harbourfront (4 tree species on high/ultra, auto-folded to 3 on low/med):
    // slender cypress, Mediterranean umbrella stone pine, gnarled Riviera olive & tall harbourfront fan palms
    conifers: ['conifer_cypress', 'conifer_stone_pine'],
    broads: ['broadleaf_olive'],
    palms: ['palm_fan'],
    foldOnCap3: { conifer_stone_pine: 'broadleaf_olive' },
    bushes: ['bush_oleander'],
    turf: null,
    verge: 'grass_dry',
    hasTurf: false,
  },

  // ---------------- Batch 4: European & Mediterranean ----------------
  barcelona: {
    // Catalan Mediterranean hills (4 tree sp on high/ultra, auto-folded to 3 on low/med):
    // umbrella stone pines, evergreen holm oaks, slender cypress spires & gnarled olive trees; zero Nordic spruces/birches
    conifers: ['conifer_stone_pine', 'conifer_cypress'],
    broads: ['broadleaf_holm_oak', 'broadleaf_olive'],
    palms: [],
    foldOnCap3: { broadleaf_olive: 'broadleaf_holm_oak' },
    bushes: ['bush_oleander'],
    turf: 'grass_turf',
    verge: 'grass_dry',
    hasTurf: true,
  },
  silverstone: {
    // English Northamptonshire airfield countryside: spreading English oak, woodland beech & silver birch + hawthorn hedgerows (zero palms/pines)
    conifers: [],
    broads: ['broadleaf_oak_a', 'broadleaf_beech', 'broadleaf_birch'],
    palms: [],
    bushes: ['bush_understory_lush'],
    turf: 'grass_turf',
    verge: 'grass_meadow',
    hasTurf: true,
  },
  hungaroring: {
    // Hungarian dry Pannonian hillside bowl: pedunculate oak, beech & warm black/Scots pine accents; zero Swiss-alpine spruce
    conifers: ['conifer_pine'],
    broads: ['broadleaf_oak_a', 'broadleaf_beech'],
    palms: [],
    bushes: ['bush_understory_lush'],
    turf: 'grass_turf',
    verge: 'grass_meadow',
    hasTurf: true,
  },
  monza: {
    // Historic Parco di Monza royal beech/oak/plane forest + Italian stone-pine accents (4 tree sp on high/ultra, folded to 3 on low/med; zero spruce)
    conifers: ['conifer_stone_pine'],
    broads: ['broadleaf_beech', 'broadleaf_oak_b', 'broadleaf_plane'],
    palms: [],
    foldOnCap3: { broadleaf_oak_b: 'broadleaf_beech' },
    bushes: ['bush_understory_lush'],
    turf: 'grass_turf',
    verge: 'grass_fence_tall',
    hasTurf: true,
  },

  // ---------------- Existing & Step-0 Soft-Verge Parkland Overrides ----------------
  zandvoort: {
    // Dutch North Sea coastal dunes: maritime pine, wind-sculpted birch/oak, coastal scrub & dry dune marram grass (zero palms)
    conifers: ['conifer_pine'],
    broads: ['broadleaf_birch', 'broadleaf_oak_a'],
    palms: [],
    bushes: ['bush_scrub'],
    turf: 'grass_turf',
    verge: 'grass_dry',
    hasTurf: true,
  },
  // ---------------- Batch 3: Americas, Australia & East Asia ----------------
  'albert-park': {
    // Melbourne lakeside parkland (3 tree species — soft verge edge on walls=true):
    // tall silvery-blue Australian eucalyptus gums, Melbourne boulevard plane trees & lakeside weeping willows + dense fence-line understory
    conifers: [],
    broads: ['broadleaf_eucalyptus', 'broadleaf_plane', 'broadleaf_willow'],
    palms: [],
    bushes: ['bush_understory_lush'],
    turf: 'grass_turf',
    verge: 'grass_fence_tall',
    hasTurf: true,
    forceTurf: true,
  },
  'mexico-city': {
    // Autódromo Hermanos Rodríguez / Magdalena Mixhuca park (3 tree species):
    // lilac-violet jacaranda avenues, tall fragrant eucalypts & Mexican cypress spires + agave & oleander beds
    conifers: ['conifer_cypress'],
    broads: ['broadleaf_jacaranda', 'broadleaf_eucalyptus'],
    palms: [],
    bushes: ['bush_oleander'],
    turf: 'grass_turf',
    verge: 'grass_fence_tall',
    hasTurf: true,
  },
  interlagos: {
    // São Paulo Mata Atlântica hillside bowl (4 tree species on high/ultra, folded to 3 on low/med — ZERO Alpine spruces/pines):
    // wide subtropical rain trees, native purple jacaranda, tall Imperial royal palms & evergreen camphor + fern/banana understory
    conifers: [],
    broads: ['tropical_rain_tree', 'broadleaf_jacaranda', 'broadleaf_camphor'],
    palms: ['palm_royal'],
    foldOnCap3: { broadleaf_camphor: 'tropical_rain_tree' },
    bushes: ['bush_tropical_fern'],
    turf: 'grass_turf',
    verge: 'grass_fence_tall',
    hasTurf: true,
  },
  cota: {
    // Austin Texas Hill Country (3 tree species — ZERO Nordic spruces or European beeches):
    // gnarled plateau live oaks, wispy Texas honey mesquite & Ashe juniper/hill cedar + prickly agave & dry Hill Country scrub
    conifers: ['conifer_cypress'],
    broads: ['broadleaf_live_oak', 'broadleaf_mesquite'],
    palms: [],
    bushes: ['bush_desert_scrub'],
    turf: 'grass_turf',
    verge: 'grass_dry',
    hasTurf: true,
  },
  shanghai: {
    // Jiading wetland parkland (4 tree species on high/ultra; auto-folds to 3 on low/med):
    // glossy Shanghai camphor, golden-leaved boulevard ginkgo, wetland weeping willows & avenue London plane
    conifers: [],
    broads: ['broadleaf_camphor', 'broadleaf_ginkgo', 'broadleaf_willow', 'broadleaf_plane'],
    palms: [],
    bushes: ['bush_understory_lush'],
    turf: 'grass_turf',
    verge: 'grass_fence_tall',
    hasTurf: true,
  },
  // ---------------- Batch 5: Forest, Alpine, Japan & Tropical ----------------
  montreal: {
    // Île Notre-Dame island parkland (4 tree species — soft verge edge on walls=true):
    // Quebec sugar/red maples, towering Eastern White Pines, paper birches & lakeside beech canopy + lush understory
    conifers: ['conifer_canadian_pine'],
    broads: ['broadleaf_canadian_maple', 'broadleaf_birch', 'broadleaf_beech'],
    palms: [],
    foldOnCap3: { broadleaf_beech: 'broadleaf_canadian_maple' },
    bushes: ['bush_understory_lush'],
    turf: 'grass_turf',
    verge: 'grass_fence_tall',
    hasTurf: true,
    forceTurf: true,
  },
  'red-bull-ring': {
    // Styrian Alps mountain meadow (3 tree species — crisp Alpine silhouette, leaves conifer_spruce_a untouched):
    // Norway spruce spires, Alpine Scots pine & Austrian hillside beech + forest-edge shrub skirt & meadow grass
    conifers: ['conifer_spruce_a', 'conifer_pine'],
    broads: ['broadleaf_beech'],
    palms: [],
    bushes: ['bush_understory_lush'],
    turf: 'grass_turf',
    verge: 'grass_meadow',
    hasTurf: true,
  },
  suzuka: {
    // Mie Prefecture Japanese hillside parkland (4 tree species):
    // towering sugi Japanese cedar curtains, glossy camphor, crimson Japanese maple & cherry blossom accents + bamboo groves
    conifers: ['conifer_japanese_cedar'],
    broads: ['broadleaf_camphor', 'broadleaf_japanese_maple', 'broadleaf_cherry'],
    palms: [],
    foldOnCap3: { broadleaf_cherry: 'broadleaf_japanese_maple' },
    bushes: ['bush_understory_lush'],
    turf: 'grass_turf',
    verge: 'grass_fence_tall',
    hasTurf: true,
  },
  sepang: {
    // Malaysian equatorial rainforest & palm estate (4 tree species, 2 bush species -> <=24 calls on high):
    // overarching rain trees, curving coastal coconuts, estate royal palms & glossy camphor + fern/banana rainforest understory
    conifers: [],
    broads: ['tropical_rain_tree', 'broadleaf_camphor'],
    palms: ['palm_coconut', 'palm_royal'],
    foldOnCap3: { broadleaf_camphor: 'tropical_rain_tree' },
    bushes: ['bush_tropical_fern'],
    turf: 'grass_turf',
    verge: 'grass_fence_tall',
    hasTurf: true,
  },
};

// Circuit setting -> tailored local species palette (capped per circuit to keep draw calls tight).
// Leaves Spa ('spa') strictly on its existing woodland spruce/oak/birch/grass_verge palette.
export function getCircuitPalette(scn) {
  const id = scn?.id || '';
  const setting = scn?.setting || 'forest';
  if (CIRCUIT_PALETTES[id]) return CIRCUIT_PALETTES[id];

  if (setting === 'forest') {
    const kinds = scn?.trees?.kinds || [];
    const isTropicalPalmForest = id === 'sepang' || (kinds.includes('palm') && !kinds.includes('conifer'));
    if (isTropicalPalmForest) {
      return {
        conifers: [],
        broads: ['tropical_rain_tree', 'broadleaf_beech'],
        palms: ['palm_coconut', 'palm_royal'],
        bushes: ['bush_tropical_fern'],
        turf: 'grass_turf',
        verge: 'grass_fence_tall',
        hasTurf: true,
      };
    }
    return {
      conifers: ['conifer_spruce_a', 'conifer_spruce_b'],
      broads: ['broadleaf_oak_a', 'broadleaf_birch'],
      palms: [],
      foldOnCap3: { conifer_spruce_b: 'conifer_spruce_a' },
      bushes: ['bush_woodland_a'],
      turf: 'grass_turf',
      verge: id === 'spa' ? 'grass_verge' : 'grass_fence_tall',
      hasTurf: true,
    };
  }
  if (setting === 'hills') {
    return {
      conifers: ['conifer_spruce_a', 'conifer_pine'],
      broads: ['broadleaf_oak_a', 'broadleaf_beech'],
      palms: [],
      bushes: ['bush_understory_lush'],
      turf: 'grass_turf',
      verge: 'grass_meadow',
      hasTurf: true,
    };
  }
  if (setting === 'park') {
    return {
      conifers: ['conifer_stone_pine', 'conifer_cypress'],
      broads: ['broadleaf_oak_a', 'broadleaf_beech'],
      palms: [],
      bushes: ['bush_understory_lush'],
      turf: 'grass_turf',
      verge: 'grass_fence_tall',
      hasTurf: true,
      forceTurf: !!scn?.walls,
    };
  }
  if (setting === 'coastal') {
    return {
      conifers: ['conifer_stone_pine', 'conifer_cypress'],
      broads: ['broadleaf_olive'],
      palms: ['palm_date', 'palm_fan'],
      bushes: ['bush_oleander'],
      turf: 'grass_turf',
      verge: 'grass_dry',
      hasTurf: !scn?.walls,
    };
  }
  if (setting === 'desert') {
    return {
      conifers: [],
      broads: ['desert_ghaf', 'desert_tamarisk'],
      palms: ['palm_date', 'palm_fan'],
      bushes: ['bush_desert_scrub'],
      turf: null,
      verge: 'grass_desert_tussock',
      hasTurf: false,
    };
  }
  // street / city-night / stadium
  return {
    conifers: ['conifer_cypress'],
    broads: ['broadleaf_oak_a', 'broadleaf_poplar'],
    palms: ['palm_fan', 'palm_date'],
    bushes: ['bush_planter_bed'],
    turf: null,
    verge: 'grass_fence_tall',
    hasTurf: false,
  };
}

export function pickTreeSpecies(kind, palette, rand, scn) {
  const id = scn?.id || '';
  if (id === 'zandvoort') {
    if (rand() < 0.44 && palette.conifers.length) return palette.conifers[0];
    return palette.broads[Math.floor(rand() * palette.broads.length)];
  }
  // Batch 4 European & Mediterranean species weights (overrides generic hills/park trees.kinds)
  if (id === 'barcelona') {
    const r = rand();
    if (r < 0.38) return 'conifer_stone_pine';
    if (r < 0.68) return 'broadleaf_holm_oak';
    if (r < 0.84) return 'conifer_cypress';
    return 'broadleaf_olive';
  }
  if (id === 'silverstone') {
    const r = rand();
    if (r < 0.48) return 'broadleaf_oak_a';
    if (r < 0.80) return 'broadleaf_beech';
    return 'broadleaf_birch';
  }
  if (id === 'hungaroring') {
    const r = rand();
    if (r < 0.44) return 'broadleaf_oak_a';
    if (r < 0.78) return 'broadleaf_beech';
    return 'conifer_pine';
  }
  if (id === 'monza') {
    const r = rand();
    if (r < 0.39) return 'broadleaf_beech';
    if (r < 0.70) return 'broadleaf_oak_b';
    if (r < 0.90) return 'broadleaf_plane';
    return 'conifer_stone_pine';
  }
  // Miami stadium campus (trees.kinds=['broadleaf'] in themes.js): mix towering royal & coconut palms with South Florida live oaks
  if (id === 'miami') {
    const r = rand();
    if (r < 0.44) return 'palm_royal';
    if (r < 0.72) return 'palm_coconut';
    return 'broadleaf_live_oak';
  }
  // Baku & Madring street circuits (trees.kinds=['broadleaf','palm'] in themes.js): zero palms, authentic plane / cypress / stone-pine / holm-oak mix
  if (id === 'baku') {
    const r = rand();
    if (r < 0.56) return 'broadleaf_plane';
    if (r < 0.80) return 'conifer_cypress';
    return 'broadleaf_olive';
  }
  if (id === 'madring') {
    const r = rand();
    if (r < 0.46) return 'broadleaf_plane';
    if (r < 0.76) return 'conifer_stone_pine';
    return 'broadleaf_holm_oak';
  }
  // Yas Marina coastal sunset (trees.kinds=['palm','broadleaf']): strong Gulf date/fan palm majority + Arabian ghaf
  if (id === 'yas-marina') {
    const r = rand();
    if (r < 0.50) return 'palm_date';
    if (r < 0.78) return 'palm_fan';
    return 'desert_ghaf';
  }
  // Batch 5: Montreal island parkland — sugar maple majority, Eastern white pine, beech & pale-bark birch accents
  if (id === 'montreal') {
    const r = rand();
    if (r < 0.40) return 'broadleaf_canadian_maple';
    if (r < 0.64) return 'conifer_canadian_pine';
    if (r < 0.84) return 'broadleaf_beech';
    return 'broadleaf_birch';
  }
  // Batch 5: Styrian Alps mountain meadow — spruce-dominated alpine forest with beech & Scots pine
  if (id === 'red-bull-ring') {
    const r = rand();
    if (r < 0.56) return 'conifer_spruce_a';
    if (r < 0.80) return 'broadleaf_beech';
    return 'conifer_pine';
  }
  // Suzuka Mie Prefecture parkland — deep green sugi cedar & camphor hills with restrained maple & subtle pale sakura accents
  if (id === 'suzuka') {
    const r = rand();
    if (r < 0.55) return 'conifer_japanese_cedar';
    if (r < 0.85) return 'broadleaf_camphor';
    if (r < 0.95) return 'broadleaf_japanese_maple';
    return 'broadleaf_cherry';
  }
  // Batch 5: Sepang Malaysian equatorial rainforest & palm estate — rain trees, coconuts, royal palms & camphor
  if (id === 'sepang') {
    const r = rand();
    if (r < 0.32) return 'tropical_rain_tree';
    if (r < 0.62) return 'palm_coconut';
    if (r < 0.86) return 'palm_royal';
    return 'broadleaf_camphor';
  }
  // Batch 3: Americas, Australia & East Asia species weights
  if (id === 'albert-park') {
    const r = rand();
    if (r < 0.52) return 'broadleaf_eucalyptus';
    if (r < 0.82) return 'broadleaf_plane';
    return 'broadleaf_willow';
  }
  if (id === 'mexico-city') {
    const r = rand();
    if (r < 0.14) return 'broadleaf_jacaranda';
    if (r < 0.72) return 'broadleaf_eucalyptus';
    return 'conifer_cypress';
  }
  if (id === 'interlagos') {
    const r = rand();
    if (r < 0.44) return 'tropical_rain_tree';
    if (r < 0.54) return 'broadleaf_jacaranda';
    if (r < 0.78) return 'palm_royal';
    return 'broadleaf_camphor';
  }
  if (id === 'cota') {
    const r = rand();
    if (r < 0.46) return 'broadleaf_live_oak';
    if (r < 0.82) return 'broadleaf_mesquite';
    return 'conifer_cypress';
  }
  if (id === 'shanghai') {
    const r = rand();
    if (r < 0.35) return 'broadleaf_camphor';
    if (r < 0.46) return 'broadleaf_plane';
    if (r < 0.74) return 'broadleaf_ginkgo';
    return 'broadleaf_willow';
  }
  // Desert oasis circuits: blend regional palms with Arabian ghaf/tamarisk (or palette broads)
  if (scn?.setting === 'desert' && kind === 'palm') {
    const r = rand();
    if (r < 0.24 && palette.broads.length) return palette.broads[Math.floor(rand() * palette.broads.length)];
    if (r < 0.30 && palette.conifers.length) return palette.conifers[0];
    if (palette.palms.length) return palette.palms[Math.floor(rand() * palette.palms.length)];
  }
  if (scn?.setting === 'park' && kind === 'gum') {
    if (palette.broads.includes('broadleaf_poplar') && rand() < 0.55) return 'broadleaf_poplar';
    if (palette.conifers.length) return palette.conifers[0];
  }
  if (kind === 'conifer' && palette.conifers.length) {
    return palette.conifers[Math.floor(rand() * palette.conifers.length)];
  }
  if (kind === 'palm' && palette.palms.length) {
    return palette.palms[Math.floor(rand() * palette.palms.length)];
  }
  if (palette.broads.length) {
    return palette.broads[Math.floor(rand() * palette.broads.length)];
  }
  return palette.conifers[0] || palette.palms[0] || 'broadleaf_oak_a';
}

// Compute natural per-instance hue, value, and grove-patch variation (linear RGB multipliers).
// Matched to grass-shader muted olive-emerald greens (#455e2c..#5c753a) so forest edges show rich
// organic tonal breakup across neighbours without yellow/neon spikes or a cloned-tree look.
export function getTreeTint(sp, x, z, rand, seed, nightFactor, scn) {
  const grove = 0.87 + 0.24 * fbm(x / 72, z / 72, 2, (seed || 1) + 91);
  const patchHue = fbm(x / 115 + 3.1, z / 115 - 2.4, 2, (seed || 1) + 173) - 0.5;
  const rVal = rand();
  const h = rand();
  const r1 = rand();
  const r2 = rand();
  const r3 = rand();

  const isDesert = scn?.setting === 'desert' || sp.startsWith('desert_')
    || sp === 'broadleaf_olive' || sp === 'broadleaf_mesquite';
  const isConifer = sp === 'tree_conifer_spruce' || sp.startsWith('conifer');
  const isTall = sp === 'tree_broad_tall';

  // Per-instance lightness variation (~26% spread across neighbours + macro grove modulation)
  const val = (0.82 + rVal * 0.28) * grove * (nightFactor ?? 1.0);

  if (isDesert) {
    // Muted sun-baked arid sage-olive variation (low saturation, warm grey-green)
    const shift = (h - 0.5) * 0.16 + patchHue * 0.12;
    const hr = 1.02 + shift * 0.70 + (r1 - 0.5) * 0.10;
    const hg = 0.96 + shift * 0.22 + (r2 - 0.5) * 0.08;
    const hb = 0.88 - shift * 0.55 + (r3 - 0.5) * 0.10;
    return [val * hr, val * hg, val * hb];
  }

  if (isConifer) {
    // Cool alpine spruce-emerald to deep blue-green with subtle warm olive individuals
    const shift = (h - 0.5) * 0.22 + patchHue * 0.14;
    const hr = 0.90 + shift * 0.75 + (r1 - 0.5) * 0.10;
    const hg = 0.97 + shift * 0.20 + (r2 - 0.5) * 0.08;
    const hb = 1.00 - shift * 0.65 + (r3 - 0.5) * 0.12;
    return [val * hr, val * hg, val * hb];
  }

  // Broadleaf spreading & tall: natural European woodland breakup between cool emerald,
  // classic muted olive-green, and deeper shaded woodland green (zero neon lime/yellow)
  const shift = (h - 0.5) * 0.24 + patchHue * 0.16;
  const tallCool = isTall ? -0.03 : 0.0;
  const hr = 0.93 + tallCool + shift * 0.72 + (r1 - 0.5) * 0.10;
  const hg = 0.98 + shift * 0.22 + (r2 - 0.5) * 0.08;
  const hb = 0.95 - tallCool - shift * 0.60 + (r3 - 0.5) * 0.12;
  return [val * hr, val * hg, val * hb];
}

// Compute exact linear ground albedo matching js/scenery/textures.js + themes.js so verge grass blends seamlessly.
export function getGroundLinearRGB(scn) {
  const gType = scn?.ground || 'grass';
  const tint = Array.isArray(scn?.groundTint) ? scn.groundTint : [0.90, 0.95, 0.85];
  let br = 70 / 255, bg = 99 / 255, bb = 42 / 255; // grass
  if (gType === 'sand') {
    br = 158 / 255; bg = 142 / 255; bb = 110 / 255;
  } else if (gType === 'dry') {
    br = 104 / 255; bg = 106 / 255; bb = 66 / 255;
  } else if (gType === 'urban' || gType === 'paved') {
    // Urban groundTint ([1.25, 1.24, 1.2]) is calibrated for pale concrete paving; keep planted verge soil/grass muted
    const sr = 64 / 255, sg = 86 / 255, sb = 44 / 255;
    return [Math.pow(sr, 2.2), Math.pow(sg, 2.2), Math.pow(sb, 2.2)];
  }
  const sr = Math.min(1, Math.max(0.02, br * (tint[0] ?? 1)));
  const sg = Math.min(1, Math.max(0.02, bg * (tint[1] ?? 1)));
  const sb = Math.min(1, Math.max(0.02, bb * (tint[2] ?? 1)));
  return [
    Math.pow(sr, 2.2),
    Math.pow(sg, 2.2),
    Math.pow(sb, 2.2),
  ];
}

// ---------------------------------------------------------------------------
// Shared helper for clean collision-free per-circuit avenue & grove placement
// ---------------------------------------------------------------------------
function makeZonePlacer({ scn, path, terrain, plan, veg, standHit, underBridge }) {
  const pit = path.pit;
  const pr = {};
  const tSamp = {};
  const canPlace = (x, z, minTrackDist = 2.6, standPad = 4.0, pitPad = 36) => {
    if (underBridge(x, z, 8.5)) return null;
    terrain.sample(x, z, tSamp);
    if (tSamp.dist < minTrackDist) return null;
    if (scn.water && scn.water(x, z, tSamp.dist) > 0.02) return null;
    if (veg?.blocked && veg.blocked(x, z)) return null;
    if (standHit(x, z, standPad)) return null;
    if (pit && pit.zoneLen > 0) {
      path.project(x, z, undefined, pr);
      if (pit.inZone(pr.s) && (pr.d > 0) === (pit.sign > 0) && Math.abs(pr.d) < pitPad) return null;
    }
    return { y: tSamp.y, dist: tSamp.dist };
  };
  return { pr, canPlace };
}

/**
 * Emit a boulevard / avenue tree line walking both sides of `path` trying candidate setback offsets
 * (so street trees tuck cleanly into unblocked sidewalk bays, esplanades, and setback plazas).
 */
function placeBoulevardAvenue(ctx, {
  step = 15,
  offsets = [3.6, 6.8, 11.5],
  minTrackDist = 2.6,
  standPad = 4.2,
  gapChance = 0.0,
  zoneFn = null,
  pickSpec,
}) {
  const { scn, path, plan, rand, emitTree } = ctx;
  const { pr, canPlace } = makeZonePlacer(ctx);
  for (const sg of [1, -1]) {
    const side = sg > 0 ? 0 : 1;
    let s = rand() * (step * 0.65);
    while (s < path.length) {
      const idx = Math.round(s / path.ds) % path.n;
      const stepNow = step * (0.78 + rand() * 0.46);
      if (!plan?.occ?.[side]?.[idx] && !path.bridgeMask?.[idx] && !path.tunnelMask?.[idx]) {
        if (gapChance <= 0 || rand() >= gapChance) {
          const wall = path.lay?.wall?.[side]?.[idx] || 12;
          const freeMax = path.freeRaw?.[side]?.[idx] || 0;
          for (let oi = 0; oi < offsets.length; oi++) {
            const off = offsets[oi] + rand() * 2.1;
            const d = wall + off;
            if (freeMax < d + 2.2) continue;
            const p = path.toWorld(s, sg * d, pr);
            if (scn.treeMask && scn.treeMask(p.x, p.z) === 0) continue;
            if (zoneFn && !zoneFn(p.x, p.z, s, sg, oi)) continue;
            const hit = canPlace(p.x, p.z, minTrackDist, standPad);
            if (!hit) continue;
            const spec = pickSpec(p.x, p.z, s, sg, oi, rand);
            if (!spec) break;
            emitTree({
              x: p.x,
              y: hit.y - 0.06,
              z: p.z,
              sp: spec.sp,
              h: spec.h,
              sxyScale: spec.sxyScale ?? (0.90 + rand() * 0.22),
              prio: spec.prio ?? (0.04 + rand() * 0.36),
              trackDist: hit.dist,
              isBoost: false,
            });
            break; // placed one clean avenue tree at this station
          }
        }
      }
      s += stepNow;
    }
  }
}

/** Emit organic clustered groves (desert oasis / tropical park / outer berm clumps) with clearings. */
function placeClusteredGroves(ctx, {
  step = 18,
  offMin = 10,
  offMax = 38,
  fbmScale = 120,
  fbmThresh = 0.44,
  minTrackDist = 6.5,
  clumpMin = 2,
  clumpMax = 4,
  clumpRad = 8.5,
  pickSpec,
}) {
  const { scn, path, plan, rand, emitTree } = ctx;
  const { pr, canPlace } = makeZonePlacer(ctx);
  for (const sg of [1, -1]) {
    const side = sg > 0 ? 0 : 1;
    for (let s = rand() * step; s < path.length; s += step * (0.72 + rand() * 0.56)) {
      const idx = Math.round(s / path.ds) % path.n;
      if (plan?.occ?.[side]?.[idx] || path.bridgeMask?.[idx] || path.tunnelMask?.[idx]) continue;
      const wall = path.lay?.wall?.[side]?.[idx] || 14;
      const d = wall + offMin + rand() * (offMax - offMin);
      if ((path.freeRaw?.[side]?.[idx] || 0) < d + 5.0) continue;
      const c = path.toWorld(s, sg * d, pr);
      if (fbm(c.x / fbmScale + 2.7, c.z / fbmScale - 3.9, 2, (scn.seed || 7) + 61) < fbmThresh) continue;
      if (scn.treeMask && scn.treeMask(c.x, c.z) === 0) continue;

      const count = clumpMin + Math.floor(rand() * (clumpMax - clumpMin + 1));
      for (let k = 0; k < count; k++) {
        const ang = rand() * Math.PI * 2;
        const rad = k === 0 ? 0 : (2.6 + rand() * clumpRad);
        const px = c.x + Math.cos(ang) * rad;
        const pz = c.z + Math.sin(ang) * rad;
        const hit = canPlace(px, pz, minTrackDist, 5.0);
        if (!hit) continue;
        const spec = pickSpec(px, pz, k, count, rand);
        if (!spec) continue;
        emitTree({
          x: px,
          y: hit.y - 0.08,
          z: pz,
          sp: spec.sp,
          h: spec.h,
          sxyScale: spec.sxyScale ?? (0.86 + rand() * 0.28),
          prio: Math.min(0.95, (spec.prio ?? 0.14) + rand() * 0.46),
          trackDist: hit.dist,
          isBoost: false,
        });
      }
    }
  }
}

// Per-circuit custom trackside placement (Batch 1 implemented here; Batches 2-5 added incrementally).
export const CIRCUIT_PLACEMENT = {
  // 1. Marina Bay (Singapore): lush overarching boulevard Rain Trees, Royal Palm avenues & bayfront Coconuts
  'marina-bay': {
    forestCurtain: false,
    oasisPockets: false,
    extraTreeZones(ctx) {
      // Primary floodlit street-edge avenue (tall royal palms in tight sidewalk strips, overarching rain trees in wider bays)
      placeBoulevardAvenue(ctx, {
        step: 11.8,
        offsets: [2.2, 4.6, 8.6, 14.5],
        minTrackDist: 1.9,
        standPad: 3.4,
        gapChance: 0.06,
        pickSpec(x, z, s, sg, oi, rand) {
          const parkBand = fbm(x / 140 + 1.1, z / 140 - 2.3, 2, 19);
          // Wider bays (oi >= 1) get iconic massive arching Rain Trees overhanging the street
          if (oi >= 1 && parkBand > 0.38 && rand() < 0.62) {
            return { sp: 'tropical_rain_tree', h: 14.8 + rand() * 5.2, sxyScale: 0.96 + rand() * 0.18, prio: 0.04 + rand() * 0.30 };
          }
          if (rand() < 0.70) {
            return { sp: 'palm_royal', h: 13.5 + rand() * 4.6, sxyScale: 0.94 + rand() * 0.16, prio: 0.04 + rand() * 0.32 };
          }
          return { sp: 'palm_coconut', h: 10.6 + rand() * 3.8, sxyScale: 0.92 + rand() * 0.20, prio: 0.08 + rand() * 0.34 };
        },
      });
      // Deeper tropical park / Padang / Marina Promenade groves behind the front street row
      placeClusteredGroves(ctx, {
        step: 17,
        offMin: 12,
        offMax: 34,
        fbmScale: 135,
        fbmThresh: 0.36,
        minTrackDist: 6.0,
        clumpMin: 2,
        clumpMax: 4,
        clumpRad: 9.0,
        pickSpec(x, z, k, count, rand) {
          const r = rand();
          if (k === 0 || r < 0.52) {
            return { sp: 'tropical_rain_tree', h: 15.0 + rand() * 5.5, prio: 0.06 + rand() * 0.36 };
          }
          if (r < 0.80) {
            return { sp: 'palm_royal', h: 13.0 + rand() * 4.5, prio: 0.10 + rand() * 0.34 };
          }
          return { sp: 'palm_coconut', h: 10.2 + rand() * 3.8, prio: 0.12 + rand() * 0.34 };
        },
      });
    },
  },

  // 2. Las Vegas Strip: rhythmic towering Washingtonia Fan Palm avenues, resort Date Palms & plaza Desert Ghaf
  'las-vegas': {
    forestCurtain: false,
    oasisPockets: false,
    extraTreeZones(ctx) {
      // Rhythmic Strip boulevard palm rows right behind casino sidewalks & medians
      placeBoulevardAvenue(ctx, {
        step: 11.2,
        offsets: [2.1, 4.4, 8.6, 14.5],
        minTrackDist: 1.9,
        standPad: 3.4,
        gapChance: 0.08,
        pickSpec(x, z, s, sg, oi, rand) {
          const resortCluster = fbm(x / 160 - 2.1, z / 160 + 3.4, 2, 37);
          if (resortCluster > 0.54 && oi >= 1 && rand() < 0.54) {
            return { sp: 'palm_date', h: 10.2 + rand() * 3.4, sxyScale: 0.94 + rand() * 0.18, prio: 0.04 + rand() * 0.32 };
          }
          if (oi >= 2 && rand() < 0.28) {
            return { sp: 'desert_ghaf', h: 7.4 + rand() * 2.8, sxyScale: 0.90 + rand() * 0.20, prio: 0.10 + rand() * 0.34 };
          }
          return { sp: 'palm_fan', h: 14.2 + rand() * 4.8, sxyScale: 0.94 + rand() * 0.18, prio: 0.04 + rand() * 0.32 };
        },
      });
      // Resort forecourt & outer desert plaza clusters
      placeClusteredGroves(ctx, {
        step: 20,
        offMin: 11,
        offMax: 34,
        fbmScale: 150,
        fbmThresh: 0.36,
        minTrackDist: 6.0,
        clumpMin: 2,
        clumpMax: 3,
        clumpRad: 7.5,
        pickSpec(x, z, k, count, rand) {
          const r = rand();
          if (r < 0.48) return { sp: 'palm_fan', h: 14.0 + rand() * 4.8, prio: 0.08 + rand() * 0.34 };
          if (r < 0.82) return { sp: 'palm_date', h: 9.6 + rand() * 3.4, prio: 0.08 + rand() * 0.34 };
          return { sp: 'desert_ghaf', h: 7.2 + rand() * 2.8, prio: 0.12 + rand() * 0.34 };
        },
      });
    },
  },

  // 3. Jeddah Corniche (3 tree species): coastal Red Sea Date & Fan Palm promenades backed by Arabian Tamarisk
  jeddah: {
    forestCurtain: false,
    oasisPockets: false,
    extraTreeZones(ctx) {
      // Sweeping Corniche coastal boulevard palm rows rising cleanly over the catch fence
      placeBoulevardAvenue(ctx, {
        step: 11.8,
        offsets: [2.2, 4.6, 8.8, 15.0],
        minTrackDist: 1.9,
        standPad: 3.6,
        gapChance: 0.08,
        pickSpec(x, z, s, sg, oi, rand) {
          const zone = fbm(x / 170 + 4.3, z / 170 - 1.9, 2, 53);
          if (zone > 0.54) {
            return { sp: 'palm_fan', h: 13.8 + rand() * 4.2, sxyScale: 0.92 + rand() * 0.18, prio: 0.04 + rand() * 0.32 };
          }
          if (oi >= 2 && rand() < 0.32) {
            return { sp: 'desert_tamarisk', h: 4.8 + rand() * 2.0, prio: 0.10 + rand() * 0.34 };
          }
          return { sp: 'palm_date', h: 10.6 + rand() * 3.4, sxyScale: 0.94 + rand() * 0.18, prio: 0.04 + rand() * 0.32 };
        },
      });
      // Inland Corniche park & coastal desert windbreak clusters (strictly 3 species: date, fan, tamarisk)
      placeClusteredGroves(ctx, {
        step: 19,
        offMin: 12,
        offMax: 36,
        fbmScale: 145,
        fbmThresh: 0.38,
        minTrackDist: 6.5,
        clumpMin: 2,
        clumpMax: 4,
        clumpRad: 8.5,
        pickSpec(x, z, k, count, rand) {
          const r = rand();
          if (r < 0.48) return { sp: 'palm_date', h: 10.2 + rand() * 3.6, prio: 0.06 + rand() * 0.34 };
          if (r < 0.74) return { sp: 'palm_fan', h: 13.2 + rand() * 4.2, prio: 0.10 + rand() * 0.34 };
          return { sp: 'desert_tamarisk', h: 4.6 + rand() * 2.0, prio: 0.08 + rand() * 0.34 };
        },
      });
    },
  },

  // 4. Sakhir (Bahrain, 3 tree species): structured Gulf Date Palm rows + authentic Arabian Ghaf & Tamarisk oasis groves
  sakhir: {
    forestCurtain: false,
    oasisPockets: false,
    extraTreeZones(ctx) {
      // Structured landscaped Bahrain Date Palm avenues along paddock/oasis/complex spines (leaving open desert vistas)
      placeBoulevardAvenue(ctx, {
        step: 13.5,
        offsets: [5.0, 10.5, 17.5],
        minTrackDist: 4.8,
        standPad: 4.5,
        gapChance: 0.06,
        zoneFn(x, z) {
          return fbm(x / 185 + 3.2, z / 185 - 1.4, 2, 71) > 0.28;
        },
        pickSpec(x, z, s, sg, oi, rand) {
          if (oi === 0 || rand() < 0.66) {
            return { sp: 'palm_date', h: 10.2 + rand() * 3.4, sxyScale: 0.94 + rand() * 0.16, prio: 0.04 + rand() * 0.32 };
          }
          if (rand() < 0.68) {
            return { sp: 'desert_ghaf', h: 7.4 + rand() * 2.6, prio: 0.06 + rand() * 0.34 };
          }
          return { sp: 'desert_tamarisk', h: 4.6 + rand() * 1.8, prio: 0.08 + rand() * 0.34 };
        },
      });
      // Outer desert oasis pockets: gnarled Arabian Ghaf surrounded by wispy Tamarisk & Gulf date palms
      placeClusteredGroves(ctx, {
        step: 20,
        offMin: 12,
        offMax: 48,
        fbmScale: 135,
        fbmThresh: 0.50,
        minTrackDist: 7.0,
        clumpMin: 2,
        clumpMax: 3,
        clumpRad: 9.5,
        pickSpec(x, z, k, count, rand) {
          if (k === 0) return { sp: 'desert_ghaf', h: 7.6 + rand() * 2.8, prio: 0.06 + rand() * 0.34 };
          const r = rand();
          if (r < 0.48) return { sp: 'desert_tamarisk', h: 4.5 + rand() * 2.0, prio: 0.08 + rand() * 0.34 };
          return { sp: 'palm_date', h: 9.8 + rand() * 3.4, prio: 0.08 + rand() * 0.34 };
        },
      });
    },
  },

  // 5. Lusail (Qatar, 3 tree species): modern Qatari planted Date Palm avenues + outer desert Ghaf/Tamarisk shelterbelts
  lusail: {
    forestCurtain: false,
    oasisPockets: false,
    extraTreeZones(ctx) {
      // Formal modern Qatari landscaped palm avenues along approaches & outer complex zones
      placeBoulevardAvenue(ctx, {
        step: 14.0,
        offsets: [5.5, 11.5, 18.5],
        minTrackDist: 4.8,
        standPad: 4.5,
        gapChance: 0.08,
        zoneFn(x, z) {
          return fbm(x / 195 - 2.6, z / 195 + 4.1, 2, 89) > 0.32;
        },
        pickSpec(x, z, s, sg, oi, rand) {
          if (oi === 0 || rand() < 0.68) {
            return { sp: 'palm_date', h: 10.4 + rand() * 3.4, sxyScale: 0.94 + rand() * 0.16, prio: 0.04 + rand() * 0.32 };
          }
          if (rand() < 0.68) {
            return { sp: 'desert_ghaf', h: 7.4 + rand() * 2.6, prio: 0.06 + rand() * 0.34 };
          }
          return { sp: 'desert_tamarisk', h: 4.5 + rand() * 1.9, prio: 0.08 + rand() * 0.34 };
        },
      });
      // Outer desert shelterbelt pockets (ghaf + tamarisk + date palms — keeping desert sand largely open)
      placeClusteredGroves(ctx, {
        step: 20,
        offMin: 12,
        offMax: 48,
        fbmScale: 140,
        fbmThresh: 0.50,
        minTrackDist: 7.5,
        clumpMin: 2,
        clumpMax: 3,
        clumpRad: 9.5,
        pickSpec(x, z, k, count, rand) {
          if (k === 0) return { sp: 'desert_ghaf', h: 7.4 + rand() * 2.8, prio: 0.06 + rand() * 0.34 };
          const r = rand();
          if (r < 0.48) return { sp: 'desert_tamarisk', h: 4.4 + rand() * 1.9, prio: 0.08 + rand() * 0.34 };
          return { sp: 'palm_date', h: 9.8 + rand() * 3.4, prio: 0.08 + rand() * 0.34 };
        },
      });
    },
  },

  // ---------------- Batch 2: Iconic Street, Marina & Coastal Riviera ----------------

  // 6. Yas Marina (Abu Dhabi sunset marina): formal sunset Date & Fan Palm promenades + sparse desert Ghaf pockets
  'yas-marina': {
    forestCurtain: false,
    oasisPockets: false,
    extraTreeZones(ctx) {
      // Sweeping marina-front & grandstand spine palm avenues silhouetted against the Abu Dhabi dusk sky
      placeBoulevardAvenue(ctx, {
        step: 13.8,
        offsets: [3.8, 8.2],
        minTrackDist: 3.6,
        standPad: 4.2,
        gapChance: 0.18,
        pickSpec(x, z, s, sg, oi, rand) {
          const marinaZone = fbm(x / 170 + 1.4, z / 170 - 2.6, 2, 103);
          if (marinaZone > 0.48 && oi === 0) {
            return { sp: 'palm_fan', h: 13.8 + rand() * 4.0, sxyScale: 0.94 + rand() * 0.16, prio: 0.04 + rand() * 0.30 };
          }
          if (oi >= 1 && rand() < 0.24) {
            return { sp: 'desert_ghaf', h: 7.2 + rand() * 2.4, sxyScale: 0.92 + rand() * 0.20, prio: 0.08 + rand() * 0.34 };
          }
          return { sp: 'palm_date', h: 10.6 + rand() * 3.6, sxyScale: 0.94 + rand() * 0.18, prio: 0.04 + rand() * 0.32 };
        },
      });
      // Outer Yas Island sparse desert oasis pockets (keeping open sandy/paved desert expanses authentic)
      placeClusteredGroves(ctx, {
        step: 22,
        offMin: 14,
        offMax: 46,
        fbmScale: 145,
        fbmThresh: 0.54,
        minTrackDist: 7.5,
        clumpMin: 2,
        clumpMax: 3,
        clumpRad: 9.0,
        pickSpec(x, z, k, count, rand) {
          if (k === 0) return { sp: 'palm_date', h: 10.2 + rand() * 3.6, prio: 0.06 + rand() * 0.34 };
          if (rand() < 0.45) return { sp: 'desert_ghaf', h: 7.4 + rand() * 2.8, prio: 0.08 + rand() * 0.34 };
          return { sp: 'palm_fan', h: 13.2 + rand() * 4.2, prio: 0.08 + rand() * 0.34 };
        },
      });
    },
  },

  // 7. Baku City Circuit (Caspian Sea Boulevard & Old City): Neftchilar Avenue London Plane trees, Caspian Cypress & Olive (zero palms)
  baku: {
    forestCurtain: false,
    oasisPockets: false,
    extraTreeZones(ctx) {
      // Iconic Neftchilar Avenue shaded boulevard plane trees + vertical cypress accents right behind catch fences
      placeBoulevardAvenue(ctx, {
        step: 11.4,
        offsets: [3.8, 6.2, 10.2, 15.5],
        minTrackDist: 3.0,
        standPad: 3.8,
        gapChance: 0.06,
        pickSpec(x, z, s, sg, oi, rand) {
          const oldTown = fbm(x / 160 - 1.7, z / 160 + 2.8, 2, 113);
          if (oldTown > 0.56 && rand() < 0.52) {
            return { sp: 'conifer_cypress', h: 10.2 + rand() * 3.8, sxyScale: 0.90 + rand() * 0.22, prio: 0.04 + rand() * 0.32 };
          }
          if (oi >= 1 && rand() < 0.34) {
            return { sp: 'broadleaf_olive', h: 7.2 + rand() * 2.6, sxyScale: 0.92 + rand() * 0.20, prio: 0.08 + rand() * 0.34 };
          }
          return { sp: 'broadleaf_plane', h: 13.4 + rand() * 4.4, sxyScale: 0.92 + rand() * 0.18, prio: 0.04 + rand() * 0.30 };
        },
      });
      // Caspian Seaside Boulevard & Philharmonic Garden inner park groves
      placeClusteredGroves(ctx, {
        step: 18,
        offMin: 11,
        offMax: 34,
        fbmScale: 140,
        fbmThresh: 0.36,
        minTrackDist: 6.0,
        clumpMin: 2,
        clumpMax: 4,
        clumpRad: 8.5,
        pickSpec(x, z, k, count, rand) {
          if (k === 0) return { sp: 'broadleaf_plane', h: 14.0 + rand() * 4.6, prio: 0.06 + rand() * 0.34 };
          const r = rand();
          if (r < 0.50) return { sp: 'conifer_cypress', h: 10.5 + rand() * 4.0, prio: 0.08 + rand() * 0.34 };
          return { sp: 'broadleaf_olive', h: 7.0 + rand() * 2.8, prio: 0.10 + rand() * 0.34 };
        },
      });
    },
  },

  // 8. Madring (Madrid Castile / Valdebebas): Madrid boulevard Plane trees, Castilian Stone Pines & Spanish Holm Oak (zero palms)
  madring: {
    forestCurtain: false,
    oasisPockets: false,
    extraTreeZones(ctx) {
      // Madrid shaded urban boulevard Plane trees + Castilian umbrella Stone Pines along wider Valdebebas park edges
      placeBoulevardAvenue(ctx, {
        step: 11.6,
        offsets: [4.3, 6.8, 10.8, 16.0],
        minTrackDist: 3.4,
        standPad: 3.8,
        gapChance: 0.06,
        pickSpec(x, z, s, sg, oi, rand) {
          const parkBand = fbm(x / 165 + 2.2, z / 165 - 1.6, 2, 127);
          if (parkBand > 0.50 && oi >= 1) {
            return { sp: 'conifer_stone_pine', h: 12.6 + rand() * 4.2, sxyScale: 0.94 + rand() * 0.20, prio: 0.04 + rand() * 0.32 };
          }
          if (oi >= 2 && rand() < 0.45) {
            return { sp: 'broadleaf_holm_oak', h: 9.8 + rand() * 3.4, sxyScale: 0.92 + rand() * 0.20, prio: 0.08 + rand() * 0.34 };
          }
          return { sp: 'broadleaf_plane', h: 13.6 + rand() * 4.4, sxyScale: 0.92 + rand() * 0.18, prio: 0.04 + rand() * 0.30 };
        },
      });
      // Valdebebas park & Castilian dry hill groves (stone pines + holm oak encinas)
      placeClusteredGroves(ctx, {
        step: 17,
        offMin: 11,
        offMax: 36,
        fbmScale: 135,
        fbmThresh: 0.36,
        minTrackDist: 6.0,
        clumpMin: 2,
        clumpMax: 4,
        clumpRad: 9.0,
        pickSpec(x, z, k, count, rand) {
          if (k === 0) return { sp: 'conifer_stone_pine', h: 13.2 + rand() * 4.4, prio: 0.06 + rand() * 0.34 };
          const r = rand();
          if (r < 0.55) return { sp: 'broadleaf_holm_oak', h: 9.6 + rand() * 3.4, prio: 0.08 + rand() * 0.34 };
          return { sp: 'broadleaf_plane', h: 13.0 + rand() * 4.2, prio: 0.10 + rand() * 0.34 };
        },
      });
    },
  },

  // 9. Miami International Autodrome (South Florida stadium campus): towering Royal & Coconut Palms + spreading Live Oaks
  miami: {
    forestCurtain: false,
    oasisPockets: false,
    extraTreeZones(ctx) {
      // Rhythmic Hard Rock Stadium boulevard Royal & Coconut Palm rows right behind the catch fences
      placeBoulevardAvenue(ctx, {
        step: 11.0,
        offsets: [3.6, 6.4, 10.8, 16.2],
        minTrackDist: 3.0,
        standPad: 4.0,
        gapChance: 0.05,
        pickSpec(x, z, s, sg, oi, rand) {
          const marinaZone = fbm(x / 160 - 2.4, z / 160 + 1.8, 2, 139);
          if (oi >= 2 && rand() < 0.35) {
            return { sp: 'broadleaf_live_oak', h: 11.4 + rand() * 3.8, sxyScale: 0.94 + rand() * 0.20, prio: 0.06 + rand() * 0.34 };
          }
          if (marinaZone > 0.46 && rand() < 0.52) {
            return { sp: 'palm_coconut', h: 10.8 + rand() * 3.8, sxyScale: 0.94 + rand() * 0.20, prio: 0.04 + rand() * 0.32 };
          }
          return { sp: 'palm_royal', h: 14.0 + rand() * 4.6, sxyScale: 0.94 + rand() * 0.18, prio: 0.04 + rand() * 0.30 };
        },
      });
    },
  },

  // 10. Monaco (Monte Carlo Riviera): terraced Cypress, umbrella Stone Pines, gnarled Olives & harbourfront Fan Palms
  monaco: {
    forestCurtain: false,
    oasisPockets: false,
    extraTreeZones(ctx) {
      // Casino Gardens / Mirabeau / Port Hercule tight Riviera sidewalk accents (slender cypress & fan palms in narrow pockets)
      placeBoulevardAvenue(ctx, {
        step: 11.5,
        offsets: [2.0, 4.2, 8.2],
        minTrackDist: 1.8,
        standPad: 3.2,
        gapChance: 0.08,
        pickSpec(x, z, s, sg, oi, rand) {
          const harbour = fbm(x / 140 + 1.8, z / 140 - 3.1, 2, 149);
          if (harbour > 0.50) {
            return { sp: 'palm_fan', h: 12.6 + rand() * 3.8, sxyScale: 0.90 + rand() * 0.18, prio: 0.04 + rand() * 0.30 };
          }
          if (oi === 0 || rand() < 0.45) {
            return { sp: 'conifer_cypress', h: 10.0 + rand() * 3.6, sxyScale: 0.88 + rand() * 0.20, prio: 0.04 + rand() * 0.32 };
          }
          if (rand() < 0.55) {
            return { sp: 'broadleaf_olive', h: 6.8 + rand() * 2.6, sxyScale: 0.90 + rand() * 0.20, prio: 0.08 + rand() * 0.34 };
          }
          return { sp: 'conifer_stone_pine', h: 11.8 + rand() * 3.8, sxyScale: 0.92 + rand() * 0.18, prio: 0.08 + rand() * 0.34 };
        },
      });
    },
  },

  // ---------------- Batch 5: Forest, Alpine, Japan & Tropical ----------------

  // Montreal (Île Notre-Dame island parkland): dense Quebec maple, Eastern white pine, birch & beech behind catch fences
  montreal: {
    forestCurtain: true,
    curtainStep: 13.5,
    curtainRows: [[10, 7], [22, 11]],
    oasisPockets: false,
    extraTreeZones(ctx) {
      // Lush lakeside island parkland front row right behind concrete barriers & catch fences
      placeBoulevardAvenue(ctx, {
        step: 11.5,
        offsets: [4.6, 8.2, 13.5],
        minTrackDist: 3.8,
        standPad: 4.2,
        gapChance: 0.08,
        pickSpec(x, z, s, sg, oi, rand) {
          const r = rand();
          if (r < 0.42) return { sp: 'broadleaf_canadian_maple', h: 13.5 + rand() * 4.8, sxyScale: 0.92 + rand() * 0.20, prio: 0.04 + rand() * 0.30 };
          if (r < 0.66) return { sp: 'conifer_canadian_pine', h: 16.5 + rand() * 5.2, sxyScale: 0.90 + rand() * 0.20, prio: 0.05 + rand() * 0.32 };
          if (r < 0.84) return { sp: 'broadleaf_beech', h: 14.5 + rand() * 4.6, sxyScale: 0.92 + rand() * 0.20, prio: 0.06 + rand() * 0.34 };
          return { sp: 'broadleaf_birch', h: 13.0 + rand() * 4.4, sxyScale: 0.90 + rand() * 0.20, prio: 0.06 + rand() * 0.34 };
        },
      });
      // Deeper Île Notre-Dame wooded island groves closing open lake-edge gaps behind front trees
      placeClusteredGroves(ctx, {
        step: 18,
        offMin: 10,
        offMax: 34,
        fbmScale: 130,
        fbmThresh: 0.34,
        minTrackDist: 5.5,
        clumpMin: 2,
        clumpMax: 4,
        clumpRad: 9.0,
        pickSpec(x, z, k, count, rand) {
          if (k === 0) return { sp: 'broadleaf_canadian_maple', h: 14.8 + rand() * 5.0, prio: 0.06 + rand() * 0.34 };
          const r = rand();
          if (r < 0.38) return { sp: 'conifer_canadian_pine', h: 17.5 + rand() * 5.5, prio: 0.08 + rand() * 0.34 };
          if (r < 0.72) return { sp: 'broadleaf_beech', h: 15.2 + rand() * 4.8, prio: 0.08 + rand() * 0.34 };
          return { sp: 'broadleaf_birch', h: 13.6 + rand() * 4.2, prio: 0.10 + rand() * 0.34 };
        },
      });
    },
  },

  // Red Bull Ring (Styrian Alps): sweeping mountain meadow vistas framed by dense Norway spruce, beech & Alpine pine hillsides
  'red-bull-ring': {
    forestCurtain: true,
    curtainStep: 14.5,
    curtainRows: [[14, 9], [30, 14]],
    oasisPockets: false,
    extraTreeZones(ctx) {
      // Organic Styrian hillside woodland copses with meadow clearings preserved between groves
      placeClusteredGroves(ctx, {
        step: 17,
        offMin: 11,
        offMax: 42,
        fbmScale: 145,
        fbmThresh: 0.40,
        minTrackDist: 6.5,
        clumpMin: 2,
        clumpMax: 4,
        clumpRad: 9.5,
        pickSpec(x, z, k, count, rand) {
          if (k === 0) return { sp: 'conifer_spruce_a', h: 19.0 + rand() * 6.5, sxyScale: 0.90 + rand() * 0.22, prio: 0.05 + rand() * 0.32 };
          const r = rand();
          if (r < 0.56) return { sp: 'conifer_spruce_a', h: 17.5 + rand() * 6.2, sxyScale: 0.88 + rand() * 0.22, prio: 0.06 + rand() * 0.34 };
          if (r < 0.82) return { sp: 'broadleaf_beech', h: 15.5 + rand() * 5.0, sxyScale: 0.92 + rand() * 0.20, prio: 0.08 + rand() * 0.34 };
          return { sp: 'conifer_pine', h: 14.5 + rand() * 4.8, sxyScale: 0.90 + rand() * 0.20, prio: 0.08 + rand() * 0.34 };
        },
      });
    },
  },

  // Suzuka (Mie Prefecture Japanese hillside parkland): deep green sugi cedar & camphor curtains with restrained maple/sakura accents
  suzuka: {
    forestCurtain: true,
    curtainStep: 14.5,
    curtainRows: [[12, 8], [28, 13]],
    oasisPockets: false,
    extraTreeZones(ctx) {
      // Japanese hillside park groves along the Esses, Degner & Spoon Curve — mostly sugi & camphor with natural pops of maple/cherry
      placeClusteredGroves(ctx, {
        step: 16,
        offMin: 7.5,
        offMax: 30,
        fbmScale: 130,
        fbmThresh: 0.34,
        minTrackDist: 5.5,
        clumpMin: 2,
        clumpMax: 4,
        clumpRad: 8.5,
        pickSpec(x, z, k, count, rand) {
          const r = rand();
          const accentPatch = fbm(x / 170 + 1.9, z / 170 - 2.7, 2, 151);
          if (k === 0 && accentPatch > 0.62 && r < 0.34) {
            if (r < 0.22) return { sp: 'broadleaf_japanese_maple', h: 8.6 + rand() * 2.8, sxyScale: 0.90 + rand() * 0.18, prio: 0.05 + rand() * 0.28 };
            return { sp: 'broadleaf_cherry', h: 9.2 + rand() * 3.0, sxyScale: 0.90 + rand() * 0.18, prio: 0.05 + rand() * 0.30 };
          }
          if (r < 0.55) return { sp: 'conifer_japanese_cedar', h: 18.5 + rand() * 6.0, sxyScale: 0.90 + rand() * 0.20, prio: 0.05 + rand() * 0.32 };
          if (r < 0.86) return { sp: 'broadleaf_camphor', h: 13.5 + rand() * 4.5, sxyScale: 0.94 + rand() * 0.20, prio: 0.05 + rand() * 0.32 };
          if (r < 0.96) return { sp: 'broadleaf_japanese_maple', h: 8.2 + rand() * 2.8, sxyScale: 0.88 + rand() * 0.18, prio: 0.07 + rand() * 0.34 };
          return { sp: 'broadleaf_cherry', h: 9.0 + rand() * 3.0, sxyScale: 0.88 + rand() * 0.18, prio: 0.08 + rand() * 0.34 };
        },
      });
    },
  },

  // Sepang (Malaysian equatorial rainforest & palm estate): towering palm/rain-tree canopy with disciplined 2-row curtain to honor budgets
  sepang: {
    forestCurtain: true,
    curtainStep: 16.5,
    curtainRows: [[13, 9], [30, 14]],
    oasisPockets: false,
    extraTreeZones(ctx) {
      // Sculpted Malaysian estate royal & coconut palm front line rising above overarching rain trees & glossy camphor
      placeBoulevardAvenue(ctx, {
        step: 15.5,
        offsets: [4.6, 9.6],
        minTrackDist: 4.0,
        standPad: 4.5,
        gapChance: 0.20,
        pickSpec(x, z, s, sg, oi, rand) {
          const estateBand = fbm(x / 160 + 2.1, z / 160 - 1.7, 2, 163);
          if (oi >= 1 && estateBand > 0.44 && rand() < 0.50) {
            return { sp: 'tropical_rain_tree', h: 15.2 + rand() * 5.0, sxyScale: 0.96 + rand() * 0.20, prio: 0.04 + rand() * 0.30 };
          }
          const r = rand();
          if (r < 0.46) return { sp: 'palm_royal', h: 16.5 + rand() * 5.5, sxyScale: 0.94 + rand() * 0.18, prio: 0.04 + rand() * 0.30 };
          if (r < 0.84) return { sp: 'palm_coconut', h: 13.5 + rand() * 4.8, sxyScale: 0.92 + rand() * 0.20, prio: 0.04 + rand() * 0.32 };
          return { sp: 'broadleaf_camphor', h: 12.8 + rand() * 4.2, sxyScale: 0.94 + rand() * 0.20, prio: 0.06 + rand() * 0.34 };
        },
      });
    },
  },

  // ---------------- Batch 4: European & Mediterranean ----------------
  // Barcelona-Catalunya (Catalan Mediterranean hills): sunlit stone-pine & holm-oak groves + sentinel cypress & olive terraces
  barcelona: {
    forestCurtain: false,
    oasisPockets: false,
    extraTreeZones(ctx) {
      // Sunlit Catalan hillside stone-pine & evergreen holm-oak groves replacing bare slopes
      placeClusteredGroves(ctx, {
        step: 16.0,
        offMin: 9.0,
        offMax: 42.0,
        fbmScale: 125,
        fbmThresh: 0.34,
        minTrackDist: 6.5,
        clumpMin: 2,
        clumpMax: 4,
        clumpRad: 10.5,
        pickSpec(x, z, k, count, rand) {
          if (k === 0) return { sp: 'conifer_stone_pine', h: 13.0 + rand() * 5.2, sxyScale: 0.96 + rand() * 0.20, prio: 0.06 + rand() * 0.34 };
          const r = rand();
          if (r < 0.52) return { sp: 'broadleaf_holm_oak', h: 9.2 + rand() * 3.8, sxyScale: 0.94 + rand() * 0.20, prio: 0.08 + rand() * 0.34 };
          if (r < 0.78) return { sp: 'broadleaf_olive', h: 6.4 + rand() * 2.8, sxyScale: 0.94 + rand() * 0.22, prio: 0.10 + rand() * 0.34 };
          return { sp: 'conifer_cypress', h: 11.8 + rand() * 4.4, sxyScale: 0.88 + rand() * 0.20, prio: 0.08 + rand() * 0.34 };
        },
      });
      // Select Catalan sentinel cypress & stone-pine accents behind hill fence lines
      placeBoulevardAvenue(ctx, {
        step: 22.0,
        offsets: [6.0, 14.5],
        minTrackDist: 5.5,
        standPad: 5.0,
        gapChance: 0.38,
        pickSpec(x, z, s, sg, oi, rand) {
          if (oi === 0 && rand() < 0.45) {
            return { sp: 'conifer_cypress', h: 11.2 + rand() * 4.2, sxyScale: 0.88 + rand() * 0.18, prio: 0.06 + rand() * 0.34 };
          }
          if (rand() < 0.58) {
            return { sp: 'conifer_stone_pine', h: 13.4 + rand() * 4.6, sxyScale: 0.96 + rand() * 0.18, prio: 0.06 + rand() * 0.34 };
          }
          return { sp: 'broadleaf_holm_oak', h: 9.4 + rand() * 3.4, sxyScale: 0.94 + rand() * 0.18, prio: 0.08 + rand() * 0.34 };
        },
      });
    },
  },

  // Silverstone (English Northamptonshire airfield countryside): wide open airfield sky vistas + scattered oak/beech/birch field copses
  silverstone: {
    forestCurtain: false,
    oasisPockets: false,
    extraTreeZones(ctx) {
      // Distant field-corner & hedgerow oak/beech/birch copses leaving wide open Northamptonshire airfield vistas clear
      placeClusteredGroves(ctx, {
        step: 26.0,
        offMin: 18.0,
        offMax: 52.0,
        fbmScale: 165,
        fbmThresh: 0.48,
        minTrackDist: 10.0,
        clumpMin: 2,
        clumpMax: 3,
        clumpRad: 11.5,
        pickSpec(x, z, k, count, rand) {
          if (k === 0) return { sp: 'broadleaf_oak_a', h: 13.5 + rand() * 5.0, sxyScale: 1.04 + rand() * 0.16, prio: 0.06 + rand() * 0.34 };
          if (rand() < 0.62) return { sp: 'broadleaf_beech', h: 14.5 + rand() * 5.0, sxyScale: 0.96 + rand() * 0.18, prio: 0.08 + rand() * 0.34 };
          return { sp: 'broadleaf_birch', h: 12.0 + rand() * 4.2, sxyScale: 0.92 + rand() * 0.18, prio: 0.10 + rand() * 0.34 };
        },
      });
    },
  },

  // Zandvoort (Dutch North Sea coastal sand dunes): sparse wind-pruned maritime pine/birch tucked in sheltered inland pockets, open bare golden dune crests
  zandvoort: {
    forestCurtain: false,
    oasisPockets: false,
    extraTreeZones(ctx) {
      // Sheltered inland dune-pocket groves (high fbmThresh + marram-grass surface gate in nature.js keeps open coastal sand dunes bare)
      placeClusteredGroves(ctx, {
        step: 20.0,
        offMin: 14.0,
        offMax: 48.0,
        fbmScale: 95,
        fbmThresh: 0.58,
        minTrackDist: 9.0,
        clumpMin: 2,
        clumpMax: 3,
        clumpRad: 8.5,
        pickSpec(x, z, k, count, rand) {
          if (k === 0 || rand() < 0.52) {
            return { sp: 'conifer_pine', h: 6.2 + rand() * 3.6, sxyScale: 0.98 + rand() * 0.20, prio: 0.06 + rand() * 0.34 };
          }
          if (rand() < 0.62) {
            return { sp: 'broadleaf_birch', h: 5.8 + rand() * 3.4, sxyScale: 0.92 + rand() * 0.18, prio: 0.08 + rand() * 0.34 };
          }
          return { sp: 'broadleaf_oak_a', h: 5.4 + rand() * 3.0, sxyScale: 1.02 + rand() * 0.18, prio: 0.08 + rand() * 0.34 };
        },
      });
    },
  },

  // Hungaroring (Hungarian dry Pannonian hillside bowl): warm oak/beech/pine hillside woodland groves (zero alpine spruce)
  hungaroring: {
    forestCurtain: false,
    oasisPockets: false,
    extraTreeZones(ctx) {
      // Pannonian hillside bowl oak-beech-pine groves filling upper slopes above shrub mid-story
      placeClusteredGroves(ctx, {
        step: 19.0,
        offMin: 12.0,
        offMax: 40.0,
        fbmScale: 130,
        fbmThresh: 0.38,
        minTrackDist: 7.0,
        clumpMin: 2,
        clumpMax: 3,
        clumpRad: 10.0,
        pickSpec(x, z, k, count, rand) {
          if (k === 0) return { sp: 'broadleaf_oak_a', h: 12.6 + rand() * 4.8, sxyScale: 0.98 + rand() * 0.18, prio: 0.08 + rand() * 0.34 };
          if (rand() < 0.58) return { sp: 'broadleaf_beech', h: 13.4 + rand() * 4.8, sxyScale: 0.96 + rand() * 0.18, prio: 0.08 + rand() * 0.34 };
          return { sp: 'conifer_pine', h: 12.2 + rand() * 4.4, sxyScale: 0.94 + rand() * 0.18, prio: 0.10 + rand() * 0.34 };
        },
      });
    },
  },

  // Monza (Historic Parco di Monza royal beech/oak/plane forest): towering cathedral tree-tunnel right behind the barriers
  monza: {
    forestCurtain: true,
    curtainStep: 12.0,
    curtainRows: [[5.5, 4.5], [15, 8], [29, 12]],
    oasisPockets: false,
  },

  // ---------------- Batch 3: Americas, Australia & East Asia ----------------

  // 11. Albert Park (Melbourne lakeside parkland): Australian eucalyptus & boulevard plane avenues behind catch fences
  'albert-park': {
    forestCurtain: false,
    oasisPockets: false,
    extraTreeZones(ctx) {
      // Stately Melbourne eucalyptus gums & plane trees tucked closely behind the lakeside catch fences
      placeBoulevardAvenue(ctx, {
        step: 15.0,
        offsets: [4.6, 8.2],
        minTrackDist: 3.8,
        standPad: 4.2,
        gapChance: 0.16,
        pickSpec(x, z, s, sg, oi, rand) {
          const r = rand();
          if (r < 0.54) return { sp: 'broadleaf_eucalyptus', h: 16.0 + rand() * 5.2, sxyScale: 0.92 + rand() * 0.20, prio: 0.04 + rand() * 0.30 };
          if (r < 0.84) return { sp: 'broadleaf_plane', h: 13.8 + rand() * 4.4, sxyScale: 0.94 + rand() * 0.18, prio: 0.06 + rand() * 0.32 };
          return { sp: 'broadleaf_willow', h: 11.4 + rand() * 3.6, sxyScale: 0.94 + rand() * 0.20, prio: 0.08 + rand() * 0.34 };
        },
      });
    },
  },

  // 12. Mexico City (Magdalena Mixhuca parkland): spring lilac Jacaranda & tall Eucalyptus avenues + Mexican Cypress spires
  'mexico-city': {
    forestCurtain: false,
    oasisPockets: false,
    extraTreeZones(ctx) {
      // Signature Mexico City jacaranda & eucalyptus park boulevard framing the straights and stadium approaches
      placeBoulevardAvenue(ctx, {
        step: 12.6,
        offsets: [4.2, 9.2, 16.0],
        minTrackDist: 3.6,
        standPad: 4.0,
        gapChance: 0.08,
        pickSpec(x, z, s, sg, oi, rand) {
          const jacBand = fbm(x / 160 + 2.3, z / 160 - 1.9, 2, 163);
          if (jacBand > 0.56 && rand() < 0.24) {
            return { sp: 'broadleaf_jacaranda', h: 10.6 + rand() * 3.6, sxyScale: 0.94 + rand() * 0.20, prio: 0.04 + rand() * 0.30 };
          }
          if (rand() < 0.66) {
            return { sp: 'broadleaf_eucalyptus', h: 15.8 + rand() * 5.0, sxyScale: 0.92 + rand() * 0.18, prio: 0.04 + rand() * 0.32 };
          }
          return { sp: 'conifer_cypress', h: 11.6 + rand() * 4.2, sxyScale: 0.90 + rand() * 0.20, prio: 0.08 + rand() * 0.34 };
        },
      });
      // Outer Magdalena Mixhuca park groves
      placeClusteredGroves(ctx, {
        step: 19.0,
        offMin: 12.0,
        offMax: 38.0,
        fbmScale: 140,
        fbmThresh: 0.36,
        minTrackDist: 6.5,
        clumpMin: 2,
        clumpMax: 4,
        clumpRad: 9.0,
        pickSpec(x, z, k, count, rand) {
          if (k === 0 && rand() < 0.28) return { sp: 'broadleaf_jacaranda', h: 10.4 + rand() * 3.6, prio: 0.06 + rand() * 0.34 };
          if (rand() < 0.62) return { sp: 'broadleaf_eucalyptus', h: 15.4 + rand() * 4.8, prio: 0.08 + rand() * 0.34 };
          return { sp: 'conifer_cypress', h: 11.4 + rand() * 4.0, prio: 0.10 + rand() * 0.34 };
        },
      });
    },
  },

  // 13. Interlagos (São Paulo Mata Atlântica bowl): tropical Rain Tree, restrained Jacaranda accents, Imperial Royal Palm & Camphor hillside framing
  interlagos: {
    forestCurtain: false,
    oasisPockets: false,
    extraTreeZones(ctx) {
      // Selective São Paulo hillside focal royal palms, rain trees & restrained jacaranda accents
      placeBoulevardAvenue(ctx, {
        step: 20.0,
        offsets: [4.8, 10.5],
        minTrackDist: 4.0,
        standPad: 4.5,
        gapChance: 0.34,
        pickSpec(x, z, s, sg, oi, rand) {
          const r = rand();
          if (r < 0.46) return { sp: 'palm_royal', h: 14.6 + rand() * 4.6, sxyScale: 0.94 + rand() * 0.18, prio: 0.04 + rand() * 0.30 };
          if (r < 0.58) return { sp: 'broadleaf_jacaranda', h: 10.6 + rand() * 3.4, sxyScale: 0.94 + rand() * 0.20, prio: 0.06 + rand() * 0.32 };
          return { sp: 'tropical_rain_tree', h: 14.8 + rand() * 4.6, sxyScale: 0.94 + rand() * 0.18, prio: 0.08 + rand() * 0.34 };
        },
      });
    },
  },

  // 14. COTA (Austin Texas Hill Country): sparse open dry live-oak, honey mesquite & Texas hill cedar clusters (zero European spruce)
  cota: {
    forestCurtain: false,
    oasisPockets: false,
    extraTreeZones(ctx) {
      // Sparse Texas Hill Country roadside live-oak & mesquite accents preserving sweeping arid hill vistas
      placeBoulevardAvenue(ctx, {
        step: 28.0,
        offsets: [6.5, 15.0],
        minTrackDist: 5.5,
        standPad: 5.0,
        gapChance: 0.56,
        pickSpec(x, z, s, sg, oi, rand) {
          const r = rand();
          if (r < 0.48) return { sp: 'broadleaf_live_oak', h: 9.6 + rand() * 3.4, sxyScale: 0.96 + rand() * 0.22, prio: 0.06 + rand() * 0.32 };
          if (r < 0.84) return { sp: 'broadleaf_mesquite', h: 6.0 + rand() * 2.2, sxyScale: 0.94 + rand() * 0.24, prio: 0.06 + rand() * 0.34 };
          return { sp: 'conifer_cypress', h: 8.4 + rand() * 3.0, sxyScale: 0.92 + rand() * 0.20, prio: 0.08 + rand() * 0.34 };
        },
      });
    },
  },

  // 15. Shanghai (Jiading wetland parkland): golden Ginkgo & glossy Camphor avenues + wetland Weeping Willows
  shanghai: {
    forestCurtain: false,
    oasisPockets: false,
    extraTreeZones(ctx) {
      // Formal Jiading wetland park Ginkgo & Camphor avenues + weeping willows near water banks
      placeBoulevardAvenue(ctx, {
        step: 13.0,
        offsets: [4.2, 9.2, 16.0],
        minTrackDist: 3.6,
        standPad: 4.0,
        gapChance: 0.08,
        pickSpec(x, z, s, sg, oi, rand) {
          const wetBand = fbm(x / 155 - 1.8, z / 155 + 2.7, 2, 179);
          if (wetBand > 0.54 && rand() < 0.58) {
            return { sp: 'broadleaf_willow', h: 11.8 + rand() * 3.8, sxyScale: 0.94 + rand() * 0.20, prio: 0.04 + rand() * 0.30 };
          }
          if (oi === 0 && rand() < 0.56) {
            return { sp: 'broadleaf_ginkgo', h: 13.6 + rand() * 4.4, sxyScale: 0.92 + rand() * 0.18, prio: 0.04 + rand() * 0.30 };
          }
          // Deterministic spatial plane-tree mix (zero extra rand() calls -> bit-identical positions & 0.48m collider)
          const planeBand = fbm(x / 105 + 3.1, z / 105 - 2.4, 2, 233);
          const sp = planeBand > 0.54 ? 'broadleaf_plane' : 'broadleaf_camphor';
          return { sp, h: 13.4 + rand() * 4.2, sxyScale: 0.94 + rand() * 0.18, prio: 0.06 + rand() * 0.32 };
        },
      });
      // Outer Jiading parkland groves (camphor + weeping willow + golden ginkgo)
      placeClusteredGroves(ctx, {
        step: 19.0,
        offMin: 12.0,
        offMax: 38.0,
        fbmScale: 140,
        fbmThresh: 0.36,
        minTrackDist: 6.5,
        clumpMin: 2,
        clumpMax: 4,
        clumpRad: 9.0,
        pickSpec(x, z, k, count, rand) {
          if (k === 0) return { sp: 'broadleaf_camphor', h: 13.8 + rand() * 4.4, prio: 0.06 + rand() * 0.34 };
          if (rand() < 0.50) return { sp: 'broadleaf_ginkgo', h: 13.4 + rand() * 4.2, prio: 0.08 + rand() * 0.34 };
          return { sp: 'broadleaf_willow', h: 11.6 + rand() * 3.8, prio: 0.10 + rand() * 0.34 };
        },
      });
    },
  },
};

export function getCircuitPlacement(scn) {
  const id = scn?.id || '';
  const ov = CIRCUIT_PLACEMENT[id] || null;
  const setting = scn?.setting || 'forest';
  return {
    forestCurtain: ov?.forestCurtain ?? (setting === 'forest' || (scn?.curtain || 0) >= 0.85),
    curtainStep: ov?.curtainStep ?? 12.5,
    curtainRows: ov?.curtainRows ?? [[12, 8], [26, 12], [44, 16]],
    oasisPockets: ov?.oasisPockets ?? (setting === 'desert'),
    oasisStep: ov?.oasisStep ?? 14.0,
    oasisThreshold: ov?.oasisThreshold ?? 0.50,
    extraTreeZones: ov?.extraTreeZones ?? null,
  };
}
