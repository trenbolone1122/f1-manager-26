// Real pit-strategy data per circuit, for the strategy screen, the in-race pit wall and the AI.
// Every entry is taken from the sources listed with it (and in docs/STRATEGY_SOURCES.md). Anything that was not
// published is marked estimated: true, and nothing else is made up.
//
// Conventions
//   laps       the real race distance the lap numbers below refer to
//   compounds  the Pirelli nomination: which C-number was the Hard, Medium and Soft (the game's H, M, S)
//   plans      strategies Pirelli predicted or the field ran. seq = compounds in order, windows = one [first, last]
//              real lap range per stop, basis = 'pirelli' (pre-race prediction), 'race' (laps actually used in the race)
//              or 'briefing' (pre-race expectation published by f1-strategy.com from Pirelli and F1.com material)
//              or 'rule' (laps that follow from a stint-length limit, for a race that has not been run yet)
//   races      what happened: winner, compounds, the laps of the stops that counted
//   pitLoss    seconds lost by a stop under green, and under a neutralisation where it was measured
//   undercut   weak / medium / strong, with the stated reason
//   safetyCar  low / medium / high likelihood
//   maxStint   a special rule: no set may run longer than this many laps
// The 2026 season is used wherever the race has been run; 2025 is the reference for the others and for context.

const P = 'https://press.pirelli.com/';
const FS = 'https://f1-strategy.com/aftermath/2026-';
const NOM = {
  first3: P + 'complete-f1-tyre-range-for-the-first-three-grands-prix-of-2026/',
  miaCan: P + 'the-softest-trio-for-the-challenges-of-miami-and-montreal/',
  monBcn: P + 'the-tyre-compound-selections-for-monte-carlo-and-barcelona/',
  autGbr: P + 'the-full-pirelli-range-for-spielberg-and-silverstone',
  belHun: P + 'the-compounds-selected-for-belgium-and-hungary/',
  nedItaEsp: P + 'tyre-compounds-selected-for-zandvoort-monza-and-madrid/',
  azeSepSin: P + 'tyre-compound-selections-for-baku-sepang-and-singapore/',
  usaMexSao: P + 'the-compound-selection-for-austin-mexico-city-and-so-paulo/',
  final3: P + 'tyre-compounds-selected-for-the-final-three-races-of-the-season/',
  range: P + 'the-range-of-compounds-for-the-2026-season-has-been-set/',
};

export const STRATEGY_DATA = {
  'albert-park': {
    gp: 'Australian Grand Prix', laps: 58, year: 2026,
    compounds: { H: 'C3', M: 'C4', S: 'C5' },
    pitLoss: { green: 23.3, neutral: 17.0, neutralKind: 'VSC' },
    undercut: { level: 'medium', estimated: true, note: 'Track position counts: a car needed about 1.3 s a lap in hand to pass in 2026.' },
    safetyCar: { level: 'high', note: 'A Safety Car in three races out of four. Four Virtual Safety Car periods in 2026.' },
    tyres: 'Very smooth street surface that asks little of the tyres. Wear matters more than heat, and the front left grained a little in 2026.',
    summary: 'Low degradation makes one stop the quick way. In 2026 the Hard ran 46 laps and nine drivers stopped once, seven twice.',
    plans: [
      { seq: ['M', 'H'], windows: [[20, 26]], basis: 'pirelli', why: 'Pirelli\'s quickest plan. George Russell won on Medium then Hard in 2026.' },
      { seq: ['S', 'H'], windows: [[15, 21]], basis: 'pirelli', why: 'More grip off the line, then an early stop and a long Hard stint.' },
      { seq: ['M', 'H', 'M'], windows: [[14, 20], [38, 44]], basis: 'pirelli', estimated: true, why: 'The attacking two-stop. Lando Norris and six others stopped twice in 2026.' },
    ],
    races: [
      { year: 2026, dry: true, winner: 'George Russell', seq: ['M', 'H'], stops: [12], note: 'Stopped under the lap 12 Virtual Safety Car and ran 46 laps on the Hard. Leclerc stopped on lap 25, Hamilton on lap 28. Nine one-stoppers, seven two-stoppers, two three-stoppers.' },
      { year: 2025, dry: false, winner: 'Lando Norris', note: 'Wet race run mostly on Intermediates.' },
    ],
    sources: [FS + 'australian-gp.html', P + 'russell-wins-the-australian-gp-after-a-spectacular-opening-phase/', P + 'melbourne-writes-the-first-chapter-of-the-new-f1-season/', NOM.first3],
  },
  'shanghai': {
    gp: 'Chinese Grand Prix', laps: 56, year: 2026,
    compounds: { H: 'C2', M: 'C3', S: 'C4' },
    pitLoss: { green: 23.7, neutral: 13.4, neutralKind: 'Safety Car' },
    undercut: { level: 'medium', estimated: true, note: 'The Medium grains, so fresh Hards are quick straight away.' },
    safetyCar: { level: 'medium', estimated: true, note: 'A Safety Car on laps 10 to 13 moved the whole one-stop window forward in 2026.' },
    tyres: 'Demanding layout on smooth 2024 asphalt. The Medium grained at about 0.09 s a lap, the Hard did not degrade.',
    summary: 'A one-stop race with a long final stint on the Hard. Ten drivers ran more than 45 laps on one set in 2026.',
    plans: [
      { seq: ['M', 'H'], windows: [[17, 23]], basis: 'pirelli', why: 'Pirelli\'s quickest plan. The whole top seven ran Medium then Hard in 2026.' },
      { seq: ['S', 'H'], windows: [[15, 21]], basis: 'pirelli', why: 'Soft for the start, then an earlier stop for the Hard.' },
    ],
    races: [
      { year: 2026, dry: true, winner: 'Kimi Antonelli', seq: ['M', 'H'], stops: [10], note: 'Stopped under the lap 10 Safety Car and ran 46 laps on the Hard.' },
      { year: 2025, dry: true, winner: 'Oscar Piastri', seq: ['M', 'H'], note: 'One stop for most. The podium finishers stopped on laps 14 and 15.' },
    ],
    sprint: { laps: 19, start: 'M', alt: 'S', note: 'Pirelli named the Medium the most likely Sprint tyre here in 2025, and every driver started on it.' },
    sources: [FS + 'chinese-gp.html', P + 'kimi-antonelli-claims-his-first-grand-prix-victory/', P + 'the-first-sprint-of-the-season-in-shanghai/', P + 'tagfeed/en/tags/2025__chinese__grand__prix', NOM.first3],
  },
  'suzuka': {
    gp: 'Japanese Grand Prix', laps: 53, year: 2026,
    compounds: { H: 'C1', M: 'C2', S: 'C3' },
    pitLoss: { green: 23.8 },
    undercut: { level: 'strong', note: 'Overtaking is hard, so stopping first gains places: Piastri undercut Russell in 2026.' },
    safetyCar: { level: 'medium', note: 'F1 quoted about a 50 percent Safety Car chance and 33 percent for a Virtual Safety Car.' },
    tyres: 'One of the toughest circuits for tyres, with the hardest trio. In 2026 the Hard showed almost no degradation.',
    summary: 'High loads but durable tyres: one stop, Medium to Hard, around lap 20. Nearly the whole field did it in 2025 and 2026.',
    plans: [
      { seq: ['M', 'H'], windows: [[15, 21]], basis: 'pirelli', why: 'Pirelli\'s quickest plan. 21 of 22 cars started on Medium in 2026.' },
      { seq: ['S', 'H'], windows: [[13, 19]], basis: 'pirelli', why: 'Almost as quick on paper, with a better launch.' },
      { seq: ['M', 'S'], windows: [[31, 35]], basis: 'race', estimated: true, why: 'A long first stint, then Softs. Sainz and Lawson ran Mediums to lap 33 in 2025.' },
    ],
    races: [
      { year: 2026, dry: true, winner: 'Kimi Antonelli', seq: ['M', 'H'], stops: [22], note: 'Stopped under the lap 22 Safety Car. Norris, Leclerc and Piastri had stopped on laps 16 to 18.' },
      { year: 2025, dry: true, winner: 'Max Verstappen', seq: ['M', 'H'], note: 'The podium finishers all changed Medium for Hard around lap 20.' },
    ],
    sources: [FS + 'japanese-gp.html', P + 'second-consecutive-grand-prix-victory-for-antonelli/', P + 'the-suzuka-challenge-with-the-hardest-trio-in-the-range/', P + 'tagfeed/en/tags/2025__japanese__grand__prix', NOM.first3],
  },
  'miami': {
    gp: 'Miami Grand Prix', laps: 57, year: 2026,
    compounds: { H: 'C3', M: 'C4', S: 'C5' },
    pitLoss: { green: 19.6, neutral: 7.8, neutralKind: 'Safety Car' },
    undercut: { level: 'strong', note: 'Antonelli stopped a lap before Norris in 2026 and passed him on his out-lap.' },
    safetyCar: { level: 'medium', estimated: true, note: 'Safety Car on laps 6 to 11 in 2026, a Virtual Safety Car in 2025.' },
    tyres: 'Smooth asphalt and heat: low, mainly thermal degradation. Verstappen ran 51 laps on one set of Hards in 2026.',
    summary: 'One stop is quickest and two stops cost about 10 seconds. The stop comes just before half distance.',
    plans: [
      { seq: ['M', 'H'], windows: [[22, 28]], basis: 'pirelli', why: 'Pirelli\'s quickest plan. Kimi Antonelli won with a stop on lap 26.' },
      { seq: ['S', 'H'], windows: [[16, 22]], basis: 'pirelli', why: 'A valid alternative: Soft start and an earlier stop.' },
      { seq: ['M', 'S'], windows: [[32, 38]], basis: 'pirelli', why: 'A long first stint, then Softs for the run to the flag.' },
    ],
    races: [
      { year: 2026, dry: true, winner: 'Kimi Antonelli', seq: ['M', 'H'], stops: [26], note: 'Norris stopped on lap 27 and Piastri on lap 28. Almost every strategy was a one-stop.' },
      { year: 2025, dry: true, note: 'A straightforward one-stop on Medium and Hard with the stop around half distance.' },
    ],
    sprint: { laps: 19, start: 'M', alt: 'S', note: 'Most of the field ran the 2026 Sprint on Mediums.' },
    sources: [FS + 'miami-gp.html', P + 'antonelli-wins-again-in-miami-three-consecutive-victories-for-the-italian/', P + 'tagfeed/en/tags/2026__miami__grand__prix', P + 'tagfeed/en/tags/2025__miami__grand__prix', NOM.miaCan],
  },
  'montreal': {
    gp: 'Canadian Grand Prix', laps: 70, year: 2026,
    compounds: { H: 'C3', M: 'C4', S: 'C5' },
    pitLoss: { green: 20.5, neutral: 10.2, neutralKind: 'VSC' },
    undercut: { level: 'medium', estimated: true, note: 'Passing is possible here, so stop timing matters less than at most circuits.' },
    safetyCar: { level: 'high', estimated: true, note: 'Two Virtual Safety Cars in 2026, a late Safety Car in 2025.' },
    tyres: 'Smooth, low-abrasion surface with heavy braking. In the cold 2026 race no compound degraded and the Hard was the slowest tyre.',
    summary: 'Pirelli expected one stop, Medium to Hard. The 2026 winner instead ran the Soft for 31 laps and changed under a Virtual Safety Car.',
    plans: [
      { seq: ['M', 'H'], windows: [[21, 27]], basis: 'pirelli', why: 'Pirelli\'s quickest plan before the 2026 race.' },
      { seq: ['S', 'M'], windows: [[28, 33]], basis: 'race', estimated: true, why: 'What won in 2026: Kimi Antonelli ran 31 laps on the Soft, then Mediums.' },
      { seq: ['S', 'H'], windows: [[17, 23]], basis: 'pirelli', why: 'Soft for the start, then the Hard to the flag.' },
      { seq: ['H', 'M'], windows: [[38, 44]], basis: 'pirelli', why: 'A late stop that gambles on a Safety Car.' },
    ],
    races: [
      { year: 2026, dry: true, winner: 'Kimi Antonelli', seq: ['S', 'M'], stops: [31], note: 'Damp at the start. The first four finishers all started on Softs and stopped under the lap 31 Virtual Safety Car.' },
      { year: 2025, dry: true, winner: 'George Russell', note: 'Two stops on Medium and Hard were quickest, with the softer 2025 range.' },
    ],
    sprint: { laps: 23, start: 'S', alt: 'M', note: 'Pirelli tipped the Soft for the 2026 Sprint because it warms up best.' },
    sources: [FS + 'canadian-gp.html', P + 'antonelli-wins-the-canadian-grand-prix-hamilton-and-verstappen-on-the-podium/', P + 'the-first-sprint-in-montreal/', P + 'russell-wins-in-montreal-as-mercedes-rule-the-roost/', NOM.miaCan],
  },
  'monaco': {
    gp: 'Monaco Grand Prix', laps: 78, year: 2026,
    compounds: { H: 'C3', M: 'C4', S: 'C5' },
    pitLoss: { green: 22.5, neutral: 9.0, neutralKind: 'Safety Car' },
    undercut: { level: 'medium', note: 'Nobody passed on track in the first 57 laps of 2026. Places changed only through stop losses and out-lap pace.' },
    safetyCar: { level: 'high', estimated: true, note: 'A late Safety Car and a red flag in 2026.' },
    tyres: 'Very smooth, the lowest speeds of the year, traction loads only. Degradation is low.',
    summary: 'Track position is everything. One stop, run long, and never give up a place in the pits.',
    plans: [
      { seq: ['M', 'H'], windows: [[33, 39]], basis: 'pirelli', why: 'Kimi Antonelli won from the lead with a stop on lap 37. Almost everyone started on Medium.' },
      { seq: ['S', 'H'], windows: [[29, 35]], basis: 'pirelli', why: 'Soft for the start and the run to the first corner, then the Hard.' },
      { seq: ['S', 'M'], windows: [[31, 37]], basis: 'pirelli', why: 'The softer pairing. Alonso ran 55 laps on one set of Softs in 2026.' },
    ],
    races: [
      { year: 2026, dry: true, winner: 'Kimi Antonelli', seq: ['M', 'H'], stops: [37], note: 'Hamilton stopped on lap 28, Russell on lap 31. The leaders took Softs under the late Safety Car and red flag.' },
      { year: 2025, dry: true, winner: 'Lando Norris', seq: ['M', 'H', 'H'], note: 'A one-off rule made at least two stops mandatory.' },
    ],
    sources: [FS + 'monaco-gp.html', P + 'kimi-antonelli-wins-the-monaco-grand-prix/', P + 'tagfeed/en/tags/2026__monaco__grand__prix', P + 'tagfeed/en/tags/2025__monaco__grand__prix', NOM.monBcn],
  },
  'barcelona': {
    gp: 'Barcelona-Catalunya Grand Prix', laps: 66, year: 2026,
    compounds: { H: 'C2', M: 'C3', S: 'C4' },
    pitLoss: { green: 23.0, neutral: 11.5, neutralKind: 'VSC' },
    undercut: { level: 'strong', note: 'High degradation makes fresh tyres worth seconds. Pirelli calls the undercut particularly powerful here.' },
    safetyCar: { level: 'low', estimated: true, note: 'Two Virtual Safety Cars in 2026, one of them handed Hamilton a cheap third stop.' },
    tyres: 'Long fast corners and heat: high thermal degradation, about 0.21 s a lap on the Soft and 0.11 on the Hard in 2026.',
    summary: 'A two-stop race at least. In 2026 the Hard lasted about 33 laps, the Medium 28 and the Soft 23.',
    plans: [
      { seq: ['M', 'H', 'H'], windows: [[12, 16], [35, 39]], basis: 'race', why: 'The main line in 2026. Russell and Norris finished second and third on it.' },
      { seq: ['M', 'H', 'M'], windows: [[12, 16], [35, 39]], basis: 'race', why: 'The same two stops with a Medium for the final stint.' },
      { seq: ['S', 'M', 'H'], windows: [[10, 14], [32, 37]], basis: 'pirelli', estimated: true, why: 'Pirelli\'s alternative: Soft for the start, then Medium and Hard.' },
      { seq: ['S', 'H', 'M', 'H'], windows: [[10, 12], [26, 28], [40, 42]], basis: 'race', why: 'The three-stop that won in 2026: Lewis Hamilton stopped on laps 11, 27 and 41.' },
    ],
    races: [
      { year: 2026, dry: true, winner: 'Lewis Hamilton', seq: ['S', 'H', 'M', 'H'], stops: [11, 27, 41], note: 'The third stop came under a Virtual Safety Car. Russell stopped on laps 12 and 36, Norris on 13 and 35.' },
      { year: 2025, dry: true, winner: 'Oscar Piastri', seq: ['S', 'M', 'S'], note: 'Soft, Medium, Soft was quickest on paper with stops around laps 12 and 40. A late Safety Car added a stop for most.' },
    ],
    sources: [FS + 'barcelona-gp.html', 'https://www.formula1.com/en/results/2026/races/1287/spain/pit-stop-summary', P + 'tyre-strategy-delivers-hamiltons-first-win-in-red-0', P + 'and-thats-four-for-piastri/', P + 'tagfeed/en/tags/2025__spanish__grand__prix', NOM.monBcn],
  },
  'red-bull-ring': {
    gp: 'Austrian Grand Prix', laps: 71, year: 2026,
    compounds: { H: 'C3', M: 'C4', S: 'C5' },
    pitLoss: { green: 20.0, estimated: true },
    undercut: { level: 'strong', note: 'Pirelli: the undercut worked in 2026 and the overcut did not. Verstappen gained about six seconds stopping first.' },
    safetyCar: { level: 'medium', estimated: true, note: 'Two short Virtual Safety Cars in 2026.' },
    tyres: 'Rough old asphalt and traction zones: the degradation is thermal, about 0.08 s a lap in the 2026 heat.',
    summary: 'Two stops. In the 2026 heat a one-stop was out of the question: 16 drivers stopped twice and three stopped three times.',
    plans: [
      { seq: ['M', 'H', 'H'], windows: [[18, 24], [41, 45]], basis: 'race', estimated: true, why: 'The first four finishers in 2026 all ran Medium, Hard, Hard.' },
      { seq: ['M', 'H', 'M'], windows: [[18, 24], [41, 45]], basis: 'pirelli', estimated: true, why: 'Pirelli\'s other two-stop. The 2025 podium finished on Mediums.' },
    ],
    races: [
      { year: 2026, dry: true, winner: 'George Russell', seq: ['M', 'H', 'H'], stops: [19, 43], note: 'Verstappen stopped on lap 18, Piastri on 19, Norris on 21, Antonelli on 24. Twenty of 22 started on Mediums.' },
      { year: 2025, dry: true, seq: ['M', 'H', 'M'], note: 'Two stops were quickest. A one-stop was about seven seconds slower on paper.' },
    ],
    sources: [FS + 'austrian-gp.html', P + 'george-russell-wins-in-austria-as-verstappen-celebrates-second-place-at-the-red-bull-ring/', P + 'red-bull-at-home-the-spielberg-weekend/', P + 'tagfeed/en/tags/2025__austrian__grand__prix', NOM.autGbr],
  },
  'silverstone': {
    gp: 'British Grand Prix', laps: 52, year: 2026,
    compounds: { H: 'C1', M: 'C2', S: 'C3' },
    pitLoss: { green: 20.0 },
    undercut: { level: 'weak', note: 'The Medium degraded less than the Hard in 2026, so staying out paid. Verstappen\'s lap 17 undercut cost him time.' },
    safetyCar: { level: 'medium', estimated: true, note: 'Two Virtual Safety Cars and a late Safety Car in 2026.' },
    tyres: 'High-speed loads above 5 g, hardest on the front left. Low roughness and low degradation in 2026.',
    summary: 'One stop, Medium to Hard, close to half distance. Analysis of 2026 put the ideal stop even later, near lap 33.',
    plans: [
      { seq: ['M', 'H'], windows: [[24, 30]], basis: 'pirelli', why: 'Pirelli\'s quickest plan. Charles Leclerc won with a stop on lap 25.' },
      { seq: ['M', 'S'], windows: [[29, 35]], basis: 'pirelli', why: 'A long Medium stint, then Softs. Antonelli ran 35 laps on his Mediums.' },
      { seq: ['S', 'H'], windows: [[16, 22]], basis: 'pirelli', estimated: true, why: 'Pirelli listed Soft then Hard as an alternative without a window.' },
    ],
    races: [
      { year: 2026, dry: true, winner: 'Charles Leclerc', seq: ['M', 'H'], stops: [25], note: 'The entire grid started on Mediums. A Safety Car on lap 48 gave the leaders a second stop for Softs.' },
      { year: 2025, dry: false, note: 'Wet and changeable, run mostly on Intermediates.' },
    ],
    sprint: { laps: 17, start: 'M', alt: 'S', note: 'The 2026 Sprint was run on Mediums by all but three drivers.' },
    sources: [FS + 'british-gp.html', P + 'leclerc-paints-silverstone-red/', P + 'tagfeed/en/tags/2026__british__grand__prix', P + 'tagfeed/en/tags/2025__british__grand__prix', NOM.autGbr],
  },
  'spa': {
    gp: 'Belgian Grand Prix', laps: 44, year: 2026,
    compounds: { H: 'C2', M: 'C3', S: 'C4' },
    pitLoss: { green: 22.8, neutral: 16.0, neutralKind: 'VSC' },
    undercut: { level: 'medium', note: 'Passing is possible, so the undercut matters less. Red Bull tried it on lap 17 in 2026 and a Virtual Safety Car a lap later undid it.' },
    safetyCar: { level: 'medium', estimated: true, note: 'A Safety Car at the start and two Virtual Safety Cars in 2026.' },
    tyres: 'High loads on a surface relaid two years ago. Abrasion at the front, heat at the rear, and less of both on a cool day.',
    summary: 'One stop. Two stops were eight to ten seconds slower on paper in 2026.',
    plans: [
      { seq: ['M', 'H'], windows: [[17, 23]], basis: 'pirelli', why: 'Pirelli\'s quickest plan. The whole 2026 podium started on Mediums.' },
      { seq: ['S', 'H'], windows: [[14, 20]], basis: 'pirelli', why: 'Start on a new Soft and stop a few laps sooner.' },
      { seq: ['S', 'H', 'M'], windows: [[10, 13], [26, 30]], basis: 'pirelli', estimated: true, why: 'Pirelli\'s two-stop, eight to ten seconds slower on paper.' },
    ],
    races: [
      { year: 2026, dry: true, winner: 'Kimi Antonelli', seq: ['M', 'H'], stops: [18], note: 'Stopped under the lap 18 Virtual Safety Car. Pirelli lists Hard for his second stint, f1-strategy.com lists Soft. Ferrari waited for the lap 20 Virtual Safety Car.' },
      { year: 2025, dry: false, winner: 'Oscar Piastri', note: 'Wet start on Intermediates, then one set of Mediums from lap 11 to the flag.' },
    ],
    sources: [FS + 'belgian-gp.html', P + 'antonelli-wins-at-the-legendary-spa-francorchamps-circuit/', P + 'tagfeed/en/tags/2026__belgian__grand__prix', P + 'mclaren-one-two-in-the-belgian-grand-prix/', NOM.belHun],
  },
  'hungaroring': {
    gp: 'Hungarian Grand Prix', laps: 70, year: 2026,
    compounds: { H: 'C3', M: 'C4', S: 'C5' },
    pitLoss: { green: 22.7 },
    undercut: { level: 'weak', note: 'The overcut decided 2026: Norris stayed out six laps longer than Piastri in clean air and came out ahead.' },
    safetyCar: { level: 'low', estimated: true, note: 'One Virtual Safety Car in 2026.' },
    tyres: 'Low grip and summer heat: thermal degradation at the rear. In 2026 the Hard was the worst tyre and the Soft the best.',
    summary: 'One stop and two stops are equal on paper. Twelve drivers stopped twice in 2026 and only two made a one-stop work.',
    plans: [
      { seq: ['M', 'H', 'H'], windows: [[16, 22], [40, 46]], basis: 'pirelli', why: 'Pirelli\'s two-stop. Lando Norris won from it in 2026 with stops on laps 17 and 39.' },
      { seq: ['M', 'H'], windows: [[26, 32]], basis: 'pirelli', why: 'Pirelli\'s one-stop, level with two stops on paper. Norris won this way in 2025.' },
      { seq: ['M', 'H', 'S'], windows: [[16, 22], [38, 43]], basis: 'pirelli', estimated: true, why: 'Softs to finish, about ten seconds slower on paper. Verstappen ran his final 29 laps on them in 2026.' },
    ],
    races: [
      { year: 2026, dry: true, winner: 'Lando Norris', seq: ['M', 'H', 'H', 'S'], stops: [17, 39, 55], note: 'The third stop, for Softs, came under a Virtual Safety Car. Twelve two-stoppers, five three-stoppers, two one-stoppers.' },
      { year: 2025, dry: true, winner: 'Lando Norris', seq: ['M', 'H'], note: 'Norris won on one stop. Half the grid stopped once and the rest twice.' },
    ],
    sources: [FS + 'hungarian-gp.html', P + 'norris-wins-in-hungary-with-a-late-charge-on-softs/', P + 'tagfeed/en/tags/2026__hungarian__grand__prix', P + '200-up-for-mclaren-in-budapest/', NOM.belHun],
  },
  'zandvoort': {
    gp: 'Dutch Grand Prix', laps: 72, year: 2026,
    compounds: { H: 'C2', M: 'C3', S: 'C4' },
    pitLoss: { green: 20.0, estimated: true },
    undercut: { level: 'medium', estimated: true, note: 'Hard to overtake: about 1.1 s a lap is needed to pass, so track position is valuable.' },
    safetyCar: { level: 'medium', estimated: true, note: 'A red flag on lap 2 and a late Virtual Safety Car in 2026. Late Safety Cars in 2025.' },
    tyres: 'Short lap, banked corners, low grip and sand. In 2026 rain before the start left the track slippery and the Medium wore twice as fast as in 2025.',
    summary: 'On paper a one-stop, Medium to Hard. In 2026 the wear forced more: sixty pit stops and about ten different strategies.',
    plans: [
      { seq: ['M', 'H'], windows: [[27, 33]], basis: 'pirelli', why: 'Pirelli\'s quickest plan before the 2026 race.' },
      { seq: ['M', 'H', 'H'], windows: [[19, 23], [40, 47]], basis: 'race', why: 'What the 2026 leaders ran: Norris and Antonelli took Hards on lap 21 and stopped again.' },
      { seq: ['S', 'H'], windows: [[22, 28]], basis: 'pirelli', estimated: true, why: 'About a second slower on paper. Hamilton stretched his Softs to lap 25.' },
    ],
    races: [
      { year: 2026, dry: true, winner: 'Lando Norris', seq: ['M', 'S', 'H', 'H'], stops: [2, 21, 47], note: 'The first change was free under the lap 2 red flag. Antonelli stopped on laps 21 and 40.' },
      { year: 2025, dry: true, winner: 'Oscar Piastri', note: 'Fourteen started on Mediums. Late Safety Cars gave almost everyone a second stop.' },
    ],
    sprint: { laps: 24, start: 'M', alt: 'S', note: 'Pirelli expected both softer compounds to work in the first Zandvoort Sprint.' },
    sources: [FS + 'dutch-gp.html', P + 'sixty-pit-stops-in-norriss-winning-farewell-at-zandvoort/', P + 'in-the-netherlands-with-the-sprint-format/', NOM.nedItaEsp],
  },
  'monza': {
    gp: 'Italian Grand Prix', laps: 53, year: 2026,
    compounds: { H: 'C3', M: 'C4', S: 'C5' },
    pitLoss: { green: 23.0, estimated: true },
    undercut: { level: 'weak', estimated: true, note: 'Degradation is low and passing is easy with a tow, so stopping first gains little.' },
    safetyCar: { level: 'medium', estimated: true, note: 'A red flag on lap 3 and a Virtual Safety Car on lap 28 in 2026.' },
    tyres: 'Long straights, light loads, smooth 2024 asphalt. Rear overheating is the only concern.',
    summary: 'Very little wear, so one stop. Seven drivers ran 50 laps on one set of Hards in 2026.',
    plans: [
      { seq: ['M', 'H'], windows: [[24, 30]], basis: 'pirelli', why: 'Pirelli\'s quickest plan. Max Verstappen won this way in 2025.' },
      { seq: ['M', 'S'], windows: [[30, 36]], basis: 'pirelli', why: 'About two seconds slower: a long Medium stint, then Softs.' },
      { seq: ['S', 'H'], windows: [[19, 25]], basis: 'pirelli', why: 'Pirelli rated the Soft raceable: start on it, then Hards to the flag.' },
    ],
    races: [
      { year: 2026, dry: true, winner: 'Kimi Antonelli', seq: ['H', 'M', 'M'], stops: [3, 28], note: 'From 19th. Changed to Mediums under the lap 3 red flag and again under the Virtual Safety Car on lap 28 (lap 29 in Pirelli\'s report).' },
      { year: 2025, dry: true, winner: 'Max Verstappen', seq: ['M', 'H'], note: 'Most started on Mediums and stopped once.' },
    ],
    sources: [FS + 'italian-gp.html', P + 'italian-triumph-for-kimi-in-the-pirelli-grand-prix-at-monza/', P + 'pirelli-headlines-italian-grand-prix-weekend-at-monza/', P + 'tagfeed/en/tags/2026__italian__grand__prix', NOM.nedItaEsp],
  },
  'madring': {
    gp: 'Spanish Grand Prix', laps: 57, year: 2026,
    compounds: { H: 'C2', M: 'C3', S: 'C4' },
    pitLoss: { green: 24.2, neutral: 11.2, neutralKind: 'VSC' },
    undercut: { level: 'medium', estimated: true, note: 'Track position was everything in the first race here: about 0.8 s a lap was needed to pass.' },
    safetyCar: { level: 'medium', estimated: true, note: 'A Virtual Safety Car on lap 14 decided the first race.' },
    tyres: 'Among the five most demanding circuits for energy. Very smooth asphalt: the Medium grained, the Hard did not degrade and ran more than 45 laps.',
    summary: 'A one-stop race on the Hard. The whole podium stopped once in the first Grand Prix here.',
    plans: [
      { seq: ['M', 'H'], windows: [[18, 24]], basis: 'pirelli', why: 'The expected plan. Kimi Antonelli won on Medium then Hard.' },
      { seq: ['S', 'H'], windows: [[14, 20]], basis: 'pirelli', estimated: true, why: 'About two seconds slower on paper. Verstappen finished second on it.' },
      { seq: ['M', 'H', 'H'], windows: [[14, 18], [34, 40]], basis: 'pirelli', estimated: true, why: 'Pirelli\'s two-stop if the wear stays high. Five drivers stopped twice.' },
    ],
    races: [
      { year: 2026, dry: true, winner: 'Kimi Antonelli', seq: ['M', 'H'], stops: [14], note: 'Stopped under the lap 14 Virtual Safety Car, as did Verstappen. Norris had just passed the pit entry.' },
    ],
    sources: [FS + 'spanish-gp.html', P + 'the-one-stop-strategy-rewards-antonelli-in-the-first-race-at-the-madring/', P + 'tagfeed/en/tags/2026__spanish__grand__prix', NOM.nedItaEsp],
  },
  'baku': {
    gp: 'Azerbaijan Grand Prix', laps: 51, year: 2026,
    compounds: { H: 'C3', M: 'C4', S: 'C5' },
    pitLoss: { green: 25.8 },
    undercut: { level: 'weak', note: 'No tyre wear to exploit: nobody tried an undercut in 2026 and only two stops were made under green.' },
    safetyCar: { level: 'high', estimated: true, note: 'Two Safety Car periods in 2026, and every podium finisher stopped under the first.' },
    tyres: 'Smooth, low-abrasion street surface. No measurable wear in 2026: Russell ran 31 laps on a used Medium without losing pace.',
    summary: 'One stop on the two softer compounds, and wait for a Safety Car if you can.',
    plans: [
      { seq: ['S', 'M'], windows: [[16, 19]], basis: 'briefing', why: 'The expected plan for 2026: Soft, then a used Medium to the flag.' },
      { seq: ['M', 'S'], windows: [[28, 33]], basis: 'race', estimated: true, why: 'The shape of the 2026 win: George Russell ran 31 laps on Mediums, then Softs. His second stop, for more Softs, came under the Safety Car.' },
      { seq: ['M', 'H'], windows: [[12, 18]], basis: 'pirelli', estimated: true, why: 'Pirelli\'s option after an early neutralisation: a long second stint on the Hard.' },
    ],
    races: [
      { year: 2026, dry: true, winner: 'George Russell', seq: ['M', 'S', 'S'], stops: [31, 36], note: 'Both stops under the Safety Car. Twelve started on Mediums and ten on Softs.' },
      { year: 2025, dry: true, note: 'Every driver stopped once. The softest tyre of that year\'s softer range was not used.' },
    ],
    sources: [FS + 'azerbaijan-gp.html', P + 'russell-keeps-the-red-bulls-at-bay-and-conquers-baku-on-softs/', P + 'tagfeed/en/tags/2026__azerbaijan__grand__prix', NOM.azeSepSin],
  },
  'sepang': {
    gp: 'Bahrain Grand Prix in Malaysia', laps: 56, year: 2026,
    compounds: { H: 'C2', M: 'C3', S: 'C4' },
    pitLoss: { green: 23.7, neutral: 9.5, neutralKind: 'Safety Car' },
    undercut: { level: 'strong', estimated: true, note: 'Abrasive asphalt and heat: in Friday practice the Soft lost about 0.27 s a lap.' },
    safetyCar: { level: 'medium', estimated: true, note: 'Thirteen of 55 laps were neutralised in the wet 2026 race.' },
    tyres: 'Medium loads on a relatively abrasive surface. Thermal degradation on both axles in the heat.',
    summary: 'In the dry a two-stop was expected. The 2026 race started wet, and on the cooler damp track the Soft became the tyre to have.',
    plans: [
      { seq: ['S', 'H', 'H'], windows: [[12, 16], [33, 37]], basis: 'briefing', estimated: true, why: 'The expected dry plan for 2026: stops around laps 14 and 35.' },
      { seq: ['S', 'M', 'S'], windows: [[29, 33], [43, 49]], basis: 'race', estimated: true, why: 'Lewis Hamilton\'s podium in 2026: 31 laps on Softs, then Mediums and Softs.' },
    ],
    races: [
      { year: 2026, dry: false, winner: 'Max Verstappen', seq: ['I', 'S', 'S', 'S'], stops: [9], note: 'Wet start on Intermediates, Softs from the lap 9 Safety Car. The top four finished on Softs.' },
    ],
    sources: [FS + 'bahrain-gp.html', P + 'sepang-debuts-the-intermediates-and-crowns-verstappen/', P + 'sepang-reopens-its-doors-to-formula-1-after-nine-years/', NOM.azeSepSin],
  },
  'marina-bay': {
    gp: 'Singapore Grand Prix', laps: 62, year: 2026,
    compounds: { H: 'C3', M: 'C4', S: 'C5' },
    pitLoss: { green: 24.4, neutral: 5.6, neutralKind: 'VSC' },
    undercut: { level: 'weak', estimated: true, note: 'Passing took a 20-lap tyre advantage in 2026. Drivers run long and wait for a neutralisation.' },
    safetyCar: { level: 'high', note: 'Fifteen races in a row with a Safety Car, then three without one. Two Virtual Safety Cars in 2026.' },
    tyres: 'Street circuit with medium to high roughness. Low loads, rear traction wear. In 2026 the Soft was the star.',
    summary: 'A long pit lane and little wear: one stop, about ten seconds quicker than two. The Hard was not used in 2026.',
    plans: [
      { seq: ['S', 'M'], windows: [[26, 32]], basis: 'briefing', estimated: true, why: 'What won in 2026: Max Verstappen ran 32 laps on Softs, then Mediums.' },
      { seq: ['M', 'S'], windows: [[32, 36]], basis: 'briefing', estimated: true, why: 'Within a second of the Soft start on paper, with the stop around lap 34.' },
      { seq: ['M', 'H'], windows: [[24, 30]], basis: 'race', estimated: true, why: 'The 2025 plan: fourteen started on Mediums and the Hard was the second tyre.' },
    ],
    races: [
      { year: 2026, dry: true, winner: 'Max Verstappen', seq: ['S', 'M'], stops: [32], note: 'Led every lap. Norris also stopped on lap 32. Leclerc and Antonelli took Softs under the lap 38 Virtual Safety Car.' },
      { year: 2025, dry: true, note: 'A one-stop for almost everyone. Only three drivers stopped twice.' },
    ],
    sprint: { laps: 21, start: 'S', alt: 'M', estimated: true, note: 'The 2026 Sprint was wet and run on Intermediates. In the dry the Soft was the best race tyre here.' },
    sources: [FS + 'singapore-gp.html', P + 'max-rules-in-singapore-en-plein-with-a-one-stop-strategy/', P + 'tagfeed/en/tags/2026__singapore__grand__prix', P + 'spotlight-on-singapore/', NOM.azeSepSin],
  },
  'cota': {
    gp: 'United States Grand Prix', laps: 56, year: 2026,
    compounds: { H: 'C2', M: 'C3', S: 'C4' },
    pitLoss: { green: 21.2 },
    undercut: { level: 'medium', estimated: true, note: 'About 0.8 s a lap was needed to pass in 2026. McLaren stopped as early as laps 15 and 16.' },
    safetyCar: { level: 'medium', estimated: true, note: 'One Virtual Safety Car in 2026.' },
    tyres: 'Fast first sector loads the fronts, slow corners overheat the rears. In the 2026 race the Hard degraded least.',
    summary: 'One stop. The field split almost evenly between one and two stops in 2026, and the winner ran Medium then Hard.',
    plans: [
      { seq: ['M', 'H'], windows: [[22, 25]], basis: 'race', why: 'What won in 2026: Kimi Antonelli stopped on lap 24 and ran 32 laps on the Hard.' },
      { seq: ['S', 'M'], windows: [[27, 29]], basis: 'briefing', why: 'The expected plan before the race. Thirteen drivers ran Medium and Soft in 2025.' },
      { seq: ['S', 'M', 'S'], windows: [[13, 16], [31, 36]], basis: 'pirelli', estimated: true, why: 'Pirelli\'s two-stop if the wear is high. Verstappen stopped on laps 13 and 31 for third.' },
    ],
    races: [
      { year: 2026, dry: true, winner: 'Kimi Antonelli', seq: ['M', 'H'], stops: [24], note: 'Led all 56 laps. McLaren ran Hard stints of 40 and 41 laps.' },
      { year: 2025, dry: true, note: 'One stop for most on the softer two compounds. The Hard was not used.' },
    ],
    sources: [FS + 'united-states-gp.html', P + 'antonelli-hard-to-beat-in-austin/', P + 'tagfeed/en/tags/2026__united__states__grand__prix', NOM.usaMexSao],
  },
  'mexico-city': {
    gp: 'Mexico City Grand Prix', laps: 71, year: 2026,
    compounds: { H: 'C3', M: 'C4', S: 'C5' },
    pitLoss: { green: 24.5, neutral: 9.0, neutralKind: 'Safety Car' },
    undercut: { level: 'weak', note: 'The tyres last and passing is hard: the plan for cars behind was the overcut, running longer on Mediums.' },
    safetyCar: { level: 'medium', estimated: true, note: 'A Virtual Safety Car, a red flag and two Safety Cars in 2026.' },
    tyres: 'Thin air, low loads, low wear. In 2026 a set of Softs ran 43 laps and the Hard was not used.',
    summary: 'One stop on Soft and Medium. Either can cover about half the race.',
    plans: [
      { seq: ['S', 'M'], windows: [[29, 39]], basis: 'briefing', why: 'The expected plan for 2026, with the stop around lap 34.' },
      { seq: ['M', 'S'], windows: [[27, 36]], basis: 'race', why: 'What won in 2026: Max Verstappen ran Mediums to lap 27, then Softs.' },
      { seq: ['S', 'M', 'S'], windows: [[22, 26], [47, 51]], basis: 'race', estimated: true, why: 'The 2025 two-stop: stops from laps 22 and 47, finishing on Softs.' },
    ],
    races: [
      { year: 2026, dry: true, winner: 'Max Verstappen', seq: ['M', 'S'], stops: [27], note: 'One stop that counted, then a free change under the lap 45 red flag. Antonelli ran 43 laps on one set of Softs.' },
      { year: 2025, dry: true, winner: 'Lando Norris', note: 'The grid split between one and two stops. Twelve started on Softs.' },
    ],
    sources: [FS + 'mexico-city-gp.html', P + 'the-champions-podium-verstappen-wins-in-mexico-as-kimi-secures-the-title', P + 'mexico-new-asphalt-and-the-softest-compound-trio/', P + 'norris-delivers-mclaren-mexican-masterclass/', NOM.usaMexSao],
  },
  'interlagos': {
    gp: 'Sao Paulo Grand Prix', laps: 71, year: 2026,
    compounds: { H: 'C3', M: 'C4', S: 'C5' },
    pitLoss: { green: 21.8 },
    undercut: { level: 'strong', note: 'Cars stopping a lap early gained twice in 2026. Norris undercut Antonelli for the lead.' },
    safetyCar: { level: 'high', note: 'Eight of the nine races before 2026 were neutralised.' },
    tyres: 'Short lap with thermal degradation. On the cool 2026 track the Soft did not wear at all.',
    summary: 'A two-stop on Soft and Medium was expected in the dry. The 2026 race was wet at both ends.',
    plans: [
      { seq: ['S', 'M', 'M'], windows: [[20, 24], [44, 48]], basis: 'briefing', estimated: true, why: 'The expected dry plan for 2026: stops around laps 22 and 46.' },
      { seq: ['S', 'M', 'S'], windows: [[20, 24], [44, 48]], basis: 'briefing', estimated: true, why: 'About four seconds slower on paper, with Softs to finish.' },
      { seq: ['S', 'M'], windows: [[30, 36]], basis: 'race', estimated: true, why: 'On the cool 2026 track Russell and Leclerc ran 45 laps on one set of Softs.' },
    ],
    races: [
      { year: 2026, dry: false, winner: 'Lando Norris', seq: ['I', 'S', 'S', 'I'], stops: [16, 49, 62], note: 'Wet start, dry from lap 17 to 57, rain again to the flag. No Safety Car.' },
      { year: 2025, dry: true, note: 'Two stops on Medium and Soft. The Hard saw little use.' },
    ],
    sources: [FS + 'sao-paulo-gp.html', P + 'from-pole-to-victory-norris-triumphs-in-so-paulo-on-intermediates/', NOM.usaMexSao],
  },
  'las-vegas': {
    gp: 'Las Vegas Grand Prix', laps: 50, year: 2026,
    compounds: { H: 'C3', M: 'C4', S: 'C5' },
    pitLoss: { green: 21.0, estimated: true },
    undercut: { level: 'weak', estimated: true, note: 'Cold tyres make the out-lap slow, and the long Strip makes passing easy.' },
    safetyCar: { level: 'high', estimated: true, note: 'A Safety Car on laps 19 to 25 in 2026: sixteen cars stopped at once.' },
    tyres: 'Cold night street circuit, about 12 C on track. Graining risk, but neither Soft nor Medium wore in 2026.',
    summary: 'One stop on Soft and Medium. All but three drivers stopped once in 2026.',
    plans: [
      { seq: ['S', 'M'], windows: [[18, 31]], basis: 'briefing', why: 'What won in 2026: Max Verstappen and the whole podium ran Soft then Medium.' },
      { seq: ['M', 'S'], windows: [[24, 32]], basis: 'race', estimated: true, why: 'The alternative: Antonelli, Lawson and Bearman started on Mediums.' },
      { seq: ['M', 'H'], windows: [[20, 28]], basis: 'race', estimated: true, why: 'The 2025 plan: the podium started on Mediums and finished on Hards.' },
    ],
    races: [
      { year: 2026, dry: true, winner: 'Max Verstappen', seq: ['S', 'M'], stops: [19], note: 'Stopped under the lap 19 Safety Car. Eighteen of 21 started on Softs. The plan was lap 26.' },
      { year: 2025, dry: true, note: 'One stop, Medium then Hard.' },
    ],
    sources: [FS + 'las-vegas-gp.html', P + 'verstappen-wins-overtaking-spectacle-on-the-strip/', P + 'the-night-time-challenge-of-las-vegas/', NOM.final3],
  },
  'lusail': {
    gp: 'Qatar Grand Prix', laps: 57, year: 2026,
    compounds: { H: 'C1', M: 'C2', S: 'C3' },
    pitLoss: { green: 26.0, estimated: true },
    undercut: { level: 'medium', estimated: true, note: 'With a lap limit on every set the stops are close to fixed.' },
    safetyCar: { level: 'high', note: 'A Safety Car in all four Qatar races so far. In 2025 it came on lap 7 and nearly the whole field stopped.' },
    tyres: 'Fast corners in sequence load the front left heavily. Wear is high even though lap times hold up.',
    summary: 'A set may run no more than 27 laps in 2026, so everyone stops at least twice. The 2026 race has not been run yet.',
    maxStint: 27,
    plans: [
      { seq: ['M', 'M', 'H'], windows: [[17, 22], [36, 41]], basis: 'rule', estimated: true, why: 'The 2025 podium ran Medium, Medium, Hard under the lap limit.' },
      { seq: ['M', 'H', 'M'], windows: [[17, 22], [36, 41]], basis: 'rule', estimated: true, why: 'The same two stops with the Hard in the middle.' },
      { seq: ['S', 'M', 'H'], windows: [[13, 18], [34, 40]], basis: 'rule', estimated: true, why: 'Soft for the start, then an early first stop.' },
    ],
    races: [
      { year: 2025, dry: true, winner: 'Max Verstappen', seq: ['M', 'M', 'H'], stops: [7, 32], note: 'A 25-lap limit applied. Verstappen stopped under the lap 7 Safety Car. The second stops came by lap 32.' },
    ],
    sources: [P + 'in-qatar-with-the-hardest-tyre-compounds-in-the-range/', P + 'tyre-strategy-at-the-forefront-of-a-tactical-and-thrilling-race/', NOM.final3],
  },
  'yas-marina': {
    gp: 'Abu Dhabi Grand Prix', laps: 58, year: 2025,
    compounds: { H: 'C3', M: 'C4', S: 'C5' },
    pitLoss: { green: 21.5, estimated: true },
    undercut: { level: 'medium', estimated: true, note: 'Overtaking is difficult here, so track position after the stop matters.' },
    safetyCar: { level: 'low', estimated: true, note: 'No Safety Car, retirement or yellow flag in 2025.' },
    tyres: 'Low degradation. Hard stints of more than 40 laps in 2025.',
    summary: 'One stop. The 2026 race has not been run yet, and the same compounds are nominated as in 2025.',
    plans: [
      { seq: ['M', 'H'], windows: [[20, 26]], basis: 'pirelli', why: 'Pirelli\'s first choice in 2025. Max Verstappen won with a stop on lap 24.' },
      { seq: ['H', 'M'], windows: [[39, 45]], basis: 'race', why: 'Run long on the Hard: Oscar Piastri finished second, stopping on lap 42.' },
      { seq: ['H', 'S'], windows: [[39, 45]], basis: 'pirelli', why: 'Pirelli\'s alternative: a long Hard stint, then Softs.' },
      { seq: ['M', 'H', 'H'], windows: [[15, 19], [38, 42]], basis: 'race', estimated: true, why: 'Lando Norris took the 2025 title with two stops and two Hard stints.' },
    ],
    races: [
      { year: 2025, dry: true, winner: 'Max Verstappen', seq: ['M', 'H'], stops: [24], note: 'Most teams stopped once. Piastri ran Hard then Medium, Norris stopped twice.' },
    ],
    sources: [P + 'norris-chooses-a-different-tyre-strategy-to-seal-his-first-title/', P + 'strategy-to-the-fore-as-title-contenders-start-in-formation/', NOM.final3],
  },
  'sakhir': {
    gp: 'Bahrain Grand Prix', laps: 57, year: 2025,
    compounds: { H: 'C1', M: 'C2', S: 'C3' },
    pitLoss: { green: 21.0, estimated: true },
    undercut: { level: 'strong', note: 'High degradation: Pirelli advised Soft starters to stop early and use the undercut.' },
    safetyCar: { level: 'medium', estimated: true },
    tyres: 'Abrasive asphalt and traction zones. Degradation was significant on all three compounds in 2025.',
    summary: 'Two stops were the only real choice in 2025. There was no race here in 2026.',
    plans: [
      { seq: ['M', 'H', 'M'], windows: [[14, 20], [34, 40]], basis: 'pirelli', why: 'Pirelli\'s quickest two-stop for 2025: two sets of Mediums and one of Hards.' },
      { seq: ['S', 'M', 'H'], windows: [[10, 16], [32, 38]], basis: 'pirelli', estimated: true, why: 'Soft start with an early first stop. Fifteen drivers started on Softs.' },
      { seq: ['M', 'H'], windows: [[24, 30]], basis: 'pirelli', estimated: true, why: 'The one-stop: slower on paper but not ruled out.' },
    ],
    races: [
      { year: 2025, dry: true, winner: 'Oscar Piastri', note: 'Fifteen started on Softs. Mediums covered 46 percent of all laps.' },
    ],
    sources: [P + 'piastris-clean-sweep-in-mclarens-second-home-race/', P + 'piastri-takes-pole-on-a-hot-night-in-sakhir/', P + 'in-bahrain-with-prior-knowledge/', P + 'tagfeed/en/tags/2025__bahrain__grand__prix'],
  },
  'jeddah': {
    gp: 'Saudi Arabian Grand Prix', laps: 50, year: 2025,
    compounds: { H: 'C3', M: 'C4', S: 'C5' },
    pitLoss: { green: 20.0, estimated: true },
    undercut: { level: 'medium', estimated: true },
    safetyCar: { level: 'high', estimated: true, note: 'A Safety Car on the first lap in 2025.' },
    tyres: 'Fast and flowing, the tyres never get a rest. Very little degradation on Hard and Medium in 2025.',
    summary: 'One stop, Medium to Hard. There was no race here in 2026.',
    plans: [
      { seq: ['M', 'H'], windows: [[18, 24]], basis: 'race', estimated: true, why: 'The 2025 plan: sixteen of twenty started on Mediums and stopped once.' },
      { seq: ['M', 'H'], id: 'long', windows: [[26, 30]], basis: 'race', estimated: true, why: 'A long first stint: Charles Leclerc ran his Mediums to lap 29 for third.' },
      { seq: ['H', 'M'], windows: [[32, 36]], basis: 'race', estimated: true, why: 'Lando Norris started on Hards and stopped on lap 34.' },
    ],
    races: [
      { year: 2025, dry: true, winner: 'Oscar Piastri', note: 'Stops and windows matched the pre-race expectation of a one-stop.' },
    ],
    sources: [P + 'aussie-rules', P + '2025-compounds-something-new-for-jeddah/'],
  },
};

export const STRATEGY_GENERAL_SOURCES = Object.values(NOM);

// Data for a circuit id, or null when there is none (a circuit added later).
export function strategyData(circuitId) { return STRATEGY_DATA[circuitId] || null; }
