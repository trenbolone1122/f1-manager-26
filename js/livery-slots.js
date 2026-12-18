// F1 Manager 26: sponsor slots of a car, race suit, helmet and team kit, and the real 2026 placement for every team.
// Owner: fm_livery_artist. Pure data and pure helpers: no DOM, no Three.js, safe under Node. js/livery.js re-exports everything here.
//
// A slot is a place where exactly one brand's logo is painted. team.livery.slots[slotId] holds a brand id or null
// (null = clean paint). The painter (js/livery.js), the helmet (js/helmet.js) and the 2D kit (js/kit2d.js) read it.
import { BRANDS, brandById } from './data/sponsors.js';     // brand colours for autoLivery (update 12); pure data, no imports
import { engineById } from './data/paddock.js';
import { BRAND_LOGO, brandId as logoId } from './data/brand-assets.js';     // update 14b: the real logo of the brand a team is named after; pure data
import { teamById } from './data/season.js';                                // a founded team's definition while a career is bound (def.identity)

/**
 * cls: 'prime' (title level), 'major', 'minor', 'trim' (the small ones), 'board' (the partner board: one slot, many logos).
 * exposure: relative TV value on one scale for every area. The 17 original car positions sum to 100; the car positions
 * added in update 2 come on top (the car sums to 117), so the three prime positions keep their weight against the rest.
 * vis: 'tv' = the race cameras show it (car, helmet, the visible suit and crew positions, the pit box),
 *      'paddock' = seen in the garage, on team wear and in the paddock, not on the race feed.
 * area: 'car', 'helmet', 'suit' (the driver: race suit, gloves, boots and podium cap all stay in 'suit', there is no 'wear'
 *       area), 'kit' (team wear, crew, garage and paddock).
 * Update 2 (28 Nov) grew the list from 24 to 57. The old ids keep their meaning, order, class and exposure.
 * Update 5 added 16 more (73): two on the nose, six on the race suit front and legs, two on the helmet, three on the
 * team shirt front and three on the team jacket front. They have no real 2026 placement on record, so they start empty
 * for every team and for every older save.
 * Update 11 added 18 more (91): six on the car, ten around the garage and the pit wall, and the partner board grew to
 * 60 names in two rows (boardTop, boardRow: 'places' is how many names a row holds). They start empty for every team
 * and for every older save as well.
 */
export const SLOTS = [
  // ---- car
  { id: 'sidepod', label: 'Sidepod', area: 'car', cls: 'prime', exposure: 19, vis: 'tv' },
  { id: 'engineCover', label: 'Engine cover', area: 'car', cls: 'prime', exposure: 15, vis: 'tv' },
  { id: 'rearWing', label: 'Rear wing', area: 'car', cls: 'prime', exposure: 13, vis: 'tv' },
  { id: 'nose', label: 'Nose', area: 'car', cls: 'major', exposure: 7, vis: 'tv' },
  { id: 'frontWing', label: 'Front wing', area: 'car', cls: 'major', exposure: 6, vis: 'tv' },
  { id: 'airbox', label: 'Airbox', area: 'car', cls: 'major', exposure: 6, vis: 'tv' },
  { id: 'halo', label: 'Halo', area: 'car', cls: 'major', exposure: 5, vis: 'tv' },
  { id: 'chassis', label: 'Chassis side', area: 'car', cls: 'major', exposure: 5, vis: 'tv' },
  { id: 'sidepodLower', label: 'Sidepod, second position', area: 'car', cls: 'major', exposure: 5, vis: 'tv' },
  { id: 'rwEndplate', label: 'Rear wing endplate', area: 'car', cls: 'minor', exposure: 4, vis: 'tv' },
  { id: 'fwEndplate', label: 'Front wing endplate', area: 'car', cls: 'minor', exposure: 3, vis: 'tv' },
  { id: 'cockpit', label: 'Cockpit side', area: 'car', cls: 'minor', exposure: 3, vis: 'tv' },
  { id: 'engineCoverRear', label: 'Engine cover, rear', area: 'car', cls: 'minor', exposure: 3, vis: 'tv' },
  { id: 'noseSide', label: 'Nose side', area: 'car', cls: 'minor', exposure: 2, vis: 'tv' },
  { id: 'rwEndplateLower', label: 'Rear wing endplate, lower', area: 'car', cls: 'minor', exposure: 2, vis: 'tv' },
  { id: 'floor', label: 'Floor edge', area: 'car', cls: 'minor', exposure: 1, vis: 'tv' },
  { id: 'mirror', label: 'Mirrors', area: 'car', cls: 'minor', exposure: 1, vis: 'tv' },
  // car, update 2
  { id: 'sidepodTop', label: 'Sidepod top', area: 'car', cls: 'minor', exposure: 3, vis: 'tv' },
  { id: 'rearWingBack', label: 'Rear wing, rear face', area: 'car', cls: 'minor', exposure: 3, vis: 'tv' },
  { id: 'engineFin', label: 'Engine cover fin', area: 'car', cls: 'minor', exposure: 3, vis: 'tv' },
  { id: 'wheelCover', label: 'Wheel covers', area: 'car', cls: 'minor', exposure: 2, vis: 'tv' },
  { id: 'chassisTop', label: 'Chassis top', area: 'car', cls: 'minor', exposure: 2, vis: 'tv' },
  { id: 'frontWingFlap', label: 'Front wing flap', area: 'car', cls: 'minor', exposure: 2, vis: 'tv' },
  { id: 'headrest', label: 'Headrest', area: 'car', cls: 'trim', exposure: 1, vis: 'tv' },
  { id: 'bargeboard', label: 'Floor fence', area: 'car', cls: 'trim', exposure: 1, vis: 'tv' },
  // car, update 5: the nose carries three positions and the race number (tip, number, main logo, upper)
  { id: 'noseTip', label: 'Nose tip', area: 'car', cls: 'minor', exposure: 3, vis: 'tv' },
  { id: 'noseUpper', label: 'Nose, upper', area: 'car', cls: 'minor', exposure: 2, vis: 'tv' },
  // car, update 11
  { id: 'noseFlank', label: 'Nose flank', area: 'car', cls: 'trim', exposure: 2, vis: 'tv' },
  { id: 'haloSide', label: 'Halo side', area: 'car', cls: 'minor', exposure: 3, vis: 'tv' },
  { id: 'sidepodInlet', label: 'Sidepod inlet', area: 'car', cls: 'trim', exposure: 2, vis: 'tv' },
  { id: 'fwEndplateInner', label: 'Front wing endplate, inside', area: 'car', cls: 'trim', exposure: 1, vis: 'tv' },
  { id: 'rearCrash', label: 'Rear crash structure', area: 'car', cls: 'trim', exposure: 1, vis: 'tv' },
  { id: 'rearWingMain', label: 'Rear wing main plane', area: 'car', cls: 'trim', exposure: 2, vis: 'tv' },
  // car, update 16: five positions the onboard camera reads. The halo's front hoop on the face towards the driver (centre, and
  // left and right of it as the driver sees them), the top of the body between the cockpit and the foot of the halo pillar, and
  // the top of the steering wheel. All five read upright from the cockpit and from the camera above the driver's head.
  { id: 'haloFront', label: 'Halo front', area: 'car', cls: 'minor', exposure: 4, vis: 'tv' },
  { id: 'haloFrontLeft', label: 'Halo front left', area: 'car', cls: 'minor', exposure: 2, vis: 'tv' },
  { id: 'haloFrontRight', label: 'Halo front right', area: 'car', cls: 'minor', exposure: 2, vis: 'tv' },
  { id: 'cockpitFront', label: 'Cockpit front', area: 'car', cls: 'minor', exposure: 3, vis: 'tv' },
  { id: 'steeringWheel', label: 'Steering wheel', area: 'car', cls: 'trim', exposure: 2, vis: 'tv' },
  // The flat inlet shoulder ahead of the old sidepodTop downwash ramp. One deal covers both sides.
  { id: 'sidepodShoulder', label: 'Sidepod top, front', area: 'car', cls: 'minor', exposure: 3, vis: 'tv' },
  // ---- driver: race suit, gloves, boots, podium cap
  { id: 'suitChest', label: 'Race suit chest', area: 'suit', cls: 'major', exposure: 6, vis: 'tv' },
  { id: 'suitArm', label: 'Race suit sleeve', area: 'suit', cls: 'minor', exposure: 3, vis: 'tv' },
  { id: 'suitShoulder', label: 'Race suit upper chest', area: 'suit', cls: 'minor', exposure: 3, vis: 'tv' },
  { id: 'suitCollar', label: 'Race suit collar', area: 'suit', cls: 'trim', exposure: 1, vis: 'tv' },
  { id: 'suitForearm', label: 'Race suit forearm', area: 'suit', cls: 'minor', exposure: 2, vis: 'tv' },
  { id: 'gloves', label: 'Gloves', area: 'suit', cls: 'minor', exposure: 2, vis: 'tv' },
  { id: 'driverCap', label: 'Podium cap', area: 'suit', cls: 'minor', exposure: 2, vis: 'tv' },
  { id: 'suitBack', label: 'Race suit back', area: 'suit', cls: 'minor', exposure: 2, vis: 'paddock' },
  { id: 'suitLeg', label: 'Race suit leg', area: 'suit', cls: 'minor', exposure: 2, vis: 'paddock' },
  { id: 'suitBelt', label: 'Race suit belt', area: 'suit', cls: 'trim', exposure: 1, vis: 'paddock' },
  { id: 'boots', label: 'Boots', area: 'suit', cls: 'trim', exposure: 1, vis: 'paddock' },
  // race suit front and legs, update 5
  { id: 'suitChestLower', label: 'Race suit lower chest', area: 'suit', cls: 'minor', exposure: 2, vis: 'tv' },
  { id: 'suitAbdomen', label: 'Race suit abdomen', area: 'suit', cls: 'minor', exposure: 2, vis: 'paddock' },
  { id: 'suitSide', label: 'Race suit side panel', area: 'suit', cls: 'trim', exposure: 1, vis: 'paddock' },
  { id: 'suitHip', label: 'Race suit hip', area: 'suit', cls: 'trim', exposure: 1, vis: 'paddock' },
  { id: 'suitKnee', label: 'Race suit knee', area: 'suit', cls: 'trim', exposure: 1, vis: 'paddock' },
  { id: 'suitShin', label: 'Race suit shin', area: 'suit', cls: 'trim', exposure: 1, vis: 'paddock' },
  // ---- helmet
  { id: 'helmetVisor', label: 'Helmet visor strip', area: 'helmet', cls: 'minor', exposure: 3, vis: 'tv' },
  { id: 'helmetSide', label: 'Helmet side', area: 'helmet', cls: 'minor', exposure: 2, vis: 'tv' },
  { id: 'helmetTop', label: 'Helmet crown', area: 'helmet', cls: 'minor', exposure: 3, vis: 'tv' },
  { id: 'helmetFront', label: 'Helmet chin bar', area: 'helmet', cls: 'minor', exposure: 2, vis: 'tv' },
  { id: 'helmetRear', label: 'Helmet rear', area: 'helmet', cls: 'trim', exposure: 1, vis: 'tv' },
  // helmet, update 5
  { id: 'helmetChinSide', label: 'Helmet chin bar, sides', area: 'helmet', cls: 'minor', exposure: 2, vis: 'tv' },
  { id: 'helmetLowerSide', label: 'Helmet lower side', area: 'helmet', cls: 'trim', exposure: 1, vis: 'tv' },
  // ---- team wear, crew, garage and paddock
  { id: 'garage', label: 'Garage wall', area: 'kit', cls: 'minor', exposure: 2, vis: 'tv' },
  { id: 'cap', label: 'Team cap', area: 'kit', cls: 'minor', exposure: 2, vis: 'paddock' },
  { id: 'teamShirt', label: 'Team shirt', area: 'kit', cls: 'minor', exposure: 2, vis: 'paddock' },
  { id: 'crewSuit', label: 'Pit crew overalls', area: 'kit', cls: 'minor', exposure: 3, vis: 'tv' },
  { id: 'crewHelmet', label: 'Pit crew helmets', area: 'kit', cls: 'minor', exposure: 2, vis: 'tv' },
  { id: 'pitGantry', label: 'Pit box gantry', area: 'kit', cls: 'minor', exposure: 3, vis: 'tv' },
  { id: 'pitWall', label: 'Pit wall stand', area: 'kit', cls: 'minor', exposure: 2, vis: 'tv' },
  { id: 'headset', label: 'Pit wall headsets', area: 'kit', cls: 'trim', exposure: 1, vis: 'paddock' },
  { id: 'teamShirtBack', label: 'Team shirt back', area: 'kit', cls: 'trim', exposure: 1, vis: 'paddock' },
  { id: 'teamShirtSleeve', label: 'Team shirt sleeve', area: 'kit', cls: 'trim', exposure: 1, vis: 'paddock' },
  { id: 'capSide', label: 'Team cap side', area: 'kit', cls: 'trim', exposure: 1, vis: 'paddock' },
  { id: 'teamJacket', label: 'Team jacket', area: 'kit', cls: 'minor', exposure: 2, vis: 'paddock' },
  { id: 'backdrop', label: 'Media backdrop', area: 'kit', cls: 'minor', exposure: 2, vis: 'paddock' },
  { id: 'transporter', label: 'Transporter', area: 'kit', cls: 'trim', exposure: 1, vis: 'paddock' },
  { id: 'hospitality', label: 'Hospitality unit', area: 'kit', cls: 'trim', exposure: 1, vis: 'paddock' },
  // team shirt and team jacket fronts, update 5
  { id: 'teamShirtUpper', label: 'Team shirt upper chest', area: 'kit', cls: 'minor', exposure: 2, vis: 'paddock' },
  { id: 'teamShirtLower', label: 'Team shirt lower front', area: 'kit', cls: 'trim', exposure: 1, vis: 'paddock' },
  { id: 'teamShirtCollar', label: 'Team shirt collar', area: 'kit', cls: 'trim', exposure: 1, vis: 'paddock' },
  { id: 'teamJacketUpper', label: 'Team jacket upper chest', area: 'kit', cls: 'trim', exposure: 1, vis: 'paddock' },
  { id: 'teamJacketLower', label: 'Team jacket lower front', area: 'kit', cls: 'trim', exposure: 1, vis: 'paddock' },
  { id: 'teamJacketSleeve', label: 'Team jacket sleeve', area: 'kit', cls: 'trim', exposure: 1, vis: 'paddock' },
  // garage, pit wall and pit lane, update 11
  { id: 'garageHeader', label: 'Garage header', area: 'kit', cls: 'minor', exposure: 3, vis: 'tv' },
  { id: 'garageWallLeft', label: 'Garage wall, left', area: 'kit', cls: 'minor', exposure: 1, vis: 'paddock' },
  { id: 'garageWallRight', label: 'Garage wall, right', area: 'kit', cls: 'minor', exposure: 1, vis: 'paddock' },
  { id: 'garageFloor', label: 'Garage floor', area: 'kit', cls: 'minor', exposure: 2, vis: 'tv' },
  { id: 'garageCabinets', label: 'Tool cabinets', area: 'kit', cls: 'trim', exposure: 1, vis: 'paddock' },
  { id: 'tyreBlankets', label: 'Tyre blankets', area: 'kit', cls: 'trim', exposure: 2, vis: 'tv' },
  { id: 'pitWallCanopy', label: 'Pit wall canopy', area: 'kit', cls: 'minor', exposure: 3, vis: 'tv' },
  { id: 'pitWallScreens', label: 'Pit wall screens', area: 'kit', cls: 'trim', exposure: 1, vis: 'paddock' },
  { id: 'pitWallSide', label: 'Pit wall end panels', area: 'kit', cls: 'trim', exposure: 1, vis: 'paddock' },
  { id: 'pitBoard', label: 'Pit board', area: 'kit', cls: 'trim', exposure: 2, vis: 'tv' },
  // the partner board on the garage wall: holds no single brand. It shows every active partner without a position of
  // its own (teamVisual.livery.board, a list of brand ids). team.livery.slots.garageBoard stays null.
  { id: 'garageBoard', label: 'Garage partner board', area: 'kit', cls: 'board', exposure: 1, vis: 'paddock' },
  // update 11: the board holds 60 names in two rows, a headline row of 8 at double size over 52 standard names
  // (teamVisual.livery.boardRows = { top: [brand ids], row: [brand ids] }). Neither id ever holds a brand in livery.slots.
  { id: 'boardTop', label: 'Partner board, headline row', area: 'kit', cls: 'board', places: 8, exposure: 1, vis: 'paddock' },
  { id: 'boardRow', label: 'Partner board', area: 'kit', cls: 'board', places: 52, exposure: 1, vis: 'paddock' },
];
/** Slot ids that existed in the released build (saves made before update 2 hold only these). */
export const SLOT_IDS_V1 = ['sidepod', 'engineCover', 'rearWing', 'nose', 'frontWing', 'airbox', 'halo', 'chassis', 'sidepodLower', 'rwEndplate', 'fwEndplate',
  'cockpit', 'engineCoverRear', 'noseSide', 'rwEndplateLower', 'floor', 'mirror', 'suitChest', 'suitArm', 'helmetVisor', 'helmetSide', 'garage', 'cap', 'teamShirt'];
export const SLOT_IDS = SLOTS.map(s => s.id);
/** Slot ids added in update 5. No team has a default for them: a save made before update 5 gets them empty. */
export const SLOT_IDS_U5 = ['noseTip', 'noseUpper', 'suitChestLower', 'suitAbdomen', 'suitSide', 'suitHip', 'suitKnee', 'suitShin',
  'helmetChinSide', 'helmetLowerSide', 'teamShirtUpper', 'teamShirtLower', 'teamShirtCollar', 'teamJacketUpper', 'teamJacketLower', 'teamJacketSleeve'];
/** Slot ids added in update 11. No team has a default for them either: every older save gets them empty. */
export const SLOT_IDS_U11 = ['noseFlank', 'haloSide', 'sidepodInlet', 'fwEndplateInner', 'rearCrash', 'rearWingMain',
  'garageHeader', 'garageWallLeft', 'garageWallRight', 'garageFloor', 'garageCabinets', 'tyreBlankets',
  'pitWallCanopy', 'pitWallScreens', 'pitWallSide', 'pitBoard', 'boardTop', 'boardRow'];
/** Slot ids added in update 16 (the onboard positions). No team has a default for them: every older save gets them empty. */
export const SLOT_IDS_U16 = ['haloFront', 'haloFrontLeft', 'haloFrontRight', 'cockpitFront', 'steeringWheel'];
export const SLOT_IDS_U17 = ['sidepodShoulder'];
/** How many names each row of the partner board holds (update 11): { boardTop: 8, boardRow: 52 }. */
export const BOARD_PLACES = Object.fromEntries(SLOTS.filter(s => s.places).map(s => [s.id, s.places]));
export const slotById = Object.fromEntries(SLOTS.map(s => [s.id, s]));

// Lewis Hamilton's helmet crown carries Perplexity, his personal partner, on every team he drives for. It is not a team
// position: no slot assignment, deal or livery change touches it. For him the team's helmetTop brand is ignored.
export const PERSONAL_MARKS = { hamilton: { helmetTop: 'perplexity' } };
/** Brand a driver carries personally in a slot (never the team's to change), or null. */
export function personalMark(driverId, slotId) { const p = PERSONAL_MARKS[driverId]; return (p && p[slotId]) || null; }
/** True when the slot is locked for this driver (the livery screen shows it as locked and says why). */
export function slotLocked(driverId, slotId) { return !!personalMark(driverId, slotId); }
export const LOCK_REASON = { hamilton: { helmetTop: 'Lewis Hamilton carries Perplexity on the crown of his helmet as a personal partner. The team position applies to the other driver only.' } };

// Real 2026 placements. Brand ids are the lowercase slugs of js/data/sponsors.js and js/data/brand-assets.js
// (the keys of SPONSOR_LOGO in js/data/assets.js where the brand already has artwork).
// A slot that is not listed is empty on the real car as we paint it.
const REAL = {
  ferrari: {
    sidepod: 'shell', sidepodLower: 'cevalogistics', engineCover: 'hp', engineCoverRear: 'unicredit', rearWing: 'hp',
    nose: 'hp', noseSide: 'unicredit', frontWing: 'hp', cockpit: 'ibm', rwEndplate: 'shell', rwEndplateLower: 'peroni',
    fwEndplate: 'unicredit', floor: 'ambipar',
    suitChest: 'hp', suitArm: 'unicredit', helmetVisor: 'hp', helmetSide: 'unicredit', garage: 'hp', cap: 'hp', teamShirt: 'puma',
  },
  mclaren: {
    sidepod: 'mastercard', sidepodLower: 'okx', engineCover: 'googlegemini', engineCoverRear: 'dell', rearWing: 'mastercard',
    airbox: 'allwyn', chassis: 'cisco', rwEndplate: 'dropbox', fwEndplate: 'workday', floor: 'intel',
    suitChest: 'mastercard', suitArm: 'googlegemini', helmetVisor: 'googlegemini', helmetSide: 'googlegemini', garage: 'mastercard', cap: 'mastercard', teamShirt: 'okx',
  },
  mercedes: {
    sidepod: 'petronas', engineCover: 'teamviewer', rearWing: 'petronas', nose: 'petronas', noseSide: 'iwc', airbox: 'microsoft',
    rwEndplate: 'qualcomm', rwEndplateLower: 'crowdstrike', fwEndplate: 'microsoft', floor: 'signify',
    suitChest: 'petronas', suitArm: 'microsoft', helmetVisor: 'petronas', helmetSide: 'petronas', garage: 'petronas', cap: 'petronas', teamShirt: 'adidas',
  },
  redbull: {
    sidepod: 'oracle', engineCover: 'redbull', engineCoverRear: 'ford', rearWing: 'oracle', frontWing: 'oracle', chassis: 'visa',
    cockpit: 'rokt', rwEndplate: 'mobil1', fwEndplate: 'mobil1',
    suitChest: 'oracle', suitArm: 'mobil1', helmetVisor: 'oracle', helmetSide: 'oracle', garage: 'oracle', cap: 'redbull', teamShirt: 'oracle',
  },
  astonmartin: {
    sidepod: 'aramco', engineCover: 'maaden', engineCoverRear: 'honda', rearWing: 'aramco', airbox: 'coreweave', cockpit: 'boss',
    rwEndplate: 'coinbase', rwEndplateLower: 'servicenow', floor: 'cognizant',
    suitChest: 'aramco', suitArm: 'cognizant', helmetVisor: 'aramco', helmetSide: 'aramco', garage: 'aramco', cap: 'aramco', teamShirt: 'boss',
  },
  williams: {
    sidepod: 'komatsu', sidepodLower: 'barclays', engineCover: 'atlassian', engineCoverRear: 'gulf', rearWing: 'atlassian',
    airbox: 'duracell', chassis: 'stephens', cockpit: 'claude', rwEndplate: 'komatsu', rwEndplateLower: 'estrellagalicia', floor: 'keepersecurity',
    suitChest: 'atlassian', suitArm: 'komatsu', helmetVisor: 'atlassian', helmetSide: 'atlassian', garage: 'atlassian', cap: 'atlassian', teamShirt: 'barclays',
  },
  audi: {
    sidepod: 'revolut', engineCover: 'audi', engineCoverRear: 'bp', rearWing: 'revolut', airbox: 'visitqatar', chassis: 'elevenlabs',
    cockpit: 'castrol', rwEndplate: 'audi', fwEndplate: 'visitqatar', floor: 'ninjaone',
    suitChest: 'revolut', suitArm: 'bp', helmetVisor: 'revolut', helmetSide: 'revolut', garage: 'revolut', cap: 'audi', teamShirt: 'revolut',
  },
  alpine: {
    sidepod: 'bwt', sidepodLower: 'msccruises', engineCover: 'eni', rearWing: 'bwt', nose: 'bwt', noseSide: 'bwt', chassis: 'hmoser',
    cockpit: 'etoro', rwEndplate: 'eni', fwEndplate: 'bwt',
    suitChest: 'bwt', suitArm: 'eni', helmetVisor: 'bwt', helmetSide: 'bwt', garage: 'bwt', cap: 'bwt', teamShirt: 'bwt',
  },
  haas: {
    sidepod: 'haasautomation', engineCover: 'toyotagazooracing', rearWing: 'haasautomation', airbox: 'ruckus', chassis: 'orion180',
    cockpit: 'mphasis', rwEndplate: 'playngo', rwEndplateLower: 'singha', floor: 'zoomex',
    suitChest: 'toyotagazooracing', suitArm: 'haasautomation', helmetVisor: 'toyotagazooracing', helmetSide: 'toyotagazooracing', garage: 'toyotagazooracing', cap: 'haasautomation', teamShirt: 'toyotagazooracing',
  },
  racingbulls: {
    sidepod: 'visa', engineCover: 'redbull', engineCoverRear: 'ford', rearWing: 'visa', nose: 'visa', frontWing: 'cashapp', airbox: 'redbull',
    chassis: 'hugo', cockpit: 'cashapp', rwEndplate: 'visa', fwEndplate: 'cashapp', floor: 'mobil',
    suitChest: 'visa', suitArm: 'cashapp', helmetVisor: 'visa', helmetSide: 'visa', garage: 'visa', cap: 'visa', teamShirt: 'hugo',
  },
  cadillac: {
    sidepod: 'twgai', sidepodLower: 'claro', rearWing: 'cadillac', airbox: 'cadillac', cockpit: 'corescientific',
    rwEndplate: 'ifs', rwEndplateLower: 'jimbeam', fwEndplate: 'tommyhilfiger',
    suitChest: 'twgai', suitArm: 'ifs', helmetVisor: 'ifs', helmetSide: 'ifs', garage: 'cadillac', cap: 'cadillac', teamShirt: 'tommyhilfiger',
  },
};

// Smaller real partner logos that the painter draws as detail and that have no slot of their own. They stay on the car
// while the brand is still a partner (teamVisual.livery.partners) and disappear when it leaves.
export const PAINTED_DETAIL = {
  ferrari: ['zyn'], mclaren: ['dpworld'], mercedes: ['solera'], redbull: [], astonmartin: ['valvoline'], williams: ['kraken'],
  audi: [], alpine: [], haas: [], racingbulls: [], cadillac: [],
};

// Released positions corrected against the 2026 photographs (docs/placements-2026.md, "Also read on the existing positions"):
// halo and mirror marks, positions that were empty in the released build, and four that carried the wrong brand
// (racingbulls rearWing, audi rearWing, cadillac fwEndplate, mercedes rear wing endplate). A save keeps what it holds.
const REAL_FIX = {
  mclaren: { halo: 'mastercard', mirror: 'allwyn', noseSide: 'jackdaniels', rwEndplateLower: 'groq', nose: 'dell', frontWing: 'mastercard' },
  ferrari: { halo: 'dxc', mirror: 'zyn', airbox: 'zcg', chassis: 'richardmille' },
  redbull: { halo: 'damac', mirror: 'rokt', rwEndplateLower: 'heineken', nose: 'visa', floor: 'siemens' },
  mercedes: { halo: 'crowdstrike', mirror: 'petronas', cockpit: 'nubank', chassis: 'qualcomm', frontWing: 'petronas', rwEndplate: 'crowdstrike', rwEndplateLower: 'petronas' },
  astonmartin: { halo: 'breitling', mirror: 'boss', chassis: 'pepperstone', nose: 'zscaler', frontWing: 'aramco', noseSide: 'cognizant' },
  williams: { halo: 'airia', mirror: 'barclays', fwEndplate: 'wilkinsonsword', nose: 'gulf', frontWing: 'atlassian' },
  audi: { halo: 'gillette', mirror: 'revolut', noseSide: 'elevenlabs', nose: 'perk', frontWing: 'revolut', rearWing: 'audi' },
  alpine: { airbox: 'eni', floor: 'delphi' },
  haas: { halo: 'singha', fwEndplate: 'mphasis', noseSide: 'infobip', nose: 'uchicagomedicine' },
  racingbulls: { halo: 'xmtrading', rearWing: 'tudor' },
  cadillac: { mirror: 'ifs', chassis: 'claro', fwEndplate: 'corescientific', nose: 'twgai' },
};
for (const [t, r] of Object.entries(REAL_FIX)) Object.assign(REAL[t], r);

// Update 2 positions read in 2026 photographs or held by the team's kit supplier (docs/placements-2026.md, fm_sponsor_researcher).
// A position that is not listed has not been read anywhere and starts empty. Two photo rows wait for artwork and are left
// out until the logo files exist: williams wheelCover (Jackpot City) and haas sidepodTop (Emburse).
const REAL_U2 = {
  mclaren: { wheelCover: 'googlegemini', chassisTop: 'hilton', headrest: 'googlegemini', bargeboard: 'intel' },
  ferrari: { frontWingFlap: 'hp', chassisTop: 'zyn', headrest: 'rayban', bargeboard: 'puma', suitForearm: 'richardmille', suitBelt: 'hp' },
  redbull: { chassisTop: 'tagheuer', headrest: 'gate', sidepodTop: 'pepejeans', bargeboard: 'hardrock', capSide: 'newera' },
  mercedes: { frontWingFlap: 'petronas', headrest: 'amd', suitCollar: 'teamviewer', suitShoulder: 'adidas', suitBelt: 'microsoft' },
  astonmartin: { wheelCover: 'celsius', engineFin: 'zscaler', headrest: 'valvoline', sidepodTop: 'boss' },
  williams: { engineFin: 'wilkinsonsword', chassisTop: 'barclays', headrest: 'atlassian', gloves: 'sparco', boots: 'sparco', capSide: 'newera' },
  audi: { headrest: 'bp', bargeboard: 'ninjaone', helmetTop: 'nexo', suitShoulder: 'adidas', suitBelt: 'adidas', teamShirtBack: 'revolut' },
  alpine: { frontWingFlap: 'bwt', gloves: 'alpinestars', boots: 'alpinestars', capSide: 'newera' },
  haas: { headrest: 'toyotagazooracing', gloves: 'alpinestars', boots: 'alpinestars', capSide: 'newera' },
  racingbulls: { frontWingFlap: 'redbull', headrest: 'mobil', sidepodTop: 'confluent' },
  cadillac: { chassisTop: 'tommyhilfiger', headrest: 'jimbeam', bargeboard: 'jimbeam', gloves: 'alpinestars', boots: 'alpinestars' },
};
for (const [t, r] of Object.entries(REAL_U2)) Object.assign(REAL[t], r);

// Update 2 positions that follow a known one (game defaults by inference, not photo readings): pit crew overalls are cut like
// the race suit (same chest partner, also on the back of the suit), and the crew helmets, the gantry over the pit box and the
// pit wall stand carry the brand of the garage wall.
for (const r of Object.values(REAL)) {
  if (r.suitChest) { r.crewSuit = r.suitChest; r.suitBack = r.suitChest; }
  if (r.garage) { r.crewHelmet = r.garage; r.pitGantry = r.garage; r.pitWall = r.garage; }
}

// Where each position is best seen: a showroom view (car, side, top, rear, helmet-*) or a 2D sheet of js/kit2d.js
// (driver-front, driver-back, wear, and since update 11 the four scenes of renderGarage: garage, pitwall, paddock, board).
// The livery screen uses it to switch the view when a position is picked.
export const SLOT_VIEW = {
  sidepod: 'side', engineCover: 'side', rearWing: 'rear', nose: 'top', frontWing: 'car', airbox: 'side', halo: 'top', chassis: 'side', sidepodLower: 'side',
  rwEndplate: 'side', fwEndplate: 'side', cockpit: 'side', engineCoverRear: 'side', noseSide: 'side', rwEndplateLower: 'side', floor: 'side', mirror: 'car',
  sidepodTop: 'top', rearWingBack: 'rear', engineFin: 'side', wheelCover: 'side', chassisTop: 'top', frontWingFlap: 'top', headrest: 'top', bargeboard: 'side',
  suitChest: 'driver-front', suitArm: 'driver-front', suitShoulder: 'driver-front', suitCollar: 'driver-front', suitForearm: 'driver-front', gloves: 'driver-front',
  driverCap: 'driver-front', suitBelt: 'driver-front', suitLeg: 'driver-front', boots: 'driver-front', suitBack: 'driver-back',
  helmetVisor: 'helmet-front', helmetSide: 'helmet-side', helmetTop: 'helmet-top', helmetFront: 'helmet-front', helmetRear: 'helmet-rear',
  garage: 'garage', garageBoard: 'board', pitGantry: 'garage', pitWall: 'pitwall', backdrop: 'paddock', transporter: 'paddock', hospitality: 'paddock',
  cap: 'wear', capSide: 'wear', teamShirt: 'wear', teamShirtBack: 'wear', teamShirtSleeve: 'wear', teamJacket: 'wear', crewSuit: 'wear', crewHelmet: 'wear', headset: 'wear',
  noseTip: 'top', noseUpper: 'top', suitChestLower: 'driver-front', suitAbdomen: 'driver-front', suitSide: 'driver-front', suitHip: 'driver-front',
  suitKnee: 'driver-front', suitShin: 'driver-front', helmetChinSide: 'helmet-front', helmetLowerSide: 'helmet-side',
  teamShirtUpper: 'wear', teamShirtLower: 'wear', teamShirtCollar: 'wear', teamJacketUpper: 'wear', teamJacketLower: 'wear', teamJacketSleeve: 'wear',
  // update 11
  noseFlank: 'car', haloSide: 'side', sidepodInlet: 'side', fwEndplateInner: 'car', rearCrash: 'rear', rearWingMain: 'top',
  garageHeader: 'garage', garageWallLeft: 'garage', garageWallRight: 'garage', garageFloor: 'garage', garageCabinets: 'garage', tyreBlankets: 'garage',
  pitWallCanopy: 'pitwall', pitWallScreens: 'pitwall', pitWallSide: 'pitwall', pitBoard: 'pitwall', boardTop: 'board', boardRow: 'board',
  // update 16: the showroom view 'onboard' (the camera above the driver's head, as in the race)
  haloFront: 'onboard', haloFrontLeft: 'onboard', haloFrontRight: 'onboard', cockpitFront: 'onboard', steeringWheel: 'onboard',
  sidepodShoulder: 'top',
};

/** The real 2026 placement of a team: every slot id is present, null where the real car carries nothing. */
export function defaultSlots(teamId) {
  const real = REAL[teamId] || {}, out = {};
  for (const id of SLOT_IDS) out[id] = real[id] || null;
  return out;
}

/** Slots a team actually has filled on the real car, as a list of [slotId, brandId]. */
export function realPlacements(teamId) { return Object.entries(REAL[teamId] || {}); }

/** All brand ids that appear on a team's real 2026 car, suit, helmet or kit (slots and painted detail). */
export function realBrands(teamId) {
  return [...new Set([...Object.values(REAL[teamId] || {}), ...(PAINTED_DETAIL[teamId] || [])])];
}

// Alternative paint designs. 'real' is the 2026 car. The others are generic layouts that take the team's colours
// (or the colour override in livery.colors), for when a new title partner changes the look.
// Update 12 added four more generic designs (DESIGN_ART below): a founded team has no 2026 car and chooses among the six.
export const DESIGNS = [
  { id: 'real', label: '2026 race livery' },
  { id: 'heritage', label: 'Two tone with a sweeping flank' },
  { id: 'stealth', label: 'Dark carbon with colour accents' },
  { id: 'split', label: 'Two colours split at the cockpit' },
  { id: 'stripe', label: 'Centre stripe from nose to tail' },
  { id: 'fade', label: 'Colour fading into the tail' },
  { id: 'band', label: 'Waistline band along the flank' },
];
/** What the eleven 2026 teams choose from in Paint, as since update 5: the 2026 car and the first two generic designs. */
export const TEAM_DESIGNS = DESIGNS.slice(0, 3);
/** What a team with no 2026 car (a founded team) chooses from: every generic design. */
export const ENTRY_DESIGNS = DESIGNS.filter(d => d.id !== 'real');

// A look is a named identity of a real team that replaces its 2026 one while it applies (update 10): team colours for the UI,
// the team logo, the car paint, the race suit and team wear, the pit crew, the garage and the mark on the helmet side.
// state.teams[id].look names it (js/mgr/commercial sets it) and teamVisual(state, id) carries look, logo, color and color2.
// Gucci Racing Alpine, 2027: no livery has been shown yet. The values follow the one official image (the covered car of
// 27 May 2026: black, a gold interlocking G over RACING, a green red green stripe on the centre line) and what Gucci and Alpine
// said (black and gold, a little blue). Sources, samples and the public concepts: docs/gucci-alpine-2027.md.
//   color, color2   team colours on the dark UI: the gold, and a lighter, leafier step of the web green (the paint green is too dark
//                   there, and the same hue made lighter is all but Aston Martin's #229971)
//   logo, mark      keys into the team logo tables of js/data/assets.js: the full logo (the interlocking G over RACING) and the
//                   symbol alone for places with no room for the lockup
//   brand           the partner the look belongs to (its own wordmark stands in while a logo file is missing)
//   livery          base, secondary, accent, finish as in a TEAMS entry (also the swatch of the design in the Paint list)
//   paint           every paint the painters use.  web = the three bands of the stripe, outer, centre, outer
//   kit             race suit and team wear: body, side panels, trim, piping (as kitColors() of js/kit2d.js returns them)
//   crew            pit crew: overalls (suit), chest and arm band, helmet shell, helmet stripe
//   web             the green red green stripe as three equal bands, for boards, banners and bands (same as paint.web)
//   wheels          wheel covers: cover (colour of the disc, null = bare carbon) and ring (thin ring at its edge)
//   helmetSide      brand whose mark the look puts on the helmet side by default
export const TEAM_LOOKS = {
  alpine: {
    gucci: {
      id: 'gucci', team: 'alpine', label: 'Gucci Racing', design: 'Gucci Racing black and gold',
      color: '#C8A064', color2: '#4FB548', logo: 'alpine-gucci', mark: 'alpine-gucci-mark', brand: 'gucci',
      livery: { base: '#0A0A0C', secondary: '#17171B', accent: '#C8A064', finish: 'gloss' },
      paint: { black: '#0A0A0C', carbon: '#17171B', gold: '#C8A064', goldHi: '#E1BA7F', goldLo: '#9A7440', green: '#1E5E45', red: '#C4202C', blue: '#00A1E8',
        web: ['#1E5E45', '#C4202C', '#1E5E45'] },
      kit: { body: '#0A0A0C', side: '#17171B', trim: '#C8A064', line: '#C8A064' },
      crew: { suit: '#0A0A0C', band: '#C8A064', helmet: '#0A0A0C', stripe: '#C8A064', side: '#17171B', trim: '#C8A064' },
      web: ['#1E5E45', '#C4202C', '#1E5E45'],
      wheels: { cover: null, ring: '#C8A064' },
      helmetSide: 'gucci',
    },
  },
};
/**
 * The look a team visual or a team record of the state carries: the entry of TEAM_LOOKS, or null for the team's own identity.
 * teamId is only needed when the record has no id of its own.
 */
export function lookOf(team, teamId) {
  if (!team || !team.look) return null;
  const m = TEAM_LOOKS[team.id || teamId];
  return (m && m[team.look]) || null;
}
/**
 * Designs a team can choose in Paint. team = a team id or a team visual; lookId = the look when only an id is passed.
 * While a look applies its design comes first (the default, stored as livery.design null); 'real' is then the 2026 car.
 * A 2026 team gets TEAM_DESIGNS, any other id (a founded team) ENTRY_DESIGNS.
 */
export function designsFor(team, lookId) {
  const id = team && typeof team === 'object' ? team.id : team, lk = team && typeof team === 'object' ? team.look : lookId;
  if (!REAL[id]) return ENTRY_DESIGNS;                    // no 2026 car to go back to: the generic designs
  const look = lk && TEAM_LOOKS[id] && TEAM_LOOKS[id][lk];
  return look ? [{ id: look.id, label: look.design, look: look.id }, ...TEAM_DESIGNS] : TEAM_DESIGNS;
}
/**
 * Which paint a team visual's car wears: 'look' (the design of its look), 'real' (the 2026 car) or a generic design id.
 * A look is the default while it applies: livery.design null or the look's own id. An explicit 'real' is the 2026 car.
 */
export function paintOf(teamVisual) {
  const lv = (teamVisual && teamVisual.livery) || {}, look = lookOf(teamVisual), d = lv.design || null;
  if (look && (!d || d === look.id)) return 'look';
  if (!d || d === 'real' || (!look && TEAM_LOOKS[teamVisual && teamVisual.id] && Object.keys(TEAM_LOOKS[teamVisual.id]).includes(d))) return 'real';
  return d;
}

/**
 * The look a team is dressed in: race suits, team wear, garage, pit wall and the visor strip follow the paint of the car.
 * They wear the look only while the car wears the look's design; with the 2026 race livery or a generic design picked
 * they go back to the team's own colours (the logo of the look stays, it is the team's name). null without a look.
 */
export function dressOf(teamVisual) { return paintOf(teamVisual) === 'look' ? lookOf(teamVisual) : null; }

/** Resolves the slots of a team visual: explicit entries win (null included), anything missing falls back to the real car. */
export function resolveSlots(teamVisual) {
  const def = defaultSlots(teamVisual && teamVisual.id), given = (teamVisual && teamVisual.livery && teamVisual.livery.slots) || null;
  if (!given) return def;
  const out = {};
  for (const id of SLOT_IDS) out[id] = Object.prototype.hasOwnProperty.call(given, id) ? (given[id] || null) : def[id];
  return out;
}

// ---------------------------------------------------------------------------------------------------------
// Update 12: a founded team (id 'team12', CUSTOM_TEAM_ID of js/data/season.js). It has no logo file and no 2026 car:
// its paint is one of the generic designs, its colours come from autoLivery() or from the player, and its logo is teamBadge().
// ---------------------------------------------------------------------------------------------------------
const HEX = /^#[0-9a-f]{6}$/i;
const rgb3 = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const hex3 = (r, g, b) => '#' + [r, g, b].map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('').toUpperCase();
const lin1 = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
const lumOf = h => { const c = rgb3(h); return 0.2126 * lin1(c[0]) + 0.7152 * lin1(c[1]) + 0.0722 * lin1(c[2]); };
const contrastOf = (a, b) => { const x = lumOf(a) + 0.05, y = lumOf(b) + 0.05; return x > y ? x / y : y / x; };
function hslOf(h) {
  const [r, g, b] = rgb3(h).map(v => v / 255), mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const hue = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [hue * 60, s, l];
}
function hslHex(h, s, l) {
  h = ((h % 360) + 360) % 360; s = Math.max(0, Math.min(1, s)); l = Math.max(0, Math.min(1, l));
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return hex3((r + m) * 255, (g + m) * 255, (b + m) * 255);
}
const hueGap = (a, b) => { const d = Math.abs(hslOf(a)[0] - hslOf(b)[0]) % 360; return d > 180 ? 360 - d : d; };
const chromatic = h => hslOf(h)[1] >= 0.16 && lumOf(h) > 0.012 && lumOf(h) < 0.9;
const fold = s => String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const words = s => fold(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
function hashOf(s) { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return h >>> 0; }
const UI_DARK = '#0B0B0F', INK_DARK = '#14161A', INK_LIGHT = '#F2F2F0';
/** A colour that reads on the dark UI: the colour itself, or the same hue made lighter until it does. */
function onDarkUI(h, min = 3) {
  if (contrastOf(h, UI_DARK) >= min) return h.toUpperCase();
  const [hue, s, l] = hslOf(h);
  if (s < 0.12) return '#C8CCD0';
  for (let k = l + 0.04; k <= 0.9; k += 0.04) { const c = hslHex(hue, s, k); if (contrastOf(c, UI_DARK) >= min) return c; }
  return '#C8CCD0';
}

// Paints for a team name that carries no brand: racing colours that are nobody's on the 2026 grid. base, secondary, accent.
export const NAME_PALETTES = [
  ['#6E1423', '#14161A', '#D9B36C'],     // burgundy, black, gold
  ['#4B2A8C', '#14161A', '#C6F03C'],     // purple, black, lime
  ['#F5C400', '#14161A', '#F2F2F0'],     // yellow, black, white
  ['#0F4D2E', '#F0EAD6', '#D9A441'],     // forest green, cream, gold
  ['#0E1B3D', '#F2F2F0', '#C9743A'],     // midnight blue, white, copper
  ['#D81E78', '#111A3A', '#F2F2F0'],     // magenta, navy, white
  ['#F2F2F0', '#2B1B5A', '#8E5CF7'],     // white, indigo, violet
  ['#9A6B3C', '#14161A', '#F0E6D2'],     // bronze, black, ivory
  ['#3A4A5E', '#14161A', '#FF6B5E'],     // slate, black, coral
  ['#5B6B2A', '#14161A', '#FF9F1C'],     // olive, black, amber
  ['#B79CED', '#1A1B22', '#F2F2F0'],     // lilac, charcoal, white
  ['#D9C7A0', '#0D3B46', '#0FA3B1'],     // sand, deep teal, teal
];
const NAME_NOISE = new Set(['team', 'f1', 'formula', 'one', 'racing', 'grand', 'prix', 'gp', 'motorsport', 'motorsports', 'the', 'of', 'and', 'scuderia', 'ecurie', 'equipe']);
let BRAND_WORDS = null;
/** The brand a team name carries ("Porsche Grand Prix" -> 'porsche'), or null. Whole words only; the longest name wins. */
export function brandInName(name) {
  if (!BRAND_WORDS) BRAND_WORDS = BRANDS.map(b => [b.id, words(b.name)]).filter(q => q[1].length >= 2 && !NAME_NOISE.has(q[1])).sort((a, b) => b[1].length - a[1].length || (a[0] < b[0] ? -1 : 1));
  const n = ' ' + words(name) + ' ';
  for (const [id, w] of BRAND_WORDS) if (n.includes(' ' + w + ' ')) return id;
  return null;
}
const brandColour = id => { const b = id && brandById[id]; return b && HEX.test(b.color || '') ? b.color.toUpperCase() : null; };
// Update 14b: a team named after a car maker races in that maker's colours. The real racing colours of every engine maker of
// js/data/paddock.js, base, secondary, accent, and the generic design that sits closest to its cars:
//   Porsche        white and black with the red of the works cars (963, 919 Hybrid, 99X Electric)
//   Toyota         Gazoo Racing white, red and black (TS050, GR010, the Yaris WRC)
//   BMW            white with the blue and red of BMW M (M Hybrid V8, BMW Sauber F1.08)
//   Hyundai        the performance blue of Hyundai N with navy and red (i20 N Rally1)
//   BYD            no racing past: its red on graphite, the way the brand shows its cars
//   Renault        the yellow and black of the works cars of 1977 to 1985 and 2016 to 2020
//   Cadillac (GM)  black and white with the red of the crest
//   Lamborghini    Squadra Corse green and black with the gold of the shield (SC63)
//   Rivian         no racing past: the amber of its compass on black
//   Mercedes-Benz  silver and black with the green of the works team; Ferrari red, white and yellow; Ford blue, white and red
//   Honda          championship white and red (RA272, RA106); Audi titanium, black and red (R26)
const WHITE = '#F4F4F2', BLACK = '#111215';
export const MAKER_LIVERIES = {
  porsche: { colors: [WHITE, BLACK, '#D5001C'], design: 'split', ui: ['#DCB06E'] },      // ui: the gold of the crest, measured on the official file
  toyota: { colors: [WHITE, '#EB0A1E', BLACK], design: 'band' },
  bmw: { colors: [WHITE, '#10327A', '#E7222E'], design: 'stripe', ui: ['#81C4FF', '#0166B1'] },   // ui: the light blue of the M stripes, the blue of the roundel
  hyundai: { colors: ['#A6C8E6', '#002C5F', '#E4002B'], design: 'fade' },
  byd: { colors: ['#1A1C20', '#D7000F', WHITE], design: 'band' },
  renault: { colors: ['#FFD800', BLACK, WHITE], design: 'split' },
  cadillac: { colors: [BLACK, WHITE, '#A6192E'], design: 'heritage' },
  lamborghini: { colors: ['#2FA84F', BLACK, '#DDB321'], design: 'heritage' },
  rivian: { colors: ['#16181C', '#FFB100', WHITE], design: 'stripe' },
  mercedesbenz: { colors: ['#C6CACD', BLACK, '#00D2BE'], design: 'fade' },
  ferrari: { colors: ['#DC0000', WHITE, '#FFEB00'], design: 'heritage' },
  ford: { colors: ['#003478', WHITE, '#E4002B'], design: 'stripe' },
  honda: { colors: [WHITE, '#CC0000', BLACK], design: 'heritage' },
  audi: { colors: ['#B9BCBF', BLACK, '#F50537'], design: 'split' },
};
// MAKER_LIVERIES[x].ui: further colours of that brand, never painted on the car. They are only candidates for the team's colour
// in the interface when its first colour is taken by a team on the grid (teamColourFrom).
const MAKER_ALIAS = { toyotagazooracing: 'toyota', gm: 'cadillac', generalmotors: 'cadillac', mercedes: 'mercedesbenz', mercedesamg: 'mercedesbenz' };
const makerKey = id => { const k = String(id || '').toLowerCase().replace(/[^a-z0-9]/g, ''); return MAKER_LIVERIES[k] ? k : MAKER_LIVERIES[MAKER_ALIAS[k]] ? MAKER_ALIAS[k] : null; };
const GENERIC = () => DESIGNS.filter(d => d.id !== 'real');
/** base, secondary, accent around one leading colour; others = colours of the team's other brands, the first that stands off is the accent. */
function schemeAround(base, others) {
  let secondary, accent;
  const other = (others || []).find(c => chromatic(c) && contrastOf(c, base) >= 1.5 && (!chromatic(base) || hueGap(c, base) >= 30)) || null;
  if (!chromatic(base)) {
    const dark = lumOf(base) < 0.2;
    secondary = dark ? '#E9EAEC' : INK_DARK; accent = other || (dark ? '#9AA0AA' : '#8A9099');
  } else {
    secondary = contrastOf(base, INK_DARK) >= 2.6 ? INK_DARK : INK_LIGHT;
    const [hue, s, l] = hslOf(base);
    accent = other || (secondary === INK_DARK ? INK_LIGHT : hslHex(hue, Math.min(s, 0.85), Math.min(0.82, l + 0.30)));
  }
  return [base, secondary, accent];
}
// How far apart two colours look (CIE76 on Lab). Under COLOUR_CLEAR two team colours are hard to tell apart in a timing tower
// (the builder of a new team warns under the same figure).
export const COLOUR_CLEAR = 17;
const labOf = h => {
  const lin = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }, [r, g, b] = rgb3(h).map(lin);
  const f = t => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047), y = f(0.2126 * r + 0.7152 * g + 0.0722 * b), z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
};
export function colourGap(a, b) { const A = labOf(a), B = labOf(b); return Math.hypot(A[0] - B[0], A[1] - B[1], A[2] - B[2]); }
/** The colours of the teams on the grid of the season data, a founded team left out: what a new team's colour is held against. */
export function gridColours() { return Object.values(teamById).filter(t => t && !t.custom && HEX.test(t.color || '')).map(t => t.color.toUpperCase()); }
/**
 * The team colour of a brand's palette in the interface (timing tower, standings, hub). `first` stays when no team of `taken`
 * is close to it. When one is, the colour of `choices` (colours of the brand, as they are: nothing is mixed or lightened) that
 * reads on the dark UI and stands furthest from every taken colour replaces it, but only when it is clear of all of them.
 * With no such colour `first` stays: the red of Toyota is Ferrari's, so a Toyota team keeps its white.
 */
export function teamColourFrom(first, choices, taken) {
  const T = (taken || []).filter(c => HEX.test(c || '')), gap = c => (T.length ? Math.min(...T.map(t => colourGap(c, t))) : Infinity);
  if (gap(first) >= COLOUR_CLEAR) return first;
  let best = null, bg = 0;
  for (const c of choices || []) { if (!HEX.test(c || '') || contrastOf(c, UI_DARK) < 3) continue; const g = gap(c); if (g > bg) { best = c.toUpperCase(); bg = g; } }
  return best && bg >= COLOUR_CLEAR && bg > gap(first) ? best : first;
}
/**
 * The paint of a brand (update 14b): { design, colors: [base, secondary, accent], curated, ui } or null for a brand with no colour.
 * ui: further colours of the brand for the interface only (the gold of the Porsche crest), see teamColourFrom.
 * A car maker of MAKER_LIVERIES gets its racing colours and its design (curated true). Any other brand: its colour leads, the
 * neutral that sets it off is second, the accent is the first of `others` (hex colours of the team's other brands) that
 * stands off it, else a neutral or a lighter tone of it; the design is fixed by the brand, so every name on that brand looks alike.
 */
export function brandLivery(brand, others) {
  const mk = makerKey(brand);
  if (mk) return { design: MAKER_LIVERIES[mk].design, colors: MAKER_LIVERIES[mk].colors.slice(), curated: true, ui: (MAKER_LIVERIES[mk].ui || []).slice() };
  const lead = brandColour(brand);
  if (!lead) return null;
  const generic = GENERIC();
  return { design: generic[(hashOf(String(brand)) >>> 8) % generic.length].id, colors: schemeAround(lead, others), curated: false, ui: [] };
}
/**
 * A livery nobody has drawn (CONTRACT.md, update 12). Deterministic: the same arguments give the same livery.
 *   brand            (update 14b) the brand the team is named after: the palette and the design follow that brand, whatever
 *                    follow says. A car maker gets its real racing colours (MAKER_LIVERIES), any other brand a three colour
 *                    scheme around its colour (brandLivery). A brand with no colour on record is ignored.
 *   follow 'title'   the title partner's colour leads, 'engine' the engine maker's, 'name' the brand in the team name; a name
 *                    with no brand in it (and any follow that has nothing to follow) takes one of NAME_PALETTES by the name
 *   the brand colour is the base. The second paint is the neutral that sets it off (near black, or off white under a dark
 *   colour); the accent is the colour of the other brand of the team when that is a colour of its own, otherwise a neutral or
 *   a lighter tone of the base. A brand in black, white or silver stays that way.
 *   taken            (update 14b) the team colours of the grid of that career, hex. Default: the teams of the season data.
 *                    Only used with a brand: its interface colour avoids a colour a team already has (teamColourFrom).
 * -> { design, colors: { base, secondary, accent }, finish, color, color2 }  (color, color2: the team colours on the dark UI)
 */
export function autoLivery({ name = '', engine = null, title = null, follow = 'name', brand = null, taken = null } = {}) {
  const key = words(name), h = hashOf(key);
  const engBrand = engine && engineById[engine] ? engineById[engine].brand : null;
  const eng = brandColour(engBrand), ttl = brandColour(title), own = brandColour(brandInName(name));
  let base, secondary, accent, design = null;
  const named = brand ? brandLivery(brand, [title !== brand ? ttl : null, engBrand !== brand ? eng : null].filter(Boolean)) : null;
  if (named) { [base, secondary, accent] = named.colors; design = named.design; }
  else {
    const lead = follow === 'title' ? ttl : follow === 'engine' ? eng : own;
    const others = (follow === 'title' ? [eng, own] : follow === 'engine' ? [ttl, own] : [ttl, eng]).filter(Boolean);
    if (!lead) [base, secondary, accent] = NAME_PALETTES[h % NAME_PALETTES.length];
    else [base, secondary, accent] = schemeAround(lead, others);
  }
  if (!design) { const generic = GENERIC(); design = generic[(h >>> 8) % generic.length].id; }
  // the two team colours of the UI. A brand's palette (update 14b): its colour that reads on the dark UI comes first (the red of BYD,
  // not its graphite) and a real colour is preferred for the second (the red of Toyota, not its black)
  const far = (c, d) => c !== d && Math.hypot(...rgb3(c).map((v, i) => v - rgb3(d)[i])) > 60;
  const lead = named && !chromatic(base) && contrastOf(base, UI_DARK) < 3 ? [secondary, accent].find(c => contrastOf(c, UI_DARK) >= 3) : null;
  const first = onDarkUI(lead || base);
  // a car maker's palette: when a team on the grid already has that colour, another colour of the maker that is clear of every team
  const color = named && named.curated ? teamColourFrom(first, [base, secondary, accent, ...named.ui], Array.isArray(taken) ? taken : gridColours()) : first;
  const worth = c => (chromatic(c) ? 1 + (chromatic(base) ? hueGap(c, base) / 360 : 0) : 0);
  const rest = named ? [secondary, accent, base].filter(c => c !== lead && c.toUpperCase() !== color).sort((a, b) => worth(b) - worth(a)) : [accent, secondary];
  const c2 = rest.map(c => onDarkUI(c)).find(c => far(c, color));
  return { design, colors: { base: base.toUpperCase(), secondary: secondary.toUpperCase(), accent: accent.toUpperCase() }, finish: design === 'stealth' ? 'matte' : 'gloss',
    color, color2: c2 || (lumOf(color) > 0.5 ? '#6B7480' : INK_LIGHT) };
}

// ---- update 14b: where the brand a team is named after goes, and the team's logo.
// 'title': the places a title partner holds on a car nobody has laid out (the three prime positions and the chest of the race
// suit), then the first place of the team wear, of the garage and of the pit wall. 'second': the next best set, for a works
// maker that stands beside a title partner: nose, airbox and the rear of the engine cover on the car, the upper chest of the
// race suit, the cap, the garage header and the pit wall canopy. The two sets share no position, and each covers car, suit,
// team wear, garage and pit wall.
const IDENTITY_SLOTS = {
  title: ['sidepod', 'engineCover', 'rearWing', 'suitChest', 'teamShirt', 'garage', 'pitWall'],
  second: ['nose', 'airbox', 'engineCoverRear', 'suitShoulder', 'cap', 'garageHeader', 'pitWallCanopy'],
};
/** identitySlots('title' | 'second', area?) -> slot ids in order of worth; area 'car' | 'suit' | 'kit' keeps that part only. */
export function identitySlots(kind, area) {
  const ids = (IDENTITY_SLOTS[kind] || []).filter(id => slotById[id]);
  return area ? ids.filter(id => slotById[id].area === area) : ids.slice();
}
// A logo wider than this cannot be read in a badge box (3:2): the team then keeps its drawn badge and the wordmark goes on the car.
const BADGE_MAX_ASPECT = 4;
const identityIn = def => (def && (def.identity || (def.id && teamById[def.id] && teamById[def.id].identity))) || null;
/** The brand a team definition or visual is named after (def.identity, or that of the bound definition of the same id), or null. */
export function identityOf(def) { const b = identityIn(def); return b && (brandById[b] || logoId(b)) ? b : null; }
/**
 * The real logo that stands for a team named after a brand, as a file of js/data/brand-assets.js, or null: no identity, no
 * logo file, or (small) nothing that reads in a badge box. The compact mark where the brand has one, otherwise the full logo.
 *   on 'dark' (default) | 'light'   the surface it goes on;   small true = for a badge box, false = any width (a header, the preview)
 * -> { brand, url (SVG where one exists), png (its twin for canvases), aspect, variant, mark }
 */
export function identityLogo(def, { on = 'dark', small = false } = {}) {
  const b = identityOf(def), e = b ? BRAND_LOGO[logoId(b)] : null;
  if (!e) return null;
  const mark = !!e.mark, aspect = mark ? e.markAspect : e.aspect;
  if (small && !(aspect <= BADGE_MAX_ASPECT)) return null;
  const want = (mark ? e.markKeepColor : e.keepColor) ? 'color' : on === 'light' ? ((mark && e.markOnLight) || e.onLight || 'color') : ((mark && e.markOnDark) || e.onDark || 'white');
  const K = mark ? { color: 'mark', white: 'markWhite', black: 'markBlack' } : { color: 'color', white: 'white', black: 'black' };
  const rev = !mark && want === 'color' && on !== 'light' && e.reversed;
  const url = rev || e[K[want]] || e[K.color];
  return url ? { brand: b, url, png: url.replace(/\.(svg|ui\.png)$/, '.png'), aspect, variant: want, mark } : null;
}
/**
 * Update 16: a team named after a maker carries that maker's badge at the very tip of the nose (ahead of the sponsor position
 * noseTip, which stays free and sits behind it). noseBadge(def) -> the brand id, or null: no identity, or the brand has no logo
 * that reads in a badge box (identityLogo(def, { small: true })).
 */
export function noseBadge(def) { const l = identityLogo(def, { small: true }); return l ? l.brand : null; }
/** identityBadge(def, { on = 'dark' | 'light', small = false }) -> site-relative URL of identityLogo(), or null. */
export function identityBadge(def, opts) { const l = identityLogo(def, opts); return l ? l.url : null; }

// ---- the badge of a founded team: its code in chamfered capitals on a plate of its colours.
// The letters are drawn here (strokes on a grid 4 wide and 6 tall), so the badge is the same picture as an SVG in the UI, on a
// canvas in the car paint and the 2D kit, and under Node, on every device and with no font to load.
const GLYPH = {
  A: 'M0 6V1.5L1.5 0H2.5L4 1.5V6M0 3.8H4', B: 'M0 0H3L4 1V2L3 3H0M3 3L4 4V5L3 6H0V0', C: 'M4 1L3 0H1L0 1V5L1 6H3L4 5', D: 'M0 0H3L4 1V5L3 6H0V0',
  E: 'M4 0H0V6H4M0 3H3', F: 'M4 0H0V6M0 3H3', G: 'M4 1L3 0H1L0 1V5L1 6H3L4 5V3.2H2.2', H: 'M0 0V6M4 0V6M0 3H4', I: 'M0 0V6', J: 'M4 0V5L3 6H1L0 5V4.2',
  K: 'M0 0V6M4 0L0 3.6M1.5 2.3L4 6', L: 'M0 0V6H4', M: 'M0 6V0L2.5 3.2L5 0V6', N: 'M0 6V0L4 6V0', O: 'M1 0H3L4 1V5L3 6H1L0 5V1L1 0', P: 'M0 6V0H3L4 1V2.6L3 3.6H0',
  Q: 'M1 0H3L4 1V5L3 6H1L0 5V1L1 0M2.4 4.2L4.2 6.2', R: 'M0 6V0H3L4 1V2.6L3 3.6H0M2 3.6L4 6', S: 'M4 1L3 0H1L0 1V2L1 3H3L4 4V5L3 6H1L0 5', T: 'M0 0H4M2 0V6',
  U: 'M0 0V5L1 6H3L4 5V0', V: 'M0 0L2 6L4 0', W: 'M0 0V6L2.5 2.8L5 6V0', X: 'M0 0L4 6M4 0L0 6', Y: 'M0 0L2 3.2L4 0M2 3.2V6', Z: 'M0 0H4L0 6H4',
  0: 'M1 0H3L4 1V5L3 6H1L0 5V1L1 0M1.3 4.3L2.7 1.7', 1: 'M0.4 1.4L2 0V6', 2: 'M0 1L1 0H3L4 1V2.2L0 6H4', 3: 'M0 0H3L4 1V2L3 3H1.4M3 3L4 4V5L3 6H0', 4: 'M3 6V0L0 4.2H4',
  5: 'M4 0H0V2.8H3L4 3.8V5L3 6H0', 6: 'M4 0H1L0 1V5L1 6H3L4 5V3.8L3 2.8H0', 7: 'M0 0H4L1.6 6', 8: 'M1 0H3L4 1V2L3 3H1L0 2V1L1 0M1 3L0 4V5L1 6H3L4 5V4L3 3', 9: 'M0 6H3L4 5V1L3 0H1L0 1V2.2L1 3.2H4',
};
const GLYPH_W = { I: 0, M: 5, W: 5, 1: 2 };
/** The letters of a founded team's badge: its three letter code, or the initials of its name. */
export function badgeLetters(def) {
  const code = fold(def && def.code).toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code) return code.slice(0, 3);
  const w = fold(def && (def.short || def.name)).toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').split(' ').filter(Boolean);
  const keep = w.filter(x => !NAME_NOISE.has(x.toLowerCase()));
  const src = keep.length ? keep : w;
  return (src.length >= 2 ? src.slice(0, 3).map(x => x[0]).join('') : (src[0] || 'XII').slice(0, 3)) || 'XII';
}
/**
 * The three paints of a team's badge: the paints of its livery entry (def.livery.base, secondary, accent), or its UI colours
 * when the record carries no livery. A repaint of the car (livery.colors) does not change the logo.
 */
export function badgeColours(def) {
  const named = identityOf(def) ? brandLivery(identityOf(def)) : null;      // update 14b: the colours of the brand the team is named after
  if (named) return { base: named.colors[0].toUpperCase(), secondary: named.colors[1].toUpperCase(), accent: named.colors[2].toUpperCase() };
  const lv = (def && def.livery) || {}, ok = x => (HEX.test(x || '') ? x.toUpperCase() : null);
  const base = ok(lv.base) || ok(def && def.color) || '#3A4A5E';
  const secondary = ok(lv.secondary) || (contrastOf(base, INK_DARK) >= 2.6 ? INK_DARK : INK_LIGHT);
  const accent = ok(lv.accent) || ok(def && def.color2) || INK_LIGHT;
  return { base, secondary, accent };
}
/**
 * The badge as drawing steps, in a box of 96 x 64: [{ d, fill }, { d, stroke, width }] (SVG path data, in order). teamBadge()
 * writes them as an SVG; js/livery.js draws the same steps on a canvas (badgeImage) for the car, the helmet and the 2D kit.
 */
export function badgeArt(def) {
  const { base, secondary, accent } = badgeColours(def), txt = badgeLetters(def);
  const ink = contrastOf(INK_LIGHT, base) >= contrastOf(INK_DARK, base) ? INK_LIGHT : INK_DARK;
  const bar = contrastOf(accent, base) >= 1.5 ? accent : ink, bar2 = contrastOf(secondary, base) >= 1.5 && secondary !== bar ? secondary : bar;
  // the edge holds the plate on any surface: the accent when it stands off the plate, else the ink
  const edge = contrastOf(accent, base) >= 1.5 ? accent : contrastOf(secondary, base) >= 1.5 ? secondary : ink;
  const plate = 'M14 3H82Q93 3 93 14V50Q93 61 82 61H14Q3 61 3 50V14Q3 3 14 3Z';
  // letters: cap height 28, slanted, fitted into 70 of the 90 wide plate
  const adv = [...txt].map(ch => (GLYPH_W[ch] != null ? GLYPH_W[ch] : 4)), gap = 1.75;
  const units = adv.reduce((a, b) => a + b, 0) + gap * (txt.length - 1);
  const u = Math.min(28 / 6, 68 / (units + 1.2)), sw = u * 1.2, top = 12 + (28 - 6 * u) / 2, skew = 0.17;
  let x = 48 - units * u / 2 + skew * 3 * u, d = '';
  const f = v => String(Math.round(v * 100) / 100);
  [...txt].forEach((ch, i) => {
    const g = GLYPH[ch] || GLYPH.X, x0 = x; let cx = 0, cy = 0;
    // every vertex goes through the slant, so the SVG and the canvas need no transform
    const pt = (gx, gy) => { cx = gx; cy = gy; return f(x0 + gx * u - skew * gy * u) + ' ' + f(top + gy * u); };
    for (const m of g.matchAll(/([MLHV])([-\d.]+)(?: ([-\d.]+))?/g)) {
      const a = +m[2], b = m[3] != null ? +m[3] : 0;
      d += m[1] === 'M' ? 'M' + pt(a, b) : m[1] === 'L' ? 'L' + pt(a, b) : m[1] === 'H' ? 'L' + pt(a, cy) : 'L' + pt(cx, a);
    }
    x += (adv[i] + gap) * u;
  });
  return [
    { d: plate, fill: base },
    { d: 'M19 48.5H62.2L61 54H17.8Z', fill: bar }, { d: 'M65.2 48.5H79.2L78 54H64Z', fill: bar2 },
    { d: plate, stroke: edge, width: 2.5 },
    { d, stroke: ink, width: f(sw) },
  ];
}
const DATA_SVG = s => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(s);
const BADGE_URL = new Map();
/**
 * teamBadge(def or visual, { on = 'dark' | 'light' }) -> URL of the logo of a founded team. The same record gives the same string.
 * A team named after a brand (def.identity, update 14b) with a real logo that reads in a badge box: that file, site-relative
 * ('./assets/logos/sponsors/...svg', in the variant for the surface). Every other team: the drawn badge as an SVG data URL,
 * 96 x 64 (3:2), in the colours of its brand or of its livery. drawnBadge(def) is always the drawn one.
 */
export function teamBadge(def, opts) {
  return identityBadge(def, { on: opts && opts.on === 'light' ? 'light' : 'dark', small: true }) || drawnBadge(def);
}
export function drawnBadge(def) {
  const art = badgeArt(def), key = JSON.stringify(art);
  let url = BADGE_URL.get(key);
  if (!url) {
    const body = art.map(s => (s.fill ? `<path d="${s.d}" fill="${s.fill}"/>` : `<path d="${s.d}" fill="none" stroke="${s.stroke}" stroke-width="${s.width}" stroke-linejoin="miter" stroke-miterlimit="2.2" stroke-linecap="square"/>`)).join('');
    url = DATA_SVG(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 64" width="96" height="64">${body}</svg>`);
    if (BADGE_URL.size > 200) BADGE_URL.clear();
    BADGE_URL.set(key, url);
  }
  return url;
}

// ---- the generic designs as drawings. One table feeds the car paint (js/livery.js paints 'side' on both flanks and 'top' on
// the plan view, mirrored across the centre line) and the design cards (designThumb). Metres: side [z, y] with the nose at
// z 2.98 and the ground at y 0, top [z, lateral]. Paints: A base, B second colour, C accent, K black, D dark body, carbon.
//   ['poly', points, paint]   ['line', points, paint, width]   ['grad', points, from, to, [[t, paint], ...]]
// heritage and stealth are painted by their own code in js/livery.js (as since update 5); their entries here are the same
// shapes, for the cards.
const FLOOR = ['poly', [[-2.6, 0], [3.05, 0], [3.05, 0.085], [-2.6, 0.085]], 'K'];
const RW_END = [[-1.9, 0.26], [-1.9, 0.95], [-2.6, 0.95], [-2.6, 0.26]], FW_END = [[2.08, 0.0], [2.08, 0.305], [2.68, 0.305], [2.68, 0.0]];
const SWEEP = [[3.05, 0.13], [1.9, 0.165], [0.5, 0.165], [-1.0, 0.175], [-1.62, 0.33], [-2.02, 0.64], [-2.7, 1.0]];
const BLADE = [[3.0, 0.205], [1.7, 0.335], [0.66, 0.50], [-0.5, 0.46], [-1.62, 0.20]];
const SPLIT = [[1.08, 0], [0.28, 1.0]];                                      // the break of 'split': leans back like the halo pillar
// the waist band of 'band': it holds the sidepod logos and ends in a point at each axle
const BAND_HI = [[1.62, 0.345], [0.9, 0.40], [0.62, 0.44], [-1.62, 0.44], [-2.0, 0.33]];
const BAND_LO = [[1.62, 0.335], [1.0, 0.25], [0.62, 0.20], [-1.62, 0.20], [-2.0, 0.31]];
// half width of the centre stripe of 'stripe' along the car: it holds the number and the marks on the spine
const SPINE = [[3.05, 0.055], [2.95, 0.06], [1.7, 0.17], [0.66, 0.26], [-0.4, 0.26], [-1.2, 0.14], [-1.9, 0.08]];
export const DESIGN_ART = {
  heritage: {
    body: 'A', fw: 'B', wing: 'B', wingEdge: 'C', halo: 'B',
    side: [['poly', [[3.05, 0], ...SWEEP, [-2.7, 0]], 'B'], ['line', SWEEP, 'C', 0.016], ['poly', RW_END, 'B'], ['poly', FW_END, 'B'], FLOOR,
      ['line', [[-2.6, 0.925], [-1.9, 0.925]], 'C', 0.03], ['line', [[2.1, 0.06], [2.66, 0.04]], 'C', 0.016]],
  },
  stealth: {
    body: 'D', fw: 'carbon', wing: 'carbon', wingEdge: 'A', halo: 'D',
    side: [['poly', [[3.05, 0.0], [3.05, 0.4], [2.72, 0.4], [2.58, 0.0]], 'A'], ['line', BLADE, 'A', 0.034], ['poly', [[-1.30, 0.905], [-1.22, 1.0], [-2.0, 1.0], [-2.0, 0.905]], 'A'],
      ['poly', RW_END, 'carbon'], ['poly', FW_END, 'carbon'], ['line', [[-2.6, 0.925], [-1.9, 0.925]], 'A', 0.03], FLOOR, ['line', [[2.1, 0.06], [2.66, 0.04]], 'A', 0.016]],
  },
  // front of the car in the base colour, everything from the cockpit back in the second colour, one hard slanted break
  split: {
    body: 'A', fw: 'A', wing: 'B', wingEdge: 'C', halo: 'B',
    side: [['poly', [SPLIT[0], SPLIT[1], [-2.7, 1.0], [-2.7, 0]], 'B'], ['line', SPLIT, 'C', 0.04],
      ['poly', FW_END, 'B'], ['line', [[2.1, 0.06], [2.66, 0.04]], 'C', 0.016], ['line', [[-2.6, 0.925], [-1.9, 0.925]], 'C', 0.03], FLOOR],
    top: [['poly', [[0.62, 0], [0.62, 0.97], [-2.7, 0.97], [-2.7, 0]], 'B'], ['line', [[0.62, 0], [0.62, 0.97]], 'C', 0.04],
      ['poly', [[2.05, 0.80], [2.05, 0.95], [3.0, 0.95], [3.0, 0.80]], 'B'], ['line', [[2.95, 0.06], [1.7, 0.17], [0.66, 0.29]], 'C', 0.014]],
  },
  // base colour all over, a broad stripe in the second colour on the centre line from the nose over the airbox to the tail
  stripe: {
    body: 'A', fw: 'B', wing: 'B', wingEdge: 'C', halo: 'B', numY: 0.775,
    side: [['poly', [[-0.27, 0.843], [-0.36, 1.0], [-2.0, 1.0], [-2.0, 0.843]], 'B'], ['line', [[-0.27, 0.843], [-2.0, 0.843]], 'C', 0.012],
      ['poly', RW_END, 'B'], ['poly', FW_END, 'B'], ['line', [[-2.6, 0.925], [-1.9, 0.925]], 'C', 0.03], ['line', [[2.1, 0.06], [2.66, 0.04]], 'C', 0.016], FLOOR],
    top: [['poly', [[3.05, 0], ...SPINE, [-1.9, 0]], 'B'], ['line', SPINE.map(p => [p[0], p[1] + 0.022]), 'C', 0.012]],
  },
  // the base colour runs out into the second colour between the cockpit and the rear axle
  fade: {
    body: 'A', fw: 'A', wing: 'B', wingEdge: 'C', halo: 'A',
    side: [['grad', [[0.7, 0], [0.7, 1.0], [-2.7, 1.0], [-2.7, 0]], [0.6, 0], [-1.75, 0], [[0, 'A'], [1, 'B']]], ['line', [[1.6, 0.097], [-1.9, 0.097]], 'C', 0.014],
      ['line', [[-2.6, 0.925], [-1.9, 0.925]], 'C', 0.03], ['line', [[2.1, 0.06], [2.66, 0.04]], 'C', 0.016], FLOOR],
    top: [['grad', [[0.7, 0], [0.7, 0.97], [-2.7, 0.97], [-2.7, 0]], [0.6, 0], [-1.75, 0], [[0, 'A'], [1, 'B']]], ['line', [[2.95, 0.06], [1.7, 0.17], [0.66, 0.29]], 'C', 0.014]],
  },
  // base colour with a band in the second colour along the waist, from the front axle through the sidepod to the rear axle
  band: {
    body: 'A', fw: 'A', wing: 'A', wingEdge: 'C', halo: 'A',
    side: [['poly', [...BAND_HI, ...BAND_LO.slice().reverse()], 'B'], ['line', BAND_HI, 'C', 0.014], ['line', BAND_LO, 'C', 0.014],
      ['poly', [[-1.9, 0.26], [-1.9, 0.40], [-2.6, 0.40], [-2.6, 0.26]], 'B'], ['line', [[-2.6, 0.925], [-1.9, 0.925]], 'B', 0.03],
      ['line', [[2.1, 0.06], [2.66, 0.04]], 'B', 0.02], FLOOR],
    top: [['poly', [[0.62, 0.84], [0.62, 0.97], [-1.62, 0.97], [-1.62, 0.84]], 'B'], ['line', [[0.62, 0.84], [-1.62, 0.84]], 'C', 0.012],
      ['poly', [[2.05, 0.82], [2.05, 0.95], [3.0, 0.95], [3.0, 0.82]], 'B'], ['poly', [[-1.92, 0.47], [-1.92, 0.56], [-2.6, 0.56], [-2.6, 0.47]], 'B'],
      ['line', [[2.95, 0.06], [1.7, 0.17], [0.66, 0.29]], 'C', 0.014]],
  },
};
/**
 * The paints a generic design uses for three colours: { A, B, C, K, D, carbon }. The accent is replaced by black or white
 * when it cannot be told from both other colours, and the dark design takes the brightest of the three for its blade.
 */
export function designPaints(designId, colors) {
  const ok = x => { x = String(x || ''); if (/^#[0-9a-f]{3}$/i.test(x)) x = '#' + x[1] + x[1] + x[2] + x[2] + x[3] + x[3]; return HEX.test(x) ? x.toUpperCase() : null; }, c = colors || {};
  const base = ok(c.base) || '#8A8D92', secondary = ok(c.secondary) || '#111214', acc0 = ok(c.accent) || '#E8E8E8';
  const body = '#121317';
  let A = base, C = acc0;
  if (contrastOf(C, base) < 1.35 || contrastOf(C, secondary) < 1.35) C = lumOf(base) + lumOf(secondary) > 0.6 ? '#111111' : '#F2F2F2';
  if (designId === 'stealth' && contrastOf(A, body) < 2.2) A = contrastOf(acc0, body) >= 2.2 ? acc0 : contrastOf(secondary, body) >= 2.2 ? secondary : '#D9DBE0';
  return { A, B: secondary, C, K: '#0A0A0C', D: body, carbon: '#1B1C20' };
}

// side view of the car for the cards: the body, the two wing endplates and the front wing, [z, y]
const CAR_BODY = [[2.98, 0.165], [2.98, 0.235], [2.6, 0.315], [1.7, 0.50], [0.95, 0.60], [0.62, 0.635], [0.52, 0.565], [-0.02, 0.565], [-0.2, 0.62], [-0.27, 0.93], [-0.42, 0.99], [-0.9, 0.97],
  [-1.5, 0.915], [-1.96, 0.86], [-2.0, 0.60], [-2.14, 0.43], [-2.36, 0.37], [-2.36, 0.27], [-2.0, 0.23], [-1.92, 0.085], [1.22, 0.085], [1.3, 0.225], [1.72, 0.245], [2.5, 0.165]];
const CAR_RW = [[-1.93, 0.945], [-2.52, 0.945], [-2.57, 0.42], [-2.34, 0.30], [-1.95, 0.30]];
const CAR_FW = [[2.12, 0.03], [2.98, 0.03], [2.98, 0.11], [2.66, 0.13], [2.44, 0.30], [2.12, 0.30]];
const THUMB_URL = new Map();
/**
 * designThumb(designId, { base, secondary, accent }) -> SVG data URL, 160 x 64: the car from the side in that design and those
 * colours, nose to the right as in the showroom. For the design cards of the paint shop and of a new team.
 */
export function designThumb(designId, colors) {
  const art = DESIGN_ART[designId] || DESIGN_ART.heritage, P = designPaints(DESIGN_ART[designId] ? designId : 'heritage', colors);
  const key = designId + '|' + P.A + P.B + P.C;
  let url = THUMB_URL.get(key);
  if (url) return url;
  const k = 27, f = v => String(Math.round(v * 10) / 10), X = z => f(80 + (z - 0.19) * k), Y = y => f(46.5 - y * k);
  const pts = a => a.map(p => X(p[0]) + ',' + Y(p[1])).join(' ');
  let defs = `<clipPath id="c"><polygon points="${pts(CAR_BODY)}"/><polygon points="${pts(CAR_RW)}"/><polygon points="${pts(CAR_FW)}"/></clipPath>`, g = '', n = 0;
  for (const op of art.side) {
    if (op[0] === 'poly') g += `<polygon points="${pts(op[1])}" fill="${P[op[2]]}"/>`;
    else if (op[0] === 'line') g += `<polyline points="${pts(op[1])}" fill="none" stroke="${P[op[2]]}" stroke-width="${f(Math.max(0.9, op[3] * k))}" stroke-linejoin="round"/>`;
    else if (op[0] === 'grad') {
      const id = 'g' + (n++);
      defs += `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${X(op[2][0])}" y1="${Y(op[2][1])}" x2="${X(op[3][0])}" y2="${Y(op[3][1])}">${op[4].map(s => `<stop offset="${s[0]}" stop-color="${P[s[1]]}"/>`).join('')}</linearGradient>`;
      g += `<polygon points="${pts(op[1])}" fill="url(#${id})"/>`;
    }
  }
  const wheel = z => `<circle cx="${X(z)}" cy="${Y(0.36)}" r="${f(0.36 * k)}" fill="#0C0D10"/><circle cx="${X(z)}" cy="${Y(0.36)}" r="${f(0.21 * k)}" fill="#24272D"/><circle cx="${X(z)}" cy="${Y(0.36)}" r="${f(0.055 * k)}" fill="#8B9099"/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 64" width="160" height="64"><defs>${defs}</defs>`
    + `<ellipse cx="80" cy="${Y(-0.02)}" rx="74" ry="2.4" fill="#000000" opacity="0.45"/>`
    + `<g clip-path="url(#c)"><rect width="160" height="64" fill="${P[art.body]}"/>${g}</g>`
    + `<g fill="none" stroke="#FFFFFF" stroke-opacity="0.22" stroke-width="0.6" stroke-linejoin="round"><polygon points="${pts(CAR_BODY)}"/><polygon points="${pts(CAR_RW)}"/><polygon points="${pts(CAR_FW)}"/></g>`
    + `<circle cx="${X(0.2)}" cy="${Y(0.64)}" r="${f(0.115 * k)}" fill="#D9DBE0"/>`
    + `<polyline points="${pts([[0.64, 0.63], [0.3, 0.80], [-0.26, 0.82]])}" fill="none" stroke="${P[art.halo]}" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/>`
    + wheel(1.7) + wheel(-1.7) + `</svg>`;
  url = DATA_SVG(svg);
  if (THUMB_URL.size > 300) THUMB_URL.clear();
  THUMB_URL.set(key, url);
  return url;
}
