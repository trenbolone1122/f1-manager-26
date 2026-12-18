// Regional pit-building architectural skins picked per circuit.
// Defines 4 distinct motorsport paddock identities (cladding colour, signage band,
// architectural trim, roofline silhouette, night accent, and matching Race Control styling).
// All colour triplets are sRGB [0..1] matching PropKit/PAL; converted to linear for GLB uniforms.

export const PIT_SKINS = Object.freeze({
  // Contemporary motorsport carbon, cool concrete & swept titanium airfoil wing
  modern: Object.freeze({
    id: 'modern',
    label: 'Modern Carbon & Titanium Wing',
    roofStyle: 'wing',          // swept cantilevered metallic airfoil blade
    skinStrength: 0.72,
    matteFascia: 0.0,           // keep sleek brushed metallic fascia on modern skin
    // Exterior architectural palette (sRGB [0..1])
    cladding:    [0.64, 0.67, 0.71], // crisp architectural silver-concrete piers
    claddingAlt: [0.76, 0.79, 0.83], // rear/side paddock panel cladding
    band:        [0.12, 0.14, 0.17], // matte carbon-graphite signage band
    trim:        [0.74, 0.78, 0.82], // brushed titanium divider fins & cornice rails
    trimBareKind: 4,                 // stainless/titanium
    fascia:      [0.16, 0.18, 0.22], // dark titanium balcony & roof fascia
    roof:        [0.54, 0.57, 0.62], // cool metallic silver roof slab
    canopy:      [0.78, 0.81, 0.85], // titanium-silver cantilevered airfoil wing
    canopySoffit:[0.24, 0.27, 0.32], // dark ribbed soffit under wing
    strut:       [0.18, 0.20, 0.24], // carbon-steel raked wing masts
    accent:      [0.82, 0.86, 0.90], // crisp silver accent rail
    nightGlow:   [0.86, 0.93, 1.00], // cool architectural LED wash at night
    nightRad:    2.6,
    curtainTint: [0.74, 0.79, 0.84], // cool silver-tinted Paddock Club glazing
    towerShaft:  [0.78, 0.81, 0.85], // tower upper precast panels
    towerBase:   [0.54, 0.57, 0.61], // tower podium stone/concrete
    towerBridge: [0.15, 0.17, 0.21], // Race Control cantilevered bridge fascia
    towerRoof:   [0.34, 0.37, 0.42],
  }),

  // Arabian limestone, deep espresso-bronze signage band, champagne gold & billowing tensile shade sails
  gulf: Object.freeze({
    id: 'gulf',
    label: 'Gulf Travertine & Tensile Shade Canopy',
    roofStyle: 'tensile',       // double-arched cantilevered desert PTFE shade sails on gold V-masts
    skinStrength: 0.96,
    matteFascia: 0.92,          // architectural limestone/sandstone fascia finish
    cladding:    [0.83, 0.76, 0.63], // sunlit Arabian travertine limestone
    claddingAlt: [0.85, 0.79, 0.67], // warm sand-limestone side & rear facades
    band:        [0.21, 0.16, 0.12], // rich warm espresso-bronze signage band
    trim:        [0.80, 0.67, 0.42], // satin champagne-gold anodized fins & cornice
    trimBareKind: 3,                 // warm brass/champagne gold
    fascia:      [0.72, 0.64, 0.50], // warm dressed limestone-sand fascia
    roof:        [0.80, 0.75, 0.66], // sun-bleached desert cream roof deck
    canopy:      [0.87, 0.85, 0.80], // warm ivory-white PTFE tensile shade sails
    canopySoffit:[0.82, 0.77, 0.68], // warm illuminated underside of tensile sail
    strut:       [0.74, 0.61, 0.38], // sculpted champagne-gold V-masts & arch ribs
    accent:      [0.84, 0.70, 0.42], // champagne-gold architectural trim bar
    nightGlow:   [1.00, 0.80, 0.46], // warm amber-gold Arabian night wash
    nightRad:    3.4,
    curtainTint: [0.82, 0.76, 0.65], // warm bronze-champagne Paddock Club glazing
    towerShaft:  [0.85, 0.79, 0.67], // warm limestone tower shaft
    towerBase:   [0.74, 0.67, 0.54], // dressed desert stone podium
    towerBridge: [0.24, 0.18, 0.13], // deep bronze Race Control bridge
    towerRoof:   [0.84, 0.80, 0.72],
  }),

  // Classic European Grand Prix dressed sandstone, forest-slate signage band & pitched standing-seam zinc pavilion
  heritage: Object.freeze({
    id: 'heritage',
    label: 'European Heritage Stone & Zinc Pavilion',
    roofStyle: 'mansard',       // pitched standing-seam zinc-slate Grand Prix pavilion roof
    skinStrength: 0.94,
    matteFascia: 0.88,          // dressed European stone/patinated bronze fascia
    cladding:    [0.80, 0.72, 0.58], // warm European dressed sandstone piers
    claddingAlt: [0.82, 0.75, 0.62], // warm stucco/stone rear & side elevations
    band:        [0.11, 0.25, 0.18], // classic motorsport dark racing-green slate signage band
    trim:        [0.64, 0.53, 0.36], // warm weathered architectural bronze fins & moldings
    trimBareKind: 3,                 // warm bronze/brass
    fascia:      [0.58, 0.50, 0.39], // warm dressed limestone-umber fascia
    roof:        [0.42, 0.45, 0.49], // weathered zinc-slate roof deck
    canopy:      [0.34, 0.38, 0.43], // standing-seam zinc-slate pitched pavilion roof
    canopySoffit:[0.50, 0.38, 0.26], // warm timber & bronze eaves soffit
    strut:       [0.24, 0.21, 0.18], // dark patinated bronze paired columns & knee-braces
    accent:      [0.64, 0.26, 0.20], // subtle European motorsport terracotta-crimson heritage trim
    nightGlow:   [1.00, 0.86, 0.62], // warm tungsten heritage paddock wash
    nightRad:    2.8,
    curtainTint: [0.76, 0.72, 0.65], // warm sandstone-framed Paddock Club mullions
    towerShaft:  [0.78, 0.73, 0.64], // warm European sandstone shaft
    towerBase:   [0.62, 0.56, 0.48], // rusticated sandstone base
    towerBridge: [0.16, 0.23, 0.20], // heritage forest-slate bridge apron
    towerRoof:   [0.34, 0.38, 0.43],
  }),

  // Crisp architectural pearl-white, coastal marine-navy signage band, aqua-cyan ribbon & sculpted white wave canopy
  coastal: Object.freeze({
    id: 'coastal',
    label: 'Coastal Pearl-White Wave & Aqua Ribbon',
    roofStyle: 'wave',          // sculpted bright pearl-white gullwing wave canopy with teak soffit
    skinStrength: 0.96,
    matteFascia: 0.95,          // crisp architectural bright pearl-white matte-satin fascia
    cladding:    [0.85, 0.87, 0.88], // bright crisp architectural pearl-white piers
    claddingAlt: [0.86, 0.88, 0.88], // crisp coastal white composite side & rear panels
    band:        [0.10, 0.18, 0.27], // deep coastal marine-navy signage band
    trim:        [0.84, 0.87, 0.88], // crisp white-silver architectural fins & rails
    trimBareKind: 1,                 // bright brushed aluminium
    fascia:      [0.84, 0.87, 0.88], // crisp architectural pearl-white balcony & roof fascia
    roof:        [0.79, 0.82, 0.85], // bright reflective coastal roof slab
    canopy:      [0.87, 0.88, 0.88], // sculpted pearl-white gullwing wave canopy
    canopySoffit:[0.56, 0.41, 0.27], // warm coastal teak/cedar slatted soffit
    strut:       [0.82, 0.85, 0.88], // sleek angled white tubular V-masts
    accent:      [0.16, 0.76, 0.84], // iconic coastal cyan-aqua architectural ribbon
    nightGlow:   [0.24, 0.86, 0.96], // crisp cyan-aqua architectural night ribbon
    nightRad:    3.2,
    curtainTint: [0.80, 0.85, 0.88], // bright marine-silver Paddock Club glazing
    towerShaft:  [0.86, 0.88, 0.88], // bright white architectural tower shaft
    towerBase:   [0.74, 0.78, 0.82], // clean coastal light-concrete base
    towerBridge: [0.11, 0.19, 0.29], // deep coastal navy Race Control bridge
    towerRoof:   [0.85, 0.87, 0.88],
  }),
});

// Complete mapping for all 25 F1 circuits across the 4 regional pit-building skins.
export const CIRCUIT_PIT_SKIN = Object.freeze({
  // Modern Carbon & Titanium Wing (6)
  'silverstone':   'modern',
  'shanghai':      'modern',
  'suzuka':        'modern',
  'cota':          'modern',
  'interlagos':    'modern',
  'montreal':      'modern',

  // Gulf Travertine & Tensile Shade Canopy (4)
  'yas-marina':    'gulf',
  'sakhir':        'gulf',
  'lusail':        'gulf',
  'jeddah':        'gulf',

  // European Heritage Stone & Zinc Pavilion (9)
  'monza':         'heritage',
  'monaco':        'heritage',
  'spa':           'heritage',
  'barcelona':     'heritage',
  'zandvoort':     'heritage',
  'hungaroring':   'heritage',
  'red-bull-ring': 'heritage',
  'madring':       'heritage',
  'baku':          'heritage',

  // Coastal Pearl-White Wave & Aqua Ribbon (6)
  'miami':         'coastal',
  'marina-bay':    'coastal',
  'las-vegas':     'coastal',
  'albert-park':   'coastal',
  'sepang':        'coastal',
  'mexico-city':   'coastal',
});

export function getPitSkinForCircuit(circuitId) {
  const key = CIRCUIT_PIT_SKIN[String(circuitId || '').toLowerCase()] || 'modern';
  return PIT_SKINS[key] || PIT_SKINS.modern;
}
