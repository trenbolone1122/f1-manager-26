// F1 26 season data. Owned by data_researcher. Every fact here is traced in docs/SOURCES.md.
// State of play: 21 Nov 2026, after Round 20 (Sao Paulo), Las Vegas qualifying done, race not yet run.
// Export names and field names are fixed by CONTRACT.md. Extra optional fields are additive.

export const SEASON = 2026;

// perf scale (documented so sims can convert back to lap time):
//   pace        100 = fastest car. 1 point = 0.06 % of lap time. Derived from the 2026 same-segment
//               qualifying deficit of each team's best car (60 % season median, 40 % last six rounds).
//               Raw inputs are kept in qualiGapPct (season median) and qualiGapLast6Pct.
//   reliability 100 * (1 - mechanical non-finishes / 40 car starts) over Rounds 1 to 20. Raw count in mechDnf.
//   power, aero, tyreWear  0..100 ESTIMATES (power unit reputation, residual chassis pace, race-trim gain
//               versus grid position). Higher tyreWear = kinder on tyres.
// livery: colours of the standard 2026 race livery (one-off liveries ignored). areas gives a hex per body zone.
export const TEAMS = [
  { id: 'mclaren', name: 'McLaren Mastercard F1 Team', short: 'McLaren', chassis: 'MCL40', pu: 'Mercedes', base: 'Woking, United Kingdom', principal: 'Andrea Stella', color: '#FF8000', color2: '#1D202B', drivers: ['norris', 'piastri'],
    perf: { pace: 92, reliability: 87, power: 96, aero: 92, tyreWear: 90, qualiGapPct: 0.43, qualiGapLast6Pct: 0.53, mechDnf: 5 },
    sponsors: ['Mastercard', 'Google Gemini', 'OKX', 'allwyn', 'Cisco', 'DP World', 'Dell Technologies', 'Dropbox', 'Intel', 'Workday', 'Richard Mille', "Jack Daniel's", 'Groq', 'Okta'],
    livery: { base: '#FF8000', secondary: '#1D202B', accent: '#007A99', finish: 'gloss',
      areas: { nose: '#FF8000', frontWing: '#FF8000', sidepod: '#1D202B', engineCover: '#FF8000', airbox: '#007A99', rearWing: '#FF8000', halo: '#1D202B', floor: '#111111', number: '#1D202B' },
      notes: 'Papaya nose, cockpit surround, engine cover tail and wing endplates. A wide anthracite band runs diagonally from the airbox down across the sidepod, carrying white Gemini on the engine cover and OKX with the Mastercard roundel low on the sidepod. Dark teal allwyn airbox, Cisco and DP World on the chassis side, Dropbox on the rear wing endplate, Workday on the front wing endplate, Intel on the bargeboard, rainbow Gemini rings on the wheel covers.' } },
  { id: 'ferrari', name: 'Scuderia Ferrari HP', short: 'Ferrari', chassis: 'SF-26', pu: 'Ferrari', base: 'Maranello, Italy', principal: 'Frédéric Vasseur', color: '#E8002D', color2: '#FFFFFF', drivers: ['leclerc', 'hamilton'],
    perf: { pace: 95, reliability: 95, power: 93, aero: 94, tyreWear: 88, qualiGapPct: 0.34, qualiGapLast6Pct: 0.28, mechDnf: 2 },
    sponsors: ['HP', 'Shell', 'UniCredit', 'CEVA Logistics', 'IBM', 'Richard Mille', 'ZYN', 'Peroni Nastro Azzurro 0.0', 'DXC', 'Puma', 'Ambipar', 'Ray-Ban', 'Bitdefender', 'ZCG'],
    livery: { base: '#DC0000', secondary: '#FFFFFF', accent: '#111111', finish: 'gloss',
      areas: { nose: '#DC0000', frontWing: '#111111', sidepod: '#DC0000', engineCover: '#FFFFFF', engineCoverTail: '#DC0000', airbox: '#FFFFFF', rearWing: '#111111', halo: '#DC0000', floor: '#111111', number: '#FFFFFF', hp: '#0096D6' },
      notes: 'Gloss Rosso Scuderia nose, chassis and sidepods. A white upper section wraps the cockpit sides, airbox and front half of the engine cover, edged by a thin red pinstripe, with the blue HP roundel on it. The tail of the engine cover is red with a large white race number. Yellow Shell pecten and white CEVA on the sidepod, UniCredit on the engine cover tail, nose and front wing endplate, black front and rear wings with an Italian tricolore strip on the rear wing endplate above V-Power and Peroni.' } },
  { id: 'redbull', name: 'Oracle Red Bull Racing', short: 'Red Bull', chassis: 'RB22', pu: 'Red Bull Ford', base: 'Milton Keynes, United Kingdom', principal: 'Laurent Mekies', color: '#3671C6', color2: '#11205E', drivers: ['verstappen', 'hadjar'],
    perf: { pace: 94, reliability: 90, power: 92, aero: 95, tyreWear: 92, qualiGapPct: 0.46, qualiGapLast6Pct: 0.21, mechDnf: 4 },
    sponsors: ['Oracle', 'Red Bull', 'Mobil 1', 'Ford', 'Rokt', 'Visa', 'Carlyle', '1Password', 'Heineken 0.0', 'Indeed', 'AvaTrade', 'Hard Rock', 'Siemens', 'Hexagon', 'TAG Heuer'],
    livery: { base: '#11205E', secondary: '#E2231A', accent: '#FFC20E', finish: 'gloss',
      areas: { nose: '#11205E', noseTip: '#FFC20E', frontWing: '#11205E', sidepod: '#11205E', engineCover: '#11205E', airbox: '#FFC20E', rearWing: '#11205E', halo: '#111111', floor: '#111111', number: '#E2231A' },
      notes: 'Gloss metallic deep blue with a faint pixel jacquard pattern, a change from the old matte navy. Yellow nose tip and yellow airbox sun disc, each with the red charging bull. White ORACLE across the sidepod, red Red Bull wordmark with a white outline low on the engine cover, white number on a red panel on the fin, Ford oval at the rear of the engine cover, Mobil 1 on the rear wing endplate and front wing endplate, Rokt on the cockpit side.' } },
  { id: 'mercedes', name: 'Mercedes-AMG PETRONAS Formula One Team', short: 'Mercedes', chassis: 'W17', pu: 'Mercedes', base: 'Brackley, United Kingdom', principal: 'Toto Wolff', color: '#27F4D2', color2: '#0B0D12', drivers: ['russell', 'antonelli'],
    perf: { pace: 100, reliability: 92, power: 97, aero: 97, tyreWear: 88, qualiGapPct: 0.0, qualiGapLast6Pct: 0.11, mechDnf: 3 },
    sponsors: ['PETRONAS', 'Microsoft', 'TeamViewer', 'CrowdStrike', 'Solera', 'AMD', 'Snapdragon', 'IWC', 'Signify', 'Einhell', 'Ineos', 'Nubank', 'adidas'],
    livery: { base: '#0B0D12', secondary: '#C9CED1', accent: '#00D2BE', finish: 'gloss',
      areas: { nose: '#C9CED1', frontWing: '#0B0D12', sidepod: '#0B0D12', engineCover: '#0B0D12', airbox: '#0B0D12', rearWing: '#0B0D12', halo: '#0B0D12', floor: '#0B0D12', stripe: '#00D2BE', number: '#FFFFFF' },
      notes: 'Silver on the top of the nose fading into gloss black from the cockpit back. A PETRONAS teal line runs from the nose tip along the chassis, then sweeps down and back across the sidepod above a white PETRONAS wordmark. Silver slanted AMG slashes sit on the sidepod flank, a silver three-pointed star pattern covers the engine cover. Microsoft on the airbox and front wing endplate, TeamViewer and Solera on the engine cover, CrowdStrike on the rear wing endplate, Snapdragon and AMG on the chassis side.' } },
  { id: 'astonmartin', name: 'Aston Martin Aramco Formula One Team', short: 'Aston Martin', chassis: 'AMR26', pu: 'Honda', base: 'Silverstone, United Kingdom', principal: 'Adrian Newey', color: '#229971', color2: '#CEDC00', drivers: ['alonso', 'stroll'],
    perf: { pace: 58, reliability: 53, power: 76, aero: 68, tyreWear: 78, qualiGapPct: 2.84, qualiGapLast6Pct: 1.98, mechDnf: 19 },
    sponsors: ['Aramco', 'Honda', 'Maaden', 'Cognizant', 'CoreWeave', 'Cohere', 'Coinbase', 'ServiceNow', 'Valvoline', 'Boss', 'Zscaler', 'Pepperstone', 'arm', 'Glenfiddich'],
    livery: { base: '#00665E', secondary: '#0A1F1F', accent: '#CEDC00', finish: 'matte',
      areas: { nose: '#00665E', frontWing: '#00665E', sidepod: '#0A1F1F', engineCover: '#00665E', airbox: '#0A1F1F', rearWing: '#00665E', rearWingFlap: '#0784D3', halo: '#00665E', floor: '#111111', number: '#CEDC00' },
      notes: 'Satin Aston Martin racing green on the nose, upper body, engine cover, halo and rear wing endplates, black lower sidepod and floor. A lime pinstripe runs from the nose along the chassis and under the sidepod inlet, with a faint lime dot gradient on the sidepod top. White aramco wordmark on the black lower sidepod, Maaden, Cognizant and Powered by Honda on the engine cover, CoreWeave on the dark airbox, Coinbase and ServiceNow on the rear wing endplate, light blue upper rear wing flap, Aston Martin wings on the nose.' } },
  { id: 'williams', name: 'Atlassian Williams F1 Team', short: 'Williams', chassis: 'FW48', pu: 'Mercedes', base: 'Grove, United Kingdom', principal: 'James Vowles', color: '#1868DB', color2: '#FFFFFF', drivers: ['albon', 'sainz'],
    perf: { pace: 65, reliability: 87, power: 95, aero: 62, tyreWear: 76, qualiGapPct: 2.08, qualiGapLast6Pct: 2.09, mechDnf: 5 },
    sponsors: ['Atlassian', 'Komatsu', 'Barclays', 'Duracell', 'Claude', 'Kraken', 'Gulf', 'Stephens', 'Keeper Security', 'Brillio', 'Betway', 'Jackpot City', 'Estrella Galicia 0,0', 'Airia', 'Wilkinson Sword'],
    livery: { base: '#0F6FD0', secondary: '#FFFFFF', accent: '#111111', finish: 'gloss',
      areas: { nose: '#0F6FD0', frontWing: '#111111', sidepod: '#9FD3F2', sidepodRear: '#FFFFFF', engineCover: '#0F6FD0', airbox: '#111111', rearWing: '#1D217C', halo: '#111111', floor: '#111111', keyline: '#E2231A', number: '#FFFFFF' },
      notes: 'Bright gloss Atlassian blue nose and engine cover with a thin red and white keyline along the nose. Black chassis side with white Stephens. The sidepod is split: light blue Barclays panel at the front, white Komatsu panel at the rear with navy lettering. White ATLASSIAN wordmark and logo on the engine cover, Claude and Kraken on the cockpit side, carbon airbox with the copper Duracell battery intake, Gulf roundel behind the sidepod, navy Komatsu rear wing endplate over white.' } },
  { id: 'audi', name: 'Audi Revolut F1 Team', short: 'Audi', chassis: 'R26', pu: 'Audi', base: 'Hinwil, Switzerland', principal: 'Mattia Binotto', color: '#FF2D00', color2: '#AEB0B2', drivers: ['hulkenberg', 'bortoleto'],
    perf: { pace: 78, reliability: 85, power: 86, aero: 80, tyreWear: 82, qualiGapPct: 1.33, qualiGapLast6Pct: 1.37, mechDnf: 6 },
    principalNote: 'Jonathan Wheatley left on 20 March 2026. Mattia Binotto, head of the Audi F1 project, took over team principal duties.',
    sponsors: ['Revolut', 'Audi', 'bp', 'Castrol', 'Visit Qatar', 'NinjaOne', 'ElevenLabs'],
    livery: { base: '#AEB0B2', secondary: '#141414', accent: '#FF2D00', finish: 'matte',
      areas: { nose: '#AEB0B2', frontWing: '#141414', sidepod: '#AEB0B2', sidepodRear: '#FF2D00', engineCover: '#141414', airbox: '#AEB0B2', rearWing: '#141414', halo: '#AEB0B2', floor: '#141414', number: '#FF2D00' },
      notes: 'Matte titanium silver nose, cockpit, halo, airbox and front of the sidepod. A hard vertical break behind the cockpit turns the engine cover and rear wing gloss black, and the rear half of the sidepod is a lava red block. Black Revolut wordmark on the silver sidepod, red four rings high on the black engine cover, green and yellow bp helios at its tail, Castrol on the cockpit side, Visit Qatar on the airbox and front wing endplate.' } },
  { id: 'alpine', name: 'BWT Alpine Formula One Team', short: 'Alpine', chassis: 'A526', pu: 'Mercedes', base: 'Enstone, United Kingdom', principal: 'Flavio Briatore', color: '#00A1E8', color2: '#FF87BC', drivers: ['gasly', 'colapinto'],
    perf: { pace: 80, reliability: 97, power: 95, aero: 74, tyreWear: 80, qualiGapPct: 1.23, qualiGapLast6Pct: 1.21, mechDnf: 1 },
    principalNote: 'Alpine has no formal team principal. Flavio Briatore runs the team as Executive Advisor with Steve Nielsen as Managing Director.',
    sponsors: ['BWT', 'enilive', 'MSC Cruises', 'eToro', 'Avature', 'Modo Casino', 'H. Moser & Cie', 'IndraMind', 'Delphi'],
    livery: { base: '#0A5EA8', secondary: '#F08CB7', accent: '#111111', finish: 'gloss',
      areas: { nose: '#F08CB7', noseSide: '#0A5EA8', frontWing: '#F08CB7', sidepod: '#F08CB7', engineCover: '#0A5EA8', airbox: '#0A5EA8', rearWing: '#F08CB7', halo: '#F08CB7', floor: '#111111', wheelCovers: '#F08CB7', number: '#FFFFFF' },
      notes: 'Gloss metallic Alpine blue chassis sides and engine cover with BWT pink on the top of the nose, the halo, the front and rear wing endplates and the wheel covers. The sidepod flank is a pink panel with a large dark blue BWT and MSC. White enilive and the six-legged dog on the engine cover and rear wing endplate, a pink block with a white Alpine A at the engine cover tail, white number on the dark fin tip.' } },
  { id: 'haas', name: 'TGR Haas F1 Team', short: 'Haas', chassis: 'VF-26', pu: 'Ferrari', base: 'Kannapolis, United States', principal: 'Ayao Komatsu', color: '#DEE1E2', color2: '#E00024', drivers: ['ocon', 'bearman'],
    perf: { pace: 73, reliability: 90, power: 92, aero: 72, tyreWear: 78, qualiGapPct: 1.6, qualiGapLast6Pct: 1.66, mechDnf: 4 },
    driversNote: 'Ocon raced Rounds 1 to 18 and was replaced before final practice in Mexico City. Hirakawa drove Round 19, Camara Rounds 20 and 21.',
    sponsors: ['Toyota Gazoo Racing', 'Haas Automation', 'Ruckus', 'Orion180', 'Mphasis', 'Zoomex', "Play'n GO", 'Singha', 'FIX Network', 'Emburse', 'UChicago Medicine', 'Infobip'],
    livery: { base: '#F2F2F0', secondary: '#E00024', accent: '#111111', finish: 'gloss',
      areas: { nose: '#F2F2F0', noseTip: '#E00024', frontWing: '#F2F2F0', sidepod: '#F2F2F0', engineCover: '#F2F2F0', airbox: '#E00024', rearWing: '#F2F2F0', rearWingFlap: '#E00024', halo: '#F2F2F0', floor: '#111111', number: '#111111' },
      notes: 'Gloss white body with black lower chassis and floor. A red stripe with a black keyline runs from a red nose-top panel along the chassis and across the top of the sidepod. Large black slanted HAAS wordmark on the white sidepod, an oversized black and red Toyota GR logo fills the engine cover fin, red airbox with white Ruckus, white rear wing endplates with a red upper flap, white halo.' } },
  { id: 'racingbulls', name: 'Visa Cash App Racing Bulls Formula One Team', short: 'Racing Bulls', chassis: 'VCARB 03', pu: 'Red Bull Ford', base: 'Faenza, Italy', principal: 'Alan Permane', color: '#6692FF', color2: '#FFFFFF', drivers: ['lawson', 'lindblad'],
    perf: { pace: 81, reliability: 95, power: 91, aero: 80, tyreWear: 86, qualiGapPct: 1.37, qualiGapLast6Pct: 1.22, mechDnf: 2 },
    driversNote: 'Lawson drove for Red Bull in Rounds 12 to 14 while Hadjar was injured. Tsunoda took the Racing Bulls seat for those three rounds.',
    sponsors: ['Visa', 'Cash App', 'Red Bull', 'Ford', 'Hugo', 'Mobil', 'Confluent', 'Octave', 'Yugo'],
    livery: { base: '#FFFFFF', secondary: '#122A8A', accent: '#FFB81C', finish: 'matte',
      areas: { nose: '#FFFFFF', noseTip: '#FFB81C', frontWing: '#FFFFFF', sidepod: '#FFFFFF', sidepodSwoosh: '#122A8A', engineCover: '#FFFFFF', airbox: '#FFB81C', rearWing: '#111111', halo: '#111111', floor: '#111111', wheelCovers: '#FFFFFF', number: '#E2231A' },
      notes: 'Matte white body with royal blue Ford-era swooshes along the chassis and under the sidepod, plus exposed carbon low down. Yellow nose tip and yellow airbox, each with the red Red Bull bull. Large blue VISA on the white sidepod, Cash App on the cockpit side and front wing endplate, red Red Bull wordmark, Ford oval and chunky red number on the engine cover, Hugo and Mobil on the chassis side, carbon rear wing endplate with a blue top edge, white wheel covers.' } },
  { id: 'cadillac', name: 'Cadillac Formula 1 Team', short: 'Cadillac', chassis: 'MAC-26', pu: 'Ferrari', base: 'Silverstone, United Kingdom', principal: 'Marcin Budkowski', color: '#AAAAAD', color2: '#111111', drivers: ['perez', 'bottas'],
    perf: { pace: 56, reliability: 68, power: 92, aero: 54, tyreWear: 74, qualiGapPct: 2.54, qualiGapLast6Pct: 2.72, mechDnf: 13 },
    principalNote: 'Marcin Budkowski replaced Graeme Lowdon on 12 August 2026.',
    baseNote: 'formula1.com lists the base as Silverstone.',
    sponsors: ['TWG AI', 'Cadillac', 'IFS', 'Core Scientific', 'Claro', 'Jim Beam'],
    livery: { base: '#F2F4F5', secondary: '#111111', accent: '#9EA2A8', finish: 'gloss',
      areas: { nose: '#F2F4F5', frontWing: '#F2F4F5', sidepod: '#F2F4F5', engineCover: '#F2F4F5', engineCoverTail: '#111111', airbox: '#F2F4F5', rearWing: '#F2F4F5', halo: '#F2F4F5', floor: '#111111', wheelCovers: '#F2F4F5', number: '#111111' },
      notes: 'Since the Austrian Grand Prix the car runs a symmetrical, mostly white livery: white nose top, upper body, halo, wing endplates and wheel covers over a black lower chassis and floor. The rear of the engine cover breaks into black horizontal bars that fade forward. White Cadillac script on the black chassis side ahead of the cockpit, black TWG AI on the white sidepod, Cadillac crest on the airbox side, Core Scientific on the cockpit side, IFS on the rear wing endplate. The launch livery was asymmetric, black on the left and white on the right.' } },
];

// rating: 0..100, informed by 2026 qualifying head-to-heads, points and career record (see docs/SOURCES.md).
// helmet: base, accent, accent2 are the three dominant colours of the standard 2026 helmet. notes describes the design.
// stats: career totals after Round 20 (formula1.com driver pages). starts = Grands Prix entered.
const D = (id, first, last, code, num, cc, team, born, nat, rating, stats, helmet, extra = {}) => ({
  id, first, last, code, num, cc, team, role: 'race', born, nat,
  rating: { overall: rating[0], pace: rating[1], racecraft: rating[2], consistency: rating[3], tyre: rating[4] },
  helmet,
  stats: { titles: stats[0], wins: stats[1], podiums: stats[2], poles: stats[3], starts: stats[4] },
  ...extra,
});
export const DRIVERS = [
  D('norris', 'Lando', 'Norris', 'NOR', 1, 'gb', 'mclaren', '1999-11-13', 'British', [93, 93, 91, 91, 92], [1, 14, 50, 20, 171],
    { base: '#D2FF00', accent: '#111111', accent2: '#C9CED1',
      notes: 'Fluorescent yellow shell covered in a black blob pattern with a black Monster Energy band and silver details. Number 1 and a gold star mark his 2025 title.' }),
  D('piastri', 'Oscar', 'Piastri', 'PIA', 81, 'au', 'mclaren', '2001-04-06', 'Australian', [89, 90, 89, 86, 90], [0, 9, 28, 6, 88],
    { base: '#19B5C8', accent: '#F2D21B', accent2: '#E0342B',
      notes: 'Chrome teal blue shell with yellow and red flashes and a black Monster Energy band. Australian flag on the sides, number 81 on top.' }),
  D('leclerc', 'Charles', 'Leclerc', 'LEC', 16, 'mc', 'ferrari', '1997-10-16', 'Monégasque', [93, 96, 91, 89, 90], [0, 9, 56, 27, 191],
    { base: '#E10600', accent: '#FFFFFF', accent2: '#9FD8F5',
      notes: 'Red shell with white bands and small baby blue highlights. UniCredit on each side.' }),
  D('hamilton', 'Lewis', 'Hamilton', 'HAM', 44, 'gb', 'ferrari', '1985-01-07', 'British', [92, 91, 95, 92, 95], [7, 106, 209, 105, 400],
    { base: '#F5D800', accent: '#DC0000', accent2: '#111111', finish: 'matte',
      notes: 'Matte Modena yellow shell with thin red pinstripe contour lines and seven small red-outlined stars for his titles. The black Perplexity logo and wordmark sit in the centre of the crown, just above the 44s, with the HP roundel behind them on the same midline. On each side: UniCredit (red roundel, black wordmark) above Bitdefender in black, a yellow 44 with a red outline at the upper rear, Ferrari shield at the front. Visor strip with HP and RICHARD MILLE, red mirrored visor, HAM above Peroni Nastro Azzurro 0.0 on the back. Full placement guide: assets/brand/HAMILTON_HELMET.md.',
      marks: [
        { mark: 'Perplexity logo and wordmark', position: 'centre of the crown, black on yellow, top of the logo toward the visor' },
        { mark: 'HP roundel', position: 'crown midline behind the Perplexity mark, and centre of the visor strip' },
        { mark: '44', position: 'upper rear of each side, yellow with a red outline, behind UniCredit. Not on the crown itself' },
        { mark: 'Ferrari shield', position: 'forehead and front of each side' },
        { mark: 'UniCredit', position: 'each side, upper band, red roundel then black wordmark' },
        { mark: 'Bitdefender', position: 'each side, directly below UniCredit, black' },
        { mark: 'RICHARD MILLE', position: 'visor strip, each side of the HP roundel' },
        { mark: 'Ray-Ban signature', position: 'by the visor pivot' },
        { mark: 'seven stars', position: 'lower rear of each side inside the red line work' },
        { mark: 'BingX, HAM, Peroni Nastro Azzurro 0.0, Bell', position: 'rear, top to bottom' },
        { mark: 'chin', position: 'Shell V-Power on the Bell replica photos; one replica listing shows ZYN. Not confirmed from a race photo', verified: false },
      ] }),
  D('verstappen', 'Max', 'Verstappen', 'VER', 3, 'nl', 'redbull', '1997-09-30', 'Dutch', [97, 98, 98, 95, 94], [4, 74, 139, 50, 253],
    { base: '#1B2A6B', accent: '#E2231A', accent2: '#FFFFFF',
      notes: 'Dark blue crown with a geometric pattern and a lion on top, red and white Dutch elements lower down, four stars for his titles, Red Bull logo on an orange-yellow sun on each side.' }),
  D('hadjar', 'Isack', 'Hadjar', 'HAD', 6, 'fr', 'redbull', '2004-09-28', 'French', [86, 86, 85, 83, 84], [0, 0, 4, 0, 40],
    { base: '#E6F03A', accent: '#5B2A8C', accent2: '#111111',
      notes: 'Fluorescent yellow shell with purple and black bands, a nod to Ayrton Senna. Red Bull logo on each side, an equation on the back.' }),
  D('russell', 'George', 'Russell', 'RUS', 63, 'gb', 'mercedes', '1998-02-15', 'British', [91, 93, 90, 90, 90], [0, 8, 32, 13, 172],
    { base: '#19A7E0', accent: '#101820', accent2: '#00D2BE',
      notes: 'Sky blue shell with black sections and teal details, a large 63 graphic on the crown.' }),
  D('antonelli', 'Kimi', 'Antonelli', 'ANT', 12, 'it', 'mercedes', '2006-08-25', 'Italian', [95, 95, 92, 96, 93], [1, 9, 19, 7, 44],
    { base: '#FFFFFF', accent: '#1E3FA8', accent2: '#E3262B',
      notes: 'White shell with a dark blue crown panel, red and green Italian tricolour flashes on the lower sides and a Solera brow band.' }),
  D('alonso', 'Fernando', 'Alonso', 'ALO', 14, 'es', 'astonmartin', '1981-07-29', 'Spanish', [90, 91, 94, 90, 93], [2, 32, 106, 22, 447],
    { base: '#1F6FD0', accent: '#FFD21F', accent2: '#D7202A',
      notes: 'Asturian blue crown with yellow and red bands in the Spanish colours.' }),
  D('stroll', 'Lance', 'Stroll', 'STR', 18, 'ca', 'astonmartin', '1998-10-29', 'Canadian', [76, 74, 78, 77, 80], [0, 0, 3, 1, 209],
    { base: '#111111', accent: '#3A3D42', accent2: '#FFFFFF',
      notes: 'Black shell with subtle dark grey wing motifs and white lettering.' }),
  D('albon', 'Alexander', 'Albon', 'ALB', 23, 'th', 'williams', '1996-03-23', 'Thai', [84, 84, 86, 84, 87], [0, 0, 2, 0, 147],
    { base: '#F4F5F7', accent: '#2137A8', accent2: '#BFC3C9',
      notes: 'Chrome white and silver shell with a royal blue crown and ATLASSIAN on the band.' }),
  D('sainz', 'Carlos', 'Sainz', 'SAI', 55, 'es', 'williams', '1994-09-01', 'Spanish', [88, 88, 88, 88, 89], [0, 4, 29, 6, 249],
    { base: '#D7202A', accent: '#FFC72C', accent2: '#1E46C8',
      notes: 'Spanish red and yellow lower shell under a Williams blue crown panel. Number 55 on top.' }),
  D('hulkenberg', 'Nico', 'Hülkenberg', 'HUL', 27, 'de', 'audi', '1987-08-19', 'German', [86, 86, 85, 88, 87], [0, 0, 1, 1, 269],
    { base: '#F2F2F2', accent: '#E3262B', accent2: '#8E9196',
      notes: 'White and light silver shell with a red stripe over the crown and grey detailing.' }),
  D('bortoleto', 'Gabriel', 'Bortoleto', 'BOR', 5, 'br', 'audi', '2004-10-14', 'Brazilian', [82, 82, 81, 82, 81], [0, 0, 0, 0, 43],
    { base: '#FFFFFF', accent: '#FFD21F', accent2: '#0B8E3F',
      notes: 'Yellow crown with green, a white band around the middle and blue and green lower sections in the Brazilian colours.' }),
  D('gasly', 'Pierre', 'Gasly', 'GAS', 10, 'fr', 'alpine', '1996-02-07', 'French', [89, 90, 87, 89, 87], [0, 1, 5, 1, 197],
    { base: '#6CC4EE', accent: '#FFFFFF', accent2: '#E2231A',
      notes: 'Light blue shell with a single French tricolour stripe and BWT on the side.' }),
  D('colapinto', 'Franco', 'Colapinto', 'COL', 43, 'ar', 'alpine', '2003-05-27', 'Argentine', [80, 80, 81, 78, 79], [0, 0, 0, 0, 46],
    { base: '#FFFFFF', accent: '#74ACDF', accent2: '#E3364A',
      notes: 'White shell with a light blue and red geometric triangle pattern on the crown in Argentine colours, black and red bands lower down.' }),
  D('ocon', 'Esteban', 'Ocon', 'OCO', 31, 'fr', 'haas', '1996-09-17', 'French', [81, 80, 84, 82, 85], [0, 1, 4, 0, 198],
    { base: '#E3262B', accent: '#FFFFFF', accent2: '#111111',
      notes: 'All red shell with white line art, including an Eiffel Tower motif on the crown.' },
    { racedRounds: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18] }),
  D('bearman', 'Oliver', 'Bearman', 'BEA', 87, 'gb', 'haas', '2005-05-08', 'British', [86, 88, 86, 82, 83], [0, 0, 0, 0, 47],
    { base: '#1F4FD8', accent: '#D8F02B', accent2: '#FFFFFF',
      notes: 'Blue shell with fluorescent yellow and white graphics and a bear motif.' }),
  D('lawson', 'Liam', 'Lawson', 'LAW', 30, 'nz', 'racingbulls', '2002-02-11', 'New Zealander', [85, 85, 86, 85, 84], [0, 0, 0, 0, 55],
    { base: '#FFFFFF', accent: '#F0379A', accent2: '#1B2A6B',
      notes: 'White shell with a hot pink swirl pattern, Red Bull logo on each side and a silver fern for New Zealand.' }),
  D('lindblad', 'Arvid', 'Lindblad', 'LIN', 41, 'gb', 'racingbulls', '2007-08-08', 'British', [82, 84, 80, 79, 79], [0, 0, 0, 0, 19],
    { base: '#3BB4D6', accent: '#C8F03C', accent2: '#E2231A',
      notes: 'Light blue shell with neon green and red graphics and a stylised 41.' }),
  D('perez', 'Sergio', 'Pérez', 'PER', 11, 'mx', 'cadillac', '1990-01-26', 'Mexican', [82, 81, 84, 82, 88], [0, 6, 39, 3, 301],
    { base: '#C6F02B', accent: '#111111', accent2: '#FFFFFF',
      notes: 'Neon yellow-green and black shell with a Cadillac band and a Mexican flag stripe on the visor.' }),
  D('bottas', 'Valtteri', 'Bottas', 'BOT', 77, 'fi', 'cadillac', '1989-08-28', 'Finnish', [81, 81, 80, 84, 84], [0, 10, 67, 20, 265],
    { base: '#15171C', accent: '#2E7FD6', accent2: '#8A8F98',
      notes: 'Black shell with a blue swirl and grey accents, a mushroom motif and the Finnish coat of arms on the back.' }),
  // Stand-ins who raced in 2026. Not on the default grid; selectable in Quick Race and used by the driver market.
  { ...D('camara', 'Rafael', 'Câmara', 'CAM', 51, 'br', 'haas', '2005-05-05', 'Brazilian', [76, 77, 74, 73, 74], [0, 0, 0, 0, 1],
    { base: '#FFD21F', accent: '#0B8E3F', accent2: '#1E46C8', estimated: true,
      notes: 'Estimated from his Brazilian colours: yellow shell with green and blue bands. No verified description of his Haas helmet was found.' },
    { racedRounds: [20, 21], numberNote: 'Raced with reserve number 51 in 2026. His chosen permanent number for 2027 is 50.' }), role: 'reserve' },
  { ...D('hirakawa', 'Ryo', 'Hirakawa', 'HIR', 50, 'jp', 'haas', '1994-03-07', 'Japanese', [75, 73, 76, 80, 79], [0, 0, 0, 0, 1],
    { base: '#FFFFFF', accent: '#6B3FD0', accent2: '#E3262B',
      notes: 'White shell with an iridescent purple crown and red accents, as seen in Austria first practice.' },
    { racedRounds: [19] }), role: 'reserve' },
  { ...D('tsunoda', 'Yuki', 'Tsunoda', 'TSU', 22, 'jp', 'racingbulls', '2000-05-11', 'Japanese', [82, 83, 80, 80, 79], [0, 0, 0, 0, 114],
    { base: '#FFFFFF', accent: '#E3262B', accent2: '#1B2A6B', estimated: true,
      notes: 'Estimated from his recent Red Bull designs: white shell with red and navy brush strokes and the Red Bull logo on each side.' },
    { racedRounds: [12, 13, 14] }), role: 'reserve' },
];

// Who actually drove where when it differed from the season entry list.
export const LINEUP_CHANGES = [
  { rounds: [12, 13, 14], team: 'redbull', out: 'hadjar', in: 'lawson', reason: 'Hadjar wrist injury' },
  { rounds: [12, 13, 14], team: 'racingbulls', out: 'lawson', in: 'tsunoda', reason: 'Lawson promoted to cover at Red Bull' },
  { rounds: [19], team: 'haas', out: 'ocon', in: 'hirakawa', reason: 'Ocon replaced before final practice. Haas gave no reason' },
  { rounds: [20, 21], team: 'haas', out: 'ocon', in: 'camara', reason: 'Ocon removed from the line-up after a disagreement with the team. Formula One debut for Camara' },
];

// The calendar as actually run in 2026 (23 rounds). circuit = id in js/circuits/index.js.
// laps = scheduled race distance. real = what happened (completed rounds only). poleTime in seconds.
// pole = driver who started first. real.lapsRun is set only when the race ran short.
const R = (round, id, name, official, circuit, cc, date, laps, sprint, extra = {}) => ({ round, id, name, official, circuit, cc, date, laps, sprint, ...extra });
export const CALENDAR = [
  R(1, 'australia', 'Australian Grand Prix', 'Formula 1 Qatar Airways Australian Grand Prix 2026', 'albert-park', 'au', '2026-03-08', 58, false,
    { real: { pole: 'russell', poleTime: 78.518, winner: 'russell', podium: ['russell', 'antonelli', 'leclerc'] } }),
  R(2, 'china', 'Chinese Grand Prix', 'Formula 1 Heineken Chinese Grand Prix 2026', 'shanghai', 'cn', '2026-03-15', 56, true,
    { sprintLaps: 19, real: { pole: 'antonelli', poleTime: 92.064, winner: 'antonelli', podium: ['antonelli', 'russell', 'hamilton'], sprintWinner: 'russell' } }),
  R(3, 'japan', 'Japanese Grand Prix', 'Formula 1 Aramco Japanese Grand Prix 2026', 'suzuka', 'jp', '2026-03-29', 53, false,
    { real: { pole: 'antonelli', poleTime: 88.778, winner: 'antonelli', podium: ['antonelli', 'piastri', 'leclerc'] } }),
  R(4, 'miami', 'Miami Grand Prix', 'Formula 1 Crypto.com Miami Grand Prix 2026', 'miami', 'us', '2026-05-03', 57, true,
    { sprintLaps: 19, real: { pole: 'antonelli', poleTime: 87.798, winner: 'antonelli', podium: ['antonelli', 'norris', 'piastri'], sprintWinner: 'norris' } }),
  R(5, 'canada', 'Canadian Grand Prix', 'Formula 1 Lenovo Grand Prix du Canada 2026', 'montreal', 'ca', '2026-05-24', 70, true,
    { sprintLaps: 23, real: { pole: 'russell', poleTime: 72.578, winner: 'antonelli', podium: ['antonelli', 'hamilton', 'verstappen'], sprintWinner: 'russell', lapsRun: 68, note: 'Cut to 68 laps after two extra formation laps.' } }),
  R(6, 'monaco', 'Monaco Grand Prix', 'Formula 1 Louis Vuitton Grand Prix de Monaco 2026', 'monaco', 'mc', '2026-06-07', 78, false,
    { real: { pole: 'antonelli', poleTime: 72.051, winner: 'antonelli', podium: ['antonelli', 'hamilton', 'hadjar'], note: 'Active aero disabled. Gasly finished third on the road, lost it to two pit lane speeding penalties, was reinstated on review in June and demoted again by the FIA International Court of Appeal on 3 September. Hadjar is the official third place.' } }),
  R(7, 'barcelona', 'Barcelona-Catalunya Grand Prix', 'Formula 1 MSC Cruises Gran Premio de Barcelona-Catalunya 2026', 'barcelona', 'es', '2026-06-14', 66, false,
    { real: { pole: 'russell', poleTime: 74.679, winner: 'hamilton', podium: ['hamilton', 'russell', 'norris'] } }),
  R(8, 'austria', 'Austrian Grand Prix', 'Formula 1 Lenovo Austrian Grand Prix 2026', 'red-bull-ring', 'at', '2026-06-28', 71, false,
    { real: { pole: 'russell', poleTime: 66.113, winner: 'russell', podium: ['russell', 'verstappen', 'antonelli'] } }),
  R(9, 'britain', 'British Grand Prix', 'Formula 1 Pirelli British Grand Prix 2026', 'silverstone', 'gb', '2026-07-05', 52, true,
    { sprintLaps: 17, real: { pole: 'antonelli', poleTime: 88.111, winner: 'leclerc', podium: ['leclerc', 'russell', 'hamilton'], sprintWinner: 'antonelli' } }),
  R(10, 'belgium', 'Belgian Grand Prix', 'Formula 1 Moët & Chandon Belgian Grand Prix 2026', 'spa', 'be', '2026-07-19', 44, false,
    { real: { pole: 'antonelli', poleTime: 104.361, winner: 'antonelli', podium: ['antonelli', 'leclerc', 'verstappen'] } }),
  R(11, 'hungary', 'Hungarian Grand Prix', 'Formula 1 AWS Hungarian Grand Prix 2026', 'hungaroring', 'hu', '2026-07-26', 70, false,
    { real: { pole: 'norris', poleTime: 77.207, winner: 'norris', podium: ['norris', 'verstappen', 'antonelli'] } }),
  R(12, 'netherlands', 'Dutch Grand Prix', 'Formula 1 Heineken Dutch Grand Prix 2026', 'zandvoort', 'nl', '2026-08-23', 72, true,
    { sprintLaps: 24, real: { pole: 'norris', poleTime: 71.163, winner: 'norris', podium: ['norris', 'antonelli', 'russell'], sprintWinner: 'russell' } }),
  R(13, 'italy', 'Italian Grand Prix', "Formula 1 Pirelli Gran Premio d'Italia 2026", 'monza', 'it', '2026-09-06', 53, false,
    { real: { pole: 'gasly', poleTime: 81.786, winner: 'antonelli', podium: ['antonelli', 'russell', 'verstappen'], note: 'First career pole for Gasly. Antonelli won from 19th on the grid.' } }),
  R(14, 'spain', 'Spanish Grand Prix', 'Formula 1 TAG Heuer Gran Premio de España 2026', 'madring', 'es', '2026-09-13', 57, false,
    { real: { pole: 'norris', poleTime: 91.824, winner: 'antonelli', podium: ['antonelli', 'verstappen', 'norris'], note: 'First race at the Madring in Madrid.' } }),
  R(15, 'azerbaijan', 'Azerbaijan Grand Prix', 'Formula 1 Qatar Airways Azerbaijan Grand Prix 2026', 'baku', 'az', '2026-09-26', 51, false,
    { real: { pole: 'russell', poleTime: 102.526, winner: 'russell', podium: ['russell', 'verstappen', 'hadjar'], note: 'Saturday race.' } }),
  R(16, 'bahrain', 'Bahrain Grand Prix in Malaysia', 'Formula 1 Gulf Air Bahrain Grand Prix in Malaysia 2026', 'sepang', 'my', '2026-10-04', 56, false,
    { real: { pole: 'verstappen', poleTime: 95.130, winner: 'verstappen', podium: ['verstappen', 'antonelli', 'hamilton'], lapsRun: 55, note: 'Held at Sepang. The original Bahrain and Saudi Arabian rounds were called off because of the 2026 Iran war. Bahrain was rescheduled and moved to Malaysia with its name and promoter kept. Saudi Arabia was cancelled.' } }),
  R(17, 'singapore', 'Singapore Grand Prix', 'Formula 1 Singapore Airlines Singapore Grand Prix 2026', 'marina-bay', 'sg', '2026-10-11', 62, true,
    { sprintLaps: 21, real: { pole: 'verstappen', poleTime: 91.373, winner: 'verstappen', podium: ['verstappen', 'leclerc', 'antonelli'], sprintWinner: 'verstappen', sprintLapsRun: 20 } }),
  R(18, 'usa', 'United States Grand Prix', 'Formula 1 MSC Cruises United States Grand Prix 2026', 'cota', 'us', '2026-10-25', 56, false,
    { real: { pole: 'antonelli', poleTime: 94.035, winner: 'antonelli', podium: ['antonelli', 'leclerc', 'verstappen'] } }),
  R(19, 'mexico', 'Mexico City Grand Prix', 'Formula 1 Gran Premio de la Ciudad de México 2026', 'mexico-city', 'mx', '2026-11-01', 71, false,
    { real: { pole: 'hamilton', poleTime: 76.514, winner: 'verstappen', podium: ['verstappen', 'hamilton', 'antonelli'], note: 'Antonelli clinched the drivers title.' } }),
  R(20, 'brazil', 'São Paulo Grand Prix', 'Formula 1 MSC Cruises Grande Prêmio de São Paulo 2026', 'interlagos', 'br', '2026-11-08', 71, false,
    { real: { pole: 'norris', poleTime: 87.470, poleWet: true, fastestLap: 72.689, winner: 'norris', podium: ['norris', 'verstappen', 'hadjar'], note: 'Wet qualifying, so the pole time is not a dry reference. Race fastest lap 1:12.689 by Antonelli. Mercedes clinched the constructors title.' } }),
  R(21, 'lasvegas', 'Las Vegas Grand Prix', 'Formula 1 Heineken Las Vegas Grand Prix 2026', 'las-vegas', 'us', '2026-11-21', 50, false,
    { quali: { pole: 'verstappen', poleTime: 94.151, fastest: 'antonelli', fastestTime: 93.893, note: 'Antonelli was fastest but starts sixth after a five place power unit penalty. Race not yet run.' } }),
  R(22, 'qatar', 'Qatar Grand Prix', 'Formula 1 Qatar Airways Qatar Grand Prix 2026', 'lusail', 'qa', '2026-11-29', 57, false),
  R(23, 'abudhabi', 'Abu Dhabi Grand Prix', 'Formula 1 Etihad Airways Abu Dhabi Grand Prix 2026', 'yas-marina', 'ae', '2026-12-06', 58, false),
];

export const POINTS = { race: [25, 18, 15, 12, 10, 8, 6, 4, 2, 1], sprint: [8, 7, 6, 5, 4, 3, 2, 1] };

// Official standings after Round 20 (Sao Paulo), from formula1.com results. Used by the "pick up the real season" start.
// Some outlets print Leclerc 251 and Lawson 87; the official tables say 249 and 89.
// Red Bull's 415 includes the 14 points Lawson scored for the team in Rounds 12 to 14.
export const REAL_STANDINGS = {
  afterRound: 20,
  drivers: { antonelli: 390, verstappen: 279, russell: 262, hamilton: 261, leclerc: 249, norris: 246, piastri: 152, hadjar: 122, lawson: 89, gasly: 42, lindblad: 38, colapinto: 27, bearman: 23, bortoleto: 14, hulkenberg: 14, ocon: 7, alonso: 7, sainz: 7, albon: 5, tsunoda: 1, hirakawa: 1, stroll: 0, bottas: 0, perez: 0, camara: 0 },
  constructors: { mercedes: 652, ferrari: 510, redbull: 415, mclaren: 398, racingbulls: 114, alpine: 69, haas: 31, audi: 28, williams: 12, astonmartin: 7, cadillac: 0 },
  champions: { driver: 'antonelli', driverClinchedRound: 19, constructor: 'mercedes', constructorClinchedRound: 20 },
};

// Real 2026 sporting and technical facts the game uses. Numbers first, short strings second.
export const RULES = {
  grid: { cars: 22, teams: 11 },
  qualifying: {
    q1: { minutes: 18, cars: 22, eliminated: 6 },
    q2: { minutes: 15, cars: 16, eliminated: 6 },
    q3: { minutes: 13, cars: 10, eliminated: 0 },
    breakMinutes: 7,
    note: 'Q3 was lengthened from 12 to 13 minutes before Round 1 and the break before it cut to 7 minutes.',
  },
  sprint: {
    rounds: ['china', 'miami', 'canada', 'britain', 'netherlands', 'singapore'],
    distanceKm: 100,
    points: [8, 7, 6, 5, 4, 3, 2, 1],
    mandatoryPitStop: false,
    qualifying: {
      sq1: { minutes: 12, cars: 22, eliminated: 6 },
      sq2: { minutes: 10, cars: 16, eliminated: 6 },
      sq3: { minutes: 8, cars: 10, eliminated: 0 },
    },
    format: 'Friday: one practice, then Sprint Qualifying. Saturday: Sprint, then Grand Prix qualifying. Sunday: race.',
  },
  points: { race: [25, 18, 15, 12, 10, 8, 6, 4, 2, 1], sprint: [8, 7, 6, 5, 4, 3, 2, 1], fastestLap: 0 },
  tyres: {
    supplier: 'Pirelli', rimInches: 18,
    dryCompounds: ['C1', 'C2', 'C3', 'C4', 'C5'],
    nominatedPerEvent: 3,
    wet: ['intermediate', 'full wet'],
    setsPerWeekend: { dry: 13, intermediate: 5, wet: 2 },
    twoCompoundRule: 'In a dry race every driver must use at least two different dry compounds, which forces at least one stop. Waived if intermediates or wets are used. Does not apply to Sprints.',
    twoCompoundPenalty: 'disqualification',
  },
  pitLane: { speedLimitKph: 80, reducedKph: 60, reducedAt: ['monaco'], speedingPenaltySeconds: 5, note: 'The race director can lower the limit to 60 km/h at tight pit lanes. Monaco is the only 2026 case confirmed by formula1.com.' },
  trackLimits: {
    strikesBeforeFlag: 3, flag: 'black and white', penaltyOnStrike: 4, penaltySeconds: 5, nextPenaltySeconds: 10,
    qualifying: 'Lap time deleted.',
    summary: 'All four wheels over the white line is a strike. Third strike shows the black and white flag, the fourth brings 5 seconds, the fifth 10 seconds.',
  },
  overtakeMode: {
    replaces: 'DRS', detectionGapSeconds: 1.0, detectionPointsPerLap: 1, extraEnergyMJ: 0.5,
    summary: 'A car within 1.0 s of the car ahead at the detection point, usually the final corner, may harvest an extra 0.5 MJ and run a stronger electrical deployment profile on the following lap.',
  },
  boost: { summary: 'Driver button for maximum combined engine and battery power, usable anywhere to attack or defend, limited only by the charge available.' },
  activeAero: {
    modes: ['Corner Mode', 'Straight Mode'],
    cornerMode: 'Front and rear wing flaps closed for maximum downforce. Default state.',
    straightMode: 'Front and rear wing flaps open in designated zones to cut drag. Available to every car on every lap, no gap needed.',
    disabledAt: ['monaco'],
  },
  powerUnit: {
    layout: '1.6 litre V6 turbo hybrid, no MGU-H', iceKW: 400, mguKKW: 350, electricShare: 0.47, totalKW: 750,
    fuel: 'Fully sustainable fuel',
    split: 'About 400 kW from the engine and 350 kW electric, close to 50/50.',
    suppliers: { Mercedes: ['mercedes', 'mclaren', 'williams', 'alpine'], Ferrari: ['ferrari', 'haas', 'cadillac'], 'Red Bull Ford': ['redbull', 'racingbulls'], Audi: ['audi'], Honda: ['astonmartin'] },
    midSeason: 'From Miami the qualifying harvest limit fell from 8 MJ to 7 MJ per lap and the super clipping limit rose from 250 kW to 350 kW.',
  },
  car: { minWeightKg: 768, maxWheelbaseMm: 3400, maxWidthMm: 1900 },
  monaco: { activeAero: false, mandatoryTwoStops: false, pitLimitKph: 60 },
  costCapUSD: 215000000,
};

// Confirmed driver changes for 2027 as of 21 Nov 2026. Every other race seat is unchanged (see GRID_2027).
export const MOVES_2027 = [
  { driver: 'camara', from: 'haas', to: 'haas', fromRole: 'reserve', toRole: 'race', replaces: 'ocon', num: 50, announced: '2026-10-15',
    source: 'https://apnews.com/article/rafael-camara-haas-f1-f2fbef04937fa066638141ccba6e6536' },
  { driver: 'ocon', from: 'haas', to: null, fromRole: 'race', toRole: null, note: 'Lost his 2027 seat to Camara, then left the Haas line-up after Mexico City. No 2027 seat announced.',
    source: 'https://racingnews365.com/complete-f1-2027-confirmed-driver-line-ups' },
];

// 2027 race line-ups as confirmed so far.
export const GRID_2027 = {
  source: 'https://racingnews365.com/complete-f1-2027-confirmed-driver-line-ups',
  teams: {
    mercedes: ['russell', 'antonelli'], ferrari: ['leclerc', 'hamilton'], redbull: ['verstappen', 'hadjar'], mclaren: ['norris', 'piastri'],
    racingbulls: ['lawson', 'lindblad'], alpine: ['gasly', 'colapinto'], haas: ['bearman', 'camara'], audi: ['hulkenberg', 'bortoleto'],
    williams: ['albon', 'sainz'], astonmartin: ['alonso', 'stroll'], cadillac: ['perez', 'bottas'],
  },
};

export const teamById = Object.fromEntries(TEAMS.map(t => [t.id, t]));
export const driverById = Object.fromEntries(DRIVERS.map(d => [d.id, d]));

// ---- a founded team (Update 12) -------------------------------------------------------------------------------------
// TEAMS is always the 11 real teams. A career may add one more, id CUSTOM_TEAM_ID; its definition lives in the career
// (state.customTeams) and is registered here while that career is loaded, so static lookups by id answer for it.
export const CUSTOM_TEAM_ID = 'team12';
export const MAX_TEAMS = 12;
const REAL_IDS = new Set(TEAMS.map(t => t.id));
export const isRealTeam = (id) => REAL_IDS.has(id);
/** Makes teamById[def.id] answer. Never touches TEAMS or a real team. Returns the stored definition, or null. */
export function registerTeam(def) {
  if (!def || !def.id || REAL_IDS.has(def.id)) return null;
  teamById[def.id] = def;
  return def;
}
/** Forgets a founded team (when another career is loaded). Real teams cannot be removed. */
export function unregisterTeam(id = CUSTOM_TEAM_ID) {
  if (REAL_IDS.has(id) || !teamById[id]) return false;
  delete teamById[id];
  return true;
}
