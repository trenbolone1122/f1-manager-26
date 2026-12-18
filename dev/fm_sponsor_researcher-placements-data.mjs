// Real 2026 placements for the Update 2 positions. Source data for docs/placements-2026.md.
// Owner: fm_sponsor_researcher. Regenerate the doc with:
//   node dev/fm_sponsor_researcher-gen-placements.mjs
//
// basis: 'photo'    read by eye in a 2026 photograph (URL in the team's sources)
//        'stated'   the team or partner announcement names the position
//        'supplier' the brand makes the item; its mark on the item is not read in a photo
// conf:  'high' | 'medium'
// Anything not listed is unknown and must stay null.

const commons = (driverNo, name, n) =>
  `https://commons.wikimedia.org/wiki/File:FIA_F1_Austria_2026_Nr._${driverNo}_${name}_(${n}).jpg`;

export const NEW_SLOT_IDS = [
  'wheelCover', 'engineFin', 'frontWingFlap', 'rearWingBack', 'chassisTop', 'headrest', 'sidepodTop', 'bargeboard',
  'helmetTop', 'helmetFront', 'helmetRear',
  'suitCollar', 'suitShoulder', 'suitForearm', 'suitBelt', 'suitLeg', 'suitBack', 'gloves', 'boots', 'driverCap',
  'teamShirtSleeve', 'teamShirtBack', 'capSide', 'teamJacket', 'crewSuit', 'crewHelmet', 'headset',
  'garageBoard', 'pitGantry', 'pitWall', 'backdrop', 'transporter', 'hospitality',
];

const PODIUM_AUS = 'https://commons.wikimedia.org/wiki/File:Podium_celebration_at_the_2026_Australian_Grand_Prix_(028A8810).jpg';
const HULK_MONZA = 'https://commons.wikimedia.org/wiki/File:Hulkenberg_Italian_Grand_Prix_2026.jpg';

export const PLACEMENTS = {
  mclaren: {
    name: 'McLaren',
    car: 'Norris, car 1, Austrian GP 2026',
    sources: [
      ['Side view', commons(1, 'Norris', 3)],
      ['Front three-quarter view', commons(1, 'Norris', 2)],
    ],
    slots: {
      wheelCover: ['googlegemini', 'photo', 'high', 'Google four-colour ring on all four covers. It is the Google deal, drawn as the colour ring rather than the Gemini wordmark.'],
      chassisTop: ['hilton', 'photo', 'high', 'Hilton, "For the stay", on the top of the chassis ahead of the cockpit.'],
      headrest: ['googlegemini', 'photo', 'high', 'Gemini spark on both sides of the cockpit surround.'],
      bargeboard: ['intel', 'photo', 'medium', 'Intel on the floor fence ahead of the sidepod. Same real location the existing floor slot stands for.'],
    },
    seen: [
      ['halo', 'mastercard', 'symbol on the front'], ['halo', 'okta', 'rear end'], ['mirror', 'allwyn'],
      ['chassis', 'richardmille', 'upper side'], ['chassis', 'dpworld', 'side panel'], ['noseSide', 'jackdaniels'],
      ['rwEndplateLower', 'groq'], ['nose', 'dell', 'stack'], ['nose', 'deloitte', 'stack'], ['nose', 'cisco', 'stack'],
      ['frontWing', 'mastercard', 'symbol on the main plane'], ['fwEndplate', 'allwyn', 'inner face'], ['helmetVisor', 'allwyn', 'small, on the visor strip'],
    ],
    notInData: ['Ecolab (halo)', 'Iron Mountain (halo)', 'Club Avolta (sidepod leading edge)', 'Hedera (chassis top)'],
    notes: [
      'Racewear: the data has Alpinestars as racewear supplier and PUMA as team kit partner. A trade article says PUMA now makes the race suits too. Gloves and boots stay blank until that is settled.',
    ],
  },
  ferrari: {
    name: 'Ferrari',
    car: 'Hamilton, car 44, Austrian GP 2026; Leclerc race suit, Australian GP 2026 podium',
    sources: [
      ['Side view', commons(44, 'Hamilton', 3)],
      ['Front three-quarter view', commons(44, 'Hamilton', 2)],
      ['Race suit (Leclerc on the podium)', PODIUM_AUS],
    ],
    slots: {
      frontWingFlap: ['hp', 'photo', 'medium', 'HP on the upper flap; Shell V-Power sits on the main plane.'],
      chassisTop: ['zyn', 'photo', 'medium', 'ZYN ahead of the cockpit opening.'],
      headrest: ['rayban', 'photo', 'high', 'Ray-Ban script on both sides of the cockpit surround.'],
      bargeboard: ['puma', 'photo', 'medium', 'PUMA on the leading face ahead of the sidepod.'],
      suitBelt: ['hp', 'photo', 'high', 'Large HP roundel at the waist.'],
      suitForearm: ['richardmille', 'photo', 'medium', 'Richard Mille lettering along the right forearm.'],
    },
    seen: [
      ['halo', 'dxc'], ['mirror', 'zyn'], ['airbox', 'zcg'], ['chassis', 'richardmille'],
      ['nose', 'unicredit', 'stack'], ['nose', 'whoop', 'stack'], ['nose', 'bingx', 'stack'], ['nose', 'ibm', 'stack'], ['nose', 'shell', 'stack'],
      ['frontWing', 'shell', 'V-Power on the main plane'], ['helmetSide', 'bitdefender', 'below UniCredit on Hamilton\'s helmet'],
    ],
    notInData: ['Genesys (nose stack)'],
    notes: [
      'helmetTop is left blank. Hamilton\'s crown is his personal Perplexity position (contract section C) and Leclerc\'s crown was not read in a photo.',
    ],
  },
  redbull: {
    name: 'Red Bull',
    car: 'Verstappen, car 3, Austrian GP 2026',
    sources: [
      ['Side view', commons(3, 'Verstappen', 3)],
      ['Front three-quarter view', commons(3, 'Verstappen', 2)],
      ['Headwear partner list', 'https://f1salaries.com/sponsors/red-bull/'],
    ],
    slots: {
      chassisTop: ['tagheuer', 'photo', 'high', 'TAG Heuer shield on the top of the chassis ahead of the cockpit.'],
      headrest: ['gate', 'photo', 'high', 'Gate mark and wordmark on both sides of the cockpit surround.'],
      sidepodTop: ['pepejeans', 'photo', 'medium', 'Pepe Jeans script on the inboard top edge of the sidepod.'],
      bargeboard: ['hardrock', 'photo', 'medium', 'Hard Rock on the leading edge ahead of the sidepod.'],
      capSide: ['newera', 'supplier', 'medium', 'New Era is the headwear partner; its flag sits on the side of its caps.'],
    },
    seen: [
      ['halo', 'damac', 'front and side'], ['halo', 'visa', 'rear'], ['halo', 'avatrade'], ['mirror', 'rokt'],
      ['chassis', 'carlyle'], ['chassis', '1password'], ['rwEndplateLower', 'heineken'],
      ['nose', 'visa', 'stack'], ['nose', 'gate', 'stack'], ['nose', 'att', 'stack'], ['nose', 'tagheuer', 'stack'], ['nose', 'carlyle', 'stack'], ['nose', 'mobil1', 'stack'],
      ['frontWing', 'visa', 'main plane'], ['fwEndplate', 'att'], ['floor', 'siemens', 'small, floor edge'], ['floor', 'hexagon', 'small, floor edge'],
    ],
    notInData: [],
    notes: [
      'Verstappen\'s helmet shows Oracle on the visor strip and DAMAC low on the side. The exact helmet position is not clear enough to assign a new slot.',
    ],
  },
  mercedes: {
    name: 'Mercedes',
    car: 'Russell, car 63, Austrian GP 2026; Russell race suit, Australian GP 2026 podium',
    sources: [
      ['Side view', commons(63, 'Russell', 3)],
      ['Front three-quarter view', commons(63, 'Russell', 2)],
      ['Race suit (Russell on the podium)', PODIUM_AUS],
    ],
    slots: {
      frontWingFlap: ['petronas', 'photo', 'medium', 'Petronas on the flap; Petronas Syntium on the main plane.'],
      headrest: ['amd', 'photo', 'high', 'AMD on the cockpit surround beside the helmet.'],
      suitCollar: ['teamviewer', 'photo', 'high', 'TeamViewer across the collar.'],
      suitShoulder: ['adidas', 'photo', 'medium', 'adidas three stripes run along both shoulders.'],
      suitBelt: ['microsoft', 'photo', 'high', 'Microsoft on the waist band.'],
    },
    seen: [
      ['halo', 'crowdstrike'], ['mirror', 'petronas'], ['cockpit', 'nubank', 'front, beside the mirror'], ['cockpit', 'g42', 'side'],
      ['chassis', 'amg'], ['chassis', 'qualcomm', 'Snapdragon'], ['noseSide', 'einhell'], ['fwEndplate', 'iwc'],
      ['engineCover', 'solera', 'upper'], ['nose', 'sap', 'stack'], ['nose', 'ineos', 'stack'], ['nose', 'crowdstrike', 'stack'],
      ['frontWing', 'petronas', 'Syntium on the main plane'], ['rwEndplate', 'crowdstrike'],
      ['suitChest', 'ubs', 'patch'], ['suitChest', 'sap', 'patch'], ['suitChest', 'amd', 'patch'], ['suitChest', 'iwc', 'patch'],
    ],
    notInData: [],
    notes: [
      'The rear wing endplate reads CrowdStrike on the upper part and Petronas Primax on the lower part. The current defaults have Qualcomm upper and CrowdStrike lower.',
    ],
  },
  astonmartin: {
    name: 'Aston Martin',
    car: 'Alonso, car 14, Austrian GP 2026',
    sources: [
      ['Side view', commons(14, 'Alonso', 3)],
      ['Front three-quarter view', commons(14, 'Alonso', 2)],
    ],
    slots: {
      wheelCover: ['celsius', 'photo', 'high', 'CELSIUS lettering on the wheel covers.'],
      engineFin: ['zscaler', 'photo', 'medium', 'Zscaler at the top of the engine cover spine. It also heads the nose stack.'],
      headrest: ['valvoline', 'photo', 'high', 'Valvoline mark on both sides of the cockpit surround.'],
      sidepodTop: ['boss', 'photo', 'medium', 'BOSS on the sidepod shoulder, and on both mirrors.'],
    },
    seen: [
      ['halo', 'breitling', 'front and side'], ['halo', 'cognition', 'rear'], ['mirror', 'boss'], ['chassis', 'pepperstone'], ['cockpit', 'cohere'],
      ['engineCover', 'cognizant'], ['engineCover', 'valvoline'], ['rearWing', 'arm', 'upper edge'],
      ['floor', 'atlasair', 'small, floor edge'], ['floor', 'ukg', 'small, floor edge'],
      ['nose', 'zscaler', 'stack'], ['nose', 'xerox', 'stack'], ['nose', 'netapp', 'stack'], ['nose', 'valvoline', 'stack'],
      ['frontWing', 'aramco'], ['noseSide', 'cognizant', 'near the tip'], ['airbox', 'puma', 'small cat below CoreWeave'],
    ],
    notInData: ['NexGen (halo and nose stack)', 'CoinPayments (nose side)', 'Circle (nose side, lower)'],
    notes: [],
  },
  williams: {
    name: 'Williams',
    car: 'Albon, car 23, Austrian GP 2026',
    sources: [
      ['Side view', commons(23, 'Albon', 3)],
      ['Front three-quarter view', commons(23, 'Albon', 2)],
      ['Sparco racewear announcement', 'https://www.williamsf1.com/articles/e6f0bf47-67cd-4f33-bb57-7f14940c26c1/sparco-atlassian-williams-f1-team-official-racewear-and-technical-apparel-supplier'],
      ['Headwear partner list', 'https://f1salaries.com/sponsors/williams/'],
    ],
    slots: {
      wheelCover: ['jackpotcity', 'photo', 'high', 'Jackpot City lettering on the wheel covers.'],
      engineFin: ['wilkinsonsword', 'photo', 'medium', 'Wilkinson Sword mark on the engine cover fin.'],
      chassisTop: ['barclays', 'photo', 'medium', 'Barclays above the race number ahead of the cockpit; BNY sits just below it.'],
      headrest: ['atlassian', 'photo', 'medium', 'Atlassian mark on the cockpit surround beside the helmet.'],
      gloves: ['sparco', 'supplier', 'medium', 'Sparco supplies all team race suits and mechanics overalls from 2026. Gloves are not named in the announcement.'],
      boots: ['sparco', 'supplier', 'medium', 'As gloves.'],
      capSide: ['newera', 'supplier', 'medium', 'New Era is the headwear partner; its flag sits on the side of its caps.'],
    },
    seen: [
      ['halo', 'airia', 'front and side'], ['halo', 'keepersecurity', 'rear'], ['mirror', 'barclays'],
      ['chassis', 'brillio'], ['chassis', 'gulf', 'roundel'], ['cockpit', 'kraken', 'behind Claude'],
      ['fwEndplate', 'wilkinsonsword'], ['fwEndplate', 'betway', 'inner face'],
      ['nose', 'gulf', 'stack'], ['nose', 'komatsu', 'stack'], ['nose', 'claude', 'stack'], ['nose', 'betway', 'stack'], ['nose', 'brillio', 'stack'], ['nose', 'vastdata', 'stack'],
      ['chassis', 'bny', 'top, below Barclays'], ['frontWing', 'atlassian'],
    ],
    notInData: [],
    notes: [],
  },
  audi: {
    name: 'Audi',
    car: 'Hülkenberg, car 27, Austrian GP 2026; grid photo, Italian GP 2026',
    sources: [
      ['Side view', commons(27, 'H%C3%BClkenberg', 3)],
      ['Front three-quarter view', commons(27, 'H%C3%BClkenberg', 2)],
      ['Driver, helmet and crew on the grid at Monza', HULK_MONZA],
    ],
    slots: {
      headrest: ['bp', 'photo', 'high', 'bp on both sides of the cockpit surround.'],
      bargeboard: ['ninjaone', 'photo', 'medium', 'NinjaOne on the vane ahead of the sidepod. Same real location the existing floor slot stands for.'],
      helmetTop: ['nexo', 'photo', 'high', 'NEXO on the crown of Hülkenberg\'s helmet.'],
      suitShoulder: ['adidas', 'photo', 'high', 'adidas three stripes on both shoulders.'],
      suitBelt: ['adidas', 'photo', 'medium', 'adidas mark on the waist band. Revolut sits across the abdomen just above it.'],
      teamShirtBack: ['revolut', 'photo', 'high', 'Revolut under the Audi rings on the back of the team polo.'],
      crewSuit: ['revolut', 'photo', 'high', 'Revolut under the Audi rings on the pit crew overalls. The black crew suit also carries Castrol on the back.'],
    },
    seen: [
      ['halo', 'revolut', 'mark on the front'], ['halo', 'gillette', 'side'], ['halo', 'hyatt', 'World of Hyatt, rear'], ['mirror', 'revolut'],
      ['noseSide', 'elevenlabs'], ['fwEndplate', 'icberlin', 'outer face'],
      ['nose', 'perk', 'stack'], ['nose', 'visitqatar', 'stack'], ['nose', 'libertex', 'stack'], ['frontWing', 'revolut'],
      ['rearWing', 'audi', 'rings on the front face'], ['helmetSide', 'castrol'], ['helmetSide', 'perk'], ['helmetSide', 'visitqatar', 'low on the side'],
      ['suitChest', 'audi', 'rings on the chest; Revolut below'], ['suitArm', 'nexo', 'sleeve patch'], ['cap', 'adidas', 'crew cap front'],
    ],
    notInData: ['OMP (driver gloves)'],
    notes: [
      'The rear wing carries the Audi rings in the photo. The current defaults have Revolut there.',
    ],
  },
  alpine: {
    name: 'Alpine',
    car: 'Gasly, car 10, Austrian GP 2026',
    sources: [
      ['Side view', commons(10, 'Gasly', 3)],
      ['Front three-quarter view', commons(10, 'Gasly', 2)],
      ['Castore team kit announcement (names the pit gantry and pit crew overalls)', 'https://www.alpinef1.com/news/castore-become-official-team-kit-partner'],
      ['Headwear and racewear supplier list', 'https://f1salaries.com/sponsors/alpine/'],
    ],
    slots: {
      frontWingFlap: ['bwt', 'photo', 'medium', 'BWT on the pink upper flap, both sides.'],
      gloves: ['alpinestars', 'supplier', 'medium', 'Alpinestars is the racewear supplier. Mark on the gloves not read in a photo.'],
      boots: ['alpinestars', 'supplier', 'medium', 'As gloves.'],
      capSide: ['newera', 'supplier', 'medium', 'New Era is the headwear partner; its flag sits on the side of its caps.'],
    },
    seen: [
      ['noseSide', 'etoro'], ['cockpit', 'modocasino'], ['cockpit', 'avature'], ['cockpit', 'mercadolibre'], ['cockpit', 'castore', 'small mark'],
      ['rwEndplateLower', 'indramind'], ['airbox', 'eni', 'Enilive'],
      ['nose', 'catonetworks', 'stack'], ['nose', 'arcticwolf', 'stack'], ['nose', 'msccruises', 'stack'], ['nose', 'eni', 'stack'],
      ['floor', 'delphi', 'floor edge'], ['helmetVisor', 'msccruises', 'visor strip on Gasly\'s helmet'],
    ],
    notInData: ['Businessolver (halo)', 'ADA Cosmetics (sidepod, lower)'],
    notes: [
      'Castore: the team kit announcement says Castore branding is on the pit stop gantry and on the race overalls of the "Castore Pit Crew" (made for 2025, multi-year). That is a second mark beside the title partner on `pitGantry` and `crewSuit`, so it is recorded here and not as the slot holder.',
    ],
  },
  haas: {
    name: 'Haas',
    car: 'Bearman, car 87, Austrian GP 2026',
    sources: [
      ['Side view', commons(87, 'Bearman', 3)],
      ['Front three-quarter view', commons(87, 'Bearman', 2)],
      ['Headwear and racewear supplier list', 'https://f1salaries.com/sponsors/haas/'],
    ],
    slots: {
      headrest: ['toyotagazooracing', 'photo', 'medium', 'TGR mark on both sides of the cockpit surround.'],
      sidepodTop: ['emburse', 'photo', 'medium', 'Emburse on the sidepod shoulder beside the cockpit.'],
      gloves: ['alpinestars', 'supplier', 'medium', 'Alpinestars is the racewear partner. Mark on the gloves not read in a photo.'],
      boots: ['alpinestars', 'supplier', 'medium', 'As gloves.'],
      capSide: ['newera', 'supplier', 'medium', 'New Era is the headwear partner; its flag sits on the side of its caps.'],
    },
    seen: [
      ['halo', 'singha', 'front'], ['halo', 'orion180', 'side'], ['halo', 'playngo', 'rear, small'],
      ['fwEndplate', 'mphasis'], ['noseSide', 'infobip'], ['noseSide', 'uchicagomedicine'], ['sidepod', 'fixnetwork', 'front flank'],
      ['nose', 'zoomex', 'stack'], ['nose', 'uchicagomedicine', 'stack'], ['nose', 'mphasis', 'stack'], ['nose', 'infobip', 'stack'],
      ['helmetVisor', 'haasautomation', 'visor strip on Bearman\'s helmet'], ['helmetVisor', 'singha', 'visor strip, right'],
    ],
    notInData: ['Vellamo (both mirrors)'],
    notes: [],
  },
  racingbulls: {
    name: 'Racing Bulls',
    car: 'Lawson, car 30, Austrian GP 2026',
    sources: [
      ['Side view', commons(30, 'Lawson', 3)],
      ['Front three-quarter view', commons(30, 'Lawson', 2)],
    ],
    slots: {
      frontWingFlap: ['redbull', 'photo', 'medium', 'Red Bull lettering on the flap, both sides.'],
      headrest: ['mobil', 'photo', 'high', 'Mobil on both sides of the cockpit surround.'],
      sidepodTop: ['confluent', 'photo', 'medium', 'Confluent along the upper edge of the sidepod.'],
    },
    seen: [
      ['halo', 'xmtrading', 'front and side'], ['halo', 'redbull', 'front'], ['halo', 'yugo', 'rear'],
      ['rearWing', 'tudor', 'across the front face'], ['fwEndplate', 'cashapp'],
      ['nose', 'visa', 'stack'], ['nose', 'dynatrace', 'stack'], ['nose', 'octave', 'stack'], ['nose', 'neft', 'stack'],
      ['helmetVisor', 'visa', 'visor strip on Lawson\'s helmet'], ['helmetVisor', 'mobil1', 'visor strip, right'], ['helmetSide', 'ford', 'oval above the visor'],
    ],
    notInData: ['Hahnair (both mirrors)'],
    notes: [
      'The rear wing reads TUDOR across the front face, with Visa on the endplate. The current defaults have Visa on the rear wing.',
    ],
  },
  cadillac: {
    name: 'Cadillac',
    car: 'Bottas, car 77, Austrian GP 2026; show car, Australian GP 2026',
    sources: [
      ['Side view', commons(77, 'Bottas', 3)],
      ['Front three-quarter view', commons(77, 'Bottas', 2)],
      ['Head-on view of the car', 'https://commons.wikimedia.org/wiki/File:Cadillac_at_the_2026_Australian_Grand_Prix_(028A7894).jpg'],
      ['Partner roles (Alpinestars, Tommy Hilfiger)', 'https://www.cadillacf1team.com/partners'],
    ],
    slots: {
      chassisTop: ['tommyhilfiger', 'photo', 'medium', 'Tommy Hilfiger flag on the top surface between the front wheels, heading the nose stack.'],
      headrest: ['jimbeam', 'photo', 'high', 'Jim Beam on both sides of the cockpit surround.'],
      bargeboard: ['jimbeam', 'photo', 'high', 'Jim Beam on the floor fence ahead of the sidepod.'],
      gloves: ['alpinestars', 'supplier', 'medium', 'Alpinestars is the technical racewear supplier. Mark on the gloves not read in a photo.'],
      boots: ['alpinestars', 'supplier', 'medium', 'As gloves.'],
    },
    seen: [
      ['mirror', 'ifs'], ['chassis', 'claro'], ['fwEndplate', 'corescientific'],
      ['nose', 'twgai', 'stack'], ['nose', 'tommyhilfiger', 'stack'], ['nose', 'tenneco', 'stack'],
    ],
    notInData: ['Gainbridge (nose stack)'],
    notes: [
      'The front wing endplate reads Core Scientific in the photo. The current defaults have Tommy Hilfiger there.',
      'The Tommy Hilfiger announcement says its logo is on the car and the driver suits, without naming the suit position: https://www.cadillacf1team.com/news/tommy-hilfiger-joins-cadillac-formula-1-r-team-as-official-apparel-partner',
    ],
  },
};
