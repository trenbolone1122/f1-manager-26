// F1 Manager 26: paddock data. Owned by fm_team_researcher. Every fact is traced in docs/SOURCES-teams.md.
// Money is integer US dollars. Anything marked est: true is an estimate (team finances are private).
// State of knowledge: 27 Nov 2026. The game starts on 2026-02-16, so team profiles describe the start of the 2026 season.
// Pure data plus a few pure helpers at the bottom. No DOM, no imports.
// Display copy (basis, notes, objective, blurb) is written as seen from the game start and carries no date after February 2026.
// Later real events live only in data fields (capBreach.precedents, aduo, future2030, programme.targetYear).

const M = 1e6;

// ---------------------------------------------------------------------------------------------------------------------
// RULES_FIN: financial and resource rules
// ---------------------------------------------------------------------------------------------------------------------
export const RULES_FIN = {
  // FIA Financial Regulations (F1 Teams), Section D, Article D4.1.2: US$215,000,000 for a season of 24 competitions or fewer,
  // plus US$1,800,000 for every competition above 24, adjusted for indexation. 2027 keeps the same base figure.
  costCap: { 2026: 215 * M, 2027: 215 * M },
  costCapPerExtraRace: 1800000,
  costCapRaceThreshold: 24,
  costCap2025: 135 * M,
  // Display-ready list of what sits outside the cap (Article D5).
  capExclusions: [
    'Race driver pay and their travel',
    'Pay of the three highest paid staff',
    'Reserve and academy drivers, academy running costs',
    'Marketing, hospitality and heritage cars',
    'Human resources, finance and legal departments',
    'Land and buildings',
    'Flights and hotels for races and tests',
    'Power unit supply up to the capped price',
    'FIA entry fees and super licence fees',
    'Staff bonuses up to a set limit',
    'Finance costs and corporate tax',
    'Health and safety, catering at the factory and track',
  ],
  // How the game's cost categories map onto the real rule. true = counts against the cap.
  capped: {
    development: true, manufacturing: true, raceOps: true, staff: true, facilitiesEquipment: true,
    drivers: false, topThreeStaff: false, engineSupply: false, academy: false, marketing: false, hospitality: false,
    buildings: false, travel: false, entryFee: false, severance: true,
  },
  // 2026 change: the separate capital expenditure limit ($36M over four years) was scrapped. Plant and equipment now count
  // through annual depreciation; land and buildings stay outside. FACILITIES[].capShare models that split.
  capex: { separateLimit: false, treatment: 'Equipment counts through depreciation. Land and buildings are excluded.' },
  capBreach: {
    minorPct: 5,
    minor: 'Under 5 percent over: fine and a cut in aero testing.',
    material: '5 percent or more over: constructors\' points deduction.',
    // Real cases. fine is null where the FIA did not publish the amount.
    precedents: [
      { team: 'redbull', season: 2021, kind: 'minor overspend', overPct: 1.6, fine: 7 * M, atrCutPct: 10, months: 12 },
      { team: 'williams', season: 2025, kind: 'minor overspend', overPct: 0.48, overGBP: 627000, fine: null, atrCutPct: 1.5, months: 12 },
      { team: 'alpine', season: 2025, kind: 'procedural', overPct: 0, fine: null, atrCutPct: 0, months: 0 },
    ],
    // Game scale for a minor overspend: fine in dollars per percent over (the Red Bull case) and aero testing cut per percent over
    // (between the Red Bull and Williams cases).
    minorFinePerPct: 4400000, minorAtrCutPerPct: 6, est: true,
  },

  // Aerodynamic Testing Restrictions, Section F Article F4. Six Aerodynamic Testing Periods (ATP) a year.
  // The baseline (coefficient 100 percent) belongs to 7th place. Each place is worth 5 points.
  atr: {
    periodsPerYear: 6,
    baseline: { runs: 320, windOnHours: 80, occupancyHours: 400, cfdItems: 2000, cfdMAUh: 6 },
    pct: { 1: 70, 2: 75, 3: 80, 4: 85, 5: 90, 6: 95, 7: 100, 8: 105, 9: 110, 10: 115, 11: 115 },
    newTeamPct: 115,
    maxModelScalePct: 60,
    maxTunnelSpeedMs: 50,
    resets: 'Set on 1 January from the final standings of the year before, and again at mid-season from the standings on 30 June.',
    // Real coefficients for the first half of 2026 (from the final 2025 order).
    h1_2026: { mclaren: 70, mercedes: 75, redbull: 80, ferrari: 85, williams: 90, racingbulls: 95, astonmartin: 100, haas: 105, audi: 110, alpine: 115, cadillac: 115 },
  },

  // Prize money. The Concorde Agreement is confidential; every figure is a press estimate.
  // Money is paid during the season after the one in which it was earned.
  prize: {
    est: true,
    // Share of the performance pool by constructors' position.
    share10: [14.0, 13.1, 12.2, 11.3, 10.4, 9.6, 8.7, 7.8, 6.9, 6.0],
    share11: [13.1, 12.3, 11.5, 10.7, 9.9, 9.1, 8.3, 7.5, 6.7, 5.9, 5.0],
    // Performance pool paid in a season (for the results of the season before).
    pool: { 2026: 1130 * M, 2027: 1190 * M },
    poolGrowth: 0.05,
    // 2025 results, paid in 2026, ten teams (Cadillac did not race in 2025).
    byPosition2025: { 1: 158 * M, 2: 148 * M, 3: 138 * M, 4: 128 * M, 5: 118 * M, 6: 108 * M, 7: 98 * M, 8: 88 * M, 9: 78 * M, 10: 68 * M },
    // 2026 results onward, eleven teams, at the 2027 pool.
    byPosition: { 1: 156 * M, 2: 146 * M, 3: 137 * M, 4: 127 * M, 5: 118 * M, 6: 108 * M, 7: 99 * M, 8: 89 * M, 9: 80 * M, 10: 70 * M, 11: 60 * M },
    // Extra columns paid whatever the result: past success and Ferrari's long-standing team payment.
    historic: { ferrari: 63 * M, mercedes: 101 * M, redbull: 68 * M, mclaren: 17 * M, williams: 4 * M },
    heritage: { ferrari: 63 * M },
    instalments: 10,
    note: 'About three quarters of the fund follows last season\'s constructors\' position. The rest rewards past success, plus a payment to Ferrari capped at 5 percent of the fund.',
  },

  // FIA entry fee, Sporting Regulations. 2026 figures (paid on 2025 points).
  entryFee: {
    season: 2026, base: 703330, perPoint: 7030, perPointChampion: 8438, indexation: 0.034,
    paid2026: { mclaren: 7732579, mercedes: 4000478, redbull: 3873935, ferrari: 3501336, williams: 1666463, racingbulls: 1350105, astonmartin: 1329015, haas: 1258713, audi: 1195442, alpine: 857994, cadillac: 703330 },
    antiDilution: 450 * M,
    antiDilutionNote: 'Cadillac paid a reported $450M to the ten existing teams to join in 2026.',
  },
  superLicence: { baseEUR: 11842, perPointEUR: 2392, base: 12800, perPoint: 2590, est: true },

  // Customer power unit supply. FIA cap: EUR 22M a season in 2026, EUR 20.75M from 2027 (indexed).
  puSupplyPrice: 23800000,
  puSupplyPriceBySeason: { 2026: 23800000, 2027: 22450000 },
  puSupplyPriceEUR: { 2026: 22000000, 2027: 20750000 },
  usdPerEur: 1.0822,
  // Power unit manufacturers' own cost cap (Section E) and the catch-up mechanism.
  puCostCap: { 2026: 190 * M, newEntrantPreEntry: 148500000 },
  aduo: {
    name: 'Additional Development and Upgrade Opportunities',
    summary: 'A maker whose engine is 2 percent or more down on the best gets extra upgrades, dyno hours and cost cap relief.',
    reliefByDeficitPct: [[2, 3000000], [4, 4650000], [6, 6350000], [8, 8000000], [10, 11000000]],
    firstReview2026: { mercedes: '2 to 4 percent', ferrari: 'over 4 percent', audi: 'over 4 percent', honda: 'over 4 percent' },
    // Extra homologated upgrades granted after the first review, in each of 2026 and 2027. The second review granted nothing more.
    extraUpgrades2026: { mercedes: 1, ferrari: 2, audi: 2, honda: 2, redbullford: 0 },
  },

  // Agreed in principle on 20 November 2026 by all six makers, subject to a World Motor Sport Council vote in December 2026.
  // Reported figures, not yet regulation. Use from the 2030 season onward.
  future2030: {
    est: true, season: 2030, status: 'Planned rules for 2030',
    engine: '2.1 litre turbocharged V8 on sustainable fuel with a 200 kW electric motor',
    teamsPerMaker: 2, puSupplyPrice: 18 * M,
    puCostCap: { 2030: 190 * M, 2031: 182500000, 2032: 175 * M, 2033: 167500000, 2034: 160 * M }, puCostCapNewMaker: 170 * M,
    v6FreezeFrom: 2028,
    note: 'From 2030 each maker would supply its works team and one customer, at about $18M a season.',
  },

  // Each car must give a rookie (two Grands Prix or fewer) two first practice sessions a season: four per team.
  rookieFP1: 4,
  rookieFP1PerCar: 2,
  rookieMaxStarts: 2,
};

// ---------------------------------------------------------------------------------------------------------------------
// TEAM_PROFILE
// ---------------------------------------------------------------------------------------------------------------------
// budget          est. total annual spend in 2026, everything included (drivers, marketing; power unit side excluded for works teams).
//                 Tuned so that budget is close to prize2025 + sponsor income (js/data/sponsors.js) + ownerFunding.
// cash0           opening cash on 2026-02-16
// ownerFunding    est. annual contribution from the owner or works parent. It covers every owner brand that sponsors.js lists
//                 with owner: true and value 0 (Red Bull, Ford, Mercedes-AMG, Honda, Audi, Alpine, Haas Automation, Cadillac).
// invest          optional. Part of ownerFunding that is not tied to running costs: an investment allowance the team principal
//                 decides on (drivers, staff, facilities, power unit). Only the player's team plan uses it (js/mgr/game.js).
// prize2025       est. prize money paid during 2026 for the 2025 result, including historic columns
// constructors2025 real 2025 constructors' position (null for Cadillac, which did not race)
// staffCount      chassis-side headcount, rounded press figures (power unit staff of works teams not included)
// expectation     realistic 2026 constructors' target position as seen before the season; objective is the same thing as a sentence
// facilities      level 1..5 with the real basis, as things stood at the start of 2026. 3 is the grid average.
const F = (level, basis) => ({ level, basis });

// Source shorthands (full list with notes in docs/SOURCES-teams.md).
const SRC = {
  staff: 'https://www.formulawebmagazine.com/news/23782/how-much-are-f1-teams-worth-how-the-landscape-has-changed-in-30-years',
  prize: 'https://www.planetf1.com/news/f1-2025-prize-money-payouts-revealed-mclaren-crowned-champions-as-ferrari-steal-the-spoils',
  forbes: 'https://www.the-race.com/business/formula-1-team-values-jump-47-in-2026-as-they-near-10bn/',
  pit: 'https://inmotion.dhl/en/formula-1/fastest-pit-stop-award-2025',
  academies: 'https://feederseries.net/2026/03/02/how-does-f1-driver-academy-support-shift-as-drivers-rise-on-the-ladder/',
  entry: 'https://www.planetf1.com/news/mclaren-entry-fee-sky-rockets-for-f1-2026',
  supply: 'https://f1salaries.com/articles/f1-engine-suppliers/',
  v8: 'https://www.motorsport.com/f1/news/f1-set-to-reduce-customer-teams-as-key-2030-details-emerge/10877055/',
  aduo: 'https://www.fia.com/news/fia-announces-aduo-results-following-first-and-second-review-periods-2026',
};

export const TEAM_PROFILE = {
  mclaren: {
    budget: 490 * M, cash0: 65 * M, ownerFunding: 10 * M, owner: 'Mumtalakat (Bahrain) and CYVN Holdings (Abu Dhabi)', works: false,
    prize2025: 175 * M, constructors2025: 1, points2025: 833, staffCount: 1246,
    facilities: {
      factory: F(5, 'McLaren Technology Centre, Woking, with in-house composites and machining.'),
      design: F(5, 'The technical group under Rob Marshall and Peter Prodromou that won the 2024 and 2025 titles.'),
      windTunnel: F(5, 'New in-house tunnel at Woking, running since October 2023 after years of renting Toyota\'s in Cologne.'),
      simulator: F(5, 'New driver-in-loop simulator from the same 2023 infrastructure programme.'),
      dyno: F(3, 'Customer of Mercedes: gearbox and chassis rigs only, no power unit benches.'),
      pitCrew: F(5, 'Holds the pit stop world record, 1.80 s in Qatar 2023. Second in the 2025 pit stop award.'),
      academy: F(4, 'McLaren Driver Development Programme, relaunched in 2023 and led by Alessandro Alunni Bravi, with more than ten drivers.'),
      hospitality: F(5, 'McLaren Technology Centre client suites and the Team Hub paddock unit.'),
    },
    expectation: 2, objective: 'Fight for both titles as reigning champions.',
    est: true,
    notes: 'Double champions of 2025. Pays its way on prize money and a deep partner roster, so the owners add little cash.',
    sources: [SRC.staff, SRC.prize, SRC.forbes, SRC.pit, SRC.entry,
      'https://www.mclaren.com/racing/formula-1/2023/inside-mclarens-state-of-the-art-new-wind-tunnel/',
      'https://www.mclaren.com/racing/formula-1/2026/how-our-driver-development-programme-has-levelled-up/',
      'https://www.guinnessworldrecords.com/world-records/108666-fastest-formula-one-pit-stop'],
  },
  ferrari: {
    budget: 590 * M, cash0: 70 * M, ownerFunding: 10 * M, owner: 'Ferrari N.V.', works: true,
    prize2025: 254 * M, constructors2025: 4, points2025: 398, staffCount: 1050,
    facilities: {
      factory: F(5, 'Gestione Sportiva at Maranello: chassis, power unit and gearbox under one roof, with Fiorano next door.'),
      design: F(5, 'Technical office under Loic Serra.'),
      windTunnel: F(4, 'Maranello tunnel from 1998, refitted with a new rolling road in 2024.'),
      simulator: F(5, 'New-generation simulator building opened at Maranello in 2021.'),
      dyno: F(5, 'Full power unit and transmission test benches in house.'),
      pitCrew: F(5, 'Won the 2025 pit stop award by a wide margin.'),
      academy: F(5, 'Ferrari Driver Academy, which produced Leclerc and Bearman.'),
      hospitality: F(5, 'Maranello, Fiorano and the largest paddock hospitality programme in the sport.'),
    },
    expectation: 2, objective: 'Win races and fight for the constructors\' title.',
    est: true,
    notes: 'The best paid team in F1 thanks to its long-standing team payment. Prize money and partners cover almost all of the budget.',
    sources: [SRC.staff, SRC.prize, SRC.forbes, SRC.pit,
      'https://www.autosport.com/f1/news/ferrari-set-to-keep-bonus-payment-in-new-f1-concorde-agreement-but-now-capped/10613538/'],
  },
  redbull: {
    budget: 520 * M, cash0: 60 * M, ownerFunding: 80 * M, owner: 'Red Bull GmbH', works: true,
    prize2025: 206 * M, constructors2025: 3, points2025: 451, staffCount: 1100,
    facilities: {
      factory: F(5, 'Milton Keynes technology campus.'),
      design: F(5, 'Technical office under Pierre Wache.'),
      windTunnel: F(3, 'Still in the Bedford tunnel, a converted aircraft tunnel about 70 years old. Its replacement at Milton Keynes is still being built.'),
      simulator: F(4, 'Driver-in-loop simulator at Milton Keynes. Correlation was a stated weakness in 2024 and 2025.'),
      dyno: F(5, 'Red Bull Powertrains, built from 2021 with new test benches for the Red Bull Ford power unit.'),
      pitCrew: F(5, 'Won the pit stop award seven years running to 2024. Third in 2025.'),
      academy: F(5, 'Red Bull Junior Team, the most productive academy in F1.'),
      hospitality: F(5, 'The Energy Station paddock building and the MK-7 events centre.'),
    },
    expectation: 3, objective: 'Stay in the top three with the first Red Bull Ford power unit.',
    est: true,
    notes: 'First season as its own power unit maker, with Ford. Red Bull GmbH funds the team as marketing.',
    sources: [SRC.staff, SRC.prize, SRC.forbes, SRC.pit,
      'https://www.motorsport.com/f1/news/red-bull-reveals-when-its-long-awaited-new-f1-wind-tunnel-will-be-operational/10869820/',
      'https://www.autosport.com/f1/news/when-red-bull-expects-to-start-using-its-long-awaited-new-f1-wind-tunnel/10870214/'],
  },
  mercedes: {
    budget: 590 * M, cash0: 70 * M, ownerFunding: 10 * M, owner: 'Mercedes-Benz, INEOS and Toto Wolff, a third each', works: true,
    prize2025: 249 * M, constructors2025: 2, points2025: 469, staffCount: 1348,
    facilities: {
      factory: F(5, 'Brackley campus, part-way through a 70 million pound redevelopment.'),
      design: F(5, 'Technical office under James Allison.'),
      windTunnel: F(4, 'Brackley tunnel from 2006, upgraded in 2012. Older than McLaren\'s and Aston Martin\'s but well correlated.'),
      simulator: F(5, 'Driver-in-loop simulator at Brackley.'),
      dyno: F(5, 'Mercedes AMG High Performance Powertrains at Brixworth, the benchmark engine maker of the hybrid era.'),
      pitCrew: F(4, 'Fifth in the 2025 pit stop award, with reliable mid-two-second stops.'),
      academy: F(5, 'Junior programme that brought through Russell and Antonelli.'),
      hospitality: F(5, 'Brackley and one of the largest partner programmes in the paddock.'),
    },
    expectation: 1, objective: 'Win the constructors\' championship.',
    est: true,
    notes: 'Pre-season favourite for the new rules. Runs at a profit, so shareholder funding is small.',
    sources: [SRC.staff, SRC.prize, SRC.forbes, SRC.pit,
      'https://www.mercedesamgf1.com/news/our-future-campus-vision',
      'https://www.mercedesamgf1.com/news/introducing-our-2026-junior-driver-line-up'],
  },
  astonmartin: {
    budget: 590 * M, cash0: 70 * M, ownerFunding: 295 * M, invest: 140 * M, owner: 'Lawrence Stroll consortium', works: true,
    prize2025: 98 * M, constructors2025: 7, points2025: 89, staffCount: 996,
    facilities: {
      factory: F(5, 'AMR Technology Campus at Silverstone: three new buildings, 37,000 square metres, about 200 million pounds.'),
      design: F(4, 'Large technical group in a new building, led by Adrian Newey since March 2025.'),
      windTunnel: F(5, 'New tunnel in the campus, running since spring 2025.'),
      simulator: F(2, 'Newey said in 2025 that the simulator was not correlating and could take two years to fix.'),
      dyno: F(4, 'Works Honda partner with the Sakura benches, and now its own in-house gearbox.'),
      pitCrew: F(2, 'Joint last in the 2025 pit stop award.'),
      academy: F(2, 'Small driver academy, started in 2021.'),
      hospitality: F(4, 'New campus client areas and paddock unit.'),
    },
    expectation: 5, objective: 'Finish in the top five in the first year with Honda and Newey.',
    est: true,
    notes: 'The newest factory in F1 and a works Honda deal. In the game the owners fund the team at the level of the biggest budgets on the grid and expect a climb.',
    sources: [SRC.staff, SRC.prize, SRC.forbes, SRC.pit,
      'https://racingnews365.com/aston-martin-reduce-financial-loss-as-huge-f1-expansion-complete',
      'https://www.the-race.com/formula-1/inside-the-f1-factory-that-wooed-newey/',
      'https://www.the-race.com/formula-1/newey-exposes-key-aston-martin-weakness-that-may-take-two-years-to-fix/',
      'https://www.formula1.com/en/latest/article/exclusive-newey-on-improving-aston-martins-weak-tools-being-a-maverick-and.6nLB9FR36K357N4Gc5qMeR'],
  },
  williams: {
    budget: 340 * M, cash0: 40 * M, ownerFunding: 70 * M, owner: 'Dorilton Capital', works: false,
    prize2025: 122 * M, constructors2025: 5, points2025: 137, staffCount: 1151,
    facilities: {
      factory: F(3, 'Grove, being rebuilt by Dorilton after years of missed investment.'),
      design: F(3, 'Technical office under Pat Fry, rebuilt since 2023.'),
      windTunnel: F(4, 'Grove tunnel from 2004, good enough that rivals rented it. The older second tunnel closed in 2025.'),
      simulator: F(4, 'New driver-in-loop simulator at Grove, signed off at the end of 2025.'),
      dyno: F(2, 'New rigs and test beds are part of the Grove rebuild. Power unit and gearbox come from Mercedes.'),
      pitCrew: F(3, 'Eighth in the 2025 pit stop award.'),
      academy: F(4, 'Williams Driver Academy, which brought through Colapinto.'),
      hospitality: F(3, 'Grove conference centre and heritage collection.'),
    },
    expectation: 5, objective: 'Hold fifth place.',
    est: true,
    notes: 'Fifth in 2025, its best result since 2017. Still catching up on tools and buildings, and still loss-making.',
    sources: [SRC.staff, SRC.prize, SRC.forbes, SRC.pit,
      'https://www.gpfans.com/en/f1-news/1091139/williams-f1-financial-results-2025-companies-house-analysis/',
      'https://www.planetf1.com/news/williams-2026-record-result-investment-rebuild',
      'https://www.williamsf1.com/articles/cc0334c1-062d-4661-991b-20c68ac0b7de/james-vowles-we-know-what-it-takes',
      'https://www.straitstimes.com/sport/from-struggle-to-speed-williams-f1-aims-to-win-races-become-profitable-by-2028'],
  },
  audi: {
    budget: 420 * M, cash0: 60 * M, ownerFunding: 180 * M, owner: 'Audi AG, with the Qatar Investment Authority as minority shareholder', works: true,
    prize2025: 78 * M, constructors2025: 9, points2025: 70, staffCount: 900,
    facilities: {
      factory: F(3, 'Hinwil, with a new campus under construction in the town, plus the Bicester technical centre opened in England in 2025.'),
      design: F(3, 'Technical office under James Key, growing fast.'),
      windTunnel: F(4, 'Hinwil tunnel from 2004, modernised for Audi.'),
      simulator: F(2, 'Old Sauber simulator. Its replacement is on order but needs a new building at Hinwil.'),
      dyno: F(5, 'Audi Formula Racing at Neuburg an der Donau, with 22 test benches for the whole power unit.'),
      pitCrew: F(3, 'Sixth in the 2025 pit stop award as Sauber.'),
      academy: F(2, 'Audi Driver Development Programme, only just launched.'),
      hospitality: F(4, 'Audi brand experience and a new paddock unit.'),
    },
    expectation: 8, objective: 'Score regularly in the first year as a works team.',
    est: true,
    notes: 'The old Sauber team, bought outright by Audi. Its own power unit is brand new.',
    sources: [SRC.staff, SRC.prize, SRC.forbes, SRC.pit, SRC.academies,
      'https://www.formula1.com/en/latest/article/audi-reveals-new-formula-1-campus-plans-in-hinwil-to-help-attract-and-retain-world-class-talent.1FhTq3mnnSu3ol5Er4wXt8',
      'https://www.autosport.com/f1/news/audi-hinwil-facilities-need-expansion-to-fit-new-f1-simulator/10791449/',
      'https://www.the-race.com/formula-1/audi-reveals-plans-for-new-f1-team-base/'],
  },
  alpine: {
    budget: 300 * M, cash0: 30 * M, ownerFunding: 140 * M, owner: 'Renault Group, with a 24 percent investor group', works: false,
    prize2025: 68 * M, constructors2025: 10, points2025: 22, staffCount: 979,
    facilities: {
      factory: F(4, 'Enstone, a title-winning factory with steady upgrades.'),
      design: F(3, 'Technical office under David Sanchez.'),
      windTunnel: F(3, 'Enstone tunnel from 1998, updated since.'),
      simulator: F(4, 'Dynisma driver-in-loop simulator installed at Enstone in 2025.'),
      dyno: F(2, 'Renault ended its F1 engine at Viry-Chatillon. Now a customer of Mercedes for power unit and gearbox.'),
      pitCrew: F(3, 'Seventh in the 2025 pit stop award.'),
      academy: F(4, 'Alpine Academy, with several drivers in Formula 2.'),
      hospitality: F(3, 'Enstone and a mid-size paddock unit.'),
    },
    expectation: 7, objective: 'Get back into the midfield with Mercedes power.',
    est: true,
    notes: 'Last in 2025. Gave up its works engine for a customer deal to save money.',
    sources: [SRC.staff, SRC.prize, SRC.forbes, SRC.pit,
      'https://www.dynisma.com/news/bwt-alpine-formula-one-team-installs-dynisma-simulator-technology',
      'https://racingnews365.com/renault-agrees-sale-of-former-f1-engine-headquarters'],
  },
  haas: {
    budget: 215 * M, cash0: 20 * M, ownerFunding: 65 * M, owner: 'Gene Haas', works: false,
    prize2025: 88 * M, constructors2025: 8, points2025: 79, staffCount: 400,
    facilities: {
      factory: F(2, 'Small base at Banbury. Dallara builds the chassis in Italy.'),
      design: F(2, 'Design office at Maranello, the smallest on the grid.'),
      windTunnel: F(3, 'Rents Ferrari\'s tunnel at Maranello.'),
      simulator: F(2, 'Used Ferrari\'s simulator at Maranello. Its first own simulator, at Banbury through Toyota, is being installed.'),
      dyno: F(2, 'Buys power unit, gearbox and suspension from Ferrari.'),
      pitCrew: F(2, 'Joint last in the 2025 pit stop award.'),
      academy: F(2, 'TGR Haas Driver Development Program, run with Toyota.'),
      hospitality: F(2, 'Smallest paddock unit.'),
    },
    expectation: 8, objective: 'Finish eighth or better.',
    est: true,
    notes: 'The smallest team, built on bought-in parts. Toyota is title partner and technical partner.',
    sources: [SRC.staff, SRC.prize, SRC.forbes, SRC.pit,
      'https://www.motorsportweek.com/2026/01/19/haas-reveals-major-toyota-update-that-cuts-significant-ferrari-tie/',
      'https://www.the-race.com/formula-1/toyotas-real-intentions-for-the-haas-f1-team/'],
  },
  racingbulls: {
    budget: 300 * M, cash0: 28 * M, ownerFunding: 95 * M, owner: 'Red Bull GmbH', works: false,
    prize2025: 108 * M, constructors2025: 6, points2025: 92, staffCount: 800,
    facilities: {
      factory: F(3, 'Faenza, with about 500 staff.'),
      design: F(3, 'Technical office under Tim Goss. The aero group moved into a new building on Red Bull\'s Milton Keynes campus in January 2025.'),
      windTunnel: F(3, 'Shares Red Bull\'s Bedford tunnel.'),
      simulator: F(3, 'Simulator at Milton Keynes.'),
      dyno: F(3, 'Takes power unit, gearbox and rear suspension from Red Bull.'),
      pitCrew: F(4, 'Fourth in the 2025 pit stop award, ahead of Mercedes.'),
      academy: F(4, 'The proving ground for the Red Bull Junior Team.'),
      hospitality: F(3, 'Shares the Red Bull Energy Station.'),
    },
    expectation: 6, objective: 'Lead the midfield and bring on a rookie.',
    est: true,
    notes: 'Red Bull\'s second team. Buys as many parts from Red Bull as the rules allow.',
    sources: [SRC.staff, SRC.prize, SRC.forbes, SRC.pit,
      'https://www.motorsportweek.com/2025/01/02/racing-bulls-moves-into-game-changing-new-aero-facility-on-red-bull-campus/'],
  },
  cadillac: {
    budget: 400 * M, cash0: 60 * M, ownerFunding: 335 * M, owner: 'TWG Motorsports and General Motors', works: true,
    prize2025: 0, constructors2025: null, points2025: 0, staffCount: 600,
    facilities: {
      factory: F(2, 'Six buildings at Silverstone in use. Headquarters at Fishers, Indiana, under construction.'),
      design: F(3, 'Technical office under Nick Chester and Pat Symonds, hired from across the grid.'),
      windTunnel: F(3, 'Sole long-term use of Toyota\'s tunnel in Cologne, a flight away from the factory.'),
      simulator: F(3, 'General Motors driver-in-loop simulators at Charlotte. Its own simulator at Fishers is still to come.'),
      dyno: F(2, 'Customer of Ferrari. The General Motors power unit plant in North Carolina is under construction.'),
      pitCrew: F(2, 'New crew with no race experience together.'),
      academy: F(1, 'No junior programme yet. Colton Herta is test driver while racing in Formula 2.'),
      hospitality: F(3, 'New paddock unit and General Motors guest programme.'),
    },
    expectation: 10, objective: 'Finish races and beat one established team.',
    est: true,
    notes: 'A brand new team with no prize money from last season. The owners carry almost the whole budget.',
    sources: [SRC.staff, SRC.academies,
      'https://www.autosport.com/f1/news/how-cadillac-is-building-its-plane-while-flying-in-it-in-f1/10845456/',
      'https://au.motorsport.com/f1/news/enter-the-simulation-how-gm-tech-accelerated-cadillacs-f1-entry/10822108/',
      'https://www.the-race.com/formula-1/nine-things-weve-learned-about-cadillac-f1-teams-progress/',
      'https://www.autosport.com/f1/news/cadillac-to-run-f1-2026-operation-from-silverstone-while-us-base-under-construction/10760237/',
      'https://www.sportico.com/valuations/teams/2026/f1-team-values-ferrari-mercedes-1234958153/'],
  },
};

// ---------------------------------------------------------------------------------------------------------------------
// ENGINES
// ---------------------------------------------------------------------------------------------------------------------
// perf is on the season.js scale. power of a current supplier = TEAMS[works team].perf.power; the other three are estimates
// in line with how each unit ran in 2026.
// customerFee is per season for two cars (the FIA price cap for current suppliers). capacity is the most teams the maker
// would supply; the rules allow four without FIA approval, and two from 2030 (see RULES_FIN.future2030).
// contracts: last season of each customer deal. pu is the name used in TEAMS[].pu of season.js. brand is the id in sponsors.js.
// prospect.interest and prospect.readiness are 0..100 estimates; prospect.worksFunding is the est. yearly works contribution to a team.
export const ENGINES = [
  { id: 'mercedes', name: 'Mercedes', pu: 'Mercedes', maker: 'Mercedes AMG High Performance Powertrains', base: 'Brixworth, United Kingdom', brand: 'mercedesbenz', cc: 'DE',
    status: 'supplier', teams: ['mercedes', 'mclaren', 'williams', 'alpine'], works: 'mercedes',
    perf: { power: 97, energy: 95, reliability: 93, drivability: 94 },
    customerFee: 23800000, capacity: 4, since: 2014, est: true,
    contracts: { mclaren: 2030, williams: 2030, alpine: 2030 },
    notes: 'The benchmark power unit. Supplies four teams, the most the rules allow without FIA approval.',
    sources: [SRC.supply, SRC.aduo, SRC.v8] },
  { id: 'ferrari', name: 'Ferrari', pu: 'Ferrari', maker: 'Ferrari', base: 'Maranello, Italy', brand: 'ferrari', cc: 'IT',
    status: 'supplier', teams: ['ferrari', 'haas', 'cadillac'], works: 'ferrari',
    perf: { power: 93, energy: 92, reliability: 93, drivability: 90 },
    customerFee: 23800000, capacity: 3, since: 1950, est: true,
    contracts: { haas: 2028, cadillac: 2027 },
    notes: 'Supplies Haas, and Cadillac until the General Motors unit is ready.',
    sources: [SRC.supply, SRC.aduo] },
  { id: 'redbullford', name: 'Red Bull Ford', pu: 'Red Bull Ford', maker: 'Red Bull Ford Powertrains', base: 'Milton Keynes, United Kingdom', brand: 'ford', cc: 'US',
    status: 'supplier', teams: ['redbull', 'racingbulls'], works: 'redbull',
    perf: { power: 92, energy: 93, reliability: 90, drivability: 91 },
    customerFee: 23800000, capacity: 3, since: 2026, est: true,
    contracts: { racingbulls: 2030 },
    notes: 'Red Bull\'s first own power unit, with Ford on the electrical side. As a new maker it cannot be forced to take customers.',
    sources: [SRC.supply] },
  { id: 'honda', name: 'Honda', pu: 'Honda', maker: 'Honda Racing Corporation', base: 'Sakura, Japan', brand: 'honda', cc: 'JP',
    status: 'supplier', teams: ['astonmartin'], works: 'astonmartin',
    perf: { power: 76, energy: 78, reliability: 55, drivability: 72 },
    customerFee: 23800000, capacity: 2, since: 2026, est: true,
    contracts: {},
    notes: 'Exclusive works partner of Aston Martin. Its new unit started well behind: severe vibration, battery failures and a power deficit.',
    sources: [SRC.supply, SRC.aduo,
      'https://racingnews365.com/honda-announce-major-f1-shake-up-amid-miserable-first-aston-martin-season',
      'https://racingnews365.com/f1-boss-at-wits-end-over-chronic-reliability-issues-which-have-wrecked-season'] },
  { id: 'audi', name: 'Audi', pu: 'Audi', maker: 'Audi Formula Racing', base: 'Neuburg an der Donau, Germany', brand: 'audi', cc: 'DE',
    status: 'supplier', teams: ['audi'], works: 'audi',
    perf: { power: 86, energy: 84, reliability: 85, drivability: 80 },
    customerFee: 23800000, capacity: 2, since: 2026, est: true,
    contracts: {},
    notes: 'A new power unit maker with no customer yet. F1 would like it to take one.',
    sources: [SRC.supply, SRC.aduo, SRC.v8] },
  { id: 'gm', name: 'Cadillac', pu: 'Cadillac', maker: 'GM Performance Power Units', base: 'Concord, North Carolina, United States', brand: 'cadillac', cc: 'US',
    status: 'prospect', teams: [], works: null,
    perf: { power: 88, energy: 87, reliability: 83, drivability: 84 },
    customerFee: 23800000, capacity: 2, est: true,
    // gameYear (update 14, the user's call): the season the unit races in the game. It is the programme's original target. The real
    // dates stay in fiaApprovedFrom and targetYear.
    programme: { team: 'cadillac', fiaApprovedFrom: 2029, targetYear: 2030, originalTarget: 2028, gameYear: 2028, exclusiveUntilRaced: true,
      note: 'Approved by the FIA as a supplier from 2029. Cadillac plans the debut for 2030, with the next set of engine rules.',
      gameNote: 'In the game the unit races from 2028, the programme\'s original target.' },
    prospect: { interest: 100, readiness: 55, committed: 'cadillac',
      basis: 'General Motors and TWG formed GM Performance Power Units in 2025 to build Cadillac\'s own engine. It is building its plant near Charlotte.',
      worksFunding: 120 * M },
    notes: 'A real programme tied to the Cadillac team. Not on offer to others before it has raced.',
    sources: ['https://api.fia.com/news/fia-approves-gm-performance-power-units-official-power-unit-supplier',
      'https://www.motorsport.com/f1/news/cadillac-confirms-gm-will-introduce-its-own-f1-power-unit-a-year-later-than-initially-planned/10875798/',
      'https://grandepremio.com/en/f1/cadillac-reveals-opening-date-for-us-built-f1-engine-factory-as-gm-accelerates-2029-plans/', SRC.v8] },

  // Prospects: makers with no F1 power unit today. Ratings are what a first unit could plausibly reach, not a promise.
  // Game assumption (update 5, the user's call): every maker outside Formula 1 wants a way in, so prospect.interest is 85 to 95 for all
  // of them. What each company has really said is kept in `notes` and in docs/SOURCES-teams.md. readiness stays the honest measure of risk.
  { id: 'toyota', name: 'Toyota', pu: 'Toyota', maker: 'Toyota Gazoo Racing', base: 'Cologne, Germany', brand: 'toyota', cc: 'JP',
    status: 'prospect', teams: [], works: null,
    perf: { power: 90, energy: 91, reliability: 90, drivability: 88 },
    customerFee: 22 * M, capacity: 2, est: true,
    prospect: { interest: 92, readiness: 58, partner: 'haas',
      basis: 'Left F1 in 2009. Technical partner of Haas since 2024 and now its title partner. It has a wind tunnel in Cologne and a hybrid Le Mans programme, the closest thing outside F1 to a current power unit.',
      worksFunding: 110 * M },
    notes: 'The closest of the outsiders: already inside a team. In real life Toyota says it has no plan for an engine or a works team; the high interest is a game assumption.',
    sources: ['https://www.autosport.com/f1/news/toyota-insists-no-plan-for-f1-engine-or-works-team-return/10662083',
      'https://www.the-race.com/formula-1/toyotas-real-intentions-for-the-haas-f1-team/'] },
  { id: 'porsche', name: 'Porsche', pu: 'Porsche', maker: 'Porsche Motorsport', base: 'Weissach, Germany', brand: 'porsche', cc: 'DE',
    status: 'prospect', teams: [], works: null,
    perf: { power: 91, energy: 90, reliability: 89, drivability: 88 },
    customerFee: 22 * M, capacity: 2, est: true,
    prospect: { interest: 90, readiness: 50,
      basis: 'Agreed to buy half of Red Bull\'s F1 business for 2026, then saw the deal collapse in September 2022. Talks with other teams led nowhere. It wanted in badly enough to sign once.',
      worksFunding: 120 * M },
    notes: 'Wanted in badly enough to sign once. In real life the project was shelved and its sister brand Audi holds the group\'s place; the high interest is a game assumption.',
    sources: ['https://www.autosport.com/f1/news/porsche-puts-f1-entry-on-hold-as-mclaren-idea-also-leads-nowhere/10449483'] },
  { id: 'bmw', name: 'BMW', pu: 'BMW', maker: 'BMW M Motorsport', base: 'Munich, Germany', brand: 'bmw', cc: 'DE',
    status: 'prospect', teams: [], works: null,
    perf: { power: 89, energy: 89, reliability: 88, drivability: 86 },
    customerFee: 22 * M, capacity: 2, est: true,
    prospect: { interest: 86, readiness: 40,
      basis: 'Won races with Williams and its own BMW Sauber team, then left in 2009. Its racing today is in sportscars, with a hybrid prototype in the World Endurance Championship and IMSA.',
      worksFunding: 115 * M },
    notes: 'In real life BMW has said more than once that it is not interested and that sportscar racing suits it better; the high interest is a game assumption.',
    sources: ['https://www.motorsport.com/f1/news/bmw-explains-why-its-not-interested-in-f1-entry-wec-and-imsa-are-better-for-us/10850004/'] },
  { id: 'hyundai', name: 'Hyundai', pu: 'Hyundai', maker: 'Hyundai Motorsport', base: 'Alzenau, Germany', brand: 'hyundai', cc: 'KR',
    status: 'prospect', teams: [], works: null,
    perf: { power: 86, energy: 87, reliability: 85, drivability: 83 },
    customerFee: 21 * M, capacity: 2, est: true,
    prospect: { interest: 92, readiness: 25,
      basis: 'Never raced in F1. Its Genesis brand weighed F1 before it chose Le Mans prototypes, and its motorsport boss Cyril Abiteboul once ran the Renault F1 team. An engine of its own would start from a clean sheet.',
      worksFunding: 100 * M },
    notes: 'Years away from an engine of its own. In real life Abiteboul has played the F1 rumours down; the high interest is a game assumption.',
    sources: ['https://www.motorsport.com/wec/news/why-genesis-evaluated-f1-programme-but-chose-wec/10679437/',
      'https://www.grandprix.com/news/abiteboul-plays-down-wild-hyundai-to-f1-rumours.html'] },
  { id: 'byd', name: 'BYD', pu: 'BYD', maker: 'BYD Auto', base: 'Shenzhen, China', brand: 'byd', cc: 'CN',
    status: 'prospect', teams: [], works: null,
    perf: { power: 82, energy: 91, reliability: 80, drivability: 80 },
    customerFee: 21 * M, capacity: 1, est: true,
    prospect: { interest: 90, readiness: 10,
      basis: 'The FIA president has said that BYD told him it wants a team of its own in Formula 1. It builds its own batteries and electric motors, but has no racing engine programme.',
      worksFunding: 130 * M },
    notes: 'Money and ambition, no racing engine. In real life it has spoken of its own team, not a works partnership, and has made no formal entry; the high interest in a partnership is a game assumption.',
    sources: ['https://www.the-race.com/formula-1/byd-has-to-make-serious-offer-to-become-f1s-12th-team/',
      'https://electrek.co/2026/11/10/byd-geely-fia-talks-12th-f1-team/'] },
  { id: 'renault', name: 'Renault', pu: 'Renault', maker: 'Renault Group', base: 'Viry-Chatillon, France', brand: 'renault', cc: 'FR',
    status: 'prospect', teams: [], works: null,
    perf: { power: 88, energy: 86, reliability: 84, drivability: 85 },
    customerFee: 21 * M, capacity: 2, est: true,
    prospect: { interest: 85, readiness: 40,
      basis: 'Twelve constructors\' titles as an engine maker. Stopped its F1 engine at the end of 2025 and agreed to sell the Viry-Chatillon works to Dumarey Group. It still owns the Alpine team.',
      worksFunding: 70 * M },
    notes: 'The know-how is leaving with Viry. Kept on the list because it still owns Alpine. In real life its chief executive has ruled out a return; the high interest is a game assumption.',
    sources: ['https://www.reuters.com/sports/formula1/alpine-building-foundations-f1-success-says-renault-boss-2026-07-07/',
      'https://www.grandprix.com/news/alpine-rules-out-renault-engine-return.html',
      'https://racingnews365.com/renault-agrees-sale-of-former-f1-engine-headquarters',
      'https://newmobility.news/en/2026/10/23/belgian-dumarey-buys-renaults-f1-engine-legacy-aims-for-2029-comeback/'] },
  { id: 'lamborghini', name: 'Lamborghini', pu: 'Lamborghini', maker: 'Lamborghini Squadra Corse', base: 'Sant\'Agata Bolognese, Italy', brand: 'lamborghini', cc: 'IT',
    status: 'prospect', teams: [], works: null,
    perf: { power: 87, energy: 84, reliability: 82, drivability: 84 },
    customerFee: 21 * M, capacity: 1, est: true,
    prospect: { interest: 86, readiness: 20,
      basis: 'Supplied V12 engines to Larrousse, Lotus, Ligier and Minardi from 1989 to 1993. Part of the Volkswagen Group, whose place in F1 is held by Audi.',
      worksFunding: 60 * M },
    notes: 'A real history from 1989 to 1993. In real life its chief executive says F1 is not in its plans; the high interest is a game assumption.',
    sources: ['https://www.topgear.com/car-news/formula-one/lamborghini-isnt-interested-entering-formula-one'] },
  { id: 'rivian', name: 'Rivian', pu: 'Rivian', maker: 'Rivian Automotive', base: 'Irvine, California, United States', brand: 'rivian', cc: 'US',
    status: 'prospect', teams: [], works: null,
    perf: { power: 81, energy: 91, reliability: 78, drivability: 81 },
    customerFee: 21 * M, capacity: 1, est: true,
    prospect: { interest: 90, readiness: 12,
      basis: 'Has never built a combustion engine or raced in a circuit series. It designs its own electric drive units, battery packs and vehicle software, and holds the production truck record at Pikes Peak.',
      worksFunding: 90 * M },
    notes: 'Added in update 5 at the user\'s request. Strong on the electrical side, no engine and no racing department: the first unit is a real gamble. Rivian has said nothing about Formula 1; interest, funding and ratings are game assumptions.',
    sources: ['https://rivian.com/stories/r1t-pikes-peak-race',
      'https://www.autoweek.com/news/a44950242/rivian-dual-motor-powertrain-drive-review/',
      'https://www.volkswagen-group.com/en/press-releases/faster-leaner-more-efficient-rivian-and-volkswagen-group-announce-the-launch-of-their-joint-venture-18828',
      'https://en.wikipedia.org/wiki/Rivian'] },
];

// ---------------------------------------------------------------------------------------------------------------------
// FACILITIES
// ---------------------------------------------------------------------------------------------------------------------
// levels[n].cost is the cost to go from level n-1 to level n. mult is the suggested multiplier each effect key takes at that level
// (level 3 = 1.00, the grid average). upkeep is the yearly running cost at that level.
// capShare is the part of the build cost that counts against the cost cap (equipment depreciation in, buildings and marketing out).
// days is the build time in calendar days. Real anchors: Aston Martin's campus (about 200 million pounds, three buildings, 2021 to 2025),
// new wind tunnels at McLaren, Aston Martin and Red Bull (each two years or more), Williams' new simulator (15 to 20 million pounds).
const lv = (costs, days, upkeep, mults) => costs.map((c, i) => ({ level: i + 1, cost: c * M, days: days[i], upkeep: upkeep[i] * M, mult: Object.fromEntries(Object.entries(mults).map(([k, arr]) => [k, arr[i]])) }));
const P = [0.94, 0.97, 1.0, 1.03, 1.06];   // primary effect by level
const S = [0.97, 0.985, 1.0, 1.015, 1.03]; // secondary effect by level

export const FACILITIES = [
  { id: 'factory', name: 'Factory', blurb: 'Composites, machining and assembly. Decides how fast designs become parts and how well they are built.',
    effects: ['buildSpeed', 'reliability'], capShare: 0.15, est: true,
    levels: lv([18, 22, 32, 45, 60], [150, 180, 270, 365, 540], [4, 6, 9, 12, 16], { buildSpeed: P, reliability: S }) },
  { id: 'design', name: 'Design office', blurb: 'Engineers, CAD seats and computing. Sets how quickly new parts are designed.',
    effects: ['designSpeed', 'aeroGain'], capShare: 0.2, est: true,
    levels: lv([8, 10, 15, 22, 32], [60, 90, 120, 180, 240], [3, 4, 6, 8, 11], { designSpeed: P, aeroGain: S }) },
  { id: 'windTunnel', name: 'Wind tunnel', blurb: 'Where aero gains are found. A better tunnel finds more per run and agrees better with the track.',
    effects: ['aeroGain', 'correlation'], capShare: 0.2, est: true,
    levels: lv([15, 18, 28, 42, 65], [150, 180, 270, 365, 600], [3, 4, 6, 8, 10], { aeroGain: P, correlation: P }) },
  { id: 'simulator', name: 'Simulator', blurb: 'Driver-in-loop simulator. Better set-ups on Friday, and upgrades that work first time.',
    effects: ['setup', 'correlation', 'driverDev'], capShare: 0.2, est: true,
    levels: lv([6, 8, 12, 18, 26], [60, 90, 150, 210, 300], [1.5, 2, 3, 4, 5.5], { setup: P, correlation: S, driverDev: S }) },
  { id: 'dyno', name: 'Dyno and test rigs', blurb: 'Gearbox, suspension and power unit rigs. Finds failures before the track does.',
    effects: ['reliability', 'buildSpeed'], capShare: 0.2, est: true,
    levels: lv([9, 12, 18, 28, 40], [90, 120, 180, 240, 330], [2, 3, 4.5, 6, 8], { reliability: P, buildSpeed: S }) },
  { id: 'pitCrew', name: 'Pit crew training', blurb: 'Pit stop rig, gym and coaching for the crew. Faster stops, fewer mistakes.',
    effects: ['pitStop'], capShare: 0.2, est: true,
    levels: lv([2, 3, 5, 8, 12], [30, 45, 60, 90, 120], [0.5, 0.8, 1.2, 1.8, 2.5], { pitStop: P }) },
  { id: 'academy', name: 'Driver academy', blurb: 'Scouts, coaches and junior seats. Finds talent earlier and develops it faster.',
    effects: ['driverDev', 'scouting'], capShare: 0, est: true,
    levels: lv([4, 6, 10, 15, 22], [45, 60, 90, 120, 180], [2, 4, 7, 11, 16], { driverDev: P, scouting: P }) },
  { id: 'hospitality', name: 'Hospitality', blurb: 'Paddock unit, factory client suites and the partner programme. Makes the team easier to sell.',
    effects: ['sponsorAppeal'], capShare: 0, est: true,
    levels: lv([6, 8, 14, 22, 35], [60, 90, 120, 180, 240], [2, 3, 5, 8, 12], { sponsorAppeal: P }) },
];

export const FACILITY_IDS = FACILITIES.map(f => f.id);
export const FACILITY_EFFECT_KEYS = ['designSpeed', 'buildSpeed', 'aeroGain', 'correlation', 'pitStop', 'setup', 'driverDev', 'scouting', 'sponsorAppeal', 'reliability'];

// ---------------------------------------------------------------------------------------------------------------------
// Helpers (pure)
// ---------------------------------------------------------------------------------------------------------------------
export const engineById = Object.fromEntries(ENGINES.map(e => [e.id, e]));
export const facilityById = Object.fromEntries(FACILITIES.map(f => [f.id, f]));
const ENGINE_BY_PU = Object.fromEntries(ENGINES.map(e => [e.pu, e.id]));

// TEAMS[].pu name from season.js -> engine id
export function engineIdForPu(puName) { return ENGINE_BY_PU[puName] || null; }

// Plain level map for a team: { factory: 5, design: 5, ... }
export function facilityLevels(teamId) {
  const f = TEAM_PROFILE[teamId] && TEAM_PROFILE[teamId].facilities;
  return f ? Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.level])) : null;
}

// Aero testing allowance per period for a constructors' position (1..11). newTeam forces the new-entrant coefficient.
export function atrAllowance(pos, newTeam = false) {
  const a = RULES_FIN.atr;
  const pct = newTeam ? a.newTeamPct : (a.pct[Math.max(1, Math.min(11, Math.round(pos)))] || a.newTeamPct);
  const k = pct / 100, b = a.baseline;
  return { pct, runs: Math.round(b.runs * k), windOnHours: Math.round(b.windOnHours * k), occupancyHours: Math.round(b.occupancyHours * k), cfdItems: Math.round(b.cfdItems * k), cfdMAUh: Math.round(b.cfdMAUh * k * 10) / 10 };
}

// Estimated performance prize money for a finishing position. season = the season in which it is PAID. teams = number of teams classified.
export function prizeForPosition(pos, season = 2027, teams = 11) {
  const p = RULES_FIN.prize;
  const share = teams >= 11 ? p.share11 : p.share10;
  const first = 2026, base = p.pool[first];
  const pool = p.pool[season] || Math.round(base * Math.pow(1 + p.poolGrowth, Math.max(0, season - first)));
  const s = share[Math.max(1, Math.min(share.length, pos)) - 1];
  return Math.round(pool * s / 100 / 1e5) * 1e5;
}

// Position money plus the fixed historic columns for that team.
export function prizeForTeam(teamId, pos, season = 2027, teams = 11) {
  const p = RULES_FIN.prize;
  return prizeForPosition(pos, season, teams) + (p.historic[teamId] || 0) + (p.heritage[teamId] || 0);
}

// FIA entry fee for next season from this season's constructors' points.
export function entryFeeFor(points, champion = false, yearsOn = 0) {
  const e = RULES_FIN.entryFee, k = Math.pow(1 + e.indexation, yearsOn);
  return Math.round((e.base + points * (champion ? e.perPointChampion : e.perPoint)) * k);
}
