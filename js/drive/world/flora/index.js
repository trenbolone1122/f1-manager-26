// Master procedural flora catalog & canonical generic species mapper for all 25 circuits.
// Rollout increment 1: builds the 3 approved procedural tree species (tree_broad_spreading,
// tree_broad_tall, tree_conifer_spruce) plus 3 procedural shrubs (shrub_woodland, shrub_low_scrub,
// shrub_hedge) and maps every legacy/regional species ID cleanly onto this generic family.
// Increment 2 species (3 more broadleaf, 1 conifer) slot directly into the same mapping.

import { buildProceduralFloraFamily, FLORA_FAMILY_SPECS } from './species.js';

export const ROLLOUT_TREE_IDS = [
  'tree_broad_spreading',
  'tree_broad_tall',
  'tree_conifer_spruce',
];

export const ROLLOUT_SHRUB_IDS = [
  'shrub_woodland',
  'shrub_low_scrub',
  'shrub_hedge',
];

export const ROLLOUT_SPECIES_IDS = [...ROLLOUT_TREE_IDS, ...ROLLOUT_SHRUB_IDS];

// Maps every legacy/per-region tree, palm, desert, tropical, and bush species ID onto the
// generic procedural family so all 25 circuits render cleanly without any legacy species code.
const LEGACY_TO_GENERIC = {
  // Canonical generic IDs (pass-through)
  tree_broad_spreading: 'tree_broad_spreading',
  tree_broad_tall: 'tree_broad_tall',
  tree_conifer_spruce: 'tree_conifer_spruce',
  shrub_woodland: 'shrub_woodland',
  shrub_low_scrub: 'shrub_low_scrub',
  shrub_hedge: 'shrub_hedge',

  // Increment-2 generic IDs -> nearest approved increment-1 species until increment 2 lands
  tree_broad_dome: 'tree_broad_spreading',
  tree_broad_birch: 'tree_broad_tall',
  tree_broad_multi: 'tree_broad_spreading',
  tree_broad_weeping: 'tree_broad_spreading',
  tree_conifer_pine: 'tree_conifer_spruce',

  // Legacy spreading/wide-crowned broadleaves & arid/tropical shade trees -> tree_broad_spreading
  broadleaf_oak_a: 'tree_broad_spreading',
  broadleaf_oak_b: 'tree_broad_spreading',
  broadleaf_holm_oak: 'tree_broad_spreading',
  broadleaf_live_oak: 'tree_broad_spreading',
  broadleaf_plane: 'tree_broad_spreading',
  broadleaf_camphor: 'tree_broad_spreading',
  broadleaf_canadian_maple: 'tree_broad_spreading',
  broadleaf_olive: 'tree_broad_spreading',
  broadleaf_mesquite: 'tree_broad_spreading',
  broadleaf_willow: 'tree_broad_spreading',
  broadleaf_jacaranda: 'tree_broad_spreading',
  broadleaf_cherry: 'tree_broad_spreading',
  broadleaf_japanese_maple: 'tree_broad_spreading',
  tropical_rain_tree: 'tree_broad_spreading',
  desert_ghaf: 'tree_broad_spreading',
  desert_tamarisk: 'tree_broad_spreading',

  // Legacy tall upright broadleaves & palms -> tree_broad_tall (nearest upright silhouette)
  broadleaf_beech: 'tree_broad_tall',
  broadleaf_birch: 'tree_broad_tall',
  broadleaf_poplar: 'tree_broad_tall',
  broadleaf_eucalyptus: 'tree_broad_tall',
  broadleaf_ginkgo: 'tree_broad_tall',
  palm_date: 'tree_broad_tall',
  palm_fan: 'tree_broad_tall',
  palm_coconut: 'tree_broad_tall',
  palm_royal: 'tree_broad_tall',

  // Legacy conifers -> tree_conifer_spruce
  conifer_spruce_a: 'tree_conifer_spruce',
  conifer_spruce_b: 'tree_conifer_spruce',
  conifer_pine: 'tree_conifer_spruce',
  conifer_stone_pine: 'tree_conifer_spruce',
  conifer_cypress: 'tree_conifer_spruce',
  conifer_canadian_pine: 'tree_conifer_spruce',
  conifer_japanese_cedar: 'tree_conifer_spruce',

  // Legacy bushes, shrubs, hedges & planters -> procedural shrubs
  bush_woodland: 'shrub_woodland',
  bush_fern: 'shrub_woodland',
  bush_tropical_fern: 'shrub_woodland',
  bush_azalea: 'shrub_woodland',
  bush_bamboo: 'shrub_woodland',
  bush_desert_scrub: 'shrub_low_scrub',
  bush_agave: 'shrub_low_scrub',
  bush_oleander: 'shrub_low_scrub',
  bush_coastal: 'shrub_low_scrub',
  hedge_clipped: 'shrub_hedge',
  bush_planter_bed: 'shrub_hedge',
};

export function resolveGenericSpecies(id) {
  if (!id) return 'tree_broad_spreading';
  if (LEGACY_TO_GENERIC[id]) return LEGACY_TO_GENERIC[id];
  if (id.startsWith('conifer')) return 'tree_conifer_spruce';
  if (id.startsWith('palm')) return 'tree_broad_tall';
  if (id.startsWith('hedge')) return 'shrub_hedge';
  if (id.startsWith('bush') || id.startsWith('shrub')) return 'shrub_woodland';
  return 'tree_broad_spreading';
}

export const FLORA_CATALOG = FLORA_FAMILY_SPECS.filter(s => ROLLOUT_SPECIES_IDS.includes(s.id));

let _cached = null;

/**
 * Builds and caches shared-vertex L0/L1 procedural prototypes for the active generic flora family.
 * Runs synchronously behind the loading screen in ~1 s; reused across all subsequent circuits.
 */
export function buildFloraPrototypes(THREE) {
  if (_cached) return _cached;
  const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
  const family = buildProceduralFloraFamily(THREE, {
    speciesIds: ROLLOUT_SPECIES_IDS,
    variantsPerSpecies: 1,
  });
  const buildMs = (typeof performance !== 'undefined' ? performance.now() : 0) - t0;
  _cached = {
    species: family.species,
    family,
    treeIds: family.treeIds,
    shrubIds: family.shrubIds,
    buildMs,
  };
  return _cached;
}

export function disposeFloraPrototypes() {
  if (!_cached) return;
  _cached.family.dispose();
  _cached = null;
}
